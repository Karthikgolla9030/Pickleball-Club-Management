/**
 * Step 2 — Individual Skill Rating Verification:
 * Pure verification step reading Captain and (for Doubles) Partner ratings from the user's
 * saved profile and Step 1 roster state. Never renders a duplicate partner rating selector.
 * If a rating is missing or outside the league's allowed range, provides a clear prompt and
 * button to return to Step 1 to update it.
 */
import React from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { AlertCircle, ArrowLeft, CheckCircle2, ShieldCheck } from 'lucide-react-native';

import { AppText } from '@/components/AppText';
import { Colors, Shadows } from '@/theme';
import {
  evaluateIndividualSkillEligibility,
  formatSkillRatingValue,
} from '@/utils/playerProfile';
import {
  formatRatingSourceLabel,
  type LeagueRosterErrors,
  type ParsedLeagueSkillConfig,
  type SkillRatingSource,
} from './types';

interface Step2LeagueRatingsProps {
  isSingles: boolean;
  skillConfig: ParsedLeagueSkillConfig;
  captainName: string;
  captainRating: string;
  captainRatingSource: SkillRatingSource;
  partnerName: string;
  partnerKindLabel: 'Club Member' | 'Guest';
  partnerRating: string;
  partnerRatingSource: SkillRatingSource;
  onBackToRoster: () => void;
  errors: LeagueRosterErrors;
}

export function Step2LeagueRatings({
  isSingles,
  skillConfig,
  captainName,
  captainRating,
  captainRatingSource,
  partnerName,
  partnerKindLabel,
  partnerRating,
  partnerRatingSource,
  onBackToRoster,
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
      {/* Eligibility Verification Banner */}
      <View style={styles.ruleCard}>
        <View style={styles.ruleIconWrap}>
          <ShieldCheck size={16} color={Colors.brand.primary} />
        </View>
        <View style={{ flex: 1 }}>
          <AppText style={styles.ruleTitle}>Individual Skill Rating Verification</AppText>
          <AppText style={styles.ruleSubtitle}>
            Allowed Level: {skillConfig.skillLevelDisplay}.{' '}
            {isSingles
              ? 'Verifying your profile rating against this league’s eligibility rules.'
              : 'Verifying the individual ratings provided in your profile and Step 1 roster. Both players must individually meet the configured range.'}
          </AppText>
        </View>
      </View>

      {/* Captain / Player Verification Card */}
      <VerificationRatingCard
        playerLabel={captainName || (isSingles ? 'Player' : 'Captain')}
        roleLabel={isSingles ? 'Player' : 'Captain'}
        sourceLabel={formatRatingSourceLabel(captainRatingSource)}
        ratingValue={captainFormatted}
        eligibility={captainEval}
        errorMessage={errors.captainSkillRating}
        editActionLabel="Edit in Step 1"
        onEditInStep1={onBackToRoster}
      />

      {/* Doubles Partner Verification Card (Read-only — collected once in Step 1) */}
      {!isSingles ? (
        <VerificationRatingCard
          playerLabel={partnerName || 'Partner'}
          roleLabel={partnerKindLabel}
          sourceLabel={formatRatingSourceLabel(partnerRatingSource)}
          ratingValue={partnerFormatted}
          eligibility={partnerEval}
          errorMessage={errors.partnerSkillRating || errors.guestSkillRating}
          editActionLabel={
            partnerRatingSource === 'verified_profile'
              ? 'Change Partner in Step 1'
              : 'Edit Rating in Step 1'
          }
          onEditInStep1={onBackToRoster}
        />
      ) : null}
    </View>
  );
}

function VerificationRatingCard({
  playerLabel,
  roleLabel,
  sourceLabel,
  ratingValue,
  eligibility,
  errorMessage,
  editActionLabel,
  onEditInStep1,
}: {
  playerLabel: string;
  roleLabel: string;
  sourceLabel: string;
  ratingValue: string;
  eligibility: { valid: boolean; missing?: boolean; reason?: string };
  errorMessage?: string;
  editActionLabel: string;
  onEditInStep1: () => void;
}) {
  const numericRating = Number(ratingValue);
  const hasValue = Boolean(ratingValue) && Number.isFinite(numericRating);
  const outOfPlatformScale = hasValue && (numericRating < 2.0 || numericRating > 5.0);
  const effectiveValid = hasValue && !outOfPlatformScale && eligibility.valid && !errorMessage;
  const failureMessage =
    errorMessage ||
    (!hasValue
      ? `Skill rating is missing for ${playerLabel}. Return to Step 1 to enter it.`
      : outOfPlatformScale
        ? `${playerLabel}'s rating (${ratingValue}) must be between 2.0 and 5.0.`
        : !eligibility.valid
          ? eligibility.reason
          : undefined);

  return (
    <View style={[styles.card, !effectiveValid && styles.cardError]}>
      <View style={styles.cardTopRow}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <AppText style={styles.playerName} numberOfLines={1}>
            {playerLabel}
          </AppText>
          <View style={styles.badgeRow}>
            <View style={styles.rolePill}>
              <AppText style={styles.rolePillText}>{roleLabel}</AppText>
            </View>
            <View style={styles.sourcePill}>
              <AppText style={styles.sourcePillText}>{sourceLabel}</AppText>
            </View>
          </View>
        </View>

        {/* Numeric Rating Badge */}
        <View style={[styles.ratingValueBox, !effectiveValid && styles.ratingValueBoxError]}>
          <AppText style={[styles.ratingValueText, !effectiveValid && styles.ratingValueTextError]}>
            {ratingValue || '—'}
          </AppText>
          <AppText style={styles.ratingCaption}>Skill Rating</AppText>
        </View>
      </View>

      {/* Individual Eligibility Feedback */}
      {effectiveValid ? (
        <View style={styles.statusRowValid}>
          <CheckCircle2 size={14} color="#059669" />
          <AppText style={styles.statusTextValid}>
            Eligible individual rating ({ratingValue})
          </AppText>
        </View>
      ) : (
        <View style={styles.invalidWrap}>
          <View style={styles.statusRowInvalid}>
            <AlertCircle size={14} color="#DC2626" />
            <AppText style={styles.statusTextInvalid}>
              {failureMessage || 'Rating requires correction before checkout.'}
            </AppText>
          </View>
          <TouchableOpacity
            style={styles.backToStep1Btn}
            onPress={onEditInStep1}
            activeOpacity={0.8}
          >
            <ArrowLeft size={13} color={Colors.brand.primary} />
            <AppText style={styles.backToStep1Text}>{editActionLabel}</AppText>
          </TouchableOpacity>
        </View>
      )}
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
  invalidWrap: {
    gap: 8,
  },
  backToStep1Btn: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
  },
  backToStep1Text: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.brand.primary,
  },
});
