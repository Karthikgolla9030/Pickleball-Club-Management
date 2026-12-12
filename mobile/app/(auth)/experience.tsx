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
import { ArrowLeft, ArrowRight, Building2, User } from 'lucide-react-native';
import { safeGoBack } from '@/utils';

const OFFICIAL_LOGO = require('../../assets/pickleball_logo_transparent.png');

const NAVY = '#042C67';
const BRIGHT_GREEN = '#16964B';
const PRIMARY_BTN_GREEN = '#0E6B42';
const SUBTLE_GREY = '#5B6572';

interface ExperienceOptionSpec {
  key: 'player' | 'club';
  title: string;
  description: string;
  ctaLabel: string;
  testIdCard: string;
  testIdButton: string;
  targetRoute: '/(auth)/register' | '/(auth)/register-club';
  accentColor: string;
  badgeBg: string;
  Icon: React.ComponentType<{ size?: number; color?: string; strokeWidth?: number }>;
}

const EXPERIENCE_OPTIONS: readonly ExperienceOptionSpec[] = [
  {
    key: 'player',
    title: 'Player',
    description:
      'Discover clubs, book courts, join leagues and participate in tournaments.',
    ctaLabel: 'Continue as Player',
    testIdCard: 'experience-player-card',
    testIdButton: 'experience-continue-player',
    targetRoute: '/(auth)/register',
    accentColor: PRIMARY_BTN_GREEN,
    badgeBg: '#E7F6EC',
    Icon: User,
  },
  {
    key: 'club',
    title: 'Club',
    description:
      'Register your facility, manage courts, memberships, bookings, leagues and tournaments.',
    ctaLabel: 'Continue as Club',
    testIdCard: 'experience-club-card',
    testIdButton: 'experience-continue-club',
    targetRoute: '/(auth)/register-club',
    accentColor: NAVY,
    badgeBg: '#EAF0FA',
    Icon: Building2,
  },
];

/**
 * Experience Selection Screen:
 * Routes new users cleanly into either Player self-registration (`/(auth)/register`)
 * or Club Facility registration (`/(auth)/register-club`).
 */
