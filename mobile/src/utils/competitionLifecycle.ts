/**
 * Centralized Frontend Competition Lifecycle Helper
 *
 * Consumes authoritative backend dual-dimension lifecycle fields
 * (`competition_status`, `registration_status`, `is_registration_open`, etc.)
 * as single source of truth so all portals display identical states and actions.
 */

import type { LeagueSummary, Tournament, TournamentDiscoveryItem } from '@/types';

export type CompetitionStatusKey =
  | 'draft'
  | 'upcoming'
  | 'in_progress'
  | 'completed'
  | 'cancelled'
  | 'postponed';

export type RegistrationStatusKey = 'not_open' | 'open' | 'closed' | 'full';

export interface ResolvedLifecycle {
  competitionStatus: CompetitionStatusKey;
  competitionLabel: string;
  registrationStatus: RegistrationStatusKey;
  registrationLabel: string;
  isDraft: boolean;
  isUpcoming: boolean;
  isPostponed: boolean;
  isLive: boolean;
  isPlayoffs: boolean;
  isCompleted: boolean;
  isCancelled: boolean;
  isRegOpen: boolean;
  isRegClosed: boolean;
  isRegNotOpen: boolean;
  isFull: boolean;
  canRegister: boolean;
  canCloseRegistration: boolean;
  canReopenRegistration: boolean;
  isFinalized: boolean;
  hasUnfinishedMatches: boolean;
}

const COMP_LABELS: Record<CompetitionStatusKey, string> = {
  draft: 'Draft',
  upcoming: 'Upcoming',
  in_progress: 'In Progress',
  completed: 'Completed',
  cancelled: 'Cancelled',
  postponed: 'Postponed',
};

const REG_LABELS: Record<RegistrationStatusKey, string> = {
  not_open: 'Registration Not Open',
  open: 'Registration Open',
  closed: 'Registration Closed',
  full: 'Full',
};

function normalizeCompStatus(raw?: string | null): CompetitionStatusKey | null {
  const s = String(raw || '').toLowerCase().trim();
  if (s === 'draft') return 'draft';
  if (s === 'upcoming') return 'upcoming';
  if (s === 'in_progress' || s === 'live' || s === 'playoffs') return 'in_progress';
  if (s === 'completed') return 'completed';
  if (s === 'cancelled') return 'cancelled';
  if (s === 'postponed') return 'postponed';
  return null;
}

function normalizeRegStatus(raw?: string | null): RegistrationStatusKey | null {
  const s = String(raw || '').toLowerCase().trim();
  if (s === 'not_open' || s === 'upcoming') return 'not_open';
  if (s === 'open' || s === 'registration_open') return 'open';
  if (s === 'closed' || s === 'registration_closed') return 'closed';
  if (s === 'full') return 'full';
  return null;
}

export function getTournamentLifecycle(
  tournament: Partial<Tournament> | Partial<TournamentDiscoveryItem> | Record<string, any> | null | undefined
): ResolvedLifecycle {
  if (!tournament) {
    return {
      competitionStatus: 'upcoming',
      competitionLabel: 'Upcoming',
      registrationStatus: 'closed',
      registrationLabel: 'Registration Closed',
      isDraft: false,
      isUpcoming: true,
      isPostponed: false,
      isLive: false,
      isPlayoffs: false,
      isCompleted: false,
      isCancelled: false,
      isRegOpen: false,
      isRegClosed: true,
      isRegNotOpen: false,
      isFull: false,
      canRegister: false,
      canCloseRegistration: false,
      canReopenRegistration: false,
      isFinalized: false,
      hasUnfinishedMatches: false,
    };
  }

  const rawStatus = String(tournament.status || '').toLowerCase();
  const fc = (tournament.format_configuration as Record<string, any>) || {};
  const fallbackCompleted =
    rawStatus === 'completed' ||
    String((tournament as Record<string, any>).workflow_state || '').toLowerCase() === 'completed' ||
    Boolean(fc.winner) ||
    Boolean(fc.pool_play_state?.completed) ||
    Boolean(fc.pool_play_state?.is_completed) ||
    Boolean(fc.pool_play_state?.winner);

  let comp = normalizeCompStatus(tournament.competition_status);
  if (!comp) {
    if (rawStatus === 'cancelled') comp = 'cancelled';
    else if (rawStatus === 'draft') comp = 'draft';
    else if (fallbackCompleted) comp = 'completed';
    else if (rawStatus === 'in_progress') comp = 'in_progress';
    else if (tournament.is_postponed) comp = 'postponed';
    else comp = 'upcoming';
  }

  const count = tournament.participant_count ?? 0;
  const maxCap = tournament.max_participants;
  const capacityReached = typeof maxCap === 'number' && maxCap > 0 && count >= maxCap;

  let reg = normalizeRegStatus(tournament.registration_status);
  if (!reg) {
    if (comp === 'draft') {
      reg = 'not_open';
    } else if (comp === 'completed' || comp === 'cancelled' || comp === 'in_progress' || rawStatus === 'registration_closed') {
      reg = 'closed';
    } else if (tournament.is_registration_open === false && rawStatus === 'registration_open') {
      const openAt = tournament.registration_open_at ? new Date(tournament.registration_open_at) : null;
      if (openAt && openAt.getTime() > Date.now()) {
        reg = 'not_open';
      } else if (capacityReached) {
        reg = 'full';
      } else {
        reg = 'closed';
      }
    } else if (capacityReached) {
      reg = 'full';
    } else if (rawStatus === 'registration_open' || tournament.is_registration_open) {
      reg = 'open';
    } else {
      reg = 'closed';
    }
  }

  const isCompleted = comp === 'completed';
  const isCancelled = comp === 'cancelled';
  const isLive = comp === 'in_progress';
  const isDraft = comp === 'draft';
  const isPostponed = comp === 'postponed';
  const isUpcoming = comp === 'upcoming';
  const isRegOpen = reg === 'open' && (isUpcoming || isPostponed);
  const isFull = reg === 'full' && (isUpcoming || isPostponed);
  const isRegNotOpen = reg === 'not_open';
  const isRegClosed = reg === 'closed' || isCompleted || isCancelled || isLive;

  return {
    competitionStatus: comp,
    competitionLabel: tournament.competition_status_label || COMP_LABELS[comp],
    registrationStatus: reg,
    registrationLabel: tournament.registration_status_label || REG_LABELS[reg],
    isDraft,
    isUpcoming,
    isPostponed,
    isLive,
    isPlayoffs: false,
    isCompleted,
    isCancelled,
    isRegOpen,
    isRegClosed,
    isRegNotOpen,
    isFull,
    canRegister:
      typeof tournament.can_register === 'boolean'
        ? tournament.can_register
        : isRegOpen,
    canCloseRegistration:
      typeof tournament.can_close_registration === 'boolean'
        ? tournament.can_close_registration
        : (isUpcoming || isPostponed) && (reg === 'open' || reg === 'full' || reg === 'not_open'),
    canReopenRegistration: Boolean(tournament.can_reopen_registration),
    isFinalized: isCompleted || isCancelled,
    hasUnfinishedMatches: isLive,
  };
}

