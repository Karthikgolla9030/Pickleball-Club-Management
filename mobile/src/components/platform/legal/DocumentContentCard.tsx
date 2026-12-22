/**
 * DocumentContentCard
 *
 * Clean navigation card for viewing the full legal document content on a dedicated reader screen.
 * Keeps the management overview uncluttered by not inlining lengthy legal clauses.
 */

import React from 'react';
import { Platform, StyleSheet, TouchableOpacity, View } from 'react-native';
import { ChevronRight, FileText } from 'lucide-react-native';

import { AppText } from '@/components/AppText';

export interface DocumentContentCardProps {
  onPress: () => void;
  disabled?: boolean;
}

export function DocumentContentCard({
  onPress,
  disabled = false,
}: DocumentContentCardProps) {
  return (
    <TouchableOpacity
      style={[styles.card, disabled && styles.cardDisabled]}
      onPress={onPress}
      disabled={disabled}
      activeOpacity={0.75}
      accessibilityRole="button"
      accessibilityLabel="View document content"
    >
      <View style={styles.leftRow}>
        <View style={styles.iconWrap}>
          <FileText size={18} color="#15803D" strokeWidth={2} />
        </View>
        <AppText style={styles.title} numberOfLines={1}>
          Document Content
        </AppText>
      </View>

      <View style={styles.rightRow}>
        <AppText style={styles.actionText}>View</AppText>
        <ChevronRight size={17} color="#15803D" strokeWidth={2.2} />
      </View>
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
  cardDisabled: {
    opacity: 0.55,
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
    backgroundColor: '#EBF8EF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontSize: 15,
    fontWeight: '600',
    color: '#0F2E28',
    flexShrink: 1,
  },
  rightRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    flexShrink: 0,
  },
  actionText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#15803D',
  },
});
