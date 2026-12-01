"""
Safe, Idempotent Audit & Cleanup Script for Invalid ClubPlayerMembership Records.

Identifies ClubPlayerMembership rows that were created solely as side effects of:
  1. Legacy tournament doubles partner auto-enrollment (where a player entered
     partner_email for a non-member, creating an unrequested ClubPlayerMembership).
  2. Legacy lesson checkout / staff auto-enrollment (where registering/paying for a
     lesson automatically created an ACTIVE ClubPlayerMembership).
  3. Unconfirmed paid subscription checkouts whose payment remained PENDING/FAILED/CANCELLED.

Safety guarantees:
  - Dry-run by default (pass --apply to commit changes).
  - Never deletes User accounts, Payment history, Booking records, League/Event/Lesson
    registrations, or primary TournamentRegistration records.
  - Preserves all legitimate free joins, approved ClubMembershipRequests, active/paid
    MemberSubscriptions, and memberships with court bookings or other independent usage.
  - When cleaning up a tournament-partner-only ClubPlayerMembership, preserves partner
    details on the TeamMember row (guest_name + registration_snapshot with is_guest=True)
    before unlinking the synthetic partner registration and removing the invalid membership.

Usage:
    python -m scripts.cleanup_invalid_club_memberships           # Dry-run audit
    python -m scripts.cleanup_invalid_club_memberships --apply   # Apply cleanup
"""
from __future__ import annotations

import argparse
import asyncio
from dataclasses import dataclass, field
from datetime import datetime, timezone
import sys
from pathlib import Path
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

# Ensure backend/ is on sys.path when run directly
BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.core.database import AsyncSessionLocal
from app.models.booking import Booking
from app.models.club_membership import ClubMembership
from app.models.club_membership_request import ClubMembershipRequest, MembershipRequestStatus
from app.models.club_player_membership import ClubPlayerMembership, PlayerMembershipStatus
from app.models.competition import Team, TeamMember
from app.models.event import Event, EventRegistration, EventVisibility
from app.models.lesson import Lesson, LessonRegistration
from app.models.membership import MemberSubscription, SubscriptionStatus
from app.models.payment import Payment, PaymentPurpose, PaymentStatus
from app.models.tournament_registration import TournamentRegistration


