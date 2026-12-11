/**
 * Aught2 Pickleball — League Registration Modal (Redesigned)
 *
 * Clean, commercial 3-step registration flow synced with Player Side design system:
 *   Step 1 (Roster): Essential league summary, logged-in Captain profile completion,
 *                    Team Name (Doubles only), Club Member / Complete Guest Partner selection.
 *   Step 2 (Rating): Independent per-player skill rating verification (2.0–5.0 max, never team average).
 *   Step 3 (Checkout): Authoritative backend Checkout & Payment verification + atomic synchronization.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useQueryClient } from '@tanstack/react-query';
import { AlertCircle, ChevronRight } from 'lucide-react-native';
import { useRouter } from 'expo-router';

import { AppText } from '@/components/AppText';
import { CheckoutModal, type CheckoutSummaryDetail } from '@/components/checkout';
import { validateInternationalPhone } from '@/components/InternationalPhoneInput';
import {
  invalidateLeagueSyncQueries,
  useAuth,
  useLeagueEligiblePartners,
  usePlayerLeagueDetails,
  usePlayerLeagueRegistrationStatus,
  usePlayerProfile,
} from '@/hooks';
import { Colors } from '@/theme';
import { getLeagueLifecycle } from '@/utils/competitionLifecycle';
import type { LeagueEligiblePartner, LeagueSummary, LeagueTeam } from '@/types';
import {
  calculateAgeFromDob,
  composeFullName,
  evaluateIndividualSkillEligibility,
  extractCallingCode,
  formatSkillRatingValue,
  normalizeGenderOption,
} from '@/utils/playerProfile';
import { LeagueRegistrationDetailsModal } from './LeagueRegistrationDetailsModal';
import { LeagueRegistrationHeader } from './LeagueRegistrationHeader';
import { Step1LeagueRoster } from './Step1LeagueRoster';
import { Step2LeagueRatings } from './Step2LeagueRatings';
import {
  clearLeagueRegistrationDraft,
  loadLeagueRegistrationDraft,
  parseLeagueConfig,
  saveLeagueRegistrationDraft,
  type CaptainCompletionState,
  type GuestPartnerState,
  type LeagueRosterErrors,
  type SkillRatingSource,
} from './types';

export interface LeagueRegistrationModalProps {
  visible: boolean;
  onClose: () => void;
  league: LeagueSummary | null;
  onSuccess?: (team: LeagueTeam) => void;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const INITIAL_GUEST: GuestPartnerState = {
  firstName: '',
  lastName: '',
  fullName: '',
  fullNameCustomized: false,
  email: '',
  phone: '',
  gender: '',
  dateOfBirth: '',
  skillRating: '',
};

export function LeagueRegistrationModal({
  visible,
  onClose,
  league,
  onSuccess,
}: LeagueRegistrationModalProps) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const { profile, updateProfile, isUpdatingProfile, refetch: refetchProfile } = usePlayerProfile();

  const leagueId = league?.id ?? null;

  // Always fetch latest league details & registration status when modal opens
  const { data: detailedLeague } = usePlayerLeagueDetails(visible ? leagueId : null);
  const { data: regStatus, refetch: refetchRegStatus } = usePlayerLeagueRegistrationStatus(
    visible ? leagueId : null,
  );

  const activeLeague = detailedLeague ?? league;
  const isSingles = (activeLeague?.team_size ?? 2) === 1;
  const skillConfig = useMemo(() => parseLeagueConfig(activeLeague), [activeLeague]);

  const [step, setStep] = useState<1 | 2>(1);
  const [isCheckoutOpen, setIsCheckoutOpen] = useState(false);
  const [isProcessingNext, setIsProcessingNext] = useState(false);
  const [completedReg, setCompletedReg] = useState<any>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [errors, setErrors] = useState<LeagueRosterErrors>({});

  // Captain inline missing-field draft
  const [captainDraft, setCaptainDraft] = useState<CaptainCompletionState>({
    fullName: '',
    phone: '',
    gender: '',
    dateOfBirth: '',
    skillRating: '',
  });

  // Doubles roster state
  const [teamName, setTeamName] = useState('');
  const [partnerType, setPartnerType] = useState<'club_member' | 'guest'>('club_member');
  const [memberSearch, setMemberSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [selectedPartner, setSelectedPartner] = useState<LeagueEligiblePartner | null>(null);
  const [selectedPartnerRatingOverride, setSelectedPartnerRatingOverride] = useState('');
  const [guestPartner, setGuestPartner] = useState<GuestPartnerState>(INITIAL_GUEST);

  const initializedLeagueRef = useRef<string | null>(null);

  const { data: eligiblePartners, isLoading: isLoadingPartners } = useLeagueEligiblePartners(
    visible && !isSingles && leagueId ? leagueId : null,
    debouncedSearch,
  );

  // Debounce partner search
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(memberSearch), 250);
    return () => clearTimeout(t);
  }, [memberSearch]);

  // Refetch latest profile & registration status each time modal opens
  useEffect(() => {
    if (visible) {
      void refetchProfile();
      if (leagueId) {
        void refetchRegStatus();
      }
    }
  }, [visible, leagueId, refetchProfile, refetchRegStatus]);

  // Hydrate or reset modal wizard when opening or switching leagues
  useEffect(() => {
    if (visible && activeLeague?.id) {
      if (initializedLeagueRef.current !== activeLeague.id) {
        initializedLeagueRef.current = activeLeague.id;
        setIsCheckoutOpen(false);
        setIsProcessingNext(false);
        setCompletedReg(null);
        setFormError(null);
        setErrors({});
        setMemberSearch('');
        setDebouncedSearch('');

        const savedDraft = loadLeagueRegistrationDraft(user?.id, activeLeague.id);
        if (savedDraft) {
          setStep(savedDraft.step === 2 ? 2 : 1);
          setTeamName(savedDraft.teamName || '');
          setPartnerType(savedDraft.partnerType === 'guest' ? 'guest' : 'club_member');
          setSelectedPartner(savedDraft.selectedPartner || null);
          setSelectedPartnerRatingOverride(savedDraft.selectedPartnerRatingOverride || '');
          setGuestPartner({ ...INITIAL_GUEST, ...(savedDraft.guestPartner || {}) });
        } else {
          setStep(1);
          setTeamName('');
          setPartnerType('club_member');
          setSelectedPartner(null);
          setSelectedPartnerRatingOverride('');
          setGuestPartner(INITIAL_GUEST);
        }
      }
    } else if (!visible) {
      initializedLeagueRef.current = null;
    }
  }, [visible, activeLeague?.id, user?.id]);

  // Persist in-progress registration state so refresh/reopen preserves Step 1 & Step 2 data
  useEffect(() => {
    if (!visible || !activeLeague?.id || !user?.id || completedReg) return;
    if (activeLeague.is_registered || regStatus?.is_registered) return;
    saveLeagueRegistrationDraft(user.id, activeLeague.id, {
      step,
      teamName,
      partnerType,
      selectedPartner,
      selectedPartnerRatingOverride,
      guestPartner,
      updatedAt: Date.now(),
    });
  }, [
    visible,
    activeLeague?.id,
    activeLeague?.is_registered,
    regStatus?.is_registered,
    user?.id,
    completedReg,
    step,
    teamName,
    partnerType,
    selectedPartner,
    selectedPartnerRatingOverride,
    guestPartner,
  ]);

  // Keep selected club partner's verified profile rating synced with fresh backend data
  useEffect(() => {
    if (!visible || !selectedPartner?.membership_id || !eligiblePartners?.length) return;
    const fresh = eligiblePartners.find((p) => p.membership_id === selectedPartner.membership_id);
    if (fresh && fresh.skill_rating !== selectedPartner.skill_rating) {
      setSelectedPartner(fresh);
      if (fresh.skill_rating != null) {
        setSelectedPartnerRatingOverride('');
      }
    }
  }, [visible, eligiblePartners, selectedPartner?.membership_id, selectedPartner?.skill_rating]);

  // Hydrate captain draft dynamically from latest saved profile
  useEffect(() => {
    if (!visible) return;
    const savedFull =
      profile?.full_name?.trim() ||
      composeFullName(profile?.first_name, profile?.last_name) ||
      user?.full_name?.trim() ||
      '';
    const savedPhone = profile?.phone?.trim() || '';
    const savedGender = normalizeGenderOption(profile?.gender);
    const savedDob = profile?.date_of_birth?.trim() || '';
    const savedSkill = formatSkillRatingValue(profile?.skill_rating);

    setCaptainDraft((prev) => ({
      fullName: savedFull || prev.fullName,
      phone: savedPhone || prev.phone,
      gender: savedGender || prev.gender,
      dateOfBirth: savedDob || prev.dateOfBirth,
      skillRating: savedSkill || prev.skillRating,
    }));
  }, [visible, profile, user]);

  // Determine which required profile fields are genuinely missing on the logged-in Captain
  const captainMissing = useMemo(() => {
    const hasName = Boolean(
      profile?.full_name?.trim() ||
        composeFullName(profile?.first_name, profile?.last_name) ||
        user?.full_name?.trim(),
    );
    const hasPhone = Boolean(profile?.phone?.trim());
    const hasGender = Boolean(normalizeGenderOption(profile?.gender));
    const hasDobOrAge = Boolean(
      profile?.date_of_birth?.trim() ||
        (profile?.age != null && Number.isFinite(Number(profile.age))),
    );
    const hasSkill = Boolean(formatSkillRatingValue(profile?.skill_rating));

    return {
      fullName: !hasName,
      phone: !hasPhone,
      gender: !hasGender,
      dateOfBirth: !hasDobOrAge,
      skillRating: !hasSkill,
    };
  }, [profile, user]);

  const resolvedCaptainName =
    profile?.full_name?.trim() ||
    composeFullName(profile?.first_name, profile?.last_name) ||
    user?.full_name?.trim() ||
    captainDraft.fullName.trim();

  const resolvedCaptainEmail = profile?.email?.trim() || user?.email?.trim() || '';
  const resolvedCaptainPhone = profile?.phone?.trim() || captainDraft.phone.trim();
  const resolvedCaptainGender =
    normalizeGenderOption(profile?.gender) || captainDraft.gender;
  const resolvedCaptainAge =
    calculateAgeFromDob(profile?.date_of_birth) ??
    (profile?.age != null ? profile.age : null) ??
    calculateAgeFromDob(captainDraft.dateOfBirth);
  const resolvedCaptainRating =
    formatSkillRatingValue(profile?.skill_rating) || captainDraft.skillRating;

  const isCaptainRatingLocked = Boolean(formatSkillRatingValue(profile?.skill_rating));

  const captainRatingSource: SkillRatingSource = isCaptainRatingLocked
    ? 'saved_profile'
    : formatSkillRatingValue(captainDraft.skillRating)
      ? 'entered_during_registration'
      : 'missing';

  const resolvedPartnerName =
    partnerType === 'club_member'
      ? selectedPartner?.full_name || ''
      : guestPartner.fullName.trim() ||
        composeFullName(guestPartner.firstName, guestPartner.lastName);

  const verifiedMemberRating =
    partnerType === 'club_member'
      ? formatSkillRatingValue(selectedPartner?.skill_rating)
      : '';

  const resolvedPartnerRating =
    partnerType === 'club_member'
      ? verifiedMemberRating || formatSkillRatingValue(selectedPartnerRatingOverride)
      : formatSkillRatingValue(guestPartner.skillRating);

  const partnerRatingSource: SkillRatingSource =
    partnerType === 'club_member'
      ? verifiedMemberRating
        ? 'verified_profile'
        : formatSkillRatingValue(selectedPartnerRatingOverride)
          ? 'entered_during_registration'
          : 'missing'
      : formatSkillRatingValue(guestPartner.skillRating)
        ? 'entered_during_registration'
        : 'missing';

  const validateAndPersistCaptainMissing = useCallback(async (): Promise<boolean> => {
    const nextErrs: LeagueRosterErrors = {};
    const patch: Record<string, any> = {};

    if (captainMissing.fullName) {
      const cleaned = captainDraft.fullName.trim();
      if (!cleaned) {
        nextErrs.captainFullName = 'Full name is required in your profile.';
      } else {
        patch.full_name = cleaned;
        const parts = cleaned.split(/\s+/);
        if (!profile?.first_name && parts[0]) patch.first_name = parts[0];
        if (!profile?.last_name && parts.length > 1) patch.last_name = parts.slice(1).join(' ');
      }
    }
    if (captainMissing.phone) {
      const cleanedPhone = captainDraft.phone.trim();
      if (!cleanedPhone || !validateInternationalPhone(cleanedPhone)) {
        nextErrs.captainPhone = 'Please enter a valid mobile number with country code.';
      } else {
        patch.phone = cleanedPhone;
        const cc = extractCallingCode(cleanedPhone);
        if (cc) patch.phone_country_code = cc;
      }
    }
    if (captainMissing.gender) {
      if (!captainDraft.gender) {
        nextErrs.captainGender = 'Please select your gender.';
      } else {
        patch.gender = captainDraft.gender;
      }
    }
    if (captainMissing.dateOfBirth) {
      const dob = captainDraft.dateOfBirth.trim();
      const computedAge = calculateAgeFromDob(dob);
      if (!dob || computedAge === null) {
        nextErrs.captainDateOfBirth = 'Please select your date of birth.';
      } else if (computedAge < 5 || computedAge > 120) {
        nextErrs.captainDateOfBirth = 'Please select a valid date of birth.';
      } else {
        patch.date_of_birth = dob;
      }
    }
    if (captainMissing.skillRating) {
      const capSkillFmt = formatSkillRatingValue(captainDraft.skillRating);
      const num = Number(capSkillFmt);
      if (!capSkillFmt || !Number.isFinite(num) || num < 2.0 || num > 5.0) {
        nextErrs.captainSkillRating = 'Please select your skill rating (2.0–5.0).';
      } else {
        patch.skill_rating = num;
      }
    }

    if (Object.keys(nextErrs).length > 0) {
      setErrors((prev) => ({ ...prev, ...nextErrs }));
      setFormError('Please complete all required fields in your profile before proceeding.');
      return false;
    }

    if (Object.keys(patch).length > 0) {
      try {
        await updateProfile(patch);
        await refetchProfile();
      } catch (err: any) {
        const msg =
          err?.response?.data?.detail ||
          err?.message ||
          'Unable to save profile details. Please review and try again.';
        setFormError(msg);
        return false;
      }
    }

    return true;
  }, [captainMissing, captainDraft, profile, updateProfile, refetchProfile]);

  const validateStep1 = async (): Promise<boolean> => {
    setFormError(null);
    setErrors({});

    const profileSaved = await validateAndPersistCaptainMissing();
    if (!profileSaved) return false;

    const nextErrs: LeagueRosterErrors = {};

    // Check league age bounds on captain if configured
    if (resolvedCaptainAge !== null) {
      if (skillConfig.minAge != null && resolvedCaptainAge < skillConfig.minAge) {
        nextErrs.captainDateOfBirth = `Minimum age for this league is ${skillConfig.minAge}.`;
      } else if (skillConfig.maxAge != null && resolvedCaptainAge > skillConfig.maxAge) {
        nextErrs.captainDateOfBirth = `Maximum age for this league is ${skillConfig.maxAge}.`;
      }
    }

    if (!isSingles) {
      if (!teamName.trim()) {
        nextErrs.teamName = 'Team name is required for doubles registration.';
      }

      if (partnerType === 'club_member') {
        if (!selectedPartner) {
          nextErrs.partnerSelection = 'Please select an eligible club member or switch to Guest / Manual.';
        } else if (selectedPartner.user_id === user?.id) {
          nextErrs.partnerSelection = 'You cannot select yourself as your doubles partner.';
        } else if (selectedPartner.age != null) {
          if (skillConfig.minAge != null && selectedPartner.age < skillConfig.minAge) {
            nextErrs.partnerSelection = `Minimum age for partner is ${skillConfig.minAge}.`;
          } else if (skillConfig.maxAge != null && selectedPartner.age > skillConfig.maxAge) {
            nextErrs.partnerSelection = `Maximum age for partner is ${skillConfig.maxAge}.`;
          }
        }
        if (selectedPartner && selectedPartner.user_id !== user?.id) {
          const memberRatingFmt =
            formatSkillRatingValue(selectedPartner.skill_rating) ||
            formatSkillRatingValue(selectedPartnerRatingOverride);
          const memberRatingNum = Number(memberRatingFmt);
          if (!memberRatingFmt || !Number.isFinite(memberRatingNum) || memberRatingNum < 2.0 || memberRatingNum > 5.0) {
            nextErrs.partnerSkillRating = `Please select the skill rating for ${selectedPartner.full_name} (2.0–5.0).`;
          }
        }
      } else {
        const first = guestPartner.firstName.trim();
        const last = guestPartner.lastName.trim();
        const full = (guestPartner.fullName.trim() || composeFullName(first, last)).trim();
        const email = guestPartner.email.trim().toLowerCase();
        const phone = guestPartner.phone.trim();
        const guestAge = calculateAgeFromDob(guestPartner.dateOfBirth);

        if (!first) nextErrs.guestFirstName = 'First name is required.';
        if (!last) nextErrs.guestLastName = 'Last name is required.';
        if (!full) {
          nextErrs.guestFullName = 'Full name is required.';
        } else if (
          resolvedCaptainName &&
          full.toLowerCase() === resolvedCaptainName.toLowerCase()
        ) {
          nextErrs.guestFullName = 'Partner cannot be the same person as the captain.';
        }

        if (!email) {
          nextErrs.guestEmail = 'Partner email is required.';
        } else if (!EMAIL_RE.test(email)) {
          nextErrs.guestEmail = 'Please enter a valid partner email address.';
        } else if (resolvedCaptainEmail && email === resolvedCaptainEmail.toLowerCase()) {
          nextErrs.guestEmail = 'Partner email cannot match your own email address.';
        }

        if (!phone || !validateInternationalPhone(phone)) {
          nextErrs.guestPhone = 'Valid phone number with country code is required.';
        } else if (resolvedCaptainPhone && phone === resolvedCaptainPhone) {
          nextErrs.guestPhone = 'Partner phone number cannot match your own phone number.';
        }

        if (!guestPartner.gender) {
          nextErrs.guestGender = 'Partner gender is required.';
        }

        if (!guestPartner.dateOfBirth.trim() || guestAge === null) {
          nextErrs.guestDateOfBirth = 'Partner date of birth is required.';
        } else if (guestAge < 5 || guestAge > 120) {
          nextErrs.guestDateOfBirth = 'Please enter a valid partner date of birth.';
        } else if (skillConfig.minAge != null && guestAge < skillConfig.minAge) {
          nextErrs.guestDateOfBirth = `Minimum age for partner is ${skillConfig.minAge}.`;
        } else if (skillConfig.maxAge != null && guestAge > skillConfig.maxAge) {
          nextErrs.guestDateOfBirth = `Maximum age for partner is ${skillConfig.maxAge}.`;
        }

        const guestSkillFmt = formatSkillRatingValue(guestPartner.skillRating);
        const guestSkillNum = Number(guestSkillFmt);
        if (!guestSkillFmt || !Number.isFinite(guestSkillNum) || guestSkillNum < 2.0 || guestSkillNum > 5.0) {
          nextErrs.guestSkillRating = 'Please select your partner’s individual skill rating (2.0–5.0).';
        }
      }
    }

    if (Object.keys(nextErrs).length > 0) {
      setErrors(nextErrs);
      setFormError('Please fix the highlighted fields to continue.');
      return false;
    }

    return true;
  };

  const validateStep2 = async (): Promise<boolean> => {
    setFormError(null);
    const nextErrs: LeagueRosterErrors = {};

    const captainFmt = formatSkillRatingValue(resolvedCaptainRating);
    if (!captainFmt || Number(captainFmt) < 2.0 || Number(captainFmt) > 5.0) {
      nextErrs.captainSkillRating = 'Please select your individual skill rating (2.0–5.0).';
    } else if (skillConfig.hasSkillRequirement) {
      const capCheck = evaluateIndividualSkillEligibility(
        resolvedCaptainName || (isSingles ? 'Player' : 'Captain'),
        captainFmt,
        skillConfig,
      );
      if (!capCheck.valid && capCheck.reason) {
        nextErrs.captainSkillRating = capCheck.reason;
      }
    }

    if (!isSingles) {
      const partnerFmt = formatSkillRatingValue(resolvedPartnerRating);
      if (!partnerFmt || Number(partnerFmt) < 2.0 || Number(partnerFmt) > 5.0) {
        if (partnerType === 'guest') {
          nextErrs.guestSkillRating = 'Please select your partner’s individual skill rating (2.0–5.0).';
        } else {
          nextErrs.partnerSkillRating = `Please complete the skill rating for ${resolvedPartnerName || 'Partner'} (2.0–5.0).`;
        }
      } else if (skillConfig.hasSkillRequirement) {
        const partCheck = evaluateIndividualSkillEligibility(
          resolvedPartnerName || 'Partner',
          partnerFmt,
          skillConfig,
        );
        if (!partCheck.valid && partCheck.reason) {
          if (partnerType === 'guest') {
            nextErrs.guestSkillRating = partCheck.reason;
          } else {
            nextErrs.partnerSkillRating = partCheck.reason;
          }
        }
      }
    }

    if (Object.keys(nextErrs).length > 0) {
      setErrors(nextErrs);
      setFormError(
        nextErrs.captainSkillRating ||
          nextErrs.partnerSkillRating ||
          nextErrs.guestSkillRating ||
          'Individual skill ratings do not meet league eligibility.',
      );
      return false;
    }

    // Persist captain skill rating onto profile if it wasn't saved yet
    if (!isCaptainRatingLocked && captainFmt) {
      try {
        await updateProfile({ skill_rating: Number(captainFmt) });
        await refetchProfile();
      } catch (err: any) {
        const msg =
          err?.response?.data?.detail ||
          err?.message ||
          'Failed to save your skill rating to your profile.';
        setFormError(msg);
        return false;
      }
    }

    setErrors({});
    return true;
  };

  if (!visible || !activeLeague) return null;

  // If player is already registered (and we didn't just complete a checkout inside this session),
  // show the saved registration details modal instead of duplicating registration.
  const isAlreadyRegistered =
    !isCheckoutOpen &&
    !completedReg &&
    Boolean(activeLeague.is_registered || regStatus?.is_registered);

  if (isAlreadyRegistered) {
    return (
      <LeagueRegistrationDetailsModal
        visible={visible}
        league={activeLeague}
        onClose={onClose}
        onCancelled={() => {
          invalidateLeagueSyncQueries(queryClient, activeLeague.id, activeLeague.club_id);
          onClose();
        }}
      />
    );
  }

  const maxTeams = activeLeague.max_teams ?? 8;
  const currentTeams = activeLeague.teams_count ?? 0;
  const isFull = currentTeams >= maxTeams;

  const handleNext = async () => {
    if (isProcessingNext) return;
    setIsProcessingNext(true);
    try {
      if (step === 1) {
        const ok = await validateStep1();
        if (ok) setStep(2);
      } else if (step === 2) {
        const ok = await validateStep2();
        if (!ok) return;
        const lc = getLeagueLifecycle(activeLeague);
        if (lc.isFull || isFull) {
          setFormError(
            isSingles
              ? 'This league has reached maximum player capacity.'
              : 'This league has reached maximum team capacity.',
          );
          return;
        }
        if (!lc.canRegister) {
          setFormError(
            lc.isCompleted
              ? 'This league has already completed.'
              : lc.isCancelled
              ? 'This league has been cancelled.'
              : lc.isLive
              ? 'Registration closed because the league has started.'
              : 'Registration has closed for this league.'
          );
          return;
        }
        setIsCheckoutOpen(true);
      }
    } finally {
      setIsProcessingNext(false);
    }
  };

  const handleBack = () => {
    setFormError(null);
    setErrors({});
    if (step === 2) setStep(1);
  };

  // Summary rows for CheckoutModal (Step 3)
  const checkoutSummaryRows: CheckoutSummaryDetail[] = [
    {
      key: 'format',
      label: 'Format',
      value: `${isSingles ? 'Singles' : 'Doubles'} · ${activeLeague.number_of_weeks} Weeks`,
      icon: 'trophy',
    },
    ...(isSingles
      ? []
      : [
          {
            key: 'team',
            label: 'Team Name',
            value: teamName.trim(),
            icon: 'award' as const,
          },
        ]),
    {
      key: 'captain',
      label: isSingles ? 'Player' : 'Captain',
      value: `${resolvedCaptainName || 'Player'} (Rating ${formatSkillRatingValue(resolvedCaptainRating)})`,
      icon: 'users',
    },
    ...(isSingles
      ? []
      : [
          {
            key: 'partner',
            label: 'Partner',
            value: `${resolvedPartnerName || 'Partner'} (${partnerType === 'club_member' ? 'Club Member' : 'Guest'} · Rating ${formatSkillRatingValue(resolvedPartnerRating)})`,
            icon: 'users' as const,
          },
        ]),
  ];

  // Sanitized payload sent to /api/v1/payments/checkout/initiate (authoritative pricing & validation happens server-side)
  const checkoutMetadata: Record<string, string | number | boolean | null> = {
    team_name: isSingles ? null : teamName.trim(),
    skill_rating: resolvedCaptainRating ? Number(resolvedCaptainRating) : null,
    phone: resolvedCaptainPhone || null,
    phone_country_code: extractCallingCode(resolvedCaptainPhone, profile?.phone_country_code),
    gender: resolvedCaptainGender || null,
    date_of_birth: profile?.date_of_birth || captainDraft.dateOfBirth || null,
    age: resolvedCaptainAge ?? null,
    partner_membership_id:
      !isSingles && partnerType === 'club_member'
        ? selectedPartner?.membership_id ?? null
        : null,
    partner_user_id:
      !isSingles && partnerType === 'club_member'
        ? selectedPartner?.user_id ?? null
        : null,
    partner_rating_source: !isSingles ? partnerRatingSource : null,
    partner_name:
      !isSingles && partnerType === 'guest'
        ? resolvedPartnerName || null
        : null,
    partner_first_name:
      !isSingles && partnerType === 'guest' ? guestPartner.firstName.trim() : null,
    partner_last_name:
      !isSingles && partnerType === 'guest' ? guestPartner.lastName.trim() : null,
    partner_email:
      !isSingles && partnerType === 'guest'
        ? guestPartner.email.trim().toLowerCase()
        : null,
    partner_phone:
      !isSingles && partnerType === 'guest' ? guestPartner.phone.trim() : null,
    partner_phone_country_code:
      !isSingles && partnerType === 'guest'
        ? extractCallingCode(guestPartner.phone)
        : null,
    partner_gender:
      !isSingles && partnerType === 'guest' ? guestPartner.gender || null : null,
    partner_date_of_birth:
      !isSingles && partnerType === 'guest' ? guestPartner.dateOfBirth || null : null,
    partner_age:
      !isSingles && partnerType === 'guest'
        ? calculateAgeFromDob(guestPartner.dateOfBirth)
        : null,
    partner_skill_rating:
      !isSingles && resolvedPartnerRating ? Number(resolvedPartnerRating) : null,
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.flexContainer}
        >
          <LeagueRegistrationHeader
            leagueName={activeLeague.name}
            currentStep={isCheckoutOpen ? 3 : step}
            onClose={onClose}
          />

          <ScrollView
            style={styles.scrollView}
            contentContainerStyle={styles.scrollContent}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            <View style={styles.responsiveInner}>
              {formError ? (
                <View style={styles.errorBanner}>
                  <AlertCircle size={16} color="#DC2626" style={{ marginTop: 1 }} />
                  <View style={{ flex: 1 }}>
                    <AppText style={styles.errorBannerText}>{formError}</AppText>
                    {(formError.toLowerCase().includes('member') ||
                      formError.toLowerCase().includes('membership')) &&
                    activeLeague.club_id ? (
                      <TouchableOpacity
                        style={styles.clubActionLink}
                        onPress={() => {
                          onClose();
                          router.push({
                            pathname: '/player/club-details' as any,
                            params: { id: activeLeague.club_id },
                          });
                        }}
                        activeOpacity={0.8}
                      >
                        <AppText style={styles.clubActionLinkText}>
                          View {activeLeague.club_name || 'Host Club'} Membership →
                        </AppText>
                      </TouchableOpacity>
                    ) : null}
                  </View>
                </View>
              ) : null}

              {step === 1 ? (
                <Step1LeagueRoster
                  league={activeLeague}
                  skillConfig={skillConfig}
                  isSingles={isSingles}
                  profile={profile}
                  userFullName={user?.full_name}
                  userEmail={user?.email}
                  captainMissing={captainMissing}
                  captainDraft={captainDraft}
                  onChangeCaptainDraft={(patch) => {
                    setCaptainDraft((prev) => ({ ...prev, ...patch }));
                    setFormError(null);
                  }}
                  onSaveCaptainProfile={validateAndPersistCaptainMissing}
                  isSavingProfile={isUpdatingProfile}
                  teamName={teamName}
                  onChangeTeamName={(v) => {
                    setTeamName(v);
                    if (errors.teamName) setErrors((prev) => ({ ...prev, teamName: undefined }));
                  }}
                  partnerType={partnerType}
                  onChangePartnerType={(t) => {
                    setPartnerType(t);
                    setFormError(null);
                    setErrors((prev) => ({
                      ...prev,
                      partnerSelection: undefined,
                      partnerSkillRating: undefined,
                      guestSkillRating: undefined,
                    }));
                  }}
                  memberSearch={memberSearch}
                  onChangeMemberSearch={setMemberSearch}
                  eligiblePartners={eligiblePartners}
                  isLoadingPartners={isLoadingPartners}
                  selectedPartner={selectedPartner}
                  onSelectPartner={(p) => {
                    setSelectedPartner(p);
                    setSelectedPartnerRatingOverride('');
                    setFormError(null);
                    setErrors((prev) => ({
                      ...prev,
                      partnerSelection: undefined,
                      partnerSkillRating: undefined,
                    }));
                  }}
                  selectedPartnerRatingOverride={selectedPartnerRatingOverride}
                  onChangeSelectedPartnerRating={(val) => {
                    setSelectedPartnerRatingOverride(val);
                    setFormError(null);
                    setErrors((prev) => ({ ...prev, partnerSkillRating: undefined }));
                  }}
                  guestPartner={guestPartner}
                  onChangeGuestPartner={(patch) => {
                    setGuestPartner((prev) => ({ ...prev, ...patch }));
                    setFormError(null);
                    if (patch.skillRating !== undefined) {
                      setErrors((prev) => ({ ...prev, guestSkillRating: undefined }));
                    }
                  }}
                  errors={errors}
                />
              ) : (
                <Step2LeagueRatings
                  isSingles={isSingles}
                  skillConfig={skillConfig}
                  captainName={resolvedCaptainName}
                  captainRating={resolvedCaptainRating}
                  captainRatingSource={captainRatingSource}
                  partnerName={resolvedPartnerName}
                  partnerKindLabel={partnerType === 'club_member' ? 'Club Member' : 'Guest'}
                  partnerRating={resolvedPartnerRating}
                  partnerRatingSource={partnerRatingSource}
                  onBackToRoster={handleBack}
                  errors={errors}
                />
              )}
            </View>
          </ScrollView>

          {/* Sticky Bottom Footer (never overlaps ScrollView form fields) */}
          <View style={styles.footerBar}>
            <View style={[styles.footerInner, step === 1 && styles.footerInnerSingle]}>
              {step === 2 ? (
                <TouchableOpacity
                  style={styles.backBtn}
                  onPress={handleBack}
                  activeOpacity={0.8}
                >
                  <AppText style={styles.backBtnText}>Back</AppText>
                </TouchableOpacity>
              ) : null}

              <TouchableOpacity
                style={[styles.primaryBtn, isProcessingNext && { opacity: 0.65 }]}
                onPress={() => void handleNext()}
                disabled={isProcessingNext}
                activeOpacity={0.85}
              >
                <AppText style={styles.primaryBtnText}>
                  {step === 1 ? 'Continue to Rating' : 'Continue to Checkout'}
                </AppText>
                <ChevronRight size={17} color="#FFFFFF" />
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>

        {/* Step 3: Shared Backend-Driven Checkout & Payment Verification Modal */}
        {isCheckoutOpen ? (
          <CheckoutModal
            visible={isCheckoutOpen}
            onClose={() => {
              setIsCheckoutOpen(false);
              if (completedReg) {
                onSuccess?.(completedReg);
                onClose();
              }
            }}
            showBackButton
            onBack={() => setIsCheckoutOpen(false)}
            clubId={activeLeague.club_id || ''}
            clubName={activeLeague.club_name || undefined}
            purpose="league"
            activityId={activeLeague.id}
            activityTitle={activeLeague.name}
            activitySubtitle={`${isSingles ? 'Singles' : 'Doubles'} League · ${activeLeague.number_of_weeks} Weeks`}
            summaryDetails={checkoutSummaryRows}
            metadata={checkoutMetadata}
            requiresAgreement
            agreementLabel="I confirm that all roster details and individual skill ratings are accurate, and I agree to participate according to league rules."
            onSuccess={(verifyRes) => {
              clearLeagueRegistrationDraft(user?.id, activeLeague.id);
              const fulfillment = verifyRes.booking_or_registration || {};
              setCompletedReg({
                id: fulfillment.team_id || fulfillment.id || '',
                league_id: activeLeague.id,
                name: fulfillment.team_name || (isSingles ? resolvedCaptainName : teamName.trim()),
                seed: null,
                members: [],
              });
              invalidateLeagueSyncQueries(queryClient, activeLeague.id, activeLeague.club_id);
            }}
          />
        ) : null}
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#F3F8F5',
  },
  flexContainer: {
    flex: 1,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 24,
  },
  responsiveInner: {
    maxWidth: 640,
    width: '100%',
    alignSelf: 'center',
    gap: 12,
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  errorBannerText: {
    fontSize: 12.5,
    color: '#B91C1C',
    fontWeight: '600',
    lineHeight: 18,
  },
  clubActionLink: {
    marginTop: 6,
  },
  clubActionLinkText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: Colors.brand.primary,
  },
  footerBar: {
    backgroundColor: Colors.white,
    borderTopWidth: 1,
    borderTopColor: '#E2ECE7',
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  footerInner: {
    maxWidth: 640,
    width: '100%',
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  footerInnerSingle: {
    justifyContent: 'flex-end',
  },
  backBtn: {
    height: 42,
    paddingHorizontal: 18,
    borderRadius: 12,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    alignItems: 'center',
    justifyContent: 'center',
  },
  backBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#334155',
  },
  primaryBtn: {
    flexGrow: 0,
    flexShrink: 1,
    maxWidth: '100%',
    height: 42,
    paddingHorizontal: 20,
    borderRadius: 12,
    backgroundColor: Colors.brand.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  primaryBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
});
