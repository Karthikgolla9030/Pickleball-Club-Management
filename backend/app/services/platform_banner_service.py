"""
Aught2 Pickleball — Global Platform Banner Service

Provides management for:
- 'owner_home': Platform Admin welcome/hero banner on Club Owner Dashboard
- 'player_home': Platform Admin welcome/hero banner on Player App Home

Security:
- All mutations strictly require Platform Owner authorization.
- Public/player read endpoints return sanitized, active banners with fallback support.
- Media upload routes through MediaStorageService with Pillow magic-bytes and EXIF stripping.
"""
from __future__ import annotations

import logging
from uuid import UUID

from fastapi import HTTPException, UploadFile, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.branding import PRODUCT_NAME
from app.models.platform_banner import PlatformBanner
from app.schemas.platform_banner import (
    PlatformBannerResponse,
    PlatformBannerUpdateRequest,
)
from app.services.media_storage_service import MediaStorageService

logger = logging.getLogger(__name__)

SUPPORTED_BANNER_TYPES = {
    "owner_home",
    "player_home",
    "default_tournament_banner",
    "default_tournament_round_robin",
    "default_tournament_scramble",
    "default_tournament_pool_play",
    "default_tournament_bracket",
    "default_event_banner",
    "default_lesson_banner",
    "default_league_banner",
}

DEFAULT_BANNER_CONFIGS = {
    "owner_home": {
        "title": "Welcome to Pickleball",
        "subtitle": "Great courts. Active members. A healthier, happier community.",
        "cta_text": "Book a Court",
        "cta_destination": "/(club)/bookings",
    },
    "player_home": {
        "title": "Welcome to Pickleball",
        "subtitle": "Ready to play, compete and make the most of your game?",
        "cta_text": "Find a Court",
        "cta_destination": "/(player)/book-court-club",
    },
    "default_tournament_banner": {
        "title": "Tournaments",
        "subtitle": "Official tournament competitions and championships",
        "cta_text": "Explore Tournaments",
        "cta_destination": "/(player)/tournaments",
    },
    "default_tournament_round_robin": {
        "title": "Round Robin Tournament",
        "subtitle": "Official Round Robin Competition",
        "cta_text": "Explore Tournaments",
        "cta_destination": "/(player)/tournaments",
    },
    "default_tournament_scramble": {
        "title": "Scramble Tournament",
        "subtitle": "Official Scramble Competition",
        "cta_text": "Explore Tournaments",
        "cta_destination": "/(player)/tournaments",
    },
    "default_tournament_pool_play": {
        "title": "Pool Play Tournament",
        "subtitle": "Official Pool Play Competition",
        "cta_text": "Explore Tournaments",
        "cta_destination": "/(player)/tournaments",
    },
    "default_tournament_bracket": {
        "title": "Bracket Tournament",
        "subtitle": "Single and Double Elimination",
        "cta_text": "Explore Tournaments",
        "cta_destination": "/(player)/tournaments",
    },
    "default_event_banner": {
        "title": "Club Event",
        "subtitle": "Socials, clinics, and community events",
        "cta_text": "View Events",
        "cta_destination": "/(player)/events",
    },
    "default_lesson_banner": {
        "title": "Lessons & Coaching",
        "subtitle": "Group clinics and private coaching sessions",
        "cta_text": "Find Lessons",
        "cta_destination": "/(player)/lessons",
    },
    "default_league_banner": {
        "title": "League Competition",
        "subtitle": "Competitive league seasons and ladders",
        "cta_text": "Join League",
        "cta_destination": "/(player)/leagues",
    },
}

