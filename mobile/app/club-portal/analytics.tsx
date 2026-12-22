/**
 * Aught2 Pickleball — Club Analytics & Operational Reports
 *
 * SaaS-grade operational intelligence dashboard for club owners & managers:
 *   - Simplified Top Summary Card: compact club identity, manual refresh, CSV export.
 *   - Compact Reporting Period Selector: dropdown picker with subtle secondary date context.
 *   - Zero UI Clutter & No Repeated Metrics across Overview, Bookings, Members, Competitions, Finance.
 *   - Collision-Free Court Capacity & Utilization Card: responsive badge layout & accurate progress bar.
 *   - Honest Chart Visualizations: zero-state baseline indicators without tall misleading empty bars.
 *   - Resilient Multi-Source Fallbacks: graceful data binding if sub-endpoints experience transient errors.
 *   - Clean Green/Mint SaaS Aesthetic: cohesive cards, crisp typography, responsive 2-column mobile layout.
 */

import React, { useMemo, useState } from 'react';
import {
  Alert,
  DimensionValue,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Activity,
  AlertCircle,
  BarChart2,
  Building2,
  Calendar,
  CalendarCheck,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  CreditCard,
  DollarSign,
  Download,
  GraduationCap,
  Layers,
  LayoutDashboard,
  RotateCw,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trophy,
  Users,
  Wallet,
  XCircle,
} from 'lucide-react-native';

import {
  AppText,
  Badge,
  Button,
  Card,
  DateRangePickerInput,
  ErrorState,
  LoadingState,
  ModalSheet,
  PortalSectionHeader,
  SECTION_HEADER_CONTENT_GAP,
  Screen,
} from '@/components';
import {
  useActiveClub,
  useBookingsReport,
  useClubAnalyticsSummary,
  useCompetitionsReport,
  useMembershipsReport,
  usePaymentsReport,
  usePermission,
} from '@/hooks';
import { analyticsApi } from '@/services/api';
import { Colors, Radius, Shadows, Spacing, Typography } from '@/theme';
import { formatCurrency, formatDuration } from '@/utils';
import type {
  AnalyticsQueryFilters,
  CourtUtilizationItem,
  DailyBookingTrend,
  DailyRevenueTrend,
  PaymentMethodBreakdown,
  PlanEnrollmentItem,
} from '@/types';

type PresetType = '7d' | '30d' | '90d' | 'custom';
type TabType = 'overview' | 'bookings' | 'memberships' | 'competitions' | 'payments';

interface TabItem {
  key: TabType;
  label: string;
  icon: React.ComponentType<{ size: number; color: string; strokeWidth?: number }>;
}

const PRESET_OPTIONS: { id: PresetType; label: string; desc: string }[] = [
  { id: '7d', label: 'Last 7 Days', desc: 'Recent 7-day operational window' },
  { id: '30d', label: 'Last 30 Days', desc: 'Standard 30-day reporting cycle' },
  { id: '90d', label: 'Last 90 Days', desc: 'Quarterly operational overview' },
  { id: 'custom', label: 'Custom Date Range', desc: 'Specify exact start and end dates' },
];

// ─────────────────────────────────────────────────────────────────────────────
// COMPONENT: STANDARDIZED KPI METRIC CARD
// ─────────────────────────────────────────────────────────────────────────────

interface AnalyticsKpiCardProps {
  label: string;
  value: string | number;
  badgeLabel?: string;
  badgeVariant?: 'success' | 'warning' | 'error' | 'info' | 'default';
  subText?: string;
  icon: React.ReactNode;
  iconBgColor: string;
  cardWidth?: DimensionValue;
}

