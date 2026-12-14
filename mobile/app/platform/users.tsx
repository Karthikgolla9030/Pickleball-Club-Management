/**
 * Pickleball Multi-Club Platform — Platform Admin Users Directory
 *
 * Responsive, spacious mobile-first implementation matching visual reference and
 * standard Platform Admin layout conventions (Clubs, Support Tickets, Overview):
 * - Consistent content width: uses phone's full width with standard 16px gutters (no double margins)
 * - Page heading "Users" and subtitle "Manage all platform accounts and their access"
 * - 2 Summary KPI cards: Total Accounts (green), Active Accounts (blue) in responsive 2-col row
 * - Horizontally scrollable status filter tabs: All Accounts, Active, Inactive
 * - Search bar with placeholder "Search by full name, email, or user ID" + filter button
 * - User account cards:
 *   - Responsive layout: on narrow phones (< 380px), reflows into a vertical hierarchy
 *     so names and emails use full card width with zero truncation or ellipses; on wider
 *     screens (>= 380px), aligns badges and menu to the right
 *   - Avatar initials with soft pastel background
 *   - Complete email address with overflow-wrap: anywhere
 *   - Club association with Users icon
 *   - Status badge (ACTIVE/INACTIVE) and VERIFIED badge
 *   - 3-dots overflow action menu
 *   - Subtle divider line
 *   - Footer with "Joined DD/MM/YYYY" date and solid green "Inspect Account" action
 * - User detail inspection modal preserving all cross-club memberships and player profiles
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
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
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Eye,
  MoreVertical,
  Search,
  Shield,
  ShieldAlert,
  SlidersHorizontal,
  User,
  Users,
  X,
} from 'lucide-react-native';

import {
  AppText,
  Badge,
  Card,
  EmptyState,
  ErrorState,
  LoadingState,
  PlatformButton,
  PlatformShell,
  SearchInput,
} from '@/components';
import {
  PlatformUserItem,
  platformApplicationsApi,
} from '@/services/api/clubApplications';
import { usePlatformRealtimeSync } from '@/hooks/usePlatformRealtimeSync';
import { Radius, Spacing } from '@/theme';

type StatusFilter = 'all' | 'active' | 'inactive' | 'pending_approval' | 'rejected';
type ApplicationStatusFilter = 'all' | 'pending' | 'approved' | 'rejected';
type RoleFilter =
  | 'all'
  | 'player'
  | 'staff'
  | 'club_owner'
  | 'platform_admin'
  | 'club_applicant';
type VerificationFilter = 'all' | 'verified' | 'unverified';

const VALID_ROLE_FILTERS: readonly RoleFilter[] = [
  'all',
  'player',
  'staff',
  'club_owner',
  'platform_admin',
  'club_applicant',
];

function parseRoleParam(raw?: string | string[]): RoleFilter {
  const val = Array.isArray(raw) ? raw[0] : raw;
  const clean = typeof val === 'string' ? val.trim().toLowerCase() : '';
  if ((VALID_ROLE_FILTERS as readonly string[]).includes(clean)) {
    return clean as RoleFilter;
  }
  return 'all';
}

function parseStatusParam(raw?: string | string[]): StatusFilter {
  const val = Array.isArray(raw) ? raw[0] : raw;
  const clean = typeof val === 'string' ? val.trim().toLowerCase() : '';
  if (clean === 'pending' || clean === 'pending_approval') {
    return 'pending_approval';
  }
  if (clean === 'rejected') {
    return 'rejected';
  }
  if (clean === 'active' || clean === 'inactive' || clean === 'all') {
    return clean;
  }
  return 'all';
}

function getRoleSummaryLabels(role: RoleFilter): {
  title: string;
  subtitle: string;
  totalLabel: string;
  activeLabel: string;
  inactiveLabel: string;
  chipLabel: string;
} {
  switch (role) {
    case 'player':
      return {
        title: 'Registered Players',
        subtitle: 'Genuine authenticated player accounts',
        totalLabel: 'Total Player Accounts',
        activeLabel: 'Active Player Accounts',
        inactiveLabel: 'Inactive Player Accounts',
        chipLabel: 'Players',
      };
    case 'staff':
      return {
        title: 'Club Staff',
        subtitle: 'Club owners, managers, and staff accounts',
        totalLabel: 'Total Staff Accounts',
        activeLabel: 'Active Staff Accounts',
        inactiveLabel: 'Inactive Staff Accounts',
        chipLabel: 'Club Staff',
      };
    case 'club_owner':
      return {
        title: 'Club Owners',
        subtitle: 'Accounts holding club owner roles',
        totalLabel: 'Total Owner Accounts',
        activeLabel: 'Active Owner Accounts',
        inactiveLabel: 'Inactive Owner Accounts',
        chipLabel: 'Club Owners',
      };
    case 'platform_admin':
      return {
        title: 'Platform Admins',
        subtitle: 'Authorized platform administrator accounts',
        totalLabel: 'Total Admin Accounts',
        activeLabel: 'Active Admin Accounts',
        inactiveLabel: 'Inactive Admin Accounts',
        chipLabel: 'Platform Admins',
      };
    case 'club_applicant':
      return {
        title: 'Club Applicants',
        subtitle: 'Facility registration applicant accounts',
        totalLabel: 'Total Applicant Accounts',
        activeLabel: 'Active Accounts',
        inactiveLabel: 'Inactive Accounts',
        chipLabel: 'Club Applicants',
      };
    default:
      return {
        title: 'Users',
        subtitle: 'Manage all platform accounts and their access',
        totalLabel: 'Total Accounts',
        activeLabel: 'Active Accounts',
        inactiveLabel: 'Inactive Accounts',
        chipLabel: 'All Accounts',
      };
  }
}

function getRoleTheme(role?: string): { bg: string; text: string } {
  switch (role) {
    case 'platform_admin':
      return { bg: '#FEF3C7', text: '#B45309' };
    case 'club_owner':
      return { bg: '#EDE9FE', text: '#6D28D9' };
    case 'club_manager':
    case 'tournament_director':
    case 'staff_member':
      return { bg: '#E0F2FE', text: '#0369A1' };
    case 'club_applicant':
      return { bg: '#FCE7F3', text: '#BE185D' };
    default:
      return { bg: '#E6F4EA', text: '#15803D' };
  }
}

function formatJoinedDate(dateStr?: string | null): string {
  if (!dateStr) return '';
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return '';
  const day = String(d.getDate()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const year = d.getFullYear();
  return `${day}/${month}/${year}`;
}

function getAvatarInitial(name?: string | null, email?: string): string {
  if (name && name.trim()) {
    return name.trim().charAt(0).toUpperCase();
  }
  if (email && email.trim()) {
    return email.trim().charAt(0).toUpperCase();
  }
  return 'U';
}

function getAvatarTheme(seed: string): { bg: string; text: string } {
  const themes = [
    { bg: '#EDE9FE', text: '#7C3AED' }, // Lavender / Violet
    { bg: '#FEF3C7', text: '#D97706' }, // Amber / Yellow
    { bg: '#E0F2FE', text: '#0284C7' }, // Soft Sky Blue
    { bg: '#FEE2E2', text: '#DC2626' }, // Rose / Pink
    { bg: '#E6F4EA', text: '#15803D' }, // Soft Green
    { bg: '#F3E8FF', text: '#9333EA' }, // Soft Purple
  ];
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = seed.charCodeAt(i) + ((hash << 5) - hash);
  }
  const index = Math.abs(hash) % themes.length;
  return themes[index];
}

function getLatestClubApplication(user: PlatformUserItem) {
  return user.club_applications && user.club_applications.length > 0
    ? user.club_applications[0]
    : null;
}

function getEffectiveApplicationStatus(
  user: PlatformUserItem
): 'pending' | 'approved' | 'rejected' | null {
  const raw = (
    user.latest_club_application_status ||
    getLatestClubApplication(user)?.status ||
    ''
  )
    .trim()
    .toLowerCase();
  if (raw === 'pending' || raw === 'approved' || raw === 'rejected') {
    return raw;
  }
  return null;
}

function getApplicationBadgeVariant(
  status?: string | null
): 'warning' | 'success' | 'error' | 'default' {
  switch ((status || '').toLowerCase()) {
    case 'pending':
      return 'warning';
    case 'approved':
      return 'success';
    case 'rejected':
      return 'error';
    default:
      return 'default';
  }
}

function getUserCardStatusDisplay(user: PlatformUserItem): {
  label: string;
  dotColor: string;
  textColor: string;
} {
  const appStatus = getEffectiveApplicationStatus(user);
  const hasStaffMemberships = (user.club_memberships?.length || 0) > 0;
  const isUnapprovedApplicant =
    user.platform_role === 'club_applicant' ||
    (!hasStaffMemberships && (appStatus === 'pending' || appStatus === 'rejected'));

  if (isUnapprovedApplicant) {
    if (!user.is_active) {
      return {
        label: appStatus === 'rejected' ? 'Disabled · Rejected' : 'Disabled · Pending',
        dotColor: '#DC2626',
        textColor: '#DC2626',
      };
    }
    if (appStatus === 'rejected') {
      return {
        label: 'Application Rejected',
        dotColor: '#DC2626',
        textColor: '#B91C1C',
      };
    }
    if (appStatus === 'approved') {
      return {
        label: 'Approved',
        dotColor: '#15803D',
        textColor: '#15803D',
      };
    }
    return {
      label: 'Pending Approval',
      dotColor: '#D97706',
      textColor: '#B45309',
    };
  }

  return user.is_active
    ? { label: 'Active', dotColor: '#15803D', textColor: '#15803D' }
    : { label: 'Inactive', dotColor: '#DC2626', textColor: '#DC2626' };
}

function getClubAssociationText(user: PlatformUserItem): string {
  if (user.club_memberships && user.club_memberships.length > 0) {
    const primary = user.club_memberships[0].club_name;
    const totalExtra =
      user.club_memberships.length + (user.club_player_memberships?.length || 0) - 1;
    return totalExtra > 0 ? `${primary} (+${totalExtra})` : primary;
  }
  if (user.club_player_memberships && user.club_player_memberships.length > 0) {
    const primary = user.club_player_memberships[0].club_name;
    const totalExtra = user.club_player_memberships.length - 1;
    return totalExtra > 0 ? `${primary} (+${totalExtra})` : primary;
  }
  const latestApp = getLatestClubApplication(user);
  if (latestApp) {
    return `Applied: ${latestApp.club_name}`;
  }
  return 'No active clubs';
}

export default function PlatformUsersScreen() {
  const router = useRouter();
  const { role: roleParam, tab: tabParam } = useLocalSearchParams<{
    role?: string | string[];
    tab?: string | string[];
  }>();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();

  const [allUsers, setAllUsers] = useState<PlatformUserItem[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>(() => parseStatusParam(tabParam));
  const [roleFilter, setRoleFilter] = useState<RoleFilter>(() => parseRoleParam(roleParam));
  const [applicationStatusFilter, setApplicationStatusFilter] =
    useState<ApplicationStatusFilter>('all');
  const [verificationFilter, setVerificationFilter] = useState<VerificationFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      setDebouncedSearch('');
      return;
    }
    const timer = setTimeout(() => setDebouncedSearch(trimmed), 220);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  // Overall platform counts for telemetry cards
  const [platformMetrics, setPlatformMetrics] = useState({
    total: 0,
    active: 0,
    inactive: 0,
    registeredPlayers: 0,
    staff: 0,
    admins: 0,
    applicants: 0,
    pendingApplicants: 0,
    rejectedApplicants: 0,
  });

  useEffect(() => {
    setRoleFilter(parseRoleParam(roleParam));
  }, [roleParam]);

  useEffect(() => {
    setStatusFilter(parseStatusParam(tabParam));
  }, [tabParam]);

  const applyRoleFilter = useCallback(
    (nextRole: RoleFilter) => {
      setRoleFilter(nextRole);
      try {
        router.setParams({ role: nextRole === 'all' ? undefined : nextRole });
      } catch {
        // Ignore if router param mutation is unavailable
      }
    },
    [router]
  );

  const applyStatusFilter = useCallback(
    (nextStatus: StatusFilter) => {
      setStatusFilter(nextStatus);
      try {
        router.setParams({ tab: nextStatus === 'all' ? undefined : nextStatus });
      } catch {
        // Ignore if router param mutation is unavailable
      }
    },
    [router]
  );

  const clearAllFilters = useCallback(() => {
    setRoleFilter('all');
    setStatusFilter('all');
    setApplicationStatusFilter('all');
    setVerificationFilter('all');
    try {
      router.setParams({ role: undefined, tab: undefined });
    } catch {
      // Ignore
    }
  }, [router]);

  // User detail inspection modal
  const [selectedUser, setSelectedUser] = useState<PlatformUserItem | null>(null);

  // 3-dots action menu modal
  const [menuUser, setMenuUser] = useState<PlatformUserItem | null>(null);
  const [copiedNotice, setCopiedNotice] = useState<string | null>(null);

  // Advanced filter bottom modal
  const [isFilterModalOpen, setIsFilterModalOpen] = useState(false);

  // Horizontal category tabs auto-scroll refs
  const tabsScrollRef = useRef<ScrollView | null>(null);
  const tabsScrollWidthRef = useRef<number>(0);
  const tabLayoutsRef = useRef<Partial<Record<StatusFilter, { x: number; width: number }>>>({});

  const scrollTabIntoView = useCallback((tabKey: StatusFilter) => {
    const layout = tabLayoutsRef.current[tabKey];
    const viewportWidth = tabsScrollWidthRef.current;
    if (!layout || !tabsScrollRef.current || !viewportWidth) return;
    const targetX = Math.max(0, layout.x - Math.max(0, (viewportWidth - layout.width) / 2));
    tabsScrollRef.current.scrollTo({ x: targetX, animated: true });
  }, []);

  useEffect(() => {
    scrollTabIntoView(statusFilter);
  }, [statusFilter, scrollTabIntoView]);

  // Stale-response, request-cancellation & per-tab cache guards
  const requestSeqRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  const tabCacheRef = useRef<
    Map<
      string,
      {
        items: PlatformUserItem[];
        total: number;
        metrics: {
          total: number;
          active: number;
          inactive: number;
          registeredPlayers: number;
          staff: number;
          admins: number;
          applicants: number;
          pendingApplicants: number;
          rejectedApplicants: number;
        };
      }
    >
  >(new Map());

  const currentFilterKey = `${statusFilter}|${roleFilter}|${applicationStatusFilter}|${verificationFilter}|${debouncedSearch}`;

  const fetchUsers = useCallback(
    async (isRefresh = false, pageToLoad = 1, silent = false) => {
      const seq = ++requestSeqRef.current;
      if (pageToLoad === 1 && abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
      const controller = new AbortController();
      if (pageToLoad === 1) {
        abortControllerRef.current = controller;
      }

      if (isRefresh && pageToLoad === 1) {
        tabCacheRef.current.clear();
      }

      const cached =
        !isRefresh && !silent && pageToLoad === 1
          ? tabCacheRef.current.get(currentFilterKey)
          : undefined;

      if (pageToLoad > 1) {
        setIsLoadingMore(true);
      } else if (cached) {
        // Instant 0ms tab render from cache while revalidating silently against backend
        setAllUsers(cached.items);
        setTotalCount(cached.total);
        setPlatformMetrics(cached.metrics);
        setCurrentPage(1);
        setIsLoading(false);
      } else if (!silent) {
        if (isRefresh) {
          setIsRefreshing(true);
        } else {
          setAllUsers([]);
          setIsLoading(true);
        }
      }
      setError(null);

      try {
        const res = await platformApplicationsApi.listUsers({
          page: pageToLoad,
          pageSize: 50,
          category: statusFilter,
          isVerified:
            verificationFilter === 'verified'
              ? true
              : verificationFilter === 'unverified'
                ? false
                : undefined,
          role: roleFilter !== 'all' ? roleFilter : undefined,
          applicationStatus:
            applicationStatusFilter !== 'all' ? applicationStatusFilter : undefined,
          search: debouncedSearch || undefined,
          signal: controller.signal,
        });

        if (seq !== requestSeqRef.current) return;

        const items = res.items || [];
        const resolvedTotal = res.total ?? items.length;
        setCurrentPage(pageToLoad);
        setAllUsers((prev) => (pageToLoad > 1 ? [...prev, ...items] : items));
        setTotalCount(resolvedTotal);

        if (res.summary) {
          const nextMetrics = {
            total: res.summary.total,
            active: res.summary.active,
            inactive: res.summary.inactive,
            registeredPlayers: res.summary.registered_players,
            staff: res.summary.club_staff,
            admins: res.summary.platform_admins,
            applicants: res.summary.club_applicants,
            pendingApplicants: res.summary.pending_club_applicants ?? 0,
            rejectedApplicants: res.summary.rejected_club_applicants ?? 0,
          };
          setPlatformMetrics(nextMetrics);
          if (pageToLoad === 1) {
            tabCacheRef.current.set(currentFilterKey, {
              items,
              total: resolvedTotal,
              metrics: nextMetrics,
            });
          }
        }
      } catch (err: any) {
        if (seq !== requestSeqRef.current || err?.name === 'AbortError') return;
        const msg = err?.response?.data?.detail || err?.message || 'Failed to fetch platform users';
        setError(msg);
      } finally {
        if (seq === requestSeqRef.current) {
          setIsLoading(false);
          setIsRefreshing(false);
          setIsLoadingMore(false);
        }
      }
    },
    [
      currentFilterKey,
      statusFilter,
      roleFilter,
      applicationStatusFilter,
      verificationFilter,
      debouncedSearch,
    ]
  );

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    fetchUsers(false, 1);
  }, [fetchUsers]);

  const wasBlurredRef = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (wasBlurredRef.current) {
        wasBlurredRef.current = false;
        tabCacheRef.current.clear();
        fetchUsers(false, 1, true);
      }
      return () => {
        wasBlurredRef.current = true;
      };
    }, [fetchUsers])
  );

  usePlatformRealtimeSync(() => {
    tabCacheRef.current.clear();
    fetchUsers(false, 1, true);
  }, true);

  const filteredUsers = allUsers;

  const copyToClipboard = (text: string, label: string) => {
    if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(text);
    }
    setCopiedNotice(`Copied ${label}`);
    setTimeout(() => setCopiedNotice(null), 2500);
  };

  // Responsive breakpoints
  // Narrow phones (< 380px): reflow card elements vertically so name & email have full card width
  const isNarrowPhone = width < 380;
  const isSuperNarrow = width < 340;
  const hasActiveAdvancedFilters =
    roleFilter !== 'all' ||
    applicationStatusFilter !== 'all' ||
    verificationFilter !== 'all';
  const roleCopy = useMemo(() => getRoleSummaryLabels(roleFilter), [roleFilter]);

  return (
    <PlatformShell
      activeTab="users"
      title={roleCopy.title}
      onRefresh={() => fetchUsers(true)}
      isRefreshing={isRefreshing}
      scrollable={false}
    >
      <FlatList
        data={filteredUsers}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.listContent}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={() => fetchUsers(true)}
            tintColor="#15803D"
          />
        }
        ListHeaderComponent={
          <View style={styles.headerContainer}>
            {/* 1. Intro Subtitle */}
            <View style={styles.introSection}>
              <AppText style={styles.introText}>
                {roleCopy.subtitle}
              </AppText>
            </View>

            {/* 2. Account Summary Cards (Mutually exclusive: Total = Active + Inactive + Pending Approval) */}
            <View style={styles.summaryCardsRow}>
              {/* Total */}
              <View style={[styles.summaryCard, width < 640 && styles.summaryCardCompact]}>
                <View style={[styles.summaryIconBox, { backgroundColor: '#E6F4EA' }]}>
                  <Users size={19} color="#16A34A" strokeWidth={2.2} />
                </View>
                <View style={styles.summaryTextBox}>
                  <AppText style={styles.summaryLabel}>
                    {roleCopy.totalLabel}
                  </AppText>
                  <AppText style={styles.summaryValue}>{platformMetrics.total}</AppText>
                </View>
              </View>

              {/* Active */}
              <View style={[styles.summaryCard, width < 640 && styles.summaryCardCompact]}>
                <View style={[styles.summaryIconBox, { backgroundColor: '#E0F2FE' }]}>
                  <User size={19} color="#0284C7" strokeWidth={2.2} />
                </View>
                <View style={styles.summaryTextBox}>
                  <AppText style={styles.summaryLabel}>
                    {roleCopy.activeLabel}
                  </AppText>
                  <AppText style={styles.summaryValue}>{platformMetrics.active}</AppText>
                </View>
              </View>

              {/* Inactive */}
              <View style={[styles.summaryCard, width < 640 && styles.summaryCardCompact]}>
                <View style={[styles.summaryIconBox, { backgroundColor: '#FEE2E2' }]}>
                  <ShieldAlert size={19} color="#DC2626" strokeWidth={2.2} />
                </View>
                <View style={styles.summaryTextBox}>
                  <AppText style={styles.summaryLabel}>
                    {roleCopy.inactiveLabel}
                  </AppText>
                  <AppText style={styles.summaryValue}>{platformMetrics.inactive}</AppText>
                </View>
              </View>

              {/* Pending Approval */}
              <View style={[styles.summaryCard, width < 640 && styles.summaryCardCompact]}>
                <View style={[styles.summaryIconBox, { backgroundColor: '#FEF3C7' }]}>
                  <Clock size={19} color="#D97706" strokeWidth={2.2} />
                </View>
                <View style={styles.summaryTextBox}>
                  <AppText style={styles.summaryLabel}>
                    Pending Approval
                  </AppText>
                  <AppText style={styles.summaryValue}>{platformMetrics.pendingApplicants}</AppText>
                </View>
              </View>
            </View>

            {/* 3. Filter Tabs (Horizontally scrollable & auto-scrolls selected tab into view) */}
            <ScrollView
              ref={tabsScrollRef}
              horizontal
              showsHorizontalScrollIndicator={false}
              style={styles.tabsScroll}
              contentContainerStyle={styles.filterTabsRow}
              onLayout={(e) => {
                tabsScrollWidthRef.current = e.nativeEvent.layout.width;
                scrollTabIntoView(statusFilter);
              }}
            >
              {/* All Accounts */}
              <TouchableOpacity
                style={[
                  styles.filterTab,
                  statusFilter === 'all' ? styles.filterTabActive : styles.filterTabInactive,
                ]}
                onLayout={(e) => {
                  tabLayoutsRef.current.all = {
                    x: e.nativeEvent.layout.x,
                    width: e.nativeEvent.layout.width,
                  };
                  if (statusFilter === 'all') scrollTabIntoView('all');
                }}
                onPress={() => {
                  applyStatusFilter('all');
                  if (applicationStatusFilter === 'pending') {
                    setApplicationStatusFilter('all');
                  }
                }}
                activeOpacity={0.7}
                accessibilityRole="tab"
                accessibilityState={{ selected: statusFilter === 'all' }}
              >
                <AppText
                  style={[
                    styles.filterTabText,
                    statusFilter === 'all'
                      ? styles.filterTabTextActive
                      : styles.filterTabTextInactive,
                  ]}
                >
                  {roleFilter === 'all' ? 'All Accounts' : 'All'}
                </AppText>
                <View
                  style={[
                    styles.filterTabBadge,
                    statusFilter === 'all'
                      ? styles.filterTabBadgeActive
                      : styles.filterTabBadgeInactive,
                  ]}
                >
                  <AppText
                    style={[
                      styles.filterTabBadgeText,
                      statusFilter === 'all'
                        ? styles.filterTabBadgeTextActive
                        : styles.filterTabBadgeTextInactive,
                    ]}
                  >
                    {platformMetrics.total}
                  </AppText>
                </View>
              </TouchableOpacity>

              {/* Active */}
              <TouchableOpacity
                style={[
                  styles.filterTab,
                  statusFilter === 'active' ? styles.filterTabActive : styles.filterTabInactive,
                ]}
                onLayout={(e) => {
                  tabLayoutsRef.current.active = {
                    x: e.nativeEvent.layout.x,
                    width: e.nativeEvent.layout.width,
                  };
                  if (statusFilter === 'active') scrollTabIntoView('active');
                }}
                onPress={() => {
                  applyStatusFilter('active');
                  if (applicationStatusFilter === 'pending') {
                    setApplicationStatusFilter('all');
                  }
                }}
                activeOpacity={0.7}
                accessibilityRole="tab"
                accessibilityState={{ selected: statusFilter === 'active' }}
              >
                <AppText
                  style={[
                    styles.filterTabText,
                    statusFilter === 'active'
                      ? styles.filterTabTextActive
                      : styles.filterTabTextInactive,
                  ]}
                >
                  Active
                </AppText>
                <View
                  style={[
                    styles.filterTabBadge,
                    statusFilter === 'active'
                      ? styles.filterTabBadgeActive
                      : styles.filterTabBadgeInactive,
                  ]}
                >
                  <AppText
                    style={[
                      styles.filterTabBadgeText,
                      statusFilter === 'active'
                        ? styles.filterTabBadgeTextActive
                        : styles.filterTabBadgeTextInactive,
                    ]}
                  >
                    {platformMetrics.active}
                  </AppText>
                </View>
              </TouchableOpacity>

              {/* Inactive */}
              <TouchableOpacity
                style={[
                  styles.filterTab,
                  statusFilter === 'inactive' ? styles.filterTabActive : styles.filterTabInactive,
                ]}
                onLayout={(e) => {
                  tabLayoutsRef.current.inactive = {
                    x: e.nativeEvent.layout.x,
                    width: e.nativeEvent.layout.width,
                  };
                  if (statusFilter === 'inactive') scrollTabIntoView('inactive');
                }}
                onPress={() => {
                  applyStatusFilter('inactive');
                  if (applicationStatusFilter === 'pending') {
                    setApplicationStatusFilter('all');
                  }
                }}
                activeOpacity={0.7}
                accessibilityRole="tab"
                accessibilityState={{ selected: statusFilter === 'inactive' }}
              >
                <AppText
                  style={[
                    styles.filterTabText,
                    statusFilter === 'inactive'
                      ? styles.filterTabTextActive
                      : styles.filterTabTextInactive,
                  ]}
                >
                  Inactive
                </AppText>
                <View
                  style={[
                    styles.filterTabBadge,
                    statusFilter === 'inactive'
                      ? styles.filterTabBadgeActive
                      : styles.filterTabBadgeInactive,
                  ]}
                >
                  <AppText
                    style={[
                      styles.filterTabBadgeText,
                      statusFilter === 'inactive'
                        ? styles.filterTabBadgeTextActive
                        : styles.filterTabBadgeTextInactive,
                    ]}
                  >
                    {platformMetrics.inactive}
                  </AppText>
                </View>
              </TouchableOpacity>

              {/* Pending Approval */}
              <TouchableOpacity
                style={[
                  styles.filterTab,
                  statusFilter === 'pending_approval'
                    ? styles.filterTabActive
                    : styles.filterTabInactive,
                ]}
                onLayout={(e) => {
                  tabLayoutsRef.current.pending_approval = {
                    x: e.nativeEvent.layout.x,
                    width: e.nativeEvent.layout.width,
                  };
                  if (statusFilter === 'pending_approval') {
                    scrollTabIntoView('pending_approval');
                  }
                }}
                onPress={() => {
                  applyStatusFilter('pending_approval');
                  setApplicationStatusFilter('all');
                }}
                activeOpacity={0.7}
                accessibilityRole="tab"
                accessibilityState={{ selected: statusFilter === 'pending_approval' }}
              >
                <AppText
                  style={[
                    styles.filterTabText,
                    statusFilter === 'pending_approval'
                      ? styles.filterTabTextActive
                      : styles.filterTabTextInactive,
                  ]}
                >
                  Pending Approval
                </AppText>
                <View
                  style={[
                    styles.filterTabBadge,
                    statusFilter === 'pending_approval'
                      ? styles.filterTabBadgeActive
                      : styles.filterTabBadgeInactive,
                  ]}
                >
                  <AppText
                    style={[
                      styles.filterTabBadgeText,
                      statusFilter === 'pending_approval'
                        ? styles.filterTabBadgeTextActive
                        : styles.filterTabBadgeTextInactive,
                    ]}
                  >
                    {platformMetrics.pendingApplicants}
                  </AppText>
                </View>
              </TouchableOpacity>

              {/* Rejected Applicants (shown whenever rejected applicants exist or selected) */}
              {(platformMetrics.rejectedApplicants > 0 || statusFilter === 'rejected') && (
                <TouchableOpacity
                  style={[
                    styles.filterTab,
                    statusFilter === 'rejected'
                      ? styles.filterTabActive
                      : styles.filterTabInactive,
                  ]}
                  onLayout={(e) => {
                    tabLayoutsRef.current.rejected = {
                      x: e.nativeEvent.layout.x,
                      width: e.nativeEvent.layout.width,
                    };
                    if (statusFilter === 'rejected') {
                      scrollTabIntoView('rejected');
                    }
                  }}
                  onPress={() => {
                    applyStatusFilter('rejected');
                    setApplicationStatusFilter('all');
                  }}
                  activeOpacity={0.7}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: statusFilter === 'rejected' }}
                >
                  <AppText
                    style={[
                      styles.filterTabText,
                      statusFilter === 'rejected'
                        ? styles.filterTabTextActive
                        : styles.filterTabTextInactive,
                    ]}
                  >
                    Rejected
                  </AppText>
                  <View
                    style={[
                      styles.filterTabBadge,
                      statusFilter === 'rejected'
                        ? styles.filterTabBadgeActive
                        : styles.filterTabBadgeInactive,
                    ]}
                  >
                    <AppText
                      style={[
                        styles.filterTabBadgeText,
                        statusFilter === 'rejected'
                          ? styles.filterTabBadgeTextActive
                          : styles.filterTabBadgeTextInactive,
                      ]}
                    >
                      {platformMetrics.rejectedApplicants}
                    </AppText>
                  </View>
                </TouchableOpacity>
              )}
            </ScrollView>

            {/* 4. Search Field & Filter Button */}
            <View style={styles.searchRow}>
              <SearchInput
                containerStyle={styles.searchBar}
                inputStyle={styles.searchInput}
                iconSize={18}
                iconColor="#94A3B8"
                iconStyle={styles.searchIcon}
                clearIconSize={16}
                clearIconColor="#94A3B8"
                placeholder="Search by full name, email, or user ID"
                placeholderTextColor="#94A3B8"
                value={searchQuery}
                onChangeText={setSearchQuery}
                clearAccessibilityLabel="Clear search input"
              />

              <TouchableOpacity
                style={[
                  styles.filterIconButton,
                  hasActiveAdvancedFilters && styles.filterIconButtonHighlighted,
                ]}
                onPress={() => setIsFilterModalOpen(true)}
                activeOpacity={0.7}
                accessibilityLabel="Filter accounts by role and verification status"
              >
                <SlidersHorizontal
                  size={18}
                  color={hasActiveAdvancedFilters ? '#15803D' : '#475569'}
                />
                {hasActiveAdvancedFilters && <View style={styles.filterActiveDot} />}
              </TouchableOpacity>
            </View>

            {/* Compact inline filter chips (unobtrusive, individual clear) */}
            {hasActiveAdvancedFilters && (
              <View style={styles.compactChipsRow}>
                {roleFilter !== 'all' && (
                  <TouchableOpacity
                    style={styles.compactChip}
                    onPress={() => applyRoleFilter('all')}
                    activeOpacity={0.7}
                    accessibilityRole="button"
                    accessibilityLabel={`Clear ${roleCopy.chipLabel} filter`}
                  >
                    <AppText style={styles.compactChipText}>{roleCopy.chipLabel}</AppText>
                    <X size={13} color="#15803D" strokeWidth={2.4} />
                  </TouchableOpacity>
                )}
                {applicationStatusFilter !== 'all' && (
                  <TouchableOpacity
                    style={styles.compactChip}
                    onPress={() => setApplicationStatusFilter('all')}
                    activeOpacity={0.7}
                    accessibilityRole="button"
                    accessibilityLabel={`Clear ${applicationStatusFilter} application status filter`}
                  >
                    <AppText style={styles.compactChipText}>
                      App: {applicationStatusFilter.charAt(0).toUpperCase() + applicationStatusFilter.slice(1)}
                    </AppText>
                    <X size={13} color="#15803D" strokeWidth={2.4} />
                  </TouchableOpacity>
                )}
                {verificationFilter !== 'all' && (
                  <TouchableOpacity
                    style={styles.compactChip}
                    onPress={() => setVerificationFilter('all')}
                    activeOpacity={0.7}
                    accessibilityRole="button"
                    accessibilityLabel={`Clear ${verificationFilter} filter`}
                  >
                    <AppText style={styles.compactChipText}>
                      {verificationFilter === 'verified' ? 'Verified' : 'Unverified'}
                    </AppText>
                    <X size={13} color="#15803D" strokeWidth={2.4} />
                  </TouchableOpacity>
                )}
              </View>
            )}
          </View>
        }
        ListEmptyComponent={
          isLoading ? (
            <LoadingState message="Loading platform users directory..." />
          ) : error ? (
            <ErrorState message={error} onRetry={() => fetchUsers(true)} />
          ) : (
            <Card style={styles.emptyCard}>
              <EmptyState
                icon="👥"
                title="No Users Found"
                description={
                  searchQuery
                    ? `No users match the search "${searchQuery}".`
                    : 'There are currently no registered users matching the selected filters.'
                }
              />
            </Card>
          )
        }
        renderItem={({ item }) => {
          const displayName = item.full_name || 'Unnamed User';
          const initial = getAvatarInitial(displayName, item.email);
          const avatarTheme = getAvatarTheme(displayName + item.email);
          const clubAssociation = getClubAssociationText(item);
          const cardStatus = getUserCardStatusDisplay(item);
          const effectiveAppStatus = getEffectiveApplicationStatus(item);
          const showSecondaryAppBadge =
            item.platform_role !== 'club_applicant' &&
            (item.club_memberships?.length || 0) === 0 &&
            (effectiveAppStatus === 'pending' || effectiveAppStatus === 'rejected');

          return (
            <Card style={styles.userCard}>
              {/* Top Row: Avatar on left, Name & Email in middle, 3-dots on right */}
              <View style={styles.cardTopRow}>
                {/* Left: Circular pastel avatar */}
                <View style={[styles.avatarCircle, { backgroundColor: avatarTheme.bg }]}>
                  <AppText style={[styles.avatarInitial, { color: avatarTheme.text }]}>
                    {initial}
                  </AppText>
                </View>

                {/* Middle: Name, Role Badge & Email with natural wrapping */}
                <View style={styles.userInfoCol}>
                  <View style={styles.userNameRoleRow}>
                    <AppText style={styles.userName}>
                      {displayName}
                    </AppText>
                    <View
                      style={[
                        styles.rolePill,
                        { backgroundColor: getRoleTheme(item.platform_role).bg },
                      ]}
                    >
                      <AppText
                        style={[
                          styles.rolePillText,
                          { color: getRoleTheme(item.platform_role).text },
                        ]}
                      >
                        {item.platform_role_label || 'Player'}
                      </AppText>
                    </View>
                    {showSecondaryAppBadge && (
                      <View
                        style={[
                          styles.rolePill,
                          {
                            backgroundColor:
                              effectiveAppStatus === 'rejected' ? '#FEE2E2' : '#FEF3C7',
                          },
                        ]}
                      >
                        <AppText
                          style={[
                            styles.rolePillText,
                            {
                              color:
                                effectiveAppStatus === 'rejected' ? '#B91C1C' : '#B45309',
                            },
                          ]}
                        >
                          {effectiveAppStatus === 'rejected'
                            ? 'Club App Rejected'
                            : 'Club App Pending'}
                        </AppText>
                      </View>
                    )}
                  </View>
                  <AppText style={styles.userEmail}>
                    {item.email}
                  </AppText>
                </View>

                {/* Top-Right: 3-dots Menu Button */}
                <TouchableOpacity
                  style={styles.moreButton}
                  onPress={() => setMenuUser(item)}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  accessibilityLabel={`Account options for ${displayName}`}
                >
                  <MoreVertical size={18} color="#64748B" />
                </TouchableOpacity>
              </View>

              {/* Lower Info Row: Club info on left, plain status with dot on right (directly above Inspect button) */}
              <View
                style={[
                  styles.cardMetaStatusRow,
                  isSuperNarrow && styles.cardMetaStatusRowNarrow,
                ]}
              >
                <View style={styles.metaRow}>
                  <Users size={14} color="#64748B" style={styles.metaIcon} />
                  <AppText style={styles.metaTextItalic}>
                    {clubAssociation}
                  </AppText>
                </View>

                {/* Right: Plain status text with small colored dot (separates login account vs club application status) */}
                <View style={styles.statusIndicatorRow}>
                  <View
                    style={[
                      styles.statusDot,
                      { backgroundColor: cardStatus.dotColor },
                    ]}
                  />
                  <AppText
                    style={[
                      styles.statusText,
                      { color: cardStatus.textColor },
                    ]}
                  >
                    {cardStatus.label}
                  </AppText>
                </View>
              </View>

              {/* Subtle Horizontal Divider */}
              <View style={styles.cardDivider} />

              {/* Bottom Action Row: Joined date on left, Inspect Account button on right */}
              <View
                style={[
                  styles.cardBottomRow,
                  isSuperNarrow && styles.cardBottomRowStacked,
                ]}
              >
                <View style={styles.joinedDateRow}>
                  <Calendar size={14} color="#64748B" />
                  <AppText style={styles.joinedDateText}>
                    Joined {formatJoinedDate(item.created_at)}
                  </AppText>
                </View>

                <PlatformButton
                  size="sm"
                  variant="primary"
                  label="Inspect Account"
                  leftIcon={<Eye size={14} color="#FFFFFF" strokeWidth={2.2} />}
                  onPress={() => setSelectedUser(item)}
                  style={isSuperNarrow ? styles.inspectBtnFullWidth : undefined}
                  accessibilityLabel={`Inspect account for ${displayName}`}
                />
              </View>
            </Card>
          );
        }}
        ListFooterComponent={
          allUsers.length < totalCount ? (
            <View style={{ paddingVertical: 12, alignItems: 'center' }}>
              <PlatformButton
                size="sm"
                variant="secondary"
                label={isLoadingMore ? 'Loading more accounts...' : `Load more (${allUsers.length} of ${totalCount})`}
                disabled={isLoadingMore}
                onPress={() => fetchUsers(false, currentPage + 1)}
              />
            </View>
          ) : null
        }
      />

      {/* ─── 3-Dots Quick Actions Bottom Sheet ──────────────────────────────── */}
      <Modal
        visible={!!menuUser}
        animationType="fade"
        transparent
        onRequestClose={() => setMenuUser(null)}
      >
        <TouchableOpacity
          style={styles.sheetOverlay}
          activeOpacity={1}
          onPress={() => setMenuUser(null)}
        >
          <View style={styles.sheetContainer} onStartShouldSetResponder={() => true}>
            <View style={styles.sheetHeader}>
              <View style={styles.sheetHeaderTitleGroup}>
                <AppText style={styles.sheetTitle} numberOfLines={1}>
                  {menuUser?.full_name || 'Account Actions'}
                </AppText>
                <AppText style={styles.sheetSubtitle} numberOfLines={1}>
                  {menuUser?.email}
                </AppText>
              </View>
              <TouchableOpacity
                onPress={() => setMenuUser(null)}
                style={styles.sheetCloseBtn}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <X size={18} color="#64748B" />
              </TouchableOpacity>
            </View>

            <View style={styles.sheetBody}>
              {/* Option 1: Inspect Details */}
              <TouchableOpacity
                style={styles.sheetActionItem}
                onPress={() => {
                  const target = menuUser;
                  setMenuUser(null);
                  if (target) setSelectedUser(target);
                }}
                activeOpacity={0.7}
              >
                <View style={[styles.sheetActionIcon, { backgroundColor: '#E6F4EA' }]}>
                  <Eye size={18} color="#15803D" />
                </View>
                <View style={styles.sheetActionTextCol}>
                  <AppText style={styles.sheetActionLabel}>Inspect Full Account</AppText>
                  <AppText style={styles.sheetActionDesc}>
                    View profile, club roles, ratings, and telemetry
                  </AppText>
                </View>
              </TouchableOpacity>

              {/* Option 2: Copy Email */}
              <TouchableOpacity
                style={styles.sheetActionItem}
                onPress={() => {
                  if (menuUser) {
                    copyToClipboard(menuUser.email, 'email address');
                  }
                }}
                activeOpacity={0.7}
              >
                <View style={[styles.sheetActionIcon, { backgroundColor: '#E0F2FE' }]}>
                  <Copy size={18} color="#0284C7" />
                </View>
                <View style={styles.sheetActionTextCol}>
                  <AppText style={styles.sheetActionLabel}>Copy Email Address</AppText>
                  <AppText style={styles.sheetActionDesc}>{menuUser?.email}</AppText>
                </View>
              </TouchableOpacity>

              {/* Option 3: Copy User ID */}
              <TouchableOpacity
                style={styles.sheetActionItem}
                onPress={() => {
                  if (menuUser) {
                    copyToClipboard(menuUser.id, 'User UUID');
                  }
                }}
                activeOpacity={0.7}
              >
                <View style={[styles.sheetActionIcon, { backgroundColor: '#F1F5F9' }]}>
                  <Shield size={18} color="#475569" />
                </View>
                <View style={styles.sheetActionTextCol}>
                  <AppText style={styles.sheetActionLabel}>Copy User UUID</AppText>
                  <AppText style={styles.sheetActionDesc}>{menuUser?.id}</AppText>
                </View>
              </TouchableOpacity>

              {copiedNotice && (
                <View style={styles.copiedToast}>
                  <Check size={14} color="#15803D" />
                  <AppText style={styles.copiedToastText}>{copiedNotice}</AppText>
                </View>
              )}
            </View>

            <TouchableOpacity
              style={styles.sheetCancelBtn}
              onPress={() => setMenuUser(null)}
              activeOpacity={0.8}
            >
              <AppText style={styles.sheetCancelText}>Cancel</AppText>
            </TouchableOpacity>
          </View>
        </TouchableOpacity>
      </Modal>

      {/* ─── Advanced Filter Modal ───────────────────────────────────────────── */}
      <Modal
        visible={isFilterModalOpen}
        animationType="fade"
        transparent
        onRequestClose={() => setIsFilterModalOpen(false)}
      >
        <TouchableOpacity
          style={styles.sheetOverlay}
          activeOpacity={1}
          onPress={() => setIsFilterModalOpen(false)}
        >
          <View style={styles.sheetContainer} onStartShouldSetResponder={() => true}>
            <View style={styles.sheetHeader}>
              <View style={styles.sheetHeaderTitleGroup}>
                <AppText style={styles.sheetTitle}>Filter Accounts</AppText>
                <AppText style={styles.sheetSubtitle}>
                  Refine platform user list by role & verification
                </AppText>
              </View>
              <TouchableOpacity
                onPress={() => setIsFilterModalOpen(false)}
                style={styles.sheetCloseBtn}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <X size={18} color="#64748B" />
              </TouchableOpacity>
            </View>

            <View style={styles.modalFilterBody}>
              {/* Role Filter */}
              <AppText style={styles.filterGroupTitle}>Account Role</AppText>
              <View style={styles.filterPillGroup}>
                <TouchableOpacity
                  style={[
                    styles.modalFilterPill,
                    roleFilter === 'all' && styles.modalFilterPillActive,
                  ]}
                  onPress={() => applyRoleFilter('all')}
                >
                  <AppText
                    style={[
                      styles.modalFilterPillText,
                      roleFilter === 'all' && styles.modalFilterPillTextActive,
                    ]}
                  >
                    All Accounts
                  </AppText>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[
                    styles.modalFilterPill,
                    roleFilter === 'player' && styles.modalFilterPillActive,
                  ]}
                  onPress={() => applyRoleFilter('player')}
                >
                  <AppText
                    style={[
                      styles.modalFilterPillText,
                      roleFilter === 'player' && styles.modalFilterPillTextActive,
                    ]}
                  >
                    Players
                  </AppText>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[
                    styles.modalFilterPill,
                    roleFilter === 'staff' && styles.modalFilterPillActive,
                  ]}
                  onPress={() => applyRoleFilter('staff')}
                >
                  <AppText
                    style={[
                      styles.modalFilterPillText,
                      roleFilter === 'staff' && styles.modalFilterPillTextActive,
                    ]}
                  >
                    Club Staff
                  </AppText>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[
                    styles.modalFilterPill,
                    roleFilter === 'club_owner' && styles.modalFilterPillActive,
                  ]}
                  onPress={() => applyRoleFilter('club_owner')}
                >
                  <AppText
                    style={[
                      styles.modalFilterPillText,
                      roleFilter === 'club_owner' && styles.modalFilterPillTextActive,
                    ]}
                  >
                    Club Owners
                  </AppText>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[
                    styles.modalFilterPill,
                    roleFilter === 'platform_admin' && styles.modalFilterPillActive,
                  ]}
                  onPress={() => applyRoleFilter('platform_admin')}
                >
                  <AppText
                    style={[
                      styles.modalFilterPillText,
                      roleFilter === 'platform_admin' && styles.modalFilterPillTextActive,
                    ]}
                  >
                    Platform Admins
                  </AppText>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[
                    styles.modalFilterPill,
                    roleFilter === 'club_applicant' && styles.modalFilterPillActive,
                  ]}
                  onPress={() => applyRoleFilter('club_applicant')}
                >
                  <AppText
                    style={[
                      styles.modalFilterPillText,
                      roleFilter === 'club_applicant' && styles.modalFilterPillTextActive,
                    ]}
                  >
                    Club Applicants
                  </AppText>
                </TouchableOpacity>
              </View>

              {/* Status Filter */}
              <AppText style={[styles.filterGroupTitle, { marginTop: 14 }]}>
                Account Category
              </AppText>
              <View style={styles.filterPillGroup}>
                <TouchableOpacity
                  style={[
                    styles.modalFilterPill,
                    statusFilter === 'all' && styles.modalFilterPillActive,
                  ]}
                  onPress={() => applyStatusFilter('all')}
                >
                  <AppText
                    style={[
                      styles.modalFilterPillText,
                      statusFilter === 'all' && styles.modalFilterPillTextActive,
                    ]}
                  >
                    All Accounts
                  </AppText>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[
                    styles.modalFilterPill,
                    statusFilter === 'active' && styles.modalFilterPillActive,
                  ]}
                  onPress={() => applyStatusFilter('active')}
                >
                  <AppText
                    style={[
                      styles.modalFilterPillText,
                      statusFilter === 'active' && styles.modalFilterPillTextActive,
                    ]}
                  >
                    Active Only
                  </AppText>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[
                    styles.modalFilterPill,
                    statusFilter === 'inactive' && styles.modalFilterPillActive,
                  ]}
                  onPress={() => applyStatusFilter('inactive')}
                >
                  <AppText
                    style={[
                      styles.modalFilterPillText,
                      statusFilter === 'inactive' && styles.modalFilterPillTextActive,
                    ]}
                  >
                    Inactive Only
                  </AppText>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[
                    styles.modalFilterPill,
                    statusFilter === 'pending_approval' && styles.modalFilterPillActive,
                  ]}
                  onPress={() => applyStatusFilter('pending_approval')}
                >
                  <AppText
                    style={[
                      styles.modalFilterPillText,
                      statusFilter === 'pending_approval' && styles.modalFilterPillTextActive,
                    ]}
                  >
                    Pending Approval
                  </AppText>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[
                    styles.modalFilterPill,
                    statusFilter === 'rejected' && styles.modalFilterPillActive,
                  ]}
                  onPress={() => applyStatusFilter('rejected')}
                >
                  <AppText
                    style={[
                      styles.modalFilterPillText,
                      statusFilter === 'rejected' && styles.modalFilterPillTextActive,
                    ]}
                  >
                    Rejected Applicants
                  </AppText>
                </TouchableOpacity>
              </View>

              {/* Club Application Status Filter */}
              <AppText style={[styles.filterGroupTitle, { marginTop: 14 }]}>
                Club Application Status
              </AppText>
              <View style={styles.filterPillGroup}>
                {(
                  [
                    { key: 'all', label: 'All Applications' },
                    { key: 'pending', label: 'Pending Review' },
                    { key: 'approved', label: 'Approved' },
                    { key: 'rejected', label: 'Rejected' },
                  ] as const
                ).map((opt) => {
                  const isSelected =
                    opt.key === 'pending'
                      ? applicationStatusFilter === 'pending' || statusFilter === 'pending_approval'
                      : opt.key === 'rejected'
                        ? applicationStatusFilter === 'rejected' || statusFilter === 'rejected'
                        : applicationStatusFilter === opt.key &&
                          (opt.key !== 'all' ||
                            (statusFilter !== 'pending_approval' && statusFilter !== 'rejected'));
                  return (
                    <TouchableOpacity
                      key={opt.key}
                      style={[
                        styles.modalFilterPill,
                        isSelected && styles.modalFilterPillActive,
                      ]}
                      onPress={() => {
                        if (opt.key === 'pending') {
                          applyStatusFilter('pending_approval');
                          setApplicationStatusFilter('all');
                        } else if (opt.key === 'rejected') {
                          applyStatusFilter('rejected');
                          setApplicationStatusFilter('all');
                        } else {
                          if (statusFilter === 'pending_approval' || statusFilter === 'rejected') {
                            applyStatusFilter('all');
                          }
                          setApplicationStatusFilter(opt.key);
                        }
                      }}
                    >
                      <AppText
                        style={[
                          styles.modalFilterPillText,
                          isSelected && styles.modalFilterPillTextActive,
                        ]}
                      >
                        {opt.label}
                      </AppText>
                    </TouchableOpacity>
                  );
                })}
              </View>

              {/* Verification Filter */}
              <AppText style={[styles.filterGroupTitle, { marginTop: 14 }]}>
                Email Verification
              </AppText>
              <View style={styles.filterPillGroup}>
                <TouchableOpacity
                  style={[
                    styles.modalFilterPill,
                    verificationFilter === 'all' && styles.modalFilterPillActive,
                  ]}
                  onPress={() => setVerificationFilter('all')}
                >
                  <AppText
                    style={[
                      styles.modalFilterPillText,
                      verificationFilter === 'all' && styles.modalFilterPillTextActive,
                    ]}
                  >
                    All Accounts
                  </AppText>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[
                    styles.modalFilterPill,
                    verificationFilter === 'verified' && styles.modalFilterPillActive,
                  ]}
                  onPress={() => setVerificationFilter('verified')}
                >
                  <AppText
                    style={[
                      styles.modalFilterPillText,
                      verificationFilter === 'verified' && styles.modalFilterPillTextActive,
                    ]}
                  >
                    Verified Only
                  </AppText>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[
                    styles.modalFilterPill,
                    verificationFilter === 'unverified' && styles.modalFilterPillActive,
                  ]}
                  onPress={() => setVerificationFilter('unverified')}
                >
                  <AppText
                    style={[
                      styles.modalFilterPillText,
                      verificationFilter === 'unverified' && styles.modalFilterPillTextActive,
                    ]}
                  >
                    Unverified Only
                  </AppText>
                </TouchableOpacity>
              </View>
            </View>

            <View style={styles.filterActionButtons}>
              <TouchableOpacity
                style={styles.filterResetBtn}
                onPress={() => {
                  clearAllFilters();
                  setIsFilterModalOpen(false);
                }}
              >
                <AppText style={styles.filterResetText}>Clear filters</AppText>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.filterApplyBtn}
                onPress={() => setIsFilterModalOpen(false)}
              >
                <AppText style={styles.filterApplyText}>Apply Filters</AppText>
              </TouchableOpacity>
            </View>
          </View>
        </TouchableOpacity>
      </Modal>

      {/* ─── User Detail Inspection Modal ────────────────────────────────────── */}
      <Modal
        visible={!!selectedUser}
        animationType="slide"
        transparent
        onRequestClose={() => setSelectedUser(null)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <View style={styles.modalHeaderTitleGroup}>
                <AppText variant="heading3" color="primary">
                  {selectedUser?.full_name || selectedUser?.email}
                </AppText>
                <AppText variant="caption" color="secondary">
                  User ID: {selectedUser?.id}
                </AppText>
              </View>
              <TouchableOpacity
                onPress={() => setSelectedUser(null)}
                style={styles.modalCloseBtn}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                accessibilityLabel="Close dialog"
              >
                <X size={18} color="#4B5563" strokeWidth={2.2} />
              </TouchableOpacity>
            </View>

            <ScrollView style={styles.modalScroll} showsVerticalScrollIndicator={false}>
              {selectedUser && (
                <View style={styles.modalBody}>
                  {/* Account Information Section */}
                  <View style={styles.modalSection}>
                    <AppText style={styles.sectionHeaderLabel}>
                      Account Information
                    </AppText>
                    <View style={styles.detailGrid}>
                      <View style={styles.gridRow}>
                        <AppText variant="caption" color="secondary" style={styles.gridKey}>
                          Email Address:
                        </AppText>
                        <AppText variant="body" color="primary" style={styles.gridVal}>
                          {selectedUser.email}
                        </AppText>
                      </View>
                      <View style={styles.gridRow}>
                        <AppText variant="caption" color="secondary" style={styles.gridKey}>
                          Full Name:
                        </AppText>
                        <AppText variant="body" color="primary" style={styles.gridVal}>
                          {selectedUser.full_name || 'Not provided'}
                        </AppText>
                      </View>
                      <View style={styles.gridRow}>
                        <AppText variant="caption" color="secondary" style={styles.gridKey}>
                          Login Account Status:
                        </AppText>
                        <Badge
                          label={selectedUser.is_active ? 'ACTIVE (ENABLED)' : 'INACTIVE (DISABLED)'}
                          variant={selectedUser.is_active ? 'success' : 'error'}
                          size="sm"
                        />
                      </View>
                      {(selectedUser.platform_role === 'club_applicant' ||
                        (selectedUser.club_applications &&
                          selectedUser.club_applications.length > 0)) && (
                        <View style={styles.gridRow}>
                          <AppText variant="caption" color="secondary" style={styles.gridKey}>
                            Club Application Status:
                          </AppText>
                          <Badge
                            label={
                              selectedUser.latest_club_application_status_label ||
                              getLatestClubApplication(selectedUser)?.status_label ||
                              'Pending Review'
                            }
                            variant={getApplicationBadgeVariant(
                              getEffectiveApplicationStatus(selectedUser) || 'pending'
                            )}
                            size="sm"
                          />
                        </View>
                      )}
                      <View style={styles.gridRow}>
                        <AppText variant="caption" color="secondary" style={styles.gridKey}>
                          Email Verified:
                        </AppText>
                        <Badge
                          label={selectedUser.is_verified ? 'VERIFIED' : 'UNVERIFIED'}
                          variant={selectedUser.is_verified ? 'success' : 'default'}
                          size="sm"
                        />
                      </View>
                      <View style={styles.gridRow}>
                        <AppText variant="caption" color="secondary" style={styles.gridKey}>
                          Registration Date:
                        </AppText>
                        <AppText variant="body" color="primary" style={styles.gridVal}>
                          {new Date(selectedUser.created_at).toLocaleString()}
                        </AppText>
                      </View>
                    </View>
                  </View>

                  {/* Player Profile Section */}
                  <View style={styles.modalSection}>
                    <AppText style={styles.sectionHeaderLabel}>
                      Player Profile
                    </AppText>
                    {selectedUser.player_profile ? (
                      <View style={styles.detailGrid}>
                        <View style={styles.gridRow}>
                          <AppText variant="caption" color="secondary" style={styles.gridKey}>
                            Display Name:
                          </AppText>
                          <AppText variant="body" color="primary" style={styles.gridVal}>
                            {selectedUser.player_profile.display_name || 'None'}
                          </AppText>
                        </View>
                        <View style={styles.gridRow}>
                          <AppText variant="caption" color="secondary" style={styles.gridKey}>
                            Skill Rating:
                          </AppText>
                          <AppText variant="body" color="primary" style={styles.gridVal}>
                            {selectedUser.player_profile.skill_rating != null
                              ? selectedUser.player_profile.skill_rating.toFixed(2)
                              : 'Unrated'}
                          </AppText>
                        </View>
                      </View>
                    ) : (
                      <AppText variant="caption" color="tertiary">
                        No player rating or profile configured.
                      </AppText>
                    )}
                  </View>

                  {/* Club Applications Section */}
                  {((selectedUser.club_applications && selectedUser.club_applications.length > 0) ||
                    selectedUser.platform_role === 'club_applicant') && (
                    <View style={styles.modalSection}>
                      <AppText style={styles.sectionHeaderLabel}>
                        Club Applications ({selectedUser.club_applications?.length || 0})
                      </AppText>
                      {!selectedUser.club_applications || selectedUser.club_applications.length === 0 ? (
                        <AppText variant="caption" color="tertiary">
                          No linked club application record found.
                        </AppText>
                      ) : (
                        <View style={styles.membershipsList}>
                          {selectedUser.club_applications.map((app) => (
                            <View key={app.id} style={styles.membershipDetailCard}>
                              <View style={styles.membershipCardHeader}>
                                <View style={{ flex: 1, marginRight: 8 }}>
                                  <AppText variant="title" color="primary">
                                    {app.club_name}
                                  </AppText>
                                  <AppText variant="caption" color="secondary">
                                    Ref: {app.reference_number} · slug: /{app.slug}
                                  </AppText>
                                </View>
                                <Badge
                                  label={app.status_label || app.status.toUpperCase()}
                                  variant={getApplicationBadgeVariant(app.status)}
                                  size="sm"
                                />
                              </View>
                              {app.rejection_reason ? (
                                <View style={styles.rejectionReasonBox}>
                                  <AppText variant="caption" style={styles.rejectionReasonText}>
                                    Rejection reason: {app.rejection_reason}
                                  </AppText>
                                </View>
                              ) : null}
                              <View style={styles.membershipCardFooter}>
                                <AppText variant="caption" color="secondary">
                                  Submitted: {new Date(app.created_at).toLocaleDateString()}
                                </AppText>
                                {app.reviewed_at ? (
                                  <AppText variant="caption" color="secondary">
                                    Reviewed: {new Date(app.reviewed_at).toLocaleDateString()}
                                  </AppText>
                                ) : null}
                              </View>
                            </View>
                          ))}
                        </View>
                      )}
                    </View>
                  )}

                  {/* Club Staff Roles Section */}
                  <View style={styles.modalSection}>
                    <AppText style={styles.sectionHeaderLabel}>
                      Club Staff & Management Roles ({selectedUser.club_memberships.length})
                    </AppText>
                    {selectedUser.club_memberships.length === 0 ? (
                      <AppText variant="caption" color="tertiary">
                        This user holds no club staff or administrative roles.
                      </AppText>
                    ) : (
                      <View style={styles.membershipsList}>
                        {selectedUser.club_memberships.map((m) => (
                          <View key={m.id} style={styles.membershipDetailCard}>
                            <View style={styles.membershipCardHeader}>
                              <View>
                                <AppText variant="title" color="primary">
                                  {m.club_name}
                                </AppText>
                                <AppText variant="caption" color="secondary">
                                  slug: /{m.club_slug}
                                </AppText>
                              </View>
                              <Badge
                                label={m.role_label.toUpperCase()}
                                variant="success"
                                size="sm"
                              />
                            </View>
                            <View style={styles.membershipCardFooter}>
                              <AppText variant="caption" color="secondary">
                                Member Since: {new Date(m.created_at).toLocaleDateString()}
                              </AppText>
                              <Badge
                                label={m.is_active ? 'ACTIVE' : 'INACTIVE'}
                                variant={m.is_active ? 'success' : 'error'}
                                size="sm"
                              />
                            </View>
                          </View>
                        ))}
                      </View>
                    )}
                  </View>

                  {/* Club Player Memberships Section */}
                  <View style={styles.modalSection}>
                    <AppText style={styles.sectionHeaderLabel}>
                      Club Player Memberships ({selectedUser.club_player_memberships.length})
                    </AppText>
                    {selectedUser.club_player_memberships.length === 0 ? (
                      <AppText variant="caption" color="tertiary">
                        This user holds no club player memberships.
                      </AppText>
                    ) : (
                      <View style={styles.membershipsList}>
                        {selectedUser.club_player_memberships.map((pm) => (
                          <View key={pm.id} style={styles.membershipDetailCard}>
                            <View style={styles.membershipCardHeader}>
                              <View>
                                <AppText variant="title" color="primary">
                                  {pm.club_name}
                                </AppText>
                                <AppText variant="caption" color="secondary">
                                  {pm.membership_number ? `Number: ${pm.membership_number} · ` : ''}slug: /{pm.club_slug}
                                </AppText>
                              </View>
                              <Badge
                                label={pm.status_label.toUpperCase()}
                                variant={pm.status === 'active' ? 'success' : 'default'}
                                size="sm"
                              />
                            </View>
                            <View style={styles.membershipCardFooter}>
                              <AppText variant="caption" color="secondary">
                                Joined: {new Date(pm.joined_at).toLocaleDateString()}
                              </AppText>
                            </View>
                          </View>
                        ))}
                      </View>
                    )}
                  </View>

                  {/* Platform Boundary Notice */}
                  <View style={styles.boundaryCard}>
                    <ShieldAlert size={16} color="#15803D" />
                    <AppText variant="caption" color="secondary" style={styles.boundaryText}>
                      {selectedUser.platform_role === 'club_applicant'
                        ? 'Login account status indicates only whether this user can sign in. Their club remains unapproved and inactive until reviewed and approved in Applications.'
                        : 'Club staff roles and player membership statuses are managed within each respective Club Portal by the club owner.'}
                    </AppText>
                  </View>
                </View>
              )}
            </ScrollView>

            <View style={styles.modalBottomActions}>
              <PlatformButton
                size="md"
                variant="outline"
                label="Close"
                fullWidth
                onPress={() => setSelectedUser(null)}
              />
            </View>
          </View>
        </View>
      </Modal>
    </PlatformShell>
  );
}

