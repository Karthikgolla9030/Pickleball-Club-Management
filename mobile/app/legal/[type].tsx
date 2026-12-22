/**
 * Pickleball — Centralized Legal Document Reader Route
 *
 * Handles Player & Club legal documents through the shared LegalDocumentViewer:
 * - /legal/player_terms (Player Terms of Service)
 * - /legal/privacy_policy?audience=player (Player Privacy Policy)
 * - /legal/club_terms (Club Terms of Service)
 * - /legal/privacy_policy?audience=club (Club Privacy Policy)
 * - /legal/club_agreement (Club Operating Agreement)
 */

import React from 'react';
import { useLocalSearchParams } from 'expo-router';

import { LegalDocumentViewer } from '@/components/legal/LegalDocumentViewer';
import type { LegalAudience } from '@/components/legal/legalDocumentConfig';

export default function LegalDocumentScreen() {
  const params = useLocalSearchParams<{
    type?: string;
    version?: string;
    audience?: string;
  }>();
  const documentType = (params.type || 'player_terms').toLowerCase();
  const rawAudience = (params.audience || '').toLowerCase();
  const audience: LegalAudience | undefined =
    rawAudience === 'club' ? 'club' : rawAudience === 'player' ? 'player' : undefined;

  return (
    <LegalDocumentViewer
      documentType={documentType}
      audience={audience}
      version={params.version}
    />
  );
}
