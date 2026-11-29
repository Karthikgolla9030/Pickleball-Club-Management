/**
 * Shared layout & card primitives for Club and Player Registration screens.
 * Keeps spacing, surface cards, section headings, borders, shadows, and
 * responsive content width consistent across both registration experiences.
 */

import React from 'react';
import { StyleProp, StyleSheet, View, ViewStyle } from 'react-native';
import { AppText } from '../AppText';
import { Colors, Radius, Shadows, Spacing } from '@/theme';

export const REGISTRATION_MAX_WIDTH = 600;

interface RegistrationSectionCardProps {
  title?: string;
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}

export function RegistrationSectionCard({
  title,
  children,
  style,
}: RegistrationSectionCardProps) {
  return (
    <View style={[styles.card, style]}>
      {title ? (
        <View style={styles.sectionHeader}>
          <AppText style={styles.sectionTitle}>{title}</AppText>
        </View>
      ) : null}
      <View style={styles.cardBody}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: Colors.surface.default,
    borderRadius: Radius.xl, // 16px clean card radius
    borderWidth: 1,
    borderColor: Colors.surface.border,
    padding: Spacing[5], // 20px balanced padding
    gap: Spacing[3.5], // 14px internal rhythm
    ...Shadows.sm,
    shadowOpacity: 0.04,
    shadowRadius: 8,
    elevation: 2,
  },
  sectionHeader: {
    paddingBottom: Spacing[2.5],
    borderBottomWidth: 1,
    borderBottomColor: Colors.surface.borderLight,
  },
  sectionTitle: {
    fontSize: 17.5,
    fontWeight: '700',
    color: Colors.text.primary,
    lineHeight: 22,
    letterSpacing: -0.2,
  },
  cardBody: {
    gap: Spacing[3.5], // 14px between fields
  },
});

export const registrationSharedStyles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: Colors.background.primary,
  },
  contentColumn: {
    width: '100%',
    maxWidth: REGISTRATION_MAX_WIDTH,
    alignSelf: 'center',
  },
  errorBanner: {
    backgroundColor: Colors.status.errorBg,
    borderRadius: Radius.md,
    paddingHorizontal: Spacing[3],
    paddingVertical: Spacing[2.5],
    borderWidth: 1,
    borderColor: Colors.status.error,
  },
  errorBannerText: {
    fontSize: 13,
    color: Colors.status.error,
    fontWeight: '500',
    textAlign: 'center',
    lineHeight: 18,
  },
  termsNoticeText: {
    fontSize: 12.5,
    color: Colors.text.secondary,
    textAlign: 'center',
    lineHeight: 18,
  },
  termsLink: {
    fontSize: 12.5,
    color: Colors.brand.primary,
    fontWeight: '600',
    textDecorationLine: 'underline',
  },
  primaryButton: {
    borderRadius: Radius.lg,
  },
});
