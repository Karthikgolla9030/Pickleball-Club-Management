"""
Aught2 Pickleball — League Service (Phase 9)

Orchestrates all business logic, lifecycle rules, authorization checks,
team management, scheduling, scoring, standings, snapshots, and playoff execution.
"""
from __future__ import annotations

from decimal import Decimal
import logging
import uuid
from datetime import date, datetime, timezone
from typing import Any

from fastapi import HTTPException, status
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.events import EventType, dispatch_event, serialize_for_event
from app.core.identity import normalize_email_address
from app.core.phone import parse_phone_components
from app.models.club_player_membership import PlayerMembershipStatus
from app.models.competition import Match, MatchStage, MatchStatus, Team
from app.models.league import (
    League,
    LeagueStatus,
    LeagueWeek,
    LeagueWeekStatus,
    LeagueWeekType,
    LeagueWeeklyStanding,
)
from app.models.user import User
from app.repositories.club_membership_repository import ClubMembershipRepository
from app.repositories.club_player_membership_repository import ClubPlayerMembershipRepository
from app.repositories.club_repository import ClubRepository
from app.repositories.league_repository import LeagueRepository
from app.repositories.player_profile_repository import PlayerProfileRepository
from app.repositories.user_repository import UserRepository
from app.schemas.player_profile import (
    GENDER_OPTIONS,
    build_player_registration_snapshot,
    calculate_age_from_dob,
)
from app.schemas.tournament import validate_skill_level_config
from app.services.tournament_service import _validate_individual_skill_rating
from app.schemas.league import (
    LeagueCreateRequest,
    LeagueMatchResponse,
    LeaguePostponeRequest,
    LeagueRegistrationStatusResponse,
    LeagueResponse,
    LeagueSnapshotResponse,
    LeagueStandingRowResponse,
    LeagueStandingsResponse,
    LeagueTeamCreateRequest,
    LeagueTeamMemberResponse,
    LeagueTeamResponse,
    LeagueTeamUpdateRequest,
    LeagueUpdateRequest,
    LeagueWeekResponse,
    LeagueWeekUpdateRequest,
    LeagueEligiblePartnerResponse,
    PlayerLeagueRegisterRequest,
    PlayoffSummaryResponse,
)
from app.core.competition_outcomes import (
    OutcomeReason,
    ResultStatus,
    get_outcome_reason_description,
    get_outcome_reason_label,
)
from app.schemas.tournament import MinimumOverrideRequest
from app.services.competition.bracket_engine import BracketEngine
from app.services.competition.league_engine import (
    LeagueConfigurationError,
    LeagueEngine,
    LeagueStandingRow,
)
from app.services.competition.score_validator import ScoreValidationError, validate_score
from app.services.competition_lifecycle import (
    compute_league_lifecycle,
    normalize_utc,
    reconcile_due_leagues,
    resolve_boundary_instant,
    resolve_club_timezone,
)
from app.services.competition_results import (
    resolve_authoritative_winners_for_display,
    validate_and_resolve_league_results,
)
from app.services.platform_audit_service import record_platform_audit_event


def _merge_league_skill_config(
    scoring_rules: dict[str, Any] | None,
    *,
    skill_level_mode: str | None = None,
    skill_level: str | None = None,
    min_skill_level: str | float | None = None,
    max_skill_level: str | float | None = None,
) -> dict[str, Any]:
    """Normalize and validate optional league skill-rating eligibility rules (1.0–5.0 max)."""
    rules = dict(scoring_rules or {
        "game_format": "single_game",
        "target_score": 11,
        "win_by": 2,
    })
    if skill_level_mode is not None:
        rules["skill_level_mode"] = skill_level_mode
    if skill_level is not None:
        rules["skill_level"] = skill_level
    if min_skill_level is not None:
        rules["min_skill_level"] = str(min_skill_level)
    if max_skill_level is not None:
        rules["max_skill_level"] = str(max_skill_level)

    if any(
        rules.get(k) is not None
        for k in ("skill_level_mode", "skill_level", "min_skill_level", "max_skill_level")
    ):
        try:
            validate_skill_level_config(rules)
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    return rules


def _extract_league_skill_config(
    league: League,
) -> tuple[str | None, str | None, str | None, str | None, float | None, float | None, int | None, int | None]:
    """Return (skill_mode, skill_level, min_s, max_s, min_val, max_val, min_age, max_age)."""
    rules = league.scoring_rules if isinstance(league.scoring_rules, dict) else {}
    skill_mode = rules.get("skill_level_mode")
    min_raw = rules.get("min_skill_level")
    max_raw = rules.get("max_skill_level")
    skill_raw = rules.get("skill_level")

    if not skill_mode:
        if min_raw is not None and max_raw is not None and str(min_raw) != str(max_raw):
            skill_mode = "range"
        elif skill_raw and ("-" in str(skill_raw) or "–" in str(skill_raw)):
            skill_mode = "range"
        elif skill_raw or min_raw is not None or max_raw is not None:
            skill_mode = "single"

    if skill_mode and (min_raw is None or max_raw is None):
        if skill_raw and ("-" in str(skill_raw) or "–" in str(skill_raw)):
            parts = str(skill_raw).replace("–", "-").split("-")
            min_raw = min_raw or parts[0].strip()
            max_raw = max_raw or parts[1].strip()
        elif skill_raw:
            min_raw = min_raw or skill_raw
            max_raw = max_raw or skill_raw

    min_val: float | None = None
    max_val: float | None = None
    if min_raw is not None and max_raw is not None:
        try:
            min_val = float(str(min_raw).rstrip("+").strip())
            max_val = float(str(max_raw).rstrip("+").strip())
        except (ValueError, TypeError):
            min_val = None
            max_val = None

    min_s = str(min_raw).strip() if min_raw is not None else None
    max_s = str(max_raw).strip() if max_raw is not None else None
    skill_str = str(skill_raw).strip() if skill_raw is not None else (
        f"{min_s}-{max_s}" if (skill_mode == "range" and min_s and max_s) else min_s
    )

    min_age = None
    max_age = None
    try:
        if rules.get("min_age") is not None:
            min_age = int(rules["min_age"])
        if rules.get("max_age") is not None:
            max_age = int(rules["max_age"])
    except (ValueError, TypeError):
        min_age = None
        max_age = None

    return skill_mode, skill_str, min_s, max_s, min_val, max_val, min_age, max_age


def _normalize_gender_str(raw: str | None) -> str | None:
    if raw is None or not isinstance(raw, str):
        return None
    cleaned = raw.strip()
    if not cleaned:
        return None
    for opt in GENDER_OPTIONS:
        if opt.lower() == cleaned.lower():
            return opt
    raise HTTPException(
        status_code=status.HTTP_400_BAD_REQUEST,
        detail=f"Gender must be one of: {', '.join(GENDER_OPTIONS)}.",
    )


def build_league_register_payload_from_meta(meta: dict[str, Any] | None) -> PlayerLeagueRegisterRequest:
    """Parse sanitized checkout metadata into a strict PlayerLeagueRegisterRequest."""
    m = meta or {}
    partner_mem_id: uuid.UUID | None = None
    if m.get("partner_membership_id"):
        try:
            partner_mem_id = uuid.UUID(str(m["partner_membership_id"]))
        except (ValueError, TypeError) as exc:
            raise HTTPException(status_code=400, detail="Invalid partner_membership_id.") from exc

    def _opt_date(val: Any) -> date | None:
        if val is None or val == "":
            return None
        if isinstance(val, date):
            return val
        try:
            return date.fromisoformat(str(val).strip()[:10])
        except (ValueError, TypeError) as exc:
            raise HTTPException(status_code=400, detail=f"Invalid date format: {val}") from exc

    def _opt_int(val: Any) -> int | None:
        if val is None or val == "":
            return None
        try:
            return int(val)
        except (ValueError, TypeError):
            return None

    def _opt_float(val: Any) -> float | None:
        if val is None or val == "":
            return None
        try:
            return float(val)
        except (ValueError, TypeError):
            return None

    try:
        return PlayerLeagueRegisterRequest(
            team_name=m.get("team_name"),
            partner_membership_id=partner_mem_id,
            partner_name=m.get("partner_name"),
            partner_first_name=m.get("partner_first_name"),
            partner_last_name=m.get("partner_last_name"),
            partner_email=m.get("partner_email"),
            partner_phone_country_code=m.get("partner_phone_country_code"),
            partner_phone=m.get("partner_phone"),
            partner_gender=m.get("partner_gender"),
            partner_date_of_birth=_opt_date(m.get("partner_date_of_birth")),
            partner_age=_opt_int(m.get("partner_age")),
            partner_skill_rating=_opt_float(m.get("partner_skill_rating")),
            partner_rating_source=m.get("partner_rating_source"),
            skill_rating=_opt_float(m.get("skill_rating")),
            phone_country_code=m.get("phone_country_code"),
            phone=m.get("phone"),
            gender=m.get("gender"),
            date_of_birth=_opt_date(m.get("date_of_birth")),
            age=_opt_int(m.get("age")),
            notes=m.get("notes"),
            payment_collected=m.get("payment_collected"),
        )
    except ValidationError as exc:
        first_err = exc.errors()[0] if exc.errors() else {"msg": str(exc)}
        loc = ".".join(str(p) for p in first_err.get("loc", []))
        msg = first_err.get("msg", "Invalid registration details.")
        detail = f"{loc}: {msg}" if loc else msg
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=detail) from exc


