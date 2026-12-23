/**
 * Input — Styled text input following the design system.
 *
 * Light theme:
 * - White background, #E5E7EB border (1px)
 * - Focus state: forest green border #1B6B45
 * - 14px padding, 12px radius
 * - Label in near-black, hint/error in appropriate muted colors
 */

import React, { forwardRef, useCallback, useLayoutEffect, useRef, useState } from 'react';
import {
  Platform,
  Pressable,
  StyleProp,
  StyleSheet,
  Text,
  TextInput,
  TextInputProps,
  TextStyle,
  View,
  ViewStyle,
} from 'react-native';
import { Eye, EyeOff } from 'lucide-react-native';
import { Colors, Dimensions, Radius, Spacing, Typography } from '@/theme';
import { FormErrorText, FormHelperText, FormLabel } from './FormPrimitives';

export interface InputProps extends TextInputProps {
  label?: string;
  required?: boolean;
  optional?: boolean | string;
  error?: string;
  hint?: string;
  testID?: string;
  inputSize?: 'sm' | 'md' | 'lg';
  variant?: 'default' | 'soft';
  showPasswordToggle?: boolean;
  containerStyle?: StyleProp<ViewStyle>;
  labelStyle?: StyleProp<TextStyle>;
  inputContainerStyle?: StyleProp<ViewStyle>;
  hintStyle?: StyleProp<TextStyle>;
  iconSize?: number;
}

type WebSelectionSnapshot = {
  focused: boolean;
  start: number | null;
  end: number | null;
};

