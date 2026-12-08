/**
 * ClubPolicyForm — Structured 5-section Club Policy authoring form shared by:
 * - Mobile dedicated full-screen page (/club-portal/club-policy-editor)
 * - Desktop modal wrapper (ClubPolicyEditorModal)
 *
 * Sections:
 * A. Policy Information (searchable Category dropdown, Title, Summary, Version, Effective Date)
 * B. Policy Content (Write | Preview tabs, compact formatting bar, Markdown area & live LegalMarkdownBody preview)
 * C. Where This Policy Applies (clean activity selector grid preserving all existing keys)
 * D. Policy Visibility & Acceptance (compact toggle rows with clear descriptions)
 * E. Revision Information (Revision Notes / Change Summary)
 */

import React, { useMemo } from 'react';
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
  Check,
  Edit3,
  Eye,
  Heading2,
  List,
  Tag,
} from 'lucide-react-native';

import { AppText } from '@/components/AppText';
import { Input } from '@/components/Input';
import { LegalMarkdownBody } from '@/components/legal/LegalMarkdownBody';
import { SelectPickerInput, SelectPickerOption } from '@/components/SelectPickerInput';
import {
  CLUB_POLICY_ACTIVITY_OPTIONS,
  CLUB_POLICY_CATEGORY_OPTIONS,
} from '@/services/api/clubPolicies';
import { Colors, Radius } from '@/theme';
import type { ClubPolicyFormValues } from './policyHelpers';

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
  const stackRowFields = windowWidth < 380;
  const singleColActivities = windowWidth < 360;
  const isUltraNarrow = windowWidth < 360;

  const categoryOptions = useMemo<SelectPickerOption[]>(
    () =>
      CLUB_POLICY_CATEGORY_OPTIONS.map((opt) => ({
        value: opt.key,
        label: opt.label,
        subtitle:
          opt.key === 'custom'
            ? 'Define a custom category label for this policy'
            : `Default scope: ${opt.defaultActivities
                .map(
                  (a) =>
                    CLUB_POLICY_ACTIVITY_OPTIONS.find((item) => item.key === a)?.shortLabel || a
                )
                .join(', ')}`,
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
  };

  const toggleActivity = (activityKey: string) => {
    onChangeForm((prev) => {
      const exists = prev.applicable_activities.includes(activityKey);
      const next = exists
        ? prev.applicable_activities.filter((a) => a !== activityKey)
        : [...prev.applicable_activities, activityKey];
      return { ...prev, applicable_activities: next };
    });
  };

  const appendMarkdownSnippet = (snippet: string) => {
    onChangeForm((prev) => ({
      ...prev,
      content: prev.content
        ? `${prev.content.replace(/\s+$/, '')}\n${snippet}`
        : snippet,
    }));
  };

  return (
    <View style={styles.formRoot}>
      {errorText ? (
        <View style={styles.errorBanner} accessibilityRole="alert">
          <AlertCircle size={16} color={Colors.status.error} strokeWidth={2} />
          <AppText style={styles.errorText}>{errorText}</AppText>
        </View>
      ) : null}

      {/* SECTION A: POLICY INFORMATION */}
      <View style={styles.sectionCard}>
        <View style={styles.sectionHeader}>
          <AppText style={styles.sectionTitle}>Policy Information</AppText>
          <AppText style={styles.sectionRequiredLegend}>* Required</AppText>
        </View>

        <View style={styles.fieldsStack}>
          <SelectPickerInput
            label="Category"
            required
            value={form.category}
            options={categoryOptions}
            onChange={handleSelectCategory}
            modalTitle="Select Policy Category"
            leadingIcon={<Tag size={16} color={Colors.brand.primary} strokeWidth={2} />}
            compact
            disabled={disabled}
          />

          {form.category === 'custom' ? (
            <Input
              label="Custom Category Name *"
              value={form.custom_category_name}
              onChangeText={(t) =>
                onChangeForm((p) => ({ ...p, custom_category_name: t }))
              }
              placeholder="e.g., Guest & Visitor Policy"
              editable={!disabled}
              autoCapitalize="words"
            />
          ) : null}

          <Input
            label="Policy Title *"
            value={form.title}
            onChangeText={(t) => onChangeForm((p) => ({ ...p, title: t }))}
            placeholder="e.g., 24-Hour Cancellation Policy"
            editable={!disabled}
            autoCapitalize="sentences"
            style={styles.textInputClean}
          />

          <Input
            label="Short Summary (Optional)"
            value={form.short_description}
            onChangeText={(t) => onChangeForm((p) => ({ ...p, short_description: t }))}
            placeholder="Brief one-line overview"
            editable={!disabled}
            autoCapitalize="sentences"
            style={styles.textInputClean}
          />

          <View style={[styles.rowFields, stackRowFields && styles.rowFieldsStacked]}>
            <View style={stackRowFields ? styles.fullWidthField : { flex: 1, minWidth: 0 }}>
              <Input
                label="Version Label"
                value={form.version_label}
                onChangeText={(t) => onChangeForm((p) => ({ ...p, version_label: t }))}
                placeholder="1.0"
                editable={!disabled}
                style={styles.textInputClean}
              />
            </View>
            <View style={stackRowFields ? styles.fullWidthField : { flex: 1.35, minWidth: 0 }}>
              <Input
                label="Effective Date"
                value={form.effective_date}
                onChangeText={(t) => onChangeForm((p) => ({ ...p, effective_date: t }))}
                placeholder="YYYY-MM-DD"
                maxLength={10}
                editable={!disabled}
                style={styles.textInputClean}
              />
            </View>
          </View>
        </View>
      </View>

      {/* SECTION B: POLICY CONTENT */}
      <View style={styles.sectionCard}>
        <View style={styles.contentHeaderRow}>
          <View style={styles.contentHeaderLeft}>
            <AppText style={styles.sectionTitle}>Policy Content *</AppText>
            <AppText style={styles.sectionSubtleNote}>
              Supports Markdown headings, bullet lists, and bold emphasis
            </AppText>
          </View>

          <View style={styles.tabTrack}>
            <TouchableOpacity
              style={[styles.tabPill, activeTab === 'write' && styles.tabPillActive]}
              onPress={() => onChangeTab('write')}
              activeOpacity={0.8}
              accessibilityRole="tab"
              accessibilityState={{ selected: activeTab === 'write' }}
            >
              <Edit3
                size={13}
                color={activeTab === 'write' ? '#FFFFFF' : Colors.text.secondary}
                strokeWidth={2}
              />
              <AppText
                style={[
                  styles.tabPillText,
                  activeTab === 'write' && styles.tabPillTextActive,
                ]}
              >
                Write
              </AppText>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.tabPill, activeTab === 'preview' && styles.tabPillActive]}
              onPress={() => onChangeTab('preview')}
              activeOpacity={0.8}
              accessibilityRole="tab"
              accessibilityState={{ selected: activeTab === 'preview' }}
            >
              <Eye
                size={13}
                color={activeTab === 'preview' ? '#FFFFFF' : Colors.text.secondary}
                strokeWidth={2}
              />
              <AppText
                style={[
                  styles.tabPillText,
                  activeTab === 'preview' && styles.tabPillTextActive,
                ]}
              >
                Preview
              </AppText>
            </TouchableOpacity>
          </View>
        </View>

        {activeTab === 'write' ? (
          <View style={styles.editorSurface}>
            <View style={styles.formatToolbar}>
              <TouchableOpacity
                style={[styles.toolBtn, isUltraNarrow && styles.toolBtnCompact]}
                onPress={() => appendMarkdownSnippet('## Section Title')}
                disabled={disabled}
                accessibilityRole="button"
                accessibilityLabel="Insert heading"
              >
                <Heading2 size={14} color={Colors.text.primary} strokeWidth={2} />
                <AppText style={styles.toolBtnText}>Heading</AppText>
              </TouchableOpacity>
              <View style={styles.toolDivider} />
              <TouchableOpacity
                style={[styles.toolBtn, isUltraNarrow && styles.toolBtnCompact]}
                onPress={() => appendMarkdownSnippet('- Bullet item')}
                disabled={disabled}
                accessibilityRole="button"
                accessibilityLabel="Insert bullet item"
              >
                <List size={14} color={Colors.text.primary} strokeWidth={2} />
                <AppText style={styles.toolBtnText}>Bullet</AppText>
              </TouchableOpacity>
              <View style={styles.toolDivider} />
              <TouchableOpacity
                style={[styles.toolBtn, isUltraNarrow && styles.toolBtnCompact]}
                onPress={() => appendMarkdownSnippet('**Important requirement**')}
                disabled={disabled}
                accessibilityRole="button"
                accessibilityLabel="Insert bold emphasis"
              >
                <Bold size={13} color={Colors.text.primary} strokeWidth={2.2} />
                <AppText style={styles.toolBtnText}>Bold</AppText>
              </TouchableOpacity>
            </View>

            <TextInput
              style={styles.markdownTextArea}
              value={form.content}
              onChangeText={(t) => onChangeForm((p) => ({ ...p, content: t }))}
              multiline
              textAlignVertical="top"
              editable={!disabled}
              placeholder="Write policy rules using headings (##), bullets (-), and bold (**text**)..."
              placeholderTextColor="#94A3B8"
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

      {/* SECTION C: WHERE THIS POLICY APPLIES */}
      <View style={styles.sectionCard}>
        <View style={styles.sectionTitleBlock}>
          <AppText style={styles.sectionTitle}>Where This Policy Applies</AppText>
          <AppText style={styles.sectionSubtleNote}>
            Selected activities determine where the policy is displayed or required during player flows.
          </AppText>
        </View>

        <View
          style={[
            styles.activityGrid,
            singleColActivities && styles.activityGridSingleCol,
          ]}
        >
          {CLUB_POLICY_ACTIVITY_OPTIONS.map((act) => {
            const selected = form.applicable_activities.includes(act.key);
            return (
              <TouchableOpacity
                key={act.key}
                style={[
                  styles.activityTile,
                  singleColActivities ? styles.activityTileFull : styles.activityTileHalf,
                  selected && styles.activityTileSelected,
                ]}
                onPress={() => toggleActivity(act.key)}
                disabled={disabled}
                activeOpacity={0.78}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: selected }}
              >
                <View
                  style={[
                    styles.checkBox,
                    selected && styles.checkBoxSelected,
                  ]}
                >
                  {selected ? <Check size={12} color="#FFFFFF" strokeWidth={2.8} /> : null}
                </View>
                <AppText
                  style={[
                    styles.activityLabel,
                    selected && styles.activityLabelSelected,
                  ]}
                >
                  {act.label}
                </AppText>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>

      {/* SECTION D: POLICY VISIBILITY & ACCEPTANCE */}
      <View style={styles.sectionCard}>
        <View style={styles.sectionTitleBlock}>
          <AppText style={styles.sectionTitle}>Policy Visibility & Acceptance</AppText>
          <AppText style={styles.sectionSubtleNote}>
            Configure player visibility and acceptance enforcement behavior.
          </AppText>
        </View>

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
                {form.is_mandatory
                  ? 'Players must check and accept before completing applicable actions.'
                  : 'Informational only — shown without blocking player confirmation.'}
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

          {form.is_mandatory ? (
            <>
              <View style={styles.toggleDivider} />
              <View style={styles.toggleRow}>
                <View style={styles.toggleTextCol}>
                  <AppText style={styles.toggleTitle}>
                    Require Renewed Acceptance on Update
                  </AppText>
                  <AppText style={styles.toggleDesc}>
                    {form.requires_renewed_acceptance
                      ? 'Players who accepted an older version must re-accept this updated version.'
                      : 'Existing acceptances remain valid without re-prompting returning players.'}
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
            </>
          ) : null}
        </View>
      </View>

      {/* SECTION E: REVISION INFORMATION */}
      <View style={styles.sectionCard}>
        <View style={styles.sectionTitleBlock}>
          <AppText style={styles.sectionTitle}>Revision Information</AppText>
          <AppText style={styles.sectionSubtleNote}>
            Describe what changed in this policy version for version history tracking.
          </AppText>
        </View>

        <Input
          label="Revision Notes / Change Summary"
          value={form.change_summary}
          onChangeText={(t) => onChangeForm((p) => ({ ...p, change_summary: t }))}
          placeholder="e.g., Clarified 24-hour notice window and credit refunds"
          editable={!disabled}
          autoCapitalize="sentences"
          onFocus={onInputFocus}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  formRoot: {
    gap: 14,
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
    fontSize: 13,
    fontWeight: '500',
    color: Colors.status.error,
    lineHeight: 18,
  },
  sectionCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 16,
    gap: 14,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  sectionTitleBlock: {
    gap: 3,
  },
  sectionTitle: {
    fontSize: 15.5,
    fontWeight: '700',
    color: '#0F2E28',
    letterSpacing: -0.2,
  },
  sectionRequiredLegend: {
    fontSize: 11.5,
    fontWeight: '500',
    color: Colors.text.tertiary,
  },
  sectionSubtleNote: {
    fontSize: 12.5,
    fontWeight: '400',
    color: '#64748B',
    lineHeight: 18,
  },
  fieldsStack: {
    gap: 14,
  },
  textInputClean: {
    borderColor: '#DCE8E2',
    borderRadius: 12,
    minWidth: 0,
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
  contentHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 10,
  },
  contentHeaderLeft: {
    flex: 1,
    minWidth: 170,
    gap: 2,
  },
  tabTrack: {
    flexDirection: 'row',
    backgroundColor: '#EAF2ED',
    borderRadius: 10,
    padding: 3,
    gap: 3,
    flexShrink: 0,
  },
  tabPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    height: 32,
    borderRadius: 7.5,
  },
  tabPillActive: {
    backgroundColor: '#176B57',
  },
  tabPillText: {
    fontSize: 12.5,
    fontWeight: '500',
    color: '#475569',
  },
  tabPillTextActive: {
    color: '#FFFFFF',
    fontWeight: '600',
  },
  editorSurface: {
    borderWidth: 1,
    borderColor: '#DCE8E2',
    borderRadius: 12,
    overflow: 'hidden',
    backgroundColor: '#FFFFFF',
  },
  formatToolbar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    backgroundColor: '#F6FAF8',
    borderBottomWidth: 1,
    borderBottomColor: '#E5EFEA',
    minHeight: 40,
    paddingHorizontal: 6,
  },
  toolBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  toolBtnCompact: {
    paddingHorizontal: 7,
    gap: 4,
  },
  toolBtnText: {
    fontSize: 12,
    fontWeight: '500',
    color: Colors.text.primary,
  },
  toolDivider: {
    width: 1,
    height: 16,
    backgroundColor: '#DCE8E2',
  },
  markdownTextArea: {
    minHeight: 190,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 14,
    lineHeight: 21,
    color: Colors.text.primary,
    ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as any) : {}),
  },
  previewSurface: {
    minHeight: 180,
    borderWidth: 1,
    borderColor: '#DCE8E2',
    borderRadius: 12,
    backgroundColor: '#FCFDFC',
    padding: 16,
  },
  previewEmpty: {
    fontSize: 13.5,
    color: Colors.text.tertiary,
  },
  activityGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  activityGridSingleCol: {
    flexDirection: 'column',
  },
  activityTile: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 11,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#DCE8E2',
    backgroundColor: '#FFFFFF',
  },
  activityTileHalf: {
    flexBasis: '48.5%',
    flexGrow: 1,
    minWidth: 150,
  },
  activityTileFull: {
    width: '100%',
  },
  activityTileSelected: {
    backgroundColor: '#ECFDF5',
    borderColor: Colors.brand.primary,
  },
  checkBox: {
    width: 18,
    height: 18,
    borderRadius: 5,
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  checkBoxSelected: {
    backgroundColor: Colors.brand.primary,
    borderColor: Colors.brand.primary,
  },
  activityLabel: {
    flex: 1,
    fontSize: 13,
    fontWeight: '500',
    color: Colors.text.primary,
  },
  activityLabelSelected: {
    color: Colors.brand.primaryDark,
    fontWeight: '600',
  },
  togglesList: {
    gap: 0,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 14,
    paddingVertical: 10,
  },
  toggleTextCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  toggleTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: Colors.text.primary,
  },
  toggleDesc: {
    fontSize: 12.5,
    fontWeight: '400',
    color: Colors.text.secondary,
    lineHeight: 17.5,
  },
  toggleDivider: {
    height: 1,
    backgroundColor: '#EEF3F0',
  },
});
