/**
 * Forgot Password Screen
 *
 * Fixed:
 * - Added KeyboardAvoidingView + ScrollView for keyboard handling
 * - Added proper back navigation header
 * - Content properly centered with safe minimum padding
 */

import { useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { Screen, AppText, Button, Card, Input } from '@/components';
import { authApi } from '@/services/api';
import { Colors, Spacing } from '@/theme';

export default function ForgotPasswordScreen() {
  const router = useRouter();
  const [identifier, setIdentifier] = useState('');
  const [sent, setSent] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const handleRequestReset = async () => {
    const clean = identifier.trim();
    if (!clean) return;
    setErrorMsg('');
    setIsSubmitting(true);
    try {
      await authApi.forgotPassword(clean);
      setSent(true);
    } catch (err: any) {
      setErrorMsg(err?.response?.data?.detail || err?.message || 'Could not process request. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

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
          {/* Back navigation */}
          <TouchableOpacity
            style={styles.backButton}
            onPress={() => router.back()}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            accessibilityRole="button"
            accessibilityLabel="Go back"
          >
            <AppText variant="body" color="brand">← Back to Sign In</AppText>
          </TouchableOpacity>

          <View style={styles.contentContainer}>
            <View style={styles.header}>
              <View style={styles.logoMark}>
                <AppText variant="heading3" style={styles.logoText}>🔑</AppText>
              </View>
              <AppText variant="heading2">Reset Password</AppText>
              <AppText variant="body" color="secondary" center style={styles.subtitle}>
                Enter your email and we'll send you a reset link.
              </AppText>
            </View>

            {sent ? (
              <Card style={styles.successCard}>
                <AppText variant="heading3" center>📬 Check Your Messages</AppText>
                <AppText variant="body" color="secondary" center style={styles.sentText}>
                  If an active account matches {identifier.trim()}, a 6-digit verification code has been sent.
                </AppText>
                <Button
                  label="Enter Verification Code"
                  onPress={() =>
                    router.push({
                      pathname: '/(auth)/reset-password',
                      params: { identifier: identifier.trim() },
                    } as any)
                  }
                  variant="primary"
                />
                <Button
                  label="Back to Sign In"
                  onPress={() => router.replace('/(auth)/login')}
                  variant="ghost"
                />
              </Card>
            ) : (
              <Card style={styles.card}>
                <Input
                  label="Email or E.164 Mobile"
                  value={identifier}
                  onChangeText={setIdentifier}
                  placeholder="you@example.com or +14155550132"
                  keyboardType="email-address"
                  autoCapitalize="none"
                  autoComplete="email"
                  error={errorMsg}
                />
                <Button
                  label={isSubmitting ? 'Sending...' : 'Send Verification Code'}
                  onPress={handleRequestReset}
                  loading={isSubmitting}
                  disabled={!identifier.trim() || isSubmitting}
                />
                <Button
                  label="Cancel"
                  onPress={() => router.back()}
                  variant="ghost"
                />
              </Card>
            )}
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
    paddingHorizontal: Spacing[4],
    paddingVertical: Spacing[6],
  },
  backButton: {
    alignSelf: 'flex-start',
    paddingVertical: Spacing[2],
    marginBottom: Spacing[4],
  },
  contentContainer: {
    flex: 1,
    justifyContent: 'center',
    gap: Spacing[5],
  },
  header: {
    alignItems: 'center',
    gap: Spacing[2],
  },
  logoMark: {
    width: 64,
    height: 64,
    borderRadius: 16,
    backgroundColor: Colors.surface.elevated,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: Spacing[2],
  },
  logoText: {
    fontSize: 28,
  },
  subtitle: {
    maxWidth: 280,
    marginTop: Spacing[1],
  },
  card: {
    gap: Spacing[3],
  },
  successCard: {
    gap: Spacing[4],
    alignItems: 'center',
  },
  sentText: {
    maxWidth: 280,
    textAlign: 'center',
  },
});
