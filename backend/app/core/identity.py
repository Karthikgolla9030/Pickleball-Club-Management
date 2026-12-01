"""
Aught2 Pickleball — Global Identity Normalization & DB Integrity Helpers
Provides consistent email/phone normalization and race-safe IntegrityError translation.
"""
from __future__ import annotations

import re

from email_validator import EmailNotValidError, SPECIAL_USE_DOMAIN_NAMES, validate_email
from fastapi import HTTPException, status
from sqlalchemy.exc import IntegrityError

# Allow .local and .test in test / local dev seeded accounts cleanly
for _reserved_domain in ("local", "test"):
    if _reserved_domain in SPECIAL_USE_DOMAIN_NAMES:
        SPECIAL_USE_DOMAIN_NAMES.remove(_reserved_domain)

_LOCAL_PART_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")

DUPLICATE_EMAIL_MESSAGE = (
    "This email address is already registered. Please log in or use another email."
)
DUPLICATE_PHONE_MESSAGE = (
    "This mobile number is already registered. Please use another number."
)


def normalize_email_address(raw: str | None, *, allow_empty: bool = False) -> str | None:
    """
    Trim whitespace, lowercase, and validate email syntax.
    Raises ValueError on malformed email inputs.
    """
    if raw is None:
        if allow_empty:
            return None
        raise ValueError("Email address is required.")

    cleaned = str(raw).strip().lower()
    if not cleaned:
        if allow_empty:
            return None
        raise ValueError("Email address is required.")

    if len(cleaned) > 255 or not _LOCAL_PART_RE.match(cleaned):
        raise ValueError("Please enter a valid email address.")

    try:
        info = validate_email(cleaned, check_deliverability=False)
        normalized = (info.normalized or cleaned).strip().lower()
        return normalized
    except EmailNotValidError as exc:
        raise ValueError("Please enter a valid email address.") from exc


def raise_friendly_identity_conflict(exc: IntegrityError) -> None:
    """
    Translate database-level unique constraint / unique index violations on `users`
    into clear, user-friendly HTTP 400 responses without exposing internal DB details.
    """
    raw_msg = str(getattr(exc, "orig", exc)).lower()
    if (
        "phone" in raw_msg
        or "uq_users_phone_e164" in raw_msg
        or "ix_users_phone_e164" in raw_msg
    ):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=DUPLICATE_PHONE_MESSAGE,
        ) from exc
    if (
        "email" in raw_msg
        or "uq_users_email_lower" in raw_msg
        or "ix_users_email" in raw_msg
    ):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=DUPLICATE_EMAIL_MESSAGE,
        ) from exc
    raise exc
