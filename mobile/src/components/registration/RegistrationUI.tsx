/**
 * Shared layout, header, & card primitives for Club and Player Registration screens.
 * Keeps spacing, header navigation, surface cards, section headings, borders,
 * shadows, and responsive content width consistent across both registration flows.
 */

import React from 'react';
import { Platform, Pressable, StyleProp, StyleSheet, View, ViewStyle } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ArrowLeft } from 'lucide-react-native';
import { AppText } from '../AppText';
import { Colors, Radius, Shadows, Spacing } from '@/theme';
import { safeGoBack } from '@/utils';

export const REGISTRATION_MAX_WIDTH = 620;

interface RegistrationHeaderProps {
  title: string;
  fallbackRoute?: string;
  onBack?: () => void;
  rightElement?: React.ReactNode;
}

export function RegistrationHeader({
  title,
  fallbackRoute = '/(auth)/login',
  onBack,
  rightElement,
}: RegistrationHeaderProps) {
  const insets = useSafeAreaInsets();
  const router = useRouter();

  const handleBack = () => {
    if (onBack) {
      onBack();
      return;
    }
    safeGoBack(router, fallbackRoute);
  };

  return (
    <View style={[styles.headerBar, { paddingTop: insets.top }]}>
      <View style={styles.headerInner}>
        <Pressable
          onPress={handleBack}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel="Go back"
          style={({ pressed, hovered }: any) => [
            styles.backButton,
            hovered && styles.backButtonHovered,
            pressed && styles.backButtonPressed,
          ]}
        >
          <ArrowLeft size={18} color={Colors.text.primary} strokeWidth={2.1} />
        </Pressable>

        <AppText style={styles.headerTitle} numberOfLines={1}>
          {title}
        </AppText>

        {rightElement ? (
          <View style={styles.headerRight}>{rightElement}</View>
        ) : (
          <View style={styles.headerSpacer} />
        )}
      </View>
    </View>
  );
}

interface RegistrationSectionCardProps {
  title?: string;
  subtitle?: string;
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}

export function RegistrationSectionCard({
  title,
  subtitle,
  children,
  style,
}: RegistrationSectionCardProps) {
  return (
    <View style={[styles.card, style]}>
      {title ? (
        <View style={styles.sectionHeader}>
          <AppText style={styles.sectionTitle}>{title}</AppText>
          {subtitle ? <AppText style={styles.sectionSubtitle}>{subtitle}</AppText> : null}
        </View>
      ) : null}
      <View style={styles.cardBody}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  headerBar: {
    backgroundColor: Colors.surface.default,
    borderBottomWidth: 1,
    borderBottomColor: Colors.surface.border,
  },
  headerInner: {
    width: '100%',
    maxWidth: REGISTRATION_MAX_WIDTH,
    alignSelf: 'center',
    minHeight: 54,
    paddingHorizontal: Spacing[4],
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing[3],
  },
  backButton: {
    width: 36,
    height: 36,
    borderRadius: Radius.full,
    backgroundColor: Colors.surface.default,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    ...(Platform.OS === 'web'
      ? ({ cursor: 'pointer', outlineStyle: 'none' } as any)
      : {}),
  },
  backButtonHovered: {
    backgroundColor: Colors.surface.elevated,
  },
  backButtonPressed: {
    backgroundColor: Colors.brand.primaryLight,
    borderColor: Colors.brand.primary,
  },
  headerTitle: {
    flex: 1,
    minWidth: 0,
    fontSize: 17,
    fontWeight: '600',
    color: Colors.text.primary,
    lineHeight: 22,
    letterSpacing: -0.2,
  },
  headerRight: {
    flexShrink: 0,
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  headerSpacer: {
    width: 36,
    flexShrink: 0,
  },
  card: {
    backgroundColor: Colors.surface.default,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    padding: Spacing[5], // 20px balanced padding
    gap: Spacing[3.5], // 14px internal rhythm
    ...Shadows.sm,
    shadowOpacity: 0.03,
    shadowRadius: 6,
    elevation: 1,
  },
  sectionHeader: {
    paddingBottom: Spacing[2.5],
    borderBottomWidth: 1,
    borderBottomColor: Colors.surface.borderLight,
    gap: 2,
  },
  sectionTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: Colors.text.primary,
    lineHeight: 23,
    letterSpacing: -0.2,
  },
  sectionSubtitle: {
    fontSize: 13.5,
    fontWeight: '400',
    color: Colors.text.secondary,
    lineHeight: 19,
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
  stepPill: {
    paddingHorizontal: Spacing[2.5],
    paddingVertical: 4,
    borderRadius: Radius.full,
    backgroundColor: Colors.brand.primaryLight,
    borderWidth: 1,
    borderColor: '#C5E8D5',
  },
  stepPillText: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.brand.primary,
    lineHeight: 16,
  },
});
