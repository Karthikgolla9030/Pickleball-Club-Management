/**
 * Aught2 Pickleball — Dedicated Player Upcoming Activities Discovery Screen
 *
 * Aggregates upcoming activities across multiple clubs:
 *   - Tournaments
 *   - Leagues
 *   - Events
 *   - Lessons & Coaching
 *
 * Implements:
 *   - Clean single-row segmented filter bar (All, Tournaments, Leagues, Events, Lessons)
 *   - Activity cards with type badges, status pills, start dates, hosting club, price, and images
 *   - Loading, empty, and error states
 *   - Pull-to-refresh and incremental "Load More" pagination
 *   - Reliable, type-aware navigation directly to the corresponding detail screens
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Image,
  Modal,
  Pressable,
  RefreshControl,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import {
  AlertCircle,
  Building2,
  Calendar,
  CalendarHeart,
  ChevronRight,
  Compass,
  Filter,
  GraduationCap,
  RefreshCw,
  Sparkles,
  Tag,
  Trophy,
  X,
} from 'lucide-react-native';
import { Medal } from 'lucide-react-native';

import { PortalSectionHeader, SearchInput } from '@/components';
import { AppText } from '@/components/AppText';
import { useUpcomingActivities } from '@/hooks';
import { Colors } from '@/theme';
import { formatCurrency, resolveMediaUrl } from '@/utils';
import type { UpcomingActivityItem, UpcomingActivityType } from '@/types';

type FilterType = 'all' | 'tournament' | 'league' | 'event' | 'lesson';

interface FilterOption {
  key: FilterType;
  label: string;
}

const FILTER_OPTIONS: FilterOption[] = [
  { key: 'all', label: 'All' },
  { key: 'tournament', label: 'Tournaments' },
  { key: 'league', label: 'Leagues' },
  { key: 'event', label: 'Events' },
  { key: 'lesson', label: 'Lessons' },
];

function getActivityBadgeInfo(type: UpcomingActivityType) {
  switch (type) {
    case 'tournament':
      return {
        label: 'Tournament',
        icon: Trophy,
        bg: '#FEF3C7',
        color: '#B45309',
        border: '#FDE68A',
      };
    case 'league':
      return {
        label: 'League',
        icon: Medal,
        bg: '#E0E7FF',
        color: '#4338CA',
        border: '#C7D2FE',
      };
    case 'event':
      return {
        label: 'Event',
        icon: CalendarHeart,
        bg: '#DCFCE7',
        color: '#15803D',
        border: '#BBF7D0',
      };
    case 'lesson':
      return {
        label: 'Lesson',
        icon: GraduationCap,
        bg: '#F3E8FF',
        color: '#7E22CE',
        border: '#E9D5FF',
      };
    default:
      return {
        label: 'Activity',
        icon: Sparkles,
        bg: '#E2ECE6',
        color: '#176B57',
        border: '#CBD5E1',
      };
  }
}

function formatActivitySchedule(
  startIso: string,
  endIso?: string | null,
  activityType?: UpcomingActivityType
): string {
  try {
    const s = new Date(startIso);
    if (isNaN(s.getTime())) return startIso;

    const weekday = s.toLocaleDateString('en-GB', { weekday: 'short' });
    const day = s.getDate();
    const month = s.toLocaleDateString('en-GB', { month: 'short' });
    const year = s.getFullYear();
    const startDateStr = `${weekday}, ${day} ${month} ${year}`;

    const formatTime = (d: Date) =>
      d.toLocaleTimeString('en-US', {
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
      });

    if (endIso) {
      const e = new Date(endIso);
      if (!isNaN(e.getTime())) {
        const isSameDay =
          s.getFullYear() === e.getFullYear() &&
          s.getMonth() === e.getMonth() &&
          s.getDate() === e.getDate();

        if (!isSameDay) {
          const endWeekday = e.toLocaleDateString('en-GB', { weekday: 'short' });
          const endDay = e.getDate();
          const endMonth = e.toLocaleDateString('en-GB', { month: 'short' });
          const endYear = e.getFullYear();
          if (year === endYear) {
            return `${weekday}, ${day} ${month} – ${endWeekday}, ${endDay} ${endMonth} ${year}`;
          }
          return `${startDateStr} – ${endWeekday}, ${endDay} ${endMonth} ${endYear}`;
        }

        if (activityType === 'event' || activityType === 'lesson') {
          return `${startDateStr} · ${formatTime(s)} – ${formatTime(e)}`;
        }
      }
    }

    if (activityType === 'event' || activityType === 'lesson') {
      return `${startDateStr} · ${formatTime(s)}`;
    }

    return startDateStr;
  } catch {
    return startIso;
  }
}

function getStatusBadgeTheme(item: UpcomingActivityItem) {
  if (item.is_registered) {
    return { bg: '#DCFCE7', text: '#15803D', label: 'Registered' };
  }
  const comp = (item.competition_status || '').toLowerCase();
  const reg = (item.registration_status || '').toLowerCase();
  const st = (item.status || '').toLowerCase();
  const lbl = (item.status_label || '').toLowerCase();
  if (comp === 'completed' || st === 'completed') {
    return { bg: '#F1F5F9', text: '#475569', label: item.status_label || 'Completed' };
  }
  if (comp === 'cancelled' || st === 'cancelled') {
    return { bg: '#FEE2E2', text: '#B91C1C', label: item.status_label || 'Cancelled' };
  }
  if (comp === 'in_progress' || st === 'in_progress' || st === 'playoffs' || lbl.includes('progress') || lbl.includes('playoff')) {
    return { bg: '#CCFBF1', text: '#0F766E', label: item.status_label };
  }
  if (comp === 'postponed' || reg === 'full' || reg === 'not_open' || lbl === 'full' || lbl.includes('waitlist') || lbl.includes('opens soon')) {
    return { bg: '#FEF3C7', text: '#B45309', label: item.status_label };
  }
  if (reg === 'closed' || st === 'registration_closed' || lbl.includes('closed')) {
    return { bg: '#F1F5F9', text: '#475569', label: item.status_label };
  }
  return { bg: '#E0F2FE', text: '#0369A1', label: item.status_label };
}

function shouldShowAvailableSpots(item: UpcomingActivityItem): boolean {
  if (!item.is_registration_open) return false;
  if (item.available_spots == null || item.available_spots <= 0) return false;
  const comp = (item.competition_status || '').toLowerCase();
  const reg = (item.registration_status || '').toLowerCase();
  const st = (item.status || '').toLowerCase();
  const lbl = (item.status_label || '').toLowerCase();
  if (
    comp === 'in_progress' ||
    comp === 'completed' ||
    comp === 'cancelled' ||
    reg === 'closed' ||
    reg === 'not_open' ||
    st === 'registration_closed' ||
    st === 'in_progress' ||
    st === 'playoffs' ||
    st === 'completed' ||
    lbl.includes('closed') ||
    lbl.includes('progress') ||
    lbl.includes('playoff')
  ) {
    return false;
  }
  return true;
}

const PAGE_SIZE = 25;

function isValidFilter(val?: string | string[]): val is FilterType {
  const s = Array.isArray(val) ? val[0] : val;
  return s === 'all' || s === 'tournament' || s === 'league' || s === 'event' || s === 'lesson';
}

export default function PlayerUpcomingActivitiesScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { filter: filterUrlParam } = useLocalSearchParams<{ filter?: string }>();

  const [selectedFilter, setSelectedFilter] = useState<FilterType>(() =>
    isValidFilter(filterUrlParam) ? filterUrlParam : 'all'
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [isFilterSheetVisible, setIsFilterSheetVisible] = useState(false);
  const [draftFilter, setDraftFilter] = useState<FilterType>(() =>
    isValidFilter(filterUrlParam) ? filterUrlParam : 'all'
  );
  const [imgErrors, setImgErrors] = useState<Record<string, boolean>>({});
  const [limit, setLimit] = useState(PAGE_SIZE);

  useEffect(() => {
    if (isValidFilter(filterUrlParam) && filterUrlParam !== selectedFilter) {
      setSelectedFilter(filterUrlParam);
      setLimit(PAGE_SIZE);
    }
  }, [filterUrlParam]);

  const filterParam = selectedFilter === 'all' ? undefined : selectedFilter;

  const {
    activities,
    total,
    hasMore,
    isLoading,
    isError,
    refetch,
    isRefetching,
    isFetching,
  } = useUpcomingActivities({
    activity_type: filterParam,
    include_public: true,
    limit,
    offset: 0,
  });

  const handleFilterChange = (filter: FilterType) => {
    setSelectedFilter(filter);
    setDraftFilter(filter);
    setLimit(PAGE_SIZE);
    router.setParams({ filter } as any);
  };

  const handleOpenFilters = () => {
    setDraftFilter(selectedFilter);
    setIsFilterSheetVisible(true);
  };

  const handleApplyFilter = () => {
    setIsFilterSheetVisible(false);
    handleFilterChange(draftFilter);
  };

  const handleClearFilter = () => {
    setDraftFilter('all');
    setIsFilterSheetVisible(false);
    handleFilterChange('all');
  };

  const handleResetAllFilters = () => {
    setSearchQuery('');
    handleClearFilter();
  };

  const filteredActivities = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return activities;
    return activities.filter((item) => {
      const titleMatch = (item.title || '').toLowerCase().includes(q);
      const clubMatch = (item.club_name || '').toLowerCase().includes(q);
      return titleMatch || clubMatch;
    });
  }, [activities, searchQuery]);

  const hasActiveFilter = selectedFilter !== 'all';
  const hasSearchOrFilter = Boolean(searchQuery.trim()) || hasActiveFilter;
  const activeFilterLabel =
    FILTER_OPTIONS.find((opt) => opt.key === selectedFilter)?.label || 'All';

  const handleLoadMore = () => {
    if (hasMore && !isFetching) {
      setLimit((prev) => prev + PAGE_SIZE);
    }
  };

  const handleActivityPress = useCallback(
    (activity: UpcomingActivityItem) => {
      if (!activity.id || !activity.activity_type) {
        return;
      }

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
          break;
      }
    },
    [router]
  );

  const renderActivityCard = useCallback(
    ({ item }: { item: UpcomingActivityItem }) => {
      const badgeInfo = getActivityBadgeInfo(item.activity_type);
      const BadgeIcon = badgeInfo.icon;
      const statusTheme = getStatusBadgeTheme(item);
      const scheduleText = formatActivitySchedule(
        item.start_date,
        item.end_date,
        item.activity_type
      );

      const priceDisplay =
        item.price != null
          ? Number(item.price) === 0
            ? 'Free'
            : formatCurrency(item.price, item.currency || 'USD')
          : null;

      const showSpots = shouldShowAvailableSpots(item);
      const itemKey = `${item.activity_type}-${item.id}`;
      const showImage = Boolean(item.image_url) && !imgErrors[itemKey];

      return (
        <Pressable
          style={({ pressed }) => [
            styles.cardContainer,
            pressed && styles.cardPressed,
          ]}
          onPress={() => handleActivityPress(item)}
          accessibilityRole="button"
          accessibilityLabel={`${item.title}, ${badgeInfo.label} hosted by ${item.club_name}`}
        >
          {/* Left: Compact Activity Thumbnail or Branded Fallback */}
          {showImage ? (
            <Image
              source={{ uri: resolveMediaUrl(item.image_url!) }}
              style={styles.cardThumbnail}
              resizeMode="cover"
              onError={() => setImgErrors((prev) => ({ ...prev, [itemKey]: true }))}
            />
          ) : (
            <View style={[styles.cardThumbnailFallback, { backgroundColor: badgeInfo.bg }]}>
              <BadgeIcon size={24} color={badgeInfo.color} strokeWidth={1.8} />
            </View>
          )}

          {/* Right: Structured Hierarchy */}
          <View style={styles.cardContentCol}>
            {/* 1. Top Row: Category on left, Status aligned to right */}
            <View style={styles.cardTopRow}>
              <View style={[styles.typeBadge, { backgroundColor: badgeInfo.bg, borderColor: badgeInfo.border }]}>
                <BadgeIcon size={10.5} color={badgeInfo.color} strokeWidth={2.2} style={styles.badgeIcon} />
                <AppText style={[styles.typeBadgeText, { color: badgeInfo.color }]} numberOfLines={1}>
                  {badgeInfo.label}
                </AppText>
              </View>

              <View style={[styles.statusBadge, { backgroundColor: statusTheme.bg }]}>
                <AppText
                  style={[styles.statusBadgeText, { color: statusTheme.text }]}
                  numberOfLines={1}
                  ellipsizeMode="tail"
                >
                  {statusTheme.label}
                </AppText>
              </View>
            </View>

            {/* 2. Main Title */}
            <AppText style={styles.cardTitle}>
              {item.title}
            </AppText>

            {/* 3. Supporting Information: Date/Time & Club Name */}
            <View style={styles.metaStack}>
              <View style={styles.metaRow}>
                <Calendar size={13} color="#64748B" strokeWidth={1.9} style={styles.metaIcon} />
                <AppText style={styles.metaText}>
                  {scheduleText}
                </AppText>
              </View>

              {item.club_name ? (
                <View style={styles.metaRow}>
                  <Building2 size={13} color="#64748B" strokeWidth={1.9} style={styles.metaIcon} />
                  <AppText style={styles.metaText}>
                    {item.club_name}
                  </AppText>
                </View>
              ) : null}
            </View>

            {/* 4. Bottom Row: Price, Remaining Spots (when meaningful), and subtle chevron */}
            <View style={styles.footerRow}>
              <View style={styles.footerLeftGroup}>
                {priceDisplay ? (
                  <View style={styles.pricePill}>
                    <Tag size={11} color="#0E5E4C" strokeWidth={2} style={styles.priceIcon} />
                    <AppText style={styles.priceText} numberOfLines={1}>
                      {priceDisplay}
                    </AppText>
                  </View>
                ) : null}

                {showSpots ? (
                  <AppText style={styles.spotsText} numberOfLines={1}>
                    {`${item.available_spots} ${item.available_spots === 1 ? 'spot' : 'spots'} available`}
                  </AppText>
                ) : null}
              </View>

              <ChevronRight size={18} color="#94A3B8" strokeWidth={2} style={styles.chevronIcon} />
            </View>
          </View>
        </Pressable>
      );
    },
    [handleActivityPress, imgErrors]
  );

  return (
    <View style={styles.container}>
      {/* ─── Shared Player Header with Hamburger Menu ──────────────── */}
      <PortalSectionHeader title="Upcoming Activities" bottomGap />

      {/* ─── Search & Filter Row ───────────────────────────────────── */}
      <View style={styles.searchFilterBar}>
        <View style={styles.searchFilterInner}>
          <SearchInput
            containerStyle={styles.searchInputContainer}
            inputStyle={styles.searchInputText}
            iconSize={16}
            iconColor="#64748B"
            iconStyle={styles.searchIcon}
            clearIconSize={15}
            clearIconColor="#64748B"
            placeholder="Search activities or club..."
            placeholderTextColor="#94A3B8"
            value={searchQuery}
            onChangeText={setSearchQuery}
            accessibilityLabel="Search upcoming activities"
            clearAccessibilityLabel="Clear activity search"
          />

          <TouchableOpacity
            style={[styles.filterButton, hasActiveFilter && styles.filterButtonActive]}
            onPress={handleOpenFilters}
            activeOpacity={0.8}
            accessibilityRole="button"
            accessibilityLabel={
              hasActiveFilter ? `Filter activities (${activeFilterLabel})` : 'Filter activities'
            }
          >
            <Filter
              size={15}
              color={hasActiveFilter ? '#FFFFFF' : '#0D5C46'}
              strokeWidth={2}
            />
            <AppText
              style={[styles.filterButtonText, hasActiveFilter && styles.filterButtonTextActive]}
              numberOfLines={1}
            >
              {hasActiveFilter ? activeFilterLabel : 'Filters'}
            </AppText>
          </TouchableOpacity>
        </View>
      </View>

      {/* ─── Content List ──────────────────────────────────────────── */}
      {isLoading ? (
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color="#176B57" />
          <AppText style={styles.loadingText}>Loading activities across clubs...</AppText>
        </View>
      ) : isError ? (
        <View style={styles.errorContainer}>
          <AlertCircle size={40} color="#DC2626" strokeWidth={1.8} />
          <AppText style={styles.errorTitle}>Unable to load activities</AppText>
          <AppText style={styles.errorSubtitle}>
            Please check your connection and try again.
          </AppText>
          <Pressable style={styles.retryButton} onPress={() => refetch()}>
            <RefreshCw size={15} color="#FFFFFF" strokeWidth={2} style={{ marginRight: 6 }} />
            <AppText style={styles.retryButtonText}>Try Again</AppText>
          </Pressable>
        </View>
      ) : filteredActivities.length === 0 ? (
        <View style={styles.emptyContainer}>
          <View style={styles.emptyIconPill}>
            <Compass size={36} color="#176B57" strokeWidth={1.7} />
          </View>
          <AppText style={styles.emptyTitle}>
            {hasSearchOrFilter ? 'No Matching Activities' : 'No Upcoming Activities Found'}
          </AppText>
          <AppText style={styles.emptySubtitle}>
            {searchQuery.trim()
              ? 'No upcoming activities match your search or category filter. Try adjusting your search or filter.'
              : hasActiveFilter
                ? `There are currently no active upcoming ${activeFilterLabel.toLowerCase()} scheduled.`
                : 'Clubs will publish upcoming tournaments, leagues, events, and lessons soon. Check back shortly!'}
          </AppText>
          {hasSearchOrFilter && (
            <Pressable
              style={styles.resetFilterButton}
              onPress={handleResetAllFilters}
            >
              <AppText style={styles.resetFilterText}>Clear Search & Filters</AppText>
            </Pressable>
          )}
        </View>
      ) : (
        <FlatList
          data={filteredActivities}
          renderItem={renderActivityCard}
          keyExtractor={(item) => `${item.activity_type}-${item.id}`}
          contentContainerStyle={[
            styles.listContent,
            { paddingBottom: Math.max(insets.bottom, 24) + 76 },
          ]}
          onEndReached={handleLoadMore}
          onEndReachedThreshold={0.4}
          ListFooterComponent={
            hasMore ? (
              <Pressable
                style={styles.loadMoreButton}
                onPress={handleLoadMore}
                disabled={isFetching}
              >
                {isFetching ? (
                  <ActivityIndicator size="small" color="#176B57" />
                ) : (
                  <AppText style={styles.loadMoreText}>Load More Activities</AppText>
                )}
              </Pressable>
            ) : filteredActivities.length > 0 ? (
              <View style={styles.endOfListIndicator}>
                <AppText style={styles.endOfListText}>All upcoming activities loaded</AppText>
              </View>
            ) : null
          }
          refreshControl={
            <RefreshControl
              refreshing={isRefetching}
              onRefresh={() => {
                setImgErrors({});
                refetch();
              }}
              tintColor="#176B57"
              colors={['#176B57']}
            />
          }
          showsVerticalScrollIndicator={false}
        />
      )}

      {/* ─── Category Filter Panel ─────────────────────────────────── */}
      <Modal
        visible={isFilterSheetVisible}
        animationType="slide"
        transparent
        onRequestClose={() => setIsFilterSheetVisible(false)}
      >
        <View style={styles.sheetOverlay}>
          <Pressable
            style={styles.sheetBackdrop}
            onPress={() => setIsFilterSheetVisible(false)}
          />
          <View
            style={[
              styles.sheetContainer,
              { paddingBottom: Math.max(insets.bottom, 20) },
            ]}
          >
            <View style={styles.sheetHandle} />

            <View style={styles.sheetHeader}>
              <AppText style={styles.sheetTitle}>Filters</AppText>
              <TouchableOpacity
                onPress={() => setIsFilterSheetVisible(false)}
                style={styles.sheetCloseBtn}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                accessibilityLabel="Close filters"
                accessibilityRole="button"
              >
                <X size={18} color="#64748B" />
              </TouchableOpacity>
            </View>

            <View style={styles.sheetBody}>
              <AppText style={styles.sheetSectionTitle}>Activity Category</AppText>
              <View style={styles.sheetPillGrid}>
                {FILTER_OPTIONS.map((opt) => {
                  const isSelected = draftFilter === opt.key;
                  return (
                    <TouchableOpacity
                      key={opt.key}
                      style={[
                        styles.sheetFilterPill,
                        isSelected && styles.sheetFilterPillActive,
                      ]}
                      onPress={() => setDraftFilter(opt.key)}
                      activeOpacity={0.75}
                      accessibilityRole="radio"
                      accessibilityLabel={opt.label}
                      accessibilityState={{ selected: isSelected }}
                    >
                      <AppText
                        style={[
                          styles.sheetFilterPillText,
                          isSelected && styles.sheetFilterPillTextActive,
                        ]}
                      >
                        {opt.label}
                      </AppText>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>

            <View style={styles.sheetActionsRow}>
              <TouchableOpacity
                style={styles.sheetClearActionBtn}
                onPress={handleClearFilter}
                activeOpacity={0.75}
                accessibilityRole="button"
                accessibilityLabel="Clear"
              >
                <AppText style={styles.sheetClearActionText}>Clear</AppText>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.sheetApplyActionBtn}
                onPress={handleApplyFilter}
                activeOpacity={0.8}
                accessibilityRole="button"
                accessibilityLabel="Apply"
              >
                <AppText style={styles.sheetApplyActionText}>Apply</AppText>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F8FAF9',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 14,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E8F0EC',
    gap: 12,
  },
  backButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#F0F5F2',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitleCol: {
    flex: 1,
  },
  headerTitle: {
    fontSize: 20,
    fontWeight: '800',
    color: '#102B2A',
    letterSpacing: -0.3,
  },
  headerSubtitle: {
    fontSize: 12.5,
    fontWeight: '500',
    color: '#64748B',
    marginTop: 1,
  },

  // Search & Filter Row
  searchFilterBar: {
    backgroundColor: '#F8FAF9',
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 6,
  },
  searchFilterInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    width: '100%',
    maxWidth: 648,
    alignSelf: 'center',
  },
  searchInputContainer: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#DCE5DF',
    borderRadius: 12,
    paddingHorizontal: 12,
    height: 42,
  },
  searchIcon: {
    marginRight: 8,
  },
  searchInputText: {
    flex: 1,
    minWidth: 0,
    fontSize: 13.5,
    color: '#0F172A',
    paddingVertical: 0,
  },
  filterButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 42,
    paddingHorizontal: 13,
    borderRadius: 12,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#DCE5DF',
    flexShrink: 0,
  },
  filterButtonActive: {
    backgroundColor: '#114D3F',
    borderColor: '#114D3F',
  },
  filterButtonText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#0D5C46',
  },
  filterButtonTextActive: {
    color: '#FFFFFF',
  },

  // List
  listContent: {
    padding: 16,
    gap: 12,
    width: '100%',
    maxWidth: 680,
    alignSelf: 'center',
  },

  // Activity Card
  cardContainer: {
    flexDirection: 'row',
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 14,
    alignItems: 'flex-start',
    borderWidth: 1,
    borderColor: '#E6EEE9',
    shadowColor: '#102B2A',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 6,
    elevation: 2,
    gap: 12,
  },
  cardPressed: {
    opacity: 0.92,
    transform: [{ scale: 0.99 }],
  },
  cardThumbnail: {
    width: 64,
    height: 64,
    borderRadius: 12,
    flexShrink: 0,
    backgroundColor: '#EEF4F0',
  },
  cardThumbnailFallback: {
    width: 64,
    height: 64,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  cardContentCol: {
    flex: 1,
    minWidth: 0,
  },
  cardTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 8,
  },
  typeBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 7,
    paddingVertical: 2.5,
    borderRadius: 6,
    borderWidth: 1,
    flexShrink: 0,
  },
  badgeIcon: {
    marginRight: 3.5,
    flexShrink: 0,
  },
  typeBadgeText: {
    fontSize: 10.5,
    fontWeight: '700',
    lineHeight: 14,
  },
  statusBadge: {
    paddingHorizontal: 7.5,
    paddingVertical: 2.5,
    borderRadius: 6,
    flexShrink: 1,
    maxWidth: '100%',
  },
  statusBadgeText: {
    fontSize: 10.5,
    fontWeight: '700',
    lineHeight: 14,
  },
  cardTitle: {
    fontSize: 15.5,
    fontWeight: '700',
    color: '#102B2A',
    lineHeight: 21,
    marginBottom: 6,
  },
  metaStack: {
    gap: 4.5,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
    minWidth: 0,
  },
  metaIcon: {
    marginTop: 2,
    flexShrink: 0,
  },
  metaText: {
    fontSize: 12.5,
    color: '#556A65',
    fontWeight: '500',
    lineHeight: 17,
    flex: 1,
    minWidth: 0,
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginTop: 9,
  },
  footerLeftGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
    flex: 1,
    minWidth: 0,
  },
  pricePill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#E8F5EE',
    paddingHorizontal: 7.5,
    paddingVertical: 2.5,
    borderRadius: 6,
    flexShrink: 0,
  },
  priceIcon: {
    marginRight: 3.5,
    flexShrink: 0,
  },
  priceText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#0E5E4C',
    lineHeight: 15,
  },
  spotsText: {
    fontSize: 11.5,
    color: '#64748B',
    fontWeight: '500',
    lineHeight: 15,
  },
  chevronIcon: {
    flexShrink: 0,
  },

  // Filter Sheet
  sheetOverlay: {
    flex: 1,
    backgroundColor: 'rgba(16, 43, 42, 0.45)',
    justifyContent: 'flex-end',
  },
  sheetBackdrop: {
    flex: 1,
  },
  sheetContainer: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 20,
    paddingTop: 12,
    maxHeight: '85%',
  },
  sheetHandle: {
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#E2E8F0',
    alignSelf: 'center',
    marginBottom: 12,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#EEF4F1',
  },
  sheetTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#102B2A',
  },
  sheetCloseBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetBody: {
    paddingVertical: 16,
  },
  sheetSectionTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#102B2A',
    marginBottom: 12,
  },
  sheetPillGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  sheetFilterPill: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  sheetFilterPillActive: {
    backgroundColor: '#E5F6EC',
    borderColor: '#176B57',
    borderWidth: 1.5,
  },
  sheetFilterPillText: {
    fontSize: 13,
    fontWeight: '500',
    color: '#475569',
  },
  sheetFilterPillTextActive: {
    color: '#176B57',
    fontWeight: '700',
  },
  sheetActionsRow: {
    flexDirection: 'row',
    gap: 12,
    paddingTop: 14,
    borderTopWidth: 1,
    borderTopColor: '#EEF4F1',
  },
  sheetClearActionBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFFFFF',
  },
  sheetClearActionText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#64748B',
  },
  sheetApplyActionBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: '#176B57',
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetApplyActionText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },

  // Loading, Error & Empty States
  loadingContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
    gap: 12,
  },
  loadingText: {
    fontSize: 14,
    color: '#64748B',
    fontWeight: '500',
  },
  errorContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
    gap: 8,
  },
  errorTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: '#102B2A',
    marginTop: 6,
  },
  errorSubtitle: {
    fontSize: 13.5,
    color: '#64748B',
    textAlign: 'center',
    maxWidth: 280,
  },
  retryButton: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#176B57',
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 10,
    marginTop: 12,
  },
  retryButtonText: {
    fontSize: 13.5,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  emptyContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 36,
    gap: 8,
  },
  emptyIconPill: {
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: '#E8F5EE',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
  },
  emptyTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: '#102B2A',
    textAlign: 'center',
  },
  emptySubtitle: {
    fontSize: 13.5,
    color: '#64748B',
    textAlign: 'center',
    lineHeight: 19,
    maxWidth: 300,
  },
  resetFilterButton: {
    backgroundColor: '#E8F5EE',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 9,
    marginTop: 10,
  },
  resetFilterText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#176B57',
  },
  loadMoreButton: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#D4E5DC',
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 8,
    marginBottom: 16,
  },
  loadMoreText: {
    fontSize: 13.5,
    fontWeight: '700',
    color: '#176B57',
  },
  endOfListIndicator: {
    paddingVertical: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  endOfListText: {
    fontSize: 12,
    color: '#94A3B8',
    fontWeight: '500',
  },
});
