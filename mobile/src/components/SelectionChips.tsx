/**
 * SelectionChips — Compact, consistent single-select chip group for registration & profile forms.
 */

import React from 'react';
import {
  StyleProp,
  StyleSheet,
  TouchableOpacity,
  View,
  ViewStyle,
} from 'react-native';
import { AppText } from './AppText';
import { FormErrorText, FormLabel } from './FormPrimitives';
import { Colors, Radius, Spacing, Typography } from '@/theme';

export interface SelectionChipsProps {
  label?: string;
  required?: boolean;
  options: readonly string[];
  value: string;
  onChange: (value: string) => void;
  /** If true, tapping the currently selected option clears it */
  allowDeselect?: boolean;
  /** Compact uniform sizing for short numeric options (e.g. ratings 2.0 - 5.0) */
  compact?: boolean;
  error?: string;
  testIDPrefix?: string;
  containerStyle?: StyleProp<ViewStyle>;
}

export function SelectionChips({
  label,
  required = false,
  options,
  value,
  onChange,
  allowDeselect = false,
  compact = false,
  error,
  testIDPrefix,
  containerStyle,
}: SelectionChipsProps) {
  return (
    <View style={[styles.container, containerStyle]}>
      {label ? <FormLabel label={label} required={required} /> : null}

      <View style={styles.grid}>
        {options.map((opt) => {
          const isSelected = value === opt;
          return (
            <TouchableOpacity
              key={opt}
              testID={testIDPrefix ? `${testIDPrefix}-${opt}` : undefined}
              style={[
                styles.chip,
                compact && styles.chipCompact,
                isSelected && styles.chipSelected,
              ]}
              onPress={() => onChange(allowDeselect && isSelected ? '' : opt)}
              activeOpacity={0.75}
              accessibilityRole="radio"
              accessibilityState={{ selected: isSelected }}
              aria-checked={isSelected}
            >
              <AppText
                style={[
                  styles.chipText,
                  isSelected && styles.chipTextSelected,
                ]}
                numberOfLines={1}
              >
                {opt}
              </AppText>
            </TouchableOpacity>
          );
        })}
      </View>

      {error ? <FormErrorText>{error}</FormErrorText> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: Spacing[2],
  },
  label: {
    fontSize: 14,
    fontWeight: '600',
    color: Colors.text.primary,
    letterSpacing: 0.1,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing[2],
  },
  chip: {
    minHeight: 38,
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: Radius.md + 2, // 10px subtle rounded-rect
    borderWidth: 1,
    borderColor: Colors.surface.border,
    backgroundColor: Colors.surface.default,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipCompact: {
    minWidth: 52,
    paddingHorizontal: 12,
  },
  chipSelected: {
    borderColor: Colors.brand.primary,
    backgroundColor: Colors.brand.primaryLight,
    borderWidth: 1.5,
    paddingHorizontal: 12.5,
    paddingVertical: 6.5,
  },
  chipText: {
    fontSize: 13.5,
    fontWeight: Typography.weight.regular,
    color: Colors.text.secondary,
  },
  chipTextSelected: {
    color: Colors.brand.primaryDark,
    fontWeight: Typography.weight.medium,
  },
  errorText: {
    fontSize: 12.5,
    color: Colors.status.error,
    lineHeight: 17,
  },
});
