/**
 * InternationalPhoneInput — Modern international phone number input
 *
 * Features:
 * - Searchable country dropdown modal with 245+ countries
 * - Country flag emoji, country name, and international calling code
 * - Automatic number formatting as user types (via libphonenumber-js AsYouType)
 * - Intelligent paste handling (extracts calling code if present without duplication)
 * - Automatic detection of existing saved E.164 phone numbers (defaults to US only when empty)
 * - Clean E.164 storage representation (+14155550132) while displaying human-friendly format
 * - Built-in phone number validation using Google's libphonenumber metadata
 * - Standardized styling consistent with FormField and Input
 */

import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  FlatList,
  Modal,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  TouchableWithoutFeedback,
  View,
  ViewStyle,
} from 'react-native';
import {
  AsYouType,
  CountryCode,
  getCountries,
  getCountryCallingCode,
  isValidPhoneNumber,
  parsePhoneNumberFromString,
} from 'libphonenumber-js';
import { ChevronDown, Search, X } from 'lucide-react-native';

import { Colors, Dimensions, Radius, Spacing, Typography } from '@/theme';
import { SearchInput } from './SearchInput';
import {
  FormErrorText,
  FormHelperText,
  FormLabel,
  stripTrailingRequiredMark,
} from './FormPrimitives';

/**
 * Validate an E.164 international phone string strictly against libphonenumber metadata
 * (also permitting NANP 555 demo numbers).
 */
export function validateInternationalPhone(value?: string | null): boolean {
  const cleaned = (value || '').trim();
  if (!cleaned || !cleaned.startsWith('+')) return false;
  const parsed = parsePhoneNumberFromString(cleaned);
  if (!parsed) return false;
  if (isValidPhoneNumber(cleaned)) return true;
  if (parsed.countryCallingCode === '1') {
    const nat = String(parsed.nationalNumber || '');
    if (nat.length === 10 && nat.slice(3, 6) === '555') return true;
  }
  return false;
}

// Helper to generate flag emoji from ISO country code
export function getFlagEmoji(countryCode: string): string {
  if (!countryCode || countryCode.length !== 2) return '🌐';
  const codePoints = countryCode
    .toUpperCase()
    .split('')
    .map((char) => 127397 + char.charCodeAt(0));
  return String.fromCodePoint(...codePoints);
}

// Generate country items
interface CountryItem {
  code: CountryCode;
  name: string;
  dialCode: string;
  flag: string;
}

const intlDisplay = typeof Intl !== 'undefined' && (Intl as any).DisplayNames
  ? new (Intl as any).DisplayNames(['en'], { type: 'region' })
  : null;

const ALL_COUNTRIES: CountryItem[] = (() => {
  const codes = getCountries();
  const list: CountryItem[] = [];

  for (const code of codes) {
    let name = code;
    try {
      if (intlDisplay) {
        name = intlDisplay.of(code) || code;
      }
    } catch {
      name = code;
    }
    const dialCode = `+${getCountryCallingCode(code)}`;
    list.push({
      code,
      name,
      dialCode,
      flag: getFlagEmoji(code),
    });
  }

  // Sort alphabetically by name, but prioritize US, CA, GB, IN, AU at the top
  const priorityCodes = new Set(['US', 'CA', 'GB', 'IN', 'AU']);
  const priorityList = list.filter((c) => priorityCodes.has(c.code));
  const remainingList = list.filter((c) => !priorityCodes.has(c.code));

  remainingList.sort((a, b) => a.name.localeCompare(b.name));
  return [...priorityList, ...remainingList];
})();

export interface InternationalPhoneInputProps {
  label?: string;
  value?: string | null; // E.164 phone string (e.g., "+14155550132")
  onChangeText?: (e164: string) => void;
  defaultCountry?: CountryCode;
  placeholder?: string;
  error?: string;
  hint?: string;
  required?: boolean;
  disabled?: boolean;
  testID?: string;
  containerStyle?: ViewStyle;
  inputSize?: 'md' | 'lg';
  variant?: 'default' | 'soft';
}

