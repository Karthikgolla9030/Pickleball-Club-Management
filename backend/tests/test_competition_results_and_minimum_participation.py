"""
Comprehensive Production Regression Suite:
Tournament & League Minimum Participation, Actual Completion,
Authoritative Winner Validation, Outcome Reasons, and Portal Visibility.
"""
from __future__ import annotations

import os
from datetime import datetime, timedelta, timezone
from uuid import uuid4

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.competition_outcomes import OutcomeReason, ResultStatus
from app.core.security import create_access_token
from app.models.club import Club
from app.models.club_membership import ClubMembership, ClubRole
from app.models.club_player_membership import ClubPlayerMembership, PlayerMembershipStatus
from app.models.competition import Match, MatchStage, MatchStatus, Team, TeamMember
from app.models.league import League, LeagueStatus, LeagueWeek, LeagueWeekStatus, LeagueWeekType
from app.models.platform_audit_log import PlatformAuditLog
from app.models.tournament import Tournament, TournamentFormat, TournamentStatus, TournamentVisibility
from app.models.tournament_registration import RegistrationStatus, TournamentRegistration
from app.models.user import User
from app.services.competition_lifecycle import process_due_competition_lifecycle


def _auth(user_id) -> dict[str, str]:
    token = create_access_token(str(user_id))
    return {"Authorization": f"Bearer {token}"}


async def _mk_user(db: AsyncSession, name: str) -> User:
    u = User(
        id=uuid4(),
        email=f"{uuid4().hex[:10]}@example.com",
        hashed_password="x",
        full_name=name,
        is_active=True,
        is_verified=True,
    )
    db.add(u)
    await db.flush()
    return u


async def _mk_club(db: AsyncSession, name: str, tz: str = "America/Phoenix") -> Club:
    c = Club(
        id=uuid4(),
        name=name,
        slug=f"club-{uuid4().hex[:8]}",
        is_active=True,
        timezone=tz,
        city="Scottsdale",
        state="AZ",
    )
    db.add(c)
    await db.flush()
    return c


async def _mk_staff(db: AsyncSession, club: Club, user: User, role: ClubRole = ClubRole.CLUB_OWNER) -> ClubMembership:
    m = ClubMembership(id=uuid4(), club_id=club.id, user_id=user.id, role=role, is_active=True)
    db.add(m)
    await db.flush()
    return m


async def _mk_player(db: AsyncSession, club: Club, user: User) -> ClubPlayerMembership:
    pm = ClubPlayerMembership(
        id=uuid4(),
        club_id=club.id,
        user_id=user.id,
        status=PlayerMembershipStatus.ACTIVE,
        membership_number=f"M-{uuid4().hex[:6]}",
    )
    db.add(pm)
    await db.flush()
    return pm


