/**
 * Aught2 Pickleball — Player Notifications Screen
 *
 * Uses the standardized shared NotificationsScreenView component
 * so Player Side and Club Side maintain identical UI and behavior.
 */

import React from 'react';

import { NotificationsScreenView } from '@/components';

export default function PlayerNotificationsScreen() {
  return (
    <NotificationsScreenView
      portal="player"
      fallbackBackRoute="/player/"
    />
  );
}
