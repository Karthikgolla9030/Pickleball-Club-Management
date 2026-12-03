/**
 * Club Portal — Club Policies Management Screen
 *
 * Route: /club-portal/club-policies (linked from Club Settings -> Club Policies and AppDrawer)
 * Separate from Profile -> Support & Legal (which remains global platform legal documents).
 *
 * Features:
 * - Clean Header ("Club Policies", subtitle, "+ Add Policy" primary button)
 * - Status tabs: All, Published, Drafts, Archived + live search + category filter
 * - Structured cards with Status pill, Category chip, Version pill, Mandatory/Informational badge,
 *   Applicable Activities tags, Effective/Updated date, and inline action buttons
 * - Add/Edit Policy modal (live Markdown Preview via LegalMarkdownBody, Save Draft, Publish)
 * - Publish & Archive confirmation modals, Version History viewer, and Discard Draft action
 */

import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  RefreshControl,
  ScrollView,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Archive,
  ArrowLeft,
  CheckCircle2,
  Clock,
  Edit3,
  Eye,
  History,
  Plus,
  RotateCcw,
  ScrollText,
  Search,
  Send,
  ShieldAlert,
  Trash2,
  X,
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
import {
  useArchiveClubPolicy,
  useClubPolicies,
  useClubPolicyDetail,
  useCreateClubPolicy,
  useDiscardClubPolicyDraft,
  usePublishClubPolicy,
  useRestoreClubPolicy,
  useUpdateClubPolicy,
} from '@/hooks/useClubPolicies';
import { useActiveClub, usePermission } from '@/hooks';
import {
  CLUB_POLICY_ACTIVITY_OPTIONS,
  CLUB_POLICY_CATEGORY_OPTIONS,
  type ClubPolicyItem,
  type ClubPolicyVersionItem,
} from '@/services/api/clubPolicies';
import { Colors, Radius, Shadows, Spacing, getBottomNavPadding } from '@/theme';

type StatusTabKey = 'all' | 'published' | 'draft' | 'archived';

const STATUS_TABS: ReadonlyArray<{ key: StatusTabKey; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'published', label: 'Published' },
  { key: 'draft', label: 'Drafts' },
  { key: 'archived', label: 'Archived' },
];

