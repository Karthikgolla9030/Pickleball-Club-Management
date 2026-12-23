/**
 * Pickleball — Standardized Platform Admin Legal Document Editor
 *
 * Shared editor modal for Player Terms, Club Terms, Privacy Policy, and Club Agreement:
 * - Version identifier, title, effective date, and change summary
 * - Mandatory renewed user acceptance toggle with clear explanation
 * - Dual-tabbed markdown content authoring: "Write" and "Formatted Preview"
 * - Compact controls with validation and responsive formatting
 */

import React, { useState } from 'react';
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
import { AlertCircle, Edit3, Eye, FileText, X } from 'lucide-react-native';

import { AppText } from '@/components/AppText';
import { FormErrorBanner, FormLabel } from '@/components/FormPrimitives';
import { Colors, Radius, Typography } from '@/theme';

export interface LegalEditorFormData {
  versionId?: string;
  version: string;
  title: string;
  content: string;
  change_summary?: string;
  requires_renewed_acceptance: boolean;
  effective_date?: string;
}

export interface LegalDocumentEditorModalProps {
  visible: boolean;
  documentTypeLabel: string;
  initialData: LegalEditorFormData;
  isSubmitting: boolean;
  onClose: () => void;
  onSaveDraft: (data: LegalEditorFormData) => void;
  onPublishNow?: (data: LegalEditorFormData) => void;
}

