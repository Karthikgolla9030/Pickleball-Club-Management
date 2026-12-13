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
const PRIMARY_TEXT_GREEN = '#0E6B42';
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
    accentColor: PRIMARY_TEXT_GREEN,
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
 * Refined Experience Selection Screen:
 * Clean, minimal selection cards routing into existing Player (`/(auth)/register`)
 * or Club Facility (`/(auth)/register-club`) registration workflows.
 */
export default function ExperienceSelectionScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();

  const shellWidth = Math.min(width, 460);
  const isTiny320 = shellWidth <= 336;
  const isCompact = shellWidth < 375 || height < 700;

  const logoWidth = isTiny320 ? 118 : isCompact ? 136 : 154;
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

      {/* Subtle corner accents */}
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
            paddingTop: Math.max(insets.top, 12) + (isTiny320 ? 0 : isCompact ? 4 : 6),
            paddingBottom: Math.max(insets.bottom, 12) + (isTiny320 ? 4 : 12),
          },
        ]}
        bounces={false}
        showsVerticalScrollIndicator={false}
      >
        <View style={[styles.columnShell, { maxWidth: shellWidth }]}>
          {/* Top Navigation Bar */}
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

          {/* Compact Official Logo */}
          <View style={styles.logoWrap}>
            <Image
              source={OFFICIAL_LOGO}
              style={{ width: logoWidth, height: logoHeight }}
              resizeMode="contain"
              accessibilityLabel="Pickleball"
            />
          </View>

          {/* Refined Compact Heading & Description */}
          <View style={[styles.headerCopy, { marginTop: isTiny320 ? 12 : isCompact ? 20 : 28 }]}>
            <Text
              style={[
                styles.headline,
                {
                  fontSize: isTiny320 ? 18.5 : isCompact ? 19.5 : 21,
                  lineHeight: isTiny320 ? 24 : 26,
                },
              ]}
            >
              Choose Your Experience
            </Text>

            <Text
              style={[
                styles.subtitle,
                {
                  fontSize: isTiny320 ? 12.5 : 13.5,
                  lineHeight: isTiny320 ? 18 : 20,
                },
              ]}
            >
              How would you like to use{' '}
              <Text style={styles.subtitleHighlight}>Pickleball?</Text>
            </Text>
          </View>

          {/* Minimal, Balanced Selection Panels with Bottom-Right Text Actions */}
          <View style={[styles.cardsColumn, { marginTop: isTiny320 ? 10 : isCompact ? 14 : 18, gap: isTiny320 ? 10 : 12 }]}>
            {EXPERIENCE_OPTIONS.map((option) => {
              const IconComponent = option.Icon;
              return (
                <View
                  key={option.key}
                  testID={option.testIdCard}
                  style={[
                    styles.optionCard,
                    {
                      paddingHorizontal: isTiny320 ? 14 : 18,
                      paddingVertical: isTiny320 ? 11 : 16,
                      gap: isTiny320 ? 7 : 10,
                    },
                  ]}
                >
                  <View style={styles.cardHeaderRow}>
                    <View style={[styles.iconBadge, { backgroundColor: option.badgeBg }]}>
                      <IconComponent size={20} color={option.accentColor} strokeWidth={2.2} />
                    </View>
                    <Text style={styles.cardTitle}>{option.title}</Text>
                  </View>

                  <Text
                    style={[
                      styles.cardDescription,
                      {
                        fontSize: isTiny320 ? 12.5 : 13.5,
                        lineHeight: isTiny320 ? 18 : 19.5,
                      },
                    ]}
                  >
                    {option.description}
                  </Text>

                  <View style={styles.cardActionRow}>
                    <TouchableOpacity
                      testID={option.testIdButton}
                      accessibilityRole="button"
                      accessibilityLabel={option.ctaLabel}
                      onPress={() => handleSelect(option.targetRoute)}
                      activeOpacity={0.7}
                      hitSlop={{ top: 12, bottom: 12, left: 24, right: 12 }}
                      style={styles.cardTextAction}
                    >
                      <Text style={[styles.cardTextActionLabel, { color: option.accentColor }]}>
                        {option.ctaLabel}
                      </Text>
                      <ArrowRight size={16} color={option.accentColor} strokeWidth={2.2} />
                    </TouchableOpacity>
                  </View>
                </View>
              );
            })}
          </View>

          {/* Subtle Centered Login Action */}
          <TouchableOpacity
            testID="experience-existing-account"
            accessibilityRole="button"
            accessibilityLabel="Already have an account? Sign In"
            onPress={handleLogin}
            activeOpacity={0.7}
            hitSlop={{ top: 10, bottom: 10, left: 16, right: 16 }}
            style={[styles.loginFooterLink, { marginTop: isTiny320 ? 10 : 18 }]}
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
    justifyContent: 'flex-start',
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
    fontWeight: '600',
    color: NAVY,
    textAlign: 'center',
    letterSpacing: -0.25,
  },
  subtitle: {
    marginTop: 4,
    color: SUBTLE_GREY,
    textAlign: 'center',
    fontWeight: '400',
  },
  subtitleHighlight: {
    color: BRIGHT_GREEN,
    fontWeight: '600',
  },
  cardsColumn: {
    gap: 12,
  },
  optionCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.06,
    shadowRadius: 12,
    elevation: 2,
    gap: 10,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
  },
  iconBadge: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: NAVY,
    letterSpacing: -0.2,
  },
  cardDescription: {
    color: SUBTLE_GREY,
    fontWeight: '400',
  },
  cardActionRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    marginTop: 2,
  },
  cardTextAction: {
    minHeight: 36,
    paddingVertical: 4,
    paddingHorizontal: 4,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  cardTextActionLabel: {
    fontSize: 14,
    fontWeight: '600',
  },
  loginFooterLink: {
    marginTop: 18,
    minHeight: 42,
    paddingVertical: 8,
    paddingHorizontal: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  loginFooterText: {
    fontSize: 14,
    color: SUBTLE_GREY,
    fontWeight: '400',
  },
  loginFooterHighlight: {
    color: PRIMARY_TEXT_GREEN,
    fontWeight: '600',
  },
});
