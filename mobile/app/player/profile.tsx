/**
 * Aught2 Pickleball — Player Profile Screen
 *
 * Implements backend-authoritative Save → Saved → Edit → Update workflows
 * independently for both:
 *   1. Personal Information (First Name, Last Name, Full Name, Display Name, Email,
 *      Phone with Country Code, Gender, Date of Birth + Computed Age, Short Bio)
 *   2. Playing Details (Play Style, Preferred Format, Dominant Hand, Numerical Skill Rating)
 *
 * Strictly preserves First Name, Last Name, Full Name, and Display Name separately,
 * never invents placeholder values as saved data, and keeps unsaved state intact on errors.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as ImagePicker from 'expo-image-picker';
import {
  Bell,
  Camera,
  CheckCircle2,
  ChevronRight,
  FileText,
  HelpCircle,
  Lock,
  LogOut,
  Shield,
  SlidersHorizontal,
  Trash2,
  Trophy,
  User,
} from 'lucide-react-native';

import {
  AppText,
  Badge,
  Button,
  Card,
  DatePickerInput,
  Input,
  InternationalPhoneInput,
  ModalSheet,
  Screen,
  validateInternationalPhone,
} from '@/components';
import { API_ENDPOINTS } from '@/constants';
import { authApi } from '@/services/api';
import { useAuth, usePlayerProfile } from '@/hooks';
import { Colors, Radius, Shadows, Spacing, getBottomNavPadding } from '@/theme';
import {
  calculateAgeFromDob,
  composeFullName,
  DOMINANT_HAND_OPTIONS,
  extractCallingCode,
  formatSkillRatingValue,
  GENDER_OPTIONS,
  isPersonalInfoSaved,
  isPlayingDetailsSaved,
  normalizeGenderOption,
  PLAY_STYLE_OPTIONS,
  PLAYER_SKILL_RATING_OPTIONS,
  PREFERRED_FORMAT_OPTIONS,
  resolvePlayingDetailsFromProfile,
} from '@/utils/playerProfile';

export default function PlayerProfileScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { user, logout, isAuthenticated, isLoading: authLoading, isPlatformAdmin } = useAuth();

  const {
    profile,
    isLoading: isProfileLoading,
    refetch: refetchProfile,
    updateProfile,
    isUpdatingProfile,
    uploadPhoto,
    isUploadingPhoto,
    deletePhoto,
    isDeletingPhoto,
  } = usePlayerProfile();

  useFocusEffect(
    useCallback(() => {
      if (authLoading || !isAuthenticated || isPlatformAdmin) return;
      refetchProfile();
    }, [authLoading, isAuthenticated, isPlatformAdmin, refetchProfile]),
  );

  const [refreshing, setRefreshing] = useState(false);
  const [isPhotoMenuVisible, setIsPhotoMenuVisible] = useState(false);

  // Saved vs Editing state driven strictly by backend data
  const hasSavedPersonal = useMemo(
    () => isPersonalInfoSaved(profile, user?.full_name),
    [profile, user?.full_name],
  );
  const hasSavedPlaying = useMemo(
    () => isPlayingDetailsSaved(profile),
    [profile],
  );

  const [isEditingPersonal, setIsEditingPersonal] = useState(false);
  const [isEditingPlaying, setIsEditingPlaying] = useState(false);
  const [verifyChannel, setVerifyChannel] = useState<'email' | 'sms' | null>(null);
  const [verifyOtp, setVerifyOtp] = useState('');
  const [verifyMsg, setVerifyMsg] = useState<string | null>(null);
  const [isVerifying, setIsVerifying] = useState(false);

  // Personal Information Draft State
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

  // Playing Details Draft State
  const resolvedPlaying = useMemo(
    () => resolvePlayingDetailsFromProfile(profile),
    [profile],
  );
  const [editSkillLevel, setEditSkillLevel] = useState('');
  const [editPlayStyle, setEditPlayStyle] = useState('');
  const [editPreferredFormat, setEditPreferredFormat] = useState('');
  const [editDominantHand, setEditDominantHand] = useState('');
  const [playingErrors, setPlayingErrors] = useState<Record<string, string>>({});
  const [playingSubmitError, setPlayingSubmitError] = useState<string | null>(null);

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

  const syncPlayingDraftFromBackend = useCallback(() => {
    setEditSkillLevel(formatSkillRatingValue(resolvedPlaying.skillRating));
    setEditPlayStyle(resolvedPlaying.playStyle || '');
    setEditPreferredFormat(resolvedPlaying.preferredFormat || '');
    setEditDominantHand(resolvedPlaying.dominantHand || '');
    setPlayingErrors({});
    setPlayingSubmitError(null);
  }, [resolvedPlaying]);

  useEffect(() => {
    if (!isEditingPersonal) {
      syncPersonalDraftFromBackend();
    }
  }, [profile, user?.full_name, isEditingPersonal, syncPersonalDraftFromBackend]);

  useEffect(() => {
    if (!isEditingPlaying) {
      syncPlayingDraftFromBackend();
    }
  }, [resolvedPlaying, isEditingPlaying, syncPlayingDraftFromBackend]);

  const onRefresh = async () => {
    setRefreshing(true);
    await refetchProfile();
    setRefreshing(false);
  };

  const savedFullName =
    profile?.full_name?.trim() ||
    user?.full_name?.trim() ||
    composeFullName(profile?.first_name, profile?.last_name) ||
    '';
  const savedDisplayName = profile?.display_name?.trim() || '';
  const headerName = savedDisplayName || savedFullName || 'Player';
  const email = profile?.email || user?.email || '—';
  const savedAge = useMemo(
    () => profile?.age ?? calculateAgeFromDob(profile?.date_of_birth),
    [profile?.age, profile?.date_of_birth],
  );
  const draftAge = useMemo(() => calculateAgeFromDob(editDob), [editDob]);

  const resolvedPhotoUrl = useMemo(() => {
    if (!profile?.profile_image_url) return null;
    const url = profile.profile_image_url.trim();
    if (!url) return null;
    if (url.startsWith('http') || url.startsWith('data:')) return url;
    return `${API_ENDPOINTS.BASE}${url.startsWith('/') ? '' : '/'}${url}`;
  }, [profile?.profile_image_url]);

  const initials = useMemo(() => {
    const parts = headerName.trim().split(/\s+/).filter(Boolean);
    if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
    return (headerName.slice(0, 2) || 'PL').toUpperCase();
  }, [headerName]);

  // ─── Photo Actions ──────────────────────────────────────────────────────────
  const handlePickImage = async () => {
    setIsPhotoMenuVisible(false);
    try {
      const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert('Permission Required', 'Please grant access to your photo library.');
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.8,
        base64: true,
      });
      if (!result.canceled && result.assets?.length) {
        const asset = result.assets[0];
        const mime = asset.mimeType || 'image/jpeg';
        const b64 = asset.base64 ? `data:${mime};base64,${asset.base64}` : asset.uri;
        await uploadPhoto(b64);
      }
    } catch (err: unknown) {
      Alert.alert('Upload Error', err instanceof Error ? err.message : 'Could not upload photo.');
    }
  };

  const handleTakePhoto = async () => {
    setIsPhotoMenuVisible(false);
    try {
      const { status } = await ImagePicker.requestCameraPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert('Permission Required', 'Please grant camera access.');
        return;
      }
      const result = await ImagePicker.launchCameraAsync({
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.8,
        base64: true,
      });
      if (!result.canceled && result.assets?.length) {
        const asset = result.assets[0];
        const mime = asset.mimeType || 'image/jpeg';
        const b64 = asset.base64 ? `data:${mime};base64,${asset.base64}` : asset.uri;
        await uploadPhoto(b64);
      }
    } catch (err: unknown) {
      Alert.alert('Camera Error', err instanceof Error ? err.message : 'Could not take photo.');
    }
  };

  const handleDeletePhoto = async () => {
    setIsPhotoMenuVisible(false);
    try {
      await deletePhoto();
    } catch (err: unknown) {
      Alert.alert('Error', err instanceof Error ? err.message : 'Could not remove photo.');
    }
  };

  // ─── Personal Info Save / Edit / Cancel ─────────────────────────────────────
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
        (err instanceof Error ? err.message : 'Could not save personal information.');
      if (String(msg).toLowerCase().includes('mobile') || String(msg).toLowerCase().includes('phone')) {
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
      Alert.alert('Verification Error', err?.response?.data?.detail || err?.message || 'Could not send verification code.');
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
      setVerifyMsg(err?.response?.data?.detail || err?.message || 'Invalid verification code.');
    } finally {
      setIsVerifying(false);
    }
  };

  const handleCancelPersonalEdit = () => {
    syncPersonalDraftFromBackend();
    setIsEditingPersonal(false);
  };

  // ─── Playing Details Save / Edit / Cancel ───────────────────────────────────
  const validatePlayingDetails = (): boolean => {
    const errs: Record<string, string> = {};
    if (!editPlayStyle) errs.playStyle = 'Please select your play style';
    if (!editPreferredFormat) errs.preferredFormat = 'Please select your preferred format';
    if (!editDominantHand) errs.dominantHand = 'Please select your dominant hand';
    const numericSkill = Number(editSkillLevel);
    if (!editSkillLevel || !Number.isFinite(numericSkill) || numericSkill < 1.0 || numericSkill > 7.0) {
      errs.skillLevel = 'Please select a valid skill rating';
    }
    setPlayingErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const handleSavePlayingDetails = async () => {
    if (!validatePlayingDetails()) return;
    setPlayingSubmitError(null);
    try {
      await updateProfile({
        play_style: editPlayStyle,
        preferred_format: editPreferredFormat,
        dominant_hand: editDominantHand,
        skill_rating: Number(editSkillLevel),
      });
      await refetchProfile();
      setIsEditingPlaying(false);
    } catch (err: unknown) {
      setPlayingSubmitError(
        err instanceof Error ? err.message : 'Could not save playing details.',
      );
    }
  };

  const handleCancelPlayingEdit = () => {
    syncPlayingDraftFromBackend();
    setIsEditingPlaying(false);
  };

  // ─── Sign Out ───────────────────────────────────────────────────────────────
  const handleSignOut = () => {
    Alert.alert('Sign Out', 'Are you sure you want to sign out of your player account?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Sign Out',
        style: 'destructive',
        onPress: async () => {
          try {
            await logout();
            router.replace('/(auth)/login' as any);
          } catch {
            // Handled gracefully
          }
        },
      },
    ]);
  };

  const personalFormVisible = !hasSavedPersonal || isEditingPersonal;
  const playingFormVisible = !hasSavedPlaying || isEditingPlaying;
  const savedPhoneCountry = extractCallingCode(profile?.phone, profile?.phone_country_code);

  return (
    <Screen style={styles.screenWrapper}>
      <ScrollView
        contentContainerStyle={[
          styles.container,
          { paddingBottom: getBottomNavPadding(insets.bottom) + 36 },
        ]}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing || isProfileLoading}
            onRefresh={onRefresh}
            tintColor={Colors.brand.primary}
          />
        }
      >
        {/* ─── 1. TOP GREEN CURVED HEADER ─── */}
        <View style={[styles.headerContainer, { paddingTop: insets.top + 8 }]}>
          <View style={styles.headerTopRow}>
            <View style={styles.headerTitleBlock}>
              <AppText style={styles.headerTitle}>My Profile</AppText>
              <AppText style={styles.headerSubtitle}>
                Personal identity, playing details & account
              </AppText>
            </View>
          </View>
        </View>

        {/* ─── 2. OVERLAPPING AVATAR & IDENTITY SECTION ─── */}
        <View style={styles.identitySection}>
          <View style={styles.avatarWrapper}>
            <View style={styles.avatarCircle}>
              {resolvedPhotoUrl ? (
                <Image
                  source={{ uri: resolvedPhotoUrl }}
                  style={styles.avatarImage}
                  resizeMode="cover"
                />
              ) : (
                <View style={styles.avatarFallback}>
                  <AppText style={styles.avatarInitials}>{initials}</AppText>
                </View>
              )}
            </View>

            <TouchableOpacity
              style={styles.cameraBadge}
              onPress={() => setIsPhotoMenuVisible(true)}
              activeOpacity={0.8}
              accessibilityLabel="Change profile photo"
              accessibilityRole="button"
            >
              {isUploadingPhoto || isDeletingPhoto ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Camera size={13} color="#FFFFFF" strokeWidth={2.2} />
              )}
            </TouchableOpacity>
          </View>

          <AppText style={styles.userName}>{headerName}</AppText>
          {savedFullName && savedDisplayName && savedDisplayName !== savedFullName ? (
            <AppText style={styles.userLegalSub}>{savedFullName}</AppText>
          ) : null}
          <AppText style={styles.userEmail}>{email}</AppText>

          <View style={styles.roleBadge}>
            <User size={12} color="#18794E" strokeWidth={2.2} />
            <AppText style={styles.roleBadgeText}>Player</AppText>
          </View>
        </View>

        <View style={styles.contentPadding}>
          {/* ─── SECTION A: PROFILE ─── */}
          <AppText style={styles.sectionHeaderTitle}>Profile</AppText>

          {/* ─── 3. PERSONAL INFORMATION CARD (Save → Saved → Edit) ─── */}
          <Card style={styles.infoCard}>
            <View style={styles.cardHeaderRow}>
              <View style={styles.cardHeaderTitleGroup}>
                <User size={18} color={Colors.brand.primary} strokeWidth={2.2} />
                <AppText style={styles.cardHeading}>Personal Information</AppText>
              </View>
              {!personalFormVisible && hasSavedPersonal ? (
                <View style={styles.savedStatusPill}>
                  <CheckCircle2 size={13} color="#15803D" strokeWidth={2.3} />
                  <AppText style={styles.savedStatusText}>Saved</AppText>
                </View>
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
                      <CheckCircle2 size={14} color={Colors.status.success} strokeWidth={2} />
                    ) : (
                      <TouchableOpacity
                        onPress={() => handleSendVerifyOtp('email')}
                        disabled={isVerifying}
                      >
                        <AppText style={{ fontSize: 11, fontWeight: '700', color: '#B45309' }}>
                          Verify
                        </AppText>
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
                        ? savedPhoneCountry && !profile.phone.startsWith(savedPhoneCountry)
                          ? `${savedPhoneCountry} ${profile.phone}`
                          : profile.phone
                        : 'Not set'}
                    </AppText>
                    {profile?.phone ? (
                      Boolean(user?.phone_verified) ? (
                        <CheckCircle2 size={14} color={Colors.status.success} strokeWidth={2} />
                      ) : (
                        <TouchableOpacity
                          onPress={() => handleSendVerifyOtp('sms')}
                          disabled={isVerifying}
                        >
                          <AppText style={{ fontSize: 11, fontWeight: '700', color: '#B45309' }}>
                            Verify
                          </AppText>
                        </TouchableOpacity>
                      )
                    ) : null}
                  </View>
                </View>

                {verifyChannel ? (
                  <View style={{ backgroundColor: '#F0FDF4', padding: 12, borderRadius: 10, marginTop: 8, gap: 8 }}>
                    <AppText style={{ fontSize: 12, fontWeight: '700', color: '#064E3B' }}>
                      Verify {verifyChannel === 'email' ? 'Email Address' : 'Mobile Number'}
                    </AppText>
                    {verifyMsg ? (
                      <AppText style={{ fontSize: 11.5, color: '#475569' }}>{verifyMsg}</AppText>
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

                <Button
                  testID="edit-personal-info-btn"
                  label="Edit Information"
                  variant="secondary"
                  onPress={() => {
                    syncPersonalDraftFromBackend();
                    setIsEditingPersonal(true);
                  }}
                  style={styles.sectionActionBtn}
                />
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
                  hint="Kept independent from Full Name and shown publicly across matches"
                  error={personalErrors.displayName}
                />

                <View style={styles.readOnlyEmailBox}>
                  <AppText style={styles.readOnlyEmailLabel}>Email Address</AppText>
                  <View style={styles.emailValueRow}>
                    <AppText style={styles.infoFieldValue}>{email}</AppText>
                    <CheckCircle2 size={14} color={Colors.status.success} strokeWidth={2} />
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
                          style={[styles.selectionPill, isSelected && styles.selectionPillActive]}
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
                    <AppText style={styles.inlineError}>{personalErrors.gender}</AppText>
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
                  <AppText style={styles.inlineError}>{personalSubmitError}</AppText>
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

          {/* ─── 4. PLAYING DETAILS CARD (Save → Saved → Edit) ─── */}
          <Card style={styles.infoCard}>
            <View style={styles.cardHeaderRow}>
              <View style={styles.cardHeaderTitleGroup}>
                <Trophy size={18} color={Colors.brand.primary} strokeWidth={2.2} />
                <AppText style={styles.cardHeading}>Playing Details</AppText>
              </View>
              {!playingFormVisible && hasSavedPlaying ? (
                <View style={styles.savedStatusPill}>
                  <CheckCircle2 size={13} color="#15803D" strokeWidth={2.3} />
                  <AppText style={styles.savedStatusText}>Saved</AppText>
                </View>
              ) : null}
            </View>

            <View style={styles.infoDivider} />

            {!playingFormVisible ? (
              <>
                <View style={styles.infoFieldRow}>
                  <AppText style={styles.infoFieldLabel}>Skill Rating</AppText>
                  <Badge
                    label={`${formatSkillRatingValue(resolvedPlaying.skillRating)} DUPR`}
                    variant="success"
                    size="sm"
                  />
                </View>
                <View style={styles.infoRowDivider} />

                <View style={styles.infoFieldRow}>
                  <AppText style={styles.infoFieldLabel}>Play Style</AppText>
                  <AppText style={styles.infoFieldValue}>
                    {resolvedPlaying.playStyle}
                  </AppText>
                </View>
                <View style={styles.infoRowDivider} />

                <View style={styles.infoFieldRow}>
                  <AppText style={styles.infoFieldLabel}>Preferred Format</AppText>
                  <AppText style={styles.infoFieldValue}>
                    {resolvedPlaying.preferredFormat}
                  </AppText>
                </View>
                <View style={styles.infoRowDivider} />

                <View style={styles.infoFieldRow}>
                  <AppText style={styles.infoFieldLabel}>Dominant Hand</AppText>
                  <AppText style={styles.infoFieldValue}>
                    {resolvedPlaying.dominantHand}
                  </AppText>
                </View>

                <Button
                  testID="edit-playing-details-btn"
                  label="Edit Playing Details"
                  variant="secondary"
                  onPress={() => {
                    syncPlayingDraftFromBackend();
                    setIsEditingPlaying(true);
                  }}
                  style={styles.sectionActionBtn}
                />
              </>
            ) : (
              <View style={styles.editFormBlock}>
                {!hasSavedPlaying ? (
                  <AppText style={styles.incompleteHint}>
                    Select your play preferences and numerical DUPR rating, then save to sync across registrations.
                  </AppText>
                ) : null}

                <View style={styles.fieldGroup}>
                  <AppText style={styles.modalSectionLabel}>Skill Rating (DUPR Scale) *</AppText>
                  <View style={styles.pillSelectionGrid}>
                    {PLAYER_SKILL_RATING_OPTIONS.map((level) => {
                      const isSelected = editSkillLevel === level;
                      return (
                        <TouchableOpacity
                          key={level}
                          style={[styles.selectionPill, isSelected && styles.selectionPillActive]}
                          onPress={() => {
                            setEditSkillLevel(level);
                            setPlayingErrors((p) => ({ ...p, skillLevel: '' }));
                          }}
                          activeOpacity={0.75}
                        >
                          <AppText
                            style={[
                              styles.selectionPillText,
                              isSelected && styles.selectionPillTextActive,
                            ]}
                          >
                            {level}
                          </AppText>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                  {playingErrors.skillLevel ? (
                    <AppText style={styles.inlineError}>{playingErrors.skillLevel}</AppText>
                  ) : null}
                </View>

                <View style={styles.fieldGroup}>
                  <AppText style={styles.modalSectionLabel}>Play Style *</AppText>
                  <View style={styles.pillSelectionGrid}>
                    {PLAY_STYLE_OPTIONS.map((styleOpt) => {
                      const isSelected = editPlayStyle === styleOpt;
                      return (
                        <TouchableOpacity
                          key={styleOpt}
                          style={[styles.selectionPill, isSelected && styles.selectionPillActive]}
                          onPress={() => {
                            setEditPlayStyle(styleOpt);
                            setPlayingErrors((p) => ({ ...p, playStyle: '' }));
                          }}
                          activeOpacity={0.75}
                        >
                          <AppText
                            style={[
                              styles.selectionPillText,
                              isSelected && styles.selectionPillTextActive,
                            ]}
                          >
                            {styleOpt}
                          </AppText>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                  {playingErrors.playStyle ? (
                    <AppText style={styles.inlineError}>{playingErrors.playStyle}</AppText>
                  ) : null}
                </View>

                <View style={styles.fieldGroup}>
                  <AppText style={styles.modalSectionLabel}>Preferred Format *</AppText>
                  <View style={styles.pillSelectionGrid}>
                    {PREFERRED_FORMAT_OPTIONS.map((formatOpt) => {
                      const isSelected = editPreferredFormat === formatOpt;
                      return (
                        <TouchableOpacity
                          key={formatOpt}
                          style={[styles.selectionPill, isSelected && styles.selectionPillActive]}
                          onPress={() => {
                            setEditPreferredFormat(formatOpt);
                            setPlayingErrors((p) => ({ ...p, preferredFormat: '' }));
                          }}
                          activeOpacity={0.75}
                        >
                          <AppText
                            style={[
                              styles.selectionPillText,
                              isSelected && styles.selectionPillTextActive,
                            ]}
                          >
                            {formatOpt}
                          </AppText>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                  {playingErrors.preferredFormat ? (
                    <AppText style={styles.inlineError}>{playingErrors.preferredFormat}</AppText>
                  ) : null}
                </View>

                <View style={styles.fieldGroup}>
                  <AppText style={styles.modalSectionLabel}>Dominant Hand *</AppText>
                  <View style={styles.pillSelectionGrid}>
                    {DOMINANT_HAND_OPTIONS.map((handOpt) => {
                      const isSelected = editDominantHand === handOpt;
                      return (
                        <TouchableOpacity
                          key={handOpt}
                          style={[styles.selectionPill, isSelected && styles.selectionPillActive]}
                          onPress={() => {
                            setEditDominantHand(handOpt);
                            setPlayingErrors((p) => ({ ...p, dominantHand: '' }));
                          }}
                          activeOpacity={0.75}
                        >
                          <AppText
                            style={[
                              styles.selectionPillText,
                              isSelected && styles.selectionPillTextActive,
                            ]}
                          >
                            {handOpt}
                          </AppText>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                  {playingErrors.dominantHand ? (
                    <AppText style={styles.inlineError}>{playingErrors.dominantHand}</AppText>
                  ) : null}
                </View>

                {playingSubmitError ? (
                  <AppText style={styles.inlineError}>{playingSubmitError}</AppText>
                ) : null}

                {hasSavedPlaying && isEditingPlaying ? (
                  <View style={styles.editActionRow}>
                    <Button
                      label="Cancel"
                      variant="secondary"
                      onPress={handleCancelPlayingEdit}
                      disabled={isUpdatingProfile}
                      style={styles.cancelBtn}
                    />
                    <Button
                      testID="save-playing-changes-btn"
                      label="Save Changes"
                      variant="primary"
                      loading={isUpdatingProfile}
                      onPress={handleSavePlayingDetails}
                      style={styles.saveChangesBtn}
                    />
                  </View>
                ) : (
                  <Button
                    testID="save-playing-details-btn"
                    label="Save Playing Details"
                    variant="primary"
                    loading={isUpdatingProfile}
                    onPress={handleSavePlayingDetails}
                    style={styles.sectionActionBtn}
                  />
                )}
              </View>
            )}
          </Card>

          {/* ─── SECTION B: ACCOUNT & APP ─── */}
          <AppText style={styles.sectionHeaderTitle}>Account & App</AppText>
          <View style={styles.groupCard}>
            <TouchableOpacity
              style={styles.settingRow}
              onPress={() => router.push('/player/account-security' as any)}
              activeOpacity={0.72}
              accessibilityRole="button"
              accessibilityLabel="Account and Security"
            >
              <View style={styles.rowLeft}>
                <View style={styles.rowIconBox}>
                  <Lock size={17} color={Colors.brand.primary} strokeWidth={1.9} />
                </View>
                <View style={styles.rowTextCol}>
                  <AppText style={styles.rowLabel}>Account & Security</AppText>
                  <AppText style={styles.rowSubLabel}>Verification, password & session</AppText>
                </View>
              </View>
              <ChevronRight size={17} color="#94A3B8" strokeWidth={1.9} />
            </TouchableOpacity>

            <View style={styles.rowDivider} />

            <TouchableOpacity
              style={styles.settingRow}
              onPress={() => router.push('/player/preferences' as any)}
              activeOpacity={0.72}
              accessibilityRole="button"
              accessibilityLabel="Preferences"
            >
              <View style={styles.rowLeft}>
                <View style={styles.rowIconBox}>
                  <SlidersHorizontal size={17} color={Colors.brand.primary} strokeWidth={1.9} />
                </View>
                <View style={styles.rowTextCol}>
                  <AppText style={styles.rowLabel}>Preferences</AppText>
                  <AppText style={styles.rowSubLabel}>Date, time & regional format</AppText>
                </View>
              </View>
              <ChevronRight size={17} color="#94A3B8" strokeWidth={1.9} />
            </TouchableOpacity>

            <View style={styles.rowDivider} />

            <TouchableOpacity
              style={styles.settingRow}
              onPress={() => router.push('/player/notification-settings' as any)}
              activeOpacity={0.72}
              accessibilityRole="button"
              accessibilityLabel="Notifications"
            >
              <View style={styles.rowLeft}>
                <View style={styles.rowIconBox}>
                  <Bell size={17} color={Colors.brand.primary} strokeWidth={1.9} />
                </View>
                <View style={styles.rowTextCol}>
                  <AppText style={styles.rowLabel}>Notifications</AppText>
                  <AppText style={styles.rowSubLabel}>Booking, match & payment alerts</AppText>
                </View>
              </View>
              <ChevronRight size={17} color="#94A3B8" strokeWidth={1.9} />
            </TouchableOpacity>
          </View>

          {/* ─── SECTION C: SUPPORT & LEGAL ─── */}
          <AppText style={styles.sectionHeaderTitle}>Support & Legal</AppText>
          <View style={styles.groupCard}>
            <TouchableOpacity
              style={styles.settingRow}
              onPress={() => router.push('/player/help-support' as any)}
              activeOpacity={0.72}
              accessibilityRole="button"
              accessibilityLabel="Help and Support"
            >
              <View style={styles.rowLeft}>
                <View style={styles.rowIconBox}>
                  <HelpCircle size={17} color={Colors.brand.primary} strokeWidth={1.9} />
                </View>
                <AppText style={styles.rowLabel}>Help & Support</AppText>
              </View>
              <ChevronRight size={17} color="#94A3B8" strokeWidth={1.9} />
            </TouchableOpacity>

            <View style={styles.rowDivider} />

            <TouchableOpacity
              style={styles.settingRow}
              onPress={() => router.push('/legal/player_terms' as any)}
              activeOpacity={0.72}
              accessibilityRole="button"
              accessibilityLabel="Terms of Service"
            >
              <View style={styles.rowLeft}>
                <View style={styles.rowIconBox}>
                  <FileText size={17} color={Colors.brand.primary} strokeWidth={1.9} />
                </View>
                <AppText style={styles.rowLabel}>Terms of Service</AppText>
              </View>
              <ChevronRight size={17} color="#94A3B8" strokeWidth={1.9} />
            </TouchableOpacity>

            <View style={styles.rowDivider} />

            <TouchableOpacity
              style={styles.settingRow}
              onPress={() => router.push('/legal/privacy_policy' as any)}
              activeOpacity={0.72}
              accessibilityRole="button"
              accessibilityLabel="Privacy Policy"
            >
              <View style={styles.rowLeft}>
                <View style={styles.rowIconBox}>
                  <Shield size={17} color={Colors.brand.primary} strokeWidth={1.9} />
                </View>
                <AppText style={styles.rowLabel}>Privacy Policy</AppText>
              </View>
              <ChevronRight size={17} color="#94A3B8" strokeWidth={1.9} />
            </TouchableOpacity>
          </View>

          {/* ─── 6. SIGN OUT BUTTON ─── */}
          <TouchableOpacity
            style={styles.signOutBtn}
            onPress={handleSignOut}
            activeOpacity={0.8}
            accessibilityLabel="Sign Out of Player Account"
            accessibilityRole="button"
          >
            <LogOut size={18} color="#DC2626" strokeWidth={2} />
            <AppText style={styles.signOutBtnText}>Sign Out</AppText>
          </TouchableOpacity>
        </View>
      </ScrollView>

      {/* ─── PHOTO OPTIONS MODAL ─── */}
      <ModalSheet
        visible={isPhotoMenuVisible}
        onClose={() => setIsPhotoMenuVisible(false)}
        title="Profile Photo"
      >
        <View style={styles.photoMenuContent}>
          <TouchableOpacity
            style={styles.photoMenuOption}
            onPress={handlePickImage}
            activeOpacity={0.7}
          >
            <Camera size={18} color={Colors.brand.primary} />
            <AppText style={styles.photoMenuOptionText}>Choose from Photo Library</AppText>
          </TouchableOpacity>

          {Platform.OS !== 'web' && (
            <TouchableOpacity
              style={styles.photoMenuOption}
              onPress={handleTakePhoto}
              activeOpacity={0.7}
            >
              <Camera size={18} color={Colors.brand.primary} />
              <AppText style={styles.photoMenuOptionText}>Take Photo</AppText>
            </TouchableOpacity>
          )}

          {resolvedPhotoUrl ? (
            <TouchableOpacity
              style={[styles.photoMenuOption, styles.photoMenuOptionDestructive]}
              onPress={handleDeletePhoto}
              activeOpacity={0.7}
            >
              <Trash2 size={18} color={Colors.status.error} />
              <AppText style={styles.photoMenuOptionDestructiveText}>Remove Photo</AppText>
            </TouchableOpacity>
          ) : null}
        </View>
      </ModalSheet>
    </Screen>
  );
}

const styles = StyleSheet.create({
  screenWrapper: {
    flex: 1,
    backgroundColor: '#F3F8F5',
  },
  container: {
    gap: 0,
  },

  headerContainer: {
    backgroundColor: '#176B57',
    paddingHorizontal: 20,
    paddingBottom: 55,
    borderBottomLeftRadius: 36,
    borderBottomRightRadius: 36,
  },
  headerTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 6,
  },
  headerTitleBlock: {
    flex: 1,
    gap: 3,
  },
  headerTitle: {
    fontSize: 22,
    fontWeight: '700',
    color: '#FFFFFF',
    lineHeight: 26,
  },
  headerSubtitle: {
    fontSize: 12.5,
    color: 'rgba(255, 255, 255, 0.85)',
    fontWeight: '400',
  },

  identitySection: {
    alignItems: 'center',
    marginTop: -46,
    paddingHorizontal: 16,
    gap: 4,
    marginBottom: 8,
  },
  avatarWrapper: {
    position: 'relative',
    marginBottom: 4,
  },
  avatarCircle: {
    width: 90,
    height: 90,
    borderRadius: 45,
    backgroundColor: '#D1FAE5',
    borderWidth: 3.5,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    ...Shadows.sm,
    overflow: 'hidden',
  },
  avatarImage: {
    width: '100%',
    height: '100%',
  },
  avatarFallback: {
    width: '100%',
    height: '100%',
    backgroundColor: '#D1FAE5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarInitials: {
    fontSize: 34,
    fontWeight: '700',
    color: '#065F46',
  },
  cameraBadge: {
    position: 'absolute',
    bottom: 2,
    right: 2,
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#176B57',
    borderWidth: 2,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 3,
  },
  userName: {
    fontSize: 20,
    fontWeight: '700',
    color: '#102B2A',
    textAlign: 'center',
  },
  userLegalSub: {
    fontSize: 12.5,
    fontWeight: '600',
    color: '#3D5750',
    textAlign: 'center',
  },
  userEmail: {
    fontSize: 12.5,
    color: '#667776',
    textAlign: 'center',
  },
  roleBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: Radius.full,
    marginTop: 4,
    backgroundColor: '#E5F6EC',
  },
  roleBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.2,
    color: '#18794E',
  },

  contentPadding: {
    paddingHorizontal: 16,
    gap: 14,
    marginTop: 6,
    width: '100%',
    maxWidth: 680,
    alignSelf: 'center',
  },
  infoCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: Radius.xl,
    padding: Spacing.md,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    ...Shadows.sm,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  cardHeaderTitleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
  },
  cardHeading: {
    fontSize: 16,
    fontWeight: '700',
    color: Colors.text.primary,
  },
  savedStatusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#DCFCE7',
    borderColor: '#86EFAC',
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: Radius.full,
  },
  savedStatusText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#15803D',
  },
  infoDivider: {
    height: 1,
    backgroundColor: Colors.surface.borderLight,
    marginVertical: Spacing.sm,
  },
  infoFieldRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 6,
    gap: 12,
  },
  infoFieldCol: {
    paddingVertical: 6,
    gap: 4,
  },
  infoRowDivider: {
    height: 1,
    backgroundColor: Colors.surface.borderLight,
    marginVertical: 2,
  },
  infoFieldLabel: {
    fontSize: 12,
    fontWeight: '500',
    color: Colors.text.secondary,
  },
  infoFieldValue: {
    fontSize: 13,
    fontWeight: '600',
    color: Colors.text.primary,
    flexShrink: 1,
    textAlign: 'right',
  },
  emailValueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  bioText: {
    fontSize: 12.5,
    color: Colors.text.primary,
    lineHeight: 18,
  },
  sectionActionBtn: {
    marginTop: Spacing.sm,
  },
  editFormBlock: {
    gap: Spacing.sm,
  },
  incompleteHint: {
    fontSize: 12,
    color: '#475569',
    backgroundColor: '#F8FAFC',
    borderRadius: 8,
    padding: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  formRow: {
    flexDirection: 'row',
    gap: Spacing.sm,
  },
  formCol: {
    flex: 1,
  },
  readOnlyEmailBox: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  readOnlyEmailLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.text.secondary,
  },
  fieldGroup: {
    gap: 6,
  },
  modalSectionLabel: {
    fontSize: 12.5,
    fontWeight: '700',
    color: Colors.text.primary,
    marginTop: 2,
  },
  pillSelectionGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  selectionPill: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: Radius.full,
    backgroundColor: Colors.background.primary,
    borderWidth: 1,
    borderColor: Colors.surface.border,
  },
  selectionPillActive: {
    backgroundColor: Colors.brand.primaryLight,
    borderColor: '#18794E',
  },
  selectionPillText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: Colors.text.secondary,
  },
  selectionPillTextActive: {
    color: Colors.brand.primary,
    fontWeight: '700',
  },
  agePreviewChip: {
    alignSelf: 'flex-start',
    backgroundColor: '#E6F7EE',
    borderColor: '#A7F3D0',
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
  },
  agePreviewText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#065F46',
  },
  inlineError: {
    fontSize: 12,
    color: Colors.status.error,
    fontWeight: '600',
  },
  editActionRow: {
    flexDirection: 'row',
    gap: Spacing.sm,
    marginTop: Spacing.xs,
  },
  cancelBtn: {
    flex: 1,
  },
  saveChangesBtn: {
    flex: 2,
  },

  sectionHeaderTitle: {
    fontSize: 12,
    fontWeight: '600',
    color: '#667776',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    marginTop: 4,
    marginLeft: 4,
  },
  groupCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: Radius.xl,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    overflow: 'hidden',
    ...Shadows.sm,
  },
  settingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 13,
    gap: 12,
  },
  rowLeft: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  rowIconBox: {
    width: 32,
    height: 32,
    borderRadius: Radius.md,
    backgroundColor: Colors.brand.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  rowTextCol: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  rowLabel: {
    fontSize: 14.5,
    fontWeight: '500',
    color: '#102B2A',
  },
  rowSubLabel: {
    fontSize: 12,
    fontWeight: '400',
    color: '#667776',
  },
  rowDivider: {
    height: 1,
    backgroundColor: Colors.surface.borderLight,
    marginHorizontal: 16,
  },

  signOutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: Radius.lg,
    paddingVertical: 13,
    marginTop: 4,
  },
  signOutBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#DC2626',
  },

  photoMenuContent: {
    padding: Spacing.md,
    gap: Spacing.sm,
  },
  photoMenuOption: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    paddingVertical: 12,
    paddingHorizontal: Spacing.md,
    borderRadius: Radius.md,
    backgroundColor: Colors.background.primary,
  },
  photoMenuOptionText: {
    fontSize: 14,
    fontWeight: '600',
    color: Colors.text.primary,
  },
  photoMenuOptionDestructive: {
    backgroundColor: '#FEF2F2',
  },
  photoMenuOptionDestructiveText: {
    fontSize: 14,
    fontWeight: '600',
    color: Colors.status.error,
  },
});
