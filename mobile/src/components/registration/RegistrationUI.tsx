/**
 * Shared layout, header, stepper, & card primitives for Club and Player Registration screens.
 * Keeps spacing, header navigation, surface cards, section headings, borders,
 * shadows, and responsive content width consistent across both registration flows.
 */

import React from 'react';
import {
  Platform,
  Pressable,
  StyleProp,
  StyleSheet,
  useWindowDimensions,
  View,
  ViewStyle,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ArrowLeft, Check, ChevronDown, ChevronUp } from 'lucide-react-native';
import { AppText } from '../AppText';
import { Colors, Radius, Shadows, Spacing } from '@/theme';
import { safeGoBack } from '@/utils';

export const REGISTRATION_MAX_WIDTH = 580;

interface RegistrationHeaderProps {
  title: string;
  subtitle?: string;
  fallbackRoute?: string;
  onBack?: () => void;
  rightElement?: React.ReactNode;
}

export function RegistrationHeader({
  title,
  subtitle,
  fallbackRoute = '/(auth)/login',
  onBack,
  rightElement,
}: RegistrationHeaderProps) {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { width } = useWindowDimensions();
  const isCompactWidth = width < 400;

  const handleBack = () => {
    if (onBack) {
      onBack();
      return;
    }
    safeGoBack(router, fallbackRoute);
  };

  return (
    <View style={[styles.headerBar, { paddingTop: Math.max(insets.top, 8) + 6 }]}>
      <View style={styles.headerInner}>
        <View style={styles.headerTopRow}>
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

          <AppText
            style={[styles.headerTitle, isCompactWidth && styles.headerTitleCompact]}
            numberOfLines={1}
          >
            {title}
          </AppText>

          {rightElement ? (
            <View style={styles.headerRight}>{rightElement}</View>
          ) : (
            <View style={styles.headerSpacer} />
          )}
        </View>

        {subtitle ? (
          <AppText style={styles.headerSubtitle}>{subtitle}</AppText>
        ) : null}
      </View>
    </View>
  );
}

export interface RegistrationStepperStep {
  step: number;
  label: string;
}

interface RegistrationStepperProps {
  steps: readonly RegistrationStepperStep[];
  currentStep: number;
  onStepPress?: (step: number) => void;
}

export function RegistrationStepper({
  steps,
  currentStep,
  onStepPress,
}: RegistrationStepperProps) {
  return (
    <View style={styles.stepperContainer}>
      {steps.map((item, idx) => {
        const isActive = item.step === currentStep;
        const isDone = item.step < currentStep;
        const isReached = isActive || isDone;
        const canPress = Boolean(onStepPress && isDone);

        return (
          <React.Fragment key={item.step}>
            <Pressable
              disabled={!canPress}
              onPress={() => canPress && onStepPress?.(item.step)}
              accessibilityRole={canPress ? 'button' : undefined}
              style={styles.stepItem}
            >
              <View
                style={[
                  styles.stepCircle,
                  isReached ? styles.stepCircleActive : styles.stepCircleInactive,
                ]}
              >
                {isDone ? (
                  <Check size={14} color={Colors.text.inverse} strokeWidth={2.6} />
                ) : (
                  <AppText
                    style={[
                      styles.stepNumber,
                      isReached ? styles.stepNumberActive : styles.stepNumberInactive,
                    ]}
                  >
                    {item.step}
                  </AppText>
                )}
              </View>
              <AppText
                style={[
                  styles.stepLabel,
                  isActive
                    ? styles.stepLabelActive
                    : isDone
                      ? styles.stepLabelDone
                      : styles.stepLabelInactive,
                ]}
                numberOfLines={2}
              >
                {item.label}
              </AppText>
            </Pressable>

            {idx < steps.length - 1 ? (
              <View
                style={[
                  styles.stepConnector,
                  item.step < currentStep
                    ? styles.stepConnectorActive
                    : styles.stepConnectorInactive,
                ]}
              />
            ) : null}
          </React.Fragment>
        );
      })}
    </View>
  );
}

interface RegistrationSectionCardProps {
  title?: string;
  subtitle?: string;
  icon?: React.ReactNode;
  required?: boolean;
  badge?: string;
  badgeTone?: 'neutral' | 'required' | 'error';
  collapsible?: boolean;
  expanded?: boolean;
  onToggle?: () => void;
  testID?: string;
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}

