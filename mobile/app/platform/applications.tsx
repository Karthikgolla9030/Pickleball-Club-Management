/**
 * Pickleball Multi-Club Platform — Platform Admin Applications Review
 *
 * Dedicated administrative review interface for authorized platform owners:
 * - View list of submitted club registration applications (pending, approved, rejected, all)
 * - Dynamic status filter pills with real count badges
 * - Comprehensive application detail modal with all facility, applicant, and schedule information
 * - Atomically approve pending application (creates Club and initial club_owner membership)
 * - Atomically reject pending application (records reason)
 * - Standardized PlatformShell with consistent navigation, light theme, and error/empty/loading states
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  FlatList,
  Modal,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Building2,
  Calendar,
  CheckCircle2,
  Clock,
  Eye,
  Globe,
  Mail,
  MapPin,
  Phone,
  RefreshCw,
  Search,
  SlidersHorizontal,
  User,
  X,
  XCircle,
} from 'lucide-react-native';

import {
  AppText,
  Badge,
  Button,
  Card,
  ClubEmptyIllustration,
  EmptyState,
  ErrorState,
  LoadingState,
  PlatformButton,
  PlatformShell,
  SearchInput,
} from '@/components';
import {
  ClubApplicationResponse,
  platformApplicationsApi,
} from '@/services/api/clubApplications';
import { useQueryClient } from '@tanstack/react-query';
import { notifyPlatformDataChanged, usePlatformRealtimeSync } from '@/hooks/usePlatformRealtimeSync';
import { Colors, Radius, Spacing } from '@/theme';
import { formatOperatingDaysSummary } from '@/utils';

type FilterTab = 'pending' | 'approved' | 'rejected' | 'all';

const VALID_TABS: readonly FilterTab[] = ['pending', 'approved', 'rejected', 'all'];

function parseFilterTab(rawTab?: string | string[]): FilterTab {
  const val = Array.isArray(rawTab) ? rawTab[0] : rawTab;
  const normalized = typeof val === 'string' ? val.trim().toLowerCase() : '';
  if ((VALID_TABS as readonly string[]).includes(normalized)) {
    return normalized as FilterTab;
  }
  return 'pending';
}

export default function PlatformApplicationsScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { tab } = useLocalSearchParams<{ tab?: string | string[] }>();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const isVeryNarrow = width < 360;
  const isNarrow = width < 410;

  const [filter, setFilter] = useState<FilterTab>(() => parseFilterTab(tab));
  const [allApplications, setAllApplications] = useState<ClubApplicationResponse[]>([]);
  const [statusCounts, setStatusCounts] = useState<{ pending: number; approved: number; rejected: number; all: number }>({
    pending: 0,
    approved: 0,
    rejected: 0,
    all: 0,
  });
  const [searchQuery, setSearchQuery] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Detail Modal
  const [selectedApp, setSelectedApp] = useState<ClubApplicationResponse | null>(null);

  // Rejection Dialog
  const [rejectModalVisible, setRejectModalVisible] = useState(false);
  const [appToReject, setAppToReject] = useState<ClubApplicationResponse | null>(null);
  const [rejectionReason, setRejectionReason] = useState('');
  const [isRejecting, setIsRejecting] = useState(false);

  // Approval Loading
  const [isApproving, setIsApproving] = useState(false);

  // Sync local filter state when URL search param changes (Overview shortcuts, Back/Forward, refresh)
  useEffect(() => {
    setFilter(parseFilterTab(tab));
  }, [tab]);

  const handleSelectTab = useCallback(
    (nextTab: FilterTab) => {
      setFilter(nextTab);
      try {
        router.setParams({ tab: nextTab });
      } catch {
        // Fallback silently if router params update is unavailable
      }
    },
    [router]
  );

  const didMountRef = useRef(false);
  const fetchApplications = useCallback(async (isRefresh = false, silent = false) => {
    if (!silent) {
      if (isRefresh) {
        setIsRefreshing(true);
      } else {
        setIsLoading(true);
      }
      setError(null);
    }

    try {
      const firstPage = await platformApplicationsApi.listApplications(undefined, 1, 100);
      let items = firstPage.items || [];
      const totalItems = firstPage.total ?? items.length;
      if (totalItems > items.length) {
        const totalPages = Math.ceil(totalItems / 100);
        const remainingPages = await Promise.all(
          Array.from({ length: totalPages - 1 }, (_, idx) =>
            platformApplicationsApi.listApplications(undefined, idx + 2, 100)
          )
        );
        for (const pageRes of remainingPages) {
          if (pageRes.items?.length) {
            items = items.concat(pageRes.items);
          }
        }
      }

      setAllApplications(items);
      if (firstPage.counts) {
        setStatusCounts(firstPage.counts);
      } else {
        setStatusCounts({
          pending: items.filter((a) => a.status === 'pending').length,
          approved: items.filter((a) => a.status === 'approved').length,
          rejected: items.filter((a) => a.status === 'rejected').length,
          all: firstPage.total || items.length,
        });
      }
      didMountRef.current = true;
    } catch (err: any) {
      if (!silent) {
        const msg = err?.response?.data?.detail || err?.message || 'Failed to fetch club applications';
        setError(msg);
      }
    } finally {
      if (!silent) {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    fetchApplications();
  }, [fetchApplications]);

  useFocusEffect(
    useCallback(() => {
      if (didMountRef.current) {
        fetchApplications(false, true);
      }
    }, [fetchApplications])
  );

  usePlatformRealtimeSync(() => fetchApplications(false, true), true);

  const handleApprove = (app: ClubApplicationResponse) => {
    const confirmApprove = async () => {
      setIsApproving(true);
      try {
        const updated = await platformApplicationsApi.approveApplication(app.id);
        if (selectedApp?.id === app.id) {
          setSelectedApp(updated);
        }
        Alert.alert(
          'Application Approved',
          `Club "${updated.club_name}" is now active and ${updated.applicant_name} has been granted the Club Owner role.`
        );
        queryClient.invalidateQueries({
        predicate: (q) =>
          Array.isArray(q.queryKey) &&
          q.queryKey[0] === 'platform' &&
          q.queryKey[1] !== 'branding' &&
          q.queryKey[1] !== 'banners',
      });
        notifyPlatformDataChanged();
        fetchApplications(true);
      } catch (err: any) {
        const msg = err?.response?.data?.detail || err?.message || 'Failed to approve application';
        Alert.alert('Approval Error', msg);
      } finally {
        setIsApproving(false);
      }
    };

    if (Platform.OS === 'web') {
      if (
        window.confirm(
          `Approve club application for "${app.club_name}" and activate initial Club Owner role for ${app.applicant_name}?`
        )
      ) {
        confirmApprove();
      }
    } else {
      Alert.alert(
        'Approve Club Application',
        `Approve "${app.club_name}" and assign initial Club Owner membership to ${app.applicant_name} (${app.applicant_email})?`,
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Approve', style: 'default', onPress: confirmApprove },
        ]
      );
    }
  };

  const openRejectModal = (app: ClubApplicationResponse) => {
    setAppToReject(app);
    setRejectionReason('');
    setRejectModalVisible(true);
  };

  const handleConfirmReject = async () => {
    if (!appToReject) return;
    setIsRejecting(true);
    try {
      const updated = await platformApplicationsApi.rejectApplication(
        appToReject.id,
        rejectionReason.trim()
      );
      if (selectedApp?.id === appToReject.id) {
        setSelectedApp(updated);
      }
      setRejectModalVisible(false);
      setAppToReject(null);
      Alert.alert(
        'Application Rejected',
        `Application for "${updated.club_name}" has been marked as rejected.`
      );
      queryClient.invalidateQueries({
        predicate: (q) =>
          Array.isArray(q.queryKey) &&
          q.queryKey[0] === 'platform' &&
          q.queryKey[1] !== 'branding' &&
          q.queryKey[1] !== 'banners',
      });
      notifyPlatformDataChanged();
      fetchApplications(true);
    } catch (err: any) {
      const msg = err?.response?.data?.detail || err?.message || 'Failed to reject application';
      Alert.alert('Rejection Error', msg);
    } finally {
      setIsRejecting(false);
    }
  };

  const tabCounts: Record<FilterTab, number> = {
    pending: statusCounts.pending,
    approved: statusCounts.approved,
    rejected: statusCounts.rejected,
    all: statusCounts.all,
  };

  const filteredApps = allApplications
    .filter((app) => (filter === 'all' ? true : app.status === filter))
    .filter((app) => {
      if (!searchQuery.trim()) return true;
      const query = searchQuery.toLowerCase();
      return (
        app.club_name.toLowerCase().includes(query) ||
        app.applicant_name.toLowerCase().includes(query) ||
        app.applicant_email.toLowerCase().includes(query) ||
        app.reference_number.toLowerCase().includes(query) ||
        (app.city && app.city.toLowerCase().includes(query)) ||
        (app.state && app.state.toLowerCase().includes(query))
      );
    });

  const getStatusVariant = (status: string): 'success' | 'warning' | 'error' | 'default' => {
    switch (status) {
      case 'approved':
        return 'success';
      case 'pending':
        return 'warning';
      case 'rejected':
        return 'error';
      default:
        return 'default';
    }
  };

  return (
    <PlatformShell
      activeTab="applications"
      title="Club Applications"
      onRefresh={() => fetchApplications(true)}
      isRefreshing={isRefreshing}
      scrollable={false}
    >
      {/* Main List */}
      {isLoading ? (
        <LoadingState message="Loading club applications..." />
      ) : error ? (
        <ErrorState message={error} onRetry={() => fetchApplications(true)} />
      ) : (
        <FlatList
          data={filteredApps}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.listContent}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={isRefreshing}
              onRefresh={() => fetchApplications(true)}
              tintColor="#15803D"
            />
          }
          ListHeaderComponent={
            <View style={styles.headerContainer}>
              {/* 1. Intro Subtitle */}
              <View style={styles.introSection}>
                <AppText style={styles.introText}>
                  Review and manage club registration applications
                </AppText>
              </View>

              {/* 2. Status Filter Row (Always single horizontal row across mobile & desktop) */}
              <View
                style={[
                  styles.tabsContainer,
                  isVeryNarrow ? styles.tabsContainerVeryNarrow : isNarrow ? styles.tabsContainerNarrow : null,
                ]}
              >
                {(['pending', 'approved', 'rejected', 'all'] as FilterTab[]).map((tab) => {
                  const isActive = filter === tab;
                  const count = tabCounts[tab];
                  const label = tab === 'all' ? 'All' : tab.charAt(0).toUpperCase() + tab.slice(1);
                  return (
                    <TouchableOpacity
                      key={tab}
                      style={[
                        styles.filterTab,
                        isVeryNarrow
                          ? styles.filterTabVeryNarrow
                          : isNarrow
                            ? styles.filterTabNarrow
                            : null,
                        isActive && styles.filterTabActive,
                      ]}
                      onPress={() => handleSelectTab(tab)}
                      activeOpacity={0.7}
                      accessibilityRole="tab"
                      accessibilityState={{ selected: isActive }}
                    >
                      <AppText
                        style={[
                          styles.filterTabText,
                          isVeryNarrow
                            ? styles.filterTabTextVeryNarrow
                            : isNarrow
                              ? styles.filterTabTextNarrow
                              : null,
                          isActive && styles.filterTabTextActive,
                        ]}
                        numberOfLines={1}
                      >
                        {label}
                      </AppText>
                      <View
                        style={[
                          styles.countPill,
                          isVeryNarrow && styles.countPillVeryNarrow,
                          isActive ? styles.countPillActive : styles.countPillInactive,
                        ]}
                      >
                        <AppText
                          style={[
                            styles.countPillText,
                            isVeryNarrow && styles.countPillTextVeryNarrow,
                            isActive ? styles.countPillTextActive : styles.countPillTextInactive,
                          ]}
                        >
                          {count}
                        </AppText>
                      </View>
                    </TouchableOpacity>
                  );
                })}
              </View>

              {/* 3. Search and Filter Row */}
              <View style={styles.searchRow}>
                <SearchInput
                  containerStyle={styles.searchBar}
                  inputStyle={styles.searchInput}
                  iconSize={18}
                  iconColor="#64748B"
                  iconStyle={styles.searchIcon}
                  clearIconSize={16}
                  clearIconColor="#64748B"
                  placeholder="Search by club name, applicant name, email, city..."
                  placeholderTextColor="#94A3B8"
                  value={searchQuery}
                  onChangeText={setSearchQuery}
                  clearAccessibilityLabel="Clear applications search"
                />

                <TouchableOpacity
                  style={styles.filterBtn}
                  onPress={() => {
                    if (filter === 'pending') handleSelectTab('approved');
                    else if (filter === 'approved') handleSelectTab('rejected');
                    else if (filter === 'rejected') handleSelectTab('all');
                    else handleSelectTab('pending');
                  }}
                  activeOpacity={0.7}
                  accessibilityRole="button"
                  accessibilityLabel="Filter applications"
                >
                  <SlidersHorizontal size={18} color="#475569" />
                </TouchableOpacity>
              </View>
            </View>
          }
          ListEmptyComponent={
            <Card style={styles.emptyCard}>
              <View style={styles.emptyContent}>
                <ClubEmptyIllustration width={160} height={110} />
                <AppText style={styles.emptyTitle}>No applications found</AppText>
                <AppText style={styles.emptyDescription}>
                  {searchQuery
                    ? `No applications match the search query "${searchQuery}".`
                    : filter === 'pending'
                    ? 'There are no pending club registration applications awaiting review.'
                    : filter === 'approved'
                    ? 'There are no approved club registration applications found.'
                    : filter === 'rejected'
                    ? 'There are no rejected club registration applications found.'
                    : 'There are currently no club registration applications in the system.'}
                </AppText>
              </View>
            </Card>
          }
          renderItem={({ item }) => (
            <Card style={styles.appCard}>
              <View style={styles.cardHeader}>
                <View style={styles.clubTitleGroup}>
                  <View style={styles.clubTitleRow}>
                    <Building2 size={18} color="#18794E" style={styles.cardClubIcon} />
                    <AppText variant="title" color="primary" style={styles.clubNameText}>
                      {item.club_name}
                    </AppText>
                  </View>
                  <AppText variant="caption" color="secondary" style={styles.refCode}>
                    Ref: {item.reference_number} · slug: /{item.slug}
                  </AppText>
                </View>
                <Badge
                  label={item.status_label || item.status.toUpperCase()}
                  variant={getStatusVariant(item.status)}
                  size="sm"
                />
              </View>

              {item.short_description && (
                <AppText variant="bodySmall" color="secondary" numberOfLines={2} style={styles.shortDescText}>
                  {item.short_description}
                </AppText>
              )}

              <View style={styles.detailsRow}>
                <View style={styles.infoCol}>
                  <View style={styles.inlineItem}>
                    <User size={13} color="#667776" style={styles.inlineIcon} />
                    <AppText variant="caption" color="secondary" style={styles.inlineText}>
                      {item.applicant_name}
                    </AppText>
                  </View>
                  <View style={styles.inlineItem}>
                    <Mail size={13} color="#667776" style={styles.inlineIcon} />
                    <AppText variant="caption" color="secondary" style={styles.inlineText}>
                      {item.applicant_email}
                    </AppText>
                  </View>
                </View>

                <View style={styles.infoCol}>
                  {item.city && (
                    <View style={styles.inlineItem}>
                      <MapPin size={13} color="#667776" style={styles.inlineIcon} />
                      <AppText variant="caption" color="secondary" style={styles.inlineText}>
                        {item.city}, {item.state || item.country}
                      </AppText>
                    </View>
                  )}
                  <View style={styles.inlineItem}>
                    <Calendar size={13} color="#667776" style={styles.inlineIcon} />
                    <AppText variant="caption" color="secondary" style={styles.inlineText}>
                      Submitted {new Date(item.created_at).toLocaleDateString()}
                    </AppText>
                  </View>
                </View>
              </View>

              {/* Action Buttons */}
              <View style={styles.actionsRow}>
                <PlatformButton
                  label="Inspect Application"
                  variant="outline"
                  size="sm"
                  onPress={() => setSelectedApp(item)}
                  leftIcon={<Eye size={14} color="#15803D" />}
                />

                {item.status === 'pending' && (
                  <View style={styles.pendingActions}>
                    <PlatformButton
                      label="Reject"
                      variant="danger"
                      size="sm"
                      onPress={() => openRejectModal(item)}
                      disabled={isRejecting || isApproving}
                      leftIcon={<X size={14} color="#FFFFFF" />}
                      accessibilityLabel="Reject application"
                    />

                    <PlatformButton
                      size="sm"
                      label="Approve Club"
                      leftIcon={<CheckCircle2 size={14} color="#FFFFFF" />}
                      onPress={() => handleApprove(item)}
                      disabled={isRejecting || isApproving}
                      accessibilityLabel="Approve application"
                    />
                  </View>
                )}
              </View>
            </Card>
          )}
        />
      )}

      {/* Application Detail Modal */}
      <Modal
        visible={!!selectedApp}
        animationType="slide"
        transparent
        onRequestClose={() => setSelectedApp(null)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <View style={styles.modalHeaderTitleGroup}>
                <AppText variant="heading3" color="primary">
                  {selectedApp?.club_name}
                </AppText>
                <AppText variant="caption" color="secondary">
                  Reference: {selectedApp?.reference_number} · Slug: /{selectedApp?.slug}
                </AppText>
              </View>
              <TouchableOpacity
                onPress={() => setSelectedApp(null)}
                style={styles.modalCloseBtn}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <X size={20} color="#2A4540" />
              </TouchableOpacity>
            </View>

            <ScrollView style={styles.modalScroll} showsVerticalScrollIndicator={false}>
              {selectedApp && (
                <View style={styles.modalBody}>
                  {/* Status Banner */}
                  <View style={styles.detailSection}>
                    <View style={styles.statusBannerRow}>
                      <AppText variant="label" color="secondary">
                        Application Status:
                      </AppText>
                      <Badge
                        label={selectedApp.status_label || selectedApp.status.toUpperCase()}
                        variant={getStatusVariant(selectedApp.status)}
                        size="md"
                      />
                    </View>
                    {selectedApp.rejection_reason && (
                      <View style={styles.rejectionNotice}>
                        <AppText variant="caption" style={styles.rejectionNoticeTitle}>
                          Rejection Reason:
                        </AppText>
                        <AppText variant="body" style={styles.rejectionNoticeText}>
                          {selectedApp.rejection_reason}
                        </AppText>
                      </View>
                    )}
                  </View>

                  {/* Applicant Details */}
                  <View style={styles.detailSection}>
                    <AppText variant="label" color="brand" style={styles.sectionHeaderLabel}>
                      Applicant & Owner Profile
                    </AppText>
                    <View style={styles.detailGrid}>
                      <View style={styles.gridRow}>
                        <AppText variant="caption" color="secondary" style={styles.gridKey}>Full Name:</AppText>
                        <AppText variant="body" color="primary" style={styles.gridVal}>{selectedApp.applicant_name}</AppText>
                      </View>
                      <View style={styles.gridRow}>
                        <AppText variant="caption" color="secondary" style={styles.gridKey}>Email Address:</AppText>
                        <AppText variant="body" color="primary" style={styles.gridVal}>{selectedApp.applicant_email}</AppText>
                      </View>
                      {selectedApp.applicant_phone && (
                        <View style={styles.gridRow}>
                          <AppText variant="caption" color="secondary" style={styles.gridKey}>Phone Number:</AppText>
                          <AppText variant="body" color="primary" style={styles.gridVal}>{selectedApp.applicant_phone}</AppText>
                        </View>
                      )}
                    </View>
                  </View>

                  {/* Club Facility Details */}
                  <View style={styles.detailSection}>
                    <AppText variant="label" color="brand" style={styles.sectionHeaderLabel}>
                      Club & Facility Details
                    </AppText>
                    <View style={styles.detailGrid}>
                      <View style={styles.gridRow}>
                        <AppText variant="caption" color="secondary" style={styles.gridKey}>Club Name:</AppText>
                        <AppText variant="body" color="primary" style={styles.gridVal}>{selectedApp.club_name}</AppText>
                      </View>
                      <View style={styles.gridRow}>
                        <AppText variant="caption" color="secondary" style={styles.gridKey}>URL Slug:</AppText>
                        <AppText variant="body" color="primary" style={styles.gridVal}>{selectedApp.slug}</AppText>
                      </View>
                      {selectedApp.short_description && (
                        <View style={styles.gridColumn}>
                          <AppText variant="caption" color="secondary" style={styles.gridKey}>Tagline / Short Summary:</AppText>
                          <AppText variant="body" color="primary">{selectedApp.short_description}</AppText>
                        </View>
                      )}
                      {selectedApp.description && (
                        <View style={styles.gridColumn}>
                          <AppText variant="caption" color="secondary" style={styles.gridKey}>Full Description:</AppText>
                          <AppText variant="body" color="primary">{selectedApp.description}</AppText>
                        </View>
                      )}
                      {selectedApp.address_line1 && (
                        <View style={styles.gridRow}>
                          <AppText variant="caption" color="secondary" style={styles.gridKey}>Address:</AppText>
                          <AppText variant="body" color="primary" style={styles.gridVal}>
                            {selectedApp.address_line1}
                            {selectedApp.address_line2 ? `, ${selectedApp.address_line2}` : ''}
                          </AppText>
                        </View>
                      )}
                      <View style={styles.gridRow}>
                        <AppText variant="caption" color="secondary" style={styles.gridKey}>Location:</AppText>
                        <AppText variant="body" color="primary" style={styles.gridVal}>
                          {[selectedApp.city, selectedApp.state, selectedApp.postal_code, selectedApp.country].filter(Boolean).join(', ')}
                        </AppText>
                      </View>
                      <View style={styles.gridRow}>
                        <AppText variant="caption" color="secondary" style={styles.gridKey}>Operating Hours:</AppText>
                        <AppText variant="body" color="primary" style={styles.gridVal}>
                          {selectedApp.opening_time} - {selectedApp.closing_time} ({selectedApp.timezone})
                        </AppText>
                      </View>
                      {selectedApp.operating_days && (
                        <View style={styles.gridRow}>
                          <AppText variant="caption" color="secondary" style={styles.gridKey}>Operating Days:</AppText>
                          <AppText variant="body" color="primary" style={styles.gridVal}>
                            {formatOperatingDaysSummary(selectedApp.operating_days, {
                              fullWeekLabel: 'Every day (Mon – Sun)',
                            })}
                          </AppText>
                        </View>
                      )}
                      {selectedApp.contact_email && (
                        <View style={styles.gridRow}>
                          <AppText variant="caption" color="secondary" style={styles.gridKey}>Public Email:</AppText>
                          <AppText variant="body" color="primary" style={styles.gridVal}>{selectedApp.contact_email}</AppText>
                        </View>
                      )}
                      {selectedApp.contact_phone && (
                        <View style={styles.gridRow}>
                          <AppText variant="caption" color="secondary" style={styles.gridKey}>Public Phone:</AppText>
                          <AppText variant="body" color="primary" style={styles.gridVal}>{selectedApp.contact_phone}</AppText>
                        </View>
                      )}
                      {selectedApp.website && (
                        <View style={styles.gridRow}>
                          <AppText variant="caption" color="secondary" style={styles.gridKey}>Website:</AppText>
                          <AppText variant="body" color="primary" style={styles.gridVal}>{selectedApp.website}</AppText>
                        </View>
                      )}
                      {selectedApp.facilities_summary && (
                        <View style={styles.gridColumn}>
                          <AppText variant="caption" color="secondary" style={styles.gridKey}>Facilities Summary:</AppText>
                          <AppText variant="body" color="primary">{selectedApp.facilities_summary}</AppText>
                        </View>
                      )}
                    </View>
                  </View>

                  {/* Submission and Audit Timestamps */}
                  <View style={styles.detailSection}>
                    <AppText variant="label" color="brand" style={styles.sectionHeaderLabel}>
                      Review Record & Timestamps
                    </AppText>
                    <View style={styles.detailGrid}>
                      <View style={styles.gridRow}>
                        <AppText variant="caption" color="secondary" style={styles.gridKey}>Submitted At:</AppText>
                        <AppText variant="body" color="primary" style={styles.gridVal}>
                          {new Date(selectedApp.created_at).toLocaleString()}
                        </AppText>
                      </View>
                      {selectedApp.reviewed_at && (
                        <View style={styles.gridRow}>
                          <AppText variant="caption" color="secondary" style={styles.gridKey}>Reviewed At:</AppText>
                          <AppText variant="body" color="primary" style={styles.gridVal}>
                            {new Date(selectedApp.reviewed_at).toLocaleString()}
                          </AppText>
                        </View>
                      )}
                      {selectedApp.club_id && (
                        <View style={styles.gridRow}>
                          <AppText variant="caption" color="secondary" style={styles.gridKey}>Activated Club ID:</AppText>
                          <AppText variant="body" color="primary" style={styles.gridVal}>
                            {selectedApp.club_id}
                          </AppText>
                        </View>
                      )}
                    </View>
                  </View>
                </View>
              )}
            </ScrollView>

            {/* Modal Bottom Actions */}
            <View style={styles.modalActionButtons}>
              {selectedApp?.status === 'pending' ? (
                <>
                  <Button
                    label="Reject"
                    variant="outline"
                    onPress={() => openRejectModal(selectedApp)}
                    disabled={isApproving || isRejecting}
                    style={styles.modalRejectBtn}
                  />
                  <PlatformButton
                    size="md"
                    label={isApproving ? 'Approving...' : 'Approve & Activate'}
                    leftIcon={<CheckCircle2 size={15} color="#FFFFFF" />}
                    onPress={() => handleApprove(selectedApp)}
                    loading={isApproving}
                    disabled={isApproving || isRejecting}
                    style={styles.modalApproveBtn}
                  />
                </>
              ) : (
                <PlatformButton
                  size="md"
                  variant="outline"
                  label="Close"
                  onPress={() => setSelectedApp(null)}
                  fullWidth
                />
              )}
            </View>
          </View>
        </View>
      </Modal>

      {/* Reject Reason Modal */}
      <Modal
        visible={rejectModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setRejectModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.rejectDialogCard}>
            <View style={styles.rejectDialogHeader}>
              <XCircle size={22} color="#DC2626" />
              <AppText variant="heading3" color="primary" style={styles.rejectDialogTitle}>
                Reject Club Application
              </AppText>
            </View>
            <AppText variant="body" color="secondary" style={styles.rejectDialogSubtitle}>
              Please provide an optional reason for rejecting the application for &ldquo;{appToReject?.club_name}&rdquo;. This reason will be recorded on the application record.
            </AppText>

            <TextInput
              style={styles.rejectInput}
              multiline
              numberOfLines={4}
              placeholder="e.g. Incomplete facility credentials, duplicate registration, or unsupported region."
              placeholderTextColor="#8FA39E"
              value={rejectionReason}
              onChangeText={setRejectionReason}
              textAlignVertical="top"
            />

            <View style={styles.rejectDialogActions}>
              <Button
                label="Cancel"
                variant="outline"
                onPress={() => setRejectModalVisible(false)}
                disabled={isRejecting}
                style={styles.rejectDialogCancelBtn}
              />
              <Button
                label={isRejecting ? 'Rejecting...' : 'Confirm Rejection'}
                variant="danger"
                onPress={handleConfirmReject}
                loading={isRejecting}
                style={styles.rejectDialogConfirmBtn}
              />
            </View>
          </View>
        </View>
      </Modal>
    </PlatformShell>
  );
}

