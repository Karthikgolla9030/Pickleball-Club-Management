/**
 * HomePromoAdsCarousel
 *
 * Shared landscape promotional advertisement carousel used on both
 * Club Side Home and Player Side Home.
 *
 * Features:
 * - Image-first landscape wide cards with rounded 20px corners and zero embedded CTA buttons
 * - Entire card is interactive, triggering backend destination revalidation & direct navigation
 * - Coordinated green-system palette variety across slides (deep forest, emerald, cream, soft mint)
 * - Partial peek of next slide when multiple ads exist; clean single card without dots when 1 ad exists
 * - Returns null gracefully when zero ads exist (no empty placeholder gap)
 */

import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  LayoutChangeEvent,
  Modal,
  NativeScrollEvent,
  NativeSyntheticEvent,
  Platform,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  TouchableWithoutFeedback,
  useWindowDimensions,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { AlertCircle, MapPin } from 'lucide-react-native';

import { AppText } from './AppText';
import { AppUpdateBanner } from './AppUpdateBanner';
import { useAppUpdate } from '@/hooks';
import { resolveAndNavigatePromoAd, resolveMediaUrl } from '@/utils';

export interface HomePromoAdItem {
  id: string;
  title?: string | null;
  subtitle?: string | null;
  tag?: string | null;
  image_url?: string | null;
  destination_type?: string | null;
  destination_id?: string | null;
  destination_title?: string | null;
  club_id?: string | null;
  club_name?: string | null;
  is_global?: boolean;
}

interface HomePromoAdsCarouselProps {
  ads: HomePromoAdItem[];
  onPressAd?: (ad: HomePromoAdItem) => Promise<void> | void;
  portal?: 'player' | 'club';
  isTournamentDirector?: boolean;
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
  tagBg: string;
  tagBorder: string;
  tagText: string;
  titleColor: string;
  subtitleColor: string;
  decorColor: string;
  borderColor: string;
  spinnerColor: string;
}

const PROMO_PALETTES: PromoPalette[] = [
  {
    // 1. Deep Forest Green + Soft Mint Accent
    surfaceBg: '#103229',
    scrimWeb:
      'linear-gradient(96deg, rgba(11, 38, 31, 0.92) 0%, rgba(16, 50, 41, 0.72) 52%, rgba(16, 50, 41, 0.16) 100%)',
    scrimNativeLeft: 'rgba(11, 38, 31, 0.88)',
    scrimNativeMid: 'rgba(16, 50, 41, 0.45)',
    badgeBg: 'rgba(167, 243, 208, 0.18)',
    badgeBorder: 'rgba(167, 243, 208, 0.36)',
    badgeText: '#A7F3D0',
    tagBg: 'rgba(255, 255, 255, 0.14)',
    tagBorder: 'rgba(255, 255, 255, 0.28)',
    tagText: '#ECFDF5',
    titleColor: '#FFFFFF',
    subtitleColor: 'rgba(232, 245, 238, 0.92)',
    decorColor: 'rgba(167, 243, 208, 0.12)',
    borderColor: 'rgba(255, 255, 255, 0.10)',
    spinnerColor: '#A7F3D0',
  },
  {
    // 2. Fresh Emerald
    surfaceBg: '#176B57',
    scrimWeb:
      'linear-gradient(96deg, rgba(16, 78, 63, 0.92) 0%, rgba(23, 107, 87, 0.70) 52%, rgba(23, 107, 87, 0.14) 100%)',
    scrimNativeLeft: 'rgba(16, 78, 63, 0.88)',
    scrimNativeMid: 'rgba(23, 107, 87, 0.44)',
    badgeBg: 'rgba(255, 255, 255, 0.20)',
    badgeBorder: 'rgba(255, 255, 255, 0.34)',
    badgeText: '#F4F9F6',
    tagBg: 'rgba(167, 243, 208, 0.16)',
    tagBorder: 'rgba(167, 243, 208, 0.32)',
    tagText: '#D1FAE5',
    titleColor: '#FFFFFF',
    subtitleColor: 'rgba(236, 253, 245, 0.92)',
    decorColor: 'rgba(255, 255, 255, 0.12)',
    borderColor: 'rgba(255, 255, 255, 0.12)',
    spinnerColor: '#FFFFFF',
  },
  {
    // 3. Warm Cream & Deep Forest Text
    surfaceBg: '#F1EEE4',
    scrimWeb:
      'linear-gradient(96deg, rgba(243, 240, 230, 0.96) 0%, rgba(243, 240, 230, 0.80) 52%, rgba(243, 240, 230, 0.16) 100%)',
    scrimNativeLeft: 'rgba(243, 240, 230, 0.93)',
    scrimNativeMid: 'rgba(243, 240, 230, 0.52)',
    badgeBg: '#E1EFE6',
    badgeBorder: '#C3DEC9',
    badgeText: '#176B57',
    tagBg: '#FFFFFF',
    tagBorder: '#D4E6DA',
    tagText: '#103A2F',
    titleColor: '#102F2B',
    subtitleColor: '#425B55',
    decorColor: 'rgba(23, 107, 87, 0.08)',
    borderColor: '#E1DDD0',
    spinnerColor: '#176B57',
  },
  {
    // 4. Soft Mint & Deep Pine Text
    surfaceBg: '#DCF0E5',
    scrimWeb:
      'linear-gradient(96deg, rgba(220, 240, 229, 0.96) 0%, rgba(220, 240, 229, 0.78) 52%, rgba(220, 240, 229, 0.15) 100%)',
    scrimNativeLeft: 'rgba(220, 240, 229, 0.92)',
    scrimNativeMid: 'rgba(220, 240, 229, 0.50)',
    badgeBg: '#FFFFFF',
    badgeBorder: '#BEE1CE',
    badgeText: '#15614E',
    tagBg: 'rgba(16, 58, 47, 0.09)',
    tagBorder: 'rgba(16, 58, 47, 0.18)',
    tagText: '#103A2F',
    titleColor: '#0E2B26',
    subtitleColor: '#37534C',
    decorColor: 'rgba(16, 58, 47, 0.08)',
    borderColor: '#C4E4D3',
    spinnerColor: '#103A2F',
  },
];

