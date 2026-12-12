/**
 * Aught2 Pickleball — Shared TypeScript Types
 * Single source of truth for all domain types on the mobile side.
 */

// ─── Club Role ───────────────────────────────────────────────────────────────

export type ClubRole = 'club_owner' | 'club_manager' | 'tournament_director' | 'staff_member';

export const CLUB_ROLE_LABELS: Record<ClubRole, string> = {
  club_owner: 'Club Owner',
  club_manager: 'Club Manager',
  tournament_director: 'Tournament Director',
  staff_member: 'Staff Member',
} as const;

// ─── User ────────────────────────────────────────────────────────────────────

export interface User {
  id: string;
  email: string;
  phone_e164?: string | null;
  phone_country_code?: string | null;
  phone_subscriber_number?: string | null;
  full_name: string | null;
  is_active: boolean;
  is_verified: boolean;
  email_verified?: boolean;
  phone_verified?: boolean;
  is_platform_admin?: boolean;
  created_at: string;
  updated_at: string;
}

// ─── Club ────────────────────────────────────────────────────────────────────

export interface Club {
  id: string;
  name: string;
  slug: string;
  logo_url?: string | null;
  cover_image_url?: string | null;
  short_description?: string | null;
  description: string | null;
  is_active: boolean;

  // Contact Info
  contact_email?: string | null;
  contact_phone?: string | null;
  website?: string | null;
  established_year?: number | null;

  // Location Info
  address_line1?: string | null;
  address_line2?: string | null;
  city?: string | null;
  state?: string | null;
  postal_code?: string | null;
  country?: string | null;

  // Operating & Facilities
  operating_days?: string | null;
  opening_time?: string;
  closing_time?: string;
  timezone?: string;
  holiday_closure_notes?: string | null;
  facilities_summary?: string | null;
  operating_hours?: WeeklyOperatingHoursMap | null;
  tournament_configuration?: Record<string, any> | null;
  court_count?: number | null;
  member_count?: number | null;
  allows_free_join?: boolean;

  created_at: string;
  updated_at: string;
}

export interface ClubBranding {
  club_id: string;
  name: string;
  logo_url: string | null;
  cover_image_url: string | null;
  owner_banner_url?: string | null;
  default_tournament_banner_url?: string | null;
  default_tournament_round_robin_url?: string | null;
  default_tournament_scramble_url?: string | null;
  default_tournament_pool_play_url?: string | null;
  default_tournament_bracket_url?: string | null;
  default_league_banner_url?: string | null;
  default_event_banner_url?: string | null;
  default_lesson_banner_url?: string | null;
  has_custom_logo: boolean;
  has_custom_cover: boolean;
  has_custom_owner_banner?: boolean;
  has_custom_tournament_banner?: boolean;
  has_custom_tournament_round_robin?: boolean;
  has_custom_tournament_scramble?: boolean;
  has_custom_tournament_pool_play?: boolean;
  has_custom_tournament_bracket?: boolean;
  has_custom_league_banner?: boolean;
  has_custom_event_banner?: boolean;
  has_custom_lesson_banner?: boolean;
}

export interface UpdateClubBrandingPayload {
  logo_url?: string | null;
  cover_image_url?: string | null;
  owner_banner_url?: string | null;
  default_tournament_banner_url?: string | null;
  default_tournament_round_robin_url?: string | null;
  default_tournament_scramble_url?: string | null;
  default_tournament_pool_play_url?: string | null;
  default_tournament_bracket_url?: string | null;
  default_league_banner_url?: string | null;
  default_event_banner_url?: string | null;
  default_lesson_banner_url?: string | null;
}

export type PromoAdDestinationType =
  | 'tournament'
  | 'league'
  | 'event'
  | 'lesson'
  | 'membership'
  | 'court_booking';

export type PromoAdAudienceScope = 'club_members' | 'all_players';

export interface AdDestinationOption {
  id?: string | null;
  destination_type: PromoAdDestinationType | string;
  title: string;
  subtitle?: string | null;
  status_label?: string | null;
  is_available: boolean;
}

export interface ResolvedAdDestination {
  ad_id: string;
  valid: boolean;
  reason?: string | null;
  club_id?: string | null;
  club_name?: string | null;
  is_global?: boolean;
  destination_type?: PromoAdDestinationType | string | null;
  destination_id?: string | null;
  destination_title?: string | null;
  target_route?: string | null;
  target_params?: Record<string, string>;
}

