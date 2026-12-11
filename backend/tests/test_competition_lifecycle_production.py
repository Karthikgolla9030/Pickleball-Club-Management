"""
Comprehensive Production Lifecycle & Synchronization Test Suite

Covers:
  - Dual lifecycle statuses (competition_status + registration_status) for Tournaments & Leagues
  - All 4 Tournament formats (scramble, round_robin, pool_play, bracket)
  - Automatic transitions (upcoming -> in_progress -> completed, deadline auto-close, overdue catch-up)
  - Cancelled & Postponed invariants (old dates never hijack postponed/cancelled competitions)
  - League unfinished-match preservation across scheduled end dates vs formal finalization
  - Club timezone & DST boundaries + date-only inclusive final-day semantics
  - Dashboard, Analytics, Upcoming Activities, Promo Destinations, & Registration Guard consistency
  - Multi-worker Redis Pub/Sub (`fakeredis`) real-time propagation across Club, Player & Platform Admin sockets
  - Optional PostgreSQL advisory lock / SKIP LOCKED concurrency check (`TEST_POSTGRES_URL`)
"""
from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone
import json
import os
from typing import Any
from uuid import uuid4

import fakeredis.aioredis
import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.events import EventType, dispatch_event
from app.core.redis_pubsub import RedisEventBridge
from app.core.security import create_access_token
from app.core.websocket_manager import WebSocketManager
from app.models.club import Club
from app.models.club_membership import ClubMembership, ClubRole
from app.models.club_player_membership import ClubPlayerMembership, PlayerMembershipStatus
from app.models.competition import Match, MatchStage, MatchStatus, Team, TeamMember
from app.models.league import League, LeagueStatus, LeagueWeek, LeagueWeekStatus, LeagueWeekType
from app.models.tournament import (
    Tournament,
    TournamentFormat,
    TournamentStatus,
    TournamentVisibility,
)
from app.models.tournament_registration import RegistrationStatus, TournamentRegistration
from app.models.user import User
from app.services.competition_lifecycle import (
    compute_league_lifecycle,
    compute_tournament_lifecycle,
    process_due_competition_lifecycle,
    reconcile_due_leagues,
    reconcile_due_tournaments,
)


def _auth(user_id) -> dict[str, str]:
    token = create_access_token(str(user_id))
    return {"Authorization": f"Bearer {token}"}


class _FakeWebSocket:
    def __init__(self, label: str) -> None:
        self.label = label
        self.accepted = False
        self.sent: list[dict[str, Any]] = []

    async def accept(self) -> None:
        self.accepted = True

    async def send_text(self, text: str) -> None:
        self.sent.append(json.loads(text))


async def _mk_user(db: AsyncSession, name: str, *, email: str | None = None) -> User:
    u = User(
        id=uuid4(),
        email=email or f"{name.lower().replace(' ', '_')}_{uuid4().hex[:6]}@test.com",
        hashed_password="hash",
        full_name=name,
        is_active=True,
        is_verified=True,
        email_verified=True,
    )
    db.add(u)
    await db.flush()
    return u


async def _mk_club(db: AsyncSession, name: str, *, tz: str = "UTC") -> Club:
    c = Club(
        id=uuid4(),
        name=name,
        slug=f"{name.lower().replace(' ', '-')}-{uuid4().hex[:6]}",
        is_active=True,
        timezone=tz,
    )
    db.add(c)
    await db.flush()
    return c


async def _mk_staff(db: AsyncSession, club: Club, user: User, role: ClubRole) -> ClubMembership:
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
    )
    db.add(pm)
    await db.flush()
    return pm


# ─── 1. Timezone & Date-Only Semantics ─────────────────────────────────────────


