/**
 * Root Layout — Expo Router entry point.
 *
 * Responsibilities:
 *   1. Initialize auth state from SecureStore on app launch
 *   2. Provide QueryClient (TanStack Query) to all screens
 *   3. Provide SafeAreaProvider to all screens
 *   4. Route to correct experience based on auth state
 *
 * Routing logic:
 *   Not authenticated → (auth) group
 *   Authenticated + club membership → (club) group
 *   Authenticated + no club membership → (player) group
 */

import '@/utils/alertPolyfill';
import '@/utils/webA11yPolyfill';
import {
  blurActiveElement,
  getCurrentRelativeUrl,
  getDefaultHomeForRole,
  isRedirectAllowedForRole,
  resolveRoleContext,
  resolveUnauthenticatedRedirectTarget,
} from '@/utils';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { Stack, usePathname, useRootNavigationState, useRouter, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as SplashScreen from 'expo-splash-screen';
import { QueryClientProvider } from '@tanstack/react-query';
import { queryClient } from '@/services/queryClient';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useAuthStore, registerLogoutHandler } from '@/store';
import { BRANDED_SPLASH_BG, BrandedSplashScreen } from '@/components';
import { WebSocketProvider } from '@/context/WebSocketContext';
import { PendingAcceptancesModal } from '@/components/legal/PendingAcceptancesModal';
import { usePlatformBanners } from '@/hooks/usePlatformBanners';
import { usePlatformBranding } from '@/hooks/usePlatformBranding';
import { initPlatformBrandingStorage } from '@/services/platformBrandingStorage';

if (Platform.OS !== 'web') {
  SplashScreen.preventAutoHideAsync().catch(() => {});
  if (typeof SplashScreen.setOptions === 'function') {
    SplashScreen.setOptions({ duration: 150, fade: true });
  }
}