const styles = StyleSheet.create({
  listContent: {
    paddingBottom: 28,
  },

  // ─── Header & Top Elements (No double horizontal padding) ──────────────────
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

  // ─── Account Summary Cards (responsive 2-up / 3-up row) ─────────────────────
  summaryCardsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'stretch',
    gap: 10,
    marginBottom: 14,
    width: '100%',
  },
  summaryCard: {
    flexGrow: 1,
    flexBasis: '22%',
    minWidth: 140,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#F1F5F9',
    paddingHorizontal: 12,
    paddingVertical: 12,
    gap: 10,
    ...Platform.select({
      web: {
        boxShadow: '0 1px 3px rgba(0,0,0,0.03)',
      },
      default: {
        elevation: 1,
      },
    }),
  },
  summaryCardCompact: {
    flexBasis: '46%',
    minWidth: 132,
  },
  summaryIconBox: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  summaryTextBox: {
    flex: 1,
    minWidth: 0,
    justifyContent: 'center',
  },
  summaryLabel: {
    fontSize: 12,
    color: '#64748B',
    fontWeight: '500',
  },
  summaryValue: {
    fontSize: 22,
    fontWeight: '800',
    color: '#0F172A',
    marginTop: 1,
  },

  // ─── Filter Tabs (Scrollable row) ──────────────────────────────────────────
  tabsScroll: {
    marginBottom: 14,
    width: '100%',
  },
  filterTabsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  filterTab: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 18,
  },
  filterTabActive: {
    backgroundColor: '#15803D',
  },
  filterTabInactive: {
    backgroundColor: '#F1F5F9',
  },
  filterTabText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  filterTabTextActive: {
    color: '#FFFFFF',
  },
  filterTabTextInactive: {
    color: '#334155',
  },
  filterTabBadge: {
    borderRadius: 10,
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    minWidth: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterTabBadgeActive: {
    backgroundColor: '#166534',
  },
  filterTabBadgeInactive: {
    backgroundColor: '#E2E8F0',
  },
  filterTabBadgeText: {
    fontSize: 11,
    fontWeight: '700',
  },
  filterTabBadgeTextActive: {
    color: '#FFFFFF',
  },
  filterTabBadgeTextInactive: {
    color: '#475569',
  },

  // ─── Search Field & Filter Button ──────────────────────────────────────────
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 14,
    width: '100%',
  },
  searchBar: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    height: 46,
    paddingHorizontal: 12,
  },
  searchIcon: {
    marginRight: 8,
  },
  searchInput: {
    flex: 1,
    fontSize: 13.5,
    color: '#0F172A',
    height: '100%',
    ...Platform.select({
      web: {
        outlineStyle: 'none',
        outlineWidth: 0,
        boxShadow: 'none',
      } as any,
    }),
  },
  filterIconButton: {
    width: 46,
    height: 46,
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
    flexShrink: 0,
  },
  filterIconButtonHighlighted: {
    borderColor: '#15803D',
    backgroundColor: '#E6F4EA',
  },
  filterActiveDot: {
    position: 'absolute',
    top: 9,
    right: 9,
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: '#15803D',
  },
  compactChipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
    marginBottom: 12,
    width: '100%',
  },
  compactChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#BBF7D0',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  compactChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#15803D',
  },

  // ─── User Account Cards (Full width with 16px outer shell gutter) ──────────
  userCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 16,
    marginBottom: 12,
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

  cardTopRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    width: '100%',
  },
  avatarCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  avatarInitial: {
    fontSize: 18,
    fontWeight: '700',
  },
  userInfoCol: {
    flex: 1,
    minWidth: 0,
    paddingRight: 4,
  },
  userNameRoleRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
    minWidth: 0,
  },
  rolePill: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    alignSelf: 'flex-start',
  },
  rolePillText: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.1,
  },
  userName: {
    fontSize: 16,
    fontWeight: '600',
    color: '#0F172A',
    lineHeight: 22,
    letterSpacing: -0.2,
    flexWrap: 'wrap',
    ...Platform.select({
      web: {
        fontSize: 'clamp(15px, 4.2vw, 17px)' as any,
        lineHeight: '1.4' as any,
        wordBreak: 'break-word',
        overflowWrap: 'anywhere',
      },
    }),
  },
  userEmail: {
    fontSize: 14,
    fontWeight: '400',
    color: '#475569',
    lineHeight: 20,
    marginTop: 2,
    flexWrap: 'wrap',
    ...Platform.select({
      web: {
        fontSize: 'clamp(13px, 3.7vw, 15px)' as any,
        lineHeight: '1.45' as any,
        wordBreak: 'break-all',
        overflowWrap: 'anywhere',
      },
    }),
  },
  moreButton: {
    padding: 4,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    marginTop: -2,
    marginRight: -4,
  },

  // Lower info row: Club info on left, plain status with dot on right
  cardMetaStatusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingLeft: 56, // aligns directly with text under 44px avatar (44 + 12 gap)
    marginTop: 6,
    gap: 8,
    width: '100%',
  },
  cardMetaStatusRowNarrow: {
    paddingLeft: 0,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
    minWidth: 0,
    marginRight: 8,
  },
  metaIcon: {
    flexShrink: 0,
  },
  metaTextItalic: {
    fontSize: 12.5,
    color: '#64748B',
    fontStyle: 'italic',
    flexShrink: 1,
    flexWrap: 'wrap',
    ...Platform.select({
      web: {
        wordBreak: 'break-word',
        overflowWrap: 'anywhere',
      },
    }),
  },

  // Status Indicator (Plain text with colored dot, NO box/pill/border)
  statusIndicatorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  statusText: {
    fontSize: 13,
    fontWeight: '600',
    letterSpacing: -0.1,
  },

  // Divider
  cardDivider: {
    height: 1,
    backgroundColor: '#F1F5F9',
    marginVertical: 12,
  },

  // Bottom action row
  cardBottomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    width: '100%',
  },
  cardBottomRowStacked: {
    flexDirection: 'column',
    alignItems: 'flex-start',
    gap: 10,
  },
  joinedDateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  joinedDateText: {
    fontSize: 13,
    color: '#64748B',
    fontWeight: '500',
  },
  inspectBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#15803D',
    borderRadius: 8,
    paddingHorizontal: 14,
    paddingVertical: 8,
    height: 36,
    ...Platform.select({
      web: {
        cursor: 'pointer',
      },
    }),
  },
  inspectBtnFullWidth: {
    width: '100%',
    justifyContent: 'center',
  },
  inspectBtnText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#FFFFFF',
  },

  emptyCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: Radius.lg,
    borderWidth: 1,
    borderColor: '#E2EBE6',
    padding: Spacing.lg,
    width: '100%',
  },

  // ─── 3-Dots Quick Actions Bottom Sheet ────────────────────────────────────
  sheetOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.45)',
    justifyContent: 'flex-end',
    ...Platform.select({
      web: {
        alignItems: 'center',
      },
    }),
  },
  sheetContainer: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingHorizontal: 20,
    paddingTop: 18,
    paddingBottom: 28,
    width: '100%',
    maxWidth: 500,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  sheetHeaderTitleGroup: {
    flex: 1,
    paddingRight: 12,
  },
  sheetTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#0F172A',
  },
  sheetSubtitle: {
    fontSize: 12.5,
    color: '#64748B',
    marginTop: 2,
  },
  sheetCloseBtn: {
    padding: 6,
    borderRadius: 16,
    backgroundColor: '#F1F5F9',
  },
  sheetBody: {
    paddingVertical: 12,
    gap: 4,
  },
  sheetActionItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 10,
    paddingHorizontal: 8,
    borderRadius: 10,
  },
  sheetActionIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetActionTextCol: {
    flex: 1,
  },
  sheetActionLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: '#0F172A',
  },
  sheetActionDesc: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 1,
  },
  copiedToast: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#E6F4EA',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    alignSelf: 'center',
    marginTop: 8,
  },
  copiedToastText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: '#15803D',
  },
  sheetCancelBtn: {
    backgroundColor: '#F1F5F9',
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
    marginTop: 8,
  },
  sheetCancelText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#475569',
  },

  // ─── Filter Modal ──────────────────────────────────────────────────────────
  modalFilterBody: {
    paddingVertical: 16,
  },
  filterGroupTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0F172A',
    marginBottom: 8,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  filterPillGroup: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  modalFilterPill: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  modalFilterPillActive: {
    backgroundColor: '#15803D',
    borderColor: '#15803D',
  },
  modalFilterPillText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#475569',
  },
  modalFilterPillTextActive: {
    color: '#FFFFFF',
  },
  filterActionButtons: {
    flexDirection: 'row',
    gap: 12,
    marginTop: 8,
  },
  filterResetBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 10,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
  },
  filterResetText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#475569',
  },
  filterApplyBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 10,
    backgroundColor: '#15803D',
    alignItems: 'center',
  },
  filterApplyText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },

  // ─── User Inspection Modal Styles ──────────────────────────────────────────
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.45)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: Spacing.md,
  },
  modalCard: {
    width: '100%',
    maxWidth: 600,
    maxHeight: '85%',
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
    paddingHorizontal: Spacing.lg,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#E5E7EB',
    backgroundColor: '#FFFFFF',
  },
  modalHeaderTitleGroup: {
    flex: 1,
    marginRight: 12,
  },
  modalCloseBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#F3F4F6',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalScroll: {
    padding: Spacing.lg,
  },
  modalBody: {
    gap: Spacing.lg,
    paddingBottom: Spacing.xl,
  },
  modalSection: {
    gap: 8,
  },
  sectionHeaderLabel: {
    fontSize: 14,
    fontWeight: '700',
    color: '#111827',
  },
  detailGrid: {
    gap: 10,
    backgroundColor: '#F9FAFB',
    padding: Spacing.md,
    borderRadius: Radius.md,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  gridRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 2,
    flexWrap: 'wrap',
    gap: 4,
  },
  gridKey: {
    fontSize: 13,
    fontWeight: '500',
    color: '#6B7280',
  },
  gridVal: {
    fontSize: 13,
    fontWeight: '600',
    color: '#111827',
    flexShrink: 1,
    textAlign: 'right',
  },
  membershipsList: {
    gap: 8,
  },
  membershipDetailCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    borderRadius: Radius.md,
    padding: Spacing.sm,
    gap: 6,
  },
  membershipCardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  membershipCardFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderTopWidth: 1,
    borderTopColor: '#F3F4F6',
    paddingTop: 4,
  },
  boundaryCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    backgroundColor: '#F0FDF4',
    padding: Spacing.md,
    borderRadius: Radius.md,
    borderWidth: 1,
    borderColor: '#BBF7D0',
  },
  rejectionReasonBox: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: Radius.sm,
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  rejectionReasonText: {
    color: '#B91C1C',
    fontSize: 12,
  },
  boundaryText: {
    flex: 1,
    lineHeight: 18,
    color: '#166534',
    fontSize: 12,
  },
  modalBottomActions: {
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.md,
    borderTopWidth: 1,
    borderTopColor: '#E5E7EB',
    backgroundColor: '#FFFFFF',
  },
});
