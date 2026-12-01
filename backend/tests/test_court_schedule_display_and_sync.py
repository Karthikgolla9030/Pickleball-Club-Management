"""
Regression tests for Court Schedule data fidelity & Club/Player synchronization.

Verifies:
  1. Saved court metadata (court_name, display_name, indoor_outdoor environment,
     surface_type including Cushioned Acrylic, Sport Court, Concrete, and missing
     optional surface_type=None) are accurately returned by `/courts/availability`.
  2. Creating or updating a court (display_name, environment, surface_type) updates
     both Club-side and Player-side availability responses immediately while keeping
     existing confirmed bookings attached to that court.
  3. Real-time COURT_AVAILABILITY_CHANGED WebSocket broadcast is dispatched on court
     creation and edits.
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
from unittest.mock import AsyncMock, patch
import uuid

from httpx import AsyncClient
import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import hash_password
from app.models.club import Club
from app.models.club_membership import ClubMembership, ClubRole
from app.models.club_player_membership import ClubPlayerMembership, PlayerMembershipStatus
from app.models.court import Court, CourtEnvironment, CourtStatus
from app.models.player_profile import PlayerProfile
from app.models.user import User
from tests.conftest import make_auth_header


async def _setup_club_owner_and_player(db: AsyncSession):
    club = Club(name="Schedule Sync Club", slug=f"sched-sync-{uuid.uuid4().hex[:6]}", is_active=True)
    db.add(club)
    await db.flush()

    owner = User(
        email=f"owner-{uuid.uuid4().hex[:6]}@example.com",
        hashed_password=hash_password("Pass1234!"),
        full_name="Court Owner",
        is_active=True,
        is_verified=True,
    )
    player = User(
        email=f"player-{uuid.uuid4().hex[:6]}@example.com",
        hashed_password=hash_password("Pass1234!"),
        full_name="Schedule Player",
        is_active=True,
        is_verified=True,
    )
    db.add_all([owner, player])
    await db.flush()

    db.add(ClubMembership(user_id=owner.id, club_id=club.id, role=ClubRole.CLUB_OWNER, is_active=True))
    db.add(PlayerProfile(user_id=player.id, display_name="Schedule Player"))
    db.add(ClubPlayerMembership(user_id=player.id, club_id=club.id, status=PlayerMembershipStatus.ACTIVE))
    await db.commit()
    return club, owner, player


@pytest.mark.asyncio
async def test_court_schedule_availability_metadata_and_sync(
    async_client: AsyncClient,
    db_session: AsyncSession,
):
    club, owner, player = await _setup_club_owner_and_player(db_session)
    owner_h = make_auth_header(owner.id)
    player_h = make_auth_header(player.id)

    # Create multiple court configurations including display_name, long name, and missing surface_type
    create_payloads = [
        {
            "name": "Court 1",
            "display_name": None,
            "court_number": 1,
            "indoor_outdoor": "indoor",
            "surface_type": "Cushioned Acrylic",
        },
        {
            "name": "Outer Championship Facility",
            "display_name": "Outdoor Court",
            "court_number": 2,
            "indoor_outdoor": "outdoor",
            "surface_type": "Sport Court",
        },
        {
            "name": "North Covered Pavilion Championship Show Court Three",
            "display_name": "North Covered Pavilion Show Court 3",
            "court_number": 3,
            "indoor_outdoor": "covered",
            "surface_type": "Concrete",
        },
        {
            "name": "Court 4 No Surface",
            "display_name": None,
            "court_number": 4,
            "indoor_outdoor": "indoor",
            "surface_type": None,
        },
    ]

    created_ids: list[str] = []
    with patch("app.core.events.dispatch_event", new_callable=AsyncMock) as mock_dispatch:
        for payload in create_payloads:
            res = await async_client.post(
                f"/api/v1/clubs/{club.id}/courts",
                json=payload,
                headers=owner_h,
            )
            assert res.status_code == 201, res.text
            created_ids.append(res.json()["id"])

        assert mock_dispatch.await_count == len(create_payloads)

    target_date = (datetime.now(timezone.utc) + timedelta(days=2)).date()
    date_str = target_date.isoformat()

    # Create a booking on Court 1 before editing Court 1 details
    slot_start = datetime(target_date.year, target_date.month, target_date.day, 10, 0, tzinfo=timezone.utc)
    slot_end = slot_start + timedelta(hours=1)
    bk_res = await async_client.post(
        f"/api/v1/clubs/{club.id}/bookings",
        json={
            "court_id": created_ids[0],
            "start_at": slot_start.isoformat(),
            "end_at": slot_end.isoformat(),
        },
        headers=player_h,
    )
    assert bk_res.status_code == 201, bk_res.text
    booking_id = bk_res.json()["id"]

    # Both Club-side and Player-side fetch identical saved metadata from availability
    for headers in (owner_h, player_h):
        avail_res = await async_client.get(
            f"/api/v1/clubs/{club.id}/courts/availability?date={date_str}&duration_minutes=60",
            headers=headers,
        )
        assert avail_res.status_code == 200, avail_res.text
        by_id = {c["court_id"]: c for c in avail_res.json()["courts"]}

        assert by_id[created_ids[0]]["court_name"] == "Court 1"
        assert by_id[created_ids[0]]["display_name"] is None
        assert by_id[created_ids[0]]["indoor_outdoor"] == "indoor"
        assert by_id[created_ids[0]]["surface_type"] == "Cushioned Acrylic"

        assert by_id[created_ids[1]]["display_name"] == "Outdoor Court"
        assert by_id[created_ids[1]]["indoor_outdoor"] == "outdoor"
        assert by_id[created_ids[1]]["surface_type"] == "Sport Court"

        assert by_id[created_ids[2]]["display_name"] == "North Covered Pavilion Show Court 3"
        assert by_id[created_ids[2]]["indoor_outdoor"] == "covered"
        assert by_id[created_ids[2]]["surface_type"] == "Concrete"

        assert by_id[created_ids[3]]["court_name"] == "Court 4 No Surface"
        assert by_id[created_ids[3]]["indoor_outdoor"] == "indoor"
        assert by_id[created_ids[3]]["surface_type"] is None

    # Club updates Court 1 display_name, environment, and surface_type -> broadcast + preserved booking
    with patch("app.core.events.dispatch_event", new_callable=AsyncMock) as mock_update_dispatch:
        upd_res = await async_client.patch(
            f"/api/v1/clubs/{club.id}/courts/{created_ids[0]}",
            json={
                "display_name": "Center Indoor Court",
                "indoor_outdoor": "covered",
                "surface_type": "Acrylic",
            },
            headers=owner_h,
        )
        assert upd_res.status_code == 200, upd_res.text
        assert mock_update_dispatch.await_count == 1
        assert mock_update_dispatch.await_args.kwargs["event_type"] == "court.availability.changed"

    # Re-fetch from Player side: new metadata is live AND the 10:00 booking remains booked
    player_avail_after = await async_client.get(
        f"/api/v1/clubs/{club.id}/courts/availability?date={date_str}&duration_minutes=60",
        headers=player_h,
    )
    assert player_avail_after.status_code == 200
    c1_after = next(c for c in player_avail_after.json()["courts"] if c["court_id"] == created_ids[0])
    assert c1_after["display_name"] == "Center Indoor Court"
    assert c1_after["indoor_outdoor"] == "covered"
    assert c1_after["surface_type"] == "Acrylic"
    booked_slot = next((s for s in c1_after["slots"] if s.get("booking_id") == booking_id), None)
    assert booked_slot is not None
    assert booked_slot["status"] == "BOOKED"
