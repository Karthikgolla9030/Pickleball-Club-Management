/**
 * Aught2 Pickleball — League Hooks (Phase 9)
 * TanStack Query hooks for League competition management:
 * leagues, weeks, matches, scores, standings, snapshots, and playoffs.
 */

import { QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { leagueApi } from '@/services/api';
import { QUERY_KEYS } from '@/constants';
import type {
  CreateLeaguePayload,
  CreateLeagueTeamPayload,
  LeagueMatch,
  LeaguePlayoffsResponse,
  LeagueStandingsResponse,
  LeagueStatus,
  LeagueSummary,
  LeagueTeam,
  LeagueWeek,
  LeagueWeeklyStandingSnapshot,
  LeagueEligiblePartner,
  PlayerLeagueRegisterPayload,
} from '@/types';

// ─── Club Staff Hooks ────────────────────────────────────────────────────────

export function useClubLeagues(clubId: string | null, status?: LeagueStatus) {
  const queryClient = useQueryClient();

  const leaguesQuery = useQuery<LeagueSummary[], Error>({
    queryKey: clubId ? QUERY_KEYS.CLUB_LEAGUES(clubId) : ['clubs', 'none', 'leagues'],
    queryFn: () => {
      if (!clubId) throw new Error('Club ID required');
      return leagueApi.listClubLeagues(clubId, status);
    },
    enabled: Boolean(clubId),
    staleTime: 30 * 1000,
  });

  const createLeagueMutation = useMutation({
    mutationFn: (payload: CreateLeaguePayload) => {
      if (!clubId) throw new Error('Club ID required');
      return leagueApi.createLeague(clubId, payload);
    },
    onSuccess: () => {
      if (clubId) {
        queryClient.invalidateQueries({ queryKey: QUERY_KEYS.CLUB_LEAGUES(clubId) });
        queryClient.invalidateQueries({ queryKey: QUERY_KEYS.CLUB_DASHBOARD(clubId) });
      }
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.PLAYER_LEAGUES });
    },
  });

  const updateLeagueMutation = useMutation({
    mutationFn: ({
      leagueId,
      payload,
    }: {
      leagueId: string;
      payload: Partial<CreateLeaguePayload>;
    }) => {
      if (!clubId) throw new Error('Club ID required');
      return leagueApi.updateLeague(clubId, leagueId, payload);
    },
    onSuccess: (_, variables) => {
      if (clubId) {
        queryClient.invalidateQueries({ queryKey: QUERY_KEYS.CLUB_LEAGUES(clubId) });
        queryClient.invalidateQueries({ queryKey: QUERY_KEYS.CLUB_LEAGUE_DETAIL(clubId, variables.leagueId) });
        queryClient.invalidateQueries({ queryKey: QUERY_KEYS.CLUB_DASHBOARD(clubId) });
      }
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.PLAYER_LEAGUES });
    },
  });

  const openRegistrationMutation = useMutation({
    mutationFn: (leagueId: string) => {
      if (!clubId) throw new Error('Club ID required');
      return leagueApi.openRegistration(clubId, leagueId);
    },
    onSuccess: (_, leagueId) => {
      if (clubId) {
        queryClient.invalidateQueries({ queryKey: QUERY_KEYS.CLUB_LEAGUES(clubId) });
        queryClient.invalidateQueries({ queryKey: QUERY_KEYS.CLUB_LEAGUE_DETAIL(clubId, leagueId) });
        queryClient.invalidateQueries({ queryKey: QUERY_KEYS.CLUB_DASHBOARD(clubId) });
      }
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.PLAYER_LEAGUES });
    },
  });

  const closeRegistrationMutation = useMutation({
    mutationFn: (leagueId: string) => {
      if (!clubId) throw new Error('Club ID required');
      return leagueApi.closeRegistration(clubId, leagueId);
    },
    onSuccess: (_, leagueId) => {
      if (clubId) {
        queryClient.invalidateQueries({ queryKey: QUERY_KEYS.CLUB_LEAGUES(clubId) });
        queryClient.invalidateQueries({ queryKey: QUERY_KEYS.CLUB_LEAGUE_DETAIL(clubId, leagueId) });
        queryClient.invalidateQueries({ queryKey: QUERY_KEYS.CLUB_DASHBOARD(clubId) });
      }
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.PLAYER_LEAGUES });
    },
  });

  const startLeagueMutation = useMutation({
    mutationFn: (leagueId: string) => {
      if (!clubId) throw new Error('Club ID required');
      return leagueApi.startLeague(clubId, leagueId);
    },
    onSuccess: (_, leagueId) => {
      if (clubId) {
        queryClient.invalidateQueries({ queryKey: QUERY_KEYS.CLUB_LEAGUES(clubId) });
        queryClient.invalidateQueries({ queryKey: QUERY_KEYS.CLUB_LEAGUE_DETAIL(clubId, leagueId) });
        queryClient.invalidateQueries({ queryKey: QUERY_KEYS.CLUB_LEAGUE_WEEKS(clubId, leagueId) });
        queryClient.invalidateQueries({ queryKey: QUERY_KEYS.CLUB_LEAGUE_MATCHES(clubId, leagueId) });
        queryClient.invalidateQueries({ queryKey: QUERY_KEYS.CLUB_DASHBOARD(clubId) });
      }
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.PLAYER_LEAGUES });
    },
  });

  const completeLeagueMutation = useMutation({
    mutationFn: (leagueId: string) => {
      if (!clubId) throw new Error('Club ID required');
      return leagueApi.completeLeague(clubId, leagueId);
    },
    onSuccess: (_, leagueId) => {
      if (clubId) {
        queryClient.invalidateQueries({ queryKey: QUERY_KEYS.CLUB_LEAGUES(clubId) });
        queryClient.invalidateQueries({ queryKey: QUERY_KEYS.CLUB_LEAGUE_DETAIL(clubId, leagueId) });
        queryClient.invalidateQueries({ queryKey: QUERY_KEYS.CLUB_LEAGUE_WEEKS(clubId, leagueId) });
        queryClient.invalidateQueries({ queryKey: QUERY_KEYS.CLUB_LEAGUE_STANDINGS(clubId, leagueId) });
        queryClient.invalidateQueries({ queryKey: QUERY_KEYS.CLUB_DASHBOARD(clubId) });
      }
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.PLAYER_LEAGUES });
    },
  });

  const cancelLeagueMutation = useMutation({
    mutationFn: (leagueId: string) => {
      if (!clubId) throw new Error('Club ID required');
      return leagueApi.cancelLeague(clubId, leagueId);
    },
    onSuccess: (_, leagueId) => {
      if (clubId) {
        queryClient.invalidateQueries({ queryKey: QUERY_KEYS.CLUB_LEAGUES(clubId) });
        queryClient.invalidateQueries({ queryKey: QUERY_KEYS.CLUB_LEAGUE_DETAIL(clubId, leagueId) });
        queryClient.invalidateQueries({ queryKey: QUERY_KEYS.CLUB_DASHBOARD(clubId) });
      }
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.PLAYER_LEAGUES });
    },
  });

  const generateScheduleMutation = useMutation({
    mutationFn: ({ leagueId, force }: { leagueId: string; force?: boolean }) => {
      if (!clubId) throw new Error('Club ID required');
      return leagueApi.generateSchedule(clubId, leagueId, Boolean(force));
    },
    onSuccess: (_, variables) => {
      if (clubId) {
        queryClient.invalidateQueries({ queryKey: QUERY_KEYS.CLUB_LEAGUES(clubId) });
        queryClient.invalidateQueries({ queryKey: QUERY_KEYS.CLUB_LEAGUE_DETAIL(clubId, variables.leagueId) });
        queryClient.invalidateQueries({ queryKey: QUERY_KEYS.CLUB_LEAGUE_WEEKS(clubId, variables.leagueId) });
        queryClient.invalidateQueries({ queryKey: QUERY_KEYS.CLUB_LEAGUE_MATCHES(clubId, variables.leagueId) });
      }
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.PLAYER_LEAGUES });
    },
  });

  return {
    ...leaguesQuery,
    createLeague: createLeagueMutation.mutateAsync,
    isCreating: createLeagueMutation.isPending,
    updateLeague: updateLeagueMutation.mutateAsync,
    isUpdating: updateLeagueMutation.isPending,
    openRegistration: openRegistrationMutation.mutateAsync,
    isOpeningRegistration: openRegistrationMutation.isPending,
    closeRegistration: closeRegistrationMutation.mutateAsync,
    isClosingRegistration: closeRegistrationMutation.isPending,
    startLeague: startLeagueMutation.mutateAsync,
    isStartingLeague: startLeagueMutation.isPending,
    completeLeague: completeLeagueMutation.mutateAsync,
    isCompletingLeague: completeLeagueMutation.isPending,
    cancelLeague: cancelLeagueMutation.mutateAsync,
    isCancellingLeague: cancelLeagueMutation.isPending,
    generateSchedule: generateScheduleMutation.mutateAsync,
    isGeneratingSchedule: generateScheduleMutation.isPending,
  };
}