function formatShortDate(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function getActivityShortLabel(key: string): string {
  return CLUB_POLICY_ACTIVITY_OPTIONS.find((a) => a.key === key)?.shortLabel || key;
}

function extractApiErrorMessage(err: any): string {
  const detail = err?.response?.data?.detail;
  if (typeof detail === 'string') return detail;
  if (Array.isArray(detail) && detail.length > 0 && detail[0]?.msg) {
    return String(detail[0].msg);
  }
  return err?.message || 'Operation failed. Please try again.';
}

export default function ClubPoliciesScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { clubId } = useActiveClub();
  const permissions = usePermission();

  const [statusTab, setStatusTab] = useState<StatusTabKey>('all');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Modal state
  const [editorVisible, setEditorVisible] = useState(false);
  const [editingPolicy, setEditingPolicy] = useState<ClubPolicyItem | null>(null);
  const [editorError, setEditorError] = useState<string | null>(null);

  const [readerState, setReaderState] = useState<{
    visible: boolean;
    title: string;
    categoryLabel?: string;
    versionLabel?: string;
    effectiveDate?: string | null;
    publishedAt?: string | null;
    content: string;
    applicableActivities?: string[];
    isMandatory?: boolean;
  }>({ visible: false, title: '', content: '' });

  const [historyPolicyId, setHistoryPolicyId] = useState<string | null>(null);

  const [confirmState, setConfirmState] = useState<{
    visible: boolean;
    mode: 'publish' | 'archive';
    policy: ClubPolicyItem | null;
    pendingFormValues?: ClubPolicyFormValues;
  }>({ visible: false, mode: 'publish', policy: null });

  const [feedbackMessage, setFeedbackMessage] = useState<string | null>(null);

  const {
    data: policiesData,
    isLoading,
    isFetching,
    refetch,
  } = useClubPolicies(clubId);

  const { data: historyDetail } = useClubPolicyDetail(clubId, historyPolicyId);

  const createMutation = useCreateClubPolicy(clubId || '');
  const updateMutation = useUpdateClubPolicy(clubId || '');
  const publishMutation = usePublishClubPolicy(clubId || '');
  const archiveMutation = useArchiveClubPolicy(clubId || '');
  const restoreMutation = useRestoreClubPolicy(clubId || '');
  const discardDraftMutation = useDiscardClubPolicyDraft(clubId || '');

  const allPolicies = useMemo(() => policiesData?.items || [], [policiesData]);

  const counts = useMemo(() => {
    let published = 0;
    let draft = 0;
    let archived = 0;
    for (const p of allPolicies) {
      if (p.status === 'published') published += 1;
      else if (p.status === 'draft') draft += 1;
      else if (p.status === 'archived') archived += 1;
    }
    return { all: allPolicies.length, published, draft, archived };
  }, [allPolicies]);

  const filteredPolicies = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allPolicies.filter((p) => {
      if (statusTab !== 'all' && p.status !== statusTab) return false;
      if (selectedCategory !== 'all' && p.category !== selectedCategory) return false;
      if (q) {
        const hay = `${p.title} ${p.short_description || ''} ${p.category_label}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allPolicies, statusTab, selectedCategory, searchQuery]);

  const isMutating =
    createMutation.isPending ||
    updateMutation.isPending ||
    publishMutation.isPending ||
    archiveMutation.isPending ||
    restoreMutation.isPending ||
    discardDraftMutation.isPending;

  const showToast = (msg: string) => {
    setFeedbackMessage(msg);
    setTimeout(() => {
      setFeedbackMessage((curr) => (curr === msg ? null : curr));
    }, 3600);
  };

  const openCreateModal = () => {
    setEditingPolicy(null);
    setEditorError(null);
    setEditorVisible(true);
  };

  const openEditModal = (policy: ClubPolicyItem) => {
    setEditingPolicy(policy);
    setEditorError(null);
    setEditorVisible(true);
  };

  const handleOpenPreview = (policy: ClubPolicyItem) => {
    const ver =
      policy.latest_draft_version ||
      policy.current_published_version ||
      policy.latest_version;
    setReaderState({
      visible: true,
      title: ver?.title || policy.title,
      categoryLabel: ver?.category_label || policy.category_label,
      versionLabel: ver?.version_label || '1.0',
      effectiveDate: ver?.effective_date,
      publishedAt: ver?.published_at,
      content: ver?.content || '',
      applicableActivities: ver?.applicable_activities || policy.applicable_activities,
      isMandatory: ver?.is_mandatory ?? policy.is_mandatory,
    });
  };

  const handleInspectVersion = (ver: ClubPolicyVersionItem) => {
    setHistoryPolicyId(null);
    setReaderState({
      visible: true,
      title: ver.title,
      categoryLabel: ver.category_label,
      versionLabel: ver.version_label,
      effectiveDate: ver.effective_date,
      publishedAt: ver.published_at,
      content: ver.content,
      applicableActivities: ver.applicable_activities,
      isMandatory: ver.is_mandatory,
    });
  };

  const toEffectiveDateIso = (dateStr: string): string | null => {
    const trimmed = dateStr.trim();
    if (!trimmed) return null;
    return `${trimmed}T00:00:00Z`;
  };

  const handleSaveDraft = async (values: ClubPolicyFormValues) => {
    setEditorError(null);
    try {
      if (!editingPolicy) {
        await createMutation.mutateAsync({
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
          publish_immediately: false,
        });
        showToast(`Saved "${values.title.trim()}" as Draft.`);
      } else {
        await updateMutation.mutateAsync({
          policyId: editingPolicy.id,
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
        showToast(`Saved Draft update for "${values.title.trim()}".`);
      }
      setEditorVisible(false);
    } catch (err: any) {
      setEditorError(extractApiErrorMessage(err));
    }
  };

  const handleRequestPublishFromEditor = (values: ClubPolicyFormValues) => {
    setEditorVisible(false);
    setConfirmState({
      visible: true,
      mode: 'publish',
      policy: editingPolicy,
      pendingFormValues: values,
    });
  };

  const handleRequestPublishCard = (policy: ClubPolicyItem) => {
    setConfirmState({
      visible: true,
      mode: 'publish',
      policy,
    });
  };

  const handleRequestArchiveCard = (policy: ClubPolicyItem) => {
    setConfirmState({
      visible: true,
      mode: 'archive',
      policy,
    });
  };

  const handleConfirmAction = async () => {
    const { mode, policy, pendingFormValues } = confirmState;
    try {
      if (mode === 'publish') {
        if (pendingFormValues) {
          if (!policy) {
            await createMutation.mutateAsync({
              category: pendingFormValues.category,
              custom_category_name:
                pendingFormValues.category === 'custom'
                  ? pendingFormValues.custom_category_name
                  : null,
              title: pendingFormValues.title.trim(),
              short_description:
                pendingFormValues.short_description.trim() || null,
              content: pendingFormValues.content,
              applicable_activities: pendingFormValues.applicable_activities,
              show_on_club_profile: pendingFormValues.show_on_club_profile,
              is_mandatory: pendingFormValues.is_mandatory,
              requires_renewed_acceptance:
                pendingFormValues.requires_renewed_acceptance,
              effective_date: toEffectiveDateIso(
                pendingFormValues.effective_date
              ),
              change_summary: pendingFormValues.change_summary.trim() || null,
              version_label: pendingFormValues.version_label.trim() || null,
              publish_immediately: true,
            });
          } else {
            await updateMutation.mutateAsync({
              policyId: policy.id,
              payload: {
                category: pendingFormValues.category,
                custom_category_name:
                  pendingFormValues.category === 'custom'
                    ? pendingFormValues.custom_category_name
                    : null,
                title: pendingFormValues.title.trim(),
                short_description:
                  pendingFormValues.short_description.trim() || null,
                content: pendingFormValues.content,
                applicable_activities: pendingFormValues.applicable_activities,
                show_on_club_profile: pendingFormValues.show_on_club_profile,
                is_mandatory: pendingFormValues.is_mandatory,
                requires_renewed_acceptance:
                  pendingFormValues.requires_renewed_acceptance,
                effective_date: toEffectiveDateIso(
                  pendingFormValues.effective_date
                ),
                change_summary:
                  pendingFormValues.change_summary.trim() || null,
                version_label: pendingFormValues.version_label.trim() || null,
              },
            });
            await publishMutation.mutateAsync({ policyId: policy.id });
          }
          showToast(`Published "${pendingFormValues.title.trim()}" to players.`);
        } else if (policy) {
          await publishMutation.mutateAsync({ policyId: policy.id });
          showToast(`Published "${policy.title}" to players.`);
        }
      } else if (mode === 'archive' && policy) {
        await archiveMutation.mutateAsync(policy.id);
        showToast(`Archived "${policy.title}".`);
      }
      setConfirmState({ visible: false, mode: 'publish', policy: null });
    } catch (err: any) {
      setConfirmState({ visible: false, mode: 'publish', policy: null });
      showToast(extractApiErrorMessage(err));
    }
  };

  const handleRestorePolicy = async (policy: ClubPolicyItem) => {
    try {
      await restoreMutation.mutateAsync(policy.id);
      showToast(`Restored "${policy.title}" as Draft.`);
    } catch (err: any) {
      showToast(extractApiErrorMessage(err));
    }
  };

  const handleDiscardDraft = async (policy: ClubPolicyItem) => {
    try {
      await discardDraftMutation.mutateAsync(policy.id);
      showToast(`Discarded draft changes for "${policy.title}".`);
    } catch (err: any) {
      showToast(extractApiErrorMessage(err));
    }
  };

  if (!permissions.canManagePolicies) {
    return (
      <Screen safeArea edges={['left', 'right']}>
        <AppHeader
          title="Club Policies"
          showBack
          fallbackRoute="/club-portal/settings"
        />
        <View style={styles.emptyBox}>
          <ShieldAlert size={28} color="#B45309" />
          <AppText style={styles.emptyTitle}>Policy Access Restricted</AppText>
          <AppText style={styles.emptySubtitle}>
            Only the Club Owner or staff members granted the Club Policies permission can manage club policies.
          </AppText>
        </View>
      </Screen>
    );
  }

  return (
    <Screen safeArea edges={['left', 'right']}>
      <AppHeader
        title="Club Policies"
        showBack
        showMenu={false}
        fallbackRoute="/club-portal/settings"
      />

      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: getBottomNavPadding(insets.bottom) + 32 },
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
          {/* Page Header Banner (Clean & Compact) */}
          <View style={styles.headerCard}>
            <TouchableOpacity
              style={styles.backToSettingsRow}
              onPress={() => router.push('/club-portal/settings' as any)}
              activeOpacity={0.7}
            >
              <ArrowLeft size={14} color={Colors.brand.primary} strokeWidth={2.2} />
              <AppText style={styles.backToSettingsText}>Club Settings</AppText>
            </TouchableOpacity>

            <View style={styles.headerMainRow}>
              <View style={styles.headerTextCol}>
                <AppText style={styles.pageTitle}>Club Policies</AppText>
                <AppText style={styles.pageDescription}>
                  Manage the rules and policies that apply to players participating in your club.
                </AppText>
              </View>
              <TouchableOpacity
                style={styles.addPolicyBtn}
                onPress={openCreateModal}
                activeOpacity={0.85}
                accessibilityRole="button"
                accessibilityLabel="Add Policy"
              >
                <Plus size={16} color="#FFFFFF" strokeWidth={2.4} />
                <AppText style={styles.addPolicyBtnText}>Add Policy</AppText>
              </TouchableOpacity>
            </View>
          </View>

          {feedbackMessage ? (
            <View style={styles.toastBanner}>
              <CheckCircle2 size={15} color="#15803D" />
              <AppText style={styles.toastText}>{feedbackMessage}</AppText>
            </View>
          ) : null}

          {/* Filters & Search Toolbar */}
          <View style={styles.toolbarCard}>
            <View style={styles.searchBox}>
              <Search size={16} color="#647570" />
              <TextInput
                style={styles.searchInput}
                value={searchQuery}
                onChangeText={setSearchQuery}
                placeholder="Search policies by title or category..."
                placeholderTextColor="#94A3B8"
              />
              {searchQuery ? (
                <TouchableOpacity onPress={() => setSearchQuery('')}>
                  <X size={15} color="#647570" />
                </TouchableOpacity>
              ) : null}
            </View>

            {/* Status Tabs */}
            <View style={styles.statusTabsRow}>
              {STATUS_TABS.map((tab) => {
                const active = statusTab === tab.key;
                const count = counts[tab.key];
                return (
                  <TouchableOpacity
                    key={tab.key}
                    style={[styles.statusTabBtn, active && styles.statusTabBtnActive]}
                    onPress={() => setStatusTab(tab.key)}
                  >
                    <AppText
                      style={[
                        styles.statusTabText,
                        active && styles.statusTabTextActive,
                      ]}
                    >
                      {tab.label} ({count})
                    </AppText>
                  </TouchableOpacity>
                );
              })}
            </View>

            {/* Category Filter Chips */}
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.categoryScroll}
            >
              <TouchableOpacity
                style={[
                  styles.catChip,
                  selectedCategory === 'all' && styles.catChipActive,
                ]}
                onPress={() => setSelectedCategory('all')}
              >
                <AppText
                  style={[
                    styles.catChipText,
                    selectedCategory === 'all' && styles.catChipTextActive,
                  ]}
                >
                  All Categories
                </AppText>
              </TouchableOpacity>
              {CLUB_POLICY_CATEGORY_OPTIONS.map((cat) => {
                const active = selectedCategory === cat.key;
                return (
                  <TouchableOpacity
                    key={cat.key}
                    style={[styles.catChip, active && styles.catChipActive]}
                    onPress={() => setSelectedCategory(cat.key)}
                  >
                    <AppText
                      style={[styles.catChipText, active && styles.catChipTextActive]}
                    >
                      {cat.label}
                    </AppText>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>

          {/* Policy List */}
          {isLoading ? (
            <View style={styles.loadingCard}>
              <ActivityIndicator size="small" color={Colors.brand.primary} />
              <AppText style={styles.loadingText}>Loading club policies...</AppText>
            </View>
          ) : filteredPolicies.length === 0 ? (
            <View style={styles.emptyBox}>
              <View style={styles.emptyIconCircle}>
                <ScrollText size={22} color={Colors.brand.primary} strokeWidth={1.9} />
              </View>
              <AppText style={styles.emptyTitle}>
                {allPolicies.length === 0
                  ? 'No club policies created yet'
                  : 'No matching policies found'}
              </AppText>
              <AppText style={styles.emptySubtitle}>
                {allPolicies.length === 0
                  ? 'Publish booking, cancellation, refund, or safety policies so players review and accept them clearly.'
                  : 'Adjust your status tab, category filter, or search query.'}
              </AppText>
              {allPolicies.length === 0 ? (
                <TouchableOpacity
                  style={styles.emptyAddBtn}
                  onPress={openCreateModal}
                >
                  <Plus size={15} color="#FFFFFF" />
                  <AppText style={styles.emptyAddBtnText}>Create First Policy</AppText>
                </TouchableOpacity>
              ) : null}
            </View>
          ) : (
            <View style={styles.listStack}>
              {filteredPolicies.map((policy) => {
                const displayVer =
                  policy.current_published_version ||
                  policy.latest_draft_version ||
                  policy.latest_version;
                const statusColors =
                  policy.status === 'published'
                    ? { bg: '#DCFCE7', text: '#15803D', label: 'Published' }
                    : policy.status === 'draft'
                      ? { bg: '#FEF3C7', text: '#B45309', label: 'Draft' }
                      : { bg: '#F1F5F9', text: '#64748B', label: 'Archived' };

                return (
                  <View key={policy.id} style={styles.policyCard}>
                    {/* Top Row: Badges */}
                    <View style={styles.cardBadgesRow}>
                      <View
                        style={[
                          styles.statusBadge,
                          { backgroundColor: statusColors.bg },
                        ]}
                      >
                        <AppText
                          style={[styles.statusBadgeText, { color: statusColors.text }]}
                        >
                          {statusColors.label}
                        </AppText>
                      </View>

                      <View style={styles.catBadge}>
                        <AppText style={styles.catBadgeText}>
                          {policy.category_label}
                        </AppText>
                      </View>

                      {displayVer ? (
                        <View style={styles.verBadge}>
                          <AppText style={styles.verBadgeText}>
                            v{displayVer.version_label}
                          </AppText>
                        </View>
                      ) : null}

                      {policy.has_unpublished_draft &&
                      policy.status === 'published' ? (
                        <View style={styles.draftPendingBadge}>
                          <AppText style={styles.draftPendingText}>
                            Unpublished Draft v
                            {policy.latest_draft_version?.version_label || 'New'}
                          </AppText>
                        </View>
                      ) : null}

                      <View
                        style={[
                          styles.reqPill,
                          policy.is_mandatory
                            ? styles.reqPillMand
                            : styles.reqPillInfo,
                        ]}
                      >
                        <AppText
                          style={[
                            styles.reqPillText,
                            policy.is_mandatory
                              ? styles.reqPillTextMand
                              : styles.reqPillTextInfo,
                          ]}
                        >
                          {policy.is_mandatory
                            ? 'Mandatory Acceptance'
                            : 'Informational'}
                        </AppText>
                      </View>
                    </View>

                    {/* Title & Summary */}
                    <AppText style={styles.policyTitle}>{policy.title}</AppText>
                    {policy.short_description ? (
                      <AppText style={styles.policyDesc}>
                        {policy.short_description}
                      </AppText>
                    ) : null}

                    {/* Applicable Activities */}
                    <View style={styles.activitiesRow}>
                      {policy.applicable_activities.map((act) => (
                        <View key={act} style={styles.actChip}>
                          <AppText style={styles.actChipText}>
                            {getActivityShortLabel(act)}
                          </AppText>
                        </View>
                      ))}
                      {policy.show_on_club_profile ? (
                        <View style={styles.profileTag}>
                          <AppText style={styles.profileTagText}>
                            Club Profile
                          </AppText>
                        </View>
                      ) : null}
                    </View>

                    {/* Metadata Row */}
                    <View style={styles.metaFooterRow}>
                      <View style={styles.metaItem}>
                        <Clock size={12} color="#647570" />
                        <AppText style={styles.metaText}>
                          Updated {formatShortDate(policy.updated_at)}
                        </AppText>
                      </View>
                      {displayVer?.effective_date ? (
                        <AppText style={styles.metaText}>
                          • Effective {formatShortDate(displayVer.effective_date)}
                        </AppText>
                      ) : null}
                      <AppText style={styles.metaText}>
                        • {policy.acceptance_count} acceptance
                        {policy.acceptance_count === 1 ? '' : 's'}
                      </AppText>
                    </View>

                    {/* Action Bar */}
                    <View style={styles.cardActionsRow}>
                      <TouchableOpacity
                        style={styles.actionBtn}
                        onPress={() => handleOpenPreview(policy)}
                      >
                        <Eye size={13} color="#1E332C" />
                        <AppText style={styles.actionBtnText}>Preview</AppText>
                      </TouchableOpacity>

                      {!policy.is_archived ? (
                        <TouchableOpacity
                          style={styles.actionBtn}
                          onPress={() => openEditModal(policy)}
                        >
                          <Edit3 size={13} color="#1E332C" />
                          <AppText style={styles.actionBtnText}>
                            {policy.has_unpublished_draft ? 'Edit Draft' : 'Edit'}
                          </AppText>
                        </TouchableOpacity>
                      ) : null}

                      <TouchableOpacity
                        style={styles.actionBtn}
                        onPress={() => setHistoryPolicyId(policy.id)}
                      >
                        <History size={13} color="#1E332C" />
                        <AppText style={styles.actionBtnText}>
                          Versions ({policy.version_count})
                        </AppText>
                      </TouchableOpacity>

                      {(policy.status === 'draft' ||
                        policy.has_unpublished_draft) &&
                      !policy.is_archived ? (
                        <TouchableOpacity
                          style={styles.publishActionBtn}
                          onPress={() => handleRequestPublishCard(policy)}
                          disabled={isMutating}
                        >
                          <Send size={13} color="#FFFFFF" />
                          <AppText style={styles.publishActionText}>
                            {policy.status === 'published'
                              ? 'Publish Update'
                              : 'Publish'}
                          </AppText>
                        </TouchableOpacity>
                      ) : null}

                      {policy.has_unpublished_draft &&
                      policy.status === 'published' &&
                      !policy.is_archived ? (
                        <TouchableOpacity
                          style={styles.discardBtn}
                          onPress={() => handleDiscardDraft(policy)}
                          disabled={isMutating}
                        >
                          <Trash2 size={13} color="#B91C1C" />
                          <AppText style={styles.discardBtnText}>
                            Discard Draft
                          </AppText>
                        </TouchableOpacity>
                      ) : null}

                      {!policy.is_archived ? (
                        <TouchableOpacity
                          style={styles.archiveBtn}
                          onPress={() => handleRequestArchiveCard(policy)}
                          disabled={isMutating}
                        >
                          <Archive size={13} color="#64748B" />
                          <AppText style={styles.archiveBtnText}>Archive</AppText>
                        </TouchableOpacity>
                      ) : (
                        <TouchableOpacity
                          style={styles.restoreBtn}
                          onPress={() => handleRestorePolicy(policy)}
                          disabled={isMutating}
                        >
                          <RotateCcw size={13} color="#18794E" />
                          <AppText style={styles.restoreBtnText}>
                            Restore to Draft
                          </AppText>
                        </TouchableOpacity>
                      )}
                    </View>
                  </View>
                );
              })}
            </View>
          )}
        </View>
      </ScrollView>

      {/* Add / Edit Policy Modal */}
      <ClubPolicyEditorModal
        visible={editorVisible}
        editingPolicy={editingPolicy}
        isSubmitting={createMutation.isPending || updateMutation.isPending}
        serverError={editorError}
        onClose={() => setEditorVisible(false)}
        onSaveDraft={handleSaveDraft}
        onRequestPublish={handleRequestPublishFromEditor}
      />

      {/* Preview / Read Modal */}
      <ClubPolicyReaderModal
        visible={readerState.visible}
        title={readerState.title}
        categoryLabel={readerState.categoryLabel}
        versionLabel={readerState.versionLabel}
        effectiveDate={readerState.effectiveDate}
        publishedAt={readerState.publishedAt}
        content={readerState.content}
        applicableActivities={readerState.applicableActivities}
        isMandatory={readerState.isMandatory}
        onClose={() => setReaderState((p) => ({ ...p, visible: false }))}
      />

      {/* Version History Modal */}
      <ClubPolicyVersionHistoryModal
        visible={Boolean(historyPolicyId)}
        policyTitle={historyDetail?.title || 'Policy'}
        versions={historyDetail?.versions || []}
        onClose={() => setHistoryPolicyId(null)}
        onInspectVersion={handleInspectVersion}
      />

      {/* Publish / Archive Confirmation Modal */}
      <ClubPolicyConfirmModal
        visible={confirmState.visible}
        mode={confirmState.mode}
        policyTitle={
          confirmState.pendingFormValues?.title ||
          confirmState.policy?.title ||
          'Policy'
        }
        versionLabel={
          confirmState.pendingFormValues?.version_label ||
          confirmState.policy?.latest_draft_version?.version_label ||
          '1.0'
        }
        requiresRenewedAcceptance={
          confirmState.pendingFormValues?.requires_renewed_acceptance ??
          confirmState.policy?.latest_draft_version?.requires_renewed_acceptance
        }
        isLoading={
          createMutation.isPending ||
          updateMutation.isPending ||
          publishMutation.isPending ||
          archiveMutation.isPending
        }
        onCancel={() =>
          setConfirmState({ visible: false, mode: 'publish', policy: null })
        }
        onConfirm={handleConfirmAction}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  scrollContent: {
    paddingHorizontal: Spacing[4],
    paddingTop: Spacing[4],
  },
  innerContainer: {
    width: '100%',
    maxWidth: 820,
    alignSelf: 'center',
    gap: 12,
  },
  headerCard: {
    backgroundColor: Colors.surface.default,
    borderRadius: Radius.xl,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    padding: 16,
    gap: 8,
    ...Shadows.sm,
  },
  backToSettingsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 5,
  },
  backToSettingsText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: Colors.brand.primary,
  },
  headerMainRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    flexWrap: 'wrap',
    gap: 12,
  },
  headerTextCol: {
    flex: 1,
    minWidth: 220,
    gap: 3,
  },
  pageTitle: {
    fontSize: 20,
    fontWeight: '700',
    color: '#0F241E',
  },
  pageDescription: {
    fontSize: 13,
    lineHeight: 19,
    color: '#5B6D67',
  },
  addPolicyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: Colors.brand.primary,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: Radius.lg,
  },
  addPolicyBtnText: {
    fontSize: 13.5,
    fontWeight: '700',
    color: '#FFFFFF',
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
  toolbarCard: {
    backgroundColor: Colors.surface.default,
    borderRadius: Radius.xl,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    padding: 12,
    gap: 10,
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#F6FAF8',
    borderWidth: 1,
    borderColor: '#DCE8E2',
    borderRadius: Radius.lg,
    paddingHorizontal: 12,
    height: 40,
  },
  searchInput: {
    flex: 1,
    fontSize: 13.5,
    color: '#0F241E',
  },
  statusTabsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  statusTabBtn: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#F3F7F5',
    borderWidth: 1,
    borderColor: '#E0EBE5',
  },
  statusTabBtnActive: {
    backgroundColor: '#E7F5EE',
    borderColor: '#18794E',
  },
  statusTabText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: '#5B6D67',
  },
  statusTabTextActive: {
    color: '#13603E',
  },
  categoryScroll: {
    gap: 6,
    paddingRight: 8,
  },
  catChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 7,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#DCE8E2',
  },
  catChipActive: {
    backgroundColor: '#18794E',
    borderColor: '#18794E',
  },
  catChipText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: '#475953',
  },
  catChipTextActive: {
    color: '#FFFFFF',
  },
  loadingCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: Radius.xl,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    padding: 28,
    alignItems: 'center',
    gap: 8,
  },
  loadingText: {
    fontSize: 13,
    color: '#5B6D67',
  },
  emptyBox: {
    backgroundColor: '#FFFFFF',
    borderRadius: Radius.xl,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    padding: 28,
    alignItems: 'center',
    gap: 8,
  },
  emptyIconCircle: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: '#E7F5EE',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  emptyTitle: {
    fontSize: 15.5,
    fontWeight: '700',
    color: '#0F241E',
    textAlign: 'center',
  },
  emptySubtitle: {
    fontSize: 13,
    lineHeight: 19,
    color: '#5B6D67',
    textAlign: 'center',
    maxWidth: 420,
  },
  emptyAddBtn: {
    marginTop: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: Colors.brand.primary,
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: Radius.lg,
  },
  emptyAddBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  listStack: {
    gap: 10,
  },
  policyCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: Radius.xl,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    padding: 15,
    gap: 8,
    ...Shadows.sm,
  },
  cardBadgesRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
  },
  statusBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  statusBadgeText: {
    fontSize: 11,
    fontWeight: '700',
  },
  catBadge: {
    backgroundColor: '#F0F7F4',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  catBadgeText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#176F5B',
  },
  verBadge: {
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
  },
  verBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#334155',
  },
  draftPendingBadge: {
    backgroundColor: '#FEF3C7',
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
  },
  draftPendingText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#B45309',
  },
  reqPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  reqPillMand: {
    backgroundColor: '#FFF7ED',
  },
  reqPillInfo: {
    backgroundColor: '#EFF6FF',
  },
  reqPillText: {
    fontSize: 11,
    fontWeight: '600',
  },
  reqPillTextMand: {
    color: '#C2410C',
  },
  reqPillTextInfo: {
    color: '#1D4ED8',
  },
  policyTitle: {
    fontSize: 15.5,
    fontWeight: '700',
    color: '#0F241E',
  },
  policyDesc: {
    fontSize: 13,
    lineHeight: 18,
    color: '#5B6D67',
  },
  activitiesRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 5,
  },
  actChip: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 5,
    backgroundColor: '#F7FAF8',
    borderWidth: 1,
    borderColor: '#E1EBE6',
  },
  actChipText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#2F4840',
  },
  profileTag: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 5,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#BBF7D0',
  },
  profileTagText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#15803D',
  },
  metaFooterRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
  },
  metaItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  metaText: {
    fontSize: 11.5,
    color: '#647570',
  },
  cardActionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 7,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#EDF3F0',
  },
  actionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 7,
    backgroundColor: '#F5F9F7',
    borderWidth: 1,
    borderColor: '#D7E3DC',
  },
  actionBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#1E332C',
  },
  publishActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 7,
    backgroundColor: '#18794E',
  },
  publishActionText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  discardBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 7,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
  },
  discardBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#B91C1C',
  },
  archiveBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 7,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  archiveBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#64748B',
  },
  restoreBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 7,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
  },
  restoreBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#18794E',
  },
});
