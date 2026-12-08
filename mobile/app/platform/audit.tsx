/**
 * Pickleball Multi-Club Platform — Platform Admin Audit Log
 *
 * Clean, mobile-first administrative audit trail aligned with Platform Admin,
 * Club Side, and Player Side design tokens:
 * - Standard PortalSectionHeader ("Audit Log") via PlatformShell + compact intro subtitle
 * - Single compact summary card: primary Total Recorded Events + concise category breakdown
 * - Horizontally scrollable category filters backed by server-side classification
 * - Balanced search bar + bottom-sheet advanced filters (date range, category, action, actor, outcome)
 * - Clean 3-tier audit activity cards (top: action & category; middle: entity & readable narrative;
 *   bottom: timestamp, actor, and reason when present — zero empty placeholders or redundant boxes)
 * - Full event inspection modal + deterministic pagination footer
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FlatList,
  Modal,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import {
  AlertTriangle,
  Building2,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Eye,
  FileCheck,
  FileText,
  History,
  LifeBuoy,
  Lock,
  MoreVertical,
  ShieldCheck,
  SlidersHorizontal,
  User,
  Users,
  X,
  XCircle,
} from 'lucide-react-native';

import {
  AppText,
  Card,
  EmptyState,
  ErrorState,
  LoadingState,
  PlatformShell,
  SearchInput,
} from '@/components';
import {
  PlatformAuditActorOption,
  PlatformAuditLogItem,
  platformApplicationsApi,
} from '@/services/api/clubApplications';
import { Radius, Spacing } from '@/theme';

type CategoryFilter = 'all' | 'applications' | 'club_status' | 'settings_support' | 'roles';
type OutcomeFilter = 'all' | 'success' | 'failure';
type DateRangePreset = 'all' | 'today' | '7d' | '30d';

/** Human-friendly mapping for runtime platform setting keys */
const SETTING_FIELD_LABELS: Record<string, string> = {
  platform_name: 'Platform Name',
  platform_support_email: 'Support Email',
  support_email: 'Support Email',
  maintenance_mode: 'Maintenance Mode',
  allow_new_club_registrations: 'Club Registration',
  allow_user_registrations: 'User Registration',
  allow_registrations: 'User Registration',
  platform_fee_percent: 'Platform Fee %',
  max_upload_size_mb: 'Max File Upload Size',
};

const DATE_PRESET_LABELS: Record<DateRangePreset, string> = {
  all: 'All Time',
  today: 'Today',
  '7d': 'Last 7 Days',
  '30d': 'Last 30 Days',
};

const CATEGORY_LABELS: Record<CategoryFilter, string> = {
  all: 'All Activity',
  applications: 'Applications',
  club_status: 'Club Status',
  settings_support: 'Settings & Support',
  roles: 'Club Roles',
};

const ACTION_OPTIONS: { value: string; label: string }[] = [
  { value: 'all', label: 'All Actions' },
  { value: 'club_application.approved', label: 'Application Approved' },
  { value: 'club_application.rejected', label: 'Application Rejected' },
  { value: 'club.suspended', label: 'Facility Suspended' },
  { value: 'club.reactivated', label: 'Facility Reactivated' },
  { value: 'platform_settings.updated', label: 'Settings Updated' },
  { value: 'support_ticket.status_updated', label: 'Ticket Status Updated' },
  { value: 'support_ticket.replied', label: 'Ticket Replied' },
  { value: 'staff_role.assigned', label: 'Staff Role Assigned' },
  { value: 'staff_role.reassigned', label: 'Staff Role Reassigned' },
];

function computeDateBounds(preset: DateRangePreset): { fromDate?: string; toDate?: string } {
  if (preset === 'all') return {};
  const now = new Date();
  if (preset === 'today') {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
    return { fromDate: start.toISOString(), toDate: now.toISOString() };
  }
  const days = preset === '7d' ? 7 : 30;
  const start = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
  return { fromDate: start.toISOString(), toDate: now.toISOString() };
}

/**
 * Format ISO timestamp into local date/time + relative indicator
 * e.g., "Dec 7, 2026, 5:37 PM · 16h ago"
 */
function formatAuditDate(isoString: string): { full: string; relative: string; combined: string } {
  try {
    const d = new Date(isoString);
    if (isNaN(d.getTime())) return { full: isoString, relative: '', combined: isoString };

    const datePart = d.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });

    const timePart = d.toLocaleTimeString('en-US', {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    });

    const full = `${datePart}, ${timePart}`;
    const diffMs = Date.now() - d.getTime();
    const diffMins = Math.floor(diffMs / 60000);
    const diffHours = Math.floor(diffMins / 60);
    const diffDays = Math.floor(diffHours / 24);

    let relative = '';
    if (diffMins < 1) relative = 'Just now';
    else if (diffMins < 60) relative = `${diffMins}m ago`;
    else if (diffHours < 24) relative = `${diffHours}h ago`;
    else if (diffDays === 1) relative = 'Yesterday';
    else if (diffDays < 30) relative = `${diffDays} days ago`;
    else relative = `${Math.floor(diffDays / 30)} mo ago`;

    return {
      full,
      relative,
      combined: relative ? `${full} · ${relative}` : full,
    };
  } catch {
    return { full: isoString, relative: '', combined: isoString };
  }
}

interface EventPresentation {
  entityTitle: string;
  badgeLabel: string;
  badgeTextColor: string;
  badgeBgColor: string;
  categoryName: string;
  narrative: string;
  icon: React.ReactNode;
  iconBg: string;
}

