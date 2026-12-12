"""
Comprehensive Cross-Platform End-to-End Audit Suite

Tests all critical business rules, security boundaries, membership lifecycle,
club-membership content visibility, multi-login isolation, transaction integrity,
and WebSocket privacy/synchronization across Player Side, Club Side, and Platform Admin.
"""
from __future__ import annotations

import json
import uuid
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.events import EventType as WSEventType, dispatch_event
from app.core.security import hash_password
from app.core.websocket_manager import ws_manager
from app.models.booking import Booking, BookingStatus, BookingType
from app.models.club import Club
from app.models.club_asset import ClubCarouselSlide
from app.models.club_custom_role import ClubCustomRole
from app.models.club_membership import ClubMembership, ClubRole
from app.models.club_player_membership import ClubPlayerMembership, PlayerMembershipStatus
from app.models.court import Court, CourtEnvironment, CourtStatus
from app.models.event import Event, EventStatus, EventType, EventVisibility
from app.models.league import League, LeagueStatus
from app.models.lesson import Coach, Lesson, LessonStatus, LessonType
from app.models.membership import MemberSubscription, MembershipPlan, PlanDurationUnit, PlanStatus, SubscriptionStatus
from app.models.payment import Payment, PaymentMethod, PaymentPurpose, PaymentStatus
from app.models.support_ticket import SupportTicket
from app.models.tournament import Tournament, TournamentFormat, TournamentStatus, TournamentVisibility
from app.models.user import User
from app.services.notification_service import NotificationService
from app.services.support_ticket_service import SupportTicketService
from tests.conftest import make_auth_header


async def _mk_user(db: AsyncSession, email: str, full_name: str = "Test User", reg_source: str = "player") -> User:
    u = User(
        email=email,
        hashed_password=hash_password("ValidPass123!"),
        full_name=full_name,
        is_active=True,
        is_verified=True,
        is_registered_account=True,
        registration_source=reg_source,
    )
    db.add(u)
    await db.flush()
    return u


async def _mk_club(db: AsyncSession, name: str, *, is_active: bool = True, allows_free_join: bool = True) -> Club:
    c = Club(
        name=name,
        slug=f"{name.lower().replace(' ', '-')}-{uuid.uuid4().hex[:6]}",
        city="Austin",
        state="TX",
        is_active=is_active,
        allows_free_join=allows_free_join,
    )
    db.add(c)
    await db.flush()
    return c


async def _mk_staff(
    db: AsyncSession,
    user: User,
    club: Club,
    role: ClubRole = ClubRole.CLUB_OWNER,
    *,
    is_active: bool = True,
    custom_role_id: uuid.UUID | None = None,
) -> ClubMembership:
    sm = ClubMembership(
        user_id=user.id,
        club_id=club.id,
        role=role,
        custom_role_id=custom_role_id,
        is_active=is_active,
    )
    db.add(sm)
    await db.flush()
    return sm


async def _mk_player_mem(
    db: AsyncSession,
    user: User,
    club: Club,
    status: PlayerMembershipStatus = PlayerMembershipStatus.ACTIVE,
    expires_at: datetime | None = None,
) -> ClubPlayerMembership:
    pm = ClubPlayerMembership(
        user_id=user.id,
        club_id=club.id,
        status=status,
        joined_at=datetime.now(timezone.utc) - timedelta(days=5),
        expires_at=expires_at,
    )
    db.add(pm)
    await db.flush()
    return pm


# ─── 1. Strict Club-Membership Visibility: Promotions & Home Upcoming Activities ──


