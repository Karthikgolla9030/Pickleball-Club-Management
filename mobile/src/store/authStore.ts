/**
 * Aught2 Pickleball — Auth Store (Zustand)
 *
 * Stores NON-SENSITIVE session metadata only:
 *   - User identity info
 *   - Club memberships
 *   - Active membership selection
 *
 * IMPORTANT: Tokens (access/refresh) are NEVER stored here.
 * Tokens live in expo-secure-store only.
 *
 * This store is NOT persisted to AsyncStorage or any other storage.
 * Session is restored via SecureStore → API call on app launch.
 */

import { create } from 'zustand';
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

import { SECURE_STORE_KEYS, isPlatformAdminEmail } from '@/constants';
import { authApi, isJwtExpired, setTokenProvider, setTokenRefreshHandler } from '@/services/api';
import type { AuthPortal, AuthSession, MembershipInfo, PlayerSignupPayload } from '@/types';
import { usePreferencesStore } from './preferencesStore';

interface AuthStoreState extends AuthSession {
  // Actions
  initialize: () => Promise<void>;
  login: (email: string, password: string) => Promise<void>;
  loginClub: (email: string, password: string) => Promise<void>;
  loginPlayer: (email: string, password: string) => Promise<void>;
  loginPlatform: (email: string, password: string) => Promise<void>;
  registerPlayer: (payload: PlayerSignupPayload) => Promise<void>;
  logout: () => Promise<void>;
  logoutAllSessions: () => Promise<void>;
  setActiveMembership: (membership: MembershipInfo) => void;
  setActivePortal: (portal: AuthPortal) => void;
  refreshMemberships: () => Promise<void>;
  clearError: () => void;
  error: string | null;
}

// ─── Secure Token Helpers ─────────────────────────────────────────────────────
// On Native: Tokens live in SecureStore only.
// On Web: Tokens are isolated BOTH per browser tab (sessionStorage) AND per portal
// (aught2_<portal>_* in localStorage) so logging into Platform Admin or Club Portal
// in another tab can NEVER hijack a Player tab upon page reload.

let _memoryAccessToken: string | null = null;
let _memoryRefreshToken: string | null = null;
let _memoryActivePortal: AuthPortal | null = null;
const memoryStorage: Record<string, string> = {};

const TAB_KEYS = {
  PORTAL: 'aught2_tab_portal',
  ACCESS: 'aught2_tab_access_token',
  REFRESH: 'aught2_tab_refresh_token',
  USER_CACHE: 'aught2_tab_user_cache',
} as const;

function getWebStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
    if (typeof localStorage !== 'undefined') {
      return localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

function getWebSessionStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      return window.sessionStorage;
    }
    if (typeof sessionStorage !== 'undefined') {
      return sessionStorage;
    }
  } catch {
    return null;
  }
  return null;
}

function isValidPortal(val: unknown): val is AuthPortal {
  return val === 'player' || val === 'club' || val === 'platform';
}

function portalLocalKey(portal: AuthPortal, suffix: 'access_token' | 'refresh_token' | 'user_cache'): string {
  return `aught2_${portal}_${suffix}`;
}

function detectWebUrlContext(): {
  urlPortal: AuthPortal | null;
  isExplicitPortalLogin: boolean;
} {
  if (Platform.OS !== 'web' || typeof window === 'undefined') {
    return { urlPortal: null, isExplicitPortalLogin: false };
  }
  const pathname = (window.location?.pathname || '/').replace(/\/+$/, '') || '/';
  const search = window.location?.search || '';
  const queryPortal = new URLSearchParams(search).get('portal');

  if (pathname === '/platform' || pathname.startsWith('/platform/')) {
    return {
      urlPortal: 'platform',
      isExplicitPortalLogin: pathname === '/platform/login',
    };
  }
  if (pathname === '/club-portal' || pathname.startsWith('/club-portal/')) {
    return { urlPortal: 'club', isExplicitPortalLogin: false };
  }
  if (pathname === '/player' || pathname.startsWith('/player/')) {
    return { urlPortal: 'player', isExplicitPortalLogin: false };
  }
  if (pathname === '/login' || pathname === '/register') {
    const p = isValidPortal(queryPortal) ? queryPortal : null;
    return { urlPortal: p, isExplicitPortalLogin: Boolean(p) };
  }
  return { urlPortal: null, isExplicitPortalLogin: false };
}