export default function ExperienceSelectionScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();

  const shellWidth = Math.min(width, 460);
  const isTiny320 = shellWidth <= 336;
  const isCompact = shellWidth < 375 || height < 700;

  const logoWidth = isTiny320 ? 140 : isCompact ? 156 : 172;
  const logoHeight = Math.round(logoWidth * (322 / 657));

  const handleBack = () => {
    safeGoBack(router, '/(auth)/welcome');
  };

  const handleSelect = (route: '/(auth)/register' | '/(auth)/register-club') => {
    router.push(route as any);
  };

  const handleLogin = () => {
    router.push('/(auth)/login?portal=player' as any);
  };

  return (
    <View style={styles.screenRoot}>
      <StatusBar style="dark" />

      {/* Decorative curved green shapes consistent with onboarding */}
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
            paddingTop: Math.max(insets.top, 12) + (isCompact ? 4 : 10),
            paddingBottom: Math.max(insets.bottom, 16) + 12,
          },
        ]}
        bounces={false}
        showsVerticalScrollIndicator={false}
      >
        <View style={[styles.columnShell, { maxWidth: shellWidth }]}>
          {/* Top Navigation Bar & Official Logo */}
          <View style={styles.topBar}>
            <TouchableOpacity
              testID="experience-back"
              accessibilityRole="button"
              accessibilityLabel="Back to onboarding"
              onPress={handleBack}
              activeOpacity={0.75}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 14 }}
              style={styles.backButton}
            >
              <ArrowLeft size={18} color={NAVY} strokeWidth={2.2} />
              <Text style={styles.backLabel}>Back</Text>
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

          {/* Heading & Description */}
          <View style={[styles.headerCopy, { marginTop: isCompact ? 10 : 16 }]}>
            <Text
              style={[
                styles.headline,
                {
                  fontSize: isTiny320 ? 21 : isCompact ? 23 : 25,
                  lineHeight: isTiny320 ? 28 : isCompact ? 30 : 33,
                },
              ]}
            >
              <Text style={styles.headlineNavy}>How would you like to use </Text>
              <Text style={styles.headlineGreen}>Pickleball?</Text>
            </Text>

            <Text
              style={[
                styles.subtitle,
                {
                  fontSize: isTiny320 ? 13 : 14.5,
                  lineHeight: isTiny320 ? 19 : 21,
                },
              ]}
            >
              Choose the experience that best describes you.
            </Text>
          </View>

          {/* Equally Prominent Selection Cards */}
          <View style={[styles.cardsColumn, { marginTop: isCompact ? 16 : 22 }]}>
            {EXPERIENCE_OPTIONS.map((option) => {
              const IconComponent = option.Icon;
              return (
                <View
                  key={option.key}
                  testID={option.testIdCard}
                  style={[
                    styles.optionCard,
                    {
                      padding: isTiny320 ? 14 : isCompact ? 16 : 18,
                    },
                  ]}
                >
                  <View style={styles.cardHeaderRow}>
                    <View style={[styles.iconBadge, { backgroundColor: option.badgeBg }]}>
                      <IconComponent size={22} color={option.accentColor} strokeWidth={2.2} />
                    </View>
                    <View style={styles.cardTitleBlock}>
                      <Text style={styles.cardTitle}>{option.title}</Text>
                    </View>
                  </View>

                  <Text
                    style={[
                      styles.cardDescription,
                      { fontSize: isTiny320 ? 12.5 : 13.5, lineHeight: isTiny320 ? 18 : 20 },
                    ]}
                  >
                    {option.description}
                  </Text>

                  <TouchableOpacity
                    testID={option.testIdButton}
                    accessibilityRole="button"
                    accessibilityLabel={option.ctaLabel}
                    onPress={() => handleSelect(option.targetRoute)}
                    activeOpacity={0.86}
                    style={[
                      styles.optionCta,
                      {
                        backgroundColor: option.accentColor,
                        height: isCompact ? 45 : 48,
                      },
                    ]}
                  >
                    <Text style={styles.optionCtaText}>{option.ctaLabel}</Text>
                    <ArrowRight size={18} color="#FFFFFF" strokeWidth={2.3} />
                  </TouchableOpacity>
                </View>
              );
            })}
          </View>

          {/* Secondary Login Link */}
          <TouchableOpacity
            testID="experience-existing-account"
            accessibilityRole="button"
            onPress={handleLogin}
            activeOpacity={0.75}
            style={styles.loginFooterLink}
          >
            <Text style={styles.loginFooterText}>
              Already have an account?{' '}
              <Text style={styles.loginFooterHighlight}>Sign In</Text>
            </Text>
          </TouchableOpacity>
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
    top: -120,
    left: -98,
    width: 220,
    height: 220,
    borderRadius: 110,
    backgroundColor: 'rgba(138, 207, 54, 0.22)',
  },
  topLeftArcInner: {
    position: 'absolute',
    top: -132,
    left: -110,
    width: 190,
    height: 190,
    borderRadius: 95,
    backgroundColor: 'rgba(255, 255, 255, 0.65)',
  },
  bottomRightArc: {
    position: 'absolute',
    bottom: -125,
    right: -92,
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
    paddingHorizontal: 18,
  },
  columnShell: {
    width: '100%',
    alignSelf: 'center',
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-start',
  },
  backButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 6,
    paddingHorizontal: 4,
  },
  backLabel: {
    fontSize: 14.5,
    fontWeight: '600',
    color: NAVY,
  },
  logoWrap: {
    alignItems: 'center',
    marginTop: 2,
  },
  headerCopy: {
    alignItems: 'center',
    paddingHorizontal: 8,
  },
  headline: {
    fontWeight: '800',
    textAlign: 'center',
    letterSpacing: -0.4,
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
  cardsColumn: {
    gap: 14,
  },
  optionCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    borderWidth: 1.5,
    borderColor: '#E3EAE6',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.08,
    shadowRadius: 14,
    elevation: 4,
    gap: 12,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  iconBadge: {
    width: 46,
    height: 46,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardTitleBlock: {
    flex: 1,
  },
  cardTitle: {
    fontSize: 18.5,
    fontWeight: '800',
    color: NAVY,
    letterSpacing: -0.2,
  },
  cardDescription: {
    color: SUBTLE_GREY,
    fontWeight: '400',
  },
  optionCta: {
    width: '100%',
    borderRadius: 999,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  optionCtaText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
    letterSpacing: 0.1,
  },
  loginFooterLink: {
    marginTop: 18,
    paddingVertical: 8,
    alignItems: 'center',
  },
  loginFooterText: {
    fontSize: 14,
    color: SUBTLE_GREY,
    fontWeight: '500',
  },
  loginFooterHighlight: {
    color: PRIMARY_BTN_GREEN,
    fontWeight: '700',
  },
});