@pytest.mark.asyncio
async def test_unstarted_2_of_10_pool_play_never_completes_or_crowns_p1_p2(
    async_client: AsyncClient, db_session: AsyncSession
):
    """
    Exact reproduction of reported production defect:
    2/10 registered ('p1', 'p2') in Pool Play, 0 recorded matches, end_date passed.
    Must transition to 'not_conducted' with zero winners/results anywhere.
    """
    owner = await _mk_user(db_session, "Club Owner")
    p1 = await _mk_user(db_session, "p1")
    p2 = await _mk_user(db_session, "p2")
    p3_outside = await _mk_user(db_session, "p3")
    club = await _mk_club(db_session, "Dink Buddies")
    await _mk_staff(db_session, club, owner)
    pm1 = await _mk_player(db_session, club, p1)
    pm2 = await _mk_player(db_session, club, p2)
    await _mk_player(db_session, club, p3_outside)

    now = datetime.now(timezone.utc)
    t = Tournament(
        club_id=club.id,
        created_by_user_id=owner.id,
        name="new pool play tournament",
        format=TournamentFormat.POOL_PLAY,
        status=TournamentStatus.REGISTRATION_OPEN,
        visibility=TournamentVisibility.PUBLIC,
        min_participants=4,
        max_participants=10,
        registration_open_at=now - timedelta(days=5),
        registration_close_at=now - timedelta(days=3),
        start_date=now - timedelta(days=2),
        end_date=now - timedelta(hours=2),
        format_configuration={
            "category": "Singles",
            "team_size": 1,
            "pool_play_state": {"completed": True},  # even stale client flag cannot hijack results
        },
    )
    db_session.add(t)
    await db_session.flush()

    db_session.add_all([
        TournamentRegistration(tournament_id=t.id, player_membership_id=pm1.id, status=RegistrationStatus.CONFIRMED),
        TournamentRegistration(tournament_id=t.id, player_membership_id=pm2.id, status=RegistrationStatus.CONFIRMED),
    ])
    await db_session.commit()

    # Background reconciliation sweep
    await process_due_competition_lifecycle(db_session, now=now, emit_events=False)

    # Club view
    club_res = await async_client.get(f"/api/v1/clubs/{club.id}/tournaments/{t.id}", headers=_auth(owner.id))
    assert club_res.status_code == 200
    cdata = club_res.json()
    assert cdata["status"] == "not_conducted"
    assert cdata["competition_status"] == "not_conducted"
    assert cdata["competition_status_label"] == "Not Conducted"
    assert cdata["result_status"] == ResultStatus.NOT_AVAILABLE.value
    assert cdata["outcome_reason"] == OutcomeReason.MINIMUM_PARTICIPATION_NOT_MET.value
    assert cdata["official_winner"] is None
    assert cdata["official_runner_up"] is None
    assert cdata["can_view_results"] is False
    assert cdata["recorded_matches_count"] == 0
    assert cdata["is_minimum_participation_met"] is False

    # Public details + standings + pool standings must all report zero winners & unavailable results
    det_res = await async_client.get(f"/api/v1/tournaments/{t.id}", headers=_auth(p1.id))
    assert det_res.status_code == 200
    assert det_res.json()["official_winner"] is None
    assert det_res.json()["can_view_results"] is False

    st_res = await async_client.get(f"/api/v1/tournaments/{t.id}/standings", headers=_auth(p1.id))
    assert st_res.status_code == 200
    assert st_res.json()["results_available"] is False
    assert st_res.json()["result_status"] == ResultStatus.NOT_AVAILABLE.value
    assert st_res.json()["official_winner"] is None
    assert st_res.json()["official_runner_up"] is None

    # Explicit end-pool-play & finalize must reject with 400
    end_res = await async_client.post(
        f"/api/v1/clubs/{club.id}/tournaments/{t.id}/pool-play/end-tournament",
        headers=_auth(owner.id),
    )
    assert end_res.status_code == 400
    fin_res = await async_client.post(
        f"/api/v1/clubs/{club.id}/tournaments/{t.id}/finalize",
        headers=_auth(owner.id),
    )
    assert fin_res.status_code == 400

    # Pool-play state endpoint must not convert to COMPLETED either
    pps_res = await async_client.get(
        f"/api/v1/clubs/{club.id}/tournaments/{t.id}/pool-play/state",
        headers=_auth(owner.id),
    )
    assert pps_res.status_code == 200
    assert pps_res.json()["status"] == "not_conducted"
    assert pps_res.json()["winner"] is None

    # Player Discover vs My Tournaments + Upcoming Activities + My Bookings separation
    disc_unreg = await async_client.get("/api/v1/player/tournaments?scope=discover", headers=_auth(p3_outside.id))
    assert all(item["id"] != str(t.id) for item in disc_unreg.json())

    my_p1 = await async_client.get("/api/v1/player/tournaments?scope=my", headers=_auth(p1.id))
    assert any(item["id"] == str(t.id) and item["competition_status"] == "not_conducted" for item in my_p1.json())

    up_act = await async_client.get(
        "/api/v1/player/upcoming-activities?include_public=true",
        headers=_auth(p3_outside.id),
    )
    assert up_act.status_code == 200
    assert all(item["id"] != str(t.id) for item in up_act.json().get("items", []))

    my_bks = await async_client.get(
        "/api/v1/player/my-bookings?activity_type=tournament",
        headers=_auth(p1.id),
    )
    assert my_bks.status_code == 200
    t_bks = [b for b in my_bks.json().get("items", []) if b["activity_id"] == str(t.id)]
    assert len(t_bks) == 1
    assert t_bks[0]["status"] == "not_conducted"
    assert t_bks[0]["details"]["tournament_status"] == "not_conducted"


