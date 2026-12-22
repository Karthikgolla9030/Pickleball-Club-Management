/**
 * Club Portal — Dedicated Policy Editor Screen (Mobile Full-Screen Flow)
 *
 * Route: /club-portal/club-policy-editor?policyId=<optional>
 * Features sticky top header, keyboard-safe scrollable 5-section form,
 * sticky bottom action area (Cancel, Save Draft, Publish) respecting safe areas,
 * and Publish confirmation dialog before making rules active to players.
 */

import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ArrowLeft, Send, ShieldAlert } from 'lucide-react-native';

import {
  AppText,
  PortalSectionHeader,
  Screen,
} from '@/components';
import { ClubPolicyForm } from '@/components/club-policies/ClubPolicyForm';
import { ClubPolicyConfirmModal } from '@/components/club-policies/ClubPolicyReaderAndHistoryModal';
import {
  buildInitialPolicyFormValues,
  type ClubPolicyFormValues,
  extractPolicyApiError,
  toEffectiveDateIso,
  validatePolicyForm,
} from '@/components/club-policies/policyHelpers';
import { useActiveClub, usePermission } from '@/hooks';
import {
  useClubPolicyDetail,
  useCreateClubPolicy,
  usePublishClubPolicy,
  useUpdateClubPolicy,
} from '@/hooks/useClubPolicies';
import { Colors, Radius } from '@/theme';
import { safeGoBack } from '@/utils';

