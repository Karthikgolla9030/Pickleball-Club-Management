/**
 * Pure API & WebSocket base URL resolution helpers.
 * Shared across runtime app constants and unit tests.
 */

export const PRODUCTION_FALLBACK_API_BASE = 'https://pickleball-club-management.onrender.com';
export const WS_PATH_SUFFIX = '/api/v1/ws';

export interface UrlResolutionContext {
  isDev?: boolean;
  env?: Record<string, string | undefined>;
  windowOrigin?: string | null;
  expoHostUri?: string | null;
  warn?: (message: string) => void;
}

function isVercelHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return lower === 'vercel.app' || lower.endsWith('.vercel.app');
}

function isLocalHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return lower === 'localhost' || lower === '127.0.0.1' || lower === '[::1]';
}

function repairMissingSchemeColon(raw: string): { repaired: string; hadTypo: boolean } {
  const match = raw.match(/^(https?|wss?)\/\/(.+)$/i);
  if (match) {
    return { repaired: `${match[1].toLowerCase()}://${match[2]}`, hadTypo: true };
  }
  return { repaired: raw, hadTypo: false };
}

function normalizeHttpBaseUrl(
  rawUrl: string,
  isDev: boolean,
  warn: (message: string) => void
): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  const { repaired, hadTypo } = repairMissingSchemeColon(trimmed);
  if (hadTypo) {
    warn(`[URL Config Warning] Normalized malformed scheme in EXPO_PUBLIC_API_URL ("${trimmed}"). Add ":" after scheme.`);
  }

  let candidate = repaired;
  if (/^wss:\/\//i.test(candidate)) {
    warn('[URL Config Warning] EXPO_PUBLIC_API_URL uses wss://; converting to https:// for REST requests.');
    candidate = `https://${candidate.slice('wss://'.length)}`;
  } else if (/^ws:\/\//i.test(candidate)) {
    warn('[URL Config Warning] EXPO_PUBLIC_API_URL uses ws://; converting to http:// for REST requests.');
    candidate = `http://${candidate.slice('ws://'.length)}`;
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    warn(`[URL Config Error] Ignoring invalid EXPO_PUBLIC_API_URL ("${trimmed}").`);
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    warn(`[URL Config Error] Unsupported protocol "${parsed.protocol}" in EXPO_PUBLIC_API_URL.`);
    return null;
  }

  if (!isDev && isVercelHostname(parsed.hostname)) {
    warn('[URL Config Warning] Ignoring Vercel frontend origin in EXPO_PUBLIC_API_URL for backend traffic.');
    return null;
  }

  if (!isDev && isLocalHostname(parsed.hostname)) {
    warn(
      `[URL Config Warning] Production build is configured with local URL (${parsed.origin}). ` +
      'Browsers will block HTTP requests on HTTPS PWA deployments. ' +
      'Ensure EXPO_PUBLIC_API_URL is set to your production HTTPS backend.'
    );
  }

  let cleanPath = parsed.pathname.replace(/\/+$/, '');
  if (cleanPath.endsWith(WS_PATH_SUFFIX)) {
    cleanPath = cleanPath.slice(0, -WS_PATH_SUFFIX.length);
  } else if (cleanPath.endsWith('/api/v1')) {
    cleanPath = cleanPath.slice(0, -'/api/v1'.length);
  }

  return `${parsed.origin}${cleanPath}`;
}

