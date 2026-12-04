/**
 * Club Portal — Dedicated Policy Details Screen
 *
 * Route: /club-portal/club-policy-details?policyId=<uuid>
 * Displays clean metadata, applicability, visibility/acceptance configuration,
 * readable document body (LegalMarkdownBody), revision summary, and separated
 * management controls (Edit, Publish, Version History, Discard Draft, Archive/Restore).
 */

import React, { useState } from 'react';
import {
  ActivityIndicator,
  RefreshControl,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Archive,
  Calendar,
  CheckCircle2,
  Clock,
  Edit3,
  History,
  MoreVertical,
  RotateCcw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Users,
} from 'lucide-react-native';

import { AppHeader, AppText, Screen } from '@/components';
import {
  ClubPolicyEditorModal,
  type ClubPolicyFormValues,
} from '@/components/club-policies/ClubPolicyEditorModal';
import {
  ClubPolicyConfirmModal,
  ClubPolicyReaderModal,
  ClubPolicyVersionHistoryModal,
} from '@/components/club-policies/ClubPolicyReaderAndHistoryModal';
import { PolicyActionMenuSheet } from '@/components/club-policies/PolicyActionMenuSheet';
import {
  extractPolicyApiError,
  formatPolicyShortDate,
  getActivityShortLabel,
  getPolicyStatusMeta,
  toEffectiveDateIso,
} from '@/components/club-policies/policyHelpers';
import { LegalMarkdownBody } from '@/components/legal/LegalMarkdownBody';
import { useActiveClub, usePermission } from '@/hooks';
import {
  useArchiveClubPolicy,
  useClubPolicyDetail,
  useDiscardClubPolicyDraft,
  usePublishClubPolicy,
  useRestoreClubPolicy,
  useUpdateClubPolicy,
} from '@/hooks/useClubPolicies';
import type { ClubPolicyVersionItem } from '@/services/api/clubPolicies';
import { Colors, Radius, Shadows, getBottomNavPadding } from '@/theme';

