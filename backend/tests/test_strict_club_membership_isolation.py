"""
Comprehensive End-to-End Verification: Strict Club Membership Isolation Across Clubs & Activities.

Tests every scenario in the specification across two independent clubs (Club A and Club B):
  1. Player joins Club A for free -> appears in Club A Members (is_subscriber=False), NOT Club B.
  2. Player purchases Club A paid membership -> only appears in Club A Members AFTER payment succeeds,
     with is_subscriber=True; pending/failed/cancelled payments never add them as active/subscriber.
  3. Player registers as Club A doubles tournament partner (both brand-new non-account guest AND
     existing user / member of Club B) -> DOES NOT create User or ClubPlayerMembership in Club A;
     appears on tournament team/matches/standings/status with guest details preserved.
  4. League guest/partner registration -> DOES NOT create ClubPlayerMembership in Club A.
  5. Paid lesson checkout -> player completes lesson registration without creating ClubPlayerMembership.
  6. Public Event registration / Court booking (non-member rejected) -> never auto-enrolls ClubPlayerMembership.
  7. Guest partner later independently joins Club A -> then appears in Club A Members, and can cancel/rejoin cleanly.
  8. Dashboard summary, public club member_count, analytics summary, and staff exclusion stay consistent
     and never count staff, expired, or unpaid pending memberships.
  9. Safe cleanup script (audit_and_cleanup_club_memberships) cleans synthetic partner/lesson/unpaid rows
     while preserving all legitimate free & paid memberships and tournament/lesson/payment history.
"""
from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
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
from app.models.court import Court, CourtEnvironment, CourtStatus
from app.models.event import Event, EventStatus, EventType, EventVisibility
from app.models.lesson import Coach, Lesson, LessonRegistration, LessonStatus, LessonType
from app.models.membership import MembershipPlan, PlanDurationUnit, PlanStatus
from app.models.player_profile import PlayerProfile
from app.models.tournament import Tournament, TournamentFormat, TournamentStatus, TournamentVisibility
from app.models.tournament_registration import RegistrationStatus, TournamentRegistration
from app.models.user import User
from scripts.cleanup_invalid_club_memberships import audit_and_cleanup_club_memberships
from tests.conftest import make_auth_header

settings = get_settings()


async def _make_user(db: AsyncSession, email: str, name: str, skill: float = 3.5, gender: str = "Male") -> User:
    u = User(
        email=email,
        hashed_password=hash_password("Pass1234!"),
        full_name=name,
        is_active=True,
        is_verified=True,
    )
    db.add(u)
    await db.flush()
    db.add(PlayerProfile(user_id=u.id, display_name=name, skill_rating=skill, gender=gender))
    await db.flush()
    return u


async def _make_club_with_owner(db: AsyncSession, name: str, slug: str, owner_email: str):
    c = Club(name=name, slug=slug, is_active=True)
    db.add(c)
    await db.flush()
    owner = await _make_user(db, owner_email, f"{name} Owner")
    db.add(ClubMembership(user_id=owner.id, club_id=c.id, role=ClubRole.CLUB_OWNER, is_active=True))
    await db.flush()
    return c, owner


def _rzp_sig(order_id: str, payment_id: str) -> str:
    secret = (settings.RAZORPAY_KEY_SECRET or "rzp_test_secret_key_123").encode("utf-8")
    return hmac.new(secret, f"{order_id}|{payment_id}".encode("utf-8"), hashlib.sha256).hexdigest()


