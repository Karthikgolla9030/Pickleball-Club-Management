/**
 * LegalDocumentLayout — Backwards-compatible wrapper around LegalDocumentViewer.
 */

import React from 'react';
import { LegalDocumentViewer } from './LegalDocumentViewer';
import type { LegalAudience } from './legalDocumentConfig';

export interface LegalDocumentLayoutProps {
  documentType: string;
  audience?: LegalAudience;
  version?: string;
}

export function LegalDocumentLayout({
  documentType,
  audience,
  version,
}: LegalDocumentLayoutProps) {
  return (
    <LegalDocumentViewer
      documentType={documentType}
      audience={audience}
      version={version}
    />
  );
}
