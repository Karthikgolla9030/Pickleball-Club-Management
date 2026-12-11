"""
Aught2 Pickleball — Centralized Competition Lifecycle Service & Processor

Single authoritative source of truth for Tournament and League lifecycle states
across Club Side, Player Side, Platform Admin, and background workers:
  - Registration Status: not_open | open | closed | full
  - Competition Status:  draft | upcoming | in_progress | completed | cancelled | postponed
"""
from __future__ import annotations

import asyncio
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta, timezone
import logging
from typing import Any
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from sqlalchemy import func, inspect as sa_inspect, or_, select
from sqlalchemy.exc import NoInspectionAvailable
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.competition_outcomes import (
    OutcomeReason,
    ResultStatus,
    get_outcome_reason_description,
    get_outcome_reason_label,
)
from app.core.events import EventType, dispatch_event, serialize_for_event
from app.models.club import Club
from app.models.competition import Match, MatchStage, MatchStatus, Team
from app.models.league import League, LeagueStatus, LeagueWeek, LeagueWeekStatus
from app.models.platform_audit_log import PlatformAuditLog
from app.models.tournament import Tournament, TournamentFormat, TournamentStatus, TournamentVisibility
from app.services.tournament_counting import compute_tournaments_counts
from app.services.tournament_workflow import (
    compute_tournaments_closure_eligibility,
    get_format_minimum_participants,
)

logger = logging.getLogger(__name__)

_SQLITE_LIFECYCLE_LOCK = asyncio.Lock()
_PG_LIFECYCLE_ADVISORY_LOCK_KEY = 78451209

REGISTRATION_STATUS_LABELS: dict[str, str] = {
    "not_open": "Registration Not Open",
    "open": "Registration Open",
    "closed": "Registration Closed",
    "full": "Full",
}

COMPETITION_STATUS_LABELS: dict[str, str] = {
    "draft": "Draft",
    "upcoming": "Upcoming",
    "in_progress": "In Progress",
    "results_pending": "Results Pending",
    "completed": "Completed",
    "not_conducted": "Not Conducted",
    "cancelled": "Cancelled",
    "postponed": "Postponed",
}


@dataclass(frozen=True)
class ComputedLifecycle:
    """Authoritative computed lifecycle snapshot for a tournament or league."""

    persisted_status: str
    competition_status: str
    competition_status_label: str
    registration_status: str
    registration_status_label: str
    is_registration_open: bool
    is_postponed: bool
    can_register: bool
    can_close_registration: bool
    can_reopen_registration: bool
    is_finalized: bool
    has_unfinished_matches: bool
    club_timezone: str
    result_status: str = ResultStatus.NOT_AVAILABLE.value
    result_status_label: str = "Not Available"
    outcome_reason: str | None = None
    outcome_reason_label: str | None = None
    outcome_reason_description: str | None = None
    can_start: bool = False
    can_view_results: bool = False
    minimum_required: int = 2
    is_minimum_met: bool = False


def _safe_loaded_attr(obj: Any, attr_name: str, default: Any = None) -> Any:
    """Safely read an ORM relationship only if already loaded (never triggers lazy async IO)."""
    if obj is None:
        return default
    try:
        insp = sa_inspect(obj)
        if attr_name in insp.unloaded:
            return default
    except NoInspectionAvailable:
        pass
    except Exception:
        return default
    return getattr(obj, attr_name, default)


def resolve_club_timezone(club_or_tz: Club | str | ZoneInfo | None) -> tuple[ZoneInfo, str]:
    """Resolve an IANA ZoneInfo from a Club instance or timezone string."""
    if isinstance(club_or_tz, ZoneInfo):
        return club_or_tz, club_or_tz.key
    raw = (
        getattr(club_or_tz, "timezone", None)
        if club_or_tz is not None and not isinstance(club_or_tz, str)
        else club_or_tz
    )
    tz_name = str(raw or "UTC").strip() or "UTC"
    try:
        return ZoneInfo(tz_name), tz_name
    except (ZoneInfoNotFoundError, Exception):
        return ZoneInfo("UTC"), "UTC"


def normalize_utc(value: datetime | date | None) -> datetime | None:
    """Normalize date/datetime values safely to UTC aware datetimes."""
    if value is None:
        return None
    if isinstance(value, date) and not isinstance(value, datetime):
        return datetime(value.year, value.month, value.day, 0, 0, 0, tzinfo=timezone.utc)
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def resolve_boundary_instant(
    value: datetime | date | None,
    club_or_tz: Club | str | ZoneInfo | None = None,
    *,
    end_of_day_if_date_only: bool,
) -> datetime | None:
    """
    Resolve a schedule timestamp into an authoritative UTC boundary.

    - Date-only values (`date` or midnight 00:00:00 timestamps with zero seconds/microseconds)
      interpret the calendar date in the club's local IANA timezone:
      - Start boundaries resolve to local 00:00:00 on that date.
      - End boundaries remain inclusive through the entire local calendar day
        (resolving to local 00:00:00 of `date + 1 day`, DST-safe).
    - Explicit non-midnight timestamps respect their exact configured instant in UTC.
    """
    if value is None:
        return None

    tz, _ = resolve_club_timezone(club_or_tz)

    if isinstance(value, date) and not isinstance(value, datetime):
        target_date = value + timedelta(days=1) if end_of_day_if_date_only else value
        return datetime(target_date.year, target_date.month, target_date.day, 0, 0, 0, tzinfo=tz).astimezone(
            timezone.utc
        )

    dt_utc = normalize_utc(value)
    assert dt_utc is not None
    dt_local = dt_utc.astimezone(tz)

    is_local_midnight = (
        dt_local.hour == 0 and dt_local.minute == 0 and dt_local.second == 0 and dt_local.microsecond == 0
    )
    is_utc_midnight = (
        dt_utc.hour == 0 and dt_utc.minute == 0 and dt_utc.second == 0 and dt_utc.microsecond == 0
    )

    if is_local_midnight:
        cal_date = dt_local.date()
        target_date = cal_date + timedelta(days=1) if end_of_day_if_date_only else cal_date
        return datetime(target_date.year, target_date.month, target_date.day, 0, 0, 0, tzinfo=tz).astimezone(
            timezone.utc
        )

    if is_utc_midnight:
        cal_date = dt_utc.date()
        target_date = cal_date + timedelta(days=1) if end_of_day_if_date_only else cal_date
        return datetime(target_date.year, target_date.month, target_date.day, 0, 0, 0, tzinfo=tz).astimezone(
            timezone.utc
        )

    return dt_utc


def _build_outcome_fields(
    code: str | None,
    *,
    custom_msg: str | None = None,
) -> dict[str, str | None]:
    return {
        "outcome_reason": code,
        "outcome_reason_label": get_outcome_reason_label(code),
        "outcome_reason_description": get_outcome_reason_description(code, custom_msg),
    }


def tournament_has_recorded_completion(tournament: Tournament, *, completed_matches: int = 0) -> bool:
    """
    Return True ONLY if finalized completion metadata is backed by real completed matches.
    Never treats stale JSON winner flags with 0 completed matches as completion.
    """
    if completed_matches <= 0:
        return False
    persisted_rs = str(getattr(tournament, "result_status", None) or "").lower()
    if persisted_rs == ResultStatus.FINALIZED.value:
        return True
    cfg = tournament.format_configuration if isinstance(tournament.format_configuration, dict) else {}
    pps = cfg.get("pool_play_state") if isinstance(cfg.get("pool_play_state"), dict) else {}
    return bool(
        getattr(tournament, "winner_summary", None)
        or cfg.get("winner")
        or pps.get("completed")
        or pps.get("is_completed")
        or pps.get("winner")
    )


