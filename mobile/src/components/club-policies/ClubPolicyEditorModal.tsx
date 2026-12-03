/**
 * ClubPolicyEditorModal — Add or Edit a Club Policy (Draft or Publish)
 *
 * Features:
 * - Category selector (7 built-in categories + Custom Category name)
 * - Policy Title & optional Short Description
 * - Formatted Markdown Content editor with quick formatting helpers & Live Preview (`LegalMarkdownBody`)
 * - Multi-select Applicable Activities + Club Profile visibility toggle
 * - Mandatory Acceptance vs Informational Only toggle
 * - Conditional Re-Acceptance toggle (`requires_renewed_acceptance`)
 * - Optional Effective Date & Revision Summary
 * - Save Draft or Publish (triggers Publish Confirmation modal)
 */

import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Switch,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  AlertCircle,
  Check,
  Edit3,
  Eye,
  Send,
  X,
} from 'lucide-react-native';

import { AppText } from '@/components/AppText';
import { LegalMarkdownBody } from '@/components/legal/LegalMarkdownBody';
import {
  CLUB_POLICY_ACTIVITY_OPTIONS,
  CLUB_POLICY_CATEGORY_OPTIONS,
  type ClubPolicyItem,
} from '@/services/api/clubPolicies';

export interface ClubPolicyFormValues {
  category: string;
  custom_category_name: string;
  title: string;
  short_description: string;
  content: string;
  applicable_activities: string[];
  show_on_club_profile: boolean;
  is_mandatory: boolean;
  requires_renewed_acceptance: boolean;
  effective_date: string;
  change_summary: string;
  version_label: string;
}

export interface ClubPolicyEditorModalProps {
  visible: boolean;
  editingPolicy: ClubPolicyItem | null;
  isSubmitting: boolean;
  serverError?: string | null;
  onClose: () => void;
  onSaveDraft: (values: ClubPolicyFormValues) => void;
  onRequestPublish: (values: ClubPolicyFormValues) => void;
}

function toDateInputValue(iso?: string | null): string {
  if (!iso) return '';
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(iso);
  return match ? match[1] : '';
}

function buildInitialValues(policy: ClubPolicyItem | null): ClubPolicyFormValues {
  if (!policy) {
    return {
      category: 'court_booking_cancellation',
      custom_category_name: '',
      title: '',
      short_description: '',
      content:
        '## Key Rules\n- State clear terms for players participating at your club.\n- Include timelines, fees, or safety requirements.',
      applicable_activities: ['court_booking'],
      show_on_club_profile: true,
      is_mandatory: true,
      requires_renewed_acceptance: true,
      effective_date: new Date().toISOString().slice(0, 10),
      change_summary: 'Initial policy version',
      version_label: '1.0',
    };
  }
  const sourceVersion =
    policy.latest_draft_version ||
    policy.current_published_version ||
    policy.latest_version;
  const nextVersionNumber = policy.has_unpublished_draft
    ? sourceVersion?.version_number || 1
    : (sourceVersion?.version_number || 0) + 1;

  return {
    category: sourceVersion?.category || policy.category,
    custom_category_name:
      sourceVersion?.custom_category_name || policy.custom_category_name || '',
    title: sourceVersion?.title || policy.title,
    short_description:
      sourceVersion?.short_description ?? policy.short_description ?? '',
    content: sourceVersion?.content || '',
    applicable_activities: [
      ...(sourceVersion?.applicable_activities || policy.applicable_activities || []),
    ],
    show_on_club_profile:
      sourceVersion?.show_on_club_profile ?? policy.show_on_club_profile,
    is_mandatory: sourceVersion?.is_mandatory ?? policy.is_mandatory,
    requires_renewed_acceptance:
      sourceVersion?.requires_renewed_acceptance ?? true,
    effective_date: toDateInputValue(sourceVersion?.effective_date),
    change_summary: policy.has_unpublished_draft
      ? sourceVersion?.change_summary || ''
      : '',
    version_label: policy.has_unpublished_draft
      ? sourceVersion?.version_label || `${nextVersionNumber}.0`
      : `${nextVersionNumber}.0`,
  };
}