interface PromoCardViewProps {
  ad: HomePromoAdItem;
  palette: PromoPalette;
  cardWidth: number;
  cardHeight: number;
  isNarrow: boolean;
  showClubAttribution: boolean;
  isResolving: boolean;
  onPress: () => void;
}

function PromoCardView({
  ad,
  palette,
  cardWidth,
  cardHeight,
  isNarrow,
  showClubAttribution,
  isResolving,
  onPress,
}: PromoCardViewProps) {
  const [imageFailed, setImageFailed] = useState(false);
  const resolvedImageUrl = resolveMediaUrl(ad.image_url);
  const showImage = Boolean(resolvedImageUrl && !imageFailed);

  const rawTitle = (ad.title || '').trim();
  const rawSubtitle = (ad.subtitle || '').trim();
  const hasDistinctSubtitle =
    rawSubtitle.length > 0 && rawSubtitle.toLowerCase() !== rawTitle.toLowerCase();

  const tagLabel = (ad.tag || '').trim().toUpperCase();
  const clubLabel = showClubAttribution ? (ad.club_name || '').trim() : '';

  return (
    <TouchableOpacity
      activeOpacity={0.88}
      disabled={isResolving}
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
      accessibilityHint="Opens promoted club content"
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
          <View style={[styles.decorOrbLarge, { backgroundColor: palette.decorColor }]} />
          <View style={[styles.decorOrbSmall, { backgroundColor: palette.decorColor }]} />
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
            <View style={[styles.nativeScrimLeft, { backgroundColor: palette.scrimNativeLeft }]} />
            <View style={[styles.nativeScrimMid, { backgroundColor: palette.scrimNativeMid }]} />
          </View>
        ))}

      {/* Subtle loading state while validating destination */}
      {isResolving && (
        <View style={styles.resolvingBadge}>
          <ActivityIndicator size="small" color={palette.spinnerColor} />
        </View>
      )}

      {/* Card foreground badges + headline + description (zero CTA buttons) */}
      <View
        style={[
          styles.cardContent,
          isNarrow && styles.cardContentNarrow,
        ]}
      >
        {(clubLabel.length > 0 || tagLabel.length > 0) && (
          <View style={styles.topBadgesRow}>
            {clubLabel.length > 0 && (
              <View
                style={[
                  styles.topBadgePill,
                  {
                    backgroundColor: palette.badgeBg,
                    borderColor: palette.badgeBorder,
                  },
                ]}
              >
                <MapPin size={10} color={palette.badgeText} strokeWidth={2.3} />
                <AppText
                  style={[styles.topBadgeText, { color: palette.badgeText }]}
                  numberOfLines={1}
                  ellipsizeMode="tail"
                >
                  {clubLabel}
                </AppText>
              </View>
            )}
            {tagLabel.length > 0 && (
              <View
                style={[
                  styles.topBadgePill,
                  {
                    backgroundColor: palette.tagBg,
                    borderColor: palette.tagBorder,
                  },
                ]}
              >
                <AppText
                  style={[styles.topBadgeText, { color: palette.tagText }]}
                  numberOfLines={1}
                  ellipsizeMode="tail"
                >
                  {tagLabel}
                </AppText>
              </View>
            )}
          </View>
        )}

        <View
          style={[
            styles.textBlock,
            { maxWidth: showImage ? (isNarrow ? '82%' : '78%') : '94%' },
          ]}
        >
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
              numberOfLines={2}
              ellipsizeMode="tail"
            >
              {rawSubtitle}
            </AppText>
          )}
        </View>
      </View>
    </TouchableOpacity>
  );
}

