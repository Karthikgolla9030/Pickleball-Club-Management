/**
 * Aught2 Pickleball — Player Lessons & Coaching Screen
 *
 * Reproduces the visual design, layout, spacing, colors, typography, cards, icons,
 * and navigation shown in the reference image (right screen):
 *   - Pale mint background (#F8FAF9)
 *   - Mobile header with hamburger menu icon and "Lessons" title
 *   - Subtitle: "Explore coaching sessions and improve your game"
 *   - Segmented Control tabs: "Discover Lessons" and "My Registrations"
 *     (white rounded pill container, dark green active tab, smooth toggle)
 *   - Discover Lessons cards:
 *     - Compact thumbnail on left (card1, card2, card3)
 *     - Title and price on top right
 *     - Category ("Group Clinic") and Skill level ("Beginner Fundamentals", etc.) badges
 *     - Date & duration with Calendar icon ("Sat, 26 Sep 2026 · 60 min")
 *     - Court / venue with MapPin icon ("Court 1")
 *     - Available spots with Users icon ("6 spots open")
 *     - Chevron right icon
 *     - Full-width dark green "Register for Lesson →" button
 *   - My Registrations tab:
 *     - Same card visual design and layout
 *     - Shows registration status, lesson details, cancellation action
 *     - Clean empty state when no registrations exist
 *   - Interactive registration confirmation modal with live server validation
 */

import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRight,
  Award,
  Calendar,
  Check,
  ChevronRight,
  Clock,
  HelpCircle,
  Info,
  MapPin,
  Menu,
  RotateCw,
  ShieldAlert,
  Sparkles,
  UserPlus,
  Users,
  X,
  GraduationCap,
  CreditCard,
} from 'lucide-react-native';

import { AppText, CheckoutModal, ErrorState, ModalSheet, PlayerHeroBanner, BannerSlide, PortalSectionHeader, SECTION_HEADER_CONTENT_GAP } from '@/components';
import { clubsApi, lessonApi } from '@/services/api';
import {
  useAuth,
  useClubBranding,
  useDiscoverAllLessons,
  useDiscoverLessons,
  useMyLessons,
  usePlatformBanners,
  usePlayerCancelLessonRegistration,
  usePlayerProfile,
  usePlayerRegisterLesson,
} from '@/hooks';
import { composeFullName } from '@/utils/playerProfile';
import { useDrawerStore } from '@/navigation';
import { Colors, Typography } from '@/theme';
import { formatCurrency, resolveMediaUrl } from '@/utils';
import { resolveLessonImage } from '@/utils/imageResolution';
import type {
  LessonRegistration,
  LessonRegistrationStatus,
  PlayerLessonDetail,
} from '@/types';

function getLessonThumbnail(
  _title: string,
  _index: number,
  customImageUrl?: string | null,
  clubBranding?: any,
  platformBanners?: any
) {
  return resolveLessonImage({ image_url: customImageUrl }, clubBranding, platformBanners);
}

// ─── Date Formatter ──────────────────────────────────────────────────────────

function formatLessonSchedule(startIso: string, durationMinutes: number = 60): string {
  try {
    const d = new Date(startIso);
    if (isNaN(d.getTime())) return `${startIso} · ${durationMinutes} min`;
    const weekday = d.toLocaleDateString('en-GB', { weekday: 'short' });
    const day = d.getDate();
    const month = d.toLocaleDateString('en-GB', { month: 'short' });
    const year = d.getFullYear();
    return `${weekday}, ${day} ${month} ${year} · ${durationMinutes} min`;
  } catch {
    return `${startIso} · ${durationMinutes} min`;
  }
}

function formatSimpleDate(iso: string): string {
  try {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return iso;
    return d.toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return iso;
  }
}

type TabKey = 'discover' | 'my_registrations';

// ─── Main Component ──────────────────────────────────────────────────────────

