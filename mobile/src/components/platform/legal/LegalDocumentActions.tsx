/**
 * LegalDocumentActions
 *
 * Equal-height bottom action bar displayed cleanly above the existing bottom navigation:
 * - Secondary outlined Preview button
 * - Primary green + New Version button
 */

import React from 'react';
import { Platform, StyleSheet, TouchableOpacity, View } from 'react-native';
import { Eye, Plus } from 'lucide-react-native';

import { AppText } from '@/components/AppText';

export interface LegalDocumentActionsProps {
  onPreview: () => void;
  onNewVersion: () => void;
  previewDisabled?: boolean;
}

export function LegalDocumentActions({
  onPreview,
  onNewVersion,
  previewDisabled = false,
}: LegalDocumentActionsProps) {
  return (
    <View style={styles.container}>
      <TouchableOpacity
        style={[styles.secondaryBtn, previewDisabled && styles.btnDisabled]}
        onPress={onPreview}
        disabled={previewDisabled}
        activeOpacity={0.75}
        accessibilityRole="button"
        accessibilityLabel="Preview document"
      >
        <Eye size={16} color="#0F2E28" strokeWidth={2} />
        <AppText style={styles.secondaryBtnText} numberOfLines={1}>
          Preview
        </AppText>
      </TouchableOpacity>

      <TouchableOpacity
        style={styles.primaryBtn}
        onPress={onNewVersion}
        activeOpacity={0.82}
        accessibilityRole="button"
        accessibilityLabel="Create new version"
      >
        <Plus size={16} color="#FFFFFF" strokeWidth={2.3} />
        <AppText style={styles.primaryBtnText} numberOfLines={1}>
          New Version
        </AppText>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingTop: 10,
    paddingBottom: 6,
    backgroundColor: '#F8FAF9',
  },
  secondaryBtn: {
    flex: 1,
    height: 46,
    borderRadius: 12,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 12,
    ...Platform.select({
      web: { boxShadow: '0 1px 3px rgba(15, 46, 40, 0.04)' },
      default: { elevation: 1 },
    }),
  },
  secondaryBtnText: {
    fontSize: 14.5,
    fontWeight: '600',
    color: '#0F2E28',
  },
  primaryBtn: {
    flex: 1,
    height: 46,
    borderRadius: 12,
    backgroundColor: '#15803D',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 12,
    ...Platform.select({
      web: { boxShadow: '0 2px 6px rgba(21, 128, 61, 0.18)' },
      default: { elevation: 2 },
    }),
  },
  primaryBtnText: {
    fontSize: 14.5,
    fontWeight: '600',
    color: '#FFFFFF',
  },
  btnDisabled: {
    opacity: 0.5,
  },
});