function resolveWebTargetPortal(): AuthPortal | null {
  const sess = getWebSessionStorage();
  const tabPortalRaw = sess?.getItem(TAB_KEYS.PORTAL);
  const tabPortal = isValidPortal(tabPortalRaw) ? tabPortalRaw : null;

  const { urlPortal, isExplicitPortalLogin } = detectWebUrlContext();

  // If explicitly opening a login page for a portal, prefer that portal immediately
  if (isExplicitPortalLogin && urlPortal) {
    return urlPortal;
  }

  if (_memoryActivePortal) return _memoryActivePortal;

  // Same-tab reload preserves the tab's own portal (prevents multi-tab localStorage session collision)
  if (tabPortal) {
    return tabPortal;
  }

  // Fresh tab with portal URL (/player/*, /club-portal/*, /platform/*)
  if (urlPortal) {
    return urlPortal;
  }

  // Brand-new tab at root '/': fall back to last active portal
  const ls = getWebStorage();
  const lastPortal = ls?.getItem(SECURE_STORE_KEYS.ACTIVE_PORTAL);
  return isValidPortal(lastPortal) ? lastPortal : null;
}

export async function saveTokens(
  accessToken: string,
  refreshToken: string,
  portalOverride?: AuthPortal | null
): Promise<void> {
  _memoryAccessToken = accessToken;
  _memoryRefreshToken = refreshToken;
  memoryStorage[SECURE_STORE_KEYS.ACCESS_TOKEN] = accessToken;
  memoryStorage[SECURE_STORE_KEYS.REFRESH_TOKEN] = refreshToken;

  if (Platform.OS === 'web') {
    const targetPortal = portalOverride || resolveWebTargetPortal() || 'player';
    const sess = getWebSessionStorage();
    if (sess) {
      try {
        sess.setItem(TAB_KEYS.PORTAL, targetPortal);
        sess.setItem(TAB_KEYS.ACCESS, accessToken);
        sess.setItem(TAB_KEYS.REFRESH, refreshToken);
      } catch (err) {
        if (__DEV__) {
          console.warn('[AUTH] Failed to write tokens to sessionStorage:', err);
        }
      }
    }
    const storage = getWebStorage();
    if (storage) {
      try {
        storage.setItem(portalLocalKey(targetPortal, 'access_token'), accessToken);
        storage.setItem(portalLocalKey(targetPortal, 'refresh_token'), refreshToken);
        storage.setItem(SECURE_STORE_KEYS.ACTIVE_PORTAL, targetPortal);
        // Remove legacy shared token keys so stale cross-portal tokens cannot leak on reload
        storage.removeItem(SECURE_STORE_KEYS.ACCESS_TOKEN);
        storage.removeItem(SECURE_STORE_KEYS.REFRESH_TOKEN);
      } catch (err) {
        if (__DEV__) {
          console.warn('[AUTH] Failed to write tokens to localStorage:', err);
        }
      }
    }
    return;
  }

  try {
    await Promise.all([
      SecureStore.setItemAsync(SECURE_STORE_KEYS.ACCESS_TOKEN, accessToken),
      SecureStore.setItemAsync(SECURE_STORE_KEYS.REFRESH_TOKEN, refreshToken),
    ]);
  } catch (err) {
    if (__DEV__) {
      console.warn('[AUTH] Failed to write tokens to SecureStore:', err);
    }
  }
}

export async function clearTokens(portalOverride?: AuthPortal | null): Promise<void> {
  const targetPortal = portalOverride || (Platform.OS === 'web' ? resolveWebTargetPortal() : null);

  _memoryAccessToken = null;
  _memoryRefreshToken = null;
  delete memoryStorage[SECURE_STORE_KEYS.ACCESS_TOKEN];
  delete memoryStorage[SECURE_STORE_KEYS.REFRESH_TOKEN];

  await clearUserCache(targetPortal);

  if (Platform.OS === 'web') {
    const sess = getWebSessionStorage();
    if (sess) {
      try {
        sess.removeItem(TAB_KEYS.ACCESS);
        sess.removeItem(TAB_KEYS.REFRESH);
        sess.removeItem(TAB_KEYS.USER_CACHE);
      } catch {}
    }
    const storage = getWebStorage();
    if (storage) {
      try {
        if (targetPortal) {
          storage.removeItem(portalLocalKey(targetPortal, 'access_token'));
          storage.removeItem(portalLocalKey(targetPortal, 'refresh_token'));
        }
        storage.removeItem(SECURE_STORE_KEYS.ACCESS_TOKEN);
        storage.removeItem(SECURE_STORE_KEYS.REFRESH_TOKEN);
      } catch {}
    }
    return;
  }

  try {
    await Promise.all([
      SecureStore.deleteItemAsync(SECURE_STORE_KEYS.ACCESS_TOKEN),
      SecureStore.deleteItemAsync(SECURE_STORE_KEYS.REFRESH_TOKEN),
    ]);
  } catch {}
}

