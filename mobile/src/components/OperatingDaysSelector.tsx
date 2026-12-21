/**
 * OperatingDaysSelector — Standardized multi-select weekday chip picker (Mon–Sun).
 *
 * Replaces free-text operating days inputs across the application with consistent,
 * accessible multi-select toggle chips that always serialize in canonical Mon–Sun order.
 */

import React, { useMemo } from 'react';
import {
  Platform,
  Pressable,
  StyleProp,
  StyleSheet,
  View,
  ViewStyle,
} from 'react-native';
import { AppText } from './AppText';
import { Colors, Radius, Spacing } from '@/theme';
import {
  formatOperatingDaysSummary,
  OPERATING_DAYS_OF_WEEK,
  parseOperatingDays,
  serializeOperatingDays,
  type OperatingDayKey,
} from '@/utils';

const FULL_DAY_NAMES: Record<OperatingDayKey, string> = {
  Mon: 'Monday',
  Tue: 'Tuesday',
  Wed: 'Wednesday',
  Thu: 'Thursday',
  Fri: 'Friday',
  Sat: 'Saturday',
  Sun: 'Sunday',
};

export interface OperatingDaysSelectorProps {
  label?: string;
  required?: boolean;
  /** Accepts comma-separated day string ("Mon,Tue,..."), legacy range ("Monday - Sunday"), or array */
  value: string | readonly string[];
  /** Emits canonical comma-separated days ("Mon,Tue,...") ordered Mon -> Sun, or "" when empty */
  onChange: (serializedDays: string) => void;
  disabled?: boolean;
  error?: string;
  hint?: string;
  testIDPrefix?: string;
  containerStyle?: StyleProp<ViewStyle>;
}

export function OperatingDaysSelector({
  label = 'Operating Days',
  required = false,
  value,
  onChange,
  disabled = false,
  error,
  hint,
  testIDPrefix = 'operating-day',
  containerStyle,
}: OperatingDaysSelectorProps) {
  const selectedDays = useMemo(() => parseOperatingDays(value, false), [value]);
  const summaryText = useMemo(
    () =>
      selectedDays.length > 0
        ? formatOperatingDaysSummary(selectedDays, { fullWeekLabel: 'Every day' })
        : 'Select days',
    [selectedDays],
  );

  const handleToggleDay = (day: OperatingDayKey) => {
    if (disabled) return;
    const exists = selectedDays.includes(day);
    const next = exists
      ? selectedDays.filter((d) => d !== day)
      : [...selectedDays, day];
    onChange(serializeOperatingDays(next));
  };

  const displayLabel = label ? (required ? `${label} *` : label) : undefined;

  return (
    <View style={[styles.container, containerStyle]}>
      {displayLabel ? (
        <View style={styles.labelRow}>
          <AppText style={styles.label}>{displayLabel}</AppText>
          <AppText
            style={[
              styles.summaryText,
              selectedDays.length === 0 && styles.summaryTextEmpty,
            ]}
          >
            {summaryText}
          </AppText>
        </View>
      ) : null}

      <View
        style={styles.chipsGrid}
        accessibilityRole="none"
        accessibilityLabel={label}
      >
        {OPERATING_DAYS_OF_WEEK.map((day) => {
          const isSelected = selectedDays.includes(day);
          return (
            <Pressable
              key={day}
              testID={testIDPrefix ? `${testIDPrefix}-${day.toLowerCase()}` : undefined}
              disabled={disabled}
              onPress={() => handleToggleDay(day)}
              accessibilityRole="checkbox"
              accessibilityLabel={FULL_DAY_NAMES[day]}
              accessibilityState={{ checked: isSelected, disabled }}
              aria-checked={isSelected}
              aria-disabled={disabled}
              style={({ pressed, hovered }: any) => [
                styles.chip,
                isSelected ? styles.chipSelected : styles.chipUnselected,
                hovered && !disabled && !isSelected && styles.chipHovered,
                hovered && !disabled && isSelected && styles.chipSelectedHovered,
                pressed && !disabled && styles.chipPressed,
                disabled && styles.chipDisabled,
                Boolean(error) && !isSelected && styles.chipErrorBorder,
              ]}
            >
              <AppText
                style={[
                  styles.chipText,
                  isSelected && styles.chipTextSelected,
                  disabled && !isSelected && styles.chipTextDisabled,
                ]}
                numberOfLines={1}
              >
                {day}
              </AppText>
            </Pressable>
          );
        })}
      </View>

      {error ? (
        <AppText style={styles.errorText}>{error}</AppText>
      ) : hint ? (
        <AppText style={styles.hintText}>{hint}</AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: Spacing[2],
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing[2],
  },
  label: {
    fontSize: 14,
    fontWeight: '600',
    color: Colors.text.primary,
    letterSpacing: 0.1,
  },
  summaryText: {
    fontSize: 12,
    fontWeight: '500',
    color: Colors.brand.primaryDark,
    textAlign: 'right',
    flexShrink: 1,
  },
  summaryTextEmpty: {
    color: Colors.text.tertiary,
  },
  chipsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing[2],
  },
  chip: {
    minWidth: 48,
    minHeight: 40,
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: Radius.md + 2, // 10px subtle rounded-rect matching SelectionChips
    alignItems: 'center',
    justifyContent: 'center',
    ...(Platform.OS === 'web' ? ({ cursor: 'pointer', userSelect: 'none' } as any) : {}),
  },
  chipUnselected: {
    borderWidth: 1,
    borderColor: Colors.surface.border,
    backgroundColor: Colors.surface.default,
  },
  chipSelected: {
    borderWidth: 1.5,
    borderColor: Colors.brand.primary,
    backgroundColor: Colors.brand.primaryLight,
    paddingHorizontal: 12.5,
    paddingVertical: 7.5,
  },
  chipHovered: {
    borderColor: '#9FB9B2',
    backgroundColor: Colors.surface.elevated,
  },
  chipSelectedHovered: {
    backgroundColor: '#D6EFE2',
  },
  chipPressed: {
    opacity: 0.85,
  },
  chipDisabled: {
    opacity: 0.72,
    ...(Platform.OS === 'web' ? ({ cursor: 'default' } as any) : {}),
  },
  chipErrorBorder: {
    borderColor: Colors.status.error,
  },
  chipText: {
    fontSize: 13.5,
    fontWeight: '500',
    color: Colors.text.primary,
  },
  chipTextSelected: {
    color: Colors.brand.primaryDark,
    fontWeight: '600',
  },
  chipTextDisabled: {
    color: Colors.text.secondary,
  },
  errorText: {
    fontSize: 12.5,
    color: Colors.status.error,
    lineHeight: 17,
  },
  hintText: {
    fontSize: 12.5,
    color: Colors.text.tertiary,
    lineHeight: 17,
  },
});
