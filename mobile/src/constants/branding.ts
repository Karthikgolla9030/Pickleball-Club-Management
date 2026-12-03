/**
 * Centralized Product Branding Configuration
 *
 * Single source of truth for user-facing product naming across the application.
 */

export const PRODUCT_NAME = 'Pickleball';
export const PRODUCT_FULL_TITLE = `${PRODUCT_NAME} Club Management`;

const LEGACY_BRAND_REGEX = /(?:aught\s*2\s*pickleball|aught2pickleball|\baught\s*2\b)/gi;

/**
 * Normalizes any legacy product-name variants in application-owned copy or
 * cached/backend text to the canonical PRODUCT_NAME without modifying club or
 * user names.
 */
export function sanitizeProductBranding(text?: string | null): string {
  if (!text) return '';
  return text.replace(LEGACY_BRAND_REGEX, PRODUCT_NAME);
}
