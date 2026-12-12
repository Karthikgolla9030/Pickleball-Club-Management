"""
Aught2 Pickleball — Security Utilities
Password hashing and JWT token creation/verification.
Passwords are NEVER stored in plaintext.
Tokens are NEVER trusted from the frontend for authorization.
"""
from __future__ import annotations

import hashlib
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

import bcrypt
import jwt
from jwt import InvalidTokenError as JWTError

from app.core.config import get_settings

MAX_BCRYPT_PASSWORD_BYTES = 72

# ─── Password Validation & Hashing ───────────────────────────────────────────


def validate_password_byte_length(password: str, field_label: str = "Password") -> str:
    """Enforce bcrypt's 72 UTF-8 byte ceiling cleanly without truncation."""
    if len(password.encode("utf-8")) > MAX_BCRYPT_PASSWORD_BYTES:
        raise ValueError(
            f"{field_label} must not exceed {MAX_BCRYPT_PASSWORD_BYTES} UTF-8 bytes"
        )
    return password


def hash_password(plain_password: str) -> str:
    """Hash a plaintext password using bcrypt after validating byte ceiling."""
    password_bytes = plain_password.encode("utf-8")
    if len(password_bytes) > MAX_BCRYPT_PASSWORD_BYTES:
        raise ValueError(
            f"Password must not exceed {MAX_BCRYPT_PASSWORD_BYTES} UTF-8 bytes"
        )
    salt = bcrypt.gensalt(rounds=12)
    hashed = bcrypt.hashpw(password_bytes, salt)
    return hashed.decode("utf-8")


def verify_password(plain_password: str, hashed_password: str) -> bool:
    """Verify a plaintext password against a stored bcrypt hash safely."""
    try:
        password_bytes = plain_password.encode("utf-8")
        if len(password_bytes) > MAX_BCRYPT_PASSWORD_BYTES:
            return False
        return bcrypt.checkpw(
            password_bytes,
            hashed_password.encode("utf-8"),
        )
    except Exception:
        return False


def hash_opaque_token(raw_token: str) -> str:
    """Return deterministic SHA-256 hex digest for opaque tickets and JTIs."""
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


# ─── JWT Tokens ──────────────────────────────────────────────────────────────

def _create_token(
    subject: str,
    token_type: str,
    expires_delta: timedelta,
    extra_claims: dict[str, Any] | None = None,
) -> str:
    settings = get_settings()
    now = datetime.now(timezone.utc)
    expire = now + expires_delta

    payload: dict[str, Any] = {
        "sub": subject,       # user id (string)
        "type": token_type,   # "access" or "refresh"
        "iat": now,
        "exp": expire,
    }
    jwt_issuer = (getattr(settings, "JWT_ISSUER", None) or "").strip() or None
    jwt_audience = (getattr(settings, "JWT_AUDIENCE", None) or "").strip() or None
    if jwt_issuer:
        payload["iss"] = jwt_issuer
    if jwt_audience:
        payload["aud"] = jwt_audience
    if extra_claims:
        payload.update(extra_claims)

    return jwt.encode(
        payload,
        settings.JWT_SECRET_KEY,
        algorithm=settings.JWT_ALGORITHM,
    )


def create_access_token(
    user_id: str,
    token_version: int = 0,
    session_id: str | None = None,
) -> str:
    """Create a short-lived access token bound to user's token_version and optional session."""
    settings = get_settings()
    claims: dict[str, Any] = {"ver": int(token_version or 0)}
    if session_id:
        claims["sid"] = str(session_id)
    return _create_token(
        subject=user_id,
        token_type="access",
        expires_delta=timedelta(minutes=settings.JWT_ACCESS_TOKEN_EXPIRE_MINUTES),
        extra_claims=claims,
    )


def create_refresh_token(
    user_id: str,
    token_version: int = 0,
    session_id: str | None = None,
    jti: str | None = None,
) -> str:
    """Create a long-lived refresh token bound to token_version, jti, and optional session."""
    settings = get_settings()
    claims: dict[str, Any] = {
        "ver": int(token_version or 0),
        "jti": jti or uuid.uuid4().hex,
    }
    if session_id:
        claims["sid"] = str(session_id)
    return _create_token(
        subject=user_id,
        token_type="refresh",
        expires_delta=timedelta(days=settings.JWT_REFRESH_TOKEN_EXPIRE_DAYS),
        extra_claims=claims,
    )


