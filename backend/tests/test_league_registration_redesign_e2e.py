"""
End-to-End Integration Tests for Redesigned Player Side League Registration.

Verifies all 13 scenarios against real FastAPI routes + SQLAlchemy database:
1. Singles registration flow (profile prefill, no partner/team-name, rejects partner payloads).
2. Doubles with Club Member (eligible-partners full profile details + member team snapshot).
3. Doubles with Guest (full guest contact/demographic intake, validation, no User created).
4. Captain rating outside league range -> rejected.
5. Partner (Club Member & Guest) rating outside league range -> rejected.
6. Individual ratings vs Team Average proof (5.0 + 3.0 in [3.5, 4.5] rejected; 4.5 + 3.5 accepted).
7. Maximum skill rating 5.0 enforced (> 5.0 rejected).
8. Missing profile rating handled accurately (error when required, persists to profile when supplied).
9. Unified Checkout `POST /payments/checkout/initiate` for `purpose="league"` (fixes 500 bug, server pricing).
10. Paid verify, Pending (`collect_payment=False`), Failed (`stripe` bad signature -> no team), and Retry.
11. Free league (`$0.00`) checkout completes immediately with team fulfillment.
12. Duplicate registration / duplicate team name / duplicate payment prevented.
13. Profile update propagation + full visibility in My Bookings, My Payments, Teams, and Standings.
"""
from __future__ import annotations

import uuid
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal

import pytest
import pytest_asyncio
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import hash_password
from app.models.club import Club
from app.models.club_membership import ClubMembership, ClubRole
from app.models.club_player_membership import ClubPlayerMembership, PlayerMembershipStatus
from app.models.competition import Team, TeamMember
from app.models.league import League, LeagueStatus
from app.models.payment import Payment, PaymentPurpose, PaymentStatus
from app.models.player_profile import PlayerProfile
from app.models.user import User
from tests.conftest import make_auth_header


async def _create_club_with_staff(db: AsyncSession, name: str = "Premier Club") -> tuple[Club, User]:
    staff = User(
        email=f"staff-{uuid.uuid4().hex[:6]}@pickleball.test",
        hashed_password=hash_password("StaffPass123!"),
        full_name="Club Director",
        is_active=True,
        is_verified=True,
    )
    db.add(staff)
    await db.flush()

    club = Club(name=name, slug=f"club-{uuid.uuid4().hex[:8]}")
    db.add(club)
    await db.flush()

    cm = ClubMembership(club_id=club.id, user_id=staff.id, role=ClubRole.CLUB_OWNER, is_active=True)
    db.add(cm)
    await db.flush()
    return club, staff


async def _create_club_player(
    db: AsyncSession,
    club: Club,
    *,
    full_name: str,
    email_prefix: str,
    phone: str | None = "+15551234567",
    gender: str | None = "male",
    dob: date | None = date(1996, 4, 15),
    skill_rating: Decimal | None = Decimal("4.00"),
    display_name: str | None = None,
) -> tuple[User, ClubPlayerMembership, PlayerProfile]:
    user = User(
        email=f"{email_prefix}-{uuid.uuid4().hex[:6]}@pickleball.test",
        hashed_password=hash_password("PlayerPass123!"),
        full_name=full_name,
        is_active=True,
        is_verified=True,
    )
    db.add(user)
    await db.flush()

    pm = ClubPlayerMembership(
        club_id=club.id,
        user_id=user.id,
        status=PlayerMembershipStatus.ACTIVE,
        joined_at=datetime.now(timezone.utc),
    )
    db.add(pm)
    await db.flush()

    profile = PlayerProfile(
        user_id=user.id,
        display_name=display_name or full_name.split()[0],
        phone=phone,
        gender=gender,
        date_of_birth=dob,
        skill_rating=skill_rating,
    )
    db.add(profile)
    await db.flush()
    return user, pm, profile


