/**
 * Authoritative Membership State Resolver (Player Side)
 *
 * Single source of truth for classifying a player's club membership display
 * across Club Profile, My Clubs, My Membership, and Checkout previews.
 * Strictly separates active paid subscriptions, pending-payment upgrades,
 * expired/cancelled states, and free club memberships.
 */

import type { PlayerMembershipView } from '@/types';

export type ClubMembershipDisplayKind =
  | 'active_paid'
  | 'active_free_plan'
  | 'pending_payment'
  | 'expired'
  | 'cancelled'
  | 'free_member'
  | 'application_pending'
  | 'not_enrolled';

export interface ResolvedClubMembershipState {
  kind: ClubMembershipDisplayKind;
  hasActivePaidSubscription: boolean;
  hasPendingSubscription: boolean;
  isExpiredSubscription: boolean;
  isFailedPayment: boolean;
  activeSubscription: PlayerMembershipView | null;
  pendingSubscription: PlayerMembershipView | null;
  primarySubscription: PlayerMembershipView | null;
  planId: string | null;
  planName: string | null;
}

export function isFailedOrCancelledPayment(sub?: PlayerMembershipView | null): boolean {
  if (!sub) return false;
  const pmt = String(sub.payment_status || '').toLowerCase().trim();
  const eff = String(sub.effective_status || sub.status || '').toLowerCase().trim();
  return pmt === 'failed' || pmt === 'cancelled' || eff === 'cancelled';
}

export function isPendingMembershipSubscription(sub?: PlayerMembershipView | null): boolean {
  if (!sub || isFailedOrCancelledPayment(sub)) return false;
  const effective = String(sub.effective_status || sub.status || '').toLowerCase().trim();
  const payment = String(sub.payment_status || '').toLowerCase().trim();
  if (effective === 'scheduled') return true;
  return payment === 'pending' || payment === 'processing' || payment === 'not_collected';
}

export function isExpiredMembershipSubscription(sub?: PlayerMembershipView | null): boolean {
  if (!sub) return false;
  const effective = String(sub.effective_status || sub.status || '').toLowerCase().trim();
  return effective === 'expired';
}

export function isActiveMembershipSubscription(sub?: PlayerMembershipView | null): boolean {
  if (!sub) return false;
  const effective = String(sub.effective_status || sub.status || '').toLowerCase().trim();
  return (
    effective === 'active' &&
    !isPendingMembershipSubscription(sub) &&
    !isFailedOrCancelledPayment(sub)
  );
}

export function pickPrimaryMembershipSubscription(
  subs: PlayerMembershipView[]
): PlayerMembershipView | null {
  if (!subs || subs.length === 0) return null;
  const activePaid = subs.find(
    (s) => isActiveMembershipSubscription(s) && Number(s.price || 0) > 0
  );
  if (activePaid) return activePaid;

  const pendingPaid = subs.find(
    (s) => isPendingMembershipSubscription(s) && Number(s.price || 0) > 0
  );
  if (pendingPaid) return pendingPaid;

  const activeAny = subs.find((s) => isActiveMembershipSubscription(s));
  if (activeAny) return activeAny;

  const pendingAny = subs.find((s) => isPendingMembershipSubscription(s));
  if (pendingAny) return pendingAny;

  const expired = subs.find((s) => isExpiredMembershipSubscription(s));
  if (expired) return expired;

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
  const pendingSub = allSubs.find((s) => isPendingMembershipSubscription(s)) ?? null;
  const expiredSub = allSubs.find((s) => isExpiredMembershipSubscription(s)) ?? null;
  const failedSub = allSubs.find((s) => isFailedOrCancelledPayment(s)) ?? null;

  const activeSub = activePaid ?? activeFreePlan;
  const primarySubscription = pickPrimaryMembershipSubscription(allSubs);

  if (activePaid) {
    return {
      kind: 'active_paid',
      hasActivePaidSubscription: true,
      hasPendingSubscription: Boolean(pendingSub),
      isExpiredSubscription: false,
      isFailedPayment: false,
      activeSubscription: activePaid,
      pendingSubscription: pendingSub,
      primarySubscription: activePaid,
      planId: activePaid.plan_id ?? null,
      planName: activePaid.plan_name ?? null,
    };
  }

  if (pendingSub) {
    return {
      kind: 'pending_payment',
      hasActivePaidSubscription: false,
      hasPendingSubscription: true,
      isExpiredSubscription: false,
      isFailedPayment: false,
      activeSubscription: activeSub,
      pendingSubscription: pendingSub,
      primarySubscription: pendingSub,
      planId: pendingSub.plan_id ?? null,
      planName: pendingSub.plan_name ?? null,
    };
  }

  if (activeFreePlan) {
    return {
      kind: 'active_free_plan',
      hasActivePaidSubscription: false,
      hasPendingSubscription: false,
      isExpiredSubscription: false,
      isFailedPayment: false,
      activeSubscription: activeFreePlan,
      pendingSubscription: null,
      primarySubscription: activeFreePlan,
      planId: activeFreePlan.plan_id ?? null,
      planName: activeFreePlan.plan_name ?? null,
    };
  }

  if (expiredSub) {
    return {
      kind: 'expired',
      hasActivePaidSubscription: false,
      hasPendingSubscription: false,
      isExpiredSubscription: true,
      isFailedPayment: false,
      activeSubscription: null,
      pendingSubscription: null,
      primarySubscription: expiredSub,
      planId: expiredSub.plan_id ?? null,
      planName: expiredSub.plan_name ?? null,
    };
  }

  if (isEnrolled) {
    return {
      kind: 'free_member',
      hasActivePaidSubscription: false,
      hasPendingSubscription: false,
      isExpiredSubscription: false,
      isFailedPayment: Boolean(failedSub),
      activeSubscription: null,
      pendingSubscription: null,
      primarySubscription: failedSub,
      planId: null,
      planName: null,
    };
  }

  if (hasPendingApplication) {
    return {
      kind: 'application_pending',
      hasActivePaidSubscription: false,
      hasPendingSubscription: false,
      isExpiredSubscription: false,
      isFailedPayment: false,
      activeSubscription: null,
      pendingSubscription: null,
      primarySubscription: null,
      planId: null,
      planName: null,
    };
  }

  return {
    kind: 'not_enrolled',
    hasActivePaidSubscription: false,
    hasPendingSubscription: false,
    isExpiredSubscription: false,
    isFailedPayment: Boolean(failedSub),
    activeSubscription: null,
    pendingSubscription: null,
    primarySubscription: failedSub,
    planId: null,
    planName: null,
  };
}
