/**
 * LegalDocumentHeader
 *
 * Shared header component and metadata registry for the four Platform Admin
 * Legal Document Management sections:
 * - Player Terms of Service
 * - Club Terms of Service
 * - Privacy Policy
 * - Club Agreement
 */

import React from 'react';
import {
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import { ArrowLeft, RefreshCw } from 'lucide-react-native';

import { AppText } from '@/components/AppText';

export type LegalDocType =
  | 'player_terms'
  | 'player_privacy'
  | 'club_terms'
  | 'club_privacy'
  | 'club_agreement';

export interface LegalDocMetaConfig {
  type: LegalDocType;
  title: string;
  defaultDocumentTitle: string;
  audienceLabel: string;
  settingsDescription: string;
}

export const LEGAL_DOC_CONFIGS: Record<LegalDocType, LegalDocMetaConfig> = {
  player_terms: {
    type: 'player_terms',
    title: 'Player Terms of Service',
    defaultDocumentTitle: 'Player Terms of Service',
    audienceLabel: 'Players',
    settingsDescription: 'Manage player terms and version history.',
  },
  player_privacy: {
    type: 'player_privacy',
    title: 'Player Privacy Policy',
    defaultDocumentTitle: 'Player Privacy Policy',
    audienceLabel: 'Players',
    settingsDescription: 'Manage player privacy policy and version history.',
  },
  club_terms: {
    type: 'club_terms',
    title: 'Club Terms of Service',
    defaultDocumentTitle: 'Club Terms of Service',
    audienceLabel: 'Clubs',
    settingsDescription: 'Manage club terms and version history.',
  },
  club_privacy: {
    type: 'club_privacy',
    title: 'Club Privacy Policy',
    defaultDocumentTitle: 'Club Privacy Policy',
    audienceLabel: 'Clubs',
    settingsDescription: 'Manage club privacy policy and version history.',
  },
  club_agreement: {
    type: 'club_agreement',
    title: 'Club Operating Agreement',
    defaultDocumentTitle: 'Club Operating Agreement',
    audienceLabel: 'Clubs',
    settingsDescription: 'Manage club operating agreements and version history.',
  },
};

export function formatLegalDisplayDate(
  iso?: string | null,
  fallback = 'Not set'
): string {
  if (!iso) return fallback;
  try {
    const parsed = new Date(iso);
    if (isNaN(parsed.getTime())) return fallback;
    return parsed.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  } catch {
    return fallback;
  }
}

export function getNextLegalVersionNumber(
  versions: Array<{ version?: string | null }>
): string {
  let maxMajor = 1;
  let maxMinor = 0;
  let foundAny = false;

  for (const item of versions) {
    const raw = (item.version || '').trim().replace(/^v/i, '');
    const match = raw.match(/^(\d+)(?:\.(\d+))?/);
    if (!match) continue;
    const major = parseInt(match[1], 10);
    const minor = match[2] !== undefined ? parseInt(match[2], 10) : 0;
    if (!isNaN(major) && !isNaN(minor)) {
      if (!foundAny || major > maxMajor || (major === maxMajor && minor > maxMinor)) {
        maxMajor = major;
        maxMinor = minor;
        foundAny = true;
      }
    }
  }

  if (!foundAny) return '1.0';
  return `${maxMajor}.${maxMinor + 1}`;
}

export interface LegalDocumentHeaderProps {
  title: string;
  onBack: () => void;
  onRefresh?: () => void;
  isRefreshing?: boolean;
}

export function LegalDocumentHeader({
  title,
  onBack,
  onRefresh,
  isRefreshing = false,
}: LegalDocumentHeaderProps) {
  return (
    <View style={styles.header}>
      <TouchableOpacity
        style={styles.iconBtn}
        onPress={onBack}
        activeOpacity={0.7}
        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        accessibilityLabel="Go back"
        accessibilityRole="button"
      >
        <ArrowLeft size={21} color="#0F2E28" strokeWidth={2.2} />
      </TouchableOpacity>

      <AppText style={styles.title} numberOfLines={1}>
        {title}
      </AppText>

      {onRefresh ? (
        <TouchableOpacity
          style={styles.iconBtn}
          onPress={onRefresh}
          disabled={isRefreshing}
          activeOpacity={0.7}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          accessibilityLabel="Refresh document"
          accessibilityRole="button"
        >
          <RefreshCw
            size={19}
            color={isRefreshing ? '#94A3B8' : '#0F2E28'}
            strokeWidth={2.1}
          />
        </TouchableOpacity>
      ) : (
        <View style={styles.iconSpacer} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    height: 52,
    paddingHorizontal: 4,
    marginBottom: 8,
  },
  iconBtn: {
    width: 38,
    height: 38,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconSpacer: {
    width: 38,
    height: 38,
  },
  title: {
    flex: 1,
    fontSize: 18,
    fontWeight: '700',
    color: '#0F2E28',
    marginLeft: 4,
  },
});
