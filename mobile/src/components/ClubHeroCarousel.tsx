/**
 * Aught2 Pickleball — ClubHeroCarousel
 *
 * Promotional advertisement carousel for the Club Side Home page.
 * Renders the genuine app update banner (only when an update is waiting)
 * directly above club-scoped promotional advertisement cards without CTAs.
 * Clicking anywhere on an ad revalidates & opens the exact club content.
 */

import React from 'react';

import { HomeNavigationBanners } from './HomeNavigationBanners';
import { useActiveClub, useClubCarouselSlides, usePermission } from '@/hooks';

interface ClubHeroCarouselProps {
  clubId?: string | null;
  fallbackCoverUrl?: string | null;
  fallbackClubName?: string | null;
}

export function ClubHeroCarousel({
  clubId: propClubId,
}: ClubHeroCarouselProps = {}) {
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

  return (
    <HomeNavigationBanners
      ads={clubAds}
      portal="club"
      isTournamentDirector={isTournamentDirectorHome}
      resetKey={effectiveClubId}
      showClubAttribution={false}
      cardWidthRatio={0.93}
    />
  );
}