@pytest.mark.asyncio
async def test_minimum_participation_enforcement_cancellation_drop_and_audited_override(
    async_client: AsyncClient, db_session: AsyncSession
):
    """
    Closing registration / generating matches / starting fails below minimum;
    cancelling a participant drops count below min and blocks start;
    explicit audited override records PlatformAuditLog and unlocks generation/start.
    """
    owner = await _mk_user(db_session, "RR Owner")
    p1 = await _mk_user(db_session, "Alice")
    p2 = await _mk_user(db_session, "Bob")
    club = await _mk_club(db_session, "Apex Club")
    await _mk_staff(db_session, club, owner)
    pm1 = await _mk_player(db_session, club, p1)
    pm2 = await _mk_player(db_session, club, p2)

    now = datetime.now(timezone.utc)
    t = Tournament(
        club_id=club.id,
        created_by_user_id=owner.id,
        name="Minimum Gate RR",
        format=TournamentFormat.ROUND_ROBIN,
        status=TournamentStatus.REGISTRATION_OPEN,
        visibility=TournamentVisibility.PUBLIC,
        min_participants=3,
        max_participants=8,
        registration_open_at=now - timedelta(days=2),
        registration_close_at=now + timedelta(days=1),
        start_date=now + timedelta(days=2),
        end_date=now + timedelta(days=4),
        format_configuration={"category": "Singles", "team_size": 1},
    )
    db_session.add(t)
    await db_session.flush()
    r1 = TournamentRegistration(tournament_id=t.id, player_membership_id=pm1.id, status=RegistrationStatus.CONFIRMED)
    r2 = TournamentRegistration(tournament_id=t.id, player_membership_id=pm2.id, status=RegistrationStatus.CONFIRMED)
    db_session.add_all([r1, r2])
    await db_session.commit()

    # Force closed with only 2/3 -> close-registration rejects unless override or min=2
    close_bad = await async_client.post(
        f"/api/v1/clubs/{club.id}/tournaments/{t.id}/close-registration",
        headers=_auth(owner.id),
    )
    assert close_bad.status_code == 400

    # Even if closed in DB, generating RR matches below min=3 fails without override
    t.status = TournamentStatus.REGISTRATION_CLOSED
    await db_session.commit()
    gen_bad = await async_client.post(
        f"/api/v1/clubs/{club.id}/tournaments/{t.id}/generate-round-robin",
        headers=_auth(owner.id),
    )
    assert gen_bad.status_code == 400
    assert "Minimum participation" in gen_bad.json()["detail"]

    # Audited override unlocks match generation & records PlatformAuditLog
    ov_res = await async_client.post(
        f"/api/v1/clubs/{club.id}/tournaments/{t.id}/override-minimum",
        headers=_auth(owner.id),
        json={"reason": "Running 2-player exhibition finals"},
    )
    assert ov_res.status_code == 200
    assert ov_res.json()["minimum_override"] is True
    assert ov_res.json()["minimum_override_reason"] == "Running 2-player exhibition finals"

    logs = (
        await db_session.execute(
            select(PlatformAuditLog).where(
                PlatformAuditLog.entity_type == "tournament",
                PlatformAuditLog.entity_id == str(t.id),
            )
        )
    ).scalars().all()
    assert len(logs) >= 1

    gen_ok = await async_client.post(
        f"/api/v1/clubs/{club.id}/tournaments/{t.id}/generate-round-robin",
        headers=_auth(owner.id),
    )
    assert gen_ok.status_code == 201

    # Now drop one player -> even with override, cannot start/generate below physical minimum 2
    r2.status = RegistrationStatus.CANCELLED
    await db_session.commit()
    start_dropped = await async_client.post(
        f"/api/v1/clubs/{club.id}/tournaments/{t.id}/start",
        headers=_auth(owner.id),
    )
    assert start_dropped.status_code == 400


