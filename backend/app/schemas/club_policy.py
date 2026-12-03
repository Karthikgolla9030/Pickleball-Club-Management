"""
Pydantic Schemas for Club-Specific Policies, Immutable Versions, and Player Acceptances.
"""
from __future__ import annotations

from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, Field, field_validator, model_validator

from app.models.club_policy import (
    CLUB_POLICY_CATEGORY_LABELS,
    ClubPolicyActivity,
    ClubPolicyCategory,
    ClubPolicyVersionStatus,
)

ALLOWED_CATEGORIES = {c.value for c in ClubPolicyCategory}
ALLOWED_ACTIVITIES = {a.value for a in ClubPolicyActivity}
ALLOWED_VERSION_STATUSES = {s.value for s in ClubPolicyVersionStatus}


def _clean_activities(values: list[str] | None) -> list[str]:
    if not values:
        return []
    cleaned: list[str] = []
    for item in values:
        v = str(item).strip().lower()
        if v not in ALLOWED_ACTIVITIES:
            raise ValueError(
                f"Invalid activity '{v}'. Allowed activities: {sorted(ALLOWED_ACTIVITIES)}"
            )
        if v not in cleaned:
            cleaned.append(v)
    return cleaned


class ClubPolicyCreateRequest(BaseModel):
    category: str = Field(..., min_length=1, max_length=64)
    custom_category_name: str | None = Field(default=None, max_length=120)
    title: str = Field(..., min_length=2, max_length=255)
    short_description: str | None = Field(default=None, max_length=500)
    content: str = Field(..., min_length=1)
    applicable_activities: list[str] = Field(default_factory=list)
    show_on_club_profile: bool = True
    is_mandatory: bool = True
    requires_renewed_acceptance: bool = True
    effective_date: datetime | None = None
    change_summary: str | None = Field(default=None, max_length=500)
    version_label: str | None = Field(default=None, max_length=32)
    publish_immediately: bool = False

    @field_validator("category")
    @classmethod
    def validate_category(cls, v: str) -> str:
        val = v.strip().lower()
        if val not in ALLOWED_CATEGORIES:
            raise ValueError(
                f"Invalid category '{val}'. Allowed categories: {sorted(ALLOWED_CATEGORIES)}"
            )
        return val

    @field_validator("title", "content")
    @classmethod
    def strip_required_text(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Field cannot be empty or whitespace only")
        return cleaned

    @field_validator("custom_category_name", "short_description", "change_summary", "version_label")
    @classmethod
    def strip_optional_text(cls, v: str | None) -> str | None:
        if v is None:
            return None
        cleaned = v.strip()
        return cleaned or None

    @field_validator("applicable_activities")
    @classmethod
    def validate_activities(cls, v: list[str]) -> list[str]:
        return _clean_activities(v)

    @model_validator(mode="after")
    def validate_custom_category(self) -> ClubPolicyCreateRequest:
        if self.category == ClubPolicyCategory.CUSTOM.value and not self.custom_category_name:
            self.custom_category_name = "Custom Policy"
        if not self.applicable_activities and not self.show_on_club_profile:
            raise ValueError(
                "Policy must apply to at least one activity or be visible on the club profile."
            )
        return self


class ClubPolicyUpdateRequest(BaseModel):
    category: str | None = Field(default=None, min_length=1, max_length=64)
    custom_category_name: str | None = Field(default=None, max_length=120)
    title: str | None = Field(default=None, min_length=2, max_length=255)
    short_description: str | None = Field(default=None, max_length=500)
    content: str | None = Field(default=None, min_length=1)
    applicable_activities: list[str] | None = None
    show_on_club_profile: bool | None = None
    is_mandatory: bool | None = None
    requires_renewed_acceptance: bool | None = None
    effective_date: datetime | None = None
    change_summary: str | None = Field(default=None, max_length=500)
    version_label: str | None = Field(default=None, max_length=32)

    @field_validator("category")
    @classmethod
    def validate_category(cls, v: str | None) -> str | None:
        if v is None:
            return None
        val = v.strip().lower()
        if val not in ALLOWED_CATEGORIES:
            raise ValueError(f"Invalid category '{val}'.")
        return val

    @field_validator("title", "content")
    @classmethod
    def strip_text(cls, v: str | None) -> str | None:
        if v is None:
            return None
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Field cannot be empty or whitespace only")
        return cleaned

    @field_validator("custom_category_name", "short_description", "change_summary", "version_label")
    @classmethod
    def strip_optional_text(cls, v: str | None) -> str | None:
        if v is None:
            return None
        cleaned = v.strip()
        return cleaned or None

    @field_validator("applicable_activities")
    @classmethod
    def validate_activities(cls, v: list[str] | None) -> list[str] | None:
        if v is None:
            return None
        return _clean_activities(v)


class ClubPolicyPublishRequest(BaseModel):
    version_id: UUID | None = None
    effective_date: datetime | None = None
    requires_renewed_acceptance: bool | None = None
    change_summary: str | None = Field(default=None, max_length=500)


class ClubPolicyVersionResponse(BaseModel):
    id: UUID
    policy_id: UUID
    club_id: UUID
    version_number: int
    version_label: str
    category: str
    category_label: str
    custom_category_name: str | None = None
    title: str
    short_description: str | None = None
    content: str
    applicable_activities: list[str]
    show_on_club_profile: bool
    is_mandatory: bool
    requires_renewed_acceptance: bool
    change_summary: str | None = None
    effective_date: datetime | None = None
    status: str
    published_at: datetime | None = None
    archived_at: datetime | None = None
    created_by_user_id: UUID | None = None
    published_by_user_id: UUID | None = None
    created_at: datetime
    updated_at: datetime


class ClubPolicyResponse(BaseModel):
    id: UUID
    club_id: UUID
    category: str
    category_label: str
    custom_category_name: str | None = None
    title: str
    short_description: str | None = None
    applicable_activities: list[str]
    show_on_club_profile: bool
    is_mandatory: bool
    status: str
    has_unpublished_draft: bool
    current_published_version_id: UUID | None = None
    current_published_version: ClubPolicyVersionResponse | None = None
    latest_draft_version: ClubPolicyVersionResponse | None = None
    latest_version: ClubPolicyVersionResponse | None = None
    version_count: int = 0
    acceptance_count: int = 0
    is_archived: bool
    archived_at: datetime | None = None
    created_at: datetime
    updated_at: datetime


class ClubPolicyDetailResponse(ClubPolicyResponse):
    versions: list[ClubPolicyVersionResponse] = Field(default_factory=list)


class ClubPolicyListResponse(BaseModel):
    items: list[ClubPolicyResponse]
    total: int


class PlayerClubPolicyItem(BaseModel):
    policy_id: UUID
    version_id: UUID
    club_id: UUID
    category: str
    category_label: str
    custom_category_name: str | None = None
    title: str
    short_description: str | None = None
    content: str
    version_number: int
    version_label: str
    applicable_activities: list[str]
    show_on_club_profile: bool
    is_mandatory: bool
    requires_renewed_acceptance: bool
    change_summary: str | None = None
    effective_date: datetime | None = None
    published_at: datetime | None = None

    player_has_accepted_current_version: bool = False
    player_has_accepted_any_version: bool = False
    player_last_accepted_version_id: UUID | None = None
    player_last_accepted_version_label: str | None = None
    player_last_accepted_at: datetime | None = None
    requires_player_acceptance_now: bool = False
    has_unaccepted_update: bool = False


class PlayerClubPolicyListResponse(BaseModel):
    items: list[PlayerClubPolicyItem]
    total: int
    mandatory_pending_count: int = 0


class ClubPolicyAcceptItemRequest(BaseModel):
    policy_id: UUID | None = None
    policy_version_id: UUID


class ClubPolicyAcceptBatchRequest(BaseModel):
    transaction_type: str = Field(default="general", min_length=1, max_length=64)
    transaction_id: UUID | None = None
    transaction_reference: str | None = Field(default=None, max_length=128)
    acceptances: list[ClubPolicyAcceptItemRequest] = Field(..., min_length=1)

    @field_validator("transaction_type")
    @classmethod
    def clean_tx_type(cls, v: str) -> str:
        return v.strip().lower()


class ClubPolicyAcceptanceResponse(BaseModel):
    id: UUID
    club_id: UUID
    policy_id: UUID
    policy_version_id: UUID
    user_id: UUID
    transaction_type: str
    transaction_id: UUID | None = None
    transaction_reference: str | None = None
    policy_title_snapshot: str
    version_label_snapshot: str
    accepted_at: datetime


def get_category_label(category: str, custom_category_name: str | None = None) -> str:
    if category == ClubPolicyCategory.CUSTOM.value and custom_category_name:
        return custom_category_name
    return CLUB_POLICY_CATEGORY_LABELS.get(category, "Custom Policy")
