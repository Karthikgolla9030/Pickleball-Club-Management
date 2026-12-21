/**
 * Player Registration Screen — Multi-Step Complete Player Onboarding
 *
 * Collects Personal Information and Playing Details across 3 focused steps:
 *   Step 1: Account & Identity (First Name, Last Name, Full Name, Display Name, Email, Password)
 *   Step 2: Profile Details (Phone with Country Code, Gender, Date of Birth, Short Bio)
 *   Step 3: Complete (Play Style, Preferred Format, Dominant Hand, Numerical Skill Rating)
 *
 * Keeps First Name, Last Name, Full Name, and Display Name strictly distinct.
 * Never copies Full Name into Display Name automatically and never fabricates defaults.
 */

import React, { useMemo, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ArrowRight, Award, User, UserCheck } from 'lucide-react-native';
import {
  AppText,
  Button,
  DatePickerInput,
  FormRow,
  Input,
  InternationalPhoneInput,
  RegistrationHeader,
  RegistrationSectionCard,
  RegistrationStepper,
  registrationSharedStyles,
  Screen,
  SelectionChips,
  validateInternationalPhone,
} from '@/components';
import { useAuth } from '@/hooks';
import { Colors, Radius, Spacing } from '@/theme';
import {
  calculateAgeFromDob,
  composeFullName,
  DOMINANT_HAND_OPTIONS,
  extractCallingCode,
  GENDER_OPTIONS,
  PLAY_STYLE_OPTIONS,
  PLAYER_SKILL_RATING_OPTIONS,
  PREFERRED_FORMAT_OPTIONS,
} from '@/utils/playerProfile';

type SignupStep = 1 | 2 | 3;

const PLAYER_STEPS = [
  { step: 1, label: 'Account &\nIdentity' },
  { step: 2, label: 'Profile\nDetails' },
  { step: 3, label: 'Complete' },
] as const;

const STEP_META: Record<
  SignupStep,
  { title: string; subtitle: string }
> = {
  1: {
    title: 'Account & Identity',
    subtitle: 'Tell us about yourself',
  },
  2: {
    title: 'Profile Details',
    subtitle: 'Add your contact and personal info',
  },
  3: {
    title: 'Complete Profile',
    subtitle: 'Share your playing style and skill rating',
  },
};