let _memoryUserCache: Partial<Record<AuthPortal | 'default', { user: any; memberships: any[] }>> = {};

export async function saveUserCache(
  user: any,
  memberships: any[],
  portalOverride?: AuthPortal | null
): Promise<void> {
  const cacheKey: AuthPortal | 'default' = portalOverride || (Platform.OS === 'web' ? resolveWebTargetPortal() || 'default' : 'default');
  _memoryUserCache[cacheKey] = { user, memberships };
  const str = JSON.stringify({ user, memberships });
  if (Platform.OS === 'web') {
    const targetPortal = portalOverride || resolveWebTargetPortal() || 'player';
    const sess = getWebSessionStorage();
    if (sess) {
      try {
        sess.setItem(TAB_KEYS.USER_CACHE, str);
      } catch {}
    }
    const storage = getWebStorage();
    if (storage) {
      try {
        storage.setItem(portalLocalKey(targetPortal, 'user_cache'), str);
        storage.removeItem(SECURE_STORE_KEYS.USER_CACHE);
      } catch {}
    }
    return;
  }
  try {
    await SecureStore.setItemAsync(SECURE_STORE_KEYS.USER_CACHE, str);
  } catch {}
}

export async function getStoredUserCache(
  portalOverride?: AuthPortal | null
): Promise<{ user: any; memberships: any[] } | null> {
  const cacheKey: AuthPortal | 'default' = portalOverride || (Platform.OS === 'web' ? resolveWebTargetPortal() || 'default' : 'default');
  if (_memoryUserCache[cacheKey]) return _memoryUserCache[cacheKey]!;
  let str: string | null = null;
  if (Platform.OS === 'web') {
    const targetPortal = portalOverride || resolveWebTargetPortal();
    const sess = getWebSessionStorage();
    const tabPortal = sess?.getItem(TAB_KEYS.PORTAL);
    if (sess && (!targetPortal || tabPortal === targetPortal)) {
      try {
        str = sess.getItem(TAB_KEYS.USER_CACHE);
      } catch {}
    }
    if (!str && targetPortal) {
      const storage = getWebStorage();
      if (storage) {
        try {
          str = storage.getItem(portalLocalKey(targetPortal, 'user_cache'));
        } catch {}
      }
    }
  } else {
    try {
      str = await SecureStore.getItemAsync(SECURE_STORE_KEYS.USER_CACHE);
    } catch {}
  }
  if (!str) return null;
  try {
    const parsed = JSON.parse(str);
    if (parsed?.user) {
      _memoryUserCache[cacheKey] = parsed;
      return parsed;
    }
  } catch {}
  return null;
}

export async function clearUserCache(portalOverride?: AuthPortal | null): Promise<void> {
  if (portalOverride) {
    delete _memoryUserCache[portalOverride];
  } else {
    _memoryUserCache = {};
  }
  if (Platform.OS === 'web') {
    const targetPortal = portalOverride || resolveWebTargetPortal();
    const sess = getWebSessionStorage();
    if (sess) {
      try {
        sess.removeItem(TAB_KEYS.USER_CACHE);
      } catch {}
    }
    const storage = getWebStorage();
    if (storage) {
      try {
        if (targetPortal) {
          storage.removeItem(portalLocalKey(targetPortal, 'user_cache'));
        }
        storage.removeItem(SECURE_STORE_KEYS.USER_CACHE);
      } catch {}
    }
    return;
  }
  try {
    await SecureStore.deleteItemAsync(SECURE_STORE_KEYS.USER_CACHE);
  } catch {}
}

export async function saveActivePortal(portal: AuthPortal): Promise<void> {
  _memoryActivePortal = portal;
  memoryStorage[SECURE_STORE_KEYS.ACTIVE_PORTAL] = portal;

  if (Platform.OS === 'web') {
    const sess = getWebSessionStorage();
    if (sess) {
      try {
        sess.setItem(TAB_KEYS.PORTAL, portal);
      } catch {}
    }
    const storage = getWebStorage();
    if (storage) {
      try {
        storage.setItem(SECURE_STORE_KEYS.ACTIVE_PORTAL, portal);
      } catch {}
    }
    return;
  }

  try {
    await SecureStore.setItemAsync(SECURE_STORE_KEYS.ACTIVE_PORTAL, portal);
  } catch {}
}

