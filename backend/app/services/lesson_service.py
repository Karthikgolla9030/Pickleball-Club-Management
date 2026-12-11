"""
Aught2 Pickleball — Lesson Service (Phase 15)

Business logic layer for:
  - Coach personnel management (create, update, deactivate, reactivate)
  - LessonType configuration templates
  - Lesson scheduling, validation, and lifecycle state transitions
  - Coach and Court scheduling conflict prevention (HTTP 409)
  - Concurrency-safe player registration & capacity enforcement
  - Attendance tracking (attended, no_show)
  - Strict tenant isolation and centralized RBAC
"""
from __future__ import annotations

from datetime import datetime, timezone
from decimal import Decimal
from typing import Any
import uuid
from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy import inspect as sa_inspect, select
from sqlalchemy.orm import selectinload
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.club import Club
from app.models.club_player_membership import ClubPlayerMembership, PlayerMembershipStatus
from app.models.court import Court, CourtStatus
from app.models.lesson import (
    Coach,
    Lesson,
    LessonRegistration,
    LessonRegistrationStatus,
    LessonStatus,
    LessonType,
)
from app.models.payment import Payment, PaymentMethod, PaymentPurpose, PaymentStatus
from app.models.user import User
from app.repositories.booking_repository import BookingRepository
from app.repositories.club_player_membership_repository import ClubPlayerMembershipRepository
from app.repositories.club_repository import ClubRepository
from app.repositories.lesson_repository import (
    CoachRepository,
    LessonRegistrationRepository,
    LessonRepository,
    LessonTypeRepository,
)
from app.repositories.payment_repository import PaymentRepository
from app.schemas.lesson import (
    CoachCreateRequest,
    CoachResponse,
    CoachUpdateRequest,
    LessonCreateRequest,
    LessonDetailResponse,
    LessonRegistrationResponse,
    LessonResponse,
    LessonTypeCreateRequest,
    LessonTypeResponse,
    LessonTypeUpdateRequest,
    LessonUpdateRequest,
    PlayerLessonDetailResponse,
)
from app.core.events import EventType, dispatch_event
from app.services.notification_service import NotificationService