export default function PlayerLessonsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const openDrawer = useDrawerStore((s) => s.openDrawer);
  const {
    clubId: paramClubId,
    id: paramLessonId,
    discover: paramDiscover,
  } = useLocalSearchParams<{ clubId?: string; id?: string; discover?: string }>();
  const scopedClubId = (paramClubId || '').trim();
  const isClubScoped = Boolean(scopedClubId);
  const { data: clubBranding } = useClubBranding(scopedClubId);
  const { data: scopedClub } = useQuery({
    queryKey: ['clubs', scopedClubId, 'public-lesson-scope'],
    queryFn: () => clubsApi.getPublicClub(scopedClubId),
    enabled: isClubScoped,
    staleTime: 60 * 1000,
  });
  const scopedClubName = scopedClub?.name?.trim() || '';
  const { banners: platformBanners } = usePlatformBanners();

  const [activeTab, setActiveTab] = useState<TabKey>('discover');

  // Queries: global multi-club + public discovery by default; club-scoped only when ?clubId= is provided
  const globalDiscoverQuery = useDiscoverAllLessons(!isClubScoped);
  const clubDiscoverQuery = useDiscoverLessons(isClubScoped ? scopedClubId : '');

  const activeDiscoverQuery = isClubScoped ? clubDiscoverQuery : globalDiscoverQuery;
  const discoverLessons = activeDiscoverQuery.data ?? [];
  const isLoadingDiscover = activeDiscoverQuery.isLoading;
  const isErrorDiscover = activeDiscoverQuery.isError;
  const discoverError = activeDiscoverQuery.error;
  const isRefetchingDiscover = activeDiscoverQuery.isRefetching;
  const refetchDiscover = activeDiscoverQuery.refetch;

  const {
    data: myRegistrations = [],
    isLoading: isLoadingMyLessons,
    isRefetching: isRefetchingMyLessons,
    refetch: refetchMyLessons,
  } = useMyLessons();

  const { user, isAuthenticated, isLoading: authLoading, isPlatformAdmin } = useAuth();
  const { profile } = usePlayerProfile();

  // Auto-refresh when screen gains focus
  useFocusEffect(
    useCallback(() => {
      if (authLoading || !isAuthenticated || isPlatformAdmin) return;
      refetchDiscover();
      refetchMyLessons();
    }, [authLoading, isAuthenticated, isPlatformAdmin, refetchDiscover, refetchMyLessons])
  );

  // Selected lesson for detail / registration modal
  const [selectedLesson, setSelectedLesson] = useState<PlayerLessonDetail | null>(null);
  const [registeringLesson, setRegisteringLesson] = useState<PlayerLessonDetail | null>(null);
  const [checkoutLesson, setCheckoutLesson] = useState<PlayerLessonDetail | null>(null);
  const [registrationNotes, setRegistrationNotes] = useState('');

  // Auto-open lesson detail modal if navigated with ?id=<lessonId>
  React.useEffect(() => {
    if (!paramLessonId || isLoadingDiscover) return;
    const found = discoverLessons.find((l) => l.id === paramLessonId);
    if (found) {
      setSelectedLesson(found);
    } else {
      lessonApi
        .getPlayerLessonDetail(paramLessonId, paramDiscover === '1' || !isClubScoped || Boolean(paramClubId))
        .then((detail) => {
          if (detail) {
            setSelectedLesson(detail);
          }
        })
        .catch(() => {});
    }
  }, [paramLessonId, paramDiscover, paramClubId, isClubScoped, discoverLessons, isLoadingDiscover]);

  // Register mutation
  const registerMutation = usePlayerRegisterLesson(
    registeringLesson?.id || '',
    registeringLesson?.club_id || scopedClubId || undefined
  );

  // Cancel mutation
  const [cancellingLessonId, setCancellingLessonId] = useState<string | null>(null);
  const cancelMutation = usePlayerCancelLessonRegistration(
    undefined,
    registeringLesson?.club_id || scopedClubId || undefined
  );

  const handleOpenRegister = (lesson: PlayerLessonDetail) => {
    setCheckoutLesson(lesson);
  };

  const handleConfirmRegister = async () => {
    if (!registeringLesson) return;
    try {
      await registerMutation.mutateAsync({
        lessonId: registeringLesson.id,
        clubId: registeringLesson.club_id || scopedClubId,
        notes: registrationNotes.trim() || undefined,
      });
      const registeredTitle = registeringLesson.title;
      setRegisteringLesson(null);
      setRegistrationNotes('');
      setActiveTab('my_registrations');
      refetchDiscover();
      refetchMyLessons();
      queryClient.invalidateQueries({ queryKey: ['player', 'lessons'] });
      queryClient.invalidateQueries({ queryKey: ['player', 'payments'] });
      Alert.alert(
        'Registration Confirmed!',
        `You have successfully registered for "${registeredTitle}". See you on the court!`
      );
    } catch (err: any) {
      Alert.alert(
        'Registration Failed',
        err.message || 'Unable to complete lesson registration. Please try again.'
      );
    }
  };

  const handleCancelRegistration = (lessonId: string, title: string) => {
    Alert.alert(
      'Cancel Registration',
      `Are you sure you want to cancel your registration for "${title}"?`,
      [
        { text: 'Keep Registration', style: 'cancel' },
        {
          text: 'Confirm Cancel',
          style: 'destructive',
          onPress: async () => {
            setCancellingLessonId(lessonId);
            try {
              await cancelMutation.mutateAsync(lessonId);
              refetchDiscover();
              refetchMyLessons();
            queryClient.invalidateQueries({ queryKey: ['player', 'lessons'] });
            if (scopedClubId) {
              queryClient.invalidateQueries({
                queryKey: ['clubs', scopedClubId, 'lessons'],
              });
            } else {
              queryClient.invalidateQueries({ queryKey: ['clubs'] });
            }
              Alert.alert('Registration Cancelled', `Your registration for "${title}" has been cancelled.`);
            } catch (err: any) {
              Alert.alert('Error', err.message || 'Failed to cancel registration.');
            } finally {
              setCancellingLessonId(null);
            }
          },
        },
      ]
    );
  };

  // Find if player is registered for a lesson
  const getPlayerRegistration = (lessonId: string): LessonRegistration | undefined => {
    return myRegistrations.find(
      (r) => r.lesson_id === lessonId && r.status === 'registered'
    );
  };

  // Sort upcoming lessons
  const sortedLessons = useMemo(() => {
    return [...discoverLessons].sort(
      (a, b) => new Date(a.start_at).getTime() - new Date(b.start_at).getTime()
    );
  }, [discoverLessons]);

  // Sort registrations
  const sortedRegistrations = useMemo(() => {
    return [...myRegistrations].sort(
      (a, b) =>
        new Date(b.registered_at).getTime() - new Date(a.registered_at).getTime()
    );
  }, [myRegistrations]);

  const scrollViewRef = useRef<ScrollView>(null);

  const lessonBannerSlides: BannerSlide[] = useMemo(
    () => [
      {
        tag: 'COACHING & LESSONS',
        title: 'Learn. Improve. Play with Confidence.',
        description: 'Book coaching sessions with our certified coaches.',
      },
      {
        tag: 'PRIVATE SESSIONS',
        title: 'Tailored 1-on-1 Guidance',
        description: 'Accelerate your technique, strategy, and game confidence.',
      },
      {
        tag: 'GROUP CLINICS',
        title: 'Master The Soft Game & Drops',
        description: 'Targeted drills for positioning, transitions, and winning dinks.',
      },
    ],
    []
  );

  const renderDiscoverCard = (item: PlayerLessonDetail, index: number) => {
    const thumbnail = resolveLessonImage(
      item,
      isClubScoped ? clubBranding : undefined,
      platformBanners
    );
    const myReg = item.my_registration || getPlayerRegistration(item.id);
    const isRegistered = !!myReg;
    const availableSpots = item.available_spots ?? 0;
    const isFull = availableSpots <= 0 && !isRegistered;
    const scheduleText = formatLessonSchedule(
      item.start_at,
      item.duration_minutes
    );
    const courtName = item.court_name || `Court ${index + 1}`;
    const clubLabel = item.club_name?.trim() || (isClubScoped ? scopedClubName : '');
    const venueLabel = clubLabel
      ? item.court_name
        ? `${clubLabel} · ${item.court_name}`
        : clubLabel
      : courtName;
    const priceNum = Number(item.price);
    const priceText = isNaN(priceNum) || priceNum === 0 ? 'Free' : formatCurrency(priceNum);

    return (
      <View key={item.id} style={styles.lessonCard}>
        {/* Main Card Section (clickable for details) */}
        <TouchableOpacity
          style={styles.cardHeaderArea}
          onPress={() => {
            setSelectedLesson(item);
            router.setParams({ id: item.id } as any);
          }}
          activeOpacity={0.85}
        >
          {/* Left: Thumbnail Image */}
          {thumbnail ? (
            <Image source={thumbnail} style={styles.thumbnail} />
          ) : (
            <View style={styles.thumbnailFallback}>
              <GraduationCap size={28} color="#18794E" strokeWidth={1.8} />
            </View>
          )}

          {/* Right: Info */}
          <View style={styles.cardRightCol}>
            {/* Title & Price Row */}
            <View style={styles.titlePriceRow}>
              <AppText style={styles.cardTitle} numberOfLines={1}>
                {item.title}
              </AppText>
              <AppText style={styles.cardPrice}>{priceText}</AppText>
            </View>

            {/* Badges Row */}
            <View style={styles.badgesRow}>
              <View style={styles.badgePill}>
                <AppText style={styles.badgePillText}>
                  {item.is_private ? 'Private 1:1' : 'Group Clinic'}
                </AppText>
              </View>
              {item.lesson_type_name ? (
                <View style={styles.badgePill}>
                  <AppText style={styles.badgePillText}>
                    {item.lesson_type_name}
                  </AppText>
                </View>
              ) : null}
            </View>

            {/* Meta Rows (Date, Court, Spots) & Chevron */}
            <View style={styles.metaWithChevronRow}>
              <View style={styles.metaRowsContainer}>
                {/* Date & Duration */}
                <View style={styles.metaRow}>
                  <Calendar size={13} color="#647570" strokeWidth={1.8} />
                  <AppText style={styles.metaText} numberOfLines={1}>
                    {scheduleText}
                  </AppText>
                </View>

                {/* Club & Court / Venue */}
                <View style={styles.metaRow}>
                  <MapPin size={13} color="#647570" strokeWidth={1.8} style={{ flexShrink: 0 }} />
                  <AppText style={styles.metaText} numberOfLines={1} ellipsizeMode="tail">
                    {venueLabel}
                  </AppText>
                </View>

                {/* Available Spots */}
                <View style={styles.metaRow}>
                  <Users size={13} color="#647570" strokeWidth={1.8} />
                  <AppText
                    style={[
                      styles.metaText,
                      isFull && { color: '#DC2626', fontWeight: '700' },
                    ]}
                  >
                    {isFull
                      ? 'Session full'
                      : `${availableSpots} spot${availableSpots === 1 ? '' : 's'} open`}
                  </AppText>
                </View>
              </View>

              {/* Right Chevron */}
              <ChevronRight size={18} color="#718279" strokeWidth={1.8} />
            </View>
          </View>
        </TouchableOpacity>

        {/* Bottom Full-Width Action Button */}
        {isRegistered ? (
          <TouchableOpacity
            style={styles.registeredButton}
            onPress={() => handleCancelRegistration(item.id, item.title)}
            activeOpacity={0.8}
          >
            <Check size={16} color="#166534" strokeWidth={2.2} />
            <AppText style={styles.registeredButtonText}>
              Registered (Cancel)
            </AppText>
          </TouchableOpacity>
        ) : isFull ? (
          <View style={styles.disabledButton}>
            <AppText style={styles.disabledButtonText}>Session Full</AppText>
          </View>
        ) : (
          <TouchableOpacity
            style={styles.registerButton}
            onPress={() => handleOpenRegister(item)}
            activeOpacity={0.85}
          >
            <AppText style={styles.registerButtonText}>
              Register for Lesson
            </AppText>
            <ArrowRight size={16} color="#FFFFFF" strokeWidth={2.2} />
          </TouchableOpacity>
        )}
      </View>
    );
  };

  const renderRegistrationCard = (item: LessonRegistration, _index: number) => {
    const thumbnail = resolveLessonImage(
      { image_url: item.lesson_image_url },
      isClubScoped ? clubBranding : undefined,
      platformBanners
    );
    const isRegistered = item.status === 'registered';
    const isAttended = item.status === 'attended';
    const isCancelled = item.status === 'cancelled';

    const statusLabel =
      item.status === 'registered'
        ? 'Registered'
        : item.status === 'attended'
        ? 'Attended'
        : item.status === 'cancelled'
        ? 'Cancelled'
        : item.status;

    const statusColors = isRegistered
      ? { bg: '#E8F5E9', text: '#166534', dot: '#16A34A' }
      : isAttended
      ? { bg: '#EFF6FF', text: '#1D4ED8', dot: '#2563EB' }
      : { bg: '#FEE2E2', text: '#DC2626', dot: '#DC2626' };

    const scheduleText = item.lesson_start_at
      ? formatLessonSchedule(item.lesson_start_at, item.duration_minutes || 60)
      : 'Upcoming Clinic';

    return (
      <View key={item.id} style={styles.lessonCard}>
        <View style={styles.cardHeaderArea}>
          {/* Left: Thumbnail Image */}
          {thumbnail ? (
            <Image source={thumbnail} style={styles.thumbnail} />
          ) : (
            <View style={styles.thumbnailFallback}>
              <GraduationCap size={28} color="#18794E" strokeWidth={1.8} />
            </View>
          )}

          {/* Right: Info */}
          <View style={styles.cardRightCol}>
            {/* Title & Status Row */}
            <View style={styles.titlePriceRow}>
              <AppText style={styles.cardTitle} numberOfLines={1}>
                {item.lesson_title || 'Pickleball Lesson'}
              </AppText>
              <View
                style={[
                  styles.statusBadgeCapsule,
                  { backgroundColor: statusColors.bg },
                ]}
              >
                <View
                  style={[
                    styles.statusDotSmall,
                    { backgroundColor: statusColors.dot },
                  ]}
                />
                <AppText
                  style={[
                    styles.statusBadgeCapsuleText,
                    { color: statusColors.text },
                  ]}
                >
                  {statusLabel}
                </AppText>
              </View>
            </View>

            {/* Meta Rows */}
            <View style={styles.metaRowsContainer}>
              {/* Session schedule & duration */}
              <View style={styles.metaRow}>
                <Calendar size={13} color="#647570" strokeWidth={1.8} />
                <AppText style={styles.metaText} numberOfLines={1}>
                  {scheduleText}
                </AppText>
              </View>

              {/* Court / Venue */}
              <View style={styles.metaRow}>
                <MapPin size={13} color="#647570" strokeWidth={1.8} />
                <AppText style={styles.metaText}>
                  {item.court_name || 'Club Courts'}
                </AppText>
              </View>

              {/* Coach */}
              {item.coach_name ? (
                <View style={styles.metaRow}>
                  <GraduationCap size={13} color="#647570" strokeWidth={1.8} />
                  <AppText style={styles.metaText}>
                    Coach: {item.coach_name}
                  </AppText>
                </View>
              ) : null}

              {/* Payment Details */}
              <View style={styles.metaRow}>
                <CreditCard size={13} color="#647570" strokeWidth={1.8} />
                <AppText style={styles.metaText}>
                  Payment: {Number(item.payment_amount) === 0 || item.payment_status === 'free'
                    ? 'Free'
                    : `${item.payment_status === 'succeeded' ? 'Paid' : (item.payment_status || 'Confirmed')} (${formatCurrency(Number(item.payment_amount || 0), item.currency || 'USD')})`}
                </AppText>
              </View>

              {/* Registered Date */}
              <View style={styles.metaRow}>
                <Clock size={13} color="#647570" strokeWidth={1.8} />
                <AppText style={styles.metaText}>
                  Booked on {formatSimpleDate(item.registered_at)}
                </AppText>
              </View>
            </View>
          </View>
        </View>

        {/* Cancellation Action if registered */}
        {isRegistered && (
          <TouchableOpacity
            style={styles.cancelRegButton}
            onPress={() =>
              handleCancelRegistration(
                item.lesson_id,
                item.lesson_title || 'Lesson'
              )
            }
            disabled={cancellingLessonId === item.lesson_id}
            activeOpacity={0.8}
          >
            {cancellingLessonId === item.lesson_id ? (
              <ActivityIndicator size="small" color="#DC2626" />
            ) : (
              <X size={15} color="#DC2626" strokeWidth={2} />
            )}
            <AppText style={styles.cancelRegButtonText}>
              Cancel Registration
            </AppText>
          </TouchableOpacity>
        )}
      </View>
    );
  };

  return (
    <View style={styles.container}>
      {/* ─── Top Header ─── */}
      <PortalSectionHeader title="Lessons" />

      {/* ─── Content ScrollView ─── */}
      <ScrollView
        ref={scrollViewRef}
        style={styles.scrollView}
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: Math.max(insets.bottom + 24, 36) },
        ]}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={isRefetchingDiscover || isRefetchingMyLessons}
            onRefresh={() => {
              refetchDiscover();
              refetchMyLessons();
            queryClient.invalidateQueries({ queryKey: ['player', 'lessons'] });
            if (scopedClubId) {
              queryClient.invalidateQueries({
                queryKey: ['clubs', scopedClubId, 'lessons'],
              });
            } else {
              queryClient.invalidateQueries({ queryKey: ['clubs'] });
            }
            }}
            colors={['#0D3E33']}
            tintColor="#0D3E33"
          />
        }
      >
        {/* ─── Hero Banner ─── */}
        <PlayerHeroBanner
          slides={lessonBannerSlides}
          height={162}
          imageSource={
            isClubScoped && clubBranding?.default_lesson_banner_url
              ? { uri: resolveMediaUrl(clubBranding.default_lesson_banner_url) }
              : null
          }
        />

        {/* ─── Segmented Control (Tabs) ─── */}
        <View style={styles.segmentedContainer}>
          <TouchableOpacity
            style={[
              styles.segmentButton,
              activeTab === 'discover' && styles.segmentButtonActive,
            ]}
            onPress={() => setActiveTab('discover')}
            activeOpacity={0.85}
            accessibilityRole="tab"
            accessibilityState={{ selected: activeTab === 'discover' }}
            accessibilityLabel="Discover Lessons"
          >
            <AppText
              style={[
                styles.segmentText,
                activeTab === 'discover' && styles.segmentTextActive,
              ]}
            >
              Discover Lessons
            </AppText>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.segmentButton,
              activeTab === 'my_registrations' && styles.segmentButtonActive,
            ]}
            onPress={() => setActiveTab('my_registrations')}
            activeOpacity={0.85}
            accessibilityRole="tab"
            accessibilityState={{ selected: activeTab === 'my_registrations' }}
            accessibilityLabel="My Registrations"
          >
            <AppText
              style={[
                styles.segmentText,
                activeTab === 'my_registrations' && styles.segmentTextActive,
              ]}
            >
              My Registrations
            </AppText>
          </TouchableOpacity>
        </View>

        {/* ─── TAB 1: Discover Lessons ─── */}
        {activeTab === 'discover' && (
          <>
            {isLoadingDiscover && !isRefetchingDiscover ? (
              <View style={styles.loadingContainer}>
                <ActivityIndicator size="large" color="#176B57" />
                <AppText style={styles.loadingText}>Loading coaching sessions...</AppText>
              </View>
            ) : isErrorDiscover ? (
              <ErrorState
                message={
                  (discoverError as Error | null)?.message ||
                  'Failed to load coaching sessions. Please try again.'
                }
                onRetry={() => void refetchDiscover()}
              />
            ) : sortedLessons.length === 0 ? (
              <View style={styles.discoverEmptyCard}>
                <View style={styles.discoverEmptyIconCircle}>
                  <UserPlus size={26} color={Colors.brand.primary} strokeWidth={1.8} />
                </View>
                <AppText style={styles.discoverEmptyTitle}>No lessons available</AppText>
                <TouchableOpacity
                  style={[
                    styles.discoverRefreshButton,
                    isRefetchingDiscover && styles.discoverRefreshButtonBusy,
                  ]}
                  onPress={() => void refetchDiscover()}
                  disabled={isRefetchingDiscover}
                  activeOpacity={0.85}
                  accessibilityRole="button"
                  accessibilityLabel="Refresh Lessons"
                  accessibilityState={{ disabled: isRefetchingDiscover, busy: isRefetchingDiscover }}
                >
                  {isRefetchingDiscover ? (
                    <ActivityIndicator size="small" color={Colors.text.inverse} style={{ marginRight: 6 }} />
                  ) : (
                    <RotateCw size={15} color={Colors.text.inverse} strokeWidth={2} style={{ marginRight: 6 }} />
                  )}
                  <AppText style={styles.discoverRefreshButtonText}>Refresh</AppText>
                </TouchableOpacity>
              </View>
            ) : (
              sortedLessons.map((item, index) => renderDiscoverCard(item, index))
            )}
          </>
        )}

        {/* ─── TAB 2: My Registrations ─── */}
        {activeTab === 'my_registrations' && (
          <>
            {isLoadingMyLessons && !isRefetchingMyLessons ? (
              <View style={styles.loadingContainer}>
                <ActivityIndicator size="large" color="#176B57" />
                <AppText style={styles.loadingText}>Loading registrations...</AppText>
              </View>
            ) : sortedRegistrations.length === 0 ? (
              <View style={styles.emptyCard}>
                <View style={styles.emptyIconCircle}>
                  <Calendar size={28} color="#176B57" strokeWidth={1.8} />
                </View>
                <AppText style={styles.emptyTitle}>No Lesson Registrations</AppText>
                <AppText style={styles.emptyDescription}>
                  You haven't enrolled in any coaching clinics yet. Discover available
                  lessons to improve your skills with certified club coaches!
                </AppText>
                <TouchableOpacity
                  style={styles.refreshButton}
                  onPress={() => setActiveTab('discover')}
                  activeOpacity={0.85}
                  accessibilityRole="button"
                  accessibilityLabel="Discover Lessons"
                >
                  <AppText style={styles.refreshButtonText}>Discover Lessons</AppText>
                </TouchableOpacity>
              </View>
            ) : (
              sortedRegistrations.map((item, index) => renderRegistrationCard(item, index))
            )}
          </>
        )}
      </ScrollView>

      {/* ─── Lesson Details Modal Sheet ─── */}
      <ModalSheet
        visible={!!selectedLesson}
        onClose={() => {
          setSelectedLesson(null);
          router.setParams({ id: undefined } as any);
        }}
        title={selectedLesson?.title || 'Lesson Details'}
        subtitle={
          selectedLesson
            ? formatLessonSchedule(
                selectedLesson.start_at,
                selectedLesson.duration_minutes
              )
            : undefined
        }
      >
        {selectedLesson && (
          <View style={styles.modalBody}>
            <View style={styles.modalInfoRow}>
              <AppText style={styles.modalInfoLabel}>Format</AppText>
              <AppText style={styles.modalInfoValue}>
                {selectedLesson.is_private ? 'Private 1-on-1' : 'Group Clinic'}
              </AppText>
            </View>

            <View style={styles.modalInfoRow}>
              <AppText style={styles.modalInfoLabel}>Skill Level</AppText>
              <AppText style={styles.modalInfoValue}>
                {selectedLesson.lesson_type_name || 'All Levels'}
              </AppText>
            </View>

            <View style={styles.modalInfoRow}>
              <AppText style={styles.modalInfoLabel}>Coach</AppText>
              <AppText style={styles.modalInfoValue}>
                {selectedLesson.coach_name || 'Club Certified Coach'}
              </AppText>
            </View>

            <View style={styles.modalInfoRow}>
              <AppText style={styles.modalInfoLabel}>Court</AppText>
              <AppText style={styles.modalInfoValue}>
                {selectedLesson.court_name || 'Court 1'}
              </AppText>
            </View>

            <View style={styles.modalInfoRow}>
              <AppText style={styles.modalInfoLabel}>Price</AppText>
              <AppText style={[styles.modalInfoValue, { color: '#114D3F', fontWeight: '800' }]}>
                {Number(selectedLesson.price) === 0
                  ? 'Free'
                  : formatCurrency(selectedLesson.price)}
              </AppText>
            </View>

            <View style={styles.modalInfoRow}>
              <AppText style={styles.modalInfoLabel}>Available Spots</AppText>
              <AppText style={styles.modalInfoValue}>
                {selectedLesson.available_spots != null
                  ? `${selectedLesson.available_spots} remaining`
                  : 'Available'}
              </AppText>
            </View>

            {selectedLesson.description ? (
              <View style={styles.detailDescBox}>
                <AppText style={styles.detailDescTitle}>About Session</AppText>
                <AppText style={styles.detailDescText}>
                  {selectedLesson.description}
                </AppText>
              </View>
            ) : null}

            <TouchableOpacity
              style={styles.modalCloseButton}
              onPress={() => {
                const lessonToRegister = selectedLesson;
                setSelectedLesson(null);
                handleOpenRegister(lessonToRegister);
              }}
              activeOpacity={0.85}
            >
              <AppText style={styles.modalCloseButtonText}>
                Register for Lesson →
              </AppText>
            </TouchableOpacity>
          </View>
        )}
      </ModalSheet>
      {checkoutLesson && (
        <CheckoutModal
          visible={!!checkoutLesson}
          onClose={() => setCheckoutLesson(null)}
          showBackButton
          onBack={() => setCheckoutLesson(null)}
          clubId={checkoutLesson.club_id || scopedClubId}
          purpose="lesson"
          activityId={checkoutLesson.id}
          activityTitle={checkoutLesson.title}
          activitySubtitle={`${
            checkoutLesson.coach_name
              ? `${
                  checkoutLesson.coach_name.toLowerCase().startsWith('coach')
                    ? checkoutLesson.coach_name
                    : `Coach ${checkoutLesson.coach_name}`
                } · `
              : ''
          }${checkoutLesson.court_name || 'Club Courts'}`}
          startAt={checkoutLesson.start_at}
          endAt={checkoutLesson.end_at}
          durationMinutes={checkoutLesson.duration_minutes}
          summaryDetails={[
            {
              key: 'player',
              label: 'Player',
              value:
                profile?.full_name?.trim() ||
                user?.full_name?.trim() ||
                composeFullName(profile?.first_name, profile?.last_name) ||
                profile?.display_name ||
                'Player',
              icon: 'users',
            },
            {
              key: 'coach',
              label: 'Coach',
              value: checkoutLesson.coach_name || 'Club Certified Pro',
              icon: 'coach',
            },
            {
              key: 'schedule',
              label: 'Schedule',
              value: formatLessonSchedule(checkoutLesson.start_at, checkoutLesson.duration_minutes),
              icon: 'calendar',
            },
            {
              key: 'venue',
              label: 'Venue',
              value: checkoutLesson.court_name || 'Club Courts',
              icon: 'map',
            },
          ]}
          onSuccess={() => {
            setSelectedLesson(null);
            setActiveTab('my_registrations');
            refetchDiscover();
            refetchMyLessons();
            queryClient.invalidateQueries({ queryKey: ['player', 'lessons'] });
            queryClient.invalidateQueries({ queryKey: ['player', 'my-bookings'] });
            queryClient.invalidateQueries({ queryKey: ['player', 'payments'] });
            queryClient.invalidateQueries({ queryKey: ['player', 'activity'] });
            queryClient.invalidateQueries({ queryKey: ['player', 'upcoming-activities'] });
            if (scopedClubId) {
              queryClient.invalidateQueries({
                queryKey: ['clubs', scopedClubId, 'lessons'],
              });
              queryClient.invalidateQueries({
                queryKey: ['clubs', scopedClubId, 'payments'],
              });
            } else {
              queryClient.invalidateQueries({ queryKey: ['clubs'] });
            }
          }}
        />
      )}
    </View>
  );
}

