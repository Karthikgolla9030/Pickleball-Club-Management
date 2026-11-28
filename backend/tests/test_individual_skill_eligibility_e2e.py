"""
E2E Regression Suite: Individual Player Skill-Rating Validation Across All Tournament Formats.

Verifies:
1. Tournament skill-rating range is validated strictly against EACH INDIVIDUAL participant's
   authoritative saved `PlayerProfile.skill_rating` (never using team averages or payload spoofing).
2. Coverage across ALL formats:
   - Round Robin (Singles & Doubles)
   - Bracket / Single Elimination (Singles & Doubles)
   - Bracket / Double Elimination (Singles & Doubles)
   - Pool Play (Singles & Doubles)
   - Scramble (Individual)
3. Team average traps are always rejected when any player is outside range:
   - Range 3.0–4.0 with 3.5 + 4.5 (team avg 4.0) -> REJECTED (partner outside range)
   - Range 3.0–4.0 with 2.5 + 3.5 (team avg 3.0) -> REJECTED (player outside range)
   - Range 3.0–4.0 with 2.5 + 4.5 (team avg 3.5) -> REJECTED
   - Single level 3.5 with 3.0 + 4.0 (team avg 3.5) -> REJECTED
4. Missing ratings are never defaulted; missing rating raises a clear 400 until completed and saved.
5. Failed eligibility checks never leave partial TournamentTeam or TournamentRegistration rows.
"""
from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone

import pytest
import pytest_asyncio
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import hash_password
from app.models.club import Club
from app.models.club_player_membership import (
    ClubPlayerMembership,
    PlayerMembershipStatus,
)
from app.models.competition import Team
from app.models.player_profile import PlayerProfile
from app.models.tournament import (
    Tournament,
    TournamentFormat,
    TournamentStatus,
    TournamentVisibility,
)
from app.models.tournament_registration import TournamentRegistration
from app.models.user import User
from tests.conftest import make_auth_header


async def _create_player_with_rating(
    db_session: AsyncSession,
    club_id: uuid.UUID,
    *,
    name: str,
    rating: float | None,
    gender: str = "Male",
) -> tuple[User, ClubPlayerMembership, PlayerProfile]:
    uid_tag = uuid.uuid4().hex[:6]
    user = User(
        email=f"{name.lower().replace(' ', '_')}_{uid_tag}@test.local",
        hashed_password=hash_password("Password123!"),
        full_name=name,
        is_active=True,
        is_verified=True,
    )
    db_session.add(user)
    await db_session.flush()

    profile = PlayerProfile(
        user_id=user.id,
        display_name=name,
        gender=gender,
        skill_rating=rating,
    )
    db_session.add(profile)

    membership = ClubPlayerMembership(
        club_id=club_id,
        user_id=user.id,
        membership_number=f"M-{uid_tag}",
        status=PlayerMembershipStatus.ACTIVE,
    )
    db_session.add(membership)
    await db_session.flush()
    return user, membership, profile


async def _create_tournament(
    db_session: AsyncSession,
    club_id: uuid.UUID,
    *,
    name: str,
    fmt: TournamentFormat,
    config: dict,
) -> Tournament:
    now = datetime.now(timezone.utc)
    tournament = Tournament(
        club_id=club_id,
        name=name,
        format=fmt,
        status=TournamentStatus.REGISTRATION_OPEN,
        visibility=TournamentVisibility.PUBLIC,
        format_configuration=config,
        start_date=now + timedelta(days=5),
        end_date=now + timedelta(days=6),
        registration_open_at=now - timedelta(days=1),
        registration_close_at=now + timedelta(days=4),
        max_participants=16,
    )
    db_session.add(tournament)
    await db_session.flush()
    return tournament


@pytest_asyncio.fixture
async def club_env(db_session: AsyncSession) -> Club:
    club = Club(
        name=f"Skill Validation Club {uuid.uuid4().hex[:6]}",
        slug=f"skill-club-{uuid.uuid4().hex[:6]}",
        timezone="America/New_York",
        is_active=True,
    )
    db_session.add(club)
    await db_session.flush()
    return club


