/**
 * Step 2 — Individual Skill Ratings:
 * Collects, prefills, and validates Captain and (for Doubles) Partner ratings independently
 * against the league's configured skill range (max 5.0). Never uses team average for eligibility.
 */
import React from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { AlertCircle, CheckCircle2, ShieldCheck } from 'lucide-react-native';

import { AppText } from '@/components/AppText';
import { Colors, Shadows } from '@/theme';
import {
  PLAYER_SKILL_RATING_OPTIONS,
  evaluateIndividualSkillEligibility,
  formatSkillRatingValue,
} from '@/utils/playerProfile';
import type { LeagueRosterErrors, ParsedLeagueSkillConfig } from './types';

interface Step2LeagueRatingsProps {
  isSingles: boolean;
  skillConfig: ParsedLeagueSkillConfig;
  captainName: string;
  captainRating: string;
  isCaptainRatingLockedFromProfile: boolean;
  onChangeCaptainRating: (val: string) => void;
  partnerName: string;
  partnerKindLabel: 'Club Member' | 'Guest';
  partnerRating: string;
  isPartnerRatingLockedFromProfile: boolean;
  onChangePartnerRating: (val: string) => void;
  errors: LeagueRosterErrors;
}

export function Step2LeagueRatings({
  isSingles,
  skillConfig,
  captainName,
  captainRating,
  isCaptainRatingLockedFromProfile,
  onChangeCaptainRating,
  partnerName,
  partnerKindLabel,
  partnerRating,
  isPartnerRatingLockedFromProfile,
  onChangePartnerRating,
  errors,
}: Step2LeagueRatingsProps) {
  const captainFormatted = formatSkillRatingValue(captainRating);
  const captainEval = evaluateIndividualSkillEligibility(
    captainName || (isSingles ? 'Player' : 'Captain'),
    captainFormatted,
    skillConfig,
  );

  const partnerFormatted = formatSkillRatingValue(partnerRating);
  const partnerEval = !isSingles
    ? evaluateIndividualSkillEligibility(partnerName || 'Partner', partnerFormatted, skillConfig)
    : { valid: true };

  return (
    <View style={styles.container}>
      {/* Eligibility Banner */}
      <View style={styles.ruleCard}>
        <View style={styles.ruleIconWrap}>
          <ShieldCheck size={16} color={Colors.brand.primary} />
        </View>
        <View style={{ flex: 1 }}>
          <AppText style={styles.ruleTitle}>Individual Skill Rating Verification</AppText>
          <AppText style={styles.ruleSubtitle}>
            Allowed Level: {skillConfig.skillLevelDisplay}.{' '}
            {isSingles
              ? 'Your individual rating must satisfy this league.'
              : 'Both players must individually meet the configured rating (2.0 – 5.0 max).'}
          </AppText>
        </View>
      </View>

      {/* Captain / Player Rating Card */}
      <IndividualRatingCard
        playerLabel={captainName || (isSingles ? 'Player' : 'Captain')}
        roleLabel={isSingles ? 'Player' : 'Captain'}
        sourceLabel={isCaptainRatingLockedFromProfile ? 'Saved in Profile' : undefined}
        selectedRating={captainFormatted}
        locked={isCaptainRatingLockedFromProfile}
        eligibility={captainEval}
        errorMessage={errors.captainSkillRating}
        onSelectRating={onChangeCaptainRating}
      />

      {/* Doubles Partner Rating Card */}
      {!isSingles ? (
        <IndividualRatingCard
          playerLabel={partnerName || 'Partner'}
          roleLabel={partnerKindLabel}
          sourceLabel={isPartnerRatingLockedFromProfile ? 'Club Profile' : undefined}
          selectedRating={partnerFormatted}
          locked={isPartnerRatingLockedFromProfile}
          eligibility={partnerEval}
          errorMessage={errors.partnerSkillRating || errors.guestSkillRating}
          onSelectRating={onChangePartnerRating}
        />
      ) : null}
    </View>
  );
}

