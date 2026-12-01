"""
Comprehensive End-to-End Test Suite: Club-Specific Membership Eligibility,
Paid Members vs Free Members Filtering, Staff Separation, Cross-Club Isolation,
and Activity Partner Non-Enrollment.

Covers all 12 mandatory scenarios:
  1. Player registers a Player Side account only -> Not shown in Paid or Free Members
  2. Player joins Club A for free -> Club A -> Free Members
  3. Player purchases Club A paid membership -> Club A -> Paid Members (only after payment succeeds)
  4. Player joins Club A and registers for a tournament -> Remains in existing membership category
  5. Non-member is added as a tournament partner -> Not shown in Members
  6. Registered Player Side user is added as a league partner without joining Club A -> Not shown in Members
  7. Paid member is added as a tournament/league partner -> Remains under Paid Members
  8. Free member is added as a tournament/league partner -> Remains under Free Members
  9. Player joins Club B but not Club A -> Not shown in Club A (and Club A staff cannot read Club B)
 10. Player registers for a public event, lesson, or attempts court booking without joining -> Not shown
 11. Guest (prior partner) later independently joins Club A for free -> Shown under Free Members
 12. Staff member without player membership (or even with dual row) -> Staff only, never Paid/Free Members
 13. Free $0.00 plan subscription -> Shown under Free Members (is_paid_member=False), NOT Paid Members
 14. Members total == Paid Members + Free Members, matching dashboard & public counts
 15. Audit & cleanup script removes synthetic league & tournament partner memberships safely
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
from decimal import Decimal
import hashlib
import hmac
import uuid

from httpx import AsyncClient
import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.security import hash_password
from app.models.club import Club
from app.models.club_membership import ClubMembership, ClubRole
from app.models.club_player_membership import ClubPlayerMembership, PlayerMembershipStatus
from app.models.competition import Team, TeamMember
from app.models.court import Court, CourtEnvironment, CourtStatus
from app.models.event import Event, EventStatus, EventType, EventVisibility
from app.models.league import League, LeagueStatus
from app.models.lesson import Coach, Lesson, LessonRegistration, LessonStatus, LessonType
from app.models.membership import MembershipPlan, PlanDurationUnit, PlanStatus
from app.models.player_profile import PlayerProfile
from app.models.tournament import (
    Tournament,
    TournamentFormat,
    TournamentStatus,
    TournamentVisibility,
)
from app.models.user import User
from scripts.cleanup_invalid_club_memberships import audit_and_cleanup_club_memberships
from tests.conftest import make_auth_header

settings = get_settings()


async def _make_user(
    db: AsyncSession,
    email: str,
    name: str,
    skill: float = 3.5,
    gender: str = "Male",
) -> User:
    u = User(
        email=email,
        hashed_password=hash_password("Pass1234!"),
        full_name=name,
        is_active=True,
        is_verified=True,
    )
    db.add(u)
    await db.flush()
    db.add(
        PlayerProfile(
            user_id=u.id,
            display_name=name,
            skill_rating=skill,
            gender=gender,
        )
    )
    await db.flush()
    return u


async def _make_club_with_owner(
    db: AsyncSession,
    name: str,
    owner_email: str,
):
    c = Club(name=name, slug=f"club-{uuid.uuid4().hex[:8]}", is_active=True)
    db.add(c)
    await db.flush()
    owner = await _make_user(db, owner_email, f"{name} Owner")
    db.add(
        ClubMembership(
            user_id=owner.id,
            club_id=c.id,
            role=ClubRole.CLUB_OWNER,
            is_active=True,
        )
    )
    await db.flush()
    return c, owner


def _rzp_sig(order_id: str, payment_id: str) -> str:
    secret = (settings.RAZORPAY_KEY_SECRET or "rzp_test_secret_key_123").encode("utf-8")
    return hmac.new(secret, f"{order_id}|{payment_id}".encode("utf-8"), hashlib.sha256).hexdigest()


@pytest.mark.asyncio
async def test_all_mandatory_membership_scenarios_e2e(
    async_client: AsyncClient,
    db_session: AsyncSession,
):
    now = datetime.now(timezone.utc)
    club_a, owner_a = await _make_club_with_owner(db_session, "Club Alpha", "owner_alpha_e2e@example.com")
    club_b, owner_b = await _make_club_with_owner(db_session, "Club Beta", "owner_beta_e2e@example.com")

    # Additional staff in Club A without player membership
    manager_a = await _make_user(db_session, "manager_a_e2e@example.com", "Manager A")
    director_a = await _make_user(db_session, "director_a_e2e@example.com", "Director A")
    db_session.add(ClubMembership(user_id=manager_a.id, club_id=club_a.id, role=ClubRole.CLUB_MANAGER, is_active=True))
    db_session.add(ClubMembership(user_id=director_a.id, club_id=club_a.id, role=ClubRole.TOURNAMENT_DIRECTOR, is_active=True))

    # Plans in Club A: Paid plan ($120) and $0 Free plan
    paid_plan_a = MembershipPlan(
        club_id=club_a.id,
        name="Gold Annual",
        price=Decimal("120.00"),
        duration_unit=PlanDurationUnit.YEARLY,
        status=PlanStatus.ACTIVE,
    )
    free_plan_a = MembershipPlan(
        club_id=club_a.id,
        name="Free Community",
        price=Decimal("0.00"),
        duration_unit=PlanDurationUnit.MONTHLY,
        status=PlanStatus.ACTIVE,
    )
    db_session.add_all([paid_plan_a, free_plan_a])

    # Users for every scenario
    u_account_only = await _make_user(db_session, "account_only@example.com", "Account Only")
    u_free_a = await _make_user(db_session, "free_member_a@example.com", "Free Member A")
    u_free_partner_a = await _make_user(db_session, "free_partner_a@example.com", "Free Partner A", gender="Female")
    u_free_plan_a = await _make_user(db_session, "free_plan_a@example.com", "Free Plan A")
    u_paid_a = await _make_user(db_session, "paid_member_a@example.com", "Paid Member A")
    u_paid_partner_a = await _make_user(db_session, "paid_partner_a@example.com", "Paid Partner A", gender="Female")
    u_league_guest = await _make_user(db_session, "league_guest_user@example.com", "League Guest User", gender="Female")
    u_club_b_only = await _make_user(db_session, "club_b_only@example.com", "Club B Only")
    u_event_only = await _make_user(db_session, "event_only@example.com", "Event Only")
    u_lesson_only = await _make_user(db_session, "lesson_only@example.com", "Lesson Only")
    u_court_only = await _make_user(db_session, "court_only@example.com", "Court Only")
    u_guest_later_joins = await _make_user(db_session, "guest_joins_later@example.com", "Guest Joins Later", gender="Female")

    await db_session.commit()

    # Scenario 2: Free joins in Club A + Club B
    for u in (u_free_a, u_free_partner_a, u_paid_partner_a):
        res = await async_client.post(f"/api/v1/player/clubs/{club_a.id}/join", headers=make_auth_header(u.id))
        assert res.status_code == 201, res.text

    # Scenario 9: u_club_b_only joins Club B ONLY
    res_b = await async_client.post(f"/api/v1/player/clubs/{club_b.id}/join", headers=make_auth_header(u_club_b_only.id))
    assert res_b.status_code == 201, res_b.text

    # $0 Free plan subscribe -> Free Member, NOT Paid Member
    res_fp = await async_client.post(
        f"/api/v1/clubs/{club_a.id}/membership-plans/{free_plan_a.id}/subscribe",
        json={"payment_method": "cash"},
        headers=make_auth_header(u_free_plan_a.id),
    )
    assert res_fp.status_code == 201, res_fp.text

    # Scenario 3: Paid membership purchase (u_paid_a and u_paid_partner_a)
    # While payment is pending -> u_paid_a must NOT appear in Paid Members or Free Members!
    sub_paid_a = await async_client.post(
        f"/api/v1/clubs/{club_a.id}/membership-plans/{paid_plan_a.id}/subscribe",
        json={"payment_method": "cash"},
        headers=make_auth_header(u_paid_a.id),
    )
    assert sub_paid_a.status_code == 201, sub_paid_a.text
    pay_id_a = sub_paid_a.json()["payment_id"]

    # Check before payment succeeds
    pre_all = await async_client.get(
        f"/api/v1/clubs/{club_a.id}/player-memberships",
        headers=make_auth_header(owner_a.id),
    )
    assert pre_all.status_code == 200
    assert "paid_member_a@example.com" not in {m["user_email"] for m in pre_all.json()}

    # Confirm payment for u_paid_a
    ok_a = await async_client.post(
        f"/api/v1/clubs/{club_a.id}/payments/{pay_id_a}/succeed",
        headers=make_auth_header(owner_a.id),
    )
    assert ok_a.status_code == 200

    # u_paid_partner_a (already free-joined) upgrades to paid membership
    sub_pp = await async_client.post(
        f"/api/v1/clubs/{club_a.id}/membership-plans/{paid_plan_a.id}/subscribe",
        json={"payment_method": "cash"},
        headers=make_auth_header(u_paid_partner_a.id),
    )
    assert sub_pp.status_code == 201
    ok_pp = await async_client.post(
        f"/api/v1/clubs/{club_a.id}/payments/{sub_pp.json()['payment_id']}/succeed",
        headers=make_auth_header(owner_a.id),
    )
    assert ok_pp.status_code == 200

    # Scenarios 4, 5, 7, 8: Tournament with entry fee, non-member guest partner, free-member partner, paid-member partner
    t1 = Tournament(
        club_id=club_a.id,
        name="E2E Doubles Cup",
        format=TournamentFormat.ROUND_ROBIN,
        status=TournamentStatus.REGISTRATION_OPEN,
        visibility=TournamentVisibility.PUBLIC,
        start_date=now + timedelta(days=4),
        end_date=now + timedelta(days=5),
        registration_open_at=now - timedelta(days=1),
        registration_close_at=now + timedelta(days=2),
        max_participants=16,
        format_configuration={
            "category": "Mixed Doubles",
            "team_size": 2,
            "entry_fee": 50,
        },
    )
    db_session.add(t1)
    await db_session.commit()

    # Fetch member IDs for selecting existing members as partners
    members_res = await async_client.get(
        f"/api/v1/clubs/{club_a.id}/player-memberships",
        headers=make_auth_header(owner_a.id),
    )
    pm_by_email = {m["user_email"]: m["id"] for m in members_res.json()}

    # 4 + 5: Free member u_free_a registers (pays $50 tournament fee) with non-member guest partner (u_guest_later_joins)
    r1 = await async_client.post(
        f"/api/v1/tournaments/{t1.id}/register",
        json={
            "team_name": "Free & Guest",
            "partner_name": "Guest Joins Later",
            "partner_email": "guest_joins_later@example.com",
            "partner_gender": "Female",
        },
        headers=make_auth_header(u_free_a.id),
    )
    assert r1.status_code == 201, r1.text

    # 5b: Also register brand-new unregistered email as tournament partner
    t2 = Tournament(
        club_id=club_a.id,
        name="E2E Member Partner Cup",
        format=TournamentFormat.ROUND_ROBIN,
        status=TournamentStatus.REGISTRATION_OPEN,
        visibility=TournamentVisibility.PUBLIC,
        start_date=now + timedelta(days=6),
        end_date=now + timedelta(days=7),
        registration_open_at=now - timedelta(days=1),
        registration_close_at=now + timedelta(days=3),
        max_participants=16,
        format_configuration={"category": "Mixed Doubles", "team_size": 2, "entry_fee": 40},
    )
    db_session.add(t2)
    await db_session.commit()

    # 7 & 8: u_paid_a partners with u_paid_partner_a (Paid Member), u_free_plan_a partners with u_free_partner_a (Free Member)
    r2 = await async_client.post(
        f"/api/v1/tournaments/{t2.id}/register",
        json={
            "team_name": "Paid Duo",
            "partner_membership_id": pm_by_email["paid_partner_a@example.com"],
        },
        headers=make_auth_header(u_paid_a.id),
    )
    assert r2.status_code == 201, r2.text

    r3 = await async_client.post(
        f"/api/v1/tournaments/{t2.id}/register",
        json={
            "team_name": "Free Duo",
            "partner_membership_id": pm_by_email["free_partner_a@example.com"],
        },
        headers=make_auth_header(u_free_plan_a.id),
    )
    assert r3.status_code == 201, r3.text

    # Scenario 6: Registered Player Side user (u_league_guest) added as a League partner without joining Club A
    league = League(
        club_id=club_a.id,
        name="Alpha Doubles League",
        status=LeagueStatus.REGISTRATION_OPEN,
        number_of_weeks=4,
        team_size=2,
        playoff_team_count=2,
        max_teams=8,
        registration_fee=Decimal("30.00"),
        registration_open_at=now - timedelta(days=1),
        registration_close_at=now + timedelta(days=5),
    )
    db_session.add(league)
    await db_session.commit()

    l_reg = await async_client.post(
        f"/api/v1/leagues/{league.id}/register",
        json={
            "team_name": "Alpha & NonMember",
            "partner_name": "League Guest User",
            "partner_email": "league_guest_user@example.com",
            "partner_gender": "Female",
        },
        headers=make_auth_header(u_free_a.id),
    )
    assert l_reg.status_code == 201, l_reg.text

    # Scenario 10: Public Event, Paid Lesson, Court Booking without joining
    ev = Event(
        club_id=club_a.id,
        title="Public Open Play",
        event_type=EventType.SOCIAL,
        visibility=EventVisibility.PUBLIC,
        status=EventStatus.PUBLISHED,
        start_at=now + timedelta(days=5),
        end_at=now + timedelta(days=5, hours=2),
        capacity=20,
    )
    coach = Coach(club_id=club_a.id, name="Coach E2E", is_active=True)
    lt = LessonType(club_id=club_a.id, name="Group", duration_minutes=60, default_capacity=8, default_price=Decimal("45.00"), is_active=True)
    crt = Court(club_id=club_a.id, name="Court E2E", court_number=1, indoor_outdoor=CourtEnvironment.INDOOR, status=CourtStatus.ACTIVE)
    db_session.add_all([ev, coach, lt, crt])
    await db_session.flush()

    lesson = Lesson(
        club_id=club_a.id,
        lesson_type_id=lt.id,
        coach_id=coach.id,
        title="Third Shot Drop",
        start_at=now + timedelta(days=6),
        end_at=now + timedelta(days=6, hours=1),
        registration_opens_at=now - timedelta(days=1),
        registration_closes_at=now + timedelta(days=5),
        capacity=8,
        price=Decimal("45.00"),
        currency="USD",
        status=LessonStatus.PUBLISHED,
    )
    db_session.add(lesson)
    await db_session.commit()

    ev_res = await async_client.post(
        f"/api/v1/players/me/events/{ev.id}/register",
        json={},
        headers=make_auth_header(u_event_only.id),
    )
    assert ev_res.status_code == 201, ev_res.text

    l_init = await async_client.post(
        "/api/v1/payments/checkout/initiate",
        json={"club_id": str(club_a.id), "purpose": "lesson", "activity_id": str(lesson.id), "provider": "razorpay", "currency": "USD"},
        headers=make_auth_header(u_lesson_only.id),
    )
    assert l_init.status_code == 201, l_init.text
    l_order = l_init.json()["provider_order_id"]
    l_pid = f"pay_{uuid.uuid4().hex[:12]}"
    l_verify = await async_client.post(
        "/api/v1/payments/checkout/verify",
        json={
            "payment_id": l_init.json()["payment_id"],
            "provider": "razorpay",
            "provider_payment_id": l_pid,
            "provider_order_id": l_order,
            "provider_signature": _rzp_sig(l_order, l_pid),
        },
        headers=make_auth_header(u_lesson_only.id),
    )
    assert l_verify.status_code == 200, l_verify.text

    bk_res = await async_client.post(
        f"/api/v1/clubs/{club_a.id}/bookings",
        json={
            "court_id": str(crt.id),
            "start_at": (now + timedelta(days=8)).isoformat(),
            "end_at": (now + timedelta(days=8, hours=1)).isoformat(),
        },
        headers=make_auth_header(u_court_only.id),
    )
    assert bk_res.status_code == 403

    # ─── Verify Paid Members, Free Members, Totals, Staff, and Isolation ───────
    all_a = (await async_client.get(f"/api/v1/clubs/{club_a.id}/player-memberships", headers=make_auth_header(owner_a.id))).json()
    paid_a = (await async_client.get(f"/api/v1/clubs/{club_a.id}/player-memberships?membership_type=paid", headers=make_auth_header(owner_a.id))).json()
    free_a = (await async_client.get(f"/api/v1/clubs/{club_a.id}/player-memberships?membership_type=free", headers=make_auth_header(owner_a.id))).json()

    expected_paid = {"paid_member_a@example.com", "paid_partner_a@example.com"}
    expected_free = {"free_member_a@example.com", "free_partner_a@example.com", "free_plan_a@example.com"}

    assert {m["user_email"] for m in paid_a} == expected_paid
    assert all(m["is_paid_member"] is True for m in paid_a)
    assert {m["user_email"] for m in free_a} == expected_free
    assert all(m["is_paid_member"] is False for m in free_a)
    assert {m["user_email"] for m in all_a} == expected_paid | expected_free
    assert len(all_a) == len(paid_a) + len(free_a)

    # Verify non-members, activity-only participants, Club B members, and staff are NOT in Club A Members
    excluded_emails = {
        "account_only@example.com",
        "league_guest_user@example.com",
        "club_b_only@example.com",
        "event_only@example.com",
        "lesson_only@example.com",
        "court_only@example.com",
        "guest_joins_later@example.com",
        "owner_alpha_e2e@example.com",
        "manager_a_e2e@example.com",
        "director_a_e2e@example.com",
    }
    all_a_emails = {m["user_email"] for m in all_a}
    assert all_a_emails.isdisjoint(excluded_emails)

    # Verify Staff tab has all 3 Club A staff and NO players
    staff_a = (await async_client.get(f"/api/v1/clubs/{club_a.id}/members", headers=make_auth_header(owner_a.id))).json()
    assert {s["user_email"] for s in staff_a} == {
        "owner_alpha_e2e@example.com",
        "manager_a_e2e@example.com",
        "director_a_e2e@example.com",
    }

    # Verify Dashboard & Public counts match Paid + Free total (5)
    dash_a = (await async_client.get(f"/api/v1/clubs/{club_a.id}/dashboard", headers=make_auth_header(owner_a.id))).json()
    assert dash_a["memberships"]["active_players"] == 5
    assert dash_a["memberships"]["total_players"] == 5
    pub_a = (await async_client.get(f"/api/v1/clubs/{club_a.id}/public")).json()
    assert pub_a["member_count"] == 5

    # Cross-club security: Owner A cannot access Club B members (403) and Club B only shows club_b_only
    cross_res = await async_client.get(f"/api/v1/clubs/{club_b.id}/player-memberships", headers=make_auth_header(owner_a.id))
    assert cross_res.status_code == 403
    all_b = (await async_client.get(f"/api/v1/clubs/{club_b.id}/player-memberships", headers=make_auth_header(owner_b.id))).json()
    assert {m["user_email"] for m in all_b} == {"club_b_only@example.com"}

    # Scenario 11: Guest partner later independently joins Club A for free -> now appears under Free Members!
    res_guest_join = await async_client.post(
        f"/api/v1/player/clubs/{club_a.id}/join",
        headers=make_auth_header(u_guest_later_joins.id),
    )
    assert res_guest_join.status_code == 201, res_guest_join.text

    free_a_after = (await async_client.get(f"/api/v1/clubs/{club_a.id}/player-memberships?membership_type=free", headers=make_auth_header(owner_a.id))).json()
    paid_a_after = (await async_client.get(f"/api/v1/clubs/{club_a.id}/player-memberships?membership_type=paid", headers=make_auth_header(owner_a.id))).json()
    assert "guest_joins_later@example.com" in {m["user_email"] for m in free_a_after}
    assert "guest_joins_later@example.com" not in {m["user_email"] for m in paid_a_after}
    assert len(free_a_after) == 4
    assert len(paid_a_after) == 2


@pytest.mark.asyncio
async def test_cleanup_script_also_cleans_synthetic_league_partner_memberships(
    db_session: AsyncSession,
):
    now = datetime.now(timezone.utc)
    club, _ = await _make_club_with_owner(db_session, "League Cleanup Club", "owner_lg_clean@example.com")
    legit_captain = await _make_user(db_session, "captain_lg@example.com", "Legit Captain")
    synth_league_partner = await _make_user(db_session, "synth_lg_partner@example.com", "Synth League Partner")
    await db_session.flush()

    pm_captain = ClubPlayerMembership(
        club_id=club.id,
        user_id=legit_captain.id,
        status=PlayerMembershipStatus.ACTIVE,
        joined_at=now - timedelta(days=3),
    )
    pm_partner = ClubPlayerMembership(
        club_id=club.id,
        user_id=synth_league_partner.id,
        status=PlayerMembershipStatus.ACTIVE,
        joined_at=now,
    )
    db_session.add_all([pm_captain, pm_partner])
    await db_session.flush()

    league = League(
        club_id=club.id,
        name="Legacy League",
        status=LeagueStatus.REGISTRATION_OPEN,
        number_of_weeks=4,
        team_size=2,
        playoff_team_count=2,
        max_teams=8,
    )
    db_session.add(league)
    await db_session.flush()

    team = Team(league_id=league.id, name="Captain & SynthPartner", created_at=now)
    db_session.add(team)
    await db_session.flush()

    db_session.add(TeamMember(team_id=team.id, player_membership_id=pm_captain.id, created_at=now))
    db_session.add(TeamMember(team_id=team.id, player_membership_id=pm_partner.id, created_at=now))
    await db_session.commit()

    dry = await audit_and_cleanup_club_memberships(db_session, apply=False)
    assert pm_partner.id in dry.invalid_partner_memberships
    assert pm_captain.id not in dry.invalid_partner_memberships

    applied = await audit_and_cleanup_club_memberships(db_session, apply=True)
    assert pm_partner.id in applied.invalid_partner_memberships

    remaining_pms = (
        await db_session.execute(
            select(ClubPlayerMembership).where(ClubPlayerMembership.club_id == club.id)
        )
    ).scalars().all()
    assert [m.user_id for m in remaining_pms] == [legit_captain.id]

    # League Team and guest TeamMember details preserved, User account preserved!
    tms = (await db_session.execute(select(TeamMember).where(TeamMember.team_id == team.id))).scalars().all()
    assert len(tms) == 2
    guest_tms = [tm for tm in tms if tm.player_membership_id is None]
    assert len(guest_tms) == 1
    assert guest_tms[0].guest_name == "Synth League Partner"
    assert guest_tms[0].registration_snapshot.get("is_guest") is True
    assert (await db_session.execute(select(User).where(User.id == synth_league_partner.id))).scalars().first() is not None
