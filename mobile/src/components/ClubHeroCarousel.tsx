/**
 * Aught2 Pickleball — ClubHeroCarousel
 *
 * Promotional advertisement carousel for the Club Side Home page.
 * Renders the genuine app update banner (only when an update is waiting)
 * directly above club-scoped promotional advertisement cards without a
 * welcome hero banner.
 */

import React, { useCallback } from 'react';
import { useRouter } from 'expo-router';

import { HomePromoAdItem, HomePromoSection } from './HomePromoAdsCarousel';
import { useActiveClub, useClubCarouselSlides, usePermission } from '@/hooks';
import { normalizeAppRoute } from '@/utils';

const TD_RESTRICTED_ROUTES = [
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

interface ClubHeroCarouselProps {
  clubId?: string | null;
  fallbackCoverUrl?: string | null;
  fallbackClubName?: string | null;
}

export function ClubHeroCarousel({
  clubId: propClubId,
}: ClubHeroCarouselProps = {}) {
  const router = useRouter();
  const { clubId: activeClubId } = useActiveClub();
  const permissions = usePermission();
  const effectiveClubId = propClubId ?? activeClubId;

  const isTournamentDirectorHome =
    permissions.isTournamentDirector ||
    (!permissions.canManageBookings &&
      !permissions.canManageMembers &&
      !permissions.canManageClub &&
      (permissions.canManageTournaments || permissions.canManageLeagues));

  const { slides: clubAds = [] } = useClubCarouselSlides(effectiveClubId, true);

  const handlePressAd = useCallback(
    (ad: HomePromoAdItem) => {
      const normalized = normalizeAppRoute(ad.cta_route);
      if (normalized) {
        const blocked =
          isTournamentDirectorHome &&
          TD_RESTRICTED_ROUTES.some((r) => normalized.startsWith(r));
        router.push((blocked ? '/club-portal/tournaments' : normalized) as any);
      }
    },
    [isTournamentDirectorHome, router]
  );

  return (
    <HomePromoSection
      ads={clubAds}
      onPressAd={handlePressAd}
      resetKey={effectiveClubId}
      showClubAttribution={false}
    />
  );
}