function AnalyticsKpiCard({
  label,
  value,
  badgeLabel,
  badgeVariant = 'default',
  subText,
  icon,
  iconBgColor,
  cardWidth,
}: AnalyticsKpiCardProps) {
  return (
    <View style={[styles.kpiCard, cardWidth ? { width: cardWidth } : styles.kpiCardHalf]}>
      {/* Top Header: Icon + Restrained Badge */}
      <View style={styles.kpiTopRow}>
        <View style={[styles.kpiIconBox, { backgroundColor: iconBgColor }]}>
          {icon}
        </View>
        {badgeLabel ? (
          <Badge label={badgeLabel} variant={badgeVariant} size="sm" />
        ) : null}
      </View>

      {/* Value & Label */}
      <View style={styles.kpiBody}>
        <AppText style={styles.kpiValueText} numberOfLines={1}>
          {value}
        </AppText>
        <AppText style={styles.kpiLabelText}>
          {label}
        </AppText>
      </View>

      {/* Supporting Subtext */}
      {subText ? (
        <View style={styles.kpiFooter}>
          <AppText style={styles.kpiSubText}>
            {subText}
          </AppText>
        </View>
      ) : null}
    </View>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// COMPONENT: DAILY BOOKINGS BAR CHART (No Duplicate Ribbons, Honest Zero-State)
// ─────────────────────────────────────────────────────────────────────────────

const MONTH_SHORT_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAY_SHORT_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function formatChartDayDate(isoDate: string): string {
  try {
    const parts = isoDate.slice(0, 10).split('-').map(Number);
    if (parts.length === 3 && !parts.some(isNaN)) {
      const monthLabel = MONTH_SHORT_NAMES[parts[1] - 1] || '';
      return `${parts[2]} ${monthLabel}`;
    }
    return isoDate.length >= 10 ? isoDate.slice(5) : isoDate;
  } catch {
    return isoDate;
  }
}

function buildFallbackDailyDays(count = 7): DailyBookingTrend[] {
  const result: DailyBookingTrend[] = [];
  const today = new Date();
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(today.getDate() - i);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    result.push({
      date: `${yyyy}-${mm}-${dd}`,
      day_name: DAY_SHORT_NAMES[d.getDay()],
      count: 0,
      booked_minutes: 0,
    });
  }
  return result;
}

const ZERO_SILHOUETTE_HEIGHTS = [18, 28, 42, 28, 60, 28, 16];

interface DailyBookingsChartProps {
  dailyData: DailyBookingTrend[];
  title?: string;
  subtitle?: string;
}

function DailyBookingsChart({
  dailyData,
  title = 'Daily Bookings',
  subtitle,
}: DailyBookingsChartProps) {
  const chartItems = useMemo(() => {
    const sliced = dailyData.slice(-7);
    return sliced.length > 0 ? sliced : buildFallbackDailyDays(7);
  }, [dailyData]);

  const { maxCount, isAllZero } = useMemo(() => {
    if (!chartItems.length) {
      return { maxCount: 0, isAllZero: true };
    }
    const counts = chartItems.map((d) => Number(d.count) || 0);
    const sum = counts.reduce((acc, curr) => acc + curr, 0);
    const max = Math.max(...counts, 0);
    return { maxCount: max, isAllZero: sum === 0 };
  }, [chartItems]);

  return (
    <Card style={styles.chartCard}>
      {/* Chart Header */}
      <View style={styles.overviewCardHeader}>
        <View style={styles.chartIconWrap}>
          <BarChart2 size={15} color={Colors.brand.primary} />
        </View>
        <View>
          <AppText style={styles.chartHeading}>{title}</AppText>
          {subtitle ? <AppText style={styles.chartSubheading}>{subtitle}</AppText> : null}
        </View>
      </View>

      {isAllZero ? (
        <View style={styles.chartCleanWrap}>
          <View style={styles.zeroChartBarsArea}>
            <View style={styles.zeroChartBarsRow}>
              {chartItems.map((item, idx) => (
                <View key={item.date} style={styles.zeroChartBarSlot}>
                  <View
                    style={[
                      styles.zeroPlaceholderBar,
                      {
                        height:
                          ZERO_SILHOUETTE_HEIGHTS[idx % ZERO_SILHOUETTE_HEIGHTS.length],
                      },
                    ]}
                  />
                </View>
              ))}
            </View>
            <View style={styles.zeroChartOverlayLabelWrap} pointerEvents="none">
              <AppText style={styles.zeroChartOverlayText}>No bookings in this period</AppText>
            </View>
          </View>

          <View style={styles.chartBaseline} />

          <View style={styles.chartDaysFooter}>
            {chartItems.map((item) => (
              <View key={item.date} style={styles.chartDayCol}>
                <AppText style={styles.barDayLabel}>{item.day_name.slice(0, 3)}</AppText>
                <AppText style={styles.barDateLabel}>{formatChartDayDate(item.date)}</AppText>
              </View>
            ))}
          </View>
        </View>
      ) : (
        <View style={styles.chartCleanWrap}>
          <View style={styles.activeBarsArea}>
            {chartItems.map((item) => {
              const count = Number(item.count) || 0;
              const barH =
                count > 0 && maxCount > 0 ? Math.max(10, Math.round((count / maxCount) * 72)) : 3;
              const isPeak = count === maxCount && count > 0;

              return (
                <View key={item.date} style={styles.zeroChartBarSlot}>
                  <AppText style={[styles.barCountTag, isPeak && styles.barCountTagPeak]}>
                    {count > 0 ? count : ''}
                  </AppText>
                  <View
                    style={[
                      styles.activeBarFill,
                      { height: barH },
                      count === 0 && styles.activeBarEmptyTick,
                      isPeak && styles.barFillPeak,
                    ]}
                  />
                </View>
              );
            })}
          </View>

          <View style={styles.chartBaseline} />

          <View style={styles.chartDaysFooter}>
            {chartItems.map((item) => {
              const count = Number(item.count) || 0;
              const isPeak = count === maxCount && count > 0;
              return (
                <View key={item.date} style={styles.chartDayCol}>
                  <AppText style={[styles.barDayLabel, isPeak && styles.barDayLabelPeak]}>
                    {item.day_name.slice(0, 3)}
                  </AppText>
                  <AppText style={styles.barDateLabel}>{formatChartDayDate(item.date)}</AppText>
                </View>
              );
            })}
          </View>
        </View>
      )}
    </Card>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// COMPONENT: DAILY REVENUE BAR CHART
// ─────────────────────────────────────────────────────────────────────────────

interface DailyRevenueChartProps {
  dailyRevenue: DailyRevenueTrend[];
}

function DailyRevenueChart({ dailyRevenue }: DailyRevenueChartProps) {
  const chartItems = useMemo(() => dailyRevenue.slice(-7), [dailyRevenue]);

  const { maxAmount, totalRev, peakDay, isAllZero } = useMemo(() => {
    if (!chartItems.length) {
      return { maxAmount: 0, totalRev: 0, peakDay: null, isAllZero: true };
    }
    const amounts = chartItems.map((d) => parseFloat(d.amount) || 0);
    const sum = amounts.reduce((acc, curr) => acc + curr, 0);
    const max = Math.max(...amounts, 0);
    const peak = sum > 0
      ? chartItems.reduce(
          (prev, curr) => ((parseFloat(curr.amount) || 0) > (parseFloat(prev.amount) || 0) ? curr : prev),
          chartItems[0]
        )
      : null;
    return { maxAmount: max, totalRev: sum, peakDay: peak, isAllZero: sum === 0 };
  }, [chartItems]);

  const yAxisTicks = useMemo(() => {
    if (isAllZero || maxAmount <= 0) {
      return [0];
    }
    const mid = Math.round(maxAmount / 2);
    return [maxAmount, mid, 0];
  }, [maxAmount, isAllZero]);

  return (
    <Card style={styles.chartCard}>
      <View style={styles.chartHeader}>
        <View style={styles.chartTitleCol}>
          <View style={styles.chartTitleRow}>
            <View style={[styles.chartIconWrap, { backgroundColor: Colors.brand.primaryLight }]}>
              <DollarSign size={15} color={Colors.brand.primary} />
            </View>
            <AppText style={styles.chartHeading}>Daily Revenue Trend</AppText>
          </View>
          <AppText style={styles.chartSubheading}>Settled daily transaction volume</AppText>
        </View>
        {totalRev > 0 && (
          <View style={styles.peakBadge}>
            <AppText style={styles.peakBadgeText}>{formatCurrency(totalRev)}</AppText>
          </View>
        )}
      </View>

      {isAllZero ? (
        <View style={styles.chartZeroStateWrap}>
          <View style={styles.chartZeroBanner}>
            <CreditCard size={14} color={Colors.text.secondary} />
            <AppText style={styles.chartZeroBannerText}>
              No revenue recorded during this period
            </AppText>
          </View>
          {chartItems.length > 0 ? (
            <View style={styles.chartZeroDaysGrid}>
              {chartItems.map((item) => (
                <View key={item.date} style={styles.zeroDayCol}>
                  <AppText style={styles.zeroDayCount}>$0</AppText>
                  <View style={styles.zeroDayBaselineDot} />
                  <AppText style={styles.barDayLabel}>
                    {item.date.length >= 10 ? item.date.slice(5) : item.date}
                  </AppText>
                  <AppText style={styles.barDateLabel}>0 txns</AppText>
                </View>
              ))}
            </View>
          ) : null}
        </View>
      ) : (
        <View style={styles.chartViewport}>
          <View style={styles.chartGridLines}>
            {yAxisTicks.map((tick, idx) => (
              <View key={idx} style={styles.chartGridLine}>
                <AppText style={styles.gridLineLabel}>
                  {tick > 0 ? formatCurrency(tick).replace('.00', '') : '$0'}
                </AppText>
                <View style={tick === 0 ? styles.gridLineSolid : styles.gridLineDotted} />
              </View>
            ))}
          </View>

          <View style={styles.barsContainer}>
            {chartItems.map((item) => {
              const amountNum = parseFloat(item.amount) || 0;
              const heightPercent = amountNum > 0 && maxAmount > 0
                ? Math.max(12, Math.round((amountNum / maxAmount) * 100))
                : 0;
              const isPeak = item === peakDay && amountNum > 0;
              const shortDate = item.date.length >= 10 ? item.date.slice(5) : item.date;

              return (
                <View key={item.date} style={styles.barCol}>
                  <AppText style={[styles.barCountTag, isPeak && styles.barCountTagPeak]}>
                    {amountNum > 0 ? `$${Math.round(amountNum)}` : '$0'}
                  </AppText>
                  <View style={styles.barTrack}>
                    {heightPercent > 0 ? (
                      <View
                        style={[
                          styles.barFill,
                          { height: `${heightPercent}%`, backgroundColor: isPeak ? Colors.brand.primary : '#2E8069' },
                        ]}
                      />
                    ) : (
                      <View style={styles.barZeroTick} />
                    )}
                  </View>
                  <AppText style={styles.barDayLabel}>{shortDate}</AppText>
                  <AppText style={styles.barDateLabel}>{item.succeeded_count} txns</AppText>
                </View>
              );
            })}
          </View>
        </View>
      )}
    </Card>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// MAIN SCREEN COMPONENT
// ─────────────────────────────────────────────────────────────────────────────

export default function AnalyticsScreen() {
  const { clubId, clubName } = useActiveClub();
  const { canManageReports, canManagePayments } = usePermission();
  const { width: windowWidth } = useWindowDimensions();
  const insets = useSafeAreaInsets();

  const isDesktop = windowWidth >= 768;
  const isSmallPhone = windowWidth <= 340;
  const isNarrowPhone = windowWidth < 360;

  const [preset, setPreset] = useState<PresetType>('30d');
  const [activeTab, setActiveTab] = useState<TabType>('overview');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');
  const [isExportModalVisible, setIsExportModalVisible] = useState(false);
  const [isCustomDateModalVisible, setIsCustomDateModalVisible] = useState(false);
  const [isPeriodPickerVisible, setIsPeriodPickerVisible] = useState(false);
  const [isFilterModalVisible, setIsFilterModalVisible] = useState(false);
  const [exportLoading, setExportLoading] = useState(false);

  const filters = useMemo<AnalyticsQueryFilters>(() => {
    if (preset === 'custom' && customStart && customEnd) {
      return { preset: 'custom', start_date: customStart, end_date: customEnd };
    }
    return { preset };
  }, [preset, customStart, customEnd]);

  // TanStack Query Hooks
  const summaryQuery = useClubAnalyticsSummary(clubId, filters, canManageReports);
  const bookingsQuery = useBookingsReport(
    clubId,
    filters,
    canManageReports && activeTab === 'bookings'
  );
  const membershipsQuery = useMembershipsReport(
    clubId,
    filters,
    canManageReports && activeTab === 'memberships'
  );
  const competitionsQuery = useCompetitionsReport(
    clubId,
    filters,
    canManageReports && activeTab === 'competitions'
  );
  const paymentsQuery = usePaymentsReport(
    clubId,
    filters,
    canManageReports && canManagePayments && activeTab === 'payments'
  );

  const isRefreshing =
    summaryQuery.isRefetching ||
    bookingsQuery.isRefetching ||
    membershipsQuery.isRefetching ||
    competitionsQuery.isRefetching ||
    paymentsQuery.isRefetching;

  const handleRefresh = async () => {
    try {
      if (activeTab === 'bookings') await bookingsQuery.refetch();
      else if (activeTab === 'memberships') await membershipsQuery.refetch();
      else if (activeTab === 'competitions') await competitionsQuery.refetch();
      else if (activeTab === 'payments') await paymentsQuery.refetch();
      await summaryQuery.refetch();
    } catch {
      // Ignored: Query error state will display error card
    }
  };

  const handleExport = async (type: 'bookings' | 'memberships' | 'payments') => {
    if (!clubId) return;
    setExportLoading(true);
    try {
      const csvData = await analyticsApi.exportCsv(clubId, type, filters);

      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        const blob = new Blob([csvData], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.setAttribute('href', url);
        link.setAttribute('download', `${type}_export_${filters.preset || 'report'}.csv`);
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
      } else {
        Alert.alert('Export Ready', `Generated ${type} CSV (${csvData.length} bytes).`);
      }
      setIsExportModalVisible(false);
    } catch {
      Alert.alert('Export Failed', 'Unable to generate CSV report. Please try again.');
    } finally {
      setExportLoading(false);
    }
  };

  const tabs = useMemo<TabItem[]>(() => {
    const list: TabItem[] = [
      { key: 'overview', label: 'Overview', icon: LayoutDashboard },
      { key: 'bookings', label: 'Bookings', icon: CalendarCheck },
      { key: 'memberships', label: 'Members', icon: Users },
      { key: 'competitions', label: 'Competitions', icon: Trophy },
    ];
    if (canManagePayments) {
      list.push({ key: 'payments', label: 'Finance', icon: DollarSign });
    }
    return list;
  }, [canManagePayments]);

  const handleTabSelect = (tabKey: TabType) => {
    setActiveTab(tabKey);
  };

  const presetDisplayLabel = useMemo(() => {
    switch (preset) {
      case '7d':
        return 'Last 7 Days';
      case '30d':
        return 'Last 30 Days';
      case '90d':
        return 'Last 90 Days';
      case 'custom':
        return customStart && customEnd ? `${customStart} – ${customEnd}` : 'Custom Range';
    }
  }, [preset, customStart, customEnd]);

  const formattedDateRangeText = useMemo(() => {
    if (summaryQuery.data?.period) {
      const p = summaryQuery.data.period;
      const tz = p.timezone || 'UTC';
      return `${p.start_date} → ${p.end_date} · ${tz}`;
    }
    return '';
  }, [summaryQuery.data?.period]);

  const kpiCardWidth = useMemo<DimensionValue>(() => {
    if (isDesktop) return '23.5%';
    if (isSmallPhone) return '100%';
    const availableWidth = windowWidth - Spacing.md * 2 - Spacing.sm;
    return Math.floor(availableWidth / 2);
  }, [isDesktop, isSmallPhone, windowWidth]);

  const summary = summaryQuery.data;

  // Resilient Competitions Data binding (uses summary if sub-endpoint query encounters delay/error)
  const competitionsData = useMemo(() => {
    if (competitionsQuery.data) {
      return {
        competitions: competitionsQuery.data.competitions,
        community: competitionsQuery.data.community,
      };
    }
    if (summary) {
      return {
        competitions: summary.competitions,
        community: summary.community,
      };
    }
    return null;
  }, [competitionsQuery.data, summary]);

  if (!canManageReports) {
    return (
      <Screen testID="analytics-screen" style={styles.container}>
        <PortalSectionHeader title="Analytics & Reports" />
        <View style={styles.restrictedContainer}>
          <ShieldCheck size={48} color={Colors.text.tertiary} />
          <AppText style={styles.restrictedTitle}>Access Restricted</AppText>
          <AppText style={styles.restrictedDesc}>
            You do not have permission to view club analytics and reports.
          </AppText>
        </View>
      </Screen>
    );
  }

  return (
    <Screen testID="analytics-screen" style={styles.container}>
      <PortalSectionHeader title="Analytics & Reports" />

      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: Math.max(insets.bottom + 68, 96) },
        ]}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={handleRefresh}
            colors={[Colors.brand.primary]}
            tintColor={Colors.brand.primary}
          />
        }
      >
        {/* ─── 1. SIMPLIFIED TOP SUMMARY CARD (Compact, No Redundant Pills) ─── */}
        <View style={styles.summaryCard}>
          <View style={styles.summaryContentRow}>
            <View style={styles.summaryIdentityGroup}>
              <View style={styles.clubIconSquircle}>
                <Building2 size={19} color={Colors.brand.primary} strokeWidth={2.2} />
              </View>
              <View style={styles.summaryTextCol}>
                <AppText style={styles.summaryClubName} numberOfLines={1}>
                  {clubName || 'Pickleball Club'}
                </AppText>
              </View>
            </View>

            <View style={styles.summaryActionsRow}>
              <TouchableOpacity
                style={styles.refreshIconButton}
                onPress={handleRefresh}
                disabled={isRefreshing}
                activeOpacity={0.7}
                accessibilityLabel="Refresh operational analytics"
                accessibilityRole="button"
              >
                <RotateCw
                  size={14}
                  color={Colors.brand.primary}
                  strokeWidth={2.2}
                />
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.exportButton}
                onPress={() => setIsExportModalVisible(true)}
                activeOpacity={0.75}
                accessibilityLabel="Export report data as CSV"
                accessibilityRole="button"
              >
                <Download size={13} color={Colors.brand.primary} strokeWidth={2.2} />
                <AppText style={styles.exportButtonText}>Export CSV</AppText>
              </TouchableOpacity>
            </View>
          </View>
        </View>

        {/* ─── 2. REPORTING PERIOD & FILTERS ROW ─── */}
        <View style={[styles.controlsRow, isNarrowPhone && styles.controlsRowNarrow]}>
          <TouchableOpacity
            style={[styles.periodSelectorButton, isNarrowPhone && styles.periodSelectorButtonNarrow]}
            onPress={() => setIsPeriodPickerVisible(true)}
            activeOpacity={0.75}
            accessibilityRole="button"
            accessibilityLabel={`Selected reporting period: ${presetDisplayLabel}. Tap to change.`}
          >
            <View style={styles.periodSelectorLeft}>
              <Calendar
                size={isNarrowPhone ? 14 : 15}
                color={Colors.text.primary}
                strokeWidth={2}
              />
              <AppText
                style={[styles.periodSelectorText, isNarrowPhone && styles.controlsTextNarrow]}
                numberOfLines={1}
              >
                {presetDisplayLabel}
              </AppText>
            </View>
            <ChevronDown
              size={isNarrowPhone ? 14 : 15}
              color={Colors.text.secondary}
              strokeWidth={2}
            />
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.filtersActionButton, isNarrowPhone && styles.filtersActionButtonNarrow]}
            onPress={() => setIsFilterModalVisible(true)}
            activeOpacity={0.75}
            accessibilityRole="button"
            accessibilityLabel="Open report filters"
          >
            <SlidersHorizontal
              size={isNarrowPhone ? 14 : 15}
              color={Colors.brand.primary}
              strokeWidth={2}
            />
            <AppText
              style={[styles.filtersActionText, isNarrowPhone && styles.controlsTextNarrow]}
              numberOfLines={1}
            >
              Filters
            </AppText>
          </TouchableOpacity>
        </View>

        {activeTab !== 'overview' ? (
          <TouchableOpacity
            style={styles.activeSectionBanner}
            onPress={() => setActiveTab('overview')}
            activeOpacity={0.75}
            accessibilityRole="button"
            accessibilityLabel="Back to Analytics Overview"
          >
            <AppText style={styles.activeSectionBannerText}>
              ← Overview · {tabs.find((t) => t.key === activeTab)?.label || activeTab}
            </AppText>
          </TouchableOpacity>
        ) : null}

        {/* ─── 3. MAIN ANALYTICS CONTENT AREA ─── */}
        {summaryQuery.isLoading && !summary ? (
          <View style={styles.loadingContainer}>
            <LoadingState message="Aggregating club operational analytics..." />
          </View>
        ) : summaryQuery.isError ? (
          <ErrorState
            message="Failed to load analytics data"
            onRetry={() => summaryQuery.refetch()}
          />
        ) : (
          <>
            {/* ══════════════════════════════════════════════════════════════════
                TAB 1: OVERVIEW (Clean Minimal SaaS Dashboard)
               ══════════════════════════════════════════════════════════════════ */}
            {activeTab === 'overview' && summary && (
              <View style={styles.tabContent}>
                {/* 4 Pastel Overview KPI Cards (2x2 Grid) */}
                <View style={styles.overviewKpiGrid}>
                  <View style={styles.overviewKpiRow}>
                    <View
                      style={[
                        styles.overviewPastelCard,
                        { backgroundColor: '#EDF9F1', borderColor: '#DDF2E4' },
                      ]}
                    >
                      <View style={[styles.overviewPastelIcon, { backgroundColor: '#DCFCE7' }]}>
                        <CalendarCheck size={17} color="#15803D" strokeWidth={2} />
                      </View>
                      <View style={styles.overviewPastelTextCol}>
                        <AppText style={styles.overviewPastelValue} numberOfLines={1}>
                          {summary.bookings.total_bookings}
                        </AppText>
                        <AppText style={styles.overviewPastelLabel}>Court Bookings</AppText>
                      </View>
                    </View>

                    <View
                      style={[
                        styles.overviewPastelCard,
                        { backgroundColor: '#EEF5FD', borderColor: '#DCE8F9' },
                      ]}
                    >
                      <View style={[styles.overviewPastelIcon, { backgroundColor: '#DBEAFE' }]}>
                        <Users size={17} color="#2563EB" strokeWidth={2} />
                      </View>
                      <View style={styles.overviewPastelTextCol}>
                        <AppText style={styles.overviewPastelValue} numberOfLines={1}>
                          {summary.memberships.active_count}
                        </AppText>
                        <AppText style={styles.overviewPastelLabel}>Active Players</AppText>
                      </View>
                    </View>
                  </View>

                  <View style={styles.overviewKpiRow}>
                    <View
                      style={[
                        styles.overviewPastelCard,
                        { backgroundColor: '#FEF8EA', borderColor: '#FBECCF' },
                      ]}
                    >
                      <View style={[styles.overviewPastelIcon, { backgroundColor: '#FEF3C7' }]}>
                        <Trophy size={17} color="#D97706" strokeWidth={2} />
                      </View>
                      <View style={styles.overviewPastelTextCol}>
                        <AppText style={styles.overviewPastelValue} numberOfLines={1}>
                          {summary.competitions.total_tournaments + summary.competitions.total_leagues}
                        </AppText>
                        <AppText style={styles.overviewPastelLabel}>Competitions</AppText>
                      </View>
                    </View>

                    {canManagePayments && summary.payments ? (
                      <View
                        style={[
                          styles.overviewPastelCard,
                          { backgroundColor: '#EDF9F1', borderColor: '#DDF2E4' },
                        ]}
                      >
                        <View style={[styles.overviewPastelIcon, { backgroundColor: '#DCFCE7' }]}>
                          <DollarSign size={17} color="#15803D" strokeWidth={2} />
                        </View>
                        <View style={styles.overviewPastelTextCol}>
                          <AppText style={styles.overviewPastelValue} numberOfLines={1}>
                            {formatCurrency(summary.payments.total_collected_amount)}
                          </AppText>
                          <AppText style={styles.overviewPastelLabel}>Revenue</AppText>
                        </View>
                      </View>
                    ) : (
                      <View
                        style={[
                          styles.overviewPastelCard,
                          { backgroundColor: '#EDF9F1', borderColor: '#DDF2E4' },
                        ]}
                      >
                        <View style={[styles.overviewPastelIcon, { backgroundColor: '#DCFCE7' }]}>
                          <Sparkles size={17} color="#15803D" strokeWidth={2} />
                        </View>
                        <View style={styles.overviewPastelTextCol}>
                          <AppText style={styles.overviewPastelValue} numberOfLines={1}>
                            {summary.community.total_events + summary.community.total_lessons}
                          </AppText>
                          <AppText style={styles.overviewPastelLabel}>Programs</AppText>
                        </View>
                      </View>
                    )}
                  </View>
                </View>

                {/* Daily Bookings Card */}
                <DailyBookingsChart dailyData={summary.daily_bookings} />

                {/* Court Utilization Card */}
                <Card style={styles.sectionCard}>
                  <View style={styles.overviewCardHeader}>
                    <View style={styles.chartIconWrap}>
                      <Activity size={15} color={Colors.brand.primary} strokeWidth={2} />
                    </View>
                    <AppText style={styles.cardTitle}>Court Utilization</AppText>
                  </View>

                  <View style={styles.cleanMetricsStrip}>
                    <View style={styles.metricStatBox}>
                      <AppText style={styles.cleanMetricStatValue}>
                        {summary.bookings.active_courts_count}
                      </AppText>
                      <AppText style={styles.cleanMetricStatLabel}>Active Courts</AppText>
                    </View>
                    <View style={styles.cleanMetricDivider} />
                    <View style={styles.metricStatBox}>
                      <AppText style={styles.cleanMetricStatValue}>
                        {(summary.bookings.total_booked_minutes / 60).toFixed(1)} hrs
                      </AppText>
                      <AppText style={styles.cleanMetricStatLabel}>Booked Time</AppText>
                    </View>
                    <View style={styles.cleanMetricDivider} />
                    <View style={styles.metricStatBox}>
                      <AppText style={styles.cleanMetricStatValue}>
                        {summary.bookings.cancellation_rate}%
                      </AppText>
                      <AppText style={styles.cleanMetricStatLabel}>Cancellation</AppText>
                    </View>
                  </View>
                </Card>

                {/* Community Reach Card */}
                <Card style={styles.sectionCard}>
                  <View style={styles.overviewCardHeader}>
                    <View style={styles.chartIconWrap}>
                      <GraduationCap size={15} color={Colors.brand.primary} strokeWidth={2} />
                    </View>
                    <AppText style={styles.cardTitle}>Community Reach</AppText>
                  </View>

                  <View style={styles.cleanMetricsStrip}>
                    <View style={styles.metricStatBox}>
                      <AppText style={styles.cleanMetricStatValue}>
                        {summary.community.total_events}
                      </AppText>
                      <AppText style={styles.cleanMetricStatLabel}>Events</AppText>
                    </View>
                    <View style={styles.cleanMetricDivider} />
                    <View style={styles.metricStatBox}>
                      <AppText style={styles.cleanMetricStatValue}>
                        {summary.community.total_lessons}
                      </AppText>
                      <AppText style={styles.cleanMetricStatLabel}>Lessons</AppText>
                    </View>
                    <View style={styles.cleanMetricDivider} />
                    <View style={styles.metricStatBox}>
                      <AppText style={styles.cleanMetricStatValue}>
                        {summary.community.total_event_registrations + summary.community.total_lesson_registrations}
                      </AppText>
                      <AppText style={styles.cleanMetricStatLabel}>Students</AppText>
                    </View>
                  </View>
                </Card>
              </View>
            )}

            {/* ══════════════════════════════════════════════════════════════════
                TAB 2: BOOKINGS (Performance, Court-by-Court & Trends)
               ══════════════════════════════════════════════════════════════════ */}
            {activeTab === 'bookings' && (
              <View style={styles.tabContent}>
                {bookingsQuery.isLoading ? (
                  <LoadingState message="Loading court booking reports..." />
                ) : bookingsQuery.isError ? (
                  <ErrorState
                    message="Failed to load bookings report"
                    onRetry={() => bookingsQuery.refetch()}
                  />
                ) : bookingsQuery.data ? (
                  <>
                    {/* Operational Booking Status KPIs */}
                    <View style={styles.kpiGrid}>
                      <AnalyticsKpiCard
                        cardWidth={kpiCardWidth}
                        icon={<CalendarDays size={17} color={Colors.brand.primary} strokeWidth={2} />}
                        iconBgColor={Colors.brand.primaryLight}
                        value={bookingsQuery.data.summary.total_bookings}
                        label="Total Bookings"
                        subText="All reservations in period"
                      />
                      <AnalyticsKpiCard
                        cardWidth={kpiCardWidth}
                        icon={<CheckCircle2 size={17} color={Colors.status.success} strokeWidth={2} />}
                        iconBgColor={Colors.status.successBg}
                        value={bookingsQuery.data.summary.confirmed_count}
                        label="Confirmed"
                        badgeLabel="Active"
                        badgeVariant="success"
                        subText="Scheduled reservations"
                      />
                      <AnalyticsKpiCard
                        cardWidth={kpiCardWidth}
                        icon={<Clock size={17} color={Colors.status.info} strokeWidth={2} />}
                        iconBgColor={Colors.status.infoBg}
                        value={bookingsQuery.data.summary.completed_count}
                        label="Completed"
                        subText="Successfully played"
                      />
                      <AnalyticsKpiCard
                        cardWidth={kpiCardWidth}
                        icon={<XCircle size={17} color={Colors.status.error} strokeWidth={2} />}
                        iconBgColor={Colors.status.errorBg}
                        value={bookingsQuery.data.summary.cancelled_count}
                        label="Cancelled"
                        badgeLabel={`${bookingsQuery.data.summary.cancellation_rate}%`}
                        badgeVariant="error"
                        subText="Cancelled reservations"
                      />
                    </View>

                    {/* Court-by-Court Utilization Breakdown */}
                    <Card style={styles.sectionCard}>
                      <View style={styles.sectionCardHeader}>
                        <View style={styles.sectionIconTitle}>
                          <Layers size={16} color={Colors.brand.primary} strokeWidth={2} />
                          <AppText style={styles.cardTitle}>Court-by-Court Utilization</AppText>
                        </View>
                        <Badge
                          label={`${bookingsQuery.data.summary.active_courts_count} Courts`}
                          variant="default"
                        />
                      </View>
                      <AppText style={styles.sectionSubtitle}>
                        Capacity utilization across individual club courts
                      </AppText>

                      {bookingsQuery.data.by_court.length === 0 ? (
                        <AppText style={styles.emptyInlineText}>
                          No active courts configured for this club.
                        </AppText>
                      ) : (
                        bookingsQuery.data.by_court.map((c: CourtUtilizationItem) => {
                          const isHighUtil = c.utilization_rate >= 60;
                          const isMedUtil = c.utilization_rate >= 30;
                          const utilRate = Math.min(100, Math.max(0, c.utilization_rate));

                          return (
                            <View key={c.court_id} style={styles.courtItemCard}>
                              <View style={styles.courtMetaRow}>
                                <View style={styles.courtIdentityGroup}>
                                  <AppText style={styles.courtNameText}>{c.court_name}</AppText>
                                  <AppText style={styles.courtSubtitleText}>
                                    {c.booking_count} {c.booking_count === 1 ? 'booking' : 'bookings'} •{' '}
                                    {c.booked_minutes > 0 ? formatDuration(c.booked_minutes) : '0 min'}
                                  </AppText>
                                </View>
                                <Badge
                                  label={`${utilRate}%`}
                                  variant={isHighUtil ? 'success' : isMedUtil ? 'info' : 'default'}
                                  size="sm"
                                />
                              </View>

                              <View style={styles.courtBarTrack}>
                                {utilRate > 0 ? (
                                  <View
                                    style={[
                                      styles.courtBarFill,
                                      {
                                        width: `${utilRate}%`,
                                        backgroundColor: isHighUtil
                                          ? Colors.status.success
                                          : isMedUtil
                                          ? Colors.brand.primary
                                          : '#9CA3AF',
                                      },
                                    ]}
                                  />
                                ) : null}
                              </View>
                            </View>
                          );
                        })
                      )}
                    </Card>

                    {/* Daily Bookings Trend Chart for Bookings Tab */}
                    {bookingsQuery.data.daily_trend && (
                      <DailyBookingsChart
                        dailyData={bookingsQuery.data.daily_trend}
                        title="Daily Booking Distribution"
                        subtitle="Detailed daily reservations breakdown"
                      />
                    )}
                  </>
                ) : null}
              </View>
            )}

            {/* ══════════════════════════════════════════════════════════════════
                TAB 3: MEMBERS (Roster, Standing & Plan Subscriptions)
               ══════════════════════════════════════════════════════════════════ */}
            {activeTab === 'memberships' && (
              <View style={styles.tabContent}>
                {membershipsQuery.isLoading ? (
                  <LoadingState message="Loading membership roster reports..." />
                ) : membershipsQuery.isError ? (
                  <ErrorState
                    message="Failed to load membership report"
                    onRetry={() => membershipsQuery.refetch()}
                  />
                ) : membershipsQuery.data ? (
                  <>
                    {/* Member Core KPIs (De-duplicated) */}
                    <View style={styles.kpiGrid}>
                      <AnalyticsKpiCard
                        cardWidth={kpiCardWidth}
                        icon={<Users size={17} color={Colors.brand.primary} strokeWidth={2} />}
                        iconBgColor={Colors.brand.primaryLight}
                        value={membershipsQuery.data.summary.total_player_memberships}
                        label="Total Roster"
                        subText="All registered club members"
                      />
                      <AnalyticsKpiCard
                        cardWidth={kpiCardWidth}
                        icon={<CheckCircle2 size={17} color={Colors.status.success} strokeWidth={2} />}
                        iconBgColor={Colors.status.successBg}
                        value={membershipsQuery.data.summary.active_count}
                        label="Active Players"
                        badgeLabel="Active"
                        badgeVariant="success"
                        subText="In good standing"
                      />
                      <AnalyticsKpiCard
                        cardWidth={kpiCardWidth}
                        icon={<Sparkles size={17} color={Colors.brand.primary} strokeWidth={2} />}
                        iconBgColor={Colors.brand.primaryLight}
                        value={`+${membershipsQuery.data.summary.new_members_in_period}`}
                        label="New in Period"
                        badgeLabel="Growth"
                        badgeVariant="success"
                        subText="New member joins"
                      />
                      <AnalyticsKpiCard
                        cardWidth={kpiCardWidth}
                        icon={<AlertCircle size={17} color={Colors.status.warning} strokeWidth={2} />}
                        iconBgColor={Colors.status.warningBg}
                        value={membershipsQuery.data.summary.pending_requests_count}
                        label="Pending Review"
                        badgeLabel="Pending"
                        badgeVariant="warning"
                        subText="Membership applications"
                      />
                    </View>

                    {/* Member Standing & Retention Breakdown */}
                    <Card style={styles.sectionCard}>
                      <View style={styles.sectionCardHeader}>
                        <View style={styles.sectionIconTitle}>
                          <ShieldCheck size={16} color={Colors.brand.primary} strokeWidth={2} />
                          <AppText style={styles.cardTitle}>Member Standing & Retention</AppText>
                        </View>
                      </View>
                      <AppText style={styles.sectionSubtitle}>
                        Operational standing across active subscriptions and renewals
                      </AppText>

                      <View style={styles.metricStatsStrip}>
                        <View style={styles.metricStatBox}>
                          <AppText style={[styles.metricStatValue, { color: Colors.status.warning }]}>
                            {membershipsQuery.data.summary.suspended_count}
                          </AppText>
                          <AppText style={styles.metricStatLabel}>Suspended</AppText>
                        </View>
                        <View style={styles.metricStatDivider} />
                        <View style={styles.metricStatBox}>
                          <AppText style={[styles.metricStatValue, { color: Colors.text.tertiary }]}>
                            {membershipsQuery.data.summary.expired_count}
                          </AppText>
                          <AppText style={styles.metricStatLabel}>Expired</AppText>
                        </View>
                        <View style={styles.metricStatDivider} />
                        <View style={styles.metricStatBox}>
                          <AppText style={[styles.metricStatValue, { color: Colors.status.success }]}>
                            {membershipsQuery.data.summary.active_subscriptions_count}
                          </AppText>
                          <AppText style={styles.metricStatLabel}>Paid Subscriptions</AppText>
                        </View>
                      </View>
                    </Card>

                    {/* Membership Plan Subscriptions */}
                    <Card style={styles.sectionCard}>
                      <View style={styles.sectionCardHeader}>
                        <View style={styles.sectionIconTitle}>
                          <Wallet size={16} color={Colors.brand.primary} strokeWidth={2} />
                          <AppText style={styles.cardTitle}>Membership Plans</AppText>
                        </View>
                      </View>
                      <AppText style={styles.sectionSubtitle}>
                        Active member subscriptions categorized by membership plan
                      </AppText>

                      {membershipsQuery.data.plan_enrollments.length === 0 ? (
                        <AppText style={styles.emptyInlineText}>
                          No membership plans created yet for this club.
                        </AppText>
                      ) : (
                        membershipsQuery.data.plan_enrollments.map((plan: PlanEnrollmentItem) => (
                          <View key={plan.plan_id} style={styles.planCard}>
                            <View style={styles.planCardHeader}>
                              <View style={styles.planInfoCol}>
                                <AppText style={styles.planNameText}>{plan.plan_name}</AppText>
                                <AppText style={styles.planPriceText}>
                                  {formatCurrency(plan.price, plan.currency || 'USD')} / period
                                </AppText>
                              </View>
                              <Badge
                                label={`${plan.active_subscribers} ${plan.active_subscribers === 1 ? 'Subscriber' : 'Subscribers'}`}
                                variant="success"
                                size="sm"
                              />
                            </View>
                          </View>
                        ))
                      )}
                    </Card>
                  </>
                ) : null}
              </View>
            )}

            {/* ══════════════════════════════════════════════════════════════════
                TAB 4: COMPETITIONS & COMMUNITY (Resilient Multi-Source Data)
               ══════════════════════════════════════════════════════════════════ */}
            {activeTab === 'competitions' && (
              <View style={styles.tabContent}>
                {competitionsQuery.isLoading && !competitionsData ? (
                  <LoadingState message="Loading tournament and league reports..." />
                ) : competitionsData ? (
                  <>
                    {/* 4 Competitive KPIs */}
                    <View style={styles.kpiGrid}>
                      <AnalyticsKpiCard
                        cardWidth={kpiCardWidth}
                        icon={<Trophy size={17} color={Colors.brand.primary} strokeWidth={2} />}
                        iconBgColor={Colors.brand.primaryLight}
                        value={competitionsData.competitions.total_tournaments}
                        label="Total Tournaments"
                        subText={`${competitionsData.competitions.upcoming_tournaments} Upcoming • ${competitionsData.competitions.completed_tournaments} Completed`}
                      />
                      <AnalyticsKpiCard
                        cardWidth={kpiCardWidth}
                        icon={<Users size={17} color={Colors.status.success} strokeWidth={2} />}
                        iconBgColor={Colors.status.successBg}
                        value={competitionsData.competitions.total_tournament_registrations}
                        label="Tournament Players"
                        badgeLabel="Enrolled"
                        badgeVariant="success"
                        subText="Registered tournament participants"
                      />
                      <AnalyticsKpiCard
                        cardWidth={kpiCardWidth}
                        icon={<ShieldCheck size={17} color={Colors.status.warning} strokeWidth={2} />}
                        iconBgColor={Colors.status.warningBg}
                        value={competitionsData.competitions.total_leagues}
                        label="Club Leagues"
                        badgeLabel={`${competitionsData.competitions.active_leagues} Active`}
                        badgeVariant="warning"
                        subText="Organized league divisions"
                      />
                      <AnalyticsKpiCard
                        cardWidth={kpiCardWidth}
                        icon={<Layers size={17} color={Colors.status.info} strokeWidth={2} />}
                        iconBgColor={Colors.status.infoBg}
                        value={competitionsData.competitions.total_league_teams}
                        label="League Teams"
                        subText="Active competing teams"
                      />
                    </View>

                    {/* Consolidated Community & Coaching Reach Card */}
                    <Card style={styles.sectionCard}>
                      <View style={styles.sectionCardHeader}>
                        <View style={styles.sectionIconTitle}>
                          <GraduationCap size={16} color={Colors.brand.primary} strokeWidth={2} />
                          <AppText style={styles.cardTitle}>Community Events & Coaching</AppText>
                        </View>
                      </View>
                      <AppText style={styles.sectionSubtitle}>
                        Social clinics, beginner workshops, and private coaching
                      </AppText>

                      <View style={styles.metricStatsStrip}>
                        <View style={styles.metricStatBox}>
                          <AppText style={styles.metricStatValue}>
                            {competitionsData.community.total_events}
                          </AppText>
                          <AppText style={styles.metricStatLabel}>Events</AppText>
                        </View>
                        <View style={styles.metricStatDivider} />
                        <View style={styles.metricStatBox}>
                          <AppText style={styles.metricStatValue}>
                            {competitionsData.community.total_event_registrations}
                          </AppText>
                          <AppText style={styles.metricStatLabel}>Event Players</AppText>
                        </View>
                        <View style={styles.metricStatDivider} />
                        <View style={styles.metricStatBox}>
                          <AppText style={styles.metricStatValue}>
                            {competitionsData.community.total_lessons}
                          </AppText>
                          <AppText style={styles.metricStatLabel}>Lessons</AppText>
                        </View>
                        <View style={styles.metricStatDivider} />
                        <View style={styles.metricStatBox}>
                          <AppText style={styles.metricStatValue}>
                            {competitionsData.community.total_lesson_registrations}
                          </AppText>
                          <AppText style={styles.metricStatLabel}>Students</AppText>
                        </View>
                      </View>
                    </Card>
                  </>
                ) : (
                  <ErrorState
                    message="Failed to load competitions report"
                    onRetry={() => competitionsQuery.refetch()}
                  />
                )}
              </View>
            )}

            {/* ══════════════════════════════════════════════════════════════════
                TAB 5: FINANCE (De-duplicated & Honest Revenue Breakdown)
               ══════════════════════════════════════════════════════════════════ */}
            {activeTab === 'payments' && canManagePayments && (
              <View style={styles.tabContent}>
                {paymentsQuery.isLoading ? (
                  <LoadingState message="Loading financial transaction reports..." />
                ) : paymentsQuery.isError ? (
                  <ErrorState
                    message="Failed to load payments report"
                    onRetry={() => paymentsQuery.refetch()}
                  />
                ) : paymentsQuery.data ? (
                  <>
                    {/* 4 Crisp Financial KPIs without duplicate hero billboard */}
                    <View style={styles.kpiGrid}>
                      <AnalyticsKpiCard
                        cardWidth={kpiCardWidth}
                        icon={<CheckCircle2 size={17} color={Colors.status.success} strokeWidth={2} />}
                        iconBgColor={Colors.status.successBg}
                        value={formatCurrency(paymentsQuery.data.summary.total_collected_amount)}
                        label="Revenue Collected"
                        badgeLabel="Settled"
                        badgeVariant="success"
                        subText={`${paymentsQuery.data.summary.succeeded_count} settled transactions`}
                      />
                      <AnalyticsKpiCard
                        cardWidth={kpiCardWidth}
                        icon={<Clock size={17} color={Colors.status.warning} strokeWidth={2} />}
                        iconBgColor={Colors.status.warningBg}
                        value={formatCurrency(paymentsQuery.data.summary.pending_amount)}
                        label="Pending Settlement"
                        badgeLabel="Pending"
                        badgeVariant="warning"
                        subText={`${paymentsQuery.data.summary.pending_count} pending transactions`}
                      />
                      <AnalyticsKpiCard
                        cardWidth={kpiCardWidth}
                        icon={<XCircle size={17} color={Colors.status.error} strokeWidth={2} />}
                        iconBgColor={Colors.status.errorBg}
                        value={formatCurrency(
                          Number(paymentsQuery.data.summary.failed_amount) +
                            Number(paymentsQuery.data.summary.cancelled_amount)
                        )}
                        label="Failed / Cancelled"
                        badgeLabel="Failed"
                        badgeVariant="error"
                        subText={`${
                          paymentsQuery.data.summary.failed_count +
                          paymentsQuery.data.summary.cancelled_count
                        } failed transactions`}
                      />
                      <AnalyticsKpiCard
                        cardWidth={kpiCardWidth}
                        icon={<CreditCard size={17} color={Colors.brand.primary} strokeWidth={2} />}
                        iconBgColor={Colors.brand.primaryLight}
                        value={formatCurrency(paymentsQuery.data.summary.total_recorded_amount)}
                        label="Gross Recorded Volume"
                        subText={`${paymentsQuery.data.summary.total_recorded_count} total recorded`}
                      />
                    </View>

                    {/* Daily Revenue Trend Chart */}
                    {paymentsQuery.data.daily_trend && (
                      <DailyRevenueChart dailyRevenue={paymentsQuery.data.daily_trend} />
                    )}

                    {/* Payment Method Breakdown */}
                    <Card style={styles.sectionCard}>
                      <View style={styles.sectionCardHeader}>
                        <View style={styles.sectionIconTitle}>
                          <Wallet size={16} color={Colors.brand.primary} strokeWidth={2} />
                          <AppText style={styles.cardTitle}>Payment Method Breakdown</AppText>
                        </View>
                        <Badge
                          label={`${paymentsQuery.data.summary.by_method.length} Methods`}
                          variant="default"
                        />
                      </View>
                      <AppText style={styles.sectionSubtitle}>
                        Distribution of collected revenue by payment method
                      </AppText>

                      {paymentsQuery.data.summary.by_method.length === 0 ? (
                        <AppText style={styles.emptyInlineText}>
                          No transactions recorded for this period.
                        </AppText>
                      ) : (
                        paymentsQuery.data.summary.by_method.map((meth: PaymentMethodBreakdown) => {
                          const totalCollected =
                            Number(paymentsQuery.data.summary.total_collected_amount) || 1;
                          const methodAmount = Number(meth.amount) || 0;
                          const percent = Math.min(
                            100,
                            Math.round((methodAmount / totalCollected) * 100)
                          );

                          return (
                            <View key={meth.method} style={styles.methodCard}>
                              <View style={styles.methodTopRow}>
                                <View style={styles.methodIdentityRow}>
                                  <View style={styles.methodIconSquircle}>
                                    <CreditCard size={15} color={Colors.brand.primary} />
                                  </View>
                                  <View>
                                    <AppText style={styles.methodNameText}>
                                      {meth.method_label}
                                    </AppText>
                                    <AppText style={styles.methodCountText}>
                                      {meth.count} {meth.count === 1 ? 'transaction' : 'transactions'} ({percent}%)
                                    </AppText>
                                  </View>
                                </View>
                                <AppText style={styles.methodAmountText}>
                                  {formatCurrency(methodAmount)}
                                </AppText>
                              </View>

                              <View style={styles.methodBarTrack}>
                                {percent > 0 ? (
                                  <View
                                    style={[
                                      styles.methodBarFill,
                                      { width: `${percent}%` },
                                    ]}
                                  />
                                ) : null}
                              </View>
                            </View>
                          );
                        })
                      )}
                    </Card>
                  </>
                ) : null}
              </View>
            )}
          </>
        )}
      </ScrollView>

      {/* ─── COMPACT REPORTING PERIOD SELECTION MODAL SHEET ─── */}
      <ModalSheet
        visible={isPeriodPickerVisible}
        onClose={() => setIsPeriodPickerVisible(false)}
        title="Reporting Period"
      >
        <View style={styles.periodModalContent}>
          <AppText style={styles.periodModalDesc}>
            Select the operational time window to filter bookings, player rosters, and revenue records.
          </AppText>

          <View style={styles.presetOptionsList}>
            {PRESET_OPTIONS.map((opt) => {
              const isSelected = preset === opt.id;
              return (
                <TouchableOpacity
                  key={opt.id}
                  style={[styles.presetOptionCard, isSelected && styles.presetOptionCardSelected]}
                  onPress={() => {
                    if (opt.id === 'custom') {
                      setIsPeriodPickerVisible(false);
                      setIsCustomDateModalVisible(true);
                    } else {
                      setPreset(opt.id);
                      setIsPeriodPickerVisible(false);
                    }
                  }}
                  activeOpacity={0.75}
                  accessibilityRole="button"
                  accessibilityLabel={`Select ${opt.label}`}
                >
                  <View style={styles.presetOptionLeft}>
                    <View
                      style={[
                        styles.presetRadioCircle,
                        isSelected && styles.presetRadioCircleSelected,
                      ]}
                    >
                      {isSelected && <Check size={12} color={Colors.white} strokeWidth={3} />}
                    </View>
                    <View style={styles.presetOptionTextGroup}>
                      <AppText
                        style={[
                          styles.presetOptionLabel,
                          isSelected && styles.presetOptionLabelSelected,
                        ]}
                      >
                        {opt.label}
                      </AppText>
                      <AppText style={styles.presetOptionDesc}>{opt.desc}</AppText>
                    </View>
                  </View>

                  {isSelected && (
                    <Badge label="Active" variant="success" size="sm" />
                  )}
                </TouchableOpacity>
              );
            })}
          </View>
        </View>
      </ModalSheet>

      {/* ─── FILTERS MODAL SHEET ─── */}
      <ModalSheet
        visible={isFilterModalVisible}
        onClose={() => setIsFilterModalVisible(false)}
        title="Report Filters"
      >
        <View style={styles.periodModalContent}>
          {formattedDateRangeText ? (
            <AppText style={styles.periodModalDesc}>
              Active window: {formattedDateRangeText}
            </AppText>
          ) : null}

          <AppText style={styles.filterGroupHeading}>Report Section</AppText>
          <View style={styles.filterChipsGrid}>
            {tabs.map((tab) => {
              const isSelected = activeTab === tab.key;
              return (
                <TouchableOpacity
                  key={tab.key}
                  style={[styles.filterChipBtn, isSelected && styles.filterChipBtnActive]}
                  onPress={() => {
                    handleTabSelect(tab.key);
                    setIsFilterModalVisible(false);
                  }}
                  activeOpacity={0.75}
                >
                  <AppText
                    style={[styles.filterChipText, isSelected && styles.filterChipTextActive]}
                  >
                    {tab.label}
                  </AppText>
                </TouchableOpacity>
              );
            })}
          </View>

          <AppText style={[styles.filterGroupHeading, { marginTop: 8 }]}>Reporting Period</AppText>
          <View style={styles.filterChipsGrid}>
            {PRESET_OPTIONS.map((opt) => {
              const isSelected = preset === opt.id;
              return (
                <TouchableOpacity
                  key={opt.id}
                  style={[styles.filterChipBtn, isSelected && styles.filterChipBtnActive]}
                  onPress={() => {
                    if (opt.id === 'custom') {
                      setIsFilterModalVisible(false);
                      setIsCustomDateModalVisible(true);
                    } else {
                      setPreset(opt.id);
                      setIsFilterModalVisible(false);
                    }
                  }}
                  activeOpacity={0.75}
                >
                  <AppText
                    style={[styles.filterChipText, isSelected && styles.filterChipTextActive]}
                  >
                    {opt.label}
                  </AppText>
                </TouchableOpacity>
              );
            })}
          </View>

          <View style={styles.filterResetRow}>
            <Button
              label="Reset to Defaults"
              variant="outline"
              onPress={() => {
                setPreset('30d');
                handleTabSelect('overview');
                setIsFilterModalVisible(false);
              }}
            />
          </View>
        </View>
      </ModalSheet>

      {/* ─── EXPORT OPTIONS MODAL SHEET ─── */}
      <ModalSheet
        visible={isExportModalVisible}
        onClose={() => setIsExportModalVisible(false)}
        title="Export Operational Data"
      >
        <View style={styles.exportModalContent}>
          <AppText style={styles.exportModalDesc}>
            Export sanitized CSV data for the selected period ({presetDisplayLabel}). Data is formatted
            in the club's timezone and shielded against spreadsheet formula injection.
          </AppText>

          <Button
            label="Export Bookings (CSV)"
            variant="outline"
            style={styles.exportActionBtn}
            loading={exportLoading}
            onPress={() => handleExport('bookings')}
          />
          <Button
            label="Export Memberships (CSV)"
            variant="outline"
            style={styles.exportActionBtn}
            loading={exportLoading}
            onPress={() => handleExport('memberships')}
          />
          {canManagePayments && (
            <Button
              label="Export Financial Payments (CSV)"
              variant="outline"
              style={styles.exportActionBtn}
              loading={exportLoading}
              onPress={() => handleExport('payments')}
            />
          )}
        </View>
      </ModalSheet>

      {/* ─── CUSTOM DATE RANGE PICKER MODAL SHEET ─── */}
      <ModalSheet
        visible={isCustomDateModalVisible}
        onClose={() => setIsCustomDateModalVisible(false)}
        title="Custom Reporting Period"
      >
        <View style={styles.customDateModalContent}>
          <AppText style={styles.customDateModalDesc}>
            Specify an exact custom date range to filter booking schedules, roster analytics,
            and financial transactions.
          </AppText>

          <View style={styles.datePickerInputGroup}>
            <DateRangePickerInput
              startDate={customStart}
              endDate={customEnd}
              onStartDateChange={setCustomStart}
              onEndDateChange={setCustomEnd}
            />
          </View>

          <View style={styles.customDateActions}>
            <Button
              label="Cancel"
              variant="outline"
              style={styles.customModalBtn}
              onPress={() => setIsCustomDateModalVisible(false)}
            />
            <Button
              label="Apply Range"
              variant="primary"
              style={styles.customModalBtn}
              disabled={!customStart || !customEnd}
              onPress={() => {
                setPreset('custom');
                setIsCustomDateModalVisible(false);
              }}
            />
          </View>
        </View>
      </ModalSheet>
    </Screen>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// STYLESHEET