export async function getStoredPortal(): Promise<AuthPortal | null> {
  if (_memoryActivePortal) return _memoryActivePortal;

  if (Platform.OS === 'web') {
    return resolveWebTargetPortal();
  }

  try {
    const val = await SecureStore.getItemAsync(SECURE_STORE_KEYS.ACTIVE_PORTAL);
    if (val === 'platform' || val === 'club' || val === 'player') {
      _memoryActivePortal = val;
      return val;
    }
  } catch {}
  return null;
}

export async function clearActivePortal(portalOverride?: AuthPortal | null): Promise<void> {
  const targetPortal = portalOverride || _memoryActivePortal;
  _memoryActivePortal = null;
  delete memoryStorage[SECURE_STORE_KEYS.ACTIVE_PORTAL];

  if (Platform.OS === 'web') {
    const sess = getWebSessionStorage();
    if (sess) {
      try {
        sess.removeItem(TAB_KEYS.PORTAL);
      } catch {}
    }
    const storage = getWebStorage();
    if (storage) {
      try {
        const stored = storage.getItem(SECURE_STORE_KEYS.ACTIVE_PORTAL);
        if (targetPortal && stored === targetPortal) {
          storage.removeItem(SECURE_STORE_KEYS.ACTIVE_PORTAL);
        }
      } catch {}
    }
    return;
  }

  try {
    await SecureStore.deleteItemAsync(SECURE_STORE_KEYS.ACTIVE_PORTAL);
  } catch {}
}

export async function getStoredAccessToken(): Promise<string | null> {
  if (_memoryAccessToken) return _memoryAccessToken;

  if (Platform.OS === 'web') {
    const targetPortal = resolveWebTargetPortal();
    const sess = getWebSessionStorage();
    const tabPortal = sess?.getItem(TAB_KEYS.PORTAL);

    // 1. Prefer this browser tab's own sessionStorage token when portal matches
    if (sess && (!targetPortal || tabPortal === targetPortal)) {
      try {
        const tabVal = sess.getItem(TAB_KEYS.ACCESS);
        if (tabVal) {
          _memoryAccessToken = tabVal;
          memoryStorage[SECURE_STORE_KEYS.ACCESS_TOKEN] = tabVal;
          return tabVal;
        }
      } catch {}
    }

    // 2. Fallback to portal-scoped localStorage for new tabs opened directly to a portal URL
    const storage = getWebStorage();
    if (storage && targetPortal) {
      try {
        const portalVal = storage.getItem(portalLocalKey(targetPortal, 'access_token'));
        if (portalVal) {
          _memoryAccessToken = portalVal;
          memoryStorage[SECURE_STORE_KEYS.ACCESS_TOKEN] = portalVal;
          if (sess) {
            sess.setItem(TAB_KEYS.PORTAL, targetPortal);
            sess.setItem(TAB_KEYS.ACCESS, portalVal);
          }
          return portalVal;
        }
        // Safe one-time legacy migration: only adopt legacy shared token if legacy ACTIVE_PORTAL matches targetPortal
        const legacyActive = storage.getItem(SECURE_STORE_KEYS.ACTIVE_PORTAL);
        const legacyVal = storage.getItem(SECURE_STORE_KEYS.ACCESS_TOKEN);
        if (legacyVal && legacyActive === targetPortal) {
          _memoryAccessToken = legacyVal;
          memoryStorage[SECURE_STORE_KEYS.ACCESS_TOKEN] = legacyVal;
          return legacyVal;
        }
      } catch {}
    }
    return memoryStorage[SECURE_STORE_KEYS.ACCESS_TOKEN] ?? null;
  }

  try {
    const val = await SecureStore.getItemAsync(SECURE_STORE_KEYS.ACCESS_TOKEN);
    if (val) {
      _memoryAccessToken = val;
      return val;
    }
  } catch {}
  return memoryStorage[SECURE_STORE_KEYS.ACCESS_TOKEN] ?? null;
}