export function getLeagueLifecycle(
  league: Partial<LeagueSummary> | null | undefined
): ResolvedLifecycle {
  if (!league) {
    return {
      competitionStatus: 'upcoming',
      competitionLabel: 'Upcoming',
      registrationStatus: 'closed',
      registrationLabel: 'Registration Closed',
      isDraft: false,
      isUpcoming: true,
      isPostponed: false,
      isLive: false,
      isPlayoffs: false,
      isCompleted: false,
      isCancelled: false,
      isRegOpen: false,
      isRegClosed: true,
      isRegNotOpen: false,
      isFull: false,
      canRegister: false,
      canCloseRegistration: false,
      canReopenRegistration: false,
      isFinalized: false,
      hasUnfinishedMatches: false,
    };
  }

  const rawStatus = String(league.status || '').toLowerCase();
  const isPlayoffs = rawStatus === 'playoffs';

  let comp = normalizeCompStatus(league.competition_status);
  if (!comp) {
    if (rawStatus === 'cancelled') comp = 'cancelled';
    else if (rawStatus === 'draft') comp = 'draft';
    else if (rawStatus === 'completed') comp = 'completed';
    else if (rawStatus === 'in_progress' || rawStatus === 'playoffs') comp = 'in_progress';
    else if (league.is_postponed) comp = 'postponed';
    else comp = 'upcoming';
  }

  const teamCount = league.current_teams_count ?? league.teams_count ?? 0;
  const maxTeams = league.max_teams;
  const capacityReached = typeof maxTeams === 'number' && maxTeams > 0 && teamCount >= maxTeams;

  let reg = normalizeRegStatus(league.registration_status);
  if (!reg) {
    if (comp === 'draft') reg = 'not_open';
    else if (comp === 'completed' || comp === 'cancelled' || comp === 'in_progress' || rawStatus === 'registration_closed') {
      reg = 'closed';
    } else if (capacityReached) {
      reg = 'full';
    } else if (rawStatus === 'registration_open' || league.is_registration_open) {
      reg = 'open';
    } else {
      reg = 'closed';
    }
  }

  const isCompleted = comp === 'completed';
  const isCancelled = comp === 'cancelled';
  const isLive = comp === 'in_progress';
  const isDraft = comp === 'draft';
  const isPostponed = comp === 'postponed';
  const isUpcoming = comp === 'upcoming';
  const isRegOpen = reg === 'open' && (isUpcoming || isPostponed);
  const isFull = reg === 'full' && (isUpcoming || isPostponed);
  const isRegNotOpen = reg === 'not_open';
  const isRegClosed = reg === 'closed' || isCompleted || isCancelled || isLive;

  return {
    competitionStatus: comp,
    competitionLabel:
      league.competition_status_label || (isPlayoffs && !isCompleted ? 'Playoffs' : COMP_LABELS[comp]),
    registrationStatus: reg,
    registrationLabel: league.registration_status_label || REG_LABELS[reg],
    isDraft,
    isUpcoming,
    isPostponed,
    isLive,
    isPlayoffs,
    isCompleted,
    isCancelled,
    isRegOpen,
    isRegClosed,
    isRegNotOpen,
    isFull,
    canRegister:
      typeof league.can_register === 'boolean' ? league.can_register : isRegOpen,
    canCloseRegistration:
      typeof league.can_close_registration === 'boolean'
        ? league.can_close_registration
        : (isUpcoming || isPostponed) && (reg === 'open' || reg === 'full' || reg === 'not_open'),
    canReopenRegistration: Boolean(league.can_reopen_registration),
    isFinalized:
      typeof league.is_finalized === 'boolean' ? league.is_finalized : isCompleted || isCancelled,
    hasUnfinishedMatches: Boolean(league.has_unfinished_matches),
  };
}
