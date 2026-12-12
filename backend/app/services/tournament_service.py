"""
Aught2 Pickleball — Tournament Service

Business logic for tournaments and tournament registrations.
Enforces club tenant isolation, lifecycle state transitions,
configuration locking rules, and player eligibility.
"""
from __future__ import annotations

import asyncio
import logging
import weakref
from datetime import datetime, timezone
from decimal import Decimal
from uuid import UUID

_TOURNAMENT_LOCKS: weakref.WeakKeyDictionary[asyncio.AbstractEventLoop, dict[UUID, asyncio.Lock]] = (
    weakref.WeakKeyDictionary()
)


def _format_skill_num(val: float) -> str:
    """Format a skill rating cleanly (e.g. 3.0, 3.5, 3.25)."""
    return f"{val:.1f}" if round(val, 1) == val else f"{val:g}"


def _validate_individual_skill_rating(
    player_label: str,
    rating: float | None,
    *,
    skill_mode: str,
    min_val: float,
    max_val: float,
) -> None:
    """Validate one player's individual skill rating against tournament eligibility rules."""
    if rating is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Please complete the skill rating for {player_label} before registering.",
        )
    rating_str = _format_skill_num(rating)
    min_str = _format_skill_num(min_val)
    max_str = _format_skill_num(max_val)
    if skill_mode == "single":
        if rating < min_val:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"{player_label}'s rating ({rating_str}) is below the minimum required rating ({min_str}).",
            )
        if rating > max_val:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"{player_label}'s rating ({rating_str}) is outside the allowed rating ({min_str}).",
            )
    else:
        range_str = f"{min_str}\u2013{max_str}"
        if rating < min_val:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"{player_label}'s rating ({rating_str}) is below the minimum required rating ({min_str}) for the allowed range ({range_str}).",
            )
        if rating > max_val:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"{player_label}'s rating ({rating_str}) is outside the allowed range ({range_str}).",
            )


def _get_tournament_lock(tournament_id: UUID) -> asyncio.Lock:
    loop = asyncio.get_running_loop()
    loop_locks = _TOURNAMENT_LOCKS.setdefault(loop, {})
    lock = loop_locks.get(tournament_id)
    if lock is None:
        lock = asyncio.Lock()
        loop_locks[tournament_id] = lock
    return lock

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

logger = logging.getLogger(__name__)

from app.models.club_player_membership import PlayerMembershipStatus
from app.models.tournament import (
    Tournament,
    TournamentFormat,
    TournamentStatus,
    TournamentVisibility,
)
from app.models.tournament_registration import (
    RegistrationStatus,
    TournamentRegistration,
)
from app.repositories.club_membership_repository import ClubMembershipRepository
from app.repositories.club_player_membership_repository import (
    ClubPlayerMembershipRepository,
)
from app.repositories.club_repository import ClubRepository
from app.repositories.competition_repository import CompetitionRepository
from app.repositories.tournament_registration_repository import (
    TournamentRegistrationRepository,
)
from app.repositories.player_profile_repository import PlayerProfileRepository
from app.repositories.tournament_repository import TournamentRepository
from app.schemas.tournament import (
    VALID_COMPETITION_CATEGORIES,
    VALID_SCRAMBLE_DIVISIONS,
    ClosureEligibilityResponse,
    TournamentCreate,
    TournamentDiscoveryResponse,
    TournamentPostponeRequest,
    TournamentResponse,
    TournamentUpdate,
)
from app.services.competition_lifecycle import (
    compute_tournament_lifecycle,
    normalize_utc,
    reconcile_due_tournaments,
    resolve_boundary_instant,
    resolve_club_timezone,
)
from app.schemas.tournament_registration import (
    EligiblePartnerResponse,
    PlayerSelfRegistrationRequest,
    PlayerSelfRegistrationResponse,
    PlayerTournamentRegistrationStatusResponse,
    TournamentRegistrationResponse,
    UpdateRegistrationRequest,
)
from app.core.competition_outcomes import (
    OutcomeReason,
    ResultStatus,
    get_outcome_reason_description,
    get_outcome_reason_label,
)
from app.core.events import EventType, dispatch_event, serialize_for_event
from app.core.websocket_manager import ws_manager
from app.models.platform_audit_log import PlatformAuditLog
from app.repositories.user_repository import UserRepository
from app.services.competition_results import (
    resolve_authoritative_winners_for_display,
    validate_and_resolve_tournament_results,
)
from app.services.notification_service import NotificationService
from app.services.tournament_counting import (
    TournamentCounts,
    compute_tournament_counts,
    compute_tournaments_counts,
    resolve_tournament_registration_model,
)
from app.services.tournament_workflow import (
    TournamentWorkflowSnapshot,
    compute_tournament_workflow_meta,
    compute_tournaments_workflow_meta,
    get_format_minimum_participants,
)


def _build_tournament_response(
    t: Tournament,
    participant_count: int | None = None,
    is_registered: bool = False,
    my_registration_id: UUID | None = None,
    my_registration_status: str | None = None,
    teams_count: int | None = None,
    confirmed_players_count: int | None = None,
    workflow_meta: TournamentWorkflowSnapshot | None = None,
) -> TournamentResponse:
    is_doubles, team_size = resolve_tournament_registration_model(t)

    if participant_count is not None:
        count = participant_count
        conf_count = confirmed_players_count if confirmed_players_count is not None else participant_count
        t_count = teams_count if teams_count is not None else (count if is_doubles else None)
    else:
        try:
            from sqlalchemy.orm import attributes
            state = attributes.instance_state(t)
            if "registrations" in state.dict and state.dict["registrations"]:
                confirmed = [r for r in state.dict["registrations"] if r.status == RegistrationStatus.CONFIRMED]
                conf_count = len(confirmed)
                if is_doubles:
                    count = len(confirmed) // team_size
                    t_count = count
                else:
                    count = len(confirmed)
                    t_count = None
            else:
                count = 0
                conf_count = 0
                t_count = None
        except Exception:
            count = 0
            conf_count = 0
            t_count = None
    club = None
    try:
        from sqlalchemy.orm import attributes
        state = attributes.instance_state(t)
        if "club" in state.dict:
            club = state.dict["club"]
    except Exception:
        club = getattr(t, "__dict__", {}).get("club")
    club_name = club.name if club else None
    club_slug = club.slug if club else None
    custom_banner = getattr(t, "banner_image_url", None)
    resolved_banner = custom_banner.strip() if (custom_banner and custom_banner.strip()) else None
    from app.services.image_resolution_service import normalize_tournament_format
    fmt = normalize_tournament_format(getattr(t, "format", None))

    # Priority 2: Club Format Default -> Club General Default
    if not resolved_banner and club:
        if fmt == "round_robin" and club.default_tournament_round_robin_url:
            resolved_banner = club.default_tournament_round_robin_url.strip()
        elif fmt == "scramble" and club.default_tournament_scramble_url:
            resolved_banner = club.default_tournament_scramble_url.strip()
        elif fmt == "pool_play" and club.default_tournament_pool_play_url:
            resolved_banner = club.default_tournament_pool_play_url.strip()
        elif fmt == "bracket" and club.default_tournament_bracket_url:
            resolved_banner = club.default_tournament_bracket_url.strip()

        if not resolved_banner and club.default_tournament_banner_url:
            resolved_banner = club.default_tournament_banner_url.strip()

    # Priority 3: Platform Admin Global Default (Format-specific -> General Tournament Default)
    if not resolved_banner:
        from app.services.platform_banner_service import resolve_platform_default
        if fmt == "round_robin":
            resolved_banner = resolve_platform_default("default_tournament_round_robin")
        elif fmt == "scramble":
            resolved_banner = resolve_platform_default("default_tournament_scramble")
        elif fmt == "pool_play":
            resolved_banner = resolve_platform_default("default_tournament_pool_play")
        elif fmt == "bracket":
            resolved_banner = resolve_platform_default("default_tournament_bracket")

        if not resolved_banner:
            resolved_banner = resolve_platform_default("default_tournament_banner")

    total_matches_cnt = workflow_meta.matches_count if workflow_meta else 0
    completed_matches_cnt = workflow_meta.completed_matches_count if workflow_meta else 0
    min_req = get_format_minimum_participants(t)
    lc = compute_tournament_lifecycle(
        t,
        participant_count=count,
        total_matches=total_matches_cnt,
        completed_matches=completed_matches_cnt,
        minimum_required=min_req,
        club_timezone=club.timezone if club else None,
    )
    resolved_status = TournamentStatus(lc.persisted_status)
    status_lbl = resolved_status.display_label
    official_winner, official_runner_up = resolve_authoritative_winners_for_display(
        t,
        result_status=lc.result_status,
        completed_matches=completed_matches_cnt,
    )
    format_lbl = (
        t.format.display_label
        if hasattr(t.format, "display_label")
        else str(getattr(t.format, "value", t.format)).replace("_", " ").title()
    )
    visibility_lbl = (
        t.visibility.display_label
        if hasattr(t.visibility, "display_label")
        else str(getattr(t.visibility, "value", t.visibility)).replace("_", " ").title()
    )

    cfg_dict = t.format_configuration if isinstance(t.format_configuration, dict) else {}
    workflow_state = "completed" if resolved_status == TournamentStatus.COMPLETED else (
        workflow_meta.workflow_state if workflow_meta else None
    )
    workflow_state_label = "Completed" if resolved_status == TournamentStatus.COMPLETED else (
        workflow_meta.workflow_state_label if workflow_meta else None
    )
    configuration_saved = (
        workflow_meta.configuration_saved
        if workflow_meta
        else bool(cfg_dict.get("configuration_saved", False))
    )
    configuration_saved_at = (
        workflow_meta.configuration_saved_at
        if workflow_meta
        else (
            cfg_dict.get("configuration_saved_at")
            if isinstance(cfg_dict.get("configuration_saved_at"), str)
            else None
        )
    )
    structure_generated = (
        workflow_meta.structure_generated
        if workflow_meta
        else bool(
            cfg_dict.get("is_format_configured", False)
            and cfg_dict.get("configuration_stage") in ("ready_to_start", "schedule_generated", "in_progress")
        )
    )
    closure_eligibility_resp = (
        ClosureEligibilityResponse(**workflow_meta.closure_eligibility.to_dict())
        if workflow_meta
        else None
    )

    return TournamentResponse(
        id=t.id,
        club_id=t.club_id,
        club_name=club_name,
        club_slug=club_slug,
        created_by_user_id=t.created_by_user_id,
        name=t.name,
        description=t.description,
        banner_image_url=custom_banner,
        resolved_banner_url=resolved_banner,
        status=resolved_status,
        status_label=status_lbl,
        competition_status=lc.competition_status,
        competition_status_label=lc.competition_status_label,
        registration_status=lc.registration_status,
        registration_status_label=lc.registration_status_label,
        is_registration_open=lc.is_registration_open,
        is_postponed=lc.is_postponed,
        postponed_reason=getattr(t, "postponed_reason", None),
        can_register=lc.can_register,
        can_close_registration=lc.can_close_registration,
        can_reopen_registration=lc.can_reopen_registration,
        can_start=lc.can_start,
        can_view_results=lc.can_view_results,
        result_status=lc.result_status,
        result_status_label=lc.result_status_label,
        outcome_reason=lc.outcome_reason,
        outcome_reason_label=lc.outcome_reason_label,
        outcome_reason_description=lc.outcome_reason_description,
        official_winner=official_winner,
        official_runner_up=official_runner_up,
        recorded_matches_count=completed_matches_cnt,
        total_matches_count=total_matches_cnt,
        minimum_participants_required=lc.minimum_required,
        is_minimum_participation_met=lc.is_minimum_met,
        minimum_override=bool(getattr(t, "minimum_override", False)),
        minimum_override_reason=getattr(t, "minimum_override_reason", None),
        original_start_date=getattr(t, "original_start_date", None),
        original_end_date=getattr(t, "original_end_date", None),
        cancellation_reason=getattr(t, "cancellation_reason", None),
        club_timezone=lc.club_timezone,
        workflow_state=workflow_state,
        workflow_state_label=workflow_state_label,
        configuration_saved=configuration_saved,
        configuration_saved_at=configuration_saved_at,
        structure_generated=structure_generated,
        closure_eligibility=closure_eligibility_resp,
        format=t.format,
        format_label=format_lbl,
        visibility=t.visibility,
        visibility_label=visibility_lbl,
        start_date=t.start_date,
        end_date=t.end_date,
        registration_open_at=t.registration_open_at,
        registration_close_at=t.registration_close_at,
        location_name=t.location_name,
        min_participants=t.min_participants,
        max_participants=t.max_participants,
        scoring_rules=t.scoring_rules if isinstance(t.scoring_rules, dict) else {},
        tiebreaker_rules=t.tiebreaker_rules if isinstance(t.tiebreaker_rules, list) else [],
        format_configuration=t.format_configuration,
        participant_count=count,
        teams_count=t_count,
        confirmed_players_count=conf_count,
        created_at=t.created_at,
        updated_at=t.updated_at,
        is_registered=is_registered,
        my_registration_id=my_registration_id,
        my_registration_status=my_registration_status,
    )


build_tournament_response = _build_tournament_response


def _build_registration_response(
    r: TournamentRegistration,
    *,
    include_email: bool = True,
) -> TournamentRegistrationResponse:
    snap = getattr(r, "registration_snapshot", None) or {}
    user = r.player_membership.user if r.player_membership else None
    profile = user.player_profile if user else None
    snap_skill = snap.get("skill_rating")
    resolved_skill = (
        float(snap_skill)
        if snap_skill is not None
        else (float(profile.skill_rating) if profile and profile.skill_rating is not None else None)
    )
    return TournamentRegistrationResponse(
        id=r.id,
        tournament_id=r.tournament_id,
        player_membership_id=r.player_membership_id,
        user_id=r.player_membership.user_id if r.player_membership else user.id,  # type: ignore
        user_email=(snap.get("email") or (user.email if user else "")) if include_email else None,
        user_full_name=snap.get("full_name") or (user.full_name if user else None),
        display_name=snap.get("display_name") or (profile.display_name if profile and profile.display_name else None) or (user.full_name if user else None),
        membership_number=r.player_membership.membership_number if r.player_membership else None,
        status=r.status,
        status_label=r.status.display_label,
        seed=r.seed,
        skill_rating=resolved_skill,
        notes=r.notes,
        registered_at=r.registered_at,
        cancelled_at=r.cancelled_at,
        created_at=r.created_at,
        updated_at=r.updated_at,
    )


