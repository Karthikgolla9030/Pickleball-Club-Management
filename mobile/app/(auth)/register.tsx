/**
 * Player Registration Screen — Multi-Step Complete Player Onboarding
 *
 * Collects Personal Information and Playing Details across 3 focused steps:
 *   Step 1: Account & Identity (First Name, Last Name, Full Name, Display Name, Email, Password)
 *   Step 2: Personal Details (Phone with Country Code, Gender, Date of Birth, Short Bio)
 *   Step 3: Playing Details (Play Style, Preferred Format, Dominant Hand, Numerical Skill Rating)
 *
 * Keeps First Name, Last Name, Full Name, and Display Name strictly distinct.
 * Never copies Full Name into Display Name automatically and never fabricates defaults.
 */

import React, { useMemo, useState } from 'react';
import {
  Image,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import {
  AppText,
  Button,
  Card,
  DatePickerInput,
  Input,
  InternationalPhoneInput,
  Screen,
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

const STEP_META: Record<SignupStep, { title: string; subtitle: string }> = {
  1: {
    title: 'Account & Identity',
    subtitle: 'Set up your login credentials and public vs legal names',
  },
  2: {
    title: 'Personal Information',
    subtitle: 'Add contact details, date of birth, gender, and a short bio',
  },
  3: {
    title: 'Playing Details',
    subtitle: 'Select your play style, format preference, hand, and rating',
  },
};

export default function RegisterScreen() {
  const router = useRouter();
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
      errs.skillRating = 'Please select your numerical skill rating';
    }

    setFieldErrors(errs);
    return Object.keys(errs).length === 0;
  }

  function handleNext() {
    clearError();
    if (step === 1 && validateStep1()) {
      setStep(2);
    } else if (step === 2 && validateStep2()) {
      setStep(3);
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
        setStep(2);
      } else if (lower.includes('email')) {
        setFieldErrors((prev) => ({
          ...prev,
          email: typeof msg === 'string' && msg ? msg : 'This email address is already registered. Please log in or use another email.',
        }));
        setStep(1);
      }
    }
  }

  return (
    <Screen>
      <KeyboardAvoidingView
        style={styles.keyboard}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <ScrollView
          contentContainerStyle={styles.scroll}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* Logo / Brand */}
          <View style={styles.header}>
            <Image
              source={require('../../assets/pickleball_logo_transparent.png')}
              style={styles.logoImage}
              resizeMode="contain"
              accessibilityLabel="Pickleball"
            />
            <AppText variant="title" color="secondary" center>
              Player Portal
            </AppText>
          </View>

          <Card style={styles.card}>
            {/* Step Progress Header */}
            <View style={styles.stepHeader}>
              <View style={styles.stepBadgeRow}>
                {([1, 2, 3] as const).map((idx) => (
                  <View
                    key={idx}
                    style={[
                      styles.stepSegment,
                      idx <= step && styles.stepSegmentActive,
                    ]}
                  />
                ))}
              </View>
              <AppText variant="caption" style={styles.stepCounter}>
                Step {step} of 3 • {STEP_META[step].title}
              </AppText>
            </View>

            <AppText variant="heading3" style={styles.cardTitle}>
              Create Player Account
            </AppText>
            <AppText variant="bodySmall" color="secondary" style={styles.cardSubtitle}>
              {STEP_META[step].subtitle}
            </AppText>

            <View style={styles.form}>
              {step === 1 && (
                <>
                  <View style={styles.row}>
                    <View style={styles.col}>
                      <Input
                        testID="register-first-name"
                        label="First Name *"
                        value={firstName}
                        onChangeText={handleFirstNameChange}
                        placeholder="Alex"
                        error={fieldErrors.firstName}
                      />
                    </View>
                    <View style={styles.col}>
                      <Input
                        testID="register-last-name"
                        label="Last Name *"
                        value={lastName}
                        onChangeText={handleLastNameChange}
                        placeholder="Morgan"
                        error={fieldErrors.lastName}
                      />
                    </View>
                  </View>

                  <Input
                    testID="register-name"
                    label="Full Name *"
                    value={fullName}
                    onChangeText={(val) => {
                      setFullNameTouched(true);
                      setFullName(val);
                      clearFieldError('fullName');
                    }}
                    placeholder="Alex Morgan"
                    hint="Complete legal/player name used for club rosters & verified records"
                    error={fieldErrors.fullName}
                  />

                  <Input
                    testID="register-display-name"
                    label="Display Name *"
                    value={displayName}
                    onChangeText={(val) => {
                      setDisplayName(val);
                      clearFieldError('displayName');
                    }}
                    placeholder="DinkMaster_Alex"
                    hint="Public name shown in matches & leaderboards (separate from Full Name)"
                    error={fieldErrors.displayName}
                  />

                  <Input
                    testID="register-email"
                    label="Email Address *"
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
                    value={password}
                    onChangeText={(val) => {
                      setPassword(val);
                      clearFieldError('password');
                    }}
                    placeholder="Minimum 8 chars (letter + number)"
                    secureTextEntry
                    autoComplete="new-password"
                    textContentType="newPassword"
                    error={fieldErrors.password}
                  />

                  <Input
                    testID="register-confirm-password"
                    label="Confirm Password *"
                    value={confirmPassword}
                    onChangeText={(val) => {
                      setConfirmPassword(val);
                      clearFieldError('confirmPassword');
                    }}
                    placeholder="Re-enter password"
                    secureTextEntry
                    textContentType="newPassword"
                    error={fieldErrors.confirmPassword}
                  />

                  <Button
                    testID="register-next-1"
                    label="Continue to Personal Info →"
                    onPress={handleNext}
                  />
                </>
              )}

              {step === 2 && (
                <>
                  <InternationalPhoneInput
                    label="Phone Number"
                    required
                    value={phone}
                    onChangeText={(val) => {
                      setPhone(val);
                      clearFieldError('phone');
                    }}
                    error={fieldErrors.phone}
                    hint="Select country calling code and enter mobile number"
                  />

                  <View style={styles.fieldGroup}>
                    <AppText style={styles.groupLabel}>Gender *</AppText>
                    <View style={styles.pillGrid}>
                      {GENDER_OPTIONS.map((opt) => {
                        const active = gender === opt;
                        return (
                          <TouchableOpacity
                            key={opt}
                            style={[styles.pill, active && styles.pillActive]}
                            onPress={() => {
                              setGender(opt);
                              clearFieldError('gender');
                            }}
                            activeOpacity={0.75}
                          >
                            <AppText style={[styles.pillText, active && styles.pillTextActive]}>
                              {opt}
                            </AppText>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                    {fieldErrors.gender ? (
                      <AppText style={styles.inlineError}>{fieldErrors.gender}</AppText>
                    ) : null}
                  </View>

                  <DatePickerInput
                    label="Date of Birth"
                    required
                    value={dateOfBirth}
                    onChange={(val) => {
                      setDateOfBirth(val);
                      clearFieldError('dateOfBirth');
                    }}
                    maxDate={todayStr}
                    placeholder="Select your date of birth"
                    error={fieldErrors.dateOfBirth}
                  />

                  {computedAge !== null ? (
                    <View style={styles.ageBadge}>
                      <AppText style={styles.ageBadgeText}>
                        Calculated Age: {computedAge} years
                      </AppText>
                    </View>
                  ) : null}

                  <Input
                    testID="register-bio"
                    label="Short Bio *"
                    value={bio}
                    onChangeText={(val) => {
                      setBio(val);
                      clearFieldError('bio');
                    }}
                    placeholder="Share your pickleball experience, goals, and favorite shots."
                    multiline
                    numberOfLines={3}
                    error={fieldErrors.bio}
                  />

                  <View style={styles.stepActionRow}>
                    <Button
                      label="← Back"
                      variant="secondary"
                      onPress={() => setStep(1)}
                      style={styles.backBtn}
                    />
                    <Button
                      testID="register-next-2"
                      label="Next: Playing Details →"
                      onPress={handleNext}
                      style={styles.nextBtn}
                    />
                  </View>
                </>
              )}

              {step === 3 && (
                <>
                  <View style={styles.fieldGroup}>
                    <AppText style={styles.groupLabel}>Play Style *</AppText>
                    <View style={styles.pillGrid}>
                      {PLAY_STYLE_OPTIONS.map((opt) => {
                        const active = playStyle === opt;
                        return (
                          <TouchableOpacity
                            key={opt}
                            style={[styles.pill, active && styles.pillActive]}
                            onPress={() => {
                              setPlayStyle(opt);
                              clearFieldError('playStyle');
                            }}
                            activeOpacity={0.75}
                          >
                            <AppText style={[styles.pillText, active && styles.pillTextActive]}>
                              {opt}
                            </AppText>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                    {fieldErrors.playStyle ? (
                      <AppText style={styles.inlineError}>{fieldErrors.playStyle}</AppText>
                    ) : null}
                  </View>

                  <View style={styles.fieldGroup}>
                    <AppText style={styles.groupLabel}>Preferred Format *</AppText>
                    <View style={styles.pillGrid}>
                      {PREFERRED_FORMAT_OPTIONS.map((opt) => {
                        const active = preferredFormat === opt;
                        return (
                          <TouchableOpacity
                            key={opt}
                            style={[styles.pill, active && styles.pillActive]}
                            onPress={() => {
                              setPreferredFormat(opt);
                              clearFieldError('preferredFormat');
                            }}
                            activeOpacity={0.75}
                          >
                            <AppText style={[styles.pillText, active && styles.pillTextActive]}>
                              {opt}
                            </AppText>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                    {fieldErrors.preferredFormat ? (
                      <AppText style={styles.inlineError}>{fieldErrors.preferredFormat}</AppText>
                    ) : null}
                  </View>

                  <View style={styles.fieldGroup}>
                    <AppText style={styles.groupLabel}>Dominant Hand *</AppText>
                    <View style={styles.pillGrid}>
                      {DOMINANT_HAND_OPTIONS.map((opt) => {
                        const active = dominantHand === opt;
                        return (
                          <TouchableOpacity
                            key={opt}
                            style={[styles.pill, active && styles.pillActive]}
                            onPress={() => {
                              setDominantHand(opt);
                              clearFieldError('dominantHand');
                            }}
                            activeOpacity={0.75}
                          >
                            <AppText style={[styles.pillText, active && styles.pillTextActive]}>
                              {opt}
                            </AppText>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                    {fieldErrors.dominantHand ? (
                      <AppText style={styles.inlineError}>{fieldErrors.dominantHand}</AppText>
                    ) : null}
                  </View>

                  <View style={styles.fieldGroup}>
                    <AppText style={styles.groupLabel}>Skill Rating (DUPR Scale) *</AppText>
                    <View style={styles.pillGrid}>
                      {PLAYER_SKILL_RATING_OPTIONS.map((opt) => {
                        const active = skillRating === opt;
                        return (
                          <TouchableOpacity
                            key={opt}
                            style={[styles.pill, active && styles.pillActive]}
                            onPress={() => {
                              setSkillRating(opt);
                              clearFieldError('skillRating');
                            }}
                            activeOpacity={0.75}
                          >
                            <AppText style={[styles.pillText, active && styles.pillTextActive]}>
                              {opt}
                            </AppText>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                    {fieldErrors.skillRating ? (
                      <AppText style={styles.inlineError}>{fieldErrors.skillRating}</AppText>
                    ) : null}
                  </View>

                  {error && (
                    <View style={styles.errorBanner}>
                      <AppText variant="bodySmall" color="error" center>
                        {error}
                      </AppText>
                    </View>
                  )}

                  {/* Terms of Service & Privacy Policy Acceptance */}
                  <View style={styles.termsNoticeWrap}>
                    <AppText style={styles.termsNoticeText}>
                      By creating an account, you agree to our{' '}
                      <AppText
                        style={styles.termsLink}
                        onPress={() => router.push('/legal/player_terms' as any)}
                      >
                        Terms of Service
                      </AppText>
                      {' '}and acknowledge our{' '}
                      <AppText
                        style={styles.termsLink}
                        onPress={() => router.push('/legal/privacy_policy' as any)}
                      >
                        Privacy Policy
                      </AppText>
                      .
                    </AppText>
                  </View>

                  <View style={styles.stepActionRow}>
                    <Button
                      label="← Back"
                      variant="secondary"
                      onPress={() => setStep(2)}
                      disabled={isLoading}
                      style={styles.backBtn}
                    />
                    <Button
                      testID="register-submit"
                      label={isLoading ? 'Creating Account...' : 'Sign Up as Player'}
                      onPress={handleRegister}
                      loading={isLoading}
                      disabled={isLoading}
                      style={styles.nextBtn}
                    />
                  </View>
                </>
              )}

              <TouchableOpacity
                onPress={() => router.push('/(auth)/login' as any)}
                style={styles.signInLink}
              >
                <AppText variant="bodySmall" color="secondary" center>
                  Already have an account?{' '}
                  <AppText variant="bodySmall" style={styles.signInHighlight}>
                    Sign In
                  </AppText>
                </AppText>
              </TouchableOpacity>
            </View>
          </Card>

          <AppText variant="caption" color="tertiary" center style={styles.footer}>
            Pickleball © 2026
          </AppText>
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  keyboard: { flex: 1 },
  scroll: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: Spacing[4],
    paddingVertical: Spacing[6],
    gap: Spacing[4],
  },
  header: {
    alignItems: 'center',
    gap: Spacing[2],
  },
  logoImage: {
    width: 200,
    height: 64,
    marginBottom: Spacing[1],
  },
  card: {
    gap: Spacing[3],
  },
  stepHeader: {
    gap: Spacing[2],
  },
  stepBadgeRow: {
    flexDirection: 'row',
    gap: 6,
  },
  stepSegment: {
    flex: 1,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#E2E8F0',
  },
  stepSegmentActive: {
    backgroundColor: Colors.brand.primary,
  },
  stepCounter: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.brand.primary,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  cardTitle: {
    marginBottom: 2,
  },
  cardSubtitle: {
    marginBottom: Spacing[1],
  },
  form: {
    gap: Spacing[3],
  },
  row: {
    flexDirection: 'row',
    gap: Spacing[3],
  },
  col: {
    flex: 1,
  },
  fieldGroup: {
    gap: 8,
  },
  groupLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0F241D',
  },
  pillGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  pill: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: Radius.full,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#F8FAFC',
  },
  pillActive: {
    borderColor: Colors.brand.primary,
    backgroundColor: '#DCFCE7',
  },
  pillText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#475569',
  },
  pillTextActive: {
    color: '#064E3B',
    fontWeight: '700',
  },
  inlineError: {
    fontSize: 12,
    color: Colors.status.error,
    fontWeight: '600',
  },
  ageBadge: {
    alignSelf: 'flex-start',
    backgroundColor: '#E6F7EE',
    borderColor: '#A7F3D0',
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
  },
  ageBadgeText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#065F46',
  },
  stepActionRow: {
    flexDirection: 'row',
    gap: Spacing[3],
    marginTop: Spacing[1],
  },
  backBtn: {
    flex: 1,
  },
  nextBtn: {
    flex: 2,
  },
  errorBanner: {
    backgroundColor: Colors.status.errorBg,
    borderRadius: 8,
    padding: Spacing[3],
    borderWidth: 1,
    borderColor: Colors.status.error,
  },
  termsNoticeWrap: {
    marginVertical: Spacing[1],
  },
  termsNoticeText: {
    fontSize: 12,
    color: '#64748B',
    textAlign: 'center',
    lineHeight: 18,
  },
  termsLink: {
    color: Colors.brand.primary,
    fontWeight: '700',
    textDecorationLine: 'underline',
  },
  signInLink: {
    paddingVertical: Spacing[2],
    alignItems: 'center',
  },
  signInHighlight: {
    color: Colors.brand.primary,
    fontWeight: '600',
  },
  footer: {
    marginTop: Spacing[2],
  },
});
