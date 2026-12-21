import React, { useState } from 'react';
import { PlatformShell } from '@/components/platform/PlatformShell';
import { LegalDocumentManager } from '@/components/platform/LegalDocumentManager';

export default function PlatformClubTermsScreen() {
  const [refreshTrigger, setRefreshTrigger] = useState(0);
  const [isRefreshing, setIsRefreshing] = useState(false);

  return (
    <PlatformShell
      activeTab="settings"
      title="Club Terms of Service"
      showBack
      fallbackRoute="/platform/settings"
      onRefresh={() => setRefreshTrigger((c) => c + 1)}
      isRefreshing={isRefreshing}
      scrollable={false}
    >
      <LegalDocumentManager
        documentType="club_terms"
        refreshTrigger={refreshTrigger}
        onRefreshingChange={setIsRefreshing}
      />
    </PlatformShell>
  );
}

