/**
 * HomePromoAdsCarousel
 *
 * Shared landscape promotional advertisement carousel used on both
 * Club Side Home and Player Side Home.
 *
 * Features:
 * - Landscape wide cards with rounded 20px corners
 * - High-contrast text + optional CTA cleanly integrated over promotional imagery
 * - Coordinated green-system color variety across slides (deep forest, emerald, cream, soft mint)
 * - Partial peek of the next slide when multiple ads exist; clean single card without dots when 1 ad exists
 * - Returns null gracefully when zero ads exist (no empty placeholder gap)
 */

import React, { useEffect, useRef, useState } from 'react';
import {
  Image,
  LayoutChangeEvent,
  NativeScrollEvent,
  NativeSyntheticEvent,
  Platform,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { ArrowRight, MapPin } from 'lucide-react-native';

import { AppText } from './AppText';
import { AppUpdateBanner } from './AppUpdateBanner';
import { useAppUpdate } from '@/hooks';
import { resolveMediaUrl } from '@/utils';

export interface HomePromoAdItem {
  id: string;
  title?: string | null;
  subtitle?: string | null;
  tag?: string | null;
  image_url?: string | null;
  cta_text?: string | null;
  cta_route?: string | null;
  club_id?: string | null;
  club_name?: string | null;
}

interface HomePromoAdsCarouselProps {
  ads: HomePromoAdItem[];
  onPressAd: (ad: HomePromoAdItem) => void;
  resetKey?: string | number | null;
  showClubAttribution?: boolean;
  horizontalInset?: number;
}

interface PromoPalette {
  surfaceBg: string;
  scrimWeb: string;
  scrimNativeLeft: string;
  scrimNativeMid: string;
  badgeBg: string;
  badgeBorder: string;
  badgeText: string;
  titleColor: string;
  subtitleColor: string;
  ctaBg: string;
  ctaText: string;
  decorColor: string;
  borderColor: string;
}

const PROMO_PALETTES: PromoPalette[] = [
  {
    // 1. Deep Forest Green + Soft Mint CTA
    surfaceBg: '#103229',
    scrimWeb:
      'linear-gradient(96deg, rgba(11, 38, 31, 0.92) 0%, rgba(16, 50, 41, 0.72) 52%, rgba(16, 50, 41, 0.16) 100%)',
    scrimNativeLeft: 'rgba(11, 38, 31, 0.88)',
    scrimNativeMid: 'rgba(16, 50, 41, 0.45)',
    badgeBg: 'rgba(167, 243, 208, 0.16)',
    badgeBorder: 'rgba(167, 243, 208, 0.34)',
    badgeText: '#A7F3D0',
    titleColor: '#FFFFFF',
    subtitleColor: 'rgba(232, 245, 238, 0.90)',
    ctaBg: '#A7F3D0',
    ctaText: '#0B2E24',
    decorColor: 'rgba(167, 243, 208, 0.12)',
    borderColor: 'rgba(255, 255, 255, 0.10)',
  },
  {
    // 2. Fresh Emerald + Crisp White CTA
    surfaceBg: '#176B57',
    scrimWeb:
      'linear-gradient(96deg, rgba(16, 78, 63, 0.92) 0%, rgba(23, 107, 87, 0.70) 52%, rgba(23, 107, 87, 0.14) 100%)',
    scrimNativeLeft: 'rgba(16, 78, 63, 0.88)',
    scrimNativeMid: 'rgba(23, 107, 87, 0.44)',
    badgeBg: 'rgba(255, 255, 255, 0.18)',
    badgeBorder: 'rgba(255, 255, 255, 0.32)',
    badgeText: '#F4F9F6',
    titleColor: '#FFFFFF',
    subtitleColor: 'rgba(236, 253, 245, 0.92)',
    ctaBg: '#FFFFFF',
    ctaText: '#124E3F',
    decorColor: 'rgba(255, 255, 255, 0.12)',
    borderColor: 'rgba(255, 255, 255, 0.12)',
  },
  {
    // 3. Warm Cream + Deep Forest CTA
    surfaceBg: '#F1EEE4',
    scrimWeb:
      'linear-gradient(96deg, rgba(243, 240, 230, 0.96) 0%, rgba(243, 240, 230, 0.80) 52%, rgba(243, 240, 230, 0.16) 100%)',
    scrimNativeLeft: 'rgba(243, 240, 230, 0.93)',
    scrimNativeMid: 'rgba(243, 240, 230, 0.52)',
    badgeBg: '#E1EFE6',
    badgeBorder: '#C3DEC9',
    badgeText: '#176B57',
    titleColor: '#102F2B',
    subtitleColor: '#425B55',
    ctaBg: '#176B57',
    ctaText: '#FFFFFF',
    decorColor: 'rgba(23, 107, 87, 0.08)',
    borderColor: '#E1DDD0',
  },
  {
    // 4. Soft Mint + Deep Pine CTA
    surfaceBg: '#DCF0E5',
    scrimWeb:
      'linear-gradient(96deg, rgba(220, 240, 229, 0.96) 0%, rgba(220, 240, 229, 0.78) 52%, rgba(220, 240, 229, 0.15) 100%)',
    scrimNativeLeft: 'rgba(220, 240, 229, 0.92)',
    scrimNativeMid: 'rgba(220, 240, 229, 0.50)',
    badgeBg: '#FFFFFF',
    badgeBorder: '#BEE1CE',
    badgeText: '#15614E',
    titleColor: '#0E2B26',
    subtitleColor: '#37534C',
    ctaBg: '#103A2F',
    ctaText: '#FFFFFF',
    decorColor: 'rgba(16, 58, 47, 0.08)',
    borderColor: '#C4E4D3',
  },
];

interface PromoCardViewProps {
  ad: HomePromoAdItem;
  palette: PromoPalette;
  cardWidth: number;
  cardHeight: number;
  isNarrow: boolean;
  showClubAttribution: boolean;
  onPress: () => void;
}

function PromoCardView({
  ad,
  palette,
  cardWidth,
  cardHeight,
  isNarrow,
  showClubAttribution,
  onPress,
}: PromoCardViewProps) {
  const [imageFailed, setImageFailed] = useState(false);
  const resolvedImageUrl = resolveMediaUrl(ad.image_url);
  const showImage = Boolean(resolvedImageUrl && !imageFailed);

  const rawTitle = (ad.title || '').trim();
  const rawSubtitle = (ad.subtitle || '').trim();
  const hasDistinctSubtitle =
    rawSubtitle.length > 0 && rawSubtitle.toLowerCase() !== rawTitle.toLowerCase();

  const ctaLabel = (ad.cta_text || '').trim() || (ad.cta_route ? 'Explore Now' : '');
  const tagLabel = (ad.tag || '').trim().toUpperCase();
  const clubLabel = showClubAttribution ? (ad.club_name || '').trim() : '';

  return (
    <TouchableOpacity
      activeOpacity={0.9}
      onPress={onPress}
      style={[
        styles.card,
        {
          width: cardWidth,
          height: cardHeight,
          backgroundColor: palette.surfaceBg,
          borderColor: palette.borderColor,
        },
      ]}
      accessibilityRole="button"
      accessibilityLabel={rawTitle || 'Promotional Advertisement'}
    >
      {/* Background promotional photography */}
      {showImage ? (
        <Image
          source={{ uri: resolvedImageUrl! }}
          style={styles.cardImage}
          resizeMode="cover"
          onError={() => setImageFailed(true)}
        />
      ) : (
        <View style={StyleSheet.absoluteFill} pointerEvents="none">
          <View
            style={[
              styles.decorOrbLarge,
              { backgroundColor: palette.decorColor },
            ]}
          />
          <View
            style={[
              styles.decorOrbSmall,
              { backgroundColor: palette.decorColor },
            ]}
          />
        </View>
      )}

      {/* High-contrast directional gradient scrim */}
      {showImage &&
        (Platform.OS === 'web' ? (
          <View
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFill,
              { backgroundImage: palette.scrimWeb } as any,
            ]}
          />
        ) : (
          <View style={StyleSheet.absoluteFill} pointerEvents="none">
            <View
              style={[
                styles.nativeScrimLeft,
                { backgroundColor: palette.scrimNativeLeft },
              ]}
            />
            <View
              style={[
                styles.nativeScrimMid,
                { backgroundColor: palette.scrimNativeMid },
              ]}
            />
          </View>
        ))}

      {/* Card foreground text + CTA */}
      <View
        style={[
          styles.cardContent,
          isNarrow && styles.cardContentNarrow,
          { maxWidth: showImage ? (isNarrow ? '76%' : '70%') : '92%' },
        ]}
      >
        {/* Top Tag or Club Pill */}
        {(clubLabel.length > 0 || tagLabel.length > 0) && (
          <View
            style={[
              styles.topBadgePill,
              {
                backgroundColor: palette.badgeBg,
                borderColor: palette.badgeBorder,
              },
            ]}
          >
            {clubLabel.length > 0 && (
              <MapPin size={10} color={palette.badgeText} strokeWidth={2.3} />
            )}
            <AppText
              style={[styles.topBadgeText, { color: palette.badgeText }]}
              numberOfLines={1}
              ellipsizeMode="tail"
            >
              {clubLabel.length > 0 ? clubLabel : tagLabel}
            </AppText>
          </View>
        )}

        {/* Headline & Optional Subtitle */}
        <View style={styles.textBlock}>
          {rawTitle.length > 0 && (
            <AppText
              style={[
                styles.cardTitle,
                isNarrow && styles.cardTitleNarrow,
                { color: palette.titleColor },
              ]}
              numberOfLines={2}
              ellipsizeMode="tail"
            >
              {rawTitle}
            </AppText>
          )}
          {hasDistinctSubtitle && (
            <AppText
              style={[
                styles.cardSubtitle,
                isNarrow && styles.cardSubtitleNarrow,
                { color: palette.subtitleColor },
              ]}
              numberOfLines={1}
              ellipsizeMode="tail"
            >
              {rawSubtitle}
            </AppText>
          )}
        </View>

        {/* Optional Short CTA Button */}
        {ctaLabel.length > 0 && (
          <View style={[styles.ctaButton, { backgroundColor: palette.ctaBg }]}>
            <AppText
              style={[styles.ctaButtonText, { color: palette.ctaText }]}
              numberOfLines={1}
            >
              {ctaLabel}
            </AppText>
            <ArrowRight size={12.5} color={palette.ctaText} strokeWidth={2.5} />
          </View>
        )}
      </View>
    </TouchableOpacity>
  );
}