function getEventPresentation(item: PlatformAuditLogItem): EventPresentation {
  const action = (item.action || '').toLowerCase();
  const entityType = (item.entity_type || '').toLowerCase();
  const entityName = item.entity_name?.trim() || '';
  const details = item.details || {};

  switch (action) {
    case 'platform_settings.updated': {
      const changedKeys = Array.isArray(details.changed_keys) ? details.changed_keys : [];
      const friendlyKeys = changedKeys.map(
        (k: string) => SETTING_FIELD_LABELS[k] || k.replace(/_/g, ' ')
      );
      const keySummary = friendlyKeys.length > 0 ? friendlyKeys.join(', ') : 'runtime parameters';
      return {
        entityTitle: entityName || 'Global Platform Settings',
        badgeLabel: 'Settings Updated',
        badgeTextColor: '#92400E',
        badgeBgColor: '#FEF3C7',
        categoryName: 'Settings & Support',
        narrative: `Modified platform configuration (${keySummary}).`,
        icon: <SlidersHorizontal size={14} color="#D97706" />,
        iconBg: '#FEF3C7',
      };
    }

    case 'club_application.approved':
      return {
        entityTitle: entityName || 'Club Application',
        badgeLabel: 'Approved',
        badgeTextColor: '#176F5B',
        badgeBgColor: '#E4F4EC',
        categoryName: 'Applications',
        narrative: `Approved club application for "${entityName || 'facility'}" and provisioned club access.`,
        icon: <FileCheck size={14} color="#176F5B" />,
        iconBg: '#E4F4EC',
      };

    case 'club_application.rejected':
      return {
        entityTitle: entityName || 'Club Application',
        badgeLabel: 'Rejected',
        badgeTextColor: '#475569',
        badgeBgColor: '#F1F5F9',
        categoryName: 'Applications',
        narrative: `Rejected club onboarding application for "${entityName || 'facility'}".`,
        icon: <XCircle size={14} color="#64748B" />,
        iconBg: '#F1F5F9',
      };

    case 'club.suspended':
      return {
        entityTitle: entityName || 'Club Facility',
        badgeLabel: 'Suspended',
        badgeTextColor: '#B91C1C',
        badgeBgColor: '#FEE2E2',
        categoryName: 'Club Status',
        narrative: `Suspended facility access for "${entityName || 'club'}". Bookings and portal actions paused.`,
        icon: <AlertTriangle size={14} color="#DC2626" />,
        iconBg: '#FEE2E2',
      };

    case 'club.reactivated':
      return {
        entityTitle: entityName || 'Club Facility',
        badgeLabel: 'Reactivated',
        badgeTextColor: '#176F5B',
        badgeBgColor: '#E4F4EC',
        categoryName: 'Club Status',
        narrative: `Restored active facility access for "${entityName || 'club'}".`,
        icon: <CheckCircle2 size={14} color="#176F5B" />,
        iconBg: '#E4F4EC',
      };

    case 'support_ticket.status_updated':
    case 'support_ticket.replied':
    case 'support_ticket.assigned': {
      const labelMap: Record<string, string> = {
        'support_ticket.status_updated': 'Status Updated',
        'support_ticket.replied': 'Ticket Replied',
        'support_ticket.assigned': 'Ticket Assigned',
      };
      return {
        entityTitle: entityName || 'Support Ticket',
        badgeLabel: labelMap[action] || 'Ticket Updated',
        badgeTextColor: '#6D28D9',
        badgeBgColor: '#F3E8FF',
        categoryName: 'Settings & Support',
        narrative:
          details.changes && Array.isArray(details.changes)
            ? `Updated ticket: ${details.changes.join('; ')}.`
            : `Updated support ticket "${entityName || item.entity_id}".`,
        icon: <LifeBuoy size={14} color="#7C3AED" />,
        iconBg: '#F3E8FF',
      };
    }

    case 'staff_role.assigned':
    case 'staff_role.reassigned': {
      const roleVal = details.role ? String(details.role).replace(/_/g, ' ') : 'staff role';
      return {
        entityTitle: entityName || 'Staff Member',
        badgeLabel: action === 'staff_role.assigned' ? 'Role Assigned' : 'Role Updated',
        badgeTextColor: '#0E7490',
        badgeBgColor: '#E0F2FE',
        categoryName: 'Club Roles',
        narrative:
          action === 'staff_role.assigned'
            ? `Assigned ${roleVal} membership to ${entityName || 'staff account'}.`
            : `Updated staff role assignment (${roleVal}) for ${entityName || 'staff account'}.`,
        icon: <Users size={14} color="#0284C7" />,
        iconBg: '#E0F2FE',
      };
    }

    case 'custom_role.created':
    case 'custom_role.updated':
    case 'custom_role.deleted': {
      const verb =
        action === 'custom_role.created'
          ? 'Created'
          : action === 'custom_role.deleted'
          ? 'Deleted'
          : 'Updated';
      return {
        entityTitle: entityName || 'Custom Club Role',
        badgeLabel: `Role ${verb}`,
        badgeTextColor: '#0E7490',
        badgeBgColor: '#E0F2FE',
        categoryName: 'Club Roles',
        narrative: `${verb} custom club role "${entityName || 'role'}".`,
        icon: <ShieldCheck size={14} color="#0284C7" />,
        iconBg: '#E0F2FE',
      };
    }

    default: {
      const fallbackLabel =
        item.action_label ||
        action
          .replace(/\./g, ' ')
          .replace(/_/g, ' ')
          .replace(/\b\w/g, (c) => c.toUpperCase());

      let categoryName = 'System Record';
      let iconColor = '#176F5B';
      let iconBg = '#E4F4EC';
      let iconNode: React.ReactNode = <Clock size={14} color={iconColor} />;

      if (entityType === 'club') {
        categoryName = 'Club Status';
        iconColor = '#D97706';
        iconBg = '#FEF3C7';
        iconNode = <Building2 size={14} color={iconColor} />;
      } else if (entityType === 'club_application') {
        categoryName = 'Applications';
        iconColor = '#176F5B';
        iconBg = '#E4F4EC';
        iconNode = <FileText size={14} color={iconColor} />;
      } else if (entityType === 'platform_settings' || entityType === 'support_ticket') {
        categoryName = 'Settings & Support';
        iconColor = '#7C3AED';
        iconBg = '#F3E8FF';
        iconNode = <LifeBuoy size={14} color={iconColor} />;
      } else if (entityType === 'club_membership' || entityType === 'club_custom_role') {
        categoryName = 'Club Roles';
        iconColor = '#0284C7';
        iconBg = '#E0F2FE';
        iconNode = <Users size={14} color={iconColor} />;
      }

      return {
        entityTitle: entityName || fallbackLabel,
        badgeLabel: fallbackLabel,
        badgeTextColor: '#334155',
        badgeBgColor: '#F1F5F9',
        categoryName,
        narrative: `Executed ${fallbackLabel.toLowerCase()} on "${entityName || item.entity_id}".`,
        icon: iconNode,
        iconBg,
      };
    }
  }
}

function cleanReasonText(reason: string | null | undefined): string | null {
  if (!reason || !reason.trim()) return null;
  const raw = reason.trim();
  if (raw.startsWith('Updated platform settings:')) {
    const keysPart = raw.replace('Updated platform settings:', '').trim();
    const friendly = keysPart
      .split(',')
      .map((k) => SETTING_FIELD_LABELS[k.trim()] || k.trim().replace(/_/g, ' '))
      .join(', ');
    return `Changed settings: ${friendly}`;
  }
  return raw;
}

