/**
 * TimePickerInput — Reusable canonical time picker component.
 *
 * Provides:
 * - Touch-friendly input trigger with Clock icon and 12h formatted display
 * - 1-tap Clear button for optional/resettable fields
 * - Compact modal selector with clean AM/PM segmented switch, 4x3 Hour grid (1–12),
 *   and Minute selector (:00, :15, :30, :45 + optional 5m intervals)
 * - Emits canonical 24-hour "HH:mm" by default (or "HH:mm:ss" when includeSeconds is true)
 * - Backwards-compatible with 3-part time strings ("06:00:00") and 12-hour strings ("06:00 AM")
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TouchableOpacity,
  TouchableWithoutFeedback,
  View,
  ViewStyle,
} from 'react-native';
import { ChevronDown, Clock, X } from 'lucide-react-native';

import { Colors, Dimensions, Radius, Spacing, Typography } from '@/theme';
import { parseTimeString } from '@/utils/timeUtils';
import {
  FormErrorText,
  FormHelperText,
  FormLabel,
  stripTrailingRequiredMark,
} from './FormPrimitives';

export interface TimePickerInputProps {
  label?: string;
  value?: string | null; // Canonical "HH:mm", legacy "HH:mm:ss", or "hh:mm A"
  onChange?: (timeStr: string) => void;
  onChangeTime?: (timeStr: string) => void;
  placeholder?: string;
  error?: string;
  hint?: string;
  required?: boolean;
  disabled?: boolean;
  allowClear?: boolean;
  includeSeconds?: boolean; // Defaults to false (outputs "HH:mm")
  testID?: string;
  containerStyle?: ViewStyle;
  inputSize?: 'md' | 'lg';
  variant?: 'default' | 'soft';
}

const HOUR_ROWS: ReadonlyArray<readonly number[]> = [
  [1, 2, 3, 4],
  [5, 6, 7, 8],
  [9, 10, 11, 12],
];

const PRIMARY_MINUTES = ['00', '15', '30', '45'] as const;

const SECONDARY_MINUTE_ROWS: ReadonlyArray<readonly string[]> = [
  ['05', '10', '20', '25'],
  ['35', '40', '50', '55'],
];

export function TimePickerInput({
  label,
  value,
  onChange,
  onChangeTime,
  placeholder = 'Select time',
  error,
  hint,
  required,
  disabled = false,
  allowClear = true,
  includeSeconds = false,
  testID,
  containerStyle,
  inputSize = 'md',
  variant = 'default',
}: TimePickerInputProps) {
  const [modalVisible, setModalVisible] = useState(false);
  const [showAllMinutes, setShowAllMinutes] = useState(false);

  const parsedValue = useMemo(() => parseTimeString(value), [value]);

  const [selectedHour, setSelectedHour] = useState<number>(parsedValue ? parsedValue.hour12 : 6);
  const [selectedMinute, setSelectedMinute] = useState<string>(
    parsedValue ? String(parsedValue.minute).padStart(2, '0') : '00',
  );
  const [selectedPeriod, setSelectedPeriod] = useState<'AM' | 'PM'>(
    parsedValue ? parsedValue.period : 'AM',
  );

  useEffect(() => {
    if (parsedValue) {
      const minStr = String(parsedValue.minute).padStart(2, '0');
      setSelectedHour(parsedValue.hour12);
      setSelectedMinute(minStr);
      setSelectedPeriod(parsedValue.period);
    }
  }, [parsedValue, modalVisible]);

  const handleOpen = () => {
    if (disabled) return;
    if (parsedValue) {
      const minStr = String(parsedValue.minute).padStart(2, '0');
      setSelectedHour(parsedValue.hour12);
      setSelectedMinute(minStr);
      setSelectedPeriod(parsedValue.period);
      setShowAllMinutes(!(PRIMARY_MINUTES as readonly string[]).includes(minStr));
    } else {
      setSelectedHour(6);
      setSelectedMinute('00');
      setSelectedPeriod('AM');
      setShowAllMinutes(false);
    }
    setModalVisible(true);
  };

  const displayText = useMemo(() => {
    if (!parsedValue) return '';
    return parsedValue.str12;
  }, [parsedValue]);

  const previewText = useMemo(() => {
    const hStr = String(selectedHour).padStart(2, '0');
    return `${hStr}:${selectedMinute} ${selectedPeriod}`;
  }, [selectedHour, selectedMinute, selectedPeriod]);

  const cleanLabel = label ? stripTrailingRequiredMark(label) : undefined;

  const triggerChange = (canonicalTimeStr: string) => {
    onChange?.(canonicalTimeStr);
    onChangeTime?.(canonicalTimeStr);
  };

  const handleConfirm = () => {
    let h24 = selectedHour % 12;
    if (selectedPeriod === 'PM') h24 += 12;
    const hStr = String(h24).padStart(2, '0');
    const mStr = String(selectedMinute).padStart(2, '0');
    const canonical = includeSeconds ? `${hStr}:${mStr}:00` : `${hStr}:${mStr}`;
    triggerChange(canonical);
    setModalVisible(false);
  };

  const handleClear = (e?: { stopPropagation?: () => void }) => {
    e?.stopPropagation?.();
    triggerChange('');
    setModalVisible(false);
  };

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

      <TouchableOpacity
        testID={testID}
        style={[
          styles.inputRow,
          variant === 'soft' && styles.inputSoft,
          isLg && styles.inputRowLg,
          modalVisible && styles.inputFocused,
          !!error && styles.inputError,
          disabled && styles.inputDisabled,
        ]}
        onPress={handleOpen}
        activeOpacity={0.7}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityLabel={label || 'Select Time'}
      >
        <Clock
          size={17}
          color={parsedValue ? Colors.brand.primary : Colors.text.tertiary}
          style={styles.leadingIcon}
        />

        <Text
          numberOfLines={1}
          style={[
            styles.valueText,
            isLg && styles.valueTextLg,
            !parsedValue && styles.placeholderText,
            !parsedValue && isLg && styles.valueTextLg,
          ]}
        >
          {displayText || placeholder}
        </Text>

        {parsedValue && allowClear && !disabled ? (
          <TouchableOpacity
            style={styles.clearBtn}
            onPress={handleClear}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            accessibilityRole="button"
            accessibilityLabel="Clear time"
          >
            <X size={15} color={Colors.text.tertiary} />
          </TouchableOpacity>
        ) : (
          <ChevronDown size={16} color={Colors.text.tertiary} />
        )}
      </TouchableOpacity>

      {error ? (
        <FormErrorText style={isLg ? styles.helperLg : undefined}>{error}</FormErrorText>
      ) : hint ? (
        <FormHelperText style={isLg ? styles.helperLg : undefined}>{hint}</FormHelperText>
      ) : null}

      <Modal
        visible={modalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setModalVisible(false)}
      >
        <TouchableWithoutFeedback onPress={() => setModalVisible(false)}>
          <View style={styles.modalOverlay}>
            <TouchableWithoutFeedback>
              <View style={styles.modalContent} testID={testID ? `${testID}-modal` : undefined}>
                {/* Compact Header */}
                <View style={styles.modalHeader}>
                  <Text style={styles.modalTitle} numberOfLines={1}>
                    {cleanLabel || 'Select Time'}
                  </Text>
                  <Pressable
                    style={({ hovered, pressed }: any) => [
                      styles.closeBtn,
                      hovered && styles.closeBtnHovered,
                      pressed && styles.btnPressed,
                    ]}
                    onPress={() => setModalVisible(false)}
                    hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                    accessibilityRole="button"
                    accessibilityLabel="Close picker"
                  >
                    <X size={16} color={Colors.text.secondary} />
                  </Pressable>
                </View>

                {/* Live Preview + Compact AM / PM Segmented Control */}
                <View style={styles.previewBar}>
                  <View style={styles.previewValueGroup}>
                    <Clock size={16} color={Colors.brand.primary} strokeWidth={2} />
                    <Text style={styles.previewText}>{previewText}</Text>
                  </View>

                  <View style={styles.periodTrack} accessibilityRole="radiogroup">
                    {(['AM', 'PM'] as const).map((period) => {
                      const isActive = selectedPeriod === period;
                      return (
                        <Pressable
                          key={period}
                          testID={testID ? `${testID}-period-${period.toLowerCase()}` : undefined}
                          onPress={() => setSelectedPeriod(period)}
                          accessibilityRole="radio"
                          accessibilityState={{ selected: isActive }}
                          aria-checked={isActive}
                          style={({ pressed }: any) => [
                            styles.periodSegment,
                            isActive && styles.periodSegmentActive,
                            pressed && styles.btnPressed,
                          ]}
                        >
                          <Text
                            style={[
                              styles.periodSegmentText,
                              isActive && styles.periodSegmentTextActive,
                            ]}
                          >
                            {period}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>

                {/* Hours Grid (3 rows x 4 columns) */}
                <View style={styles.sectionBlock}>
                  <Text style={styles.sectionLabel}>Hour</Text>
                  <View style={styles.gridRows}>
                    {HOUR_ROWS.map((row, rIdx) => (
                      <View key={rIdx} style={styles.gridRow}>
                        {row.map((hr) => {
                          const isSelected = hr === selectedHour;
                          return (
                            <Pressable
                              key={hr}
                              testID={testID ? `${testID}-hour-${hr}` : undefined}
                              onPress={() => setSelectedHour(hr)}
                              accessibilityRole="button"
                              accessibilityLabel={`${hr} o'clock`}
                              accessibilityState={{ selected: isSelected }}
                              aria-pressed={isSelected}
                              style={({ hovered, pressed }: any) => [
                                styles.cell,
                                isSelected ? styles.cellSelected : styles.cellUnselected,
                                hovered && !isSelected && styles.cellHovered,
                                pressed && styles.btnPressed,
                              ]}
                            >
                              <Text
                                style={[
                                  styles.cellText,
                                  isSelected && styles.cellTextSelected,
                                ]}
                              >
                                {hr}
                              </Text>
                            </Pressable>
                          );
                        })}
                      </View>
                    ))}
                  </View>
                </View>

                {/* Minutes Grid */}
                <View style={styles.sectionBlock}>
                  <View style={styles.minuteHeaderRow}>
                    <Text style={styles.sectionLabel}>Minute</Text>
                    <Pressable
                      onPress={() => setShowAllMinutes((prev) => !prev)}
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                      accessibilityRole="button"
                    >
                      <Text style={styles.toggleMinutesText}>
                        {showAllMinutes ? 'Less' : 'More (:05–:55)'}
                      </Text>
                    </Pressable>
                  </View>

                  <View style={styles.gridRows}>
                    <View style={styles.gridRow}>
                      {PRIMARY_MINUTES.map((min) => {
                        const isSelected = min === selectedMinute;
                        return (
                          <Pressable
                            key={min}
                            testID={testID ? `${testID}-minute-${min}` : undefined}
                            onPress={() => setSelectedMinute(min)}
                            accessibilityRole="button"
                            accessibilityLabel={`:${min} minutes`}
                            accessibilityState={{ selected: isSelected }}
                            aria-pressed={isSelected}
                            style={({ hovered, pressed }: any) => [
                              styles.cell,
                              isSelected ? styles.cellSelected : styles.cellUnselected,
                              hovered && !isSelected && styles.cellHovered,
                              pressed && styles.btnPressed,
                            ]}
                          >
                            <Text
                              style={[
                                styles.cellText,
                                isSelected && styles.cellTextSelected,
                              ]}
                            >
                              :{min}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>

                    {showAllMinutes &&
                      SECONDARY_MINUTE_ROWS.map((row, rIdx) => (
                        <View key={rIdx} style={styles.gridRow}>
                          {row.map((min) => {
                            const isSelected = min === selectedMinute;
                            return (
                              <Pressable
                                key={min}
                                testID={testID ? `${testID}-minute-${min}` : undefined}
                                onPress={() => setSelectedMinute(min)}
                                accessibilityRole="button"
                                accessibilityLabel={`:${min} minutes`}
                                accessibilityState={{ selected: isSelected }}
                                aria-pressed={isSelected}
                                style={({ hovered, pressed }: any) => [
                                  styles.cellCompact,
                                  isSelected ? styles.cellSelected : styles.cellSecondaryUnselected,
                                  hovered && !isSelected && styles.cellHovered,
                                  pressed && styles.btnPressed,
                                ]}
                              >
                                <Text
                                  style={[
                                    styles.cellCompactText,
                                    isSelected && styles.cellTextSelected,
                                  ]}
                                >
                                  :{min}
                                </Text>
                              </Pressable>
                            );
                          })}
                        </View>
                      ))}
                  </View>
                </View>

                {/* Footer Actions */}
                <View style={styles.modalActions}>
                  <View style={styles.leftActions}>
                    {allowClear && (
                      <Pressable
                        style={({ pressed }: any) => [
                          styles.clearModalBtn,
                          pressed && styles.btnPressed,
                        ]}
                        onPress={() => handleClear()}
                        accessibilityRole="button"
                      >
                        <Text style={styles.clearModalBtnText}>Clear</Text>
                      </Pressable>
                    )}
                  </View>

                  <View style={styles.rightActions}>
                    <Pressable
                      style={({ hovered, pressed }: any) => [
                        styles.cancelBtn,
                        hovered && styles.cancelBtnHovered,
                        pressed && styles.btnPressed,
                      ]}
                      onPress={() => setModalVisible(false)}
                      accessibilityRole="button"
                    >
                      <Text style={styles.cancelBtnText}>Cancel</Text>
                    </Pressable>

                    <Pressable
                      testID={testID ? `${testID}-confirm` : undefined}
                      style={({ hovered, pressed }: any) => [
                        styles.confirmBtn,
                        hovered && styles.confirmBtnHovered,
                        pressed && styles.btnPressed,
                      ]}
                      onPress={handleConfirm}
                      accessibilityRole="button"
                    >
                      <Text style={styles.confirmBtnText}>Done</Text>
                    </Pressable>
                  </View>
                </View>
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
    paddingHorizontal: Spacing[3.5],
    overflow: 'hidden',
  },
  inputRowLg: {
    height: 52,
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
  leadingIcon: {
    marginRight: Spacing[2.5],
  },
  valueText: {
    flex: 1,
    fontSize: 15,
    color: Colors.text.primary,
    fontWeight: Typography.weight.regular,
  },
  valueTextLg: {
    fontSize: 15,
  },
  placeholderText: {
    fontSize: 15,
    color: Colors.text.tertiary,
    fontWeight: Typography.weight.regular,
  },
  clearBtn: {
    padding: Spacing[1],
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

  // Compact Modal Styles
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(19, 52, 46, 0.45)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: Spacing[4],
  },
  modalContent: {
    width: '100%',
    maxWidth: 344,
    backgroundColor: Colors.surface.default,
    borderRadius: Radius.xl,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    padding: Spacing[4],
    shadowColor: '#0F2A24',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.14,
    shadowRadius: 20,
    elevation: 8,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: Spacing[3],
  },
  modalTitle: {
    fontSize: 15,
    fontWeight: '600',
    color: Colors.text.primary,
  },
  closeBtn: {
    width: 30,
    height: 30,
    borderRadius: Radius.full,
    backgroundColor: '#F3F7F5',
    alignItems: 'center',
    justifyContent: 'center',
    ...(Platform.OS === 'web' ? ({ cursor: 'pointer' } as any) : {}),
  },
  closeBtnHovered: {
    backgroundColor: '#E6EFEA',
  },
  btnPressed: {
    opacity: 0.82,
  },
  previewBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F6FAF8',
    borderWidth: 1,
    borderColor: '#E2EAE6',
    borderRadius: Radius.lg,
    paddingLeft: 12,
    paddingRight: 5,
    paddingVertical: 5,
    marginBottom: Spacing[3.5],
  },
  previewValueGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  previewText: {
    fontSize: 16.5,
    fontWeight: Typography.weight.semibold,
    color: Colors.text.primary,
    letterSpacing: 0.1,
    fontVariant: ['tabular-nums'],
  },
  periodTrack: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#E7EFEA',
    borderRadius: 9,
    padding: 3,
    gap: 2,
  },
  periodSegment: {
    minWidth: 44,
    height: 30,
    paddingHorizontal: 10,
    borderRadius: 7,
    alignItems: 'center',
    justifyContent: 'center',
    ...(Platform.OS === 'web' ? ({ cursor: 'pointer', userSelect: 'none' } as any) : {}),
  },
  periodSegmentActive: {
    backgroundColor: Colors.brand.primary,
  },
  periodSegmentText: {
    fontSize: 12.5,
    fontWeight: Typography.weight.medium,
    color: Colors.text.secondary,
  },
  periodSegmentTextActive: {
    color: Colors.text.inverse,
    fontWeight: Typography.weight.semibold,
  },
  sectionBlock: {
    marginBottom: Spacing[3],
  },
  sectionLabel: {
    fontSize: 12,
    fontWeight: Typography.weight.medium,
    color: Colors.text.secondary,
    marginBottom: 6,
  },
  minuteHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  toggleMinutesText: {
    fontSize: 12,
    fontWeight: '500',
    color: Colors.brand.primary,
    ...(Platform.OS === 'web' ? ({ cursor: 'pointer' } as any) : {}),
  },
  gridRows: {
    gap: 7,
  },
  gridRow: {
    flexDirection: 'row',
    gap: 7,
  },
  cell: {
    flex: 1,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 10,
    ...(Platform.OS === 'web' ? ({ cursor: 'pointer', userSelect: 'none' } as any) : {}),
  },
  cellCompact: {
    flex: 1,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 8,
    ...(Platform.OS === 'web' ? ({ cursor: 'pointer', userSelect: 'none' } as any) : {}),
  },
  cellUnselected: {
    backgroundColor: '#F8FAF9',
    borderWidth: 1,
    borderColor: '#E2EAE6',
  },
  cellSecondaryUnselected: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E7EEEA',
  },
  cellSelected: {
    backgroundColor: Colors.brand.primaryLight,
    borderWidth: 1.5,
    borderColor: Colors.brand.primary,
  },
  cellHovered: {
    backgroundColor: Colors.surface.elevated,
    borderColor: '#9FB9B2',
  },
  cellText: {
    fontSize: 14,
    fontWeight: '500',
    color: Colors.text.primary,
    fontVariant: ['tabular-nums'],
  },
  cellCompactText: {
    fontSize: 12.5,
    fontWeight: '500',
    color: Colors.text.secondary,
    fontVariant: ['tabular-nums'],
  },
  cellTextSelected: {
    color: Colors.brand.primaryDark,
    fontWeight: Typography.weight.semibold,
  },
  modalActions: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: Spacing[1],
    paddingTop: Spacing[3],
    borderTopWidth: 1,
    borderTopColor: '#EDF2EE',
  },
  leftActions: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  rightActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing[2],
  },
  clearModalBtn: {
    paddingHorizontal: Spacing[2],
    paddingVertical: 7,
    borderRadius: Radius.md,
    ...(Platform.OS === 'web' ? ({ cursor: 'pointer' } as any) : {}),
  },
  clearModalBtnText: {
    fontSize: 13,
    color: Colors.status.error,
    fontWeight: '500',
  },
  cancelBtn: {
    height: 40,
    paddingHorizontal: 14,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: Colors.surface.border,
    backgroundColor: Colors.surface.default,
    ...(Platform.OS === 'web' ? ({ cursor: 'pointer' } as any) : {}),
  },
  cancelBtnHovered: {
    backgroundColor: '#F3F7F5',
  },
  cancelBtnText: {
    fontSize: 13.5,
    color: Colors.text.primary,
    fontWeight: Typography.weight.medium,
  },
  confirmBtn: {
    height: 40,
    paddingHorizontal: 18,
    borderRadius: 10,
    backgroundColor: Colors.brand.primary,
    alignItems: 'center',
    justifyContent: 'center',
    ...(Platform.OS === 'web' ? ({ cursor: 'pointer' } as any) : {}),
  },
  confirmBtnHovered: {
    backgroundColor: Colors.brand.primaryDark,
  },
  confirmBtnText: {
    fontSize: 13.5,
    color: '#FFFFFF',
    fontWeight: Typography.weight.semibold,
  },
});
