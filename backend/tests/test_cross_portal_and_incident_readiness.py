"""
Cross-Portal E2E Synchronization & Incident Response Verification Tests

Covers:
  - Dedicated QA role setup (Player, Club Owner, Tournament Director, Platform Admin)
  - Cross-portal workflows: tournament registration, update, postponement/cancellation,
    court booking create/cancel, club membership join/suspension, support tickets
  - WebSocket privacy tiers, deduplication (`event_id`), multi-worker Redis Pub/Sub relay,
    and Transactional Outbox outage persistence & reconnect recovery
  - Incident response: user account suspension, staff membership deactivation,
    Platform Admin PLATFORM_OWNER_EMAILS removal + session/token_version revocation,
    active WebSocket eviction, and PlatformAuditLog IP & actor tracking
"""
from __future__ import annotations

import asyncio
import json
import uuid
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from unittest.mock import patch

import fakeredis.aioredis
import pytest
from fastapi.testclient import TestClient
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.events import (
    EventPrivacy,
    EventType,
    classify_event,
    deliver_prepared_envelope,
    enqueue_outbox_event,
    prepare_event_envelope,
)
from app.core.redis_pubsub import RedisEventBridge
from app.core.security import hash_password
from app.core.websocket_manager import WebSocketManager, ws_manager
from app.main import app
from app.models.club import Club
from app.models.club_membership import ClubMembership, ClubRole
from app.models.club_player_membership import ClubPlayerMembership, PlayerMembershipStatus
from app.models.court import Court, CourtEnvironment, CourtStatus
from app.models.outbox_event import OutboxEvent, OutboxStatus
from app.models.platform_audit_log import PlatformAuditLog
from app.models.player_profile import PlayerProfile
from app.models.tournament import Tournament, TournamentFormat, TournamentStatus, TournamentVisibility
from app.models.user import User
from app.permissions import Permission
from app.services.outbox_relay import dispatch_outbox_events_for_ids, relay_pending_outbox_events
from tests.conftest import make_auth_header


class _RecordingWS:
    def __init__(self) -> None:
        self.events: list[dict] = []
        self.closed = False
        self.close_code: int | None = None
        self.close_reason: str | None = None

    async def accept(self) -> None:
        pass

    async def send_text(self, text: str) -> None:
        self.events.append(json.loads(text))

    async def close(self, code: int = 1000, reason: str | None = None) -> None:
        self.closed = True
        self.close_code = code
        self.close_reason = reason


async def _mk_qa_user(
    db: AsyncSession,
    email: str,
    full_name: str,
    *,
    reg_source: str = "player_registration",
    create_profile: bool = True,
) -> User:
    u = User(
        email=email,
        hashed_password=hash_password("QaPass123!"),
        full_name=full_name,
        is_active=True,
        is_verified=True,
        email_verified=True,
        is_registered_account=True,
        registration_source=reg_source,
    )
    db.add(u)
    await db.flush()
    if create_profile:
        db.add(
            PlayerProfile(
                user_id=u.id,
                display_name=full_name,
                first_name=full_name.split()[0],
                last_name=full_name.split()[-1],
            )
        )
        await db.flush()
    return u


