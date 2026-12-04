/**
 * ClubPolicyReaderAndHistoryModal — Clean reusable modals for:
 * 1. Previewing / Reading any club policy cleanly with LegalMarkdownBody
 * 2. Viewing immutable Version History
 * 3. Confirming Publish / Archive actions
 */

import React from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Clock,
  Send,
  ShieldCheck,
  X,
} from 'lucide-react-native';

import { AppText } from '@/components/AppText';
import { LegalMarkdownBody } from '@/components/legal/LegalMarkdownBody';
import {
  CLUB_POLICY_ACTIVITY_OPTIONS,
  type ClubPolicyVersionItem,
} from '@/services/api/clubPolicies';

function formatPolicyDate(iso?: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function getActivityLabel(key: string): string {
  return CLUB_POLICY_ACTIVITY_OPTIONS.find((a) => a.key === key)?.shortLabel || key;
}

export interface ClubPolicyReaderModalProps {
  visible: boolean;
  title: string;
  categoryLabel?: string;
  versionLabel?: string;
  effectiveDate?: string | null;
  publishedAt?: string | null;
  content: string;
  applicableActivities?: string[];
  isMandatory?: boolean;
  hasAlreadyAccepted?: boolean;
  lastAcceptedAt?: string | null;
  lastAcceptedVersionLabel?: string | null;
  onClose: () => void;
  actionButtonLabel?: string;
  onActionPress?: () => void;
}

export function ClubPolicyReaderModal({
  visible,
  title,
  categoryLabel,
  versionLabel,
  effectiveDate,
  publishedAt,
  content,
  applicableActivities,
  isMandatory,
  hasAlreadyAccepted,
  lastAcceptedAt,
  lastAcceptedVersionLabel,
  onClose,
  actionButtonLabel,
  onActionPress,
}: ClubPolicyReaderModalProps) {
  const effectiveStr = formatPolicyDate(effectiveDate || publishedAt);
  const acceptedStr = formatPolicyDate(lastAcceptedAt);

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <View style={styles.readerDialog}>
          {/* Header */}
          <View style={styles.readerHeader}>
            <View style={{ flex: 1, gap: 4 }}>
              <View style={styles.badgeRow}>
                {categoryLabel ? (
                  <View style={styles.categoryBadge}>
                    <AppText style={styles.categoryBadgeText}>{categoryLabel}</AppText>
                  </View>
                ) : null}
                {versionLabel ? (
                  <View style={styles.versionBadge}>
                    <AppText style={styles.versionBadgeText}>v{versionLabel}</AppText>
                  </View>
                ) : null}
                {typeof isMandatory === 'boolean' ? (
                  <View
                    style={[
                      styles.reqBadge,
                      isMandatory ? styles.reqBadgeMand : styles.reqBadgeInfo,
                    ]}
                  >
                    <AppText
                      style={[
                        styles.reqBadgeText,
                        isMandatory ? styles.reqBadgeTextMand : styles.reqBadgeTextInfo,
                      ]}
                    >
                      {isMandatory ? 'Acceptance Required' : 'Informational'}
                    </AppText>
                  </View>
                ) : null}
              </View>
              <AppText style={styles.readerTitle}>{title}</AppText>
              <View style={styles.metaRow}>
                {effectiveStr ? (
                  <View style={styles.metaItem}>
                    <Clock size={12} color="#647570" />
                    <AppText style={styles.metaText}>Effective {effectiveStr}</AppText>
                  </View>
                ) : null}
                {hasAlreadyAccepted ? (
                  <View style={styles.metaItem}>
                    <CheckCircle2 size={12} color="#15803D" />
                    <AppText style={[styles.metaText, { color: '#15803D', fontWeight: '600' }]}>
                      Accepted{lastAcceptedVersionLabel ? ` v${lastAcceptedVersionLabel}` : ''}
                      {acceptedStr ? ` on ${acceptedStr}` : ''}
                    </AppText>
                  </View>
                ) : null}
              </View>
            </View>
            <TouchableOpacity
              onPress={onClose}
              style={styles.closeBtn}
              accessibilityRole="button"
              accessibilityLabel="Close policy reader"
            >
              <X size={18} color="#475569" />
            </TouchableOpacity>
          </View>

          {applicableActivities && applicableActivities.length > 0 ? (
            <View style={styles.activityStrip}>
              <AppText style={styles.activityStripLabel}>Applies to:</AppText>
              {applicableActivities.map((act) => (
                <View key={act} style={styles.activityTag}>
                  <AppText style={styles.activityTagText}>{getActivityLabel(act)}</AppText>
                </View>
              ))}
            </View>
          ) : null}

          {/* Scrollable Policy Body */}
          <ScrollView
            style={styles.readerScroll}
            contentContainerStyle={styles.readerBodyContent}
          >
            <LegalMarkdownBody content={content} />
          </ScrollView>

          {/* Footer */}
          <View style={styles.readerFooter}>
            <TouchableOpacity style={styles.closeFooterBtn} onPress={onClose}>
              <AppText style={styles.closeFooterBtnText}>Close</AppText>
            </TouchableOpacity>
            {actionButtonLabel && onActionPress ? (
              <TouchableOpacity style={styles.primaryActionBtn} onPress={onActionPress}>
                <ShieldCheck size={14} color="#FFFFFF" />
                <AppText style={styles.primaryActionBtnText}>{actionButtonLabel}</AppText>
              </TouchableOpacity>
            ) : null}
          </View>
        </View>
      </View>
    </Modal>
  );
}

