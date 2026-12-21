import React, { useState } from 'react';
import { PlatformShell } from '@/components/platform/PlatformShell';
import { HelpAndFaqsManager } from '@/components/platform/HelpAndFaqsManager';

export default function PlatformHelpFaqsScreen() {
  const [refreshTrigger, setRefreshTrigger] = useState(0);
  const [isRefreshing, setIsRefreshing] = useState(false);

  return (
    <PlatformShell
      activeTab="settings"
      title="Help & FAQs"
      showBack
      fallbackRoute="/platform/settings"
      onRefresh={() => setRefreshTrigger((c) => c + 1)}
      isRefreshing={isRefreshing}
      scrollable={false}
    >
      <HelpAndFaqsManager
        refreshTrigger={refreshTrigger}
        onRefreshingChange={setIsRefreshing}
      />
    </PlatformShell>
  );
}

