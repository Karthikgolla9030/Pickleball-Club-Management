/**
 * Shared types and configuration helpers for the redesigned Player Side League Registration flow.
 */
import type { LeagueEligiblePartner, LeagueSummary } from '@/types';
import { formatSkillRatingValue, type PlayerGenderOption } from '@/utils/playerProfile';

export type LeagueRegistrationStep = 1 | 2 | 3;

export type SkillRatingSource =
  | 'saved_profile'
  | 'verified_profile'
  | 'entered_during_registration'
  | 'missing';

export function formatRatingSourceLabel(source: SkillRatingSource): string {
  switch (source) {
    case 'saved_profile':
      return 'Saved in Profile';
    case 'verified_profile':
      return 'Verified Profile';
    case 'entered_during_registration':
      return 'Entered During Registration';
    default:
      return 'Not Provided';
  }
}

export interface LeagueRegistrationDraft {
  step: 1 | 2;
  teamName: string;
  partnerType: 'club_member' | 'guest';
  selectedPartner: LeagueEligiblePartner | null;
  selectedPartnerRatingOverride: string;
  guestPartner: GuestPartnerState;
  updatedAt: number;
}

const memoryDraftStore: Record<string, LeagueRegistrationDraft> = {};

function getDraftStorageKey(
  userId: string | null | undefined,
  leagueId: string | null | undefined,
): string | null {
  if (!userId || !leagueId) return null;
  return `aught2_league_reg_draft:${userId}:${leagueId}`;
}

function getWebDraftStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) return window.sessionStorage;
  } catch {
    // ignore
  }
  try {
    if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
  } catch {
    // ignore
  }
  return null;
}

export function loadLeagueRegistrationDraft(
  userId: string | null | undefined,
  leagueId: string | null | undefined,
): LeagueRegistrationDraft | null {
  const key = getDraftStorageKey(userId, leagueId);
  if (!key) return null;
  const webStorage = getWebDraftStorage();
  if (webStorage) {
    try {
      const raw = webStorage.getItem(key);
      if (raw) {
        const parsed = JSON.parse(raw) as LeagueRegistrationDraft;
        if (parsed && (parsed.step === 1 || parsed.step === 2)) {
          return parsed;
        }
      }
    } catch {
      // ignore corrupt draft
    }
  }
  return memoryDraftStore[key] ?? null;
}

export function saveLeagueRegistrationDraft(
  userId: string | null | undefined,
  leagueId: string | null | undefined,
  draft: LeagueRegistrationDraft,
): void {
  const key = getDraftStorageKey(userId, leagueId);
  if (!key) return;
  memoryDraftStore[key] = draft;
  const webStorage = getWebDraftStorage();
  if (webStorage) {
    try {
      webStorage.setItem(key, JSON.stringify(draft));
    } catch {
      // ignore quota errors
    }
  }
}

export function clearLeagueRegistrationDraft(
  userId: string | null | undefined,
  leagueId: string | null | undefined,
): void {
  const key = getDraftStorageKey(userId, leagueId);
  if (!key) return;
  delete memoryDraftStore[key];
  const webStorage = getWebDraftStorage();
  if (webStorage) {
    try {
      webStorage.removeItem(key);
    } catch {
      // ignore
    }
  }
}

export interface ParsedLeagueSkillConfig {
  hasSkillRequirement: boolean;
  skillLevelMode?: 'single' | 'range';
  minSkillLevel?: string;
  maxSkillLevel?: string;
  skillLevelDisplay: string;
  minAge?: number;
  maxAge?: number;
}

export interface CaptainCompletionState {
  fullName: string;
  phone: string;
  gender: PlayerGenderOption | '';
  dateOfBirth: string;
  skillRating: string;
}

export interface GuestPartnerState {
  firstName: string;
  lastName: string;
  fullName: string;
  fullNameCustomized: boolean;
  email: string;
  phone: string;
  gender: PlayerGenderOption | '';
  dateOfBirth: string;
  skillRating: string;
}

export interface LeagueRosterErrors {
  teamName?: string;
  captainFullName?: string;
  captainPhone?: string;
  captainGender?: string;
  captainDateOfBirth?: string;
  captainSkillRating?: string;
  partnerSelection?: string;
  guestFirstName?: string;
  guestLastName?: string;
  guestFullName?: string;
  guestEmail?: string;
  guestPhone?: string;
  guestGender?: string;
  guestDateOfBirth?: string;
  guestSkillRating?: string;
  partnerSkillRating?: string;
}

/**
 * Derive authoritative skill & age eligibility configuration from the backend League model.
 */
export function parseLeagueConfig(league: LeagueSummary | null | undefined): ParsedLeagueSkillConfig {
  const rules = (league?.scoring_rules || {}) as Record<string, any>;
  const rawMode = league?.skill_level_mode ?? rules.skill_level_mode;
  const rawSkill = league?.skill_level ?? rules.skill_level;
  let minRaw = league?.min_skill_level ?? rules.min_skill_level;
  let maxRaw = league?.max_skill_level ?? rules.max_skill_level;

  let mode: 'single' | 'range' | undefined;
  if (rawMode === 'range' || rawMode === 'single') {
    mode = rawMode;
  } else if (minRaw != null && maxRaw != null && String(minRaw) !== String(maxRaw)) {
    mode = 'range';
  } else if (rawSkill && (String(rawSkill).includes('-') || String(rawSkill).includes('–'))) {
    mode = 'range';
  } else if (rawSkill || minRaw != null || maxRaw != null) {
    mode = 'single';
  }

  if (mode && (minRaw == null || maxRaw == null) && rawSkill) {
    const s = String(rawSkill).replace('–', '-');
    if (s.includes('-')) {
      const parts = s.split('-');
      minRaw = minRaw ?? parts[0]?.trim();
      maxRaw = maxRaw ?? parts[1]?.trim();
    } else {
      minRaw = minRaw ?? s.trim();
      maxRaw = maxRaw ?? s.trim();
    }
  }

  const minFmt = minRaw != null ? formatSkillRatingValue(minRaw) : '';
  const maxFmt = maxRaw != null ? formatSkillRatingValue(maxRaw) : '';
  const hasSkillRequirement = Boolean(mode && minFmt && maxFmt);

  let skillLevelDisplay = 'Open (All Levels · 2.0–5.0)';
  if (hasSkillRequirement) {
    skillLevelDisplay =
      mode === 'single' || minFmt === maxFmt ? `${minFmt} Exact` : `${minFmt} – ${maxFmt}`;
  }

  const minAge =
    typeof rules.min_age === 'number' && Number.isFinite(rules.min_age)
      ? rules.min_age
      : undefined;
  const maxAge =
    typeof rules.max_age === 'number' && Number.isFinite(rules.max_age)
      ? rules.max_age
      : undefined;

  return {
    hasSkillRequirement,
    skillLevelMode: mode,
    minSkillLevel: minFmt || undefined,
    maxSkillLevel: maxFmt || undefined,
    skillLevelDisplay,
    minAge,
    maxAge,
  };
}

export function formatRatingLabel(val?: number | string | null): string {
  const formatted = formatSkillRatingValue(val);
  return formatted || 'Not set';
}

export type SelectedPartnerOption = LeagueEligiblePartner;
