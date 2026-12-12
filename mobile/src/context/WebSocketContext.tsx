/**
 * Aught2 Pickleball — WebSocket Context & Query Synchronization Provider
 *
 * Integrates WebSocketClient with TanStack React Query:
 * - Auto connects on user login, disconnects on logout
 * - Listens for incoming server events and invalidates relevant caches
 * - Enables real-time synchronization between Player side and Club side
 */
/* eslint-disable no-console */
import React, { createContext, useContext, useEffect, useRef, useState, useMemo } from 'react';
import { AppState, type AppStateStatus, Platform } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';

import { API_ENDPOINTS } from '@/constants';
import { invalidateAllTournamentQueries, syncTournamentCountInCaches } from '@/hooks/useTournaments';
import { invalidateLeagueSyncQueries, syncLeagueLifecycleInCaches } from '@/hooks/useLeagues';
import { useAuthStore } from '@/store';
import { authApi, getValidAccessToken } from '@/services/api';
import { WebSocketClient, type WebSocketEvent } from '@/services/websocket/WebSocketClient';

interface WebSocketContextValue {
  isConnected: boolean;
  lastEvent: WebSocketEvent | null;
  subscribe: (eventType: string, listener: (event: WebSocketEvent) => void) => () => void;
  send: (action: string, payload?: Record<string, unknown>) => void;
}

const WebSocketContext = createContext<WebSocketContextValue | null>(null);

