/**
 * Pickleball — Platform Admin Legal & Help Shared UI Components
 *
 * Unified design system components shared across all five legal & help management pages:
 * 1. LegalPageHeader: Clean compact toolbar with optional meta label and primary/icon actions.
 * 2. LegalStatusBadge: Standardized status pills for Published, Draft, Archived, and Active states.
 * 3. LegalAudienceBadge: Clean muted pills for Player, Club, and All-Audience tags.
 * 4. LegalFilterToolbar: Clean search bar, refresh icon, and single-row horizontal filter pills.
 * 5. LegalRecordCard: Clean card with status + inline context, title, excerpt, and balanced actions.
 * 6. LegalEmptyState: Consistent empty-state indicator with icon, title, description, and action button.
 * 7. LegalPreviewModal: Full reading modal for articles and legal documents.
 * 8. LegalPublishConfirmModal: Confirmation modal prior to releasing terms/policy updates live.
 */

import React from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import {
  AlertCircle,
  AlertTriangle,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock,
  Eye,
  FileText,
  Filter,
  Plus,
  RefreshCw,
  Search,
  Send,
  X,
} from 'lucide-react-native';

import { AppText } from '@/components/AppText';
import { SearchInput } from '@/components/SearchInput';
import { Colors, Radius, Spacing, Typography } from '@/theme';

// ─── 1. PAGE HEADER ──────────────────────────────────────────────────────────

export interface LegalPageHeaderProps {
  title: string;
  subtitle: string;
  icon?: any;
  onBack: () => void;
  primaryAction?: {
    label: string;
    icon?: any;
    onPress: () => void;
    disabled?: boolean;
    loading?: boolean;
  };
  secondaryAction?: {
    label: string;
    icon?: any;
    onPress: () => void;
    disabled?: boolean;
  };
}

export function LegalPageHeader({
  subtitle,
  primaryAction,
  secondaryAction,
}: LegalPageHeaderProps) {
  return (
    <View style={styles.headerContainer}>
      <View style={styles.headerContentRow}>
        {subtitle ? (
          <View style={styles.headerTextGroup}>
            <AppText style={styles.headerSubtitle}>{subtitle}</AppText>
          </View>
        ) : (
          <View style={styles.headerSpacer} />
        )}

        {(primaryAction || secondaryAction) && (
          <View style={styles.headerActionsGroup}>
            {secondaryAction && (
              <TouchableOpacity
                style={styles.btnIconSecondary}
                onPress={secondaryAction.onPress}
                disabled={secondaryAction.disabled}
                activeOpacity={0.7}
                accessibilityLabel={secondaryAction.label}
              >
                {secondaryAction.icon && (
                  <secondaryAction.icon size={15} color="#475569" strokeWidth={2} />
                )}
              </TouchableOpacity>
            )}

            {primaryAction && (
              <TouchableOpacity
                style={[
                  styles.btnPrimary,
                  primaryAction.disabled && styles.btnDisabled,
                ]}
                onPress={primaryAction.onPress}
                disabled={primaryAction.disabled || primaryAction.loading}
                activeOpacity={0.8}
                accessibilityLabel={primaryAction.label}
              >
                {primaryAction.loading ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <>
                    {primaryAction.icon ? (
                      <primaryAction.icon size={14} color="#FFFFFF" strokeWidth={2.4} />
                    ) : (
                      <Plus size={14} color="#FFFFFF" strokeWidth={2.4} />
                    )}
                    <AppText style={styles.btnPrimaryText}>{primaryAction.label}</AppText>
                  </>
                )}
              </TouchableOpacity>
            )}
          </View>
        )}
      </View>
    </View>
  );
}

// ─── 2. STATUS BADGE ─────────────────────────────────────────────────────────

export interface LegalStatusBadgeProps {
  status: 'published' | 'draft' | 'archived' | 'active' | string;
  size?: 'sm' | 'md';
}

