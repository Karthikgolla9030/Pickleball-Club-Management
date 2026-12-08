/**
 * AppUpdateBanner
 *
 * Compact green-coordinated update notification banner rendered strictly
 * above the home-page promotional ads carousel ONLY when a genuine app update
 * is available via the Service Worker (`useAppUpdate`). Hidden otherwise.
 */

import React from 'react';
import { StyleSheet, TouchableOpacity, useWindowDimensions, View } from 'react-native';

import { AppText } from './AppText';
import { useAppUpdate } from '@/hooks';

export function AppUpdateBanner() {
  const { isUpdateAvailable, isApplying, applyUpdate } = useAppUpdate();
  const { width: windowWidth } = useWindowDimensions();

  if (!isUpdateAvailable) {
    return null;
  }

  const isNarrow = windowWidth < 360;

  return (
    <View
      style={[styles.banner, isNarrow && styles.bannerNarrow]}
      accessibilityRole="alert"
      accessibilityLabel="New update available"
    >
      <AppText
        style={[styles.messageText, isNarrow && styles.messageTextNarrow]}
        numberOfLines={1}
        ellipsizeMode="tail"
      >
        New update available!
      </AppText>

      <TouchableOpacity
        style={[
          styles.ctaButton,
          isNarrow && styles.ctaButtonNarrow,
          isApplying && styles.ctaButtonDisabled,
        ]}
        onPress={applyUpdate}
        disabled={isApplying}
        activeOpacity={0.85}
        accessibilityRole="button"
        accessibilityLabel="Update Now"
      >
        <AppText style={[styles.ctaText, isNarrow && styles.ctaTextNarrow]} numberOfLines={1}>
          {isApplying ? 'Updating...' : 'Update Now'}
        </AppText>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    backgroundColor: '#176B57',
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.14)',
    shadowColor: '#102F2B',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 6,
    elevation: 2,
  },
  bannerNarrow: {
    paddingHorizontal: 12,
    paddingVertical: 9,
    gap: 8,
  },
  messageText: {
    flex: 1,
    minWidth: 0,
    fontSize: 13.5,
    fontWeight: '700',
    color: '#FFFFFF',
    letterSpacing: -0.1,
  },
  messageTextNarrow: {
    fontSize: 12.5,
  },
  ctaButton: {
    flexShrink: 0,
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    paddingHorizontal: 13,
    paddingVertical: 7,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ctaButtonNarrow: {
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  ctaButtonDisabled: {
    opacity: 0.72,
  },
  ctaText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#103A2F',
    letterSpacing: 0.2,
  },
  ctaTextNarrow: {
    fontSize: 11.5,
  },
});