def compute_tournament_lifecycle(
    tournament: Tournament,
    *,
    participant_count: int = 0,
    total_matches: int = 0,
    completed_matches: int = 0,
    unfinished_matches: int | None = None,
    minimum_required: int | None = None,
    club_timezone: str | None = None,
    now: datetime | None = None,
) -> ComputedLifecycle:
    """
    Compute independent registration_status, competition_status, result_status, and
    outcome_reason for a Tournament using server clock, club timezone, participation rules,
    and actual match/finalization state. Never marks Completed from end_date alone.
    """
    current_now = normalize_utc(now) or datetime.now(timezone.utc)
    loaded_club = _safe_loaded_attr(tournament, "club", None)
    tz_source = club_timezone or getattr(loaded_club, "timezone", None)
    club_tz, tz_name = resolve_club_timezone(tz_source)

    reg_open = resolve_boundary_instant(
        tournament.registration_open_at, club_tz, end_of_day_if_date_only=False
    )
    reg_close = resolve_boundary_instant(
        tournament.registration_close_at, club_tz, end_of_day_if_date_only=True
    )
    start_at = resolve_boundary_instant(
        tournament.start_date, club_tz, end_of_day_if_date_only=False
    )
    end_at = resolve_boundary_instant(
        tournament.end_date, club_tz, end_of_day_if_date_only=True
    )

    min_req = minimum_required if minimum_required is not None else get_format_minimum_participants(tournament)
    min_override = bool(getattr(tournament, "minimum_override", False))
    min_met = (participant_count >= min_req) or min_override
    is_full = bool(
        tournament.max_participants is not None and participant_count >= tournament.max_participants
    )
    is_postponed = bool(getattr(tournament, "is_postponed", False))
    manually_closed = bool(getattr(tournament, "registration_closed_manually", False))
    raw_status = tournament.status
    eff_unfinished = (
        unfinished_matches
        if unfinished_matches is not None
        else max(0, total_matches - completed_matches)
    )
    has_unfinished = eff_unfinished > 0
    persisted_rs = str(getattr(tournament, "result_status", None) or ResultStatus.NOT_AVAILABLE.value).lower()
    persisted_reason = getattr(tournament, "outcome_reason", None)
    custom_reason_msg = getattr(tournament, "outcome_reason_message", None) or getattr(tournament, "cancellation_reason", None)

    if raw_status == TournamentStatus.CANCELLED:
        out = _build_outcome_fields(
            persisted_reason or OutcomeReason.ORGANIZER_CANCELLED.value,
            custom_msg=custom_reason_msg,
        )
        return ComputedLifecycle(
            persisted_status=TournamentStatus.CANCELLED.value,
            competition_status="cancelled",
            competition_status_label=COMPETITION_STATUS_LABELS["cancelled"],
            registration_status="closed",
            registration_status_label=REGISTRATION_STATUS_LABELS["closed"],
            is_registration_open=False,
            is_postponed=False,
            can_register=False,
            can_close_registration=False,
            can_reopen_registration=False,
            is_finalized=False,
            has_unfinished_matches=False,
            club_timezone=tz_name,
            result_status=ResultStatus.NOT_AVAILABLE.value,
            result_status_label=ResultStatus.NOT_AVAILABLE.display_label,
            can_start=False,
            can_view_results=False,
            minimum_required=min_req,
            is_minimum_met=min_met,
            **out,
        )

    if raw_status == TournamentStatus.DRAFT:
        out = _build_outcome_fields(None)
        return ComputedLifecycle(
            persisted_status=TournamentStatus.DRAFT.value,
            competition_status="draft",
            competition_status_label=COMPETITION_STATUS_LABELS["draft"],
            registration_status="not_open",
            registration_status_label=REGISTRATION_STATUS_LABELS["not_open"],
            is_registration_open=False,
            is_postponed=is_postponed,
            can_register=False,
            can_close_registration=False,
            can_reopen_registration=False,
            is_finalized=False,
            has_unfinished_matches=False,
            club_timezone=tz_name,
            result_status=ResultStatus.NOT_AVAILABLE.value,
            result_status_label=ResultStatus.NOT_AVAILABLE.display_label,
            can_start=False,
            can_view_results=False,
            minimum_required=min_req,
            is_minimum_met=min_met,
            **out,
        )

    if raw_status == TournamentStatus.NOT_CONDUCTED:
        reason_code = persisted_reason or (
            OutcomeReason.MINIMUM_PARTICIPATION_NOT_MET.value
            if not min_met
            else OutcomeReason.COMPETITION_NOT_STARTED.value
        )
        out = _build_outcome_fields(reason_code, custom_msg=custom_reason_msg)
        return ComputedLifecycle(
            persisted_status=TournamentStatus.NOT_CONDUCTED.value,
            competition_status="not_conducted",
            competition_status_label=COMPETITION_STATUS_LABELS["not_conducted"],
            registration_status="closed",
            registration_status_label=REGISTRATION_STATUS_LABELS["closed"],
            is_registration_open=False,
            is_postponed=False,
            can_register=False,
            can_close_registration=False,
            can_reopen_registration=False,
            is_finalized=False,
            has_unfinished_matches=False,
            club_timezone=tz_name,
            result_status=ResultStatus.NOT_AVAILABLE.value,
            result_status_label=ResultStatus.NOT_AVAILABLE.display_label,
            can_start=False,
            can_view_results=False,
            minimum_required=min_req,
            is_minimum_met=min_met,
            **out,
        )

    # Guard against stale/corrupt COMPLETED records lacking actual match results
    if raw_status == TournamentStatus.COMPLETED:
        if completed_matches > 0 and not has_unfinished:
            out = _build_outcome_fields(OutcomeReason.ALL_MATCHES_FINALIZED.value)
            return ComputedLifecycle(
                persisted_status=TournamentStatus.COMPLETED.value,
                competition_status="completed",
                competition_status_label=COMPETITION_STATUS_LABELS["completed"],
                registration_status="closed",
                registration_status_label=REGISTRATION_STATUS_LABELS["closed"],
                is_registration_open=False,
                is_postponed=False,
                can_register=False,
                can_close_registration=False,
                can_reopen_registration=False,
                is_finalized=True,
                has_unfinished_matches=False,
                club_timezone=tz_name,
                result_status=ResultStatus.FINALIZED.value,
                result_status_label=ResultStatus.FINALIZED.display_label,
                can_start=False,
                can_view_results=True,
                minimum_required=min_req,
                is_minimum_met=min_met,
                **out,
            )
        if completed_matches > 0 and has_unfinished:
            out = _build_outcome_fields(OutcomeReason.RESULTS_NOT_FINALIZED.value)
            return ComputedLifecycle(
                persisted_status=TournamentStatus.RESULTS_PENDING.value,
                competition_status="results_pending",
                competition_status_label=COMPETITION_STATUS_LABELS["results_pending"],
                registration_status="closed",
                registration_status_label=REGISTRATION_STATUS_LABELS["closed"],
                is_registration_open=False,
                is_postponed=False,
                can_register=False,
                can_close_registration=False,
                can_reopen_registration=False,
                is_finalized=False,
                has_unfinished_matches=True,
                club_timezone=tz_name,
                result_status=ResultStatus.PENDING.value,
                result_status_label=ResultStatus.PENDING.display_label,
                can_start=False,
                can_view_results=False,
                minimum_required=min_req,
                is_minimum_met=min_met,
                **out,
            )
        # 0 completed matches on a COMPLETED record -> must be Not Conducted!
        reason_code = (
            OutcomeReason.MINIMUM_PARTICIPATION_NOT_MET.value
            if not min_met
            else OutcomeReason.COMPETITION_NOT_STARTED.value
        )
        out = _build_outcome_fields(reason_code)
        return ComputedLifecycle(
            persisted_status=TournamentStatus.NOT_CONDUCTED.value,
            competition_status="not_conducted",
            competition_status_label=COMPETITION_STATUS_LABELS["not_conducted"],
            registration_status="closed",
            registration_status_label=REGISTRATION_STATUS_LABELS["closed"],
            is_registration_open=False,
            is_postponed=False,
            can_register=False,
            can_close_registration=False,
            can_reopen_registration=False,
            is_finalized=False,
            has_unfinished_matches=False,
            club_timezone=tz_name,
            result_status=ResultStatus.NOT_AVAILABLE.value,
            result_status_label=ResultStatus.NOT_AVAILABLE.display_label,
            can_start=False,
            can_view_results=False,
            minimum_required=min_req,
            is_minimum_met=min_met,
            **out,
        )

    if raw_status == TournamentStatus.RESULTS_PENDING:
        if completed_matches > 0 and not has_unfinished and persisted_rs == ResultStatus.FINALIZED.value:
            out = _build_outcome_fields(OutcomeReason.ALL_MATCHES_FINALIZED.value)
            return ComputedLifecycle(
                persisted_status=TournamentStatus.COMPLETED.value,
                competition_status="completed",
                competition_status_label=COMPETITION_STATUS_LABELS["completed"],
                registration_status="closed",
                registration_status_label=REGISTRATION_STATUS_LABELS["closed"],
                is_registration_open=False,
                is_postponed=False,
                can_register=False,
                can_close_registration=False,
                can_reopen_registration=False,
                is_finalized=True,
                has_unfinished_matches=False,
                club_timezone=tz_name,
                result_status=ResultStatus.FINALIZED.value,
                result_status_label=ResultStatus.FINALIZED.display_label,
                can_start=False,
                can_view_results=True,
                minimum_required=min_req,
                is_minimum_met=min_met,
                **out,
            )
        out = _build_outcome_fields(OutcomeReason.RESULTS_NOT_FINALIZED.value)
        return ComputedLifecycle(
            persisted_status=TournamentStatus.RESULTS_PENDING.value,
            competition_status="results_pending",
            competition_status_label=COMPETITION_STATUS_LABELS["results_pending"],
            registration_status="closed",
            registration_status_label=REGISTRATION_STATUS_LABELS["closed"],
            is_registration_open=False,
            is_postponed=False,
            can_register=False,
            can_close_registration=False,
            can_reopen_registration=False,
            is_finalized=False,
            has_unfinished_matches=has_unfinished,
            club_timezone=tz_name,
            result_status=ResultStatus.PENDING.value,
            result_status_label=ResultStatus.PENDING.display_label,
            can_start=False,
            can_view_results=False,
            minimum_required=min_req,
            is_minimum_met=min_met,
            **out,
        )

    if raw_status == TournamentStatus.IN_PROGRESS:
        # Genuinely started competition
        if (
            completed_matches > 0
            and not has_unfinished
            and (persisted_rs == ResultStatus.FINALIZED.value or tournament_has_recorded_completion(tournament, completed_matches=completed_matches))
        ):
            out = _build_outcome_fields(OutcomeReason.ALL_MATCHES_FINALIZED.value)
            return ComputedLifecycle(
                persisted_status=TournamentStatus.COMPLETED.value,
                competition_status="completed",
                competition_status_label=COMPETITION_STATUS_LABELS["completed"],
                registration_status="closed",
                registration_status_label=REGISTRATION_STATUS_LABELS["closed"],
                is_registration_open=False,
                is_postponed=False,
                can_register=False,
                can_close_registration=False,
                can_reopen_registration=False,
                is_finalized=True,
                has_unfinished_matches=False,
                club_timezone=tz_name,
                result_status=ResultStatus.FINALIZED.value,
                result_status_label=ResultStatus.FINALIZED.display_label,
                can_start=False,
                can_view_results=True,
                minimum_required=min_req,
                is_minimum_met=min_met,
                **out,
            )

        if total_matches == 0 and completed_matches == 0 and end_at is not None and current_now >= end_at:
            reason_code = (
                OutcomeReason.MINIMUM_PARTICIPATION_NOT_MET.value
                if not min_met
                else OutcomeReason.COMPETITION_NOT_STARTED.value
            )
            out = _build_outcome_fields(reason_code)
            return ComputedLifecycle(
                persisted_status=TournamentStatus.NOT_CONDUCTED.value,
                competition_status="not_conducted",
                competition_status_label=COMPETITION_STATUS_LABELS["not_conducted"],
                registration_status="closed",
                registration_status_label=REGISTRATION_STATUS_LABELS["closed"],
                is_registration_open=False,
                is_postponed=False,
                can_register=False,
                can_close_registration=False,
                can_reopen_registration=False,
                is_finalized=False,
                has_unfinished_matches=False,
                club_timezone=tz_name,
                result_status=ResultStatus.NOT_AVAILABLE.value,
                result_status_label=ResultStatus.NOT_AVAILABLE.display_label,
                can_start=False,
                can_view_results=False,
                minimum_required=min_req,
                is_minimum_met=min_met,
                **out,
            )

        if end_at is not None and current_now >= end_at:
            out = _build_outcome_fields(OutcomeReason.RESULTS_NOT_FINALIZED.value)
            return ComputedLifecycle(
                persisted_status=TournamentStatus.RESULTS_PENDING.value,
                competition_status="results_pending",
                competition_status_label=COMPETITION_STATUS_LABELS["results_pending"],
                registration_status="closed",
                registration_status_label=REGISTRATION_STATUS_LABELS["closed"],
                is_registration_open=False,
                is_postponed=False,
                can_register=False,
                can_close_registration=False,
                can_reopen_registration=False,
                is_finalized=False,
                has_unfinished_matches=has_unfinished,
                club_timezone=tz_name,
                result_status=ResultStatus.PENDING.value,
                result_status_label=ResultStatus.PENDING.display_label,
                can_start=False,
                can_view_results=False,
                minimum_required=min_req,
                is_minimum_met=min_met,
                **out,
            )

        rs = ResultStatus.PENDING.value if completed_matches > 0 else ResultStatus.NOT_AVAILABLE.value
        rs_lbl = ResultStatus.PENDING.display_label if completed_matches > 0 else ResultStatus.NOT_AVAILABLE.display_label
        out = _build_outcome_fields(None)
        return ComputedLifecycle(
            persisted_status=TournamentStatus.IN_PROGRESS.value,
            competition_status="in_progress",
            competition_status_label=COMPETITION_STATUS_LABELS["in_progress"],
            registration_status="closed",
            registration_status_label=REGISTRATION_STATUS_LABELS["closed"],
            is_registration_open=False,
            is_postponed=False,
            can_register=False,
            can_close_registration=False,
            can_reopen_registration=False,
            is_finalized=False,
            has_unfinished_matches=has_unfinished or total_matches > completed_matches,
            club_timezone=tz_name,
            result_status=rs,
            result_status_label=rs_lbl,
            can_start=False,
            can_view_results=False,
            minimum_required=min_req,
            is_minimum_met=min_met,
            **out,
        )

    # Unstarted states: REGISTRATION_OPEN / REGISTRATION_CLOSED (using revised dates if postponed)
    if end_at is not None and current_now >= end_at:
        reason_code = (
            OutcomeReason.MINIMUM_PARTICIPATION_NOT_MET.value
            if not min_met
            else OutcomeReason.COMPETITION_NOT_STARTED.value
        )
        out = _build_outcome_fields(reason_code)
        return ComputedLifecycle(
            persisted_status=TournamentStatus.NOT_CONDUCTED.value,
            competition_status="not_conducted",
            competition_status_label=COMPETITION_STATUS_LABELS["not_conducted"],
            registration_status="closed",
            registration_status_label=REGISTRATION_STATUS_LABELS["closed"],
            is_registration_open=False,
            is_postponed=False,
            can_register=False,
            can_close_registration=False,
            can_reopen_registration=False,
            is_finalized=False,
            has_unfinished_matches=False,
            club_timezone=tz_name,
            result_status=ResultStatus.NOT_AVAILABLE.value,
            result_status_label=ResultStatus.NOT_AVAILABLE.display_label,
            can_start=False,
            can_view_results=False,
            minimum_required=min_req,
            is_minimum_met=min_met,
            **out,
        )

    # Only auto-transition to IN_PROGRESS on start_at if minimum is met AND schedule/matches exist
    if (
        start_at is not None
        and current_now >= start_at
        and min_met
        and total_matches > 0
    ):
        rs = ResultStatus.PENDING.value if completed_matches > 0 else ResultStatus.NOT_AVAILABLE.value
        rs_lbl = ResultStatus.PENDING.display_label if completed_matches > 0 else ResultStatus.NOT_AVAILABLE.display_label
        out = _build_outcome_fields(None)
        return ComputedLifecycle(
            persisted_status=TournamentStatus.IN_PROGRESS.value,
            competition_status="in_progress",
            competition_status_label=COMPETITION_STATUS_LABELS["in_progress"],
            registration_status="closed",
            registration_status_label=REGISTRATION_STATUS_LABELS["closed"],
            is_registration_open=False,
            is_postponed=False,
            can_register=False,
            can_close_registration=False,
            can_reopen_registration=False,
            is_finalized=False,
            has_unfinished_matches=total_matches > completed_matches,
            club_timezone=tz_name,
            result_status=rs,
            result_status_label=rs_lbl,
            can_start=False,
            can_view_results=False,
            minimum_required=min_req,
            is_minimum_met=min_met,
            **out,
        )

    comp_status = "postponed" if is_postponed else "upcoming"
    comp_label = COMPETITION_STATUS_LABELS[comp_status]
    deadline_passed = bool(reg_close is not None and current_now >= reg_close)
    before_open = bool(reg_open is not None and current_now < reg_open)
    start_passed = bool(start_at is not None and current_now >= start_at)

    reason_code: str | None = (
        OutcomeReason.ORGANIZER_POSTPONED.value
        if is_postponed
        else (
            OutcomeReason.MINIMUM_PARTICIPATION_NOT_MET.value
            if (deadline_passed or manually_closed or raw_status == TournamentStatus.REGISTRATION_CLOSED) and not min_met
            else None
        )
    )
    out = _build_outcome_fields(reason_code, custom_msg=custom_reason_msg if is_postponed else None)

    if raw_status == TournamentStatus.REGISTRATION_CLOSED or manually_closed or deadline_passed or start_passed:
        can_reopen = (
            completed_matches == 0
            and not deadline_passed
            and (start_at is None or current_now < start_at)
            and not is_full
        )
        return ComputedLifecycle(
            persisted_status=TournamentStatus.REGISTRATION_CLOSED.value,
            competition_status=comp_status,
            competition_status_label=comp_label,
            registration_status="closed",
            registration_status_label=REGISTRATION_STATUS_LABELS["closed"],
            is_registration_open=False,
            is_postponed=is_postponed,
            can_register=False,
            can_close_registration=False,
            can_reopen_registration=can_reopen,
            is_finalized=False,
            has_unfinished_matches=False,
            club_timezone=tz_name,
            result_status=ResultStatus.NOT_AVAILABLE.value,
            result_status_label=ResultStatus.NOT_AVAILABLE.display_label,
            can_start=min_met and total_matches > 0,
            can_view_results=False,
            minimum_required=min_req,
            is_minimum_met=min_met,
            **out,
        )

    if before_open:
        return ComputedLifecycle(
            persisted_status=TournamentStatus.REGISTRATION_OPEN.value,
            competition_status=comp_status,
            competition_status_label=comp_label,
            registration_status="not_open",
            registration_status_label=REGISTRATION_STATUS_LABELS["not_open"],
            is_registration_open=False,
            is_postponed=is_postponed,
            can_register=False,
            can_close_registration=True,
            can_reopen_registration=False,
            is_finalized=False,
            has_unfinished_matches=False,
            club_timezone=tz_name,
            result_status=ResultStatus.NOT_AVAILABLE.value,
            result_status_label=ResultStatus.NOT_AVAILABLE.display_label,
            can_start=False,
            can_view_results=False,
            minimum_required=min_req,
            is_minimum_met=min_met,
            **out,
        )

    if is_full:
        return ComputedLifecycle(
            persisted_status=TournamentStatus.REGISTRATION_OPEN.value,
            competition_status=comp_status,
            competition_status_label=comp_label,
            registration_status="full",
            registration_status_label=REGISTRATION_STATUS_LABELS["full"],
            is_registration_open=False,
            is_postponed=is_postponed,
            can_register=False,
            can_close_registration=True,
            can_reopen_registration=False,
            is_finalized=False,
            has_unfinished_matches=False,
            club_timezone=tz_name,
            result_status=ResultStatus.NOT_AVAILABLE.value,
            result_status_label=ResultStatus.NOT_AVAILABLE.display_label,
            can_start=False,
            can_view_results=False,
            minimum_required=min_req,
            is_minimum_met=min_met,
            **out,
        )

    return ComputedLifecycle(
        persisted_status=TournamentStatus.REGISTRATION_OPEN.value,
        competition_status=comp_status,
        competition_status_label=comp_label,
        registration_status="open",
        registration_status_label=REGISTRATION_STATUS_LABELS["open"],
        is_registration_open=True,
        is_postponed=is_postponed,
        can_register=True,
        can_close_registration=True,
        can_reopen_registration=False,
        is_finalized=False,
        has_unfinished_matches=False,
        club_timezone=tz_name,
        result_status=ResultStatus.NOT_AVAILABLE.value,
        result_status_label=ResultStatus.NOT_AVAILABLE.display_label,
        can_start=False,
        can_view_results=False,
        minimum_required=min_req,
        is_minimum_met=min_met,
        **out,
    )