export function LegalStatusBadge({ status, size = 'sm' }: LegalStatusBadgeProps) {
  const norm = (status || '').toLowerCase().trim();
  const isPublished = norm === 'published' || norm === 'active';
  const isDraft = norm === 'draft';

  return (
    <View
      style={[
        styles.badgeBase,
        size === 'md' && styles.badgeMedium,
        isPublished
          ? styles.badgePublished
          : isDraft
            ? styles.badgeDraft
            : styles.badgeArchived,
      ]}
    >
      {isPublished ? (
        <CheckCircle2 size={size === 'md' ? 12 : 10} color="#15803D" strokeWidth={2.4} />
      ) : isDraft ? (
        <Clock size={size === 'md' ? 12 : 10} color="#D97706" strokeWidth={2.4} />
      ) : null}
      <AppText
        style={[
          styles.badgeText,
          size === 'md' && styles.badgeTextMedium,
          isPublished
            ? styles.badgeTextPublished
            : isDraft
              ? styles.badgeTextDraft
              : styles.badgeTextArchived,
        ]}
      >
        {isPublished ? 'Published' : isDraft ? 'Draft' : 'Archived'}
      </AppText>
    </View>
  );
}

// ─── 3. AUDIENCE BADGE ───────────────────────────────────────────────────────

export function LegalAudienceBadge({ audience }: { audience?: string }) {
  const norm = (audience || 'all').toLowerCase().trim();
  const label =
    norm === 'player'
      ? 'Players'
      : norm === 'club'
        ? 'Clubs'
        : 'All Users';

  return (
    <View style={styles.audienceBadge}>
      <AppText style={styles.audienceBadgeText}>{label}</AppText>
    </View>
  );
}

// ─── 4. FILTER TOOLBAR ───────────────────────────────────────────────────────

export interface LegalFilterToolbarProps {
  searchQuery: string;
  onSearchChange: (q: string) => void;
  searchPlaceholder?: string;
  audienceFilter?: 'all' | 'player' | 'club';
  onAudienceChange?: (aud: 'all' | 'player' | 'club') => void;
  statusFilter?: 'all' | 'published' | 'draft';
  onStatusChange?: (st: 'all' | 'published' | 'draft') => void;
  onRefresh?: () => void;
  isRefreshing?: boolean;
}

export function LegalFilterToolbar({
  searchQuery,
  onSearchChange,
  searchPlaceholder = 'Search records...',
  audienceFilter,
  onAudienceChange,
  statusFilter,
  onStatusChange,
  onRefresh,
  isRefreshing = false,
}: LegalFilterToolbarProps) {
  return (
    <View style={styles.toolbarContainer}>
      {/* Clean Search Row */}
      <View style={styles.searchRow}>
        <SearchInput
          containerStyle={styles.searchBar}
          inputStyle={styles.searchInput}
          iconSize={16}
          iconColor="#94A3B8"
          clearIconSize={14}
          clearIconColor="#94A3B8"
          clearButtonStyle={styles.searchClearBtn}
          placeholder={searchPlaceholder}
          placeholderTextColor="#94A3B8"
          value={searchQuery}
          onChangeText={onSearchChange}
          clearAccessibilityLabel="Clear records search"
        />

        {onRefresh && (
          <TouchableOpacity
            style={styles.refreshBtn}
            onPress={onRefresh}
            disabled={isRefreshing}
            activeOpacity={0.7}
            accessibilityLabel="Refresh records"
          >
            <RefreshCw
              size={15}
              color="#475569"
              style={isRefreshing ? styles.spinningIcon : undefined}
            />
          </TouchableOpacity>
        )}
      </View>

      {/* Single-Row Scrollable Filter Chips */}
      {(onAudienceChange || onStatusChange) && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.filterPillsScrollContent}
        >
          {onAudienceChange &&
            (['all', 'player', 'club'] as const).map((aud) => {
              const isSel = (audienceFilter || 'all') === aud;
              return (
                <TouchableOpacity
                  key={`aud-${aud}`}
                  style={[styles.pillBtn, isSel && styles.pillBtnActive]}
                  onPress={() => onAudienceChange(aud)}
                  activeOpacity={0.7}
                >
                  <AppText style={[styles.pillBtnText, isSel && styles.pillBtnTextActive]}>
                    {aud === 'all' ? 'All Audiences' : aud === 'player' ? 'Players' : 'Clubs'}
                  </AppText>
                </TouchableOpacity>
              );
            })}

          {onAudienceChange && onStatusChange && <View style={styles.filterDivider} />}

          {onStatusChange &&
            (['all', 'published', 'draft'] as const).map((st) => {
              const isSel = (statusFilter || 'all') === st;
              return (
                <TouchableOpacity
                  key={`st-${st}`}
                  style={[styles.pillBtn, isSel && styles.pillBtnActive]}
                  onPress={() => onStatusChange(st)}
                  activeOpacity={0.7}
                >
                  <AppText style={[styles.pillBtnText, isSel && styles.pillBtnTextActive]}>
                    {st === 'all' ? 'All Status' : st === 'published' ? 'Published' : 'Draft'}
                  </AppText>
                </TouchableOpacity>
              );
            })}
        </ScrollView>
      )}
    </View>
  );
}