@pytest.mark.asyncio
async def test_cross_portal_tournament_booking_and_membership_sync(
    async_client: AsyncClient,
    db_session: AsyncSession,
    monkeypatch,
):
    """
    Verify Player <-> Club <-> Platform Admin consistency & WebSocket routing across:
      1. Membership join & suspension
      2. Tournament registration, update, postponement, and cancellation (retaining history)
      3. Booking creation & cancellation (strict role privacy: Owner sees it, TD & other players do not)
    """
    admin_email = f"qa-admin-{uuid.uuid4().hex[:6]}@qa.aught2.local"
    monkeypatch.setenv("PLATFORM_OWNER_EMAILS", json.dumps([admin_email]))
    get_settings.cache_clear()

    try:
        qa_admin = await _mk_qa_user(db_session, admin_email, "QA Platform Admin", reg_source="platform_admin", create_profile=False)
        qa_owner = await _mk_qa_user(db_session, f"qa-owner-{uuid.uuid4().hex[:6]}@qa.aught2.local", "QA Club Owner", reg_source="club_owner")
        qa_td = await _mk_qa_user(db_session, f"qa-td-{uuid.uuid4().hex[:6]}@qa.aught2.local", "QA Tournament Director", reg_source="club_staff")
        qa_player = await _mk_qa_user(db_session, f"qa-player-{uuid.uuid4().hex[:6]}@qa.aught2.local", "QA Player One")
        qa_other_player = await _mk_qa_user(db_session, f"qa-other-{uuid.uuid4().hex[:6]}@qa.aught2.local", "QA Player Two")

        club = Club(
            name="QA Cross Portal Club",
            slug=f"qa-sync-{uuid.uuid4().hex[:6]}",
            city="Austin",
            state="TX",
            is_active=True,
            allows_free_join=True,
        )
        db_session.add(club)
        await db_session.flush()

        db_session.add_all([
            ClubMembership(user_id=qa_owner.id, club_id=club.id, role=ClubRole.CLUB_OWNER, is_active=True),
            ClubMembership(user_id=qa_td.id, club_id=club.id, role=ClubRole.TOURNAMENT_DIRECTOR, is_active=True),
        ])
        court = Court(
            club_id=club.id,
            name="QA Court 1",
            indoor_outdoor=CourtEnvironment.INDOOR,
            status=CourtStatus.ACTIVE,
            price_per_hour=Decimal("0.00"),
            is_active=True,
        )
        db_session.add(court)
        await db_session.flush()

        now = datetime.now(timezone.utc)
        tournament = Tournament(
            club_id=club.id,
            name="QA Open Singles",
            format=TournamentFormat.BRACKET,
            status=TournamentStatus.REGISTRATION_OPEN,
            visibility=TournamentVisibility.PUBLIC,
            max_participants=8,
            min_participants=2,
            registration_open_at=now - timedelta(days=1),
            registration_close_at=now + timedelta(days=5),
            start_date=now + timedelta(days=6),
            end_date=now + timedelta(days=7),
        )
        db_session.add(tournament)
        await db_session.commit()

        # Attach recording sockets using the exact DB-backed channel resolver in websocket.py
        from app.api.v1.websocket import _get_user_authorized_clubs

        admin_ws = _RecordingWS()
        owner_ws = _RecordingWS()
        td_ws = _RecordingWS()
        player_ws = _RecordingWS()
        other_ws = _RecordingWS()

        await ws_manager.connect(admin_ws, user_id=str(qa_admin.id), club_ids=await _get_user_authorized_clubs(qa_admin.id))
        await ws_manager.connect(owner_ws, user_id=str(qa_owner.id), club_ids=await _get_user_authorized_clubs(qa_owner.id))
        await ws_manager.connect(td_ws, user_id=str(qa_td.id), club_ids=await _get_user_authorized_clubs(qa_td.id))
        await ws_manager.connect(player_ws, user_id=str(qa_player.id), club_ids=await _get_user_authorized_clubs(qa_player.id))
        await ws_manager.connect(other_ws, user_id=str(qa_other_player.id), club_ids=await _get_user_authorized_clubs(qa_other_player.id))

        try:
            admin_hdr = make_auth_header(qa_admin)
            owner_hdr = make_auth_header(qa_owner)
            player_hdr = make_auth_header(qa_player)

            # 1. Membership Join -> Player, Club & Platform Overview match
            before_ov = await async_client.get("/api/v1/platform/overview", headers=admin_hdr)
            assert before_ov.status_code == 200
            before_members = before_ov.json()["clubs"]["active_player_memberships"]

            join_res = await async_client.post(f"/api/v1/player/clubs/{club.id}/join", headers=player_hdr)
            assert join_res.status_code == 201, join_res.text

            club_mems = await async_client.get(f"/api/v1/clubs/{club.id}/player-memberships", headers=owner_hdr)
            assert club_mems.status_code == 200
            assert any(str(m["user_id"]) == str(qa_player.id) and m["status"] == "active" for m in club_mems.json())

            after_ov = await async_client.get("/api/v1/platform/overview", headers=admin_hdr)
            assert after_ov.status_code == 200
            assert after_ov.json()["clubs"]["active_player_memberships"] == before_members + 1

            # 2. Tournament Registration -> Club & Player counts match, zero duplicate WS events
            reg_res = await async_client.post(f"/api/v1/tournaments/{tournament.id}/register", headers=player_hdr)
            assert reg_res.status_code == 201, reg_res.text

            club_t = await async_client.get(f"/api/v1/clubs/{club.id}/tournaments/{tournament.id}", headers=owner_hdr)
            player_t = await async_client.get(f"/api/v1/tournaments/{tournament.id}", headers=player_hdr)
            assert club_t.status_code == 200 and player_t.status_code == 200
            assert club_t.json()["participant_count"] == 1
            assert player_t.json()["participant_count"] == 1

            await asyncio.sleep(0.05)
            owner_reg_events = [e for e in owner_ws.events if e.get("type") == EventType.TOURNAMENT_REGISTRATION_CREATED.value]
            assert len(owner_reg_events) == 1  # No duplicate registration events on multi-channel owner socket
            assert len([e for e in other_ws.events if e.get("type") == EventType.TOURNAMENT_REGISTRATION_CREATED.value]) == 0

            # 3. Tournament Update -> Player reflects updated description & dates, Platform & Player receive tournament.updated
            new_close_at = (now + timedelta(days=5, hours=2)).replace(microsecond=0)
            upd_res = await async_client.patch(
                f"/api/v1/clubs/{club.id}/tournaments/{tournament.id}",
                headers=owner_hdr,
                json={
                    "description": "Updated QA Singles Details",
                    "registration_close_at": new_close_at.isoformat(),
                },
            )
            assert upd_res.status_code == 200, upd_res.text
            player_t_after = await async_client.get(f"/api/v1/tournaments/{tournament.id}", headers=player_hdr)
            assert player_t_after.json()["description"] == "Updated QA Singles Details"

            await asyncio.sleep(0.05)
            assert any(e.get("type") == EventType.TOURNAMENT_UPDATED.value for e in admin_ws.events)
            assert any(e.get("type") == EventType.TOURNAMENT_UPDATED.value for e in player_ws.events)

            # 4. Tournament Postpone + Cancel -> retains player registration history, no completed/winner fields
            postpone_res = await async_client.post(
                f"/api/v1/clubs/{club.id}/tournaments/{tournament.id}/postpone",
                headers=owner_hdr,
                json={"reason": "QA weather delay", "start_date": (now + timedelta(days=9)).isoformat(), "end_date": (now + timedelta(days=10)).isoformat()},
            )
            assert postpone_res.status_code == 200, postpone_res.text

            cancel_t_res = await async_client.post(
                f"/api/v1/clubs/{club.id}/tournaments/{tournament.id}/cancel",
                headers=owner_hdr,
                json={"reason": "QA controlled cancellation"},
            )
            assert cancel_t_res.status_code == 200, cancel_t_res.text

            player_t_cancelled = await async_client.get(f"/api/v1/tournaments/{tournament.id}", headers=player_hdr)
            t_body = player_t_cancelled.json()
            assert t_body["status"] == "cancelled"
            assert t_body.get("official_winner") is None
            assert t_body.get("official_runner_up") is None

            my_regs = await async_client.get("/api/v1/player/tournaments/my-registrations", headers=player_hdr)
            assert my_regs.status_code == 200
            items = my_regs.json().get("items") or my_regs.json().get("bookings") or []
            assert len(items) >= 1

            await asyncio.sleep(0.05)
            assert any(e.get("type") == EventType.TOURNAMENT_CANCELLED.value for e in admin_ws.events)
            assert any(e.get("type") == EventType.TOURNAMENT_CANCELLED.value for e in player_ws.events)

            # 5. Court Booking Create & Cancel -> Club Owner sees it, TD & Other Player do not
            slot_start = (now + timedelta(days=2)).replace(hour=10, minute=0, second=0, microsecond=0)
            slot_end = slot_start + timedelta(minutes=60)
            book_res = await async_client.post(
                f"/api/v1/clubs/{club.id}/bookings",
                headers=player_hdr,
                json={"court_id": str(court.id), "start_at": slot_start.isoformat(), "end_at": slot_end.isoformat()},
            )
            assert book_res.status_code == 201, book_res.text
            booking_id = book_res.json()["id"]

            club_bookings = await async_client.get(f"/api/v1/clubs/{club.id}/bookings", headers=owner_hdr)
            assert club_bookings.status_code == 200
            assert any(str(b["id"]) == booking_id and b["status"] == "confirmed" for b in club_bookings.json())

            await asyncio.sleep(0.05)
            assert any(e.get("type") == EventType.BOOKING_CREATED.value for e in owner_ws.events)
            assert not any(e.get("type") == EventType.BOOKING_CREATED.value for e in td_ws.events)
            assert not any(e.get("type") == EventType.BOOKING_CREATED.value for e in other_ws.events)

            cancel_b_res = await async_client.post(
                f"/api/v1/bookings/{booking_id}/cancel",
                headers=player_hdr,
                json={"reason": "QA test cancellation"},
            )
            assert cancel_b_res.status_code == 200
            assert cancel_b_res.json()["status"] == "cancelled"

            club_bookings_after = await async_client.get(f"/api/v1/clubs/{club.id}/bookings", headers=owner_hdr)
            assert any(str(b["id"]) == booking_id and b["status"] == "cancelled" for b in club_bookings_after.json())

            # 6. Membership Suspension -> decrements Platform count & unsubscribes club access
            mem_id = club_mems.json()[0]["id"]
            susp_mem = await async_client.patch(
                f"/api/v1/clubs/{club.id}/player-memberships/{mem_id}",
                headers=owner_hdr,
                json={"status": "suspended"},
            )
            assert susp_mem.status_code == 200, susp_mem.text

            final_ov = await async_client.get("/api/v1/platform/overview", headers=admin_hdr)
            assert final_ov.json()["clubs"]["active_player_memberships"] == before_members
        finally:
            for ws in (admin_ws, owner_ws, td_ws, player_ws, other_ws):
                await ws_manager.disconnect(ws)
    finally:
        get_settings.cache_clear()