SINGLES_FORMAT_CASES = [
    (
        "round_robin",
        TournamentFormat.ROUND_ROBIN,
        {
            "category": "Men's Singles",
            "registration_type": "singles",
            "skill_level_mode": "range",
            "min_skill_level": "3.0",
            "max_skill_level": "4.0",
            "skill_level": "3.0-4.0",
        },
    ),
    (
        "bracket_single",
        TournamentFormat.BRACKET,
        {
            "category": "Men's Singles",
            "registration_type": "singles",
            "elimination_type": "single",
            "skill_level_mode": "range",
            "min_skill_level": "3.0",
            "max_skill_level": "4.0",
            "skill_level": "3.0-4.0",
        },
    ),
    (
        "bracket_double",
        TournamentFormat.BRACKET,
        {
            "category": "Men's Singles",
            "registration_type": "singles",
            "elimination_type": "double",
            "skill_level_mode": "range",
            "min_skill_level": "3.0",
            "max_skill_level": "4.0",
            "skill_level": "3.0-4.0",
        },
    ),
    (
        "pool_play",
        TournamentFormat.POOL_PLAY,
        {
            "category": "Men's Singles",
            "registration_type": "singles",
            "skill_level_mode": "range",
            "min_skill_level": "3.0",
            "max_skill_level": "4.0",
            "skill_level": "3.0-4.0",
        },
    ),
    (
        "scramble",
        TournamentFormat.SCRAMBLE,
        {
            "category": "Open Scramble",
            "skill_level_mode": "range",
            "min_skill_level": "3.0",
            "max_skill_level": "4.0",
            "skill_level": "3.0-4.0",
        },
    ),
]

DOUBLES_FORMAT_CASES = [
    (
        "round_robin",
        TournamentFormat.ROUND_ROBIN,
        {
            "category": "Open Doubles",
            "registration_type": "doubles",
            "team_size": 2,
            "skill_level_mode": "range",
            "min_skill_level": "3.0",
            "max_skill_level": "4.0",
            "skill_level": "3.0-4.0",
        },
    ),
    (
        "bracket_single",
        TournamentFormat.BRACKET,
        {
            "category": "Open Doubles",
            "registration_type": "doubles",
            "team_size": 2,
            "elimination_type": "single",
            "skill_level_mode": "range",
            "min_skill_level": "3.0",
            "max_skill_level": "4.0",
            "skill_level": "3.0-4.0",
        },
    ),
    (
        "bracket_double",
        TournamentFormat.BRACKET,
        {
            "category": "Open Doubles",
            "registration_type": "doubles",
            "team_size": 2,
            "elimination_type": "double",
            "skill_level_mode": "range",
            "min_skill_level": "3.0",
            "max_skill_level": "4.0",
            "skill_level": "3.0-4.0",
        },
    ),
    (
        "pool_play",
        TournamentFormat.POOL_PLAY,
        {
            "category": "Open Doubles",
            "registration_type": "doubles",
            "team_size": 2,
            "skill_level_mode": "range",
            "min_skill_level": "3.0",
            "max_skill_level": "4.0",
            "skill_level": "3.0-4.0",
        },
    ),
]


class TestSinglesAndScrambleIndividualSkillValidation:
    @pytest.mark.parametrize("label,fmt,cfg", SINGLES_FORMAT_CASES)
    @pytest.mark.asyncio
    async def test_singles_and_scramble_individual_range_and_spoof_protection(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        club_env: Club,
        label: str,
        fmt: TournamentFormat,
        cfg: dict,
    ):
        tournament = await _create_tournament(
            db_session,
            club_env.id,
            name=f"{label} Singles 3.0-4.0",
            fmt=fmt,
            config=cfg,
        )

        valid_user, _, _ = await _create_player_with_rating(
            db_session, club_env.id, name="Valid Singles", rating=3.5
        )
        low_edge_user, _, _ = await _create_player_with_rating(
            db_session, club_env.id, name="Boundary Low", rating=3.0
        )
        high_edge_user, _, _ = await _create_player_with_rating(
            db_session, club_env.id, name="Boundary High", rating=4.0
        )
        below_user, below_cpm, _ = await _create_player_with_rating(
            db_session, club_env.id, name="Below Player", rating=2.5
        )
        above_user, above_cpm, above_prof = await _create_player_with_rating(
            db_session, club_env.id, name="Above Player", rating=4.5
        )
        missing_user, _, _ = await _create_player_with_rating(
            db_session, club_env.id, name="Missing Rating Player", rating=None
        )

        # Valid mid-range & boundary ratings succeed
        for u in (valid_user, low_edge_user, high_edge_user):
            res = await async_client.post(
                f"/api/v1/tournaments/{tournament.id}/register",
                headers=make_auth_header(u),
                json={"gender": "Male"},
            )
            assert res.status_code == 201, f"{label}: expected 201, got {res.text}"

        # Below minimum rejected
        res_below = await async_client.post(
            f"/api/v1/tournaments/{tournament.id}/register",
            headers=make_auth_header(below_user),
            json={"gender": "Male"},
        )
        assert res_below.status_code == 400
        assert "Below Player" in res_below.json()["detail"]
        assert "2.5" in res_below.json()["detail"]

        # Above maximum rejected EVEN if client tries to spoof an in-range payload skill_level
        res_above_spoof = await async_client.post(
            f"/api/v1/tournaments/{tournament.id}/register",
            headers=make_auth_header(above_user),
            json={"gender": "Male", "skill_level": "3.5"},
        )
        assert res_above_spoof.status_code == 400
        assert "Above Player" in res_above_spoof.json()["detail"]
        assert "4.5" in res_above_spoof.json()["detail"]
        await db_session.refresh(above_prof)
        assert float(above_prof.skill_rating) == 4.5

        # Missing rating without payload rejected (no silent default)
        res_missing = await async_client.post(
            f"/api/v1/tournaments/{tournament.id}/register",
            headers=make_auth_header(missing_user),
            json={"gender": "Male"},
        )
        assert res_missing.status_code == 400
        assert "Missing Rating Player" in res_missing.json()["detail"]

        # Saving valid missing rating via profile endpoint allows registration
        patch_res = await async_client.patch(
            "/api/v1/player/profile",
            headers=make_auth_header(missing_user),
            json={"skill_rating": 3.5},
        )
        assert patch_res.status_code == 200
        res_after_save = await async_client.post(
            f"/api/v1/tournaments/{tournament.id}/register",
            headers=make_auth_header(missing_user),
            json={"gender": "Male"},
        )
        assert res_after_save.status_code == 201

        # Verify rejected players created zero registration rows
        rejected_rows = (
            await db_session.execute(
                select(TournamentRegistration).where(
                    TournamentRegistration.tournament_id == tournament.id,
                    TournamentRegistration.player_membership_id.in_(
                        [below_cpm.id, above_cpm.id]
                    ),
                )
            )
        ).scalars().all()
        assert len(rejected_rows) == 0


