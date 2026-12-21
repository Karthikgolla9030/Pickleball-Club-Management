/**
 * Pickleball — Platform Admin → Home Navigation Banners & Centralized Defaults
 *
 * Clean, unified management interface for:
 * 1. Home Navigation Banners (Player Side & Club Side Tournament / League cards)
 * 2. Tournament Default Banners (General, Round Robin, Pool Play, Scramble, Bracket)
 * 3. Activity Default Banners (Events, Lessons & Coaching, Leagues)
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  ImageSourcePropType,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import {
  AlertCircle,
  Building2,
  Calendar,
  CheckCircle2,
  Eye,
  Image as ImageIcon,
  RotateCcw,
  Smartphone,
  Trophy,
  Upload,
  Users,
} from 'lucide-react-native';

import { AppText, HomeNavigationBannerCard, PlatformShell } from '@/components';
import {
  usePlatformBanners,
  usePlatformBannerMutations,
  type PlatformBannerType,
} from '@/hooks';
import { Colors, Radius, Shadows } from '@/theme';
import type { PlatformBanner } from '@/types';
import {
  BUILTIN_FALLBACKS,
  type HomeNavigationBannerType,
  resolveHomeNavigationBanner,
  resolveMediaUrl,
} from '@/utils';

export type PlatformBannerCategory = 'home' | 'tournament' | 'activity';

interface HomeNavBannerSpec {
  bannerType: HomeNavigationBannerType;
  application: 'player' | 'club';
  cardTitle: string;
  destinationDesc: string;
  previewCategory: string;
  previewTitle: string;
  previewSubtitle: string;
}

const PLAYER_HOME_NAV_BANNERS: HomeNavBannerSpec[] = [
  {
    bannerType: 'player_home_tournament',
    application: 'player',
    cardTitle: 'Tournament Banner',
    destinationDesc: 'Opens Player Tournaments',
    previewCategory: 'COMPETITIONS',
    previewTitle: 'Tournaments',
    previewSubtitle: 'Explore brackets, pools & register',
  },
  {
    bannerType: 'player_home_league',
    application: 'player',
    cardTitle: 'League Banner',
    destinationDesc: 'Opens Player Leagues',
    previewCategory: 'SEASON PLAY',
    previewTitle: 'Leagues',
    previewSubtitle: 'Join weekly seasons & standings',
  },
];

const CLUB_HOME_NAV_BANNERS: HomeNavBannerSpec[] = [
  {
    bannerType: 'club_home_tournament',
    application: 'club',
    cardTitle: 'Tournament Banner',
    destinationDesc: 'Opens Club Tournaments',
    previewCategory: 'COMPETITIONS',
    previewTitle: 'Tournaments',
    previewSubtitle: 'Manage brackets, pools & schedules',
  },
  {
    bannerType: 'club_home_league',
    application: 'club',
    cardTitle: 'League Banner',
    destinationDesc: 'Opens Club Leagues',
    previewCategory: 'SEASON PLAY',
    previewTitle: 'Leagues',
    previewSubtitle: 'Manage seasons, teams & standings',
  },
];

const HOME_BANNER_MIN_WIDTH = 400;
const HOME_BANNER_MIN_HEIGHT = 200;
const HOME_BANNER_RECOMMENDED = '1200 × 600 px (2:1 landscape)';

async function getImageDimensions(
  asset: ImagePicker.ImagePickerAsset,
): Promise<{ width: number; height: number } | null> {
  if (asset.width && asset.height && asset.width > 0 && asset.height > 0) {
    return { width: asset.width, height: asset.height };
  }
  if (Platform.OS === 'web' && typeof window !== 'undefined' && asset.uri) {
    return new Promise((resolve) => {
      const img = new (window as any).Image();
      img.onload = () => {
        if (img.naturalWidth > 0 && img.naturalHeight > 0) {
          resolve({ width: img.naturalWidth, height: img.naturalHeight });
        } else {
          resolve(null);
        }
      };
      img.onerror = () => resolve(null);
      img.src = asset.uri;
    });
  }
  return null;
}

function isAllowedImageMimeOrUri(mime?: string | null, uri?: string | null): boolean {
  const m = (mime || '').toLowerCase();
  if (m) {
    return (
      m.includes('jpeg') ||
      m.includes('jpg') ||
      m.includes('png') ||
      m.includes('webp')
    );
  }
  const u = (uri || '').toLowerCase();
  return (
    u.startsWith('data:image/jpeg') ||
    u.startsWith('data:image/jpg') ||
    u.startsWith('data:image/png') ||
    u.startsWith('data:image/webp') ||
    u.endsWith('.jpg') ||
    u.endsWith('.jpeg') ||
    u.endsWith('.png') ||
    u.endsWith('.webp') ||
    u.startsWith('blob:')
  );
}

export interface BannerItemConfig {
  key: PlatformBannerType;
  title: string;
  category: PlatformBannerCategory;
  badgeLabel: string;
  description: string;
  aspectRatio?: [number, number];
  recommendedSize: string;
  builtinFallback: ImageSourcePropType | null;
}

const BANNER_CONFIGS: BannerItemConfig[] = [
  // ─── 1. Tournament Defaults ──────────────────────────────────────────────
  {
    key: 'default_tournament_banner',
    title: 'General Tournament',
    category: 'tournament',
    badgeLabel: 'General',
    description: 'Fallback cover used when a tournament has no custom or format image.',
    recommendedSize: '1200 × 675 (16:9)',
    builtinFallback: BUILTIN_FALLBACKS.tournamentGeneric,
  },
  {
    key: 'default_tournament_round_robin',
    title: 'Round Robin',
    category: 'tournament',
    badgeLabel: 'Round Robin',
    description: 'Default cover used for Round Robin tournaments without a custom image.',
    recommendedSize: '1200 × 675 (16:9)',
    builtinFallback: BUILTIN_FALLBACKS.tournamentRoundRobin,
  },
  {
    key: 'default_tournament_pool_play',
    title: 'Pool Play',
    category: 'tournament',
    badgeLabel: 'Pool Play',
    description: 'Default cover used for Pool Play tournaments without a custom image.',
    recommendedSize: '1200 × 675 (16:9)',
    builtinFallback: BUILTIN_FALLBACKS.tournamentPoolPlay,
  },
  {
    key: 'default_tournament_scramble',
    title: 'Scramble',
    category: 'tournament',
    badgeLabel: 'Scramble',
    description: 'Default cover used for Scramble tournaments without a custom image.',
    recommendedSize: '1200 × 675 (16:9)',
    builtinFallback: BUILTIN_FALLBACKS.tournamentScramble,
  },
  {
    key: 'default_tournament_bracket',
    title: 'Bracket Play',
    category: 'tournament',
    badgeLabel: 'Bracket',
    description: 'Default cover used for Bracket tournaments without a custom image.',
    recommendedSize: '1200 × 675 (16:9)',
    builtinFallback: BUILTIN_FALLBACKS.tournamentBracket,
  },

  // ─── 2. Activity Defaults ────────────────────────────────────────────────
  {
    key: 'default_event_banner',
    title: 'Events',
    category: 'activity',
    badgeLabel: 'Events',
    description: 'Default cover used for club events without a custom photo.',
    recommendedSize: '1200 × 675 (16:9)',
    builtinFallback: BUILTIN_FALLBACKS.event,
  },
  {
    key: 'default_lesson_banner',
    title: 'Lessons & Coaching',
    category: 'activity',
    badgeLabel: 'Lessons',
    description: 'Default cover used for coaching sessions without a custom photo.',
    recommendedSize: '1200 × 675 (16:9)',
    builtinFallback: BUILTIN_FALLBACKS.lesson,
  },
  {
    key: 'default_league_banner',
    title: 'Leagues',
    category: 'activity',
    badgeLabel: 'Leagues',
    description: 'Default cover used for leagues and seasons without a custom photo.',
    recommendedSize: '1200 × 675 (16:9)',
    builtinFallback: BUILTIN_FALLBACKS.league,
  },
];

export default function PlatformBannersScreen() {
  const { banners, isLoading, refetch } = usePlatformBanners();
  const { uploadBannerImage, resetBanner } = usePlatformBannerMutations();

  const { width: windowWidth } = useWindowDimensions();
  const isWideScreen = windowWidth >= 640;

  const subPillScrollRef = useRef<ScrollView>(null);

  const [activeCategory, setActiveCategory] = useState<PlatformBannerCategory>('home');
  const [activeBannerKey, setActiveBannerKey] = useState<PlatformBannerType>('default_tournament_banner');
  const [statusMessage, setStatusMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Per-banner loading states for the 4 Home Navigation Banners
  const [uploadingHomeKey, setUploadingHomeKey] = useState<HomeNavigationBannerType | null>(null);
  const [resettingHomeKey, setResettingHomeKey] = useState<HomeNavigationBannerType | null>(null);

  const [isUploading, setIsUploading] = useState(false);

  // Filter items belonging to current category (Tournament / Activity defaults)
  const categoryItems = useMemo(
    () => BANNER_CONFIGS.filter((item) => item.category === activeCategory),
    [activeCategory],
  );

  const currentItemConfig = useMemo(
    () => BANNER_CONFIGS.find((item) => item.key === activeBannerKey) || BANNER_CONFIGS[0],
    [activeBannerKey],
  );

  // Ensure active banner belongs to selected category when category switches
  useEffect(() => {
    if (activeCategory === 'home') return;
    const valid = categoryItems.some((item) => item.key === activeBannerKey);
    if (!valid && categoryItems.length > 0) {
      setActiveBannerKey(categoryItems[0].key);
    }
  }, [activeCategory, categoryItems, activeBannerKey]);

  // Smooth scroll back to start when category changes
  useEffect(() => {
    subPillScrollRef.current?.scrollTo({ x: 0, animated: true });
  }, [activeCategory]);

  const showStatus = (type: 'success' | 'error', text: string) => {
    setStatusMessage({ type, text });
    setTimeout(() => setStatusMessage(null), 5000);
  };

  // ─── Home Navigation Banner Image Upload & Validation ───────────────────────
  const handleHomeBannerUpload = async (spec: HomeNavBannerSpec) => {
    try {
      if (Platform.OS !== 'web') {
        const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (status !== 'granted') {
          Alert.alert('Permission Needed', 'Please allow gallery access to upload banner photos.');
          return;
        }
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [2, 1],
        quality: 0.88,
      });

      if (result.canceled || !result.assets || result.assets.length === 0) {
        return;
      }

      const asset = result.assets[0];
      if (!isAllowedImageMimeOrUri(asset.mimeType, asset.uri)) {
        const msg = 'Unsupported file format. Please select a JPG, PNG, or WebP image.';
        showStatus('error', msg);
        Alert.alert('Invalid Image Format', msg);
        return;
      }

      if (asset.fileSize && asset.fileSize > 10 * 1024 * 1024) {
        const msg = 'Image file is too large. Please choose an image under 5 MB (max 10 MB).';
        showStatus('error', msg);
        Alert.alert('File Too Large', msg);
        return;
      }

      const dims = await getImageDimensions(asset);
      if (dims) {
        if (dims.width < HOME_BANNER_MIN_WIDTH || dims.height < HOME_BANNER_MIN_HEIGHT) {
          const msg = `Image dimensions (${dims.width}×${dims.height} px) are too small. Minimum required is ${HOME_BANNER_MIN_WIDTH}×${HOME_BANNER_MIN_HEIGHT} px (${HOME_BANNER_RECOMMENDED}).`;
          showStatus('error', msg);
          Alert.alert('Image Too Small', msg);
          return;
        }
        if (dims.width <= dims.height) {
          const msg = `Please select a landscape image (width greater than height). Selected image is ${dims.width}×${dims.height} px. Recommended: ${HOME_BANNER_RECOMMENDED}.`;
          showStatus('error', msg);
          Alert.alert('Landscape Image Required', msg);
          return;
        }
      }

      const mime =
        asset.mimeType ||
        (asset.uri?.endsWith('.png')
          ? 'image/png'
          : asset.uri?.endsWith('.webp')
          ? 'image/webp'
          : 'image/jpeg');
      const ext = mime.includes('png') ? 'png' : mime.includes('webp') ? 'webp' : 'jpg';
      const fileName = `${spec.bannerType}_${Date.now()}.${ext}`;

      setUploadingHomeKey(spec.bannerType);
      try {
        await uploadBannerImage.mutateAsync({
          type: spec.bannerType,
          fileInput: {
            uri: asset.uri,
            name: fileName,
            type: mime,
          },
        });
        await refetch();
        const sideLabel = spec.application === 'player' ? 'Player Side' : 'Club Side';
        showStatus('success', `${sideLabel} ${spec.cardTitle} updated.`);
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Image upload failed.';
        showStatus('error', msg);
        Alert.alert('Upload Failed', msg);
      } finally {
        setUploadingHomeKey(null);
      }
    } catch {
      Alert.alert('Error', 'Unable to open media picker.');
    }
  };

  // ─── Home Navigation Banner Restore Default ────────────────────────────────
  const handleHomeBannerReset = (spec: HomeNavBannerSpec) => {
    const sideLabel = spec.application === 'player' ? 'Player Side' : 'Club Side';
    Alert.alert(
      `Restore Default for ${sideLabel} ${spec.cardTitle}`,
      `Restore the built-in default image for ${sideLabel} ${spec.cardTitle}?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Restore Default',
          style: 'destructive',
          onPress: async () => {
            setResettingHomeKey(spec.bannerType);
            try {
              await resetBanner.mutateAsync(spec.bannerType);
              await refetch();
              showStatus('success', `${sideLabel} ${spec.cardTitle} restored to default.`);
            } catch (err: unknown) {
              const msg = err instanceof Error ? err.message : 'Restore failed.';
              showStatus('error', msg);
              Alert.alert('Restore Failed', msg);
            } finally {
              setResettingHomeKey(null);
            }
          },
        },
      ],
    );
  };

  const currentBanner: PlatformBanner | undefined = banners[activeBannerKey];
  const isCustomImage = Boolean(currentBanner?.image_url);

  // ─── Image Picker & Upload (Default Fallback Banners) ───────────────────────
  const handlePickAndUploadImage = async () => {
    try {
      if (Platform.OS !== 'web') {
        const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (status !== 'granted') {
          Alert.alert('Permission Needed', 'Please allow gallery access to upload banner photos.');
          return;
        }
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: currentItemConfig.aspectRatio,
        quality: 0.88,
      });

      if (!result.canceled && result.assets && result.assets.length > 0) {
        const asset = result.assets[0];
        if (!isAllowedImageMimeOrUri(asset.mimeType, asset.uri)) {
          const msg = 'Unsupported file format. Please select a JPG, PNG, or WebP image.';
          showStatus('error', msg);
          Alert.alert('Invalid Image Format', msg);
          return;
        }

        const mime =
          asset.mimeType ||
          (asset.uri?.endsWith('.png')
            ? 'image/png'
            : asset.uri?.endsWith('.webp')
            ? 'image/webp'
            : 'image/jpeg');
        const ext = mime.includes('png') ? 'png' : mime.includes('webp') ? 'webp' : 'jpg';
        const fileName = `${activeBannerKey}_${Date.now()}.${ext}`;

        setIsUploading(true);
        try {
          await uploadBannerImage.mutateAsync({
            type: activeBannerKey,
            fileInput: {
              uri: asset.uri,
              name: fileName,
              type: mime,
            },
          });
          await refetch();
          showStatus('success', `${currentItemConfig.title} default banner updated.`);
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : 'Image upload failed.';
          showStatus('error', msg);
          Alert.alert('Upload Failed', msg);
        } finally {
          setIsUploading(false);
        }
      }
    } catch {
      Alert.alert('Error', 'Unable to open media picker.');
    }
  };

  // ─── Reset / Remove Banner Image ──────────────────────────────────────────
  const handleResetBanner = () => {
    Alert.alert(
      `Restore Default for ${currentItemConfig.title}`,
      `Remove the custom image and restore the built-in default for ${currentItemConfig.title}?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Restore Default',
          style: 'destructive',
          onPress: async () => {
            try {
              await resetBanner.mutateAsync(activeBannerKey);
              await refetch();
              showStatus('success', `${currentItemConfig.title} restored to default.`);
            } catch (err: unknown) {
              const msg = err instanceof Error ? err.message : 'Reset failed';
              showStatus('error', msg);
            }
          },
        },
      ],
    );
  };

  // ─── Preview Image Resolution ──────────────────────────────────────────────
  const previewImageSource: ImageSourcePropType | null = useMemo(() => {
    if (currentBanner?.image_url) {
      return { uri: resolveMediaUrl(currentBanner.image_url) };
    }
    return currentItemConfig.builtinFallback;
  }, [currentBanner?.image_url, currentItemConfig.builtinFallback]);

  // ─── Home Navigation Banner Card Renderer ─────────────────────────────────
  const renderHomeNavBannerManagerCard = (spec: HomeNavBannerSpec) => {
    const resolved = resolveHomeNavigationBanner(spec.bannerType, banners);
    const isCustom = resolved.isCustom;
    const isBusy =
      uploadingHomeKey === spec.bannerType || resettingHomeKey === spec.bannerType;

    return (
      <View
        key={spec.bannerType}
        style={[styles.homeNavCard, isWideScreen && styles.homeNavCardHalf]}
        testID={`admin-banner-card-${spec.bannerType}`}
      >
        {/* Header Row */}
        <View style={styles.homeNavCardHeader}>
          <View style={styles.homeNavCardTitleCol}>
            <AppText style={styles.homeNavCardTitle}>{spec.cardTitle}</AppText>
            <AppText style={styles.homeNavCardDest} numberOfLines={1}>
              {spec.destinationDesc}
            </AppText>
          </View>
          <View
            style={[
              styles.statusPill,
              isCustom ? styles.statusPillCustom : styles.statusPillDefault,
            ]}
          >
            <View
              style={[
                styles.statusDot,
                isCustom ? styles.statusDotCustom : styles.statusDotDefault,
              ]}
            />
            <AppText
              style={[
                styles.statusPillText,
                isCustom ? styles.statusPillTextCustom : styles.statusPillTextDefault,
              ]}
            >
              {isCustom ? 'Custom' : 'Default'}
            </AppText>
          </View>
        </View>

        {/* Live Preview in Compact Landscape Ratio (~2.08:1) */}
        <View style={styles.homeNavPreviewWrap}>
          <HomeNavigationBannerCard
            category={spec.previewCategory}
            title={spec.previewTitle}
            subtitle={spec.previewSubtitle}
            source={resolved.source}
            fallbackSource={resolved.fallbackSource}
            width="100%"
            aspectRatio={2.08}
          />
          {isBusy && (
            <View style={styles.uploadingOverlay}>
              <ActivityIndicator size="small" color="#FFFFFF" />
              <AppText style={styles.uploadingText}>
                {uploadingHomeKey === spec.bannerType ? 'Uploading...' : 'Restoring...'}
              </AppText>
            </View>
          )}
        </View>

        {/* Action Buttons */}
        <View style={styles.actionsRow}>
          <Pressable
            style={({ hovered, pressed }: any) => [
              styles.btnPrimary,
              hovered && styles.btnPrimaryHovered,
              pressed && styles.btnPressed,
              isBusy && styles.btnDisabled,
            ]}
            onPress={() => handleHomeBannerUpload(spec)}
            disabled={isBusy}
            accessibilityRole="button"
            accessibilityLabel={`${isCustom ? 'Replace' : 'Upload'} ${spec.application} ${spec.cardTitle}`}
          >
            <Upload size={14} color="#FFFFFF" strokeWidth={2.1} />
            <AppText style={styles.btnPrimaryText}>
              {isCustom ? 'Replace Image' : 'Upload Image'}
            </AppText>
          </Pressable>

          {isCustom && (
            <Pressable
              style={({ hovered, pressed }: any) => [
                styles.btnRestore,
                hovered && styles.btnRestoreHovered,
                pressed && styles.btnPressed,
                isBusy && styles.btnDisabled,
              ]}
              onPress={() => handleHomeBannerReset(spec)}
              disabled={isBusy}
              accessibilityRole="button"
              accessibilityLabel={`Restore default for ${spec.application} ${spec.cardTitle}`}
            >
              <RotateCcw size={13.5} color={Colors.status.error} strokeWidth={2} />
              <AppText style={styles.btnRestoreText}>Restore</AppText>
            </Pressable>
          )}
        </View>
      </View>
    );
  };

  return (
    <PlatformShell
      activeTab="banners"
      title="Home Navigation Banners"
      onRefresh={refetch}
      isRefreshing={isLoading}
      scrollable
    >
      <View style={styles.container}>
        {/* ── Status Message Alert ── */}
        {statusMessage && (
          <View
            style={[
              styles.statusBanner,
              statusMessage.type === 'success'
                ? styles.statusBannerSuccess
                : styles.statusBannerError,
            ]}
          >
            {statusMessage.type === 'success' ? (
              <CheckCircle2 size={15} color={Colors.brand.primary} />
            ) : (
              <AlertCircle size={15} color={Colors.status.error} />
            )}
            <AppText
              style={[
                styles.statusBannerText,
                statusMessage.type === 'success'
                  ? styles.statusTextSuccess
                  : styles.statusTextError,
              ]}
            >
              {statusMessage.text}
            </AppText>
          </View>
        )}

        {/* ── 1. Top Category Selector ── */}
        <View style={styles.categoryTabsOuter}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={[
              styles.categoryTabsTrack,
              isWideScreen && styles.categoryTabsTrackWide,
            ]}
            style={styles.categoryTabsScroll}
          >
            {[
              { key: 'home' as const, label: 'Home Banners', icon: Smartphone, testID: 'banners-tab-home' },
              { key: 'tournament' as const, label: 'Tournament Defaults', icon: Trophy, testID: 'banners-tab-tournament' },
              { key: 'activity' as const, label: 'Activity Defaults', icon: Calendar, testID: 'banners-tab-activity' },
            ].map((cat) => {
              const isSelected = activeCategory === cat.key;
              const IconComp = cat.icon;
              return (
                <Pressable
                  key={cat.key}
                  testID={cat.testID}
                  style={({ hovered, pressed }: any) => [
                    styles.categoryTab,
                    isWideScreen && styles.categoryTabWide,
                    isSelected && styles.categoryTabActive,
                    !isSelected && hovered && styles.categoryTabHovered,
                    pressed && styles.btnPressed,
                  ]}
                  onPress={() => setActiveCategory(cat.key)}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: isSelected }}
                  aria-selected={isSelected}
                  accessibilityLabel={cat.label}
                >
                  <IconComp
                    size={15}
                    color={isSelected ? Colors.brand.primaryDark : Colors.text.secondary}
                    strokeWidth={2}
                    style={{ flexShrink: 0 }}
                  />
                  <AppText
                    style={[
                      styles.categoryTabText,
                      isSelected && styles.categoryTabTextActive,
                    ]}
                  >
                    {cat.label}
                  </AppText>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>

        {activeCategory === 'home' ? (
          <View style={styles.homeNavRoot}>
            {/* ── Section 1: Player Side Banners ── */}
            <View style={styles.sectionCard}>
              <View style={styles.portalSectionHeader}>
                <View style={styles.portalSectionIconBox}>
                  <Users size={16} color={Colors.brand.primary} strokeWidth={2} />
                </View>
                <View style={styles.portalSectionTitleCol}>
                  <AppText style={styles.portalSectionTitle}>Player Side</AppText>
                  <AppText style={styles.portalSectionSubtitle}>
                    Navigation cards on Player Home · {HOME_BANNER_RECOMMENDED}
                  </AppText>
                </View>
              </View>

              <View style={[styles.homeNavGrid, isWideScreen && styles.homeNavGridWide]}>
                {PLAYER_HOME_NAV_BANNERS.map(renderHomeNavBannerManagerCard)}
              </View>
            </View>

            {/* ── Section 2: Club Side Banners ── */}
            <View style={styles.sectionCard}>
              <View style={styles.portalSectionHeader}>
                <View style={[styles.portalSectionIconBox, { backgroundColor: '#E7F1FC' }]}>
                  <Building2 size={16} color="#1D4ED8" strokeWidth={2} />
                </View>
                <View style={styles.portalSectionTitleCol}>
                  <AppText style={styles.portalSectionTitle}>Club Side</AppText>
                  <AppText style={styles.portalSectionSubtitle}>
                    Navigation cards on Club Home · {HOME_BANNER_RECOMMENDED}
                  </AppText>
                </View>
              </View>

              <View style={[styles.homeNavGrid, isWideScreen && styles.homeNavGridWide]}>
                {CLUB_HOME_NAV_BANNERS.map(renderHomeNavBannerManagerCard)}
              </View>
            </View>
          </View>
        ) : (
          <View style={styles.defaultsRoot}>
            {/* Concise context line explaining why these defaults exist */}
            <AppText style={styles.categoryHintText}>
              {activeCategory === 'tournament'
                ? 'Fallback images shown on tournament cards when clubs have not uploaded a custom banner.'
                : 'Fallback images shown on event, lesson, and league cards when no custom photo is set.'}
            </AppText>

            {/* ── 2. Sub-Pill Selector for Selected Default Category ── */}
            <ScrollView
              ref={subPillScrollRef}
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.subPillsScroll}
              style={styles.subPillsScrollWrapper}
            >
              {categoryItems.map((item) => {
                const isSelected = activeBannerKey === item.key;
                return (
                  <Pressable
                    key={item.key}
                    testID={`banner-subpill-${item.key}`}
                    style={({ hovered, pressed }: any) => [
                      styles.subPill,
                      isSelected && styles.subPillActive,
                      !isSelected && hovered && styles.subPillHovered,
                      pressed && styles.btnPressed,
                    ]}
                    onPress={() => setActiveBannerKey(item.key)}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: isSelected }}
                    aria-selected={isSelected}
                    accessibilityLabel={item.badgeLabel}
                  >
                    <AppText
                      style={[
                        styles.subPillText,
                        isSelected && styles.subPillTextActive,
                      ]}
                    >
                      {item.badgeLabel}
                    </AppText>
                  </Pressable>
                );
              })}
            </ScrollView>

            {/* ── 3. Clean Default Image Card (No overlay text/buttons) ── */}
            <View style={styles.sectionCard} testID="default-banner-card">
              <View style={styles.defaultHeaderRow}>
                <View style={styles.defaultHeaderLeft}>
                  <View style={styles.defaultHeaderIconWrap}>
                    <Eye size={16} color={Colors.brand.primary} strokeWidth={2} />
                  </View>
                  <View style={styles.defaultHeaderTextCol}>
                    <AppText style={styles.defaultCardTitle}>{currentItemConfig.title}</AppText>
                    <AppText style={styles.defaultCardDesc}>{currentItemConfig.description}</AppText>
                  </View>
                </View>

                <View
                  style={[
                    styles.statusPill,
                    isCustomImage ? styles.statusPillCustom : styles.statusPillDefault,
                  ]}
                >
                  <View
                    style={[
                      styles.statusDot,
                      isCustomImage ? styles.statusDotCustom : styles.statusDotDefault,
                    ]}
                  />
                  <AppText
                    style={[
                      styles.statusPillText,
                      isCustomImage ? styles.statusPillTextCustom : styles.statusPillTextDefault,
                    ]}
                  >
                    {isCustomImage ? 'Custom' : 'Built-in Default'}
                  </AppText>
                </View>
              </View>

              {/* Pure 16:9 Default Banner Image Preview (No overlay text or buttons) */}
              <View style={styles.imagePreviewWrapper} testID="default-banner-image-preview">
                {previewImageSource ? (
                  <Image
                    source={previewImageSource}
                    style={styles.previewImage}
                    resizeMode="cover"
                    accessibilityLabel={`${currentItemConfig.title} default banner preview`}
                  />
                ) : (
                  <View style={styles.previewEmptyFallback}>
                    <ImageIcon size={28} color={Colors.text.tertiary} />
                    <AppText style={styles.previewEmptyText}>No default image configured</AppText>
                  </View>
                )}

                {isUploading && (
                  <View style={styles.uploadingOverlay}>
                    <ActivityIndicator size="small" color="#FFFFFF" />
                    <AppText style={styles.uploadingText}>Uploading image...</AppText>
                  </View>
                )}
              </View>

              {/* Compact Spec & Active Source Meta Strip */}
              <View style={styles.metaStrip}>
                <AppText style={styles.metaStripSource}>
                  {isCustomImage ? 'Custom image active' : 'Built-in default active'}
                </AppText>
                <AppText style={styles.metaStripSpecs}>
                  {currentItemConfig.recommendedSize} · JPG, PNG, WebP
                </AppText>
              </View>

              {/* Action Buttons Row */}
              <View style={styles.actionsRow}>
                <Pressable
                  testID="default-banner-upload-btn"
                  style={({ hovered, pressed }: any) => [
                    styles.btnPrimary,
                    hovered && styles.btnPrimaryHovered,
                    pressed && styles.btnPressed,
                    isUploading && styles.btnDisabled,
                  ]}
                  onPress={handlePickAndUploadImage}
                  disabled={isUploading}
                  accessibilityRole="button"
                  accessibilityLabel={isCustomImage ? 'Replace Image' : 'Upload Image'}
                >
                  <Upload size={14} color="#FFFFFF" strokeWidth={2.1} />
                  <AppText style={styles.btnPrimaryText}>
                    {isCustomImage ? 'Replace Image' : 'Upload Image'}
                  </AppText>
                </Pressable>

                {isCustomImage && (
                  <Pressable
                    testID="default-banner-restore-btn"
                    style={({ hovered, pressed }: any) => [
                      styles.btnRestore,
                      hovered && styles.btnRestoreHovered,
                      pressed && styles.btnPressed,
                      isUploading && styles.btnDisabled,
                    ]}
                    onPress={handleResetBanner}
                    disabled={isUploading}
                    accessibilityRole="button"
                    accessibilityLabel="Restore Default"
                  >
                    <RotateCcw size={13.5} color={Colors.status.error} strokeWidth={2} />
                    <AppText style={styles.btnRestoreText}>Restore Default</AppText>
                  </Pressable>
                )}
              </View>
            </View>
          </View>
        )}
      </View>
    </PlatformShell>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingBottom: 72,
    width: '100%',
    maxWidth: 760,
    alignSelf: 'center',
    gap: 14,
  },
  homeNavRoot: {
    gap: 14,
  },
  defaultsRoot: {
    gap: 12,
  },
  categoryHintText: {
    fontSize: 13,
    color: Colors.text.secondary,
    lineHeight: 18,
    paddingHorizontal: 2,
  },

  // Status Alerts
  statusBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: Radius.lg,
    gap: 8,
    borderWidth: 1,
  },
  statusBannerSuccess: {
    backgroundColor: Colors.brand.primaryLight,
    borderColor: '#B8E5CC',
  },
  statusBannerError: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
  },
  statusBannerText: {
    fontSize: 13,
    fontWeight: '500',
    flex: 1,
  },
  statusTextSuccess: {
    color: Colors.brand.primaryDark,
  },
  statusTextError: {
    color: Colors.status.error,
  },

  // Top Category Tabs
  categoryTabsOuter: {
    backgroundColor: '#EEF3F0',
    borderRadius: 12,
    padding: 4,
    borderWidth: 1,
    borderColor: '#E2EAE6',
  },
  categoryTabsScroll: {
    flexGrow: 0,
  },
  categoryTabsTrack: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  categoryTabsTrackWide: {
    flex: 1,
    width: '100%',
  },
  categoryTab: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 9,
    gap: 6,
    minHeight: 38,
    flexShrink: 0,
    ...(Platform.OS === 'web' ? ({ cursor: 'pointer', userSelect: 'none' } as any) : {}),
  },
  categoryTabWide: {
    flex: 1,
  },
  categoryTabActive: {
    backgroundColor: Colors.surface.default,
    ...Shadows.sm,
    shadowOpacity: 0.06,
    shadowRadius: 4,
    elevation: 1,
  },
  categoryTabHovered: {
    backgroundColor: 'rgba(255, 255, 255, 0.55)',
  },
  categoryTabText: {
    fontSize: 13,
    fontWeight: '500',
    color: Colors.text.secondary,
  },
  categoryTabTextActive: {
    color: Colors.brand.primaryDark,
    fontWeight: '600',
  },

  // Shared Surface Card
  sectionCard: {
    backgroundColor: Colors.surface.default,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    borderRadius: Radius.xl,
    padding: 16,
    gap: 14,
    ...Shadows.sm,
    shadowOpacity: 0.035,
    shadowRadius: 8,
    elevation: 1,
  },
  portalSectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#EEF3F0',
  },
  portalSectionIconBox: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: Colors.brand.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  portalSectionTitleCol: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  portalSectionTitle: {
    fontSize: 15,
    fontWeight: '600',
    color: Colors.text.primary,
  },
  portalSectionSubtitle: {
    fontSize: 12,
    color: Colors.text.secondary,
  },
  homeNavGrid: {
    flexDirection: 'column',
    gap: 12,
  },
  homeNavGridWide: {
    flexDirection: 'row',
    alignItems: 'stretch',
  },
  homeNavCard: {
    backgroundColor: '#F8FAF9',
    borderWidth: 1,
    borderColor: '#E2EAE6',
    borderRadius: 14,
    padding: 12,
    gap: 10,
  },
  homeNavCardHalf: {
    flex: 1,
    minWidth: 0,
  },
  homeNavCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  homeNavCardTitleCol: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  homeNavCardTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: Colors.text.primary,
  },
  homeNavCardDest: {
    fontSize: 12,
    color: Colors.text.secondary,
  },
  homeNavPreviewWrap: {
    width: '100%',
    borderRadius: 16,
    overflow: 'hidden',
    position: 'relative',
  },

  // Sub-Pills Scroll
  subPillsScrollWrapper: {
    flexGrow: 0,
  },
  subPillsScroll: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 2,
  },
  subPill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 7,
    paddingHorizontal: 14,
    borderRadius: Radius.full,
    backgroundColor: Colors.surface.default,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    minHeight: 36,
    flexShrink: 0,
    ...(Platform.OS === 'web' ? ({ cursor: 'pointer', userSelect: 'none' } as any) : {}),
  },
  subPillHovered: {
    backgroundColor: Colors.surface.elevated,
    borderColor: '#9FB9B2',
  },
  subPillActive: {
    backgroundColor: Colors.brand.primaryLight,
    borderColor: Colors.brand.primary,
    borderWidth: 1.5,
  },
  subPillText: {
    fontSize: 13,
    fontWeight: '400',
    color: Colors.text.secondary,
  },
  subPillTextActive: {
    color: Colors.brand.primaryDark,
    fontWeight: '600',
  },

  // Default Card Header & Status Pill
  defaultHeaderRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
    flexWrap: 'wrap',
  },
  defaultHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    flex: 1,
    minWidth: 200,
  },
  defaultHeaderIconWrap: {
    width: 32,
    height: 32,
    borderRadius: 9,
    backgroundColor: Colors.brand.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    marginTop: 1,
  },
  defaultHeaderTextCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  defaultCardTitle: {
    fontSize: 15.5,
    fontWeight: '600',
    color: Colors.text.primary,
    lineHeight: 20,
  },
  defaultCardDesc: {
    fontSize: 12.5,
    color: Colors.text.secondary,
    lineHeight: 17,
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: Radius.full,
    gap: 5,
    borderWidth: 1,
    alignSelf: 'flex-start',
  },
  statusPillCustom: {
    backgroundColor: Colors.brand.primaryLight,
    borderColor: '#B8E5CC',
  },
  statusPillDefault: {
    backgroundColor: '#F3F7F5',
    borderColor: '#DCE6E1',
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  statusDotCustom: {
    backgroundColor: Colors.brand.primary,
  },
  statusDotDefault: {
    backgroundColor: '#6E8580',
  },
  statusPillText: {
    fontSize: 11,
    fontWeight: '600',
  },
  statusPillTextCustom: {
    color: Colors.brand.primaryDark,
  },
  statusPillTextDefault: {
    color: Colors.text.secondary,
  },

  // Clean 16:9 Image Preview
  imagePreviewWrapper: {
    width: '100%',
    aspectRatio: 16 / 9,
    borderRadius: 12,
    overflow: 'hidden',
    backgroundColor: '#EEF3F0',
    borderWidth: 1,
    borderColor: '#E2EAE6',
    position: 'relative',
  },
  previewImage: {
    width: '100%',
    height: '100%',
  },
  previewEmptyFallback: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  previewEmptyText: {
    fontSize: 12.5,
    color: Colors.text.tertiary,
  },
  uploadingOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(19, 52, 46, 0.65)',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  uploadingText: {
    fontSize: 12.5,
    color: '#FFFFFF',
    fontWeight: '600',
  },

  // Inline Meta Strip
  metaStrip: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
    backgroundColor: '#F8FAF9',
    borderWidth: 1,
    borderColor: '#E7EEEA',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  metaStripSource: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.text.primary,
  },
  metaStripSpecs: {
    fontSize: 11.5,
    color: Colors.text.secondary,
  },

  // Action Buttons
  actionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  btnPrimary: {
    flex: 1,
    minWidth: 136,
    minHeight: 40,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.brand.primary,
    paddingVertical: 9,
    paddingHorizontal: 14,
    borderRadius: 10,
    gap: 6,
    ...(Platform.OS === 'web' ? ({ cursor: 'pointer', userSelect: 'none' } as any) : {}),
  },
  btnPrimaryHovered: {
    backgroundColor: Colors.brand.primaryDark,
  },
  btnPrimaryText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '600',
  },
  btnRestore: {
    minHeight: 40,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    paddingVertical: 9,
    paddingHorizontal: 14,
    borderRadius: 10,
    gap: 6,
    ...(Platform.OS === 'web' ? ({ cursor: 'pointer', userSelect: 'none' } as any) : {}),
  },
  btnRestoreHovered: {
    backgroundColor: '#FEE2E2',
  },
  btnRestoreText: {
    fontSize: 13,
    fontWeight: '600',
    color: Colors.status.error,
  },
  btnPressed: {
    opacity: 0.84,
  },
  btnDisabled: {
    opacity: 0.55,
  },
});
