/**
 * Step 1 — Roster: League essential summary, logged-in Captain profile (with inline missing-field
 * completion & save-to-profile), Singles vs Doubles separation, Team Name, and Doubles Partner
 * selection (Club Member lookup or complete Guest / Manual intake).
 */
import React from 'react';
import {
  ActivityIndicator,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import {
  AlertCircle,
  CheckCircle2,
  Search,
  UserCheck,
  UserPlus,
  Users,
} from 'lucide-react-native';

import { AppText } from '@/components/AppText';
import { DatePickerInput } from '@/components/DatePickerInput';
import { InternationalPhoneInput } from '@/components/InternationalPhoneInput';
import { SearchInput } from '@/components/SearchInput';
import { Colors, Shadows } from '@/theme';
import type { LeagueEligiblePartner, LeagueSummary, PlayerProfile } from '@/types';
import {
  GENDER_OPTIONS,
  PLAYER_SKILL_RATING_OPTIONS,
  calculateAgeFromDob,
  composeFullName,
  formatSkillRatingValue,
  normalizeGenderOption,
} from '@/utils/playerProfile';
import type {
  CaptainCompletionState,
  GuestPartnerState,
  LeagueRosterErrors,
  ParsedLeagueSkillConfig,
} from './types';

interface Step1LeagueRosterProps {
  league: LeagueSummary;
  skillConfig: ParsedLeagueSkillConfig;
  isSingles: boolean;
  profile: PlayerProfile | null | undefined;
  userFullName?: string | null;
  userEmail?: string | null;
  captainMissing: {
    fullName: boolean;
    phone: boolean;
    gender: boolean;
    dateOfBirth: boolean;
    skillRating: boolean;
  };
  captainDraft: CaptainCompletionState;
  onChangeCaptainDraft: (patch: Partial<CaptainCompletionState>) => void;
  onSaveCaptainProfile: () => Promise<boolean>;
  isSavingProfile: boolean;
  teamName: string;
  onChangeTeamName: (val: string) => void;
  partnerType: 'club_member' | 'guest';
  onChangePartnerType: (t: 'club_member' | 'guest') => void;
  memberSearch: string;
  onChangeMemberSearch: (val: string) => void;
  eligiblePartners: LeagueEligiblePartner[] | undefined;
  isLoadingPartners: boolean;
  selectedPartner: LeagueEligiblePartner | null;
  onSelectPartner: (p: LeagueEligiblePartner | null) => void;
  selectedPartnerRatingOverride: string;
  onChangeSelectedPartnerRating: (val: string) => void;
  guestPartner: GuestPartnerState;
  onChangeGuestPartner: (patch: Partial<GuestPartnerState>) => void;
  errors: LeagueRosterErrors;
}

export function Step1LeagueRoster({
  league,
  skillConfig,
  isSingles,
  profile,
  userFullName,
  userEmail,
  captainMissing,
  captainDraft,
  onChangeCaptainDraft,
  onSaveCaptainProfile,
  isSavingProfile,
  teamName,
  onChangeTeamName,
  partnerType,
  onChangePartnerType,
  memberSearch,
  onChangeMemberSearch,
  eligiblePartners,
  isLoadingPartners,
  selectedPartner,
  onSelectPartner,
  selectedPartnerRatingOverride,
  onChangeSelectedPartnerRating,
  guestPartner,
  onChangeGuestPartner,
  errors,
}: Step1LeagueRosterProps) {
  const { width } = useWindowDimensions();
  const isNarrow = width < 400;

  const todayIso = new Date().toISOString().split('T')[0];

  const feeAmount = league.registration_fee ?? 0;
  const isFree = feeAmount === 0;
  const feeDisplay = isFree ? 'Free ($0.00)' : `$${Number(feeAmount).toFixed(2)}`;
  const maxTeams = league.max_teams ?? 8;
  const currentTeams = league.teams_count ?? 0;

  // Authoritative Captain resolved view
  const resolvedFullName =
    profile?.full_name?.trim() ||
    composeFullName(profile?.first_name, profile?.last_name) ||
    userFullName?.trim() ||
    '';
  const resolvedDisplayName = profile?.display_name?.trim() || '';
  const resolvedEmail = profile?.email?.trim() || userEmail?.trim() || '';
  const resolvedPhone = profile?.phone?.trim() || '';
  const resolvedGender = normalizeGenderOption(profile?.gender);
  const resolvedAge =
    calculateAgeFromDob(profile?.date_of_birth) ??
    (profile?.age != null ? profile.age : null) ??
    calculateAgeFromDob(captainDraft.dateOfBirth);
  const resolvedSkill = formatSkillRatingValue(profile?.skill_rating);

  const hasAnyMissingCaptainField =
    captainMissing.fullName ||
    captainMissing.phone ||
    captainMissing.gender ||
    captainMissing.dateOfBirth ||
    captainMissing.skillRating;

  const guestComputedAge = calculateAgeFromDob(guestPartner.dateOfBirth);

  return (
    <View style={styles.container}>
      {/* A. Compact League Summary Card */}
      <View style={styles.card}>
        <View style={styles.summaryStrip}>
          <View style={styles.summaryCell}>
            <AppText style={styles.summaryLabel}>Format</AppText>
            <AppText style={styles.summaryValue}>
              {isSingles ? 'Singles' : 'Doubles'}
            </AppText>
          </View>
          <View style={styles.summaryDivider} />
          <View style={styles.summaryCell}>
            <AppText style={styles.summaryLabel}>
              {isSingles ? 'Players' : 'Teams'}
            </AppText>
            <AppText style={styles.summaryValue}>
              {currentTeams} / {maxTeams}
            </AppText>
          </View>
          <View style={styles.summaryDivider} />
          <View style={styles.summaryCell}>
            <AppText style={styles.summaryLabel}>Entry Fee</AppText>
            <AppText
              style={[
                styles.summaryValue,
                isFree && { color: Colors.status.success },
              ]}
            >
              {feeDisplay}
            </AppText>
          </View>
        </View>

        {skillConfig.hasSkillRequirement ? (
          <View style={styles.leagueSkillNoteRow}>
            <AppText style={styles.leagueSkillNoteLabel}>Skill Eligibility:</AppText>
            <View style={styles.skillRequirementPill}>
              <AppText style={styles.skillRequirementPillText}>
                {skillConfig.skillLevelDisplay} (Per Player)
              </AppText>
            </View>
          </View>
        ) : null}
      </View>

      {/* B. Logged-in Player / Captain Profile Card */}
      <View style={styles.card}>
        <View style={styles.cardHeaderRow}>
          <View style={styles.identityHeader}>
            <View style={styles.avatarCircle}>
              <AppText style={styles.avatarInitial}>
                {(resolvedFullName || 'P').charAt(0).toUpperCase()}
              </AppText>
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <View style={styles.nameBadgeRow}>
                <AppText style={styles.cardTitle} numberOfLines={1}>
                  {resolvedFullName || 'Complete Your Name'}
                </AppText>
                {resolvedDisplayName && resolvedDisplayName !== resolvedFullName ? (
                  <AppText style={styles.displayNameText} numberOfLines={1}>
                    ({resolvedDisplayName})
                  </AppText>
                ) : null}
              </View>
              <View style={styles.roleBadgeRow}>
                <View style={styles.captainBadge}>
                  <AppText style={styles.captainBadgeText}>
                    {isSingles ? 'Player Profile' : 'Team Captain'}
                  </AppText>
                </View>
                {!hasAnyMissingCaptainField ? (
                  <View style={styles.verifiedProfilePill}>
                    <CheckCircle2 size={11} color="#059669" />
                    <AppText style={styles.verifiedProfileText}>Profile Ready</AppText>
                  </View>
                ) : (
                  <View style={styles.incompleteProfilePill}>
                    <AlertCircle size={11} color="#B45309" />
                    <AppText style={styles.incompleteProfileText}>Action Needed</AppText>
                  </View>
                )}
              </View>
            </View>
          </View>
        </View>

        {/* Read-only Profile Grid for Saved Fields */}
        <View style={styles.profileGrid}>
          <ProfileInfoCell label="Email" value={resolvedEmail || 'Not set'} fullWidth={isNarrow} />
          <ProfileInfoCell label="Phone" value={resolvedPhone || 'Missing'} missing={!resolvedPhone} fullWidth={isNarrow} />
          <ProfileInfoCell label="Gender" value={resolvedGender || 'Missing'} missing={!resolvedGender} />
          <ProfileInfoCell
            label="Age"
            value={resolvedAge !== null ? `${resolvedAge} yrs` : 'Missing'}
            missing={resolvedAge === null}
          />
          <ProfileInfoCell
            label="Skill Rating"
            value={resolvedSkill || 'Missing'}
            missing={!resolvedSkill}
          />
        </View>

        {/* Ask ONLY for Missing Profile Fields and allow saving directly to PlayerProfile */}
        {hasAnyMissingCaptainField ? (
          <View style={styles.missingProfileBox}>
            <View style={styles.missingHeaderRow}>
              <AlertCircle size={14} color="#B45309" />
              <AppText style={styles.missingTitle}>
                Complete missing profile details before continuing
              </AppText>
            </View>

            {captainMissing.fullName ? (
              <View style={styles.fieldBlock}>
                <AppText style={styles.fieldLabel}>
                  Full Name <AppText style={styles.requiredMark}>*</AppText>
                </AppText>
                <TextInput
                  style={[styles.input, errors.captainFullName && styles.inputError]}
                  value={captainDraft.fullName}
                  onChangeText={(v) => onChangeCaptainDraft({ fullName: v })}
                  placeholder="Enter your full name"
                  placeholderTextColor="#94A3B8"
                  autoCapitalize="words"
                />
                {errors.captainFullName ? (
                  <AppText style={styles.errorText}>{errors.captainFullName}</AppText>
                ) : null}
              </View>
            ) : null}

            {captainMissing.phone ? (
              <View style={styles.fieldBlock}>
                <InternationalPhoneInput
                  label="Phone Number"
                  required
                  value={captainDraft.phone}
                  onChangeText={(v) => onChangeCaptainDraft({ phone: v })}
                  error={errors.captainPhone}
                />
              </View>
            ) : null}

            {captainMissing.gender ? (
              <View style={styles.fieldBlock}>
                <AppText style={styles.fieldLabel}>
                  Gender <AppText style={styles.requiredMark}>*</AppText>
                </AppText>
                <View style={styles.chipsRow}>
                  {GENDER_OPTIONS.map((g) => {
                    const active = captainDraft.gender === g;
                    return (
                      <TouchableOpacity
                        key={g}
                        style={[styles.choiceChip, active && styles.choiceChipActive]}
                        onPress={() => onChangeCaptainDraft({ gender: g })}
                        activeOpacity={0.8}
                      >
                        <AppText style={[styles.choiceChipText, active && styles.choiceChipTextActive]}>
                          {g}
                        </AppText>
                      </TouchableOpacity>
                    );
                  })}
                </View>
                {errors.captainGender ? (
                  <AppText style={styles.errorText}>{errors.captainGender}</AppText>
                ) : null}
              </View>
            ) : null}

            {captainMissing.dateOfBirth ? (
              <View style={styles.fieldBlock}>
                <DatePickerInput
                  label="Date of Birth"
                  required
                  value={captainDraft.dateOfBirth}
                  onChange={(d) => onChangeCaptainDraft({ dateOfBirth: d })}
                  maxDate={todayIso}
                  placeholder="Select date of birth"
                  error={errors.captainDateOfBirth}
                  hint={
                    captainDraft.dateOfBirth && calculateAgeFromDob(captainDraft.dateOfBirth) !== null
                      ? `Calculated age: ${calculateAgeFromDob(captainDraft.dateOfBirth)} years`
                      : undefined
                  }
                />
              </View>
            ) : null}

            {captainMissing.skillRating ? (
              <View style={styles.fieldBlock}>
                <AppText style={styles.fieldLabel}>
                  Skill Rating <AppText style={styles.requiredMark}>*</AppText>
                </AppText>
                <View style={styles.chipsRow}>
                  {PLAYER_SKILL_RATING_OPTIONS.map((r) => {
                    const active = captainDraft.skillRating === r;
                    return (
                      <TouchableOpacity
                        key={r}
                        style={[styles.ratingChip, active && styles.choiceChipActive]}
                        onPress={() => onChangeCaptainDraft({ skillRating: r })}
                        activeOpacity={0.8}
                      >
                        <AppText style={[styles.choiceChipText, active && styles.choiceChipTextActive]}>
                          {r}
                        </AppText>
                      </TouchableOpacity>
                    );
                  })}
                </View>
                {errors.captainSkillRating ? (
                  <AppText style={styles.errorText}>{errors.captainSkillRating}</AppText>
                ) : null}
              </View>
            ) : null}

            <TouchableOpacity
              style={[styles.saveProfileBtn, isSavingProfile && styles.saveProfileBtnDisabled]}
              onPress={() => void onSaveCaptainProfile()}
              disabled={isSavingProfile}
              activeOpacity={0.85}
            >
              {isSavingProfile ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <UserCheck size={14} color="#FFFFFF" />
              )}
              <AppText style={styles.saveProfileBtnText}>
                {isSavingProfile ? 'Saving Profile...' : 'Save to Profile'}
              </AppText>
            </TouchableOpacity>
          </View>
        ) : null}
      </View>

      {/* C & D: Doubles-Only Team Name & Partner Selection */}
      {!isSingles ? (
        <>
          {/* Team Name Card */}
          <View style={styles.card}>
            <AppText style={styles.sectionTitle}>Team Name</AppText>
            <View style={styles.fieldBlockNoMargin}>
              <TextInput
                style={[styles.input, errors.teamName && styles.inputError]}
                value={teamName}
                onChangeText={onChangeTeamName}
                placeholder="Enter your doubles team name"
                placeholderTextColor="#94A3B8"
                autoCapitalize="words"
                maxLength={60}
              />
              {errors.teamName ? (
                <AppText style={styles.errorText}>{errors.teamName}</AppText>
              ) : null}
            </View>
          </View>

          {/* Doubles Partner Card */}
          <View style={styles.card}>
            <View style={styles.partnerHeaderRow}>
              <AppText style={styles.sectionTitle}>Doubles Partner</AppText>
              <View style={[styles.typeBadge, partnerType === 'guest' && styles.typeBadgeGuest]}>
                <AppText style={[styles.typeBadgeText, partnerType === 'guest' && styles.typeBadgeTextGuest]}>
                  {partnerType === 'club_member' ? 'Club Member' : 'Guest'}
                </AppText>
              </View>
            </View>

            {/* Partner Source Switcher */}
            <View style={styles.modeToggleRow}>
              <TouchableOpacity
                style={[styles.modeBtn, partnerType === 'club_member' && styles.modeBtnActive]}
                onPress={() => onChangePartnerType('club_member')}
                activeOpacity={0.85}
              >
                <Users size={14} color={partnerType === 'club_member' ? '#FFFFFF' : '#475569'} />
                <AppText style={[styles.modeBtnText, partnerType === 'club_member' && styles.modeBtnTextActive]}>
                  Club Member
                </AppText>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.modeBtn, partnerType === 'guest' && styles.modeBtnActive]}
                onPress={() => onChangePartnerType('guest')}
                activeOpacity={0.85}
              >
                <UserPlus size={14} color={partnerType === 'guest' ? '#FFFFFF' : '#475569'} />
                <AppText style={[styles.modeBtnText, partnerType === 'guest' && styles.modeBtnTextActive]}>
                  Guest / Manual
                </AppText>
              </TouchableOpacity>
            </View>

            {partnerType === 'club_member' ? (
              selectedPartner ? (
                <View style={styles.selectedMemberBox}>
                  <View style={styles.selectedMemberTop}>
                    <View style={styles.avatarCircleSecondary}>
                      <AppText style={styles.avatarInitial}>
                        {(selectedPartner.full_name || 'M').charAt(0).toUpperCase()}
                      </AppText>
                    </View>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <View style={styles.nameBadgeRow}>
                        <AppText style={styles.cardTitle} numberOfLines={1}>
                          {selectedPartner.full_name}
                        </AppText>
                        {selectedPartner.display_name &&
                        selectedPartner.display_name !== selectedPartner.full_name ? (
                          <AppText style={styles.displayNameText} numberOfLines={1}>
                            ({selectedPartner.display_name})
                          </AppText>
                        ) : null}
                      </View>
                      {selectedPartner.membership_number ? (
                        <AppText style={styles.memberSubText}>
                          Member #{selectedPartner.membership_number}
                        </AppText>
                      ) : null}
                    </View>
                    <TouchableOpacity
                      style={styles.changeBtn}
                      onPress={() => onSelectPartner(null)}
                      activeOpacity={0.8}
                    >
                      <AppText style={styles.changeBtnText}>Change</AppText>
                    </TouchableOpacity>
                  </View>

                  <View style={styles.profileGrid}>
                    <ProfileInfoCell label="Email" value={selectedPartner.email || 'Not set'} fullWidth={isNarrow} />
                    <ProfileInfoCell label="Phone" value={selectedPartner.phone || 'Not provided'} fullWidth={isNarrow} />
                    <ProfileInfoCell label="Gender" value={normalizeGenderOption(selectedPartner.gender) || 'Not set'} />
                    <ProfileInfoCell
                      label="Age"
                      value={selectedPartner.age != null ? `${selectedPartner.age} yrs` : 'Not set'}
                    />
                    <ProfileInfoCell
                      label="Skill Rating"
                      value={
                        formatSkillRatingValue(selectedPartner.skill_rating)
                          ? `${formatSkillRatingValue(selectedPartner.skill_rating)} (Verified)`
                          : formatSkillRatingValue(selectedPartnerRatingOverride) || 'Not set'
                      }
                      missing={
                        selectedPartner.skill_rating == null &&
                        !formatSkillRatingValue(selectedPartnerRatingOverride)
                      }
                    />
                  </View>

                  {selectedPartner.skill_rating == null ? (
                    <View style={styles.missingProfileBox}>
                      <AppText style={styles.fieldLabel}>
                        Partner Skill Rating (2.0 – 5.0) <AppText style={styles.requiredMark}>*</AppText>
                      </AppText>
                      <AppText style={styles.guestNotice}>
                        No verified profile rating is on file for this member. Enter their individual skill rating once here.
                      </AppText>
                      <View style={styles.chipsRow}>
                        {PLAYER_SKILL_RATING_OPTIONS.map((r) => {
                          const active = selectedPartnerRatingOverride === r;
                          return (
                            <TouchableOpacity
                              key={r}
                              style={[styles.ratingChip, active && styles.choiceChipActive]}
                              onPress={() => onChangeSelectedPartnerRating(r)}
                              activeOpacity={0.8}
                            >
                              <AppText style={[styles.choiceChipText, active && styles.choiceChipTextActive]}>
                                {r}
                              </AppText>
                            </TouchableOpacity>
                          );
                        })}
                      </View>
                      {errors.partnerSkillRating ? (
                        <AppText style={styles.errorText}>{errors.partnerSkillRating}</AppText>
                      ) : null}
                    </View>
                  ) : null}
                </View>
              ) : (
                <View>
                  <SearchInput
                    containerStyle={styles.searchBox}
                    inputStyle={styles.searchInput}
                    iconSize={15}
                    iconColor="#64748B"
                    value={memberSearch}
                    onChangeText={onChangeMemberSearch}
                    placeholder="Search eligible members by name, email, or #"
                    placeholderTextColor="#94A3B8"
                    clearAccessibilityLabel="Clear eligible member search"
                  />

                  {isLoadingPartners ? (
                    <View style={styles.loadingRow}>
                      <ActivityIndicator size="small" color={Colors.brand.primary} />
                      <AppText style={styles.loadingText}>Searching active club members...</AppText>
                    </View>
                  ) : eligiblePartners && eligiblePartners.length > 0 ? (
                    <View style={styles.memberList}>
                      {eligiblePartners.slice(0, 8).map((p) => {
                        const rLabel = formatSkillRatingValue(p.skill_rating);
                        return (
                          <TouchableOpacity
                            key={p.membership_id}
                            style={styles.memberOptionRow}
                            onPress={() => onSelectPartner(p)}
                            activeOpacity={0.8}
                          >
                            <View style={styles.memberOptionAvatar}>
                              <AppText style={styles.memberOptionAvatarText}>
                                {(p.full_name || 'M').charAt(0).toUpperCase()}
                              </AppText>
                            </View>
                            <View style={{ flex: 1, minWidth: 0 }}>
                              <AppText style={styles.memberOptionName} numberOfLines={1}>
                                {p.full_name}
                              </AppText>
                              <AppText style={styles.memberOptionMeta} numberOfLines={1}>
                                {p.email}
                                {rLabel ? ` · Rating ${rLabel}` : ' · Rating unset'}
                              </AppText>
                            </View>
                            <View style={styles.selectPill}>
                              <AppText style={styles.selectPillText}>Select</AppText>
                            </View>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  ) : (
                    <View style={styles.emptyBox}>
                      <AppText style={styles.emptyBoxText}>
                        No matching eligible club members found. Switch to Guest / Manual if your partner is not in this list.
                      </AppText>
                    </View>
                  )}

                  {errors.partnerSelection ? (
                    <AppText style={styles.errorText}>{errors.partnerSelection}</AppText>
                  ) : null}
                </View>
              )
            ) : (
              /* Guest / Manual Complete Intake */
              <View style={styles.guestForm}>
                <AppText style={styles.guestNotice}>
                  Enter complete guest details. Guest entries are recorded on your team roster without creating an unverified account.
                </AppText>

                {/* Row 1: First Name & Last Name */}
                <View style={[styles.twoColRow, isNarrow && styles.stackedRow]}>
                  <View style={styles.col}>
                    <AppText style={styles.fieldLabel}>
                      First Name <AppText style={styles.requiredMark}>*</AppText>
                    </AppText>
                    <TextInput
                      style={[styles.input, errors.guestFirstName && styles.inputError]}
                      value={guestPartner.firstName}
                      onChangeText={(val) => {
                        const nextFull = guestPartner.fullNameCustomized
                          ? guestPartner.fullName
                          : composeFullName(val, guestPartner.lastName);
                        onChangeGuestPartner({ firstName: val, fullName: nextFull });
                      }}
                      placeholder="First name"
                      placeholderTextColor="#94A3B8"
                      autoCapitalize="words"
                    />
                    {errors.guestFirstName ? (
                      <AppText style={styles.errorText}>{errors.guestFirstName}</AppText>
                    ) : null}
                  </View>

                  <View style={styles.col}>
                    <AppText style={styles.fieldLabel}>
                      Last Name <AppText style={styles.requiredMark}>*</AppText>
                    </AppText>
                    <TextInput
                      style={[styles.input, errors.guestLastName && styles.inputError]}
                      value={guestPartner.lastName}
                      onChangeText={(val) => {
                        const nextFull = guestPartner.fullNameCustomized
                          ? guestPartner.fullName
                          : composeFullName(guestPartner.firstName, val);
                        onChangeGuestPartner({ lastName: val, fullName: nextFull });
                      }}
                      placeholder="Last name"
                      placeholderTextColor="#94A3B8"
                      autoCapitalize="words"
                    />
                    {errors.guestLastName ? (
                      <AppText style={styles.errorText}>{errors.guestLastName}</AppText>
                    ) : null}
                  </View>
                </View>

                {/* Full Name */}
                <View style={styles.fieldBlock}>
                  <AppText style={styles.fieldLabel}>
                    Full Name <AppText style={styles.requiredMark}>*</AppText>
                  </AppText>
                  <TextInput
                    style={[styles.input, errors.guestFullName && styles.inputError]}
                    value={guestPartner.fullName}
                    onChangeText={(val) =>
                      onChangeGuestPartner({ fullName: val, fullNameCustomized: true })
                    }
                    placeholder="Partner full name"
                    placeholderTextColor="#94A3B8"
                    autoCapitalize="words"
                  />
                  {errors.guestFullName ? (
                    <AppText style={styles.errorText}>{errors.guestFullName}</AppText>
                  ) : null}
                </View>

                {/* Email */}
                <View style={styles.fieldBlock}>
                  <AppText style={styles.fieldLabel}>
                    Email Address <AppText style={styles.requiredMark}>*</AppText>
                  </AppText>
                  <TextInput
                    style={[styles.input, errors.guestEmail && styles.inputError]}
                    value={guestPartner.email}
                    onChangeText={(val) => onChangeGuestPartner({ email: val })}
                    placeholder="partner@example.com"
                    placeholderTextColor="#94A3B8"
                    keyboardType="email-address"
                    autoCapitalize="none"
                  />
                  {errors.guestEmail ? (
                    <AppText style={styles.errorText}>{errors.guestEmail}</AppText>
                  ) : null}
                </View>

                {/* Phone with Country Calling Code */}
                <View style={styles.fieldBlock}>
                  <InternationalPhoneInput
                    label="Phone Number"
                    required
                    value={guestPartner.phone}
                    onChangeText={(val) => onChangeGuestPartner({ phone: val })}
                    error={errors.guestPhone}
                  />
                </View>

                {/* Gender */}
                <View style={styles.fieldBlock}>
                  <AppText style={styles.fieldLabel}>
                    Gender <AppText style={styles.requiredMark}>*</AppText>
                  </AppText>
                  <View style={styles.chipsRow}>
                    {GENDER_OPTIONS.map((g) => {
                      const active = guestPartner.gender === g;
                      return (
                        <TouchableOpacity
                          key={g}
                          style={[styles.choiceChip, active && styles.choiceChipActive]}
                          onPress={() => onChangeGuestPartner({ gender: g })}
                          activeOpacity={0.8}
                        >
                          <AppText style={[styles.choiceChipText, active && styles.choiceChipTextActive]}>
                            {g}
                          </AppText>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                  {errors.guestGender ? (
                    <AppText style={styles.errorText}>{errors.guestGender}</AppText>
                  ) : null}
                </View>

                {/* Date of Birth + Age */}
                <View style={styles.fieldBlock}>
                  <DatePickerInput
                    label="Date of Birth"
                    required
                    value={guestPartner.dateOfBirth}
                    onChange={(d) => onChangeGuestPartner({ dateOfBirth: d })}
                    maxDate={todayIso}
                    placeholder="Select partner date of birth"
                    error={errors.guestDateOfBirth}
                    hint={guestComputedAge !== null ? `Calculated age: ${guestComputedAge} years` : undefined}
                  />
                </View>

                {/* Guest Individual Skill Rating */}
                <View style={styles.fieldBlockNoMargin}>
                  <AppText style={styles.fieldLabel}>
                    Skill Rating <AppText style={styles.requiredMark}>*</AppText>
                  </AppText>
                  <View style={styles.chipsRow}>
                    {PLAYER_SKILL_RATING_OPTIONS.map((r) => {
                      const active = guestPartner.skillRating === r;
                      return (
                        <TouchableOpacity
                          key={r}
                          style={[styles.ratingChip, active && styles.choiceChipActive]}
                          onPress={() => onChangeGuestPartner({ skillRating: r })}
                          activeOpacity={0.8}
                        >
                          <AppText style={[styles.choiceChipText, active && styles.choiceChipTextActive]}>
                            {r}
                          </AppText>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                  {errors.guestSkillRating ? (
                    <AppText style={styles.errorText}>{errors.guestSkillRating}</AppText>
                  ) : null}
                </View>
              </View>
            )}
          </View>
        </>
      ) : null}
    </View>
  );
}

function ProfileInfoCell({
  label,
  value,
  missing = false,
  fullWidth = false,
}: {
  label: string;
  value: string;
  missing?: boolean;
  fullWidth?: boolean;
}) {
  return (
    <View style={[styles.infoCell, fullWidth && styles.infoCellFull]}>
      <AppText style={styles.infoCellLabel}>{label}</AppText>
      <AppText
        style={[styles.infoCellValue, missing && styles.infoCellMissing]}
        numberOfLines={1}
      >
        {value}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: 12,
  },
  card: {
    backgroundColor: Colors.white,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#DCE8E2',
    padding: 14,
    ...Shadows.sm,
  },
  summaryStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  summaryCell: {
    flex: 1,
    alignItems: 'center',
  },
  summaryDivider: {
    width: 1,
    height: 28,
    backgroundColor: '#E2E8F0',
  },
  summaryLabel: {
    fontSize: 11,
    color: '#64748B',
    fontWeight: '600',
    marginBottom: 2,
  },
  summaryValue: {
    fontSize: 13.5,
    fontWeight: '700',
    color: '#0F2E28',
  },
  leagueSkillNoteRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
    marginTop: 10,
    paddingTop: 10,
  },
  leagueSkillNoteLabel: {
    fontSize: 12,
    color: '#64748B',
    fontWeight: '600',
  },
  skillRequirementPill: {
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 3,
  },
  skillRequirementPillText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#065F46',
  },
  cardHeaderRow: {
    marginBottom: 10,
  },
  identityHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  avatarCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: Colors.brand.primary,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  avatarCircleSecondary: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#0F766E',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  avatarInitial: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
  nameBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 5,
  },
  cardTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0F2E28',
  },
  displayNameText: {
    fontSize: 12,
    color: '#64748B',
    fontWeight: '500',
  },
  roleBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 4,
  },
  captainBadge: {
    backgroundColor: '#ECFDF5',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
  },
  captainBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#065F46',
  },
  verifiedProfilePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#F0FDF4',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  verifiedProfileText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#15803D',
  },
  incompleteProfilePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#FEF3C7',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  incompleteProfileText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#B45309',
  },
  profileGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    backgroundColor: '#F8FAF9',
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: '#ECF2EE',
  },
  infoCell: {
    width: '48%',
    minWidth: 120,
  },
  infoCellFull: {
    width: '100%',
  },
  infoCellLabel: {
    fontSize: 10.5,
    color: '#64748B',
    fontWeight: '600',
    textTransform: 'uppercase',
    letterSpacing: 0.3,
  },
  infoCellValue: {
    fontSize: 13,
    color: '#0F172A',
    fontWeight: '600',
    marginTop: 1,
  },
  infoCellMissing: {
    color: '#B45309',
  },
  missingProfileBox: {
    marginTop: 12,
    padding: 12,
    borderRadius: 12,
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    gap: 10,
  },
  missingHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  missingTitle: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#92400E',
    flex: 1,
  },
  saveProfileBtn: {
    height: 40,
    borderRadius: 10,
    backgroundColor: Colors.brand.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginTop: 2,
  },
  saveProfileBtnDisabled: {
    opacity: 0.65,
  },
  saveProfileBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  sectionTitle: {
    fontSize: 14.5,
    fontWeight: '700',
    color: '#0F2E28',
    marginBottom: 10,
  },
  partnerHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  typeBadge: {
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 2,
  },
  typeBadgeGuest: {
    backgroundColor: '#EFF6FF',
    borderColor: '#BFDBFE',
  },
  typeBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#065F46',
  },
  typeBadgeTextGuest: {
    color: '#1D4ED8',
  },
  modeToggleRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 12,
  },
  modeBtn: {
    flex: 1,
    height: 40,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#F8FAFC',
  },
  modeBtnActive: {
    backgroundColor: Colors.brand.primary,
    borderColor: Colors.brand.primary,
  },
  modeBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#475569',
  },
  modeBtnTextActive: {
    color: '#FFFFFF',
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 44,
    backgroundColor: '#F8FAF9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 12,
    gap: 8,
    marginBottom: 10,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    color: '#0F172A',
    height: '100%',
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 14,
    gap: 8,
  },
  loadingText: {
    fontSize: 12.5,
    color: '#64748B',
  },
  memberList: {
    gap: 8,
  },
  memberOptionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    backgroundColor: '#FFFFFF',
  },
  memberOptionAvatar: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#E6F4EC',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  memberOptionAvatarText: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.brand.primary,
  },
  memberOptionName: {
    fontSize: 13.5,
    fontWeight: '700',
    color: '#0F172A',
  },
  memberOptionMeta: {
    fontSize: 11.5,
    color: '#64748B',
    marginTop: 1,
  },
  selectPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
  },
  selectPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#065F46',
  },
  selectedMemberBox: {
    gap: 10,
  },
  selectedMemberTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  memberSubText: {
    fontSize: 11.5,
    color: '#64748B',
    marginTop: 1,
  },
  changeBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  changeBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#334155',
  },
  emptyBox: {
    padding: 14,
    borderRadius: 10,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  emptyBoxText: {
    fontSize: 12.5,
    color: '#64748B',
    textAlign: 'center',
    lineHeight: 18,
  },
  guestForm: {
    gap: 10,
  },
  guestNotice: {
    fontSize: 12,
    color: '#475569',
    backgroundColor: '#F8FAFC',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    lineHeight: 17,
  },
  twoColRow: {
    flexDirection: 'row',
    gap: 10,
  },
  stackedRow: {
    flexDirection: 'column',
  },
  col: {
    flex: 1,
  },
  fieldBlock: {
    marginBottom: 2,
  },
  fieldBlockNoMargin: {
    marginBottom: 0,
  },
  fieldLabel: {
    fontSize: 12.5,
    fontWeight: '600',
    color: '#334155',
    marginBottom: 5,
  },
  requiredMark: {
    color: '#DC2626',
  },
  input: {
    height: 44,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 12,
    fontSize: 14,
    color: '#0F172A',
  },
  inputError: {
    borderColor: '#EF4444',
  },
  errorText: {
    fontSize: 11.5,
    color: '#DC2626',
    fontWeight: '500',
    marginTop: 4,
  },
  chipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  choiceChip: {
    minWidth: 74,
    height: 36,
    paddingHorizontal: 12,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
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
  choiceChipActive: {
    backgroundColor: Colors.brand.primary,
    borderColor: Colors.brand.primary,
  },
  choiceChipText: {
    fontSize: 13,
    fontWeight: '400',
    color: Colors.text.secondary,
  },
  choiceChipTextActive: {
    color: '#FFFFFF',
    fontWeight: '600',
  },
});
