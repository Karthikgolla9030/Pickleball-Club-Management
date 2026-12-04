/**
 * SupportFormControls — Reusable form field wrapper and responsive PrioritySelector
 * shared cleanly by Player Side and Club Side support ticket flows.
 */

import React from 'react';
import {
  StyleSheet,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { Building2, Lock } from 'lucide-react-native';

import { AppText } from '@/components/AppText';
import { Colors, Radius } from '@/theme';

export interface SupportFormFieldProps {
  label: string;
  required?: boolean;
  optionalTag?: string;
  rightMeta?: string;
  caption?: string | null;
  error?: string | null;
  children: React.ReactNode;
}

/**
 * Clean form field container that keeps label closely coupled to input,
 * clarifies required vs optional status, and formats helper captions cleanly.
 */
export function SupportFormField({
  label,
  required = false,
  optionalTag,
  rightMeta,
  caption,
  error,
  children,
}: SupportFormFieldProps) {
  return (
    <View style={styles.fieldGroup}>
      <View style={styles.labelRow}>
        <View style={styles.labelLeft}>
          <AppText style={styles.labelText}>{label}</AppText>
          {required ? <AppText style={styles.requiredMark}>*</AppText> : null}
        </View>
        {rightMeta ? (
          <AppText style={styles.rightMetaText}>{rightMeta}</AppText>
        ) : optionalTag ? (
          <AppText style={styles.optionalTagText}>{optionalTag}</AppText>
        ) : null}
      </View>

      {children}

      {error ? (
        <AppText style={styles.errorText}>{error}</AppText>
      ) : caption ? (
        <AppText style={styles.captionText}>{caption}</AppText>
      ) : null}
    </View>
  );
}

export type SupportPriorityValue = 'low' | 'medium' | 'high' | 'urgent';

interface PriorityOptionConfig {
  key: SupportPriorityValue;
  label: string;
  dotColor: string;
  activeBg: string;
  activeBorder: string;
  activeText: string;
}

const PRIORITY_OPTIONS: PriorityOptionConfig[] = [
  {
    key: 'low',
    label: 'Low',
    dotColor: '#64748B',
    activeBg: '#F1F5F9',
    activeBorder: '#64748B',
    activeText: '#334155',
  },
  {
    key: 'medium',
    label: 'Medium',
    dotColor: '#0284C7',
    activeBg: '#EFF8FF',
    activeBorder: '#0284C7',
    activeText: '#0369A1',
  },
  {
    key: 'high',
    label: 'High',
    dotColor: '#D97706',
    activeBg: '#FFFBEB',
    activeBorder: '#D97706',
    activeText: '#B45309',
  },
  {
    key: 'urgent',
    label: 'Urgent',
    dotColor: '#DC2626',
    activeBg: '#FEF2F2',
    activeBorder: '#DC2626',
    activeText: '#B91C1C',
  },
];

export interface SupportPrioritySelectorProps {
  value: string;
  onChange: (priority: SupportPriorityValue) => void;
  disabled?: boolean;
}

/**
 * Responsive Priority Selector with subtle semantic accents.
 * Uses a 2x2 grid on narrow/standard mobile widths (< 440px: 320px–430px)
 * and a 4-column row on wider viewports (>= 440px) so labels never squeeze or truncate.
 */
export function SupportPrioritySelector({
  value,
  onChange,
  disabled = false,
}: SupportPrioritySelectorProps) {
  const { width: windowWidth } = useWindowDimensions();
  const useTwoColGrid = windowWidth < 440;

  return (
    <View style={[styles.priorityGrid, useTwoColGrid && styles.priorityGridWrap]}>
      {PRIORITY_OPTIONS.map((opt) => {
        const isActive = value === opt.key;
        return (
          <TouchableOpacity
            key={opt.key}
            style={[
              styles.priorityOption,
              useTwoColGrid ? styles.priorityOptionTwoCol : styles.priorityOptionFourCol,
              isActive && {
                backgroundColor: opt.activeBg,
                borderColor: opt.activeBorder,
                borderWidth: 1.5,
              },
              disabled && styles.priorityDisabled,
            ]}
            onPress={() => onChange(opt.key)}
            disabled={disabled}
            activeOpacity={0.75}
            accessibilityRole="button"
            accessibilityLabel={`Priority ${opt.label}`}
            accessibilityState={{ selected: isActive }}
          >
            <View
              style={[
                styles.priorityDot,
                { backgroundColor: opt.dotColor },
              ]}
            />
            <AppText
              style={[
                styles.priorityLabel,
                isActive && {
                  color: opt.activeText,
                  fontWeight: '600',
                },
              ]}
              numberOfLines={1}
            >
              {opt.label}
            </AppText>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

export interface SupportFacilityReadonlyProps {
  clubName?: string | null;
}

/**
 * Clean read-only facility indicator for Club Side tickets scoped to the active club.
 */
export function SupportFacilityReadonly({ clubName }: SupportFacilityReadonlyProps) {
  return (
    <View style={styles.facilityBox}>
      <Building2 size={16} color={Colors.brand.primary} strokeWidth={2} />
      <AppText style={styles.facilityText} numberOfLines={1}>
        {clubName || 'Active Club Facility'}
      </AppText>
      <View style={styles.facilityTag}>
        <Lock size={11} color={Colors.brand.primary} strokeWidth={2} />
        <AppText style={styles.facilityTagText}>Linked</AppText>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fieldGroup: {
    gap: 6,
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  labelLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    flexShrink: 1,
  },
  labelText: {
    fontSize: 13.5,
    fontWeight: '600',
    color: Colors.text.primary,
    letterSpacing: 0.1,
  },
  requiredMark: {
    fontSize: 13.5,
    fontWeight: '600',
    color: Colors.status.error,
  },
  optionalTagText: {
    fontSize: 12,
    fontWeight: '400',
    color: Colors.text.secondary,
  },
  rightMetaText: {
    fontSize: 11.5,
    fontWeight: '400',
    color: Colors.text.tertiary,
  },
  captionText: {
    fontSize: 12,
    fontWeight: '400',
    color: Colors.text.secondary,
    lineHeight: 16.5,
    marginTop: 1,
  },
  errorText: {
    fontSize: 12,
    fontWeight: '500',
    color: Colors.status.error,
    lineHeight: 16.5,
    marginTop: 1,
  },
  priorityGrid: {
    flexDirection: 'row',
    gap: 8,
  },
  priorityGridWrap: {
    flexWrap: 'wrap',
  },
  priorityOption: {
    minHeight: 40,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: Colors.surface.default,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    borderRadius: Radius.md,
    paddingHorizontal: 10,
  },
  priorityOptionFourCol: {
    flex: 1,
    minWidth: 0,
  },
  priorityOptionTwoCol: {
    flexBasis: '48%',
    flexGrow: 1,
    flexShrink: 0,
  },
  priorityDisabled: {
    opacity: 0.6,
  },
  priorityDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  priorityLabel: {
    fontSize: 13,
    fontWeight: '500',
    color: Colors.text.secondary,
  },
  facilityBox: {
    minHeight: 46,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#F5F9F6',
    borderWidth: 1,
    borderColor: '#DCE8E2',
    borderRadius: Radius.lg,
    paddingHorizontal: 14,
  },
  facilityText: {
    flex: 1,
    minWidth: 0,
    fontSize: 14,
    fontWeight: '500',
    color: Colors.text.primary,
  },
  facilityTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: Colors.brand.primaryLight,
  },
  facilityTagText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: Colors.brand.primaryDark,
  },
});