export function HomePromoAdsCarousel({
  ads = [],
  onPressAd,
  resetKey,
  showClubAttribution = false,
  horizontalInset = 16,
}: HomePromoAdsCarouselProps) {
  const { width: windowWidth } = useWindowDimensions();
  const [measuredWidth, setMeasuredWidth] = useState<number>(0);
  const [activeIndex, setActiveIndex] = useState(0);
  const scrollRef = useRef<ScrollView>(null);
  const isInteracting = useRef(false);

  const containerWidth =
    measuredWidth > 0 ? measuredWidth : Math.max(windowWidth - horizontalInset * 2, 280);

  const isSingle = ads.length === 1;
  const isNarrow = windowWidth < 360;
  const cardGap = isNarrow ? 10 : 12;

  const cardWidth = isSingle
    ? containerWidth
    : containerWidth < 640
    ? Math.round(containerWidth * 0.87)
    : Math.min(Math.round(containerWidth * 0.45), 520);

  const cardHeight =
    containerWidth < 640
      ? Math.round(Math.min(Math.max(cardWidth * 0.52, 152), 182))
      : Math.round(Math.min(Math.max(cardWidth * 0.44, 174), 216));

  useEffect(() => {
    setActiveIndex(0);
    scrollRef.current?.scrollTo({ x: 0, animated: false });
  }, [resetKey, ads.length]);

  useEffect(() => {
    if (ads.length <= 1) return;

    const timer = setInterval(() => {
      if (isInteracting.current) return;

      setActiveIndex((prev) => {
        const next = (prev + 1) % ads.length;
        scrollRef.current?.scrollTo({
          x: next * (cardWidth + cardGap),
          animated: true,
        });
        return next;
      });
    }, 5500);

    return () => clearInterval(timer);
  }, [ads.length, cardWidth, cardGap]);

  if (!ads || ads.length === 0) {
    return null;
  }

  const handleLayout = (event: LayoutChangeEvent) => {
    const nextWidth = Math.round(event.nativeEvent.layout.width);
    if (nextWidth > 0 && Math.abs(nextWidth - measuredWidth) > 1) {
      setMeasuredWidth(nextWidth);
    }
  };

  const handleScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const step = cardWidth + cardGap;
    if (step <= 0) return;
    const nextIndex = Math.round(event.nativeEvent.contentOffset.x / step);
    if (nextIndex >= 0 && nextIndex < ads.length && nextIndex !== activeIndex) {
      setActiveIndex(nextIndex);
    }
  };

  const handleDotPress = (index: number) => {
    setActiveIndex(index);
    scrollRef.current?.scrollTo({
      x: index * (cardWidth + cardGap),
      animated: true,
    });
  };

  return (
    <View style={styles.root} onLayout={handleLayout}>
      {isSingle ? (
        <PromoCardView
          ad={ads[0]}
          palette={PROMO_PALETTES[0]}
          cardWidth={cardWidth}
          cardHeight={cardHeight}
          isNarrow={isNarrow}
          showClubAttribution={showClubAttribution}
          onPress={() => onPressAd(ads[0])}
        />
      ) : (
        <>
          <View
            style={[
              styles.bleedWrapper,
              { marginHorizontal: -horizontalInset },
            ]}
          >
            <ScrollView
              ref={scrollRef}
              horizontal
              showsHorizontalScrollIndicator={false}
              decelerationRate="fast"
              snapToInterval={cardWidth + cardGap}
              snapToAlignment="start"
              scrollEventThrottle={16}
              onScroll={handleScroll}
              onTouchStart={() => {
                isInteracting.current = true;
              }}
              onTouchEnd={() => {
                setTimeout(() => {
                  isInteracting.current = false;
                }, 4000);
              }}
              onScrollBeginDrag={() => {
                isInteracting.current = true;
              }}
              onScrollEndDrag={() => {
                setTimeout(() => {
                  isInteracting.current = false;
                }, 4000);
              }}
              contentContainerStyle={{
                paddingHorizontal: horizontalInset,
                gap: cardGap,
              }}
            >
              {ads.map((ad, index) => (
                <PromoCardView
                  key={ad.id || `promo-${index}`}
                  ad={ad}
                  palette={PROMO_PALETTES[index % PROMO_PALETTES.length]}
                  cardWidth={cardWidth}
                  cardHeight={cardHeight}
                  isNarrow={isNarrow}
                  showClubAttribution={showClubAttribution}
                  onPress={() => onPressAd(ad)}
                />
              ))}
            </ScrollView>
          </View>

          <View style={styles.dotsRow}>
            {ads.map((ad, index) => {
              const isActive = index === activeIndex;
              return (
                <TouchableOpacity
                  key={ad.id || `dot-${index}`}
                  onPress={() => handleDotPress(index)}
                  hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
                  style={[styles.dot, isActive && styles.dotActive]}
                  accessibilityRole="button"
                  accessibilityLabel={`View promotion ${index + 1}`}
                />
              );
            })}
          </View>
        </>
      )}
    </View>
  );
}

