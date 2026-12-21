/**
 * Pickleball Multi-Club Platform — Platform Admin Audit Log
 *
 * Implements the official Audit Log reference design within the shared
 * Platform Admin / Club Side / Player Side design system:
 * - Standardized PortalSectionHeader ("Audit Log") + compact subtitle
 * - Two-section Audit Metrics Summary card:
 *     Left: green clipboard icon container + "Total Events" + prominent count
 *     Right: color-coded category rows (Applications, Club Roles, Club Status, Settings & Support)
 * - Full-width search bar + green-accented filter button opening the structured Filter Audit Log form
 * - "Recent Activity" section header + matching result count
 * - Reference-matched activity cards with slim left accent bar, icon container, entity title,
 *   category badge, status pill, readable description, metadata divider (calendar + actor + chevron)
 * - Clean Details inspection modal (including copy Event ID / Admin Email + before/after diffs)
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
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AlertTriangle,
  ArrowLeft,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Clock,
  Copy,
  FileCheck,
  FileText,
  LifeBuoy,
  Lock,
  RefreshCw,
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
import { usePlatformRealtimeSync } from '@/hooks/usePlatformRealtimeSync';
import { Radius, Spacing } from '@/theme';

type CategoryFilter =
  | 'all'
  | 'applications'
  | 'club_status'
  | 'user_access'
  | 'settings_support'
  | 'roles';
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
  { value: 'roles', label: 'Club Roles' },
  { value: 'club_status', label: 'Club Status' },
  { value: 'user_access', label: 'User Access' },
  { value: 'settings_support', label: 'Settings & Support' },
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

/**
 * Format ISO timestamp cleanly matching the reference: e.g. "Dec 7, 2026, 5:37 PM"
 */
function formatAuditDate(isoString: string): string {
  try {
    const d = new Date(isoString);
    if (isNaN(d.getTime())) return isoString;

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

    return `${datePart}, ${timePart}`;
  } catch {
    return isoString;
  }
}

interface EventPresentation {
  entityTitle: string;
  categoryLabel: string;
  categoryBgColor: string;
  categoryTextColor: string;
  statusLabel: string;
  statusBgColor: string;
  statusTextColor: string;
  statusIcon: React.ReactNode;
  accentColor: string;
  iconBgColor: string;
  icon: React.ReactNode;
  description: string;
}