export function useLeagueDetails(clubId: string | null, leagueId: string | null) {
  const queryClient = useQueryClient();

  const leagueQuery = useQuery<LeagueSummary, Error>({
    queryKey: clubId && leagueId
      ? QUERY_KEYS.CLUB_LEAGUE_DETAIL(clubId, leagueId)
      : ['clubs', 'none', 'leagues', 'none'],
    queryFn: () => {
      if (!clubId || !leagueId) throw new Error('Club ID and League ID required');
      return leagueApi.getClubLeague(clubId, leagueId);
    },
    enabled: Boolean(clubId && leagueId),
    staleTime: 15 * 1000,
  });

  const invalidateAll = () => {
    if (clubId && leagueId) {
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.CLUB_LEAGUE_DETAIL(clubId, leagueId) });
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.CLUB_LEAGUES(clubId) });
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.CLUB_LEAGUE_WEEKS(clubId, leagueId) });
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.CLUB_LEAGUE_MATCHES(clubId, leagueId) });
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.CLUB_LEAGUE_STANDINGS(clubId, leagueId) });
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.CLUB_LEAGUE_PLAYOFFS(clubId, leagueId) });
    }
    queryClient.invalidateQueries({ queryKey: QUERY_KEYS.PLAYER_LEAGUES });
  };

  const updateStatusMutation = useMutation({
    mutationFn: (status: LeagueStatus) => {
      if (!clubId || !leagueId) throw new Error('Club ID and League ID required');
      return leagueApi.updateLeagueStatus(clubId, leagueId, status);
    },
    onSuccess: invalidateAll,
  });

  const openRegistrationMutation = useMutation({
    mutationFn: () => {
      if (!clubId || !leagueId) throw new Error('Club ID and League ID required');
      return leagueApi.openRegistration(clubId, leagueId);
    },
    onSuccess: invalidateAll,
  });

  const closeRegistrationMutation = useMutation({
    mutationFn: () => {
      if (!clubId || !leagueId) throw new Error('Club ID and League ID required');
      return leagueApi.closeRegistration(clubId, leagueId);
    },
    onSuccess: invalidateAll,
  });

  const startLeagueMutation = useMutation({
    mutationFn: () => {
      if (!clubId || !leagueId) throw new Error('Club ID and League ID required');
      return leagueApi.startLeague(clubId, leagueId);
    },
    onSuccess: invalidateAll,
  });

  const completeLeagueMutation = useMutation({
    mutationFn: () => {
      if (!clubId || !leagueId) throw new Error('Club ID and League ID required');
      return leagueApi.completeLeague(clubId, leagueId);
    },
    onSuccess: invalidateAll,
  });

  const cancelLeagueMutation = useMutation({
    mutationFn: () => {
      if (!clubId || !leagueId) throw new Error('Club ID and League ID required');
      return leagueApi.cancelLeague(clubId, leagueId);
    },
    onSuccess: invalidateAll,
  });

  const generateScheduleMutation = useMutation({
    mutationFn: (force?: boolean) => {
      if (!clubId || !leagueId) throw new Error('Club ID and League ID required');
      return leagueApi.generateSchedule(clubId, leagueId, Boolean(force));
    },
    onSuccess: invalidateAll,
  });

  const generatePlayoffsMutation = useMutation({
    mutationFn: () => {
      if (!clubId || !leagueId) throw new Error('Club ID and League ID required');
      return leagueApi.generatePlayoffs(clubId, leagueId);
    },
    onSuccess: invalidateAll,
  });

  return {
    ...leagueQuery,
    updateStatus: updateStatusMutation.mutateAsync,
    isUpdatingStatus: updateStatusMutation.isPending,
    openRegistration: openRegistrationMutation.mutateAsync,
    isOpeningRegistration: openRegistrationMutation.isPending,
    closeRegistration: closeRegistrationMutation.mutateAsync,
    isClosingRegistration: closeRegistrationMutation.isPending,
    startLeague: startLeagueMutation.mutateAsync,
    isStartingLeague: startLeagueMutation.isPending,
    completeLeague: completeLeagueMutation.mutateAsync,
    isCompletingLeague: completeLeagueMutation.isPending,
    cancelLeague: cancelLeagueMutation.mutateAsync,
    isCancellingLeague: cancelLeagueMutation.isPending,
    generateSchedule: generateScheduleMutation.mutateAsync,
    isGeneratingSchedule: generateScheduleMutation.isPending,
    generatePlayoffs: generatePlayoffsMutation.mutateAsync,
    isGeneratingPlayoffs: generatePlayoffsMutation.isPending,
  };
}