class LeagueService:
    """Service layer for the League competition domain."""

    def __init__(self, db: AsyncSession) -> None:
        self.db = db
        self.league_repo = LeagueRepository(db)
        self.member_repo = ClubPlayerMembershipRepository(db)
        self.staff_member_repo = ClubMembershipRepository(db)
        self.engine = LeagueEngine()
        self.bracket_engine = BracketEngine()

    # ─── Internal Helpers ─────────────────────────────────────────────────────

    async def _get_league_or_404(
        self,
        league_id: uuid.UUID,
        club_id: uuid.UUID | None = None,
    ) -> League:
        league = await self.league_repo.get_league(league_id, club_id=club_id)
        if not league:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="League not found or does not belong to this club.",
            )
        if club_id is None:
            club = await ClubRepository(self.db).get_by_id(league.club_id)
            if not club or not club.is_active:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="League not found.",
                )
        return league

    def _assert_status(self, league: League, allowed: list[LeagueStatus], action: str) -> None:
        if league.status not in allowed:
            allowed_str = ", ".join(s.value for s in allowed)
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Cannot {action} when league status is '{league.status.value}'. Allowed: {allowed_str}.",
            )

    # ─── League Lifecycle ─────────────────────────────────────────────────────

    async def create_league(
        self,
        club_id: uuid.UUID,
        payload: LeagueCreateRequest,
    ) -> LeagueResponse:
        """Create a new league in DRAFT status and initialize its weeks."""
        if payload.number_of_weeks < 2:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="League duration must be at least 2 weeks (Weeks 1..N-1 Regular Season, Week N Playoffs).",
            )
        if payload.playoff_team_count < 2:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Playoff team count must be at least 2.",
            )
        min_teams = max(2, int(getattr(payload, "min_teams", None) or 2))
        if payload.max_teams is not None and payload.max_teams < min_teams:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="max_teams must be greater than or equal to min_teams.",
            )

        scoring_rules = _merge_league_skill_config(
            payload.scoring_rules,
            skill_level_mode=payload.skill_level_mode,
            skill_level=payload.skill_level,
            min_skill_level=payload.min_skill_level,
            max_skill_level=payload.max_skill_level,
        )

        league = await self.league_repo.create_league(
            club_id=club_id,
            name=payload.name.strip(),
            description=payload.description.strip() if payload.description else None,
            status=LeagueStatus.DRAFT,
            number_of_weeks=payload.number_of_weeks,
            current_week=1,
            team_size=payload.team_size,
            playoff_team_count=payload.playoff_team_count,
            min_teams=min_teams,
            max_teams=payload.max_teams,
            registration_fee=payload.registration_fee,
            registration_open_at=payload.registration_open_at,
            registration_close_at=payload.registration_close_at,
            scoring_rules=scoring_rules,
            start_date=payload.start_date,
            end_date=payload.end_date,
            banner_image_url=payload.banner_image_url,
        )

        # Create LeagueWeek records: 1..N-1 Regular Season, N Playoffs
        weeks_data = []
        for w in range(1, payload.number_of_weeks + 1):
            is_playoff = (w == payload.number_of_weeks)
            weeks_data.append({
                "league_id": league.id,
                "week_number": w,
                "week_type": LeagueWeekType.PLAYOFFS if is_playoff else LeagueWeekType.REGULAR_SEASON,
                "status": LeagueWeekStatus.PENDING,
            })
        await self.league_repo.create_league_weeks_bulk(weeks_data)
        await self.db.commit()

        try:
            await dispatch_event(
                EventType.LEAGUE_PUBLISHED,
                data=serialize_for_event({
                    "id": str(league.id),
                    "league_id": str(league.id),
                    "club_id": str(club_id),
                    "name": league.name,
                    "status": league.status.value,
                }),
                club_id=club_id,
            )
        except Exception:
            pass

        return await self.get_league(club_id, league.id)

    async def _format_league_response(
        self,
        league: League,
        teams_count: int | None = None,
        total_matches: int = 0,
        completed_matches: int = 0,
        unfinished_matches: int | None = None,
        reg_total_matches: int = 0,
        playoff_total_matches: int = 0,
        is_registered: bool = False,
        my_team_id: uuid.UUID | None = None,
        my_team_name: str | None = None,
    ) -> LeagueResponse:
        if teams_count is None:
            teams_count = await self.league_repo.count_teams_by_league(league.id)

        champion_team_dict = None
        if league.champion_team:
            champion_team_dict = {"id": str(league.champion_team.id), "name": league.champion_team.name}
        elif league.champion_team_id:
            champ = await self.league_repo.get_team_by_id(league.champion_team_id, league_id=league.id)
            if champ:
                champion_team_dict = {"id": str(champ.id), "name": champ.name}

        club = getattr(league, "club", None)
        club_name = club.name if club else None
        club_slug = club.slug if club else None
        custom_banner = league.banner_image_url.strip() if (league.banner_image_url and league.banner_image_url.strip()) else None
        resolved_banner = custom_banner

        # Priority 2: Club default
        if not resolved_banner and club and getattr(club, "default_league_banner_url", None):
            resolved_banner = club.default_league_banner_url.strip()

        # Priority 3: Platform default
        if not resolved_banner:
            from app.services.platform_banner_service import resolve_platform_default
            resolved_banner = resolve_platform_default("default_league_banner")

        eff_unfinished = (
            unfinished_matches
            if unfinished_matches is not None
            else max(0, total_matches - completed_matches)
        )
        playoffs_pending = bool(
            (league.playoff_team_count or 0) > 0
            and reg_total_matches > 0
            and playoff_total_matches == 0
        )
        lc = compute_league_lifecycle(
            league,
            teams_count=teams_count,
            total_matches=total_matches,
            completed_matches=completed_matches,
            unfinished_matches=eff_unfinished,
            playoffs_pending=playoffs_pending,
            club_timezone=club.timezone if club else None,
        )
        resolved_status = LeagueStatus(lc.persisted_status)

        official_winner, official_runner_up = resolve_authoritative_winners_for_display(
            league,
            result_status=lc.result_status,
            completed_matches=completed_matches,
        )
        can_view_results = (
            lc.result_status == ResultStatus.FINALIZED.value
            and lc.competition_status == "completed"
            and completed_matches > 0
            and official_winner is not None
        )
        if not can_view_results:
            champion_team_dict = None
        min_teams_req = max(2, int(getattr(league, "min_teams", None) or 2))
        is_min_met = teams_count >= min_teams_req
        outcome_reason_val = lc.outcome_reason
        outcome_reason_lbl = get_outcome_reason_label(outcome_reason_val)
        outcome_reason_desc = (
            getattr(league, "outcome_reason_message", None)
            or get_outcome_reason_description(outcome_reason_val)
        )

        skill_mode, skill_str, min_s, max_s, _, _, _, _ = _extract_league_skill_config(league)
        return LeagueResponse(
            id=league.id,
            club_id=league.club_id,
            club_name=club_name,
            club_slug=club_slug,
            name=league.name,
            description=league.description,
            banner_image_url=league.banner_image_url,
            resolved_banner_url=resolved_banner,
            status=resolved_status,
            status_display=resolved_status.display_label,
            competition_status=lc.competition_status,
            competition_status_label=lc.competition_status_label,
            registration_status=lc.registration_status,
            registration_status_label=lc.registration_status_label,
            is_registration_open=lc.is_registration_open,
            is_postponed=lc.is_postponed,
            postponed_reason=getattr(league, "postponed_reason", None),
            can_register=lc.can_register,
            can_close_registration=lc.can_close_registration,
            can_reopen_registration=lc.can_reopen_registration,
            can_start=lc.can_start,
            can_view_results=can_view_results,
            result_status=lc.result_status,
            result_status_label=lc.result_status_label,
            outcome_reason=outcome_reason_val,
            outcome_reason_label=outcome_reason_lbl,
            outcome_reason_description=outcome_reason_desc,
            official_winner=official_winner,
            official_runner_up=official_runner_up,
            recorded_matches_count=completed_matches,
            is_finalized=lc.is_finalized,
            has_unfinished_matches=lc.has_unfinished_matches,
            club_timezone=lc.club_timezone,
            number_of_weeks=league.number_of_weeks,
            current_week=league.current_week,
            team_size=league.team_size,
            playoff_team_count=league.playoff_team_count,
            min_teams=min_teams_req,
            minimum_teams_required=min_teams_req,
            is_minimum_participation_met=is_min_met,
            minimum_override=bool(getattr(league, "minimum_override", False)),
            minimum_override_reason=getattr(league, "minimum_override_reason", None),
            original_start_date=getattr(league, "original_start_date", None),
            original_end_date=getattr(league, "original_end_date", None),
            cancellation_reason=getattr(league, "cancellation_reason", None),
            max_teams=league.max_teams,
            registration_fee=float(league.registration_fee) if league.registration_fee is not None else None,
            registration_open_at=league.registration_open_at,
            registration_close_at=league.registration_close_at,
            scoring_rules=league.scoring_rules,
            skill_level_mode=skill_mode,
            skill_level=skill_str,
            min_skill_level=min_s,
            max_skill_level=max_s,
            start_date=league.start_date,
            end_date=league.end_date,
            champion_team_id=league.champion_team_id if can_view_results else None,
            champion_team=champion_team_dict,
            teams_count=teams_count,
            weeks_count=league.number_of_weeks,
            total_matches_count=total_matches,
            completed_matches_count=completed_matches,
            is_registered=is_registered,
            my_team_id=my_team_id,
            my_team_name=my_team_name,
            created_at=league.created_at,
            updated_at=league.updated_at,
        )

    async def _assert_league_read_access(
        self,
        league: League,
        club_id: uuid.UUID | None,
        current_user: User | None = None,
        allow_public_discovery: bool = False,
    ) -> bool:
        """Enforce active-club, non-draft, and membership/public-discovery access; return is_staff."""
        if club_id is not None:
            return True

        club_obj = getattr(league, "club", None) or await ClubRepository(self.db).get_by_id(league.club_id)
        club_active = bool(club_obj and club_obj.is_active)
        now = datetime.now(timezone.utc)
        is_staff = False
        is_valid_pm = False

        if current_user:
            sm = await self.staff_member_repo.get_by_user_and_club(current_user.id, league.club_id)
            is_staff = bool(sm and sm.is_active)
            pm = await self.member_repo.get_by_user_and_club(current_user.id, league.club_id)
            pm_exp = (
                pm.expires_at.replace(tzinfo=timezone.utc)
                if (pm and pm.expires_at and pm.expires_at.tzinfo is None)
                else (pm.expires_at if pm else None)
            )
            is_valid_pm = bool(
                pm and pm.status == PlayerMembershipStatus.ACTIVE and (pm_exp is None or pm_exp >= now)
            )

        if not is_staff and (not club_active or league.status == LeagueStatus.DRAFT):
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="League not found.",
            )

        if not is_staff and not is_valid_pm:
            can_public_view = (
                allow_public_discovery
                and league.status in (
                    LeagueStatus.REGISTRATION_OPEN,
                    LeagueStatus.REGISTRATION_CLOSED,
                    LeagueStatus.IN_PROGRESS,
                    LeagueStatus.PLAYOFFS,
                    LeagueStatus.COMPLETED,
                )
                and club_active
            )
            if not can_public_view:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Access restricted to active club members",
                )

        return is_staff

    async def _get_readable_league(
        self,
        league_id: uuid.UUID,
        club_id: uuid.UUID | None = None,
        current_user: User | None = None,
        allow_public_discovery: bool = False,
    ) -> tuple[League, bool]:
        league = await self._get_league_or_404(league_id, club_id=club_id)
        is_staff = await self._assert_league_read_access(
            league,
            club_id=club_id,
            current_user=current_user,
            allow_public_discovery=allow_public_discovery,
        )
        return league, is_staff

    async def get_league(
        self,
        club_id: uuid.UUID | None,
        league_id: uuid.UUID,
        current_user: User | None = None,
        allow_public_discovery: bool = False,
    ) -> LeagueResponse:
        try:
            await reconcile_due_leagues(self.db, league_ids=[league_id], emit_events=True)
        except Exception as exc:
            logging.getLogger(__name__).warning("League reconciliation skipped for %s: %s", league_id, exc)
            try:
                await self.db.rollback()
            except Exception:
                pass
        league, _ = await self._get_readable_league(
            league_id,
            club_id=club_id,
            current_user=current_user,
            allow_public_discovery=allow_public_discovery,
        )

        m_counts = await self.league_repo.get_match_counts(league_id)
        is_reg = False
        my_tid = None
        my_tname = None
        if current_user:
            user_teams = await self.league_repo.get_user_teams_for_leagues(current_user.id, [league_id])
            if league_id in user_teams:
                is_reg = True
                my_tid = user_teams[league_id].id
                my_tname = user_teams[league_id].name

        return await self._format_league_response(
            league,
            total_matches=m_counts.get("total", 0),
            completed_matches=m_counts.get("completed", 0),
            unfinished_matches=m_counts.get("unfinished", 0),
            reg_total_matches=m_counts.get("reg_total", 0),
            playoff_total_matches=m_counts.get("playoff_total", 0),
            is_registered=is_reg,
            my_team_id=my_tid,
            my_team_name=my_tname,
        )

    async def list_club_leagues(self, club_id: uuid.UUID) -> list[LeagueResponse]:
        try:
            await reconcile_due_leagues(self.db, club_id=club_id, emit_events=True)
        except Exception as exc:
            logging.getLogger(__name__).warning("Club league reconciliation skipped for %s: %s", club_id, exc)
            try:
                await self.db.rollback()
            except Exception:
                pass
        leagues = await self.league_repo.list_leagues_by_club(club_id)
        l_ids = [l.id for l in leagues]
        counts = await self.league_repo.get_team_counts_for_leagues(l_ids)
        m_counts = await self.league_repo.get_match_counts_for_leagues(l_ids)
        return [
            await self._format_league_response(
                l,
                teams_count=counts.get(l.id, 0),
                total_matches=m_counts.get(l.id, {}).get("total", 0),
                completed_matches=m_counts.get(l.id, {}).get("completed", 0),
                unfinished_matches=m_counts.get(l.id, {}).get("unfinished", 0),
                reg_total_matches=m_counts.get(l.id, {}).get("reg_total", 0),
                playoff_total_matches=m_counts.get(l.id, {}).get("playoff_total", 0),
            )
            for l in leagues
        ]

    async def list_public_leagues(
        self,
        current_user: User | None = None,
        club_id: uuid.UUID | None = None,
        search: str | None = None,
        status: LeagueStatus | None = None,
        scope: str | None = None,
        limit: int | None = None,
        offset: int | None = None,
    ) -> list[LeagueResponse]:
        scope_norm = scope.strip().lower() if scope else None
        active_club_ids: set[uuid.UUID] = set()
        now = datetime.now(timezone.utc)
        if current_user:
            pms = await self.member_repo.get_user_player_memberships(current_user.id)
            for m in pms:
                m_exp = (
                    m.expires_at.replace(tzinfo=timezone.utc)
                    if (m.expires_at and m.expires_at.tzinfo is None)
                    else m.expires_at
                )
                if m.status == PlayerMembershipStatus.ACTIVE and (m_exp is None or m_exp >= now):
                    active_club_ids.add(m.club_id)
            sms = await self.staff_member_repo.get_user_memberships(current_user.id)
            for s in sms:
                if s.is_active:
                    active_club_ids.add(s.club_id)

            if not active_club_ids:
                return []
            if club_id and club_id not in active_club_ids:
                return []

        try:
            await reconcile_due_leagues(self.db, club_id=club_id, emit_events=True)
        except Exception as exc:
            logging.getLogger(__name__).warning("Club league reconciliation skipped for %s: %s", club_id, exc)
            try:
                await self.db.rollback()
            except Exception:
                pass

        include_cancelled = (
            scope_norm == "my"
            or (scope_norm is None and current_user is not None)
            or status in (LeagueStatus.CANCELLED, LeagueStatus.COMPLETED, LeagueStatus.NOT_CONDUCTED)
        )
        leagues = await self.league_repo.list_public_leagues(
            club_id=club_id,
            search=search,
            status=status,
            include_cancelled=include_cancelled,
            limit=limit,
            offset=offset,
        )
        if current_user and not club_id:
            leagues = [l for l in leagues if l.club_id in active_club_ids]

        l_ids = [l.id for l in leagues]
        counts = await self.league_repo.get_team_counts_for_leagues(l_ids)
        m_counts = await self.league_repo.get_match_counts_for_leagues(l_ids)
        user_teams: dict[uuid.UUID, Any] = {}
        if current_user and l_ids:
            user_teams = await self.league_repo.get_user_teams_for_leagues(current_user.id, l_ids)

        formatted: list[LeagueResponse] = []
        for l in leagues:
            is_reg = l.id in user_teams
            resp = await self._format_league_response(
                l,
                teams_count=counts.get(l.id, 0),
                total_matches=m_counts.get(l.id, {}).get("total", 0),
                completed_matches=m_counts.get(l.id, {}).get("completed", 0),
                unfinished_matches=m_counts.get(l.id, {}).get("unfinished", 0),
                reg_total_matches=m_counts.get(l.id, {}).get("reg_total", 0),
                playoff_total_matches=m_counts.get(l.id, {}).get("playoff_total", 0),
                is_registered=is_reg,
                my_team_id=user_teams[l.id].id if is_reg else None,
                my_team_name=user_teams[l.id].name if is_reg else None,
            )
            if scope_norm == "my":
                if not is_reg:
                    continue
            elif scope_norm == "discover":
                if resp.competition_status in ("completed", "not_conducted", "cancelled"):
                    continue
            elif scope_norm is None and status is None:
                if not is_reg and resp.competition_status in ("completed", "not_conducted", "cancelled"):
                    continue
            formatted.append(resp)
        return formatted

    async def _dispatch_league_lifecycle_event(
        self,
        league_resp: LeagueResponse,
        *,
        extra_event_type: EventType | None = None,
    ) -> None:
        event_data = serialize_for_event({
            "id": str(league_resp.id),
            "league_id": str(league_resp.id),
            "club_id": str(league_resp.club_id),
            "name": league_resp.name,
            "status": league_resp.status.value,
            "competition_status": league_resp.competition_status,
            "competition_status_label": league_resp.competition_status_label,
            "registration_status": league_resp.registration_status,
            "registration_status_label": league_resp.registration_status_label,
            "is_registration_open": league_resp.is_registration_open,
            "is_postponed": league_resp.is_postponed,
            "is_finalized": league_resp.is_finalized,
            "teams_count": league_resp.teams_count,
        })
        if extra_event_type is not None:
            await dispatch_event(extra_event_type, data=event_data, club_id=league_resp.club_id)
        await dispatch_event(EventType.LEAGUE_UPDATED, data=event_data, club_id=league_resp.club_id)

    async def update_league(
        self,
        club_id: uuid.UUID,
        league_id: uuid.UUID,
        payload: LeagueUpdateRequest,
    ) -> LeagueResponse:
        league = await self._get_league_or_404(league_id, club_id=club_id)
        lc_now = compute_league_lifecycle(
            league,
            club_timezone=getattr(getattr(league, "club", None), "timezone", None),
        )
        if lc_now.competition_status in ("completed", "cancelled", "in_progress") or league.status in (
            LeagueStatus.IN_PROGRESS,
            LeagueStatus.PLAYOFFS,
            LeagueStatus.COMPLETED,
            LeagueStatus.CANCELLED,
        ):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Cannot update league when competition status is '{lc_now.competition_status}'.",
            )
        self._assert_status(
            league,
            [LeagueStatus.DRAFT, LeagueStatus.REGISTRATION_OPEN, LeagueStatus.REGISTRATION_CLOSED],
            "update league",
        )

        # Partial date consistency validation
        new_reg_open = normalize_utc(
            payload.registration_open_at if payload.registration_open_at is not None else league.registration_open_at
        )
        new_reg_close = normalize_utc(
            payload.registration_close_at if payload.registration_close_at is not None else league.registration_close_at
        )
        new_start = normalize_utc(payload.start_date if payload.start_date is not None else league.start_date)
        new_end = normalize_utc(payload.end_date if payload.end_date is not None else league.end_date)
        if new_reg_open and new_reg_close and new_reg_open > new_reg_close:
            raise HTTPException(status_code=400, detail="registration_open_at must be before or equal to registration_close_at.")
        if new_reg_close and new_start and new_reg_close > new_start:
            raise HTTPException(status_code=400, detail="registration_close_at must be before or equal to start_date.")
        if new_start and new_end and new_start > new_end:
            raise HTTPException(status_code=400, detail="start_date must be before or equal to end_date.")

        updates: dict[str, Any] = {}
        if payload.name is not None:
            updates["name"] = payload.name.strip()
        if payload.description is not None:
            updates["description"] = payload.description.strip()
        if payload.playoff_team_count is not None:
            if payload.playoff_team_count < 2:
                raise HTTPException(status_code=400, detail="Playoff team count must be at least 2.")
            updates["playoff_team_count"] = payload.playoff_team_count
        if payload.team_size is not None:
            updates["team_size"] = payload.team_size
        eff_min = (
            max(2, int(payload.min_teams))
            if getattr(payload, "min_teams", None) is not None
            else max(2, int(getattr(league, "min_teams", None) or 2))
        )
        eff_max = payload.max_teams if payload.max_teams is not None else league.max_teams
        if eff_max is not None and eff_max < eff_min:
            raise HTTPException(
                status_code=400,
                detail="max_teams must be greater than or equal to min_teams.",
            )
        if getattr(payload, "min_teams", None) is not None:
            updates["min_teams"] = eff_min
        if payload.max_teams is not None:
            updates["max_teams"] = payload.max_teams
        if payload.registration_fee is not None:
            updates["registration_fee"] = payload.registration_fee
        if payload.registration_open_at is not None:
            updates["registration_open_at"] = payload.registration_open_at
        if payload.registration_close_at is not None:
            updates["registration_close_at"] = payload.registration_close_at
        if payload.start_date is not None:
            updates["start_date"] = payload.start_date
        if payload.end_date is not None:
            updates["end_date"] = payload.end_date
        if (
            payload.scoring_rules is not None
            or payload.skill_level_mode is not None
            or payload.skill_level is not None
            or payload.min_skill_level is not None
            or payload.max_skill_level is not None
        ):
            base_rules = payload.scoring_rules if payload.scoring_rules is not None else league.scoring_rules
            updates["scoring_rules"] = _merge_league_skill_config(
                base_rules,
                skill_level_mode=payload.skill_level_mode,
                skill_level=payload.skill_level,
                min_skill_level=payload.min_skill_level,
                max_skill_level=payload.max_skill_level,
            )
        if "banner_image_url" in payload.model_fields_set:
            updates["banner_image_url"] = payload.banner_image_url

        # If number of weeks changed before schedule generation
        if payload.number_of_weeks is not None and payload.number_of_weeks != league.number_of_weeks:
            if payload.number_of_weeks < 2:
                raise HTTPException(status_code=400, detail="Duration must be at least 2 weeks.")
            existing_matches = await self.league_repo.count_all_league_matches(league_id)
            if existing_matches > 0:
                raise HTTPException(status_code=400, detail="Cannot change duration after schedule is generated.")
            updates["number_of_weeks"] = payload.number_of_weeks

            # Recreate weeks
            current_weeks = await self.league_repo.list_league_weeks(league_id)
            for cw in current_weeks:
                await self.db.delete(cw)
            await self.db.flush()

            weeks_data = []
            for w in range(1, payload.number_of_weeks + 1):
                is_playoff = (w == payload.number_of_weeks)
                weeks_data.append({
                    "league_id": league.id,
                    "week_number": w,
                    "week_type": LeagueWeekType.PLAYOFFS if is_playoff else LeagueWeekType.REGULAR_SEASON,
                    "status": LeagueWeekStatus.PENDING,
                })
            await self.league_repo.create_league_weeks_bulk(weeks_data)

        league = await self.league_repo.update_league(league, **updates)
        await self.db.commit()
        resp = await self.get_league(club_id, league_id)
        try:
            await self._dispatch_league_lifecycle_event(resp)
        except Exception:
            pass
        return resp

    async def open_registration(self, club_id: uuid.UUID, league_id: uuid.UUID) -> LeagueResponse:
        league = await self._get_league_or_404(league_id, club_id=club_id)
        self._assert_status(
            league,
            [LeagueStatus.DRAFT, LeagueStatus.REGISTRATION_CLOSED],
            "open registration",
        )
        if not league.name or not league.name.strip():
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="League name is required before opening registration.")
        if (league.number_of_weeks or 0) < 2:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="League must have at least 2 weeks configured before opening registration.")
        if (league.max_teams or 0) < 2:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="League must allow at least 2 teams before opening registration.")

        now = datetime.now(timezone.utc)
        club_tz, _ = resolve_club_timezone(getattr(league, "club", None))
        reg_close_dt = resolve_boundary_instant(
            league.registration_close_at, club_tz, end_of_day_if_date_only=True
        )
        start_dt = resolve_boundary_instant(
            league.start_date, club_tz, end_of_day_if_date_only=False
        )
        end_dt = resolve_boundary_instant(
            league.end_date, club_tz, end_of_day_if_date_only=True
        )
        if end_dt is not None and end_dt <= now:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Cannot open registration: league end date has already passed.",
            )
        if start_dt is not None and start_dt <= now:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Cannot open registration: league has already started.",
            )
        if reg_close_dt is not None and reg_close_dt <= now:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Cannot open registration: registration deadline has already passed.",
            )

        was_draft = league.status == LeagueStatus.DRAFT
        if league.status == LeagueStatus.REGISTRATION_CLOSED:
            completed_matches = await self.league_repo.count_completed_league_matches(league_id)
            if completed_matches > 0:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Cannot reopen registration: league match results have already been recorded.",
                )
            teams_count = await self.league_repo.count_teams_by_league(league_id)
            if league.max_teams is not None and teams_count >= league.max_teams:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Cannot reopen registration: league has already reached full capacity.",
                )

        league = await self.league_repo.update_league(
            league,
            status=LeagueStatus.REGISTRATION_OPEN,
            registration_closed_manually=False,
        )
        await self.db.commit()
        resp = await self.get_league(club_id, league_id)
        try:
            await self._dispatch_league_lifecycle_event(
                resp,
                extra_event_type=EventType.LEAGUE_PUBLISHED if was_draft else None,
            )
        except Exception:
            pass
        return resp

    async def close_registration(self, club_id: uuid.UUID, league_id: uuid.UUID) -> LeagueResponse:
        league = await self._get_league_or_404(league_id, club_id=club_id)
        self._assert_status(league, [LeagueStatus.REGISTRATION_OPEN], "close registration")
        league = await self.league_repo.update_league(
            league,
            status=LeagueStatus.REGISTRATION_CLOSED,
            registration_closed_manually=True,
        )
        await self.db.commit()
        resp = await self.get_league(club_id, league_id)
        try:
            await self._dispatch_league_lifecycle_event(
                resp,
                extra_event_type=EventType.LEAGUE_REGISTRATION_CLOSED,
            )
        except Exception:
            pass
        return resp

    async def start_league(self, club_id: uuid.UUID, league_id: uuid.UUID) -> LeagueResponse:
        league = await self._get_league_or_404(league_id, club_id=club_id)
        self._assert_status(league, [LeagueStatus.REGISTRATION_CLOSED], "start league")

        teams = await self.league_repo.list_teams_by_league(league_id)
        min_teams = max(2, int(getattr(league, "min_teams", None) or 2))
        if len(teams) < 2 or (not getattr(league, "minimum_override", False) and len(teams) < min_teams):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=(
                    f"At least {min_teams if not getattr(league, 'minimum_override', False) else 2} teams required to start league "
                    f"(minimum participation not reached: {len(teams)}/{min_teams} teams)."
                ),
            )

        reg_matches = await self.league_repo.list_league_matches(
            league_id, stage=MatchStage.REGULAR_SEASON
        )
        if not reg_matches:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Cannot start league: regular season schedule has not been generated yet. Please generate schedule first.",
            )

        await self.league_repo.update_league(
            league,
            status=LeagueStatus.IN_PROGRESS,
            current_week=1,
            is_postponed=False,
        )

        week1 = await self.league_repo.get_league_week_by_number(league_id, 1)
        if week1 and week1.status == LeagueWeekStatus.PENDING:
            await self.league_repo.update_league_week(
                week1,
                status=LeagueWeekStatus.IN_PROGRESS,
            )

        await self.db.commit()
        resp = await self.get_league(club_id, league_id)
        try:
            await self._dispatch_league_lifecycle_event(
                resp,
                extra_event_type=EventType.LEAGUE_STARTED,
            )
        except Exception:
            pass
        return resp

    async def complete_league(
        self,
        club_id: uuid.UUID,
        league_id: uuid.UUID,
        *,
        actor: User | None = None,
    ) -> LeagueResponse:
        league = await self._get_league_or_404(league_id, club_id=club_id)
        if league.status == LeagueStatus.COMPLETED and getattr(league, "result_status", None) == ResultStatus.FINALIZED.value:
            return await self.get_league(club_id, league_id)
        self._assert_status(
            league,
            [LeagueStatus.IN_PROGRESS, LeagueStatus.PLAYOFFS, LeagueStatus.RESULTS_PENDING],
            "complete league",
        )

        validation = await validate_and_resolve_league_results(self.db, league)
        if not validation.is_valid or not validation.official_winner:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=validation.validation_error or "League results cannot be finalized yet.",
            )

        now_dt = datetime.now(timezone.utc)
        await self.league_repo.update_league(
            league,
            status=LeagueStatus.COMPLETED,
            champion_team_id=validation.champion_team_id,
            result_status=ResultStatus.FINALIZED.value,
            outcome_reason=OutcomeReason.ALL_MATCHES_FINALIZED.value,
            outcome_reason_message=None,
            winner_summary=validation.official_winner,
            runner_up_summary=validation.official_runner_up,
            finalized_at=now_dt,
            finalized_by_user_id=actor.id if actor else None,
            is_postponed=False,
        )

        # Mark all league weeks as completed
        weeks = await self.league_repo.list_league_weeks(league_id)
        for w in weeks:
            if w.status != LeagueWeekStatus.COMPLETED:
                await self.league_repo.update_league_week(w, status=LeagueWeekStatus.COMPLETED)

        if actor is not None:
            await record_platform_audit_event(
                self.db,
                actor=actor,
                action="league.results_finalized",
                entity_type="league",
                entity_id=league.id,
                entity_name=league.name,
                details={
                    "club_id": str(club_id),
                    "status": LeagueStatus.COMPLETED.value,
                    "result_status": ResultStatus.FINALIZED.value,
                    "official_winner": validation.official_winner,
                    "official_runner_up": validation.official_runner_up,
                },
            )

        await self.db.commit()
        resp = await self.get_league(club_id, league_id)
        try:
            await self._dispatch_league_lifecycle_event(
                resp,
                extra_event_type=EventType.LEAGUE_COMPLETED,
            )
        except Exception:
            pass
        return resp

    async def cancel_league(
        self,
        club_id: uuid.UUID,
        league_id: uuid.UUID,
        *,
        reason: str | None = None,
        actor: User | None = None,
    ) -> LeagueResponse:
        league = await self._get_league_or_404(league_id, club_id=club_id)
        if league.status in (LeagueStatus.COMPLETED, LeagueStatus.CANCELLED, LeagueStatus.NOT_CONDUCTED):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Cannot cancel a league that is already {league.status.value}.",
            )
        now_dt = datetime.now(timezone.utc)
        clean_reason = reason.strip() if reason and reason.strip() else None
        prev_status = league.status.value
        league = await self.league_repo.update_league(
            league,
            status=LeagueStatus.CANCELLED,
            is_postponed=False,
            cancelled_at=now_dt,
            cancelled_by_user_id=actor.id if actor else None,
            cancellation_reason=clean_reason,
            outcome_reason=OutcomeReason.ORGANIZER_CANCELLED.value,
            outcome_reason_message=clean_reason,
            result_status=ResultStatus.NOT_AVAILABLE.value,
            winner_summary=None,
            runner_up_summary=None,
            champion_team_id=None,
            finalized_at=None,
        )

        # Refund all canonical payments for this league
        from sqlalchemy import select
        from app.models.payment import Payment, PaymentStatus
        stmt = select(Payment).where(
            Payment.league_id == league_id,
            Payment.status.in_([PaymentStatus.SUCCEEDED, PaymentStatus.PENDING]),
        )
        league_pmts = (await self.db.execute(stmt)).scalars().all()
        for pmt in league_pmts:
            if pmt.status == PaymentStatus.SUCCEEDED:
                pmt.status = PaymentStatus.REFUNDED
                pmt.refunded_amount = pmt.amount
                pmt.refund_reason = clean_reason or "League cancelled by club"
                pmt.refunded_at = now_dt
            else:
                pmt.status = PaymentStatus.CANCELLED
                pmt.cancelled_at = now_dt
            pmt.updated_at = now_dt
        await self.db.flush()

        if actor is not None:
            await record_platform_audit_event(
                self.db,
                actor=actor,
                action="league.cancelled",
                entity_type="league",
                entity_id=league.id,
                entity_name=league.name,
                reason=clean_reason,
                details={
                    "club_id": str(club_id),
                    "before_status": prev_status,
                    "status": LeagueStatus.CANCELLED.value,
                    "outcome_reason": OutcomeReason.ORGANIZER_CANCELLED.value,
                    "cancellation_reason": clean_reason,
                },
            )

        await self.db.commit()
        resp = await self.get_league(club_id, league_id)
        try:
            await self._dispatch_league_lifecycle_event(
                resp,
                extra_event_type=EventType.LEAGUE_CANCELLED,
            )
        except Exception:
            pass
        return resp

    async def postpone_league(
        self,
        club_id: uuid.UUID,
        league_id: uuid.UUID,
        payload: LeaguePostponeRequest,
        *,
        actor: User | None = None,
    ) -> LeagueResponse:
        """Postpone a league to a revised schedule without falsely auto-completing on old dates."""
        league = await self._get_league_or_404(league_id, club_id=club_id)
        if league.status in (LeagueStatus.COMPLETED, LeagueStatus.CANCELLED, LeagueStatus.NOT_CONDUCTED):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Cannot postpone a league in '{league.status.value}' state.",
            )

        now = datetime.now(timezone.utc)
        new_start = normalize_utc(payload.start_date)
        new_end = normalize_utc(payload.end_date) if payload.end_date is not None else normalize_utc(league.end_date)
        new_reg_open = (
            normalize_utc(payload.registration_open_at)
            if payload.registration_open_at is not None
            else normalize_utc(league.registration_open_at)
        )
        new_reg_close = (
            normalize_utc(payload.registration_close_at)
            if payload.registration_close_at is not None
            else normalize_utc(league.registration_close_at)
        )
        assert new_start is not None

        if new_end is not None and new_start > new_end:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Revised start_date must be before or equal to end_date.",
            )
        club_tz, _ = resolve_club_timezone(getattr(league, "club", None))
        resolved_start = resolve_boundary_instant(new_start, club_tz, end_of_day_if_date_only=False)
        resolved_end = (
            resolve_boundary_instant(new_end, club_tz, end_of_day_if_date_only=True)
            if new_end is not None
            else None
        )
        if resolved_start and resolved_start <= now:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Revised start_date must be in the future when postponing.",
            )
        if resolved_end and resolved_end <= now:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Revised end_date must be in the future.",
            )
        if new_reg_open and new_reg_close and new_reg_open > new_reg_close:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="registration_open_at must be before or equal to registration_close_at.",
            )
        if new_reg_close and new_reg_close > new_start:
            new_reg_close = new_start

        next_status = league.status
        next_manual_close = league.registration_closed_manually
        if payload.reopen_registration:
            completed_matches = await self.league_repo.count_completed_league_matches(league_id)
            if completed_matches > 0:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Cannot reopen registration when match results have already been recorded.",
                )
            resolved_reg_close = resolve_boundary_instant(
                new_reg_close, club_tz, end_of_day_if_date_only=True
            )
            if resolved_reg_close and resolved_reg_close <= now:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Cannot reopen registration: revised registration_close_at must be in the future.",
                )
            teams_count = await self.league_repo.count_teams_by_league(league_id)
            if league.max_teams is not None and teams_count >= league.max_teams:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Cannot reopen registration: league has reached full capacity.",
                )
            next_status = LeagueStatus.REGISTRATION_OPEN
            next_manual_close = False
        elif league.status in (LeagueStatus.IN_PROGRESS, LeagueStatus.PLAYOFFS):
            next_status = LeagueStatus.REGISTRATION_CLOSED

        clean_postpone_reason = (
            payload.reason.strip() if payload.reason and payload.reason.strip() else None
        )
        orig_start = getattr(league, "original_start_date", None) or league.start_date
        orig_end = getattr(league, "original_end_date", None) or league.end_date
        await self.league_repo.update_league(
            league,
            status=next_status,
            original_start_date=orig_start,
            original_end_date=orig_end,
            start_date=new_start,
            end_date=new_end,
            registration_open_at=new_reg_open,
            registration_close_at=new_reg_close,
            is_postponed=True,
            postponed_reason=clean_postpone_reason,
            postponed_at=now,
            outcome_reason=OutcomeReason.ORGANIZER_POSTPONED.value,
            outcome_reason_message=clean_postpone_reason,
            registration_closed_manually=next_manual_close,
        )
        if actor is not None:
            await record_platform_audit_event(
                self.db,
                actor=actor,
                action="league.postponed",
                entity_type="league",
                entity_id=league.id,
                entity_name=league.name,
                reason=clean_postpone_reason,
                details={
                    "club_id": str(club_id),
                    "start_date": new_start.isoformat() if new_start else None,
                    "end_date": new_end.isoformat() if new_end else None,
                    "postponed_reason": clean_postpone_reason,
                },
            )
        await self.db.commit()
        resp = await self.get_league(club_id, league_id)
        try:
            await self._dispatch_league_lifecycle_event(
                resp,
                extra_event_type=EventType.LEAGUE_POSTPONED,
            )
        except Exception:
            pass
        return resp

    async def override_minimum_participation(
        self,
        club_id: uuid.UUID,
        league_id: uuid.UUID,
        payload: MinimumOverrideRequest,
        *,
        actor: User | None = None,
    ) -> LeagueResponse:
        """Explicitly approve starting/scheduling a league below configured minimum teams with mandatory audit reason."""
        league = await self._get_league_or_404(league_id, club_id=club_id)
        if league.status in (LeagueStatus.COMPLETED, LeagueStatus.CANCELLED, LeagueStatus.NOT_CONDUCTED):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Cannot override minimum participation when league is '{league.status.value}'.",
            )
        teams = await self.league_repo.list_teams_by_league(league_id)
        if len(teams) < 2:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Cannot override below 2 teams; at least 2 teams are physically required to form a match.",
            )
        now_dt = datetime.now(timezone.utc)
        reason_text = payload.reason.strip()
        await self.league_repo.update_league(
            league,
            minimum_override=True,
            minimum_override_reason=reason_text,
            minimum_override_by_user_id=actor.id if actor else None,
            minimum_override_at=now_dt,
        )
        if actor is not None:
            await record_platform_audit_event(
                self.db,
                actor=actor,
                action="league.minimum_override",
                entity_type="league",
                entity_id=league.id,
                entity_name=league.name,
                reason=reason_text,
                details={
                    "club_id": str(club_id),
                    "minimum_override": True,
                    "minimum_override_reason": reason_text,
                    "teams_count": len(teams),
                },
            )
        await self.db.commit()
        resp = await self.get_league(club_id, league_id)
        try:
            await self._dispatch_league_lifecycle_event(resp)
        except Exception:
            pass
        return resp

    # ─── Team Management ──────────────────────────────────────────────────────

    async def create_team(
        self,
        club_id: uuid.UUID,
        league_id: uuid.UUID,
        payload: LeagueTeamCreateRequest,
    ) -> LeagueTeamResponse:
        league = await self._get_league_or_404(league_id, club_id=club_id)
        self._assert_status(
            league,
            [LeagueStatus.DRAFT, LeagueStatus.REGISTRATION_OPEN, LeagueStatus.REGISTRATION_CLOSED],
            "create team",
        )

        name = payload.name.strip()
        existing = await self.league_repo.get_team_by_name(league_id, name)
        if existing:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"A team named '{name}' already exists in this league.",
            )

        # Validate team size
        guest_inputs = list(payload.guest_members or [])
        total_members = len(payload.member_player_membership_ids) + len(guest_inputs)
        if total_members != league.team_size:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Team must have exactly {league.team_size} members (got {total_members}).",
            )

        # Validate duplicate player members
        if len(set(payload.member_player_membership_ids)) != len(payload.member_player_membership_ids):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="A team cannot contain duplicate players.",
            )

        members_data: list[dict[str, Any]] = []
        seen_user_ids: set[uuid.UUID] = set()

        # Validate membership existence, club ownership, and active status
        for pm_id in payload.member_player_membership_ids:
            pm = await self.member_repo.get_by_id(pm_id)
            if not pm or pm.club_id != club_id or pm.status != PlayerMembershipStatus.ACTIVE:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Player membership {pm_id} is not an active member of this club.",
                )

            # Validate player not already in another team in this league
            already_team = await self.league_repo.find_player_team_in_league(league_id, pm_id)
            if already_team:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Player is already a member of team '{already_team.name}' in this league.",
                )
            seen_user_ids.add(pm.user_id)
            members_data.append({
                "player_membership_id": pm_id,
                "user_id": pm.user_id,
                "guest_name": None,
                "registration_snapshot": None,
            })

        if guest_inputs:
            from app.services.identity_matching import resolve_partner_identity
            for gm in guest_inputs:
                matched = await resolve_partner_identity(
                    self.db,
                    club_id=club_id,
                    partner_email=gm.email,
                    partner_phone=gm.phone,
                    partner_phone_country_code=gm.phone_country_code,
                )
                if matched.club_membership is not None:
                    g_pm = matched.club_membership
                    if g_pm.user_id in seen_user_ids:
                        raise HTTPException(
                            status_code=status.HTTP_400_BAD_REQUEST,
                            detail="A team cannot contain duplicate players.",
                        )
                    already_team = await self.league_repo.find_player_team_in_league(league_id, g_pm.id)
                    if already_team:
                        raise HTTPException(
                            status_code=status.HTTP_400_BAD_REQUEST,
                            detail=f"Player is already a member of team '{already_team.name}' in this league.",
                        )
                    seen_user_ids.add(g_pm.user_id)
                    members_data.append({
                        "player_membership_id": g_pm.id,
                        "user_id": g_pm.user_id,
                        "guest_name": None,
                        "registration_snapshot": {"is_guest": False},
                    })
                else:
                    linked_uid = matched.user.id if matched.user else None
                    if linked_uid:
                        if linked_uid in seen_user_ids:
                            raise HTTPException(
                                status_code=status.HTTP_400_BAD_REQUEST,
                                detail="A team cannot contain duplicate players.",
                            )
                        dup_team = await self.league_repo.find_user_team_in_league(league_id, linked_uid)
                        if dup_team:
                            raise HTTPException(
                                status_code=status.HTTP_400_BAD_REQUEST,
                                detail=f"Player is already a member of team '{dup_team.name}' in this league.",
                            )
                        seen_user_ids.add(linked_uid)
                    clean_g_name = gm.full_name.strip()
                    g_email = matched.normalized_email or (matched.user.email if matched.user else None)
                    g_phone = matched.parsed_phone.e164 if matched.parsed_phone else (matched.user.phone_e164 if matched.user else None)
                    members_data.append({
                        "player_membership_id": None,
                        "user_id": linked_uid,
                        "guest_name": clean_g_name,
                        "registration_snapshot": {
                            "full_name": clean_g_name,
                            "display_name": clean_g_name,
                            "email": g_email,
                            "phone": g_phone,
                            "gender": gm.gender,
                            "skill_rating": gm.skill_rating,
                            "is_guest": True,
                            **({"linked_user_id": str(linked_uid)} if linked_uid else {}),
                        },
                    })

        team = await self.league_repo.create_team(
            league_id=league_id,
            name=name,
            members_data=members_data,
            seed=payload.seed,
        )
        await self.db.commit()
        return self._format_team_response(team)

    async def list_teams(
        self,
        club_id: uuid.UUID | None,
        league_id: uuid.UUID,
        *,
        current_user: User | None = None,
    ) -> list[LeagueTeamResponse]:
        _, is_staff = await self._get_readable_league(
            league_id, club_id=club_id, current_user=current_user, allow_public_discovery=True
        )
        teams = await self.league_repo.list_teams_by_league(league_id)
        return [self._format_team_response(t, include_pii=is_staff) for t in teams]

    async def get_team(
        self,
        club_id: uuid.UUID | None,
        league_id: uuid.UUID,
        team_id: uuid.UUID,
        *,
        current_user: User | None = None,
    ) -> LeagueTeamResponse:
        _, is_staff = await self._get_readable_league(
            league_id, club_id=club_id, current_user=current_user, allow_public_discovery=True
        )
        team = await self.league_repo.get_team_by_id(team_id, league_id=league_id)
        if not team:
            raise HTTPException(status_code=404, detail="Team not found in this league.")
        return self._format_team_response(team, include_pii=is_staff)

    async def update_team(
        self,
        club_id: uuid.UUID,
        league_id: uuid.UUID,
        team_id: uuid.UUID,
        payload: LeagueTeamUpdateRequest,
    ) -> LeagueTeamResponse:
        league = await self._get_league_or_404(league_id, club_id=club_id)
        self._assert_status(
            league,
            [LeagueStatus.DRAFT, LeagueStatus.REGISTRATION_OPEN, LeagueStatus.REGISTRATION_CLOSED],
            "update team",
        )
        team = await self.league_repo.get_team_by_id(team_id, league_id=league_id)
        if not team:
            raise HTTPException(status_code=404, detail="Team not found in this league.")

        updates: dict[str, Any] = {}
        if payload.name is not None:
            name = payload.name.strip()
            existing = await self.league_repo.get_team_by_name(league_id, name)
            if existing and existing.id != team_id:
                raise HTTPException(status_code=400, detail=f"Team '{name}' already exists.")
            updates["name"] = name
        if payload.seed is not None:
            updates["seed"] = payload.seed

        if payload.member_player_membership_ids is not None or payload.guest_members is not None:
            matches_count = await self.league_repo.count_all_league_matches(league_id)
            if matches_count > 0:
                raise HTTPException(status_code=400, detail="Cannot reassign team members after schedule generation.")
            pm_ids = list(payload.member_player_membership_ids or [])
            guest_inputs = list(payload.guest_members or [])
            if len(pm_ids) + len(guest_inputs) != league.team_size:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Team must have exactly {league.team_size} members.",
                )
            if len(set(pm_ids)) != len(pm_ids):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="A team cannot contain duplicate players.",
                )
            new_members: list[TeamMember] = []
            seen_uids: set[uuid.UUID] = set()
            for pm_id in pm_ids:
                pm = await self.member_repo.get_by_id(pm_id)
                if not pm or pm.club_id != club_id or pm.status != PlayerMembershipStatus.ACTIVE:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail=f"Player membership {pm_id} is not an active member of this club.",
                    )
                already_team = await self.league_repo.find_player_team_in_league(league_id, pm_id)
                if already_team and already_team.id != team_id:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail=f"Player is already a member of team '{already_team.name}' in this league.",
                    )
                seen_uids.add(pm.user_id)
                new_members.append(TeamMember(team_id=team.id, player_membership_id=pm_id, user_id=pm.user_id))
            if guest_inputs:
                from app.services.identity_matching import resolve_partner_identity
                for gm in guest_inputs:
                    matched = await resolve_partner_identity(
                        self.db,
                        club_id=club_id,
                        partner_email=gm.email,
                        partner_phone=gm.phone,
                        partner_phone_country_code=gm.phone_country_code,
                    )
                    if matched.club_membership is not None:
                        g_pm = matched.club_membership
                        if g_pm.user_id in seen_uids:
                            raise HTTPException(status_code=400, detail="A team cannot contain duplicate players.")
                        already_team = await self.league_repo.find_player_team_in_league(league_id, g_pm.id)
                        if already_team and already_team.id != team_id:
                            raise HTTPException(status_code=400, detail=f"Player is already a member of team '{already_team.name}' in this league.")
                        seen_uids.add(g_pm.user_id)
                        new_members.append(TeamMember(team_id=team.id, player_membership_id=g_pm.id, user_id=g_pm.user_id, registration_snapshot={"is_guest": False}))
                    else:
                        linked_uid = matched.user.id if matched.user else None
                        if linked_uid:
                            if linked_uid in seen_uids:
                                raise HTTPException(status_code=400, detail="A team cannot contain duplicate players.")
                            dup_team = await self.league_repo.find_user_team_in_league(league_id, linked_uid)
                            if dup_team and dup_team.id != team_id:
                                raise HTTPException(status_code=400, detail=f"Player is already a member of team '{dup_team.name}' in this league.")
                            seen_uids.add(linked_uid)
                        clean_g_name = gm.full_name.strip()
                        g_email = matched.normalized_email or (matched.user.email if matched.user else None)
                        g_phone = matched.parsed_phone.e164 if matched.parsed_phone else (matched.user.phone_e164 if matched.user else None)
                        new_members.append(
                            TeamMember(
                                team_id=team.id,
                                player_membership_id=None,
                                user_id=linked_uid,
                                guest_name=clean_g_name,
                                registration_snapshot={
                                    "full_name": clean_g_name,
                                    "display_name": clean_g_name,
                                    "email": g_email,
                                    "phone": g_phone,
                                    "gender": gm.gender,
                                    "skill_rating": gm.skill_rating,
                                    "is_guest": True,
                                    **({"linked_user_id": str(linked_uid)} if linked_uid else {}),
                                },
                            )
                        )
            for existing_tm in list(team.members or []):
                await self.db.delete(existing_tm)
            await self.db.flush()
            self.db.add_all(new_members)
            await self.db.flush()

        team = await self.league_repo.update_team(team, **updates)
        await self.db.commit()
        refreshed = await self.league_repo.get_team_by_id(team_id, league_id=league_id)
        return self._format_team_response(refreshed or team)

    async def delete_team(
        self,
        club_id: uuid.UUID,
        league_id: uuid.UUID,
        team_id: uuid.UUID,
    ) -> None:
        league = await self._get_league_or_404(league_id, club_id=club_id)
        self._assert_status(
            league,
            [LeagueStatus.DRAFT, LeagueStatus.REGISTRATION_OPEN, LeagueStatus.REGISTRATION_CLOSED],
            "delete team",
        )
        team = await self.league_repo.get_team_by_id(team_id, league_id=league_id)
        if not team:
            raise HTTPException(status_code=404, detail="Team not found in this league.")

        matches_count = await self.league_repo.count_all_league_matches(league_id)
        if matches_count > 0:
            raise HTTPException(status_code=400, detail="Cannot delete team after schedule generation.")

        await self.league_repo.delete_team(team)
        await self.db.commit()

    async def get_player_team(
        self,
        league_id: uuid.UUID,
        player_membership_id: uuid.UUID,
    ) -> LeagueTeamResponse | None:
        team = await self.league_repo.find_player_team_in_league(league_id, player_membership_id)
        if not team:
            return None
        return self._format_team_response(team)

    def _format_team_response(self, team: Team, *, include_pii: bool = True) -> LeagueTeamResponse:
        members = []
        skill_ratings: list[float] = []
        for m in team.members:
            snap = getattr(m, "registration_snapshot", None) or {}
            is_guest = m.player_membership_id is None
            u = (m.player_membership.user if (m.player_membership and m.player_membership.user) else None) or getattr(m, "user", None)
            prof = getattr(u, "player_profile", None) if u else None
            resolved_uid = (m.player_membership.user_id if m.player_membership else None) or m.user_id

            full_name = snap.get("full_name") or (u.full_name if u else None) or m.guest_name
            first_name = snap.get("first_name") or (prof.first_name if prof else None)
            last_name = snap.get("last_name") or (prof.last_name if prof else None)
            disp_name = (
                snap.get("display_name")
                or snap.get("full_name")
                or (prof.display_name if prof else None)
                or (u.full_name if u else None)
                or m.guest_name
            )
            email = (snap.get("email") or (u.email if u else None)) if include_pii else None
            phone = (snap.get("phone") or (prof.phone if prof else None) or (u.phone_e164 if u else None)) if include_pii else None
            gender = snap.get("gender") or (prof.gender if prof else None)
            dob_val = (snap.get("date_of_birth") or (prof.date_of_birth.isoformat() if (prof and prof.date_of_birth) else None)) if include_pii else None
            age_val = snap.get("age")
            if age_val is None and prof and prof.date_of_birth is not None:
                age_val = calculate_age_from_dob(prof.date_of_birth)

            rating: float | None = (
                float(snap["skill_rating"]) if snap.get("skill_rating") is not None else None
            )
            if rating is None and prof and prof.skill_rating is not None:
                rating = float(prof.skill_rating)

            skill_rating_source = snap.get("skill_rating_source")
            if not skill_rating_source and rating is not None:
                skill_rating_source = "entered_during_registration" if is_guest else "verified_profile"

            if rating is not None:
                skill_ratings.append(rating)

            members.append(
                LeagueTeamMemberResponse(
                    id=m.id,
                    player_membership_id=m.player_membership_id,
                    user_id=resolved_uid,
                    display_name=disp_name,
                    full_name=full_name,
                    first_name=first_name,
                    last_name=last_name,
                    email=email,
                    phone=phone,
                    gender=gender,
                    age=age_val,
                    date_of_birth=dob_val,
                    is_guest=is_guest,
                    skill_rating=round(rating, 1) if rating is not None else None,
                    skill_rating_source=skill_rating_source,
                )
            )

        avg_skill = round(sum(skill_ratings) / len(skill_ratings), 1) if skill_ratings else None
        return LeagueTeamResponse(
            id=team.id,
            league_id=team.league_id,
            name=team.name,
            seed=team.seed,
            avg_skill_level=avg_skill,
            members=members,
            created_at=team.created_at,
        )

    # ─── Regular Season Scheduling ────────────────────────────────────────────

    async def generate_schedule(
        self,
        club_id: uuid.UUID,
        league_id: uuid.UUID,
        force: bool = False,
    ) -> list[LeagueWeekResponse]:
        """
        Generate regular-season round-robin schedule for all configured regular-season weeks.
        Does NOT generate playoff matches (playoffs are managed separately).
        Does NOT transition league status to IN_PROGRESS (the manager uses Start League).
        """
        league = await self._get_league_or_404(league_id, club_id=club_id)
        self._assert_status(
            league,
            [LeagueStatus.REGISTRATION_CLOSED, LeagueStatus.IN_PROGRESS],
            "generate schedule",
        )

        existing_matches = await self.league_repo.list_league_matches(
            league_id, stage=MatchStage.REGULAR_SEASON
        )
        if existing_matches:
            # Check if any matches have recorded scores / completed
            has_completed = any(
                m.status == MatchStatus.COMPLETED or m.score_a is not None or m.score_b is not None
                for m in existing_matches
            )
            if has_completed:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Cannot regenerate schedule: regular season match scores have already been recorded. Completed results must be preserved.",
                )
            if not force:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="Schedule already generated for this league. Confirm regeneration to overwrite existing unplayed fixtures.",
                )
            # Safe regeneration requested: remove unplayed regular-season matches
            await self.league_repo.delete_league_matches_by_stage(league_id, MatchStage.REGULAR_SEASON)

        teams = await self.league_repo.list_teams_by_league(league_id)
        min_teams = max(2, int(getattr(league, "min_teams", None) or 2))
        if len(teams) < 2 or (not getattr(league, "minimum_override", False) and len(teams) < min_teams):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=(
                    f"Minimum participation not reached ({len(teams)}/{min_teams} teams required). "
                    "Register more teams or record an explicit minimum-participation override first."
                ),
            )

        if league.playoff_team_count > len(teams):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Playoff team count ({league.playoff_team_count}) cannot exceed registered teams ({len(teams)}).",
            )

        team_dicts = [{"id": t.id, "name": t.name, "seed": t.seed} for t in teams]
        reg_weeks = (
            league.number_of_weeks - 1
            if (league.playoff_team_count and league.playoff_team_count > 0)
            else league.number_of_weeks
        )
        if reg_weeks < 1:
            reg_weeks = 1

        try:
            match_slots = self.engine.generate_regular_season_schedule(team_dicts, reg_weeks)
        except LeagueConfigurationError as e:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e)) from e

        # Map week_number to LeagueWeek id
        weeks = await self.league_repo.list_league_weeks(league_id)
        week_by_number = {w.week_number: w for w in weeks}

        matches_data = []
        for slot in match_slots:
            lw = week_by_number.get(slot.week_number)
            if not lw:
                continue
            matches_data.append({
                "league_id": league_id,
                "league_week_id": lw.id,
                "stage": MatchStage.REGULAR_SEASON,
                "round_number": slot.week_number,
                "match_number": slot.match_number,
                "team_a_id": slot.team_a_id,
                "team_b_id": slot.team_b_id,
                "status": MatchStatus.PENDING,
            })

        await self.league_repo.create_matches_bulk(matches_data)

        # Note: We do NOT auto-transition league to IN_PROGRESS here.
        # Schedule preparation can happen before the first match, and the manager
        # uses the Start League action to begin play.

        await self.db.commit()
        try:
            await dispatch_event(
                event_type=EventType.LEAGUE_UPDATED,
                data={
                    "id": str(league_id),
                    "league_id": str(league_id),
                    "club_id": str(club_id),
                    "schedule_generated": True,
                },
                club_id=club_id,
            )
        except Exception:
            pass
        return await self.list_weeks(club_id, league_id)

    # ─── Weeks & Matches ──────────────────────────────────────────────────────

    async def list_weeks(
        self,
        club_id: uuid.UUID | None,
        league_id: uuid.UUID,
        *,
        current_user: User | None = None,
    ) -> list[LeagueWeekResponse]:
        await self._get_readable_league(
            league_id, club_id=club_id, current_user=current_user, allow_public_discovery=True
        )
        weeks = await self.league_repo.list_league_weeks(league_id)
        matches = await self.league_repo.list_league_matches(league_id)

        matches_by_week: dict[uuid.UUID, list[LeagueMatchResponse]] = {}
        for m in matches:
            if m.league_week_id:
                matches_by_week.setdefault(m.league_week_id, []).append(self._format_match_response(m))

        resp = []
        for w in weeks:
            resp.append(
                LeagueWeekResponse(
                    id=w.id,
                    league_id=w.league_id,
                    week_number=w.week_number,
                    week_type=w.week_type,
                    status=w.status,
                    start_date=w.start_date,
                    end_date=w.end_date,
                    matches=matches_by_week.get(w.id, []),
                )
            )
        return resp

    async def get_week(
        self,
        club_id: uuid.UUID | None,
        league_id: uuid.UUID,
        week_number: int,
        *,
        current_user: User | None = None,
    ) -> LeagueWeekResponse:
        await self._get_readable_league(
            league_id, club_id=club_id, current_user=current_user, allow_public_discovery=True
        )
        lw = await self.league_repo.get_league_week_by_number(league_id, week_number)
        if not lw:
            raise HTTPException(status_code=404, detail=f"Week {week_number} not found.")

        matches = await self.league_repo.list_league_matches(league_id, week_id=lw.id)
        return LeagueWeekResponse(
            id=lw.id,
            league_id=lw.league_id,
            week_number=lw.week_number,
            week_type=lw.week_type,
            status=lw.status,
            start_date=lw.start_date,
            end_date=lw.end_date,
            matches=[self._format_match_response(m) for m in matches],
        )

    async def update_week(
        self,
        club_id: uuid.UUID | None,
        league_id: uuid.UUID,
        week_number: int,
        payload: LeagueWeekUpdateRequest,
    ) -> LeagueWeekResponse:
        await self._get_league_or_404(league_id, club_id=club_id)
        lw = await self.league_repo.get_league_week_by_number(league_id, week_number)
        if not lw:
            raise HTTPException(status_code=404, detail=f"Week {week_number} not found.")

        updates: dict[str, Any] = {}
        if payload.start_date is not None:
            updates["start_date"] = payload.start_date
        if payload.end_date is not None:
            updates["end_date"] = payload.end_date

        if updates:
            await self.league_repo.update_league_week(lw, **updates)
            await self.db.commit()

        return await self.get_week(club_id, league_id, week_number)

    async def list_matches(
        self,
        club_id: uuid.UUID | None,
        league_id: uuid.UUID,
        week_number: int | None = None,
        week_id: uuid.UUID | None = None,
        stage: MatchStage | None = None,
        *,
        current_user: User | None = None,
    ) -> list[LeagueMatchResponse]:
        await self._get_readable_league(
            league_id, club_id=club_id, current_user=current_user, allow_public_discovery=True
        )
        target_week_id = week_id
        if target_week_id is None and week_number is not None:
            lw = await self.league_repo.get_league_week_by_number(league_id, week_number)
            if not lw:
                return []
            target_week_id = lw.id
        matches = await self.league_repo.list_league_matches(league_id, week_id=target_week_id, stage=stage)
        return [self._format_match_response(m) for m in matches]

    def _format_match_response(self, m: Match) -> LeagueMatchResponse:
        team_a_name = m.team_a.name if m.team_a else None
        team_b_name = m.team_b.name if m.team_b else None
        winner_name = m.winner_team.name if m.winner_team else None
        week_num = m.league_week.week_number if m.league_week else m.round_number
        is_bye = bool(m.status == MatchStatus.COMPLETED and m.score_a is None and m.score_b is None)

        team_a_members: list[str] = []
        if m.team_a and hasattr(m.team_a, "members") and m.team_a.members:
            for member in m.team_a.members:
                name = None
                if member.player_membership and member.player_membership.user:
                    name = member.player_membership.user.full_name or "Player"
                elif member.guest_name:
                    name = member.guest_name
                if name:
                    team_a_members.append(name)

        team_b_members: list[str] = []
        if m.team_b and hasattr(m.team_b, "members") and m.team_b.members:
            for member in m.team_b.members:
                name = None
                if member.player_membership and member.player_membership.user:
                    name = member.player_membership.user.full_name or "Player"
                elif member.guest_name:
                    name = member.guest_name
                if name:
                    team_b_members.append(name)

        return LeagueMatchResponse(
            id=m.id,
            league_id=m.league_id,
            league_week_id=m.league_week_id,
            week_number=week_num,
            round_number=m.round_number,
            match_number=m.match_number,
            stage=m.stage,
            bracket_round=m.bracket_round,
            bracket_position=m.bracket_position,
            team_a_id=m.team_a_id,
            team_b_id=m.team_b_id,
            team_a_name=team_a_name,
            team_b_name=team_b_name,
            team_a_members=team_a_members,
            team_b_members=team_b_members,
            score_a=m.score_a,
            score_b=m.score_b,
            status=m.status,
            winner_team_id=m.winner_team_id,
            winner_team_name=winner_name,
            completed_at=m.completed_at,
            is_bye=is_bye,
            court_id=m.court_id,
            court_number=m.court.court_number if m.court else None,
            court_name=(
                (m.court.display_name or m.court.name or (f"Court {m.court.court_number}" if m.court.court_number else None))
                if m.court
                else None
            ),
            scheduled_start_at=m.scheduled_start_at,
            scheduled_end_at=m.scheduled_end_at,
        )

    # ─── Match Scoring & Result Correction ────────────────────────────────────

    async def record_match_result(
        self,
        club_id: uuid.UUID,
        league_id: uuid.UUID,
        match_id: uuid.UUID,
        score_a: int,
        score_b: int,
    ) -> LeagueMatchResponse:
        """Record score for a pending match with validation and auto-advancement."""
        league = await self._get_league_or_404(league_id, club_id=club_id)
        match = await self.league_repo.get_match_by_id(match_id, league_id=league_id)
        if not match:
            raise HTTPException(status_code=404, detail="Match not found in this league.")

        # Guard: check lock if regular season
        if match.stage == MatchStage.REGULAR_SEASON:
            if league.status in (LeagueStatus.PLAYOFFS, LeagueStatus.COMPLETED):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Regular season results are locked once playoffs begin.",
                )

        if match.status != MatchStatus.PENDING:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Score already recorded. Use correct-score to modify.",
            )

        if not match.team_a_id or not match.team_b_id:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Cannot record scores on matches with unassigned teams.",
            )

        # Validate score (first to 11, win by 2)
        rules = league.scoring_rules or {"target_score": 11, "win_by": 2}
        target = rules.get("target_score", 11)
        win_by = rules.get("win_by", 2)
        try:
            winner_side = validate_score(score_a, score_b, target_score=target, win_by=win_by)
        except ScoreValidationError as e:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(e)) from e

        winner_id = match.team_a_id if winner_side == "a" else match.team_b_id

        # Update match
        now = datetime.now(timezone.utc)
        await self.league_repo.update_match(
            match,
            score_a=score_a,
            score_b=score_b,
            winner_team_id=winner_id,
            status=MatchStatus.COMPLETED,
            completed_at=now,
        )

        # Handle post-scoring logic depending on stage
        if match.stage == MatchStage.REGULAR_SEASON:
            await self._handle_regular_season_match_scored(league, match)
        elif match.stage == MatchStage.PLAYOFFS:
            await self._handle_playoff_match_scored(league, match, winner_id)

        await self.db.commit()
        try:
            score_evt_payload = {
                "id": str(league_id),
                "league_id": str(league_id),
                "match_id": str(match_id),
                "club_id": str(club_id),
                "score_a": score_a,
                "score_b": score_b,
                "status": league.status.value,
                "competition_status": "completed" if league.status == LeagueStatus.COMPLETED else "in_progress",
                "registration_status": "closed" if league.status in (LeagueStatus.IN_PROGRESS, LeagueStatus.PLAYOFFS, LeagueStatus.COMPLETED) else None,
                "is_registration_open": False if league.status in (LeagueStatus.IN_PROGRESS, LeagueStatus.PLAYOFFS, LeagueStatus.COMPLETED) else None,
            }
            await dispatch_event(
                event_type=EventType.LEAGUE_STANDINGS_UPDATED,
                data=score_evt_payload,
                club_id=club_id,
            )
            if league.status == LeagueStatus.COMPLETED:
                await dispatch_event(
                    event_type=EventType.LEAGUE_COMPLETED,
                    data=score_evt_payload,
                    club_id=club_id,
                )
            await dispatch_event(
                event_type=EventType.LEAGUE_UPDATED,
                data=score_evt_payload,
                club_id=club_id,
            )
        except Exception:
            pass
        updated_match = await self.league_repo.get_match_by_id(match_id, league_id=league_id)
        return self._format_match_response(updated_match)

    async def correct_match_result(
        self,
        club_id: uuid.UUID,
        league_id: uuid.UUID,
        match_id: uuid.UUID,
        score_a: int,
        score_b: int,
    ) -> LeagueMatchResponse:
        """Safely correct score on an already completed match."""
        league = await self._get_league_or_404(league_id, club_id=club_id)
        match = await self.league_repo.get_match_by_id(match_id, league_id=league_id)
        if not match:
            raise HTTPException(status_code=404, detail="Match not found in this league.")

        if match.status != MatchStatus.COMPLETED:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Cannot correct result: match is not completed.",
            )

        # Guard: cannot modify regular season if playoffs have begun
        if match.stage == MatchStage.REGULAR_SEASON:
            if league.status in (LeagueStatus.PLAYOFFS, LeagueStatus.COMPLETED):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Regular season results are locked once playoffs begin.",
                )
        elif match.stage == MatchStage.PLAYOFFS:
            # Playoff correction safety: check downstream match
            if match.next_match_id:
                next_m = await self.league_repo.get_match_by_id(match.next_match_id, league_id=league_id)
                if next_m and next_m.status == MatchStatus.COMPLETED:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="Cannot correct playoff match result: the downstream match has already been completed.",
                    )

        # Validate score
        rules = league.scoring_rules or {"target_score": 11, "win_by": 2}
        target = rules.get("target_score", 11)
        win_by = rules.get("win_by", 2)
        try:
            winner_side = validate_score(score_a, score_b, target_score=target, win_by=win_by)
        except ScoreValidationError as e:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(e)) from e

        winner_id = match.team_a_id if winner_side == "a" else match.team_b_id

        await self.league_repo.update_match(
            match,
            score_a=score_a,
            score_b=score_b,
            winner_team_id=winner_id,
        )

        # Recalculate standings & snapshots if regular season
        if match.stage == MatchStage.REGULAR_SEASON:
            await self._update_standings_and_snapshots(league)
        elif match.stage == MatchStage.PLAYOFFS:
            # Update winner in next match if applicable
            if match.next_match_id and match.next_match_slot:
                next_m = await self.league_repo.get_match_by_id(match.next_match_id, league_id=league_id)
                if next_m:
                    if match.next_match_slot == "team_a":
                        await self.league_repo.update_match(next_m, team_a_id=winner_id)
                    else:
                        await self.league_repo.update_match(next_m, team_b_id=winner_id)
            # If this is the final, revalidate and update authoritative champion/summaries
            total_rounds = await self._get_playoff_total_rounds(league_id)
            if match.bracket_round == total_rounds:
                validation = await validate_and_resolve_league_results(self.db, league)
                if validation.is_valid and validation.official_winner:
                    await self.league_repo.update_league(
                        league,
                        champion_team_id=validation.champion_team_id or winner_id,
                        winner_summary=validation.official_winner,
                        runner_up_summary=validation.official_runner_up,
                        result_status=ResultStatus.FINALIZED.value,
                        outcome_reason=OutcomeReason.ALL_MATCHES_FINALIZED.value,
                        finalized_at=datetime.now(timezone.utc),
                    )

        await self.db.commit()
        try:
            await dispatch_event(
                event_type=EventType.LEAGUE_STANDINGS_UPDATED,
                data={
                    "id": str(league_id),
                    "league_id": str(league_id),
                    "match_id": str(match_id),
                    "club_id": str(club_id),
                    "score_a": score_a,
                    "score_b": score_b,
                    "corrected": True,
                    "status": league.status.value,
                },
                club_id=club_id,
            )
        except Exception:
            pass
        updated_match = await self.league_repo.get_match_by_id(match_id, league_id=league_id)
        return self._format_match_response(updated_match)

    async def _handle_regular_season_match_scored(self, league: League, match: Match) -> None:
        """Post-scoring handler for regular season matches."""
        # 1. Update standings & snapshots
        await self._update_standings_and_snapshots(league)

        # 2. Check if week is completed
        if match.league_week_id:
            week_matches = await self.league_repo.list_league_matches(
                league.id, week_id=match.league_week_id
            )
            all_week_done = all(m.status == MatchStatus.COMPLETED for m in week_matches)
            if all_week_done:
                lw = await self.league_repo.get_league_week_by_number(
                    league.id, match.league_week.week_number if match.league_week else match.round_number
                )
                if lw:
                    await self.league_repo.update_league_week(lw, status=LeagueWeekStatus.COMPLETED)

                    # Transition next week to IN_PROGRESS if exists
                    next_week = await self.league_repo.get_league_week_by_number(
                        league.id, lw.week_number + 1
                    )
                    if next_week and next_week.week_type == LeagueWeekType.REGULAR_SEASON:
                        await self.league_repo.update_league_week(
                            next_week, status=LeagueWeekStatus.IN_PROGRESS
                        )
                        await self.league_repo.update_league(
                            league, current_week=next_week.week_number
                        )

        # 3. Check if ALL regular season matches are completed
        all_reg_matches = await self.league_repo.list_league_matches(
            league.id, stage=MatchStage.REGULAR_SEASON
        )
        if (league.playoff_team_count or 0) >= 2 and all_reg_matches and all(m.status == MatchStatus.COMPLETED for m in all_reg_matches):
            # Auto-transition to playoffs!
            await self._generate_playoffs_internal(league)

    async def _handle_playoff_match_scored(
        self,
        league: League,
        match: Match,
        winner_id: uuid.UUID,
    ) -> None:
        """Post-scoring handler for playoff matches."""
        # 1. Auto-advance winner to next match
        if match.next_match_id and match.next_match_slot:
            next_m = await self.league_repo.get_match_by_id(match.next_match_id, league_id=league.id)
            if next_m:
                if match.next_match_slot == "team_a":
                    await self.league_repo.update_match(next_m, team_a_id=winner_id)
                else:
                    await self.league_repo.update_match(next_m, team_b_id=winner_id)

        # 2. Check if final match completed
        total_rounds = await self._get_playoff_total_rounds(league.id)
        if match.bracket_round == total_rounds:
            validation = await validate_and_resolve_league_results(self.db, league)
            if validation.is_valid and validation.official_winner:
                await self.league_repo.update_league(
                    league,
                    champion_team_id=validation.champion_team_id or winner_id,
                    status=LeagueStatus.COMPLETED,
                    result_status=ResultStatus.FINALIZED.value,
                    outcome_reason=OutcomeReason.ALL_MATCHES_FINALIZED.value,
                    outcome_reason_message=None,
                    winner_summary=validation.official_winner,
                    runner_up_summary=validation.official_runner_up,
                    finalized_at=datetime.now(timezone.utc),
                )
                playoff_week = await self.league_repo.get_league_week_by_number(
                    league.id, league.number_of_weeks
                )
                if playoff_week:
                    await self.league_repo.update_league_week(
                        playoff_week, status=LeagueWeekStatus.COMPLETED
                    )

    async def _get_playoff_total_rounds(self, league_id: uuid.UUID) -> int:
        playoff_matches = await self.league_repo.list_league_matches(
            league_id, stage=MatchStage.PLAYOFFS
        )
        if not playoff_matches:
            return 0
        return max((m.bracket_round or 0) for m in playoff_matches)

    # ─── Standings & Snapshots ────────────────────────────────────────────────

    async def _update_standings_and_snapshots(self, league: League) -> None:
        """Recalculate cumulative standings and update weekly snapshots."""
        teams = await self.league_repo.list_teams_by_league(league.id)
        team_dicts = [{"id": t.id, "name": t.name, "seed": t.seed} for t in teams]

        reg_matches = await self.league_repo.list_league_matches(
            league.id, stage=MatchStage.REGULAR_SEASON
        )
        completed_matches = [
            {
                "status": m.status.value,
                "score_a": m.score_a,
                "score_b": m.score_b,
                "team_a_id": m.team_a_id,
                "team_b_id": m.team_b_id,
                "week_number": m.league_week.week_number if m.league_week else m.round_number,
            }
            for m in reg_matches
        ]

        weeks = await self.league_repo.list_league_weeks(league.id)
        for w in weeks:
            if w.week_type != LeagueWeekType.REGULAR_SEASON:
                continue
            # Standings for week w = matches completed up through week w
            matches_up_to_w = [
                m for m in completed_matches
                if m.get("week_number", 0) <= w.week_number
            ]
            standings_w = self.engine.calculate_standings(team_dicts, matches_up_to_w)
            await self.league_repo.save_weekly_snapshots(
                league_id=league.id,
                league_week_id=w.id,
                week_number=w.week_number,
                standings_rows=standings_w,
            )

    async def get_standings(
        self,
        club_id: uuid.UUID | None,
        league_id: uuid.UUID,
        week_number: int | None = None,
        *,
        current_user: User | None = None,
    ) -> LeagueStandingsResponse:
        """
        Return current cumulative regular-season standings or snapshot for a specific week.
        Authoritative official winners are included ONLY when league results are finalized.
        """
        league, _ = await self._get_readable_league(
            league_id, club_id=club_id, current_user=current_user, allow_public_discovery=True
        )
        all_counts = await self.league_repo.get_match_counts_for_leagues([league_id])
        mc = all_counts.get(league_id, {})
        total_matches = mc.get("total", 0)
        completed_matches_cnt = mc.get("completed", 0)
        teams_cnt = await self.league_repo.count_teams_by_league(league_id)
        playoffs_pending = bool(
            (league.playoff_team_count or 0) > 0
            and mc.get("reg_total", 0) > 0
            and mc.get("playoff_total", 0) == 0
        )
        lc = compute_league_lifecycle(
            league,
            teams_count=teams_cnt,
            total_matches=total_matches,
            completed_matches=completed_matches_cnt,
            unfinished_matches=mc.get("unfinished", 0),
            playoffs_pending=playoffs_pending,
            club_timezone=league.club.timezone if getattr(league, "club", None) else None,
        )
        official_winner, official_runner_up = resolve_authoritative_winners_for_display(
            league,
            result_status=lc.result_status,
            completed_matches=completed_matches_cnt,
        )
        results_available = (
            lc.result_status == ResultStatus.FINALIZED.value
            and completed_matches_cnt > 0
            and official_winner is not None
        )

        if week_number is not None:
            # Return snapshot from database
            snapshots = await self.league_repo.list_weekly_snapshots(
                league_id, week_number=week_number
            )
            rows = [
                LeagueStandingRowResponse(
                    team_id=s.team_id,
                    team_name=s.team.name if s.team else "Unknown",
                    rank=s.rank,
                    matches_played=s.matches_played,
                    wins=s.wins,
                    losses=s.losses,
                    points_scored=s.points_scored,
                    points_allowed=s.points_allowed,
                    points_differential=s.points_differential,
                )
                for s in snapshots
            ]
            return LeagueStandingsResponse(
                league_id=league.id,
                current_week=week_number,
                is_playoffs_started=league.status in (LeagueStatus.PLAYOFFS, LeagueStatus.COMPLETED),
                result_status=lc.result_status,
                results_available=results_available,
                recorded_matches_count=completed_matches_cnt,
                total_matches_count=total_matches,
                official_winner=official_winner,
                official_runner_up=official_runner_up,
                standings=rows,
            )

        # Return live cumulative standings
        teams = await self.league_repo.list_teams_by_league(league.id)
        team_members_map: dict[uuid.UUID, list[str]] = {}
        for t in teams:
            m_names: list[str] = []
            for m in t.members:
                if m.player_membership and m.player_membership.user:
                    m_names.append(m.player_membership.user.full_name or "Player")
                elif m.guest_name:
                    m_names.append(m.guest_name)
            team_members_map[t.id] = m_names

        team_dicts = [{"id": t.id, "name": t.name, "seed": t.seed} for t in teams]
        reg_matches = await self.league_repo.list_league_matches(
            league.id, stage=MatchStage.REGULAR_SEASON
        )
        completed_matches = [
            {
                "status": m.status.value,
                "score_a": m.score_a,
                "score_b": m.score_b,
                "team_a_id": m.team_a_id,
                "team_b_id": m.team_b_id,
            }
            for m in reg_matches
        ]
        standings = self.engine.calculate_standings(team_dicts, completed_matches)

        rows = [
            LeagueStandingRowResponse(
                team_id=s.team_id,
                team_name=s.team_name,
                rank=s.rank,
                members=team_members_map.get(s.team_id, []),
                matches_played=s.matches_played,
                wins=s.wins,
                losses=s.losses,
                points_scored=s.points_scored,
                points_allowed=s.points_allowed,
                points_differential=s.points_differential,
            )
            for s in standings
        ]
        return LeagueStandingsResponse(
            league_id=league.id,
            current_week=league.current_week,
            is_playoffs_started=league.status in (LeagueStatus.PLAYOFFS, LeagueStatus.COMPLETED),
            result_status=lc.result_status,
            results_available=results_available,
            recorded_matches_count=completed_matches_cnt,
            total_matches_count=total_matches,
            official_winner=official_winner,
            official_runner_up=official_runner_up,
            standings=rows,
        )

    async def list_snapshots(
        self,
        club_id: uuid.UUID | None,
        league_id: uuid.UUID,
        *,
        current_user: User | None = None,
    ) -> list[LeagueSnapshotResponse]:
        """Return all weekly snapshots grouped by week."""
        await self._get_readable_league(
            league_id, club_id=club_id, current_user=current_user, allow_public_discovery=True
        )
        snapshots = await self.league_repo.list_weekly_snapshots(league_id)

        grouped: dict[int, list[LeagueStandingRowResponse]] = {}
        for s in snapshots:
            grouped.setdefault(s.week_number, []).append(
                LeagueStandingRowResponse(
                    team_id=s.team_id,
                    team_name=s.team.name if s.team else "Unknown",
                    rank=s.rank,
                    matches_played=s.matches_played,
                    wins=s.wins,
                    losses=s.losses,
                    points_scored=s.points_scored,
                    points_allowed=s.points_allowed,
                    points_differential=s.points_differential,
                )
            )

        return [
            LeagueSnapshotResponse(
                league_id=league_id,
                week_number=w_num,
                standings=rows,
            )
            for w_num, rows in sorted(grouped.items())
        ]

    # ─── Playoff Generation & Execution ───────────────────────────────────────

    async def generate_playoffs(
        self,
        club_id: uuid.UUID,
        league_id: uuid.UUID,
    ) -> PlayoffSummaryResponse:
        """Staff endpoint to explicitly trigger playoff generation."""
        league = await self._get_league_or_404(league_id, club_id=club_id)
        if league.status in (LeagueStatus.PLAYOFFS, LeagueStatus.COMPLETED):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Playoff bracket already generated for this league.",
            )
        self._assert_status(league, [LeagueStatus.IN_PROGRESS], "generate playoffs")

        # Verify all regular season matches are completed
        reg_matches = await self.league_repo.list_league_matches(
            league_id, stage=MatchStage.REGULAR_SEASON
        )
        if not reg_matches:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Cannot generate playoffs: regular season schedule has not been generated.",
            )
        if any(m.status != MatchStatus.COMPLETED for m in reg_matches):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="All regular season matches must be completed before generating playoffs.",
            )

        await self._generate_playoffs_internal(league)
        await self.db.commit()
        try:
            await dispatch_event(
                event_type=EventType.LEAGUE_UPDATED,
                data={
                    "id": str(league_id),
                    "league_id": str(league_id),
                    "club_id": str(club_id),
                    "playoffs_generated": True,
                    "status": league.status.value,
                },
                club_id=club_id,
            )
        except Exception:
            pass
        return await self.get_playoffs(club_id, league_id)

    async def _generate_playoffs_internal(self, league: League) -> None:
        """Internal worker to qualify teams, seed, and generate playoff bracket."""
        existing_playoffs = await self.league_repo.list_league_matches(
            league.id, stage=MatchStage.PLAYOFFS
        )
        if existing_playoffs:
            return  # Idempotent: already generated

        teams = await self.league_repo.list_teams_by_league(league.id)
        team_dicts = [{"id": t.id, "name": t.name, "seed": t.seed} for t in teams]

        reg_matches = await self.league_repo.list_league_matches(
            league.id, stage=MatchStage.REGULAR_SEASON
        )
        completed_matches = [
            {
                "status": m.status.value,
                "score_a": m.score_a,
                "score_b": m.score_b,
                "team_a_id": m.team_a_id,
                "team_b_id": m.team_b_id,
            }
            for m in reg_matches
        ]
        standings = self.engine.calculate_standings(team_dicts, completed_matches)

        try:
            qualified = self.engine.prepare_playoff_teams(
                standings, league.playoff_team_count
            )
            bracket_slots = self.engine.generate_playoff_bracket(league.id, qualified)
        except LeagueConfigurationError as e:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e)) from e

        # Find playoff week (Week N)
        playoff_week = await self.league_repo.get_league_week_by_number(
            league.id, league.number_of_weeks
        )
        if not playoff_week:
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Playoff week configuration missing.",
            )

        matches_data = []
        for slot in bracket_slots:
            matches_data.append({
                "id": slot.id,
                "tournament_id": None,
                "league_id": league.id,
                "league_week_id": playoff_week.id,
                "stage": MatchStage.PLAYOFFS,
                "round_number": slot.bracket_round,
                "match_number": slot.match_number,
                "bracket_round": slot.bracket_round,
                "bracket_position": slot.bracket_position,
                "next_match_id": slot.next_match_id,
                "next_match_slot": slot.next_match_slot,
                "team_a_id": slot.team_a_id,
                "team_b_id": slot.team_b_id,
                "status": MatchStatus.COMPLETED if slot.is_bye else MatchStatus.PENDING,
                "winner_team_id": slot.winner_team_id,
                "score_a": None,
                "score_b": None,
                "completed_at": datetime.now(timezone.utc) if slot.is_bye else None,
            })

        await self.league_repo.create_matches_bulk(matches_data)

        # Update league status to PLAYOFFS, current_week to playoff week
        await self.league_repo.update_league(
            league,
            status=LeagueStatus.PLAYOFFS,
            current_week=league.number_of_weeks,
        )
        await self.league_repo.update_league_week(
            playoff_week,
            status=LeagueWeekStatus.IN_PROGRESS,
        )

    async def get_playoffs(
        self,
        club_id: uuid.UUID | None,
        league_id: uuid.UUID,
        *,
        current_user: User | None = None,
    ) -> PlayoffSummaryResponse:
        """Return playoff bracket, rounds, and champion."""
        league, _ = await self._get_readable_league(
            league_id, club_id=club_id, current_user=current_user, allow_public_discovery=True
        )
        playoff_matches = await self.league_repo.list_league_matches(
            league_id, stage=MatchStage.PLAYOFFS
        )

        formatted_matches = [self._format_match_response(m) for m in playoff_matches]
        total_rounds = max((m.bracket_round or 0) for m in playoff_matches) if playoff_matches else 0
        byes_count = sum(1 for m in formatted_matches if m.is_bye)

        champ_name = None
        if league.champion_team_id:
            champ = await self.league_repo.get_team_by_id(league.champion_team_id, league_id=league_id)
            if champ:
                champ_name = champ.name

        return PlayoffSummaryResponse(
            league_id=league.id,
            playoff_week_number=league.number_of_weeks,
            total_playoff_teams=league.playoff_team_count,
            bracket_size=1 << total_rounds if total_rounds > 0 else 0,
            total_rounds=total_rounds,
            byes_count=byes_count,
            matches=formatted_matches,
            champion_team_id=league.champion_team_id,
            champion_team_name=champ_name,
        )

    # ─── Manual Snapshot Operations ───────────────────────────────────────────

    async def snapshot_week(
        self,
        club_id: uuid.UUID,
        league_id: uuid.UUID,
        week_id: uuid.UUID,
    ) -> dict[str, Any]:
        """Manually trigger or refresh standing snapshot for a specific week."""
        league = await self._get_league_or_404(league_id, club_id=club_id)
        weeks = await self.league_repo.list_league_weeks(league_id)
        target_week = next((w for w in weeks if w.id == week_id), None)
        if not target_week:
            raise HTTPException(status_code=404, detail="Week not found in this league.")

        teams = await self.league_repo.list_teams_by_league(league_id)
        team_dicts = [{"id": t.id, "name": t.name, "seed": t.seed} for t in teams]

        reg_matches = await self.league_repo.list_league_matches(
            league_id, stage=MatchStage.REGULAR_SEASON
        )
        completed_matches = [
            {
                "status": m.status.value,
                "score_a": m.score_a,
                "score_b": m.score_b,
                "team_a_id": m.team_a_id,
                "team_b_id": m.team_b_id,
                "week_number": m.league_week.week_number if m.league_week else m.round_number,
            }
            for m in reg_matches
            if (m.league_week.week_number if m.league_week else m.round_number or 0) <= target_week.week_number
        ]

        standings_w = self.engine.calculate_standings(team_dicts, completed_matches)
        await self.league_repo.save_weekly_snapshots(
            league_id=league.id,
            league_week_id=target_week.id,
            week_number=target_week.week_number,
            standings_rows=standings_w,
        )
        await self.db.commit()

        return {
            "league_id": str(league_id),
            "week_id": str(week_id),
            "week_number": target_week.week_number,
            "count": len(standings_w),
            "message": f"Successfully created standing snapshot for Week {target_week.week_number}.",
        }

    # ─── Player Registration Operations ───────────────────────────────────────

    async def _validate_and_prepare_registration(
        self,
        league_id: uuid.UUID,
        user: User,
        payload: PlayerLeagueRegisterRequest,
        *,
        persist_missing_profile: bool = False,
    ) -> dict[str, Any]:
        """Validate league rules, player profiles, partner eligibility, and individual ratings."""
        league = (
            await self.db.execute(
                select(League).where(League.id == league_id).with_for_update()
            )
        ).scalar_one_or_none()
        if not league:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="League not found.",
            )
        club = await ClubRepository(self.db).get_by_id(league.club_id)
        if not club or not club.is_active:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Club not found or inactive.",
            )
        now = datetime.now(timezone.utc)
        current_teams = await self.league_repo.count_teams_by_league(league_id)
        lc = compute_league_lifecycle(
            league,
            teams_count=current_teams,
            club_timezone=club.timezone if club else None,
            now=now,
        )
        if lc.competition_status == "cancelled":
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="This league has been cancelled.")
        if lc.competition_status == "completed":
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="This league has already completed.")
        if lc.competition_status == "in_progress":
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Registration closed because league has already started.")
        if lc.competition_status == "draft":
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Registration for this league is not open.")
        if lc.registration_status == "not_open":
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Registration for this league is not open yet.")
        if lc.registration_status == "full":
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="League has reached maximum team capacity.")
        if lc.registration_status != "open":
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Registration for this league has closed.")

        # 1. Caller must have an active, non-expired player membership in this club
        caller_pm = await self.member_repo.get_by_user_and_club(
            user_id=user.id,
            club_id=league.club_id,
        )
        caller_exp = (
            caller_pm.expires_at.replace(tzinfo=timezone.utc)
            if (caller_pm and caller_pm.expires_at and caller_pm.expires_at.tzinfo is None)
            else (caller_pm.expires_at if caller_pm else None)
        )
        if (
            not caller_pm
            or caller_pm.status != PlayerMembershipStatus.ACTIVE
            or (caller_exp is not None and caller_exp < now)
        ):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="You must have an active player membership in this club to register.",
            )

        # 2. Check caller not already registered
        caller_existing_team = await self.league_repo.find_player_team_in_league(
            league_id, caller_pm.id
        )
        if caller_existing_team:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"You are already registered for this league in team '{caller_existing_team.name}'.",
            )

        profile_repo = PlayerProfileRepository(self.db)
        user_repo = UserRepository(self.db)
        caller_profile = await profile_repo.get_by_user_id(user.id)

        # Validate & normalize any caller profile fields supplied cleanly
        caller_parsed_phone = None
        if payload.phone and payload.phone.strip():
            try:
                caller_parsed_phone = parse_phone_components(
                    payload.phone,
                    country_code=payload.phone_country_code,
                    default_region="US" if (not payload.phone_country_code and payload.phone.strip().startswith("(")) else None,
                )
            except ValueError as exc:
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
            if caller_parsed_phone:
                owner = await user_repo.get_by_phone_e164(
                    caller_parsed_phone.e164, exclude_user_id=user.id
                )
                if owner:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="This mobile number is already registered to another account.",
                    )

        norm_caller_gender = _normalize_gender_str(payload.gender)
        if payload.date_of_birth is not None and payload.date_of_birth > date.today():
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Date of birth cannot be in the future.",
            )

        caller_payload_skill: float | None = None
        if payload.skill_rating is not None:
            caller_payload_skill = round(float(payload.skill_rating), 2)
            if caller_payload_skill < 1.0 or caller_payload_skill > 5.0:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Skill rating must be between 1.0 and 5.0.",
                )

        if persist_missing_profile:
            if not caller_profile:
                caller_profile = await profile_repo.create(
                    user_id=user.id,
                    phone_country_code=caller_parsed_phone.country_code if caller_parsed_phone else payload.phone_country_code,
                    phone=caller_parsed_phone.e164 if caller_parsed_phone else None,
                    date_of_birth=payload.date_of_birth,
                    gender=norm_caller_gender,
                    skill_rating=caller_payload_skill,
                )
            else:
                changed = False
                if caller_parsed_phone and (not caller_profile.phone or not caller_profile.phone.strip()):
                    caller_profile.phone = caller_parsed_phone.e164
                    caller_profile.phone_country_code = caller_parsed_phone.country_code
                    if not user.phone_e164:
                        user.phone_e164 = caller_parsed_phone.e164
                        user.phone_country_code = caller_parsed_phone.country_code
                        user.phone_subscriber_number = caller_parsed_phone.subscriber_number
                    changed = True
                if norm_caller_gender and (not caller_profile.gender or not caller_profile.gender.strip()):
                    caller_profile.gender = norm_caller_gender
                    changed = True
                if payload.date_of_birth is not None and caller_profile.date_of_birth is None:
                    caller_profile.date_of_birth = payload.date_of_birth
                    changed = True
                if caller_payload_skill is not None and caller_profile.skill_rating is None:
                    caller_profile.skill_rating = caller_payload_skill
                    changed = True
                if changed:
                    self.db.add(caller_profile)
                    await self.db.flush()

        # Resolve effective caller rating: verified saved profile rating takes precedence over manual payload
        caller_profile_skill = (
            round(float(caller_profile.skill_rating), 2)
            if caller_profile and caller_profile.skill_rating is not None
            else None
        )
        caller_rating: float | None = (
            caller_profile_skill
            if caller_profile_skill is not None
            else caller_payload_skill
        )
        if caller_rating is not None and (caller_rating < 1.0 or caller_rating > 5.0):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Captain skill rating cannot exceed 5.0.",
            )

        skill_mode, _, _, _, min_skill_val, max_skill_val, min_age_val, max_age_val = _extract_league_skill_config(league)

        caller_label = (
            getattr(caller_profile, "display_name", None)
            or getattr(user, "full_name", None)
            or "Player 1"
        )
        caller_label = str(caller_label).strip() or "Player 1"

        if skill_mode and min_skill_val is not None and max_skill_val is not None:
            _validate_individual_skill_rating(
                caller_label,
                caller_rating,
                skill_mode=skill_mode,
                min_val=min_skill_val,
                max_val=max_skill_val,
            )

        caller_dob_age = calculate_age_from_dob(getattr(caller_profile, "date_of_birth", None))
        payload_dob_age = calculate_age_from_dob(payload.date_of_birth)
        caller_effective_age = caller_dob_age if caller_dob_age is not None else (
            payload_dob_age if payload_dob_age is not None else payload.age
        )
        if min_age_val is not None or max_age_val is not None:
            if caller_effective_age is None:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Date of birth / age is required for this league.",
                )
            if min_age_val is not None and caller_effective_age < min_age_val:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Minimum age for {caller_label} is {min_age_val}.",
                )
            if max_age_val is not None and caller_effective_age > max_age_val:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Maximum age for {caller_label} is {max_age_val}.",
                )

        caller_snapshot = build_player_registration_snapshot(
            user,
            caller_profile,
            phone_country_code=caller_parsed_phone.country_code if caller_parsed_phone else payload.phone_country_code,
            phone=caller_parsed_phone.e164 if caller_parsed_phone else None,
            gender=norm_caller_gender,
            age=caller_effective_age,
            skill_rating=caller_rating,
        )

        # 3. Format-specific member list (strict Singles vs Doubles separation)
        partner_pm = None
        if league.team_size == 1:
            if (
                payload.partner_membership_id is not None
                or (payload.partner_name and payload.partner_name.strip())
                or (payload.partner_email and payload.partner_email.strip())
                or (payload.partner_phone and payload.partner_phone.strip())
            ):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Singles leagues allow only one player per registration.",
                )
            clean_name = (
                payload.team_name.strip()
                if payload.team_name and payload.team_name.strip()
                else (user.full_name or getattr(caller_profile, "display_name", None) or "Player").strip()
            )
            members_data = [
                {
                    "player_membership_id": caller_pm.id,
                    "user_id": user.id,
                    "guest_name": None,
                    "registration_snapshot": caller_snapshot,
                }
            ]
        else:
            if not payload.team_name or not payload.team_name.strip():
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Please enter a team name for this doubles league.",
                )
            clean_name = payload.team_name.strip()

            partner_member_data: dict[str, Any]
            if payload.partner_membership_id is not None:
                if payload.partner_membership_id == caller_pm.id:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="You cannot select yourself as your doubles partner.",
                    )

                partner_pm = await self.member_repo.get_by_id(payload.partner_membership_id)
                if not partner_pm or partner_pm.club_id != league.club_id or partner_pm.status != PlayerMembershipStatus.ACTIVE:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="Selected partner is not an active player member of this club.",
                    )
                if partner_pm.user_id == user.id:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="You cannot select yourself as your doubles partner.",
                    )

                partner_existing_team = await self.league_repo.find_player_team_in_league(
                    league_id, partner_pm.id
                )
                if partner_existing_team:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail=f"Selected partner is already registered in team '{partner_existing_team.name}'.",
                    )

                partner_user = getattr(partner_pm, "user", None) or await user_repo.get_by_id(partner_pm.user_id)
                partner_profile = await profile_repo.get_by_user_id(partner_pm.user_id)
                partner_payload_skill = (
                    round(float(payload.partner_skill_rating), 2)
                    if payload.partner_skill_rating is not None
                    else None
                )
                partner_profile_skill = (
                    round(float(partner_profile.skill_rating), 2)
                    if partner_profile and partner_profile.skill_rating is not None
                    else None
                )
                # Verified registered player profile rating is authoritative (never overwritten by manual payload)
                partner_rating: float | None = (
                    partner_profile_skill
                    if partner_profile_skill is not None
                    else partner_payload_skill
                )
                partner_rating_source = (
                    "verified_profile"
                    if partner_profile_skill is not None
                    else ("entered_during_registration" if partner_rating is not None else None)
                )
                if partner_rating is not None and (partner_rating < 1.0 or partner_rating > 5.0):
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="Partner skill rating cannot exceed 5.0.",
                    )

                partner_label = (
                    f"Partner ({partner_user.full_name.strip()})"
                    if partner_user and partner_user.full_name
                    else "Partner"
                )
                if skill_mode and min_skill_val is not None and max_skill_val is not None:
                    _validate_individual_skill_rating(
                        partner_label,
                        partner_rating,
                        skill_mode=skill_mode,
                        min_val=min_skill_val,
                        max_val=max_skill_val,
                    )

                partner_age = calculate_age_from_dob(getattr(partner_profile, "date_of_birth", None))
                if min_age_val is not None or max_age_val is not None:
                    if partner_age is None:
                        raise HTTPException(
                            status_code=status.HTTP_400_BAD_REQUEST,
                            detail=f"Date of birth / age for {partner_label} is required for this league.",
                        )
                    if min_age_val is not None and partner_age < min_age_val:
                        raise HTTPException(
                            status_code=status.HTTP_400_BAD_REQUEST,
                            detail=f"Minimum age for {partner_label} is {min_age_val}.",
                        )
                    if max_age_val is not None and partner_age > max_age_val:
                        raise HTTPException(
                            status_code=status.HTTP_400_BAD_REQUEST,
                            detail=f"Maximum age for {partner_label} is {max_age_val}.",
                        )

                partner_snapshot = build_player_registration_snapshot(
                    partner_user,
                    partner_profile,
                    skill_rating=partner_rating,
                )
                partner_snapshot["is_guest"] = False
                if partner_rating_source:
                    partner_snapshot["skill_rating_source"] = partner_rating_source
                partner_member_data = {
                    "player_membership_id": partner_pm.id,
                    "user_id": partner_pm.user_id,
                    "guest_name": None,
                    "registration_snapshot": partner_snapshot,
                }
            else:
                # Manual / Guest partner entry:
                # 1. Check whether partner matches an existing genuine registered platform user (by normalized email/phone).
                # 2. If matched AND an active member of this club, link to their ClubPlayerMembership.
                # 3. If matched outside this club, link to their existing User account as an external/guest participant.
                # 4. Otherwise create only a guest participant record — NEVER create a User or ClubPlayerMembership.
                clean_first = (payload.partner_first_name or "").strip() or None
                clean_last = (payload.partner_last_name or "").strip() or None
                raw_full = (payload.partner_name or "").strip()
                composed_name = " ".join(p for p in (clean_first, clean_last) if p).strip()
                clean_partner_name = raw_full or composed_name
                if not clean_partner_name:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="Please enter doubles partner details or select an active club member.",
                    )

                caller_names = [user.full_name.lower().strip() if user.full_name else ""]
                if caller_profile and caller_profile.display_name:
                    caller_names.append(caller_profile.display_name.lower().strip())
                if clean_partner_name.lower() in [n for n in caller_names if n]:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="You cannot enter yourself as your doubles partner.",
                    )

                caller_e164 = (
                    (caller_parsed_phone.e164 if caller_parsed_phone else None)
                    or (caller_profile.phone if caller_profile else None)
                    or user.phone_e164
                )
                from app.services.identity_matching import resolve_partner_identity

                matched = await resolve_partner_identity(
                    self.db,
                    club_id=league.club_id,
                    caller_user=user,
                    caller_phone_e164=caller_e164,
                    partner_email=payload.partner_email,
                    partner_phone=payload.partner_phone,
                    partner_phone_country_code=payload.partner_phone_country_code,
                    self_email_error="Partner email cannot match your own account email.",
                    self_phone_error="Partner phone number cannot match your own phone number.",
                )

                if matched.club_membership is not None and matched.user is not None:
                    partner_pm = matched.club_membership
                    partner_user = matched.user
                    partner_existing_team = await self.league_repo.find_player_team_in_league(
                        league_id, partner_pm.id
                    )
                    if partner_existing_team:
                        raise HTTPException(
                            status_code=status.HTTP_400_BAD_REQUEST,
                            detail=f"Selected partner is already registered in team '{partner_existing_team.name}'.",
                        )

                    partner_profile = await profile_repo.get_by_user_id(partner_pm.user_id)
                    partner_payload_skill = (
                        round(float(payload.partner_skill_rating), 2)
                        if payload.partner_skill_rating is not None
                        else None
                    )
                    partner_profile_skill = (
                        round(float(partner_profile.skill_rating), 2)
                        if partner_profile and partner_profile.skill_rating is not None
                        else None
                    )
                    partner_rating = (
                        partner_profile_skill
                        if partner_profile_skill is not None
                        else partner_payload_skill
                    )
                    partner_rating_source = (
                        "verified_profile"
                        if partner_profile_skill is not None
                        else ("entered_during_registration" if partner_rating is not None else None)
                    )
                    if partner_rating is not None and (partner_rating < 1.0 or partner_rating > 5.0):
                        raise HTTPException(
                            status_code=status.HTTP_400_BAD_REQUEST,
                            detail="Partner skill rating cannot exceed 5.0.",
                        )
                    partner_label = (
                        f"Partner ({partner_user.full_name.strip()})"
                        if partner_user.full_name
                        else f"Partner ({clean_partner_name})"
                    )
                    if skill_mode and min_skill_val is not None and max_skill_val is not None:
                        _validate_individual_skill_rating(
                            partner_label,
                            partner_rating,
                            skill_mode=skill_mode,
                            min_val=min_skill_val,
                            max_val=max_skill_val,
                        )
                    partner_dob_age = calculate_age_from_dob(getattr(partner_profile, "date_of_birth", None))
                    payload_p_dob_age = calculate_age_from_dob(payload.partner_date_of_birth)
                    partner_age = (
                        partner_dob_age
                        if partner_dob_age is not None
                        else (payload_p_dob_age if payload_p_dob_age is not None else payload.partner_age)
                    )
                    if min_age_val is not None or max_age_val is not None:
                        if partner_age is None:
                            raise HTTPException(
                                status_code=status.HTTP_400_BAD_REQUEST,
                                detail=f"Date of birth / age for {partner_label} is required for this league.",
                            )
                        if min_age_val is not None and partner_age < min_age_val:
                            raise HTTPException(
                                status_code=status.HTTP_400_BAD_REQUEST,
                                detail=f"Minimum age for {partner_label} is {min_age_val}.",
                            )
                        if max_age_val is not None and partner_age > max_age_val:
                            raise HTTPException(
                                status_code=status.HTTP_400_BAD_REQUEST,
                                detail=f"Maximum age for {partner_label} is {max_age_val}.",
                            )
                    partner_snapshot = build_player_registration_snapshot(
                        partner_user,
                        partner_profile,
                        skill_rating=partner_rating,
                    )
                    partner_snapshot["is_guest"] = False
                    if partner_rating_source:
                        partner_snapshot["skill_rating_source"] = partner_rating_source
                    partner_member_data = {
                        "player_membership_id": partner_pm.id,
                        "user_id": partner_pm.user_id,
                        "guest_name": None,
                        "registration_snapshot": partner_snapshot,
                    }
                else:
                    linked_guest_user = matched.user
                    guest_email = matched.normalized_email or (
                        linked_guest_user.email.strip().lower()
                        if linked_guest_user and linked_guest_user.email
                        else None
                    )
                    guest_parsed_phone = matched.parsed_phone
                    guest_phone_e164 = (
                        guest_parsed_phone.e164
                        if guest_parsed_phone is not None
                        else (linked_guest_user.phone_e164 if linked_guest_user else None)
                    )

                    if linked_guest_user is not None:
                        dup_user_team = await self.league_repo.find_user_team_in_league(
                            league_id, linked_guest_user.id
                        )
                        if dup_user_team:
                            raise HTTPException(
                                status_code=status.HTTP_400_BAD_REQUEST,
                                detail=f"Selected partner is already registered in team '{dup_user_team.name}'.",
                            )

                    # Prevent duplicate guest email or phone already registered on another team in this league
                    if guest_email or guest_phone_e164:
                        league_teams = await self.league_repo.list_teams_by_league(league_id)
                        for existing_team in league_teams:
                            for tm in existing_team.members:
                                snap = getattr(tm, "registration_snapshot", None) or {}
                                tm_email = (snap.get("email") or "").strip().lower()
                                tm_phone = (snap.get("phone") or "").strip()
                                if guest_email and tm_email == guest_email:
                                    raise HTTPException(
                                        status_code=status.HTTP_400_BAD_REQUEST,
                                        detail=f"Partner email '{guest_email}' is already registered in team '{existing_team.name}'.",
                                    )
                                if guest_phone_e164 and tm_phone == guest_phone_e164:
                                    raise HTTPException(
                                        status_code=status.HTTP_400_BAD_REQUEST,
                                        detail=f"Partner phone number is already registered in team '{existing_team.name}'.",
                                    )

                    norm_partner_gender = _normalize_gender_str(payload.partner_gender)
                    if payload.partner_date_of_birth is not None and payload.partner_date_of_birth > date.today():
                        raise HTTPException(
                            status_code=status.HTTP_400_BAD_REQUEST,
                            detail="Partner date of birth cannot be in the future.",
                        )
                    guest_dob_age = calculate_age_from_dob(payload.partner_date_of_birth)
                    guest_age = guest_dob_age if guest_dob_age is not None else payload.partner_age

                    if min_age_val is not None or max_age_val is not None:
                        if guest_age is None:
                            raise HTTPException(
                                status_code=status.HTTP_400_BAD_REQUEST,
                                detail=f"Partner ({clean_partner_name}) date of birth / age is required.",
                            )
                        if min_age_val is not None and guest_age < min_age_val:
                            raise HTTPException(
                                status_code=status.HTTP_400_BAD_REQUEST,
                                detail=f"Minimum age for partner ({clean_partner_name}) is {min_age_val}.",
                            )
                        if max_age_val is not None and guest_age > max_age_val:
                            raise HTTPException(
                                status_code=status.HTTP_400_BAD_REQUEST,
                                detail=f"Maximum age for partner ({clean_partner_name}) is {max_age_val}.",
                            )

                    guest_rating = (
                        round(float(payload.partner_skill_rating), 2)
                        if payload.partner_skill_rating is not None
                        else None
                    )
                    if guest_rating is not None and (guest_rating < 1.0 or guest_rating > 5.0):
                        raise HTTPException(
                            status_code=status.HTTP_400_BAD_REQUEST,
                            detail="Partner skill rating cannot exceed 5.0.",
                        )
                    if skill_mode and min_skill_val is not None and max_skill_val is not None:
                        _validate_individual_skill_rating(
                            f"Partner ({clean_partner_name})",
                            guest_rating,
                            skill_mode=skill_mode,
                            min_val=min_skill_val,
                            max_val=max_skill_val,
                        )

                    partner_member_data = {
                        "player_membership_id": None,
                        "user_id": linked_guest_user.id if linked_guest_user else None,
                        "guest_name": clean_partner_name,
                        "registration_snapshot": {
                            "full_name": clean_partner_name,
                            "display_name": clean_partner_name,
                            "first_name": clean_first,
                            "last_name": clean_last,
                            "email": guest_email,
                            "phone_country_code": (
                                guest_parsed_phone.country_code
                                if guest_parsed_phone
                                else payload.partner_phone_country_code
                            ),
                            "phone": guest_phone_e164,
                            "date_of_birth": (
                                payload.partner_date_of_birth.isoformat()
                                if payload.partner_date_of_birth is not None
                                else None
                            ),
                            "age": guest_age,
                            "gender": norm_partner_gender,
                            "skill_rating": guest_rating,
                            "skill_rating_source": "entered_during_registration" if guest_rating is not None else None,
                            "is_guest": True,
                            **({"linked_user_id": str(linked_guest_user.id)} if linked_guest_user else {}),
                        },
                    }

            members_data = [
                {
                    "player_membership_id": caller_pm.id,
                    "user_id": user.id,
                    "guest_name": None,
                    "registration_snapshot": caller_snapshot,
                },
                partner_member_data,
            ]

        # 4. Check team name uniqueness
        existing_named = await self.league_repo.get_team_by_name(league_id, clean_name)
        if existing_named:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"A team named '{clean_name}' already exists in this league.",
            )

        return {
            "league": league,
            "caller_pm": caller_pm,
            "partner_pm": partner_pm,
            "clean_name": clean_name,
            "members_data": members_data,
        }

    async def validate_player_registration(
        self,
        league_id: uuid.UUID,
        user: User,
        meta: dict[str, Any] | None = None,
    ) -> None:
        """Validate league registration payload during checkout preview/initiation without DB mutation."""
        m = meta or {}
        if not any(
            m.get(k) is not None
            for k in ("team_name", "partner_membership_id", "partner_name", "skill_rating", "partner_skill_rating")
        ):
            league = await self._get_league_or_404(league_id)
            current_teams = await self.league_repo.count_teams_by_league(league_id)
            lc = compute_league_lifecycle(
                league,
                teams_count=current_teams,
                club_timezone=league.club.timezone if getattr(league, "club", None) else None,
            )
            if lc.competition_status in ("completed", "cancelled", "in_progress"):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Cannot register when league competition is '{lc.competition_status}'.",
                )
            if lc.registration_status == "full":
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="League has reached maximum team capacity.",
                )
            if lc.registration_status != "open":
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"League registration is {lc.registration_status_label.lower()}.",
                )
            caller_pm = await self.member_repo.get_by_user_and_club(
                user_id=user.id,
                club_id=league.club_id,
            )
            if not caller_pm or caller_pm.status != PlayerMembershipStatus.ACTIVE:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="You must have an active player membership in this club to register.",
                )
            existing_team = await self.league_repo.find_player_team_in_league(league_id, caller_pm.id)
            if existing_team:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"You are already registered for this league in team '{existing_team.name}'.",
                )
            return

        payload = build_league_register_payload_from_meta(m)
        await self._validate_and_prepare_registration(
            league_id=league_id,
            user=user,
            payload=payload,
            persist_missing_profile=False,
        )

    async def register_player_team(
        self,
        league_id: uuid.UUID,
        user: User,
        payload: PlayerLeagueRegisterRequest,
        skip_payment_creation: bool = False,
    ) -> LeagueTeamResponse:
        """Allow an authenticated active club member to register a singles entry or doubles team."""
        prep = await self._validate_and_prepare_registration(
            league_id=league_id,
            user=user,
            payload=payload,
            persist_missing_profile=True,
        )
        league: League = prep["league"]
        partner_pm = prep["partner_pm"]
        clean_name: str = prep["clean_name"]
        members_data: list[dict[str, Any]] = prep["members_data"]

        if not skip_payment_creation:
            from app.services.club_policy_service import ClubPolicyService
            await ClubPolicyService(self.db).verify_mandatory_policies_accepted(
                club_id=league.club_id,
                user_id=user.id,
                activity="league",
                accepted_policy_version_ids=payload.accepted_policy_version_ids,
            )

        team = await self.league_repo.create_team(
            league_id=league_id,
            name=clean_name,
            members_data=members_data,
        )

        # Always record canonical payment (paid or $0.00 free) when not handled by checkout
        created_payment = None
        if not skip_payment_creation:
            from app.models.payment import Payment, PaymentMethod, PaymentPurpose, PaymentStatus
            from app.repositories.payment_repository import PaymentRepository
            try:
                pay_repo = PaymentRepository(self.db)
                reference = await pay_repo.generate_reference()
                now_dt = datetime.now(timezone.utc)
                fee_amount = Decimal(str(league.registration_fee or "0.00"))
                is_free_entry = fee_amount <= Decimal("0.00")
                is_collected = is_free_entry
                created_payment = Payment(
                    reference=reference,
                    club_id=league.club_id,
                    player_id=user.id,
                    league_id=league.id,
                    amount=fee_amount,
                    currency="USD",
                    status=PaymentStatus.SUCCEEDED if is_collected else PaymentStatus.PENDING,
                    purpose=PaymentPurpose.LEAGUE,
                    payment_method=PaymentMethod.OTHER,
                    paid_at=now_dt if is_collected else None,
                    fulfilled_at=now_dt if is_collected else None,
                    fulfillment_status="fulfilled" if is_collected else "pending",
                    notes=f"{'Free league registration' if is_free_entry else 'League registration (pending collection)'}: {league.name} (Team: {clean_name})",
                    created_by_user_id=user.id,
                )
                await pay_repo.create(created_payment)
            except Exception as exc:
                await self.db.rollback()
                raise HTTPException(
                    status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                    detail="Failed to record league payment. Registration cancelled.",
                ) from exc

        if not skip_payment_creation and payload.accepted_policy_version_ids:
            from app.services.club_policy_service import ClubPolicyService
            await ClubPolicyService(self.db).enforce_and_record_transaction_acceptances(
                club_id=league.club_id,
                user_id=user.id,
                activity="league",
                accepted_policy_version_ids=payload.accepted_policy_version_ids,
                transaction_type="league",
                transaction_id=team.id,
                transaction_reference=created_payment.reference if created_payment else clean_name,
                commit=False,
            )

        await self.db.commit()
        try:
            from app.services.notification_service import NotificationService
            notif_svc = NotificationService(self.db)
            await notif_svc.create_notification(
                user_id=user.id,
                club_id=league.club_id,
                category="tournament",
                title="League Registration Confirmed",
                message=f"You are registered for '{league.name}' as team '{clean_name}'.",
                data={
                    "resource_type": "league",
                    "resource_id": str(league.id),
                    "team_id": str(team.id),
                    "idempotency_key": f"league_reg_{league.id}_{user.id}",
                    "action_url": "/(player)/tournaments",
                },
            )
            if partner_pm is not None:
                await notif_svc.create_notification(
                    user_id=partner_pm.user_id,
                    club_id=league.club_id,
                    category="tournament",
                    title="League Registration Confirmed",
                    message=f"You were registered for '{league.name}' in team '{clean_name}' by {user.full_name or 'your partner'}.",
                    data={
                        "resource_type": "league",
                        "resource_id": str(league.id),
                        "team_id": str(team.id),
                        "idempotency_key": f"league_reg_{league.id}_{partner_pm.user_id}",
                        "action_url": "/(player)/tournaments",
                    },
                )
            await self.db.commit()
        except Exception:
            pass

        try:
            await dispatch_event(
                EventType.LEAGUE_REGISTRATION_CREATED,
                data=serialize_for_event({
                    "league_id": str(league.id),
                    "team_id": str(team.id),
                    "user_id": str(user.id),
                    "club_id": str(league.club_id),
                }),
                club_id=league.club_id,
                user_id=user.id,
            )
            if created_payment is not None:
                await dispatch_event(
                    "payment.confirmed" if created_payment.status.value == "succeeded" else "payment.created",
                    data=serialize_for_event({
                        "payment_id": str(created_payment.id),
                        "league_id": str(league.id),
                        "purpose": created_payment.purpose.value,
                        "amount": float(created_payment.amount),
                        "status": created_payment.status.value,
                        "club_id": str(league.club_id),
                        "player_id": str(user.id),
                        "reference": created_payment.reference,
                    }),
                    club_id=league.club_id,
                    user_id=user.id,
                )
        except Exception:
            pass

        return self._format_team_response(team)

    async def cancel_player_registration(
        self,
        league_id: uuid.UUID,
        user: User,
    ) -> dict[str, str]:
        """Allow a registered player to cancel their registration while registration is still open."""
        league = await self._get_league_or_404(league_id)
        lc = compute_league_lifecycle(
            league,
            club_timezone=league.club.timezone if getattr(league, "club", None) else None,
        )
        if lc.competition_status in ("in_progress", "completed", "cancelled") or lc.registration_status == "closed":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Cannot cancel registration when league status is '{lc.competition_status}' / registration is '{lc.registration_status}'.",
            )

        caller_pm = await self.member_repo.get_by_user_and_club(
            user_id=user.id,
            club_id=league.club_id,
        )
        if not caller_pm:
            raise HTTPException(status_code=400, detail="No membership found.")

        team = await self.league_repo.find_player_team_in_league(league_id, caller_pm.id)
        if not team:
            raise HTTPException(status_code=404, detail="You are not registered in this league.")

        await self.league_repo.delete_team(team)

        # Refund paid payment or cancel free/pending payment on cancellation
        from sqlalchemy import select
        from app.models.payment import Payment, PaymentStatus
        pmt_stmt = (
            select(Payment)
            .where(
                Payment.league_id == league_id,
                Payment.player_id == user.id,
                Payment.status.in_([PaymentStatus.SUCCEEDED, PaymentStatus.PENDING]),
            )
            .order_by(Payment.created_at.desc())
        )
        cancelled_pmt = (await self.db.execute(pmt_stmt)).scalars().first()
        if cancelled_pmt:
            now_dt = datetime.now(timezone.utc)
            if cancelled_pmt.status == PaymentStatus.SUCCEEDED and cancelled_pmt.amount > Decimal("0"):
                cancelled_pmt.status = PaymentStatus.REFUNDED
                cancelled_pmt.refunded_amount = cancelled_pmt.amount
                cancelled_pmt.refund_reason = "League registration cancelled by player"
                cancelled_pmt.refunded_at = now_dt
            else:
                cancelled_pmt.status = PaymentStatus.CANCELLED
                cancelled_pmt.cancelled_at = now_dt
            cancelled_pmt.status_changed_by_user_id = user.id
            cancelled_pmt.updated_at = now_dt
            await self.db.flush()

        await self.db.commit()

        try:
            from app.services.notification_service import NotificationService
            await NotificationService(self.db).create_notification(
                user_id=user.id,
                club_id=league.club_id,
                category="tournament",
                title="League Registration Cancelled",
                message=f"Your registration for '{league.name}' has been cancelled.",
                data={
                    "resource_type": "league",
                    "resource_id": str(league.id),
                    "idempotency_key": f"league_cancel_{league.id}_{user.id}",
                },
            )
            await self.db.commit()
        except Exception:
            pass

        try:
            await dispatch_event(
                EventType.LEAGUE_REGISTRATION_CANCELLED,
                data=serialize_for_event({
                    "league_id": str(league.id),
                    "team_id": str(team.id),
                    "user_id": str(user.id),
                    "club_id": str(league.club_id),
                }),
                club_id=league.club_id,
                user_id=user.id,
            )
            if cancelled_pmt:
                await dispatch_event(
                    "payment.updated",
                    data=serialize_for_event({
                        "payment_id": str(cancelled_pmt.id),
                        "league_id": str(league.id),
                        "status": cancelled_pmt.status.value,
                        "club_id": str(league.club_id),
                        "player_id": str(user.id),
                    }),
                    club_id=league.club_id,
                    user_id=user.id,
                )
        except Exception:
            pass

        return {"message": "Registration cancelled successfully."}

    async def get_player_registration_status(
        self,
        league_id: uuid.UUID,
        user: User,
    ) -> LeagueRegistrationStatusResponse:
        """Get authenticated player's registration status in this league."""
        league = await self._get_league_or_404(league_id)
        caller_pm = await self.member_repo.get_by_user_and_club(
            user_id=user.id,
            club_id=league.club_id,
        )
        if not caller_pm:
            return LeagueRegistrationStatusResponse(is_registered=False, team=None)

        team = await self.league_repo.find_player_team_in_league(league_id, caller_pm.id)
        if not team:
            return LeagueRegistrationStatusResponse(is_registered=False, team=None)

        return LeagueRegistrationStatusResponse(
            is_registered=True,
            team=self._format_team_response(team),
        )

    async def get_eligible_partners(
        self,
        league_id: uuid.UUID,
        user_id: uuid.UUID,
        search_query: str | None = None,
    ) -> list[LeagueEligiblePartnerResponse]:
        """List active club members eligible to be selected as doubles partner for this league."""
        league = await self._get_league_or_404(league_id)
        caller_membership = await self.member_repo.get_by_user_and_club(
            user_id=user_id, club_id=league.club_id
        )
        if not caller_membership or caller_membership.status != PlayerMembershipStatus.ACTIVE:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You must have an active player membership in this club",
            )

        teams = await self.league_repo.list_teams_by_league(league_id)
        active_registered_ids = {
            m.player_membership_id
            for t in teams
            for m in t.members
            if m.player_membership_id is not None
        }

        members = await self.member_repo.get_club_player_memberships(league.club_id)
        q = (search_query or "").strip().lower()

        results: list[LeagueEligiblePartnerResponse] = []
        for m in members:
            if m.status != PlayerMembershipStatus.ACTIVE:
                continue
            if m.user_id == user_id or m.id == caller_membership.id:
                continue
            if m.id in active_registered_ids:
                continue

            user = m.user
            profile = getattr(user, "player_profile", None) if user else None
            full_name = (user.full_name if user and user.full_name else (profile.display_name if profile else "Member")).strip()
            email = (user.email if user else "").strip()
            mem_num = m.membership_number or ""

            if q:
                matches_q = (
                    q in full_name.lower()
                    or q in email.lower()
                    or q in mem_num.lower()
                )
                if not matches_q:
                    continue

            p_dob = getattr(profile, "date_of_birth", None) if profile else None
            results.append(
                LeagueEligiblePartnerResponse(
                    membership_id=m.id,
                    user_id=m.user_id,
                    full_name=full_name,
                    first_name=getattr(profile, "first_name", None),
                    last_name=getattr(profile, "last_name", None),
                    display_name=getattr(profile, "display_name", None),
                    email=email,
                    phone_country_code=getattr(profile, "phone_country_code", None) or (getattr(user, "phone_country_code", None) if user else None),
                    phone=getattr(profile, "phone", None) or (getattr(user, "phone_e164", None) if user else None),
                    membership_number=m.membership_number,
                    gender=getattr(profile, "gender", None),
                    age=calculate_age_from_dob(p_dob),
                    profile_image_url=getattr(profile, "profile_image_url", None),
                    skill_rating=getattr(profile, "skill_rating", None),
                )
            )

        return results