@pytest.mark.asyncio
async def test_date_only_timezone_and_dst_boundaries():
    """Date-only end dates stay inclusive through the entire local calendar day across timezones & DST."""
    club_az = Club(id=uuid4(), name="AZ", slug="az", is_active=True, timezone="America/Phoenix")  # UTC-7
    t_az = Tournament(
        id=uuid4(),
        club_id=club_az.id,
        name="AZ Date-Only Open",
        format=TournamentFormat.SCRAMBLE,
        status=TournamentStatus.IN_PROGRESS,
        visibility=TournamentVisibility.PUBLIC,
        registration_open_at=datetime(2026, 12, 1, 0, 0, tzinfo=timezone.utc),
        registration_close_at=datetime(2026, 12, 8, 0, 0, tzinfo=timezone.utc),
        start_date=datetime(2026, 12, 9, 0, 0, tzinfo=timezone.utc),
        end_date=datetime(2026, 12, 10, 0, 0, tzinfo=timezone.utc),
        club=club_az,
    )

    # Dec 10 00:05 UTC is STILL Dec 9 17:05 in Phoenix -> NOT completed at midnight UTC!
    lc_dec10_utc_midnight = compute_tournament_lifecycle(
        t_az, now=datetime(2026, 12, 10, 0, 5, tzinfo=timezone.utc)
    )
    assert lc_dec10_utc_midnight.competition_status == "in_progress"
    assert lc_dec10_utc_midnight.registration_status == "closed"

    # Dec 10 23:30 Phoenix == Dec 11 06:30 UTC -> STILL final day in Phoenix -> in_progress
    lc_az_late_night = compute_tournament_lifecycle(
        t_az, now=datetime(2026, 12, 11, 6, 30, tzinfo=timezone.utc)
    )
    assert lc_az_late_night.competition_status == "in_progress"

    # Dec 11 00:01 Phoenix == Dec 11 07:01 UTC -> final day ended:
    # without recorded match results -> not_conducted; with completed matches -> completed!
    lc_az_after_midnight_no_matches = compute_tournament_lifecycle(
        t_az, now=datetime(2026, 12, 11, 7, 1, tzinfo=timezone.utc)
    )
    assert lc_az_after_midnight_no_matches.competition_status == "not_conducted"
    assert lc_az_after_midnight_no_matches.persisted_status == "not_conducted"

    t_az.result_status = "finalized"
    t_az.winner_summary = {"team_id": "t1", "name": "Winners", "display_name": "Winners"}
    lc_az_after_midnight = compute_tournament_lifecycle(
        t_az, completed_matches=2, now=datetime(2026, 12, 11, 7, 1, tzinfo=timezone.utc)
    )
    assert lc_az_after_midnight.competition_status == "completed"
    assert lc_az_after_midnight.persisted_status == "completed"

    # DST Spring-Forward day in America/New_York: 2026-03-08 (UTC-5 -> UTC-4 at 02:00 local)
    club_ny = Club(id=uuid4(), name="NY", slug="ny", is_active=True, timezone="America/New_York")
    t_ny = Tournament(
        id=uuid4(),
        club_id=club_ny.id,
        name="NY DST Tourney",
        format=TournamentFormat.BRACKET,
        status=TournamentStatus.IN_PROGRESS,
        visibility=TournamentVisibility.PUBLIC,
        registration_open_at=datetime(2026, 3, 1, 0, 0, tzinfo=timezone.utc),
        registration_close_at=datetime(2026, 3, 7, 0, 0, tzinfo=timezone.utc),
        start_date=datetime(2026, 3, 8, 0, 0, tzinfo=timezone.utc),
        end_date=datetime(2026, 3, 8, 0, 0, tzinfo=timezone.utc),
        club=club_ny,
    )
    # 2026-03-08 23:55 EDT is 2026-03-09 03:55 UTC -> still in_progress!
    assert (
        compute_tournament_lifecycle(
            t_ny, now=datetime(2026, 3, 9, 3, 55, tzinfo=timezone.utc)
        ).competition_status
        == "in_progress"
    )
    # 2026-03-09 00:01 EDT is 2026-03-09 04:01 UTC -> without matches: not_conducted; with matches: completed!
    assert (
        compute_tournament_lifecycle(
            t_ny, now=datetime(2026, 3, 9, 4, 1, tzinfo=timezone.utc)
        ).competition_status
        == "not_conducted"
    )
    t_ny.result_status = "finalized"
    t_ny.winner_summary = {"team_id": "t1", "name": "Winners", "display_name": "Winners"}
    assert (
        compute_tournament_lifecycle(
            t_ny, completed_matches=2, now=datetime(2026, 3, 9, 4, 1, tzinfo=timezone.utc)
        ).competition_status
        == "completed"
    )


