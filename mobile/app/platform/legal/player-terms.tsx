import React from 'react';
import { PlatformShell } from '@/components/platform/PlatformShell';
import { LegalDocumentManager } from '@/components/platform/LegalDocumentManager';

export default function PlatformPlayerTermsScreen() {
  return (
    <PlatformShell
      activeTab="settings"
      title="Player Terms of Service"
      showBack
      fallbackRoute="/platform/settings"
      scrollable={false}
    >
      <LegalDocumentManager documentType="player_terms" />
    </PlatformShell>
  );
}