export default function ClubPolicyEditorScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();
  const isCompactWidth = windowWidth < 360;
  const { policyId } = useLocalSearchParams<{ policyId?: string }>();
  const resolvedPolicyId = typeof policyId === 'string' && policyId ? policyId : null;

  const { clubId } = useActiveClub();
  const permissions = usePermission();

  const { data: existingPolicy, isLoading: isLoadingDetail } = useClubPolicyDetail(
    clubId,
    resolvedPolicyId
  );

  const createMutation = useCreateClubPolicy(clubId || '');
  const updateMutation = useUpdateClubPolicy(clubId || '');
  const publishMutation = usePublishClubPolicy(clubId || '');

  const [form, setForm] = useState<ClubPolicyFormValues>(() =>
    buildInitialPolicyFormValues(null)
  );
  const hydratedPolicyIdRef = useRef<string | null>(null);
  const [activeTab, setActiveTab] = useState<'write' | 'preview'>('write');
  const [errorText, setErrorText] = useState<string | null>(null);
  const [publishConfirmVisible, setPublishConfirmVisible] = useState(false);

  const scrollRef = useRef<ScrollView>(null);
  const submitLockRef = useRef(false);

  useEffect(() => {
    if (resolvedPolicyId && existingPolicy && hydratedPolicyIdRef.current !== existingPolicy.id) {
      hydratedPolicyIdRef.current = existingPolicy.id;
      setForm(buildInitialPolicyFormValues(existingPolicy));
      setErrorText(null);
    } else if (!resolvedPolicyId && hydratedPolicyIdRef.current !== '__new__') {
      hydratedPolicyIdRef.current = '__new__';
      setForm(buildInitialPolicyFormValues(null));
      setErrorText(null);
    }
  }, [resolvedPolicyId, existingPolicy]);

  const isSubmitting =
    createMutation.isPending || updateMutation.isPending || publishMutation.isPending;

  const isEditing = Boolean(resolvedPolicyId);
  const navigateBack = () => {
    safeGoBack(router, '/club-portal/club-policies');
  };

  const handleSaveDraft = async () => {
    if (isSubmitting || submitLockRef.current) return;
    const validation = validatePolicyForm(form);
    if (validation) {
      setErrorText(validation);
      scrollRef.current?.scrollTo({ y: 0, animated: true });
      return;
    }

    submitLockRef.current = true;
    setErrorText(null);
    try {
      if (!resolvedPolicyId) {
        await createMutation.mutateAsync({
          category: form.category,
          custom_category_name:
            form.category === 'custom' ? form.custom_category_name : null,
          title: form.title.trim(),
          short_description: form.short_description.trim() || null,
          content: form.content,
          applicable_activities: form.applicable_activities,
          show_on_club_profile: form.show_on_club_profile,
          is_mandatory: form.is_mandatory,
          requires_renewed_acceptance: form.requires_renewed_acceptance,
          effective_date: toEffectiveDateIso(form.effective_date),
          change_summary: form.change_summary.trim() || null,
          version_label: form.version_label.trim() || null,
          publish_immediately: false,
        });
      } else {
        await updateMutation.mutateAsync({
          policyId: resolvedPolicyId,
          payload: {
            category: form.category,
            custom_category_name:
              form.category === 'custom' ? form.custom_category_name : null,
            title: form.title.trim(),
            short_description: form.short_description.trim() || null,
            content: form.content,
            applicable_activities: form.applicable_activities,
            show_on_club_profile: form.show_on_club_profile,
            is_mandatory: form.is_mandatory,
            requires_renewed_acceptance: form.requires_renewed_acceptance,
            effective_date: toEffectiveDateIso(form.effective_date),
            change_summary: form.change_summary.trim() || null,
            version_label: form.version_label.trim() || null,
          },
        });
      }
      navigateBack();
    } catch (err: any) {
      setErrorText(extractPolicyApiError(err));
      scrollRef.current?.scrollTo({ y: 0, animated: true });
    } finally {
      submitLockRef.current = false;
    }
  };

  const handleRequestPublish = () => {
    if (isSubmitting || submitLockRef.current) return;
    const validation = validatePolicyForm(form);
    if (validation) {
      setErrorText(validation);
      scrollRef.current?.scrollTo({ y: 0, animated: true });
      return;
    }
    setErrorText(null);
    setPublishConfirmVisible(true);
  };

  const handleConfirmPublish = async () => {
    if (isSubmitting || submitLockRef.current) return;
    submitLockRef.current = true;
    try {
      if (!resolvedPolicyId) {
        await createMutation.mutateAsync({
          category: form.category,
          custom_category_name:
            form.category === 'custom' ? form.custom_category_name : null,
          title: form.title.trim(),
          short_description: form.short_description.trim() || null,
          content: form.content,
          applicable_activities: form.applicable_activities,
          show_on_club_profile: form.show_on_club_profile,
          is_mandatory: form.is_mandatory,
          requires_renewed_acceptance: form.requires_renewed_acceptance,
          effective_date: toEffectiveDateIso(form.effective_date),
          change_summary: form.change_summary.trim() || null,
          version_label: form.version_label.trim() || null,
          publish_immediately: true,
        });
      } else {
        await updateMutation.mutateAsync({
          policyId: resolvedPolicyId,
          payload: {
            category: form.category,
            custom_category_name:
              form.category === 'custom' ? form.custom_category_name : null,
            title: form.title.trim(),
            short_description: form.short_description.trim() || null,
            content: form.content,
            applicable_activities: form.applicable_activities,
            show_on_club_profile: form.show_on_club_profile,
            is_mandatory: form.is_mandatory,
            requires_renewed_acceptance: form.requires_renewed_acceptance,
            effective_date: toEffectiveDateIso(form.effective_date),
            change_summary: form.change_summary.trim() || null,
            version_label: form.version_label.trim() || null,
          },
        });
        await publishMutation.mutateAsync({ policyId: resolvedPolicyId });
      }
      setPublishConfirmVisible(false);
      navigateBack();
    } catch (err: any) {
      setPublishConfirmVisible(false);
      setErrorText(extractPolicyApiError(err));
      scrollRef.current?.scrollTo({ y: 0, animated: true });
    } finally {
      submitLockRef.current = false;
    }
  };

  if (!permissions.canManagePolicies) {
    return (
      <Screen safeArea edges={['left', 'right']}>
        <PortalSectionHeader
          title="Club Policies"
          showBack
          showMenu={false}
          fallbackRoute="/club-portal/club-policies"
          bottomGap
        />
        <View style={styles.restrictedBox}>
          <ShieldAlert size={28} color="#B45309" />
          <AppText style={styles.restrictedTitle}>Policy Access Restricted</AppText>
          <AppText style={styles.restrictedText}>
            Only the Club Owner or authorized staff can create or edit club policies.
          </AppText>
        </View>
      </Screen>
    );
  }

  return (
    <Screen safeArea edges={['left', 'right']} style={styles.screenRoot}>
      {/* Clean Mobile Header */}
      <View style={[styles.headerContainer, { paddingTop: insets.top + 8 }]}>
        <View style={styles.headerInner}>
          <TouchableOpacity
            style={styles.headerBackBtn}
            onPress={navigateBack}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            accessibilityLabel="Go back"
            accessibilityRole="button"
          >
            <ArrowLeft size={21} color="#0F2E28" strokeWidth={2} />
          </TouchableOpacity>
          <AppText style={styles.headerTitle} numberOfLines={1}>
            {isEditing ? 'Edit Club Policy' : 'Create Club Policy'}
          </AppText>
        </View>
      </View>

      {/* Scrollable Editor Workspace */}
      <KeyboardAvoidingView
        style={styles.keyboardWrap}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 12 : 0}
      >
        {resolvedPolicyId && isLoadingDetail && !existingPolicy ? (
          <View style={styles.loadingState}>
            <ActivityIndicator size="small" color={Colors.brand.primary} />
            <AppText style={styles.loadingText}>Loading policy details...</AppText>
          </View>
        ) : (
          <ScrollView
            ref={scrollRef}
            style={styles.scroll}
            contentContainerStyle={[
              styles.scrollContent,
              isCompactWidth && styles.scrollContentNarrow,
            ]}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            <View style={styles.innerContainer}>
              <ClubPolicyForm
                form={form}
                isEditing={isEditing}
                activeTab={activeTab}
                errorText={errorText}
                disabled={isSubmitting}
                onChangeTab={setActiveTab}
                onChangeForm={setForm}
                onInputFocus={() => {
                  if (Platform.OS !== 'web') {
                    setTimeout(() => {
                      scrollRef.current?.scrollToEnd({ animated: true });
                    }, 150);
                  }
                }}
              />
            </View>
          </ScrollView>
        )}

        {/* Fixed Bottom Action Bar */}
        <View
          style={[
            styles.stickyFooter,
            isCompactWidth && styles.stickyFooterNarrow,
            { paddingBottom: Math.max(insets.bottom, 12) },
          ]}
        >
          <View style={[styles.footerInner, isCompactWidth && styles.footerInnerCompact]}>
            <TouchableOpacity
              style={[styles.cancelBtn, isCompactWidth && styles.footerBtnCompact]}
              onPress={navigateBack}
              disabled={isSubmitting}
              activeOpacity={0.8}
              accessibilityRole="button"
              accessibilityLabel="Cancel"
            >
              <AppText
                style={[styles.cancelBtnText, isCompactWidth && styles.footerBtnTextCompact]}
                numberOfLines={1}
              >
                Cancel
              </AppText>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.draftBtn,
                isCompactWidth && styles.footerBtnCompact,
                isSubmitting && styles.btnDisabled,
              ]}
              onPress={handleSaveDraft}
              disabled={isSubmitting}
              activeOpacity={0.8}
              accessibilityRole="button"
              accessibilityLabel="Save Draft"
            >
              {createMutation.isPending || updateMutation.isPending ? (
                <ActivityIndicator size="small" color="#176B57" />
              ) : (
                <AppText
                  style={[styles.draftBtnText, isCompactWidth && styles.footerBtnTextCompact]}
                  numberOfLines={1}
                >
                  Save Draft
                </AppText>
              )}
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.publishBtn,
                isCompactWidth && styles.footerBtnCompact,
                isSubmitting && styles.btnDisabled,
              ]}
              onPress={handleRequestPublish}
              disabled={isSubmitting}
              activeOpacity={0.85}
              accessibilityRole="button"
              accessibilityLabel="Publish"
            >
              <Send size={isCompactWidth ? 13 : 14} color="#FFFFFF" strokeWidth={2} />
              <AppText
                style={[styles.publishBtnText, isCompactWidth && styles.footerBtnTextCompact]}
                numberOfLines={1}
              >
                Publish
              </AppText>
            </TouchableOpacity>
          </View>
        </View>
      </KeyboardAvoidingView>

      <ClubPolicyConfirmModal
        visible={publishConfirmVisible}
        mode="publish"
        policyTitle={form.title.trim() || 'Club Policy'}
        versionLabel={form.version_label || '1.0'}
        requiresRenewedAcceptance={form.requires_renewed_acceptance}
        isLoading={isSubmitting}
        onCancel={() => setPublishConfirmVisible(false)}
        onConfirm={handleConfirmPublish}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  screenRoot: {
    flex: 1,
    backgroundColor: Colors.background.primary,
  },
  headerContainer: {
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    zIndex: 10,
  },
  headerInner: {
    minHeight: 54,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 8,
    gap: 10,
  },
  headerBackBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    flex: 1,
    fontSize: 21.5,
    lineHeight: 27,
    fontWeight: '600',
    color: '#0F2E28',
    letterSpacing: -0.25,
  },
  keyboardWrap: {
    flex: 1,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 14,
    paddingTop: 16,
    paddingBottom: 28,
  },
  scrollContentNarrow: {
    paddingHorizontal: 12,
  },
  innerContainer: {
    width: '100%',
    maxWidth: 740,
    alignSelf: 'center',
  },
  loadingState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  loadingText: {
    fontSize: 13.5,
    color: Colors.text.secondary,
  },
  stickyFooter: {
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    paddingTop: 12,
    paddingHorizontal: 14,
    ...Platform.select({
      web: {
        boxShadow: '0 -2px 8px rgba(15, 46, 40, 0.04)',
      },
      default: {
        elevation: 6,
      },
    }),
  },
  stickyFooterNarrow: {
    paddingHorizontal: 12,
  },
  footerInner: {
    width: '100%',
    maxWidth: 740,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  footerInnerCompact: {
    gap: 7,
  },
  cancelBtn: {
    flex: 1,
    minWidth: 0,
    height: 44,
    paddingHorizontal: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelBtnText: {
    fontSize: 14.5,
    fontWeight: '500',
    color: '#475569',
  },
  draftBtn: {
    flex: 1.2,
    minWidth: 0,
    height: 44,
    paddingHorizontal: 12,
    borderRadius: 12,
    borderWidth: 1.25,
    borderColor: '#176B57',
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  draftBtnText: {
    fontSize: 14.5,
    fontWeight: '500',
    color: '#176B57',
  },
  publishBtn: {
    flex: 1.2,
    minWidth: 0,
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 12,
    borderRadius: 12,
    backgroundColor: '#176B57',
  },
  publishBtnText: {
    fontSize: 14.5,
    fontWeight: '600',
    color: '#FFFFFF',
  },
  footerBtnCompact: {
    height: 42,
    paddingHorizontal: 8,
    borderRadius: 11,
    gap: 4,
  },
  footerBtnTextCompact: {
    fontSize: 13,
  },
  btnDisabled: {
    opacity: 0.65,
  },
  restrictedBox: {
    margin: 16,
    backgroundColor: '#FFFFFF',
    borderRadius: Radius.xl,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    padding: 24,
    alignItems: 'center',
    gap: 8,
  },
  restrictedTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: Colors.text.primary,
  },
  restrictedText: {
    fontSize: 13,
    color: Colors.text.secondary,
    textAlign: 'center',
    lineHeight: 19,
  },
});