const styles = StyleSheet.create({
  // ─── Header Section ────────────────────────────────────────────────────────
  headerContainer: {
    width: '100%',
  },
  introSection: {
    paddingBottom: 10,
  },
  introText: {
    fontSize: 13,
    color: '#4B6358',
    lineHeight: 18,
    fontWeight: '400',
    flexWrap: 'wrap',
  },

  // ─── Filter Tabs (Single horizontal row, no wrapping/scrolling) ────────────
  tabsContainer: {
    flexDirection: 'row',
    flexWrap: 'nowrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 12,
    width: '100%',
  },
  tabsContainerNarrow: {
    gap: 6,
  },
  tabsContainerVeryNarrow: {
    gap: 4,
  },
  filterTab: {
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 0,
    minHeight: 34,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 18,
    backgroundColor: '#F1F5F9',
  },
  filterTabNarrow: {
    paddingHorizontal: 7,
    gap: 4,
  },
  filterTabVeryNarrow: {
    paddingHorizontal: 5,
    gap: 3,
    minHeight: 32,
  },
  filterTabActive: {
    backgroundColor: '#15803D',
  },
  filterTabText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: '#334155',
    flexShrink: 0,
  },
  filterTabTextNarrow: {
    fontSize: 11.5,
  },
  filterTabTextVeryNarrow: {
    fontSize: 11,
  },
  filterTabTextActive: {
    color: '#FFFFFF',
  },
  countPill: {
    borderRadius: 10,
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    minWidth: 18,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  countPillVeryNarrow: {
    paddingHorizontal: 4,
    minWidth: 15,
  },
  countPillInactive: {
    backgroundColor: '#E2E8F0',
  },
  countPillActive: {
    backgroundColor: '#166534',
  },
  countPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#475569',
  },
  countPillTextVeryNarrow: {
    fontSize: 10,
  },
  countPillTextActive: {
    color: '#FFFFFF',
  },
  countPillTextInactive: {
    color: '#475569',
  },
  listContent: {
    paddingBottom: 40,
    gap: 12,
  },

  // ─── Search and Filter Controls Row ────────────────────────────────────────
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 14,
    width: '100%',
  },
  searchBar: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    paddingHorizontal: 12,
    height: 44,
    ...Platform.select({
      web: {
        boxShadow: '0 1px 2px rgba(0,0,0,0.02)',
      },
    }),
  },
  searchIcon: {
    marginRight: 8,
    flexShrink: 0,
  },
  searchInput: {
    flex: 1,
    minWidth: 0,
    fontSize: 13.5,
    color: '#0F172A',
    paddingVertical: 0,
  },
  filterBtn: {
    width: 44,
    height: 44,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    ...Platform.select({
      web: {
        boxShadow: '0 1px 2px rgba(0,0,0,0.02)',
      },
    }),
  },

  // ─── Empty State Card ──────────────────────────────────────────────────────
  emptyCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#F1F5F9',
    paddingVertical: 48,
    paddingHorizontal: 24,
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
    ...Platform.select({
      web: {
        boxShadow: '0 1px 3px rgba(0,0,0,0.03)',
      },
      default: {
        elevation: 1,
      },
    }),
  },
  emptyContent: {
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
  },
  emptyTitle: {
    fontSize: 22,
    fontWeight: '700',
    color: '#0F172A',
    marginTop: 18,
    textAlign: 'center',
    letterSpacing: -0.3,
  },
  emptyDescription: {
    fontSize: 14,
    color: '#64748B',
    lineHeight: 20,
    marginTop: 8,
    textAlign: 'center',
    maxWidth: 320,
  },
  appCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: Radius.lg,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E2EBE6',
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 6,
  },
  clubTitleGroup: {
    flex: 1,
    minWidth: 0,
    marginRight: 10,
  },
  clubTitleRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
    minWidth: 0,
  },
  cardClubIcon: {
    marginRight: 2,
    marginTop: 2,
    flexShrink: 0,
  },
  clubNameText: {
    fontSize: 16,
    fontWeight: '700',
    flex: 1,
    minWidth: 0,
    flexShrink: 1,
  },
  refCode: {
    marginTop: 2,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    color: '#657B75',
    fontSize: 11,
  },
  shortDescText: {
    marginTop: 4,
    marginBottom: 8,
    lineHeight: 18,
  },
  detailsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    paddingTop: 10,
    borderTopWidth: 1,
    borderColor: '#F0F5F2',
    gap: 10,
  },
  infoCol: {
    flex: 1,
    minWidth: 120,
    maxWidth: '100%',
    gap: 6,
  },
  inlineItem: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
    minWidth: 0,
  },
  inlineIcon: {
    flexShrink: 0,
    marginTop: 2,
  },
  inlineText: {
    flex: 1,
    minWidth: 0,
    flexShrink: 1,
  },
  actionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderColor: '#F0F5F2',
    gap: 8,
  },
  detailsBtn: {
    borderColor: '#C3E5D4',
  },
  pendingActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
  },
  rejectMiniBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: Radius.md,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
  },
  rejectMiniText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#DC2626',
  },
  approveMiniBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: Radius.md,
    backgroundColor: '#18794E',
  },
  approveMiniText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.45)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: Spacing.md,
  },
  modalCard: {
    width: '100%',
    maxWidth: 680,
    maxHeight: '90%',
    backgroundColor: '#FFFFFF',
    borderRadius: Radius.xl,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.15,
    shadowRadius: 12,
    elevation: 8,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: Spacing.lg,
    borderBottomWidth: 1,
    borderBottomColor: '#E2EBE6',
    backgroundColor: '#FAFDFB',
  },
  modalHeaderTitleGroup: {
    flex: 1,
    marginRight: 12,
  },
  modalCloseBtn: {
    padding: 6,
    borderRadius: Radius.full,
    backgroundColor: '#EEF3F0',
  },
  modalScroll: {
    padding: Spacing.lg,
  },
  modalBody: {
    gap: Spacing.lg,
    paddingBottom: 20,
  },
  detailSection: {
    gap: 8,
  },
  statusBannerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  rejectionNotice: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: Radius.md,
    padding: Spacing.sm,
    marginTop: 6,
  },
  rejectionNoticeTitle: {
    fontWeight: '700',
    color: '#DC2626',
    marginBottom: 2,
  },
  rejectionNoticeText: {
    color: '#7F1D1D',
    fontSize: 13,
  },
  sectionHeaderLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: '#18794E',
    borderBottomWidth: 1,
    borderBottomColor: '#EAF6F0',
    paddingBottom: 4,
    marginBottom: 4,
  },
  detailGrid: {
    gap: 8,
  },
  gridRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 12,
  },
  gridColumn: {
    gap: 4,
  },
  gridKey: {
    fontSize: 12,
    fontWeight: '600',
    minWidth: 140,
  },
  gridVal: {
    flex: 1,
    textAlign: 'right',
    fontSize: 13,
  },
  modalActionButtons: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
    padding: Spacing.md,
    borderTopWidth: 1,
    borderTopColor: '#E2EBE6',
    backgroundColor: '#FAFDFB',
  },
  modalRejectBtn: {
    flex: 1,
    borderColor: '#DC2626',
  },
  modalApproveBtn: {
    flex: 1.6,
  },
  rejectDialogCard: {
    width: '100%',
    maxWidth: 480,
    backgroundColor: '#FFFFFF',
    borderRadius: Radius.lg,
    padding: Spacing.lg,
    gap: 12,
  },
  rejectDialogHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  rejectDialogTitle: {
    fontSize: 18,
    fontWeight: '700',
  },
  rejectDialogSubtitle: {
    fontSize: 13,
    lineHeight: 18,
  },
  rejectInput: {
    borderWidth: 1,
    borderColor: '#D7E5DE',
    borderRadius: Radius.md,
    padding: 10,
    fontSize: 13,
    color: '#122521',
    backgroundColor: '#F8FAF9',
    minHeight: 80,
  },
  rejectDialogActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
    marginTop: 6,
  },
  rejectDialogCancelBtn: {
    minWidth: 100,
  },
  rejectDialogConfirmBtn: {
    minWidth: 140,
  },
});