export default function ClubPolicyDetailsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();
  const isDesktop = windowWidth >= 768;

  const { policyId } = useLocalSearchParams<{ policyId?: string }>();
  const resolvedPolicyId = typeof policyId === 'string' && policyId ? policyId : null;

  const { clubId } = useActiveClub();
  const permissions = usePermission();

  const {
    data: policy,
    isLoading,
    isFetching,
    refetch,
  } = useClubPolicyDetail(clubId, resolvedPolicyId);

  const updateMutation = useUpdateClubPolicy(clubId || '');
  const publishMutation = usePublishClubPolicy(clubId || '');
  const archiveMutation = useArchiveClubPolicy(clubId || '');
  const restoreMutation = useRestoreClubPolicy(clubId || '');
  const discardDraftMutation = useDiscardClubPolicyDraft(clubId || '');

  const [actionSheetVisible, setActionSheetVisible] = useState(false);
  const [historyVisible, setHistoryVisible] = useState(false);
  const [desktopEditorVisible, setDesktopEditorVisible] = useState(false);
  const [desktopEditorError, setDesktopEditorError] = useState<string | null>(null);
  const [versionReader, setVersionReader] = useState<ClubPolicyVersionItem | null>(null);
  const [confirmState, setConfirmState] = useState<{
    visible: boolean;
    mode: 'publish' | 'archive';
    pendingValues?: ClubPolicyFormValues;
  }>({ visible: false, mode: 'publish' });
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const isMutating =
    updateMutation.isPending ||
    publishMutation.isPending ||
    archiveMutation.isPending ||
    restoreMutation.isPending ||
    discardDraftMutation.isPending;

  const showToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => {
      setToastMsg((curr) => (curr === msg ? null : curr));
    }, 3600);
  };

  const handleEdit = () => {
    if (!policy) return;
    if (isDesktop) {
      setDesktopEditorError(null);
      setDesktopEditorVisible(true);
    } else {
      router.push(`/club-portal/club-policy-editor?policyId=${policy.id}` as any);
    }
  };

  const handleSaveDesktopDraft = async (values: ClubPolicyFormValues) => {
    if (!policy) return;
    setDesktopEditorError(null);
    try {
      await updateMutation.mutateAsync({
        policyId: policy.id,
        payload: {
          category: values.category,
          custom_category_name:
            values.category === 'custom' ? values.custom_category_name : null,
          title: values.title.trim(),
          short_description: values.short_description.trim() || null,
          content: values.content,
          applicable_activities: values.applicable_activities,
          show_on_club_profile: values.show_on_club_profile,
          is_mandatory: values.is_mandatory,
          requires_renewed_acceptance: values.requires_renewed_acceptance,
          effective_date: toEffectiveDateIso(values.effective_date),
          change_summary: values.change_summary.trim() || null,
          version_label: values.version_label.trim() || null,
        },
      });
      setDesktopEditorVisible(false);
      showToast('Draft update saved.');
    } catch (err: any) {
      setDesktopEditorError(extractPolicyApiError(err));
    }
  };

  const handleConfirmModal = async () => {
    if (!policy) return;
    try {
      if (confirmState.mode === 'publish') {
        if (confirmState.pendingValues) {
          const vals = confirmState.pendingValues;
          await updateMutation.mutateAsync({
            policyId: policy.id,
            payload: {
              category: vals.category,
              custom_category_name:
                vals.category === 'custom' ? vals.custom_category_name : null,
              title: vals.title.trim(),
              short_description: vals.short_description.trim() || null,
              content: vals.content,
              applicable_activities: vals.applicable_activities,
              show_on_club_profile: vals.show_on_club_profile,
              is_mandatory: vals.is_mandatory,
              requires_renewed_acceptance: vals.requires_renewed_acceptance,
              effective_date: toEffectiveDateIso(vals.effective_date),
              change_summary: vals.change_summary.trim() || null,
              version_label: vals.version_label.trim() || null,
            },
          });
        }
        await publishMutation.mutateAsync({ policyId: policy.id });
        showToast('Policy published to players.');
      } else {
        await archiveMutation.mutateAsync(policy.id);
        showToast('Policy archived.');
      }
      setConfirmState({ visible: false, mode: 'publish' });
    } catch (err: any) {
      setConfirmState({ visible: false, mode: 'publish' });
      showToast(extractPolicyApiError(err));
    }
  };

  const handleRestore = async () => {
    if (!policy) return;
    try {
      await restoreMutation.mutateAsync(policy.id);
      showToast('Restored policy as Draft.');
    } catch (err: any) {
      showToast(extractPolicyApiError(err));
    }
  };

  const handleDiscardDraft = async () => {
    if (!policy) return;
    try {
      await discardDraftMutation.mutateAsync(policy.id);
      showToast('Discarded draft changes.');
    } catch (err: any) {
      showToast(extractPolicyApiError(err));
    }
  };

  if (!permissions.canManagePolicies) {
    return (
      <Screen safeArea edges={['left', 'right']}>
        <AppHeader
          title="Policy Details"
          showBack
          fallbackRoute="/club-portal/club-policies"
        />
        <View style={styles.stateBox}>
          <ShieldAlert size={26} color="#B45309" />
          <AppText style={styles.stateTitle}>Access Restricted</AppText>
          <AppText style={styles.stateDesc}>
            Only authorized club staff can view policy management details.
          </AppText>
        </View>
      </Screen>
    );
  }

  const activeVer =
    policy?.latest_draft_version ||
    policy?.current_published_version ||
    policy?.latest_version ||
    null;
  const statusMeta = getPolicyStatusMeta(policy?.status);
  const canPublish = Boolean(
    policy &&
      (policy.status === 'draft' || policy.has_unpublished_draft) &&
      !policy.is_archived
  );

  return (
    <Screen safeArea edges={['left', 'right']}>
      <AppHeader
        title="Policy Details"
        showBack
        showMenu={false}
        fallbackRoute="/club-portal/club-policies"
        rightElement={
          policy ? (
            <TouchableOpacity
              style={styles.moreIconBtn}
              onPress={() => setActionSheetVisible(true)}
              accessibilityRole="button"
              accessibilityLabel="Policy actions"
            >
              <MoreVertical size={18} color={Colors.text.primary} />
            </TouchableOpacity>
          ) : undefined
        }
      />

      {isLoading ? (
        <View style={styles.loadingWrap}>
          <ActivityIndicator size="small" color={Colors.brand.primary} />
          <AppText style={styles.stateDesc}>Loading policy details...</AppText>
        </View>
      ) : !policy ? (
        <View style={styles.stateBox}>
          <AppText style={styles.stateTitle}>Policy Not Found</AppText>
          <AppText style={styles.stateDesc}>
            This policy could not be found or may have been removed.
          </AppText>
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={[
            styles.scrollContent,
            { paddingBottom: getBottomNavPadding(insets.bottom) + 28 },
          ]}
          refreshControl={
            <RefreshControl
              refreshing={isFetching && !isLoading}
              onRefresh={refetch}
              tintColor={Colors.brand.primary}
            />
          }
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.innerContainer}>
            {toastMsg ? (
              <View style={styles.toastBanner}>
                <CheckCircle2 size={15} color="#15803D" />
                <AppText style={styles.toastText}>{toastMsg}</AppText>
              </View>
            ) : null}

            {/* Management Action Bar — Strictly Separate from Policy Text */}
            <View style={styles.actionsCard}>
              {!policy.is_archived ? (
                <TouchableOpacity
                  style={styles.actionOutlineBtn}
                  onPress={handleEdit}
                  disabled={isMutating}
                >
                  <Edit3 size={14} color={Colors.text.primary} strokeWidth={2} />
                  <AppText style={styles.actionOutlineText}>
                    {policy.has_unpublished_draft ? 'Edit Draft' : 'Edit'}
                  </AppText>
                </TouchableOpacity>
              ) : null}

              {canPublish ? (
                <TouchableOpacity
                  style={styles.actionPrimaryBtn}
                  onPress={() =>
                    setConfirmState({ visible: true, mode: 'publish' })
                  }
                  disabled={isMutating}
                >
                  <Send size={13} color="#FFFFFF" strokeWidth={2.2} />
                  <AppText style={styles.actionPrimaryText}>
                    {policy.status === 'published' ? 'Publish Update' : 'Publish'}
                  </AppText>
                </TouchableOpacity>
              ) : null}

              <TouchableOpacity
                style={styles.actionOutlineBtn}
                onPress={() => setHistoryVisible(true)}
              >
                <History size={14} color={Colors.text.secondary} strokeWidth={2} />
                <AppText style={styles.actionOutlineText}>
                  History ({policy.version_count})
                </AppText>
              </TouchableOpacity>

              {!policy.is_archived ? (
                <TouchableOpacity
                  style={styles.actionOutlineBtn}
                  onPress={() =>
                    setConfirmState({ visible: true, mode: 'archive' })
                  }
                  disabled={isMutating}
                >
                  <Archive size={14} color="#64748B" strokeWidth={2} />
                  <AppText style={[styles.actionOutlineText, { color: '#64748B' }]}>
                    Archive
                  </AppText>
                </TouchableOpacity>
              ) : (
                <TouchableOpacity
                  style={styles.actionOutlineBtn}
                  onPress={handleRestore}
                  disabled={isMutating}
                >
                  <RotateCcw size={14} color={Colors.brand.primary} strokeWidth={2} />
                  <AppText
                    style={[styles.actionOutlineText, { color: Colors.brand.primary }]}
                  >
                    Restore to Draft
                  </AppText>
                </TouchableOpacity>
              )}
            </View>

            {/* Policy Header & Metadata Summary Card */}
            <View style={styles.metaCard}>
              <View style={styles.badgeLine}>
                <View style={[styles.statusBadge, { backgroundColor: statusMeta.bg }]}>
                  <AppText style={[styles.statusText, { color: statusMeta.text }]}>
                    {statusMeta.label}
                  </AppText>
                </View>
                {activeVer ? (
                  <View style={styles.verBadge}>
                    <AppText style={styles.verText}>
                      v{activeVer.version_label}
                    </AppText>
                  </View>
                ) : null}
                {policy.has_unpublished_draft && policy.status === 'published' ? (
                  <View style={styles.pendingDraftBadge}>
                    <AppText style={styles.pendingDraftText}>
                      Draft v{policy.latest_draft_version?.version_label || 'New'} staged
                    </AppText>
                  </View>
                ) : null}
              </View>

              <AppText style={styles.categoryLabel}>
                {activeVer?.category_label || policy.category_label}
              </AppText>

              <AppText style={styles.policyTitle}>
                {activeVer?.title || policy.title}
              </AppText>

              {(activeVer?.short_description || policy.short_description) ? (
                <AppText style={styles.policySubtitle}>
                  {activeVer?.short_description || policy.short_description}
                </AppText>
              ) : null}

              <View style={styles.infoDivider} />

              {/* Clean Key-Value Grid */}
              <View style={styles.kvGrid}>
                <View style={styles.kvItem}>
                  <View style={styles.kvLabelRow}>
                    <Calendar size={12} color={Colors.text.secondary} />
                    <AppText style={styles.kvLabel}>Effective Date</AppText>
                  </View>
                  <AppText style={styles.kvValue}>
                    {formatPolicyShortDate(activeVer?.effective_date)}
                  </AppText>
                </View>

                <View style={styles.kvItem}>
                  <View style={styles.kvLabelRow}>
                    <Clock size={12} color={Colors.text.secondary} />
                    <AppText style={styles.kvLabel}>Last Updated</AppText>
                  </View>
                  <AppText style={styles.kvValue}>
                    {formatPolicyShortDate(policy.updated_at)}
                  </AppText>
                </View>

                <View style={styles.kvItem}>
                  <View style={styles.kvLabelRow}>
                    <ShieldCheck size={12} color={Colors.text.secondary} />
                    <AppText style={styles.kvLabel}>Acceptance Rule</AppText>
                  </View>
                  <AppText style={styles.kvValue}>
                    {(activeVer?.is_mandatory ?? policy.is_mandatory)
                      ? activeVer?.requires_renewed_acceptance
                        ? 'Mandatory (Re-accept updates)'
                        : 'Mandatory (First time)'
                      : 'Informational only'}
                  </AppText>
                </View>

                <View style={styles.kvItem}>
                  <View style={styles.kvLabelRow}>
                    <Users size={12} color={Colors.text.secondary} />
                    <AppText style={styles.kvLabel}>Club Profile & Records</AppText>
                  </View>
                  <AppText style={styles.kvValue}>
                    {(activeVer?.show_on_club_profile ?? policy.show_on_club_profile)
                      ? 'Shown on profile'
                      : 'Hidden on profile'}{' '}
                    · {policy.acceptance_count} acceptance
                    {policy.acceptance_count === 1 ? '' : 's'}
                  </AppText>
                </View>
              </View>

              {(activeVer?.applicable_activities || policy.applicable_activities).length >
              0 ? (
                <View style={styles.subBlock}>
                  <AppText style={styles.subBlockLabel}>Applies To</AppText>
                  <AppText style={styles.subBlockText}>
                    {(
                      activeVer?.applicable_activities ||
                      policy.applicable_activities
                    )
                      .map(getActivityShortLabel)
                      .join(' · ')}
                  </AppText>
                </View>
              ) : null}

              {activeVer?.change_summary ? (
                <View style={styles.revisionBox}>
                  <AppText style={styles.revisionTitle}>Revision Notes</AppText>
                  <AppText style={styles.revisionBody}>
                    {activeVer.change_summary}
                  </AppText>
                </View>
              ) : null}
            </View>

            {/* Readable Document Content Section */}
            <View style={styles.documentCard}>
              <View style={styles.documentHeader}>
                <AppText style={styles.documentHeaderTitle}>Policy Terms</AppText>
                {policy.has_unpublished_draft && policy.status === 'published' ? (
                  <AppText style={styles.documentHeaderTag}>
                    Showing Draft v{policy.latest_draft_version?.version_label}
                  </AppText>
                ) : null}
              </View>
              <View style={styles.documentBody}>
                <LegalMarkdownBody content={activeVer?.content || ''} />
              </View>
            </View>
          </View>
        </ScrollView>
      )}

      {/* Contextual Action Sheet */}
      <PolicyActionMenuSheet
        visible={actionSheetVisible}
        policy={policy || null}
        isBusy={isMutating}
        onClose={() => setActionSheetVisible(false)}
        onView={() => {}}
        onEdit={() => handleEdit()}
        onPublish={() => setConfirmState({ visible: true, mode: 'publish' })}
        onHistory={() => setHistoryVisible(true)}
        onDiscardDraft={handleDiscardDraft}
        onArchive={() => setConfirmState({ visible: true, mode: 'archive' })}
        onRestore={handleRestore}
      />

      {/* Version History Modal */}
      <ClubPolicyVersionHistoryModal
        visible={historyVisible}
        policyTitle={policy?.title || 'Policy'}
        versions={policy?.versions || []}
        onClose={() => setHistoryVisible(false)}
        onInspectVersion={(ver) => {
          setHistoryVisible(false);
          setVersionReader(ver);
        }}
      />

      {/* Single Historical Version Reader */}
      <ClubPolicyReaderModal
        visible={Boolean(versionReader)}
        title={versionReader?.title || ''}
        categoryLabel={versionReader?.category_label}
        versionLabel={versionReader?.version_label}
        effectiveDate={versionReader?.effective_date}
        publishedAt={versionReader?.published_at}
        content={versionReader?.content || ''}
        applicableActivities={versionReader?.applicable_activities}
        isMandatory={versionReader?.is_mandatory}
        onClose={() => setVersionReader(null)}
      />

      {/* Desktop Modal Editor */}
      <ClubPolicyEditorModal
        visible={desktopEditorVisible}
        editingPolicy={policy || null}
        isSubmitting={updateMutation.isPending}
        serverError={desktopEditorError}
        onClose={() => setDesktopEditorVisible(false)}
        onSaveDraft={handleSaveDesktopDraft}
        onRequestPublish={(vals) => {
          setDesktopEditorVisible(false);
          setConfirmState({
            visible: true,
            mode: 'publish',
            pendingValues: vals,
          });
        }}
      />

      {/* Publish / Archive Confirmation */}
      <ClubPolicyConfirmModal
        visible={confirmState.visible}
        mode={confirmState.mode}
        policyTitle={
          confirmState.pendingValues?.title || policy?.title || 'Policy'
        }
        versionLabel={
          confirmState.pendingValues?.version_label ||
          activeVer?.version_label ||
          '1.0'
        }
        requiresRenewedAcceptance={
          confirmState.pendingValues?.requires_renewed_acceptance ??
          activeVer?.requires_renewed_acceptance
        }
        isLoading={isMutating}
        onCancel={() => setConfirmState({ visible: false, mode: 'publish' })}
        onConfirm={handleConfirmModal}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  moreIconBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#E1ECE6',
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  loadingWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  stateBox: {
    margin: 16,
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E1ECE6',
    padding: 24,
    alignItems: 'center',
    gap: 8,
  },
  stateTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: Colors.text.primary,
  },
  stateDesc: {
    fontSize: 13,
    color: Colors.text.secondary,
    textAlign: 'center',
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingTop: 16,
  },
  innerContainer: {
    width: '100%',
    maxWidth: 780,
    alignSelf: 'center',
    gap: 14,
  },
  toastBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: Radius.lg,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  toastText: {
    flex: 1,
    fontSize: 13,
    fontWeight: '600',
    color: '#166534',
  },
  actionsCard: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E1ECE6',
    padding: 12,
  },
  actionOutlineBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: '#DCE8E2',
    backgroundColor: '#F8FBFA',
  },
  actionOutlineText: {
    fontSize: 13,
    fontWeight: '600',
    color: Colors.text.primary,
  },
  actionPrimaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 9,
    backgroundColor: Colors.brand.primary,
  },
  actionPrimaryText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  metaCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E1ECE6',
    padding: 18,
    gap: 10,
    ...Shadows.sm,
  },
  badgeLine: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  statusBadge: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 6,
  },
  statusText: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  verBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    backgroundColor: '#F1F5F9',
  },
  verText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: '#334155',
  },
  pendingDraftBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    backgroundColor: '#FEF3C7',
  },
  pendingDraftText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#B45309',
  },
  categoryLabel: {
    fontSize: 12.5,
    fontWeight: '600',
    color: Colors.brand.primary,
  },
  policyTitle: {
    fontSize: 19,
    fontWeight: '700',
    color: Colors.text.primary,
    lineHeight: 25,
  },
  policySubtitle: {
    fontSize: 13.5,
    color: Colors.text.secondary,
    lineHeight: 19.5,
  },
  infoDivider: {
    height: 1,
    backgroundColor: '#EEF3F0',
    marginVertical: 2,
  },
  kvGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 14,
  },
  kvItem: {
    flexBasis: '46%',
    flexGrow: 1,
    minWidth: 140,
    gap: 3,
  },
  kvLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  kvLabel: {
    fontSize: 11.5,
    fontWeight: '500',
    color: Colors.text.secondary,
  },
  kvValue: {
    fontSize: 13.5,
    fontWeight: '600',
    color: Colors.text.primary,
    lineHeight: 18,
  },
  subBlock: {
    paddingTop: 6,
    gap: 3,
  },
  subBlockLabel: {
    fontSize: 11.5,
    fontWeight: '500',
    color: Colors.text.secondary,
  },
  subBlockText: {
    fontSize: 13,
    fontWeight: '500',
    color: Colors.text.primary,
    lineHeight: 19,
  },
  revisionBox: {
    marginTop: 4,
    backgroundColor: '#F6FAF8',
    borderWidth: 1,
    borderColor: '#E1ECE6',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 3,
  },
  revisionTitle: {
    fontSize: 11.5,
    fontWeight: '600',
    color: Colors.text.secondary,
  },
  revisionBody: {
    fontSize: 13,
    color: Colors.text.primary,
    lineHeight: 18.5,
  },
  documentCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E1ECE6',
    overflow: 'hidden',
    ...Shadows.sm,
  },
  documentHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 18,
    paddingVertical: 13,
    backgroundColor: '#F8FBFA',
    borderBottomWidth: 1,
    borderBottomColor: '#EEF3F0',
  },
  documentHeaderTitle: {
    fontSize: 14.5,
    fontWeight: '700',
    color: Colors.text.primary,
  },
  documentHeaderTag: {
    fontSize: 11.5,
    fontWeight: '600',
    color: '#B45309',
  },
  documentBody: {
    padding: 18,
  },
});
