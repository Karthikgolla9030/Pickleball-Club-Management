/**
 * DocumentStatus
 *
 * Compact status pills matching the reference layout:
 * - Published / Draft pill with green/amber indicator dot
 * - Version number pill (v1.0, v1.1, ...)
 * - Applicable audience pill (Players / Clubs / All Users)
 * - Optional subtle clickable pill when an unpublished Draft also exists
 */

import React from 'react';
import { Platform, StyleSheet, TouchableOpacity, View } from 'react-native';
import { ChevronRight } from 'lucide-react-native';

import { AppText } from '@/components/AppText';
import type { LegalDocumentVersionItem } from '@/services/api';

export interface DocumentStatusProps {
  status: 'published' | 'draft' | 'archived' | 'unset';
  version?: string | null;
  audienceLabel: string;
  pendingDraft?: LegalDocumentVersionItem | null;
  onPressPendingDraft?: (draft: LegalDocumentVersionItem) => void;
}

export function DocumentStatus({
  status,
  version,
  audienceLabel,
  pendingDraft,
  onPressPendingDraft,
}: DocumentStatusProps) {
  const isPublished = status === 'published';
  const isDraft = status === 'draft';

  const statusText = isPublished
    ? 'Published'
    : isDraft
      ? 'Draft'
      : 'Unpublished';

  return (
    <View style={styles.wrapper}>
      <View style={styles.pillsRow}>
        {/* Status Pill */}
        <View
          style={[
            styles.statusPill,
            isPublished
              ? styles.statusPillPublished
              : isDraft
                ? styles.statusPillDraft
                : styles.statusPillNeutral,
          ]}
        >
          <View
            style={[
              styles.statusDot,
              isPublished
                ? styles.dotPublished
                : isDraft
                  ? styles.dotDraft
                  : styles.dotNeutral,
            ]}
          />
          <AppText
            style={[
              styles.statusText,
              isPublished
                ? styles.textPublished
                : isDraft
                  ? styles.textDraft
                  : styles.textNeutral,
            ]}
          >
            {statusText}
          </AppText>
        </View>

        {/* Version Pill */}
        {version ? (
          <View style={styles.neutralPill}>
            <AppText style={styles.versionText}>v{version.replace(/^v/i, '')}</AppText>
          </View>
        ) : null}

        {/* Audience Pill */}
        <View style={styles.neutralPill}>
          <AppText style={styles.audienceText}>{audienceLabel}</AppText>
        </View>
      </View>

      {/* Subtle Pending Draft Chip when a published version already exists */}
      {isPublished && pendingDraft && onPressPendingDraft && (
        <TouchableOpacity
          style={styles.pendingDraftRow}
          onPress={() => onPressPendingDraft(pendingDraft)}
          activeOpacity={0.75}
          accessibilityRole="button"
          accessibilityLabel={`Resume draft version ${pendingDraft.version}`}
        >
          <View style={[styles.statusDot, styles.dotDraft]} />
          <AppText style={styles.pendingDraftText} numberOfLines={1}>
            Draft v{pendingDraft.version.replace(/^v/i, '')} in progress — tap to edit or publish
          </AppText>
          <ChevronRight size={15} color="#B45309" strokeWidth={2} />
        </TouchableOpacity>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    gap: 10,
  },
  pillsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  statusPillPublished: {
    backgroundColor: '#EBF8EF',
    borderColor: '#CBEBD4',
  },
  statusPillDraft: {
    backgroundColor: '#FFFBEB',
    borderColor: '#FDE68A',
  },
  statusPillNeutral: {
    backgroundColor: '#F1F5F9',
    borderColor: '#E2E8F0',
  },
  statusDot: {
    width: 6.5,
    height: 6.5,
    borderRadius: 4,
  },
  dotPublished: {
    backgroundColor: '#16A34A',
  },
  dotDraft: {
    backgroundColor: '#D97706',
  },
  dotNeutral: {
    backgroundColor: '#64748B',
  },
  statusText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  textPublished: {
    color: '#15803D',
  },
  textDraft: {
    color: '#B45309',
  },
  textNeutral: {
    color: '#475569',
  },
  neutralPill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    ...Platform.select({
      web: { boxShadow: '0 1px 2px rgba(15, 46, 40, 0.03)' },
      default: { elevation: 1 },
    }),
  },
  versionText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: '#0F2E28',
  },
  audienceText: {
    fontSize: 12.5,
    fontWeight: '500',
    color: '#334155',
  },
  pendingDraftRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 12,
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
  },
  pendingDraftText: {
    flex: 1,
    fontSize: 12.5,
    fontWeight: '500',
    color: '#92400E',
  },
});