@pytest.mark.asyncio
async def test_support_ticket_classification_and_outbox_redis_outage_recovery(db_session: AsyncSession):
    """
    Verify:
      - `support.ticket.*` routes to `platform` channel (`is_platform_relevant=True`) without leaking across private users
      - Outbox persists pending rows when Redis is unavailable, recovers when Redis comes back,
        delivers once across worker bridges via Pub/Sub, and deduplicates repeat delivery on `event_id`
    """
    club_id = uuid.uuid4()
    requester_id = uuid.uuid4()
    other_user_id = uuid.uuid4()

    privacy, perm, plat_rel = classify_event("support.ticket.created", {"ticket_id": "t1"}, club_id, requester_id)
    assert privacy == EventPrivacy.ROLE_RESTRICTED
    assert perm == Permission.MANAGE_CLUB
    assert plat_rel is True

    # Two independent worker managers sharing one in-memory FakeRedis
    fake_redis = fakeredis.aioredis.FakeRedis(decode_responses=True)
    bridge_pub = RedisEventBridge()
    bridge_sub = RedisEventBridge()
    mgr_pub = WebSocketManager(bridge=bridge_pub)
    mgr_sub = WebSocketManager(bridge=bridge_sub)

    platform_ws = _RecordingWS()
    requester_ws = _RecordingWS()
    bystander_ws = _RecordingWS()

    await mgr_sub.connect(platform_ws, user_id=str(uuid.uuid4()), club_ids=["platform"])
    await mgr_sub.connect(requester_ws, user_id=str(requester_id), club_ids=[str(club_id)])
    await mgr_sub.connect(bystander_ws, user_id=str(other_user_id), club_ids=[str(club_id)])

    bridge_sub._url = "redis://fake:6379/0"
    bridge_sub._client = fake_redis
    bridge_sub._connected = True
    bridge_sub._pubsub_active = True
    bridge_sub._stopping = False
    bridge_sub._handler = mgr_sub.handle_remote_envelope

    async def _direct_publish(envelope: dict) -> bool:
        await mgr_sub.handle_remote_envelope(envelope)
        return True

    # Phase 1: Simulate Redis outage while creating an outbox event
    bridge_pub._url = "redis://fake:6379/0"
    bridge_pub._client = None
    bridge_pub._connected = False
    bridge_pub._pubsub_active = False
    bridge_pub._stopping = False

    event_id = await enqueue_outbox_event(
        db_session,
        "support.ticket.created",
        data={"ticket_id": "t-outage-1", "reference_number": "SUP-101"},
        club_id=club_id,
        user_id=requester_id,
        aggregate_type="support_ticket",
        aggregate_id="t-outage-1",
    )
    await db_session.commit()

    outage_stats = await dispatch_outbox_events_for_ids(db_session, [event_id], manager=mgr_pub)
    assert outage_stats["retried"] == 1
    assert outage_stats["delivered"] == 0

    pending_row = (await db_session.execute(select(OutboxEvent).where(OutboxEvent.event_id == event_id))).scalar_one()
    assert pending_row.status == OutboxStatus.PENDING
    assert pending_row.attempts == 1

    # Phase 2: Recover Redis & make row immediately due -> relay delivers to Platform & Requester once, NOT Bystander
    bridge_pub._client = fake_redis
    bridge_pub._connected = True
    bridge_pub._pubsub_active = True
    with patch.object(bridge_pub, "publish", side_effect=_direct_publish):
        pending_row.next_attempt_at = datetime.now(timezone.utc) - timedelta(seconds=1)
        await db_session.commit()

        rec_stats = await relay_pending_outbox_events(db_session, manager=mgr_pub)
        assert rec_stats["delivered"] == 1

        delivered_row = (await db_session.execute(select(OutboxEvent).where(OutboxEvent.event_id == event_id))).scalar_one()
        assert delivered_row.status == OutboxStatus.DELIVERED
        assert delivered_row.last_error is None

        # Re-deliver same envelope -> must be deduplicated by event_id on both sockets
        await deliver_prepared_envelope(delivered_row.envelope, manager=mgr_pub)

    assert [e["event_id"] for e in platform_ws.events] == [event_id]
    assert [e["event_id"] for e in requester_ws.events] == [event_id]
    assert bystander_ws.events == []


