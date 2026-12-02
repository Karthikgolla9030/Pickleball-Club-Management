/**
 * usePlayerProfile — TanStack Query hook for player profile management.
 */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiClientError, playerApi } from '@/services/api';
import { QUERY_KEYS } from '@/constants';
import { saveUserCache, useAuthStore } from '@/store';
import { useAuth } from './useAuth';
import type {
  CreatePlayerProfilePayload,
  PlayerProfile,
  UpdatePlayerProfilePayload,
} from '@/types';

function syncAuthUserFromProfile(profile: PlayerProfile) {
  const state = useAuthStore.getState();
  if (!state.user) return;
  const fullName =
    profile.full_name?.trim() ||
    [profile.first_name, profile.last_name].filter(Boolean).join(' ').trim() ||
    state.user.full_name;
  if (fullName && fullName !== state.user.full_name) {
    const nextUser = {
      ...state.user,
      full_name: fullName,
    };
    useAuthStore.setState({ user: nextUser });
    void saveUserCache(nextUser, state.memberships);
  }
}

function invalidateProfileDependents(queryClient: ReturnType<typeof useQueryClient>) {
  queryClient.invalidateQueries({ queryKey: QUERY_KEYS.PLAYER_PROFILE });
  queryClient.invalidateQueries({ queryKey: ['club-player-members'] });
  queryClient.invalidateQueries({ queryKey: ['clubs'] });
  queryClient.invalidateQueries({ queryKey: ['tournaments'] });
  queryClient.invalidateQueries({ queryKey: ['leagues'] });
  queryClient.invalidateQueries({ queryKey: ['eligible-partners'] });
  queryClient.invalidateQueries({ queryKey: ['player'] });
}

export function usePlayerProfile() {
  const queryClient = useQueryClient();
  const { isAuthenticated, isLoading: authLoading, isPlatformAdmin } = useAuth();

  const profileQuery = useQuery<PlayerProfile | null, Error>({
    queryKey: QUERY_KEYS.PLAYER_PROFILE,
    queryFn: async () => {
      try {
        return await playerApi.getProfile();
      } catch (err) {
        if (err instanceof ApiClientError && err.status === 404) {
          return null; // Profile not created yet
        }
        throw err;
      }
    },
    enabled: !authLoading && isAuthenticated && !isPlatformAdmin,
    staleTime: 0,
    refetchOnMount: 'always',
  });

  const createProfileMutation = useMutation({
    mutationFn: (payload: CreatePlayerProfilePayload) => playerApi.createProfile(payload),
    onSuccess: (newProfile) => {
      syncAuthUserFromProfile(newProfile);
      queryClient.setQueryData(QUERY_KEYS.PLAYER_PROFILE, newProfile);
      invalidateProfileDependents(queryClient);
    },
  });

  const updateProfileMutation = useMutation({
    mutationFn: async (payload: UpdatePlayerProfilePayload) => {
      try {
        return await playerApi.updateProfile(payload);
      } catch (err) {
        if (err instanceof ApiClientError && err.status === 404) {
          const authUser = useAuthStore.getState().user;
          return await playerApi.createProfile({
            display_name: payload.display_name ?? undefined,
            first_name: payload.first_name ?? undefined,
            last_name: payload.last_name ?? undefined,
            full_name: payload.full_name ?? authUser?.full_name ?? undefined,
            phone_country_code: payload.phone_country_code ?? undefined,
            phone: payload.phone ?? undefined,
            date_of_birth: payload.date_of_birth ?? undefined,
            gender: payload.gender ?? undefined,
            profile_image_url: payload.profile_image_url ?? undefined,
            bio: payload.bio ?? undefined,
            play_style: payload.play_style ?? undefined,
            preferred_format: payload.preferred_format ?? undefined,
            dominant_hand: payload.dominant_hand ?? undefined,
            skill_rating: payload.skill_rating ?? undefined,
          });
        }
        throw err;
      }
    },
    onSuccess: (updatedProfile) => {
      syncAuthUserFromProfile(updatedProfile);
      queryClient.setQueryData(QUERY_KEYS.PLAYER_PROFILE, updatedProfile);
      invalidateProfileDependents(queryClient);
    },
  });

  const uploadPhotoMutation = useMutation({
    mutationFn: (imageData: string) => playerApi.uploadPhoto(imageData),
    onSuccess: (updatedProfile) => {
      syncAuthUserFromProfile(updatedProfile);
      queryClient.setQueryData(QUERY_KEYS.PLAYER_PROFILE, updatedProfile);
      invalidateProfileDependents(queryClient);
    },
  });

  const deletePhotoMutation = useMutation({
    mutationFn: () => playerApi.deletePhoto(),
    onSuccess: (updatedProfile) => {
      syncAuthUserFromProfile(updatedProfile);
      queryClient.setQueryData(QUERY_KEYS.PLAYER_PROFILE, updatedProfile);
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.PLAYER_PROFILE });
      queryClient.invalidateQueries({ queryKey: ['club-player-members'] });
      queryClient.invalidateQueries({ queryKey: ['clubs'] });
    },
  });

  return {
    ...profileQuery,
    profile: profileQuery.data ?? null,
    hasProfile: Boolean(profileQuery.data),
    createProfile: createProfileMutation.mutateAsync,
    isCreatingProfile: createProfileMutation.isPending,
    createProfileError: createProfileMutation.error,
    updateProfile: updateProfileMutation.mutateAsync,
    isUpdatingProfile: updateProfileMutation.isPending,
    updateProfileError: updateProfileMutation.error,
    uploadPhoto: uploadPhotoMutation.mutateAsync,
    isUploadingPhoto: uploadPhotoMutation.isPending,
    uploadPhotoError: uploadPhotoMutation.error,
    deletePhoto: deletePhotoMutation.mutateAsync,
    isDeletingPhoto: deletePhotoMutation.isPending,
    deletePhotoError: deletePhotoMutation.error,
  };
}
