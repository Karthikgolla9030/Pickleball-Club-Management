/**
 * Pickleball Multi-Club Platform — Platform Admin Payments & Reconciliation Screen
 *
 * Provides platform owners complete financial visibility across all clubs:
 * - Gross collected, refunded, net collected, and active pending totals
 * - Real-time status breakdown (Succeeded, Pending, Failed, Cancelled, Expired, Refunded)
 * - Search by reference, club, player name/email, or gateway order ID
 * - One-tap per-payment gateway reconciliation and batch pending reconciliation
 */
import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  CreditCard,
  RefreshCw,
  Search,
  XCircle,
} from 'lucide-react-native';

import {
  AppText,
  Button,
  EmptyState,
  ErrorState,
  LoadingState,
  PlatformShell,
} from '@/components';
import { platformPaymentsApi } from '@/services/api/clubApplications';
import type {
  PlatformPaymentItem,
  PlatformPaymentsSummary,
} from '@/types';
import { formatCurrency } from '@/utils';

const STATUS_FILTERS: Array<{ key: string; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'succeeded', label: 'Successful' },
  { key: 'pending', label: 'Pending' },
  { key: 'initiated', label: 'Initiated' },
  { key: 'failed', label: 'Failed' },
  { key: 'cancelled', label: 'Cancelled' },
  { key: 'expired', label: 'Expired' },
  { key: 'refunded', label: 'Refunded' },
];

function getStatusBadge(status: string, amount?: number | string) {
  if (status === 'succeeded' && Number(amount ?? 1) === 0) {
    return { label: 'Free', color: '#15803D', bg: '#DCFCE7' };
  }
  switch (status) {
    case 'succeeded':
      return { label: 'Successful', color: '#15803D', bg: '#DCFCE7' };
    case 'initiated':
      return { label: 'Initiated', color: '#0369A1', bg: '#E0F2FE' };
    case 'pending':
    case 'processing':
      return { label: 'Pending', color: '#B45309', bg: '#FEF3C7' };
    case 'failed':
      return { label: 'Failed', color: '#B91C1C', bg: '#FEE2E2' };
    case 'expired':
      return { label: 'Expired', color: '#9A3412', bg: '#FFEDD5' };
    case 'refunded':
    case 'partially_refunded':
      return { label: 'Refunded', color: '#6D28D9', bg: '#EDE9FE' };
    case 'cancelled':
    default:
      return { label: 'Cancelled', color: '#64748B', bg: '#F1F5F9' };
  }
}

