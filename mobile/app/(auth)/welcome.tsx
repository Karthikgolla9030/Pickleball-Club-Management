import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Image,
  ImageSourcePropType,
  NativeScrollEvent,
  NativeSyntheticEvent,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  ArrowRight,
  BarChart2,
  Calendar,
  ChevronRight,
  MapPin,
  Trophy,
  UserCheck,
  Users,
} from 'lucide-react-native';

const OFFICIAL_LOGO = require('../../assets/pickleball_logo_transparent.png');
const SLIDE_1_PHOTO = require('../../assets/onboarding_hero_players.jpg');
const SLIDE_2_PHOTO = require('../../assets/onboarding_slide2_community.jpg');
const SLIDE_3_PHOTO = require('../../assets/onboarding_slide3_club.jpg');
const TOP_FADE_OVERLAY = require('../../assets/onboarding_top_fade.png');
const BOTTOM_WAVE_OVERLAY = require('../../assets/onboarding_bottom_wave.png');

const NAVY = '#042C67';
const BRIGHT_GREEN = '#16964B';
const PRIMARY_TEXT_GREEN = '#0E6B42';
const SUBTLE_GREY = '#5B6572';

interface FeatureHighlightSpec {
  key: string;
  line1: string;
  line2: string;
  Icon: React.ComponentType<{ size?: number; color?: string; strokeWidth?: number }>;
  side: 'left' | 'right';
  verticalStyle: { top?: string | number; bottom?: string | number };
}

interface TitleSegment {
  text: string;
  green: boolean;
}

interface OnboardingSlideSpec {
  key: string;
  titleSegments: readonly TitleSegment[];
  subtitle: string;
  photo: ImageSourcePropType;
  photoAccessibilityLabel: string;
  cards: readonly FeatureHighlightSpec[];
}

const ONBOARDING_SLIDES: readonly OnboardingSlideSpec[] = [
  {
    key: 'overview',
    titleSegments: [
      { text: 'Manage. ', green: false },
      { text: 'Play. ', green: true },
      { text: 'Compete.', green: false },
    ],
    subtitle: 'All in one platform for players, clubs\nand tournaments.',
    photo: SLIDE_1_PHOTO,
    photoAccessibilityLabel: 'Players competing on a pickleball court',
    cards: [
      {
        key: 'book-courts',
        line1: 'Book',
        line2: 'Courts',
        Icon: Calendar,
        side: 'left',
        verticalStyle: { top: '3%' },
      },
      {
        key: 'join-leagues',
        line1: 'Join',
        line2: 'Leagues',
        Icon: Trophy,
        side: 'right',
        verticalStyle: { top: '3%' },
      },
      {
        key: 'join-tournaments',
        line1: 'Join',
        line2: 'Tournaments',
        Icon: Users,
        side: 'left',
        verticalStyle: { top: '39%' },
      },
      {
        key: 'manage-club',
        line1: 'Manage',
        line2: 'Your Club',
        Icon: BarChart2,
        side: 'right',
        verticalStyle: { bottom: '13%' },
      },
    ],
  },
  {
    key: 'player-community',
    titleSegments: [
      { text: 'Your Game. ', green: false },
      { text: 'Your Community.', green: true },
    ],
    subtitle: 'Everything you need to play,\nconnect and compete.',
    photo: SLIDE_2_PHOTO,
    photoAccessibilityLabel: 'Pickleball players tapping paddles together on court',
    cards: [
      {
        key: 'discover-clubs',
        line1: 'Discover',
        line2: 'Clubs',
        Icon: MapPin,
        side: 'left',
        verticalStyle: { top: '3%' },
      },
      {
        key: 'player-book-courts',
        line1: 'Book',
        line2: 'Courts',
        Icon: Calendar,
        side: 'right',
        verticalStyle: { top: '3%' },
      },
      {
        key: 'player-join-leagues',
        line1: 'Join',
        line2: 'Leagues',
        Icon: Trophy,
        side: 'left',
        verticalStyle: { bottom: '16%' },
      },
      {
        key: 'play-tournaments',
        line1: 'Play',
        line2: 'Tournaments',
        Icon: Users,
        side: 'right',
        verticalStyle: { bottom: '16%' },
      },
    ],
  },
  {
    key: 'club-management',
    titleSegments: [
      { text: 'Your Club. ', green: false },
      { text: 'One Platform.', green: true },
    ],
    subtitle: 'Simplify operations and grow your\npickleball community.',
    photo: SLIDE_3_PHOTO,
    photoAccessibilityLabel: 'Outdoor pickleball club facility and championship courts',
    cards: [
      {
        key: 'manage-courts-bookings',
        line1: 'Manage Courts',
        line2: '& Bookings',
        Icon: Calendar,
        side: 'left',
        verticalStyle: { top: '3%' },
      },
      {
        key: 'manage-members',
        line1: 'Manage',
        line2: 'Members',
        Icon: UserCheck,
        side: 'right',
        verticalStyle: { top: '3%' },
      },
      {
        key: 'organize-leagues-tournaments',
        line1: 'Organize Leagues',
        line2: '& Tournaments',
        Icon: Trophy,
        side: 'left',
        verticalStyle: { top: '40%' },
      },
      {
        key: 'track-club-ops',
        line1: 'Track Club',
        line2: 'Operations',
        Icon: BarChart2,
        side: 'right',
        verticalStyle: { bottom: '13%' },
      },
    ],
  },
];