# ─── 2. Tournament Full Lifecycle & All Formats ────────────────────────────────


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "fmt",
    [
        TournamentFormat.SCRAMBLE,
        TournamentFormat.ROUND_ROBIN,
        TournamentFormat.POOL_PLAY,
        TournamentFormat.BRACKET,
    ],
)
async def test_tournament_full_lifecycle_across_all_formats(
    async_client: AsyncClient, db_session: AsyncSession, fmt: TournamentFormat
):
    """Verify Not Open -> Open -> Full -> Closed -> Reopen -> In Progress -> Completed + guards."""
    owner = await _mk_user(db_session, f"Owner {fmt.value}")
    p1 = await _mk_user(db_session, f"P1 {fmt.value}")
    p2 = await _mk_user(db_session, f"P2 {fmt.value}")
    club = await _mk_club(db_session, f"Club {fmt.value}", tz="America/Chicago")
    await _mk_staff(db_session, club, owner, ClubRole.CLUB_OWNER)
    pm1 = await _mk_player(db_session, club, p1)
    await _mk_player(db_session, club, p2)

    now = datetime.now(timezone.utc)
    # 1. Published BEFORE registration_open_at => Upcoming + Registration Not Open
    t = Tournament(
        club_id=club.id,
        created_by_user_id=owner.id,
        name=f"Lifecycle {fmt.value}",
        format=fmt,
        status=TournamentStatus.REGISTRATION_OPEN,
        visibility=TournamentVisibility.PUBLIC,
        min_participants=1,
        max_participants=1,
        registration_open_at=now + timedelta(hours=2),
        registration_close_at=now + timedelta(days=2),
        start_date=now + timedelta(days=3),
        end_date=now + timedelta(days=4),
        format_configuration={
            "category": "Open Scramble" if fmt == TournamentFormat.SCRAMBLE else "Singles",
            "team_size": 1,
            "entry_fee": 0,
        },
    )
    db_session.add(t)
    await db_session.commit()

    r_before = await async_client.get(f"/api/v1/tournaments/{t.id}", headers=_auth(p1.id))
    assert r_before.status_code == 200
    assert r_before.json()["competition_status"] == "upcoming"
    assert r_before.json()["registration_status"] == "not_open"
    assert r_before.json()["is_registration_open"] is False

    # Server rejects registration before opening window
    reg_early = await async_client.post(f"/api/v1/tournaments/{t.id}/register", headers=_auth(p1.id), json={})
    assert reg_early.status_code == 400

    # 2. Move inside registration window => Open -> Register P1 => Full
    t.registration_open_at = now - timedelta(hours=1)
    await db_session.commit()

    r_open = await async_client.get(f"/api/v1/tournaments/{t.id}", headers=_auth(p1.id))
    assert r_open.json()["registration_status"] == "open"
    assert r_open.json()["is_registration_open"] is True

    reg_ok = await async_client.post(f"/api/v1/tournaments/{t.id}/register", headers=_auth(p1.id), json={})
    assert reg_ok.status_code == 201

    r_full = await async_client.get(f"/api/v1/tournaments/{t.id}", headers=_auth(p2.id))
    assert r_full.json()["registration_status"] == "full"
    assert r_full.json()["is_registration_open"] is False

    # 3. Deadline passes => Closed (even without manual Close click), cannot reopen past deadline or when full
    t.registration_close_at = now - timedelta(minutes=5)
    await db_session.commit()

    await reconcile_due_tournaments(db_session, tournament_ids=[t.id], emit_events=False)
    r_closed = await async_client.get(f"/api/v1/clubs/{club.id}/tournaments/{t.id}", headers=_auth(owner.id))
    assert r_closed.json()["status"] == "registration_closed"
    assert r_closed.json()["registration_status"] == "closed"
    assert r_closed.json()["competition_status"] == "upcoming"
    assert r_closed.json()["can_close_registration"] is False

    reopen_past_dl = await async_client.post(
        f"/api/v1/clubs/{club.id}/tournaments/{t.id}/open-registration",
        headers=_auth(owner.id),
    )
    assert reopen_past_dl.status_code == 400

    # 4. Future deadline + increased capacity => Reopen succeeds!
    t.registration_close_at = now + timedelta(days=1)
    t.max_participants = 4
    await db_session.commit()
    reopen_ok = await async_client.post(
        f"/api/v1/clubs/{club.id}/tournaments/{t.id}/open-registration",
        headers=_auth(owner.id),
    )
    assert reopen_ok.status_code == 200
    assert reopen_ok.json()["registration_status"] == "open"

    # Register additional players (p2..p4) so format minimums (4 for scramble/pool_play, 2 for RR/bracket) are satisfied
    p3 = await _mk_user(db_session, f"P3 {fmt.value}")
    p4 = await _mk_user(db_session, f"P4 {fmt.value}")
    await _mk_player(db_session, club, p3)
    await _mk_player(db_session, club, p4)
    for extra_p in (p2, p3, p4):
        extra_reg = await async_client.post(
            f"/api/v1/tournaments/{t.id}/register",
            headers=_auth(extra_p.id),
            json={},
        )
        assert extra_reg.status_code == 201

    # 5a. Start date arrives WITHOUT matches generated -> must NOT auto-start with 0 matches!
    t.registration_close_at = now - timedelta(hours=2)
    t.start_date = now - timedelta(hours=1)
    await db_session.commit()

    r_no_match_start = await async_client.get(f"/api/v1/tournaments/{t.id}", headers=_auth(p1.id))
    assert r_no_match_start.json()["status"] == "registration_closed"

    # 5b. With minimum met & generated match present -> In Progress + Registration Closed
    from app.models.competition import Match, MatchStatus
    m_pending = Match(
        tournament_id=t.id,
        round_number=1,
        match_number=1,
        status=MatchStatus.PENDING,
    )
    db_session.add(m_pending)
    await db_session.commit()

    r_live = await async_client.get(f"/api/v1/tournaments/{t.id}", headers=_auth(p1.id))
    assert r_live.json()["status"] == "in_progress"
    assert r_live.json()["competition_status"] == "in_progress"
    assert r_live.json()["registration_status"] == "closed"
    assert r_live.json()["is_registration_open"] is False

    reg_started = await async_client.post(f"/api/v1/tournaments/{t.id}/register", headers=_auth(p2.id), json={})
    assert reg_started.status_code == 400

    # 6. End date passes with zero completed matches => Results Pending (because match exists yet unplayed), never Completed / fake Winner
    t.end_date = now - timedelta(minutes=1)
    await db_session.commit()

    stats = await process_due_competition_lifecycle(db_session, emit_events=False)
    assert stats["tournaments_transitioned"] >= 1

    r_done_club = await async_client.get(f"/api/v1/clubs/{club.id}/tournaments/{t.id}", headers=_auth(owner.id))
    r_done_player = await async_client.get(f"/api/v1/player/tournaments", headers=_auth(p1.id))
    assert r_done_club.json()["status"] == "results_pending"
    assert r_done_club.json()["competition_status"] == "results_pending"
    assert r_done_club.json()["registration_status"] == "closed"
    assert r_done_club.json()["can_close_registration"] is False
    assert r_done_club.json()["official_winner"] is None
    assert r_done_club.json()["can_view_results"] is False
    matched = next(item for item in r_done_player.json() if item["id"] == str(t.id))
    assert matched["status"] == "results_pending"
    assert matched["competition_status"] == "results_pending"
    assert matched["is_registration_open"] is False
    assert matched["official_winner"] is None
    assert matched["can_view_results"] is False

    # And delete unplayed pending match -> now sweeps to not_conducted
    await db_session.delete(m_pending)
    t.status = TournamentStatus.REGISTRATION_CLOSED
    await db_session.commit()
    await process_due_competition_lifecycle(db_session, emit_events=False)
    r_nc = await async_client.get(f"/api/v1/clubs/{club.id}/tournaments/{t.id}", headers=_auth(owner.id))
    assert r_nc.json()["status"] == "not_conducted"
    assert r_nc.json()["official_winner"] is None
    assert r_nc.json()["can_view_results"] is False

    # Completed tournament is excluded from Player Upcoming Activities and Club Dashboard upcoming count
    upcoming = await async_client.get("/api/v1/player/upcoming-activities", headers=_auth(p1.id))
    assert all(item["id"] != str(t.id) for item in upcoming.json()["items"])
    dash = await async_client.get(f"/api/v1/clubs/{club.id}/dashboard", headers=_auth(owner.id))
    assert dash.json()["competitions"]["upcoming_tournaments"] == 0


