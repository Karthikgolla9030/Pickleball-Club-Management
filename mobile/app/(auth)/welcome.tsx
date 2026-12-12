import React from 'react';
import {
  Image,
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
  Trophy,
  Users,
} from 'lucide-react-native';

const OFFICIAL_LOGO = require('../../assets/pickleball_logo_transparent.png');
const HERO_PLAYERS_PHOTO = require('../../assets/onboarding_hero_players.jpg');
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

const FEATURE_HIGHLIGHTS: readonly FeatureHighlightSpec[] = [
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
];

/**
 * Pickleball Branded Onboarding Entry Screen.
 * Shown first to new or logged-out users before entering existing registration or login flows.
 */
export default function OnboardingWelcomeScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();

  const shellWidth = Math.min(width, 440);
  const isTiny320 = shellWidth <= 336;
  const isCompact = shellWidth < 375 || height < 700;

  const logoWidth = isTiny320 ? 152 : isCompact ? 168 : 186;
  const logoHeight = Math.round(logoWidth * (322 / 657));

  const isWideDesktop = width > 520;
  const heroHeight = Math.max(
    196,
    Math.min(296, Math.round(shellWidth * 0.69), Math.round(height * (isCompact ? 0.33 : 0.365)))
  );
  const waveHeight = Math.round(heroHeight * 0.21);
  const topFadeHeight = Math.round(heroHeight * 0.24);

  const cardHorizontalInset = isTiny320 ? 8 : 12;
  const cardIconSize = isTiny320 ? 16 : isCompact ? 18 : 20;
  const cardFontSize = isTiny320 ? 10.5 : isCompact ? 11.5 : 12.5;
  const buttonHeight = isCompact ? 48 : 53;

  const handleGetStarted = () => {
    router.push('/(auth)/register' as any);
  };

  const handleExistingAccount = () => {
    router.push('/(auth)/login?portal=player' as any);
  };

  const handleSkip = () => {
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
                accessibilityLabel="Skip onboarding to Sign In"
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

          {/* Copy + Three Page Indicators */}
          <View style={[styles.copySection, { marginTop: isCompact ? 8 : 12 }]}>
            <Text
              style={[
                styles.headline,
                {
                  fontSize: isTiny320 ? 21 : isCompact ? 23.5 : 26,
                  lineHeight: isTiny320 ? 27 : isCompact ? 30 : 33,
                },
              ]}
            >
              <Text style={styles.headlineNavy}>Manage. </Text>
              <Text style={styles.headlineGreen}>Play. </Text>
              <Text style={styles.headlineNavy}>Compete.</Text>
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
              {'All in one platform for players, clubs\nand tournaments.'}
            </Text>

            <View style={[styles.dotsRow, { marginTop: isCompact ? 10 : 14 }]} accessibilityLabel="Onboarding step 1 of 3">
              <View style={[styles.dotBase, styles.dotActive]} />
              <View style={[styles.dotBase, styles.dotInactive]} />
              <View style={[styles.dotBase, styles.dotInactive]} />
            </View>
          </View>

          {/* Central Court Photo + Curved Green Lower Border + Four Floating Feature Cards */}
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
              source={HERO_PLAYERS_PHOTO}
              style={styles.heroPhoto}
              resizeMode="cover"
              accessibilityLabel="Players competing on a pickleball court"
            />

            {/* Top soft fade into white canvas */}
            <Image
              source={TOP_FADE_OVERLAY}
              style={[styles.topFadeOverlay, { height: topFadeHeight }]}
              resizeMode="stretch"
            />

            {/* Bottom curved lime-green border + white blend */}
            <Image
              source={BOTTOM_WAVE_OVERLAY}
              style={[styles.bottomWaveOverlay, { height: waveHeight }]}
              resizeMode="stretch"
            />

            {/* Four Floating Feature Highlight Cards */}
            {FEATURE_HIGHLIGHTS.map((item) => {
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
                      paddingHorizontal: isTiny320 ? 8 : isCompact ? 10 : 12,
                      paddingVertical: isTiny320 ? 6 : isCompact ? 7 : 8,
                    },
                  ]}
                >
                  <View style={styles.featureIconBox}>
                    <IconComponent size={cardIconSize} color={BRIGHT_GREEN} strokeWidth={2.2} />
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

          {/* Bottom Pill Action Buttons */}
          <View style={[styles.actionsSection, { marginTop: isCompact ? 12 : 18 }]}>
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
  copySection: {
    alignItems: 'center',
    paddingHorizontal: 20,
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
    backgroundColor: '#DCE2E7',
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
    gap: 8,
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
