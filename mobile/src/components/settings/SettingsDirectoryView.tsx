/**
 * SettingsDirectoryView — Clean Account & App navigation overview when `/settings`
 * is opened directly (e.g., from drawer navigation), without duplicated tabs,
 * legal documents, or facility settings.
 *
 * Legacy `?tab=` deep links automatically redirect to their dedicated standalone screens.
 */

import React, { useEffect } from 'react';
import { ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Bell, ChevronRight, Lock, ScrollText, SlidersHorizontal } from 'lucide-react-native';

import { AppHeader, AppText, Screen } from '@/components';
import { usePermission } from '@/hooks';
import { Colors, Radius, Shadows, Spacing, getBottomNavPadding } from '@/theme';

export interface SettingsDirectoryViewProps {
  mode: 'player' | 'club';
}

const CONTENT_MAX_WIDTH = 680;

export function SettingsDirectoryView({ mode }: SettingsDirectoryViewProps) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ tab?: string }>();
  const isClub = mode === 'club';
  const base = isClub ? '/club-portal' : '/player';
  const permissions = usePermission();
  const canManageClubPolicies = isClub && (permissions.canManagePolicies || permissions.isOwner);

  useEffect(() => {
    const tab = (params.tab || '').toLowerCase();
    if (tab === 'security') {
      router.replace(`${base}/account-security` as any);
    } else if (tab === 'preferences') {
      router.replace(`${base}/preferences` as any);
    } else if (tab === 'notifications') {
      router.replace(`${base}/notification-settings` as any);
    } else if (tab === 'legal') {
      router.replace(`${base}/profile` as any);
    }
  }, [params.tab, base, router]);

  const items = [
    {
      key: 'security',
      title: 'Account & Security',
      subtitle: 'Verification, password updates, and active session',
      route: `${base}/account-security`,
      icon: Lock,
    },
    {
      key: 'preferences',
      title: 'Preferences',
      subtitle: 'Date format, time display, and regional settings',
      route: `${base}/preferences`,
      icon: SlidersHorizontal,
    },
    {
      key: 'notifications',
      title: 'Notifications',
      subtitle: 'Control alert categories for your account',
      route: `${base}/notification-settings`,
      icon: Bell,
    },
  ];

  return (
    <Screen safeArea edges={['left', 'right']}>
      <AppHeader
        title="Settings"
        showBack={true}
        showMenu={false}
        fallbackRoute={`${base}/profile`}
      />

      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: getBottomNavPadding(insets.bottom) + 28 },
        ]}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.innerContainer}>
          <AppText style={styles.sectionEyebrow}>Account & App</AppText>
          <View style={styles.groupCard}>
            {items.map((item, idx) => {
              const Icon = item.icon;
              const isLast = idx === items.length - 1;
              return (
                <React.Fragment key={item.key}>
                  <TouchableOpacity
                    style={styles.row}
                    onPress={() => router.push(item.route as any)}
                    activeOpacity={0.72}
                    accessibilityRole="button"
                    accessibilityLabel={item.title}
                  >
                    <View style={styles.rowIconBox}>
                      <Icon size={18} color={Colors.brand.primary} strokeWidth={1.9} />
                    </View>
                    <View style={styles.rowTextCol}>
                      <AppText style={styles.rowTitle}>{item.title}</AppText>
                      <AppText style={styles.rowSubtitle}>{item.subtitle}</AppText>
                    </View>
                    <ChevronRight size={17} color={Colors.text.tertiary} strokeWidth={1.9} />
                  </TouchableOpacity>
                  {!isLast ? <View style={styles.rowDivider} /> : null}
                </React.Fragment>
              );
            })}
          </View>

          {canManageClubPolicies ? (
            <View style={{ marginTop: 18, gap: 8 }}>
              <AppText style={styles.sectionEyebrow}>Club Settings</AppText>
              <View style={styles.groupCard}>
                <TouchableOpacity
                  style={styles.row}
                  onPress={() => router.push('/club-portal/club-policies' as any)}
                  activeOpacity={0.72}
                  accessibilityRole="button"
                  accessibilityLabel="Club Policies"
                >
                  <View style={styles.rowIconBox}>
                    <ScrollText size={18} color={Colors.brand.primary} strokeWidth={1.9} />
                  </View>
                  <View style={styles.rowTextCol}>
                    <AppText style={styles.rowTitle}>Club Policies</AppText>
                    <AppText style={styles.rowSubtitle}>
                      Manage booking, refund, membership, and activity rules for players
                    </AppText>
                  </View>
                  <ChevronRight size={17} color={Colors.text.tertiary} strokeWidth={1.9} />
                </TouchableOpacity>
              </View>
            </View>
          ) : null}
        </View>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  scrollContent: {
    paddingHorizontal: Spacing[4],
    paddingTop: Spacing[4],
  },
  innerContainer: {
    width: '100%',
    maxWidth: CONTENT_MAX_WIDTH,
    alignSelf: 'center',
    gap: 10,
  },
  sectionEyebrow: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.text.secondary,
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    paddingHorizontal: 4,
  },
  groupCard: {
    backgroundColor: Colors.surface.default,
    borderRadius: Radius.xl,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    overflow: 'hidden',
    ...Shadows.sm,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 15,
    gap: 12,
  },
  rowIconBox: {
    width: 34,
    height: 34,
    borderRadius: Radius.md,
    backgroundColor: Colors.brand.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  rowTextCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  rowTitle: {
    fontSize: 14.5,
    fontWeight: '500',
    color: Colors.text.primary,
  },
  rowSubtitle: {
    fontSize: 12.5,
    fontWeight: '400',
    color: Colors.text.secondary,
    lineHeight: 17,
  },
  rowDivider: {
    height: 1,
    backgroundColor: Colors.surface.borderLight,
    marginHorizontal: 16,
  },
});
