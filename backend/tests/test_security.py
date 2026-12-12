"""
Test: Security Utilities
Password hashing and JWT token behavior.
"""
from __future__ import annotations

import base64
import json
from datetime import datetime, timedelta, timezone

import jwt
import pytest

from app.core.config import get_settings
from app.core.security import (
    JWTError,
    create_access_token,
    create_refresh_token,
    decode_access_token,
    decode_access_token_claims,
    decode_refresh_token,
    decode_refresh_token_claims,
    hash_password,
    verify_password,
)


def test_password_hashing_does_not_store_plaintext():
    """Password hash must not contain the plaintext password."""
    hashed = hash_password("mysecretpassword")
    assert "mysecretpassword" not in hashed
    assert hashed.startswith("$2b$") or hashed.startswith("$2a$")


def test_password_verification_correct():
    """Correct password verifies successfully."""
    plain = "correct_password_123"
    hashed = hash_password(plain)
    assert verify_password(plain, hashed) is True


def test_password_verification_incorrect():
    """Wrong password fails verification."""
    hashed = hash_password("correct_password")
    assert verify_password("wrong_password", hashed) is False


def test_access_token_creation_and_decoding():
    """Access token can be decoded to recover the user ID."""
    user_id = "123e4567-e89b-12d3-a456-426614174000"
    token = create_access_token(user_id)
    decoded_id = decode_access_token(token)
    assert decoded_id == user_id


def test_refresh_token_is_different_from_access_token():
    """Refresh tokens have a different type than access tokens."""
    user_id = "test-user-id"
    access = create_access_token(user_id)
    refresh = create_refresh_token(user_id)
    assert access != refresh


def test_access_token_rejected_as_refresh():
    """An access token cannot be used where a refresh token is expected."""
    user_id = "test-user-id"
    access_token = create_access_token(user_id)
    with pytest.raises(JWTError):
        decode_refresh_token(access_token)


def test_refresh_token_rejected_as_access():
    """A refresh token cannot be used where an access token is expected."""
    user_id = "test-user-id"
    refresh_token = create_refresh_token(user_id)
    with pytest.raises(JWTError):
        decode_access_token(refresh_token)


def test_tampered_token_rejected():
    """A modified token is rejected."""
    token = create_access_token("user-id")
    tampered = token[:-5] + "XXXXX"
    with pytest.raises(JWTError):
        decode_access_token(tampered)


def test_expired_token_rejected():
    """Expired access and refresh tokens are rejected with JWTError."""
    settings = get_settings()
    now = datetime.now(timezone.utc)
    expired_access = jwt.encode(
        {
            "sub": "user-id",
            "type": "access",
            "ver": 0,
            "iat": now - timedelta(minutes=30),
            "exp": now - timedelta(minutes=5),
        },
        settings.JWT_SECRET_KEY,
        algorithm=settings.JWT_ALGORITHM,
    )
    expired_refresh = jwt.encode(
        {
            "sub": "user-id",
            "type": "refresh",
            "ver": 0,
            "jti": "expired-jti",
            "iat": now - timedelta(days=31),
            "exp": now - timedelta(minutes=1),
        },
        settings.JWT_SECRET_KEY,
        algorithm=settings.JWT_ALGORITHM,
    )
    with pytest.raises(JWTError):
        decode_access_token_claims(expired_access)
    with pytest.raises(JWTError):
        decode_refresh_token_claims(expired_refresh)


def test_wrong_secret_and_algorithm_confusion_rejected():
    """Tokens signed with wrong key, wrong algorithm, or alg=none are rejected."""
    settings = get_settings()
    now = datetime.now(timezone.utc)
    base_claims = {
        "sub": "user-id",
        "type": "access",
        "ver": 0,
        "iat": now,
        "exp": now + timedelta(minutes=15),
    }

    wrong_sig = jwt.encode(base_claims, "wrong-secret-key-at-least-32-bytes-long", algorithm="HS256")
    with pytest.raises(JWTError):
        decode_access_token_claims(wrong_sig)

    wrong_alg = jwt.encode(base_claims, settings.JWT_SECRET_KEY, algorithm="HS512")
    with pytest.raises(JWTError):
        decode_access_token_claims(wrong_alg)

    def _b64url(data: bytes) -> str:
        return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")

    none_hdr = _b64url(json.dumps({"alg": "none", "typ": "JWT"}).encode("utf-8"))
    none_pay = _b64url(
        json.dumps(
            {
                "sub": "user-id",
                "type": "access",
                "ver": 0,
                "iat": int(now.timestamp()),
                "exp": int((now + timedelta(minutes=15)).timestamp()),
            }
        ).encode("utf-8")
    )
    alg_none_token = f"{none_hdr}.{none_pay}."
    with pytest.raises(JWTError):
        decode_access_token_claims(alg_none_token)


def test_missing_required_claims_and_legacy_compatible_claims():
    """PyJWT requires core claims while staying compatible with existing non-iss/aud tokens."""
    settings = get_settings()
    now = datetime.now(timezone.utc)

    # Pre-migration compatible token (no iss/aud, integer timestamps)
    legacy_shape = jwt.encode(
        {
            "sub": "legacy-user-123",
            "type": "access",
            "ver": 3,
            "sid": "session-abc",
            "iat": int(now.timestamp()),
            "exp": int((now + timedelta(minutes=15)).timestamp()),
        },
        settings.JWT_SECRET_KEY,
        algorithm=settings.JWT_ALGORITHM,
    )
    sub, ver, sid = decode_access_token_claims(legacy_shape)
    assert sub == "legacy-user-123"
    assert ver == 3
    assert sid == "session-abc"

    # Missing iat claim must fail verification
    missing_iat = jwt.encode(
        {
            "sub": "user-id",
            "type": "access",
            "exp": now + timedelta(minutes=15),
        },
        settings.JWT_SECRET_KEY,
        algorithm=settings.JWT_ALGORITHM,
    )
    with pytest.raises(JWTError):
        decode_access_token_claims(missing_iat)


def test_optional_issuer_and_audience_enforcement(monkeypatch):
    """When JWT_ISSUER/JWT_AUDIENCE are set, PyJWT embeds and validates them."""
    monkeypatch.setenv("JWT_ISSUER", "aught2-api")
    monkeypatch.setenv("JWT_AUDIENCE", "aught2-clients")
    get_settings.cache_clear()
    try:
        settings = get_settings()
        tok = create_access_token("user-iss-1", token_version=1)
        raw = jwt.decode(tok, settings.JWT_SECRET_KEY, algorithms=[settings.JWT_ALGORITHM], audience="aught2-clients")
        assert raw["iss"] == "aught2-api"
        assert raw["aud"] == "aught2-clients"

        sub, ver, _ = decode_access_token_claims(tok)
        assert sub == "user-iss-1"
        assert ver == 1

        now = datetime.now(timezone.utc)
        bad_iss = jwt.encode(
            {
                "sub": "user-iss-1",
                "type": "access",
                "ver": 1,
                "iss": "other-issuer",
                "aud": "aught2-clients",
                "iat": now,
                "exp": now + timedelta(minutes=10),
            },
            settings.JWT_SECRET_KEY,
            algorithm=settings.JWT_ALGORITHM,
        )
        with pytest.raises(JWTError):
            decode_access_token_claims(bad_iss)
    finally:
        get_settings.cache_clear()
