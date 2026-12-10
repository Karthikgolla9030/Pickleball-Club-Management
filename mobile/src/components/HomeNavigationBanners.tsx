/**
 * HomeNavigationBanners
 *
 * Unified horizontal swipeable carousel rendered on both Player Side Home
 * and Club Side Home. Combines eligible promotional advertisements (if any)
 * followed immediately by the permanent Tournament and League navigation banners
 * in a single horizontal scrollable row with identical card dimensions and visual
 * treatment.
 */

import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  ImageSourcePropType,
  LayoutChangeEvent,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  TouchableWithoutFeedback,
  useWindowDimensions,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { AlertCircle } from 'lucide-react-native';

import { AppText } from './AppText';
import { AppUpdateBanner } from './AppUpdateBanner';
import type { HomePromoAdItem } from './HomePromoAdsCarousel';
import { usePlatformBanners } from '@/hooks';
import {
  type HomeNavigationBannerType,
  resolveAndNavigatePromoAd,
  resolveHomeNavigationBanner,
  resolveMediaUrl,
} from '@/utils';

export interface HomeNavigationBannerCardProps {
  category: string;
  title: string;
  subtitle?: string;
  source?: ImageSourcePropType;
  fallbackSource?: ImageSourcePropType;
  width?: number | string;
  height?: number;
  aspectRatio?: number;
  isNarrow?: boolean;
  isLoading?: boolean;
  onPress?: () => void;
  disabled?: boolean;
  testID?: string;
}

export function HomeNavigationBannerCard({
  category,
  title,
  subtitle,
  source,
  fallbackSource,
  width,
  height,
  aspectRatio,
  isNarrow = false,
  isLoading = false,
  onPress,
  disabled = false,
  testID,
}: HomeNavigationBannerCardProps) {
  const [imgFailed, setImgFailed] = useState(false);

  const sourceKey =
    typeof source === 'object' && source !== null && 'uri' in source
      ? (source as { uri?: string }).uri
      : source !== undefined
      ? String(source)
      : 'none';

  useEffect(() => {
    setImgFailed(false);
  }, [sourceKey]);

  const activeSource = imgFailed ? fallbackSource : source;
  const showImage = Boolean(activeSource);

  const CardWrapper: React.ComponentType<any> = onPress ? TouchableOpacity : View;
  const wrapperProps = onPress
    ? {
        activeOpacity: 0.88,
        disabled,
        onPress,
        accessibilityRole: 'button',
        accessibilityLabel: subtitle ? `${title} — ${subtitle}` : title,
      }
    : {};

  return (
    <CardWrapper
      {...wrapperProps}
      testID={testID}
      style={[
        styles.card,
        width !== undefined ? { width } : null,
        height !== undefined ? { height } : null,
        aspectRatio !== undefined ? { aspectRatio } : null,
      ]}
    >
      {showImage ? (
        <Image
          source={activeSource!}
          style={styles.cardImage}
          resizeMode="cover"
          onError={() => {
            if (!imgFailed) {
              setImgFailed(true);
            }
          }}
          accessibilityLabel={`${title} banner`}
        />
      ) : (
        <View style={StyleSheet.absoluteFill} pointerEvents="none">
          <View style={styles.decorOrbLarge} />
          <View style={styles.decorOrbSmall} />
        </View>
      )}

      {/* Subtle directional gradient scrim for crisp text contrast */}
      {showImage &&
        (Platform.OS === 'web' ? (
          <View
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFill,
              {
                backgroundImage:
                  'linear-gradient(96deg, rgba(6, 30, 24, 0.88) 0%, rgba(10, 44, 35, 0.62) 48%, rgba(10, 44, 35, 0.10) 100%)',
              } as any,
            ]}
          />
        ) : (
          <View style={StyleSheet.absoluteFill} pointerEvents="none">
            <View style={styles.nativeScrimLeft} />
            <View style={styles.nativeScrimMid} />
          </View>
        ))}

      {isLoading && (
        <View style={styles.resolvingBadge}>
          <ActivityIndicator size="small" color="#A7F3D0" />
        </View>
      )}

      {/* Clean category + title + concise caption (zero CTA buttons) */}
      <View style={[styles.cardContent, isNarrow && styles.cardContentNarrow]}>
        <AppText style={styles.categoryEyebrow} numberOfLines={1} ellipsizeMode="tail">
          {category}
        </AppText>

        <View style={styles.textBlock}>
          <AppText
            style={[styles.cardTitle, isNarrow && styles.cardTitleNarrow]}
            numberOfLines={1}
            ellipsizeMode="tail"
          >
            {title}
          </AppText>
          {Boolean(subtitle) && (
            <AppText
              style={[styles.cardSubtitle, isNarrow && styles.cardSubtitleNarrow]}
              numberOfLines={2}
              ellipsizeMode="tail"
            >
              {subtitle}
            </AppText>
          )}
        </View>
      </View>
    </CardWrapper>
  );
}

