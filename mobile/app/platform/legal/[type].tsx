import React, { useState } from 'react';
import { useLocalSearchParams } from 'expo-router';
import { PlatformShell } from '@/components/platform/PlatformShell';
import { HelpAndFaqsManager } from '@/components/platform/HelpAndFaqsManager';
import { LegalDocumentManager, LegalDocType } from '@/components/platform/LegalDocumentManager';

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
  let pageTitle = 'Player Terms of Service';
  if (rawType === 'club_terms' || rawType === 'club') {
    docType = 'club_terms';
    pageTitle = 'Club Terms of Service';
  } else if (rawType === 'privacy_policy' || rawType === 'privacy') {
    docType = 'privacy_policy';
    pageTitle = 'Privacy Policy';
  } else if (rawType === 'club_agreement' || rawType === 'agreement') {
    docType = 'club_agreement';
    pageTitle = 'Club Agreement';
  } else if (rawType === 'player_terms' || rawType === 'player') {
    docType = 'player_terms';
    pageTitle = 'Player Terms of Service';
  }

  return (
    <PlatformShell
      activeTab="settings"
      title={pageTitle}
      showBack
      fallbackRoute="/platform/settings"
      onRefresh={() => setRefreshTrigger((c) => c + 1)}
      isRefreshing={isRefreshing}
      scrollable={false}
    >
      <LegalDocumentManager
        documentType={docType}
        refreshTrigger={refreshTrigger}
        onRefreshingChange={setIsRefreshing}
      />
    </PlatformShell>
  );
}

