/**
 * Aught2 Pickleball — Player Home Dashboard
 *
 * Implements the Player Home Dashboard redesign matching the reference design:
 *   1. Header: Pickleball logo on left, Hamburger Menu + Notification bell with unread badge on right.
 *   2. Promotional Ads (if any eligible) + Permanent Tournament & League Navigation Banners.
 *   3. Upcoming Activities: Multi-club discovery preview.
 *   4. Your Next Booking: Conditional (only if valid upcoming booking exists).
 *   5. Discover More: Always visible, "Improve Your Game" with lessons/coaching link.
 *   6. Fixed Bottom Navigation: Home, Bookings, Central Book (+), Events, Profile.
 */

import React, { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  Building2,
  Calendar,
  CalendarHeart,
  ChevronRight,
  Clock,
  Compass,
  GraduationCap,
  MapPin,
  Medal,
  Menu,
  Sparkles,
  Store,
  Trophy,
} from 'lucide-react-native';

import { AppText, HomeNavigationBanners } from '@/components';
import {
  useAuth,
  usePlatformBranding,
  usePlayerBookings,
  usePlatformBanners,
  useUniversalPromotionalAds,
  useUnreadNotificationCount,
  useUpcomingActivities,
} from '@/hooks';
import { useDrawerStore } from '@/navigation';
import { Colors } from '@/theme';
import { formatCurrency, resolveMediaUrl } from '@/utils';
import type { Booking, UpcomingActivityItem } from '@/types';

const EXPLORE_CLUBS_CARD_BG = require('../../assets/home/explore_clubs_bg.jpg');
const IMPROVE_GAME_CARD_BG = require('../../assets/home/improve_game_bg.jpg');

type DiscoverFilterKey = 'all' | 'tournament' | 'league' | 'event' | 'lesson';

const DISCOVER_FILTERS: { key: DiscoverFilterKey; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'tournament', label: 'Tournaments' },
  { key: 'league', label: 'Leagues' },
  { key: 'event', label: 'Events' },
  { key: 'lesson', label: 'Lessons' },
];

const EMPTY_FILTER_MESSAGES: Record<DiscoverFilterKey, { title: string; subtitle?: string }> = {
  all: {
    title: 'No discoverable games available right now.',
  },
  tournament: {
    title: 'No tournaments available right now.',
    subtitle: 'New public and club tournaments will appear here as soon as registration opens.',
  },
  league: {
    title: 'No leagues available right now.',
    subtitle: 'Weekly club leagues and competitive seasons will appear here once published.',
  },
  event: {
    title: 'No events available right now.',
    subtitle: 'Upcoming club socials, mixers, and community events will appear here.',
  },
  lesson: {
    title: 'No lessons available right now.',
    subtitle: 'Published coaching sessions and clinics will appear here when open for booking.',
  },
};

// ─── Helpers ──────────────────────────────────────────────────────────────────

function formatBookingDate(dateString: string) {
  try {
    const d = new Date(dateString);
    const days = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
    const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
    return {
      dayOfWeek: days[d.getDay()],
      dayOfMonth: String(d.getDate()),
      monthYear: `${months[d.getMonth()]} ${d.getFullYear()}`,
    };
  } catch {
    return { dayOfWeek: 'DAY', dayOfMonth: '--', monthYear: '' };
  }
}

function formatTimeRange(startStr: string, endStr: string): string {
  try {
    const s = new Date(startStr);
    const e = new Date(endStr);
    const formatTime = (d: Date) => {
      let hours = d.getHours();
      const minutes = d.getMinutes();
      const ampm = hours >= 12 ? 'PM' : 'AM';
      hours = hours % 12;
      hours = hours ? hours : 12;
      const minStr = minutes < 10 ? `0${minutes}` : String(minutes);
      return `${hours}:${minStr} ${ampm}`;
    };
    return `${formatTime(s)} – ${formatTime(e)}`;
  } catch {
    return '';
  }
}

function getActivityBadgeInfo(type: string) {
  switch (type) {
    case 'tournament':
      return {
        label: 'Tournament',
        icon: Trophy,
        bg: '#FEF3C7',
        color: '#D97706',
      };
    case 'league':
      return {
        label: 'League',
        icon: Medal,
        bg: '#E0E7FF',
        color: '#4338CA',
      };
    case 'event':
      return {
        label: 'Event',
        icon: CalendarHeart,
        bg: '#DCFCE7',
        color: '#15803D',
      };
    case 'lesson':
      return {
        label: 'Lesson',
        icon: GraduationCap,
        bg: '#EBF3FE',
        color: '#2563EB',
      };
    default:
      return {
        label: 'Activity',
        icon: Sparkles,
        bg: '#E2ECE6',
        color: '#176B57',
      };
  }
}

