/**
 * AccountSecurityView — Dedicated Account & Security screen shared across Player Side and Club Side.
 *
 * Capabilities (backed by live auth & profile endpoints):
 * - Email & mobile verification status + inline OTP verification
 * - Staged verified email address update
 * - Password change with policy validation & show/hide toggles
 * - Password recovery shortcut
 * - Active current device session indicator
 */

import React, { useState } from 'react';
import {
  Alert,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AlertCircle,
  CheckCircle2,
  ChevronRight,
  Eye,
  EyeOff,
  KeyRound,
  Mail,
  ShieldCheck,
  User,
} from 'lucide-react-native';

import {
  AppHeader,
  AppText,
  Badge,
  Button,
  Card,
  Screen,
} from '@/components';
import { useActiveClub, useAuth, usePlayerProfile } from '@/hooks';
import { authApi } from '@/services/api';
import { useAuthStore } from '@/store';
import { Colors, Radius, Shadows, Spacing, getBottomNavPadding } from '@/theme';

export interface AccountSecurityViewProps {
  mode: 'player' | 'club';
}

const CONTENT_MAX_WIDTH = 680;

const WEB_INPUT_RESET =
  Platform.OS === 'web'
    ? ({ outlineStyle: 'none', outlineWidth: 0, boxShadow: 'none' } as any)
    : undefined;

