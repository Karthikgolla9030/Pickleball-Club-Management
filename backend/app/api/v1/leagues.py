"""
Aught2 Pickleball — League API Endpoints (Phase 9)

Club-scoped staff routes:
  POST   /api/v1/clubs/{club_id}/leagues
  GET    /api/v1/clubs/{club_id}/leagues
  GET    /api/v1/clubs/{club_id}/leagues/{league_id}
  PATCH  /api/v1/clubs/{club_id}/leagues/{league_id}
  POST   /api/v1/clubs/{club_id}/leagues/{league_id}/open-registration
  POST   /api/v1/clubs/{club_id}/leagues/{league_id}/close-registration
  POST   /api/v1/clubs/{club_id}/leagues/{league_id}/cancel
  POST   /api/v1/clubs/{club_id}/leagues/{league_id}/teams
  GET    /api/v1/clubs/{club_id}/leagues/{league_id}/teams
  GET    /api/v1/clubs/{club_id}/leagues/{league_id}/teams/{team_id}
  PATCH  /api/v1/clubs/{club_id}/leagues/{league_id}/teams/{team_id}
  DELETE /api/v1/clubs/{club_id}/leagues/{league_id}/teams/{team_id}
  POST   /api/v1/clubs/{club_id}/leagues/{league_id}/generate-schedule
  GET    /api/v1/clubs/{club_id}/leagues/{league_id}/weeks
  GET    /api/v1/clubs/{club_id}/leagues/{league_id}/weeks/{week_number}
  GET    /api/v1/clubs/{club_id}/leagues/{league_id}/matches
  POST   /api/v1/clubs/{club_id}/leagues/{league_id}/matches/{match_id}/score
  PATCH  /api/v1/clubs/{club_id}/leagues/{league_id}/matches/{match_id}/score
  GET    /api/v1/clubs/{club_id}/leagues/{league_id}/standings
  GET    /api/v1/clubs/{club_id}/leagues/{league_id}/snapshots
  POST   /api/v1/clubs/{club_id}/leagues/{league_id}/generate-playoffs
  GET    /api/v1/clubs/{club_id}/leagues/{league_id}/playoffs

Player public & read-only routes:
  GET    /api/v1/leagues
  GET    /api/v1/leagues/{league_id}
  GET    /api/v1/leagues/{league_id}/teams
  GET    /api/v1/leagues/{league_id}/my-team
  GET    /api/v1/leagues/{league_id}/weeks
  GET    /api/v1/leagues/{league_id}/weeks/{week_number}
  GET    /api/v1/leagues/{league_id}/matches
  GET    /api/v1/leagues/{league_id}/standings
  GET    /api/v1/leagues/{league_id}/snapshots
  GET    /api/v1/leagues/{league_id}/playoffs
"""
from __future__ import annotations

import uuid
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user, get_optional_current_user, require_permission
from app.core.database import get_db
from app.models.club_membership import ClubMembership
from app.models.competition import MatchStage
from app.models.league import LeagueStatus
from app.models.user import User
from app.permissions import Permission
from app.repositories.club_player_membership_repository import ClubPlayerMembershipRepository
from app.schemas.league import (
    LeagueCreateRequest,
    LeagueMatchResponse,
    LeaguePostponeRequest,
    LeagueRegistrationStatusResponse,
    LeagueResponse,
    LeagueScheduleGenerateRequest,
    LeagueSnapshotResponse,
    LeagueStandingsResponse,
    LeagueStatusUpdateRequest,
    LeagueTeamCreateRequest,
    LeagueTeamResponse,
    LeagueTeamUpdateRequest,
    LeagueUpdateRequest,
    LeagueWeekResponse,
    LeagueWeekUpdateRequest,
    LeagueEligiblePartnerResponse,
    PlayerLeagueRegisterRequest,
    PlayoffSummaryResponse,
)
from app.schemas.tournament import MinimumOverrideRequest, TournamentCancelRequest
from app.services.league_service import LeagueService


class ScorePayload(BaseModel):
    score_a: int = Field(..., ge=0)
    score_b: int = Field(..., ge=0)


club_league_router = APIRouter(prefix="/clubs/{club_id}/leagues", tags=["club-leagues"])
player_league_router = APIRouter(prefix="/leagues", tags=["player-leagues"])


# ─── Club Staff League Operations ─────────────────────────────────────────────