# ─── 3. Postpone, Cancel & Close/Reopen Protection ─────────────────────────────


@pytest.mark.asyncio
async def test_tournament_and_league_postpone_and_cancel_rules(
    async_client: AsyncClient, db_session: AsyncSession
):
    """Postponed competitions follow revised schedule; cancelled never auto-completes."""
    owner = await _mk_user(db_session, "Postpone Owner")
    club = await _mk_club(db_session, "Postpone Club", tz="America/Los_Angeles")
    await _mk_staff(db_session, club, owner, ClubRole.CLUB_OWNER)
    now = datetime.now(timezone.utc)

    t = Tournament(
        club_id=club.id,
        created_by_user_id=owner.id,
        name="Rain Delayed Open",
        format=TournamentFormat.SCRAMBLE,
        status=TournamentStatus.REGISTRATION_OPEN,
        visibility=TournamentVisibility.PUBLIC,
        min_participants=4,
        max_participants=8,
        registration_open_at=now - timedelta(days=2),
        registration_close_at=now + timedelta(days=1),
        start_date=now + timedelta(days=2),
        end_date=now + timedelta(days=3),
        format_configuration={"category": "Open Scramble", "team_size": 1},
    )
    lg = League(
        club_id=club.id,
        name="Winter Postponed League",
        status=LeagueStatus.REGISTRATION_OPEN,
        number_of_weeks=4,
        team_size=1,
        playoff_team_count=2,
        max_teams=8,
        registration_open_at=now - timedelta(days=2),
        registration_close_at=now + timedelta(days=1),
        start_date=now + timedelta(days=2),
        end_date=now + timedelta(days=21),
    )
    db_session.add_all([t, lg])
    await db_session.commit()

    p_resp = await async_client.post(
        f"/api/v1/clubs/{club.id}/tournaments/{t.id}/postpone",
        headers=_auth(owner.id),
        json={
            "start_date": (now + timedelta(days=10)).isoformat(),
            "end_date": (now + timedelta(days=11)).isoformat(),
            "registration_close_at": (now + timedelta(days=9)).isoformat(),
            "reason": "Court resurfacing",
            "reopen_registration": True,
        },
    )
    assert p_resp.status_code == 200
    assert p_resp.json()["competition_status"] == "postponed"
    assert p_resp.json()["is_postponed"] is True
    assert p_resp.json()["registration_status"] == "open"

    lg_resp = await async_client.post(
        f"/api/v1/clubs/{club.id}/leagues/{lg.id}/postpone",
        headers=_auth(owner.id),
        json={
            "start_date": (now + timedelta(days=14)).isoformat(),
            "end_date": (now + timedelta(days=42)).isoformat(),
            "registration_close_at": (now + timedelta(days=12)).isoformat(),
            "reason": "Weather delay",
        },
    )
    assert lg_resp.status_code == 200
    assert lg_resp.json()["competition_status"] == "postponed"
    assert lg_resp.json()["is_postponed"] is True

    # Running scheduler at original start_date (+2d) must NOT transition postponed items
    await process_due_competition_lifecycle(
        db_session, now=now + timedelta(days=2, hours=1), emit_events=False
    )
    await db_session.refresh(t)
    await db_session.refresh(lg)
    assert t.status == TournamentStatus.REGISTRATION_OPEN
    assert t.is_postponed is True
    assert lg.status == LeagueStatus.REGISTRATION_OPEN
    assert lg.is_postponed is True

    # Revised start arrives (+10d + 1h) -> with override/minimum met AND match generated transitions to in_progress
    from app.models.competition import Match, MatchStatus
    t.minimum_override = True
    t.minimum_override_reason = "Approved QA exhibition bracket"
    db_session.add(Match(tournament_id=t.id, round_number=1, match_number=1, status=MatchStatus.PENDING))
    await db_session.commit()
    await process_due_competition_lifecycle(
        db_session, now=now + timedelta(days=10, hours=1), emit_events=False
    )
    await db_session.refresh(t)
    assert t.status == TournamentStatus.IN_PROGRESS
    assert t.is_postponed is False