export default function PlatformAuditLogScreen() {
  const { width } = useWindowDimensions();
  const listRef = useRef<FlatList<PlatformAuditLogItem>>(null);
  const pageSize = 25;

  const [logs, setLogs] = useState<PlatformAuditLogItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [actionCounts, setActionCounts] = useState<Record<string, number>>({});
  const [serverCategoryCounts, setServerCategoryCounts] = useState<Record<string, number> | null>(
    null
  );
  const [actorOptions, setActorOptions] = useState<PlatformAuditActorOption[]>([]);

  // Active filters
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all');
  const [dateRange, setDateRange] = useState<DateRangePreset>('all');
  const [actionFilter, setActionFilter] = useState<string>('all');
  const [actorFilter, setActorFilter] = useState<string>('');
  const [outcomeFilter, setOutcomeFilter] = useState<OutcomeFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');

  // Draft state for advanced filter sheet
  const [isFilterModalOpen, setIsFilterModalOpen] = useState(false);
  const [draftDateRange, setDraftDateRange] = useState<DateRangePreset>('all');
  const [draftCategory, setDraftCategory] = useState<CategoryFilter>('all');
  const [draftAction, setDraftAction] = useState<string>('all');
  const [draftActor, setDraftActor] = useState<string>('');
  const [draftOutcome, setDraftOutcome] = useState<OutcomeFilter>('all');

  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Expanded long-text cards
  const [expandedCardIds, setExpandedCardIds] = useState<Record<string, boolean>>({});

  // Detail inspection modal & 3-dots quick sheet
  const [selectedLog, setSelectedLog] = useState<PlatformAuditLogItem | null>(null);
  const [menuLog, setMenuLog] = useState<PlatformAuditLogItem | null>(null);
  const [copiedNotice, setCopiedNotice] = useState<string | null>(null);

  // Debounce search input cleanly
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchQuery.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const fetchLogs = useCallback(
    async (isRefresh = false, targetPage = page) => {
      if (isRefresh) {
        setIsRefreshing(true);
      } else {
        setIsLoading(true);
      }
      setError(null);

      try {
        const bounds = computeDateBounds(dateRange);
        const res = await platformApplicationsApi.listAuditLogs({
          page: targetPage,
          pageSize,
          category: categoryFilter !== 'all' ? categoryFilter : undefined,
          action: actionFilter !== 'all' ? actionFilter : undefined,
          outcome: outcomeFilter !== 'all' ? outcomeFilter : undefined,
          actor: actorFilter || undefined,
          search: debouncedSearch || undefined,
          fromDate: bounds.fromDate,
          toDate: bounds.toDate,
        });

        setLogs(res.items || []);
        setTotal(res.total || 0);
        setActionCounts(res.action_counts || {});
        setServerCategoryCounts(res.category_counts || null);
        if (Array.isArray(res.actors)) {
          setActorOptions(res.actors);
        }
      } catch (err: any) {
        const msg =
          err?.response?.data?.detail || err?.message || 'Failed to fetch platform audit logs';
        setError(msg);
      } finally {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    },
    [page, pageSize, categoryFilter, dateRange, actionFilter, outcomeFilter, actorFilter, debouncedSearch]
  );

  useEffect(() => {
    fetchLogs(false, page);
  }, [fetchLogs, page]);

  // Derive accurate scoped category counts (preferring server-computed category_counts)
  const categoryCounts = useMemo(() => {
    if (serverCategoryCounts) {
      return {
        all: serverCategoryCounts.all ?? total,
        applications: serverCategoryCounts.applications ?? 0,
        club_status: serverCategoryCounts.club_status ?? 0,
        settings_support: serverCategoryCounts.settings_support ?? 0,
        roles: serverCategoryCounts.roles ?? 0,
      };
    }

    const apps =
      (actionCounts['club_application.approved'] || 0) +
      (actionCounts['club_application.rejected'] || 0);
    const clubs =
      (actionCounts['club.suspended'] || 0) + (actionCounts['club.reactivated'] || 0);
    const settingsSupport =
      (actionCounts['platform_settings.updated'] || 0) +
      (actionCounts['support_ticket.status_updated'] || 0) +
      (actionCounts['support_ticket.replied'] || 0) +
      (actionCounts['support_ticket.assigned'] || 0);
    const roles =
      (actionCounts['staff_role.assigned'] || 0) +
      (actionCounts['staff_role.reassigned'] || 0) +
      (actionCounts['custom_role.created'] || 0) +
      (actionCounts['custom_role.updated'] || 0) +
      (actionCounts['custom_role.deleted'] || 0);
    const sum = Object.values(actionCounts).reduce((a, b) => a + b, 0);

    return {
      all: sum || total,
      applications: apps,
      club_status: clubs,
      settings_support: settingsSupport,
      roles,
    };
  }, [serverCategoryCounts, actionCounts, total]);

  const categoryTabs = useMemo(() => {
    const base: { key: CategoryFilter; label: string; count: number }[] = [
      { key: 'all', label: 'All Activity', count: categoryCounts.all },
      { key: 'applications', label: 'Applications', count: categoryCounts.applications },
      { key: 'club_status', label: 'Club Status', count: categoryCounts.club_status },
      { key: 'settings_support', label: 'Settings & Support', count: categoryCounts.settings_support },
    ];
    if (categoryCounts.roles > 0 || categoryFilter === 'roles') {
      base.push({ key: 'roles', label: 'Club Roles', count: categoryCounts.roles });
    }
    return base;
  }, [categoryCounts, categoryFilter]);

  const activeAdvancedCount =
    (dateRange !== 'all' ? 1 : 0) +
    (actionFilter !== 'all' ? 1 : 0) +
    (actorFilter ? 1 : 0) +
    (outcomeFilter !== 'all' ? 1 : 0);

  const hasAnyActiveFilter =
    activeAdvancedCount > 0 || categoryFilter !== 'all' || debouncedSearch.length > 0;

  const openAdvancedModal = () => {
    setDraftDateRange(dateRange);
    setDraftCategory(categoryFilter);
    setDraftAction(actionFilter);
    setDraftActor(actorFilter);
    setDraftOutcome(outcomeFilter);
    setIsFilterModalOpen(true);
  };

  const applyAdvancedFilters = () => {
    setDateRange(draftDateRange);
    setCategoryFilter(draftCategory);
    setActionFilter(draftAction);
    setActorFilter(draftActor);
    setOutcomeFilter(draftOutcome);
    setPage(1);
    setIsFilterModalOpen(false);
  };

  const resetAllFilters = () => {
    setSearchQuery('');
    setDebouncedSearch('');
    setDateRange('all');
    setCategoryFilter('all');
    setActionFilter('all');
    setActorFilter('');
    setOutcomeFilter('all');
    setDraftDateRange('all');
    setDraftCategory('all');
    setDraftAction('all');
    setDraftActor('');
    setDraftOutcome('all');
    setPage(1);
    setIsFilterModalOpen(false);
  };

  const copyToClipboard = (text: string, label: string) => {
    if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(text);
    }
    setCopiedNotice(`Copied ${label}`);
    setTimeout(() => setCopiedNotice(null), 2500);
  };

  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const startItem = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const endItem = Math.min(page * pageSize, total);
  const isCompactPhone = width < 380;

  const toggleExpandCard = (id: string) => {
    setExpandedCardIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <PlatformShell
      activeTab="audit"
      title="Audit Log"
      onRefresh={() => fetchLogs(true, page)}
      isRefreshing={isRefreshing}
      scrollable={false}
    >
      <FlatList
        ref={listRef}
        data={logs}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.listContent}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={() => fetchLogs(true, page)}
            tintColor="#176F5B"
          />
        }
        ListHeaderComponent={
          <View style={styles.headerContainer}>
            {/* A. Subtitle */}
            <View style={styles.introSection}>
              <AppText style={styles.introText}>
                Review administrative actions and platform changes
              </AppText>
            </View>

            {/* B. Single Compact Activity Summary */}
            <View style={styles.summaryCard}>
              <View style={styles.summaryPrimaryRow}>
                <View style={styles.summaryPrimaryLeft}>
                  <View style={styles.summaryIconBox}>
                    <History size={16} color="#176F5B" strokeWidth={2.2} />
                  </View>
                  <View style={styles.summaryTitleCol}>
                    <AppText style={styles.summaryPrimaryLabel}>Total Recorded Events</AppText>
                    {hasAnyActiveFilter && (
                      <AppText style={styles.summaryScopeHint}>Matching active filters</AppText>
                    )}
                  </View>
                </View>
                <AppText style={styles.summaryPrimaryValue}>{categoryCounts.all}</AppText>
              </View>

              <View style={styles.summaryDivider} />

              <View style={styles.breakdownRow}>
                <View style={[styles.breakdownItem, isCompactPhone && styles.breakdownItemHalf]}>
                  <AppText style={styles.breakdownLabel}>Applications</AppText>
                  <AppText style={styles.breakdownValue}>{categoryCounts.applications}</AppText>
                </View>
                <View style={[styles.breakdownItem, isCompactPhone && styles.breakdownItemHalf]}>
                  <AppText style={styles.breakdownLabel}>Club Status</AppText>
                  <AppText style={styles.breakdownValue}>{categoryCounts.club_status}</AppText>
                </View>
                <View style={[styles.breakdownItem, isCompactPhone && styles.breakdownItemHalf]}>
                  <AppText style={styles.breakdownLabel}>Settings & Support</AppText>
                  <AppText style={styles.breakdownValue}>{categoryCounts.settings_support}</AppText>
                </View>
                {categoryCounts.roles > 0 && (
                  <View style={[styles.breakdownItem, isCompactPhone && styles.breakdownItemHalf]}>
                    <AppText style={styles.breakdownLabel}>Club Roles</AppText>
                    <AppText style={styles.breakdownValue}>{categoryCounts.roles}</AppText>
                  </View>
                )}
              </View>
            </View>

            {/* C. Horizontally Scrollable Event Category Filter Strip */}
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={styles.chipsScroll}
              contentContainerStyle={styles.chipsRow}
            >
              {categoryTabs.map((tab) => {
                const isSelected = categoryFilter === tab.key;
                return (
                  <TouchableOpacity
                    key={tab.key}
                    style={[
                      styles.filterChip,
                      isSelected ? styles.filterChipActive : styles.filterChipInactive,
                    ]}
                    onPress={() => {
                      if (categoryFilter !== tab.key) {
                        setCategoryFilter(tab.key);
                        setPage(1);
                      }
                    }}
                    activeOpacity={0.75}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: isSelected }}
                    accessibilityLabel={`${tab.label} (${tab.count})`}
                  >
                    <AppText
                      style={[
                        styles.filterChipText,
                        isSelected ? styles.filterChipTextActive : styles.filterChipTextInactive,
                      ]}
                      numberOfLines={1}
                    >
                      {tab.label}
                    </AppText>
                    <View
                      style={[
                        styles.filterChipBadge,
                        isSelected ? styles.filterChipBadgeActive : styles.filterChipBadgeInactive,
                      ]}
                    >
                      <AppText
                        style={[
                          styles.filterChipBadgeText,
                          isSelected
                            ? styles.filterChipBadgeTextActive
                            : styles.filterChipBadgeTextInactive,
                        ]}
                      >
                        {tab.count}
                      </AppText>
                    </View>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>

            {/* D. Search Row & Advanced Filter Button */}
            <View style={styles.searchRow}>
              <SearchInput
                containerStyle={styles.searchBar}
                inputStyle={styles.searchInput}
                iconSize={16}
                iconColor="#94A3B8"
                iconStyle={styles.searchIcon}
                clearIconSize={15}
                clearIconColor="#94A3B8"
                placeholder="Search club, admin, action, or reason"
                placeholderTextColor="#94A3B8"
                value={searchQuery}
                onChangeText={setSearchQuery}
                accessibilityLabel="Search audit logs"
                clearAccessibilityLabel="Clear search input"
              />

              <TouchableOpacity
                style={[
                  styles.filterIconButton,
                  activeAdvancedCount > 0 && styles.filterIconButtonHighlighted,
                ]}
                onPress={openAdvancedModal}
                activeOpacity={0.75}
                accessibilityLabel="Open advanced audit filters"
                accessibilityRole="button"
              >
                <SlidersHorizontal
                  size={16}
                  color={activeAdvancedCount > 0 ? '#176F5B' : '#475569'}
                />
                {activeAdvancedCount > 0 && (
                  <View style={styles.filterCountDot}>
                    <AppText style={styles.filterCountDotText}>{activeAdvancedCount}</AppText>
                  </View>
                )}
              </TouchableOpacity>
            </View>

            {/* Active Filter Indicators — only rendered when filters are active */}
            {hasAnyActiveFilter && (
              <View style={styles.activeFiltersWrap}>
                <View style={styles.activeFilterPillsRow}>
                  {categoryFilter !== 'all' && (
                    <TouchableOpacity
                      style={styles.activeFilterPill}
                      onPress={() => {
                        setCategoryFilter('all');
                        setPage(1);
                      }}
                    >
                      <AppText style={styles.activeFilterPillText}>
                        Category: {CATEGORY_LABELS[categoryFilter]}
                      </AppText>
                      <X size={12} color="#176F5B" />
                    </TouchableOpacity>
                  )}

                  {dateRange !== 'all' && (
                    <TouchableOpacity
                      style={styles.activeFilterPill}
                      onPress={() => {
                        setDateRange('all');
                        setPage(1);
                      }}
                    >
                      <AppText style={styles.activeFilterPillText}>
                        Date: {DATE_PRESET_LABELS[dateRange]}
                      </AppText>
                      <X size={12} color="#176F5B" />
                    </TouchableOpacity>
                  )}

                  {actionFilter !== 'all' && (
                    <TouchableOpacity
                      style={styles.activeFilterPill}
                      onPress={() => {
                        setActionFilter('all');
                        setPage(1);
                      }}
                    >
                      <AppText style={styles.activeFilterPillText}>
                        Action:{' '}
                        {ACTION_OPTIONS.find((a) => a.value === actionFilter)?.label ||
                          actionFilter}
                      </AppText>
                      <X size={12} color="#176F5B" />
                    </TouchableOpacity>
                  )}

                  {actorFilter !== '' && (
                    <TouchableOpacity
                      style={styles.activeFilterPill}
                      onPress={() => {
                        setActorFilter('');
                        setPage(1);
                      }}
                    >
                      <AppText style={styles.activeFilterPillText}>Admin: {actorFilter}</AppText>
                      <X size={12} color="#176F5B" />
                    </TouchableOpacity>
                  )}

                  {outcomeFilter !== 'all' && (
                    <TouchableOpacity
                      style={styles.activeFilterPill}
                      onPress={() => {
                        setOutcomeFilter('all');
                        setPage(1);
                      }}
                    >
                      <AppText style={styles.activeFilterPillText}>
                        Outcome: {outcomeFilter === 'success' ? 'Success' : 'Failure'}
                      </AppText>
                      <X size={12} color="#176F5B" />
                    </TouchableOpacity>
                  )}

                  {debouncedSearch !== '' && (
                    <TouchableOpacity
                      style={styles.activeFilterPill}
                      onPress={() => setSearchQuery('')}
                    >
                      <AppText style={styles.activeFilterPillText}>
                        Search: &quot;{debouncedSearch}&quot;
                      </AppText>
                      <X size={12} color="#176F5B" />
                    </TouchableOpacity>
                  )}
                </View>

                <TouchableOpacity
                  onPress={resetAllFilters}
                  hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                  accessibilityRole="button"
                  accessibilityLabel="Clear all active filters"
                >
                  <AppText style={styles.clearAllText}>Clear All</AppText>
                </TouchableOpacity>
              </View>
            )}
          </View>
        }
        ListEmptyComponent={
          isLoading ? (
            <LoadingState message="Loading platform audit log..." />
          ) : error ? (
            <ErrorState message={error} onRetry={() => fetchLogs(true, page)} />
          ) : (
            <Card style={styles.emptyCard}>
              <EmptyState
                icon="📜"
                title="No Audit Records Found"
                description={
                  hasAnyActiveFilter
                    ? 'No administrative events match your active search or filter criteria.'
                    : 'No administrative actions have been recorded yet.'
                }
                actionLabel={hasAnyActiveFilter ? 'Reset Filters' : undefined}
                onAction={hasAnyActiveFilter ? resetAllFilters : undefined}
              />
            </Card>
          )
        }
        renderItem={({ item }) => {
          const pres = getEventPresentation(item);
          const dateInfo = formatAuditDate(item.created_at);
          const cleanReason = cleanReasonText(item.reason);
          const isExpanded = Boolean(expandedCardIds[item.id]);
          const isLongNarrative = pres.narrative.length > 160;
          const isLongReason = Boolean(cleanReason && cleanReason.length > 140);
          const hasExpandableText = isLongNarrative || isLongReason;

          const actorDisplay =
            item.actor_name &&
            item.actor_email &&
            item.actor_name.trim().toLowerCase() !== item.actor_email.trim().toLowerCase()
              ? `${item.actor_name.trim()} (${item.actor_email.trim()})`
              : item.actor_name?.trim() || item.actor_email?.trim() || null;

          return (
            <TouchableOpacity
              style={styles.logCard}
              onPress={() => setSelectedLog(item)}
              activeOpacity={0.85}
              accessibilityRole="button"
              accessibilityLabel={`${pres.badgeLabel}: ${pres.entityTitle}`}
            >
              {/* Top Row: Icon + Action Badge + Category Text + More Menu */}
              <View style={styles.cardTopRow}>
                <View style={styles.cardTopLeft}>
                  <View style={[styles.cardIconBox, { backgroundColor: pres.iconBg }]}>
                    {pres.icon}
                  </View>

                  <View style={[styles.actionBadge, { backgroundColor: pres.badgeBgColor }]}>
                    <AppText style={[styles.actionBadgeText, { color: pres.badgeTextColor }]}>
                      {pres.badgeLabel}
                    </AppText>
                  </View>

                  <AppText style={styles.cardCategoryText} numberOfLines={1}>
                    · {pres.categoryName}
                  </AppText>
                </View>

                <TouchableOpacity
                  style={styles.moreButton}
                  onPress={(e) => {
                    e?.stopPropagation?.();
                    setMenuLog(item);
                  }}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  accessibilityLabel={`Actions for ${pres.entityTitle}`}
                >
                  <MoreVertical size={17} color="#64748B" />
                </TouchableOpacity>
              </View>

              {/* Middle: Affected Entity Title + Readable Action Description */}
              <View style={styles.cardMiddle}>
                <AppText style={styles.eventTitle}>{pres.entityTitle}</AppText>
                <AppText
                  style={styles.narrativeText}
                  numberOfLines={hasExpandableText && !isExpanded ? 3 : undefined}
                >
                  {pres.narrative}
                </AppText>
              </View>

              {/* Bottom: Timestamp, Actor (if present), Reason (if present) */}
              <View style={styles.cardFooter}>
                <View style={styles.metaLine}>
                  <Clock size={12.5} color="#64748B" style={styles.metaIcon} />
                  <AppText style={styles.metaText}>{dateInfo.combined}</AppText>
                </View>

                {actorDisplay && (
                  <View style={styles.metaLine}>
                    <User size={12.5} color="#64748B" style={styles.metaIcon} />
                    <AppText style={styles.metaActorText}>{actorDisplay}</AppText>
                  </View>
                )}

                {cleanReason && (
                  <View style={styles.reasonInlineWrap}>
                    <AppText
                      style={styles.reasonInlineText}
                      numberOfLines={hasExpandableText && !isExpanded ? 3 : undefined}
                    >
                      <AppText style={styles.reasonInlineLabel}>Reason: </AppText>
                      {cleanReason}
                    </AppText>
                  </View>
                )}

                {hasExpandableText && (
                  <TouchableOpacity
                    onPress={(e) => {
                      e?.stopPropagation?.();
                      toggleExpandCard(item.id);
                    }}
                    hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                    style={styles.expandToggleBtn}
                  >
                    <AppText style={styles.expandToggleText}>
                      {isExpanded ? 'Show less' : 'Show more'}
                    </AppText>
                  </TouchableOpacity>
                )}
              </View>
            </TouchableOpacity>
          );
        }}
        ListFooterComponent={
          !isLoading && !error && total > 0 ? (
            <View style={styles.paginationFooter}>
              <AppText style={styles.paginationRangeText}>
                Showing {startItem}–{endItem} of {total} {total === 1 ? 'event' : 'events'}
              </AppText>

              {totalPages > 1 && (
                <View style={styles.paginationControlsRow}>
                  <TouchableOpacity
                    style={[styles.pageBtn, page <= 1 && styles.pageBtnDisabled]}
                    disabled={page <= 1}
                    onPress={() => {
                      setPage((p) => Math.max(1, p - 1));
                      listRef.current?.scrollToOffset({ offset: 0, animated: true });
                    }}
                    accessibilityRole="button"
                    accessibilityLabel="Previous audit log page"
                  >
                    <ChevronLeft size={16} color={page <= 1 ? '#CBD5E1' : '#0F2E28'} />
                    <AppText style={[styles.pageBtnText, page <= 1 && styles.pageBtnTextDisabled]}>
                      Previous
                    </AppText>
                  </TouchableOpacity>

                  <AppText style={styles.pageNumberLabel}>
                    Page {page} of {totalPages}
                  </AppText>

                  <TouchableOpacity
                    style={[styles.pageBtn, page >= totalPages && styles.pageBtnDisabled]}
                    disabled={page >= totalPages}
                    onPress={() => {
                      setPage((p) => Math.min(totalPages, p + 1));
                      listRef.current?.scrollToOffset({ offset: 0, animated: true });
                    }}
                    accessibilityRole="button"
                    accessibilityLabel="Next audit log page"
                  >
                    <AppText
                      style={[
                        styles.pageBtnText,
                        page >= totalPages && styles.pageBtnTextDisabled,
                      ]}
                    >
                      Next
                    </AppText>
                    <ChevronRight size={16} color={page >= totalPages ? '#CBD5E1' : '#0F2E28'} />
                  </TouchableOpacity>
                </View>
              )}
            </View>
          ) : null
        }
      />

      {/* ─── 3-Dots Quick Actions Bottom Sheet ──────────────────────────────── */}
      <Modal
        visible={!!menuLog}
        animationType="fade"
        transparent
        onRequestClose={() => setMenuLog(null)}
      >
        <TouchableOpacity
          style={styles.sheetOverlay}
          activeOpacity={1}
          onPress={() => setMenuLog(null)}
        >
          <View style={styles.sheetContainer} onStartShouldSetResponder={() => true}>
            <View style={styles.sheetHeader}>
              <View style={styles.sheetHeaderTitleGroup}>
                <AppText style={styles.sheetTitle} numberOfLines={1}>
                  {menuLog ? getEventPresentation(menuLog).entityTitle : 'Audit Record'}
                </AppText>
                <AppText style={styles.sheetSubtitle} numberOfLines={1}>
                  Record ID: {menuLog?.id}
                </AppText>
              </View>
              <TouchableOpacity
                onPress={() => setMenuLog(null)}
                style={styles.sheetCloseBtn}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <X size={18} color="#64748B" />
              </TouchableOpacity>
            </View>

            <View style={styles.sheetBody}>
              <TouchableOpacity
                style={styles.sheetActionItem}
                onPress={() => {
                  const target = menuLog;
                  setMenuLog(null);
                  if (target) setSelectedLog(target);
                }}
                activeOpacity={0.7}
              >
                <View style={[styles.sheetActionIcon, { backgroundColor: '#E4F4EC' }]}>
                  <Eye size={18} color="#176F5B" />
                </View>
                <View style={styles.sheetActionTextCol}>
                  <AppText style={styles.sheetActionLabel}>Inspect Event Details</AppText>
                  <AppText style={styles.sheetActionDesc}>
                    View state diffs, full actor info, and network context
                  </AppText>
                </View>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.sheetActionItem}
                onPress={() => {
                  if (menuLog) copyToClipboard(menuLog.id, 'Event ID');
                }}
                activeOpacity={0.7}
              >
                <View style={[styles.sheetActionIcon, { backgroundColor: '#E0F2FE' }]}>
                  <Copy size={18} color="#0284C7" />
                </View>
                <View style={styles.sheetActionTextCol}>
                  <AppText style={styles.sheetActionLabel}>Copy Event ID</AppText>
                  <AppText style={styles.sheetActionDesc}>{menuLog?.id}</AppText>
                </View>
              </TouchableOpacity>

              {menuLog?.actor_email && (
                <TouchableOpacity
                  style={styles.sheetActionItem}
                  onPress={() => {
                    if (menuLog?.actor_email) {
                      copyToClipboard(menuLog.actor_email, 'Admin Email');
                    }
                  }}
                  activeOpacity={0.7}
                >
                  <View style={[styles.sheetActionIcon, { backgroundColor: '#F1F5F9' }]}>
                    <User size={18} color="#475569" />
                  </View>
                  <View style={styles.sheetActionTextCol}>
                    <AppText style={styles.sheetActionLabel}>Copy Admin Email</AppText>
                    <AppText style={styles.sheetActionDesc}>{menuLog.actor_email}</AppText>
                  </View>
                </TouchableOpacity>
              )}

              {copiedNotice && (
                <View style={styles.copiedToast}>
                  <Check size={14} color="#176F5B" />
                  <AppText style={styles.copiedToastText}>{copiedNotice}</AppText>
                </View>
              )}
            </View>

            <TouchableOpacity
              style={styles.sheetCancelBtn}
              onPress={() => setMenuLog(null)}
              activeOpacity={0.7}
            >
              <AppText style={styles.sheetCancelBtnText}>Close</AppText>
            </TouchableOpacity>
          </View>
        </TouchableOpacity>
      </Modal>

      {/* ─── Advanced Filters Bottom Sheet / Modal ─────────────────────────── */}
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
          <View
            style={[styles.sheetContainer, styles.filterSheetContainer]}
            onStartShouldSetResponder={() => true}
          >
            <View style={styles.sheetHeader}>
              <View style={styles.sheetHeaderTitleGroup}>
                <AppText style={styles.sheetTitle}>Filter Audit Log</AppText>
                <AppText style={styles.sheetSubtitle}>
                  Narrow results by date range, category, action, or administrator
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

            <ScrollView style={styles.filterSheetScroll} showsVerticalScrollIndicator={false}>
              {/* 1. Date Range */}
              <AppText style={styles.filterSectionTitle}>DATE RANGE</AppText>
              <View style={styles.filterOptionsGrid}>
                {(['all', 'today', '7d', '30d'] as DateRangePreset[]).map((preset) => {
                  const isSelected = draftDateRange === preset;
                  return (
                    <TouchableOpacity
                      key={preset}
                      style={[
                        styles.filterOptionPill,
                        isSelected && styles.filterOptionPillSelected,
                      ]}
                      onPress={() => setDraftDateRange(preset)}
                    >
                      <AppText
                        style={[
                          styles.filterOptionText,
                          isSelected && styles.filterOptionTextSelected,
                        ]}
                      >
                        {DATE_PRESET_LABELS[preset]}
                      </AppText>
                    </TouchableOpacity>
                  );
                })}
              </View>

              {/* 2. Event Category */}
              <AppText style={styles.filterSectionTitle}>EVENT CATEGORY</AppText>
              <View style={styles.filterOptionsGrid}>
                {categoryTabs.map((tab) => {
                  const isSelected = draftCategory === tab.key;
                  return (
                    <TouchableOpacity
                      key={tab.key}
                      style={[
                        styles.filterOptionPill,
                        isSelected && styles.filterOptionPillSelected,
                      ]}
                      onPress={() => setDraftCategory(tab.key)}
                    >
                      <AppText
                        style={[
                          styles.filterOptionText,
                          isSelected && styles.filterOptionTextSelected,
                        ]}
                      >
                        {tab.label}
                      </AppText>
                    </TouchableOpacity>
                  );
                })}
              </View>

              {/* 3. Action Type */}
              <AppText style={styles.filterSectionTitle}>ACTION TYPE</AppText>
              <View style={styles.filterOptionsGrid}>
                {ACTION_OPTIONS.map((opt) => {
                  const isSelected = draftAction === opt.value;
                  return (
                    <TouchableOpacity
                      key={opt.value}
                      style={[
                        styles.filterOptionPill,
                        isSelected && styles.filterOptionPillSelected,
                      ]}
                      onPress={() => setDraftAction(opt.value)}
                    >
                      <AppText
                        style={[
                          styles.filterOptionText,
                          isSelected && styles.filterOptionTextSelected,
                        ]}
                      >
                        {opt.label}
                      </AppText>
                    </TouchableOpacity>
                  );
                })}
              </View>

              {/* 4. Administrator (shown when backend actors exist) */}
              {actorOptions.length > 0 && (
                <>
                  <AppText style={styles.filterSectionTitle}>ADMINISTRATOR</AppText>
                  <View style={styles.filterOptionsGrid}>
                    <TouchableOpacity
                      style={[
                        styles.filterOptionPill,
                        draftActor === '' && styles.filterOptionPillSelected,
                      ]}
                      onPress={() => setDraftActor('')}
                    >
                      <AppText
                        style={[
                          styles.filterOptionText,
                          draftActor === '' && styles.filterOptionTextSelected,
                        ]}
                      >
                        All Admins
                      </AppText>
                    </TouchableOpacity>
                    {actorOptions.map((act) => {
                      const isSelected = draftActor === act.actor_email;
                      const displayLabel = act.actor_name?.trim()
                        ? `${act.actor_name.trim()} (${act.actor_email})`
                        : act.actor_email;
                      return (
                        <TouchableOpacity
                          key={act.actor_email}
                          style={[
                            styles.filterOptionPill,
                            isSelected && styles.filterOptionPillSelected,
                          ]}
                          onPress={() => setDraftActor(act.actor_email)}
                        >
                          <AppText
                            style={[
                              styles.filterOptionText,
                              isSelected && styles.filterOptionTextSelected,
                            ]}
                          >
                            {displayLabel}
                          </AppText>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </>
              )}

              {/* 5. Execution Outcome */}
              <AppText style={styles.filterSectionTitle}>EXECUTION OUTCOME</AppText>
              <View style={styles.filterOptionsGrid}>
                {(['all', 'success', 'failure'] as OutcomeFilter[]).map((val) => {
                  const isSelected = draftOutcome === val;
                  const label =
                    val === 'all'
                      ? 'All Outcomes'
                      : val === 'success'
                      ? 'Success Only'
                      : 'Failure / Errors';
                  return (
                    <TouchableOpacity
                      key={val}
                      style={[
                        styles.filterOptionPill,
                        isSelected && styles.filterOptionPillSelected,
                      ]}
                      onPress={() => setDraftOutcome(val)}
                    >
                      <AppText
                        style={[
                          styles.filterOptionText,
                          isSelected && styles.filterOptionTextSelected,
                        ]}
                      >
                        {label}
                      </AppText>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </ScrollView>

            <View style={styles.filterModalFooter}>
              <TouchableOpacity
                style={styles.filterResetBtn}
                onPress={resetAllFilters}
                accessibilityRole="button"
              >
                <AppText style={styles.filterResetBtnText}>Reset All</AppText>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.filterApplyBtn}
                onPress={applyAdvancedFilters}
                accessibilityRole="button"
              >
                <AppText style={styles.filterApplyBtnText}>Apply Filters</AppText>
              </TouchableOpacity>
            </View>
          </View>
        </TouchableOpacity>
      </Modal>

      {/* ─── Detailed Inspection Modal ─────────────────────────────────────── */}
      <Modal
        visible={selectedLog !== null}
        animationType="fade"
        transparent
        onRequestClose={() => setSelectedLog(null)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            {selectedLog &&
              (() => {
                const pres = getEventPresentation(selectedLog);
                const dateInfo = formatAuditDate(selectedLog.created_at);
                const cleanReason = cleanReasonText(selectedLog.reason);
                const details = selectedLog.details || {};
                const extraDetailEntries = Object.entries(details).filter(
                  ([k]) => k !== 'before' && k !== 'after' && k !== 'changed_keys'
                );

                return (
                  <>
                    <View style={styles.modalHeader}>
                      <View style={styles.modalHeaderTitleGroup}>
                        <View style={styles.modalTitleRow}>
                          <View style={[styles.cardIconBox, { backgroundColor: pres.iconBg }]}>
                            {pres.icon}
                          </View>
                          <AppText style={styles.modalHeaderTitle}>{pres.entityTitle}</AppText>
                        </View>
                        <AppText style={styles.modalEventId}>
                          {pres.badgeLabel} · {pres.categoryName} · {dateInfo.full}
                        </AppText>
                      </View>
                      <TouchableOpacity
                        onPress={() => setSelectedLog(null)}
                        style={styles.modalCloseBtn}
                        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                        accessibilityLabel="Close audit details"
                      >
                        <X size={18} color="#64748B" />
                      </TouchableOpacity>
                    </View>

                    <ScrollView style={styles.modalScroll} showsVerticalScrollIndicator={false}>
                      <View style={styles.modalBody}>
                        {/* Summary + Outcome */}
                        <View style={styles.modalSummaryCard}>
                          <AppText style={styles.modalSummaryText}>{pres.narrative}</AppText>
                          <View style={styles.modalOutcomeRow}>
                            <AppText style={styles.modalOutcomeLabel}>Outcome:</AppText>
                            <View
                              style={[
                                styles.outcomeBadge,
                                {
                                  backgroundColor:
                                    selectedLog.outcome === 'success' ? '#E4F4EC' : '#FEE2E2',
                                },
                              ]}
                            >
                              <AppText
                                style={[
                                  styles.outcomeBadgeText,
                                  {
                                    color:
                                      selectedLog.outcome === 'success' ? '#176F5B' : '#B91C1C',
                                  },
                                ]}
                              >
                                {selectedLog.outcome === 'success'
                                  ? 'Success'
                                  : selectedLog.outcome.toUpperCase()}
                              </AppText>
                            </View>
                          </View>
                        </View>

                        {/* Reason / Decision Notes (if present) */}
                        {cleanReason && (
                          <View style={styles.modalSection}>
                            <AppText style={styles.sectionHeaderLabel}>
                              Reason / Administrative Note
                            </AppText>
                            <View style={styles.reasonCallout}>
                              <AppText style={styles.reasonCalloutText}>{cleanReason}</AppText>
                            </View>
                          </View>
                        )}

                        {/* State Changes Diff (for settings updates) or Event Metadata */}
                        {selectedLog.action === 'platform_settings.updated' &&
                        details.before &&
                        details.after ? (
                          <View style={styles.modalSection}>
                            <AppText style={styles.sectionHeaderLabel}>
                              Configuration Changes
                            </AppText>
                            <View style={styles.diffTable}>
                              {Object.keys(details.after).map((key) => {
                                const label =
                                  SETTING_FIELD_LABELS[key] || key.replace(/_/g, ' ');
                                const beforeVal =
                                  typeof details.before[key] === 'boolean'
                                    ? details.before[key]
                                      ? 'Enabled'
                                      : 'Disabled'
                                    : String(details.before[key] ?? 'None');
                                const afterVal =
                                  typeof details.after[key] === 'boolean'
                                    ? details.after[key]
                                      ? 'Enabled'
                                      : 'Disabled'
                                    : String(details.after[key] ?? 'None');

                                return (
                                  <View key={key} style={styles.diffRow}>
                                    <AppText style={styles.diffKey}>{label}</AppText>
                                    <View style={styles.diffValuesCol}>
                                      <AppText style={styles.diffValBefore}>
                                        Before: {beforeVal}
                                      </AppText>
                                      <AppText style={styles.diffValAfter}>
                                        After: {afterVal}
                                      </AppText>
                                    </View>
                                  </View>
                                );
                              })}
                            </View>
                          </View>
                        ) : extraDetailEntries.length > 0 ? (
                          <View style={styles.modalSection}>
                            <AppText style={styles.sectionHeaderLabel}>Event Metadata</AppText>
                            <View style={styles.detailGrid}>
                              {extraDetailEntries.map(([k, v]) => (
                                <View key={k} style={styles.gridRow}>
                                  <AppText style={styles.gridKey}>{k.replace(/_/g, ' ')}</AppText>
                                  <AppText style={styles.gridVal}>
                                    {typeof v === 'boolean'
                                      ? v
                                        ? 'Yes'
                                        : 'No'
                                      : Array.isArray(v)
                                      ? v.join(', ')
                                      : v === null || v === undefined
                                      ? 'None'
                                      : String(v)}
                                  </AppText>
                                </View>
                              ))}
                            </View>
                          </View>
                        ) : null}

                        {/* Technical & Actor Reference */}
                        <View style={styles.modalSection}>
                          <AppText style={styles.sectionHeaderLabel}>
                            Record & Actor Reference
                          </AppText>
                          <View style={styles.detailGrid}>
                            <View style={styles.gridRow}>
                              <AppText style={styles.gridKey}>Action Code</AppText>
                              <AppText style={[styles.gridVal, styles.monoText]}>
                                {selectedLog.action}
                              </AppText>
                            </View>
                            <View style={styles.gridRow}>
                              <AppText style={styles.gridKey}>Target ID</AppText>
                              <AppText style={[styles.gridVal, styles.monoText]}>
                                {selectedLog.entity_id}
                              </AppText>
                            </View>
                            {selectedLog.actor_name && (
                              <View style={styles.gridRow}>
                                <AppText style={styles.gridKey}>Administrator</AppText>
                                <AppText style={styles.gridVal}>{selectedLog.actor_name}</AppText>
                              </View>
                            )}
                            {selectedLog.actor_email && (
                              <View style={styles.gridRow}>
                                <AppText style={styles.gridKey}>Admin Email</AppText>
                                <AppText style={styles.gridVal}>{selectedLog.actor_email}</AppText>
                              </View>
                            )}
                            {selectedLog.ip_address && (
                              <View style={styles.gridRow}>
                                <AppText style={styles.gridKey}>Client IP</AppText>
                                <AppText style={styles.gridVal}>{selectedLog.ip_address}</AppText>
                              </View>
                            )}
                            <View style={styles.gridRow}>
                              <AppText style={styles.gridKey}>Event UUID</AppText>
                              <AppText style={[styles.gridVal, styles.monoText]}>
                                {selectedLog.id}
                              </AppText>
                            </View>
                          </View>
                        </View>

                        {/* Immutability Notice */}
                        <View style={styles.boundaryCard}>
                          <Lock size={14} color="#176F5B" />
                          <AppText style={styles.boundaryText}>
                            Platform audit records are append-only and immutable. Entries cannot be
                            modified or deleted.
                          </AppText>
                        </View>
                      </View>
                    </ScrollView>

                    <View style={styles.modalBottomActions}>
                      <TouchableOpacity
                        style={styles.modalCloseButton}
                        onPress={() => setSelectedLog(null)}
                        activeOpacity={0.8}
                      >
                        <AppText style={styles.modalCloseButtonText}>Close</AppText>
                      </TouchableOpacity>
                    </View>
                  </>
                );
              })()}
          </View>
        </View>
      </Modal>
    </PlatformShell>
  );
}

const styles = StyleSheet.create({
  listContent: {
    paddingBottom: 24,
  },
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

  // ─── Single Compact Summary Card ───────────────────────────────────────────
  summaryCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 12,
    ...Platform.select({
      web: {
        boxShadow: '0 1px 3px rgba(0,0,0,0.03)',
      },
      default: {
        elevation: 1,
      },
    }),
  },
  summaryPrimaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  summaryPrimaryLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
    minWidth: 0,
  },
  summaryIconBox: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: '#EAF6F0',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  summaryTitleCol: {
    flex: 1,
    minWidth: 0,
  },
  summaryPrimaryLabel: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0F2E28',
    lineHeight: 18,
  },
  summaryScopeHint: {
    fontSize: 11.5,
    color: '#64748B',
    marginTop: 1,
  },
  summaryPrimaryValue: {
    fontSize: 22,
    fontWeight: '800',
    color: '#0F2E28',
    letterSpacing: -0.3,
    flexShrink: 0,
  },
  summaryDivider: {
    height: 1,
    backgroundColor: '#F1F5F9',
    marginVertical: 10,
  },
  breakdownRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    rowGap: 6,
    columnGap: 14,
  },
  breakdownItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  breakdownItemHalf: {
    minWidth: '42%',
  },
  breakdownLabel: {
    fontSize: 12.5,
    color: '#5E736E',
    fontWeight: '500',
  },
  breakdownValue: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0F2E28',
  },

  // ─── Category Filter Strip ─────────────────────────────────────────────────
  chipsScroll: {
    marginBottom: 10,
    width: '100%',
  },
  chipsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingRight: 4,
  },
  filterChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 20,
    borderWidth: 1,
  },
  filterChipActive: {
    backgroundColor: '#176F5B',
    borderColor: '#176F5B',
  },
  filterChipInactive: {
    backgroundColor: '#FFFFFF',
    borderColor: '#E2E8F0',
  },
  filterChipText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  filterChipTextActive: {
    color: '#FFFFFF',
  },
  filterChipTextInactive: {
    color: '#334155',
  },
  filterChipBadge: {
    borderRadius: 10,
    paddingHorizontal: 6,
    paddingVertical: 1,
    minWidth: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterChipBadgeActive: {
    backgroundColor: 'rgba(255,255,255,0.2)',
  },
  filterChipBadgeInactive: {
    backgroundColor: '#F1F5F9',
  },
  filterChipBadgeText: {
    fontSize: 11,
    fontWeight: '700',
  },
  filterChipBadgeTextActive: {
    color: '#FFFFFF',
  },
  filterChipBadgeTextInactive: {
    color: '#475569',
  },

  // ─── Search Row & Active Filters ───────────────────────────────────────────
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 10,
    width: '100%',
  },
  searchBar: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    height: 42,
    paddingHorizontal: 11,
  },
  searchIcon: {
    marginRight: 7,
    flexShrink: 0,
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
    width: 42,
    height: 42,
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
    flexShrink: 0,
  },
  filterIconButtonHighlighted: {
    borderColor: '#176F5B',
    backgroundColor: '#EAF6F0',
  },
  filterCountDot: {
    position: 'absolute',
    top: -4,
    right: -4,
    minWidth: 17,
    height: 17,
    borderRadius: 9,
    backgroundColor: '#176F5B',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
  },
  filterCountDotText: {
    fontSize: 9.5,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  activeFiltersWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 10,
    width: '100%',
  },
  activeFilterPillsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    flex: 1,
    minWidth: 0,
  },
  activeFilterPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#E4F4EC',
    borderRadius: 14,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  activeFilterPillText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: '#176F5B',
  },
  clearAllText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#176F5B',
    textDecorationLine: 'underline',
  },

  // ─── Clean 3-Tier Audit Cards ──────────────────────────────────────────────
  logCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 14,
    marginBottom: 10,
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
    alignItems: 'center',
    justifyContent: 'space-between',
    width: '100%',
    gap: 6,
  },
  cardTopLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 7,
    flex: 1,
    minWidth: 0,
  },
  cardIconBox: {
    width: 28,
    height: 28,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  actionBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  actionBadgeText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  cardCategoryText: {
    fontSize: 12,
    fontWeight: '500',
    color: '#64748B',
    flexShrink: 1,
  },
  moreButton: {
    width: 28,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    marginRight: -4,
  },
  cardMiddle: {
    marginTop: 10,
    gap: 3,
  },
  eventTitle: {
    fontSize: 15.5,
    fontWeight: '700',
    color: '#0F2E28',
    lineHeight: 21,
    flexWrap: 'wrap',
    ...Platform.select({
      web: {
        overflowWrap: 'anywhere',
        wordBreak: 'break-word',
      },
    }),
  },
  narrativeText: {
    fontSize: 13.5,
    color: '#334155',
    lineHeight: 19,
    flexWrap: 'wrap',
    ...Platform.select({
      web: {
        overflowWrap: 'anywhere',
        wordBreak: 'break-word',
      },
    }),
  },
  cardFooter: {
    marginTop: 10,
    paddingTop: 9,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
    gap: 4,
  },
  metaLine: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
  },
  metaIcon: {
    marginTop: 2,
    flexShrink: 0,
  },
  metaText: {
    fontSize: 12,
    color: '#64748B',
    lineHeight: 17,
    flex: 1,
    minWidth: 0,
  },
  metaActorText: {
    fontSize: 12,
    color: '#475569',
    fontWeight: '500',
    lineHeight: 17,
    flex: 1,
    minWidth: 0,
    ...Platform.select({
      web: {
        overflowWrap: 'anywhere',
        wordBreak: 'break-word',
      },
    }),
  },
  reasonInlineWrap: {
    marginTop: 2,
  },
  reasonInlineLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: '#475569',
  },
  reasonInlineText: {
    fontSize: 12.5,
    color: '#475569',
    lineHeight: 18,
    flexWrap: 'wrap',
    ...Platform.select({
      web: {
        overflowWrap: 'anywhere',
        wordBreak: 'break-word',
      },
    }),
  },
  expandToggleBtn: {
    alignSelf: 'flex-start',
    marginTop: 2,
  },
  expandToggleText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#176F5B',
  },

  emptyCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: Radius.lg,
    borderWidth: 1,
    borderColor: '#E2EBE6',
    padding: Spacing.lg,
    width: '100%',
  },

  // ─── Pagination Footer ─────────────────────────────────────────────────────
  paginationFooter: {
    marginTop: 6,
    marginBottom: 12,
    alignItems: 'center',
    gap: 10,
  },
  paginationRangeText: {
    fontSize: 12,
    color: '#64748B',
    fontWeight: '500',
  },
  paginationControlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    width: '100%',
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  pageBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#F4F8F6',
  },
  pageBtnDisabled: {
    backgroundColor: '#F8FAFC',
  },
  pageBtnText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: '#0F2E28',
  },
  pageBtnTextDisabled: {
    color: '#CBD5E1',
  },
  pageNumberLabel: {
    fontSize: 12.5,
    fontWeight: '600',
    color: '#475569',
  },

  // ─── Bottom Sheets (Quick Actions & Advanced Filters) ─────────────────────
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
    paddingBottom: 24,
    width: '100%',
    maxWidth: 540,
  },
  filterSheetContainer: {
    maxHeight: '85%',
  },
  filterSheetScroll: {
    marginTop: 8,
    marginBottom: 8,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  sheetHeaderTitleGroup: {
    flex: 1,
    marginRight: 10,
  },
  sheetTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#0F172A',
  },
  sheetSubtitle: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
  },
  sheetCloseBtn: {
    padding: 4,
  },
  sheetBody: {
    paddingVertical: 12,
    gap: 8,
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
    flexShrink: 0,
  },
  sheetActionTextCol: {
    flex: 1,
    minWidth: 0,
  },
  sheetActionLabel: {
    fontSize: 13.5,
    fontWeight: '600',
    color: '#0F172A',
  },
  sheetActionDesc: {
    fontSize: 11.5,
    color: '#64748B',
    marginTop: 2,
  },
  copiedToast: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#E4F4EC',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    alignSelf: 'center',
    marginTop: 4,
  },
  copiedToastText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#176F5B',
  },
  sheetCancelBtn: {
    marginTop: 6,
    backgroundColor: '#F1F5F9',
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetCancelBtnText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#475569',
  },

  filterSectionTitle: {
    fontSize: 11,
    fontWeight: '700',
    color: '#64748B',
    letterSpacing: 0.6,
    marginTop: 10,
    marginBottom: 8,
  },
  filterOptionsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
    marginBottom: 6,
  },
  filterOptionPill: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 18,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  filterOptionPillSelected: {
    backgroundColor: '#E4F4EC',
    borderColor: '#176F5B',
  },
  filterOptionText: {
    fontSize: 12.5,
    color: '#334155',
    fontWeight: '500',
  },
  filterOptionTextSelected: {
    color: '#176F5B',
    fontWeight: '700',
  },
  filterModalFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  filterResetBtn: {
    flex: 1,
    backgroundColor: '#F1F5F9',
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterResetBtnText: {
    fontSize: 13.5,
    fontWeight: '600',
    color: '#475569',
  },
  filterApplyBtn: {
    flex: 1,
    backgroundColor: '#176F5B',
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterApplyBtnText: {
    fontSize: 13.5,
    fontWeight: '700',
    color: '#FFFFFF',
  },

  // ─── Detail Inspection Modal ───────────────────────────────────────────────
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
    maxHeight: '86%',
    backgroundColor: '#FFFFFF',
    borderRadius: Radius.xl,
    overflow: 'hidden',
    ...Platform.select({
      web: {
        boxShadow: '0 8px 30px rgba(0, 0, 0, 0.12)',
      },
      default: {
        elevation: 8,
      },
    }),
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
    backgroundColor: '#FFFFFF',
  },
  modalHeaderTitleGroup: {
    flex: 1,
    minWidth: 0,
    marginRight: 10,
  },
  modalTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  modalHeaderTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#0F2E28',
    flex: 1,
    minWidth: 0,
  },
  modalEventId: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 3,
  },
  modalCloseBtn: {
    padding: 6,
    borderRadius: Radius.full,
    backgroundColor: '#F1F5F9',
  },
  modalScroll: {
    paddingHorizontal: 18,
    paddingVertical: 14,
  },
  modalBody: {
    gap: 14,
    paddingBottom: 16,
  },
  modalSummaryCard: {
    backgroundColor: '#F4F8F6',
    borderLeftWidth: 3,
    borderLeftColor: '#176F5B',
    borderRadius: 8,
    padding: 12,
    gap: 8,
  },
  modalSummaryText: {
    fontSize: 13.5,
    lineHeight: 19,
    color: '#0F2E28',
    fontWeight: '500',
  },
  modalOutcomeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  modalOutcomeLabel: {
    fontSize: 12,
    color: '#5E736E',
    fontWeight: '600',
  },
  outcomeBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
  },
  outcomeBadgeText: {
    fontSize: 11,
    fontWeight: '700',
  },
  modalSection: {
    gap: 6,
  },
  sectionHeaderLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#176F5B',
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
    paddingBottom: 4,
    marginBottom: 4,
  },
  reasonCallout: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 8,
    padding: 10,
  },
  reasonCalloutText: {
    fontSize: 13,
    color: '#334155',
    lineHeight: 18,
  },
  diffTable: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    padding: 10,
    gap: 8,
  },
  diffRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
    paddingBottom: 6,
  },
  diffKey: {
    fontSize: 12,
    fontWeight: '600',
    color: '#475569',
    minWidth: 110,
  },
  diffValuesCol: {
    flex: 1,
    gap: 2,
    alignItems: 'flex-end',
  },
  diffValBefore: {
    fontSize: 12,
    color: '#64748B',
  },
  diffValAfter: {
    fontSize: 12,
    fontWeight: '700',
    color: '#176F5B',
  },
  detailGrid: {
    gap: 7,
  },
  gridRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 12,
  },
  gridKey: {
    fontSize: 12,
    fontWeight: '600',
    color: '#64748B',
    minWidth: 105,
  },
  gridVal: {
    flex: 1,
    textAlign: 'right',
    fontSize: 12.5,
    color: '#0F172A',
    ...Platform.select({
      web: {
        overflowWrap: 'anywhere',
        wordBreak: 'break-word',
      },
    }),
  },
  monoText: {
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    fontSize: 11,
  },
  boundaryCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#F4F8F6',
    borderWidth: 1,
    borderColor: '#E2EBE6',
    borderRadius: Radius.md,
    padding: Spacing.sm,
    marginTop: 2,
  },
  boundaryText: {
    flex: 1,
    fontSize: 11.5,
    color: '#475569',
    lineHeight: 16,
  },
  modalBottomActions: {
    padding: 14,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
    backgroundColor: '#FAFDFB',
  },
  modalCloseButton: {
    height: 44,
    backgroundColor: '#176F5B',
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
  },
  modalCloseButtonText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
});