@club_league_router.post(
    "",
    response_model=LeagueResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create a new league (draft)",
)
async def create_league(
    club_id: uuid.UUID,
    payload: LeagueCreateRequest,
    db: AsyncSession = Depends(get_db),
    _: ClubMembership = Depends(require_permission(Permission.MANAGE_LEAGUES)),
) -> LeagueResponse:
    return await LeagueService(db).create_league(club_id, payload)


@club_league_router.get(
    "",
    response_model=list[LeagueResponse],
    summary="List club leagues",
)
async def list_club_leagues(
    club_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    _: ClubMembership = Depends(require_permission(Permission.MANAGE_LEAGUES)),
) -> list[LeagueResponse]:
    return await LeagueService(db).list_club_leagues(club_id)


@club_league_router.get(
    "/{league_id}",
    response_model=LeagueResponse,
    summary="Get league details",
)
async def get_league(
    club_id: uuid.UUID,
    league_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    _: ClubMembership = Depends(require_permission(Permission.MANAGE_LEAGUES)),
) -> LeagueResponse:
    return await LeagueService(db).get_league(club_id, league_id)


@club_league_router.patch(
    "/{league_id}",
    response_model=LeagueResponse,
    summary="Update league settings",
)
async def update_league(
    club_id: uuid.UUID,
    league_id: uuid.UUID,
    payload: LeagueUpdateRequest,
    db: AsyncSession = Depends(get_db),
    _: ClubMembership = Depends(require_permission(Permission.MANAGE_LEAGUES)),
) -> LeagueResponse:
    return await LeagueService(db).update_league(club_id, league_id, payload)


@club_league_router.post(
    "/{league_id}/open-registration",
    response_model=LeagueResponse,
    summary="Open registration",
)
async def open_registration(
    club_id: uuid.UUID,
    league_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    _: ClubMembership = Depends(require_permission(Permission.MANAGE_LEAGUES)),
) -> LeagueResponse:
    return await LeagueService(db).open_registration(club_id, league_id)


@club_league_router.post(
    "/{league_id}/close-registration",
    response_model=LeagueResponse,
    summary="Close registration",
)
async def close_registration(
    club_id: uuid.UUID,
    league_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    _: ClubMembership = Depends(require_permission(Permission.MANAGE_LEAGUES)),
) -> LeagueResponse:
    return await LeagueService(db).close_registration(club_id, league_id)


@club_league_router.post(
    "/{league_id}/cancel",
    response_model=LeagueResponse,
    summary="Cancel league",
)
async def cancel_league(
    club_id: uuid.UUID,
    league_id: uuid.UUID,
    payload: TournamentCancelRequest | None = None,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
    _: ClubMembership = Depends(require_permission(Permission.MANAGE_LEAGUES)),
) -> LeagueResponse:
    return await LeagueService(db).cancel_league(
        club_id,
        league_id,
        reason=payload.reason if payload else None,
        actor=current_user,
    )


@club_league_router.post(
    "/{league_id}/status",
    response_model=LeagueResponse,
    summary="Update league status",
)
async def update_league_status(
    club_id: uuid.UUID,
    league_id: uuid.UUID,
    payload: LeagueStatusUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
    _: ClubMembership = Depends(require_permission(Permission.MANAGE_LEAGUES)),
) -> LeagueResponse:
    from app.models.league import LeagueStatus
    service = LeagueService(db)
    if payload.status == LeagueStatus.REGISTRATION_OPEN:
        return await service.open_registration(club_id, league_id)
    elif payload.status == LeagueStatus.REGISTRATION_CLOSED:
        return await service.close_registration(club_id, league_id)
    elif payload.status == LeagueStatus.IN_PROGRESS:
        return await service.start_league(club_id, league_id)
    elif payload.status == LeagueStatus.COMPLETED:
        return await service.complete_league(club_id, league_id, actor=current_user)
    elif payload.status == LeagueStatus.CANCELLED:
        return await service.cancel_league(club_id, league_id, actor=current_user)
    else:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Direct status override to '{payload.status.value}' is not permitted; use dedicated lifecycle actions.",
        )


@club_league_router.post(
    "/{league_id}/postpone",
    response_model=LeagueResponse,
    summary="Postpone league schedule",
)
async def postpone_league(
    club_id: uuid.UUID,
    league_id: uuid.UUID,
    payload: LeaguePostponeRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
    _: ClubMembership = Depends(require_permission(Permission.MANAGE_LEAGUES)),
) -> LeagueResponse:
    return await LeagueService(db).postpone_league(club_id, league_id, payload, actor=current_user)


