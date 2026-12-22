/**
 * Pickleball — Dedicated Platform Owner Login Screen
 *
 * Clean, minimal, mobile-first administrative entry point:
 * - Strictly for authorized platform owners
 * - Authenticates via POST /api/v1/auth/platform/login
 * - Rejects any non-platform owner account with HTTP 403
 * - Preserves all validation, redirect handling, session isolation, and error states
 */

import React, { useRef, useState } from 'react';
import {
  Image,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { Href, useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ArrowLeft, Lock, Mail, ShieldAlert, ShieldCheck } from 'lucide-react-native';

import { AppText, Input, PlatformButton, Screen } from '@/components';
import { useAuth } from '@/hooks';
import { isRedirectAllowedForRole } from '@/utils';
import { Radius } from '@/theme';

export default function PlatformLoginScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ redirect?: string }>();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const isCompactMobile = width < 380;

  const {
    loginPlatform,
    isLoading,
    isAuthenticated,
    isPlatformAdmin,
    error,
    clearError,
  } = useAuth();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [emailError, setEmailError] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const passwordInputRef = useRef<TextInput | null>(null);

  React.useEffect(() => {
    if (isAuthenticated && isPlatformAdmin && !isLoading) {
      const redirectParam = Array.isArray(params.redirect)
        ? params.redirect[0]
        : params.redirect;
      if (
        redirectParam &&
        isRedirectAllowedForRole(redirectParam, {
          isPlatformAdmin: true,
          hasClubStaff: false,
        })
      ) {
        router.replace(redirectParam as Href);
      } else {
        router.replace('/platform' as Href);
      }
    }
  }, [isAuthenticated, isPlatformAdmin, isLoading, params.redirect, router]);

  const validate = (): boolean => {
    let valid = true;
    setEmailError('');
    setPasswordError('');

    if (!email.trim()) {
      setEmailError('Platform email is required');
      valid = false;
    } else if (!email.includes('@')) {
      setEmailError('Enter a valid email address');
      valid = false;
    }

    if (!password) {
      setPasswordError('Password is required');
      valid = false;
    }

    return valid;
  };

  const handleLogin = async () => {
    if (isLoading) return;
    if (!validate()) return;
    try {
      await loginPlatform(email.trim(), password);
      const redirectParam = Array.isArray(params.redirect)
        ? params.redirect[0]
        : params.redirect;
      if (
        redirectParam &&
        isRedirectAllowedForRole(redirectParam, {
          isPlatformAdmin: true,
          hasClubStaff: false,
        })
      ) {
        router.replace(redirectParam as Href);
      } else {
        router.replace('/platform' as Href);
      }
    } catch {
      // error is handled by store and displayed inline
    }
  };

  const handleBackToMainSignIn = () => {
    if (
      Platform.OS === 'web' &&
      typeof document !== 'undefined' &&
      document.activeElement instanceof HTMLElement
    ) {
      document.activeElement.blur();
    }
    router.replace('/(auth)/login');
  };

  return (
    <Screen style={styles.screen}>
      <KeyboardAvoidingView
        style={styles.keyboardAvoid}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          contentContainerStyle={[
            styles.scrollContent,
            {
              paddingTop: Math.max(insets.top, 20) + 12,
              paddingBottom: Math.max(insets.bottom, 20) + 16,
              paddingHorizontal: isCompactMobile ? 16 : 22,
            },
          ]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* Brand Section */}
          <View style={styles.brandSection}>
            <Image
              source={require('../../assets/pickleball_logo_transparent.png')}
              style={styles.logo}
              resizeMode="contain"
              accessibilityLabel="Pickleball"
            />

            <View style={styles.portalBadge}>
              <ShieldCheck size={14} color="#15803D" strokeWidth={2.2} />
              <AppText style={styles.portalBadgeText}>PLATFORM PORTAL</AppText>
            </View>

            <AppText style={[styles.pageTitle, isCompactMobile && styles.pageTitleCompact]}>
              Platform Administration
            </AppText>
          </View>

          {/* Login Card */}
          <View style={[styles.card, isCompactMobile && styles.cardCompact]}>
            <AppText style={styles.cardHeading}>Sign In</AppText>

            <View style={styles.form}>
              {/* Admin Email */}
              <View style={styles.fieldGroup}>
                <View style={styles.fieldLabelRow}>
                  <Mail size={15} color="#1E3A34" strokeWidth={2} />
                  <AppText style={styles.fieldLabel}>Admin Email</AppText>
                </View>
                <Input
                  testID="platform-login-email"
                  value={email}
                  onChangeText={(val) => {
                    setEmail(val);
                    if (emailError) setEmailError('');
                    if (error) clearError();
                  }}
                  placeholder="admin@pickleball.com"
                  keyboardType="email-address"
                  autoCapitalize="none"
                  autoComplete="email"
                  textContentType="emailAddress"
                  returnKeyType="next"
                  onSubmitEditing={() => passwordInputRef.current?.focus()}
                  error={emailError}
                />
              </View>

              {/* Password */}
              <View style={styles.fieldGroup}>
                <View style={styles.fieldLabelRow}>
                  <Lock size={15} color="#1E3A34" strokeWidth={2} />
                  <AppText style={styles.fieldLabel}>Password</AppText>
                </View>
                <Input
                  ref={passwordInputRef}
                  testID="platform-login-password"
                  value={password}
                  onChangeText={(val) => {
                    setPassword(val);
                    if (passwordError) setPasswordError('');
                    if (error) clearError();
                  }}
                  placeholder="••••••••••••"
                  secureTextEntry
                  showPasswordToggle
                  autoComplete="password"
                  textContentType="password"
                  returnKeyType="go"
                  onSubmitEditing={handleLogin}
                  error={passwordError}
                />
              </View>

              {error ? (
                <View style={styles.errorBox}>
                  <ShieldAlert size={16} color="#DC2626" style={styles.errorIcon} />
                  <AppText variant="bodySmall" color="error" style={styles.errorText}>
                    {error}
                  </AppText>
                </View>
              ) : null}

              <PlatformButton
                testID="platform-login-submit"
                size="lg"
                label="Sign In as Platform Owner"
                onPress={handleLogin}
                loading={isLoading}
                disabled={isLoading}
                fullWidth
                style={styles.submitBtn}
              />
            </View>
          </View>

          {/* Back Navigation */}
          <TouchableOpacity
            onPress={handleBackToMainSignIn}
            style={styles.returnLink}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityLabel="Back to Club Management & Player Sign In"
          >
            <ArrowLeft size={16} color="#15803D" strokeWidth={2.1} />
            <AppText style={styles.returnText}>
              Back to Club Management &amp; Player Sign In
            </AppText>
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: '#F7FAF8',
  },
  keyboardAvoid: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandSection: {
    alignItems: 'center',
    width: '100%',
    maxWidth: 410,
    marginBottom: 22,
  },
  logo: {
    width: 150,
    height: 48,
    marginBottom: 14,
  },
  portalBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 13,
    paddingVertical: 5.5,
    borderRadius: Radius.full,
    backgroundColor: '#EAF6EF',
    borderWidth: 1,
    borderColor: '#CBEAD6',
    marginBottom: 14,
  },
  portalBadgeText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: '#15803D',
    letterSpacing: 0.5,
  },
  pageTitle: {
    fontSize: 24,
    fontWeight: '600',
    color: '#0E3B2E',
    textAlign: 'center',
    letterSpacing: -0.2,
  },
  pageTitleCompact: {
    fontSize: 22,
  },
  card: {
    width: '100%',
    maxWidth: 410,
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#E5ECE8',
    paddingHorizontal: 24,
    paddingVertical: 24,
    ...Platform.select({
      web: { boxShadow: '0 8px 24px rgba(15, 46, 40, 0.05)' },
      default: {
        shadowColor: '#0F2E28',
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.05,
        shadowRadius: 12,
        elevation: 2,
      },
    }),
  },
  cardCompact: {
    paddingHorizontal: 18,
    paddingVertical: 20,
  },
  cardHeading: {
    fontSize: 20,
    fontWeight: '600',
    color: '#0E3B2E',
    marginBottom: 18,
  },
  form: {
    gap: 16,
  },
  fieldGroup: {
    gap: 7,
  },
  fieldLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  fieldLabel: {
    fontSize: 14,
    fontWeight: '500',
    color: '#0F2E28',
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: Radius.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  errorIcon: {
    marginRight: 8,
  },
  errorText: {
    flex: 1,
    lineHeight: 18,
  },
  submitBtn: {
    marginTop: 4,
    borderRadius: 12,
    height: 48,
  },
  returnLink: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    marginTop: 22,
    paddingVertical: 8,
    paddingHorizontal: 12,
  },
  returnText: {
    fontSize: 14,
    fontWeight: '500',
    color: '#15803D',
  },
});
