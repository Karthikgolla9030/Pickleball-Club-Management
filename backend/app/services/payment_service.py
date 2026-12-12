"""
Aught2 Pickleball — Payment Service (Phase 13)

Business logic and validation for payments.
Enforces:
  - Tenant isolation (payments belong to exactly one club).
  - Cross-player and cross-club integrity:
      payment.player_id == subscription.player_membership.user_id
      payment.club_id == subscription.club_id
  - Controlled lifecycle state transitions.
  - Snapshotting payment amounts (historical immutability).
  - No gateway SDK dependencies or API calls in Phase 13.
"""
from __future__ import annotations

import hashlib
import json
import logging
import uuid
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from typing import Any
from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.payment.gateway import DirectPaymentGateway, get_payment_gateway
from app.models.booking import Booking, BookingStatus, BookingType
from app.models.club_player_membership import PlayerMembershipStatus
from app.models.court import CourtStatus
from app.models.membership import MemberSubscription, PlanStatus, SubscriptionStatus
from app.models.payment import (
    Payment,
    PaymentMethod,
    PaymentPurpose,
    PaymentStatus,
)
from app.models.lesson import LessonStatus
from app.models.tournament import TournamentStatus
from app.repositories.booking_repository import BookingRepository
from app.repositories.club_player_membership_repository import ClubPlayerMembershipRepository
from app.repositories.club_repository import ClubRepository
from app.repositories.court_repository import CourtRepository
from app.repositories.event_repository import EventRepository
from app.repositories.league_repository import LeagueRepository
from app.repositories.lesson_repository import LessonRegistrationRepository, LessonRepository
from app.repositories.member_subscription_repository import MemberSubscriptionRepository
from app.repositories.membership_plan_repository import MembershipPlanRepository
from app.repositories.payment_repository import PaymentRepository
from app.repositories.tournament_repository import TournamentRepository
from app.repositories.user_repository import UserRepository
from app.services.lesson_service import _ensure_utc
from app.schemas.payment import (
    CheckoutAuthorizeRequest,
    CheckoutAuthorizeResponse,
    CheckoutCancelRequest,
    CheckoutInitiateRequest,
    CheckoutInitiateResponse,
    CheckoutPriceBreakdown,
    CheckoutStatusResponse,
    CheckoutVerifyRequest,
    CheckoutVerifyResponse,
    CreatePaymentRequest,
    PaymentAuditLogResponse,
    PaymentResponse,
    PaymentSummaryResponse,
    PlayerPaymentResponse,
)

logger = logging.getLogger(__name__)


def _first_non_none(*values: Any) -> Any:
    """Return the first value that is not None and not an empty string (preserves 0 / Decimal('0'))."""
    for val in values:
        if val is not None and str(val).strip() != "":
            return val
    return None


def _is_gateway_configured(settings: Any) -> bool:
    """Return True only when an external payment gateway with real credentials is active."""
    provider = (getattr(settings, "PAYMENT_PROVIDER", None) or "direct").strip().lower()
    if provider == "cashfree":
        app_id = getattr(settings, "CASHFREE_APP_ID", None) or ""
        secret = getattr(settings, "CASHFREE_SECRET_KEY", None) or ""
        return bool(app_id and secret and "mock" not in app_id.lower() and "mock" not in secret.lower())
    if provider == "stripe":
        return bool(getattr(settings, "STRIPE_SECRET_KEY", None) and getattr(settings, "STRIPE_PUBLISHABLE_KEY", None))
    if provider == "razorpay":
        key_id = getattr(settings, "RAZORPAY_KEY_ID", None) or ""
        key_secret = getattr(settings, "RAZORPAY_KEY_SECRET", None) or ""
        return bool(key_id and key_secret and "mock" not in key_secret.lower())
    return False


