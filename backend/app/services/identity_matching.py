"""
Aught2 Pickleball — Partner Identity Matching Service

Resolves manually entered doubles partner details against existing genuine
registered platform User accounts without EVER creating synthetic User or
ClubPlayerMembership records.

Rules enforced:
- Email and E.164 phone normalization before matching.
- Matches only genuine active registered accounts (`is_registered_account=True`, `is_active=True`).
- Entering an email address alone MUST NOT automatically associate a guest with an
  existing account (treat as an unlinked guest snapshot unless confirmed by matching
  phone or explicit club member selection).
- Detects conflicting/duplicate identities (e.g. email belongs to Account A, phone to Account B,
  or entered contact conflicts with a verified contact on the matched account).
- Links an active non-expired ClubPlayerMembership in the target club if one already exists.
- Otherwise preserves `user` (for confirmed external registered account linking) with
  `club_membership=None`, or returns `user=None, club_membership=None` for guest participants.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone
from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.identity import normalize_email_address
from app.core.phone import NormalizedPhone, parse_phone_components
from app.models.club_player_membership import ClubPlayerMembership, PlayerMembershipStatus
from app.models.user import User


@dataclass(frozen=True)
class PartnerIdentityMatch:
    """Resolved partner identity outcome without mutating User or Membership tables."""

    user: User | None
    club_membership: ClubPlayerMembership | None
    normalized_email: str | None
    parsed_phone: NormalizedPhone | None


async def _find_active_registered_user_by_email(
    db: AsyncSession,
    normalized_email: str,
) -> User | None:
    stmt = select(User).where(
        func.lower(func.trim(User.email)) == normalized_email,
        User.is_registered_account.is_(True),
        User.is_active.is_(True),
    )
    return (await db.execute(stmt)).scalar_one_or_none()


async def _find_active_registered_user_by_phone(
    db: AsyncSession,
    phone_e164: str,
) -> User | None:
    stmt = select(User).where(
        User.phone_e164 == phone_e164,
        User.is_registered_account.is_(True),
        User.is_active.is_(True),
    )
    return (await db.execute(stmt)).scalar_one_or_none()


async def resolve_partner_identity(
    db: AsyncSession,
    *,
    club_id: UUID,
    caller_user: User | None = None,
    caller_phone_e164: str | None = None,
    partner_email: str | None = None,
    partner_phone: str | None = None,
    partner_phone_country_code: str | None = None,
    self_email_error: str = "Partner email cannot match your own account email.",
    self_phone_error: str = "Partner phone number cannot match your own phone number.",
) -> PartnerIdentityMatch:
    """
    Normalize partner contact fields and confidently resolve an existing genuine
    registered User (and active ClubPlayerMembership in `club_id`, if any).

    Never creates User, PlayerProfile, or ClubPlayerMembership rows.
    """
    norm_email: str | None = None
    if partner_email and str(partner_email).strip():
        try:
            norm_email = normalize_email_address(partner_email)
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Partner email: {exc}",
            ) from exc

    if (
        norm_email
        and caller_user is not None
        and caller_user.email
        and norm_email == caller_user.email.strip().lower()
    ):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=self_email_error,
        )

    parsed_phone: NormalizedPhone | None = None
    if partner_phone and str(partner_phone).strip():
        raw_phone = str(partner_phone).strip()
        default_region = (
            "US"
            if (not partner_phone_country_code and raw_phone.startswith("("))
            else None
        )
        try:
            parsed_phone = parse_phone_components(
                raw_phone,
                country_code=partner_phone_country_code,
                default_region=default_region,
            )
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Partner phone: {exc}",
            ) from exc

    caller_effective_phone = caller_phone_e164 or (
        caller_user.phone_e164 if caller_user else None
    )
    if (
        parsed_phone is not None
        and caller_effective_phone
        and parsed_phone.e164 == caller_effective_phone.strip()
    ):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=self_phone_error,
        )

    email_match = (
        await _find_active_registered_user_by_email(db, norm_email)
        if norm_email
        else None
    )
    phone_match = (
        await _find_active_registered_user_by_phone(db, parsed_phone.e164)
        if parsed_phone is not None
        else None
    )

    matched_user: User | None = None
    if email_match is not None and phone_match is not None:
        if email_match.id != phone_match.id:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=(
                    "Partner email and phone number belong to different registered accounts. "
                    "Please verify the partner details."
                ),
            )
        matched_user = email_match
    elif email_match is not None:
        if (
            parsed_phone is not None
            and email_match.phone_verified
            and email_match.phone_e164
            and email_match.phone_e164 != parsed_phone.e164
        ):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=(
                    "Partner phone number does not match the verified phone number "
                    "for this registered account."
                ),
            )
        # Never associate an account by email address alone without phone confirmation
        # or explicit club-member selection.
        matched_user = None
    elif phone_match is not None:
        if norm_email is not None:
            # Phone matched a registered account whose email differs from the entered email
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=(
                    "Partner phone number is already registered to a different account email. "
                    "Please verify the partner details."
                ),
            )
        matched_user = phone_match

    if (
        matched_user is not None
        and caller_user is not None
        and matched_user.id == caller_user.id
    ):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="You cannot select yourself as a partner.",
        )

    existing_club_pm: ClubPlayerMembership | None = None
    if matched_user is not None:
        now_utc = datetime.now(timezone.utc)
        pm_stmt = select(ClubPlayerMembership).where(
            ClubPlayerMembership.user_id == matched_user.id,
            ClubPlayerMembership.club_id == club_id,
        )
        cand_pm = (await db.execute(pm_stmt)).scalar_one_or_none()
        if cand_pm and cand_pm.status == PlayerMembershipStatus.ACTIVE:
            cand_exp = (
                cand_pm.expires_at.replace(tzinfo=timezone.utc)
                if (cand_pm.expires_at and cand_pm.expires_at.tzinfo is None)
                else cand_pm.expires_at
            )
            if cand_exp is None or cand_exp >= now_utc:
                existing_club_pm = cand_pm

    return PartnerIdentityMatch(
        user=matched_user,
        club_membership=existing_club_pm,
        normalized_email=norm_email,
        parsed_phone=parsed_phone,
    )
