/**
 * Player Portal — Dedicated Personal Information Screen (/player/personal-info)
 *
 * Displays all personal details (First Name, Last Name, Full Name, Display Name,
 * Email Address + OTP verification, Phone Number + OTP verification, Gender,
 * Date of Birth + computed age, Short Bio) with Edit Profile workflow, full field
 * validations, and unsaved-changes protection.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CheckCircle2, Edit3, User } from 'lucide-react-native';

import {
  AppHeader,
  AppText,
  Button,
  Card,
  DatePickerInput,
  Input,
  InternationalPhoneInput,
  LoadingState,
  Screen,
  validateInternationalPhone,
} from '@/components';
import { authApi } from '@/services/api';
import { useAuth, usePlayerProfile } from '@/hooks';
import { Colors, Radius, Shadows, Spacing, getBottomNavPadding } from '@/theme';
import {
  calculateAgeFromDob,
  composeFullName,
  extractCallingCode,
  GENDER_OPTIONS,
  isPersonalInfoSaved,
  normalizeGenderOption,
  resolvePlayingDetailsFromProfile,
} from '@/utils/playerProfile';

function confirmDiscardUnsaved(onConfirm: () => void) {
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    if (
      window.confirm(
        'You have unsaved personal information changes. Discard changes and go back?'
      )
    ) {
      onConfirm();
    }
    return;
  }
  Alert.alert(
    'Unsaved Changes',
    'You have unsaved changes. Are you sure you want to discard them?',
    [
      { text: 'Keep Editing', style: 'cancel' },
      { text: 'Discard', style: 'destructive', onPress: onConfirm },
    ]
  );
}

export default function PlayerPersonalInfoScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const {
    profile,
    isLoading: isProfileLoading,
    refetch: refetchProfile,
    updateProfile,
    isUpdatingProfile,
  } = usePlayerProfile();

  const [refreshing, setRefreshing] = useState(false);
  const hasSavedPersonal = useMemo(
    () => isPersonalInfoSaved(profile, user?.full_name),
    [profile, user?.full_name]
  );
  const [isEditingPersonal, setIsEditingPersonal] = useState(false);

  // OTP Verification
  const [verifyChannel, setVerifyChannel] = useState<'email' | 'sms' | null>(null);
  const [verifyOtp, setVerifyOtp] = useState('');
  const [verifyMsg, setVerifyMsg] = useState<string | null>(null);
  const [isVerifying, setIsVerifying] = useState(false);

  // Draft State
  const resolvedPlaying = useMemo(
    () => resolvePlayingDetailsFromProfile(profile),
    [profile]
  );
  const [editFirstName, setEditFirstName] = useState('');
  const [editLastName, setEditLastName] = useState('');
  const [editFullName, setEditFullName] = useState('');
  const [fullNameTouched, setFullNameTouched] = useState(false);
  const [editDisplayName, setEditDisplayName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editGender, setEditGender] = useState('');
  const [editDob, setEditDob] = useState('');
  const [editBio, setEditBio] = useState('');
  const [personalErrors, setPersonalErrors] = useState<Record<string, string>>({});
  const [personalSubmitError, setPersonalSubmitError] = useState<string | null>(null);

  const todayStr = useMemo(() => {
    const d = new Date();
    const offset = d.getTimezoneOffset() * 60000;
    return new Date(d.getTime() - offset).toISOString().split('T')[0];
  }, []);

  const syncPersonalDraftFromBackend = useCallback(() => {
    const first = profile?.first_name || '';
    const last = profile?.last_name || '';
    const full =
      profile?.full_name?.trim() ||
      user?.full_name?.trim() ||
      composeFullName(first, last);
    setEditFirstName(first);
    setEditLastName(last);
    setEditFullName(full);
    setFullNameTouched(Boolean(full && full !== composeFullName(first, last)));
    setEditDisplayName(profile?.display_name || '');
    setEditPhone(profile?.phone || '');
    setEditGender(normalizeGenderOption(profile?.gender) || '');
    setEditDob(profile?.date_of_birth || '');
    setEditBio(resolvedPlaying.cleanBio || profile?.bio || '');
    setPersonalErrors({});
    setPersonalSubmitError(null);
  }, [profile, user?.full_name, resolvedPlaying.cleanBio]);

  useEffect(() => {
    if (!isEditingPersonal) {
      syncPersonalDraftFromBackend();
    }
  }, [profile, user?.full_name, isEditingPersonal, syncPersonalDraftFromBackend]);

  const savedFullName =
    profile?.full_name?.trim() ||
    user?.full_name?.trim() ||
    composeFullName(profile?.first_name, profile?.last_name) ||
    '';
  const savedDisplayName = profile?.display_name?.trim() || '';
  const email = profile?.email || user?.email || '—';
  const savedAge = useMemo(
    () => profile?.age ?? calculateAgeFromDob(profile?.date_of_birth),
    [profile?.age, profile?.date_of_birth]
  );
  const draftAge = useMemo(() => calculateAgeFromDob(editDob), [editDob]);
  const savedPhoneCountry = extractCallingCode(
    profile?.phone,
    profile?.phone_country_code
  );
  const personalFormVisible = !hasSavedPersonal || isEditingPersonal;

  const isDirty = useMemo(() => {
    if (!personalFormVisible) return false;
    const savedBio = (resolvedPlaying.cleanBio || profile?.bio || '').trim();
    return (
      editFirstName.trim() !== (profile?.first_name || '').trim() ||
      editLastName.trim() !== (profile?.last_name || '').trim() ||
      editFullName.trim() !== savedFullName.trim() ||
      editDisplayName.trim() !== savedDisplayName.trim() ||
      editPhone.trim() !== (profile?.phone || '').trim() ||
      editGender.trim() !== (normalizeGenderOption(profile?.gender) || '').trim() ||
      editDob.trim() !== (profile?.date_of_birth || '').trim() ||
      editBio.trim() !== savedBio
    );
  }, [
    personalFormVisible,
    editFirstName,
    editLastName,
    editFullName,
    editDisplayName,
    editPhone,
    editGender,
    editDob,
    editBio,
    profile,
    savedFullName,
    savedDisplayName,
    resolvedPlaying.cleanBio,
  ]);

  const handleBackNavigation = () => {
    const goBackToProfile = () => {
      if (router.canGoBack()) {
        router.back();
      } else {
        router.replace('/player/profile' as any);
      }
    };
    if (isDirty) {
      confirmDiscardUnsaved(goBackToProfile);
      return;
    }
    goBackToProfile();
  };

  const onRefresh = async () => {
    setRefreshing(true);
    await refetchProfile();
    setRefreshing(false);
  };

  const validatePersonalInfo = (): boolean => {
    const errs: Record<string, string> = {};
    if (!editFirstName.trim()) errs.firstName = 'First name is required';
    if (!editLastName.trim()) errs.lastName = 'Last name is required';
    if (!editFullName.trim()) errs.fullName = 'Full name is required';
    if (!editDisplayName.trim()) errs.displayName = 'Display name is required';
    if (!validateInternationalPhone(editPhone)) {
      errs.phone = 'Please enter a valid mobile number.';
    }
    if (!editGender) errs.gender = 'Gender is required';
    if (!editDob.trim()) {
      errs.dob = 'Date of birth is required';
    } else if (editDob > todayStr) {
      errs.dob = 'Date of birth cannot be in the future';
    }
    setPersonalErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const handleSavePersonalInfo = async () => {
    if (!validatePersonalInfo()) return;
    setPersonalSubmitError(null);
    try {
      const callingCode = extractCallingCode(editPhone);
      await updateProfile({
        first_name: editFirstName.trim(),
        last_name: editLastName.trim(),
        full_name: editFullName.trim(),
        display_name: editDisplayName.trim(),
        phone_country_code: callingCode,
        phone: editPhone.trim(),
        gender: editGender,
        date_of_birth: editDob,
        bio: editBio.trim() || null,
      });
      await refetchProfile();
      setIsEditingPersonal(false);
    } catch (err: unknown) {
      const msg =
        (err as any)?.response?.data?.detail ||
        (err instanceof Error
          ? err.message
          : 'Could not save personal information.');
      if (
        String(msg).toLowerCase().includes('mobile') ||
        String(msg).toLowerCase().includes('phone')
      ) {
        setPersonalErrors((p) => ({ ...p, phone: String(msg) }));
      }
      setPersonalSubmitError(String(msg));
    }
  };

  const handleSendVerifyOtp = async (channel: 'email' | 'sms') => {
    setVerifyMsg(null);
    setIsVerifying(true);
    try {
      const res = await authApi.sendVerification(channel);
      setVerifyChannel(channel);
      setVerifyOtp('');
      setVerifyMsg(res.message);
    } catch (err: any) {
      Alert.alert(
        'Verification Error',
        err?.response?.data?.detail ||
          err?.message ||
          'Could not send verification code.'
      );
    } finally {
      setIsVerifying(false);
    }
  };

  const handleConfirmVerifyOtp = async () => {
    if (!verifyChannel || !verifyOtp.trim()) return;
    setIsVerifying(true);
    setVerifyMsg(null);
    try {
      const res = await authApi.verifyContact(verifyChannel, verifyOtp.trim());
      setVerifyChannel(null);
      setVerifyOtp('');
      await refetchProfile();
      Alert.alert('Verified', res.message);
    } catch (err: any) {
      setVerifyMsg(
        err?.response?.data?.detail ||
          err?.message ||
          'Invalid verification code.'
      );
    } finally {
      setIsVerifying(false);
    }
  };

  const handleCancelPersonalEdit = () => {
    if (isDirty) {
      confirmDiscardUnsaved(() => {
        syncPersonalDraftFromBackend();
        setIsEditingPersonal(false);
      });
      return;
    }
    syncPersonalDraftFromBackend();
    setIsEditingPersonal(false);
  };

  if (isProfileLoading && !profile) {
    return (
      <Screen safeArea edges={['left', 'right']}>
        <AppHeader
          title="Personal Information"
          showBack
          showMenu={false}
          fallbackRoute="/player/profile"
        />
        <LoadingState message="Loading personal details..." />
      </Screen>
    );
  }

  return (
    <Screen safeArea edges={['left', 'right']} style={styles.screenWrapper}>
      <AppHeader
        title="Personal Information"
        showBack
        showMenu={false}
        fallbackRoute="/player/profile"
        onBack={handleBackNavigation}
      />

      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: getBottomNavPadding(insets.bottom) + 32 },
        ]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={Colors.brand.primary}
          />
        }
      >
        <View style={styles.innerContainer}>
          <Card style={styles.infoCard}>
            <View style={styles.cardHeaderRow}>
              <View style={styles.cardHeaderTitleGroup}>
                <User size={18} color={Colors.brand.primary} strokeWidth={2.2} />
                <AppText style={styles.cardHeading}>Personal Details</AppText>
              </View>
              {!personalFormVisible ? (
                <TouchableOpacity
                  testID="edit-personal-info-btn"
                  style={styles.editActionBtn}
                  onPress={() => {
                    syncPersonalDraftFromBackend();
                    setIsEditingPersonal(true);
                  }}
                  activeOpacity={0.75}
                  accessibilityRole="button"
                  accessibilityLabel="Edit Profile"
                >
                  <Edit3 size={13} color={Colors.brand.primary} strokeWidth={2.2} />
                  <AppText style={styles.editActionText}>Edit Profile</AppText>
                </TouchableOpacity>
              ) : null}
            </View>

            <View style={styles.infoDivider} />

            {!personalFormVisible ? (
              <>
                <View style={styles.infoFieldRow}>
                  <AppText style={styles.infoFieldLabel}>First Name</AppText>
                  <AppText style={styles.infoFieldValue}>
                    {profile?.first_name || 'Not set'}
                  </AppText>
                </View>
                <View style={styles.infoRowDivider} />

                <View style={styles.infoFieldRow}>
                  <AppText style={styles.infoFieldLabel}>Last Name</AppText>
                  <AppText style={styles.infoFieldValue}>
                    {profile?.last_name || 'Not set'}
                  </AppText>
                </View>
                <View style={styles.infoRowDivider} />

                <View style={styles.infoFieldRow}>
                  <AppText style={styles.infoFieldLabel}>Full Name</AppText>
                  <AppText style={styles.infoFieldValue}>
                    {savedFullName || 'Not set'}
                  </AppText>
                </View>
                <View style={styles.infoRowDivider} />

                <View style={styles.infoFieldRow}>
                  <AppText style={styles.infoFieldLabel}>Display Name</AppText>
                  <AppText style={styles.infoFieldValue}>
                    {savedDisplayName || 'Not set'}
                  </AppText>
                </View>
                <View style={styles.infoRowDivider} />

                <View style={styles.infoFieldRow}>
                  <AppText style={styles.infoFieldLabel}>Email Address</AppText>
                  <View style={styles.emailValueRow}>
                    <AppText style={styles.infoFieldValue}>{email}</AppText>
                    {Boolean(user?.email_verified ?? user?.is_verified) ? (
                      <CheckCircle2
                        size={14}
                        color={Colors.status.success}
                        strokeWidth={2}
                      />
                    ) : (
                      <TouchableOpacity
                        onPress={() => handleSendVerifyOtp('email')}
                        disabled={isVerifying}
                      >
                        <AppText style={styles.verifyLink}>Verify</AppText>
                      </TouchableOpacity>
                    )}
                  </View>
                </View>
                <View style={styles.infoRowDivider} />

                <View style={styles.infoFieldRow}>
                  <AppText style={styles.infoFieldLabel}>Phone Number</AppText>
                  <View style={styles.emailValueRow}>
                    <AppText style={styles.infoFieldValue}>
                      {profile?.phone
                        ? savedPhoneCountry &&
                          !profile.phone.startsWith(savedPhoneCountry)
                          ? `${savedPhoneCountry} ${profile.phone}`
                          : profile.phone
                        : 'Not set'}
                    </AppText>
                    {profile?.phone ? (
                      Boolean(user?.phone_verified) ? (
                        <CheckCircle2
                          size={14}
                          color={Colors.status.success}
                          strokeWidth={2}
                        />
                      ) : (
                        <TouchableOpacity
                          onPress={() => handleSendVerifyOtp('sms')}
                          disabled={isVerifying}
                        >
                          <AppText style={styles.verifyLink}>Verify</AppText>
                        </TouchableOpacity>
                      )
                    ) : null}
                  </View>
                </View>

                {verifyChannel ? (
                  <View style={styles.verifyOtpBox}>
                    <AppText style={styles.verifyOtpTitle}>
                      Verify{' '}
                      {verifyChannel === 'email'
                        ? 'Email Address'
                        : 'Mobile Number'}
                    </AppText>
                    {verifyMsg ? (
                      <AppText style={styles.verifyOtpSub}>{verifyMsg}</AppText>
                    ) : null}
                    <Input
                      label="6-Digit Verification Code"
                      value={verifyOtp}
                      onChangeText={setVerifyOtp}
                      placeholder="Enter OTP"
                      keyboardType="number-pad"
                      maxLength={12}
                    />
                    <View style={{ flexDirection: 'row', gap: 8 }}>
                      <Button
                        label={isVerifying ? 'Verifying...' : 'Confirm Code'}
                        onPress={handleConfirmVerifyOtp}
                        loading={isVerifying}
                        disabled={isVerifying || verifyOtp.trim().length < 6}
                      />
                      <Button
                        label="Cancel"
                        variant="ghost"
                        onPress={() => {
                          setVerifyChannel(null);
                          setVerifyOtp('');
                          setVerifyMsg(null);
                        }}
                      />
                    </View>
                  </View>
                ) : null}
                <View style={styles.infoRowDivider} />

                <View style={styles.infoFieldRow}>
                  <AppText style={styles.infoFieldLabel}>Gender</AppText>
                  <AppText style={styles.infoFieldValue}>
                    {profile?.gender || 'Not set'}
                  </AppText>
                </View>
                <View style={styles.infoRowDivider} />

                <View style={styles.infoFieldRow}>
                  <AppText style={styles.infoFieldLabel}>Date of Birth</AppText>
                  <AppText style={styles.infoFieldValue}>
                    {profile?.date_of_birth
                      ? `${profile.date_of_birth}${savedAge !== null ? ` (Age ${savedAge})` : ''}`
                      : 'Not set'}
                  </AppText>
                </View>

                <View style={styles.infoRowDivider} />
                <View style={styles.infoFieldCol}>
                  <AppText style={styles.infoFieldLabel}>Short Bio</AppText>
                  <AppText style={styles.bioText}>
                    {resolvedPlaying.cleanBio || profile?.bio || 'Not provided'}
                  </AppText>
                </View>
              </>
            ) : (
              <View style={styles.editFormBlock}>
                {!hasSavedPersonal ? (
                  <AppText style={styles.incompleteHint}>
                    Complete your personal details and save once to lock in your verified player record.
                  </AppText>
                ) : null}

                <View style={styles.formRow}>
                  <View style={styles.formCol}>
                    <Input
                      label="First Name *"
                      value={editFirstName}
                      onChangeText={(val) => {
                        setEditFirstName(val);
                        if (!fullNameTouched) {
                          setEditFullName(composeFullName(val, editLastName));
                        }
                        setPersonalErrors((p) => ({ ...p, firstName: '' }));
                      }}
                      placeholder="First name"
                      error={personalErrors.firstName}
                    />
                  </View>
                  <View style={styles.formCol}>
                    <Input
                      label="Last Name *"
                      value={editLastName}
                      onChangeText={(val) => {
                        setEditLastName(val);
                        if (!fullNameTouched) {
                          setEditFullName(composeFullName(editFirstName, val));
                        }
                        setPersonalErrors((p) => ({ ...p, lastName: '' }));
                      }}
                      placeholder="Last name"
                      error={personalErrors.lastName}
                    />
                  </View>
                </View>

                <Input
                  label="Full Name *"
                  value={editFullName}
                  onChangeText={(val) => {
                    setFullNameTouched(true);
                    setEditFullName(val);
                    setPersonalErrors((p) => ({ ...p, fullName: '' }));
                  }}
                  placeholder="Full legal name"
                  error={personalErrors.fullName}
                />

                <Input
                  label="Display Name *"
                  value={editDisplayName}
                  onChangeText={(val) => {
                    setEditDisplayName(val);
                    setPersonalErrors((p) => ({ ...p, displayName: '' }));
                  }}
                  placeholder="Public nickname / display name"
                  hint="Displayed on your Profile and across public club activities"
                  error={personalErrors.displayName}
                />

                <View style={styles.readOnlyEmailBox}>
                  <AppText style={styles.readOnlyEmailLabel}>Email Address</AppText>
                  <View style={styles.emailValueRow}>
                    <AppText style={styles.infoFieldValue}>{email}</AppText>
                    <CheckCircle2
                      size={14}
                      color={Colors.status.success}
                      strokeWidth={2}
                    />
                  </View>
                </View>

                <InternationalPhoneInput
                  label="Phone Number"
                  required
                  value={editPhone}
                  onChangeText={(val) => {
                    setEditPhone(val);
                    setPersonalErrors((p) => ({ ...p, phone: '' }));
                  }}
                  error={personalErrors.phone}
                />

                <View style={styles.fieldGroup}>
                  <AppText style={styles.modalSectionLabel}>Gender *</AppText>
                  <View style={styles.pillSelectionGrid}>
                    {GENDER_OPTIONS.map((opt) => {
                      const isSelected = editGender === opt;
                      return (
                        <TouchableOpacity
                          key={opt}
                          style={[
                            styles.selectionPill,
                            isSelected && styles.selectionPillActive,
                          ]}
                          onPress={() => {
                            setEditGender(opt);
                            setPersonalErrors((p) => ({ ...p, gender: '' }));
                          }}
                          activeOpacity={0.75}
                        >
                          <AppText
                            style={[
                              styles.selectionPillText,
                              isSelected && styles.selectionPillTextActive,
                            ]}
                          >
                            {opt}
                          </AppText>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                  {personalErrors.gender ? (
                    <AppText style={styles.inlineError}>
                      {personalErrors.gender}
                    </AppText>
                  ) : null}
                </View>

                <DatePickerInput
                  label="Date of Birth"
                  required
                  value={editDob}
                  onChange={(val) => {
                    setEditDob(val);
                    setPersonalErrors((p) => ({ ...p, dob: '' }));
                  }}
                  maxDate={todayStr}
                  placeholder="Select date of birth"
                  error={personalErrors.dob}
                />

                {draftAge !== null ? (
                  <View style={styles.agePreviewChip}>
                    <AppText style={styles.agePreviewText}>
                      Calculated Age: {draftAge} years
                    </AppText>
                  </View>
                ) : null}

                <Input
                  label="Short Bio"
                  value={editBio}
                  onChangeText={setEditBio}
                  placeholder="Share a brief note about your pickleball game"
                  multiline
                  numberOfLines={3}
                />

                {personalSubmitError ? (
                  <AppText style={styles.inlineError}>
                    {personalSubmitError}
                  </AppText>
                ) : null}

                {hasSavedPersonal && isEditingPersonal ? (
                  <View style={styles.editActionRow}>
                    <Button
                      label="Cancel"
                      variant="secondary"
                      onPress={handleCancelPersonalEdit}
                      disabled={isUpdatingProfile}
                      style={styles.cancelBtn}
                    />
                    <Button
                      testID="save-personal-changes-btn"
                      label="Save Changes"
                      variant="primary"
                      loading={isUpdatingProfile}
                      onPress={handleSavePersonalInfo}
                      style={styles.saveChangesBtn}
                    />
                  </View>
                ) : (
                  <Button
                    testID="save-personal-info-btn"
                    label="Save Information"
                    variant="primary"
                    loading={isUpdatingProfile}
                    onPress={handleSavePersonalInfo}
                    style={styles.sectionActionBtn}
                  />
                )}
              </View>
            )}
          </Card>
        </View>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  screenWrapper: {
    flex: 1,
    backgroundColor: '#F3F8F5',
  },
  scrollContent: {
    paddingHorizontal: Spacing[4],
    paddingTop: Spacing[4],
  },
  innerContainer: {
    width: '100%',
    maxWidth: 680,
    alignSelf: 'center',
  },
  infoCard: {
    padding: 16,
    borderRadius: Radius.xl,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    backgroundColor: Colors.surface.default,
    ...Shadows.sm,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  cardHeaderTitleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  cardHeading: {
    fontSize: 16,
    fontWeight: '700',
    color: Colors.text.primary,
  },
  editActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#E7F5EE',
  },
  editActionText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: Colors.brand.primary,
  },
  infoDivider: {
    height: 1,
    backgroundColor: Colors.surface.border,
    marginVertical: 12,
  },
  infoFieldRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
    paddingVertical: 10,
  },
  infoFieldCol: {
    paddingVertical: 10,
    gap: 4,
  },
  infoFieldLabel: {
    fontSize: 13.5,
    color: Colors.text.secondary,
  },
  infoFieldValue: {
    fontSize: 14,
    fontWeight: '600',
    color: Colors.text.primary,
  },
  emailValueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  verifyLink: {
    fontSize: 12,
    fontWeight: '700',
    color: '#B45309',
  },
  verifyOtpBox: {
    backgroundColor: '#F0FDF4',
    padding: 12,
    borderRadius: 10,
    marginTop: 8,
    gap: 8,
  },
  verifyOtpTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: '#064E3B',
  },
  verifyOtpSub: {
    fontSize: 11.5,
    color: '#475569',
  },
  infoRowDivider: {
    height: 1,
    backgroundColor: '#EFF5F1',
  },
  bioText: {
    fontSize: 13.5,
    lineHeight: 20,
    color: Colors.text.primary,
  },
  editFormBlock: {
    gap: 12,
  },
  incompleteHint: {
    fontSize: 12.5,
    color: Colors.text.secondary,
    backgroundColor: '#F6FAF8',
    padding: 10,
    borderRadius: 9,
  },
  formRow: {
    flexDirection: 'row',
    gap: 10,
  },
  formCol: {
    flex: 1,
  },
  readOnlyEmailBox: {
    backgroundColor: '#F7FAF8',
    borderWidth: 1,
    borderColor: '#DCE8E2',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 3,
  },
  readOnlyEmailLabel: {
    fontSize: 12,
    color: Colors.text.secondary,
    fontWeight: '500',
  },
  fieldGroup: {
    gap: 6,
  },
  modalSectionLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: Colors.text.primary,
  },
  pillSelectionGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  selectionPill: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: '#D5E1DB',
    backgroundColor: '#FFFFFF',
  },
  selectionPillActive: {
    backgroundColor: '#E7F5EE',
    borderColor: Colors.brand.primary,
  },
  selectionPillText: {
    fontSize: 13,
    fontWeight: '500',
    color: Colors.text.secondary,
  },
  selectionPillTextActive: {
    color: Colors.brand.primary,
    fontWeight: '700',
  },
  agePreviewChip: {
    alignSelf: 'flex-start',
    backgroundColor: '#E7F5EE',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
  },
  agePreviewText: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.brand.primary,
  },
  inlineError: {
    fontSize: 12.5,
    color: Colors.status.error,
  },
  editActionRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 4,
  },
  cancelBtn: {
    flex: 1,
  },
  saveChangesBtn: {
    flex: 1.4,
  },
  sectionActionBtn: {
    marginTop: 4,
  },
});
