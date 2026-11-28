"""
Player Profile schemas.
Used for player identity and profile creation/updates.
"""
from __future__ import annotations

from datetime import date, datetime
from uuid import UUID

from pydantic import BaseModel, field_validator, model_validator

from app.core.phone import normalize_phone_number, parse_phone_components

PLAY_STYLE_OPTIONS = ("Recreational", "Competitive", "Intermediate", "Advanced")
PREFERRED_FORMAT_OPTIONS = ("Doubles", "Singles", "Mixed Doubles", "All Formats")
DOMINANT_HAND_OPTIONS = ("Right-handed", "Left-handed", "Ambidextrous")
GENDER_OPTIONS = ("Male", "Female", "Other")


def calculate_age_from_dob(dob: date | None, today: date | None = None) -> int | None:
    """Compute exact age in full years from date_of_birth."""
    if dob is None:
        return None
    ref = today or date.today()
    years = ref.year - dob.year - ((ref.month, ref.day) < (dob.month, dob.day))
    return max(0, years)


def build_player_registration_snapshot(
    user: object | None,
    profile: object | None,
    *,
    full_name: str | None = None,
    display_name: str | None = None,
    email: str | None = None,
    phone_country_code: str | None = None,
    phone: str | None = None,
    gender: str | None = None,
    age: int | None = None,
    skill_rating: float | None = None,
) -> dict:
    """Build an immutable point-in-time registration snapshot from authoritative profile & payload data."""
    p_first = getattr(profile, "first_name", None) if profile else None
    p_last = getattr(profile, "last_name", None) if profile else None
    p_display = getattr(profile, "display_name", None) if profile else None
    p_dob = getattr(profile, "date_of_birth", None) if profile else None
    p_cc = getattr(profile, "phone_country_code", None) if profile else None
    p_phone = getattr(profile, "phone", None) if profile else None
    p_gender = getattr(profile, "gender", None) if profile else None
    p_skill = getattr(profile, "skill_rating", None) if profile else None
    p_style = getattr(profile, "play_style", None) if profile else None
    p_format = getattr(profile, "preferred_format", None) if profile else None
    p_hand = getattr(profile, "dominant_hand", None) if profile else None
    u_full = getattr(user, "full_name", None) if user else None
    u_email = getattr(user, "email", None) if user else None

    resolved_full = (
        full_name
        or u_full
        or (" ".join([p for p in (p_first, p_last) if p]).strip() or None)
        or p_display
    )
    resolved_age = calculate_age_from_dob(p_dob) if p_dob is not None else age
    resolved_skill = float(skill_rating) if skill_rating is not None else (float(p_skill) if p_skill is not None else None)
    return {
        "full_name": resolved_full,
        "display_name": display_name or p_display,
        "first_name": p_first,
        "last_name": p_last,
        "email": email or u_email,
        "phone_country_code": phone_country_code or p_cc,
        "phone": phone or p_phone,
        "date_of_birth": p_dob.isoformat() if p_dob is not None else None,
        "age": resolved_age,
        "gender": gender or p_gender,
        "skill_rating": resolved_skill,
        "play_style": p_style,
        "preferred_format": p_format,
        "dominant_hand": p_hand,
    }


def _match_canonical_option(value: str | None, allowed: tuple[str, ...], field_label: str) -> str | None:
    if value is None:
        return None
    cleaned = value.strip()
    if not cleaned:
        return None
    lowered = cleaned.lower()
    for opt in allowed:
        if opt.lower() == lowered:
            return opt
    raise ValueError(f"{field_label} must be one of: {', '.join(allowed)}")