export function useLeagueTeams(clubId: string | null, leagueId: string | null) {
  const queryClient = useQueryClient();

  const teamsQuery = useQuery<LeagueTeam[], Error>({
    queryKey: clubId && leagueId
      ? QUERY_KEYS.CLUB_LEAGUE_TEAMS(clubId, leagueId)
      : ['clubs', 'none', 'leagues', 'none', 'teams'],
    queryFn: () => {
      if (!clubId || !leagueId) throw new Error('Club ID and League ID required');
      return leagueApi.listTeams(clubId, leagueId);
    },
    enabled: Boolean(clubId && leagueId),
    staleTime: 15 * 1000,
  });

  const createTeamMutation = useMutation({
    mutationFn: (payload: CreateLeagueTeamPayload) => {
      if (!clubId || !leagueId) throw new Error('Club ID and League ID required');
      return leagueApi.createTeam(clubId, leagueId, payload);
    },
    onSuccess: () => {
      if (clubId && leagueId) {
        queryClient.invalidateQueries({
          queryKey: QUERY_KEYS.CLUB_LEAGUE_TEAMS(clubId, leagueId),
        });
        queryClient.invalidateQueries({
          queryKey: QUERY_KEYS.CLUB_LEAGUE_DETAIL(clubId, leagueId),
        });
      }
    },
  });

  return {
    ...teamsQuery,
    createTeam: createTeamMutation.mutateAsync,
    isCreatingTeam: createTeamMutation.isPending,
  };
}

