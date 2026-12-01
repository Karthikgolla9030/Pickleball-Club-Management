/**
 * SearchInput — Shared accessible search bar input following the design system.
 *
 * Solves two application-wide web & cross-platform focus issues without changing
 * any screen's existing layout, height, spacing, border radius, or color palette:
 *   1. Suppresses native browser `<input>` focus rectangle (`outlineStyle: 'none'`,
 *      `outlineWidth: 0`, `boxShadow: 'none'` on web) while rendering a clean,
 *      accessible design-system focus ring on the outer container (#176B57 brand
 *      border + subtle focus halo on light surfaces, mint halo on dark capsules).
 *   2. Provides a stable component identity when rendered inside scrollable/FlatList
 *      headers so typing continuously never drops input focus.
 */

import React, { forwardRef, useCallback, useState } from 'react';
import {
  Platform,
  StyleProp,
  StyleSheet,
  TextInput,
  TextInputProps,
  TextStyle,
  TouchableOpacity,
  View,
  ViewStyle,
} from 'react-native';
import { Search, X } from 'lucide-react-native';
import { Colors } from '@/theme';

export interface SearchInputProps extends Omit<TextInputProps, 'style'> {
  value: string;
  onChangeText: (text: string) => void;
  containerStyle?: StyleProp<ViewStyle>;
  focusedContainerStyle?: StyleProp<ViewStyle>;
  focusVariant?: 'light' | 'dark';
  inputStyle?: StyleProp<TextStyle>;
  iconSize?: number;
  iconColor?: string;
  iconStrokeWidth?: number;
  iconStyle?: StyleProp<ViewStyle>;
  leftIcon?: React.ReactNode;
  showClearButton?: boolean;
  onClear?: () => void;
  clearIcon?: React.ReactNode;
  clearIconSize?: number;
  clearIconColor?: string;
  clearButtonStyle?: StyleProp<ViewStyle>;
  clearAccessibilityLabel?: string;
  rightElement?: React.ReactNode;
  hitSlopClear?: { top?: number; bottom?: number; left?: number; right?: number };
}

export const SearchInput = forwardRef<TextInput, SearchInputProps>(function SearchInput(
  {
    value,
    onChangeText,
    containerStyle,
    focusedContainerStyle,
    focusVariant = 'light',
    inputStyle,
    iconSize = 16,
    iconColor = '#94A3B8',
    iconStrokeWidth,
    iconStyle,
    leftIcon,
    showClearButton = true,
    onClear,
    clearIcon,
    clearIconSize = 15,
    clearIconColor = '#94A3B8',
    clearButtonStyle,
    clearAccessibilityLabel = 'Clear search',
    rightElement,
    hitSlopClear = { top: 8, bottom: 8, left: 8, right: 8 },
    onFocus,
    onBlur,
    autoCapitalize = 'none',
    autoCorrect = false,
    returnKeyType = 'search',
    placeholderTextColor = '#94A3B8',
    ...rest
  },
  ref
) {
  const [isFocused, setIsFocused] = useState(false);

  const handleFocus = useCallback(
    (e: any) => {
      setIsFocused(true);
      onFocus?.(e);
    },
    [onFocus]
  );

  const handleBlur = useCallback(
    (e: any) => {
      setIsFocused(false);
      onBlur?.(e);
    },
    [onBlur]
  );

  const handleClear = useCallback(() => {
    if (onClear) {
      onClear();
    } else {
      onChangeText('');
    }
  }, [onClear, onChangeText]);

  const renderedLeftIcon =
    leftIcon === undefined ? (
      <Search
        size={iconSize}
        color={iconColor}
        {...(iconStrokeWidth != null ? { strokeWidth: iconStrokeWidth } : {})}
        style={iconStyle as any}
      />
    ) : (
      leftIcon
    );

  return (
    <View
      style={[
        styles.defaultContainer,
        containerStyle,
        isFocused &&
          (focusVariant === 'dark' ? styles.darkFocused : styles.lightFocused),
        isFocused && focusedContainerStyle,
      ]}
    >
      {renderedLeftIcon}
      <TextInput
        ref={ref}
        value={value}
        onChangeText={onChangeText}
        placeholderTextColor={placeholderTextColor}
        autoCapitalize={autoCapitalize}
        autoCorrect={autoCorrect}
        returnKeyType={returnKeyType}
        textAlignVertical={rest.multiline ? 'top' : 'center'}
        onFocus={handleFocus}
        onBlur={handleBlur}
        {...rest}
        style={[
          styles.defaultInput,
          !rest.multiline && styles.singleLineInput,
          inputStyle,
          Platform.OS === 'web' ? WEB_INPUT_RESET : undefined,
        ]}
      />
      {showClearButton && value.length > 0 && (
        <TouchableOpacity
          onPress={handleClear}
          hitSlop={hitSlopClear}
          style={clearButtonStyle}
          accessibilityRole="button"
          accessibilityLabel={clearAccessibilityLabel}
        >
          {clearIcon ?? <X size={clearIconSize} color={clearIconColor} />}
        </TouchableOpacity>
      )}
      {rightElement}
    </View>
  );
});

const WEB_INPUT_RESET = {
  outlineStyle: 'none',
  outlineWidth: 0,
  boxShadow: 'none',
} as any;

const styles = StyleSheet.create({
  defaultContainer: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  defaultInput: {
    flex: 1,
    minWidth: 0,
    paddingVertical: 0,
  },
  singleLineInput: {
    height: '100%',
  },
  lightFocused: {
    borderColor: Colors.brand.primary,
    ...(Platform.OS === 'web'
      ? ({ boxShadow: '0 0 0 2px rgba(23, 107, 87, 0.16)' } as any)
      : {}),
  },
  darkFocused: {
    borderColor: 'rgba(110, 231, 183, 0.9)',
    ...(Platform.OS === 'web'
      ? ({ boxShadow: '0 0 0 2px rgba(52, 211, 153, 0.28)' } as any)
      : {}),
  },
});
