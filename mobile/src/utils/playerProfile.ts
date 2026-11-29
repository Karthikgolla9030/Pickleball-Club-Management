/**
 * Centralized Player Profile utilities, option constants, DOB->Age calculation,
 * phone country code extraction, and completion-state helpers.
 *
 * Single source of truth used across Signup, Profile, and all Registration Flows.
 */

import { parsePhoneNumberFromString } from 'libphonenumber-js';
import type { PlayerProfile } from '@/types';

export const GENDER_OPTIONS = ['Male', 'Female', 'Other'] as const;
export type PlayerGenderOption = (typeof GENDER_OPTIONS)[number];

export const PLAY_STYLE_OPTIONS = [
  'Recreational',
  'Competitive',
  'Intermediate',
  'Advanced',
] as const;
export type PlayStyleOption = (typeof PLAY_STYLE_OPTIONS)[number];

export const PREFERRED_FORMAT_OPTIONS = [
  'Doubles',
  'Singles',
  'Mixed Doubles',
  'All Formats',
] as const;
export type PreferredFormatOption = (typeof PREFERRED_FORMAT_OPTIONS)[number];

export const DOMINANT_HAND_OPTIONS = [
  'Right-handed',
  'Left-handed',
  'Ambidextrous',
] as const;
export type DominantHandOption = (typeof DOMINANT_HAND_OPTIONS)[number];

/** Numerical pickleball skill ratings (2.0 - 5.0), aligned with tournament division limits. */
export const PLAYER_SKILL_RATING_OPTIONS = [
  '2.0',
  '2.5',
  '3.0',
  '3.5',
  '4.0',
  '4.5',
  '5.0',
] as const;

export function normalizeGenderOption(value?: string | null): PlayerGenderOption | '' {
  if (!value) return '';
  const cleaned = value.trim().toLowerCase();
  if (cleaned === 'male') return 'Male';
  if (cleaned === 'female') return 'Female';
  if (cleaned === 'other') return 'Other';
  return '';
}

export function calculateAgeFromDob(dob?: string | null): number | null {
  if (!dob) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(dob.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!year || !month || !day) return null;

  const today = new Date();
  let age = today.getFullYear() - year;
  const currentMonth = today.getMonth() + 1;
  const currentDay = today.getDate();
  if (currentMonth < month || (currentMonth === month && currentDay < day)) {
    age -= 1;
  }
  return age >= 0 && age <= 120 ? age : null;
}

export function extractCallingCode(
  phone?: string | null,
  savedCountryCode?: string | null,
): string | null {
  if (savedCountryCode && savedCountryCode.trim()) {
    return savedCountryCode.trim();
  }
  if (!phone || !phone.trim()) return null;
  try {
    const parsed = parsePhoneNumberFromString(phone.trim());
    if (parsed?.countryCallingCode) {
      return `+${parsed.countryCallingCode}`;
    }
  } catch {
    // Fallback below
  }
  const m = /^(\+\d{1,4})/.exec(phone.trim());
  return m ? m[1] : null;
}

export function composeFullName(
  firstName?: string | null,
  lastName?: string | null,
): string {
  return [firstName?.trim(), lastName?.trim()].filter(Boolean).join(' ').trim();
}

export function formatSkillRatingValue(rating?: number | string | null): string {
  if (rating === null || rating === undefined) return '';
  const raw = String(rating).trim();
  if (!raw || raw.includes('-') || raw.includes('–')) return '';
  const num = Number(raw.replace('+', ''));
  if (!Number.isFinite(num) || num < 1.0 || num > 7.0) return '';
  return Number.isInteger(num) ? num.toFixed(1) : String(num);
}

/**
 * Legacy fallback parser for old profiles whose playing details were serialized into bio.
 * Never returns fabricated defaults when fields are absent.
 */