export function WebSocketProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const { user, isAuthenticated, activeMembership } = useAuthStore();
  const [isConnected, setIsConnected] = useState(false);
  const [lastEvent, setLastEvent] = useState<WebSocketEvent | null>(null);

  const clientRef = useRef<WebSocketClient | null>(null);
  const connectedSessionKeyRef = useRef<string | null>(null);
  const activePortal = useAuthStore((s) => s.activePortal);

  // Initialize client once with proactive token validation + short-lived single-use WS ticket exchange
  if (!clientRef.current) {
    clientRef.current = new WebSocketClient(
      API_ENDPOINTS.WS,
      async () => {
        const accessToken = await getValidAccessToken();
        if (!accessToken) {
          return null;
        }
        try {
          const res = await authApi.createWsTicket();
          return res.ticket;
        } catch (err: any) {
          const status = err?.status;
          if (status === 401 || status === 403) {
            return null;
          }
          throw err;
        }
      }
    );
  }

  const wsClient = clientRef.current;
  const userId = user?.id ? String(user.id) : null;
  const userIdRef = useRef<string | null>(userId);
  userIdRef.current = userId;

  // React to auth and active user/portal changes
  useEffect(() => {
    if (!isAuthenticated || !userId) {
      connectedSessionKeyRef.current = null;
      wsClient.disconnect();
      setIsConnected(false);
      return;
    }

    const sessionKey = `${userId}:${activePortal ?? 'default'}`;
    if (connectedSessionKeyRef.current && connectedSessionKeyRef.current !== sessionKey) {
      if (__DEV__) console.log('[WebSocketContext] Session identity changed, reconnecting WebSocket cleanly...');
      wsClient.forceReconnect();
    } else {
      if (__DEV__) console.log('[WebSocketContext] User authenticated, connecting WebSocket...');
      wsClient.connect();
    }
    connectedSessionKeyRef.current = sessionKey;

    if (activeMembership?.club_id) {
      wsClient.send('subscribe_club', { club_id: String(activeMembership.club_id) });
    }

    // Subscribe to all incoming events to manage TanStack Query cache invalidations
    const unsubscribeAll = wsClient.on('*', (event: WebSocketEvent) => {
      if (__DEV__) console.log('[WebSocketContext] Received event:', event.type, event.data);
      setLastEvent(event);

      const eventType = event.type;
      const clubId = event.club_id || activeMembership?.club_id;

      // ─── Court Bookings & Availability ─────────────────────────────────────
      if (
        eventType.startsWith('booking.') ||
        eventType === 'court.availability.changed'
      ) {
        const eventClubId =
          clubId || ((event.data as Record<string, unknown> | undefined)?.club_id as string | undefined);
        queryClient.invalidateQueries({ queryKey: ['bookings'] });
        queryClient.invalidateQueries({ queryKey: ['player', 'activity'] });
        queryClient.invalidateQueries({ queryKey: ['player', 'upcoming-activities'] });
        queryClient.invalidateQueries({ queryKey: ['player', 'my-bookings'] });
        queryClient.invalidateQueries({ queryKey: ['player', 'payments'] });
        queryClient.invalidateQueries({ queryKey: ['promotional-ads', 'universal'] });
        queryClient.invalidateQueries({ queryKey: ['club-carousel-slides'] });
        queryClient.invalidateQueries({ queryKey: ['club-promo-ad-destinations'] });
        if (eventClubId) {
          queryClient.invalidateQueries({ queryKey: ['clubs', eventClubId, 'courts'] });
          queryClient.invalidateQueries({ queryKey: ['clubs', eventClubId, 'player-courts'] });
          queryClient.invalidateQueries({ queryKey: ['clubs', eventClubId, 'court-availability'] });
          queryClient.invalidateQueries({ queryKey: ['clubs', eventClubId, 'availability'] });
          queryClient.invalidateQueries({ queryKey: ['clubs', eventClubId, 'competition-schedule'] });
          queryClient.invalidateQueries({ queryKey: ['clubs', eventClubId, 'dashboard'] });
          queryClient.invalidateQueries({ queryKey: ['clubs', eventClubId, 'payments'] });
          queryClient.invalidateQueries({ queryKey: ['clubs', eventClubId, 'analytics'] });
          queryClient.invalidateQueries({ queryKey: ['clubs', eventClubId, 'staff-bookings'] });
          queryClient.invalidateQueries({ queryKey: ['court-availability', eventClubId] });
          queryClient.invalidateQueries({ queryKey: ['club-active-courts', eventClubId] });
          queryClient.invalidateQueries({ queryKey: ['club-court-availability', eventClubId] });
        } else {
          queryClient.invalidateQueries({ queryKey: ['court-availability'] });
          queryClient.invalidateQueries({ queryKey: ['club-active-courts'] });
          queryClient.invalidateQueries({ queryKey: ['club-court-availability'] });
          queryClient.invalidateQueries({
            predicate: (query) =>
              Array.isArray(query.queryKey) &&
              query.queryKey[0] === 'clubs' &&
              (query.queryKey[2] === 'availability' ||
                query.queryKey[2] === 'courts' ||
                query.queryKey[2] === 'player-courts'),
          });
        }
      }

      // ─── Tournaments & Matches ─────────────────────────────────────────────
      else if (eventType.startsWith('tournament.') || eventType.startsWith('match.')) {
        const eventData = (event.data as Record<string, any>) || {};
        const targetTournamentId = eventData.tournament_id || eventData.id;
        const eventClubId = (event as any)?.club_id || eventData.club_id || clubId;

        if (targetTournamentId) {
          const tId = String(targetTournamentId);
          if (
            eventData.participant_count !== undefined ||
            eventData.teams_count !== undefined ||
            eventData.confirmed_players_count !== undefined ||
            eventData.status !== undefined ||
            eventData.competition_status !== undefined ||
            eventData.registration_status !== undefined ||
            eventData.is_registration_open !== undefined ||
            eventData.is_postponed !== undefined ||
            eventData.workflow_state !== undefined ||
            eventData.configuration_saved !== undefined ||
            eventData.structure_generated !== undefined
          ) {
            syncTournamentCountInCaches(queryClient, tId, {
              participant_count: eventData.participant_count,
              teams_count: eventData.teams_count,
              confirmed_players_count: eventData.confirmed_players_count,
              status: eventData.status,
              competition_status: eventData.competition_status,
              competition_status_label: eventData.competition_status_label,
              registration_status: eventData.registration_status,
              registration_status_label: eventData.registration_status_label,
              is_registration_open: eventData.is_registration_open,
              is_postponed: eventData.is_postponed,
              result_status: eventData.result_status,
              outcome_reason: eventData.outcome_reason,
              outcome_reason_label: eventData.outcome_reason_label,
              outcome_reason_description: eventData.outcome_reason_description,
              official_winner: eventData.official_winner ?? eventData.winner,
              official_runner_up: eventData.official_runner_up,
              can_view_results: eventData.can_view_results,
              recorded_matches_count: eventData.recorded_matches_count,
              workflow_state: eventData.workflow_state,
              workflow_state_label: eventData.workflow_state_label,
              configuration_saved: eventData.configuration_saved,
              configuration_saved_at: eventData.configuration_saved_at,
              structure_generated: eventData.structure_generated,
            });
          }
          invalidateAllTournamentQueries(
            queryClient,
            tId,
            eventClubId ? String(eventClubId) : null
          );
        } else {
          invalidateAllTournamentQueries(
            queryClient,
            null,
            eventClubId ? String(eventClubId) : null
          );
        }
        queryClient.invalidateQueries({ queryKey: ['pool-play'] });
        queryClient.invalidateQueries({ queryKey: ['matches'] });
        queryClient.invalidateQueries({ queryKey: ['standings'] });
        queryClient.invalidateQueries({ queryKey: ['bracket'] });
        queryClient.invalidateQueries({ queryKey: ['scramble'] });
        if (eventData.league_id || eventType.startsWith('match.')) {
          invalidateLeagueSyncQueries(
            queryClient,
            eventData.league_id ? String(eventData.league_id) : null,
            eventClubId ? String(eventClubId) : null
          );
          if (eventClubId) {
            queryClient.invalidateQueries({
              queryKey: ['clubs', String(eventClubId), 'competition-schedule'],
            });
          }
        }
        queryClient.invalidateQueries({ queryKey: ['promotional-ads', 'universal'] });
        queryClient.invalidateQueries({ queryKey: ['club-carousel-slides'] });
        queryClient.invalidateQueries({ queryKey: ['club-promo-ad-destinations'] });
      }

      // ─── Leagues ────────────────────────────────────────────────────────────
      else if (eventType.startsWith('league.')) {
        const eventData = (event.data as Record<string, any>) || {};
        const targetLeagueId = eventData.league_id || eventData.id;
        const eventClubId = (event as any)?.club_id || eventData.club_id || clubId;

        if (targetLeagueId) {
          const lId = String(targetLeagueId);
          if (
            eventData.status !== undefined ||
            eventData.competition_status !== undefined ||
            eventData.registration_status !== undefined ||
            eventData.is_registration_open !== undefined ||
            eventData.is_postponed !== undefined ||
            eventData.is_finalized !== undefined ||
            eventData.teams_count !== undefined
          ) {
            syncLeagueLifecycleInCaches(queryClient, lId, {
              status: eventData.status,
              competition_status: eventData.competition_status,
              competition_status_label: eventData.competition_status_label,
              registration_status: eventData.registration_status,
              registration_status_label: eventData.registration_status_label,
              is_registration_open: eventData.is_registration_open,
              is_postponed: eventData.is_postponed,
              is_finalized: eventData.is_finalized,
              result_status: eventData.result_status,
              outcome_reason: eventData.outcome_reason,
              outcome_reason_label: eventData.outcome_reason_label,
              outcome_reason_description: eventData.outcome_reason_description,
              official_winner: eventData.official_winner,
              official_runner_up: eventData.official_runner_up,
              can_view_results: eventData.can_view_results,
              teams_count: eventData.teams_count,
            });
          }
          invalidateLeagueSyncQueries(
            queryClient,
            lId,
            eventClubId ? String(eventClubId) : null
          );
        } else {
          invalidateLeagueSyncQueries(
            queryClient,
            null,
            eventClubId ? String(eventClubId) : null
          );
        }
        queryClient.invalidateQueries({ queryKey: ['promotional-ads', 'universal'] });
        queryClient.invalidateQueries({ queryKey: ['club-carousel-slides'] });
        queryClient.invalidateQueries({ queryKey: ['club-promo-ad-destinations'] });
      }

      // ─── Events ────────────────────────────────────────────────────────────
      else if (eventType.startsWith('event.')) {
        const eventClubId = (event as any)?.club_id || (event.data as any)?.club_id || clubId;
        queryClient.invalidateQueries({ queryKey: ['events'] });
        queryClient.invalidateQueries({ queryKey: ['player', 'events'] });
        queryClient.invalidateQueries({ queryKey: ['player', 'activity'] });
        queryClient.invalidateQueries({ queryKey: ['player', 'upcoming-activities'] });
        queryClient.invalidateQueries({ queryKey: ['player', 'my-bookings'] });
        queryClient.invalidateQueries({ queryKey: ['player', 'payments'] });
        queryClient.invalidateQueries({ queryKey: ['promotional-ads', 'universal'] });
        queryClient.invalidateQueries({ queryKey: ['club-carousel-slides'] });
        queryClient.invalidateQueries({ queryKey: ['club-promo-ad-destinations'] });
        if (eventClubId) {
          const cidStr = String(eventClubId);
          queryClient.invalidateQueries({ queryKey: ['clubs', cidStr, 'events'] });
          queryClient.invalidateQueries({ queryKey: ['clubs', cidStr, 'dashboard'] });
          queryClient.invalidateQueries({ queryKey: ['clubs', cidStr, 'analytics'] });
        }
      }

      // ─── Lessons & Coaching ────────────────────────────────────────────────
      else if (eventType.startsWith('lesson.')) {
        queryClient.invalidateQueries({ queryKey: ['lessons'] });
        queryClient.invalidateQueries({ queryKey: ['player', 'lessons'] });
        queryClient.invalidateQueries({ queryKey: ['player', 'activity'] });
        queryClient.invalidateQueries({ queryKey: ['player', 'upcoming-activities'] });
        queryClient.invalidateQueries({ queryKey: ['player', 'my-bookings'] });
        queryClient.invalidateQueries({ queryKey: ['player', 'payments'] });
        queryClient.invalidateQueries({ queryKey: ['promotional-ads', 'universal'] });
        queryClient.invalidateQueries({ queryKey: ['club-carousel-slides'] });
        queryClient.invalidateQueries({ queryKey: ['club-promo-ad-destinations'] });
        const targetLessonId = (event.data as any)?.lesson_id || (event.data as any)?.id;
        const eventClubId = (event as any)?.club_id || (event.data as any)?.club_id || clubId;
        if (eventClubId) {
          const cId = String(eventClubId);
          queryClient.invalidateQueries({ queryKey: ['clubs', cId, 'lessons'] });
          queryClient.invalidateQueries({ queryKey: ['clubs', cId, 'dashboard'] });
          queryClient.invalidateQueries({ queryKey: ['clubs', cId, 'analytics'] });
          if (targetLessonId) {
            const lId = String(targetLessonId);
            queryClient.invalidateQueries({ queryKey: ['clubs', cId, 'lessons', lId] });
            queryClient.invalidateQueries({
              queryKey: ['clubs', cId, 'lessons', lId, 'registrations'],
            });
          }
        } else {
          queryClient.invalidateQueries({ queryKey: ['clubs'] });
        }
        if (targetLessonId) {
          queryClient.invalidateQueries({ queryKey: ['player', 'lessons', String(targetLessonId)] });
        }
      }

      // ─── Player Profiles ───────────────────────────────────────────────────
      else if (eventType === 'player.profile.updated') {
        queryClient.invalidateQueries({ queryKey: ['player', 'profile'] });
        queryClient.invalidateQueries({ queryKey: ['player', 'activity'] });
        queryClient.invalidateQueries({ queryKey: ['clubs'] });
        if (clubId) {
          queryClient.invalidateQueries({ queryKey: ['clubs', clubId, 'members'] });
          queryClient.invalidateQueries({ queryKey: ['clubs', clubId, 'player-memberships'] });
          queryClient.invalidateQueries({ queryKey: ['clubs', clubId, 'analytics'] });
        }
      }

      // ─── Clubs, Staff, Applications & Users ──────────────────────────────────
      else if (
        eventType === 'club.updated' ||
        eventType.startsWith('club.staff.') ||
        eventType.startsWith('club_application.') ||
        eventType.startsWith('user.')
      ) {
        const eventClubId = (event as any)?.club_id || (event.data as any)?.club_id || clubId;
        queryClient.invalidateQueries({ queryKey: ['platform', 'overview'] });
        queryClient.invalidateQueries({ queryKey: ['platform', 'clubs'] });
        queryClient.invalidateQueries({ queryKey: ['platform', 'users'] });
        queryClient.invalidateQueries({ queryKey: ['platform', 'applications'] });
        queryClient.invalidateQueries({ queryKey: ['clubs'] });
        queryClient.invalidateQueries({ queryKey: ['player', 'clubs'] });
        queryClient.invalidateQueries({ queryKey: ['player', 'upcoming-activities'] });
        queryClient.invalidateQueries({ queryKey: ['player', 'tournaments'] });
        queryClient.invalidateQueries({ queryKey: ['player', 'leagues'] });
        queryClient.invalidateQueries({ queryKey: ['player', 'events'] });
        queryClient.invalidateQueries({ queryKey: ['player', 'lessons'] });
        queryClient.invalidateQueries({ queryKey: ['club-branding'] });
        queryClient.invalidateQueries({ queryKey: ['public-club-courts'] });
        queryClient.invalidateQueries({ queryKey: ['public-club-plans'] });
        queryClient.invalidateQueries({ queryKey: ['club-active-courts'] });
        queryClient.invalidateQueries({ queryKey: ['club-court-availability'] });
        queryClient.invalidateQueries({ queryKey: ['club-player-members'] });
        queryClient.invalidateQueries({ queryKey: ['membership-plans'] });
        queryClient.invalidateQueries({ queryKey: ['promotional-ads', 'universal'] });
        queryClient.invalidateQueries({ queryKey: ['club-carousel-slides'] });
        queryClient.invalidateQueries({ queryKey: ['club-promo-ad-destinations'] });
        queryClient.invalidateQueries({ queryKey: ['public-clubs-discovery'] });
        queryClient.invalidateQueries({ queryKey: ['public-membership-plans'] });
        if (eventType === 'club.updated' && (event.data as any)?.is_active === false) {
          useAuthStore.getState().refreshMemberships();
          if (eventClubId) {
            wsClient.send('unsubscribe_club', { club_id: String(eventClubId) });
          }
        }
        if (
          eventType === 'club.staff.updated' &&
          String((event.data as any)?.user_id || '') === String(userIdRef.current || '')
        ) {
          useAuthStore.getState().refreshMemberships();
          if ((event.data as any)?.is_active === false && eventClubId) {
            wsClient.send('unsubscribe_club', { club_id: String(eventClubId) });
          } else if (eventClubId) {
            wsClient.send('subscribe_club', { club_id: String(eventClubId) });
          }
        }
        if (eventClubId) {
          const cidStr = String(eventClubId);
          queryClient.invalidateQueries({ queryKey: ['clubs', cidStr] });
          queryClient.invalidateQueries({ queryKey: ['public-club', cidStr] });
          queryClient.invalidateQueries({ queryKey: ['public-membership-plans', cidStr] });
          queryClient.invalidateQueries({ queryKey: ['clubs', cidStr, 'dashboard'] });
          queryClient.invalidateQueries({ queryKey: ['clubs', cidStr, 'staff'] });
          queryClient.invalidateQueries({ queryKey: ['clubs', cidStr, 'members'] });
          queryClient.invalidateQueries({ queryKey: ['clubs', cidStr, 'tournaments'] });
          queryClient.invalidateQueries({ queryKey: ['clubs', cidStr, 'leagues'] });
          queryClient.invalidateQueries({ queryKey: ['clubs', cidStr, 'events'] });
          queryClient.invalidateQueries({ queryKey: ['clubs', cidStr, 'lessons'] });
          queryClient.invalidateQueries({ queryKey: ['clubs', cidStr, 'availability'] });
        }
      } else if (eventType.startsWith('club.policy.')) {
        const eventClubId = (event as any)?.club_id || (event.data as any)?.club_id || clubId;
        if (eventClubId) {
          const cidStr = String(eventClubId);
          queryClient.invalidateQueries({ queryKey: ['club-policies', cidStr] });
          queryClient.invalidateQueries({ queryKey: ['club-policy-detail', cidStr] });
          queryClient.invalidateQueries({ queryKey: ['public-club-policies', cidStr] });
          queryClient.invalidateQueries({ queryKey: ['my-club-policy-acceptances', cidStr] });
        } else {
          queryClient.invalidateQueries({ queryKey: ['club-policies'] });
          queryClient.invalidateQueries({ queryKey: ['public-club-policies'] });
        }
      }

      // ─── Membership Plans ───────────────────────────────────────────────────
      else if (eventType === 'membership.plan.updated') {
        const targetClubId = (event as any)?.club_id || (event.data as any)?.club_id || clubId;
        queryClient.invalidateQueries({ queryKey: ['membership-plans'] });
        queryClient.invalidateQueries({ queryKey: ['public-membership-plans'] });
        queryClient.invalidateQueries({ queryKey: ['public-club-plans'] });
        if (targetClubId) {
          const cidStr = String(targetClubId);
          queryClient.invalidateQueries({ queryKey: ['public-membership-plans', cidStr] });
          queryClient.invalidateQueries({ queryKey: ['clubs', cidStr, 'membership-plans'] });
        }
      }

      // ─── Memberships & Subscriptions ───────────────────────────────────────
      else if (
        eventType === 'player.membership.updated' ||
        eventType === 'membership.approved' ||
        eventType === 'membership.revoked' ||
        eventType === 'club.membership_request.updated' ||
        eventType === 'club.membership_request.created'
      ) {
        const targetClubId = (event as any)?.club_id || (event.data as any)?.club_id || clubId;
        queryClient.invalidateQueries({ queryKey: ['player', 'memberships'] });
        queryClient.invalidateQueries({ queryKey: ['player', 'membership'] });
        queryClient.invalidateQueries({ queryKey: ['player', 'clubs'] });
        queryClient.invalidateQueries({ queryKey: ['club-player-members'] });
        queryClient.invalidateQueries({ queryKey: ['player-membership-requests'] });
        queryClient.invalidateQueries({ queryKey: ['my-membership'] });
        queryClient.invalidateQueries({ queryKey: ['memberships'] });
        queryClient.invalidateQueries({ queryKey: ['player', 'tournaments'] });
        queryClient.invalidateQueries({ queryKey: ['player', 'leagues'] });
        queryClient.invalidateQueries({ queryKey: ['player', 'events'] });
        queryClient.invalidateQueries({ queryKey: ['player', 'lessons'] });
        queryClient.invalidateQueries({ queryKey: ['player', 'payments'] });
        queryClient.invalidateQueries({ queryKey: ['player', 'upcoming-activities'] });
        queryClient.invalidateQueries({ queryKey: ['promotional-ads', 'universal'] });
        queryClient.invalidateQueries({ queryKey: ['club-carousel-slides'] });
        queryClient.invalidateQueries({ queryKey: ['club-promo-ad-destinations'] });
        queryClient.invalidateQueries({ queryKey: ['public-membership-plans'] });
        queryClient.invalidateQueries({ queryKey: ['platform', 'overview'] });
        queryClient.invalidateQueries({ queryKey: ['platform', 'clubs'] });
        queryClient.invalidateQueries({ queryKey: ['platform', 'users'] });
        if (targetClubId) {
          const cidStr = String(targetClubId);
          const memStatus = String((event.data as any)?.status || '').toLowerCase();
          if (
            eventType === 'membership.revoked' ||
            memStatus === 'suspended' ||
            memStatus === 'expired' ||
            memStatus === 'inactive'
          ) {
            wsClient.send('unsubscribe_club', { club_id: cidStr });
            useAuthStore.getState().refreshMemberships();
          } else if (eventType === 'membership.approved' || memStatus === 'active') {
            wsClient.send('subscribe_club', { club_id: cidStr });
            useAuthStore.getState().refreshMemberships();
          }
          queryClient.invalidateQueries({ queryKey: ['player-club-membership-request', cidStr] });
          queryClient.invalidateQueries({ queryKey: ['clubs', cidStr, 'player-memberships'] });
          queryClient.invalidateQueries({ queryKey: ['clubs', cidStr, 'subscriptions'] });
          queryClient.invalidateQueries({ queryKey: ['clubs', cidStr, 'membership-requests'] });
          queryClient.invalidateQueries({ queryKey: ['clubs', cidStr, 'members'] });
          queryClient.invalidateQueries({ queryKey: ['clubs', cidStr, 'availability'] });
          queryClient.invalidateQueries({ queryKey: ['clubs', cidStr, 'dashboard'] });
          queryClient.invalidateQueries({ queryKey: ['clubs', cidStr, 'analytics'] });
          queryClient.invalidateQueries({ queryKey: ['clubs', cidStr] });
          queryClient.invalidateQueries({ queryKey: ['public-club', cidStr] });
        }
      }

      // ─── Payments & Financial Records ───────────────────────────────────────
      else if (eventType.startsWith('payment.')) {
        const targetClubId = (event as any)?.club_id || (event.data as any)?.club_id || clubId;
        queryClient.invalidateQueries({ queryKey: ['payments'] });
        queryClient.invalidateQueries({ queryKey: ['player', 'payments'] });
        queryClient.invalidateQueries({ queryKey: ['platform', 'payments'] });
        queryClient.invalidateQueries({ queryKey: ['platform', 'overview'] });
        queryClient.invalidateQueries({ queryKey: ['player', 'membership'] });
        queryClient.invalidateQueries({ queryKey: ['player', 'memberships'] });
        queryClient.invalidateQueries({ queryKey: ['player', 'clubs'] });
        queryClient.invalidateQueries({ queryKey: ['my-membership'] });
        queryClient.invalidateQueries({ queryKey: ['memberships'] });
        queryClient.invalidateQueries({ queryKey: ['player', 'my-bookings'] });
        queryClient.invalidateQueries({ queryKey: ['player', 'activity'] });
        queryClient.invalidateQueries({ queryKey: ['player', 'upcoming-activities'] });
        queryClient.invalidateQueries({ queryKey: ['bookings'] });
        queryClient.invalidateQueries({ queryKey: ['events'] });
        queryClient.invalidateQueries({ queryKey: ['lessons'] });
        queryClient.invalidateQueries({ queryKey: ['tournaments'] });
        queryClient.invalidateQueries({ queryKey: ['leagues'] });
        if (targetClubId) {
          const cidStr = String(targetClubId);
          queryClient.invalidateQueries({ queryKey: ['clubs', cidStr, 'payments'] });
          queryClient.invalidateQueries({ queryKey: ['clubs', cidStr, 'dashboard'] });
          queryClient.invalidateQueries({ queryKey: ['clubs', cidStr, 'analytics'] });
          queryClient.invalidateQueries({ queryKey: ['clubs', cidStr, 'player-memberships'] });
          queryClient.invalidateQueries({ queryKey: ['clubs', cidStr, 'subscriptions'] });
          queryClient.invalidateQueries({ queryKey: ['clubs', cidStr, 'members'] });
        }
      }

      // ─── Legal Documents & Compliance ────────────────────────────────────────
      else if (eventType.startsWith('legal.')) {
        queryClient.invalidateQueries({ queryKey: ['legal'] });
        queryClient.invalidateQueries({ queryKey: ['legal', 'pending-acceptances'] });
        queryClient.invalidateQueries({ queryKey: ['legal', 'applicable-documents'] });
        queryClient.invalidateQueries({ queryKey: ['legal', 'my-acceptances'] });
        queryClient.invalidateQueries({ queryKey: ['platform', 'legal'] });
      }

      // ─── Notifications ─────────────────────────────────────────────────────
      else if (eventType === 'notification.created') {
        queryClient.invalidateQueries({ queryKey: ['notifications'] });
        queryClient.invalidateQueries({ queryKey: ['notifications', 'unread-count'] });
      }

      // ─── Support Tickets ───────────────────────────────────────────────────
      else if (eventType.startsWith('support_ticket.') || eventType.startsWith('support.ticket.')) {
        queryClient.invalidateQueries({ queryKey: ['support-tickets'] });
        queryClient.invalidateQueries({ queryKey: ['platform', 'support-tickets'] });
        queryClient.invalidateQueries({ queryKey: ['platform', 'overview'] });
      }

      // ─── Platform Banners ───────────────────────────────────────────────────
      else if (eventType === 'platform.banner_updated') {
        const bannerType = (event.data as any)?.banner_type;
        queryClient.invalidateQueries({ queryKey: ['platform', 'banners'] });
        if (bannerType) {
          queryClient.invalidateQueries({ queryKey: ['platform', 'banners', String(bannerType)] });
        }
      }

      // ─── Promotional Ads & Carousel Slides ──────────────────────────────────
      else if (
        eventType.startsWith('promotional_ad.') ||
        eventType.startsWith('carousel_slide.') ||
        eventType === 'promotional_ad.updated'
      ) {
        queryClient.invalidateQueries({ queryKey: ['promotional-ads', 'universal'] });
        queryClient.invalidateQueries({ queryKey: ['club-carousel-slides'] });
        queryClient.invalidateQueries({ queryKey: ['club-promo-ad-destinations'] });
        if (clubId) {
          queryClient.invalidateQueries({ queryKey: ['club-carousel-slides', clubId] });
        }
      }
    });

    // Check connection state
    const unsubscribeConnect = wsClient.onConnect(() => {
      setIsConnected(true);
      // Reconnected: invalidate all active queries to resynchronize any missed updates
      // (bookings, events, lessons, memberships, tournaments, leagues, notifications)
      queryClient.invalidateQueries({ queryKey: ['bookings'] });
      queryClient.invalidateQueries({ queryKey: ['player', 'activity'] });
      queryClient.invalidateQueries({ queryKey: ['player', 'upcoming-activities'] });
      queryClient.invalidateQueries({ queryKey: ['player', 'my-bookings'] });
      queryClient.invalidateQueries({ queryKey: ['player', 'payments'] });
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
      queryClient.invalidateQueries({ queryKey: ['notifications', 'unread-count'] });
      queryClient.invalidateQueries({ queryKey: ['tournaments'] });
      queryClient.invalidateQueries({ queryKey: ['player', 'tournaments'] });
      queryClient.invalidateQueries({ queryKey: ['events'] });
      queryClient.invalidateQueries({ queryKey: ['player', 'events'] });
      queryClient.invalidateQueries({ queryKey: ['lessons'] });
      queryClient.invalidateQueries({ queryKey: ['player', 'lessons'] });
      queryClient.invalidateQueries({ queryKey: ['leagues'] });
      queryClient.invalidateQueries({ queryKey: ['player', 'leagues'] });
      queryClient.invalidateQueries({ queryKey: ['player', 'membership'] });
      queryClient.invalidateQueries({ queryKey: ['player', 'memberships'] });
      queryClient.invalidateQueries({ queryKey: ['player-membership-requests'] });
      queryClient.invalidateQueries({ queryKey: ['my-membership'] });
      queryClient.invalidateQueries({ queryKey: ['memberships'] });
      queryClient.invalidateQueries({ queryKey: ['player', 'clubs'] });
      queryClient.invalidateQueries({ queryKey: ['promotional-ads', 'universal'] });
      queryClient.invalidateQueries({ queryKey: ['club-carousel-slides'] });
      queryClient.invalidateQueries({ queryKey: ['platform', 'banners'] });
      queryClient.invalidateQueries({ queryKey: ['public-club-policies'] });
      queryClient.invalidateQueries({ queryKey: ['my-club-policy-acceptances'] });
      queryClient.invalidateQueries({ queryKey: ['legal'] });
      queryClient.invalidateQueries({ queryKey: ['platform', 'overview'] });
      queryClient.invalidateQueries({ queryKey: ['platform', 'applications'] });
      queryClient.invalidateQueries({ queryKey: ['platform', 'clubs'] });
      queryClient.invalidateQueries({ queryKey: ['platform', 'users'] });
      queryClient.invalidateQueries({ queryKey: ['support-tickets'] });
      queryClient.invalidateQueries({ queryKey: ['platform', 'support-tickets'] });
      const activeClubId = activeMembership?.club_id;
      if (activeClubId) {
        queryClient.invalidateQueries({ queryKey: ['clubs', activeClubId, 'player-memberships'] });
        queryClient.invalidateQueries({ queryKey: ['clubs', activeClubId, 'subscriptions'] });
        queryClient.invalidateQueries({ queryKey: ['clubs', activeClubId, 'members'] });
        queryClient.invalidateQueries({ queryKey: ['clubs', activeClubId, 'payments'] });
        queryClient.invalidateQueries({ queryKey: ['clubs', activeClubId, 'tournaments'] });
        queryClient.invalidateQueries({ queryKey: ['clubs', activeClubId, 'leagues'] });
        queryClient.invalidateQueries({ queryKey: ['clubs', activeClubId, 'events'] });
        queryClient.invalidateQueries({ queryKey: ['clubs', activeClubId, 'lessons'] });
        queryClient.invalidateQueries({ queryKey: ['clubs', activeClubId, 'availability'] });
        queryClient.invalidateQueries({ queryKey: ['clubs', activeClubId, 'staff-bookings'] });
        queryClient.invalidateQueries({ queryKey: ['clubs', activeClubId, 'competition-schedule'] });
        queryClient.invalidateQueries({ queryKey: ['clubs', activeClubId, 'dashboard'] });
        queryClient.invalidateQueries({ queryKey: ['clubs', activeClubId, 'analytics'] });
      }
    });

    return () => {
      unsubscribeAll();
      unsubscribeConnect();
    };
  }, [isAuthenticated, userId, activeMembership?.club_id, activePortal, queryClient, wsClient]);

  // Handle AppState (native) and Web Page Lifecycle (bfcache pagehide/pageshow, freeze/resume, visibilitychange)
  useEffect(() => {
    // 1. Native & General AppState listener
    const appStateSubscription = AppState.addEventListener('change', (nextAppState: AppStateStatus) => {
      if (nextAppState === 'active') {
        if (isAuthenticated && userId) {
          wsClient.resume();
          queryClient.invalidateQueries();
        }
      } else if (nextAppState === 'background') {
        wsClient.pause();
      }
    });

    // 2. Web specific Page Lifecycle (Back-Forward Cache support)
    const cleanupWebListeners: Array<() => void> = [];

    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      const handlePageHide = (_event: any) => {
        // When navigating away or entering Back-Forward Cache (bfcache),
        // cleanly pause the WebSocket to prevent browser "Page entered Back-Forward Cache" failure.
        wsClient.pause();
      };

      const handlePageShow = (event: any) => {
        // If restored from Back-Forward Cache (event.persisted is true) or fresh navigation
        if (event?.persisted && isAuthenticated && userId) {
          if (__DEV__) console.log('[WebSocketContext] Restored from Back-Forward Cache. Resuming WebSocket and resynchronizing queries...');
          wsClient.resume();
          queryClient.invalidateQueries();
        }
      };

      const handleFreeze = () => {
        wsClient.pause();
      };

      const handleResume = () => {
        if (isAuthenticated && userId) {
          wsClient.resume();
          queryClient.invalidateQueries();
        }
      };

      const handleVisibilityChange = () => {
        if (typeof document !== 'undefined' && document.visibilityState === 'visible' && isAuthenticated && userId) {
          wsClient.resume();
          queryClient.invalidateQueries({ queryKey: ['player', 'membership'] });
          queryClient.invalidateQueries({ queryKey: ['player', 'memberships'] });
          queryClient.invalidateQueries({ queryKey: ['player', 'clubs'] });
          queryClient.invalidateQueries({ queryKey: ['promotional-ads', 'universal'] });
          queryClient.invalidateQueries({ queryKey: ['club-carousel-slides'] });
          queryClient.invalidateQueries({ queryKey: ['platform', 'banners'] });
          queryClient.invalidateQueries({ queryKey: ['club-promo-ad-destinations'] });
          queryClient.invalidateQueries({ queryKey: ['player', 'upcoming-activities'] });
          queryClient.invalidateQueries({ queryKey: ['player', 'tournaments'] });
          queryClient.invalidateQueries({ queryKey: ['player', 'leagues'] });
          queryClient.invalidateQueries({ queryKey: ['player', 'events'] });
          queryClient.invalidateQueries({ queryKey: ['player', 'lessons'] });
          queryClient.invalidateQueries({ queryKey: ['tournaments'] });
          queryClient.invalidateQueries({ queryKey: ['leagues'] });
          queryClient.invalidateQueries({ queryKey: ['bookings'] });
          queryClient.invalidateQueries({ queryKey: ['notifications', 'unread-count'] });
        }
      };

      window.addEventListener('pagehide', handlePageHide);
      window.addEventListener('pageshow', handlePageShow);
      if (typeof document !== 'undefined') {
        document.addEventListener('freeze', handleFreeze);
        document.addEventListener('resume', handleResume);
        document.addEventListener('visibilitychange', handleVisibilityChange);
      }

      cleanupWebListeners.push(() => {
        window.removeEventListener('pagehide', handlePageHide);
        window.removeEventListener('pageshow', handlePageShow);
        if (typeof document !== 'undefined') {
          document.removeEventListener('freeze', handleFreeze);
          document.removeEventListener('resume', handleResume);
          document.removeEventListener('visibilitychange', handleVisibilityChange);
        }
      });
    }

    return () => {
      appStateSubscription.remove();
      cleanupWebListeners.forEach((cleanup) => cleanup());
    };
  }, [isAuthenticated, userId, queryClient, wsClient]);

  const value = useMemo(
    () => ({
      isConnected,
      lastEvent,
      subscribe: (eventType: string, listener: (event: WebSocketEvent) => void) =>
        wsClient.on(eventType, listener),
      send: (action: string, payload: Record<string, unknown> = {}) =>
        wsClient.send(action, payload),
    }),
    [isConnected, lastEvent, wsClient]
  );

  return (
    <WebSocketContext.Provider value={value}>
      {children}
    </WebSocketContext.Provider>
  );
}

export function useWebSocket(): WebSocketContextValue {
  const context = useContext(WebSocketContext);
  if (!context) {
    throw new Error('useWebSocket must be used within a WebSocketProvider');
  }
  return context;
}
