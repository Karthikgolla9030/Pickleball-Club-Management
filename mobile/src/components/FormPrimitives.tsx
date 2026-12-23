/**
 * FormPrimitives — Shared form design system primitives built on app theme tokens.
 *
 * Enforces consistent typography weights, subtle single `*` required indicators,
 * section grouping, spacing, and accessible error/helper messages across
 * Player, Club, Auth, and Platform Admin forms.
 *
 * Typography hierarchy:
 *   - Form / modal title : 18px Semibold (600)
 *   - Section heading    : 15px Semibold (600)
 *   - Field label        : 13.5px Medium (500)
 *   - Input value        : 15px Regular (400)
 *   - Placeholder        : 15px Regular (400)
 *   - Helper text        : 12px Regular (400)
 *   - Validation message : 12px Regular/Medium (400–500)
 *   - Button label       : 14px Medium/Semibold (500–600)
 */

import React from 'react';
import {
  StyleProp,
  StyleSheet,
  Text,
  TextStyle,
  useWindowDimensions,
  View,
  ViewStyle,
} from 'react-native';
import { AlertCircle } from 'lucide-react-native';
import { Colors, Dimensions, Radius, Spacing, Typography } from '@/theme';

export const FORM_TYPOGRAPHY = {
  titleSize: 18,
  sectionTitleSize: 15,
  labelSize: 13.5,
  valueSize: 15,
  helperSize: 12,
  errorSize: 12,
} as const;

export const FORM_SPACING = {
  sectionGap: Spacing[4],      // 16px between sections
  fieldGap: Spacing[3.5],      // 14px between fields in a section
  labelInputGap: Spacing[1.5], // 6px between label and control
  sectionPadding: Spacing[4],  // 16px card padding (14px on <360px)
  inputHeight: Dimensions.inputHeight, // 48px
} as const;

/**
 * Strip accidental trailing Markdown/ASCII asterisks (`*`, `**`, `* *`) from
 * a label string so required indicators are rendered strictly once via
 * `<RequiredIndicator />`.
 */
export function stripTrailingRequiredMark(label: string): string {
  return label.replace(/(\s*\*+)+\s*$/, '').trimEnd();
}

export interface RequiredIndicatorProps {
  style?: StyleProp<TextStyle>;
}

/**
 * Subtle single `*` indicator for required form fields.
 * Never renders double asterisks or Markdown syntax.
 */
export function RequiredIndicator({ style }: RequiredIndicatorProps) {
  return (
    <Text
      accessibilityElementsHidden
      importantForAccessibility="no"
      style={[styles.requiredMark, style]}
    >
      *
    </Text>
  );
}

export interface FormLabelProps {
  label: string;
  required?: boolean;
  optional?: boolean | string;
  rightMeta?: string;
  size?: 'sm' | 'md' | 'lg';
  style?: StyleProp<TextStyle>;
  containerStyle?: StyleProp<ViewStyle>;
}

/**
 * Standardized field label with optional single subtle `*` required marker,
 * optional tag, or right-aligned metadata (e.g. character counter).
 */
export function FormLabel({
  label,
  required = false,
  optional,
  rightMeta,
  size = 'md',
  style,
  containerStyle,
}: FormLabelProps) {
  const cleanLabel = stripTrailingRequiredMark(label);
  const optionalText =
    typeof optional === 'string' ? optional : optional ? 'Optional' : null;
  const hasRight = Boolean(rightMeta || optionalText);

  if (!hasRight) {
    return (
      <Text
        style={[
          styles.label,
          size === 'sm' && styles.labelSm,
          size === 'lg' && styles.labelLg,
          style,
        ]}
      >
        {cleanLabel}
        {required ? (
          <>
            {' '}
            <RequiredIndicator />
          </>
        ) : null}
      </Text>
    );
  }

  return (
    <View style={[styles.labelRow, containerStyle]}>
      <Text
        style={[
          styles.label,
          styles.labelFlex,
          size === 'sm' && styles.labelSm,
          size === 'lg' && styles.labelLg,
          style,
        ]}
      >
        {cleanLabel}
        {required ? (
          <>
            {' '}
            <RequiredIndicator />
          </>
        ) : null}
      </Text>
      {rightMeta ? (
        <Text style={styles.rightMeta}>{rightMeta}</Text>
      ) : optionalText ? (
        <Text style={styles.optionalTag}>{optionalText}</Text>
      ) : null}
    </View>
  );
}

export interface FormSectionProps {
  title?: string;
  description?: string;
  icon?: React.ReactNode;
  rightAction?: React.ReactNode;
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  contentStyle?: StyleProp<ViewStyle>;
}

/**
 * Clean grouped white form section card matching Pickleball's green/mint theme.
 * Groups related fields logically without wrapping every individual field in a card.
 */