export function resolvePlayingDetailsFromProfile(profile?: PlayerProfile | null): {
  skillRating: number | null;
  playStyle: string | null;
  preferredFormat: string | null;
  dominantHand: string | null;
  cleanBio: string;
} {
  if (!profile) {
    return {
      skillRating: null,
      playStyle: null,
      preferredFormat: null,
      dominantHand: null,
      cleanBio: '',
    };
  }

  let skillRating: number | null =
    profile.skill_rating !== null && profile.skill_rating !== undefined
      ? Number(profile.skill_rating)
      : null;
  let playStyle = profile.play_style || null;
  let preferredFormat = profile.preferred_format || null;
  let dominantHand = profile.dominant_hand || null;

  const rawBio = profile.bio || '';
  const customBioLines: string[] = [];
  for (const line of rawBio.split('\n')) {
    const isLegacyTagLine =
      line.includes('Level:') &&
      line.includes('Style:') &&
      line.includes('Format:') &&
      line.includes('Hand:');
    if (isLegacyTagLine) {
      if (skillRating === null) {
        const m = /Level:\s*([\d.]+)/.exec(line);
        if (m) {
          const parsed = Number(m[1]);
          if (Number.isFinite(parsed)) skillRating = parsed;
        }
      }
      if (!playStyle) {
        const m = /Style:\s*([^|]+)/.exec(line);
        if (m) playStyle = m[1].trim() || null;
      }
      if (!preferredFormat) {
        const m = /Format:\s*([^|]+)/.exec(line);
        if (m) preferredFormat = m[1].trim() || null;
      }
      if (!dominantHand) {
        const m = /Hand:\s*([^|\n]+)/.exec(line);
        if (m) dominantHand = m[1].trim() || null;
      }
    } else if (line.trim()) {
      customBioLines.push(line);
    }
  }

  return {
    skillRating,
    playStyle,
    preferredFormat,
    dominantHand,
    cleanBio: customBioLines.join('\n').trim(),
  };
}

export function isPersonalInfoSaved(profile?: PlayerProfile | null, fallbackFullName?: string | null): boolean {
  if (!profile) return false;
  if (typeof profile.personal_info_saved === 'boolean') {
    return profile.personal_info_saved;
  }
  const hasFull = Boolean(profile.full_name?.trim() || fallbackFullName?.trim() || (profile.first_name && profile.last_name));
  return Boolean(
    profile.display_name?.trim() &&
      profile.first_name?.trim() &&
      profile.last_name?.trim() &&
      hasFull &&
      profile.phone?.trim() &&
      profile.gender?.trim() &&
      profile.date_of_birth?.trim(),
  );
}

export function isPlayingDetailsSaved(profile?: PlayerProfile | null): boolean {
  if (!profile) return false;
  if (typeof profile.playing_details_saved === 'boolean') {
    return profile.playing_details_saved;
  }
  const resolved = resolvePlayingDetailsFromProfile(profile);
  return Boolean(
    resolved.skillRating !== null &&
      resolved.playStyle &&
      resolved.preferredFormat &&
      resolved.dominantHand,
  );
}

export interface IndividualSkillCheckResult {
  valid: boolean;
  missing?: boolean;
  reason?: string;
}

/**
 * Evaluate one player's individual skill rating against the tournament's configured range/level.
 * Never evaluates or permits eligibility using a team average.
 */
export function evaluateIndividualSkillEligibility(
  playerLabel: string,
  ratingRaw: string | number | null | undefined,
  config?: {
    hasSkillRequirement?: boolean;
    skillLevelMode?: 'single' | 'range';
    minSkillLevel?: string;
    maxSkillLevel?: string;
    skillLevelDisplay?: string;
  } | null,
): IndividualSkillCheckResult {
  if (!config?.hasSkillRequirement) {
    return { valid: true };
  }

  const minVal = parseFloat(config.minSkillLevel || '');
  const maxVal = parseFloat(config.maxSkillLevel || '');
  if (Number.isNaN(minVal) || Number.isNaN(maxVal)) {
    return { valid: true };
  }

  const cleanStr = String(ratingRaw ?? '').trim();
  const ratingVal = cleanStr ? Number(cleanStr.replace('+', '')) : NaN;
  if (!cleanStr || !Number.isFinite(ratingVal)) {
    return {
      valid: false,
      missing: true,
      reason: `Please complete the skill rating for ${playerLabel} before registering.`,
    };
  }

  const fmt = (n: number) => (Number.isInteger(n) ? n.toFixed(1) : String(n));
  if (config.skillLevelMode !== 'range') {
    if (ratingVal < minVal) {
      return {
        valid: false,
        reason: `${playerLabel}'s rating (${fmt(ratingVal)}) is below the minimum required rating (${fmt(minVal)}).`,
      };
    }
    if (ratingVal > maxVal) {
      return {
        valid: false,
        reason: `${playerLabel}'s rating (${fmt(ratingVal)}) is outside the allowed rating (${fmt(minVal)}).`,
      };
    }
    return { valid: true };
  }

  const rangeLabel = `${fmt(minVal)}–${fmt(maxVal)}`;
  if (ratingVal < minVal) {
    return {
      valid: false,
      reason: `${playerLabel}'s rating (${fmt(ratingVal)}) is below the minimum required rating (${fmt(minVal)}) for the allowed range (${rangeLabel}).`,
    };
  }
  if (ratingVal > maxVal) {
    return {
      valid: false,
      reason: `${playerLabel}'s rating (${fmt(ratingVal)}) is outside the allowed range (${rangeLabel}).`,
    };
  }
  return { valid: true };
}