function getStatusPillStyle(statusLabel: string, isRegistered: boolean) {
  const norm = statusLabel.toLowerCase();
  if (isRegistered || norm.includes('open') || norm === 'available') {
    return {
      bg: '#DCFCE7',
      text: '#15803D',
    };
  }
  if (norm.includes('progress') || norm.includes('playoff') || norm === 'upcoming' || norm.includes('soon')) {
    return {
      bg: '#E0F2FE',
      text: '#0369A1',
    };
  }
  return {
    bg: '#F1F5F9',
    text: '#475569',
  };
}

function formatDiscoverDateRange(startIso: string, endIso?: string | null, includeTime = false): string {
  try {
    const s = new Date(startIso);
    if (isNaN(s.getTime())) return startIso;

    const weekday = s.toLocaleDateString('en-US', { weekday: 'short' });
    const day = s.getDate();
    const month = s.toLocaleDateString('en-US', { month: 'short' });
    const startPart = `${weekday}, ${day} ${month}`;

    if (includeTime) {
      const startTime = s.toLocaleTimeString('en-US', {
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
      });
      if (endIso) {
        const e = new Date(endIso);
        if (!isNaN(e.getTime())) {
          const sameDay =
            s.getFullYear() === e.getFullYear() &&
            s.getMonth() === e.getMonth() &&
            s.getDate() === e.getDate();
          const endTime = e.toLocaleTimeString('en-US', {
            hour: 'numeric',
            minute: '2-digit',
            hour12: true,
          });
          if (sameDay) {
            return `${startPart} · ${startTime} – ${endTime}`;
          }
        }
      }
      return `${startPart} · ${startTime}`;
    }

    if (endIso) {
      const e = new Date(endIso);
      if (!isNaN(e.getTime())) {
        const sameDay =
          s.getFullYear() === e.getFullYear() &&
          s.getMonth() === e.getMonth() &&
          s.getDate() === e.getDate();
        if (!sameDay) {
          const endWeekday = e.toLocaleDateString('en-US', { weekday: 'short' });
          const endDay = e.getDate();
          const endMonth = e.toLocaleDateString('en-US', { month: 'short' });
          return `${startPart} – ${endWeekday}, ${endDay} ${endMonth}`;
        }
      }
    }

    return startPart;
  } catch {
    return startIso;
  }
}

function ActivityThumb({
  imageUrl,
  bg,
  color,
  IconComponent,
}: {
  imageUrl?: string | null;
  bg: string;
  color: string;
  IconComponent: React.ComponentType<any>;
}) {
  const [failed, setFailed] = useState(false);
  const uri = resolveMediaUrl(imageUrl);

  if (uri && !failed) {
    return (
      <Image
        source={{ uri }}
        style={styles.activityThumbnail}
        resizeMode="cover"
        onError={() => setFailed(true)}
      />
    );
  }

  return (
    <View style={[styles.activityThumbnailFallback, { backgroundColor: bg }]}>
      <IconComponent size={24} color={color} strokeWidth={1.9} />
    </View>
  );
}

// ─── Main Screen Component ───────────────────────────────────────────────────