function IndividualRatingCard({
  playerLabel,
  roleLabel,
  sourceLabel,
  selectedRating,
  locked,
  eligibility,
  errorMessage,
  onSelectRating,
}: {
  playerLabel: string;
  roleLabel: string;
  sourceLabel?: string;
  selectedRating: string;
  locked: boolean;
  eligibility: { valid: boolean; missing?: boolean; reason?: string };
  errorMessage?: string;
  onSelectRating: (rating: string) => void;
}) {
  const hasValue = Boolean(selectedRating);
  const isInvalid = Boolean(errorMessage) || (hasValue && !eligibility.valid);

  return (
    <View style={[styles.card, isInvalid && styles.cardError]}>
      <View style={styles.cardTopRow}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <AppText style={styles.playerName} numberOfLines={1}>
            {playerLabel}
          </AppText>
          <View style={styles.badgeRow}>
            <View style={styles.rolePill}>
              <AppText style={styles.rolePillText}>{roleLabel}</AppText>
            </View>
            {sourceLabel ? (
              <View style={styles.sourcePill}>
                <AppText style={styles.sourcePillText}>{sourceLabel}</AppText>
              </View>
            ) : null}
          </View>
        </View>

        {/* Numeric Rating Badge */}
        <View style={[styles.ratingValueBox, isInvalid && styles.ratingValueBoxError]}>
          <AppText style={[styles.ratingValueText, isInvalid && styles.ratingValueTextError]}>
            {selectedRating || '—'}
          </AppText>
          <AppText style={styles.ratingCaption}>Skill Rating</AppText>
        </View>
      </View>

      {/* Rating Picker (shown when not locked to a saved profile value) */}
      {!locked ? (
        <View style={styles.pickerSection}>
          <AppText style={styles.pickerLabel}>
            Select Skill Rating (2.0 – 5.0) <AppText style={styles.requiredMark}>*</AppText>
          </AppText>
          <View style={styles.chipsRow}>
            {PLAYER_SKILL_RATING_OPTIONS.map((lvl) => {
              const active = selectedRating === lvl;
              return (
                <TouchableOpacity
                  key={lvl}
                  style={[styles.ratingChip, active && styles.ratingChipActive]}
                  onPress={() => onSelectRating(lvl)}
                  activeOpacity={0.8}
                >
                  <AppText style={[styles.ratingChipText, active && styles.ratingChipTextActive]}>
                    {lvl}
                  </AppText>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>
      ) : null}

      {/* Individual Eligibility Feedback */}
      {hasValue && eligibility.valid && !errorMessage ? (
        <View style={styles.statusRowValid}>
          <CheckCircle2 size={14} color="#059669" />
          <AppText style={styles.statusTextValid}>
            Eligible individual rating ({selectedRating})
          </AppText>
        </View>
      ) : errorMessage || (!eligibility.valid && eligibility.reason) ? (
        <View style={styles.statusRowInvalid}>
          <AlertCircle size={14} color="#DC2626" />
          <AppText style={styles.statusTextInvalid}>
            {errorMessage || eligibility.reason}
          </AppText>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: 12,
  },
  ruleCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: 12,
    padding: 12,
  },
  ruleIconWrap: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  ruleTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#065F46',
    marginBottom: 2,
  },
  ruleSubtitle: {
    fontSize: 12,
    color: '#047857',
    lineHeight: 17,
  },
  card: {
    backgroundColor: Colors.white,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#DCE8E2',
    padding: 14,
    gap: 10,
    ...Shadows.sm,
  },
  cardError: {
    borderColor: '#FCA5A5',
  },
  cardTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  playerName: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0F2E28',
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 4,
    flexWrap: 'wrap',
  },
  rolePill: {
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
  },
  rolePillText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#334155',
  },
  sourcePill: {
    backgroundColor: '#ECFDF5',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
  },
  sourcePillText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#065F46',
  },
  ratingValueBox: {
    minWidth: 78,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: '#F8FAF9',
    borderWidth: 1,
    borderColor: '#DCE8E2',
    alignItems: 'center',
    flexShrink: 0,
  },
  ratingValueBoxError: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
  },
  ratingValueText: {
    fontSize: 20,
    fontWeight: '800',
    color: Colors.brand.primary,
  },
  ratingValueTextError: {
    color: '#DC2626',
  },
  ratingCaption: {
    fontSize: 10,
    color: '#64748B',
    fontWeight: '600',
    marginTop: 1,
  },
  pickerSection: {
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
    paddingTop: 10,
    gap: 8,
  },
  pickerLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: '#475569',
  },
  requiredMark: {
    color: '#DC2626',
  },
  chipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  ratingChip: {
    minWidth: 46,
    height: 36,
    paddingHorizontal: 10,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  ratingChipActive: {
    backgroundColor: Colors.brand.primary,
    borderColor: Colors.brand.primary,
  },
  ratingChipText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#334155',
  },
  ratingChipTextActive: {
    color: '#FFFFFF',
  },
  statusRowValid: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#F0FDF4',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  statusTextValid: {
    fontSize: 12,
    fontWeight: '600',
    color: '#15803D',
  },
  statusRowInvalid: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
    backgroundColor: '#FEF2F2',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  statusTextInvalid: {
    fontSize: 12,
    fontWeight: '600',
    color: '#B91C1C',
    flex: 1,
    lineHeight: 16,
  },
});
