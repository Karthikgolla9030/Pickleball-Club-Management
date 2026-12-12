"""
Aught2 Pickleball — Club Asset & Media Service

Handles:
- Club branding retrieval and updates (logo, cover)
- Club hero carousel slides CRUD and reordering
- Centralized image upload & processing (via MediaStorageService)
- Entity-scoped image updates with strict tenant isolation
"""
from __future__ import annotations

import logging
from datetime import datetime, timezone
from uuid import UUID

from fastapi import HTTPException, UploadFile, status
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.models.club import Club
from app.models.club_asset import ClubCarouselSlide, PlatformPromotionalAd
from app.models.club_membership import ClubMembership
from app.models.club_player_membership import ClubPlayerMembership, PlayerMembershipStatus
from app.models.court import Court, CourtStatus
from app.models.event import Event, EventStatus, EventVisibility
from app.models.league import League, LeagueStatus
from app.models.lesson import Lesson, LessonStatus, LessonType
from app.models.membership import MembershipPlan, PlanStatus
from app.models.tournament import Tournament, TournamentStatus, TournamentVisibility
from app.models.user import User
from app.schemas.club_asset import (
    AdDestinationOptionResponse,
    ClubBrandingResponse,
    ClubBrandingUpdateRequest,
    ClubCarouselSlideCreateRequest,
    ClubCarouselSlideResponse,
    ClubCarouselSlideUpdateRequest,
    MediaUploadResponse,
    PlatformPromotionalAdCreateRequest,
    PlatformPromotionalAdResponse,
    PlatformPromotionalAdUpdateRequest,
    ResolvedAdDestinationResponse,
    UniversalPromotionalAdResponse,
    VALID_AD_DESTINATION_TYPES,
    VALID_CLUB_AD_AUDIENCES,
    VALID_GLOBAL_AD_AUDIENCES,
)
from app.services.media_storage_service import MediaStorageService

logger = logging.getLogger(__name__)