// ─── Styles ──────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F8FAF9',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingBottom: 4,
  },
  menuButton: {
    padding: 6,
    marginRight: 6,
    marginLeft: -6,
  },
  headerTitle: {
    fontSize: 22,
    fontWeight: '700',
    color: '#0F2922',
    letterSpacing: -0.3,
  },
  headerSubtitle: {
    fontSize: 14,
    color: '#647570',
    paddingHorizontal: 16,
    marginTop: 2,
    marginBottom: 14,
    lineHeight: 19,
  },

  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingTop: SECTION_HEADER_CONTENT_GAP,
    paddingBottom: 36,
    maxWidth: 680,
    width: '100%',
    alignSelf: 'center',
  },

  // ─── Segmented Tabs ────────────────────────────────────────────────────────
  segmentedContainer: {
    flexDirection: 'row',
    backgroundColor: '#FFFFFF',
    borderRadius: 22,
    borderWidth: 1,
    borderColor: '#E2ECE7',
    padding: 3,
    marginBottom: 20,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04,
    shadowRadius: 2,
    elevation: 1,
  },
  segmentButton: {
    flex: 1,
    height: 34,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentButtonActive: {
    backgroundColor: '#176B57',
    shadowColor: '#176B57',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.18,
    shadowRadius: 3,
    elevation: 2,
  },
  segmentText: {
    fontSize: 13,
    fontWeight: '500',
    color: '#63756E',
  },
  segmentTextActive: {
    color: '#FFFFFF',
    fontWeight: '600',
  },

  // ─── Lesson Card ───────────────────────────────────────────────────────────
  lessonCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#EEF3F0',
    padding: 16,
    marginBottom: 14,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 6,
    elevation: 2,
  },
  cardHeaderArea: {
    flexDirection: 'row',
  },
  thumbnail: {
    width: 96,
    height: 96,
    borderRadius: 12,
    resizeMode: 'cover',
  },
  thumbnailFallback: {
    width: 96,
    height: 96,
    borderRadius: 12,
    backgroundColor: '#E6ECE8',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardRightCol: {
    flex: 1,
    minWidth: 0,
    marginLeft: 14,
    justifyContent: 'space-between',
  },
  titlePriceRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
  },
  cardTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0F2922',
    flex: 1,
    marginRight: 6,
    lineHeight: 20,
  },
  cardPrice: {
    fontSize: 16,
    fontWeight: '800',
    color: '#176B57',
    letterSpacing: -0.3,
  },
  badgesRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 4,
  },
  badgePill: {
    backgroundColor: '#E8F5E9',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
  },
  badgePillText: {
    color: '#166534',
    fontSize: 11,
    fontWeight: '600',
  },
  metaWithChevronRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 6,
  },
  metaRowsContainer: {
    gap: 3,
    flex: 1,
    minWidth: 0,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minWidth: 0,
  },
  metaText: {
    fontSize: 12,
    color: '#647570',
    lineHeight: 16,
    flex: 1,
    minWidth: 0,
  },

  // ─── Action Buttons ────────────────────────────────────────────────────────
  registerButton: {
    backgroundColor: '#176B57',
    borderRadius: 10,
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 12,
    gap: 6,
  },
  registerButtonText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  registeredButton: {
    backgroundColor: '#E8F5E9',
    borderRadius: 10,
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 12,
    gap: 6,
    borderWidth: 1,
    borderColor: '#C6F6D5',
  },
  registeredButtonText: {
    color: '#166534',
    fontSize: 14,
    fontWeight: '700',
  },
  disabledButton: {
    backgroundColor: '#F3F4F6',
    borderRadius: 10,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 12,
  },
  disabledButtonText: {
    color: '#9CA3AF',
    fontSize: 14,
    fontWeight: '600',
  },
  cancelRegButton: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 10,
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 12,
    gap: 6,
  },
  cancelRegButtonText: {
    color: '#DC2626',
    fontSize: 13,
    fontWeight: '700',
  },

  // ─── Status Capsules in Registrations ──────────────────────────────────────
  statusBadgeCapsule: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 9999,
    gap: 4,
  },
  statusDotSmall: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  statusBadgeCapsuleText: {
    fontSize: 11,
    fontWeight: '700',
  },

  // ─── Empty & Loading States ────────────────────────────────────────────────
  loadingContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 60,
    gap: 12,
  },
  loadingText: {
    fontSize: 14,
    color: '#647570',
    fontWeight: '500',
  },
  discoverEmptyCard: {
    backgroundColor: Colors.background.secondary,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    minHeight: 244,
    paddingVertical: 44,
    paddingHorizontal: 24,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
    marginBottom: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.03,
    shadowRadius: 3,
    elevation: 1,
  },
  discoverEmptyIconCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: Colors.brand.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  discoverEmptyTitle: {
    fontSize: Typography.size.md,
    lineHeight: 22,
    fontWeight: Typography.weight.medium,
    color: Colors.text.primary,
    marginBottom: 20,
    textAlign: 'center',
  },
  discoverRefreshButton: {
    backgroundColor: Colors.brand.primary,
    borderRadius: 12,
    height: 44,
    paddingHorizontal: 24,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: Colors.brand.primary,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.14,
    shadowRadius: 3,
    elevation: 2,
  },
  discoverRefreshButtonBusy: {
    opacity: 0.8,
  },
  discoverRefreshButtonText: {
    color: Colors.text.inverse,
    fontWeight: Typography.weight.medium,
    fontSize: Typography.size.base,
    lineHeight: 20,
  },
  emptyCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#E2ECE7',
    paddingVertical: 26,
    paddingHorizontal: 20,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
    marginBottom: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.03,
    shadowRadius: 3,
    elevation: 1,
  },
  emptyIconCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: '#E0F2E9',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  emptyTitle: {
    fontSize: 16.5,
    fontWeight: '700',
    color: '#0F2922',
    marginBottom: 6,
    textAlign: 'center',
    letterSpacing: -0.2,
  },
  emptyDescription: {
    fontSize: 12.5,
    color: '#64748B',
    textAlign: 'center',
    lineHeight: 18,
    maxWidth: 300,
    marginBottom: 18,
  },
  refreshButton: {
    backgroundColor: '#176B57',
    borderRadius: 10,
    height: 44,
    paddingHorizontal: 22,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#176B57',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.18,
    shadowRadius: 3,
    elevation: 2,
  },
  refreshButtonText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 13.5,
  },

  // ─── Modal Styles ──────────────────────────────────────────────────────────
  modalBody: {
    gap: 12,
    paddingBottom: 16,
  },
  modalInfoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 12,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#F0F4F2',
  },
  modalInfoLabel: {
    fontSize: 14,
    color: '#718279',
    flexShrink: 0,
  },
  modalInfoValue: {
    flex: 1,
    minWidth: 0,
    flexShrink: 1,
    fontSize: 14,
    fontWeight: '600',
    color: '#0F2922',
    textAlign: 'right',
    lineHeight: 20,
  },
  notesContainer: {
    marginTop: 6,
    gap: 6,
  },
  notesLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: '#0F2922',
  },
  notesInput: {
    backgroundColor: '#F8FAF9',
    borderWidth: 1,
    borderColor: '#E8EDEA',
    borderRadius: 10,
    padding: 10,
    fontSize: 14,
    color: '#0F2922',
    minHeight: 64,
    textAlignVertical: 'top',
  },
  modalActionsRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 14,
  },
  modalCancelBtn: {
    flex: 1,
    height: 44,
    borderRadius: 10,
    backgroundColor: '#F0F4F2',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalCancelBtnText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#647570',
  },
  modalConfirmBtn: {
    flex: 2,
    height: 44,
    borderRadius: 10,
    backgroundColor: '#176B57',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalConfirmBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  detailDescBox: {
    backgroundColor: '#F8FAF9',
    borderRadius: 10,
    padding: 12,
    marginTop: 6,
    gap: 4,
  },
  detailDescTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0F2922',
  },
  detailDescText: {
    fontSize: 13,
    color: '#647570',
    lineHeight: 18,
  },
  modalCloseButton: {
    backgroundColor: '#176B57',
    borderRadius: 10,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 10,
  },
  modalCloseButtonText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
});