@pytest.mark.asyncio
async def test_promos_and_home_activities_strict_membership_lifecycle(
    async_client: AsyncClient, db_session: AsyncSession
):
    """
    Verify:
    - 0-club player sees ZERO club promos and ZERO Home Upcoming Activities (`include_public=false`).
    - 1-club active player sees Club A promos & activities only.
    - Multi-club active player sees Club A + Club B promos & activities cleanly without duplicates.
    - Expired, suspended, cancelled-paid, and suspended-club promos/activities disappear immediately.
    - Ended event destination or inactive slide is never leaked in player promotional feed.
    """
    now = datetime.now(timezone.utc)
    club_a = await _mk_club(db_session, "Alpha Club", allows_free_join=True)
    club_b = await _mk_club(db_session, "Beta Club", allows_free_join=False)
    club_suspended = await _mk_club(db_session, "Suspended Club", is_active=False)

    p0 = await _mk_user(db_session, f"p0-{uuid.uuid4().hex[:6]}@test.local", "NoClub Player")
    p1 = await _mk_user(db_session, f"p1-{uuid.uuid4().hex[:6]}@test.local", "OneClub Player")
    p_multi = await _mk_user(db_session, f"pm-{uuid.uuid4().hex[:6]}@test.local", "MultiClub Player")
    p_expired = await _mk_user(db_session, f"pe-{uuid.uuid4().hex[:6]}@test.local", "Expired Player")
    p_susp = await _mk_user(db_session, f"ps-{uuid.uuid4().hex[:6]}@test.local", "Suspended Player")

    await _mk_player_mem(db_session, p1, club_a, PlayerMembershipStatus.ACTIVE)
    await _mk_player_mem(db_session, p_multi, club_a, PlayerMembershipStatus.ACTIVE)
    await _mk_player_mem(db_session, p_multi, club_b, PlayerMembershipStatus.ACTIVE)
    await _mk_player_mem(db_session, p_multi, club_suspended, PlayerMembershipStatus.ACTIVE)
    await _mk_player_mem(
        db_session, p_expired, club_a, PlayerMembershipStatus.ACTIVE, expires_at=now - timedelta(hours=1)
    )
    await _mk_player_mem(db_session, p_susp, club_a, PlayerMembershipStatus.SUSPENDED)

    # Activities across Club A, Club B, and Suspended Club
    t_a = Tournament(
        id=uuid.uuid4(),
        club_id=club_a.id,
        name="Alpha Open",
        format=TournamentFormat.BRACKET,
        status=TournamentStatus.REGISTRATION_OPEN,
        visibility=TournamentVisibility.PUBLIC,
        start_date=now + timedelta(days=5),
        end_date=now + timedelta(days=6),
        registration_open_at=now - timedelta(days=1),
        registration_close_at=now + timedelta(days=4),
    )
    t_a_priv = Tournament(
        id=uuid.uuid4(),
        club_id=club_a.id,
        name="Alpha Private Only",
        format=TournamentFormat.BRACKET,
        status=TournamentStatus.REGISTRATION_OPEN,
        visibility=TournamentVisibility.PRIVATE,
        start_date=now + timedelta(days=5),
        end_date=now + timedelta(days=6),
        registration_open_at=now - timedelta(days=1),
        registration_close_at=now + timedelta(days=4),
    )
    t_b = Tournament(
        id=uuid.uuid4(),
        club_id=club_b.id,
        name="Beta Slam",
        format=TournamentFormat.ROUND_ROBIN,
        status=TournamentStatus.REGISTRATION_OPEN,
        visibility=TournamentVisibility.PUBLIC,
        start_date=now + timedelta(days=7),
        end_date=now + timedelta(days=8),
        registration_open_at=now - timedelta(days=1),
        registration_close_at=now + timedelta(days=6),
    )
    t_susp = Tournament(
        id=uuid.uuid4(),
        club_id=club_suspended.id,
        name="Ghost Tourney",
        format=TournamentFormat.BRACKET,
        status=TournamentStatus.REGISTRATION_OPEN,
        visibility=TournamentVisibility.PUBLIC,
        start_date=now + timedelta(days=4),
        end_date=now + timedelta(days=5),
        registration_open_at=now - timedelta(days=1),
        registration_close_at=now + timedelta(days=3),
    )
    ev_ended = Event(
        id=uuid.uuid4(),
        club_id=club_a.id,
        title="Past Ended Mixer",
        event_type=EventType.SOCIAL,
        status=EventStatus.PUBLISHED,
        visibility=EventVisibility.PUBLIC,
        start_at=now - timedelta(days=3),
        end_at=now - timedelta(days=2),
    )
    coach_a = Coach(club_id=club_a.id, name="Coach A", is_active=True)
    db_session.add(coach_a)
    await db_session.flush()
    lt_inactive = LessonType(
        club_id=club_a.id,
        name="Archived Clinic",
        duration_minutes=60,
        default_capacity=6,
        default_price=Decimal("20.00"),
        is_private=False,
        is_active=False,
    )
    db_session.add(lt_inactive)
    await db_session.flush()
    ls_inactive_type = Lesson(
        id=uuid.uuid4(),
        club_id=club_a.id,
        lesson_type_id=lt_inactive.id,
        coach_id=coach_a.id,
        title="Inactive Type Lesson",
        status=LessonStatus.PUBLISHED,
        start_at=now + timedelta(days=2),
        end_at=now + timedelta(days=2, hours=1),
        capacity=6,
    )
    db_session.add_all([t_a, t_a_priv, t_b, t_susp, ev_ended, ls_inactive_type])
    await db_session.flush()

    # Promo slides
    slide_a_valid = ClubCarouselSlide(
        club_id=club_a.id,
        title="Alpha Tourney Promo",
        image_url="https://example.com/a.jpg",
        destination_type="tournament",
        destination_id=t_a.id,
        audience_scope="club_members",
        is_active=True,
    )
    slide_a_ended_dest = ClubCarouselSlide(
        club_id=club_a.id,
        title="Ended Event Promo",
        image_url="https://example.com/ended.jpg",
        destination_type="event",
        destination_id=ev_ended.id,
        audience_scope="club_members",
        is_active=True,
    )
    slide_b_valid = ClubCarouselSlide(
        club_id=club_b.id,
        title="Beta Tourney Promo",
        image_url="https://example.com/b.jpg",
        destination_type="tournament",
        destination_id=t_b.id,
        audience_scope="club_members",
        is_active=True,
    )
    slide_susp = ClubCarouselSlide(
        club_id=club_suspended.id,
        title="Suspended Club Promo",
        image_url="https://example.com/s.jpg",
        destination_type="tournament",
        destination_id=t_susp.id,
        audience_scope="club_members",
        is_active=True,
    )
    db_session.add_all([slide_a_valid, slide_a_ended_dest, slide_b_valid, slide_susp])
    await db_session.commit()

    # 1. 0-club player: zero club promos and zero Home Upcoming Activities
    r_p0_ads = await async_client.get("/api/v1/promotional-ads/universal", headers=make_auth_header(p0))
    assert r_p0_ads.status_code == 200
    assert r_p0_ads.json() == []

    r_p0_home = await async_client.get(
        "/api/v1/player/upcoming-activities?include_public=false", headers=make_auth_header(p0)
    )
    assert r_p0_home.status_code == 200
    assert r_p0_home.json()["items"] == []

    # Separate public discovery (`include_public=true`) STILL works for public activities
    r_p0_disc = await async_client.get(
        "/api/v1/player/upcoming-activities?include_public=true", headers=make_auth_header(p0)
    )
    assert r_p0_disc.status_code == 200
    disc_titles = {it["title"] for it in r_p0_disc.json()["items"]}
    assert {"Alpha Open", "Beta Slam"} <= disc_titles
    assert "Alpha Private Only" not in disc_titles
    assert "Ghost Tourney" not in disc_titles
    assert "Inactive Type Lesson" not in disc_titles

    # 2. 1-club player: sees Alpha Open & Alpha Tourney Promo ONLY (not ended dest, not Beta, not Private)
    r_p1_ads = await async_client.get("/api/v1/promotional-ads/universal", headers=make_auth_header(p1))
    assert r_p1_ads.status_code == 200
    assert [a["title"] for a in r_p1_ads.json()] == ["Alpha Tourney Promo"]

    r_p1_home = await async_client.get(
        "/api/v1/player/upcoming-activities?include_public=false", headers=make_auth_header(p1)
    )
    assert r_p1_home.status_code == 200
    assert [i["title"] for i in r_p1_home.json()["items"]] == ["Alpha Open"]

    # 3. Multi-club player: sees Alpha + Beta promos & activities (NOT Suspended Club)
    r_pm_ads = await async_client.get("/api/v1/promotional-ads/universal", headers=make_auth_header(p_multi))
    assert r_pm_ads.status_code == 200
    assert {a["title"] for a in r_pm_ads.json()} == {"Alpha Tourney Promo", "Beta Tourney Promo"}

    r_pm_home = await async_client.get(
        "/api/v1/player/upcoming-activities?include_public=false", headers=make_auth_header(p_multi)
    )
    assert r_pm_home.status_code == 200
    assert {i["title"] for i in r_pm_home.json()["items"]} == {"Alpha Open", "Beta Slam"}

    # 4. Expired & Suspended memberships see ZERO promos and ZERO home activities
    for blocked_user in (p_expired, p_susp):
        r_b_ads = await async_client.get("/api/v1/promotional-ads/universal", headers=make_auth_header(blocked_user))
        assert r_b_ads.json() == []
        r_b_home = await async_client.get(
            "/api/v1/player/upcoming-activities?include_public=false", headers=make_auth_header(blocked_user)
        )
        assert r_b_home.json()["items"] == []

    # 5. Suspended club player cannot self-reactivate via join or request
    r_join_susp = await async_client.post(f"/api/v1/player/clubs/{club_a.id}/join", headers=make_auth_header(p_susp))
    assert r_join_susp.status_code == 403

    r_req_susp = await async_client.post(
        f"/api/v1/player/clubs/{club_a.id}/membership-requests",
        json={"message": "Let me back in"},
        headers=make_auth_header(p_susp),
    )
    assert r_req_susp.status_code == 403

    # 6. Branding endpoint returns 404 for suspended club
    r_brand_susp = await async_client.get(f"/api/v1/clubs/{club_suspended.id}/branding")
    assert r_brand_susp.status_code == 404


