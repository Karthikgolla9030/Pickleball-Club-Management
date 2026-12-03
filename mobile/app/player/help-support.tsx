/**
 * Pickleball — Player Side Help & Support Screen
 *
 * Dedicated Help & Support route for players, preserving player-specific
 * knowledge base topics and personal support tickets.
 */

import React from 'react';

import { HelpSupportScreen } from '@/components/support/HelpSupportScreen';

export default function PlayerHelpSupportScreen() {
  return <HelpSupportScreen mode="player" />;
}