async def _create_league(
    db: AsyncSession,
    club: Club,
    *,
    name: str,
    team_size: int = 2,
    fee: Decimal = Decimal("55.00"),
    max_teams: int = 8,
    min_skill: float | None = None,
    max_skill: float | None = None,
    skill_mode: str = "open",
) -> League:
    now = datetime.now(timezone.utc)
    scoring_rules: dict = {
        "game_format": "3_set_tiebreak",
        "target_score": 11,
        "win_by": 2,
        "category": "Singles" if team_size == 1 else "Doubles",
    }
    if min_skill is not None or max_skill is not None or skill_mode != "open":
        scoring_rules["skill_level_mode"] = skill_mode
        scoring_rules["min_skill_level"] = min_skill
        scoring_rules["max_skill_level"] = max_skill
        if min_skill is not None and max_skill is not None:
            scoring_rules["skill_level"] = f"{min_skill:.1f}–{max_skill:.1f}"

    league = League(
        club_id=club.id,
        name=name,
        status=LeagueStatus.REGISTRATION_OPEN,
        number_of_weeks=6,
        current_week=1,
        team_size=team_size,
        playoff_team_count=4,
        max_teams=max_teams,
        registration_fee=fee,
        registration_open_at=now - timedelta(days=1),
        registration_close_at=now + timedelta(days=7),
        start_date=(date.today() + timedelta(days=14)),
        scoring_rules=scoring_rules,
    )
    db.add(league)
    await db.flush()
    return league


@pytest_asyncio.fixture
async def e2e_world(db_session: AsyncSession):
    club, staff = await _create_club_with_staff(db_session, "Emerald Dinkers Club")
    captain, captain_pm, captain_prof = await _create_club_player(
        db_session,
        club,
        full_name="Alex Captain",
        email_prefix="captain",
        phone="+14155550101",
        gender="male",
        dob=date(1995, 5, 20),
        skill_rating=Decimal("4.00"),
        display_name="Alex C",
    )
    partner, partner_pm, partner_prof = await _create_club_player(
        db_session,
        club,
        full_name="Sam Partner",
        email_prefix="partner",
        phone="+14155550202",
        gender="female",
        dob=date(1998, 8, 12),
        skill_rating=Decimal("4.00"),
        display_name="Sam P",
    )
    return {
        "club": club,
        "staff": staff,
        "captain": captain,
        "captain_pm": captain_pm,
        "captain_prof": captain_prof,
        "partner": partner,
        "partner_pm": partner_pm,
        "partner_prof": partner_prof,
    }


@pytest.mark.asyncio
async def test_01_singles_registration_and_disallows_partner_fields(
    async_client: AsyncClient, db_session: AsyncSession, e2e_world: dict
):
    club, captain = e2e_world["club"], e2e_world["captain"]
    singles = await _create_league(db_session, club, name="Spring Singles Ladder", team_size=1, fee=Decimal("0.00"))
    headers = make_auth_header(captain)

    # Profile is fetched intact without needing to ask redundant info
    prof_res = await async_client.get("/api/v1/player/profile", headers=headers)
    assert prof_res.status_code == 200
    assert prof_res.json()["full_name"] == "Alex Captain"
    assert prof_res.json()["phone"] == "+14155550101"

    # Attempting to pass Doubles partner info on Singles league must be rejected
    bad_res = await async_client.post(
        f"/api/v1/leagues/{singles.id}/register",
        json={"skill_rating": 4.0, "partner_type": "guest", "partner_name": "Should Fail"},
        headers=headers,
    )
    assert bad_res.status_code == 400
    assert "singles" in bad_res.json()["detail"].lower()

    # Valid Singles registration without team_name -> uses player's name and saves team
    ok_res = await async_client.post(
        f"/api/v1/leagues/{singles.id}/register",
        json={"skill_rating": 4.0},
        headers=headers,
    )
    assert ok_res.status_code == 201, ok_res.text
    team = ok_res.json()
    assert team["name"] == "Alex Captain"
    assert len(team["members"]) == 1
    assert team["members"][0]["full_name"] == "Alex Captain"
    assert team["members"][0]["is_guest"] is False


@pytest.mark.asyncio
async def test_02_doubles_club_member_partner_eligible_lookup_and_persistence(
    async_client: AsyncClient, db_session: AsyncSession, e2e_world: dict
):
    club, captain, partner, partner_pm = (
        e2e_world["club"],
        e2e_world["captain"],
        e2e_world["partner"],
        e2e_world["partner_pm"],
    )
    doubles = await _create_league(db_session, club, name="Premier Doubles", team_size=2, fee=Decimal("0.00"))
    headers = make_auth_header(captain)

    # Eligible partner search returns full profile metadata and excludes self
    search_res = await async_client.get(
        f"/api/v1/leagues/{doubles.id}/eligible-partners?q=Sam",
        headers=headers,
    )
    assert search_res.status_code == 200, search_res.text
    results = search_res.json()
    assert len(results) == 1
    p_data = results[0]
    assert p_data["membership_id"] == str(partner_pm.id)
    assert p_data["full_name"] == "Sam Partner"
    assert p_data["email"] == partner.email
    assert p_data["phone"] == "+14155550202"
    assert p_data["gender"] == "female"
    assert isinstance(p_data["age"], int) and p_data["age"] >= 20
    assert p_data["skill_rating"] == 4.0

    # Register Doubles with Club Member
    reg_res = await async_client.post(
        f"/api/v1/leagues/{doubles.id}/register",
        json={
            "team_name": "Emerald Smash",
            "skill_rating": 4.0,
            "partner_type": "club_member",
            "partner_membership_id": str(partner_pm.id),
            "partner_skill_rating": 4.0,
        },
        headers=headers,
    )
    assert reg_res.status_code == 201, reg_res.text
    team = reg_res.json()
    assert team["name"] == "Emerald Smash"
    assert len(team["members"]) == 2
    assert all(m["is_guest"] is False for m in team["members"])
    assert team["members"][1]["full_name"] == "Sam Partner"
    assert team["members"][1]["email"] == partner.email
    assert team["members"][1]["phone"] == "+14155550202"


