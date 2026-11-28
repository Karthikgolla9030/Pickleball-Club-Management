"""User schemas — request and response models."""
from __future__ import annotations

import re
from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, computed_field, field_validator

from app.core.identity import normalize_email_address


class UserBase(BaseModel):
    email: str
    full_name: str | None = None

    @field_validator("email")
    @classmethod
    def validate_email(cls, v: str) -> str:
        res = normalize_email_address(v)
        assert res is not None
        return res


class UserResponse(UserBase):
    """Public user response — no password hash ever exposed."""
    id: UUID
    phone_e164: str | None = None
    phone_country_code: str | None = None
    phone_subscriber_number: str | None = None
    is_active: bool
    is_verified: bool
    email_verified: bool = False
    phone_verified: bool = False
    created_at: datetime
    updated_at: datetime

    @computed_field
    @property
    def is_platform_admin(self) -> bool:
        """Dynamically evaluate whether user is an authorized platform administrator."""
        try:
            from app.core.config import get_settings
            owners = {e.lower().strip() for e in get_settings().PLATFORM_OWNER_EMAILS}
            return bool(self.email and self.email.lower().strip() in owners)
        except Exception:
            return False

    model_config = {"from_attributes": True}
