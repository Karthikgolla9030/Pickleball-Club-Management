/**
 * Aught2 Pickleball — TournamentFormField
 *
 * Provides a consistent form field wrapper for the wizard:
 * - Label with optional required asterisk
 * - Optional hint / helper text
 * - Optional error state
 * - Supports custom children or text input
 */

import React from 'react';
import { StyleSheet, View, ViewStyle } from 'react-native';
import { FormErrorText, FormHelperText, FormLabel } from '@/components/FormPrimitives';
import { Spacing } from '@/theme';

interface TournamentFormFieldProps {
  label: string;
  required?: boolean;
  hint?: string;
  error?: string;
  style?: ViewStyle;
  children: React.ReactNode;
}

export function TournamentFormField({
  label,
  required,
  hint,
  error,
  style,
  children,
}: TournamentFormFieldProps) {
  return (
    <View style={[styles.container, style]}>
      <View style={styles.labelRow}>
        <FormLabel label={label} required={required} />
      </View>

      {children}

      {error ? (
        <FormErrorText style={styles.metaGap}>{error}</FormErrorText>
      ) : hint ? (
        <FormHelperText style={styles.metaGap}>{hint}</FormHelperText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    marginBottom: Spacing[3],
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: Spacing[1.5],
  },
  metaGap: {
    marginTop: Spacing[1],
  },
});