/**
 * Minimal, Swipeable Three-Slide Pickleball Onboarding Screen:
 *  - Navigate across slides 1..3 using horizontal swipe gestures or indicator taps
 *  - Skip and Get Started route to Player/Club Experience Selection (`/(auth)/experience`)
 *  - Subtle minimal text actions replace heavy pill buttons
 */
export default function OnboardingWelcomeScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();

  const pagerRef = useRef<ScrollView>(null);
  const dragStartXRef = useRef<number | null>(null);
  const dragStartIndexRef = useRef<number>(0);
  const [activeIndex, setActiveIndex] = useState(0);
  const activeIndexRef = useRef(0);
  activeIndexRef.current = activeIndex;

  const shellWidth = Math.min(width, 440);
  const isTiny320 = shellWidth <= 336;
  const isCompact = shellWidth < 375 || height < 700;
  const isWideDesktop = width > 520;

  const logoWidth = isTiny320 ? 152 : isCompact ? 168 : 186;
  const logoHeight = Math.round(logoWidth * (322 / 657));

  const heroHeight = Math.max(
    190,
    Math.min(298, Math.round(shellWidth * 0.69), Math.round(height * (isCompact ? 0.335 : 0.37)))
  );
  const waveHeight = Math.round(heroHeight * 0.21);
  const topFadeHeight = Math.round(heroHeight * 0.24);

  const cardHorizontalInset = isTiny320 ? 8 : 12;
  const cardIconSize = isTiny320 ? 15.5 : isCompact ? 17.5 : 19.5;
  const cardFontSize = isTiny320 ? 10 : isCompact ? 11 : 12;

  const goToSlide = useCallback(
    (targetIndex: number, animated = true) => {
      const clamped = Math.max(0, Math.min(ONBOARDING_SLIDES.length - 1, targetIndex));
      setActiveIndex(clamped);
      pagerRef.current?.scrollTo({
        x: clamped * shellWidth,
        y: 0,
        animated,
      });
    },
    [shellWidth]
  );

  // Sync pager offset only when viewport width changes (never fight swipe/animated transitions)
  useEffect(() => {
    pagerRef.current?.scrollTo({
      x: activeIndexRef.current * shellWidth,
      y: 0,
      animated: false,
    });
  }, [shellWidth]);

  const handlePagerScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const offsetX = e.nativeEvent.contentOffset.x;
    if (shellWidth <= 0) return;
    const nextIdx = Math.max(
      0,
      Math.min(ONBOARDING_SLIDES.length - 1, Math.round(offsetX / shellWidth))
    );
    if (nextIdx !== activeIndex) {
      setActiveIndex(nextIdx);
    }
  };

  const onMouseDragStart = (
    x: number | undefined,
    pointerType: string | undefined
  ) => {
    if (pointerType === 'touch' || typeof x !== 'number') {
      dragStartXRef.current = null;
      return;
    }
    dragStartXRef.current = x;
    dragStartIndexRef.current = activeIndexRef.current;
  };

  const onMouseDragEnd = (
    x: number | undefined,
    pointerType: string | undefined
  ) => {
    const startX = dragStartXRef.current;
    const startIndex = dragStartIndexRef.current;
    dragStartXRef.current = null;
    if (pointerType === 'touch' || startX === null || typeof x !== 'number') return;
    // Touch scrolling + CSS scroll-snap already advance the pager natively; only handle desktop mouse drags when the active slide has not already changed.
    if (activeIndexRef.current !== startIndex) return;
    const deltaX = x - startX;
    if (Math.abs(deltaX) > 36) {
      goToSlide(deltaX < 0 ? startIndex + 1 : startIndex - 1);
    }
  };

  // Desktop mouse drag-swipe support on Web; touch gestures use native ScrollView + CSS scroll-snap
  const webSwipeProps =
    Platform.OS === 'web'
      ? ({
          onPointerDown: (e: {
            nativeEvent?: { pageX?: number; pointerType?: string };
            clientX?: number;
            pointerType?: string;
          }) =>
            onMouseDragStart(
              e.clientX ?? e.nativeEvent?.pageX,
              e.pointerType ?? e.nativeEvent?.pointerType
            ),
          onPointerUp: (e: {
            nativeEvent?: { pageX?: number; pointerType?: string };
            clientX?: number;
            pointerType?: string;
          }) =>
            onMouseDragEnd(
              e.clientX ?? e.nativeEvent?.pageX,
              e.pointerType ?? e.nativeEvent?.pointerType
            ),
          onPointerCancel: () => {
            dragStartXRef.current = null;
          },
        } as Record<string, unknown>)
      : {};

  const webPagerScrollStyle =
    Platform.OS === 'web'
      ? ({
          scrollSnapType: 'x mandatory',
          WebkitOverflowScrolling: 'touch',
        } as Record<string, unknown>)
      : undefined;

  const webSlideSnapStyle =
    Platform.OS === 'web'
      ? ({
          scrollSnapAlign: 'start',
          scrollSnapStop: 'always',
        } as Record<string, unknown>)
      : undefined;

  const handleGetStarted = () => {
    router.push('/(auth)/experience' as any);
  };

  const handleSkip = () => {
    router.push('/(auth)/experience' as any);
  };

  const handleExistingAccount = () => {
    router.push('/(auth)/login?portal=player' as any);
  };

  const showGetStarted = activeIndex === 0 || activeIndex === ONBOARDING_SLIDES.length - 1;

  return (
    <View style={styles.screenRoot}>
      <StatusBar style="dark" />

      {/* Decorative curved green corner accents */}
      <View style={styles.decorBackdrop} pointerEvents="none">
        <View style={styles.topLeftArcOuter} />
        <View style={styles.topLeftArcInner} />
        <View style={styles.bottomRightArc} />
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[
          styles.scrollContent,
          {
            paddingTop: Math.max(insets.top, 10) + (isCompact ? 4 : 8),
            paddingBottom: Math.max(insets.bottom, 16) + (isCompact ? 10 : 18),
          },
        ]}
        bounces={false}
        showsVerticalScrollIndicator={false}
      >
        <View style={[styles.columnShell, { maxWidth: shellWidth }]}>
          {/* Top Header: Skip + Unmodified Official Logo */}
          <View style={styles.topSection}>
            <View style={styles.skipRow}>
              <TouchableOpacity
                testID="onboarding-skip"
                accessibilityRole="button"
                accessibilityLabel="Skip onboarding to Experience Selection"
                onPress={handleSkip}
                activeOpacity={0.7}
                hitSlop={{ top: 10, bottom: 10, left: 16, right: 12 }}
                style={styles.skipButton}
              >
                <Text style={styles.skipLabel}>Skip</Text>
                <ChevronRight size={16} color={PRIMARY_TEXT_GREEN} strokeWidth={2.2} />
              </TouchableOpacity>
            </View>

            <View style={styles.logoWrap}>
              <Image
                source={OFFICIAL_LOGO}
                style={{ width: logoWidth, height: logoHeight }}
                resizeMode="contain"
                accessibilityLabel="Pickleball"
              />
            </View>
          </View>

          {/* Horizontal 3-Slide Swipeable Stage */}
          <View style={[styles.pagerStage, { width: shellWidth }]} {...webSwipeProps}>
            <ScrollView
              ref={pagerRef}
              testID="onboarding-pager"
              horizontal
              pagingEnabled
              showsHorizontalScrollIndicator={false}
              decelerationRate="fast"
              snapToInterval={shellWidth}
              scrollEventThrottle={16}
              onScroll={handlePagerScroll}
              onMomentumScrollEnd={handlePagerScroll}
              style={[styles.pagerScroll, webPagerScrollStyle as any]}
            >
              {ONBOARDING_SLIDES.map((slide, slideIdx) => (
                <View
                  key={slide.key}
                  testID={`onboarding-slide-${slideIdx}`}
                  style={[styles.slidePage, { width: shellWidth }, webSlideSnapStyle as any]}
                >
                  <View style={[styles.copySection, { marginTop: isCompact ? 8 : 12 }]}>
                    <Text
                      style={[
                        styles.headline,
                        {
                          fontSize: isTiny320 ? 19.5 : isCompact ? 22 : 24.5,
                          lineHeight: isTiny320 ? 25 : isCompact ? 28.5 : 32,
                        },
                      ]}
                    >
                      {slide.titleSegments.map((seg, i) => (
                        <Text
                          key={`${slide.key}-t-${i}`}
                          style={seg.green ? styles.headlineGreen : styles.headlineNavy}
                        >
                          {seg.text}
                        </Text>
                      ))}
                    </Text>

                    <Text
                      style={[
                        styles.subtitle,
                        {
                          fontSize: isTiny320 ? 12.5 : isCompact ? 13.5 : 14.5,
                          lineHeight: isTiny320 ? 17.5 : 20,
                        },
                      ]}
                    >
                      {slide.subtitle}
                    </Text>
                  </View>

                  {/* Interactive 3-Slide Pagination Indicators */}
                  <View
                    style={[styles.dotsRow, { marginTop: isCompact ? 10 : 12 }]}
                    accessibilityLabel={`Onboarding slide ${activeIndex + 1} of ${ONBOARDING_SLIDES.length}`}
                  >
                    {ONBOARDING_SLIDES.map((s, dotIdx) => {
                      const isActive = dotIdx === activeIndex;
                      return (
                        <TouchableOpacity
                          key={`${slide.key}-dot-${s.key}`}
                          testID={slideIdx === activeIndex ? `onboarding-dot-${dotIdx}` : undefined}
                          accessibilityRole="tab"
                          accessibilityState={{ selected: isActive }}
                          accessibilityLabel={`Go to slide ${dotIdx + 1}`}
                          onPress={() => goToSlide(dotIdx)}
                          activeOpacity={0.75}
                          hitSlop={{ top: 10, bottom: 10, left: 8, right: 8 }}
                          style={[
                            styles.dotBase,
                            isActive ? styles.dotActive : styles.dotInactive,
                          ]}
                        />
                      );
                    })}
                  </View>

                  {/* Central Court Visual + Curved Green Lower Border + 4 Feature Cards */}
                  <View
                    style={[
                      styles.heroFrame,
                      {
                        height: heroHeight,
                        marginTop: isCompact ? 10 : 14,
                        borderRadius: isWideDesktop ? 22 : 0,
                      },
                    ]}
                  >
                    <Image
                      source={slide.photo}
                      style={styles.heroPhoto}
                      resizeMode="cover"
                      accessibilityLabel={slide.photoAccessibilityLabel}
                    />

                    <Image
                      source={TOP_FADE_OVERLAY}
                      style={[styles.topFadeOverlay, { height: topFadeHeight }]}
                      resizeMode="stretch"
                    />

                    <Image
                      source={BOTTOM_WAVE_OVERLAY}
                      style={[styles.bottomWaveOverlay, { height: waveHeight }]}
                      resizeMode="stretch"
                    />

                    {slide.cards.map((item) => {
                      const IconComponent = item.Icon;
                      return (
                        <View
                          key={item.key}
                          style={[
                            styles.featureCard,
                            item.verticalStyle as any,
                            item.side === 'left'
                              ? { left: cardHorizontalInset }
                              : { right: cardHorizontalInset },
                            {
                              paddingHorizontal: isTiny320 ? 8 : isCompact ? 9 : 11,
                              paddingVertical: isTiny320 ? 6 : isCompact ? 7 : 8,
                            },
                          ]}
                        >
                          <View style={styles.featureIconBox}>
                            <IconComponent
                              size={cardIconSize}
                              color={BRIGHT_GREEN}
                              strokeWidth={2.2}
                            />
                          </View>
                          <View style={styles.featureTextWrap}>
                            <Text
                              style={[
                                styles.featureText,
                                { fontSize: cardFontSize, lineHeight: cardFontSize + 3 },
                              ]}
                              numberOfLines={2}
                            >
                              {`${item.line1}\n${item.line2}`}
                            </Text>
                          </View>
                        </View>
                      );
                    })}
                  </View>
                </View>
              ))}
            </ScrollView>
          </View>

          {/* Subtle, Spacious Bottom Text Actions */}
          <View style={[styles.actionsSection, { marginTop: isCompact ? 14 : 20 }]}>
            <View style={styles.primaryActionSlot}>
              {showGetStarted ? (
                <TouchableOpacity
                  testID="onboarding-get-started"
                  accessibilityRole="button"
                  accessibilityLabel="Get Started"
                  onPress={handleGetStarted}
                  activeOpacity={0.7}
                  hitSlop={{ top: 10, bottom: 10, left: 16, right: 16 }}
                  style={styles.primaryTextAction}
                >
                  <Text style={[styles.primaryActionLabel, { fontSize: isTiny320 ? 15.5 : 16.5 }]}>
                    Get Started
                  </Text>
                  <ArrowRight size={17} color={PRIMARY_TEXT_GREEN} strokeWidth={2.2} />
                </TouchableOpacity>
              ) : (
                <View style={styles.primaryActionSpacer} />
              )}
            </View>

            <TouchableOpacity
              testID="onboarding-existing-account"
              accessibilityRole="button"
              accessibilityLabel="I Already Have an Account"
              onPress={handleExistingAccount}
              activeOpacity={0.7}
              hitSlop={{ top: 10, bottom: 10, left: 16, right: 16 }}
              style={styles.secondaryTextAction}
            >
              <Text style={[styles.secondaryActionLabel, { fontSize: isTiny320 ? 13.5 : 14.5 }]}>
                I Already Have an Account
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screenRoot: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    overflow: 'hidden',
  },
  decorBackdrop: {
    ...StyleSheet.absoluteFill,
    overflow: 'hidden',
  },
  topLeftArcOuter: {
    position: 'absolute',
    top: -118,
    left: -96,
    width: 220,
    height: 220,
    borderRadius: 110,
    backgroundColor: 'rgba(138, 207, 54, 0.22)',
  },
  topLeftArcInner: {
    position: 'absolute',
    top: -130,
    left: -108,
    width: 190,
    height: 190,
    borderRadius: 95,
    backgroundColor: 'rgba(255, 255, 255, 0.65)',
  },
  bottomRightArc: {
    position: 'absolute',
    bottom: -125,
    right: -90,
    width: 230,
    height: 230,
    borderRadius: 115,
    backgroundColor: 'rgba(138, 207, 54, 0.16)',
  },
  scroll: {
    flex: 1,
    width: '100%',
  },
  scrollContent: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  columnShell: {
    width: '100%',
    flexGrow: 1,
    justifyContent: 'space-between',
    alignSelf: 'center',
  },
  topSection: {
    width: '100%',
    paddingHorizontal: 18,
  },
  skipRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
  },
  skipButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingVertical: 4,
    paddingHorizontal: 4,
  },
  skipLabel: {
    fontSize: 14.5,
    fontWeight: '600',
    color: PRIMARY_TEXT_GREEN,
  },
  logoWrap: {
    alignItems: 'center',
    marginTop: 2,
  },
  pagerStage: {
    overflow: 'hidden',
  },
  pagerScroll: {
    width: '100%',
  },
  slidePage: {
    alignItems: 'stretch',
  },
  copySection: {
    alignItems: 'center',
    paddingHorizontal: 16,
  },
  headline: {
    fontWeight: '800',
    textAlign: 'center',
    letterSpacing: -0.45,
  },
  headlineNavy: {
    color: NAVY,
  },
  headlineGreen: {
    color: BRIGHT_GREEN,
  },
  subtitle: {
    marginTop: 6,
    color: SUBTLE_GREY,
    textAlign: 'center',
    fontWeight: '400',
    minHeight: 38,
  },
  dotsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  dotBase: {
    height: 6,
    borderRadius: 3,
  },
  dotActive: {
    width: 20,
    backgroundColor: BRIGHT_GREEN,
  },
  dotInactive: {
    width: 8,
    backgroundColor: '#DDE2E7',
  },
  heroFrame: {
    width: '100%',
    position: 'relative',
    overflow: 'hidden',
  },
  heroPhoto: {
    width: '100%',
    height: '100%',
  },
  topFadeOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    width: '100%',
  },
  bottomWaveOverlay: {
    position: 'absolute',
    bottom: -1,
    left: 0,
    right: 0,
    width: '100%',
  },
  featureCard: {
    position: 'absolute',
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.96)',
    borderRadius: 15,
    borderWidth: 1,
    borderColor: 'rgba(226, 232, 240, 0.9)',
    gap: 7,
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.12,
    shadowRadius: 10,
    elevation: 4,
  },
  featureIconBox: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  featureTextWrap: {
    justifyContent: 'center',
  },
  featureText: {
    color: NAVY,
    fontWeight: '700',
  },
  actionsSection: {
    width: '100%',
    paddingHorizontal: 24,
    alignItems: 'center',
    gap: 8,
  },
  primaryActionSlot: {
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryActionSpacer: {
    height: 44,
  },
  primaryTextAction: {
    minHeight: 44,
    paddingHorizontal: 18,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  primaryActionLabel: {
    color: PRIMARY_TEXT_GREEN,
    fontWeight: '600',
    letterSpacing: 0.1,
  },
  secondaryTextAction: {
    minHeight: 42,
    paddingHorizontal: 14,
    paddingVertical: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryActionLabel: {
    color: NAVY,
    fontWeight: '500',
  },
});
