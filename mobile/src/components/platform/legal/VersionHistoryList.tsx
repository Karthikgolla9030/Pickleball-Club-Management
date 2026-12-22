/**
 * VersionHistoryList
 *
 * Dedicated version history screen displaying all versions in descending order (newest first).
 * Shows version number, status badge, published date, effective date, change summary,
 * and a read-only View action (plus Edit / Publish actions for Draft versions).
 */

import React, { useMemo } from 'react';
import { Platform, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native';
import { Edit2, Eye, History, Send } from 'lucide-react-native';

import { AppText } from '@/components/AppText';
import type { LegalDocumentVersionItem } from '@/services/api';
import { formatLegalDisplayDate } from './LegalDocumentHeader';
import { LegalEmptyState, LegalStatusBadge } from './LegalSharedComponents';

export interface VersionHistoryListProps {
  versions: LegalDocumentVersionItem[];
  onViewVersion: (ver: LegalDocumentVersionItem) => void;
  onEditDraft?: (ver: LegalDocumentVersionItem) => void;
  onPublishDraft?: (ver: LegalDocumentVersionItem) => void;
}

function parseVersionTuple(versionStr?: string | null): [number, number, number] {
  const parts = String(versionStr || '0')
    .replace(/^v/i, '')
    .split('.')
    .map((p) => parseInt(p, 10) || 0);
  return [parts[0] || 0, parts[1] || 0, parts[2] || 0];
}

export function VersionHistoryList({
  versions,
  onViewVersion,
  onEditDraft,
  onPublishDraft,
}: VersionHistoryListProps) {
  const sortedVersions = useMemo(() => {
    return [...versions].sort((a, b) => {
      const timeA = new Date(a.published_at || a.created_at || 0).getTime();
      const timeB = new Date(b.published_at || b.created_at || 0).getTime();
      if (timeB !== timeA) return timeB - timeA;
      const [ma, mia, pa] = parseVersionTuple(a.version);
      const [mb, mib, pb] = parseVersionTuple(b.version);
      if (mb !== ma) return mb - ma;
      if (mib !== mia) return mib - mia;
      return pb - pa;
    });
  }, [versions]);

  if (sortedVersions.length === 0) {
    return (
      <View style={styles.emptyWrap}>
        <LegalEmptyState
          icon={History}
          title="No Versions Recorded"
          description="Version history will appear here once the first draft or published version is saved."
        />
      </View>
    );
  }

  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={styles.listContent}
      showsVerticalScrollIndicator={false}
    >
      {sortedVersions.map((ver) => {
        const isDraft = (ver.status || '').toLowerCase() === 'draft';
        return (
          <View key={ver.id} style={styles.card}>
            {/* Top Row: Version + Status + View / Draft Actions */}
            <View style={styles.topRow}>
              <View style={styles.topLeft}>
                <View style={styles.versionBadge}>
                  <AppText style={styles.versionBadgeText}>
                    v{ver.version.replace(/^v/i, '')}
                  </AppText>
                </View>
                <LegalStatusBadge status={ver.status} size="sm" />
              </View>

              <View style={styles.actionsRow}>
                <TouchableOpacity
                  style={styles.viewBtn}
                  onPress={() => onViewVersion(ver)}
                  activeOpacity={0.75}
                  accessibilityRole="button"
                  accessibilityLabel={`View version ${ver.version}`}
                >
                  <Eye size={14} color="#0F2E28" strokeWidth={2} />
                  <AppText style={styles.viewBtnText}>View</AppText>
                </TouchableOpacity>

                {isDraft && onEditDraft ? (
                  <TouchableOpacity
                    style={styles.iconBtn}
                    onPress={() => onEditDraft(ver)}
                    activeOpacity={0.75}
                    accessibilityRole="button"
                    accessibilityLabel={`Edit draft ${ver.version}`}
                  >
                    <Edit2 size={14} color="#0F2E28" strokeWidth={2} />
                  </TouchableOpacity>
                ) : null}

                {isDraft && onPublishDraft ? (
                  <TouchableOpacity
                    style={styles.publishBtn}
                    onPress={() => onPublishDraft(ver)}
                    activeOpacity={0.8}
                    accessibilityRole="button"
                    accessibilityLabel={`Publish draft ${ver.version}`}
                  >
                    <Send size={12.5} color="#FFFFFF" strokeWidth={2} />
                    <AppText style={styles.publishBtnText}>Publish</AppText>
                  </TouchableOpacity>
                ) : null}
              </View>
            </View>

            {/* Dates Row */}
            <View style={styles.datesGrid}>
              <View style={styles.dateCol}>
                <AppText style={styles.metaLabel}>Published Date</AppText>
                <AppText style={styles.metaValue}>
                  {isDraft
                    ? 'Draft (Unpublished)'
                    : formatLegalDisplayDate(ver.published_at || ver.created_at, '—')}
                </AppText>
              </View>

              <View style={styles.dateCol}>
                <AppText style={styles.metaLabel}>Effective Date</AppText>
                <AppText style={styles.metaValue}>
                  {formatLegalDisplayDate(ver.effective_date, 'Immediate')}
                </AppText>
              </View>
            </View>

            {/* Summary */}
            {ver.change_summary && ver.change_summary.trim() ? (
              <View style={styles.summaryRow}>
                <AppText style={styles.summaryText}>{ver.change_summary.trim()}</AppText>
              </View>
            ) : null}
          </View>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  emptyWrap: {
    paddingTop: 12,
    maxWidth: 780,
    width: '100%',
    alignSelf: 'center',
  },
  scroll: {
    flex: 1,
    maxWidth: 780,
    width: '100%',
    alignSelf: 'center',
  },
  listContent: {
    paddingBottom: 20,
    gap: 12,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 16,
    padding: 16,
    gap: 12,
    ...Platform.select({
      web: { boxShadow: '0 2px 6px rgba(15, 46, 40, 0.04)' },
      default: { elevation: 1 },
    }),
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    flexWrap: 'wrap',
  },
  topLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  versionBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
    backgroundColor: '#F4F7F5',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  versionBadgeText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0F2E28',
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  viewBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 34,
    paddingHorizontal: 12,
    borderRadius: 9,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  viewBtnText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: '#0F2E28',
  },
  iconBtn: {
    width: 34,
    height: 34,
    borderRadius: 9,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  publishBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 34,
    paddingHorizontal: 12,
    borderRadius: 9,
    backgroundColor: '#15803D',
  },
  publishBtnText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: '#FFFFFF',
  },
  datesGrid: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  dateCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  metaLabel: {
    fontSize: 11.5,
    fontWeight: '500',
    color: '#64748B',
  },
  metaValue: {
    fontSize: 13.5,
    fontWeight: '600',
    color: '#0F2E28',
  },
  summaryRow: {
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  summaryText: {
    fontSize: 13,
    color: '#475569',
    lineHeight: 19,
  },
});