interface NavBannerItemSpec {
  key: 'tournament' | 'league';
  bannerType: HomeNavigationBannerType;
  category: string;
  title: string;
  subtitle: string;
  route: string;
}

const PLAYER_NAV_BANNERS: NavBannerItemSpec[] = [
  {
    key: 'tournament',
    bannerType: 'player_home_tournament',
    category: 'COMPETITIONS',
    title: 'Tournaments',
    subtitle: 'Explore brackets, pools & register',
    route: '/player/tournaments',
  },
  {
    key: 'league',
    bannerType: 'player_home_league',
    category: 'SEASON PLAY',
    title: 'Leagues',
    subtitle: 'Join weekly seasons & standings',
    route: '/player/leagues',
  },
];

const CLUB_NAV_BANNERS: NavBannerItemSpec[] = [
  {
    key: 'tournament',
    bannerType: 'club_home_tournament',
    category: 'COMPETITIONS',
    title: 'Tournaments',
    subtitle: 'Manage brackets, pools & schedules',
    route: '/club-portal/tournaments',
  },
  {
    key: 'league',
    bannerType: 'club_home_league',
    category: 'SEASON PLAY',
    title: 'Leagues',
    subtitle: 'Manage seasons, teams & standings',
    route: '/club-portal/leagues',
  },
];

export interface HomeNavigationBannersProps {
  portal: 'player' | 'club';
  ads?: HomePromoAdItem[];
  onPressAd?: (ad: HomePromoAdItem) => Promise<void> | void;
  isTournamentDirector?: boolean;
  resetKey?: string | number | null;
  showClubAttribution?: boolean;
  horizontalInset?: number;
  cardWidthRatio?: number;
}

