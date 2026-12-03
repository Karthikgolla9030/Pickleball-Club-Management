/**
 * Pickleball — Centralized Legal Document Reader Route
 *
 * Handles:
 * - /legal/player_terms (Player Terms of Service)
 * - /legal/privacy_policy (Privacy Policy — shared across Player & Club Side)
 * - /legal/club_terms (Club & Facility Terms of Service)
 * - /legal/club_agreement (Club/Facility Operating Agreement)
 */

import React from 'react';
import { useLocalSearchParams } from 'expo-router';

import { LegalDocumentLayout } from '@/components/legal/LegalDocumentLayout';

export default function LegalDocumentScreen() {
  const params = useLocalSearchParams<{ type?: string; version?: string }>();
  const documentType = (params.type || 'player_terms').toLowerCase();

  return (
    <LegalDocumentLayout
      documentType={documentType}
      version={params.version}
    />
  );
}
