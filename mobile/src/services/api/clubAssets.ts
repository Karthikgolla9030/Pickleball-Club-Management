/**
 * Aught2 Pickleball — Club Assets & Media API Service
 *
 * Provides typed methods for:
 * - Getting and updating club branding (logo & cover)
 * - CRUD & reordering for club hero promotional carousel slides
 * - Uploading image assets with tenant scoping
 * - Updating entity banners and photos (tournaments, leagues, events, courts, lessons)
 */

import { Platform } from 'react-native';
import { API_ENDPOINTS } from '@/constants';
import { prepareImageBlobForUpload } from '@/utils';
import { apiClient } from './client';
import type {
  AdDestinationOption,
  ClubBranding,
  ClubCarouselSlide,
  ClubEvent,
  Court,
  LeagueSummary,
  ResolvedAdDestination,
  Tournament,
  UniversalPromotionalAd,
  UpdateClubBrandingPayload,
} from '@/types';

export const clubAssetsApi = {
  // ─── Club Branding ──────────────────────────────────────────────────────────

  getClubBranding(clubId: string): Promise<ClubBranding> {
    return apiClient.get<ClubBranding>(API_ENDPOINTS.CLUB_BRANDING(clubId), false);
  },

  updateClubBranding(
    clubId: string,
    payload: UpdateClubBrandingPayload
  ): Promise<ClubBranding> {
    return apiClient.put<ClubBranding>(API_ENDPOINTS.CLUB_BRANDING(clubId), payload);
  },

  // ─── Carousel Slides & Club Promotional Ads ─────────────────────────────────

  getCarouselSlides(clubId: string, activeOnly: boolean = true): Promise<ClubCarouselSlide[]> {
    const url = `${API_ENDPOINTS.CLUB_CAROUSEL_SLIDES(clubId)}?active_only=${activeOnly}`;
    return apiClient.get<ClubCarouselSlide[]>(url);
  },

  getClubPromotionalAds(clubId: string, activeOnly: boolean = true): Promise<ClubCarouselSlide[]> {
    return this.getCarouselSlides(clubId, activeOnly);
  },

  getUniversalPromotionalAds(): Promise<UniversalPromotionalAd[]> {
    return apiClient.get<UniversalPromotionalAd[]>(API_ENDPOINTS.PROMOTIONAL_ADS_UNIVERSAL);
  },

  getDestinationOptions(clubId: string, destinationType: string): Promise<AdDestinationOption[]> {
    return apiClient.get<AdDestinationOption[]>(
      API_ENDPOINTS.CLUB_PROMO_AD_DESTINATION_OPTIONS(clubId, destinationType)
    );
  },

  resolvePromotionalAd(
    adId: string,
    portal: 'player' | 'club' = 'player'
  ): Promise<ResolvedAdDestination> {
    return apiClient.get<ResolvedAdDestination>(API_ENDPOINTS.PROMOTIONAL_AD_RESOLVE(adId, portal));
  },

  createCarouselSlide(
    clubId: string,
    payload: {
      title?: string | null;
      subtitle?: string | null;
      tag?: string | null;
      image_url: string;
      destination_type: string;
      destination_id?: string | null;
      audience_scope?: string;
      display_order?: number;
      is_active?: boolean;
      start_date?: string | null;
      end_date?: string | null;
    }
  ): Promise<ClubCarouselSlide> {
    return apiClient.post<ClubCarouselSlide>(API_ENDPOINTS.CLUB_CAROUSEL_SLIDES(clubId), payload);
  },

  createClubPromotionalAd(
    clubId: string,
    payload: {
      title?: string | null;
      subtitle?: string | null;
      tag?: string | null;
      image_url: string;
      destination_type: string;
      destination_id?: string | null;
      audience_scope?: string;
      display_order?: number;
      is_active?: boolean;
      start_date?: string | null;
      end_date?: string | null;
    }
  ): Promise<ClubCarouselSlide> {
    return this.createCarouselSlide(clubId, payload);
  },

  updateCarouselSlide(
    clubId: string,
    slideId: string,
    payload: {
      title?: string | null;
      subtitle?: string | null;
      tag?: string | null;
      image_url?: string | null;
      destination_type?: string;
      destination_id?: string | null;
      audience_scope?: string;
      display_order?: number;
      is_active?: boolean;
      start_date?: string | null;
      end_date?: string | null;
    }
  ): Promise<ClubCarouselSlide> {
    return apiClient.put<ClubCarouselSlide>(
      API_ENDPOINTS.CLUB_CAROUSEL_SLIDE_DETAIL(clubId, slideId),
      payload
    );
  },

  updateClubPromotionalAd(
    clubId: string,
    slideId: string,
    payload: {
      title?: string | null;
      subtitle?: string | null;
      tag?: string | null;
      image_url?: string | null;
      destination_type?: string;
      destination_id?: string | null;
      audience_scope?: string;
      display_order?: number;
      is_active?: boolean;
      start_date?: string | null;
      end_date?: string | null;
    }
  ): Promise<ClubCarouselSlide> {
    return this.updateCarouselSlide(clubId, slideId, payload);
  },

  deleteCarouselSlide(clubId: string, slideId: string): Promise<void> {
    return apiClient.delete<void>(API_ENDPOINTS.CLUB_CAROUSEL_SLIDE_DETAIL(clubId, slideId));
  },

  deleteClubPromotionalAd(clubId: string, slideId: string): Promise<void> {
    return this.deleteCarouselSlide(clubId, slideId);
  },

  reorderCarouselSlides(clubId: string, slideIds: string[]): Promise<ClubCarouselSlide[]> {
    return apiClient.post<ClubCarouselSlide[]>(API_ENDPOINTS.CLUB_CAROUSEL_REORDER(clubId), {
      slide_ids: slideIds,
    });
  },

  reorderClubPromotionalAds(clubId: string, slideIds: string[]): Promise<ClubCarouselSlide[]> {
    return this.reorderCarouselSlides(clubId, slideIds);
  },

  // ─── Media Upload ───────────────────────────────────────────────────────────

  async uploadClubMedia(
    clubId: string,
    fileInput: { uri: string; name?: string; type?: string; blob?: Blob },
    assetType: string,
    entityType?: string,
    entityId?: string
  ): Promise<{ asset_id: string; public_url: string; width?: number; height?: number }> {
    const formData = new FormData();
    const fileName = fileInput.name || 'upload.jpg';
    const mimeType = fileInput.type || 'image/jpeg';

    if (fileInput.blob) {
      formData.append('file', fileInput.blob, fileName);
    } else if (
      Platform.OS === 'web' ||
      (typeof window !== 'undefined' &&
        (fileInput.uri.startsWith('blob:') ||
          fileInput.uri.startsWith('data:') ||
          fileInput.uri.startsWith('http://') ||
          fileInput.uri.startsWith('https://')))
    ) {
      // Browser/Web environment: compress image maintaining high visual quality to reduce upload payload
      const blob = await prepareImageBlobForUpload(fileInput.uri, mimeType, 1600, 0.85);
      formData.append('file', blob, fileName);
    } else {
      // React Native native mobile environment (iOS / Android)
      formData.append('file', {
        uri: fileInput.uri,
        name: fileName,
        type: mimeType,
      } as any);
    }

    formData.append('asset_type', assetType);
    if (entityType) formData.append('entity_type', entityType);
    if (entityId) formData.append('entity_id', entityId);

    const uploadUrl = API_ENDPOINTS.CLUB_MEDIA_UPLOAD(clubId);
    return apiClient.upload<{ asset_id: string; public_url: string; width?: number; height?: number }>(
      uploadUrl,
      formData,
      true
    );
  },

  // ─── Entity Image Updaters ──────────────────────────────────────────────────

  updateTournamentImage(
    clubId: string,
    tournamentId: string,
    imageUrl: string | null
  ): Promise<Tournament> {
    return apiClient.put<Tournament>(
      API_ENDPOINTS.CLUB_TOURNAMENT_IMAGE(clubId, tournamentId),
      { image_url: imageUrl }
    );
  },

  updateLeagueImage(
    clubId: string,
    leagueId: string,
    imageUrl: string | null
  ): Promise<LeagueSummary> {
    return apiClient.put<LeagueSummary>(
      API_ENDPOINTS.CLUB_LEAGUE_IMAGE(clubId, leagueId),
      { image_url: imageUrl }
    );
  },

  updateEventImage(
    clubId: string,
    eventId: string,
    imageUrl: string | null
  ): Promise<ClubEvent> {
    return apiClient.put<ClubEvent>(
      API_ENDPOINTS.CLUB_EVENT_IMAGE(clubId, eventId),
      { image_url: imageUrl }
    );
  },

  updateCourtImage(
    clubId: string,
    courtId: string,
    imageUrl: string | null
  ): Promise<Court> {
    return apiClient.put<Court>(
      API_ENDPOINTS.CLUB_COURT_IMAGE(clubId, courtId),
      { image_url: imageUrl }
    );
  },

  updateLessonImage(
    clubId: string,
    lessonId: string,
    imageUrl: string | null
  ): Promise<any> {
    return apiClient.put(
      API_ENDPOINTS.CLUB_LESSON_IMAGE(clubId, lessonId),
      { image_url: imageUrl }
    );
  },

  updateLessonTypeImage(
    clubId: string,
    lessonTypeId: string,
    imageUrl: string | null
  ): Promise<any> {
    return apiClient.put(
      API_ENDPOINTS.CLUB_LESSON_TYPE_IMAGE(clubId, lessonTypeId),
      { image_url: imageUrl }
    );
  },
};