BUILTIN_BANNER_URLS: dict[str, str] = {
    "default_tournament_banner": "/uploads/defaults/tournaments/hero_discover_banner.jpg",
    "default_tournament_round_robin": "/uploads/defaults/tournaments/card_round_robin.jpg",
    "default_tournament_scramble": "/uploads/defaults/tournaments/banner2.jpg",
    "default_tournament_pool_play": "/uploads/defaults/tournaments/card_pool_play.jpg",
    "default_tournament_bracket": "/uploads/defaults/tournaments/card_bracket.jpg",
    "default_event_banner": "/uploads/defaults/events/hero_events_photo.jpg",
    "default_lesson_banner": "/uploads/defaults/lessons/hero_lessons_photo.jpg",
    "default_league_banner": "/uploads/defaults/leagues/hero_banner.jpg",
}

_PLATFORM_DEFAULTS_CACHE: dict[str, str | None] = {}


def get_cached_platform_defaults() -> dict[str, str | None]:
    global _PLATFORM_DEFAULTS_CACHE
    if not _PLATFORM_DEFAULTS_CACHE:
        _PLATFORM_DEFAULTS_CACHE = dict(BUILTIN_BANNER_URLS)
    return _PLATFORM_DEFAULTS_CACHE


def update_cached_platform_default(banner_type: str, image_url: str | None) -> None:
    global _PLATFORM_DEFAULTS_CACHE
    clean_type = banner_type.lower().strip()
    resolved = image_url if (image_url and image_url.strip()) else BUILTIN_BANNER_URLS.get(clean_type)
    _PLATFORM_DEFAULTS_CACHE[clean_type] = resolved


def resolve_platform_default(banner_type: str) -> str | None:
    cache = get_cached_platform_defaults()
    clean_type = banner_type.lower().strip()
    return cache.get(clean_type) or BUILTIN_BANNER_URLS.get(clean_type)