def compute_league_lifecycle(
    league: League,
    *,
    teams_count: int = 0,
    total_matches: int = 0,
    completed_matches: int = 0,
    unfinished_matches: int = 0,
    playoffs_pending: bool = False,
    effective_end_date: datetime | date | None = None,
    club_timezone: str | None = None,
    now: datetime | None = None,
) -> ComputedLifecycle:
    """
    Compute independent registration_status, competition_status, result_status, and
    outcome_reason for a League. Never marks Completed without finalized match results.
    """
    current_now = normalize_utc(now) or datetime.now(timezone.utc)
    loaded_club = _safe_loaded_attr(league, "club", None)
    tz_source = club_timezone or getattr(loaded_club, "timezone", None)
    club_tz, tz_name = resolve_club_timezone(tz_source)

    reg_open = resolve_boundary_instant(
        league.registration_open_at, club_tz, end_of_day_if_date_only=False
    )
    reg_close = resolve_boundary_instant(
        league.registration_close_at, club_tz, end_of_day_if_date_only=True
    )
    start_at = resolve_boundary_instant(
        league.start_date, club_tz, end_of_day_if_date_only=False
    )

    end_source = effective_end_date or league.end_date
    if end_source is None:
        weeks = _safe_loaded_attr(league, "weeks", None) or []
        week_ends = [w.end_date for w in weeks if getattr(w, "end_date", None) is not None]
        if week_ends:
            end_source = max(week_ends)
    end_at = resolve_boundary_instant(end_source, club_tz, end_of_day_if_date_only=True)

    min_req = max(2, int(getattr(league, "min_teams", None) or 2))
    min_override = bool(getattr(league, "minimum_override", False))
    min_met = (teams_count >= min_req) or min_override
    is_full = bool(league.max_teams is not None and teams_count >= league.max_teams)
    is_postponed = bool(getattr(league, "is_postponed", False))
    manually_closed = bool(getattr(league, "registration_closed_manually", False))
    raw_status = league.status
    has_unfinished = unfinished_matches > 0 or playoffs_pending
    persisted_rs = str(getattr(league, "result_status", None) or ResultStatus.NOT_AVAILABLE.value).lower()
    persisted_reason = getattr(league, "outcome_reason", None)
    custom_reason_msg = getattr(league, "outcome_reason_message", None) or getattr(league, "cancellation_reason", None)

    if raw_status == LeagueStatus.CANCELLED:
        out = _build_outcome_fields(
            persisted_reason or OutcomeReason.ORGANIZER_CANCELLED.value,
            custom_msg=custom_reason_msg,
        )
        return ComputedLifecycle(
            persisted_status=LeagueStatus.CANCELLED.value,
            competition_status="cancelled",
            competition_status_label=COMPETITION_STATUS_LABELS["cancelled"],
            registration_status="closed",
            registration_status_label=REGISTRATION_STATUS_LABELS["closed"],
            is_registration_open=False,
            is_postponed=False,
            can_register=False,
            can_close_registration=False,
            can_reopen_registration=False,
            is_finalized=False,
            has_unfinished_matches=False,
            club_timezone=tz_name,
            result_status=ResultStatus.NOT_AVAILABLE.value,
            result_status_label=ResultStatus.NOT_AVAILABLE.display_label,
            can_start=False,
            can_view_results=False,
            minimum_required=min_req,
            is_minimum_met=min_met,
            **out,
        )

    if raw_status == LeagueStatus.DRAFT:
        out = _build_outcome_fields(None)
        return ComputedLifecycle(
            persisted_status=LeagueStatus.DRAFT.value,
            competition_status="draft",
            competition_status_label=COMPETITION_STATUS_LABELS["draft"],
            registration_status="not_open",
            registration_status_label=REGISTRATION_STATUS_LABELS["not_open"],
            is_registration_open=False,
            is_postponed=is_postponed,
            can_register=False,
            can_close_registration=False,
            can_reopen_registration=False,
            is_finalized=False,
            has_unfinished_matches=False,
            club_timezone=tz_name,
            result_status=ResultStatus.NOT_AVAILABLE.value,
            result_status_label=ResultStatus.NOT_AVAILABLE.display_label,
            can_start=False,
            can_view_results=False,
            minimum_required=min_req,
            is_minimum_met=min_met,
            **out,
        )

    if raw_status == LeagueStatus.NOT_CONDUCTED:
        reason_code = persisted_reason or (
            OutcomeReason.MINIMUM_PARTICIPATION_NOT_MET.value
            if not min_met
            else OutcomeReason.COMPETITION_NOT_STARTED.value
        )
        out = _build_outcome_fields(reason_code, custom_msg=custom_reason_msg)
        return ComputedLifecycle(
            persisted_status=LeagueStatus.NOT_CONDUCTED.value,
            competition_status="not_conducted",
            competition_status_label=COMPETITION_STATUS_LABELS["not_conducted"],
            registration_status="closed",
            registration_status_label=REGISTRATION_STATUS_LABELS["closed"],
            is_registration_open=False,
            is_postponed=False,
            can_register=False,
            can_close_registration=False,
            can_reopen_registration=False,
            is_finalized=False,
            has_unfinished_matches=False,
            club_timezone=tz_name,
            result_status=ResultStatus.NOT_AVAILABLE.value,
            result_status_label=ResultStatus.NOT_AVAILABLE.display_label,
            can_start=False,
            can_view_results=False,
            minimum_required=min_req,
            is_minimum_met=min_met,
            **out,
        )

    if raw_status == LeagueStatus.COMPLETED:
        if completed_matches > 0 and not has_unfinished:
            out = _build_outcome_fields(OutcomeReason.ALL_MATCHES_FINALIZED.value)
            return ComputedLifecycle(
                persisted_status=LeagueStatus.COMPLETED.value,
                competition_status="completed",
                competition_status_label=COMPETITION_STATUS_LABELS["completed"],
                registration_status="closed",
                registration_status_label=REGISTRATION_STATUS_LABELS["closed"],
                is_registration_open=False,
                is_postponed=False,
                can_register=False,
                can_close_registration=False,
                can_reopen_registration=False,
                is_finalized=True,
                has_unfinished_matches=False,
                club_timezone=tz_name,
                result_status=ResultStatus.FINALIZED.value,
                result_status_label=ResultStatus.FINALIZED.display_label,
                can_start=False,
                can_view_results=True,
                minimum_required=min_req,
                is_minimum_met=min_met,
                **out,
            )
        if completed_matches > 0 and has_unfinished:
            out = _build_outcome_fields(OutcomeReason.RESULTS_NOT_FINALIZED.value)
            return ComputedLifecycle(
                persisted_status=LeagueStatus.RESULTS_PENDING.value,
                competition_status="results_pending",
                competition_status_label=COMPETITION_STATUS_LABELS["results_pending"],
                registration_status="closed",
                registration_status_label=REGISTRATION_STATUS_LABELS["closed"],
                is_registration_open=False,
                is_postponed=False,
                can_register=False,
                can_close_registration=False,
                can_reopen_registration=False,
                is_finalized=False,
                has_unfinished_matches=True,
                club_timezone=tz_name,
                result_status=ResultStatus.PENDING.value,
                result_status_label=ResultStatus.PENDING.display_label,
                can_start=False,
                can_view_results=False,
                minimum_required=min_req,
                is_minimum_met=min_met,
                **out,
            )
        reason_code = (
            OutcomeReason.MINIMUM_PARTICIPATION_NOT_MET.value
            if not min_met
            else OutcomeReason.COMPETITION_NOT_STARTED.value
        )
        out = _build_outcome_fields(reason_code)
        return ComputedLifecycle(
            persisted_status=LeagueStatus.NOT_CONDUCTED.value,
            competition_status="not_conducted",
            competition_status_label=COMPETITION_STATUS_LABELS["not_conducted"],
            registration_status="closed",
            registration_status_label=REGISTRATION_STATUS_LABELS["closed"],
            is_registration_open=False,
            is_postponed=False,
            can_register=False,
            can_close_registration=False,
            can_reopen_registration=False,
            is_finalized=False,
            has_unfinished_matches=False,
            club_timezone=tz_name,
            result_status=ResultStatus.NOT_AVAILABLE.value,
            result_status_label=ResultStatus.NOT_AVAILABLE.display_label,
            can_start=False,
            can_view_results=False,
            minimum_required=min_req,
            is_minimum_met=min_met,
            **out,
        )

    if raw_status == LeagueStatus.RESULTS_PENDING:
        if completed_matches > 0 and not has_unfinished and persisted_rs == ResultStatus.FINALIZED.value:
            out = _build_outcome_fields(OutcomeReason.ALL_MATCHES_FINALIZED.value)
            return ComputedLifecycle(
                persisted_status=LeagueStatus.COMPLETED.value,
                competition_status="completed",
                competition_status_label=COMPETITION_STATUS_LABELS["completed"],
                registration_status="closed",
                registration_status_label=REGISTRATION_STATUS_LABELS["closed"],
                is_registration_open=False,
                is_postponed=False,
                can_register=False,
                can_close_registration=False,
                can_reopen_registration=False,
                is_finalized=True,
                has_unfinished_matches=False,
                club_timezone=tz_name,
                result_status=ResultStatus.FINALIZED.value,
                result_status_label=ResultStatus.FINALIZED.display_label,
                can_start=False,
                can_view_results=True,
                minimum_required=min_req,
                is_minimum_met=min_met,
                **out,
            )
        out = _build_outcome_fields(OutcomeReason.RESULTS_NOT_FINALIZED.value)
        return ComputedLifecycle(
            persisted_status=LeagueStatus.RESULTS_PENDING.value,
            competition_status="results_pending",
            competition_status_label=COMPETITION_STATUS_LABELS["results_pending"],
            registration_status="closed",
            registration_status_label=REGISTRATION_STATUS_LABELS["closed"],
            is_registration_open=False,
            is_postponed=False,
            can_register=False,
            can_close_registration=False,
            can_reopen_registration=False,
            is_finalized=False,
            has_unfinished_matches=has_unfinished,
            club_timezone=tz_name,
            result_status=ResultStatus.PENDING.value,
            result_status_label=ResultStatus.PENDING.display_label,
            can_start=False,
            can_view_results=False,
            minimum_required=min_req,
            is_minimum_met=min_met,
            **out,
        )

    if raw_status in (LeagueStatus.IN_PROGRESS, LeagueStatus.PLAYOFFS):
        if total_matches == 0 and completed_matches == 0 and end_at is not None and current_now >= end_at:
            reason_code = (
                OutcomeReason.MINIMUM_PARTICIPATION_NOT_MET.value
                if not min_met
                else OutcomeReason.COMPETITION_NOT_STARTED.value
            )
            out = _build_outcome_fields(reason_code)
            return ComputedLifecycle(
                persisted_status=LeagueStatus.NOT_CONDUCTED.value,
                competition_status="not_conducted",
                competition_status_label=COMPETITION_STATUS_LABELS["not_conducted"],
                registration_status="closed",
                registration_status_label=REGISTRATION_STATUS_LABELS["closed"],
                is_registration_open=False,
                is_postponed=False,
                can_register=False,
                can_close_registration=False,
                can_reopen_registration=False,
                is_finalized=False,
                has_unfinished_matches=False,
                club_timezone=tz_name,
                result_status=ResultStatus.NOT_AVAILABLE.value,
                result_status_label=ResultStatus.NOT_AVAILABLE.display_label,
                can_start=False,
                can_view_results=False,
                minimum_required=min_req,
                is_minimum_met=min_met,
                **out,
            )

        if end_at is not None and current_now >= end_at:
            out = _build_outcome_fields(OutcomeReason.RESULTS_NOT_FINALIZED.value)
            return ComputedLifecycle(
                persisted_status=LeagueStatus.RESULTS_PENDING.value,
                competition_status="results_pending",
                competition_status_label=COMPETITION_STATUS_LABELS["results_pending"],
                registration_status="closed",
                registration_status_label=REGISTRATION_STATUS_LABELS["closed"],
                is_registration_open=False,
                is_postponed=False,
                can_register=False,
                can_close_registration=False,
                can_reopen_registration=False,
                is_finalized=False,
                has_unfinished_matches=has_unfinished,
                club_timezone=tz_name,
                result_status=ResultStatus.PENDING.value,
                result_status_label=ResultStatus.PENDING.display_label,
                can_start=False,
                can_view_results=False,
                minimum_required=min_req,
                is_minimum_met=min_met,
                **out,
            )

        rs = ResultStatus.PENDING.value if completed_matches > 0 else ResultStatus.NOT_AVAILABLE.value
        rs_lbl = ResultStatus.PENDING.display_label if completed_matches > 0 else ResultStatus.NOT_AVAILABLE.display_label
        out = _build_outcome_fields(None)
        return ComputedLifecycle(
            persisted_status=raw_status.value,
            competition_status="in_progress",
            competition_status_label="Playoffs" if raw_status == LeagueStatus.PLAYOFFS else COMPETITION_STATUS_LABELS["in_progress"],
            registration_status="closed",
            registration_status_label=REGISTRATION_STATUS_LABELS["closed"],
            is_registration_open=False,
            is_postponed=False,
            can_register=False,
            can_close_registration=False,
            can_reopen_registration=False,
            is_finalized=False,
            has_unfinished_matches=has_unfinished,
            club_timezone=tz_name,
            result_status=rs,
            result_status_label=rs_lbl,
            can_start=False,
            can_view_results=False,
            minimum_required=min_req,
            is_minimum_met=min_met,
            **out,
        )

    # Unstarted League states: REGISTRATION_OPEN / REGISTRATION_CLOSED (using revised dates if postponed)
    if end_at is not None and current_now >= end_at:
        reason_code = (
            OutcomeReason.MINIMUM_PARTICIPATION_NOT_MET.value
            if not min_met
            else OutcomeReason.COMPETITION_NOT_STARTED.value
        )
        out = _build_outcome_fields(reason_code)
        return ComputedLifecycle(
            persisted_status=LeagueStatus.NOT_CONDUCTED.value,
            competition_status="not_conducted",
            competition_status_label=COMPETITION_STATUS_LABELS["not_conducted"],
            registration_status="closed",
            registration_status_label=REGISTRATION_STATUS_LABELS["closed"],
            is_registration_open=False,
            is_postponed=False,
            can_register=False,
            can_close_registration=False,
            can_reopen_registration=False,
            is_finalized=False,
            has_unfinished_matches=False,
            club_timezone=tz_name,
            result_status=ResultStatus.NOT_AVAILABLE.value,
            result_status_label=ResultStatus.NOT_AVAILABLE.display_label,
            can_start=False,
            can_view_results=False,
            minimum_required=min_req,
            is_minimum_met=min_met,
            **out,
        )

    if (
        start_at is not None
        and current_now >= start_at
        and min_met
        and total_matches > 0
    ):
        rs = ResultStatus.PENDING.value if completed_matches > 0 else ResultStatus.NOT_AVAILABLE.value
        rs_lbl = ResultStatus.PENDING.display_label if completed_matches > 0 else ResultStatus.NOT_AVAILABLE.display_label
        out = _build_outcome_fields(None)
        return ComputedLifecycle(
            persisted_status=LeagueStatus.IN_PROGRESS.value,
            competition_status="in_progress",
            competition_status_label=COMPETITION_STATUS_LABELS["in_progress"],
            registration_status="closed",
            registration_status_label=REGISTRATION_STATUS_LABELS["closed"],
            is_registration_open=False,
            is_postponed=False,
            can_register=False,
            can_close_registration=False,
            can_reopen_registration=False,
            is_finalized=False,
            has_unfinished_matches=has_unfinished,
            club_timezone=tz_name,
            result_status=rs,
            result_status_label=rs_lbl,
            can_start=False,
            can_view_results=False,
            minimum_required=min_req,
            is_minimum_met=min_met,
            **out,
        )

    comp_status = "postponed" if is_postponed else "upcoming"
    comp_label = COMPETITION_STATUS_LABELS[comp_status]
    deadline_passed = bool(reg_close is not None and current_now >= reg_close)
    before_open = bool(reg_open is not None and current_now < reg_open)
    start_passed = bool(start_at is not None and current_now >= start_at)

    reason_code = (
        OutcomeReason.ORGANIZER_POSTPONED.value
        if is_postponed
        else (
            OutcomeReason.MINIMUM_PARTICIPATION_NOT_MET.value
            if (deadline_passed or manually_closed or raw_status == LeagueStatus.REGISTRATION_CLOSED) and not min_met
            else None
        )
    )
    out = _build_outcome_fields(reason_code, custom_msg=custom_reason_msg if is_postponed else None)

    if raw_status == LeagueStatus.REGISTRATION_CLOSED or manually_closed or deadline_passed or start_passed:
        can_reopen = (
            completed_matches == 0
            and not deadline_passed
            and (start_at is None or current_now < start_at)
            and not is_full
        )
        return ComputedLifecycle(
            persisted_status=LeagueStatus.REGISTRATION_CLOSED.value,
            competition_status=comp_status,
            competition_status_label=comp_label,
            registration_status="closed",
            registration_status_label=REGISTRATION_STATUS_LABELS["closed"],
            is_registration_open=False,
            is_postponed=is_postponed,
            can_register=False,
            can_close_registration=False,
            can_reopen_registration=can_reopen,
            is_finalized=False,
            has_unfinished_matches=False,
            club_timezone=tz_name,
            result_status=ResultStatus.NOT_AVAILABLE.value,
            result_status_label=ResultStatus.NOT_AVAILABLE.display_label,
            can_start=min_met and total_matches > 0,
            can_view_results=False,
            minimum_required=min_req,
            is_minimum_met=min_met,
            **out,
        )

    if before_open:
        return ComputedLifecycle(
            persisted_status=LeagueStatus.REGISTRATION_OPEN.value,
            competition_status=comp_status,
            competition_status_label=comp_label,
            registration_status="not_open",
            registration_status_label=REGISTRATION_STATUS_LABELS["not_open"],
            is_registration_open=False,
            is_postponed=is_postponed,
            can_register=False,
            can_close_registration=True,
            can_reopen_registration=False,
            is_finalized=False,
            has_unfinished_matches=False,
            club_timezone=tz_name,
            result_status=ResultStatus.NOT_AVAILABLE.value,
            result_status_label=ResultStatus.NOT_AVAILABLE.display_label,
            can_start=False,
            can_view_results=False,
            minimum_required=min_req,
            is_minimum_met=min_met,
            **out,
        )

    if is_full:
        return ComputedLifecycle(
            persisted_status=LeagueStatus.REGISTRATION_OPEN.value,
            competition_status=comp_status,
            competition_status_label=comp_label,
            registration_status="full",
            registration_status_label=REGISTRATION_STATUS_LABELS["full"],
            is_registration_open=False,
            is_postponed=is_postponed,
            can_register=False,
            can_close_registration=True,
            can_reopen_registration=False,
            is_finalized=False,
            has_unfinished_matches=False,
            club_timezone=tz_name,
            result_status=ResultStatus.NOT_AVAILABLE.value,
            result_status_label=ResultStatus.NOT_AVAILABLE.display_label,
            can_start=False,
            can_view_results=False,
            minimum_required=min_req,
            is_minimum_met=min_met,
            **out,
        )

    return ComputedLifecycle(
        persisted_status=LeagueStatus.REGISTRATION_OPEN.value,
        competition_status=comp_status,
        competition_status_label=comp_label,
        registration_status="open",
        registration_status_label=REGISTRATION_STATUS_LABELS["open"],
        is_registration_open=True,
        is_postponed=is_postponed,
        can_register=True,
        can_close_registration=True,
        can_reopen_registration=False,
        is_finalized=False,
        has_unfinished_matches=False,
        club_timezone=tz_name,
        result_status=ResultStatus.NOT_AVAILABLE.value,
        result_status_label=ResultStatus.NOT_AVAILABLE.display_label,
        can_start=False,
        can_view_results=False,
        minimum_required=min_req,
        is_minimum_met=min_met,
        **out,
    )