export interface ClubCarouselSlide {
  id: string;
  club_id: string;
  title?: string | null;
  subtitle?: string | null;
  tag?: string | null;
  image_url: string;
  destination_type?: PromoAdDestinationType | string | null;
  destination_id?: string | null;
  destination_title?: string | null;
  audience_scope?: PromoAdAudienceScope | string;
  needs_destination_update?: boolean;
  destination_available?: boolean;
  cta_text?: string | null;
  cta_route?: string | null;
  display_order: number;
  is_active: boolean;
  start_date?: string | null;
  end_date?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface PlatformPublicBranding {
  platform_name: string;
  platform_support_email: string;
  maintenance_mode: boolean;
}

export interface PlatformBanner {
  id: string;
  banner_type:
    | 'player_home_tournament'
    | 'player_home_league'
    | 'club_home_tournament'
    | 'club_home_league'
    | string;
  image_url?: string | null;
  resolved_image_url?: string | null;
  default_image_url?: string | null;
  is_custom?: boolean;
  title?: string | null;
  subtitle?: string | null;
  cta_text?: string | null;
  cta_destination?: string | null;
  is_active: boolean;
  platform_name?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface UpdatePlatformBannerPayload {
  image_url?: string | null;
  title?: string | null;
  subtitle?: string | null;
  cta_text?: string | null;
  cta_destination?: string | null;
  is_active?: boolean;
}

export interface UniversalPromotionalAd {
  id: string;
  club_id?: string | null;
  club_name?: string | null;
  club_logo_url?: string | null;
  is_global?: boolean;
  title?: string | null;
  subtitle?: string | null;
  tag?: string | null;
  image_url: string;
  destination_type?: PromoAdDestinationType | string | null;
  destination_id?: string | null;
  destination_title?: string | null;
  audience_scope?: PromoAdAudienceScope | string;
  needs_destination_update?: boolean;
  destination_available?: boolean;
  cta_text?: string | null;
  cta_route?: string | null;
  display_order: number;
  is_active: boolean;
  start_date?: string | null;
  end_date?: string | null;
  created_at?: string;
}

export interface UpdateClubPayload {
  name?: string;
  logo_url?: string | null;
  cover_image_url?: string | null;
  short_description?: string | null;
  description?: string | null;
  contact_email?: string | null;
  contact_phone?: string | null;
  website?: string | null;
  established_year?: number | null;
  address_line1?: string | null;
  address_line2?: string | null;
  city?: string | null;
  state?: string | null;
  postal_code?: string | null;
  country?: string | null;
  operating_days?: string | null;
  opening_time?: string;
  closing_time?: string;
  timezone?: string;
  holiday_closure_notes?: string | null;
  facilities_summary?: string | null;
  operating_hours?: WeeklyOperatingHoursMap | null;
  tournament_configuration?: Record<string, any> | null;
}

export interface CreateClubPayload {
  name: string;
  slug?: string;
  short_description?: string | null;
  description?: string | null;
  contact_email?: string | null;
  contact_phone?: string | null;
  website?: string | null;
  established_year?: number | null;
  address_line1?: string | null;
  address_line2?: string | null;
  city?: string | null;
  state?: string | null;
  postal_code?: string | null;
  country?: string | null;
  operating_days?: string | null;
  opening_time?: string;
  closing_time?: string;
  timezone?: string;
  facilities_summary?: string | null;
  holiday_closure_notes?: string | null;
}

// ─── Club Membership ─────────────────────────────────────────────────────────

export interface MembershipInfo {
  membership_id: string;
  club_id: string;
  club_name: string;
  club_slug: string;
  role: ClubRole;
  role_label: string;
  custom_role_id?: string | null;
  custom_role_name?: string | null;
  permissions?: string[];
  is_active: boolean;
}

export interface ClubMembershipDetail {
  id: string;
  user_id: string;
  club_id: string;
  role: ClubRole;
  role_label: string;
  custom_role_id?: string | null;
  custom_role_name?: string | null;
  permissions?: string[];
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface UserClubItem {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  is_active: boolean;
  membership_id: string;
  role: ClubRole;
  role_label: string;
  membership_is_active: boolean;
  created_at: string;
  updated_at: string;
}

// ─── Member Management ───────────────────────────────────────────────────────

export interface ClubMember {
  id: string;
  user_id: string;
  club_id: string;
  role: ClubRole;
  role_label: string;
  custom_role_id?: string | null;
  custom_role_name?: string | null;
  permissions?: string[];
  is_active: boolean;
  user_email: string;
  user_full_name: string | null;
  profile_image_url?: string | null;
  created_at: string;
  updated_at: string;
}

export interface AddMemberPayload {
  email: string;
  role?: ClubRole;
  custom_role_id?: string | null;
  full_name?: string;
  phone_country_code?: string;
  phone?: string;
  temporary_password?: string;
  password?: string;
}

export interface UpdateMemberPayload {
  role?: ClubRole;
  custom_role_id?: string | null;
  clear_custom_role?: boolean;
  is_active?: boolean;
}

export interface CustomRole {
  id: string;
  club_id: string;
  name: string;
  description: string | null;
  permissions: string[];
  staff_count: number;
  created_at: string;
  updated_at: string;
}

export interface CreateCustomRolePayload {
  name: string;
  description?: string | null;
  permissions: string[];
}

export interface UpdateCustomRolePayload {
  name?: string;
  description?: string | null;
  permissions?: string[];
}

// ─── Phase 6: Club Dashboard ─────────────────────────────────────────────────

export interface DashboardMembershipsSummary {
  total_players: number;
  active_players: number;
  pending_requests: number;
}

export interface DashboardBookingsSummary {
  today_count: number;
  upcoming_count: number;
}

export interface DashboardCompetitionsSummary {
  upcoming_tournaments: number;
  upcoming_leagues: number;
}

export interface DashboardTodayScheduleItem {
  id: string;
  title: string;
  item_type: 'event' | 'lesson';
  status: string;
  status_label: string;
  start_at: string;
  end_at: string;
  location: string | null;
  capacity: number | null;
  registered_count: number;
}

export interface DashboardEventsLessonsSummary {
  upcoming_events: number;
  upcoming_lessons: number;
  today_item: DashboardTodayScheduleItem | null;
}

export interface DashboardPaymentsSummary {
  pending_count: number;
  pending_amount: string;
  succeeded_count: number;
  total_revenue: string;
}

export interface DashboardStaffSummary {
  total_staff: number;
  active_staff: number;
}

export interface ClubDashboardResponse {
  club_id: string;
  club_name: string;
  memberships: DashboardMembershipsSummary;
  bookings: DashboardBookingsSummary;
  competitions: DashboardCompetitionsSummary;
  events_and_lessons: DashboardEventsLessonsSummary;
  payments: DashboardPaymentsSummary | null;
  staff: DashboardStaffSummary;
}

// ─── Phase 2: Club Discovery & Membership Requests ──────────────────────────

export type MembershipRequestStatus = 'pending' | 'approved' | 'rejected' | 'withdrawn';

export const MEMBERSHIP_REQUEST_STATUS_LABELS: Record<MembershipRequestStatus, string> = {
  pending: 'Pending',
  approved: 'Approved',
  rejected: 'Rejected',
  withdrawn: 'Withdrawn',
} as const;

export interface MembershipRequest {
  id: string;
  club_id: string;
  club_name: string;
  club_slug: string;
  club_logo_url?: string | null;
  user_id: string;
  user_email: string;
  user_full_name: string | null;
  player_display_name: string | null;
  player_skill_rating: number | null;
  player_photo_url: string | null;
  status: MembershipRequestStatus;
  status_label: string;
  message: string | null;
  rejection_reason: string | null;
  reviewed_by_id: string | null;
  reviewed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface PublicClubDiscoveryResponse {
  items: Club[];
  total: number;
  page: number;
  page_size: number;
  has_more: boolean;
}

export interface DiscoverClubsParams {
  search?: string;
  city?: string;
  state?: string;
  page?: number;
  page_size?: number;
}

export interface CreateMembershipRequestPayload {
  message?: string;
  accepted_policy_version_ids?: string[];
}

export interface RejectMembershipRequestPayload {
  rejection_reason?: string;
}

// ─── Phase 3: Player Profile & Club Player Memberships ───────────────────────

export type PlayerMembershipStatus = 'active' | 'inactive' | 'suspended' | 'expired';

export const PLAYER_MEMBERSHIP_STATUS_LABELS: Record<PlayerMembershipStatus, string> = {
  active: 'Active',
  inactive: 'Inactive',
  suspended: 'Suspended',
  expired: 'Expired',
} as const;

export interface PlayerProfile {
  id: string;
  user_id: string;
  display_name: string | null;
  first_name: string | null;
  last_name: string | null;
  full_name?: string | null;
  email?: string | null;
  phone_country_code?: string | null;
  phone: string | null;
  date_of_birth: string | null;
  age?: number | null;
  gender?: string | null;
  profile_image_url: string | null;
  bio: string | null;
  play_style?: string | null;
  preferred_format?: string | null;
  dominant_hand?: string | null;
  skill_rating?: number | null;
  personal_info_saved?: boolean;
  playing_details_saved?: boolean;
  created_at: string;
  updated_at: string;
}

export interface CreatePlayerProfilePayload {
  display_name?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  full_name?: string | null;
  phone_country_code?: string | null;
  phone?: string | null;
  date_of_birth?: string | null;
  gender?: string | null;
  profile_image_url?: string | null;
  bio?: string | null;
  play_style?: string | null;
  preferred_format?: string | null;
  dominant_hand?: string | null;
  skill_rating?: number | null;
}

export interface UpdatePlayerProfilePayload {
  display_name?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  full_name?: string | null;
  phone_country_code?: string | null;
  phone?: string | null;
  date_of_birth?: string | null;
  gender?: string | null;
  profile_image_url?: string | null;
  bio?: string | null;
  play_style?: string | null;
  preferred_format?: string | null;
  dominant_hand?: string | null;
  skill_rating?: number | null;
}

export interface PlayerSignupPayload {
  email: string;
  password: string;
  first_name: string;
  last_name: string;
  full_name: string;
  display_name: string;
  phone_country_code?: string | null;
  phone: string;
  gender: string;
  date_of_birth: string;
  bio: string;
  play_style: string;
  preferred_format: string;
  dominant_hand: string;
  skill_rating: number;
}

export interface PlayerClub {
  club_id: string;
  club_name: string;
  club_slug: string;
  membership_id: string;
  membership_number: string | null;
  status: PlayerMembershipStatus;
  joined_at: string;
  expires_at: string | null;
  logo_url?: string | null;
  short_description?: string | null;
  description?: string | null;
  address_line1?: string | null;
  address_line2?: string | null;
  city?: string | null;
  state?: string | null;
  postal_code?: string | null;
  country?: string | null;
  contact_email?: string | null;
  contact_phone?: string | null;
  website?: string | null;
  operating_days?: string[] | string | null;
  opening_time?: string | null;
  closing_time?: string | null;
  timezone?: string;
  facilities_summary?: string | null;
  established_year?: number | null;
}

export interface PlayerClubDetail {
  id: string;
  user_id: string;
  club_id: string;
  club_name: string;
  membership_number: string | null;
  status: PlayerMembershipStatus;
  joined_at: string;
  expires_at: string | null;
  logo_url?: string | null;
  short_description?: string | null;
  description?: string | null;
  address_line1?: string | null;
  address_line2?: string | null;
  city?: string | null;
  state?: string | null;
  postal_code?: string | null;
  country?: string | null;
  contact_email?: string | null;
  contact_phone?: string | null;
  website?: string | null;
  operating_days?: string[] | string | null;
  opening_time?: string | null;
  closing_time?: string | null;
  timezone?: string;
  facilities_summary?: string | null;
  established_year?: number | null;
  created_at: string;
  updated_at: string;
}

export interface PlayerActivityItem {
  id: string;
  activity_type: string;
  title: string;
  description: string;
  timestamp: string;
  entity_type: string;
  entity_id: string;
}

export type UpcomingActivityType = 'tournament' | 'league' | 'event' | 'lesson';

export interface UpcomingActivityItem {
  id: string;
  activity_type: UpcomingActivityType;
  title: string;
  description?: string | null;
  club_id: string;
  club_name: string;
  club_location?: string | null;
  is_member?: boolean;
  start_date: string;
  end_date?: string | null;
  image_url?: string | null;
  location?: string | null;
  price?: number | null;
  currency?: string;
  status: string;
  status_label: string;
  competition_status?: string | null;
  competition_status_label?: string | null;
  registration_status?: string | null;
  registration_status_label?: string | null;
  format_label?: string | null;
  is_registration_open: boolean;
  is_registered: boolean;
  available_spots?: number | null;
  max_participants?: number | null;
}

export interface UpcomingActivitiesResponse {
  items: UpcomingActivityItem[];
  total: number;
  has_more: boolean;
}

export type PlayerBookingActivityType = 'court' | 'tournament' | 'league' | 'event' | 'lesson';

export interface PlayerBookingItem {
  id: string;
  activity_type: PlayerBookingActivityType;
  record_id: string;
  activity_id?: string | null;
  title: string;
  description?: string | null;
  club_id: string;
  club_name: string;
  status: string;
  status_label: string;
  start_at: string;
  end_at?: string | null;
  location?: string | null;
  price: number;
  currency: string;
  image_url?: string | null;
  details?: Record<string, any>;
  created_at: string;
}

export interface PlayerBookingsResponse {
  items: PlayerBookingItem[];
  total: number;
  has_more: boolean;
}

export interface ClubPlayerMember {
  id: string;
  user_id: string;
  club_id: string;
  user_email: string;
  user_full_name: string | null;
  profile_image_url?: string | null;
  membership_number: string | null;
  status: PlayerMembershipStatus;
  status_label: string;
  joined_at: string;
  expires_at: string | null;
  created_at: string;
  updated_at: string;
  is_subscriber?: boolean;
  is_paid_member?: boolean;
  subscription_status?: string | null;
  subscription_id?: string | null;
  plan_name?: string | null;
  plan_price?: number | string | null;
}

export interface UpdateClubPlayerMemberPayload {
  status?: PlayerMembershipStatus;
  membership_number?: string | null;
  expires_at?: string | null;
}

// ─── Permissions (Frontend UX Only) ──────────────────────────────────────────
// Backend authorization is always the authoritative source of truth.

export type ClubPermission =
  | 'manage_club'
  | 'manage_users'
  | 'manage_roles'
  | 'manage_settings'
  | 'manage_policies'
  | 'manage_payments'
  | 'manage_events'
  | 'manage_lessons'
  | 'manage_members'
  | 'manage_memberships'
  | 'manage_bookings'
  | 'manage_courts'
  | 'manage_reports'
  | 'manage_tournaments'
  | 'manage_leagues'
  | 'manage_teams'
  | 'manage_matches'
  | 'manage_scores'
  | 'manage_standings'
  | 'manage_results'
  | 'manage_schedules';

export const ROLE_PERMISSIONS: Record<ClubRole, readonly ClubPermission[]> = {
  club_owner: [
    'manage_club',
    'manage_users',
    'manage_roles',
    'manage_settings',
    'manage_policies',
    'manage_payments',
    'manage_events',
    'manage_lessons',
    'manage_members',
    'manage_memberships',
    'manage_bookings',
    'manage_courts',
    'manage_reports',
    'manage_tournaments',
    'manage_leagues',
    'manage_teams',
    'manage_matches',
    'manage_scores',
    'manage_standings',
    'manage_results',
    'manage_schedules',
  ],
  club_manager: [
    'manage_members',
    'manage_memberships',
    'manage_payments',
    'manage_events',
    'manage_lessons',
    'manage_bookings',
    'manage_courts',
    'manage_reports',
    'manage_tournaments',
    'manage_leagues',
    'manage_teams',
    'manage_matches',
    'manage_scores',
    'manage_standings',
    'manage_results',
    'manage_schedules',
  ],
  tournament_director: [
    'manage_tournaments',
    'manage_leagues',
    'manage_teams',
    'manage_matches',
    'manage_scores',
    'manage_standings',
    'manage_results',
    'manage_schedules',
  ],
  staff_member: [],
} as const;

// ─── Authentication ──────────────────────────────────────────────────────────

export interface AuthResponse {
  access_token: string;
  refresh_token: string;
  token_type: string;
  user: User;
  memberships: MembershipInfo[];
}

export interface TokenRefreshResponse {
  access_token: string;
  refresh_token?: string | null;
  token_type: string;
}

// ─── Auth Session State ──────────────────────────────────────────────────────
// Stored in Zustand (non-sensitive metadata only).
// Tokens are stored in SecureStore, not here.

export type AuthPortal = 'platform' | 'club' | 'player';

export interface AuthSession {
  user: User | null;
  memberships: MembershipInfo[];
  activeMembership: MembershipInfo | null;
  activePortal: AuthPortal | null;
  isAuthenticated: boolean;
  isLoading: boolean;
}

// ─── API Error ───────────────────────────────────────────────────────────────

export interface ApiError {
  detail: string | ApiValidationError[];
  status?: number;
}

export interface ApiValidationError {
  loc: (string | number)[];
  msg: string;
  type: string;
}

export type ApiErrorType =
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'VALIDATION_ERROR'
  | 'RATE_LIMITED'
  | 'SERVER_ERROR'
  | 'NETWORK_ERROR'
  | 'UNKNOWN_ERROR';

// ─── Tournament Foundation (Phase 4) ──────────────────────────────────────────

export type TournamentFormat = 'round_robin' | 'pool_play' | 'scramble' | 'bracket';

export const TOURNAMENT_FORMAT_LABELS: Record<TournamentFormat, string> = {
  round_robin: 'Round Robin',
  pool_play: 'Pool Play',
  scramble: 'Scramble',
  bracket: 'Bracket',
} as const;

export type TournamentStatus =
  | 'draft'
  | 'registration_open'
  | 'registration_closed'
  | 'in_progress'
  | 'results_pending'
  | 'completed'
  | 'not_conducted'
  | 'cancelled';

export const TOURNAMENT_STATUS_LABELS: Record<TournamentStatus, string> = {
  draft: 'Draft',
  registration_open: 'Registration Open',
  registration_closed: 'Registration Closed',
  in_progress: 'In Progress',
  results_pending: 'Results Pending',
  completed: 'Completed',
  not_conducted: 'Not Conducted',
  cancelled: 'Cancelled',
} as const;

export type TournamentVisibility = 'public' | 'private';

export const TOURNAMENT_VISIBILITY_LABELS: Record<TournamentVisibility, string> = {
  public: 'Public',
  private: 'Private (Members Only)',
} as const;

export type TournamentRegistrationStatus =
  | 'confirmed'
  | 'pending'
  | 'waitlisted'
  | 'withdrawn'
  | 'cancelled';

export const REGISTRATION_STATUS_LABELS: Record<TournamentRegistrationStatus, string> = {
  confirmed: 'Confirmed',
  pending: 'Pending',
  waitlisted: 'Waitlisted',
  withdrawn: 'Withdrawn',
  cancelled: 'Cancelled',
} as const;

export interface ScoringRules {
  game_format: string;
  target_score: number;
  win_by: number;
  skill_level_mode?: 'single' | 'range' | string;
  skill_level?: string;
  min_skill_level?: string;
  max_skill_level?: string;
  min_age?: number;
  max_age?: number;
}

export interface ClosureEligibility {
  can_close: boolean;
  confirmed_count: number;
  minimum_required: number;
  unit_label: string;
  unit_label_plural: string;
  is_even: boolean;
  pending_count: number;
  incomplete_teams_count: number;
  blocking_reason: string | null;
}

export interface SetupCourtItem {
  id: string;
  name: string;
  court_number?: number | null;
  surface_type?: string | null;
  indoor_outdoor?: string;
  is_active: boolean;
}

export interface TournamentSetupResponse {
  tournament_id: string;
  format: TournamentFormat | string;
  tournament_status: string;
  workflow_state: string;
  configuration_stage: string;
  configuration_saved: boolean;
  configuration_saved_at?: string | null;
  is_generated: boolean;
  is_completed?: boolean;
  is_locked?: boolean;
  can_start: boolean;
  is_valid: boolean;
  validation_error?: string | null;
  closure_eligibility?: ClosureEligibility | null;
  confirmed_count: number;
  confirmed_players_count: number;
  is_doubles: boolean;
  unit_label: string;
  recommended_summary: string;
  available_courts: SetupCourtItem[];
  selected_court_ids: string[];
  courts_count: number;
  rounds_count?: number | null;
  estimated_matches?: number | null;
  bracket_type?: string | null;
  bracket_size?: number | null;
  byes_count?: number | null;
  selected_pools?: number | null;
  selected_qualifiers_per_pool?: number | null;
  balance_tolerance?: number | null;
  selected_rounds?: number | null;
  selected_rotation_rule?: string | null;
  pool_play_setup?: any;
  scramble_setup?: any;
}

export interface TournamentConfigurationSavePayload {
  selected_court_ids?: string[];
  courts_count?: number;
  number_of_pools?: number;
  qualifiers_per_pool?: number;
  balance_tolerance?: number;
  bracket_type?: string;
  rounds?: number;
  rotation_rule?: string;
  matches_per_player?: number;
  scheduling_mode?: string;
}

export interface OfficialPlacementSummary {
  id?: string | null;
  team_id?: string | null;
  player_membership_id?: string | null;
  name?: string | null;
  display_name?: string | null;
  type?: 'player' | 'team' | string;
  members?: string[];
  wins?: number;
  losses?: number;
  points_differential?: number;
}

export interface Tournament {
  id: string;
  club_id: string;
  club_name?: string | null;
  club_slug?: string | null;
  created_by_user_id: string | null;
  name: string;
  description: string | null;
  banner_image_url?: string | null;
  resolved_banner_url?: string | null;
  status: TournamentStatus;
  status_label: string;
  competition_status?: string;
  competition_status_label?: string;
  registration_status?: string;
  registration_status_label?: string;
  is_postponed?: boolean;
  postponed_reason?: string | null;
  can_register?: boolean;
  can_close_registration?: boolean;
  can_reopen_registration?: boolean;
  can_start?: boolean;
  can_view_results?: boolean;
  result_status?: 'not_available' | 'pending' | 'finalized' | string;
  result_status_label?: string;
  outcome_reason?: string | null;
  outcome_reason_label?: string | null;
  outcome_reason_description?: string | null;
  official_winner?: OfficialPlacementSummary | null;
  official_runner_up?: OfficialPlacementSummary | null;
  recorded_matches_count?: number;
  total_matches_count?: number;
  minimum_participants_required?: number | null;
  is_minimum_participation_met?: boolean;
  minimum_override?: boolean;
  minimum_override_reason?: string | null;
  original_start_date?: string | null;
  original_end_date?: string | null;
  cancellation_reason?: string | null;
  club_timezone?: string;
  workflow_state?: string | null;
  workflow_state_label?: string | null;
  configuration_saved?: boolean;
  configuration_saved_at?: string | null;
  structure_generated?: boolean;
  closure_eligibility?: ClosureEligibility | null;
  format: TournamentFormat;
  format_label: string;
  visibility: TournamentVisibility;
  visibility_label: string;
  start_date: string;
  end_date: string;
  registration_open_at: string;
  registration_close_at: string;
  location_name: string | null;
  min_participants: number | null;
  max_participants: number | null;
  scoring_rules: ScoringRules;
  competition_category?: string | null;
  format_configuration?: {
    qualifiers_per_pool?: number;
    points_to_win?: number;
    win_by?: number;
    [key: string]: unknown;
  } | null;
  tiebreaker_rules: string[];
  participant_count: number;
  teams_count?: number | null;
  confirmed_players_count?: number | null;
  is_registered?: boolean;
  my_registration_status?: string | null;
  is_registration_open?: boolean;
  created_at: string;
  updated_at: string;
}

export interface TournamentDiscoveryItem {
  id: string;
  club_id: string;
  club_name: string;
  club_slug: string;
  name: string;
  description: string | null;
  banner_image_url?: string | null;
  resolved_banner_url?: string | null;
  status: TournamentStatus;
  status_label: string;
  competition_status?: string;
  competition_status_label?: string;
  registration_status?: string;
  registration_status_label?: string;
  is_postponed?: boolean;
  postponed_reason?: string | null;
  can_register?: boolean;
  can_close_registration?: boolean;
  can_reopen_registration?: boolean;
  can_start?: boolean;
  can_view_results?: boolean;
  result_status?: 'not_available' | 'pending' | 'finalized' | string;
  result_status_label?: string;
  outcome_reason?: string | null;
  outcome_reason_label?: string | null;
  outcome_reason_description?: string | null;
  official_winner?: OfficialPlacementSummary | null;
  official_runner_up?: OfficialPlacementSummary | null;
  recorded_matches_count?: number;
  total_matches_count?: number;
  minimum_participants_required?: number | null;
  is_minimum_participation_met?: boolean;
  original_start_date?: string | null;
  original_end_date?: string | null;
  cancellation_reason?: string | null;
  club_timezone?: string;
  workflow_state?: string | null;
  workflow_state_label?: string | null;
  format: TournamentFormat;
  format_label: string;
  format_configuration?: {
    qualifiers_per_pool?: number;
    points_to_win?: number;
    win_by?: number;
    [key: string]: unknown;
  } | null;
  visibility: TournamentVisibility;
  visibility_label: string;
  start_date: string;
  end_date: string;
  registration_open_at: string;
  registration_close_at: string;
  location_name: string | null;
  min_participants: number | null;
  max_participants: number | null;
  participant_count: number;
  teams_count?: number | null;
  confirmed_players_count?: number | null;
  is_registration_open: boolean;
  is_registered?: boolean;
  my_registration_id?: string | null;
  my_registration_status?: string | null;
  scoring_rules?: ScoringRules;
}

export interface CreateTournamentPayload {
  name: string;
  description?: string | null;
  banner_image_url?: string | null;
  format: TournamentFormat;
  visibility?: TournamentVisibility;
  start_date: string;
  end_date: string;
  registration_open_at: string;
  registration_close_at: string;
  location_name?: string | null;
  min_participants?: number | null;
  max_participants?: number | null;
  format_configuration?: Record<string, unknown> | null;
  scoring_rules?: ScoringRules;
  tiebreaker_rules?: string[];
}

export interface UpdateTournamentPayload {
  name?: string;
  description?: string | null;
  banner_image_url?: string | null;
  format?: TournamentFormat;
  visibility?: TournamentVisibility;
  start_date?: string;
  end_date?: string;
  registration_open_at?: string;
  registration_close_at?: string;
  location_name?: string | null;
  min_participants?: number | null;
  max_participants?: number | null;
  format_configuration?: Record<string, unknown> | null;
  scoring_rules?: ScoringRules;
  tiebreaker_rules?: string[];
}

export interface TournamentRegistrationItem {
  id: string;
  tournament_id: string;
  player_membership_id: string;
  user_id: string;
  user_email: string;
  user_full_name: string | null;
  display_name: string | null;
  membership_number: string | null;
  status: TournamentRegistrationStatus;
  status_label: string;
  seed: number | null;
  skill_rating?: number | null;
  notes: string | null;
  registered_at: string;
  cancelled_at: string | null;
  created_at: string;
  updated_at: string;
}

export type TournamentRegistration = TournamentRegistrationItem;

export interface UpdateRegistrationPayload {
  status?: TournamentRegistrationStatus;
  seed?: number | null;
  notes?: string | null;
}

export interface PlayerRegistrationResponse {
  id: string;
  tournament_id: string;
  status: TournamentRegistrationStatus;
  status_label: string;
  registered_at: string;
  message: string;
  reference_number?: string | null;
  registration_type?: string | null;
  team_id?: string | null;
  team_name?: string | null;
  partner_membership_id?: string | null;
  partner_name?: string | null;
  partner_email?: string | null;
  fee_amount?: number | null;
  payment_status?: string | null;
  payment_method?: string | null;
  notes?: string | null;
  tournament_name?: string | null;
  tournament_format?: string | null;
  tournament_format_label?: string | null;
  division?: string | null;
  location_name?: string | null;
  start_date?: string | null;
  end_date?: string | null;
  player_name?: string | null;
  player_email?: string | null;
  skill_level?: string | null;
  cancelled_at?: string | null;
  participant_count?: number | null;
  teams_count?: number | null;
  confirmed_players_count?: number | null;
}

export interface PlayerTournamentRegistrationStatus {
  is_registered: boolean;
  status?: TournamentRegistrationStatus | null;
  status_label?: string | null;
  registration?: PlayerRegistrationResponse | null;
}

export interface PlayerSelfRegistrationPayload {
  team_name?: string | null;
  partner_membership_id?: string | null;
  partner_email?: string | null;
  partner_name?: string | null;
  partner_skill_level?: string | null;
  skill_level?: string | null;
  gender?: string | null;
  age?: number | null;
  payment_method?: string | null;
  notes?: string | null;
}

export interface EligiblePartnerItem {
  membership_id: string;
  user_id: string;
  full_name: string;
  email: string;
  membership_number?: string | null;
  gender?: string | null;
  profile_image_url?: string | null;
  skill_rating?: number | null;
}

// ─── Phase 5: Competition (Round Robin Engine) ──────────────────────────────

export interface TeamMember {
  id: string;
  team_id: string;
  player_membership_id: string;
  user_id: string | null;
  user_email: string | null;
  display_name: string | null;
  membership_number: string | null;
  skill_rating?: number | null;
  created_at: string;
}

export interface Team {
  id: string;
  tournament_id: string;
  name: string;
  seed: number | null;
  members: TeamMember[];
  created_at: string;
  updated_at: string;
}

export interface CreateTeamPayload {
  name: string;
  seed?: number | null;
  player_membership_ids: string[]; // 1 for Singles, 2 for Doubles
}

export interface UpdateTeamPayload {
  name?: string;
  seed?: number | null;
  player_membership_ids?: string[];
}

export type MatchStatus = 'pending' | 'in_progress' | 'completed' | 'cancelled' | 'waiting';

export const MATCH_STATUS_LABELS: Record<MatchStatus, string> = {
  pending: 'Scheduled',
  in_progress: 'In Progress',
  completed: 'Completed',
  cancelled: 'Cancelled',
  waiting: 'Waiting',
} as const;

export interface MatchTeamSummary {
  id: string;
  name: string;
  seed: number | null;
}

export interface Match {
  id: string;
  tournament_id: string;
  round_number: number | null;
  round?: number | null;
  match_number: number | null;
  team_a_id: string | null;
  team_b_id: string | null;
  team_a: MatchTeamSummary | null;
  team_b: MatchTeamSummary | null;
  side_a_participants?: MatchParticipant[];
  side_b_participants?: MatchParticipant[];
  sit_out_participant?: MatchParticipant | null;
  participants?: MatchParticipant[];
  status: MatchStatus;
  status_label: string;
  score_a: number | null;
  score_b: number | null;
  winner_team_id: string | null;
  winner_team: MatchTeamSummary | null;
  winner_side?: 'side_a' | 'side_b' | null;
  stage?: 'pool' | 'championship' | null;
  pool_id?: string | null;
  bracket_round?: number | null;
  bracket_position?: number | null;
  bracket_section?: 'winners' | 'losers' | 'consolation' | 'finals' | string | null;
  label?: string | null;
  next_match_id?: string | null;
  next_match_slot?: 'team_a' | 'team_b' | null;
  winner_next_match_number?: number | null;
  loser_next_match_id?: string | null;
  loser_next_match_slot?: 'team_a' | 'team_b' | null;
  loser_next_match_number?: number | null;
  feeder_a_label?: string | null;
  feeder_b_label?: string | null;
  is_conditional?: boolean | null;
  wb_champion_slot?: 'team_a' | 'team_b' | string | null;
  court_id?: string | null;
  court_name?: string | null;
  court_number?: number | string | null;
  scheduled_start_at?: string | null;
  scheduled_end_at?: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}


export interface MatchResultPayload {
  score_a: number;
  score_b: number;
}

export interface StandingRow {
  rank: number;
  team_id: string;
  team_name: string;
  team_seed: number | null;
  wins: number;
  losses: number;
  matches_played: number;
  points_scored: number;
  points_allowed: number;
  points_differential: number;
  status?: string;
}

export interface StandingsResponse {
  tournament_id: string;
  standings: StandingRow[];
}

export interface GenerationResponse {
  tournament_id: string;
  teams_count: number;
  matches_generated: number;
  rounds_count: number;
  message: string;
}

// ─── Phase 6: Pool Play & Championship Competition ──────────────────────────

export interface PoolTeam {
  id: string;
  pool_id: string;
  team_id: string;
  position: number;
  team: Team | null;
  created_at: string;
}

export interface Pool {
  id: string;
  tournament_id: string;
  name: string;
  order_index: number;
  created_at: string;
  updated_at: string;
  pool_teams: PoolTeam[];
}

export interface PoolStandingRow extends StandingRow {
  pool_id: string;
  pool_name: string;
  qualified: boolean;
}

export interface PoolStandingsResponse {
  pool_id: string;
  pool_name: string;
  standings: PoolStandingRow[];
}

export interface AllPoolsStandingsResponse {
  tournament_id: string;
  pools: PoolStandingsResponse[];
}

export interface PoolConfigureRequest {
  number_of_pools: number;
  qualifiers_per_pool: number;
  pool_names?: string[];
}

export interface PoolManualAssignRequest {
  assignments: { team_id: string; pool_id: string }[];
}

export interface PoolPlayGenerationResponse {
  tournament_id: string;
  pools_count: number;
  teams_count: number;
  matches_generated: number;
  message: string;
}

export interface ChampionshipGenerationResponse {
  tournament_id: string;
  qualifiers_count: number;
  rounds_count: number;
  matches_generated: number;
  message: string;
}

// ─── Phase 7: Scramble Competition ──────────────────────────────────────────

export interface MatchParticipant {
  id: string;
  player_membership_id: string;
  side: 'side_a' | 'side_b' | 'sit_out';
  partner_slot: number;
  user_id?: string | null;
  display_name?: string | null;
  membership_number?: string | null;
}

export interface ScrambleConfigureRequest {
  rounds?: number;
  matches_per_player?: number | null;
  partner_rotation?: string;
}

export interface ScrambleGenerationResponse {
  tournament_id: string;
  participants_count: number;
  rounds_count: number;
  matches_generated: number;
  message: string;
}

export interface ScrambleStandingRow {
  rank: number;
  player_membership_id: string;
  user_id: string;
  display_name: string;
  wins: number;
  losses: number;
  matches_played: number;
  points_scored: number;
  points_allowed: number;
  points_differential: number;
}

export interface ScrambleStandingsResponse {
  tournament_id: string;
  standings: ScrambleStandingRow[];
}


// ─── Phase 8: Standalone Bracket Competition ─────────────────────────────────

export interface BracketGenerationResponse {
  tournament_id: string;
  teams_count: number;
  bracket_size: number;
  rounds_count: number;
  matches_generated: number;
  byes_count: number;
  /** Number of matches that are currently completed (includes BYE-auto-resolved matches). */
  played_matches_count: number;
  message: string;
}

export interface BracketSummaryResponse {
  tournament_id: string;
  teams_count: number;
  bracket_size: number;
  total_rounds?: number;
  rounds_count?: number;
  byes_count?: number;
  matches_total?: number;
  matches_played: number;
  matches_remaining: number;
  current_round?: number | null;
  /** null until the final match is completed. */
  champion_team_id: string | null;
  champion_team_name: string | null;
}

// ─── Phase 9: League Competition Engine ───────────────────────────────────────

export type LeagueStatus =
  | 'draft'
  | 'registration_open'
  | 'registration_closed'
  | 'in_progress'
  | 'playoffs'
  | 'results_pending'
  | 'completed'
  | 'not_conducted'
  | 'cancelled';

export const LEAGUE_STATUS_LABELS: Record<LeagueStatus, string> = {
  draft: 'Draft',
  registration_open: 'Registration Open',
  registration_closed: 'Registration Closed',
  in_progress: 'In Progress',
  playoffs: 'Playoffs',
  results_pending: 'Results Pending',
  completed: 'Completed',
  not_conducted: 'Not Conducted',
  cancelled: 'Cancelled',
} as const;

export type LeagueWeekType = 'regular_season' | 'playoffs';
export type LeagueWeekStatus = 'pending' | 'in_progress' | 'completed';

export interface ScoringRules {
  game_format: string;
  target_score: number;
  win_by: number;
  skill_level_mode?: 'single' | 'range' | string;
  skill_level?: string;
  min_skill_level?: string;
  max_skill_level?: string;
  min_age?: number;
  max_age?: number;
}

export interface LeagueSummary {
  id: string;
  club_id: string;
  club_name?: string | null;
  club_slug?: string | null;
  name: string;
  description: string | null;
  banner_image_url?: string | null;
  resolved_banner_url?: string | null;
  status: LeagueStatus;
  status_display: string;
  competition_status?: string;
  competition_status_label?: string;
  registration_status?: string | null;
  registration_status_label?: string;
  is_registration_open?: boolean;
  is_postponed?: boolean;
  postponed_reason?: string | null;
  can_register?: boolean;
  can_close_registration?: boolean;
  can_reopen_registration?: boolean;
  can_start?: boolean;
  can_view_results?: boolean;
  result_status?: 'not_available' | 'pending' | 'finalized' | string;
  result_status_label?: string;
  outcome_reason?: string | null;
  outcome_reason_label?: string | null;
  outcome_reason_description?: string | null;
  official_winner?: OfficialPlacementSummary | null;
  official_runner_up?: OfficialPlacementSummary | null;
  recorded_matches_count?: number;
  min_teams?: number | null;
  minimum_teams_required?: number;
  is_minimum_participation_met?: boolean;
  minimum_override?: boolean;
  minimum_override_reason?: string | null;
  original_start_date?: string | null;
  original_end_date?: string | null;
  cancellation_reason?: string | null;
  is_finalized?: boolean;
  has_unfinished_matches?: boolean;
  club_timezone?: string;
  number_of_weeks: number;
  current_week: number;
  team_size: number;
  playoff_team_count: number;
  max_teams?: number | null;
  registration_fee?: number | null;
  registration_open_at?: string | null;
  registration_close_at?: string | null;
  scoring_rules: ScoringRules | null;
  skill_level_mode?: 'single' | 'range' | string | null;
  skill_level?: string | null;
  min_skill_level?: string | null;
  max_skill_level?: string | null;
  start_date: string | null;
  end_date?: string | null;
  champion_team_id: string | null;
  champion_team?: { id: string; name: string } | null;
  category?: string | null;
  teams_count: number;
  current_teams_count?: number;
  weeks_count: number;
  total_weeks?: number;
  total_matches_count?: number;
  completed_matches_count?: number;
  is_registered?: boolean;
  my_team_id?: string | null;
  my_team_name?: string | null;
  created_at: string;
  updated_at: string;
}

export interface LeagueWeek {
  id: string;
  league_id: string;
  week_number: number;
  week_type: LeagueWeekType;
  week_type_display: string;
  status: LeagueWeekStatus;
  status_display: string;
  start_date?: string | null;
  end_date?: string | null;
  matches?: LeagueMatch[];
  created_at: string;
  updated_at: string;
}

export interface LeagueStandingRow {
  rank: number;
  team_id: string;
  team_name: string;
  members?: string[];
  matches_played: number;
  wins: number;
  losses: number;
  points_scored: number;
  points_allowed: number;
  points_differential: number;
}

export interface LeagueStandingsResponse {
  league_id: string;
  league_name: string;
  week_number: number | null;
  result_status?: string;
  results_available?: boolean;
  recorded_matches_count?: number;
  total_matches_count?: number;
  official_winner?: OfficialPlacementSummary | null;
  official_runner_up?: OfficialPlacementSummary | null;
  standings: LeagueStandingRow[];
}

export interface LeagueWeeklyStandingSnapshot {
  id: string;
  league_id: string;
  league_week_id: string;
  week_number: number;
  team_id: string;
  team_name: string;
  rank: number;
  matches_played: number;
  wins: number;
  losses: number;
  points_scored: number;
  points_allowed: number;
  points_differential: number;
}

export interface LeagueTeamMember {
  id: string;
  team_id?: string;
  player_membership_id?: string | null;
  display_name?: string | null;
  full_name?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  email?: string | null;
  phone?: string | null;
  gender?: string | null;
  age?: number | null;
  date_of_birth?: string | null;
  is_guest?: boolean;
  skill_rating?: number | null;
  user?: {
    full_name: string | null;
    display_name: string | null;
    email: string;
  } | null;
}

export interface LeagueEligiblePartner {
  membership_id: string;
  user_id: string;
  full_name: string;
  first_name?: string | null;
  last_name?: string | null;
  display_name?: string | null;
  email: string;
  phone_country_code?: string | null;
  phone?: string | null;
  membership_number?: string | null;
  gender?: string | null;
  age?: number | null;
  profile_image_url?: string | null;
  skill_rating?: number | null;
}

export interface PlayerLeagueRegisterPayload {
  teamName?: string | null;
  partnerMembershipId?: string | null;
  partnerName?: string | null;
  partnerFirstName?: string | null;
  partnerLastName?: string | null;
  partnerEmail?: string | null;
  partnerPhoneCountryCode?: string | null;
  partnerPhone?: string | null;
  partnerGender?: string | null;
  partnerDateOfBirth?: string | null;
  partnerAge?: number | null;
  partnerSkillRating?: number | null;
  skillRating?: number | null;
  phoneCountryCode?: string | null;
  phone?: string | null;
  gender?: string | null;
  dateOfBirth?: string | null;
  age?: number | null;
  notes?: string | null;
  paymentCollected?: boolean;
}

export interface LeagueTeam {
  id: string;
  league_id: string | null;
  name: string;
  seed: number | null;
  avg_skill_level?: number | null;
  members: LeagueTeamMember[];
  created_at?: string;
}

export interface LeagueMatch {
  id: string;
  tournament_id: string | null;
  league_id: string | null;
  league_week_id: string | null;
  week_number?: number | null;
  stage: string;
  round_number: number;
  match_number: number;
  bracket_round: number | null;
  bracket_position: number | null;
  status: 'pending' | 'in_progress' | 'completed' | 'bye';
  team_a_id: string | null;
  team_b_id: string | null;
  team_a_name?: string | null;
  team_b_name?: string | null;
  team_a_members?: string[];
  team_b_members?: string[];
  team_a?: { id: string; name: string; seed?: number | null } | null;
  team_b?: { id: string; name: string; seed?: number | null } | null;
  score_a: number | null;
  score_b: number | null;
  winner_team_id: string | null;
  winner_team_name?: string | null;
  winner_team?: { id: string; name: string } | null;
  next_match_id: string | null;
  next_match_slot: number | null;
  is_bye: boolean;
  court_id?: string | null;
  court_name?: string | null;
  court_number: number | null;
  duration_minutes?: number | null;
  scheduled_start_at?: string | null;
  scheduled_end_at?: string | null;
  completed_at: string | null;
}

export interface LeaguePlayoffsResponse {
  league_id: string;
  playoff_teams_count: number;
  rounds_count: number;
  champion_team_id: string | null;
  champion_team_name: string | null;
  matches_played: number;
  matches_remaining: number;
}

export interface CreateLeaguePayload {
  name: string;
  description?: string | null;
  banner_image_url?: string | null;
  number_of_weeks?: number;
  team_size?: number;
  playoff_team_count?: number;
  max_teams?: number | null;
  registration_fee?: number | null;
  registration_open_at?: string | null;
  registration_close_at?: string | null;
  scoring_rules?: ScoringRules | null;
  start_date?: string | null;
  end_date?: string | null;
}

export interface CreateLeagueTeamPayload {
  name: string;
  player_membership_ids: string[];
}

// ─── Phase 10: Courts & Court Management ─────────────────────────────────────

export type CourtEnvironment = 'indoor' | 'outdoor' | 'covered';
export type CourtStatus = 'active' | 'inactive';
export type CourtSurfaceType = string;

export interface Court {
  id: string;
  club_id: string;
  name: string;
  display_name: string | null;
  description: string | null;
  court_number: number | null;
  surface_type: string | null;
  photo_url?: string | null;
  indoor_outdoor: CourtEnvironment;
  price_per_hour?: number | string | null;
  booking_interval_minutes: number;
  status: CourtStatus;
  is_active: boolean;
  display_order: number;
  operating_hours?: WeeklyOperatingHoursMap | null;
  created_at: string;
  updated_at: string;
}

export interface PlayerCourt {
  id: string;
  club_id: string;
  name: string;
  display_name: string | null;
  court_number: number | null;
  surface_type: string | null;
  photo_url?: string | null;
  indoor_outdoor: CourtEnvironment;
  price_per_hour?: number | string | null;
  booking_interval_minutes?: number;
  display_order: number;
  description: string | null;
  operating_hours?: WeeklyOperatingHoursMap | null;
  tournament_configuration?: Record<string, any> | null;
}

export interface CourtCreateRequest {
  name: string;
  display_name?: string | null;
  description?: string | null;
  court_number?: number | null;
  surface_type?: string | null;
  photo_url?: string | null;
  indoor_outdoor?: CourtEnvironment;
  price_per_hour?: number | string | null;
  booking_interval_minutes?: number;
  opening_time?: string | null;
  closing_time?: string | null;
  is_active?: boolean;
  display_order?: number | null;
  operating_hours?: WeeklyOperatingHoursMap | null;
  tournament_configuration?: Record<string, any> | null;
}

export interface CourtUpdateRequest {
  name?: string;
  display_name?: string | null;
  description?: string | null;
  court_number?: number | null;
  surface_type?: string | null;
  photo_url?: string | null;
  indoor_outdoor?: CourtEnvironment;
  price_per_hour?: number | string | null;
  booking_interval_minutes?: number;
  opening_time?: string | null;
  closing_time?: string | null;
  is_active?: boolean;
  display_order?: number | null;
  operating_hours?: WeeklyOperatingHoursMap | null;
  tournament_configuration?: Record<string, any> | null;
}

export interface CourtReorderRequest {
  court_ids: string[];
}

// ─── Phase 7: Operating Hours & Facility Configuration ───────────────────────

export interface DayOperatingHours {
  is_closed: boolean;
  open_time: string | null;
  close_time: string | null;
}

export interface WeeklyOperatingHoursMap {
  monday: DayOperatingHours;
  tuesday: DayOperatingHours;
  wednesday: DayOperatingHours;
  thursday: DayOperatingHours;
  friday: DayOperatingHours;
  saturday: DayOperatingHours;
  sunday: DayOperatingHours;
}

export interface ClubOperatingHoursResponse {
  club_id: string;
  timezone: string;
  operating_hours: WeeklyOperatingHoursMap;
  fallback_opening_time: string;
  fallback_closing_time: string;
}

export interface OperatingHoursDisruptionItem {
  booking_id: string;
  court_id: string;
  court_name: string;
  player_id?: string | null;
  start_at: string;
  end_at: string;
  status: string;
}

export interface OperatingHoursDisruptionPreviewResponse {
  affected_bookings_count: number;
  affected_bookings: OperatingHoursDisruptionItem[];
  message: string;
}

export interface CourtOperatingHoursResponse {
  court_id: string;
  club_id: string;
  court_name: string;
  has_override: boolean;
  court_operating_hours?: WeeklyOperatingHoursMap | null;
  effective_operating_hours: WeeklyOperatingHoursMap;
  booking_interval_minutes?: number;
}

export interface CourtAffectedBookingItem {
  id: string;
  player_id?: string | null;
  start_at: string;
  end_at: string;
  status: string;
  booking_type: string;
}

export interface CourtAffectedBookingsResponse {
  court_id: string;
  court_name: string;
  upcoming_confirmed_bookings_count: number;
  bookings: CourtAffectedBookingItem[];
  message: string;
}

export interface CourtDisruptionPreviewRequest {
  operating_hours?: WeeklyOperatingHoursMap | null;
  booking_interval_minutes?: number | null;
}

export interface CourtDisruptionPreviewResponse {
  court_id: string;
  court_name: string;
  affected_bookings_count: number;
  affected_bookings: CourtAffectedBookingItem[];
  message: string;
}

// ─── Phase 11: Court Bookings & Reservations ──────────────────────────────────

export type BookingStatus = 'confirmed' | 'cancelled' | 'completed';
export type BookingType = 'player' | 'staff';

export interface BookingCourtInfo {
  id: string;
  name: string;
  display_name: string | null;
  surface_type: string | null;
  indoor_outdoor: CourtEnvironment;
  price_per_hour?: number | string | null;
  photo_url?: string | null;
}

export interface BookingPlayerInfo {
  id: string;
  user_id: string;
  display_name: string;
  first_name: string | null;
  last_name: string | null;
}

export interface Booking {
  id: string;
  club_id: string;
  court_id: string;
  player_id: string;
  created_by_user_id: string;
  booking_type: BookingType;
  status: BookingStatus;
  start_at: string;
  end_at: string;
  duration_minutes: number;
  price_per_hour?: number | string | null;
  total_price?: number | string | null;
  currency?: string;
  player_count?: number | null;
  notes: string | null;
  cancelled_at: string | null;
  cancelled_by_user_id: string | null;
  cancellation_reason: string | null;
  created_at: string;
  updated_at: string;
  court?: BookingCourtInfo | null;
  player?: BookingPlayerInfo | null;
  club_name?: string | null;
}

export type SlotStatus = 'AVAILABLE' | 'BOOKED' | 'MAINTENANCE' | 'BLOCKED' | 'PAST';

export interface TimeSlotAvailability {
  start_at: string;
  end_at: string;
  start_time?: string;
  end_time?: string;
  label?: string;
  is_available: boolean;
  is_past?: boolean;
  status: SlotStatus;
  booking_id: string | null;
}

export interface CourtAvailability {
  court_id: string;
  court_name: string;
  display_name: string | null;
  surface_type: string | null;
  indoor_outdoor: CourtEnvironment;
  price_per_hour?: number | string | null;
  booking_interval_minutes: number;
  is_closed?: boolean;
  open_time?: string | null;
  close_time?: string | null;
  slots: TimeSlotAvailability[];
}

export interface ClubAvailabilityResponse {
  club_id: string;
  date: string;
  opening_time: string;
  closing_time: string;
  timezone: string;
  courts: CourtAvailability[];
}

export interface BookingCreatePayload {
  court_id: string;
  start_at: string;
  end_at: string;
  notes?: string | null;
  player_count?: number | null;
}

export interface StaffBookingCreatePayload {
  court_id: string;
  player_id?: string | null;
  guest_name?: string | null;
  start_at: string;
  end_at: string;
  notes?: string | null;
  player_count?: number | null;
}

export interface BookingCancelPayload {
  cancellation_reason?: string | null;
}

export interface BookingPriceCalculation {
  court_id: string;
  court_name: string;
  duration_minutes: number;
  price_per_hour: number;
  total_price: number;
  currency: string;
}

// ─── Phase 12: Membership Plans & Subscriptions ───────────────────────────────

export type PlanStatus = 'active' | 'inactive';
export type PlanDurationUnit = 'monthly' | 'quarterly' | 'yearly';
export type SubscriptionStatus = 'scheduled' | 'active' | 'expired' | 'cancelled';

export const PLAN_STATUS_LABELS: Record<PlanStatus, string> = {
  active: 'Active',
  inactive: 'Inactive',
} as const;

export const PLAN_DURATION_LABELS: Record<PlanDurationUnit, string> = {
  monthly: 'Monthly',
  quarterly: 'Quarterly',
  yearly: 'Yearly',
} as const;

export const SUBSCRIPTION_STATUS_LABELS: Record<SubscriptionStatus, string> = {
  scheduled: 'Scheduled',
  active: 'Active',
  expired: 'Expired',
  cancelled: 'Cancelled',
} as const;

export interface MembershipPlan {
  id: string;
  club_id: string;
  name: string;
  description: string | null;
  status: PlanStatus;
  status_label: string;
  duration_unit: PlanDurationUnit;
  duration_label: string;
  price: string; // Decimal returned as string to preserve precision
  currency: string;
  benefits: string[];
  booking_limit: number | null;
  advance_booking_days: number | null;
  created_at: string;
  updated_at: string;
}

export interface MembershipPlanDetail extends MembershipPlan {
  subscriber_count: number;
}

export interface CreateMembershipPlanPayload {
  name: string;
  description?: string | null;
  duration_unit: PlanDurationUnit;
  price: string;
  currency?: string;
  benefits?: string[];
  booking_limit?: number | null;
  advance_booking_days?: number | null;
}

export interface UpdateMembershipPlanPayload {
  name?: string;
  description?: string | null;
  duration_unit?: PlanDurationUnit;
  price?: string;
  currency?: string;
  benefits?: string[];
  booking_limit?: number | null;
  advance_booking_days?: number | null;
  status?: PlanStatus;
}

export interface SubscriptionPlayerInfo {
  player_membership_id: string;
  user_id: string;
  user_email: string;
  user_full_name: string | null;
  profile_image_url?: string | null;
}

export type MembershipLifecycleState =
  | 'active'
  | 'scheduled'
  | 'payment_pending'
  | 'expired'
  | 'payment_failed'
  | 'cancelled';

export interface MemberSubscription {
  id: string;
  club_id: string;
  player_membership_id: string;
  membership_plan_id: string;
  status: SubscriptionStatus;
  status_label: string;
  effective_status: SubscriptionStatus;
  lifecycle_state?: MembershipLifecycleState | string | null;
  activation_date?: string | null;
  start_date: string;
  end_date: string;
  auto_renew: boolean;
  notes: string | null;
  cancelled_at: string | null;
  cancelled_by_user_id: string | null;
  cancellation_reason: string | null;
  created_at: string;
  updated_at: string;
  // Embedded plan info
  plan_name: string | null;
  plan_duration: string | null;
  plan_price: string | null;
  plan_currency: string | null;
  plan_benefits: string[];
  plan_booking_limit: number | null;
  plan_advance_booking_days: number | null;
  // Embedded player info
  player: SubscriptionPlayerInfo | null;
  club_name?: string | null;
  payment_id?: string | null;
  payment_status?: string | null;
}

export interface CreateSubscriptionPayload {
  player_membership_id: string;
  membership_plan_id: string;
  start_date: string; // YYYY-MM-DD
  auto_renew?: boolean;
  notes?: string | null;
}

export interface UpdateSubscriptionPayload {
  auto_renew?: boolean;
  notes?: string | null;
}

export interface CancelSubscriptionPayload {
  cancellation_reason?: string | null;
}

export interface PlayerSubscribePayload {
  membership_plan_id?: string;
  payment_method?: string;
  auto_renew?: boolean;
  start_date?: string;
  notes?: string | null;
  accepted_policy_version_ids?: string[];
}

/** Player-facing read-only membership view */
export interface PlayerMembershipView {
  id?: string;
  subscription_id: string;
  club_id: string;
  club_name?: string | null;
  plan_id?: string | null;
  plan_name: string;
  plan_description: string | null;
  status: SubscriptionStatus;
  status_label: string;
  effective_status: SubscriptionStatus;
  lifecycle_state?: MembershipLifecycleState | string | null;
  activation_date?: string | null;
  start_date: string;
  end_date: string;
  auto_renew: boolean;
  benefits: string[];
  booking_limit: number | null;
  advance_booking_days: number | null;
  duration_label: string;
  price: string;
  currency: string;
  payment_status?: string | null;
  renewal_eligible?: boolean;
}

// ─── Phase 13 Payments Types ──────────────────────────────────────────────────

export type PaymentStatus =
  | 'initiated'
  | 'pending'
  | 'processing'
  | 'succeeded'
  | 'failed'
  | 'cancelled'
  | 'expired'
  | 'refunded'
  | 'partially_refunded'
  | 'TEST_SUCCESS'
  | 'test_success';

export type PaymentPurpose =
  | 'membership'
  | 'court_booking'
  | 'tournament'
  | 'league'
  | 'event'
  | 'lesson';

export type PaymentMethod =
  | 'cash'
  | 'bank_transfer'
  | 'online'
  | 'other'
  | 'MOBILE_NUMBER_TEST'
  | 'mobile_number_test';

export interface PaymentPlayerInfo {
  id: string;
  email: string;
  full_name: string | null;
}

export interface PaymentSubscriptionInfo {
  id: string;
  plan_name: string | null;
}

export interface Payment {
  id: string;
  reference: string;
  club_id: string;
  player_id: string;
  subscription_id: string | null;
  booking_id?: string | null;
  tournament_id?: string | null;
  event_id?: string | null;
  lesson_id?: string | null;
  league_id?: string | null;
  service_name?: string | null;
  activity_title?: string | null;
  activity_subtitle?: string | null;
  amount: number | string;
  currency: string;
  status: PaymentStatus;
  status_label: string;
  purpose: PaymentPurpose;
  purpose_label: string;
  payment_method: PaymentMethod;
  payment_method_label: string;
  provider: string | null;
  provider_payment_id: string | null;
  provider_order_id: string | null;
  notes: string | null;
  failure_reason: string | null;
  refunded_amount?: number | string | null;
  refund_reason?: string | null;
  refunded_at?: string | null;
  created_by_user_id: string | null;
  status_changed_by_user_id: string | null;
  created_at: string;
  updated_at: string;
  paid_at: string | null;
  failed_at: string | null;
  cancelled_at: string | null;
  initiated_at?: string | null;
  expires_at?: string | null;
  expired_at?: string | null;
  reconciled_at?: string | null;
  reconciliation_attempts?: number;
  last_reconciliation_error?: string | null;
  fulfillment_status?: string;
  fulfillment_error?: string | null;
  player?: PaymentPlayerInfo | null;
  subscription?: PaymentSubscriptionInfo | null;
}

export interface PlayerPayment {
  id: string;
  reference: string;
  club_id: string;
  club_name: string | null;
  subscription_id?: string | null;
  booking_id?: string | null;
  tournament_id?: string | null;
  event_id?: string | null;
  lesson_id?: string | null;
  league_id?: string | null;
  service_name?: string | null;
  activity_title?: string | null;
  activity_subtitle?: string | null;
  amount: number | string;
  currency: string;
  status: PaymentStatus;
  status_label: string;
  purpose: PaymentPurpose;
  purpose_label: string;
  payment_method: PaymentMethod;
  payment_method_label: string;
  failure_reason?: string | null;
  refunded_amount?: number | string | null;
  refund_reason?: string | null;
  refunded_at?: string | null;
  created_at: string;
  initiated_at?: string | null;
  expires_at?: string | null;
  paid_at: string | null;
  cancelled_at?: string | null;
  expired_at?: string | null;
  reconciled_at?: string | null;
  fulfillment_status?: string;
  can_retry?: boolean;
  can_reconcile?: boolean;
}

export interface PaymentSummary {
  total_count: number;
  initiated_count?: number;
  succeeded_count: number;
  pending_count: number;
  failed_count: number;
  cancelled_count?: number;
  expired_count?: number;
  refunded_count?: number;
  pending_amount?: number | string;
  total_amount_collected: number | string;
  total_refunded_amount?: number | string;
  net_collected?: number | string;
  currency: string;
}

export interface CreatePaymentPayload {
  player_id: string;
  subscription_id: string;
  amount: number;
  currency?: string;
  payment_method: PaymentMethod;
  purpose?: PaymentPurpose;
  notes?: string | null;
}

export interface PaymentFilters {
  status?: PaymentStatus;
  purpose?: PaymentPurpose;
  player_id?: string;
  subscription_id?: string;
  payment_method?: PaymentMethod;
  date_from?: string;
  date_to?: string;
  limit?: number;
  offset?: number;
}

export interface CheckoutPriceBreakdown {
  base_amount: number | string;
  discount_amount: number | string;
  tax_amount: number | string;
  service_fee: number | string;
  final_amount: number | string;
  currency: string;
}

export interface CheckoutInitiatePayload {
  club_id: string;
  purpose: PaymentPurpose;
  activity_id?: string | null;
  start_at?: string | null;
  end_at?: string | null;
  start_date?: string | null;
  payment_method?: PaymentMethod;
  selected_method?: string | null;
  currency?: string;
  notes?: string | null;
  preview_only?: boolean;
  accepted_policy_version_ids?: string[];
  metadata?: Record<string, any>;
}

export interface CheckoutInitiateResponse {
  payment_id: string;
  reference: string;
  status: PaymentStatus;
  breakdown: CheckoutPriceBreakdown;
  provider: string;
  provider_order_id?: string | null;
  provider_key_id?: string | null;
  payment_session_id?: string | null;
  supported_methods: string[];
  selected_method?: string | null;
  payment_methods?: string | null;
  activity_summary: Record<string, any>;
  is_free: boolean;
  gateway_ready?: boolean;
  instant_checkout_available?: boolean;
  checkout_flow_mode?: string;
  booking_or_registration?: Record<string, any> | null;
  expires_at?: string | null;
  reused_existing?: boolean;
  superseded_payment_ids?: string[];
}

export interface CheckoutAuthorizePayload {
  payment_id: string;
  provider_order_id: string;
  selected_method?: string | null;
  outcome?: 'succeeded' | 'failed';
}

export interface CheckoutAuthorizeResponse {
  payment_id: string;
  provider: string;
  provider_order_id: string;
  provider_payment_id?: string | null;
  provider_signature?: string | null;
  amount: number | string;
  currency: string;
  gateway_status: string;
}

export interface CheckoutCancelPayload {
  reason?: string | null;
  outcome?: 'cancelled' | 'abandoned' | 'failed';
}

export interface CheckoutStatusResponse {
  payment: PlayerPayment;
  reconciled: boolean;
  action_taken?: string | null;
  membership_status?: string | null;
  subscription_id?: string | null;
  failure_reason?: string | null;
  can_retry?: boolean;
}

export interface CheckoutVerifyPayload {
  payment_id: string;
  provider: string;
  provider_payment_id?: string;
  provider_order_id: string;
  provider_signature?: string;
  collect_payment?: boolean;
  accepted_policy_version_ids?: string[];
}

export interface CheckoutVerifyResponse {
  success: boolean;
  payment: PlayerPayment;
  message: string;
  booking_or_registration?: Record<string, any> | null;
}


// ─── Phase 14 Events Types ───────────────────────────────────────────────────

export type EventType = 'social' | 'clinic' | 'community' | 'special' | 'other';

export const EVENT_TYPE_LABELS: Record<EventType, string> = {
  social: 'Social Night',
  clinic: 'Clinic / Coaching',
  community: 'Community Event',
  special: 'Special Gathering',
  other: 'Other Event',
} as const;

export type EventStatus = 'draft' | 'published' | 'cancelled' | 'completed';

export const EVENT_STATUS_LABELS: Record<EventStatus, string> = {
  draft: 'Draft',
  published: 'Published',
  cancelled: 'Cancelled',
  completed: 'Completed',
} as const;

export type EventVisibility = 'public' | 'members_only' | 'private';

export const EVENT_VISIBILITY_LABELS: Record<EventVisibility, string> = {
  public: 'Public',
  members_only: 'Members Only',
  private: 'Private (Staff Invite)',
} as const;

export type EventRegistrationStatus =
  | 'registered'
  | 'waitlisted'
  | 'cancelled'
  | 'attended'
  | 'no_show';

export const EVENT_REGISTRATION_STATUS_LABELS: Record<EventRegistrationStatus, string> = {
  registered: 'Registered',
  waitlisted: 'Waitlisted',
  cancelled: 'Cancelled',
  attended: 'Attended',
  no_show: 'No Show',
} as const;

export interface ClubEvent {
  id: string;
  club_id: string;
  club_name?: string | null;
  title: string;
  description: string | null;
  cover_image_url?: string | null;
  resolved_cover_image_url?: string | null;
  event_type: EventType;
  event_type_label: string;
  status: EventStatus;
  status_label: string;
  visibility: EventVisibility;
  visibility_label: string;
  start_at: string;
  end_at: string;
  location: string | null;
  capacity: number | null;
  registration_required: boolean;
  registration_opens_at: string | null;
  registration_closes_at: string | null;
  registration_fee: number | string;
  currency: string;
  created_by_user_id: string | null;
  created_at: string;
  updated_at: string;
  registered_count: number;
  waitlisted_count: number;
  cancelled_count: number;
  attended_count: number;
  no_show_count: number;
  available_spots: number | null;
  is_registration_open: boolean;
}

export interface EventRegistration {
  id: string;
  event_id: string;
  user_id: string;
  status: EventRegistrationStatus;
  status_label: string;
  registered_at: string;
  cancelled_at: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
  user_name: string | null;
  user_full_name?: string | null;
  user_email: string | null;
  event_title: string | null;
  event_start_at: string | null;
}

export interface CreateEventPayload {
  title: string;
  description?: string | null;
  cover_image_url?: string | null;
  event_type?: EventType;
  visibility?: EventVisibility;
  start_at: string;
  end_at: string;
  location?: string | null;
  capacity?: number | null;
  registration_required?: boolean;
  registration_opens_at?: string | null;
  registration_closes_at?: string | null;
  registration_fee?: number;
  currency?: string;
}

export interface UpdateEventPayload {
  title?: string;
  description?: string | null;
  cover_image_url?: string | null;
  event_type?: EventType;
  visibility?: EventVisibility;
  start_at?: string;
  end_at?: string;
  location?: string | null;
  capacity?: number | null;
  registration_required?: boolean;
  registration_opens_at?: string | null;
  registration_closes_at?: string | null;
  registration_fee?: number;
  currency?: string;
}

export interface StaffRegisterPlayerPayload {
  user_id: string;
  notes?: string | null;
}

export interface PlayerRegisterPayload {
  notes?: string | null;
  accepted_policy_version_ids?: string[];
}

export interface PlayerEventDetail extends ClubEvent {
  my_registration: EventRegistration | null;
  is_eligible: boolean;
  eligibility_reason: string | null;
}

export interface EventFilters {
  status?: EventStatus;
  event_type?: EventType;
  visibility?: EventVisibility;
  date_from?: string;
  date_to?: string;
}

// ─── Phase 15: Lessons & Coaching Management ────────────────────────────────

export type LessonStatus = 'draft' | 'published' | 'cancelled' | 'completed';

export const LESSON_STATUS_LABELS: Record<LessonStatus, string> = {
  draft: 'Draft',
  published: 'Published',
  cancelled: 'Cancelled',
  completed: 'Completed',
} as const;

export type LessonRegistrationStatus = 'registered' | 'cancelled' | 'attended' | 'no_show';

export const LESSON_REGISTRATION_STATUS_LABELS: Record<LessonRegistrationStatus, string> = {
  registered: 'Registered',
  cancelled: 'Cancelled',
  attended: 'Attended',
  no_show: 'No Show',
} as const;

export interface Coach {
  id: string;
  club_id: string;
  user_id: string | null;
  name: string;
  bio: string | null;
  specialization: string | null;
  phone: string | null;
  email: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface LessonType {
  id: string;
  club_id: string;
  name: string;
  description: string | null;
  image_url?: string | null;
  resolved_image_url?: string | null;
  duration_minutes: number;
  default_capacity: number | null;
  default_price: number | string;
  currency: string;
  is_private: boolean;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface ClubLesson {
  id: string;
  club_id: string;
  club_name?: string | null;
  lesson_type_id: string;
  coach_id: string;
  court_id: string | null;
  title: string;
  description: string | null;
  image_url?: string | null;
  resolved_image_url?: string | null;
  start_at: string;
  end_at: string;
  capacity: number | null;
  price: number | string;
  currency: string;
  status: LessonStatus;
  registration_opens_at: string | null;
  registration_closes_at: string | null;
  created_by_user_id: string | null;
  created_at: string;
  updated_at: string;
  coach_name?: string | null;
  lesson_type_name?: string | null;
  court_name?: string | null;
  is_private?: boolean;
  duration_minutes?: number;
  registered_count?: number;
  available_spots?: number | null;
  is_registration_open?: boolean;
}

export interface ClubLessonDetail extends ClubLesson {
  coach: Coach | null;
  lesson_type: LessonType | null;
}

export interface LessonRegistration {
  id: string;
  lesson_id: string;
  user_id: string;
  status: LessonRegistrationStatus;
  registered_at: string;
  cancelled_at: string | null;
  attended_at: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
  user_name: string | null;
  user_full_name?: string | null;
  user_email: string | null;
  lesson_title: string | null;
  lesson_start_at: string | null;
  lesson_image_url?: string | null;
  duration_minutes?: number | null;
  court_name?: string | null;
  coach_name?: string | null;
  payment_amount?: number | string | null;
  payment_status?: string | null;
  payment_reference?: string | null;
  currency?: string | null;
}

export interface PlayerLessonDetail extends ClubLesson {
  my_registration: LessonRegistration | null;
  is_eligible: boolean;
  eligibility_reason: string | null;
}

export interface CreateCoachPayload {
  name: string;
  bio?: string | null;
  specialization?: string | null;
  phone?: string | null;
  email?: string | null;
  user_id?: string | null;
}

export interface UpdateCoachPayload {
  name?: string;
  bio?: string | null;
  specialization?: string | null;
  phone?: string | null;
  email?: string | null;
  user_id?: string | null;
}

export interface CreateLessonTypePayload {
  name: string;
  description?: string | null;
  image_url?: string | null;
  duration_minutes?: number;
  default_capacity?: number | null;
  default_price?: number;
  currency?: string;
  is_private?: boolean;
}

export interface UpdateLessonTypePayload {
  name?: string;
  description?: string | null;
  image_url?: string | null;
  duration_minutes?: number;
  default_capacity?: number | null;
  default_price?: number;
  currency?: string;
  is_private?: boolean;
}

export interface CreateLessonPayload {
  lesson_type_id: string;
  coach_id: string;
  court_id?: string | null;
  title: string;
  description?: string | null;
  image_url?: string | null;
  start_at: string;
  end_at: string;
  capacity?: number | null;
  price?: number;
  currency?: string;
  registration_opens_at?: string | null;
  registration_closes_at?: string | null;
}

export interface UpdateLessonPayload {
  lesson_type_id?: string;
  coach_id?: string;
  court_id?: string | null;
  title?: string;
  description?: string | null;
  image_url?: string | null;
  start_at?: string;
  end_at?: string;
  capacity?: number | null;
  price?: number;
  currency?: string;
  registration_opens_at?: string | null;
  registration_closes_at?: string | null;
}

export interface StaffRegisterLessonPlayerPayload {
  user_id: string;
  notes?: string | null;
}

export interface PlayerRegisterLessonPayload {
  notes?: string | null;
}

export interface LessonFilters {
  status?: LessonStatus;
  coach_id?: string;
  lesson_type_id?: string;
  court_id?: string;
  date_from?: string;
  date_to?: string;
}

// ─── Phase 17: Competition Scheduling & Court Assignment ──────────────────────

export interface ScheduledMatchParticipant {
  id: string;
  match_id: string;
  player_membership_id: string;
  side: string;
  partner_slot: number;
  user_id?: string | null;
  display_name?: string | null;
  membership_number?: string | null;
}

export interface ScheduledMatch {
  match_id: string;
  tournament_id?: string | null;
  league_id?: string | null;
  league_week_id?: string | null;
  court_id?: string | null;
  court_name?: string | null;
  court_number?: number | null;
  round_number?: number | null;
  match_number?: number | null;
  bracket_round?: number | null;
  bracket_position?: number | null;
  pool_id?: string | null;
  status: string;
  scheduled_start_at?: string | null;
  scheduled_end_at?: string | null;
  duration_minutes?: number | null;
  team_a_id?: string | null;
  team_a_name?: string | null;
  team_b_id?: string | null;
  team_b_name?: string | null;
  side_a_participants?: ScheduledMatchParticipant[];
  side_b_participants?: ScheduledMatchParticipant[];
  competition_name?: string | null;
  competition_type?: 'tournament' | 'league' | null;
}

export interface ScheduleMatchRequest {
  court_id: string;
  start_at: string;
  duration_minutes?: number;
}

export interface RescheduleMatchRequest {
  court_id?: string;
  start_at?: string;
  duration_minutes?: number;
}

export interface CourtSlotAvailability {
  start_at: string;
  end_at: string;
  is_available: boolean;
  conflict_reason?: string | null;
}

export interface CourtScheduleResponse {
  court_id: string;
  court_name: string;
  court_number: number;
  scheduled_matches: ScheduledMatch[];
}

export interface CourtAvailabilityResponse {
  court_id: string;
  court_name: string;
  court_number: number;
  slots: CourtSlotAvailability[];
}

export interface PlayerMatchScheduleResponse {
  match_id: string;
  competition_name: string;
  competition_type: 'tournament' | 'league';
  tournament_id?: string | null;
  league_id?: string | null;
  round_number?: number | null;
  match_number?: number | null;
  scheduled_start_at?: string | null;
  scheduled_end_at?: string | null;
  duration_minutes?: number | null;
  court_id?: string | null;
  court_name?: string | null;
  court_number?: number | null;
  status: string;
  my_team_name?: string | null;
  opponent_name?: string | null;
  partner_name?: string | null;
}

export * from './scramble';

// ─── Analytics & Reports (Phase 9) ──────────────────────────────────────────

export interface AnalyticsPeriodInfo {
  start_date: string;
  end_date: string;
  preset: string;
  timezone: string;
  days_count: number;
}

export interface CourtUtilizationItem {
  court_id: string;
  court_name: string;
  court_number: number | null;
  booking_count: number;
  booked_minutes: number;
  utilization_rate: number;
}

export interface DailyBookingTrend {
  date: string;
  day_name: string;
  count: number;
  booked_minutes: number;
}

export interface BookingAnalyticsSummary {
  total_bookings: number;
  confirmed_count: number;
  completed_count: number;
  cancelled_count: number;
  upcoming_count: number;
  court_utilization_rate: number;
  cancellation_rate: number;
  total_booked_minutes: number;
  total_operating_minutes: number;
  active_courts_count: number;
}

export interface PlanEnrollmentItem {
  plan_id: string;
  plan_name: string;
  active_subscribers: number;
  price: string;
  currency: string;
}

export interface MembershipAnalyticsSummary {
  total_player_memberships: number;
  active_count: number;
  inactive_count: number;
  suspended_count: number;
  expired_count: number;
  new_members_in_period: number;
  pending_requests_count: number;
  active_subscriptions_count: number;
  expired_subscriptions_count: number;
}

export interface PaymentMethodBreakdown {
  method: string;
  method_label: string;
  count: number;
  amount: string;
}

export interface DailyRevenueTrend {
  date: string;
  amount: string;
  succeeded_count: number;
}

export interface PaymentAnalyticsSummary {
  total_recorded_count: number;
  total_recorded_amount: string;
  succeeded_count: number;
  total_collected_amount: string;
  pending_count: number;
  pending_amount: string;
  failed_count: number;
  failed_amount: string;
  cancelled_count: number;
  cancelled_amount: string;
  currency: string;
  by_method: PaymentMethodBreakdown[];
}

export interface CompetitionAnalyticsSummary {
  total_tournaments: number;
  upcoming_tournaments: number;
  completed_tournaments: number;
  cancelled_tournaments: number;
  total_tournament_registrations: number;
  total_leagues: number;
  active_leagues: number;
  completed_leagues: number;
  total_league_teams: number;
}

export interface CommunityAnalyticsSummary {
  total_events: number;
  upcoming_events: number;
  completed_events: number;
  total_event_registrations: number;
  total_lessons: number;
  upcoming_lessons: number;
  completed_lessons: number;
  total_lesson_registrations: number;
}

export interface ClubAnalyticsSummaryResponse {
  club_id: string;
  club_name: string;
  period: AnalyticsPeriodInfo;
  bookings: BookingAnalyticsSummary;
  memberships: MembershipAnalyticsSummary;
  competitions: CompetitionAnalyticsSummary;
  community: CommunityAnalyticsSummary;
  payments: PaymentAnalyticsSummary | null;
  daily_bookings: DailyBookingTrend[];
  daily_revenue: DailyRevenueTrend[] | null;
}

export interface BookingsReportResponse {
  club_id: string;
  club_name: string;
  period: AnalyticsPeriodInfo;
  summary: BookingAnalyticsSummary;
  by_court: CourtUtilizationItem[];
  daily_trend: DailyBookingTrend[];
}

export interface MembershipsReportResponse {
  club_id: string;
  club_name: string;
  period: AnalyticsPeriodInfo;
  summary: MembershipAnalyticsSummary;
  plan_enrollments: PlanEnrollmentItem[];
}

export interface CompetitionsReportResponse {
  club_id: string;
  club_name: string;
  period: AnalyticsPeriodInfo;
  competitions: CompetitionAnalyticsSummary;
  community: CommunityAnalyticsSummary;
}

export interface PaymentsReportResponse {
  club_id: string;
  club_name: string;
  period: AnalyticsPeriodInfo;
  summary: PaymentAnalyticsSummary;
  daily_trend: DailyRevenueTrend[];
}

export interface AnalyticsQueryFilters {
  preset?: string;
  start_date?: string;
  end_date?: string;
}