// ─────────────────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.background.primary,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: Spacing.md,
    paddingTop: SECTION_HEADER_CONTENT_GAP,
    gap: Spacing.md,
  },
  loadingContainer: {
    paddingVertical: Spacing.xl,
    alignItems: 'center',
  },
  restrictedContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: Spacing.xl,
    gap: Spacing.sm,
  },
  restrictedTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: Colors.text.primary,
  },
  restrictedDesc: {
    fontSize: 13,
    color: Colors.text.secondary,
    textAlign: 'center',
    lineHeight: 18,
  },

  // 1. Simplified Top Summary Card
  summaryCard: {
    backgroundColor: Colors.surface.default,
    borderRadius: Radius.lg,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    paddingVertical: 12,
    paddingHorizontal: 14,
    ...Shadows.sm,
  },
  summaryContentRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  summaryIdentityGroup: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  clubIconSquircle: {
    width: 38,
    height: 38,
    borderRadius: Radius.md,
    backgroundColor: Colors.brand.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  summaryTextCol: {
    flex: 1,
  },
  summaryClubName: {
    fontSize: 15.5,
    fontWeight: '700',
    color: Colors.text.primary,
    letterSpacing: -0.2,
  },
  summarySubtitle: {
    fontSize: 11,
    color: Colors.text.secondary,
    marginTop: 1,
  },
  summaryActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  refreshIconButton: {
    width: 34,
    height: 34,
    borderRadius: Radius.full,
    backgroundColor: Colors.background.primary,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  exportButton: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.brand.primaryLight,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: Radius.full,
    borderWidth: 1,
    borderColor: '#C3E7D2',
    gap: 5,
  },
  exportButtonText: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.brand.primary,
  },

  // 2. Reporting Period & Filters Row
  controlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    width: '100%',
    gap: 10,
  },
  controlsRowNarrow: {
    gap: 8,
  },
  periodSelectorButton: {
    flex: 7,
    minWidth: 0,
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: Colors.surface.default,
    borderRadius: Radius.lg,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    paddingHorizontal: 14,
    gap: 8,
  },
  periodSelectorButtonNarrow: {
    paddingHorizontal: 10,
    gap: 6,
  },
  periodSelectorLeft: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  periodSelectorText: {
    flex: 1,
    fontSize: 13.5,
    fontWeight: Typography.weight.medium,
    color: Colors.text.primary,
  },
  filtersActionButton: {
    flex: 3,
    minWidth: 96,
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.brand.primaryLight,
    borderRadius: Radius.lg,
    borderWidth: 1,
    borderColor: '#C3E7D2',
    paddingHorizontal: 12,
    gap: 6,
  },
  filtersActionButtonNarrow: {
    minWidth: 84,
    paddingHorizontal: 8,
    gap: 5,
  },
  filtersActionText: {
    fontSize: 13.5,
    fontWeight: Typography.weight.medium,
    color: Colors.brand.primary,
  },
  controlsTextNarrow: {
    fontSize: 12.5,
  },
  filterGroupHeading: {
    fontSize: 12.5,
    fontWeight: Typography.weight.medium,
    color: Colors.text.primary,
    marginTop: 4,
  },
  filterChipsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  filterChipBtn: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: Radius.full,
    backgroundColor: Colors.background.primary,
    borderWidth: 1,
    borderColor: Colors.surface.border,
  },
  filterChipBtnActive: {
    backgroundColor: Colors.brand.primaryLight,
    borderColor: '#C3E7D2',
  },
  filterChipText: {
    fontSize: 12.5,
    fontWeight: Typography.weight.medium,
    color: Colors.text.secondary,
  },
  filterChipTextActive: {
    color: Colors.brand.primary,
  },
  filterResetRow: {
    marginTop: 8,
  },

  // Active sub-section return chip
  activeSectionBanner: {
    alignSelf: 'flex-start',
    backgroundColor: Colors.brand.primaryLight,
    borderRadius: Radius.full,
    borderWidth: 1,
    borderColor: '#C3E7D2',
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  activeSectionBannerText: {
    fontSize: 12.5,
    fontWeight: Typography.weight.medium,
    color: Colors.brand.primary,
  },

  // Overview Pastel KPI Cards (2x2 Grid)
  overviewKpiGrid: {
    gap: 10,
    width: '100%',
  },
  overviewKpiRow: {
    flexDirection: 'row',
    gap: 10,
    width: '100%',
  },
  overviewPastelCard: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    borderRadius: Radius.lg,
    borderWidth: 1,
    paddingVertical: 14,
    paddingHorizontal: 13,
    minHeight: 74,
  },
  overviewPastelIcon: {
    width: 36,
    height: 36,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  overviewPastelTextCol: {
    flex: 1,
    minWidth: 0,
  },
  overviewPastelValue: {
    fontSize: 20,
    lineHeight: 24,
    fontWeight: Typography.weight.bold,
    color: Colors.text.primary,
    letterSpacing: -0.3,
  },
  overviewPastelLabel: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: Typography.weight.medium,
    color: Colors.text.secondary,
    marginTop: 2,
  },
  overviewCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 12,
  },
  cleanMetricsStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    paddingVertical: 4,
  },
  cleanMetricStatValue: {
    fontSize: 18,
    lineHeight: 22,
    fontWeight: Typography.weight.bold,
    color: Colors.text.primary,
  },
  cleanMetricStatLabel: {
    fontSize: 11.5,
    fontWeight: Typography.weight.regular,
    color: Colors.text.secondary,
    marginTop: 3,
    textAlign: 'center',
  },
  cleanMetricDivider: {
    width: 1,
    height: 30,
    backgroundColor: Colors.surface.borderLight,
  },
  chartCleanWrap: {
    width: '100%',
    paddingTop: 4,
  },
  zeroChartBarsArea: {
    height: 82,
    justifyContent: 'flex-end',
    position: 'relative',
  },
  zeroChartBarsRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-around',
    height: '100%',
    paddingHorizontal: 4,
  },
  zeroChartBarSlot: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'flex-end',
  },
  zeroPlaceholderBar: {
    width: 24,
    backgroundColor: '#D6F3E3',
    borderTopLeftRadius: 5,
    borderTopRightRadius: 5,
  },
  zeroChartOverlayLabelWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'flex-end',
    paddingBottom: 6,
  },
  zeroChartOverlayText: {
    fontSize: 12.5,
    fontWeight: Typography.weight.medium,
    color: Colors.text.secondary,
    backgroundColor: 'rgba(255, 255, 255, 0.72)',
    paddingHorizontal: 10,
    paddingVertical: 2,
    borderRadius: Radius.full,
  },
  activeBarsArea: {
    height: 92,
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-around',
    paddingHorizontal: 4,
  },
  activeBarFill: {
    width: 22,
    backgroundColor: '#2E8069',
    borderTopLeftRadius: 5,
    borderTopRightRadius: 5,
  },
  activeBarEmptyTick: {
    width: 14,
    backgroundColor: Colors.surface.border,
    borderRadius: 2,
  },
  chartBaseline: {
    height: 1,
    backgroundColor: Colors.surface.borderLight,
    marginTop: 6,
    marginBottom: 8,
  },
  chartDaysFooter: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    alignItems: 'flex-start',
  },
  chartDayCol: {
    flex: 1,
    alignItems: 'center',
  },

  // 3. Navigation Tabs (Retained)
  navTabsOuter: {
    marginHorizontal: -Spacing.md,
  },
  navTabsContent: {
    paddingHorizontal: Spacing.md,
    gap: 8,
    alignItems: 'center',
  },
  navTabPill: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 36,
    paddingHorizontal: 15,
    borderRadius: Radius.full,
    backgroundColor: Colors.surface.default,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    gap: 6,
  },
  navTabPillActive: {
    backgroundColor: Colors.brand.primary,
    borderColor: Colors.brand.primary,
    ...Shadows.sm,
  },
  navTabLabel: {
    fontSize: 12.5,
    fontWeight: '600',
    color: Colors.text.primary,
  },
  navTabLabelActive: {
    color: Colors.white,
    fontWeight: '700',
  },

  // Content Area
  tabContent: {
    gap: Spacing.md,
  },

  // 4. KPI Cards & Grid
  kpiGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.sm,
  },
  kpiCard: {
    backgroundColor: Colors.surface.default,
    borderRadius: Radius.lg,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    padding: 13,
    minHeight: 138,
    justifyContent: 'space-between',
    ...Shadows.sm,
  },
  kpiCardHalf: {
    width: '48.5%',
  },
  kpiTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  kpiIconBox: {
    width: 32,
    height: 32,
    borderRadius: Radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  kpiBody: {
    marginVertical: 4,
    flex: 1,
    justifyContent: 'center',
  },
  kpiValueText: {
    fontSize: 24,
    fontWeight: '800',
    color: Colors.text.primary,
    letterSpacing: -0.3,
  },
  kpiLabelText: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.text.secondary,
    marginTop: 2,
    lineHeight: 16,
  },
  kpiFooter: {
    marginTop: 4,
    paddingTop: 5,
    borderTopWidth: 1,
    borderTopColor: Colors.surface.borderLight,
  },
  kpiSubText: {
    fontSize: 10.5,
    fontWeight: '500',
    color: Colors.text.tertiary,
    lineHeight: 14,
  },

  // 5. Section Cards
  sectionCard: {
    backgroundColor: Colors.surface.default,
    borderRadius: Radius.lg,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    padding: 14,
    ...Shadows.sm,
  },
  sectionCardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },

  // Utilization Card Responsive Layout (Collision-free badge)
  utilizationHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    rowGap: 6,
    columnGap: 8,
    marginBottom: 4,
  },
  sectionIconTitle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 1,
    minWidth: 180,
  },
  cardTitle: {
    fontSize: 14.5,
    fontWeight: '700',
    color: Colors.text.primary,
  },
  sectionSubtitle: {
    fontSize: 11,
    color: Colors.text.secondary,
    marginBottom: Spacing.sm,
  },
  utilizationBadgeContainer: {
    alignSelf: 'flex-start',
  },
  utilizationProgressSection: {
    marginVertical: Spacing.xs,
  },
  utilizationDetailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 4,
  },
  utilizationDetailText: {
    fontSize: 11,
    color: Colors.text.secondary,
    fontWeight: '500',
  },
  utilizationCapacityText: {
    fontSize: 10.5,
    color: Colors.text.tertiary,
    fontWeight: '500',
  },

  // 6. Chart Card Styles
  chartCard: {
    backgroundColor: Colors.surface.default,
    borderRadius: Radius.lg,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    padding: 14,
    ...Shadows.sm,
  },
  chartHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: Spacing.sm,
  },
  chartTitleCol: {
    flex: 1,
  },
  chartTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  chartIconWrap: {
    width: 26,
    height: 26,
    borderRadius: Radius.sm,
    backgroundColor: Colors.brand.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chartHeading: {
    fontSize: 14.5,
    fontWeight: '700',
    color: Colors.text.primary,
  },
  chartSubheading: {
    fontSize: 11,
    color: Colors.text.secondary,
    marginTop: 1,
  },
  peakBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.brand.primaryLight,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: Radius.full,
    gap: 4,
  },
  peakBadgeText: {
    fontSize: 10,
    fontWeight: '700',
    color: Colors.brand.primary,
  },
  chartZeroStateWrap: {
    paddingVertical: Spacing.xs,
    gap: Spacing.sm,
  },
  chartZeroBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: Colors.background.primary,
    paddingVertical: 8,
    paddingHorizontal: Spacing.sm,
    borderRadius: Radius.md,
    borderWidth: 1,
    borderColor: Colors.surface.borderLight,
  },
  chartZeroBannerText: {
    fontSize: 11.5,
    fontWeight: '500',
    color: Colors.text.secondary,
  },
  chartZeroDaysGrid: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    alignItems: 'flex-end',
    paddingVertical: Spacing.xs,
  },
  zeroDayCol: {
    alignItems: 'center',
    width: 38,
  },
  zeroDayCount: {
    fontSize: 10,
    fontWeight: '600',
    color: Colors.text.tertiary,
    marginBottom: 4,
  },
  zeroDayBaselineDot: {
    width: 14,
    height: 2,
    backgroundColor: Colors.surface.border,
    borderRadius: Radius.full,
    marginVertical: 4,
  },
  chartViewport: {
    height: 155,
    position: 'relative',
    marginTop: Spacing.xs,
  },
  chartGridLines: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 15,
    bottom: 35,
    justifyContent: 'space-between',
  },
  chartGridLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  gridLineLabel: {
    fontSize: 9,
    color: Colors.text.tertiary,
    width: 28,
    textAlign: 'right',
  },
  gridLineDotted: {
    flex: 1,
    height: 1,
    borderTopWidth: 1,
    borderTopColor: Colors.surface.borderLight,
    borderStyle: 'dashed',
  },
  gridLineSolid: {
    flex: 1,
    height: 1,
    backgroundColor: Colors.surface.border,
  },
  barsContainer: {
    position: 'absolute',
    left: 36,
    right: 8,
    top: 0,
    bottom: 0,
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-around',
  },
  barCol: {
    alignItems: 'center',
    width: 32,
    height: '100%',
    justifyContent: 'flex-end',
  },
  barCountTag: {
    fontSize: 10,
    fontWeight: '600',
    color: Colors.text.secondary,
    marginBottom: 4,
  },
  barCountTagPeak: {
    color: Colors.brand.primary,
    fontWeight: '700',
  },
  barTrack: {
    width: 18,
    height: 85,
    backgroundColor: 'transparent',
    borderRadius: Radius.sm,
    justifyContent: 'flex-end',
    alignItems: 'center',
    overflow: 'hidden',
  },
  barZeroTick: {
    width: 14,
    height: 2,
    backgroundColor: Colors.surface.border,
    borderRadius: 1,
  },
  barFill: {
    width: '100%',
    backgroundColor: '#2E8069',
    borderTopLeftRadius: Radius.sm,
    borderTopRightRadius: Radius.sm,
  },
  barFillPeak: {
    backgroundColor: Colors.brand.primary,
  },
  barDayLabel: {
    fontSize: 10,
    fontWeight: '700',
    color: Colors.text.primary,
    marginTop: 6,
  },
  barDayLabelPeak: {
    color: Colors.brand.primary,
  },
  barDateLabel: {
    fontSize: 8.5,
    color: Colors.text.tertiary,
    marginTop: 1,
  },

  // Progress bars & Strips
  progressContainer: {
    height: 8,
    backgroundColor: Colors.background.primary,
    borderRadius: Radius.full,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: Colors.surface.borderLight,
  },
  progressBarFill: {
    height: '100%',
    borderRadius: Radius.full,
  },
  metricStatsStrip: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    alignItems: 'center',
    backgroundColor: Colors.background.primary,
    borderRadius: Radius.md,
    padding: Spacing.sm,
    marginTop: Spacing.xs,
    borderWidth: 1,
    borderColor: Colors.surface.border,
  },
  metricStatBox: {
    alignItems: 'center',
    flex: 1,
  },
  metricStatValue: {
    fontSize: 16,
    fontWeight: '800',
    color: Colors.text.primary,
  },
  metricStatLabel: {
    fontSize: 10,
    fontWeight: '500',
    color: Colors.text.secondary,
    marginTop: 2,
    textAlign: 'center',
  },
  metricStatDivider: {
    width: 1,
    height: 24,
    backgroundColor: Colors.surface.border,
  },

  // Court list items
  courtItemCard: {
    backgroundColor: Colors.background.primary,
    borderRadius: Radius.md,
    padding: Spacing.sm,
    marginTop: Spacing.xs,
    borderWidth: 1,
    borderColor: Colors.surface.borderLight,
    gap: 8,
  },
  courtMetaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  courtIdentityGroup: {
    flex: 1,
  },
  courtNameText: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.text.primary,
  },
  courtSubtitleText: {
    fontSize: 11,
    color: Colors.text.secondary,
    marginTop: 1,
  },
  courtBarTrack: {
    height: 6,
    backgroundColor: Colors.surface.borderLight,
    borderRadius: Radius.full,
    overflow: 'hidden',
  },
  courtBarFill: {
    height: '100%',
    borderRadius: Radius.full,
  },
  emptyInlineText: {
    fontSize: 12,
    color: Colors.text.tertiary,
    fontStyle: 'italic',
    paddingVertical: Spacing.sm,
    textAlign: 'center',
  },

  // Plan subscriptions
  planCard: {
    backgroundColor: Colors.background.primary,
    borderRadius: Radius.md,
    padding: Spacing.sm,
    marginTop: Spacing.xs,
    borderWidth: 1,
    borderColor: Colors.surface.borderLight,
  },
  planCardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  planInfoCol: {
    flex: 1,
  },
  planNameText: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.text.primary,
  },
  planPriceText: {
    fontSize: 11,
    color: Colors.brand.primary,
    fontWeight: '600',
    marginTop: 1,
  },

  // Payment methods
  methodCard: {
    backgroundColor: Colors.background.primary,
    borderRadius: Radius.md,
    padding: Spacing.sm,
    marginTop: Spacing.xs,
    borderWidth: 1,
    borderColor: Colors.surface.borderLight,
    gap: 8,
  },
  methodTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  methodIdentityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
    flex: 1,
  },
  methodIconSquircle: {
    width: 30,
    height: 30,
    borderRadius: Radius.sm,
    backgroundColor: Colors.brand.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  methodNameText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: Colors.text.primary,
  },
  methodCountText: {
    fontSize: 10.5,
    color: Colors.text.secondary,
    marginTop: 1,
  },
  methodAmountText: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.brand.primary,
  },
  methodBarTrack: {
    height: 6,
    backgroundColor: Colors.surface.borderLight,
    borderRadius: Radius.full,
    overflow: 'hidden',
  },
  methodBarFill: {
    height: '100%',
    backgroundColor: Colors.brand.primary,
    borderRadius: Radius.full,
  },

  // Modal Sheet Content
  periodModalContent: {
    paddingBottom: Spacing.md,
    gap: Spacing.sm,
  },
  periodModalDesc: {
    fontSize: 12,
    color: Colors.text.secondary,
    lineHeight: 17,
  },
  presetOptionsList: {
    gap: Spacing.xs,
    marginTop: 4,
  },
  presetOptionCard: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: Colors.background.primary,
    borderRadius: Radius.md,
    padding: 12,
    borderWidth: 1,
    borderColor: Colors.surface.borderLight,
  },
  presetOptionCardSelected: {
    backgroundColor: Colors.brand.primaryLight,
    borderColor: '#C3E7D2',
  },
  presetOptionLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    flex: 1,
  },
  presetRadioCircle: {
    width: 20,
    height: 20,
    borderRadius: Radius.full,
    borderWidth: 1.5,
    borderColor: Colors.surface.border,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.surface.default,
  },
  presetRadioCircleSelected: {
    backgroundColor: Colors.brand.primary,
    borderColor: Colors.brand.primary,
  },
  presetOptionTextGroup: {
    flex: 1,
  },
  presetOptionLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: Colors.text.primary,
  },
  presetOptionLabelSelected: {
    fontWeight: '700',
    color: Colors.brand.primary,
  },
  presetOptionDesc: {
    fontSize: 11,
    color: Colors.text.secondary,
    marginTop: 1,
  },

  // Export Modal
  exportModalContent: {
    paddingBottom: Spacing.md,
    gap: Spacing.sm,
  },
  exportModalDesc: {
    fontSize: 12,
    color: Colors.text.secondary,
    lineHeight: 17,
    marginBottom: 4,
  },
  exportActionBtn: {
    marginVertical: 2,
  },

  // Custom Date Modal
  customDateModalContent: {
    paddingBottom: Spacing.md,
    gap: Spacing.sm,
  },
  customDateModalDesc: {
    fontSize: 12,
    color: Colors.text.secondary,
    lineHeight: 17,
    marginBottom: 4,
  },
  datePickerInputGroup: {
    marginVertical: Spacing.xs,
  },
  customDateActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: Spacing.sm,
    marginTop: Spacing.xs,
  },
  customModalBtn: {
    flex: 1,
  },
});