def _is_postgresql(db: AsyncSession) -> bool:
    try:
        bind = db.get_bind()
        return bind is not None and "postgresql" in str(bind.dialect.name).lower()
    except Exception:
        return False


def _tournament_lifecycle_event_type(new_status: TournamentStatus) -> EventType:
    if new_status == TournamentStatus.REGISTRATION_CLOSED:
        return EventType.TOURNAMENT_REGISTRATION_CLOSED
    if new_status == TournamentStatus.IN_PROGRESS:
        return EventType.TOURNAMENT_STARTED
    if new_status == TournamentStatus.COMPLETED:
        return EventType.TOURNAMENT_COMPLETED
    if new_status == TournamentStatus.CANCELLED:
        return EventType.TOURNAMENT_CANCELLED
    return EventType.TOURNAMENT_UPDATED


def _league_lifecycle_event_type(new_status: LeagueStatus) -> EventType:
    if new_status == LeagueStatus.REGISTRATION_CLOSED:
        return EventType.LEAGUE_REGISTRATION_CLOSED
    if new_status == LeagueStatus.IN_PROGRESS:
        return EventType.LEAGUE_STARTED
    if new_status == LeagueStatus.COMPLETED:
        return EventType.LEAGUE_COMPLETED
    if new_status == LeagueStatus.CANCELLED:
        return EventType.LEAGUE_CANCELLED
    return EventType.LEAGUE_UPDATED