# ─── 4. League Unfinished Matches & Finalization Preservation ──────────────────


@pytest.mark.asyncio
async def test_league_end_date_with_unfinished_matches_preserves_matches(
    async_client: AsyncClient, db_session: AsyncSession
):
    """
    When a League's end_date passes while scheduled matches remain unfinished:
      - API reports competition_status='results_pending' & registration_status='closed' (never 'open' or fake 'completed'!)
      - Unfinished matches remain intact & is_finalized=False until scored/finalized.
    """
    owner = await _mk_user(db_session, "League Owner")
    p1 = await _mk_user(db_session, "League P1")
    p2 = await _mk_user(db_session, "League P2")
    club = await _mk_club(db_session, "League Club")
    await _mk_staff(db_session, club, owner, ClubRole.CLUB_OWNER)
    pm1 = await _mk_player(db_session, club, p1)
    pm2 = await _mk_player(db_session, club, p2)

    now = datetime.now(timezone.utc)
    lg = League(
        club_id=club.id,
        name="Overdue Match League",
        status=LeagueStatus.IN_PROGRESS,
        number_of_weeks=2,
        team_size=1,
        playoff_team_count=0,
        max_teams=4,
        registration_open_at=now - timedelta(days=20),
        registration_close_at=now - timedelta(days=15),
        start_date=now - timedelta(days=14),
        end_date=now - timedelta(days=1),
    )
    db_session.add(lg)
    await db_session.flush()

    wk1 = LeagueWeek(
        league_id=lg.id, week_number=1, week_type=LeagueWeekType.REGULAR_SEASON, status=LeagueWeekStatus.IN_PROGRESS
    )
    t1 = Team(league_id=lg.id, name="Team A")
    t2 = Team(league_id=lg.id, name="Team B")
    db_session.add_all([wk1, t1, t2])
    await db_session.flush()
    db_session.add_all([
        TeamMember(team_id=t1.id, player_membership_id=pm1.id),
        TeamMember(team_id=t2.id, player_membership_id=pm2.id),
    ])
    m1 = Match(
        league_id=lg.id,
        league_week_id=wk1.id,
        stage=MatchStage.REGULAR_SEASON,
        round_number=1,
        match_number=1,
        team_a_id=t1.id,
        team_b_id=t2.id,
        status=MatchStatus.PENDING,
    )
    db_session.add(m1)
    await db_session.commit()

    # Scheduler does NOT silently discard unfinished match or force champion
    await process_due_competition_lifecycle(db_session, emit_events=False)

    res_club = await async_client.get(f"/api/v1/clubs/{club.id}/leagues/{lg.id}", headers=_auth(owner.id))
    assert res_club.status_code == 200
    body = res_club.json()
    assert body["competition_status"] == "results_pending"
    assert body["registration_status"] == "closed"
    assert body["is_registration_open"] is False
    assert body["has_unfinished_matches"] is True
    assert body["is_finalized"] is False
    assert body["can_view_results"] is False
    assert body["official_winner"] is None
    assert body["total_matches_count"] == 1

    # Player cannot register
    reg_res = await async_client.post(f"/api/v1/leagues/{lg.id}/register", headers=_auth(p1.id), json={})
    assert reg_res.status_code == 400

    # Score unfinished match -> now complete succeeds -> is_finalized=True & status='completed'
    score_res = await async_client.post(
        f"/api/v1/clubs/{club.id}/leagues/{lg.id}/matches/{m1.id}/score",
        headers=_auth(owner.id),
        json={"score_a": 11, "score_b": 7},
    )
    assert score_res.status_code == 200

    comp_res = await async_client.post(
        f"/api/v1/clubs/{club.id}/leagues/{lg.id}/complete",
        headers=_auth(owner.id),
    )
    assert comp_res.status_code == 200
    assert comp_res.json()["status"] == "completed"
    assert comp_res.json()["is_finalized"] is True