class PlatformBannerService:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db
        self.storage = MediaStorageService(db)

    async def get_or_create_banner(self, banner_type: str) -> PlatformBanner:
        """Fetch banner record by type, or create default uncustomized entry."""
        clean_type = banner_type.lower().strip()
        if clean_type not in SUPPORTED_BANNER_TYPES:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Invalid banner type '{banner_type}'. Supported: {', '.join(sorted(SUPPORTED_BANNER_TYPES))}",
            )

        stmt = select(PlatformBanner).where(PlatformBanner.banner_type == clean_type)
        res = await self.db.execute(stmt)
        banner = res.scalar_one_or_none()
        from app.services.platform_settings_service import PlatformSettingsService
        try:
            setting = await PlatformSettingsService(self.db).get_or_create_settings()
            p_name = setting.platform_name
        except Exception:
            p_name = PRODUCT_NAME

        if not banner:
            defaults = DEFAULT_BANNER_CONFIGS.get(clean_type, {})
            title = f"Welcome to {p_name}" if clean_type in ("owner_home", "player_home") else defaults.get("title")
            banner = PlatformBanner(
                banner_type=clean_type,
                image_url=None,
                title=title,
                subtitle=defaults.get("subtitle"),
                cta_text=defaults.get("cta_text"),
                cta_destination=defaults.get("cta_destination"),
                is_active=True,
            )
            self.db.add(banner)
            await self.db.commit()
            await self.db.refresh(banner)
        elif clean_type in ("owner_home", "player_home") and banner.title and "Aught2" in banner.title:
            banner.title = f"Welcome to {p_name}"
            await self.db.commit()
            await self.db.refresh(banner)
        return banner

    async def _to_banner_response(self, banner: PlatformBanner) -> PlatformBannerResponse:
        from app.services.platform_settings_service import PlatformSettingsService
        try:
            setting = await PlatformSettingsService(self.db).get_or_create_settings()
            p_name = setting.platform_name
        except Exception:
            p_name = PRODUCT_NAME
        resp = PlatformBannerResponse.model_validate(banner)
        resp.platform_name = p_name
        builtin_url = BUILTIN_BANNER_URLS.get(banner.banner_type)
        resp.default_image_url = builtin_url
        resp.resolved_image_url = banner.image_url.strip() if (banner.image_url and banner.image_url.strip()) else builtin_url
        if banner.banner_type in ("owner_home", "player_home"):
            if not resp.title or "Aught2" in resp.title or resp.title.startswith("Welcome to "):
                resp.title = f"Welcome to {p_name}"
        return resp

    async def get_all_banners(self) -> dict[str, PlatformBannerResponse]:
        """Fetch all platform banners keyed by banner_type."""
        stmt = select(PlatformBanner)
        res = await self.db.execute(stmt)
        banners = list(res.scalars().all())

        # Ensure all supported banner types exist in output
        existing_types = {b.banner_type: b for b in banners}
        result: dict[str, PlatformBannerResponse] = {}
        for b_type in sorted(SUPPORTED_BANNER_TYPES):
            if b_type in existing_types:
                banner_resp = await self._to_banner_response(existing_types[b_type])
            else:
                banner = await self.get_or_create_banner(b_type)
                banner_resp = await self._to_banner_response(banner)
            result[b_type] = banner_resp
            update_cached_platform_default(b_type, banner_resp.resolved_image_url)

        return result

    async def get_banner(self, banner_type: str) -> PlatformBannerResponse:
        """Fetch a single platform banner."""
        banner = await self.get_or_create_banner(banner_type)
        resp = await self._to_banner_response(banner)
        update_cached_platform_default(banner_type, resp.resolved_image_url)
        return resp

    async def update_banner(
        self,
        banner_type: str,
        payload: PlatformBannerUpdateRequest,
        admin_user_id: UUID | None = None,
    ) -> PlatformBannerResponse:
        """Update banner text, image_url, CTA, and active status."""
        banner = await self.get_or_create_banner(banner_type)

        update_data = payload.model_dump(exclude_unset=True)
        for field, val in update_data.items():
            setattr(banner, field, val)

        if admin_user_id:
            banner.updated_by_id = admin_user_id

        await self.db.commit()
        await self.db.refresh(banner)
        resp = await self._to_banner_response(banner)
        update_cached_platform_default(banner_type, resp.resolved_image_url)
        return resp

    async def upload_banner_image(
        self,
        banner_type: str,
        file: UploadFile,
        admin_user_id: UUID | None = None,
    ) -> PlatformBannerResponse:
        """Upload and process image via MediaStorageService, updating banner image_url."""
        banner = await self.get_or_create_banner(banner_type)

        content = await file.read()
        public_url, _ = await self.storage.store_image(
            raw_bytes=content,
            category="platform_banners",
            club_id=None,
            uploaded_by_user_id=admin_user_id,
            asset_type=f"platform_banner_{banner.banner_type}",
            original_filename=file.filename,
        )

        banner.image_url = public_url
        if admin_user_id:
            banner.updated_by_id = admin_user_id

        await self.db.commit()
        await self.db.refresh(banner)
        resp = await self._to_banner_response(banner)
        update_cached_platform_default(banner_type, resp.resolved_image_url)
        return resp

    async def reset_banner(
        self,
        banner_type: str,
        admin_user_id: UUID | None = None,
    ) -> PlatformBannerResponse:
        """Reset banner back to platform default (null image, restoring builtin fallback)."""
        banner = await self.get_or_create_banner(banner_type)
        defaults = DEFAULT_BANNER_CONFIGS.get(banner.banner_type, {})

        banner.image_url = None
        from app.services.platform_settings_service import PlatformSettingsService
        try:
            setting = await PlatformSettingsService(self.db).get_or_create_settings()
            p_name = setting.platform_name
        except Exception:
            p_name = PRODUCT_NAME

        if banner.banner_type in ("owner_home", "player_home"):
            banner.title = f"Welcome to {p_name}"
        else:
            banner.title = defaults.get("title")
        banner.subtitle = defaults.get("subtitle")
        banner.cta_text = defaults.get("cta_text")
        banner.cta_destination = defaults.get("cta_destination")
        banner.is_active = True
        if admin_user_id:
            banner.updated_by_id = admin_user_id

        await self.db.commit()
        await self.db.refresh(banner)
        resp = await self._to_banner_response(banner)
        update_cached_platform_default(banner_type, None)
        return resp
