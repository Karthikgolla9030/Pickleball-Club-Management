"""
End-to-End Tests: Standardized Player Registration, Profile Save/Saved/Edit,
Age-from-DOB, Numerical Skill Rating Separation, Legacy Compatibility & Registration Snapshots.
"""
from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
import uuid

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import hash_password
from app.models.club import Club
from app.models.club_membership import ClubMembership, ClubRole
from app.models.club_player_membership import ClubPlayerMembership, PlayerMembershipStatus
from app.models.event import Event, EventStatus, EventVisibility
from app.models.league import League, LeagueStatus
from app.models.lesson import Coach, Lesson, LessonStatus, LessonType
from app.models.tournament import Tournament, TournamentFormat, TournamentStatus, TournamentVisibility
from app.models.tournament_registration import TournamentRegistration
from app.models.user import User
from tests.conftest import make_auth_header


def _dob_for_age(years: int) -> str:
    today = date.today()
    try:
        return today.replace(year=today.year - years).isoformat()
    except ValueError:
        # Handle Feb 29
        return today.replace(year=today.year - years, day=28).isoformat()


async def _seed_club_and_activities(db: AsyncSession, owner: User) -> dict:
    club = Club(
        name=f"E2E Club {uuid.uuid4().hex[:5]}",
        slug=f"e2e-club-{uuid.uuid4().hex[:6]}",
        allows_free_join=True,
        is_active=True,
    )
    db.add(club)
    await db.flush()
    db.add(
        ClubMembership(
            club_id=club.id,
            user_id=owner.id,
            role=ClubRole.CLUB_OWNER,
            is_active=True,
        )
    )
    await db.flush()

    now = datetime.now(timezone.utc)
    t_rr_singles = Tournament(
        club_id=club.id,
        name="Singles 3.5-4.5 Age 21-40",
        format=TournamentFormat.ROUND_ROBINS if hasattr(TournamentFormat, "ROUND_ROBINS") else TournamentFormat.ROUND_ROBIN,
        status=TournamentStatus.REGISTRATION_OPEN,
        visibility=TournamentVisibility.PUBLIC,
        max_participants=16,
        registration_open_at=now - timedelta(days=1),
        registration_close_at=now + timedelta(days=7),
        start_date=now + timedelta(days=10),
        end_date=now + timedelta(days=11),
        format_configuration={
            "category": "Singles",
            "skill_level_mode": "range",
            "min_skill_level": "3.5",
            "max_skill_level": "4.5",
            "min_age": 21,
            "max_age": 40,
            "entry_fee": 0,
        },
    )
    t_doubles_bracket = Tournament(
        club_id=club.id,
        name="Mixed Doubles Bracket",
        format=TournamentFormat.BRACKET,
        status=TournamentStatus.REGISTRATION_OPEN,
        visibility=TournamentVisibility.PUBLIC,
        max_participants=8,
        registration_open_at=now - timedelta(days=1),
        registration_close_at=now + timedelta(days=7),
        start_date=now + timedelta(days=12),
        end_date=now + timedelta(days=13),
        format_configuration={
            "category": "Mixed Doubles",
            "skill_level_mode": "range",
            "min_skill_level": "3.0",
            "max_skill_level": "4.5",
            "entry_fee": 0,
        },
    )
    t_pool_play = Tournament(
        club_id=club.id,
        name="Pool Play 4.0 Single",
        format=TournamentFormat.POOL_PLAY,
        status=TournamentStatus.REGISTRATION_OPEN,
        visibility=TournamentVisibility.PUBLIC,
        max_participants=12,
        registration_open_at=now - timedelta(days=1),
        registration_close_at=now + timedelta(days=7),
        start_date=now + timedelta(days=14),
        end_date=now + timedelta(days=15),
        format_configuration={
            "category": "Singles",
            "skill_level_mode": "single",
            "skill_level": "4.0",
            "entry_fee": 0,
        },
    )
    t_scramble = Tournament(
        club_id=club.id,
        name="Open Scramble",
        format=TournamentFormat.SCRAMBLE,
        status=TournamentStatus.REGISTRATION_OPEN,
        visibility=TournamentVisibility.PUBLIC,
        max_participants=16,
        registration_open_at=now - timedelta(days=1),
        registration_close_at=now + timedelta(days=7),
        start_date=now + timedelta(days=16),
        end_date=now + timedelta(days=16),
        format_configuration={
            "category": "Open Scramble",
            "entry_fee": 0,
        },
    )
    league = League(
        club_id=club.id,
        name="E2E Singles League",
        status=LeagueStatus.REGISTRATION_OPEN,
        team_size=1,
        max_teams=12,
        number_of_weeks=4,
        registration_open_at=now - timedelta(days=1),
        registration_close_at=now + timedelta(days=7),
    )
    event = Event(
        club_id=club.id,
        title="E2E Open Play Social",
        status=EventStatus.PUBLISHED,
        visibility=EventVisibility.PUBLIC,
        registration_required=True,
        start_at=now + timedelta(days=5),
        end_at=now + timedelta(days=5, hours=2),
        capacity=20,
    )
    lesson_type = LessonType(
        club_id=club.id,
        name="Dink Fundamentals",
        duration_minutes=60,
        default_capacity=10,
    )
    coach = Coach(
        club_id=club.id,
        name="Coach Taylor",
    )
    db.add_all([lesson_type, coach])
    await db.flush()
    lesson = Lesson(
        club_id=club.id,
        lesson_type_id=lesson_type.id,
        coach_id=coach.id,
        title="E2E Dink Clinic",
        status=LessonStatus.PUBLISHED,
        start_at=now + timedelta(days=6),
        end_at=now + timedelta(days=6, hours=1),
        capacity=10,
    )
    db.add_all([t_rr_singles, t_doubles_bracket, t_pool_play, t_scramble, league, event, lesson])
    await db.commit()
    return {
        "club": club,
        "t_rr_singles": t_rr_singles,
        "t_doubles_bracket": t_doubles_bracket,
        "t_pool_play": t_pool_play,
        "t_scramble": t_scramble,
        "league": league,
        "event": event,
        "lesson": lesson,
    }


