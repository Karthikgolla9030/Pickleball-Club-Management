/**
Aught2 Pickleball — Analytics & Reporting Hooks (Phase 9)

TanStack Query hooks for club operational reporting, court utilization,
memberships, competitions, payments, and data exports.
Automatically invalidates and refetches when the active club changes.
*/

import { useQuery } from '@tanstack/react-query';
import { QUERY_KEYS } from '@/constants';
import { analyticsApi } from '@/services/api';
import { useAuth } from './useAuth';
import type { AnalyticsQueryFilters } from '@/types';

/**
 * Retrieve comprehensive club operational analytics overview.
 */
export function useClubAnalyticsSummary(
  clubId: string | null,
  filters?: AnalyticsQueryFilters,
  enabled: boolean = true
) {
  const { isAuthenticated, isLoading: authLoading } = useAuth();
  const safeClubId = clubId ?? '';
  const filterKey = filters ? JSON.stringify(filters) : '30d';
  return useQuery({
    queryKey: QUERY_KEYS.CLUB_ANALYTICS_SUMMARY(safeClubId, filterKey),
    queryFn: () => analyticsApi.getSummary(safeClubId, filters),
    enabled: !authLoading && isAuthenticated && !!clubId && enabled,
    staleTime: 30 * 1000, // 30 seconds
  });
}

/**
 * Retrieve detailed court bookings and utilization report.
 */
export function useBookingsReport(
  clubId: string | null,
  filters?: AnalyticsQueryFilters,
  enabled: boolean = true
) {
  const { isAuthenticated, isLoading: authLoading } = useAuth();
  const safeClubId = clubId ?? '';
  const filterKey = filters ? JSON.stringify(filters) : '30d';
  return useQuery({
    queryKey: QUERY_KEYS.CLUB_ANALYTICS_BOOKINGS(safeClubId, filterKey),
    queryFn: () => analyticsApi.getBookingsReport(safeClubId, filters),
    enabled: !authLoading && isAuthenticated && !!clubId && enabled,
    staleTime: 30 * 1000,
  });
}

/**
 * Retrieve detailed membership and subscription report.
 */
export function useMembershipsReport(
  clubId: string | null,
  filters?: AnalyticsQueryFilters,
  enabled: boolean = true
) {
  const { isAuthenticated, isLoading: authLoading } = useAuth();
  const safeClubId = clubId ?? '';
  const filterKey = filters ? JSON.stringify(filters) : '30d';
  return useQuery({
    queryKey: QUERY_KEYS.CLUB_ANALYTICS_MEMBERSHIPS(safeClubId, filterKey),
    queryFn: () => analyticsApi.getMembershipsReport(safeClubId, filters),
    enabled: !authLoading && isAuthenticated && !!clubId && enabled,
    staleTime: 30 * 1000,
  });
}

/**
 * Retrieve competition and event activity report.
 */
export function useCompetitionsReport(
  clubId: string | null,
  filters?: AnalyticsQueryFilters,
  enabled: boolean = true
) {
  const { isAuthenticated, isLoading: authLoading } = useAuth();
  const safeClubId = clubId ?? '';
  const filterKey = filters ? JSON.stringify(filters) : '30d';
  return useQuery({
    queryKey: QUERY_KEYS.CLUB_ANALYTICS_COMPETITIONS(safeClubId, filterKey),
    queryFn: () => analyticsApi.getCompetitionsReport(safeClubId, filters),
    enabled: !authLoading && isAuthenticated && !!clubId && enabled,
    staleTime: 30 * 1000,
  });
}

/**
 * Retrieve financial and payment report (requires MANAGE_PAYMENTS).
 */
export function usePaymentsReport(
  clubId: string | null,
  filters?: AnalyticsQueryFilters,
  enabled: boolean = true
) {
  const { isAuthenticated, isLoading: authLoading } = useAuth();
  const safeClubId = clubId ?? '';
  const filterKey = filters ? JSON.stringify(filters) : '30d';
  return useQuery({
    queryKey: QUERY_KEYS.CLUB_ANALYTICS_PAYMENTS(safeClubId, filterKey),
    queryFn: () => analyticsApi.getPaymentsReport(safeClubId, filters),
    enabled: !authLoading && isAuthenticated && !!clubId && enabled,
    staleTime: 30 * 1000,
  });
}
