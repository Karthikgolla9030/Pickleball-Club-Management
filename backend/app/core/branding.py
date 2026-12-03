"""
Centralized Product Branding Configuration.

Single source of truth for application-wide product naming across API responses,
default legal documents, help content, and platform configuration.
"""
from __future__ import annotations

import re

PRODUCT_NAME = "Pickleball"
PRODUCT_API_NAME = f"{PRODUCT_NAME} API"
PRODUCT_CLUB_MANAGEMENT_NAME = f"{PRODUCT_NAME} Club Management"

_LEGACY_BRAND_PATTERN = re.compile(
    r"(?:aught\s*2\s*pickleball|aught2pickleball|\baught\s*2\b)",
    re.IGNORECASE,
)


def normalize_product_name(text: str | None) -> str:
    """Replace outdated product branding in application-owned content with PRODUCT_NAME."""
    if not text:
        return ""
    return _LEGACY_BRAND_PATTERN.sub(PRODUCT_NAME, text)