/**
 * Shared wrapper placing the conditional AppUpdateBanner directly above the
 * promotional ads carousel, returning null when neither has content.
 */
export function HomePromoSection({
  ads = [],
  onPressAd,
  resetKey,
  showClubAttribution = false,
  horizontalInset = 16,
}: HomePromoAdsCarouselProps) {
  const { isUpdateAvailable } = useAppUpdate();

  if (!isUpdateAvailable && (!ads || ads.length === 0)) {
    return null;
  }

  return (
    <View style={styles.sectionWrapper}>
      <AppUpdateBanner />
      <HomePromoAdsCarousel
        ads={ads}
        onPressAd={onPressAd}
        resetKey={resetKey}
        showClubAttribution={showClubAttribution}
        horizontalInset={horizontalInset}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  sectionWrapper: {
    width: '100%',
    gap: 12,
  },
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
    borderWidth: 1,
    justifyContent: 'center',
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
    width: '56%',
  },
  nativeScrimMid: {
    position: 'absolute',
    left: '56%',
    top: 0,
    bottom: 0,
    width: '22%',
  },
  decorOrbLarge: {
    position: 'absolute',
    right: -28,
    top: -32,
    width: 150,
    height: 150,
    borderRadius: 75,
  },
  decorOrbSmall: {
    position: 'absolute',
    right: 36,
    bottom: -44,
    width: 110,
    height: 110,
    borderRadius: 55,
  },
  cardContent: {
    flex: 1,
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingVertical: 15,
    zIndex: 2,
    gap: 6,
  },
  cardContentNarrow: {
    paddingHorizontal: 14,
    paddingVertical: 13,
    gap: 5,
  },
  topBadgePill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 4,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
    maxWidth: '100%',
  },
  topBadgeText: {
    fontSize: 9.5,
    fontWeight: '700',
    letterSpacing: 0.4,
    flexShrink: 1,
  },
  textBlock: {
    gap: 3,
    justifyContent: 'center',
  },
  cardTitle: {
    fontSize: 17.5,
    fontWeight: '800',
    lineHeight: 22,
    letterSpacing: -0.25,
  },
  cardTitleNarrow: {
    fontSize: 15.5,
    lineHeight: 19.5,
  },
  cardSubtitle: {
    fontSize: 12,
    fontWeight: '500',
    lineHeight: 16,
  },
  cardSubtitleNarrow: {
    fontSize: 11,
    lineHeight: 14.5,
  },
  ctaButton: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 5,
    borderRadius: 999,
    paddingHorizontal: 13,
    paddingVertical: 7,
  },
  ctaButtonText: {
    fontSize: 11.5,
    fontWeight: '800',
    letterSpacing: 0.1,
  },
  dotsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginTop: 8,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#C5DAD0',
  },
  dotActive: {
    width: 18,
    backgroundColor: '#176B57',
  },
});