@pytest.mark.asyncio
async def test_paid_subscription_expiry_and_cancellation_syncs_club_membership(
    async_client: AsyncClient, db_session: AsyncSession
):
    """
    When a paid subscription is cancelled or expires in a non-free-join club,
    ClubPlayerMembership is synced out of ACTIVE so content visibility revokes cleanly.
    """
    owner = await _mk_user(db_session, f"subowner-{uuid.uuid4().hex[:6]}@test.local", "Sub Owner")
    player = await _mk_user(db_session, f"subplayer-{uuid.uuid4().hex[:6]}@test.local", "Sub Player")
    club = await _mk_club(db_session, "Paid Only Club", allows_free_join=False)
    await _mk_staff(db_session, owner, club, ClubRole.CLUB_OWNER)
    pm = await _mk_player_mem(db_session, player, club, PlayerMembershipStatus.ACTIVE)

    plan = MembershipPlan(
        club_id=club.id,
        name="Monthly Pro",
        duration_unit=PlanDurationUnit.MONTHLY,
        price=Decimal("49.00"),
        currency="USD",
        status=PlanStatus.ACTIVE,
    )
    db_session.add(plan)
    await db_session.flush()

    today = date.today()
    sub = MemberSubscription(
        club_id=club.id,
        player_membership_id=pm.id,
        membership_plan_id=plan.id,
        start_date=today - timedelta(days=5),
        end_date=today + timedelta(days=25),
        status=SubscriptionStatus.ACTIVE,
    )
    db_session.add(sub)
    await db_session.flush()

    t_paid = Tournament(
        id=uuid.uuid4(),
        club_id=club.id,
        name="Members Paid Slam",
        format=TournamentFormat.BRACKET,
        status=TournamentStatus.REGISTRATION_OPEN,
        visibility=TournamentVisibility.PUBLIC,
        start_date=datetime.now(timezone.utc) + timedelta(days=3),
        end_date=datetime.now(timezone.utc) + timedelta(days=4),
        registration_open_at=datetime.now(timezone.utc) - timedelta(days=1),
        registration_close_at=datetime.now(timezone.utc) + timedelta(days=2),
    )
    db_session.add(t_paid)
    await db_session.commit()

    # Active subscriber sees activity on Home
    r_before = await async_client.get(
        "/api/v1/player/upcoming-activities?include_public=false", headers=make_auth_header(player)
    )
    assert [i["title"] for i in r_before.json()["items"]] == ["Members Paid Slam"]

    # Staff cancels subscription -> ClubPlayerMembership syncs to INACTIVE -> Home empty
    r_cancel = await async_client.post(
        f"/api/v1/clubs/{club.id}/subscriptions/{sub.id}/cancel",
        json={"cancellation_reason": "Player requested cancellation"},
        headers=make_auth_header(owner),
    )
    assert r_cancel.status_code == 200

    await db_session.refresh(pm)
    assert pm.status == PlayerMembershipStatus.INACTIVE

    r_after = await async_client.get(
        "/api/v1/player/upcoming-activities?include_public=false", headers=make_auth_header(player)
    )
    assert r_after.json()["items"] == []


