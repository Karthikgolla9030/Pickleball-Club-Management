/**
 * Auth API service — wraps auth endpoints.
 * No role is ever sent to the backend from here.
 */

import { API_ENDPOINTS } from '@/constants';
import type { AuthResponse, PlayerSignupPayload, TokenRefreshResponse } from '@/types';
import { apiClient } from './client';

export const authApi = {
  /**
   * Login with email and password (generic).
   */
  login(email: string, password: string): Promise<AuthResponse> {
    return apiClient.post<AuthResponse>(
      API_ENDPOINTS.AUTH_LOGIN,
      { email, password },
      false, // No auth header for login
    );
  },

  /**
   * Club Staff Login: backend automatically determines role from ClubMembership.
   * Throws 403 if user has no club staff access or account is disabled.
   */
  loginClub(email: string, password: string): Promise<AuthResponse> {
    return apiClient.post<AuthResponse>(
      API_ENDPOINTS.AUTH_CLUB_LOGIN,
      { email, password },
      false,
    );
  },

  /**
   * Player Login: enters Player portal only.
   */
  loginPlayer(email: string, password: string): Promise<AuthResponse> {
    return apiClient.post<AuthResponse>(
      API_ENDPOINTS.AUTH_PLAYER_LOGIN,
      { email, password },
      false,
    );
  },

  /**
   * Player Self-Registration with complete identity and playing details.
   */
  registerPlayer(payload: PlayerSignupPayload): Promise<AuthResponse> {
    return apiClient.post<AuthResponse>(
      API_ENDPOINTS.AUTH_PLAYER_REGISTER,
      payload,
      false,
    );
  },

  /**
   * Platform Owner Login: enters Platform Administration only.
   */
  loginPlatform(email: string, password: string): Promise<AuthResponse> {
    return apiClient.post<AuthResponse>(
      '/api/v1/auth/platform/login',
      { email, password },
      false,
    );
  },

  /**
   * Exchange refresh token for new access token.
   */
  refreshToken(refreshToken: string): Promise<TokenRefreshResponse> {
    return apiClient.post<TokenRefreshResponse>(
      API_ENDPOINTS.AUTH_REFRESH,
      { refresh_token: refreshToken },
      false, // Uses refresh token, not access token
    );
  },

  /**
   * Get current user profile and memberships using access token.
   * Used to restore session on app launch.
   */
  getMe(): Promise<AuthResponse> {
    return apiClient.get<AuthResponse>(API_ENDPOINTS.AUTH_ME, true);
  },

  /**
   * Request a short-lived, single-use opaque ticket for authenticating WebSocket handshakes.
   * Avoids passing long-lived JWT access tokens in WebSocket URL query parameters.
   */
  createWsTicket(): Promise<{ ticket: string; expires_in_seconds: number }> {
    return apiClient.post<{ ticket: string; expires_in_seconds: number }>(
      `${API_ENDPOINTS.BASE}/api/v1/auth/ws-ticket`,
      {},
      true
    );
  },

  /**
   * Revoke current device session on the server while keeping other devices active.
   */
  logout(refreshToken?: string | null): Promise<{ status: string; message: string }> {
    return apiClient.post<{ status: string; message: string }>(
      `${API_ENDPOINTS.BASE}/api/v1/auth/logout`,
      refreshToken ? { refresh_token: refreshToken } : {},
      true
    );
  },

  /**
   * Revoke every active session, access token, and refresh token across all devices.
   */
  logoutAll(): Promise<{ status: string; message: string }> {
    return apiClient.post<{ status: string; message: string }>(
      `${API_ENDPOINTS.BASE}/api/v1/auth/logout-all`,
      {},
      true
    );
  },

  /**
   * Change password for the current authenticated user.
   */
  changePassword(currentPassword: string, newPassword: string): Promise<{ status: string; message: string }> {
    return apiClient.post<{ status: string; message: string }>(
      `${API_ENDPOINTS.BASE}/api/v1/auth/change-password`,
      { current_password: currentPassword, new_password: newPassword },
      true
    );
  },

  sendVerification(channel: 'email' | 'sms'): Promise<{ status: string; message: string; expires_in_seconds?: number; resend_after_seconds?: number }> {
    return apiClient.post(
      `${API_ENDPOINTS.BASE}/api/v1/auth/verification/send`,
      { channel },
      true
    );
  },

  verifyContact(channel: 'email' | 'sms', code: string): Promise<{ status: string; message: string }> {
    return apiClient.post(
      `${API_ENDPOINTS.BASE}/api/v1/auth/verification/verify`,
      { channel, code },
      true
    );
  },

  requestEmailChange(newEmail: string): Promise<{ status: string; message: string }> {
    return apiClient.post(
      `${API_ENDPOINTS.BASE}/api/v1/auth/verification/request-email-change`,
      { new_email: newEmail.trim().toLowerCase() },
      true
    );
  },

  confirmEmailChange(newEmail: string, code: string): Promise<{ status: string; message: string }> {
    return apiClient.post(
      `${API_ENDPOINTS.BASE}/api/v1/auth/verification/confirm-email-change`,
      { new_email: newEmail.trim().toLowerCase(), code },
      true
    );
  },

  requestPhoneChange(newPhone: string, phoneCountryCode?: string | null): Promise<{ status: string; message: string }> {
    return apiClient.post(
      `${API_ENDPOINTS.BASE}/api/v1/auth/verification/request-phone-change`,
      { new_phone: newPhone.trim(), phone_country_code: phoneCountryCode || undefined },
      true
    );
  },

  confirmPhoneChange(newPhone: string, code: string, phoneCountryCode?: string | null): Promise<{ status: string; message: string }> {
    return apiClient.post(
      `${API_ENDPOINTS.BASE}/api/v1/auth/verification/confirm-phone-change`,
      { new_phone: newPhone.trim(), phone_country_code: phoneCountryCode || undefined, code },
      true
    );
  },

  forgotPassword(identifier: string): Promise<{ status: string; message: string }> {
    return apiClient.post(
      `${API_ENDPOINTS.BASE}/api/v1/auth/forgot-password`,
      { identifier: identifier.trim() },
      false
    );
  },

  resetPassword(identifier: string, code: string, newPassword: string): Promise<{ status: string; message: string }> {
    return apiClient.post(
      `${API_ENDPOINTS.BASE}/api/v1/auth/reset-password`,
      { identifier: identifier.trim(), code: code.trim(), new_password: newPassword },
      false
    );
  },
};
