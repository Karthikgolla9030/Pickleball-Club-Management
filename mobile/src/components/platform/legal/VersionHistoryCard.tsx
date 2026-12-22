/**
 * VersionHistoryCard
 *
 * Compact navigation row card showing Version History count pill and chevron.
 * Tapping navigates to the dedicated VersionHistoryList view.
 */

import React from 'react';
import { Platform, StyleSheet, TouchableOpacity, View } from 'react-native';
import { ChevronRight, History } from 'lucide-react-native';

import { AppText } from '@/components/AppText';

export interface VersionHistoryCardProps {
  totalVersions: number;
  onPress: () => void;
}

export function VersionHistoryCard({
  totalVersions,
  onPress,
}: VersionHistoryCardProps) {
  return (
    <TouchableOpacity
      style={styles.card}
      onPress={onPress}
      activeOpacity={0.75}
      accessibilityRole="button"
      accessibilityLabel={`Version History, ${totalVersions} versions`}
    >
      <View style={styles.leftRow}>
        <View style={styles.iconWrap}>
          <History size={18} color="#334155" strokeWidth={2} />
        </View>
        <AppText style={styles.title} numberOfLines={1}>
          Version History
        </AppText>
        <View style={styles.countBadge}>
          <AppText style={styles.countText}>{totalVersions}</AppText>
        </View>
      </View>

      <ChevronRight size={17} color="#64748B" strokeWidth={2} />
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 16,
    paddingHorizontal: 16,
    paddingVertical: 14,
    gap: 12,
    ...Platform.select({
      web: { boxShadow: '0 2px 6px rgba(15, 46, 40, 0.04)' },
      default: { elevation: 1 },
    }),
  },
  leftRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    flex: 1,
    minWidth: 0,
  },
  iconWrap: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: '#F4F7F5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontSize: 15,
    fontWeight: '600',
    color: '#0F2E28',
    flexShrink: 1,
  },
  countBadge: {
    minWidth: 24,
    height: 24,
    paddingHorizontal: 8,
    borderRadius: 999,
    backgroundColor: '#EBF8EF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  countText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: '#15803D',
  },
});