@club_league_router.post(
    "/{league_id}/override-minimum",
    response_model=LeagueResponse,
    summary="Override minimum teams requirement",
)
async def override_league_minimum(
    club_id: uuid.UUID,
    league_id: uuid.UUID,
    payload: MinimumOverrideRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
    _: ClubMembership = Depends(require_permission(Permission.MANAGE_LEAGUES)),
) -> LeagueResponse:
    return await LeagueService(db).override_minimum_participation(
        club_id, league_id, payload, actor=current_user
    )


@club_league_router.post(
    "/{league_id}/start",
    response_model=LeagueResponse,
    summary="Start league play",
)
async def start_league(
    club_id: uuid.UUID,
    league_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    _: ClubMembership = Depends(require_permission(Permission.MANAGE_LEAGUES)),
) -> LeagueResponse:
    return await LeagueService(db).start_league(club_id, league_id)


@club_league_router.post(
    "/{league_id}/complete",
    response_model=LeagueResponse,
    summary="Complete league competition",
)
async def complete_league(
    club_id: uuid.UUID,
    league_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
    _: ClubMembership = Depends(require_permission(Permission.MANAGE_LEAGUES)),
) -> LeagueResponse:
    return await LeagueService(db).complete_league(club_id, league_id, actor=current_user)


@club_league_router.post(
    "/{league_id}/finalize",
    response_model=LeagueResponse,
    summary="Finalize league results",
)
async def finalize_league(
    club_id: uuid.UUID,
    league_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
    _: ClubMembership = Depends(require_permission(Permission.MANAGE_LEAGUES)),
) -> LeagueResponse:
    return await LeagueService(db).complete_league(club_id, league_id, actor=current_user)


# ─── Club Staff Team Operations ───────────────────────────────────────────────

@club_league_router.post(
    "/{league_id}/teams",
    response_model=LeagueTeamResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create a league team",
)
async def create_league_team(
    club_id: uuid.UUID,
    league_id: uuid.UUID,
    payload: LeagueTeamCreateRequest,
    db: AsyncSession = Depends(get_db),
    _: ClubMembership = Depends(require_permission(Permission.MANAGE_TEAMS)),
) -> LeagueTeamResponse:
    return await LeagueService(db).create_team(club_id, league_id, payload)


@club_league_router.get(
    "/{league_id}/teams",
    response_model=list[LeagueTeamResponse],
    summary="List league teams",
)
async def list_league_teams(
    club_id: uuid.UUID,
    league_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    _: ClubMembership = Depends(require_permission(Permission.MANAGE_TEAMS)),
) -> list[LeagueTeamResponse]:
    return await LeagueService(db).list_teams(club_id, league_id)


@club_league_router.get(
    "/{league_id}/teams/{team_id}",
    response_model=LeagueTeamResponse,
    summary="Get league team",
)
async def get_league_team(
    club_id: uuid.UUID,
    league_id: uuid.UUID,
    team_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    _: ClubMembership = Depends(require_permission(Permission.MANAGE_TEAMS)),
) -> LeagueTeamResponse:
    return await LeagueService(db).get_team(club_id, league_id, team_id)


@club_league_router.patch(
    "/{league_id}/teams/{team_id}",
    response_model=LeagueTeamResponse,
    summary="Update league team",
)
async def update_league_team(
    club_id: uuid.UUID,
    league_id: uuid.UUID,
    team_id: uuid.UUID,
    payload: LeagueTeamUpdateRequest,
    db: AsyncSession = Depends(get_db),
    _: ClubMembership = Depends(require_permission(Permission.MANAGE_TEAMS)),
) -> LeagueTeamResponse:
    return await LeagueService(db).update_team(club_id, league_id, team_id, payload)


@club_league_router.delete(
    "/{league_id}/teams/{team_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete league team",
)
async def delete_league_team(
    club_id: uuid.UUID,
    league_id: uuid.UUID,
    team_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    _: ClubMembership = Depends(require_permission(Permission.MANAGE_TEAMS)),
) -> None:
    await LeagueService(db).delete_team(club_id, league_id, team_id)


# ─── Club Staff Schedule & Matches ────────────────────────────────────────────