export function useLeagueWeeks(clubId: string | null, leagueId: string | null) {
  const queryClient = useQueryClient();

  const weeksQuery = useQuery<LeagueWeek[], Error>({
    queryKey: clubId && leagueId
      ? QUERY_KEYS.CLUB_LEAGUE_WEEKS(clubId, leagueId)
      : ['clubs', 'none', 'leagues', 'none', 'weeks'],
    queryFn: () => {
      if (!clubId || !leagueId) throw new Error('Club ID and League ID required');
      return leagueApi.listWeeks(clubId, leagueId);
    },
    enabled: Boolean(clubId && leagueId),
    staleTime: 30 * 1000,
  });

  const updateWeekMutation = useMutation({
    mutationFn: ({
      weekNumber,
      payload,
    }: {
      weekNumber: number;
      payload: { start_date?: string | null; end_date?: string | null };
    }) => {
      if (!clubId || !leagueId) throw new Error('Club ID and League ID required');
      return leagueApi.updateWeek(clubId, leagueId, weekNumber, payload);
    },
    onSuccess: () => {
      if (clubId && leagueId) {
        queryClient.invalidateQueries({
          queryKey: QUERY_KEYS.CLUB_LEAGUE_WEEKS(clubId, leagueId),
        });
        queryClient.invalidateQueries({
          queryKey: QUERY_KEYS.CLUB_LEAGUE_MATCHES(clubId, leagueId),
        });
      }
    },
  });

  return {
    ...weeksQuery,
    updateWeek: updateWeekMutation.mutateAsync,
    isUpdatingWeek: updateWeekMutation.isPending,
  };
}

