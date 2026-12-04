/**
 * NewTicketForm — Clean, structured Support Ticket submission form shared across
 * Player Side and Club Side.
 *
 * Preserves all role-specific categories, priorities, optional club selection
 * (Player Side), facility linkage (Club Side), validation, loading, and error states.
 */

import React, { useMemo, useRef } from 'react';
import {
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import {
  AlertCircle,
  Building2,
  Send,
  Tag,
} from 'lucide-react-native';

import { AppText } from '@/components/AppText';
import { Button } from '@/components/Button';
import { Input } from '@/components/Input';
import { SelectPickerInput, SelectPickerOption } from '@/components/SelectPickerInput';
import { Colors, Radius } from '@/theme';
import {
  SupportFacilityReadonly,
  SupportFormField,
  SupportPrioritySelector,
  SupportPriorityValue,
} from './SupportFormControls';

export interface NewTicketFormProps {
  mode: 'player' | 'club';
  clubName?: string | null;
  subject: string;
  onChangeSubject: (val: string) => void;
  subjectError: string | null;
  category: string;
  categoryOptions: SelectPickerOption[];
  onChangeCategory: (val: string) => void;
  priority: string;
  onChangePriority: (val: SupportPriorityValue) => void;
  selectedClubId: string;
  clubOptions: SelectPickerOption[];
  onChangeClubId: (val: string) => void;
  isLoadingClubs: boolean;
  description: string;
  onChangeDescription: (val: string) => void;
  descriptionError: string | null;
  formError: string | null;
  isSubmitting: boolean;
  onSubmit: () => void;
  onDescriptionFocus?: () => void;
}

export function NewTicketForm({
  mode,
  clubName,
  subject,
  onChangeSubject,
  subjectError,
  category,
  categoryOptions,
  onChangeCategory,
  priority,
  onChangePriority,
  selectedClubId,
  clubOptions,
  onChangeClubId,
  isLoadingClubs,
  description,
  onChangeDescription,
  descriptionError,
  formError,
  isSubmitting,
  onSubmit,
  onDescriptionFocus,
}: NewTicketFormProps) {
  const { width: windowWidth } = useWindowDimensions();
  const isCompactWidth = windowWidth < 360;
  const isClub = mode === 'club';

  // Local ref guard to block accidental rapid double taps before React state flushes
  const submitLockRef = useRef(false);
  const handlePressSubmit = () => {
    if (isSubmitting || submitLockRef.current) return;
    submitLockRef.current = true;
    try {
      onSubmit();
    } finally {
      setTimeout(() => {
        submitLockRef.current = false;
      }, 300);
    }
  };

  const selectedCategoryOption = useMemo(
    () => categoryOptions.find((opt) => opt.value === category) || null,
    [categoryOptions, category]
  );

  const selectedClubOption = useMemo(
    () => clubOptions.find((opt) => opt.value === selectedClubId) || null,
    [clubOptions, selectedClubId]
  );

  return (
    <View style={[styles.formCard, isCompactWidth && styles.formCardCompact]}>
      {/* Form Introduction */}
      <View style={styles.formHeader}>
        <View style={styles.formTitleRow}>
          <AppText style={styles.formTitle}>Submit a Support Ticket</AppText>
          <AppText style={styles.requiredLegend}>* Required</AppText>
        </View>
        <AppText style={styles.formSubtitle}>
          {isClub
            ? 'Send an operational, court, or billing request directly to platform support.'
            : 'Describe your issue below and our support team will reply right in this thread.'}
        </AppText>
      </View>

      {/* Form-level validation or server error */}
      {formError ? (
        <View style={styles.formErrorBanner} accessibilityRole="alert">
          <AlertCircle size={16} color={Colors.status.error} strokeWidth={2} />
          <AppText style={styles.formErrorText}>{formError}</AppText>
        </View>
      ) : null}

      {/* Form Fields Stack */}
      <View style={styles.fieldsStack}>
        {/* 1. Subject */}
        <SupportFormField label="Subject" required error={subjectError}>
          <Input
            placeholder={
              isClub
                ? 'e.g. Court payout status or staff access'
                : 'e.g. Question about Sunday court booking'
            }
            value={subject}
            onChangeText={onChangeSubject}
            error={undefined}
            maxLength={255}
            editable={!isSubmitting}
            autoCapitalize="sentences"
            style={[
              styles.inputControl,
              !!subjectError && styles.inputControlError,
            ]}
          />
        </SupportFormField>

        {/* 2. Category (Compact dropdown + quiet subtitle caption below) */}
        <SupportFormField
          label="Category"
          caption={selectedCategoryOption?.subtitle || undefined}
        >
          <SelectPickerInput
            value={category}
            options={categoryOptions}
            onChange={onChangeCategory}
            modalTitle="Select Support Category"
            leadingIcon={<Tag size={16} color={Colors.brand.primary} strokeWidth={2} />}
            compact
            disabled={isSubmitting}
          />
        </SupportFormField>

        {/* 3. Priority */}
        <SupportFormField label="Priority">
          <SupportPrioritySelector
            value={priority}
            onChange={onChangePriority}
            disabled={isSubmitting}
          />
        </SupportFormField>

        {/* 4. Related Club (Player) / Linked Club Facility (Club) */}
        {isClub ? (
          <SupportFormField label="Club Facility" optionalTag="Auto-linked">
            <SupportFacilityReadonly clubName={clubName} />
          </SupportFormField>
        ) : (
          <SupportFormField
            label="Related Club"
            optionalTag="Optional"
            caption={
              selectedClubOption?.subtitle
                ? selectedClubOption.subtitle
                : 'Selected club staff & context help us resolve faster'
            }
          >
            <SelectPickerInput
              value={selectedClubId}
              options={clubOptions}
              onChange={onChangeClubId}
              placeholder="General Inquiry"
              modalTitle="Select Related Club"
              leadingIcon={<Building2 size={16} color={Colors.text.secondary} strokeWidth={2} />}
              compact
              isLoading={isLoadingClubs}
              loadingMessage="Loading clubs..."
              disabled={isSubmitting}
            />
          </SupportFormField>
        )}

        {/* 5. Description */}
        <SupportFormField
          label="Description"
          required
          rightMeta={`${description.length} / 5000`}
          error={descriptionError}
        >
          <Input
            placeholder="Include relevant dates, court names, booking references, or steps to reproduce..."
            multiline
            numberOfLines={5}
            value={description}
            onChangeText={onChangeDescription}
            onFocus={onDescriptionFocus}
            maxLength={5000}
            editable={!isSubmitting}
            autoCapitalize="sentences"
            style={[
              styles.descriptionInput,
              !!descriptionError && styles.inputControlError,
            ]}
          />
        </SupportFormField>
      </View>

      {/* Primary Submit Action */}
      <View style={styles.submitRow}>
        <Button
          label={isSubmitting ? 'Submitting Ticket...' : 'Submit Ticket'}
          variant="primary"
          size="md"
          fullWidth
          leftIcon={<Send size={15} color={Colors.white} strokeWidth={2.1} />}
          loading={isSubmitting}
          disabled={isSubmitting}
          onPress={handlePressSubmit}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  formCard: {
    backgroundColor: Colors.surface.default,
    borderWidth: 1,
    borderColor: '#E1ECE6',
    borderRadius: 16,
    padding: 20,
    gap: 18,
  },
  formCardCompact: {
    padding: 16,
    gap: 16,
  },
  formHeader: {
    gap: 5,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#EEF3F0',
  },
  formTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    flexWrap: 'wrap',
  },
  formTitle: {
    fontSize: 16.5,
    fontWeight: '700',
    color: Colors.text.primary,
    letterSpacing: -0.2,
  },
  requiredLegend: {
    fontSize: 11.5,
    fontWeight: '500',
    color: Colors.text.tertiary,
  },
  formSubtitle: {
    fontSize: 13,
    fontWeight: '400',
    color: Colors.text.secondary,
    lineHeight: 19,
  },
  formErrorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: Colors.status.errorBg,
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: Radius.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  formErrorText: {
    flex: 1,
    fontSize: 12.5,
    fontWeight: '500',
    color: Colors.status.error,
    lineHeight: 17.5,
  },
  fieldsStack: {
    gap: 18,
  },
  inputControl: {
    height: 46,
    borderRadius: Radius.lg,
  },
  inputControlError: {
    borderColor: Colors.status.error,
    borderWidth: 1.5,
  },
  descriptionInput: {
    minHeight: 122,
    borderRadius: Radius.lg,
  },
  submitRow: {
    paddingTop: 4,
  },
});