@pytest.mark.asyncio
async def test_incident_response_account_and_platform_admin_revocation(
    async_client: AsyncClient,
    db_session: AsyncSession,
    monkeypatch,
):
    """
    Verify incident-response revocation controls:
      1. Suspending a compromised user revokes access token, refresh token, active WS, and records PlatformAuditLog with IP
      2. Deactivating club staff membership blocks club endpoints immediately (403)
      3. Removing an email from PLATFORM_OWNER_EMAILS blocks /platform/* immediately (403), and calling
         POST /api/v1/platform/users/{id}/revoke-sessions revokes pre-existing JWTs on /auth/me & /auth/refresh
    """
    primary_admin_email = f"qa-primary-admin-{uuid.uuid4().hex[:6]}@qa.aught2.local"
    compromised_admin_email = f"qa-comp-admin-{uuid.uuid4().hex[:6]}@qa.aught2.local"
    monkeypatch.setenv("PLATFORM_OWNER_EMAILS", json.dumps([primary_admin_email, compromised_admin_email]))
    get_settings.cache_clear()

    try:
        primary_admin = await _mk_qa_user(db_session, primary_admin_email, "Primary Owner", reg_source="platform_admin", create_profile=False)
        comp_admin = await _mk_qa_user(db_session, compromised_admin_email, "Compromised Owner", reg_source="platform_admin", create_profile=False)
        comp_player = await _mk_qa_user(db_session, f"qa-comp-player-{uuid.uuid4().hex[:6]}@qa.aught2.local", "Compromised Player")

        club = Club(name="QA Incident Club", slug=f"qa-inc-{uuid.uuid4().hex[:6]}", is_active=True)
        db_session.add(club)
        await db_session.flush()
        staff_mem = ClubMembership(user_id=comp_player.id, club_id=club.id, role=ClubRole.CLUB_MANAGER, is_active=True)
        db_session.add(staff_mem)
        await db_session.commit()

        # Login compromised player & compromised admin
        pl_login = await async_client.post("/api/v1/auth/login", json={"email": comp_player.email, "password": "QaPass123!"})
        assert pl_login.status_code == 200
        pl_access = pl_login.json()["access_token"]
        pl_refresh = pl_login.json()["refresh_token"]

        adm_login = await async_client.post("/api/v1/auth/platform/login", json={"email": compromised_admin_email, "password": "QaPass123!"})
        assert adm_login.status_code == 200
        comp_adm_access = adm_login.json()["access_token"]
        comp_adm_refresh = adm_login.json()["refresh_token"]

        # Attach recording WebSocket for compromised player
        player_sock = _RecordingWS()
        await ws_manager.connect(player_sock, user_id=str(comp_player.id), club_ids=[str(club.id)])

        # Test 1: Club staff membership deactivation immediately blocks club management routes
        staff_mem.is_active = False
        await db_session.commit()
        staff_denied = await async_client.get(
            f"/api/v1/clubs/{club.id}/bookings",
            headers={"Authorization": f"Bearer {pl_access}"},
        )
        assert staff_denied.status_code == 403

        # Test 2: Platform Admin suspends compromised player -> rejects old access & refresh, evicts WS, writes IP-audited log
        prim_hdr = make_auth_header(primary_admin)
        suspend_res = await async_client.patch(
            f"/api/v1/platform/users/{comp_player.id}/status",
            headers={**prim_hdr, "X-Forwarded-For": "203.0.113.45"},
            json={"is_active": False, "reason": "Suspected account compromise during incident drill"},
        )
        assert suspend_res.status_code == 200, suspend_res.text
        assert suspend_res.json()["is_active"] is False
        assert suspend_res.json()["revoked_sessions"] >= 1

        # Wait briefly for background eviction task if scheduled
        await asyncio.sleep(0.05)
        assert player_sock.closed is True

        me_after_suspend = await async_client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {pl_access}"})
        assert me_after_suspend.status_code == 401

        refresh_after_suspend = await async_client.post("/api/v1/auth/refresh", json={"refresh_token": pl_refresh})
        assert refresh_after_suspend.status_code == 401

        # Audit log must capture actor + IP
        audit_row = (
            await db_session.execute(
                select(PlatformAuditLog).where(
                    PlatformAuditLog.entity_id == str(comp_player.id),
                    PlatformAuditLog.action == "user.suspended",
                )
            )
        ).scalar_one()
        assert audit_row.actor_email == primary_admin_email
        assert audit_row.ip_address == "203.0.113.45"

        # Test 3: Removing compromised admin from PLATFORM_OWNER_EMAILS blocks /platform/*,
        # and revoke-sessions invalidates their pre-existing JWT across /auth/me & /auth/refresh
        monkeypatch.setenv("PLATFORM_OWNER_EMAILS", json.dumps([primary_admin_email]))
        get_settings.cache_clear()

        removed_platform_res = await async_client.get(
            "/api/v1/platform/overview",
            headers={"Authorization": f"Bearer {comp_adm_access}"},
        )
        assert removed_platform_res.status_code == 403

        # Pre-existing JWT still works on /auth/me until explicit session/token revocation:
        still_active_me = await async_client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {comp_adm_access}"})
        assert still_active_me.status_code == 200

        revoke_res = await async_client.post(
            f"/api/v1/platform/users/{comp_admin.id}/revoke-sessions",
            headers={**prim_hdr, "X-Forwarded-For": "203.0.113.45"},
            json={"reason": "Admin removed from allowlist; revoking pre-existing tokens"},
        )
        assert revoke_res.status_code == 200, revoke_res.text

        revoked_me = await async_client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {comp_adm_access}"})
        assert revoked_me.status_code == 401

        revoked_refresh = await async_client.post("/api/v1/auth/refresh", json={"refresh_token": comp_adm_refresh})
        assert revoked_refresh.status_code == 401
    finally:
        get_settings.cache_clear()
