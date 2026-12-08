/**
 * ClubPolicyEditorModal — Desktop / tablet modal wrapper around the shared
 * ClubPolicyForm component. Mobile routes directly to `/club-portal/club-policy-editor`
 * for a spacious full-screen editor without cramped modal chrome.
 */

import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import { Send, X } from 'lucide-react-native';

import { AppText } from '@/components/AppText';
import type { ClubPolicyItem } from '@/services/api/clubPolicies';
import { Colors } from '@/theme';
import { ClubPolicyForm } from './ClubPolicyForm';
import {
  buildInitialPolicyFormValues,
  type ClubPolicyFormValues,
  validatePolicyForm,
} from './policyHelpers';

export type { ClubPolicyFormValues };

export interface ClubPolicyEditorModalProps {
  visible: boolean;
  editingPolicy: ClubPolicyItem | null;
  isSubmitting: boolean;
  serverError?: string | null;
  onClose: () => void;
  onSaveDraft: (values: ClubPolicyFormValues) => void;
  onRequestPublish: (values: ClubPolicyFormValues) => void;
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
    buildInitialPolicyFormValues(editingPolicy)
  );
  const [activeTab, setActiveTab] = useState<'write' | 'preview'>('write');
  const [validationError, setValidationError] = useState<string | null>(null);
  const submitLockRef = useRef(false);

  useEffect(() => {
    if (visible) {
      setForm(buildInitialPolicyFormValues(editingPolicy));
      setActiveTab('write');
      setValidationError(null);
      submitLockRef.current = false;
    }
  }, [visible, editingPolicy]);

  const runValidated = (handler: (vals: ClubPolicyFormValues) => void) => {
    if (isSubmitting || submitLockRef.current) return;
    const err = validatePolicyForm(form);
    if (err) {
      setValidationError(err);
      return;
    }
    setValidationError(null);
    submitLockRef.current = true;
    try {
      handler(form);
    } finally {
      setTimeout(() => {
        submitLockRef.current = false;
      }, 300);
    }
  };

  const isEditingPublishedWithoutDraft = Boolean(
    editingPolicy &&
      editingPolicy.status === 'published' &&
      !editingPolicy.has_unpublished_draft
  );

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <View style={styles.dialog}>
          {/* Header */}
          <View style={styles.header}>
            <View style={{ flex: 1, gap: 2 }}>
              <AppText style={styles.headerTitle}>
                {editingPolicy ? 'Edit Club Policy' : 'Create Club Policy'}
              </AppText>
              {isEditingPublishedWithoutDraft ? (
                <AppText style={styles.headerSubtitle}>
                  Edits create a new Draft version without altering the active published policy.
                </AppText>
              ) : editingPolicy?.has_unpublished_draft ? (
                <AppText style={styles.headerSubtitle}>
                  Updating staged Draft changes.
                </AppText>
              ) : null}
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

          {/* Form Body */}
          <ScrollView
            style={styles.bodyScroll}
            contentContainerStyle={styles.bodyContent}
            keyboardShouldPersistTaps="handled"
          >
            <ClubPolicyForm
              form={form}
              isEditing={Boolean(editingPolicy)}
              activeTab={activeTab}
              errorText={validationError || serverError || null}
              disabled={isSubmitting}
              onChangeTab={setActiveTab}
              onChangeForm={setForm}
            />
          </ScrollView>

          {/* Sticky Footer */}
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
                onPress={() => runValidated(onSaveDraft)}
                disabled={isSubmitting}
              >
                {isSubmitting ? (
                  <ActivityIndicator size="small" color={Colors.brand.primary} />
                ) : (
                  <AppText style={styles.draftBtnText}>Save Draft</AppText>
                )}
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.publishBtn, isSubmitting && styles.btnDisabled]}
                onPress={() => runValidated(onRequestPublish)}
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
    padding: 16,
  },
  dialog: {
    width: '100%',
    maxWidth: 740,
    maxHeight: '90%',
    backgroundColor: '#F4F8F6',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#D7E3DC',
    overflow: 'hidden',
    ...Platform.select({
      web: { boxShadow: '0 16px 36px rgba(15, 23, 42, 0.18)' } as any,
      default: { elevation: 12 },
    }),
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 20,
    paddingVertical: 15,
    borderBottomWidth: 1,
    borderBottomColor: '#E1ECE6',
    backgroundColor: '#FFFFFF',
  },
  headerTitle: {
    fontSize: 17.5,
    fontWeight: '700',
    color: '#0F2E28',
  },
  headerSubtitle: {
    fontSize: 12.5,
    color: '#5B6D67',
    lineHeight: 17.5,
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  bodyScroll: {
    flex: 1,
  },
  bodyContent: {
    padding: 18,
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 20,
    paddingVertical: 13,
    borderTopWidth: 1,
    borderTopColor: '#E1ECE6',
    backgroundColor: '#FFFFFF',
  },
  footerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  cancelBtn: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#D7E3DC',
    backgroundColor: '#FFFFFF',
  },
  cancelBtnText: {
    fontSize: 13.5,
    fontWeight: '600',
    color: '#475953',
  },
  draftBtn: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: Colors.brand.primary,
    backgroundColor: '#FFFFFF',
    minWidth: 104,
    alignItems: 'center',
  },
  draftBtnText: {
    fontSize: 13.5,
    fontWeight: '600',
    color: Colors.brand.primary,
  },
  publishBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: Colors.brand.primary,
  },
  publishBtnText: {
    fontSize: 13.5,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  btnDisabled: {
    opacity: 0.65,
  },
});
