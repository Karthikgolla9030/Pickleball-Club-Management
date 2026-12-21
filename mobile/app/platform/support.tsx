/**
 * Pickleball Multi-Club Platform — Platform Admin Support Tickets
 *
 * Clean, mobile-first Support Tickets interface aligned with the Platform Admin
 * design system (Audit Log / Club Side / Player Side visual language):
 * - Shared PlatformShell header & bottom navigation
 * - 4 scoped metric cards: Total, Open, In Progress, Resolved
 * - Ticket type selector: All Tickets | Player Support | Club Support
 * - Full-width search bar + structured collapsible Filters panel (Status, Category, Priority)
 * - Structured, uncrowded ticket cards with distinct canonical status badges
 * - Full ticket inspection, status/priority transition controls, and admin reply modal
 * - Real-time WebSocket synchronization via usePlatformRealtimeSync
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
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
import { useFocusEffect } from 'expo-router';
import {
  Activity,
  AlertCircle,
  Building2,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Eye,
  MessageCircle,
  MessageSquare,
  Send,
  SlidersHorizontal,
  Ticket,
  User,
  X,
} from 'lucide-react-native';

import {
  AppText,
  Badge,
  ErrorState,
  LoadingState,
  PlatformButton,
  PlatformShell,
  SearchInput,
} from '@/components';
import { notifyPlatformDataChanged, usePlatformRealtimeSync } from '@/hooks/usePlatformRealtimeSync';
import {
  platformApplicationsApi,
  PlatformSupportTicketDetailResponse,
  PlatformSupportTicketItem,
} from '@/services/api/clubApplications';
import { Radius } from '@/theme';

type StatusFilter = 'all' | 'open' | 'in_progress' | 'waiting_for_requester' | 'resolved' | 'closed';
type OriginFilter = 'all' | 'player' | 'club';

const TICKET_TYPE_OPTIONS: { key: OriginFilter; label: string; icon: typeof Ticket }[] = [
  { key: 'all', label: 'All Tickets', icon: Ticket },
  { key: 'player', label: 'Player Support', icon: User },
  { key: 'club', label: 'Club Support', icon: Building2 },
];

const STATUS_FILTER_OPTIONS: { key: StatusFilter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'open', label: 'Open' },
  { key: 'in_progress', label: 'In Progress' },
  { key: 'waiting_for_requester', label: 'Awaiting User' },
  { key: 'resolved', label: 'Resolved' },
  { key: 'closed', label: 'Closed' },
];

const CATEGORY_FILTER_OPTIONS: { key: string; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'booking', label: 'Booking' },
  { key: 'membership', label: 'Membership' },
  { key: 'billing', label: 'Billing' },
  { key: 'tournament', label: 'Tournament' },
  { key: 'account', label: 'Account' },
  { key: 'facility', label: 'Club Facility' },
  { key: 'technical', label: 'Technical' },
  { key: 'general', label: 'General' },
  { key: 'other', label: 'Other' },
];

const PRIORITY_FILTER_OPTIONS: { key: string; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'urgent', label: 'Urgent' },
  { key: 'high', label: 'High' },
  { key: 'medium', label: 'Medium' },
  { key: 'low', label: 'Low' },
];

function formatDateTime(dateStr?: string | null): string {
  if (!dateStr) return '—';
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function getStatusVisual(status: string): {
  label: string;
  bgColor: string;
  textColor: string;
  borderColor: string;
  accentColor: string;
} {
  switch (status) {
    case 'open':
      return {
        label: 'Open',
        bgColor: '#E0F2FE',
        textColor: '#0369A1',
        borderColor: '#BAE6FD',
        accentColor: '#0284C7',
      };
    case 'in_progress':
      return {
        label: 'In Progress',
        bgColor: '#FEF3C7',
        textColor: '#B45309',
        borderColor: '#FDE68A',
        accentColor: '#D97706',
      };
    case 'waiting_for_requester':
      return {
        label: 'Awaiting User',
        bgColor: '#F3E8FF',
        textColor: '#6B21A8',
        borderColor: '#E9D5FF',
        accentColor: '#7C3AED',
      };
    case 'resolved':
      return {
        label: 'Resolved',
        bgColor: '#E6F4EA',
        textColor: '#15803D',
        borderColor: '#BBF7D0',
        accentColor: '#16A34A',
      };
    case 'closed':
      return {
        label: 'Closed',
        bgColor: '#F1F5F9',
        textColor: '#475569',
        borderColor: '#CBD5E1',
        accentColor: '#94A3B8',
      };
    default:
      return {
        label: status.replace(/_/g, ' '),
        bgColor: '#F1F5F9',
        textColor: '#475569',
        borderColor: '#E2E8F0',
        accentColor: '#94A3B8',
      };
  }
}

function getPriorityBadgeVariant(priority: string): 'success' | 'warning' | 'error' | 'info' | 'default' {
  switch (priority) {
    case 'urgent':
      return 'error';
    case 'high':
      return 'warning';
    case 'medium':
      return 'info';
    case 'low':
    default:
      return 'default';
  }
}

export default function PlatformSupportScreen() {
  const { width } = useWindowDimensions();
  const listRef = useRef<FlatList<PlatformSupportTicketItem>>(null);

  const isDesktop = width >= 840;
  const isUltraNarrow = width <= 360;

  const [tickets, setTickets] = useState<PlatformSupportTicketItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const pageSize = 20;
  const [statusCounts, setStatusCounts] = useState<Record<string, number>>({});

  const [originFilter, setOriginFilter] = useState<OriginFilter>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [priorityFilter, setPriorityFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [isFilterExpanded, setIsFilterExpanded] = useState(false);

  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Ticket inspection and reply modal
  const [selectedTicket, setSelectedTicket] = useState<PlatformSupportTicketDetailResponse | null>(null);
  const [isLoadingDetail, setIsLoadingDetail] = useState(false);
  const [replyMessage, setReplyMessage] = useState('');
  const [isSubmittingReply, setIsSubmittingReply] = useState(false);
  const [replyError, setReplyError] = useState<string | null>(null);

  // Status & Priority change in modal
  const [isUpdatingTicket, setIsUpdatingTicket] = useState(false);
  const [actionSuccessMessage, setActionSuccessMessage] = useState<string | null>(null);

  // Debounce search input without causing extra initial load
  const searchMountedRef = useRef(false);
  useEffect(() => {
    if (!searchMountedRef.current) {
      searchMountedRef.current = true;
      return;
    }
    const timer = setTimeout(() => {
      setDebouncedSearch(searchQuery.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const fetchTickets = useCallback(
    async (isRefresh = false, targetPage = page) => {
      if (isRefresh) {
        setIsRefreshing(true);
      } else {
        setIsLoading(true);
      }
      setError(null);

      try {
        const res = await platformApplicationsApi.listSupportTickets({
          page: targetPage,
          pageSize,
          status: statusFilter !== 'all' ? statusFilter : undefined,
          category: categoryFilter !== 'all' ? categoryFilter : undefined,
          priority: priorityFilter !== 'all' ? priorityFilter : undefined,
          source: originFilter !== 'all' ? originFilter : undefined,
          search: debouncedSearch || undefined,
        });

        setTickets(res.items || []);
        setTotal(res.total || 0);
        setStatusCounts(res.status_counts || {});
        setPage(res.page || targetPage);
      } catch (err: any) {
        const msg = err.response?.data?.detail || err.message || 'Failed to load support tickets.';
        setError(msg);
      } finally {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    },
    [page, pageSize, statusFilter, categoryFilter, priorityFilter, originFilter, debouncedSearch]
  );

  const didMountRef = useRef(false);
  useEffect(() => {
    didMountRef.current = true;
    fetchTickets(false, page);
  }, [page, statusFilter, categoryFilter, priorityFilter, originFilter, debouncedSearch, fetchTickets]);

  useFocusEffect(
    useCallback(() => {
      if (!didMountRef.current) return;
      fetchTickets(true, page);
    }, [fetchTickets, page])
  );

  const selectedTicketIdRef = useRef<string | null>(null);
  selectedTicketIdRef.current = selectedTicket?.id || null;

  usePlatformRealtimeSync(() => {
    fetchTickets(true, page);
    const activeTicketId = selectedTicketIdRef.current;
    if (activeTicketId) {
      platformApplicationsApi
        .getSupportTicket(activeTicketId)
        .then((detail) => setSelectedTicket(detail))
        .catch(() => {
          // Non-blocking background modal refresh
        });
    }
  }, true);

  const handleOpenTicket = async (ticketId: string) => {
    setIsLoadingDetail(true);
    setReplyError(null);
    setReplyMessage('');
    setActionSuccessMessage(null);
    try {
      const detail = await platformApplicationsApi.getSupportTicket(ticketId);
      setSelectedTicket(detail);
    } catch (err: any) {
      alert(err.response?.data?.detail || err.message || 'Could not load ticket details.');
    } finally {
      setIsLoadingDetail(false);
    }
  };

  const handleSendReply = async () => {
    if (!selectedTicket || !replyMessage.trim()) return;
    setIsSubmittingReply(true);
    setReplyError(null);
    setActionSuccessMessage(null);
    try {
      const updated = await platformApplicationsApi.replySupportTicket(
        selectedTicket.id,
        replyMessage.trim()
      );
      setSelectedTicket(updated);
      setReplyMessage('');
      setActionSuccessMessage('Reply sent successfully.');
      notifyPlatformDataChanged();
      await fetchTickets(true, page);
    } catch (err: any) {
      setReplyError(err.response?.data?.detail || err.message || 'Failed to submit administrative reply.');
    } finally {
      setIsSubmittingReply(false);
    }
  };

  const handleUpdateStatus = async (newStatus: string) => {
    if (!selectedTicket) return;
    setIsUpdatingTicket(true);
    setActionSuccessMessage(null);
    try {
      const updated = await platformApplicationsApi.updateSupportTicket(selectedTicket.id, {
        status: newStatus,
      });
      setSelectedTicket(updated);
      setActionSuccessMessage(`Ticket status updated to ${updated.status_label}.`);
      notifyPlatformDataChanged();
      await fetchTickets(true, page);
    } catch (err: any) {
      alert(err.response?.data?.detail || err.message || 'Failed to update ticket status.');
    } finally {
      setIsUpdatingTicket(false);
    }
  };

  const handleUpdatePriority = async (newPriority: string) => {
    if (!selectedTicket) return;
    setIsUpdatingTicket(true);
    setActionSuccessMessage(null);
    try {
      const updated = await platformApplicationsApi.updateSupportTicket(selectedTicket.id, {
        priority: newPriority,
      });
      setSelectedTicket(updated);
      setActionSuccessMessage(`Priority updated to ${updated.priority_label}.`);
      notifyPlatformDataChanged();
      await fetchTickets(true, page);
    } catch (err: any) {
      alert(err.response?.data?.detail || err.message || 'Failed to update ticket priority.');
    } finally {
      setIsUpdatingTicket(false);
    }
  };

  const handleClearAllFilters = () => {
    setSearchQuery('');
    setDebouncedSearch('');
    setStatusFilter('all');
    setCategoryFilter('all');
    setPriorityFilter('all');
    setOriginFilter('all');
    setPage(1);
  };

  // Canonical backend-scoped metric counts (never merge waiting_for_requester into in_progress)
  const scopedTotalCount = useMemo(
    () => Object.values(statusCounts).reduce((sum, cnt) => sum + (Number(cnt) || 0), 0),
    [statusCounts]
  );
  const openCount = statusCounts['open'] || 0;
  const inProgressCount = statusCounts['in_progress'] || 0;
  const resolvedCount = statusCounts['resolved'] || 0;

  const activeFilterCount =
    (statusFilter !== 'all' ? 1 : 0) +
    (categoryFilter !== 'all' ? 1 : 0) +
    (priorityFilter !== 'all' ? 1 : 0);

  const isFiltered =
    activeFilterCount > 0 ||
    originFilter !== 'all' ||
    debouncedSearch.length > 0;

  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const startItem = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const endItem = Math.min(page * pageSize, total);

  const metricCards = [
    {
      key: 'all' as StatusFilter,
      label: 'Total',
      value: scopedTotalCount,
      iconBg: '#E6F4EA',
      icon: <Ticket size={isUltraNarrow ? 18 : 20} color="#15803D" strokeWidth={2} />,
      active: false,
      onPress: () => {
        setStatusFilter('all');
        setPage(1);
      },
      accessibilityLabel: `Total support tickets: ${scopedTotalCount}`,
    },
    {
      key: 'open' as StatusFilter,
      label: 'Open',
      value: openCount,
      iconBg: '#E0F2FE',
      icon: <Clock size={isUltraNarrow ? 18 : 20} color="#0284C7" strokeWidth={2} />,
      active: statusFilter === 'open',
      onPress: () => {
        setStatusFilter((prev) => (prev === 'open' ? 'all' : 'open'));
        setPage(1);
      },
      accessibilityLabel: `Open support tickets: ${openCount}`,
    },
    {
      key: 'in_progress' as StatusFilter,
      label: 'In Progress',
      value: inProgressCount,
      iconBg: '#FEF3C7',
      icon: <Activity size={isUltraNarrow ? 18 : 20} color="#D97706" strokeWidth={2} />,
      active: statusFilter === 'in_progress',
      onPress: () => {
        setStatusFilter((prev) => (prev === 'in_progress' ? 'all' : 'in_progress'));
        setPage(1);
      },
      accessibilityLabel: `In Progress support tickets: ${inProgressCount}`,
    },
    {
      key: 'resolved' as StatusFilter,
      label: 'Resolved',
      value: resolvedCount,
      iconBg: '#E6F4EA',
      icon: <CheckCircle2 size={isUltraNarrow ? 18 : 20} color="#15803D" strokeWidth={2} />,
      active: statusFilter === 'resolved',
      onPress: () => {
        setStatusFilter((prev) => (prev === 'resolved' ? 'all' : 'resolved'));
        setPage(1);
      },
      accessibilityLabel: `Resolved support tickets: ${resolvedCount}`,
    },
  ];

  const renderMetricCard = (card: (typeof metricCards)[number]) => (
    <TouchableOpacity
      key={card.key}
      style={[
        styles.summaryCard,
        isUltraNarrow && styles.summaryCardCompact,
        card.active && styles.summaryCardActive,
      ]}
      onPress={card.onPress}
      activeOpacity={0.8}
      accessibilityRole="button"
      accessibilityLabel={card.accessibilityLabel}
    >
      <View
        style={[
          styles.summaryIconCircle,
          isUltraNarrow && styles.summaryIconCircleCompact,
          { backgroundColor: card.iconBg },
        ]}
      >
        {card.icon}
      </View>
      <View style={styles.summaryTextGroup}>
        <AppText style={styles.summaryLabel} numberOfLines={1}>
          {card.label}
        </AppText>
        <AppText style={[styles.summaryValue, isUltraNarrow && styles.summaryValueCompact]}>
          {card.value}
        </AppText>
      </View>
    </TouchableOpacity>
  );

  return (
    <PlatformShell
      activeTab="support"
      title="Support Tickets"
      onRefresh={() => fetchTickets(true, page)}
      isRefreshing={isRefreshing}
      scrollable={false}
    >
      <FlatList
        ref={listRef}
        data={tickets}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.listContent}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={() => fetchTickets(true, page)}
            tintColor="#176F5B"
          />
        }
        ListHeaderComponent={
          <View style={styles.headerContainer}>
            {/* Intro Subtitle */}
            <View style={styles.introSection}>
              <AppText style={styles.introText}>Manage support requests</AppText>
            </View>

            {/* 4 Scoped Metric Cards (2x2 grid on mobile/tablet, 4-across on desktop) */}
            <View style={styles.metricsContainer}>
              {isDesktop ? (
                <View style={styles.metricsRowDesktop}>
                  {metricCards.map(renderMetricCard)}
                </View>
              ) : (
                <View style={styles.metricsGridMobile}>
                  <View style={styles.metricsGridRow}>
                    {renderMetricCard(metricCards[0])}
                    {renderMetricCard(metricCards[1])}
                  </View>
                  <View style={styles.metricsGridRow}>
                    {renderMetricCard(metricCards[2])}
                    {renderMetricCard(metricCards[3])}
                  </View>
                </View>
              )}
            </View>

            {/* Ticket Type Selector: All Tickets | Player Support | Club Support */}
            <View style={[styles.originTabsContainer, isUltraNarrow && styles.originTabsContainerCompact]}>
              {TICKET_TYPE_OPTIONS.map((orig) => {
                const isActive = originFilter === orig.key;
                const IconCmp = orig.icon;
                return (
                  <TouchableOpacity
                    key={orig.key}
                    style={[
                      styles.originTab,
                      isUltraNarrow && styles.originTabCompact,
                      isActive && styles.originTabActive,
                    ]}
                    onPress={() => {
                      setOriginFilter(orig.key);
                      setPage(1);
                    }}
                    activeOpacity={0.75}
                    accessibilityRole="button"
                    accessibilityLabel={orig.label}
                    accessibilityState={{ selected: isActive }}
                  >
                    <IconCmp size={13} color={isActive ? '#FFFFFF' : '#475569'} strokeWidth={2} />
                    <AppText
                      style={[
                        styles.originTabText,
                        isUltraNarrow && styles.originTabTextCompact,
                        isActive && styles.originTabTextActive,
                      ]}
                    >
                      {orig.label}
                    </AppText>
                  </TouchableOpacity>
                );
              })}
            </View>

            {/* Full-width Search Bar */}
            <View style={styles.searchRow}>
              <SearchInput
                containerStyle={styles.searchBar}
                inputStyle={[styles.searchInput, isUltraNarrow && styles.searchInputCompact]}
                iconSize={16}
                iconColor="#94A3B8"
                iconStyle={styles.searchIcon}
                clearIconSize={16}
                clearIconColor="#94A3B8"
                clearButtonStyle={styles.searchClearBtn}
                placeholder="Search by ticket #, subject, requester, or keyword"
                placeholderTextColor="#94A3B8"
                value={searchQuery}
                onChangeText={setSearchQuery}
                accessibilityLabel="Search support tickets"
                clearAccessibilityLabel="Clear support search"
              />
            </View>

            {/* Filters Toggle & Clear All Controls */}
            <View style={styles.filterControlsRow}>
              <TouchableOpacity
                style={[styles.filterToggleBtn, isFilterExpanded && styles.filterToggleBtnOpen]}
                onPress={() => setIsFilterExpanded((prev) => !prev)}
                activeOpacity={0.75}
                accessibilityRole="button"
                accessibilityLabel="Toggle support ticket filters"
              >
                <SlidersHorizontal size={16} color="#15803D" strokeWidth={2} />
                <AppText style={styles.filterToggleText}>Filters</AppText>
                {activeFilterCount > 0 && (
                  <View style={styles.filterCountBadge}>
                    <AppText style={styles.filterCountBadgeText}>{activeFilterCount}</AppText>
                  </View>
                )}
                {isFilterExpanded ? (
                  <ChevronUp size={16} color="#0F2E28" />
                ) : (
                  <ChevronDown size={16} color="#0F2E28" />
                )}
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.clearAllBtn, isFiltered && styles.clearAllBtnActive]}
                onPress={handleClearAllFilters}
                activeOpacity={0.75}
                accessibilityRole="button"
                accessibilityLabel="Clear All filters"
              >
                <AppText style={[styles.clearAllBtnText, isFiltered && styles.clearAllBtnTextActive]}>
                  Clear All
                </AppText>
              </TouchableOpacity>
            </View>

            {/* Collapsible Organized Filter Panel (Wrapping chips — never horizontal overflow) */}
            {isFilterExpanded && (
              <View style={styles.expandedFilterPanel}>
                {/* Status Filter Group */}
                <View style={styles.filterSubGroup}>
                  <AppText style={styles.filterSubGroupLabel}>Status</AppText>
                  <View style={styles.filterChipsWrap}>
                    {STATUS_FILTER_OPTIONS.map((st) => {
                      const isActive = statusFilter === st.key;
                      return (
                        <TouchableOpacity
                          key={st.key}
                          style={[styles.chip, isActive && styles.chipActive]}
                          onPress={() => {
                            setStatusFilter(st.key);
                            setPage(1);
                          }}
                          activeOpacity={0.75}
                          accessibilityRole="button"
                          accessibilityState={{ selected: isActive }}
                        >
                          <AppText style={[styles.chipText, isActive && styles.chipTextActive]}>
                            {st.label}
                          </AppText>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </View>

                <View style={styles.filterGroupDivider} />

                {/* Category Filter Group */}
                <View style={styles.filterSubGroup}>
                  <AppText style={styles.filterSubGroupLabel}>Category</AppText>
                  <View style={styles.filterChipsWrap}>
                    {CATEGORY_FILTER_OPTIONS.map((cat) => {
                      const isCatActive = categoryFilter === cat.key;
                      return (
                        <TouchableOpacity
                          key={cat.key}
                          style={[styles.chip, isCatActive && styles.chipActive]}
                          onPress={() => {
                            setCategoryFilter(cat.key);
                            setPage(1);
                          }}
                          activeOpacity={0.75}
                          accessibilityRole="button"
                          accessibilityState={{ selected: isCatActive }}
                        >
                          <AppText style={[styles.chipText, isCatActive && styles.chipTextActive]}>
                            {cat.label}
                          </AppText>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </View>

                <View style={styles.filterGroupDivider} />

                {/* Priority Filter Group */}
                <View style={styles.filterSubGroup}>
                  <AppText style={styles.filterSubGroupLabel}>Priority</AppText>
                  <View style={styles.filterChipsWrap}>
                    {PRIORITY_FILTER_OPTIONS.map((pri) => {
                      const isPriActive = priorityFilter === pri.key;
                      return (
                        <TouchableOpacity
                          key={pri.key}
                          style={[styles.chip, isPriActive && styles.chipActive]}
                          onPress={() => {
                            setPriorityFilter(pri.key);
                            setPage(1);
                          }}
                          activeOpacity={0.75}
                          accessibilityRole="button"
                          accessibilityState={{ selected: isPriActive }}
                        >
                          <AppText style={[styles.chipText, isPriActive && styles.chipTextActive]}>
                            {pri.label}
                          </AppText>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </View>
              </View>
            )}

            {/* Active Filter Summary Pills when panel collapsed or filters applied */}
            {(activeFilterCount > 0 || debouncedSearch.length > 0) && (
              <View style={styles.activeFiltersRow}>
                {statusFilter !== 'all' && (
                  <TouchableOpacity
                    style={styles.activeFilterPill}
                    onPress={() => {
                      setStatusFilter('all');
                      setPage(1);
                    }}
                  >
                    <AppText style={styles.activeFilterPillText}>
                      Status: {STATUS_FILTER_OPTIONS.find((s) => s.key === statusFilter)?.label}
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
                    <AppText style={styles.activeFilterPillText}>
                      Category: {CATEGORY_FILTER_OPTIONS.find((c) => c.key === categoryFilter)?.label}
                    </AppText>
                    <X size={12} color="#15803D" />
                  </TouchableOpacity>
                )}

                {priorityFilter !== 'all' && (
                  <TouchableOpacity
                    style={styles.activeFilterPill}
                    onPress={() => {
                      setPriorityFilter('all');
                      setPage(1);
                    }}
                  >
                    <AppText style={styles.activeFilterPillText}>
                      Priority: {PRIORITY_FILTER_OPTIONS.find((p) => p.key === priorityFilter)?.label}
                    </AppText>
                    <X size={12} color="#15803D" />
                  </TouchableOpacity>
                )}

                {debouncedSearch !== '' && (
                  <TouchableOpacity
                    style={styles.activeFilterPill}
                    onPress={() => {
                      setSearchQuery('');
                      setDebouncedSearch('');
                      setPage(1);
                    }}
                  >
                    <AppText style={styles.activeFilterPillText}>
                      Search: &quot;{debouncedSearch}&quot;
                    </AppText>
                    <X size={12} color="#15803D" />
                  </TouchableOpacity>
                )}
              </View>
            )}

            {/* Section Header Row */}
            <View style={styles.sectionHeaderRow}>
              <AppText style={styles.sectionHeading}>Support Queue</AppText>
              <AppText style={styles.sectionCountText}>
                {total} {total === 1 ? 'result' : 'results'}
              </AppText>
            </View>
          </View>
        }
        ListEmptyComponent={
          isLoading && !isRefreshing ? (
            <LoadingState message="Loading support tickets..." />
          ) : error ? (
            <ErrorState
              title="Failed to Load Tickets"
              message={error}
              onRetry={() => fetchTickets(false, page)}
            />
          ) : (
            <View style={styles.emptyCard}>
              <View style={styles.emptyIconCircle}>
                <Ticket size={36} color="#15803D" strokeWidth={1.9} />
              </View>
              <AppText style={styles.emptyTitle}>
                {isFiltered ? 'No support tickets found' : 'No support tickets yet'}
              </AppText>
              <AppText style={styles.emptySubtitle}>
                {isFiltered
                  ? 'No support requests match your selected type, search, or active filters.'
                  : 'New player and club support requests will appear here.'}
              </AppText>
              {isFiltered && (
                <TouchableOpacity
                  style={styles.emptyResetBtn}
                  onPress={handleClearAllFilters}
                  activeOpacity={0.75}
                >
                  <AppText style={styles.emptyResetBtnText}>Reset Filters</AppText>
                </TouchableOpacity>
              )}
            </View>
          )
        }
        renderItem={({ item }) => {
          const isClubOrigin =
            (item.origin || item.source_portal || (item.club_id ? 'club' : 'player')) === 'club';
          const statusVis = getStatusVisual(item.status);
          const originContextLabel = isClubOrigin
            ? item.club_name
              ? `Club Support · ${item.club_name}`
              : 'Club Support'
            : item.club_name
              ? `Player Support · ${item.club_name}`
              : 'Player Support';

          return (
            <TouchableOpacity
              style={styles.ticketCard}
              onPress={() => handleOpenTicket(item.id)}
              activeOpacity={0.85}
              accessibilityRole="button"
              accessibilityLabel={`${item.reference_number}: ${item.subject}`}
            >
              {/* Left Status Accent Bar */}
              <View style={[styles.cardAccentBar, { backgroundColor: statusVis.accentColor }]} />

              <View style={styles.cardBody}>
                {/* Group 1: Ticket # + Status Badge */}
                <View style={styles.ticketTopRow}>
                  <View style={styles.refBadge}>
                    <AppText style={styles.refText}>{item.reference_number}</AppText>
                  </View>

                  <View
                    style={[
                      styles.statusPill,
                      {
                        backgroundColor: statusVis.bgColor,
                        borderColor: statusVis.borderColor,
                      },
                    ]}
                  >
                    <AppText style={[styles.statusPillText, { color: statusVis.textColor }]}>
                      {statusVis.label}
                    </AppText>
                  </View>
                </View>

                {/* Group 2: Subject + Snippet */}
                <View style={styles.ticketContentGroup}>
                  <AppText style={styles.ticketSubject} numberOfLines={2}>
                    {item.subject}
                  </AppText>
                  {!!item.description && (
                    <AppText numberOfLines={2} style={styles.ticketDescriptionSnippet}>
                      {item.description}
                    </AppText>
                  )}
                </View>

                {/* Group 3: Category, Priority & Context */}
                <View style={styles.ticketTagsRow}>
                  <View style={styles.categoryPill}>
                    <AppText style={styles.categoryPillText}>{item.category_label}</AppText>
                  </View>

                  <Badge
                    label={item.priority_label}
                    variant={getPriorityBadgeVariant(item.priority)}
                    size="sm"
                  />

                  <View
                    style={[
                      styles.originBadge,
                      isClubOrigin ? styles.originBadgeClub : styles.originBadgePlayer,
                    ]}
                  >
                    {isClubOrigin ? (
                      <Building2 size={11} color="#065F46" />
                    ) : (
                      <User size={11} color="#1E40AF" />
                    )}
                    <AppText
                      style={[
                        styles.originBadgeText,
                        isClubOrigin ? styles.originBadgeTextClub : styles.originBadgeTextPlayer,
                      ]}
                    >
                      {originContextLabel}
                    </AppText>
                  </View>
                </View>

                {/* Divider */}
                <View style={styles.cardDivider} />

                {/* Group 4: Requester, Last Updated Date/Time, Messages & Action */}
                <View
                  style={[
                    styles.ticketCardFooter,
                    width < 560 && styles.ticketCardFooterStacked,
                  ]}
                >
                  <View style={styles.ticketMetaColumn}>
                    <View style={styles.metaItem}>
                      <User size={12.5} color="#64748B" />
                      <AppText style={styles.metaTextPrimary}>
                        {item.requester_name?.trim()
                          ? `${item.requester_name.trim()} (${item.requester_email})`
                          : item.requester_email}
                      </AppText>
                    </View>

                    <View style={styles.metaSubRow}>
                      <View style={styles.metaItem}>
                        <Calendar size={12} color="#64748B" />
                        <AppText style={styles.metaText}>{formatDateTime(item.updated_at)}</AppText>
                      </View>
                      <View style={styles.metaDot} />
                      <View style={styles.metaItem}>
                        <MessageSquare size={12} color="#64748B" />
                        <AppText style={styles.metaText}>
                          {item.messages_count} {item.messages_count === 1 ? 'reply' : 'replies'}
                        </AppText>
                      </View>
                    </View>
                  </View>

                  <View style={width < 560 ? styles.footerActionRowMobile : undefined}>
                    <PlatformButton
                      size="sm"
                      label="Inspect & Reply"
                      leftIcon={<Eye size={13} color="#FFFFFF" />}
                      onPress={() => handleOpenTicket(item.id)}
                    />
                  </View>
                </View>
              </View>
            </TouchableOpacity>
          );
        }}
        ListFooterComponent={
          !isLoading && !error && total > 0 ? (
            <View style={styles.paginationFooter}>
              <AppText style={styles.paginationRangeText}>
                Showing {startItem}–{endItem} of {total} {total === 1 ? 'ticket' : 'tickets'}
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
                    accessibilityLabel="Previous support tickets page"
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
                    accessibilityLabel="Next support tickets page"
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

      {/* Loading overlay while fetching single ticket details */}
      {isLoadingDetail && !selectedTicket && (
        <View style={styles.detailLoadingOverlay}>
          <ActivityIndicator size="large" color="#15803D" />
        </View>
      )}

      {/* ─── Ticket Inspection and Reply Modal ───────────────────────────────── */}
      <Modal
        visible={!!selectedTicket}
        animationType="fade"
        transparent
        onRequestClose={() => setSelectedTicket(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalContainer}>
            {selectedTicket && (
              <>
                {/* Modal Header */}
                <View style={styles.modalHeader}>
                  <View style={styles.modalHeaderInfo}>
                    <View style={styles.modalRefRow}>
                      <View style={styles.refBadge}>
                        <AppText style={styles.refText}>{selectedTicket.reference_number}</AppText>
                      </View>
                      {(() => {
                        const modalStatusVis = getStatusVisual(selectedTicket.status);
                        return (
                          <View
                            style={[
                              styles.statusPill,
                              {
                                backgroundColor: modalStatusVis.bgColor,
                                borderColor: modalStatusVis.borderColor,
                              },
                            ]}
                          >
                            <AppText
                              style={[styles.statusPillText, { color: modalStatusVis.textColor }]}
                            >
                              {modalStatusVis.label}
                            </AppText>
                          </View>
                        );
                      })()}
                      <Badge
                        label={selectedTicket.priority_label}
                        variant={getPriorityBadgeVariant(selectedTicket.priority)}
                        size="sm"
                      />
                      <View style={styles.categoryPill}>
                        <AppText style={styles.categoryPillText}>
                          {selectedTicket.category_label}
                        </AppText>
                      </View>
                    </View>
                    <AppText variant="heading2" style={styles.modalSubject}>
                      {selectedTicket.subject}
                    </AppText>
                  </View>

                  <TouchableOpacity
                    onPress={() => setSelectedTicket(null)}
                    style={styles.modalCloseBtn}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    accessibilityRole="button"
                    accessibilityLabel="Close ticket details"
                  >
                    <X size={20} color="#64748B" />
                  </TouchableOpacity>
                </View>

                {/* Alert Notification in Modal */}
                {actionSuccessMessage && (
                  <View style={styles.modalAlertSuccess}>
                    <CheckCircle2 size={16} color="#15803D" />
                    <AppText style={styles.modalAlertText}>{actionSuccessMessage}</AppText>
                  </View>
                )}

                <ScrollView style={styles.modalScroll} showsVerticalScrollIndicator={false}>
                  {/* Meta Bar */}
                  <View style={styles.modalMetaGrid}>
                    <View style={styles.modalMetaCol}>
                      <AppText variant="caption" color="secondary" style={styles.modalMetaHeader}>
                        ORIGIN
                      </AppText>
                      <AppText style={styles.modalMetaValue}>
                        {(selectedTicket.origin ||
                          selectedTicket.source_portal ||
                          (selectedTicket.club_id ? 'club' : 'player')) === 'club'
                          ? 'Club Support'
                          : 'Player Support'}
                      </AppText>
                    </View>

                    <View style={styles.modalMetaCol}>
                      <AppText variant="caption" color="secondary" style={styles.modalMetaHeader}>
                        REQUESTER
                      </AppText>
                      <AppText style={styles.modalMetaValue}>
                        {selectedTicket.requester_name || 'User'}
                      </AppText>
                      <AppText style={styles.modalMetaSub}>{selectedTicket.requester_email}</AppText>
                    </View>

                    <View style={styles.modalMetaCol}>
                      <AppText variant="caption" color="secondary" style={styles.modalMetaHeader}>
                        RELATED FACILITY
                      </AppText>
                      <AppText style={styles.modalMetaValue}>
                        {selectedTicket.club_name || 'None (General Platform)'}
                      </AppText>
                    </View>

                    <View style={styles.modalMetaCol}>
                      <AppText variant="caption" color="secondary" style={styles.modalMetaHeader}>
                        CREATED
                      </AppText>
                      <AppText style={styles.modalMetaValue}>
                        {formatDateTime(selectedTicket.created_at)}
                      </AppText>
                    </View>

                    <View style={styles.modalMetaCol}>
                      <AppText variant="caption" color="secondary" style={styles.modalMetaHeader}>
                        LAST UPDATED
                      </AppText>
                      <AppText style={styles.modalMetaValue}>
                        {formatDateTime(selectedTicket.updated_at)}
                      </AppText>
                    </View>
                  </View>

                  {/* Status & Priority Transition Toolbar */}
                  <View style={styles.toolbarCard}>
                    <View style={styles.toolbarSection}>
                      <AppText variant="caption" style={styles.toolbarLabel}>
                        TRANSITION STATUS:
                      </AppText>
                      <View style={styles.toolbarPills}>
                        {[
                          { key: 'open', label: 'Open' },
                          { key: 'in_progress', label: 'In Progress' },
                          { key: 'waiting_for_requester', label: 'Awaiting User' },
                          { key: 'resolved', label: 'Resolved' },
                          { key: 'closed', label: 'Closed' },
                        ].map((st) => (
                          <TouchableOpacity
                            key={st.key}
                            disabled={isUpdatingTicket}
                            style={[
                              styles.toolbarPill,
                              selectedTicket.status === st.key && styles.toolbarPillActive,
                            ]}
                            onPress={() => handleUpdateStatus(st.key)}
                            accessibilityRole="button"
                            accessibilityLabel={`Set status ${st.label}`}
                          >
                            <AppText
                              style={[
                                styles.toolbarPillText,
                                selectedTicket.status === st.key && styles.toolbarPillTextActive,
                              ]}
                            >
                              {st.label}
                            </AppText>
                          </TouchableOpacity>
                        ))}
                      </View>
                    </View>

                    <View style={[styles.toolbarSection, { marginTop: 12 }]}>
                      <AppText variant="caption" style={styles.toolbarLabel}>
                        SET PRIORITY:
                      </AppText>
                      <View style={styles.toolbarPills}>
                        {[
                          { key: 'low', label: 'Low' },
                          { key: 'medium', label: 'Medium' },
                          { key: 'high', label: 'High' },
                          { key: 'urgent', label: 'Urgent' },
                        ].map((pr) => (
                          <TouchableOpacity
                            key={pr.key}
                            disabled={isUpdatingTicket}
                            style={[
                              styles.toolbarPill,
                              selectedTicket.priority === pr.key && styles.toolbarPillActive,
                            ]}
                            onPress={() => handleUpdatePriority(pr.key)}
                            accessibilityRole="button"
                            accessibilityLabel={`Set priority ${pr.label}`}
                          >
                            <AppText
                              style={[
                                styles.toolbarPillText,
                                selectedTicket.priority === pr.key && styles.toolbarPillTextActive,
                              ]}
                            >
                              {pr.label}
                            </AppText>
                          </TouchableOpacity>
                        ))}
                      </View>
                    </View>
                  </View>

                  {/* Conversation History */}
                  <View style={styles.threadSection}>
                    <View style={styles.threadSectionHeader}>
                      <MessageCircle size={16} color="#15803D" />
                      <AppText style={styles.threadTitle}>
                        Conversation History ({selectedTicket.messages?.length || 0})
                      </AppText>
                    </View>

                    <View style={styles.messagesTimeline}>
                      {selectedTicket.messages?.map((msg, index) => {
                        const isAdmin = msg.sender_role === 'platform_admin';
                        return (
                          <View
                            key={msg.id || index}
                            style={[
                              styles.messageBubble,
                              isAdmin ? styles.messageBubbleAdmin : styles.messageBubbleRequester,
                            ]}
                          >
                            <View style={styles.messageBubbleHeader}>
                              <View style={styles.senderInfo}>
                                <View
                                  style={[
                                    styles.roleTag,
                                    isAdmin ? styles.roleTagAdmin : styles.roleTagRequester,
                                  ]}
                                >
                                  <AppText
                                    style={[
                                      styles.roleTagText,
                                      isAdmin ? styles.roleTagTextAdmin : styles.roleTagTextRequester,
                                    ]}
                                  >
                                    {isAdmin ? 'Platform Admin' : 'Requester'}
                                  </AppText>
                                </View>
                                <AppText style={styles.senderNameText}>
                                  {msg.sender_name || msg.sender_email}
                                </AppText>
                              </View>
                              <AppText style={styles.messageTimestamp}>
                                {formatDateTime(msg.created_at)}
                              </AppText>
                            </View>

                            <AppText style={styles.messageBodyText}>{msg.message}</AppText>
                          </View>
                        );
                      })}
                    </View>
                  </View>

                  {/* Admin Reply Composer */}
                  {selectedTicket.status !== 'closed' ? (
                    <View style={styles.replyComposerCard}>
                      <AppText style={styles.replyComposerTitle}>Post Administrative Reply</AppText>
                      <AppText variant="caption" color="secondary" style={styles.replyComposerSubtitle}>
                        Posting a reply will notify the requester and transition status to &quot;Awaiting User&quot;.
                      </AppText>

                      {replyError && (
                        <View style={styles.modalAlertError}>
                          <AlertCircle size={16} color="#DC2626" />
                          <AppText style={styles.modalAlertErrorText}>{replyError}</AppText>
                        </View>
                      )}

                      <TextInput
                        style={styles.replyTextInput}
                        placeholder="Type your official administrative reply..."
                        placeholderTextColor="#94A3B8"
                        multiline
                        numberOfLines={4}
                        value={replyMessage}
                        onChangeText={setReplyMessage}
                        editable={!isSubmittingReply}
                      />

                      <View style={styles.replyActionsRow}>
                        <PlatformButton
                          size="md"
                          label={isSubmittingReply ? 'Posting Reply...' : 'Send Admin Reply'}
                          leftIcon={<Send size={15} color="#FFFFFF" />}
                          loading={isSubmittingReply}
                          disabled={!replyMessage.trim() || isSubmittingReply}
                          onPress={handleSendReply}
                        />
                      </View>
                    </View>
                  ) : (
                    <View style={styles.closedNoticeCard}>
                      <CheckCircle2 size={18} color="#64748B" />
                      <AppText style={styles.closedNoticeText}>
                        This support ticket is closed. Change status to &quot;Open&quot; or &quot;In Progress&quot; to post further replies.
                      </AppText>
                    </View>
                  )}
                </ScrollView>
              </>
            )}
          </View>
        </View>
      </Modal>
    </PlatformShell>
  );
}

const styles = StyleSheet.create({
  listContent: {
    paddingBottom: 32,
  },

  // ─── Intro Header ──────────────────────────────────────────────────────────
  headerContainer: {
    marginBottom: 4,
  },
  introSection: {
    paddingBottom: 12,
  },
  introText: {
    fontSize: 13.5,
    color: '#4B6358',
    lineHeight: 19,
    fontWeight: '400',
  },

  // ─── 4 Metric Cards ────────────────────────────────────────────────────────
  metricsContainer: {
    marginBottom: 14,
  },
  metricsGridMobile: {
    gap: 10,
  },
  metricsGridRow: {
    flexDirection: 'row',
    gap: 10,
  },
  metricsRowDesktop: {
    flexDirection: 'row',
    gap: 14,
  },
  summaryCard: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingHorizontal: 14,
    paddingVertical: 13,
    gap: 12,
    minHeight: 72,
    ...Platform.select({
      web: {
        boxShadow: '0 2px 6px rgba(15, 46, 40, 0.04)',
      },
      default: {
        elevation: 1,
        shadowColor: '#0F2E28',
        shadowOffset: { width: 0, height: 1 },
        shadowOpacity: 0.04,
        shadowRadius: 4,
      },
    }),
  },
  summaryCardCompact: {
    paddingHorizontal: 10,
    paddingVertical: 11,
    gap: 9,
    minHeight: 64,
  },
  summaryCardActive: {
    borderColor: '#16A34A',
    backgroundColor: '#F7FCF9',
  },
  summaryIconCircle: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  summaryIconCircleCompact: {
    width: 36,
    height: 36,
    borderRadius: 18,
  },
  summaryTextGroup: {
    justifyContent: 'center',
    flex: 1,
    minWidth: 0,
  },
  summaryLabel: {
    fontSize: 12.5,
    color: '#64748B',
    fontWeight: '600',
    marginBottom: 2,
  },
  summaryValue: {
    fontSize: 22,
    fontWeight: '800',
    color: '#0F2E28',
    letterSpacing: -0.4,
  },
  summaryValueCompact: {
    fontSize: 19,
  },

  // ─── Ticket Type Selector ──────────────────────────────────────────────────
  originTabsContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
    marginBottom: 14,
    width: '100%',
  },
  originTabsContainerCompact: {
    gap: 6,
  },
  originTab: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 10.5,
    paddingVertical: 7.5,
    borderRadius: Radius.full,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  originTabCompact: {
    paddingHorizontal: 9.5,
    paddingVertical: 7,
    gap: 4,
  },
  originTabActive: {
    backgroundColor: '#15803D',
    borderColor: '#15803D',
  },
  originTabText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#334155',
  },
  originTabTextCompact: {
    fontSize: 11.5,
  },
  originTabTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },

  // ─── Search Bar ────────────────────────────────────────────────────────────
  searchRow: {
    marginBottom: 12,
  },
  searchBar: {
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
        boxShadow: '0 1px 3px rgba(15, 46, 40, 0.03)',
      },
      default: {
        elevation: 1,
      },
    }),
  },
  searchIcon: {
    marginRight: 8,
  },
  searchInput: {
    flex: 1,
    fontSize: 13,
    color: '#0F2E28',
    height: '100%',
  },
  searchInputCompact: {
    fontSize: 11.5,
  },
  searchClearBtn: {
    padding: 4,
  },

  // ─── Filter Toggle & Clear All Controls ────────────────────────────────────
  filterControlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  filterToggleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: 11,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  filterToggleBtnOpen: {
    borderColor: '#15803D',
    backgroundColor: '#F0FDF4',
  },
  filterToggleText: {
    fontSize: 13.5,
    fontWeight: '700',
    color: '#0F2E28',
  },
  filterCountBadge: {
    minWidth: 19,
    height: 19,
    borderRadius: 10,
    backgroundColor: '#15803D',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 5,
  },
  filterCountBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  clearAllBtn: {
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: Radius.full,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  clearAllBtnActive: {
    borderColor: '#BBF7D0',
    backgroundColor: '#F0FDF4',
  },
  clearAllBtnText: {
    fontSize: 12.5,
    color: '#64748B',
    fontWeight: '600',
  },
  clearAllBtnTextActive: {
    color: '#15803D',
    fontWeight: '700',
  },

  // ─── Collapsible Filter Panel ──────────────────────────────────────────────
  expandedFilterPanel: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 14,
    padding: 14,
    gap: 12,
    ...Platform.select({
      web: {
        boxShadow: '0 2px 6px rgba(15, 46, 40, 0.04)',
      },
      default: {
        elevation: 1,
      },
    }),
  },
  filterSubGroup: {
    gap: 8,
  },
  filterSubGroupLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#475569',
  },
  filterChipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  filterGroupDivider: {
    height: 1,
    backgroundColor: '#F1F5F9',
  },
  chip: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  chipActive: {
    backgroundColor: '#15803D',
    borderColor: '#15803D',
  },
  chipText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#475569',
  },
  chipTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },

  // ─── Active Filter Pills ───────────────────────────────────────────────────
  activeFiltersRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 12,
  },
  activeFilterPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#F0FDF4',
    borderWidth: 1,
    borderColor: '#BBF7D0',
    borderRadius: Radius.full,
    paddingHorizontal: 10,
    paddingVertical: 4,
    maxWidth: '100%',
  },
  activeFilterPillText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#15803D',
  },

  // ─── Section Header Row ────────────────────────────────────────────────────
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 2,
    marginBottom: 10,
  },
  sectionHeading: {
    fontSize: 17,
    fontWeight: '800',
    color: '#0F2E28',
    letterSpacing: -0.2,
  },
  sectionCountText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#64748B',
  },

  // ─── Empty State ───────────────────────────────────────────────────────────
  emptyCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingVertical: 34,
    paddingHorizontal: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyIconCircle: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: '#E6F4EA',
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: '#0F2E28',
    marginTop: 14,
    textAlign: 'center',
  },
  emptySubtitle: {
    fontSize: 13,
    color: '#64748B',
    marginTop: 5,
    textAlign: 'center',
    lineHeight: 19,
  },
  emptyResetBtn: {
    marginTop: 14,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: Radius.full,
    backgroundColor: '#E6F4EA',
  },
  emptyResetBtnText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#15803D',
  },

  // ─── Ticket Cards ──────────────────────────────────────────────────────────
  ticketCard: {
    flexDirection: 'row',
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 12,
    overflow: 'hidden',
    ...Platform.select({
      web: {
        boxShadow: '0 2px 6px rgba(15, 46, 40, 0.04)',
      },
      default: {
        elevation: 1,
        shadowColor: '#0F2E28',
        shadowOffset: { width: 0, height: 1 },
        shadowOpacity: 0.04,
        shadowRadius: 4,
      },
    }),
  },
  cardAccentBar: {
    width: 4,
    alignSelf: 'stretch',
  },
  cardBody: {
    flex: 1,
    minWidth: 0,
    paddingHorizontal: 14,
    paddingVertical: 14,
    gap: 10,
  },
  ticketTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
  },
  refBadge: {
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 8,
    paddingVertical: 3.5,
    borderRadius: 6,
  },
  refText: {
    fontSize: 11.5,
    fontFamily: Platform.select({ ios: 'Courier', android: 'monospace', default: 'monospace' }),
    fontWeight: '700',
    color: '#0F2E28',
  },
  statusPill: {
    paddingHorizontal: 9,
    paddingVertical: 3.5,
    borderRadius: Radius.full,
    borderWidth: 1,
  },
  statusPillText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  ticketContentGroup: {
    gap: 4,
  },
  ticketSubject: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0F2E28',
    lineHeight: 20,
  },
  ticketDescriptionSnippet: {
    fontSize: 13,
    color: '#475569',
    lineHeight: 18,
  },
  ticketTagsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
  },
  categoryPill: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  categoryPillText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#475569',
  },
  originBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
    maxWidth: '100%',
  },
  originBadgeClub: {
    backgroundColor: '#ECFDF5',
    borderColor: '#A7F3D0',
  },
  originBadgePlayer: {
    backgroundColor: '#EFF6FF',
    borderColor: '#BFDBFE',
  },
  originBadgeText: {
    fontSize: 11,
    fontWeight: '600',
    flexShrink: 1,
  },
  originBadgeTextClub: {
    color: '#065F46',
  },
  originBadgeTextPlayer: {
    color: '#1E40AF',
  },
  cardDivider: {
    height: 1,
    backgroundColor: '#F1F5F9',
  },
  ticketCardFooter: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  ticketCardFooterStacked: {
    flexDirection: 'column',
    alignItems: 'stretch',
    gap: 10,
  },
  footerActionRowMobile: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
  },
  ticketMetaColumn: {
    flex: 1,
    minWidth: 165,
    gap: 4,
  },
  metaSubRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
  },
  metaItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minWidth: 0,
    flexShrink: 1,
  },
  metaTextPrimary: {
    fontSize: 12.5,
    fontWeight: '600',
    color: '#334155',
    flexShrink: 1,
  },
  metaText: {
    fontSize: 12,
    color: '#64748B',
    flexShrink: 1,
  },
  metaDot: {
    width: 3,
    height: 3,
    borderRadius: 1.5,
    backgroundColor: '#CBD5E1',
  },

  // ─── Pagination Footer ─────────────────────────────────────────────────────
  paginationFooter: {
    marginTop: 4,
    paddingVertical: 12,
    alignItems: 'center',
    gap: 10,
  },
  paginationRangeText: {
    fontSize: 12.5,
    color: '#64748B',
    fontWeight: '500',
  },
  paginationControlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  pageBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  pageBtnDisabled: {
    backgroundColor: '#F8FAFC',
    borderColor: '#F1F5F9',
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
    fontWeight: '700',
    color: '#334155',
  },

  // ─── Modal Styles ──────────────────────────────────────────────────────────
  detailLoadingOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: 'rgba(255, 255, 255, 0.55)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.65)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 14,
  },
  modalContainer: {
    width: '100%',
    maxWidth: 720,
    maxHeight: '90%',
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.15,
    shadowRadius: 16,
    elevation: 10,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    padding: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
    backgroundColor: '#F8FAF9',
  },
  modalHeaderInfo: {
    flex: 1,
    minWidth: 0,
    marginRight: 12,
  },
  modalRefRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 8,
    flexWrap: 'wrap',
  },
  modalSubject: {
    fontSize: 17,
    fontWeight: '700',
    color: '#0F2E28',
  },
  modalCloseBtn: {
    padding: 6,
    borderRadius: Radius.full,
    backgroundColor: '#E2E8F0',
  },
  modalAlertSuccess: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#E6F4EA',
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  modalAlertText: {
    color: '#15803D',
    fontSize: 12.5,
    fontWeight: '600',
    flex: 1,
  },
  modalScroll: {
    padding: 16,
  },
  modalMetaGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
    backgroundColor: '#F8FAF9',
    padding: 12,
    borderRadius: 12,
    marginBottom: 16,
  },
  modalMetaCol: {
    flexBasis: '46%',
    flexGrow: 1,
    minWidth: 120,
  },
  modalMetaHeader: {
    fontSize: 10.5,
    fontWeight: '700',
    color: '#64748B',
    marginBottom: 2,
  },
  modalMetaValue: {
    fontSize: 13,
    fontWeight: '600',
    color: '#0F2E28',
  },
  modalMetaSub: {
    fontSize: 11.5,
    color: '#64748B',
  },
  toolbarCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    padding: 12,
    marginBottom: 16,
  },
  toolbarSection: {
    gap: 6,
  },
  toolbarLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: '#64748B',
  },
  toolbarPills: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  toolbarPill: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 7,
    backgroundColor: '#F1F5F9',
  },
  toolbarPillActive: {
    backgroundColor: '#15803D',
  },
  toolbarPillText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: '#475569',
  },
  toolbarPillTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  threadSection: {
    marginBottom: 16,
  },
  threadSectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 10,
  },
  threadTitle: {
    fontSize: 13.5,
    fontWeight: '700',
    color: '#0F2E28',
  },
  messagesTimeline: {
    gap: 10,
  },
  messageBubble: {
    padding: 12,
    borderRadius: 10,
    borderWidth: 1,
  },
  messageBubbleAdmin: {
    backgroundColor: '#F0FDF4',
    borderColor: '#BBF7D0',
    alignSelf: 'flex-end',
    width: '92%',
  },
  messageBubbleRequester: {
    backgroundColor: '#F8FAFC',
    borderColor: '#E2E8F0',
    alignSelf: 'flex-start',
    width: '92%',
  },
  messageBubbleHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 6,
  },
  senderInfo: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  roleTag: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  roleTagAdmin: {
    backgroundColor: '#DCFCE7',
  },
  roleTagRequester: {
    backgroundColor: '#E0F2FE',
  },
  roleTagText: {
    fontSize: 10,
    fontWeight: '700',
  },
  roleTagTextAdmin: {
    color: '#15803D',
  },
  roleTagTextRequester: {
    color: '#0284C7',
  },
  senderNameText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#0F2E28',
  },
  messageTimestamp: {
    fontSize: 11,
    color: '#94A3B8',
  },
  messageBodyText: {
    fontSize: 13,
    color: '#1E293B',
    lineHeight: 18,
  },
  replyComposerCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    padding: 14,
    marginBottom: 16,
  },
  replyComposerTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0F2E28',
  },
  replyComposerSubtitle: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
    marginBottom: 10,
  },
  modalAlertError: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#FEF2F2',
    padding: 8,
    borderRadius: 6,
    marginBottom: 8,
  },
  modalAlertErrorText: {
    fontSize: 12,
    color: '#DC2626',
  },
  replyTextInput: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 8,
    padding: 10,
    fontSize: 13,
    color: '#0F2E28',
    minHeight: 80,
    textAlignVertical: 'top',
  },
  replyActionsRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    marginTop: 10,
  },
  closedNoticeCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#F1F5F9',
    padding: 14,
    borderRadius: 10,
    marginBottom: 16,
  },
  closedNoticeText: {
    fontSize: 12.5,
    color: '#64748B',
    flex: 1,
  },
});
