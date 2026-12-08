"""
Aught2 Pickleball — Club Asset & Media Schemas
"""
from __future__ import annotations

from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, Field, field_validator


class ClubBrandingResponse(BaseModel):
    """Current branding state for a club."""
    club_id: UUID
    name: str
    logo_url: str | None = None
    cover_image_url: str | None = None
    owner_banner_url: str | None = None
    default_tournament_banner_url: str | None = None
    default_tournament_round_robin_url: str | None = None
    default_tournament_scramble_url: str | None = None
    default_tournament_pool_play_url: str | None = None
    default_tournament_bracket_url: str | None = None
    default_league_banner_url: str | None = None
    default_event_banner_url: str | None = None
    default_lesson_banner_url: str | None = None

    has_custom_logo: bool = False
    has_custom_cover: bool = False
    has_custom_owner_banner: bool = False
    has_custom_tournament_banner: bool = False
    has_custom_tournament_round_robin: bool = False
    has_custom_tournament_scramble: bool = False
    has_custom_tournament_pool_play: bool = False
    has_custom_tournament_bracket: bool = False
    has_custom_league_banner: bool = False
    has_custom_event_banner: bool = False
    has_custom_lesson_banner: bool = False

    model_config = {"from_attributes": True}


class ClubBrandingUpdateRequest(BaseModel):
    """Payload to update club logo, cover, owner banner, or activity defaults."""
    logo_url: str | None = Field(None, max_length=1000)
    cover_image_url: str | None = Field(None, max_length=1000)
    owner_banner_url: str | None = Field(None, max_length=1000)
    default_tournament_banner_url: str | None = Field(None, max_length=1000)
    default_tournament_round_robin_url: str | None = Field(None, max_length=1000)
    default_tournament_scramble_url: str | None = Field(None, max_length=1000)
    default_tournament_pool_play_url: str | None = Field(None, max_length=1000)
    default_tournament_bracket_url: str | None = Field(None, max_length=1000)
    default_league_banner_url: str | None = Field(None, max_length=1000)
    default_event_banner_url: str | None = Field(None, max_length=1000)
    default_lesson_banner_url: str | None = Field(None, max_length=1000)


VALID_AD_DESTINATION_TYPES = {
    "tournament",
    "league",
    "event",
    "lesson",
    "membership",
    "court_booking",
}
VALID_CLUB_AD_AUDIENCES = {"club_members", "all_players"}


class ClubCarouselSlideResponse(BaseModel):
    """Response schema for a single carousel slide / promotional ad."""
    id: UUID
    club_id: UUID
    title: str | None = None
    subtitle: str | None = None
    tag: str | None = "PICKLEBALL"
    image_url: str
    cta_text: str | None = None
    cta_route: str | None = None
    destination_type: str | None = None
    destination_id: UUID | None = None
    destination_title: str | None = None
    audience_scope: str = "club_members"
    needs_destination_update: bool = False
    destination_available: bool = True
    display_order: int = 0
    is_active: bool = True
    start_date: datetime | None = None
    end_date: datetime | None = None
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}


class ClubCarouselSlideCreateRequest(BaseModel):
    """Payload to create a new promotional ad with structured destination binding."""
    title: str | None = Field(None, max_length=255)
    subtitle: str | None = Field(None, max_length=500)
    tag: str | None = Field("PICKLEBALL", max_length=100)
    image_url: str = Field(..., min_length=1, max_length=1000)
    destination_type: str | None = Field(None, max_length=50)
    destination_id: UUID | None = None
    audience_scope: str = Field("club_members", max_length=50)
    # Legacy optional fields ignored/superseded when structured destination is used
    cta_text: str | None = Field(None, max_length=100)
    cta_route: str | None = Field(None, max_length=255)
    display_order: int = Field(0, ge=0)
    is_active: bool = True
    start_date: datetime | None = None
    end_date: datetime | None = None

    @field_validator("destination_type")
    @classmethod
    def validate_destination_type(cls, v: str | None) -> str | None:
        if v is None:
            return None
        norm = v.strip().lower()
        if norm not in VALID_AD_DESTINATION_TYPES:
            raise ValueError(
                f"Unsupported destination_type '{v}'. Must be one of {sorted(VALID_AD_DESTINATION_TYPES)}"
            )
        return norm

    @field_validator("audience_scope")
    @classmethod
    def validate_audience_scope(cls, v: str) -> str:
        norm = (v or "club_members").strip().lower()
        if norm not in VALID_CLUB_AD_AUDIENCES:
            raise ValueError(
                f"Unsupported audience_scope '{v}'. Must be one of {sorted(VALID_CLUB_AD_AUDIENCES)}"
            )
        return norm


class ClubCarouselSlideUpdateRequest(BaseModel):
    """Payload to update an existing promotional ad."""
    title: str | None = Field(None, max_length=255)
    subtitle: str | None = Field(None, max_length=500)
    tag: str | None = Field(None, max_length=100)
    image_url: str | None = Field(None, min_length=1, max_length=1000)
    destination_type: str | None = Field(None, max_length=50)
    destination_id: UUID | None = None
    audience_scope: str | None = Field(None, max_length=50)
    cta_text: str | None = Field(None, max_length=100)
    cta_route: str | None = Field(None, max_length=255)
    display_order: int | None = Field(None, ge=0)
    is_active: bool | None = None
    start_date: datetime | None = None
    end_date: datetime | None = None

    @field_validator("destination_type")
    @classmethod
    def validate_destination_type(cls, v: str | None) -> str | None:
        if v is None:
            return None
        norm = v.strip().lower()
        if norm not in VALID_AD_DESTINATION_TYPES:
            raise ValueError(
                f"Unsupported destination_type '{v}'. Must be one of {sorted(VALID_AD_DESTINATION_TYPES)}"
            )
        return norm

    @field_validator("audience_scope")
    @classmethod
    def validate_audience_scope(cls, v: str | None) -> str | None:
        if v is None:
            return None
        norm = v.strip().lower()
        if norm not in VALID_CLUB_AD_AUDIENCES:
            raise ValueError(
                f"Unsupported audience_scope '{v}'. Must be one of {sorted(VALID_CLUB_AD_AUDIENCES)}"
            )
        return norm