function getEventPresentation(item: PlatformAuditLogItem): EventPresentation {
  const action = (item.action || '').toLowerCase();
  const entityType = (item.entity_type || '').toLowerCase();
  const entityName = item.entity_name?.trim() || '';
  const details = item.details || {};
  const isFailure = item.outcome === 'failure' || item.outcome === 'failed';

  switch (action) {
    case 'club_application.approved':
      return {
        entityTitle: entityName || 'Club Application',
        categoryLabel: 'Applications',
        categoryBgColor: '#F1F5F9',
        categoryTextColor: '#334155',
        statusLabel: 'Approved',
        statusBgColor: '#E8F6EC',
        statusTextColor: '#15803D',
        statusIcon: <CheckCircle2 size={12} color="#15803D" strokeWidth={2.2} />,
        accentColor: '#16A34A',
        iconBgColor: '#E8F6EC',
        icon: <FileCheck size={19} color="#15803D" strokeWidth={2} />,
        description: 'Approved club application and provisioned club access.',
      };

    case 'club_application.rejected':
      return {
        entityTitle: entityName || 'Club Application',
        categoryLabel: 'Applications',
        categoryBgColor: '#F1F5F9',
        categoryTextColor: '#334155',
        statusLabel: 'Rejected',
        statusBgColor: '#F1F5F9',
        statusTextColor: '#475569',
        statusIcon: <XCircle size={12} color="#64748B" strokeWidth={2.2} />,
        accentColor: '#64748B',
        iconBgColor: '#F1F5F9',
        icon: <XCircle size={19} color="#64748B" strokeWidth={2} />,
        description: `Rejected onboarding application for "${entityName || 'facility'}".`,
      };

    case 'club.suspended':
      return {
        entityTitle: entityName || 'Club Facility',
        categoryLabel: 'Club Status',
        categoryBgColor: '#FEF3C7',
        categoryTextColor: '#92400E',
        statusLabel: 'Suspended',
        statusBgColor: '#FEE2E2',
        statusTextColor: '#B91C1C',
        statusIcon: <AlertTriangle size={12} color="#DC2626" strokeWidth={2.2} />,
        accentColor: '#DC2626',
        iconBgColor: '#FEE2E2',
        icon: <AlertTriangle size={19} color="#DC2626" strokeWidth={2} />,
        description: `Suspended facility access for "${entityName || 'club'}". Bookings and portal access paused.`,
      };

    case 'club.reactivated':
      return {
        entityTitle: entityName || 'Club Facility',
        categoryLabel: 'Club Status',
        categoryBgColor: '#FEF3C7',
        categoryTextColor: '#92400E',
        statusLabel: 'Reactivated',
        statusBgColor: '#E8F6EC',
        statusTextColor: '#15803D',
        statusIcon: <CheckCircle2 size={12} color="#15803D" strokeWidth={2.2} />,
        accentColor: '#D97706',
        iconBgColor: '#E8F6EC',
        icon: <Building2 size={19} color="#15803D" strokeWidth={2} />,
        description: `Restored active operational access for "${entityName || 'club'}".`,
      };

    case 'platform_settings.updated': {
      const changedKeys = Array.isArray(details.changed_keys) ? details.changed_keys : [];
      const friendlyKeys = changedKeys.map(
        (k: string) => SETTING_FIELD_LABELS[k] || k.replace(/_/g, ' ')
      );
      const keySummary = friendlyKeys.length > 0 ? friendlyKeys.join(', ') : 'runtime parameters';
      return {
        entityTitle: entityName || 'Global Platform Settings',
        categoryLabel: 'Settings & Support',
        categoryBgColor: '#F3E8FF',
        categoryTextColor: '#6B21A8',
        statusLabel: isFailure ? 'Failed' : 'Updated',
        statusBgColor: isFailure ? '#FEE2E2' : '#E0F2FE',
        statusTextColor: isFailure ? '#B91C1C' : '#1D4ED8',
        statusIcon: isFailure ? (
          <AlertTriangle size={12} color="#B91C1C" strokeWidth={2.2} />
        ) : (
          <RefreshCw size={11.5} color="#1D4ED8" strokeWidth={2.2} />
        ),
        accentColor: '#9333EA',
        iconBgColor: '#F3E8FF',
        icon: <SlidersHorizontal size={19} color="#7C3AED" strokeWidth={2} />,
        description: `Updated platform configuration (${keySummary}).`,
      };
    }

    case 'support_ticket.status_updated':
    case 'support_ticket.replied':
    case 'support_ticket.assigned': {
      const statusLabel = isFailure
        ? 'Failed'
        : action === 'support_ticket.replied'
        ? 'Replied'
        : action === 'support_ticket.assigned'
        ? 'Assigned'
        : 'Updated';
      return {
        entityTitle: entityName || 'Support Ticket',
        categoryLabel: 'Settings & Support',
        categoryBgColor: '#F3E8FF',
        categoryTextColor: '#6B21A8',
        statusLabel,
        statusBgColor: isFailure ? '#FEE2E2' : '#E0F2FE',
        statusTextColor: isFailure ? '#B91C1C' : '#1D4ED8',
        statusIcon: isFailure ? (
          <AlertTriangle size={12} color="#B91C1C" strokeWidth={2.2} />
        ) : (
          <RefreshCw size={11.5} color="#1D4ED8" strokeWidth={2.2} />
        ),
        accentColor: '#9333EA',
        iconBgColor: '#F3E8FF',
        icon: <LifeBuoy size={19} color="#7C3AED" strokeWidth={2} />,
        description:
          details.changes && Array.isArray(details.changes)
            ? `Updated ticket: ${details.changes.join('; ')}.`
            : `Processed administrative update on ticket "${entityName || item.entity_id}".`,
      };
    }

    case 'staff_role.assigned':
    case 'staff_role.reassigned': {
      const roleVal = details.role ? String(details.role).replace(/_/g, ' ') : 'staff role';
      const clubSuffix = details.club_name ? ` at "${details.club_name}"` : '';
      return {
        entityTitle:
          action === 'staff_role.assigned'
            ? entityName || 'Staff Role Assigned'
            : entityName || 'Staff Role Reassigned',
        categoryLabel: 'Club Roles',
        categoryBgColor: '#FEF3C7',
        categoryTextColor: '#92400E',
        statusLabel: 'Updated',
        statusBgColor: '#E0F2FE',
        statusTextColor: '#1D4ED8',
        statusIcon: <RefreshCw size={11.5} color="#1D4ED8" strokeWidth={2.2} />,
        accentColor: '#D97706',
        iconBgColor: '#FEF6E6',
        icon: <Users size={19} color="#D97706" strokeWidth={2} />,
        description:
          action === 'staff_role.assigned'
            ? `Assigned a ${roleVal} role to ${entityName || 'a club member'}${clubSuffix}.`
            : `Updated ${roleVal} assignment for ${entityName || 'a club member'}${clubSuffix}.`,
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
      const clubSuffix = details.club_name ? ` at "${details.club_name}"` : '';
      return {
        entityTitle: entityName || `Custom Role ${verb}`,
        categoryLabel: 'Club Roles',
        categoryBgColor: '#FEF3C7',
        categoryTextColor: '#92400E',
        statusLabel: verb,
        statusBgColor: verb === 'Deleted' ? '#FEE2E2' : '#E0F2FE',
        statusTextColor: verb === 'Deleted' ? '#B91C1C' : '#1D4ED8',
        statusIcon:
          verb === 'Deleted' ? (
            <XCircle size={12} color="#B91C1C" strokeWidth={2.2} />
          ) : (
            <RefreshCw size={11.5} color="#1D4ED8" strokeWidth={2.2} />
          ),
        accentColor: '#2563EB',
        iconBgColor: '#E0F2FE',
        icon: <ShieldCheck size={19} color="#2563EB" strokeWidth={2} />,
        description: `${verb} custom club role "${entityName || 'role'}"${clubSuffix}.`,
      };
    }

    case 'user.suspended':
      return {
        entityTitle: entityName || 'User Account',
        categoryLabel: 'User Access',
        categoryBgColor: '#E0F2FE',
        categoryTextColor: '#0369A1',
        statusLabel: 'Suspended',
        statusBgColor: '#FEE2E2',
        statusTextColor: '#B91C1C',
        statusIcon: <AlertTriangle size={12} color="#DC2626" strokeWidth={2.2} />,
        accentColor: '#0284C7',
        iconBgColor: '#FEE2E2',
        icon: <User size={19} color="#DC2626" strokeWidth={2} />,
        description: `Suspended account access and revoked active sessions for "${entityName || 'user'}".`,
      };

    case 'user.reactivated':
      return {
        entityTitle: entityName || 'User Account',
        categoryLabel: 'User Access',
        categoryBgColor: '#E0F2FE',
        categoryTextColor: '#0369A1',
        statusLabel: 'Reactivated',
        statusBgColor: '#E8F6EC',
        statusTextColor: '#15803D',
        statusIcon: <CheckCircle2 size={12} color="#15803D" strokeWidth={2.2} />,
        accentColor: '#0284C7',
        iconBgColor: '#E8F6EC',
        icon: <User size={19} color="#15803D" strokeWidth={2} />,
        description: `Restored account access for "${entityName || 'user'}".`,
      };

    case 'user.sessions_revoked':
      return {
        entityTitle: entityName || 'User Account',
        categoryLabel: 'User Access',
        categoryBgColor: '#E0F2FE',
        categoryTextColor: '#0369A1',
        statusLabel: 'Sessions Revoked',
        statusBgColor: '#FEF3C7',
        statusTextColor: '#92400E',
        statusIcon: <Lock size={11.5} color="#B45309" strokeWidth={2.2} />,
        accentColor: '#0284C7',
        iconBgColor: '#E0F2FE',
        icon: <User size={19} color="#0284C7" strokeWidth={2} />,
        description: `Force-revoked all active tokens and live sessions for "${entityName || 'user'}".`,
      };

    default: {
      const fallbackLabel =
        item.action_label ||
        action
          .replace(/\./g, ' ')
          .replace(/_/g, ' ')
          .replace(/\b\w/g, (c) => c.toUpperCase());

      let categoryLabel = 'System';
      let categoryBgColor = '#F1F5F9';
      let categoryTextColor = '#334155';
      let accentColor = '#16A34A';
      let iconBgColor = '#E8F6EC';
      let iconNode: React.ReactNode = <Clock size={19} color="#15803D" strokeWidth={2} />;

      if (entityType === 'club') {
        categoryLabel = 'Club Status';
        categoryBgColor = '#FEF3C7';
        categoryTextColor = '#92400E';
        accentColor = '#D97706';
        iconBgColor = '#FEF3C7';
        iconNode = <Building2 size={19} color="#D97706" strokeWidth={2} />;
      } else if (entityType === 'club_application') {
        categoryLabel = 'Applications';
        accentColor = '#16A34A';
        iconBgColor = '#E8F6EC';
        iconNode = <FileText size={19} color="#15803D" strokeWidth={2} />;
      } else if (entityType === 'platform_settings' || entityType === 'support_ticket') {
        categoryLabel = 'Settings & Support';
        categoryBgColor = '#F3E8FF';
        categoryTextColor = '#6B21A8';
        accentColor = '#9333EA';
        iconBgColor = '#F3E8FF';
        iconNode = <LifeBuoy size={19} color="#7C3AED" strokeWidth={2} />;
      } else if (entityType === 'club_membership' || entityType === 'club_custom_role') {
        categoryLabel = 'Club Roles';
        categoryBgColor = '#FEF3C7';
        categoryTextColor = '#92400E';
        accentColor = '#2563EB';
        iconBgColor = '#E0F2FE';
        iconNode = <Users size={19} color="#2563EB" strokeWidth={2} />;
      } else if (entityType === 'user') {
        categoryLabel = 'User Access';
        categoryBgColor = '#E0F2FE';
        categoryTextColor = '#0369A1';
        accentColor = '#0284C7';
        iconBgColor = '#E0F2FE';
        iconNode = <User size={19} color="#0284C7" strokeWidth={2} />;
      }

      return {
        entityTitle: entityName || fallbackLabel,
        categoryLabel,
        categoryBgColor,
        categoryTextColor,
        statusLabel: isFailure ? 'Failed' : fallbackLabel,
        statusBgColor: isFailure ? '#FEE2E2' : '#E0F2FE',
        statusTextColor: isFailure ? '#B91C1C' : '#1D4ED8',
        statusIcon: isFailure ? (
          <AlertTriangle size={12} color="#B91C1C" strokeWidth={2.2} />
        ) : (
          <CheckCircle2 size={12} color="#1D4ED8" strokeWidth={2.2} />
        ),
        accentColor,
        iconBgColor,
        icon: iconNode,
        description: `Executed ${fallbackLabel.toLowerCase()} on "${entityName || item.entity_id}".`,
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
  const params = useLocalSearchParams<{
    search?: string;
    category?: string;
    action?: string;
  }>();
  const listRef = useRef<FlatList<PlatformAuditLogItem>>(null);
  const fetchSeqRef = useRef(0);
  const wasBlurredRef = useRef(false);
  const pageSize = 25;

  const isDesktopOrTablet = width >= 768;
  const isUltraNarrow = width < 350;
  const showInlineMetaDivider = width >= 380;

  const initialSearch = typeof params.search === 'string' ? params.search.trim() : '';
  const initialCategory =
    typeof params.category === 'string' &&
    ['all', 'applications', 'roles', 'club_status', 'user_access', 'settings_support'].includes(
      params.category.trim().toLowerCase()
    )
      ? (params.category.trim().toLowerCase() as CategoryFilter)
      : 'all';
  const initialAction =
    typeof params.action === 'string' && params.action.trim() ? params.action.trim() : 'all';

  const [logs, setLogs] = useState<PlatformAuditLogItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [actionCounts, setActionCounts] = useState<Record<string, number>>({});
  const [serverCategoryCounts, setServerCategoryCounts] = useState<Record<string, number> | null>(
    null
  );
  const [actorOptions, setActorOptions] = useState<PlatformAuditActorOption[]>([]);
  const [availableActions, setAvailableActions] = useState<PlatformAuditActionOption[]>([]);

  // Applied filters
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>(initialCategory);
  const [dateRange, setDateRange] = useState<DateRangePreset>('all');
  const [customFromDate, setCustomFromDate] = useState('');
  const [customToDate, setCustomToDate] = useState('');
  const [actionFilter, setActionFilter] = useState<string>(initialAction);
  const [actorFilter, setActorFilter] = useState<string>('');
  const [outcomeFilter, setOutcomeFilter] = useState<OutcomeFilter>('all');
  const [searchQuery, setSearchQuery] = useState(initialSearch);
  const [debouncedSearch, setDebouncedSearch] = useState(initialSearch);

  // Structured filter panel state
  const [isFilterModalOpen, setIsFilterModalOpen] = useState(false);
  const [activePicker, setActivePicker] = useState<ActivePickerKind>(null);
  const [pickerSearch, setPickerSearch] = useState('');
  const [draftDateRange, setDraftDateRange] = useState<DateRangePreset>('all');
  const [draftCustomFrom, setDraftCustomFrom] = useState('');
  const [draftCustomTo, setDraftCustomTo] = useState('');
  const [draftCategory, setDraftCategory] = useState<CategoryFilter>(initialCategory);
  const [draftAction, setDraftAction] = useState<string>(initialAction);
  const [draftActor, setDraftActor] = useState<string>('');
  const [draftOutcome, setDraftOutcome] = useState<OutcomeFilter>('all');
  const [dateError, setDateError] = useState<string | null>(null);

  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Detail modal
  const [selectedLog, setSelectedLog] = useState<PlatformAuditLogItem | null>(null);
  const [copiedNotice, setCopiedNotice] = useState<string | null>(null);
  const selectedLogIdRef = useRef<string | null>(null);
  selectedLogIdRef.current = selectedLog?.id ?? null;

  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (trimmed === debouncedSearch) return;
    const timer = setTimeout(() => {
      setDebouncedSearch(trimmed);
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchQuery, debouncedSearch]);

  // Sync deep-link route params when navigating from Settings or Overview shortcuts
  useEffect(() => {
    if (typeof params.search === 'string') {
      const nextSearch = params.search.trim();
      setSearchQuery(nextSearch);
      setDebouncedSearch(nextSearch);
      setPage(1);
    }
    if (
      typeof params.category === 'string' &&
      ['all', 'applications', 'roles', 'club_status', 'user_access', 'settings_support'].includes(
        params.category.trim().toLowerCase()
      )
    ) {
      setCategoryFilter(params.category.trim().toLowerCase() as CategoryFilter);
      setPage(1);
    }
    if (typeof params.action === 'string' && params.action.trim()) {
      setActionFilter(params.action.trim());
      setPage(1);
    }
  }, [params.search, params.category, params.action]);

  const fetchLogs = useCallback(
    async (isRefresh = false, targetPage = page, isSilent = false) => {
      const reqSeq = ++fetchSeqRef.current;
      if (!isSilent) {
        if (isRefresh) {
          setIsRefreshing(true);
        } else {
          setIsLoading(true);
        }
        setError(null);
      }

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

        if (reqSeq !== fetchSeqRef.current) return;

        const nextItems = res.items || [];
        const nextTotal = res.total || 0;
        const maxPage = Math.max(1, Math.ceil(nextTotal / pageSize));
        if (nextTotal > 0 && nextItems.length === 0 && targetPage > maxPage) {
          setPage(maxPage);
          return;
        }

        setLogs(nextItems);
        setTotal(nextTotal);
        setActionCounts(res.action_counts || {});
        setServerCategoryCounts(res.category_counts || null);
        if (Array.isArray(res.actors)) {
          setActorOptions(res.actors);
        }
        if (Array.isArray(res.available_actions)) {
          setAvailableActions(res.available_actions);
        }

        const activeLogId = selectedLogIdRef.current;
        if (activeLogId) {
          const updatedSelected = nextItems.find((i) => i.id === activeLogId);
          if (updatedSelected) {
            setSelectedLog(updatedSelected);
          }
        }
      } catch (err: any) {
        if (reqSeq !== fetchSeqRef.current) return;
        if (!isSilent) {
          const msg =
            err?.response?.data?.detail || err?.message || 'Failed to fetch platform audit logs';
          setError(msg);
        }
      } finally {
        if (reqSeq === fetchSeqRef.current && !isSilent) {
          setIsLoading(false);
          setIsRefreshing(false);
        }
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
    fetchLogs(false, page, false);
  }, [fetchLogs, page]);

  useFocusEffect(
    useCallback(() => {
      if (wasBlurredRef.current) {
        wasBlurredRef.current = false;
        fetchLogs(false, page, true);
      }
      return () => {
        wasBlurredRef.current = true;
      };
    }, [fetchLogs, page])
  );

  usePlatformRealtimeSync(() => {
    fetchLogs(false, page, true);
  }, true);

  // Scoped category counts matching actual backend classifications
  const categoryCounts = useMemo(() => {
    if (serverCategoryCounts) {
      return {
        all: serverCategoryCounts.all ?? total,
        applications: serverCategoryCounts.applications ?? 0,
        roles: serverCategoryCounts.roles ?? 0,
        club_status: serverCategoryCounts.club_status ?? 0,
        user_access: serverCategoryCounts.user_access ?? 0,
        settings_support: serverCategoryCounts.settings_support ?? 0,
      };
    }

    const apps =
      (actionCounts['club_application.approved'] || 0) +
      (actionCounts['club_application.rejected'] || 0);
    const roles =
      (actionCounts['staff_role.assigned'] || 0) +
      (actionCounts['staff_role.reassigned'] || 0) +
      (actionCounts['custom_role.created'] || 0) +
      (actionCounts['custom_role.updated'] || 0) +
      (actionCounts['custom_role.deleted'] || 0);
    const clubs =
      (actionCounts['club.suspended'] || 0) + (actionCounts['club.reactivated'] || 0);
    const userAccess =
      (actionCounts['user.suspended'] || 0) +
      (actionCounts['user.reactivated'] || 0) +
      (actionCounts['user.sessions_revoked'] || 0);
    const settingsSupport =
      (actionCounts['platform_settings.updated'] || 0) +
      (actionCounts['support_ticket.status_updated'] || 0) +
      (actionCounts['support_ticket.replied'] || 0) +
      (actionCounts['support_ticket.assigned'] || 0);
    const sum = apps + roles + clubs + userAccess + settingsSupport;

    return {
      all: sum || total,
      applications: apps,
      roles,
      club_status: clubs,
      user_access: userAccess,
      settings_support: settingsSupport,
    };
  }, [serverCategoryCounts, actionCounts, total]);

  const summaryCategoryRows = useMemo(
    () => [
      { key: 'applications' as CategoryFilter, label: 'Applications', dotColor: '#16A34A', count: categoryCounts.applications },
      { key: 'roles' as CategoryFilter, label: 'Club Roles', dotColor: '#2563EB', count: categoryCounts.roles },
      { key: 'club_status' as CategoryFilter, label: 'Club Status', dotColor: '#D97706', count: categoryCounts.club_status },
      { key: 'user_access' as CategoryFilter, label: 'User Access', dotColor: '#0284C7', count: categoryCounts.user_access },
      {
        key: 'settings_support' as CategoryFilter,
        label: 'Settings & Support',
        dotColor: '#9333EA',
        count: categoryCounts.settings_support,
      },
    ],
    [categoryCounts]
  );

  // Action options dynamically populated from backend `available_actions`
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
    setTimeout(() => setCopiedNotice(null), 2200);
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
        if (!q || name.toLowerCase().includes(q) || email.toLowerCase().includes(q)) {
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
            {/* Intro Subtitle */}
            <View style={styles.introSection}>
              <AppText style={styles.introText}>
                Review administrative actions and platform changes
              </AppText>
            </View>

            {/* Two-Section Spacious Audit Metrics Summary Card */}
            <View style={[styles.summaryCard, isUltraNarrow && styles.summaryCardStacked]}>
              {/* Left Section: Clipboard Icon + Total Events (tap to show all categories) */}
              <TouchableOpacity
                style={[styles.summaryLeftSection, isUltraNarrow && styles.summaryLeftStacked]}
                onPress={() => {
                  if (categoryFilter !== 'all') {
                    setCategoryFilter('all');
                    setPage(1);
                  }
                }}
                activeOpacity={categoryFilter !== 'all' ? 0.7 : 1}
                accessibilityRole="button"
                accessibilityLabel="Show all event categories"
              >
                <View style={styles.summaryIconBox}>
                  <ClipboardList size={22} color="#16A34A" strokeWidth={2} />
                </View>
                <View style={styles.summaryTotalCol}>
                  <AppText style={styles.summaryTotalLabel}>Total Events</AppText>
                  <AppText style={styles.summaryTotalValue}>{categoryCounts.all}</AppText>
                </View>
              </TouchableOpacity>

              {/* Subtle Vertical (or Horizontal when stacked) Divider */}
              <View
                style={isUltraNarrow ? styles.summaryHorizontalDivider : styles.summaryVerticalDivider}
              />

              {/* Right Section: Interactive Color-Coded Category Rows */}
              <View style={styles.summaryRightSection}>
                {summaryCategoryRows.map((row) => {
                  const isActiveRow = categoryFilter === row.key;
                  return (
                    <TouchableOpacity
                      key={row.key}
                      style={[
                        styles.summaryCategoryRow,
                        isActiveRow && styles.summaryCategoryRowActive,
                      ]}
                      onPress={() => {
                        setCategoryFilter((prev) => (prev === row.key ? 'all' : row.key));
                        setPage(1);
                      }}
                      activeOpacity={0.7}
                      accessibilityRole="button"
                      accessibilityLabel={`Filter by ${row.label} (${row.count})`}
                      accessibilityState={{ selected: isActiveRow }}
                    >
                      <View style={styles.summaryCategoryLeft}>
                        <View style={[styles.categoryDot, { backgroundColor: row.dotColor }]} />
                        <AppText
                          style={[
                            styles.summaryCategoryLabel,
                            isActiveRow && styles.summaryCategoryLabelActive,
                          ]}
                        >
                          {row.label}
                        </AppText>
                      </View>
                      <AppText style={styles.summaryCategoryCount}>{row.count}</AppText>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>

            {/* Search Input & Separate Green-Accented Filter Button */}
            <View style={styles.searchRow}>
              <SearchInput
                containerStyle={styles.searchBar}
                inputStyle={styles.searchInput}
                iconSize={17}
                iconColor="#94A3B8"
                iconStyle={styles.searchIcon}
                clearIconSize={15}
                clearIconColor="#94A3B8"
                placeholder="Search by club, admin, action, or reason"
                placeholderTextColor="#94A3B8"
                value={searchQuery}
                onChangeText={setSearchQuery}
                accessibilityLabel="Search audit logs"
                clearAccessibilityLabel="Clear search input"
              />

              <TouchableOpacity
                style={[
                  styles.filterIconButton,
                  activeFilterCount > 0 && styles.filterIconButtonActive,
                ]}
                onPress={openFilterModal}
                activeOpacity={0.75}
                accessibilityLabel="Filter Audit Log"
                accessibilityRole="button"
              >
                <SlidersHorizontal size={18} color="#15803D" strokeWidth={2} />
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
                      <X size={12} color="#15803D" />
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
                      <X size={12} color="#15803D" />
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
                      <X size={12} color="#15803D" />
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
                      <X size={12} color="#15803D" />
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
                      <X size={12} color="#15803D" />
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
                      <X size={12} color="#15803D" />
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

            {/* Recent Activity Section Heading + Matching Results Count */}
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
          const formattedDate = formatAuditDate(item.created_at);
          const isClubRoleEntity =
            item.entity_type === 'club_membership' || item.entity_type === 'club_custom_role';
          const actorLabel =
            item.actor_name?.trim() ||
            item.actor_email?.trim() ||
            (isClubRoleEntity ? 'Club Owner' : 'Platform Administrator');

          return (
            <TouchableOpacity
              style={styles.logCard}
              onPress={() => setSelectedLog(item)}
              activeOpacity={0.85}
              accessibilityRole="button"
              accessibilityLabel={`${pres.entityTitle}: ${pres.statusLabel}`}
            >
              {/* Slim Colored Vertical Left Accent Bar */}
              <View style={[styles.cardAccentBar, { backgroundColor: pres.accentColor }]} />

              {/* Main Content Area */}
              <View style={styles.cardMainRow}>
                {/* Left Icon in Light-Tinted Rounded Square */}
                <View style={[styles.cardIconBox, { backgroundColor: pres.iconBgColor }]}>
                  {pres.icon}
                </View>

                {/* Right Text & Badges Column */}
                <View style={styles.cardBodyCol}>
                  {/* Title & Category Badge Row (stacks gracefully on ultra-narrow widths) */}
                  <View style={[styles.titleCategoryRow, isUltraNarrow && styles.titleCategoryStacked]}>
                    <AppText style={styles.eventTitle}>{pres.entityTitle}</AppText>
                    <View
                      style={[
                        styles.categoryBadge,
                        { backgroundColor: pres.categoryBgColor },
                        isUltraNarrow && styles.categoryBadgeSelfStart,
                      ]}
                    >
                      <AppText
                        style={[styles.categoryBadgeText, { color: pres.categoryTextColor }]}
                      >
                        {pres.categoryLabel}
                      </AppText>
                    </View>
                  </View>

                  {/* Status Badge */}
                  <View
                    style={[
                      styles.statusBadge,
                      { backgroundColor: pres.statusBgColor },
                    ]}
                  >
                    {pres.statusIcon}
                    <AppText style={[styles.statusBadgeText, { color: pres.statusTextColor }]}>
                      {pres.statusLabel}
                    </AppText>
                  </View>

                  {/* Readable Description */}
                  <AppText style={styles.descriptionText}>{pres.description}</AppText>
                </View>
              </View>

              {/* Metadata Area Divider & Row */}
              <View style={styles.metaDivider} />
              <View style={styles.metaFooterRow}>
                <View style={styles.metaItemsWrap}>
                  <View style={styles.metaItem}>
                    <Calendar size={13.5} color="#64748B" strokeWidth={1.9} />
                    <AppText style={styles.metaText}>{formattedDate}</AppText>
                  </View>

                  {showInlineMetaDivider && <View style={styles.metaVerticalSep} />}

                  <View style={styles.metaItem}>
                    <User size={13.5} color="#64748B" strokeWidth={1.9} />
                    <AppText style={styles.metaText}>{actorLabel}</AppText>
                  </View>
                </View>

                <ChevronRight size={16} color="#64748B" strokeWidth={2} style={styles.cardChevron} />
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
                  {/* 1. Date range */}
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

                  {/* 2. Event category */}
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

                  {/* 3. Action type */}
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

                  {/* 4. Administrator */}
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

                  {/* 5. Execution outcome */}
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
                            {isSelected && <Check size={16} color="#15803D" strokeWidth={2.4} />}
                          </TouchableOpacity>
                        );
                      })
                    )}
                  </ScrollView>
                </View>
              )}

              {/* Sticky Footer */}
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

      {/* ─── Audit Event Details Modal ─────────────────────────────────────── */}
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
                const formattedDate = formatAuditDate(selectedLog.created_at);
                const cleanReason = cleanReasonText(selectedLog.reason);
                const details = selectedLog.details || {};
                const extraDetailEntries = Object.entries(details).filter(
                  ([k]) => k !== 'before' && k !== 'after' && k !== 'changed_keys'
                );

                const isPlatformActor = Boolean(
                  selectedLog.actor_email &&
                    actorOptions.some(
                      (a) =>
                        a.actor_email.trim().toLowerCase() ===
                        selectedLog.actor_email!.trim().toLowerCase()
                    )
                );
                const actorRoleNoun = isPlatformActor ? 'Administrator' : 'Performed By';
                const actorEmailNoun = isPlatformActor ? 'Admin Email' : 'Actor Email';

                return (
                  <>
                    <View style={styles.modalHeader}>
                      <View style={styles.modalHeaderTitleGroup}>
                        <View style={styles.modalTitleRow}>
                          <View style={[styles.modalIconBox, { backgroundColor: pres.iconBgColor }]}>
                            {pres.icon}
                          </View>
                          <AppText style={styles.modalHeaderTitle}>{pres.entityTitle}</AppText>
                        </View>
                        <AppText style={styles.modalEventId}>
                          {pres.categoryLabel} · {pres.statusLabel} · {formattedDate}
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
                          <AppText style={styles.modalSummaryText}>{pres.description}</AppText>
                          <View style={styles.modalOutcomeRow}>
                            <AppText style={styles.modalOutcomeLabel}>Outcome:</AppText>
                            <View
                              style={[
                                styles.outcomeBadge,
                                {
                                  backgroundColor:
                                    selectedLog.outcome === 'success' ? '#E8F6EC' : '#FEE2E2',
                                },
                              ]}
                            >
                              <AppText
                                style={[
                                  styles.outcomeBadgeText,
                                  {
                                    color:
                                      selectedLog.outcome === 'success' ? '#15803D' : '#B91C1C',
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
                                <AppText style={styles.gridKey}>{actorRoleNoun}</AppText>
                                <AppText style={styles.gridVal}>{selectedLog.actor_name}</AppText>
                              </View>
                            )}
                            {selectedLog.actor_email && (
                              <View style={styles.gridRow}>
                                <AppText style={styles.gridKey}>{actorEmailNoun}</AppText>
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

                          {/* Quick Copy Utility Actions */}
                          <View style={styles.modalCopyRow}>
                            <TouchableOpacity
                              style={styles.copyChipBtn}
                              onPress={() => copyToClipboard(selectedLog.id, 'Event UUID')}
                            >
                              <Copy size={13} color="#176F5B" />
                              <AppText style={styles.copyChipText}>Copy Event UUID</AppText>
                            </TouchableOpacity>
                            {selectedLog.actor_email && (
                              <TouchableOpacity
                                style={styles.copyChipBtn}
                                onPress={() =>
                                  copyToClipboard(selectedLog.actor_email!, actorEmailNoun)
                                }
                              >
                                <Copy size={13} color="#176F5B" />
                                <AppText style={styles.copyChipText}>Copy {actorEmailNoun}</AppText>
                              </TouchableOpacity>
                            )}
                          </View>

                          {copiedNotice && (
                            <View style={styles.copiedToast}>
                              <Check size={13} color="#15803D" />
                              <AppText style={styles.copiedToastText}>{copiedNotice}</AppText>
                            </View>
                          )}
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

  // ─── Two-Section Spacious Audit Metrics Summary Card ───────────────────────
  summaryCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingHorizontal: 16,
    paddingVertical: 15,
    marginBottom: 14,
    flexDirection: 'row',
    alignItems: 'center',
    ...Platform.select({
      web: {
        boxShadow: '0 2px 6px rgba(15, 46, 40, 0.04)',
      },
      default: {
        elevation: 1,
      },
    }),
  },
  summaryCardStacked: {
    flexDirection: 'column',
    alignItems: 'stretch',
    paddingHorizontal: 14,
    paddingVertical: 14,
  },
  summaryLeftSection: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    flexShrink: 0,
  },
  summaryLeftStacked: {
    paddingBottom: 2,
  },
  summaryIconBox: {
    width: 48,
    height: 48,
    borderRadius: 14,
    backgroundColor: '#E8F6EC',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  summaryTotalCol: {
    gap: 2,
  },
  summaryTotalLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: '#0F2E28',
    lineHeight: 17,
  },
  summaryTotalValue: {
    fontSize: 28,
    fontWeight: '800',
    color: '#0F2E28',
    lineHeight: 32,
    letterSpacing: -0.5,
  },
  summaryVerticalDivider: {
    width: 1,
    alignSelf: 'stretch',
    backgroundColor: '#EEF2F6',
    marginHorizontal: 16,
  },
  summaryHorizontalDivider: {
    height: 1,
    backgroundColor: '#EEF2F6',
    marginVertical: 12,
  },
  summaryRightSection: {
    flex: 1,
    minWidth: 0,
    gap: 8,
  },
  summaryCategoryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingVertical: 2,
    paddingHorizontal: 6,
    marginHorizontal: -6,
    borderRadius: 6,
  },
  summaryCategoryRowActive: {
    backgroundColor: '#F0FDF4',
  },
  summaryCategoryLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
    minWidth: 0,
  },
  categoryDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    flexShrink: 0,
  },
  summaryCategoryLabel: {
    fontSize: 13,
    color: '#475569',
    fontWeight: '500',
    flexShrink: 1,
  },
  summaryCategoryLabelActive: {
    color: '#15803D',
    fontWeight: '700',
  },
  summaryCategoryCount: {
    fontSize: 13.5,
    fontWeight: '700',
    color: '#0F2E28',
    flexShrink: 0,
  },

  // ─── Search Row & Green Filter Button ──────────────────────────────────────
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 16,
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
    height: 44,
    paddingHorizontal: 12,
    ...Platform.select({
      web: {
        boxShadow: '0 1px 2px rgba(15, 46, 40, 0.03)',
      },
      default: {
        elevation: 1,
      },
    }),
  },
  searchIcon: {
    marginRight: 8,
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
    backgroundColor: '#E8F6EC',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#CBEBD4',
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
    flexShrink: 0,
  },
  filterIconButtonActive: {
    backgroundColor: '#DCFCE7',
    borderColor: '#16A34A',
  },
  filterCountDot: {
    position: 'absolute',
    top: -4,
    right: -4,
    minWidth: 17,
    height: 17,
    borderRadius: 9,
    backgroundColor: '#15803D',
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
    marginBottom: 14,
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
    backgroundColor: '#E8F6EC',
    borderRadius: 14,
    paddingHorizontal: 9,
    paddingVertical: 5,
    maxWidth: '100%',
  },
  activeFilterPillText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: '#15803D',
    flexShrink: 1,
  },
  clearAllText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#15803D',
    textDecorationLine: 'underline',
  },

  // ─── Recent Activity Section Heading ───────────────────────────────────────
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  sectionHeading: {
    fontSize: 17,
    fontWeight: '800',
    color: '#0F2E28',
    letterSpacing: -0.2,
  },
  sectionCountText: {
    fontSize: 13,
    fontWeight: '500',
    color: '#64748B',
  },

  // ─── Reference-Matched Activity Cards ──────────────────────────────────────
  logCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingTop: 14,
    paddingBottom: 12,
    paddingRight: 14,
    paddingLeft: 16,
    marginBottom: 12,
    width: '100%',
    position: 'relative',
    overflow: 'hidden',
    ...Platform.select({
      web: {
        boxShadow: '0 2px 6px rgba(15, 46, 40, 0.04)',
      },
      default: {
        elevation: 1,
      },
    }),
  },
  cardAccentBar: {
    position: 'absolute',
    left: 0,
    top: 10,
    bottom: 10,
    width: 3.5,
    borderTopRightRadius: 4,
    borderBottomRightRadius: 4,
  },
  cardMainRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
  },
  cardIconBox: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    marginTop: 2,
  },
  cardBodyCol: {
    flex: 1,
    minWidth: 0,
  },
  titleCategoryRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
  },
  titleCategoryStacked: {
    flexDirection: 'column',
    gap: 4,
  },
  eventTitle: {
    flex: 1,
    minWidth: 0,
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
  categoryBadge: {
    paddingHorizontal: 10,
    paddingVertical: 3.5,
    borderRadius: 12,
    flexShrink: 0,
  },
  categoryBadgeSelfStart: {
    alignSelf: 'flex-start',
  },
  categoryBadgeText: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 12,
    marginTop: 6,
  },
  statusBadgeText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  descriptionText: {
    fontSize: 13.5,
    color: '#334155',
    lineHeight: 19.5,
    marginTop: 8,
    flexWrap: 'wrap',
    ...Platform.select({
      web: {
        overflowWrap: 'anywhere',
        wordBreak: 'break-word',
      },
    }),
  },
  metaDivider: {
    height: 1,
    backgroundColor: '#F1F5F9',
    marginTop: 12,
    marginBottom: 10,
  },
  metaFooterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  metaItemsWrap: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    rowGap: 6,
    columnGap: 10,
  },
  metaItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    flexShrink: 1,
    minWidth: 0,
  },
  metaVerticalSep: {
    width: 1,
    height: 13,
    backgroundColor: '#CBD5E1',
  },
  metaText: {
    fontSize: 12,
    color: '#475569',
    fontWeight: '500',
    lineHeight: 16,
    flexShrink: 1,
    ...Platform.select({
      web: {
        overflowWrap: 'anywhere',
        wordBreak: 'break-word',
      },
    }),
  },
  cardChevron: {
    flexShrink: 0,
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

  // ─── Structured Filter Form Sheet ──────────────────────────────────────────
  sheetHeaderTitleGroup: {
    flex: 1,
    minWidth: 0,
    marginRight: 10,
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
    backgroundColor: '#E8F6EC',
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
    color: '#15803D',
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

  // ─── Audit Details Inspection Modal ────────────────────────────────────────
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
    gap: 10,
  },
  modalIconBox: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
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
    marginTop: 4,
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
    borderLeftColor: '#16A34A',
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
    color: '#15803D',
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
    color: '#15803D',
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
  modalCopyRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 6,
  },
  copyChipBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#F4F8F6',
    borderWidth: 1,
    borderColor: '#D0EADB',
  },
  copyChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#176F5B',
  },
  copiedToast: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#E8F6EC',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    alignSelf: 'flex-start',
    marginTop: 4,
  },
  copiedToastText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#15803D',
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