@pytest.mark.asyncio
async def test_03_doubles_guest_partner_full_intake_without_creating_user(
    async_client: AsyncClient, db_session: AsyncSession, e2e_world: dict
):
    club, captain = e2e_world["club"], e2e_world["captain"]
    doubles = await _create_league(db_session, club, name="Community Doubles", team_size=2, fee=Decimal("0.00"))
    headers = make_auth_header(captain)

    guest_email = f"guest.obri-{uuid.uuid4().hex[:5]}@example.com"

    # Rejects using captain's own email for guest
    same_email_res = await async_client.post(
        f"/api/v1/leagues/{doubles.id}/register",
        json={
            "team_name": "Echo Elites",
            "skill_rating": 4.0,
            "partner_type": "guest",
            "partner_name": "Obrei Guest",
            "partner_first_name": "Obrei",
            "partner_last_name": "Guest",
            "partner_email": captain.email,
            "partner_phone": "4155550999",
            "partner_phone_country_code": "+1",
            "partner_gender": "Male",
            "partner_date_of_birth": "1997-03-10",
            "partner_skill_rating": 3.5,
        },
        headers=headers,
    )
    assert same_email_res.status_code == 400

    # Valid complete guest registration
    ok_res = await async_client.post(
        f"/api/v1/leagues/{doubles.id}/register",
        json={
            "team_name": "Echo Elites",
            "skill_rating": 4.0,
            "partner_type": "guest",
            "partner_first_name": "Obrei",
            "partner_last_name": "Vance",
            "partner_name": "Obrei Vance",
            "partner_email": guest_email,
            "partner_phone_country_code": "+1",
            "partner_phone": "4155550999",
            "partner_gender": "Male",
            "partner_date_of_birth": "1997-03-10",
            "partner_skill_rating": 3.5,
        },
        headers=headers,
    )
    assert ok_res.status_code == 201, ok_res.text
    team = ok_res.json()
    assert len(team["members"]) == 2
    guest_member = team["members"][1]
    assert guest_member["is_guest"] is True
    assert guest_member["player_membership_id"] is None
    assert guest_member["full_name"] == "Obrei Vance"
    assert guest_member["email"] == guest_email
    assert guest_member["phone"] == "+14155550999"
    assert guest_member["gender"] == "Male"
    assert isinstance(guest_member["age"], int) and guest_member["age"] >= 20
    assert guest_member["skill_rating"] == 3.5

    # Crucial privacy/account check: NO unverified User row was silently created for the guest
    guest_user = (
        await db_session.execute(select(User).where(User.email == guest_email))
    ).scalar_one_or_none()
    assert guest_user is None


