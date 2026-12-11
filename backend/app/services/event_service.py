"""
Aught2 Pickleball — Event Service (Phase 14)

Business logic layer for events and event registrations.
Handles:
  - Event lifecycle state machine: draft -> published -> completed / cancelled
  - Eligibility verification (public, members_only, private)
  - Registration window validation
  - Capacity calculation and automatic waitlist placement
  - Deterministic waitlist auto-promotion on cancellation
  - Staff attendance tracking (attended, no_show)
  - Cross-club tenant isolation
"""
from __future__ import annotations

from contextlib import asynccontextmanager
import asyncio
from datetime import datetime, timezone
from decimal import Decimal
from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy import inspect as sa_inspect, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.club_player_membership import PlayerMembershipStatus
from app.models.event import (
    Event,
    EventRegistration,
    EventRegistrationStatus,
    EventStatus,
    EventType,
    EventVisibility,
)
from app.models.user import User
from app.repositories.club_player_membership_repository import ClubPlayerMembershipRepository
from app.repositories.club_repository import ClubRepository
from app.repositories.event_repository import EventRepository
from app.repositories.user_repository import UserRepository
from app.schemas.event import (
    EventCreateRequest,
    EventDetailResponse,
    EventRegistrationResponse,
    EventResponse,
    EventUpdateRequest,
    PlayerEventDetailResponse,
)
from app.core.events import EventType as WSEventType, dispatch_event
from app.services.notification_service import NotificationService