@pytest.mark.asyncio
async def test_complete_signup_distinct_names_and_profile_persistence(
    async_client: AsyncClient, db_session: AsyncSession
):
    email = f"complete_{uuid.uuid4().hex[:6]}@test.local"
    dob = _dob_for_age(27)
    res = await async_client.post(
        "/api/v1/auth/player/register",
        json={
            "email": email,
            "password": "Password123",
            "first_name": "Jordan",
            "last_name": "Blake",
            "full_name": "Jordan Blake",
            "display_name": "TopSpin_JB",
            "phone_country_code": "+91",
            "phone": "+919876543210",
            "gender": "Male",
            "date_of_birth": dob,
            "bio": "Competitive third-shot drop enthusiast.",
            "play_style": "Competitive",
            "preferred_format": "Mixed Doubles",
            "dominant_hand": "Left-handed",
            "skill_rating": 4.0,
        },
    )
    assert res.status_code == 201, res.text
    token = res.json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    # Verify full_name vs display_name distinctness and saved state
    prof_res = await async_client.get("/api/v1/player/profile", headers=headers)
    assert prof_res.status_code == 200
    prof = prof_res.json()
    assert prof["first_name"] == "Jordan"
    assert prof["last_name"] == "Blake"
    assert prof["full_name"] == "Jordan Blake"
    assert prof["display_name"] == "TopSpin_JB"
    assert prof["email"] == email
    assert prof["phone_country_code"] == "+91"
    assert prof["phone"] == "+919876543210"
    assert prof["gender"] == "Male"
    assert prof["date_of_birth"] == dob
    assert prof["age"] == 27
    assert prof["bio"] == "Competitive third-shot drop enthusiast."
    assert prof["play_style"] == "Competitive"
    assert prof["preferred_format"] == "Mixed Doubles"
    assert prof["dominant_hand"] == "Left-handed"
    assert prof["skill_rating"] == 4.0
    assert prof["personal_info_saved"] is True
    assert prof["playing_details_saved"] is True

    # Simulate logout & re-login; verify persistence and distinct display_name editing
    login_res = await async_client.post(
        "/api/v1/auth/player/login",
        json={"email": email, "password": "Password123"},
    )
    assert login_res.status_code == 200
    login_headers = {"Authorization": f"Bearer {login_res.json()['access_token']}"}

    patch_res = await async_client.patch(
        "/api/v1/player/profile",
        headers=login_headers,
        json={"display_name": "CourtAce_JB"},
    )
    assert patch_res.status_code == 200
    updated = patch_res.json()
    assert updated["display_name"] == "CourtAce_JB"
    # Updating display_name MUST NEVER overwrite full_name
    assert updated["full_name"] == "Jordan Blake"
    assert updated["skill_rating"] == 4.0