export default function PlayerHomeScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { width: viewportWidth } = useWindowDimensions();
  const isCompactFeature = viewportWidth < 360;
  const isMediumFeature = viewportWidth < 380;
  const openDrawer = useDrawerStore((s) => s.openDrawer);

  const { platformName, maintenanceMode } = usePlatformBranding();
  const { refetch: refetchPlatformBanners } = usePlatformBanners();

  const [discoverFilter, setDiscoverFilter] = useState<DiscoverFilterKey>('all');

  // 1. Next Booking (real authenticated player bookings)
  const {
    bookings,
    isLoading: isBookingsLoading,
    refetch: refetchBookings,
  } = usePlayerBookings({ upcomingOnly: true });

  // 2. Discover Games strictly scoped to clubs where this player holds an active membership
  const {
    activities: discoverActivities,
    isLoading: isActivitiesLoading,
    isError: isActivitiesError,
    refetch: refetchUpcomingActivities,
  } = useUpcomingActivities({
    activity_type: discoverFilter === 'all' ? undefined : discoverFilter,
    include_public: false,
    limit: 6,
  });

  // 3. Real-time Unread Notifications
  const { data: unreadNotifsCount } = useUnreadNotificationCount();

  // 4. Universal Promotional Ads Carousel (aggregating eligible ads from all active clubs)
  const {
    ads: universalAds,
    refetch: refetchUniversalAds,
  } = useUniversalPromotionalAds();

  useFocusEffect(
    useCallback(() => {
      refetchPlatformBanners();
      refetchUpcomingActivities();
    }, [refetchPlatformBanners, refetchUpcomingActivities])
  );

  // ─── Compute Next Upcoming Booking ─────────────────────────────────────────
  const nextBooking: Booking | null = useMemo(() => {
    if (!bookings || bookings.length === 0) return null;
    const now = Date.now();
    const valid = bookings.filter((b) => {
      if (b.status === 'cancelled') return false;
      const endTime = new Date(b.end_at).getTime();
      return endTime > now;
    });
    if (valid.length === 0) return null;
    valid.sort(
      (a, b) => new Date(a.start_at).getTime() - new Date(b.start_at).getTime()
    );
    return valid[0] || null;
  }, [bookings]);

  const handleActivityPress = (activity: UpcomingActivityItem) => {
    switch (activity.activity_type) {
      case 'tournament':
        router.push({
          pathname: '/player/tournament-details',
          params: { id: activity.id, discover: '1' },
        } as any);
        break;
      case 'league':
        router.push({
          pathname: '/player/league-details',
          params: { id: activity.id, discover: '1' },
        } as any);
        break;
      case 'event':
        router.push({
          pathname: '/player/events',
          params: { id: activity.id, clubId: activity.club_id },
        } as any);
        break;
      case 'lesson':
        router.push({
          pathname: '/player/lessons',
          params: { id: activity.id, clubId: activity.club_id, discover: '1' },
        } as any);
        break;
      default:
        router.push('/player/upcoming-activities' as any);
    }
  };

  const handleViewAllDiscover = () => {
    router.push({
      pathname: '/player/upcoming-activities',
      params: discoverFilter === 'all' ? {} : { filter: discoverFilter },
    } as any);
  };

  const handleRefresh = async () => {
    await Promise.all([
      refetchBookings(),
      refetchUpcomingActivities(),
      refetchUniversalAds(),
      refetchPlatformBanners(),
    ]);
  };

  return (
    <View style={styles.screen}>
      {/* ─── 1. FIXED TOP BAR / HEADER (Does not scroll) ───────────────────── */}
      <View
        style={[
          styles.header,
          {
            paddingTop: Math.max(insets.top, 12) + 4,
          },
        ]}
      >
        {/* Platform Logo on Left */}
        <View style={styles.headerLogoContainer}>
          <Image
            source={require('../../assets/pickleball_logo_transparent.png')}
            style={styles.logoImage}
            resizeMode="contain"
            accessibilityLabel={platformName || 'Platform'}
          />
        </View>

        {/* Action Icons on Right */}
        <View style={styles.headerActions}>
          <Pressable
            onPress={openDrawer}
            style={styles.headerIconButton}
            hitSlop={8}
            accessibilityLabel="Open menu"
            accessibilityRole="button"
          >
            <Menu size={22} color="#102B2A" strokeWidth={2.2} />
          </Pressable>

          <Pressable
            onPress={() => router.push('/player/notifications' as any)}
            style={styles.headerIconButton}
            hitSlop={8}
            accessibilityLabel="Notifications"
            accessibilityRole="button"
          >
            <Bell size={22} color="#102B2A" strokeWidth={2.2} />
            {/* Real-Time Notification Unread Dot */}
            {(unreadNotifsCount ?? 0) > 0 && <View style={styles.notificationBadgeDot} />}
          </Pressable>
        </View>
      </View>

      <ScrollView
        contentContainerStyle={[
          styles.scrollContainer,
          {
            paddingTop: 12,
            paddingBottom: Math.max(insets.bottom + 28, 36),
          },
        ]}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={isBookingsLoading}
            onRefresh={handleRefresh}
            tintColor={Colors.brand.primary}
          />
        }
      >
        {/* ─── 0. PLATFORM MAINTENANCE NOTICE ─────────────────────────────────── */}
        {maintenanceMode && (
          <View style={styles.maintenanceBanner}>
            <AlertTriangle size={18} color="#B45309" strokeWidth={2.2} />
            <View style={styles.maintenanceBannerTextCol}>
              <AppText style={styles.maintenanceBannerTitle}>Platform Maintenance in Progress</AppText>
              <AppText style={styles.maintenanceBannerSub}>
                Scheduled infrastructure operations are underway. Some services may experience temporary delays.
              </AppText>
            </View>
          </View>
        )}

        {/* ─── 1. WELCOME SECTION + LOCATION PILL ───────────────────────────── */}
        <View style={styles.welcomeBlock} testID="player-welcome-section">
          <View style={styles.welcomeRow}>
            <View style={styles.welcomeTextCol}>
              <AppText style={styles.welcomeSub}>Welcome back,</AppText>
              <AppText style={styles.welcomeMain}>Ready to play?</AppText>
            </View>

            {/* Right Location Tag Pill */}
            <View style={styles.locationPill}>
              <MapPin size={13} color="#18794E" strokeWidth={2.4} />
              <View style={styles.locationTextStack}>
                <AppText style={styles.locationTitle}>Good People</AppText>
                <AppText style={styles.locationSubtitle}>Great Games</AppText>
              </View>
            </View>
          </View>
        </View>

        {/* ─── 2. UNIFIED CAROUSEL: PROMOTIONAL ADS (IF ANY) -> TOURNAMENTS -> LEAGUES */}
        <View style={styles.bannerStack}>
          <HomeNavigationBanners
            portal="player"
            ads={universalAds}
            showClubAttribution
            cardWidthRatio={0.93}
          />
        </View>

        {/* ─── 3. QUICK FEATURE CARDS: EXPLORE CLUBS & IMPROVE YOUR GAME ───── */}
        <View
          style={[
            styles.featureCardsRow,
            isCompactFeature && styles.featureCardsRowCompact,
          ]}
          testID="home-feature-cards-row"
        >
          {/* Left Card: Explore Clubs */}
          <Pressable
            style={({ pressed }) => [
              styles.featureCard,
              styles.exploreFeatureCard,
              {
                height: isCompactFeature ? 104 : isMediumFeature ? 114 : 122,
                paddingHorizontal: isCompactFeature ? 9 : 10,
                paddingTop: isCompactFeature ? 10 : 12,
              },
              pressed && styles.cardPressed,
            ]}
            onPress={() => router.push('/player/explore-clubs' as any)}
            accessibilityRole="button"
            accessibilityLabel="Explore Clubs"
            testID="explore-clubs-card"
          >
            <Image
              source={EXPLORE_CLUBS_CARD_BG}
              style={styles.featureCardBgImage}
              resizeMode="cover"
            />
            <View
              style={[
                styles.featureCardHeader,
                { gap: isCompactFeature ? 5 : 6 },
              ]}
            >
              <View
                style={[
                  styles.featureIconCircle,
                  styles.exploreIconCircle,
                  isCompactFeature
                    ? styles.featureIconCircleCompact
                    : isMediumFeature
                      ? styles.featureIconCircleMedium
                      : null,
                ]}
              >
                <Store
                  size={isCompactFeature ? 14 : 16}
                  color="#168049"
                  strokeWidth={2.1}
                />
              </View>
              <AppText
                style={[
                  styles.featureCardTitle,
                  isCompactFeature
                    ? styles.featureCardTitleCompact
                    : isMediumFeature
                      ? styles.featureCardTitleMedium
                      : null,
                ]}
              >
                {'Explore\nClubs'}
              </AppText>
              <View
                style={[
                  styles.featureArrowCircle,
                  isCompactFeature
                    ? styles.featureArrowCircleCompact
                    : isMediumFeature
                      ? styles.featureArrowCircleMedium
                      : null,
                ]}
              >
                <ArrowRight
                  size={isCompactFeature ? 12 : isMediumFeature ? 13 : 14}
                  color="#0F2922"
                  strokeWidth={2.2}
                />
              </View>
            </View>
          </Pressable>

          {/* Right Card: Improve Your Game */}
          <Pressable
            style={({ pressed }) => [
              styles.featureCard,
              styles.improveFeatureCard,
              {
                height: isCompactFeature ? 104 : isMediumFeature ? 114 : 122,
                paddingHorizontal: isCompactFeature ? 9 : 10,
                paddingTop: isCompactFeature ? 10 : 12,
              },
              pressed && styles.cardPressed,
            ]}
            onPress={() => router.push('/player/lessons' as any)}
            accessibilityRole="button"
            accessibilityLabel="Improve Your Game"
            testID="improve-your-game-row"
          >
            <Image
              source={IMPROVE_GAME_CARD_BG}
              style={styles.featureCardBgImage}
              resizeMode="cover"
            />
            <View
              style={[
                styles.featureCardHeader,
                { gap: isCompactFeature ? 5 : 6 },
              ]}
            >
              <View
                style={[
                  styles.featureIconCircle,
                  styles.improveIconCircle,
                  isCompactFeature
                    ? styles.featureIconCircleCompact
                    : isMediumFeature
                      ? styles.featureIconCircleMedium
                      : null,
                ]}
              >
                <GraduationCap
                  size={isCompactFeature ? 14 : 16}
                  color="#D97706"
                  strokeWidth={2.1}
                />
              </View>
              <AppText
                style={[
                  styles.featureCardTitle,
                  isCompactFeature
                    ? styles.featureCardTitleCompact
                    : isMediumFeature
                      ? styles.featureCardTitleMedium
                      : null,
                ]}
              >
                {'Improve\nYour Game'}
              </AppText>
              <View
                style={[
                  styles.featureArrowCircle,
                  isCompactFeature
                    ? styles.featureArrowCircleCompact
                    : isMediumFeature
                      ? styles.featureArrowCircleMedium
                      : null,
                ]}
              >
                <ArrowRight
                  size={isCompactFeature ? 12 : isMediumFeature ? 13 : 14}
                  color="#0F2922"
                  strokeWidth={2.2}
                />
              </View>
            </View>
          </Pressable>
        </View>

        {/* ─── 4. DISCOVER GAMES (Multi-Club Public & Member Discovery) ──────── */}
        <View style={styles.sectionContainer} testID="discover-games-section">
          <View style={styles.sectionHeaderRow}>
            <AppText style={styles.sectionTitle}>Discover Games</AppText>
            <Pressable
              onPress={handleViewAllDiscover}
              hitSlop={8}
              style={styles.viewAllRow}
              accessibilityRole="button"
              accessibilityLabel="View all discoverable games"
              testID="discover-games-view-all"
            >
              <AppText style={styles.viewAllText}>View All →</AppText>
            </Pressable>
          </View>

          {/* Horizontal Text-Only Filter Pills inside Soft Mint Container */}
          <View style={styles.filterTabsContainer}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={styles.filterTabsScrollView}
              contentContainerStyle={styles.filterTabsRow}
              testID="discover-games-filters"
            >
              {DISCOVER_FILTERS.map((f) => {
                const isSelected = discoverFilter === f.key;
                return (
                  <TouchableOpacity
                    key={f.key}
                    style={[
                      styles.filterTab,
                      isCompactFeature && styles.filterTabCompact,
                      isSelected && styles.filterTabActive,
                    ]}
                    onPress={() => setDiscoverFilter(f.key)}
                    activeOpacity={0.75}
                    accessibilityRole="button"
                    accessibilityState={{ selected: isSelected }}
                    testID={`discover-filter-${f.key}`}
                  >
                    <AppText
                      style={[styles.filterTabText, isSelected && styles.filterTabTextActive]}
                      numberOfLines={1}
                    >
                      {f.label}
                    </AppText>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>

          {isActivitiesLoading ? (
            <View style={styles.homeActivitiesLoadingCard}>
              <ActivityIndicator size="small" color="#176B57" />
              <AppText style={styles.homeActivitiesLoadingText}>Loading games...</AppText>
            </View>
          ) : isActivitiesError ? (
            <View style={styles.homeActivitiesEmptyContainer}>
              <AppText style={styles.homeActivitiesEmptyTitle}>Could not load games right now.</AppText>
              <TouchableOpacity
                style={styles.retryPillBtn}
                onPress={() => void refetchUpcomingActivities()}
                activeOpacity={0.8}
              >
                <AppText style={styles.retryPillText}>Try Again</AppText>
              </TouchableOpacity>
            </View>
          ) : discoverActivities.length === 0 ? (
            <View
              style={[
                styles.homeActivitiesEmptyContainer,
                !EMPTY_FILTER_MESSAGES[discoverFilter].subtitle && styles.homeActivitiesEmptyCompact,
              ]}
              testID="discover-games-empty"
            >
              <View style={styles.homeActivitiesEmptyIconPill}>
                <Compass size={22} color="#176B57" strokeWidth={1.9} />
              </View>
              <AppText style={styles.homeActivitiesEmptyTitle}>
                {EMPTY_FILTER_MESSAGES[discoverFilter].title}
              </AppText>
              {EMPTY_FILTER_MESSAGES[discoverFilter].subtitle ? (
                <AppText style={styles.homeActivitiesEmptySubtitle}>
                  {EMPTY_FILTER_MESSAGES[discoverFilter].subtitle}
                </AppText>
              ) : null}
            </View>
          ) : (
            <View style={styles.activityListCol}>
              {discoverActivities.slice(0, 4).map((act) => {
                const badgeInfo = getActivityBadgeInfo(act.activity_type);
                const BadgeIcon = badgeInfo.icon;
                const statusText = act.is_registered ? 'Registered' : act.status_label;
                const pillColors = getStatusPillStyle(statusText, act.is_registered);
                const formattedDate = formatDiscoverDateRange(
                  act.start_date,
                  act.end_date,
                  act.activity_type === 'event' || act.activity_type === 'lesson'
                );
                const subLocation =
                  act.club_location &&
                  act.club_location.trim().toLowerCase() !== act.club_name.trim().toLowerCase()
                    ? act.club_location
                    : null;

                return (
                  <Pressable
                    key={`${act.activity_type}-${act.id}`}
                    style={({ pressed }) => [
                      styles.activityDiscoveryCard,
                      pressed && styles.cardPressed,
                    ]}
                    onPress={() => handleActivityPress(act)}
                    accessibilityRole="button"
                    accessibilityLabel={`${act.title}, ${badgeInfo.label} at ${act.club_name}`}
                    testID={`discover-card-${act.activity_type}-${act.id}`}
                  >
                    <ActivityThumb
                      imageUrl={act.image_url}
                      bg={badgeInfo.bg}
                      color={badgeInfo.color}
                      IconComponent={BadgeIcon}
                    />

                    <View style={styles.activityContentCol}>
                      {/* Row 1: Category on left, Status badge on right */}
                      <View style={styles.activityHeaderRow}>
                        <AppText
                          style={[styles.activityCategoryLabel, { color: badgeInfo.color }]}
                          numberOfLines={1}
                        >
                          {badgeInfo.label}
                        </AppText>

                        <View style={[styles.activityStatusBadge, { backgroundColor: pillColors.bg }]}>
                          <AppText
                            style={[styles.activityStatusText, { color: pillColors.text }]}
                            numberOfLines={1}
                          >
                            {statusText}
                          </AppText>
                        </View>
                      </View>

                      {/* Row 2: Activity Title */}
                      <AppText style={styles.activityItemTitle} numberOfLines={2}>
                        {act.title}
                      </AppText>

                      {/* Row 3+: Vertical meta rows with right chevron */}
                      <View style={styles.activityBodyRow}>
                        <View style={styles.activityMetaStack}>
                          <View style={styles.metaRow}>
                            <Calendar size={12.5} color="#64748B" strokeWidth={1.9} />
                            <AppText style={styles.metaText} numberOfLines={1}>
                              {formattedDate}
                            </AppText>
                          </View>

                          <View style={styles.metaRow}>
                            <Building2 size={12.5} color="#64748B" strokeWidth={1.9} />
                            <AppText style={styles.metaText} numberOfLines={1}>
                              {act.club_name}
                            </AppText>
                          </View>

                          {subLocation && (
                            <View style={styles.metaRow}>
                              <MapPin size={12.5} color="#64748B" strokeWidth={1.9} />
                              <AppText style={styles.metaText} numberOfLines={1}>
                                {subLocation}
                              </AppText>
                            </View>
                          )}
                        </View>

                        <View style={styles.chevronSlot}>
                          <ChevronRight size={18} color="#64748B" strokeWidth={2} />
                        </View>
                      </View>
                    </View>
                  </Pressable>
                );
              })}
            </View>
          )}
        </View>

        {/* ─── 4. YOUR NEXT BOOKING (Conditional) ────────────────────────────── */}
        {nextBooking && (
          <View style={styles.sectionContainer}>
            <View style={styles.sectionHeaderRow}>
              <AppText style={styles.sectionTitle}>Your Next Booking</AppText>
              <Pressable
                onPress={() => router.push('/player/bookings' as any)}
                hitSlop={8}
                style={styles.viewAllRow}
              >
                <AppText style={styles.viewAllText}>View All</AppText>
                <ChevronRight size={15} color="#176B57" strokeWidth={2.2} />
              </Pressable>
            </View>

            {(() => {
              const dateInfo = formatBookingDate(nextBooking.start_at);
              const timeRange = formatTimeRange(
                nextBooking.start_at,
                nextBooking.end_at
              );
              const courtTitle =
                nextBooking.court?.name ||
                nextBooking.court?.display_name ||
                'Court';
              const clubTitle =
                nextBooking.club_name || 'Club Court';
              const venueText = `${courtTitle} • ${clubTitle}`;

              return (
                <Pressable
                  style={({ pressed }) => [
                    styles.bookingCard,
                    pressed && styles.cardPressed,
                  ]}
                  onPress={() => router.push('/player/bookings' as any)}
                  accessibilityRole="button"
                >
                  {/* Left Date Panel */}
                  <View style={styles.datePanel}>
                    <AppText style={styles.dateDayOfWeek}>
                      {dateInfo.dayOfWeek}
                    </AppText>
                    <AppText style={styles.dateDayNumber}>
                      {dateInfo.dayOfMonth}
                    </AppText>
                    <AppText style={styles.dateMonthYear}>
                      {dateInfo.monthYear}
                    </AppText>
                  </View>

                  {/* Vertical Divider */}
                  <View style={styles.dateDivider} />

                  {/* Right Details */}
                  <View style={styles.bookingDetailsCol}>
                    <AppText style={styles.bookingTypeTitle}>
                      {nextBooking.booking_type === 'staff'
                        ? 'Staff Booking'
                        : 'Court Booking'}
                    </AppText>

                    <View style={styles.metaRow}>
                      <Clock size={13} color="#718580" strokeWidth={1.9} />
                      <AppText style={styles.metaText} numberOfLines={1}>
                        {timeRange}
                      </AppText>
                    </View>

                    <View style={styles.metaRow}>
                      <MapPin size={13} color="#718580" strokeWidth={1.9} />
                      <AppText style={styles.metaText} numberOfLines={1}>
                        {venueText}
                      </AppText>
                    </View>

                    <View style={styles.bookingBadgeRow}>
                      <View style={styles.confirmedPill}>
                        <AppText style={styles.confirmedPillText}>
                          Confirmed
                        </AppText>
                      </View>
                      <View style={styles.pricePill}>
                        <AppText style={styles.pricePillText}>
                          {nextBooking.total_price != null
                            ? formatCurrency(nextBooking.total_price)
                            : nextBooking.court?.price_per_hour != null
                              ? `${formatCurrency(nextBooking.court.price_per_hour)}/hr`
                              : 'Free'}
                        </AppText>
                      </View>
                    </View>
                  </View>

                  {/* Right Chevron */}
                  <View style={styles.chevronSlot}>
                    <ChevronRight size={19} color="#94A3B8" strokeWidth={2} />
                  </View>
                </Pressable>
              );
            })()}
          </View>
        )}
      </ScrollView>
    </View>
  );
}

// ─── Styles ──────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: '#F4F9F6',
  },
  scrollContainer: {
    paddingHorizontal: 16,
    gap: 22,
  },

  // Header
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 12,
    backgroundColor: '#F4F9F6',
    zIndex: 10,
  },
  headerLogoContainer: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  logoImage: {
    width: 106,
    height: 44,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  headerIconButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2ECE7',
  },
  notificationBadgeDot: {
    position: 'absolute',
    top: 6,
    right: 7,
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#EF4444',
    borderWidth: 1.5,
    borderColor: '#F4F9F6',
  },

  // Welcome Section
  welcomeBlock: {
    marginTop: 2,
    marginBottom: -4,
  },
  welcomeRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 12,
  },
  welcomeTextCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  welcomeSub: {
    fontSize: 13.5,
    color: '#5E736E',
    fontWeight: '500',
    lineHeight: 18,
  },
  welcomeMain: {
    fontSize: 22,
    fontWeight: '800',
    color: '#102F2B',
    lineHeight: 27,
    letterSpacing: -0.35,
  },
  locationPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#E6F5EE',
    borderColor: '#D0EADB',
    borderWidth: 1,
    borderRadius: 18,
    paddingHorizontal: 11,
    paddingVertical: 6,
    marginTop: 2,
    flexShrink: 0,
    alignSelf: 'flex-start',
  },
  locationTextStack: {
    gap: 1,
  },
  locationTitle: {
    fontSize: 11,
    fontWeight: '700',
    color: '#18794E',
    lineHeight: 13,
  },
  locationSubtitle: {
    fontSize: 10.5,
    fontWeight: '500',
    color: '#18794E',
    lineHeight: 13,
  },

  // Discover Games Horizontal Filters
  filterTabsContainer: {
    backgroundColor: '#E9F5EE',
    borderRadius: 26,
    borderWidth: 1,
    borderColor: '#D6ECE0',
    paddingVertical: 7,
    paddingHorizontal: 7,
    overflow: 'hidden',
    width: '100%',
  },
  filterTabsScrollView: {
    width: '100%',
  },
  filterTabsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexGrow: 1,
    gap: 6,
  },
  filterTab: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#D8EBE1',
    borderRadius: 999,
    height: 37,
    minHeight: 37,
    paddingVertical: 8,
    paddingHorizontal: 13,
    flexShrink: 0,
  },
  filterTabCompact: {
    paddingHorizontal: 11,
  },
  filterTabActive: {
    backgroundColor: '#0D5C46',
    borderColor: '#0D5C46',
  },
  filterTabText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#0D5C46',
    lineHeight: 16,
    letterSpacing: 0.05,
  },
  filterTabTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },

  // Section Headers
  sectionContainer: {
    gap: 13,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 2,
  },
  sectionTitle: {
    fontSize: 17.5,
    fontWeight: '800',
    color: '#102B2A',
    letterSpacing: -0.25,
  },
  sectionTitleBlock: {
    flex: 1,
    gap: 3,
  },
  sectionSubtitle: {
    fontSize: 12.5,
    fontWeight: '500',
    color: '#64748B',
    lineHeight: 17,
  },
  viewAllRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    marginLeft: 8,
  },
  viewAllText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#176B57',
  },

  // Cards Generic
  cardPressed: {
    opacity: 0.9,
    transform: [{ scale: 0.99 }],
  },

  // Your Next Booking Card
  bookingCard: {
    flexDirection: 'row',
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 16,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E2ECE6',
    shadowColor: '#102B2A',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 6,
    elevation: 2,
    gap: 14,
  },
  datePanel: {
    width: 80,
    paddingVertical: 10,
    borderRadius: 14,
    backgroundColor: '#EDF7F2',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 1,
  },
  dateDayOfWeek: {
    fontSize: 11,
    fontWeight: '700',
    color: '#718580',
    letterSpacing: 0.5,
  },
  dateDayNumber: {
    fontSize: 27,
    fontWeight: '800',
    color: '#102B2A',
    lineHeight: 31,
  },
  dateMonthYear: {
    fontSize: 10,
    fontWeight: '700',
    color: '#718580',
    letterSpacing: 0.5,
  },
  dateDivider: {
    width: 1,
    height: '80%',
    backgroundColor: '#EDF2EF',
  },
  bookingDetailsCol: {
    flex: 1,
    minWidth: 0,
    gap: 5,
  },
  bookingTypeTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#102B2A',
    marginBottom: 1,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minWidth: 0,
  },
  metaText: {
    fontSize: 12.5,
    color: '#556965',
    flex: 1,
    minWidth: 0,
  },
  bookingBadgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
    marginTop: 4,
  },
  confirmedPill: {
    alignSelf: 'flex-start',
    backgroundColor: '#E6F5EC',
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 6,
  },
  confirmedPillText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#167B48',
  },
  pricePill: {
    alignSelf: 'flex-start',
    backgroundColor: '#F0FDF4',
    paddingHorizontal: 7,
    paddingVertical: 2.5,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#DCFCE7',
  },
  pricePillText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#15803D',
  },
  chevronSlot: {
    paddingLeft: 4,
  },

  // Discover Games Activity Cards
  activityListCol: {
    gap: 12,
  },
  activityDiscoveryCard: {
    flexDirection: 'row',
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 14,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E2ECE6',
    shadowColor: '#102B2A',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 6,
    elevation: 2,
    gap: 14,
  },
  activityThumbnail: {
    width: 68,
    height: 68,
    borderRadius: 14,
    flexShrink: 0,
  },
  activityThumbnailFallback: {
    width: 68,
    height: 68,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  activityContentCol: {
    flex: 1,
    minWidth: 0,
    gap: 5,
  },
  activityHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  activityCategoryLabel: {
    fontSize: 12.5,
    fontWeight: '700',
    flexShrink: 1,
  },
  activityItemTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#102B2A',
    lineHeight: 20,
  },
  activityBodyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginTop: 1,
  },
  activityMetaStack: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  activityStatusBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    flexShrink: 0,
  },
  activityStatusText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  retryPillBtn: {
    marginTop: 6,
    backgroundColor: '#176B57',
    borderRadius: 16,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  retryPillText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#FFFFFF',
  },

  // Home Activities Loading & Empty States
  homeActivitiesLoadingCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    paddingVertical: 24,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#E2ECE6',
    flexDirection: 'row',
    gap: 10,
  },
  homeActivitiesLoadingText: {
    fontSize: 13,
    color: '#64748B',
    fontWeight: '500',
  },
  homeActivitiesEmptyContainer: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    paddingVertical: 24,
    paddingHorizontal: 20,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#E2ECE6',
    shadowColor: '#102B2A',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.03,
    shadowRadius: 4,
    elevation: 1,
    gap: 6,
  },
  homeActivitiesEmptyCompact: {
    paddingVertical: 30,
    gap: 8,
  },
  homeActivitiesEmptyIconPill: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: '#E8F5EE',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  homeActivitiesEmptyTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#102B2A',
    textAlign: 'center',
  },
  homeActivitiesEmptySubtitle: {
    fontSize: 12.5,
    color: '#64748B',
    textAlign: 'center',
    lineHeight: 18,
    maxWidth: 290,
  },

  bannerStack: {
    width: '100%',
    gap: 14,
  },

  // Side-by-Side Feature Cards (Explore Clubs + Improve Your Game)
  featureCardsRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: 12,
    width: '100%',
  },
  featureCardsRowCompact: {
    gap: 10,
  },
  featureCard: {
    flex: 1,
    minWidth: 0,
    borderRadius: 18,
    borderWidth: 1,
    overflow: 'hidden',
    position: 'relative',
    shadowColor: '#102B2A',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
    elevation: 2,
  },
  exploreFeatureCard: {
    backgroundColor: '#EEF9F2',
    borderColor: '#D6ECDF',
  },
  improveFeatureCard: {
    backgroundColor: '#FFF9ED',
    borderColor: '#F6E5C8',
  },
  featureCardBgImage: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    width: '100%',
    height: '100%',
  },
  featureCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    zIndex: 1,
  },
  featureIconCircle: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  featureIconCircleMedium: {
    width: 30,
    height: 30,
    borderRadius: 15,
  },
  featureIconCircleCompact: {
    width: 26,
    height: 26,
    borderRadius: 13,
  },
  exploreIconCircle: {
    backgroundColor: '#D7F1E2',
  },
  improveIconCircle: {
    backgroundColor: '#FCEBC9',
  },
  featureCardTitle: {
    flex: 1,
    minWidth: 0,
    fontSize: 13,
    fontWeight: '800',
    color: '#0F2922',
    lineHeight: 16.5,
    letterSpacing: -0.2,
  },
  featureCardTitleMedium: {
    fontSize: 12.5,
    lineHeight: 15.5,
  },
  featureCardTitleCompact: {
    fontSize: 11.5,
    lineHeight: 14,
  },
  featureArrowCircle: {
    width: 25,
    height: 25,
    borderRadius: 12.5,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: 'rgba(15, 41, 34, 0.06)',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    shadowColor: '#0F2922',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.06,
    shadowRadius: 3,
    elevation: 1,
  },
  featureArrowCircleMedium: {
    width: 24,
    height: 24,
    borderRadius: 12,
  },
  featureArrowCircleCompact: {
    width: 22,
    height: 22,
    borderRadius: 11,
  },
  maintenanceBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 14,
    padding: 12,
    marginBottom: 16,
    gap: 10,
  },
  maintenanceBannerTextCol: {
    flex: 1,
  },
  maintenanceBannerTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#92400E',
    marginBottom: 2,
  },
  maintenanceBannerSub: {
    fontSize: 11.5,
    color: '#B45309',
    lineHeight: 16,
  },
});