export function useLeagueMatches(
  clubId: string | null,
  leagueId: string | null,
  weekId?: string,
  stage?: string
) {
  const queryClient = useQueryClient();

  const matchesQuery = useQuery<LeagueMatch[], Error>({
    queryKey: clubId && leagueId
      ? [...QUERY_KEYS.CLUB_LEAGUE_MATCHES(clubId, leagueId, weekId), stage ?? 'all']
      : ['clubs', 'none', 'leagues', 'none', 'matches'],
    queryFn: () => {
      if (!clubId || !leagueId) throw new Error('Club ID and League ID required');
      return leagueApi.listMatches(clubId, leagueId, weekId, stage);
    },
    enabled: Boolean(clubId && leagueId),
    staleTime: 10 * 1000,
  });

  const recordScoreMutation = useMutation({
    mutationFn: ({
      matchId,
      score_a,
      score_b,
    }: {
      matchId: string;
      score_a: number;
      score_b: number;
    }) => {
      if (!clubId || !leagueId) throw new Error('Club ID and League ID required');
      return leagueApi.recordScore(clubId, leagueId, matchId, score_a, score_b);
    },
    onSuccess: () => {
      if (clubId && leagueId) {
        queryClient.invalidateQueries({
          queryKey: QUERY_KEYS.CLUB_LEAGUE_MATCHES(clubId, leagueId),
        });
        queryClient.invalidateQueries({
          queryKey: QUERY_KEYS.CLUB_LEAGUE_STANDINGS(clubId, leagueId),
        });
        queryClient.invalidateQueries({
          queryKey: QUERY_KEYS.CLUB_LEAGUE_PLAYOFFS(clubId, leagueId),
        });
        queryClient.invalidateQueries({
          queryKey: QUERY_KEYS.CLUB_LEAGUE_DETAIL(clubId, leagueId),
        });
      }
    },
  });

  const correctScoreMutation = useMutation({
    mutationFn: ({
      matchId,
      score_a,
      score_b,
    }: {
      matchId: string;
      score_a: number;
      score_b: number;
    }) => {
      if (!clubId || !leagueId) throw new Error('Club ID and League ID required');
      return leagueApi.correctScore(clubId, leagueId, matchId, score_a, score_b);
    },
    onSuccess: () => {
      if (clubId && leagueId) {
        queryClient.invalidateQueries({
          queryKey: QUERY_KEYS.CLUB_LEAGUE_MATCHES(clubId, leagueId),
        });
        queryClient.invalidateQueries({
          queryKey: QUERY_KEYS.CLUB_LEAGUE_STANDINGS(clubId, leagueId),
        });
        queryClient.invalidateQueries({
          queryKey: QUERY_KEYS.CLUB_LEAGUE_PLAYOFFS(clubId, leagueId),
        });
        queryClient.invalidateQueries({
          queryKey: QUERY_KEYS.CLUB_LEAGUE_DETAIL(clubId, leagueId),
        });
      }
    },
  });

  const scheduleMatchMutation = useMutation({
    mutationFn: ({
      matchId,
      court_id,
      start_at,
      duration_minutes,
    }: {
      matchId: string;
      court_id: string;
      start_at: string;
      duration_minutes: number;
    }) => {
      if (!clubId || !leagueId) throw new Error('Club ID and League ID required');
      return leagueApi.scheduleMatch(clubId, leagueId, matchId, {
        court_id,
        start_at,
        duration_minutes,
      });
    },
    onSuccess: () => {
      if (clubId && leagueId) {
        queryClient.invalidateQueries({
          queryKey: QUERY_KEYS.CLUB_LEAGUE_MATCHES(clubId, leagueId),
        });
        queryClient.invalidateQueries({
          queryKey: QUERY_KEYS.CLUB_LEAGUE_WEEKS(clubId, leagueId),
        });
      }
    },
  });

  const unscheduleMatchMutation = useMutation({
    mutationFn: (matchId: string) => {
      if (!clubId || !leagueId) throw new Error('Club ID and League ID required');
      return leagueApi.unscheduleMatch(clubId, leagueId, matchId);
    },
    onSuccess: () => {
      if (clubId && leagueId) {
        queryClient.invalidateQueries({
          queryKey: QUERY_KEYS.CLUB_LEAGUE_MATCHES(clubId, leagueId),
        });
        queryClient.invalidateQueries({
          queryKey: QUERY_KEYS.CLUB_LEAGUE_WEEKS(clubId, leagueId),
        });
      }
    },
  });

  return {
    ...matchesQuery,
    recordScore: recordScoreMutation.mutateAsync,
    isRecordingScore: recordScoreMutation.isPending,
    correctScore: correctScoreMutation.mutateAsync,
    isCorrectingScore: correctScoreMutation.isPending,
    scheduleMatch: scheduleMatchMutation.mutateAsync,
    isSchedulingMatch: scheduleMatchMutation.isPending,
    unscheduleMatch: unscheduleMatchMutation.mutateAsync,
    isUnschedulingMatch: unscheduleMatchMutation.isPending,
  };
}

export function useLeagueStandings(clubId: string | null, leagueId: string | null) {
  return useQuery<LeagueStandingsResponse, Error>({
    queryKey: clubId && leagueId
      ? QUERY_KEYS.CLUB_LEAGUE_STANDINGS(clubId, leagueId)
      : ['clubs', 'none', 'leagues', 'none', 'standings'],
    queryFn: () => {
      if (!clubId || !leagueId) throw new Error('Club ID and League ID required');
      return leagueApi.getStandings(clubId, leagueId);
    },
    enabled: Boolean(clubId && leagueId),
    staleTime: 15 * 1000,
  });
}