def decode_token(token: str) -> dict[str, Any]:
    """
    Decode and validate a JWT token with PyJWT.
    Raises JWTError (PyJWT InvalidTokenError) if invalid, expired, or tampered.
    """
    if not token or not isinstance(token, str):
        raise JWTError("Missing JWT token")
    settings = get_settings()
    header = jwt.get_unverified_header(token)
    if header.get("alg") != settings.JWT_ALGORITHM:
        raise JWTError("Unexpected JWT signing algorithm")

    jwt_issuer = (getattr(settings, "JWT_ISSUER", None) or "").strip() or None
    jwt_audience = (getattr(settings, "JWT_AUDIENCE", None) or "").strip() or None

    decode_kwargs: dict[str, Any] = {
        "algorithms": [settings.JWT_ALGORITHM],
        "options": {
            "require": ["exp", "iat", "sub", "type"],
            "verify_signature": True,
            "verify_exp": True,
            "verify_iat": True,
            "verify_iss": bool(jwt_issuer),
            "verify_aud": bool(jwt_audience),
        },
    }
    if jwt_issuer:
        decode_kwargs["issuer"] = jwt_issuer
    if jwt_audience:
        decode_kwargs["audience"] = jwt_audience

    return jwt.decode(
        token,
        settings.JWT_SECRET_KEY,
        **decode_kwargs,
    )


def _parse_token_version(raw_ver: Any) -> int | None:
    if raw_ver is None:
        return None
    if isinstance(raw_ver, bool):
        raise JWTError("Invalid token version claim")
    try:
        return int(raw_ver)
    except (TypeError, ValueError) as exc:
        raise JWTError("Invalid token version claim") from exc


def decode_access_token_claims(token: str) -> tuple[str, int | None, str | None]:
    """Decode access token returning (user_id, token_version, session_id)."""
    payload = decode_token(token)
    if payload.get("type") != "access":
        raise JWTError("Invalid token type: expected access token")
    sub = payload.get("sub")
    if not sub or not isinstance(sub, str):
        raise JWTError("Token missing subject claim")
    ver = _parse_token_version(payload.get("ver"))
    raw_sid = payload.get("sid")
    sid = str(raw_sid) if raw_sid else None
    return sub, ver, sid


def decode_access_token_with_version(token: str) -> tuple[str, int | None]:
    """Decode access token returning (user_id, token_version)."""
    sub, ver, _ = decode_access_token_claims(token)
    return sub, ver


def decode_access_token(token: str) -> str:
    """
    Decode an access token and return the user_id (subject).
    Raises JWTError if invalid or if token type is not 'access'.
    """
    sub, _, _ = decode_access_token_claims(token)
    return sub


def decode_refresh_token_claims(
    token: str,
) -> tuple[str, int | None, str | None, str | None]:
    """Decode refresh token returning (user_id, token_version, session_id, jti)."""
    payload = decode_token(token)
    if payload.get("type") != "refresh":
        raise JWTError("Invalid token type: expected refresh token")
    sub = payload.get("sub")
    if not sub or not isinstance(sub, str):
        raise JWTError("Token missing subject claim")
    ver = _parse_token_version(payload.get("ver"))
    raw_sid = payload.get("sid")
    sid = str(raw_sid) if raw_sid else None
    raw_jti = payload.get("jti")
    jti = str(raw_jti) if raw_jti else None
    return sub, ver, sid, jti


def decode_refresh_token_with_version(token: str) -> tuple[str, int | None]:
    """Decode refresh token returning (user_id, token_version)."""
    sub, ver, _, _ = decode_refresh_token_claims(token)
    return sub, ver


def decode_refresh_token(token: str) -> str:
    """
    Decode a refresh token and return the user_id (subject).
    Raises JWTError if invalid or if token type is not 'refresh'.
    """
    sub, _, _, _ = decode_refresh_token_claims(token)
    return sub


def is_token_version_valid(user: Any, token_ver: int | None) -> bool:
    """Verify JWT version matches user's current active token_version."""
    raw_user_ver = getattr(user, "token_version", 0)
    current_ver = raw_user_ver if (isinstance(raw_user_ver, int) and not isinstance(raw_user_ver, bool)) else 0
    claim_ver = 0 if token_ver is None else int(token_ver)
    return claim_ver == current_ver