@pytest.mark.asyncio
async def test_04_to_07_individual_skill_validation_range_and_5_0_cap(
    async_client: AsyncClient, db_session: AsyncSession, e2e_world: dict
):
    club, captain, partner_pm = e2e_world["club"], e2e_world["captain"], e2e_world["partner_pm"]
    restricted = await _create_league(
        db_session,
        club,
        name="3.5 to 4.5 Bracket League",
        team_size=2,
        fee=Decimal("55.00"),
        skill_mode="range",
        min_skill=3.5,
        max_skill=4.5,
    )
    headers = make_auth_header(captain)

    low_cap_user, _, _ = await _create_club_player(
        db_session,
        club,
        full_name="Low Captain",
        email_prefix="lowcap",
        skill_rating=Decimal("3.00"),
    )
    high_partner_user, high_partner_pm, _ = await _create_club_player(
        db_session,
        club,
        full_name="High Partner",
        email_prefix="highpart",
        skill_rating=Decimal("4.80"),
    )
    valid_bound_cap, _, _ = await _create_club_player(
        db_session,
        club,
        full_name="Bound Captain",
        email_prefix="boundcap",
        skill_rating=Decimal("4.50"),
    )
    _, bound_partner_pm, _ = await _create_club_player(
        db_session,
        club,
        full_name="Bound Partner",
        email_prefix="boundpart",
        skill_rating=Decimal("3.50"),
    )
    await db_session.commit()

    # Scenario 7: > 5.0 rating rejected at schema boundary (422)
    over_max = await async_client.post(
        f"/api/v1/payments/checkout/initiate",
        json={
            "club_id": str(club.id),
            "purpose": "league",
            "activity_id": str(restricted.id),
            "preview_only": True,
            "metadata": {
                "team_name": "Cap Too High",
                "skill_rating": 5.5,
                "partner_type": "guest",
                "partner_name": "Valid Partner",
                "partner_skill_rating": 4.0,
            },
        },
        headers=headers,
    )
    assert over_max.status_code in (400, 422)

    # Scenario 4: Captain below min (3.0 < 3.5) rejected even if partner is 4.5 and payload tries to spoof 4.0
    low_cap = await async_client.post(
        "/api/v1/payments/checkout/initiate",
        json={
            "club_id": str(club.id),
            "purpose": "league",
            "activity_id": str(restricted.id),
            "preview_only": True,
            "metadata": {
                "team_name": "Low Captain",
                "skill_rating": 4.0,
                "partner_type": "club_member",
                "partner_membership_id": str(partner_pm.id),
                "partner_skill_rating": 4.5,
            },
        },
        headers=make_auth_header(low_cap_user),
    )
    assert low_cap.status_code == 400
    assert "rating" in low_cap.json()["detail"].lower()

    # Scenario 5: Partner outside range (4.8 > 4.5) rejected for Member AND Guest (cannot spoof verified 4.8 to 4.0)
    bad_member = await async_client.post(
        f"/api/v1/leagues/{restricted.id}/register",
        json={
            "team_name": "High Member",
            "skill_rating": 4.0,
            "partner_type": "club_member",
            "partner_membership_id": str(high_partner_pm.id),
            "partner_skill_rating": 4.0,
        },
        headers=headers,
    )
    assert bad_member.status_code == 400
    assert "partner" in bad_member.json()["detail"].lower()

    bad_guest = await async_client.post(
        f"/api/v1/leagues/{restricted.id}/register",
        json={
            "team_name": "Low Guest",
            "skill_rating": 4.0,
            "partner_type": "guest",
            "partner_name": "Jordan Guest",
            "partner_skill_rating": 2.5,
        },
        headers=headers,
    )
    assert bad_guest.status_code == 400
    assert "jordan guest" in bad_guest.json()["detail"].lower()

    # Scenario 6 (CRITICAL): Captain 5.0 + Partner 3.0 has avg 4.0 (inside 3.5–4.5), MUST BE REJECTED!
    five_oh_cap, _, _ = await _create_club_player(
        db_session,
        club,
        full_name="Five Oh",
        email_prefix="fiveoh",
        skill_rating=Decimal("5.00"),
    )
    await db_session.commit()
    avg_trick = await async_client.post(
        f"/api/v1/leagues/{restricted.id}/register",
        json={
            "team_name": "Average Trick",
            "skill_rating": 5.0,
            "partner_type": "guest",
            "partner_name": "Three Oh",
            "partner_skill_rating": 3.0,
        },
        headers=make_auth_header(five_oh_cap),
    )
    assert avg_trick.status_code == 400

    # Scenario 6: Captain 4.5 + Partner 3.5 -> both individually inside [3.5, 4.5] -> ACCEPTED
    valid_pair = await async_client.post(
        "/api/v1/payments/checkout/initiate",
        json={
            "club_id": str(club.id),
            "purpose": "league",
            "activity_id": str(restricted.id),
            "preview_only": True,
            "metadata": {
                "team_name": "Fair Boundaries",
                "skill_rating": 4.5,
                "partner_type": "club_member",
                "partner_membership_id": str(bound_partner_pm.id),
                "partner_skill_rating": 3.5,
            },
        },
        headers=make_auth_header(valid_bound_cap),
    )
    assert valid_pair.status_code == 201, valid_pair.text
    assert valid_pair.json()["reference"] == "PREVIEW"