export function useLeagueSnapshots(
  clubId: string | null,
  leagueId: string | null,
  weekNumber?: number
) {
  const queryClient = useQueryClient();

  const snapshotsQuery = useQuery<LeagueWeeklyStandingSnapshot[], Error>({
    queryKey: clubId && leagueId
      ? QUERY_KEYS.CLUB_LEAGUE_SNAPSHOTS(clubId, leagueId)
      : ['clubs', 'none', 'leagues', 'none', 'snapshots'],
    queryFn: () => {
      if (!clubId || !leagueId) throw new Error('Club ID and League ID required');
      return leagueApi.listSnapshots(clubId, leagueId, weekNumber);
    },
    enabled: Boolean(clubId && leagueId),
    staleTime: 30 * 1000,
  });

  const snapshotMutation = useMutation({
    mutationFn: (weekId: string) => {
      if (!clubId || !leagueId) throw new Error('Club ID and League ID required');
      return leagueApi.snapshotStandings(clubId, leagueId, weekId);
    },
    onSuccess: () => {
      if (clubId && leagueId) {
        queryClient.invalidateQueries({
          queryKey: QUERY_KEYS.CLUB_LEAGUE_SNAPSHOTS(clubId, leagueId),
        });
      }
    },
  });

  return {
    ...snapshotsQuery,
    snapshotStandings: snapshotMutation.mutateAsync,
    isSnapshotting: snapshotMutation.isPending,
  };
}

export function useLeaguePlayoffs(clubId: string | null, leagueId: string | null) {
  return useQuery<LeaguePlayoffsResponse, Error>({
    queryKey: clubId && leagueId
      ? QUERY_KEYS.CLUB_LEAGUE_PLAYOFFS(clubId, leagueId)
      : ['clubs', 'none', 'leagues', 'none', 'playoffs'],
    queryFn: () => {
      if (!clubId || !leagueId) throw new Error('Club ID and League ID required');
      return leagueApi.getPlayoffs(clubId, leagueId);
    },
    enabled: Boolean(clubId && leagueId),
    staleTime: 15 * 1000,
  });
}

// ─── Player Read Hooks ────────────────────────────────────────────────────────

export function usePlayerLeagues(
  status?: LeagueStatus,
  clubId?: string,
  search?: string
) {
  return useQuery<LeagueSummary[], Error>({
    queryKey: [
      ...QUERY_KEYS.PLAYER_LEAGUES,
      status ?? 'all',
      clubId ?? 'all',
      search ?? '',
    ],
    queryFn: () => leagueApi.listPlayerLeagues(status, clubId, search),
    staleTime: 30 * 1000,
  });
}

export function usePlayerLeagueDetails(leagueId: string | null, discover = false) {
  return useQuery<LeagueSummary, Error>({
    queryKey: leagueId
      ? discover
        ? [...QUERY_KEYS.PLAYER_LEAGUE_DETAIL(leagueId), 'discover']
        : QUERY_KEYS.PLAYER_LEAGUE_DETAIL(leagueId)
      : ['leagues', 'none'],
    queryFn: () => {
      if (!leagueId) throw new Error('League ID required');
      return leagueApi.getPlayerLeague(leagueId, discover);
    },
    enabled: Boolean(leagueId),
    staleTime: 15 * 1000,
  });
}

export function usePlayerLeagueTeams(leagueId: string | null) {
  return useQuery<LeagueTeam[], Error>({
    queryKey: leagueId ? ['player', 'leagues', leagueId, 'teams'] : ['player', 'leagues', 'none', 'teams'],
    queryFn: () => {
      if (!leagueId) throw new Error('League ID required');
      return leagueApi.getPlayerTeams(leagueId);
    },
    enabled: Boolean(leagueId),
    staleTime: 30 * 1000,
  });
}

export function usePlayerLeagueStandings(leagueId: string | null) {
  return useQuery<LeagueStandingsResponse, Error>({
    queryKey: leagueId ? QUERY_KEYS.PLAYER_LEAGUE_STANDINGS(leagueId) : ['leagues', 'none', 'standings'],
    queryFn: () => {
      if (!leagueId) throw new Error('League ID required');
      return leagueApi.getPlayerStandings(leagueId);
    },
    enabled: Boolean(leagueId),
    staleTime: 15 * 1000,
  });
}

export function usePlayerLeagueSnapshots(leagueId: string | null, weekNumber?: number) {
  return useQuery<LeagueWeeklyStandingSnapshot[], Error>({
    queryKey: leagueId ? QUERY_KEYS.PLAYER_LEAGUE_SNAPSHOTS(leagueId) : ['leagues', 'none', 'snapshots'],
    queryFn: () => {
      if (!leagueId) throw new Error('League ID required');
      return leagueApi.getPlayerSnapshots(leagueId, weekNumber);
    },
    enabled: Boolean(leagueId),
    staleTime: 30 * 1000,
  });
}

export function usePlayerLeagueWeeks(leagueId: string | null) {
  return useQuery<LeagueWeek[], Error>({
    queryKey: leagueId ? QUERY_KEYS.PLAYER_LEAGUE_WEEKS(leagueId) : ['leagues', 'none', 'weeks'],
    queryFn: () => {
      if (!leagueId) throw new Error('League ID required');
      return leagueApi.getPlayerWeeks(leagueId);
    },
    enabled: Boolean(leagueId),
    staleTime: 30 * 1000,
  });
}

