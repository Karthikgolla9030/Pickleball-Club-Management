/**
 * Aught2 Pickleball — Tournament API Service
 */

import { API_ENDPOINTS } from '@/constants';
import { apiClient } from './client';
import type {
  CreateTournamentPayload,
  EligiblePartnerItem,
  PlayerRegistrationResponse,
  PlayerSelfRegistrationPayload,
  PlayerTournamentRegistrationStatus,
  Tournament,
  TournamentDiscoveryItem,
  TournamentFormat,
  TournamentRegistrationItem,
  TournamentStatus,
  UpdateRegistrationPayload,
  UpdateTournamentPayload,
} from '@/types';

export const tournamentApi = {
  // ─── Club Staff Tournament Management ─────────────────────────────────────

  /**
   * List tournaments belonging to a specific club.
   */
  listClubTournaments(
    clubId: string,
    status?: TournamentStatus
  ): Promise<Tournament[]> {
    const url = status
      ? `${API_ENDPOINTS.CLUB_TOURNAMENTS(clubId)}?status=${status}`
      : API_ENDPOINTS.CLUB_TOURNAMENTS(clubId);
    return apiClient.get<Tournament[]>(url);
  },

  /**
   * Retrieve single tournament details for club staff.
   */
  getClubTournament(clubId: string, tournamentId: string): Promise<Tournament> {
    return apiClient.get<Tournament>(
      `${API_ENDPOINTS.CLUB_TOURNAMENTS(clubId)}/${tournamentId}`
    );
  },

  /**
   * Create a new tournament in DRAFT status.
   */
  createTournament(
    clubId: string,
    payload: CreateTournamentPayload
  ): Promise<Tournament> {
    return apiClient.post<Tournament>(
      API_ENDPOINTS.CLUB_TOURNAMENTS(clubId),
      payload
    );
  },

  /**
   * Update tournament configuration.
   */
  updateTournament(
    clubId: string,
    tournamentId: string,
    payload: UpdateTournamentPayload
  ): Promise<Tournament> {
    return apiClient.patch<Tournament>(
      `${API_ENDPOINTS.CLUB_TOURNAMENTS(clubId)}/${tournamentId}`,
      payload
    );
  },

  /**
   * Transition tournament from DRAFT to REGISTRATION_OPEN.
   */
  openRegistration(clubId: string, tournamentId: string): Promise<Tournament> {
    return apiClient.post<Tournament>(
      `${API_ENDPOINTS.CLUB_TOURNAMENTS(clubId)}/${tournamentId}/open-registration`,
      {}
    );
  },

  /**
   * Transition tournament from REGISTRATION_OPEN to REGISTRATION_CLOSED.
   */
  closeRegistration(clubId: string, tournamentId: string): Promise<Tournament> {
    return apiClient.post<Tournament>(
      `${API_ENDPOINTS.CLUB_TOURNAMENTS(clubId)}/${tournamentId}/close-registration`,
      {}
    );
  },

  /**
   * Cancel tournament with optional audit reason.
   */
  cancelTournament(clubId: string, tournamentId: string, reason?: string): Promise<Tournament> {
    return apiClient.post<Tournament>(
      `${API_ENDPOINTS.CLUB_TOURNAMENTS(clubId)}/${tournamentId}/cancel`,
      reason ? { reason } : {}
    );
  },

  /**
   * Record an audited minimum-participation override allowing match generation/start below min_participants.
   */
  overrideMinimumParticipation(
    clubId: string,
    tournamentId: string,
    reason: string
  ): Promise<Tournament> {
    return apiClient.post<Tournament>(
      `${API_ENDPOINTS.CLUB_TOURNAMENTS(clubId)}/${tournamentId}/override-minimum`,
      { reason }
    );
  },

  /**
   * Explicitly validate and finalize official tournament results.
   */
  finalizeResults(clubId: string, tournamentId: string): Promise<Tournament> {
    return apiClient.post<Tournament>(
      `${API_ENDPOINTS.CLUB_TOURNAMENTS(clubId)}/${tournamentId}/finalize`,
      {}
    );
  },

  /**
   * Transition tournament from REGISTRATION_CLOSED to IN_PROGRESS (go live).
   */
  startTournament(clubId: string, tournamentId: string): Promise<Tournament> {
    return apiClient.post<Tournament>(
      `${API_ENDPOINTS.CLUB_TOURNAMENTS(clubId)}/${tournamentId}/start`,
      {}
    );
  },

  /**
   * Postpone tournament to revised dates.
   */
  postponeTournament(
    clubId: string,
    tournamentId: string,
    payload: {
      start_date: string;
      end_date: string;
      registration_open_at?: string | null;
      registration_close_at?: string | null;
      reason?: string | null;
      reopen_registration?: boolean;
    }
  ): Promise<Tournament> {
    return apiClient.post<Tournament>(
      `${API_ENDPOINTS.CLUB_TOURNAMENTS(clubId)}/${tournamentId}/postpone`,
      payload
    );
  },

  /**
   * List all registrations/participants for a tournament.
   */
  listRegistrations(
    clubId: string,
    tournamentId: string
  ): Promise<TournamentRegistrationItem[]> {
    return apiClient.get<TournamentRegistrationItem[]>(
      `${API_ENDPOINTS.CLUB_TOURNAMENTS(clubId)}/${tournamentId}/registrations`
    );
  },

  /**
   * Update participant registration status or assign seed.
   */
  updateRegistration(
    clubId: string,
    tournamentId: string,
    registrationId: string,
    payload: UpdateRegistrationPayload
  ): Promise<TournamentRegistrationItem> {
    return apiClient.patch<TournamentRegistrationItem>(
      `${API_ENDPOINTS.CLUB_TOURNAMENTS(clubId)}/${tournamentId}/registrations/${registrationId}`,
      payload
    );
  },

  // ─── Player Discovery & Self-Registration ─────────────────────────────────

  /**
   * Discover public tournaments across active clubs, optionally filtered by club, search, format, status, and date.
   */
  discoverTournaments(
    params?:
      | {
          clubId?: string;
          search?: string;
          format?: TournamentFormat;
          status?: TournamentStatus;
          scope?: 'discover' | 'my';
          startDateFrom?: string;
          startDateTo?: string;
          limit?: number;
          offset?: number;
        }
      | string
  ): Promise<TournamentDiscoveryItem[]> {
    if (typeof params === 'string') {
      const url = params
        ? `${API_ENDPOINTS.PLAYER_TOURNAMENTS}?club_id=${encodeURIComponent(params)}`
        : API_ENDPOINTS.PLAYER_TOURNAMENTS;
      return apiClient.get<TournamentDiscoveryItem[]>(url);
    }
    const query = new URLSearchParams();
    if (params?.clubId) query.append('club_id', params.clubId);
    if (params?.search) query.append('search', params.search);
    if (params?.format) query.append('format', params.format);
    if (params?.status) query.append('status', params.status);
    if (params?.scope) query.append('scope', params.scope);
    if (params?.startDateFrom) query.append('start_date_from', params.startDateFrom);
    if (params?.startDateTo) query.append('start_date_to', params.startDateTo);
    if (params?.limit) query.append('limit', String(params.limit));
    if (params?.offset) query.append('offset', String(params.offset));

    const qs = query.toString();
    const url = qs ? `${API_ENDPOINTS.PLAYER_TOURNAMENTS}?${qs}` : API_ENDPOINTS.PLAYER_TOURNAMENTS;
    return apiClient.get<TournamentDiscoveryItem[]>(url);
  },

  /**
   * View tournament details by tournament ID.
   */
  getTournament(tournamentId: string, discover = false): Promise<Tournament> {
    const qs = discover ? '?discover=true' : '';
    return apiClient.get<Tournament>(
      `${API_ENDPOINTS.TOURNAMENTS}/${tournamentId}${qs}`
    );
  },

  /**
   * List eligible partners for doubles tournament registration.
   */
  getEligiblePartners(
    tournamentId: string,
    query?: string
  ): Promise<EligiblePartnerItem[]> {
    const url = query
      ? `${API_ENDPOINTS.TOURNAMENTS}/${tournamentId}/eligible-partners?query=${encodeURIComponent(query)}`
      : `${API_ENDPOINTS.TOURNAMENTS}/${tournamentId}/eligible-partners`;
    return apiClient.get<EligiblePartnerItem[]>(url);
  },

  /**
   * List confirmed participant registrations for a public tournament.
   */
  getPlayerRegistrations(tournamentId: string): Promise<TournamentRegistrationItem[]> {
    return apiClient.get<TournamentRegistrationItem[]>(
      `${API_ENDPOINTS.TOURNAMENTS}/${tournamentId}/registrations`
    );
  },

  /**
   * Get caller's registration status and details for a tournament.
   */
  getMyRegistration(tournamentId: string): Promise<PlayerTournamentRegistrationStatus> {
    return apiClient.get<PlayerTournamentRegistrationStatus>(
      `${API_ENDPOINTS.TOURNAMENTS}/${tournamentId}/my-registration`
    );
  },

  /**
   * Self-register caller for a tournament.
   */
  registerPlayer(
    tournamentId: string,
    payload?: PlayerSelfRegistrationPayload
  ): Promise<PlayerRegistrationResponse> {
    return apiClient.post<PlayerRegistrationResponse>(
      `${API_ENDPOINTS.TOURNAMENTS}/${tournamentId}/register`,
      payload ?? {}
    );
  },

  /**
   * Cancel caller's self-registration for a tournament.
   */
  cancelRegistration(tournamentId: string): Promise<PlayerRegistrationResponse> {
    return apiClient.delete<PlayerRegistrationResponse>(
      `${API_ENDPOINTS.TOURNAMENTS}/${tournamentId}/register`
    );
  },

  /**
   * Get list of tournament IDs favorited by current player.
   */
  getFavorites(): Promise<string[]> {
    return apiClient.get<string[]>(
      `${API_ENDPOINTS.PLAYER_TOURNAMENTS}/favorites`
    );
  },

  /**
   * Add a tournament to player's favorites.
   */
  addFavorite(tournamentId: string): Promise<void> {
    return apiClient.post<void>(
      `${API_ENDPOINTS.PLAYER_TOURNAMENTS}/${tournamentId}/favorite`,
      {}
    );
  },

  /**
   * Remove a tournament from player's favorites.
   */
  removeFavorite(tournamentId: string): Promise<void> {
    return apiClient.delete<void>(
      `${API_ENDPOINTS.PLAYER_TOURNAMENTS}/${tournamentId}/favorite`
    );
  },
};