export function HomePromoAdsCarousel({
  ads = [],
  onPressAd,
  portal = 'player',
  isTournamentDirector = false,
  resetKey,
  showClubAttribution = false,
  horizontalInset = 16,
}: HomePromoAdsCarouselProps) {
  const router = useRouter();
  const { width: windowWidth } = useWindowDimensions();
  const [measuredWidth, setMeasuredWidth] = useState<number>(0);
  const [activeIndex, setActiveIndex] = useState(0);
  const [resolvingAdId, setResolvingAdId] = useState<string | null>(null);
  const [unavailableMessage, setUnavailableMessage] = useState<string | null>(null);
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
      ? Math.round(Math.min(Math.max(cardWidth * 0.53, 156), 184))
      : Math.round(Math.min(Math.max(cardWidth * 0.44, 174), 212));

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

  const handleCardPress = async (ad: HomePromoAdItem) => {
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
    <View style={styles.root} onLayout={handleLayout}>
      {isSingle ? (
        <PromoCardView
          ad={ads[0]}
          palette={PROMO_PALETTES[0]}
          cardWidth={cardWidth}
          cardHeight={cardHeight}
          isNarrow={isNarrow}
          showClubAttribution={showClubAttribution}
          isResolving={resolvingAdId === ads[0].id}
          onPress={() => handleCardPress(ads[0])}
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
                  isResolving={resolvingAdId === ad.id}
                  onPress={() => handleCardPress(ad)}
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

/**
 * Shared wrapper placing the conditional AppUpdateBanner directly above the
 * promotional ads carousel, returning null when neither has content.
 */
export function HomePromoSection({
  ads = [],
  onPressAd,
  portal = 'player',
  isTournamentDirector = false,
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
        portal={portal}
        isTournamentDirector={isTournamentDirector}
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
    paddingVertical: 14,
    zIndex: 2,
    gap: 6,
  },
  cardContentNarrow: {
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 5,
  },
  topBadgesRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
    maxWidth: '100%',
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
    gap: 4,
    justifyContent: 'flex-end',
  },
  cardTitle: {
    fontSize: 18,
    fontWeight: '800',
    lineHeight: 22.5,
    letterSpacing: -0.25,
  },
  cardTitleNarrow: {
    fontSize: 16,
    lineHeight: 20,
  },
  cardSubtitle: {
    fontSize: 12.5,
    fontWeight: '500',
    lineHeight: 17,
  },
  cardSubtitleNarrow: {
    fontSize: 11.5,
    lineHeight: 15,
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