export function HomeNavigationBanners({
  portal,
  ads = [],
  onPressAd,
  isTournamentDirector = false,
  resetKey,
  showClubAttribution = false,
  horizontalInset = 16,
  cardWidthRatio = 0.88,
}: HomeNavigationBannersProps) {
  const router = useRouter();
  const { width: windowWidth } = useWindowDimensions();
  const [measuredWidth, setMeasuredWidth] = useState<number>(0);
  const [resolvingAdId, setResolvingAdId] = useState<string | null>(null);
  const [unavailableMessage, setUnavailableMessage] = useState<string | null>(null);
  const scrollRef = useRef<ScrollView>(null);
  const { banners: platformBanners } = usePlatformBanners();

  const containerWidth =
    measuredWidth > 0 ? measuredWidth : Math.max(windowWidth - horizontalInset * 2, 288);

  const isNarrow = windowWidth < 360;
  const cardGap = isNarrow ? 10 : 12;

  const cardWidth =
    containerWidth < 640
      ? Math.round(containerWidth * cardWidthRatio)
      : Math.min(Math.floor((containerWidth - cardGap) / 2), 496);

  const heightBaseWidth =
    containerWidth < 640 ? Math.round(containerWidth * 0.88) : cardWidth;

  const cardHeight =
    containerWidth < 640
      ? Math.round(Math.min(Math.max(heightBaseWidth * 0.46, 134), 164))
      : Math.round(Math.min(Math.max(cardWidth * 0.43, 152), 188));

  const navItems = portal === 'club' ? CLUB_NAV_BANNERS : PLAYER_NAV_BANNERS;

  useEffect(() => {
    scrollRef.current?.scrollTo({ x: 0, animated: false });
  }, [resetKey, ads.length]);

  const handleLayout = (event: LayoutChangeEvent) => {
    const nextWidth = Math.round(event.nativeEvent.layout.width);
    if (nextWidth > 0 && Math.abs(nextWidth - measuredWidth) > 1) {
      setMeasuredWidth(nextWidth);
    }
  };

  const handleAdPress = async (ad: HomePromoAdItem) => {
    if (resolvingAdId) return;
    if (onPressAd) {
      await onPressAd(ad);
      return;
    }

    setResolvingAdId(ad.id);
    try {
      const outcome = await resolveAndNavigatePromoAd({
        adId: ad.id,
        portal,
        router,
        isTournamentDirector,
      });
      if (!outcome.navigated && outcome.unavailableReason) {
        setUnavailableMessage(outcome.unavailableReason);
      }
    } finally {
      setResolvingAdId(null);
    }
  };

  return (
    <View style={styles.root} onLayout={handleLayout} testID={`home-nav-banners-${portal}`}>
      <View style={styles.sectionStack}>
        <AppUpdateBanner />

        <View
          style={[
            styles.bleedWrapper,
            { marginHorizontal: -horizontalInset },
          ]}
        >
          <ScrollView
            ref={scrollRef}
            horizontal
            nestedScrollEnabled
            showsHorizontalScrollIndicator={false}
            decelerationRate="fast"
            snapToInterval={cardWidth + cardGap}
            snapToAlignment="start"
            scrollEventThrottle={16}
            contentContainerStyle={{
              paddingHorizontal: horizontalInset,
              gap: cardGap,
            }}
          >
            {ads.map((ad, index) => {
              const resolvedImageUrl = resolveMediaUrl(ad.image_url);
              const tagLabel = (ad.tag || '').trim().toUpperCase();
              const clubLabel = showClubAttribution ? (ad.club_name || '').trim().toUpperCase() : '';
              const category =
                clubLabel && tagLabel
                  ? `${clubLabel} · ${tagLabel}`
                  : tagLabel || clubLabel || 'PROMOTION';
              const rawTitle = (ad.title || ad.destination_title || 'Featured Promotion').trim();
              const rawSubtitle = (ad.subtitle || '').trim();
              const subtitle =
                rawSubtitle.length > 0 && rawSubtitle.toLowerCase() !== rawTitle.toLowerCase()
                  ? rawSubtitle
                  : undefined;

              return (
                <HomeNavigationBannerCard
                  key={ad.id || `promo-${index}`}
                  category={category}
                  title={rawTitle}
                  subtitle={subtitle}
                  source={resolvedImageUrl ? { uri: resolvedImageUrl } : undefined}
                  width={cardWidth}
                  height={cardHeight}
                  isNarrow={isNarrow}
                  isLoading={resolvingAdId === ad.id}
                  disabled={Boolean(resolvingAdId)}
                  onPress={() => handleAdPress(ad)}
                  testID={`promo-banner-${portal}-${index}`}
                />
              );
            })}

            {navItems.map((item) => {
              const resolved = resolveHomeNavigationBanner(item.bannerType, platformBanners);
              return (
                <HomeNavigationBannerCard
                  key={item.bannerType}
                  category={item.category}
                  title={item.title}
                  subtitle={item.subtitle}
                  source={resolved.source}
                  fallbackSource={resolved.fallbackSource}
                  width={cardWidth}
                  height={cardHeight}
                  isNarrow={isNarrow}
                  onPress={() => router.push(item.route as any)}
                  testID={`nav-banner-${portal}-${item.key}`}
                />
              );
            })}
          </ScrollView>
        </View>
      </View>

      {/* Cross-platform modal when promoted destination is unavailable/removed */}
      <Modal
        visible={Boolean(unavailableMessage)}
        transparent
        animationType="fade"
        onRequestClose={() => setUnavailableMessage(null)}
      >
        <TouchableWithoutFeedback onPress={() => setUnavailableMessage(null)}>
          <View style={styles.alertOverlay}>
            <TouchableWithoutFeedback>
              <View style={styles.alertCard}>
                <View style={styles.alertIconBox}>
                  <AlertCircle size={22} color="#B45309" />
                </View>
                <AppText style={styles.alertTitle}>Promotion Unavailable</AppText>
                <AppText style={styles.alertBody}>{unavailableMessage}</AppText>
                <TouchableOpacity
                  style={styles.alertDismissBtn}
                  onPress={() => setUnavailableMessage(null)}
                  activeOpacity={0.85}
                >
                  <AppText style={styles.alertDismissText}>OK</AppText>
                </TouchableOpacity>
              </View>
            </TouchableWithoutFeedback>
          </View>
        </TouchableWithoutFeedback>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    width: '100%',
  },
  sectionStack: {
    width: '100%',
    gap: 12,
  },
  bleedWrapper: {
    overflow: 'hidden',
  },
  card: {
    borderRadius: 20,
    overflow: 'hidden',
    position: 'relative',
    backgroundColor: '#0E3128',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.14)',
    justifyContent: 'flex-end',
    shadowColor: '#102F2B',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.1,
    shadowRadius: 8,
    elevation: 3,
  },
  cardImage: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    width: '100%',
    height: '100%',
  },
  decorOrbLarge: {
    position: 'absolute',
    right: -28,
    top: -32,
    width: 150,
    height: 150,
    borderRadius: 75,
    backgroundColor: 'rgba(167, 243, 208, 0.10)',
  },
  decorOrbSmall: {
    position: 'absolute',
    right: 36,
    bottom: -44,
    width: 110,
    height: 110,
    borderRadius: 55,
    backgroundColor: 'rgba(167, 243, 208, 0.08)',
  },
  nativeScrimLeft: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    width: '58%',
    backgroundColor: 'rgba(6, 30, 24, 0.80)',
  },
  nativeScrimMid: {
    position: 'absolute',
    left: '58%',
    top: 0,
    bottom: 0,
    width: '24%',
    backgroundColor: 'rgba(10, 44, 35, 0.38)',
  },
  resolvingBadge: {
    position: 'absolute',
    top: 12,
    right: 12,
    zIndex: 5,
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: 'rgba(0, 0, 0, 0.25)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardContent: {
    flex: 1,
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingVertical: 15,
    zIndex: 2,
    maxWidth: '82%',
  },
  cardContentNarrow: {
    paddingHorizontal: 14,
    paddingVertical: 13,
    maxWidth: '86%',
  },
  categoryEyebrow: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1,
    color: '#A7F3D0',
    textTransform: 'uppercase',
  },
  textBlock: {
    gap: 3,
  },
  cardTitle: {
    fontSize: 19,
    fontWeight: '800',
    lineHeight: 23,
    letterSpacing: -0.3,
    color: '#FFFFFF',
  },
  cardTitleNarrow: {
    fontSize: 17,
    lineHeight: 21,
  },
  cardSubtitle: {
    fontSize: 12.5,
    fontWeight: '500',
    lineHeight: 16.5,
    color: 'rgba(232, 245, 238, 0.92)',
  },
  cardSubtitleNarrow: {
    fontSize: 11.5,
    lineHeight: 15,
  },
  alertOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.45)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  alertCard: {
    width: '100%',
    maxWidth: 340,
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 20,
    alignItems: 'center',
    gap: 10,
  },
  alertIconBox: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#FEF3C7',
    alignItems: 'center',
    justifyContent: 'center',
  },
  alertTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#102F2B',
    textAlign: 'center',
  },
  alertBody: {
    fontSize: 13.5,
    color: '#526660',
    textAlign: 'center',
    lineHeight: 19,
  },
  alertDismissBtn: {
    marginTop: 4,
    width: '100%',
    backgroundColor: '#176B57',
    borderRadius: 12,
    paddingVertical: 11,
    alignItems: 'center',
  },
  alertDismissText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
});
