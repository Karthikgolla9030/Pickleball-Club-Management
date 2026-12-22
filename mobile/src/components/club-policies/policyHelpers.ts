/**
 * Shared state, validation, and formatting helpers for Club Policies UI
 * across list, full-screen editor, desktop modal editor, and policy details.
 */

import {
  CLUB_POLICY_ACTIVITY_OPTIONS,
  type ClubPolicyItem,
} from '@/services/api/clubPolicies';

export interface ClubPolicyFormValues {
  category: string;
  custom_category_name: string;
  title: string;
  short_description: string;
  content: string;
  applicable_activities: string[];
  show_on_club_profile: boolean;
  is_mandatory: boolean;
  requires_renewed_acceptance: boolean;
  effective_date: string;
  change_summary: string;
  version_label: string;
}

export function toPolicyDateInputValue(iso?: string | null): string {
  if (!iso) return '';
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(iso);
  return match ? match[1] : '';
}

export function toEffectiveDateIso(dateStr: string): string | null {
  const trimmed = dateStr.trim();
  if (!trimmed) return null;
  return `${trimmed}T00:00:00Z`;
}

export function formatPolicyShortDate(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

const MONTH_ABBR = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

export function formatPolicyFieldDate(dateStr?: string | null): string {
  if (!dateStr) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!m) return dateStr;
  const year = Number(m[1]);
  const monthIdx = Number(m[2]) - 1;
  const day = Number(m[3]);
  const mon = MONTH_ABBR[monthIdx] || m[2];
  return `${day} ${mon} ${year}`;
}

export function getActivityDisplayLabel(key: string): string {
  if (key === 'lesson') return 'Other Activities';
  return CLUB_POLICY_ACTIVITY_OPTIONS.find((a) => a.key === key)?.label || key;
}

export function getActivityShortLabel(key: string): string {
  return CLUB_POLICY_ACTIVITY_OPTIONS.find((a) => a.key === key)?.shortLabel || key;
}

export function getPolicyStatusMeta(status?: string): {
  label: string;
  bg: string;
  text: string;
} {
  switch ((status || '').toLowerCase()) {
    case 'published':
      return { bg: '#DCFCE7', text: '#15803D', label: 'Published' };
    case 'draft':
      return { bg: '#FEF3C7', text: '#B45309', label: 'Draft' };
    case 'archived':
    default:
      return { bg: '#F1F5F9', text: '#475569', label: 'Archived' };
  }
}

export function extractPolicyApiError(err: any): string {
  const detail = err?.response?.data?.detail;
  if (typeof detail === 'string') return detail;
  if (Array.isArray(detail) && detail.length > 0 && detail[0]?.msg) {
    return String(detail[0].msg);
  }
  return err?.message || 'Operation failed. Please try again.';
}

export function buildInitialPolicyFormValues(
  policy: ClubPolicyItem | null | undefined
): ClubPolicyFormValues {
  if (!policy) {
    return {
      category: 'court_booking_cancellation',
      custom_category_name: '',
      title: '',
      short_description: '',
      content: '',
      applicable_activities: ['court_booking'],
      show_on_club_profile: true,
      is_mandatory: true,
      requires_renewed_acceptance: true,
      effective_date: new Date().toISOString().slice(0, 10),
      change_summary: 'Initial policy version',
      version_label: '1.0',
    };
  }

  const sourceVersion =
    policy.latest_draft_version ||
    policy.current_published_version ||
    policy.latest_version;
  const nextVersionNumber = policy.has_unpublished_draft
    ? sourceVersion?.version_number || 1
    : (sourceVersion?.version_number || 0) + 1;

  return {
    category: sourceVersion?.category || policy.category,
    custom_category_name:
      sourceVersion?.custom_category_name || policy.custom_category_name || '',
    title: sourceVersion?.title || policy.title,
    short_description:
      sourceVersion?.short_description ?? policy.short_description ?? '',
    content: sourceVersion?.content || '',
    applicable_activities: [
      ...(sourceVersion?.applicable_activities || policy.applicable_activities || []),
    ],
    show_on_club_profile:
      sourceVersion?.show_on_club_profile ?? policy.show_on_club_profile,
    is_mandatory: sourceVersion?.is_mandatory ?? policy.is_mandatory,
    requires_renewed_acceptance:
      sourceVersion?.requires_renewed_acceptance ?? true,
    effective_date: toPolicyDateInputValue(sourceVersion?.effective_date),
    change_summary: policy.has_unpublished_draft
      ? sourceVersion?.change_summary || ''
      : '',
    version_label: policy.has_unpublished_draft
      ? sourceVersion?.version_label || `${nextVersionNumber}.0`
      : `${nextVersionNumber}.0`,
  };
}

export function validatePolicyForm(form: ClubPolicyFormValues): string | null {
  if (!form.title.trim() || form.title.trim().length < 2) {
    return 'Please enter a policy title (at least 2 characters).';
  }
  if (form.category === 'custom' && !form.custom_category_name.trim()) {
    return 'Please provide a custom category name.';
  }
  if (!form.content.trim()) {
    return 'Policy content cannot be empty.';
  }
  if (form.applicable_activities.length === 0 && !form.show_on_club_profile) {
    return 'Select at least one applicable activity or show this policy on your club profile.';
  }
  if (
    form.effective_date.trim() &&
    !/^\d{4}-\d{2}-\d{2}$/.test(form.effective_date.trim())
  ) {
    return 'Effective date must use YYYY-MM-DD format.';
  }
  return null;
}