async def reconcile_due_tournaments(
    db: AsyncSession,
    *,
    now: datetime | None = None,
    club_id: UUID | None = None,
    tournament_ids: list[UUID] | None = None,
    emit_events: bool = True,
    skip_locked: bool = False,
) -> int:
    """
    Detect and persist overdue Tournament lifecycle transitions atomically.
    Uses transaction-safe event emission after commit.
    """
    current_now = normalize_utc(now) or datetime.now(timezone.utc)
    # Widen candidate lookup by +26 hours so every IANA timezone (-12..+14h) is captured
    cutoff = current_now + timedelta(hours=26)

    stmt = (
        select(Tournament)
        .where(
            Tournament.status.in_([
                TournamentStatus.REGISTRATION_OPEN,
                TournamentStatus.REGISTRATION_CLOSED,
                TournamentStatus.IN_PROGRESS,
                TournamentStatus.RESULTS_PENDING,
            ]),
            or_(
                Tournament.end_date <= cutoff,
                Tournament.start_date <= cutoff,
                Tournament.registration_close_at <= cutoff,
            ),
        )
        .options(selectinload(Tournament.club))
    )
    if club_id is not None:
        stmt = stmt.where(Tournament.club_id == club_id)
    if tournament_ids:
        stmt = stmt.where(Tournament.id.in_(tournament_ids))
    if skip_locked and _is_postgresql(db):
        stmt = stmt.with_for_update(skip_locked=True)

    candidates = list((await db.execute(stmt)).scalars().all())
    if not candidates:
        return 0

    counts_map = await compute_tournaments_counts(db, candidates)
    eligibility_map = await compute_tournaments_closure_eligibility(db, candidates, counts_map)

    t_ids = [t.id for t in candidates]
    match_stats_res = await db.execute(
        select(Match.tournament_id, Match.status, func.count(Match.id))
        .where(Match.tournament_id.in_(t_ids), Match.status != MatchStatus.CANCELLED)
        .group_by(Match.tournament_id, Match.status)
    )
    total_by_tid: dict[UUID, int] = {}
    completed_by_tid: dict[UUID, int] = {}
    for tid, m_status, cnt in match_stats_res.all():
        if tid is None:
            continue
        c = int(cnt)
        total_by_tid[tid] = total_by_tid.get(tid, 0) + c
        if m_status == MatchStatus.COMPLETED:
            completed_by_tid[tid] = completed_by_tid.get(tid, 0) + c

    pending_outbox_ids: list[str] = []
    transitioned = 0

    for t in candidates:
        t_counts = counts_map[t.id]
        t_total = total_by_tid.get(t.id, 0)
        t_completed = completed_by_tid.get(t.id, 0)
        lc = compute_tournament_lifecycle(
            t,
            participant_count=t_counts.participant_count,
            total_matches=t_total,
            completed_matches=t_completed,
            club_timezone=t.club.timezone if t.club else "UTC",
            now=current_now,
        )
        target_status = TournamentStatus(lc.persisted_status)
        if target_status == t.status:
            continue
        # Never allow scheduler to overwrite terminal states or force completed without finalized results
        if t.status in (TournamentStatus.CANCELLED, TournamentStatus.NOT_CONDUCTED, TournamentStatus.COMPLETED):
            continue
        if target_status == TournamentStatus.COMPLETED and t.result_status != ResultStatus.FINALIZED.value:
            continue

        old_status = t.status
        # Seed registrations cleanly if transitioning out of REGISTRATION_OPEN and eligible
        if (
            old_status == TournamentStatus.REGISTRATION_OPEN
            and target_status in (TournamentStatus.REGISTRATION_CLOSED, TournamentStatus.IN_PROGRESS)
            and eligibility_map[t.id].can_close
        ):
            try:
                from app.services.competition_service import CompetitionService
                comp_svc = CompetitionService(db)
                async with db.begin_nested():
                    if t.format in (
                        TournamentFormat.BRACKET,
                        TournamentFormat.ROUND_ROBIN,
                        TournamentFormat.POOL_PLAY,
                    ):
                        await comp_svc.finalize_registrations_and_seed(t, commit=False)
                    elif t.format == TournamentFormat.SCRAMBLE:
                        await comp_svc.finalize_scramble_registrations_and_seed(t, commit=False)
            except Exception as exc:
                logger.warning("Lifecycle auto-seed skipped for tournament %s: %s", t.id, exc)

        t.status = target_status
        t.outcome_reason = lc.outcome_reason
        t.result_status = lc.result_status
        if target_status in (TournamentStatus.IN_PROGRESS, TournamentStatus.COMPLETED, TournamentStatus.NOT_CONDUCTED, TournamentStatus.RESULTS_PENDING):
            t.is_postponed = False
        cfg = dict(t.format_configuration or {}) if isinstance(t.format_configuration, dict) else {}
        if target_status == TournamentStatus.NOT_CONDUCTED:
            t.winner_summary = None
            t.runner_up_summary = None
            t.finalized_at = None
            cfg.pop("winner", None)
            cfg.pop("podium", None)
            cfg.pop("final_results", None)
            cfg.pop("completed_at", None)
            cfg["configuration_stage"] = "not_conducted"
            t.format_configuration = cfg
        elif target_status == TournamentStatus.RESULTS_PENDING:
            t.winner_summary = None
            t.runner_up_summary = None
            cfg["configuration_stage"] = "results_pending"
            t.format_configuration = cfg
        elif target_status == TournamentStatus.COMPLETED:
            cfg["configuration_stage"] = "completed"
            t.format_configuration = cfg
        elif target_status == TournamentStatus.IN_PROGRESS:
            cfg["configuration_stage"] = "in_progress"
            t.format_configuration = cfg

        db.add(
            PlatformAuditLog(
                actor_email="system@scheduler.local",
                actor_name="System Lifecycle Processor",
                action=f"tournament.lifecycle_{target_status.value}",
                entity_type="tournament",
                entity_id=str(t.id),
                entity_name=t.name,
                outcome="success",
                reason=lc.outcome_reason_description or f"Automatic transition {old_status.value} -> {target_status.value}",
                details={
                    "previous_status": old_status.value,
                    "new_status": target_status.value,
                    "outcome_reason": lc.outcome_reason,
                    "result_status": lc.result_status,
                    "participant_count": t_counts.participant_count,
                    "completed_matches": t_completed,
                    "total_matches": t_total,
                },
            )
        )

        await db.flush()
        transitioned += 1

        vis_val = (
            t.visibility.value
            if isinstance(t.visibility, TournamentVisibility)
            else str(t.visibility or "public").lower()
        )
        event_payload = {
            "tournament_id": str(t.id),
            "id": str(t.id),
            "club_id": str(t.club_id),
            "name": t.name,
            "visibility": vis_val,
            "previous_status": old_status.value,
            "status": target_status.value,
            "competition_status": lc.competition_status,
            "competition_status_label": lc.competition_status_label,
            "registration_status": lc.registration_status,
            "registration_status_label": lc.registration_status_label,
            "result_status": lc.result_status,
            "result_status_label": lc.result_status_label,
            "outcome_reason": lc.outcome_reason,
            "outcome_reason_label": lc.outcome_reason_label,
            "outcome_reason_description": lc.outcome_reason_description,
            "can_view_results": lc.can_view_results,
            "is_registration_open": lc.is_registration_open,
            "is_postponed": lc.is_postponed,
            "participant_count": t_counts.participant_count,
            "teams_count": t_counts.teams_count,
            "confirmed_players_count": t_counts.confirmed_players_count,
        }
        if emit_events:
            from app.core.events import enqueue_outbox_event
            milestone_evt = _tournament_lifecycle_event_type(target_status)
            if milestone_evt != EventType.TOURNAMENT_UPDATED:
                pending_outbox_ids.append(
                    await enqueue_outbox_event(
                        db,
                        event_type=milestone_evt,
                        data=event_payload,
                        club_id=t.club_id,
                        aggregate_type="tournament",
                        aggregate_id=t.id,
                    )
                )
            pending_outbox_ids.append(
                await enqueue_outbox_event(
                    db,
                    event_type=EventType.TOURNAMENT_UPDATED,
                    data=event_payload,
                    club_id=t.club_id,
                    aggregate_type="tournament",
                    aggregate_id=t.id,
                )
            )

    if transitioned == 0:
        return 0

    await db.commit()

    if emit_events and pending_outbox_ids:
        try:
            from app.services.outbox_relay import dispatch_outbox_events_for_ids
            await dispatch_outbox_events_for_ids(db, pending_outbox_ids)
        except Exception as exc:
            logger.warning("Failed emitting tournament lifecycle outbox events: %s", exc)

    return transitioned