class ClubAssetService:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db
        self.storage = MediaStorageService(db)

    # ─── Club Branding ────────────────────────────────────────────────────────

    async def get_branding(self, club_id: UUID) -> ClubBrandingResponse:
        """Retrieve club branding (logo, cover, owner banner, and category defaults)."""
        stmt = select(Club).where(Club.id == club_id, Club.is_active.is_(True))
        res = await self.db.execute(stmt)
        club = res.scalar_one_or_none()
        if not club:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Club not found",
            )

        return ClubBrandingResponse(
            club_id=club.id,
            name=club.name,
            logo_url=club.logo_url,
            cover_image_url=club.cover_image_url,
            owner_banner_url=club.owner_banner_url,
            default_tournament_banner_url=club.default_tournament_banner_url,
            default_tournament_round_robin_url=club.default_tournament_round_robin_url,
            default_tournament_scramble_url=club.default_tournament_scramble_url,
            default_tournament_pool_play_url=club.default_tournament_pool_play_url,
            default_tournament_bracket_url=club.default_tournament_bracket_url,
            default_league_banner_url=club.default_league_banner_url,
            default_event_banner_url=club.default_event_banner_url,
            default_lesson_banner_url=club.default_lesson_banner_url,
            has_custom_logo=bool(club.logo_url),
            has_custom_cover=bool(club.cover_image_url),
            has_custom_owner_banner=bool(club.owner_banner_url),
            has_custom_tournament_banner=bool(club.default_tournament_banner_url),
            has_custom_tournament_round_robin=bool(club.default_tournament_round_robin_url),
            has_custom_tournament_scramble=bool(club.default_tournament_scramble_url),
            has_custom_tournament_pool_play=bool(club.default_tournament_pool_play_url),
            has_custom_tournament_bracket=bool(club.default_tournament_bracket_url),
            has_custom_league_banner=bool(club.default_league_banner_url),
            has_custom_event_banner=bool(club.default_event_banner_url),
            has_custom_lesson_banner=bool(club.default_lesson_banner_url),
        )

    async def update_branding(
        self,
        club_id: UUID,
        payload: ClubBrandingUpdateRequest,
    ) -> ClubBrandingResponse:
        """Update club logo, cover, owner banner, and/or activity defaults."""
        stmt = select(Club).where(Club.id == club_id)
        res = await self.db.execute(stmt)
        club = res.scalar_one_or_none()
        if not club:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Club not found",
            )

        branding_fields = [
            "logo_url",
            "cover_image_url",
            "owner_banner_url",
            "default_tournament_banner_url",
            "default_tournament_round_robin_url",
            "default_tournament_scramble_url",
            "default_tournament_pool_play_url",
            "default_tournament_bracket_url",
            "default_league_banner_url",
            "default_event_banner_url",
            "default_lesson_banner_url",
        ]

        old_values = {field: getattr(club, field) for field in branding_fields}
        update_dict = payload.model_dump(exclude_unset=True)

        for field in branding_fields:
            if field in update_dict:
                setattr(club, field, update_dict[field])

        await self.db.commit()
        await self.db.refresh(club)

        try:
            from app.core.events import EventType, dispatch_event
            await dispatch_event(
                event_type=EventType.CLUB_UPDATED,
                data={"id": str(club.id), "club_id": str(club.id), "branding_updated": True},
                club_id=club.id,
            )
        except Exception:
            pass

        # Safely clean up orphaned media files on replacement
        for field, old_url in old_values.items():
            if old_url and field in update_dict and old_url != getattr(club, field):
                try:
                    await self.storage.cleanup_unreferenced_by_url(old_url, club.id)
                except Exception:
                    pass

        return ClubBrandingResponse(
            club_id=club.id,
            name=club.name,
            logo_url=club.logo_url,
            cover_image_url=club.cover_image_url,
            owner_banner_url=club.owner_banner_url,
            default_tournament_banner_url=club.default_tournament_banner_url,
            default_tournament_round_robin_url=club.default_tournament_round_robin_url,
            default_tournament_scramble_url=club.default_tournament_scramble_url,
            default_tournament_pool_play_url=club.default_tournament_pool_play_url,
            default_tournament_bracket_url=club.default_tournament_bracket_url,
            default_league_banner_url=club.default_league_banner_url,
            default_event_banner_url=club.default_event_banner_url,
            default_lesson_banner_url=club.default_lesson_banner_url,
            has_custom_logo=bool(club.logo_url),
            has_custom_cover=bool(club.cover_image_url),
            has_custom_owner_banner=bool(club.owner_banner_url),
            has_custom_tournament_banner=bool(club.default_tournament_banner_url),
            has_custom_tournament_round_robin=bool(club.default_tournament_round_robin_url),
            has_custom_tournament_scramble=bool(club.default_tournament_scramble_url),
            has_custom_tournament_pool_play=bool(club.default_tournament_pool_play_url),
            has_custom_tournament_bracket=bool(club.default_tournament_bracket_url),
            has_custom_league_banner=bool(club.default_league_banner_url),
            has_custom_event_banner=bool(club.default_event_banner_url),
            has_custom_lesson_banner=bool(club.default_lesson_banner_url),
        )

    # ─── Membership & Authorization Helpers ──────────────────────────────────

    @staticmethod
    def _to_utc(dt: datetime | None) -> datetime | None:
        if dt is None:
            return None
        if dt.tzinfo is None:
            return dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc)

    @staticmethod
    def _is_platform_owner(user: User | None) -> bool:
        if not user or not user.email:
            return False
        allowed = {e.lower().strip() for e in (get_settings().PLATFORM_OWNER_EMAILS or []) if e}
        return user.email.lower().strip() in allowed

    def _is_within_schedule(
        self,
        is_active: bool,
        start_date: datetime | None,
        end_date: datetime | None,
        now: datetime,
    ) -> bool:
        if not is_active:
            return False
        start_utc = self._to_utc(start_date)
        end_utc = self._to_utc(end_date)
        if start_utc is not None and start_utc > now:
            return False
        if end_utc is not None and end_utc < now:
            return False
        return True

    async def _has_active_staff_membership(self, club_id: UUID, user_id: UUID) -> bool:
        stmt = select(ClubMembership.id).where(
            ClubMembership.club_id == club_id,
            ClubMembership.user_id == user_id,
            ClubMembership.is_active.is_(True),
        )
        return (await self.db.execute(stmt)).scalar_one_or_none() is not None

    async def _has_active_player_membership(
        self,
        club_id: UUID,
        user_id: UUID,
        now: datetime,
    ) -> bool:
        stmt = select(ClubPlayerMembership).where(
            ClubPlayerMembership.club_id == club_id,
            ClubPlayerMembership.user_id == user_id,
            ClubPlayerMembership.status == PlayerMembershipStatus.ACTIVE,
            or_(
                ClubPlayerMembership.expires_at.is_(None),
                ClubPlayerMembership.expires_at >= now,
            ),
        )
        membership = (await self.db.execute(stmt)).scalar_one_or_none()
        if not membership or membership.status != PlayerMembershipStatus.ACTIVE:
            return False
        exp_utc = self._to_utc(membership.expires_at)
        if exp_utc is not None and exp_utc < now:
            return False
        return True

    # ─── Destination Validation, Options & Click Resolution ──────────────────

    @staticmethod
    def _build_portal_route(
        destination_type: str,
        destination_id: UUID | None,
        club_id: UUID,
        portal: str,
    ) -> tuple[str, dict[str, str]]:
        is_club = (portal or "").strip().lower() == "club"
        if destination_type == "tournament" and destination_id:
            if is_club:
                return "/club-portal/tournament-details", {"tournamentId": str(destination_id)}
            return "/player/tournament-details", {"id": str(destination_id)}
        if destination_type == "league" and destination_id:
            if is_club:
                return "/club-portal/league-details", {"id": str(destination_id)}
            return "/player/league-details", {"id": str(destination_id)}
        if destination_type == "event" and destination_id:
            if is_club:
                return "/club-portal/event-details", {"id": str(destination_id), "clubId": str(club_id)}
            return "/player/events", {"id": str(destination_id), "clubId": str(club_id)}
        if destination_type == "lesson" and destination_id:
            if is_club:
                return "/club-portal/lesson-details", {"id": str(destination_id), "clubId": str(club_id)}
            return "/player/lessons", {"id": str(destination_id), "clubId": str(club_id)}
        if destination_type == "membership" and destination_id:
            if is_club:
                return "/club-portal/memberships", {"planId": str(destination_id)}
            return "/player/club-details", {"id": str(club_id), "planId": str(destination_id)}
        if destination_type == "court_booking":
            if is_club:
                return "/club-portal/bookings", {}
            return "/player/courts", {"clubId": str(club_id)}
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Unsupported or incomplete promotional advertisement destination.",
        )

    async def _inspect_club_destination(
        self,
        club_id: UUID,
        destination_type: str | None,
        destination_id: UUID | None,
    ) -> tuple[bool, str | None, str | None]:
        """
        Verify whether `(destination_type, destination_id)` belongs to `club_id` and
        points to currently accessible/published club content.
        Returns `(is_available, destination_title, failure_reason)`.
        """
        if not destination_type:
            return False, None, "This promotion does not have a valid destination configured."

        norm_type = destination_type.strip().lower()
        if norm_type not in VALID_AD_DESTINATION_TYPES:
            return False, None, "Unsupported promotion destination type."

        if norm_type == "court_booking":
            court_exists = (
                await self.db.execute(
                    select(Court.id).where(
                        Court.club_id == club_id,
                        Court.status == CourtStatus.ACTIVE,
                    )
                )
            ).scalars().first()
            if not court_exists:
                return False, "Court Booking", "Court booking is not currently available at this club."
            return True, "Court Booking", None

        if not destination_id:
            return False, None, f"Please select a specific {norm_type.replace('_', ' ')} for this promotion."

        now = datetime.now(timezone.utc)

        if norm_type == "tournament":
            from sqlalchemy.orm import selectinload
            from app.services.competition_lifecycle import compute_tournament_lifecycle

            rec = (
                await self.db.execute(
                    select(Tournament)
                    .options(selectinload(Tournament.club))
                    .where(
                        Tournament.id == destination_id,
                        Tournament.club_id == club_id,
                    )
                )
            ).scalar_one_or_none()
            if not rec:
                return False, None, "This promoted tournament was not found at this club."
            lc = compute_tournament_lifecycle(
                rec,
                club_timezone=rec.club.timezone if getattr(rec, "club", None) else "UTC",
                now=now,
            )
            if lc.competition_status in ("completed", "cancelled", "draft"):
                return False, rec.name, "This promoted tournament is no longer active or has already ended."
            if getattr(rec, "visibility", TournamentVisibility.PUBLIC) == TournamentVisibility.PRIVATE:
                return False, rec.name, "This promoted tournament is private."
            return True, rec.name, None

        if norm_type == "league":
            from sqlalchemy.orm import selectinload
            from app.services.competition_lifecycle import compute_league_lifecycle

            rec = (
                await self.db.execute(
                    select(League)
                    .options(selectinload(League.club))
                    .where(
                        League.id == destination_id,
                        League.club_id == club_id,
                    )
                )
            ).scalar_one_or_none()
            if not rec:
                return False, None, "This promoted league was not found at this club."
            lc = compute_league_lifecycle(
                rec,
                club_timezone=rec.club.timezone if getattr(rec, "club", None) else "UTC",
                now=now,
            )
            if lc.competition_status in ("completed", "cancelled", "draft"):
                return False, rec.name, "This promoted league is no longer active or has already ended."
            return True, rec.name, None

        if norm_type == "event":
            rec = (
                await self.db.execute(
                    select(Event).where(
                        Event.id == destination_id,
                        Event.club_id == club_id,
                    )
                )
            ).scalar_one_or_none()
            if not rec:
                return False, None, "This promoted event was not found at this club."
            if rec.status != EventStatus.PUBLISHED:
                return False, rec.title, "This promoted event is unpublished or has been cancelled."
            if rec.end_at and self._to_utc(rec.end_at) < now:
                return False, rec.title, "This promoted event has already ended."
            if getattr(rec, "visibility", EventVisibility.PUBLIC) == EventVisibility.PRIVATE:
                return False, rec.title, "This promoted event is private."
            return True, rec.title, None

        if norm_type == "lesson":
            row = (
                await self.db.execute(
                    select(Lesson, LessonType)
                    .join(LessonType, Lesson.lesson_type_id == LessonType.id)
                    .where(
                        Lesson.id == destination_id,
                        Lesson.club_id == club_id,
                    )
                )
            ).first()
            if not row:
                return False, None, "This promoted lesson was not found at this club."
            rec, lt = row
            if rec.status != LessonStatus.PUBLISHED or not lt.is_active:
                return False, rec.title, "This promoted lesson is unpublished or has been cancelled."
            if rec.end_at and self._to_utc(rec.end_at) < now:
                return False, rec.title, "This promoted lesson has already ended."
            return True, rec.title, None

        if norm_type == "membership":
            rec = (
                await self.db.execute(
                    select(MembershipPlan).where(
                        MembershipPlan.id == destination_id,
                        MembershipPlan.club_id == club_id,
                    )
                )
            ).scalar_one_or_none()
            if not rec:
                return False, None, "This promoted membership plan was not found at this club."
            if rec.status != PlanStatus.ACTIVE:
                return False, rec.name, "This promoted membership plan is no longer active."
            return True, rec.name, None

        return False, None, "Unsupported promotion destination."

    async def _require_valid_club_destination(
        self,
        club_id: UUID,
        destination_type: str | None,
        destination_id: UUID | None,
    ) -> tuple[str, UUID | None, str]:
        if not destination_type:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Advertisement destination type is required.",
            )
        norm_type = destination_type.strip().lower()
        norm_id = None if norm_type == "court_booking" else destination_id
        ok, title, reason = await self._inspect_club_destination(
            club_id=club_id,
            destination_type=norm_type,
            destination_id=norm_id,
        )
        if not ok:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=reason or "Invalid or unavailable destination for this club.",
            )
        return norm_type, norm_id, title or norm_type.replace("_", " ").title()

    async def _to_slide_response(self, slide: ClubCarouselSlide) -> ClubCarouselSlideResponse:
        available, dest_title, _ = await self._inspect_club_destination(
            club_id=slide.club_id,
            destination_type=slide.destination_type,
            destination_id=slide.destination_id,
        )
        needs_update = not bool(slide.destination_type) or not available
        norm_audience = (
            slide.audience_scope
            if (slide.audience_scope or "").strip().lower() in VALID_CLUB_AD_AUDIENCES
            else "club_members"
        )
        return ClubCarouselSlideResponse(
            id=slide.id,
            club_id=slide.club_id,
            title=slide.title,
            subtitle=slide.subtitle,
            tag=slide.tag,
            image_url=slide.image_url,
            cta_text=None,
            cta_route=None,
            destination_type=slide.destination_type,
            destination_id=slide.destination_id,
            destination_title=dest_title,
            audience_scope=norm_audience,
            needs_destination_update=needs_update,
            destination_available=available,
            display_order=slide.display_order,
            is_active=slide.is_active,
            start_date=slide.start_date,
            end_date=slide.end_date,
            created_at=slide.created_at,
            updated_at=slide.updated_at,
        )

    async def get_club_destination_options(
        self,
        club_id: UUID,
        destination_type: str,
    ) -> list[AdDestinationOptionResponse]:
        """List eligible club-owned records selectable as an advertisement destination."""
        club = (await self.db.execute(select(Club).where(Club.id == club_id))).scalar_one_or_none()
        if not club:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Club not found")

        norm_type = (destination_type or "").strip().lower()
        if norm_type not in VALID_AD_DESTINATION_TYPES:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Unsupported destination_type '{destination_type}'",
            )

        if norm_type == "tournament":
            from sqlalchemy.orm import selectinload
            from app.services.competition_lifecycle import compute_tournament_lifecycle

            rows = (
                await self.db.execute(
                    select(Tournament)
                    .options(selectinload(Tournament.club))
                    .where(
                        Tournament.club_id == club_id,
                        Tournament.status.in_([
                            TournamentStatus.REGISTRATION_OPEN,
                            TournamentStatus.REGISTRATION_CLOSED,
                            TournamentStatus.IN_PROGRESS,
                        ]),
                    )
                    .order_by(Tournament.start_date.asc())
                )
            ).scalars().all()
            options_out: list[AdDestinationOptionResponse] = []
            for t in rows:
                if getattr(t, "visibility", TournamentVisibility.PUBLIC) == TournamentVisibility.PRIVATE:
                    continue
                lc = compute_tournament_lifecycle(
                    t, club_timezone=t.club.timezone if getattr(t, "club", None) else "UTC"
                )
                if lc.competition_status in ("completed", "cancelled", "draft"):
                    continue
                options_out.append(
                    AdDestinationOptionResponse(
                        id=t.id,
                        destination_type="tournament",
                        title=t.name,
                        subtitle=t.location_name or (t.start_date.strftime("%b %d, %Y") if t.start_date else None),
                        status_label=lc.registration_status_label if lc.competition_status == "upcoming" else lc.competition_status_label,
                        is_available=True,
                    )
                )
            return options_out

        if norm_type == "league":
            from sqlalchemy.orm import selectinload
            from app.services.competition_lifecycle import compute_league_lifecycle

            rows = (
                await self.db.execute(
                    select(League)
                    .options(selectinload(League.club))
                    .where(
                        League.club_id == club_id,
                        League.status.in_([
                            LeagueStatus.REGISTRATION_OPEN,
                            LeagueStatus.REGISTRATION_CLOSED,
                            LeagueStatus.IN_PROGRESS,
                            LeagueStatus.PLAYOFFS,
                        ]),
                    )
                    .order_by(League.created_at.desc())
                )
            ).scalars().all()
            league_opts: list[AdDestinationOptionResponse] = []
            for lg in rows:
                lc = compute_league_lifecycle(
                    lg, club_timezone=lg.club.timezone if getattr(lg, "club", None) else "UTC"
                )
                if lc.competition_status in ("completed", "cancelled", "draft"):
                    continue
                league_opts.append(
                    AdDestinationOptionResponse(
                        id=lg.id,
                        destination_type="league",
                        title=lg.name,
                        subtitle=f"{lg.number_of_weeks} Weeks League",
                        status_label=lc.registration_status_label if lc.competition_status == "upcoming" else lc.competition_status_label,
                        is_available=True,
                    )
                )
            return league_opts

        if norm_type == "event":
            rows = (
                await self.db.execute(
                    select(Event)
                    .where(
                        Event.club_id == club_id,
                        Event.status == EventStatus.PUBLISHED,
                    )
                    .order_by(Event.start_at.asc())
                )
            ).scalars().all()
            return [
                AdDestinationOptionResponse(
                    id=ev.id,
                    destination_type="event",
                    title=ev.title,
                    subtitle=ev.location or (ev.start_at.strftime("%b %d, %Y") if ev.start_at else None),
                    status_label="Published",
                    is_available=True,
                )
                for ev in rows
                if getattr(ev, "visibility", EventVisibility.PUBLIC) != EventVisibility.PRIVATE
            ]

        if norm_type == "lesson":
            rows = (
                await self.db.execute(
                    select(Lesson, LessonType)
                    .join(LessonType, Lesson.lesson_type_id == LessonType.id)
                    .where(
                        Lesson.club_id == club_id,
                        Lesson.status == LessonStatus.PUBLISHED,
                    )
                    .order_by(Lesson.start_at.asc())
                )
            ).all()
            return [
                AdDestinationOptionResponse(
                    id=ls.id,
                    destination_type="lesson",
                    title=ls.title,
                    subtitle=lt.name if lt else None,
                    status_label="Published",
                    is_available=True,
                )
                for ls, lt in rows
            ]

        if norm_type == "membership":
            rows = (
                await self.db.execute(
                    select(MembershipPlan)
                    .where(
                        MembershipPlan.club_id == club_id,
                        MembershipPlan.status == PlanStatus.ACTIVE,
                    )
                    .order_by(MembershipPlan.price.asc())
                )
            ).scalars().all()
            return [
                AdDestinationOptionResponse(
                    id=plan.id,
                    destination_type="membership",
                    title=plan.name,
                    subtitle=f"{plan.duration_unit.display_label} · ${plan.price}",
                    status_label="Active Plan",
                    is_available=True,
                )
                for plan in rows
            ]

        # court_booking
        active_courts_count = (
            await self.db.execute(
                select(func.count(Court.id)).where(
                    Court.club_id == club_id,
                    Court.status == CourtStatus.ACTIVE,
                )
            )
        ).scalar_one()
        return [
            AdDestinationOptionResponse(
                id=None,
                destination_type="court_booking",
                title="Club Court Booking",
                subtitle=(
                    f"{active_courts_count} active court(s) available"
                    if active_courts_count
                    else "No active courts currently available"
                ),
                status_label="Ready" if active_courts_count else "Unavailable",
                is_available=bool(active_courts_count),
            )
        ]

    # ─── Hero Carousel Slides / Club Promotional Ads ──────────────────────────

    async def get_carousel_slides(
        self,
        club_id: UUID,
        active_only: bool = True,
        current_user: User | None = None,
    ) -> list[ClubCarouselSlideResponse]:
        """
        Fetch promotional ads for a specific club, enforcing membership isolation:
        - Platform owners and active club staff may read active or draft slides.
        - Active non-expired player members of this club may read active scheduled slides only (when club is active).
        - Non-members or unauthenticated callers are rejected with 401/403.
        """
        if current_user is None:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Not authenticated",
            )

        club = (await self.db.execute(select(Club).where(Club.id == club_id))).scalar_one_or_none()
        if not club:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Club not found")

        now = datetime.now(timezone.utc)
        is_staff_or_admin = self._is_platform_owner(current_user) or await self._has_active_staff_membership(
            club_id=club_id,
            user_id=current_user.id,
        )

        if not is_staff_or_admin:
            is_member = await self._has_active_player_membership(
                club_id=club_id,
                user_id=current_user.id,
                now=now,
            )
            if not active_only:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Only club staff may view inactive or draft promotional advertisements",
                )
            if not club.is_active:
                if not is_member:
                    raise HTTPException(
                        status_code=status.HTTP_403_FORBIDDEN,
                        detail="Active club membership is required to view club promotional advertisements",
                    )
                return []

        query = (
            select(ClubCarouselSlide)
            .where(ClubCarouselSlide.club_id == club_id)
            .order_by(ClubCarouselSlide.display_order.asc(), ClubCarouselSlide.created_at.asc())
        )
        if active_only:
            query = query.where(
                ClubCarouselSlide.is_active.is_(True),
                or_(ClubCarouselSlide.start_date.is_(None), ClubCarouselSlide.start_date <= now),
                or_(ClubCarouselSlide.end_date.is_(None), ClubCarouselSlide.end_date >= now),
            )

        res = await self.db.execute(query)
        slides = res.scalars().all()
        if active_only:
            slides = [
                s
                for s in slides
                if self._is_within_schedule(s.is_active, s.start_date, s.end_date, now)
            ]

        if not is_staff_or_admin:
            is_member = await self._has_active_player_membership(
                club_id=club_id,
                user_id=current_user.id,
                now=now,
            )
            if not is_member:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Active club membership is required to view club promotional advertisements",
                )

        return [await self._to_slide_response(s) for s in slides]

    async def create_carousel_slide(
        self,
        club_id: UUID,
        payload: ClubCarouselSlideCreateRequest,
    ) -> ClubCarouselSlideResponse:
        """Create a new promotional ad for a club, validating club-owned destination binding."""
        club_check = await self.db.execute(select(Club.id).where(Club.id == club_id))
        if not club_check.scalar_one_or_none():
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Club not found")

        dest_type, dest_id, _ = await self._require_valid_club_destination(
            club_id=club_id,
            destination_type=payload.destination_type,
            destination_id=payload.destination_id,
        )

        # Determine default display_order if 0
        display_order = payload.display_order
        if display_order == 0:
            max_order_query = select(func.coalesce(func.max(ClubCarouselSlide.display_order), -1)).where(
                ClubCarouselSlide.club_id == club_id
            )
            max_order = (await self.db.execute(max_order_query)).scalar_one()
            display_order = max_order + 1

        slide = ClubCarouselSlide(
            club_id=club_id,
            title=payload.title,
            subtitle=payload.subtitle,
            tag=payload.tag,
            image_url=payload.image_url,
            cta_text=None,
            cta_route=None,
            destination_type=dest_type,
            destination_id=dest_id,
            audience_scope="club_members",
            display_order=display_order,
            is_active=payload.is_active,
            start_date=payload.start_date,
            end_date=payload.end_date,
        )
        self.db.add(slide)
        await self.db.commit()
        await self.db.refresh(slide)
        await self._broadcast_ad_update(club_id)
        return await self._to_slide_response(slide)

    async def _broadcast_ad_update(self, club_id: UUID | None = None, *, is_global: bool = False) -> None:
        try:
            from app.core.events import EventType, dispatch_event
            await dispatch_event(
                event_type=EventType.PROMOTIONAL_AD_UPDATED,
                data={"is_global": is_global, "club_id": str(club_id) if club_id else None},
                club_id=None if is_global else club_id,
            )
        except Exception:
            pass

    async def get_universal_promotional_ads(
        self,
        current_user: User | None = None,
    ) -> list[UniversalPromotionalAdResponse]:
        """
        Retrieve eligible promotional ads for the authenticated player's Home carousel:
        1. Eligible global platform ads explicitly targeted to players (if any).
        2. Club-specific promotional ads ONLY from active clubs where the authenticated
           player holds an ACTIVE, non-expired ClubPlayerMembership.
        Never exposes club-specific ads from non-member clubs, suspended clubs,
        inactive/expired memberships, or unscheduled/expired campaigns.
        """
        if current_user is None:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Not authenticated",
            )

        now = datetime.now(timezone.utc)
        seen_keys: set[tuple[str, UUID]] = set()
        results: list[UniversalPromotionalAdResponse] = []

        # 1. Global Platform Promotional Ads (explicitly scoped & allowlist-validated)
        global_stmt = (
            select(PlatformPromotionalAd)
            .where(
                PlatformPromotionalAd.is_active.is_(True),
                PlatformPromotionalAd.target_audience.in_(VALID_GLOBAL_AD_AUDIENCES),
                or_(PlatformPromotionalAd.start_date.is_(None), PlatformPromotionalAd.start_date <= now),
                or_(PlatformPromotionalAd.end_date.is_(None), PlatformPromotionalAd.end_date >= now),
            )
            .order_by(PlatformPromotionalAd.display_order.asc(), PlatformPromotionalAd.created_at.desc())
        )
        global_ads = (await self.db.execute(global_stmt)).scalars().all()
        for gad in global_ads:
            norm_audience = (gad.target_audience or "").strip().lower()
            if norm_audience not in VALID_GLOBAL_AD_AUDIENCES:
                continue
            if not self._is_within_schedule(gad.is_active, gad.start_date, gad.end_date, now):
                continue
            key = ("global", gad.id)
            if key in seen_keys:
                continue
            seen_keys.add(key)
            results.append(
                UniversalPromotionalAdResponse(
                    id=gad.id,
                    club_id=None,
                    club_name=None,
                    club_logo_url=None,
                    is_global=True,
                    title=gad.title,
                    subtitle=gad.subtitle,
                    tag=gad.tag,
                    image_url=gad.image_url,
                    cta_text=gad.cta_text,
                    cta_route=gad.cta_route,
                    display_order=gad.display_order,
                    is_active=gad.is_active,
                    start_date=gad.start_date,
                    end_date=gad.end_date,
                    created_at=gad.created_at,
                )
            )

        # 2. Eligible Active Player Club Memberships (strict backend verification)
        mem_stmt = (
            select(ClubPlayerMembership)
            .join(Club, Club.id == ClubPlayerMembership.club_id)
            .where(
                ClubPlayerMembership.user_id == current_user.id,
                ClubPlayerMembership.status == PlayerMembershipStatus.ACTIVE,
                Club.is_active.is_(True),
                or_(
                    ClubPlayerMembership.expires_at.is_(None),
                    ClubPlayerMembership.expires_at >= now,
                ),
            )
        )
        memberships = (await self.db.execute(mem_stmt)).scalars().all()
        eligible_club_ids: set[UUID] = set()
        for mem in memberships:
            if mem.status != PlayerMembershipStatus.ACTIVE:
                continue
            exp_utc = self._to_utc(mem.expires_at)
            if exp_utc is not None and exp_utc < now:
                continue
            eligible_club_ids.add(mem.club_id)

        # 3. Club-specific promotional ads strictly scoped to clubs where this player is an active member
        if not eligible_club_ids:
            return results

        club_ads_stmt = (
            select(
                ClubCarouselSlide,
                Club.name.label("club_name"),
                Club.logo_url.label("club_logo_url"),
            )
            .join(Club, Club.id == ClubCarouselSlide.club_id)
            .where(
                ClubCarouselSlide.club_id.in_(eligible_club_ids),
                Club.is_active.is_(True),
                ClubCarouselSlide.is_active.is_(True),
                or_(ClubCarouselSlide.start_date.is_(None), ClubCarouselSlide.start_date <= now),
                or_(ClubCarouselSlide.end_date.is_(None), ClubCarouselSlide.end_date >= now),
            )
            .order_by(ClubCarouselSlide.display_order.asc(), ClubCarouselSlide.created_at.desc())
        )
        rows = (await self.db.execute(club_ads_stmt)).all()

        # Group by club and interleave round-robin so multi-club members see rotated ads fairly
        club_queues: dict[UUID, list[UniversalPromotionalAdResponse]] = {}
        club_order: list[UUID] = []
        for slide, club_name, club_logo_url in rows:
            if not slide.club_id or slide.club_id not in eligible_club_ids:
                continue
            if not self._is_within_schedule(slide.is_active, slide.start_date, slide.end_date, now):
                continue
            key = ("club", slide.id)
            if key in seen_keys:
                continue
            seen_keys.add(key)

            dest_avail, dest_title, _ = await self._inspect_club_destination(
                club_id=slide.club_id,
                destination_type=slide.destination_type,
                destination_id=slide.destination_id,
            )
            needs_update = not bool(slide.destination_type) or not dest_avail
            if needs_update:
                continue

            if slide.club_id not in club_queues:
                club_queues[slide.club_id] = []
                club_order.append(slide.club_id)
            club_queues[slide.club_id].append(
                UniversalPromotionalAdResponse(
                    id=slide.id,
                    club_id=slide.club_id,
                    club_name=club_name,
                    club_logo_url=club_logo_url,
                    is_global=False,
                    title=slide.title,
                    subtitle=slide.subtitle,
                    tag=slide.tag,
                    image_url=slide.image_url,
                    cta_text=None,
                    cta_route=None,
                    destination_type=slide.destination_type,
                    destination_id=slide.destination_id,
                    destination_title=dest_title,
                    audience_scope="club_members",
                    needs_destination_update=needs_update,
                    destination_available=dest_avail,
                    display_order=slide.display_order,
                    is_active=slide.is_active,
                    start_date=slide.start_date,
                    end_date=slide.end_date,
                    created_at=slide.created_at,
                )
            )

        max_depth = max((len(q) for q in club_queues.values()), default=0)
        for idx in range(max_depth):
            for cid in club_order:
                q = club_queues[cid]
                if idx < len(q):
                    results.append(q[idx])

        return results

    async def resolve_promotional_ad_destination(
        self,
        ad_id: UUID,
        current_user: User | None = None,
        portal: str = "player",
    ) -> ResolvedAdDestinationResponse:
        """
        Click-time backend verification for any promotional advertisement:
        1. Re-verifies caller authentication, campaign active/schedule, club active status, and audience membership.
        2. Re-verifies destination record still exists, belongs to the owning club, and is accessible.
        3. Returns the canonical route + params, or valid=False with a clear user message.
        """
        if current_user is None:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Not authenticated")

        now = datetime.now(timezone.utc)
        norm_portal = (portal or "player").strip().lower()

        # Check club-specific promotional ad first
        row = (
            await self.db.execute(
                select(ClubCarouselSlide, Club)
                .join(Club, Club.id == ClubCarouselSlide.club_id)
                .where(ClubCarouselSlide.id == ad_id)
            )
        ).first()

        if row:
            slide, club = row
            is_staff = self._is_platform_owner(current_user) or await self._has_active_staff_membership(
                club_id=slide.club_id,
                user_id=current_user.id,
            )

            if norm_portal == "club":
                if not club.is_active:
                    return ResolvedAdDestinationResponse(
                        ad_id=ad_id,
                        valid=False,
                        club_id=slide.club_id,
                        club_name=club.name,
                        reason="This club is currently inactive or suspended.",
                    )
                if not is_staff:
                    return ResolvedAdDestinationResponse(
                        ad_id=ad_id,
                        valid=False,
                        club_id=slide.club_id,
                        club_name=club.name,
                        reason="You do not have staff access to open this club promotion.",
                    )
            else:
                if not club.is_active:
                    return ResolvedAdDestinationResponse(
                        ad_id=ad_id,
                        valid=False,
                        club_id=slide.club_id,
                        club_name=club.name,
                        reason="This club is currently inactive or unavailable.",
                    )
                if not self._is_within_schedule(slide.is_active, slide.start_date, slide.end_date, now):
                    return ResolvedAdDestinationResponse(
                        ad_id=ad_id,
                        valid=False,
                        club_id=slide.club_id,
                        club_name=club.name,
                        reason="This promotion has ended or is no longer active.",
                    )
                is_member = await self._has_active_player_membership(
                    club_id=slide.club_id,
                    user_id=current_user.id,
                    now=now,
                )
                if not is_member:
                    return ResolvedAdDestinationResponse(
                        ad_id=ad_id,
                        valid=False,
                        club_id=slide.club_id,
                        club_name=club.name,
                        reason="Active membership in this club is required to open this promotion.",
                    )

            ok, dest_title, failure_reason = await self._inspect_club_destination(
                club_id=slide.club_id,
                destination_type=slide.destination_type,
                destination_id=slide.destination_id,
            )
            if not ok or not slide.destination_type:
                return ResolvedAdDestinationResponse(
                    ad_id=ad_id,
                    valid=False,
                    club_id=slide.club_id,
                    club_name=club.name,
                    destination_type=slide.destination_type,
                    destination_id=slide.destination_id,
                    destination_title=dest_title,
                    reason=failure_reason or "The promoted content is no longer available.",
                )

            target_route, target_params = self._build_portal_route(
                destination_type=slide.destination_type,
                destination_id=slide.destination_id,
                club_id=slide.club_id,
                portal=norm_portal,
            )
            return ResolvedAdDestinationResponse(
                ad_id=ad_id,
                valid=True,
                club_id=slide.club_id,
                club_name=club.name,
                is_global=False,
                destination_type=slide.destination_type,
                destination_id=slide.destination_id,
                destination_title=dest_title,
                target_route=target_route,
                target_params=target_params,
            )

        # Fallback: check global platform promotional ad
        gad = (
            await self.db.execute(
                select(PlatformPromotionalAd).where(PlatformPromotionalAd.id == ad_id)
            )
        ).scalar_one_or_none()
        if gad:
            if (
                (gad.target_audience or "").strip().lower() not in VALID_GLOBAL_AD_AUDIENCES
                or not self._is_within_schedule(gad.is_active, gad.start_date, gad.end_date, now)
            ):
                return ResolvedAdDestinationResponse(
                    ad_id=ad_id,
                    valid=False,
                    is_global=True,
                    reason="This global promotion is no longer active.",
                )
            route = gad.cta_route or "/player/tournaments"
            return ResolvedAdDestinationResponse(
                ad_id=ad_id,
                valid=True,
                is_global=True,
                target_route=route,
                target_params={},
            )

        return ResolvedAdDestinationResponse(
            ad_id=ad_id,
            valid=False,
            reason="This promotional advertisement could not be found or has been removed.",
        )

    # ─── Platform Admin Global Promotional Ads CRUD ───────────────────────────

    async def list_platform_promotional_ads(self) -> list[PlatformPromotionalAdResponse]:
        stmt = select(PlatformPromotionalAd).order_by(
            PlatformPromotionalAd.display_order.asc(),
            PlatformPromotionalAd.created_at.desc(),
        )
        ads = (await self.db.execute(stmt)).scalars().all()
        return [PlatformPromotionalAdResponse.model_validate(a) for a in ads]

    async def create_platform_promotional_ad(
        self,
        payload: PlatformPromotionalAdCreateRequest,
        admin_user_id: UUID,
    ) -> PlatformPromotionalAdResponse:
        ad = PlatformPromotionalAd(
            title=payload.title,
            subtitle=payload.subtitle,
            tag=payload.tag,
            image_url=payload.image_url,
            cta_text=payload.cta_text,
            cta_route=payload.cta_route,
            target_audience=payload.target_audience,
            display_order=payload.display_order,
            is_active=payload.is_active,
            start_date=payload.start_date,
            end_date=payload.end_date,
            created_by_id=admin_user_id,
        )
        self.db.add(ad)
        await self.db.commit()
        await self.db.refresh(ad)
        await self._broadcast_ad_update(None, is_global=True)
        return PlatformPromotionalAdResponse.model_validate(ad)

    async def update_platform_promotional_ad(
        self,
        ad_id: UUID,
        payload: PlatformPromotionalAdUpdateRequest,
    ) -> PlatformPromotionalAdResponse:
        stmt = select(PlatformPromotionalAd).where(PlatformPromotionalAd.id == ad_id)
        ad = (await self.db.execute(stmt)).scalar_one_or_none()
        if not ad:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Global promotional ad not found")
        for k, v in payload.model_dump(exclude_unset=True).items():
            setattr(ad, k, v)
        await self.db.commit()
        await self.db.refresh(ad)
        await self._broadcast_ad_update(None, is_global=True)
        return PlatformPromotionalAdResponse.model_validate(ad)

    async def delete_platform_promotional_ad(self, ad_id: UUID) -> None:
        stmt = select(PlatformPromotionalAd).where(PlatformPromotionalAd.id == ad_id)
        ad = (await self.db.execute(stmt)).scalar_one_or_none()
        if not ad:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Global promotional ad not found")
        await self.db.delete(ad)
        await self.db.commit()
        await self._broadcast_ad_update(None, is_global=True)

    async def update_carousel_slide(
        self,
        club_id: UUID,
        slide_id: UUID,
        payload: ClubCarouselSlideUpdateRequest,
    ) -> ClubCarouselSlideResponse:
        """Update an existing promotional ad, re-validating club destination ownership when modified."""
        stmt = select(ClubCarouselSlide).where(
            ClubCarouselSlide.id == slide_id,
            ClubCarouselSlide.club_id == club_id,
        )
        res = await self.db.execute(stmt)
        slide = res.scalar_one_or_none()
        if not slide:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Carousel slide not found")

        update_dict = payload.model_dump(exclude_unset=True)
        # Disallow manual arbitrary routes/CTAs and non-member visibility from update payloads
        update_dict.pop("cta_text", None)
        update_dict.pop("cta_route", None)
        if "audience_scope" in update_dict:
            update_dict["audience_scope"] = "club_members"

        dest_changed = "destination_type" in update_dict or "destination_id" in update_dict
        if dest_changed:
            new_type = update_dict.get("destination_type", slide.destination_type)
            new_id = (
                None
                if new_type == "court_booking"
                else update_dict.get("destination_id", slide.destination_id)
            )
            dest_type, dest_id, _ = await self._require_valid_club_destination(
                club_id=club_id,
                destination_type=new_type,
                destination_id=new_id,
            )
            update_dict["destination_type"] = dest_type
            update_dict["destination_id"] = dest_id
            update_dict["cta_route"] = None
            update_dict["cta_text"] = None

        for k, v in update_dict.items():
            setattr(slide, k, v)

        await self.db.commit()
        await self.db.refresh(slide)
        await self._broadcast_ad_update(club_id)
        return await self._to_slide_response(slide)

    async def delete_carousel_slide(
        self,
        club_id: UUID,
        slide_id: UUID,
    ) -> None:
        """Delete a carousel slide."""
        stmt = select(ClubCarouselSlide).where(
            ClubCarouselSlide.id == slide_id,
            ClubCarouselSlide.club_id == club_id,
        )
        res = await self.db.execute(stmt)
        slide = res.scalar_one_or_none()
        if not slide:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Carousel slide not found")

        await self.db.delete(slide)
        await self.db.commit()
        await self._broadcast_ad_update(club_id)

    async def reorder_carousel_slides(
        self,
        club_id: UUID,
        slide_ids: list[UUID],
    ) -> list[ClubCarouselSlideResponse]:
        """Update display order for slides within a club."""
        stmt = select(ClubCarouselSlide).where(ClubCarouselSlide.club_id == club_id)
        res = await self.db.execute(stmt)
        existing_slides = {s.id: s for s in res.scalars().all()}

        for order, slide_id in enumerate(slide_ids):
            if slide_id in existing_slides:
                existing_slides[slide_id].display_order = order

        await self.db.commit()
        await self._broadcast_ad_update(club_id)
        reordered = (
            await self.db.execute(
                select(ClubCarouselSlide)
                .where(ClubCarouselSlide.club_id == club_id)
                .order_by(ClubCarouselSlide.display_order.asc(), ClubCarouselSlide.created_at.asc())
            )
        ).scalars().all()
        return [await self._to_slide_response(s) for s in reordered]

    # ─── Centralized Image Upload ─────────────────────────────────────────────

    async def upload_file(
        self,
        club_id: UUID,
        uploaded_by_user_id: UUID,
        file: UploadFile,
        asset_type: str,
        entity_type: str | None = None,
        entity_id: UUID | None = None,
    ) -> MediaUploadResponse:
        """
        Validate, process, and persist an uploaded image file for a club.
        """
        club_check = await self.db.execute(select(Club.id).where(Club.id == club_id))
        if not club_check.scalar_one_or_none():
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Club not found")

        # Verify entity belongs to this club if specified
        effective_entity_type = entity_type or asset_type
        if entity_id:
            await self._verify_entity_ownership(club_id, effective_entity_type, entity_id)

        max_bytes = await self.storage.get_max_upload_size_bytes()
        raw_bytes = await self.storage.read_upload_limited(file, max_size_bytes=max_bytes)
        category = asset_type.replace("_", "-")

        public_url, media_asset = await self.storage.store_image(
            raw_bytes=raw_bytes,
            category=category,
            club_id=club_id,
            uploaded_by_user_id=uploaded_by_user_id,
            asset_type=asset_type,
            entity_type=entity_type,
            entity_id=entity_id,
            original_filename=file.filename,
        )

        await self.db.commit()
        await self.db.refresh(media_asset)

        return MediaUploadResponse(
            asset_id=media_asset.id,
            public_url=public_url,
            asset_type=asset_type,
            width=media_asset.width,
            height=media_asset.height,
            file_size_bytes=media_asset.file_size_bytes,
        )

    async def _verify_entity_ownership(
        self,
        club_id: UUID,
        entity_type: str,
        entity_id: UUID,
    ) -> None:
        """
        Verify that an entity referenced by entity_id belongs to the target club.
        Rejects cross-club uploads server-side.
        """
        clean_type = entity_type.lower().strip()
        if clean_type in ("court", "court_photo", "court_image"):
            stmt = select(Court.id).where(Court.id == entity_id, Court.club_id == club_id)
            res = await self.db.execute(stmt)
            if not res.scalar_one_or_none():
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Court not found in this club",
                )
        elif clean_type in ("tournament", "tournament_banner"):
            stmt = select(Tournament.id).where(Tournament.id == entity_id, Tournament.club_id == club_id)
            res = await self.db.execute(stmt)
            if not res.scalar_one_or_none():
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Tournament not found in this club",
                )
        elif clean_type in ("league", "league_banner"):
            stmt = select(League.id).where(League.id == entity_id, League.club_id == club_id)
            res = await self.db.execute(stmt)
            if not res.scalar_one_or_none():
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="League not found in this club",
                )
        elif clean_type in ("event", "event_cover"):
            stmt = select(Event.id).where(Event.id == entity_id, Event.club_id == club_id)
            res = await self.db.execute(stmt)
            if not res.scalar_one_or_none():
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Event not found in this club",
                )
        elif clean_type in ("lesson", "lesson_image"):
            stmt = select(Lesson.id).where(Lesson.id == entity_id, Lesson.club_id == club_id)
            res = await self.db.execute(stmt)
            if not res.scalar_one_or_none():
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Lesson not found in this club",
                )
        elif clean_type in ("lesson_type", "lesson_type_image"):
            stmt = select(LessonType.id).where(LessonType.id == entity_id, LessonType.club_id == club_id)
            res = await self.db.execute(stmt)
            if not res.scalar_one_or_none():
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Lesson type not found in this club",
                )
        elif clean_type in (
            "club",
            "club_logo",
            "club_cover",
            "logo",
            "cover",
            "branding",
            "owner_banner",
            "default_tournament_round_robin",
            "default_tournament_scramble",
            "default_tournament_pool_play",
            "default_tournament_bracket",
            "default_league_banner",
            "default_event_banner",
            "default_lesson_banner",
        ):
            if entity_id != club_id:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Club entity ID mismatch",
                )

    # ─── Entity Image Management ──────────────────────────────────────────────

    async def update_tournament_image(
        self,
        club_id: UUID,
        tournament_id: UUID,
        image_url: str | None,
    ) -> Tournament:
        """Update or reset a tournament's banner image with club ownership validation."""
        stmt = select(Tournament).where(
            Tournament.id == tournament_id,
            Tournament.club_id == club_id,
        )
        res = await self.db.execute(stmt)
        tournament = res.scalar_one_or_none()
        if not tournament:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Tournament not found in this club",
            )
        tournament.banner_image_url = image_url
        await self.db.commit()
        await self.db.refresh(tournament)
        return tournament

    async def update_league_image(
        self,
        club_id: UUID,
        league_id: UUID,
        image_url: str | None,
    ) -> League:
        """Update or reset a league's banner image with club ownership validation."""
        stmt = select(League).where(
            League.id == league_id,
            League.club_id == club_id,
        )
        res = await self.db.execute(stmt)
        league = res.scalar_one_or_none()
        if not league:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="League not found in this club",
            )
        league.banner_image_url = image_url
        await self.db.commit()
        await self.db.refresh(league)
        return league

    async def update_event_image(
        self,
        club_id: UUID,
        event_id: UUID,
        image_url: str | None,
    ) -> Event:
        """Update or reset an event's cover image with club ownership validation."""
        stmt = select(Event).where(
            Event.id == event_id,
            Event.club_id == club_id,
        )
        res = await self.db.execute(stmt)
        event = res.scalar_one_or_none()
        if not event:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Event not found in this club",
            )
        event.cover_image_url = image_url
        await self.db.commit()
        await self.db.refresh(event)
        return event

    async def update_court_image(
        self,
        club_id: UUID,
        court_id: UUID,
        image_url: str | None,
    ) -> Court:
        """Update or reset a court's photo image with club ownership validation."""
        stmt = select(Court).where(
            Court.id == court_id,
            Court.club_id == club_id,
        )
        res = await self.db.execute(stmt)
        court = res.scalar_one_or_none()
        if not court:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Court not found in this club",
            )
        old_photo_url = court.photo_url
        court.photo_url = image_url
        await self.db.commit()
        await self.db.refresh(court)

        if old_photo_url and old_photo_url != image_url:
            try:
                await self.storage.cleanup_unreferenced_by_url(old_photo_url, club_id)
            except Exception:
                pass

        return court

    async def update_lesson_image(
        self,
        club_id: UUID,
        lesson_id: UUID,
        image_url: str | None,
    ) -> Lesson:
        """Update or reset a lesson's image with club ownership validation."""
        stmt = select(Lesson).where(
            Lesson.id == lesson_id,
            Lesson.club_id == club_id,
        )
        res = await self.db.execute(stmt)
        lesson = res.scalar_one_or_none()
        if not lesson:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Lesson not found in this club",
            )
        lesson.image_url = image_url
        await self.db.commit()
        await self.db.refresh(lesson)
        return lesson

    async def update_lesson_type_image(
        self,
        club_id: UUID,
        lesson_type_id: UUID,
        image_url: str | None,
    ) -> LessonType:
        """Update or reset a lesson type template's image with club ownership validation."""
        stmt = select(LessonType).where(
            LessonType.id == lesson_type_id,
            LessonType.club_id == club_id,
        )
        res = await self.db.execute(stmt)
        lesson_type = res.scalar_one_or_none()
        if not lesson_type:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Lesson type not found in this club",
            )
        lesson_type.image_url = image_url
        await self.db.commit()
        await self.db.refresh(lesson_type)
        return lesson_type
