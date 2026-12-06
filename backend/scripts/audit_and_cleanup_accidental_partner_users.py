"""
Safe, Idempotent Audit & Cleanup Script for Accidental Partner-Created User Accounts.

Identifies User records that were accidentally created by legacy doubles partner
auto-provisioning (without genuine registration, authentication provenance, or
self-initiated platform activity), preserves all tournament/league participant
records as guest entries, and removes (or deactivates if referenced) ONLY those
confirmed accidental accounts.

Safety guarantees:
  - Dry-run by default (pass --apply to persist changes).
  - Never deletes or deactivates genuine registered accounts (verified accounts,
    staff/club owners, club applicants, users with legal acceptances, payments,
    bookings, events, lessons, support tickets, self-completed profiles, or
    independent club memberships).
  - Preserves all Teams, TeamMembers (migrated to guest representation with
    player_membership_id=NULL, user_id=NULL, guest_name, registration_snapshot),
    Matches, Results, Standings, and primary TournamentRegistrations.

Usage:
    python -m scripts.audit_and_cleanup_accidental_partner_users           # Dry-run
    python -m scripts.audit_and_cleanup_accidental_partner_users --apply   # Apply
"""
from __future__ import annotations

import argparse
import asyncio
from dataclasses import dataclass, field
from datetime import datetime, timezone
import sys
from pathlib import Path
from typing import Any
from uuid import UUID

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.core.config import get_settings
from app.core.database import AsyncSessionLocal
from app.models.booking import Booking
from app.models.club_application import ClubApplication
from app.models.club_asset import ClubMediaAsset
from app.models.club_membership import ClubMembership
from app.models.club_membership_request import ClubMembershipRequest
from app.models.club_player_membership import ClubPlayerMembership
from app.models.club_policy import ClubPolicy, ClubPolicyAcceptance, ClubPolicyVersion
from app.models.competition import TeamMember
from app.models.event import Event, EventRegistration
from app.models.legal_and_help import LegalAcceptance, LegalDocumentVersion
from app.models.lesson import Coach, Lesson, LessonRegistration
from app.models.membership import MemberSubscription
from app.models.notification import Notification, NotificationPreference
from app.models.payment import Payment
from app.models.platform_audit_log import PlatformAuditLog
from app.models.platform_banner import PlatformBanner
from app.models.platform_setting import PlatformSetting
from app.models.player_profile import PlayerProfile
from app.models.support_ticket import SupportTicket, SupportTicketMessage
from app.models.tournament import Tournament, TournamentFavorite
from app.models.tournament_registration import TournamentRegistration
from app.models.user import User
from app.models.verification import VerificationChallenge


