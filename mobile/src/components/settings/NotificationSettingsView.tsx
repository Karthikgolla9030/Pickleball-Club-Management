/**
 * NotificationSettingsView — Dedicated Notification Preferences screen shared
 * across Player Side and Club Side.
 *
 * Persists changes directly via `/api/v1/notifications/preferences` using
 * `useNotificationPreferences` and `useUpdateNotificationPreferences`, with
 * loading, error/retry, optimistic toggle rollback, and pull-to-refresh.
 */

import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Switch,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AlertCircle, Bell, RefreshCw } from 'lucide-react-native';

import {
  AppHeader,
  AppText,
  Button,
  Card,
  Screen,
} from '@/components';
import {
  useNotificationPreferences,
  useUpdateNotificationPreferences,
} from '@/hooks';
import { Colors, Radius, Shadows, Spacing, getBottomNavPadding } from '@/theme';

export interface NotificationSettingsViewProps {
  mode: 'player' | 'club';
}

type PreferenceKey =
  | 'booking_notifications'
  | 'payment_notifications'
  | 'membership_notifications'
  | 'tournament_notifications'
  | 'event_notifications'
  | 'administrative_notifications';

const CONTENT_MAX_WIDTH = 680;

export function NotificationSettingsView({ mode }: NotificationSettingsViewProps) {
  const insets = useSafeAreaInsets();
  const isClub = mode === 'club';

  const {
    data: notifPrefs,
    isLoading,
    isError,
    error,
    refetch,
  } = useNotificationPreferences();
  const updateNotifsMutation = useUpdateNotificationPreferences();

  const [refreshing, setRefreshing] = useState(false);
  const [localNotifs, setLocalNotifs] = useState<Partial<Record<PreferenceKey, boolean>>>({});
  const [saveError, setSaveError] = useState<string | null>(null);

  const notificationSettings = useMemo<Record<PreferenceKey, boolean>>(
    () => ({
      booking_notifications:
        localNotifs.booking_notifications ?? notifPrefs?.booking_notifications ?? true,
      payment_notifications:
        localNotifs.payment_notifications ?? notifPrefs?.payment_notifications ?? true,
      membership_notifications:
        localNotifs.membership_notifications ?? notifPrefs?.membership_notifications ?? true,
      tournament_notifications:
        localNotifs.tournament_notifications ?? notifPrefs?.tournament_notifications ?? true,
      event_notifications:
        localNotifs.event_notifications ?? notifPrefs?.event_notifications ?? true,
      administrative_notifications:
        localNotifs.administrative_notifications ??
        notifPrefs?.administrative_notifications ??
        true,
    }),
    [localNotifs, notifPrefs]
  );

  const preferenceRows = useMemo<
    { key: PreferenceKey; title: string; subtitle: string }[]
  >(
    () =>
      isClub
        ? [
            {
              key: 'booking_notifications',
              title: 'Court Bookings',
              subtitle: 'Alerts for new, modified, or cancelled court reservations',
            },
            {
              key: 'payment_notifications',
              title: 'Payments & Financials',
              subtitle: 'Receipts, settlement notices, and refund updates',
            },
            {
              key: 'membership_notifications',
              title: 'Memberships & Applications',
              subtitle: 'New player membership requests and subscription renewals',
            },
            {
              key: 'tournament_notifications',
              title: 'Tournaments & Leagues',
              subtitle: 'Bracket releases, match schedule changes, and registrations',
            },
            {
              key: 'event_notifications',
              title: 'Events & Lessons',
              subtitle: 'Social events, clinics, and coaching session updates',
            },
            {
              key: 'administrative_notifications',
              title: 'Staff & Administrative',
              subtitle: 'Staff permissions, facility policies, and important notices',
            },
          ]
        : [
            {
              key: 'booking_notifications',
              title: 'Court Bookings',
              subtitle: 'Reservation confirmations, schedule updates, and cancellations',
            },
            {
              key: 'payment_notifications',
              title: 'Payments & Receipts',
              subtitle: 'Payment confirmations, invoices, and refund updates',
            },
            {
              key: 'membership_notifications',
              title: 'Memberships',
              subtitle: 'Club membership approvals, renewals, and expiration reminders',
            },
            {
              key: 'tournament_notifications',
              title: 'Tournaments & Leagues',
              subtitle: 'Bracket releases, match schedules, and score confirmations',
            },
            {
              key: 'event_notifications',
              title: 'Events & Coaching',
              subtitle: 'Community events, clinics, and private lesson reminders',
            },
            {
              key: 'administrative_notifications',
              title: 'Account & Club Notices',
              subtitle: 'Important account alerts, club news, and platform updates',
            },
          ],
    [isClub]
  );

  const handleToggleNotification = async (key: PreferenceKey, value: boolean) => {
    setSaveError(null);
    setLocalNotifs((prev) => ({ ...prev, [key]: value }));
    try {
      await updateNotifsMutation.mutateAsync({ [key]: value });
    } catch (err: any) {
      setLocalNotifs((prev) => ({ ...prev, [key]: !value }));
      setSaveError(
        err?.response?.data?.detail ||
          err?.message ||
          'Failed to save notification preference. Please try again.'
      );
    }
  };

  const onRefresh = async () => {
    setRefreshing(true);
    setSaveError(null);
    setLocalNotifs({});
    try {
      await refetch();
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <Screen safeArea edges={['left', 'right']}>
      <AppHeader
        title="Notifications"
        showBack={true}
        showMenu={false}
        fallbackRoute={isClub ? '/club-portal/profile' : '/player/profile'}
      />

      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: getBottomNavPadding(insets.bottom) + 28 },
        ]}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={Colors.brand.primary}
          />
        }
      >
        <View style={styles.innerContainer}>
          {isLoading && !notifPrefs ? (
            <View style={styles.centerBox}>
              <ActivityIndicator size="small" color={Colors.brand.primary} />
              <AppText style={styles.stateText}>Loading notification preferences...</AppText>
            </View>
          ) : isError && !notifPrefs ? (
            <Card style={styles.errorCard}>
              <View style={styles.errorHeader}>
                <AlertCircle size={18} color={Colors.status.error} />
                <AppText style={styles.errorTitle}>Unable to load preferences</AppText>
              </View>
              <AppText style={styles.errorMsg}>
                {(error as Error)?.message || 'Failed to load notification settings.'}
              </AppText>
              <Button
                label="Retry"
                variant="outline"
                size="sm"
                leftIcon={<RefreshCw size={14} color={Colors.text.primary} />}
                onPress={() => refetch()}
              />
            </Card>
          ) : (
            <Card style={styles.card}>
              <View style={styles.cardHeaderGroup}>
                <View style={styles.cardIconBox}>
                  <Bell size={18} color={Colors.brand.primary} strokeWidth={2} />
                </View>
                <View style={styles.cardTitleCol}>
                  <AppText style={styles.cardTitle}>Notification Categories</AppText>
                  <AppText style={styles.cardSubtitle}>
                    {isClub
                      ? 'Choose which operational and administrative alerts you receive'
                      : 'Choose which alerts and updates are delivered to your account'}
                  </AppText>
                </View>
              </View>

              <View style={styles.divider} />

              {saveError ? (
                <View style={styles.saveErrorBanner}>
                  <AlertCircle size={15} color={Colors.status.error} />
                  <AppText style={styles.saveErrorText}>{saveError}</AppText>
                </View>
              ) : null}

              {preferenceRows.map((row, idx) => {
                const isLast = idx === preferenceRows.length - 1;
                return (
                  <React.Fragment key={row.key}>
                    <View style={styles.settingToggleRow}>
                      <View style={styles.toggleTextCol}>
                        <AppText style={styles.toggleTitle}>{row.title}</AppText>
                        <AppText style={styles.toggleSubtitle}>{row.subtitle}</AppText>
                      </View>
                      <Switch
                        value={notificationSettings[row.key]}
                        onValueChange={(v) => handleToggleNotification(row.key, v)}
                        trackColor={{ false: '#E2EAE6', true: Colors.brand.primary }}
                        thumbColor="#FFFFFF"
                        accessibilityLabel={row.title}
                      />
                    </View>
                    {!isLast ? <View style={styles.rowDivider} /> : null}
                  </React.Fragment>
                );
              })}
            </Card>
          )}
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
  centerBox: {
    paddingVertical: Spacing[10],
    alignItems: 'center',
    gap: 10,
  },
  stateText: {
    fontSize: 13.5,
    color: Colors.text.secondary,
  },
  errorCard: {
    backgroundColor: Colors.surface.default,
    borderRadius: Radius.xl,
    padding: Spacing[4],
    borderWidth: 1,
    borderColor: '#FECACA',
    alignItems: 'flex-start',
    gap: 10,
  },
  errorHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  errorTitle: {
    fontSize: 15,
    fontWeight: '600',
    color: Colors.status.error,
  },
  errorMsg: {
    fontSize: 13.5,
    color: Colors.text.secondary,
    lineHeight: 19,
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
    marginVertical: 8,
  },
  saveErrorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: Colors.status.errorBg,
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: Radius.md,
    paddingHorizontal: 12,
    paddingVertical: 9,
    marginBottom: 8,
  },
  saveErrorText: {
    flex: 1,
    fontSize: 12.5,
    fontWeight: '500',
    color: Colors.status.error,
  },
  settingToggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 6,
    gap: 12,
  },
  toggleTextCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  toggleTitle: {
    fontSize: 14,
    fontWeight: '500',
    color: Colors.text.primary,
  },
  toggleSubtitle: {
    fontSize: 12,
    fontWeight: '400',
    color: Colors.text.secondary,
    lineHeight: 17,
  },
});