@club_league_router.post(
    "/{league_id}/generate-schedule",
    response_model=list[LeagueWeekResponse],
    status_code=status.HTTP_201_CREATED,
    summary="Generate regular season schedule",
)
@club_league_router.post(
    "/{league_id}/schedule",
    response_model=list[LeagueWeekResponse],
    status_code=status.HTTP_201_CREATED,
    summary="Generate regular season schedule (alias)",
)
async def generate_schedule(
    club_id: uuid.UUID,
    league_id: uuid.UUID,
    force: bool = Query(False, description="Force regeneration and overwrite existing unplayed fixtures"),
    payload: LeagueScheduleGenerateRequest | None = None,
    db: AsyncSession = Depends(get_db),
    _: ClubMembership = Depends(require_permission(Permission.MANAGE_MATCHES)),
) -> list[LeagueWeekResponse]:
    effective_force = (payload.force if payload else False) or force
    return await LeagueService(db).generate_schedule(club_id, league_id, force=effective_force)


@club_league_router.get(
    "/{league_id}/weeks",
    response_model=list[LeagueWeekResponse],
    summary="List league weeks",
)
async def list_weeks(
    club_id: uuid.UUID,
    league_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    _: ClubMembership = Depends(require_permission(Permission.MANAGE_MATCHES)),
) -> list[LeagueWeekResponse]:
    return await LeagueService(db).list_weeks(club_id, league_id)


@club_league_router.get(
    "/{league_id}/weeks/{week_number}",
    response_model=LeagueWeekResponse,
    summary="Get league week matches",
)
async def get_week(
    club_id: uuid.UUID,
    league_id: uuid.UUID,
    week_number: int,
    db: AsyncSession = Depends(get_db),
    _: ClubMembership = Depends(require_permission(Permission.MANAGE_MATCHES)),
) -> LeagueWeekResponse:
    return await LeagueService(db).get_week(club_id, league_id, week_number)


@club_league_router.patch(
    "/{league_id}/weeks/{week_number}",
    response_model=LeagueWeekResponse,
    summary="Update league week dates",
)
async def update_week(
    club_id: uuid.UUID,
    league_id: uuid.UUID,
    week_number: int,
    payload: LeagueWeekUpdateRequest,
    db: AsyncSession = Depends(get_db),
    _: ClubMembership = Depends(require_permission(Permission.MANAGE_MATCHES)),
) -> LeagueWeekResponse:
    return await LeagueService(db).update_week(club_id, league_id, week_number, payload)


@club_league_router.get(
    "/{league_id}/matches",
    response_model=list[LeagueMatchResponse],
    summary="List league matches",
)
async def list_matches(
    club_id: uuid.UUID,
    league_id: uuid.UUID,
    week_id: uuid.UUID | None = Query(None),
    week: int | None = Query(None, alias="week_number"),
    stage: MatchStage | None = Query(None),
    db: AsyncSession = Depends(get_db),
    _: ClubMembership = Depends(require_permission(Permission.MANAGE_MATCHES)),
) -> list[LeagueMatchResponse]:
    return await LeagueService(db).list_matches(
        club_id, league_id, week_number=week, week_id=week_id, stage=stage
    )


@club_league_router.post(
    "/{league_id}/matches/{match_id}/score",
    response_model=LeagueMatchResponse,
    summary="Record match score",
)
async def record_score(
    club_id: uuid.UUID,
    league_id: uuid.UUID,
    match_id: uuid.UUID,
    payload: ScorePayload,
    db: AsyncSession = Depends(get_db),
    _: ClubMembership = Depends(require_permission(Permission.MANAGE_SCORES)),
) -> LeagueMatchResponse:
    return await LeagueService(db).record_match_result(
        club_id, league_id, match_id, payload.score_a, payload.score_b
    )


@club_league_router.patch(
    "/{league_id}/matches/{match_id}/score",
    response_model=LeagueMatchResponse,
    summary="Correct match score",
)
async def correct_score(
    club_id: uuid.UUID,
    league_id: uuid.UUID,
    match_id: uuid.UUID,
    payload: ScorePayload,
    db: AsyncSession = Depends(get_db),
    _: ClubMembership = Depends(require_permission(Permission.MANAGE_SCORES)),
) -> LeagueMatchResponse:
    return await LeagueService(db).correct_match_result(
        club_id, league_id, match_id, payload.score_a, payload.score_b
    )


# ─── Club Staff Standings & Snapshots ─────────────────────────────────────────