// ─── 5. STANDARDIZED RECORD CARD ─────────────────────────────────────────────

export interface CardActionItem {
  label: string;
  icon?: any;
  onPress: () => void;
  variant?: 'default' | 'primary' | 'danger';
}

export interface LegalRecordCardProps {
  title: string;
  status?: string;
  categoryName?: string | null;
  audience?: string;
  excerpt?: string;
  metaInfo?: string;
  actions: CardActionItem[];
  onPressTitle?: () => void;
  isExpanded?: boolean;
}

export function LegalRecordCard({
  title,
  status,
  categoryName,
  audience,
  excerpt,
  metaInfo,
  actions,
  onPressTitle,
  isExpanded,
}: LegalRecordCardProps) {
  const audienceText =
    audience === 'player' ? 'Players' : audience === 'club' ? 'Clubs' : audience ? 'All Users' : null;
  const contextParts = [categoryName, audienceText, metaInfo].filter(Boolean);

  return (
    <View style={styles.recordCard}>
      {/* 1. Header Metadata Row (Status Pill + Clean Inline Context) */}
      {(status || contextParts.length > 0) && (
        <View style={styles.cardHeaderRow}>
          {status && <LegalStatusBadge status={status} size="sm" />}
          {contextParts.length > 0 && (
            <AppText style={styles.cardContextText} numberOfLines={1}>
              {contextParts.join(' · ')}
            </AppText>
          )}
        </View>
      )}

      {/* 2. Title / Question */}
      {onPressTitle ? (
        <TouchableOpacity
          onPress={onPressTitle}
          activeOpacity={0.7}
          style={styles.cardTitleWrap}
        >
          <AppText style={styles.cardTitleText}>{title}</AppText>
        </TouchableOpacity>
      ) : (
        <View style={styles.cardTitleWrap}>
          <AppText style={styles.cardTitleText}>{title}</AppText>
        </View>
      )}

      {/* 3. Content Excerpt */}
      {excerpt ? (
        <AppText
          style={styles.cardExcerptText}
          numberOfLines={isExpanded ? undefined : 2}
        >
          {excerpt}
        </AppText>
      ) : null}

      {/* 4. Clean Footer Actions Row */}
      <View style={styles.cardFooterActionsRow}>
        {onPressTitle ? (
          <TouchableOpacity
            style={styles.cardExpandToggleBtn}
            onPress={onPressTitle}
            activeOpacity={0.7}
          >
            {isExpanded ? (
              <ChevronUp size={14} color="#15803D" strokeWidth={2.2} />
            ) : (
              <ChevronDown size={14} color="#15803D" strokeWidth={2.2} />
            )}
            <AppText style={styles.cardExpandToggleText}>
              {isExpanded ? 'Hide' : 'Read more'}
            </AppText>
          </TouchableOpacity>
        ) : (
          <View />
        )}

        <View style={styles.cardActionButtonsRow}>
          {actions.map((act, idx) => {
            const IconC = act.icon;
            const isDanger = act.variant === 'danger';
            const isPrimary = act.variant === 'primary';
            return (
              <TouchableOpacity
                key={idx}
                style={[
                  styles.cardActionBtn,
                  isDanger && styles.cardActionBtnDanger,
                  isPrimary && styles.cardActionBtnPrimary,
                ]}
                onPress={act.onPress}
                activeOpacity={0.7}
                accessibilityLabel={act.label}
              >
                {IconC && (
                  <IconC
                    size={13}
                    color={isDanger ? '#DC2626' : isPrimary ? '#15803D' : '#475569'}
                    strokeWidth={2}
                  />
                )}
                <AppText
                  style={[
                    styles.cardActionBtnText,
                    isDanger && styles.cardActionBtnTextDanger,
                    isPrimary && styles.cardActionBtnTextPrimary,
                  ]}
                >
                  {act.label}
                </AppText>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>
    </View>
  );
}

// ─── 6. EMPTY STATE ──────────────────────────────────────────────────────────

export function LegalEmptyState({
  icon: IconComponent = FileText,
  title,
  description,
  actionLabel,
  onAction,
}: {
  icon?: any;
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <View style={styles.emptyContainer}>
      <View style={styles.emptyIconCircle}>
        <IconComponent size={22} color="#94A3B8" />
      </View>
      <AppText style={styles.emptyTitle}>{title}</AppText>
      <AppText style={styles.emptyDescription}>{description}</AppText>
      {actionLabel && onAction && (
        <TouchableOpacity style={styles.emptyButton} onPress={onAction} activeOpacity={0.8}>
          <Plus size={13} color="#15803D" strokeWidth={2.4} />
          <AppText style={styles.emptyButtonText}>{actionLabel}</AppText>
        </TouchableOpacity>
      )}
    </View>
  );
}

// ─── 7. PREVIEW MODAL ────────────────────────────────────────────────────────

export function LegalPreviewModal({
  visible,
  title,
  subtitle,
  content,
  onClose,
}: {
  visible: boolean;
  title?: string;
  subtitle?: string;
  content?: string;
  onClose: () => void;
}) {
  return (
    <Modal visible={visible} transparent animationType="fade">
      <View style={styles.modalOverlay}>
        <View style={styles.previewModalCard}>
          <View style={styles.previewModalHeader}>
            <View style={styles.previewTitleGroup}>
              <AppText style={styles.previewHeaderTitle} numberOfLines={2}>
                {title || 'Document Preview'}
              </AppText>
              {subtitle && <AppText style={styles.previewHeaderSubtitle}>{subtitle}</AppText>}
            </View>
            <TouchableOpacity onPress={onClose} style={styles.modalCloseBtn} accessibilityLabel="Close">
              <X size={16} color="#64748B" />
            </TouchableOpacity>
          </View>

          <ScrollView style={styles.previewModalBody} showsVerticalScrollIndicator={false}>
            <AppText style={styles.previewBodyText}>
              {content || 'No content available to preview.'}
            </AppText>
          </ScrollView>

          <View style={styles.previewModalFooter}>
            <TouchableOpacity style={styles.btnPrimary} onPress={onClose}>
              <AppText style={styles.btnPrimaryText}>Close Preview</AppText>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

// ─── 8. PUBLISH CONFIRM MODAL ────────────────────────────────────────────────

export function LegalPublishConfirmModal({
  visible,
  documentTitle,
  versionString,
  requiresRenewedAcceptance,
  isSubmitting,
  onConfirm,
  onCancel,
}: {
  visible: boolean;
  documentTitle: string;
  versionString: string;
  requiresRenewedAcceptance?: boolean;
  isSubmitting: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Modal visible={visible} transparent animationType="fade">
      <View style={styles.modalOverlay}>
        <View style={styles.confirmModalCard}>
          <View style={styles.confirmHeader}>
            <View style={styles.confirmIconWrap}>
              <Send size={16} color="#15803D" strokeWidth={2.4} />
            </View>
            <View style={styles.confirmTitleCol}>
              <AppText style={styles.confirmTitle}>Publish Version {versionString}</AppText>
              <AppText style={styles.confirmSubtitle}>
                Make this the active legal document platform-wide
              </AppText>
            </View>
            <TouchableOpacity onPress={onCancel} style={styles.modalCloseBtn} accessibilityLabel="Close">
              <X size={16} color="#64748B" />
            </TouchableOpacity>
          </View>

          <View style={styles.confirmBody}>
            <View style={styles.confirmWarningBox}>
              <AlertTriangle size={15} color="#D97706" />
              <AppText style={styles.confirmWarningText}>
                Publishing Version {versionString} will immediately replace the current active
                version and archive it.
                {requiresRenewedAcceptance
                  ? ' Users will be required to re-accept this document upon their next session.'
                  : ' This update does not enforce mandatory re-acceptance.'}
              </AppText>
            </View>

            <View style={styles.confirmSummaryRow}>
              <AppText style={styles.confirmSummaryLabel}>Document:</AppText>
              <AppText style={styles.confirmSummaryValue}>{documentTitle}</AppText>
            </View>

            <View style={styles.confirmSummaryRow}>
              <AppText style={styles.confirmSummaryLabel}>New Version:</AppText>
              <AppText style={styles.confirmSummaryValue}>v{versionString}</AppText>
            </View>

            <View style={styles.confirmSummaryRow}>
              <AppText style={styles.confirmSummaryLabel}>Effective Date:</AppText>
              <AppText style={styles.confirmSummaryValue}>Immediate (Today)</AppText>
            </View>
          </View>

          <View style={styles.confirmActionsRow}>
            <TouchableOpacity style={styles.btnSecondary} onPress={onCancel} disabled={isSubmitting}>
              <AppText style={styles.btnSecondaryText}>Cancel</AppText>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.btnPrimary, styles.btnPublishGreen]}
              onPress={onConfirm}
              disabled={isSubmitting}
            >
              {isSubmitting ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <AppText style={styles.btnPrimaryText}>Confirm & Publish</AppText>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

// ─── STYLES ──────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  // ─── Header ───────────────────────────────────────────────────────────────
  headerContainer: {
    marginBottom: 14,
  },
  headerContentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    flexWrap: 'wrap',
  },
  headerTextGroup: {
    flex: 1,
    minWidth: 160,
  },
  headerSpacer: {
    flex: 1,
  },
  headerSubtitle: {
    fontSize: 13.5,
    color: '#64748B',
    lineHeight: 19,
    fontWeight: '400',
  },
  headerActionsGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 0,
  },

  // ─── Buttons ──────────────────────────────────────────────────────────────
  btnPrimary: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 36,
    paddingHorizontal: 14,
    borderRadius: 10,
    backgroundColor: '#15803D',
  },
  btnPrimaryText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#FFFFFF',
  },
  btnIconSecondary: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnSecondary: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    height: 34,
    paddingHorizontal: 12,
    borderRadius: 9,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  btnSecondaryText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: '#0F2E28',
  },
  btnDisabled: {
    opacity: 0.6,
  },
  btnPublishGreen: {
    backgroundColor: '#15803D',
  },

  // ─── Badges ───────────────────────────────────────────────────────────────
  badgeBase: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  badgeMedium: {
    paddingHorizontal: 9,
    paddingVertical: 3.5,
  },
  badgePublished: {
    backgroundColor: '#E8F6EC',
  },
  badgeDraft: {
    backgroundColor: '#FEF3C7',
  },
  badgeArchived: {
    backgroundColor: '#F1F5F9',
  },
  badgeText: {
    fontSize: 11,
    fontWeight: '600',
  },
  badgeTextMedium: {
    fontSize: 11.5,
  },
  badgeTextPublished: {
    color: '#15803D',
  },
  badgeTextDraft: {
    color: '#B45309',
  },
  badgeTextArchived: {
    color: '#64748B',
  },
  categoryChip: {
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  categoryChipText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#475569',
  },
  audienceBadge: {
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  audienceBadgeText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#475569',
  },

  // ─── Toolbar ──────────────────────────────────────────────────────────────
  toolbarContainer: {
    gap: 10,
    marginBottom: 14,
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  searchBar: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    paddingHorizontal: 12,
    height: 42,
    gap: 8,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    color: '#0F2E28',
    height: '100%',
  },
  searchClearBtn: {
    padding: 4,
  },
  filterPillsScrollContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingRight: 8,
  },
  filterDivider: {
    width: 1,
    height: 18,
    backgroundColor: '#E2E8F0',
    marginHorizontal: 4,
  },
  pillBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  pillBtnActive: {
    backgroundColor: '#ECFDF5',
    borderColor: '#86EFAC',
  },
  pillBtnText: {
    fontSize: 12.5,
    fontWeight: '500',
    color: '#64748B',
  },
  pillBtnTextActive: {
    color: '#15803D',
    fontWeight: '600',
  },
  refreshBtn: {
    width: 42,
    height: 42,
    borderRadius: 12,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  spinningIcon: {
    opacity: 0.5,
  },

  // ─── Record Card ──────────────────────────────────────────────────────────
  recordCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 14,
    padding: 16,
    gap: 8,
    ...Platform.select({
      web: { boxShadow: '0 1px 3px rgba(15, 46, 40, 0.04)' },
      default: { elevation: 1 },
    }),
  },
  cardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  cardContextText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '500',
    color: '#64748B',
  },
  cardTitleWrap: {
    marginTop: 2,
  },
  cardTitleText: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0F2E28',
    lineHeight: 21,
  },
  cardExcerptText: {
    fontSize: 13.5,
    color: '#475569',
    lineHeight: 19.5,
  },
  cardFooterActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 10,
    marginTop: 4,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
    gap: 8,
  },
  cardExpandToggleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 4,
  },
  cardExpandToggleText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: '#15803D',
  },
  cardActionButtonsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  cardActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  cardActionBtnPrimary: {
    backgroundColor: '#F0FDF4',
    borderColor: '#BBF7D0',
  },
  cardActionBtnDanger: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
  },
  cardActionBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#334155',
  },
  cardActionBtnTextPrimary: {
    color: '#15803D',
  },
  cardActionBtnTextDanger: {
    color: '#DC2626',
  },

  // ─── Empty State ──────────────────────────────────────────────────────────
  emptyContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 36,
    paddingHorizontal: 20,
    backgroundColor: '#FFFFFF',
    borderRadius: 9,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  emptyIconCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 10,
  },
  emptyTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0F172A',
    marginBottom: 4,
  },
  emptyDescription: {
    fontSize: 12,
    color: '#64748B',
    textAlign: 'center',
    maxWidth: 320,
    lineHeight: 16,
    marginBottom: 12,
  },
  emptyButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#EAF8F0',
    borderWidth: 1,
    borderColor: '#BBF7D0',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 6,
  },
  emptyButtonText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#15803D',
  },

  // ─── Preview Modal ────────────────────────────────────────────────────────
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  previewModalCard: {
    width: '100%',
    maxWidth: 680,
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    maxHeight: '88%',
    overflow: 'hidden',
  },
  previewModalHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    padding: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  previewTitleGroup: {
    flex: 1,
    paddingRight: 10,
  },
  previewHeaderTitle: {
    fontSize: 15.5,
    fontWeight: '800',
    color: '#0F172A',
  },
  previewHeaderSubtitle: {
    fontSize: 11.5,
    color: '#64748B',
    marginTop: 2,
  },
  modalCloseBtn: {
    padding: 4,
  },
  previewModalBody: {
    padding: 14,
  },
  previewBodyText: {
    fontSize: 13,
    color: '#1E293B',
    lineHeight: 20,
  },
  previewModalFooter: {
    padding: 12,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
    alignItems: 'flex-end',
  },

  // ─── Confirm Publish Modal ────────────────────────────────────────────────
  confirmModalCard: {
    width: '100%',
    maxWidth: 480,
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    overflow: 'hidden',
  },
  confirmHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  confirmIconWrap: {
    width: 32,
    height: 32,
    borderRadius: 6,
    backgroundColor: '#EAF8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmTitleCol: {
    flex: 1,
  },
  confirmTitle: {
    fontSize: 14.5,
    fontWeight: '800',
    color: '#0F172A',
  },
  confirmSubtitle: {
    fontSize: 11.5,
    color: '#64748B',
    marginTop: 1,
  },
  confirmBody: {
    padding: 14,
    gap: 10,
  },
  confirmWarningBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 8,
    padding: 10,
  },
  confirmWarningText: {
    flex: 1,
    fontSize: 11.5,
    color: '#92400E',
    lineHeight: 16,
  },
  confirmSummaryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 3,
  },
  confirmSummaryLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: '#475569',
  },
  confirmSummaryValue: {
    fontSize: 12,
    fontWeight: '700',
    color: '#0F172A',
  },
  confirmActionsRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 8,
    padding: 12,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
});
