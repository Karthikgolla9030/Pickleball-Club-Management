/**
 * Authoritative Membership Lifecycle & Display Resolver (Player + Club Side)
 *
 * Single source of truth mirroring the backend `resolve_subscription_lifecycle` rules:
 *   - Payment Pending : unverified/pending payment, never presented as Scheduled or Active
 *   - Scheduled       : payment verified AND start_date > today (genuine future activation)
 *   - Active          : payment verified (or $0 free plan) AND start_date <= today <= end_date
 *   - Expired         : today > end_date or status == expired
 *   - Payment Failed  : payment failed without recovery
 *   - Cancelled       : cancelled by user/staff or payment cancelled
 */

import type { MembershipLifecycleState, PlayerMembershipView } from '@/types';

export type ClubMembershipDisplayKind =
  | 'active_paid'
  | 'active_free_plan'
  | 'scheduled'
  | 'payment_pending'
  | 'expired'
  | 'payment_failed'
  | 'cancelled'
  | 'free_member'
  | 'application_pending'
  | 'not_enrolled';

export interface SubscriptionLifecycleInput {
  status?: string | null;
  effective_status?: string | null;
  lifecycle_state?: string | null;
  payment_status?: string | null;
  cancellation_reason?: string | null;
  start_date?: string | null;
  end_date?: string | null;
  activation_date?: string | null;
  plan_price?: string | number | null;
  price?: string | number | null;
}

export interface ResolvedSubscriptionLifecycle {
  state: MembershipLifecycleState;
  label: string;
  isFutureScheduled: boolean;
  activationDate: string | null;
}

export interface ResolvedClubMembershipState {
  kind: ClubMembershipDisplayKind;
  hasActivePaidSubscription: boolean;
  hasPendingSubscription: boolean;
  hasFutureScheduledSubscription: boolean;
  hasPaymentPendingSubscription: boolean;
  isExpiredSubscription: boolean;
  isFailedPayment: boolean;
  activeSubscription: PlayerMembershipView | null;
  pendingSubscription: PlayerMembershipView | null;
  primarySubscription: PlayerMembershipView | null;
  planId: string | null;
  planName: string | null;
  activationDate: string | null;
}

const LIFECYCLE_LABELS: Record<MembershipLifecycleState, string> = {
  payment_pending: 'Payment Pending',
  scheduled: 'Scheduled',
  active: 'Active',
  expired: 'Expired',
  payment_failed: 'Payment Failed',
  cancelled: 'Cancelled',
};

