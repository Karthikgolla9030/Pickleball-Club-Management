"""
Comprehensive Test Suite for Centralized Platform Banners and Club Promotional Ads.

Validates:
1. Global Platform Banners:
   - Platform Owner can retrieve, update, upload image, and reset Owner Home & Player Home banners.
   - Owner Home and Player Home banners are completely independent.
   - Public/Player/Club Owner read access to platform banners without administrative mutation privileges.
   - Non-platform-owners (Club Owners, Players) receive 403 Forbidden on update/upload/reset.
   - Resetting restores platform defaults with null custom image.
2. Club Promotional Ads:
   - Club Owner can create promotional ads with title, subtitle, CTA text/route, start/end dates.
   - Club Owner can update, activate/deactivate, reorder, and delete promotional ads.
   - Multi-tenant isolation: Club Owner A cannot mutate Club B's promotional ads.
   - Public club promotional ads endpoint returns only that club's active, scheduled ads.
3. Universal Promotional Ads Carousel:
   - Aggregates active promotional ads from multiple active clubs.
   - Excludes inactive ads.
   - Excludes ads with future start_date or past end_date.
   - Excludes ads belonging to inactive clubs.
"""
from __future__ import annotations

from decimal import Decimal
import io
import uuid
from datetime import datetime, timedelta, timezone

import pytest
from httpx import AsyncClient
from PIL import Image
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.security import hash_password
from app.models.club import Club
from app.models.club_membership import ClubMembership, ClubRole
from app.models.club_player_membership import ClubPlayerMembership, PlayerMembershipStatus
from app.models.court import Court, CourtEnvironment, CourtStatus
from app.models.event import Event, EventStatus, EventType, EventVisibility
from app.models.league import League, LeagueStatus
from app.models.lesson import Coach, Lesson, LessonStatus, LessonType
from app.models.membership import MembershipPlan, PlanDurationUnit, PlanStatus
from app.models.tournament import Tournament, TournamentFormat, TournamentStatus
from app.models.user import User
from tests.conftest import make_auth_header


async def seed_club_destination_entities(
    db: AsyncSession,
    club_id: uuid.UUID,
    prefix: str,
) -> dict:
    """Seed one eligible destination entity per supported promotional-ad module for a club."""
    now = datetime.now(timezone.utc)
    court = Court(
        club_id=club_id,
        name=f"{prefix} Court 1",
        court_number=1,
        indoor_outdoor=CourtEnvironment.OUTDOOR,
        status=CourtStatus.ACTIVE,
        is_active=True,
    )
    tournament = Tournament(
        club_id=club_id,
        name=f"{prefix} Open Championship",
        status=TournamentStatus.REGISTRATION_OPEN,
        format=TournamentFormat.ROUND_ROBIN,
        start_date=now + timedelta(days=5),
        end_date=now + timedelta(days=6),
        registration_open_at=now - timedelta(days=1),
        registration_close_at=now + timedelta(days=4),
    )
    league = League(
        club_id=club_id,
        name=f"{prefix} Summer Ladder",
        status=LeagueStatus.REGISTRATION_OPEN,
        number_of_weeks=6,
        registration_open_at=now - timedelta(days=1),
        registration_close_at=now + timedelta(days=4),
    )
    event = Event(
        club_id=club_id,
        title=f"{prefix} Social Mixer",
        event_type=EventType.SOCIAL,
        status=EventStatus.PUBLISHED,
        visibility=EventVisibility.PUBLIC,
        start_at=now + timedelta(days=3),
        end_at=now + timedelta(days=3, hours=2),
    )
    coach = Coach(club_id=club_id, name=f"{prefix} Coach")
    lesson_type = LessonType(
        club_id=club_id,
        name=f"{prefix} Dinking Clinic",
        duration_minutes=60,
        default_price=Decimal("35.00"),
    )
    plan = MembershipPlan(
        club_id=club_id,
        name=f"{prefix} Gold Membership",
        status=PlanStatus.ACTIVE,
        duration_unit=PlanDurationUnit.MONTHLY,
        price=Decimal("49.00"),
    )
    db.add_all([court, tournament, league, event, coach, lesson_type, plan])
    await db.flush()

    lesson = Lesson(
        club_id=club_id,
        lesson_type_id=lesson_type.id,
        coach_id=coach.id,
        court_id=court.id,
        title=f"{prefix} Third Shot Drops",
        start_at=now + timedelta(days=2),
        end_at=now + timedelta(days=2, hours=1),
        price=Decimal("35.00"),
        status=LessonStatus.PUBLISHED,
    )
    db.add(lesson)
    await db.flush()

    return {
        "court": court,
        "tournament": tournament,
        "league": league,
        "event": event,
        "lesson": lesson,
        "membership": plan,
    }


def make_test_image(format="JPEG", size=(120, 120), color="green") -> bytes:
    """Generate valid image bytes with genuine magic headers."""
    buf = io.BytesIO()
    img = Image.new("RGB", size, color=color)
    img.save(buf, format=format)
    return buf.getvalue()