def _ensure_utc(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


@dataclass
class AccidentalUserAuditSummary:
    scanned_users: int = 0
    preserved_genuine: int = 0
    accidental_deleted: list[tuple[UUID, str]] = field(default_factory=list)
    accidental_deactivated: list[tuple[UUID, str]] = field(default_factory=list)
    migrated_team_members: int = 0


async def audit_and_cleanup_accidental_partner_users(
    db: AsyncSession,
    *,
    apply: bool = False,
) -> AccidentalUserAuditSummary:
    """Audit all users and safely repair confirmed accidental partner-created stubs."""
    summary = AccidentalUserAuditSummary()
    settings = get_settings()
    owner_emails = {e.strip().lower() for e in (settings.PLATFORM_OWNER_EMAILS or [])}

    # Index guest TeamMembers by email for Path B detection (already unlinked by g1a2b3c4d5e6)
    guest_tms_by_email: dict[str, list[TeamMember]] = {}
    guest_tms = list(
        (
            await db.execute(
                select(TeamMember).where(TeamMember.player_membership_id.is_(None))
            )
        )
        .scalars()
        .all()
    )
    for gtm in guest_tms:
        snap = gtm.registration_snapshot if isinstance(gtm.registration_snapshot, dict) else {}
        if not snap.get("is_guest"):
            continue
        em = str(snap.get("email") or "").strip().lower()
        if em:
            guest_tms_by_email.setdefault(em, []).append(gtm)

    users = list((await db.execute(select(User).order_by(User.created_at.asc()))).scalars().all())
    summary.scanned_users = len(users)

    for u in users:
        uid = u.id
        norm_email = (u.email or "").strip().lower()

        if (
            not norm_email
            or norm_email in owner_emails
            or u.is_verified
            or u.email_verified
            or u.phone_verified
            or u.email_verified_at is not None
            or u.phone_verified_at is not None
        ):
            summary.preserved_genuine += 1
            continue

        # Check all genuine registration & activity models
        has_genuine_activity = any([
            await db.scalar(select(ClubMembership.id).where(ClubMembership.user_id == uid)) is not None,
            await db.scalar(
                select(ClubApplication.id).where(
                    or_(
                        ClubApplication.user_id == uid,
                        ClubApplication.reviewed_by_id == uid,
                        func.lower(func.trim(ClubApplication.applicant_email)) == norm_email,
                    )
                )
            ) is not None,
            await db.scalar(select(LegalAcceptance.id).where(LegalAcceptance.user_id == uid)) is not None,
            await db.scalar(select(ClubPolicyAcceptance.id).where(ClubPolicyAcceptance.user_id == uid)) is not None,
            await db.scalar(select(VerificationChallenge.id).where(VerificationChallenge.user_id == uid)) is not None,
            await db.scalar(
                select(Payment.id).where(
                    or_(
                        Payment.player_id == uid,
                        Payment.created_by_user_id == uid,
                        Payment.status_changed_by_user_id == uid,
                    )
                )
            ) is not None,
            await db.scalar(
                select(Booking.id).where(
                    or_(Booking.player_id == uid, Booking.booked_by_user_id == uid)
                )
            ) is not None,
            await db.scalar(select(EventRegistration.id).where(EventRegistration.user_id == uid)) is not None,
            await db.scalar(select(Event.id).where(Event.created_by_user_id == uid)) is not None,
            await db.scalar(select(LessonRegistration.id).where(LessonRegistration.user_id == uid)) is not None,
            await db.scalar(select(Lesson.id).where(Lesson.created_by_user_id == uid)) is not None,
            await db.scalar(select(Coach.id).where(Coach.user_id == uid)) is not None,
            await db.scalar(
                select(ClubMembershipRequest.id).where(
                    or_(
                        ClubMembershipRequest.user_id == uid,
                        ClubMembershipRequest.reviewed_by_id == uid,
                    )
                )
            ) is not None,
            await db.scalar(
                select(SupportTicket.id).where(
                    or_(
                        SupportTicket.requester_id == uid,
                        SupportTicket.assigned_admin_id == uid,
                    )
                )
            ) is not None,
            await db.scalar(select(SupportTicketMessage.id).where(SupportTicketMessage.sender_id == uid)) is not None,
            await db.scalar(select(PlatformAuditLog.id).where(PlatformAuditLog.actor_id == uid)) is not None,
            await db.scalar(select(TournamentFavorite.id).where(TournamentFavorite.user_id == uid)) is not None,
            await db.scalar(select(Tournament.id).where(Tournament.created_by_user_id == uid)) is not None,
        ])
        if has_genuine_activity:
            summary.preserved_genuine += 1
            continue

        prof = (
            await db.execute(select(PlayerProfile).where(PlayerProfile.user_id == uid))
        ).scalar_one_or_none()
        if prof and any([
            prof.date_of_birth is not None,
            bool((prof.display_name or "").strip()),
            bool((prof.first_name or "").strip()),
            bool((prof.last_name or "").strip()),
            bool((prof.bio or "").strip()),
            bool((prof.play_style or "").strip()),
            bool((prof.preferred_format or "").strip()),
            bool((prof.dominant_hand or "").strip()),
            bool((prof.profile_image_url or "").strip()),
        ]):
            summary.preserved_genuine += 1
            continue

        pms = list(
            (await db.execute(select(ClubPlayerMembership).where(ClubPlayerMembership.user_id == uid)))
            .scalars()
            .all()
        )
        if any((pm.membership_number or "").strip() for pm in pms):
            summary.preserved_genuine += 1
            continue
        if pms and (
            await db.scalar(
                select(MemberSubscription.id).where(
                    MemberSubscription.player_membership_id.in_([pm.id for pm in pms])
                )
            )
            is not None
        ):
            summary.preserved_genuine += 1
            continue

        u_created_dt = _ensure_utc(u.created_at)
        is_confirmed_accidental = False
        partner_tms_to_migrate: list[TeamMember] = []
        pms_to_delete: list[ClubPlayerMembership] = []
        t_regs_to_delete: list[TournamentRegistration] = []

        if pms:
            all_pms_partner = True
            for pm in pms:
                join_dt = _ensure_utc(pm.joined_at)
                if not join_dt or not u_created_dt or abs((join_dt - u_created_dt).total_seconds()) > 10:
                    all_pms_partner = False
                    break
                t_regs = list(
                    (
                        await db.execute(
                            select(TournamentRegistration).where(
                                TournamentRegistration.player_membership_id == pm.id
                            )
                        )
                    )
                    .scalars()
                    .all()
                )
                tm_rows = list(
                    (
                        await db.execute(
                            select(TeamMember).where(TeamMember.player_membership_id == pm.id)
                        )
                    )
                    .scalars()
                    .all()
                )
                if not t_regs and not tm_rows:
                    all_pms_partner = False
                    break
                for tm in tm_rows:
                    co = await db.scalar(
                        select(TeamMember.id).where(
                            TeamMember.team_id == tm.team_id,
                            TeamMember.id != tm.id,
                        )
                    )
                    if not co:
                        all_pms_partner = False
                        break
                    partner_tms_to_migrate.append(tm)
                if not all_pms_partner:
                    break
                pms_to_delete.append(pm)
                t_regs_to_delete.extend(t_regs)

            if all_pms_partner and pms_to_delete:
                is_confirmed_accidental = True
        else:
            matched_guest_tms = guest_tms_by_email.get(norm_email, [])
            if matched_guest_tms and u_created_dt is not None:
                for gtm in matched_guest_tms:
                    tm_dt = _ensure_utc(gtm.created_at)
                    if tm_dt is not None and (tm_dt - u_created_dt).total_seconds() >= -10:
                        is_confirmed_accidental = True
                        break

        if not is_confirmed_accidental:
            summary.preserved_genuine += 1
            continue

        summary.migrated_team_members += len(partner_tms_to_migrate)
        has_secondary_refs = any([
            await db.scalar(select(ClubMediaAsset.id).where(ClubMediaAsset.uploaded_by_user_id == uid)) is not None,
            await db.scalar(
                select(ClubPolicy.id).where(
                    or_(
                        ClubPolicy.created_by_user_id == uid,
                        ClubPolicy.updated_by_user_id == uid,
                        ClubPolicy.archived_by_user_id == uid,
                    )
                )
            ) is not None,
            await db.scalar(
                select(ClubPolicyVersion.id).where(
                    or_(
                        ClubPolicyVersion.created_by_user_id == uid,
                        ClubPolicyVersion.published_by_user_id == uid,
                    )
                )
            ) is not None,
            await db.scalar(select(LegalDocumentVersion.id).where(LegalDocumentVersion.created_by_user_id == uid)) is not None,
            await db.scalar(select(MemberSubscription.id).where(MemberSubscription.cancelled_by_user_id == uid)) is not None,
            await db.scalar(select(PlatformBanner.id).where(PlatformBanner.updated_by_id == uid)) is not None,
            await db.scalar(select(PlatformSetting.id).where(PlatformSetting.updated_by_id == uid)) is not None,
        ])

        if apply:
            full_name = (u.full_name or "").strip()
            guest_display = full_name or (norm_email.split("@")[0] if norm_email else "Partner")
            for tm in partner_tms_to_migrate:
                snap = dict(tm.registration_snapshot or {})
                snap["full_name"] = snap.get("full_name") or guest_display
                snap["display_name"] = snap.get("display_name") or guest_display
                if norm_email and "email" not in snap:
                    snap["email"] = norm_email
                snap["is_guest"] = True
                snap.pop("linked_user_id", None)
                tm.player_membership_id = None
                tm.user_id = None
                tm.guest_name = tm.guest_name or guest_display
                tm.registration_snapshot = snap

            # Unlink any guest TeamMembers pointing to this user_id
            linked_tms = list(
                (await db.execute(select(TeamMember).where(TeamMember.user_id == uid)))
                .scalars()
                .all()
            )
            for ltm in linked_tms:
                ltm.user_id = None

            for tr in t_regs_to_delete:
                await db.delete(tr)
            await db.flush()
            for pm in pms_to_delete:
                await db.delete(pm)
            await db.flush()

            if has_secondary_refs:
                u.is_registered_account = False
                u.is_active = False
                u.registration_source = "accidental_partner_deactivated"
                await db.flush()
            else:
                for model_cls in (Notification, NotificationPreference, VerificationChallenge):
                    rows = list(
                        (await db.execute(select(model_cls).where(model_cls.user_id == uid)))
                        .scalars()
                        .all()
                    )
                    for r in rows:
                        await db.delete(r)
                if prof is not None:
                    await db.delete(prof)
                await db.flush()
                await db.delete(u)
                await db.flush()

        if has_secondary_refs:
            summary.accidental_deactivated.append((uid, norm_email))
        else:
            summary.accidental_deleted.append((uid, norm_email))

    if apply:
        await db.commit()
    return summary


async def main() -> None:
    parser = argparse.ArgumentParser(
        description="Audit and safely clean up accidental partner-created User accounts."
    )
    parser.add_argument(
        "--apply",
        action="store_true",
        help="Persist cleanup changes. Without this flag, runs in read-only dry-run mode.",
    )
    parser.add_argument(
        "--database-url",
        default=None,
        help="Optional async SQLAlchemy database URL override.",
    )
    args = parser.parse_args()

    if args.database_url:
        from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
        engine = create_async_engine(args.database_url)
        session_factory = async_sessionmaker(engine, expire_on_commit=False)
        try:
            async with session_factory() as db:
                summary = await audit_and_cleanup_accidental_partner_users(db, apply=args.apply)
        finally:
            await engine.dispose()
    else:
        async with AsyncSessionLocal() as db:
            summary = await audit_and_cleanup_accidental_partner_users(db, apply=args.apply)

    mode = "APPLIED" if args.apply else "DRY-RUN"
    print(f"[{mode}] Accidental Partner User Audit Summary")
    print(f"  Scanned users:          {summary.scanned_users}")
    print(f"  Preserved genuine:      {summary.preserved_genuine}")
    print(f"  Accidental users clean: {len(summary.accidental_deleted)}")
    print(f"  Migrated team members:  {summary.migrated_team_members}")
    for uid, email in summary.accidental_deleted:
        print(f"    - {email} ({uid})")


if __name__ == "__main__":
    asyncio.run(main())