export function ClubPolicyEditorModal({
  visible,
  editingPolicy,
  isSubmitting,
  serverError,
  onClose,
  onSaveDraft,
  onRequestPublish,
}: ClubPolicyEditorModalProps) {
  const [form, setForm] = useState<ClubPolicyFormValues>(() =>
    buildInitialValues(editingPolicy)
  );
  const [activeTab, setActiveTab] = useState<'write' | 'preview'>('write');
  const [validationError, setValidationError] = useState<string | null>(null);

  useEffect(() => {
    if (visible) {
      setForm(buildInitialValues(editingPolicy));
      setActiveTab('write');
      setValidationError(null);
    }
  }, [visible, editingPolicy]);

  const handleSelectCategory = (key: string) => {
    const preset = CLUB_POLICY_CATEGORY_OPTIONS.find((c) => c.key === key);
    setForm((prev) => ({
      ...prev,
      category: key,
      title:
        !editingPolicy && !prev.title.trim() && preset && key !== 'custom'
          ? preset.label
          : prev.title,
      applicable_activities:
        !editingPolicy && preset ? [...preset.defaultActivities] : prev.applicable_activities,
    }));
  };

  const toggleActivity = (activityKey: string) => {
    setForm((prev) => {
      const exists = prev.applicable_activities.includes(activityKey);
      const next = exists
        ? prev.applicable_activities.filter((a) => a !== activityKey)
        : [...prev.applicable_activities, activityKey];
      return { ...prev, applicable_activities: next };
    });
  };

  const appendMarkdownSnippet = (snippet: string) => {
    setForm((prev) => ({
      ...prev,
      content: prev.content
        ? `${prev.content.replace(/\s+$/, '')}\n${snippet}`
        : snippet,
    }));
  };

  const validate = (): boolean => {
    if (!form.title.trim() || form.title.trim().length < 2) {
      setValidationError('Please enter a policy title (at least 2 characters).');
      return false;
    }
    if (form.category === 'custom' && !form.custom_category_name.trim()) {
      setValidationError('Please provide a custom category label.');
      return false;
    }
    if (!form.content.trim()) {
      setValidationError('Policy content cannot be empty.');
      return false;
    }
    if (form.applicable_activities.length === 0 && !form.show_on_club_profile) {
      setValidationError(
        'Select at least one applicable activity or show this policy on your club profile.'
      );
      return false;
    }
    if (
      form.effective_date.trim() &&
      !/^\d{4}-\d{2}-\d{2}$/.test(form.effective_date.trim())
    ) {
      setValidationError('Effective date must use YYYY-MM-DD format.');
      return false;
    }
    setValidationError(null);
    return true;
  };

  const isEditingPublishedWithoutDraft = Boolean(
    editingPolicy &&
      editingPolicy.status === 'published' &&
      !editingPolicy.has_unpublished_draft
  );

  const errorBannerText = validationError || serverError || null;

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <View style={styles.dialog}>
          {/* Header */}
          <View style={styles.header}>
            <View style={{ flex: 1 }}>
              <AppText style={styles.headerTitle}>
                {editingPolicy ? 'Edit Club Policy' : 'Add Club Policy'}
              </AppText>
              <AppText style={styles.headerSubtitle}>
                {isEditingPublishedWithoutDraft
                  ? 'Edits create a new Draft version without altering the active published policy.'
                  : editingPolicy?.has_unpublished_draft
                    ? 'Updating unpublished Draft version.'
                    : 'Create as Draft or publish directly to players.'}
              </AppText>
            </View>
            <TouchableOpacity
              onPress={onClose}
              style={styles.closeBtn}
              disabled={isSubmitting}
              accessibilityRole="button"
              accessibilityLabel="Close editor"
            >
              <X size={18} color="#475569" />
            </TouchableOpacity>
          </View>

          {errorBannerText ? (
            <View style={styles.errorBanner}>
              <AlertCircle size={15} color="#B91C1C" />
              <AppText style={styles.errorText}>{errorBannerText}</AppText>
            </View>
          ) : null}

          <ScrollView
            style={styles.bodyScroll}
            contentContainerStyle={styles.bodyContent}
            keyboardShouldPersistTaps="handled"
          >
            {/* Category Selection */}
            <View style={styles.fieldGroup}>
              <AppText style={styles.label}>Category *</AppText>
              <View style={styles.chipGrid}>
                {CLUB_POLICY_CATEGORY_OPTIONS.map((opt) => {
                  const selected = form.category === opt.key;
                  return (
                    <TouchableOpacity
                      key={opt.key}
                      style={[styles.choiceChip, selected && styles.choiceChipSelected]}
                      onPress={() => handleSelectCategory(opt.key)}
                      activeOpacity={0.8}
                    >
                      <AppText
                        style={[
                          styles.choiceChipText,
                          selected && styles.choiceChipTextSelected,
                        ]}
                      >
                        {opt.label}
                      </AppText>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>

            {form.category === 'custom' ? (
              <View style={styles.fieldGroup}>
                <AppText style={styles.label}>Custom Category Name *</AppText>
                <TextInput
                  style={styles.input}
                  value={form.custom_category_name}
                  onChangeText={(t) =>
                    setForm((p) => ({ ...p, custom_category_name: t }))
                  }
                  placeholder="e.g., Guest & Visitor Policy"
                  placeholderTextColor="#94A3B8"
                />
              </View>
            ) : null}

            {/* Title & Short Description */}
            <View style={styles.fieldGroup}>
              <AppText style={styles.label}>Policy Title *</AppText>
              <TextInput
                style={styles.input}
                value={form.title}
                onChangeText={(t) => setForm((p) => ({ ...p, title: t }))}
                placeholder="e.g., 24-Hour Court Cancellation & Refund Policy"
                placeholderTextColor="#94A3B8"
              />
            </View>

            <View style={styles.fieldGroup}>
              <AppText style={styles.label}>Short Summary (Optional)</AppText>
              <TextInput
                style={styles.input}
                value={form.short_description}
                onChangeText={(t) => setForm((p) => ({ ...p, short_description: t }))}
                placeholder="Brief one-line overview displayed on policy cards"
                placeholderTextColor="#94A3B8"
              />
            </View>

            {/* Version & Effective Date */}
            <View style={styles.rowFields}>
              <View style={[styles.fieldGroup, { flex: 1 }]}>
                <AppText style={styles.label}>Version Label</AppText>
                <TextInput
                  style={styles.input}
                  value={form.version_label}
                  onChangeText={(t) => setForm((p) => ({ ...p, version_label: t }))}
                  placeholder="1.0"
                  placeholderTextColor="#94A3B8"
                />
              </View>
              <View style={[styles.fieldGroup, { flex: 1.4 }]}>
                <AppText style={styles.label}>Effective Date (YYYY-MM-DD)</AppText>
                <TextInput
                  style={styles.input}
                  value={form.effective_date}
                  onChangeText={(t) => setForm((p) => ({ ...p, effective_date: t }))}
                  placeholder="2026-12-03"
                  placeholderTextColor="#94A3B8"
                />
              </View>
            </View>

            {/* Content Editor + Live Preview */}
            <View style={styles.fieldGroup}>
              <View style={styles.contentHeaderRow}>
                <AppText style={styles.label}>Policy Content (Formatted Markdown) *</AppText>
                <View style={styles.tabSegmented}>
                  <TouchableOpacity
                    style={[styles.segBtn, activeTab === 'write' && styles.segBtnActive]}
                    onPress={() => setActiveTab('write')}
                  >
                    <Edit3 size={12} color={activeTab === 'write' ? '#18794E' : '#64748B'} />
                    <AppText
                      style={[
                        styles.segBtnText,
                        activeTab === 'write' && styles.segBtnTextActive,
                      ]}
                    >
                      Write
                    </AppText>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.segBtn, activeTab === 'preview' && styles.segBtnActive]}
                    onPress={() => setActiveTab('preview')}
                  >
                    <Eye size={12} color={activeTab === 'preview' ? '#18794E' : '#64748B'} />
                    <AppText
                      style={[
                        styles.segBtnText,
                        activeTab === 'preview' && styles.segBtnTextActive,
                      ]}
                    >
                      Preview
                    </AppText>
                  </TouchableOpacity>
                </View>
              </View>

              {activeTab === 'write' ? (
                <View style={styles.editorWrapper}>
                  <View style={styles.formatToolbar}>
                    <TouchableOpacity
                      style={styles.formatToolBtn}
                      onPress={() => appendMarkdownSnippet('## Section Title')}
                    >
                      <AppText style={styles.formatToolText}>+ Heading</AppText>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.formatToolBtn}
                      onPress={() => appendMarkdownSnippet('- Bullet item')}
                    >
                      <AppText style={styles.formatToolText}>+ Bullet</AppText>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.formatToolBtn}
                      onPress={() => appendMarkdownSnippet('**Important requirement**')}
                    >
                      <AppText style={styles.formatToolText}>+ Bold</AppText>
                    </TouchableOpacity>
                  </View>
                  <TextInput
                    style={styles.textArea}
                    value={form.content}
                    onChangeText={(t) => setForm((p) => ({ ...p, content: t }))}
                    multiline
                    textAlignVertical="top"
                    placeholder="Write clear club rules using Markdown headings (##), bullets (-), and bold (**text**)..."
                    placeholderTextColor="#94A3B8"
                  />
                </View>
              ) : (
                <View style={styles.previewBox}>
                  {form.content.trim() ? (
                    <LegalMarkdownBody content={form.content} />
                  ) : (
                    <AppText style={styles.previewEmpty}>
                      Enter content in Write mode to preview formatted policy.
                    </AppText>
                  )}
                </View>
              )}
            </View>

            {/* Applicable Activities */}
            <View style={styles.fieldGroup}>
              <AppText style={styles.label}>Where This Policy Applies</AppText>
              <AppText style={styles.helperText}>
                Players will see this policy automatically during the selected activities.
              </AppText>
              <View style={styles.chipGrid}>
                {CLUB_POLICY_ACTIVITY_OPTIONS.map((act) => {
                  const selected = form.applicable_activities.includes(act.key);
                  return (
                    <TouchableOpacity
                      key={act.key}
                      style={[
                        styles.activityChip,
                        selected && styles.activityChipSelected,
                      ]}
                      onPress={() => toggleActivity(act.key)}
                      activeOpacity={0.8}
                    >
                      {selected ? (
                        <Check size={12} color="#18794E" strokeWidth={2.5} />
                      ) : null}
                      <AppText
                        style={[
                          styles.activityChipText,
                          selected && styles.activityChipTextSelected,
                        ]}
                      >
                        {act.label}
                      </AppText>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>

            {/* Governance Toggles */}
            <View style={styles.togglesCard}>
              <View style={styles.toggleRow}>
                <View style={{ flex: 1 }}>
                  <AppText style={styles.toggleTitle}>Show on Club Profile</AppText>
                  <AppText style={styles.toggleDesc}>
                    Display in the Club Policies section when players view your club details.
                  </AppText>
                </View>
                <Switch
                  value={form.show_on_club_profile}
                  onValueChange={(v) =>
                    setForm((p) => ({ ...p, show_on_club_profile: v }))
                  }
                  trackColor={{ false: '#CBD5E1', true: '#18794E' }}
                />
              </View>

              <View style={styles.toggleDivider} />

              <View style={styles.toggleRow}>
                <View style={{ flex: 1 }}>
                  <AppText style={styles.toggleTitle}>
                    Mandatory Player Acceptance
                  </AppText>
                  <AppText style={styles.toggleDesc}>
                    {form.is_mandatory
                      ? 'Players must check and accept before confirming selected bookings or registrations.'
                      : 'Informational only — displayed clearly without blocking player confirmation.'}
                  </AppText>
                </View>
                <Switch
                  value={form.is_mandatory}
                  onValueChange={(v) => setForm((p) => ({ ...p, is_mandatory: v }))}
                  trackColor={{ false: '#CBD5E1', true: '#18794E' }}
                />
              </View>

              {form.is_mandatory ? (
                <>
                  <View style={styles.toggleDivider} />
                  <View style={styles.toggleRow}>
                    <View style={{ flex: 1 }}>
                      <AppText style={styles.toggleTitle}>
                        Require Renewed Acceptance on Update
                      </AppText>
                      <AppText style={styles.toggleDesc}>
                        {form.requires_renewed_acceptance
                          ? 'Players who accepted an older version must re-accept this version before their next action.'
                          : 'Prior version acceptances stay valid; returning players are not blocked again.'}
                      </AppText>
                    </View>
                    <Switch
                      value={form.requires_renewed_acceptance}
                      onValueChange={(v) =>
                        setForm((p) => ({ ...p, requires_renewed_acceptance: v }))
                      }
                      trackColor={{ false: '#CBD5E1', true: '#18794E' }}
                    />
                  </View>
                </>
              ) : null}
            </View>

            {/* Change Summary */}
            <View style={styles.fieldGroup}>
              <AppText style={styles.label}>Revision Notes / Change Summary</AppText>
              <TextInput
                style={styles.input}
                value={form.change_summary}
                onChangeText={(t) => setForm((p) => ({ ...p, change_summary: t }))}
                placeholder="Summarize what changed in this version for audit history"
                placeholderTextColor="#94A3B8"
              />
            </View>
          </ScrollView>

          {/* Footer Actions */}
          <View style={styles.footer}>
            <TouchableOpacity
              style={styles.cancelBtn}
              onPress={onClose}
              disabled={isSubmitting}
            >
              <AppText style={styles.cancelBtnText}>Cancel</AppText>
            </TouchableOpacity>
            <View style={styles.footerRight}>
              <TouchableOpacity
                style={[styles.draftBtn, isSubmitting && styles.btnDisabled]}
                onPress={() => {
                  if (validate()) onSaveDraft(form);
                }}
                disabled={isSubmitting}
              >
                {isSubmitting ? (
                  <ActivityIndicator size="small" color="#18794E" />
                ) : (
                  <AppText style={styles.draftBtnText}>Save Draft</AppText>
                )}
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.publishBtn, isSubmitting && styles.btnDisabled]}
                onPress={() => {
                  if (validate()) onRequestPublish(form);
                }}
                disabled={isSubmitting}
              >
                <Send size={13} color="#FFFFFF" />
                <AppText style={styles.publishBtnText}>Publish</AppText>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 12,
  },
  dialog: {
    width: '100%',
    maxWidth: 720,
    maxHeight: '92%',
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#D7E3DC',
    overflow: 'hidden',
    ...Platform.select({
      web: { boxShadow: '0 12px 32px rgba(15, 23, 42, 0.16)' } as any,
      default: { elevation: 10 },
    }),
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#E8F0EC',
    backgroundColor: '#F8FBF9',
  },
  headerTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: '#0F241E',
  },
  headerSubtitle: {
    fontSize: 12.5,
    color: '#5B6D67',
    marginTop: 2,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#EEF4F1',
    alignItems: 'center',
    justifyContent: 'center',
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#FEF2F2',
    borderBottomWidth: 1,
    borderBottomColor: '#FECACA',
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  errorText: {
    flex: 1,
    fontSize: 12.5,
    fontWeight: '500',
    color: '#B91C1C',
  },
  bodyScroll: {
    flex: 1,
  },
  bodyContent: {
    padding: 18,
    gap: 14,
  },
  fieldGroup: {
    gap: 6,
  },
  rowFields: {
    flexDirection: 'row',
    gap: 10,
  },
  label: {
    fontSize: 12.5,
    fontWeight: '600',
    color: '#1E332C',
  },
  helperText: {
    fontSize: 11.5,
    color: '#647570',
  },
  input: {
    borderWidth: 1,
    borderColor: '#D5E1DB',
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 14,
    color: '#0F241E',
  },
  chipGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
  },
  choiceChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#D5E1DB',
    backgroundColor: '#F8FBF9',
  },
  choiceChipSelected: {
    backgroundColor: '#E7F5EE',
    borderColor: '#18794E',
  },
  choiceChipText: {
    fontSize: 12,
    fontWeight: '500',
    color: '#475953',
  },
  choiceChipTextSelected: {
    color: '#13603E',
    fontWeight: '700',
  },
  contentHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  tabSegmented: {
    flexDirection: 'row',
    backgroundColor: '#EEF4F1',
    borderRadius: 8,
    padding: 2,
    gap: 2,
  },
  segBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 6,
  },
  segBtnActive: {
    backgroundColor: '#FFFFFF',
  },
  segBtnText: {
    fontSize: 12,
    fontWeight: '500',
    color: '#647570',
  },
  segBtnTextActive: {
    color: '#18794E',
    fontWeight: '700',
  },
  editorWrapper: {
    borderWidth: 1,
    borderColor: '#D5E1DB',
    borderRadius: 10,
    overflow: 'hidden',
    backgroundColor: '#FFFFFF',
  },
  formatToolbar: {
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderBottomWidth: 1,
    borderBottomColor: '#EDF3F0',
    backgroundColor: '#F8FBF9',
  },
  formatToolBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#D5E1DB',
    backgroundColor: '#FFFFFF',
  },
  formatToolText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: '#1E332C',
  },
  textArea: {
    minHeight: 170,
    padding: 12,
    fontSize: 13.5,
    lineHeight: 20,
    color: '#0F241E',
  },
  previewBox: {
    borderWidth: 1,
    borderColor: '#D5E1DB',
    borderRadius: 10,
    padding: 14,
    backgroundColor: '#FAFDFB',
    minHeight: 150,
  },
  previewEmpty: {
    fontSize: 13,
    color: '#647570',
  },
  activityChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#D5E1DB',
    backgroundColor: '#FFFFFF',
  },
  activityChipSelected: {
    backgroundColor: '#E7F5EE',
    borderColor: '#18794E',
  },
  activityChipText: {
    fontSize: 12,
    fontWeight: '500',
    color: '#475953',
  },
  activityChipTextSelected: {
    color: '#13603E',
    fontWeight: '700',
  },
  togglesCard: {
    borderWidth: 1,
    borderColor: '#D5E1DB',
    borderRadius: 12,
    backgroundColor: '#F8FBF9',
    padding: 14,
    gap: 12,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  toggleTitle: {
    fontSize: 13.5,
    fontWeight: '600',
    color: '#0F241E',
  },
  toggleDesc: {
    fontSize: 12,
    color: '#5B6D67',
    marginTop: 2,
    lineHeight: 17,
  },
  toggleDivider: {
    height: 1,
    backgroundColor: '#E4ECE8',
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: '#E8F0EC',
    backgroundColor: '#FFFFFF',
  },
  footerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  cancelBtn: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 9,
  },
  cancelBtnText: {
    fontSize: 13.5,
    fontWeight: '600',
    color: '#5B6D67',
  },
  draftBtn: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: '#18794E',
    backgroundColor: '#FFFFFF',
  },
  draftBtnText: {
    fontSize: 13.5,
    fontWeight: '600',
    color: '#18794E',
  },
  publishBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 9,
    backgroundColor: '#18794E',
  },
  publishBtnText: {
    fontSize: 13.5,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  btnDisabled: {
    opacity: 0.6,
  },
});