def _ensure_utc(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt.astimezone(timezone.utc)


class LessonService:
    ALLOWED_TRANSITIONS: dict[LessonStatus, set[LessonStatus]] = {
        LessonStatus.DRAFT: {LessonStatus.PUBLISHED, LessonStatus.CANCELLED},
        LessonStatus.PUBLISHED: {LessonStatus.COMPLETED, LessonStatus.CANCELLED},
        LessonStatus.COMPLETED: set(),  # terminal
        LessonStatus.CANCELLED: set(),  # terminal
    }

    def __init__(self, db: AsyncSession) -> None:
        self.db = db
        self.coach_repo = CoachRepository(db)
        self.lesson_type_repo = LessonTypeRepository(db)
        self.lesson_repo = LessonRepository(db)
        self.registration_repo = LessonRegistrationRepository(db)
        self.booking_repo = BookingRepository(db)
        self.cpm_repo = ClubPlayerMembershipRepository(db)
        self.club_repo = ClubRepository(db)
        self.payment_repo = PaymentRepository(db)

    # ─── Coach Management ─────────────────────────────────────────────────────

    async def create_coach(
        self,
        club_id: UUID,
        payload: CoachCreateRequest,
    ) -> CoachResponse:
        # Validate optional user_id belongs to a user
        if payload.user_id:
            user = await self.db.get(User, payload.user_id)
            if not user:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Linked user account not found",
                )

        coach = await self.coach_repo.create(
            club_id=club_id,
            name=payload.name,
            bio=payload.bio,
            specialization=payload.specialization,
            phone=payload.phone,
            email=payload.email,
            user_id=payload.user_id,
        )
        return CoachResponse.model_validate(coach)

    async def get_coach(self, coach_id: UUID, club_id: UUID) -> CoachResponse:
        coach = await self.coach_repo.get_by_id(coach_id, club_id=club_id)
        if not coach:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Coach not found",
            )
        return CoachResponse.model_validate(coach)

    async def list_coaches(
        self,
        club_id: UUID,
        is_active: bool | None = None,
    ) -> list[CoachResponse]:
        coaches = await self.coach_repo.list_by_club(club_id=club_id, is_active=is_active)
        return [CoachResponse.model_validate(c) for c in coaches]

    async def update_coach(
        self,
        coach_id: UUID,
        club_id: UUID,
        payload: CoachUpdateRequest,
    ) -> CoachResponse:
        coach = await self.coach_repo.get_by_id(coach_id, club_id=club_id)
        if not coach:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Coach not found",
            )

        if payload.user_id is not None:
            user = await self.db.get(User, payload.user_id)
            if not user:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Linked user account not found",
                )
            coach.user_id = payload.user_id

        if payload.name is not None:
            coach.name = payload.name
        if payload.bio is not None:
            coach.bio = payload.bio
        if payload.specialization is not None:
            coach.specialization = payload.specialization
        if payload.phone is not None:
            coach.phone = payload.phone
        if payload.email is not None:
            coach.email = payload.email

        coach = await self.coach_repo.update(coach)
        return CoachResponse.model_validate(coach)

    async def deactivate_coach(self, coach_id: UUID, club_id: UUID) -> CoachResponse:
        coach = await self.coach_repo.get_by_id(coach_id, club_id=club_id)
        if not coach:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Coach not found",
            )
        coach.is_active = False
        coach = await self.coach_repo.update(coach)
        return CoachResponse.model_validate(coach)

    async def reactivate_coach(self, coach_id: UUID, club_id: UUID) -> CoachResponse:
        coach = await self.coach_repo.get_by_id(coach_id, club_id=club_id)
        if not coach:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Coach not found",
            )
        coach.is_active = True
        coach = await self.coach_repo.update(coach)
        return CoachResponse.model_validate(coach)

    # ─── Lesson Type Management ───────────────────────────────────────────────

    async def create_lesson_type(
        self,
        club_id: UUID,
        payload: LessonTypeCreateRequest,
    ) -> LessonTypeResponse:
        default_capacity = payload.default_capacity
        if payload.is_private and default_capacity is None:
            default_capacity = 1

        lesson_type = await self.lesson_type_repo.create(
            club_id=club_id,
            name=payload.name,
            description=payload.description,
            duration_minutes=payload.duration_minutes,
            default_capacity=default_capacity,
            default_price=payload.default_price,
            currency=payload.currency,
            is_private=payload.is_private,
            image_url=payload.image_url,
        )
        return LessonTypeResponse.model_validate(lesson_type)

    async def get_lesson_type(self, lesson_type_id: UUID, club_id: UUID) -> LessonTypeResponse:
        lt = await self.lesson_type_repo.get_by_id(lesson_type_id, club_id=club_id)
        if not lt:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Lesson type not found",
            )
        return LessonTypeResponse.model_validate(lt)

    STANDARD_LESSON_TYPES: list[dict[str, Any]] = [
        {
            "name": "Beginner Fundamentals",
            "description": "Master the basics: paddle grip, dinking, serve & return rules.",
            "duration_minutes": 60,
            "default_capacity": 4,
            "default_price": Decimal("35.00"),
            "currency": "USD",
            "is_private": False,
        },
        {
            "name": "Intermediate Skills",
            "description": "Third-shot drops, kitchen play transition, and reset defense.",
            "duration_minutes": 60,
            "default_capacity": 4,
            "default_price": Decimal("45.00"),
            "currency": "USD",
            "is_private": False,
        },
        {
            "name": "Private Coaching",
            "description": "1-on-1 personalized technical feedback, video analysis, and target drills.",
            "duration_minutes": 60,
            "default_capacity": 1,
            "default_price": Decimal("75.00"),
            "currency": "USD",
            "is_private": True,
        },
        {
            "name": "Doubles Strategy",
            "description": "Stacking, switching, poaching, and target placement in doubles play.",
            "duration_minutes": 90,
            "default_capacity": 8,
            "default_price": Decimal("40.00"),
            "currency": "USD",
            "is_private": False,
        },
    ]

    async def list_lesson_types(
        self,
        club_id: UUID,
        is_active: bool | None = None,
    ) -> list[LessonTypeResponse]:
        types = await self.lesson_type_repo.list_by_club(club_id=club_id, is_active=is_active)
        return [LessonTypeResponse.model_validate(lt) for lt in types]

    async def seed_default_lesson_types(
        self,
        club_id: UUID,
    ) -> list[LessonTypeResponse]:
        club = await self.db.get(Club, club_id)
        if not club:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Club not found",
            )

        existing = await self.lesson_type_repo.list_by_club(club_id=club_id)
        existing_names = {lt.name.strip().lower() for lt in existing}

        created = []
        for template in self.STANDARD_LESSON_TYPES:
            if template["name"].strip().lower() not in existing_names:
                lt = await self.lesson_type_repo.create(
                    club_id=club_id,
                    name=template["name"],
                    description=template["description"],
                    duration_minutes=template["duration_minutes"],
                    default_capacity=template["default_capacity"],
                    default_price=template["default_price"],
                    currency=template["currency"],
                    is_private=template["is_private"],
                )
                created.append(lt)

        if created:
            await self.db.commit()
            for lt in created:
                await self.db.refresh(lt)

        all_types = await self.lesson_type_repo.list_by_club(club_id=club_id)
        return [LessonTypeResponse.model_validate(lt) for lt in all_types]

    async def update_lesson_type(
        self,
        lesson_type_id: UUID,
        club_id: UUID,
        payload: LessonTypeUpdateRequest,
    ) -> LessonTypeResponse:
        lt = await self.lesson_type_repo.get_by_id(lesson_type_id, club_id=club_id)
        if not lt:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Lesson type not found",
            )

        if payload.name is not None:
            lt.name = payload.name
        if payload.description is not None:
            lt.description = payload.description
        if payload.duration_minutes is not None:
            lt.duration_minutes = payload.duration_minutes
        if payload.default_capacity is not None:
            lt.default_capacity = payload.default_capacity
        if payload.default_price is not None:
            lt.default_price = payload.default_price
        if payload.currency is not None:
            lt.currency = payload.currency
        if payload.is_private is not None:
            lt.is_private = payload.is_private
            if payload.is_private and lt.default_capacity is None:
                lt.default_capacity = 1
        if "image_url" in payload.model_fields_set:
            lt.image_url = payload.image_url

        lt = await self.lesson_type_repo.update(lt)
        return LessonTypeResponse.model_validate(lt)

    async def deactivate_lesson_type(self, lesson_type_id: UUID, club_id: UUID) -> LessonTypeResponse:
        lt = await self.lesson_type_repo.get_by_id(lesson_type_id, club_id=club_id)
        if not lt:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Lesson type not found",
            )
        lt.is_active = False
        lt = await self.lesson_type_repo.update(lt)
        return LessonTypeResponse.model_validate(lt)

    async def reactivate_lesson_type(self, lesson_type_id: UUID, club_id: UUID) -> LessonTypeResponse:
        lt = await self.lesson_type_repo.get_by_id(lesson_type_id, club_id=club_id)
        if not lt:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Lesson type not found",
            )
        lt.is_active = True
        lt = await self.lesson_type_repo.update(lt)
        return LessonTypeResponse.model_validate(lt)

    # ─── Lesson Management ────────────────────────────────────────────────────

    async def create_lesson(
        self,
        club_id: UUID,
        payload: LessonCreateRequest,
        created_by_user_id: UUID | None = None,
    ) -> LessonDetailResponse:
        # 1. Validate lesson type
        lesson_type = await self.lesson_type_repo.get_by_id(payload.lesson_type_id, club_id=club_id)
        if not lesson_type:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Lesson type not found",
            )
        if not lesson_type.is_active:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Cannot create a lesson with an inactive lesson type",
            )

        # 2. Validate coach
        coach = await self.coach_repo.get_by_id(payload.coach_id, club_id=club_id)
        if not coach:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Coach not found",
            )
        if not coach.is_active:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Cannot assign an inactive coach to a lesson",
            )

        start_at = _ensure_utc(payload.start_at)
        end_at = _ensure_utc(payload.end_at)
        assert start_at is not None and end_at is not None

        # 3. Check Coach conflict
        coach_conflicts = await self.lesson_repo.find_coach_conflicts(
            coach_id=coach.id,
            start_at=start_at,
            end_at=end_at,
        )
        if coach_conflicts:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Coach is already scheduled for another lesson during this time",
            )

        # 4. Validate court if assigned
        court = None
        if payload.court_id:
            court = await self.db.get(Court, payload.court_id)
            if not court or court.club_id != club_id:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Court not found in this club",
                )
            if court.status != CourtStatus.ACTIVE:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Court is inactive and cannot receive lessons",
                )

            # Check booking conflicts on court
            booking_conflicts = await self.booking_repo.find_conflicts(
                court_id=court.id,
                start_at=start_at,
                end_at=end_at,
            )
            if booking_conflicts:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="Court is already booked for this time slot",
                )

            # Check other lesson conflicts on court
            lesson_court_conflicts = await self.lesson_repo.find_court_conflicts(
                court_id=court.id,
                start_at=start_at,
                end_at=end_at,
            )
            if lesson_court_conflicts:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="Court is already reserved for another lesson at this time",
                )

        # 5. Determine price and capacity
        price = payload.price if payload.price is not None else lesson_type.default_price
        if lesson_type.is_private:
            capacity = 1
        else:
            capacity = payload.capacity if payload.capacity is not None else lesson_type.default_capacity

        lesson = await self.lesson_repo.create(
            club_id=club_id,
            lesson_type_id=lesson_type.id,
            coach_id=coach.id,
            court_id=court.id if court else None,
            title=payload.title,
            description=payload.description,
            image_url=payload.image_url,
            start_at=start_at,
            end_at=end_at,
            capacity=capacity,
            price=price,
            currency=payload.currency,
            registration_opens_at=_ensure_utc(payload.registration_opens_at),
            registration_closes_at=_ensure_utc(payload.registration_closes_at),
            created_by_user_id=created_by_user_id,
            status=LessonStatus.DRAFT,
        )
        resp = await self._to_lesson_detail_response(lesson)
        await self.db.commit()
        try:
            await dispatch_event(
                event_type=EventType.LESSON_UPDATED,
                data={"lesson_id": str(lesson.id), "title": lesson.title, "status": lesson.status.value},
                club_id=club_id,
            )
        except Exception:
            pass
        return resp

    async def get_lesson(self, lesson_id: UUID, club_id: UUID) -> LessonDetailResponse:
        lesson = await self.lesson_repo.get_by_id(lesson_id, club_id=club_id)
        if not lesson:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Lesson not found",
            )
        return await self._to_lesson_detail_response(lesson)

    async def list_lessons(
        self,
        club_id: UUID,
        status_filter: LessonStatus | None = None,
        coach_id: UUID | None = None,
        lesson_type_id: UUID | None = None,
        court_id: UUID | None = None,
        date_from: datetime | None = None,
        date_to: datetime | None = None,
        offset: int = 0,
        limit: int = 50,
    ) -> list[LessonResponse]:
        lessons = await self.lesson_repo.list_by_club(
            club_id=club_id,
            status=status_filter,
            coach_id=coach_id,
            lesson_type_id=lesson_type_id,
            court_id=court_id,
            date_from=date_from,
            date_to=date_to,
            offset=offset,
            limit=limit,
        )
        return [await self._to_lesson_response(l) for l in lessons]

    async def update_lesson(
        self,
        lesson_id: UUID,
        club_id: UUID,
        payload: LessonUpdateRequest,
    ) -> LessonDetailResponse:
        lesson = await self.lesson_repo.get_by_id(lesson_id, club_id=club_id)
        if not lesson:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Lesson not found",
            )

        # Completed and Cancelled lessons are immutable
        if lesson.status in [LessonStatus.COMPLETED, LessonStatus.CANCELLED]:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Cannot edit a lesson in '{lesson.status.value}' status",
            )

        start_at = _ensure_utc(payload.start_at) if payload.start_at else lesson.start_at
        end_at = _ensure_utc(payload.end_at) if payload.end_at else lesson.end_at
        assert start_at is not None and end_at is not None

        # Check Coach
        coach_id = payload.coach_id or lesson.coach_id
        if payload.coach_id:
            coach = await self.coach_repo.get_by_id(payload.coach_id, club_id=club_id)
            if not coach or not coach.is_active:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Selected coach is inactive or not found",
                )

        if payload.coach_id or payload.start_at or payload.end_at:
            coach_conflicts = await self.lesson_repo.find_coach_conflicts(
                coach_id=coach_id,
                start_at=start_at,
                end_at=end_at,
                exclude_lesson_id=lesson.id,
            )
            if coach_conflicts:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="Coach is already scheduled for another lesson during this time",
                )

        # Check Court
        court_id = payload.court_id if payload.court_id is not None else lesson.court_id
        if court_id:
            court = await self.db.get(Court, court_id)
            if not court or court.club_id != club_id or court.status != CourtStatus.ACTIVE:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Court is inactive or not found",
                )

            booking_conflicts = await self.booking_repo.find_conflicts(
                court_id=court_id,
                start_at=start_at,
                end_at=end_at,
            )
            if booking_conflicts:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="Court is already booked for this time slot",
                )

            court_conflicts = await self.lesson_repo.find_court_conflicts(
                court_id=court_id,
                start_at=start_at,
                end_at=end_at,
                exclude_lesson_id=lesson.id,
            )
            if court_conflicts:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="Court is already reserved for another lesson at this time",
                )

        # Check lesson type
        if payload.lesson_type_id:
            lt = await self.lesson_type_repo.get_by_id(payload.lesson_type_id, club_id=club_id)
            if not lt or not lt.is_active:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Lesson type is inactive or not found",
                )
            lesson.lesson_type_id = lt.id
            if lt.is_private:
                lesson.capacity = 1

        lesson.coach_id = coach_id
        lesson.court_id = court_id
        lesson.start_at = start_at
        lesson.end_at = end_at

        if payload.title is not None:
            lesson.title = payload.title
        if payload.description is not None:
            lesson.description = payload.description
        if payload.price is not None:
            lesson.price = payload.price
        if payload.currency is not None:
            lesson.currency = payload.currency
        if payload.registration_opens_at is not None:
            lesson.registration_opens_at = _ensure_utc(payload.registration_opens_at)
        if payload.registration_closes_at is not None:
            lesson.registration_closes_at = _ensure_utc(payload.registration_closes_at)

        if payload.capacity is not None and not lesson.lesson_type.is_private:
            lesson.capacity = payload.capacity
        if "image_url" in payload.model_fields_set:
            lesson.image_url = payload.image_url

        lesson = await self.lesson_repo.update(lesson)
        resp = await self._to_lesson_detail_response(lesson)
        await self.db.commit()
        try:
            await dispatch_event(
                event_type=EventType.LESSON_UPDATED,
                data={"lesson_id": str(lesson.id), "title": lesson.title, "status": lesson.status.value},
                club_id=club_id,
            )
        except Exception:
            pass
        return resp

    async def transition_status(
        self,
        lesson_id: UUID,
        club_id: UUID,
        target_status: LessonStatus,
    ) -> LessonDetailResponse:
        lesson = await self.lesson_repo.get_by_id(lesson_id, club_id=club_id)
        if not lesson:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Lesson not found",
            )

        allowed = self.ALLOWED_TRANSITIONS.get(lesson.status, set())
        if target_status not in allowed:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Cannot transition lesson from '{lesson.status.value}' to '{target_status.value}'",
            )

        # Extra checks on publish
        if target_status == LessonStatus.PUBLISHED:
            now = datetime.now(timezone.utc)
            start_at = _ensure_utc(lesson.start_at)
            end_at = _ensure_utc(lesson.end_at)
            assert start_at is not None and end_at is not None
            if end_at <= now:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Cannot publish a lesson that has already ended",
                )
            if not lesson.coach.is_active:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Cannot publish lesson with an inactive coach",
                )
            # Re-verify coach conflict
            coach_conflicts = await self.lesson_repo.find_coach_conflicts(
                coach_id=lesson.coach_id,
                start_at=start_at,
                end_at=end_at,
                exclude_lesson_id=lesson.id,
            )
            if coach_conflicts:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="Coach is already scheduled for another lesson during this time",
                )
            # Re-verify court conflict if assigned
            if lesson.court_id:
                if lesson.court and lesson.court.status != CourtStatus.ACTIVE:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="Court assigned to lesson is inactive",
                    )
                court_conflicts = await self.lesson_repo.find_court_conflicts(
                    court_id=lesson.court_id,
                    start_at=start_at,
                    end_at=end_at,
                    exclude_lesson_id=lesson.id,
                )
                if court_conflicts:
                    raise HTTPException(
                        status_code=status.HTTP_409_CONFLICT,
                        detail="Court is already reserved for another lesson at this time",
                    )

        # On cancel: cancel active registrations and refund any payments
        active_regs = []
        if target_status == LessonStatus.CANCELLED:
            active_regs = await self.registration_repo.list_by_lesson(
                lesson_id=lesson.id,
                status=LessonRegistrationStatus.REGISTERED,
            )
            now = datetime.now(timezone.utc)
            from sqlalchemy import select
            from app.models.payment import Payment, PaymentStatus
            for reg in active_regs:
                reg.status = LessonRegistrationStatus.CANCELLED
                reg.cancelled_at = now
                await self.registration_repo.update(reg)

                # Refund payment if one exists
                stmt = select(Payment).where(
                    Payment.lesson_id == lesson.id,
                    Payment.player_id == reg.user_id,
                    Payment.status == PaymentStatus.SUCCEEDED,
                )
                pmt = (await self.db.execute(stmt)).scalars().first()
                if pmt:
                    pmt.status = PaymentStatus.REFUNDED
                    pmt.refunded_amount = pmt.amount
                    pmt.refund_reason = "Lesson cancelled by club"
                    pmt.refunded_at = now
                    pmt.updated_at = now
                    await self.db.flush()

        lesson.status = target_status
        lesson = await self.lesson_repo.update(lesson)
        resp = await self._to_lesson_detail_response(lesson)

        pending_notifications = []
        if target_status == LessonStatus.CANCELLED:
            try:
                notif_service = NotificationService(self.db)
                for reg in active_regs:
                    notif = await notif_service.create_notification(
                        user_id=reg.user_id,
                        club_id=club_id,
                        category="lesson",
                        title="Lesson Cancelled",
                        message=f"Lesson '{lesson.title}' has been cancelled by the club.",
                        data={"lesson_id": str(lesson.id)},
                        dispatch_ws=False,
                    )
                    if notif is not None:
                        pending_notifications.append(notif)
            except Exception:
                pass

        await self.db.commit()

        try:
            if target_status == LessonStatus.PUBLISHED:
                await dispatch_event(
                    event_type=EventType.LESSON_PUBLISHED,
                    data={"lesson_id": str(lesson.id), "title": lesson.title, "status": lesson.status.value},
                    club_id=club_id,
                )
            elif target_status == LessonStatus.CANCELLED:
                await dispatch_event(
                    event_type=EventType.LESSON_CANCELLED,
                    data={"lesson_id": str(lesson.id), "title": lesson.title},
                    club_id=club_id,
                )
                await NotificationService.push_notifications_ws(pending_notifications)
            else:
                await dispatch_event(
                    event_type=EventType.LESSON_UPDATED,
                    data={"lesson_id": str(lesson.id), "title": lesson.title, "status": lesson.status.value},
                    club_id=club_id,
                )
        except Exception:
            pass

        return resp

    # ─── Player Registration ──────────────────────────────────────────────────

    async def register_player(
        self,
        lesson_id: UUID,
        user_id: UUID,
        notes: str | None = None,
        is_staff: bool = False,
        skip_payment_creation: bool = False,
        accepted_policy_version_ids: list[UUID] | None = None,
        club_id: UUID | None = None,
    ) -> LessonRegistrationResponse:
        # Use get_for_update to lock lesson row and serialize capacity check
        lesson = await self.lesson_repo.get_for_update(lesson_id)
        if not lesson or (club_id is not None and lesson.club_id != club_id):
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Lesson not found",
            )
        from app.repositories.club_repository import ClubRepository
        club_obj = await ClubRepository(self.db).get_by_id(lesson.club_id)
        if not club_obj or not club_obj.is_active:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Club not found or inactive",
            )

        if not is_staff and not skip_payment_creation:
            from app.services.club_policy_service import ClubPolicyService
            await ClubPolicyService(self.db).verify_mandatory_policies_accepted(
                club_id=lesson.club_id,
                user_id=user_id,
                activity="lesson",
                accepted_policy_version_ids=accepted_policy_version_ids,
            )

        # 1. Lesson Status Check
        if lesson.status != LessonStatus.PUBLISHED:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Cannot register for a lesson in '{lesson.status.value}' status",
            )

        now = datetime.now(timezone.utc)
        opens_at = _ensure_utc(lesson.registration_opens_at)
        closes_at = _ensure_utc(lesson.registration_closes_at)
        start_at = _ensure_utc(lesson.start_at)
        assert start_at is not None

        # 2. Registration Window Check
        if not is_staff:
            if opens_at and now < opens_at:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Registration is not open yet",
                )
            cutoff = closes_at or start_at
            if now > cutoff:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Registration has closed for this lesson",
                )
            if now >= start_at:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Cannot register for a lesson that has already started",
                )

        # 3. Eligibility Check: Verified checkout payments and club staff can register
        # without mutating ClubPlayerMembership; direct free/member registrations still
        # require an active, non-expired ClubPlayerMembership.
        if not skip_payment_creation and not is_staff:
            membership = await self.cpm_repo.get_by_user_and_club(user_id, lesson.club_id)
            exp = _ensure_utc(membership.expires_at) if membership and membership.expires_at else None
            has_active_pm = (
                membership is not None
                and membership.status == PlayerMembershipStatus.ACTIVE
                and (exp is None or exp >= now)
            )
            if not has_active_pm:
                from app.repositories.club_membership_repository import ClubMembershipRepository
                club_mem_repo = ClubMembershipRepository(self.db)
                staff_mem = await club_mem_repo.get_by_user_and_club(user_id, lesson.club_id)
                if not (staff_mem and staff_mem.is_active):
                    raise HTTPException(
                        status_code=status.HTTP_403_FORBIDDEN,
                        detail="Active club player membership is required to register for lessons",
                    )

        # 4. Duplicate Active Registration Check
        existing = await self.registration_repo.get_active_registration_for_user(lesson_id, user_id)
        if existing:
            if skip_payment_creation:
                stmt_pay = select(Payment).where(
                    Payment.lesson_id == lesson_id,
                    Payment.player_id == user_id,
                    Payment.status == PaymentStatus.SUCCEEDED,
                ).order_by(Payment.created_at.desc())
                existing_pmt = (await self.db.execute(stmt_pay)).scalars().first()
                return self._to_registration_response(existing, lesson=lesson, payment=existing_pmt)
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="User already has an active registration for this lesson",
            )

        # 5. Capacity Check
        active_count = await self.registration_repo.count_active_by_lesson(lesson_id)
        if lesson.capacity is not None and active_count >= lesson.capacity:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Lesson is full",
            )

        from app.repositories.player_profile_repository import PlayerProfileRepository
        from app.repositories.user_repository import UserRepository
        from app.schemas.player_profile import build_player_registration_snapshot

        u_obj = await UserRepository(self.db).get_by_id(user_id)
        p_obj = await PlayerProfileRepository(self.db).get_by_user_id(user_id)
        snapshot = build_player_registration_snapshot(u_obj, p_obj)

        registration = await self.registration_repo.create(
            lesson_id=lesson_id,
            user_id=user_id,
            notes=notes,
            status=LessonRegistrationStatus.REGISTERED,
        )
        registration.registration_snapshot = snapshot
        await self.db.flush()

        if not is_staff and not skip_payment_creation and accepted_policy_version_ids:
            from app.services.club_policy_service import ClubPolicyService
            await ClubPolicyService(self.db).enforce_and_record_transaction_acceptances(
                club_id=lesson.club_id,
                user_id=user_id,
                activity="lesson",
                accepted_policy_version_ids=accepted_policy_version_ids,
                transaction_type="lesson",
                transaction_id=registration.id,
                transaction_reference=lesson.title,
                commit=False,
            )

        pmt = None
        # Record canonical payment (paid or $0.00 free) when payment creation is not skipped
        if not skip_payment_creation:
            try:
                stmt = select(Payment).where(
                    Payment.lesson_id == lesson_id,
                    Payment.player_id == user_id,
                    Payment.status.in_([PaymentStatus.SUCCEEDED, PaymentStatus.PENDING]),
                )
                existing_pmt = (await self.db.execute(stmt)).scalars().first()
                if not existing_pmt:
                    reference = await self.payment_repo.generate_reference()
                    now_dt = datetime.now(timezone.utc)
                    fee_amount = Decimal(str(lesson.price or "0.00"))
                    is_free_lesson = fee_amount <= Decimal("0.00")
                    payment = Payment(
                        reference=reference,
                        club_id=lesson.club_id,
                        player_id=user_id,
                        lesson_id=lesson.id,
                        amount=fee_amount,
                        currency=lesson.currency or "USD",
                        status=PaymentStatus.SUCCEEDED if is_free_lesson else PaymentStatus.PENDING,
                        purpose=PaymentPurpose.LESSON,
                        payment_method=PaymentMethod.OTHER,
                        paid_at=now_dt if is_free_lesson else None,
                        fulfilled_at=now_dt if is_free_lesson else None,
                        fulfillment_status="fulfilled" if is_free_lesson else "pending",
                        notes=f"{'Free lesson registration' if is_free_lesson else 'Lesson registration (pending collection)'}: {lesson.title}",
                        created_by_user_id=user_id,
                    )
                    pmt = await self.payment_repo.create(payment)
                else:
                    pmt = existing_pmt
            except Exception as exc:
                await self.db.rollback()
                raise HTTPException(
                    status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                    detail="Failed to record lesson payment. Registration cancelled.",
                ) from exc
        else:
            stmt_pay = select(Payment).where(
                Payment.lesson_id == lesson_id,
                Payment.player_id == user_id,
                Payment.status.in_([PaymentStatus.SUCCEEDED, PaymentStatus.PENDING]),
            ).order_by(Payment.created_at.desc())
            pmt = (await self.db.execute(stmt_pay)).scalars().first()

        resp = self._to_registration_response(registration, lesson=lesson, payment=pmt)

        pending_notifications = []
        try:
            start_str = lesson.start_at.strftime("%b %d at %I:%M %p") if lesson.start_at else ""
            notif_svc = NotificationService(self.db)
            p_notif = await notif_svc.create_notification(
                user_id=user_id,
                club_id=lesson.club_id,
                category="lesson",
                title="Lesson Registration Confirmed",
                message=f"You are registered for '{lesson.title}' on {start_str}.",
                data={"lesson_id": str(lesson.id)},
                dispatch_ws=False,
            )
            staff_notifs = await notif_svc.notify_club_staff(
                club_id=lesson.club_id,
                category="lesson",
                title="Lesson Reminder",
                message=f"Lesson '{lesson.title}' has a new enrollment for {start_str}.",
                data={"lesson_id": str(lesson.id), "user_id": str(user_id)},
                dispatch_ws=False,
            )
            if p_notif is not None:
                pending_notifications.append(p_notif)
            pending_notifications.extend(staff_notifs)
        except Exception:
            pass

        await self.db.commit()

        try:
            active_count = await self.registration_repo.count_active_by_lesson(lesson_id)
            await dispatch_event(
                event_type=EventType.LESSON_REGISTRATION_CREATED,
                data={
                    "lesson_id": str(lesson.id),
                    "lesson_title": lesson.title,
                    "registration_id": str(registration.id),
                    "user_id": str(user_id),
                    "status": registration.status.value,
                    "participant_count": active_count,
                },
                club_id=lesson.club_id,
                user_id=user_id,
            )
            if pmt is not None and not skip_payment_creation:
                await dispatch_event(
                    event_type="payment.confirmed" if pmt.status == PaymentStatus.SUCCEEDED else "payment.created",
                    data={
                        "payment_id": str(pmt.id),
                        "lesson_id": str(lesson.id),
                        "purpose": pmt.purpose.value,
                        "amount": float(pmt.amount),
                        "status": pmt.status.value,
                        "club_id": str(lesson.club_id),
                        "player_id": str(user_id),
                        "reference": pmt.reference,
                    },
                    club_id=lesson.club_id,
                    user_id=user_id,
                )
            await NotificationService.push_notifications_ws(pending_notifications)
        except Exception:
            pass

        return resp

    async def cancel_registration(
        self,
        lesson_id: UUID,
        registration_id: UUID,
        user_id: UUID | None = None,
        is_staff: bool = False,
        club_id: UUID | None = None,
    ) -> LessonRegistrationResponse:
        lesson = await self.lesson_repo.get_by_id(lesson_id)
        if not lesson or (club_id is not None and lesson.club_id != club_id):
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Lesson not found",
            )

        registration = await self.registration_repo.get_by_id(registration_id, lesson_id=lesson_id)
        if not registration:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Registration not found",
            )

        if not is_staff and user_id and registration.user_id != user_id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You can only cancel your own registration",
            )

        if registration.status == LessonRegistrationStatus.CANCELLED:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Registration is already cancelled",
            )

        if lesson.status == LessonStatus.COMPLETED:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Cannot cancel registration for a completed lesson",
            )

        registration.status = LessonRegistrationStatus.CANCELLED
        registration.cancelled_at = datetime.now(timezone.utc)
        registration = await self.registration_repo.update(registration)

        # Refund canonical payment if paid, or cancel if still pending
        from sqlalchemy import select
        from app.models.payment import Payment, PaymentStatus
        stmt = select(Payment).where(
            Payment.lesson_id == lesson_id,
            Payment.player_id == registration.user_id,
            Payment.status.in_([PaymentStatus.SUCCEEDED, PaymentStatus.PENDING]),
        ).order_by(Payment.created_at.desc())
        pmt = (await self.db.execute(stmt)).scalars().first()
        if pmt:
            now_dt = datetime.now(timezone.utc)
            if pmt.status == PaymentStatus.SUCCEEDED and pmt.amount > Decimal("0"):
                pmt.status = PaymentStatus.REFUNDED
                pmt.refunded_amount = pmt.amount
                pmt.refund_reason = "Lesson registration cancelled by player"
                pmt.refunded_at = now_dt
            else:
                pmt.status = PaymentStatus.CANCELLED
                pmt.cancelled_at = now_dt
            pmt.status_changed_by_user_id = user_id
            pmt.updated_at = now_dt
            await self.db.flush()

        resp = self._to_registration_response(registration, lesson=lesson, payment=pmt)

        target_user = registration.user_id
        pending_notif = None
        try:
            pending_notif = await NotificationService(self.db).create_notification(
                user_id=target_user,
                club_id=lesson.club_id,
                category="lesson",
                title="Lesson Registration Cancelled",
                message=f"Your enrollment for '{lesson.title}' was cancelled.",
                data={"lesson_id": str(lesson.id)},
                dispatch_ws=False,
            )
        except Exception:
            pass

        await self.db.commit()

        try:
            active_count = await self.registration_repo.count_active_by_lesson(lesson_id)
            await dispatch_event(
                event_type=EventType.LESSON_REGISTRATION_CANCELLED,
                data={
                    "lesson_id": str(lesson.id),
                    "lesson_title": lesson.title,
                    "registration_id": str(registration.id),
                    "user_id": str(target_user),
                    "status": registration.status.value,
                    "participant_count": active_count,
                },
                club_id=lesson.club_id,
                user_id=target_user,
            )
            if pmt:
                await dispatch_event(
                    event_type="payment.updated",
                    data={
                        "payment_id": str(pmt.id),
                        "lesson_id": str(lesson.id),
                        "status": pmt.status.value,
                        "club_id": str(lesson.club_id),
                        "player_id": str(target_user),
                    },
                    club_id=lesson.club_id,
                    user_id=target_user,
                )
            await NotificationService.push_notification_ws(pending_notif)
        except Exception:
            pass

        return resp

    async def mark_attendance(
        self,
        lesson_id: UUID,
        registration_id: UUID,
        club_id: UUID,
        target_status: LessonRegistrationStatus,
    ) -> LessonRegistrationResponse:
        if target_status not in [LessonRegistrationStatus.ATTENDED, LessonRegistrationStatus.NO_SHOW, LessonRegistrationStatus.REGISTERED]:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Target status must be 'attended', 'no_show', or 'registered'",
            )

        lesson = await self.lesson_repo.get_by_id(lesson_id, club_id=club_id)
        if not lesson:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Lesson not found",
            )

        registration = await self.registration_repo.get_by_id(registration_id, lesson_id=lesson_id)
        if not registration:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Registration not found",
            )

        if registration.status == LessonRegistrationStatus.CANCELLED:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Cannot mark attendance for a cancelled registration",
            )

        if registration.status == target_status:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Attendance has already been recorded as '{registration.status.value}'",
            )

        registration.status = target_status
        if target_status == LessonRegistrationStatus.ATTENDED:
            registration.attended_at = datetime.now(timezone.utc)
        else:
            registration.attended_at = None
        registration = await self.registration_repo.update(registration)
        pmt = None
        try:
            stmt_pay = select(Payment).where(
                Payment.lesson_id == lesson_id,
                Payment.player_id == registration.user_id,
                Payment.status == PaymentStatus.SUCCEEDED,
            ).order_by(Payment.created_at.desc())
            pmt = (await self.db.execute(stmt_pay)).scalars().first()
        except Exception:
            pass
        resp = self._to_registration_response(registration, lesson=lesson, payment=pmt)
        await self.db.commit()
        try:
            active_count = await self.registration_repo.count_active_by_lesson(lesson_id)
            await dispatch_event(
                event_type=EventType.LESSON_UPDATED,
                data={
                    "lesson_id": str(lesson.id),
                    "registration_id": str(registration.id),
                    "user_id": str(registration.user_id),
                    "status": registration.status.value,
                    "participant_count": active_count,
                },
                club_id=club_id,
                user_id=registration.user_id,
            )
        except Exception:
            pass
        return resp

    async def list_registrations(
        self,
        lesson_id: UUID,
        club_id: UUID,
        status_filter: LessonRegistrationStatus | None = None,
    ) -> list[LessonRegistrationResponse]:
        lesson = await self.lesson_repo.get_by_id(lesson_id, club_id=club_id)
        if not lesson:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Lesson not found",
            )
        regs = await self.registration_repo.list_by_lesson(lesson_id=lesson_id, status=status_filter)
        return [
            self._to_registration_response(r, lesson_title=lesson.title, lesson_start_at=lesson.start_at)
            for r in regs
        ]

    # ─── Player Discovery & My Lessons ────────────────────────────────────────

    async def _get_user_active_club_ids(self, user_id: UUID, now: datetime) -> set[UUID]:
        """Return the set of club IDs where the user holds an active player or staff membership."""
        from app.models.club_membership import ClubMembership

        club_ids: set[UUID] = set()
        pm_stmt = select(ClubPlayerMembership).where(
            ClubPlayerMembership.user_id == user_id,
            ClubPlayerMembership.status == PlayerMembershipStatus.ACTIVE,
        )
        pm_rows = (await self.db.execute(pm_stmt)).scalars().all()
        for pm in pm_rows:
            exp = _ensure_utc(pm.expires_at) if pm.expires_at else None
            if exp is None or exp >= now:
                club_ids.add(pm.club_id)

        sm_stmt = select(ClubMembership.club_id).where(
            ClubMembership.user_id == user_id,
            ClubMembership.is_active == True,
        )
        for cid in (await self.db.execute(sm_stmt)).scalars().all():
            club_ids.add(cid)

        return club_ids

    async def discover_lessons(
        self,
        user_id: UUID,
        club_id: UUID | None = None,
        lesson_type_id: UUID | None = None,
        date_from: datetime | None = None,
        date_to: datetime | None = None,
        upcoming_only: bool = True,
        offset: int = 0,
        limit: int = 50,
    ) -> list[PlayerLessonDetailResponse]:
        now = datetime.now(timezone.utc)
        member_club_ids = await self._get_user_active_club_ids(user_id, now)

        lessons = await self.lesson_repo.list_player_discover(
            club_id=club_id,
            member_club_ids=member_club_ids,
            lesson_type_id=lesson_type_id,
            date_from=date_from,
            date_to=date_to,
            upcoming_only=upcoming_only,
            offset=offset,
            limit=limit,
        )

        # Deduplicate defensively in case of overlapping joins
        seen_ids: set[UUID] = set()
        unique_lessons: list[Lesson] = []
        for l in lessons:
            if l.id not in seen_ids:
                seen_ids.add(l.id)
                unique_lessons.append(l)

        lesson_ids = [l.id for l in unique_lessons]
        user_regs_map: dict[UUID, LessonRegistration] = {}
        if lesson_ids:
            stmt_regs = (
                select(LessonRegistration)
                .where(
                    LessonRegistration.lesson_id.in_(lesson_ids),
                    LessonRegistration.user_id == user_id,
                    LessonRegistration.status != LessonRegistrationStatus.CANCELLED,
                )
                .options(selectinload(LessonRegistration.user))
            )
            found_regs = (await self.db.execute(stmt_regs)).scalars().all()
            for r in found_regs:
                user_regs_map[r.lesson_id] = r

        results: list[PlayerLessonDetailResponse] = []
        for l in unique_lessons:
            base_resp = await self._to_lesson_response(l)
            my_reg = user_regs_map.get(l.id)
            reg_resp = None
            if my_reg:
                reg_resp = self._to_registration_response(my_reg, lesson=l, user=my_reg.user)
            is_member = l.club_id in member_club_ids
            results.append(
                PlayerLessonDetailResponse(
                    **base_resp.model_dump(),
                    my_registration=reg_resp,
                    is_registered=(my_reg is not None),
                    is_eligible=is_member,
                    eligibility_reason=None if is_member else "Requires active club player membership",
                )
            )
        return results

    async def get_player_lesson_detail(
        self,
        lesson_id: UUID,
        user_id: UUID,
        allow_public_discovery: bool = False,
    ) -> PlayerLessonDetailResponse:
        lesson = await self.lesson_repo.get_by_id(lesson_id)
        if not lesson or lesson.status == LessonStatus.DRAFT:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Lesson not found",
            )

        base_resp = await self._to_lesson_response(lesson)
        my_reg = await self.registration_repo.get_active_registration_for_user(lesson_id, user_id)
        my_reg_resp = (
            self._to_registration_response(my_reg, lesson=lesson, user=my_reg.user)
            if my_reg else None
        )

        # Check eligibility
        membership = await self.cpm_repo.get_by_user_and_club(user_id, lesson.club_id)
        is_eligible = membership is not None and membership.status == PlayerMembershipStatus.ACTIVE
        if not is_eligible:
            from app.repositories.club_membership_repository import ClubMembershipRepository
            club_mem_repo = ClubMembershipRepository(self.db)
            staff_mem = await club_mem_repo.get_by_user_and_club(user_id, lesson.club_id)
            if staff_mem and staff_mem.is_active:
                is_eligible = True

        # Public non-private published lessons from active clubs can be previewed when discovered
        is_public_preview_allowed = False
        if allow_public_discovery and not base_resp.is_private and lesson.status == LessonStatus.PUBLISHED:
            club_obj = getattr(lesson, "club", None) if "club" not in sa_inspect(lesson).unloaded else None
            if club_obj is None:
                club_obj = await self.club_repo.get_by_id(lesson.club_id)
            if club_obj and club_obj.is_active:
                is_public_preview_allowed = True

        if not is_eligible and not my_reg and not is_public_preview_allowed:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Access restricted to active club members",
            )
        eligibility_reason = None if is_eligible else "Requires active club player membership"

        return PlayerLessonDetailResponse(
            **base_resp.model_dump(),
            my_registration=my_reg_resp,
            is_registered=(my_reg is not None),
            is_eligible=is_eligible,
            eligibility_reason=eligibility_reason,
        )

    async def list_my_registrations(
        self,
        user_id: UUID,
        status_filter: LessonRegistrationStatus | None = None,
        upcoming_only: bool = False,
        offset: int = 0,
        limit: int = 50,
    ) -> list[LessonRegistrationResponse]:
        regs = await self.registration_repo.list_by_user(
            user_id=user_id,
            status=status_filter,
            upcoming_only=upcoming_only,
            offset=offset,
            limit=limit,
        )
        if not regs:
            return []

        lesson_ids = [r.lesson_id for r in regs]
        stmt_pay = select(Payment).where(
            Payment.lesson_id.in_(lesson_ids),
            Payment.player_id == user_id,
        ).order_by(Payment.created_at.desc())
        all_pmts = (await self.db.execute(stmt_pay)).scalars().all()
        pmt_map: dict[UUID, Payment] = {}
        for p in all_pmts:
            if p.lesson_id and p.lesson_id not in pmt_map:
                pmt_map[p.lesson_id] = p

        return [
            self._to_registration_response(
                r,
                lesson=r.lesson,
                user=r.user,
                payment=pmt_map.get(r.lesson_id),
            )
            for r in regs
        ]

    # ─── Converters ───────────────────────────────────────────────────────────

    async def _to_lesson_response(self, lesson: Lesson) -> LessonResponse:
        counts = await self.registration_repo.get_registration_counts(lesson.id)
        registered_count = counts["active_count"]

        available_spots = None
        if lesson.capacity is not None:
            available_spots = max(0, lesson.capacity - registered_count)

        now = datetime.now(timezone.utc)
        opens_at = _ensure_utc(lesson.registration_opens_at)
        closes_at = _ensure_utc(lesson.registration_closes_at)
        start_at = _ensure_utc(lesson.start_at)

        is_open = lesson.status == LessonStatus.PUBLISHED
        if is_open and opens_at and now < opens_at:
            is_open = False
        cutoff = closes_at or start_at
        if is_open and cutoff and now > cutoff:
            is_open = False
        if is_open and start_at and now >= start_at:
            is_open = False

        unloaded = sa_inspect(lesson).unloaded
        coach_obj = getattr(lesson, "coach", None) if "coach" not in unloaded else None
        lesson_type_obj = getattr(lesson, "lesson_type", None) if "lesson_type" not in unloaded else None
        court_obj = getattr(lesson, "court", None) if "court" not in unloaded else None
        club = getattr(lesson, "club", None) if "club" not in unloaded else None
        if club is None:
            try:
                club = await self.club_repo.get_by_id(lesson.club_id)
            except Exception:
                club = None

        coach_name = coach_obj.name if coach_obj else None
        lesson_type_name = lesson_type_obj.name if lesson_type_obj else None
        court_name = court_obj.name if court_obj else None
        is_private = lesson_type_obj.is_private if lesson_type_obj else False
        duration_minutes = lesson_type_obj.duration_minutes if lesson_type_obj else 60
        custom_img = lesson.image_url.strip() if (lesson.image_url and lesson.image_url.strip()) else None
        if not custom_img and lesson_type_obj and lesson_type_obj.image_url:
            custom_img = lesson_type_obj.image_url.strip()

        resolved_img = custom_img
        # Priority 2: Club default
        if not resolved_img and club and getattr(club, "default_lesson_banner_url", None):
            resolved_img = club.default_lesson_banner_url.strip()

        # Priority 3: Platform default
        if not resolved_img:
            from app.services.platform_banner_service import resolve_platform_default
            resolved_img = resolve_platform_default("default_lesson_banner")

        return LessonResponse(
            id=lesson.id,
            club_id=lesson.club_id,
            lesson_type_id=lesson.lesson_type_id,
            coach_id=lesson.coach_id,
            court_id=lesson.court_id,
            title=lesson.title,
            description=lesson.description,
            image_url=lesson.image_url,
            resolved_image_url=resolved_img,
            start_at=lesson.start_at,
            end_at=lesson.end_at,
            capacity=lesson.capacity,
            price=lesson.price,
            currency=lesson.currency,
            status=lesson.status,
            registration_opens_at=lesson.registration_opens_at,
            registration_closes_at=lesson.registration_closes_at,
            created_by_user_id=lesson.created_by_user_id,
            created_at=lesson.created_at,
            updated_at=lesson.updated_at,
            club_name=club.name if club else None,
            coach_name=coach_name,
            lesson_type_name=lesson_type_name,
            court_name=court_name,
            is_private=is_private,
            duration_minutes=duration_minutes,
            registered_count=registered_count,
            available_spots=available_spots,
            is_registration_open=is_open,
        )

    async def _to_lesson_detail_response(self, lesson: Lesson) -> LessonDetailResponse:
        base = await self._to_lesson_response(lesson)
        coach_resp = CoachResponse.model_validate(lesson.coach) if lesson.coach else None
        lt_resp = LessonTypeResponse.model_validate(lesson.lesson_type) if lesson.lesson_type else None
        return LessonDetailResponse(
            **base.model_dump(),
            coach=coach_resp,
            lesson_type=lt_resp,
        )

    def _to_registration_response(
        self,
        reg: LessonRegistration,
        lesson: Lesson | None = None,
        lesson_title: str | None = None,
        lesson_start_at: datetime | None = None,
        user: User | None = None,
        payment: Any | None = None,
    ) -> LessonRegistrationResponse:
        snap = getattr(reg, "registration_snapshot", None) or {}
        u = user or getattr(reg, "user", None)
        user_name = snap.get("full_name") or snap.get("display_name")
        user_email = snap.get("email")
        user_full_name = snap.get("full_name")
        if u:
            user_full_name = user_full_name or getattr(u, "full_name", None)
            user_name = user_name or user_full_name or getattr(u, "email", None)
            user_email = user_email or getattr(u, "email", None)

        target_lesson = lesson or getattr(reg, "lesson", None)
        ltitle = getattr(target_lesson, "title", None) or lesson_title
        lstart = getattr(target_lesson, "start_at", None) or lesson_start_at
        limg = getattr(target_lesson, "image_url", None)

        cname = None
        if target_lesson and getattr(target_lesson, "coach", None):
            cname = target_lesson.coach.name
        elif target_lesson and getattr(target_lesson, "coach_name", None):
            cname = target_lesson.coach_name

        court_n = None
        if target_lesson and getattr(target_lesson, "court", None):
            court_n = target_lesson.court.name
        elif target_lesson and getattr(target_lesson, "court_name", None):
            court_n = target_lesson.court_name

        dur = 60
        if target_lesson and getattr(target_lesson, "lesson_type", None):
            dur = target_lesson.lesson_type.duration_minutes
        elif target_lesson and getattr(target_lesson, "duration_minutes", None):
            dur = target_lesson.duration_minutes

        pay_amt = None
        pay_status = None
        pay_ref = None
        curr = getattr(target_lesson, "currency", "USD") or "USD"

        if payment:
            pay_amt = payment.amount
            pay_status = payment.status.value if hasattr(payment.status, "value") else str(payment.status)
            pay_ref = payment.reference
            curr = payment.currency or curr
        elif target_lesson:
            l_price = getattr(target_lesson, "price", None)
            if l_price is not None and Decimal(str(l_price)) == Decimal("0"):
                pay_amt = Decimal("0.00")
                pay_status = "free"
            elif reg.status == LessonRegistrationStatus.REGISTERED:
                pay_amt = Decimal(str(l_price or "0.00"))
                pay_status = "succeeded"

        return LessonRegistrationResponse(
            id=reg.id,
            lesson_id=reg.lesson_id,
            user_id=reg.user_id,
            status=reg.status,
            registered_at=reg.registered_at,
            cancelled_at=reg.cancelled_at,
            attended_at=reg.attended_at,
            notes=reg.notes,
            created_at=reg.created_at,
            updated_at=reg.updated_at,
            user_name=user_name,
            user_full_name=user_full_name,
            user_email=user_email,
            lesson_title=ltitle,
            lesson_start_at=lstart,
            duration_minutes=dur,
            court_name=court_n,
            coach_name=cname,
            lesson_image_url=limg,
            payment_amount=pay_amt,
            payment_status=pay_status,
            payment_reference=pay_ref,
            currency=curr,
        )