export function InternationalPhoneInput({
  label,
  value,
  onChangeText,
  defaultCountry = 'US',
  placeholder,
  error,
  hint,
  required,
  disabled = false,
  testID,
  containerStyle,
  inputSize = 'md',
  variant = 'default',
}: InternationalPhoneInputProps) {
  const [selectedCountry, setSelectedCountry] = useState<CountryCode>(defaultCountry);
  const [nationalNumber, setNationalNumber] = useState<string>('');
  const [modalVisible, setModalVisible] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [focused, setFocused] = useState<boolean>(false);

  const inputRef = useRef<TextInput>(null);
  const lastEmittedValueRef = useRef<string | null>(null);
  const userExplicitlySelectedCountryRef = useRef<boolean>(false);

  // Sync incoming value with internal state only on external prop changes
  useEffect(() => {
    // If the change was emitted by our own handleTextChange, do not re-process
    if (value === lastEmittedValueRef.current) {
      return;
    }

    if (!value || !value.trim()) {
      setNationalNumber('');
      return;
    }

    const trimmed = value.trim();
    const currentDialCode = `+${getCountryCallingCode(selectedCountry)}`;

    // If incoming value begins with current country's dial code, KEEP current country!
    // Never auto-switch country (e.g. US <-> CA) when they share the same dial code or while typing.
    if (trimmed.startsWith(currentDialCode)) {
      const rawDigits = trimmed.slice(currentDialCode.length).replace(/\D/g, '');
      const ayt = new AsYouType(selectedCountry);
      setNationalNumber(ayt.input(rawDigits));
      return;
    }

    // If the user explicitly chose a country from the dropdown, preserve their choice
    if (userExplicitlySelectedCountryRef.current) {
      const ayt = new AsYouType(selectedCountry);
      setNationalNumber(ayt.input(trimmed.replace(/\D/g, '')));
      return;
    }

    // Only for external numbers that start with a DIFFERENT dial code, parse country
    const parsed = parsePhoneNumberFromString(trimmed);
    if (parsed && parsed.country) {
      setSelectedCountry(parsed.country);
      setNationalNumber(parsed.formatNational());
    } else if (trimmed.startsWith('+')) {
      // Find matching country by longest matching dial code
      const matching = ALL_COUNTRIES.filter((c) => trimmed.startsWith(c.dialCode))
        .sort((a, b) => b.dialCode.length - a.dialCode.length);
      if (matching.length > 0) {
        setSelectedCountry(matching[0].code);
        const raw = trimmed.slice(matching[0].dialCode.length).replace(/\D/g, '');
        const ayt = new AsYouType(matching[0].code);
        setNationalNumber(ayt.input(raw));
        return;
      }
      setNationalNumber(trimmed);
    } else {
      const ayt = new AsYouType(selectedCountry);
      setNationalNumber(ayt.input(trimmed));
    }
  }, [value, selectedCountry]);

  const countryItem = useMemo(() => {
    return ALL_COUNTRIES.find((c) => c.code === selectedCountry) || ALL_COUNTRIES[0];
  }, [selectedCountry]);

  // Handle number input & formatting
  const handleTextChange = (text: string) => {
    // Check if user pasted an international number starting with '+'
    if (text.startsWith('+')) {
      const parsed = parsePhoneNumberFromString(text);
      if (parsed && parsed.country) {
        // If current selected country shares dial code with parsed country (e.g. US and CA), keep selected country
        const currentDialCode = `+${getCountryCallingCode(selectedCountry)}`;
        const parsedDialCode = `+${getCountryCallingCode(parsed.country)}`;
        const targetCountry = currentDialCode === parsedDialCode ? selectedCountry : parsed.country;

        setSelectedCountry(targetCountry);
        userExplicitlySelectedCountryRef.current = true;
        const formatted = parsed.formatNational();
        setNationalNumber(formatted);
        lastEmittedValueRef.current = parsed.number;
        onChangeText?.(parsed.number);
        return;
      }
    }

    // Strip non-digits for formatting
    const rawDigits = text.replace(/\D/g, '');
    if (!rawDigits) {
      setNationalNumber('');
      lastEmittedValueRef.current = '';
      onChangeText?.('');
      return;
    }

    const ayt = new AsYouType(selectedCountry);
    const formatted = ayt.input(rawDigits);
    setNationalNumber(formatted);

    // Compute E.164 value
    const dialCode = `+${getCountryCallingCode(selectedCountry)}`;
    const fullE164 = `${dialCode}${rawDigits}`;
    lastEmittedValueRef.current = fullE164;
    onChangeText?.(fullE164);
  };

  // Handle changing country
  const handleSelectCountry = (country: CountryItem) => {
    setSelectedCountry(country.code);
    userExplicitlySelectedCountryRef.current = true;
    setModalVisible(false);
    setSearchQuery('');

    // Re-format existing digits for the new country
    const rawDigits = nationalNumber.replace(/\D/g, '');
    if (rawDigits) {
      const ayt = new AsYouType(country.code);
      const formatted = ayt.input(rawDigits);
      setNationalNumber(formatted);
      const fullE164 = `${country.dialCode}${rawDigits}`;
      lastEmittedValueRef.current = fullE164;
      onChangeText?.(fullE164);
    }
  };

  // Filter countries for modal
  const filteredCountries = useMemo(() => {
    if (!searchQuery.trim()) return ALL_COUNTRIES;
    const q = searchQuery.toLowerCase().trim();
    return ALL_COUNTRIES.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.code.toLowerCase().includes(q) ||
        c.dialCode.includes(q)
    );
  }, [searchQuery]);

  const cleanLabel = label ? stripTrailingRequiredMark(label) : undefined;

  // Placeholder based on country
  const defaultPlaceholder = useMemo(() => {
    if (placeholder) return placeholder;
    switch (selectedCountry) {
      case 'US':
      case 'CA':
        return '(555) 000-0000';
      case 'IN':
        return '98765 43210';
      case 'GB':
        return '7911 123456';
      case 'AU':
        return '412 345 678';
      default:
        return 'Phone number';
    }
  }, [placeholder, selectedCountry]);

  const isLg = inputSize === 'lg';

  return (
    <View style={[styles.container, containerStyle]}>
      {cleanLabel ? (
        <FormLabel
          label={cleanLabel}
          required={required}
          size={isLg ? 'lg' : 'md'}
        />
      ) : null}

      <View
        style={[
          styles.inputRow,
          variant === 'soft' && styles.inputSoft,
          isLg && styles.inputRowLg,
          focused && styles.inputFocused,
          !!error && styles.inputError,
          disabled && styles.inputDisabled,
        ]}
      >
        {/* Country Selector Button */}
        <TouchableOpacity
          style={styles.countryButton}
          onPress={() => !disabled && setModalVisible(true)}
          activeOpacity={0.7}
          disabled={disabled}
          accessibilityLabel={`Select Country. Currently ${countryItem.name} ${countryItem.dialCode}`}
        >
          <Text style={styles.flagText}>{countryItem.flag}</Text>
          <Text style={[styles.dialCodeText, isLg && styles.dialCodeTextLg]}>{countryItem.dialCode}</Text>
          <ChevronDown size={14} color={Colors.text.tertiary} style={styles.chevronIcon} />
        </TouchableOpacity>

        <View style={styles.divider} />

        {/* National Number Input */}
        <TextInput
          ref={inputRef}
          testID={testID}
          style={[styles.textInput, isLg && styles.textInputLg]}
          value={nationalNumber}
          onChangeText={handleTextChange}
          placeholder={defaultPlaceholder}
          placeholderTextColor={Colors.text.tertiary}
          keyboardType="phone-pad"
          editable={!disabled}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          autoCapitalize="none"
          autoCorrect={false}
        />

        {nationalNumber.length > 0 && !disabled && (
          <TouchableOpacity
            style={styles.clearButton}
            onPress={() => {
              setNationalNumber('');
              onChangeText?.('');
            }}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <X size={14} color={Colors.text.tertiary} />
          </TouchableOpacity>
        )}
      </View>

      {error ? (
        <FormErrorText style={isLg ? styles.helperLg : undefined}>{error}</FormErrorText>
      ) : hint ? (
        <FormHelperText style={isLg ? styles.helperLg : undefined}>{hint}</FormHelperText>
      ) : null}

      {/* Country Selection Modal */}
      <Modal
        visible={modalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setModalVisible(false)}
      >
        <TouchableWithoutFeedback onPress={() => setModalVisible(false)}>
          <View style={styles.modalOverlay}>
            <TouchableWithoutFeedback>
              <View style={styles.modalContent}>
                {/* Modal Header */}
                <View style={styles.modalHeader}>
                  <Text style={styles.modalTitle}>Select Country</Text>
                  <TouchableOpacity
                    style={styles.closeBtn}
                    onPress={() => setModalVisible(false)}
                    hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                  >
                    <X size={20} color={Colors.text.primary} />
                  </TouchableOpacity>
                </View>

                {/* Search Bar */}
                <SearchInput
                  containerStyle={styles.searchBar}
                  inputStyle={styles.searchInput}
                  iconSize={16}
                  iconColor={Colors.text.tertiary}
                  clearIconSize={14}
                  clearIconColor={Colors.text.tertiary}
                  placeholder="Search by country or dialing code..."
                  placeholderTextColor={Colors.text.tertiary}
                  value={searchQuery}
                  onChangeText={setSearchQuery}
                  autoFocus
                  clearButtonMode="while-editing"
                  clearAccessibilityLabel="Clear country search"
                />

                {/* Country List */}
                <FlatList
                  data={filteredCountries}
                  keyExtractor={(item) => `${item.code}-${item.dialCode}`}
                  keyboardShouldPersistTaps="handled"
                  showsVerticalScrollIndicator
                  renderItem={({ item }) => {
                    const isSelected = item.code === selectedCountry;
                    return (
                      <TouchableOpacity
                        style={[styles.countryItemRow, isSelected && styles.countryItemRowSelected]}
                        onPress={() => handleSelectCountry(item)}
                        activeOpacity={0.7}
                      >
                        <Text style={styles.itemFlag}>{item.flag}</Text>
                        <Text style={[styles.itemName, isSelected && styles.itemNameSelected]} numberOfLines={1}>
                          {item.name}
                        </Text>
                        <Text style={styles.itemDialCode}>{item.dialCode}</Text>
                      </TouchableOpacity>
                    );
                  }}
                  ItemSeparatorComponent={() => <View style={styles.itemSeparator} />}
                  ListEmptyComponent={() => (
                    <View style={styles.emptyContainer}>
                      <Text style={styles.emptyText}>No countries match "{searchQuery}"</Text>
                    </View>
                  )}
                />
              </View>
            </TouchableWithoutFeedback>
          </View>
        </TouchableWithoutFeedback>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: Spacing[1.5],
  },
  label: {
    fontSize: 14,
    fontWeight: '600',
    color: Colors.text.primary,
    letterSpacing: 0.1,
  },
  labelLg: {
    fontSize: 14.5,
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    height: Dimensions.inputHeight,
    backgroundColor: Colors.surface.default,
    borderRadius: Radius.lg,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    paddingHorizontal: Spacing[2.5],
    overflow: 'hidden',
  },
  inputRowLg: {
    height: 52,
    paddingHorizontal: Spacing[3],
  },
  inputSoft: {
    backgroundColor: '#F8FAF9',
    borderColor: '#E2EAE6',
  },
  inputFocused: {
    backgroundColor: Colors.surface.default,
    borderColor: Colors.brand.primary,
    borderWidth: 1.5,
  },
  inputError: {
    borderColor: Colors.status.error,
    borderWidth: 1.5,
  },
  inputDisabled: {
    backgroundColor: Colors.surface.elevated,
    opacity: 0.6,
  },
  countryButton: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 6,
    height: '100%',
    gap: 4,
    flexShrink: 0,
  },
  flagText: {
    fontSize: 16,
  },
  dialCodeText: {
    fontSize: 14,
    fontWeight: Typography.weight.medium,
    color: Colors.text.primary,
  },
  dialCodeTextLg: {
    fontSize: 14.5,
  },
  chevronIcon: {
    marginLeft: 2,
    flexShrink: 0,
  },
  divider: {
    width: 1,
    height: 22,
    backgroundColor: Colors.surface.border,
    marginHorizontal: 6,
    flexShrink: 0,
  },
  textInput: {
    flex: 1,
    height: '100%',
    paddingHorizontal: Spacing[2],
    fontSize: 15,
    color: Colors.text.primary,
    minWidth: 0,
    ...(Platform.OS === 'web'
      ? ({ outlineStyle: 'none', boxSizing: 'border-box' } as any)
      : {}),
  },
  textInputLg: {
    fontSize: 15,
  },
  clearButton: {
    padding: Spacing[1.5],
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

  // Modal Styles
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: Spacing[4],
  },
  modalContent: {
    width: '100%',
    maxWidth: 440,
    maxHeight: '85%',
    backgroundColor: Colors.surface.default,
    borderRadius: Radius.xl,
    padding: Spacing[4],
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.15,
    shadowRadius: 12,
    elevation: 8,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: Spacing[3],
  },
  modalTitle: {
    fontSize: Typography.size.md,
    fontWeight: Typography.weight.semibold,
    color: Colors.text.primary,
  },
  closeBtn: {
    padding: Spacing[1],
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.surface.elevated,
    borderRadius: Radius.md,
    paddingHorizontal: Spacing[3],
    height: 42,
    gap: Spacing[2],
    marginBottom: Spacing[3],
  },
  searchInput: {
    flex: 1,
    height: '100%',
    fontSize: Typography.size.sm,
    color: Colors.text.primary,
    ...(Platform.OS === 'web'
      ? ({ outlineStyle: 'none' } as any)
      : {}),
  },
  countryItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: Spacing[3],
    paddingHorizontal: Spacing[2],
    borderRadius: Radius.md,
  },
  countryItemRowSelected: {
    backgroundColor: Colors.brand.primaryLight || '#E8F5EE',
  },
  itemFlag: {
    fontSize: 22,
    marginRight: Spacing[3],
  },
  itemName: {
    flex: 1,
    fontSize: Typography.size.sm,
    color: Colors.text.primary,
  },
  itemNameSelected: {
    fontWeight: Typography.weight.semibold,
    color: Colors.brand.primary,
  },
  itemDialCode: {
    fontSize: Typography.size.sm,
    fontWeight: Typography.weight.medium,
    color: Colors.text.secondary,
    marginLeft: Spacing[2],
  },
  itemSeparator: {
    height: 1,
    backgroundColor: Colors.surface.border,
  },
  emptyContainer: {
    paddingVertical: Spacing[8],
    alignItems: 'center',
  },
  emptyText: {
    fontSize: Typography.size.sm,
    color: Colors.text.tertiary,
  },
});
