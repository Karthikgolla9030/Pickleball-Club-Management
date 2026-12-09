/**
 * Aught2 Pickleball — PlayerHeroBanner
 *
 * Premium photographic hero banner and multi-slide carousel.
 * Used as the single source of truth for:
 *   1. Events & Lessons pages
 *   2. Player Side Home page (Slide 1: Welcome Banner; Slides 2+: Universal Promotional Ads)
 *   3. Club Side Home page (Slide 1: Club Welcome Banner; Slides 2+: Club Promotional Ads)
 *
 * Replicates the exact visual design from the approved reference:
 *   - Dark forest green photographic treatment (#062B23)
 *   - Left-aligned high-contrast white & mint typography
 *   - Eyebrow tag in soft mint (#A7F3D0, 10.5px bold uppercase)
 *   - Compact 2-line heading with tight letter spacing (19-21px bold)
 *   - Supporting subtext (#E2ECE7, 12px)
 *   - Pill CTA button (white background, deep forest green text & arrow)
 *   - Interactive carousel indicator dots (Active pill: 16x5.5; Inactive circle: 5.5x5.5)
 *   - When slides.length <= 1: pagination dots and auto-play are hidden
 *   - 5-second automatic sliding with touch gestures, interaction pause, and visibility pause
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AppState,
  Image,
  LayoutChangeEvent,
  NativeScrollEvent,
  NativeSyntheticEvent,
  Platform,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import { ArrowRight, MapPin } from 'lucide-react-native';

import { AppText } from './AppText';
import { resolveMediaUrl } from '@/utils';

export interface BannerSlide {
  id?: string;
  tag: string;
  title: string;
  description?: string;
  ctaText?: string;
  onCtaPress?: () => void;
  imageUrl?: string | null;
  imageSource?: any | null;
  attribution?: string | null;
  topRightBadge?: {
    text: string;
  } | null;
  rightContent?: React.ReactNode;
  isWelcomeSlide?: boolean;
}

export interface PlayerHeroBannerProps {
  slides: BannerSlide[];
  imageSource?: any | null;
  onCtaPress?: () => void;
  style?: any;
  height?: number;
  autoPlayInterval?: number;
  enableAutoPlay?: boolean;
  resetKey?: any;
}

export function PlayerHeroBanner({
  slides,
  imageSource,
  onCtaPress,
  style,
  height = 215,
  autoPlayInterval = 5000,
  enableAutoPlay = true,
  resetKey,
}: PlayerHeroBannerProps) {
  const [activeSlideIndex, setActiveSlideIndex] = useState(0);
  const [containerWidth, setContainerWidth] = useState(0);
  const [slideImgErrors, setSlideImgErrors] = useState<Record<number, boolean>>({});
  const [isDraggingMouse, setIsDraggingMouse] = useState(false);

  const carouselRef = useRef<ScrollView>(null);
  const isInteracting = useRef(false);
  const isHidden = useRef(false);
  const pauseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrollSettleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const programmaticTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const programmaticTargetRef = useRef<number | null>(null);
  const lastScrollXRef = useRef(0);
  const activeSlideRef = useRef(0);
  const containerWidthRef = useRef(0);

  // Web mouse-drag state (touch gestures use native browser scroll-snap)
  const mouseStartXRef = useRef<number | null>(null);
  const mouseStartScrollLeftRef = useRef(0);
  const suppressNextClickRef = useRef(false);

  activeSlideRef.current = activeSlideIndex;
  containerWidthRef.current = containerWidth;

  // Reset to slide 0 when slides change or resetKey changes
  useEffect(() => {
    setActiveSlideIndex(0);
    setSlideImgErrors({});
    lastScrollXRef.current = 0;
    if (carouselRef.current) {
      carouselRef.current.scrollTo({ x: 0, animated: false });
    }
  }, [resetKey, slides?.length]);

  // Keep activeSlideIndex within bounds if slides list shrinks
  useEffect(() => {
    if (activeSlideIndex >= (slides?.length || 0) && (slides?.length || 0) > 0) {
      setActiveSlideIndex(0);
    }
  }, [slides?.length, activeSlideIndex]);

  // Cleanup timers on unmount
  useEffect(() => {
    return () => {
      if (pauseTimerRef.current) clearTimeout(pauseTimerRef.current);
      if (scrollSettleTimerRef.current) clearTimeout(scrollSettleTimerRef.current);
      if (programmaticTimerRef.current) clearTimeout(programmaticTimerRef.current);
    };
  }, []);

  // Handle user interaction: temporarily pause auto-slide
  const handleUserInteraction = useCallback(() => {
    isInteracting.current = true;
    if (pauseTimerRef.current) {
      clearTimeout(pauseTimerRef.current);
    }
    pauseTimerRef.current = setTimeout(() => {
      isInteracting.current = false;
    }, 6500);
  }, []);

  // Visibility change listener (pause auto-sliding when tab/app is backgrounded)
  useEffect(() => {
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      const handleVisibilityChange = () => {
        isHidden.current = document.hidden;
      };
      document.addEventListener('visibilitychange', handleVisibilityChange);
      return () => {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      };
    } else {
      const subscription = AppState.addEventListener('change', (nextState) => {
        isHidden.current = nextState !== 'active';
      });
      return () => {
        subscription.remove();
      };
    }
  }, []);

  // Programmatic slide transition (dot tap or mouse drag snap)
  const goToSlide = useCallback(
    (newIndex: number, fromUser = true) => {
      if (fromUser) {
        handleUserInteraction();
      }
      if (!slides || slides.length === 0) return;
      const boundedIndex = Math.max(0, Math.min(slides.length - 1, newIndex));
      setActiveSlideIndex(boundedIndex);

      if (carouselRef.current && containerWidthRef.current > 0) {
        programmaticTargetRef.current = boundedIndex;
        if (programmaticTimerRef.current) {
          clearTimeout(programmaticTimerRef.current);
        }
        programmaticTimerRef.current = setTimeout(() => {
          programmaticTargetRef.current = null;
        }, 450);

        carouselRef.current.scrollTo({
          x: boundedIndex * containerWidthRef.current,
          animated: true,
        });
      }
    },
    [handleUserInteraction, slides]
  );

  // Auto-play interval
  useEffect(() => {
    if (!enableAutoPlay || !slides || slides.length <= 1) return;

    const interval = setInterval(() => {
      if (isInteracting.current || isHidden.current) return;
      const nextIndex = (activeSlideRef.current + 1) % slides.length;
      goToSlide(nextIndex, false);
    }, autoPlayInterval);

    return () => clearInterval(interval);
  }, [enableAutoPlay, slides?.length, autoPlayInterval, goToSlide]);

  if (!slides || slides.length === 0) return null;

  const hasMultipleSlides = slides.length > 1;

  const handleContainerLayout = (e: LayoutChangeEvent) => {
    const nextWidth = Math.round(e.nativeEvent.layout.width);
    if (nextWidth > 0 && nextWidth !== containerWidth) {
      setContainerWidth(nextWidth);
      if (carouselRef.current && activeSlideRef.current > 0) {
        requestAnimationFrame(() => {
          carouselRef.current?.scrollTo({
            x: activeSlideRef.current * nextWidth,
            animated: false,
          });
        });
      }
    }
  };

  const syncIndexFromOffset = (offsetX: number, snapIfNeeded = false) => {
    const width = containerWidthRef.current;
    if (!width) return;
    const nextIdx = Math.max(
      0,
      Math.min(slides.length - 1, Math.round(offsetX / width))
    );
    if (
      programmaticTargetRef.current !== null &&
      nextIdx !== programmaticTargetRef.current
    ) {
      return;
    }
    programmaticTargetRef.current = null;
    if (nextIdx !== activeSlideRef.current) {
      setActiveSlideIndex(nextIdx);
    }
    const targetX = nextIdx * width;
    if (
      snapIfNeeded &&
      mouseStartXRef.current === null &&
      Math.abs(offsetX - targetX) > 4 &&
      carouselRef.current
    ) {
      programmaticTargetRef.current = nextIdx;
      if (programmaticTimerRef.current) {
        clearTimeout(programmaticTimerRef.current);
      }
      programmaticTimerRef.current = setTimeout(() => {
        programmaticTargetRef.current = null;
      }, 350);
      carouselRef.current.scrollTo({ x: targetX, animated: true });
    }
  };

  const handleCarouselScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const offsetX = e.nativeEvent.contentOffset.x;
    lastScrollXRef.current = offsetX;
    if (programmaticTargetRef.current === null) {
      handleUserInteraction();
    }

    if (scrollSettleTimerRef.current) {
      clearTimeout(scrollSettleTimerRef.current);
    }
    scrollSettleTimerRef.current = setTimeout(() => {
      syncIndexFromOffset(lastScrollXRef.current, true);
    }, 140);
  };

  const handleCarouselScrollEnd = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (scrollSettleTimerRef.current) {
      clearTimeout(scrollSettleTimerRef.current);
    }
    syncIndexFromOffset(e.nativeEvent.contentOffset.x, true);
  };

  const getWebScrollNode = (): HTMLElement | null => {
    const refAny = carouselRef.current as any;
    if (!refAny) return null;
    if (typeof refAny.getScrollableNode === 'function') {
      return refAny.getScrollableNode();
    }
    return refAny;
  };

  const webMouseDragProps =
    Platform.OS === 'web' && hasMultipleSlides
      ? {
          onMouseEnter: () => {
            isInteracting.current = true;
          },
          onMouseLeave: () => {
            if (mouseStartXRef.current !== null) {
              mouseStartXRef.current = null;
              setIsDraggingMouse(false);
            }
            handleUserInteraction();
          },
          onPointerDown: (e: any) => {
            if (e.pointerType !== 'mouse') return;
            const node = getWebScrollNode();
            if (!node) return;
            handleUserInteraction();
            mouseStartXRef.current = e.clientX;
            mouseStartScrollLeftRef.current = node.scrollLeft;
            suppressNextClickRef.current = false;
            setIsDraggingMouse(true);
          },
          onPointerMove: (e: any) => {
            if (e.pointerType !== 'mouse' || mouseStartXRef.current === null) return;
            const dx = e.clientX - mouseStartXRef.current;
            if (Math.abs(dx) > 6) {
              suppressNextClickRef.current = true;
            }
            const node = getWebScrollNode();
            if (node) {
              node.scrollLeft = mouseStartScrollLeftRef.current - dx;
            }
          },
          onPointerUp: (e: any) => {
            if (e.pointerType !== 'mouse' || mouseStartXRef.current === null) return;
            const dx = e.clientX - mouseStartXRef.current;
            mouseStartXRef.current = null;
            setIsDraggingMouse(false);
            const node = getWebScrollNode();
            if (node && containerWidthRef.current > 0) {
              const targetIdx =
                Math.abs(dx) > 35
                  ? dx < 0
                    ? Math.min(slides.length - 1, activeSlideRef.current + 1)
                    : Math.max(0, activeSlideRef.current - 1)
                  : Math.round(node.scrollLeft / containerWidthRef.current);
              goToSlide(targetIdx);
            }
            if (suppressNextClickRef.current) {
              setTimeout(() => {
                suppressNextClickRef.current = false;
              }, 80);
            }
          },
          onClickCapture: (e: any) => {
            if (suppressNextClickRef.current) {
              e.stopPropagation();
              e.preventDefault();
            }
          },
        }
      : Platform.OS === 'web'
        ? {
            onMouseEnter: () => {
              isInteracting.current = true;
            },
            onMouseLeave: () => {
              handleUserInteraction();
            },
          }
        : {};

  const resolveSlideImageSource = (slide: BannerSlide, index: number) => {
    const hasError = Boolean(slideImgErrors[index]);
    if (slide.isWelcomeSlide) {
      if (slide.imageSource) return slide.imageSource;
      if (slide.imageUrl && !hasError) return { uri: resolveMediaUrl(slide.imageUrl) };
      return null;
    }
    if (slide.imageUrl && !hasError) {
      return { uri: resolveMediaUrl(slide.imageUrl) };
    }
    if (slide.imageSource && !hasError) {
      return slide.imageSource;
    }
    if (imageSource && !hasError) {
      return imageSource;
    }
    if (!hasError) {
      return {
        uri: resolveMediaUrl('/static/defaults/tournaments/card_round_robin.jpg'),
      };
    }
    return require('../../assets/tournaments/card_round_robin.jpg');
  };

  const renderSlide = (slide: BannerSlide, index: number) => {
    const resolvedImageSource = resolveSlideImageSource(slide, index);
    const hasCta = Boolean(slide.ctaText?.trim());
    const hasBottomRow = hasCta || Boolean(slide.rightContent);

    const handleSlideCta = () => {
      if (suppressNextClickRef.current) return;
      handleUserInteraction();
      if (slide.onCtaPress) {
        slide.onCtaPress();
      } else if (onCtaPress) {
        onCtaPress();
      }
    };

    return (
      <View style={styles.slideInner}>
        {/* ─── Background Photo ─── */}
        {resolvedImageSource ? (
          <View style={styles.bannerImageWrapper}>
            <Image
              source={resolvedImageSource}
              style={styles.bannerImage}
              resizeMode="cover"
              onError={() =>
                setSlideImgErrors((prev) => ({ ...prev, [index]: true }))
              }
              accessibilityLabel={`${slide.tag} banner photo`}
            />
          </View>
        ) : null}

        {/* ─── Dark Forest Green Layer: Directional Gradient / Left Shade ─── */}
        <View
          style={[
            styles.gradientOverlay,
            Platform.OS === 'web'
              ? ({
                  backgroundImage:
                    'linear-gradient(90deg, rgba(5, 34, 27, 0.95) 0%, rgba(6, 42, 33, 0.90) 38%, rgba(6, 42, 33, 0.55) 62%, rgba(6, 42, 33, 0.15) 84%, rgba(6, 42, 33, 0.0) 100%)',
                  width: '100%',
                  backgroundColor: 'transparent',
                } as any)
              : { width: '80%' },
          ]}
        />

        {/* ─── Top Right Badge (Club affiliation or location) ─── */}
        {slide.topRightBadge?.text ? (
          <View style={styles.topRightBadge}>
            <MapPin size={11} color="#062B23" strokeWidth={2.4} />
            <AppText style={styles.topRightBadgeText} numberOfLines={1}>
              {slide.topRightBadge.text}
            </AppText>
          </View>
        ) : null}

        {/* ─── Content Layer ─── */}
        <View
          style={[
            styles.contentLayer,
            !hasBottomRow && styles.contentLayerNoCta,
            hasMultipleSlides && styles.contentLayerWithDots,
          ]}
        >
          <View
            style={[
              styles.topTextBlock,
              !slide.topRightBadge && styles.topTextBlockFullWidth,
            ]}
          >
            {/* Eyebrow Label */}
            <AppText style={styles.eyebrowText}>{slide.tag}</AppText>

            {/* Main Heading (Max 2 lines, compact) */}
            <AppText style={styles.headingText} numberOfLines={2}>
              {slide.title}
            </AppText>

            {/* Supporting Text */}
            {slide.description ? (
              <AppText
                style={[
                  styles.descriptionText,
                  !slide.topRightBadge && styles.descriptionTextFullWidth,
                ]}
                numberOfLines={2}
              >
                {slide.description}
              </AppText>
            ) : null}
          </View>

          {/* Optional CTA Button + Right Content */}
          {hasBottomRow ? (
            <View style={styles.bottomBlock}>
              <View style={styles.ctaRow}>
                {hasCta ? (
                  <TouchableOpacity
                    style={styles.ctaButton}
                    onPress={handleSlideCta}
                    activeOpacity={0.86}
                    accessibilityRole="button"
                    accessibilityLabel={slide.ctaText}
                  >
                    <AppText style={styles.ctaText}>
                      {(slide.ctaText || '').replace(' →', '')}
                    </AppText>
                    <ArrowRight
                      size={14}
                      color="#072C24"
                      strokeWidth={2.4}
                      style={styles.ctaArrow}
                    />
                  </TouchableOpacity>
                ) : (
                  <View />
                )}

                {slide.rightContent ? (
                  <View style={styles.rightContentSlot}>
                    {slide.rightContent}
                  </View>
                ) : null}
              </View>
            </View>
          ) : null}
        </View>
      </View>
    );
  };

  return (
    <View
      style={[styles.container, height ? { height, minHeight: height } : null, style]}
      onLayout={handleContainerLayout}
      {...(webMouseDragProps as any)}
    >
      {hasMultipleSlides && containerWidth > 0 ? (
        <ScrollView
          ref={carouselRef}
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          bounces={false}
          decelerationRate="fast"
          directionalLockEnabled
          nestedScrollEnabled
          scrollEventThrottle={16}
          onTouchStart={handleUserInteraction}
          onTouchEnd={handleUserInteraction}
          onScrollBeginDrag={handleUserInteraction}
          onScroll={handleCarouselScroll}
          onScrollEndDrag={handleCarouselScrollEnd}
          onMomentumScrollEnd={handleCarouselScrollEnd}
          style={[
            styles.carouselScroll,
            Platform.OS === 'web'
              ? ({
                  scrollSnapType: isDraggingMouse ? 'none' : 'x mandatory',
                  WebkitOverflowScrolling: 'touch',
                  touchAction: 'pan-x pan-y',
                  scrollbarWidth: 'none',
                  cursor: isDraggingMouse ? 'grabbing' : 'grab',
                } as any)
              : null,
          ]}
          contentContainerStyle={styles.carouselContent}
        >
          {slides.map((slide, index) => (
            <View
              key={slide.id || `${slide.tag}-${index}`}
              style={[
                styles.slidePage,
                { width: containerWidth },
                Platform.OS === 'web'
                  ? ({ scrollSnapAlign: 'start', scrollSnapStop: 'always' } as any)
                  : null,
              ]}
            >
              {renderSlide(slide, index)}
            </View>
          ))}
        </ScrollView>
      ) : (
        <View style={styles.slidePageStatic}>{renderSlide(slides[0], 0)}</View>
      )}

      {/* Carousel Dots: Rendered ONLY when multiple slides exist */}
      {hasMultipleSlides && (
        <View style={styles.dotsRow}>
          {slides.map((_, index) => {
            const isActive = index === activeSlideIndex;
            return (
              <TouchableOpacity
                key={index}
                onPress={() => goToSlide(index)}
                hitSlop={8}
                style={[
                  styles.dot,
                  isActive ? styles.dotActive : styles.dotInactive,
                ]}
                accessibilityRole="button"
                accessibilityLabel={`Go to slide ${index + 1}`}
              />
            );
          })}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
    borderRadius: 20,
    overflow: 'hidden',
    backgroundColor: '#062B23',
    minHeight: 206,
    position: 'relative',
    marginBottom: 18,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.12,
    shadowRadius: 6,
    elevation: 3,
  },
  carouselScroll: {
    flex: 1,
    width: '100%',
    height: '100%',
  },
  carouselContent: {
    height: '100%',
  },
  slidePage: {
    height: '100%',
    position: 'relative',
  },
  slidePageStatic: {
    width: '100%',
    height: '100%',
    position: 'relative',
  },
  slideInner: {
    flex: 1,
    width: '100%',
    height: '100%',
    position: 'relative',
    overflow: 'hidden',
  },
  bannerImageWrapper: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  },
  bannerImage: {
    width: '100%',
    height: '100%',
  },
  gradientOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    bottom: 0,
    backgroundColor: 'rgba(5, 34, 27, 0.88)',
  },
  topRightBadge: {
    position: 'absolute',
    top: 14,
    right: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4.5,
    backgroundColor: 'rgba(255, 255, 255, 0.92)',
    paddingVertical: 3.5,
    paddingHorizontal: 9,
    borderRadius: 999,
    zIndex: 10,
    maxWidth: 165,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.12,
    shadowRadius: 3,
    elevation: 2,
  },
  topRightBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#062B23',
  },
  contentLayer: {
    flex: 1,
    paddingTop: 18,
    paddingBottom: 16,
    paddingLeft: 20,
    paddingRight: 20,
    justifyContent: 'space-between',
    zIndex: 2,
  },
  contentLayerNoCta: {
    justifyContent: 'flex-start',
    paddingTop: 16,
  },
  contentLayerWithDots: {
    paddingBottom: 34,
  },
  topTextBlock: {
    gap: 5,
    maxWidth: '78%',
  },
  topTextBlockFullWidth: {
    maxWidth: '100%',
  },
  eyebrowText: {
    color: '#A7F3D0', // Mint/light green
    fontSize: 10.5,
    fontWeight: '700',
    letterSpacing: 1.1,
    textTransform: 'uppercase',
    marginBottom: 2,
  },
  headingText: {
    color: '#FFFFFF',
    fontSize: 20,
    fontWeight: '700',
    lineHeight: 25,
    letterSpacing: -0.3,
  },
  descriptionText: {
    color: '#E2ECE7',
    fontSize: 12.5,
    lineHeight: 17.5,
    marginTop: 3,
    maxWidth: 270,
  },
  descriptionTextFullWidth: {
    maxWidth: 440,
  },
  bottomBlock: {
    gap: 12,
    marginTop: 14,
    alignItems: 'flex-start',
    width: '100%',
  },
  ctaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    width: '100%',
  },
  ctaButton: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    paddingVertical: 9,
    paddingHorizontal: 16,
    borderRadius: 20,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 3,
    elevation: 2,
  },
  ctaText: {
    color: '#072C24',
    fontSize: 13,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  ctaArrow: {
    marginLeft: 5,
  },
  rightContentSlot: {
    alignItems: 'flex-end',
    justifyContent: 'center',
    paddingRight: 4,
  },
  dotsRow: {
    position: 'absolute',
    bottom: 14,
    left: 20,
    zIndex: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingLeft: 2,
  },
  dot: {
    height: 5.5,
    borderRadius: 3,
  },
  dotActive: {
    width: 16,
    backgroundColor: '#FFFFFF',
  },
  dotInactive: {
    width: 5.5,
    backgroundColor: 'rgba(255, 255, 255, 0.38)',
  },
});