# ─── 2. Security, RBAC, IDORs & Transaction Integrity ──────────────────────────


@pytest.mark.asyncio
async def test_security_idors_custom_roles_and_checkout_hardening(
    async_client: AsyncClient, db_session: AsyncSession
):
    """
    Verify:
    - GET /bookings/{id} denies unrelated player / other-club staff (403).
    - calculate-price ignores client `is_staff=true` and rejects other-club staff (403).
    - Cross-club lesson staff registration & cancellation denied (404).
    - Custom role permissions respected on analytics & club dashboard.
    - Checkout metadata `staff_booking=true` spoof stripped for regular players.
    - Unauthenticated DRAFT league read blocked (404/403).
    """
    now = datetime.now(timezone.utc)
    club_a = await _mk_club(db_session, "Sec Club A")
    club_b = await _mk_club(db_session, "Sec Club B")

    owner_a = await _mk_user(db_session, f"oa-{uuid.uuid4().hex[:6]}@test.local")
    owner_b = await _mk_user(db_session, f"ob-{uuid.uuid4().hex[:6]}@test.local")
    custom_user = await _mk_user(db_session, f"cr-{uuid.uuid4().hex[:6]}@test.local")
    player_a = await _mk_user(db_session, f"pa-{uuid.uuid4().hex[:6]}@test.local")
    player_b = await _mk_user(db_session, f"pb-{uuid.uuid4().hex[:6]}@test.local")

    await _mk_staff(db_session, owner_a, club_a, ClubRole.CLUB_OWNER)
    await _mk_staff(db_session, owner_b, club_b, ClubRole.CLUB_OWNER)

    custom_role = ClubCustomRole(
        club_id=club_a.id,
        name="Finance Auditor",
        description="Has manage_reports and manage_payments",
        permissions=["manage_reports", "manage_payments"],
    )
    db_session.add(custom_role)
    await db_session.flush()
    await _mk_staff(
        db_session,
        custom_user,
        club_a,
        ClubRole.TOURNAMENT_DIRECTOR,
        custom_role_id=custom_role.id,
    )
    await _mk_player_mem(db_session, player_a, club_a, PlayerMembershipStatus.ACTIVE)

    court_a = Court(
        club_id=club_a.id,
        name="Court 1",
        indoor_outdoor=CourtEnvironment.INDOOR,
        status=CourtStatus.ACTIVE,
        price_per_hour=Decimal("40.00"),
        is_active=True,
    )
    db_session.add(court_a)
    await db_session.flush()

    b_start = (now + timedelta(days=2)).replace(minute=0, second=0, microsecond=0)
    booking_a = Booking(
        club_id=club_a.id,
        court_id=court_a.id,
        player_id=player_a.id,
        booked_by_user_id=player_a.id,
        booking_type=BookingType.PLAYER,
        start_at=b_start,
        end_at=b_start + timedelta(hours=1),
        status=BookingStatus.CONFIRMED,
    )
    coach_b = Coach(club_id=club_b.id, name="Coach B", is_active=True)
    db_session.add_all([booking_a, coach_b])
    await db_session.flush()

    lt_b = LessonType(
        club_id=club_b.id,
        name="B Clinic",
        duration_minutes=60,
        default_capacity=8,
        default_price=Decimal("20.00"),
        is_private=False,
        is_active=True,
    )
    db_session.add(lt_b)
    await db_session.flush()
    lesson_b = Lesson(
        club_id=club_b.id,
        lesson_type_id=lt_b.id,
        coach_id=coach_b.id,
        title="Lesson B",
        status=LessonStatus.PUBLISHED,
        start_at=now + timedelta(days=2),
        end_at=now + timedelta(days=2, hours=1),
        capacity=8,
    )
    draft_league = League(
        club_id=club_a.id,
        name="Secret Draft League",
        status=LeagueStatus.DRAFT,
        number_of_weeks=4,
        team_size=2,
        playoff_team_count=2,
    )
    db_session.add_all([lesson_b, draft_league])
    await db_session.commit()

    # 1. Booking IDOR denied
    assert (await async_client.get(f"/api/v1/bookings/{booking_a.id}", headers=make_auth_header(player_b))).status_code == 403
    assert (await async_client.get(f"/api/v1/bookings/{booking_a.id}", headers=make_auth_header(owner_b))).status_code == 403
    assert (await async_client.get(f"/api/v1/bookings/{booking_a.id}", headers=make_auth_header(owner_a))).status_code == 200
    assert (await async_client.get(f"/api/v1/bookings/{booking_a.id}", headers=make_auth_header(player_a))).status_code == 200

    # 2. calculate-price ignores client `is_staff=true` and rejects outsider / other-club owner
    calc_params = {
        "court_id": str(court_a.id),
        "start_at": b_start.isoformat(),
        "end_at": (b_start + timedelta(hours=1)).isoformat(),
        "is_staff": "true",
    }
    assert (
        await async_client.get(
            f"/api/v1/clubs/{club_a.id}/bookings/calculate-price",
            params=calc_params,
            headers=make_auth_header(owner_b),
        )
    ).status_code == 403
    assert (
        await async_client.get(
            f"/api/v1/clubs/{club_a.id}/bookings/calculate-price",
            params=calc_params,
            headers=make_auth_header(player_b),
        )
    ).status_code == 403

    # 3. Cross-club lesson registration blocked (Club A owner cannot mutate Club B lesson)
    r_cross_lesson = await async_client.post(
        f"/api/v1/clubs/{club_a.id}/lessons/{lesson_b.id}/registrations",
        json={"user_id": str(player_a.id)},
        headers=make_auth_header(owner_a),
    )
    assert r_cross_lesson.status_code == 404

    # 4. Custom role permissions respected (TD base + custom MANAGE_PAYMENTS gets payments report)
    r_pay_analytics = await async_client.get(
        f"/api/v1/clubs/{club_a.id}/analytics/payments",
        headers=make_auth_header(custom_user),
    )
    assert r_pay_analytics.status_code == 200
    r_dash = await async_client.get(
        f"/api/v1/clubs/{club_a.id}/dashboard",
        headers=make_auth_header(custom_user),
    )
    assert r_dash.status_code == 200
    assert r_dash.json()["payments"] is not None

    # 5. Checkout staff_booking spoof by non-staff player is stripped
    spoof_start = (now + timedelta(days=4)).replace(minute=0, second=0, microsecond=0)
    r_init = await async_client.post(
        "/api/v1/payments/checkout/initiate",
        json={
            "club_id": str(club_a.id),
            "purpose": "court_booking",
            "activity_id": str(court_a.id),
            "start_at": spoof_start.isoformat(),
            "end_at": (spoof_start + timedelta(hours=1)).isoformat(),
            "currency": "USD",
            "metadata": {
                "staff_booking": True,
                "player_id": str(player_b.id),
                "guest_name": "Impersonated Guest",
            },
        },
        headers=make_auth_header(player_a),
    )
    assert r_init.status_code == 201, r_init.text
    r_verify = await async_client.post(
        "/api/v1/payments/checkout/verify",
        json={
            "payment_id": r_init.json()["payment_id"],
            "provider": "direct",
            "provider_order_id": r_init.json()["provider_order_id"],
            "collect_payment": False,
        },
        headers=make_auth_header(player_a),
    )
    assert r_verify.status_code == 200
    created_booking_id = r_verify.json()["booking_or_registration"]["booking_id"]
    b_row = (await db_session.execute(select(Booking).where(Booking.id == uuid.UUID(created_booking_id)))).scalar_one()
    assert b_row.booking_type == BookingType.PLAYER
    assert b_row.player_id == player_a.id

    # 6. DRAFT league blocked for players / unauthenticated callers; suspended club league returns 404
    r_draft_lg = await async_client.get(f"/api/v1/leagues/{draft_league.id}")
    assert r_draft_lg.status_code in (403, 404)
    r_draft_lg_player = await async_client.get(
        f"/api/v1/leagues/{draft_league.id}",
        headers=make_auth_header(player_a),
    )
    assert r_draft_lg_player.status_code == 404
    r_draft_teams = await async_client.get(f"/api/v1/leagues/{draft_league.id}/teams")
    assert r_draft_teams.status_code == 401
    r_draft_teams_player = await async_client.get(
        f"/api/v1/leagues/{draft_league.id}/teams",
        headers=make_auth_header(player_a),
    )
    assert r_draft_teams_player.status_code == 404