@club_league_router.get(
    "/{league_id}/standings",
    response_model=LeagueStandingsResponse,
    summary="Get regular season standings",
)
async def get_standings(
    club_id: uuid.UUID,
    league_id: uuid.UUID,
    week: int | None = Query(None, alias="week_number"),
    db: AsyncSession = Depends(get_db),
    _: ClubMembership = Depends(require_permission(Permission.MANAGE_STANDINGS)),
) -> LeagueStandingsResponse:
    return await LeagueService(db).get_standings(club_id, league_id, week_number=week)


@club_league_router.get(
    "/{league_id}/snapshots",
    response_model=list[LeagueSnapshotResponse],
    summary="List all weekly snapshots",
)
async def list_snapshots(
    club_id: uuid.UUID,
    league_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    _: ClubMembership = Depends(require_permission(Permission.MANAGE_STANDINGS)),
) -> list[LeagueSnapshotResponse]:
    return await LeagueService(db).list_snapshots(club_id, league_id)


@club_league_router.post(
    "/{league_id}/weeks/{week_id}/snapshot",
    status_code=status.HTTP_200_OK,
    summary="Trigger manual weekly snapshot",
)
async def snapshot_week(
    club_id: uuid.UUID,
    league_id: uuid.UUID,
    week_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    _: ClubMembership = Depends(require_permission(Permission.MANAGE_STANDINGS)),
) -> dict[str, Any]:
    return await LeagueService(db).snapshot_week(club_id, league_id, week_id)


# ─── Club Staff Playoffs ──────────────────────────────────────────────────────

@club_league_router.post(
    "/{league_id}/generate-playoffs",
    response_model=PlayoffSummaryResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Generate playoff bracket",
)
@club_league_router.post(
    "/{league_id}/playoffs/generate",
    response_model=PlayoffSummaryResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Generate playoff bracket (alias)",
)
async def generate_playoffs(
    club_id: uuid.UUID,
    league_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    _: ClubMembership = Depends(require_permission(Permission.MANAGE_MATCHES)),
) -> PlayoffSummaryResponse:
    return await LeagueService(db).generate_playoffs(club_id, league_id)


@club_league_router.get(
    "/{league_id}/playoffs",
    response_model=PlayoffSummaryResponse,
    summary="Get playoff bracket and summary",
)
async def get_playoffs(
    club_id: uuid.UUID,
    league_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    _: ClubMembership = Depends(require_permission(Permission.MANAGE_MATCHES)),
) -> PlayoffSummaryResponse:
    return await LeagueService(db).get_playoffs(club_id, league_id)


# ─── Player Read-Only Endpoints ───────────────────────────────────────────────