export interface ClubPolicyVersionHistoryModalProps {
  visible: boolean;
  policyTitle: string;
  versions: ClubPolicyVersionItem[];
  onClose: () => void;
  onInspectVersion: (version: ClubPolicyVersionItem) => void;
}

export function ClubPolicyVersionHistoryModal({
  visible,
  policyTitle,
  versions,
  onClose,
  onInspectVersion,
}: ClubPolicyVersionHistoryModalProps) {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <View style={styles.historyDialog}>
          <View style={styles.readerHeader}>
            <View style={{ flex: 1 }}>
              <AppText style={styles.readerTitle}>Version History</AppText>
              <AppText style={styles.metaText} numberOfLines={1}>
                {policyTitle}
              </AppText>
            </View>
            <TouchableOpacity
              onPress={onClose}
              style={styles.closeBtn}
              accessibilityRole="button"
              accessibilityLabel="Close version history"
            >
              <X size={18} color="#475569" />
            </TouchableOpacity>
          </View>

          <ScrollView contentContainerStyle={{ padding: 16, gap: 10 }}>
            {versions.length === 0 ? (
              <AppText style={styles.metaText}>No versions recorded yet.</AppText>
            ) : (
              versions.map((ver) => {
                const statusColor =
                  ver.status === 'published'
                    ? '#15803D'
                    : ver.status === 'draft'
                      ? '#B45309'
                      : '#64748B';
                const statusBg =
                  ver.status === 'published'
                    ? '#DCFCE7'
                    : ver.status === 'draft'
                      ? '#FEF3C7'
                      : '#F1F5F9';

                return (
                  <View key={ver.id} style={styles.versionCard}>
                    <View style={styles.versionCardTop}>
                      <View style={styles.badgeRow}>
                        <View style={styles.versionBadge}>
                          <AppText style={styles.versionBadgeText}>
                            v{ver.version_label}
                          </AppText>
                        </View>
                        <View style={[styles.statusPill, { backgroundColor: statusBg }]}>
                          <AppText style={[styles.statusPillText, { color: statusColor }]}>
                            {ver.status.charAt(0).toUpperCase() + ver.status.slice(1)}
                          </AppText>
                        </View>
                      </View>
                      <TouchableOpacity
                        style={styles.viewVerBtn}
                        onPress={() => onInspectVersion(ver)}
                      >
                        <AppText style={styles.viewVerBtnText}>Read</AppText>
                      </TouchableOpacity>
                    </View>
                    {ver.change_summary ? (
                      <AppText style={styles.changeSummaryText}>
                        {ver.change_summary}
                      </AppText>
                    ) : null}
                    <View style={styles.metaRow}>
                      <AppText style={styles.metaText}>
                        {ver.published_at
                          ? `Published ${formatPolicyDate(ver.published_at)}`
                          : `Updated ${formatPolicyDate(ver.updated_at)}`}
                      </AppText>
                      <AppText style={styles.metaText}>
                        • {ver.is_mandatory ? 'Mandatory acceptance' : 'Informational'}
                      </AppText>
                      {ver.is_mandatory ? (
                        <AppText style={styles.metaText}>
                          •{' '}
                          {ver.requires_renewed_acceptance
                            ? 'Requires re-acceptance'
                            : 'Keep prior acceptance'}
                        </AppText>
                      ) : null}
                    </View>
                  </View>
                );
              })
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

export interface ClubPolicyConfirmModalProps {
  visible: boolean;
  mode: 'publish' | 'archive';
  policyTitle: string;
  versionLabel?: string;
  requiresRenewedAcceptance?: boolean;
  isLoading: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export function ClubPolicyConfirmModal({
  visible,
  mode,
  policyTitle,
  versionLabel,
  requiresRenewedAcceptance,
  isLoading,
  onCancel,
  onConfirm,
}: ClubPolicyConfirmModalProps) {
  const isPublish = mode === 'publish';
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
      <View style={styles.overlay}>
        <View style={styles.confirmDialog}>
          <View style={styles.confirmIconRow}>
            <View
              style={[
                styles.confirmIconCircle,
                isPublish ? styles.confirmIconGreen : styles.confirmIconAmber,
              ]}
            >
              {isPublish ? (
                <Send size={20} color="#18794E" />
              ) : (
                <Archive size={20} color="#B45309" />
              )}
            </View>
          </View>
          <AppText style={styles.confirmTitle}>
            {isPublish
              ? `Publish "${policyTitle}"?`
              : `Archive "${policyTitle}"?`}
          </AppText>
          <AppText style={styles.confirmBody}>
            {isPublish
              ? `Publishing version ${versionLabel || '1.0'} makes this policy immediately visible to players for all selected club activities.${
                  requiresRenewedAcceptance
                    ? ' Returning players will be prompted to accept this updated version on their next applicable action.'
                    : ''
                }`
              : 'Archiving removes this policy from active club profile and player transaction flows. Existing acceptance audit logs and historical versions remain safely preserved.'}
          </AppText>
          {!isPublish ? (
            <View style={styles.warningNote}>
              <AlertTriangle size={14} color="#B45309" />
              <AppText style={styles.warningNoteText}>
                You can restore an archived policy later as a new Draft if needed.
              </AppText>
            </View>
          ) : null}

          <View style={styles.confirmActions}>
            <TouchableOpacity
              style={styles.cancelConfirmBtn}
              onPress={onCancel}
              disabled={isLoading}
              accessibilityRole="button"
              accessibilityLabel="Cancel confirmation"
            >
              <AppText style={styles.cancelConfirmBtnText}>Cancel</AppText>
            </TouchableOpacity>
            <TouchableOpacity
              style={[
                styles.doConfirmBtn,
                !isPublish && styles.doConfirmAmber,
                isLoading && { opacity: 0.65 },
              ]}
              onPress={onConfirm}
              disabled={isLoading}
              accessibilityRole="button"
              accessibilityLabel={isPublish ? 'Confirm and Publish' : 'Confirm Archive'}
            >
              {isLoading ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <AppText style={styles.doConfirmBtnText}>
                  {isPublish ? 'Confirm & Publish' : 'Confirm Archive'}
                </AppText>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 14,
  },
  readerDialog: {
    width: '100%',
    maxWidth: 680,
    maxHeight: '90%',
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#D7E3DC',
    overflow: 'hidden',
    ...Platform.select({
      web: { boxShadow: '0 12px 32px rgba(15, 23, 42, 0.16)' } as any,
      default: { elevation: 10 },
    }),
  },
  historyDialog: {
    width: '100%',
    maxWidth: 560,
    maxHeight: '85%',
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#D7E3DC',
    overflow: 'hidden',
  },
  confirmDialog: {
    width: '100%',
    maxWidth: 440,
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#D7E3DC',
    padding: 20,
    gap: 10,
  },
  readerHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#E8F0EC',
    backgroundColor: '#F8FBF9',
  },
  readerTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: '#0F241E',
  },
  badgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
  },
  categoryBadge: {
    backgroundColor: '#E8F3EE',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  categoryBadgeText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#176F5B',
  },
  versionBadge: {
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
  },
  versionBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#334155',
  },
  reqBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  reqBadgeMand: {
    backgroundColor: '#FEF3C7',
  },
  reqBadgeInfo: {
    backgroundColor: '#EFF6FF',
  },
  reqBadgeText: {
    fontSize: 11,
    fontWeight: '600',
  },
  reqBadgeTextMand: {
    color: '#B45309',
  },
  reqBadgeTextInfo: {
    color: '#1D4ED8',
  },
  metaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 10,
  },
  metaItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  metaText: {
    fontSize: 12,
    color: '#647570',
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#EEF4F1',
    alignItems: 'center',
    justifyContent: 'center',
  },
  activityStrip: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 18,
    paddingVertical: 9,
    borderBottomWidth: 1,
    borderBottomColor: '#EDF3F0',
    backgroundColor: '#FFFFFF',
  },
  activityStripLabel: {
    fontSize: 11.5,
    fontWeight: '600',
    color: '#647570',
  },
  activityTag: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: '#F1F7F4',
    borderWidth: 1,
    borderColor: '#DCE8E2',
  },
  activityTagText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#18794E',
  },
  readerScroll: {
    flex: 1,
  },
  readerBodyContent: {
    padding: 18,
  },
  readerFooter: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: '#E8F0EC',
    backgroundColor: '#FFFFFF',
  },
  closeFooterBtn: {
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: '#D5E1DB',
    backgroundColor: '#FFFFFF',
  },
  closeFooterBtnText: {
    fontSize: 13.5,
    fontWeight: '600',
    color: '#334155',
  },
  primaryActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 9,
    backgroundColor: '#18794E',
  },
  primaryActionBtnText: {
    fontSize: 13.5,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  versionCard: {
    borderWidth: 1,
    borderColor: '#DCE8E2',
    borderRadius: 12,
    padding: 12,
    backgroundColor: '#FFFFFF',
    gap: 6,
  },
  versionCardTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  statusPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  statusPillText: {
    fontSize: 11,
    fontWeight: '700',
  },
  viewVerBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 7,
    borderWidth: 1,
    borderColor: '#18794E',
    backgroundColor: '#F3FAF6',
  },
  viewVerBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#18794E',
  },
  changeSummaryText: {
    fontSize: 12.5,
    color: '#1E332C',
  },
  confirmIconRow: {
    alignItems: 'center',
  },
  confirmIconCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmIconGreen: {
    backgroundColor: '#E7F5EE',
  },
  confirmIconAmber: {
    backgroundColor: '#FEF3C7',
  },
  confirmTitle: {
    fontSize: 16.5,
    fontWeight: '700',
    color: '#0F241E',
    textAlign: 'center',
  },
  confirmBody: {
    fontSize: 13,
    lineHeight: 19,
    color: '#475953',
    textAlign: 'center',
  },
  warningNote: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 9,
    padding: 10,
  },
  warningNoteText: {
    flex: 1,
    fontSize: 12,
    color: '#92400E',
  },
  confirmActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 6,
  },
  cancelConfirmBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: '#D5E1DB',
    alignItems: 'center',
  },
  cancelConfirmBtnText: {
    fontSize: 13.5,
    fontWeight: '600',
    color: '#475953',
  },
  doConfirmBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 9,
    backgroundColor: '#18794E',
    alignItems: 'center',
  },
  doConfirmAmber: {
    backgroundColor: '#D97706',
  },
  doConfirmBtnText: {
    fontSize: 13.5,
    fontWeight: '700',
    color: '#FFFFFF',
  },
});