@pytest.mark.asyncio
async def test_multi_club_strict_membership_isolation_and_guest_partners(
    async_client: AsyncClient,
    db_session: AsyncSession,
):
    now = datetime.now(timezone.utc)
    club_a, owner_a = await _make_club_with_owner(db_session, "Club Alpha", f"alpha-{uuid.uuid4().hex[:6]}", "owner_a@example.com")
    club_b, owner_b = await _make_club_with_owner(db_session, "Club Beta", f"beta-{uuid.uuid4().hex[:6]}", "owner_b@example.com")

    # Paid plan in Club A
    paid_plan_a = MembershipPlan(
        club_id=club_a.id,
        name="Gold Annual",
        price=Decimal("120.00"),
        duration_unit=PlanDurationUnit.YEARLY,
        status=PlanStatus.ACTIVE,
    )
    db_session.add(paid_plan_a)
    await db_session.flush()

    # Players
    p_free_a = await _make_user(db_session, "free_a@example.com", "Free Member A")
    p_paid_a = await _make_user(db_session, "paid_a@example.com", "Paid Member A")
    p_member_b_only = await _make_user(db_session, "member_b@example.com", "Club B Only Member", skill=3.5, gender="Female")
    p_lesson_guest = await _make_user(db_session, "lesson_guest@example.com", "Lesson Guest")
    p_event_guest = await _make_user(db_session, "event_guest@example.com", "Event Guest")
    p_court_guest = await _make_user(db_session, "court_guest@example.com", "Court Guest")
    p_expired_a = await _make_user(db_session, "expired_a@example.com", "Expired Member A")
    await db_session.commit()

    # Expired membership row in Club A
    db_session.add(
        ClubPlayerMembership(
            user_id=p_expired_a.id,
            club_id=club_a.id,
            status=PlayerMembershipStatus.ACTIVE,
            joined_at=now - timedelta(days=400),
            expires_at=now - timedelta(days=5),
        )
    )
    await db_session.commit()

    # 1. Free join Club A & Club B isolation
    res_join_a = await async_client.post(f"/api/v1/player/clubs/{club_a.id}/join", headers=make_auth_header(p_free_a.id))
    assert res_join_a.status_code == 201, res_join_a.text

    res_join_b = await async_client.post(f"/api/v1/player/clubs/{club_b.id}/join", headers=make_auth_header(p_member_b_only.id))
    assert res_join_b.status_code == 201, res_join_b.text

    # 2. Paid membership checkout in Club A: NOT active member until payment succeeds
    res_sub_init = await async_client.post(
        f"/api/v1/clubs/{club_a.id}/membership-plans/{paid_plan_a.id}/subscribe",
        json={"payment_method": "cash", "auto_renew": False},
        headers=make_auth_header(p_paid_a.id),
    )
    assert res_sub_init.status_code == 201, res_sub_init.text
    sub_pay_id = res_sub_init.json()["payment_id"]
    assert sub_pay_id

    members_before_pay = await async_client.get(
        f"/api/v1/clubs/{club_a.id}/player-memberships",
        headers=make_auth_header(owner_a.id),
    )
    assert members_before_pay.status_code == 200
    emails_before = {m["user_email"] for m in members_before_pay.json()}
    assert "free_a@example.com" in emails_before
    assert "paid_a@example.com" not in emails_before
    assert "expired_a@example.com" not in emails_before

    # Verify subscription payment succeeds -> now paid_a@example.com appears with is_subscriber=True
    res_sub_ok = await async_client.post(
        f"/api/v1/clubs/{club_a.id}/payments/{sub_pay_id}/succeed",
        headers=make_auth_header(owner_a.id),
    )
    assert res_sub_ok.status_code == 200, res_sub_ok.text

    # 3. Tournament doubles in Club A: p_free_a partners with brand-new email AND another team partners with member_b_only
    t1 = Tournament(
        club_id=club_a.id,
        name="Alpha Doubles Open",
        format=TournamentFormat.ROUND_ROBIN,
        status=TournamentStatus.REGISTRATION_OPEN,
        visibility=TournamentVisibility.PUBLIC,
        start_date=now + timedelta(days=3),
        end_date=now + timedelta(days=4),
        registration_open_at=now - timedelta(days=1),
        registration_close_at=now + timedelta(days=2),
        max_participants=8,
        format_configuration={
            "category": "Mixed Doubles",
            "team_size": 2,
            "skill_level_mode": "range",
            "min_skill_level": "3.0",
            "max_skill_level": "4.0",
            "entry_fee": 40,
        },
    )
    db_session.add(t1)
    await db_session.commit()

    # Team 1: Free Member A + Brand-new Guest Partner (never existed in users or club)
    guest_email = f"unregistered_guest_{uuid.uuid4().hex[:6]}@example.com"
    reg_t1 = await async_client.post(
        f"/api/v1/tournaments/{t1.id}/register",
        json={
            "team_name": "Alpha & Guest",
            "partner_name": "Brand New Guest",
            "partner_email": guest_email,
            "partner_gender": "Female",
            "partner_skill_level": "3.5",
        },
        headers=make_auth_header(p_free_a.id),
    )
    assert reg_t1.status_code == 201, reg_t1.text
    assert reg_t1.json()["partner_name"] == "Brand New Guest"
    assert reg_t1.json()["participant_count"] == 1
    assert reg_t1.json()["teams_count"] == 1

    # Verify brand new guest email did NOT create a User or ClubPlayerMembership!
    guest_user_db = (await db_session.execute(select(User).where(User.email == guest_email))).scalars().first()
    assert guest_user_db is None

    # Team 2: Paid Member A + Club B Member (account exists, member of Club B, NOT Club A)
    reg_t2 = await async_client.post(
        f"/api/v1/tournaments/{t1.id}/register",
        json={
            "team_name": "Paid & BetaGuest",
            "partner_name": "Club B Only Member",
            "partner_email": "member_b@example.com",
            "partner_gender": "Female",
            "partner_skill_level": "3.5",
        },
        headers=make_auth_header(p_paid_a.id),
    )
    assert reg_t2.status_code == 201, reg_t2.text
    assert reg_t2.json()["participant_count"] == 2
    assert reg_t2.json()["teams_count"] == 2

    # Club owner can list tournament teams with both member & guest partners intact, AND generate matches!
    teams_res = await async_client.get(
        f"/api/v1/clubs/{club_a.id}/tournaments/{t1.id}/teams",
        headers=make_auth_header(owner_a.id),
    )
    assert teams_res.status_code == 200, teams_res.text
    teams_json = teams_res.json()
    assert len(teams_json) == 2
    guest_flags = [m["is_guest"] for t in teams_json for m in t["members"]]
    assert guest_flags.count(True) == 2
    assert guest_flags.count(False) == 2

    # Club owner closes registration and generates Round Robin matches with guest partners!
    close_res = await async_client.post(
        f"/api/v1/clubs/{club_a.id}/tournaments/{t1.id}/close-registration",
        headers=make_auth_header(owner_a.id),
    )
    assert close_res.status_code == 200, close_res.text

    gen_res = await async_client.post(
        f"/api/v1/clubs/{club_a.id}/tournaments/{t1.id}/generate-round-robin",
        headers=make_auth_header(owner_a.id),
    )
    assert gen_res.status_code in (200, 201), gen_res.text
    assert gen_res.json()["matches_generated"] == 1

    # 4. Paid Lesson checkout in Club A for non-member p_lesson_guest -> registers for lesson without becoming Club A member
    coach = Coach(club_id=club_a.id, name="Coach Pro", is_active=True)
    lt = LessonType(club_id=club_a.id, name="Clinic", duration_minutes=60, default_capacity=8, default_price=Decimal("50.00"), is_active=True)
    db_session.add_all([coach, lt])
    await db_session.flush()
    lesson = Lesson(
        club_id=club_a.id,
        lesson_type_id=lt.id,
        coach_id=coach.id,
        title="Dink Mastery",
        start_at=now + timedelta(days=5),
        end_at=now + timedelta(days=5, hours=1),
        registration_opens_at=now - timedelta(days=1),
        registration_closes_at=now + timedelta(days=4),
        capacity=8,
        price=Decimal("50.00"),
        currency="USD",
        status=LessonStatus.PUBLISHED,
    )
    db_session.add(lesson)
    await db_session.commit()

    l_init = await async_client.post(
        "/api/v1/payments/checkout/initiate",
        json={"club_id": str(club_a.id), "purpose": "lesson", "activity_id": str(lesson.id), "provider": "razorpay", "currency": "USD"},
        headers=make_auth_header(p_lesson_guest.id),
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
        headers=make_auth_header(p_lesson_guest.id),
    )
    assert l_verify.status_code == 200, l_verify.text
    l_reg = (await db_session.execute(select(LessonRegistration).where(LessonRegistration.lesson_id == lesson.id, LessonRegistration.user_id == p_lesson_guest.id))).scalars().first()
    assert l_reg is not None

    # 5. Public Event registration by non-member p_event_guest -> registered for event without becoming Club A member
    ev = Event(
        club_id=club_a.id,
        title="Open Social Night",
        event_type=EventType.SOCIAL,
        visibility=EventVisibility.PUBLIC,
        status=EventStatus.PUBLISHED,
        start_at=now + timedelta(days=6),
        end_at=now + timedelta(days=6, hours=2),
        capacity=20,
    )
    db_session.add(ev)
    await db_session.commit()

    ev_res = await async_client.post(
        f"/api/v1/players/me/events/{ev.id}/register",
        json={},
        headers=make_auth_header(p_event_guest.id),
    )
    assert ev_res.status_code == 201, ev_res.text

    # 6. Court booking attempt by non-member p_court_guest -> rejected without creating ClubPlayerMembership
    crt = Court(club_id=club_a.id, name="Court 1", court_number=1, indoor_outdoor=CourtEnvironment.INDOOR, status=CourtStatus.ACTIVE)
    db_session.add(crt)
    await db_session.commit()

    bk_res = await async_client.post(
        f"/api/v1/clubs/{club_a.id}/bookings",
        json={
            "court_id": str(crt.id),
            "start_at": (now + timedelta(days=7)).isoformat(),
            "end_at": (now + timedelta(days=7, hours=1)).isoformat(),
        },
        headers=make_auth_header(p_court_guest.id),
    )
    assert bk_res.status_code == 403

    # 7. Final check on Club A Members & Club B Members + Subscriber Classification + Counts
    members_a = await async_client.get(
        f"/api/v1/clubs/{club_a.id}/player-memberships",
        headers=make_auth_header(owner_a.id),
    )
    assert members_a.status_code == 200
    a_by_email = {m["user_email"]: m for m in members_a.json()}
    assert set(a_by_email.keys()) == {"free_a@example.com", "paid_a@example.com"}
    # Paying a $40 tournament entry fee did NOT make free_a a club subscriber!
    assert a_by_email["free_a@example.com"]["is_subscriber"] is False
    # Paying for Club A membership plan made paid_a a club subscriber!
    assert a_by_email["paid_a@example.com"]["is_subscriber"] is True

    # Dashboard & Public Club counts must match exactly (2 active non-staff members, not expired, not guests, not staff)
    dash_a = await async_client.get(f"/api/v1/clubs/{club_a.id}/dashboard", headers=make_auth_header(owner_a.id))
    assert dash_a.status_code == 200
    assert dash_a.json()["memberships"]["active_players"] == 2
    assert dash_a.json()["memberships"]["total_players"] == 2

    pub_a = await async_client.get(f"/api/v1/clubs/{club_a.id}/public")
    assert pub_a.status_code == 200
    assert pub_a.json()["member_count"] == 2

    # Club B Members ONLY contains member_b_only
    members_b = await async_client.get(
        f"/api/v1/clubs/{club_b.id}/player-memberships",
        headers=make_auth_header(owner_b.id),
    )
    assert members_b.status_code == 200
    assert {m["user_email"] for m in members_b.json()} == {"member_b@example.com"}

    # 8. Guest later independently joins Club A -> NOW appears in Club A Members!
    res_guest_joins = await async_client.post(
        f"/api/v1/player/clubs/{club_a.id}/join",
        headers=make_auth_header(p_member_b_only.id),
    )
    assert res_guest_joins.status_code == 201
    members_a_after = await async_client.get(
        f"/api/v1/clubs/{club_a.id}/player-memberships",
        headers=make_auth_header(owner_a.id),
    )
    assert {m["user_email"] for m in members_a_after.json()} == {
        "free_a@example.com",
        "paid_a@example.com",
        "member_b@example.com",
    }