export function usePlayerLeagueMatches(leagueId: string | null, weekId?: string) {
  return useQuery<LeagueMatch[], Error>({
    queryKey: leagueId ? QUERY_KEYS.PLAYER_LEAGUE_MATCHES(leagueId, weekId) : ['leagues', 'none', 'matches'],
    queryFn: () => {
      if (!leagueId) throw new Error('League ID required');
      return leagueApi.getPlayerMatches(leagueId, weekId);
    },
    enabled: Boolean(leagueId),
    staleTime: 10 * 1000,
  });
}

export function usePlayerLeaguePlayoffs(leagueId: string | null) {
  return useQuery<LeaguePlayoffsResponse, Error>({
    queryKey: leagueId ? QUERY_KEYS.PLAYER_LEAGUE_PLAYOFFS(leagueId) : ['leagues', 'none', 'playoffs'],
    queryFn: () => {
      if (!leagueId) throw new Error('League ID required');
      return leagueApi.getPlayerPlayoffs(leagueId);
    },
    enabled: Boolean(leagueId),
    staleTime: 15 * 1000,
  });
}

export function usePlayerLeagueRegistrationStatus(leagueId: string | null) {
  return useQuery<{ is_registered: boolean; team?: LeagueTeam | null }, Error>({
    queryKey: leagueId ? ['leagues', leagueId, 'my-registration'] : ['leagues', 'none', 'my-registration'],
    queryFn: () => {
      if (!leagueId) throw new Error('League ID required');
      return leagueApi.getPlayerRegistrationStatus(leagueId);
    },
    enabled: Boolean(leagueId),
    staleTime: 15 * 1000,
  });
}

export function syncLeagueLifecycleInCaches(
  queryClient: QueryClient,
  leagueId: string,
  patch: {
    status?: LeagueStatus | string | null;
    competition_status?: string | null;
    competition_status_label?: string | null;
    registration_status?: string | null;
    registration_status_label?: string | null;
    is_registration_open?: boolean;
    is_postponed?: boolean;
    is_finalized?: boolean;
    result_status?: string | null;
    outcome_reason?: string | null;
    outcome_reason_label?: string | null;
    outcome_reason_description?: string | null;
    official_winner?: any;
    official_runner_up?: any;
    can_view_results?: boolean;
    teams_count?: number | null;
  }
) {
  const applyPatch = <T extends Record<string, any>>(item: T): T => {
    if (!item || item.id !== leagueId) return item;
    const next: Record<string, any> = { ...item };
    if (patch.status) next.status = patch.status;
    if (patch.competition_status !== undefined) next.competition_status = patch.competition_status;
    if (patch.competition_status_label !== undefined)
      next.competition_status_label = patch.competition_status_label;
    if (patch.registration_status !== undefined) next.registration_status = patch.registration_status;
    if (patch.registration_status_label !== undefined)
      next.registration_status_label = patch.registration_status_label;
    if (patch.is_registration_open !== undefined)
      next.is_registration_open = patch.is_registration_open;
    if (patch.is_postponed !== undefined) next.is_postponed = patch.is_postponed;
    if (patch.is_finalized !== undefined) next.is_finalized = patch.is_finalized;
    if (patch.result_status !== undefined) next.result_status = patch.result_status;
    if (patch.outcome_reason !== undefined) next.outcome_reason = patch.outcome_reason;
    if (patch.outcome_reason_label !== undefined) next.outcome_reason_label = patch.outcome_reason_label;
    if (patch.outcome_reason_description !== undefined)
      next.outcome_reason_description = patch.outcome_reason_description;
    if (patch.official_winner !== undefined) next.official_winner = patch.official_winner;
    if (patch.official_runner_up !== undefined) next.official_runner_up = patch.official_runner_up;
    if (patch.can_view_results !== undefined) next.can_view_results = patch.can_view_results;
    if (patch.teams_count !== undefined && patch.teams_count !== null) {
      next.teams_count = patch.teams_count;
      next.current_teams_count = patch.teams_count;
    }
    return next as T;
  };

  queryClient.setQueryData<LeagueSummary>(QUERY_KEYS.PLAYER_LEAGUE_DETAIL(leagueId), (old) =>
    old ? applyPatch(old) : old
  );
  queryClient.setQueriesData<LeagueSummary[]>(
    { queryKey: QUERY_KEYS.PLAYER_LEAGUES },
    (old) => (Array.isArray(old) ? old.map((lg) => applyPatch(lg)) : old)
  );
  queryClient.setQueriesData<any>({ queryKey: ['clubs'] }, (old: any) => {
    if (Array.isArray(old)) {
      return old.map((item) => (item && item.id === leagueId ? applyPatch(item) : item));
    }
    if (old && typeof old === 'object' && old.id === leagueId) {
      return applyPatch(old);
    }
    return old;
  });
}

