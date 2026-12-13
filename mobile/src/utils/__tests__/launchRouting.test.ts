/**
 * Unit tests for centralized launch and authentication routing helpers.
 */

import {
  getDefaultHomeForRole,
  resolveRoleContext,
  resolveUnauthenticatedRedirectTarget,
} from '../navigationHelpers';

function assert(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(`Launch routing test assertion failed: ${message}`);
  }
}

export function runLaunchRoutingTests(): void {
  // 1. Cold launch at root '/' with no session -> Welcome
  const freshRoot = resolveUnauthenticatedRedirectTarget({
    isInitialLaunch: true,
    rootSegment: 'index',
    currentUrl: '/',
  });
  assert(freshRoot?.pathname === '/(auth)/welcome', 'Root launch must go to Welcome');

  // 2. Cold launch on stale '/player' or '/club-portal' (expired session / PWA restore) -> Welcome (NOT Sign In)
  const stalePlayer = resolveUnauthenticatedRedirectTarget({
    isInitialLaunch: true,
    rootSegment: 'player',
    currentUrl: '/player/bookings',
  });
  assert(stalePlayer?.pathname === '/(auth)/welcome', 'Expired/stale player launch must go to Welcome');

  const staleClub = resolveUnauthenticatedRedirectTarget({
    isInitialLaunch: true,
    rootSegment: 'club-portal',
    currentUrl: '/club-portal/courts',
  });
  assert(staleClub?.pathname === '/(auth)/welcome', 'Expired/stale club launch must go to Welcome');

  // 3. Explicit auth & public routes stay put
  for (const seg of ['welcome', 'experience', 'login', 'register', 'register-club']) {
    const res = resolveUnauthenticatedRedirectTarget({
      isInitialLaunch: true,
      rootSegment: '(auth)',
      secondSegment: seg,
      currentUrl: `/${seg}`,
    });
    assert(res === null, `Explicit auth route /${seg} must not redirect`);
  }

  const publicClub = resolveUnauthenticatedRedirectTarget({
    isInitialLaunch: true,
    rootSegment: 'club',
    currentUrl: '/club/dink-buddies',
  });
  assert(publicClub === null, 'Public club route must not redirect');

  // 4. Post-launch auth-required action on protected route -> Sign In with redirect preserved
  const postLaunchPlayer = resolveUnauthenticatedRedirectTarget({
    isInitialLaunch: false,
    rootSegment: 'player',
    currentUrl: '/player/bookings',
  });
  assert(
    postLaunchPlayer?.pathname === '/(auth)/login' &&
      postLaunchPlayer.params?.portal === 'player' &&
      postLaunchPlayer.params?.redirect === '/player/bookings',
    'In-session unauthenticated protected navigation must go to Sign In with redirect'
  );

  // 5. Role-based homes
  assert(
    getDefaultHomeForRole(
      resolveRoleContext({
        isAuthenticated: true,
        user: { email: 'admin@pickleball.com', is_platform_admin: true },
        memberships: [],
      })
    ) === '/platform',
    'Platform Admin must resolve to /platform'
  );

  assert(
    getDefaultHomeForRole(
      resolveRoleContext({
        isAuthenticated: true,
        user: { email: 'owner@club.com' },
        memberships: [{ role: 'club_owner' } as any],
      })
    ) === '/club-portal',
    'Club Owner must resolve to /club-portal'
  );

  assert(
    getDefaultHomeForRole(
      resolveRoleContext({
        isAuthenticated: true,
        user: { email: 'td@club.com' },
        memberships: [{ role: 'tournament_director' } as any],
      })
    ) === '/club-portal',
    'Tournament Director must resolve to /club-portal'
  );

  assert(
    getDefaultHomeForRole(
      resolveRoleContext({
        isAuthenticated: true,
        user: { email: 'player@test.com' },
        memberships: [],
      })
    ) === '/player',
    'Player must resolve to /player'
  );
}