export default function PlatformPaymentsScreen() {
  const [items, setItems] = useState<PlatformPaymentItem[]>([]);
  const [summary, setSummary] = useState<PlatformPaymentsSummary | null>(null);
  const [statusFilter, setStatusFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isBatchReconciling, setIsBatchReconciling] = useState(false);
  const [reconcilingId, setReconcilingId] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadPayments = useCallback(
    async (isRefresh = false) => {
      if (isRefresh) setIsRefreshing(true);
      else setIsLoading(true);
      setError(null);
      try {
        const res = await platformPaymentsApi.listPayments({
          status: statusFilter,
          search: searchQuery.trim() || undefined,
          page: 1,
          pageSize: 60,
        });
        setItems(res.items || []);
        setSummary(res.summary || null);
      } catch (err: any) {
        setError(
          err?.response?.data?.detail ||
            err?.message ||
            'Failed to load platform payments.'
        );
      } finally {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    },
    [statusFilter, searchQuery]
  );

  useEffect(() => {
    loadPayments();
  }, [loadPayments]);

  const handleBatchReconcile = async () => {
    if (isBatchReconciling) return;
    setIsBatchReconciling(true);
    setBanner(null);
    try {
      const res = await platformPaymentsApi.reconcilePending(100);
      setBanner(res.message);
      await loadPayments(true);
    } catch (err: any) {
      setBanner(err?.response?.data?.detail || err?.message || 'Batch reconciliation failed.');
    } finally {
      setIsBatchReconciling(false);
    }
  };

  const handleReconcileSingle = async (paymentId: string) => {
    if (reconcilingId) return;
    setReconcilingId(paymentId);
    setBanner(null);
    try {
      const updated = await platformPaymentsApi.reconcilePayment(paymentId);
      setItems((prev) => prev.map((it) => (it.id === paymentId ? updated : it)));
      const newSummary = await platformPaymentsApi.getSummary();
      setSummary(newSummary);
      setBanner(`Reconciled ${updated.reference}: ${updated.status_label}`);
    } catch (err: any) {
      setBanner(err?.response?.data?.detail || err?.message || 'Reconciliation failed.');
    } finally {
      setReconcilingId(null);
    }
  };

  return (
    <PlatformShell
      activeTab="overview"
      title="Payments & Ledger"
      subtitle="Platform-wide revenue, gateway status & reconciliation"
      onRefresh={() => loadPayments(true)}
      isRefreshing={isRefreshing}
      scrollable
    >
      <View style={styles.container}>
        {banner && (
          <View style={styles.bannerBox}>
            <AppText style={styles.bannerText}>{banner}</AppText>
          </View>
        )}

        {/* KPI Grid */}
        {summary && (
          <View style={styles.kpiGrid}>
            <View style={[styles.kpiCard, { borderLeftColor: '#15803D' }]}>
              <View style={styles.kpiTop}>
                <CheckCircle2 size={16} color="#15803D" />
                <AppText style={styles.kpiLabel}>Net Collected</AppText>
              </View>
              <AppText style={styles.kpiValue}>
                {formatCurrency(summary.net_collected, summary.currency)}
              </AppText>
              <AppText style={styles.kpiSub}>
                {summary.succeeded_count} successful • {formatCurrency(summary.total_refunded_amount, summary.currency)} refunded
              </AppText>
            </View>

            <View style={[styles.kpiCard, { borderLeftColor: '#D97706' }]}>
              <View style={styles.kpiTop}>
                <Clock size={16} color="#D97706" />
                <AppText style={styles.kpiLabel}>Active Pending</AppText>
              </View>
              <AppText style={styles.kpiValue}>
                {formatCurrency(summary.pending_amount, summary.currency)}
              </AppText>
              <AppText style={styles.kpiSub}>
                {summary.pending_count} pending • {summary.initiated_count} initiated
              </AppText>
            </View>

            <View style={[styles.kpiCard, { borderLeftColor: '#B91C1C' }]}>
              <View style={styles.kpiTop}>
                <XCircle size={16} color="#B91C1C" />
                <AppText style={styles.kpiLabel}>Non-Completed</AppText>
              </View>
              <AppText style={styles.kpiValue}>
                {summary.failed_count + summary.cancelled_count + summary.expired_count}
              </AppText>
              <AppText style={styles.kpiSub}>
                {summary.failed_count} failed • {summary.cancelled_count} cancelled • {summary.expired_count} expired
              </AppText>
            </View>
          </View>
        )}

        {/* Search + Batch Reconcile Bar */}
        <View style={styles.toolbar}>
          <View style={styles.searchWrap}>
            <Search size={15} color="#64748B" />
            <TextInput
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder="Search ref, club, player, or order ID..."
              placeholderTextColor="#94A3B8"
              style={styles.searchInput}
              returnKeyType="search"
              onSubmitEditing={() => loadPayments(true)}
            />
          </View>

          <Button
            label={isBatchReconciling ? 'Reconciling...' : 'Reconcile Pending'}
            variant="secondary"
            onPress={handleBatchReconcile}
            disabled={isBatchReconciling}
          />
        </View>

        {/* Status Chips */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.filterRow}
        >
          {STATUS_FILTERS.map((f) => {
            const active = statusFilter === f.key;
            return (
              <TouchableOpacity
                key={f.key}
                style={[styles.filterChip, active && styles.filterChipActive]}
                onPress={() => setStatusFilter(f.key)}
                activeOpacity={0.8}
              >
                <AppText style={[styles.filterChipText, active && styles.filterChipTextActive]}>
                  {f.label}
                </AppText>
              </TouchableOpacity>
            );
          })}
        </ScrollView>

        {isLoading ? (
          <LoadingState message="Loading platform payment ledger..." />
        ) : error ? (
          <ErrorState message={error} onRetry={() => loadPayments(true)} />
        ) : items.length === 0 ? (
          <EmptyState
            title="No Payments Found"
            description="No transactions matched your active status or search filters."
          />
        ) : (
          <View style={styles.list}>
            {items.map((item) => {
              const badge = getStatusBadge(item.status, item.amount);
              const isUnresolved =
                item.status === 'initiated' ||
                item.status === 'pending' ||
                item.status === 'processing';
              const canReconcile =
                isUnresolved ||
                item.status === 'failed' ||
                item.status === 'cancelled' ||
                item.status === 'expired';

              return (
                <View key={item.id} style={styles.card}>
                  <View style={styles.cardHeader}>
                    <View style={{ flex: 1 }}>
                      <AppText style={styles.itemTitle}>
                        {item.activity_title || item.service_name || item.purpose_label}
                      </AppText>
                      <AppText style={styles.itemSub}>
                        {item.club_name || 'Club'} • {item.player_name || item.player_email || 'Player'}
                      </AppText>
                    </View>
                    <View style={[styles.statusBadge, { backgroundColor: badge.bg }]}>
                      <AppText style={[styles.statusText, { color: badge.color }]}>
                        {badge.label}
                      </AppText>
                    </View>
                  </View>

                  <View style={styles.cardMid}>
                    <AppText style={styles.amount}>
                      {formatCurrency(item.amount, item.currency)}
                    </AppText>
                    <View style={styles.methodPill}>
                      <CreditCard size={12} color="#64748B" />
                      <AppText style={styles.methodText}>
                        {item.provider ? `${item.provider.toUpperCase()} • ` : ''}
                        {item.payment_method_label}
                      </AppText>
                    </View>
                  </View>

                  {(item.failure_reason || item.last_reconciliation_error) && (
                    <View style={styles.errorLine}>
                      <AlertCircle size={13} color="#B91C1C" />
                      <AppText style={styles.errorLineText} numberOfLines={2}>
                        {item.failure_reason || item.last_reconciliation_error}
                      </AppText>
                    </View>
                  )}

                  <View style={styles.cardFooter}>
                    <AppText style={styles.refText} numberOfLines={1}>
                      {item.reference}
                      {item.provider_order_id ? ` • ${item.provider_order_id}` : ''}
                    </AppText>
                    {canReconcile && item.provider_order_id && (
                      <TouchableOpacity
                        style={styles.reconcileBtn}
                        onPress={() => handleReconcileSingle(item.id)}
                        disabled={reconcilingId === item.id}
                      >
                        {reconcilingId === item.id ? (
                          <ActivityIndicator size="small" color="#0D5C46" />
                        ) : (
                          <>
                            <RefreshCw size={12} color="#0D5C46" />
                            <AppText style={styles.reconcileBtnText}>Reconcile</AppText>
                          </>
                        )}
                      </TouchableOpacity>
                    )}
                  </View>
                </View>
              );
            })}
          </View>
        )}
      </View>
    </PlatformShell>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: 16,
    paddingBottom: 32,
    gap: 14,
  },
  bannerBox: {
    backgroundColor: '#ECFDF5',
    borderColor: '#A7F3D0',
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
  },
  bannerText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#065F46',
  },
  kpiGrid: {
    gap: 10,
  },
  kpiCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderLeftWidth: 4,
    gap: 4,
  },
  kpiTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  kpiLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#475569',
    textTransform: 'uppercase',
  },
  kpiValue: {
    fontSize: 22,
    fontWeight: '800',
    color: '#0F172A',
  },
  kpiSub: {
    fontSize: 12,
    color: '#64748B',
  },
  toolbar: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
    flexWrap: 'wrap',
  },
  searchWrap: {
    flex: 1,
    minWidth: 200,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 12,
    height: 42,
  },
  searchInput: {
    flex: 1,
    fontSize: 13,
    color: '#0F172A',
  },
  filterRow: {
    gap: 8,
    paddingVertical: 2,
  },
  filterChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  filterChipActive: {
    backgroundColor: '#0D5C46',
    borderColor: '#0D5C46',
  },
  filterChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#475569',
  },
  filterChipTextActive: {
    color: '#FFFFFF',
  },
  list: {
    gap: 10,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    gap: 8,
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 10,
  },
  itemTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0F172A',
    flexShrink: 1,
  },
  itemSub: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
    flexShrink: 1,
  },
  statusBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    flexShrink: 0,
  },
  statusText: {
    fontSize: 11,
    fontWeight: '700',
  },
  cardMid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  amount: {
    fontSize: 17,
    fontWeight: '800',
    color: '#0F172A',
  },
  methodPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  methodText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#475569',
  },
  errorLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#FEF2F2',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  errorLineText: {
    flex: 1,
    fontSize: 11,
    color: '#B91C1C',
  },
  cardFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
    paddingTop: 8,
    gap: 8,
  },
  refText: {
    flex: 1,
    fontSize: 11,
    fontFamily: 'monospace',
    color: '#64748B',
  },
  reconcileBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  reconcileBtnText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#0D5C46',
  },
});
