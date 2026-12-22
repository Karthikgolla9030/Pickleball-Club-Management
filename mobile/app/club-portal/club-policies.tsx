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
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  FileText,
  MoreVertical,
  Plus,
  ShieldAlert,
  SlidersHorizontal,
  Tag,
} from 'lucide-react-native';

import {
  AppText,
  ModalSheet,
  PortalSectionHeader,
  Screen,
  SearchInput,
  SECTION_HEADER_CONTENT_GAP,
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
  const isUltraNarrow = windowWidth < 360;
  const isNarrowPhone = windowWidth < 360;

  const { clubId } = useActiveClub();
  const permissions = usePermission();

  const [statusTab, setStatusTab] = useState<StatusTabKey>('all');
  const [draftStatus, setDraftStatus] = useState<StatusTabKey>('all');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryModalVisible, setCategoryModalVisible] = useState(false);
  const [filterModalVisible, setFilterModalVisible] = useState(false);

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
    isError,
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

  const categoryFilterOptions = useMemo(
    () => [
      {
        value: 'all',
        label: 'All Categories',
        count: allPolicies.length,
      },
      ...CLUB_POLICY_CATEGORY_OPTIONS.map((c) => ({
        value: c.key,
        label: c.label,
        count: allPolicies.filter((p) => p.category === c.key).length,
      })),
    ],
    [allPolicies]
  );

  const selectedCategoryLabel =
    selectedCategory === 'all'
      ? 'All Categories'
      : CLUB_POLICY_CATEGORY_OPTIONS.find((c) => c.key === selectedCategory)?.label ||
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

  const openFiltersSheet = () => {
    setDraftStatus(statusTab);
    setFilterModalVisible(true);
  };

  const handleApplyFilters = () => {
    setStatusTab(draftStatus);
    setFilterModalVisible(false);
  };

  const handleClearFilters = () => {
    setDraftStatus('all');
    setStatusTab('all');
    setSelectedCategory('all');
    setFilterModalVisible(false);
  };

  const renderEmptyState = () => {
    if (allPolicies.length === 0) {
      return {
        title: 'No policies yet',
        subtitle: 'Add a policy to set rules and guidelines for your club.',
        actionLabel: null as string | null,
        onAction: undefined as (() => void) | undefined,
      };
    }

    if (searchQuery.trim() !== '') {
      return {
        title: 'No matching policies',
        subtitle: `No policies match "${searchQuery.trim()}" with the selected filters.`,
        actionLabel: 'Clear Search',
        onAction: () => setSearchQuery(''),
      };
    }

    if (selectedCategory !== 'all') {
      return {
        title: 'No policies in this category',
        subtitle: `No ${statusTab !== 'all' ? `${statusTab} ` : ''}policies under ${selectedCategoryLabel}.`,
        actionLabel: 'Reset Category',
        onAction: () => setSelectedCategory('all'),
      };
    }

    if (statusTab === 'published') {
      return {
        title: 'No published policies yet',
        subtitle:
          counts.draft > 0
            ? `You have ${counts.draft} saved draft${counts.draft === 1 ? '' : 's'} ready to publish.`
            : 'Draft policies stay hidden until published.',
        actionLabel: counts.draft > 0 ? 'View Drafts' : 'View All',
        onAction: () => setStatusTab(counts.draft > 0 ? 'draft' : 'all'),
      };
    }

    if (statusTab === 'draft') {
      return {
        title: 'No draft policies',
        subtitle: 'Saved drafts appear here before publishing.',
        actionLabel: 'View All',
        onAction: () => setStatusTab('all'),
      };
    }

    if (statusTab === 'archived') {
      return {
        title: 'No archived policies',
        subtitle: 'Archived policies will appear here when retired.',
        actionLabel: 'View All',
        onAction: () => setStatusTab('all'),
      };
    }

    return {
      title: 'No policies found',
      subtitle: 'Try resetting your filters to view club policies.',
      actionLabel: 'Reset Filters',
      onAction: () => {
        setStatusTab('all');
        setSelectedCategory('all');
        setSearchQuery('');
      },
    };
  };

  if (!permissions.canManagePolicies) {
    return (
      <Screen safeArea edges={['left', 'right']}>
        <PortalSectionHeader
          title="Club Policies"
          showBack
          showMenu={false}
          fallbackRoute="/club-portal/settings"
          bottomGap
        />
        <View style={styles.emptyWrapper}>
          <View style={styles.emptyIconCircle}>
            <ShieldAlert size={24} color="#B45309" strokeWidth={1.85} />
          </View>
          <AppText style={styles.emptyTitle}>Policy Access Restricted</AppText>
          <AppText style={styles.emptySubtitle}>
            Only the Club Owner or authorized staff can manage club policies.
          </AppText>
        </View>
      </Screen>
    );
  }

  const emptyCfg = renderEmptyState();

  return (
    <Screen safeArea edges={['left', 'right']}>
      <PortalSectionHeader
        title="Club Policies"
        showBack
        showMenu={false}
        fallbackRoute="/club-portal/settings"
        rightElement={
          <TouchableOpacity
            style={[styles.headerAddBtn, isUltraNarrow && styles.headerAddBtnCompact]}
            onPress={openCreatePolicy}
            activeOpacity={0.85}
            accessibilityRole="button"
            accessibilityLabel="Add Policy"
          >
            <Plus size={14} color="#FFFFFF" strokeWidth={2.5} />
            <AppText
              style={[
                styles.headerAddBtnText,
                isUltraNarrow && styles.headerAddBtnTextCompact,
              ]}
            >
              Add Policy
            </AppText>
          </TouchableOpacity>
        }
      />

      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: getBottomNavPadding(insets.bottom) + 16 },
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
          {feedbackMessage ? (
            <View style={styles.toastBanner}>
              <CheckCircle2 size={15} color="#15803D" />
              <AppText style={styles.toastText}>{feedbackMessage}</AppText>
            </View>
          ) : null}

          {/* Clean Search & Category / Filters Controls */}
          <View style={styles.controlsGroup}>
            <SearchInput
              value={searchQuery}
              onChangeText={setSearchQuery}
              onClear={() => setSearchQuery('')}
              placeholder="Search policies..."
              placeholderTextColor="#8A9991"
              iconSize={20}
              iconColor="#8A9991"
              iconStrokeWidth={1.8}
              iconStyle={styles.searchIcon}
              containerStyle={styles.searchContainer}
              inputStyle={[styles.searchInputText, isNarrowPhone && styles.searchInputCompact]}
              clearAccessibilityLabel="Clear policy search"
            />

            <View style={[styles.controlsRow, isNarrowPhone && styles.controlsRowNarrow]}>
              <TouchableOpacity
                style={[styles.categoryButton, isNarrowPhone && styles.categoryButtonNarrow]}
                onPress={() => setCategoryModalVisible(true)}
                activeOpacity={0.78}
                accessibilityRole="button"
                accessibilityLabel={`Category filter: ${selectedCategoryLabel}`}
              >
                <View style={styles.categoryButtonLeft}>
                  <Tag
                    size={isNarrowPhone ? 15 : 16}
                    color={Colors.text.primary}
                    strokeWidth={1.85}
                  />
                  <AppText
                    style={[styles.categoryButtonText, isNarrowPhone && styles.controlTextNarrow]}
                    numberOfLines={1}
                  >
                    {selectedCategoryLabel}
                  </AppText>
                </View>
                <ChevronDown
                  size={isNarrowPhone ? 15 : 16}
                  color={Colors.text.primary}
                  strokeWidth={2}
                />
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.filtersButton,
                  isNarrowPhone && styles.filtersButtonNarrow,
                  statusTab !== 'all' && styles.filtersButtonActive,
                ]}
                onPress={openFiltersSheet}
                activeOpacity={0.78}
                accessibilityRole="button"
                accessibilityLabel="Open policy status filters"
              >
                <SlidersHorizontal
                  size={isNarrowPhone ? 14 : 15}
                  color={Colors.brand.primary}
                  strokeWidth={2}
                />
                <AppText
                  style={[styles.filtersButtonText, isNarrowPhone && styles.controlTextNarrow]}
                  numberOfLines={1}
                >
                  Filters
                </AppText>
                {statusTab !== 'all' ? <View style={styles.filterActiveDot} /> : null}
              </TouchableOpacity>
            </View>
          </View>

          {/* Policy List / Loading / Error / Centered Empty State */}
          {isLoading ? (
            <View style={styles.emptyWrapper}>
              <ActivityIndicator size="small" color={Colors.brand.primary} />
              <AppText style={styles.loadingText}>Loading club policies...</AppText>
            </View>
          ) : isError && allPolicies.length === 0 ? (
            <View style={styles.emptyWrapper}>
              <View style={styles.emptyErrorCircle}>
                <AlertCircle size={24} color="#DC2626" strokeWidth={1.85} />
              </View>
              <AppText style={styles.emptyTitle}>Unable to load policies</AppText>
              <AppText style={styles.emptySubtitle}>
                Please check your connection and try again.
              </AppText>
              <TouchableOpacity
                style={styles.emptySecondaryBtn}
                onPress={() => refetch()}
                activeOpacity={0.85}
                accessibilityRole="button"
              >
                <AppText style={styles.emptySecondaryBtnText}>Retry</AppText>
              </TouchableOpacity>
            </View>
          ) : filteredPolicies.length === 0 ? (
            <View style={styles.emptyWrapper}>
              <View style={styles.emptyIconCircle}>
                <FileText size={24} color={Colors.brand.primary} strokeWidth={1.85} />
              </View>
              <AppText style={styles.emptyTitle}>{emptyCfg.title}</AppText>
              <AppText style={styles.emptySubtitle}>{emptyCfg.subtitle}</AppText>
              {emptyCfg.actionLabel && emptyCfg.onAction ? (
                <TouchableOpacity
                  style={styles.emptySecondaryBtn}
                  onPress={emptyCfg.onAction}
                  activeOpacity={0.85}
                  accessibilityRole="button"
                >
                  <AppText style={styles.emptySecondaryBtnText}>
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

      {/* Category Picker Bottom Sheet */}
      <ModalSheet
        visible={categoryModalVisible}
        onClose={() => setCategoryModalVisible(false)}
        title="Filter by Category"
      >
        <View style={styles.sheetOptionList}>
          {categoryFilterOptions.map((cat) => {
            const isSelected = selectedCategory === cat.value;
            return (
              <TouchableOpacity
                key={cat.value}
                style={[styles.sheetOptionRow, isSelected && styles.sheetOptionRowActive]}
                onPress={() => {
                  setSelectedCategory(cat.value);
                  setCategoryModalVisible(false);
                }}
                activeOpacity={0.75}
                accessibilityRole="button"
                accessibilityState={{ selected: isSelected }}
              >
                <View style={styles.sheetOptionLeft}>
                  <AppText
                    style={[
                      styles.sheetOptionLabel,
                      isSelected && styles.sheetOptionLabelActive,
                    ]}
                  >
                    {cat.label}
                  </AppText>
                  <View
                    style={[
                      styles.sheetCountBadge,
                      isSelected && styles.sheetCountBadgeActive,
                    ]}
                  >
                    <AppText
                      style={[
                        styles.sheetCountText,
                        isSelected && styles.sheetCountTextActive,
                      ]}
                    >
                      {cat.count}
                    </AppText>
                  </View>
                </View>
                {isSelected ? (
                  <Check size={17} color={Colors.brand.primary} strokeWidth={2.3} />
                ) : null}
              </TouchableOpacity>
            );
          })}
        </View>
      </ModalSheet>

      {/* Filters Bottom Sheet (Status Options + Clear & Apply) */}
      <ModalSheet
        visible={filterModalVisible}
        onClose={() => setFilterModalVisible(false)}
        title="Filters"
        actions={[
          {
            label: 'Clear',
            variant: 'secondary',
            onPress: handleClearFilters,
          },
          {
            label: 'Apply',
            variant: 'primary',
            onPress: handleApplyFilters,
          },
        ]}
      >
        <View style={styles.filterSheetBody}>
          <AppText style={styles.filterSheetSectionTitle}>Status</AppText>
          <View style={styles.statusChipGrid}>
            {STATUS_TABS.map((tab) => {
              const isSelected = draftStatus === tab.key;
              const count = counts[tab.key];
              return (
                <TouchableOpacity
                  key={tab.key}
                  style={[styles.statusChip, isSelected && styles.statusChipActive]}
                  onPress={() => setDraftStatus(tab.key)}
                  activeOpacity={0.78}
                  accessibilityRole="button"
                  accessibilityState={{ selected: isSelected }}
                >
                  <AppText
                    style={[
                      styles.statusChipText,
                      isSelected && styles.statusChipTextActive,
                    ]}
                  >
                    {tab.label} ({count})
                  </AppText>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>
      </ModalSheet>
    </Screen>
  );
}

const styles = StyleSheet.create({
  scrollContent: {
    flexGrow: 1,
    paddingHorizontal: Spacing[4],
    paddingTop: SECTION_HEADER_CONTENT_GAP,
  },
  innerContainer: {
    flex: 1,
    width: '100%',
    maxWidth: 820,
    alignSelf: 'center',
  },
  headerAddBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    backgroundColor: Colors.brand.primary,
    height: 36,
    paddingHorizontal: 14,
    borderRadius: 18,
  },
  headerAddBtnCompact: {
    height: 32,
    paddingHorizontal: 10,
    borderRadius: 16,
  },
  headerAddBtnText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#FFFFFF',
  },
  headerAddBtnTextCompact: {
    fontSize: 12,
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
    marginBottom: 12,
  },
  toastText: {
    flex: 1,
    fontSize: 13,
    fontWeight: '600',
    color: '#166534',
  },
  controlsGroup: {
    gap: 12,
  },
  searchContainer: {
    height: 46,
    borderRadius: 20,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingHorizontal: 16,
    gap: 14,
  },
  searchIcon: {
    flexShrink: 0,
  },
  searchInputText: {
    fontSize: 14.5,
    color: Colors.text.primary,
  },
  searchInputCompact: {
    fontSize: 13.5,
  },
  controlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  controlsRowNarrow: {
    gap: 8,
  },
  categoryButton: {
    flex: 68,
    minWidth: 0,
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingHorizontal: 14,
    gap: 8,
  },
  categoryButtonNarrow: {
    paddingHorizontal: 11,
    gap: 6,
  },
  categoryButtonLeft: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  categoryButtonText: {
    flex: 1,
    fontSize: 14,
    fontWeight: '500',
    color: '#0F2E28',
  },
  filtersButton: {
    flex: 32,
    minWidth: 86,
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#E9F6EE',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#DCF0E4',
    paddingHorizontal: 12,
    gap: 6,
  },
  filtersButtonNarrow: {
    minWidth: 78,
    paddingHorizontal: 9,
    gap: 5,
  },
  filtersButtonActive: {
    borderColor: Colors.brand.primary,
  },
  filtersButtonText: {
    fontSize: 14,
    fontWeight: '600',
    color: Colors.brand.primary,
  },
  controlTextNarrow: {
    fontSize: 12.5,
  },
  filterActiveDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: Colors.brand.primary,
  },
  emptyWrapper: {
    flex: 1,
    minHeight: 240,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
    paddingVertical: 28,
  },
  loadingText: {
    marginTop: 10,
    fontSize: 13.5,
    color: '#64748B',
  },
  emptyIconCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: '#E5F4EC',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  emptyErrorCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: '#FEE2E2',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  emptyTitle: {
    fontSize: 20,
    lineHeight: 26,
    fontWeight: '600',
    color: '#0F2E28',
    textAlign: 'center',
  },
  emptySubtitle: {
    marginTop: 6,
    fontSize: 14.5,
    lineHeight: 20,
    fontWeight: '400',
    color: '#64748B',
    textAlign: 'center',
    maxWidth: 280,
  },
  emptySecondaryBtn: {
    marginTop: 16,
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#DCE8E2',
    backgroundColor: '#FFFFFF',
  },
  emptySecondaryBtnText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#176B57',
  },
  listStack: {
    marginTop: 14,
    gap: 12,
  },
  sheetOptionList: {
    gap: 8,
  },
  sheetOptionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: Radius.lg,
    backgroundColor: '#F8FAF9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  sheetOptionRowActive: {
    backgroundColor: '#E9F6EE',
    borderColor: '#C3E7D2',
  },
  sheetOptionLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginRight: 8,
  },
  sheetOptionLabel: {
    fontSize: 14,
    fontWeight: '500',
    color: '#0F2E28',
  },
  sheetOptionLabelActive: {
    fontWeight: '600',
    color: Colors.brand.primary,
  },
  sheetCountBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 10,
    backgroundColor: '#E2E8F0',
  },
  sheetCountBadgeActive: {
    backgroundColor: '#D1FAE5',
  },
  sheetCountText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: '#475569',
  },
  sheetCountTextActive: {
    color: Colors.brand.primary,
  },
  filterSheetBody: {
    gap: 12,
  },
  filterSheetSectionTitle: {
    fontSize: 13.5,
    fontWeight: '600',
    color: '#0F2E28',
  },
  statusChipGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  statusChip: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: Radius.full,
    backgroundColor: '#F8FAF9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  statusChipActive: {
    backgroundColor: '#E9F6EE',
    borderColor: '#C3E7D2',
  },
  statusChipText: {
    fontSize: 13,
    fontWeight: '500',
    color: '#475569',
  },
  statusChipTextActive: {
    fontWeight: '600',
    color: Colors.brand.primary,
  },
  policyCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 16,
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