class PaymentService:
    """Service handling payment creation, status transitions, and queries."""

    # Authoritative lifecycle transitions
    ALLOWED_TRANSITIONS: dict[PaymentStatus, set[PaymentStatus]] = {
        PaymentStatus.INITIATED: {
            PaymentStatus.PENDING,
            PaymentStatus.PROCESSING,
            PaymentStatus.SUCCEEDED,
            PaymentStatus.FAILED,
            PaymentStatus.CANCELLED,
            PaymentStatus.EXPIRED,
        },
        PaymentStatus.PENDING: {
            PaymentStatus.PROCESSING,
            PaymentStatus.SUCCEEDED,
            PaymentStatus.FAILED,
            PaymentStatus.CANCELLED,
            PaymentStatus.EXPIRED,
        },
        PaymentStatus.PROCESSING: {
            PaymentStatus.SUCCEEDED,
            PaymentStatus.FAILED,
            PaymentStatus.CANCELLED,
            PaymentStatus.EXPIRED,
        },
        PaymentStatus.SUCCEEDED: {
            PaymentStatus.REFUNDED,
            PaymentStatus.PARTIALLY_REFUNDED,
        },
        # Manual staff overrides cannot transition terminal failure/cancelled/expired states;
        # only server-verified gateway reconciliation / signed webhooks can recover late captures.
        PaymentStatus.FAILED: set(),
        PaymentStatus.CANCELLED: set(),
        PaymentStatus.EXPIRED: set(),
        PaymentStatus.REFUNDED: set(),    # Terminal
        PaymentStatus.PARTIALLY_REFUNDED: {
            PaymentStatus.REFUNDED,
        },
    }

    def __init__(self, db: AsyncSession) -> None:
        self.db = db
        self.payment_repo = PaymentRepository(db)
        self.club_repo = ClubRepository(db)
        self.subscription_repo = MemberSubscriptionRepository(db)
        self.user_repo = UserRepository(db)
        self.player_membership_repo = ClubPlayerMembershipRepository(db)
        self.court_repo = CourtRepository(db)
        self.booking_repo = BookingRepository(db)
        self.tournament_repo = TournamentRepository(db)
        self.event_repo = EventRepository(db)
        self.lesson_repo = LessonRepository(db)
        self.lesson_reg_repo = LessonRegistrationRepository(db)
        self.league_repo = LeagueRepository(db)
        self.plan_repo = MembershipPlanRepository(db)

    @staticmethod
    def _parse_payment_meta(payment: Payment) -> dict[str, Any]:
        """Extract structured metadata JSON from payment.notes `[META]{...}` payloads."""
        if not payment.notes or "[META]" not in payment.notes:
            return {}
        try:
            return json.loads(payment.notes.split("[META]", 1)[1])
        except Exception:
            return {}

    @staticmethod
    def _upsert_payment_meta(payment: Payment, meta: dict[str, Any]) -> None:
        """Preserve any human-readable prefix before `[META]` while updating metadata JSON."""
        human_prefix = ""
        if payment.notes:
            human_prefix = payment.notes.split("[META]", 1)[0].strip() if "[META]" in payment.notes else payment.notes.strip()
        meta_json = f"[META]{json.dumps(meta)}"
        payment.notes = f"{human_prefix}\n{meta_json}" if human_prefix else meta_json

    async def _record_policy_acceptances_for_payment(
        self,
        *,
        payment: Payment,
        meta: dict[str, Any],
        user_id: UUID,
        fallback_transaction_id: UUID | None = None,
        transaction_type: str | None = None,
    ) -> None:
        """
        Verify mandatory policies and persist ClubPolicyAcceptance rows atomically.

        For pending paid membership subscriptions/renewals, validates mandatory policies
        upfront and keeps accepted version IDs inside payment metadata without creating
        ClubPolicyAcceptance rows until the payment transitions to SUCCEEDED.
        """
        from app.services.club_policy_service import ClubPolicyService

        raw_ids = meta.get("accepted_policy_version_ids") or []
        accepted_ids: list[UUID] = []
        for vid in raw_ids:
            if not vid:
                continue
            try:
                accepted_ids.append(UUID(str(vid)))
            except (ValueError, TypeError) as exc:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Invalid club policy version ID: {vid}",
                ) from exc

        policy_svc = ClubPolicyService(self.db)
        if payment.purpose == PaymentPurpose.MEMBERSHIP and payment.status != PaymentStatus.SUCCEEDED:
            verified = await policy_svc.verify_mandatory_policies_accepted(
                club_id=payment.club_id,
                user_id=user_id,
                activity=payment.purpose.value,
                accepted_policy_version_ids=accepted_ids,
            )
            if verified or accepted_ids:
                meta["accepted_policy_version_ids"] = [str(v) for v in accepted_ids]
                self._upsert_payment_meta(payment, meta)
            return

        tx_id = fallback_transaction_id or payment.subscription_id or payment.booking_id or payment.id
        tx_type = transaction_type or meta.get("policy_transaction_type") or payment.purpose.value
        await policy_svc.enforce_and_record_transaction_acceptances(
            club_id=payment.club_id,
            user_id=user_id,
            activity=payment.purpose.value,
            accepted_policy_version_ids=accepted_ids,
            transaction_type=tx_type,
            transaction_id=tx_id,
            transaction_reference=payment.reference,
            commit=False,
        )

    async def _fulfill_membership_subscription_for_payment(
        self,
        *,
        payment: Payment,
        meta: dict[str, Any],
    ) -> dict[str, Any]:
        """
        Authoritative membership subscription creation / upgrade / renewal / activation
        driven by the payment record state. Never activates a subscription unless
        payment.status == PaymentStatus.SUCCEEDED.
        """
        from app.repositories.membership_plan_repository import MembershipPlanRepository
        from app.services.membership_plan_service import MembershipPlanService

        now_dt = datetime.now(timezone.utc)
        today = date.today()
        is_paid_succeeded = payment.status == PaymentStatus.SUCCEEDED

        if payment.subscription_id:
            sub = await self.subscription_repo.get_by_id(payment.subscription_id, club_id=payment.club_id)
            if not sub:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Referenced membership subscription was not found.",
                )
            if is_paid_succeeded:
                if sub.status == SubscriptionStatus.SCHEDULED and sub.start_date <= today <= sub.end_date:
                    # Expire any prior ACTIVE subscription before activating this subscription cleanly
                    other_active_stmt = select(MemberSubscription).where(
                        MemberSubscription.player_membership_id == sub.player_membership_id,
                        MemberSubscription.club_id == payment.club_id,
                        MemberSubscription.status == SubscriptionStatus.ACTIVE,
                        MemberSubscription.id != sub.id,
                    )
                    for old_sub in (await self.db.execute(other_active_stmt)).scalars().all():
                        old_sub.status = SubscriptionStatus.EXPIRED
                        old_sub.updated_at = now_dt
                    await self.db.flush()

                    sub.status = SubscriptionStatus.ACTIVE
                    sub.updated_at = now_dt
                    if sub.player_membership_id:
                        pm = await self.player_membership_repo.get_by_id(sub.player_membership_id)
                        if pm and pm.status != PlayerMembershipStatus.ACTIVE:
                            pm.status = PlayerMembershipStatus.ACTIVE
                            if not pm.joined_at:
                                pm.joined_at = now_dt
                            pm.updated_at = now_dt
                await self.db.flush()

            plan_name = sub.plan.name if sub.plan else "Membership Plan"
            lifecycle_st = (
                "active"
                if (is_paid_succeeded and sub.status == SubscriptionStatus.ACTIVE)
                else ("scheduled" if (is_paid_succeeded and sub.status == SubscriptionStatus.SCHEDULED) else "payment_pending")
            )
            return {
                "subscription_id": str(sub.id),
                "plan_id": str(sub.membership_plan_id),
                "plan_name": plan_name,
                "status": sub.status.value if is_paid_succeeded else "pending",
                "lifecycle_state": lifecycle_st,
                "start_date": sub.start_date.isoformat(),
                "end_date": sub.end_date.isoformat(),
                "payment_status": payment.status.value,
            }

        if "plan_id" not in meta:
            return {"status": "pending" if not is_paid_succeeded else "active"}

        plan_id = UUID(str(meta["plan_id"]))
        plan = await MembershipPlanRepository(self.db).get_by_id(plan_id, club_id=payment.club_id)
        if not plan:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Membership plan not found in this club.",
            )

        requested_start: date | None = None
        if meta.get("start_date"):
            try:
                requested_start = date.fromisoformat(str(meta["start_date"])[:10])
            except ValueError:
                requested_start = None
        effective_start = max(requested_start, today) if requested_start else today

        pm = await self.player_membership_repo.get_by_user_and_club(
            user_id=payment.player_id,
            club_id=payment.club_id,
        )
        will_activate_immediately = is_paid_succeeded and effective_start <= today
        if not pm:
            pm = await self.player_membership_repo.create(
                user_id=payment.player_id,
                club_id=payment.club_id,
                status=PlayerMembershipStatus.ACTIVE if will_activate_immediately else PlayerMembershipStatus.INACTIVE,
                joined_at=now_dt,
            )
        elif will_activate_immediately and pm.status in (PlayerMembershipStatus.INACTIVE, PlayerMembershipStatus.EXPIRED):
            pm = await self.player_membership_repo.update(
                pm,
                status=PlayerMembershipStatus.ACTIVE,
                joined_at=pm.joined_at or now_dt,
                clear_expires_at=True,
            )

        existing = await self.subscription_repo.get_active_or_scheduled_for_player_in_club(
            player_membership_id=pm.id,
            club_id=payment.club_id,
        )
        is_renewal = str(meta.get("transaction_type") or "").lower() == "renewal"

        if is_paid_succeeded:
            sub = None
            target_start = effective_start
            target_status = (
                SubscriptionStatus.ACTIVE if target_start <= today else SubscriptionStatus.SCHEDULED
            )

            if existing:
                existing_pmts = list(getattr(existing, "payments", None) or [])
                existing_has_succeeded = any(
                    p.status in (PaymentStatus.SUCCEEDED, PaymentStatus.PARTIALLY_REFUNDED)
                    for p in existing_pmts
                )
                if (
                    existing.status == SubscriptionStatus.SCHEDULED
                    and not existing_has_succeeded
                    and existing.membership_plan_id == plan.id
                ):
                    # Activate matching pending scheduled subscription on payment success (or keep SCHEDULED if future start_date)
                    existing.start_date = target_start
                    existing.end_date = MembershipPlanService.calculate_end_date(
                        start=target_start,
                        unit=plan.duration_unit,
                    )
                    existing.status = target_status
                    existing.updated_at = now_dt
                    sub = existing
                elif existing.status == SubscriptionStatus.SCHEDULED and not existing_has_succeeded:
                    # Unpaid prior scheduled attempt for another plan -> cancel cleanly
                    existing.status = SubscriptionStatus.CANCELLED
                    existing.cancelled_at = now_dt
                    existing.cancellation_reason = "Superseded by completed subscription payment"
                    existing.updated_at = now_dt
                    await self.db.flush()
                elif existing.status == SubscriptionStatus.ACTIVE:
                    if is_renewal and existing.membership_plan_id == plan.id and existing.end_date >= today and not requested_start:
                        target_start = max(existing.end_date + timedelta(days=1), today)
                        target_status = (
                            SubscriptionStatus.ACTIVE if target_start <= today else SubscriptionStatus.SCHEDULED
                        )
                    # Expire superseded free/prior subscription cleanly when switching/upgrading/renewing
                    existing.status = SubscriptionStatus.EXPIRED
                    existing.updated_at = now_dt
                    await self.db.flush()

            if sub is None:
                end_date = MembershipPlanService.calculate_end_date(
                    start=target_start,
                    unit=plan.duration_unit,
                )
                sub = await self.subscription_repo.create(
                    club_id=payment.club_id,
                    player_membership_id=pm.id,
                    membership_plan_id=plan.id,
                    start_date=target_start,
                    end_date=end_date,
                    status=target_status,
                    auto_renew=True,
                )

            payment.subscription_id = sub.id
            await self.db.flush()
            return {
                "subscription_id": str(sub.id),
                "plan_id": str(plan.id),
                "plan_name": plan.name,
                "status": sub.status.value,
                "lifecycle_state": "active" if sub.status == SubscriptionStatus.ACTIVE else "scheduled",
                "start_date": sub.start_date.isoformat(),
                "end_date": sub.end_date.isoformat(),
                "payment_status": payment.status.value,
            }

        # Payment is PENDING (not yet collected): create a SCHEDULED subscription if no active subscription
        # would conflict, so both Player Side and Club Side accurately reflect pending upgrade state.
        if existing:
            existing_pmts = list(getattr(existing, "payments", None) or [])
            existing_has_succeeded = any(
                p.status in (PaymentStatus.SUCCEEDED, PaymentStatus.PARTIALLY_REFUNDED)
                for p in existing_pmts
            )
            if existing.status == SubscriptionStatus.SCHEDULED and not existing_has_succeeded:
                existing.status = SubscriptionStatus.CANCELLED
                existing.cancelled_at = now_dt
                existing.cancellation_reason = "Superseded by newer checkout session"
                existing.updated_at = now_dt
                await self.db.flush()
                existing = None

        if not existing:
            end_date = MembershipPlanService.calculate_end_date(
                start=effective_start,
                unit=plan.duration_unit,
            )
            sub = await self.subscription_repo.create(
                club_id=payment.club_id,
                player_membership_id=pm.id,
                membership_plan_id=plan.id,
                start_date=effective_start,
                end_date=end_date,
                status=SubscriptionStatus.SCHEDULED,
                auto_renew=True,
            )
            payment.subscription_id = sub.id
            await self.db.flush()
            return {
                "subscription_id": str(sub.id),
                "plan_id": str(plan.id),
                "plan_name": plan.name,
                "status": "pending",
                "lifecycle_state": "payment_pending",
                "start_date": sub.start_date.isoformat(),
                "end_date": sub.end_date.isoformat(),
                "payment_status": payment.status.value,
            }

        return {
            "subscription_id": str(existing.id),
            "plan_id": str(plan.id),
            "plan_name": plan.name,
            "status": "pending",
            "lifecycle_state": "payment_pending",
            "start_date": existing.start_date.isoformat(),
            "end_date": existing.end_date.isoformat(),
            "payment_status": payment.status.value,
        }

    def validate_status_transition(
        self,
        current_status: PaymentStatus,
        target_status: PaymentStatus,
    ) -> None:
        """
        Enforce state machine rules. Raises HTTP 400 on illegal transitions.
        Arbitrary mutation via PATCH is strictly forbidden.
        """
        allowed = self.ALLOWED_TRANSITIONS.get(current_status, set())
        if target_status not in allowed:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=(
                    f"Invalid payment status transition from '{current_status.value}' "
                    f"to '{target_status.value}'"
                ),
            )

    async def create_membership_payment(
        self,
        club_id: UUID,
        payload: CreatePaymentRequest,
        created_by_user_id: UUID | None,
    ) -> PaymentResponse:
        """
        Create a new payment record for a membership subscription.
        Validates:
          - Club existence
          - Subscription existence and club match
          - Player existence, membership in club, and ownership of subscription
          - Amount > 0
          - Purpose == membership
        """
        # 1. Verify club exists
        club = await self.club_repo.get_by_id(club_id)
        if not club:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Club not found",
            )

        # 2. Phase 13 purpose check
        if payload.purpose != PaymentPurpose.MEMBERSHIP:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Only 'membership' purpose is supported in Phase 13",
            )

        # 3. Membership payment requires subscription_id
        if not payload.subscription_id:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="subscription_id is required for membership payments",
            )

        # 4. Verify subscription exists in THIS club
        subscription = await self.subscription_repo.get_by_id(
            payload.subscription_id,
            club_id=club_id,
        )
        if not subscription:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Member subscription not found in this club",
            )

        # 5. Verify player exists
        player_user = await self.user_repo.get_by_id(payload.player_id)
        if not player_user or not player_user.is_active:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Player user not found or inactive",
            )

        # 6. Verify player owns this subscription
        if (
            not subscription.player_membership
            or subscription.player_membership.user_id != payload.player_id
        ):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Subscription does not belong to the specified player",
            )

        # 7. Verify player belongs to club
        pm = await self.player_membership_repo.get_by_user_and_club(
            user_id=payload.player_id,
            club_id=club_id,
        )
        if not pm or pm.status != PlayerMembershipStatus.ACTIVE:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Player is not an active member of this club",
            )

        # 8. Amount validation
        if payload.amount <= Decimal("0"):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Payment amount must be greater than zero",
            )

        # 9. Generate deterministic unique reference
        reference = await self.payment_repo.generate_reference()

        # 10. Persist payment
        payment = Payment(
            reference=reference,
            club_id=club_id,
            player_id=payload.player_id,
            subscription_id=payload.subscription_id,
            amount=payload.amount,
            currency=payload.currency,
            status=PaymentStatus.PENDING,
            purpose=payload.purpose,
            payment_method=payload.payment_method,
            notes=payload.notes,
            created_by_user_id=created_by_user_id,
        )

        created_payment = await self.payment_repo.create(payment)
        # Fetch eager loaded instance
        full_payment = await self.payment_repo.get_by_id(created_payment.id, club_id=club_id)
        return PaymentResponse.from_orm_model(full_payment)

    async def mark_as_processing(
        self,
        club_id: UUID,
        payment_id: UUID,
        actor_id: UUID | None,
    ) -> PaymentResponse:
        """Transition payment from pending to processing."""
        payment = await self.payment_repo.get_by_id(payment_id, club_id=club_id)
        if not payment:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Payment not found in this club",
            )

        self.validate_status_transition(payment.status, PaymentStatus.PROCESSING)

        payment.status = PaymentStatus.PROCESSING
        payment.status_changed_by_user_id = actor_id
        payment.updated_at = datetime.now(timezone.utc)
        await self.db.flush()

        full = await self.payment_repo.get_by_id(payment_id, club_id=club_id)
        return PaymentResponse.from_orm_model(full)

    async def mark_as_succeeded(
        self,
        club_id: UUID,
        payment_id: UUID,
        actor_id: UUID | None,
    ) -> PaymentResponse:
        """
        Transition payment to succeeded (e.g. for cash, bank_transfer, or confirmed online payment).
        Sets paid_at timestamp and records audit actor.
        """
        payment = await self.payment_repo.get_by_id(payment_id, club_id=club_id)
        if not payment:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Payment not found in this club",
            )

        # Idempotent: If payment already succeeded, return cleanly without duplicate processing
        if payment.status == PaymentStatus.SUCCEEDED:
            full = await self.payment_repo.get_by_id(payment_id, club_id=club_id)
            return PaymentResponse.from_orm_model(full)

        self.validate_status_transition(payment.status, PaymentStatus.SUCCEEDED)

        now = datetime.now(timezone.utc)
        payment.status = PaymentStatus.SUCCEEDED
        payment.paid_at = now
        payment.status_changed_by_user_id = actor_id
        payment.updated_at = now

        meta = self._parse_payment_meta(payment)
        membership_info: dict[str, Any] | None = None

        # If this payment is for a membership subscription/plan checkout, fulfill/activate it atomically
        if payment.purpose == PaymentPurpose.MEMBERSHIP or payment.subscription_id or "plan_id" in meta:
            membership_info = await self._fulfill_membership_subscription_for_payment(
                payment=payment,
                meta=meta,
            )

        if meta.get("accepted_policy_version_ids") or (
            payment.subscription_id and payment.created_by_user_id == payment.player_id
        ):
            await self._record_policy_acceptances_for_payment(
                payment=payment,
                meta=meta,
                user_id=payment.player_id,
                fallback_transaction_id=payment.subscription_id or payment.booking_id or payment.id,
                transaction_type=meta.get("policy_transaction_type") or payment.purpose.value,
            )

        from app.core.events import EventType, enqueue_outbox_event
        from app.services.notification_service import NotificationService
        from app.services.outbox_relay import dispatch_outbox_events_for_ids

        outbox_ids: list[str] = []
        try:
            notif_svc = NotificationService(self.db)
            if payment.subscription_id:
                plan_name = (membership_info or {}).get("plan_name") or "Membership Plan"
                sub_status = (membership_info or {}).get("status", "active")
                if sub_status == "scheduled":
                    start_str = (membership_info or {}).get("start_date") or ""
                    await notif_svc.create_notification(
                        user_id=payment.player_id,
                        club_id=club_id,
                        category="membership",
                        title="Payment Succeeded — Membership Scheduled",
                        message=f"Payment for '{plan_name}' was received. Your subscription is scheduled to activate on {start_str}.",
                        data={"subscription_id": str(payment.subscription_id), "payment_id": str(payment.id)},
                        outbox_ids=outbox_ids,
                    )
                else:
                    await notif_svc.create_notification(
                        user_id=payment.player_id,
                        club_id=club_id,
                        category="membership",
                        title="Payment Succeeded — Membership Active",
                        message=f"Payment for '{plan_name}' was received. Your subscription is now active!",
                        data={"subscription_id": str(payment.subscription_id), "payment_id": str(payment.id)},
                        outbox_ids=outbox_ids,
                    )
            else:
                curr_str = payment.currency.value if hasattr(payment.currency, "value") else str(payment.currency)
                await notif_svc.create_notification(
                    user_id=payment.player_id,
                    club_id=club_id,
                    category="payment",
                    title="Payment Succeeded",
                    message=f"Your payment of {curr_str} {payment.amount} has been successfully processed.",
                    data={
                        "resource_type": "payment",
                        "resource_id": str(payment.id),
                        "amount": float(payment.amount),
                        "idempotency_key": f"payment_succeeded_{payment.id}",
                    },
                    mandatory=True,
                    outbox_ids=outbox_ids,
                )
        except Exception:
            pass

        if payment.subscription_id or payment.purpose == PaymentPurpose.MEMBERSHIP:
            outbox_ids.append(
                await enqueue_outbox_event(
                    self.db,
                    event_type=EventType.PLAYER_MEMBERSHIP_UPDATED,
                    data={
                        "subscription_id": str(payment.subscription_id) if payment.subscription_id else None,
                        "club_id": str(club_id),
                        "user_id": str(payment.player_id),
                        "status": (membership_info or {}).get("status", "active"),
                        "plan_id": (membership_info or {}).get("plan_id"),
                        "plan_name": (membership_info or {}).get("plan_name"),
                    },
                    club_id=club_id,
                    user_id=payment.player_id,
                    aggregate_type="membership",
                    aggregate_id=payment.subscription_id or payment.id,
                )
            )
        outbox_ids.append(
            await enqueue_outbox_event(
                self.db,
                event_type="payment.confirmed",
                data={
                    "payment_id": str(payment.id),
                    "purpose": payment.purpose.value,
                    "amount": float(payment.amount),
                    "club_id": str(club_id),
                    "player_id": str(payment.player_id),
                    "reference": payment.reference,
                },
                club_id=club_id,
                user_id=payment.player_id,
                aggregate_type="payment",
                aggregate_id=payment.id,
            )
        )

        await self.db.commit()

        # Dispatch committed outbox events immediately (failures stay pending for relay retry)
        try:
            await dispatch_outbox_events_for_ids(self.db, outbox_ids)
        except Exception:
            pass

        full = await self.payment_repo.get_by_id(payment_id, club_id=club_id)
        return PaymentResponse.from_orm_model(full)

    async def mark_as_failed(
        self,
        club_id: UUID,
        payment_id: UUID,
        actor_id: UUID | None,
        failure_reason: str,
    ) -> PaymentResponse:
        """
        Transition payment to failed.
        Preserves payment record for auditability, records failed_at and reason.
        """
        payment = await self.payment_repo.get_by_id(payment_id, club_id=club_id)
        if not payment:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Payment not found in this club",
            )

        if payment.status == PaymentStatus.FAILED:
            full = await self.payment_repo.get_by_id(payment_id, club_id=club_id)
            return PaymentResponse.from_orm_model(full)

        self.validate_status_transition(payment.status, PaymentStatus.FAILED)

        now = datetime.now(timezone.utc)
        payment.status = PaymentStatus.FAILED
        payment.failed_at = now
        payment.failure_reason = failure_reason
        payment.status_changed_by_user_id = actor_id
        payment.updated_at = now

        # If this failed payment was for an unactivated scheduled subscription, cancel it
        # so the player is not left with an unpaid scheduled subscription blocking retry.
        if payment.subscription_id:
            sub = await self.subscription_repo.get_by_id(payment.subscription_id, club_id=club_id)
            if sub and sub.status == SubscriptionStatus.SCHEDULED:
                sub.status = SubscriptionStatus.CANCELLED
                sub.cancelled_at = now
                sub.cancellation_reason = f"Payment failed: {failure_reason}"
                sub.updated_at = now

        await self.db.flush()

        pending_fail_notif = None
        try:
            from app.services.notification_service import NotificationService
            notif_svc = NotificationService(self.db)
            curr_str = payment.currency.value if hasattr(payment.currency, "value") else str(payment.currency)
            pending_fail_notif = await notif_svc.create_notification(
                user_id=payment.player_id,
                club_id=club_id,
                category="payment",
                title="Payment Failed",
                message=f"Payment for {curr_str} {payment.amount} failed. Reason: {failure_reason}",
                data={
                    "resource_type": "payment",
                    "resource_id": str(payment.id),
                    "failure_reason": failure_reason,
                    "idempotency_key": f"payment_failed_{payment.id}",
                },
                mandatory=True,
                dispatch_ws=False,
            )
        except Exception:
            pass

        await self.db.commit()

        try:
            from app.core.events import EventType, dispatch_event
            from app.services.notification_service import NotificationService
            if payment.subscription_id:
                await dispatch_event(
                    event_type=EventType.PLAYER_MEMBERSHIP_UPDATED,
                    data={
                        "subscription_id": str(payment.subscription_id),
                        "club_id": str(club_id),
                        "user_id": str(payment.player_id),
                        "status": "cancelled",
                    },
                    club_id=club_id,
                    user_id=payment.player_id,
                )
            await dispatch_event(
                event_type="payment.failed",
                data={
                    "payment_id": str(payment.id),
                    "purpose": payment.purpose.value,
                    "club_id": str(club_id),
                    "player_id": str(payment.player_id),
                },
                club_id=club_id,
                user_id=payment.player_id,
            )
            await NotificationService.push_notification_ws(pending_fail_notif)
        except Exception:
            pass

        full = await self.payment_repo.get_by_id(payment_id, club_id=club_id)
        return PaymentResponse.from_orm_model(full)

    async def cancel_payment(
        self,
        club_id: UUID,
        payment_id: UUID,
        actor_id: UUID | None,
        cancellation_reason: str | None = None,
    ) -> PaymentResponse:
        """
        Cancel a pending or processing payment.
        Does NOT delete the record. Preserves audit history.
        """
        payment = await self.payment_repo.get_by_id(payment_id, club_id=club_id)
        if not payment:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Payment not found in this club",
            )

        if payment.status == PaymentStatus.CANCELLED:
            full = await self.payment_repo.get_by_id(payment_id, club_id=club_id)
            return PaymentResponse.from_orm_model(full)

        self.validate_status_transition(payment.status, PaymentStatus.CANCELLED)

        now = datetime.now(timezone.utc)
        payment.status = PaymentStatus.CANCELLED
        payment.cancelled_at = now
        payment.status_changed_by_user_id = actor_id
        payment.updated_at = now
        if cancellation_reason:
            if payment.notes:
                payment.notes = f"{payment.notes} | Cancellation: {cancellation_reason}"
            else:
                payment.notes = f"Cancellation: {cancellation_reason}"

        if payment.subscription_id:
            sub = await self.subscription_repo.get_by_id(payment.subscription_id, club_id=club_id)
            if sub and sub.status == SubscriptionStatus.SCHEDULED:
                sub.status = SubscriptionStatus.CANCELLED
                sub.cancelled_at = now
                sub.cancellation_reason = cancellation_reason or "Payment cancelled"
                sub.updated_at = now

        await self.db.commit()

        try:
            from app.core.events import EventType, dispatch_event
            if payment.subscription_id:
                await dispatch_event(
                    event_type=EventType.PLAYER_MEMBERSHIP_UPDATED,
                    data={
                        "subscription_id": str(payment.subscription_id),
                        "club_id": str(club_id),
                        "user_id": str(payment.player_id),
                        "status": "cancelled",
                    },
                    club_id=club_id,
                    user_id=payment.player_id,
                )
            await dispatch_event(
                event_type="payment.cancelled",
                data={
                    "payment_id": str(payment.id),
                    "purpose": payment.purpose.value,
                    "club_id": str(club_id),
                    "player_id": str(payment.player_id),
                },
                club_id=club_id,
                user_id=payment.player_id,
            )
        except Exception:
            pass

        full = await self.payment_repo.get_by_id(payment_id, club_id=club_id)
        return PaymentResponse.from_orm_model(full)

    async def refund_payment(
        self,
        club_id: UUID,
        payment_id: UUID,
        actor_id: UUID | None,
        amount: Decimal | None = None,
        refund_reason: str = "Refund requested",
    ) -> PaymentResponse:
        """
        Refund a succeeded payment (in full or partially).
        Updates refunded_amount, status, and audits timestamp and actor.
        """
        payment = await self.payment_repo.get_by_id(payment_id, club_id=club_id)
        if not payment:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Payment not found in this club",
            )

        if payment.status not in (PaymentStatus.SUCCEEDED, PaymentStatus.PARTIALLY_REFUNDED):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Cannot refund a payment in '{payment.status.value}' status",
            )

        refund_amt = amount if amount is not None else payment.amount
        if refund_amt <= Decimal("0"):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Refund amount must be greater than zero",
            )

        existing_refunded = payment.refunded_amount or Decimal("0.00")
        new_total_refunded = existing_refunded + refund_amt
        if new_total_refunded > payment.amount:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Total refunded ({new_total_refunded}) exceeds payment amount ({payment.amount})",
            )

        target_status = (
            PaymentStatus.REFUNDED
            if new_total_refunded == payment.amount
            else PaymentStatus.PARTIALLY_REFUNDED
        )

        prev_status_val = payment.status.value
        prov_lower = (payment.provider or "").strip().lower()
        provider_refund_id: str | None = None
        if prov_lower in ("cashfree", "razorpay", "stripe") and (
            payment.provider_payment_id or payment.provider_order_id
        ):
            gateway = get_payment_gateway(prov_lower)
            ref_ok, prov_ref_id, ref_err, _ = gateway.issue_refund(
                payment_id=payment.provider_payment_id or "",
                order_id=payment.provider_order_id,
                amount=refund_amt,
                currency=payment.currency,
                refund_id=f"ref_{payment.reference}_{uuid.uuid4().hex[:6]}",
                reason=refund_reason,
            )
            if not ref_ok:
                raise HTTPException(
                    status_code=status.HTTP_502_BAD_GATEWAY,
                    detail=ref_err or "Gateway refund request failed",
                )
            provider_refund_id = prov_ref_id

        now = datetime.now(timezone.utc)
        payment.status = target_status
        payment.refunded_amount = new_total_refunded
        payment.refund_reason = refund_reason
        payment.refunded_at = now
        payment.reconciled_at = now
        payment.status_changed_by_user_id = actor_id
        payment.updated_at = now
        await self.payment_repo.add_audit_log(
            payment_id=payment.id,
            from_status=prev_status_val,
            to_status=target_status.value,
            trigger_source="staff_refund",
            provider_event_id=provider_refund_id,
            actor_user_id=actor_id,
            message=f"Refunded {payment.currency} {refund_amt}: {refund_reason}",
        )
        await self.db.flush()

        pending_refund_notif = None
        try:
            from app.services.notification_service import NotificationService
            notif_svc = NotificationService(self.db)
            pending_refund_notif = await notif_svc.create_notification(
                user_id=payment.player_id,
                club_id=club_id,
                category="payment",
                title="Payment Refunded",
                message=f"Refund of {payment.currency} {refund_amt} processed for transaction {payment.reference}. Reason: {refund_reason}",
                data={
                    "payment_id": str(payment.id),
                    "refund_amount": float(refund_amt),
                    "reason": refund_reason,
                },
                dispatch_ws=False,
            )
        except Exception:
            pass

        await self.db.commit()

        try:
            from app.core.events import dispatch_event
            from app.services.notification_service import NotificationService
            await dispatch_event(
                event_type="payment.refunded",
                data={
                    "payment_id": str(payment.id),
                    "purpose": payment.purpose.value,
                    "club_id": str(club_id),
                    "player_id": str(payment.player_id),
                    "refund_amount": float(refund_amt),
                },
                club_id=club_id,
                user_id=payment.player_id,
            )
            await NotificationService.push_notification_ws(pending_refund_notif)
        except Exception:
            pass

        full = await self.payment_repo.get_by_id(payment_id, club_id=club_id)
        return PaymentResponse.from_orm_model(full)

    async def record_service_payment(
        self,
        club_id: UUID,
        player_id: UUID,
        amount: Decimal,
        purpose: PaymentPurpose,
        currency: str = "USD",
        payment_method: PaymentMethod = PaymentMethod.ONLINE,
        status: PaymentStatus = PaymentStatus.SUCCEEDED,
        notes: str | None = None,
        booking_id: UUID | None = None,
        tournament_id: UUID | None = None,
        event_id: UUID | None = None,
        lesson_id: UUID | None = None,
        league_id: UUID | None = None,
        subscription_id: UUID | None = None,
        created_by_user_id: UUID | None = None,
    ) -> Payment:
        """
        Generic helper used by other service domains (court bookings, tournaments,
        events, lessons, leagues) to persist real canonical transactions in the payments ledger.
        """
        reference = await self.payment_repo.generate_reference()
        now = datetime.now(timezone.utc)
        payment = Payment(
            reference=reference,
            club_id=club_id,
            player_id=player_id,
            subscription_id=subscription_id,
            booking_id=booking_id,
            tournament_id=tournament_id,
            event_id=event_id,
            lesson_id=lesson_id,
            league_id=league_id,
            amount=amount,
            currency=currency,
            status=status,
            purpose=purpose,
            payment_method=payment_method,
            notes=notes,
            created_by_user_id=created_by_user_id or player_id,
            paid_at=now if status == PaymentStatus.SUCCEEDED else None,
        )
        return await self.payment_repo.create(payment)

    async def get_club_payment(
        self,
        club_id: UUID,
        payment_id: UUID,
    ) -> PaymentResponse:
        """Get staff payment detail, scoped to club."""
        payment = await self.payment_repo.get_by_id(payment_id, club_id=club_id)
        if not payment:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Payment not found in this club",
            )
        return PaymentResponse.from_orm_model(payment)

    async def list_club_payments(
        self,
        club_id: UUID,
        status: PaymentStatus | None = None,
        purpose: PaymentPurpose | None = None,
        player_id: UUID | None = None,
        subscription_id: UUID | None = None,
        payment_method: PaymentMethod | None = None,
        date_from: date | None = None,
        date_to: date | None = None,
        limit: int = 100,
        offset: int = 0,
    ) -> list[PaymentResponse]:
        """List payments for staff management with filters."""
        payments = await self.payment_repo.list_by_club(
            club_id=club_id,
            status=status,
            purpose=purpose,
            player_id=player_id,
            subscription_id=subscription_id,
            payment_method=payment_method,
            date_from=date_from,
            date_to=date_to,
            limit=limit,
            offset=offset,
        )
        return [PaymentResponse.from_orm_model(p) for p in payments]

    async def get_payment_summary(self, club_id: UUID) -> PaymentSummaryResponse:
        """Return aggregated summary metrics for club payments."""
        club = await self.club_repo.get_by_id(club_id)
        if not club:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Club not found",
            )
        summary = await self.payment_repo.get_club_summary(club_id)
        return PaymentSummaryResponse(**summary)

    async def get_player_payment(
        self,
        user_id: UUID,
        payment_id: UUID,
    ) -> PlayerPaymentResponse:
        """Get payment detail for authenticated player (own payments only)."""
        payment = await self.payment_repo.get_by_id(payment_id)
        if not payment or payment.player_id != user_id:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Payment not found",
            )
        return PlayerPaymentResponse.from_orm_model(payment)

    async def reconcile_player_payments(self, user_id: UUID) -> int:
        """
        Safely and idempotently create missing Payment records for existing confirmed/cancelled
        player bookings and registrations without duplicating records or fabricating paid successes.
        """
        from sqlalchemy import and_, or_, select
        from app.models.club_player_membership import ClubPlayerMembership
        from app.models.competition import Team, TeamMember
        from app.models.court import Court
        from app.models.event import Event, EventRegistration, EventRegistrationStatus
        from app.models.league import League, LeagueStatus
        from app.models.lesson import Lesson, LessonRegistration, LessonRegistrationStatus
        from app.models.tournament import Tournament
        from app.models.tournament_registration import RegistrationStatus, TournamentRegistration

        def _safe_decimal(val: Any) -> Decimal:
            try:
                return Decimal(str(_first_non_none(val, "0.00"))).quantize(Decimal("0.01"))
            except Exception:
                return Decimal("0.00")

        async def _persist_reconciled_payment(pmt_obj: Payment) -> bool:
            """Insert reconciled payment inside a savepoint and flush so next reference increments cleanly."""
            nonlocal created_count
            try:
                async with self.db.begin_nested():
                    self.db.add(pmt_obj)
                    await self.db.flush()
                created_count += 1
                return True
            except Exception as item_err:
                logger.warning(f"Skipping reconciled payment item for user {user_id}: {item_err}")
                return False

        created_count = 0

        # Load existing player payments once for fast O(1) duplicate prevention
        existing_stmt = select(Payment).where(Payment.player_id == user_id)
        existing_payments = list((await self.db.execute(existing_stmt)).scalars().all())
        paid_booking_ids = {p.booking_id for p in existing_payments if p.booking_id}
        paid_tournament_ids = {p.tournament_id for p in existing_payments if p.tournament_id}
        paid_event_ids = {p.event_id for p in existing_payments if p.event_id}
        paid_lesson_ids = {p.lesson_id for p in existing_payments if p.lesson_id}
        paid_league_ids = {p.league_id for p in existing_payments if p.league_id}

        # 1. Court Bookings missing payment rows
        b_stmt = (
            select(Booking, Court)
            .join(Court, Booking.court_id == Court.id)
            .where(
                Booking.booking_type.in_([BookingType.PLAYER, BookingType.STAFF]),
                or_(
                    Booking.player_id == user_id,
                    and_(
                        Booking.player_id.is_(None),
                        Booking.booked_by_user_id == user_id,
                    ),
                ),
            )
        )
        for b, court in (await self.db.execute(b_stmt)).all():
            if b.id in paid_booking_ids:
                continue
            amt = _safe_decimal(b.total_price)
            is_free = amt <= Decimal("0.00")
            if b.status == BookingStatus.CANCELLED:
                pmt_status = PaymentStatus.CANCELLED
                paid_at = None
                cancelled_at = b.cancelled_at or b.updated_at or b.created_at
            elif is_free:
                pmt_status = PaymentStatus.SUCCEEDED
                paid_at = b.created_at
                cancelled_at = None
            else:
                pmt_status = PaymentStatus.PENDING
                paid_at = None
                cancelled_at = None

            ref = await self.payment_repo.generate_reference()
            pmt = Payment(
                reference=ref,
                club_id=b.club_id,
                player_id=user_id,
                booking_id=b.id,
                amount=amt,
                currency=str(getattr(b, "currency", None) or "USD")[:3].upper(),
                status=pmt_status,
                purpose=PaymentPurpose.COURT_BOOKING,
                payment_method=PaymentMethod.OTHER,
                paid_at=paid_at,
                cancelled_at=cancelled_at,
                notes=f"{'Free court reservation' if is_free else 'Court reservation'}: {court.name}",
                created_by_user_id=user_id,
                created_at=b.created_at,
                updated_at=b.updated_at or b.created_at,
            )
            await _persist_reconciled_payment(pmt)
            paid_booking_ids.add(b.id)

        # 2. Tournament Registrations missing payment rows
        tr_stmt = (
            select(TournamentRegistration, Tournament)
            .join(Tournament, TournamentRegistration.tournament_id == Tournament.id)
            .join(
                ClubPlayerMembership,
                TournamentRegistration.player_membership_id == ClubPlayerMembership.id,
            )
            .where(ClubPlayerMembership.user_id == user_id)
        )
        for reg, t in (await self.db.execute(tr_stmt)).all():
            if t.id in paid_tournament_ids:
                continue
            cfg = t.format_configuration or {}
            raw_fee = _first_non_none(cfg.get("entry_fee"), cfg.get("registration_fee"), "0.00")
            amt = _safe_decimal(raw_fee)
            if reg.status == RegistrationStatus.WAITLISTED and amt > Decimal("0.00"):
                continue
            is_free = amt <= Decimal("0.00")
            if reg.status == RegistrationStatus.CANCELLED:
                pmt_status = PaymentStatus.CANCELLED
                paid_at = None
                cancelled_at = reg.cancelled_at or reg.updated_at or reg.registered_at
            elif is_free:
                pmt_status = PaymentStatus.SUCCEEDED
                paid_at = reg.registered_at or reg.created_at
                cancelled_at = None
            else:
                pmt_status = PaymentStatus.PENDING
                paid_at = None
                cancelled_at = None

            ref = await self.payment_repo.generate_reference()
            reg_ts = reg.registered_at or reg.created_at or datetime.now(timezone.utc)
            pmt = Payment(
                reference=ref,
                club_id=t.club_id,
                player_id=user_id,
                tournament_id=t.id,
                amount=amt,
                currency="USD",
                status=pmt_status,
                purpose=PaymentPurpose.TOURNAMENT,
                payment_method=PaymentMethod.OTHER,
                paid_at=paid_at,
                cancelled_at=cancelled_at,
                notes=f"{'Free tournament registration' if is_free else 'Tournament registration'}: {t.name}",
                created_by_user_id=user_id,
                created_at=reg_ts,
                updated_at=reg.updated_at or reg_ts,
            )
            await _persist_reconciled_payment(pmt)
            paid_tournament_ids.add(t.id)

        # 3. Event Registrations missing payment rows
        er_stmt = (
            select(EventRegistration, Event)
            .join(Event, EventRegistration.event_id == Event.id)
            .where(
                EventRegistration.user_id == user_id,
                EventRegistration.status.in_(
                    [EventRegistrationStatus.REGISTERED, EventRegistrationStatus.ATTENDED, EventRegistrationStatus.NO_SHOW]
                ),
            )
        )
        for reg, ev in (await self.db.execute(er_stmt)).all():
            if ev.id in paid_event_ids:
                continue
            amt = _safe_decimal(ev.registration_fee)
            is_free = amt <= Decimal("0.00")
            pmt_status = PaymentStatus.SUCCEEDED if is_free else PaymentStatus.PENDING
            reg_ts = reg.registered_at or reg.created_at or datetime.now(timezone.utc)
            ref = await self.payment_repo.generate_reference()
            pmt = Payment(
                reference=ref,
                club_id=ev.club_id,
                player_id=user_id,
                event_id=ev.id,
                amount=amt,
                currency=str(ev.currency or "USD")[:3].upper(),
                status=pmt_status,
                purpose=PaymentPurpose.EVENT,
                payment_method=PaymentMethod.OTHER,
                paid_at=reg_ts if is_free else None,
                notes=f"{'Free event registration' if is_free else 'Event registration'}: {ev.title}",
                created_by_user_id=user_id,
                created_at=reg_ts,
                updated_at=reg.updated_at or reg_ts,
            )
            await _persist_reconciled_payment(pmt)
            paid_event_ids.add(ev.id)

        # 4. Lesson Registrations missing payment rows
        lsr_stmt = (
            select(LessonRegistration, Lesson)
            .join(Lesson, LessonRegistration.lesson_id == Lesson.id)
            .where(
                LessonRegistration.user_id == user_id,
                LessonRegistration.status.in_(
                    [LessonRegistrationStatus.REGISTERED, LessonRegistrationStatus.ATTENDED, LessonRegistrationStatus.NO_SHOW]
                ),
            )
        )
        for reg, ls in (await self.db.execute(lsr_stmt)).all():
            if ls.id in paid_lesson_ids:
                continue
            amt = _safe_decimal(ls.price)
            is_free = amt <= Decimal("0.00")
            pmt_status = PaymentStatus.SUCCEEDED if is_free else PaymentStatus.PENDING
            reg_ts = reg.created_at or datetime.now(timezone.utc)
            ref = await self.payment_repo.generate_reference()
            pmt = Payment(
                reference=ref,
                club_id=ls.club_id,
                player_id=user_id,
                lesson_id=ls.id,
                amount=amt,
                currency=str(ls.currency or "USD")[:3].upper(),
                status=pmt_status,
                purpose=PaymentPurpose.LESSON,
                payment_method=PaymentMethod.OTHER,
                paid_at=reg_ts if is_free else None,
                notes=f"{'Free lesson registration' if is_free else 'Lesson registration'}: {ls.title}",
                created_by_user_id=user_id,
                created_at=reg_ts,
                updated_at=reg.updated_at or reg_ts,
            )
            await _persist_reconciled_payment(pmt)
            paid_lesson_ids.add(ls.id)

        # 5. League Registrations missing payment rows (avoid duplicate if teammate already paid)
        lr_stmt = (
            select(TeamMember, Team, League)
            .join(Team, TeamMember.team_id == Team.id)
            .join(League, Team.league_id == League.id)
            .join(ClubPlayerMembership, TeamMember.player_membership_id == ClubPlayerMembership.id)
            .where(ClubPlayerMembership.user_id == user_id)
        )
        for tm, team, lg in (await self.db.execute(lr_stmt)).all():
            if lg.id in paid_league_ids:
                continue
            # Check if any teammate on this team already has a payment for this league
            teammates_stmt = (
                select(ClubPlayerMembership.user_id)
                .join(TeamMember, TeamMember.player_membership_id == ClubPlayerMembership.id)
                .where(TeamMember.team_id == team.id)
            )
            teammate_user_ids = list((await self.db.execute(teammates_stmt)).scalars().all())
            if teammate_user_ids:
                any_team_pmt = (
                    await self.db.execute(
                        select(Payment.id).where(
                            Payment.league_id == lg.id,
                            Payment.player_id.in_(teammate_user_ids),
                        )
                    )
                ).scalars().first()
                if any_team_pmt is not None:
                    continue

            amt = _safe_decimal(lg.registration_fee)
            is_free = amt <= Decimal("0.00")
            if lg.status == LeagueStatus.CANCELLED:
                pmt_status = PaymentStatus.CANCELLED
                paid_at = None
                cancelled_at = lg.updated_at or tm.created_at
            elif is_free:
                pmt_status = PaymentStatus.SUCCEEDED
                paid_at = tm.created_at
                cancelled_at = None
            else:
                pmt_status = PaymentStatus.PENDING
                paid_at = None
                cancelled_at = None

            ref = await self.payment_repo.generate_reference()
            pmt = Payment(
                reference=ref,
                club_id=lg.club_id,
                player_id=user_id,
                league_id=lg.id,
                amount=amt,
                currency="USD",
                status=pmt_status,
                purpose=PaymentPurpose.LEAGUE,
                payment_method=PaymentMethod.OTHER,
                paid_at=paid_at,
                cancelled_at=cancelled_at,
                notes=f"{'Free league registration' if is_free else 'League registration'}: {lg.name} (Team: {team.name})",
                created_by_user_id=user_id,
                created_at=tm.created_at,
                updated_at=tm.created_at,
            )
            await _persist_reconciled_payment(pmt)
            paid_league_ids.add(lg.id)

        if created_count > 0:
            await self.db.commit()

        return created_count

    async def list_player_payments(
        self,
        user_id: UUID,
        status: PaymentStatus | None = None,
        purpose: PaymentPurpose | None = None,
        date_from: date | None = None,
        date_to: date | None = None,
        limit: int = 100,
        offset: int = 0,
    ) -> list[PlayerPaymentResponse]:
        """List authenticated player's own payment history."""
        try:
            await self.reconcile_player_payments(user_id)
        except Exception as rec_err:
            logger.warning(f"Non-blocking payment reconciliation warning for user {user_id}: {rec_err}")
            try:
                await self.db.rollback()
            except Exception:
                pass
        payments = await self.payment_repo.list_by_player(
            player_id=user_id,
            status=status,
            purpose=purpose,
            date_from=date_from,
            date_to=date_to,
            limit=limit,
            offset=offset,
        )
        return [PlayerPaymentResponse.from_orm_model(p) for p in payments]

    # ═══════════════════════════════════════════════════════════════════════════
    # UNIFIED CHECKOUT & PAYMENT PROVIDER INTEGRATION
    # ═══════════════════════════════════════════════════════════════════════════

    async def initiate_checkout(
        self,
        user_id: UUID,
        payload: CheckoutInitiateRequest,
    ) -> CheckoutInitiateResponse:
        """
        Initiate real-time checkout across any paid activity:
        Court booking, Tournament registration, Event, Lesson, League, Membership.
        """
        # 1. Verify club exists and is active
        club = await self.club_repo.get_by_id(payload.club_id)
        if not club or not club.is_active:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Club not found or inactive",
            )

        # 2. Verify user exists
        user = await self.user_repo.get_by_id(user_id)
        if not user or not user.is_active:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="User not found or inactive",
            )

        # 3. Check membership discount eligibility (reconcile due/expired subscriptions first)
        from app.services.member_subscription_service import MemberSubscriptionService
        await MemberSubscriptionService(self.db).reconcile_due_and_expired_subscriptions(
            club_id=payload.club_id,
            user_id=user_id,
            commit=False,
        )
        pm = await self.player_membership_repo.get_by_user_and_club(
            user_id=user_id, club_id=payload.club_id
        )
        now_mem_check = datetime.now(timezone.utc)
        pm_exp = _ensure_utc(pm.expires_at) if (pm and pm.expires_at) else None
        is_club_member = (
            pm is not None
            and pm.status == PlayerMembershipStatus.ACTIVE
            and (pm_exp is None or pm_exp >= now_mem_check)
        )

        base_amount = Decimal("0.00")
        summary: dict[str, Any] = {
            "club_id": str(club.id),
            "club_name": club.name,
            "currency": payload.currency,
        }
        meta_dict: dict[str, Any] = {
            **(payload.metadata or {}),
            "club_id": str(payload.club_id),
            "purpose": payload.purpose.value,
            "user_id": str(user_id),
        }
        if payload.accepted_policy_version_ids:
            meta_dict["accepted_policy_version_ids"] = [
                str(vid) for vid in payload.accepted_policy_version_ids
            ]

        # Validate activity rules and pricing based on purpose
        if payload.purpose == PaymentPurpose.COURT_BOOKING:
            if not payload.activity_id:
                raise HTTPException(status_code=400, detail="activity_id (court_id) is required for court bookings")
            if not payload.start_at or not payload.end_at or payload.end_at <= payload.start_at:
                raise HTTPException(status_code=400, detail="Valid start_at and end_at are required for court bookings")

            court = await self.court_repo.get_by_id(payload.activity_id)
            if not court or court.club_id != payload.club_id:
                raise HTTPException(status_code=404, detail="Court not found in this club")
            if not court.is_active or court.status != CourtStatus.ACTIVE:
                raise HTTPException(status_code=400, detail="Court is currently unavailable for bookings")

            # Check double-booking conflicts
            conflicts = await self.booking_repo.find_conflicts(
                court_id=court.id,
                start_at=payload.start_at,
                end_at=payload.end_at,
            )
            if conflicts:
                raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Court is already booked for this time slot")

            # Calculate price
            duration_minutes = int((payload.end_at - payload.start_at).total_seconds() / 60)
            hours = Decimal(duration_minutes) / Decimal(60)
            rate = Decimal(str(court.price_per_hour if court.price_per_hour is not None else "40.00"))
            base_amount = (hours * rate).quantize(Decimal("0.01"))

            summary.update({
                "title": f"Court: {court.name}",
                "activity_name": court.name,
                "court_id": str(court.id),
                "start_at": payload.start_at.isoformat(),
                "end_at": payload.end_at.isoformat(),
                "duration_minutes": duration_minutes,
                "hourly_rate": float(rate),
            })
            incoming_meta = payload.metadata or {}
            requested_staff_booking = bool(incoming_meta.get("staff_booking", False))
            is_verified_staff = False
            if requested_staff_booking or incoming_meta.get("player_id") or incoming_meta.get("guest_name"):
                from app.repositories.club_membership_repository import ClubMembershipRepository
                staff_mem = await ClubMembershipRepository(self.db).get_by_user_and_club(
                    user_id=user_id, club_id=payload.club_id
                )
                is_verified_staff = bool(staff_mem and staff_mem.is_active)
            meta_dict.update({
                "court_id": str(court.id),
                "start_at": payload.start_at.isoformat(),
                "end_at": payload.end_at.isoformat(),
                "hourly_rate": float(rate),
                "notes": incoming_meta.get("notes") or payload.notes,
                "staff_booking": is_verified_staff,
                "player_id": incoming_meta.get("player_id") if is_verified_staff else None,
                "guest_name": incoming_meta.get("guest_name") if is_verified_staff else None,
            })

        elif payload.purpose == PaymentPurpose.TOURNAMENT:
            if not payload.activity_id:
                raise HTTPException(status_code=400, detail="activity_id (tournament_id) is required for tournament registration")
            tournament = await self.tournament_repo.get_by_id(payload.activity_id)
            if not tournament or tournament.club_id != payload.club_id:
                raise HTTPException(status_code=404, detail="Tournament not found in this club")
            from app.services.competition_lifecycle import compute_tournament_lifecycle
            lc = compute_tournament_lifecycle(
                tournament,
                club_timezone=tournament.club.timezone if getattr(tournament, "club", None) else None,
            )
            if lc.competition_status in ("completed", "cancelled", "in_progress", "draft") or lc.registration_status in ("not_open", "closed"):
                raise HTTPException(
                    status_code=400,
                    detail=f"Tournament registration is {lc.registration_status_label.lower()} ({lc.competition_status_label.lower()})",
                )

            format_config = tournament.format_configuration or {}
            t_cat = str(format_config.get("category", "") or "")
            is_scramble = tournament.format.value == "scramble"
            is_singles = t_cat == "Singles" or "singles" in t_cat.lower()
            default_t_fee = 35.0 if is_scramble else (30.0 if is_singles else (60.0 if tournament.format.value == "bracket" else 50.0))
            fee_raw = _first_non_none(
                getattr(tournament, "registration_fee", None),
                format_config.get("entry_fee"),
                format_config.get("registration_fee"),
                format_config.get("fee"),
                default_t_fee,
            )
            base_amount = Decimal(str(fee_raw)).quantize(Decimal("0.01"))

            summary.update({
                "title": f"Tournament: {tournament.name}",
                "activity_name": tournament.name,
                "tournament_id": str(tournament.id),
                "format": tournament.format.value,
                "category": format_config.get("category", "Open"),
            })
            p_meta = payload.metadata or {}
            meta_dict.update({
                "tournament_id": str(tournament.id),
                "partner_name": p_meta.get("partner_name"),
                "partner_email": p_meta.get("partner_email"),
                "partner_membership_id": p_meta.get("partner_membership_id"),
                "partner_phone_country_code": p_meta.get("partner_phone_country_code"),
                "partner_phone": p_meta.get("partner_phone"),
                "partner_gender": p_meta.get("partner_gender"),
                "partner_skill_level": p_meta.get("partner_skill_level"),
                "team_name": p_meta.get("team_name"),
                "skill_level": p_meta.get("skill_level"),
                "gender": p_meta.get("gender"),
                "age": p_meta.get("age"),
                "phone": p_meta.get("phone"),
                "phone_country_code": p_meta.get("phone_country_code"),
                "notes": payload.notes or p_meta.get("notes"),
            })

        elif payload.purpose == PaymentPurpose.EVENT:
            if not payload.activity_id:
                raise HTTPException(status_code=400, detail="activity_id (event_id) is required for event registration")
            event = await self.event_repo.get_by_id(payload.activity_id, club_id=payload.club_id)
            if not event:
                raise HTTPException(status_code=404, detail="Event not found in this club")
            fee_raw = _first_non_none(
                getattr(event, "registration_fee", None),
                getattr(event, "price", None),
                getattr(event, "fee", None),
                Decimal("0.00"),
            )
            base_amount = Decimal(str(fee_raw)).quantize(Decimal("0.01"))

            summary.update({
                "title": f"Event: {event.title}",
                "activity_name": event.title,
                "event_id": str(event.id),
                "event_type": event.event_type.value if hasattr(event.event_type, "value") else str(event.event_type),
            })
            meta_dict.update({
                "event_id": str(event.id),
                "notes": payload.notes,
            })

        elif payload.purpose == PaymentPurpose.LESSON:
            if not payload.activity_id:
                raise HTTPException(status_code=400, detail="activity_id (lesson_id) is required for lesson booking")
            lesson = await self.lesson_repo.get_by_id(payload.activity_id, club_id=payload.club_id)
            if not lesson:
                raise HTTPException(status_code=404, detail="Lesson not found in this club")

            # 1. Lesson Status Check
            if lesson.status != LessonStatus.PUBLISHED:
                raise HTTPException(status_code=400, detail=f"Cannot register for a lesson in '{lesson.status.value}' status")

            # 2. Registration Window Check
            now_utc = datetime.now(timezone.utc)
            opens_at = _ensure_utc(lesson.registration_opens_at)
            closes_at = _ensure_utc(lesson.registration_closes_at)
            start_at = _ensure_utc(lesson.start_at)
            if opens_at and now_utc < opens_at:
                raise HTTPException(status_code=400, detail="Registration is not open yet")
            cutoff = closes_at or start_at
            if cutoff and now_utc > cutoff:
                raise HTTPException(status_code=400, detail="Registration has closed for this lesson")
            if start_at and now_utc >= start_at:
                raise HTTPException(status_code=400, detail="Cannot register for a lesson that has already started")

            # 3. Duplicate Active Registration Check
            existing_reg = await self.lesson_reg_repo.get_active_registration_for_user(lesson.id, user_id)
            if existing_reg:
                raise HTTPException(status_code=400, detail="User already has an active registration for this lesson")

            # 4. Capacity Check
            active_count = await self.lesson_reg_repo.count_active_by_lesson(lesson.id)
            if lesson.capacity is not None and active_count >= lesson.capacity:
                raise HTTPException(status_code=409, detail="Lesson is full")

            fee_raw = _first_non_none(getattr(lesson, "price", None), Decimal("0.00"))
            base_amount = Decimal(str(fee_raw)).quantize(Decimal("0.01"))

            coach_display = "Head Coach"
            if getattr(lesson, "coach", None) and getattr(lesson.coach, "name", None):
                coach_display = lesson.coach.name
            elif getattr(lesson, "coach_name", None):
                coach_display = lesson.coach_name

            summary.update({
                "title": f"Lesson: {lesson.title}",
                "activity_name": lesson.title,
                "lesson_id": str(lesson.id),
                "coach": coach_display,
            })
            meta_dict.update({
                "lesson_id": str(lesson.id),
                "notes": payload.notes,
            })

        elif payload.purpose == PaymentPurpose.LEAGUE:
            if not payload.activity_id:
                raise HTTPException(status_code=400, detail="activity_id (league_id) is required for league registration")
            league = await self.league_repo.get_league(payload.activity_id, club_id=payload.club_id)
            if not league:
                raise HTTPException(status_code=404, detail="League not found in this club")

            fee_raw = _first_non_none(getattr(league, "registration_fee", None), Decimal("0.00"))
            base_amount = Decimal(str(fee_raw)).quantize(Decimal("0.01"))

            l_meta = payload.metadata or {}
            summary.update({
                "title": f"League: {league.name}",
                "activity_name": league.name,
                "league_id": str(league.id),
                "team_size": league.team_size,
            })
            meta_dict.update({
                "league_id": str(league.id),
                "team_name": l_meta.get("team_name"),
                "partner_membership_id": l_meta.get("partner_membership_id"),
                "partner_name": l_meta.get("partner_name"),
                "partner_first_name": l_meta.get("partner_first_name"),
                "partner_last_name": l_meta.get("partner_last_name"),
                "partner_email": l_meta.get("partner_email"),
                "partner_phone_country_code": l_meta.get("partner_phone_country_code"),
                "partner_phone": l_meta.get("partner_phone"),
                "partner_gender": l_meta.get("partner_gender"),
                "partner_date_of_birth": l_meta.get("partner_date_of_birth"),
                "partner_age": l_meta.get("partner_age"),
                "partner_skill_rating": l_meta.get("partner_skill_rating"),
                "partner_rating_source": l_meta.get("partner_rating_source"),
                "skill_rating": l_meta.get("skill_rating"),
                "phone_country_code": l_meta.get("phone_country_code"),
                "phone": l_meta.get("phone"),
                "gender": l_meta.get("gender"),
                "date_of_birth": l_meta.get("date_of_birth"),
                "age": l_meta.get("age"),
                "notes": payload.notes or l_meta.get("notes"),
            })

            from app.services.league_service import LeagueService
            await LeagueService(self.db).validate_player_registration(
                league_id=league.id,
                user=user,
                meta=meta_dict,
            )

            if not payload.preview_only:
                dup_paid_stmt = select(Payment.id).where(
                    Payment.player_id == user_id,
                    Payment.league_id == league.id,
                    Payment.purpose == PaymentPurpose.LEAGUE,
                    Payment.status == PaymentStatus.SUCCEEDED,
                )
                dup_paid = (await self.db.execute(dup_paid_stmt)).scalar_one_or_none()
                if dup_paid is not None:
                    raise HTTPException(
                        status_code=status.HTTP_409_CONFLICT,
                        detail="A completed payment already exists for this league registration.",
                    )

        elif payload.purpose == PaymentPurpose.MEMBERSHIP:
            if not payload.activity_id:
                raise HTTPException(status_code=400, detail="activity_id (plan_id or subscription_id) is required")
            plan = await self.plan_repo.get_by_id(payload.activity_id, club_id=payload.club_id)
            if not plan:
                sub = await self.subscription_repo.get_by_id(payload.activity_id, club_id=payload.club_id)
                if sub and sub.plan:
                    plan = sub.plan
                    meta_dict["source_subscription_id"] = str(sub.id)
                    if (
                        sub.status == SubscriptionStatus.SCHEDULED
                        and str(meta_dict.get("transaction_type") or "").lower() != "renewal"
                    ):
                        meta_dict["subscription_id"] = str(sub.id)
                    else:
                        meta_dict.setdefault("transaction_type", "renewal")
            if not plan:
                raise HTTPException(status_code=404, detail="Membership plan not found in this club")
            if "source_subscription_id" not in meta_dict and plan.status != PlanStatus.ACTIVE:
                raise HTTPException(status_code=400, detail="Selected membership plan is no longer active")

            raw_start = payload.start_date or meta_dict.get("start_date")
            resolved_start: date | None = None
            if raw_start:
                try:
                    resolved_start = raw_start if isinstance(raw_start, date) else date.fromisoformat(str(raw_start)[:10])
                except ValueError as exc:
                    raise HTTPException(status_code=400, detail="Invalid start_date format (expected YYYY-MM-DD)") from exc
                if resolved_start < date.today():
                    raise HTTPException(status_code=400, detail="start_date cannot be in the past")

            base_amount = Decimal(str(plan.price)).quantize(Decimal("0.01"))
            interval_val = getattr(plan, "duration_unit", None) or getattr(plan, "interval", None) or "yearly"
            interval_str = interval_val.value if hasattr(interval_val, "value") else str(interval_val)
            summary.update({
                "title": f"Membership: {plan.name}",
                "activity_name": plan.name,
                "plan_id": str(plan.id),
                "interval": interval_str,
                **({"start_date": resolved_start.isoformat()} if resolved_start else {}),
            })
            meta_dict.update({
                "plan_id": str(plan.id),
                "plan_name": plan.name,
                "activity_name": plan.name,
                "interval": interval_str,
                "notes": payload.notes,
                **({"start_date": resolved_start.isoformat()} if resolved_start else {}),
            })

        # Calculate member discount (10% off for verified club members on courts & events)
        discount_amount = Decimal("0.00")
        if is_club_member and payload.purpose in (PaymentPurpose.COURT_BOOKING, PaymentPurpose.EVENT):
            discount_amount = (base_amount * Decimal("0.10")).quantize(Decimal("0.01"))

        # Calculate standard tax (5% GST / Sales Tax)
        taxable_amount = max(Decimal("0.00"), base_amount - discount_amount)
        tax_amount = (taxable_amount * Decimal("0.05")).quantize(Decimal("0.01"))

        # Service fee: $0.00
        service_fee = Decimal("0.00")

        final_amount = max(Decimal("0.00"), base_amount - discount_amount + tax_amount + service_fee)

        breakdown = CheckoutPriceBreakdown(
            base_amount=base_amount,
            discount_amount=discount_amount,
            tax_amount=tax_amount,
            service_fee=service_fee,
            final_amount=final_amount,
            currency=payload.currency,
        )

        settings = get_settings()
        is_gateway_ready = _is_gateway_configured(settings)
        configured_provider = (getattr(settings, "PAYMENT_PROVIDER", None) or "direct").strip().lower()
        prov_request = payload.provider or (payload.metadata.get("provider") if payload.metadata else None)
        effective_provider = (prov_request or configured_provider or "direct").strip().lower()
        sandbox_direct_enabled = bool(
            effective_provider == "direct" and getattr(settings, "PAYMENT_SANDBOX_MODE", True)
        )
        is_instant_available = bool(is_gateway_ready or sandbox_direct_enabled)
        is_free = final_amount <= Decimal("0.00")
        checkout_flow_mode = (
            "free"
            if is_free
            else ("external_gateway" if is_gateway_ready else ("sandbox_gateway" if sandbox_direct_enabled else "pending_collection"))
        )

        # Preview mode returns authoritative pricing and gateway readiness without DB writes
        if payload.preview_only:
            return CheckoutInitiateResponse(
                payment_id=uuid.UUID(int=0),
                reference="PREVIEW",
                status=PaymentStatus.SUCCEEDED if is_free else PaymentStatus.PENDING,
                breakdown=breakdown,
                provider="free" if is_free else effective_provider,
                provider_order_id=None,
                provider_key_id=None,
                supported_methods=["free"] if is_free else ["upi", "card", "netbanking", "cash"],
                selected_method="free" if is_free else (payload.selected_method or "direct"),
                payment_methods=None,
                activity_summary=summary,
                is_free=is_free,
                gateway_ready=is_gateway_ready,
                instant_checkout_available=True if is_free else is_instant_available,
                checkout_flow_mode=checkout_flow_mode,
            )

        reference = await self.payment_repo.generate_reference()

        # Verify mandatory club policy acceptances before charging or fulfilling free activities
        from app.services.club_policy_service import ClubPolicyService
        await ClubPolicyService(self.db).verify_mandatory_policies_accepted(
            club_id=payload.club_id,
            user_id=user_id,
            activity=payload.purpose.value,
            accepted_policy_version_ids=payload.accepted_policy_version_ids,
        )

        # Handle zero-dollar or free activity
        now_utc = datetime.now(timezone.utc)
        if is_free:
            payment = Payment(
                reference=reference,
                club_id=payload.club_id,
                player_id=user_id,
                amount=Decimal("0.00"),
                currency=payload.currency,
                status=PaymentStatus.SUCCEEDED,
                purpose=payload.purpose,
                payment_method=PaymentMethod.OTHER,
                initiated_at=now_utc,
                paid_at=now_utc,
                fulfilled_at=now_utc,
                fulfillment_status="fulfilled",
                notes=f"[META]{json.dumps(meta_dict)}",
                created_by_user_id=user_id,
            )
            if payload.purpose == PaymentPurpose.TOURNAMENT:
                payment.tournament_id = payload.activity_id
            elif payload.purpose == PaymentPurpose.EVENT:
                payment.event_id = payload.activity_id
            elif payload.purpose == PaymentPurpose.LESSON:
                payment.lesson_id = payload.activity_id
            elif payload.purpose == PaymentPurpose.LEAGUE:
                payment.league_id = payload.activity_id
            elif payload.purpose == PaymentPurpose.MEMBERSHIP and "subscription_id" in meta_dict:
                payment.subscription_id = UUID(meta_dict["subscription_id"])

            created_pay = await self.payment_repo.create(payment)
            await self.db.flush()

            # Fulfill the activity and record policy acceptances atomically
            try:
                booking_or_reg = await self._fulfill_activity_and_notify(
                    payment=created_pay,
                    meta=meta_dict,
                    user_id=user_id,
                )
            except HTTPException:
                await self.db.rollback()
                raise
            except Exception as exc:
                await self.db.rollback()
                logger.exception(f"Unexpected error during complimentary checkout fulfillment: {exc}")
                raise HTTPException(
                    status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                    detail="Unable to complete registration. Please try again.",
                ) from exc

            return CheckoutInitiateResponse(
                payment_id=created_pay.id,
                reference=created_pay.reference,
                status=PaymentStatus.SUCCEEDED,
                breakdown=breakdown,
                provider="free",
                provider_order_id="free_complimentary",
                provider_key_id=None,
                supported_methods=["free"],
                selected_method="free",
                payment_methods=None,
                activity_summary=summary,
                is_free=True,
                gateway_ready=is_gateway_ready,
                instant_checkout_available=True,
                checkout_flow_mode="free",
                booking_or_registration=booking_or_reg,
            )

        # Get configured payment gateway (Cashfree, Razorpay, or Stripe)
        prov_request = payload.provider or (payload.metadata.get("provider") if payload.metadata else None)
        gateway = get_payment_gateway(prov_request)

        # Selected payment method from payload or metadata (defaults to upi)
        selected_method = (
            payload.selected_method
            or (payload.metadata.get("selected_method") if payload.metadata else None)
            or ("cash" if payload.payment_method == PaymentMethod.CASH else "upi")
        )

        # Standardize on USD across all checkout calculations
        target_currency = (payload.currency or "USD").upper()

        breakdown.currency = target_currency
        summary["currency"] = target_currency

        from app.repositories.player_profile_repository import PlayerProfileRepository
        caller_profile = await PlayerProfileRepository(self.db).get_by_user_id(user_id)
        customer_details = {
            "customer_id": str(user_id),
            "customer_name": user.full_name or (caller_profile.display_name if caller_profile and caller_profile.display_name else "Player"),
            "customer_email": user.email or "player@example.com",
            "customer_phone": (caller_profile.phone if caller_profile and caller_profile.phone else None) or "9999999999",
        }

        order_res = gateway.create_order(
            amount=final_amount,
            currency=target_currency,
            receipt=reference,
            customer_details=customer_details,
            notes={
                "user_id": str(user_id),
                "club_id": str(payload.club_id),
                "purpose": payload.purpose.value,
                "selected_method": selected_method,
            },
        )

        meta_dict["selected_method"] = selected_method

        # Reconcile or safely supersede any prior unresolved online checkout sessions for this same item
        # so re-trying checkout never creates duplicate stuck Pending rows or double-charges.
        from app.services.payment_reconciliation import PaymentReconciliationService

        superseded_ids: list[UUID] = []
        prior_unresolved = await self.payment_repo.list_unresolved_for_player(
            player_id=user_id,
            club_id=payload.club_id,
            purpose=payload.purpose,
        )
        rec_svc = PaymentReconciliationService(self.db)
        target_activity_str = str(payload.activity_id) if payload.activity_id else None
        for prev in prior_unresolved:
            if prev.payment_method != PaymentMethod.ONLINE and (prev.provider or "direct") == "direct":
                continue
            prev_meta = self._parse_payment_meta(prev)
            same_target = False
            if payload.purpose == PaymentPurpose.MEMBERSHIP:
                same_target = (
                    (target_activity_str and str(prev_meta.get("plan_id") or "") == target_activity_str)
                    or (target_activity_str and str(prev_meta.get("source_subscription_id") or "") == target_activity_str)
                    or bool(meta_dict.get("plan_id") and str(prev_meta.get("plan_id") or "") == str(meta_dict.get("plan_id")))
                )
            elif payload.purpose == PaymentPurpose.COURT_BOOKING:
                same_target = (
                    str(prev_meta.get("court_id") or "") == str(meta_dict.get("court_id") or "")
                    and str(prev_meta.get("start_at") or "") == str(meta_dict.get("start_at") or "")
                )
            elif payload.purpose == PaymentPurpose.TOURNAMENT:
                same_target = str(prev.tournament_id or prev_meta.get("tournament_id") or "") == (target_activity_str or "")
            elif payload.purpose == PaymentPurpose.EVENT:
                same_target = str(prev.event_id or prev_meta.get("event_id") or "") == (target_activity_str or "")
            elif payload.purpose == PaymentPurpose.LESSON:
                same_target = str(prev.lesson_id or prev_meta.get("lesson_id") or "") == (target_activity_str or "")
            elif payload.purpose == PaymentPurpose.LEAGUE:
                same_target = str(prev.league_id or prev_meta.get("league_id") or "") == (target_activity_str or "")

            if not same_target:
                continue

            await rec_svc.reconcile_payment(prev, trigger_source="initiate_checkout_check")
            if prev.status == PaymentStatus.SUCCEEDED:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="Your previous payment for this selection succeeded at the gateway. Your purchase is confirmed.",
                )
            if prev.status.is_unresolved:
                prev_st_val = prev.status.value
                prev.status = PaymentStatus.CANCELLED
                prev.cancelled_at = now_utc
                prev.reconciled_at = now_utc
                prev.next_reconciliation_at = None
                prev.fulfillment_status = "not_required"
                prev.failure_reason = "Superseded by a newer checkout attempt"
                prev.updated_at = now_utc
                await rec_svc._cancel_unpaid_subscription_if_needed(
                    prev, reason="Superseded by newer checkout attempt", now=now_utc
                )
                await self.payment_repo.add_audit_log(
                    payment_id=prev.id,
                    from_status=prev_st_val,
                    to_status=PaymentStatus.CANCELLED.value,
                    trigger_source="superseded_by_new_checkout",
                    actor_user_id=user_id,
                    message=f"Superseded by new checkout {reference}.",
                )
                superseded_ids.append(prev.id)

        expiry_minutes = max(1, int(getattr(settings, "PAYMENT_CHECKOUT_EXPIRY_MINUTES", 30) or 30))
        initial_status = (
            PaymentStatus.INITIATED
            if checkout_flow_mode in ("external_gateway", "sandbox_gateway")
            else PaymentStatus.PENDING
        )
        expires_at = now_utc + timedelta(minutes=expiry_minutes)
        next_recon_at = now_utc + timedelta(seconds=60)

        payment = Payment(
            reference=reference,
            club_id=payload.club_id,
            player_id=user_id,
            amount=final_amount,
            currency=order_res.currency or target_currency,
            status=initial_status,
            purpose=payload.purpose,
            payment_method=payload.payment_method,
            provider=order_res.provider,
            provider_order_id=order_res.order_id,
            initiated_at=now_utc,
            expires_at=expires_at,
            next_reconciliation_at=next_recon_at,
            fulfillment_status="pending",
            notes=f"[META]{json.dumps(meta_dict)}",
            created_by_user_id=user_id,
        )

        if payload.purpose == PaymentPurpose.TOURNAMENT:
            payment.tournament_id = payload.activity_id
        elif payload.purpose == PaymentPurpose.EVENT:
            payment.event_id = payload.activity_id
        elif payload.purpose == PaymentPurpose.LESSON:
            payment.lesson_id = payload.activity_id
        elif payload.purpose == PaymentPurpose.LEAGUE:
            payment.league_id = payload.activity_id
        elif payload.purpose == PaymentPurpose.MEMBERSHIP and "subscription_id" in meta_dict:
            payment.subscription_id = UUID(meta_dict["subscription_id"])

        created_pay = await self.payment_repo.create(payment)
        await self.payment_repo.add_audit_log(
            payment_id=created_pay.id,
            from_status=None,
            to_status=initial_status.value,
            trigger_source="checkout_initiate",
            actor_user_id=user_id,
            message=f"Checkout session created via provider '{order_res.provider}' (expires {expires_at.isoformat()}).",
        )
        await self.db.commit()

        if superseded_ids:
            try:
                from app.core.events import dispatch_event
                for sup_id in superseded_ids:
                    await dispatch_event(
                        event_type="payment.cancelled",
                        data={
                            "payment_id": str(sup_id),
                            "purpose": payload.purpose.value,
                            "club_id": str(payload.club_id),
                            "player_id": str(user_id),
                            "superseded_by": str(created_pay.id),
                        },
                        club_id=payload.club_id,
                        user_id=user_id,
                    )
            except Exception:
                pass

        cf_methods = (order_res.notes or {}).get("payment_methods", "upi,cc,dc,nb")

        return CheckoutInitiateResponse(
            payment_id=created_pay.id,
            reference=created_pay.reference,
            status=initial_status,
            breakdown=breakdown,
            provider=order_res.provider,
            provider_order_id=order_res.order_id,
            provider_key_id=order_res.key_id,
            payment_session_id=order_res.payment_session_id,
            supported_methods=["upi", "card", "netbanking", "cash"],
            selected_method=selected_method,
            payment_methods=cf_methods,
            activity_summary=summary,
            is_free=False,
            gateway_ready=is_gateway_ready,
            instant_checkout_available=is_instant_available,
            checkout_flow_mode=checkout_flow_mode,
            expires_at=expires_at,
            superseded_payment_ids=superseded_ids,
        )

    async def authorize_sandbox_checkout(
        self,
        user_id: UUID,
        payload: CheckoutAuthorizeRequest,
    ) -> CheckoutAuthorizeResponse:
        """
        Server-side payment gateway authorization for sandbox/direct checkout.
        Validates player ownership, active plan & server-calculated amount integrity,
        and issues a cryptographic HMAC-SHA256 signature bound to order & amount.
        Never activates membership directly — verification and fulfillment run in verify_checkout.
        """
        settings = get_settings()
        if not getattr(settings, "PAYMENT_SANDBOX_MODE", False):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Sandbox gateway authorization is disabled; complete payment through the live provider.",
            )

        payment = await self.payment_repo.get_by_id(payload.payment_id, for_update=True)
        if not payment:
            raise HTTPException(status_code=404, detail="Payment record not found")
        if payment.player_id != user_id:
            raise HTTPException(status_code=403, detail="Unauthorized: Payment belongs to another player")

        provider_lower = (payment.provider or "direct").strip().lower()
        if provider_lower != "direct":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Provider '{provider_lower}' requires provider checkout completion.",
            )

        if payment.provider_order_id and payment.provider_order_id != payload.provider_order_id:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Order ID does not match the initiated payment session.",
            )

        if payment.status == PaymentStatus.SUCCEEDED:
            pay_id = payment.provider_payment_id or f"dir_pay_{uuid.uuid4().hex[:14]}"
            sig = DirectPaymentGateway.sign_payment(
                order_id=payload.provider_order_id,
                payment_id=pay_id,
                amount_display=payment.amount,
                currency=payment.currency,
            )
            return CheckoutAuthorizeResponse(
                payment_id=payment.id,
                provider=provider_lower,
                provider_order_id=payload.provider_order_id,
                provider_payment_id=pay_id,
                provider_signature=sig,
                amount=payment.amount,
                currency=payment.currency,
                gateway_status="PAID",
            )

        if payment.status in (PaymentStatus.CANCELLED, PaymentStatus.REFUNDED, PaymentStatus.EXPIRED):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Cannot authorize a payment in '{payment.status.value}' status.",
            )

        meta = self._parse_payment_meta(payment)
        if payment.purpose == PaymentPurpose.MEMBERSHIP and "plan_id" in meta:
            try:
                expected_plan_id = UUID(str(meta["plan_id"]))
            except (ValueError, TypeError) as exc:
                raise HTTPException(status_code=400, detail="Invalid plan identifier on checkout session.") from exc
            plan = await self.plan_repo.get_by_id(expected_plan_id, club_id=payment.club_id)
            if not plan:
                raise HTTPException(status_code=404, detail="Selected membership plan no longer exists.")
            if "source_subscription_id" not in meta and plan.status != PlanStatus.ACTIVE:
                raise HTTPException(status_code=400, detail="Selected membership plan is no longer active.")
            expected_base = Decimal(str(plan.price)).quantize(Decimal("0.01"))
            expected_tax = (expected_base * Decimal("0.05")).quantize(Decimal("0.01"))
            expected_total = (expected_base + expected_tax).quantize(Decimal("0.01"))
            if Decimal(str(payment.amount)).quantize(Decimal("0.01")) != expected_total:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Payment amount does not match the selected membership plan pricing.",
                )

        now = datetime.now(timezone.utc)
        app_env = (getattr(settings, "APP_ENV", "development") or "development").lower()
        if payload.outcome == "failed" and app_env != "production":
            payment.status = PaymentStatus.FAILED
            payment.failed_at = now
            payment.failure_reason = "Payment declined by payment gateway."
            if payment.subscription_id:
                linked_sub = await self.subscription_repo.get_by_id(payment.subscription_id, club_id=payment.club_id)
                if linked_sub and linked_sub.status == SubscriptionStatus.SCHEDULED:
                    linked_sub.status = SubscriptionStatus.CANCELLED
                    linked_sub.cancelled_at = now
                    linked_sub.cancellation_reason = "Payment failed at gateway"
                    linked_sub.updated_at = now
            payment.updated_at = now
            await self.db.commit()
            try:
                from app.core.events import EventType, dispatch_event
                if payment.subscription_id or payment.purpose == PaymentPurpose.MEMBERSHIP:
                    await dispatch_event(
                        event_type=EventType.PLAYER_MEMBERSHIP_UPDATED,
                        data={
                            "subscription_id": str(payment.subscription_id) if payment.subscription_id else None,
                            "club_id": str(payment.club_id),
                            "user_id": str(payment.player_id),
                            "status": "payment_failed",
                        },
                        club_id=payment.club_id,
                        user_id=payment.player_id,
                    )
                await dispatch_event(
                    event_type="payment.failed",
                    data={
                        "payment_id": str(payment.id),
                        "purpose": payment.purpose.value,
                        "club_id": str(payment.club_id),
                        "player_id": str(payment.player_id),
                    },
                    club_id=payment.club_id,
                    user_id=payment.player_id,
                )
            except Exception:
                pass
            return CheckoutAuthorizeResponse(
                payment_id=payment.id,
                provider=provider_lower,
                provider_order_id=payload.provider_order_id,
                provider_payment_id=None,
                provider_signature=None,
                amount=payment.amount,
                currency=payment.currency,
                gateway_status="FAILED",
            )

        selected_method = (payload.selected_method or meta.get("selected_method") or "upi").strip().lower()
        meta["selected_method"] = selected_method
        payment.payment_method = PaymentMethod.ONLINE
        if payment.status == PaymentStatus.INITIATED:
            payment.status = PaymentStatus.PENDING
            await self.payment_repo.add_audit_log(
                payment_id=payment.id,
                from_status=PaymentStatus.INITIATED.value,
                to_status=PaymentStatus.PENDING.value,
                trigger_source="sandbox_authorize",
                actor_user_id=user_id,
                message="Sandbox gateway authorization started.",
            )
        payment.notes = f"[META]{json.dumps(meta)}"
        payment.updated_at = now

        gateway_payment_id = f"dir_pay_{uuid.uuid4().hex[:14]}"
        signature = DirectPaymentGateway.sign_payment(
            order_id=payload.provider_order_id,
            payment_id=gateway_payment_id,
            amount_display=payment.amount,
            currency=payment.currency,
        )
        await self.db.commit()

        return CheckoutAuthorizeResponse(
            payment_id=payment.id,
            provider=provider_lower,
            provider_order_id=payload.provider_order_id,
            provider_payment_id=gateway_payment_id,
            provider_signature=signature,
            amount=payment.amount,
            currency=payment.currency,
            gateway_status="PAID",
        )

    async def reconcile_checkout_status(
        self,
        user_id: UUID,
        payment_id: UUID,
    ) -> CheckoutStatusResponse:
        """
        Reconcile checkout status directly with payment gateway, expiry rules,
        and membership lifecycle. Supports delayed confirmations and late gateway recovery.
        """
        payment = await self.payment_repo.get_by_id(payment_id)
        if not payment:
            raise HTTPException(status_code=404, detail="Payment record not found")
        if payment.player_id != user_id:
            raise HTTPException(status_code=403, detail="Unauthorized: Payment belongs to another player")

        from app.services.payment_reconciliation import PaymentReconciliationService

        rec_svc = PaymentReconciliationService(self.db)
        reconciled, action_taken = await rec_svc.reconcile_payment(
            payment,
            trigger_source="player_status_check",
            actor_user_id=user_id,
            allow_late_recovery=True,
        )

        membership_status: str | None = None
        if payment.subscription_id:
            sub = await self.subscription_repo.get_by_id(payment.subscription_id, club_id=payment.club_id)
            if sub:
                from app.services.member_subscription_service import MemberSubscriptionService
                changed = await MemberSubscriptionService(self.db)._sync_lifecycle(sub)
                if changed:
                    await self.db.commit()
                    reconciled = True
                membership_status = sub.status.value

        full = await self.payment_repo.get_by_id(payment.id)
        player_dto = PlayerPaymentResponse.from_orm_model(full)
        return CheckoutStatusResponse(
            payment=player_dto,
            reconciled=reconciled,
            action_taken=action_taken,
            membership_status=membership_status,
            subscription_id=payment.subscription_id,
            failure_reason=player_dto.failure_reason,
            can_retry=player_dto.can_retry,
        )

    async def reconcile_checkout_by_order(
        self,
        user_id: UUID,
        provider_order_id: str,
    ) -> CheckoutStatusResponse:
        """Look up a payment by provider_order_id for this user and reconcile it with the gateway."""
        payment = await self.payment_repo.get_by_provider_order_id(provider_order_id)
        if not payment:
            raise HTTPException(status_code=404, detail="Order payment record not found")
        if payment.player_id != user_id:
            raise HTTPException(status_code=403, detail="Unauthorized: Payment belongs to another player")
        return await self.reconcile_checkout_status(user_id=user_id, payment_id=payment.id)

    async def cancel_checkout(
        self,
        user_id: UUID,
        payment_id: UUID,
        payload: CheckoutCancelRequest,
    ) -> CheckoutStatusResponse:
        """
        Handle player cancelling, dismissing, or exiting checkout before completion.
        Always queries external gateways first so a completed or processing payment
        is never falsely marked cancelled or dropped.
        """
        payment = await self.payment_repo.get_by_id(payment_id)
        if not payment:
            raise HTTPException(status_code=404, detail="Payment record not found")
        if payment.player_id != user_id:
            raise HTTPException(status_code=403, detail="Unauthorized: Payment belongs to another player")

        if payment.status == PaymentStatus.SUCCEEDED:
            return await self.reconcile_checkout_status(user_id=user_id, payment_id=payment.id)

        from app.services.payment_reconciliation import PaymentReconciliationService

        rec_svc = PaymentReconciliationService(self.db)
        prov_lower = (payment.provider or "direct").strip().lower()

        # Check external gateway first: never assume returning/closing means unpaid if gateway already captured!
        if (
            payment.status.is_unresolved
            and payment.provider_order_id
            and prov_lower in ("cashfree", "razorpay", "stripe")
        ):
            changed, action = await rec_svc.reconcile_payment(
                payment,
                trigger_source="checkout_exit_check",
                actor_user_id=user_id,
                allow_late_recovery=True,
            )
            if payment.status in (PaymentStatus.SUCCEEDED, PaymentStatus.FAILED, PaymentStatus.CANCELLED, PaymentStatus.EXPIRED):
                return await self.reconcile_checkout_status(user_id=user_id, payment_id=payment.id)

        now = datetime.now(timezone.utc)
        action_taken = "unchanged"
        reconciled = False
        if payment.status.is_unresolved:
            prev_val = payment.status.value
            target_status = (
                PaymentStatus.FAILED
                if payload.outcome == "failed"
                else PaymentStatus.CANCELLED
            )
            payment.status = target_status
            if target_status == PaymentStatus.FAILED:
                payment.failed_at = now
                payment.failure_reason = payload.reason or "Payment declined or failed during checkout"
                action_taken = "marked_failed_on_exit"
            else:
                payment.cancelled_at = now
                payment.failure_reason = payload.reason or (
                    "Checkout was closed before payment completion"
                    if payload.outcome == "abandoned"
                    else "Payment was cancelled by the player"
                )
                action_taken = "marked_cancelled_on_exit"
            payment.reconciled_at = now
            payment.next_reconciliation_at = None
            payment.fulfillment_status = "not_required"
            payment.updated_at = now

            await rec_svc._cancel_unpaid_subscription_if_needed(
                payment, reason=payment.failure_reason, now=now
            )
            await self.payment_repo.add_audit_log(
                payment_id=payment.id,
                from_status=prev_val,
                to_status=target_status.value,
                trigger_source="player_checkout_exit",
                actor_user_id=user_id,
                message=payment.failure_reason,
            )
            await self.db.commit()
            reconciled = True
            await rec_svc._dispatch_status_events(
                payment,
                "payment.failed" if target_status == PaymentStatus.FAILED else "payment.cancelled",
            )

        full = await self.payment_repo.get_by_id(payment.id)
        player_dto = PlayerPaymentResponse.from_orm_model(full)
        return CheckoutStatusResponse(
            payment=player_dto,
            reconciled=reconciled,
            action_taken=action_taken,
            subscription_id=payment.subscription_id,
            failure_reason=player_dto.failure_reason,
            can_retry=player_dto.can_retry,
        )

    async def retry_payment(
        self,
        user_id: UUID,
        payment_id: UUID,
        selected_method: str | None = None,
    ) -> CheckoutInitiateResponse:
        """
        Safely initiate a retry checkout for a conclusively FAILED, CANCELLED, or EXPIRED payment.
        Checks gateway reconciliation first and refuses duplicate charge attempts if already paid
        or still genuinely pending confirmation.
        """
        payment = await self.payment_repo.get_by_id(payment_id)
        if not payment:
            raise HTTPException(status_code=404, detail="Payment record not found")
        if payment.player_id != user_id:
            raise HTTPException(status_code=403, detail="Unauthorized: Payment belongs to another player")

        # Always reconcile first so a late gateway capture cannot be double-charged!
        from app.services.payment_reconciliation import PaymentReconciliationService

        rec_svc = PaymentReconciliationService(self.db)
        await rec_svc.reconcile_payment(
            payment,
            trigger_source="retry_precheck",
            actor_user_id=user_id,
            allow_late_recovery=True,
        )

        if payment.status == PaymentStatus.SUCCEEDED:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="This payment has already succeeded and cannot be retried.",
            )
        if payment.status in (PaymentStatus.PENDING, PaymentStatus.PROCESSING):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="This payment is still awaiting gateway confirmation. Refresh status instead of retrying to avoid duplicate charges.",
            )
        if payment.status in (PaymentStatus.REFUNDED, PaymentStatus.PARTIALLY_REFUNDED):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Refunded transactions cannot be retried directly.",
            )

        meta = self._parse_payment_meta(payment)
        activity_id: UUID | None = None
        start_at_dt: datetime | None = None
        end_at_dt: datetime | None = None
        start_date_val: date | None = None

        if payment.purpose == PaymentPurpose.MEMBERSHIP:
            if meta.get("plan_id"):
                activity_id = UUID(str(meta["plan_id"]))
            elif payment.subscription and payment.subscription.membership_plan_id:
                activity_id = payment.subscription.membership_plan_id
            elif meta.get("source_subscription_id"):
                activity_id = UUID(str(meta["source_subscription_id"]))
            if meta.get("start_date"):
                try:
                    start_date_val = date.fromisoformat(str(meta["start_date"])[:10])
                except ValueError:
                    start_date_val = None
        elif payment.purpose == PaymentPurpose.COURT_BOOKING:
            if meta.get("court_id"):
                activity_id = UUID(str(meta["court_id"]))
            if meta.get("start_at"):
                start_at_dt = datetime.fromisoformat(str(meta["start_at"]))
            if meta.get("end_at"):
                end_at_dt = datetime.fromisoformat(str(meta["end_at"]))
        elif payment.purpose == PaymentPurpose.TOURNAMENT:
            activity_id = payment.tournament_id or (UUID(str(meta["tournament_id"])) if meta.get("tournament_id") else None)
        elif payment.purpose == PaymentPurpose.EVENT:
            activity_id = payment.event_id or (UUID(str(meta["event_id"])) if meta.get("event_id") else None)
        elif payment.purpose == PaymentPurpose.LESSON:
            activity_id = payment.lesson_id or (UUID(str(meta["lesson_id"])) if meta.get("lesson_id") else None)
        elif payment.purpose == PaymentPurpose.LEAGUE:
            activity_id = payment.league_id or (UUID(str(meta["league_id"])) if meta.get("league_id") else None)

        clean_meta: dict[str, str | int | float | bool | None] = {}
        for k, v in meta.items():
            if k in ("selected_method", "notes"):
                continue
            if isinstance(v, (str, int, float, bool)) or v is None:
                clean_meta[k] = v
            elif isinstance(v, list) and k == "accepted_policy_version_ids":
                pass

        accepted_policies: list[UUID] | None = None
        if isinstance(meta.get("accepted_policy_version_ids"), list):
            try:
                accepted_policies = [UUID(str(x)) for x in meta["accepted_policy_version_ids"]]
            except Exception:
                accepted_policies = None

        req = CheckoutInitiateRequest(
            club_id=payment.club_id,
            purpose=payment.purpose,
            activity_id=activity_id,
            start_at=start_at_dt,
            end_at=end_at_dt,
            start_date=start_date_val,
            payment_method=PaymentMethod.ONLINE,
            selected_method=selected_method or meta.get("selected_method") or "upi",
            provider=payment.provider,
            currency=payment.currency or "USD",
            notes=meta.get("notes") if isinstance(meta.get("notes"), str) else None,
            accepted_policy_version_ids=accepted_policies,
            metadata=clean_meta,
        )
        return await self.initiate_checkout(user_id=user_id, payload=req)

    async def get_payment_audit_logs(
        self,
        payment_id: UUID,
    ) -> list[PaymentAuditLogResponse]:
        logs = await self.payment_repo.list_audit_logs(payment_id)
        return [PaymentAuditLogResponse.model_validate(entry) for entry in logs]

    async def verify_checkout(
        self,
        user_id: UUID,
        payload: CheckoutVerifyRequest,
    ) -> CheckoutVerifyResponse:
        """
        Verify payment signature or order status, update transaction state to SUCCEEDED,
        and fulfill activity registration / booking atomically.
        """
        payment = await self.payment_repo.get_by_id(payload.payment_id, for_update=True)
        if not payment:
            raise HTTPException(status_code=404, detail="Payment record not found")
        if payment.player_id != user_id:
            raise HTTPException(status_code=403, detail="Unauthorized: Payment belongs to another player")

        # Idempotent checks for already-fulfilled payments (covers both SUCCEEDED and fulfilled PENDING)
        already_fulfilled_info: dict[str, Any] | None = None
        if payment.purpose == PaymentPurpose.COURT_BOOKING and payment.booking_id:
            existing_b = await self.booking_repo.get_by_id(payment.booking_id)
            if existing_b:
                already_fulfilled_info = {
                    "reference": payment.reference,
                    "booking_id": str(existing_b.id),
                    "court_id": str(existing_b.court_id),
                    "court_name": existing_b.court.name if existing_b.court else "Court",
                    "club_id": str(existing_b.club_id),
                    "start_at": existing_b.start_at.isoformat(),
                    "end_at": existing_b.end_at.isoformat(),
                    "total_price": float(payment.amount),
                    "currency": payment.currency,
                    "status": existing_b.status.value,
                }
        elif payment.purpose == PaymentPurpose.MEMBERSHIP and payment.subscription_id:
            existing_sub = await self.subscription_repo.get_by_id(
                payment.subscription_id, club_id=payment.club_id
            )
            if existing_sub:
                already_fulfilled_info = {
                    "reference": payment.reference,
                    "subscription_id": str(existing_sub.id),
                    "plan_id": str(existing_sub.membership_plan_id),
                    "plan_name": existing_sub.plan.name if existing_sub.plan else "Membership Plan",
                    "status": existing_sub.status.value if payment.status == PaymentStatus.SUCCEEDED else "pending",
                    "payment_status": payment.status.value,
                }
        elif payment.purpose == PaymentPurpose.LESSON and payment.lesson_id:
            existing_reg = await self.lesson_reg_repo.get_active_registration_for_user(
                payment.lesson_id, payment.player_id
            )
            if existing_reg:
                already_fulfilled_info = {
                    "reference": payment.reference,
                    "lesson_id": str(payment.lesson_id),
                    "registration_id": str(existing_reg.id),
                    "status": existing_reg.status.value,
                }
        elif payment.purpose == PaymentPurpose.EVENT and payment.event_id:
            existing_reg = await self.event_repo.get_active_registration_for_user(
                payment.event_id, payment.player_id
            )
            if existing_reg:
                already_fulfilled_info = {
                    "reference": payment.reference,
                    "event_id": str(payment.event_id),
                    "registration_id": str(existing_reg.id),
                    "status": existing_reg.status.value,
                }
        elif payment.purpose == PaymentPurpose.LEAGUE and payment.league_id:
            caller_pm = await self.player_membership_repo.get_by_user_and_club(
                user_id=payment.player_id, club_id=payment.club_id
            )
            if caller_pm:
                existing_team = await self.league_repo.find_player_team_in_league(
                    payment.league_id, caller_pm.id
                )
                if existing_team:
                    already_fulfilled_info = {
                        "reference": payment.reference,
                        "league_id": str(payment.league_id),
                        "team_id": str(existing_team.id),
                        "team_name": existing_team.name,
                        "status": "confirmed",
                    }

        if payment.status == PaymentStatus.SUCCEEDED:
            full = await self.payment_repo.get_by_id(payment.id)
            booking_or_reg: dict[str, Any] = already_fulfilled_info or {"reference": payment.reference, "status": "confirmed"}
            if payment.purpose == PaymentPurpose.LESSON and payment.lesson_id and not already_fulfilled_info:
                # Reconciliation: fulfill missing registration for verified payment
                try:
                    from app.services.lesson_service import LessonService
                    meta_reconcile = {}
                    if payment.notes and "[META]" in payment.notes:
                        try:
                            meta_reconcile = json.loads(payment.notes.split("[META]", 1)[1])
                        except Exception:
                            meta_reconcile = {}
                    l_res = await LessonService(self.db).register_player(
                        lesson_id=payment.lesson_id,
                        user_id=payment.player_id,
                        notes=meta_reconcile.get("notes"),
                        skip_payment_creation=True,
                    )
                    await self.db.commit()
                    booking_or_reg.update({
                        "lesson_id": str(payment.lesson_id),
                        "registration_id": str(l_res.id),
                        "status": l_res.status.value,
                    })
                except Exception as err:
                    logger.error(f"Failed to reconcile lesson registration for succeeded payment {payment.id}: {err}")
                    booking_or_reg["lesson_id"] = str(payment.lesson_id)

            return CheckoutVerifyResponse(
                success=True,
                payment=PlayerPaymentResponse.from_orm_model(full),
                message="Payment already verified and confirmed.",
                booking_or_registration=booking_or_reg,
            )

        if payment.status == PaymentStatus.PENDING and not payload.collect_payment and already_fulfilled_info is not None:
            full = await self.payment_repo.get_by_id(payment.id)
            return CheckoutVerifyResponse(
                success=True,
                payment=PlayerPaymentResponse.from_orm_model(full),
                message="Confirmed. Payment is pending collection.",
                booking_or_registration=already_fulfilled_info,
            )

        now = datetime.now(timezone.utc)
        meta = self._parse_payment_meta(payment)

        if not payload.collect_payment:
            # No active payment gateway connected: preserve PENDING status without faking payment completion
            if payload.accepted_policy_version_ids:
                meta["accepted_policy_version_ids"] = [
                    str(vid) for vid in payload.accepted_policy_version_ids
                ]
            prev_st = payment.status.value
            payment.status = PaymentStatus.PENDING
            payment.paid_at = None
            payment.provider_payment_id = None
            payment.payment_method = PaymentMethod.OTHER
            payment.fulfillment_status = "pending"
            payment.updated_at = now
            await self.payment_repo.add_audit_log(
                payment_id=payment.id,
                from_status=prev_st,
                to_status=PaymentStatus.PENDING.value,
                trigger_source="pending_collection_confirm",
                actor_user_id=user_id,
                message="Booking/registration recorded as pending collection.",
            )
            try:
                booking_or_reg = await self._fulfill_activity_and_notify(
                    payment=payment,
                    meta=meta,
                    user_id=user_id,
                )
            except HTTPException:
                await self.db.rollback()
                raise
            except Exception as exc:
                await self.db.rollback()
                logger.exception(f"Unexpected error during pending-collection fulfillment: {exc}")
                raise HTTPException(
                    status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                    detail="Unable to complete reservation right now. Please try again.",
                ) from exc

            full = await self.payment_repo.get_by_id(payment.id)
            return CheckoutVerifyResponse(
                success=True,
                payment=PlayerPaymentResponse.from_orm_model(full),
                message="Confirmed. Payment is pending collection.",
                booking_or_registration=booking_or_reg,
            )

        if payment.provider_order_id and payload.provider_order_id and payment.provider_order_id != payload.provider_order_id:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Order ID does not match the initiated payment session.",
            )

        if payment.provider and payment.provider not in ("direct", "sandbox", "free"):
            if payload.provider and payload.provider.lower() != payment.provider.lower():
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Payment provider does not match the initiated payment session.",
                )

        resolved_provider = (
            payment.provider
            if (payment.provider and payment.provider not in ("direct", "sandbox", "free"))
            else payload.provider
        )
        gateway = get_payment_gateway(resolved_provider)
        provider_name = (resolved_provider or "direct").lower()

        async def _mark_verify_failed(reason: str, target_st: PaymentStatus = PaymentStatus.FAILED) -> None:
            fail_now = datetime.now(timezone.utc)
            prev_st_val = payment.status.value
            payment.status = target_st
            if target_st == PaymentStatus.CANCELLED:
                payment.cancelled_at = fail_now
            elif target_st == PaymentStatus.EXPIRED:
                payment.expired_at = fail_now
            else:
                payment.failed_at = fail_now
            payment.reconciled_at = fail_now
            payment.next_reconciliation_at = None
            payment.fulfillment_status = "not_required"
            payment.failure_reason = reason
            if payment.subscription_id:
                linked_sub = await self.subscription_repo.get_by_id(payment.subscription_id, club_id=payment.club_id)
                if linked_sub and linked_sub.status in (SubscriptionStatus.SCHEDULED, SubscriptionStatus.PENDING):
                    linked_sub.status = SubscriptionStatus.CANCELLED
                    linked_sub.cancelled_at = fail_now
                    linked_sub.cancellation_reason = f"Payment {target_st.value}: {reason}"
                    linked_sub.updated_at = fail_now
            await self.payment_repo.add_audit_log(
                payment_id=payment.id,
                from_status=prev_st_val,
                to_status=target_st.value,
                trigger_source="verify_checkout",
                actor_user_id=user_id,
                message=reason,
            )
            await self.db.commit()
            try:
                from app.core.events import EventType, dispatch_event
                if payment.subscription_id or payment.purpose == PaymentPurpose.MEMBERSHIP:
                    await dispatch_event(
                        event_type=EventType.PLAYER_MEMBERSHIP_UPDATED,
                        data={
                            "subscription_id": str(payment.subscription_id) if payment.subscription_id else None,
                            "club_id": str(payment.club_id),
                            "user_id": str(payment.player_id),
                            "status": "cancelled" if target_st == PaymentStatus.CANCELLED else "payment_failed",
                            "payment_status": target_st.value,
                        },
                        club_id=payment.club_id,
                        user_id=payment.player_id,
                    )
                ev_name = (
                    "payment.cancelled"
                    if target_st == PaymentStatus.CANCELLED
                    else ("payment.expired" if target_st == PaymentStatus.EXPIRED else "payment.failed")
                )
                await dispatch_event(
                    event_type=ev_name,
                    data={
                        "payment_id": str(payment.id),
                        "reference": payment.reference,
                        "purpose": payment.purpose.value,
                        "club_id": str(payment.club_id),
                        "player_id": str(payment.player_id),
                    },
                    club_id=payment.club_id,
                    user_id=payment.player_id,
                )
            except Exception:
                pass

        if payment.status == PaymentStatus.REFUNDED:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Payment in '{payment.status.value}' state cannot be confirmed.",
            )
        if payment.status in (PaymentStatus.CANCELLED, PaymentStatus.EXPIRED) and provider_name not in ("cashfree", "razorpay", "stripe"):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Payment in '{payment.status.value}' state cannot be confirmed.",
            )

        if payment.purpose == PaymentPurpose.MEMBERSHIP and "plan_id" in meta:
            try:
                expected_plan_id = UUID(str(meta["plan_id"]))
            except (ValueError, TypeError) as exc:
                await _mark_verify_failed("Invalid membership plan reference on payment")
                raise HTTPException(status_code=400, detail="Invalid membership plan metadata.") from exc
            plan = await self.plan_repo.get_by_id(expected_plan_id, club_id=payment.club_id)
            if not plan or ("source_subscription_id" not in meta and plan.status != PlanStatus.ACTIVE):
                await _mark_verify_failed("Membership plan unavailable or inactive")
                raise HTTPException(status_code=400, detail="Selected membership plan is no longer active.")
            expected_base = Decimal(str(plan.price)).quantize(Decimal("0.01"))
            expected_tax = (expected_base * Decimal("0.05")).quantize(Decimal("0.01"))
            expected_total = (expected_base + expected_tax).quantize(Decimal("0.01"))
            if Decimal(str(payment.amount)).quantize(Decimal("0.01")) != expected_total:
                await _mark_verify_failed("Membership payment amount mismatch")
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Payment amount does not match selected membership plan price.",
                )

        if provider_name in ("stripe", "razorpay"):
            # Cryptographic signature verification for external gateways when enabled
            valid = gateway.verify_payment_signature(
                payment_id=payload.provider_payment_id or "",
                order_id=payload.provider_order_id,
                signature=payload.provider_signature or "",
            )
            if not valid:
                await _mark_verify_failed("Cryptographic signature verification failed")
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Payment signature verification failed. Transaction was not confirmed.",
                )
        elif provider_name == "cashfree":
            ok, cf_pay_id, cf_err, cf_status = gateway.verify_order_status(
                order_id=payload.provider_order_id,
                expected_amount=payment.amount,
                expected_currency=payment.currency,
            )
            cf_st_upper = (cf_status or "").upper()
            if not ok:
                # Uncertain / delayed / temporary API issue: keep payment PENDING for reconciliation instead of failing it!
                if cf_st_upper in ("ACTIVE", "PENDING", "TIMEOUT", "NETWORK_ERROR", "API_ERROR", "ERROR"):
                    prev_st_val = payment.status.value
                    payment.status = PaymentStatus.PENDING
                    payment.reconciled_at = now
                    payment.next_reconciliation_at = now + timedelta(seconds=30)
                    payment.last_reconciliation_error = cf_err
                    payment.updated_at = now
                    if prev_st_val != PaymentStatus.PENDING.value:
                        await self.payment_repo.add_audit_log(
                            payment_id=payment.id,
                            from_status=prev_st_val,
                            to_status=PaymentStatus.PENDING.value,
                            trigger_source="verify_checkout_pending",
                            provider_status=cf_st_upper,
                            actor_user_id=user_id,
                            message=cf_err or "Awaiting gateway payment confirmation.",
                        )
                    await self.db.commit()
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail=cf_err or "Payment is still pending confirmation at Cashfree.",
                    )
                if cf_st_upper in ("USER_DROPPED", "CANCELLED"):
                    await _mark_verify_failed(cf_err or "Payment was cancelled before completion", PaymentStatus.CANCELLED)
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail=cf_err or "Payment was cancelled before completion.",
                    )
                if cf_st_upper == "EXPIRED":
                    await _mark_verify_failed(cf_err or "Payment session expired", PaymentStatus.EXPIRED)
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail=cf_err or "Payment session expired.",
                    )
                await _mark_verify_failed(cf_err or "Cashfree order verification failed", PaymentStatus.FAILED)
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=cf_err or "Cashfree payment verification failed.",
                )
            if cf_pay_id and not payload.provider_payment_id:
                payload.provider_payment_id = cf_pay_id
        else:
            settings = get_settings()
            app_env = (getattr(settings, "APP_ENV", "development") or "development").lower()
            if payload.provider_signature:
                valid = DirectPaymentGateway().verify_payment_signature(
                    payment_id=payload.provider_payment_id or "",
                    order_id=payload.provider_order_id,
                    signature=payload.provider_signature,
                    expected_amount=payment.amount,
                    expected_currency=payment.currency,
                )
                if not valid:
                    await _mark_verify_failed("Cryptographic direct gateway signature verification failed")
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="Payment authorization signature verification failed.",
                    )
            elif app_env not in ("test", "testing"):
                await _mark_verify_failed("Missing server payment authorization signature")
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Server-verified gateway authorization signature is required.",
                )
            elif not payload.provider_payment_id:
                payload.provider_payment_id = f"direct_{uuid.uuid4().hex[:12]}"

        if payload.accepted_policy_version_ids:
            meta["accepted_policy_version_ids"] = [
                str(vid) for vid in payload.accepted_policy_version_ids
            ]

        prev_pre_success_status = payment.status.value
        payment.status = PaymentStatus.SUCCEEDED
        payment.paid_at = now
        payment.reconciled_at = now
        payment.next_reconciliation_at = None
        payment.failure_reason = None
        payment.fulfillment_status = "fulfilled"
        payment.fulfilled_at = now
        payment.provider_payment_id = payload.provider_payment_id
        payment.updated_at = now
        await self.payment_repo.add_audit_log(
            payment_id=payment.id,
            from_status=prev_pre_success_status,
            to_status=PaymentStatus.SUCCEEDED.value,
            trigger_source="verify_checkout",
            provider_status="PAID",
            actor_user_id=user_id,
            message=f"Verified payment via '{provider_name}'.",
            details={"provider_payment_id": payload.provider_payment_id},
        )

        try:
            booking_or_reg = await self._fulfill_activity_and_notify(
                payment=payment,
                meta=meta,
                user_id=user_id,
            )
        except HTTPException as exc:
            await self.db.rollback()
            await self._attempt_refund_after_fulfillment_failure(
                payment_id=payload.payment_id,
                actor_user_id=user_id,
                reason=f"Fulfillment could not complete after payment verification ({exc.detail}). Automatic refund initiated.",
            )
            raise
        except Exception as exc:
            await self.db.rollback()
            logger.exception(f"Unexpected error during paid checkout fulfillment: {exc}")
            await self._attempt_refund_after_fulfillment_failure(
                payment_id=payload.payment_id,
                actor_user_id=user_id,
                reason="Unexpected fulfillment failure after payment verification. Automatic refund initiated.",
            )
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Unable to fulfill transaction after payment verification. A full refund has been initiated.",
            ) from exc

        full = await self.payment_repo.get_by_id(payment.id)
        return CheckoutVerifyResponse(
            success=True,
            payment=PlayerPaymentResponse.from_orm_model(full),
            message="Payment successfully verified and booking confirmed.",
            booking_or_registration=booking_or_reg,
        )

    async def _attempt_refund_after_fulfillment_failure(
        self,
        payment_id: UUID,
        actor_user_id: UUID,
        reason: str,
    ) -> None:
        """Attempt gateway refund and mark payment refunded with audit trail after fulfillment fails."""
        fresh_payment = await self.payment_repo.get_by_id(payment_id)
        if (
            not fresh_payment
            or fresh_payment.amount <= Decimal("0.00")
            or fresh_payment.status == PaymentStatus.REFUNDED
        ):
            return

        now_rf = datetime.now(timezone.utc)
        refund_id = f"rf_{uuid.uuid4().hex[:14]}"
        provider_refund_id = None
        if fresh_payment.provider and fresh_payment.provider not in ("direct", "sandbox", "free") and fresh_payment.provider_payment_id:
            try:
                gw = get_payment_gateway(fresh_payment.provider)
                ok, gw_ref_id, err, _ = gw.issue_refund(
                    payment_id=fresh_payment.provider_payment_id,
                    order_id=fresh_payment.provider_order_id,
                    amount=fresh_payment.amount,
                    currency=fresh_payment.currency or "USD",
                    refund_id=refund_id,
                    reason=reason,
                )
                if ok:
                    provider_refund_id = gw_ref_id or refund_id
                else:
                    logger.error(f"Automatic gateway refund failed for payment {fresh_payment.id}: {err}")
            except Exception as gw_exc:
                logger.exception(f"Automatic gateway refund exception for payment {fresh_payment.id}: {gw_exc}")

        prev_status = fresh_payment.status.value
        fresh_payment.status = PaymentStatus.REFUNDED
        fresh_payment.refund_reason = reason
        fresh_payment.refunded_at = now_rf
        fresh_payment.refunded_amount = fresh_payment.amount
        if provider_refund_id:
            fresh_payment.provider_refund_id = provider_refund_id
        await self.payment_repo.add_audit_log(
            payment_id=fresh_payment.id,
            from_status=prev_status,
            to_status=PaymentStatus.REFUNDED.value,
            trigger_source="auto_refund_fulfillment_failure",
            actor_user_id=actor_user_id,
            message=reason,
        )
        await self.db.commit()

    async def _fulfill_activity_and_notify(
        self,
        payment: Payment,
        meta: dict[str, Any],
        user_id: UUID,
    ) -> dict[str, Any]:
        """
        Fulfill the purchased/complimentary activity, persist the corresponding records,
        send in-app notifications, and dispatch real-time WebSocket events.
        """
        now = datetime.now(timezone.utc)
        booking_or_reg: dict[str, Any] = {
            "payment_reference": payment.reference,
            "status": "confirmed",
            "paid_at": now.isoformat(),
        }

        # Activity Fulfillment (skip if already fulfilled on prior call)
        if payment.purpose == PaymentPurpose.COURT_BOOKING and not payment.booking_id:
            court_id = UUID(meta["court_id"]) if "court_id" in meta else None
            start_dt = datetime.fromisoformat(meta["start_at"]) if "start_at" in meta else None
            end_dt = datetime.fromisoformat(meta["end_at"]) if "end_at" in meta else None

            if not (court_id and start_dt and end_dt):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Incomplete court booking checkout metadata.",
                )

            if court_id and start_dt and end_dt:
                conflicts = await self.booking_repo.find_conflicts(
                    court_id=court_id,
                    start_at=start_dt,
                    end_at=end_dt,
                )
                if conflicts:
                    payment.status = PaymentStatus.REFUNDED
                    payment.refund_reason = "Court slot was taken during checkout. Automatic refund initiated."
                    payment.refunded_at = now
                    payment.refunded_amount = payment.amount
                    await self.db.commit()
                    raise HTTPException(
                        status_code=status.HTTP_409_CONFLICT,
                        detail="Selected court slot is no longer available. A full refund has been initiated.",
                    )

                requested_staff_booking = bool(meta.get("staff_booking", False))
                is_staff_booking = False
                if requested_staff_booking:
                    from app.repositories.club_membership_repository import ClubMembershipRepository
                    staff_mem = await ClubMembershipRepository(self.db).get_by_user_and_club(
                        user_id=payment.created_by_user_id or user_id,
                        club_id=payment.club_id,
                    )
                    is_staff_booking = bool(staff_mem and staff_mem.is_active)
                target_player_id = None
                if is_staff_booking and meta.get("player_id"):
                    try:
                        target_player_id = UUID(str(meta["player_id"]))
                    except Exception:
                        target_player_id = None
                elif not is_staff_booking:
                    target_player_id = payment.player_id

                booking_type = BookingType.STAFF if is_staff_booking else BookingType.PLAYER
                booking_notes = meta.get("notes")
                if is_staff_booking and meta.get("guest_name"):
                    prefix = f"Walk-in Guest: {meta['guest_name']}"
                    booking_notes = f"{prefix}\n{booking_notes}" if booking_notes else prefix

                raw_player_count = meta.get("player_count")
                parsed_player_count = int(raw_player_count) if raw_player_count is not None and str(raw_player_count).isdigit() else None

                booking = await self.booking_repo.create(
                    club_id=payment.club_id,
                    court_id=court_id,
                    player_id=target_player_id,
                    created_by_user_id=user_id,
                    booking_type=booking_type,
                    start_at=start_dt,
                    end_at=end_dt,
                    status=BookingStatus.CONFIRMED,
                    notes=booking_notes,
                    price_per_hour=Decimal(str(meta.get("hourly_rate") if meta.get("hourly_rate") is not None else "40.00")),
                    total_price=payment.amount,
                    currency=payment.currency,
                    player_count=parsed_player_count,
                )
                payment.booking_id = booking.id
                court_display_name = booking.court.name if booking.court else "Court"
                club_display_name = payment.club.name if hasattr(payment, "club") and payment.club else "Club"
                booking_or_reg.update({
                    "booking_id": str(booking.id),
                    "court_id": str(booking.court_id),
                    "court_name": court_display_name,
                    "club_id": str(payment.club_id),
                    "club_name": club_display_name,
                    "start_at": booking.start_at.isoformat(),
                    "end_at": booking.end_at.isoformat(),
                    "total_price": float(payment.amount),
                    "currency": payment.currency,
                    "status": "confirmed",
                })

        elif payment.purpose == PaymentPurpose.TOURNAMENT:
            tournament_id = payment.tournament_id or (UUID(meta["tournament_id"]) if "tournament_id" in meta else None)
            if not tournament_id:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Tournament identifier is missing from checkout metadata.",
                )
            from app.repositories.tournament_registration_repository import TournamentRegistrationRepository
            from app.repositories.club_player_membership_repository import ClubPlayerMembershipRepository
            from app.models.tournament_registration import RegistrationStatus
            from app.services.tournament_service import TournamentService
            from app.schemas.tournament_registration import PlayerSelfRegistrationRequest

            existing_reg = None
            t_obj = await self.tournament_repo.get_by_id(tournament_id)
            if t_obj:
                cpm = await ClubPlayerMembershipRepository(self.db).get_by_user_and_club(
                    payment.player_id, t_obj.club_id
                )
                if cpm:
                    candidate_reg = await TournamentRegistrationRepository(self.db).get_by_tournament_and_player(
                        tournament_id, cpm.id
                    )
                    if candidate_reg and candidate_reg.status != RegistrationStatus.CANCELLED:
                        existing_reg = candidate_reg

            if existing_reg:
                reg_ref = getattr(existing_reg, "reference_number", None) or f"REG-{now.year}-{existing_reg.id.hex[:6].upper()}"
                booking_or_reg.update({
                    "id": str(existing_reg.id),
                    "tournament_id": str(tournament_id),
                    "reference_number": reg_ref,
                    "status": existing_reg.status.value,
                    "team_name": getattr(existing_reg, "team_name", None),
                })
            else:
                partner_mem_id = None
                if meta.get("partner_membership_id"):
                    try:
                        partner_mem_id = UUID(str(meta["partner_membership_id"]))
                    except (ValueError, TypeError):
                        partner_mem_id = None

                age_val = None
                if meta.get("age"):
                    try:
                        age_val = int(meta["age"])
                    except (ValueError, TypeError):
                        age_val = None

                t_payload = PlayerSelfRegistrationRequest(
                    partner_name=meta.get("partner_name"),
                    partner_email=meta.get("partner_email"),
                    partner_phone_country_code=meta.get("partner_phone_country_code"),
                    partner_phone=meta.get("partner_phone"),
                    partner_membership_id=partner_mem_id,
                    partner_gender=meta.get("partner_gender"),
                    team_name=meta.get("team_name"),
                    skill_level=meta.get("skill_level"),
                    partner_skill_level=meta.get("partner_skill_level"),
                    gender=meta.get("gender"),
                    age=age_val,
                    phone=meta.get("phone"),
                    phone_country_code=meta.get("phone_country_code"),
                    notes=meta.get("notes"),
                    payment_method="online",
                )
                t_res = await TournamentService(self.db).register_player(
                    tournament_id=tournament_id,
                    user_id=payment.player_id,
                    payload=t_payload,
                    skip_payment_creation=True,
                )
                booking_or_reg.update({
                    "id": str(t_res.id),
                    "tournament_id": str(tournament_id),
                    "reference_number": t_res.reference_number,
                    "status": t_res.status.value,
                    "team_name": t_res.team_name,
                })

        elif payment.purpose == PaymentPurpose.EVENT:
            event_id = payment.event_id or (UUID(meta["event_id"]) if "event_id" in meta else None)
            if not event_id:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Event identifier is missing from checkout metadata.",
                )
            existing_reg = await self.event_repo.get_active_registration_for_user(
                event_id, payment.player_id
            )
            if existing_reg:
                booking_or_reg.update({
                    "event_id": str(event_id),
                    "registration_id": str(existing_reg.id),
                    "status": existing_reg.status.value,
                })
            else:
                from app.services.event_service import EventService
                e_res = await EventService(self.db).register_player(
                    event_id=event_id,
                    user_id=payment.player_id,
                    notes=meta.get("notes"),
                    skip_payment_creation=True,
                )
                booking_or_reg.update({
                    "event_id": str(event_id),
                    "registration_id": str(e_res.id),
                    "status": e_res.status.value,
                })

        elif payment.purpose == PaymentPurpose.LESSON:
            lesson_id = payment.lesson_id or (UUID(meta["lesson_id"]) if "lesson_id" in meta else None)
            if lesson_id:
                try:
                    from app.services.lesson_service import LessonService
                    l_res = await LessonService(self.db).register_player(
                        lesson_id=lesson_id,
                        user_id=payment.player_id,
                        notes=meta.get("notes"),
                        skip_payment_creation=True,
                    )
                    booking_or_reg.update({
                        "lesson_id": str(lesson_id),
                        "registration_id": str(l_res.id),
                        "status": l_res.status.value,
                    })
                except Exception as e:
                    logger.error(f"Lesson auto-registration fulfillment error: {e}")
                    err_msg = str(e).lower()
                    if "full" in err_msg or "conflict" in err_msg or "capacity" in err_msg:
                        payment.status = PaymentStatus.REFUNDED
                        payment.refund_reason = "Lesson capacity reached during checkout. Automatic refund initiated."
                        payment.refunded_at = now
                        payment.refunded_amount = payment.amount
                        await self.db.commit()
                        raise HTTPException(
                            status_code=status.HTTP_409_CONFLICT,
                            detail="Lesson capacity was reached during checkout. A full refund has been initiated.",
                        )
                    # Check if already registered
                    existing = await self.lesson_reg_repo.get_active_registration_for_user(lesson_id, payment.player_id)
                    if existing:
                        booking_or_reg.update({
                            "lesson_id": str(lesson_id),
                            "registration_id": str(existing.id),
                            "status": existing.status.value,
                        })
                    else:
                        raise HTTPException(
                            status_code=status.HTTP_400_BAD_REQUEST,
                            detail=f"Lesson registration failed: {str(e)}",
                        )

        elif payment.purpose == PaymentPurpose.LEAGUE:
            league_id = payment.league_id or (UUID(meta["league_id"]) if "league_id" in meta else None)
            if league_id:
                booking_or_reg["league_id"] = str(league_id)
                if any(
                    meta.get(k) is not None
                    for k in ("team_name", "partner_membership_id", "partner_name", "skill_rating", "partner_skill_rating")
                ):
                    try:
                        from app.services.league_service import (
                            LeagueService,
                            build_league_register_payload_from_meta,
                        )

                        caller_pm = await self.player_membership_repo.get_by_user_and_club(
                            user_id=payment.player_id, club_id=payment.club_id
                        )
                        existing_team = (
                            await self.league_repo.find_player_team_in_league(league_id, caller_pm.id)
                            if caller_pm
                            else None
                        )
                        if existing_team:
                            booking_or_reg.update({
                                "team_id": str(existing_team.id),
                                "team_name": existing_team.name,
                                "status": "confirmed",
                            })
                        else:
                            player_user = await self.user_repo.get_by_id(payment.player_id)
                            if player_user:
                                reg_payload = build_league_register_payload_from_meta(meta)
                                reg_team = await LeagueService(self.db).register_player_team(
                                    league_id=league_id,
                                    user=player_user,
                                    payload=reg_payload,
                                    skip_payment_creation=True,
                                )
                                booking_or_reg.update({
                                    "team_id": str(reg_team.id),
                                    "team_name": reg_team.name,
                                    "status": "confirmed",
                                })
                    except HTTPException as exc:
                        err_lower = str(exc.detail).lower()
                        if payment.status == PaymentStatus.SUCCEEDED and (
                            "capacity" in err_lower or "full" in err_lower or "already registered" in err_lower or "already exists" in err_lower
                        ):
                            payment.status = PaymentStatus.REFUNDED
                            payment.refund_reason = f"League registration fulfillment failed: {exc.detail}. Automatic refund initiated."
                            payment.refunded_at = now
                            payment.refunded_amount = payment.amount
                            await self.db.commit()
                            raise HTTPException(
                                status_code=status.HTTP_409_CONFLICT,
                                detail=f"{exc.detail} A full refund has been initiated.",
                            ) from exc
                        raise
                    except Exception as e:
                        logger.error(f"League auto-registration fulfillment error: {e}")
                        if payment.status == PaymentStatus.SUCCEEDED:
                            payment.status = PaymentStatus.REFUNDED
                            payment.refund_reason = "League registration fulfillment failed during checkout. Automatic refund initiated."
                            payment.refunded_at = now
                            payment.refunded_amount = payment.amount
                            await self.db.commit()
                            raise HTTPException(
                                status_code=status.HTTP_409_CONFLICT,
                                detail="Unable to complete league registration after payment. A full refund has been initiated.",
                            ) from e
                        raise HTTPException(
                            status_code=status.HTTP_400_BAD_REQUEST,
                            detail=f"League registration failed: {str(e)}",
                        ) from e

        elif payment.purpose == PaymentPurpose.MEMBERSHIP:
            membership_info = await self._fulfill_membership_subscription_for_payment(
                payment=payment,
                meta=meta,
            )
            booking_or_reg.update(membership_info)

        # Record auditable club policy acceptances atomically BEFORE committing or notifying
        raw_tx_id = (
            booking_or_reg.get("booking_id")
            or booking_or_reg.get("registration_id")
            or booking_or_reg.get("subscription_id")
            or booking_or_reg.get("team_id")
            or booking_or_reg.get("id")
            or payment.id
        )
        tx_id = UUID(str(raw_tx_id)) if raw_tx_id else payment.id
        await self._record_policy_acceptances_for_payment(
            payment=payment,
            meta=meta,
            user_id=user_id,
            fallback_transaction_id=tx_id,
            transaction_type=meta.get("policy_transaction_type") or payment.purpose.value,
        )

        # Send in-app notification
        try:
            from app.services.notification_service import NotificationService
            notif_svc = NotificationService(self.db)
            if payment.status == PaymentStatus.SUCCEEDED and payment.amount > Decimal("0.00"):
                notif_title = (
                    "Membership Activated!"
                    if payment.purpose == PaymentPurpose.MEMBERSHIP
                    else "Payment Confirmed!"
                )
                notif_msg = f"Your payment of {payment.currency} {payment.amount} (Ref: {payment.reference}) has been confirmed."
            elif payment.status == PaymentStatus.SUCCEEDED:
                notif_title = (
                    "Membership Activated!"
                    if payment.purpose == PaymentPurpose.MEMBERSHIP
                    else "Booking Confirmed!"
                )
                notif_msg = f"Your complimentary booking/registration (Ref: {payment.reference}) is confirmed."
            else:
                notif_title = (
                    "Membership Upgrade Pending Payment"
                    if payment.purpose == PaymentPurpose.MEMBERSHIP
                    else "Confirmed (Payment Pending)"
                )
                notif_msg = (
                    f"Your membership upgrade (Ref: {payment.reference}) is recorded. Payment of {payment.currency} {payment.amount} is pending collection."
                    if payment.purpose == PaymentPurpose.MEMBERSHIP
                    else f"Your reservation (Ref: {payment.reference}) is recorded. Payment of {payment.currency} {payment.amount} is pending collection."
                )
            pending_checkout_notif = await notif_svc.create_notification(
                user_id=payment.player_id,
                club_id=payment.club_id,
                category="payment",
                title=notif_title,
                message=notif_msg,
                data={
                    "payment_id": str(payment.id),
                    "reference": payment.reference,
                    "purpose": payment.purpose.value,
                    "amount": float(payment.amount),
                },
                mandatory=True,
                dispatch_ws=False,
            )
        except Exception:
            pending_checkout_notif = None

        await self.db.commit()

        # ─── Dispatch real-time WebSocket events after DB commit ─────────────────
        try:
            from app.core.events import EventType, dispatch_event
            from app.services.notification_service import NotificationService
            await NotificationService.push_notification_ws(pending_checkout_notif)

            purpose_val = payment.purpose.value if hasattr(payment.purpose, "value") else str(payment.purpose)
            club_id_str = str(payment.club_id) if payment.club_id else None

            if payment.purpose == PaymentPurpose.COURT_BOOKING:
                booking_id = booking_or_reg.get("booking_id")
                court_id_str = booking_or_reg.get("court_id")
                await dispatch_event(
                    event_type="booking.created",
                    data={
                        "booking_id": booking_id,
                        "court_id": court_id_str,
                        "court_name": booking_or_reg.get("court_name"),
                        "club_id": club_id_str,
                        "player_id": str(payment.player_id),
                        "start_at": booking_or_reg.get("start_at"),
                        "end_at": booking_or_reg.get("end_at"),
                        "payment_reference": payment.reference,
                    },
                    club_id=payment.club_id,
                    user_id=payment.player_id,
                )
                await dispatch_event(
                    event_type=EventType.COURT_AVAILABILITY_CHANGED,
                    data={
                        "court_id": court_id_str,
                        "club_id": club_id_str,
                        "start_at": booking_or_reg.get("start_at"),
                        "end_at": booking_or_reg.get("end_at"),
                        "is_available": False,
                    },
                    club_id=payment.club_id,
                )

            elif payment.purpose == PaymentPurpose.EVENT:
                event_id = booking_or_reg.get("event_id") or (str(payment.event_id) if payment.event_id else None)
                await dispatch_event(
                    event_type=EventType.EVENT_REGISTRATION_CREATED,
                    data={
                        "event_id": event_id,
                        "registration_id": booking_or_reg.get("registration_id"),
                        "club_id": club_id_str,
                        "player_id": str(payment.player_id),
                        "payment_reference": payment.reference,
                    },
                    club_id=payment.club_id,
                    user_id=payment.player_id,
                )

            elif payment.purpose == PaymentPurpose.LESSON:
                lesson_id = booking_or_reg.get("lesson_id") or (str(payment.lesson_id) if payment.lesson_id else None)
                await dispatch_event(
                    event_type=EventType.LESSON_REGISTRATION_CREATED,
                    data={
                        "lesson_id": lesson_id,
                        "registration_id": booking_or_reg.get("registration_id"),
                        "club_id": club_id_str,
                        "player_id": str(payment.player_id),
                        "payment_reference": payment.reference,
                    },
                    club_id=payment.club_id,
                    user_id=payment.player_id,
                )

            elif payment.purpose == PaymentPurpose.TOURNAMENT:
                tournament_id = booking_or_reg.get("tournament_id") or (str(payment.tournament_id) if payment.tournament_id else None)
                await dispatch_event(
                    event_type=EventType.TOURNAMENT_REGISTRATION_CREATED,
                    data={
                        "tournament_id": tournament_id,
                        "registration_id": booking_or_reg.get("id"),
                        "club_id": club_id_str,
                        "player_id": str(payment.player_id),
                        "payment_reference": payment.reference,
                    },
                    club_id=payment.club_id,
                    user_id=payment.player_id,
                )

            elif payment.purpose == PaymentPurpose.MEMBERSHIP:
                await dispatch_event(
                    event_type=EventType.PLAYER_MEMBERSHIP_UPDATED,
                    data={
                        "subscription_id": booking_or_reg.get("subscription_id"),
                        "plan_id": booking_or_reg.get("plan_id"),
                        "plan_name": booking_or_reg.get("plan_name"),
                        "club_id": club_id_str,
                        "user_id": str(payment.player_id),
                        "status": booking_or_reg.get("status", "pending"),
                        "payment_status": payment.status.value,
                        "payment_reference": payment.reference,
                    },
                    club_id=payment.club_id,
                    user_id=payment.player_id,
                )

            elif payment.purpose == PaymentPurpose.LEAGUE:
                league_id = booking_or_reg.get("league_id") or (str(payment.league_id) if payment.league_id else None)
                await dispatch_event(
                    event_type=EventType.LEAGUE_REGISTRATION_CREATED,
                    data={
                        "league_id": league_id,
                        "club_id": club_id_str,
                        "player_id": str(payment.player_id),
                        "payment_reference": payment.reference,
                    },
                    club_id=payment.club_id,
                    user_id=payment.player_id,
                )

            # Broadcast payment.confirmed only when payment was actually collected/succeeded
            if payment.status == PaymentStatus.SUCCEEDED:
                await dispatch_event(
                    event_type="payment.confirmed",
                    data={
                        "payment_id": str(payment.id),
                        "purpose": purpose_val,
                        "amount": float(payment.amount),
                        "club_id": club_id_str,
                        "player_id": str(payment.player_id),
                        "reference": payment.reference,
                    },
                    club_id=payment.club_id,
                    user_id=payment.player_id,
                )
        except Exception as ws_err:
            # Never block the checkout response due to WS dispatch failure
            logger.warning(f"[_fulfill_activity_and_notify] WS event dispatch failed (non-blocking): {ws_err}")

        return booking_or_reg

        full = await self.payment_repo.get_by_id(payment.id)
        return CheckoutVerifyResponse(
            success=True,
            payment=PlayerPaymentResponse.from_orm_model(full),
            message="Payment successfully verified and booking confirmed.",
            booking_or_registration=booking_or_reg,
        )

    async def process_webhook(
        self,
        provider: str,
        payload_bytes: bytes,
        signature_header: str,
        timestamp_header: Optional[str] = None,
    ) -> dict[str, Any]:
        """
        Process incoming payment webhooks from Cashfree, Razorpay, Stripe, or Direct idempotently.
        Deduplicates repeat deliveries, validates amount & signatures, handles late captures
        even after local expiry/cancellation/failure, handles refunds, and emits WebSocket events.
        """
        gateway = get_payment_gateway(provider)
        if not gateway.verify_webhook_signature(payload_bytes, signature_header, timestamp_header=timestamp_header):
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid webhook signature")

        try:
            data = json.loads(payload_bytes.decode("utf-8"))
        except Exception:
            raise HTTPException(status_code=400, detail="Invalid JSON payload")

        prov_lower = provider.lower()
        event_type = str(data.get("event") or data.get("type") or "")
        payload_hash = hashlib.sha256(payload_bytes).hexdigest()

        raw_event_id = (
            data.get("event_id")
            or data.get("id")
            or data.get("data", {}).get("event_id")
        )

        provider_order_id = None
        provider_payment_id = None
        webhook_amount_display: Decimal | None = None
        refund_amount_display: Decimal | None = None
        refund_reason_text: str | None = None
        is_success = False
        is_cancelled = False
        is_expired = False
        is_failure = False
        is_refund = False

        if prov_lower == "cashfree":
            cf_data = data.get("data", {})
            cf_order = cf_data.get("order", {})
            cf_payment = cf_data.get("payment", {})
            cf_refund = cf_data.get("refund", {})
            provider_order_id = cf_order.get("order_id") or cf_refund.get("order_id") or data.get("order_id")
            provider_payment_id = str(
                cf_payment.get("cf_payment_id")
                or cf_payment.get("payment_id")
                or cf_refund.get("cf_payment_id")
                or ""
            ) or None
            cf_status = str(cf_payment.get("payment_status") or cf_order.get("order_status") or "").upper()
            cf_refund_status = str(cf_refund.get("refund_status") or "").upper()
            raw_amt = cf_payment.get("payment_amount") if cf_payment.get("payment_amount") is not None else cf_order.get("order_amount")
            if raw_amt is not None:
                try:
                    webhook_amount_display = Decimal(str(raw_amt)).quantize(Decimal("0.01"))
                except Exception:
                    webhook_amount_display = None

            if event_type in ("REFUND_STATUS_WEBHOOK",) or cf_refund_status == "SUCCESS":
                is_refund = True
                if cf_refund.get("refund_amount") is not None:
                    try:
                        refund_amount_display = Decimal(str(cf_refund["refund_amount"])).quantize(Decimal("0.01"))
                    except Exception:
                        refund_amount_display = None
                refund_reason_text = cf_refund.get("refund_note") or "Provider webhook confirmed refund"
            elif event_type in ("PAYMENT_SUCCESS_WEBHOOK", "ORDER_PAID") or cf_status in ("SUCCESS", "PAID"):
                is_success = True
            elif event_type in ("PAYMENT_EXPIRED_WEBHOOK", "ORDER_EXPIRED") or cf_status == "EXPIRED":
                is_expired = True
            elif event_type in ("PAYMENT_USER_DROPPED_WEBHOOK",) or cf_status in ("USER_DROPPED", "CANCELLED"):
                is_cancelled = True
            elif event_type in ("PAYMENT_FAILED_WEBHOOK",) or cf_status == "FAILED":
                is_failure = True

        elif prov_lower == "razorpay":
            payload_data = data.get("payload", {})
            payment_entity = payload_data.get("payment", {}).get("entity", {})
            refund_entity = payload_data.get("refund", {}).get("entity", {})
            provider_payment_id = payment_entity.get("id") or refund_entity.get("payment_id")
            provider_order_id = payment_entity.get("order_id") or data.get("order_id")
            if payment_entity.get("amount") is not None:
                try:
                    webhook_amount_display = (Decimal(str(payment_entity["amount"])) / Decimal("100")).quantize(Decimal("0.01"))
                except Exception:
                    webhook_amount_display = None
            if event_type in ("payment.captured", "order.paid"):
                is_success = True
            elif event_type in ("refund.processed", "payment.refunded"):
                is_refund = True
                if refund_entity.get("amount") is not None:
                    try:
                        refund_amount_display = (Decimal(str(refund_entity["amount"])) / Decimal("100")).quantize(Decimal("0.01"))
                    except Exception:
                        refund_amount_display = None
                refund_reason_text = "Razorpay webhook confirmed refund"
            elif event_type == "order.expired":
                is_expired = True
            elif event_type == "payment.failed":
                is_failure = True

        elif prov_lower == "stripe":
            obj = data.get("data", {}).get("object", {})
            provider_order_id = obj.get("payment_intent") or obj.get("id")
            provider_payment_id = obj.get("latest_charge") or obj.get("id")
            raw_stripe_amt = obj.get("amount_received") if obj.get("amount_received") is not None else obj.get("amount")
            if raw_stripe_amt is not None:
                try:
                    webhook_amount_display = (Decimal(str(raw_stripe_amt)) / Decimal("100")).quantize(Decimal("0.01"))
                except Exception:
                    webhook_amount_display = None
            if event_type in ("payment_intent.succeeded",):
                is_success = True
            elif event_type in ("charge.refunded", "refund.updated"):
                is_refund = True
                if obj.get("amount_refunded") is not None:
                    try:
                        refund_amount_display = (Decimal(str(obj["amount_refunded"])) / Decimal("100")).quantize(Decimal("0.01"))
                    except Exception:
                        refund_amount_display = None
                refund_reason_text = "Stripe webhook confirmed refund"
            elif event_type in ("payment_intent.canceled", "checkout.session.expired"):
                is_expired = "expired" in event_type
                is_cancelled = not is_expired
            elif event_type in ("payment_intent.payment_failed",):
                is_failure = True

        else:
            provider_order_id = data.get("order_id") or data.get("provider_order_id")
            provider_payment_id = data.get("payment_id") or data.get("provider_payment_id")
            if data.get("amount") is not None:
                try:
                    webhook_amount_display = Decimal(str(data["amount"])).quantize(Decimal("0.01"))
                except Exception:
                    webhook_amount_display = None
            if event_type in ("payment.succeeded", "PAYMENT_SUCCESS"):
                is_success = True
            elif event_type in ("payment.expired", "PAYMENT_EXPIRED"):
                is_expired = True
            elif event_type in ("payment.cancelled", "PAYMENT_CANCELLED", "PAYMENT_USER_DROPPED"):
                is_cancelled = True
            elif event_type in ("payment.refunded", "PAYMENT_REFUNDED"):
                is_refund = True
                refund_reason_text = data.get("reason") or "Webhook confirmed refund"
            elif event_type in ("payment.failed", "PAYMENT_FAILED"):
                is_failure = True

        event_key = (
            f"{prov_lower}:{raw_event_id}"
            if raw_event_id
            else f"{prov_lower}:{event_type or 'evt'}:{provider_order_id or 'none'}:{payload_hash[:24]}"
        )[:160]

        existing_evt = await self.payment_repo.get_webhook_event(event_key)
        if existing_evt and existing_evt.processing_status == "processed":
            return {"status": "processed", "duplicate": True, "event": event_type, "event_id": event_key}

        payment: Payment | None = None
        if provider_order_id:
            payment = await self.payment_repo.get_by_provider_order_id(provider_order_id)

        if not existing_evt:
            existing_evt = await self.payment_repo.record_webhook_event(
                provider=prov_lower,
                event_id=event_key,
                event_type=event_type or None,
                provider_order_id=provider_order_id,
                provider_payment_id=provider_payment_id,
                payment_id=payment.id if payment else None,
                signature_verified=True,
                processing_status="processing",
                payload_hash=payload_hash,
            )

        from app.services.payment_reconciliation import PaymentReconciliationService
        rec_svc = PaymentReconciliationService(self.db)
        now = datetime.now(timezone.utc)

        if payment:
            if is_success:
                expected_amt = Decimal(str(payment.amount)).quantize(Decimal("0.01"))
                if webhook_amount_display is not None and abs(webhook_amount_display - expected_amt) > Decimal("0.01"):
                    prev_st = payment.status.value
                    payment.status = PaymentStatus.FAILED
                    payment.failed_at = now
                    payment.reconciled_at = now
                    payment.next_reconciliation_at = None
                    payment.fulfillment_status = "not_required"
                    payment.failure_reason = (
                        f"Webhook amount mismatch: expected {expected_amt}, received {webhook_amount_display}"
                    )
                    await rec_svc._cancel_unpaid_subscription_if_needed(
                        payment, reason="Webhook amount mismatch", now=now
                    )
                    await self.payment_repo.add_audit_log(
                        payment_id=payment.id,
                        from_status=prev_st,
                        to_status=PaymentStatus.FAILED.value,
                        trigger_source="webhook_amount_mismatch",
                        provider_status=event_type,
                        provider_event_id=event_key,
                        message=payment.failure_reason,
                    )
                    existing_evt.processing_status = "rejected_amount_mismatch"
                    existing_evt.error_message = payment.failure_reason
                    existing_evt.processed_at = now
                    await self.db.commit()
                    await rec_svc._dispatch_status_events(payment, "payment.failed")
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail=f"Webhook payment amount mismatch: expected {expected_amt}, got {webhook_amount_display}",
                    )

                if payment.status == PaymentStatus.SUCCEEDED:
                    existing_evt.processing_status = "processed"
                    existing_evt.processed_at = now
                    await self.db.commit()
                    return {"status": "already_succeeded", "event": event_type, "event_id": event_key}

                # Handles BOTH normal unresolved -> SUCCEEDED and late recovery from FAILED/CANCELLED/EXPIRED
                prev_st = payment.status.value
                payment.status = PaymentStatus.SUCCEEDED
                payment.paid_at = payment.paid_at or now
                payment.reconciled_at = now
                payment.next_reconciliation_at = None
                payment.failure_reason = None
                payment.fulfillment_status = "fulfilled"
                payment.fulfilled_at = now
                payment.provider_event_id = event_key
                if provider_payment_id:
                    payment.provider_payment_id = provider_payment_id

                await self.payment_repo.add_audit_log(
                    payment_id=payment.id,
                    from_status=prev_st,
                    to_status=PaymentStatus.SUCCEEDED.value,
                    trigger_source="webhook_late_recovery" if prev_st in ("failed", "cancelled", "expired") else "webhook_confirmed",
                    provider_status=event_type,
                    provider_event_id=event_key,
                    message="Gateway webhook verified payment completion.",
                    details={"provider_payment_id": provider_payment_id},
                )

                webhook_payment_id = payment.id
                webhook_player_id = payment.player_id
                meta = self._parse_payment_meta(payment)
                try:
                    await self._fulfill_activity_and_notify(
                        payment=payment,
                        meta=meta,
                        user_id=webhook_player_id,
                    )
                    existing_evt.processing_status = "processed"
                    existing_evt.processed_at = datetime.now(timezone.utc)
                    await self.db.commit()
                except Exception as fulfill_err:
                    logger.error(f"Webhook fulfillment failed for payment {webhook_payment_id}: {fulfill_err}")
                    await self.db.rollback()
                    fresh_pay = await self.payment_repo.get_by_id(webhook_payment_id)
                    if (
                        fresh_pay
                        and fresh_pay.amount > Decimal("0.00")
                        and fresh_pay.status != PaymentStatus.REFUNDED
                    ):
                        fresh_pay.status = PaymentStatus.REFUNDED
                        fresh_pay.fulfillment_status = "failed"
                        fresh_pay.fulfillment_error = str(fulfill_err)
                        fresh_pay.refund_reason = (
                            f"Webhook fulfillment failed after capture ({fulfill_err}). "
                            "Automatic refund initiated."
                        )
                        fresh_pay.refunded_at = datetime.now(timezone.utc)
                        fresh_pay.refunded_amount = fresh_pay.amount
                        fresh_pay.reconciled_at = datetime.now(timezone.utc)
                        await self.payment_repo.add_audit_log(
                            payment_id=fresh_pay.id,
                            from_status=PaymentStatus.SUCCEEDED.value,
                            to_status=PaymentStatus.REFUNDED.value,
                            trigger_source="webhook_fulfillment_conflict",
                            provider_event_id=event_key,
                            message=fresh_pay.refund_reason,
                        )
                        await self.db.commit()
                        await rec_svc._dispatch_status_events(fresh_pay, "payment.refunded")

            elif is_refund and payment.status in (PaymentStatus.SUCCEEDED, PaymentStatus.PARTIALLY_REFUNDED):
                prev_st = payment.status.value
                ref_amt = refund_amount_display if refund_amount_display is not None else payment.amount
                existing_ref = payment.refunded_amount or Decimal("0.00")
                new_total_ref = min(payment.amount, existing_ref + ref_amt if existing_ref > 0 else ref_amt)
                target_ref_st = (
                    PaymentStatus.REFUNDED
                    if new_total_ref >= payment.amount
                    else PaymentStatus.PARTIALLY_REFUNDED
                )
                payment.status = target_ref_st
                payment.refunded_amount = new_total_ref
                payment.refund_reason = refund_reason_text or "Provider refund webhook"
                payment.refunded_at = now
                payment.reconciled_at = now
                payment.provider_event_id = event_key
                payment.updated_at = now
                await self.payment_repo.add_audit_log(
                    payment_id=payment.id,
                    from_status=prev_st,
                    to_status=target_ref_st.value,
                    trigger_source="webhook_refund",
                    provider_status=event_type,
                    provider_event_id=event_key,
                    message=payment.refund_reason,
                )
                existing_evt.processing_status = "processed"
                existing_evt.processed_at = now
                await self.db.commit()
                await rec_svc._dispatch_status_events(
                    payment,
                    "payment.refunded",
                    extra_data={"refund_amount": float(new_total_ref)},
                )

            elif is_expired and payment.status.is_unresolved:
                prev_st = payment.status.value
                payment.status = PaymentStatus.EXPIRED
                payment.expired_at = now
                payment.reconciled_at = now
                payment.next_reconciliation_at = None
                payment.fulfillment_status = "not_required"
                payment.provider_event_id = event_key
                payment.failure_reason = f"Payment session expired ({event_type})"
                payment.updated_at = now
                await rec_svc._cancel_unpaid_subscription_if_needed(
                    payment, reason=payment.failure_reason, now=now
                )
                await self.payment_repo.add_audit_log(
                    payment_id=payment.id,
                    from_status=prev_st,
                    to_status=PaymentStatus.EXPIRED.value,
                    trigger_source="webhook_expired",
                    provider_status=event_type,
                    provider_event_id=event_key,
                    message=payment.failure_reason,
                )
                existing_evt.processing_status = "processed"
                existing_evt.processed_at = now
                await self.db.commit()
                await rec_svc._dispatch_status_events(payment, "payment.expired")

            elif is_cancelled and payment.status.is_unresolved:
                prev_st = payment.status.value
                payment.status = PaymentStatus.CANCELLED
                payment.cancelled_at = now
                payment.reconciled_at = now
                payment.next_reconciliation_at = None
                payment.fulfillment_status = "not_required"
                payment.provider_event_id = event_key
                payment.failure_reason = f"Payment cancelled at gateway ({event_type})"
                payment.updated_at = now
                await rec_svc._cancel_unpaid_subscription_if_needed(
                    payment, reason=payment.failure_reason, now=now
                )
                await self.payment_repo.add_audit_log(
                    payment_id=payment.id,
                    from_status=prev_st,
                    to_status=PaymentStatus.CANCELLED.value,
                    trigger_source="webhook_cancelled",
                    provider_status=event_type,
                    provider_event_id=event_key,
                    message=payment.failure_reason,
                )
                existing_evt.processing_status = "processed"
                existing_evt.processed_at = now
                await self.db.commit()
                await rec_svc._dispatch_status_events(payment, "payment.cancelled")

            elif is_failure and payment.status.is_unresolved:
                prev_st = payment.status.value
                payment.status = PaymentStatus.FAILED
                payment.failed_at = now
                payment.reconciled_at = now
                payment.next_reconciliation_at = None
                payment.fulfillment_status = "not_required"
                payment.provider_event_id = event_key
                payment.failure_reason = f"Provider webhook reported {event_type}"
                payment.updated_at = now
                await rec_svc._cancel_unpaid_subscription_if_needed(
                    payment, reason=f"Payment failed: {event_type}", now=now
                )
                await self.payment_repo.add_audit_log(
                    payment_id=payment.id,
                    from_status=prev_st,
                    to_status=PaymentStatus.FAILED.value,
                    trigger_source="webhook_failed",
                    provider_status=event_type,
                    provider_event_id=event_key,
                    message=payment.failure_reason,
                )
                existing_evt.processing_status = "processed"
                existing_evt.processed_at = now
                await self.db.commit()
                await rec_svc._dispatch_status_events(payment, "payment.failed")
            else:
                existing_evt.processing_status = "processed"
                existing_evt.processed_at = now
                await self.db.commit()
        else:
            existing_evt.processing_status = "ignored_unknown_order"
            existing_evt.processed_at = now
            await self.db.commit()

        return {"status": "processed", "event": event_type, "event_id": event_key}


