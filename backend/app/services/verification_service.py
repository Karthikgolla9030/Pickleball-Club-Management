"""
Aught2 Pickleball — OTP & Ownership Verification Service
Implements cryptographic single-use OTPs, cooldowns, attempt limits, staged
email/mobile contact changes, and enumeration-safe password resets.
"""
from __future__ import annotations

import hashlib
import hmac
import logging
import secrets
import uuid
from datetime import datetime, timedelta, timezone

from fastapi import HTTPException, status
from sqlalchemy import desc, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.identity import (
    DUPLICATE_EMAIL_MESSAGE,
    DUPLICATE_PHONE_MESSAGE,
    normalize_email_address,
    raise_friendly_identity_conflict,
)
from app.core.phone import parse_phone_components
from app.core.security import hash_password
from app.models.user import User
from app.models.verification import VerificationChallenge
from app.repositories.player_profile_repository import PlayerProfileRepository
from app.repositories.user_repository import UserRepository

logger = logging.getLogger(__name__)

OTP_TTL_SECONDS = 600        # 10 minutes
RESEND_COOLDOWN_SECONDS = 60
MAX_OTP_ATTEMPTS = 5

# Strictly in-memory hook for automated test assertions when APP_ENV == "test".
# Never exposed via HTTP responses or logged.
_TEST_CODE_SINK: dict[tuple[str, str], str] = {}


def _hash_code(challenge_id: uuid.UUID, code: str) -> str:
    secret = get_settings().JWT_SECRET_KEY.encode("utf-8")
    msg = f"{challenge_id}:{code.strip()}".encode("utf-8")
    return hmac.new(secret, msg, hashlib.sha256).hexdigest()


def _as_aware_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt


