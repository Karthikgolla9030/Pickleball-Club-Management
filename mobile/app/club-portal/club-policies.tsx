/**
 * Club Portal — Club Policies Management Screen
 *
 * Route: /club-portal/club-policies
 * Clean, spacious facility-management list experience featuring:
 * - Compact introductory header with Add Policy CTA & live summary counts
 * - Unified Search & Filters bar (shared SearchInput, single-line Status tabs with counts, compact Category selector)
 * - Clean, uncluttered policy cards with contextual ••• action menu (PolicyActionMenuSheet)
 * - Contextual empty states for every filter & status combination
 * - Mobile full-screen editor navigation (/club-portal/club-policy-editor) & Desktop modal editor
 * - Dedicated policy details view (/club-portal/club-policy-details)
 */

import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  RefreshControl,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  CheckCircle2,
  Clock,
  MoreVertical,
  Plus,
  ScrollText,
  ShieldAlert,
  Tag,
} from 'lucide-react-native';

import {
  AppHeader,
  AppText,
  Screen,
  SearchInput,
  SelectPickerInput,
  SelectPickerOption,
} from '@/components';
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
import { useActiveClub, usePermission } from '@/hooks';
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
import {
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

export default function ClubPoliciesScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();
  const isDesktop = windowWidth >= 768;
  const wrapStatusTabs = windowWidth < 365;

  const { clubId } = useActiveClub();
  const permissions = usePermission();

  const [statusTab, setStatusTab] = useState<StatusTabKey>('all');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Desktop Editor Modal state (mobile uses dedicated full-screen route)
  const [editorVisible, setEditorVisible] = useState(false);
  const [editingPolicy, setEditingPolicy] = useState<ClubPolicyItem | null>(null);
  const [editorError, setEditorError] = useState<string | null>(null);

  // Contextual Menu, History & Reader states
  const [menuPolicy, setMenuPolicy] = useState<ClubPolicyItem | null>(null);
  const [historyPolicyId, setHistoryPolicyId] = useState<string | null>(null);
  const [historyReader, setHistoryReader] = useState<ClubPolicyVersionItem | null>(null);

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

  const categoryFilterOptions = useMemo<SelectPickerOption[]>(
    () => [
      {
        value: 'all',
        label: 'All Categories',
        subtitle: `Show policies across all categories (${allPolicies.length})`,
      },
      ...CLUB_POLICY_CATEGORY_OPTIONS.map((c) => {
        const countInCat = allPolicies.filter((p) => p.category === c.key).length;
        return {
          value: c.key,
          label: c.label,
          badge: countInCat > 0 ? String(countInCat) : undefined,
        };
      }),
    ],
    [allPolicies]
  );

  const selectedCategoryLabel =
    CLUB_POLICY_CATEGORY_OPTIONS.find((c) => c.key === selectedCategory)?.label ||
    'Selected category';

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

  const openCreatePolicy = () => {
    if (isDesktop) {
      setEditingPolicy(null);
      setEditorError(null);
      setEditorVisible(true);
    } else {
      router.push('/club-portal/club-policy-editor' as any);
    }
  };

  const openEditPolicy = (policy: ClubPolicyItem) => {
    if (isDesktop) {
      setEditingPolicy(policy);
      setEditorError(null);
      setEditorVisible(true);
    } else {
      router.push(`/club-portal/club-policy-editor?policyId=${policy.id}` as any);
    }
  };

  const openPolicyDetails = (policy: ClubPolicyItem) => {
    router.push(`/club-portal/club-policy-details?policyId=${policy.id}` as any);
  };

  const handleSaveDesktopDraft = async (values: ClubPolicyFormValues) => {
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
      setEditorError(extractPolicyApiError(err));
    }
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
      showToast(extractPolicyApiError(err));
    }
  };

  const handleRestorePolicy = async (policy: ClubPolicyItem) => {
    try {
      await restoreMutation.mutateAsync(policy.id);
      showToast(`Restored "${policy.title}" as Draft.`);
    } catch (err: any) {
      showToast(extractPolicyApiError(err));
    }
  };

  const handleDiscardDraft = async (policy: ClubPolicyItem) => {
    try {
      await discardDraftMutation.mutateAsync(policy.id);
      showToast(`Discarded draft changes for "${policy.title}".`);
    } catch (err: any) {
      showToast(extractPolicyApiError(err));
    }
  };

  const renderEmptyState = () => {
    if (allPolicies.length === 0) {
      return {
        title: 'No club policies created yet',
        subtitle:
          'Publish booking, cancellation, refund, or safety rules so players review and accept them clearly.',
        actionLabel: 'Add Policy',
        onAction: openCreatePolicy,
        primaryAction: true,
      };
    }

    if (searchQuery.trim() !== '') {
      return {
        title: 'No matching policies',
        subtitle: `No policies match "${searchQuery.trim()}" with the selected filters. Try another search term or clear your query.`,
        actionLabel: 'Clear Search',
        onAction: () => setSearchQuery(''),
        primaryAction: false,
      };
    }

    if (selectedCategory !== 'all') {
      return {
        title: 'No policies in this category',
        subtitle: `There are no ${
          statusTab !== 'all' ? `${statusTab} ` : ''
        }policies under ${selectedCategoryLabel}.`,
        actionLabel: 'Reset Category',
        onAction: () => setSelectedCategory('all'),
        primaryAction: false,
      };
    }

    if (statusTab === 'published') {
      return {
        title: 'No published policies yet',
        subtitle:
          counts.draft > 0
            ? `You have ${counts.draft} saved draft${counts.draft === 1 ? '' : 's'}. Review and publish a draft to make it active for players.`
            : 'Draft policies stay hidden from players until you publish them.',
        actionLabel: counts.draft > 0 ? 'View Drafts' : 'Add Policy',
        onAction: counts.draft > 0 ? () => setStatusTab('draft') : openCreatePolicy,
        primaryAction: counts.draft === 0,
      };
    }

    if (statusTab === 'draft') {
      return {
        title: 'No draft policies',
        subtitle:
          'Create a new policy draft or edit a published policy to prepare changes safely before publishing.',
        actionLabel: 'Add Policy',
        onAction: openCreatePolicy,
        primaryAction: true,
      };
    }

    if (statusTab === 'archived') {
      return {
        title: 'No archived policies',
        subtitle:
          'Archived policies are stored here when retired from active club flows, with full version and acceptance history preserved.',
        actionLabel: null,
        onAction: undefined,
        primaryAction: false,
      };
    }

    return {
      title: 'No policies found',
      subtitle: 'Try resetting your filters or creating a new policy.',
      actionLabel: 'Reset Filters',
      onAction: () => {
        setStatusTab('all');
        setSelectedCategory('all');
        setSearchQuery('');
      },
      primaryAction: false,
    };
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

  const emptyCfg = renderEmptyState();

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
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.innerContainer}>
          {/* Compact Page Introduction */}
          <View style={styles.introSection}>
            <View style={styles.introTextCol}>
              <AppText style={styles.pageTitle}>Club Policies</AppText>
              <AppText style={styles.pageDescription}>
                Manage the rules and policies that apply to players participating in your club.
              </AppText>
              {allPolicies.length > 0 ? (
                <AppText style={styles.summaryMeta}>
                  {counts.all} total · {counts.published} published · {counts.draft} draft
                  {counts.draft === 1 ? '' : 's'}
                </AppText>
              ) : null}
            </View>

            <TouchableOpacity
              style={styles.addPolicyBtn}
              onPress={openCreatePolicy}
              activeOpacity={0.85}
              accessibilityRole="button"
              accessibilityLabel="Add Policy"
            >
              <Plus size={16} color="#FFFFFF" strokeWidth={2.4} />
              <AppText style={styles.addPolicyBtnText}>Add Policy</AppText>
            </TouchableOpacity>
          </View>

          {feedbackMessage ? (
            <View style={styles.toastBanner}>
              <CheckCircle2 size={15} color="#15803D" />
              <AppText style={styles.toastText}>{feedbackMessage}</AppText>
            </View>
          ) : null}

          {/* Compact Search & Filters Bar */}
          <View style={styles.filtersCard}>
            <SearchInput
              value={searchQuery}
              onChangeText={setSearchQuery}
              onClear={() => setSearchQuery('')}
              placeholder="Search policies by title or category..."
              containerStyle={styles.searchContainer}
              clearAccessibilityLabel="Clear policy search"
            />

            {/* Status Segmented Tabs with Live Counts */}
            <View
              style={[
                styles.statusTrack,
                wrapStatusTabs && styles.statusTrackWrap,
              ]}
            >
              {STATUS_TABS.map((tab) => {
                const active = statusTab === tab.key;
                const count = counts[tab.key];
                return (
                  <TouchableOpacity
                    key={tab.key}
                    style={[
                      styles.statusTab,
                      wrapStatusTabs ? styles.statusTabWrap : styles.statusTabFlex,
                      active && styles.statusTabActive,
                    ]}
                    onPress={() => setStatusTab(tab.key)}
                    activeOpacity={0.8}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: active }}
                  >
                    <AppText
                      style={[
                        styles.statusTabText,
                        active && styles.statusTabTextActive,
                      ]}
                      numberOfLines={1}
                    >
                      {tab.label} ({count})
                    </AppText>
                  </TouchableOpacity>
                );
              })}
            </View>

            {/* Compact Searchable Category Dropdown + Reset Link */}
            <View style={styles.categoryRow}>
              <View style={styles.categoryDropdownWrap}>
                <SelectPickerInput
                  value={selectedCategory}
                  options={categoryFilterOptions}
                  onChange={setSelectedCategory}
                  placeholder="All Categories"
                  modalTitle="Filter by Category"
                  leadingIcon={<Tag size={15} color={Colors.brand.primary} strokeWidth={2} />}
                  compact
                />
              </View>
              {selectedCategory !== 'all' ? (
                <TouchableOpacity
                  style={styles.resetCatBtn}
                  onPress={() => setSelectedCategory('all')}
                  activeOpacity={0.75}
                  accessibilityRole="button"
                >
                  <AppText style={styles.resetCatText}>Reset</AppText>
                </TouchableOpacity>
              ) : null}
            </View>
          </View>

          {/* Policy List / Loading / Contextual Empty States */}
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
              <AppText style={styles.emptyTitle}>{emptyCfg.title}</AppText>
              <AppText style={styles.emptySubtitle}>{emptyCfg.subtitle}</AppText>
              {emptyCfg.actionLabel && emptyCfg.onAction ? (
                <TouchableOpacity
                  style={
                    emptyCfg.primaryAction ? styles.emptyPrimaryBtn : styles.emptySecondaryBtn
                  }
                  onPress={emptyCfg.onAction}
                  activeOpacity={0.85}
                >
                  {emptyCfg.primaryAction ? (
                    <Plus size={15} color="#FFFFFF" strokeWidth={2.2} />
                  ) : null}
                  <AppText
                    style={
                      emptyCfg.primaryAction
                        ? styles.emptyPrimaryBtnText
                        : styles.emptySecondaryBtnText
                    }
                  >
                    {emptyCfg.actionLabel}
                  </AppText>
                </TouchableOpacity>
              ) : null}
            </View>
          ) : (
            <View style={styles.listStack}>
              {filteredPolicies.map((policy) => {
                const displayVer =
                  policy.latest_draft_version ||
                  policy.current_published_version ||
                  policy.latest_version;
                const statusMeta = getPolicyStatusMeta(policy.status);
                const activitiesText = policy.applicable_activities
                  .map(getActivityShortLabel)
                  .join(', ');

                return (
                  <TouchableOpacity
                    key={policy.id}
                    style={styles.policyCard}
                    onPress={() => openPolicyDetails(policy)}
                    activeOpacity={0.82}
                    accessibilityRole="button"
                    accessibilityLabel={`Open policy ${policy.title}`}
                  >
                    {/* Top Line: Status + Version + Contextual Menu */}
                    <View style={styles.cardTopRow}>
                      <View style={styles.cardBadgesLeft}>
                        <View
                          style={[
                            styles.statusBadge,
                            { backgroundColor: statusMeta.bg },
                          ]}
                        >
                          <AppText
                            style={[styles.statusBadgeText, { color: statusMeta.text }]}
                          >
                            {statusMeta.label}
                          </AppText>
                        </View>

                        {displayVer ? (
                          <View style={styles.versionTag}>
                            <AppText style={styles.versionTagText}>
                              v{displayVer.version_label}
                            </AppText>
                          </View>
                        ) : null}

                        {policy.has_unpublished_draft &&
                        policy.status === 'published' ? (
                          <View style={styles.draftPendingTag}>
                            <AppText style={styles.draftPendingText}>
                              Draft v{policy.latest_draft_version?.version_label || 'New'}
                            </AppText>
                          </View>
                        ) : null}
                      </View>

                      <TouchableOpacity
                        style={styles.moreBtn}
                        onPress={(e) => {
                          e.stopPropagation?.();
                          setMenuPolicy(policy);
                        }}
                        hitSlop={8}
                        accessibilityRole="button"
                        accessibilityLabel={`Policy actions for ${policy.title}`}
                      >
                        <MoreVertical size={17} color={Colors.text.secondary} />
                      </TouchableOpacity>
                    </View>

                    {/* Category & Title */}
                    <View style={styles.cardMainCol}>
                      <AppText style={styles.categoryEyebrow}>
                        {policy.category_label}
                      </AppText>
                      <AppText style={styles.policyTitle}>{policy.title}</AppText>
                      {policy.short_description ? (
                        <AppText style={styles.policyDesc} numberOfLines={2}>
                          {policy.short_description}
                        </AppText>
                      ) : null}
                    </View>

                    {/* Clean Footer Metadata */}
                    <View style={styles.cardFooter}>
                      <View style={styles.metaDateRow}>
                        <Clock size={12} color={Colors.text.secondary} />
                        <AppText style={styles.metaText}>
                          {displayVer?.effective_date
                            ? `Effective ${formatPolicyShortDate(displayVer.effective_date)} · `
                            : ''}
                          Updated {formatPolicyShortDate(policy.updated_at)}
                        </AppText>
                      </View>

                      <AppText style={styles.metaSubText} numberOfLines={2}>
                        {policy.is_mandatory ? 'Mandatory Acceptance' : 'Informational'}
                        {activitiesText ? ` · Applies to ${activitiesText}` : ''}
                      </AppText>
                    </View>
                  </TouchableOpacity>
                );
              })}
            </View>
          )}
        </View>
      </ScrollView>

      {/* Contextual Card Action Sheet */}
      <PolicyActionMenuSheet
        visible={Boolean(menuPolicy)}
        policy={menuPolicy}
        isBusy={isMutating}
        onClose={() => setMenuPolicy(null)}
        onView={openPolicyDetails}
        onEdit={openEditPolicy}
        onPublish={(pol) =>
          setConfirmState({ visible: true, mode: 'publish', policy: pol })
        }
        onHistory={(pol) => setHistoryPolicyId(pol.id)}
        onDiscardDraft={handleDiscardDraft}
        onArchive={(pol) =>
          setConfirmState({ visible: true, mode: 'archive', policy: pol })
        }
        onRestore={handleRestorePolicy}
      />

      {/* Desktop Editor Modal */}
      <ClubPolicyEditorModal
        visible={editorVisible}
        editingPolicy={editingPolicy}
        isSubmitting={createMutation.isPending || updateMutation.isPending}
        serverError={editorError}
        onClose={() => setEditorVisible(false)}
        onSaveDraft={handleSaveDesktopDraft}
        onRequestPublish={(values) => {
          setEditorVisible(false);
          setConfirmState({
            visible: true,
            mode: 'publish',
            policy: editingPolicy,
            pendingFormValues: values,
          });
        }}
      />

      {/* Version History Modal */}
      <ClubPolicyVersionHistoryModal
        visible={Boolean(historyPolicyId)}
        policyTitle={historyDetail?.title || 'Policy'}
        versions={historyDetail?.versions || []}
        onClose={() => setHistoryPolicyId(null)}
        onInspectVersion={(ver) => {
          setHistoryPolicyId(null);
          setHistoryReader(ver);
        }}
      />

      {/* Version Reader Modal */}
      <ClubPolicyReaderModal
        visible={Boolean(historyReader)}
        title={historyReader?.title || ''}
        categoryLabel={historyReader?.category_label}
        versionLabel={historyReader?.version_label}
        effectiveDate={historyReader?.effective_date}
        publishedAt={historyReader?.published_at}
        content={historyReader?.content || ''}
        applicableActivities={historyReader?.applicable_activities}
        isMandatory={historyReader?.is_mandatory}
        onClose={() => setHistoryReader(null)}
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
        isLoading={isMutating}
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
    gap: 14,
  },
  introSection: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 12,
    paddingHorizontal: 2,
  },
  introTextCol: {
    flex: 1,
    minWidth: 200,
    gap: 4,
  },
  pageTitle: {
    fontSize: 19.5,
    fontWeight: '700',
    color: Colors.text.primary,
    letterSpacing: -0.3,
  },
  pageDescription: {
    fontSize: 13,
    lineHeight: 18.5,
    color: Colors.text.secondary,
  },
  summaryMeta: {
    fontSize: 12,
    fontWeight: '500',
    color: Colors.brand.primary,
    marginTop: 1,
  },
  addPolicyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: Colors.brand.primary,
    height: 40,
    paddingHorizontal: 14,
    borderRadius: 10,
  },
  addPolicyBtnText: {
    fontSize: 13.5,
    fontWeight: '600',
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
  filtersCard: {
    backgroundColor: Colors.surface.default,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E1ECE6',
    padding: 12,
    gap: 10,
  },
  searchContainer: {
    height: 42,
    borderRadius: 10,
    backgroundColor: '#F6FAF8',
    borderWidth: 1,
    borderColor: '#DCE8E2',
    paddingHorizontal: 12,
  },
  statusTrack: {
    flexDirection: 'row',
    backgroundColor: '#EAF2ED',
    borderRadius: 10,
    padding: 3,
    gap: 3,
  },
  statusTrackWrap: {
    flexWrap: 'wrap',
  },
  statusTab: {
    height: 32,
    borderRadius: 7.5,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  statusTabFlex: {
    flexGrow: 1,
    flexShrink: 0,
    paddingHorizontal: 8,
  },
  statusTabWrap: {
    flexBasis: '48.5%',
    flexGrow: 1,
  },
  statusTabActive: {
    backgroundColor: '#FFFFFF',
    ...Shadows.sm,
  },
  statusTabText: {
    fontSize: 12,
    fontWeight: '500',
    color: Colors.text.secondary,
  },
  statusTabTextActive: {
    color: Colors.brand.primaryDark,
    fontWeight: '600',
  },
  categoryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  categoryDropdownWrap: {
    flex: 1,
    minWidth: 0,
  },
  resetCatBtn: {
    height: 46,
    paddingHorizontal: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#DCE8E2',
    backgroundColor: '#F8FBFA',
    alignItems: 'center',
    justifyContent: 'center',
  },
  resetCatText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: Colors.brand.primary,
  },
  loadingCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E1ECE6',
    padding: 28,
    alignItems: 'center',
    gap: 8,
  },
  loadingText: {
    fontSize: 13,
    color: Colors.text.secondary,
  },
  emptyBox: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E1ECE6',
    paddingVertical: 28,
    paddingHorizontal: 20,
    alignItems: 'center',
    gap: 8,
  },
  emptyIconCircle: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: '#E7F5EE',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 2,
  },
  emptyTitle: {
    fontSize: 15.5,
    fontWeight: '700',
    color: Colors.text.primary,
    textAlign: 'center',
  },
  emptySubtitle: {
    fontSize: 13,
    lineHeight: 19,
    color: Colors.text.secondary,
    textAlign: 'center',
    maxWidth: 400,
  },
  emptyPrimaryBtn: {
    marginTop: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: Colors.brand.primary,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 10,
  },
  emptyPrimaryBtnText: {
    fontSize: 13.5,
    fontWeight: '600',
    color: '#FFFFFF',
  },
  emptySecondaryBtn: {
    marginTop: 6,
    paddingHorizontal: 15,
    paddingVertical: 9,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#DCE8E2',
    backgroundColor: '#F8FBFA',
  },
  emptySecondaryBtnText: {
    fontSize: 13,
    fontWeight: '600',
    color: Colors.brand.primary,
  },
  listStack: {
    gap: 12,
  },
  policyCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E1ECE6',
    padding: 15,
    gap: 10,
    ...Shadows.sm,
  },
  cardTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  cardBadgesLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  statusBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  statusBadgeText: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  versionTag: {
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
    backgroundColor: '#F1F5F9',
  },
  versionTagText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: '#334155',
  },
  draftPendingTag: {
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
    backgroundColor: '#FEF3C7',
  },
  draftPendingText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#B45309',
  },
  moreBtn: {
    width: 32,
    height: 32,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#F6FAF8',
  },
  cardMainCol: {
    gap: 3,
  },
  categoryEyebrow: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.brand.primary,
  },
  policyTitle: {
    fontSize: 15.5,
    fontWeight: '700',
    color: Colors.text.primary,
    lineHeight: 21,
  },
  policyDesc: {
    fontSize: 13,
    lineHeight: 18.5,
    color: Colors.text.secondary,
  },
  cardFooter: {
    borderTopWidth: 1,
    borderTopColor: '#EEF3F0',
    paddingTop: 9,
    gap: 3,
  },
  metaDateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  metaText: {
    fontSize: 12,
    color: Colors.text.secondary,
  },
  metaSubText: {
    fontSize: 12,
    color: '#475953',
    lineHeight: 17,
  },
});