async def create_user(
    db: AsyncSession,
    email: str = None,
    full_name: str = "Test User",
) -> User:
    email = email or f"user_{uuid.uuid4().hex[:8]}@test.local"
    user = User(
        email=email,
        hashed_password=hash_password("Secret123!"),
        full_name=full_name,
        is_active=True,
        is_verified=True,
    )
    db.add(user)
    await db.flush()
    return user


async def create_club(
    db: AsyncSession,
    name: str = None,
    is_active: bool = True,
) -> Club:
    suffix = uuid.uuid4().hex[:8]
    club = Club(
        name=name or f"Club {suffix}",
        slug=f"club-{suffix}",
        is_active=is_active,
    )
    db.add(club)
    await db.flush()
    return club


async def create_membership(
    db: AsyncSession,
    user_id: uuid.UUID,
    club_id: uuid.UUID,
    role: ClubRole,
) -> ClubMembership:
    m = ClubMembership(
        user_id=user_id,
        club_id=club_id,
        role=role,
        is_active=True,
    )
    db.add(m)
    await db.flush()
    return m


async def create_player_membership(
    db: AsyncSession,
    user_id: uuid.UUID,
    club_id: uuid.UUID,
    status: PlayerMembershipStatus = PlayerMembershipStatus.ACTIVE,
    expires_at: datetime | None = None,
) -> ClubPlayerMembership:
    pm = ClubPlayerMembership(
        user_id=user_id,
        club_id=club_id,
        status=status,
        expires_at=expires_at,
    )
    db.add(pm)
    await db.flush()
    return pm


# ─────────────────────────────────────────────────────────────────────────────
# 1. Platform Admin Global Home Page Banners
# ─────────────────────────────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_platform_banner_admin_crud_and_security(
    async_client: AsyncClient, db_session: AsyncSession
):
    settings = get_settings()
    admin_email = settings.PLATFORM_OWNER_EMAILS[0] if settings.PLATFORM_OWNER_EMAILS else "platform@aught2.com"
    platform_admin = await create_user(db_session, email=admin_email, full_name="Platform Owner")
    club_owner = await create_user(db_session, full_name="Regular Club Owner")
    await db_session.commit()

    # 1. Unauthenticated or public player can read all platform banners
    get_all_resp = await async_client.get("/api/v1/platform/banners")
    assert get_all_resp.status_code == 200
    all_banners = get_all_resp.json()
    assert "owner_home" in all_banners
    assert "player_home" in all_banners

    # 2. Non-admin (club owner) cannot update platform banner -> 403 Forbidden
    unauthorized_update = await async_client.put(
        "/api/v1/platform/banners/owner_home",
        json={"title": "Hacked Banner", "subtitle": "Should Fail"},
        headers=make_auth_header(club_owner),
    )
    assert unauthorized_update.status_code == 403

    # 3. Non-admin cannot upload platform banner image -> 403 Forbidden
    img_bytes = make_test_image(color="blue")
    unauthorized_upload = await async_client.post(
        "/api/v1/platform/banners/owner_home/upload",
        files={"file": ("test.jpg", img_bytes, "image/jpeg")},
        headers=make_auth_header(club_owner),
    )
    assert unauthorized_upload.status_code == 403

    # 4. Authorized Platform Admin can upload banner image for owner_home
    upload_resp = await async_client.post(
        "/api/v1/platform/banners/owner_home/upload",
        files={"file": ("owner_hero.jpg", img_bytes, "image/jpeg")},
        headers=make_auth_header(platform_admin),
    )
    assert upload_resp.status_code == 200
    uploaded_data = upload_resp.json()
    assert uploaded_data["image_url"] is not None
    assert "/uploads/platform_banners/" in uploaded_data["image_url"]

    # 5. Platform Admin updates title, subtitle, CTA for owner_home
    update_owner_resp = await async_client.put(
        "/api/v1/platform/banners/owner_home",
        json={
            "title": "Welcome Owner Dashboard",
            "subtitle": "Global centralized owner welcome hero",
            "cta_text": "View Courts",
            "cta_destination": "/(club)/courts",
        },
        headers=make_auth_header(platform_admin),
    )
    assert update_owner_resp.status_code == 200
    owner_data = update_owner_resp.json()
    assert owner_data["title"] == "Welcome Owner Dashboard"
    assert owner_data["cta_text"] == "View Courts"

    # 6. Player banner remains independent
    get_player_resp = await async_client.get("/api/v1/platform/banners/player_home")
    assert get_player_resp.status_code == 200
    player_data = get_player_resp.json()
    assert player_data["title"] != "Welcome Owner Dashboard"

    # 7. Platform Admin can update player_home banner
    update_player_resp = await async_client.put(
        "/api/v1/platform/banners/player_home",
        json={
            "title": "Hello Champions",
            "subtitle": "Discover tournaments & open play",
            "cta_text": "Join League",
            "cta_destination": "/(player)/leagues",
        },
        headers=make_auth_header(platform_admin),
    )
    assert update_player_resp.status_code == 200
    assert update_player_resp.json()["title"] == "Hello Champions"

    # 8. Platform Admin can reset banner back to platform default
    reset_resp = await async_client.delete(
        "/api/v1/platform/banners/owner_home",
        headers=make_auth_header(platform_admin),
    )
    assert reset_resp.status_code == 200
    reset_data = reset_resp.json()
    assert reset_data["image_url"] is None  # Reverts to built-in fallback


