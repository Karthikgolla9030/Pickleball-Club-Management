/**
 * Pickleball Multi-Club Platform — Platform Admin Navigation Drawer
 *
 * Reuses the unified AppDrawer component in `mode="platform"` so that
 * drawer dimensions, corners, shadow, typography, item height/spacing,
 * active/pressed states, close button, Sign Out button, and branding footer
 * match Club Side and Player Side 100%, while rendering Platform Admin routes
 * and badge counts.
 */

import React from 'react';

import { AppDrawer } from '@/components/AppDrawer';
import { PlatformOwnerProfile } from '@/services/api/clubApplications';

interface PlatformDrawerProps {
  adminUser: PlatformOwnerProfile | null;
  counts?: {
    pendingApplications?: number;
    openTickets?: number;
  };
}

export function PlatformDrawer({ adminUser, counts }: PlatformDrawerProps) {
  return (
    <AppDrawer
      mode="platform"
      platformProfile={adminUser}
      platformBadgeCounts={counts}
    />
  );
}
