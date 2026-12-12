"""Verification & Password Reset schemas."""
from __future__ import annotations

import re
from pydantic import BaseModel, Field, field_validator, model_validator

from app.core.identity import normalize_email_address
from app.core.phone import parse_phone_components
from app.core.security import validate_password_byte_length

_HAS_LETTER = re.compile(r"[a-zA-Z]")
_HAS_DIGIT = re.compile(r"[0-9]")


class SendVerificationRequest(BaseModel):
    channel: str = Field(..., pattern="^(email|sms)$")


class VerifyCodeRequest(BaseModel):
    channel: str = Field(..., pattern="^(email|sms)$")
    code: str = Field(..., min_length=6, max_length=64)


class RequestEmailChangeRequest(BaseModel):
    new_email: str

    @field_validator("new_email")
    @classmethod
    def validate_email(cls, v: str) -> str:
        res = normalize_email_address(v)
        assert res is not None
        return res


class ConfirmEmailChangeRequest(BaseModel):
    new_email: str
    code: str = Field(..., min_length=6, max_length=64)

    @field_validator("new_email")
    @classmethod
    def validate_email(cls, v: str) -> str:
        res = normalize_email_address(v)
        assert res is not None
        return res


class RequestPhoneChangeRequest(BaseModel):
    phone_country_code: str | None = Field(default=None, max_length=16)
    new_phone: str

    @model_validator(mode="after")
    def validate_phone(self) -> RequestPhoneChangeRequest:
        parsed = parse_phone_components(
            self.new_phone,
            country_code=self.phone_country_code,
            default_region=None,
        )
        if not parsed:
            raise ValueError("Please enter a valid mobile number.")
        self.new_phone = parsed.e164
        self.phone_country_code = parsed.country_code
        return self


class ConfirmPhoneChangeRequest(BaseModel):
    phone_country_code: str | None = Field(default=None, max_length=16)
    new_phone: str
    code: str = Field(..., min_length=6, max_length=64)

    @model_validator(mode="after")
    def validate_phone(self) -> ConfirmPhoneChangeRequest:
        parsed = parse_phone_components(
            self.new_phone,
            country_code=self.phone_country_code,
            default_region=None,
        )
        if not parsed:
            raise ValueError("Please enter a valid mobile number.")
        self.new_phone = parsed.e164
        self.phone_country_code = parsed.country_code
        return self


class ForgotPasswordRequest(BaseModel):
    identifier: str = Field(..., min_length=3, max_length=255)


class ResetPasswordRequest(BaseModel):
    identifier: str = Field(..., min_length=3, max_length=255)
    code: str = Field(..., min_length=6, max_length=64)
    new_password: str = Field(..., min_length=8, max_length=128)

    @field_validator("new_password")
    @classmethod
    def validate_password(cls, v: str) -> str:
        if len(v) < 8:
            raise ValueError("New password must be at least 8 characters")
        validate_password_byte_length(v, "New password")
        if not _HAS_LETTER.search(v):
            raise ValueError("New password must contain at least one letter")
        if not _HAS_DIGIT.search(v):
            raise ValueError("New password must contain at least one number")
        return v


class VerificationActionResponse(BaseModel):
    status: str = "ok"
    message: str
    expires_in_seconds: int | None = None
    resend_after_seconds: int | None = None
