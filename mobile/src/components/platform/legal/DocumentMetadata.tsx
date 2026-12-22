/**
 * DocumentMetadata
 *
 * Document Information Card displaying:
 * - Effective Date & Published Date in a clean two-column layout (stacking on very narrow widths)
 * - Subtle horizontal divider
 * - Change Summary underneath
 */

import React from 'react';
import { Platform, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Calendar, CalendarCheck, FileText, ShieldCheck } from 'lucide-react-native';

import { AppText } from '@/components/AppText';
import { formatLegalDisplayDate } from './LegalDocumentHeader';

export interface DocumentMetadataProps {
  effectiveDate?: string | null;
  publishedAt?: string | null;
  changeSummary?: string | null;
  requiresRenewedAcceptance?: boolean;
  isDraftOnly?: boolean;
}

export function DocumentMetadata({
  effectiveDate,
  publishedAt,
  changeSummary,
  requiresRenewedAcceptance = false,
  isDraftOnly = false,
}: DocumentMetadataProps) {
  const { width } = useWindowDimensions();
  const stackDates = width < 340;

  return (
    <View style={styles.card}>
      {/* Top Dates Row */}
      <View style={[styles.datesContainer, stackDates && styles.datesContainerStacked]}>
        <View style={styles.dateCell}>
          <View style={styles.iconBox}>
            <Calendar size={17} color="#475569" strokeWidth={1.9} />
          </View>
          <View style={styles.dateTextCol}>
            <AppText style={styles.label}>Effective</AppText>
            <AppText style={styles.dateValue} numberOfLines={1}>
              {formatLegalDisplayDate(effectiveDate, 'Immediate')}
            </AppText>
          </View>
        </View>

        <View style={stackDates ? styles.horizontalDivider : styles.verticalDivider} />

        <View style={styles.dateCell}>
          <View style={styles.iconBox}>
            <CalendarCheck size={17} color="#475569" strokeWidth={1.9} />
          </View>
          <View style={styles.dateTextCol}>
            <AppText style={styles.label}>Published</AppText>
            <AppText style={styles.dateValue} numberOfLines={1}>
              {isDraftOnly ? 'Unpublished' : formatLegalDisplayDate(publishedAt, '—')}
            </AppText>
          </View>
        </View>
      </View>

      <View style={styles.divider} />

      {/* Change Summary Row */}
      <View style={styles.summaryRow}>
        <View style={styles.iconBoxTop}>
          <FileText size={17} color="#475569" strokeWidth={1.9} />
        </View>
        <View style={styles.summaryTextCol}>
          <AppText style={styles.label}>Change Summary</AppText>
          <AppText style={styles.summaryValue}>
            {changeSummary && changeSummary.trim()
              ? changeSummary.trim()
              : 'Initial baseline version.'}
          </AppText>
        </View>
      </View>

      {requiresRenewedAcceptance && (
        <>
          <View style={styles.divider} />
          <View style={styles.acceptanceRow}>
            <ShieldCheck size={15} color="#15803D" strokeWidth={2} />
            <AppText style={styles.acceptanceText}>
              Renewed acceptance required for active accounts
            </AppText>
          </View>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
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
  datesContainer: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  datesContainerStacked: {
    flexDirection: 'column',
    alignItems: 'stretch',
    gap: 12,
  },
  dateCell: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minWidth: 0,
  },
  iconBox: {
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconBoxTop: {
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  dateTextCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  verticalDivider: {
    width: 1,
    height: 32,
    backgroundColor: '#E2E8F0',
    marginHorizontal: 14,
  },
  horizontalDivider: {
    height: 1,
    backgroundColor: '#F1F5F9',
  },
  label: {
    fontSize: 12.5,
    fontWeight: '500',
    color: '#64748B',
  },
  dateValue: {
    fontSize: 14.5,
    fontWeight: '600',
    color: '#0F2E28',
  },
  divider: {
    height: 1,
    backgroundColor: '#F1F5F9',
    marginVertical: 14,
  },
  summaryRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  summaryTextCol: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  summaryValue: {
    fontSize: 14,
    fontWeight: '400',
    color: '#0F2E28',
    lineHeight: 20,
  },
  acceptanceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  acceptanceText: {
    flex: 1,
    fontSize: 12.5,
    fontWeight: '500',
    color: '#15803D',
  },
});