function todayIsoDate(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function resolveSubscriptionLifecycle(
  sub?: SubscriptionLifecycleInput | null
): ResolvedSubscriptionLifecycle {
  if (!sub) {
    return {
      state: 'cancelled',
      label: LIFECYCLE_LABELS.cancelled,
      isFutureScheduled: false,
      activationDate: null,
    };
  }

  const rawBackendState = String(sub.lifecycle_state || '').toLowerCase().trim();
  const today = todayIsoDate();
  const startDate = sub.start_date ? String(sub.start_date).slice(0, 10) : null;
  const endDate = sub.end_date ? String(sub.end_date).slice(0, 10) : null;

  if (
    rawBackendState === 'active' ||
    rawBackendState === 'scheduled' ||
    rawBackendState === 'payment_pending' ||
    rawBackendState === 'expired' ||
    rawBackendState === 'payment_failed' ||
    rawBackendState === 'cancelled'
  ) {
    const state = rawBackendState as MembershipLifecycleState;
    return {
      state,
      label: LIFECYCLE_LABELS[state],
      isFutureScheduled: state === 'scheduled',
      activationDate: state === 'scheduled' ? (sub.activation_date || startDate) : null,
    };
  }

  const rawStatus = String(sub.effective_status || sub.status || '').toLowerCase().trim();
  const pmtStatus = String(sub.payment_status || '').toLowerCase().trim();
  const cancelReason = String(sub.cancellation_reason || '').toLowerCase().trim();
  const numericPrice = Number(sub.price ?? sub.plan_price ?? 0);
  const isFreePlan = !Number.isNaN(numericPrice) && numericPrice <= 0 && (sub.price != null || sub.plan_price != null);

  if (rawStatus === 'cancelled') {
    if (pmtStatus === 'failed' || cancelReason.startsWith('payment failed')) {
      return {
        state: 'payment_failed',
        label: LIFECYCLE_LABELS.payment_failed,
        isFutureScheduled: false,
        activationDate: null,
      };
    }
    return {
      state: 'cancelled',
      label: LIFECYCLE_LABELS.cancelled,
      isFutureScheduled: false,
      activationDate: null,
    };
  }

  if (rawStatus === 'expired' || (endDate && endDate < today)) {
    return {
      state: 'expired',
      label: LIFECYCLE_LABELS.expired,
      isFutureScheduled: false,
      activationDate: null,
    };
  }

  if (pmtStatus === 'failed' || pmtStatus === 'expired') {
    return {
      state: 'payment_failed',
      label: LIFECYCLE_LABELS.payment_failed,
      isFutureScheduled: false,
      activationDate: null,
    };
  }
  if (pmtStatus === 'cancelled' || pmtStatus === 'refunded') {
    return {
      state: 'cancelled',
      label: LIFECYCLE_LABELS.cancelled,
      isFutureScheduled: false,
      activationDate: null,
    };
  }

  const isPaymentPending =
    pmtStatus === 'initiated' || pmtStatus === 'pending' || pmtStatus === 'processing' || pmtStatus === 'not_collected';
  if (isPaymentPending && !isFreePlan) {
    return {
      state: 'payment_pending',
      label: LIFECYCLE_LABELS.payment_pending,
      isFutureScheduled: false,
      activationDate: null,
    };
  }

  const isVerified = isFreePlan || pmtStatus === 'succeeded' || pmtStatus === 'partially_refunded' || pmtStatus === 'free';
  if (rawStatus === 'scheduled') {
    if (isVerified) {
      if (startDate && startDate > today) {
        return {
          state: 'scheduled',
          label: LIFECYCLE_LABELS.scheduled,
          isFutureScheduled: true,
          activationDate: startDate,
        };
      }
      return {
        state: 'active',
        label: LIFECYCLE_LABELS.active,
        isFutureScheduled: false,
        activationDate: null,
      };
    }
    return {
      state: 'payment_pending',
      label: LIFECYCLE_LABELS.payment_pending,
      isFutureScheduled: false,
      activationDate: null,
    };
  }

  if (startDate && startDate > today) {
    return {
      state: 'scheduled',
      label: LIFECYCLE_LABELS.scheduled,
      isFutureScheduled: true,
      activationDate: startDate,
    };
  }

  return {
    state: 'active',
    label: LIFECYCLE_LABELS.active,
    isFutureScheduled: false,
    activationDate: null,
  };
}

export function isFailedOrCancelledPayment(sub?: SubscriptionLifecycleInput | null): boolean {
  const st = resolveSubscriptionLifecycle(sub).state;
  return st === 'payment_failed' || st === 'cancelled';
}

export function isFutureScheduledMembershipSubscription(
  sub?: SubscriptionLifecycleInput | null
): boolean {
  return resolveSubscriptionLifecycle(sub).state === 'scheduled';
}

export function isPaymentPendingMembershipSubscription(
  sub?: SubscriptionLifecycleInput | null
): boolean {
  return resolveSubscriptionLifecycle(sub).state === 'payment_pending';
}

export function isPendingMembershipSubscription(
  sub?: SubscriptionLifecycleInput | null
): boolean {
  const st = resolveSubscriptionLifecycle(sub).state;
  return st === 'payment_pending' || st === 'scheduled';
}

export function isExpiredMembershipSubscription(
  sub?: SubscriptionLifecycleInput | null
): boolean {
  return resolveSubscriptionLifecycle(sub).state === 'expired';
}

export function isActiveMembershipSubscription(
  sub?: SubscriptionLifecycleInput | null
): boolean {
  return resolveSubscriptionLifecycle(sub).state === 'active';
}

export function pickPrimaryMembershipSubscription(
  subs: PlayerMembershipView[]
): PlayerMembershipView | null {
  if (!subs || subs.length === 0) return null;
  const activePaid = subs.find(
    (s) => isActiveMembershipSubscription(s) && Number(s.price || 0) > 0
  );
  if (activePaid) return activePaid;

  const scheduled = subs.find((s) => isFutureScheduledMembershipSubscription(s));
  if (scheduled) return scheduled;

  const paymentPending = subs.find((s) => isPaymentPendingMembershipSubscription(s));
  if (paymentPending) return paymentPending;

  const activeAny = subs.find((s) => isActiveMembershipSubscription(s));
  if (activeAny) return activeAny;

  const expired = subs.find((s) => isExpiredMembershipSubscription(s));
  if (expired) return expired;

  const failed = subs.find((s) => resolveSubscriptionLifecycle(s).state === 'payment_failed');
  if (failed) return failed;

  return subs[0] ?? null;
}

export function resolveClubMembershipDisplayState(params: {
  isEnrolled: boolean;
  hasPendingApplication?: boolean;
  subscriptions?: PlayerMembershipView[];
  membership?: PlayerMembershipView | null;
}): ResolvedClubMembershipState {
  const { isEnrolled, hasPendingApplication = false, subscriptions, membership } = params;
  const allSubs = subscriptions ?? (membership ? [membership] : []);

  const activePaid =
    allSubs.find((s) => isActiveMembershipSubscription(s) && Number(s.price || 0) > 0) ?? null;
  const activeFreePlan =
    allSubs.find((s) => isActiveMembershipSubscription(s) && Number(s.price || 0) <= 0) ?? null;
  const scheduledSub =
    allSubs.find((s) => isFutureScheduledMembershipSubscription(s)) ?? null;
  const paymentPendingSub =
    allSubs.find((s) => isPaymentPendingMembershipSubscription(s)) ?? null;
  const expiredSub = allSubs.find((s) => isExpiredMembershipSubscription(s)) ?? null;
  const failedSub =
    allSubs.find((s) => resolveSubscriptionLifecycle(s).state === 'payment_failed') ?? null;
  const cancelledSub =
    allSubs.find((s) => resolveSubscriptionLifecycle(s).state === 'cancelled') ?? null;

  const pendingSub = scheduledSub ?? paymentPendingSub;
  const activeSub = activePaid ?? activeFreePlan;

  if (activePaid) {
    return {
      kind: 'active_paid',
      hasActivePaidSubscription: true,
      hasPendingSubscription: Boolean(pendingSub),
      hasFutureScheduledSubscription: Boolean(scheduledSub),
      hasPaymentPendingSubscription: Boolean(paymentPendingSub),
      isExpiredSubscription: false,
      isFailedPayment: false,
      activeSubscription: activePaid,
      pendingSubscription: pendingSub,
      primarySubscription: activePaid,
      planId: activePaid.plan_id ?? null,
      planName: activePaid.plan_name ?? null,
      activationDate: null,
    };
  }

  if (scheduledSub) {
    const lifecycle = resolveSubscriptionLifecycle(scheduledSub);
    return {
      kind: 'scheduled',
      hasActivePaidSubscription: false,
      hasPendingSubscription: true,
      hasFutureScheduledSubscription: true,
      hasPaymentPendingSubscription: false,
      isExpiredSubscription: false,
      isFailedPayment: false,
      activeSubscription: activeSub,
      pendingSubscription: scheduledSub,
      primarySubscription: scheduledSub,
      planId: scheduledSub.plan_id ?? null,
      planName: scheduledSub.plan_name ?? null,
      activationDate: lifecycle.activationDate,
    };
  }

  if (paymentPendingSub) {
    return {
      kind: 'payment_pending',
      hasActivePaidSubscription: false,
      hasPendingSubscription: true,
      hasFutureScheduledSubscription: false,
      hasPaymentPendingSubscription: true,
      isExpiredSubscription: false,
      isFailedPayment: false,
      activeSubscription: activeSub,
      pendingSubscription: paymentPendingSub,
      primarySubscription: paymentPendingSub,
      planId: paymentPendingSub.plan_id ?? null,
      planName: paymentPendingSub.plan_name ?? null,
      activationDate: null,
    };
  }

  if (activeFreePlan) {
    return {
      kind: 'active_free_plan',
      hasActivePaidSubscription: false,
      hasPendingSubscription: false,
      hasFutureScheduledSubscription: false,
      hasPaymentPendingSubscription: false,
      isExpiredSubscription: false,
      isFailedPayment: false,
      activeSubscription: activeFreePlan,
      pendingSubscription: null,
      primarySubscription: activeFreePlan,
      planId: activeFreePlan.plan_id ?? null,
      planName: activeFreePlan.plan_name ?? null,
      activationDate: null,
    };
  }

  if (expiredSub) {
    return {
      kind: 'expired',
      hasActivePaidSubscription: false,
      hasPendingSubscription: false,
      hasFutureScheduledSubscription: false,
      hasPaymentPendingSubscription: false,
      isExpiredSubscription: true,
      isFailedPayment: false,
      activeSubscription: null,
      pendingSubscription: null,
      primarySubscription: expiredSub,
      planId: expiredSub.plan_id ?? null,
      planName: expiredSub.plan_name ?? null,
      activationDate: null,
    };
  }

  if (failedSub && !isEnrolled) {
    return {
      kind: 'payment_failed',
      hasActivePaidSubscription: false,
      hasPendingSubscription: false,
      hasFutureScheduledSubscription: false,
      hasPaymentPendingSubscription: false,
      isExpiredSubscription: false,
      isFailedPayment: true,
      activeSubscription: null,
      pendingSubscription: null,
      primarySubscription: failedSub,
      planId: failedSub.plan_id ?? null,
      planName: failedSub.plan_name ?? null,
      activationDate: null,
    };
  }

  if (isEnrolled) {
    return {
      kind: 'free_member',
      hasActivePaidSubscription: false,
      hasPendingSubscription: false,
      hasFutureScheduledSubscription: false,
      hasPaymentPendingSubscription: false,
      isExpiredSubscription: false,
      isFailedPayment: Boolean(failedSub),
      activeSubscription: null,
      pendingSubscription: null,
      primarySubscription: failedSub ?? cancelledSub,
      planId: null,
      planName: null,
      activationDate: null,
    };
  }

  if (hasPendingApplication) {
    return {
      kind: 'application_pending',
      hasActivePaidSubscription: false,
      hasPendingSubscription: false,
      hasFutureScheduledSubscription: false,
      hasPaymentPendingSubscription: false,
      isExpiredSubscription: false,
      isFailedPayment: false,
      activeSubscription: null,
      pendingSubscription: null,
      primarySubscription: null,
      planId: null,
      planName: null,
      activationDate: null,
    };
  }

  if (cancelledSub) {
    return {
      kind: 'cancelled',
      hasActivePaidSubscription: false,
      hasPendingSubscription: false,
      hasFutureScheduledSubscription: false,
      hasPaymentPendingSubscription: false,
      isExpiredSubscription: false,
      isFailedPayment: false,
      activeSubscription: null,
      pendingSubscription: null,
      primarySubscription: cancelledSub,
      planId: cancelledSub.plan_id ?? null,
      planName: cancelledSub.plan_name ?? null,
      activationDate: null,
    };
  }

  return {
    kind: 'not_enrolled',
    hasActivePaidSubscription: false,
    hasPendingSubscription: false,
    hasFutureScheduledSubscription: false,
    hasPaymentPendingSubscription: false,
    isExpiredSubscription: false,
    isFailedPayment: Boolean(failedSub),
    activeSubscription: null,
    pendingSubscription: null,
    primarySubscription: failedSub ?? cancelledSub,
    planId: null,
    planName: null,
    activationDate: null,
  };
}