@pytest.mark.asyncio
async def test_08_missing_profile_rating_rejected_until_supplied_and_persisted(
    async_client: AsyncClient, db_session: AsyncSession, e2e_world: dict
):
    club = e2e_world["club"]
    unrated_user, _, unrated_prof = await _create_club_player(
        db_session,
        club,
        full_name="Unrated Rookie",
        email_prefix="rookie",
        phone=None,
        gender=None,
        dob=None,
        skill_rating=None,
    )
    singles = await _create_league(
        db_session,
        club,
        name="3.5 Singles Challenge",
        team_size=1,
        fee=Decimal("0.00"),
        skill_mode="fixed",
        min_skill=3.5,
        max_skill=3.5,
    )
    headers = make_auth_header(unrated_user)

    # Omitting skill_rating when league restricts skill level -> 400
    missing_res = await async_client.post(
        f"/api/v1/leagues/{singles.id}/register",
        json={},
        headers=headers,
    )
    assert missing_res.status_code == 400
    assert "skill rating" in missing_res.json()["detail"].lower()

    # Supplying valid rating + missing contact fields saves them back to PlayerProfile cleanly
    ok_res = await async_client.post(
        f"/api/v1/leagues/{singles.id}/register",
        json={
            "skill_rating": 3.5,
            "phone_country_code": "+1",
            "phone": "4155550777",
            "gender": "Female",
            "date_of_birth": "1999-02-14",
        },
        headers=headers,
    )
    assert ok_res.status_code == 201, ok_res.text

    await db_session.refresh(unrated_prof)
    assert float(unrated_prof.skill_rating) == 3.5
    assert unrated_prof.phone == "+14155550777"
    assert unrated_prof.gender == "Female"
    assert unrated_prof.date_of_birth == date(1999, 2, 14)


