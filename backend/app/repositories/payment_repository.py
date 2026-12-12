"""
Aught2 Pickleball — Payment Repository (Phase 13)

Database access layer for payments.
All queries enforce tenant isolation (club_id scoping where appropriate).
"""
from __future__ import annotations

from datetime import date, datetime, time, timezone
from decimal import Decimal
import json
from typing import Any
from uuid import UUID

from sqlalchemy import func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models.booking import Booking
from app.models.event import Event
from app.models.league import League
from app.models.lesson import Lesson
from app.models.membership import MemberSubscription
from app.models.payment import (
    Payment,
    PaymentAuditLog,
    PaymentMethod,
    PaymentPurpose,
    PaymentStatus,
    PaymentWebhookEvent,
)
from app.models.tournament import Tournament


class PaymentRepository:
    """Repository for managing Payment persistence."""

    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    async def create(self, payment: Payment) -> Payment:
        """Persist a new Payment record, safely retrying on reference unique collisions."""
        import uuid

        for attempt in range(4):
            try:
                async with self.db.begin_nested():
                    self.db.add(payment)
                    await self.db.flush()
                await self.db.refresh(payment)
                return payment
            except IntegrityError as exc:
                err_msg = str(exc).lower()
                if "reference" in err_msg and attempt < 3:
                    year = datetime.now(timezone.utc).year
                    payment.reference = f"A2P-{year}-{uuid.uuid4().hex[:8].upper()}"
                    continue
                raise
        return payment

    async def get_by_id(
        self,
        payment_id: UUID,
        club_id: UUID | None = None,
        *,
        for_update: bool = False,
    ) -> Payment | None:
        """
        Fetch a payment by ID, optionally enforcing club scoping.
        Eagerly loads related models.
        """
        stmt = (
            select(Payment)
            .options(
                selectinload(Payment.club),
                selectinload(Payment.player),
                selectinload(Payment.subscription).selectinload(MemberSubscription.plan),
                selectinload(Payment.booking).selectinload(Booking.court),
                selectinload(Payment.tournament),
                selectinload(Payment.event),
                selectinload(Payment.lesson),
                selectinload(Payment.league),
                selectinload(Payment.created_by),
                selectinload(Payment.status_changed_by),
            )
            .where(Payment.id == payment_id)
        )
        if club_id is not None:
            stmt = stmt.where(Payment.club_id == club_id)
        if for_update:
            stmt = stmt.with_for_update()

        result = await self.db.execute(stmt)
        return result.scalar_one_or_none()

    async def get_by_reference(
        self,
        reference: str,
        club_id: UUID | None = None,
    ) -> Payment | None:
        """Fetch a payment by unique reference."""
        stmt = (
            select(Payment)
            .options(
                selectinload(Payment.club),
                selectinload(Payment.player),
                selectinload(Payment.subscription).selectinload(MemberSubscription.plan),
                selectinload(Payment.booking).selectinload(Booking.court),
                selectinload(Payment.tournament),
                selectinload(Payment.event),
                selectinload(Payment.lesson),
                selectinload(Payment.league),
            )
            .where(Payment.reference == reference)
        )
        if club_id is not None:
            stmt = stmt.where(Payment.club_id == club_id)

        result = await self.db.execute(stmt)
        return result.scalar_one_or_none()

    async def get_by_provider_order_id(
        self,
        provider_order_id: str,
    ) -> Payment | None:
        """Fetch a payment by provider order ID."""
        stmt = (
            select(Payment)
            .options(
                selectinload(Payment.club),
                selectinload(Payment.player),
                selectinload(Payment.subscription).selectinload(MemberSubscription.plan),
                selectinload(Payment.booking).selectinload(Booking.court),
                selectinload(Payment.tournament),
                selectinload(Payment.event),
                selectinload(Payment.lesson),
                selectinload(Payment.league),
            )
            .where(Payment.provider_order_id == provider_order_id)
        )
        result = await self.db.execute(stmt)
        return result.scalar_one_or_none()

    async def list_by_club(
        self,
        club_id: UUID,
        status: PaymentStatus | None = None,
        purpose: PaymentPurpose | None = None,
        player_id: UUID | None = None,
        subscription_id: UUID | None = None,
        payment_method: PaymentMethod | None = None,
        date_from: date | datetime | None = None,
        date_to: date | datetime | None = None,
        limit: int = 100,
        offset: int = 0,
    ) -> list[Payment]:
        """
        List payments for a club with optional filtering and ordering (newest first).
        """
        stmt = (
            select(Payment)
            .options(
                selectinload(Payment.club),
                selectinload(Payment.player),
                selectinload(Payment.subscription).selectinload(MemberSubscription.plan),
                selectinload(Payment.booking).selectinload(Booking.court),
                selectinload(Payment.tournament),
                selectinload(Payment.event),
                selectinload(Payment.lesson),
                selectinload(Payment.league),
            )
            .where(Payment.club_id == club_id)
        )

        if status is not None:
            stmt = stmt.where(Payment.status == status)
        if purpose is not None:
            stmt = stmt.where(Payment.purpose == purpose)
        if player_id is not None:
            stmt = stmt.where(Payment.player_id == player_id)
        if subscription_id is not None:
            stmt = stmt.where(Payment.subscription_id == subscription_id)
        if payment_method is not None:
            stmt = stmt.where(Payment.payment_method == payment_method)

        if date_from is not None:
            if isinstance(date_from, date) and not isinstance(date_from, datetime):
                dt_from = datetime.combine(date_from, time.min, tzinfo=timezone.utc)
            else:
                dt_from = date_from
            stmt = stmt.where(Payment.created_at >= dt_from)

        if date_to is not None:
            if isinstance(date_to, date) and not isinstance(date_to, datetime):
                dt_to = datetime.combine(date_to, time.max, tzinfo=timezone.utc)
            else:
                dt_to = date_to
            stmt = stmt.where(Payment.created_at <= dt_to)

        stmt = stmt.order_by(Payment.created_at.desc()).limit(limit).offset(offset)
        result = await self.db.execute(stmt)
        return list(result.scalars().all())

    async def list_by_player(
        self,
        player_id: UUID,
        status: PaymentStatus | None = None,
        purpose: PaymentPurpose | None = None,
        date_from: date | datetime | None = None,
        date_to: date | datetime | None = None,
        limit: int = 100,
        offset: int = 0,
    ) -> list[Payment]:
        """
        List payments for a specific player across clubs (newest first).
        """
        stmt = (
            select(Payment)
            .options(
                selectinload(Payment.club),
                selectinload(Payment.subscription).selectinload(MemberSubscription.plan),
                selectinload(Payment.booking).selectinload(Booking.court),
                selectinload(Payment.tournament),
                selectinload(Payment.event),
                selectinload(Payment.lesson),
                selectinload(Payment.league),
            )
            .where(Payment.player_id == player_id)
        )

        if status is not None:
            stmt = stmt.where(Payment.status == status)
        if purpose is not None:
            stmt = stmt.where(Payment.purpose == purpose)

        if date_from is not None:
            if isinstance(date_from, date) and not isinstance(date_from, datetime):
                dt_from = datetime.combine(date_from, time.min, tzinfo=timezone.utc)
            else:
                dt_from = date_from
            stmt = stmt.where(Payment.created_at >= dt_from)

        if date_to is not None:
            if isinstance(date_to, date) and not isinstance(date_to, datetime):
                dt_to = datetime.combine(date_to, time.max, tzinfo=timezone.utc)
            else:
                dt_to = date_to
            stmt = stmt.where(Payment.created_at <= dt_to)

        stmt = stmt.order_by(Payment.created_at.desc()).limit(limit).offset(offset)
        result = await self.db.execute(stmt)
        return list(result.scalars().all())

    async def get_club_summary(self, club_id: UUID) -> dict:
        """
        Calculate aggregated payment metrics for a club:
          - total_count
          - succeeded_count
          - pending_count
          - failed_count
          - refunded_count
          - total_amount_collected (succeeded only)
          - total_refunded_amount
          - net_collected
        """
        # Count by status
        stmt = (
            select(Payment.status, func.count(Payment.id))
            .where(Payment.club_id == club_id)
            .group_by(Payment.status)
        )
        res = await self.db.execute(stmt)
        counts = dict(res.all())

        total_count = sum(counts.values())
        initiated_count = counts.get(PaymentStatus.INITIATED, 0)
        succeeded_count = counts.get(PaymentStatus.SUCCEEDED, 0)
        pending_count = counts.get(PaymentStatus.PENDING, 0) + counts.get(PaymentStatus.PROCESSING, 0)
        failed_count = counts.get(PaymentStatus.FAILED, 0)
        cancelled_count = counts.get(PaymentStatus.CANCELLED, 0)
        expired_count = counts.get(PaymentStatus.EXPIRED, 0)
        refunded_count = counts.get(PaymentStatus.REFUNDED, 0) + counts.get(PaymentStatus.PARTIALLY_REFUNDED, 0)

        # Sum of active pending amounts (genuine pending/processing dues only)
        pending_sum_stmt = (
            select(func.coalesce(func.sum(Payment.amount), 0))
            .where(Payment.club_id == club_id)
            .where(
                Payment.status.in_([
                    PaymentStatus.PENDING,
                    PaymentStatus.PROCESSING,
                ])
            )
        )
        pending_sum_res = await self.db.execute(pending_sum_stmt)
        pending_amount = Decimal(str(pending_sum_res.scalar() or 0))

        # Sum of all settled amounts (gross collected before refunds)
        sum_stmt = (
            select(func.coalesce(func.sum(Payment.amount), 0))
            .where(Payment.club_id == club_id)
            .where(
                Payment.status.in_([
                    PaymentStatus.SUCCEEDED,
                    PaymentStatus.REFUNDED,
                    PaymentStatus.PARTIALLY_REFUNDED,
                ])
            )
        )
        sum_res = await self.db.execute(sum_stmt)
        total_amount = Decimal(str(sum_res.scalar() or 0))

        # Sum of refunded amounts
        ref_stmt = (
            select(func.coalesce(func.sum(Payment.refunded_amount), 0))
            .where(Payment.club_id == club_id)
        )
        ref_res = await self.db.execute(ref_stmt)
        total_refunded = Decimal(str(ref_res.scalar() or 0))
        net_collected = max(Decimal("0.00"), total_amount - total_refunded)

        return {
            "total_count": total_count,
            "initiated_count": initiated_count,
            "succeeded_count": succeeded_count,
            "pending_count": pending_count,
            "failed_count": failed_count,
            "cancelled_count": cancelled_count,
            "expired_count": expired_count,
            "refunded_count": refunded_count,
            "pending_amount": pending_amount,
            "total_amount_collected": total_amount,
            "total_refunded_amount": total_refunded,
            "net_collected": net_collected,
            "currency": "USD",
        }

    async def get_by_provider_order_id(self, order_id: str) -> Payment | None:
        stmt = (
            select(Payment)
            .options(
                selectinload(Payment.club),
                selectinload(Payment.player),
                selectinload(Payment.subscription).selectinload(MemberSubscription.plan),
                selectinload(Payment.booking).selectinload(Booking.court),
                selectinload(Payment.tournament),
                selectinload(Payment.event),
                selectinload(Payment.lesson),
                selectinload(Payment.league),
            )
            .where(Payment.provider_order_id == order_id)
        )
        res = await self.db.execute(stmt)
        return res.scalar_one_or_none()

    async def get_by_idempotency_key(self, idempotency_key: str) -> Payment | None:
        stmt = (
            select(Payment)
            .options(
                selectinload(Payment.club),
                selectinload(Payment.player),
                selectinload(Payment.subscription).selectinload(MemberSubscription.plan),
                selectinload(Payment.booking).selectinload(Booking.court),
                selectinload(Payment.tournament),
                selectinload(Payment.event),
                selectinload(Payment.lesson),
                selectinload(Payment.league),
            )
            .where(Payment.idempotency_key == idempotency_key)
        )
        res = await self.db.execute(stmt)
        return res.scalar_one_or_none()

    async def list_unresolved_for_reconciliation(
        self,
        now: datetime,
        limit: int = 50,
    ) -> list[Payment]:
        stmt = (
            select(Payment)
            .options(
                selectinload(Payment.club),
                selectinload(Payment.player),
                selectinload(Payment.subscription).selectinload(MemberSubscription.plan),
                selectinload(Payment.booking).selectinload(Booking.court),
                selectinload(Payment.tournament),
                selectinload(Payment.event),
                selectinload(Payment.lesson),
                selectinload(Payment.league),
            )
            .where(
                Payment.status.in_([
                    PaymentStatus.INITIATED,
                    PaymentStatus.PENDING,
                    PaymentStatus.PROCESSING,
                ])
            )
            .where(
                or_(
                    Payment.next_reconciliation_at.is_(None),
                    Payment.next_reconciliation_at <= now,
                )
            )
            .order_by(Payment.created_at.asc())
            .limit(limit)
        )
        res = await self.db.execute(stmt)
        return list(res.scalars().all())

    async def list_unresolved_for_player(
        self,
        player_id: UUID,
        club_id: UUID | None = None,
        purpose: PaymentPurpose | None = None,
    ) -> list[Payment]:
        stmt = (
            select(Payment)
            .where(Payment.player_id == player_id)
            .where(
                Payment.status.in_([
                    PaymentStatus.INITIATED,
                    PaymentStatus.PENDING,
                    PaymentStatus.PROCESSING,
                ])
            )
            .order_by(Payment.created_at.desc())
        )
        if club_id is not None:
            stmt = stmt.where(Payment.club_id == club_id)
        if purpose is not None:
            stmt = stmt.where(Payment.purpose == purpose)
        res = await self.db.execute(stmt)
        return list(res.scalars().all())

    async def add_audit_log(
        self,
        *,
        payment_id: UUID,
        from_status: str | None,
        to_status: str,
        trigger_source: str,
        provider_status: str | None = None,
        provider_event_id: str | None = None,
        actor_user_id: UUID | None = None,
        message: str | None = None,
        details: dict[str, Any] | None = None,
        details_json: str | None = None,
    ) -> PaymentAuditLog:
        resolved_json = details_json or (json.dumps(details) if details else None)
        entry = PaymentAuditLog(
            payment_id=payment_id,
            from_status=from_status,
            to_status=to_status,
            trigger_source=trigger_source,
            provider_status=provider_status,
            provider_event_id=provider_event_id,
            actor_user_id=actor_user_id,
            message=message,
            details_json=resolved_json,
        )
        self.db.add(entry)
        await self.db.flush()
        return entry

    async def list_audit_logs(self, payment_id: UUID) -> list[PaymentAuditLog]:
        stmt = (
            select(PaymentAuditLog)
            .where(PaymentAuditLog.payment_id == payment_id)
            .order_by(PaymentAuditLog.created_at.asc())
        )
        res = await self.db.execute(stmt)
        return list(res.scalars().all())

    async def get_webhook_event(self, event_id: str) -> PaymentWebhookEvent | None:
        stmt = select(PaymentWebhookEvent).where(PaymentWebhookEvent.event_id == event_id)
        res = await self.db.execute(stmt)
        return res.scalar_one_or_none()

    async def record_webhook_event(
        self,
        *,
        provider: str,
        event_id: str,
        event_type: str | None = None,
        provider_order_id: str | None = None,
        provider_payment_id: str | None = None,
        payment_id: UUID | None = None,
        signature_verified: bool = False,
        processing_status: str = "received",
        payload_hash: str | None = None,
        error_message: str | None = None,
    ) -> PaymentWebhookEvent:
        evt = PaymentWebhookEvent(
            provider=provider,
            event_id=event_id,
            event_type=event_type,
            provider_order_id=provider_order_id,
            provider_payment_id=provider_payment_id,
            payment_id=payment_id,
            signature_verified=signature_verified,
            processing_status=processing_status,
            payload_hash=payload_hash,
            error_message=error_message,
        )
        self.db.add(evt)
        await self.db.flush()
        return evt

    async def generate_reference(self, year: int | None = None) -> str:
        """
        Generate the next unique reference in format A2P-YYYY-NNNNNN.
        Deterministic, audit-safe, sequential.
        """
        if year is None:
            year = datetime.now(timezone.utc).year

        prefix = f"A2P-{year}-"
        stmt = (
            select(Payment.reference)
            .where(Payment.reference.like(f"{prefix}%"))
        )
        res = await self.db.execute(stmt)
        max_seq = 0
        for ref in res.scalars().all():
            parts = str(ref).split("-")
            if len(parts) == 3 and parts[2].isdigit():
                seq = int(parts[2])
                if seq > max_seq:
                    max_seq = seq

        return f"A2P-{year}-{max_seq + 1:06d}"