export async function getStoredRefreshToken(): Promise<string | null> {
  if (_memoryRefreshToken) return _memoryRefreshToken;

  if (Platform.OS === 'web') {
    const targetPortal = resolveWebTargetPortal();
    const sess = getWebSessionStorage();
    const tabPortal = sess?.getItem(TAB_KEYS.PORTAL);

    if (sess && (!targetPortal || tabPortal === targetPortal)) {
      try {
        const tabVal = sess.getItem(TAB_KEYS.REFRESH);
        if (tabVal) {
          _memoryRefreshToken = tabVal;
          memoryStorage[SECURE_STORE_KEYS.REFRESH_TOKEN] = tabVal;
          return tabVal;
        }
      } catch {}
    }

    const storage = getWebStorage();
    if (storage && targetPortal) {
      try {
        const portalVal = storage.getItem(portalLocalKey(targetPortal, 'refresh_token'));
        if (portalVal) {
          _memoryRefreshToken = portalVal;
          memoryStorage[SECURE_STORE_KEYS.REFRESH_TOKEN] = portalVal;
          if (sess) {
            sess.setItem(TAB_KEYS.PORTAL, targetPortal);
            sess.setItem(TAB_KEYS.REFRESH, portalVal);
          }
          return portalVal;
        }
        const legacyActive = storage.getItem(SECURE_STORE_KEYS.ACTIVE_PORTAL);
        const legacyVal = storage.getItem(SECURE_STORE_KEYS.REFRESH_TOKEN);
        if (legacyVal && legacyActive === targetPortal) {
          _memoryRefreshToken = legacyVal;
          memoryStorage[SECURE_STORE_KEYS.REFRESH_TOKEN] = legacyVal;
          return legacyVal;
        }
      } catch {}
    }
    return memoryStorage[SECURE_STORE_KEYS.REFRESH_TOKEN] ?? null;
  }

  try {
    const val = await SecureStore.getItemAsync(SECURE_STORE_KEYS.REFRESH_TOKEN);
    if (val) {
      _memoryRefreshToken = val;
      return val;
    }
  } catch {}
  return memoryStorage[SECURE_STORE_KEYS.REFRESH_TOKEN] ?? null;
}

// Register SecureStore / Memory provider for the API client
setTokenProvider(getStoredAccessToken);

// Register token refresh interceptor for 401 recovery
setTokenRefreshHandler(async () => {
  try {
    const refreshToken = await getStoredRefreshToken();
    if (!refreshToken) {
      // Only trigger logout & queryClient.clear() when transitioning out of an active session;
      // firing logout() while already unauthenticated wipes public queries (e.g. banners) in a loop.
      const state = useAuthStore.getState();
      if (state.isAuthenticated || state.user) {
        await state.logout();
      }
      return null;
    }
    const response = await authApi.refreshToken(refreshToken);
    const newRefreshToken = response.refresh_token || refreshToken;
    await saveTokens(response.access_token, newRefreshToken);
    return response.access_token;
  } catch (err: any) {
    if (__DEV__) {
      console.warn('[AUTH] Token refresh handler failed:', err);
    }
    const status = err?.status ?? err?.response?.status;
    const msg = String(err?.message || '').toLowerCase();
    const isNetworkError = !status && (msg.includes('network') || msg.includes('timeout') || msg.includes('abort') || msg.includes('offline'));
    // Only logout on authentic 400/401/403 credential rejection, NEVER on network timeouts or 5xx server issues
    if (status === 401 || status === 403 || (status === 400 && !isNetworkError)) {
      const state = useAuthStore.getState();
      if (state.isAuthenticated || state.user) {
        await state.logout();
      }
    }
    return null;
  }
});

// Logout hook registry for flushing TanStack query caches
let _onLogoutCallbacks: Array<() => void> = [];
let _initializeInFlight: Promise<void> | null = null;

export function registerLogoutHandler(cb: () => void): () => void {
  _onLogoutCallbacks.push(cb);
  return () => {
    _onLogoutCallbacks = _onLogoutCallbacks.filter((c) => c !== cb);
  };
}

// ─── Store ────────────────────────────────────────────────────────────────────