# ─────────────────────────────────────────────────────────────────────────────
# 2. Club Promotional Ads CRUD & Multi-Tenant Scoping
# ─────────────────────────────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_club_promotional_ads_crud_and_tenant_isolation(
    async_client: AsyncClient, db_session: AsyncSession
):
    owner_a = await create_user(db_session, full_name="Owner Club A")
    owner_b = await create_user(db_session, full_name="Owner Club B")
    club_a = await create_club(db_session, name="Austin Smash Pickleball")
    club_b = await create_club(db_session, name="Dallas Dinks Club")
    await create_membership(db_session, owner_a.id, club_a.id, ClubRole.CLUB_OWNER)
    await create_membership(db_session, owner_b.id, club_b.id, ClubRole.CLUB_OWNER)
    club_a_entities = await seed_club_destination_entities(db_session, club_a.id, "Austin")
    await db_session.commit()

    # 1. Owner A creates promotional ad for Club A linked to Club A's lesson
    create_payload = {
        "title": "Summer Clinic Special",
        "subtitle": "Get 20% off all July clinics",
        "tag": "SPECIAL OFFER",
        "image_url": "https://example.com/ad_summer.jpg",
        "destination_type": "lesson",
        "destination_id": str(club_a_entities["lesson"].id),
        "is_active": True,
    }
    create_resp = await async_client.post(
        f"/api/v1/clubs/{club_a.id}/promotional-ads",
        json=create_payload,
        headers=make_auth_header(owner_a),
    )
    assert create_resp.status_code == 201
    ad_a = create_resp.json()
    assert ad_a["title"] == "Summer Clinic Special"
    assert ad_a["club_id"] == str(club_a.id)
    assert ad_a["destination_type"] == "lesson"
    assert ad_a["destination_id"] == str(club_a_entities["lesson"].id)
    assert ad_a["cta_text"] is None
    assert ad_a["cta_route"] is None

    # 2. Owner B cannot update or delete Club A's ad -> 403 Forbidden
    update_attempt = await async_client.put(
        f"/api/v1/clubs/{club_a.id}/promotional-ads/{ad_a['id']}",
        json={"title": "Hacked Title"},
        headers=make_auth_header(owner_b),
    )
    assert update_attempt.status_code == 403

    delete_attempt = await async_client.delete(
        f"/api/v1/clubs/{club_a.id}/promotional-ads/{ad_a['id']}",
        headers=make_auth_header(owner_b),
    )
    assert delete_attempt.status_code == 403

    # 3. Authenticated club owner query for Club A ads returns Club A's ad
    get_club_a_ads = await async_client.get(
        f"/api/v1/clubs/{club_a.id}/promotional-ads?active_only=true",
        headers=make_auth_header(owner_a),
    )
    assert get_club_a_ads.status_code == 200
    club_a_ads = get_club_a_ads.json()
    assert len(club_a_ads) == 1
    assert club_a_ads[0]["id"] == ad_a["id"]

    # 3b. Active player member of Club A can read active ads, but NOT draft/inactive (?active_only=false -> 403)
    player_a = await create_user(db_session, full_name="Player A")
    outsider = await create_user(db_session, full_name="Outsider")
    await create_player_membership(db_session, player_a.id, club_a.id, PlayerMembershipStatus.ACTIVE)
    await db_session.commit()

    member_active_resp = await async_client.get(
        f"/api/v1/clubs/{club_a.id}/promotional-ads?active_only=true",
        headers=make_auth_header(player_a),
    )
    assert member_active_resp.status_code == 200
    assert len(member_active_resp.json()) == 1

    member_drafts_resp = await async_client.get(
        f"/api/v1/clubs/{club_a.id}/promotional-ads?active_only=false",
        headers=make_auth_header(player_a),
    )
    assert member_drafts_resp.status_code == 403

    # Non-member player and Owner B are denied access to Club A ads -> 403 Forbidden
    outsider_resp = await async_client.get(
        f"/api/v1/clubs/{club_a.id}/promotional-ads?active_only=true",
        headers=make_auth_header(outsider),
    )
    assert outsider_resp.status_code == 403

    # 4. Club B query by Owner B is completely empty (Club A ads do NOT leak to Club B)
    get_club_b_ads = await async_client.get(
        f"/api/v1/clubs/{club_b.id}/promotional-ads?active_only=true",
        headers=make_auth_header(owner_b),
    )
    assert get_club_b_ads.status_code == 200
    assert len(get_club_b_ads.json()) == 0

    # 5. Owner A can update ad status (deactivate)
    deactivate_resp = await async_client.put(
        f"/api/v1/clubs/{club_a.id}/promotional-ads/{ad_a['id']}",
        json={"is_active": False},
        headers=make_auth_header(owner_a),
    )
    assert deactivate_resp.status_code == 200
    assert deactivate_resp.json()["is_active"] is False

    # Once deactivated, active_only query returns empty for members and owners
    get_club_a_active = await async_client.get(
        f"/api/v1/clubs/{club_a.id}/promotional-ads?active_only=true",
        headers=make_auth_header(player_a),
    )
    assert get_club_a_active.status_code == 200
    assert len(get_club_a_active.json()) == 0

    # Owner A still sees deactivated ad with active_only=false
    get_club_a_all = await async_client.get(
        f"/api/v1/clubs/{club_a.id}/promotional-ads?active_only=false",
        headers=make_auth_header(owner_a),
    )
    assert get_club_a_all.status_code == 200
    assert len(get_club_a_all.json()) == 1

    # 6. Owner A deletes ad
    del_resp = await async_client.delete(
        f"/api/v1/clubs/{club_a.id}/promotional-ads/{ad_a['id']}",
        headers=make_auth_header(owner_a),
    )
    assert del_resp.status_code == 204


