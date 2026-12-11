"""
Aught2 Pickleball — Authoritative Competition Completion & Result Validation

Single backend source of truth validating:
  1. Format-specific completion rules (Bracket, Pool Play, Round Robin, Scramble, League)
  2. Strict official winner and runner-up derivation from finalized match results ONLY
  3. Zero fallback from registration order, IDs, alphabetical order, or dates
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Any
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.competition_outcomes import ResultStatus
from app.models.competition import Match, MatchStage, MatchStatus, Team
from app.models.league import League, LeagueStatus
from app.models.tournament import Tournament, TournamentFormat, TournamentStatus
from app.services.competition.bracket_engine import BracketEngine
from app.services.competition.pool_play_engine import PoolPlayEngine
from app.services.competition.round_robin_engine import RoundRobinEngine
from app.services.competition.scramble_engine import ScrambleEngine
from app.services.tournament_counting import compute_tournament_counts, resolve_tournament_registration_model


@dataclass(frozen=True)
class ResultValidationOutcome:
    is_valid: bool
    result_status: str
    official_winner: dict[str, Any] | None
    official_runner_up: dict[str, Any] | None
    podium: list[dict[str, Any]]
    champion_team_id: UUID | None = None
    validation_error: str | None = None


def _member_display_name(tm: Any) -> str:
    if getattr(tm, "guest_name", None):
        return str(tm.guest_name).strip()
    snap = getattr(tm, "registration_snapshot", None) or {}
    if isinstance(snap, dict):
        if snap.get("display_name"):
            return str(snap["display_name"]).strip()
        if snap.get("full_name"):
            return str(snap["full_name"]).strip()
    pm = getattr(tm, "player_membership", None)
    user = getattr(pm, "user", None) if pm else getattr(tm, "user", None)
    profile = getattr(user, "player_profile", None) if user else None
    if profile and getattr(profile, "display_name", None):
        return str(profile.display_name).strip()
    if user and getattr(user, "full_name", None):
        return str(user.full_name).strip()
    if user and getattr(user, "email", None):
        return str(user.email).strip()
    return "Player"


def _team_summary(team: Team | None, *, team_size: int) -> dict[str, Any] | None:
    if team is None:
        return None
    members = [_member_display_name(tm) for tm in (getattr(team, "members", None) or [])]
    display_name = members[0] if (team_size == 1 and members) else team.name
    return {
        "team_id": str(team.id),
        "id": str(team.id),
        "name": team.name,
        "display_name": display_name,
        "type": "team" if team_size > 1 else "player",
        "members": members,
    }


def _match_has_valid_scores(m: Match, *, require_winner_team: bool = True) -> bool:
    if m.status != MatchStatus.COMPLETED:
        return False
    if m.score_a is None or m.score_b is None:
        return False
    if m.score_a < 0 or m.score_b < 0 or m.score_a == m.score_b:
        return False
    if require_winner_team and m.winner_team_id is None:
        return False
    return True


async def validate_and_resolve_tournament_results(
    db: AsyncSession,
    tournament: Tournament,
    *,
    teams: list[Team] | None = None,
    all_matches: list[Match] | None = None,
    min_required: int | None = None,
    allow_early_scramble_end: bool = False,
) -> ResultValidationOutcome:
    """
    Strictly validate whether a tournament can be finalized / completed and compute
    its authoritative official winner & runner-up from real match results ONLY.
    """
    from app.repositories.competition_repository import CompetitionRepository
    from app.services.tournament_workflow import get_format_minimum_participants

    comp_repo = CompetitionRepository(db)
    counts = await compute_tournament_counts(db, tournament)
    eff_min = min_required if min_required is not None else get_format_minimum_participants(tournament)

    if counts.participant_count < 2 or (not getattr(tournament, "minimum_override", False) and counts.participant_count < eff_min):
        req_val = max(2, eff_min) if not getattr(tournament, "minimum_override", False) else 2
        return ResultValidationOutcome(
            is_valid=False,
            result_status=ResultStatus.NOT_AVAILABLE.value,
            official_winner=None,
            official_runner_up=None,
            podium=[],
            validation_error=(
                f"Minimum participation not reached ({counts.participant_count}/{req_val}). "
                "Tournament cannot be finalized."
            ),
        )

    if tournament.status in (TournamentStatus.DRAFT, TournamentStatus.CANCELLED, TournamentStatus.NOT_CONDUCTED):
        return ResultValidationOutcome(
            is_valid=False,
            result_status=ResultStatus.NOT_AVAILABLE.value,
            official_winner=None,
            official_runner_up=None,
            podium=[],
            validation_error=f"Cannot finalize tournament in '{tournament.status.value}' status.",
        )

    matches = all_matches if all_matches is not None else await comp_repo.list_matches_by_tournament(tournament.id)
    playable_matches = [m for m in matches if m.status != MatchStatus.CANCELLED]
    completed_matches = [m for m in playable_matches if m.status == MatchStatus.COMPLETED]

    if not playable_matches or not completed_matches:
        return ResultValidationOutcome(
            is_valid=False,
            result_status=ResultStatus.NOT_AVAILABLE.value,
            official_winner=None,
            official_runner_up=None,
            podium=[],
            validation_error="Cannot finalize tournament: zero completed match results recorded.",
        )

    unfinished = [m for m in playable_matches if m.status != MatchStatus.COMPLETED]
    if unfinished:
        return ResultValidationOutcome(
            is_valid=False,
            result_status=ResultStatus.PENDING.value,
            official_winner=None,
            official_runner_up=None,
            podium=[],
            validation_error=f"Cannot finalize tournament: {len(unfinished)} match(es) remain incomplete.",
        )

    teams_list = teams if teams is not None else await comp_repo.list_teams_by_tournament(tournament.id)
    team_map = {t.id: t for t in teams_list}
    _, team_size = resolve_tournament_registration_model(tournament)
    cfg = dict(tournament.format_configuration or {})

    # Exclude BYE-only placeholders when validating actual scored matches
    bracket_meta = (cfg.get("bracket_data") or {}).get("matches") or {}

    def _is_bye_match(m: Match) -> bool:
        meta = bracket_meta.get(str(m.id)) or {}
        if meta.get("is_bye") is True:
            return True
        if tournament.format == TournamentFormat.BRACKET and (m.team_a_id is None or m.team_b_id is None):
            return True
        return False

    non_bye_matches = [m for m in playable_matches if not _is_bye_match(m)]
    if not non_bye_matches:
        return ResultValidationOutcome(
            is_valid=False,
            result_status=ResultStatus.NOT_AVAILABLE.value,
            official_winner=None,
            official_runner_up=None,
            podium=[],
            validation_error="Cannot finalize tournament: no actual played matches with valid scores exist.",
        )

    require_team_winner = tournament.format != TournamentFormat.SCRAMBLE
    invalid_scored = [m for m in non_bye_matches if not _match_has_valid_scores(m, require_winner_team=require_team_winner)]
    if invalid_scored:
        return ResultValidationOutcome(
            is_valid=False,
            result_status=ResultStatus.PENDING.value,
            official_winner=None,
            official_runner_up=None,
            podium=[],
            validation_error="Cannot finalize tournament: one or more completed matches are missing valid non-tied scores.",
        )

    official_winner: dict[str, Any] | None = None
    official_runner_up: dict[str, Any] | None = None
    podium: list[dict[str, Any]] = []
    champ_team_id: UUID | None = None

    if tournament.format == TournamentFormat.ROUND_ROBIN:
        team_dicts = [{"id": t.id, "name": t.name, "seed": t.seed} for t in teams_list]
        match_dicts = [
            {
                "team_a_id": m.team_a_id,
                "team_b_id": m.team_b_id,
                "score_a": m.score_a,
                "score_b": m.score_b,
                "winner_team_id": m.winner_team_id,
                "status": m.status.value,
            }
            for m in non_bye_matches
        ]
        rows = RoundRobinEngine().calculate_standings(team_dicts, match_dicts)
        played_rows = [r for r in rows if r.matches_played > 0]
        if not played_rows:
            return ResultValidationOutcome(
                is_valid=False,
                result_status=ResultStatus.NOT_AVAILABLE.value,
                official_winner=None,
                official_runner_up=None,
                podium=[],
                validation_error="No teams have recorded matches in Round Robin standings.",
            )
        for idx, r in enumerate(played_rows[:3], start=1):
            t_obj = team_map.get(r.team_id)
            summary = _team_summary(t_obj, team_size=team_size) or {
                "team_id": str(r.team_id),
                "name": r.team_name,
                "display_name": r.team_name,
                "type": "team" if team_size > 1 else "player",
            }
            entry = {
                **summary,
                "rank": idx,
                "team_name": summary["display_name"],
                "wins": r.wins,
                "losses": r.losses,
                "points_differential": r.points_differential,
                "finish": "Champion" if idx == 1 else ("Runner-Up" if idx == 2 else "3rd Place"),
            }
            podium.append(entry)
        official_winner = podium[0]
        champ_team_id = UUID(official_winner["team_id"])
        official_runner_up = podium[1] if len(podium) > 1 else None

    elif tournament.format == TournamentFormat.BRACKET:
        winners_matches = [
            m for m in non_bye_matches
            if str((bracket_meta.get(str(m.id)) or {}).get("bracket_section") or "").lower() != "consolation"
        ]
        if not winners_matches:
            winners_matches = list(non_bye_matches)
        max_round = max((m.bracket_round or 1) for m in winners_matches)
        final_candidates = [m for m in winners_matches if (m.bracket_round or 1) == max_round and m.next_match_id is None]
        final_match = final_candidates[-1] if final_candidates else max(winners_matches, key=lambda m: (m.bracket_round or 1, m.match_number or 0))
        if not _match_has_valid_scores(final_match, require_winner_team=True):
            return ResultValidationOutcome(
                is_valid=False,
                result_status=ResultStatus.PENDING.value,
                official_winner=None,
                official_runner_up=None,
                podium=[],
                validation_error="Cannot finalize Bracket tournament: championship final match is not completed with valid scores.",
            )
        champ_team_id = final_match.winner_team_id
        runner_id = (
            final_match.team_b_id if champ_team_id == final_match.team_a_id else final_match.team_a_id
        )
        champ_obj = team_map.get(champ_team_id) if champ_team_id else None
        runner_obj = team_map.get(runner_id) if runner_id and runner_id != champ_team_id else None
        if not champ_obj:
            return ResultValidationOutcome(
                is_valid=False,
                result_status=ResultStatus.PENDING.value,
                official_winner=None,
                official_runner_up=None,
                podium=[],
                validation_error="Championship final winner could not be resolved to an eligible participant.",
            )
        official_winner = {
            **(_team_summary(champ_obj, team_size=team_size) or {}),
            "rank": 1,
            "finish": "Champion",
        }
        podium.append({**official_winner, "team_name": official_winner["display_name"]})
        if runner_obj:
            official_runner_up = {
                **(_team_summary(runner_obj, team_size=team_size) or {}),
                "rank": 2,
                "finish": "Runner-Up",
            }
            podium.append({**official_runner_up, "team_name": official_runner_up["display_name"]})

    elif tournament.format == TournamentFormat.POOL_PLAY:
        pool_matches = [m for m in non_bye_matches if m.stage == MatchStage.POOL or m.pool_id is not None]
        champ_matches = [
            m for m in non_bye_matches
            if m.stage == MatchStage.CHAMPIONSHIP or (m.pool_id is None and (m.bracket_round is not None or m.next_match_id is not None))
        ]
        if not pool_matches:
            return ResultValidationOutcome(
                is_valid=False,
                result_status=ResultStatus.NOT_AVAILABLE.value,
                official_winner=None,
                official_runner_up=None,
                podium=[],
                validation_error="Cannot finalize Pool Play tournament: pool matches have not been played.",
            )
        qualifiers = cfg.get("qualifiers_per_pool")
        requires_championship = qualifiers is None or int(qualifiers) > 0
        if requires_championship and not champ_matches:
            return ResultValidationOutcome(
                is_valid=False,
                result_status=ResultStatus.PENDING.value,
                official_winner=None,
                official_runner_up=None,
                podium=[],
                validation_error="Cannot finalize Pool Play tournament: Championship Bracket has not been generated and completed.",
            )
        if champ_matches:
            max_round = max((m.bracket_round or 1) for m in champ_matches)
            final_candidates = [m for m in champ_matches if (m.bracket_round or 1) == max_round and m.next_match_id is None]
            final_match = final_candidates[-1] if final_candidates else max(champ_matches, key=lambda m: (m.bracket_round or 1, m.match_number or 0))
            if not _match_has_valid_scores(final_match, require_winner_team=True):
                return ResultValidationOutcome(
                    is_valid=False,
                    result_status=ResultStatus.PENDING.value,
                    official_winner=None,
                    official_runner_up=None,
                    podium=[],
                    validation_error="Cannot finalize Pool Play tournament: Championship final match is incomplete.",
                )
            champ_team_id = final_match.winner_team_id
            runner_id = (
                final_match.team_b_id if champ_team_id == final_match.team_a_id else final_match.team_a_id
            )
            champ_obj = team_map.get(champ_team_id) if champ_team_id else None
            runner_obj = team_map.get(runner_id) if runner_id and runner_id != champ_team_id else None
            if not champ_obj:
                return ResultValidationOutcome(
                    is_valid=False,
                    result_status=ResultStatus.PENDING.value,
                    official_winner=None,
                    official_runner_up=None,
                    podium=[],
                    validation_error="Championship final winner could not be resolved.",
                )
            official_winner = {
                **(_team_summary(champ_obj, team_size=team_size) or {}),
                "rank": 1,
                "finish": "Champion",
            }
            podium.append({**official_winner, "team_name": official_winner["display_name"]})
            if runner_obj:
                official_runner_up = {
                    **(_team_summary(runner_obj, team_size=team_size) or {}),
                    "rank": 2,
                    "finish": "Runner-Up",
                }
                podium.append({**official_runner_up, "team_name": official_runner_up["display_name"]})
        else:
            # Explicit 0-qualifier pool play: derive from actual played pool standings
            team_dicts = [{"id": t.id, "name": t.name, "seed": t.seed} for t in teams_list]
            match_dicts = [
                {
                    "team_a_id": m.team_a_id,
                    "team_b_id": m.team_b_id,
                    "score_a": m.score_a,
                    "score_b": m.score_b,
                    "winner_team_id": m.winner_team_id,
                    "status": m.status.value,
                }
                for m in pool_matches
            ]
            rows = PoolPlayEngine().calculate_pool_standings(team_dicts, match_dicts)
            played_rows = [r for r in rows if r.matches_played > 0]
            if not played_rows:
                return ResultValidationOutcome(
                    is_valid=False,
                    result_status=ResultStatus.NOT_AVAILABLE.value,
                    official_winner=None,
                    official_runner_up=None,
                    podium=[],
                    validation_error="No completed pool matches with recorded points.",
                )
            for idx, r in enumerate(played_rows[:3], start=1):
                t_obj = team_map.get(r.team_id)
                summary = _team_summary(t_obj, team_size=team_size) or {"team_id": str(r.team_id), "name": r.team_name, "display_name": r.team_name}
                podium.append({**summary, "rank": idx, "team_name": summary["display_name"], "finish": "Champion" if idx == 1 else ("Runner-Up" if idx == 2 else "3rd Place")})
            official_winner = podium[0]
            champ_team_id = UUID(official_winner["team_id"])
            official_runner_up = podium[1] if len(podium) > 1 else None

    elif tournament.format == TournamentFormat.SCRAMBLE:
        raw_planned = cfg.get("planned_rounds") or cfg.get("rounds")
        try:
            planned_rounds = max(1, int(raw_planned)) if raw_planned is not None else 1
        except (TypeError, ValueError):
            planned_rounds = 1
        current_round = int(cfg.get("current_round") or 1)
        if not allow_early_scramble_end and "rounds_data" in cfg and current_round < planned_rounds:
            return ResultValidationOutcome(
                is_valid=False,
                result_status=ResultStatus.PENDING.value,
                official_winner=None,
                official_runner_up=None,
                podium=[],
                validation_error=f"Scramble rounds incomplete (round {current_round} of {planned_rounds}).",
            )
        from app.repositories.tournament_registration_repository import TournamentRegistrationRepository

        regs = await TournamentRegistrationRepository(db).list_by_tournament(tournament.id)
        players_dict: list[dict[str, Any]] = []
        reg_by_pmid: dict[UUID, Any] = {}
        for r in regs:
            if r.player_membership:
                reg_by_pmid[r.player_membership_id] = r
                u = r.player_membership.user
                prof = getattr(u, "player_profile", None) if u else None
                dname = prof.display_name if prof and prof.display_name else (u.full_name if u and u.full_name else "Player")
                players_dict.append({
                    "id": r.player_membership_id,
                    "player_membership_id": r.player_membership_id,
                    "user_id": r.player_membership.user_id,
                    "display_name": dname,
                    "skill_rating": float(prof.skill_rating) if prof and prof.skill_rating is not None else None,
                })
        match_dicts = [
            {
                "status": m.status.value,
                "score_a": m.score_a,
                "score_b": m.score_b,
                "side_a": [
                    {"id": p.player_membership_id, "player_membership_id": p.player_membership_id}
                    for p in (m.participants or [])
                    if p.side == "side_a"
                ],
                "side_b": [
                    {"id": p.player_membership_id, "player_membership_id": p.player_membership_id}
                    for p in (m.participants or [])
                    if p.side == "side_b"
                ],
            }
            for m in non_bye_matches
        ]
        s_rows = ScrambleEngine().calculate_scramble_standings(players_dict, match_dicts)
        played_rows = [r for r in s_rows if r.matches_played > 0]
        if not played_rows:
            return ResultValidationOutcome(
                is_valid=False,
                result_status=ResultStatus.NOT_AVAILABLE.value,
                official_winner=None,
                official_runner_up=None,
                podium=[],
                validation_error="Cannot finalize Scramble tournament: no players have completed match results.",
            )
        for idx, r in enumerate(played_rows[:3], start=1):
            entry = {
                "rank": idx,
                "player_membership_id": str(r.player_membership_id),
                "user_id": str(r.user_id),
                "name": r.display_name,
                "display_name": r.display_name,
                "team_name": r.display_name,
                "type": "player",
                "wins": r.wins,
                "losses": r.losses,
                "points_differential": r.points_differential,
                "finish": "Champion" if idx == 1 else ("Runner-Up" if idx == 2 else "3rd Place"),
            }
            podium.append(entry)
        official_winner = podium[0]
        official_runner_up = podium[1] if len(podium) > 1 else None

    return ResultValidationOutcome(
        is_valid=True,
        result_status=ResultStatus.FINALIZED.value,
        official_winner=official_winner,
        official_runner_up=official_runner_up,
        podium=podium,
        champion_team_id=champ_team_id,
    )


async def validate_and_resolve_league_results(
    db: AsyncSession,
    league: League,
    *,
    teams: list[Team] | None = None,
    all_matches: list[Match] | None = None,
) -> ResultValidationOutcome:
    """
    Strictly validate League completion and derive official winner & runner-up
    from completed fixtures/playoffs ONLY.
    """
    from app.repositories.league_repository import LeagueRepository

    repo = LeagueRepository(db)
    teams_list = teams if teams is not None else await repo.list_teams_by_league(league.id)
    min_req = max(2, int(getattr(league, "min_teams", None) or 2))

    if len(teams_list) < 2 or (not getattr(league, "minimum_override", False) and len(teams_list) < min_req):
        req_val = min_req if not getattr(league, "minimum_override", False) else 2
        return ResultValidationOutcome(
            is_valid=False,
            result_status=ResultStatus.NOT_AVAILABLE.value,
            official_winner=None,
            official_runner_up=None,
            podium=[],
            validation_error=f"Minimum league teams not reached ({len(teams_list)}/{req_val}).",
        )

    if league.status in (LeagueStatus.DRAFT, LeagueStatus.CANCELLED, LeagueStatus.NOT_CONDUCTED):
        return ResultValidationOutcome(
            is_valid=False,
            result_status=ResultStatus.NOT_AVAILABLE.value,
            official_winner=None,
            official_runner_up=None,
            podium=[],
            validation_error=f"Cannot finalize league in '{league.status.value}' status.",
        )

    matches = all_matches if all_matches is not None else await repo.list_league_matches(league.id)
    playable = [m for m in matches if m.status != MatchStatus.CANCELLED]
    completed = [m for m in playable if m.status == MatchStatus.COMPLETED]
    if not playable or not completed:
        return ResultValidationOutcome(
            is_valid=False,
            result_status=ResultStatus.NOT_AVAILABLE.value,
            official_winner=None,
            official_runner_up=None,
            podium=[],
            validation_error="Cannot finalize league: zero completed match results recorded.",
        )

    unfinished = [m for m in playable if m.status != MatchStatus.COMPLETED]
    if unfinished:
        return ResultValidationOutcome(
            is_valid=False,
            result_status=ResultStatus.PENDING.value,
            official_winner=None,
            official_runner_up=None,
            podium=[],
            validation_error=f"Cannot finalize league: {len(unfinished)} match(es) remain incomplete.",
        )

    team_map = {t.id: t for t in teams_list}
    team_size = int(league.team_size or 1)
    playoff_matches = [m for m in playable if m.stage == MatchStage.PLAYOFFS]
    reg_matches = [m for m in playable if m.stage == MatchStage.REGULAR_SEASON]

    if (league.playoff_team_count or 0) > 0:
        if not playoff_matches:
            return ResultValidationOutcome(
                is_valid=False,
                result_status=ResultStatus.PENDING.value,
                official_winner=None,
                official_runner_up=None,
                podium=[],
                validation_error="Cannot finalize league: playoff bracket has not been generated and completed.",
            )
        non_bye_playoffs = [m for m in playoff_matches if m.team_a_id is not None and m.team_b_id is not None]
        invalid_po = [m for m in non_bye_playoffs if not _match_has_valid_scores(m, require_winner_team=True)]
        if invalid_po or not non_bye_playoffs:
            return ResultValidationOutcome(
                is_valid=False,
                result_status=ResultStatus.PENDING.value,
                official_winner=None,
                official_runner_up=None,
                podium=[],
                validation_error="Cannot finalize league: playoff matches must have valid completed scores.",
            )
        max_r = max((m.bracket_round or 0) for m in non_bye_playoffs)
        finals = [m for m in non_bye_playoffs if (m.bracket_round or 0) == max_r and m.next_match_id is None]
        final_match = finals[-1] if finals else max(non_bye_playoffs, key=lambda m: (m.bracket_round or 0, m.match_number or 0))
        champ_id = final_match.winner_team_id
        runner_id = final_match.team_b_id if champ_id == final_match.team_a_id else final_match.team_a_id
        champ_obj = team_map.get(champ_id) if champ_id else None
        runner_obj = team_map.get(runner_id) if runner_id and runner_id != champ_id else None
        if not champ_obj:
            return ResultValidationOutcome(
                is_valid=False,
                result_status=ResultStatus.PENDING.value,
                official_winner=None,
                official_runner_up=None,
                podium=[],
                validation_error="Playoff champion could not be determined from final match.",
            )
        w_sum = {**(_team_summary(champ_obj, team_size=team_size) or {}), "rank": 1, "finish": "Champion"}
        podium = [{**w_sum, "team_name": w_sum["display_name"]}]
        r_sum = None
        if runner_obj:
            r_sum = {**(_team_summary(runner_obj, team_size=team_size) or {}), "rank": 2, "finish": "Runner-Up"}
            podium.append({**r_sum, "team_name": r_sum["display_name"]})
        return ResultValidationOutcome(
            is_valid=True,
            result_status=ResultStatus.FINALIZED.value,
            official_winner=w_sum,
            official_runner_up=r_sum,
            podium=podium,
            champion_team_id=champ_id,
        )

    # Regular-season-only league
    invalid_reg = [m for m in reg_matches if m.team_a_id and m.team_b_id and not _match_has_valid_scores(m, require_winner_team=False)]
    if not reg_matches or invalid_reg:
        return ResultValidationOutcome(
            is_valid=False,
            result_status=ResultStatus.PENDING.value,
            official_winner=None,
            official_runner_up=None,
            podium=[],
            validation_error="Cannot finalize league: regular season matches are missing valid completed scores.",
        )

    team_dicts = [{"id": t.id, "name": t.name, "seed": t.seed} for t in teams_list]
    match_dicts = [
        {
            "team_a_id": m.team_a_id,
            "team_b_id": m.team_b_id,
            "score_a": m.score_a,
            "score_b": m.score_b,
            "winner_team_id": m.winner_team_id,
            "status": m.status.value,
        }
        for m in reg_matches
    ]
    rows = RoundRobinEngine().calculate_standings(team_dicts, match_dicts)
    played_rows = [r for r in rows if r.matches_played > 0]
    if not played_rows:
        return ResultValidationOutcome(
            is_valid=False,
            result_status=ResultStatus.NOT_AVAILABLE.value,
            official_winner=None,
            official_runner_up=None,
            podium=[],
            validation_error="No teams have recorded regular season matches.",
        )
    podium = []
    for idx, r in enumerate(played_rows[:3], start=1):
        t_obj = team_map.get(r.team_id)
        summary = _team_summary(t_obj, team_size=team_size) or {"team_id": str(r.team_id), "name": r.team_name, "display_name": r.team_name}
        podium.append({**summary, "rank": idx, "team_name": summary["display_name"], "finish": "Champion" if idx == 1 else ("Runner-Up" if idx == 2 else "3rd Place")})
    return ResultValidationOutcome(
        is_valid=True,
        result_status=ResultStatus.FINALIZED.value,
        official_winner=podium[0],
        official_runner_up=podium[1] if len(podium) > 1 else None,
        podium=podium,
        champion_team_id=UUID(podium[0]["team_id"]),
    )


def resolve_authoritative_winners_for_display(
    entity: Tournament | League,
    *,
    result_status: str,
    completed_matches: int,
) -> tuple[dict[str, Any] | None, dict[str, Any] | None]:
    """
    Strictly return `(official_winner, official_runner_up)` ONLY when results are
    genuinely finalized AND at least 1 match result was recorded. Never falls back to
    registrations, seed order, or IDs.
    """
    if result_status != ResultStatus.FINALIZED.value or completed_matches <= 0:
        return (None, None)

    winner = getattr(entity, "winner_summary", None)
    runner_up = getattr(entity, "runner_up_summary", None)

    if winner is None and isinstance(entity, Tournament):
        cfg = entity.format_configuration if isinstance(entity.format_configuration, dict) else {}
        if isinstance(cfg.get("winner"), dict):
            winner = cfg["winner"]
        podium = cfg.get("podium") if isinstance(cfg.get("podium"), list) else []
        if runner_up is None and len(podium) > 1 and isinstance(podium[1], dict):
            runner_up = podium[1]

    if winner is None and isinstance(entity, League):
        champ = getattr(entity, "champion_team", None)
        if champ is not None:
            winner = _team_summary(champ, team_size=int(getattr(entity, "team_size", 2) or 2))

    return (winner, runner_up)
