/**
 * TanStack React Query Hooks for Club Policies (Club Side & Player Side)
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import {
  acceptClubPolicies,
  archiveClubPolicy,
  createClubPolicy,
  discardClubPolicyDraft,
  getClubPolicyDetail,
  listClubPolicies,
  listMyClubPolicyAcceptances,
  listPublicClubPolicies,
  publishClubPolicy,
  restoreClubPolicy,
  updateClubPolicy,
  type ClubPolicyCreatePayload,
  type ClubPolicyDetailItem,
  type ClubPolicyPublishPayload,
  type ClubPolicyUpdatePayload,
} from '@/services/api/clubPolicies';

export function useClubPolicies(
  clubId?: string | null,
  filters?: { status?: string; category?: string; search?: string }
) {
  return useQuery({
    queryKey: ['club-policies', clubId || null, filters || {}],
    queryFn: () => listClubPolicies(clubId!, filters),
    enabled: Boolean(clubId),
  });
}

export function useClubPolicyDetail(clubId?: string | null, policyId?: string | null) {
  return useQuery({
    queryKey: ['club-policy-detail', clubId || null, policyId || null],
    queryFn: () => getClubPolicyDetail(clubId!, policyId!),
    enabled: Boolean(clubId && policyId),
  });
}

export function usePublicClubPolicies(
  clubId?: string | null,
  params?: { activity?: string; profile_only?: boolean },
  enabled: boolean = true
) {
  return useQuery({
    queryKey: ['public-club-policies', clubId || null, params || {}],
    queryFn: () => listPublicClubPolicies(clubId!, params),
    enabled: Boolean(clubId && enabled),
    staleTime: 0,
    refetchOnMount: 'always',
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
  });
}

export function useMyClubPolicyAcceptances(clubId?: string | null) {
  return useQuery({
    queryKey: ['my-club-policy-acceptances', clubId || null],
    queryFn: () => listMyClubPolicyAcceptances(clubId!),
    enabled: Boolean(clubId),
    staleTime: 0,
    refetchOnMount: 'always',
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
  });
}

async function invalidatePolicyQueries(
  queryClient: ReturnType<typeof useQueryClient>,
  clubId: string,
  detailItem?: ClubPolicyDetailItem | null
) {
  await queryClient.cancelQueries({ queryKey: ['club-policy-detail', clubId] });
  await queryClient.cancelQueries({ queryKey: ['club-policies', clubId] });
  if (detailItem?.id) {
    queryClient.setQueryData(
      ['club-policy-detail', clubId, detailItem.id],
      detailItem
    );
  }
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: ['club-policies', clubId] }),
    queryClient.invalidateQueries({ queryKey: ['club-policy-detail', clubId] }),
    queryClient.invalidateQueries({ queryKey: ['public-club-policies', clubId] }),
    queryClient.invalidateQueries({ queryKey: ['my-club-policy-acceptances', clubId] }),
  ]);
}

export function useCreateClubPolicy(clubId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: ClubPolicyCreatePayload) => createClubPolicy(clubId, payload),
    onSuccess: (data) => invalidatePolicyQueries(queryClient, clubId, data),
  });
}

export function useUpdateClubPolicy(clubId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      policyId,
      payload,
    }: {
      policyId: string;
      payload: ClubPolicyUpdatePayload;
    }) => updateClubPolicy(clubId, policyId, payload),
    onSuccess: (data) => invalidatePolicyQueries(queryClient, clubId, data),
  });
}

export function usePublishClubPolicy(clubId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      policyId,
      payload,
    }: {
      policyId: string;
      payload?: ClubPolicyPublishPayload;
    }) => publishClubPolicy(clubId, policyId, payload),
    onSuccess: (data) => invalidatePolicyQueries(queryClient, clubId, data),
  });
}

export function useArchiveClubPolicy(clubId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (policyId: string) => archiveClubPolicy(clubId, policyId),
    onSuccess: (data) => invalidatePolicyQueries(queryClient, clubId, data),
  });
}

export function useRestoreClubPolicy(clubId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (policyId: string) => restoreClubPolicy(clubId, policyId),
    onSuccess: (data) => invalidatePolicyQueries(queryClient, clubId, data),
  });
}

export function useDiscardClubPolicyDraft(clubId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (policyId: string) => discardClubPolicyDraft(clubId, policyId),
    onSuccess: () => invalidatePolicyQueries(queryClient, clubId),
  });
}

export function useAcceptClubPolicies(clubId?: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: {
      transaction_type: string;
      transaction_id?: string | null;
      transaction_reference?: string | null;
      acceptances: Array<{ policy_id?: string | null; policy_version_id: string }>;
    }) => acceptClubPolicies(clubId!, payload),
    onSuccess: () => {
      if (clubId) {
        queryClient.invalidateQueries({ queryKey: ['public-club-policies', clubId] });
        queryClient.invalidateQueries({ queryKey: ['my-club-policy-acceptances', clubId] });
      }
    },
  });
}
