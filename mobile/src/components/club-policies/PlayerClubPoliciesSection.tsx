/**
 * PlayerClubPoliciesSection — Clean "Club Policies" section rendered on
 * Player Club Details (`PlayerClubProfileView`), displaying only active
 * published policies for the viewed club with a full Markdown reader modal.
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import { useFocusEffect } from 'expo-router';
import {
  AlertCircle,
  CheckCircle2,
  ChevronRight,
  Clock,
  Info,
  RotateCw,
  ScrollText,
  ShieldAlert,
} from 'lucide-react-native';

import { AppText } from '@/components/AppText';
import { ClubPolicyReaderModal } from '@/components/club-policies/ClubPolicyReaderAndHistoryModal';
import { formatPolicyShortDate } from '@/components/club-policies/policyHelpers';
import { usePublicClubPolicies } from '@/hooks/useClubPolicies';
import type { PlayerClubPolicyItem } from '@/services/api/clubPolicies';

export interface PlayerClubPoliciesSectionProps {
  clubId: string;
  refreshSignal?: number;
}

export function PlayerClubPoliciesSection({
  clubId,
  refreshSignal = 0,
}: PlayerClubPoliciesSectionProps) {
  const { data, isLoading, isError, refetch } = usePublicClubPolicies(
    clubId,
    { profile_only: true },
    Boolean(clubId)
  );
  const [selectedPolicy, setSelectedPolicy] = useState<PlayerClubPolicyItem | null>(null);

  useFocusEffect(
    useCallback(() => {
      if (clubId) {
        void refetch();
      }
    }, [clubId, refetch])
  );

  useEffect(() => {
    if (clubId && refreshSignal > 0) {
      void refetch();
    }
  }, [clubId, refreshSignal, refetch]);

  const items = data?.items || [];

  return (
    <View style={styles.card}>
      <View style={styles.headerBetween}>
        <View style={styles.headerLeft}>
          <ScrollText size={19} color="#18794E" strokeWidth={2.2} />
          <AppText style={styles.sectionTitle}>Club Policies</AppText>
        </View>
        {items.length > 0 ? (
          <View style={styles.countBadge}>
            <AppText style={styles.countBadgeText}>
              {items.length} {items.length === 1 ? 'Policy' : 'Policies'}
            </AppText>
          </View>
        ) : null}
      </View>

      {isLoading && items.length === 0 ? (
        <View style={styles.loadingRow}>
          <ActivityIndicator size="small" color="#18794E" />
          <AppText style={styles.loadingText}>Loading club policies...</AppText>
        </View>
      ) : isError && items.length === 0 ? (
        <View style={styles.errorBox}>
          <AlertCircle size={16} color="#B45309" />
          <AppText style={styles.errorText}>
            Unable to load club policies right now.
          </AppText>
          <TouchableOpacity
            style={styles.retryPill}
            onPress={() => void refetch()}
            activeOpacity={0.8}
            accessibilityRole="button"
            accessibilityLabel="Retry loading club policies"
          >
            <RotateCw size={12} color="#18794E" />
            <AppText style={styles.retryPillText}>Retry</AppText>
          </TouchableOpacity>
        </View>
      ) : items.length === 0 ? (
        <View style={styles.emptyBox}>
          <Info size={16} color="#647570" />
          <AppText style={styles.emptyText}>
            This club has not published additional club-specific policies yet.
          </AppText>
        </View>
      ) : (
        <View style={styles.list}>
          {items.map((pol, idx) => (
            <TouchableOpacity
              key={pol.policy_id}
              style={[styles.row, idx === 0 && styles.rowFirst]}
              onPress={() => setSelectedPolicy(pol)}
              activeOpacity={0.78}
              accessibilityRole="button"
              accessibilityLabel={`Read ${pol.title}`}
            >
              <View style={styles.rowBody}>
                <View style={styles.badgesRow}>
                  <View style={styles.categoryChip}>
                    <AppText style={styles.categoryChipText}>{pol.category_label}</AppText>
                  </View>
                  <View style={styles.versionChip}>
                    <AppText style={styles.versionChipText}>v{pol.version_label}</AppText>
                  </View>
                  {pol.player_has_accepted_current_version ? (
                    <View style={styles.acceptedChip}>
                      <CheckCircle2 size={11} color="#15803D" />
                      <AppText style={styles.acceptedChipText}>Accepted</AppText>
                    </View>
                  ) : pol.is_mandatory ? (
                    <View style={styles.mandatoryChip}>
                      <ShieldAlert size={11} color="#B45309" />
                      <AppText style={styles.mandatoryChipText}>Required on Action</AppText>
                    </View>
                  ) : (
                    <View style={styles.infoChip}>
                      <AppText style={styles.infoChipText}>Informational</AppText>
                    </View>
                  )}
                </View>

                <AppText style={styles.policyTitle}>{pol.title}</AppText>
                {pol.short_description ? (
                  <AppText style={styles.policyDesc} numberOfLines={2}>
                    {pol.short_description}
                  </AppText>
                ) : null}
                {pol.effective_date || pol.published_at ? (
                  <View style={styles.effectiveRow}>
                    <Clock size={11.5} color="#647570" />
                    <AppText style={styles.effectiveText}>
                      Effective {formatPolicyShortDate(pol.effective_date || pol.published_at)}
                    </AppText>
                  </View>
                ) : null}
              </View>
              <ChevronRight size={17} color="#6B7E76" />
            </TouchableOpacity>
          ))}
        </View>
      )}

      {selectedPolicy ? (
        <ClubPolicyReaderModal
          visible={Boolean(selectedPolicy)}
          title={selectedPolicy.title}
          categoryLabel={selectedPolicy.category_label}
          versionLabel={selectedPolicy.version_label}
          effectiveDate={selectedPolicy.effective_date}
          publishedAt={selectedPolicy.published_at}
          content={selectedPolicy.content}
          applicableActivities={selectedPolicy.applicable_activities}
          isMandatory={selectedPolicy.is_mandatory}
          hasAlreadyAccepted={selectedPolicy.player_has_accepted_any_version}
          lastAcceptedAt={selectedPolicy.player_last_accepted_at}
          lastAcceptedVersionLabel={selectedPolicy.player_last_accepted_version_label}
          onClose={() => setSelectedPolicy(null)}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2EBE6',
    padding: 16,
    gap: 10,
  },
  headerBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#0F241E',
  },
  countBadge: {
    backgroundColor: '#E7F5EE',
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
  },
  countBadgeText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#18794E',
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 10,
  },
  loadingText: {
    fontSize: 13,
    color: '#5B6D67',
  },
  emptyBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#F7FAF8',
    borderRadius: 10,
    padding: 12,
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 10,
    padding: 12,
  },
  errorText: {
    flex: 1,
    fontSize: 12.5,
    color: '#92400E',
    lineHeight: 17,
  },
  retryPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#D5E5DC',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  retryPillText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#18794E',
  },
  effectiveRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 2,
  },
  effectiveText: {
    fontSize: 11.5,
    color: '#647570',
  },
  emptyText: {
    flex: 1,
    fontSize: 12.5,
    color: '#5B6D67',
    lineHeight: 18,
  },
  list: {
    gap: 0,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 11,
    borderTopWidth: 1,
    borderTopColor: '#EDF3F0',
  },
  rowFirst: {
    borderTopWidth: 0,
    paddingTop: 2,
  },
  rowBody: {
    flex: 1,
    gap: 4,
  },
  badgesRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 5,
  },
  categoryChip: {
    backgroundColor: '#F0F7F4',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 5,
  },
  categoryChipText: {
    fontSize: 10.5,
    fontWeight: '600',
    color: '#176F5B',
  },
  versionChip: {
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 5,
  },
  versionChipText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: '#334155',
  },
  acceptedChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: '#DCFCE7',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 5,
  },
  acceptedChipText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: '#15803D',
  },
  mandatoryChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: '#FEF3C7',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 5,
  },
  mandatoryChipText: {
    fontSize: 10.5,
    fontWeight: '600',
    color: '#B45309',
  },
  infoChip: {
    backgroundColor: '#EFF6FF',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 5,
  },
  infoChipText: {
    fontSize: 10.5,
    fontWeight: '600',
    color: '#1D4ED8',
  },
  policyTitle: {
    fontSize: 14.5,
    fontWeight: '600',
    color: '#0F241E',
  },
  policyDesc: {
    fontSize: 12.5,
    lineHeight: 17,
    color: '#5B6D67',
  },
});