# ─────────────────────────────────────────────────────────────────────────────
# 3. Membership-Based Targeting, Global Ads, Expiry, Suspension & Security
# ─────────────────────────────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_player_promotional_ad_membership_targeting_and_security(
    async_client: AsyncClient, db_session: AsyncSession
):
    """
    Validates Scenarios 1-7:
    - Scenario 1 & 2: Member of Dink Buddies only sees Dink Buddies ads, never Shinchan Club ads.
    - Scenario 3: Active member of both Dink Buddies and Shinchan Club sees both rotated fairly.
    - Scenario 4: Leaving / suspending / expiring Shinchan membership removes Shinchan ads immediately.
    - Scenario 5: Platform Admin global ads appear regardless of club memberships.
    - Scenario 6: Unpublished, expired, future, or suspended-club ads are excluded.
    - Scenario 7: Unauthenticated or non-member attempts to fetch restricted club ads are rejected (401/403).
    """
    settings = get_settings()
    admin_email = settings.PLATFORM_OWNER_EMAILS[0]

    platform_admin = await create_user(db_session, email=admin_email, full_name="Platform Admin")
    owner_dink = await create_user(db_session, full_name="Owner Dink")
    owner_shinchan = await create_user(db_session, full_name="Owner Shinchan")
    owner_suspended = await create_user(db_session, full_name="Owner Suspended")
    player = await create_user(db_session, full_name="Enrolled Player")
    unaffiliated_player = await create_user(db_session, full_name="Unaffiliated Player")

    dink_club = await create_club(db_session, name="Dink Buddies", is_active=True)
    shinchan_club = await create_club(db_session, name="Shinchan Club", is_active=True)
    suspended_club = await create_club(db_session, name="Suspended Club", is_active=False)

    await create_membership(db_session, owner_dink.id, dink_club.id, ClubRole.CLUB_OWNER)
    await create_membership(db_session, owner_shinchan.id, shinchan_club.id, ClubRole.CLUB_OWNER)
    await create_membership(db_session, owner_suspended.id, suspended_club.id, ClubRole.CLUB_OWNER)

    # Enroll player in Dink Buddies ONLY (plus an active membership in suspended_club to test Scenario 6)
    await create_player_membership(db_session, player.id, dink_club.id, PlayerMembershipStatus.ACTIVE)
    await create_player_membership(db_session, player.id, suspended_club.id, PlayerMembershipStatus.ACTIVE)
    await seed_club_destination_entities(db_session, dink_club.id, "Dink")
    await seed_club_destination_entities(db_session, shinchan_club.id, "Shinchan")
    await seed_club_destination_entities(db_session, suspended_club.id, "Suspended")
    await db_session.commit()

    now = datetime.now(timezone.utc)
    yesterday = now - timedelta(days=1)
    tomorrow = now + timedelta(days=1)
    last_week = now - timedelta(days=7)
    next_week = now + timedelta(days=7)

    # Dink Buddies ads: 1 valid + 1 expired + 1 future
    dink_valid_resp = await async_client.post(
        f"/api/v1/clubs/{dink_club.id}/promotional-ads",
        json={
            "title": "Dink Active Valid",
            "image_url": "https://example.com/d1.jpg",
            "destination_type": "court_booking",
            "is_active": True,
        },
        headers=make_auth_header(owner_dink),
    )
    assert dink_valid_resp.status_code == 201
    await async_client.post(
        f"/api/v1/clubs/{dink_club.id}/promotional-ads",
        json={
            "title": "Dink Expired",
            "image_url": "https://example.com/d2.jpg",
            "destination_type": "court_booking",
            "start_date": last_week.isoformat(),
            "end_date": yesterday.isoformat(),
            "is_active": True,
        },
        headers=make_auth_header(owner_dink),
    )
    await async_client.post(
        f"/api/v1/clubs/{dink_club.id}/promotional-ads",
        json={
            "title": "Dink Future",
            "image_url": "https://example.com/d3.jpg",
            "destination_type": "court_booking",
            "start_date": tomorrow.isoformat(),
            "end_date": next_week.isoformat(),
            "is_active": True,
        },
        headers=make_auth_header(owner_dink),
    )

    # Shinchan Club ads: 1 active + 1 inactive draft
    await async_client.post(
        f"/api/v1/clubs/{shinchan_club.id}/promotional-ads",
        json={
            "title": "Shinchan Active Ad",
            "image_url": "https://example.com/s1.jpg",
            "destination_type": "court_booking",
            "is_active": True,
        },
        headers=make_auth_header(owner_shinchan),
    )
    await async_client.post(
        f"/api/v1/clubs/{shinchan_club.id}/promotional-ads",
        json={
            "title": "Shinchan Unpublished",
            "image_url": "https://example.com/s2.jpg",
            "destination_type": "court_booking",
            "is_active": False,
        },
        headers=make_auth_header(owner_shinchan),
    )

    # Suspended club ad: active slide inside inactive club -> must NOT leak
    await async_client.post(
        f"/api/v1/clubs/{suspended_club.id}/promotional-ads",
        json={
            "title": "Suspended Club Promo",
            "image_url": "https://example.com/x1.jpg",
            "destination_type": "court_booking",
            "is_active": True,
        },
        headers=make_auth_header(owner_suspended),
    )

    # Scenario 7a: Unauthenticated universal request rejected (401)
    anon_resp = await async_client.get("/api/v1/promotional-ads/universal")
    assert anon_resp.status_code == 401

    # Scenario 7b: Dink Buddies member cannot scrape Shinchan Club ads directly (403)
    for ep in [
        f"/api/v1/clubs/{shinchan_club.id}/promotional-ads?active_only=true",
        f"/api/v1/clubs/{shinchan_club.id}/promotional-ads?active_only=false",
        f"/api/v1/clubs/{shinchan_club.id}/carousel-slides?active_only=true",
    ]:
        forbidden_resp = await async_client.get(ep, headers=make_auth_header(player))
        assert forbidden_resp.status_code == 403

    # Scenario 1 & 2 & 6: Player in Dink Buddies only sees Dink Buddies' valid ad
    resp_1 = await async_client.get("/api/v1/promotional-ads/universal", headers=make_auth_header(player))
    assert resp_1.status_code == 200
    titles_1 = [a["title"] for a in resp_1.json()]
    assert titles_1 == ["Dink Active Valid"]
    assert resp_1.json()[0]["club_id"] == str(dink_club.id)
    assert resp_1.json()[0]["club_name"] == "Dink Buddies"
    assert resp_1.json()[0]["is_global"] is False

    # Unaffiliated player sees nothing when no global ad exists (no fallback leak)
    resp_unaff = await async_client.get(
        "/api/v1/promotional-ads/universal",
        headers=make_auth_header(unaffiliated_player),
    )
    assert resp_unaff.status_code == 200
    assert resp_unaff.json() == []

    # Scenario 3: Player joins Shinchan Club -> sees BOTH Dink Buddies and Shinchan Club ads
    shinchan_pm = await create_player_membership(
        db_session,
        player.id,
        shinchan_club.id,
        PlayerMembershipStatus.ACTIVE,
    )
    await db_session.commit()

    resp_multi = await async_client.get("/api/v1/promotional-ads/universal", headers=make_auth_header(player))
    assert resp_multi.status_code == 200
    titles_multi = [a["title"] for a in resp_multi.json()]
    assert set(titles_multi) == {"Dink Active Valid", "Shinchan Active Ad"}
    assert len(titles_multi) == 2

    # Scenario 4a: Membership suspended -> Shinchan ad disappears immediately
    shinchan_pm.status = PlayerMembershipStatus.SUSPENDED
    await db_session.commit()
    resp_susp = await async_client.get("/api/v1/promotional-ads/universal", headers=make_auth_header(player))
    assert [a["title"] for a in resp_susp.json()] == ["Dink Active Valid"]

    # Scenario 4b: Active status but expired expires_at -> still excluded!
    shinchan_pm.status = PlayerMembershipStatus.ACTIVE
    shinchan_pm.expires_at = yesterday
    await db_session.commit()
    resp_exp = await async_client.get("/api/v1/promotional-ads/universal", headers=make_auth_header(player))
    assert [a["title"] for a in resp_exp.json()] == ["Dink Active Valid"]

    # Scenario 4c: Membership deleted/removed -> excluded
    await db_session.delete(shinchan_pm)
    await db_session.commit()
    resp_del = await async_client.get("/api/v1/promotional-ads/universal", headers=make_auth_header(player))
    assert [a["title"] for a in resp_del.json()] == ["Dink Active Valid"]

    # Scenario 5: Platform Admin publishes global ad -> visible even to unaffiliated_player!
    non_admin_global = await async_client.post(
        "/api/v1/platform/promotional-ads",
        json={"title": "Fake Global", "image_url": "https://example.com/g0.jpg"},
        headers=make_auth_header(player),
    )
    assert non_admin_global.status_code == 403

    global_resp = await async_client.post(
        "/api/v1/platform/promotional-ads",
        json={
            "title": "Platform Championship 2026",
            "subtitle": "Open to all players nationwide",
            "tag": "GLOBAL",
            "image_url": "https://example.com/global.jpg",
            "cta_text": "Explore Now",
            "cta_route": "/player/tournaments",
            "target_audience": "all_players",
            "is_active": True,
        },
        headers=make_auth_header(platform_admin),
    )
    assert global_resp.status_code == 201

    resp_unaff_with_global = await async_client.get(
        "/api/v1/promotional-ads/universal",
        headers=make_auth_header(unaffiliated_player),
    )
    assert resp_unaff_with_global.status_code == 200
    assert [a["title"] for a in resp_unaff_with_global.json()] == ["Platform Championship 2026"]
    assert resp_unaff_with_global.json()[0]["is_global"] is True
    assert resp_unaff_with_global.json()[0]["club_id"] is None

    # Member player sees BOTH global ad and Dink Buddies ad (still NOT Shinchan Club!)
    resp_member_with_global = await async_client.get(
        "/api/v1/promotional-ads/universal",
        headers=make_auth_header(player),
    )
    titles_final = [a["title"] for a in resp_member_with_global.json()]
    assert titles_final == ["Platform Championship 2026", "Dink Active Valid"]
    assert "Shinchan Active Ad" not in titles_final


