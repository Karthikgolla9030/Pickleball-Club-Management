/**
 * Pickleball — Club Side Help & Support Screen
 *
 * Dedicated Help & Support route for club owners, managers, directors, and staff.
 * Preserves active club context while rendering the shared HelpSupportScreen system.
 */

import React from 'react';

import { HelpSupportScreen } from '@/components/support/HelpSupportScreen';
import { useActiveClub } from '@/hooks';

export default function ClubHelpSupportScreen() {
  const { clubId, clubName } = useActiveClub();

  return (
    <HelpSupportScreen
      mode="club"
      clubId={clubId}
      clubName={clubName}
    />
  );
}
