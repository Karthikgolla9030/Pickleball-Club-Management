import {
  PRODUCTION_FALLBACK_API_BASE,
  httpToWsBase,
  resolveApiBaseWithContext,
  resolveWsEndpointWithContext,
} from '../urlResolution';

function assert(condition: boolean, msg: string): void {
  if (!condition) {
    throw new Error(`Test assertion failed: ${msg}`);
  }
}

function assertEqual<T>(actual: T, expected: T, msg: string): void {
  if (actual !== expected) {
    throw new Error(`${msg}: expected "${String(expected)}", got "${String(actual)}"`);
  }
}

export function runUrlResolutionTests(): number {
  let passed = 0;

  // 1. Explicit EXPO_PUBLIC_WS_URL takes precedence
  {
    const warnings: string[] = [];
    const ws = resolveWsEndpointWithContext({
      isDev: false,
      env: {
        EXPO_PUBLIC_API_URL: 'https://api.example.com',
        EXPO_PUBLIC_WS_URL: 'wss://ws.custom-backend.com/api/v1/ws/',
      },
      warn: (m) => warnings.push(m),
    });
    assertEqual(ws, 'wss://ws.custom-backend.com/api/v1/ws', 'explicit EXPO_PUBLIC_WS_URL');
    assertEqual(warnings.length, 0, 'explicit valid WS URL emits zero warnings');
    passed++;
  }

  // 2. Derive WebSocket URL consistently from EXPO_PUBLIC_API_URL
  {
    const ctx = {
      isDev: false,
      env: { EXPO_PUBLIC_API_URL: 'https://pickleball-club-management.onrender.com/' },
    };
    assertEqual(
      resolveApiBaseWithContext(ctx),
      'https://pickleball-club-management.onrender.com',
      'derived API base'
    );
    assertEqual(
      resolveWsEndpointWithContext(ctx),
      'wss://pickleball-club-management.onrender.com/api/v1/ws',
      'derived WS URL'
    );
    passed++;
  }

  // 3. Production fallback when both env vars are missing on Vercel
  {
    const ctx = {
      isDev: false,
      env: {},
      windowOrigin: 'https://pickleball-club-management.vercel.app',
    };
    const api = resolveApiBaseWithContext(ctx);
    const ws = resolveWsEndpointWithContext(ctx);
    assertEqual(api, PRODUCTION_FALLBACK_API_BASE, 'missing prod env API fallback');
    assertEqual(ws, 'wss://pickleball-club-management.onrender.com/api/v1/ws', 'missing prod env WS fallback');
    assert(!ws.includes('.vercel.app'), 'WS must not use vercel.app origin');
    passed++;
  }

  // 4. Protocol conversion HTTPS -> WSS and HTTP -> WS
  {
    assertEqual(httpToWsBase('https://api.myclub.com'), 'wss://api.myclub.com', 'https -> wss');
    assertEqual(httpToWsBase('http://192.168.1.40:8000/'), 'ws://192.168.1.40:8000', 'http -> ws');
    assertEqual(
      resolveWsEndpointWithContext({
        isDev: true,
        env: { EXPO_PUBLIC_API_URL: 'http://10.0.2.2:8000' },
      }),
      'ws://10.0.2.2:8000/api/v1/ws',
      'http API URL converts cleanly to ws WS URL'
    );
    passed++;
  }

  // 5. Never use Vercel frontend origin as production API or WS backend even when misconfigured
  {
    const warnings: string[] = [];
    const ctx = {
      isDev: false,
      env: {
        EXPO_PUBLIC_API_URL: 'https://pickleball-club-management-pr99.vercel.app',
        EXPO_PUBLIC_WS_URL: 'wss://pickleball-club-management.vercel.app/api/v1/ws',
      },
      windowOrigin: 'https://pickleball-club-management.vercel.app',
      warn: (m: string) => warnings.push(m),
    };
    assertEqual(resolveApiBaseWithContext(ctx), PRODUCTION_FALLBACK_API_BASE, 'reject vercel API in prod');
    assertEqual(
      resolveWsEndpointWithContext(ctx),
      'wss://pickleball-club-management.onrender.com/api/v1/ws',
      'reject vercel WS in prod'
    );
    assert(warnings.length >= 1, 'misconfigured vercel backend should log warning');
    passed++;
  }

  // 6. Preserve local development behavior for localhost and Expo LAN hostUri
  {
    const localhostCtx = {
      isDev: true,
      env: { EXPO_PUBLIC_API_URL: 'http://localhost:8000' },
    };
    assertEqual(resolveApiBaseWithContext(localhostCtx), 'http://localhost:8000', 'dev localhost API');
    assertEqual(resolveWsEndpointWithContext(localhostCtx), 'ws://localhost:8000/api/v1/ws', 'dev localhost WS');

    const lanCtx = {
      isDev: true,
      env: {},
      expoHostUri: '192.168.1.55:8081',
    };
    assertEqual(resolveApiBaseWithContext(lanCtx), 'http://192.168.1.55:8000', 'dev LAN hostUri API');
    assertEqual(resolveWsEndpointWithContext(lanCtx), 'ws://192.168.1.55:8000/api/v1/ws', 'dev LAN hostUri WS');

    const devLocalhostHostCtx = {
      isDev: true,
      env: {},
      expoHostUri: 'localhost:8081',
    };
    assertEqual(resolveApiBaseWithContext(devLocalhostHostCtx), PRODUCTION_FALLBACK_API_BASE, 'dev localhost fallback API');
    assertEqual(
      resolveWsEndpointWithContext(devLocalhostHostCtx),
      'wss://pickleball-club-management.onrender.com/api/v1/ws',
      'dev localhost fallback WS'
    );
    passed++;
  }

  // 7. Incorrect configuration repair and fallback
  {
    // Missing colon typo: "https//..."
    const typoWarnings: string[] = [];
    const typoCtx = {
      isDev: false,
      env: { EXPO_PUBLIC_API_URL: 'https//pickleball-club-management.onrender.com' },
      warn: (m: string) => typoWarnings.push(m),
    };
    assertEqual(
      resolveApiBaseWithContext(typoCtx),
      'https://pickleball-club-management.onrender.com',
      'repairs missing colon typo for API'
    );
    assertEqual(
      resolveWsEndpointWithContext(typoCtx),
      'wss://pickleball-club-management.onrender.com/api/v1/ws',
      'repairs missing colon typo for WS'
    );
    assert(typoWarnings.length >= 1, 'missing colon typo should emit warning');

    // Accidentally setting EXPO_PUBLIC_API_URL to wss://.../api/v1/ws
    const wsInApiWarnings: string[] = [];
    const wsInApiCtx = {
      isDev: false,
      env: { EXPO_PUBLIC_API_URL: 'wss://pickleball-club-management.onrender.com/api/v1/ws' },
      warn: (m: string) => wsInApiWarnings.push(m),
    };
    assertEqual(
      resolveApiBaseWithContext(wsInApiCtx),
      'https://pickleball-club-management.onrender.com',
      'normalizes wss://.../api/v1/ws in EXPO_PUBLIC_API_URL'
    );
    assertEqual(
      resolveWsEndpointWithContext(wsInApiCtx),
      'wss://pickleball-club-management.onrender.com/api/v1/ws',
      'normalizes WS derived from wss://.../api/v1/ws'
    );
    assert(wsInApiWarnings.length >= 1, 'wss in EXPO_PUBLIC_API_URL should emit warning');

    // Completely invalid URLs fall back cleanly
    const garbageWarnings: string[] = [];
    const garbageCtx = {
      isDev: false,
      env: {
        EXPO_PUBLIC_API_URL: 'not a valid url',
        EXPO_PUBLIC_WS_URL: 'ftp://invalid.example.com',
      },
      warn: (m: string) => garbageWarnings.push(m),
    };
    assertEqual(resolveApiBaseWithContext(garbageCtx), PRODUCTION_FALLBACK_API_BASE, 'invalid API URL fallback');
    assertEqual(
      resolveWsEndpointWithContext(garbageCtx),
      'wss://pickleball-club-management.onrender.com/api/v1/ws',
      'invalid WS URL fallback'
    );
    assert(garbageWarnings.length >= 2, 'invalid URLs should emit warnings');
    passed++;
  }

  return passed;
}

declare const require: { main?: unknown } | undefined;
declare const module: unknown;

if (typeof require !== 'undefined' && typeof module !== 'undefined' && require.main === module) {
  const count = runUrlResolutionTests();
  // eslint-disable-next-line no-console
  console.log(`Passed ${count} URL resolution test groups.`);
}
