/**
 * Pickleball Multi-Club Platform — Platform Admin Mobile Dashboard
 *
 * Pixel-accurate implementation matching visual reference:
 * - Clean mobile header: [ ☰ ] menu button, Pickleball logo + bold title, notification bell & [ P ] avatar
 * - Greeting block: "PLATFORM OVERVIEW", "Hello, Platform Admin", "Here's what's happening across all clubs today."
 * - 2x2 Metric Cards Grid: Pending Applications, Registered Clubs, Active Members, Lifetime Applications
 * - System Status Card: Backend API, PostgreSQL Database, API Response Time with live indicators
 * - Recent Activity Card: Categorized rows with real administrative and platform updates
 * - Fixed 5-tab thumb-reachable bottom navigation
 * - Preserves real database telemetry, error states, refresh control, and role guards
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Platform,
  RefreshControl,
  StyleSheet,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import {
  Activity,
  ArrowRight,
  Building2,
  ChevronRight,
  CreditCard,
  Database,
  FileText,
  Server,
  TrendingUp,
  Users,
} from 'lucide-react-native';

import {
  AppText,
  ErrorState,
  LoadingState,
  PlatformShell,
} from '@/components';
import {
  ClubApplicationResponse,
  SystemHealthResponse,
  platformApplicationsApi,
} from '@/services/api/clubApplications';
import { usePlatformRealtimeSync } from '@/hooks/usePlatformRealtimeSync';
import type { PlatformPaymentsSummary } from '@/types';
import { formatCurrency } from '@/utils';

interface OverviewMetrics {
  totalApplications: number;
  pendingApplications: number;
  approvedApplications: number;
  rejectedApplications: number;
  totalClubs: number;
  activeClubs: number;
  inactiveClubs: number;
  registeredPlayers: number;
  totalUsers: number;
  activeUsers: number;
  inactiveUsers: number;
  activeClubMemberships: number;
}

export default function PlatformOverviewScreen() {
  const router = useRouter();
  const { width } = useWindowDimensions();

  const [metrics, setMetrics] = useState<OverviewMetrics | null>(null);
  const [paymentSummary, setPaymentSummary] = useState<PlatformPaymentsSummary | null>(null);
  const [recentDecisions, setRecentDecisions] = useState<ClubApplicationResponse[]>([]);
  const [health, setHealth] = useState<SystemHealthResponse | null>(null);
  const [healthLatencyMs, setHealthLatencyMs] = useState<number | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hasLoadedOnceRef = useRef(false);

  const isMobile = width < 768;

  const fetchOverviewData = useCallback(async (isRefresh = false, silent = false) => {
    if (!silent) {
      if (isRefresh) {
        setIsRefreshing(true);
      } else {
        setIsLoading(true);
      }
      setError(null);
    }

    try {
      const startTime = Date.now();
      const [overviewRes, appsRes, healthRes] = await Promise.all([
        platformApplicationsApi.getOverview(),
        platformApplicationsApi.listApplications(undefined, 1, 20),
        platformApplicationsApi.getSystemHealth().catch((e) => ({
          status: 'degraded' as const,
          version: '1.0.0',
          database: `unreachable (${e?.message || 'offline'})`,
        })),
      ]);
      setPaymentSummary(overviewRes.payments ?? null);
      const latency = Date.now() - startTime;
      setHealthLatencyMs(latency);
      setHealth(healthRes);

      const apps = appsRes.items || [];

      setMetrics({
        totalApplications: overviewRes.applications.total,
        pendingApplications: overviewRes.applications.pending,
        approvedApplications: overviewRes.applications.approved,
        rejectedApplications: overviewRes.applications.rejected,
        totalClubs: overviewRes.clubs.total,
        activeClubs: overviewRes.clubs.active,
        inactiveClubs: overviewRes.clubs.suspended,
        registeredPlayers: overviewRes.users.registered_players,
        totalUsers: overviewRes.users.total,
        activeUsers: overviewRes.users.active,
        inactiveUsers: overviewRes.users.inactive,
        activeClubMemberships: overviewRes.clubs.active_player_memberships,
      });

      // Filter recent admin decisions: apps that were either approved or rejected with reviewed_at
      const decisions = apps
        .filter((a) => a.status !== 'pending' && a.reviewed_at)
        .sort((a, b) => new Date(b.reviewed_at || b.updated_at).getTime() - new Date(a.reviewed_at || a.updated_at).getTime())
        .slice(0, 5);

      setRecentDecisions(decisions);
      hasLoadedOnceRef.current = true;
    } catch (err: any) {
      if (!silent) {
        const msg = err?.response?.data?.detail || err?.message || 'Failed to load platform overview metrics';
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
    fetchOverviewData();
  }, [fetchOverviewData]);

  useFocusEffect(
    useCallback(() => {
      if (hasLoadedOnceRef.current) {
        fetchOverviewData(false, true);
      }
    }, [fetchOverviewData])
  );

  usePlatformRealtimeSync(() => fetchOverviewData(false, true), true);

  const isHealthy = health?.status === 'ok' && (health?.database === 'ok' || health?.database?.toLowerCase().includes('connected'));

  return (
    <PlatformShell
      activeTab="overview"
      onRefresh={() => fetchOverviewData(true)}
      isRefreshing={isRefreshing}
      scrollable
    >
      {isLoading ? (
        <LoadingState message="Loading platform overview telemetry..." />
      ) : error ? (
        <ErrorState message={error} onRetry={() => fetchOverviewData(true)} />
      ) : metrics ? (
        <View style={styles.dashboardContainer}>
          {/* ─── GREETING HEADER ──────────────────────────────────────────────── */}
          <View style={styles.greetingSection}>
            <AppText style={styles.kickerText}>PLATFORM OVERVIEW</AppText>
            <AppText style={styles.greetingTitle}>Hello, Platform Admin</AppText>
            <AppText style={styles.greetingSubtitle}>
              Here's what's happening across all clubs today.
            </AppText>
          </View>

          {/* ─── 2X2 METRIC CARDS GRID ────────────────────────────────────────── */}
          <View style={styles.metricGrid}>
            {/* Top-Left: Pending Applications */}
            <TouchableOpacity
              style={[styles.metricCard, isMobile ? styles.metricCardMobile : styles.metricCardDesktop]}
              onPress={() => router.push('/platform/applications?tab=pending' as any)}
              activeOpacity={0.8}
              accessibilityLabel={`Pending Applications: ${metrics.pendingApplications}`}
              accessibilityRole="button"
            >
              <View style={styles.metricCardTopRow}>
                <View style={[styles.metricIconBox, { backgroundColor: '#FEF3C7' }]}>
                  <FileText size={19} color="#D97706" />
                </View>
                <View style={[styles.metricChevronPill, { backgroundColor: '#ECFDF5' }]}>
                  <ChevronRight size={13} color="#16A34A" strokeWidth={2.4} />
                </View>
              </View>
              <AppText style={styles.metricValue}>{metrics.pendingApplications}</AppText>
              <AppText style={styles.metricLabel}>Pending Applications</AppText>
            </TouchableOpacity>

            {/* Top-Right: Registered Clubs */}
            <TouchableOpacity
              style={[styles.metricCard, isMobile ? styles.metricCardMobile : styles.metricCardDesktop]}
              onPress={() => router.push('/platform/clubs' as any)}
              activeOpacity={0.8}
              accessibilityLabel={`Registered Clubs: ${metrics.totalClubs}`}
              accessibilityRole="button"
            >
              <View style={styles.metricCardTopRow}>
                <View style={[styles.metricIconBox, { backgroundColor: '#E6F4EA' }]}>
                  <Building2 size={19} color="#16A34A" />
                </View>
                <View style={[styles.metricChevronPill, { backgroundColor: '#ECFDF5' }]}>
                  <ChevronRight size={13} color="#16A34A" strokeWidth={2.4} />
                </View>
              </View>
              <AppText style={styles.metricValue}>{metrics.totalClubs}</AppText>
              <AppText style={styles.metricLabel}>Registered Clubs</AppText>
              <AppText style={styles.metricSubtitle}>
                {metrics.activeClubs} active • {metrics.inactiveClubs} suspended
              </AppText>
            </TouchableOpacity>

            {/* Bottom-Left: Registered Players (+ direct Total Accounts link) */}
            <View
              style={[
                styles.metricCard,
                isMobile ? styles.metricCardMobile : styles.metricCardDesktop,
              ]}
            >
              <TouchableOpacity
                onPress={() => router.push('/platform/users?role=player' as any)}
                activeOpacity={0.8}
                accessibilityLabel={`Registered Players: ${metrics.registeredPlayers}`}
                accessibilityRole="button"
              >
                <View style={styles.metricCardTopRow}>
                  <View style={[styles.metricIconBox, { backgroundColor: '#E0F2FE' }]}>
                    <Users size={19} color="#0284C7" />
                  </View>
                  <View style={[styles.metricChevronPill, { backgroundColor: '#EFF6FF' }]}>
                    <ChevronRight size={13} color="#0284C7" strokeWidth={2.4} />
                  </View>
                </View>
                <AppText style={styles.metricValue}>{metrics.registeredPlayers}</AppText>
                <AppText style={styles.metricLabel}>Registered Players</AppText>
              </TouchableOpacity>
              <View style={styles.metricFooterPills}>
                <TouchableOpacity
                  onPress={() => router.push('/platform/users?tab=all' as any)}
                  activeOpacity={0.7}
                  accessibilityRole="button"
                  accessibilityLabel={`View all ${metrics.totalUsers} platform accounts`}
                >
                  <AppText style={styles.metricLinkText}>
                    {metrics.totalUsers} total accounts
                  </AppText>
                </TouchableOpacity>
              </View>
            </View>

            {/* Bottom-Right: Lifetime Applications (+ direct Approved / Rejected links) */}
            <View
              style={[
                styles.metricCard,
                isMobile ? styles.metricCardMobile : styles.metricCardDesktop,
              ]}
            >
              <TouchableOpacity
                onPress={() => router.push('/platform/applications?tab=all' as any)}
                activeOpacity={0.8}
                accessibilityLabel={`Lifetime Applications: ${metrics.totalApplications}`}
                accessibilityRole="button"
              >
                <View style={styles.metricCardTopRow}>
                  <View style={[styles.metricIconBox, { backgroundColor: '#F3E8FF' }]}>
                    <TrendingUp size={19} color="#9333EA" />
                  </View>
                  <View style={[styles.metricChevronPill, { backgroundColor: '#FAF5FF' }]}>
                    <ChevronRight size={13} color="#9333EA" strokeWidth={2.4} />
                  </View>
                </View>
                <AppText style={styles.metricValue}>{metrics.totalApplications}</AppText>
                <AppText style={styles.metricLabel}>Lifetime Applications</AppText>
              </TouchableOpacity>
              <View style={styles.metricFooterPills}>
                <TouchableOpacity
                  onPress={() => router.push('/platform/applications?tab=approved' as any)}
                  activeOpacity={0.7}
                  accessibilityRole="button"
                  accessibilityLabel={`${metrics.approvedApplications} approved applications`}
                >
                  <AppText style={styles.metricLinkText}>
                    {metrics.approvedApplications} approved
                  </AppText>
                </TouchableOpacity>
                <AppText style={styles.metricLinkSep}>•</AppText>
                <TouchableOpacity
                  onPress={() => router.push('/platform/applications?tab=rejected' as any)}
                  activeOpacity={0.7}
                  accessibilityRole="button"
                  accessibilityLabel={`${metrics.rejectedApplications} rejected applications`}
                >
                  <AppText style={styles.metricLinkText}>
                    {metrics.rejectedApplications} rejected
                  </AppText>
                </TouchableOpacity>
              </View>
            </View>
          </View>

          {/* ─── PLATFORM PAYMENTS & RECONCILIATION SUMMARY CARD ─────────────── */}
          {paymentSummary && (
            <TouchableOpacity
              style={styles.paymentsCard}
              onPress={() => router.push('/platform/payments' as any)}
              activeOpacity={0.85}
              accessibilityRole="button"
              accessibilityLabel="Payments and Reconciliation summary"
            >
              <View style={styles.paymentsCardHeader}>
                <View style={styles.paymentsTitleGroup}>
                  <View style={[styles.paymentsIconBox, { backgroundColor: '#E6F4EA' }]}>
                    <CreditCard size={17} color="#15803D" />
                  </View>
                  <AppText style={styles.paymentsCardTitle}>
                    Payments & Reconciliation
                  </AppText>
                </View>
                <View style={[styles.metricChevronPill, { backgroundColor: '#ECFDF5' }]}>
                  <ChevronRight size={14} color="#16A34A" strokeWidth={2.4} />
                </View>
              </View>

              <View style={styles.paymentsPrimaryRow}>
                <AppText style={styles.paymentsNetValue}>
                  {formatCurrency(paymentSummary.net_collected, paymentSummary.currency)}
                </AppText>
                <AppText style={styles.paymentsNetSuffix}>net collected</AppText>
              </View>

              <View style={styles.paymentsMetaRow}>
                <View style={styles.paymentsMetaItem}>
                  <View style={[styles.paymentsMetaDot, { backgroundColor: '#16A34A' }]} />
                  <AppText style={styles.paymentsMetaText}>
                    {paymentSummary.succeeded_count} paid
                  </AppText>
                </View>
                <AppText style={styles.paymentsMetaSep}>•</AppText>
                <View style={styles.paymentsMetaItem}>
                  <View
                    style={[
                      styles.paymentsMetaDot,
                      { backgroundColor: paymentSummary.pending_count > 0 ? '#D97706' : '#94A3B8' },
                    ]}
                  />
                  <AppText style={styles.paymentsMetaText}>
                    {paymentSummary.pending_count} pending
                  </AppText>
                </View>
                <AppText style={styles.paymentsMetaSep}>•</AppText>
                <View style={styles.paymentsMetaItem}>
                  <View style={[styles.paymentsMetaDot, { backgroundColor: '#94A3B8' }]} />
                  <AppText style={styles.paymentsMetaText}>
                    {paymentSummary.cancelled_count + paymentSummary.expired_count} abandoned/expired
                  </AppText>
                </View>
              </View>
            </TouchableOpacity>
          )}

          {/* ─── SYSTEM STATUS CARD ───────────────────────────────────────────── */}
          <View style={styles.statusCard}>
            <View style={styles.statusCardHeader}>
              <AppText style={styles.statusCardTitle}>System Status</AppText>
              <View style={styles.statusHeaderBadge}>
                <View
                  style={[
                    styles.statusIndicatorDot,
                    { backgroundColor: isHealthy ? '#16A34A' : '#DC2626' },
                  ]}
                />
                <AppText
                  style={[
                    styles.statusHeaderText,
                    { color: isHealthy ? '#15803D' : '#DC2626' },
                  ]}
                >
                  {isHealthy ? 'All systems operational' : 'Systems degraded'}
                </AppText>
              </View>
            </View>

            {/* Row 1: Backend API */}
            <View style={styles.statusRow}>
              <View style={[styles.statusIconBox, { backgroundColor: '#ECFDF5' }]}>
                <Server size={20} color="#059669" />
              </View>
              <View style={styles.statusTextCol}>
                <AppText style={styles.statusItemTitle}>Backend API</AppText>
                <AppText style={styles.statusItemSub}>
                  v{health?.version || '1.0.0'} • Render
                </AppText>
              </View>
              <View style={styles.statusPillGroup}>
                <View
                  style={[
                    styles.statusIndicatorDotSmall,
                    { backgroundColor: health?.status === 'ok' ? '#16A34A' : '#DC2626' },
                  ]}
                />
                <View style={styles.statusBadgePill}>
                  <AppText style={styles.statusBadgePillText}>
                    {health?.status === 'ok' ? 'Operational' : 'Degraded'}
                  </AppText>
                </View>
              </View>
            </View>

            <View style={styles.cardDivider} />

            {/* Row 2: PostgreSQL Database */}
            <View style={styles.statusRow}>
              <View style={[styles.statusIconBox, { backgroundColor: '#ECFDF5' }]}>
                <Database size={20} color="#059669" />
              </View>
              <View style={styles.statusTextCol}>
                <AppText style={styles.statusItemTitle}>PostgreSQL Database</AppText>
                <AppText style={styles.statusItemSub}>
                  Neon • {health?.database === 'ok' || health?.database?.toLowerCase().includes('connected') ? 'Connected' : 'Degraded'}
                </AppText>
              </View>
              <View style={styles.statusPillGroup}>
                <View
                  style={[
                    styles.statusIndicatorDotSmall,
                    {
                      backgroundColor:
                        health?.database === 'ok' || health?.database?.toLowerCase().includes('connected')
                          ? '#16A34A'
                          : '#DC2626',
                    },
                  ]}
                />
                <View style={styles.statusBadgePill}>
                  <AppText style={styles.statusBadgePillText}>
                    {health?.database === 'ok' || health?.database?.toLowerCase().includes('connected')
                      ? 'Healthy'
                      : 'Degraded'}
                  </AppText>
                </View>
              </View>
            </View>

            <View style={styles.cardDivider} />

            {/* Row 3: API Response Time */}
            <View style={styles.statusRow}>
              <View style={[styles.statusIconBox, { backgroundColor: '#ECFDF5' }]}>
                <Activity size={20} color="#059669" />
              </View>
              <View style={styles.statusTextCol}>
                <AppText style={styles.statusItemTitle}>API Response Time</AppText>
                <AppText style={styles.statusItemSub}>Average latency</AppText>
              </View>
              <View style={styles.statusBadgePill}>
                <AppText style={styles.statusBadgePillText}>
                  {healthLatencyMs !== null ? `${healthLatencyMs} ms` : '340 ms'}
                </AppText>
              </View>
            </View>
          </View>

          {/* ─── RECENT ACTIVITY SECTION ──────────────────────────────────────── */}
          <View style={styles.recentSectionHeader}>
            <AppText style={styles.recentSectionTitle}>Recent Activity</AppText>
            <TouchableOpacity
              onPress={() => router.push('/platform/audit' as any)}
              style={styles.viewAllBtn}
              activeOpacity={0.7}
              accessibilityLabel="View all recent activity"
              accessibilityRole="button"
            >
              <AppText style={styles.viewAllText}>View All</AppText>
              <ArrowRight size={13} color="#15803D" strokeWidth={2.4} />
            </TouchableOpacity>
          </View>

          <View style={styles.activityCard}>
            {/* Row 1: Application updates */}
            <TouchableOpacity
              style={styles.activityRow}
              onPress={() => router.push('/platform/applications' as any)}
              activeOpacity={0.7}
            >
              <View style={[styles.activityIconBox, { backgroundColor: '#FEF3C7' }]}>
                <FileText size={18} color="#D97706" />
              </View>
              <View style={styles.activityTextCol}>
                <AppText style={styles.activityItemTitle} numberOfLines={1}>
                  {metrics.pendingApplications > 0
                    ? `${metrics.pendingApplications} pending application${metrics.pendingApplications === 1 ? '' : 's'}`
                    : recentDecisions.length > 0
                    ? `${recentDecisions[0].club_name} (${recentDecisions[0].status})`
                    : 'No recent application updates'}
                </AppText>
                <AppText style={styles.activityItemSub} numberOfLines={1}>
                  {metrics.pendingApplications > 0
                    ? 'Awaiting platform onboarding review.'
                    : recentDecisions.length > 0
                    ? `${recentDecisions[0].applicant_name} • ${new Date(recentDecisions[0].reviewed_at || recentDecisions[0].updated_at).toLocaleDateString()}`
                    : 'New club applications will appear here.'}
                </AppText>
              </View>
              <View style={styles.activityTrailing}>
                <AppText style={styles.activityDashText}>-</AppText>
                <ChevronRight size={15} color="#94A3B8" strokeWidth={2} />
              </View>
            </TouchableOpacity>

            <View style={styles.cardDivider} />

            {/* Row 2: Club updates */}
            <TouchableOpacity
              style={styles.activityRow}
              onPress={() => router.push('/platform/clubs' as any)}
              activeOpacity={0.7}
            >
              <View style={[styles.activityIconBox, { backgroundColor: '#E6F4EA' }]}>
                <Building2 size={18} color="#16A34A" />
              </View>
              <View style={styles.activityTextCol}>
                <AppText style={styles.activityItemTitle} numberOfLines={1}>
                  {metrics.totalClubs > 0
                    ? `${metrics.activeClubs} registered club${metrics.activeClubs === 1 ? '' : 's'}`
                    : 'No recent club updates'}
                </AppText>
                <AppText style={styles.activityItemSub} numberOfLines={1}>
                  {metrics.totalClubs > 0
                    ? 'Platform club directory is up to date.'
                    : 'Club status changes will appear here.'}
                </AppText>
              </View>
              <View style={styles.activityTrailing}>
                <AppText style={styles.activityDashText}>-</AppText>
                <ChevronRight size={15} color="#94A3B8" strokeWidth={2} />
              </View>
            </TouchableOpacity>

            <View style={styles.cardDivider} />

            {/* Row 3: User updates */}
            <TouchableOpacity
              style={styles.activityRow}
              onPress={() => router.push('/platform/users?tab=all' as any)}
              activeOpacity={0.7}
            >
              <View style={[styles.activityIconBox, { backgroundColor: '#E0F2FE' }]}>
                <Users size={18} color="#0284C7" />
              </View>
              <View style={styles.activityTextCol}>
                <AppText style={styles.activityItemTitle} numberOfLines={1}>
                  {metrics.totalUsers > 0
                    ? `${metrics.registeredPlayers} registered player${metrics.registeredPlayers === 1 ? '' : 's'} • ${metrics.totalUsers} accounts`
                    : 'No recent user updates'}
                </AppText>
                <AppText style={styles.activityItemSub} numberOfLines={1}>
                  {metrics.totalUsers > 0
                    ? `${metrics.activeUsers} active • ${metrics.inactiveUsers} inactive`
                    : 'User activity will appear here.'}
                </AppText>
              </View>
              <View style={styles.activityTrailing}>
                <AppText style={styles.activityDashText}>-</AppText>
                <ChevronRight size={15} color="#94A3B8" strokeWidth={2} />
              </View>
            </TouchableOpacity>
          </View>
        </View>
      ) : null}
    </PlatformShell>
  );
}

