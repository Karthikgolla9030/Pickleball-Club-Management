/**
 * Club Policies API Client — Tenant-isolated Club Management & Player Acceptance APIs
 */
import { apiClient } from './client';

export type ClubPolicyCategoryKey =
  | 'court_booking_cancellation'
  | 'refund'
  | 'membership_terms'
  | 'tournament_rules'
  | 'league_rules'
  | 'event_safety'
  | 'lesson_coaching'
  | 'custom';

export type ClubPolicyActivityKey =
  | 'court_booking'
  | 'membership'
  | 'tournament'
  | 'league'
  | 'event'
  | 'lesson';

export type ClubPolicyStatus = 'draft' | 'published' | 'archived';

export const CLUB_POLICY_CATEGORY_OPTIONS: ReadonlyArray<{
  key: ClubPolicyCategoryKey;
  label: string;
  defaultActivities: ClubPolicyActivityKey[];
}> = [
  {
    key: 'court_booking_cancellation',
    label: 'Court Booking & Cancellation Policy',
    defaultActivities: ['court_booking'],
  },
  {
    key: 'refund',
    label: 'Refund Policy',
    defaultActivities: ['court_booking', 'membership', 'tournament', 'league', 'event', 'lesson'],
  },
  {
    key: 'membership_terms',
    label: 'Membership Terms & Conditions',
    defaultActivities: ['membership'],
  },
  {
    key: 'tournament_rules',
    label: 'Tournament Rules & Waiver',
    defaultActivities: ['tournament'],
  },
  {
    key: 'league_rules',
    label: 'League Rules & Code of Conduct',
    defaultActivities: ['league'],
  },
  {
    key: 'event_safety',
    label: 'Event Participation & Safety Policy',
    defaultActivities: ['event'],
  },
  {
    key: 'lesson_coaching',
    label: 'Lesson & Coaching Policy',
    defaultActivities: ['lesson'],
  },
  {
    key: 'custom',
    label: 'Custom Policy',
    defaultActivities: ['court_booking', 'membership'],
  },
];

export const CLUB_POLICY_ACTIVITY_OPTIONS: ReadonlyArray<{
  key: ClubPolicyActivityKey;
  label: string;
  shortLabel: string;
}> = [
  { key: 'court_booking', label: 'Court Bookings', shortLabel: 'Bookings' },
  { key: 'membership', label: 'Memberships & Join', shortLabel: 'Memberships' },
  { key: 'tournament', label: 'Tournaments', shortLabel: 'Tournaments' },
  { key: 'league', label: 'Leagues', shortLabel: 'Leagues' },
  { key: 'event', label: 'Events', shortLabel: 'Events' },
  { key: 'lesson', label: 'Lessons & Coaching', shortLabel: 'Lessons' },
];

export interface ClubPolicyVersionItem {
  id: string;
  policy_id: string;
  club_id: string;
  version_number: number;
  version_label: string;
  category: ClubPolicyCategoryKey | string;
  category_label: string;
  custom_category_name?: string | null;
  title: string;
  short_description?: string | null;
  content: string;
  applicable_activities: string[];
  show_on_club_profile: boolean;
  is_mandatory: boolean;
  requires_renewed_acceptance: boolean;
  change_summary?: string | null;
  effective_date?: string | null;
  status: ClubPolicyStatus | string;
  published_at?: string | null;
  archived_at?: string | null;
  created_by_user_id?: string | null;
  published_by_user_id?: string | null;
  created_at: string;
  updated_at: string;
}

