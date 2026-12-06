"""
Aught2 Pickleball — Payment Reconciliation & Expiry Engine

Handles:
1. Scheduled background reconciliation of unresolved online checkout sessions
   (`INITIATED`, `PENDING`, `PROCESSING`).
2. Gateway-authoritative verification (Cashfree, Razorpay, Stripe) with controlled
   exponential backoff and safe handling of temporary API/network failures.
3. Automatic expiration of abandoned checkout sessions past `expires_at`,
   only after querying the gateway for a late success.
4. Late recovery of verified gateway payments (even if previously marked expired,
   cancelled, or failed locally).
5. Immutable PaymentAuditLog recording and cross-role real-time WebSocket emission.
"""
from __future__ import annotations

import json
import logging
from datetime import datetime, timedelta, timezone
from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.payment.gateway import get_payment_gateway
from app.models.membership import SubscriptionStatus
from app.models.payment import Payment, PaymentMethod, PaymentPurpose, PaymentStatus
from app.repositories.member_subscription_repository import MemberSubscriptionRepository
from app.repositories.payment_repository import PaymentRepository

logger = logging.getLogger(__name__)

# Controlled exponential backoff schedule (seconds) for gateway retries
_BACKOFF_SCHEDULE_SECONDS = [30, 60, 120, 300, 600, 900, 1800]


def compute_next_backoff(attempts: int) -> timedelta:
    idx = min(max(attempts, 0), len(_BACKOFF_SCHEDULE_SECONDS) - 1)
    return timedelta(seconds=_BACKOFF_SCHEDULE_SECONDS[idx])