export function LegalDocumentEditorModal({
  visible,
  documentTypeLabel,
  initialData,
  isSubmitting,
  onClose,
  onSaveDraft,
  onPublishNow,
}: LegalDocumentEditorModalProps) {
  const [formData, setFormData] = useState<LegalEditorFormData>(initialData);
  const [activeTab, setActiveTab] = useState<'write' | 'preview'>('write');
  const [validationError, setValidationError] = useState<string | null>(null);

  // Sync when visible changes
  React.useEffect(() => {
    if (visible) {
      setFormData(initialData);
      setActiveTab('write');
      setValidationError(null);
    }
  }, [visible, initialData]);

  const validate = (): boolean => {
    if (!formData.version.trim()) {
      setValidationError('Please enter a version identifier (e.g. 1.1).');
      return false;
    }
    if (!formData.title.trim()) {
      setValidationError('Please enter a document title.');
      return false;
    }
    if (!formData.content.trim()) {
      setValidationError('Document content cannot be empty.');
      return false;
    }
    setValidationError(null);
    return true;
  };

  const handleSave = () => {
    if (!validate()) return;
    onSaveDraft(formData);
  };

  const handlePublish = () => {
    if (!validate()) return;
    if (onPublishNow) {
      onPublishNow(formData);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="fade">
      <View style={styles.modalOverlay}>
        <View style={styles.modalCard}>
          {/* Header */}
          <View style={styles.modalHeader}>
            <View style={styles.headerTitleGroup}>
              <AppText style={styles.modalTitle}>
                {formData.versionId ? `Edit Draft (${formData.version})` : `New Version Draft`}
              </AppText>
              <AppText style={styles.modalSubtitle}>{documentTypeLabel}</AppText>
            </View>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
              <X size={18} color="#64748B" />
            </TouchableOpacity>
          </View>

          {/* Validation Alert */}
          <FormErrorBanner message={validationError} style={styles.errorBannerWrap} />

          {/* Body */}
          <ScrollView style={styles.modalScrollBody} showsVerticalScrollIndicator={false}>
            {/* Version & Title row */}
            <View style={styles.twoColRow}>
              <View style={[styles.fieldGroup, { flex: 1 }]}>
                <FormLabel label="Version" required style={styles.fieldLabel} />
                <TextInput
                  style={styles.input}
                  placeholder="e.g. 1.1"
                  placeholderTextColor="#94A3B8"
                  value={formData.version}
                  onChangeText={(t) => setFormData((p) => ({ ...p, version: t }))}
                />
              </View>

              <View style={[styles.fieldGroup, { flex: 2 }]}>
                <FormLabel label="Title" required style={styles.fieldLabel} />
                <TextInput
                  style={styles.input}
                  placeholder="Document Title"
                  placeholderTextColor="#94A3B8"
                  value={formData.title}
                  onChangeText={(t) => setFormData((p) => ({ ...p, title: t }))}
                />
              </View>
            </View>

            {/* Change Summary */}
            <View style={styles.fieldGroup}>
              <AppText style={styles.fieldLabel}>Summary of Changes</AppText>
              <TextInput
                style={styles.input}
                placeholder="e.g. Clarified cancellation policies and dispute resolution terms"
                placeholderTextColor="#94A3B8"
                value={formData.change_summary ?? ''}
                onChangeText={(t) => setFormData((p) => ({ ...p, change_summary: t }))}
              />
            </View>

            {/* Renewed Acceptance Toggle */}
            <View style={styles.switchBox}>
              <View style={styles.switchTextCol}>
                <AppText style={styles.switchTitle}>Require Renewed User Acceptance</AppText>
                <AppText style={styles.switchDescription}>
                  When published, users will be required to review and accept this version before continuing.
                </AppText>
              </View>
              <Switch
                value={formData.requires_renewed_acceptance}
                onValueChange={(v) =>
                  setFormData((p) => ({ ...p, requires_renewed_acceptance: v }))
                }
                trackColor={{ false: '#CBD5E1', true: '#86EFAC' }}
                thumbColor={formData.requires_renewed_acceptance ? '#15803D' : '#F1F5F9'}
              />
            </View>

            {/* Editor Tab Switcher */}
            <View style={styles.editorTabRow}>
              <View style={styles.tabPillGroup}>
                <TouchableOpacity
                  style={[styles.editorTabBtn, activeTab === 'write' && styles.editorTabBtnActive]}
                  onPress={() => setActiveTab('write')}
                  activeOpacity={0.8}
                >
                  <Edit3 size={13} color={activeTab === 'write' ? '#0F172A' : '#64748B'} />
                  <AppText
                    style={[
                      styles.editorTabBtnText,
                      activeTab === 'write' && styles.editorTabBtnTextActive,
                    ]}
                  >
                    Write Content
                  </AppText>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.editorTabBtn, activeTab === 'preview' && styles.editorTabBtnActive]}
                  onPress={() => setActiveTab('preview')}
                  activeOpacity={0.8}
                >
                  <Eye size={13} color={activeTab === 'preview' ? '#0F172A' : '#64748B'} />
                  <AppText
                    style={[
                      styles.editorTabBtnText,
                      activeTab === 'preview' && styles.editorTabBtnTextActive,
                    ]}
                  >
                    Formatted Preview
                  </AppText>
                </TouchableOpacity>
              </View>
            </View>

            {/* Editor Area */}
            {activeTab === 'write' ? (
              <View style={styles.fieldGroup}>
                <TextInput
                  style={styles.textArea}
                  placeholder="Enter full legal document text using markdown..."
                  placeholderTextColor="#94A3B8"
                  value={formData.content}
                  onChangeText={(t) => setFormData((p) => ({ ...p, content: t }))}
                  multiline
                  textAlignVertical="top"
                />
              </View>
            ) : (
              <View style={styles.previewBox}>
                <AppText style={styles.previewTitleText}>
                  {formData.title || documentTypeLabel} (v{formData.version || '1.0'})
                </AppText>
                <AppText style={styles.previewContentText}>
                  {formData.content || 'No content entered yet.'}
                </AppText>
              </View>
            )}
          </ScrollView>

          {/* Footer Actions */}
          <View style={styles.modalFooter}>
            <TouchableOpacity style={styles.btnSecondary} onPress={onClose} disabled={isSubmitting}>
              <AppText style={styles.btnSecondaryText}>Cancel</AppText>
            </TouchableOpacity>

            <View style={styles.footerRightGroup}>
              <TouchableOpacity
                style={styles.btnSaveDraft}
                onPress={handleSave}
                disabled={isSubmitting}
              >
                {isSubmitting ? (
                  <ActivityIndicator size="small" color="#0F172A" />
                ) : (
                  <AppText style={styles.btnSaveDraftText}>Save Draft</AppText>
                )}
              </TouchableOpacity>

              {onPublishNow && (
                <TouchableOpacity
                  style={styles.btnPublishPrimary}
                  onPress={handlePublish}
                  disabled={isSubmitting}
                >
                  <AppText style={styles.btnPublishPrimaryText}>Publish Live</AppText>
                </TouchableOpacity>
              )}
            </View>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  modalCard: {
    width: '100%',
    maxWidth: 760,
    maxHeight: '90%',
    backgroundColor: '#FFFFFF',
    borderRadius: Radius.xl,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    overflow: 'hidden',
    ...Platform.select({
      web: { boxShadow: '0 10px 25px rgba(16, 43, 42, 0.12)' },
    }),
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    padding: 16,
    borderBottomWidth: 1,
    borderBottomColor: Colors.surface.border,
  },
  headerTitleGroup: {
    flex: 1,
    paddingRight: 10,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: Typography.weight.semibold,
    color: Colors.text.primary,
  },
  modalSubtitle: {
    fontSize: 12.5,
    color: Colors.text.secondary,
    marginTop: 2,
  },
  closeBtn: {
    padding: 6,
    borderRadius: Radius.full,
    backgroundColor: Colors.surface.elevated,
  },
  errorBannerWrap: {
    marginHorizontal: 16,
    marginTop: 12,
  },
  modalScrollBody: {
    padding: 16,
  },
  twoColRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  fieldGroup: {
    marginBottom: 14,
    minWidth: 140,
  },
  fieldLabel: {
    marginBottom: 6,
  },
  input: {
    backgroundColor: Colors.surface.default,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    borderRadius: Radius.lg,
    paddingHorizontal: 14,
    height: 46,
    fontSize: 15,
    fontWeight: Typography.weight.regular,
    color: Colors.text.primary,
  },
  textArea: {
    backgroundColor: Colors.surface.default,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    borderRadius: Radius.lg,
    padding: 14,
    minHeight: 220,
    fontSize: 13.5,
    color: Colors.text.primary,
    lineHeight: 20,
    fontFamily: Platform.select({ ios: 'Courier', default: 'monospace' }),
  },
  switchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
    paddingHorizontal: 12,
    backgroundColor: Colors.background.primary,
    borderRadius: Radius.lg,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    marginBottom: 14,
  },
  switchTextCol: {
    flex: 1,
    paddingRight: 10,
  },
  switchTitle: {
    fontSize: 13.5,
    fontWeight: Typography.weight.medium,
    color: Colors.text.primary,
  },
  switchDescription: {
    fontSize: 12,
    color: Colors.text.secondary,
    marginTop: 2,
    lineHeight: 17,
  },
  editorTabRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  tabPillGroup: {
    flexDirection: 'row',
    backgroundColor: Colors.surface.elevated,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    padding: 3,
    borderRadius: Radius.md + 2,
    gap: 2,
  },
  editorTabBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: Radius.md,
  },
  editorTabBtnActive: {
    backgroundColor: '#FFFFFF',
  },
  editorTabBtnText: {
    fontSize: 12.5,
    fontWeight: Typography.weight.medium,
    color: Colors.text.secondary,
  },
  editorTabBtnTextActive: {
    color: Colors.text.primary,
    fontWeight: Typography.weight.semibold,
  },
  previewBox: {
    backgroundColor: Colors.background.primary,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    borderRadius: Radius.lg,
    padding: 14,
    minHeight: 220,
    marginBottom: 12,
  },
  previewTitleText: {
    fontSize: 16,
    fontWeight: Typography.weight.semibold,
    color: Colors.text.primary,
    marginBottom: 8,
  },
  previewContentText: {
    fontSize: 13.5,
    color: Colors.text.secondary,
    lineHeight: 20,
  },
  modalFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 16,
    borderTopWidth: 1,
    borderTopColor: Colors.surface.border,
    gap: 10,
  },
  footerRightGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  btnSecondary: {
    height: 44,
    paddingHorizontal: 14,
    borderRadius: Radius.lg,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: Colors.surface.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnSecondaryText: {
    fontSize: 14,
    fontWeight: Typography.weight.medium,
    color: Colors.text.primary,
  },
  btnSaveDraft: {
    height: 44,
    paddingHorizontal: 16,
    borderRadius: Radius.lg,
    backgroundColor: Colors.surface.elevated,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnSaveDraftText: {
    fontSize: 14,
    fontWeight: Typography.weight.medium,
    color: Colors.text.primary,
  },
  btnPublishPrimary: {
    height: 44,
    paddingHorizontal: 16,
    borderRadius: Radius.lg,
    backgroundColor: Colors.platform.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnPublishPrimaryText: {
    fontSize: 14,
    fontWeight: Typography.weight.semibold,
    color: '#FFFFFF',
  },
});