export const useAuthStore = create<AuthStoreState>((set, get) => ({
  // Initial state
  user: null,
  memberships: [],
  activeMembership: null,
  activePortal: null,
  isAuthenticated: false,
  isLoading: true, // Start loading until initialize() completes
  error: null,

  /**
   * Called once on app launch / browser reload.
   * Strict initialization order:
   *   1. Restore tokens from storage
   *   2. Refresh access token if expired
   *   3. Verify authenticated user & resolve authoritative role from backend (/auth/me)
   *   4. Transition isLoading -> false only after role resolution completes
   */
  initialize: async () => {
    if (_initializeInFlight) {
      return _initializeInFlight;
    }

    const run = async () => {
      set({ isLoading: true, error: null });
      try {
        const initialPortal = Platform.OS === 'web' ? resolveWebTargetPortal() : null;
        let accessToken = await getStoredAccessToken();
        const refreshToken = await getStoredRefreshToken();
        const cachedSession = await getStoredUserCache(initialPortal);

        if (!accessToken && !refreshToken) {
          await clearActivePortal(initialPortal);
          await clearUserCache(initialPortal);
          await usePreferencesStore.getState().setActiveUser(null);
          set({
            user: null,
            memberships: [],
            activeMembership: null,
            activePortal: null,
            isAuthenticated: false,
            isLoading: false,
          });
          return;
        }

        const isTokenExpired = !accessToken || isJwtExpired(accessToken);

        // Step 2: Token refresh if access token missing or expired
        if (isTokenExpired && refreshToken) {
          try {
            const refreshRes = await authApi.refreshToken(refreshToken);
            const newRefreshToken = (refreshRes as any).refresh_token || refreshToken;
            await saveTokens(refreshRes.access_token, newRefreshToken, initialPortal);
            accessToken = refreshRes.access_token;
          } catch (rErr: any) {
            const status = rErr?.status ?? rErr?.response?.status;
            const msg = String(rErr?.message || '').toLowerCase();
            const isNetworkError =
              !status &&
              (msg.includes('network') || msg.includes('timeout') || msg.includes('abort') || msg.includes('offline'));
            if (status === 401 || status === 403 || (status === 400 && !isNetworkError)) {
              await clearTokens(initialPortal);
              await clearActivePortal(initialPortal);
              await clearUserCache(initialPortal);
              set({
                isLoading: false,
                isAuthenticated: false,
                user: null,
                memberships: [],
                activeMembership: null,
                activePortal: null,
              });
              return;
            }
          }
        }

        if (!accessToken || isJwtExpired(accessToken)) {
          await clearTokens(initialPortal);
          await clearActivePortal(initialPortal);
          await clearUserCache(initialPortal);
          set({
            isLoading: false,
            isAuthenticated: false,
            activePortal: null,
            activeMembership: null,
            user: null,
            memberships: [],
          });
          return;
        }

        const applyAuthoritativeSession = async (response: { user: any; memberships: any[] }) => {
          const currentActive = get().activeMembership;
          const validActive =
            currentActive && response.memberships.some((m) => m.membership_id === currentActive.membership_id)
              ? currentActive
              : response.memberships[0] ?? null;

          const isPlatformUser = Boolean(
            response.user.is_platform_admin || isPlatformAdminEmail(response.user.email)
          );
          const hasClubStaff = Boolean(response.memberships && response.memberships.length > 0);

          const resolvedPortal: AuthPortal = isPlatformUser
            ? 'platform'
            : hasClubStaff
              ? 'club'
              : 'player';

          await saveActivePortal(resolvedPortal);
          await saveUserCache(response.user, response.memberships, resolvedPortal);
          await usePreferencesStore.getState().setActiveUser(response.user?.id ?? null);

          set({
            user: response.user,
            memberships: response.memberships,
            activeMembership: validActive,
            activePortal: resolvedPortal,
            isAuthenticated: true,
            isLoading: false,
          });
        };

        // Step 3: Authoritative server verification before rendering any role UI
        try {
          const response = await authApi.getMe();
          await applyAuthoritativeSession(response);
        } catch (getMeErr: any) {
          const status = getMeErr?.status ?? getMeErr?.response?.status;
          const isAuthError =
            status === 401 ||
            status === 403 ||
            getMeErr?.type === 'UNAUTHORIZED' ||
            getMeErr?.type === 'FORBIDDEN';

          if (isAuthError) {
            if (refreshToken) {
              try {
                const refreshRes = await authApi.refreshToken(refreshToken);
                const newRefreshToken = (refreshRes as any).refresh_token || refreshToken;
                await saveTokens(refreshRes.access_token, newRefreshToken, initialPortal);
                const retryResponse = await authApi.getMe();
                await applyAuthoritativeSession(retryResponse);
                return;
              } catch (refFail: any) {
                if (__DEV__) {
                  console.warn('[AUTH] Session refresh failed after auth rejection on getMe:', refFail);
                }
              }
            }
            // Auth failed and refresh did not succeed: clear stale credentials cleanly
            await clearTokens(initialPortal);
            await clearActivePortal(initialPortal);
            await clearUserCache(initialPortal);
            set({
              user: null,
              memberships: [],
              activeMembership: null,
              activePortal: null,
              isAuthenticated: false,
              isLoading: false,
            });
            return;
          }

          // Transient network/5xx error with a non-expired accessToken and cached user metadata:
          if (cachedSession?.user && accessToken && !isJwtExpired(accessToken)) {
            if (__DEV__) {
              console.warn('[AUTH] Offline or server glitch; restoring from validated cache:', getMeErr);
            }
            const isPlatformUser = Boolean(
              cachedSession.user.is_platform_admin || isPlatformAdminEmail(cachedSession.user.email)
            );
            const hasClubStaff = Boolean(cachedSession.memberships && cachedSession.memberships.length > 0);
            const resolvedPortal: AuthPortal = isPlatformUser
              ? 'platform'
              : hasClubStaff
                ? 'club'
                : 'player';

            await usePreferencesStore.getState().setActiveUser(cachedSession.user?.id ?? null);
            set({
              user: cachedSession.user,
              memberships: cachedSession.memberships || [],
              activeMembership: cachedSession.memberships?.[0] ?? null,
              activePortal: resolvedPortal,
              isAuthenticated: true,
              isLoading: false,
            });
            return;
          }

          set({ isLoading: false, isAuthenticated: false });
        }
      } catch (globalErr) {
        if (__DEV__) {
          console.warn('[AUTH] Initialization error:', globalErr);
        }
        set({ isLoading: false });
      }
    };

    _initializeInFlight = run().finally(() => {
      _initializeInFlight = null;
    });
    return _initializeInFlight;
  },

  /**
   * Login: authenticate with email and password.
   * Stores tokens securely, updates session state.
   */
  login: async (email: string, password: string) => {
    set({ isLoading: true, error: null });
    try {
      const response = await authApi.login(email, password);

      const isPlatformUser = Boolean(
        response.user.is_platform_admin || isPlatformAdminEmail(response.user.email)
      );
      const portal: AuthPortal = isPlatformUser
        ? 'platform'
        : response.memberships.length > 0
          ? 'club'
          : 'player';

      _onLogoutCallbacks.forEach((cb) => {
        try {
          cb();
        } catch {}
      });
      await saveActivePortal(portal);
      await saveTokens(response.access_token, response.refresh_token, portal);
      await saveUserCache(response.user, response.memberships, portal);
      await usePreferencesStore.getState().setActiveUser(response.user?.id ?? null);
      const activeMembership = response.memberships[0] ?? null;

      set({
        user: response.user,
        memberships: response.memberships,
        activeMembership,
        activePortal: portal,
        isAuthenticated: true,
        isLoading: false,
        error: null,
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Login failed';
      set({ isLoading: false, error: message, isAuthenticated: false });
      throw error;
    }
  },

  /**
   * Club Staff Login: backend automatically determines role from ClubMembership.
   * Rejects non-staff or disabled accounts with explicit messages.
   */
  loginClub: async (email: string, password: string) => {
    set({ isLoading: true, error: null });
    try {
      const response = await authApi.loginClub(email, password);
      _onLogoutCallbacks.forEach((cb) => {
        try {
          cb();
        } catch {}
      });
      await saveActivePortal('club');
      await saveTokens(response.access_token, response.refresh_token, 'club');
      await saveUserCache(response.user, response.memberships, 'club');
      await usePreferencesStore.getState().setActiveUser(response.user?.id ?? null);
      const activeMembership = response.memberships[0] ?? null;

      set({
        user: response.user,
        memberships: response.memberships,
        activeMembership,
        activePortal: 'club',
        isAuthenticated: true,
        isLoading: false,
        error: null,
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Club login failed';
      set({ isLoading: false, error: message, isAuthenticated: false });
      throw error;
    }
  },

  /**
   * Player Login: authenticates player account for player portal only.
   */
  loginPlayer: async (email: string, password: string) => {
    set({ isLoading: true, error: null });
    try {
      const response = await authApi.loginPlayer(email, password);
      const isPlatformUser = Boolean(
        response.user.is_platform_admin || isPlatformAdminEmail(response.user.email)
      );
      const hasClubStaff = Boolean(response.memberships && response.memberships.length > 0);
      const portal: AuthPortal = isPlatformUser
        ? 'platform'
        : hasClubStaff
          ? 'club'
          : 'player';
      const activeMembership = hasClubStaff ? response.memberships[0] ?? null : null;

      _onLogoutCallbacks.forEach((cb) => {
        try {
          cb();
        } catch {}
      });
      await saveActivePortal(portal);
      await saveTokens(response.access_token, response.refresh_token, portal);
      await saveUserCache(response.user, response.memberships || [], portal);
      await usePreferencesStore.getState().setActiveUser(response.user?.id ?? null);

      set({
        user: response.user,
        memberships: response.memberships || [],
        activeMembership,
        activePortal: portal,
        isAuthenticated: true,
        isLoading: false,
        error: null,
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Player login failed';
      set({ isLoading: false, error: message, isAuthenticated: false });
      throw error;
    }
  },

  /**
   * Platform Owner Login: authenticates platform owner account for administration only.
   * Dedicated administrative entry point.
   */
  loginPlatform: async (email: string, password: string) => {
    set({ isLoading: true, error: null });
    try {
      const response = await authApi.loginPlatform(email, password);
      _onLogoutCallbacks.forEach((cb) => {
        try {
          cb();
        } catch {}
      });
      await saveActivePortal('platform');
      await saveTokens(response.access_token, response.refresh_token, 'platform');
      await saveUserCache(response.user, [], 'platform');
      await usePreferencesStore.getState().setActiveUser(response.user?.id ?? null);

      set({
        user: response.user,
        memberships: [],
        activeMembership: null,
        activePortal: 'platform',
        isAuthenticated: true,
        isLoading: false,
        error: null,
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Platform login failed';
      set({ isLoading: false, error: message, isAuthenticated: false });
      throw error;
    }
  },

  /**
   * Player Self-Registration with complete Personal Info & Playing Details.
   */
  registerPlayer: async (payload: PlayerSignupPayload) => {
    set({ isLoading: true, error: null });
    try {
      const response = await authApi.registerPlayer(payload);
      _onLogoutCallbacks.forEach((cb) => {
        try {
          cb();
        } catch {}
      });
      await saveActivePortal('player');
      await saveTokens(response.access_token, response.refresh_token, 'player');
      await saveUserCache(response.user, [], 'player');
      await usePreferencesStore.getState().setActiveUser(response.user?.id ?? null);

      set({
        user: response.user,
        memberships: [],
        activeMembership: null,
        activePortal: 'player',
        isAuthenticated: true,
        isLoading: false,
        error: null,
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Registration failed';
      set({ isLoading: false, error: message, isAuthenticated: false });
      throw error;
    }
  },

  /**
   * Logout: clear tokens, flush query cache, and reset session state.
   */
  logout: async () => {
    const portalToClear = get().activePortal || (Platform.OS === 'web' ? resolveWebTargetPortal() : null);
    const currentRefresh = await getStoredRefreshToken();
    try {
      await authApi.logout(currentRefresh);
    } catch {
      // Best-effort backend session revocation; always clear local session even if offline
    }
    await clearTokens(portalToClear);
    await clearActivePortal(portalToClear);
    await clearUserCache(portalToClear);
    await usePreferencesStore.getState().setActiveUser(null);
    _onLogoutCallbacks.forEach((cb) => {
      try {
        cb();
      } catch (e) {
        if (__DEV__) {
          // eslint-disable-next-line no-console
          console.warn('Error during logout callback:', e);
        }
      }
    });
    set({
      user: null,
      memberships: [],
      activeMembership: null,
      activePortal: null,
      isAuthenticated: false,
      isLoading: false,
      error: null,
    });
  },

  logoutAllSessions: async () => {
    const portalToClear = get().activePortal || (Platform.OS === 'web' ? resolveWebTargetPortal() : null);
    try {
      await authApi.logoutAll();
    } catch {
      // Clear local credentials cleanly even if network fails
    }
    await clearTokens(portalToClear);
    await clearActivePortal(portalToClear);
    await clearUserCache(portalToClear);
    await usePreferencesStore.getState().setActiveUser(null);
    _onLogoutCallbacks.forEach((cb) => {
      try {
        cb();
      } catch {
        // Ignore callback failure on logout
      }
    });
    set({
      user: null,
      memberships: [],
      activeMembership: null,
      activePortal: null,
      isAuthenticated: false,
      isLoading: false,
      error: null,
    });
  },

  setActiveMembership: (membership: MembershipInfo) => {
    set({ activeMembership: membership });
  },

  setActivePortal: (portal: AuthPortal) => {
    saveActivePortal(portal);
    set({ activePortal: portal });
  },

  refreshMemberships: async () => {
    try {
      const response = await authApi.getMe();
      const currentActive = get().activeMembership;
      const validActive =
        currentActive && response.memberships.some((m) => m.membership_id === currentActive.membership_id)
          ? currentActive
          : response.memberships[0] ?? null;

      const isPlatformUser = Boolean(
        response.user.is_platform_admin || isPlatformAdminEmail(response.user.email)
      );
      const hasClubStaff = Boolean(response.memberships && response.memberships.length > 0);
      const resolvedPortal: AuthPortal = isPlatformUser
        ? 'platform'
        : hasClubStaff
          ? 'club'
          : 'player';

      const currentUser = get().user || response.user;
      if (currentUser) {
        await saveUserCache(currentUser, response.memberships, resolvedPortal);
      }
      await saveActivePortal(resolvedPortal);
      await usePreferencesStore.getState().setActiveUser(response.user?.id ?? null);

      set({
        user: response.user,
        memberships: response.memberships,
        activeMembership: validActive,
        activePortal: resolvedPortal,
      });
    } catch {
      // Ignore background refresh errors
    }
  },

  clearError: () => set({ error: null }),

}));