class VerificationService:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db
        self.user_repo = UserRepository(db)
        self.profile_repo = PlayerProfileRepository(db)

    async def _issue_challenge(
        self,
        *,
        user_id: uuid.UUID | None,
        purpose: str,
        channel: str,
        target: str,
        payload_json: dict | None = None,
    ) -> None:
        now = datetime.now(timezone.utc)
        latest = (
            await self.db.execute(
                select(VerificationChallenge)
                .where(
                    VerificationChallenge.purpose == purpose,
                    VerificationChallenge.target == target,
                    VerificationChallenge.consumed_at.is_(None),
                )
                .order_by(desc(VerificationChallenge.created_at))
            )
        ).scalars().first()

        if latest is not None:
            resend_at = _as_aware_utc(latest.resend_available_at)
            if resend_at > now:
                wait_sec = max(1, int((resend_at - now).total_seconds()))
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail=f"Please wait {wait_sec} seconds before requesting another verification code.",
                    headers={"Retry-After": str(wait_sec)},
                )
            # Supersede unconsumed earlier challenge for the same target/purpose
            latest.consumed_at = now

        challenge_id = uuid.uuid4()
        raw_otp = f"{secrets.randbelow(1_000_000):06d}"
        challenge = VerificationChallenge(
            id=challenge_id,
            user_id=user_id,
            purpose=purpose,
            channel=channel,
            target=target,
            code_hash=_hash_code(challenge_id, raw_otp),
            attempts_used=0,
            max_attempts=MAX_OTP_ATTEMPTS,
            expires_at=now + timedelta(seconds=OTP_TTL_SECONDS),
            resend_available_at=now + timedelta(seconds=RESEND_COOLDOWN_SECONDS),
            payload_json=payload_json,
            created_at=now,
        )
        self.db.add(challenge)
        await self.db.commit()

        settings = get_settings()
        if settings.APP_ENV == "test":
            _TEST_CODE_SINK[(purpose, target)] = raw_otp
        else:
            # Never log raw OTPs in logs
            logger.info(
                "Verification challenge dispatched purpose=%s channel=%s challenge_id=%s",
                purpose,
                channel,
                challenge_id,
            )

    async def _verify_and_consume(
        self,
        *,
        purpose: str,
        target: str,
        code: str,
        user_id: uuid.UUID | None = None,
    ) -> VerificationChallenge:
        now = datetime.now(timezone.utc)
        stmt = (
            select(VerificationChallenge)
            .where(
                VerificationChallenge.purpose == purpose,
                VerificationChallenge.target == target,
            )
            .order_by(desc(VerificationChallenge.created_at))
        )
        if user_id is not None:
            stmt = stmt.where(VerificationChallenge.user_id == user_id)

        challenge = (await self.db.execute(stmt)).scalars().first()
        if not challenge:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Invalid or expired verification code.",
            )
        if challenge.consumed_at is not None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="This verification code has already been used. Please request a new one.",
            )
        if _as_aware_utc(challenge.expires_at) <= now:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Verification code has expired. Please request a new code.",
            )
        if challenge.attempts_used >= challenge.max_attempts:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Too many invalid verification attempts. Please request a new code.",
            )

        expected = challenge.code_hash
        submitted = _hash_code(challenge.id, code)
        if not hmac.compare_digest(expected, submitted):
            challenge.attempts_used += 1
            if challenge.attempts_used >= challenge.max_attempts:
                challenge.consumed_at = now
            await self.db.commit()
            remaining = max(0, challenge.max_attempts - challenge.attempts_used)
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=(
                    f"Invalid verification code. {remaining} attempt(s) remaining."
                    if remaining > 0
                    else "Too many invalid verification attempts. Please request a new code."
                ),
            )

        challenge.consumed_at = now
        return challenge

    async def send_current_contact_verification(
        self, user: User, *, channel: str
    ) -> dict:
        if channel == "email":
            if user.email_verified:
                return {"status": "ok", "message": "Email address is already verified."}
            norm_email = normalize_email_address(user.email)
            assert norm_email is not None
            await self._issue_challenge(
                user_id=user.id,
                purpose="verify_email",
                channel="email",
                target=norm_email,
            )
            return {
                "status": "ok",
                "message": "Verification code sent to your registered email address.",
                "expires_in_seconds": OTP_TTL_SECONDS,
                "resend_after_seconds": RESEND_COOLDOWN_SECONDS,
            }

        if not user.phone_e164:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Please add a valid mobile number before verifying.",
            )
        if user.phone_verified:
            return {"status": "ok", "message": "Mobile number is already verified."}
        await self._issue_challenge(
            user_id=user.id,
            purpose="verify_phone",
            channel="sms",
            target=user.phone_e164,
        )
        return {
            "status": "ok",
            "message": "Verification code sent to your mobile number.",
            "expires_in_seconds": OTP_TTL_SECONDS,
            "resend_after_seconds": RESEND_COOLDOWN_SECONDS,
        }

    async def confirm_current_contact_verification(
        self, user: User, *, channel: str, code: str
    ) -> dict:
        now = datetime.now(timezone.utc)
        if channel == "email":
            norm_email = normalize_email_address(user.email) or user.email.strip().lower()
            await self._verify_and_consume(
                purpose="verify_email",
                target=norm_email,
                code=code,
                user_id=user.id,
            )
            user.email_verified = True
            user.email_verified_at = now
            user.is_verified = True
            await self.db.commit()
            return {"status": "ok", "message": "Email address verified successfully."}

        if not user.phone_e164:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="No mobile number configured on this account.",
            )
        await self._verify_and_consume(
            purpose="verify_phone",
            target=user.phone_e164,
            code=code,
            user_id=user.id,
        )
        user.phone_verified = True
        user.phone_verified_at = now
        user.is_verified = True
        await self.db.commit()
        return {"status": "ok", "message": "Mobile number verified successfully."}

    async def request_email_change(self, user: User, *, new_email: str) -> dict:
        norm = normalize_email_address(new_email)
        assert norm is not None
        if norm == (user.email or "").strip().lower():
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="New email address must be different from your current email.",
            )
        existing = await self.user_repo.get_by_email(norm, exclude_user_id=user.id)
        if existing:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=DUPLICATE_EMAIL_MESSAGE,
            )
        await self._issue_challenge(
            user_id=user.id,
            purpose="change_email",
            channel="email",
            target=norm,
        )
        return {
            "status": "ok",
            "message": "Verification code sent to your new email address. Existing email remains active until verified.",
            "expires_in_seconds": OTP_TTL_SECONDS,
            "resend_after_seconds": RESEND_COOLDOWN_SECONDS,
        }

    async def confirm_email_change(
        self, user: User, *, new_email: str, code: str
    ) -> dict:
        norm = normalize_email_address(new_email)
        assert norm is not None
        await self._verify_and_consume(
            purpose="change_email",
            target=norm,
            code=code,
            user_id=user.id,
        )
        existing = await self.user_repo.get_by_email(norm, exclude_user_id=user.id)
        if existing:
            await self.db.rollback()
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=DUPLICATE_EMAIL_MESSAGE,
            )
        now = datetime.now(timezone.utc)
        user.email = norm
        user.email_verified = True
        user.email_verified_at = now
        user.is_verified = True
        try:
            await self.db.commit()
        except IntegrityError as exc:
            await self.db.rollback()
            raise_friendly_identity_conflict(exc)
        return {"status": "ok", "message": "Email address updated and verified."}

    async def request_phone_change(
        self, user: User, *, new_phone: str, country_code: str | None = None
    ) -> dict:
        parsed = parse_phone_components(
            new_phone, country_code=country_code, default_region=None
        )
        if not parsed:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Please enter a valid mobile number.",
            )
        if parsed.e164 == user.phone_e164 and user.phone_verified:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="This mobile number is already verified on your account.",
            )
        existing = await self.user_repo.get_by_phone_e164(
            parsed.e164, exclude_user_id=user.id
        )
        if existing:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=DUPLICATE_PHONE_MESSAGE,
            )
        await self._issue_challenge(
            user_id=user.id,
            purpose="change_phone",
            channel="sms",
            target=parsed.e164,
            payload_json={
                "country_code": parsed.country_code,
                "subscriber_number": parsed.subscriber_number,
            },
        )
        return {
            "status": "ok",
            "message": "Verification code sent to your new mobile number. Existing number remains active until verified.",
            "expires_in_seconds": OTP_TTL_SECONDS,
            "resend_after_seconds": RESEND_COOLDOWN_SECONDS,
        }

    async def confirm_phone_change(
        self,
        user: User,
        *,
        new_phone: str,
        country_code: str | None = None,
        code: str,
    ) -> dict:
        parsed = parse_phone_components(
            new_phone, country_code=country_code, default_region=None
        )
        if not parsed:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Please enter a valid mobile number.",
            )
        await self._verify_and_consume(
            purpose="change_phone",
            target=parsed.e164,
            code=code,
            user_id=user.id,
        )
        existing = await self.user_repo.get_by_phone_e164(
            parsed.e164, exclude_user_id=user.id
        )
        if existing:
            await self.db.rollback()
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=DUPLICATE_PHONE_MESSAGE,
            )

        now = datetime.now(timezone.utc)
        user.phone_e164 = parsed.e164
        user.phone_country_code = parsed.country_code
        user.phone_subscriber_number = parsed.subscriber_number
        user.phone_verified = True
        user.phone_verified_at = now
        user.is_verified = True

        profile = await self.profile_repo.get_by_user_id(user.id)
        if profile:
            profile.phone = parsed.e164
            profile.phone_country_code = parsed.country_code

        try:
            await self.db.commit()
        except IntegrityError as exc:
            await self.db.rollback()
            raise_friendly_identity_conflict(exc)
        return {"status": "ok", "message": "Mobile number updated and verified."}

    async def request_password_reset(self, *, identifier: str) -> dict:
        """
        Enumeration-safe forgot-password endpoint: returns identical generic message
        regardless of whether email/phone matches an active account.
        """
        raw = (identifier or "").strip()
        user: User | None = None
        channel = "email"
        target = ""

        if "@" in raw:
            try:
                target = normalize_email_address(raw) or ""
                user = await self.user_repo.get_by_email(target)
                channel = "email"
            except ValueError:
                user = None
        else:
            try:
                parsed = parse_phone_components(raw, default_region=None)
                if parsed:
                    target = parsed.e164
                    user = await self.user_repo.get_by_phone_e164(target)
                    channel = "sms"
            except ValueError:
                user = None

        if user and user.is_active and target:
            await self._issue_challenge(
                user_id=user.id,
                purpose="password_reset",
                channel=channel,
                target=target,
            )

        return {
            "status": "ok",
            "message": "If an active account matches those details, a verification code has been sent.",
            "expires_in_seconds": OTP_TTL_SECONDS,
        }

    async def confirm_password_reset(
        self, *, identifier: str, code: str, new_password: str
    ) -> dict:
        raw = (identifier or "").strip()
        target = ""
        user: User | None = None

        if "@" in raw:
            try:
                target = normalize_email_address(raw) or ""
                user = await self.user_repo.get_by_email(target)
            except ValueError:
                target = ""
        else:
            try:
                parsed = parse_phone_components(raw, default_region=None)
                if parsed:
                    target = parsed.e164
                    user = await self.user_repo.get_by_phone_e164(target)
            except ValueError:
                target = ""

        if not user or not user.is_active or not target:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Invalid or expired verification code.",
            )

        await self._verify_and_consume(
            purpose="password_reset",
            target=target,
            code=code,
            user_id=user.id,
        )
        from sqlalchemy import update
        from app.models.auth_session import UserSession
        user.hashed_password = hash_password(new_password)
        user.token_version = int(getattr(user, "token_version", 0) or 0) + 1
        now = datetime.now(timezone.utc)
        await self.db.execute(
            update(UserSession)
            .where(UserSession.user_id == user.id, UserSession.revoked_at.is_(None))
            .values(revoked_at=now)
        )
        await self.db.commit()
        return {"status": "ok", "message": "Password has been reset successfully."}
