"""
Authentication schemas.

The login request contains only email + password.
NEVER includes role — the backend determines role from ClubMembership.

The auth response includes:
  - access_token (short-lived)
  - refresh_token (long-lived)
  - user info
  - club memberships (so the client knows which club management experiences to show)
"""
from __future__ import annotations

import re
from datetime import date
from pydantic import BaseModel, field_validator, model_validator

from app.core.identity import normalize_email_address
from app.core.phone import parse_phone_components
from app.core.security import validate_password_byte_length
from app.schemas.club_membership import MembershipInfo
from app.schemas.player_profile import PlayerProfileValidatorsMixin
from app.schemas.user import UserResponse

# Require at least one letter and one digit for new player registrations
_HAS_LETTER = re.compile(r"[a-zA-Z]")
_HAS_DIGIT = re.compile(r"[0-9]")


class LoginRequest(BaseModel):
    """
    Login request — email and password only.
    The client NEVER specifies a role. Backend is authoritative.
    Reject clearly-empty credentials at schema validation time before
    touching the database, to avoid unnecessary DB round-trips.
    """
    email: str
    password: str

    @field_validator("email")
    @classmethod
    def validate_email(cls, v: str) -> str:
        res = normalize_email_address(v)
        assert res is not None
        return res

    @field_validator("password")
    @classmethod
    def validate_password_not_empty(cls, v: str) -> str:
        if not v or not v.strip():
            raise ValueError("Password is required")
        return v


class ClubLoginRequest(LoginRequest):
    """Club management login — email and password only."""
    pass


class PlayerLoginRequest(LoginRequest):
    """Player portal login — email and password only."""
    pass


class PlatformLoginRequest(LoginRequest):
    """Platform administration login — email and password only."""
    pass


class PlayerRegisterRequest(BaseModel, PlayerProfileValidatorsMixin):
    """
    Player self-registration request.
    Supports complete personal identity and playing details while staying backward-compatible
    with minimal API clients. Never copies full_name into display_name automatically.
    Password policy: minimum 8 characters, must contain at least one
    letter and one digit.
    """
    email: str
    password: str
    full_name: str | None = None
    first_name: str | None = None
    last_name: str | None = None
    display_name: str | None = None
    phone_country_code: str | None = None
    phone: str | None = None
    gender: str | None = None
    date_of_birth: date | None = None
    bio: str | None = None
    play_style: str | None = None
    preferred_format: str | None = None
    dominant_hand: str | None = None
    skill_rating: float | None = None

    @field_validator("email")
    @classmethod
    def validate_email(cls, v: str) -> str:
        res = normalize_email_address(v)
        assert res is not None
        return res

    @field_validator("password")
    @classmethod
    def validate_password(cls, v: str) -> str:
        if len(v) < 8:
            raise ValueError("Password must be at least 8 characters")
        validate_password_byte_length(v, "Password")
        if not _HAS_LETTER.search(v):
            raise ValueError("Password must contain at least one letter")
        if not _HAS_DIGIT.search(v):
            raise ValueError("Password must contain at least one number")
        return v

    @field_validator("display_name")
    @classmethod
    def validate_display_name_if_present(cls, v: str | None) -> str | None:
        if v is not None:
            cleaned = v.strip()
            if not cleaned:
                raise ValueError("Display name cannot be empty")
            if len(cleaned) > 255:
                raise ValueError("Display name is too long")
            return cleaned
        return v

    @model_validator(mode="after")
    def ensure_consistent_full_name_and_phone(self) -> PlayerRegisterRequest:
        fn = self.first_name.strip() if self.first_name else None
        ln = self.last_name.strip() if self.last_name else None
        composed = " ".join([p for p in (fn, ln) if p]).strip() if (fn or ln) else None
        raw_full = self.full_name.strip() if self.full_name else None
        resolved_full = raw_full or composed
        if not resolved_full:
            raise ValueError("Full name or first and last name are required")
        if len(resolved_full) > 255:
            raise ValueError("Full name is too long")
        self.full_name = resolved_full

        if self.phone:
            parsed = parse_phone_components(
                self.phone,
                country_code=self.phone_country_code,
                default_region=None,
            )
            if parsed:
                self.phone = parsed.e164
                self.phone_country_code = parsed.country_code
        return self


class TokenRefreshRequest(BaseModel):
    refresh_token: str

    @field_validator("refresh_token")
    @classmethod
    def validate_refresh_token_not_empty(cls, v: str) -> str:
        if not v or not v.strip():
            raise ValueError("refresh_token is required")
        return v


class AuthResponse(BaseModel):
    """
    Authentication response returned on login and token refresh.

    access_token: Short-lived JWT (15 min default). Used for API calls.
    refresh_token: Long-lived JWT (30 days default). Used to get new access tokens.
    token_type: Always "bearer".
    user: User identity information.
    memberships: Club memberships with role — backend authoritative.
    """
    access_token: str
    refresh_token: str
    token_type: str = "bearer"
    user: UserResponse
    memberships: list[MembershipInfo]


class TokenRefreshResponse(BaseModel):
    access_token: str
    refresh_token: str | None = None
    token_type: str = "bearer"


class LogoutRequest(BaseModel):
    refresh_token: str | None = None


class ChangePasswordRequest(BaseModel):
    current_password: str
    new_password: str

    @field_validator("current_password")
    @classmethod
    def validate_current_password_not_empty(cls, v: str) -> str:
        if not v or not v.strip():
            raise ValueError("Current password is required")
        return v

    @field_validator("new_password")
    @classmethod
    def validate_new_password(cls, v: str) -> str:
        if len(v) < 8:
            raise ValueError("New password must be at least 8 characters")
        validate_password_byte_length(v, "New password")
        if not _HAS_LETTER.search(v):
            raise ValueError("New password must contain at least one letter")
        if not _HAS_DIGIT.search(v):
            raise ValueError("New password must contain at least one number")
        return v