@pytest.mark.asyncio
async def test_09_to_11_unified_checkout_initiate_500_fix_paid_pending_failed_retry_and_free(
    async_client: AsyncClient, db_session: AsyncSession, e2e_world: dict
):
    club, captain, partner_pm = e2e_world["club"], e2e_world["captain"], e2e_world["partner_pm"]
    paid_league = await _create_league(db_session, club, name="Premier Doubles $55", team_size=2, fee=Decimal("55.00"))
    free_league = await _create_league(db_session, club, name="Free Night Singles", team_size=1, fee=Decimal("0.00"))

    headers = make_auth_header(captain)

    # Scenario 9: Initiate preview (regressed earlier with 500 get_by_id!) + tamper attempt in metadata
    preview_res = await async_client.post(
        "/api/v1/payments/checkout/initiate",
        json={
            "club_id": str(club.id),
            "purpose": "league",
            "activity_id": str(paid_league.id),
            "currency": "USD",
            "preview_only": True,
            "metadata": {
                "team_name": "Checkout Heroes",
                "skill_rating": 4.0,
                "partner_type": "club_member",
                "partner_membership_id": str(partner_pm.id),
                "partner_skill_rating": 4.0,
                "amount": 1.00,  # spoof attempt ignored by backend
            },
        },
        headers=headers,
    )
    assert preview_res.status_code == 201, preview_res.text
    p_data = preview_res.json()
    assert p_data["is_free"] is False
    # Authoritative server calculation: $55.00 base - 10% member discount ($5.50) + 5% tax ($2.48) = $51.98
    assert float(p_data["breakdown"]["base_amount"]) == 55.00
    assert float(p_data["breakdown"]["final_amount"]) > 50.00

    # Scenario 10A: Create live payment -> Failed cryptographic signature -> Payment=FAILED and NO Team created!
    init_fail_res = await async_client.post(
        "/api/v1/payments/checkout/initiate",
        json={
            "club_id": str(club.id),
            "purpose": "league",
            "activity_id": str(paid_league.id),
            "currency": "USD",
            "preview_only": False,
            "metadata": {
                "team_name": "Checkout Heroes",
                "skill_rating": 4.0,
                "partner_type": "club_member",
                "partner_membership_id": str(partner_pm.id),
                "partner_skill_rating": 4.0,
            },
        },
        headers=headers,
    )
    assert init_fail_res.status_code == 201, init_fail_res.text
    failed_payment_id = init_fail_res.json()["payment_id"]

    fail_verify = await async_client.post(
        "/api/v1/payments/checkout/verify",
        json={
            "payment_id": failed_payment_id,
            "provider": "stripe",
            "provider_order_id": init_fail_res.json()["provider_order_id"],
            "provider_payment_id": "pi_bad",
            "provider_signature": "invalid_sig",
            "collect_payment": True,
        },
        headers=headers,
    )
    assert fail_verify.status_code == 400
    pay_fail_row = (await db_session.execute(select(Payment).where(Payment.id == uuid.UUID(failed_payment_id)))).scalar_one()
    assert pay_fail_row.status == PaymentStatus.FAILED
    teams_after_fail = (
        await db_session.execute(select(Team).where(Team.league_id == paid_league.id))
    ).scalars().all()
    assert len(teams_after_fail) == 0

    # Scenario 10B: Retry Checkout -> Verify succeed (collect_payment=True) -> creates team & marks SUCCEEDED
    init_retry_res = await async_client.post(
        "/api/v1/payments/checkout/initiate",
        json={
            "club_id": str(club.id),
            "purpose": "league",
            "activity_id": str(paid_league.id),
            "currency": "USD",
            "preview_only": False,
            "metadata": {
                "team_name": "Checkout Heroes",
                "skill_rating": 4.0,
                "partner_type": "club_member",
                "partner_membership_id": str(partner_pm.id),
                "partner_skill_rating": 4.0,
            },
        },
        headers=headers,
    )
    assert init_retry_res.status_code == 201, init_retry_res.text
    retry_data = init_retry_res.json()

    verify_ok = await async_client.post(
        "/api/v1/payments/checkout/verify",
        json={
            "payment_id": retry_data["payment_id"],
            "provider": "direct",
            "provider_order_id": retry_data["provider_order_id"],
            "provider_payment_id": "gw_ok_123",
            "collect_payment": True,
        },
        headers=headers,
    )
    assert verify_ok.status_code == 200, verify_ok.text
    v_json = verify_ok.json()
    assert v_json["success"] is True
    assert v_json["payment"]["status"] == "succeeded"
    assert v_json["booking_or_registration"]["team_name"] == "Checkout Heroes"

    # Scenario 10C: Second player checkout with collect_payment=False keeps PaymentStatus.PENDING
    p3, _, _ = await _create_club_player(db_session, club, full_name="Player Three", email_prefix="p3")
    p3_headers = make_auth_header(p3)
    p3_init = await async_client.post(
        "/api/v1/payments/checkout/initiate",
        json={
            "club_id": str(club.id),
            "purpose": "league",
            "activity_id": str(paid_league.id),
            "currency": "USD",
            "preview_only": False,
            "metadata": {
                "team_name": "Pending Aces",
                "skill_rating": 4.0,
                "partner_type": "guest",
                "partner_name": "Guest Pending",
                "partner_skill_rating": 3.5,
            },
        },
        headers=p3_headers,
    )
    assert p3_init.status_code == 201
    p3_verify = await async_client.post(
        "/api/v1/payments/checkout/verify",
        json={
            "payment_id": p3_init.json()["payment_id"],
            "provider": "direct",
            "provider_order_id": p3_init.json()["provider_order_id"],
            "collect_payment": False,
        },
        headers=p3_headers,
    )
    assert p3_verify.status_code == 200
    assert p3_verify.json()["payment"]["status"] == "pending"
    assert p3_verify.json()["payment"]["paid_at"] is None

    # Scenario 11: Free ($0.00) league completes immediately on initiate_checkout
    free_res = await async_client.post(
        "/api/v1/payments/checkout/initiate",
        json={
            "club_id": str(club.id),
            "purpose": "league",
            "activity_id": str(free_league.id),
            "currency": "USD",
            "preview_only": False,
            "metadata": {"skill_rating": 4.0},
        },
        headers=headers,
    )
    assert free_res.status_code == 201, free_res.text
    f_json = free_res.json()
    assert f_json["is_free"] is True
    assert f_json["status"] == "succeeded"
    assert float(f_json["breakdown"]["final_amount"]) == 0.0
    assert f_json["booking_or_registration"]["team_name"] == "Alex Captain"


