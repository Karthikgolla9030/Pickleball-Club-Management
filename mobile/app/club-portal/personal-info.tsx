/**
 * Club Portal — Dedicated Personal Information Screen (/club-portal/personal-info)
 *
 * Displays only the authenticated user's personal account fields (never mixing in
 * club facility information): Full Name, Display Name, First/Last Name, Email (+ OTP verify),
 * Phone Number (+ OTP verify), Gender, and Short Bio, with Edit Profile workflow and
 * unsaved-changes guard.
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
  composeFullName,
  extractCallingCode,
  GENDER_OPTIONS,
  normalizeGenderOption,
} from '@/utils/playerProfile';

function confirmDiscardUnsaved(onConfirm: () => void) {
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    if (
      window.confirm(
        'You have unsaved personal account changes. Discard changes and go back?'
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

export default function ClubPersonalInfoScreen() {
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
  const [isEditing, setIsEditing] = useState(false);

  // Verification OTP
  const [verifyChannel, setVerifyChannel] = useState<'email' | 'sms' | null>(null);
  const [verifyOtp, setVerifyOtp] = useState('');
  const [verifyMsg, setVerifyMsg] = useState<string | null>(null);
  const [isVerifying, setIsVerifying] = useState(false);

  // Form state
  const [editFirstName, setEditFirstName] = useState('');
  const [editLastName, setEditLastName] = useState('');
  const [editFullName, setEditFullName] = useState('');
  const [editDisplayName, setEditDisplayName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editGender, setEditGender] = useState('');
  const [editBio, setEditBio] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const savedFullName =
    profile?.full_name?.trim() ||
    composeFullName(profile?.first_name, profile?.last_name) ||
    user?.full_name?.trim() ||
    '';
  const savedDisplayName =
    profile?.display_name?.trim() ||
    user?.full_name?.trim() ||
    (user as any)?.display_name?.trim() ||
    '';
  const email = profile?.email || user?.email || '—';
  const savedPhoneCountry = extractCallingCode(
    profile?.phone,
    profile?.phone_country_code
  );

  const syncDraftFromBackend = useCallback(() => {
    setEditFirstName(profile?.first_name || '');
    setEditLastName(profile?.last_name || '');
    setEditFullName(savedFullName);
    setEditDisplayName(savedDisplayName);
    setEditPhone(profile?.phone || '');
    setEditGender(normalizeGenderOption(profile?.gender) || profile?.gender || '');
    setEditBio(profile?.bio || '');
    setFormError(null);
  }, [profile, savedFullName, savedDisplayName]);

  useEffect(() => {
    if (!isEditing) {
      syncDraftFromBackend();
    }
  }, [profile, user, isEditing, syncDraftFromBackend]);

  const isDirty = useMemo(() => {
    if (!isEditing) return false;
    return (
      editFirstName.trim() !== (profile?.first_name || '').trim() ||
      editLastName.trim() !== (profile?.last_name || '').trim() ||
      editFullName.trim() !== savedFullName.trim() ||
      editDisplayName.trim() !== savedDisplayName.trim() ||
      editPhone.trim() !== (profile?.phone || '').trim() ||
      editGender.trim() !== (normalizeGenderOption(profile?.gender) || profile?.gender || '').trim() ||
      editBio.trim() !== (profile?.bio || '').trim()
    );
  }, [
    isEditing,
    editFirstName,
    editLastName,
    editFullName,
    editDisplayName,
    editPhone,
    editGender,
    editBio,
    profile,
    savedFullName,
    savedDisplayName,
  ]);

  const handleBackNavigation = () => {
    const goBackToProfile = () => {
      if (router.canGoBack()) {
        router.back();
      } else {
        router.replace('/club-portal/profile' as any);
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

  const handleSave = async () => {
    setFormError(null);
    if (!editDisplayName.trim()) {
      setFormError('Display name cannot be empty.');
      return;
    }
    if (editPhone.trim() && !validateInternationalPhone(editPhone)) {
      setFormError('Please enter a valid mobile number.');
      return;
    }

    try {
      const callingCode = editPhone.trim() ? extractCallingCode(editPhone) : null;
      await updateProfile({
        display_name: editDisplayName.trim(),
        first_name: editFirstName.trim() || null,
        last_name: editLastName.trim() || null,
        full_name:
          editFullName.trim() ||
          composeFullName(editFirstName, editLastName) ||
          editDisplayName.trim(),
        phone_country_code: callingCode,
        phone: editPhone.trim() || null,
        gender: editGender.trim() || null,
        bio: editBio.trim() || null,
      });
      await refetchProfile();
      setIsEditing(false);
    } catch (err: unknown) {
      const msg =
        (err as any)?.response?.data?.detail ||
        (err instanceof Error
          ? err.message
          : 'Could not save personal account changes.');
      setFormError(String(msg));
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

  const handleCancelEdit = () => {
    if (isDirty) {
      confirmDiscardUnsaved(() => {
        syncDraftFromBackend();
        setIsEditing(false);
      });
      return;
    }
    syncDraftFromBackend();
    setIsEditing(false);
  };

  if (isProfileLoading && !profile && !user) {
    return (
      <Screen safeArea edges={['left', 'right']}>
        <AppHeader
          title="Personal Information"
          showBack
          showMenu={false}
          fallbackRoute="/club-portal/profile"
        />
        <LoadingState message="Loading account details..." />
      </Screen>
    );
  }

  return (
    <Screen safeArea edges={['left', 'right']} style={styles.screenWrapper}>
      <AppHeader
        title="Personal Information"
        showBack
        showMenu={false}
        fallbackRoute="/club-portal/profile"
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
                <AppText style={styles.cardHeading}>Personal Account</AppText>
              </View>
              {!isEditing ? (
                <TouchableOpacity
                  testID="club-edit-personal-info-btn"
                  style={styles.editActionBtn}
                  onPress={() => {
                    syncDraftFromBackend();
                    setIsEditing(true);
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

            {!isEditing ? (
              <>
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
                  <AppText style={styles.infoFieldLabel}>Email</AppText>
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
                        : 'Not provided'}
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
                    {profile?.gender
                      ? profile.gender.charAt(0).toUpperCase() +
                        profile.gender.slice(1)
                      : 'Not specified'}
                  </AppText>
                </View>

                {profile?.bio ? (
                  <>
                    <View style={styles.infoRowDivider} />
                    <View style={styles.infoFieldCol}>
                      <AppText style={styles.infoFieldLabel}>Short Bio</AppText>
                      <AppText style={styles.bioText}>{profile.bio}</AppText>
                    </View>
                  </>
                ) : null}
              </>
            ) : (
              <View style={styles.editFormBlock}>
                <Input
                  label="Display Name *"
                  value={editDisplayName}
                  onChangeText={setEditDisplayName}
                  placeholder="Alex Johnson"
                />

                <Input
                  label="Full Name"
                  value={editFullName}
                  onChangeText={setEditFullName}
                  placeholder="Alex Johnson"
                />

                <View style={styles.formRow}>
                  <View style={styles.formCol}>
                    <Input
                      label="First Name"
                      value={editFirstName}
                      onChangeText={setEditFirstName}
                      placeholder="Alex"
                    />
                  </View>
                  <View style={styles.formCol}>
                    <Input
                      label="Last Name"
                      value={editLastName}
                      onChangeText={setEditLastName}
                      placeholder="Johnson"
                    />
                  </View>
                </View>

                <View style={styles.readOnlyEmailBox}>
                  <AppText style={styles.readOnlyEmailLabel}>Email</AppText>
                  <AppText style={styles.infoFieldValue}>{email}</AppText>
                </View>

                <InternationalPhoneInput
                  label="Phone Number"
                  value={editPhone}
                  onChangeText={setEditPhone}
                />

                <View style={styles.fieldGroup}>
                  <AppText style={styles.fieldLabel}>Gender</AppText>
                  <View style={styles.pillSelectionGrid}>
                    {GENDER_OPTIONS.map((opt) => {
                      const isSelected =
                        editGender.trim().toLowerCase() === opt.toLowerCase();
                      return (
                        <TouchableOpacity
                          key={opt}
                          style={[
                            styles.selectionPill,
                            isSelected && styles.selectionPillActive,
                          ]}
                          onPress={() => setEditGender(isSelected ? '' : opt)}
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
                </View>

                <Input
                  label="Short Bio"
                  value={editBio}
                  onChangeText={setEditBio}
                  placeholder="Share a brief note about your club role or background."
                  multiline
                  numberOfLines={3}
                />

                {formError ? (
                  <AppText style={styles.inlineError}>{formError}</AppText>
                ) : null}

                <View style={styles.editActionRow}>
                  <Button
                    label="Cancel"
                    variant="secondary"
                    onPress={handleCancelEdit}
                    disabled={isUpdatingProfile}
                    style={styles.cancelBtn}
                  />
                  <Button
                    testID="club-save-personal-changes-btn"
                    label="Save Changes"
                    variant="primary"
                    loading={isUpdatingProfile}
                    onPress={handleSave}
                    style={styles.saveChangesBtn}
                  />
                </View>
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
  fieldLabel: {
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
});
