/* eslint-disable no-console */
/**
 * Aught2 Pickleball — Centralized API Client
 *
 * All API communication goes through this client.
 * Features:
 *   - Centralized base URL (from environment)
 *   - Authorization header injection
 *   - Typed error handling
 *   - Timeout handling
 *   - Token refresh support (via interceptor pattern)
 *   - Never exposes stack traces to users
 */

import { API_ENDPOINTS, APP_CONFIG } from '@/constants';
import type { ApiError, ApiErrorType } from '@/types';

// ─── Typed API Error ──────────────────────────────────────────────────────────

export class ApiClientError extends Error {
  public readonly type: ApiErrorType;
  public readonly status: number | undefined;
  public readonly detail: string;
  public readonly isApiClientError = true;

  constructor(message: string, type: ApiErrorType, status?: number) {
    super(message);
    this.name = 'ApiClientError';
    this.type = type;
    this.status = status;
    this.detail = message;
    Object.setPrototypeOf(this, ApiClientError.prototype);
  }
}

function classifyError(status: number): ApiErrorType {
  switch (status) {
    case 401: return 'UNAUTHORIZED';
    case 403: return 'FORBIDDEN';
    case 404: return 'NOT_FOUND';
    case 409: return 'CONFLICT';
    case 422: return 'VALIDATION_ERROR';
    case 429: return 'RATE_LIMITED';
    default:
      return status >= 500 ? 'SERVER_ERROR' : 'UNKNOWN_ERROR';
  }
}

async function extractErrorDetail(response: Response): Promise<string> {
  try {
    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('text/html')) {
      if (response.status === 502 || response.status === 503 || response.status === 504) {
        return 'The backend service was waking up from idle sleep (HTTP 502 Bad Gateway). The server is active now — please try again.';
      }
      if (response.status === 429) {
        return 'The backend service is currently receiving too many requests (HTTP 429 Too Many Requests). Please wait a moment and try again.';
      }
      return `Backend server returned an HTML page (HTTP ${response.status}) instead of API data. Please ensure the backend is running.`;
    }
    const json = (await response.json()) as any;
    if (typeof json.detail === 'string') return json.detail;
    if (json.detail && typeof json.detail === 'object' && !Array.isArray(json.detail)) {
      if (typeof json.detail.message === 'string') return json.detail.message;
      if (typeof json.detail.detail === 'string') return json.detail.detail;
    }
    if (Array.isArray(json.detail)) {
      return json.detail.map((e: any) => e.msg).join('; ');
    }
    return `HTTP ${response.status}`;
  } catch {
    return `HTTP ${response.status}`;
  }
}

export function isJwtExpired(token: string): boolean {
  try {
    if (!token || typeof token !== 'string') return true;
    const parts = token.split('.');
    if (parts.length !== 3) return true;
    let base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    while (base64.length % 4) {
      base64 += '=';
    }
    let jsonPayload = '';
    if (typeof atob === 'function') {
      const binaryStr = atob(base64);
      jsonPayload = decodeURIComponent(
        binaryStr
          .split('')
          .map((c) => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2))
          .join('')
      );
    } else if (typeof globalThis !== 'undefined' && (globalThis as any).Buffer) {
      jsonPayload = (globalThis as any).Buffer.from(base64, 'base64').toString('utf8');
    }
    if (!jsonPayload) return true;
    const parsed = JSON.parse(jsonPayload);
    if (!parsed.exp) return false;
    // 30s buffer before expiration
    return Date.now() >= (parsed.exp * 1000 - 30000);
  } catch {
    return true;
  }
}

// ─── Token Provider & Refresh Interceptor ─────────────────────────────────────
// Injected from the auth store — avoids circular imports.

let _getAccessToken: (() => Promise<string | null>) | null = null;
let _refreshTokenHandler: (() => Promise<string | null>) | null = null;
let _refreshPromise: Promise<string | null> | null = null;
let _refreshCooldownUntil = 0;
let _refreshFailureStreak = 0;
let _rateLimitCooldownUntil: Record<string, number> = {};

export function clearRefreshCooldown(): void {
  _refreshCooldownUntil = 0;
  _refreshFailureStreak = 0;
}