def _ensure_utc(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


_SQLITE_EVENT_LOCKS: dict[str, asyncio.Lock] = {}


def _is_sqlite_session(db: AsyncSession) -> bool:
    try:
        bind = db.get_bind()
        return bind is not None and bind.dialect.name == "sqlite"
    except Exception:
        return False


@asynccontextmanager
async def _sqlite_event_guard(db: AsyncSession, event_id: UUID):
    """
    PostgreSQL enforces serialization via `SELECT ... FOR UPDATE`.
    SQLite ignores `FOR UPDATE`, so serialize same-event mutations in-process
    only when running on SQLite.
    """
    if not _is_sqlite_session(db):
        yield
        return
    key = str(event_id)
    lock = _SQLITE_EVENT_LOCKS.get(key)
    if lock is None:
        lock = asyncio.Lock()
        _SQLITE_EVENT_LOCKS[key] = lock
    async with lock:
        yield


class EventService:
    """Service encapsulating event and event-registration business rules."""

    ALLOWED_EVENT_TRANSITIONS: dict[EventStatus, set[EventStatus]] = {
        EventStatus.DRAFT: {EventStatus.PUBLISHED, EventStatus.CANCELLED},
        EventStatus.PUBLISHED: {EventStatus.COMPLETED, EventStatus.CANCELLED},
        EventStatus.COMPLETED: set(),  # Terminal
        EventStatus.CANCELLED: set(),  # Terminal
    }

    def __init__(self, db: AsyncSession) -> None:
        self.db = db
        self.event_repo = EventRepository(db)
        self.club_repo = ClubRepository(db)
        self.cpm_repo = ClubPlayerMembershipRepository(db)
        self.user_repo = UserRepository(db)

    # ─── Event Management ─────────────────────────────────────────────────────

    async def create_event(
        self,
        club_id: UUID,
        payload: EventCreateRequest,
        created_by_user_id: UUID,
    ) -> EventDetailResponse:
        """Create a new event in DRAFT status."""
        club = await self.club_repo.get_by_id(club_id)
        if not club:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Club not found",
            )

        # Resolve venue / location from club profile if not provided
        loc_parts = [p for p in [club.address_line1, club.city, club.state, club.country] if p]
        default_club_location = ", ".join(loc_parts) if loc_parts else club.name
        resolved_location = payload.location.strip() if payload.location and payload.location.strip() else default_club_location

        event = Event(
            club_id=club_id,
            title=payload.title,
            description=payload.description,
            cover_image_url=payload.cover_image_url,
            event_type=payload.event_type,
            status=EventStatus.DRAFT,
            visibility=payload.visibility,
            start_at=payload.start_at,
            end_at=payload.end_at,
            location=resolved_location,
            capacity=payload.capacity,
            registration_required=payload.registration_required,
            registration_opens_at=payload.registration_opens_at,
            registration_closes_at=payload.registration_closes_at,
            registration_fee=payload.registration_fee,
            currency=payload.currency,
            created_by_user_id=created_by_user_id,
        )

        event = await self.event_repo.create(event)
        return await self._to_event_detail_response(event)

    async def get_event_detail(
        self,
        event_id: UUID,
        club_id: UUID | None = None,
    ) -> EventDetailResponse:
        """Fetch event detail by ID with optional tenant isolation check."""
        event = await self.event_repo.get_by_id(event_id, club_id=club_id)
        if not event:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Event not found",
            )
        return await self._to_event_detail_response(event)

    async def list_club_events(
        self,
        club_id: UUID,
        event_status: EventStatus | None = None,
        event_type: EventType | None = None,
        visibility: EventVisibility | None = None,
        date_from: datetime | None = None,
        date_to: datetime | None = None,
    ) -> list[EventDetailResponse]:
        """List events for staff management view with full filter support."""
        events = await self.event_repo.list_for_club(
            club_id=club_id,
            status=event_status,
            event_type=event_type,
            visibility=visibility,
            date_from=date_from,
            date_to=date_to,
        )
        return [await self._to_event_detail_response(ev) for ev in events]

    async def list_discovery_events(
        self,
        club_id: UUID,
        current_user: User | None = None,
    ) -> list[EventDetailResponse]:
        """
        List published events eligible for a player to discover.
        Filters visibility based on active, non-expired club player membership.
        """
        club = await ClubRepository(self.db).get_by_id(club_id)
        if not club or not club.is_active:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Club not found",
            )

        is_club_member = False
        if current_user:
            now = datetime.now(timezone.utc)
            membership = await self.cpm_repo.get_by_user_and_club(current_user.id, club_id)
            mem_exp = _ensure_utc(membership.expires_at) if (membership and membership.expires_at) else None
            is_club_member = (
                membership is not None
                and membership.status == PlayerMembershipStatus.ACTIVE
                and (mem_exp is None or mem_exp >= now)
            )

        events = await self.event_repo.list_published_for_discovery(
            club_id=club_id,
            is_club_member=is_club_member,
        )
        return [await self._to_event_detail_response(ev) for ev in events]

    async def update_event(
        self,
        event_id: UUID,
        club_id: UUID,
        payload: EventUpdateRequest,
    ) -> EventDetailResponse:
        """Update event details. Completed and cancelled events cannot be modified."""
        event = await self.event_repo.get_by_id(event_id, club_id=club_id)
        if not event:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Event not found",
            )

        if event.status in (EventStatus.COMPLETED, EventStatus.CANCELLED):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Cannot update event in '{event.status.value}' status",
            )

        # Apply updates
        data = payload.model_dump(exclude_unset=True)

        # Validate schedule if times updated
        new_start = _ensure_utc(data.get("start_at", event.start_at))
        new_end = _ensure_utc(data.get("end_at", event.end_at))
        if new_end and new_start and new_end <= new_start:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="end_at must be strictly after start_at",
            )

        new_opens = _ensure_utc(data.get("registration_opens_at", event.registration_opens_at))
        new_closes = _ensure_utc(data.get("registration_closes_at", event.registration_closes_at))
        if new_opens and new_closes and new_closes <= new_opens:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="registration_closes_at must be after registration_opens_at",
            )

        for field, value in data.items():
            setattr(event, field, value)

        event = await self.event_repo.update(event)
        resp = await self._to_event_detail_response(event)
        from app.core.events import enqueue_outbox_event
        from app.services.outbox_relay import dispatch_outbox_events_for_ids
        outbox_ids: list[str] = [
            await enqueue_outbox_event(
                self.db,
                event_type=WSEventType.EVENT_UPDATED,
                data={
                    "event_id": str(event.id),
                    "title": event.title,
                    "status": event.status.value,
                    "visibility": event.visibility.value,
                },
                club_id=club_id,
                aggregate_type="event",
                aggregate_id=event.id,
            )
        ]
        await self.db.commit()
        try:
            await dispatch_outbox_events_for_ids(self.db, outbox_ids)
        except Exception:
            pass
        return resp

    async def publish_event(
        self,
        event_id: UUID,
        club_id: UUID,
    ) -> EventDetailResponse:
        """Publish a draft event."""
        return await self._transition_event(event_id, club_id, EventStatus.PUBLISHED)

    async def cancel_event(
        self,
        event_id: UUID,
        club_id: UUID,
    ) -> EventDetailResponse:
        """Cancel a draft or published event."""
        return await self._transition_event(event_id, club_id, EventStatus.CANCELLED)

    async def complete_event(
        self,
        event_id: UUID,
        club_id: UUID,
    ) -> EventDetailResponse:
        """Mark a published event as completed."""
        return await self._transition_event(event_id, club_id, EventStatus.COMPLETED)

    async def _transition_event(
        self,
        event_id: UUID,
        club_id: UUID,
        target_status: EventStatus,
    ) -> EventDetailResponse:
        event = await self.event_repo.get_by_id(event_id, club_id=club_id)
        if not event:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Event not found",
            )

        allowed = self.ALLOWED_EVENT_TRANSITIONS.get(event.status, set())
        if target_status not in allowed:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Cannot transition event from '{event.status.value}' to '{target_status.value}'",
            )

        event.status = target_status
        event = await self.event_repo.update(event)
        resp = await self._to_event_detail_response(event)

        from app.core.events import enqueue_outbox_event
        from app.services.outbox_relay import dispatch_outbox_events_for_ids

        outbox_ids: list[str] = []
        if target_status == EventStatus.PUBLISHED:
            outbox_ids.append(
                await enqueue_outbox_event(
                    self.db,
                    event_type=WSEventType.EVENT_PUBLISHED,
                    data={
                        "event_id": str(event.id),
                        "title": event.title,
                        "status": event.status.value,
                        "visibility": event.visibility.value,
                    },
                    club_id=club_id,
                    aggregate_type="event",
                    aggregate_id=event.id,
                )
            )
        elif target_status == EventStatus.CANCELLED:
            from sqlalchemy import select
            from app.models.payment import Payment, PaymentStatus
            now_dt = datetime.now(timezone.utc)
            stmt = select(Payment).where(
                Payment.event_id == event_id,
                Payment.status == PaymentStatus.SUCCEEDED,
            )
            event_pmts = (await self.db.execute(stmt)).scalars().all()
            for pmt in event_pmts:
                pmt.status = PaymentStatus.REFUNDED
                pmt.refunded_amount = pmt.amount
                pmt.refund_reason = "Event cancelled by club"
                pmt.refunded_at = now_dt
                pmt.updated_at = now_dt
            await self.db.flush()

            outbox_ids.append(
                await enqueue_outbox_event(
                    self.db,
                    event_type=WSEventType.EVENT_CANCELLED,
                    data={
                        "event_id": str(event.id),
                        "title": event.title,
                        "visibility": event.visibility.value,
                    },
                    club_id=club_id,
                    aggregate_type="event",
                    aggregate_id=event.id,
                )
            )
            try:
                regs = await self.event_repo.list_registrations_for_event(event_id)
                notif_service = NotificationService(self.db)
                for r in regs:
                    if r.status in (EventRegistrationStatus.REGISTERED, EventRegistrationStatus.WAITLISTED):
                        await notif_service.create_notification(
                            user_id=r.user_id,
                            club_id=club_id,
                            category="event",
                            title="Event Cancelled",
                            message=f"Event '{event.title}' has been cancelled by the club.",
                            data={"event_id": str(event.id)},
                            outbox_ids=outbox_ids,
                        )
            except Exception:
                pass
        else:
            outbox_ids.append(
                await enqueue_outbox_event(
                    self.db,
                    event_type=WSEventType.EVENT_UPDATED,
                    data={
                        "event_id": str(event.id),
                        "title": event.title,
                        "status": event.status.value,
                        "visibility": event.visibility.value,
                    },
                    club_id=club_id,
                    aggregate_type="event",
                    aggregate_id=event.id,
                )
            )

        await self.db.commit()
        try:
            await dispatch_outbox_events_for_ids(self.db, outbox_ids)
        except Exception:
            pass

        return resp

    # ─── Event Registration Logic ─────────────────────────────────────────────

    async def register_player(
        self,
        event_id: UUID,
        user_id: UUID,
        notes: str | None = None,
        is_staff: bool = False,
        skip_payment_creation: bool = False,
        payment_collected: bool | None = None,
        accepted_policy_version_ids: list[UUID] | None = None,
        waitlist_if_full: bool = True,
    ) -> EventRegistrationResponse:
        async with _sqlite_event_guard(self.db, event_id):
            return await self._register_player_locked(
                event_id=event_id,
                user_id=user_id,
                notes=notes,
                is_staff=is_staff,
                skip_payment_creation=skip_payment_creation,
                payment_collected=payment_collected,
                accepted_policy_version_ids=accepted_policy_version_ids,
                waitlist_if_full=waitlist_if_full,
            )

    async def _register_player_locked(
        self,
        event_id: UUID,
        user_id: UUID,
        notes: str | None = None,
        is_staff: bool = False,
        skip_payment_creation: bool = False,
        payment_collected: bool | None = None,
        accepted_policy_version_ids: list[UUID] | None = None,
        waitlist_if_full: bool = True,
    ) -> EventRegistrationResponse:
        """
        Register a player for an event atomically under an Event row-level lock.
        Enforces:
          - Event must be published
          - Registration window open
          - User eligibility based on visibility (public vs members_only vs private)
          - Atomic capacity check: becomes registered if spots available, otherwise
            waitlisted (when waitlist_if_full=True) or HTTP 409 (when waitlist_if_full=False)
          - No duplicate active registration (backed by DB partial unique index)
        """
        # Lock event row to serialize capacity checks and avoid race over-registration
        event = await self.event_repo.lock_event_for_update(event_id)
        if not event:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Event not found",
            )
        club = await ClubRepository(self.db).get_by_id(event.club_id)
        if not club or not club.is_active:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Club not found or inactive",
            )

        if not is_staff and not skip_payment_creation:
            from app.services.club_policy_service import ClubPolicyService
            await ClubPolicyService(self.db).verify_mandatory_policies_accepted(
                club_id=event.club_id,
                user_id=user_id,
                activity="event",
                accepted_policy_version_ids=accepted_policy_version_ids,
            )

        # 1. Event Status Check
        if event.status != EventStatus.PUBLISHED:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Cannot register for an event in '{event.status.value}' status",
            )

        if not event.registration_required:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Registration is not required for this event",
            )

        now = datetime.now(timezone.utc)
        opens_at = _ensure_utc(event.registration_opens_at)
        closes_at = _ensure_utc(event.registration_closes_at)
        start_at = _ensure_utc(event.start_at)

        # 2. Registration Window Check
        if not is_staff:
            if opens_at and now < opens_at:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Registration is not open yet",
                )

            close_cutoff = closes_at or start_at
            if close_cutoff and now > close_cutoff:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Registration has closed for this event",
                )

        # 3. Eligibility Check
        if not is_staff:
            if event.visibility == EventVisibility.PRIVATE:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="This is a private event. Only club staff can register attendees.",
                )
            elif event.visibility == EventVisibility.MEMBERS_ONLY:
                membership = await self.cpm_repo.get_by_user_and_club(user_id, event.club_id)
                mem_exp = _ensure_utc(membership.expires_at) if (membership and membership.expires_at) else None
                if (
                    not membership
                    or membership.status != PlayerMembershipStatus.ACTIVE
                    or (mem_exp is not None and mem_exp < now)
                ):
                    raise HTTPException(
                        status_code=status.HTTP_403_FORBIDDEN,
                        detail="This event is restricted to active club members",
                    )

        # 4. Duplicate Active Registration Check
        existing = await self.event_repo.get_active_registration_for_user(event_id, user_id)
        if existing:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"User already has an active registration ({existing.status.value}) for this event",
            )

        # 5. Capacity Check & Initial Status (under FOR UPDATE lock)
        counts = await self.event_repo.get_registration_counts(event_id)
        registered_count = counts["registered_count"]

        if event.capacity is None or registered_count < event.capacity:
            initial_status = EventRegistrationStatus.REGISTERED
        elif waitlist_if_full:
            initial_status = EventRegistrationStatus.WAITLISTED
        else:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Event is at full capacity",
            )

        from app.repositories.player_profile_repository import PlayerProfileRepository
        from app.repositories.user_repository import UserRepository
        from app.schemas.player_profile import build_player_registration_snapshot

        u_obj = await UserRepository(self.db).get_by_id(user_id)
        p_obj = await PlayerProfileRepository(self.db).get_by_user_id(user_id)
        snapshot = build_player_registration_snapshot(u_obj, p_obj)

        registration = EventRegistration(
            event_id=event_id,
            user_id=user_id,
            status=initial_status,
            registered_at=now,
            notes=notes,
            registration_snapshot=snapshot,
        )

        try:
            registration = await self.event_repo.create_registration(registration)
        except IntegrityError as exc:
            await self.db.rollback()
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="User already has an active registration for this event",
            ) from exc
        # Reload with user metadata
        full_reg = await self.event_repo.get_registration(registration.id)
        resp = self._to_registration_response(full_reg or registration)

        # Record canonical payment for registered players (paid or $0.00 free) when not handled by checkout
        if not is_staff and not skip_payment_creation and accepted_policy_version_ids:
            from app.services.club_policy_service import ClubPolicyService
            await ClubPolicyService(self.db).enforce_and_record_transaction_acceptances(
                club_id=event.club_id,
                user_id=user_id,
                activity="event",
                accepted_policy_version_ids=accepted_policy_version_ids,
                transaction_type="event",
                transaction_id=registration.id,
                transaction_reference=event.title,
                commit=False,
            )

        created_payment = None
        if not skip_payment_creation and initial_status == EventRegistrationStatus.REGISTERED:
            from app.models.payment import Payment, PaymentMethod, PaymentPurpose, PaymentStatus
            from app.repositories.payment_repository import PaymentRepository
            try:
                existing_pmt_stmt = select(Payment).where(
                    Payment.event_id == event.id,
                    Payment.player_id == user_id,
                    Payment.status.in_([PaymentStatus.SUCCEEDED, PaymentStatus.PENDING]),
                )
                created_payment = (await self.db.execute(existing_pmt_stmt)).scalars().first()
                if not created_payment:
                    pay_repo = PaymentRepository(self.db)
                    reference = await pay_repo.generate_reference()
                    fee_amount = Decimal(str(event.registration_fee or "0.00"))
                    is_free_ev = fee_amount <= Decimal("0.00")
                    is_collected = is_free_ev
                    created_payment = Payment(
                        reference=reference,
                        club_id=event.club_id,
                        player_id=user_id,
                        event_id=event.id,
                        amount=fee_amount,
                        currency=event.currency or "USD",
                        status=PaymentStatus.SUCCEEDED if is_collected else PaymentStatus.PENDING,
                        purpose=PaymentPurpose.EVENT,
                        payment_method=PaymentMethod.OTHER,
                        paid_at=now if is_collected else None,
                        fulfilled_at=now if is_collected else None,
                        fulfillment_status="fulfilled" if is_collected else "pending",
                        notes=f"{'Free event registration' if is_free_ev else 'Event registration (pending collection)'}: {event.title}",
                        created_by_user_id=user_id,
                    )
                    await pay_repo.create(created_payment)
            except Exception as exc:
                await self.db.rollback()
                raise HTTPException(
                    status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                    detail="Failed to record event payment. Registration cancelled.",
                ) from exc

        from app.core.events import enqueue_outbox_event
        from app.services.outbox_relay import dispatch_outbox_events_for_ids

        outbox_ids: list[str] = []
        try:
            event = await self.event_repo.get_by_id(event_id)
            if event:
                counts = await self.event_repo.get_registration_counts(event_id)
                outbox_ids.append(
                    await enqueue_outbox_event(
                        self.db,
                        event_type=WSEventType.EVENT_REGISTRATION_CREATED,
                        data={
                            "event_id": str(event.id),
                            "event_title": event.title,
                            "registration_id": str(registration.id),
                            "user_id": str(user_id),
                            "status": registration.status.value,
                            "registered_count": counts.get("registered_count", 0),
                        },
                        club_id=event.club_id,
                        user_id=user_id,
                        aggregate_type="event",
                        aggregate_id=event.id,
                    )
                )
                if created_payment is not None:
                    outbox_ids.append(
                        await enqueue_outbox_event(
                            self.db,
                            event_type="payment.confirmed" if created_payment.status.value == "succeeded" else "payment.created",
                            data={
                                "payment_id": str(created_payment.id),
                                "event_id": str(event.id),
                                "purpose": created_payment.purpose.value,
                                "amount": float(created_payment.amount),
                                "status": created_payment.status.value,
                                "club_id": str(event.club_id),
                                "player_id": str(user_id),
                                "reference": created_payment.reference,
                            },
                            club_id=event.club_id,
                            user_id=user_id,
                            aggregate_type="payment",
                            aggregate_id=created_payment.id,
                        )
                    )
                title = "Event Registration Confirmed" if initial_status == EventRegistrationStatus.REGISTERED else "Event Waitlist Confirmed"
                body = f"You are registered for '{event.title}'." if initial_status == EventRegistrationStatus.REGISTERED else f"You are waitlisted for '{event.title}'."
                notif_svc = NotificationService(self.db)
                await notif_svc.create_notification(
                    user_id=user_id,
                    club_id=event.club_id,
                    category="event",
                    title=title,
                    message=body,
                    data={"event_id": str(event.id)},
                    outbox_ids=outbox_ids,
                )
                await notif_svc.notify_club_staff(
                    club_id=event.club_id,
                    title="New Event Registration",
                    message=f"New player registered for '{event.title}'.",
                    category="event",
                    data={"event_id": str(event.id), "user_id": str(user_id)},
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

    async def cancel_registration(
        self,
        event_id: UUID,
        registration_id: UUID,
        actor_user_id: UUID,
        is_staff: bool = False,
    ) -> EventRegistrationResponse:
        async with _sqlite_event_guard(self.db, event_id):
            return await self._cancel_registration_locked(
                event_id=event_id,
                registration_id=registration_id,
                actor_user_id=actor_user_id,
                is_staff=is_staff,
            )

    async def _cancel_registration_locked(
        self,
        event_id: UUID,
        registration_id: UUID,
        actor_user_id: UUID,
        is_staff: bool = False,
    ) -> EventRegistrationResponse:
        """
        Cancel an active registration atomically under an Event row-level lock.
        If a REGISTERED spot is freed up and capacity remains available, deterministically
        promotes the earliest waitlisted player.
        """
        locked_event = await self.event_repo.lock_event_for_update(event_id)
        if not locked_event:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Event not found",
            )

        registration = await self.event_repo.get_registration(
            registration_id, event_id=event_id
        )
        if not registration:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Registration not found",
            )

        # Permission check: player can only cancel their own registration
        if not is_staff and registration.user_id != actor_user_id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You cannot cancel another player's registration",
            )

        if registration.status == EventRegistrationStatus.CANCELLED:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Registration is already cancelled",
            )

        was_registered = (registration.status == EventRegistrationStatus.REGISTERED)

        # Cancel current registration
        registration.status = EventRegistrationStatus.CANCELLED
        registration.cancelled_at = datetime.now(timezone.utc)
        await self.event_repo.update_registration(registration)

        # Deterministic Auto-Promotion from waitlist (verified under lock & live capacity count)
        promoted_user = None
        if was_registered and locked_event.capacity is not None:
            post_cancel_counts = await self.event_repo.get_registration_counts(event_id)
            if post_cancel_counts.get("registered_count", 0) < locked_event.capacity:
                next_waitlisted = await self.event_repo.get_next_waitlisted_registration(event_id)
                if next_waitlisted:
                    next_waitlisted.status = EventRegistrationStatus.REGISTERED
                    await self.event_repo.update_registration(next_waitlisted)
                    promoted_user = next_waitlisted

        # Refund canonical payment if paid, or cancel if still pending
        from sqlalchemy import select
        from app.models.payment import Payment, PaymentStatus
        stmt = select(Payment).where(
            Payment.event_id == event_id,
            Payment.player_id == registration.user_id,
            Payment.status.in_([PaymentStatus.SUCCEEDED, PaymentStatus.PENDING]),
        ).order_by(Payment.created_at.desc())
        pmt = (await self.db.execute(stmt)).scalars().first()
        if pmt:
            now_dt = datetime.now(timezone.utc)
            if pmt.status == PaymentStatus.SUCCEEDED and pmt.amount > Decimal("0"):
                pmt.status = PaymentStatus.REFUNDED
                pmt.refunded_amount = pmt.amount
                pmt.refund_reason = "Event registration cancelled by player"
                pmt.refunded_at = now_dt
            else:
                pmt.status = PaymentStatus.CANCELLED
                pmt.cancelled_at = now_dt
            pmt.status_changed_by_user_id = actor_user_id
            pmt.updated_at = now_dt
            await self.db.flush()

        resp = self._to_registration_response(registration)

        pending_notifications = []
        event = await self.event_repo.get_by_id(event_id)
        if event:
            try:
                notif_svc = NotificationService(self.db)
                n1 = await notif_svc.create_notification(
                    user_id=actor_user_id,
                    club_id=event.club_id,
                    category="event",
                    title="Event Registration Cancelled",
                    message=f"Your registration for '{event.title}' was cancelled.",
                    data={"event_id": str(event.id)},
                    dispatch_ws=False,
                )
                if n1 is not None:
                    pending_notifications.append(n1)
                if promoted_user:
                    n2 = await notif_svc.create_notification(
                        user_id=promoted_user.user_id,
                        club_id=event.club_id,
                        category="event",
                        title="Promoted from Event Waitlist",
                        message=f"A spot opened up and you are now registered for '{event.title}'.",
                        data={"event_id": str(event.id)},
                        dispatch_ws=False,
                    )
                    if n2 is not None:
                        pending_notifications.append(n2)
            except Exception:
                pass

        await self.db.commit()

        try:
            if event:
                counts = await self.event_repo.get_registration_counts(event_id)
                await dispatch_event(
                    event_type=WSEventType.EVENT_REGISTRATION_CANCELLED,
                    data={
                        "event_id": str(event.id),
                        "event_title": event.title,
                        "registration_id": str(registration.id),
                        "user_id": str(actor_user_id),
                        "status": registration.status.value,
                        "registered_count": counts.get("registered_count", 0),
                    },
                    club_id=event.club_id,
                    user_id=actor_user_id,
                )
                if pmt:
                    await dispatch_event(
                        event_type="payment.updated",
                        data={
                            "payment_id": str(pmt.id),
                            "event_id": str(event.id),
                            "status": pmt.status.value,
                            "club_id": str(event.club_id),
                            "player_id": str(registration.user_id),
                        },
                        club_id=event.club_id,
                        user_id=registration.user_id,
                    )
                if promoted_user:
                    await dispatch_event(
                        event_type=WSEventType.EVENT_REGISTRATION_CREATED,
                        data={
                            "event_id": str(event.id),
                            "event_title": event.title,
                            "registration_id": str(promoted_user.id),
                            "user_id": str(promoted_user.user_id),
                            "status": promoted_user.status.value,
                        },
                        club_id=event.club_id,
                        user_id=promoted_user.user_id,
                    )
                await NotificationService.push_notifications_ws(pending_notifications)
        except Exception:
            pass

        return resp

    async def mark_attendance(
        self,
        event_id: UUID,
        registration_id: UUID,
        club_id: UUID,
        attendance_status: EventRegistrationStatus,
    ) -> EventRegistrationResponse:
        """
        Mark attendance for a registered player (attended or no_show).
        Waitlisted or cancelled registrations cannot be marked attended.
        """
        if attendance_status not in (
            EventRegistrationStatus.ATTENDED,
            EventRegistrationStatus.NO_SHOW,
            EventRegistrationStatus.REGISTERED,
        ):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Status must be 'attended', 'no_show', or 'registered'",
            )

        # Verify event belongs to club (serialized under row lock)
        event = await self.event_repo.lock_event_for_update(event_id, club_id=club_id)
        if not event:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Event not found in this club",
            )

        registration = await self.event_repo.get_registration(
            registration_id, event_id=event_id
        )
        if not registration:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Registration not found",
            )

        if registration.status == EventRegistrationStatus.WAITLISTED:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Cannot mark attendance for a waitlisted player. Must be registered first.",
            )

        if registration.status == EventRegistrationStatus.CANCELLED:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Cannot mark attendance for a cancelled registration",
            )

        registration.status = attendance_status
        await self.event_repo.update_registration(registration)
        return self._to_registration_response(registration)

    async def promote_waitlisted(
        self,
        event_id: UUID,
        registration_id: UUID,
        club_id: UUID,
    ) -> EventRegistrationResponse:
        """Staff manually promotes a waitlisted player to registered, verifying capacity under lock."""
        event = await self.event_repo.lock_event_for_update(event_id, club_id=club_id)
        if not event:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Event not found in this club",
            )

        registration = await self.event_repo.get_registration(
            registration_id, event_id=event_id
        )
        if not registration:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Registration not found",
            )

        if registration.status != EventRegistrationStatus.WAITLISTED:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Only waitlisted registrations can be promoted. Current status: '{registration.status.value}'",
            )

        # Enforce capacity invariant
        if event.capacity is not None:
            counts = await self.event_repo.get_registration_counts(event.id)
            registered_count = counts.get("registered_count", 0)
            if registered_count >= event.capacity:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Event is at full capacity ({event.capacity} spots). Cannot promote waitlisted player.",
                )

        registration.status = EventRegistrationStatus.REGISTERED
        await self.event_repo.update_registration(registration)
        return self._to_registration_response(registration)

    async def list_event_registrations(
        self,
        event_id: UUID,
        club_id: UUID,
        registration_status: EventRegistrationStatus | None = None,
    ) -> list[EventRegistrationResponse]:
        """List registrations for an event (staff view)."""
        event = await self.event_repo.get_by_id(event_id, club_id=club_id)
        if not event:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Event not found in this club",
            )

        regs = await self.event_repo.list_registrations_for_event(
            event_id=event_id,
            status=registration_status,
        )
        return [self._to_registration_response(r) for r in regs]

    async def list_player_registrations(
        self,
        user_id: UUID,
        registration_status: EventRegistrationStatus | None = None,
    ) -> list[EventRegistrationResponse]:
        """List all event registrations for a given player."""
        regs = await self.event_repo.list_registrations_for_player(
            user_id=user_id,
            status=registration_status,
        )
        return [self._to_registration_response(r) for r in regs]

    async def get_player_event_detail(
        self,
        event_id: UUID,
        user: User,
    ) -> PlayerEventDetailResponse:
        """Fetch event detail for a player, including their active registration status."""
        event = await self.event_repo.get_by_id(event_id)
        if not event:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Event not found",
            )
        club = await ClubRepository(self.db).get_by_id(event.club_id)
        if not club or not club.is_active:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Club not found",
            )

        # Check visibility
        if event.status != EventStatus.PUBLISHED:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Event is not published",
            )

        now = datetime.now(timezone.utc)
        if event.visibility == EventVisibility.PRIVATE:
            # Check if user has an active registration (invited/registered by staff)
            active_reg = await self.event_repo.get_active_registration_for_user(event_id, user.id)
            if not active_reg:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="This is a private event",
                )
        elif event.visibility == EventVisibility.MEMBERS_ONLY:
            membership = await self.cpm_repo.get_by_user_and_club(user.id, event.club_id)
            mem_exp = _ensure_utc(membership.expires_at) if (membership and membership.expires_at) else None
            is_active_member = (
                membership is not None
                and membership.status == PlayerMembershipStatus.ACTIVE
                and (mem_exp is None or mem_exp >= now)
            )
            if not is_active_member:
                from app.repositories.club_membership_repository import ClubMembershipRepository
                sm = await ClubMembershipRepository(self.db).get_by_user_and_club(user.id, event.club_id)
                if sm and sm.is_active:
                    is_active_member = True
            if not is_active_member:
                # Allowed to view only if already registered (edge case), else 403
                active_reg = await self.event_repo.get_active_registration_for_user(event_id, user.id)
                if not active_reg:
                    raise HTTPException(
                        status_code=status.HTTP_403_FORBIDDEN,
                        detail="This event is restricted to active club members",
                    )

        detail = await self._to_event_detail_response(event)
        active_reg = await self.event_repo.get_active_registration_for_user(event_id, user.id)

        return PlayerEventDetailResponse(
            **detail.model_dump(),
            user_registration_status=active_reg.status if active_reg else None,
            user_registration_id=active_reg.id if active_reg else None,
            user_registered_at=active_reg.registered_at if active_reg else None,
        )

    # ─── Response Builders ────────────────────────────────────────────────────

    async def _to_event_detail_response(self, event: Event) -> EventDetailResponse:
        counts = await self.event_repo.get_registration_counts(event.id)
        registered_count = counts["registered_count"]

        available_spots = (
            max(0, event.capacity - registered_count)
            if event.capacity is not None
            else None
        )

        now = datetime.now(timezone.utc)
        opens_at = _ensure_utc(event.registration_opens_at)
        closes_at = _ensure_utc(event.registration_closes_at)
        start_at = _ensure_utc(event.start_at)

        is_open = False
        if event.status == EventStatus.PUBLISHED and event.registration_required:
            opens_ok = (opens_at is None) or (now >= opens_at)
            close_cutoff = closes_at or start_at
            closes_ok = (close_cutoff is None) or (now <= close_cutoff)
            is_open = opens_ok and closes_ok

        club_name = None
        club = getattr(event, "club", None) if "club" not in sa_inspect(event).unloaded else None
        if club and hasattr(club, "name"):
            club_name = club.name
        else:
            try:
                club = await self.club_repo.get_by_id(event.club_id)
                if club:
                    club_name = club.name
            except Exception:
                club = None

        custom_cover = event.cover_image_url
        resolved_cover = custom_cover.strip() if (custom_cover and custom_cover.strip()) else None

        # Priority 2: Club default
        if not resolved_cover and club and getattr(club, "default_event_banner_url", None):
            resolved_cover = club.default_event_banner_url.strip()

        # Priority 3: Platform default
        if not resolved_cover:
            from app.services.platform_banner_service import resolve_platform_default
            resolved_cover = resolve_platform_default("default_event_banner")

        return EventDetailResponse(
            id=event.id,
            club_id=event.club_id,
            title=event.title,
            description=event.description,
            cover_image_url=event.cover_image_url,
            resolved_cover_image_url=resolved_cover,
            event_type=event.event_type,
            event_type_label=event.event_type.value.capitalize(),
            status=event.status,
            status_label=event.status.value.capitalize(),
            visibility=event.visibility,
            visibility_label=event.visibility.value.replace("_", " ").capitalize(),
            start_at=_ensure_utc(event.start_at),
            end_at=_ensure_utc(event.end_at),
            location=event.location,
            club_name=club_name,
            capacity=event.capacity,
            registration_required=event.registration_required,
            registration_opens_at=_ensure_utc(event.registration_opens_at),
            registration_closes_at=_ensure_utc(event.registration_closes_at),
            registration_fee=event.registration_fee,
            currency=event.currency,
            created_by_user_id=event.created_by_user_id,
            created_at=_ensure_utc(event.created_at),
            updated_at=_ensure_utc(event.updated_at),
            registered_count=registered_count,
            waitlisted_count=counts["waitlisted_count"],
            cancelled_count=counts["cancelled_count"],
            attended_count=counts["attended_count"],
            no_show_count=counts["no_show_count"],
            available_spots=available_spots,
            is_registration_open=is_open,
        )

    def _to_registration_response(
        self,
        reg: EventRegistration,
    ) -> EventRegistrationResponse:
        snap = getattr(reg, "registration_snapshot", None) or {}
        user_name = snap.get("full_name") or snap.get("display_name")
        user_email = snap.get("email")
        if reg.user:
            user_email = user_email or reg.user.email
            user_name = user_name or reg.user.full_name or reg.user.email

        event_title = reg.event.title if reg.event else None
        event_start_at = _ensure_utc(reg.event.start_at) if reg.event else None

        return EventRegistrationResponse(
            id=reg.id,
            event_id=reg.event_id,
            user_id=reg.user_id,
            status=reg.status,
            status_label=reg.status.value.replace("_", " ").capitalize(),
            registered_at=_ensure_utc(reg.registered_at),
            cancelled_at=_ensure_utc(reg.cancelled_at),
            notes=reg.notes,
            user_full_name=user_name,
            user_name=user_name,
            user_email=user_email,
            event_title=event_title,
            event_start_at=event_start_at,
            created_at=_ensure_utc(reg.created_at),
            updated_at=_ensure_utc(reg.updated_at),
        )
