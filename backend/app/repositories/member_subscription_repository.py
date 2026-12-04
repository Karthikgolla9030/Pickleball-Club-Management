"""
Aught2 Pickleball — MemberSubscription Repository (Phase 12)

Database access layer for subscription CRUD, lifecycle transitions,
conflict detection, and club/player-scoped lookups.
Tenant isolation: all queries are scoped to club_id.
"""
from __future__ import annotations

from datetime import date
from uuid import UUID

from sqlalchemy import and_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models.club_player_membership import ClubPlayerMembership
from app.models.membership import (
    MemberSubscription,
    MembershipPlan,
    SubscriptionStatus,
)
from app.models.user import User


class MemberSubscriptionRepository:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    def _base_query(self):
        return (
            select(MemberSubscription)
            .options(
                selectinload(MemberSubscription.plan),
                selectinload(MemberSubscription.player_membership)
                .selectinload(ClubPlayerMembership.user)
                .selectinload(User.player_profile),
                selectinload(MemberSubscription.club),
                selectinload(MemberSubscription.payments),
            )
        )

    async def get_by_id(
        self,
        subscription_id: UUID,
        club_id: UUID | None = None,
    ) -> MemberSubscription | None:
        stmt = self._base_query().where(MemberSubscription.id == subscription_id)
        if club_id is not None:
            stmt = stmt.where(MemberSubscription.club_id == club_id)
        result = await self.db.execute(stmt)
        return result.scalar_one_or_none()

    async def _activate_due_verified_scheduled(
        self,
        *,
        player_membership_id: UUID,
        club_id: UUID,
        today: date,
    ) -> MemberSubscription | None:
        """
        If a SCHEDULED subscription for this player & club has reached start_date <= today <= end_date
        and has verified payment (SUCCEEDED/PARTIALLY_REFUNDED or $0 free plan), activate it.
        Unpaid SCHEDULED records are strictly ignored.
        """
        from app.models.payment import PaymentStatus
        from decimal import Decimal

        sched_stmt = self._base_query().where(
            MemberSubscription.player_membership_id == player_membership_id,
            MemberSubscription.club_id == club_id,
            MemberSubscription.status == SubscriptionStatus.SCHEDULED,
            MemberSubscription.start_date <= today,
            MemberSubscription.end_date >= today,
        )
        sched = (await self.db.execute(sched_stmt)).scalar_one_or_none()
        if not sched:
            return None

        plan = getattr(sched, "plan", None)
        pmts = list(getattr(sched, "payments", None) or [])
        is_free = bool(plan is not None and Decimal(str(plan.price or "0.00")) <= Decimal("0.00"))
        has_verified = is_free or any(
            p.status in (PaymentStatus.SUCCEEDED, PaymentStatus.PARTIALLY_REFUNDED)
            for p in pmts
        )
        if not has_verified:
            return None

        sched.status = SubscriptionStatus.ACTIVE
        if getattr(sched, "player_membership", None):
            from app.models.club_player_membership import PlayerMembershipStatus
            sched.player_membership.status = PlayerMembershipStatus.ACTIVE
        await self.db.flush()
        return sched

    async def get_active_for_player_in_club(
        self,
        player_membership_id: UUID,
        club_id: UUID,
    ) -> MemberSubscription | None:
        """
        Return the active (or effectively active) subscription for a player in a club.
        Checks both status=active AND that today is within the date range, and activates
        any due payment-verified SCHEDULED subscription automatically.
        """
        today = date.today()
        stmt = (
            self._base_query()
            .where(
                MemberSubscription.player_membership_id == player_membership_id,
                MemberSubscription.club_id == club_id,
                MemberSubscription.status == SubscriptionStatus.ACTIVE,
                MemberSubscription.start_date <= today,
                MemberSubscription.end_date >= today,
            )
        )
        result = await self.db.execute(stmt)
        active = result.scalar_one_or_none()
        if active:
            return active
        return await self._activate_due_verified_scheduled(
            player_membership_id=player_membership_id,
            club_id=club_id,
            today=today,
        )

    async def get_active_or_scheduled_for_player_in_club(
        self,
        player_membership_id: UUID,
        club_id: UUID,
    ) -> MemberSubscription | None:
        """Return any active or scheduled subscription — used for conflict detection."""
        stmt = (
            self._base_query()
            .where(
                MemberSubscription.player_membership_id == player_membership_id,
                MemberSubscription.club_id == club_id,
                MemberSubscription.status.in_(
                    [SubscriptionStatus.ACTIVE, SubscriptionStatus.SCHEDULED]
                ),
            )
        )
        result = await self.db.execute(stmt)
        return result.scalar_one_or_none()

    async def list_by_club(
        self,
        club_id: UUID,
        player_membership_id: UUID | None = None,
        plan_id: UUID | None = None,
        status: SubscriptionStatus | None = None,
        start_date_from: date | None = None,
        start_date_to: date | None = None,
        limit: int = 100,
        offset: int = 0,
    ) -> list[MemberSubscription]:
        """
        List subscriptions for a club with optional filters.
        Supports filtering by player, plan, status, and date range.
        """
        stmt = (
            self._base_query()
            .where(MemberSubscription.club_id == club_id)
            .order_by(MemberSubscription.created_at.desc())
            .limit(limit)
            .offset(offset)
        )
        if player_membership_id is not None:
            stmt = stmt.where(
                MemberSubscription.player_membership_id == player_membership_id
            )
        if plan_id is not None:
            stmt = stmt.where(MemberSubscription.membership_plan_id == plan_id)
        if status is not None:
            stmt = stmt.where(MemberSubscription.status == status)
        if start_date_from is not None:
            stmt = stmt.where(MemberSubscription.start_date >= start_date_from)
        if start_date_to is not None:
            stmt = stmt.where(MemberSubscription.start_date <= start_date_to)

        result = await self.db.execute(stmt)
        return list(result.scalars().all())

    async def get_by_user_and_club(
        self,
        user_id: UUID,
        club_id: UUID,
    ) -> MemberSubscription | None:
        """Get the active subscription for a user in a club (via player_membership join)."""
        today = date.today()
        stmt = (
            self._base_query()
            .join(
                ClubPlayerMembership,
                MemberSubscription.player_membership_id == ClubPlayerMembership.id,
            )
            .where(
                ClubPlayerMembership.user_id == user_id,
                MemberSubscription.club_id == club_id,
                MemberSubscription.status == SubscriptionStatus.ACTIVE,
                MemberSubscription.start_date <= today,
                MemberSubscription.end_date >= today,
            )
        )
        result = await self.db.execute(stmt)
        active = result.scalar_one_or_none()
        if active:
            return active

        # Also check for due payment-verified SCHEDULED subscriptions belonging to this user
        pm_stmt = select(ClubPlayerMembership.id).where(
            ClubPlayerMembership.user_id == user_id,
            ClubPlayerMembership.club_id == club_id,
        )
        pm_id = (await self.db.execute(pm_stmt)).scalar_one_or_none()
        if pm_id:
            return await self._activate_due_verified_scheduled(
                player_membership_id=pm_id,
                club_id=club_id,
                today=today,
            )
        return None

    async def create(
        self,
        club_id: UUID,
        player_membership_id: UUID,
        membership_plan_id: UUID,
        start_date: date,
        end_date: date,
        status: SubscriptionStatus,
        auto_renew: bool = False,
        notes: str | None = None,
    ) -> MemberSubscription:
        sub = MemberSubscription(
            club_id=club_id,
            player_membership_id=player_membership_id,
            membership_plan_id=membership_plan_id,
            start_date=start_date,
            end_date=end_date,
            status=status,
            auto_renew=auto_renew,
            notes=notes,
        )
        self.db.add(sub)
        await self.db.flush()
        return await self.get_by_id(sub.id) or sub

    async def list_by_user(
        self,
        user_id: UUID,
        status: SubscriptionStatus | None = None,
    ) -> list[MemberSubscription]:
        """List all subscriptions across all clubs for a specific player."""
        stmt = (
            self._base_query()
            .join(
                ClubPlayerMembership,
                MemberSubscription.player_membership_id == ClubPlayerMembership.id,
            )
            .where(ClubPlayerMembership.user_id == user_id)
            .order_by(MemberSubscription.created_at.desc())
        )
        if status is not None:
            stmt = stmt.where(MemberSubscription.status == status)
        result = await self.db.execute(stmt)
        return list(result.scalars().all())

    async def update(
        self,
        sub: MemberSubscription,
        status: SubscriptionStatus | None = None,
        auto_renew: bool | None = None,
        notes: str | None = None,
    ) -> MemberSubscription:
        if status is not None:
            sub.status = status
        if auto_renew is not None:
            sub.auto_renew = auto_renew
        if notes is not None:
            sub.notes = notes
        await self.db.flush()
        return await self.get_by_id(sub.id) or sub