class TournamentService:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db
        self.tournament_repo = TournamentRepository(db)
        self.registration_repo = TournamentRegistrationRepository(db)
        self.club_repo = ClubRepository(db)
        self.club_membership_repo = ClubMembershipRepository(db)
        self.player_membership_repo = ClubPlayerMembershipRepository(db)
        self.competition_repo = CompetitionRepository(db)
        self.profile_repo = PlayerProfileRepository(db)
        self.user_repo = UserRepository(db)

    async def _broadcast_tournament_updated(
        self,
        tournament: Tournament,
        counts: TournamentCounts,
        *,
        club_id: UUID | None = None,
        extra_event_type: EventType | None = None,
        extra_payload: dict | None = None,
        user_id: UUID | None = None,
    ) -> None:
        """Emit authoritative tournament count and status updates over WS & event dispatcher."""
        target_club_id = club_id or tournament.club_id
        workflow_meta = await compute_tournament_workflow_meta(self.db, tournament, counts)
        lc = compute_tournament_lifecycle(
            tournament,
            participant_count=counts.participant_count,
            total_matches=workflow_meta.matches_count,
            completed_matches=workflow_meta.completed_matches_count,
            club_timezone=getattr(getattr(tournament, "club", None), "timezone", None),
        )
        vis_val = (
            tournament.visibility.value
            if isinstance(tournament.visibility, TournamentVisibility)
            else str(getattr(tournament, "visibility", "public") or "public").lower()
        )
        official_winner, official_runner_up = resolve_authoritative_winners_for_display(
            tournament,
            result_status=lc.result_status,
            completed_matches=workflow_meta.completed_matches_count,
        )
        updated_payload = {
            "tournament_id": str(tournament.id),
            "id": str(tournament.id),
            "club_id": str(target_club_id),
            "name": tournament.name,
            "visibility": vis_val,
            "status": lc.persisted_status,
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
            "official_winner": official_winner,
            "official_runner_up": official_runner_up,
            "is_registration_open": lc.is_registration_open,
            "is_postponed": lc.is_postponed,
            "workflow_state": workflow_meta.workflow_state,
            "workflow_state_label": workflow_meta.workflow_state_label,
            "configuration_saved": workflow_meta.configuration_saved,
            "configuration_saved_at": workflow_meta.configuration_saved_at,
            "structure_generated": workflow_meta.structure_generated,
            "participant_count": counts.participant_count,
            "teams_count": counts.teams_count,
            "confirmed_players_count": counts.confirmed_players_count,
            "minimum_participants_required": lc.minimum_required,
            "is_minimum_participation_met": lc.is_minimum_met,
        }
        if extra_event_type is not None and extra_payload is not None:
            await dispatch_event(
                event_type=extra_event_type,
                data=extra_payload,
                club_id=target_club_id,
                user_id=user_id,
            )

        await dispatch_event(
            event_type=EventType.TOURNAMENT_UPDATED,
            data=updated_payload,
            club_id=target_club_id,
            user_id=user_id,
        )

    async def _auto_close_single_with_status(
        self, tournament: Tournament
    ) -> tuple[Tournament, bool]:
        """Reconcile any overdue lifecycle transition for a single tournament safely."""
        try:
            await reconcile_due_tournaments(
                self.db,
                tournament_ids=[tournament.id],
                emit_events=True,
            )
        except Exception as exc:
            logger.warning("Lifecycle reconciliation failed for tournament %s: %s", tournament.id, exc)
            try:
                await self.db.rollback()
            except Exception:
                pass
            refreshed = await self.tournament_repo.get_by_id(tournament.id, tournament.club_id)
            return (refreshed or tournament), True
        refreshed = await self.tournament_repo.get_by_id(tournament.id, tournament.club_id)
        return (refreshed or tournament), False

    async def _auto_close_registration_if_deadline_passed(
        self, tournament: Tournament
    ) -> Tournament:
        """If tournament deadline/start/end has passed, reconcile lifecycle state."""
        updated, _ = await self._auto_close_single_with_status(tournament)
        return updated

    async def _auto_close_expired_registrations_batch(
        self, tournaments: list[Tournament]
    ) -> list[Tournament]:
        """Reconcile overdue lifecycle transitions for a batch of tournaments."""
        if not tournaments:
            return []
        t_ids = [t.id for t in tournaments]
        try:
            await reconcile_due_tournaments(self.db, tournament_ids=t_ids, emit_events=True)
        except Exception as exc:
            logger.warning("Batch tournament lifecycle reconciliation failed: %s", exc)
            try:
                await self.db.rollback()
            except Exception:
                pass
        rehydrated: list[Tournament] = []
        for t in tournaments:
            fresh = await self.tournament_repo.get_by_id(t.id, t.club_id)
            if fresh is not None:
                rehydrated.append(fresh)
        return rehydrated

    # ─── Club-Scoped Tournament Management ─────────────────────────────────────

    async def list_club_tournaments(
        self, club_id: UUID, status_filter: TournamentStatus | None = None
    ) -> list[TournamentResponse]:
        """List all tournaments for a club."""
        try:
            await reconcile_due_tournaments(self.db, club_id=club_id, emit_events=True)
        except Exception as exc:
            logger.warning("Club tournament reconciliation skipped for %s: %s", club_id, exc)
            try:
                await self.db.rollback()
            except Exception:
                pass
        tournaments = await self.tournament_repo.list_by_club(
            club_id=club_id, status=status_filter
        )
        counts_map = await compute_tournaments_counts(self.db, tournaments)
        workflow_map = await compute_tournaments_workflow_meta(self.db, tournaments, counts_map)
        return [
            _build_tournament_response(
                t,
                participant_count=counts_map[t.id].participant_count,
                teams_count=counts_map[t.id].teams_count,
                confirmed_players_count=counts_map[t.id].confirmed_players_count,
                workflow_meta=workflow_map[t.id],
            )
            for t in tournaments
        ]

    async def get_club_tournament(
        self, club_id: UUID, tournament_id: UUID
    ) -> TournamentResponse:
        """Get single tournament details enforcing club tenant isolation."""
        tournament = await self.tournament_repo.get_by_id(
            tournament_id=tournament_id, club_id=club_id
        )
        if not tournament:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Tournament not found in this club",
            )
        tournament = await self._auto_close_registration_if_deadline_passed(tournament)
        counts = await compute_tournament_counts(self.db, tournament)
        workflow_meta = await compute_tournament_workflow_meta(self.db, tournament, counts)
        return _build_tournament_response(
            tournament,
            participant_count=counts.participant_count,
            teams_count=counts.teams_count,
            confirmed_players_count=counts.confirmed_players_count,
            workflow_meta=workflow_meta,
        )

    async def get_tournament_by_id(
        self,
        tournament_id: UUID,
        current_user_id: UUID | None = None,
        allow_public_discovery: bool = False,
    ) -> TournamentResponse:
        """Get single tournament by ID with visibility checks."""
        tournament = await self.tournament_repo.get_by_id(tournament_id=tournament_id)
        if not tournament:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Tournament not found",
            )
        tournament = await self._auto_close_registration_if_deadline_passed(tournament)
        now = datetime.now(timezone.utc)
        club_active = bool(getattr(tournament, "club", None) and tournament.club.is_active)

        is_reg = False
        reg_id = None
        reg_status = None
        is_staff = False
        is_active_member = False
        if current_user_id:
            existing = await self.registration_repo.get_by_tournament_and_user(
                tournament_id=tournament.id, user_id=current_user_id
            )
            if existing and existing.status in (
                RegistrationStatus.CONFIRMED,
                RegistrationStatus.PENDING,
                RegistrationStatus.WAITLISTED,
                RegistrationStatus.CANCELLED,
            ):
                if existing.status in (
                    RegistrationStatus.CONFIRMED,
                    RegistrationStatus.PENDING,
                    RegistrationStatus.WAITLISTED,
                ):
                    is_reg = True
                    reg_id = existing.id
                    reg_status = existing.status.value if hasattr(existing.status, "value") else str(existing.status)
            if not is_reg:
                player_mem = await self.player_membership_repo.get_by_user_and_club(
                    user_id=current_user_id, club_id=tournament.club_id
                )
                if player_mem:
                    pm_team = await self.competition_repo.get_player_team_in_tournament(
                        tournament_id=tournament.id,
                        player_membership_id=player_mem.id,
                    )
                    if pm_team is not None:
                        is_reg = True
                        reg_status = "confirmed"

            player_mem = await self.player_membership_repo.get_by_user_and_club(
                user_id=current_user_id, club_id=tournament.club_id
            )
            pm_exp = (
                player_mem.expires_at.replace(tzinfo=timezone.utc)
                if (player_mem and player_mem.expires_at and player_mem.expires_at.tzinfo is None)
                else (player_mem.expires_at if player_mem else None)
            )
            has_valid_pm = (
                player_mem is not None
                and player_mem.status == PlayerMembershipStatus.ACTIVE
                and (pm_exp is None or pm_exp >= now)
            )
            staff_mem = await self.club_membership_repo.get_by_user_and_club(
                user_id=current_user_id, club_id=tournament.club_id
            )
            is_staff = (staff_mem is not None and staff_mem.is_active) or (
                tournament.created_by_user_id == current_user_id
            )
            is_active_member = (club_active and has_valid_pm) or is_staff or is_reg
            if not is_staff and (not club_active or tournament.status == TournamentStatus.DRAFT):
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Tournament not found",
                )
            if not is_active_member:
                can_public_view = (
                    allow_public_discovery
                    and tournament.visibility == TournamentVisibility.PUBLIC
                    and tournament.status in (
                        TournamentStatus.REGISTRATION_OPEN,
                        TournamentStatus.REGISTRATION_CLOSED,
                        TournamentStatus.IN_PROGRESS,
                        TournamentStatus.RESULTS_PENDING,
                    )
                    and club_active
                )
                if not can_public_view:
                    raise HTTPException(
                        status_code=status.HTTP_403_FORBIDDEN,
                        detail="Access restricted to active club members",
                    )
        else:
            if (
                not club_active
                or tournament.status == TournamentStatus.DRAFT
                or tournament.visibility == TournamentVisibility.PRIVATE
            ):
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Tournament not found",
                )

        # Authoritative format-aware counts directly from persisted DB records
        counts = await compute_tournament_counts(self.db, tournament)
        workflow_meta = await compute_tournament_workflow_meta(self.db, tournament, counts)

        return _build_tournament_response(
            tournament,
            participant_count=counts.participant_count,
            teams_count=counts.teams_count,
            confirmed_players_count=counts.confirmed_players_count,
            is_registered=is_reg,
            my_registration_id=reg_id,
            my_registration_status=reg_status,
            workflow_meta=workflow_meta,
        )

    async def create_tournament(
        self,
        club_id: UUID,
        created_by_user_id: UUID | None,
        payload: TournamentCreate,
    ) -> TournamentResponse:
        """Create a new tournament in the club."""
        club = await self.club_repo.get_by_id(club_id)
        if not club:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Club not found",
            )

        format_config = dict(payload.format_configuration or {})

        # Inherit club-level default tournament configuration if present
        club_tourn_cfg = (club.tournament_configuration or {}).get(payload.format.value, {})
        if club_tourn_cfg:
            for k, v in club_tourn_cfg.items():
                if k not in format_config and k not in ("match_scoring", "tiebreaker_rules"):
                    format_config[k] = v

        # Resolve scoring rules and tiebreakers with club configuration precedence
        # Use club-level default when scoring_rules/tiebreaker_rules were not explicitly overridden in payload
        fields_set = getattr(payload, "model_fields_set", set())
        if "scoring_rules" not in fields_set and club_tourn_cfg.get("match_scoring"):
            resolved_scoring_rules = dict(club_tourn_cfg["match_scoring"])
        elif payload.scoring_rules:
            resolved_scoring_rules = payload.scoring_rules.model_dump()
        else:
            resolved_scoring_rules = dict(club_tourn_cfg["match_scoring"]) if club_tourn_cfg.get("match_scoring") else None

        if "tiebreaker_rules" not in fields_set and club_tourn_cfg.get("tiebreaker_rules"):
            resolved_tiebreaker_rules = list(club_tourn_cfg["tiebreaker_rules"])
        elif payload.tiebreaker_rules:
            resolved_tiebreaker_rules = list(payload.tiebreaker_rules)
        else:
            resolved_tiebreaker_rules = (
                list(club_tourn_cfg["tiebreaker_rules"])
                if club_tourn_cfg.get("tiebreaker_rules")
                else None
            )

        # Resolve venue / location from club profile if not provided
        resolved_location = payload.location_name
        if not resolved_location or not str(resolved_location).strip():
            loc_parts = [str(p).strip() for p in [club.address_line1, club.city, club.state] if p and str(p).strip()]
            resolved_location = ", ".join(loc_parts) if loc_parts else club.name

        # Validate and resolve active courts from club courts management
        from app.models.court import Court, CourtStatus
        court_stmt = (
            select(Court)
            .where(Court.club_id == club_id, Court.status == CourtStatus.ACTIVE)
            .order_by(Court.display_order)
        )
        courts_res = await self.db.execute(court_stmt)
        active_courts = courts_res.scalars().all()
        active_court_ids = [str(c.id) for c in active_courts]

        req_assigned = format_config.get("assigned_courts")
        if req_assigned and isinstance(req_assigned, list) and len(req_assigned) > 0:
            for c_id in req_assigned:
                if str(c_id) not in active_court_ids:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail=f"Assigned court {c_id} is inactive or does not belong to this club.",
                    )
            format_config["assigned_courts"] = [str(c_id) for c_id in req_assigned]
            format_config["courts_count"] = len(req_assigned)
        elif active_courts:
            format_config.setdefault("assigned_courts", active_court_ids)
            format_config.setdefault("courts_count", len(active_courts))

        # Format-specific and category-specific rules enforcement
        category = format_config.get("category")
        if payload.format == TournamentFormat.SCRAMBLE:
            format_config["registration_type"] = "individual"
            format_config["team_size"] = 1
            if not category or category not in VALID_SCRAMBLE_DIVISIONS:
                category = "Open Scramble"
                format_config["category"] = category
            if category == "Men's Scramble":
                format_config["gender_eligibility"] = "Male"
            elif category == "Women's Scramble":
                format_config["gender_eligibility"] = "Female"
            elif category in ("Open Scramble", "Mixed Scramble"):
                format_config["gender_eligibility"] = "Any"
            raw_rounds = format_config.get("planned_rounds") or format_config.get("rounds")
            try:
                p_rounds = int(raw_rounds) if raw_rounds is not None else 5
            except (ValueError, TypeError):
                p_rounds = 5
            format_config["planned_rounds"] = max(1, min(20, p_rounds))
            format_config["rounds"] = format_config["planned_rounds"]
        elif category == "Singles":
            format_config.setdefault("registration_type", "individual")
            format_config.setdefault("team_size", 1)
            # Gender eligibility for singles must be Male or Female
            if not format_config.get("gender_eligibility") or format_config.get("gender_eligibility") == "Any":
                format_config["gender_eligibility"] = "Male"
        elif category == "Men's Doubles":
            format_config["registration_type"] = "team"
            format_config["team_size"] = 2
            format_config["gender_eligibility"] = "Male"
        elif category == "Women's Doubles":
            format_config["registration_type"] = "team"
            format_config["team_size"] = 2
            format_config["gender_eligibility"] = "Female"
        elif category == "Mixed Doubles":
            format_config["registration_type"] = "team"
            format_config["team_size"] = 2
            format_config["gender_eligibility"] = "Mixed"
        elif category:
            format_config.setdefault("registration_type", "team")
            format_config.setdefault("team_size", 2)

        tournament = await self.tournament_repo.create(
            club_id=club_id,
            created_by_user_id=created_by_user_id,
            name=payload.name,
            description=payload.description,
            format=payload.format,
            visibility=payload.visibility,
            start_date=payload.start_date,
            end_date=payload.end_date,
            registration_open_at=payload.registration_open_at,
            registration_close_at=payload.registration_close_at,
            location_name=resolved_location,
            min_participants=payload.min_participants,
            max_participants=payload.max_participants,
            scoring_rules=resolved_scoring_rules,
            tiebreaker_rules=resolved_tiebreaker_rules,
            format_configuration=format_config if format_config else None,
            banner_image_url=payload.banner_image_url,
        )
        await self.db.commit()
        counts = await compute_tournament_counts(self.db, tournament)
        resp = _build_tournament_response(
            tournament,
            participant_count=counts.participant_count,
            teams_count=counts.teams_count,
            confirmed_players_count=counts.confirmed_players_count,
        )
        try:
            await dispatch_event(
                event_type=EventType.TOURNAMENT_PUBLISHED,
                data={"tournament_id": str(tournament.id), "name": tournament.name, "status": tournament.status.value},
                club_id=club_id,
            )
        except Exception:
            pass
        return resp

    async def update_tournament(
        self,
        club_id: UUID,
        tournament_id: UUID,
        payload: TournamentUpdate,
    ) -> TournamentResponse:
        """Update tournament configuration respecting lifecycle locking rules."""
        tournament = await self.tournament_repo.get_by_id(
            tournament_id=tournament_id, club_id=club_id
        )
        if not tournament:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Tournament not found in this club",
            )

        lc_now = compute_tournament_lifecycle(
            tournament,
            club_timezone=getattr(getattr(tournament, "club", None), "timezone", None),
        )
        current_status = TournamentStatus(lc_now.persisted_status)

        # 1. State-based edit restrictions
        if current_status in (TournamentStatus.COMPLETED, TournamentStatus.CANCELLED):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Cannot update tournament in {current_status.value} state",
            )

        if current_status == TournamentStatus.IN_PROGRESS:
            if (
                payload.format is not None
                or payload.scoring_rules is not None
                or payload.tiebreaker_rules is not None
                or (
                    payload.max_participants is not None
                    and payload.max_participants != tournament.max_participants
                )
                or (
                    payload.min_participants is not None
                    and payload.min_participants != tournament.min_participants
                )
            ):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Cannot modify tournament format, scoring, tiebreakers, or capacity while competition is in progress",
                )

        if current_status == TournamentStatus.REGISTRATION_CLOSED:
            if (
                payload.format is not None
                or payload.scoring_rules is not None
                or payload.tiebreaker_rules is not None
                or (
                    payload.max_participants is not None
                    and payload.max_participants != tournament.max_participants
                )
                or (
                    payload.min_participants is not None
                    and payload.min_participants != tournament.min_participants
                )
            ):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Cannot modify tournament format, scoring, tiebreakers, or capacity after registration has closed",
                )

        if current_status == TournamentStatus.REGISTRATION_OPEN:
            if payload.format is not None and payload.format != tournament.format:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Cannot change tournament format while registration is open",
                )
            if (
                payload.max_participants is not None
                and payload.max_participants != tournament.max_participants
            ) or (
                payload.min_participants is not None
                and payload.min_participants != tournament.min_participants
            ):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Tournament capacity cannot be changed while registration is open",
                )

        # 2. Date consistency validation for partial updates
        new_reg_open = normalize_utc(payload.registration_open_at or tournament.registration_open_at)
        new_reg_close = normalize_utc(payload.registration_close_at or tournament.registration_close_at)
        new_start = normalize_utc(payload.start_date or tournament.start_date)
        new_end = normalize_utc(payload.end_date or tournament.end_date)

        if new_reg_open > new_reg_close:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="registration_open_at must be before or equal to registration_close_at",
            )
        if new_reg_close > new_start:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="registration_close_at must be before or equal to start_date",
            )
        if new_start > new_end:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="start_date must be before or equal to end_date",
            )

        update_data = payload.model_dump(exclude_unset=True)
        if "scoring_rules" in update_data and update_data["scoring_rules"] is not None:
            update_data["scoring_rules"] = payload.scoring_rules.model_dump()  # type: ignore

        if "format_configuration" in update_data and update_data["format_configuration"] is not None:
            fmt = update_data.get("format", tournament.format)
            fc = dict(update_data["format_configuration"])
            if fmt == TournamentFormat.SCRAMBLE:
                fc["registration_type"] = "individual"
                fc["team_size"] = 1
                cat = fc.get("category")
                if not cat or cat not in VALID_SCRAMBLE_DIVISIONS:
                    cat = "Open Scramble"
                    fc["category"] = cat
                if cat == "Men's Scramble":
                    fc["gender_eligibility"] = "Male"
                elif cat == "Women's Scramble":
                    fc["gender_eligibility"] = "Female"
                elif cat in ("Open Scramble", "Mixed Scramble"):
                    fc["gender_eligibility"] = "Any"
                raw_rounds = fc.get("planned_rounds") or fc.get("rounds")
                if raw_rounds is not None:
                    try:
                        p_rounds = int(raw_rounds)
                    except (ValueError, TypeError):
                        p_rounds = 5
                    fc["planned_rounds"] = max(1, min(20, p_rounds))
                    fc["rounds"] = fc["planned_rounds"]
            elif fc.get("category") == "Singles":
                fc["registration_type"] = "individual"
                fc["team_size"] = 1
            elif fc.get("category"):
                fc["registration_type"] = "team"
                fc["team_size"] = 2
            update_data["format_configuration"] = fc

        updated = await self.tournament_repo.update(tournament, **update_data)
        await self.db.commit()
        counts = await compute_tournament_counts(self.db, updated)
        resp = _build_tournament_response(
            updated,
            participant_count=counts.participant_count,
            teams_count=counts.teams_count,
            confirmed_players_count=counts.confirmed_players_count,
        )
        try:
            await self._broadcast_tournament_updated(updated, counts, club_id=club_id)
        except Exception:
            pass
        return resp

    # ─── Tournament Lifecycle State Transitions ────────────────────────────────

    async def open_registration(
        self, club_id: UUID, tournament_id: UUID, reset_schedule: bool = False
    ) -> TournamentResponse:
        """Transition tournament status from draft or registration_closed to registration_open.

        If reopening after matches were generated, requires reset_schedule=True to invalidate
        and clear the affected schedule, ensuring incomplete/stale registration data is not retained.
        """
        tournament = await self.tournament_repo.get_by_id(
            tournament_id=tournament_id, club_id=club_id
        )
        if not tournament:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Tournament not found in this club",
            )

        if tournament.status not in (TournamentStatus.DRAFT, TournamentStatus.REGISTRATION_CLOSED):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Cannot open registration: tournament is currently '{tournament.status.value}', must be 'draft' or 'registration_closed'",
            )

        now = datetime.now(timezone.utc)
        club_tz, _ = resolve_club_timezone(getattr(tournament, "club", None))
        reg_close_dt = resolve_boundary_instant(
            tournament.registration_close_at, club_tz, end_of_day_if_date_only=True
        )
        start_dt = resolve_boundary_instant(
            tournament.start_date, club_tz, end_of_day_if_date_only=False
        )
        end_dt = resolve_boundary_instant(
            tournament.end_date, club_tz, end_of_day_if_date_only=True
        )
        if end_dt is not None and end_dt <= now:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Cannot open registration: tournament end date has already passed. Postpone or update schedule first.",
            )
        if start_dt is not None and start_dt <= now:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Cannot open registration: tournament has already started.",
            )
        if reg_close_dt is not None and reg_close_dt <= now:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Cannot open registration: registration deadline has already passed. Update the deadline first.",
            )

        if tournament.status == TournamentStatus.REGISTRATION_CLOSED:
            pre_counts = await compute_tournament_counts(self.db, tournament)
            if (
                tournament.max_participants is not None
                and pre_counts.participant_count >= tournament.max_participants
            ):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Cannot reopen registration: tournament is already at full capacity.",
                )
            matches_count = await self.competition_repo.count_all_matches(tournament_id)
            if matches_count > 0:
                completed_count = await self.competition_repo.count_completed_matches(tournament_id)
                if completed_count > 0:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="Cannot reopen registration: match results have already been recorded.",
                    )
                if not reset_schedule:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail=(
                            "Matches have already been generated for this tournament. "
                            "Reopening registration will invalidate the generated schedule. "
                            "Pass reset_schedule=true to confirm schedule reset and reopen registration."
                        ),
                    )
                await self.competition_repo.delete_pending_matches(tournament_id)
            if tournament.format == TournamentFormat.POOL_PLAY:
                await self.competition_repo.delete_pool_teams_by_tournament(tournament_id)
                await self.competition_repo.delete_pools_by_tournament(tournament_id)
            config = dict(tournament.format_configuration or {})
            config["configuration_stage"] = "awaiting_format_configuration"
            config["is_format_configured"] = False
            config["configuration_saved"] = False
            config.pop("configuration_saved_at", None)
            if "pool_play_state" in config and isinstance(config["pool_play_state"], dict):
                pps = dict(config["pool_play_state"])
                pps.pop("teams", None)
                pps.pop("pools", None)
                pps.pop("matches", None)
                config["pool_play_state"] = pps
            await self.tournament_repo.update(tournament, format_configuration=config)

        updated = await self.tournament_repo.update(
            tournament,
            status=TournamentStatus.REGISTRATION_OPEN,
            registration_closed_manually=False,
        )
        await self.db.commit()
        counts = await compute_tournament_counts(self.db, updated)
        workflow_meta = await compute_tournament_workflow_meta(self.db, updated, counts)
        resp = _build_tournament_response(
            updated,
            participant_count=counts.participant_count,
            teams_count=counts.teams_count,
            confirmed_players_count=counts.confirmed_players_count,
            workflow_meta=workflow_meta,
        )
        try:
            await dispatch_event(
                event_type=EventType.TOURNAMENT_PUBLISHED,
                data={
                    "tournament_id": str(updated.id),
                    "id": str(updated.id),
                    "name": updated.name,
                    "visibility": updated.visibility.value,
                    "status": updated.status.value,
                    "competition_status": resp.competition_status,
                    "registration_status": resp.registration_status,
                    "is_registration_open": resp.is_registration_open,
                    "participant_count": counts.participant_count,
                    "teams_count": counts.teams_count,
                    "confirmed_players_count": counts.confirmed_players_count,
                },
                club_id=club_id,
            )
            await self._broadcast_tournament_updated(updated, counts, club_id=club_id)
        except Exception:
            pass
        return resp

    async def close_registration(
        self, club_id: UUID, tournament_id: UUID
    ) -> TournamentResponse:
        """Transition tournament status from registration_open to registration_closed."""
        tournament = await self.tournament_repo.get_by_id(
            tournament_id=tournament_id, club_id=club_id
        )
        if not tournament:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Tournament not found in this club",
            )

        if tournament.status != TournamentStatus.REGISTRATION_OPEN:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Cannot close registration: tournament is currently '{tournament.status.value}', must be 'registration_open'",
            )

        # Stage 2: Authoritative backend closure validation (minimum, even count, pending & pairs)
        pre_counts = await compute_tournament_counts(self.db, tournament)
        pre_meta = await compute_tournament_workflow_meta(self.db, tournament, pre_counts)
        if not pre_meta.closure_eligibility.can_close:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=pre_meta.closure_eligibility.blocking_reason
                or "Cannot close registration: registration requirements are not met.",
            )

        closed_config = dict(tournament.format_configuration or {})
        closed_config.setdefault("configuration_stage", "awaiting_format_configuration")
        closed_config.setdefault("configuration_saved", False)

        updated = await self.tournament_repo.update(
            tournament,
            status=TournamentStatus.REGISTRATION_CLOSED,
            registration_closed_manually=True,
            format_configuration=closed_config,
        )

        # For team-based / bracket tournaments, finalize teams and seed by skill rating
        if tournament.format in (
            TournamentFormat.BRACKET,
            TournamentFormat.ROUND_ROBIN,
            TournamentFormat.POOL_PLAY,
        ):
            from app.services.competition_service import CompetitionService
            comp_svc = CompetitionService(self.db)
            await comp_svc.finalize_registrations_and_seed(updated)
        elif tournament.format == TournamentFormat.SCRAMBLE:
            from app.services.competition_service import CompetitionService
            comp_svc = CompetitionService(self.db)
            await comp_svc.finalize_scramble_registrations_and_seed(updated)

        await self.db.commit()
        refreshed = await self.tournament_repo.get_by_id(
            tournament_id=updated.id, club_id=club_id
        )
        target_t = refreshed or updated
        counts = await compute_tournament_counts(self.db, target_t)
        workflow_meta = await compute_tournament_workflow_meta(self.db, target_t, counts)
        resp = _build_tournament_response(
            target_t,
            participant_count=counts.participant_count,
            teams_count=counts.teams_count,
            confirmed_players_count=counts.confirmed_players_count,
            workflow_meta=workflow_meta,
        )
        try:
            await self._broadcast_tournament_updated(
                target_t,
                counts,
                club_id=club_id,
                extra_event_type=EventType.TOURNAMENT_REGISTRATION_CLOSED,
                extra_payload={
                    "tournament_id": str(target_t.id),
                    "id": str(target_t.id),
                    "club_id": str(club_id),
                    "name": target_t.name,
                    "visibility": target_t.visibility.value,
                    "status": target_t.status.value,
                    "competition_status": resp.competition_status,
                    "registration_status": resp.registration_status,
                    "is_registration_open": resp.is_registration_open,
                },
            )
        except Exception:
            pass
        return resp

    async def cancel_tournament(
        self,
        club_id: UUID,
        tournament_id: UUID,
        *,
        actor: User | None = None,
        reason: str | None = None,
    ) -> TournamentResponse:
        """Cancel a tournament cleanly with audit trail and preserved registration history."""
        tournament = await self.tournament_repo.get_by_id(
            tournament_id=tournament_id, club_id=club_id
        )
        if not tournament:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Tournament not found in this club",
            )

        if tournament.status == TournamentStatus.COMPLETED:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Cannot cancel a completed tournament",
            )
        if tournament.status == TournamentStatus.NOT_CONDUCTED:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Cannot cancel a tournament already marked Not Conducted",
            )

        if tournament.status == TournamentStatus.CANCELLED:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Tournament is already cancelled",
            )

        now = datetime.now(timezone.utc)
        clean_reason = reason.strip() if reason and reason.strip() else None
        cfg = dict(tournament.format_configuration or {})
        cfg.pop("winner", None)
        cfg.pop("podium", None)
        cfg.pop("final_results", None)
        cfg.pop("completed_at", None)
        cfg["configuration_stage"] = "cancelled"

        updated = await self.tournament_repo.update(
            tournament,
            status=TournamentStatus.CANCELLED,
            is_postponed=False,
            outcome_reason=OutcomeReason.ORGANIZER_CANCELLED.value,
            outcome_reason_message=clean_reason,
            result_status=ResultStatus.NOT_AVAILABLE.value,
            winner_summary=None,
            runner_up_summary=None,
            finalized_at=None,
            cancelled_by_user_id=actor.id if actor else None,
            cancelled_at=now,
            cancellation_reason=clean_reason,
            format_configuration=cfg,
        )
        self.db.add(
            PlatformAuditLog(
                actor_id=actor.id if actor else None,
                actor_email=actor.email if actor else None,
                actor_name=actor.full_name if actor else "Club Organizer",
                action="tournament.cancelled",
                entity_type="tournament",
                entity_id=str(updated.id),
                entity_name=updated.name,
                outcome="success",
                reason=clean_reason or "Organizer cancelled tournament",
                details={
                    "previous_status": tournament.status.value,
                    "new_status": TournamentStatus.CANCELLED.value,
                    "outcome_reason": OutcomeReason.ORGANIZER_CANCELLED.value,
                },
            )
        )
        counts = await compute_tournament_counts(self.db, updated)
        workflow_meta = await compute_tournament_workflow_meta(self.db, updated, counts)
        resp = _build_tournament_response(
            updated,
            participant_count=counts.participant_count,
            teams_count=counts.teams_count,
            confirmed_players_count=counts.confirmed_players_count,
            workflow_meta=workflow_meta,
        )
        from app.core.events import enqueue_outbox_event
        from app.services.outbox_relay import dispatch_outbox_events_for_ids

        outbox_ids: list[str] = [
            await enqueue_outbox_event(
                self.db,
                event_type=EventType.TOURNAMENT_CANCELLED,
                data={
                    "tournament_id": str(updated.id),
                    "id": str(updated.id),
                    "name": updated.name,
                    "status": updated.status.value,
                    "competition_status": resp.competition_status,
                    "result_status": resp.result_status,
                    "outcome_reason": resp.outcome_reason,
                    "outcome_reason_description": resp.outcome_reason_description,
                    "participant_count": counts.participant_count,
                    "teams_count": counts.teams_count,
                    "confirmed_players_count": counts.confirmed_players_count,
                },
                club_id=club_id,
                aggregate_type="tournament",
                aggregate_id=updated.id,
            )
        ]
        try:
            registrations = await self.registration_repo.list_by_tournament(tournament_id)
            notif_service = NotificationService(self.db)
            for reg in registrations:
                if reg.status in (RegistrationStatus.CONFIRMED, RegistrationStatus.WAITLISTED):
                    user = reg.player_membership.user if reg.player_membership else None
                    if user:
                        await notif_service.create_notification(
                            user_id=user.id,
                            club_id=club_id,
                            category="tournament",
                            title="Tournament Cancelled",
                            message=f"Tournament '{tournament.name}' has been cancelled by the club.",
                            data={"tournament_id": str(tournament.id)},
                            outbox_ids=outbox_ids,
                        )
        except Exception:
            pass
        await self.db.commit()
        try:
            await dispatch_outbox_events_for_ids(self.db, outbox_ids)
        except Exception:
            pass
        return resp

    async def override_minimum_participation(
        self,
        club_id: UUID,
        tournament_id: UUID,
        *,
        actor: User,
        reason: str,
    ) -> TournamentResponse:
        """Explicitly override minimum participation requirement with mandatory audit log."""
        tournament = await self.tournament_repo.get_by_id(
            tournament_id=tournament_id, club_id=club_id
        )
        if not tournament:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Tournament not found in this club",
            )
        if tournament.status in (
            TournamentStatus.COMPLETED,
            TournamentStatus.CANCELLED,
            TournamentStatus.NOT_CONDUCTED,
        ):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Cannot override minimum participation in '{tournament.status.value}' status.",
            )
        clean_reason = reason.strip()
        if len(clean_reason) < 5:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Override reason must be at least 5 characters.",
            )
        now = datetime.now(timezone.utc)
        counts = await compute_tournament_counts(self.db, tournament)
        min_req = get_format_minimum_participants(tournament)
        updated = await self.tournament_repo.update(
            tournament,
            minimum_override=True,
            minimum_override_reason=clean_reason,
            minimum_override_by_user_id=actor.id,
            minimum_override_at=now,
        )
        self.db.add(
            PlatformAuditLog(
                actor_id=actor.id,
                actor_email=actor.email,
                actor_name=actor.full_name,
                action="tournament.minimum_override",
                entity_type="tournament",
                entity_id=str(updated.id),
                entity_name=updated.name,
                outcome="success",
                reason=clean_reason,
                details={
                    "confirmed_count": counts.participant_count,
                    "minimum_required": min_req,
                },
            )
        )
        await self.db.commit()
        workflow_meta = await compute_tournament_workflow_meta(self.db, updated, counts)
        resp = _build_tournament_response(
            updated,
            participant_count=counts.participant_count,
            teams_count=counts.teams_count,
            confirmed_players_count=counts.confirmed_players_count,
            workflow_meta=workflow_meta,
        )
        try:
            await self._broadcast_tournament_updated(updated, counts, club_id=club_id)
        except Exception:
            pass
        return resp

    async def finalize_results(
        self,
        club_id: UUID,
        tournament_id: UUID,
        *,
        actor: User | None = None,
    ) -> TournamentResponse:
        """Explicitly validate format completion & scores and finalize official tournament results."""
        tournament = await self.tournament_repo.get_by_id(
            tournament_id=tournament_id, club_id=club_id
        )
        if not tournament:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Tournament not found in this club",
            )
        validation = await validate_and_resolve_tournament_results(self.db, tournament)
        if not validation.is_valid or not validation.official_winner:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=validation.validation_error or "Tournament results cannot be finalized yet.",
            )

        now = datetime.now(timezone.utc)
        cfg = dict(tournament.format_configuration or {})
        cfg["winner"] = validation.official_winner
        cfg["podium"] = validation.podium[:3]
        cfg["final_results"] = {
            "winner": validation.official_winner,
            "runner_up": validation.official_runner_up,
            "podium": validation.podium[:3],
            "completed_at": now.isoformat(),
        }
        cfg["completed_at"] = now.isoformat()
        cfg["configuration_stage"] = "completed"

        updated = await self.tournament_repo.update(
            tournament,
            status=TournamentStatus.COMPLETED,
            is_postponed=False,
            outcome_reason=OutcomeReason.ALL_MATCHES_FINALIZED.value,
            outcome_reason_message=None,
            result_status=ResultStatus.FINALIZED.value,
            winner_summary=validation.official_winner,
            runner_up_summary=validation.official_runner_up,
            finalized_at=now,
            finalized_by_user_id=actor.id if actor else None,
            format_configuration=cfg,
        )
        self.db.add(
            PlatformAuditLog(
                actor_id=actor.id if actor else None,
                actor_email=actor.email if actor else None,
                actor_name=actor.full_name if actor else "Club Organizer",
                action="tournament.results_finalized",
                entity_type="tournament",
                entity_id=str(updated.id),
                entity_name=updated.name,
                outcome="success",
                reason="Official tournament results validated and finalized",
                details={
                    "winner": validation.official_winner,
                    "runner_up": validation.official_runner_up,
                },
            )
        )
        await self.db.commit()
        counts = await compute_tournament_counts(self.db, updated)
        workflow_meta = await compute_tournament_workflow_meta(self.db, updated, counts)
        resp = _build_tournament_response(
            updated,
            participant_count=counts.participant_count,
            teams_count=counts.teams_count,
            confirmed_players_count=counts.confirmed_players_count,
            workflow_meta=workflow_meta,
        )
        try:
            await self._broadcast_tournament_updated(
                updated,
                counts,
                club_id=club_id,
                extra_event_type=EventType.TOURNAMENT_COMPLETED,
                extra_payload={
                    "tournament_id": str(updated.id),
                    "id": str(updated.id),
                    "club_id": str(club_id),
                    "status": TournamentStatus.COMPLETED.value,
                    "competition_status": "completed",
                    "result_status": ResultStatus.FINALIZED.value,
                    "outcome_reason": OutcomeReason.ALL_MATCHES_FINALIZED.value,
                    "official_winner": validation.official_winner,
                    "official_runner_up": validation.official_runner_up,
                },
            )
        except Exception:
            pass
        return resp

    async def start_tournament(
        self, club_id: UUID, tournament_id: UUID
    ) -> TournamentResponse:
        """Transition tournament from registration_closed to in_progress.

        Must be explicitly called by a club admin after registration is closed
        and the draw / schedule is ready. Validates minimum confirmed participants.
        """
        tournament = await self.tournament_repo.get_by_id(
            tournament_id=tournament_id, club_id=club_id
        )
        if not tournament:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Tournament not found in this club",
            )

        if tournament.status != TournamentStatus.REGISTRATION_CLOSED:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=(
                    f"Cannot start tournament: status is '{tournament.status.value}', "
                    "must be 'registration_closed'."
                ),
            )

        # Validate minimum confirmed participants (format-aware: teams for doubles, players for singles/scramble)
        pre_counts = await compute_tournament_counts(self.db, tournament)
        confirmed_count = pre_counts.participant_count
        min_req = get_format_minimum_participants(tournament)
        if confirmed_count < 2 or (confirmed_count < min_req and not bool(getattr(tournament, "minimum_override", False))):
            req_val = max(2, min_req) if not bool(getattr(tournament, "minimum_override", False)) else 2
            unit_lbl = "confirmed team(s)" if pre_counts.is_doubles else "confirmed participant(s)"
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=(
                    f"Cannot start tournament: only {confirmed_count} {unit_lbl}, "
                    f"minimum required is {req_val}."
                ),
            )

        # Validate that configuration and generated structure prerequisites are met across ALL 4 formats
        config = dict(tournament.format_configuration or {})
        if not bool(config.get("configuration_saved") or config.get("is_format_configured")):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Cannot start tournament: format must be configured and generated first.",
            )

        if tournament.format == TournamentFormat.ROUND_ROBIN:
            matches_count = await self.competition_repo.count_all_matches(tournament_id)
            if matches_count == 0:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Cannot start Round Robin tournament: match schedule must be configured and generated first.",
                )
        elif tournament.format == TournamentFormat.BRACKET:
            matches_count = await self.competition_repo.count_all_matches(tournament_id)
            if matches_count == 0:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Cannot start Bracket tournament: bracket and matches must be configured and generated first.",
                )
        elif tournament.format == TournamentFormat.SCRAMBLE:
            matches_count = await self.competition_repo.count_all_matches(tournament_id)
            if matches_count == 0:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Cannot start Scramble tournament: rotation schedule must be configured and generated first.",
                )
            if config.get("round_status") in (None, "setup", "matchups_created"):
                config["round_status"] = "in_progress"
                current_round = config.get("current_round", 1)
                rounds_store = dict(config.get("rounds_data") or {})
                if str(current_round) in rounds_store and isinstance(rounds_store[str(current_round)], dict):
                    rounds_store[str(current_round)] = {
                        **rounds_store[str(current_round)],
                        "status": "in_progress",
                    }
                    config["rounds_data"] = rounds_store
        elif tournament.format == TournamentFormat.POOL_PLAY:
            pools = await self.competition_repo.list_pools_by_tournament(tournament_id)
            matches_count = await self.competition_repo.count_all_matches(tournament_id)
            pps = (tournament.format_configuration or {}).get("pool_play_state") or {}
            pps_matches_count = (
                len(pps.get("matches", []))
                if isinstance(pps.get("matches"), list)
                else 0
            )
            if not pools or (matches_count == 0 and pps_matches_count == 0):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Cannot start Pool Play tournament: pools and match schedule must be configured and generated first.",
                )

        config["configuration_stage"] = "in_progress"
        updated = await self.tournament_repo.update(
            tournament,
            status=TournamentStatus.IN_PROGRESS,
            is_postponed=False,
            format_configuration=config,
        )
        await self.db.commit()
        counts = await compute_tournament_counts(self.db, updated)
        workflow_meta = await compute_tournament_workflow_meta(self.db, updated, counts)
        resp = _build_tournament_response(
            updated,
            participant_count=counts.participant_count,
            teams_count=counts.teams_count,
            confirmed_players_count=counts.confirmed_players_count,
            workflow_meta=workflow_meta,
        )
        try:
            await self._broadcast_tournament_updated(
                updated,
                counts,
                club_id=club_id,
                extra_event_type=EventType.TOURNAMENT_STARTED,
                extra_payload={
                    "tournament_id": str(updated.id),
                    "id": str(updated.id),
                    "club_id": str(club_id),
                    "name": updated.name,
                    "visibility": updated.visibility.value,
                    "status": updated.status.value,
                    "competition_status": resp.competition_status,
                    "registration_status": resp.registration_status,
                    "is_registration_open": False,
                },
            )
        except Exception:
            pass
        return resp

    async def postpone_tournament(
        self,
        club_id: UUID,
        tournament_id: UUID,
        payload: TournamentPostponeRequest,
    ) -> TournamentResponse:
        """
        Postpone a tournament to revised dates without cancelling it or letting old dates
        trigger premature In Progress / Completed transitions.
        """
        tournament = await self.tournament_repo.get_by_id(
            tournament_id=tournament_id, club_id=club_id
        )
        if not tournament:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Tournament not found in this club",
            )
        if tournament.status in (
            TournamentStatus.COMPLETED,
            TournamentStatus.CANCELLED,
            TournamentStatus.NOT_CONDUCTED,
        ):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Cannot postpone tournament in '{tournament.status.value}' state",
            )

        now = datetime.now(timezone.utc)
        new_start = normalize_utc(payload.start_date)
        new_end = normalize_utc(payload.end_date)
        new_reg_open = normalize_utc(payload.registration_open_at) or normalize_utc(
            tournament.registration_open_at
        )
        new_reg_close = normalize_utc(payload.registration_close_at) or normalize_utc(
            tournament.registration_close_at
        )
        assert new_start is not None and new_end is not None

        if new_start > new_end:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Revised start_date must be before or equal to end_date",
            )
        club_tz, _ = resolve_club_timezone(getattr(tournament, "club", None))
        resolved_end = resolve_boundary_instant(new_end, club_tz, end_of_day_if_date_only=True)
        resolved_start = resolve_boundary_instant(new_start, club_tz, end_of_day_if_date_only=False)
        if resolved_end and resolved_end <= now:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Revised tournament end_date must be in the future",
            )
        if resolved_start and resolved_start <= now:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Revised tournament start_date must be in the future when postponing",
            )
        if new_reg_open and new_reg_close and new_reg_open > new_reg_close:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="registration_open_at must be before or equal to registration_close_at",
            )
        if new_reg_close and new_reg_close > new_start:
            new_reg_close = new_start

        counts = await compute_tournament_counts(self.db, tournament)
        next_status = tournament.status
        next_manual_close = tournament.registration_closed_manually
        if payload.reopen_registration:
            completed_matches = await self.competition_repo.count_completed_matches(tournament_id)
            if completed_matches > 0:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Cannot reopen registration when matches have already been completed",
                )
            resolved_reg_close = resolve_boundary_instant(
                new_reg_close, club_tz, end_of_day_if_date_only=True
            )
            if resolved_reg_close and resolved_reg_close <= now:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Cannot reopen registration: revised registration_close_at must be in the future",
                )
            if (
                tournament.max_participants is not None
                and counts.participant_count >= tournament.max_participants
            ):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Cannot reopen registration: tournament is already at full capacity",
                )
            next_status = TournamentStatus.REGISTRATION_OPEN
            next_manual_close = False
        elif tournament.status == TournamentStatus.IN_PROGRESS:
            next_status = TournamentStatus.REGISTRATION_CLOSED

        orig_start = tournament.original_start_date or tournament.start_date
        orig_end = tournament.original_end_date or tournament.end_date
        clean_postpone_reason = payload.reason.strip() if payload.reason and payload.reason.strip() else None
        updated = await self.tournament_repo.update(
            tournament,
            status=next_status,
            start_date=new_start,
            end_date=new_end,
            original_start_date=orig_start,
            original_end_date=orig_end,
            registration_open_at=new_reg_open,
            registration_close_at=new_reg_close,
            is_postponed=True,
            postponed_reason=clean_postpone_reason,
            postponed_at=now,
            outcome_reason=OutcomeReason.ORGANIZER_POSTPONED.value,
            outcome_reason_message=clean_postpone_reason,
            registration_closed_manually=next_manual_close,
        )
        self.db.add(
            PlatformAuditLog(
                actor_email="club@organizer.local",
                actor_name="Club Organizer",
                action="tournament.postponed",
                entity_type="tournament",
                entity_id=str(updated.id),
                entity_name=updated.name,
                outcome="success",
                reason=clean_postpone_reason or "Organizer postponed tournament",
                details={
                    "original_start_date": orig_start.isoformat() if orig_start else None,
                    "original_end_date": orig_end.isoformat() if orig_end else None,
                    "revised_start_date": new_start.isoformat(),
                    "revised_end_date": new_end.isoformat(),
                    "outcome_reason": OutcomeReason.ORGANIZER_POSTPONED.value,
                },
            )
        )
        await self.db.commit()
        workflow_meta = await compute_tournament_workflow_meta(self.db, updated, counts)
        resp = _build_tournament_response(
            updated,
            participant_count=counts.participant_count,
            teams_count=counts.teams_count,
            confirmed_players_count=counts.confirmed_players_count,
            workflow_meta=workflow_meta,
        )
        try:
            await self._broadcast_tournament_updated(
                updated,
                counts,
                club_id=club_id,
                extra_event_type=EventType.TOURNAMENT_POSTPONED,
                extra_payload={
                    "tournament_id": str(updated.id),
                    "id": str(updated.id),
                    "club_id": str(club_id),
                    "name": updated.name,
                    "visibility": updated.visibility.value,
                    "status": updated.status.value,
                    "competition_status": resp.competition_status,
                    "registration_status": resp.registration_status,
                    "is_postponed": True,
                    "postponed_reason": updated.postponed_reason,
                },
            )
        except Exception:
            pass
        return resp

    # ─── Participant Administration (Staff) ────────────────────────────────────

    async def list_tournament_registrations(
        self, club_id: UUID, tournament_id: UUID
    ) -> list[TournamentRegistrationResponse]:
        """List all participant registrations for a tournament."""
        tournament = await self.tournament_repo.get_by_id(
            tournament_id=tournament_id, club_id=club_id
        )
        if not tournament:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Tournament not found in this club",
            )

        registrations = await self.registration_repo.list_by_tournament(tournament_id)
        return [_build_registration_response(r) for r in registrations]

    async def list_tournament_registrations_public(
        self,
        tournament_id: UUID,
        current_user_id: UUID | None = None,
    ) -> list[TournamentRegistrationResponse]:
        """List confirmed participant registrations for a visible tournament."""
        tournament = await self.tournament_repo.get_by_id(tournament_id=tournament_id)
        if not tournament:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Tournament not found",
            )
        club_active = bool(getattr(tournament, "club", None) and tournament.club.is_active)
        is_staff = False
        has_valid_pm = False
        if current_user_id:
            staff_mem = await self.club_membership_repo.get_by_user_and_club(
                user_id=current_user_id, club_id=tournament.club_id
            )
            is_staff = bool(staff_mem and staff_mem.is_active) or (tournament.created_by_user_id == current_user_id)
            pm = await self.player_membership_repo.get_by_user_and_club(
                user_id=current_user_id, club_id=tournament.club_id
            )
            now = datetime.now(timezone.utc)
            pm_exp = (
                pm.expires_at.replace(tzinfo=timezone.utc)
                if (pm and pm.expires_at and pm.expires_at.tzinfo is None)
                else (pm.expires_at if pm else None)
            )
            has_valid_pm = bool(
                pm and pm.status == PlayerMembershipStatus.ACTIVE and (pm_exp is None or pm_exp >= now)
            )
        if not is_staff and (not club_active or tournament.status == TournamentStatus.DRAFT):
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Tournament not found",
            )
        if tournament.visibility == TournamentVisibility.PRIVATE and not is_staff and not has_valid_pm:
            reg = (
                await self.registration_repo.get_by_tournament_and_user(tournament_id, current_user_id)
                if current_user_id
                else None
            )
            if not reg or reg.status != RegistrationStatus.CONFIRMED:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Access restricted for private tournaments",
                )
        registrations = await self.registration_repo.list_by_tournament(tournament_id)
        return [
            _build_registration_response(r, include_email=is_staff)
            for r in registrations
            if r.status == RegistrationStatus.CONFIRMED
        ]

    async def update_tournament_registration(
        self,
        club_id: UUID,
        tournament_id: UUID,
        registration_id: UUID,
        payload: UpdateRegistrationRequest,
    ) -> TournamentRegistrationResponse:
        """Update a participant's registration status, seed, or notes."""
        tournament = await self.tournament_repo.get_by_id_for_update(
            tournament_id=tournament_id
        )
        if not tournament or tournament.club_id != club_id:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Tournament not found in this club",
            )

        registration = await self.registration_repo.get_by_id(registration_id)
        if not registration or registration.tournament_id != tournament_id:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Registration not found in this tournament",
            )

        update_data = payload.model_dump(exclude_unset=True)
        prev_status = registration.status
        next_status = payload.status if payload.status is not None else prev_status

        if (
            next_status == RegistrationStatus.CONFIRMED
            and prev_status != RegistrationStatus.CONFIRMED
            and tournament.max_participants is not None
        ):
            pre_counts = await compute_tournament_counts(self.db, tournament)
            max_p = tournament.max_participants
            if pre_counts.is_doubles:
                if (
                    pre_counts.participant_count >= max_p
                    or (pre_counts.confirmed_players_count + 1) > (max_p * pre_counts.team_size)
                ):
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="Cannot confirm registration: tournament is already at full capacity",
                    )
            elif pre_counts.participant_count + 1 > max_p:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Cannot confirm registration: tournament is already at full capacity",
                )

        if payload.status == RegistrationStatus.CANCELLED and prev_status != RegistrationStatus.CANCELLED:
            update_data["cancelled_at"] = datetime.now(timezone.utc)
            matches_count = await self.competition_repo.count_all_matches(tournament.id)
            if matches_count == 0:
                await self.competition_repo.remove_player_from_teams(
                    tournament.id, registration.player_membership_id
                )
        elif payload.status in (RegistrationStatus.CONFIRMED, RegistrationStatus.PENDING, RegistrationStatus.WAITLISTED):
            update_data["cancelled_at"] = None

        updated = await self.registration_repo.update(registration, **update_data)
        await self.db.commit()
        counts = await compute_tournament_counts(self.db, tournament)
        try:
            await self._broadcast_tournament_updated(tournament, counts, club_id=club_id)
        except Exception:
            pass
        return _build_registration_response(updated)

    # ─── Player Discovery & Self-Registration ─────────────────────────────────

    async def list_public_tournaments(
        self,
        user_id: UUID | None = None,
        club_id: UUID | None = None,
        search: str | None = None,
        format: TournamentFormat | None = None,
        status: TournamentStatus | None = None,
        scope: str | None = None,
        start_date_from: datetime | None = None,
        start_date_to: datetime | None = None,
        limit: int | None = None,
        offset: int | None = None,
    ) -> list[TournamentDiscoveryResponse]:
        """List all discoverable public tournaments with caller's registration status.
        For authenticated players, only tournaments from clubs where the player holds an active membership are returned.
        When scope='discover', hides completed/not_conducted/cancelled tournaments.
        When scope='my', returns all tournaments the caller registered in (including completed/not_conducted/cancelled history).
        """
        scope_norm = scope.strip().lower() if scope else None
        user_membership_ids: set[UUID] = set()
        user_active_club_ids: set[UUID] = set()
        if user_id:
            user_memberships = await self.player_membership_repo.get_user_player_memberships(user_id)
            for m in user_memberships:
                if m.status == PlayerMembershipStatus.ACTIVE:
                    user_active_club_ids.add(m.club_id)
                    user_membership_ids.add(m.id)
            staff_memberships = await self.club_membership_repo.get_user_memberships(user_id)
            for sm in staff_memberships:
                if sm.is_active:
                    user_active_club_ids.add(sm.club_id)

            if not user_active_club_ids:
                return []
            if club_id and club_id not in user_active_club_ids:
                return []

        try:
            await reconcile_due_tournaments(self.db, club_id=club_id, emit_events=True)
        except Exception as exc:
            logger.warning("Public tournament reconciliation skipped: %s", exc)
            try:
                await self.db.rollback()
            except Exception:
                pass

        include_cancelled = (
            scope_norm == "my"
            or (scope_norm is None and user_id is not None)
            or status in (TournamentStatus.CANCELLED, TournamentStatus.COMPLETED, TournamentStatus.NOT_CONDUCTED)
        )
        tournaments = await self.tournament_repo.list_public_discoverable(
            club_id=club_id,
            search=search,
            format=format,
            status=status,
            include_cancelled=include_cancelled,
            start_date_from=start_date_from,
            start_date_to=start_date_to,
            limit=limit,
            offset=offset,
        )

        if user_id and not club_id:
            tournaments = [t for t in tournaments if t.club_id in user_active_club_ids]

        refreshed_tournaments = tournaments
        counts_map = await compute_tournaments_counts(self.db, refreshed_tournaments)
        workflow_map = await compute_tournaments_workflow_meta(self.db, refreshed_tournaments, counts_map)

        from app.services.image_resolution_service import normalize_tournament_format

        responses: list[TournamentDiscoveryResponse] = []
        now = datetime.now(timezone.utc)
        for t in refreshed_tournaments:
            t_counts = counts_map[t.id]
            wf_meta = workflow_map.get(t.id)
            completed_cnt = wf_meta.completed_matches_count if wf_meta else 0
            total_cnt = wf_meta.matches_count if wf_meta else 0
            min_req = get_format_minimum_participants(t)
            is_min_met = t_counts.participant_count >= min_req
            lc = compute_tournament_lifecycle(
                t,
                participant_count=t_counts.participant_count,
                completed_matches=completed_cnt,
                total_matches=total_cnt,
                club_timezone=t.club.timezone if t.club else None,
                now=now,
            )
            resolved_status = TournamentStatus(lc.persisted_status)

            my_reg = None
            my_team_registered = False
            if user_id:
                my_reg = next(
                    (
                        r for r in t.registrations
                        if r.player_membership_id in user_membership_ids
                        and r.status in (
                            RegistrationStatus.CONFIRMED,
                            RegistrationStatus.PENDING,
                            RegistrationStatus.WAITLISTED,
                        )
                    ),
                    None,
                )
                if my_reg is None:
                    for team in (getattr(t, "teams", None) or []):
                        for member in (getattr(team, "members", None) or []):
                            if (
                                member.user_id == user_id
                                or (
                                    member.player_membership_id is not None
                                    and member.player_membership_id in user_membership_ids
                                )
                            ):
                                my_team_registered = True
                                break
                        if my_team_registered:
                            break

            is_registered = my_reg is not None or my_team_registered

            if scope_norm == "my":
                if not is_registered:
                    continue
            elif scope_norm == "discover":
                if lc.competition_status in ("completed", "not_conducted", "cancelled"):
                    continue
            elif scope_norm is None and status is None:
                if not is_registered and lc.competition_status in ("completed", "not_conducted", "cancelled"):
                    continue

            custom_banner = getattr(t, "banner_image_url", None)
            resolved_banner = custom_banner.strip() if (custom_banner and custom_banner.strip()) else None
            fmt = normalize_tournament_format(getattr(t, "format", None))
            if not resolved_banner and t.club:
                if fmt == "round_robin" and t.club.default_tournament_round_robin_url:
                    resolved_banner = t.club.default_tournament_round_robin_url.strip()
                elif fmt == "scramble" and t.club.default_tournament_scramble_url:
                    resolved_banner = t.club.default_tournament_scramble_url.strip()
                elif fmt == "pool_play" and t.club.default_tournament_pool_play_url:
                    resolved_banner = t.club.default_tournament_pool_play_url.strip()
                elif fmt == "bracket" and t.club.default_tournament_bracket_url:
                    resolved_banner = t.club.default_tournament_bracket_url.strip()
                if not resolved_banner and t.club.default_tournament_banner_url:
                    resolved_banner = t.club.default_tournament_banner_url.strip()

            official_winner, official_runner_up = resolve_authoritative_winners_for_display(
                t,
                result_status=lc.result_status,
                completed_matches=completed_cnt,
            )
            outcome_reason_val = lc.outcome_reason
            outcome_reason_lbl = get_outcome_reason_label(outcome_reason_val)
            outcome_reason_desc = (
                getattr(t, "outcome_reason_message", None)
                or get_outcome_reason_description(outcome_reason_val)
            )
            can_view_results = (
                lc.result_status == ResultStatus.FINALIZED.value
                and lc.competition_status == "completed"
                and completed_cnt > 0
                and official_winner is not None
            )

            responses.append(
                TournamentDiscoveryResponse(
                    id=t.id,
                    club_id=t.club_id,
                    club_name=t.club.name,
                    club_slug=t.club.slug,
                    name=t.name,
                    description=t.description,
                    banner_image_url=custom_banner,
                    resolved_banner_url=resolved_banner,
                    format=t.format,
                    format_label=t.format.display_label,
                    status=resolved_status,
                    status_label=resolved_status.display_label,
                    competition_status=lc.competition_status,
                    competition_status_label=lc.competition_status_label,
                    registration_status=lc.registration_status,
                    registration_status_label=lc.registration_status_label,
                    is_postponed=lc.is_postponed,
                    postponed_reason=getattr(t, "postponed_reason", None),
                    can_register=lc.can_register,
                    can_view_results=can_view_results,
                    result_status=lc.result_status,
                    result_status_label=lc.result_status_label,
                    outcome_reason=outcome_reason_val,
                    outcome_reason_label=outcome_reason_lbl,
                    outcome_reason_description=outcome_reason_desc,
                    official_winner=official_winner,
                    official_runner_up=official_runner_up,
                    recorded_matches_count=completed_cnt,
                    total_matches_count=total_cnt,
                    minimum_participants_required=min_req,
                    is_minimum_participation_met=is_min_met,
                    original_start_date=getattr(t, "original_start_date", None),
                    original_end_date=getattr(t, "original_end_date", None),
                    cancellation_reason=getattr(t, "cancellation_reason", None),
                    club_timezone=lc.club_timezone,
                    workflow_state=wf_meta.workflow_state if wf_meta else None,
                    workflow_state_label=wf_meta.workflow_state_label if wf_meta else None,
                    start_date=t.start_date,
                    end_date=t.end_date,
                    registration_open_at=t.registration_open_at,
                    registration_close_at=t.registration_close_at,
                    location_name=t.location_name,
                    participant_count=t_counts.participant_count,
                    teams_count=t_counts.teams_count,
                    confirmed_players_count=t_counts.confirmed_players_count,
                    max_participants=t.max_participants,
                    format_configuration=t.format_configuration,
                    scoring_rules=t.scoring_rules,
                    is_registration_open=lc.is_registration_open,
                    is_registered=is_registered,
                    my_registration_id=my_reg.id if my_reg else None,
                    my_registration_status=my_reg.status.value if my_reg else ("confirmed" if my_team_registered else None),
                )
            )
        return responses

    async def get_player_registration_status(
        self,
        tournament_id: UUID,
        user_id: UUID,
    ) -> PlayerTournamentRegistrationStatusResponse:
        """Get the current user's registration and status in a tournament."""
        tournament = await self.tournament_repo.get_by_id(tournament_id)
        if not tournament:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Tournament not found",
            )

        existing = await self.registration_repo.get_by_tournament_and_user(
            tournament_id=tournament.id,
            user_id=user_id,
        )

        player_membership = None
        if existing and getattr(existing, "player_membership", None):
            player_membership = existing.player_membership
        else:
            player_membership = await self.player_membership_repo.get_by_user_and_club(
                user_id=user_id, club_id=tournament.club_id
            )
            if not existing and player_membership:
                existing = await self.registration_repo.get_by_tournament_and_player(
                    tournament_id=tournament.id,
                    player_membership_id=player_membership.id,
                )

        if not existing:
            return PlayerTournamentRegistrationStatusResponse(
                is_registered=False,
                status=None,
                status_label=None,
                registration=None,
            )

        format_config = tournament.format_configuration or {}
        category = format_config.get("category", "")
        division_skill = format_config.get("skill_level")
        division = category or (f"{division_skill} Division" if division_skill else "Open Division")
        is_scramble = tournament.format == TournamentFormat.SCRAMBLE
        is_singles = category == "Singles" or "singles" in category.lower()

        # Retrieve player's team and partner if doubles/team
        team = None
        if player_membership:
            team = await self.competition_repo.get_player_team_in_tournament(
                tournament_id=tournament.id,
                player_membership_id=player_membership.id,
            )
        partner_membership_id = None
        partner_name = None
        partner_email = None
        team_name = team.name if team else None
        team_id = team.id if team else None

        if team and hasattr(team, "members") and team.members:
            for m in team.members:
                if player_membership and m.player_membership_id != player_membership.id:
                    partner_membership_id = m.player_membership_id
                    pm = getattr(m, "player_membership", None)
                    snap = getattr(m, "registration_snapshot", None) or {}
                    if pm and hasattr(pm, "user") and pm.user:
                        partner_name = pm.user.full_name
                        partner_email = pm.user.email
                    elif m.player_membership_id is None:
                        partner_name = (
                            m.guest_name
                            or snap.get("full_name")
                            or snap.get("display_name")
                        )
                        partner_email = snap.get("email")
                    break
        elif existing and isinstance(getattr(existing, "registration_snapshot", None), dict):
            reg_snap = existing.registration_snapshot
            if reg_snap.get("partner_name") or reg_snap.get("partner_email"):
                partner_name = reg_snap.get("partner_name")
                partner_email = reg_snap.get("partner_email")

        # Calculate configured fee
        fee_raw = format_config.get("entry_fee")
        if fee_raw is not None and str(fee_raw).strip():
            try:
                calc_fee = float(fee_raw)
            except (ValueError, TypeError):
                calc_fee = 35.0 if is_scramble else (30.0 if is_singles else 50.0)
        else:
            desc = tournament.description or ""
            calc_fee = 35.0 if is_scramble else (30.0 if is_singles else 50.0)
            if "fee:" in desc.lower():
                import re
                match = re.search(r'fee:\s*\$?(\d+(?:\.\d+)?)', desc, re.IGNORECASE)
                if match:
                    try:
                        calc_fee = float(match.group(1))
                    except ValueError:
                        pass

        ref_no = f"REG-{existing.registered_at.year if existing.registered_at else datetime.now().year}-{existing.id.hex[:6].upper()}"

        user = None
        if player_membership and hasattr(player_membership, "user") and player_membership.user:
            user = player_membership.user
        if not user:
            user = await self.user_repo.get_by_id(user_id)
        profile = await self.profile_repo.get_by_user_id(user_id)
        snap = getattr(existing, "registration_snapshot", None) or {}
        player_name = snap.get("full_name") or (user.full_name if user and user.full_name else "Player")
        player_email = snap.get("email") or (user.email if user and user.email else None)
        snap_skill = snap.get("skill_rating")
        resolved_skill = snap_skill if snap_skill is not None else (profile.skill_rating if profile else None)
        skill_level = f"{float(resolved_skill):g}" if resolved_skill is not None else None

        payment_status = "FREE" if calc_fee == 0 else "NOT_COLLECTED"
        try:
            from app.models.payment import Payment, PaymentStatus
            from sqlalchemy import select
            stmt = select(Payment).where(
                Payment.tournament_id == tournament.id,
                Payment.player_id == user_id,
                Payment.status == PaymentStatus.SUCCEEDED,
            )
            existing_p = (await self.db.execute(stmt)).scalars().first()
            if existing_p:
                payment_status = "SUCCEEDED"
        except Exception as e:
            logger.warning(f"Error checking payment in get_player_registration_status: {e}")

        payment_method = "UPI"
        if existing.notes:
            if "card" in existing.notes.lower():
                payment_method = "Card"
            elif "upi" in existing.notes.lower():
                payment_method = "UPI"

        loc_name = tournament.location_name
        if not loc_name and hasattr(tournament, "club") and tournament.club:
            loc_name = tournament.club.name
        if not loc_name:
            loc_name = "Main Courts"

        status_val = existing.status.value if hasattr(existing.status, "value") else str(existing.status)
        status_label_val = (
            existing.status.display_label
            if hasattr(existing.status, "display_label")
            else status_val.capitalize()
        )
        t_format_val = tournament.format.value if hasattr(tournament.format, "value") else str(tournament.format)
        t_format_lbl = tournament.format.display_label if hasattr(tournament.format, "display_label") else t_format_val.replace("_", " ").title()
        reg_registered_at = existing.registered_at or getattr(existing, "created_at", None) or datetime.now(timezone.utc)

        reg_response = PlayerSelfRegistrationResponse(
            id=existing.id,
            tournament_id=tournament.id,
            status=existing.status,
            status_label=status_label_val,
            registered_at=reg_registered_at,
            cancelled_at=existing.cancelled_at,
            message=f"Registration status: {status_label_val}",
            reference_number=ref_no,
            registration_type="individual" if (is_scramble or is_singles) else "team",
            team_id=team_id,
            team_name=team_name,
            partner_membership_id=partner_membership_id,
            partner_name=partner_name,
            partner_email=partner_email,
            fee_amount=calc_fee,
            payment_status=payment_status,
            payment_method=payment_method,
            notes=existing.notes,
            tournament_name=tournament.name,
            tournament_format=t_format_val,
            tournament_format_label=t_format_lbl,
            division=division,
            location_name=loc_name,
            start_date=tournament.start_date,
            end_date=tournament.end_date,
            player_name=player_name,
            player_email=player_email,
            skill_level=skill_level,
        )

        is_active_reg = status_val in (
            RegistrationStatus.CONFIRMED.value,
            RegistrationStatus.PENDING.value,
            RegistrationStatus.WAITLISTED.value,
            "confirmed",
            "pending",
            "waitlisted",
        )

        return PlayerTournamentRegistrationStatusResponse(
            is_registered=is_active_reg,
            status=existing.status,
            status_label=status_label_val,
            registration=reg_response,
        )

    async def get_eligible_partners(
        self,
        tournament_id: UUID,
        user_id: UUID,
        search_query: str | None = None,
    ) -> list[EligiblePartnerResponse]:
        """List active club members eligible to be selected as doubles partner."""
        tournament = await self.tournament_repo.get_by_id(tournament_id)
        if not tournament:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Tournament not found",
            )

        caller_membership = await self.player_membership_repo.get_by_user_and_club(
            user_id=user_id, club_id=tournament.club_id
        )
        if not caller_membership or caller_membership.status != PlayerMembershipStatus.ACTIVE:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You must have an active player membership in this club",
            )

        registrations = await self.registration_repo.list_by_tournament(tournament_id)
        active_registered_ids = {
            r.player_membership_id
            for r in registrations
            if r.status in (RegistrationStatus.CONFIRMED, RegistrationStatus.PENDING, RegistrationStatus.WAITLISTED)
        }

        members = await self.player_membership_repo.get_club_player_memberships(tournament.club_id)
        q = (search_query or "").strip().lower()

        format_config = tournament.format_configuration or {}
        category = format_config.get("category", "")
        caller_user = caller_membership.user
        caller_profile = getattr(caller_user, "player_profile", None) if caller_user else None
        caller_gender = (getattr(caller_profile, "gender", None) or "").strip().capitalize()

        results: list[EligiblePartnerResponse] = []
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
            gender = getattr(profile, "gender", None)
            norm_g = gender.strip().capitalize() if gender else None
            profile_img = getattr(profile, "profile_image_url", None)

            # Strict gender validation for partner candidate when gender is configured
            if category == "Men's Doubles" and norm_g and norm_g != "Male":
                continue
            if category == "Women's Doubles" and norm_g and norm_g != "Female":
                continue
            if category == "Mixed Doubles" and caller_gender and norm_g:
                if caller_gender == "Male" and norm_g != "Female":
                    continue
                if caller_gender == "Female" and norm_g != "Male":
                    continue

            if q:
                if q not in full_name.lower() and q not in email.lower() and q not in mem_num.lower():
                    continue

            partner_skill_rating = float(profile.skill_rating) if profile and profile.skill_rating is not None else None

            results.append(
                EligiblePartnerResponse(
                    membership_id=m.id,
                    user_id=m.user_id,
                    full_name=full_name,
                    email=email,
                    membership_number=m.membership_number,
                    gender=gender,
                    profile_image_url=profile_img,
                    skill_rating=partner_skill_rating,
                )
            )
        return results

    async def register_player(
        self,
        tournament_id: UUID,
        user_id: UUID,
        payload: PlayerSelfRegistrationRequest | None = None,
        skip_payment_creation: bool = False,
    ) -> PlayerSelfRegistrationResponse:
        """Register the authenticated user (and optional partner for doubles) in a tournament."""
        async with _get_tournament_lock(tournament_id):
            return await self._register_player_locked(
                tournament_id, user_id, payload, skip_payment_creation=skip_payment_creation
            )

    async def _register_player_locked(
        self,
        tournament_id: UUID,
        user_id: UUID,
        payload: PlayerSelfRegistrationRequest | None = None,
        skip_payment_creation: bool = False,
    ) -> PlayerSelfRegistrationResponse:
        tournament = await self.tournament_repo.get_by_id_for_update(tournament_id)
        if not tournament:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Tournament not found",
            )

        if not skip_payment_creation:
            from app.services.club_policy_service import ClubPolicyService
            await ClubPolicyService(self.db).verify_mandatory_policies_accepted(
                club_id=tournament.club_id,
                user_id=user_id,
                activity="tournament",
                accepted_policy_version_ids=(
                    payload.accepted_policy_version_ids if payload else None
                ),
            )

        now = datetime.now(timezone.utc)
        lc = compute_tournament_lifecycle(
            tournament,
            club_timezone=None,
            now=now,
        )
        if lc.competition_status == "cancelled":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Tournament registration is not open (status: cancelled)",
            )
        if lc.competition_status == "completed":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Tournament has already completed",
            )
        if lc.competition_status == "in_progress":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Tournament registration closed because competition has started",
            )
        if lc.competition_status == "draft":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Tournament registration is not open (status: draft)",
            )
        if lc.registration_status == "not_open":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Tournament registration has not started yet",
            )
        if lc.registration_status == "closed":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Tournament registration deadline has passed or registration is closed",
            )

        # Verify active ClubPlayerMembership in tournament's club
        player_membership = await self.player_membership_repo.get_by_user_and_club(
            user_id=user_id, club_id=tournament.club_id
        )
        if not player_membership:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You must have a player membership in this club to register for its tournaments",
            )

        if player_membership.status != PlayerMembershipStatus.ACTIVE:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Your player membership in this club is {player_membership.status.value}",
            )

        # Check format, category, and eligibility
        format_config = tournament.format_configuration or {}
        category = format_config.get("category", "")
        gender_eligibility = format_config.get("gender_eligibility", "Any")
        is_scramble = tournament.format == TournamentFormat.SCRAMBLE
        is_doubles_model, resolved_team_size = resolve_tournament_registration_model(tournament)
        is_singles = (not is_scramble) and (not is_doubles_model)

        user = None
        if player_membership:
            try:
                user = player_membership.user
            except Exception:
                user = None
        if not user:
            user = await self.user_repo.get_by_id(user_id)

        # Authoritative profile retrieval directly from repository
        from app.schemas.player_profile import (
            build_player_registration_snapshot,
            calculate_age_from_dob,
        )

        profile = await self.profile_repo.get_by_user_id(user_id)
        norm_payload_gender = (
            payload.gender.strip().capitalize()
            if payload and payload.gender and isinstance(payload.gender, str) and payload.gender.strip()
            else None
        )
        payload_skill_num: float | None = None
        if payload and payload.skill_level:
            try:
                payload_skill_num = round(float(payload.skill_level.rstrip("+").strip()), 2)
            except (ValueError, TypeError):
                payload_skill_num = None
        payload_phone = payload.phone.strip() if payload and getattr(payload, "phone", None) and payload.phone.strip() else None
        payload_cc = (
            payload.phone_country_code.strip()
            if payload and getattr(payload, "phone_country_code", None) and payload.phone_country_code.strip()
            else None
        )

        if not profile:
            profile = await self.profile_repo.create(
                user_id=user_id,
                display_name=None,
                gender=norm_payload_gender,
                phone_country_code=payload_cc,
                phone=payload_phone,
                skill_rating=payload_skill_num,
            )
            self.db.add(profile)
            await self.db.flush()
        else:
            profile_changed = False
            if norm_payload_gender and (not getattr(profile, "gender", None) or not str(profile.gender).strip()):
                profile.gender = norm_payload_gender
                profile_changed = True
            if payload_phone and (not getattr(profile, "phone", None) or not str(profile.phone).strip()):
                profile.phone = payload_phone
                if payload_cc and not getattr(profile, "phone_country_code", None):
                    profile.phone_country_code = payload_cc
                profile_changed = True
            if payload_skill_num is not None and getattr(profile, "skill_rating", None) is None:
                profile.skill_rating = payload_skill_num
                profile_changed = True
            if profile_changed:
                self.db.add(profile)
                await self.db.flush()

        # Effective player gender resolves authoritatively from profile or registration payload
        player_gender = getattr(profile, "gender", None) or norm_payload_gender
        norm_gender = player_gender.strip().capitalize() if player_gender and isinstance(player_gender, str) and player_gender.strip() else None

        # Age validation: always derive age from Date of Birth when DOB exists
        computed_age = calculate_age_from_dob(getattr(profile, "date_of_birth", None))
        effective_age = computed_age if computed_age is not None else (payload.age if payload else None)
        min_age_cfg = format_config.get("min_age")
        max_age_cfg = format_config.get("max_age")
        if min_age_cfg is not None or max_age_cfg is not None:
            if effective_age is None:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Age or date of birth in your player profile is required for this age-restricted division.",
                )
            if min_age_cfg is not None and effective_age < int(min_age_cfg):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Minimum age for this tournament is {int(min_age_cfg)}.",
                )
            if max_age_cfg is not None and effective_age > int(max_age_cfg):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Maximum age for this tournament is {int(max_age_cfg)}.",
                )

        # 1. Scramble specific rules
        if is_scramble:
            if payload and payload.partner_membership_id:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Scramble format is individual registration only. Partners rotate automatically each round.",
                )
            if category == "Men's Scramble":
                if not norm_gender:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="Men's Scramble requires a verified player profile with gender set to Male. Please update your profile.",
                    )
                if norm_gender != "Male":
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="This tournament division is restricted to male players.",
                    )
            elif category == "Women's Scramble":
                if not norm_gender:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="Women's Scramble requires a verified player profile with gender set to Female. Please update your profile.",
                    )
                if norm_gender != "Female":
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="This tournament division is restricted to female players.",
                    )
            elif category == "Mixed Scramble":
                if not norm_gender or norm_gender not in ("Male", "Female"):
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="Mixed Scramble requires a verified player profile with gender set to Male or Female. Please update your profile.",
                    )
            elif category == "Open Scramble":
                pass

        # 2. Singles rules
        elif is_singles:
            if payload and payload.partner_membership_id:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Singles format is individual registration only.",
                )
            if gender_eligibility == "Male" and norm_gender and norm_gender != "Male":
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="This tournament division is restricted to male players",
                )
            elif gender_eligibility == "Female" and norm_gender and norm_gender != "Female":
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="This tournament division is restricted to female players",
                )

        # Check existing registration for caller BEFORE any partner user/membership provisioning
        existing = await self.registration_repo.get_by_tournament_and_player(
            tournament_id=tournament.id,
            player_membership_id=player_membership.id,
        )
        if existing and existing.status in (
            RegistrationStatus.CONFIRMED,
            RegistrationStatus.PENDING,
            RegistrationStatus.WAITLISTED,
        ):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Player is already registered for this tournament",
            )

        # 3. Doubles partner validation
        partner_membership = None
        partner_user = None
        partner_profile = None
        partner_is_guest = False
        linked_guest_user = None
        guest_partner_email: str | None = None
        guest_partner_phone: str | None = None
        guest_partner_phone_cc: str | None = None
        guest_partner_name: str | None = None
        norm_partner_gender = None
        now_utc = datetime.now(timezone.utc)
        if not is_scramble and not is_singles and payload:
            has_partner_email = bool(payload.partner_email and payload.partner_email.strip())
            has_partner_phone = bool(getattr(payload, "partner_phone", None) and str(payload.partner_phone).strip())
            if payload.partner_membership_id:
                if payload.partner_membership_id == player_membership.id:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="You cannot select yourself as a partner",
                    )
                partner_membership = await self.player_membership_repo.get_by_id(payload.partner_membership_id)
                if not partner_membership or partner_membership.club_id != tournament.club_id:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="Selected partner does not belong to this club",
                    )
                if partner_membership.status != PlayerMembershipStatus.ACTIVE:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="Selected partner must be an active club member",
                    )
                p_exp = (
                    partner_membership.expires_at.replace(tzinfo=timezone.utc)
                    if (partner_membership.expires_at and partner_membership.expires_at.tzinfo is None)
                    else partner_membership.expires_at
                )
                if p_exp is not None and p_exp < now_utc:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="Selected partner membership has expired",
                    )
                partner_user = partner_membership.user
            elif has_partner_email or has_partner_phone:
                from app.services.identity_matching import resolve_partner_identity

                matched = await resolve_partner_identity(
                    self.db,
                    club_id=tournament.club_id,
                    caller_user=user,
                    caller_phone_e164=(getattr(profile, "phone", None) or getattr(user, "phone_e164", None)),
                    partner_email=payload.partner_email,
                    partner_phone=getattr(payload, "partner_phone", None),
                    partner_phone_country_code=getattr(payload, "partner_phone_country_code", None),
                    self_email_error="You cannot select yourself as a partner",
                    self_phone_error="You cannot select yourself as a partner",
                )
                if matched.club_membership is not None:
                    partner_membership = matched.club_membership
                    partner_user = matched.user
                else:
                    # Non-member partner (with or without a platform account, or member of another club):
                    # NEVER auto-create User or ClubPlayerMembership; store as guest/external participant on this team only.
                    partner_is_guest = True
                    linked_guest_user = matched.user
                    guest_partner_email = matched.normalized_email or (
                        matched.user.email.strip().lower() if matched.user and matched.user.email else None
                    )
                    guest_partner_phone = (
                        matched.parsed_phone.e164
                        if matched.parsed_phone
                        else (matched.user.phone_e164 if matched.user else None)
                    )
                    guest_partner_phone_cc = (
                        matched.parsed_phone.country_code
                        if matched.parsed_phone
                        else getattr(payload, "partner_phone_country_code", None)
                    )
                    guest_partner_name = (
                        (payload.partner_name.strip() if getattr(payload, "partner_name", None) and payload.partner_name.strip() else None)
                        or (matched.user.full_name.strip() if matched.user and matched.user.full_name else None)
                        or (guest_partner_email.split("@")[0] if guest_partner_email else None)
                        or "Partner"
                    )
            elif getattr(payload, "partner_name", None) and payload.partner_name.strip():
                partner_is_guest = True
                guest_partner_name = payload.partner_name.strip()

            partner_profile = None
            payload_partner_skill_num: float | None = None
            if payload and getattr(payload, "partner_skill_level", None):
                try:
                    payload_partner_skill_num = round(float(payload.partner_skill_level.rstrip("+").strip()), 2)
                except (ValueError, TypeError):
                    payload_partner_skill_num = None
            if partner_membership and partner_user:
                partner_profile = await self.profile_repo.get_by_user_id(partner_user.id)
                norm_payload_partner_gender = (
                    payload.partner_gender.strip().capitalize()
                    if payload and getattr(payload, "partner_gender", None) and isinstance(payload.partner_gender, str) and payload.partner_gender.strip()
                    else None
                )
                if not partner_profile:
                    partner_profile = await self.profile_repo.create(
                        user_id=partner_user.id,
                        display_name=None,
                        gender=norm_payload_partner_gender,
                        skill_rating=payload_partner_skill_num,
                    )
                    self.db.add(partner_profile)
                    await self.db.flush()
                else:
                    partner_changed = False
                    if norm_payload_partner_gender and (not getattr(partner_profile, "gender", None) or not str(partner_profile.gender).strip()):
                        partner_profile.gender = norm_payload_partner_gender
                        partner_changed = True
                    if payload_partner_skill_num is not None and getattr(partner_profile, "skill_rating", None) is None:
                        partner_profile.skill_rating = payload_partner_skill_num
                        partner_changed = True
                    if partner_changed:
                        self.db.add(partner_profile)
                        await self.db.flush()

            partner_gender = (
                getattr(partner_profile, "gender", None)
                or (payload.partner_gender if payload and getattr(payload, "partner_gender", None) else None)
            )
            norm_partner_gender = partner_gender.strip().capitalize() if partner_gender and isinstance(partner_gender, str) and partner_gender.strip() else None

            # Category-based gender validation for doubles
            if category == "Men's Doubles":
                if norm_gender and norm_gender != "Male":
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="Men's Doubles requires both players to be male",
                    )
                if norm_partner_gender and norm_partner_gender != "Male":
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="Selected partner must be male for Men's Doubles",
                    )
            elif category == "Women's Doubles":
                if norm_gender and norm_gender != "Female":
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="Women's Doubles requires both players to be female",
                    )
                if norm_partner_gender and norm_partner_gender != "Female":
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="Selected partner must be female for Women's Doubles",
                    )
            elif category == "Mixed Doubles":
                if norm_gender and norm_partner_gender:
                    if (
                        (norm_gender == "Male" and norm_partner_gender != "Female")
                        or (norm_gender == "Female" and norm_partner_gender != "Male")
                        or (norm_gender == norm_partner_gender and norm_gender in ("Male", "Female"))
                    ):
                        raise HTTPException(
                            status_code=status.HTTP_400_BAD_REQUEST,
                            detail="Mixed Doubles requires one male and one female player",
                        )

            # Check partner registration status
            if partner_membership:
                partner_existing = await self.registration_repo.get_by_tournament_and_player(
                    tournament_id=tournament.id,
                    player_membership_id=partner_membership.id,
                )
                if partner_existing and partner_existing.status in (
                    RegistrationStatus.CONFIRMED,
                    RegistrationStatus.PENDING,
                    RegistrationStatus.WAITLISTED,
                ):
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="Selected partner is already registered for this tournament",
                    )
            elif partner_is_guest and (guest_partner_email or guest_partner_phone or linked_guest_user):
                existing_teams_check = await self.competition_repo.list_teams_by_tournament(tournament.id)
                for et in existing_teams_check:
                    for em in (et.members or []):
                        esnap = getattr(em, "registration_snapshot", None) or {}
                        e_email = str(esnap.get("email") or "").strip().lower()
                        e_phone = str(esnap.get("phone") or "").strip()
                        em_uid = em.user_id or (em.player_membership.user_id if em.player_membership else None)
                        if linked_guest_user and em_uid == linked_guest_user.id:
                            raise HTTPException(
                                status_code=status.HTTP_400_BAD_REQUEST,
                                detail="Selected partner is already registered for this tournament",
                            )
                        if guest_partner_email and e_email and e_email == guest_partner_email:
                            raise HTTPException(
                                status_code=status.HTTP_400_BAD_REQUEST,
                                detail="Selected partner is already registered for this tournament",
                            )
                        if guest_partner_phone and e_phone and e_phone == guest_partner_phone:
                            raise HTTPException(
                                status_code=status.HTTP_400_BAD_REQUEST,
                                detail="Selected partner is already registered for this tournament",
                            )

        # 4. Skill Level Eligibility Validation (strictly per-player individual evaluation)
        caller_rating: float | None = None
        if profile and getattr(profile, "skill_rating", None) is not None:
            caller_rating = float(profile.skill_rating)
        elif payload_skill_num is not None:
            caller_rating = payload_skill_num

        caller_label = (
            getattr(profile, "display_name", None)
            or getattr(profile, "full_name", None)
            or getattr(user, "full_name", None)
            or (payload.full_name if payload and getattr(payload, "full_name", None) else None)
            or "Player 1"
        )
        caller_label = str(caller_label).strip() or "Player 1"

        partner_rating: float | None = None
        if partner_profile and getattr(partner_profile, "skill_rating", None) is not None:
            partner_rating = float(partner_profile.skill_rating)
        elif payload and getattr(payload, "partner_skill_level", None):
            try:
                partner_rating = round(float(payload.partner_skill_level.rstrip("+").strip()), 2)
            except (ValueError, TypeError):
                partner_rating = None

        partner_label = "Partner"
        if partner_user or (payload and getattr(payload, "partner_name", None)):
            p_name = (
                getattr(partner_profile, "display_name", None)
                or getattr(partner_profile, "full_name", None)
                or getattr(partner_user, "full_name", None)
                or (payload.partner_name if payload and getattr(payload, "partner_name", None) else None)
            )
            if p_name and str(p_name).strip():
                partner_label = f"Partner ({str(p_name).strip()})"

        skill_mode = format_config.get("skill_level_mode")
        min_skill_raw = format_config.get("min_skill_level")
        max_skill_raw = format_config.get("max_skill_level")
        skill_raw = format_config.get("skill_level")

        if not skill_mode:
            if min_skill_raw is not None and max_skill_raw is not None and str(min_skill_raw) != str(max_skill_raw):
                skill_mode = "range"
            elif skill_raw and ("-" in str(skill_raw) or "–" in str(skill_raw)):
                skill_mode = "range"
            elif skill_raw or min_skill_raw:
                skill_mode = "single"

        if skill_mode:
            if min_skill_raw is None or max_skill_raw is None:
                if skill_raw and ("-" in str(skill_raw) or "–" in str(skill_raw)):
                    parts = str(skill_raw).replace("–", "-").split("-")
                    min_skill_raw = min_skill_raw or parts[0].strip()
                    max_skill_raw = max_skill_raw or parts[1].strip()
                elif skill_raw:
                    min_skill_raw = min_skill_raw or skill_raw
                    max_skill_raw = max_skill_raw or skill_raw

        if skill_mode and min_skill_raw is not None and max_skill_raw is not None:
            try:
                min_skill_val = float(str(min_skill_raw).rstrip("+").strip())
                max_skill_val = float(str(max_skill_raw).rstrip("+").strip())
            except (ValueError, TypeError):
                min_skill_val = None
                max_skill_val = None

            if min_skill_val is not None and max_skill_val is not None:
                _validate_individual_skill_rating(
                    caller_label,
                    caller_rating,
                    skill_mode=skill_mode,
                    min_val=min_skill_val,
                    max_val=max_skill_val,
                )
                if not is_scramble and not is_singles and (partner_membership is not None or (partner_is_guest and partner_rating is not None)):
                    _validate_individual_skill_rating(
                        partner_label,
                        partner_rating,
                        skill_mode=skill_mode,
                        min_val=min_skill_val,
                        max_val=max_skill_val,
                    )

        # Check existing registration for caller
        existing = await self.registration_repo.get_by_tournament_and_player(
            tournament_id=tournament.id,
            player_membership_id=player_membership.id,
        )

        # Authoritative format-aware capacity check under tournament FOR UPDATE lock
        pre_counts = await compute_tournament_counts(self.db, tournament)
        is_doubles_model = pre_counts.is_doubles
        team_size = pre_counts.team_size
        max_p = tournament.max_participants

        if max_p is not None:
            if is_doubles_model:
                if partner_membership or partner_is_guest:
                    is_full = (
                        pre_counts.participant_count >= max_p
                        or (pre_counts.confirmed_players_count + 2) > (max_p * team_size)
                    )
                else:
                    is_full = (
                        pre_counts.participant_count >= max_p
                        or (pre_counts.confirmed_players_count + 1) > (max_p * team_size)
                    )
            else:
                is_full = (pre_counts.participant_count + 1) > max_p
        else:
            is_full = False

        target_status = RegistrationStatus.WAITLISTED if is_full else RegistrationStatus.CONFIRMED

        caller_snapshot = build_player_registration_snapshot(
            user,
            profile,
            phone_country_code=payload_cc,
            phone=payload_phone,
            gender=norm_gender,
            age=effective_age,
            skill_rating=caller_rating,
        )
        if partner_is_guest:
            caller_snapshot = dict(caller_snapshot or {})
            caller_snapshot["partner_is_guest"] = True
            caller_snapshot["partner_name"] = guest_partner_name
            if guest_partner_email:
                caller_snapshot["partner_email"] = guest_partner_email

        if existing:
            if existing.status in (
                RegistrationStatus.CONFIRMED,
                RegistrationStatus.PENDING,
                RegistrationStatus.WAITLISTED,
            ):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Player is already registered for this tournament",
                )

            # Reactivate cancelled registration (stay inside atomic transaction)
            reg = await self.registration_repo.update(
                existing,
                status=target_status,
                registered_at=datetime.now(timezone.utc),
                cancelled_at=None,
                notes=payload.notes if payload else None,
            )
            reg.registration_snapshot = caller_snapshot
            await self.db.flush()
        else:
            # Create new registration (stay inside atomic transaction)
            reg = await self.registration_repo.create(
                tournament_id=tournament.id,
                player_membership_id=player_membership.id,
                status=target_status,
            )
            if payload and payload.notes:
                reg.notes = payload.notes
            reg.registration_snapshot = caller_snapshot
            await self.db.flush()

        # If partner provided, register partner and create Team atomically in the same transaction
        created_team = None
        if partner_membership:
            partner_snapshot = build_player_registration_snapshot(
                partner_user,
                partner_profile,
                gender=norm_partner_gender,
                skill_rating=partner_rating,
            )
            partner_existing = await self.registration_repo.get_by_tournament_and_player(
                tournament_id=tournament.id,
                player_membership_id=partner_membership.id,
            )
            if partner_existing:
                if partner_existing.status in (
                    RegistrationStatus.CONFIRMED,
                    RegistrationStatus.PENDING,
                    RegistrationStatus.WAITLISTED,
                ):
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="Selected partner is already registered for this tournament",
                    )
                partner_reg = await self.registration_repo.update(
                    partner_existing,
                    status=target_status,
                    registered_at=datetime.now(timezone.utc),
                    cancelled_at=None,
                )
                partner_reg.registration_snapshot = partner_snapshot
                await self.db.flush()
            else:
                partner_reg = await self.registration_repo.create(
                    tournament_id=tournament.id,
                    player_membership_id=partner_membership.id,
                    status=target_status,
                )
                partner_reg.registration_snapshot = partner_snapshot
                await self.db.flush()

            if target_status == RegistrationStatus.CONFIRMED:
                caller_name = (user.full_name if user and user.full_name else "Player 1").strip()
                partner_name = (partner_user.full_name if partner_user and partner_user.full_name else "Player 2").strip()
                team_name = (payload.team_name if payload and payload.team_name else f"{caller_name} & {partner_name}").strip()

                # Clean up any stale incomplete team remnants (e.g. after prior partner cancellation)
                for pm_check in (player_membership.id, partner_membership.id):
                    prior_team = await self.competition_repo.get_player_team_in_tournament(
                        tournament.id, pm_check
                    )
                    if prior_team and len(getattr(prior_team, "members", []) or []) < team_size:
                        await self.competition_repo.remove_player_from_teams(tournament.id, pm_check)

                existing_player_team = await self.competition_repo.get_player_team_in_tournament(
                    tournament.id, player_membership.id
                )
                if existing_player_team:
                    created_team = existing_player_team
                else:
                    existing_teams = await self.competition_repo.list_teams_by_tournament(tournament.id)
                    existing_names = {t.name.lower() for t in existing_teams}
                    final_team_name = team_name
                    counter = 2
                    while final_team_name.lower() in existing_names:
                        final_team_name = f"{team_name} {counter}"
                        counter += 1

                    created_team = await self.competition_repo.create_team(
                        tournament_id=tournament.id,
                        name=final_team_name,
                    )
                    await self.competition_repo.create_team_member(
                        team_id=created_team.id,
                        player_membership_id=player_membership.id,
                        user_id=user.id,
                    )
                    await self.competition_repo.create_team_member(
                        team_id=created_team.id,
                        player_membership_id=partner_membership.id,
                        user_id=partner_membership.user_id,
                    )

        elif partner_is_guest and target_status == RegistrationStatus.CONFIRMED:
            caller_name = (user.full_name if user and user.full_name else "Player 1").strip()
            p_disp_name = (guest_partner_name or "Player 2").strip()
            team_name = (payload.team_name if payload and payload.team_name else f"{caller_name} & {p_disp_name}").strip()

            prior_team = await self.competition_repo.get_player_team_in_tournament(
                tournament.id, player_membership.id
            )
            if prior_team and len(getattr(prior_team, "members", []) or []) < team_size:
                await self.competition_repo.remove_player_from_teams(tournament.id, player_membership.id)

            existing_player_team = await self.competition_repo.get_player_team_in_tournament(
                tournament.id, player_membership.id
            )
            if existing_player_team:
                created_team = existing_player_team
            else:
                existing_teams = await self.competition_repo.list_teams_by_tournament(tournament.id)
                existing_names = {t.name.lower() for t in existing_teams}
                final_team_name = team_name
                counter = 2
                while final_team_name.lower() in existing_names:
                    final_team_name = f"{team_name} {counter}"
                    counter += 1

                guest_snapshot = {
                    "full_name": p_disp_name,
                    "display_name": p_disp_name,
                    "email": guest_partner_email,
                    "phone_country_code": guest_partner_phone_cc,
                    "phone": guest_partner_phone,
                    "gender": norm_partner_gender,
                    "skill_rating": partner_rating,
                    "is_guest": True,
                    **({"linked_user_id": str(linked_guest_user.id)} if linked_guest_user else {}),
                }
                created_team = await self.competition_repo.create_team(
                    tournament_id=tournament.id,
                    name=final_team_name,
                )
                await self.competition_repo.create_team_member(
                    team_id=created_team.id,
                    player_membership_id=player_membership.id,
                    user_id=user.id,
                )
                await self.competition_repo.create_team_member(
                    team_id=created_team.id,
                    player_membership_id=None,
                    user_id=linked_guest_user.id if linked_guest_user else None,
                    guest_name=p_disp_name,
                    registration_snapshot=guest_snapshot,
                )

        elif is_singles and target_status == RegistrationStatus.CONFIRMED:
            caller_name = (
                profile.display_name
                if profile and profile.display_name
                else (user.full_name if user and user.full_name else "Player")
            ).strip()
            team_name = (payload.team_name if payload and payload.team_name else caller_name).strip()
            existing_player_team = await self.competition_repo.get_player_team_in_tournament(
                tournament.id, player_membership.id
            )
            if existing_player_team:
                created_team = existing_player_team
            else:
                existing_teams = await self.competition_repo.list_teams_by_tournament(tournament.id)
                existing_names = {t.name.lower() for t in existing_teams}
                final_team_name = team_name
                counter = 2
                while final_team_name.lower() in existing_names:
                    final_team_name = f"{team_name} {counter}"
                    counter += 1

                created_team = await self.competition_repo.create_team(
                    tournament_id=tournament.id,
                    name=final_team_name,
                )
                await self.competition_repo.create_team_member(
                    team_id=created_team.id,
                    player_membership_id=player_membership.id,
                )

        # Calculate configured fee
        fee_raw = format_config.get("entry_fee") or format_config.get("registration_fee")
        if fee_raw is not None and str(fee_raw).strip():
            try:
                calc_fee = float(fee_raw)
            except (ValueError, TypeError):
                calc_fee = 35.0 if is_scramble else (30.0 if is_singles else 50.0)
        else:
            # Parse from description e.g. "Fee: $35/player"
            desc = tournament.description or ""
            calc_fee = 35.0 if is_scramble else (30.0 if is_singles else 50.0)
            if "fee:" in desc.lower():
                import re
                match = re.search(r'fee:\s*\$?(\d+(?:\.\d+)?)', desc, re.IGNORECASE)
                if match:
                    try:
                        calc_fee = float(match.group(1))
                    except ValueError:
                        pass

        # Reference number
        ref_no = f"REG-{now.year}-{reg.id.hex[:6].upper()}"

        msg = (
            "Registration waitlisted (capacity reached)"
            if target_status == RegistrationStatus.WAITLISTED
            else "Successfully registered for tournament"
        )
        pref_method = payload.payment_method if payload and payload.payment_method else ("free" if calc_fee == 0 else "upi")

        # Record preferred payment method in registration notes if provided
        reg_notes = payload.notes if payload and payload.notes else ""
        if payload and payload.payment_method and calc_fee > 0:
            pref_tag = f"[Payment Preference: {payload.payment_method.upper()}]"
            if pref_tag not in reg_notes:
                reg_notes = f"{pref_tag} {reg_notes}".strip()
        reg.notes = reg_notes if reg_notes else None

        # Record canonical payment record (including $0.00 free entry transactions)
        from decimal import Decimal
        from sqlalchemy import select
        from app.models.payment import Payment, PaymentMethod, PaymentPurpose, PaymentStatus
        from app.repositories.payment_repository import PaymentRepository

        created_payment: Payment | None = None
        if not skip_payment_creation and (target_status != RegistrationStatus.WAITLISTED or calc_fee == 0):
            existing_pmt_stmt = (
                select(Payment)
                .where(
                    Payment.tournament_id == tournament.id,
                    Payment.player_id == user_id,
                    Payment.status.in_([PaymentStatus.SUCCEEDED, PaymentStatus.PENDING]),
                )
                .order_by(Payment.created_at.desc())
            )
            created_payment = (await self.db.execute(existing_pmt_stmt)).scalars().first()
            if not created_payment:
                pay_repo = PaymentRepository(self.db)
                pay_ref = await pay_repo.generate_reference()
                pay_amount = Decimal(str(round(calc_fee, 2)))
                is_free_entry = pay_amount <= Decimal("0.00")
                # Never mark a positive direct registration SUCCEEDED from an unverified client flag
                is_collected = is_free_entry
                created_payment = Payment(
                    reference=pay_ref,
                    club_id=tournament.club_id,
                    player_id=user_id,
                    tournament_id=tournament.id,
                    amount=pay_amount,
                    currency="USD",
                    status=PaymentStatus.SUCCEEDED if is_collected else PaymentStatus.PENDING,
                    purpose=PaymentPurpose.TOURNAMENT,
                    payment_method=PaymentMethod.OTHER,
                    paid_at=now if is_collected else None,
                    fulfilled_at=now if is_collected else None,
                    fulfillment_status="fulfilled" if is_collected else "pending",
                    notes=f"{'Free tournament registration' if is_free_entry else 'Tournament registration (pending collection)'}: {tournament.name}",
                    created_by_user_id=user_id,
                )
                await pay_repo.create(created_payment)
        elif skip_payment_creation:
            existing_pmt_stmt = (
                select(Payment)
                .where(
                    Payment.tournament_id == tournament.id,
                    Payment.player_id == user_id,
                    Payment.status.in_([PaymentStatus.SUCCEEDED, PaymentStatus.PENDING]),
                )
                .order_by(Payment.created_at.desc())
            )
            created_payment = (await self.db.execute(existing_pmt_stmt)).scalars().first()

        if target_status == RegistrationStatus.WAITLISTED and calc_fee > 0:
            calc_payment_status = "WAITLISTED"
        elif calc_fee == 0:
            calc_payment_status = "FREE"
        elif created_payment and created_payment.status == PaymentStatus.SUCCEEDED:
            calc_payment_status = "SUCCEEDED"
        elif created_payment and created_payment.status == PaymentStatus.PENDING:
            calc_payment_status = "PENDING"
        else:
            calc_payment_status = "NOT_COLLECTED"

        if not skip_payment_creation and payload and payload.accepted_policy_version_ids:
            from app.services.club_policy_service import ClubPolicyService
            await ClubPolicyService(self.db).enforce_and_record_transaction_acceptances(
                club_id=tournament.club_id,
                user_id=user_id,
                activity="tournament",
                accepted_policy_version_ids=payload.accepted_policy_version_ids,
                transaction_type="tournament",
                transaction_id=reg.id,
                transaction_reference=ref_no,
                commit=False,
            )

        await self.db.commit()

        counts = await compute_tournament_counts(self.db, tournament)

        loc_name = tournament.location_name
        if not loc_name:
            try:
                loc_name = tournament.club.name if hasattr(tournament, "club") and tournament.club else "Main Courts"
            except Exception:
                loc_name = "Main Courts"

        status_label_val = (
            reg.status.display_label
            if hasattr(reg.status, "display_label")
            else str(reg.status.value if hasattr(reg.status, "value") else reg.status).capitalize()
        )
        t_format_val = tournament.format.value if hasattr(tournament.format, "value") else str(tournament.format)
        t_format_lbl = tournament.format.display_label if hasattr(tournament.format, "display_label") else t_format_val.replace("_", " ").title()

        resp_obj = PlayerSelfRegistrationResponse(
            id=reg.id,
            tournament_id=tournament.id,
            status=reg.status,
            status_label=status_label_val,
            registered_at=reg.registered_at,
            message=msg,
            reference_number=ref_no,
            registration_type="individual" if (is_scramble or is_singles) else "team",
            team_id=created_team.id if created_team else None,
            team_name=created_team.name if created_team else None,
            partner_membership_id=partner_membership.id if partner_membership else None,
            partner_name=(partner_user.full_name if partner_user else guest_partner_name),
            fee_amount=calc_fee,
            payment_id=created_payment.id if created_payment else None,
            payment_status=calc_payment_status,
            payment_method=pref_method,
            notes=reg.notes,
            tournament_name=tournament.name,
            tournament_format=t_format_val,
            tournament_format_label=t_format_lbl,
            division=category or (f"{format_config.get('skill_level')} Division" if format_config.get("skill_level") else "Open Division"),
            location_name=loc_name,
            start_date=tournament.start_date,
            end_date=tournament.end_date,
            player_name=user.full_name if user else "Player",
            player_email=user.email if user else None,
            skill_level=f"{caller_rating:g}" if caller_rating is not None else None,
            participant_count=counts.participant_count,
            teams_count=counts.teams_count,
            confirmed_players_count=counts.confirmed_players_count,
        )

        try:
            event_payload = {
                "tournament_id": str(tournament.id),
                "tournament_name": tournament.name,
                "registration_id": str(reg.id),
                "user_id": str(user_id),
                "status": reg.status.value,
                "participant_count": counts.participant_count,
                "teams_count": counts.teams_count,
                "confirmed_players_count": counts.confirmed_players_count,
                "reference_number": ref_no,
            }
            await self._broadcast_tournament_updated(
                tournament,
                counts,
                extra_event_type=EventType.TOURNAMENT_REGISTRATION_CREATED,
                extra_payload=event_payload,
                user_id=user_id,
            )
            if created_payment:
                await dispatch_event(
                    event_type="payment.confirmed" if created_payment.status == PaymentStatus.SUCCEEDED else "payment.created",
                    data={
                        "payment_id": str(created_payment.id),
                        "tournament_id": str(tournament.id),
                        "purpose": created_payment.purpose.value,
                        "amount": float(created_payment.amount),
                        "status": created_payment.status.value,
                        "club_id": str(tournament.club_id),
                        "player_id": str(user_id),
                        "reference": created_payment.reference,
                    },
                    club_id=tournament.club_id,
                    user_id=user_id,
                )
            title = "Tournament Registration Confirmed" if target_status == RegistrationStatus.CONFIRMED else "Tournament Registration Waitlisted"
            body = f"You are registered for '{tournament.name}'. Ref: {ref_no}" if target_status == RegistrationStatus.CONFIRMED else f"You are waitlisted for '{tournament.name}'."
            notif_svc = NotificationService(self.db)
            await notif_svc.create_notification(
                user_id=user_id,
                club_id=tournament.club_id,
                category="tournament",
                title=title,
                message=body,
                data={"tournament_id": str(tournament.id), "reference_number": ref_no},
            )
            if partner_membership and partner_membership.user_id:
                await notif_svc.create_notification(
                    user_id=partner_membership.user_id,
                    club_id=tournament.club_id,
                    category="tournament",
                    title="Tournament Team Registration",
                    message=f"{user.full_name or 'Your partner'} registered your team for '{tournament.name}'. Ref: {ref_no}",
                    data={"tournament_id": str(tournament.id), "reference_number": ref_no},
                )
            await notif_svc.notify_club_staff(
                club_id=tournament.club_id,
                category="tournament",
                title="Tournament Registration",
                message=f"New registration received for '{tournament.name}'. Ref: {ref_no}",
                data={"tournament_id": str(tournament.id), "player_id": str(user_id)},
            )
            await self.db.commit()
        except Exception:
            pass

        return resp_obj

    async def cancel_player_registration(
        self, tournament_id: UUID, user_id: UUID
    ) -> PlayerSelfRegistrationResponse:
        """Allow a player to cancel their own registration."""
        async with _get_tournament_lock(tournament_id):
            return await self._cancel_player_registration_locked(tournament_id, user_id)

    async def _cancel_player_registration_locked(
        self, tournament_id: UUID, user_id: UUID
    ) -> PlayerSelfRegistrationResponse:
        tournament = await self.tournament_repo.get_by_id_for_update(tournament_id)
        if not tournament:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Tournament not found",
            )

        lc_cancel = compute_tournament_lifecycle(
            tournament,
            club_timezone=getattr(getattr(tournament, "club", None), "timezone", None),
            now=datetime.now(timezone.utc),
        )
        if lc_cancel.competition_status in ("in_progress", "completed", "cancelled"):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Cannot cancel registration for tournament in '{lc_cancel.competition_status}' state",
            )

        player_membership = await self.player_membership_repo.get_by_user_and_club(
            user_id=user_id, club_id=tournament.club_id
        )
        if not player_membership:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="No player registration found for this user in this tournament",
            )

        registration = await self.registration_repo.get_by_tournament_and_player(
            tournament_id=tournament.id,
            player_membership_id=player_membership.id,
        )
        if not registration or registration.status == RegistrationStatus.CANCELLED:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Active registration not found",
            )

        updated = await self.registration_repo.update(
            registration,
            status=RegistrationStatus.CANCELLED,
            cancelled_at=datetime.now(timezone.utc),
        )

        # If registration was closed and schedule had been generated, handle schedule invalidation cleanly
        matches_count = await self.competition_repo.count_all_matches(tournament.id)
        if tournament.status == TournamentStatus.REGISTRATION_CLOSED and matches_count > 0:
            completed = await self.competition_repo.count_completed_matches(tournament.id)
            if completed == 0:
                await self.competition_repo.delete_pending_matches(tournament.id)
                if tournament.format == TournamentFormat.POOL_PLAY:
                    await self.competition_repo.delete_pool_teams_by_tournament(tournament.id)
                    await self.competition_repo.delete_pools_by_tournament(tournament.id)
                config = dict(tournament.format_configuration or {})
                config["configuration_stage"] = "awaiting_format_configuration"
                config["is_format_configured"] = False
                config["schedule_invalidated_notice"] = "Schedule invalidated: player registration was cancelled. Review and regenerate schedule."
                await self.tournament_repo.update(tournament, format_configuration=config)
                matches_count = 0

        if matches_count == 0:
            await self.competition_repo.remove_player_from_teams(
                tournament.id, player_membership.id
            )

        # Refund paid payment or cancel free/pending payment on cancellation
        from decimal import Decimal
        from sqlalchemy import select
        from app.models.payment import Payment, PaymentStatus
        pmt_stmt = (
            select(Payment)
            .where(
                Payment.tournament_id == tournament.id,
                Payment.player_id == user_id,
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
                cancelled_pmt.refund_reason = "Tournament registration cancelled by player"
                cancelled_pmt.refunded_at = now_dt
            else:
                cancelled_pmt.status = PaymentStatus.CANCELLED
                cancelled_pmt.cancelled_at = now_dt
            cancelled_pmt.status_changed_by_user_id = user_id
            cancelled_pmt.updated_at = now_dt
            await self.db.flush()

        await self.db.commit()
        counts = await compute_tournament_counts(self.db, tournament)

        cancel_resp = PlayerSelfRegistrationResponse(
            id=updated.id,
            tournament_id=tournament.id,
            status=updated.status,
            status_label=updated.status.display_label if hasattr(updated.status, "display_label") else str(updated.status).capitalize(),
            registered_at=updated.registered_at,
            message="Registration successfully cancelled",
            participant_count=counts.participant_count,
            teams_count=counts.teams_count,
            confirmed_players_count=counts.confirmed_players_count,
        )

        try:
            event_payload = {
                "tournament_id": str(tournament.id),
                "tournament_name": tournament.name,
                "registration_id": str(updated.id),
                "user_id": str(user_id),
                "status": updated.status.value,
                "participant_count": counts.participant_count,
                "teams_count": counts.teams_count,
                "confirmed_players_count": counts.confirmed_players_count,
            }
            await self._broadcast_tournament_updated(
                tournament,
                counts,
                extra_event_type=EventType.TOURNAMENT_REGISTRATION_CANCELLED,
                extra_payload=event_payload,
                user_id=user_id,
            )
            if cancelled_pmt:
                await dispatch_event(
                    event_type="payment.updated",
                    data={
                        "payment_id": str(cancelled_pmt.id),
                        "tournament_id": str(tournament.id),
                        "status": cancelled_pmt.status.value,
                        "club_id": str(tournament.club_id),
                        "player_id": str(user_id),
                    },
                    club_id=tournament.club_id,
                    user_id=user_id,
                )
            await NotificationService(self.db).create_notification(
                user_id=user_id,
                club_id=tournament.club_id,
                category="tournament",
                title="Tournament Registration Cancelled",
                message=f"Your registration for '{tournament.name}' was cancelled.",
                data={"tournament_id": str(tournament.id)},
            )
            await self.db.commit()
        except Exception:
            pass

        return cancel_resp