class TestDoublesIndividualSkillValidation:
    @pytest.mark.parametrize("label,fmt,cfg", DOUBLES_FORMAT_CASES)
    @pytest.mark.asyncio
    async def test_doubles_rejects_team_average_traps_and_enforces_each_player(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        club_env: Club,
        label: str,
        fmt: TournamentFormat,
        cfg: dict,
    ):
        tournament = await _create_tournament(
            db_session,
            club_env.id,
            name=f"{label} Doubles 3.0-4.0",
            fmt=fmt,
            config=cfg,
        )

        # In-range players
        p_30, _, _ = await _create_player_with_rating(
            db_session, club_env.id, name="Alice 3.0", rating=3.0
        )
        p_40, partner_40_cpm, _ = await _create_player_with_rating(
            db_session, club_env.id, name="Bob 4.0", rating=4.0
        )
        p_30b, _, _ = await _create_player_with_rating(
            db_session, club_env.id, name="Cara 3.0", rating=3.0
        )
        p_35b, partner_35b_cpm, _ = await _create_player_with_rating(
            db_session, club_env.id, name="Dan 3.5", rating=3.5
        )

        # Case 1: 3.0 + 4.0 -> both individually within 3.0–4.0 -> Allowed
        res_valid_1 = await async_client.post(
            f"/api/v1/tournaments/{tournament.id}/register",
            headers=make_auth_header(p_30),
            json={"partner_membership_id": str(partner_40_cpm.id)},
        )
        assert res_valid_1.status_code == 201, f"{label}: {res_valid_1.text}"

        # Case 2: 3.0 + 3.5 -> different individual ratings both in 3.0–4.0 -> Allowed
        res_valid_2 = await async_client.post(
            f"/api/v1/tournaments/{tournament.id}/register",
            headers=make_auth_header(p_30b),
            json={"partner_membership_id": str(partner_35b_cpm.id)},
        )
        assert res_valid_2.status_code == 201, f"{label}: {res_valid_2.text}"

        # Case 3 (Avg Trap 1): Player 3.5 + Partner 4.5 (team avg 4.0 IS in 3.0-4.0!) -> MUST BE REJECTED
        p_35_trap, p_35_trap_cpm, _ = await _create_player_with_rating(
            db_session, club_env.id, name="Evan 3.5", rating=3.5
        )
        _, p_45_trap_cpm, _ = await _create_player_with_rating(
            db_session, club_env.id, name="Alex 4.5", rating=4.5
        )
        res_trap_high = await async_client.post(
            f"/api/v1/tournaments/{tournament.id}/register",
            headers=make_auth_header(p_35_trap),
            json={"partner_membership_id": str(p_45_trap_cpm.id), "partner_skill_level": "3.5"},
        )
        assert res_trap_high.status_code == 400
        detail_high = res_trap_high.json()["detail"]
        assert "Alex 4.5" in detail_high
        assert "4.5" in detail_high
        assert "average" not in detail_high.lower()

        # Case 4 (Avg Trap 2): Player 2.5 + Partner 3.5 (team avg 3.0 IS in 3.0-4.0!) -> MUST BE REJECTED
        p_25_trap, p_25_trap_cpm, _ = await _create_player_with_rating(
            db_session, club_env.id, name="Gina 2.5", rating=2.5
        )
        _, p_35_avail_cpm, _ = await _create_player_with_rating(
            db_session, club_env.id, name="Hank 3.5", rating=3.5
        )
        res_trap_low = await async_client.post(
            f"/api/v1/tournaments/{tournament.id}/register",
            headers=make_auth_header(p_25_trap),
            json={"partner_membership_id": str(p_35_avail_cpm.id)},
        )
        assert res_trap_low.status_code == 400
        detail_low = res_trap_low.json()["detail"]
        assert "Gina 2.5" in detail_low
        assert "2.5" in detail_low

        # Case 5 (Avg Trap 3): Player 2.5 + Partner 4.5 (team avg 3.5 DEAD CENTER!) -> MUST BE REJECTED
        res_trap_both = await async_client.post(
            f"/api/v1/tournaments/{tournament.id}/register",
            headers=make_auth_header(p_25_trap),
            json={"partner_membership_id": str(p_45_trap_cpm.id)},
        )
        assert res_trap_both.status_code == 400

        # Case 6: Partner missing rating -> MUST BE REJECTED until completed
        _, p_missing_cpm, p_missing_prof = await _create_player_with_rating(
            db_session, club_env.id, name="NoSkill Partner", rating=None
        )
        res_missing_partner = await async_client.post(
            f"/api/v1/tournaments/{tournament.id}/register",
            headers=make_auth_header(p_35_trap),
            json={"partner_membership_id": str(p_missing_cpm.id)},
        )
        assert res_missing_partner.status_code == 400
        assert "NoSkill Partner" in res_missing_partner.json()["detail"]

        # Completing missing partner rating via partner_skill_level saves it to profile and succeeds if valid
        res_fill_partner = await async_client.post(
            f"/api/v1/tournaments/{tournament.id}/register",
            headers=make_auth_header(p_35_trap),
            json={"partner_membership_id": str(p_missing_cpm.id), "partner_skill_level": "3.5"},
        )
        assert res_fill_partner.status_code == 201
        await db_session.refresh(p_missing_prof)
        assert float(p_missing_prof.skill_rating) == 3.5

        # Verify rejected pairs did not leak teams or registrations
        teams = (
            await db_session.execute(
                select(Team).where(Team.tournament_id == tournament.id)
            )
        ).scalars().all()
        assert len(teams) == 3  # Only valid pairs 1, 2, and completed-missing pair 6

        leaked = (
            await db_session.execute(
                select(TournamentRegistration).where(
                    TournamentRegistration.tournament_id == tournament.id,
                    TournamentRegistration.player_membership_id.in_(
                        [p_25_trap_cpm.id, p_45_trap_cpm.id]
                    ),
                )
            )
        ).scalars().all()
        assert len(leaked) == 0

    @pytest.mark.asyncio
    async def test_single_exact_level_rejects_team_average_match(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        club_env: Club,
    ):
        """For exact skill level 3.5, team 3.0 + 4.0 (avg 3.5) MUST be rejected individually."""
        tournament = await _create_tournament(
            db_session,
            club_env.id,
            name="Exact 3.5 Doubles",
            fmt=TournamentFormat.ROUND_ROBIN,
            config={
                "category": "Open Doubles",
                "registration_type": "doubles",
                "team_size": 2,
                "skill_level_mode": "single",
                "min_skill_level": "3.5",
                "max_skill_level": "3.5",
                "skill_level": "3.5",
            },
        )
        p_30, _, _ = await _create_player_with_rating(
            db_session, club_env.id, name="Exact Low", rating=3.0
        )
        _, partner_40_cpm, _ = await _create_player_with_rating(
            db_session, club_env.id, name="Exact High", rating=4.0
        )
        res_rej = await async_client.post(
            f"/api/v1/tournaments/{tournament.id}/register",
            headers=make_auth_header(p_30),
            json={"partner_membership_id": str(partner_40_cpm.id)},
        )
        assert res_rej.status_code == 400
        assert "Exact Low" in res_rej.json()["detail"]

        p_35a, _, _ = await _create_player_with_rating(
            db_session, club_env.id, name="Exact Valid A", rating=3.5
        )
        _, p_35b_cpm, _ = await _create_player_with_rating(
            db_session, club_env.id, name="Exact Valid B", rating=3.5
        )
        res_ok = await async_client.post(
            f"/api/v1/tournaments/{tournament.id}/register",
            headers=make_auth_header(p_35a),
            json={"partner_membership_id": str(p_35b_cpm.id)},
        )
        assert res_ok.status_code == 201
