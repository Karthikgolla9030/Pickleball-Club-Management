/**
 * useClubPlayerMembers — TanStack Query hook for club-side player membership management.
 */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { clubsApi } from '@/services/api';
import { QUERY_KEYS } from '@/constants';
import type {
  ClubPlayerMember,
  UpdateClubPlayerMemberPayload,
} from '@/types';

export function useClubPlayerMembers(clubId: string | null, enabled = true) {
  const queryClient = useQueryClient();

  const playerMembersQuery = useQuery<ClubPlayerMember[], Error>({
    queryKey: clubId ? QUERY_KEYS.CLUB_PLAYER_MEMBERS(clubId) : ['clubs', 'none', 'player-memberships'],
    queryFn: () => {
      if (!clubId) throw new Error('Club ID required');
      return clubsApi.getClubPlayerMembers(clubId);
    },
    enabled: Boolean(clubId) && enabled,
    staleTime: 60 * 1000,
  });

  const updatePlayerMemberMutation = useMutation({
    mutationFn: ({
      membershipId,
      payload,
    }: {
      membershipId: string;
      payload: UpdateClubPlayerMemberPayload;
    }) => {
      if (!clubId) throw new Error('Club ID required');
      return clubsApi.updateClubPlayerMember(clubId, membershipId, payload);
    },
    onSuccess: () => {
      if (clubId) {
        queryClient.invalidateQueries({ queryKey: QUERY_KEYS.CLUB_PLAYER_MEMBERS(clubId) });
        queryClient.invalidateQueries({ queryKey: ['clubs', clubId, 'subscriptions'] });
        queryClient.invalidateQueries({ queryKey: ['clubs', clubId, 'analytics'] });
        queryClient.invalidateQueries({ queryKey: QUERY_KEYS.CLUB_DASHBOARD(clubId) });
      }
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.UNIVERSAL_PROMOTIONAL_ADS });
      queryClient.invalidateQueries({ queryKey: ['club-carousel-slides'] });
    },
  });

  return {
    ...playerMembersQuery,
    playerMembers: playerMembersQuery.data ?? [],
    updatePlayerMember: updatePlayerMemberMutation.mutateAsync,
    isUpdatingPlayerMember: updatePlayerMemberMutation.isPending,
    updatePlayerMemberError: updatePlayerMemberMutation.error,
  };
}
