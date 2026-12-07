/**
 * Pickleball — Platform Admin Shell
 *
 * Mobile-first administrative shell for authorized platform owners:
 * - App-like layout with top header, fixed thumb-reachable bottom nav, and slide-out drawer
 * - Active session verification & unauthorized redirect
 * - Live badge counts for pending applications and open support tickets
 * - Smooth drawer animation and dark dismiss overlay
 * - Responsive support for mobile, tablet, and desktop viewports
 */

import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { usePathname, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { RefreshCw } from 'lucide-react-native';

import { AppText, DrawerOverlay, PortalSectionHeader, Screen } from '@/components';
import {
  platformApplicationsApi,
  PlatformOwnerProfile,
} from '@/services/api/clubApplications';
import { useAuthStore } from '@/store';
import { getCurrentRelativeUrl, getDefaultHomeForRole, resolveRoleContext } from '@/utils';
import { Colors, Spacing } from '@/theme';

import { PlatformBottomNav } from './PlatformBottomNav';
import { PlatformDrawer } from './PlatformDrawer';
import { PlatformHeader, PlatformTabKey } from './PlatformHeader';

export type { PlatformTabKey };

interface PlatformShellProps {
  activeTab: PlatformTabKey;
  title?: string;
  subtitle?: string;
  showBack?: boolean;
  onBack?: () => void;
  fallbackRoute?: string;
  headerRight?: React.ReactNode;
  onRefresh?: () => void;
  isRefreshing?: boolean;
  children: React.ReactNode;
  scrollable?: boolean;
}

export function PlatformShell({
  activeTab,
  title,
  subtitle: _subtitle,
  showBack = false,
  onBack,
  fallbackRoute,
  headerRight,
  onRefresh,
  isRefreshing = false,
  children,
  scrollable = false,
}: PlatformShellProps) {
  const router = useRouter();
  const pathname = usePathname();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const logout = useAuthStore((s) => s.logout);
  const authLoading = useAuthStore((s) => s.isLoading);
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const authUser = useAuthStore((s) => s.user);
  const memberships = useAuthStore((s) => s.memberships);
  const activeMembership = useAuthStore((s) => s.activeMembership);
  const activePortal = useAuthStore((s) => s.activePortal);

  const roleCtx = resolveRoleContext({
    isAuthenticated,
    user: authUser,
    memberships,
    activeMembership,
    activePortal,
  });

  const [adminUser, setAdminUser] = useState<PlatformOwnerProfile | null>(null);
  const [isVerifying, setIsVerifying] = useState(true);
  const [badgeCounts, setBadgeCounts] = useState<{
    pendingApplications?: number;
    openTickets?: number;
  }>({});

  const isDesktop = width >= 800;

  useEffect(() => {
    // Wait for centralized auth initialization and verify user belongs to Platform portal before fetching
    if (authLoading || !isAuthenticated || !roleCtx.isPlatformAdmin) {
      return;
    }

    let isMounted = true;
    async function verifyAuthAndFetchBadges() {
      try {
        const profile = await platformApplicationsApi.getPlatformMe();
        if (!isMounted) return;
        setAdminUser(profile);
        setIsVerifying(false);

        // Fetch counts for badges non-blockingly
        try {
          const [appsRes, ticketsRes] = await Promise.all([
            platformApplicationsApi.listApplications('pending', 1, 1).catch(() => null),
            platformApplicationsApi.listSupportTickets({ status: 'open', pageSize: 1 }).catch(() => null),
          ]);
          if (isMounted) {
            setBadgeCounts({
              pendingApplications: appsRes?.counts?.pending ?? appsRes?.total ?? 0,
              openTickets: ticketsRes?.status_counts?.open ?? ticketsRes?.total ?? 0,
            });
          }
        } catch {
          // Non-critical badge count error
        }
      } catch (err: any) {
        if (isMounted) {
          setIsVerifying(false);
          // If transient error (429 rate limit or 502/503 gateway), do not wipe user credentials and logout
          if (err?.status === 429 || err?.status === 502 || err?.status === 503 || err?.status === 504) {
            console.warn('[PlatformShell] Transient network/rate-limit error during auth verification:', err);
            return;
          }
          // Authenticated non-admin visiting platform URL: return to authorized portal without destroying session
          if (err?.status === 403 && isAuthenticated) {
            router.replace(getDefaultHomeForRole(roleCtx) as any);
            return;
          }
          const currentUrl = getCurrentRelativeUrl(pathname);
          await logout();
          router.replace({
            pathname: '/platform/login' as any,
            params: currentUrl && currentUrl !== '/platform/login' ? { redirect: currentUrl } : undefined,
          });
        }
      }
    }
    verifyAuthAndFetchBadges();
    return () => {
      isMounted = false;
    };
  }, [authLoading, isAuthenticated, roleCtx.isPlatformAdmin, pathname, router]);

  const handleSignOut = async () => {
    try {
      await logout();
    } finally {
      router.replace('/platform/login' as any);
    }
  };

  if (isVerifying) {
    return (
      <Screen style={styles.screen}>
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color="#18794E" />
          <AppText variant="bodySmall" color="secondary" style={styles.loadingText}>
            Verifying platform administrative authorization...
          </AppText>
        </View>
      </Screen>
    );
  }

  const isHomeOverview = activeTab === 'overview' && !title;

  const sectionHeaderRight =
    !isHomeOverview && (headerRight || onRefresh) ? (
      <View style={styles.sectionHeaderRight}>
        {headerRight}
        {onRefresh && (
          <TouchableOpacity
            style={styles.sectionRefreshBtn}
            onPress={onRefresh}
            disabled={isRefreshing}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            accessibilityLabel="Refresh"
            accessibilityRole="button"
          >
            <RefreshCw
              size={20}
              color={isRefreshing ? '#94A3B8' : '#0F2E28'}
              strokeWidth={2.1}
            />
          </TouchableOpacity>
        )}
      </View>
    ) : (
      headerRight
    );

  return (
    <Screen style={[styles.screen, isHomeOverview && styles.overviewScreen]}>
      {/* Dim dismiss overlay & Unified Slide-out AppDrawer */}
      <DrawerOverlay />
      <PlatformDrawer adminUser={adminUser} counts={badgeCounts} />

      {/* Top Header: Home Header on Overview, PortalSectionHeader on all section & sub-screens */}
      {isHomeOverview ? (
        <PlatformHeader
          activeTab={activeTab}
          adminUser={adminUser}
          onRefresh={onRefresh}
          isRefreshing={isRefreshing}
          rightElement={headerRight}
          onSignOut={handleSignOut}
        />
      ) : (
        <PortalSectionHeader
          title={title || 'Platform Admin'}
          showMenu={!showBack}
          showBack={showBack}
          onBack={onBack}
          fallbackRoute={fallbackRoute}
          rightElement={sectionHeaderRight}
        />
      )}

      {/* Main Content Area */}
      {(() => {
        const mobileBottomNavHeight = 60 + Math.max(insets.bottom, 10);
        if (scrollable) {
          return (
            <ScrollView
              style={styles.contentScrollView}
              contentContainerStyle={[
                styles.scrollContentContainer,
                isHomeOverview && styles.overviewScrollContentContainer,
                {
                  paddingBottom: isDesktop
                    ? Math.max(insets.bottom, 24) + 32
                    : mobileBottomNavHeight + 28,
                },
              ]}
              showsVerticalScrollIndicator={false}
            >
              <View style={styles.contentInnerMaxWidth}>{children}</View>
            </ScrollView>
          );
        }
        return (
          <View
            style={[
              styles.staticContentContainer,
              isHomeOverview && styles.overviewScrollContentContainer,
              {
                paddingBottom: isDesktop
                  ? Math.max(insets.bottom, 24) + 16
                  : mobileBottomNavHeight + 8,
              },
            ]}
          >
            <View style={styles.contentInnerMaxWidthFlex}>{children}</View>
          </View>
        );
      })()}

      {/* Bottom Navigation Bar on Mobile / Tablet */}
      <PlatformBottomNav
        pendingApplicationsCount={badgeCounts.pendingApplications}
        openTicketsCount={badgeCounts.openTickets}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: '#F8FAF9',
  },
  overviewScreen: {
    backgroundColor: '#F4F8F6',
  },
  sectionHeaderRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  sectionRefreshBtn: {
    width: 38,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
  },
  loadingContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: Spacing.xl,
    gap: 12,
  },
  loadingText: {
    fontSize: 13,
  },
  contentScrollView: {
    flex: 1,
  },
  scrollContentContainer: {
    paddingHorizontal: Spacing.md,
    paddingTop: 12,
  },
  overviewScrollContentContainer: {
    paddingTop: 4,
  },
  staticContentContainer: {
    flex: 1,
    paddingHorizontal: Spacing.md,
    paddingTop: 12,
  },
  contentInnerMaxWidth: {
    maxWidth: 1280,
    width: '100%',
    alignSelf: 'center',
  },
  contentInnerMaxWidthFlex: {
    maxWidth: 1280,
    width: '100%',
    alignSelf: 'center',
    flex: 1,
  },
});
