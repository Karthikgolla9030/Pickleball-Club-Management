/**
 * ClubPolicyForm — Structured 5-section Club Policy authoring form shared by:
 * - Mobile full-screen editor (/club-portal/club-policy-editor)
 * - Desktop modal wrapper (ClubPolicyEditorModal)
 *
 * Sections:
 * A. Policy Information (Category dropdown, Title, Short Summary, Version Label, Effective Date picker)
 * B. Policy Content (Write | Preview tabs, 5-action formatting toolbar, Markdown area & live Preview)
 * C. Where This Policy Applies (single multi-select dropdown for all 6 activities + compact chips)
 * D. Policy Visibility & Acceptance (three clean toggle rows with subtle dividers)
 * E. Revision Information (Revision Notes / Change Summary)
 */

import React, { useMemo, useState } from 'react';
import {
  Platform,
  StyleSheet,
  Switch,
  TextInput,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import {
  AlertCircle,
  Bold,
  Calendar,
  Check,
  ChevronDown,
  Edit3,
  Eye,
  Italic,
  Link2,
  List,
  Tag,
  X,
} from 'lucide-react-native';

import { AppText } from '@/components/AppText';
import { DateCalendar } from '@/components/DateCalendar';
import { Input } from '@/components/Input';
import { LegalMarkdownBody } from '@/components/legal/LegalMarkdownBody';
import { ModalSheet } from '@/components/ModalSheet';
import {
  CLUB_POLICY_ACTIVITY_OPTIONS,
  CLUB_POLICY_CATEGORY_OPTIONS,
} from '@/services/api/clubPolicies';
import { Colors, Radius } from '@/theme';
import {
  formatPolicyFieldDate,
  getActivityDisplayLabel,
  type ClubPolicyFormValues,
} from './policyHelpers';

export interface ClubPolicyFormProps {
  form: ClubPolicyFormValues;
  isEditing: boolean;
  activeTab: 'write' | 'preview';
  errorText: string | null;
  disabled?: boolean;
  onChangeTab: (tab: 'write' | 'preview') => void;
  onChangeForm: React.Dispatch<React.SetStateAction<ClubPolicyFormValues>>;
  onInputFocus?: () => void;
}

export function ClubPolicyForm({
  form,
  isEditing,
  activeTab,
  errorText,
  disabled = false,
  onChangeTab,
  onChangeForm,
  onInputFocus,
}: ClubPolicyFormProps) {
  const { width: windowWidth } = useWindowDimensions();
  const stackDateVersionRow = windowWidth < 350;
  const isNarrowPhone = windowWidth < 360;

  const [categoryModalVisible, setCategoryModalVisible] = useState(false);
  const [dateModalVisible, setDateModalVisible] = useState(false);
  const [activitiesModalVisible, setActivitiesModalVisible] = useState(false);
  const [draftActivities, setDraftActivities] = useState<string[]>(
    form.applicable_activities
  );

  const selectedCategoryLabel = useMemo(() => {
    return (
      CLUB_POLICY_CATEGORY_OPTIONS.find((opt) => opt.key === form.category)?.label ||
      'Select category'
    );
  }, [form.category]);

  const activityItems = useMemo(
    () =>
      CLUB_POLICY_ACTIVITY_OPTIONS.map((opt) => ({
        key: opt.key,
        label: getActivityDisplayLabel(opt.key),
      })),
    []
  );

  const handleSelectCategory = (key: string) => {
    const preset = CLUB_POLICY_CATEGORY_OPTIONS.find((c) => c.key === key);
    onChangeForm((prev) => ({
      ...prev,
      category: key,
      title:
        !isEditing && !prev.title.trim() && preset && key !== 'custom'
          ? preset.label
          : prev.title,
      applicable_activities:
        !isEditing && preset ? [...preset.defaultActivities] : prev.applicable_activities,
    }));
    setCategoryModalVisible(false);
  };

  const openActivitiesSheet = () => {
    if (disabled) return;
    setDraftActivities([...form.applicable_activities]);
    setActivitiesModalVisible(true);
  };

  const toggleDraftActivity = (activityKey: string) => {
    setDraftActivities((prev) =>
      prev.includes(activityKey)
        ? prev.filter((k) => k !== activityKey)
        : [...prev, activityKey]
    );
  };

  const handleApplyActivities = () => {
    onChangeForm((prev) => ({
      ...prev,
      applicable_activities: [...draftActivities],
    }));
    setActivitiesModalVisible(false);
  };

  const removeSelectedActivity = (activityKey: string) => {
    if (disabled) return;
    onChangeForm((prev) => ({
      ...prev,
      applicable_activities: prev.applicable_activities.filter((k) => k !== activityKey),
    }));
  };

  const appendMarkdownSnippet = (snippet: string) => {
    onChangeForm((prev) => ({
      ...prev,
      content: prev.content
        ? `${prev.content.replace(/\s+$/, '')}\n${snippet}`
        : snippet,
    }));
  };

  const formattedEffectiveDate = formatPolicyFieldDate(form.effective_date);

  const activitiesTriggerText = useMemo(() => {
    if (form.applicable_activities.length === 0) {
      return 'Select applicable activities';
    }
    if (form.applicable_activities.length === 1) {
      return getActivityDisplayLabel(form.applicable_activities[0]);
    }
    return `${form.applicable_activities.length} activities selected`;
  }, [form.applicable_activities]);

  return (
    <View style={styles.formRoot}>
      {errorText ? (
        <View style={styles.errorBanner} accessibilityRole="alert">
          <AlertCircle size={16} color={Colors.status.error} strokeWidth={2} />
          <AppText style={styles.errorText}>{errorText}</AppText>
        </View>
      ) : null}

      {/* SECTION A: POLICY INFORMATION */}
      <View style={[styles.sectionCard, isNarrowPhone && styles.sectionCardNarrow]}>
        <AppText style={styles.sectionTitle}>Policy Information</AppText>

        <View style={styles.fieldsStack}>
          {/* 1. Category * */}
          <View style={styles.fieldGroup}>
            <AppText style={styles.fieldLabel}>Category *</AppText>
            <TouchableOpacity
              style={[styles.selectButton, disabled && styles.controlDisabled]}
              onPress={() => !disabled && setCategoryModalVisible(true)}
              activeOpacity={0.78}
              disabled={disabled}
              accessibilityRole="button"
              accessibilityLabel={`Category: ${selectedCategoryLabel}`}
            >
              <View style={styles.selectButtonLeft}>
                <Tag size={17} color="#176B57" strokeWidth={1.85} />
                <AppText style={styles.selectButtonText} numberOfLines={1}>
                  {selectedCategoryLabel}
                </AppText>
              </View>
              <ChevronDown size={17} color="#0F2E28" strokeWidth={1.9} />
            </TouchableOpacity>
          </View>

          {form.category === 'custom' ? (
            <Input
              label="Custom Category Name *"
              labelStyle={styles.fieldLabel}
              value={form.custom_category_name}
              onChangeText={(t) =>
                onChangeForm((p) => ({ ...p, custom_category_name: t }))
              }
              placeholder="e.g., Guest & Visitor Policy"
              placeholderTextColor="#8A9991"
              editable={!disabled}
              autoCapitalize="words"
              style={styles.textInputClean}
            />
          ) : null}

          {/* 2. Policy Title * */}
          <Input
            label="Policy Title *"
            labelStyle={styles.fieldLabel}
            value={form.title}
            onChangeText={(t) => onChangeForm((p) => ({ ...p, title: t }))}
            placeholder="e.g., 24-Hour Cancellation Policy"
            placeholderTextColor="#8A9991"
            editable={!disabled}
            autoCapitalize="sentences"
            style={styles.textInputClean}
          />

          {/* 3. Short Summary (Optional) */}
          <Input
            label="Short Summary (Optional)"
            labelStyle={styles.fieldLabel}
            value={form.short_description}
            onChangeText={(t) => onChangeForm((p) => ({ ...p, short_description: t }))}
            placeholder="Brief one-line overview"
            placeholderTextColor="#8A9991"
            editable={!disabled}
            autoCapitalize="sentences"
            style={styles.textInputClean}
          />

          {/* 4. Version Label + 5. Effective Date */}
          <View
            style={[styles.rowFields, stackDateVersionRow && styles.rowFieldsStacked]}
          >
            <View
              style={
                stackDateVersionRow ? styles.fullWidthField : { flex: 1, minWidth: 0 }
              }
            >
              <Input
                label="Version Label"
                labelStyle={styles.fieldLabel}
                value={form.version_label}
                onChangeText={(t) => onChangeForm((p) => ({ ...p, version_label: t }))}
                placeholder="1.0"
                placeholderTextColor="#8A9991"
                editable={!disabled}
                style={styles.textInputClean}
              />
            </View>

            <View
              style={
                stackDateVersionRow ? styles.fullWidthField : { flex: 1.25, minWidth: 0 }
              }
            >
              <View style={styles.fieldGroup}>
                <AppText style={styles.fieldLabel}>Effective Date</AppText>
                <TouchableOpacity
                  style={[styles.dateButton, disabled && styles.controlDisabled]}
                  onPress={() => !disabled && setDateModalVisible(true)}
                  activeOpacity={0.78}
                  disabled={disabled}
                  accessibilityRole="button"
                  accessibilityLabel={`Effective Date: ${formattedEffectiveDate || 'Select date'}`}
                >
                  <Calendar size={17} color="#176B57" strokeWidth={1.85} />
                  <AppText
                    style={[
                      styles.dateButtonText,
                      !formattedEffectiveDate && styles.placeholderText,
                    ]}
                    numberOfLines={1}
                  >
                    {formattedEffectiveDate || 'Select date'}
                  </AppText>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </View>
      </View>

      {/* SECTION B: POLICY CONTENT */}
      <View style={[styles.sectionCard, isNarrowPhone && styles.sectionCardNarrow]}>
        <AppText style={styles.sectionTitle}>Policy Content *</AppText>

        {/* Write / Preview Compact Tabs */}
        <View style={styles.tabsRow}>
          <TouchableOpacity
            style={[styles.modeTab, activeTab === 'write' && styles.modeTabActive]}
            onPress={() => onChangeTab('write')}
            activeOpacity={0.8}
            accessibilityRole="tab"
            accessibilityState={{ selected: activeTab === 'write' }}
          >
            <Edit3
              size={14}
              color={activeTab === 'write' ? '#176B57' : '#475569'}
              strokeWidth={1.9}
            />
            <AppText
              style={[
                styles.modeTabText,
                activeTab === 'write' && styles.modeTabTextActive,
              ]}
            >
              Write
            </AppText>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.modeTab, activeTab === 'preview' && styles.modeTabActive]}
            onPress={() => onChangeTab('preview')}
            activeOpacity={0.8}
            accessibilityRole="tab"
            accessibilityState={{ selected: activeTab === 'preview' }}
          >
            <Eye
              size={14}
              color={activeTab === 'preview' ? '#176B57' : '#475569'}
              strokeWidth={1.9}
            />
            <AppText
              style={[
                styles.modeTabText,
                activeTab === 'preview' && styles.modeTabTextActive,
              ]}
            >
              Preview
            </AppText>
          </TouchableOpacity>
        </View>

        {activeTab === 'write' ? (
          <View style={styles.editorSurface}>
            <View style={styles.formatToolbar}>
              <TouchableOpacity
                style={styles.toolIconBtn}
                onPress={() => appendMarkdownSnippet('## Section Title')}
                disabled={disabled}
                accessibilityRole="button"
                accessibilityLabel="Insert heading"
              >
                <AppText style={styles.toolH2Text}>H2</AppText>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.toolIconBtn}
                onPress={() => appendMarkdownSnippet('- Bullet item')}
                disabled={disabled}
                accessibilityRole="button"
                accessibilityLabel="Insert bullet list item"
              >
                <List size={17} color="#0F2E28" strokeWidth={1.9} />
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.toolIconBtn}
                onPress={() => appendMarkdownSnippet('**Bold text**')}
                disabled={disabled}
                accessibilityRole="button"
                accessibilityLabel="Insert bold emphasis"
              >
                <Bold size={16} color="#0F2E28" strokeWidth={2.1} />
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.toolIconBtn}
                onPress={() => appendMarkdownSnippet('*Italic text*')}
                disabled={disabled}
                accessibilityRole="button"
                accessibilityLabel="Insert italic emphasis"
              >
                <Italic size={16} color="#0F2E28" strokeWidth={1.9} />
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.toolIconBtn}
                onPress={() => appendMarkdownSnippet('[Link text](https://example.com)')}
                disabled={disabled}
                accessibilityRole="button"
                accessibilityLabel="Insert Markdown link"
              >
                <Link2 size={17} color="#0F2E28" strokeWidth={1.9} />
              </TouchableOpacity>
            </View>

            <TextInput
              style={styles.markdownTextArea}
              value={form.content}
              onChangeText={(t) => onChangeForm((p) => ({ ...p, content: t }))}
              multiline
              textAlignVertical="top"
              editable={!disabled}
              placeholder="Write your policy content here..."
              placeholderTextColor="#8A9991"
              onFocus={onInputFocus}
            />
          </View>
        ) : (
          <View style={styles.previewSurface}>
            {form.content.trim() ? (
              <LegalMarkdownBody content={form.content} />
            ) : (
              <AppText style={styles.previewEmpty}>
                Enter content in Write mode to preview the formatted policy document.
              </AppText>
            )}
          </View>
        )}
      </View>

      {/* SECTION C: WHERE THIS POLICY APPLIES (SINGLE MULTI-SELECT DROPDOWN) */}
      <View style={[styles.sectionCard, isNarrowPhone && styles.sectionCardNarrow]}>
        <AppText style={styles.sectionTitle}>Where This Policy Applies</AppText>

        <TouchableOpacity
          style={[styles.selectButton, disabled && styles.controlDisabled]}
          onPress={openActivitiesSheet}
          activeOpacity={0.78}
          disabled={disabled}
          accessibilityRole="button"
          accessibilityLabel="Select applicable activities"
        >
          <AppText
            style={[
              styles.selectButtonText,
              form.applicable_activities.length === 0 && styles.placeholderText,
            ]}
            numberOfLines={1}
          >
            {activitiesTriggerText}
          </AppText>
          <ChevronDown size={17} color="#0F2E28" strokeWidth={1.9} />
        </TouchableOpacity>

        {form.applicable_activities.length > 0 ? (
          <View style={styles.selectedChipsWrap}>
            {form.applicable_activities.map((key) => (
              <TouchableOpacity
                key={key}
                style={styles.selectedChip}
                onPress={() => removeSelectedActivity(key)}
                disabled={disabled}
                activeOpacity={0.75}
                accessibilityRole="button"
                accessibilityLabel={`Remove ${getActivityDisplayLabel(key)}`}
              >
                <AppText style={styles.selectedChipText}>
                  {getActivityDisplayLabel(key)}
                </AppText>
                <X size={13} color="#176B57" strokeWidth={2.2} />
              </TouchableOpacity>
            ))}
          </View>
        ) : null}
      </View>

      {/* SECTION D: POLICY VISIBILITY & ACCEPTANCE */}
      <View style={[styles.sectionCard, isNarrowPhone && styles.sectionCardNarrow]}>
        <AppText style={styles.sectionTitle}>Policy Visibility & Acceptance</AppText>

        <View style={styles.togglesList}>
          <View style={styles.toggleRow}>
            <View style={styles.toggleTextCol}>
              <AppText style={styles.toggleTitle}>Show on Club Profile</AppText>
              <AppText style={styles.toggleDesc}>
                Display this policy in the Club Policies section when players view your club.
              </AppText>
            </View>
            <Switch
              value={form.show_on_club_profile}
              disabled={disabled}
              onValueChange={(v) =>
                onChangeForm((p) => ({ ...p, show_on_club_profile: v }))
              }
              trackColor={{ false: '#CBD5E1', true: Colors.brand.primary }}
              thumbColor="#FFFFFF"
              accessibilityLabel="Show on Club Profile"
            />
          </View>

          <View style={styles.toggleDivider} />

          <View style={styles.toggleRow}>
            <View style={styles.toggleTextCol}>
              <AppText style={styles.toggleTitle}>Mandatory Player Acceptance</AppText>
              <AppText style={styles.toggleDesc}>
                Players must accept this policy before completing applicable actions.
              </AppText>
            </View>
            <Switch
              value={form.is_mandatory}
              disabled={disabled}
              onValueChange={(v) => onChangeForm((p) => ({ ...p, is_mandatory: v }))}
              trackColor={{ false: '#CBD5E1', true: Colors.brand.primary }}
              thumbColor="#FFFFFF"
              accessibilityLabel="Mandatory Player Acceptance"
            />
          </View>

          <View style={styles.toggleDivider} />

          <View style={styles.toggleRow}>
            <View style={styles.toggleTextCol}>
              <AppText style={styles.toggleTitle}>
                Require Renewed Acceptance on Update
              </AppText>
              <AppText style={styles.toggleDesc}>
                Players who accepted an older version must re-accept the updated version.
              </AppText>
            </View>
            <Switch
              value={form.requires_renewed_acceptance}
              disabled={disabled}
              onValueChange={(v) =>
                onChangeForm((p) => ({ ...p, requires_renewed_acceptance: v }))
              }
              trackColor={{ false: '#CBD5E1', true: Colors.brand.primary }}
              thumbColor="#FFFFFF"
              accessibilityLabel="Require Renewed Acceptance on Update"
            />
          </View>
        </View>
      </View>

      {/* SECTION E: REVISION INFORMATION */}
      <View style={[styles.sectionCard, isNarrowPhone && styles.sectionCardNarrow]}>
        <AppText style={styles.sectionTitle}>Revision Information</AppText>

        <Input
          label="Revision Notes / Change Summary"
          labelStyle={styles.fieldLabel}
          value={form.change_summary}
          onChangeText={(t) => onChangeForm((p) => ({ ...p, change_summary: t }))}
          placeholder="Initial policy version"
          placeholderTextColor="#8A9991"
          editable={!disabled}
          autoCapitalize="sentences"
          onFocus={onInputFocus}
          style={styles.textInputClean}
        />
      </View>

      {/* CATEGORY MODAL SHEET */}
      <ModalSheet
        visible={categoryModalVisible}
        onClose={() => setCategoryModalVisible(false)}
        title="Category"
      >
        <View style={styles.sheetList}>
          {CLUB_POLICY_CATEGORY_OPTIONS.map((opt) => {
            const isSelected = form.category === opt.key;
            return (
              <TouchableOpacity
                key={opt.key}
                style={[styles.sheetOptionRow, isSelected && styles.sheetOptionRowActive]}
                onPress={() => handleSelectCategory(opt.key)}
                activeOpacity={0.78}
                accessibilityRole="button"
                accessibilityState={{ selected: isSelected }}
              >
                <AppText
                  style={[
                    styles.sheetOptionText,
                    isSelected && styles.sheetOptionTextActive,
                  ]}
                >
                  {opt.label}
                </AppText>
                {isSelected ? (
                  <Check size={17} color={Colors.brand.primary} strokeWidth={2.3} />
                ) : null}
              </TouchableOpacity>
            );
          })}
        </View>
      </ModalSheet>

      {/* EFFECTIVE DATE CALENDAR MODAL SHEET */}
      <ModalSheet
        visible={dateModalVisible}
        onClose={() => setDateModalVisible(false)}
        title="Effective Date"
        actions={[
          ...(form.effective_date
            ? [
                {
                  label: 'Clear',
                  variant: 'secondary' as const,
                  onPress: () => {
                    onChangeForm((p) => ({ ...p, effective_date: '' }));
                    setDateModalVisible(false);
                  },
                },
              ]
            : []),
          {
            label: 'Close',
            variant: 'primary' as const,
            onPress: () => setDateModalVisible(false),
          },
        ]}
      >
        <View style={styles.calendarCenterWrap}>
          <DateCalendar
            selectedDate={form.effective_date}
            onSelectDate={(dateStr) => {
              onChangeForm((p) => ({ ...p, effective_date: dateStr }));
              setDateModalVisible(false);
            }}
          />
        </View>
      </ModalSheet>

      {/* WHERE THIS POLICY APPLIES MULTI-SELECT MODAL SHEET */}
      <ModalSheet
        visible={activitiesModalVisible}
        onClose={() => setActivitiesModalVisible(false)}
        title="Where This Policy Applies"
        actions={[
          {
            label: 'Cancel',
            variant: 'secondary',
            onPress: () => setActivitiesModalVisible(false),
          },
          {
            label: 'Apply',
            variant: 'primary',
            onPress: handleApplyActivities,
          },
        ]}
      >
        <View style={styles.sheetList}>
          {activityItems.map((act) => {
            const isSelected = draftActivities.includes(act.key);
            return (
              <TouchableOpacity
                key={act.key}
                style={[styles.sheetOptionRow, isSelected && styles.sheetOptionRowActive]}
                onPress={() => toggleDraftActivity(act.key)}
                activeOpacity={0.78}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: isSelected }}
              >
                <View style={styles.activityCheckLeft}>
                  <View
                    style={[
                      styles.checkboxSquare,
                      isSelected && styles.checkboxSquareSelected,
                    ]}
                  >
                    {isSelected ? (
                      <Check size={13} color="#FFFFFF" strokeWidth={2.6} />
                    ) : null}
                  </View>
                  <AppText
                    style={[
                      styles.sheetOptionText,
                      isSelected && styles.sheetOptionTextActive,
                    ]}
                  >
                    {act.label}
                  </AppText>
                </View>
              </TouchableOpacity>
            );
          })}
        </View>
      </ModalSheet>
    </View>
  );
}