export function FormSection({
  title,
  description,
  icon,
  rightAction,
  children,
  style,
  contentStyle,
}: FormSectionProps) {
  const { width } = useWindowDimensions();
  const isCompact = width < 360;

  return (
    <View style={[styles.sectionCard, isCompact && styles.sectionCardCompact, style]}>
      {title || rightAction ? (
        <View style={styles.sectionHeader}>
          <View style={styles.sectionTitleWrap}>
            {icon ? <View style={styles.sectionIcon}>{icon}</View> : null}
            {title ? (
              <Text style={styles.sectionTitle} numberOfLines={2}>
                {title}
              </Text>
            ) : null}
          </View>
          {rightAction ? <View style={styles.sectionAction}>{rightAction}</View> : null}
        </View>
      ) : null}

      {description ? <Text style={styles.sectionDescription}>{description}</Text> : null}

      <View style={[styles.sectionContent, contentStyle]}>{children}</View>
    </View>
  );
}

export function FormHelperText({
  children,
  style,
}: {
  children: React.ReactNode;
  style?: StyleProp<TextStyle>;
}) {
  if (!children) return null;
  return <Text style={[styles.helperText, style]}>{children}</Text>;
}

export function FormErrorText({
  children,
  style,
}: {
  children: React.ReactNode;
  style?: StyleProp<TextStyle>;
}) {
  if (!children) return null;
  return (
    <Text accessibilityRole="alert" style={[styles.errorText, style]}>
      {children}
    </Text>
  );
}

export function FormErrorBanner({
  message,
  style,
}: {
  message?: string | null;
  style?: StyleProp<ViewStyle>;
}) {
  if (!message) return null;
  return (
    <View style={[styles.errorBanner, style]} accessibilityRole="alert">
      <AlertCircle size={16} color={Colors.status.error} strokeWidth={1.9} />
      <Text style={styles.errorBannerText}>{message}</Text>
    </View>
  );
}

export function FormDivider({ style }: { style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.divider, style]} />;
}

const styles = StyleSheet.create({
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing[2],
  },
  label: {
    fontSize: FORM_TYPOGRAPHY.labelSize,
    fontWeight: Typography.weight.medium,
    color: Colors.text.primary,
    lineHeight: 19,
  },
  labelFlex: {
    flexShrink: 1,
    minWidth: 0,
  },
  labelSm: {
    fontSize: 13,
    lineHeight: 18,
  },
  labelLg: {
    fontSize: 14,
    lineHeight: 20,
  },
  requiredMark: {
    fontSize: 12.5,
    fontWeight: Typography.weight.medium,
    color: Colors.status.error,
  },
  optionalTag: {
    fontSize: 12,
    fontWeight: Typography.weight.regular,
    color: Colors.text.tertiary,
    flexShrink: 0,
  },
  rightMeta: {
    fontSize: 11.5,
    fontWeight: Typography.weight.regular,
    color: Colors.text.tertiary,
    flexShrink: 0,
  },
  sectionCard: {
    backgroundColor: Colors.surface.default,
    borderRadius: Radius.xl,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    padding: FORM_SPACING.sectionPadding,
    gap: Spacing[3],
  },
  sectionCardCompact: {
    padding: Spacing[3.5],
    borderRadius: Radius.lg + 2,
    gap: Spacing[2.5],
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing[2],
  },
  sectionTitleWrap: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing[2],
  },
  sectionIcon: {
    flexShrink: 0,
  },
  sectionTitle: {
    flex: 1,
    fontSize: FORM_TYPOGRAPHY.sectionTitleSize,
    fontWeight: Typography.weight.semibold,
    color: Colors.text.primary,
    lineHeight: 21,
  },
  sectionAction: {
    flexShrink: 0,
  },
  sectionDescription: {
    fontSize: 12.5,
    fontWeight: Typography.weight.regular,
    color: Colors.text.secondary,
    lineHeight: 18,
    marginTop: -Spacing[1.5],
  },
  sectionContent: {
    gap: FORM_SPACING.fieldGap,
  },
  helperText: {
    fontSize: FORM_TYPOGRAPHY.helperSize,
    fontWeight: Typography.weight.regular,
    color: Colors.text.secondary,
    lineHeight: 17,
    marginTop: 2,
  },
  errorText: {
    fontSize: FORM_TYPOGRAPHY.errorSize,
    fontWeight: Typography.weight.medium,
    color: Colors.status.error,
    lineHeight: 17,
    marginTop: 2,
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing[2],
    backgroundColor: Colors.status.errorBg,
    borderWidth: 1,
    borderColor: '#F5C2C0',
    borderRadius: Radius.lg,
    paddingHorizontal: Spacing[3],
    paddingVertical: Spacing[2.5],
  },
  errorBannerText: {
    flex: 1,
    fontSize: 13,
    fontWeight: Typography.weight.regular,
    color: Colors.status.error,
    lineHeight: 18,
  },
  divider: {
    height: 1,
    backgroundColor: Colors.surface.border,
  },
});