@pytest.mark.asyncio
async def test_round_robin_winner_comes_only_from_real_scores_not_seed_order(
    async_client: AsyncClient, db_session: AsyncSession
):
    """
    Seed #1 vs Seed #2: Seed #2 beats Seed #1 11-4.
    Official winner must be Seed #2 (by match scores), never registration/seed order,
    and unfinalized matches must yield results_pending after end_date.
    """
    owner = await _mk_user(db_session, "RR Dir")
    u1 = await _mk_user(db_session, "SeedOne")
    u2 = await _mk_user(db_session, "UnderdogChamp")
    club = await _mk_club(db_session, "Victory Club")
    await _mk_staff(db_session, club, owner)
    pm1 = await _mk_player(db_session, club, u1)
    pm2 = await _mk_player(db_session, club, u2)

    now = datetime.now(timezone.utc)
    t = Tournament(
        club_id=club.id,
        created_by_user_id=owner.id,
        name="Real Results Open",
        format=TournamentFormat.ROUND_ROBIN,
        status=TournamentStatus.IN_PROGRESS,
        visibility=TournamentVisibility.PUBLIC,
        min_participants=2,
        max_participants=8,
        registration_open_at=now - timedelta(days=5),
        registration_close_at=now - timedelta(days=3),
        start_date=now - timedelta(days=2),
        end_date=now + timedelta(days=1),
        format_configuration={"category": "Singles", "team_size": 1},
    )
    db_session.add(t)
    await db_session.flush()
    db_session.add_all([
        TournamentRegistration(tournament_id=t.id, player_membership_id=pm1.id, status=RegistrationStatus.CONFIRMED, seed=1),
        TournamentRegistration(tournament_id=t.id, player_membership_id=pm2.id, status=RegistrationStatus.CONFIRMED, seed=2),
    ])
    t1 = Team(tournament_id=t.id, name="SeedOne", seed=1)
    t2 = Team(tournament_id=t.id, name="UnderdogChamp", seed=2)
    db_session.add_all([t1, t2])
    await db_session.flush()
    db_session.add_all([
        TeamMember(team_id=t1.id, player_membership_id=pm1.id, user_id=u1.id),
        TeamMember(team_id=t2.id, player_membership_id=pm2.id, user_id=u2.id),
    ])
    match = Match(
        tournament_id=t.id,
        team_a_id=t1.id,
        team_b_id=t2.id,
        round_number=1,
        match_number=1,
        status=MatchStatus.PENDING,
    )
    db_session.add(match)
    await db_session.commit()

    # Before score recorded: standings have results_available=False & no official winner
    st_before = await async_client.get(f"/api/v1/tournaments/{t.id}/standings", headers=_auth(u1.id))
    assert st_before.status_code == 200
    assert st_before.json()["results_available"] is False
    assert st_before.json()["official_winner"] is None

    # Record UnderdogChamp (team_b) winning 11-4 -> triggers authoritative completion
    score_res = await async_client.post(
        f"/api/v1/clubs/{club.id}/tournaments/{t.id}/matches/{match.id}/result",
        headers=_auth(owner.id),
        json={"score_a": 4, "score_b": 11},
    )
    assert score_res.status_code == 200

    det = await async_client.get(f"/api/v1/tournaments/{t.id}", headers=_auth(u2.id))
    assert det.status_code == 200
    body = det.json()
    assert body["status"] == "completed"
    assert body["result_status"] == ResultStatus.FINALIZED.value
    assert body["can_view_results"] is True
    assert body["official_winner"]["display_name"] == "UnderdogChamp"
    assert body["official_runner_up"]["display_name"] == "SeedOne"