export function RegistrationSectionCard({
  title,
  subtitle,
  icon,
  required = false,
  badge,
  badgeTone = 'neutral',
  collapsible = false,
  expanded = true,
  onToggle,
  testID,
  children,
  style,
}: RegistrationSectionCardProps) {
  const { width } = useWindowDimensions();
  const isWide = width >= 600;
  const isOpen = !collapsible || expanded;

  const headerContent = (
    <View style={[styles.sectionHeaderRow, !isOpen && styles.sectionHeaderRowCollapsed]}>
      {icon ? <View style={styles.sectionIconWrap}>{icon}</View> : null}
      <View style={styles.sectionHeaderTextCol}>
        <View style={styles.sectionTitleLine}>
          <AppText
            style={[styles.sectionTitle, !isOpen && styles.sectionTitleCompact]}
            numberOfLines={1}
          >
            {title}
            {required ? <AppText style={styles.requiredMark}> *</AppText> : null}
          </AppText>
          {badge ? (
            <View
              style={[
                styles.badgePill,
                badgeTone === 'required' && styles.badgePillRequired,
                badgeTone === 'error' && styles.badgePillError,
              ]}
            >
              <AppText
                style={[
                  styles.badgeText,
                  badgeTone === 'required' && styles.badgeTextRequired,
                  badgeTone === 'error' && styles.badgeTextError,
                ]}
                numberOfLines={1}
              >
                {badge}
              </AppText>
            </View>
          ) : null}
        </View>
        {isOpen && subtitle ? (
          <AppText style={styles.sectionSubtitle}>{subtitle}</AppText>
        ) : null}
      </View>
      {collapsible ? (
        <View style={styles.chevronWrap}>
          {isOpen ? (
            <ChevronUp size={18} color={Colors.brand.primary} strokeWidth={2.2} />
          ) : (
            <ChevronDown size={18} color={Colors.brand.primary} strokeWidth={2.2} />
          )}
        </View>
      ) : null}
    </View>
  );

  return (
    <View
      style={[
        styles.card,
        isWide && isOpen && styles.cardWide,
        !isOpen && styles.cardCollapsed,
        badgeTone === 'error' && styles.cardError,
        style,
      ]}
    >
      {title ? (
        collapsible ? (
          <Pressable
            testID={testID}
            onPress={onToggle}
            accessibilityRole="button"
            accessibilityState={{ expanded: isOpen }}
            accessibilityLabel={`${title}${badge ? `, ${badge}` : ''}`}
            style={({ pressed, hovered }: any) => [
              isOpen ? styles.collapsibleTriggerOpen : styles.collapsibleTriggerCollapsed,
              hovered && styles.collapsibleTriggerHovered,
              pressed && styles.collapsibleTriggerPressed,
            ]}
          >
            {headerContent}
          </Pressable>
        ) : (
          <View style={styles.sectionHeaderStatic}>{headerContent}</View>
        )
      ) : null}

      {isOpen ? (
        <View style={[styles.cardBody, title ? styles.cardBodyWithHeader : null]}>
          {children}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  headerBar: {
    backgroundColor: 'transparent',
    paddingBottom: Spacing[2.5],
  },
  headerInner: {
    width: '100%',
    maxWidth: REGISTRATION_MAX_WIDTH,
    alignSelf: 'center',
    paddingHorizontal: Spacing[5],
    gap: 6,
  },
  headerTopRow: {
    minHeight: 42,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing[3],
  },
  backButton: {
    width: 38,
    height: 38,
    borderRadius: Radius.full,
    backgroundColor: Colors.surface.default,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    ...Shadows.sm,
    shadowOpacity: 0.04,
    shadowRadius: 4,
    elevation: 1,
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
    fontSize: 22,
    fontWeight: '700',
    color: Colors.text.primary,
    lineHeight: 27,
    letterSpacing: -0.35,
  },
  headerTitleCompact: {
    fontSize: 19.5,
    lineHeight: 24,
  },
  headerRight: {
    flexShrink: 0,
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  headerSpacer: {
    width: 38,
    flexShrink: 0,
  },
  headerSubtitle: {
    fontSize: 13.5,
    fontWeight: '400',
    color: Colors.text.secondary,
    lineHeight: 19,
    paddingLeft: 50,
  },

  // ─── Stepper ────────────────────────────────────────────────────────────────
  stepperContainer: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing[1],
    paddingVertical: Spacing[1],
  },
  stepItem: {
    alignItems: 'center',
    gap: 6,
    width: 82,
  },
  stepCircle: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepCircleActive: {
    backgroundColor: Colors.brand.primary,
  },
  stepCircleInactive: {
    backgroundColor: '#E4ECE7',
  },
  stepNumber: {
    fontSize: 12.5,
    fontWeight: '700',
    lineHeight: 16,
  },
  stepNumberActive: {
    color: Colors.text.inverse,
  },
  stepNumberInactive: {
    color: Colors.text.secondary,
  },
  stepLabel: {
    fontSize: 12,
    lineHeight: 15,
    textAlign: 'center',
  },
  stepLabelActive: {
    color: Colors.text.primary,
    fontWeight: '600',
  },
  stepLabelDone: {
    color: Colors.brand.primary,
    fontWeight: '600',
  },
  stepLabelInactive: {
    color: Colors.text.secondary,
    fontWeight: '500',
  },
  stepConnector: {
    flex: 1,
    height: 1.5,
    marginTop: 13,
    marginHorizontal: -6,
  },
  stepConnectorActive: {
    backgroundColor: Colors.brand.primary,
  },
  stepConnectorInactive: {
    backgroundColor: '#DCE5E0',
  },

  // ─── Cards & Collapsible Sections ───────────────────────────────────────────
  card: {
    backgroundColor: Colors.surface.default,
    borderRadius: Radius.xl,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    padding: Spacing[5], // 20px
    ...Shadows.sm,
    shadowOpacity: 0.035,
    shadowRadius: 8,
    elevation: 1,
  },
  cardWide: {
    padding: Spacing[6], // 24px on wider screens
  },
  cardCollapsed: {
    padding: 0,
    borderRadius: 14,
    overflow: 'hidden',
  },
  cardError: {
    borderColor: Colors.status.error,
  },
  collapsibleTriggerOpen: {
    paddingBottom: Spacing[3],
    borderBottomWidth: 1,
    borderBottomColor: Colors.surface.borderLight,
    ...(Platform.OS === 'web'
      ? ({ cursor: 'pointer', outlineStyle: 'none' } as any)
      : {}),
  },
  collapsibleTriggerCollapsed: {
    paddingHorizontal: 18,
    paddingVertical: 14,
    ...(Platform.OS === 'web'
      ? ({ cursor: 'pointer', outlineStyle: 'none' } as any)
      : {}),
  },
  collapsibleTriggerHovered: {
    backgroundColor: '#FAFCFB',
  },
  collapsibleTriggerPressed: {
    backgroundColor: Colors.brand.primaryLight,
  },
  sectionHeaderStatic: {
    paddingBottom: Spacing[3],
    borderBottomWidth: 1,
    borderBottomColor: Colors.surface.borderLight,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing[2.5],
  },
  sectionHeaderRowCollapsed: {
    minHeight: 24,
  },
  sectionIconWrap: {
    width: 30,
    height: 30,
    borderRadius: Radius.md,
    backgroundColor: Colors.brand.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  sectionHeaderTextCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  sectionTitleLine: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing[2],
  },
  sectionTitle: {
    flexShrink: 1,
    fontSize: 18,
    fontWeight: '600',
    color: Colors.text.primary,
    lineHeight: 23,
    letterSpacing: -0.2,
  },
  sectionTitleCompact: {
    fontSize: 15.5,
    lineHeight: 21,
  },
  requiredMark: {
    color: Colors.brand.primary,
    fontWeight: '700',
  },
  sectionSubtitle: {
    fontSize: 13.5,
    fontWeight: '400',
    color: Colors.text.secondary,
    lineHeight: 19,
  },
  chevronWrap: {
    flexShrink: 0,
    paddingLeft: Spacing[1],
  },
  badgePill: {
    flexShrink: 0,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: Radius.full,
    backgroundColor: '#F1F5F3',
  },
  badgePillRequired: {
    backgroundColor: Colors.brand.primaryLight,
  },
  badgePillError: {
    backgroundColor: Colors.status.errorBg,
  },
  badgeText: {
    fontSize: 11,
    fontWeight: '600',
    color: Colors.text.secondary,
  },
  badgeTextRequired: {
    color: Colors.brand.primary,
  },
  badgeTextError: {
    color: Colors.status.error,
  },
  cardBody: {
    gap: Spacing[4], // 16px between form fields
  },
  cardBodyWithHeader: {
    paddingTop: Spacing[4],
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
    height: 48,
  },
});
