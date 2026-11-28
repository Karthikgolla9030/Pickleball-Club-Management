/**
 * Aught2 Pickleball — League Registration Modal
 *
 * Dedicated multi-step registration flow adhering to Section D:
 * Step 1: Format context, capacity, roster & team name (Singles vs Doubles dynamic fields)
 * Step 2: Skill level / rating confirmation (validated against 1.0 - 7.0)
 * Step 3: Fee display, transparent payment terms, review & submit
 */

import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import {
  AlertCircle,
  Calendar,
  Check,
  CheckCircle2,
  ChevronRight,
  CreditCard,
  DollarSign,
  Info,
  Search,
  Shield,
  Star,
  Trophy,
  User,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react-native';

import { AppText } from '@/components/AppText';
import { CheckoutModal, type CheckoutSummaryDetail } from '@/components/checkout';
import {
  useAuth,
  useLeagueEligiblePartners,
  usePlayerProfile,
  usePlayerRegisterLeague,
} from '@/hooks';
import { Colors, Radius, Shadows, Spacing } from '@/theme';
import type {
  LeagueEligiblePartner,
  LeagueSummary,
  LeagueTeam,
} from '@/types';
import { formatDate } from '@/utils/formatters';
import {
  calculateAgeFromDob,
  composeFullName,
  formatSkillRatingValue,
} from '@/utils/playerProfile';

export interface LeagueRegistrationModalProps {
  visible: boolean;
  onClose: () => void;
  league: LeagueSummary | null;
  onSuccess?: (team: LeagueTeam) => void;
}

const RATING_PRESETS = [2.5, 3.0, 3.5, 4.0, 4.5, 5.0];

export function LeagueRegistrationModal({
  visible,
  onClose,
  league,
  onSuccess,
}: LeagueRegistrationModalProps) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const { profile, refetch: refetchProfile } = usePlayerProfile();

  const [step, setStep] = useState<1 | 2>(1);
  const [isCheckoutOpen, setIsCheckoutOpen] = useState(false);
  const [confirmedTeam, setConfirmedTeam] = useState<LeagueTeam | null>(null);
  const [teamName, setTeamName] = useState('');
  const [partnerType, setPartnerType] = useState<'club_member' | 'guest'>('club_member');
  const [selectedPartner, setSelectedPartner] = useState<LeagueEligiblePartner | null>(null);
  const [manualPartnerName, setManualPartnerName] = useState('');
  const [memberSearch, setMemberSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [skillRating, setSkillRating] = useState<number | null>(null);
  const [agreedToTerms, setAgreedToTerms] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const leagueId = league?.id ?? null;
  const isSingles = (league?.team_size ?? 2) === 1;

  const { data: eligiblePartners, isLoading: isLoadingPartners } = useLeagueEligiblePartners(
    leagueId,
    debouncedSearch
  );
  const { mutateAsync: registerTeam, isPending: isSubmitting } = usePlayerRegisterLeague(leagueId);

  // Debounce member search
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(memberSearch);
    }, 250);
    return () => clearTimeout(timer);
  }, [memberSearch]);

  // Initialize from authoritative player profile when modal opens
  useEffect(() => {
    if (visible) {
      void refetchProfile();
    }
  }, [visible, refetchProfile]);

  useEffect(() => {
    if (visible && league) {
      setStep(1);
      setIsCheckoutOpen(false);
      setConfirmedTeam(null);
      setFormError(null);
      setAgreedToTerms(false);
      const savedRating =
        profile?.skill_rating != null && Number.isFinite(Number(profile.skill_rating))
          ? Number(profile.skill_rating)
          : null;
      setSkillRating(savedRating);

      const resolvedName =
        profile?.full_name?.trim() ||
        user?.full_name?.trim() ||
        composeFullName(profile?.first_name, profile?.last_name);
      if (isSingles) {
        setTeamName(resolvedName || profile?.display_name || '');
      } else {
        setTeamName('');
        setSelectedPartner(null);
        setManualPartnerName('');
        setPartnerType('club_member');
      }
    }
  }, [visible, league, profile, user, isSingles]);

  if (!league) return null;

  const feeAmount = league.registration_fee ?? 0;
  const isFree = feeAmount === 0;
  const feeDisplay = isFree ? 'Free' : `$${feeAmount.toFixed(2)}`;
  const maxTeams = league.max_teams ?? 12;
  const currentTeams = league.teams_count ?? 0;
  const isFull = currentTeams >= maxTeams;

  // Step 1 Validation
  const validateStep1 = () => {
    setFormError(null);
    if (!teamName.trim()) {
      setFormError(isSingles ? 'Please enter your entry name.' : 'Please enter a team name.');
      return false;
    }
    if (!isSingles) {
      if (partnerType === 'club_member') {
        if (!selectedPartner) {
          setFormError('Please select a doubles partner from active club members, or choose manual guest name.');
          return false;
        }
        if (selectedPartner.user_id === user?.id) {
          setFormError('You cannot select yourself as your doubles partner.');
          return false;
        }
      } else {
        if (!manualPartnerName.trim()) {
          setFormError('Please enter your doubles partner\'s full name.');
          return false;
        }
        const partnerLower = manualPartnerName.trim().toLowerCase();
        const myNameLower = (user?.full_name || '').toLowerCase().trim();
        if (partnerLower === myNameLower) {
          setFormError('You cannot enter yourself as your doubles partner.');
          return false;
        }
      }
    }
    return true;
  };

  // Step 2 Validation
  const validateStep2 = () => {
    setFormError(null);
    if (skillRating === null || isNaN(skillRating) || skillRating < 1.0 || skillRating > 7.0) {
      setFormError('Please select your skill rating (1.0 – 7.0).');
      return false;
    }
    return true;
  };

  const handleNext = () => {
    if (step === 1) {
      if (validateStep1()) setStep(2);
    } else if (step === 2) {
      if (!validateStep2()) return;
      if (league.status !== 'registration_open') {
        setFormError('Registration has closed for this league.');
        return;
      }
      if (isFull) {
        setFormError('This league has reached maximum team capacity.');
        return;
      }
      setIsCheckoutOpen(true);
    }
  };

  const handleBack = () => {
    setFormError(null);
    if (step === 2) setStep(1);
  };

  const handleCheckoutConfirm = async ({
    isFree,
    gatewayReady,
  }: {
    isFree: boolean;
    gatewayReady: boolean;
  }) => {
    setFormError(null);
    if (league.status !== 'registration_open') {
      throw new Error('Registration has closed for this league.');
    }
    if (isFull) {
      throw new Error('This league has reached maximum team capacity.');
    }

    const payload = {
      teamName: teamName.trim(),
      partnerMembershipId: isSingles ? null : (partnerType === 'club_member' ? selectedPartner?.membership_id : null),
      partnerName: isSingles ? null : (partnerType === 'guest' ? manualPartnerName.trim() : null),
      skillRating: skillRating as number,
      paymentCollected: isFree || gatewayReady,
    };

    try {
      const team = await registerTeam(payload);
      setConfirmedTeam(team);
      queryClient.invalidateQueries({ queryKey: ['player', 'profile'] });
      queryClient.invalidateQueries({ queryKey: ['player', 'my-bookings'] });
      queryClient.invalidateQueries({ queryKey: ['player', 'payments'] });
      queryClient.invalidateQueries({ queryKey: ['player', 'activity'] });
      queryClient.invalidateQueries({ queryKey: ['player', 'upcoming-activities'] });
      return {
        reference: `LG-${String(team.id || '').slice(0, 8).toUpperCase()}`,
        status: 'confirmed',
        paymentStatus: isFree
          ? ('free' as const)
          : gatewayReady
          ? ('succeeded' as const)
          : ('pending' as const),
        title: 'Registration Confirmed',
        subtitle: `"${team.name}" is registered for ${league.name}.`,
        noticeText: isFree
          ? 'Your complimentary league entry has been confirmed.'
          : !gatewayReady
          ? 'Your team entry is saved. Entry fee collection is pending.'
          : undefined,
        rawResult: team,
      };
    } catch (err: any) {
      const msg = err?.response?.data?.detail || err?.message || 'Failed to complete registration.';
      setFormError(msg);
      throw new Error(msg);
    }
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <SafeAreaView style={styles.modalSafe} edges={['top', 'bottom']}>
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.keyboardContainer}
        >
          {/* Header */}
          <View style={styles.topHeader}>
            <View style={styles.headerInfo}>
              <AppText style={styles.headerTitle}>League Registration</AppText>
              <AppText style={styles.headerLeagueName} numberOfLines={1}>
                {league.name}
              </AppText>
            </View>
            <TouchableOpacity
              onPress={onClose}
              style={styles.closeBtn}
              hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
              accessibilityRole="button"
              accessibilityLabel="Close registration modal"
            >
              <X size={20} color="#64748B" />
            </TouchableOpacity>
          </View>

          {/* Stepper Progress Indicator */}
          <View style={styles.stepperContainer}>
            <View style={styles.stepItem}>
              <View style={[styles.stepCircle, step >= 1 && styles.stepCircleActive]}>
                <AppText style={[styles.stepNum, step >= 1 && styles.stepNumActive]}>1</AppText>
              </View>
              <AppText style={[styles.stepLabel, step >= 1 && styles.stepLabelActive]}>Roster</AppText>
            </View>
            <View style={[styles.stepLine, step >= 2 && styles.stepLineActive]} />
            <View style={styles.stepItem}>
              <View style={[styles.stepCircle, step >= 2 && styles.stepCircleActive]}>
                <AppText style={[styles.stepNum, step >= 2 && styles.stepNumActive]}>2</AppText>
              </View>
              <AppText style={[styles.stepLabel, step >= 2 && styles.stepLabelActive]}>Rating</AppText>
            </View>
            <View style={[styles.stepLine, isCheckoutOpen && styles.stepLineActive]} />
            <View style={styles.stepItem}>
              <View style={[styles.stepCircle, isCheckoutOpen && styles.stepCircleActive]}>
                <AppText style={[styles.stepNum, isCheckoutOpen && styles.stepNumActive]}>3</AppText>
              </View>
              <AppText style={[styles.stepLabel, isCheckoutOpen && styles.stepLabelActive]}>Checkout</AppText>
            </View>
          </View>

          {formError ? (
            <View style={styles.errorBanner}>
              <Info size={16} color="#DC2626" />
              <AppText style={styles.errorBannerText}>{formError}</AppText>
            </View>
          ) : null}

          {/* Body Content */}
          <ScrollView
            style={styles.scrollBody}
            contentContainerStyle={styles.scrollContent}
            keyboardShouldPersistTaps="handled"
          >
            {/* ─── STEP 1: Roster & Names ─── */}
            {step === 1 && (
              <View style={styles.stepSection}>
                {/* League Format & Fee Quick Card */}
                <View style={styles.formatSummaryCard}>
                  <View style={styles.summaryItem}>
                    <AppText style={styles.summaryLabel}>Format</AppText>
                    <AppText style={styles.summaryVal}>
                      {isSingles ? 'Singles (1 Player)' : 'Doubles (2 Players)'}
                    </AppText>
                  </View>
                  <View style={styles.summaryDivider} />
                  <View style={styles.summaryItem}>
                    <AppText style={styles.summaryLabel}>Capacity</AppText>
                    <AppText style={styles.summaryVal}>
                      {currentTeams} / {maxTeams} Teams
                    </AppText>
                  </View>
                  <View style={styles.summaryDivider} />
                  <View style={styles.summaryItem}>
                    <AppText style={styles.summaryLabel}>Entry Fee</AppText>
                    <AppText style={[styles.summaryVal, { color: isFree ? '#16A34A' : '#0F172A' }]}>
                      {feeDisplay}
                    </AppText>
                  </View>
                </View>

                {/* Team / Entry Name Input */}
                <View style={styles.fieldGroup}>
                  <AppText style={styles.fieldLabel}>
                    {isSingles ? 'Entry Display Name' : 'Team Name'} <AppText style={styles.reqAsterisk}>*</AppText>
                  </AppText>
                  <TextInput
                    style={styles.textInput}
                    value={teamName}
                    onChangeText={setTeamName}
                    placeholder={isSingles ? 'e.g. Solo Ace' : 'e.g. Echo Elites'}
                    placeholderTextColor="#94A3B8"
                    autoCapitalize="words"
                    maxLength={60}
                  />
                  <AppText style={styles.fieldHint}>
                    This name will appear on official weekly match schedules and standings.
                  </AppText>
                </View>

                {/* Registering Player Card */}
                {(() => {
                  const playerFull =
                    profile?.full_name?.trim() ||
                    user?.full_name?.trim() ||
                    composeFullName(profile?.first_name, profile?.last_name) ||
                    'Player';
                  const playerDisplay = profile?.display_name?.trim();
                  const playerAge = profile?.age ?? calculateAgeFromDob(profile?.date_of_birth);
                  const metaParts = [
                    profile?.email || user?.email || '',
                    profile?.phone || '',
                    profile?.gender || '',
                    playerAge !== null && playerAge !== undefined ? `Age ${playerAge}` : '',
                  ].filter(Boolean);
                  return (
                    <View style={styles.playerCard}>
                      <View style={styles.avatarCircle}>
                        <AppText style={styles.avatarInitial}>
                          {playerFull.charAt(0).toUpperCase()}
                        </AppText>
                      </View>
                      <View style={{ flex: 1, marginLeft: 12 }}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                          <AppText style={styles.playerName}>{playerFull}</AppText>
                          {playerDisplay && playerDisplay !== playerFull ? (
                            <AppText style={{ fontSize: 11, color: '#64748B', fontWeight: '600' }}>
                              ({playerDisplay})
                            </AppText>
                          ) : null}
                          <View style={styles.roleTag}>
                            <AppText style={styles.roleTagText}>{isSingles ? 'Player' : 'Captain'}</AppText>
                          </View>
                        </View>
                        <AppText style={styles.playerSub}>{metaParts.join(' • ')}</AppText>
                      </View>
                      <UserCheck size={20} color="#16A34A" />
                    </View>
                  );
                })()}

                {/* Doubles Partner Section (Only if Doubles) */}
                {!isSingles && (
                  <View style={styles.partnerSection}>
                    <AppText style={styles.sectionHeader}>Doubles Partner</AppText>

                    {/* Mode Toggle */}
                    <View style={styles.modeToggleRow}>
                      <TouchableOpacity
                        style={[
                          styles.modeBtn,
                          partnerType === 'club_member' && styles.modeBtnActive,
                        ]}
                        onPress={() => {
                          setPartnerType('club_member');
                          setFormError(null);
                        }}
                      >
                        <Users size={14} color={partnerType === 'club_member' ? '#FFFFFF' : '#475569'} />
                        <AppText
                          style={[
                            styles.modeBtnText,
                            partnerType === 'club_member' && styles.modeBtnTextActive,
                          ]}
                        >
                          Club Member
                        </AppText>
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={[
                          styles.modeBtn,
                          partnerType === 'guest' && styles.modeBtnActive,
                        ]}
                        onPress={() => {
                          setPartnerType('guest');
                          setFormError(null);
                        }}
                      >
                        <UserPlus size={14} color={partnerType === 'guest' ? '#FFFFFF' : '#475569'} />
                        <AppText
                          style={[
                            styles.modeBtnText,
                            partnerType === 'guest' && styles.modeBtnTextActive,
                          ]}
                        >
                          Guest / Manual
                        </AppText>
                      </TouchableOpacity>
                    </View>

                    {partnerType === 'club_member' ? (
                      <View>
                        {/* Selected Partner Pill if chosen */}
                        {selectedPartner ? (
                          <View style={styles.selectedPartnerCard}>
                            <View style={styles.avatarCirclePartner}>
                              <AppText style={styles.avatarInitial}>
                                {selectedPartner.full_name.charAt(0).toUpperCase()}
                              </AppText>
                            </View>
                            <View style={{ flex: 1, marginLeft: 12 }}>
                              <AppText style={styles.playerName}>{selectedPartner.full_name}</AppText>
                              <AppText style={styles.playerSub}>
                                {selectedPartner.membership_number ? `#${selectedPartner.membership_number} • ` : ''}
                                {selectedPartner.skill_rating != null
                                  ? `Rating: ${formatSkillRatingValue(selectedPartner.skill_rating)}`
                                  : 'Rating: Not set'}
                              </AppText>
                            </View>
                            <TouchableOpacity
                              onPress={() => setSelectedPartner(null)}
                              style={styles.changePartnerBtn}
                            >
                              <AppText style={styles.changePartnerText}>Change</AppText>
                            </TouchableOpacity>
                          </View>
                        ) : (
                          <View>
                            <View style={styles.searchRow}>
                              <Search size={16} color="#94A3B8" />
                              <TextInput
                                style={styles.searchInput}
                                value={memberSearch}
                                onChangeText={setMemberSearch}
                                placeholder="Search active members by name or #"
                                placeholderTextColor="#94A3B8"
                              />
                            </View>

                            {isLoadingPartners ? (
                              <View style={styles.loadingBox}>
                                <ActivityIndicator size="small" color="#0D9488" />
                                <AppText style={styles.loadingText}>Searching club members...</AppText>
                              </View>
                            ) : eligiblePartners && eligiblePartners.length > 0 ? (
                              <View style={styles.partnerList}>
                                {eligiblePartners.slice(0, 6).map((p) => (
                                  <TouchableOpacity
                                    key={p.membership_id}
                                    style={styles.partnerOptionItem}
                                    onPress={() => {
                                      setSelectedPartner(p);
                                      setFormError(null);
                                    }}
                                  >
                                    <View style={styles.optionAvatar}>
                                      <AppText style={styles.optionAvatarText}>
                                        {p.full_name.charAt(0).toUpperCase()}
                                      </AppText>
                                    </View>
                                    <View style={{ flex: 1, marginLeft: 10 }}>
                                      <AppText style={styles.optionName}>{p.full_name}</AppText>
                                      <AppText style={styles.optionSub}>
                                        {p.membership_number ? `#${p.membership_number} • ` : ''}
                                        {p.skill_rating != null ? `Rating ${formatSkillRatingValue(p.skill_rating)}` : 'Rating not set'}
                                      </AppText>
                                    </View>
                                    <View style={styles.selectBtnPill}>
                                      <AppText style={styles.selectBtnPillText}>Select</AppText>
                                    </View>
                                  </TouchableOpacity>
                                ))}
                              </View>
                            ) : (
                              <View style={styles.emptyMembersBox}>
                                <AppText style={styles.emptyMembersText}>
                                  No other eligible members found. You can switch to Guest / Manual to enter your partner's name.
                                </AppText>
                              </View>
                            )}
                          </View>
                        )}
                      </View>
                    ) : (
                      <View style={styles.fieldGroup}>
                        <AppText style={styles.fieldLabel}>
                          Partner Full Name <AppText style={styles.reqAsterisk}>*</AppText>
                        </AppText>
                        <TextInput
                          style={styles.textInput}
                          value={manualPartnerName}
                          onChangeText={setManualPartnerName}
                          placeholder="e.g. Dylan O'Brien"
                          placeholderTextColor="#94A3B8"
                          autoCapitalize="words"
                        />
                      </View>
                    )}
                  </View>
                )}
              </View>
            )}

            {/* ─── STEP 2: Skill Rating & Fee ─── */}
            {step === 2 && (
              <View style={styles.stepSection}>
                <View style={styles.infoBanner}>
                  <Star size={18} color="#0D9488" />
                  <View style={{ flex: 1, marginLeft: 10 }}>
                    <AppText style={styles.infoBannerTitle}>Competition Rating Scale</AppText>
                    <AppText style={styles.infoBannerSub}>
                      Ratings follow standard pickleball levels (2.0 to 5.5+). Enter your verified skill level to ensure balanced league scheduling.
                    </AppText>
                  </View>
                </View>

                {/* Rating Input and Chips */}
                <View style={styles.fieldGroup}>
                  <AppText style={styles.fieldLabel}>
                    Your Skill Rating <AppText style={styles.reqAsterisk}>*</AppText>
                  </AppText>

                  <View style={styles.ratingDisplayRow}>
                    <View style={styles.ratingDisplayBadge}>
                      <AppText style={styles.ratingDisplayNum}>
                        {skillRating !== null ? skillRating.toFixed(1) : '—'}
                      </AppText>
                      <AppText style={styles.ratingDisplayUnit}>DUPR / Club Rating</AppText>
                    </View>
                  </View>

                  {/* Preset Pills */}
                  <View style={styles.presetsRow}>
                    {RATING_PRESETS.map((p) => (
                      <TouchableOpacity
                        key={p}
                        style={[
                          styles.presetChip,
                          skillRating === p && styles.presetChipActive,
                        ]}
                        onPress={() => setSkillRating(p)}
                      >
                        <AppText
                          style={[
                            styles.presetChipText,
                            skillRating === p && styles.presetChipTextActive,
                          ]}
                        >
                          {p.toFixed(1)}
                        </AppText>
                      </TouchableOpacity>
                    ))}
                  </View>

                  <AppText style={styles.fieldHint}>
                    Pre-filled from your player profile. You can adjust if your rating has recently updated.
                  </AppText>
                </View>
              </View>
            )}
          </ScrollView>

          {/* Form Error Banner */}
          {formError ? (
            <View style={styles.formErrorBox}>
              <View style={styles.formErrorRow}>
                <AlertCircle size={16} color="#DC2626" style={{ marginTop: 2 }} />
                <AppText style={styles.formErrorText}>{formError}</AppText>
              </View>
              {(formError.toLowerCase().includes('member') || formError.toLowerCase().includes('membership')) && league.club_id ? (
                <TouchableOpacity
                  style={styles.formErrorClubBtn}
                  onPress={() => {
                    onClose();
                    router.push({
                      pathname: '/player/club-details' as any,
                      params: { id: league.club_id },
                    });
                  }}
                  activeOpacity={0.8}
                >
                  <AppText style={styles.formErrorClubBtnText}>
                    View {league.club_name || 'Host Club'} & Request Membership →
                  </AppText>
                </TouchableOpacity>
              ) : null}
            </View>
          ) : null}

          {/* Bottom Actions Bar */}
          <View style={styles.bottomBar}>
            {step > 1 ? (
              <TouchableOpacity
                style={styles.backBtn}
                onPress={handleBack}
                disabled={isSubmitting}
              >
                <AppText style={styles.backBtnText}>Back</AppText>
              </TouchableOpacity>
            ) : null}

            <TouchableOpacity
              style={styles.primaryBtn}
              onPress={handleNext}
              disabled={isSubmitting}
            >
              <AppText style={styles.primaryBtnText}>
                {step < 2 ? 'Continue' : 'Continue to Checkout'}
              </AppText>
              <ChevronRight size={18} color="#FFFFFF" />
            </TouchableOpacity>
          </View>
        </KeyboardAvoidingView>

        {isCheckoutOpen && (
          <CheckoutModal
            visible={isCheckoutOpen}
            onClose={() => {
              setIsCheckoutOpen(false);
              if (confirmedTeam) {
                onSuccess?.(confirmedTeam);
              }
              onClose();
            }}
            showBackButton
            onBack={() => setIsCheckoutOpen(false)}
            clubId={league.club_id || ''}
            clubName={league.club_name || undefined}
            purpose="league"
            activityId={league.id}
            activityTitle={league.name}
            activitySubtitle={`${isSingles ? 'Singles' : 'Doubles'} League · ${league.number_of_weeks} Weeks`}
            requiresAgreement
            agreementLabel="I confirm that the roster and rating information submitted above is accurate, and I agree to participate in scheduled matches according to league rules."
            summaryDetails={[
              {
                key: 'division',
                label: 'Format',
                value: `${isSingles ? 'Singles' : 'Doubles'} League`,
                icon: 'trophy',
              },
              {
                key: 'season',
                label: 'Season',
                value: `${league.number_of_weeks} Weeks · Top ${league.playoff_team_count} Playoffs`,
                icon: 'calendar',
              },
              {
                key: 'team',
                label: isSingles ? 'Entry Name' : 'Team Name',
                value: teamName.trim(),
                icon: 'award',
              },
              {
                key: 'players',
                label: 'Player(s)',
                value: isSingles
                  ? profile?.full_name || user?.full_name || 'Player'
                  : `${profile?.full_name || user?.full_name || 'Player'} & ${
                      partnerType === 'club_member'
                        ? selectedPartner?.full_name || 'Partner'
                        : manualPartnerName.trim()
                    }`,
                icon: 'users',
              },
              {
                key: 'rating',
                label: 'Declared Rating',
                value: skillRating !== null ? skillRating.toFixed(1) : '—',
                icon: 'tag',
              },
            ] as CheckoutSummaryDetail[]}
            onConfirmSubmit={handleCheckoutConfirm}
            onSuccess={() => {
              // Shared CheckoutModal displays confirmation until user taps Done
            }}
          />
        )}
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  modalSafe: {
    flex: 1,
    backgroundColor: '#F8FAF9',
  },
  keyboardContainer: {
    flex: 1,
  },
  topHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 14,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  headerInfo: {
    flex: 1,
    marginRight: 12,
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#0F172A',
  },
  headerLeagueName: {
    fontSize: 13,
    color: '#64748B',
    marginTop: 2,
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepperContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 14,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  stepItem: {
    alignItems: 'center',
  },
  stepCircle: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  stepCircleActive: {
    backgroundColor: '#0D9488',
  },
  stepNum: {
    fontSize: 13,
    fontWeight: '700',
    color: '#64748B',
  },
  stepNumActive: {
    color: '#FFFFFF',
  },
  stepLabel: {
    fontSize: 11,
    color: '#94A3B8',
    fontWeight: '500',
  },
  stepLabelActive: {
    color: '#0D9488',
    fontWeight: '700',
  },
  stepLine: {
    width: 48,
    height: 2,
    backgroundColor: '#E2E8F0',
    marginHorizontal: 8,
    marginBottom: 16,
  },
  stepLineActive: {
    backgroundColor: '#0D9488',
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FEE2E2',
    paddingHorizontal: 16,
    paddingVertical: 10,
    marginHorizontal: 16,
    marginTop: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#FCA5A5',
  },
  errorBannerText: {
    flex: 1,
    marginLeft: 8,
    fontSize: 13,
    color: '#B91C1C',
    fontWeight: '500',
  },
  scrollBody: {
    flex: 1,
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 32,
  },
  stepSection: {},
  formatSummaryCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    paddingVertical: 14,
    paddingHorizontal: 12,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    ...Shadows.sm,
  },
  summaryItem: {
    alignItems: 'center',
  },
  summaryLabel: {
    fontSize: 11,
    color: '#64748B',
    marginBottom: 4,
    fontWeight: '500',
  },
  summaryVal: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0F172A',
  },
  summaryDivider: {
    width: 1,
    height: 28,
    backgroundColor: '#E2E8F0',
  },
  fieldGroup: {
    marginBottom: 16,
  },
  fieldLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: '#334155',
    marginBottom: 6,
  },
  reqAsterisk: {
    color: '#DC2626',
  },
  textInput: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
    color: '#0F172A',
  },
  fieldHint: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 6,
  },
  playerCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 14,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  avatarCircle: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#0D9488',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarCirclePartner: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#3B82F6',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarInitial: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 17,
  },
  playerName: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0F172A',
  },
  playerSub: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
  },
  roleTag: {
    backgroundColor: '#ECFDF5',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
    marginLeft: 8,
  },
  roleTagText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#059669',
  },
  partnerSection: {
    marginTop: 8,
  },
  sectionHeader: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0F172A',
    marginBottom: 10,
  },
  modeToggleRow: {
    flexDirection: 'row',
    backgroundColor: '#E2E8F0',
    borderRadius: 10,
    padding: 3,
    marginBottom: 14,
  },
  modeBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
    borderRadius: 8,
  },
  modeBtnActive: {
    backgroundColor: '#0D9488',
  },
  modeBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#475569',
    marginLeft: 6,
  },
  modeBtnTextActive: {
    color: '#FFFFFF',
  },
  selectedPartnerCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#EFF6FF',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#BFDBFE',
  },
  changePartnerBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#DBEAFE',
  },
  changePartnerText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#1D4ED8',
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    paddingHorizontal: 12,
    marginBottom: 10,
  },
  searchInput: {
    flex: 1,
    paddingVertical: 10,
    paddingHorizontal: 8,
    fontSize: 14,
    color: '#0F172A',
  },
  loadingBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
  },
  loadingText: {
    marginLeft: 8,
    fontSize: 13,
    color: '#64748B',
  },
  partnerList: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    overflow: 'hidden',
  },
  partnerOptionItem: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  optionAvatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#E0F2FE',
    alignItems: 'center',
    justifyContent: 'center',
  },
  optionAvatarText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0284C7',
  },
  optionName: {
    fontSize: 14,
    fontWeight: '600',
    color: '#0F172A',
  },
  optionSub: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
  },
  selectBtnPill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#F0FDF4',
    borderWidth: 1,
    borderColor: '#BBF7D0',
  },
  selectBtnPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#16A34A',
  },
  emptyMembersBox: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 16,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  emptyMembersText: {
    fontSize: 13,
    color: '#64748B',
    textAlign: 'center',
    lineHeight: 18,
  },
  infoBanner: {
    flexDirection: 'row',
    backgroundColor: '#F0FDFA',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#CCFBF1',
    marginBottom: 16,
  },
  infoBannerTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0F766E',
  },
  infoBannerSub: {
    fontSize: 12,
    color: '#115E59',
    marginTop: 4,
    lineHeight: 16,
  },
  ratingDisplayRow: {
    alignItems: 'center',
    marginVertical: 10,
  },
  ratingDisplayBadge: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    paddingHorizontal: 24,
    paddingVertical: 14,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    ...Shadows.sm,
  },
  ratingDisplayNum: {
    fontSize: 32,
    fontWeight: '800',
    color: '#0D9488',
  },
  ratingDisplayUnit: {
    fontSize: 12,
    color: '#64748B',
    fontWeight: '500',
    marginTop: 2,
  },
  presetsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    justifyContent: 'center',
    marginVertical: 10,
  },
  presetChip: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 20,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  presetChipActive: {
    backgroundColor: '#0D9488',
    borderColor: '#0D9488',
  },
  presetChipText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#475569',
  },
  presetChipTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  feeBreakdownCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginTop: 10,
    ...Shadows.sm,
  },
  feeHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 14,
  },
  feeCardTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0F172A',
    marginLeft: 8,
  },
  feeRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 6,
  },
  feeItemLabel: {
    fontSize: 13,
    color: '#64748B',
  },
  feeItemVal: {
    fontSize: 13,
    fontWeight: '600',
    color: '#0F172A',
  },
  feeDivider: {
    height: 1,
    backgroundColor: '#E2E8F0',
    marginVertical: 10,
  },
  feeTotalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 4,
  },
  feeTotalLabel: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0F172A',
  },
  feeTotalVal: {
    fontSize: 18,
    fontWeight: '800',
    color: '#0D9488',
  },
  paymentTermsBox: {
    flexDirection: 'row',
    backgroundColor: '#F8FAF9',
    borderRadius: 10,
    padding: 10,
    marginTop: 12,
  },
  paymentTermsText: {
    flex: 1,
    marginLeft: 6,
    fontSize: 11,
    color: '#64748B',
    lineHeight: 15,
  },
  reviewCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 16,
    ...Shadows.sm,
  },
  reviewHeader: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  reviewLeagueTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#0F172A',
  },
  reviewLeagueSub: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
  },
  reviewDivider: {
    height: 1,
    backgroundColor: '#E2E8F0',
    marginVertical: 14,
  },
  reviewGrid: {},
  reviewRow: {
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#F8FAF9',
  },
  reviewRowLabel: {
    fontSize: 12,
    color: '#64748B',
    fontWeight: '500',
    marginBottom: 2,
  },
  reviewRowVal: {
    fontSize: 14,
    fontWeight: '600',
    color: '#0F172A',
  },
  termsRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: '#CBD5E1',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
    marginTop: 2,
  },
  checkboxActive: {
    backgroundColor: '#0D9488',
    borderColor: '#0D9488',
  },
  termsText: {
    flex: 1,
    fontSize: 12,
    color: '#475569',
    lineHeight: 18,
  },
  bottomBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 14,
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    gap: 12,
  },
  backBtn: {
    paddingHorizontal: 20,
    paddingVertical: 14,
    borderRadius: 12,
    backgroundColor: '#F1F5F9',
  },
  backBtnText: {
    fontSize: 15,
    fontWeight: '600',
    color: '#475569',
  },
  primaryBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#0D9488',
    paddingVertical: 14,
    borderRadius: 12,
    gap: 6,
  },
  primaryBtnDisabled: {
    backgroundColor: '#94A3B8',
  },
  primaryBtnText: {
    fontSize: 15,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  formErrorBox: {
    marginHorizontal: 20,
    marginBottom: 8,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FCA5A5',
    borderRadius: 10,
    padding: 12,
    gap: 8,
  },
  formErrorRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  formErrorText: {
    flex: 1,
    fontSize: 12.5,
    color: '#DC2626',
    lineHeight: 18,
  },
  formErrorClubBtn: {
    backgroundColor: '#DC2626',
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 12,
    alignSelf: 'flex-start',
  },
  formErrorClubBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#FFFFFF',
  },
});