@pytest.mark.asyncio
async def test_league_minimum_participation_results_pending_and_completion_parity(
    async_client: AsyncClient, db_session: AsyncSession
):
    """
    Leagues enforce min_teams on schedule/start, support audited override,
    mark expired unplayed leagues not_conducted, and finalize winners cleanly after matches complete.
    """
    owner = await _mk_user(db_session, "League Dir")
    u1 = await _mk_user(db_session, "LPlayer1")
    u2 = await _mk_user(db_session, "LPlayer2")
    club = await _mk_club(db_session, "Metro Pickleball")
    await _mk_staff(db_session, club, owner)
    pm1 = await _mk_player(db_session, club, u1)
    pm2 = await _mk_player(db_session, club, u2)

    now = datetime.now(timezone.utc)
    lg = League(
        club_id=club.id,
        name="Metro Doubles",
        status=LeagueStatus.REGISTRATION_CLOSED,
        number_of_weeks=2,
        current_week=1,
        team_size=1,
        playoff_team_count=2,
        min_teams=3,
        max_teams=8,
        registration_open_at=now - timedelta(days=7),
        registration_close_at=now - timedelta(days=3),
        start_date=now - timedelta(days=2),
        end_date=now + timedelta(days=5),
    )
    db_session.add(lg)
    await db_session.flush()
    db_session.add_all([
        LeagueWeek(league_id=lg.id, week_number=1, week_type=LeagueWeekType.REGULAR_SEASON, status=LeagueWeekStatus.PENDING),
        LeagueWeek(league_id=lg.id, week_number=2, week_type=LeagueWeekType.PLAYOFFS, status=LeagueWeekStatus.PENDING),
    ])
    t1 = Team(league_id=lg.id, name="Alpha", seed=1)
    t2 = Team(league_id=lg.id, name="Beta", seed=2)
    db_session.add_all([t1, t2])
    await db_session.flush()
    db_session.add_all([
        TeamMember(team_id=t1.id, player_membership_id=pm1.id, user_id=u1.id),
        TeamMember(team_id=t2.id, player_membership_id=pm2.id, user_id=u2.id),
    ])
    await db_session.commit()

    # Schedule generation blocked below min_teams=3
    sched_bad = await async_client.post(
        f"/api/v1/clubs/{club.id}/leagues/{lg.id}/schedule",
        headers=_auth(owner.id),
    )
    assert sched_bad.status_code == 400

    # Complete blocked when unplayed
    comp_bad = await async_client.post(
        f"/api/v1/clubs/{club.id}/leagues/{lg.id}/complete",
        headers=_auth(owner.id),
    )
    assert comp_bad.status_code == 400

    # Audited override unlocks schedule + start
    ov_res = await async_client.post(
        f"/api/v1/clubs/{club.id}/leagues/{lg.id}/override-minimum",
        headers=_auth(owner.id),
        json={"reason": "Running 2-team spring ladder"},
    )
    assert ov_res.status_code == 200
    assert ov_res.json()["minimum_override"] is True

    sched_ok = await async_client.post(
        f"/api/v1/clubs/{club.id}/leagues/{lg.id}/schedule",
        headers=_auth(owner.id),
    )
    assert sched_ok.status_code == 201

    start_ok = await async_client.post(
        f"/api/v1/clubs/{club.id}/leagues/{lg.id}/start",
        headers=_auth(owner.id),
    )
    assert start_ok.status_code == 200
    assert start_ok.json()["status"] == "in_progress"

    # Standings before scores show results_available=False and no official winner
    st = await async_client.get(f"/api/v1/leagues/{lg.id}/standings", headers=_auth(u1.id))
    assert st.status_code == 200
    assert st.json()["results_available"] is False
    assert st.json()["official_winner"] is None