function RootLayoutContent() {
  // Prefetch and hydrate global platform branding & banners across all portals
  usePlatformBranding();
  usePlatformBanners();

  const initialize = useAuthStore((s) => s.initialize);
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const isLoading = useAuthStore((s) => s.isLoading);
  const user = useAuthStore((s) => s.user);
  const memberships = useAuthStore((s) => s.memberships);
  const activeMembership = useAuthStore((s) => s.activeMembership);
  const activePortal = useAuthStore((s) => s.activePortal);
  const segments = useSegments();
  const pathname = usePathname();
  const rootNavigationState = useRootNavigationState();
  const router = useRouter();

  const [splashFailsafe, setSplashFailsafe] = useState(false);
  const [appRevealed, setAppRevealed] = useState(false);
  const [splashOverlayUnmounted, setSplashOverlayUnmounted] = useState(false);
  const [isInitialGuardDone, setIsInitialGuardDone] = useState(false);
  const nativeSplashHiddenRef = useRef(false);
  const initialAuthSettledRef = useRef(false);

  useEffect(() => {
    initPlatformBrandingStorage();
    initialize();
    const timer = setTimeout(() => {
      setSplashFailsafe(true);
    }, 10500);
    return () => clearTimeout(timer);
  }, [initialize]);

  // Hide static native/HTML splash right as BrandedSplashScreen paints its first centered symbol frame
  const handleSplashFirstFrame = useCallback(() => {
    if (nativeSplashHiddenRef.current) return;
    nativeSplashHiddenRef.current = true;
    if (Platform.OS !== 'web') {
      SplashScreen.hideAsync().catch(() => {});
    } else if (typeof document !== 'undefined') {
      const htmlSplash = document.getElementById('app-boot-splash');
      if (htmlSplash) {
        htmlSplash.remove();
      }
    }
  }, []);

  // Clear lingering DOM focus when changing routes to eliminate aria-hidden violations
  useEffect(() => {
    blurActiveElement();
  }, [segments]);

  const rootSegment = segments[0] as string | undefined;
  const isPublicClubRoute = rootSegment === 'club';
  const isPublicLegalRoute = rootSegment === 'legal';
  const isPublicRoute = isPublicClubRoute || isPublicLegalRoute;

  // Centralized Route Guard: enforces authentication, role boundaries, and portal isolation
  useEffect(() => {
    if (isLoading || !rootNavigationState?.key) return;

    const inAuthGroup = rootSegment === '(auth)';

    const segmentList = segments as string[];

    // Let +not-found handle legacy bookmark resolution before enforcing guards
    if (rootSegment === '+not-found') {
      if (!initialAuthSettledRef.current) {
        initialAuthSettledRef.current = true;
        setIsInitialGuardDone(true);
      }
      return;
    }

    // 1. Unauthenticated route protection (cold launches land on Welcome, never directly on Sign In)
    if (!isAuthenticated) {
      const currentUrl = getCurrentRelativeUrl(pathname);
      const redirectTarget = resolveUnauthenticatedRedirectTarget({
        isInitialLaunch: !initialAuthSettledRef.current,
        rootSegment,
        secondSegment: segmentList[1],
        currentUrl,
      });
      if (redirectTarget) {
        router.replace(redirectTarget as any);
        return;
      }
      if (!initialAuthSettledRef.current) {
        initialAuthSettledRef.current = true;
        setIsInitialGuardDone(true);
      }
      return;
    }

    // Wait for IndexScreen to redirect authenticated root launches before marking initial guard settled
    if (!rootSegment || rootSegment === 'index') {
      return;
    }

    // 2. Strict portal & role boundaries for authenticated users (source of truth: backend)
    const roleCtx = resolveRoleContext({
      isAuthenticated: true,
      user,
      memberships,
      activeMembership,
      activePortal,
    });
    const portalHome = getDefaultHomeForRole(roleCtx);

    // A. Already-authenticated users must NEVER remain on login screens
    if (inAuthGroup || (rootSegment === 'platform' && segmentList[1] === 'login')) {
      const searchRedirect =
        typeof window !== 'undefined'
          ? new URLSearchParams(window.location.search).get('redirect')
          : null;
      if (searchRedirect && isRedirectAllowedForRole(searchRedirect, roleCtx)) {
        router.replace(searchRedirect as any);
      } else {
        router.replace(portalHome as any);
      }
      return;
    }

    // B. Platform portal is strictly reserved for authorized platform administrators
    if (rootSegment === 'platform' && segmentList[1] !== 'login' && !roleCtx.isPlatformAdmin) {
      router.replace(portalHome as any);
      return;
    }

    // C. Platform Admin must NEVER be placed in Player or Club portals
    if (roleCtx.isPlatformAdmin && (rootSegment === 'player' || rootSegment === 'club-portal')) {
      router.replace('/platform' as any);
      return;
    }

    // D. Club Staff & Club Owners must NEVER be placed into Player portal
    if (roleCtx.hasClubStaff && rootSegment === 'player') {
      router.replace(portalHome as any);
      return;
    }

    // E. Non-staff players cannot enter club management screens (except club registration)
    if (
      rootSegment === 'club-portal' &&
      !roleCtx.hasClubStaff &&
      !roleCtx.isPlatformAdmin &&
      segmentList[1] !== 'register-club'
    ) {
      router.replace('/player' as any);
      return;
    }

    if (!initialAuthSettledRef.current) {
      initialAuthSettledRef.current = true;
      setIsInitialGuardDone(true);
    }
  }, [
    isLoading,
    isAuthenticated,
    rootNavigationState?.key,
    user,
    memberships,
    activeMembership,
    activePortal,
    rootSegment,
    segments,
    pathname,
    isPublicRoute,
    router,
  ]);

  const isAuthAndNavReady = Boolean(rootNavigationState?.key && (!isLoading || isPublicRoute)) || splashFailsafe;
  // Keep splash visible over any initial blank index/stale protected redirect until initial guard settles
  const isWaitingInitialRedirect =
    !isPublicRoute &&
    (!rootSegment || rootSegment === 'index' || !isInitialGuardDone) &&
    !splashFailsafe;
  const readyToDismissSplash = isAuthAndNavReady && !isWaitingInitialRedirect;

  useEffect(() => {
    if (!readyToDismissSplash || Platform.OS !== 'web' || typeof document === 'undefined') return;
    document.documentElement.style.backgroundColor = '#F4F8F5';
    document.body.style.backgroundColor = '#F4F8F5';
  }, [readyToDismissSplash]);

  const handleReadyToRevealApp = useCallback(() => {
    setAppRevealed(true);
  }, []);

  const handleSplashHidden = useCallback(() => {
    setAppRevealed(true);
    setSplashOverlayUnmounted(true);
  }, []);

  return (
    <View style={styles.rootContainer}>
      <StatusBar style="light" />
      <View
        style={[styles.appLayer, !appRevealed && styles.appLayerHidden]}
        pointerEvents={appRevealed ? 'auto' : 'none'}
      >
        <Stack screenOptions={{ headerShown: false }}>
          <Stack.Screen name="index" />
          <Stack.Screen name="(auth)" />
          <Stack.Screen name="player" />
          <Stack.Screen name="club-portal" />
          <Stack.Screen name="platform" />
          <Stack.Screen name="club" />
          <Stack.Screen name="legal" />
        </Stack>
        <PendingAcceptancesModal />
      </View>
      {!splashOverlayUnmounted && (
        <BrandedSplashScreen
          readyToDismiss={readyToDismissSplash}
          onFirstFrame={handleSplashFirstFrame}
          onReadyToRevealApp={handleReadyToRevealApp}
          onHidden={handleSplashHidden}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  rootContainer: {
    flex: 1,
    backgroundColor: BRANDED_SPLASH_BG,
  },
  appLayer: {
    flex: 1,
  },
  appLayerHidden: {
    opacity: 0,
  },
});

export default function RootLayout() {
  // Register queryClient cache clearing on logout
  useEffect(() => {
    return registerLogoutHandler(() => {
      queryClient.clear();
    });
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      <SafeAreaProvider>
        <WebSocketProvider>
          <RootLayoutContent />
        </WebSocketProvider>
      </SafeAreaProvider>
    </QueryClientProvider>
  );
}
