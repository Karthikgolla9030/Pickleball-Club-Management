/**
 * Input — Styled text input following the design system.
 *
 * Light theme:
 * - White background, #E5E7EB border (1px)
 * - Focus state: forest green border #1B6B45
 * - 14px padding, 12px radius
 * - Label in near-black, hint/error in appropriate muted colors
 */

import React, { useState } from 'react';
import {
  Platform,
  StyleSheet,
  Text,
  TextInput,
  TextInputProps,
  TouchableOpacity,
  View,
} from 'react-native';
import { Eye, EyeOff } from 'lucide-react-native';
import { Colors, Dimensions, Radius, Spacing } from '@/theme';

export interface InputProps extends TextInputProps {
  label?: string;
  error?: string;
  hint?: string;
  testID?: string;
  inputSize?: 'md' | 'lg';
  showPasswordToggle?: boolean;
}

export function Input({
  label,
  error,
  hint,
  style,
  testID,
  multiline,
  inputSize = 'md',
  showPasswordToggle = false,
  secureTextEntry,
  onFocus,
  onBlur,
  ...props
}: InputProps) {
  const [focused, setFocused] = useState(false);
  const [passwordVisible, setPasswordVisible] = useState(false);

  const isLg = inputSize === 'lg';
  const effectiveSecure = showPasswordToggle ? !passwordVisible : secureTextEntry;

  const handleFocus = (e: any) => {
    setFocused(true);
    onFocus?.(e);
  };

  const handleBlur = (e: any) => {
    setFocused(false);
    onBlur?.(e);
  };

  return (
    <View style={styles.container}>
      {label && (
        <Text style={[styles.label, isLg && styles.labelLg]}>{label}</Text>
      )}
      {showPasswordToggle && !multiline ? (
        <View
          style={[
            styles.inputWrapper,
            isLg && styles.inputLg,
            focused && styles.inputFocused,
            !!error && styles.inputError,
          ]}
        >
          <TextInput
            testID={testID}
            style={[
              styles.innerInput,
              isLg && styles.inputTextLg,
              style,
            ]}
            placeholderTextColor={Colors.text.tertiary}
            onFocus={handleFocus}
            onBlur={handleBlur}
            autoCapitalize="none"
            autoCorrect={false}
            secureTextEntry={effectiveSecure}
            textAlignVertical="center"
            {...props}
          />
          <TouchableOpacity
            style={styles.eyeButton}
            onPress={() => setPasswordVisible((prev) => !prev)}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityLabel={passwordVisible ? 'Hide password' : 'Show password'}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            {passwordVisible ? (
              <EyeOff size={18} color={Colors.text.secondary} />
            ) : (
              <Eye size={18} color={Colors.text.secondary} />
            )}
          </TouchableOpacity>
        </View>
      ) : (
        <TextInput
          testID={testID}
          style={[
            styles.input,
            isLg && styles.inputLg,
            isLg && styles.inputTextLg,
            multiline && styles.inputMultiline,
            focused && styles.inputFocused,
            !!error && styles.inputError,
            style,
          ]}
          placeholderTextColor={Colors.text.tertiary}
          onFocus={handleFocus}
          onBlur={handleBlur}
          autoCapitalize="none"
          autoCorrect={false}
          multiline={multiline}
          secureTextEntry={secureTextEntry}
          textAlignVertical={multiline ? 'top' : 'center'}
          {...props}
        />
      )}
      {error ? (
        <Text style={[styles.errorText, isLg && styles.helperLg]}>{error}</Text>
      ) : hint ? (
        <Text style={[styles.hintText, isLg && styles.helperLg]}>{hint}</Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: Spacing[1.5] },
  label: {
    fontSize: 13.5,
    fontWeight: '600',
    color: Colors.text.primary, // near-black label
    letterSpacing: 0.1,
  },
  labelLg: {
    fontSize: 14,
  },
  input: {
    height: Dimensions.inputHeight,          // 48px
    backgroundColor: Colors.surface.default, // white
    borderRadius: Radius.lg,                 // 12px
    borderWidth: 1,
    borderColor: Colors.surface.border,      // #E2EAE6
    paddingHorizontal: Spacing[3.5],         // 14px horizontal
    paddingVertical: Platform.OS === 'web' ? 0 : Spacing[2.5],
    fontSize: 14,
    color: Colors.text.primary,
    minWidth: 0,
    overflow: 'hidden',
    ...(Platform.OS === 'web'
      ? ({ outlineStyle: 'none', boxSizing: 'border-box' } as any)
      : {}),
  },
  inputWrapper: {
    height: Dimensions.inputHeight,
    backgroundColor: Colors.surface.default,
    borderRadius: Radius.lg,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    paddingLeft: Spacing[3.5],
    paddingRight: Spacing[2],
    flexDirection: 'row',
    alignItems: 'center',
    overflow: 'hidden',
  },
  innerInput: {
    flex: 1,
    height: '100%',
    fontSize: 14,
    color: Colors.text.primary,
    minWidth: 0,
    paddingVertical: Platform.OS === 'web' ? 0 : Spacing[2.5],
    ...(Platform.OS === 'web'
      ? ({ outlineStyle: 'none', boxSizing: 'border-box' } as any)
      : {}),
  },
  eyeButton: {
    padding: Spacing[1.5],
    justifyContent: 'center',
    alignItems: 'center',
    flexShrink: 0,
  },
  inputLg: {
    height: 52,
  },
  inputTextLg: {
    fontSize: 15,
  },
  inputMultiline: {
    height: undefined,
    minHeight: 88,
    paddingTop: Spacing[3],
    paddingBottom: Spacing[3],
    paddingHorizontal: Spacing[3.5],
    lineHeight: 21,
  },
  inputFocused: {
    borderColor: Colors.brand.primary,       // #176B57 on focus
    borderWidth: 1.5,
  },
  inputError: {
    borderColor: Colors.status.error,
    borderWidth: 1.5,
  },
  errorText: {
    fontSize: 12,
    color: Colors.status.error,
    lineHeight: 16,
    marginTop: 2,
  },
  hintText: {
    fontSize: 12,
    color: Colors.text.secondary,
    lineHeight: 16,
    marginTop: 2,
  },
  helperLg: {
    fontSize: 12.5,
    lineHeight: 17,
  },
});
