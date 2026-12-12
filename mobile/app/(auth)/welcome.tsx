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
  ArrowLeft,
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
const PRIMARY_BTN_GREEN = '#0E6B42';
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
 * Three-Slide Branded Pickleball Onboarding Screen:
 *  - Slide 1: Manage. Play. Compete. (Platform overview)
 *  - Slide 2: Your Game. Your Community. (Player highlights)
 *  - Slide 3: Your Club. One Platform. (Club management highlights)
 * Supports horizontal swipe, interactive indicator dots, and step controls.
 * Both Skip and Get Started route into Experience Selection (`/(auth)/experience`).
 */
export default function OnboardingWelcomeScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();

  const pagerRef = useRef<ScrollView>(null);
  const dragStartXRef = useRef<number | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);

  const shellWidth = Math.min(width, 440);
  const isTiny320 = shellWidth <= 336;
  const isCompact = shellWidth < 375 || height < 700;
  const isWideDesktop = width > 520;

  const logoWidth = isTiny320 ? 152 : isCompact ? 168 : 186;
  const logoHeight = Math.round(logoWidth * (322 / 657));

  const heroHeight = Math.max(
    188,
    Math.min(292, Math.round(shellWidth * 0.68), Math.round(height * (isCompact ? 0.32 : 0.355)))
  );
  const waveHeight = Math.round(heroHeight * 0.21);
  const topFadeHeight = Math.round(heroHeight * 0.24);

  const cardHorizontalInset = isTiny320 ? 8 : 12;
  const cardIconSize = isTiny320 ? 15.5 : isCompact ? 17.5 : 19.5;
  const cardFontSize = isTiny320 ? 10 : isCompact ? 11 : 12;
  const buttonHeight = isCompact ? 48 : 53;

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

  // Keep slide position crisp across viewport resizes/rotations
  useEffect(() => {
    pagerRef.current?.scrollTo({
      x: activeIndex * shellWidth,
      y: 0,
      animated: false,
    });
  }, [shellWidth, activeIndex]);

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

  // Support optional horizontal pointer drag swipe on desktop browsers
  const webDragProps =
    Platform.OS === 'web'
      ? {
          onPointerDown: (e: { nativeEvent?: { pageX?: number }; clientX?: number }) => {
            dragStartXRef.current = e.clientX ?? e.nativeEvent?.pageX ?? null;
          },
          onPointerUp: (e: { nativeEvent?: { pageX?: number }; clientX?: number }) => {
            const startX = dragStartXRef.current;
            dragStartXRef.current = null;
            if (startX === null) return;
            const endX = e.clientX ?? e.nativeEvent?.pageX ?? startX;
            const deltaX = endX - startX;
            if (Math.abs(deltaX) > 42) {
              goToSlide(deltaX < 0 ? activeIndex + 1 : activeIndex - 1);
            }
          },
        }
      : {};

  const handleGetStarted = () => {
    router.push('/(auth)/experience' as any);
  };

  const handleSkip = () => {
    router.push('/(auth)/experience' as any);
  };

  const handleExistingAccount = () => {
    router.push('/(auth)/login?portal=player' as any);
  };

  return (
    <View style={styles.screenRoot}>
      <StatusBar style="dark" />

      {/* Decorative curved green shapes anchored cleanly in corners */}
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
            paddingBottom: Math.max(insets.bottom, 14) + (isCompact ? 6 : 12),
          },
        ]}
        bounces={false}
        showsVerticalScrollIndicator={false}
      >
        <View style={[styles.columnShell, { maxWidth: shellWidth }]}>
          {/* Top Header: Skip + Official Centered Logo */}
          <View style={styles.topSection}>
            <View style={styles.skipRow}>
              <TouchableOpacity
                testID="onboarding-skip"
                accessibilityRole="button"
                accessibilityLabel="Skip onboarding to Experience Selection"
                onPress={handleSkip}
                activeOpacity={0.7}
                hitSlop={{ top: 10, bottom: 10, left: 14, right: 10 }}
                style={styles.skipButton}
              >
                <Text style={styles.skipLabel}>Skip</Text>
                <ChevronRight size={16} color={PRIMARY_BTN_GREEN} strokeWidth={2.4} />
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
          <View style={[styles.pagerStage, { width: shellWidth }]} {...webDragProps}>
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
              style={styles.pagerScroll}
            >
              {ONBOARDING_SLIDES.map((slide, slideIdx) => (
                <View
                  key={slide.key}
                  testID={`onboarding-slide-${slideIdx}`}
                  style={[styles.slidePage, { width: shellWidth }]}
                >
                  {/* Slide Headline & Subtitle */}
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

                  {/* Three Interactive Indicators Positioned Consistently */}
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
                          accessibilityRole="button"
                          accessibilityLabel={`Go to slide ${dotIdx + 1}`}
                          onPress={() => goToSlide(dotIdx)}
                          activeOpacity={0.75}
                          hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
                          style={[
                            styles.dotBase,
                            isActive ? styles.dotActive : styles.dotInactive,
                          ]}
                        />
                      );
                    })}
                  </View>

                  {/* Central Court Visual + Lower Green Curve + Four Feature Highlight Cards */}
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

          {/* Bottom Navigation Controls Matching Active Slide */}
          <View style={[styles.actionsSection, { marginTop: isCompact ? 12 : 18 }]}>
            {activeIndex === 0 && (
              <TouchableOpacity
                testID="onboarding-get-started"
                accessibilityRole="button"
                accessibilityLabel="Get Started"
                onPress={handleGetStarted}
                activeOpacity={0.88}
                style={[styles.primaryButton, { height: buttonHeight }]}
              >
                <Text style={styles.primaryButtonText}>Get Started</Text>
                <View style={styles.primaryArrowWrap}>
                  <ArrowRight size={20} color="#FFFFFF" strokeWidth={2.4} />
                </View>
              </TouchableOpacity>
            )}

            {activeIndex === 1 && (
              <View style={styles.splitButtonRow}>
                <TouchableOpacity
                  testID="onboarding-prev"
                  accessibilityRole="button"
                  accessibilityLabel="Previous slide"
                  onPress={() => goToSlide(0)}
                  activeOpacity={0.82}
                  style={[styles.prevButton, { height: buttonHeight }]}
                >
                  <ArrowLeft size={18} color={PRIMARY_BTN_GREEN} strokeWidth={2.3} />
                  <Text style={styles.prevButtonText}>Previous</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  testID="onboarding-next"
                  accessibilityRole="button"
                  accessibilityLabel="Next slide"
                  onPress={() => goToSlide(2)}
                  activeOpacity={0.88}
                  style={[styles.nextButton, { height: buttonHeight }]}
                >
                  <Text style={styles.primaryButtonText}>Next</Text>
                  <ArrowRight size={19} color="#FFFFFF" strokeWidth={2.4} />
                </TouchableOpacity>
              </View>
            )}

            {activeIndex === 2 && (
              <View style={styles.splitButtonRow}>
                <TouchableOpacity
                  testID="onboarding-prev"
                  accessibilityRole="button"
                  accessibilityLabel="Previous slide"
                  onPress={() => goToSlide(1)}
                  activeOpacity={0.82}
                  style={[styles.prevButton, { height: buttonHeight }]}
                >
                  <ArrowLeft size={18} color={PRIMARY_BTN_GREEN} strokeWidth={2.3} />
                  <Text style={styles.prevButtonText}>Previous</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  testID="onboarding-get-started"
                  accessibilityRole="button"
                  accessibilityLabel="Get Started"
                  onPress={handleGetStarted}
                  activeOpacity={0.88}
                  style={[styles.nextButton, { height: buttonHeight }]}
                >
                  <Text style={styles.primaryButtonText}>Get Started</Text>
                  <ArrowRight size={19} color="#FFFFFF" strokeWidth={2.4} />
                </TouchableOpacity>
              </View>
            )}

            <TouchableOpacity
              testID="onboarding-existing-account"
              accessibilityRole="button"
              accessibilityLabel="I Already Have an Account"
              onPress={handleExistingAccount}
              activeOpacity={0.82}
              style={[styles.secondaryButton, { height: buttonHeight - 2 }]}
            >
              <Text style={styles.secondaryButtonText}>I Already Have an Account</Text>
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
    color: PRIMARY_BTN_GREEN,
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
    paddingHorizontal: 22,
    gap: 12,
  },
  splitButtonRow: {
    flexDirection: 'row',
    gap: 10,
    width: '100%',
  },
  prevButton: {
    flex: 0.85,
    borderRadius: 999,
    backgroundColor: '#FFFFFF',
    borderWidth: 1.5,
    borderColor: PRIMARY_BTN_GREEN,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  prevButtonText: {
    color: PRIMARY_BTN_GREEN,
    fontSize: 15,
    fontWeight: '700',
  },
  nextButton: {
    flex: 1.25,
    borderRadius: 999,
    backgroundColor: PRIMARY_BTN_GREEN,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    shadowColor: PRIMARY_BTN_GREEN,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.22,
    shadowRadius: 8,
    elevation: 3,
  },
  primaryButton: {
    width: '100%',
    borderRadius: 999,
    backgroundColor: PRIMARY_BTN_GREEN,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
    shadowColor: PRIMARY_BTN_GREEN,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.22,
    shadowRadius: 8,
    elevation: 3,
  },
  primaryButtonText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
    letterSpacing: 0.1,
  },
  primaryArrowWrap: {
    position: 'absolute',
    right: 22,
  },
  secondaryButton: {
    width: '100%',
    borderRadius: 999,
    backgroundColor: '#FFFFFF',
    borderWidth: 1.5,
    borderColor: PRIMARY_BTN_GREEN,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryButtonText: {
    color: PRIMARY_BTN_GREEN,
    fontSize: 15,
    fontWeight: '700',
  },
});
