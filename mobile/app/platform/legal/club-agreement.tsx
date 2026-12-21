import React, { useState } from 'react';
import { PlatformShell } from '@/components/platform/PlatformShell';
import { LegalDocumentManager } from '@/components/platform/LegalDocumentManager';

export default function PlatformClubAgreementScreen() {
  const [refreshTrigger, setRefreshTrigger] = useState(0);
  const [isRefreshing, setIsRefreshing] = useState(false);

  return (
    <PlatformShell
      activeTab="settings"
      title="Club Agreement"
      showBack
      fallbackRoute="/platform/settings"
      onRefresh={() => setRefreshTrigger((c) => c + 1)}
      isRefreshing={isRefreshing}
      scrollable={false}
    >
      <LegalDocumentManager
        documentType="club_agreement"
        refreshTrigger={refreshTrigger}
        onRefreshingChange={setIsRefreshing}
      />
    </PlatformShell>
  );
}