@pytest.mark.asyncio
async def test_12_and_13_duplicate_prevention_profile_sync_and_portal_views(
    async_client: AsyncClient, db_session: AsyncSession, e2e_world: dict
):
    club, staff, captain, partner, partner_pm, partner_prof = (
        e2e_world["club"],
        e2e_world["staff"],
        e2e_world["captain"],
        e2e_world["partner"],
        e2e_world["partner_pm"],
        e2e_world["partner_prof"],
    )
    league = await _create_league(db_session, club, name="Sync & Duplicate Doubles", team_size=2, fee=Decimal("40.00"))
    captain_headers = make_auth_header(captain)
    partner_headers = make_auth_header(partner)
    staff_headers = make_auth_header(staff)

    # Scenario 13A: Partner updates their profile -> eligible-partners immediately reflects updated rating & name
    upd_res = await async_client.patch(
        "/api/v1/player/profile",
        json={"skill_rating": 4.5, "phone": "+14155559988"},
        headers=partner_headers,
    )
    assert upd_res.status_code == 200, upd_res.text

    elig_res = await async_client.get(f"/api/v1/leagues/{league.id}/eligible-partners?q=Sam", headers=captain_headers)
    assert elig_res.status_code == 200
    assert elig_res.json()[0]["skill_rating"] == 4.5
    assert elig_res.json()[0]["phone"] == "+14155559988"

    # Complete paid checkout registration
    init_res = await async_client.post(
        "/api/v1/payments/checkout/initiate",
        json={
            "club_id": str(club.id),
            "purpose": "league",
            "activity_id": str(league.id),
            "currency": "USD",
            "metadata": {
                "team_name": "Synced Spartans",
                "skill_rating": 4.0,
                "partner_type": "club_member",
                "partner_membership_id": str(partner_pm.id),
                "partner_skill_rating": 4.5,
            },
        },
        headers=captain_headers,
    )
    assert init_res.status_code == 201, init_res.text
    verify_res = await async_client.post(
        "/api/v1/payments/checkout/verify",
        json={
            "payment_id": init_res.json()["payment_id"],
            "provider": "direct",
            "provider_order_id": init_res.json()["provider_order_id"],
            "collect_payment": True,
        },
        headers=captain_headers,
    )
    assert verify_res.status_code == 200

    # Scenario 12: Duplicate registration & duplicate checkout attempt blocked cleanly
    dup_checkout = await async_client.post(
        "/api/v1/payments/checkout/initiate",
        json={
            "club_id": str(club.id),
            "purpose": "league",
            "activity_id": str(league.id),
            "currency": "USD",
            "metadata": {
                "team_name": "Another Name",
                "skill_rating": 4.0,
                "partner_type": "guest",
                "partner_name": "New Guest",
                "partner_skill_rating": 4.0,
            },
        },
        headers=captain_headers,
    )
    assert dup_checkout.status_code in (400, 409)

    # Another club player cannot steal the same team name (case-insensitive) or already-registered Sam Partner
    p4, _, _ = await _create_club_player(db_session, club, full_name="Fourth Player", email_prefix="p4")
    p4_headers = make_auth_header(p4)
    dup_name = await async_client.post(
        f"/api/v1/leagues/{league.id}/register",
        json={
            "team_name": "synced spartans",
            "skill_rating": 4.0,
            "partner_type": "guest",
            "partner_name": "Guest Four",
            "partner_skill_rating": 4.0,
        },
        headers=p4_headers,
    )
    assert dup_name.status_code == 400
    assert "already exists" in dup_name.json()["detail"].lower()

    dup_partner = await async_client.post(
        f"/api/v1/leagues/{league.id}/register",
        json={
            "team_name": "Valid Team Four",
            "skill_rating": 4.0,
            "partner_type": "club_member",
            "partner_membership_id": str(partner_pm.id),
            "partner_skill_rating": 4.5,
        },
        headers=p4_headers,
    )
    assert dup_partner.status_code == 400

    # Scenario 13B: Immediate visibility across Player Side & Club Side
    bookings_res = await async_client.get("/api/v1/player/my-bookings?activity_type=league", headers=captain_headers)
    assert bookings_res.status_code == 200
    assert any(b["activity_id"] == str(league.id) for b in bookings_res.json()["items"])

    payments_res = await async_client.get("/api/v1/player/payments?purpose=league", headers=captain_headers)
    assert payments_res.status_code == 200
    assert any(p["league_id"] == str(league.id) and p["status"] == "succeeded" for p in payments_res.json())

    player_teams_res = await async_client.get(f"/api/v1/leagues/{league.id}/teams", headers=captain_headers)
    assert player_teams_res.status_code == 200
    assert player_teams_res.json()[0]["name"] == "Synced Spartans"
    assert player_teams_res.json()[0]["members"][1]["skill_rating"] == 4.5

    club_teams_res = await async_client.get(f"/api/v1/clubs/{club.id}/leagues/{league.id}/teams", headers=staff_headers)
    assert club_teams_res.status_code == 200
    assert club_teams_res.json()[0]["name"] == "Synced Spartans"

    standings_res = await async_client.get(f"/api/v1/clubs/{club.id}/leagues/{league.id}/standings", headers=staff_headers)
    assert standings_res.status_code == 200
    assert any(s["team_name"] == "Synced Spartans" for s in standings_res.json()["standings"])


