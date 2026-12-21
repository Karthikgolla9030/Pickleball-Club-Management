/**
 * Reset Password Screen
 *
 * Fixed:
 * - Added KeyboardAvoidingView + ScrollView
 * - Consistent card layout matching forgot-password
 * - Proper padding and back navigation
 */

import { useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Screen, AppText, Button, Card, Input } from '@/components';
import { authApi } from '@/services/api';
import { Spacing } from '@/theme';

export default function ResetPasswordScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ identifier?: string }>();
  const [identifier, setIdentifier] = useState(
    Array.isArray(params.identifier) ? params.identifier[0] : params.identifier || ''
  );
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleReset = async () => {
    setError('');
    if (!identifier.trim()) {
      setError('Email or mobile number is required.');
      return;
    }
    if (!code.trim() || code.trim().length < 6) {
      setError('Please enter your 6-digit verification code.');
      return;
    }
    if (!password || password.length < 8 || !/[a-zA-Z]/.test(password) || !/[0-9]/.test(password)) {
      setError('Password must be at least 8 characters and include a letter and a number.');
      return;
    }
    if (password !== confirm) {
      setError('Passwords do not match.');
      return;
    }
    setIsSubmitting(true);
    try {
      await authApi.resetPassword(identifier.trim(), code.trim(), password);
      router.replace('/(auth)/login');
    } catch (err: any) {
      setError(err?.response?.data?.detail || err?.message || 'Password reset failed.');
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
          <View style={styles.contentContainer}>
            <View style={styles.header}>
              <AppText variant="heading2">Reset Password</AppText>
              <AppText variant="body" color="secondary" center style={styles.subtitle}>
                Enter your 6-digit verification code and choose a new password.
              </AppText>
            </View>

            <Card style={styles.card}>
              <Input
                label="Email or Mobile"
                value={identifier}
                onChangeText={setIdentifier}
                placeholder="you@example.com or +14155550132"
                autoCapitalize="none"
              />
              <Input
                label="Verification Code"
                value={code}
                onChangeText={setCode}
                placeholder="6-digit OTP"
                keyboardType="number-pad"
                maxLength={12}
              />
              <Input
                testID="reset-password-new"
                label="New Password"
                value={password}
                onChangeText={setPassword}
                placeholder="At least 8 chars (letter + number)"
                secureTextEntry
                showPasswordToggle
                autoComplete="new-password"
                textContentType="newPassword"
              />
              <Input
                testID="reset-password-confirm"
                label="Confirm Password"
                value={confirm}
                onChangeText={setConfirm}
                placeholder="Repeat your password"
                secureTextEntry
                showPasswordToggle
                autoComplete="new-password"
                textContentType="newPassword"
                error={error}
              />
              <Button
                label={isSubmitting ? 'Resetting...' : 'Set New Password'}
                onPress={handleReset}
                loading={isSubmitting}
                disabled={isSubmitting}
              />
              <Button
                label="Back to Sign In"
                onPress={() => router.replace('/(auth)/login')}
                variant="ghost"
              />
            </Card>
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
    justifyContent: 'center',
  },
  contentContainer: {
    gap: Spacing[5],
  },
  header: {
    alignItems: 'center',
    gap: Spacing[1],
  },
  subtitle: {
    maxWidth: 280,
    marginTop: Spacing[1],
  },
  card: {
    gap: Spacing[3],
  },
});