export function setTokenProvider(provider: () => Promise<string | null>): void {
  _getAccessToken = provider;
}

export function setTokenRefreshHandler(handler: () => Promise<string | null>): void {
  _refreshTokenHandler = handler;
}

export async function refreshAccessTokenSingleFlight(): Promise<string | null> {
  if (!_refreshTokenHandler) return null;

  if (Date.now() < _refreshCooldownUntil) {
    return null;
  }

  if (!_refreshPromise) {
    _refreshPromise = _refreshTokenHandler()
      .then((newToken) => {
        if (newToken) {
          _refreshCooldownUntil = 0;
          _refreshFailureStreak = 0;
        } else {
          const backoffMs = Math.min(30000, 8000 * Math.pow(2, Math.min(_refreshFailureStreak, 2)));
          _refreshFailureStreak += 1;
          _refreshCooldownUntil = Date.now() + backoffMs;
        }
        return newToken;
      })
      .catch((err) => {
        const backoffMs = Math.min(30000, 8000 * Math.pow(2, Math.min(_refreshFailureStreak, 2)));
        _refreshFailureStreak += 1;
        _refreshCooldownUntil = Date.now() + backoffMs;
        throw err;
      })
      .finally(() => {
        _refreshPromise = null;
      });
  }

  return _refreshPromise;
}

export async function getAccessToken(): Promise<string | null> {
  return _getAccessToken ? await _getAccessToken() : null;
}

export async function getValidAccessToken(): Promise<string | null> {
  let token = _getAccessToken ? await _getAccessToken() : null;
  if (!token) return null;

  if (isJwtExpired(token)) {
    if (_refreshTokenHandler) {
      try {
        const refreshed = await refreshAccessTokenSingleFlight();
        if (refreshed && !isJwtExpired(refreshed)) {
          return refreshed;
        }
      } catch (e) {
        console.warn('[AUTH] Proactive token refresh failed:', e);
      }
    }
    // Token is expired and refresh failed: return null so callers don't use an expired token
    return null;
  }
  return token;
}

// ─── Core Request Function ────────────────────────────────────────────────────