export default function RegisterScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const scrollRef = useRef<ScrollView>(null);
  const { registerPlayer, isLoading, error, clearError } = useAuth();

  const [step, setStep] = useState<SignupStep>(1);

  // Step 1: Account & Names
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [fullName, setFullName] = useState('');
  const [fullNameTouched, setFullNameTouched] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  // Step 2: Contact & Personal Details
  const [phone, setPhone] = useState('');
  const [gender, setGender] = useState('');
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [bio, setBio] = useState('');

  // Step 3: Playing Details (start explicitly unselected — no fake defaults)
  const [playStyle, setPlayStyle] = useState('');
  const [preferredFormat, setPreferredFormat] = useState('');
  const [dominantHand, setDominantHand] = useState('');
  const [skillRating, setSkillRating] = useState('');

  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const todayStr = useMemo(() => {
    const d = new Date();
    const offset = d.getTimezoneOffset() * 60000;
    return new Date(d.getTime() - offset).toISOString().split('T')[0];
  }, []);

  const computedAge = useMemo(() => calculateAgeFromDob(dateOfBirth), [dateOfBirth]);

  function goToStep(nextStep: SignupStep) {
    setStep(nextStep);
    scrollRef.current?.scrollTo({ y: 0, animated: true });
  }

  function clearFieldError(key: string) {
    if (fieldErrors[key]) {
      setFieldErrors((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  }

  function handleFirstNameChange(val: string) {
    setFirstName(val);
    clearFieldError('firstName');
    if (!fullNameTouched) {
      setFullName(composeFullName(val, lastName));
      clearFieldError('fullName');
    }
  }

  function handleLastNameChange(val: string) {
    setLastName(val);
    clearFieldError('lastName');
    if (!fullNameTouched) {
      setFullName(composeFullName(firstName, val));
      clearFieldError('fullName');
    }
  }

  function validateStep1(): boolean {
    const errs: Record<string, string> = {};
    if (!firstName.trim()) errs.firstName = 'First name is required';
    if (!lastName.trim()) errs.lastName = 'Last name is required';
    if (!fullName.trim()) errs.fullName = 'Full name is required';
    if (!displayName.trim()) errs.displayName = 'Display name is required';

    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) {
      errs.email = 'Email address is required';
    } else if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(cleanEmail)) {
      errs.email = 'Enter a valid email address';
    }

    if (!password) {
      errs.password = 'Password is required';
    } else if (password.length < 8) {
      errs.password = 'Password must be at least 8 characters';
    } else if (!/[a-zA-Z]/.test(password) || !/[0-9]/.test(password)) {
      errs.password = 'Password must include at least one letter and one number';
    }

    if (password !== confirmPassword) {
      errs.confirmPassword = 'Passwords do not match';
    }

    setFieldErrors(errs);
    return Object.keys(errs).length === 0;
  }

  function validateStep2(): boolean {
    const errs: Record<string, string> = {};
    if (!validateInternationalPhone(phone)) {
      errs.phone = 'Please enter a valid mobile number.';
    }
    if (!gender) {
      errs.gender = 'Please select your gender';
    }
    if (!dateOfBirth.trim()) {
      errs.dateOfBirth = 'Date of birth is required';
    } else if (dateOfBirth > todayStr) {
      errs.dateOfBirth = 'Date of birth cannot be in the future';
    }
    if (!bio.trim()) {
      errs.bio = 'Please enter a short player bio';
    }

    setFieldErrors(errs);
    return Object.keys(errs).length === 0;
  }

  function validateStep3(): boolean {
    const errs: Record<string, string> = {};
    if (!playStyle) errs.playStyle = 'Please select your play style';
    if (!preferredFormat) errs.preferredFormat = 'Please select your preferred format';
    if (!dominantHand) errs.dominantHand = 'Please select your dominant hand';

    const numericSkill = Number(skillRating);
    if (!skillRating || !Number.isFinite(numericSkill) || numericSkill < 1.0 || numericSkill > 7.0) {
      errs.skillRating = 'Please select your skill rating';
    }

    setFieldErrors(errs);
    return Object.keys(errs).length === 0;
  }

  function handleNext() {
    clearError();
    if (step === 1 && validateStep1()) {
      goToStep(2);
    } else if (step === 2 && validateStep2()) {
      goToStep(3);
    }
  }

  async function handleRegister() {
    if (!validateStep3()) return;
    clearError();

    try {
      const callingCode = extractCallingCode(phone);
      await registerPlayer({
        email: email.trim().toLowerCase(),
        password,
        first_name: firstName.trim(),
        last_name: lastName.trim(),
        full_name: fullName.trim(),
        display_name: displayName.trim(),
        phone_country_code: callingCode,
        phone: phone.trim(),
        gender,
        date_of_birth: dateOfBirth,
        bio: bio.trim(),
        play_style: playStyle,
        preferred_format: preferredFormat,
        dominant_hand: dominantHand,
        skill_rating: Number(skillRating),
      });
      router.replace('/player' as any);
    } catch (err: unknown) {
      const msg =
        (err as any)?.response?.data?.detail ||
        (err instanceof Error ? err.message : '');
      const lower = String(msg).toLowerCase();
      if (lower.includes('mobile') || lower.includes('phone')) {
        setFieldErrors((prev) => ({
          ...prev,
          phone: typeof msg === 'string' && msg ? msg : 'This mobile number is already registered. Please use another number.',
        }));
        goToStep(2);
      } else if (lower.includes('email')) {
        setFieldErrors((prev) => ({
          ...prev,
          email: typeof msg === 'string' && msg ? msg : 'This email address is already registered. Please log in or use another email.',
        }));
        goToStep(1);
      }
    }
  }

  const stepIcon =
    step === 1 ? (
      <User size={17} color={Colors.brand.primary} strokeWidth={2} />
    ) : step === 2 ? (
      <UserCheck size={17} color={Colors.brand.primary} strokeWidth={2} />
    ) : (
      <Award size={17} color={Colors.brand.primary} strokeWidth={2} />
    );

  return (
    <Screen style={registrationSharedStyles.screen}>
      <RegistrationHeader
        title="Create Player Account"
        fallbackRoute="/(auth)/login"
        onBack={step > 1 ? () => goToStep((step - 1) as SignupStep) : undefined}
        rightElement={
          <AppText style={registrationSharedStyles.stepText}>
            Step {step} of 3
          </AppText>
        }
      />

      <KeyboardAvoidingView
        style={styles.keyboard}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <ScrollView
          ref={scrollRef}
          contentContainerStyle={[
            styles.scroll,
            {
              paddingTop: Spacing[1],
              paddingBottom: Math.max(insets.bottom, 20) + Spacing[4],
            },
          ]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={[registrationSharedStyles.contentColumn, styles.columnGap]}>
            {/* Three-step progress indicator */}
            <RegistrationStepper
              steps={PLAYER_STEPS}
              currentStep={step}
              onStepPress={(target) => {
                if (target < step) {
                  goToStep(target as SignupStep);
                }
              }}
            />

            {/* Single unified white form card */}
            <RegistrationSectionCard
              icon={stepIcon}
              title={STEP_META[step].title}
              subtitle={STEP_META[step].subtitle}
            >
              {step === 1 && (
                <>
                  <FormRow breakpoint={370}>
                    <Input
                      testID="register-first-name"
                      label="First Name *"
                      variant="soft"
                      value={firstName}
                      onChangeText={handleFirstNameChange}
                      placeholder="Alex"
                      autoCapitalize="words"
                      error={fieldErrors.firstName}
                    />
                    <Input
                      testID="register-last-name"
                      label="Last Name *"
                      variant="soft"
                      value={lastName}
                      onChangeText={handleLastNameChange}
                      placeholder="Morgan"
                      autoCapitalize="words"
                      error={fieldErrors.lastName}
                    />
                  </FormRow>

                  <Input
                    testID="register-name"
                    label="Full Name *"
                    variant="soft"
                    value={fullName}
                    onChangeText={(val) => {
                      setFullNameTouched(true);
                      setFullName(val);
                      clearFieldError('fullName');
                    }}
                    placeholder="Alex Morgan"
                    autoCapitalize="words"
                    error={fieldErrors.fullName}
                  />

                  <Input
                    testID="register-display-name"
                    label="Display Name *"
                    variant="soft"
                    value={displayName}
                    onChangeText={(val) => {
                      setDisplayName(val);
                      clearFieldError('displayName');
                    }}
                    placeholder="DinkMaster_Alex"
                    error={fieldErrors.displayName}
                  />

                  <Input
                    testID="register-email"
                    label="Email Address *"
                    variant="soft"
                    value={email}
                    onChangeText={(val) => {
                      setEmail(val);
                      clearFieldError('email');
                    }}
                    placeholder="you@example.com"
                    keyboardType="email-address"
                    autoCapitalize="none"
                    autoComplete="email"
                    textContentType="emailAddress"
                    error={fieldErrors.email}
                  />

                  <Input
                    testID="register-password"
                    label="Password *"
                    variant="soft"
                    value={password}
                    onChangeText={(val) => {
                      setPassword(val);
                      clearFieldError('password');
                    }}
                    placeholder="Min. 8 chars (letter + number)"
                    showPasswordToggle
                    autoComplete="new-password"
                    textContentType="newPassword"
                    error={fieldErrors.password}
                  />

                  <Input
                    testID="register-confirm-password"
                    label="Confirm Password *"
                    variant="soft"
                    value={confirmPassword}
                    onChangeText={(val) => {
                      setConfirmPassword(val);
                      clearFieldError('confirmPassword');
                    }}
                    placeholder="Re-enter password"
                    showPasswordToggle
                    autoComplete="new-password"
                    textContentType="newPassword"
                    error={fieldErrors.confirmPassword}
                  />
                </>
              )}

              {step === 2 && (
                <>
                  <InternationalPhoneInput
                    label="Phone Number"
                    required
                    variant="soft"
                    value={phone}
                    onChangeText={(val) => {
                      setPhone(val);
                      clearFieldError('phone');
                    }}
                    error={fieldErrors.phone}
                  />

                  <SelectionChips
                    label="Gender"
                    required
                    options={GENDER_OPTIONS}
                    value={gender}
                    onChange={(opt) => {
                      setGender(opt);
                      clearFieldError('gender');
                    }}
                    error={fieldErrors.gender}
                  />

                  <DatePickerInput
                    label="Date of Birth"
                    required
                    variant="soft"
                    value={dateOfBirth}
                    onChange={(val) => {
                      setDateOfBirth(val);
                      clearFieldError('dateOfBirth');
                    }}
                    maxDate={todayStr}
                    placeholder="Select date of birth"
                    error={fieldErrors.dateOfBirth}
                  />

                  {computedAge !== null ? (
                    <View style={styles.ageBadge}>
                      <AppText style={styles.ageBadgeText}>
                        Age: {computedAge} years
                      </AppText>
                    </View>
                  ) : null}

                  <Input
                    testID="register-bio"
                    label="Short Bio *"
                    variant="soft"
                    value={bio}
                    onChangeText={(val) => {
                      setBio(val);
                      clearFieldError('bio');
                    }}
                    placeholder="Share your pickleball experience and goals"
                    multiline
                    numberOfLines={3}
                    autoCapitalize="sentences"
                    error={fieldErrors.bio}
                  />
                </>
              )}

              {step === 3 && (
                <>
                  <SelectionChips
                    label="Play Style"
                    required
                    options={PLAY_STYLE_OPTIONS}
                    value={playStyle}
                    onChange={(opt) => {
                      setPlayStyle(opt);
                      clearFieldError('playStyle');
                    }}
                    error={fieldErrors.playStyle}
                  />

                  <SelectionChips
                    label="Preferred Format"
                    required
                    options={PREFERRED_FORMAT_OPTIONS}
                    value={preferredFormat}
                    onChange={(opt) => {
                      setPreferredFormat(opt);
                      clearFieldError('preferredFormat');
                    }}
                    error={fieldErrors.preferredFormat}
                  />

                  <SelectionChips
                    label="Dominant Hand"
                    required
                    options={DOMINANT_HAND_OPTIONS}
                    value={dominantHand}
                    onChange={(opt) => {
                      setDominantHand(opt);
                      clearFieldError('dominantHand');
                    }}
                    error={fieldErrors.dominantHand}
                  />

                  <SelectionChips
                    label="Skill Rating"
                    required
                    compact
                    options={PLAYER_SKILL_RATING_OPTIONS}
                    value={skillRating}
                    onChange={(opt) => {
                      setSkillRating(opt);
                      clearFieldError('skillRating');
                    }}
                    error={fieldErrors.skillRating}
                  />

                  {error && (
                    <View style={registrationSharedStyles.errorBanner}>
                      <AppText style={registrationSharedStyles.errorBannerText}>
                        {error}
                      </AppText>
                    </View>
                  )}

                  {/* Compact Terms of Service & Privacy Policy Links */}
                  <View style={styles.termsNoticeWrap}>
                    <AppText style={registrationSharedStyles.termsNoticeText}>
                      By signing up, you agree to our{' '}
                      <AppText
                        style={registrationSharedStyles.termsLink}
                        onPress={() => router.push('/legal/player_terms' as any)}
                      >
                        Terms of Service
                      </AppText>
                      {' '}and{' '}
                      <AppText
                        style={registrationSharedStyles.termsLink}
                        onPress={() => router.push('/legal/privacy_policy' as any)}
                      >
                        Privacy Policy
                      </AppText>
                      .
                    </AppText>
                  </View>
                </>
              )}
            </RegistrationSectionCard>

            {/* Primary Actions below card */}
            {step === 1 ? (
              <Button
                testID="register-next-1"
                label="Next"
                size="lg"
                fullWidth
                onPress={handleNext}
                rightIcon={<ArrowRight size={17} color={Colors.text.inverse} strokeWidth={2.2} />}
                style={registrationSharedStyles.primaryButton}
              />
            ) : step === 2 ? (
              <View style={styles.stepActionRow}>
                <Button
                  label="Back"
                  variant="secondary"
                  size="lg"
                  fullWidth={false}
                  onPress={() => goToStep(1)}
                  style={styles.backBtn}
                />
                <Button
                  testID="register-next-2"
                  label="Next"
                  size="lg"
                  fullWidth={false}
                  onPress={handleNext}
                  rightIcon={<ArrowRight size={17} color={Colors.text.inverse} strokeWidth={2.2} />}
                  style={styles.nextBtn}
                />
              </View>
            ) : (
              <View style={styles.stepActionRow}>
                <Button
                  label="Back"
                  variant="secondary"
                  size="lg"
                  fullWidth={false}
                  onPress={() => goToStep(2)}
                  disabled={isLoading}
                  style={styles.backBtn}
                />
                <Button
                  testID="register-submit"
                  label={isLoading ? 'Signing Up...' : 'Sign Up'}
                  size="lg"
                  fullWidth={false}
                  onPress={handleRegister}
                  loading={isLoading}
                  disabled={isLoading}
                  style={styles.nextBtn}
                />
              </View>
            )}

            <TouchableOpacity
              onPress={() => router.push('/(auth)/login' as any)}
              style={styles.signInLink}
              activeOpacity={0.7}
            >
              <AppText variant="bodySmall" color="secondary" center>
                Already have an account?{' '}
                <AppText variant="bodySmall" style={styles.signInHighlight}>
                  Sign In
                </AppText>
              </AppText>
            </TouchableOpacity>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  keyboard: { flex: 1 },
  scroll: {
    flexGrow: 1,
    paddingHorizontal: Spacing[5],
  },
  columnGap: {
    gap: Spacing[4],
  },
  ageBadge: {
    alignSelf: 'flex-start',
    backgroundColor: Colors.brand.primaryLight,
    borderColor: Colors.brand.primary,
    borderWidth: 1,
    paddingHorizontal: Spacing[2.5],
    paddingVertical: Spacing[1],
    borderRadius: Radius.md,
  },
  ageBadgeText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: Colors.brand.primaryDark,
  },
  stepActionRow: {
    flexDirection: 'row',
    gap: Spacing[3],
  },
  backBtn: {
    flex: 1,
    borderRadius: Radius.lg,
    height: 48,
  },
  nextBtn: {
    flex: 1.8,
    borderRadius: Radius.lg,
    height: 48,
  },
  termsNoticeWrap: {
    paddingHorizontal: Spacing[1],
  },
  signInLink: {
    paddingVertical: Spacing[1],
    alignItems: 'center',
  },
  signInHighlight: {
    color: Colors.brand.primary,
    fontWeight: '600',
  },
});