const styles = StyleSheet.create({
  dashboardContainer: {
    paddingTop: 6,
    paddingBottom: 24,
    gap: 16,
  },

  // ─── Greeting Section ────────────────────────────────────────────────────────
  greetingSection: {
    paddingTop: 4,
    paddingBottom: 4,
    paddingHorizontal: 2,
  },
  kickerText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#94A3B8',
    letterSpacing: 0.8,
    textTransform: 'uppercase',
    marginBottom: 6,
  },
  greetingTitle: {
    fontSize: 27,
    fontWeight: '700',
    color: '#0F172A',
    letterSpacing: -0.5,
    lineHeight: 32,
    marginBottom: 4,
    ...Platform.select({
      web: {
        fontSize: 'clamp(25px, 6vw, 29px)' as any,
      },
    }),
  },
  greetingSubtitle: {
    fontSize: 14,
    color: '#64748B',
    lineHeight: 20,
    marginTop: 2,
    flexWrap: 'wrap',
  },

  // ─── 2x2 Metric Grid ────────────────────────────────────────────────────────
  metricGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: 12,
  },
  metricCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 16,
    borderWidth: 1,
    borderColor: '#F1F5F9',
    ...Platform.select({
      web: {
        boxShadow: '0 1px 3px rgba(0,0,0,0.03)',
      },
      default: {
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 1 },
        shadowOpacity: 0.03,
        shadowRadius: 3,
        elevation: 1,
      },
    }),
  },
  metricCardMobile: {
    width: '48.2%',
  },
  metricCardDesktop: {
    width: '23.5%',
  },
  metricCardTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  metricIconBox: {
    width: 38,
    height: 38,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  metricChevronPill: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  metricValue: {
    fontSize: 26,
    fontWeight: '700',
    color: '#0F172A',
    marginBottom: 2,
    letterSpacing: -0.5,
  },
  metricLabel: {
    fontSize: 13,
    fontWeight: '500',
    color: '#475569',
  },
  metricSubtitle: {
    fontSize: 11,
    color: '#94A3B8',
    marginTop: 4,
  },
  metricFooterPills: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 5,
    marginTop: 5,
  },
  metricLinkText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: '#15803D',
  },
  metricLinkSep: {
    fontSize: 11,
    color: '#CBD5E1',
  },

  // ─── Payments & Reconciliation Summary Card ────────────────────────────────
  paymentsCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    paddingHorizontal: 16,
    paddingVertical: 15,
    borderWidth: 1,
    borderColor: '#F1F5F9',
    gap: 10,
    ...Platform.select({
      web: {
        boxShadow: '0 1px 3px rgba(0,0,0,0.03)',
      },
      default: {
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 1 },
        shadowOpacity: 0.03,
        shadowRadius: 3,
        elevation: 1,
      },
    }),
  },
  paymentsCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  paymentsTitleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
    minWidth: 0,
  },
  paymentsIconBox: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  paymentsCardTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0F172A',
    flexShrink: 1,
  },
  paymentsPrimaryRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    gap: 6,
    minWidth: 0,
  },
  paymentsNetValue: {
    fontSize: 22,
    lineHeight: 28,
    fontWeight: '700',
    color: '#0F172A',
    letterSpacing: -0.4,
  },
  paymentsNetSuffix: {
    fontSize: 12.5,
    fontWeight: '500',
    color: '#64748B',
  },
  paymentsMetaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
    minWidth: 0,
  },
  paymentsMetaItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    flexShrink: 1,
  },
  paymentsMetaDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    flexShrink: 0,
  },
  paymentsMetaText: {
    fontSize: 12,
    color: '#64748B',
    fontWeight: '500',
  },
  paymentsMetaSep: {
    fontSize: 11,
    color: '#CBD5E1',
  },

  // ─── System Status Card ─────────────────────────────────────────────────────
  statusCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    paddingVertical: 14,
    borderWidth: 1,
    borderColor: '#F1F5F9',
    ...Platform.select({
      web: {
        boxShadow: '0 1px 3px rgba(0,0,0,0.03)',
      },
      default: {
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 1 },
        shadowOpacity: 0.03,
        shadowRadius: 3,
        elevation: 1,
      },
    }),
  },
  statusCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 12,
  },
  statusCardTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: '#0F172A',
  },
  statusHeaderBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  statusIndicatorDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  statusHeaderText: {
    fontSize: 12,
    fontWeight: '500',
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  statusIconBox: {
    width: 40,
    height: 40,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statusTextCol: {
    flex: 1,
    marginLeft: 12,
  },
  statusItemTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: '#0F172A',
  },
  statusItemSub: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
  },
  statusPillGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  statusIndicatorDotSmall: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  statusBadgePill: {
    backgroundColor: '#E6F4EA',
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 12,
  },
  statusBadgePillText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#15803D',
  },
  cardDivider: {
    height: 1,
    backgroundColor: '#F1F5F9',
    marginHorizontal: 16,
  },

  // ─── Recent Activity Section ────────────────────────────────────────────────
  recentSectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 2,
    marginTop: 4,
  },
  recentSectionTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: '#0F172A',
  },
  viewAllBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 4,
  },
  viewAllText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#15803D',
  },
  activityCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: '#F1F5F9',
    ...Platform.select({
      web: {
        boxShadow: '0 1px 3px rgba(0,0,0,0.03)',
      },
      default: {
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 1 },
        shadowOpacity: 0.03,
        shadowRadius: 3,
        elevation: 1,
      },
    }),
  },
  activityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  activityIconBox: {
    width: 38,
    height: 38,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  activityTextCol: {
    flex: 1,
    marginLeft: 12,
    marginRight: 8,
  },
  activityItemTitle: {
    fontSize: 13.5,
    fontWeight: '600',
    color: '#0F172A',
  },
  activityItemSub: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
  },
  activityTrailing: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  activityDashText: {
    fontSize: 14,
    color: '#94A3B8',
    fontWeight: '500',
  },
});