async function request<T>(
  url: string,
  options: RequestInit = {},
  requireAuth = true,
  isRetry = false,
): Promise<T> {
  const controller = new AbortController();

  if (options.signal) {
    if (options.signal.aborted) {
      controller.abort();
    } else {
      options.signal.addEventListener('abort', () => controller.abort());
    }
  }

  // Mutations (write operations) get a longer timeout because score saving
  // triggers DB transactions, standings calculations, and tournament completion checks.
  const method = (options.method || 'GET').toUpperCase();
  const isMutation = method !== 'GET' && method !== 'HEAD';
  const timeoutMs = isMutation ? APP_CONFIG.API_MUTATION_TIMEOUT_MS : APP_CONFIG.API_TIMEOUT_MS;

  let timedOut = false;
  const timeoutId = setTimeout(
    () => {
      timedOut = true;
      controller.abort();
    },
    timeoutMs,
  );

  try {
    const isFormData =
      (typeof FormData !== 'undefined' && options.body instanceof FormData) ||
      (options.body && typeof options.body === 'object' && typeof (options.body as any).append === 'function');

    const fullUrl =
      url.startsWith('http://') || url.startsWith('https://')
        ? url
        : `${API_ENDPOINTS.BASE}${url.startsWith('/') ? '' : '/'}${url}`;

    const headers: Record<string, string> = {
      Accept: 'application/json',
      ...(fullUrl.includes('.loca.lt') ? { 'Bypass-Tunnel-Reminder': 'true' } : {}),
      ...(options.headers as Record<string, string>),
    };

    const hasBody = options.body !== undefined && options.body !== null;
    if (!isFormData && hasBody && method !== 'GET' && method !== 'HEAD' && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }

    const isBootstrapRead =
      method === 'GET' &&
      (url.includes('/platform/branding') || url.includes('/platform/banners'));
    const rateLimitBucket = isBootstrapRead ? 'platform_bootstrap' : '';
    if (rateLimitBucket && Date.now() < (_rateLimitCooldownUntil[rateLimitBucket] || 0)) {
      throw new ApiClientError(
        'Temporarily backing off after rate limit. Please try again in a moment.',
        'RATE_LIMITED',
        429,
      );
    }

    if (requireAuth) {
      let token = _getAccessToken ? await _getAccessToken() : null;

      // Proactive refresh: if token is missing or expired, attempt single-flight refresh before sending request
      if ((!token || isJwtExpired(token)) && _refreshTokenHandler && !isRetry) {
        try {
          const refreshed = await refreshAccessTokenSingleFlight();
          if (refreshed) {
            token = refreshed;
          }
        } catch (e) {
          console.warn('[AUTH] Proactive token refresh failed:', e);
        }
      }

      if (token && isJwtExpired(token)) {
        token = null;
      }

      if (token) {
        headers['Authorization'] = `Bearer ${token}`;
      } else if (!isRetry) {
        // If auth is strictly required and no valid token could be obtained, fail early with clear message
        throw new ApiClientError('Not authenticated. Please sign in to continue.', 'UNAUTHORIZED', 401);
      }
    }

    if (__DEV__) console.log(`[API REQUEST] ${method} ${fullUrl}`);
    const response = await fetch(fullUrl, {
      ...options,
      cache: options.cache ?? 'no-store',
      headers,
      signal: controller.signal,
    });
    if (__DEV__) console.log(`[API RESPONSE] ${response.status} ${fullUrl}`);

    // If 401 Unauthorized and auth was required, attempt token refresh once (skipped on refresh endpoint itself)
    if (
      response.status === 401 &&
      requireAuth &&
      !isRetry &&
      _refreshTokenHandler &&
      !url.includes('/auth/refresh')
    ) {
      if (__DEV__) console.log(`[AUTH] 401 received for ${fullUrl}. Attempting token refresh...`);
      try {
        const newToken = await refreshAccessTokenSingleFlight();
        if (newToken) {
          if (__DEV__) console.log(`[AUTH] Token refreshed successfully. Retrying ${url}...`);
          const retryOptions: RequestInit = {
            ...options,
            headers: {
              ...(options.headers as Record<string, string>),
              Authorization: `Bearer ${newToken}`,
            },
          };
          return await request<T>(url, retryOptions, requireAuth, true);
        }
      } catch (refreshErr) {
        console.warn(`[AUTH] Token refresh failed for ${url}:`, refreshErr);
      }
    }

    // Cold-start retry for 502/503/504 Bad Gateway (Render container spinning up)
    if ((response.status === 502 || response.status === 503 || response.status === 504) && !isRetry) {
      if (__DEV__) console.log(`[API GATEWAY ${response.status}] Backend cold-start detected on ${url}. Retrying in 2.5s...`);
      await new Promise((resolve) => setTimeout(resolve, 2500));
      return await request<T>(url, options, requireAuth, true);
    }

    // Respect HTTP 429 Too Many Requests instead of immediately re-flooding the endpoint
    if (response.status === 429) {
      const retryAfter = response.headers.get('retry-after');
      const waitSec = retryAfter ? parseFloat(retryAfter) : 15;
      const cooldownMs = Math.min(Math.max((isNaN(waitSec) ? 15 : waitSec) * 1000, 5000), 60000);
      if (rateLimitBucket) {
        _rateLimitCooldownUntil[rateLimitBucket] = Date.now() + cooldownMs;
      }
      if (url.includes('/auth/refresh')) {
        _refreshCooldownUntil = Math.max(_refreshCooldownUntil, Date.now() + cooldownMs);
      }
    }

    if (!response.ok) {
      const detail = await extractErrorDetail(response);
      throw new ApiClientError(detail, classifyError(response.status), response.status);
    }

    // 204 No Content
    if (response.status === 204) {
      return undefined as T;
    }

    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('text/html')) {
      throw new ApiClientError(
        'Server returned HTML instead of API data. Please verify the backend server and tunnel are running.',
        'SERVER_ERROR',
        502
      );
    }

    return response.json() as Promise<T>;
  } catch (error) {
    if (
      error instanceof ApiClientError ||
      (error as any)?.name === 'ApiClientError' ||
      (error as any)?.isApiClientError
    ) {
      const apiErr = error as ApiClientError;
      // 401 is expected when restoring session with an expired/invalid token or checking auth
      if (__DEV__) {
        if (apiErr.status === 401 || apiErr.type === 'UNAUTHORIZED') {
          console.log(`[AUTH] Session unauthenticated (${url}): ${apiErr.message}`);
        } else {
          console.log(`[API ${apiErr.status || 'ERR'}] ${options.method || 'GET'} ${url}: ${apiErr.message}`);
        }
      }
      throw error;
    }

    const isCancel =
      (error as Error).name === 'AbortError' ||
      String(error).includes('canceled') ||
      String(error).includes('aborted');

    if (isCancel) {
      if (__DEV__) console.log(`[API CANCELLED] ${options.method || 'GET'} ${url}${timedOut ? ' (Timed Out)' : ''}`);
      if (timedOut) {
        throw new ApiClientError(
          'The server is taking longer than expected to respond (it may be waking up from cold start). Please try again in a moment.',
          'NETWORK_ERROR'
        );
      }
      throw new ApiClientError(
        "Couldn't confirm the request completed. Please check the result and try again if needed.",
        'NETWORK_ERROR'
      );
    }

    // Transient network connection drops / resets (e.g. Render container recycling, ERR_CONNECTION_RESET, Failed to fetch)
    const isNetworkFetchError =
      error instanceof TypeError ||
      String(error).includes('Failed to fetch') ||
      String(error).includes('NetworkError') ||
      String(error).includes('Network request failed') ||
      String(error).includes('Load failed');

    const isBackgroundBootstrapGet =
      method === 'GET' &&
      (url.includes('/platform/branding') || url.includes('/platform/banners'));

    if (isNetworkFetchError && isBackgroundBootstrapGet) {
      _rateLimitCooldownUntil['platform_bootstrap'] = Date.now() + 15000;
    }

    // Never auto-retry non-idempotent mutations (e.g. POST /auth/refresh, /auth/*/login)
    // on transient/CORS network failures; only retry idempotent GET reads once.
    if (
      isNetworkFetchError &&
      method === 'GET' &&
      !isRetry &&
      !timedOut &&
      !isBackgroundBootstrapGet
    ) {
      if (__DEV__) console.log(`[API NETWORK RETRY] Transient network connection reset on ${method} ${url}. Retrying in 2.5s...`);
      await new Promise((resolve) => setTimeout(resolve, 2500));
      return await request<T>(url, options, requireAuth, true);
    }

    console.warn(`[API FAILED] ${options.method || 'GET'} ${url}:`, error);

    throw new ApiClientError(
      'A network error occurred. Please check your connection and try again.',
      'NETWORK_ERROR',
    );
  } finally {
    clearTimeout(timeoutId);
  }
}

