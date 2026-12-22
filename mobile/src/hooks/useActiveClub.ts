/**
 * useActiveClub — Access and manage the currently active club context.
 *
 * NOTE: The active club is purely a client-side selection/context.
 * It is NOT an authorization mechanism. The backend always verifies
 * user ID, club ID, active membership, and role permissions on every request.
 */

import { useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import { useAuthStore } from '@/store';
import { clubsApi } from '@/services/api';
import { QUERY_KEYS } from '@/constants';
import { useAuth } from './useAuth';
import { usePlayerClubs } from './usePlayerClubs';
import type { MembershipInfo } from '@/types';

export function useActiveClub() {
  const queryClient = useQueryClient();
  const { isAuthenticated, isLoading: authLoading, isPlatformAdmin } = useAuth();
  const activeMembership = useAuthStore((s) => s.activeMembership);
  const memberships = useAuthStore((s) => s.memberships);
  const setActiveMembership = useAuthStore((s) => s.setActiveMembership);

  // Multi-club context:
  // If activeMembership is valid and belongs to the user's memberships, use it.
  // Otherwise, default cleanly to the first available membership without hardcoding club names.
  const effectiveMembership =
    activeMembership && memberships.some((m) => m.membership_id === activeMembership.membership_id)
      ? activeMembership
      : memberships[0] ?? null;

  // Fallback to player's enrolled clubs only when authenticated without staff memberships
  const { clubs: playerClubs } = usePlayerClubs({
    enabled: !authLoading && isAuthenticated && !isPlatformAdmin && !effectiveMembership,
  });
  const playerPrimaryClub = playerClubs[0] ?? null;

  const resolvedClubId = effectiveMembership?.club_id ?? playerPrimaryClub?.club_id ?? null;
  const resolvedClubName = effectiveMembership?.club_name ?? playerPrimaryClub?.club_name ?? null;
  const resolvedClubSlug = effectiveMembership?.club_slug ?? playerPrimaryClub?.club_slug ?? null;

  // Live query for active club details to keep club name synchronized in real-time
  const { data: activeClubData } = useQuery({
    queryKey: resolvedClubId ? QUERY_KEYS.CLUB_DETAIL(resolvedClubId) : ['clubs', 'none'],
    queryFn: async () => {
      if (!resolvedClubId) return null;
      if (effectiveMembership) {
        try {
          return await clubsApi.getClub(resolvedClubId);
        } catch {
          // If staff membership authorization fails (e.g. 403), fallback to public club details
          return await clubsApi.getPublicClub(resolvedClubId);
        }
      }
      return await clubsApi.getPublicClub(resolvedClubId);
    },
    enabled: !authLoading && isAuthenticated && Boolean(resolvedClubId),
    staleTime: 30 * 1000,
  });

  const liveClubName = activeClubData?.name ?? resolvedClubName;
  const liveClubSlug = activeClubData?.slug ?? resolvedClubSlug;

  const switchClub = useCallback(
    (membership: MembershipInfo) => {
      setActiveMembership(membership);
      // Invalidate club/operational queries so fresh data is loaded without refetching global branding/banners
      queryClient.invalidateQueries({
        predicate: (q) => {
          const k0 = Array.isArray(q.queryKey) ? q.queryKey[0] : null;
          const k1 = Array.isArray(q.queryKey) ? q.queryKey[1] : null;
          return !(k0 === 'platform' && (k1 === 'branding' || k1 === 'banners'));
        },
      });
    },
    [setActiveMembership, queryClient],
  );

  return {
    activeMembership: effectiveMembership,
    clubId: !authLoading && isAuthenticated ? resolvedClubId : null,
    clubName: liveClubName,
    clubSlug: liveClubSlug,
    clubTimezone: activeClubData?.timezone || 'America/Chicago',
    club: activeClubData ?? null,
    role: effectiveMembership?.role ?? null,
    roleLabel: effectiveMembership?.role_label ?? null,
    isActive: effectiveMembership?.is_active ?? (playerPrimaryClub?.status === 'active'),
    allMemberships: memberships,
    // Enable switching whenever the user belongs to multiple clubs
    canSwitchClub: memberships.length > 1,
    hasClubContext: Boolean(effectiveMembership || playerPrimaryClub),
    switchClub,
    setActiveMembership,
  };
}