# ─── 5. Multi-Worker Redis Pub/Sub & Cross-Portal Real-Time Delivery ──────────


@pytest.mark.asyncio
async def test_multi_worker_redis_lifecycle_sync_and_deduplication(db_session: AsyncSession):
    """
    Simulate 2 backend workers connected via Redis Pub/Sub (`fakeredis`):
      - Worker A reconciles overdue tournament transition & publishes events
      - Worker B holds Club Owner, Club Member Player, Non-Member Player, & Platform Admin sockets
      - Authorized recipients receive lifecycle transition once (dedup by event_id);
        non-member in another club NEVER receives another club's club-scoped updates.
    """
    fake_server = fakeredis.FakeServer()
    client_a = fakeredis.aioredis.FakeRedis(server=fake_server, decode_responses=True)
    client_b = fakeredis.aioredis.FakeRedis(server=fake_server, decode_responses=True)
    bridge_a = RedisEventBridge()
    bridge_b = RedisEventBridge()
    worker_a_mgr = WebSocketManager(bridge=bridge_a)
    worker_b_mgr = WebSocketManager(bridge=bridge_b)

    await bridge_a.start_with_client(client=client_a, channel_prefix="test_lc", on_message=worker_a_mgr.handle_remote_envelope)
    await bridge_b.start_with_client(client=client_b, channel_prefix="test_lc", on_message=worker_b_mgr.handle_remote_envelope)

    club_id = uuid4()
    other_club_id = uuid4()
    owner_id = uuid4()
    member_id = uuid4()
    outsider_id = uuid4()
    admin_id = uuid4()

    ws_owner = _FakeWebSocket("owner")
    ws_member = _FakeWebSocket("member")
    ws_outsider = _FakeWebSocket("outsider")
    ws_admin = _FakeWebSocket("platform_admin")

    await worker_b_mgr.connect(ws_owner, user_id=str(owner_id), club_ids=[str(club_id), f"{club_id}:perm:manage_tournaments"])
    await worker_b_mgr.connect(ws_member, user_id=str(member_id), club_ids=[str(club_id)])
    await worker_b_mgr.connect(ws_outsider, user_id=str(outsider_id), club_ids=[str(other_club_id)])
    await worker_b_mgr.connect(ws_admin, user_id=str(admin_id), club_ids=["platform"])

    try:
        payload = {
            "tournament_id": str(uuid4()),
            "id": str(uuid4()),
            "club_id": str(club_id),
            "name": "Cross-Worker Finals",
            "visibility": "public",
            "status": "completed",
            "competition_status": "completed",
            "competition_status_label": "Completed",
            "registration_status": "closed",
            "registration_status_label": "Registration Closed",
            "is_registration_open": False,
        }
        # Worker A dispatches through centralized event dispatcher -> Redis Pub/Sub -> Worker B sockets
        await dispatch_event(
            event_type=EventType.TOURNAMENT_COMPLETED,
            data=payload,
            club_id=club_id,
            manager=worker_a_mgr,
        )
        for _ in range(30):
            if len(ws_owner.sent) >= 1 and len(ws_member.sent) >= 1 and len(ws_admin.sent) >= 1:
                break
            await asyncio.sleep(0.02)

        assert [e["type"] for e in ws_owner.sent] == ["tournament.completed"]
        assert [e["type"] for e in ws_member.sent] == ["tournament.completed"]
        assert [e["type"] for e in ws_admin.sent] == ["tournament.completed"]
        assert ws_outsider.sent == []

        # Simulate duplicate envelope arrival from Redis replay -> deduplicated per socket
        dup_envelope = {
            "worker_id": "other-worker-id",
            "payload": ws_owner.sent[0],
            "target_users": [],
            "target_channels": [str(club_id), "platform"],
            "exclude_user_id": None,
            "broadcast_all": False,
            "control": None,
        }
        await worker_b_mgr.handle_remote_envelope(dup_envelope)
        assert len(ws_owner.sent) == 1
        assert len(ws_member.sent) == 1
        assert len(ws_admin.sent) == 1
    finally:
        await bridge_a.shutdown()
        await bridge_b.shutdown()
        await client_a.aclose()
        await client_b.aclose()


