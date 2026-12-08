/**
 * Promotional Ad Click Resolution & Safe Navigation
 *
 * Calls backend GET /api/v1/promotional-ads/{ad_id}/resolve at click time so every tap:
 * 1. Revalidates membership, targeting, schedule, and club active status.
 * 2. Verifies the promoted content still exists, belongs to the owning club, and is accessible.
 * 3. Navigates to the canonical route + record ID/club params, or reports unavailability.
 */

import { clubAssetsApi } from '@/services/api';
import type { ResolvedAdDestination } from '@/types';

export type PromoNavigationRouter = {
  push: (href: any) => void;
};

export const TD_RESTRICTED_CLUB_ROUTES = [
  '/club-portal/members',
  '/club-portal/membership-requests',
  '/club-portal/courts',
  '/club-portal/bookings',
  '/club-portal/memberships',
  '/club-portal/payments',
  '/club-portal/analytics',
  '/club-portal/events',
  '/club-portal/event-details',
  '/club-portal/lessons',
  '/club-portal/lesson-details',
  '/club-portal/club-details',
];

export interface ResolveAdNavigationResult {
  navigated: boolean;
  unavailableReason?: string;
}

export async function resolveAndNavigatePromoAd(options: {
  adId: string;
  portal: 'player' | 'club';
  router: PromoNavigationRouter;
  isTournamentDirector?: boolean;
}): Promise<ResolveAdNavigationResult> {
  const { adId, portal, router, isTournamentDirector = false } = options;

  try {
    const resolved: ResolvedAdDestination = await clubAssetsApi.resolvePromotionalAd(adId, portal);
    if (!resolved.valid || !resolved.target_route) {
      return {
        navigated: false,
        unavailableReason:
          resolved.reason || 'This promoted content is no longer available.',
      };
    }

    let pathname = resolved.target_route;
    let params = resolved.target_params || {};

    if (
      portal === 'club' &&
      isTournamentDirector &&
      TD_RESTRICTED_CLUB_ROUTES.some((prefix) => pathname.startsWith(prefix))
    ) {
      pathname = '/club-portal/tournaments';
      params = {};
    }

    router.push({
      pathname,
      params,
    } as any);

    return { navigated: true };
  } catch (err: any) {
    const detail = err?.data?.detail || err?.message;
    return {
      navigated: false,
      unavailableReason:
        typeof detail === 'string' && detail.trim().length > 0
          ? detail
          : 'Unable to open this promotion right now. Please try again later.',
    };
  }
}