async def reconcile_due_leagues(
    db: AsyncSession,
    *,
    now: datetime | None = None,
    club_id: UUID | None = None,
    league_ids: list[UUID] | None = None,
    emit_events: bool = True,
    skip_locked: bool = False,
) -> int:
    """
    Detect and persist overdue League lifecycle transitions atomically.
    Preserves unfinished matches without silently discarding them.
    """
    current_now = normalize_utc(now) or datetime.now(timezone.utc)
    cutoff = current_now + timedelta(hours=26)

    stmt = (
        select(League)
        .where(
            League.status.in_([
                LeagueStatus.REGISTRATION_OPEN,
                LeagueStatus.REGISTRATION_CLOSED,
                LeagueStatus.IN_PROGRESS,
                LeagueStatus.PLAYOFFS,
                LeagueStatus.RESULTS_PENDING,
            ]),
            or_(
                League.end_date <= cutoff,
                League.start_date <= cutoff,
                League.registration_close_at <= cutoff,
                League.weeks.any(LeagueWeek.end_date <= cutoff),
            ),
        )
        .options(selectinload(League.club), selectinload(League.weeks))
    )
    if club_id is not None:
        stmt = stmt.where(League.club_id == club_id)
    if league_ids:
        stmt = stmt.where(League.id.in_(league_ids))
    if skip_locked and _is_postgresql(db):
        stmt = stmt.with_for_update(skip_locked=True)

    candidates = list((await db.execute(stmt)).scalars().all())
    if not candidates:
        return 0

    l_ids = [lg.id for lg in candidates]
    team_rows = await db.execute(
        select(Team.league_id, func.count(Team.id))
        .where(Team.league_id.in_(l_ids))
        .group_by(Team.league_id)
    )
    teams_by_lid = {lid: int(cnt) for lid, cnt in team_rows.all() if lid is not None}

    match_rows = await db.execute(
        select(Match.league_id, Match.stage, Match.status, func.count(Match.id))
        .where(Match.league_id.in_(l_ids), Match.status != MatchStatus.CANCELLED)
        .group_by(Match.league_id, Match.stage, Match.status)
    )
    match_stats: dict[UUID, dict[str, int]] = {}
    for lid, stage, m_status, cnt in match_rows.all():
        if lid is None:
            continue
        bucket = match_stats.setdefault(
            lid, {"total": 0, "completed": 0, "unfinished": 0, "reg": 0, "playoff": 0}
        )
        c = int(cnt)
        bucket["total"] += c
        if m_status == MatchStatus.COMPLETED:
            bucket["completed"] += c
        else:
            bucket["unfinished"] += c
        if stage == MatchStage.PLAYOFFS:
            bucket["playoff"] += c
        else:
            bucket["reg"] += c

    pending_outbox_ids: list[str] = []
    transitioned = 0

    for lg in candidates:
        stats = match_stats.get(
            lg.id, {"total": 0, "completed": 0, "unfinished": 0, "reg": 0, "playoff": 0}
        )
        playoffs_pending = bool(
            (lg.playoff_team_count or 0) > 0 and stats["reg"] > 0 and stats["playoff"] == 0
        )
        lc = compute_league_lifecycle(
            lg,
            teams_count=teams_by_lid.get(lg.id, 0),
            total_matches=stats["total"],
            completed_matches=stats["completed"],
            unfinished_matches=stats["unfinished"],
            playoffs_pending=playoffs_pending,
            club_timezone=lg.club.timezone if lg.club else "UTC",
            now=current_now,
        )
        target_status = LeagueStatus(lc.persisted_status)
        if target_status == lg.status:
            continue
        if lg.status in (LeagueStatus.CANCELLED, LeagueStatus.NOT_CONDUCTED, LeagueStatus.COMPLETED):
            continue
        if target_status == LeagueStatus.COMPLETED and lg.result_status != ResultStatus.FINALIZED.value:
            continue

        old_status = lg.status
        lg.status = target_status
        lg.outcome_reason = lc.outcome_reason
        lg.result_status = lc.result_status
        if target_status in (LeagueStatus.IN_PROGRESS, LeagueStatus.COMPLETED, LeagueStatus.NOT_CONDUCTED, LeagueStatus.RESULTS_PENDING):
            lg.is_postponed = False
        if target_status == LeagueStatus.NOT_CONDUCTED:
            lg.champion_team_id = None
            lg.winner_summary = None
            lg.runner_up_summary = None
            lg.finalized_at = None
        elif target_status == LeagueStatus.RESULTS_PENDING:
            lg.champion_team_id = None
            lg.winner_summary = None
            lg.runner_up_summary = None
        if target_status == LeagueStatus.IN_PROGRESS and lg.weeks:
            week1 = next((w for w in lg.weeks if w.week_number == 1), None)
            if week1 and week1.status == LeagueWeekStatus.PENDING:
                week1.status = LeagueWeekStatus.IN_PROGRESS
        elif target_status == LeagueStatus.COMPLETED and lg.weeks:
            for wk in lg.weeks:
                if wk.status != LeagueWeekStatus.COMPLETED:
                    wk.status = LeagueWeekStatus.COMPLETED

        db.add(
            PlatformAuditLog(
                actor_email="system@scheduler.local",
                actor_name="System Lifecycle Processor",
                action=f"league.lifecycle_{target_status.value}",
                entity_type="league",
                entity_id=str(lg.id),
                entity_name=lg.name,
                outcome="success",
                reason=lc.outcome_reason_description or f"Automatic transition {old_status.value} -> {target_status.value}",
                details={
                    "previous_status": old_status.value,
                    "new_status": target_status.value,
                    "outcome_reason": lc.outcome_reason,
                    "result_status": lc.result_status,
                    "teams_count": teams_by_lid.get(lg.id, 0),
                    "completed_matches": stats["completed"],
                    "total_matches": stats["total"],
                },
            )
        )

        await db.flush()
        transitioned += 1

        event_payload = serialize_for_event({
            "id": str(lg.id),
            "league_id": str(lg.id),
            "club_id": str(lg.club_id),
            "name": lg.name,
            "previous_status": old_status.value,
            "status": target_status.value,
            "competition_status": lc.competition_status,
            "competition_status_label": lc.competition_status_label,
            "registration_status": lc.registration_status,
            "registration_status_label": lc.registration_status_label,
            "result_status": lc.result_status,
            "result_status_label": lc.result_status_label,
            "outcome_reason": lc.outcome_reason,
            "outcome_reason_label": lc.outcome_reason_label,
            "outcome_reason_description": lc.outcome_reason_description,
            "can_view_results": lc.can_view_results,
            "is_registration_open": lc.is_registration_open,
            "is_postponed": lc.is_postponed,
            "is_finalized": lc.is_finalized,
            "teams_count": teams_by_lid.get(lg.id, 0),
        })
        if emit_events:
            from app.core.events import enqueue_outbox_event
            milestone_evt = _league_lifecycle_event_type(target_status)
            if milestone_evt != EventType.LEAGUE_UPDATED:
                pending_outbox_ids.append(
                    await enqueue_outbox_event(
                        db,
                        event_type=milestone_evt,
                        data=event_payload,
                        club_id=lg.club_id,
                        aggregate_type="league",
                        aggregate_id=lg.id,
                    )
                )
            pending_outbox_ids.append(
                await enqueue_outbox_event(
                    db,
                    event_type=EventType.LEAGUE_UPDATED,
                    data=event_payload,
                    club_id=lg.club_id,
                    aggregate_type="league",
                    aggregate_id=lg.id,
                )
            )

    if transitioned == 0:
        return 0

    await db.commit()

    if emit_events and pending_outbox_ids:
        try:
            from app.services.outbox_relay import dispatch_outbox_events_for_ids
            await dispatch_outbox_events_for_ids(db, pending_outbox_ids)
        except Exception as exc:
            logger.warning("Failed emitting league lifecycle outbox events: %s", exc)

    return transitioned


