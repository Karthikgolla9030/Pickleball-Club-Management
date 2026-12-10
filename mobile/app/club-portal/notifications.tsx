/**
 * Aught2 Pickleball — Club-Side Notifications Screen
 *
 * Uses the standardized shared NotificationsScreenView component scoped to
 * the active club so Club Side matches Player Side identically.
 */

import React from 'react';

import { NotificationsScreenView } from '@/components';
import { useActiveClub } from '@/hooks';

export default function ClubNotificationsScreen() {
  const { clubId } = useActiveClub();

  return (
    <NotificationsScreenView
      portal="club"
      clubId={clubId}
      fallbackBackRoute="/club-portal/"
    />
  );
}
