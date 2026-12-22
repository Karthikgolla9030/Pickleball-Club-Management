import React, { useState } from 'react';
import { useLocalSearchParams } from 'expo-router';
import { PlatformShell } from '@/components/platform/PlatformShell';
import { HelpAndFaqsManager } from '@/components/platform/HelpAndFaqsManager';
import { LegalDocType } from '@/components/platform/LegalDocumentManager';
import { PlatformLegalDocScreen } from '@/components/platform/legal';

export default function PlatformLegalDynamicScreen() {
  const params = useLocalSearchParams<{ type?: string }>();
  const rawType = (params.type || '').toLowerCase().replace(/-/g, '_');
  const [refreshTrigger, setRefreshTrigger] = useState(0);
  const [isRefreshing, setIsRefreshing] = useState(false);

  if (rawType === 'help_faqs' || rawType === 'help' || rawType === 'faqs') {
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

  let docType: LegalDocType = 'player_terms';
  if (rawType === 'club_terms' || rawType === 'club') {
    docType = 'club_terms';
  } else if (rawType === 'player_privacy') {
    docType = 'player_privacy';
  } else if (rawType === 'club_privacy') {
    docType = 'club_privacy';
  } else if (rawType === 'privacy_policy' || rawType === 'privacy') {
    docType = 'player_privacy';
  } else if (rawType === 'club_agreement' || rawType === 'agreement') {
    docType = 'club_agreement';
  } else if (rawType === 'player_terms' || rawType === 'player') {
    docType = 'player_terms';
  }

  return <PlatformLegalDocScreen documentType={docType} />;
}