def _ensure_utc(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


class PaymentReconciliationService:
    """Service responsible for automatic & on-demand reconciliation of payment sessions."""

    def __init__(self, db: AsyncSession) -> None:
        self.db = db
        self.payment_repo = PaymentRepository(db)
        self.subscription_repo = MemberSubscriptionRepository(db)

    async def record_audit(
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
    ) -> None:
        await self.payment_repo.add_audit_log(
            payment_id=payment_id,
            from_status=from_status,
            to_status=to_status,
            trigger_source=trigger_source,
            provider_status=provider_status,
            provider_event_id=provider_event_id,
            actor_user_id=actor_user_id,
            message=message,
            details_json=json.dumps(details) if details else None,
        )

    async def _cancel_unpaid_subscription_if_needed(
        self,
        payment: Payment,
        *,
        reason: str,
        now: datetime,
    ) -> None:
        if not payment.subscription_id:
            return
        linked_sub = await self.subscription_repo.get_by_id(
            payment.subscription_id, club_id=payment.club_id
        )
        if not linked_sub:
            return
        # Never cancel a subscription that already has another succeeded payment
        other_paid = (
            await self.db.execute(
                select(Payment.id).where(
                    Payment.subscription_id == linked_sub.id,
                    Payment.id != payment.id,
                    Payment.status.in_([PaymentStatus.SUCCEEDED, PaymentStatus.TEST_SUCCESS]),
                )
            )
        ).scalars().first()
        if other_paid:
            return
        if linked_sub.status in (SubscriptionStatus.SCHEDULED, SubscriptionStatus.PENDING):
            linked_sub.status = SubscriptionStatus.CANCELLED
            linked_sub.cancelled_at = now
            linked_sub.cancellation_reason = reason
            linked_sub.updated_at = now

    async def _dispatch_status_events(
        self,
        payment: Payment,
        event_type: str,
        *,
        extra_data: dict[str, Any] | None = None,
    ) -> None:
        try:
            from app.core.events import EventType, dispatch_event

            purpose_val = (
                payment.purpose.value
                if hasattr(payment.purpose, "value")
                else str(payment.purpose)
            )
            status_val = (
                payment.status.value
                if hasattr(payment.status, "value")
                else str(payment.status)
            )
            payload_data = {
                "payment_id": str(payment.id),
                "reference": payment.reference,
                "purpose": purpose_val,
                "status": status_val,
                "amount": float(payment.amount),
                "club_id": str(payment.club_id),
                "player_id": str(payment.player_id),
                **(extra_data or {}),
            }
            await dispatch_event(
                event_type=event_type,
                data=payload_data,
                club_id=payment.club_id,
                user_id=payment.player_id,
            )

            if payment.subscription_id or payment.purpose == PaymentPurpose.MEMBERSHIP:
                sub_ui_status = (
                    "active"
                    if payment.status == PaymentStatus.SUCCEEDED
                    else (
                        "cancelled"
                        if payment.status == PaymentStatus.CANCELLED
                        else "payment_failed"
                    )
                )
                await dispatch_event(
                    event_type=EventType.PLAYER_MEMBERSHIP_UPDATED,
                    data={
                        "subscription_id": str(payment.subscription_id)
                        if payment.subscription_id
                        else None,
                        "club_id": str(payment.club_id),
                        "user_id": str(payment.player_id),
                        "status": sub_ui_status,
                        "payment_status": status_val,
                        "payment_reference": payment.reference,
                    },
                    club_id=payment.club_id,
                    user_id=payment.player_id,
                )
        except Exception as exc:
            logger.warning("Reconciliation WS dispatch warning for %s: %s", payment.id, exc)

    async def reconcile_payment(
        self,
        payment: Payment,
        *,
        trigger_source: str = "scheduler",
        actor_user_id: UUID | None = None,
        allow_late_recovery: bool = False,
    ) -> tuple[bool, str]:
        """
        Reconcile a single payment with its gateway and expiry policy.
        Returns `(changed, action_taken)`.
        """
        from app.services.payment_service import PaymentService

        now = datetime.now(timezone.utc)
        settings = get_settings()
        prev_status = payment.status

        if prev_status in (PaymentStatus.SUCCEEDED, PaymentStatus.TEST_SUCCESS, PaymentStatus.REFUNDED):
            return False, "already_settled"

        if prev_status in (PaymentStatus.FAILED, PaymentStatus.CANCELLED, PaymentStatus.EXPIRED):
            if not allow_late_recovery:
                return False, "already_terminal"

        # Valid cash / pay-at-desk pending-collection reservations are NOT abandoned gateway sessions
        prov_lower = (payment.provider or "direct").strip().lower()
        is_online_session = (
            payment.payment_method == PaymentMethod.ONLINE
            or bool(payment.provider_order_id)
            or prov_lower in ("cashfree", "razorpay", "stripe", "sandbox")
        )
        if not is_online_session:
            return False, "offline_collection_untouched"

        # Has a linked confirmed offline/pending booking/reg without provider order? Skip expiry.
        if (
            prov_lower == "direct"
            and not payment.provider_order_id
            and (
                payment.booking_id is not None
                or payment.event_id is not None
                or payment.lesson_id is not None
                or payment.tournament_id is not None
                or payment.league_id is not None
            )
        ):
            return False, "direct_reservation_pending_collection"

        expiry_minutes = max(1, int(getattr(settings, "PAYMENT_CHECKOUT_EXPIRY_MINUTES", 30) or 30))
        created_utc = _ensure_utc(payment.created_at) or now
        expires_at = _ensure_utc(payment.expires_at) or (created_utc + timedelta(minutes=expiry_minutes))
        if payment.expires_at is None:
            payment.expires_at = expires_at

        gw_ok = False
        gw_pay_id: str | None = None
        gw_err: str | None = None
        gw_status = "PENDING"

        # 1. Query external gateway directly if order exists
        if payment.provider_order_id and prov_lower in ("cashfree", "razorpay", "stripe"):
            gateway = get_payment_gateway(prov_lower)
            gw_ok, gw_pay_id, gw_err, gw_status = gateway.verify_order_status(
                order_id=payment.provider_order_id,
                expected_amount=payment.amount,
                expected_currency=payment.currency,
            )
            gw_status_upper = (gw_status or "").upper()
        else:
            gw_status_upper = "PENDING"

        # 2. Gateway reports verified PAID -> Promote & Fulfill atomically
        if gw_ok:
            payment.status = PaymentStatus.SUCCEEDED
            payment.paid_at = payment.paid_at or now
            payment.reconciled_at = now
            payment.last_reconciliation_error = None
            payment.next_reconciliation_at = None
            if gw_pay_id:
                payment.provider_payment_id = gw_pay_id
            payment.failure_reason = None
            payment.updated_at = now

            await self.record_audit(
                payment_id=payment.id,
                from_status=prev_status.value,
                to_status=PaymentStatus.SUCCEEDED.value,
                trigger_source=trigger_source,
                provider_status=gw_status_upper,
                actor_user_id=actor_user_id,
                message="Gateway verified payment completion during reconciliation.",
                details={"provider_payment_id": gw_pay_id},
            )

            svc = PaymentService(self.db)
            meta = svc._parse_payment_meta(payment)
            try:
                await svc._fulfill_activity_and_notify(
                    payment=payment,
                    meta=meta,
                    user_id=payment.player_id,
                )
                return True, "reconciled_succeeded"
            except Exception as exc:
                logger.error("Fulfillment error during reconciliation of %s: %s", payment.id, exc)
                await self.db.rollback()
                fresh = await self.payment_repo.get_by_id(payment.id)
                if fresh and fresh.status != PaymentStatus.REFUNDED:
                    fresh.status = PaymentStatus.REFUNDED
                    fresh.fulfillment_status = "failed"
                    fresh.fulfillment_error = str(exc)
                    fresh.refund_reason = (
                        f"Reconciled payment could not be fulfilled ({exc}). Automatic refund initiated."
                    )
                    fresh.refunded_at = now
                    fresh.refunded_amount = fresh.amount
                    fresh.reconciled_at = now
                    await self.record_audit(
                        payment_id=fresh.id,
                        from_status=PaymentStatus.SUCCEEDED.value,
                        to_status=PaymentStatus.REFUNDED.value,
                        trigger_source=trigger_source,
                        message=fresh.refund_reason,
                    )
                    await self.db.commit()
                    await self._dispatch_status_events(fresh, "payment.refunded")
                return True, "reconciled_refunded_on_conflict"

        # 3. Handle temporary gateway API / network failures gracefully with backoff
        if gw_status_upper in ("TIMEOUT", "NETWORK_ERROR", "API_ERROR", "ERROR", "CONFIG_ERROR"):
            payment.reconciliation_attempts = (payment.reconciliation_attempts or 0) + 1
            payment.reconciled_at = now
            payment.last_reconciliation_error = gw_err or gw_status_upper
            max_attempts = max(3, int(getattr(settings, "PAYMENT_RECONCILIATION_MAX_ATTEMPTS", 12) or 12))

            if (
                payment.reconciliation_attempts >= max_attempts
                and now >= (expires_at + timedelta(minutes=15))
                and prev_status.is_unresolved
            ):
                payment.status = PaymentStatus.EXPIRED
                payment.expired_at = now
                payment.fulfillment_status = "not_required"
                payment.failure_reason = (
                    "Payment session expired after repeated reconciliation attempts without gateway confirmation."
                )
                payment.next_reconciliation_at = None
                payment.updated_at = now
                await self._cancel_unpaid_subscription_if_needed(
                    payment, reason=payment.failure_reason, now=now
                )
                await self.record_audit(
                    payment_id=payment.id,
                    from_status=prev_status.value,
                    to_status=PaymentStatus.EXPIRED.value,
                    trigger_source=trigger_source,
                    provider_status=gw_status_upper,
                    actor_user_id=actor_user_id,
                    message=payment.failure_reason,
                )
                await self.db.commit()
                await self._dispatch_status_events(payment, "payment.expired")
                logger.warning(
                    "Payment %s (%s) expired after %d reconciliation errors: %s",
                    payment.id,
                    payment.reference,
                    payment.reconciliation_attempts,
                    gw_err,
                )
                return True, "expired_after_max_retries"

            payment.next_reconciliation_at = now + compute_next_backoff(payment.reconciliation_attempts)
            payment.updated_at = now
            await self.db.commit()
            logger.warning(
                "Gateway temporary error reconciling payment %s (%s), attempt %d: %s",
                payment.id,
                payment.reference,
                payment.reconciliation_attempts,
                gw_err,
            )
            return False, "deferred_backoff"

        # 4. Conclusive cancellation / user dropped
        if gw_status_upper in ("USER_DROPPED", "CANCELLED"):
            if prev_status == PaymentStatus.CANCELLED:
                return False, "already_cancelled"
            payment.status = PaymentStatus.CANCELLED
            payment.cancelled_at = now
            payment.reconciled_at = now
            payment.next_reconciliation_at = None
            payment.fulfillment_status = "not_required"
            payment.failure_reason = gw_err or "Payment was cancelled before completion"
            payment.updated_at = now
            await self._cancel_unpaid_subscription_if_needed(
                payment, reason=f"Payment cancelled: {gw_status_upper}", now=now
            )
            await self.record_audit(
                payment_id=payment.id,
                from_status=prev_status.value,
                to_status=PaymentStatus.CANCELLED.value,
                trigger_source=trigger_source,
                provider_status=gw_status_upper,
                actor_user_id=actor_user_id,
                message=payment.failure_reason,
            )
            await self.db.commit()
            await self._dispatch_status_events(payment, "payment.cancelled")
            return True, "reconciled_cancelled"

        # 5. Conclusive gateway failure
        if gw_status_upper in (
            "FAILED",
            "TERMINATED",
            "TERMINATION_REQUESTED",
            "AMOUNT_MISMATCH",
            "CURRENCY_MISMATCH",
        ):
            if prev_status == PaymentStatus.FAILED:
                return False, "already_failed"
            payment.status = PaymentStatus.FAILED
            payment.failed_at = now
            payment.reconciled_at = now
            payment.next_reconciliation_at = None
            payment.fulfillment_status = "not_required"
            payment.failure_reason = gw_err or f"Gateway reported {gw_status_upper}"
            payment.updated_at = now
            await self._cancel_unpaid_subscription_if_needed(
                payment, reason=f"Payment failed: {gw_status_upper}", now=now
            )
            await self.record_audit(
                payment_id=payment.id,
                from_status=prev_status.value,
                to_status=PaymentStatus.FAILED.value,
                trigger_source=trigger_source,
                provider_status=gw_status_upper,
                actor_user_id=actor_user_id,
                message=payment.failure_reason,
            )
            await self.db.commit()
            await self._dispatch_status_events(payment, "payment.failed")
            return True, "reconciled_failed"

        # 6. Gateway order explicitly expired OR local checkout window elapsed without completion
        if gw_status_upper == "EXPIRED" or (prev_status.is_unresolved and now >= expires_at):
            if prev_status == PaymentStatus.EXPIRED:
                return False, "already_expired"
            payment.status = PaymentStatus.EXPIRED
            payment.expired_at = now
            payment.reconciled_at = now
            payment.next_reconciliation_at = None
            payment.fulfillment_status = "not_required"
            payment.failure_reason = (
                gw_err
                if gw_status_upper == "EXPIRED" and gw_err
                else "Payment session expired before completion"
            )
            payment.updated_at = now
            await self._cancel_unpaid_subscription_if_needed(
                payment, reason="Checkout session expired without completion", now=now
            )
            await self.record_audit(
                payment_id=payment.id,
                from_status=prev_status.value,
                to_status=PaymentStatus.EXPIRED.value,
                trigger_source=trigger_source,
                provider_status=gw_status_upper,
                actor_user_id=actor_user_id,
                message=payment.failure_reason,
            )
            await self.db.commit()
            await self._dispatch_status_events(payment, "payment.expired")
            return True, "reconciled_expired"

        # 7. Still unresolved & within session expiry window -> update reconciliation timestamp & backoff
        payment.reconciled_at = now
        payment.reconciliation_attempts = (payment.reconciliation_attempts or 0) + 1
        payment.next_reconciliation_at = now + compute_next_backoff(min(payment.reconciliation_attempts, 3))
        if prev_status == PaymentStatus.INITIATED and gw_status_upper == "ACTIVE":
            payment.status = PaymentStatus.PENDING
            await self.record_audit(
                payment_id=payment.id,
                from_status=prev_status.value,
                to_status=PaymentStatus.PENDING.value,
                trigger_source=trigger_source,
                provider_status=gw_status_upper,
                actor_user_id=actor_user_id,
                message="Checkout session active at gateway; awaiting payment confirmation.",
            )
            await self.db.commit()
            return True, "promoted_to_pending"

        payment.updated_at = now
        await self.db.commit()
        return False, "still_pending"

    async def reconcile_unresolved_batch(
        self,
        *,
        limit: int = 50,
        trigger_source: str = "scheduler",
    ) -> dict[str, int]:
        """Find eligible unresolved transactions and reconcile them safely."""
        now = datetime.now(timezone.utc)
        candidates = await self.payment_repo.list_unresolved_for_reconciliation(now=now, limit=limit)
        stats = {
            "checked": 0,
            "succeeded": 0,
            "failed": 0,
            "cancelled": 0,
            "expired": 0,
            "still_pending": 0,
            "errors": 0,
        }
        for candidate in candidates:
            stats["checked"] += 1
            try:
                # Re-fetch fresh row inside current session transaction
                fresh = await self.payment_repo.get_by_id(candidate.id)
                if not fresh or not fresh.status.is_unresolved:
                    continue
                changed, action = await self.reconcile_payment(
                    fresh, trigger_source=trigger_source
                )
                if action in ("reconciled_succeeded",):
                    stats["succeeded"] += 1
                elif action in ("reconciled_failed",):
                    stats["failed"] += 1
                elif action in ("reconciled_cancelled",):
                    stats["cancelled"] += 1
                elif action in ("reconciled_expired", "expired_after_max_retries"):
                    stats["expired"] += 1
                elif changed:
                    stats["still_pending"] += 1
                else:
                    stats["still_pending"] += 1
            except Exception as exc:
                stats["errors"] += 1
                logger.exception("Error reconciling payment %s: %s", candidate.id, exc)
                try:
                    await self.db.rollback()
                except Exception:
                    pass
        return stats
