/**
 * Pickleball Multi-Club Platform — Platform Admin Audit Log
 *
 * Clean, mobile-first administrative audit trail following the shared
 * Platform Admin, Club Side, and Player Side design system:
 * - Standard PortalSectionHeader ("Audit Log") via PlatformShell + compact intro line
 * - Single compact summary container: Total Recorded Events + non-zero category breakdown
 * - One clean search bar + compact filter trigger button (no horizontal category tab strip)
 * - Clear "Recent Activity" section heading with result count + 3-tier audit cards
 * - Structured Filter Audit Log form sheet/modal using uniform select & searchable-select
 *   controls (Date range, Event category, Action type, Administrator, Execution outcome)
 * - Sticky Clear Filters / Apply Filters footer that never overlaps form content
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FlatList,
  KeyboardAvoidingView,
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
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AlertTriangle,
  ArrowLeft,
  Building2,
  Check,
  CheckCircle2,
  ChevronDown,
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
  Search,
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
  PlatformAuditActionOption,
  PlatformAuditActorOption,
  PlatformAuditLogItem,
  platformApplicationsApi,
} from '@/services/api/clubApplications';
import { Radius, Spacing } from '@/theme';

type CategoryFilter = 'all' | 'applications' | 'club_status' | 'settings_support' | 'roles';
type OutcomeFilter = 'all' | 'success' | 'failure';
type DateRangePreset = 'all' | 'today' | '7d' | '30d' | 'custom';
type ActivePickerKind = null | 'date' | 'category' | 'action' | 'actor' | 'outcome';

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

const DATE_PRESET_OPTIONS: { value: DateRangePreset; label: string }[] = [
  { value: 'all', label: 'All Time' },
  { value: 'today', label: 'Today' },
  { value: '7d', label: 'Last 7 Days' },
  { value: '30d', label: 'Last 30 Days' },
  { value: 'custom', label: 'Custom Range' },
];

const CATEGORY_OPTIONS: { value: CategoryFilter; label: string }[] = [
  { value: 'all', label: 'All Categories' },
  { value: 'applications', label: 'Applications' },
  { value: 'club_status', label: 'Club Status' },
  { value: 'settings_support', label: 'Settings & Support' },
  { value: 'roles', label: 'Club Roles' },
];

const OUTCOME_OPTIONS: { value: OutcomeFilter; label: string }[] = [
  { value: 'all', label: 'All Outcomes' },
  { value: 'success', label: 'Success' },
  { value: 'failure', label: 'Failure / Error' },
];

function isValidIsoDateInput(val: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(val.trim())) return false;
  const d = new Date(`${val.trim()}T00:00:00Z`);
  return !isNaN(d.getTime());
}

function computeDateBounds(
  preset: DateRangePreset,
  customFrom: string,
  customTo: string
): { fromDate?: string; toDate?: string } {
  if (preset === 'all') return {};
  if (preset === 'custom') {
    const out: { fromDate?: string; toDate?: string } = {};
    if (isValidIsoDateInput(customFrom)) {
      out.fromDate = new Date(`${customFrom.trim()}T00:00:00.000Z`).toISOString();
    }
    if (isValidIsoDateInput(customTo)) {
      out.toDate = new Date(`${customTo.trim()}T23:59:59.999Z`).toISOString();
    }
    return out;
  }
  const now = new Date();
  if (preset === 'today') {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
    return { fromDate: start.toISOString(), toDate: now.toISOString() };
  }
  const days = preset === '7d' ? 7 : 30;
  const start = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
  return { fromDate: start.toISOString(), toDate: now.toISOString() };
}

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
        narrative: `Approved onboarding application for "${entityName || 'facility'}" and provisioned club access.`,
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
        narrative: `Suspended facility access for "${entityName || 'club'}". Bookings and member access paused.`,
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
            : `Updated staff role (${roleVal}) for ${entityName || 'staff account'}.`,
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

      let categoryName = 'System';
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
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const listRef = useRef<FlatList<PlatformAuditLogItem>>(null);
  const pageSize = 25;

  const isDesktopOrTablet = width >= 768;

  const [logs, setLogs] = useState<PlatformAuditLogItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [actionCounts, setActionCounts] = useState<Record<string, number>>({});
  const [serverCategoryCounts, setServerCategoryCounts] = useState<Record<string, number> | null>(
    null
  );
  const [actorOptions, setActorOptions] = useState<PlatformAuditActorOption[]>([]);
  const [availableActions, setAvailableActions] = useState<PlatformAuditActionOption[]>([]);

  // Applied filter state
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all');
  const [dateRange, setDateRange] = useState<DateRangePreset>('all');
  const [customFromDate, setCustomFromDate] = useState('');
  const [customToDate, setCustomToDate] = useState('');
  const [actionFilter, setActionFilter] = useState<string>('all');
  const [actorFilter, setActorFilter] = useState<string>('');
  const [outcomeFilter, setOutcomeFilter] = useState<OutcomeFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');

  // Structured Filter Form Modal state
  const [isFilterModalOpen, setIsFilterModalOpen] = useState(false);
  const [activePicker, setActivePicker] = useState<ActivePickerKind>(null);
  const [pickerSearch, setPickerSearch] = useState('');
  const [draftDateRange, setDraftDateRange] = useState<DateRangePreset>('all');
  const [draftCustomFrom, setDraftCustomFrom] = useState('');
  const [draftCustomTo, setDraftCustomTo] = useState('');
  const [draftCategory, setDraftCategory] = useState<CategoryFilter>('all');
  const [draftAction, setDraftAction] = useState<string>('all');
  const [draftActor, setDraftActor] = useState<string>('');
  const [draftOutcome, setDraftOutcome] = useState<OutcomeFilter>('all');
  const [dateError, setDateError] = useState<string | null>(null);

  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Expanded long-text cards
  const [expandedCardIds, setExpandedCardIds] = useState<Record<string, boolean>>({});

  // Detail inspection modal & 3-dots quick sheet
  const [selectedLog, setSelectedLog] = useState<PlatformAuditLogItem | null>(null);
  const [menuLog, setMenuLog] = useState<PlatformAuditLogItem | null>(null);
  const [copiedNotice, setCopiedNotice] = useState<string | null>(null);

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
        const bounds = computeDateBounds(dateRange, customFromDate, customToDate);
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
        if (Array.isArray(res.available_actions)) {
          setAvailableActions(res.available_actions);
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
    [
      page,
      pageSize,
      categoryFilter,
      dateRange,
      customFromDate,
      customToDate,
      actionFilter,
      outcomeFilter,
      actorFilter,
      debouncedSearch,
    ]
  );

  useEffect(() => {
    fetchLogs(false, page);
  }, [fetchLogs, page]);

  // Accurate scoped category counts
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

  // Show only meaningful non-zero categories in the compact summary
  const meaningfulSummaryBreakdown = useMemo(() => {
    const items: { key: string; label: string; count: number }[] = [
      { key: 'applications', label: 'Applications', count: categoryCounts.applications },
      { key: 'club_status', label: 'Club Status', count: categoryCounts.club_status },
      { key: 'settings_support', label: 'Settings & Support', count: categoryCounts.settings_support },
      { key: 'roles', label: 'Club Roles', count: categoryCounts.roles },
    ];
    return items.filter((item) => item.count > 0);
  }, [categoryCounts]);

  // Dynamic action options from backend `available_actions` (with safe fallback from actionCounts)
  const resolvedActionOptions = useMemo(() => {
    const list: { value: string; label: string }[] = [{ value: 'all', label: 'All Actions' }];
    const seen = new Set<string>(['all']);

    for (const act of availableActions) {
      if (act?.action && !seen.has(act.action)) {
        seen.add(act.action);
        list.push({ value: act.action, label: act.label || act.action });
      }
    }

    for (const key of Object.keys(actionCounts)) {
      if (!seen.has(key)) {
        seen.add(key);
        const friendly = key
          .replace(/\./g, ' ')
          .replace(/_/g, ' ')
          .replace(/\b\w/g, (c) => c.toUpperCase());
        list.push({ value: key, label: friendly });
      }
    }
    return list;
  }, [availableActions, actionCounts]);

  const activeFilterCount =
    (dateRange !== 'all' ? 1 : 0) +
    (categoryFilter !== 'all' ? 1 : 0) +
    (actionFilter !== 'all' ? 1 : 0) +
    (actorFilter ? 1 : 0) +
    (outcomeFilter !== 'all' ? 1 : 0);

  const hasAnyActiveFilter = activeFilterCount > 0 || debouncedSearch.length > 0;

  const openFilterModal = () => {
    setDraftDateRange(dateRange);
    setDraftCustomFrom(customFromDate);
    setDraftCustomTo(customToDate);
    setDraftCategory(categoryFilter);
    setDraftAction(actionFilter);
    setDraftActor(actorFilter);
    setDraftOutcome(outcomeFilter);
    setActivePicker(null);
    setPickerSearch('');
    setDateError(null);
    setIsFilterModalOpen(true);
  };

  const closeFilterModalWithoutApply = () => {
    setActivePicker(null);
    setPickerSearch('');
    setDateError(null);
    setIsFilterModalOpen(false);
  };

  const handleApplyFilters = () => {
    if (draftDateRange === 'custom') {
      const hasFrom = draftCustomFrom.trim().length > 0;
      const hasTo = draftCustomTo.trim().length > 0;
      if (!hasFrom && !hasTo) {
        setDateError('Enter a start or end date (YYYY-MM-DD) for custom range.');
        return;
      }
      if ((hasFrom && !isValidIsoDateInput(draftCustomFrom)) || (hasTo && !isValidIsoDateInput(draftCustomTo))) {
        setDateError('Use valid YYYY-MM-DD dates.');
        return;
      }
    }
    setDateRange(draftDateRange);
    setCustomFromDate(draftCustomFrom.trim());
    setCustomToDate(draftCustomTo.trim());
    setCategoryFilter(draftCategory);
    setActionFilter(draftAction);
    setActorFilter(draftActor);
    setOutcomeFilter(draftOutcome);
    setPage(1);
    setActivePicker(null);
    setDateError(null);
    setIsFilterModalOpen(false);
  };

  const handleClearFilters = () => {
    setSearchQuery('');
    setDebouncedSearch('');
    setDateRange('all');
    setCustomFromDate('');
    setCustomToDate('');
    setCategoryFilter('all');
    setActionFilter('all');
    setActorFilter('');
    setOutcomeFilter('all');

    setDraftDateRange('all');
    setDraftCustomFrom('');
    setDraftCustomTo('');
    setDraftCategory('all');
    setDraftAction('all');
    setDraftActor('');
    setDraftOutcome('all');
    setDateError(null);
    setActivePicker(null);
    setPickerSearch('');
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

  const getDateSummaryLabel = (preset: DateRangePreset, fromStr: string, toStr: string) => {
    if (preset === 'custom') {
      if (fromStr && toStr) return `${fromStr} → ${toStr}`;
      if (fromStr) return `From ${fromStr}`;
      if (toStr) return `Until ${toStr}`;
      return 'Custom Range';
    }
    return DATE_PRESET_OPTIONS.find((d) => d.value === preset)?.label || 'All Time';
  };

  const getActionLabel = (actionKey: string) => {
    if (actionKey === 'all') return 'All Actions';
    return resolvedActionOptions.find((a) => a.value === actionKey)?.label || actionKey;
  };

  const getActorDisplay = (actorEmail: string) => {
    if (!actorEmail) return 'All Administrators';
    const match = actorOptions.find((a) => a.actor_email === actorEmail);
    if (match?.actor_name?.trim()) {
      return `${match.actor_name.trim()} (${match.actor_email})`;
    }
    return actorEmail;
  };

  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const startItem = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const endItem = Math.min(page * pageSize, total);

  const toggleExpandCard = (id: string) => {
    setExpandedCardIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const maxFilterSheetHeight = Math.min(
    Math.round(height * 0.86),
    height - insets.top - 24
  );

  const filteredPickerOptions = useMemo(() => {
    const q = pickerSearch.trim().toLowerCase();
    if (activePicker === 'date') {
      return DATE_PRESET_OPTIONS.map((o) => ({ value: o.value, label: o.label, sub: '' }));
    }
    if (activePicker === 'category') {
      return CATEGORY_OPTIONS.map((o) => ({ value: o.value, label: o.label, sub: '' }));
    }
    if (activePicker === 'outcome') {
      return OUTCOME_OPTIONS.map((o) => ({ value: o.value, label: o.label, sub: '' }));
    }
    if (activePicker === 'action') {
      return resolvedActionOptions
        .filter((o) => !q || o.label.toLowerCase().includes(q) || o.value.toLowerCase().includes(q))
        .map((o) => ({ value: o.value, label: o.label, sub: o.value === 'all' ? '' : o.value }));
    }
    if (activePicker === 'actor') {
      const items: { value: string; label: string; sub: string }[] = [
        { value: '', label: 'All Administrators', sub: '' },
      ];
      for (const act of actorOptions) {
        const name = act.actor_name?.trim() || act.actor_email;
        const email = act.actor_email;
        if (
          !q ||
          name.toLowerCase().includes(q) ||
          email.toLowerCase().includes(q)
        ) {
          items.push({
            value: email,
            label: name,
            sub: name !== email ? email : '',
          });
        }
      }
      return items;
    }
    return [];
  }, [activePicker, pickerSearch, resolvedActionOptions, actorOptions]);

  const pickerTitleMap: Record<Exclude<ActivePickerKind, null>, string> = {
    date: 'Select Date Range',
    category: 'Select Event Category',
    action: 'Select Action Type',
    actor: 'Select Administrator',
    outcome: 'Select Execution Outcome',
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
            {/* Intro line */}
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
                    <AppText style={styles.summaryPrimaryLabel}>
                      Total Recorded Events
                    </AppText>
                    {hasAnyActiveFilter && (
                      <AppText style={styles.summaryScopeHint}>Matching active filters</AppText>
                    )}
                  </View>
                </View>
                <AppText style={styles.summaryPrimaryValue}>{categoryCounts.all}</AppText>
              </View>

              {meaningfulSummaryBreakdown.length > 0 && (
                <>
                  <View style={styles.summaryDivider} />
                  <View style={styles.breakdownRow}>
                    {meaningfulSummaryBreakdown.map((cat) => (
                      <View key={cat.key} style={styles.breakdownItem}>
                        <AppText style={styles.breakdownValue}>{cat.count}</AppText>
                        <AppText style={styles.breakdownLabel}>{cat.label}</AppText>
                      </View>
                    ))}
                  </View>
                </>
              )}
            </View>

            {/* C. Clean Search Row + Compact Filter Button (No category tabs here) */}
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
                  activeFilterCount > 0 && styles.filterIconButtonHighlighted,
                ]}
                onPress={openFilterModal}
                activeOpacity={0.75}
                accessibilityLabel="Filter Audit Log"
                accessibilityRole="button"
              >
                <SlidersHorizontal
                  size={17}
                  color={activeFilterCount > 0 ? '#176F5B' : '#475569'}
                />
                {activeFilterCount > 0 && (
                  <View style={styles.filterCountDot}>
                    <AppText style={styles.filterCountDotText}>{activeFilterCount}</AppText>
                  </View>
                )}
              </TouchableOpacity>
            </View>

            {/* Active Filter Indicators (only when filters or search are active) */}
            {hasAnyActiveFilter && (
              <View style={styles.activeFiltersWrap}>
                <View style={styles.activeFilterPillsRow}>
                  {dateRange !== 'all' && (
                    <TouchableOpacity
                      style={styles.activeFilterPill}
                      onPress={() => {
                        setDateRange('all');
                        setCustomFromDate('');
                        setCustomToDate('');
                        setPage(1);
                      }}
                    >
                      <AppText style={styles.activeFilterPillText} numberOfLines={1}>
                        Date: {getDateSummaryLabel(dateRange, customFromDate, customToDate)}
                      </AppText>
                      <X size={12} color="#176F5B" />
                    </TouchableOpacity>
                  )}

                  {categoryFilter !== 'all' && (
                    <TouchableOpacity
                      style={styles.activeFilterPill}
                      onPress={() => {
                        setCategoryFilter('all');
                        setPage(1);
                      }}
                    >
                      <AppText style={styles.activeFilterPillText} numberOfLines={1}>
                        Category: {CATEGORY_OPTIONS.find((c) => c.value === categoryFilter)?.label}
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
                      <AppText style={styles.activeFilterPillText} numberOfLines={1}>
                        Action: {getActionLabel(actionFilter)}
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
                      <AppText style={styles.activeFilterPillText} numberOfLines={1}>
                        Admin: {actorFilter}
                      </AppText>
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
                      <AppText style={styles.activeFilterPillText} numberOfLines={1}>
                        Outcome: {outcomeFilter === 'success' ? 'Success' : 'Failure / Error'}
                      </AppText>
                      <X size={12} color="#176F5B" />
                    </TouchableOpacity>
                  )}

                  {debouncedSearch !== '' && (
                    <TouchableOpacity
                      style={styles.activeFilterPill}
                      onPress={() => setSearchQuery('')}
                    >
                      <AppText style={styles.activeFilterPillText} numberOfLines={1}>
                        Search: &quot;{debouncedSearch}&quot;
                      </AppText>
                      <X size={12} color="#176F5B" />
                    </TouchableOpacity>
                  )}
                </View>

                <TouchableOpacity
                  onPress={handleClearFilters}
                  hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                  accessibilityRole="button"
                  accessibilityLabel="Clear all active filters"
                >
                  <AppText style={styles.clearAllText}>Clear Filters</AppText>
                </TouchableOpacity>
              </View>
            )}

            {/* D. Recent Activity Section Heading + Matching Results Count */}
            <View style={styles.sectionHeaderRow}>
              <AppText style={styles.sectionHeading}>Recent Activity</AppText>
              <AppText style={styles.sectionCountText}>
                {total} {total === 1 ? 'result' : 'results'}
              </AppText>
            </View>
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
                    ? 'No recorded events match your active search or filters.'
                    : 'No administrative actions have been recorded yet.'
                }
                actionLabel={hasAnyActiveFilter ? 'Clear Filters' : undefined}
                onAction={hasAnyActiveFilter ? handleClearFilters : undefined}
              />
            </Card>
          )
        }
        renderItem={({ item }) => {
          const pres = getEventPresentation(item);
          const dateInfo = formatAuditDate(item.created_at);
          const cleanReason = cleanReasonText(item.reason);
          const isExpanded = Boolean(expandedCardIds[item.id]);
          const isLongNarrative = pres.narrative.length > 150;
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
              {/* 1. Action status and category + more-actions menu */}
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

              {/* 2 & 3. Affected entity name + short readable description */}
              <View style={styles.cardMiddle}>
                <AppText style={styles.eventTitle}>{pres.entityTitle}</AppText>
                <AppText
                  style={styles.narrativeText}
                  numberOfLines={hasExpandableText && !isExpanded ? 3 : undefined}
                >
                  {pres.narrative}
                </AppText>
              </View>

              {/* 4, 5, 6. Timestamp, Administrator (if available), Reason (if available) */}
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
          <View
            style={[styles.sheetContainer, { paddingBottom: Math.max(insets.bottom, 16) + 8 }]}
            onStartShouldSetResponder={() => true}
          >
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
                <X size={18} color="#475569" />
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

      {/* ─── Structured Filter Form Sheet (Mobile Bottom Sheet / Desktop Modal) ── */}
      <Modal
        visible={isFilterModalOpen}
        animationType="fade"
        transparent
        onRequestClose={closeFilterModalWithoutApply}
      >
        <TouchableOpacity
          style={[
            styles.filterBackdrop,
            isDesktopOrTablet && styles.filterBackdropCentered,
          ]}
          activeOpacity={1}
          onPress={closeFilterModalWithoutApply}
        >
          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            style={[
              styles.filterKeyboardWrap,
              isDesktopOrTablet && styles.filterKeyboardWrapCentered,
            ]}
            pointerEvents="box-none"
          >
            <View
              style={[
                styles.filterSheetContainer,
                isDesktopOrTablet && styles.filterModalDesktop,
                { maxHeight: maxFilterSheetHeight },
              ]}
              onStartShouldSetResponder={() => true}
            >
              {/* Fixed Sheet Header */}
              <View style={styles.filterSheetHeader}>
                {activePicker ? (
                  <TouchableOpacity
                    style={styles.pickerBackBtn}
                    onPress={() => {
                      setActivePicker(null);
                      setPickerSearch('');
                    }}
                    accessibilityRole="button"
                    accessibilityLabel="Back to filters"
                  >
                    <ArrowLeft size={18} color="#0F2E28" />
                    <AppText style={styles.filterSheetTitle}>
                      {pickerTitleMap[activePicker]}
                    </AppText>
                  </TouchableOpacity>
                ) : (
                  <View style={styles.sheetHeaderTitleGroup}>
                    <AppText style={styles.filterSheetTitle}>Filter Audit Log</AppText>
                    <AppText style={styles.filterSheetSubtitle}>
                      Narrow events by date range, category, action, or administrator
                    </AppText>
                  </View>
                )}

                <TouchableOpacity
                  onPress={closeFilterModalWithoutApply}
                  style={styles.sheetCloseBtn}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  accessibilityLabel="Close filter panel"
                >
                  <X size={18} color="#475569" />
                </TouchableOpacity>
              </View>

              {/* Scrollable Form Body OR Select Option List */}
              {activePicker === null ? (
                <ScrollView
                  style={styles.filterFormScroll}
                  contentContainerStyle={styles.filterFormContent}
                  showsVerticalScrollIndicator={false}
                  keyboardShouldPersistTaps="handled"
                >
                  {/* 1. Date Range */}
                  <View style={styles.fieldGroup}>
                    <AppText style={styles.fieldLabel}>Date range</AppText>
                    <TouchableOpacity
                      style={styles.selectControl}
                      onPress={() => {
                        setPickerSearch('');
                        setActivePicker('date');
                      }}
                      activeOpacity={0.75}
                      accessibilityRole="button"
                      accessibilityLabel="Select Date range"
                    >
                      <AppText style={styles.selectValueText} numberOfLines={1}>
                        {getDateSummaryLabel(draftDateRange, draftCustomFrom, draftCustomTo)}
                      </AppText>
                      <ChevronDown size={16} color="#64748B" />
                    </TouchableOpacity>

                    {draftDateRange === 'custom' && (
                      <View style={styles.customDateGrid}>
                        <View style={styles.customDateCol}>
                          <AppText style={styles.customDateLabel}>From (YYYY-MM-DD)</AppText>
                          <TextInput
                            style={styles.customDateInput}
                            value={draftCustomFrom}
                            onChangeText={(txt) => {
                              setDraftCustomFrom(txt);
                              setDateError(null);
                            }}
                            placeholder="2026-12-01"
                            placeholderTextColor="#94A3B8"
                            autoCapitalize="none"
                            autoCorrect={false}
                          />
                        </View>
                        <View style={styles.customDateCol}>
                          <AppText style={styles.customDateLabel}>To (YYYY-MM-DD)</AppText>
                          <TextInput
                            style={styles.customDateInput}
                            value={draftCustomTo}
                            onChangeText={(txt) => {
                              setDraftCustomTo(txt);
                              setDateError(null);
                            }}
                            placeholder="2026-12-08"
                            placeholderTextColor="#94A3B8"
                            autoCapitalize="none"
                            autoCorrect={false}
                          />
                        </View>
                      </View>
                    )}

                    {dateError && <AppText style={styles.dateErrorText}>{dateError}</AppText>}
                  </View>

                  {/* 2. Event Category */}
                  <View style={styles.fieldGroup}>
                    <AppText style={styles.fieldLabel}>Event category</AppText>
                    <TouchableOpacity
                      style={styles.selectControl}
                      onPress={() => {
                        setPickerSearch('');
                        setActivePicker('category');
                      }}
                      activeOpacity={0.75}
                      accessibilityRole="button"
                      accessibilityLabel="Select Event category"
                    >
                      <AppText style={styles.selectValueText} numberOfLines={1}>
                        {CATEGORY_OPTIONS.find((c) => c.value === draftCategory)?.label ||
                          'All Categories'}
                      </AppText>
                      <ChevronDown size={16} color="#64748B" />
                    </TouchableOpacity>
                  </View>

                  {/* 3. Action Type (Searchable Select) */}
                  <View style={styles.fieldGroup}>
                    <AppText style={styles.fieldLabel}>Action type</AppText>
                    <TouchableOpacity
                      style={styles.selectControl}
                      onPress={() => {
                        setPickerSearch('');
                        setActivePicker('action');
                      }}
                      activeOpacity={0.75}
                      accessibilityRole="button"
                      accessibilityLabel="Select Action type"
                    >
                      <AppText style={styles.selectValueText} numberOfLines={1}>
                        {getActionLabel(draftAction)}
                      </AppText>
                      <ChevronDown size={16} color="#64748B" />
                    </TouchableOpacity>
                  </View>

                  {/* 4. Administrator (Searchable Select) */}
                  <View style={styles.fieldGroup}>
                    <AppText style={styles.fieldLabel}>Administrator</AppText>
                    <TouchableOpacity
                      style={styles.selectControl}
                      onPress={() => {
                        setPickerSearch('');
                        setActivePicker('actor');
                      }}
                      activeOpacity={0.75}
                      accessibilityRole="button"
                      accessibilityLabel="Select Administrator"
                    >
                      <AppText style={styles.selectValueText} numberOfLines={1}>
                        {getActorDisplay(draftActor)}
                      </AppText>
                      <ChevronDown size={16} color="#64748B" />
                    </TouchableOpacity>
                  </View>

                  {/* 5. Execution Outcome */}
                  <View style={styles.fieldGroup}>
                    <AppText style={styles.fieldLabel}>Execution outcome</AppText>
                    <TouchableOpacity
                      style={styles.selectControl}
                      onPress={() => {
                        setPickerSearch('');
                        setActivePicker('outcome');
                      }}
                      activeOpacity={0.75}
                      accessibilityRole="button"
                      accessibilityLabel="Select Execution outcome"
                    >
                      <AppText style={styles.selectValueText} numberOfLines={1}>
                        {OUTCOME_OPTIONS.find((o) => o.value === draftOutcome)?.label ||
                          'All Outcomes'}
                      </AppText>
                      <ChevronDown size={16} color="#64748B" />
                    </TouchableOpacity>
                  </View>
                </ScrollView>
              ) : (
                <View style={styles.pickerContainer}>
                  {(activePicker === 'action' || activePicker === 'actor') && (
                    <View style={styles.pickerSearchBox}>
                      <Search size={15} color="#94A3B8" />
                      <TextInput
                        style={styles.pickerSearchInput}
                        value={pickerSearch}
                        onChangeText={setPickerSearch}
                        placeholder={
                          activePicker === 'action'
                            ? 'Search action types...'
                            : 'Search admin name or email...'
                        }
                        placeholderTextColor="#94A3B8"
                        autoCapitalize="none"
                        autoCorrect={false}
                      />
                      {pickerSearch.length > 0 && (
                        <TouchableOpacity onPress={() => setPickerSearch('')}>
                          <X size={14} color="#94A3B8" />
                        </TouchableOpacity>
                      )}
                    </View>
                  )}

                  <ScrollView
                    style={styles.pickerOptionsScroll}
                    showsVerticalScrollIndicator={false}
                    keyboardShouldPersistTaps="handled"
                  >
                    {filteredPickerOptions.length === 0 ? (
                      <View style={styles.pickerEmptyWrap}>
                        <AppText style={styles.pickerEmptyText}>No matching options</AppText>
                      </View>
                    ) : (
                      filteredPickerOptions.map((opt) => {
                        const isSelected =
                          (activePicker === 'date' && draftDateRange === opt.value) ||
                          (activePicker === 'category' && draftCategory === opt.value) ||
                          (activePicker === 'action' && draftAction === opt.value) ||
                          (activePicker === 'actor' && draftActor === opt.value) ||
                          (activePicker === 'outcome' && draftOutcome === opt.value);

                        return (
                          <TouchableOpacity
                            key={`${activePicker}-${opt.value || 'all'}`}
                            style={[
                              styles.pickerOptionRow,
                              isSelected && styles.pickerOptionRowSelected,
                            ]}
                            onPress={() => {
                              if (activePicker === 'date') {
                                setDraftDateRange(opt.value as DateRangePreset);
                              } else if (activePicker === 'category') {
                                setDraftCategory(opt.value as CategoryFilter);
                              } else if (activePicker === 'action') {
                                setDraftAction(opt.value);
                              } else if (activePicker === 'actor') {
                                setDraftActor(opt.value);
                              } else if (activePicker === 'outcome') {
                                setDraftOutcome(opt.value as OutcomeFilter);
                              }
                              setActivePicker(null);
                              setPickerSearch('');
                            }}
                            activeOpacity={0.7}
                          >
                            <View style={styles.pickerOptionTextCol}>
                              <AppText
                                style={[
                                  styles.pickerOptionLabel,
                                  isSelected && styles.pickerOptionLabelSelected,
                                ]}
                              >
                                {opt.label}
                              </AppText>
                              {!!opt.sub && (
                                <AppText style={styles.pickerOptionSub}>{opt.sub}</AppText>
                              )}
                            </View>
                            {isSelected && <Check size={16} color="#176F5B" strokeWidth={2.4} />}
                          </TouchableOpacity>
                        );
                      })
                    )}
                  </ScrollView>
                </View>
              )}

              {/* Sticky Footer (Always accessible at bottom of filter sheet) */}
              {activePicker === null && (
                <View
                  style={[
                    styles.filterModalFooter,
                    {
                      paddingBottom: isDesktopOrTablet
                        ? 16
                        : Math.max(insets.bottom, 16),
                    },
                  ]}
                >
                  <TouchableOpacity
                    style={styles.filterResetBtn}
                    onPress={handleClearFilters}
                    accessibilityRole="button"
                    accessibilityLabel="Clear Filters"
                  >
                    <AppText style={styles.filterResetBtnText}>Clear Filters</AppText>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={styles.filterApplyBtn}
                    onPress={handleApplyFilters}
                    accessibilityRole="button"
                    accessibilityLabel="Apply Filters"
                  >
                    <AppText style={styles.filterApplyBtnText}>Apply Filters</AppText>
                  </TouchableOpacity>
                </View>
              )}
            </View>
          </KeyboardAvoidingView>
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
                        <X size={18} color="#475569" />
                      </TouchableOpacity>
                    </View>

                    <ScrollView style={styles.modalScroll} showsVerticalScrollIndicator={false}>
                      <View style={styles.modalBody}>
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

  // ─── Compact Activity Summary ──────────────────────────────────────────────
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
    marginVertical: 9,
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
    gap: 5,
  },
  breakdownValue: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0F2E28',
  },
  breakdownLabel: {
    fontSize: 12.5,
    color: '#5E736E',
    fontWeight: '500',
  },

  // ─── Search Row & Filter Trigger ───────────────────────────────────────────
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 12,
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
    height: 44,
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
    width: 44,
    height: 44,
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
    marginBottom: 12,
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
    paddingVertical: 5,
    maxWidth: '100%',
  },
  activeFilterPillText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: '#176F5B',
    flexShrink: 1,
  },
  clearAllText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#176F5B',
    textDecorationLine: 'underline',
  },

  // ─── Recent Activity Section Heading ───────────────────────────────────────
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  sectionHeading: {
    fontSize: 16,
    fontWeight: '700',
    color: '#0F2E28',
    letterSpacing: -0.2,
  },
  sectionCountText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: '#64748B',
  },

  // ─── Audit Activity Cards ──────────────────────────────────────────────────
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

  // ─── Quick Actions Bottom Sheet ────────────────────────────────────────────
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
    width: '100%',
    maxWidth: 520,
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
    minWidth: 0,
    marginRight: 10,
  },
  sheetTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#0F2E28',
  },
  sheetSubtitle: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
  },
  sheetCloseBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#F3F6F5',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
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
    color: '#0F2E28',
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
    marginTop: 4,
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

  // ─── Structured Filter Form Modal / Sheet ──────────────────────────────────
  filterBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 46, 40, 0.45)',
    justifyContent: 'flex-end',
  },
  filterBackdropCentered: {
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  filterKeyboardWrap: {
    width: '100%',
    justifyContent: 'flex-end',
  },
  filterKeyboardWrapCentered: {
    width: '100%',
    maxWidth: 480,
    justifyContent: 'center',
  },
  filterSheetContainer: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    width: '100%',
    overflow: 'hidden',
    ...Platform.select({
      web: {
        boxShadow: '0 12px 32px rgba(0, 0, 0, 0.16)',
      },
      default: {
        elevation: 10,
      },
    }),
  },
  filterModalDesktop: {
    borderRadius: 20,
  },
  filterSheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    backgroundColor: '#FFFFFF',
  },
  filterSheetTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: '#0F2E28',
  },
  filterSheetSubtitle: {
    fontSize: 12.5,
    color: '#64748B',
    marginTop: 2,
    lineHeight: 17,
  },
  pickerBackBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
    minWidth: 0,
    marginRight: 10,
  },
  filterFormScroll: {
    flexGrow: 0,
    flexShrink: 1,
  },
  filterFormContent: {
    paddingHorizontal: 18,
    paddingTop: 14,
    paddingBottom: 16,
    gap: 14,
  },
  fieldGroup: {
    gap: 6,
  },
  fieldLabel: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#2A4540',
  },
  selectControl: {
    height: 44,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#F8FAFC',
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  selectValueText: {
    flex: 1,
    minWidth: 0,
    fontSize: 13.5,
    color: '#0F2E28',
    fontWeight: '500',
  },
  customDateGrid: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 4,
  },
  customDateCol: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  customDateLabel: {
    fontSize: 11.5,
    fontWeight: '600',
    color: '#64748B',
  },
  customDateInput: {
    height: 40,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 10,
    fontSize: 13,
    color: '#0F172A',
  },
  dateErrorText: {
    fontSize: 12,
    color: '#DC2626',
    marginTop: 2,
  },

  // Searchable Drill-Down Picker inside Filter Modal
  pickerContainer: {
    flexShrink: 1,
    paddingHorizontal: 18,
    paddingTop: 12,
    paddingBottom: 16,
  },
  pickerSearchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 42,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#F8FAFC',
    paddingHorizontal: 11,
    marginBottom: 10,
  },
  pickerSearchInput: {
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
  pickerOptionsScroll: {
    maxHeight: 320,
  },
  pickerEmptyWrap: {
    paddingVertical: 24,
    alignItems: 'center',
  },
  pickerEmptyText: {
    fontSize: 13,
    color: '#64748B',
  },
  pickerOptionRow: {
    minHeight: 46,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    marginBottom: 4,
  },
  pickerOptionRowSelected: {
    backgroundColor: '#EAF6F0',
  },
  pickerOptionTextCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  pickerOptionLabel: {
    fontSize: 13.5,
    fontWeight: '500',
    color: '#0F2E28',
  },
  pickerOptionLabelSelected: {
    fontWeight: '700',
    color: '#176F5B',
  },
  pickerOptionSub: {
    fontSize: 12,
    color: '#64748B',
    ...Platform.select({
      web: {
        overflowWrap: 'anywhere',
        wordBreak: 'break-word',
      },
    }),
  },

  filterModalFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 18,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    backgroundColor: '#FFFFFF',
  },
  filterResetBtn: {
    flex: 1,
    height: 44,
    backgroundColor: '#F1F5F9',
    borderRadius: 10,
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
    height: 44,
    backgroundColor: '#176F5B',
    borderRadius: 10,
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
