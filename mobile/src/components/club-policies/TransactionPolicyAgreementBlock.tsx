/**
 * TransactionPolicyAgreementBlock — Embedded before confirmation across
 * all Player Side club transaction flows:
 * - Court bookings (`court_booking`)
 * - Club memberships / joins (`membership`)
 * - Tournament registrations (`tournament`)
 * - League registrations (`league`)
 * - Event registrations (`event`)
 * - Lesson registrations (`lesson`)
 *
 * Rules enforced:
 * - Displays active published policies applicable to that club & activity.
 * - Mandatory policies requiring acceptance (`requires_player_acceptance_now`) render an explicit
 *   unchecked checkbox. Viewing a policy NEVER auto-accepts; player must click the checkbox
 *   (or explicit accept button inside the reader modal).
 * - Informational policies & updated policies where `requires_renewed_acceptance=false`
 *   display clearly without blocking submission.
 * - Notifies parent with `canProceed`, `acceptedVersionIds`, and `isLoading`.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  Check,
  CheckCircle2,
  ChevronRight,
  Info,
  ScrollText,
  ShieldAlert,
} from 'lucide-react-native';

import { AppText } from '@/components/AppText';
import { ClubPolicyReaderModal } from '@/components/club-policies/ClubPolicyReaderAndHistoryModal';
import { usePublicClubPolicies } from '@/hooks/useClubPolicies';
import type {
  ClubPolicyActivityKey,
  PlayerClubPolicyItem,
} from '@/services/api/clubPolicies';

export interface PolicyAgreementState {
  isLoading: boolean;
  canProceed: boolean;
  hasPolicies: boolean;
  mandatoryPendingCount: number;
  acceptedVersionIds: string[];
}

export interface TransactionPolicyAgreementBlockProps {
  clubId?: string | null;
  activity: ClubPolicyActivityKey;
  onStateChange: (state: PolicyAgreementState) => void;
}

export function TransactionPolicyAgreementBlock({
  clubId,
  activity,
  onStateChange,
}: TransactionPolicyAgreementBlockProps) {
  const { data, isLoading, isError, refetch } = usePublicClubPolicies(
    clubId,
    { activity },
    Boolean(clubId)
  );
  const [checkedVersionIds, setCheckedVersionIds] = useState<Record<string, boolean>>({});
  const [readingPolicy, setReadingPolicy] = useState<PlayerClubPolicyItem | null>(null);
  const onStateChangeRef = useRef(onStateChange);
  onStateChangeRef.current = onStateChange;

  const items = useMemo(() => data?.items || [], [data]);

  // Reset selections when clubId or activity changes
  useEffect(() => {
    setCheckedVersionIds({});
  }, [clubId, activity]);

  const { canProceed, mandatoryPendingCount, acceptedVersionIds } = useMemo(() => {
    if (!clubId) {
      return {
        canProceed: true,
        mandatoryPendingCount: 0,
        acceptedVersionIds: [],
      };
    }
    let pending = 0;
    const accepted: string[] = [];
    for (const pol of items) {
      const checked = Boolean(checkedVersionIds[pol.version_id]);
      if (pol.requires_player_acceptance_now) {
        if (checked) {
          accepted.push(pol.version_id);
        } else {
          pending += 1;
        }
      } else if (checked) {
        accepted.push(pol.version_id);
      }
    }
    return {
      canProceed: !isLoading && !isError && pending === 0,
      mandatoryPendingCount: pending,
      acceptedVersionIds: accepted,
    };
  }, [clubId, items, checkedVersionIds, isLoading, isError]);

  useEffect(() => {
    onStateChangeRef.current({
      isLoading,
      canProceed,
      hasPolicies: items.length > 0,
      mandatoryPendingCount,
      acceptedVersionIds,
    });
  }, [
    isLoading,
    canProceed,
    items.length,
    mandatoryPendingCount,
    acceptedVersionIds,
  ]);

  if (!clubId) return null;
  if (isLoading) {
    return (
      <View style={styles.loadingCard}>
        <ActivityIndicator size="small" color="#18794E" />
        <AppText style={styles.loadingText}>Checking applicable club policies...</AppText>
      </View>
    );
  }
  if (isError) {
    return (
      <View style={styles.errorCard}>
        <ShieldAlert size={16} color="#B91C1C" />
        <View style={{ flex: 1, gap: 2 }}>
          <AppText style={styles.errorTitle}>Unable to load club policies</AppText>
          <AppText style={styles.errorSubtitle}>
            Policy verification is required before continuing.
          </AppText>
        </View>
        <TouchableOpacity
          style={styles.retryBtn}
          onPress={() => refetch()}
          activeOpacity={0.78}
        >
          <AppText style={styles.retryBtnText}>Retry</AppText>
        </TouchableOpacity>
      </View>
    );
  }
  if (items.length === 0) return null;

  const togglePolicy = (versionId: string) => {
    setCheckedVersionIds((prev) => ({
      ...prev,
      [versionId]: !prev[versionId],
    }));
  };

  return (
    <View style={styles.container}>
      <View style={styles.headerRow}>
        <ScrollText size={16} color="#18794E" strokeWidth={2.2} />
        <AppText style={styles.headerTitle}>Club Policies & Terms</AppText>
        {mandatoryPendingCount > 0 ? (
          <View style={styles.pendingPill}>
            <AppText style={styles.pendingPillText}>
              {mandatoryPendingCount} required
            </AppText>
          </View>
        ) : (
          <View style={styles.readyPill}>
            <AppText style={styles.readyPillText}>Ready</AppText>
          </View>
        )}
      </View>

      <View style={styles.listStack}>
        {items.map((pol) => {
          const isChecked = Boolean(checkedVersionIds[pol.version_id]);
          const needsCheckbox = pol.requires_player_acceptance_now;

          return (
            <View
              key={pol.version_id}
              style={[
                styles.policyCard,
                needsCheckbox && !isChecked && styles.policyCardPending,
                isChecked && styles.policyCardAccepted,
              ]}
            >
              <View style={styles.policyTopRow}>
                <View style={{ flex: 1, gap: 3 }}>
                  <View style={styles.badgeRow}>
                    <View style={styles.verBadge}>
                      <AppText style={styles.verBadgeText}>v{pol.version_label}</AppText>
                    </View>
                    {!pol.is_mandatory ? (
                      <View style={styles.infoBadge}>
                        <Info size={10.5} color="#1D4ED8" />
                        <AppText style={styles.infoBadgeText}>Informational</AppText>
                      </View>
                    ) : pol.player_has_accepted_current_version ? (
                      <View style={styles.acceptedBadge}>
                        <CheckCircle2 size={10.5} color="#15803D" />
                        <AppText style={styles.acceptedBadgeText}>
                          Accepted v{pol.version_label}
                        </AppText>
                      </View>
                    ) : pol.has_unaccepted_update && !pol.requires_renewed_acceptance ? (
                      <View style={styles.acceptedBadge}>
                        <CheckCircle2 size={10.5} color="#15803D" />
                        <AppText style={styles.acceptedBadgeText}>
                          Update Available (Accepted v{pol.player_last_accepted_version_label})
                        </AppText>
                      </View>
                    ) : (
                      <View style={styles.reqBadge}>
                        <ShieldAlert size={10.5} color="#B45309" />
                        <AppText style={styles.reqBadgeText}>
                          {pol.has_unaccepted_update
                            ? 'Updated Policy — Re-Acceptance Required'
                            : 'Acceptance Required'}
                        </AppText>
                      </View>
                    )}
                  </View>

                  <AppText style={styles.policyTitle}>{pol.title}</AppText>
                  {pol.short_description ? (
                    <AppText style={styles.policySummary} numberOfLines={2}>
                      {pol.short_description}
                    </AppText>
                  ) : null}
                </View>

                <TouchableOpacity
                  style={styles.readBtn}
                  onPress={() => setReadingPolicy(pol)}
                  activeOpacity={0.75}
                >
                  <AppText style={styles.readBtnText}>Read</AppText>
                  <ChevronRight size={13} color="#18794E" />
                </TouchableOpacity>
              </View>

              {needsCheckbox ? (
                <TouchableOpacity
                  style={styles.checkboxRow}
                  onPress={() => togglePolicy(pol.version_id)}
                  activeOpacity={0.78}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: isChecked }}
                  accessibilityLabel={`Accept ${pol.title}`}
                >
                  <View
                    style={[
                      styles.checkboxBox,
                      isChecked && styles.checkboxBoxChecked,
                    ]}
                  >
                    {isChecked ? <Check size={12} color="#FFFFFF" strokeWidth={3} /> : null}
                  </View>
                  <AppText style={styles.checkboxLabel}>
                    I have read and accept{' '}
                    <AppText style={{ fontWeight: '700', color: '#0F241E' }}>
                      {pol.title} (v{pol.version_label})
                    </AppText>
                  </AppText>
                </TouchableOpacity>
              ) : null}
            </View>
          );
        })}
      </View>

      {readingPolicy ? (
        <ClubPolicyReaderModal
          visible={Boolean(readingPolicy)}
          title={readingPolicy.title}
          categoryLabel={readingPolicy.category_label}
          versionLabel={readingPolicy.version_label}
          effectiveDate={readingPolicy.effective_date}
          publishedAt={readingPolicy.published_at}
          content={readingPolicy.content}
          applicableActivities={readingPolicy.applicable_activities}
          isMandatory={readingPolicy.is_mandatory}
          hasAlreadyAccepted={readingPolicy.player_has_accepted_any_version}
          lastAcceptedAt={readingPolicy.player_last_accepted_at}
          lastAcceptedVersionLabel={readingPolicy.player_last_accepted_version_label}
          onClose={() => setReadingPolicy(null)}
          actionButtonLabel={
            readingPolicy.requires_player_acceptance_now &&
            !checkedVersionIds[readingPolicy.version_id]
              ? 'Accept Policy'
              : undefined
          }
          onActionPress={
            readingPolicy.requires_player_acceptance_now &&
            !checkedVersionIds[readingPolicy.version_id]
              ? () => {
                  setCheckedVersionIds((prev) => ({
                    ...prev,
                    [readingPolicy.version_id]: true,
                  }));
                  setReadingPolicy(null);
                }
              : undefined
          }
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  loadingCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#F7FAF8',
    borderWidth: 1,
    borderColor: '#DCE8E2',
    borderRadius: 12,
    padding: 12,
  },
  loadingText: {
    fontSize: 12.5,
    color: '#5B6D67',
  },
  errorCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 12,
    padding: 12,
  },
  errorTitle: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#991B1B',
  },
  errorSubtitle: {
    fontSize: 11.5,
    color: '#B91C1C',
  },
  retryBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#FCA5A5',
  },
  retryBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#B91C1C',
  },
  container: {
    backgroundColor: '#F8FBF9',
    borderWidth: 1,
    borderColor: '#D7E3DC',
    borderRadius: 12,
    padding: 12,
    gap: 10,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  headerTitle: {
    flex: 1,
    fontSize: 13.5,
    fontWeight: '700',
    color: '#0F241E',
  },
  pendingPill: {
    backgroundColor: '#FEF3C7',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
  },
  pendingPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#B45309',
  },
  readyPill: {
    backgroundColor: '#DCFCE7',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
  },
  readyPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#15803D',
  },
  listStack: {
    gap: 8,
  },
  policyCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#DCE8E2',
    borderRadius: 10,
    padding: 10,
    gap: 8,
  },
  policyCardPending: {
    borderColor: '#FCD34D',
    backgroundColor: '#FFFDF7',
  },
  policyCardAccepted: {
    borderColor: '#86EFAC',
    backgroundColor: '#F9FEFB',
  },
  policyTopRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  badgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 5,
  },
  verBadge: {
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  verBadgeText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: '#334155',
  },
  infoBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: '#EFF6FF',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  infoBadgeText: {
    fontSize: 10.5,
    fontWeight: '600',
    color: '#1D4ED8',
  },
  acceptedBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: '#DCFCE7',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  acceptedBadgeText: {
    fontSize: 10.5,
    fontWeight: '600',
    color: '#15803D',
  },
  reqBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: '#FEF3C7',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  reqBadgeText: {
    fontSize: 10.5,
    fontWeight: '600',
    color: '#B45309',
  },
  policyTitle: {
    fontSize: 13.5,
    fontWeight: '600',
    color: '#0F241E',
  },
  policySummary: {
    fontSize: 12,
    lineHeight: 16,
    color: '#5B6D67',
  },
  readBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 6,
    backgroundColor: '#F0F7F4',
    borderWidth: 1,
    borderColor: '#D5E6DD',
  },
  readBtnText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: '#18794E',
  },
  checkboxRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    paddingTop: 7,
    borderTopWidth: 1,
    borderTopColor: '#EDF3F0',
  },
  checkboxBox: {
    width: 18,
    height: 18,
    borderRadius: 5,
    borderWidth: 1.5,
    borderColor: '#94A3B8',
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  checkboxBoxChecked: {
    backgroundColor: '#18794E',
    borderColor: '#18794E',
  },
  checkboxLabel: {
    flex: 1,
    fontSize: 12.5,
    lineHeight: 17,
    color: '#334155',
  },
});
