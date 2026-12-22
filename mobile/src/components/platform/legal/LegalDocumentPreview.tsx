/**
 * LegalDocumentPreview
 *
 * Dedicated full-screen scrollable reader / preview for legal document versions.
 * Displays document title, version, status, effective date, and properly formatted
 * headings, paragraphs, numbered clauses, and bullet lists.
 * Never modifies or publishes the document.
 */

import React from 'react';
import { Platform, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native';
import { ArrowLeft, Calendar, CalendarCheck } from 'lucide-react-native';

import { AppText } from '@/components/AppText';
import { formatLegalDisplayDate } from './LegalDocumentHeader';
import {
  FormattedLegalText,
  LegalAudienceBadge,
  LegalStatusBadge,
} from './LegalSharedComponents';

export interface LegalDocumentPreviewProps {
  title: string;
  version: string;
  status: string;
  audienceLabel?: string;
  effectiveDate?: string | null;
  publishedAt?: string | null;
  changeSummary?: string | null;
  content?: string | null;
  backLabel?: string;
  onBack: () => void;
}

export function LegalDocumentPreview({
  title,
  version,
  status,
  audienceLabel,
  effectiveDate,
  publishedAt,
  changeSummary,
  content,
  backLabel = 'Back',
  onBack,
}: LegalDocumentPreviewProps) {
  const isDraft = (status || '').toLowerCase() === 'draft';

  return (
    <View style={styles.root}>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {/* Document Info Banner */}
        <View style={styles.metaCard}>
          <View style={styles.badgesRow}>
            <LegalStatusBadge status={status} size="md" />
            <View style={styles.versionPill}>
              <AppText style={styles.versionText}>v{version.replace(/^v/i, '')}</AppText>
            </View>
            {audienceLabel ? <LegalAudienceBadge audience={audienceLabel} /> : null}
          </View>

          <AppText style={styles.docTitle}>{title}</AppText>

          <View style={styles.datesRow}>
            <View style={styles.dateItem}>
              <Calendar size={14} color="#64748B" />
              <AppText style={styles.dateLabel}>
                Effective: {formatLegalDisplayDate(effectiveDate, 'Immediate')}
              </AppText>
            </View>

            {!isDraft && publishedAt ? (
              <View style={styles.dateItem}>
                <CalendarCheck size={14} color="#64748B" />
                <AppText style={styles.dateLabel}>
                  Published: {formatLegalDisplayDate(publishedAt, '—')}
                </AppText>
              </View>
            ) : null}
          </View>

          {changeSummary && changeSummary.trim() ? (
            <View style={styles.summaryBox}>
              <AppText style={styles.summaryLabel}>Change Summary</AppText>
              <AppText style={styles.summaryText}>{changeSummary.trim()}</AppText>
            </View>
          ) : null}
        </View>

        {/* Full Legal Text Body */}
        <View style={styles.contentCard}>
          <FormattedLegalText content={content} />
        </View>
      </ScrollView>

      {/* Clean Back Action Bar */}
      <View style={styles.footerBar}>
        <TouchableOpacity
          style={styles.backBtn}
          onPress={onBack}
          activeOpacity={0.75}
          accessibilityRole="button"
          accessibilityLabel={backLabel}
        >
          <ArrowLeft size={16} color="#0F2E28" strokeWidth={2.2} />
          <AppText style={styles.backBtnText} numberOfLines={1}>
            {backLabel}
          </AppText>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    maxWidth: 780,
    width: '100%',
    alignSelf: 'center',
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingBottom: 16,
    gap: 12,
  },
  metaCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 16,
    padding: 16,
    gap: 10,
    ...Platform.select({
      web: { boxShadow: '0 2px 6px rgba(15, 46, 40, 0.04)' },
      default: { elevation: 1 },
    }),
  },
  badgesRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  versionPill: {
    paddingHorizontal: 10,
    paddingVertical: 3.5,
    borderRadius: 999,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  versionText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#0F2E28',
  },
  docTitle: {
    fontSize: 17.5,
    fontWeight: '700',
    color: '#0F2E28',
    lineHeight: 24,
  },
  datesRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 14,
  },
  dateItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  dateLabel: {
    fontSize: 12.5,
    fontWeight: '500',
    color: '#64748B',
  },
  summaryBox: {
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
    gap: 2,
  },
  summaryLabel: {
    fontSize: 11.5,
    fontWeight: '600',
    color: '#64748B',
  },
  summaryText: {
    fontSize: 13.5,
    color: '#334155',
    lineHeight: 19,
  },
  contentCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 16,
    padding: 18,
    ...Platform.select({
      web: { boxShadow: '0 2px 6px rgba(15, 46, 40, 0.04)' },
      default: { elevation: 1 },
    }),
  },
  footerBar: {
    paddingTop: 10,
    paddingBottom: 6,
    backgroundColor: '#F8FAF9',
  },
  backBtn: {
    height: 44,
    borderRadius: 12,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  backBtnText: {
    fontSize: 14.5,
    fontWeight: '600',
    color: '#0F2E28',
  },
});