const styles = StyleSheet.create({
  formRoot: {
    gap: 16,
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: Colors.status.errorBg,
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: Radius.lg,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  errorText: {
    flex: 1,
    fontSize: 13.5,
    fontWeight: '500',
    color: Colors.status.error,
    lineHeight: 19,
  },
  sectionCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 18,
    gap: 14,
  },
  sectionCardNarrow: {
    padding: 14,
    borderRadius: 16,
    gap: 12,
  },
  sectionTitle: {
    fontSize: 17.5,
    fontWeight: '600',
    color: '#0F2E28',
    letterSpacing: -0.2,
  },
  fieldsStack: {
    gap: 14,
  },
  fieldGroup: {
    gap: 6,
  },
  fieldLabel: {
    fontSize: 14.5,
    fontWeight: '500',
    color: '#0F2E28',
  },
  textInputClean: {
    borderColor: '#E2E8F0',
    borderRadius: 12,
    fontSize: 15,
    fontWeight: '400',
    color: '#0F2E28',
    minWidth: 0,
  },
  selectButton: {
    minHeight: 48,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  selectButtonLeft: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  selectButtonText: {
    flex: 1,
    fontSize: 15,
    fontWeight: '400',
    color: '#0F2E28',
  },
  placeholderText: {
    color: '#8A9991',
  },
  controlDisabled: {
    opacity: 0.6,
  },
  rowFields: {
    flexDirection: 'row',
    gap: 12,
  },
  rowFieldsStacked: {
    flexDirection: 'column',
  },
  fullWidthField: {
    width: '100%',
  },
  dateButton: {
    height: 48,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
  },
  dateButtonText: {
    flex: 1,
    fontSize: 15,
    fontWeight: '400',
    color: '#0F2E28',
  },
  tabsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  modeTab: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 36,
    paddingHorizontal: 14,
    borderRadius: 10,
    backgroundColor: '#F3F7F5',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  modeTabActive: {
    backgroundColor: '#E5F4EC',
    borderColor: '#C3E7D2',
  },
  modeTabText: {
    fontSize: 14,
    fontWeight: '500',
    color: '#334155',
  },
  modeTabTextActive: {
    fontWeight: '600',
    color: '#176B57',
  },
  editorSurface: {
    borderWidth: 1,
    borderColor: '#DCE8E2',
    borderRadius: 14,
    overflow: 'hidden',
    backgroundColor: '#FFFFFF',
  },
  formatToolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAF9',
    borderBottomWidth: 1,
    borderBottomColor: '#E5EFEA',
    height: 44,
    paddingHorizontal: 8,
    gap: 6,
  },
  toolIconBtn: {
    width: 38,
    height: 36,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toolH2Text: {
    fontSize: 14,
    fontWeight: '600',
    color: '#0F2E28',
  },
  markdownTextArea: {
    minHeight: 175,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
    lineHeight: 22,
    fontWeight: '400',
    color: '#0F2E28',
    ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as any) : {}),
  },
  previewSurface: {
    minHeight: 175,
    borderWidth: 1,
    borderColor: '#DCE8E2',
    borderRadius: 14,
    backgroundColor: '#FCFDFC',
    padding: 14,
  },
  previewEmpty: {
    fontSize: 14,
    color: '#8A9991',
  },
  selectedChipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  selectedChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#E5F4EC',
    borderWidth: 1,
    borderColor: '#C3E7D2',
    borderRadius: Radius.full,
    paddingHorizontal: 11,
    paddingVertical: 6,
  },
  selectedChipText: {
    fontSize: 13,
    fontWeight: '500',
    color: '#176B57',
  },
  togglesList: {
    gap: 0,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 14,
    paddingVertical: 11,
  },
  toggleTextCol: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  toggleTitle: {
    fontSize: 14.5,
    fontWeight: '500',
    color: '#0F2E28',
  },
  toggleDesc: {
    fontSize: 13,
    fontWeight: '400',
    color: '#64748B',
    lineHeight: 18.5,
  },
  toggleDivider: {
    height: 1,
    backgroundColor: '#EEF3F0',
  },
  sheetList: {
    gap: 8,
  },
  sheetOptionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 13,
    borderRadius: 12,
    backgroundColor: '#F8FAF9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  sheetOptionRowActive: {
    backgroundColor: '#E9F6EE',
    borderColor: '#C3E7D2',
  },
  sheetOptionText: {
    flex: 1,
    fontSize: 14.5,
    fontWeight: '400',
    color: '#0F2E28',
  },
  sheetOptionTextActive: {
    fontWeight: '500',
    color: '#176B57',
  },
  activityCheckLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  checkboxSquare: {
    width: 20,
    height: 20,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxSquareSelected: {
    backgroundColor: '#176B57',
    borderColor: '#176B57',
  },
  calendarCenterWrap: {
    alignItems: 'center',
    justifyContent: 'center',
  },
});