function normalizeExplicitWsUrl(
  rawUrl: string,
  isDev: boolean,
  warn: (message: string) => void
): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  const { repaired, hadTypo } = repairMissingSchemeColon(trimmed);
  if (hadTypo) {
    warn(`[URL Config Warning] Normalized malformed scheme in EXPO_PUBLIC_WS_URL ("${trimmed}"). Add ":" after scheme.`);
  }

  let candidate = repaired;
  if (/^https:\/\//i.test(candidate)) {
    candidate = `wss://${candidate.slice('https://'.length)}`;
  } else if (/^http:\/\//i.test(candidate)) {
    candidate = `ws://${candidate.slice('http://'.length)}`;
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    warn(`[URL Config Error] Ignoring invalid EXPO_PUBLIC_WS_URL ("${trimmed}").`);
    return null;
  }

  if (parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:') {
    warn(`[URL Config Error] Unsupported protocol "${parsed.protocol}" in EXPO_PUBLIC_WS_URL.`);
    return null;
  }

  if (!isDev && isVercelHostname(parsed.hostname)) {
    warn('[URL Config Warning] Vercel frontend origin cannot be used as the production WebSocket backend.');
    return null;
  }

  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  const finalPath = cleanPath === '' ? WS_PATH_SUFFIX : cleanPath;
  return `${parsed.protocol}//${parsed.host}${finalPath}${parsed.search}`;
}

export function httpToWsBase(httpUrl: string): string {
  const parsed = new URL(httpUrl);
  const wsProtocol = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  return `${wsProtocol}//${parsed.host}${cleanPath}`;
}

export function resolveApiBaseWithContext(ctx: UrlResolutionContext = {}): string {
  const env = ctx.env ?? {};
  const isDev = ctx.isDev ?? false;
  const warn = ctx.warn ?? ((msg: string) => console.warn(msg));

  // 1. Explicit EXPO_PUBLIC_API_URL
  const envUrl = env.EXPO_PUBLIC_API_URL?.trim();
  if (envUrl) {
    const normalized = normalizeHttpBaseUrl(envUrl, isDev, warn);
    if (normalized) {
      return normalized;
    }
  }

  // 2. Production fallback: never use Vercel frontend origin or empty string as backend host
  if (!isDev) {
    if (ctx.windowOrigin && /^https?:\/\//i.test(ctx.windowOrigin)) {
      try {
        const originHost = new URL(ctx.windowOrigin).hostname;
        if (isVercelHostname(originHost)) {
          return PRODUCTION_FALLBACK_API_BASE;
        }
      } catch {
        // Ignore unparseable origin
      }
    }
    return PRODUCTION_FALLBACK_API_BASE;
  }

  // 3. Local Development: Derive from Expo hostUri (skip tunnels and localhost)
  const hostUri = ctx.expoHostUri?.trim();
  if (hostUri && !hostUri.includes('.exp.direct') && !hostUri.includes('ngrok')) {
    const ip = hostUri.split(':')[0];
    if (ip && ip !== 'localhost' && ip !== '127.0.0.1') {
      return `http://${ip}:8000`;
    }
  }

  // 4. Local Development Fallback
  return PRODUCTION_FALLBACK_API_BASE;
}

export function resolveWsEndpointWithContext(ctx: UrlResolutionContext = {}): string {
  const env = ctx.env ?? {};
  const isDev = ctx.isDev ?? false;
  const warn = ctx.warn ?? ((msg: string) => console.warn(msg));

  // 1. Explicit EXPO_PUBLIC_WS_URL takes precedence when valid (and non-Vercel in prod)
  const explicitWs = env.EXPO_PUBLIC_WS_URL?.trim();
  if (explicitWs) {
    const normalizedWs = normalizeExplicitWsUrl(explicitWs, isDev, warn);
    if (normalizedWs) {
      return normalizedWs;
    }
  }

  // 2. Derive consistently from resolved HTTP API base (guaranteed non-Vercel fallback in production)
  const apiBase = resolveApiBaseWithContext(ctx);
  try {
    const parsed = new URL(apiBase);
    if (!isDev && isVercelHostname(parsed.hostname)) {
      return `${httpToWsBase(PRODUCTION_FALLBACK_API_BASE)}${WS_PATH_SUFFIX}`;
    }
    return `${httpToWsBase(apiBase)}${WS_PATH_SUFFIX}`;
  } catch {
    return `${httpToWsBase(PRODUCTION_FALLBACK_API_BASE)}${WS_PATH_SUFFIX}`;
  }
}