def _ensure_utc(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


@dataclass
class AuditSummary:
    scanned: int = 0
    preserved_legitimate: int = 0
    invalid_partner_memberships: list[UUID] = field(default_factory=list)
    invalid_lesson_auto_memberships: list[UUID] = field(default_factory=list)
    unpaid_pending_checkouts: list[UUID] = field(default_factory=list)


async def audit_and_cleanup_club_memberships(
    db: AsyncSession, *, apply: bool = False
) -> AuditSummary:
    """
    Inspect all ClubPlayerMembership records and safely clean up only those verified
    to have originated solely from activity/checkout side effects without legitimate
    club membership provenance.
    """
    summary = AuditSummary()

    pm_stmt = (
        select(ClubPlayerMembership)
        .options(selectinload(ClubPlayerMembership.user))
        .order_by(ClubPlayerMembership.joined_at.asc())
    )
    memberships = list((await db.execute(pm_stmt)).scalars().all())
    summary.scanned = len(memberships)

    for pm in memberships:
        # 1. Check for any approved membership request -> legitimate
        approved_req = await db.scalar(
            select(ClubMembershipRequest.id).where(
                ClubMembershipRequest.club_id == pm.club_id,
                ClubMembershipRequest.user_id == pm.user_id,
                ClubMembershipRequest.status == MembershipRequestStatus.APPROVED,
            )
        )
        if approved_req:
            summary.preserved_legitimate += 1
            continue

        # 2. Check subscriptions on this membership
        subs = list(
            (
                await db.execute(
                    select(MemberSubscription)
                    .options(selectinload(MemberSubscription.payments))
                    .where(MemberSubscription.player_membership_id == pm.id)
                )
            )
            .scalars()
            .all()
        )
        has_verified_sub = False
        has_only_unpaid_sub = bool(subs)
        for sub in subs:
            pmts = list(sub.payments or [])
            has_paid = any(
                p.status in (PaymentStatus.SUCCEEDED, PaymentStatus.PARTIALLY_REFUNDED)
                for p in pmts
            )
            has_unpaid = any(
                p.status
                in (
                    PaymentStatus.PENDING,
                    PaymentStatus.PROCESSING,
                    PaymentStatus.FAILED,
                    PaymentStatus.CANCELLED,
                )
                for p in pmts
            )
            if sub.status == SubscriptionStatus.ACTIVE or has_paid or (
                sub.status == SubscriptionStatus.SCHEDULED and not has_unpaid
            ):
                has_verified_sub = True
                has_only_unpaid_sub = False
                break

        if has_verified_sub:
            summary.preserved_legitimate += 1
            continue

        # Case A: Unconfirmed paid checkout left ClubPlayerMembership ACTIVE/INACTIVE
        # with only unpaid subscription payments and no independent activity.
        if has_only_unpaid_sub:
            has_bookings = await db.scalar(
                select(Booking.id).where(
                    Booking.club_id == pm.club_id, Booking.player_id == pm.user_id
                )
            )
            has_t_regs = await db.scalar(
                select(TournamentRegistration.id).where(
                    TournamentRegistration.player_membership_id == pm.id
                )
            )
            if not has_bookings and not has_t_regs:
                summary.unpaid_pending_checkouts.append(pm.id)
                if apply and pm.status != PlayerMembershipStatus.INACTIVE:
                    pm.status = PlayerMembershipStatus.INACTIVE
                continue

        # 3. Check court bookings or members-only event registrations (requires legitimate membership)
        has_booking = await db.scalar(
            select(Booking.id).where(
                Booking.club_id == pm.club_id,
                Booking.player_id == pm.user_id,
            )
        )
        has_members_only_event_reg = await db.scalar(
            select(EventRegistration.id)
            .join(Event, Event.id == EventRegistration.event_id)
            .where(
                Event.club_id == pm.club_id,
                Event.visibility == EventVisibility.MEMBERS_ONLY,
                EventRegistration.user_id == pm.user_id,
            )
        )
        if has_booking or has_members_only_event_reg:
            summary.preserved_legitimate += 1
            continue

        # 4. Inspect tournament registrations linked to this ClubPlayerMembership
        t_regs = list(
            (
                await db.execute(
                    select(TournamentRegistration)
                    .options(selectinload(TournamentRegistration.tournament))
                    .where(TournamentRegistration.player_membership_id == pm.id)
                )
            )
            .scalars()
            .all()
        )

        # Case B: Lesson-checkout / staff auto-enroll side effect
        # (No tournament registrations or bookings; created right around a club lesson registration)
        if not t_regs and not subs:
            lesson_regs = list(
                (
                    await db.execute(
                        select(LessonRegistration)
                        .join(Lesson, Lesson.id == LessonRegistration.lesson_id)
                        .where(
                            Lesson.club_id == pm.club_id,
                            LessonRegistration.user_id == pm.user_id,
                        )
                    )
                )
                .scalars()
                .all()
            )
            is_staff = await db.scalar(
                select(ClubMembership.id).where(
                    ClubMembership.club_id == pm.club_id,
                    ClubMembership.user_id == pm.user_id,
                )
            )
            matched_lesson_auto_enroll = False
            for lr in lesson_regs:
                reg_dt = _ensure_utc(lr.registered_at)
                join_dt = _ensure_utc(pm.joined_at)
                if reg_dt and join_dt:
                    delta = abs((reg_dt - join_dt).total_seconds())
                    if delta <= 10:
                        matched_lesson_auto_enroll = True
                        break
            if matched_lesson_auto_enroll or (is_staff and lesson_regs):
                summary.invalid_lesson_auto_memberships.append(pm.id)
                if apply:
                    await db.delete(pm)
                continue

        # Case C: Tournament doubles partner auto-created ClubPlayerMembership
        # Must match ALL strict conditions so free-joined tournament players are NEVER removed:
        #   - The earliest TournamentRegistration on pm was created within 10s of pm.joined_at
        #     (catches both single-tournament and multi-tournament synthetic partner reuse)
        #   - No Payment exists in this club initiated by pm.user_id for any of those tournaments
        #   - Every TeamMember row on pm belongs to a doubles Team with a distinct co-member
        #     (or, if waitlisted/cancelled with no TeamMember, user was auto-created at join time)
        #   - User has no membership_number explicitly assigned
        if t_regs and not subs and not pm.membership_number:
            join_dt = _ensure_utc(pm.joined_at)
            earliest_tr_dt = min(
                (_ensure_utc(tr.registered_at) for tr in t_regs if tr.registered_at is not None),
                default=None,
            )
            user_obj = pm.user
            user_created_dt = _ensure_utc(getattr(user_obj, "created_at", None)) if user_obj else None
            user_created_at_join = (
                user_obj is not None
                and not getattr(user_obj, "is_verified", True)
                and user_created_dt is not None
                and join_dt is not None
                and abs((user_created_dt - join_dt).total_seconds()) <= 10
            )
            all_partner_origin = (
                join_dt is not None
                and earliest_tr_dt is not None
                and abs((earliest_tr_dt - join_dt).total_seconds()) <= 10
            )
            partner_team_members: list[TeamMember] = []
            if all_partner_origin:
                for tr in t_regs:
                    own_payment = await db.scalar(
                        select(Payment.id).where(
                            Payment.club_id == pm.club_id,
                            Payment.tournament_id == tr.tournament_id,
                            Payment.player_id == pm.user_id,
                            Payment.purpose == PaymentPurpose.TOURNAMENT,
                        )
                    )
                    if own_payment:
                        all_partner_origin = False
                        break
                    tm_rows = list(
                        (
                            await db.execute(
                                select(TeamMember)
                                .join(Team, Team.id == TeamMember.team_id)
                                .where(
                                    Team.tournament_id == tr.tournament_id,
                                    TeamMember.player_membership_id == pm.id,
                                )
                            )
                        )
                        .scalars()
                        .all()
                    )
                    if not tm_rows:
                        if not user_created_at_join:
                            all_partner_origin = False
                            break
                        continue
                    for tm in tm_rows:
                        # Confirm there is a distinct co-member on the team whose registration preceded/created it
                        co_members = list(
                            (
                                await db.execute(
                                    select(TeamMember).where(
                                        TeamMember.team_id == tm.team_id,
                                        TeamMember.id != tm.id,
                                    )
                                )
                            )
                            .scalars()
                            .all()
                        )
                        if not co_members:
                            all_partner_origin = False
                            break
                        partner_team_members.append(tm)
                    if not all_partner_origin:
                        break

            if all_partner_origin and (partner_team_members or user_created_at_join):
                summary.invalid_partner_memberships.append(pm.id)
                if apply:
                    guest_display = (
                        user_obj.full_name
                        if user_obj and user_obj.full_name
                        else (user_obj.email.split("@")[0] if user_obj and user_obj.email else "Partner")
                    )
                    for tm in partner_team_members:
                        snap = dict(tm.registration_snapshot or {})
                        snap["full_name"] = snap.get("full_name") or guest_display
                        snap["display_name"] = snap.get("display_name") or guest_display
                        if user_obj and user_obj.email and "email" not in snap:
                            snap["email"] = user_obj.email
                        snap["is_guest"] = True
                        tm.player_membership_id = None
                        tm.guest_name = tm.guest_name or guest_display
                        tm.registration_snapshot = snap
                    for tr in t_regs:
                        await db.delete(tr)
                    await db.flush()
                    await db.delete(pm)
                continue

        # Case D: League doubles partner auto-created ClubPlayerMembership
        # (No tournament regs, no subscriptions, no bookings, no membership_number;
        # every league TeamMember row on pm was created within 10s of pm.joined_at,
        # has a co-member on the team, and pm.user_id made no Payment for that league.)
        if not t_regs and not subs and not pm.membership_number:
            league_tms = list(
                (
                    await db.execute(
                        select(TeamMember)
                        .options(selectinload(TeamMember.team))
                        .join(Team, Team.id == TeamMember.team_id)
                        .where(
                            Team.league_id.is_not(None),
                            TeamMember.player_membership_id == pm.id,
                        )
                    )
                )
                .scalars()
                .all()
            )
            if league_tms:
                all_league_partner_origin = True
                for tm in league_tms:
                    tm_dt = _ensure_utc(tm.created_at)
                    join_dt = _ensure_utc(pm.joined_at)
                    if not tm_dt or not join_dt or abs((tm_dt - join_dt).total_seconds()) > 10:
                        all_league_partner_origin = False
                        break
                    own_league_pay = await db.scalar(
                        select(Payment.id).where(
                            Payment.club_id == pm.club_id,
                            Payment.league_id == tm.team.league_id,
                            Payment.player_id == pm.user_id,
                            Payment.purpose == PaymentPurpose.LEAGUE,
                        )
                    )
                    if own_league_pay:
                        all_league_partner_origin = False
                        break
                    co_members = list(
                        (
                            await db.execute(
                                select(TeamMember).where(
                                    TeamMember.team_id == tm.team_id,
                                    TeamMember.id != tm.id,
                                )
                            )
                        )
                        .scalars()
                        .all()
                    )
                    if not co_members:
                        all_league_partner_origin = False
                        break
                if all_league_partner_origin:
                    summary.invalid_partner_memberships.append(pm.id)
                    if apply:
                        user_obj = pm.user
                        guest_display = (
                            user_obj.full_name
                            if user_obj and user_obj.full_name
                            else (user_obj.email.split("@")[0] if user_obj and user_obj.email else "Partner")
                        )
                        for tm in league_tms:
                            snap = dict(tm.registration_snapshot or {})
                            snap["full_name"] = snap.get("full_name") or guest_display
                            snap["display_name"] = snap.get("display_name") or guest_display
                            if user_obj and user_obj.email and "email" not in snap:
                                snap["email"] = user_obj.email
                            snap["is_guest"] = True
                            tm.player_membership_id = None
                            tm.guest_name = tm.guest_name or guest_display
                            tm.registration_snapshot = snap
                        await db.flush()
                        await db.delete(pm)
                    continue

        summary.preserved_legitimate += 1

    if apply:
        await db.commit()
    return summary


async def main() -> None:
    parser = argparse.ArgumentParser(
        description="Audit and safely clean up invalid ClubPlayerMembership records."
    )
    parser.add_argument(
        "--apply",
        action="store_true",
        help="Persist cleanup changes. Without this flag, runs in read-only dry-run mode.",
    )
    parser.add_argument(
        "--database-url",
        default=None,
        help="Optional async SQLAlchemy database URL override (defaults to settings.DATABASE_URL).",
    )
    args = parser.parse_args()

    if args.database_url:
        from sqlalchemy.ext.asyncio import create_async_engine, async_sessionmaker
        engine = create_async_engine(args.database_url)
        session_factory = async_sessionmaker(engine, expire_on_commit=False)
        try:
            async with session_factory() as db:
                summary = await audit_and_cleanup_club_memberships(db, apply=args.apply)
        finally:
            await engine.dispose()
    else:
        async with AsyncSessionLocal() as db:
            summary = await audit_and_cleanup_club_memberships(db, apply=args.apply)

    mode = "APPLIED" if args.apply else "DRY-RUN"
    print(f"[{mode}] ClubPlayerMembership Audit Summary")
    print(f"  Scanned:                       {summary.scanned}")
    print(f"  Preserved legitimate:          {summary.preserved_legitimate}")
    print(f"  Invalid partner memberships:   {len(summary.invalid_partner_memberships)}")
    print(f"  Invalid lesson auto-enrolls:   {len(summary.invalid_lesson_auto_memberships)}")
    print(f"  Unpaid pending checkouts:      {len(summary.unpaid_pending_checkouts)}")


if __name__ == "__main__":
    asyncio.run(main())