class AdDestinationOptionResponse(BaseModel):
    """Eligible club-owned record selectable as a promotional ad destination."""
    id: UUID | None = None
    destination_type: str
    title: str
    subtitle: str | None = None
    status_label: str | None = None
    is_available: bool = True


class ResolvedAdDestinationResponse(BaseModel):
    """Verified click-time destination resolution response."""
    ad_id: UUID
    valid: bool
    reason: str | None = None
    club_id: UUID | None = None
    club_name: str | None = None
    is_global: bool = False
    destination_type: str | None = None
    destination_id: UUID | None = None
    destination_title: str | None = None
    target_route: str | None = None
    target_params: dict[str, str] = Field(default_factory=dict)


class UniversalPromotionalAdResponse(BaseModel):
    """Response schema for an eligible promotional ad shown in Player App Home."""
    id: UUID
    club_id: UUID | None = None
    club_name: str | None = None
    club_logo_url: str | None = None
    is_global: bool = False
    title: str | None = None
    subtitle: str | None = None
    tag: str | None = None
    image_url: str
    cta_text: str | None = None
    cta_route: str | None = None
    destination_type: str | None = None
    destination_id: UUID | None = None
    destination_title: str | None = None
    audience_scope: str = "club_members"
    needs_destination_update: bool = False
    destination_available: bool = True
    display_order: int = 0
    is_active: bool = True
    start_date: datetime | None = None
    end_date: datetime | None = None
    created_at: datetime

    model_config = {"from_attributes": True}


VALID_GLOBAL_AD_AUDIENCES = {"all_players"}


class PlatformPromotionalAdCreateRequest(BaseModel):
    """Payload to create a Platform-Admin global promotional ad."""
    title: str | None = Field(None, max_length=255)
    subtitle: str | None = Field(None, max_length=500)
    tag: str | None = Field("ANNOUNCEMENT", max_length=100)
    image_url: str = Field(..., min_length=1, max_length=1000)
    cta_text: str | None = Field("Explore Now", max_length=100)
    cta_route: str | None = Field(None, max_length=255)
    target_audience: str = Field("all_players", max_length=50)
    display_order: int = Field(0, ge=0)
    is_active: bool = True
    start_date: datetime | None = None
    end_date: datetime | None = None

    @field_validator("target_audience")
    @classmethod
    def validate_target_audience(cls, v: str) -> str:
        norm = (v or "").strip().lower()
        if norm not in VALID_GLOBAL_AD_AUDIENCES:
            raise ValueError(f"Unsupported target_audience '{v}'. Must be one of {sorted(VALID_GLOBAL_AD_AUDIENCES)}")
        return norm


class PlatformPromotionalAdUpdateRequest(BaseModel):
    """Payload to update a Platform-Admin global promotional ad."""
    title: str | None = Field(None, max_length=255)
    subtitle: str | None = Field(None, max_length=500)
    tag: str | None = Field(None, max_length=100)
    image_url: str | None = Field(None, min_length=1, max_length=1000)
    cta_text: str | None = Field(None, max_length=100)
    cta_route: str | None = Field(None, max_length=255)
    target_audience: str | None = Field(None, max_length=50)
    display_order: int | None = Field(None, ge=0)
    is_active: bool | None = None
    start_date: datetime | None = None
    end_date: datetime | None = None

    @field_validator("target_audience")
    @classmethod
    def validate_target_audience(cls, v: str | None) -> str | None:
        if v is None:
            return None
        norm = v.strip().lower()
        if norm not in VALID_GLOBAL_AD_AUDIENCES:
            raise ValueError(f"Unsupported target_audience '{v}'. Must be one of {sorted(VALID_GLOBAL_AD_AUDIENCES)}")
        return norm


class PlatformPromotionalAdResponse(BaseModel):
    """Response schema for a Platform-Admin global promotional ad."""
    id: UUID
    title: str | None = None
    subtitle: str | None = None
    tag: str | None = None
    image_url: str
    cta_text: str | None = None
    cta_route: str | None = None
    target_audience: str = "all_players"
    display_order: int = 0
    is_active: bool = True
    start_date: datetime | None = None
    end_date: datetime | None = None
    created_by_id: UUID | None = None
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}


class ReorderSlidesRequest(BaseModel):
    """Payload to reorder carousel slides."""
    slide_ids: list[UUID]


class MediaUploadResponse(BaseModel):
    """Response returned upon successful file upload."""
    asset_id: UUID
    public_url: str
    asset_type: str
    width: int | None = None
    height: int | None = None
    file_size_bytes: int | None = None


class EntityImageUpdateRequest(BaseModel):
    """Payload to update or reset an entity-specific image (tournament, league, event, court, lesson)."""
    image_url: str | None = Field(None, max_length=1000)