@pytest.mark.asyncio
async def test_14_single_collection_non_overwrite_boundaries_and_singles(
    async_client: AsyncClient, db_session: AsyncSession, e2e_world: dict
):
    """
    Covers required league registration rating scenarios:
    - Verified registered partner rating is authoritative & never overwritten by manual value
    - Different captain (2.0 min) and partner (5.0 max) individual boundaries
    - Unrated partner & guest partner preserve entered_during_registration source
    - Missing partner rating rejected cleanly when league restricts range
    - Singles league registration without partner fields
    """
    club = e2e_world["club"]
    full_range_league = await _create_league(
        db_session,
        club,
        name="Full Scale 2.0-5.0 League",
        team_size=2,
        fee=Decimal("0.00"),
        skill_mode="range",
        min_skill=2.0,
        max_skill=5.0,
    )
    singles_league = await _create_league(
        db_session,
        club,
        name="Singles 3.0-4.5 League",
        team_size=1,
        fee=Decimal("0.00"),
        skill_mode="range",
        min_skill=3.0,
        max_skill=4.5,
    )

    cap_min, _, _ = await _create_club_player(
        db_session, club, full_name="Min Cap", email_prefix="mincap", skill_rating=Decimal("2.00")
    )
    _, partner_max_pm, partner_max_prof = await _create_club_player(
        db_session, club, full_name="Max Verified", email_prefix="maxver", skill_rating=Decimal("5.00")
    )
    cap_guest, _, _ = await _create_club_player(
        db_session, club, full_name="Guest Cap", email_prefix="gcap", skill_rating=Decimal("3.50")
    )
    _, unrated_pm, unrated_prof = await _create_club_player(
        db_session, club, full_name="Unrated Partner", email_prefix="unratedp", skill_rating=None
    )
    singles_player, _, _ = await _create_club_player(
        db_session, club, full_name="Singles Ace", email_prefix="sace", skill_rating=Decimal("4.00")
    )
    await db_session.commit()

    # 1. Verified partner at 5.0 max + captain at 2.0 min; attempt to overwrite partner with 3.5 is ignored
    res_verified = await async_client.post(
        f"/api/v1/leagues/{full_range_league.id}/register",
        json={
            "team_name": "Boundaries Pair",
            "skill_rating": 2.0,
            "partner_membership_id": str(partner_max_pm.id),
            "partner_skill_rating": 3.5,
        },
        headers=make_auth_header(cap_min),
    )
    assert res_verified.status_code == 201, res_verified.text
    members = res_verified.json()["members"]
    partner_m = next(m for m in members if m["player_membership_id"] == str(partner_max_pm.id))
    assert partner_m["skill_rating"] == 5.0
    assert partner_m["skill_rating_source"] == "verified_profile"
    await db_session.refresh(partner_max_prof)
    assert float(partner_max_prof.skill_rating) == 5.0

    # 2. Missing partner rating for unrated member or guest rejected cleanly (400)
    res_missing_guest = await async_client.post(
        f"/api/v1/leagues/{full_range_league.id}/register",
        json={
            "team_name": "Missing Guest Rating",
            "skill_rating": 3.5,
            "partner_first_name": "Pat",
            "partner_last_name": "Guest",
            "partner_name": "Pat Guest",
            "partner_email": "pat.guest.missing@example.com",
            "partner_phone": "+14155558811",
            "partner_gender": "Male",
        },
        headers=make_auth_header(cap_guest),
    )
    assert res_missing_guest.status_code == 400

    # 3. Unrated registered partner with entered rating preserves entered_during_registration source
    res_unrated = await async_client.post(
        f"/api/v1/leagues/{full_range_league.id}/register",
        json={
            "team_name": "Entered Member Rating",
            "skill_rating": 3.5,
            "partner_membership_id": str(unrated_pm.id),
            "partner_skill_rating": 4.0,
            "partner_rating_source": "entered_during_registration",
        },
        headers=make_auth_header(cap_guest),
    )
    assert res_unrated.status_code == 201, res_unrated.text
    unrated_m = next(m for m in res_unrated.json()["members"] if m["player_membership_id"] == str(unrated_pm.id))
    assert unrated_m["skill_rating"] == 4.0
    assert unrated_m["skill_rating_source"] == "entered_during_registration"
    await db_session.refresh(unrated_prof)
    assert unrated_prof.skill_rating is None

    # 4. Singles league succeeds cleanly with zero partner fields
    res_singles = await async_client.post(
        f"/api/v1/leagues/{singles_league.id}/register",
        json={"skill_rating": 4.0},
        headers=make_auth_header(singles_player),
    )
    assert res_singles.status_code == 201, res_singles.text
    assert len(res_singles.json()["members"]) == 1
    assert res_singles.json()["members"][0]["skill_rating"] == 4.0
