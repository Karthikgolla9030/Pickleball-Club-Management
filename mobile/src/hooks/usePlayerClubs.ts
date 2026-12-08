import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { playerApi } from '@/services/api';
import { QUERY_KEYS } from '@/constants';
import { useAuth } from './useAuth';
import type { PlayerClub, PlayerClubDetail } from '@/types';

export function usePlayerClubs(options?: { enabled?: boolean }) {
  const { user, isAuthenticated, isLoading: authLoading, isPlatformAdmin } = useAuth();
  const canFetch =
    !authLoading &&
    isAuthenticated &&
    !isPlatformAdmin &&
    (options?.enabled ?? true);

  const clubsQuery = useQuery<PlayerClub[], Error>({
    queryKey: [...QUERY_KEYS.PLAYER_CLUBS, user?.id ?? 'anonymous'],
    queryFn: () => playerApi.getClubs(),
    enabled: canFetch,
    staleTime: 30 * 1000,
    refetchOnMount: 'always',
    refetchOnWindowFocus: true,
  });

  return {
    ...clubsQuery,
    clubs: canFetch ? (clubsQuery.data ?? []) : [],
  };
}

export function usePlayerClubDetail(clubId: string | null) {
  const { user, isAuthenticated, isLoading: authLoading, isPlatformAdmin } = useAuth();

  const detailQuery = useQuery<PlayerClubDetail, Error>({
    queryKey: clubId
      ? [...QUERY_KEYS.PLAYER_CLUB_DETAIL(clubId), user?.id ?? 'anonymous']
      : ['player', 'clubs', 'none'],
    queryFn: () => {
      if (!clubId) throw new Error('Club ID required');
      return playerApi.getClubDetail(clubId);
    },
    enabled: !authLoading && isAuthenticated && !isPlatformAdmin && Boolean(clubId),
    staleTime: 30 * 1000,
    refetchOnMount: 'always',
    refetchOnWindowFocus: true,
  });

  return {
    ...detailQuery,
    clubDetail: detailQuery.data ?? null,
  };
}

export type JoinClubInput =
  | string
  | { clubId: string; acceptedPolicyVersionIds?: string[] };

export function useJoinClub() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: JoinClubInput) => {
      const clubId = typeof input === 'string' ? input : input.clubId;
      const acceptedIds =
        typeof input === 'string' ? undefined : input.acceptedPolicyVersionIds;
      return playerApi.joinClub(clubId, acceptedIds);
    },
    onSuccess: (_, input) => {
      const clubId = typeof input === 'string' ? input : input.clubId;
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.PLAYER_CLUBS });
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.PLAYER_CLUB_DETAIL(clubId) });
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.PLAYER_MEMBERSHIP(clubId) });
      queryClient.invalidateQueries({ queryKey: ['player', 'memberships'] });
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.CLUB_PLAYER_MEMBERS(clubId) });
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.CLUB_MEMBERS(clubId) });
      queryClient.invalidateQueries({ queryKey: ['clubs', clubId, 'dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['clubs', clubId, 'analytics'] });
      queryClient.invalidateQueries({ queryKey: ['public-club', clubId] });
      queryClient.invalidateQueries({ queryKey: ['public-club-policies', clubId] });
      queryClient.invalidateQueries({ queryKey: ['my-club-policy-acceptances', clubId] });
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.UNIVERSAL_PROMOTIONAL_ADS });
      queryClient.invalidateQueries({ queryKey: ['club-carousel-slides'] });
    },
  });
}
