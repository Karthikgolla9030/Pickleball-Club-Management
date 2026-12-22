/**
 * PlatformLegalDocScreen
 *
 * Shared screen wrapper connecting LegalDocumentManager with PlatformShell so
 * header titles, back navigation across sub-views, refresh action, and the
 * persistent PlatformBottomNav (More tab active) behave identically across
 * Player Terms, Club Terms, Privacy Policy, and Club Agreement.
 */

import React, { useCallback, useState } from 'react';
import { PlatformShell } from '@/components/platform/PlatformShell';
import {
  LegalDocType,
  LegalDocumentManager,
  LegalHeaderState,
} from '@/components/platform/LegalDocumentManager';
import { LEGAL_DOC_CONFIGS } from '@/components/platform/legal';

export function PlatformLegalDocScreen({
  documentType,
}: {
  documentType: LegalDocType;
}) {
  const defaultTitle =
    LEGAL_DOC_CONFIGS[documentType]?.title || 'Legal Document';
  const [refreshTrigger, setRefreshTrigger] = useState(0);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [headerState, setHeaderState] = useState<LegalHeaderState>({
    title: defaultTitle,
    showRefresh: true,
  });

  const handleHeaderStateChange = useCallback((next: LegalHeaderState) => {
    setHeaderState(next);
  }, []);

  return (
    <PlatformShell
      activeTab="settings"
      title={headerState.title}
      showBack
      onBack={headerState.onBack}
      fallbackRoute="/platform/settings"
      onRefresh={
        headerState.showRefresh
          ? () => setRefreshTrigger((c) => c + 1)
          : undefined
      }
      isRefreshing={isRefreshing}
      scrollable={false}
    >
      <LegalDocumentManager
        documentType={documentType}
        refreshTrigger={refreshTrigger}
        onRefreshingChange={setIsRefreshing}
        onHeaderStateChange={handleHeaderStateChange}
      />
    </PlatformShell>
  );
}