export const Input = forwardRef<TextInput, InputProps>(function Input(
  {
    label,
    required,
    optional,
    error,
    hint,
    style,
    testID,
    multiline,
    inputSize = 'md',
    variant = 'default',
    showPasswordToggle,
    secureTextEntry,
    containerStyle,
    labelStyle,
    inputContainerStyle,
    hintStyle,
    iconSize = 18,
    onFocus,
    onBlur,
    ...props
  },
  forwardedRef
) {
  const [focused, setFocused] = useState(false);
  const [passwordVisible, setPasswordVisible] = useState(false);

  const innerInputRef = useRef<TextInput | null>(null);
  const pointerSnapshotRef = useRef<WebSelectionSnapshot | null>(null);
  const pendingRestoreRef = useRef<WebSelectionSnapshot | null>(null);

  const setMergedRef = useCallback(
    (node: TextInput | null) => {
      innerInputRef.current = node;
      if (typeof forwardedRef === 'function') {
        forwardedRef(node);
      } else if (forwardedRef) {
        forwardedRef.current = node;
      }
    },
    [forwardedRef]
  );

  const isSm = inputSize === 'sm';
  const isLg = inputSize === 'lg';
  const isSoft = variant === 'soft';
  const isPasswordField = Boolean(
    !multiline && (showPasswordToggle === true || (secureTextEntry && showPasswordToggle !== false))
  );
  const effectiveSecure = isPasswordField ? !passwordVisible : Boolean(secureTextEntry);

  const captureWebSelection = useCallback((): WebSelectionSnapshot | null => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') {
      return null;
    }
    const el = innerInputRef.current as unknown as HTMLInputElement | null;
    if (!el) return null;
    return {
      focused: document.activeElement === el,
      start: typeof el.selectionStart === 'number' ? el.selectionStart : null,
      end: typeof el.selectionEnd === 'number' ? el.selectionEnd : null,
    };
  }, []);

  const handleTogglePointerDown = useCallback(() => {
    pointerSnapshotRef.current = captureWebSelection();
  }, [captureWebSelection]);

  const handleTogglePassword = useCallback(
    (e?: any) => {
      e?.stopPropagation?.();
      if (Platform.OS === 'web') {
        const snapshot = pointerSnapshotRef.current ?? captureWebSelection();
        pointerSnapshotRef.current = null;
        if (snapshot?.focused) {
          pendingRestoreRef.current = snapshot;
        }
      }
      setPasswordVisible((prev) => !prev);
    },
    [captureWebSelection]
  );

  useLayoutEffect(() => {
    if (Platform.OS !== 'web' || !pendingRestoreRef.current || typeof document === 'undefined') {
      return;
    }
    const { focused: wasFocused, start, end } = pendingRestoreRef.current;
    pendingRestoreRef.current = null;

    const el = innerInputRef.current as unknown as HTMLInputElement | null;
    if (!el || !wasFocused) return;

    if (document.activeElement !== el) {
      el.focus({ preventScroll: true });
    }
    if (start !== null) {
      try {
        el.setSelectionRange(start, end ?? start);
      } catch {
        // Ignore if browser rejects setSelectionRange during type transition
      }
    }
  }, [passwordVisible]);

  const handleFocus = (e: any) => {
    setFocused(true);
    onFocus?.(e);
  };

  const handleBlur = (e: any) => {
    setFocused(false);
    onBlur?.(e);
  };

  return (
    <View style={[styles.container, containerStyle]}>
      {label ? (
        <FormLabel
          label={label}
          required={required}
          optional={optional}
          size={isLg ? 'lg' : 'md'}
          style={labelStyle}
        />
      ) : null}
      {isPasswordField ? (
        <View
          style={[
            styles.inputWrapper,
            isSoft && styles.inputSoft,
            isSm && styles.inputSm,
            isLg && styles.inputLg,
            inputContainerStyle,
            focused && styles.inputFocused,
            !!error && styles.inputError,
          ]}
        >
          <TextInput
            ref={setMergedRef}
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
            keyboardType={props.keyboardType ?? 'default'}
          />
          <Pressable
            testID={testID ? `${testID}-toggle` : undefined}
            onPress={handleTogglePassword}
            accessibilityRole="button"
            accessibilityLabel={passwordVisible ? 'Hide password' : 'Show password'}
            accessibilityState={{ selected: passwordVisible }}
            aria-pressed={passwordVisible}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            {...(Platform.OS === 'web'
              ? ({
                  type: 'button',
                  onMouseDown: (e: any) => e.preventDefault(),
                  onPointerDown: handleTogglePointerDown,
                } as any)
              : {})}
            style={({ pressed, hovered, focused: buttonFocused }: any) => [
              styles.eyeButton,
              hovered && styles.eyeButtonHovered,
              pressed && styles.eyeButtonPressed,
              buttonFocused && styles.eyeButtonFocused,
            ]}
          >
            {passwordVisible ? (
              <EyeOff size={iconSize} color={Colors.text.secondary} />
            ) : (
              <Eye size={iconSize} color={Colors.text.secondary} />
            )}
          </Pressable>
        </View>
      ) : (
        <TextInput
          ref={setMergedRef}
          testID={testID}
          style={[
            styles.input,
            isSoft && styles.inputSoft,
            isSm && styles.inputSm,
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
        <FormErrorText style={isLg ? styles.helperLg : undefined}>{error}</FormErrorText>
      ) : hint ? (
        <FormHelperText style={[isLg && styles.helperLg, hintStyle]}>{hint}</FormHelperText>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  container: { gap: Spacing[1.5] },
  input: {
    height: Dimensions.inputHeight,          // 48px
    backgroundColor: Colors.surface.default, // white
    borderRadius: Radius.lg,                 // 12px
    borderWidth: 1,
    borderColor: Colors.surface.border,      // #E2EAE6
    paddingHorizontal: Spacing[3.5],         // 14px horizontal
    paddingVertical: Platform.OS === 'web' ? 0 : Spacing[2.5],
    fontSize: 15,
    fontWeight: Typography.weight.regular,
    color: Colors.text.primary,
    minWidth: 0,
    overflow: 'hidden',
    ...(Platform.OS === 'web'
      ? ({ outlineStyle: 'none', outlineWidth: 0, boxShadow: 'none', boxSizing: 'border-box' } as any)
      : {}),
  },
  inputWrapper: {
    height: Dimensions.inputHeight,
    backgroundColor: Colors.surface.default,
    borderRadius: Radius.lg,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    paddingLeft: Spacing[3.5],
    paddingRight: Spacing[1.5],
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing[1.5],
    overflow: 'hidden',
  },
  innerInput: {
    flex: 1,
    height: '100%',
    fontSize: 15,
    fontWeight: Typography.weight.regular,
    color: Colors.text.primary,
    minWidth: 0,
    paddingVertical: Platform.OS === 'web' ? 0 : Spacing[2.5],
    ...(Platform.OS === 'web'
      ? ({ outlineStyle: 'none', outlineWidth: 0, boxShadow: 'none', boxSizing: 'border-box' } as any)
      : {}),
  },
  eyeButton: {
    width: 36,
    height: 36,
    borderRadius: Radius.md,
    justifyContent: 'center',
    alignItems: 'center',
    flexShrink: 0,
    backgroundColor: 'transparent',
    ...(Platform.OS === 'web'
      ? ({ outlineStyle: 'none', outlineWidth: 0, cursor: 'pointer' } as any)
      : {}),
  },
  eyeButtonHovered: {
    backgroundColor: Colors.surface.elevated,
  },
  eyeButtonPressed: {
    backgroundColor: Colors.brand.primaryLight,
    opacity: 0.85,
  },
  eyeButtonFocused: {
    borderWidth: 1.5,
    borderColor: Colors.brand.primary,
  },
  inputSm: {
    height: 44,
    borderRadius: Radius.md,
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
  inputSoft: {
    backgroundColor: '#F8FAF9',
    borderColor: '#E2EAE6',
  },
  inputFocused: {
    backgroundColor: Colors.surface.default,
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