class PlayerProfileValidatorsMixin:
    @field_validator("first_name", "last_name", "full_name", "bio", "phone_country_code", mode="before", check_fields=False)
    @classmethod
    def clean_optional_strings(cls, v: str | None) -> str | None:
        if v is not None and isinstance(v, str):
            cleaned = v.strip()
            return cleaned if cleaned else None
        return v

    @field_validator("gender", mode="before", check_fields=False)
    @classmethod
    def validate_and_clean_gender(cls, v: str | None) -> str | None:
        if v is None:
            return None
        if not isinstance(v, str):
            return v
        cleaned = v.strip()
        if not cleaned:
            return None
        return _match_canonical_option(cleaned, GENDER_OPTIONS, "gender")

    @field_validator("play_style", mode="before", check_fields=False)
    @classmethod
    def validate_play_style(cls, v: str | None) -> str | None:
        return _match_canonical_option(v, PLAY_STYLE_OPTIONS, "play_style")

    @field_validator("preferred_format", mode="before", check_fields=False)
    @classmethod
    def validate_preferred_format(cls, v: str | None) -> str | None:
        return _match_canonical_option(v, PREFERRED_FORMAT_OPTIONS, "preferred_format")

    @field_validator("dominant_hand", mode="before", check_fields=False)
    @classmethod
    def validate_dominant_hand(cls, v: str | None) -> str | None:
        return _match_canonical_option(v, DOMINANT_HAND_OPTIONS, "dominant_hand")

    @field_validator("skill_rating", check_fields=False)
    @classmethod
    def validate_skill_rating(cls, v: float | None) -> float | None:
        if v is None:
            return None
        if v < 1.0 or v > 7.0:
            raise ValueError("skill_rating must be between 1.0 and 7.0")
        return round(float(v), 2)

    @field_validator("phone", mode="before", check_fields=False)
    @classmethod
    def clean_phone_input(cls, v: str | None) -> str | None:
        if v is None:
            return None
        if isinstance(v, str):
            cleaned = v.strip()
            return cleaned if cleaned else None
        return v

    @model_validator(mode="after")
    def validate_and_normalize_phone_with_country(self):
        raw_phone = getattr(self, "phone", None)
        if not raw_phone:
            return self
        cc = getattr(self, "phone_country_code", None)
        # Allow explicit E.164 (+...), explicit country_code, or legacy parenthesized US national format
        default_reg = "US" if (not cc and isinstance(raw_phone, str) and raw_phone.strip().startswith("(")) else None
        parsed = parse_phone_components(
            raw_phone,
            country_code=cc,
            default_region=default_reg,
        )
        if parsed:
            self.phone = parsed.e164
            self.phone_country_code = parsed.country_code
        return self

    @field_validator("date_of_birth", check_fields=False)
    @classmethod
    def validate_date_of_birth(cls, v: date | None) -> date | None:
        if v is not None and v > date.today():
            raise ValueError("date_of_birth cannot be in the future")
        return v

    @field_validator("profile_image_url", check_fields=False)
    @classmethod
    def validate_profile_image_url(cls, v: str | None) -> str | None:
        if v is not None:
            cleaned = v.strip()
            if not cleaned:
                return ""
            if not (
                cleaned.startswith("http://")
                or cleaned.startswith("https://")
                or cleaned.startswith("/uploads/")
                or cleaned.startswith("data:image/")
            ):
                raise ValueError("profile_image_url must start with http://, https://, /uploads/, or data:image/")
            return cleaned
        return v


class PlayerProfileBase(BaseModel, PlayerProfileValidatorsMixin):
    display_name: str | None = None
    first_name: str | None = None
    last_name: str | None = None
    full_name: str | None = None
    phone_country_code: str | None = None
    phone: str | None = None
    date_of_birth: date | None = None
    gender: str | None = None
    profile_image_url: str | None = None
    bio: str | None = None
    play_style: str | None = None
    preferred_format: str | None = None
    dominant_hand: str | None = None
    skill_rating: float | None = None

    @field_validator("display_name")
    @classmethod
    def validate_display_name(cls, v: str | None) -> str | None:
        if v is not None:
            cleaned = v.strip()
            if not cleaned:
                raise ValueError("display_name cannot be empty")
            return cleaned
        return v


class PlayerProfileCreate(PlayerProfileBase):
    pass


class PlayerProfileUpdate(BaseModel, PlayerProfileValidatorsMixin):
    display_name: str | None = None
    first_name: str | None = None
    last_name: str | None = None
    full_name: str | None = None
    phone_country_code: str | None = None
    phone: str | None = None
    date_of_birth: date | None = None
    gender: str | None = None
    profile_image_url: str | None = None
    bio: str | None = None
    play_style: str | None = None
    preferred_format: str | None = None
    dominant_hand: str | None = None
    skill_rating: float | None = None

    @field_validator("display_name")
    @classmethod
    def validate_display_name_optional(cls, v: str | None) -> str | None:
        if v is not None:
            cleaned = v.strip()
            if not cleaned:
                raise ValueError("display_name cannot be empty")
            return cleaned
        return v


class PlayerProfileResponse(BaseModel):
    id: UUID
    user_id: UUID
    display_name: str | None = None
    first_name: str | None = None
    last_name: str | None = None
    full_name: str | None = None
    email: str | None = None
    phone_country_code: str | None = None
    phone: str | None = None
    date_of_birth: date | None = None
    age: int | None = None
    gender: str | None = None
    profile_image_url: str | None = None
    bio: str | None = None
    play_style: str | None = None
    preferred_format: str | None = None
    dominant_hand: str | None = None
    skill_rating: float | None = None
    personal_info_saved: bool = False
    playing_details_saved: bool = False
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}