# ─────────────────────────────────────────────────────────────────────────────
# 4. Structured Destinations, Cross-Club Security & Click Resolution
# ─────────────────────────────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_structured_ad_destinations_security_and_resolution(
    async_client: AsyncClient, db_session: AsyncSession
):
    """
    Validates Section 10 end-to-end rules:
    - Destination options exclude Open Play and return only the club's own active/published entities.
    - Creating/updating ads for all 6 modules persists structured destinations with cta_text/cta_route = None.
    - Cross-club entity IDs (e.g. Dink Buddies linking Shinchan Club tournament) are rejected (400).
    - Resolve endpoint returns exact portal routes + params for player and club portals.
    - Cancelled/unpublished/revoked targets return valid=False with a clear user-facing reason.
    - audience_scope='all_players' makes club ads discoverable while 'club_members' restricts to active members.
    """
    owner_dink = await create_user(db_session, full_name="Owner Dink Destinations")
    owner_shinchan = await create_user(db_session, full_name="Owner Shinchan Destinations")
    member_player = await create_user(db_session, full_name="Dink Member")
    outsider_player = await create_user(db_session, full_name="Outside Player")

    dink_club = await create_club(db_session, name="Dink Buddies Pro", is_active=True)
    shinchan_club = await create_club(db_session, name="Shinchan Smash", is_active=True)

    await create_membership(db_session, owner_dink.id, dink_club.id, ClubRole.CLUB_OWNER)
    await create_membership(db_session, owner_shinchan.id, shinchan_club.id, ClubRole.CLUB_OWNER)
    dink_pm = await create_player_membership(
        db_session, member_player.id, dink_club.id, PlayerMembershipStatus.ACTIVE
    )

    dink_entities = await seed_club_destination_entities(db_session, dink_club.id, "Dink")
    shinchan_entities = await seed_club_destination_entities(db_session, shinchan_club.id, "Shinchan")
    await db_session.commit()

    # 1. Non-admin cannot fetch club destination options; Owner Dink gets exact club-scoped options without open_play
    forbidden_opts = await async_client.get(
        f"/api/v1/clubs/{dink_club.id}/promotional-ads/destination-options?destination_type=tournament",
        headers=make_auth_header(member_player),
    )
    assert forbidden_opts.status_code == 403

    open_play_opts = await async_client.get(
        f"/api/v1/clubs/{dink_club.id}/promotional-ads/destination-options?destination_type=open_play",
        headers=make_auth_header(owner_dink),
    )
    assert open_play_opts.status_code == 400

    for dest_type in ("tournament", "league", "event", "lesson", "membership", "court_booking"):
        opts_resp = await async_client.get(
            f"/api/v1/clubs/{dink_club.id}/promotional-ads/destination-options?destination_type={dest_type}",
            headers=make_auth_header(owner_dink),
        )
        assert opts_resp.status_code == 200
        opts = opts_resp.json()
        assert len(opts) >= 1
        for opt in opts:
            assert opt["destination_type"] == dest_type
            assert not opt["title"].startswith("Shinchan ")

    # 2. Cross-club entity spoofing must fail with 400
    cross_club_resp = await async_client.post(
        f"/api/v1/clubs/{dink_club.id}/promotional-ads",
        json={
            "title": "Spoofed Tournament",
            "image_url": "https://example.com/spoof.jpg",
            "destination_type": "tournament",
            "destination_id": str(shinchan_entities["tournament"].id),
            "audience_scope": "club_members",
            "is_active": True,
        },
        headers=make_auth_header(owner_dink),
    )
    assert cross_club_resp.status_code == 400

    # 3. Missing destination_id for tournament (non-court_booking) must fail
    missing_id_resp = await async_client.post(
        f"/api/v1/clubs/{dink_club.id}/promotional-ads",
        json={
            "title": "Missing Tourney ID",
            "image_url": "https://example.com/miss.jpg",
            "destination_type": "tournament",
            "is_active": True,
        },
        headers=make_auth_header(owner_dink),
    )
    assert missing_id_resp.status_code in (400, 422)

    # 4. Create one ad per supported destination type & verify exact resolution on player + club portals
    expected_routes = {
        "tournament": (
            str(dink_entities["tournament"].id),
            "/player/tournament-details",
            {"id": str(dink_entities["tournament"].id)},
            "/club-portal/tournament-details",
            {"tournamentId": str(dink_entities["tournament"].id)},
        ),
        "league": (
            str(dink_entities["league"].id),
            "/player/league-details",
            {"id": str(dink_entities["league"].id)},
            "/club-portal/league-details",
            {"id": str(dink_entities["league"].id)},
        ),
        "event": (
            str(dink_entities["event"].id),
            "/player/events",
            {"id": str(dink_entities["event"].id), "clubId": str(dink_club.id)},
            "/club-portal/event-details",
            {"id": str(dink_entities["event"].id), "clubId": str(dink_club.id)},
        ),
        "lesson": (
            str(dink_entities["lesson"].id),
            "/player/lessons",
            {"id": str(dink_entities["lesson"].id), "clubId": str(dink_club.id)},
            "/club-portal/lesson-details",
            {"id": str(dink_entities["lesson"].id), "clubId": str(dink_club.id)},
        ),
        "membership": (
            str(dink_entities["membership"].id),
            "/player/club-details",
            {"id": str(dink_club.id), "planId": str(dink_entities["membership"].id)},
            "/club-portal/memberships",
            {"planId": str(dink_entities["membership"].id)},
        ),
        "court_booking": (
            None,
            "/player/courts",
            {"clubId": str(dink_club.id)},
            "/club-portal/bookings",
            {},
        ),
    }

    created_ads = {}
    for dest_type, (dest_id, p_route, p_params, c_route, c_params) in expected_routes.items():
        create_res = await async_client.post(
            f"/api/v1/clubs/{dink_club.id}/promotional-ads",
            json={
                "title": f"Promo {dest_type}",
                "subtitle": f"Subtitle {dest_type}",
                "tag": dest_type.upper(),
                "image_url": f"https://example.com/{dest_type}.jpg",
                "destination_type": dest_type,
                "destination_id": dest_id,
                "audience_scope": "club_members",
                "is_active": True,
            },
            headers=make_auth_header(owner_dink),
        )
        assert create_res.status_code == 201, create_res.text
        body = create_res.json()
        assert body["cta_text"] is None
        assert body["cta_route"] is None
        assert body["needs_destination_update"] is False
        created_ads[dest_type] = body

        # Resolve as Player
        res_p = await async_client.get(
            f"/api/v1/promotional-ads/{body['id']}/resolve?portal=player",
            headers=make_auth_header(member_player),
        )
        assert res_p.status_code == 200
        rp = res_p.json()
        assert rp["valid"] is True
        assert rp["target_route"] == p_route
        assert rp["target_params"] == p_params

        # Resolve as Club Owner
        res_c = await async_client.get(
            f"/api/v1/promotional-ads/{body['id']}/resolve?portal=club",
            headers=make_auth_header(owner_dink),
        )
        assert res_c.status_code == 200
        rc = res_c.json()
        assert rc["valid"] is True
        assert rc["target_route"] == c_route
        assert rc["target_params"] == c_params

    # 5. Outsider player NEVER sees club-specific ads (even if a legacy DB row has audience_scope='all_players')
    outsider_blocked = await async_client.get(
        f"/api/v1/promotional-ads/{created_ads['tournament']['id']}/resolve?portal=player",
        headers=make_auth_header(outsider_player),
    )
    assert outsider_blocked.status_code == 200
    assert outsider_blocked.json()["valid"] is False

    # API rejects setting audience_scope='all_players' on club-owned ads
    reject_all_players = await async_client.put(
        f"/api/v1/clubs/{dink_club.id}/promotional-ads/{created_ads['event']['id']}",
        json={"audience_scope": "all_players"},
        headers=make_auth_header(owner_dink),
    )
    assert reject_all_players.status_code == 422

    # Even if an older DB row directly carries audience_scope='all_players', backend refuses to leak it to non-members
    from sqlalchemy import update as sa_update
    from app.models.club_asset import ClubCarouselSlide
    await db_session.execute(
        sa_update(ClubCarouselSlide)
        .where(ClubCarouselSlide.id == uuid.UUID(created_ads["event"]["id"]))
        .values(audience_scope="all_players")
    )
    await db_session.commit()

    outsider_feed = await async_client.get(
        "/api/v1/promotional-ads/universal",
        headers=make_auth_header(outsider_player),
    )
    assert outsider_feed.status_code == 200
    assert outsider_feed.json() == []

    outsider_resolve = await async_client.get(
        f"/api/v1/promotional-ads/{created_ads['event']['id']}/resolve?portal=player",
        headers=make_auth_header(outsider_player),
    )
    assert outsider_resolve.status_code == 200
    assert outsider_resolve.json()["valid"] is False

    outsider_club_list = await async_client.get(
        f"/api/v1/clubs/{dink_club.id}/promotional-ads?active_only=true",
        headers=make_auth_header(outsider_player),
    )
    assert outsider_club_list.status_code == 403

    # 6. Cancelling the underlying tournament makes click resolution safely report unavailability
    dink_entities["tournament"].status = TournamentStatus.CANCELLED
    await db_session.commit()

    cancelled_res = await async_client.get(
        f"/api/v1/promotional-ads/{created_ads['tournament']['id']}/resolve?portal=player",
        headers=make_auth_header(member_player),
    )
    assert cancelled_res.status_code == 200
    assert cancelled_res.json()["valid"] is False
    assert cancelled_res.json()["reason"]

    # 7. Revoking player's club membership invalidates club_members ad resolution immediately
    dink_pm.status = PlayerMembershipStatus.SUSPENDED
    await db_session.commit()

    revoked_res = await async_client.get(
        f"/api/v1/promotional-ads/{created_ads['league']['id']}/resolve?portal=player",
        headers=make_auth_header(member_player),
    )
    assert revoked_res.status_code == 200
    assert revoked_res.json()["valid"] is False