async def process_due_competition_lifecycle(
    db: AsyncSession | None = None,
    *,
    now: datetime | None = None,
    emit_events: bool = True,
    use_distributed_lock: bool = True,
) -> dict[str, int]:
    """
    Run one complete lifecycle sweep for Tournaments and Leagues.
    Safe across multiple workers (PostgreSQL advisory lock + SKIP LOCKED)
    and across in-process tasks (asyncio lock for SQLite tests).
    """
    if db is None:
        from app.core.database import AsyncSessionLocal

        async with AsyncSessionLocal() as managed_session:
            return await process_due_competition_lifecycle(
                managed_session,
                now=now,
                emit_events=emit_events,
                use_distributed_lock=use_distributed_lock,
            )

    if _is_postgresql(db) and use_distributed_lock:
        from sqlalchemy import text

        acquired = await db.scalar(
            text("SELECT pg_try_advisory_lock(:k)"),
            {"k": _PG_LIFECYCLE_ADVISORY_LOCK_KEY},
        )
        if not acquired:
            return {"tournaments_transitioned": 0, "leagues_transitioned": 0}
        try:
            t_count = await reconcile_due_tournaments(
                db, now=now, emit_events=emit_events, skip_locked=True
            )
            l_count = await reconcile_due_leagues(
                db, now=now, emit_events=emit_events, skip_locked=True
            )
            return {
                "tournaments_transitioned": t_count,
                "leagues_transitioned": l_count,
            }
        finally:
            try:
                await db.execute(
                    text("SELECT pg_advisory_unlock(:k)"),
                    {"k": _PG_LIFECYCLE_ADVISORY_LOCK_KEY},
                )
            except Exception:
                pass

    async with _SQLITE_LIFECYCLE_LOCK:
        t_count = await reconcile_due_tournaments(
            db, now=now, emit_events=emit_events, skip_locked=False
        )
        l_count = await reconcile_due_leagues(
            db, now=now, emit_events=emit_events, skip_locked=False
        )
        return {
            "tournaments_transitioned": t_count,
            "leagues_transitioned": l_count,
        }