@player_league_router.get(
    "",
    response_model=list[LeagueResponse],
    summary="List active leagues (player view)",
    description="Returns public active leagues across clubs. Supports search, status filtering, and pagination.",
)
async def player_list_leagues(
    club_id: uuid.UUID | None = Query(None, description="Optional club filter"),
    search: str | None = Query(None, description="Search term for league name, host club, or description"),
    status: LeagueStatus | None = Query(None, description="Filter by league status"),
    scope: str | None = Query(None, description="Filter scope: discover or my"),
    limit: int | None = Query(None, ge=1, le=100, description="Maximum leagues to return"),
    offset: int | None = Query(None, ge=0, description="Offset for pagination"),
    current_user: User | None = Depends(get_optional_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[LeagueResponse]:
    return await LeagueService(db).list_public_leagues(
        current_user=current_user,
        club_id=club_id,
        search=search,
        status=status,
        scope=scope,
        limit=limit,
        offset=offset,
    )


@player_league_router.get(
    "/{league_id}",
    response_model=LeagueResponse,
    summary="Get league overview (player view)",
)
async def player_get_league(
    league_id: uuid.UUID,
    discover: bool = Query(False, description="Allow public discovery view of active club leagues without membership"),
    current_user: User | None = Depends(get_optional_current_user),
    db: AsyncSession = Depends(get_db),
) -> LeagueResponse:
    return await LeagueService(db).get_league(
        None,
        league_id,
        current_user=current_user,
        allow_public_discovery=discover,
    )


@player_league_router.get(
    "/{league_id}/teams",
    response_model=list[LeagueTeamResponse],
    summary="List league teams (player view)",
)
async def player_list_teams(
    league_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[LeagueTeamResponse]:
    return await LeagueService(db).list_teams(None, league_id, current_user=current_user)


@player_league_router.get(
    "/{league_id}/my-team",
    response_model=LeagueTeamResponse | None,
    summary="Get authenticated player's team in this league",
)
async def player_get_my_team(
    league_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> LeagueTeamResponse | None:
    svc = LeagueService(db)
    league, _ = await svc._get_readable_league(
        league_id, club_id=None, current_user=current_user, allow_public_discovery=True
    )
    # Find player's membership in league's club
    pm = await ClubPlayerMembershipRepository(db).get_by_user_and_club(
        user_id=current_user.id,
        club_id=league.club_id,
    )
    if not pm:
        return None
    return await svc.get_player_team(league_id, pm.id)


@player_league_router.get(
    "/{league_id}/weeks",
    response_model=list[LeagueWeekResponse],
    summary="List league weeks (player view)",
)
async def player_list_weeks(
    league_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[LeagueWeekResponse]:
    return await LeagueService(db).list_weeks(None, league_id, current_user=current_user)


@player_league_router.get(
    "/{league_id}/weeks/{week_number}",
    response_model=LeagueWeekResponse,
    summary="Get week matches (player view)",
)
async def player_get_week(
    league_id: uuid.UUID,
    week_number: int,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> LeagueWeekResponse:
    return await LeagueService(db).get_week(None, league_id, week_number, current_user=current_user)


@player_league_router.get(
    "/{league_id}/matches",
    response_model=list[LeagueMatchResponse],
    summary="List league matches (player view)",
)
async def player_list_matches(
    league_id: uuid.UUID,
    week_id: uuid.UUID | None = Query(None),
    week: int | None = Query(None, alias="week_number"),
    stage: MatchStage | None = Query(None),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[LeagueMatchResponse]:
    return await LeagueService(db).list_matches(
        None, league_id, week_number=week, week_id=week_id, stage=stage, current_user=current_user
    )


@player_league_router.get(
    "/{league_id}/standings",
    response_model=LeagueStandingsResponse,
    summary="Get regular season standings (player view)",
)
async def player_get_standings(
    league_id: uuid.UUID,
    week: int | None = Query(None, alias="week_number"),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> LeagueStandingsResponse:
    return await LeagueService(db).get_standings(
        None, league_id, week_number=week, current_user=current_user
    )


@player_league_router.get(
    "/{league_id}/snapshots",
    response_model=list[LeagueSnapshotResponse],
    summary="List weekly snapshots (player view)",
)
async def player_list_snapshots(
    league_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[LeagueSnapshotResponse]:
    return await LeagueService(db).list_snapshots(None, league_id, current_user=current_user)


@player_league_router.get(
    "/{league_id}/playoffs",
    response_model=PlayoffSummaryResponse,
    summary="Get playoff bracket and champion (player view)",
)
async def player_get_playoffs(
    league_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> PlayoffSummaryResponse:
    return await LeagueService(db).get_playoffs(None, league_id, current_user=current_user)


# ─── Player Registration Endpoints ───────────────────────────────────────────

@player_league_router.post(
    "/{league_id}/register",
    response_model=LeagueTeamResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Player self-registration for league",
)
async def player_register_league(
    league_id: uuid.UUID,
    payload: PlayerLeagueRegisterRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> LeagueTeamResponse:
    return await LeagueService(db).register_player_team(league_id, current_user, payload)


@player_league_router.delete(
    "/{league_id}/register",
    status_code=status.HTTP_200_OK,
    summary="Player cancel league registration",
)
async def player_cancel_league_registration(
    league_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict[str, str]:
    return await LeagueService(db).cancel_player_registration(league_id, current_user)


@player_league_router.get(
    "/{league_id}/registration-status",
    response_model=LeagueRegistrationStatusResponse,
    summary="Check current player's registration status in league",
)
async def player_league_registration_status(
    league_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> LeagueRegistrationStatusResponse:
    return await LeagueService(db).get_player_registration_status(league_id, current_user)


@player_league_router.get(
    "/{league_id}/eligible-partners",
    response_model=list[LeagueEligiblePartnerResponse],
    summary="List eligible partners for doubles league registration",
)
async def player_league_eligible_partners(
    league_id: uuid.UUID,
    query: str | None = Query(None, description="Search term by name, email, or member number"),
    q: str | None = Query(None, description="Alias search term by name, email, or member number"),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[LeagueEligiblePartnerResponse]:
    effective_query = query if query is not None else q
    return await LeagueService(db).get_eligible_partners(league_id, current_user.id, search_query=effective_query)