@pytest.mark.asyncio
async def test_realtime_websocket_club_room_synchronization():
    """
    Validates real-time server WebSocket channel synchronization across membership/staff lifecycle:
    - Player subscribed to Club A only receives Club A events (never unjoined Club B).
    - Membership approval / active join automatically subscribes user sockets to Club B.
    - Membership revocation / suspension delivers the revocation event first, then unsubscribes Club B.
    - Staff deactivation unsubscribes the staff user from Club B immediately.
    """
    import json
    from app.core.events import EventType, dispatch_event
    from app.core.websocket_manager import WebSocketManager, ws_manager as global_ws_manager
    import app.core.events as events_mod

    class DummyWS:
        def __init__(self):
            self.sent: list[dict] = []

        async def accept(self):
            pass

        async def send_text(self, text: str):
            self.sent.append(json.loads(text))

    mgr = WebSocketManager()
    orig_mgr = events_mod.ws_manager
    events_mod.ws_manager = mgr
    try:
        player_id = uuid.uuid4()
        staff_id = uuid.uuid4()
        club_a = uuid.uuid4()
        club_b = uuid.uuid4()

        ws_player = DummyWS()
        ws_staff = DummyWS()
        await mgr.connect(ws_player, user_id=str(player_id), club_ids=[str(club_a)])
        await mgr.connect(ws_staff, user_id=str(staff_id), club_ids=[str(club_b)])

        # Club B ad update must NOT reach player who only joined Club A
        await mgr.broadcast_to_club(str(club_b), {"type": "promotional_ad.updated", "club_id": str(club_b)})
        assert len(ws_player.sent) == 0
        assert len(ws_staff.sent) == 1

        # Player membership approved in Club B -> delivers event AND subscribes socket to Club B
        await dispatch_event(
            event_type=EventType.MEMBERSHIP_APPROVED,
            data={"user_id": str(player_id), "club_id": str(club_b), "status": "active"},
            club_id=club_b,
            user_id=player_id,
        )
        assert any(m["type"] == "membership.approved" for m in ws_player.sent)

        ws_player.sent.clear()
        await mgr.broadcast_to_club(str(club_b), {"type": "promotional_ad.updated", "club_id": str(club_b)})
        assert len(ws_player.sent) == 1

        # Player membership revoked in Club B -> receives revocation notice, then unsubscribed from Club B
        ws_player.sent.clear()
        await dispatch_event(
            event_type=EventType.MEMBERSHIP_REVOKED,
            data={"user_id": str(player_id), "club_id": str(club_b), "status": "suspended"},
            club_id=club_b,
            user_id=player_id,
        )
        assert any(m["type"] == "membership.revoked" for m in ws_player.sent)

        ws_player.sent.clear()
        await mgr.broadcast_to_club(str(club_b), {"type": "promotional_ad.updated", "club_id": str(club_b)})
        assert len(ws_player.sent) == 0

        # Staff deactivation unsubscribes staff socket from Club B
        ws_staff.sent.clear()
        await dispatch_event(
            event_type=EventType.CLUB_STAFF_UPDATED,
            data={"user_id": str(staff_id), "club_id": str(club_b), "is_active": False},
            club_id=club_b,
            user_id=staff_id,
        )
        assert any(m["type"] == "club.staff.updated" for m in ws_staff.sent)

        ws_staff.sent.clear()
        await mgr.broadcast_to_club(str(club_b), {"type": "promotional_ad.updated", "club_id": str(club_b)})
        assert len(ws_staff.sent) == 0
    finally:
        events_mod.ws_manager = orig_mgr
        _ = global_ws_manager