@pytest.mark.asyncio
async def test_legacy_minimal_signup_has_no_fake_defaults_and_distinct_display_name(
    async_client: AsyncClient, db_session: AsyncSession
):
    email = f"legacy_{uuid.uuid4().hex[:6]}@test.local"
    res = await async_client.post(
        "/api/v1/auth/player/register",
        json={
            "email": email,
            "password": "Password123",
            "full_name": "Legacy Player",
        },
    )
    assert res.status_code == 201
    headers = {"Authorization": f"Bearer {res.json()['access_token']}"}

    prof_res = await async_client.get("/api/v1/player/profile", headers=headers)
    assert prof_res.status_code == 200
    prof = prof_res.json()
    assert prof["full_name"] == "Legacy Player"
    assert prof["display_name"] is None
    assert prof["skill_rating"] is None
    assert prof["play_style"] is None
    assert prof["preferred_format"] is None
    assert prof["dominant_hand"] is None
    assert prof["date_of_birth"] is None
    assert prof["age"] is None
    assert prof["personal_info_saved"] is False
    assert prof["playing_details_saved"] is False

    # Saving playing details sets saved status cleanly without fake bio tags
    play_patch = await async_client.patch(
        "/api/v1/player/profile",
        headers=headers,
        json={
            "play_style": "Intermediate",
            "preferred_format": "Singles",
            "dominant_hand": "Right-handed",
            "skill_rating": 3.5,
        },
    )
    assert play_patch.status_code == 200
    play_data = play_patch.json()
    assert play_data["playing_details_saved"] is True
    assert play_data["play_style"] == "Intermediate"
    assert play_data["skill_rating"] == 3.5