export function AccountSecurityView({ mode }: AccountSecurityViewProps) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const isClub = mode === 'club';

  const { user, activeRole, isAuthenticated, isLoading: authLoading, isPlatformAdmin } = useAuth();
  const refreshMemberships = useAuthStore((s) => s.refreshMemberships);
  const { role, activeMembership } = useActiveClub();
  const {
    profile,
    isLoading: isProfileLoading,
    refetch: refetchProfile,
  } = usePlayerProfile();

  const [refreshing, setRefreshing] = useState(false);

  // Contact Verification (Email / SMS OTP)
  const [verifyChannel, setVerifyChannel] = useState<'email' | 'sms' | null>(null);
  const [verifyOtp, setVerifyOtp] = useState('');
  const [verifyInfo, setVerifyInfo] = useState<string | null>(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [isVerifying, setIsVerifying] = useState(false);

  // Staged Email Change
  const [showEmailChange, setShowEmailChange] = useState(false);
  const [newEmailInput, setNewEmailInput] = useState('');
  const [emailChangeOtp, setEmailChangeOtp] = useState('');
  const [emailChangeCodeSent, setEmailChangeCodeSent] = useState(false);
  const [emailChangeMsg, setEmailChangeMsg] = useState<string | null>(null);
  const [emailChangeError, setEmailChangeError] = useState<string | null>(null);
  const [isUpdatingEmail, setIsUpdatingEmail] = useState(false);

  // Change Password
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [isChangingPassword, setIsChangingPassword] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordSuccess, setPasswordSuccess] = useState<string | null>(null);

  const isEmailVerified = Boolean(user?.email_verified ?? user?.is_verified);
  const phoneDisplay = user?.phone_e164 || profile?.phone || null;
  const isPhoneVerified = Boolean(user?.phone_verified);

  const roleLabel = !isClub
    ? 'Player'
    : activeMembership?.custom_role_name ||
      (activeMembership as any)?.role_label ||
      (role === 'club_owner' || activeRole === 'club_owner'
        ? 'Club Owner'
        : role === 'club_manager' || activeRole === 'club_manager'
          ? 'Club Manager'
          : role === 'tournament_director' || activeRole === 'tournament_director'
            ? 'Tournament Director'
            : 'Staff Member');

  const onRefresh = async () => {
    setRefreshing(true);
    try {
      await Promise.all([
        refreshMemberships(),
        !authLoading && isAuthenticated && !isPlatformAdmin ? refetchProfile() : Promise.resolve(),
      ]);
    } finally {
      setRefreshing(false);
    }
  };

  const handleSendVerification = async (channel: 'email' | 'sms') => {
    setVerifyError(null);
    setVerifyInfo(null);
    setIsVerifying(true);
    try {
      const res = await authApi.sendVerification(channel);
      setVerifyChannel(channel);
      setVerifyOtp('');
      setVerifyInfo(res.message);
    } catch (err: any) {
      const msg =
        err?.response?.data?.detail ||
        err?.message ||
        'Could not send verification code. Please try again.';
      setVerifyError(String(msg));
    } finally {
      setIsVerifying(false);
    }
  };

  const handleConfirmVerification = async () => {
    if (!verifyChannel || !verifyOtp.trim()) return;
    setVerifyError(null);
    setIsVerifying(true);
    try {
      const res = await authApi.verifyContact(verifyChannel, verifyOtp.trim());
      setVerifyChannel(null);
      setVerifyOtp('');
      setVerifyInfo(res.message);
      await Promise.all([refreshMemberships(), refetchProfile()]);
    } catch (err: any) {
      const msg =
        err?.response?.data?.detail ||
        err?.message ||
        'Invalid or expired verification code.';
      setVerifyError(String(msg));
    } finally {
      setIsVerifying(false);
    }
  };

  const handleRequestEmailChange = async () => {
    const cleanEmail = newEmailInput.trim().toLowerCase();
    setEmailChangeError(null);
    setEmailChangeMsg(null);
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setEmailChangeError('Please enter a valid email address.');
      return;
    }
    if (cleanEmail === (user?.email || '').toLowerCase()) {
      setEmailChangeError('Enter a different email address from your current one.');
      return;
    }

    setIsUpdatingEmail(true);
    try {
      const res = await authApi.requestEmailChange(cleanEmail);
      setEmailChangeCodeSent(true);
      setEmailChangeMsg(res.message);
    } catch (err: any) {
      const msg =
        err?.response?.data?.detail ||
        err?.message ||
        'Could not send email change verification code.';
      setEmailChangeError(String(msg));
    } finally {
      setIsUpdatingEmail(false);
    }
  };

  const handleConfirmEmailChange = async () => {
    const cleanEmail = newEmailInput.trim().toLowerCase();
    const cleanOtp = emailChangeOtp.trim();
    if (!cleanOtp) {
      setEmailChangeError('Enter the verification code sent to your new email.');
      return;
    }
    setEmailChangeError(null);
    setIsUpdatingEmail(true);
    try {
      const res = await authApi.confirmEmailChange(cleanEmail, cleanOtp);
      setShowEmailChange(false);
      setNewEmailInput('');
      setEmailChangeOtp('');
      setEmailChangeCodeSent(false);
      setEmailChangeMsg(res.message);
      await Promise.all([refreshMemberships(), refetchProfile()]);
    } catch (err: any) {
      const msg =
        err?.response?.data?.detail ||
        err?.message ||
        'Could not verify email change code.';
      setEmailChangeError(String(msg));
    } finally {
      setIsUpdatingEmail(false);
    }
  };

  const handleChangePassword = async () => {
    setPasswordSuccess(null);
    setPasswordError(null);

    if (!currentPassword) {
      setPasswordError('Please enter your current password.');
      return;
    }
    if (newPassword.length < 8) {
      setPasswordError('New password must be at least 8 characters long.');
      return;
    }
    if (!/[a-zA-Z]/.test(newPassword) || !/[0-9]/.test(newPassword)) {
      setPasswordError('New password must contain at least one letter and one number.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError('New password and confirmation do not match.');
      return;
    }
    if (currentPassword === newPassword) {
      setPasswordError('New password must be different from your current password.');
      return;
    }

    setIsChangingPassword(true);
    try {
      const res = await authApi.changePassword(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      const msg = res?.message || 'Password updated successfully.';
      setPasswordSuccess(msg);
      Alert.alert('Success', msg);
    } catch (err: any) {
      const msg =
        err?.response?.data?.detail ||
        err?.message ||
        'Could not update password. Please check your current password.';
      setPasswordError(String(msg));
    } finally {
      setIsChangingPassword(false);
    }
  };

  return (
    <Screen safeArea edges={['left', 'right']}>
      <AppHeader
        title="Account & Security"
        showBack={true}
        showMenu={false}
        fallbackRoute={isClub ? '/club-portal/profile' : '/player/profile'}
      />

      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: getBottomNavPadding(insets.bottom) + 28 },
        ]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing || isProfileLoading}
            onRefresh={onRefresh}
            tintColor={Colors.brand.primary}
          />
        }
      >
        <View style={styles.innerContainer}>
          {/* ─── 1. ACCOUNT IDENTITY & VERIFICATION ─── */}
          <Card style={styles.card}>
            <View style={styles.cardHeaderGroup}>
              <View style={styles.cardIconBox}>
                <User size={18} color={Colors.brand.primary} strokeWidth={2} />
              </View>
              <View style={styles.cardTitleCol}>
                <AppText style={styles.cardTitle}>Account Verification</AppText>
                <AppText style={styles.cardSubtitle}>
                  Sign-in credentials, contact verification, and role
                </AppText>
              </View>
            </View>

            <View style={styles.divider} />

            {/* Email Address */}
            <View style={styles.infoRow}>
              <View style={styles.infoTextCol}>
                <AppText style={styles.infoLabel}>Email Address</AppText>
                <AppText style={styles.infoValue}>{user?.email || '—'}</AppText>
              </View>
              <View style={styles.badgeActionCol}>
                {isEmailVerified ? (
                  <Badge label="Verified" variant="success" size="sm" noUppercase />
                ) : (
                  <Button
                    label="Verify Email"
                    variant="outline"
                    size="xs"
                    disabled={isVerifying}
                    onPress={() => handleSendVerification('email')}
                  />
                )}
              </View>
            </View>

            {/* Optional Phone Row */}
            {phoneDisplay ? (
              <>
                <View style={styles.rowDivider} />
                <View style={styles.infoRow}>
                  <View style={styles.infoTextCol}>
                    <AppText style={styles.infoLabel}>Mobile Number</AppText>
                    <AppText style={styles.infoValue}>{phoneDisplay}</AppText>
                  </View>
                  <View style={styles.badgeActionCol}>
                    {isPhoneVerified ? (
                      <Badge label="Verified" variant="success" size="sm" noUppercase />
                    ) : (
                      <Button
                        label="Verify Mobile"
                        variant="outline"
                        size="xs"
                        disabled={isVerifying}
                        onPress={() => handleSendVerification('sms')}
                      />
                    )}
                  </View>
                </View>
              </>
            ) : null}

            {/* Inline Contact OTP Verification Box */}
            {verifyChannel ? (
              <View style={styles.inlinePanel}>
                <AppText style={styles.inlinePanelTitle}>
                  Verify {verifyChannel === 'email' ? 'Email Address' : 'Mobile Number'}
                </AppText>
                {verifyInfo ? <AppText style={styles.inlinePanelInfo}>{verifyInfo}</AppText> : null}
                {verifyError ? <AppText style={styles.errorText}>{verifyError}</AppText> : null}
                <View style={styles.otpRow}>
                  <TextInput
                    style={[styles.otpInput, WEB_INPUT_RESET]}
                    value={verifyOtp}
                    onChangeText={setVerifyOtp}
                    placeholder="Enter 6-digit code"
                    placeholderTextColor={Colors.text.tertiary}
                    keyboardType="number-pad"
                    maxLength={12}
                  />
                  <Button
                    label="Confirm"
                    variant="primary"
                    size="sm"
                    loading={isVerifying}
                    disabled={isVerifying || verifyOtp.trim().length < 4}
                    onPress={handleConfirmVerification}
                  />
                </View>
                <TouchableOpacity
                  onPress={() => {
                    setVerifyChannel(null);
                    setVerifyOtp('');
                    setVerifyError(null);
                  }}
                  style={styles.cancelInlineBtn}
                >
                  <AppText style={styles.cancelInlineText}>Cancel verification</AppText>
                </TouchableOpacity>
              </View>
            ) : verifyInfo || verifyError ? (
              <View style={[styles.statusNotice, verifyError ? styles.errorBanner : styles.successBanner]}>
                {verifyError ? (
                  <AlertCircle size={15} color={Colors.status.error} />
                ) : (
                  <CheckCircle2 size={15} color={Colors.status.success} />
                )}
                <AppText style={verifyError ? styles.errorBannerText : styles.successBannerText}>
                  {verifyError || verifyInfo}
                </AppText>
              </View>
            ) : null}

            <View style={styles.rowDivider} />

            {/* Assigned Role */}
            <View style={styles.infoRow}>
              <View style={styles.infoTextCol}>
                <AppText style={styles.infoLabel}>Account Role</AppText>
                <AppText style={styles.infoSubtle}>
                  {isClub ? 'Active club access level' : 'Portal access role'}
                </AppText>
              </View>
              <Badge
                label={roleLabel}
                variant={isClub ? 'info' : 'default'}
                size="sm"
                noUppercase
              />
            </View>

            <View style={styles.rowDivider} />

            {/* Change Email Toggle */}
            <TouchableOpacity
              style={styles.actionRow}
              onPress={() => {
                setShowEmailChange((prev) => !prev);
                setEmailChangeError(null);
              }}
              activeOpacity={0.75}
              accessibilityRole="button"
              accessibilityLabel="Change Email Address"
            >
              <View style={styles.actionRowLeft}>
                <Mail size={16} color={Colors.text.primary} strokeWidth={1.9} />
                <View style={styles.actionRowTextCol}>
                  <AppText style={styles.actionRowTitle}>Update Email Address</AppText>
                  <AppText style={styles.actionRowSub}>
                    Verify a new email before switching your sign-in address
                  </AppText>
                </View>
              </View>
              <ChevronRight size={16} color={Colors.text.tertiary} strokeWidth={2} />
            </TouchableOpacity>

            {showEmailChange ? (
              <View style={styles.inlinePanel}>
                {emailChangeMsg ? (
                  <AppText style={styles.inlinePanelInfo}>{emailChangeMsg}</AppText>
                ) : null}
                {emailChangeError ? (
                  <AppText style={styles.errorText}>{emailChangeError}</AppText>
                ) : null}
                <View style={styles.fieldGroup}>
                  <AppText style={styles.inputLabel}>New Email Address</AppText>
                  <View style={styles.inputBox}>
                    <TextInput
                      style={[styles.textInput, WEB_INPUT_RESET]}
                      value={newEmailInput}
                      onChangeText={setNewEmailInput}
                      placeholder="name@example.com"
                      placeholderTextColor={Colors.text.tertiary}
                      keyboardType="email-address"
                      autoCapitalize="none"
                      editable={!emailChangeCodeSent && !isUpdatingEmail}
                    />
                  </View>
                </View>

                {!emailChangeCodeSent ? (
                  <View style={styles.inlineBtnRow}>
                    <Button
                      label="Send Verification Code"
                      variant="primary"
                      size="sm"
                      loading={isUpdatingEmail}
                      onPress={handleRequestEmailChange}
                    />
                  </View>
                ) : (
                  <>
                    <View style={styles.fieldGroup}>
                      <AppText style={styles.inputLabel}>Verification Code</AppText>
                      <View style={styles.inputBox}>
                        <TextInput
                          style={[styles.textInput, WEB_INPUT_RESET]}
                          value={emailChangeOtp}
                          onChangeText={setEmailChangeOtp}
                          placeholder="Enter 6-digit code"
                          placeholderTextColor={Colors.text.tertiary}
                          keyboardType="number-pad"
                        />
                      </View>
                    </View>
                    <View style={styles.inlineBtnRow}>
                      <Button
                        label="Cancel"
                        variant="outline"
                        size="sm"
                        onPress={() => {
                          setEmailChangeCodeSent(false);
                          setEmailChangeOtp('');
                          setEmailChangeError(null);
                        }}
                      />
                      <Button
                        label="Confirm New Email"
                        variant="primary"
                        size="sm"
                        loading={isUpdatingEmail}
                        onPress={handleConfirmEmailChange}
                      />
                    </View>
                  </>
                )}
              </View>
            ) : emailChangeMsg && !showEmailChange ? (
              <View style={styles.successBanner}>
                <CheckCircle2 size={15} color={Colors.status.success} />
                <AppText style={styles.successBannerText}>{emailChangeMsg}</AppText>
              </View>
            ) : null}
          </Card>

          {/* ─── 2. PASSWORD & RECOVERY ─── */}
          <Card style={styles.card}>
            <View style={styles.cardHeaderGroup}>
              <View style={styles.cardIconBox}>
                <KeyRound size={18} color={Colors.brand.primary} strokeWidth={2} />
              </View>
              <View style={styles.cardTitleCol}>
                <AppText style={styles.cardTitle}>Password & Recovery</AppText>
                <AppText style={styles.cardSubtitle}>
                  Update your password or recover access via email/SMS code
                </AppText>
              </View>
            </View>

            <View style={styles.divider} />

            {passwordSuccess ? (
              <View style={styles.successBanner}>
                <CheckCircle2 size={15} color={Colors.status.success} />
                <AppText style={styles.successBannerText}>{passwordSuccess}</AppText>
              </View>
            ) : null}

            {passwordError ? (
              <View style={styles.errorBanner}>
                <AlertCircle size={15} color={Colors.status.error} />
                <AppText style={styles.errorBannerText}>{passwordError}</AppText>
              </View>
            ) : null}

            <View style={styles.fieldGroup}>
              <AppText style={styles.inputLabel}>Current Password</AppText>
              <View style={styles.inputBox}>
                <TextInput
                  style={[styles.textInput, WEB_INPUT_RESET]}
                  value={currentPassword}
                  onChangeText={setCurrentPassword}
                  placeholder="Enter current password"
                  placeholderTextColor={Colors.text.tertiary}
                  secureTextEntry={!showCurrentPassword}
                  autoCapitalize="none"
                />
                <TouchableOpacity
                  style={styles.eyeBtn}
                  onPress={() => setShowCurrentPassword((p) => !p)}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel="Toggle current password visibility"
                >
                  {showCurrentPassword ? (
                    <EyeOff size={17} color={Colors.text.secondary} />
                  ) : (
                    <Eye size={17} color={Colors.text.secondary} />
                  )}
                </TouchableOpacity>
              </View>
            </View>

            <View style={styles.fieldGroup}>
              <AppText style={styles.inputLabel}>New Password</AppText>
              <View style={styles.inputBox}>
                <TextInput
                  style={[styles.textInput, WEB_INPUT_RESET]}
                  value={newPassword}
                  onChangeText={setNewPassword}
                  placeholder="Min. 8 chars (letters and numbers)"
                  placeholderTextColor={Colors.text.tertiary}
                  secureTextEntry={!showNewPassword}
                  autoCapitalize="none"
                />
                <TouchableOpacity
                  style={styles.eyeBtn}
                  onPress={() => setShowNewPassword((p) => !p)}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel="Toggle new password visibility"
                >
                  {showNewPassword ? (
                    <EyeOff size={17} color={Colors.text.secondary} />
                  ) : (
                    <Eye size={17} color={Colors.text.secondary} />
                  )}
                </TouchableOpacity>
              </View>
            </View>

            <View style={styles.fieldGroup}>
              <AppText style={styles.inputLabel}>Confirm New Password</AppText>
              <View style={styles.inputBox}>
                <TextInput
                  style={[styles.textInput, WEB_INPUT_RESET]}
                  value={confirmPassword}
                  onChangeText={setConfirmPassword}
                  placeholder="Re-enter new password"
                  placeholderTextColor={Colors.text.tertiary}
                  secureTextEntry={!showConfirmPassword}
                  autoCapitalize="none"
                />
                <TouchableOpacity
                  style={styles.eyeBtn}
                  onPress={() => setShowConfirmPassword((p) => !p)}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel="Toggle confirm password visibility"
                >
                  {showConfirmPassword ? (
                    <EyeOff size={17} color={Colors.text.secondary} />
                  ) : (
                    <Eye size={17} color={Colors.text.secondary} />
                  )}
                </TouchableOpacity>
              </View>
            </View>

            <Button
              label="Update Password"
              variant="primary"
              loading={isChangingPassword}
              onPress={handleChangePassword}
              style={styles.primaryActionBtn}
            />

            <View style={styles.rowDivider} />

            <TouchableOpacity
              style={styles.actionRow}
              onPress={() => router.push('/(auth)/forgot-password' as any)}
              activeOpacity={0.75}
              accessibilityRole="button"
              accessibilityLabel="Forgot Password Recovery"
            >
              <View style={styles.actionRowLeft}>
                <KeyRound size={16} color={Colors.brand.primary} strokeWidth={1.9} />
                <View style={styles.actionRowTextCol}>
                  <AppText style={styles.actionRowTitle}>Reset Password via Code</AppText>
                  <AppText style={styles.actionRowSub}>
                    Forgot your current password? Send a one-time recovery code
                  </AppText>
                </View>
              </View>
              <ChevronRight size={16} color={Colors.text.tertiary} strokeWidth={2} />
            </TouchableOpacity>
          </Card>

          {/* ─── 3. SESSION PROTECTION ─── */}
          <Card style={styles.card}>
            <View style={styles.cardHeaderGroup}>
              <View style={styles.cardIconBox}>
                <ShieldCheck size={18} color={Colors.brand.primary} strokeWidth={2} />
              </View>
              <View style={styles.cardTitleCol}>
                <AppText style={styles.cardTitle}>Active Session</AppText>
                <AppText style={styles.cardSubtitle}>
                  Authenticated device status and account assistance
                </AppText>
              </View>
            </View>

            <View style={styles.divider} />

            <View style={styles.sessionRow}>
              <View style={styles.sessionDot} />
              <View style={styles.sessionTextCol}>
                <AppText style={styles.sessionTitle}>Current Device Session</AppText>
                <AppText style={styles.sessionSubtitle}>
                  {Platform.OS === 'web' ? 'Web Browser' : 'Mobile Application'} • Signed in
                </AppText>
              </View>
              <Badge label="Active" variant="success" size="sm" noUppercase />
            </View>

            <View style={styles.rowDivider} />

            <AppText style={styles.footnoteText}>
              To request account closure or data export, submit a ticket through Help & Support.
            </AppText>
          </Card>
        </View>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  scrollContent: {
    paddingHorizontal: Spacing[4],
    paddingTop: Spacing[3.5],
  },
  innerContainer: {
    width: '100%',
    maxWidth: CONTENT_MAX_WIDTH,
    alignSelf: 'center',
    gap: 14,
  },
  card: {
    backgroundColor: Colors.surface.default,
    borderRadius: Radius.xl,
    padding: Spacing[4],
    borderWidth: 1,
    borderColor: Colors.surface.border,
    ...Shadows.sm,
  },
  cardHeaderGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  cardIconBox: {
    width: 36,
    height: 36,
    borderRadius: Radius.md,
    backgroundColor: Colors.brand.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  cardTitleCol: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  cardTitle: {
    fontSize: 15.5,
    fontWeight: '600',
    color: Colors.text.primary,
  },
  cardSubtitle: {
    fontSize: 12.5,
    fontWeight: '400',
    color: Colors.text.secondary,
    lineHeight: 17,
  },
  divider: {
    height: 1,
    backgroundColor: Colors.surface.borderLight,
    marginVertical: 12,
  },
  rowDivider: {
    height: 1,
    backgroundColor: Colors.surface.borderLight,
    marginVertical: 10,
  },
  infoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 10,
    paddingVertical: 4,
  },
  infoTextCol: {
    flex: 1,
    minWidth: 160,
    gap: 2,
  },
  infoLabel: {
    fontSize: 12.5,
    fontWeight: '500',
    color: Colors.text.secondary,
  },
  infoValue: {
    fontSize: 14,
    fontWeight: '500',
    color: Colors.text.primary,
  },
  infoSubtle: {
    fontSize: 12,
    color: Colors.text.tertiary,
  },
  badgeActionCol: {
    flexShrink: 0,
  },
  inlinePanel: {
    marginTop: 10,
    padding: 12,
    borderRadius: Radius.lg,
    backgroundColor: '#F7FBF8',
    borderWidth: 1,
    borderColor: Colors.surface.border,
    gap: 10,
  },
  inlinePanelTitle: {
    fontSize: 13.5,
    fontWeight: '600',
    color: Colors.text.primary,
  },
  inlinePanelInfo: {
    fontSize: 12.5,
    color: Colors.text.secondary,
    lineHeight: 18,
  },
  otpRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  otpInput: {
    flex: 1,
    height: 40,
    backgroundColor: Colors.surface.default,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    borderRadius: Radius.md,
    paddingHorizontal: 12,
    fontSize: 14,
    color: Colors.text.primary,
  },
  cancelInlineBtn: {
    alignSelf: 'flex-start',
  },
  cancelInlineText: {
    fontSize: 12.5,
    fontWeight: '500',
    color: Colors.brand.primary,
  },
  inlineBtnRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 8,
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingVertical: 4,
  },
  actionRowLeft: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  actionRowTextCol: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  actionRowTitle: {
    fontSize: 14,
    fontWeight: '500',
    color: Colors.text.primary,
  },
  actionRowSub: {
    fontSize: 12,
    fontWeight: '400',
    color: Colors.text.secondary,
    lineHeight: 17,
  },
  fieldGroup: {
    gap: 5,
    marginBottom: 10,
  },
  inputLabel: {
    fontSize: 13,
    fontWeight: '500',
    color: Colors.text.primary,
  },
  inputBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.surface.default,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    borderRadius: Radius.md,
    paddingHorizontal: 12,
    height: 44,
  },
  textInput: {
    flex: 1,
    fontSize: 14,
    color: Colors.text.primary,
    paddingVertical: 0,
  },
  eyeBtn: {
    padding: 4,
    marginLeft: 6,
  },
  primaryActionBtn: {
    marginTop: 4,
    marginBottom: 4,
  },
  statusNotice: {
    marginTop: 8,
  },
  successBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: Colors.status.successBg,
    borderWidth: 1,
    borderColor: '#CBE7D5',
    borderRadius: Radius.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 10,
  },
  successBannerText: {
    flex: 1,
    fontSize: 12.5,
    fontWeight: '500',
    color: Colors.brand.primaryDark,
    lineHeight: 18,
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: Colors.status.errorBg,
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: Radius.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 10,
  },
  errorBannerText: {
    flex: 1,
    fontSize: 12.5,
    fontWeight: '500',
    color: Colors.status.error,
    lineHeight: 18,
  },
  errorText: {
    fontSize: 12.5,
    color: Colors.status.error,
    fontWeight: '500',
  },
  sessionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 4,
  },
  sessionDot: {
    width: 9,
    height: 9,
    borderRadius: 4.5,
    backgroundColor: Colors.status.success,
    flexShrink: 0,
  },
  sessionTextCol: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  sessionTitle: {
    fontSize: 14,
    fontWeight: '500',
    color: Colors.text.primary,
  },
  sessionSubtitle: {
    fontSize: 12,
    fontWeight: '400',
    color: Colors.text.secondary,
  },
  footnoteText: {
    fontSize: 12,
    fontWeight: '400',
    color: Colors.text.secondary,
    lineHeight: 18,
  },
});
