/**
 * Pickleball Multi-Club Platform — Platform Admin Payments & Ledger Screen
 *
 * Provides platform administrators complete financial visibility across all clubs:
 * - Compact financial summary grid (Net Collected, Active Pending, Non-Completed)
 * - Search bar (reference, club, player, order ID) & confirmed batch reconciliation
 * - Accessible transaction status filters (All, Successful, Pending, Initiated, Failed, Cancelled, Expired, Refunded)
 * - Paginated transaction ledger cards with primary, financial, and reference metadata
 * - Transaction detail inspection modal with gateway references and immutable audit history
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import {
  AlertCircle,
  CheckCircle2,
  ChevronRight,
  Clock,
  CreditCard,
  History,
  RefreshCw,
  Search,
  X,
  XCircle,
} from 'lucide-react-native';

import {
  AppText,
  EmptyState,
  ErrorState,
  LoadingState,
  PlatformShell,
} from '@/components';
import {
  platformPaymentsApi,
  type PlatformPaymentAuditLog,
} from '@/services/api/clubApplications';
import type {
  PlatformPaymentItem,
  PlatformPaymentsSummary,
} from '@/types';
import { formatCurrency } from '@/utils';

const PAGE_SIZE = 30;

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
      return { label: 'Cancelled', color: '#475569', bg: '#F1F5F9' };
  }
}

function formatDateTimeShort(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function isPaymentReconcilable(item: PlatformPaymentItem): boolean {
  return (
    item.status === 'initiated' ||
    item.status === 'pending' ||
    item.status === 'processing' ||
    item.status === 'failed' ||
    item.status === 'cancelled' ||
    item.status === 'expired'
  );
}

export default function PlatformPaymentsScreen() {
  const { width } = useWindowDimensions();

  const isExtraNarrow = width < 360;
  const isTabletOrDesktop = width >= 768;
  const isWideToolbar = width >= 540;

  const [items, setItems] = useState<PlatformPaymentItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [summary, setSummary] = useState<PlatformPaymentsSummary | null>(null);
  const [statusFilter, setStatusFilter] = useState('all');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');

  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);

  const [showReconcileConfirm, setShowReconcileConfirm] = useState(false);
  const [isBatchReconciling, setIsBatchReconciling] = useState(false);
  const [reconcilingId, setReconcilingId] = useState<string | null>(null);

  const [banner, setBanner] = useState<{ text: string; tone: 'success' | 'error' } | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Transaction details + audit trail modal state
  const [selectedPayment, setSelectedPayment] = useState<PlatformPaymentItem | null>(null);
  const [auditLogs, setAuditLogs] = useState<PlatformPaymentAuditLog[]>([]);
  const [isAuditLoading, setIsAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);

  const activeRequestSeqRef = useRef(0);

  // Debounce search typing smoothly while still supporting explicit clear / submit
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const loadPayments = useCallback(
    async (opts?: { isRefresh?: boolean; pageNum?: number; append?: boolean; searchOverride?: string }) => {
      const targetPage = opts?.pageNum ?? 1;
      const append = opts?.append ?? false;
      const isRefresh = opts?.isRefresh ?? false;
      const query = opts?.searchOverride !== undefined ? opts.searchOverride : debouncedSearch;
      const reqSeq = ++activeRequestSeqRef.current;

      if (append) {
        setIsLoadingMore(true);
      } else if (isRefresh) {
        setIsRefreshing(true);
      } else {
        setIsLoading(true);
      }
      setError(null);

      try {
        const res = await platformPaymentsApi.listPayments({
          status: statusFilter,
          search: query || undefined,
          page: targetPage,
          pageSize: PAGE_SIZE,
        });
        if (reqSeq !== activeRequestSeqRef.current) return;
        const fetched = res.items || [];
        setItems((prev) => (append ? [...prev, ...fetched] : fetched));
        setTotal(res.total ?? fetched.length);
        setPage(res.page ?? targetPage);
        setSummary(res.summary || null);
      } catch (err: any) {
        if (reqSeq !== activeRequestSeqRef.current) return;
        setError(
          err?.response?.data?.detail ||
            err?.message ||
            'Failed to load platform payments.'
        );
      } finally {
        if (reqSeq === activeRequestSeqRef.current) {
          setIsLoading(false);
          setIsRefreshing(false);
          setIsLoadingMore(false);
        }
      }
    },
    [statusFilter, debouncedSearch]
  );

  useEffect(() => {
    loadPayments({ pageNum: 1, append: false });
  }, [loadPayments]);

  const fetchAuditTrail = useCallback(async (paymentId: string) => {
    setIsAuditLoading(true);
    setAuditError(null);
    try {
      const logs = await platformPaymentsApi.getPaymentAuditLogs(paymentId);
      setAuditLogs(Array.isArray(logs) ? logs : []);
    } catch (err: any) {
      setAuditError(
        err?.response?.data?.detail ||
          err?.message ||
          'Unable to load payment audit history.'
      );
      setAuditLogs([]);
    } finally {
      setIsAuditLoading(false);
    }
  }, []);

  const handleOpenDetails = (item: PlatformPaymentItem) => {
    setSelectedPayment(item);
    setAuditLogs([]);
    fetchAuditTrail(item.id);
  };

  const handleConfirmBatchReconcile = async () => {
    if (isBatchReconciling) return;
    setIsBatchReconciling(true);
    setBanner(null);
    try {
      const res = await platformPaymentsApi.reconcilePending(100);
      setShowReconcileConfirm(false);
      setBanner({ text: res.message, tone: 'success' });
      await loadPayments({ isRefresh: true, pageNum: 1, append: false });
    } catch (err: any) {
      setShowReconcileConfirm(false);
      setBanner({
        text: err?.response?.data?.detail || err?.message || 'Batch reconciliation failed.',
        tone: 'error',
      });
    } finally {
      setIsBatchReconciling(false);
    }
  };

  const handleReconcileSingle = async (paymentId: string) => {
    if (reconcilingId || isBatchReconciling) return;
    setReconcilingId(paymentId);
    setBanner(null);
    try {
      const updated = await platformPaymentsApi.reconcilePayment(paymentId);
      setItems((prev) => prev.map((it) => (it.id === paymentId ? updated : it)));
      setSelectedPayment((prev) => (prev && prev.id === paymentId ? updated : prev));
      const newSummary = await platformPaymentsApi.getSummary().catch(() => null);
      if (newSummary) setSummary(newSummary);
      setBanner({
        text: `Reconciled ${updated.reference}: ${updated.status_label}`,
        tone: 'success',
      });
      if (selectedPayment?.id === paymentId) {
        fetchAuditTrail(paymentId);
      }
      // Refresh list cleanly if current filter excludes updated status
      if (statusFilter !== 'all' && updated.status !== statusFilter) {
        await loadPayments({ isRefresh: true, pageNum: 1, append: false });
      }
    } catch (err: any) {
      setBanner({
        text: err?.response?.data?.detail || err?.message || 'Reconciliation failed.',
        tone: 'error',
      });
    } finally {
      setReconcilingId(null);
    }
  };

  const unresolvedCount = useMemo(() => {
    if (!summary) return 0;
    return (summary.pending_count || 0) + (summary.initiated_count || 0);
  }, [summary]);

  const nonCompletedTotal = useMemo(() => {
    if (!summary) return 0;
    return (
      (summary.failed_count || 0) +
      (summary.cancelled_count || 0) +
      (summary.expired_count || 0)
    );
  }, [summary]);

  const summaryCardHalfWidthStyle = isTabletOrDesktop
    ? styles.kpiCardThird
    : isExtraNarrow
    ? styles.kpiCardFull
    : styles.kpiCardHalf;

  const summaryCardThirdFullStyle = isTabletOrDesktop
    ? styles.kpiCardThird
    : styles.kpiCardFull;

  return (
    <PlatformShell
      activeTab="overview"
      title="Payments & Ledger"
      subtitle="Platform-wide revenue, gateway status & reconciliation"
      onRefresh={() => loadPayments({ isRefresh: true, pageNum: 1, append: false })}
      isRefreshing={isRefreshing}
      scrollable
    >
      <View style={styles.container}>
        {/* A. In-Page Title & Subtitle (Consistent with Platform Admin screens) */}
        <View style={styles.headerSection}>
          <AppText style={styles.screenTitle}>Payments & Ledger</AppText>
          <AppText style={styles.screenSubtitle}>
            Visibility into cross-club payment transactions, statuses, and gateway reconciliation.
          </AppText>
        </View>

        {/* Feedback Banner */}
        {banner && (
          <View
            style={[
              styles.bannerBox,
              banner.tone === 'error' ? styles.bannerBoxError : styles.bannerBoxSuccess,
            ]}
          >
            <AppText
              style={[
                styles.bannerText,
                banner.tone === 'error' ? styles.bannerTextError : styles.bannerTextSuccess,
              ]}
            >
              {banner.text}
            </AppText>
            <TouchableOpacity
              onPress={() => setBanner(null)}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessibilityLabel="Dismiss notification"
            >
              <X size={15} color={banner.tone === 'error' ? '#B91C1C' : '#065F46'} />
            </TouchableOpacity>
          </View>
        )}

        {/* B. Compact Financial Summary Grid */}
        {summary && (
          <View style={styles.kpiGrid}>
            {/* 1. Net Collected */}
            <View style={[styles.kpiCard, summaryCardHalfWidthStyle]}>
              <View style={styles.kpiHeaderRow}>
                <View style={[styles.kpiIconBox, { backgroundColor: '#DCFCE7' }]}>
                  <CheckCircle2 size={15} color="#15803D" />
                </View>
                <AppText style={styles.kpiLabel}>Net Collected</AppText>
              </View>
              <AppText style={styles.kpiValue}>
                {formatCurrency(summary.net_collected, summary.currency)}
              </AppText>
              <AppText style={styles.kpiSub}>
                {summary.succeeded_count} successful •{' '}
                {formatCurrency(summary.total_refunded_amount, summary.currency)} refunded
              </AppText>
            </View>

            {/* 2. Active Pending */}
            <View style={[styles.kpiCard, summaryCardHalfWidthStyle]}>
              <View style={styles.kpiHeaderRow}>
                <View style={[styles.kpiIconBox, { backgroundColor: '#FEF3C7' }]}>
                  <Clock size={15} color="#B45309" />
                </View>
                <AppText style={styles.kpiLabel}>Active Pending</AppText>
              </View>
              <AppText style={styles.kpiValue}>
                {formatCurrency(summary.pending_amount, summary.currency)}
              </AppText>
              <AppText style={styles.kpiSub}>
                {summary.pending_count} pending • {summary.initiated_count} initiated
              </AppText>
            </View>

            {/* 3. Non-Completed */}
            <View style={[styles.kpiCard, summaryCardThirdFullStyle]}>
              <View style={styles.kpiHeaderRow}>
                <View style={[styles.kpiIconBox, { backgroundColor: '#FEE2E2' }]}>
                  <XCircle size={15} color="#B91C1C" />
                </View>
                <AppText style={styles.kpiLabel}>Non-Completed</AppText>
              </View>
              <AppText style={styles.kpiValue}>{nonCompletedTotal}</AppText>
              <AppText style={styles.kpiSub}>
                {summary.failed_count} failed • {summary.cancelled_count} cancelled •{' '}
                {summary.expired_count} expired
              </AppText>
            </View>
          </View>
        )}

        {/* C. Search & Batch Reconciliation Toolbar */}
        <View style={[styles.toolbar, !isWideToolbar && styles.toolbarStacked]}>
          <View style={[styles.searchWrap, isWideToolbar && styles.searchWrapFlex]}>
            <Search size={15} color="#64748B" style={styles.searchIcon} />
            <TextInput
              value={searchInput}
              onChangeText={setSearchInput}
              placeholder="Search reference, club, player, or order ID..."
              placeholderTextColor="#94A3B8"
              style={styles.searchInput}
              returnKeyType="search"
              onSubmitEditing={() =>
                loadPayments({ isRefresh: true, pageNum: 1, append: false, searchOverride: searchInput.trim() })
              }
              accessibilityLabel="Search transactions by reference, club, player, or order ID"
            />
            {searchInput.length > 0 && (
              <TouchableOpacity
                onPress={() => {
                  setSearchInput('');
                  setDebouncedSearch('');
                }}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                accessibilityLabel="Clear search"
              >
                <X size={15} color="#64748B" />
              </TouchableOpacity>
            )}
          </View>

          <TouchableOpacity
            style={[
              styles.batchReconcileBtn,
              !isWideToolbar && styles.batchReconcileBtnMobile,
              isBatchReconciling && styles.batchReconcileBtnDisabled,
            ]}
            onPress={() => setShowReconcileConfirm(true)}
            disabled={isBatchReconciling}
            activeOpacity={0.8}
            accessibilityRole="button"
            accessibilityLabel="Reconcile Pending Payments"
          >
            {isBatchReconciling ? (
              <ActivityIndicator size="small" color="#0D5C46" />
            ) : (
              <RefreshCw size={14} color="#0D5C46" />
            )}
            <AppText style={styles.batchReconcileText}>
              {isBatchReconciling ? 'Reconciling...' : 'Reconcile Pending'}
            </AppText>
            {unresolvedCount > 0 && !isBatchReconciling && (
              <View style={styles.unresolvedPill}>
                <AppText style={styles.unresolvedPillText}>{unresolvedCount}</AppText>
              </View>
            )}
          </TouchableOpacity>
        </View>

        {/* D. Transaction Status Filters (Compact Wrapping Strip — all 8 statuses) */}
        <View style={styles.filterGroup}>
          {STATUS_FILTERS.map((f) => {
            const active = statusFilter === f.key;
            return (
              <TouchableOpacity
                key={f.key}
                style={[styles.filterChip, active && styles.filterChipActive]}
                onPress={() => setStatusFilter(f.key)}
                activeOpacity={0.75}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
              >
                <AppText style={[styles.filterChipText, active && styles.filterChipTextActive]}>
                  {f.label}
                </AppText>
              </TouchableOpacity>
            );
          })}
        </View>

        {/* Results Count Row */}
        {!isLoading && !error && (
          <View style={styles.resultsBar}>
            <AppText style={styles.resultsCountText}>
              {total === 0
                ? '0 transactions'
                : `Showing ${items.length} of ${total} transaction${total === 1 ? '' : 's'}`}
            </AppText>
            {statusFilter !== 'all' || debouncedSearch ? (
              <TouchableOpacity
                onPress={() => {
                  setStatusFilter('all');
                  setSearchInput('');
                  setDebouncedSearch('');
                }}
              >
                <AppText style={styles.resetFiltersText}>Reset filters</AppText>
              </TouchableOpacity>
            ) : null}
          </View>
        )}

        {/* E. Transaction List */}
        {isLoading ? (
          <LoadingState message="Loading platform payment ledger..." />
        ) : error ? (
          <ErrorState
            message={error}
            onRetry={() => loadPayments({ isRefresh: true, pageNum: 1, append: false })}
          />
        ) : items.length === 0 ? (
          <EmptyState
            title="No Payments Found"
            description="No transactions matched your active status or search filters."
          />
        ) : (
          <View style={styles.list}>
            {items.map((item) => {
              const badge = getStatusBadge(item.status, item.amount);
              const canReconcile = isPaymentReconcilable(item);
              const hasRefund = item.refunded_amount != null && Number(item.refunded_amount) > 0;
              const isItemReconciling = reconcilingId === item.id;

              return (
                <TouchableOpacity
                  key={item.id}
                  style={styles.card}
                  onPress={() => handleOpenDetails(item)}
                  activeOpacity={0.82}
                  accessibilityRole="button"
                  accessibilityLabel={`Inspect transaction ${item.reference}`}
                >
                  {/* Primary Information */}
                  <View style={styles.cardHeader}>
                    <View style={styles.cardTitleBlock}>
                      <AppText style={styles.itemTitle}>
                        {item.activity_title || item.service_name || item.purpose_label}
                      </AppText>
                      <AppText style={styles.itemSub}>
                        {item.club_name || 'Club'}
                        {item.player_name || item.player_email
                          ? ` • ${item.player_name || item.player_email}`
                          : ''}
                      </AppText>
                    </View>
                    <View style={[styles.statusBadge, { backgroundColor: badge.bg }]}>
                      <AppText style={[styles.statusText, { color: badge.color }]}>
                        {badge.label}
                      </AppText>
                    </View>
                  </View>

                  {/* Financial Information */}
                  <View style={styles.cardMid}>
                    <View style={styles.amountGroup}>
                      <AppText style={styles.amount}>
                        {formatCurrency(item.amount, item.currency)}
                      </AppText>
                      {hasRefund && (
                        <AppText style={styles.refundedInlineText}>
                          Refunded {formatCurrency(item.refunded_amount!, item.currency)}
                        </AppText>
                      )}
                    </View>

                    <View style={styles.methodPill}>
                      <CreditCard size={12} color="#64748B" />
                      <AppText style={styles.methodText}>
                        {item.provider ? `${item.provider.toUpperCase()} • ` : ''}
                        {item.payment_method_label}
                      </AppText>
                    </View>
                  </View>

                  {/* Failure / Reconciliation Notice */}
                  {(item.failure_reason || item.last_reconciliation_error) && (
                    <View style={styles.errorLine}>
                      <AlertCircle size={13} color="#B91C1C" style={styles.errorLineIcon} />
                      <AppText style={styles.errorLineText} numberOfLines={2}>
                        {item.failure_reason || item.last_reconciliation_error}
                      </AppText>
                    </View>
                  )}

                  {/* Reference Information & Actions */}
                  <View style={styles.cardFooter}>
                    <View style={styles.refCol}>
                      <AppText style={styles.refText}>
                        {item.reference}
                        {item.provider_order_id ? ` • ${item.provider_order_id}` : ''}
                      </AppText>
                      <AppText style={styles.dateText}>
                        {formatDateTimeShort(item.paid_at || item.created_at)}
                      </AppText>
                    </View>

                    <View style={styles.cardActionGroup}>
                      {canReconcile && item.provider_order_id && (
                        <TouchableOpacity
                          style={[styles.reconcileBtn, isItemReconciling && { opacity: 0.65 }]}
                          onPress={(e) => {
                            e.stopPropagation?.();
                            handleReconcileSingle(item.id);
                          }}
                          disabled={isItemReconciling || isBatchReconciling}
                          accessibilityRole="button"
                          accessibilityLabel={`Reconcile ${item.reference}`}
                        >
                          {isItemReconciling ? (
                            <ActivityIndicator size="small" color="#0D5C46" />
                          ) : (
                            <>
                              <RefreshCw size={12} color="#0D5C46" />
                              <AppText style={styles.reconcileBtnText}>Reconcile</AppText>
                            </>
                          )}
                        </TouchableOpacity>
                      )}
                      <View style={styles.detailsHint}>
                        <AppText style={styles.detailsHintText}>Details</AppText>
                        <ChevronRight size={13} color="#64748B" />
                      </View>
                    </View>
                  </View>
                </TouchableOpacity>
              );
            })}

            {/* Load More Pagination */}
            {items.length < total && (
              <View style={styles.loadMoreWrap}>
                <TouchableOpacity
                  style={styles.loadMoreBtn}
                  onPress={() => loadPayments({ pageNum: page + 1, append: true })}
                  disabled={isLoadingMore}
                  activeOpacity={0.8}
                >
                  {isLoadingMore ? (
                    <ActivityIndicator size="small" color="#0D5C46" />
                  ) : (
                    <AppText style={styles.loadMoreText}>
                      Load More ({total - items.length} remaining)
                    </AppText>
                  )}
                </TouchableOpacity>
              </View>
            )}
          </View>
        )}
      </View>

      {/* Batch Reconciliation Confirmation Modal */}
      <Modal
        visible={showReconcileConfirm}
        transparent
        animationType="fade"
        onRequestClose={() => !isBatchReconciling && setShowReconcileConfirm(false)}
      >
        <Pressable
          style={styles.modalBackdrop}
          onPress={() => !isBatchReconciling && setShowReconcileConfirm(false)}
        >
          <Pressable style={styles.confirmModalCard} onPress={(e) => e.stopPropagation()}>
            <View style={styles.confirmHeaderRow}>
              <View style={[styles.kpiIconBox, { backgroundColor: '#DCFCE7' }]}>
                <RefreshCw size={16} color="#15803D" />
              </View>
              <AppText style={styles.confirmTitle}>Reconcile Pending Payments</AppText>
            </View>

            <AppText style={styles.confirmBody}>
              This will query payment gateways for up to 100 unresolved pending and initiated
              transactions{unresolvedCount > 0 ? ` (${unresolvedCount} currently unresolved)` : ''} and
              synchronize authoritative backend statuses and summaries.
            </AppText>

            <View style={styles.confirmActions}>
              <TouchableOpacity
                style={styles.modalSecondaryBtn}
                onPress={() => setShowReconcileConfirm(false)}
                disabled={isBatchReconciling}
              >
                <AppText style={styles.modalSecondaryBtnText}>Cancel</AppText>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.modalPrimaryBtn, isBatchReconciling && { opacity: 0.7 }]}
                onPress={handleConfirmBatchReconcile}
                disabled={isBatchReconciling}
              >
                {isBatchReconciling ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <AppText style={styles.modalPrimaryBtnText}>Run Reconciliation</AppText>
                )}
              </TouchableOpacity>
            </View>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Transaction Details & Audit History Modal */}
      <Modal
        visible={selectedPayment !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setSelectedPayment(null)}
      >
        <Pressable style={styles.modalBackdrop} onPress={() => setSelectedPayment(null)}>
          <Pressable style={styles.detailModalCard} onPress={(e) => e.stopPropagation()}>
            {selectedPayment && (() => {
              const badge = getStatusBadge(selectedPayment.status, selectedPayment.amount);
              const canReconcile = isPaymentReconcilable(selectedPayment);
              const hasRefund =
                selectedPayment.refunded_amount != null &&
                Number(selectedPayment.refunded_amount) > 0;
              const isItemReconciling = reconcilingId === selectedPayment.id;

              return (
                <>
                  {/* Modal Header */}
                  <View style={styles.detailHeader}>
                    <View style={styles.detailHeaderTextCol}>
                      <View style={styles.detailTitleRow}>
                        <AppText style={styles.detailTitle}>
                          {selectedPayment.activity_title ||
                            selectedPayment.service_name ||
                            selectedPayment.purpose_label}
                        </AppText>
                        <View style={[styles.statusBadge, { backgroundColor: badge.bg }]}>
                          <AppText style={[styles.statusText, { color: badge.color }]}>
                            {badge.label}
                          </AppText>
                        </View>
                      </View>
                      <AppText style={styles.detailSubtitle}>
                        {selectedPayment.reference}
                      </AppText>
                    </View>
                    <TouchableOpacity
                      onPress={() => setSelectedPayment(null)}
                      style={styles.modalCloseIconBtn}
                      accessibilityLabel="Close transaction details"
                    >
                      <X size={18} color="#475569" />
                    </TouchableOpacity>
                  </View>

                  <ScrollView
                    style={styles.detailScroll}
                    contentContainerStyle={styles.detailScrollContent}
                    showsVerticalScrollIndicator={false}
                  >
                    {/* Financial Overview */}
                    <View style={styles.detailSection}>
                      <AppText style={styles.detailSectionTitle}>Financial Details</AppText>
                      <View style={styles.detailRow}>
                        <AppText style={styles.detailLabel}>Amount</AppText>
                        <AppText style={styles.detailValueStrong}>
                          {formatCurrency(selectedPayment.amount, selectedPayment.currency)}
                        </AppText>
                      </View>
                      {hasRefund && (
                        <View style={styles.detailRow}>
                          <AppText style={styles.detailLabel}>Refunded Amount</AppText>
                          <AppText style={[styles.detailValue, { color: '#6D28D9' }]}>
                            {formatCurrency(selectedPayment.refunded_amount!, selectedPayment.currency)}
                          </AppText>
                        </View>
                      )}
                      {selectedPayment.refund_reason && (
                        <View style={styles.detailRow}>
                          <AppText style={styles.detailLabel}>Refund Reason</AppText>
                          <AppText style={styles.detailValue}>
                            {selectedPayment.refund_reason}
                          </AppText>
                        </View>
                      )}
                      <View style={styles.detailRow}>
                        <AppText style={styles.detailLabel}>Gateway</AppText>
                        <AppText style={styles.detailValue}>
                          {selectedPayment.provider ? selectedPayment.provider.toUpperCase() : '—'}
                        </AppText>
                      </View>
                      <View style={styles.detailRow}>
                        <AppText style={styles.detailLabel}>Method</AppText>
                        <AppText style={styles.detailValue}>
                          {selectedPayment.payment_method_label || selectedPayment.payment_method}
                        </AppText>
                      </View>
                      <View style={styles.detailRow}>
                        <AppText style={styles.detailLabel}>Service Type</AppText>
                        <AppText style={styles.detailValue}>
                          {selectedPayment.purpose_label || selectedPayment.purpose}
                        </AppText>
                      </View>
                      <View style={styles.detailRow}>
                        <AppText style={styles.detailLabel}>Fulfillment</AppText>
                        <AppText style={styles.detailValue}>
                          {selectedPayment.fulfillment_status}
                        </AppText>
                      </View>
                    </View>

                    {/* Club & Customer */}
                    <View style={styles.detailSection}>
                      <AppText style={styles.detailSectionTitle}>Club & Customer</AppText>
                      <View style={styles.detailRow}>
                        <AppText style={styles.detailLabel}>Club</AppText>
                        <AppText style={styles.detailValue}>
                          {selectedPayment.club_name || '—'}
                        </AppText>
                      </View>
                      <View style={styles.detailRow}>
                        <AppText style={styles.detailLabel}>Player</AppText>
                        <AppText style={styles.detailValue}>
                          {selectedPayment.player_name || '—'}
                        </AppText>
                      </View>
                      <View style={styles.detailRow}>
                        <AppText style={styles.detailLabel}>Email</AppText>
                        <AppText style={styles.detailValue}>
                          {selectedPayment.player_email || '—'}
                        </AppText>
                      </View>
                    </View>

                    {/* Gateway References & Timestamps */}
                    <View style={styles.detailSection}>
                      <AppText style={styles.detailSectionTitle}>References & Timeline</AppText>
                      <View style={styles.detailRow}>
                        <AppText style={styles.detailLabel}>Reference</AppText>
                        <AppText style={styles.detailValueMono}>
                          {selectedPayment.reference}
                        </AppText>
                      </View>
                      {selectedPayment.provider_order_id && (
                        <View style={styles.detailRow}>
                          <AppText style={styles.detailLabel}>Order ID</AppText>
                          <AppText style={styles.detailValueMono}>
                            {selectedPayment.provider_order_id}
                          </AppText>
                        </View>
                      )}
                      {selectedPayment.provider_payment_id && (
                        <View style={styles.detailRow}>
                          <AppText style={styles.detailLabel}>Payment ID</AppText>
                          <AppText style={styles.detailValueMono}>
                            {selectedPayment.provider_payment_id}
                          </AppText>
                        </View>
                      )}
                      <View style={styles.detailRow}>
                        <AppText style={styles.detailLabel}>Created</AppText>
                        <AppText style={styles.detailValue}>
                          {formatDateTimeShort(selectedPayment.created_at)}
                        </AppText>
                      </View>
                      {selectedPayment.paid_at && (
                        <View style={styles.detailRow}>
                          <AppText style={styles.detailLabel}>Paid At</AppText>
                          <AppText style={styles.detailValue}>
                            {formatDateTimeShort(selectedPayment.paid_at)}
                          </AppText>
                        </View>
                      )}
                      {selectedPayment.reconciled_at && (
                        <View style={styles.detailRow}>
                          <AppText style={styles.detailLabel}>Last Reconciled</AppText>
                          <AppText style={styles.detailValue}>
                            {formatDateTimeShort(selectedPayment.reconciled_at)} ({selectedPayment.reconciliation_attempts} attempts)
                          </AppText>
                        </View>
                      )}
                      {(selectedPayment.failure_reason || selectedPayment.last_reconciliation_error) && (
                        <View style={styles.errorLine}>
                          <AlertCircle size={13} color="#B91C1C" style={styles.errorLineIcon} />
                          <AppText style={styles.errorLineText}>
                            {selectedPayment.failure_reason || selectedPayment.last_reconciliation_error}
                          </AppText>
                        </View>
                      )}
                    </View>

                    {/* Immutable Audit History */}
                    <View style={styles.detailSection}>
                      <View style={styles.auditSectionHeader}>
                        <History size={14} color="#0D5C46" />
                        <AppText style={styles.detailSectionTitle}>Audit Trail</AppText>
                      </View>
                      {isAuditLoading ? (
                        <View style={styles.auditLoadingRow}>
                          <ActivityIndicator size="small" color="#0D5C46" />
                          <AppText style={styles.auditSubText}>Loading lifecycle events...</AppText>
                        </View>
                      ) : auditError ? (
                        <AppText style={styles.auditErrorText}>{auditError}</AppText>
                      ) : auditLogs.length === 0 ? (
                        <AppText style={styles.auditSubText}>
                          No lifecycle transitions logged yet.
                        </AppText>
                      ) : (
                        <View style={styles.auditList}>
                          {auditLogs.map((log) => (
                            <View key={log.id} style={styles.auditRow}>
                              <View style={styles.auditTopRow}>
                                <AppText style={styles.auditTransition}>
                                  {log.from_status ? `${log.from_status} → ` : ''}
                                  {log.to_status}
                                </AppText>
                                <AppText style={styles.auditTime}>
                                  {formatDateTimeShort(log.created_at)}
                                </AppText>
                              </View>
                              <AppText style={styles.auditSource}>
                                Source: {log.trigger_source}
                                {log.provider_status ? ` • Gateway: ${log.provider_status}` : ''}
                              </AppText>
                              {log.message ? (
                                <AppText style={styles.auditMessage}>{log.message}</AppText>
                              ) : null}
                            </View>
                          ))}
                        </View>
                      )}
                    </View>
                  </ScrollView>

                  {/* Modal Footer Actions */}
                  <View style={styles.detailFooter}>
                    {canReconcile && selectedPayment.provider_order_id && (
                      <TouchableOpacity
                        style={[styles.modalPrimaryBtn, isItemReconciling && { opacity: 0.7 }]}
                        onPress={() => handleReconcileSingle(selectedPayment.id)}
                        disabled={isItemReconciling || isBatchReconciling}
                      >
                        {isItemReconciling ? (
                          <ActivityIndicator size="small" color="#FFFFFF" />
                        ) : (
                          <>
                            <RefreshCw size={14} color="#FFFFFF" />
                            <AppText style={styles.modalPrimaryBtnText}>Reconcile Now</AppText>
                          </>
                        )}
                      </TouchableOpacity>
                    )}
                    <TouchableOpacity
                      style={styles.modalSecondaryBtn}
                      onPress={() => setSelectedPayment(null)}
                    >
                      <AppText style={styles.modalSecondaryBtnText}>Close</AppText>
                    </TouchableOpacity>
                  </View>
                </>
              );
            })()}
          </Pressable>
        </Pressable>
      </Modal>
    </PlatformShell>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingTop: 4,
    paddingBottom: 24,
    gap: 14,
    minWidth: 0,
  },
  headerSection: {
    paddingHorizontal: 2,
    gap: 4,
  },
  screenTitle: {
    fontSize: 25,
    fontWeight: '700',
    color: '#0F172A',
    letterSpacing: -0.4,
    lineHeight: 30,
  },
  screenSubtitle: {
    fontSize: 13.5,
    color: '#64748B',
    lineHeight: 19,
  },
  bannerBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  bannerBoxSuccess: {
    backgroundColor: '#ECFDF5',
    borderColor: '#A7F3D0',
  },
  bannerBoxError: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
  },
  bannerText: {
    flex: 1,
    minWidth: 0,
    fontSize: 12.5,
    fontWeight: '600',
    lineHeight: 18,
  },
  bannerTextSuccess: {
    color: '#065F46',
  },
  bannerTextError: {
    color: '#B91C1C',
  },

  // ─── Summary Grid ───────────────────────────────────────────────────────────
  kpiGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: 10,
    columnGap: 10,
  },
  kpiCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 13,
    borderWidth: 1,
    borderColor: '#F1F5F9',
    gap: 6,
    minWidth: 0,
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
  kpiCardHalf: {
    width: '48.2%',
  },
  kpiCardThird: {
    width: '32%',
  },
  kpiCardFull: {
    width: '100%',
  },
  kpiHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minWidth: 0,
  },
  kpiIconBox: {
    width: 28,
    height: 28,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  kpiLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: '#475569',
    textTransform: 'uppercase',
    letterSpacing: 0.3,
    flexShrink: 1,
  },
  kpiValue: {
    fontSize: 19,
    lineHeight: 24,
    fontWeight: '700',
    color: '#0F172A',
    letterSpacing: -0.3,
  },
  kpiSub: {
    fontSize: 11.5,
    lineHeight: 16,
    color: '#64748B',
  },

  // ─── Toolbar: Search & Batch Reconcile ─────────────────────────────────────
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  toolbarStacked: {
    flexDirection: 'column',
    alignItems: 'stretch',
    gap: 8,
  },
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 12,
    height: 40,
    minWidth: 0,
  },
  searchWrapFlex: {
    flex: 1,
  },
  searchIcon: {
    flexShrink: 0,
  },
  searchInput: {
    flex: 1,
    minWidth: 0,
    fontSize: 13,
    color: '#0F172A',
    paddingVertical: 0,
  },
  batchReconcileBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    height: 40,
    paddingHorizontal: 14,
    borderRadius: 10,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    flexShrink: 0,
  },
  batchReconcileBtnMobile: {
    alignSelf: 'flex-start',
  },
  batchReconcileBtnDisabled: {
    opacity: 0.65,
  },
  batchReconcileText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0D5C46',
  },
  unresolvedPill: {
    backgroundColor: '#0D5C46',
    borderRadius: 999,
    paddingHorizontal: 6,
    paddingVertical: 1,
    minWidth: 18,
    alignItems: 'center',
  },
  unresolvedPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#FFFFFF',
  },

  // ─── Status Filters (Wrapping Compact Strip) ────────────────────────────────
  filterGroup: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
  },
  filterChip: {
    paddingHorizontal: 10,
    paddingVertical: 5.5,
    borderRadius: 9,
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

  // ─── Results Header ─────────────────────────────────────────────────────────
  resultsBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 2,
  },
  resultsCountText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#64748B',
  },
  resetFiltersText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#0D5C46',
  },

  // ─── Transaction Cards ──────────────────────────────────────────────────────
  list: {
    gap: 10,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    gap: 10,
    minWidth: 0,
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 10,
    minWidth: 0,
  },
  cardTitleBlock: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  itemTitle: {
    fontSize: 14.5,
    lineHeight: 20,
    fontWeight: '700',
    color: '#0F172A',
  },
  itemSub: {
    fontSize: 12,
    lineHeight: 17,
    color: '#64748B',
  },
  statusBadge: {
    paddingHorizontal: 9,
    paddingVertical: 3.5,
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
  amountGroup: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    gap: 6,
    minWidth: 0,
  },
  amount: {
    fontSize: 16.5,
    fontWeight: '700',
    color: '#0F172A',
  },
  refundedInlineText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: '#6D28D9',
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
    maxWidth: '100%',
    flexShrink: 1,
  },
  methodText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#475569',
    flexShrink: 1,
  },
  errorLine: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
    backgroundColor: '#FEF2F2',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  errorLineIcon: {
    flexShrink: 0,
    marginTop: 2,
  },
  errorLineText: {
    flex: 1,
    minWidth: 0,
    fontSize: 11.5,
    lineHeight: 16,
    color: '#B91C1C',
  },
  cardFooter: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
    paddingTop: 9,
    gap: 8,
  },
  refCol: {
    flex: 1,
    minWidth: 150,
    gap: 2,
  },
  refText: {
    fontSize: 11,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    color: '#64748B',
  },
  dateText: {
    fontSize: 11,
    color: '#94A3B8',
  },
  cardActionGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 0,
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
    fontSize: 11.5,
    fontWeight: '700',
    color: '#0D5C46',
  },
  detailsHint: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  detailsHintText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: '#64748B',
  },

  // ─── Pagination ─────────────────────────────────────────────────────────────
  loadMoreWrap: {
    alignItems: 'center',
    paddingTop: 4,
  },
  loadMoreBtn: {
    paddingHorizontal: 18,
    paddingVertical: 9,
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  loadMoreText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: '#0D5C46',
  },

  // ─── Modals (Confirm + Details) ──────────────────────────────────────────────
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  confirmModalCard: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 18,
    gap: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  confirmHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  confirmTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#0F172A',
    flex: 1,
  },
  confirmBody: {
    fontSize: 13,
    lineHeight: 19,
    color: '#475569',
  },
  confirmActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: 10,
    marginTop: 4,
  },
  detailModalCard: {
    width: '100%',
    maxWidth: 560,
    maxHeight: '88%',
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  detailHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 12,
    padding: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
    backgroundColor: '#F8FAF9',
  },
  detailHeaderTextCol: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  detailTitleRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
  },
  detailTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#0F172A',
    flexShrink: 1,
  },
  detailSubtitle: {
    fontSize: 11.5,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    color: '#64748B',
  },
  modalCloseIconBtn: {
    width: 32,
    height: 32,
    borderRadius: 8,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  detailScroll: {
    flexShrink: 1,
  },
  detailScrollContent: {
    padding: 16,
    gap: 14,
  },
  detailSection: {
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    gap: 8,
  },
  detailSectionTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: '#0F172A',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  detailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 12,
  },
  detailLabel: {
    fontSize: 12.5,
    color: '#64748B',
    flexShrink: 0,
  },
  detailValue: {
    fontSize: 12.5,
    fontWeight: '600',
    color: '#0F172A',
    flex: 1,
    minWidth: 0,
    textAlign: 'right',
  },
  detailValueStrong: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0F172A',
    flex: 1,
    minWidth: 0,
    textAlign: 'right',
  },
  detailValueMono: {
    fontSize: 11.5,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    color: '#0F172A',
    flex: 1,
    minWidth: 0,
    textAlign: 'right',
  },
  auditSectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  auditLoadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  auditSubText: {
    fontSize: 12,
    color: '#64748B',
  },
  auditErrorText: {
    fontSize: 12,
    color: '#B91C1C',
  },
  auditList: {
    gap: 8,
  },
  auditRow: {
    backgroundColor: '#FFFFFF',
    borderRadius: 8,
    padding: 9,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    gap: 3,
  },
  auditTopRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: 6,
  },
  auditTransition: {
    fontSize: 12,
    fontWeight: '700',
    color: '#0F172A',
  },
  auditTime: {
    fontSize: 11,
    color: '#64748B',
  },
  auditSource: {
    fontSize: 11,
    color: '#475569',
  },
  auditMessage: {
    fontSize: 11.5,
    color: '#64748B',
  },
  detailFooter: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: 10,
    padding: 14,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
    backgroundColor: '#F8FAF9',
  },
  modalPrimaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 40,
    paddingHorizontal: 16,
    borderRadius: 10,
    backgroundColor: '#0D5C46',
  },
  modalPrimaryBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  modalSecondaryBtn: {
    height: 40,
    paddingHorizontal: 16,
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalSecondaryBtnText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#334155',
  },
});