@pytest.mark.asyncio
async def test_age_from_dob_skill_range_rejection_and_registration_snapshots(
    async_client: AsyncClient, db_session: AsyncSession
):
    owner = User(
        email=f"owner_{uuid.uuid4().hex[:6]}@test.local",
        hashed_password=hash_password("OwnerPass123"),
        full_name="Club Owner",
    )
    db_session.add(owner)
    await db_session.flush()
    env = await _seed_club_and_activities(db_session, owner)
    club = env["club"]

    # Register underage player (age 19 from DOB) with complete profile
    young_email = f"young_{uuid.uuid4().hex[:6]}@test.local"
    young_reg = await async_client.post(
        "/api/v1/auth/player/register",
        json={
            "email": young_email,
            "password": "Password123",
            "first_name": "Sam",
            "last_name": "Young",
            "full_name": "Sam Young",
            "display_name": "YoungSam",
            "phone": "+14155550101",
            "gender": "Male",
            "date_of_birth": _dob_for_age(19),
            "bio": "Junior player",
            "play_style": "Competitive",
            "preferred_format": "Singles",
            "dominant_hand": "Right-handed",
            "skill_rating": 4.0,
        },
    )
    assert young_reg.status_code == 201
    young_headers = {"Authorization": f"Bearer {young_reg.json()['access_token']}"}
    young_user_id = uuid.UUID(young_reg.json()["user"]["id"])

    # Register adult player (age 28 from DOB) and female partner
    adult_email = f"adult_{uuid.uuid4().hex[:6]}@test.local"
    adult_reg = await async_client.post(
        "/api/v1/auth/player/register",
        json={
            "email": adult_email,
            "password": "Password123",
            "first_name": "Alex",
            "last_name": "Rivera",
            "full_name": "Alex Rivera",
            "display_name": "RiveraSmash",
            "phone": "+14155550102",
            "gender": "Male",
            "date_of_birth": _dob_for_age(28),
            "bio": "Adult league regular",
            "play_style": "Advanced",
            "preferred_format": "All Formats",
            "dominant_hand": "Right-handed",
            "skill_rating": 4.0,
        },
    )
    assert adult_reg.status_code == 201
    adult_headers = {"Authorization": f"Bearer {adult_reg.json()['access_token']}"}
    adult_user_id = uuid.UUID(adult_reg.json()["user"]["id"])

    partner_email = f"partner_{uuid.uuid4().hex[:6]}@test.local"
    partner_reg = await async_client.post(
        "/api/v1/auth/player/register",
        json={
            "email": partner_email,
            "password": "Password123",
            "first_name": "Maya",
            "last_name": "Lin",
            "full_name": "Maya Lin",
            "display_name": "MayaDink",
            "phone": "+14155550103",
            "gender": "Female",
            "date_of_birth": _dob_for_age(26),
            "bio": "Partner ready",
            "play_style": "Competitive",
            "preferred_format": "Mixed Doubles",
            "dominant_hand": "Right-handed",
            "skill_rating": 4.0,
        },
    )
    assert partner_reg.status_code == 201
    partner_user_id = uuid.UUID(partner_reg.json()["user"]["id"])

    # Add active club memberships
    pm_young = ClubPlayerMembership(club_id=club.id, user_id=young_user_id, status=PlayerMembershipStatus.ACTIVE)
    pm_adult = ClubPlayerMembership(club_id=club.id, user_id=adult_user_id, status=PlayerMembershipStatus.ACTIVE)
    pm_partner = ClubPlayerMembership(club_id=club.id, user_id=partner_user_id, status=PlayerMembershipStatus.ACTIVE)
    db_session.add_all([pm_young, pm_adult, pm_partner])
    await db_session.commit()

    # 1. Range string like "3.5-4.5" as player's skill_level MUST be rejected
    range_bad = await async_client.post(
        f"/api/v1/tournaments/{env['t_rr_singles'].id}/register",
        headers=adult_headers,
        json={"skill_level": "3.5-4.5", "gender": "Male", "age": 28},
    )
    assert range_bad.status_code == 422

    # 2. Age check uses DOB (19), rejecting even if client sends age=25
    age_bad = await async_client.post(
        f"/api/v1/tournaments/{env['t_rr_singles'].id}/register",
        headers=young_headers,
        json={"skill_level": "4.0", "gender": "Male", "age": 25},
    )
    assert age_bad.status_code == 400
    assert "Minimum age" in age_bad.json()["detail"]

    # 3. Adult registers successfully across RR Singles, Doubles Bracket, Pool Play, Scramble, League, Event, Lesson
    rr_res = await async_client.post(
        f"/api/v1/tournaments/{env['t_rr_singles'].id}/register",
        headers=adult_headers,
        json={"skill_level": "4.0", "gender": "Male", "phone": "+14155550102"},
    )
    assert rr_res.status_code == 201, rr_res.text
    assert rr_res.json()["skill_level"] == "4"
    assert rr_res.json()["player_name"] == "Alex Rivera"

    doubles_res = await async_client.post(
        f"/api/v1/tournaments/{env['t_doubles_bracket'].id}/register",
        headers=adult_headers,
        json={
            "team_name": "Rivera & Lin",
            "partner_membership_id": str(pm_partner.id),
            "partner_skill_level": "4.0",
            "partner_gender": "Female",
            "skill_level": "4.0",
            "gender": "Male",
        },
    )
    assert doubles_res.status_code == 201, doubles_res.text

    pool_res = await async_client.post(
        f"/api/v1/tournaments/{env['t_pool_play'].id}/register",
        headers=adult_headers,
        json={"skill_level": "4.0", "gender": "Male"},
    )
    assert pool_res.status_code == 201, pool_res.text

    scramble_res = await async_client.post(
        f"/api/v1/tournaments/{env['t_scramble'].id}/register",
        headers=adult_headers,
        json={"skill_level": "4.0", "gender": "Male"},
    )
    assert scramble_res.status_code == 201, scramble_res.text

    league_res = await async_client.post(
        f"/api/v1/leagues/{env['league'].id}/register",
        headers=adult_headers,
        json={"team_name": "Rivera Solo", "skill_rating": 4.0},
    )
    assert league_res.status_code == 201, league_res.text

    event_res = await async_client.post(
        f"/api/v1/players/me/events/{env['event'].id}/register",
        headers=adult_headers,
        json={},
    )
    assert event_res.status_code == 201, event_res.text

    lesson_res = await async_client.post(
        f"/api/v1/players/me/lessons/{env['lesson'].id}/register",
        headers=adult_headers,
        json={},
    )
    assert lesson_res.status_code == 201, lesson_res.text

    # 4. Update adult profile display_name & rating AFTER registration;
    # Verify caller profile shows new values AND doubles partner profile stayed untouched
    # AND existing registrations preserve their registration-time snapshot!
    edit_res = await async_client.patch(
        "/api/v1/player/profile",
        headers=adult_headers,
        json={"display_name": "AlexPro_45", "skill_rating": 4.5},
    )
    assert edit_res.status_code == 200
    assert edit_res.json()["display_name"] == "AlexPro_45"
    assert edit_res.json()["skill_rating"] == 4.5

    # Partner profile stayed untouched
    partner_prof = await async_client.get(
        "/api/v1/player/profile",
        headers={"Authorization": f"Bearer {partner_reg.json()['access_token']}"},
    )
    assert partner_prof.status_code == 200
    assert partner_prof.json()["display_name"] == "MayaDink"
    assert partner_prof.json()["skill_rating"] == 4.0

    my_rr = await async_client.get(
        f"/api/v1/tournaments/{env['t_rr_singles'].id}/my-registration",
        headers=adult_headers,
    )
    assert my_rr.status_code == 200
    assert my_rr.json()["registration"]["skill_level"] == "4"

    reg_row = (
        await db_session.execute(
            select(TournamentRegistration).where(
                TournamentRegistration.tournament_id == env["t_rr_singles"].id,
                TournamentRegistration.player_membership_id == pm_adult.id,
            )
        )
    ).scalar_one()
    assert reg_row.registration_snapshot is not None
    assert reg_row.registration_snapshot["display_name"] == "RiveraSmash"
    assert reg_row.registration_snapshot["skill_rating"] == 4.0
    assert reg_row.registration_snapshot["age"] == 28