export function invalidateLeagueSyncQueries(
  queryClient: ReturnType<typeof useQueryClient>,
  leagueId?: string | null,
  clubId?: string | null,
) {
  if (leagueId) {
    queryClient.invalidateQueries({ queryKey: ['leagues', leagueId, 'my-registration'] });
    queryClient.invalidateQueries({ queryKey: ['leagues', leagueId, 'eligible-partners'] });
    queryClient.invalidateQueries({ queryKey: ['leagues', leagueId, 'teams'] });
    queryClient.invalidateQueries({ queryKey: QUERY_KEYS.PLAYER_LEAGUE_DETAIL(leagueId) });
    queryClient.invalidateQueries({ queryKey: QUERY_KEYS.PLAYER_LEAGUE_STANDINGS(leagueId) });
    queryClient.invalidateQueries({ queryKey: QUERY_KEYS.PLAYER_LEAGUE_WEEKS(leagueId) });
    queryClient.invalidateQueries({ queryKey: QUERY_KEYS.PLAYER_LEAGUE_MATCHES(leagueId) });
    queryClient.invalidateQueries({ queryKey: QUERY_KEYS.PLAYER_LEAGUE_PLAYOFFS(leagueId) });
    if (clubId) {
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.CLUB_LEAGUE_DETAIL(clubId, leagueId) });
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.CLUB_LEAGUE_TEAMS(clubId, leagueId) });
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.CLUB_LEAGUE_STANDINGS(clubId, leagueId) });
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.CLUB_LEAGUE_WEEKS(clubId, leagueId) });
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.CLUB_LEAGUE_MATCHES(clubId, leagueId) });
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.CLUB_LEAGUE_PLAYOFFS(clubId, leagueId) });
    }
  }
  if (clubId) {
    queryClient.invalidateQueries({ queryKey: QUERY_KEYS.CLUB_LEAGUES(clubId) });
    queryClient.invalidateQueries({ queryKey: ['clubs', clubId, 'dashboard'] });
    queryClient.invalidateQueries({ queryKey: ['clubs', clubId, 'analytics'] });
    queryClient.invalidateQueries({ queryKey: ['clubs', clubId, 'payments'] });
  }
  queryClient.invalidateQueries({ queryKey: QUERY_KEYS.PLAYER_LEAGUES });
  queryClient.invalidateQueries({ queryKey: ['player', 'leagues'] });
  queryClient.invalidateQueries({ queryKey: ['clubs'] });
  queryClient.invalidateQueries({ queryKey: ['player', 'my-bookings'] });
  queryClient.invalidateQueries({ queryKey: ['player', 'payments'] });
  queryClient.invalidateQueries({ queryKey: ['player', 'activity'] });
  queryClient.invalidateQueries({ queryKey: ['player', 'upcoming-activities'] });
  queryClient.invalidateQueries({ queryKey: QUERY_KEYS.PLAYER_PROFILE });
}

export function usePlayerRegisterLeague(leagueId: string | null) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (payload: PlayerLeagueRegisterPayload) => {
      if (!leagueId) throw new Error('League ID required');
      return leagueApi.registerPlayerLeague(leagueId, payload);
    },
    onSuccess: () => {
      invalidateLeagueSyncQueries(queryClient, leagueId);
    },
  });
}

export function useLeagueEligiblePartners(leagueId: string | null, searchQuery?: string) {
  return useQuery<LeagueEligiblePartner[], Error>({
    queryKey: leagueId
      ? ['leagues', leagueId, 'eligible-partners', searchQuery ?? '']
      : ['leagues', 'none', 'eligible-partners'],
    queryFn: () => {
      if (!leagueId) throw new Error('League ID required');
      return leagueApi.getEligiblePartners(leagueId, searchQuery);
    },
    enabled: Boolean(leagueId),
    staleTime: 30 * 1000,
  });
}

export function usePlayerCancelLeagueRegistration(leagueId: string | null) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: () => {
      if (!leagueId) throw new Error('League ID required');
      return leagueApi.cancelPlayerRegistration(leagueId);
    },
    onSuccess: () => {
      invalidateLeagueSyncQueries(queryClient, leagueId);
    },
  });
}