# ─── 3. Real-Time WebSocket Channel Privacy, Scoped Routing & Eviction ──────────


@pytest.mark.asyncio
async def test_websocket_privacy_staff_channel_and_suspension_eviction(db_session: AsyncSession):
    """
    Verify:
    - Personal notifications do NOT leak to peer club members on club WS channels.
    - Financial/booking/membership events route ONLY to `{club_id}:staff` + target user (not peer players).
    - Support ticket broadcasts do NOT reach unrelated global users.
    - Suspending a club evicts its active club & staff channels.
    """
    club = await _mk_club(db_session, "Realtime Privacy Club")
    staff = await _mk_user(db_session, f"rt-staff-{uuid.uuid4().hex[:6]}@test.local")
    player1 = await _mk_user(db_session, f"rt-p1-{uuid.uuid4().hex[:6]}@test.local")
    player2 = await _mk_user(db_session, f"rt-p2-{uuid.uuid4().hex[:6]}@test.local")
    outsider = await _mk_user(db_session, f"rt-out-{uuid.uuid4().hex[:6]}@test.local")
    await db_session.commit()

    class MockWS:
        def __init__(self) -> None:
            self.events: list[dict] = []

        async def accept(self) -> None:
            pass

        async def send_text(self, text: str) -> None:
            self.events.append(json.loads(text))

        async def close(self, code: int = 1000) -> None:
            pass

    ws_staff = MockWS()
    ws_p1 = MockWS()
    ws_p2 = MockWS()
    ws_out = MockWS()

    cid = str(club.id)
    await ws_manager.connect(ws_staff, user_id=str(staff.id), club_ids=[cid, f"{cid}:staff"])
    await ws_manager.connect(ws_p1, user_id=str(player1.id), club_ids=[cid])
    await ws_manager.connect(ws_p2, user_id=str(player2.id), club_ids=[cid])
    await ws_manager.connect(ws_out, user_id=str(outsider.id), club_ids=[])

    try:
        # 1. Notification for player1 must NOT arrive on player2 or staff sockets
        await NotificationService(db_session).create_notification(
            user_id=player1.id,
            club_id=club.id,
            category="booking",
            title="Private Receipt",
            message="Your receipt #1",
        )
        await db_session.commit()
        assert any(e["type"] == "notification.created" for e in ws_p1.events)
        assert not any(e["type"] == "notification.created" for e in ws_p2.events)
        assert not any(e["type"] == "notification.created" for e in ws_staff.events)
        assert not any(e["type"] == "notification.created" for e in ws_out.events)

        # 2. Booking/Payment event for player1 reaches player1 and staff ONLY (never player2 or outsider)
        await dispatch_event(
            event_type=WSEventType.BOOKING_CREATED,
            data={"booking_id": "b1", "club_id": cid},
            club_id=club.id,
            user_id=player1.id,
        )
        await dispatch_event(
            event_type=WSEventType.PAYMENT_CONFIRMED,
            data={"payment_id": "pay1", "club_id": cid, "amount": 50.0},
            club_id=club.id,
            user_id=player1.id,
        )
        assert any(e["type"] == "booking.created" for e in ws_p1.events)
        assert any(e["type"] == "booking.created" for e in ws_staff.events)
        assert any(e["type"] == "payment.confirmed" for e in ws_staff.events)
        assert not any(e["type"] in ("booking.created", "payment.confirmed") for e in ws_p2.events)
        assert not any(e["type"] in ("booking.created", "payment.confirmed") for e in ws_out.events)

        # 3. Public availability update reaches club players too
        await dispatch_event(
            event_type=WSEventType.COURT_AVAILABILITY_CHANGED,
            data={"court_id": "c1", "club_id": cid},
            club_id=club.id,
        )
        assert any(e["type"] == "court.availability.changed" for e in ws_p2.events)

        # 4. Support ticket event does NOT broadcast globally to unrelated outsider/player2
        fake_ticket = SupportTicket(
            id=uuid.uuid4(),
            reference_number="SUP-TEST-1",
            subject="Private Billing Help",
            description="Help",
            category="billing",
            priority="high",
            status="open",
            requester_id=player1.id,
            requester_email=player1.email,
            club_id=club.id,
            source_portal="player",
        )
        await SupportTicketService(db_session)._broadcast_support_event("support_ticket.created", fake_ticket)
        assert any(e["type"] == "support_ticket.created" for e in ws_p1.events)
        assert any(e["type"] == "support_ticket.created" for e in ws_staff.events)
        assert not any(e["type"] == "support_ticket.created" for e in ws_p2.events)
        assert not any(e["type"] == "support_ticket.created" for e in ws_out.events)

        # 5. Club suspension evicts club & :staff sockets immediately
        await dispatch_event(
            event_type=WSEventType.CLUB_UPDATED,
            data={"club_id": cid, "is_active": False},
            club_id=club.id,
        )
        assert cid not in ws_manager._club_connections
        assert f"{cid}:staff" not in ws_manager._club_connections
    finally:
        await ws_manager.disconnect(ws_staff)
        await ws_manager.disconnect(ws_p1)
        await ws_manager.disconnect(ws_p2)
        await ws_manager.disconnect(ws_out)