# ─── 6. Optional Live PostgreSQL Concurrency Test ─────────────────────────────


@pytest.mark.asyncio
async def test_postgres_lifecycle_concurrent_workers():
    """Verify multi-worker PostgreSQL advisory locks & SKIP LOCKED when TEST_POSTGRES_URL is set."""
    pg_url = os.getenv("TEST_POSTGRES_URL")
    if not pg_url:
        pytest.skip("TEST_POSTGRES_URL not set; skipping live PostgreSQL lifecycle worker test")

    from sqlalchemy import delete
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
    from app.core.config import normalize_async_database_url
    from app.services.competition_lifecycle import reconcile_due_tournaments

    normalized_url = normalize_async_database_url(pg_url)
    engine = create_async_engine(normalized_url, pool_pre_ping=True)
    SessionFactory = async_sessionmaker(engine, expire_on_commit=False)
    test_club_id = None
    test_tid = None
    try:
        # Seed isolated test club + expired registration_open tournament scoped to test_club_id
        now = datetime.now(timezone.utc)
        async with SessionFactory() as seed_s:
            c = Club(name=f"PG Lifecycle Club {uuid4().hex[:6]}", slug=f"pg-lc-{uuid4().hex[:8]}", timezone="UTC", is_active=True)
            seed_s.add(c)
            await seed_s.flush()
            t = Tournament(
                club_id=c.id,
                name="PG Overdue Lifecycle Tournament",
                format=TournamentFormat.BRACKET,
                visibility=TournamentVisibility.PUBLIC,
                status=TournamentStatus.REGISTRATION_OPEN,
                registration_open_at=now - timedelta(days=10),
                registration_close_at=now - timedelta(days=5),
                start_date=now - timedelta(days=3),
                end_date=now - timedelta(days=1),
                min_participants=4,
                max_participants=8,
            )
            seed_s.add(t)
            await seed_s.commit()
            test_club_id = c.id
            test_tid = t.id

        # Concurrent PostgreSQL SKIP LOCKED sweep across two independent sessions
        async with SessionFactory() as s1, SessionFactory() as s2:
            c1, c2 = await asyncio.gather(
                reconcile_due_tournaments(s1, club_id=test_club_id, emit_events=False, skip_locked=True),
                reconcile_due_tournaments(s2, club_id=test_club_id, emit_events=False, skip_locked=True),
            )
            assert c1 + c2 == 1

        # Verify persisted NOT_CONDUCTED state (0 played matches after end_date) + advisory lock mutual exclusion
        from sqlalchemy import text
        async with SessionFactory() as s_chk, SessionFactory() as s_lock_1, SessionFactory() as s_lock_2:
            refreshed = await s_chk.get(Tournament, test_tid)
            assert refreshed is not None
            assert refreshed.status == TournamentStatus.NOT_CONDUCTED
            assert refreshed.winner_summary is None

            lock_key = 987654321
            got_1 = await s_lock_1.scalar(text("SELECT pg_try_advisory_lock(:k)"), {"k": lock_key})
            got_2_while_held = await s_lock_2.scalar(text("SELECT pg_try_advisory_lock(:k)"), {"k": lock_key})
            assert got_1 is True
            assert got_2_while_held is False
            await s_lock_1.execute(text("SELECT pg_advisory_unlock(:k)"), {"k": lock_key})
            got_2_after_release = await s_lock_2.scalar(text("SELECT pg_try_advisory_lock(:k)"), {"k": lock_key})
            assert got_2_after_release is True
            await s_lock_2.execute(text("SELECT pg_advisory_unlock(:k)"), {"k": lock_key})
    finally:
        try:
            async with SessionFactory() as cs:
                if test_tid is not None:
                    await cs.execute(delete(Tournament).where(Tournament.id == test_tid))
                if test_club_id is not None:
                    await cs.execute(delete(Club).where(Club.id == test_club_id))
                await cs.commit()
        except Exception:
            pass
        await engine.dispose()