// ─── Public HTTP Methods ──────────────────────────────────────────────────────

export const apiClient = {
  get<T>(url: string, requireAuth = true, signal?: AbortSignal): Promise<T> {
    return request<T>(url, { method: 'GET', signal }, requireAuth);
  },

  post<T>(url: string, body: unknown, requireAuth = true): Promise<T> {
    return request<T>(
      url,
      { method: 'POST', body: JSON.stringify(body) },
      requireAuth,
    );
  },

  put<T>(url: string, body: unknown, requireAuth = true): Promise<T> {
    return request<T>(
      url,
      { method: 'PUT', body: JSON.stringify(body) },
      requireAuth,
    );
  },

  patch<T>(url: string, body: unknown, requireAuth = true): Promise<T> {
    return request<T>(
      url,
      { method: 'PATCH', body: JSON.stringify(body) },
      requireAuth,
    );
  },

  upload<T>(url: string, formData: FormData, requireAuth = true): Promise<T> {
    return request<T>(
      url,
      {
        method: 'POST',
        body: formData,
      },
      requireAuth,
    );
  },

  delete<T>(url: string, requireAuth = true): Promise<T> {
    return request<T>(url, { method: 'DELETE' }, requireAuth);
  },

  getAccessToken(): Promise<string | null> {
    return _getAccessToken ? _getAccessToken() : Promise.resolve(null);
  },

  _getAccessToken(): Promise<string | null> {
    return _getAccessToken ? _getAccessToken() : Promise.resolve(null);
  },
};
