"""
Aught2 Pickleball — Member Subscription Service (Phase 12)

Business logic for subscription lifecycle:
  - Create (staff enrollment workflow)
  - Cancel
  - Renew (creates a new record — preserves audit history)
  - View (player-facing, read-only)

INVARIANTS enforced here:
  1. player_membership must belong to the same club as the plan.
  2. Only one active/scheduled subscription per (player_membership, club).
  3. Inactive plans cannot receive new subscriptions.
  4. Only active club players can receive new subscriptions.
  5. start_date must not be in the past (admin backdating not supported).
  6. end_date is derived from plan duration — always calendar-correct.
  7. Cancellation is soft — never deletes historical records.
  8. Renewal creates a new subscription record (old one is left expired/cancelled).

Expiration architecture:
  Status is lazily synced: if status==ACTIVE and today > end_date,
  the service returns effective_status=EXPIRED without a background worker.
  The service also persists the new status when it detects expiry.
"""
from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
import json
from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models.club_player_membership import ClubPlayerMembership, PlayerMembershipStatus
from app.models.membership import MemberSubscription, PlanStatus, SubscriptionStatus
from app.models.payment import Payment, PaymentMethod, PaymentPurpose, PaymentStatus
from app.repositories.club_membership_repository import ClubMembershipRepository
from app.repositories.club_player_membership_repository import ClubPlayerMembershipRepository
from app.repositories.club_repository import ClubRepository
from app.repositories.member_subscription_repository import MemberSubscriptionRepository
from app.repositories.membership_plan_repository import MembershipPlanRepository
from app.repositories.payment_repository import PaymentRepository
from app.schemas.membership import (
    MemberSubscriptionCancelRequest,
    MemberSubscriptionCreate,
    MemberSubscriptionResponse,
    MemberSubscriptionUpdate,
    PlayerMembershipView,
    PlayerSubscribeRequest,
)
from app.core.events import EventType, dispatch_event
from app.services.membership_plan_service import MembershipPlanService
from app.services.notification_service import NotificationService


