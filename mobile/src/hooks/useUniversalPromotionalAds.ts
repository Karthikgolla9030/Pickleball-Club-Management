/**
 * Aught2 Pickleball — useUniversalPromotionalAds Hook
 *
 * Fetches eligible global promotional ads plus active promotional ads strictly
 * from clubs where the authenticated player holds an active club membership.
 * Automatically scoped to the authenticated user ID and synchronized on
 * membership or campaign updates.
 */

import { useQuery } from '@tanstack/react-query';
import { clubAssetsApi } from '@/services/api';
import { QUERY_KEYS } from '@/constants';
import { useAuth } from './useAuth';
import type { UniversalPromotionalAd } from '@/types';

export function useUniversalPromotionalAds() {
  const { user, isAuthenticated, isLoading: authLoading, isPlatformAdmin } = useAuth();
  const canFetch = !authLoading && isAuthenticated && !isPlatformAdmin;

  const query = useQuery<UniversalPromotionalAd[]>({
    queryKey: [...QUERY_KEYS.UNIVERSAL_PROMOTIONAL_ADS, user?.id ?? 'anonymous'],
    queryFn: async () => {
      try {
        return await clubAssetsApi.getUniversalPromotionalAds();
      } catch (err: any) {
        if (
          err?.type === 'TIMEOUT' ||
          err?.type === 'NETWORK_ERROR' ||
          err?.status === 401 ||
          err?.status === 502 ||
          err?.status === 504 ||
          err?.message?.includes('taking longer than expected')
        ) {
          return [];
        }
        console.warn('[PROMOTIONAL ADS] Failed to fetch promotional ads:', err);
        return [];
      }
    },
    enabled: canFetch,
    staleTime: 1000 * 30,
    refetchOnMount: 'always',
    refetchOnWindowFocus: true,
    retry: 1,
  });

  return {
    ads: canFetch ? (query.data ?? []) : [],
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}