export interface ClubPolicyItem {
  id: string;
  club_id: string;
  category: ClubPolicyCategoryKey | string;
  category_label: string;
  custom_category_name?: string | null;
  title: string;
  short_description?: string | null;
  applicable_activities: string[];
  show_on_club_profile: boolean;
  is_mandatory: boolean;
  status: ClubPolicyStatus | string;
  has_unpublished_draft: boolean;
  current_published_version_id?: string | null;
  current_published_version?: ClubPolicyVersionItem | null;
  latest_draft_version?: ClubPolicyVersionItem | null;
  latest_version?: ClubPolicyVersionItem | null;
  version_count: number;
  acceptance_count: number;
  is_archived: boolean;
  archived_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface ClubPolicyDetailItem extends ClubPolicyItem {
  versions: ClubPolicyVersionItem[];
}

export interface ClubPolicyListResponse {
  items: ClubPolicyItem[];
  total: number;
}

export interface ClubPolicyCreatePayload {
  category: string;
  custom_category_name?: string | null;
  title: string;
  short_description?: string | null;
  content: string;
  applicable_activities: string[];
  show_on_club_profile?: boolean;
  is_mandatory?: boolean;
  requires_renewed_acceptance?: boolean;
  effective_date?: string | null;
  change_summary?: string | null;
  version_label?: string | null;
  publish_immediately?: boolean;
}

export interface ClubPolicyUpdatePayload {
  category?: string;
  custom_category_name?: string | null;
  title?: string;
  short_description?: string | null;
  content?: string;
  applicable_activities?: string[];
  show_on_club_profile?: boolean;
  is_mandatory?: boolean;
  requires_renewed_acceptance?: boolean;
  effective_date?: string | null;
  change_summary?: string | null;
  version_label?: string | null;
}

export interface ClubPolicyPublishPayload {
  version_id?: string | null;
  effective_date?: string | null;
  requires_renewed_acceptance?: boolean | null;
  change_summary?: string | null;
}

export interface PlayerClubPolicyItem {
  policy_id: string;
  version_id: string;
  club_id: string;
  category: string;
  category_label: string;
  custom_category_name?: string | null;
  title: string;
  short_description?: string | null;
  content: string;
  version_number: number;
  version_label: string;
  applicable_activities: string[];
  show_on_club_profile: boolean;
  is_mandatory: boolean;
  requires_renewed_acceptance: boolean;
  change_summary?: string | null;
  effective_date?: string | null;
  published_at?: string | null;
  player_has_accepted_current_version: boolean;
  player_has_accepted_any_version: boolean;
  player_last_accepted_version_id?: string | null;
  player_last_accepted_version_label?: string | null;
  player_last_accepted_at?: string | null;
  requires_player_acceptance_now: boolean;
  has_unaccepted_update: boolean;
}

export interface PlayerClubPolicyListResponse {
  items: PlayerClubPolicyItem[];
  total: number;
  mandatory_pending_count: number;
}

export interface ClubPolicyAcceptanceResponse {
  id: string;
  club_id: string;
  policy_id: string;
  policy_version_id: string;
  user_id: string;
  transaction_type: string;
  transaction_id?: string | null;
  transaction_reference?: string | null;
  policy_title_snapshot: string;
  version_label_snapshot: string;
  accepted_at: string;
}

export async function listClubPolicies(
  clubId: string,
  params?: { status?: string; category?: string; search?: string }
): Promise<ClubPolicyListResponse> {
  const qs = new URLSearchParams();
  if (params?.status) qs.set('status', params.status);
  if (params?.category) qs.set('category', params.category);
  if (params?.search) qs.set('search', params.search);
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return apiClient.get<ClubPolicyListResponse>(
    `/api/v1/clubs/${clubId}/policies${suffix}`
  );
}

export async function getClubPolicyDetail(
  clubId: string,
  policyId: string
): Promise<ClubPolicyDetailItem> {
  return apiClient.get<ClubPolicyDetailItem>(
    `/api/v1/clubs/${clubId}/policies/${policyId}`
  );
}

export async function createClubPolicy(
  clubId: string,
  payload: ClubPolicyCreatePayload
): Promise<ClubPolicyDetailItem> {
  return apiClient.post<ClubPolicyDetailItem>(
    `/api/v1/clubs/${clubId}/policies`,
    payload
  );
}

export async function updateClubPolicy(
  clubId: string,
  policyId: string,
  payload: ClubPolicyUpdatePayload
): Promise<ClubPolicyDetailItem> {
  return apiClient.put<ClubPolicyDetailItem>(
    `/api/v1/clubs/${clubId}/policies/${policyId}`,
    payload
  );
}

export async function publishClubPolicy(
  clubId: string,
  policyId: string,
  payload?: ClubPolicyPublishPayload
): Promise<ClubPolicyDetailItem> {
  return apiClient.post<ClubPolicyDetailItem>(
    `/api/v1/clubs/${clubId}/policies/${policyId}/publish`,
    payload || {}
  );
}

export async function archiveClubPolicy(
  clubId: string,
  policyId: string
): Promise<ClubPolicyDetailItem> {
  return apiClient.post<ClubPolicyDetailItem>(
    `/api/v1/clubs/${clubId}/policies/${policyId}/archive`,
    {}
  );
}

export async function restoreClubPolicy(
  clubId: string,
  policyId: string
): Promise<ClubPolicyDetailItem> {
  return apiClient.post<ClubPolicyDetailItem>(
    `/api/v1/clubs/${clubId}/policies/${policyId}/restore`,
    {}
  );
}

export async function discardClubPolicyDraft(
  clubId: string,
  policyId: string
): Promise<{ status: string }> {
  return apiClient.delete<{ status: string }>(
    `/api/v1/clubs/${clubId}/policies/${policyId}/draft`
  );
}

export async function listPublicClubPolicies(
  clubId: string,
  params?: { activity?: string; profile_only?: boolean }
): Promise<PlayerClubPolicyListResponse> {
  const qs = new URLSearchParams();
  if (params?.activity) qs.set('activity', params.activity);
  if (typeof params?.profile_only === 'boolean') {
    qs.set('profile_only', String(params.profile_only));
  }
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return apiClient.get<PlayerClubPolicyListResponse>(
    `/api/v1/clubs/${clubId}/policies/public${suffix}`
  );
}

export async function acceptClubPolicies(
  clubId: string,
  payload: {
    transaction_type: string;
    transaction_id?: string | null;
    transaction_reference?: string | null;
    acceptances: Array<{ policy_id?: string | null; policy_version_id: string }>;
  }
): Promise<ClubPolicyAcceptanceResponse[]> {
  return apiClient.post<ClubPolicyAcceptanceResponse[]>(
    `/api/v1/clubs/${clubId}/policies/accept`,
    payload
  );
}

export async function listMyClubPolicyAcceptances(
  clubId: string
): Promise<ClubPolicyAcceptanceResponse[]> {
  return apiClient.get<ClubPolicyAcceptanceResponse[]>(
    `/api/v1/clubs/${clubId}/policies/my-acceptances`
  );
}