class MemberSubscriptionService:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db
        self.sub_repo = MemberSubscriptionRepository(db)
        self.plan_repo = MembershipPlanRepository(db)
        self.player_repo = ClubPlayerMembershipRepository(db)

    # ─── Authoritative Lifecycle Sync & Reconciliation ────────────────────────

    async def _sync_player_membership_on_sub_end(
        self,
        club_id: UUID,
        player_membership_id: UUID,
        fallback_status: PlayerMembershipStatus,
    ) -> None:
        """For clubs without free-join, transition ClubPlayerMembership when its last active paid sub ends."""
        other_active = (
            await self.db.execute(
                select(MemberSubscription.id).where(
                    MemberSubscription.player_membership_id == player_membership_id,
                    MemberSubscription.club_id == club_id,
                    MemberSubscription.status == SubscriptionStatus.ACTIVE,
                ).limit(1)
            )
        ).scalar_one_or_none()
        if other_active is not None:
            return
        club = await ClubRepository(self.db).get_by_id(club_id)
        if club and not club.allows_free_join:
            pm = await self.player_repo.get_by_id(player_membership_id)
            if pm and pm.status == PlayerMembershipStatus.ACTIVE:
                await self.player_repo.update(pm, status=fallback_status)

    async def _sync_lifecycle(self, sub: MemberSubscription) -> bool:
        """
        Authoritative read/sweep transition helper (zero silent fabrication):
          1. If ACTIVE and today > end_date -> EXPIRED (and sync paid-only club membership).
          2. If SCHEDULED AND payment is verified (SUCCEEDED/PARTIALLY_REFUNDED or $0 free plan):
               - if start_date <= today <= end_date -> EXPIRE prior active subs & activate -> ACTIVE
               - if today > end_date -> EXPIRED
          3. Unpaid SCHEDULED subscriptions are NEVER activated here.

        Returns True if the database status changed.
        """
        today = date.today()
        if sub.status == SubscriptionStatus.ACTIVE and today > sub.end_date:
            await self.sub_repo.update(sub, status=SubscriptionStatus.EXPIRED)
            await self._sync_player_membership_on_sub_end(
                club_id=sub.club_id,
                player_membership_id=sub.player_membership_id,
                fallback_status=PlayerMembershipStatus.EXPIRED,
            )
            return True

        if sub.status == SubscriptionStatus.SCHEDULED:
            plan = getattr(sub, "plan", None)
            pmts = list(getattr(sub, "payments", None) or [])
            is_free = bool(plan is not None and Decimal(str(plan.price or "0.00")) <= Decimal("0.00"))
            has_verified = is_free or any(
                p.status in (PaymentStatus.SUCCEEDED, PaymentStatus.PARTIALLY_REFUNDED)
                for p in pmts
            )
            if not has_verified:
                return False

            if today > sub.end_date:
                await self.sub_repo.update(sub, status=SubscriptionStatus.EXPIRED)
                return True

            if sub.start_date <= today <= sub.end_date:
                # Expire any prior ACTIVE subscription for the same club membership cleanly
                other_active_stmt = select(MemberSubscription).where(
                    MemberSubscription.player_membership_id == sub.player_membership_id,
                    MemberSubscription.club_id == sub.club_id,
                    MemberSubscription.status == SubscriptionStatus.ACTIVE,
                    MemberSubscription.id != sub.id,
                )
                other_actives = list((await self.db.execute(other_active_stmt)).scalars().all())
                for old_sub in other_actives:
                    old_sub.status = SubscriptionStatus.EXPIRED
                if other_actives:
                    await self.db.flush()

                await self.sub_repo.update(sub, status=SubscriptionStatus.ACTIVE)
                pm = getattr(sub, "player_membership", None) or await self.player_repo.get_by_id(
                    sub.player_membership_id
                )
                if pm and pm.status == PlayerMembershipStatus.SUSPENDED:
                    return True
                if pm and pm.status != PlayerMembershipStatus.ACTIVE:
                    await self.player_repo.update(
                        pm,
                        status=PlayerMembershipStatus.ACTIVE,
                        joined_at=pm.joined_at or datetime.now(timezone.utc),
                        clear_expires_at=True,
                    )
                return True

        return False

    async def _sync_expiry(self, sub: MemberSubscription) -> bool:
        """Backward-compatible alias for _sync_lifecycle."""
        return await self._sync_lifecycle(sub)

    async def reconcile_due_and_expired_subscriptions(
        self,
        *,
        club_id: UUID | None = None,
        user_id: UUID | None = None,
        commit: bool = True,
    ) -> dict[str, int]:
        """
        Safely promote verified due SCHEDULED subscriptions (start_date <= today <= end_date)
        to ACTIVE, and expire overdue subscriptions (today > end_date).

        Strictly preserves:
          - Unpaid pending subscriptions (Payment.status != SUCCEEDED)
          - Genuine future-dated subscriptions (start_date > today)
        """
        today = date.today()
        stmt = (
            select(MemberSubscription)
            .options(
                selectinload(MemberSubscription.plan),
                selectinload(MemberSubscription.payments),
                selectinload(MemberSubscription.player_membership),
            )
            .where(
                MemberSubscription.status.in_(
                    [SubscriptionStatus.ACTIVE, SubscriptionStatus.SCHEDULED]
                ),
            )
        )
        if club_id is not None:
            stmt = stmt.where(MemberSubscription.club_id == club_id)
        if user_id is not None:
            stmt = stmt.join(
                ClubPlayerMembership,
                MemberSubscription.player_membership_id == ClubPlayerMembership.id,
            ).where(ClubPlayerMembership.user_id == user_id)

        candidates = list((await self.db.execute(stmt)).scalars().all())
        activated = 0
        expired = 0
        transitions: list[tuple[UUID, UUID | None, UUID, str, str]] = []

        for s in candidates:
            was_status = s.status
            changed = await self._sync_lifecycle(s)
            if changed:
                if s.status == SubscriptionStatus.ACTIVE:
                    activated += 1
                elif s.status == SubscriptionStatus.EXPIRED:
                    expired += 1
                pm = getattr(s, "player_membership", None)
                uid = pm.user_id if pm else None
                plan_name = s.plan.name if getattr(s, "plan", None) else "Membership Plan"
                if s.status != was_status:
                    transitions.append((s.club_id, uid, s.id, s.status.value, plan_name))

        if (activated > 0 or expired > 0) and commit:
            await self.db.commit()
            for cid, uid, sid, new_st, p_name in transitions:
                try:
                    await dispatch_event(
                        event_type=EventType.PLAYER_MEMBERSHIP_UPDATED,
                        data={
                            "subscription_id": str(sid),
                            "club_id": str(cid),
                            "user_id": str(uid) if uid else None,
                            "status": new_st,
                            "plan_name": p_name,
                        },
                        club_id=cid,
                        user_id=uid,
                    )
                except Exception:
                    pass

        return {"activated": activated, "expired": expired}

    # ─── Create Subscription (Staff Enrollment) ───────────────────────────────

    async def create_subscription(
        self,
        club_id: UUID,
        payload: MemberSubscriptionCreate,
        staff_user_id: UUID,
    ) -> MemberSubscriptionResponse:
        """
        Manual staff subscription creation is disabled.
        Subscriptions must be created by players through the player membership purchase flow.
        """
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Manual staff subscription creation is disabled. Subscriptions must be created by players through the player membership purchase flow.",
        )

    # ─── Read Subscription ────────────────────────────────────────────────────

    async def get_subscription(
        self,
        club_id: UUID,
        subscription_id: UUID,
    ) -> MemberSubscriptionResponse:
        """Get subscription scoped to club. Lazily syncs expiry."""
        sub = await self.sub_repo.get_by_id(
            subscription_id=subscription_id, club_id=club_id
        )
        if not sub:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Subscription not found in this club",
            )
        changed = await self._sync_lifecycle(sub)
        if changed:
            await self.db.commit()
            sub = await self.sub_repo.get_by_id(subscription_id=subscription_id, club_id=club_id) or sub
        return MemberSubscriptionResponse.from_orm(sub)

    async def list_subscriptions(
        self,
        club_id: UUID,
        player_membership_id: UUID | None = None,
        plan_id: UUID | None = None,
        status_filter: SubscriptionStatus | None = None,
        start_date_from: date | None = None,
        start_date_to: date | None = None,
        limit: int = 100,
        offset: int = 0,
    ) -> list[MemberSubscriptionResponse]:
        """List subscriptions for a club with optional filters."""
        await self.reconcile_due_and_expired_subscriptions(club_id=club_id, commit=True)
        subs = await self.sub_repo.list_by_club(
            club_id=club_id,
            player_membership_id=player_membership_id,
            plan_id=plan_id,
            status=status_filter,
            start_date_from=start_date_from,
            start_date_to=start_date_to,
            limit=limit,
            offset=offset,
        )
        return [MemberSubscriptionResponse.from_orm(s) for s in subs]

    async def update_subscription(
        self,
        club_id: UUID,
        subscription_id: UUID,
        payload: MemberSubscriptionUpdate,
    ) -> MemberSubscriptionResponse:
        """Update mutable fields (auto_renew, notes) of a subscription."""
        sub = await self.sub_repo.get_by_id(
            subscription_id=subscription_id, club_id=club_id
        )
        if not sub:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Subscription not found in this club",
            )
        kwargs: dict = {}
        if payload.auto_renew is not None:
            kwargs["auto_renew"] = payload.auto_renew
        if payload.notes is not None:
            kwargs["notes"] = payload.notes
        updated = await self.sub_repo.update(sub, **kwargs)
        await self.db.commit()
        return MemberSubscriptionResponse.from_orm(updated)

    # ─── Cancellation ─────────────────────────────────────────────────────────

    async def cancel_subscription(
        self,
        club_id: UUID,
        subscription_id: UUID,
        staff_user_id: UUID,
        payload: MemberSubscriptionCancelRequest,
    ) -> MemberSubscriptionResponse:
        """
        Staff cancels an active or scheduled subscription.
        Status is set to CANCELLED — record is never deleted.
        """
        sub = await self.sub_repo.get_by_id(
            subscription_id=subscription_id, club_id=club_id
        )
        if not sub:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Subscription not found in this club",
            )
        if sub.status not in (SubscriptionStatus.ACTIVE, SubscriptionStatus.SCHEDULED):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Cannot cancel a subscription with status '{sub.status.value}'",
            )

        now = datetime.now(timezone.utc)
        was_scheduled = sub.status == SubscriptionStatus.SCHEDULED
        sub.status = SubscriptionStatus.CANCELLED
        sub.cancelled_at = now
        sub.cancelled_by_user_id = staff_user_id
        sub.cancellation_reason = payload.cancellation_reason

        # If cancelling an unpaid pending-payment subscription, cancel linked pending payments too
        if was_scheduled and getattr(sub, "payments", None):
            for pmt in sub.payments:
                if pmt.status in (PaymentStatus.PENDING, PaymentStatus.PROCESSING):
                    pmt.status = PaymentStatus.CANCELLED
                    pmt.cancelled_at = now
                    pmt.status_changed_by_user_id = staff_user_id
                    pmt.updated_at = now

        await self.db.flush()
        if not was_scheduled:
            await self._sync_player_membership_on_sub_end(
                club_id=club_id,
                player_membership_id=sub.player_membership_id,
                fallback_status=PlayerMembershipStatus.INACTIVE,
            )
        await self.db.commit()
        full_sub = await self.sub_repo.get_by_id(sub.id, club_id=club_id)
        resp = MemberSubscriptionResponse.from_orm(full_sub)

        try:
            pm = await self.player_repo.get_by_id(sub.player_membership_id)
            if pm:
                plan_name = sub.plan.name if sub.plan else "Membership Plan"
                await dispatch_event(
                    event_type=EventType.PLAYER_MEMBERSHIP_UPDATED,
                    data={
                        "subscription_id": str(sub.id),
                        "club_id": str(club_id),
                        "user_id": str(pm.user_id),
                        "status": sub.status.value,
                        "plan_name": plan_name,
                    },
                    club_id=club_id,
                    user_id=pm.user_id,
                )
                await NotificationService(self.db).create_notification(
                    user_id=pm.user_id,
                    club_id=club_id,
                    category="membership",
                    title="Membership Plan Cancelled",
                    message=f"Your subscription for '{plan_name}' has been cancelled by club staff.",
                    data={"subscription_id": str(sub.id)},
                )
                await self.db.commit()
        except Exception:
            pass

        return resp

    # ─── Renewal ─────────────────────────────────────────────────────────────

    async def renew_subscription(
        self,
        club_id: UUID,
        subscription_id: UUID,
        staff_user_id: UUID,
    ) -> MemberSubscriptionResponse:
        """
        Administratively renew a subscription.

        Architecture (preserves audit history):
          1. The existing subscription is marked EXPIRED (or left as-is if already expired).
          2. A NEW subscription is created starting the day after the old end_date.

        This approach keeps full history without invisible mutation of historical records.
        """
        sub = await self.sub_repo.get_by_id(
            subscription_id=subscription_id, club_id=club_id
        )
        if not sub:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Subscription not found in this club",
            )
        if sub.status not in (SubscriptionStatus.ACTIVE, SubscriptionStatus.EXPIRED):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Cannot renew a subscription with status '{sub.status.value}'",
            )

        # Verify plan is still active (can renew into an active plan)
        plan = await self.plan_repo.get_by_id(
            plan_id=sub.membership_plan_id, club_id=club_id
        )
        if not plan or plan.status != PlanStatus.ACTIVE:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="The plan associated with this subscription is no longer active",
            )

        # Verify no conflicting active/scheduled subscription already
        existing_new = await self.sub_repo.get_active_or_scheduled_for_player_in_club(
            player_membership_id=sub.player_membership_id,
            club_id=club_id,
        )
        if existing_new and existing_new.id != sub.id:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Player already has an active or scheduled subscription",
            )

        # Mark old subscription as expired if still active
        if sub.status == SubscriptionStatus.ACTIVE:
            await self.sub_repo.update(sub, status=SubscriptionStatus.EXPIRED)

        # Calculate new subscription dates (next day after old end_date)
        from datetime import timedelta
        new_start = sub.end_date + timedelta(days=1)
        new_end = MembershipPlanService.calculate_end_date(
            start=new_start,
            unit=plan.duration_unit,
        )

        today = date.today()
        new_status = (
            SubscriptionStatus.ACTIVE
            if new_start <= today
            else SubscriptionStatus.SCHEDULED
        )

        new_sub = await self.sub_repo.create(
            club_id=club_id,
            player_membership_id=sub.player_membership_id,
            membership_plan_id=sub.membership_plan_id,
            start_date=new_start,
            end_date=new_end,
            status=new_status,
            auto_renew=sub.auto_renew,
            notes=None,
        )
        await self.db.commit()
        resp = MemberSubscriptionResponse.from_orm(new_sub)

        try:
            pm = await self.player_repo.get_by_id(sub.player_membership_id)
            if pm:
                await dispatch_event(
                    event_type=EventType.PLAYER_MEMBERSHIP_UPDATED,
                    data={
                        "subscription_id": str(new_sub.id),
                        "club_id": str(club_id),
                        "user_id": str(pm.user_id),
                        "status": new_sub.status.value,
                        "plan_name": plan.name,
                    },
                    club_id=club_id,
                    user_id=pm.user_id,
                )
                await NotificationService(self.db).create_notification(
                    user_id=pm.user_id,
                    club_id=club_id,
                    category="membership",
                    title="Membership Plan Renewed",
                    message=f"Your subscription for '{plan.name}' has been renewed.",
                    data={"subscription_id": str(new_sub.id)},
                )
                await self.db.commit()
        except Exception:
            pass

        return resp

    async def list_player_memberships(
        self,
        user_id: UUID,
        status_filter: SubscriptionStatus | None = None,
    ) -> list[PlayerMembershipView]:
        """
        List all subscriptions for the authenticated player across all clubs.
        Reconciles any due verified SCHEDULED subscriptions & expired ACTIVE ones.
        """
        await self.reconcile_due_and_expired_subscriptions(user_id=user_id, commit=True)
        subs = await self.sub_repo.list_by_user(user_id=user_id, status=status_filter)
        return [PlayerMembershipView.from_subscription(s) for s in subs]

    async def player_subscribe(
        self,
        club_id: UUID,
        plan_id: UUID,
        user_id: UUID,
        payload: PlayerSubscribeRequest,
    ) -> MemberSubscriptionResponse:
        """
        Self-enrollment workflow for an active club player.

        Validates:
          - Club exists and is active
          - Plan belongs to club and is active
          - Player has active ClubPlayerMembership in this club
          - Player has no conflicting active or scheduled subscription in this club
          - start_date is not in the past

        Status & Payment Policy:
          - If plan.price == 0: subscription is immediately ACTIVE (or SCHEDULED if start_date in future).
          - If plan.price > 0: subscription is created as SCHEDULED (pending payment),
            and a Payment record in PENDING status is created for historical audit.
            Activation to ACTIVE occurs when payment is confirmed succeeded by club staff.
        """
        # 1. Verify club
        club = await ClubRepository(self.db).get_by_id(club_id)
        if not club or not club.is_active:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Club not found or inactive",
            )

        # 2. Verify plan
        plan = await self.plan_repo.get_by_id(plan_id=plan_id, club_id=club_id)
        if not plan:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Membership plan not found in this club",
            )
        if plan.status != PlanStatus.ACTIVE:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Cannot subscribe to an inactive membership plan",
            )

        from app.services.club_policy_service import ClubPolicyService
        verified_policy_items = await ClubPolicyService(self.db).verify_mandatory_policies_accepted(
            club_id=club_id,
            user_id=user_id,
            activity="membership",
            accepted_policy_version_ids=payload.accepted_policy_version_ids,
        )

        # 3. Status determination & Player membership
        is_free = (plan.price == Decimal("0.00") or plan.price == 0)
        today = date.today()
        start_date = payload.start_date or today
        if start_date < today:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="start_date cannot be in the past",
            )
        now = datetime.now(timezone.utc)
        pm = await self.player_repo.get_by_user_and_club(user_id=user_id, club_id=club_id)
        if not pm:
            # Paid plans require confirmed payment before activating club player membership.
            initial_pm_status = (
                PlayerMembershipStatus.ACTIVE
                if (is_free and start_date == today)
                else PlayerMembershipStatus.INACTIVE
            )
            pm = await self.player_repo.create(
                user_id=user_id,
                club_id=club_id,
                status=initial_pm_status,
                joined_at=now,
            )
        elif pm.status == PlayerMembershipStatus.SUSPENDED:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Your membership at this club is suspended. Please contact club staff.",
            )
        elif pm.status in (PlayerMembershipStatus.INACTIVE, PlayerMembershipStatus.EXPIRED) and is_free and start_date == today:
            pm = await self.player_repo.update(
                pm,
                status=PlayerMembershipStatus.ACTIVE,
                joined_at=pm.joined_at or now,
                clear_expires_at=True,
            )

        # 4. Verify no conflicting active/scheduled subscription
        existing = await self.sub_repo.get_active_or_scheduled_for_player_in_club(
            player_membership_id=pm.id,
            club_id=club_id,
        )
        if existing:
            existing_pmts = list(getattr(existing, "payments", None) or [])
            has_succeeded_pmt = any(
                p.status in (PaymentStatus.SUCCEEDED, PaymentStatus.PARTIALLY_REFUNDED)
                for p in existing_pmts
            )
            all_failed_or_cancelled = bool(existing_pmts) and all(
                p.status in (PaymentStatus.FAILED, PaymentStatus.CANCELLED)
                for p in existing_pmts
            )
            is_free_tier_upgrade = (
                existing.status == SubscriptionStatus.ACTIVE
                and existing.plan is not None
                and Decimal(str(existing.plan.price or "0.00")) <= Decimal("0.00")
                and not is_free
                and existing.membership_plan_id != plan.id
            )
            if existing.status == SubscriptionStatus.SCHEDULED and not has_succeeded_pmt and all_failed_or_cancelled:
                await self.sub_repo.update(existing, status=SubscriptionStatus.CANCELLED)
            elif is_free_tier_upgrade:
                # Keep the active free plan intact until the paid upgrade payment succeeds;
                # ensure we don't already have another scheduled paid upgrade pending.
                sched_stmt = select(MemberSubscription).where(
                    MemberSubscription.player_membership_id == pm.id,
                    MemberSubscription.club_id == club_id,
                    MemberSubscription.status == SubscriptionStatus.SCHEDULED,
                ).options(selectinload(MemberSubscription.payments))
                for sched in (await self.db.execute(sched_stmt)).scalars().all():
                    sched_pmts = list(getattr(sched, "payments", None) or [])
                    if sched_pmts and all(
                        p.status in (PaymentStatus.FAILED, PaymentStatus.CANCELLED)
                        for p in sched_pmts
                    ):
                        await self.sub_repo.update(sched, status=SubscriptionStatus.CANCELLED)
                    else:
                        raise HTTPException(
                            status_code=status.HTTP_409_CONFLICT,
                            detail="You already have a scheduled subscription in this club.",
                        )
            else:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=f"You already have an {existing.status.value} subscription in this club.",
                )

        # 5. Dates
        end_date = MembershipPlanService.calculate_end_date(
            start=start_date,
            unit=plan.duration_unit,
        )

        # 6. Status determination
        initial_status = (
            SubscriptionStatus.ACTIVE
            if (is_free and start_date == today)
            else SubscriptionStatus.SCHEDULED
        )

        # 7. Create subscription
        sub = await self.sub_repo.create(
            club_id=club_id,
            player_membership_id=pm.id,
            membership_plan_id=plan.id,
            start_date=start_date,
            end_date=end_date,
            status=initial_status,
            auto_renew=payload.auto_renew,
            notes=payload.notes,
        )

        # 8. Create payment record for plan subscription (pending for paid plan, $0.00 free for free plan)
        pay_repo = PaymentRepository(self.db)
        reference = await pay_repo.generate_reference()
        now_dt = datetime.now(timezone.utc)
        if not is_free:
            try:
                p_method = PaymentMethod(payload.payment_method.lower())
            except ValueError:
                p_method = PaymentMethod.CASH

            human_note = payload.notes or f"Enrollment in {plan.name}"
            payment_notes = self._build_subscription_payment_notes(
                human_note=human_note,
                accepted_items=verified_policy_items,
                transaction_type="membership",
            )
            payment = Payment(
                reference=reference,
                club_id=club_id,
                player_id=user_id,
                subscription_id=sub.id,
                amount=plan.price,
                currency=plan.currency,
                status=PaymentStatus.PENDING,
                purpose=PaymentPurpose.MEMBERSHIP,
                payment_method=p_method,
                notes=payment_notes,
                created_by_user_id=user_id,
            )
        else:
            payment = Payment(
                reference=reference,
                club_id=club_id,
                player_id=user_id,
                subscription_id=sub.id,
                amount=Decimal("0.00"),
                currency=plan.currency,
                status=PaymentStatus.SUCCEEDED,
                purpose=PaymentPurpose.MEMBERSHIP,
                payment_method=PaymentMethod.OTHER,
                paid_at=now_dt,
                notes=payload.notes or f"Free membership enrollment: {plan.name}",
                created_by_user_id=user_id,
            )
        await pay_repo.create(payment)
        sub.payments = [payment]

        if is_free and payload.accepted_policy_version_ids:
            from app.services.club_policy_service import ClubPolicyService
            await ClubPolicyService(self.db).enforce_and_record_transaction_acceptances(
                club_id=club_id,
                user_id=user_id,
                activity="membership",
                accepted_policy_version_ids=payload.accepted_policy_version_ids,
                transaction_type="membership",
                transaction_id=sub.id,
                transaction_reference=payment.reference,
                commit=False,
            )

        await self.db.commit()

        # Build response with eager relationships
        resp = MemberSubscriptionResponse.from_orm(sub)
        resp.payment_id = payment.id
        resp.payment_status = "free" if is_free else "pending"

        try:
            await dispatch_event(
                event_type=EventType.PLAYER_MEMBERSHIP_UPDATED,
                data={
                    "subscription_id": str(sub.id),
                    "club_id": str(club_id),
                    "user_id": str(user_id),
                    "status": sub.status.value,
                    "plan_name": plan.name,
                },
                club_id=club_id,
                user_id=user_id,
            )
            notif_svc = NotificationService(self.db)
            await notif_svc.create_notification(
                user_id=user_id,
                club_id=club_id,
                category="membership",
                title="Membership Plan Enrolled",
                message=f"You have enrolled in '{plan.name}'.",
                data={"subscription_id": str(sub.id)},
            )
            await notif_svc.notify_club_staff(
                club_id=club_id,
                category="membership",
                title="New Plan Enrollment",
                message=f"Player enrolled in '{plan.name}'.",
                data={"subscription_id": str(sub.id), "player_id": str(user_id)},
            )
            await self.db.commit()
        except Exception:
            pass

        return resp

    @staticmethod
    def _build_subscription_payment_notes(
        *,
        human_note: str,
        accepted_items: list,
        transaction_type: str,
    ) -> str:
        """
        Embed validated policy version IDs into payment.notes metadata for pending paid
        subscriptions so acceptance records are created only upon payment completion.
        """
        if not accepted_items:
            return human_note
        meta = {
            "notes": human_note,
            "accepted_policy_version_ids": [str(item.version_id) for item in accepted_items],
            "policy_transaction_type": transaction_type,
        }
        return f"{human_note}\n[META]{json.dumps(meta)}"

    async def player_renew_subscription(
        self,
        subscription_id: UUID,
        user_id: UUID,
        accepted_policy_version_ids: list[UUID] | None = None,
    ) -> MemberSubscriptionResponse:
        """
        Player self-renewal workflow.
        Creates a new subscription starting the day after previous end_date.
        Preserves previous subscription record for audit trail.
        """
        sub = await self.sub_repo.get_by_id(subscription_id)
        if not sub:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Subscription not found",
            )
        if not sub.player_membership or sub.player_membership.user_id != user_id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You can only renew your own subscription",
            )

        if sub.player_membership.status == PlayerMembershipStatus.SUSPENDED:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Your membership at this club is suspended. Please contact club staff.",
            )

        club = await ClubRepository(self.db).get_by_id(sub.club_id)
        if not club or not club.is_active:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Club not found or inactive",
            )

        if sub.status not in (SubscriptionStatus.ACTIVE, SubscriptionStatus.EXPIRED):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Cannot renew subscription with status '{sub.status.value}'",
            )

        plan = await self.plan_repo.get_by_id(sub.membership_plan_id, club_id=sub.club_id)
        if not plan or plan.status != PlanStatus.ACTIVE:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="The plan associated with this subscription is no longer active",
            )

        existing_new = await self.sub_repo.get_active_or_scheduled_for_player_in_club(
            player_membership_id=sub.player_membership_id,
            club_id=sub.club_id,
        )
        if existing_new and existing_new.id != sub.id:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Player already has an active or scheduled subscription in this club",
            )

        from app.services.club_policy_service import ClubPolicyService
        verified_policy_items = await ClubPolicyService(self.db).verify_mandatory_policies_accepted(
            club_id=sub.club_id,
            user_id=user_id,
            activity="membership",
            accepted_policy_version_ids=accepted_policy_version_ids,
        )

        today = date.today()
        new_start = max(sub.end_date + timedelta(days=1), today)
        new_end = MembershipPlanService.calculate_end_date(
            start=new_start,
            unit=plan.duration_unit,
        )

        is_free = (plan.price == Decimal("0.00") or plan.price == 0)
        new_status = (
            SubscriptionStatus.ACTIVE
            if (is_free and new_start <= today)
            else SubscriptionStatus.SCHEDULED
        )

        # Only activate membership or expire prior active subscription immediately for verified $0 renewals starting today.
        if is_free and new_start <= today:
            if sub.player_membership.status != PlayerMembershipStatus.ACTIVE:
                await self.player_repo.update(
                    sub.player_membership,
                    status=PlayerMembershipStatus.ACTIVE,
                    joined_at=sub.player_membership.joined_at or datetime.now(timezone.utc),
                    clear_expires_at=True,
                )
            if sub.status == SubscriptionStatus.ACTIVE:
                await self.sub_repo.update(sub, status=SubscriptionStatus.EXPIRED)

        new_sub = await self.sub_repo.create(
            club_id=sub.club_id,
            player_membership_id=sub.player_membership_id,
            membership_plan_id=sub.membership_plan_id,
            start_date=new_start,
            end_date=new_end,
            status=new_status,
            auto_renew=sub.auto_renew,
            notes=None,
        )

        pay_repo = PaymentRepository(self.db)
        reference = await pay_repo.generate_reference()
        now_dt = datetime.now(timezone.utc)
        if not is_free:
            renewal_notes = self._build_subscription_payment_notes(
                human_note=f"Renewal of {plan.name}",
                accepted_items=verified_policy_items,
                transaction_type="membership_renewal",
            )
            payment = Payment(
                reference=reference,
                club_id=sub.club_id,
                player_id=user_id,
                subscription_id=new_sub.id,
                amount=plan.price,
                currency=plan.currency,
                status=PaymentStatus.PENDING,
                purpose=PaymentPurpose.MEMBERSHIP,
                payment_method=PaymentMethod.CASH,
                notes=renewal_notes,
                created_by_user_id=user_id,
            )
        else:
            payment = Payment(
                reference=reference,
                club_id=sub.club_id,
                player_id=user_id,
                subscription_id=new_sub.id,
                amount=Decimal("0.00"),
                currency=plan.currency,
                status=PaymentStatus.SUCCEEDED,
                purpose=PaymentPurpose.MEMBERSHIP,
                payment_method=PaymentMethod.OTHER,
                paid_at=now_dt,
                notes=f"Free renewal of {plan.name}",
                created_by_user_id=user_id,
            )
        await pay_repo.create(payment)
        new_sub.payments = [payment]

        if is_free and accepted_policy_version_ids:
            from app.services.club_policy_service import ClubPolicyService
            await ClubPolicyService(self.db).enforce_and_record_transaction_acceptances(
                club_id=sub.club_id,
                user_id=user_id,
                activity="membership",
                accepted_policy_version_ids=accepted_policy_version_ids,
                transaction_type="membership_renewal",
                transaction_id=new_sub.id,
                transaction_reference=payment.reference,
                commit=False,
            )

        await self.db.commit()

        resp = MemberSubscriptionResponse.from_orm(new_sub)
        resp.payment_id = payment.id
        resp.payment_status = "free" if is_free else "pending"

        try:
            await dispatch_event(
                event_type=EventType.PLAYER_MEMBERSHIP_UPDATED,
                data={
                    "subscription_id": str(new_sub.id),
                    "club_id": str(sub.club_id),
                    "user_id": str(user_id),
                    "status": new_sub.status.value,
                    "plan_name": plan.name,
                },
                club_id=sub.club_id,
                user_id=user_id,
            )
            notif_svc = NotificationService(self.db)
            await notif_svc.create_notification(
                user_id=user_id,
                club_id=sub.club_id,
                category="membership",
                title="Membership Plan Renewed",
                message=f"Your subscription for '{plan.name}' has been renewed.",
                data={"subscription_id": str(new_sub.id)},
            )
            await self.db.commit()
        except Exception:
            pass

        return resp

    # ─── Player View ──────────────────────────────────────────────────────────

    async def get_player_membership_view(
        self,
        user_id: UUID,
        club_id: UUID,
    ) -> PlayerMembershipView:
        """
        Player-facing: return the active subscription for a player in a specific club.
        Players can VIEW only — they cannot modify subscriptions.
        """
        await self.reconcile_due_and_expired_subscriptions(
            club_id=club_id, user_id=user_id, commit=True
        )
        sub = await self.sub_repo.get_by_user_and_club(
            user_id=user_id, club_id=club_id
        )
        if not sub:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="No active membership found for this club",
            )
        return PlayerMembershipView.from_subscription(sub)

    # ─── Booking Integration Helper ───────────────────────────────────────────

    async def get_player_booking_limits(
        self,
        user_id: UUID,
        club_id: UUID,
    ) -> tuple[int, int] | None:
        """
        Return (booking_limit, advance_booking_days) from the player's active plan,
        or None if no active subscription exists.

        Called by BookingService — booking limit logic stays centralized there.
        """
        sub = await self.sub_repo.get_by_user_and_club(
            user_id=user_id, club_id=club_id
        )
        if not sub or not sub.is_effectively_active:
            return None
        plan = sub.plan
        if plan.booking_limit is None and plan.advance_booking_days is None:
            return None
        return (plan.booking_limit, plan.advance_booking_days)