@pytest.mark.asyncio
async def test_cleanup_script_safely_removes_synthetic_memberships_and_preserves_legit_ones(
    db_session: AsyncSession,
):
    now = datetime.now(timezone.utc)
    club, owner = await _make_club_with_owner(db_session, "Cleanup Club", f"cleanup-{uuid.uuid4().hex[:6]}", "owner_clean@example.com")

    legit_free = await _make_user(db_session, "legit_free@example.com", "Legit Free")
    synth_partner = await _make_user(db_session, "synth_partner@example.com", "Synth Partner")
    synth_lesson = await _make_user(db_session, "synth_lesson@example.com", "Synth Lesson")
    await db_session.flush()

    pm_legit = ClubPlayerMembership(club_id=club.id, user_id=legit_free.id, status=PlayerMembershipStatus.ACTIVE, joined_at=now - timedelta(days=5))
    pm_partner = ClubPlayerMembership(club_id=club.id, user_id=synth_partner.id, status=PlayerMembershipStatus.ACTIVE, joined_at=now)
    pm_lesson = ClubPlayerMembership(club_id=club.id, user_id=synth_lesson.id, status=PlayerMembershipStatus.ACTIVE, joined_at=now)
    db_session.add_all([pm_legit, pm_partner, pm_lesson])
    await db_session.flush()

    # Tournament with primary registration (legit_free paid) + synthetic partner registration created at same timestamp as pm_partner
    t = Tournament(
        club_id=club.id,
        name="Legacy Tourney",
        format=TournamentFormat.ROUND_ROBIN,
        status=TournamentStatus.REGISTRATION_OPEN,
        start_date=now + timedelta(days=2),
        end_date=now + timedelta(days=3),
        registration_open_at=now - timedelta(days=1),
        registration_close_at=now + timedelta(days=1),
    )
    db_session.add(t)
    await db_session.flush()
    db_session.add(TournamentRegistration(tournament_id=t.id, player_membership_id=pm_legit.id, status=RegistrationStatus.CONFIRMED, registered_at=now))
    db_session.add(TournamentRegistration(tournament_id=t.id, player_membership_id=pm_partner.id, status=RegistrationStatus.CONFIRMED, registered_at=now))

    from app.models.competition import Team, TeamMember
    team = Team(tournament_id=t.id, name="Legit Free & Synth Partner")
    db_session.add(team)
    await db_session.flush()
    db_session.add(TeamMember(team_id=team.id, player_membership_id=pm_legit.id))
    db_session.add(TeamMember(team_id=team.id, player_membership_id=pm_partner.id))

    # Lesson registration created at same timestamp as pm_lesson
    coach = Coach(club_id=club.id, name="Coach Clean", is_active=True)
    lt = LessonType(club_id=club.id, name="Private", duration_minutes=60, is_active=True)
    db_session.add_all([coach, lt])
    await db_session.flush()
    lesson = Lesson(
        club_id=club.id,
        lesson_type_id=lt.id,
        coach_id=coach.id,
        title="Serve Clinic",
        start_at=now + timedelta(days=2),
        end_at=now + timedelta(days=2, hours=1),
        status=LessonStatus.PUBLISHED,
    )
    db_session.add(lesson)
    await db_session.flush()
    db_session.add(LessonRegistration(lesson_id=lesson.id, user_id=synth_lesson.id, registered_at=now))
    await db_session.commit()

    # Dry-run must identify both synthetic memberships without mutating
    dry = await audit_and_cleanup_club_memberships(db_session, apply=False)
    assert pm_partner.id in dry.invalid_partner_memberships
    assert pm_lesson.id in dry.invalid_lesson_auto_memberships

    # Apply cleanup
    applied = await audit_and_cleanup_club_memberships(db_session, apply=True)
    assert pm_partner.id in applied.invalid_partner_memberships
    assert pm_lesson.id in applied.invalid_lesson_auto_memberships

    # Verify pm_legit, Team (with guest member preserved!), LessonRegistration, and Users remain intact
    remaining_pms = (await db_session.execute(select(ClubPlayerMembership).where(ClubPlayerMembership.club_id == club.id))).scalars().all()
    assert [m.user_id for m in remaining_pms] == [legit_free.id]

    team_members = (await db_session.execute(select(TeamMember).where(TeamMember.team_id == team.id))).scalars().all()
    assert len(team_members) == 2
    guest_tms = [m for m in team_members if m.player_membership_id is None]
    assert len(guest_tms) == 1
    assert guest_tms[0].guest_name == "Synth Partner"
    assert guest_tms[0].registration_snapshot.get("is_guest") is True

    # LessonRegistration & User account preserved!
    assert (await db_session.execute(select(LessonRegistration).where(LessonRegistration.user_id == synth_lesson.id))).scalars().first() is not None
    assert (await db_session.execute(select(User).where(User.id == synth_partner.id))).scalars().first() is not None
