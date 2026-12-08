/**
 * HomeNavigationBanners
 *
 * Permanent, horizontally scrollable Tournament & League navigation banners
 * rendered on both Player Side Home and Club Side Home directly below any
 * eligible promotional advertisements (or immediately below the welcome header
 * when no ads are present).
 *
 * Design & Behaviour:
 * - Always renders exactly 2 compact landscape cards: Tournaments, then Leagues
 * - Entire card is clickable (zero embedded CTA buttons)
 * - Image-first layout with subtle directional scrim for crisp readability
 * - On narrow mobile screens (< 640px), cards are ~84% width so the second card
 *   peeks into view, clearly signalling horizontal scroll without page overflow
 * - Independently resolves Player Side and Club Side images from Platform Admin
 *   configuration with resilient built-in fallback assets (never broken images)
 */

import React, { useEffect, useState } from 'react';
import {
  Image,
  ImageSourcePropType,
  LayoutChangeEvent,
  Platform,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';

import { AppText } from './AppText';
import { usePlatformBanners } from '@/hooks';
import {
  type HomeNavigationBannerType,
  resolveHomeNavigationBanner,
} from '@/utils';

export interface HomeNavigationBannerCardProps {
  category: string;
  title: string;
  subtitle: string;
  source: ImageSourcePropType;
  fallbackSource: ImageSourcePropType;
  width?: number | string;
  height?: number;
  aspectRatio?: number;
  isNarrow?: boolean;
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
  onPress,
  disabled = false,
  testID,
}: HomeNavigationBannerCardProps) {
  const [imgFailed, setImgFailed] = useState(false);

  const sourceKey =
    typeof source === 'object' && source !== null && 'uri' in source
      ? (source as { uri?: string }).uri
      : String(source);

  useEffect(() => {
    setImgFailed(false);
  }, [sourceKey]);

  const activeSource = imgFailed ? fallbackSource : source;

  const CardWrapper: React.ComponentType<any> = onPress ? TouchableOpacity : View;
  const wrapperProps = onPress
    ? {
        activeOpacity: 0.88,
        disabled,
        onPress,
        accessibilityRole: 'button',
        accessibilityLabel: `${title} — ${subtitle}`,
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
      <Image
        source={activeSource}
        style={styles.cardImage}
        resizeMode="cover"
        onError={() => {
          if (!imgFailed) {
            setImgFailed(true);
          }
        }}
        accessibilityLabel={`${title} banner`}
      />

      {/* Subtle directional gradient scrim for crisp text contrast */}
      {Platform.OS === 'web' ? (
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
      )}

      {/* Clean category + title + concise caption (zero CTA buttons) */}
      <View style={[styles.cardContent, isNarrow && styles.cardContentNarrow]}>
        <AppText style={styles.categoryEyebrow} numberOfLines={1}>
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
          <AppText
            style={[styles.cardSubtitle, isNarrow && styles.cardSubtitleNarrow]}
            numberOfLines={2}
            ellipsizeMode="tail"
          >
            {subtitle}
          </AppText>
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
  horizontalInset?: number;
}

export function HomeNavigationBanners({
  portal,
  horizontalInset = 16,
}: HomeNavigationBannersProps) {
  const router = useRouter();
  const { width: windowWidth } = useWindowDimensions();
  const [measuredWidth, setMeasuredWidth] = useState<number>(0);
  const { banners: platformBanners } = usePlatformBanners();

  const containerWidth =
    measuredWidth > 0 ? measuredWidth : Math.max(windowWidth - horizontalInset * 2, 288);

  const isNarrow = windowWidth < 360;
  const cardGap = isNarrow ? 10 : 12;

  const cardWidth =
    containerWidth < 640
      ? Math.round(containerWidth * 0.84)
      : Math.min(Math.floor((containerWidth - cardGap) / 2), 480);

  const cardHeight =
    containerWidth < 640
      ? Math.round(Math.min(Math.max(cardWidth * 0.48, 132), 164))
      : Math.round(Math.min(Math.max(cardWidth * 0.44, 152), 188));

  const items = portal === 'club' ? CLUB_NAV_BANNERS : PLAYER_NAV_BANNERS;

  const handleLayout = (event: LayoutChangeEvent) => {
    const nextWidth = Math.round(event.nativeEvent.layout.width);
    if (nextWidth > 0 && Math.abs(nextWidth - measuredWidth) > 1) {
      setMeasuredWidth(nextWidth);
    }
  };

  return (
    <View style={styles.root} onLayout={handleLayout} testID={`home-nav-banners-${portal}`}>
      <View
        style={[
          styles.bleedWrapper,
          { marginHorizontal: -horizontalInset },
        ]}
      >
        <ScrollView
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
          {items.map((item) => {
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
  );
}

const styles = StyleSheet.create({
  root: {
    width: '100%',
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
});
