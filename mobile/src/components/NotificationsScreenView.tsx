/**
 * Aught2 Pickleball — Standardized Notifications Screen View (Player & Club Portals)
 *
 * Shared between Player Side (/player/notifications) and Club Side (/club-portal/notifications)
 * so both portals deliver the identical UI, category classification, flicker-free rendering,
 * and complete-message popup modal without page redirects.
 */

import React, { memo, useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import {
  ArrowLeft,
  Bell,
  CalendarDays,
  CalendarHeart,
  CheckCheck,
  Clock,
  CreditCard,
  Crown,
  GraduationCap,
  Medal,
  RefreshCw,
  Sparkles,
  Trash2,
  Trophy,
  X,
} from 'lucide-react-native';

import { AppText } from './AppText';
import {
  useDeleteNotification,
  useMarkAllNotificationsRead,
  useMarkNotificationRead,
  useNotifications,
} from '@/hooks';
import type { NotificationItem } from '@/services/api';

// --- Types ---

type FilterTabKey = 'all' | 'bookings' | 'tournaments' | 'events' | 'memberships';
type DisplayCategoryKey =
  | 'booking'
  | 'payment'
  | 'league'
  | 'tournament'
  | 'event'
  | 'lesson'
  | 'membership'
  | 'general';

interface CategoryVisualMeta {
  tagLabel: string;
  tagColor: string;
  tagBg: string;
  iconBg: string;
}

interface NormalizedNotification {
  id: string;
  filterKey: FilterTabKey;
  displayCat: DisplayCategoryKey;
  meta: CategoryVisualMeta;
  title: string;
  message: string;
  timestamp: string;
  relativeTime: string;
  fullTime: string;
  isRead: boolean;
  clubName: string | null;
}

export interface NotificationsScreenViewProps {
  portal: 'player' | 'club';
  clubId?: string | null;
  fallbackBackRoute: string;
}

const CHIPS: { key: FilterTabKey; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'bookings', label: 'Bookings' },
  { key: 'tournaments', label: 'Tournaments & Leagues' },
  { key: 'events', label: 'Events & Lessons' },
  { key: 'memberships', label: 'Memberships' },
];

const DISPLAY_META: Record<DisplayCategoryKey, CategoryVisualMeta> = {
  booking:    { tagLabel: 'Booking',    tagColor: '#0369A1', tagBg: '#E0F2FE', iconBg: '#E0F2FE' },
  payment:    { tagLabel: 'Payment',    tagColor: '#0F766E', tagBg: '#CCFBF1', iconBg: '#CCFBF1' },
  league:     { tagLabel: 'League',     tagColor: '#5B21B6', tagBg: '#EDE9FE', iconBg: '#EDE9FE' },
  tournament: { tagLabel: 'Tournament', tagColor: '#B45309', tagBg: '#FEF3C7', iconBg: '#FEF3C7' },
  event:      { tagLabel: 'Event',      tagColor: '#C2410C', tagBg: '#FFEDD5', iconBg: '#FFEDD5' },
  lesson:     { tagLabel: 'Lesson',     tagColor: '#0D9488', tagBg: '#CCFBF1', iconBg: '#CCFBF1' },
  membership: { tagLabel: 'Membership', tagColor: '#15803D', tagBg: '#DCFCE7', iconBg: '#DCFCE7' },
  general:    { tagLabel: 'General',    tagColor: '#6D28D9', tagBg: '#F3E8FF', iconBg: '#F3E8FF' },
};

const FILTER_EMPTY_LABELS: Record<FilterTabKey, string> = {
  all: 'notifications',
  bookings: 'booking notifications',
  tournaments: 'tournament & league notifications',
  events: 'event & lesson notifications',
  memberships: 'membership notifications',
};

// --- Helpers ---

function formatRelativeTime(timeStr: string): string {
  try {
    const d = new Date(timeStr);
    const now = new Date();
    const diffMs = now.getTime() - d.getTime();
    const diffMins = Math.floor(diffMs / 60000);
    const diffHours = Math.floor(diffMins / 60);
    const diffDays = Math.floor(diffHours / 24);
    if (diffMins < 1) return 'Just now';
    if (diffMins < 60) return `${diffMins}m ago`;
    if (diffHours < 24) return `${diffHours}h ago`;
    if (diffDays === 1) return '1d ago';
    if (diffDays < 7) return `${diffDays}d ago`;
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return `${months[d.getMonth()]} ${d.getDate()}`;
  } catch {
    return 'Recently';
  }
}

function formatFullTimestamp(timeStr: string): string {
  try {
    const d = new Date(timeStr);
    if (Number.isNaN(d.getTime())) return 'Recently';
    const datePart = d.toLocaleDateString('en-US', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
    const timePart = d.toLocaleTimeString('en-US', {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    });
    return `${datePart} · ${timePart}`;
  } catch {
    return 'Recently';
  }
}

function classifyNotification(item: NotificationItem): {
  filterKey: FilterTabKey;
  displayCat: DisplayCategoryKey;
} {
  const c = (item.category || '').toLowerCase();
  const title = (item.title || '').toLowerCase();
  const url = (item.action_url || '').toLowerCase();
  const resource = (item.resource_type || '').toLowerCase();

  if (
    c.includes('league') ||
    resource.includes('league') ||
    url.includes('league') ||
    title.includes('league')
  ) {
    return { filterKey: 'tournaments', displayCat: 'league' };
  }

  if (
    c.includes('tournament') ||
    resource.includes('tournament') ||
    url.includes('tournament') ||
    title.includes('tournament')
  ) {
    return { filterKey: 'tournaments', displayCat: 'tournament' };
  }

  if (
    c.includes('lesson') ||
    c.includes('coach') ||
    url.includes('lesson') ||
    title.includes('lesson') ||
    title.includes('coaching')
  ) {
    return { filterKey: 'events', displayCat: 'lesson' };
  }

  if (c.includes('event') || resource.includes('event') || url.includes('event')) {
    return { filterKey: 'events', displayCat: 'event' };
  }

  if (
    c.includes('membership') ||
    c.includes('member') ||
    resource.includes('membership') ||
    url.includes('membership')
  ) {
    return { filterKey: 'memberships', displayCat: 'membership' };
  }

  if (
    c.includes('booking') ||
    resource.includes('booking') ||
    url.includes('booking') ||
    title.includes('court')
  ) {
    return { filterKey: 'bookings', displayCat: 'booking' };
  }

  if (
    c.includes('payment') ||
    c.includes('billing') ||
    url.includes('payment') ||
    title.includes('payment') ||
    title.includes('refund')
  ) {
    return { filterKey: 'all', displayCat: 'payment' };
  }

  return { filterKey: 'all', displayCat: 'general' };
}

function renderCategoryIcon(cat: DisplayCategoryKey, size = 19) {
  switch (cat) {
    case 'booking':
      return <CalendarDays size={size} color="#0369A1" strokeWidth={2.1} />;
    case 'payment':
      return <CreditCard size={size} color="#0F766E" strokeWidth={2.1} />;
    case 'league':
      return <Medal size={size} color="#5B21B6" strokeWidth={2.1} />;
    case 'tournament':
      return <Trophy size={size} color="#B45309" strokeWidth={2.1} />;
    case 'event':
      return <CalendarHeart size={size} color="#C2410C" strokeWidth={2.1} />;
    case 'lesson':
      return <GraduationCap size={size} color="#0D9488" strokeWidth={2.1} />;
    case 'membership':
      return <Crown size={size} color="#15803D" strokeWidth={2.1} />;
    default:
      return <Sparkles size={size} color="#6D28D9" strokeWidth={2.1} />;
  }
}

// --- Memoized Card Component ---

interface NotificationCardRowProps {
  item: NormalizedNotification;
  isCompact: boolean;
  onPress: (item: NormalizedNotification) => void;
  onDismiss: (id: string) => void;
}

const NotificationCardRow = memo(function NotificationCardRow({
  item,
  isCompact,
  onPress,
  onDismiss,
}: NotificationCardRowProps) {
  return (
    <View
      style={[
        styles.card,
        isCompact && styles.cardCompact,
        !item.isRead && styles.cardUnread,
      ]}
      testID={`notification-card-${item.id}`}
    >
      {/* Left Pastel Icon */}
      <View
        style={[
          styles.cardIconBox,
          isCompact && styles.cardIconBoxCompact,
          { backgroundColor: item.meta.iconBg },
        ]}
      >
        {renderCategoryIcon(item.displayCat)}
      </View>

      {/* Center + Header Actions */}
      <View style={styles.cardBody}>
        {/* Header Row: Title (pressable) left + Timestamp & Dismiss sibling right */}
        <View style={styles.cardTopRow}>
          <Pressable
            style={styles.cardTitlePressable}
            onPress={() => onPress(item)}
            accessibilityLabel={`${item.title}: ${item.message}`}
            accessibilityRole="button"
          >
            <View style={styles.titleLine}>
              {!item.isRead && <View style={styles.unreadDotInline} />}
              <AppText
                style={[
                  styles.cardTitle,
                  isCompact && styles.cardTitleCompact,
                  !item.isRead && styles.cardTitleUnread,
                ]}
              >
                {item.title}
              </AppText>
            </View>
          </Pressable>

          <View style={styles.cardTopMeta}>
            <AppText style={styles.cardTime}>{item.relativeTime}</AppText>
            <TouchableOpacity
              style={styles.dismissBtn}
              onPress={() => onDismiss(item.id)}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessibilityLabel="Dismiss notification"
              accessibilityRole="button"
              testID={`dismiss-notification-${item.id}`}
            >
              <Trash2 size={14} color="#94A3B8" strokeWidth={2} />
            </TouchableOpacity>
          </View>
        </View>

        {/* Pressable body + footer row (opens popup, never redirects) */}
        <Pressable
          style={styles.cardLowerPressable}
          onPress={() => onPress(item)}
          accessibilityLabel={`Read full notification: ${item.title}`}
          accessibilityRole="button"
        >
          <AppText style={styles.cardMessage} numberOfLines={3}>
            {item.message}
          </AppText>

          <View style={styles.cardFooterRow}>
            <View style={styles.cardBadgeRow}>
              <View style={[styles.tagBadge, { backgroundColor: item.meta.tagBg }]}>
                <AppText style={[styles.tagText, { color: item.meta.tagColor }]}>
                  {item.meta.tagLabel}
                </AppText>
              </View>
              {item.clubName ? (
                <View style={styles.clubBadge}>
                  <AppText style={styles.clubBadgeText} numberOfLines={1}>
                    {item.clubName}
                  </AppText>
                </View>
              ) : null}
            </View>
          </View>
        </Pressable>
      </View>
    </View>
  );
});

// --- Screen Component ---

export function NotificationsScreenView({
  portal,
  clubId,
  fallbackBackRoute,
}: NotificationsScreenViewProps) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width: viewportWidth } = useWindowDimensions();
  const isCompact = viewportWidth < 360;

  const [selectedCategory, setSelectedCategory] = useState<FilterTabKey>('all');
  const [localReadIds, setLocalReadIds] = useState<Set<string>>(() => new Set());
  const [localDeletedIds, setLocalDeletedIds] = useState<Set<string>>(() => new Set());
  const [isManualRefreshing, setIsManualRefreshing] = useState(false);
  const [selectedNotification, setSelectedNotification] = useState<NormalizedNotification | null>(
    null
  );

  const effectiveClubId = clubId ? String(clubId) : undefined;
  const { data: backendData, isLoading, isError, refetch } = useNotifications(
    'all',
    false,
    undefined,
    effectiveClubId
  );
  const markRead = useMarkNotificationRead();
  const markAllRead = useMarkAllNotificationsRead();
  const deleteNotif = useDeleteNotification();

  const isInitialLoading = isLoading && !backendData;

  const allNotifications = useMemo<NormalizedNotification[]>(() => {
    if (!backendData?.items) return [];
    return backendData.items
      .filter((item) => !localDeletedIds.has(item.id))
      .map((item) => {
        const { filterKey, displayCat } = classifyNotification(item);
        const meta = DISPLAY_META[displayCat];
        const isRead = item.is_read || localReadIds.has(item.id);
        return {
          id: item.id,
          filterKey,
          displayCat,
          meta,
          title: item.title,
          message: item.message,
          timestamp: item.created_at,
          relativeTime: formatRelativeTime(item.created_at),
          fullTime: formatFullTimestamp(item.created_at),
          isRead,
          clubName: item.club_name ?? null,
        };
      });
  }, [backendData, localReadIds, localDeletedIds]);

  const chipCounts = useMemo(() => {
    const counts: Record<FilterTabKey, number> = {
      all: 0,
      bookings: 0,
      tournaments: 0,
      events: 0,
      memberships: 0,
    };
    for (const n of allNotifications) {
      if (!n.isRead) {
        counts.all++;
        if (n.filterKey !== 'all') {
          counts[n.filterKey]++;
        }
      }
    }
    return counts;
  }, [allNotifications]);

  const filteredNotifications = useMemo(() => {
    if (selectedCategory === 'all') return allNotifications;
    return allNotifications.filter((n) => n.filterKey === selectedCategory);
  }, [allNotifications, selectedCategory]);

  const hasUnread = chipCounts.all > 0;

  const handleMarkAllRead = useCallback(() => {
    if (!hasUnread) return;
    markAllRead.mutate(portal === 'club' ? effectiveClubId : undefined);
    const unreadIds = allNotifications.filter((n) => !n.isRead).map((n) => n.id);
    setLocalReadIds((prev) => new Set([...prev, ...unreadIds]));
  }, [hasUnread, markAllRead, portal, effectiveClubId, allNotifications]);

  const handlePressItem = useCallback(
    (item: NormalizedNotification) => {
      if (!item.isRead) {
        markRead.mutate(item.id);
        setLocalReadIds((prev) => new Set([...prev, item.id]));
      }
      setSelectedNotification({ ...item, isRead: true });
    },
    [markRead]
  );

  const handleDismiss = useCallback(
    (id: string) => {
      setLocalDeletedIds((prev) => new Set([...prev, id]));
      setSelectedNotification((curr) => (curr?.id === id ? null : curr));
      deleteNotif.mutate(id);
    },
    [deleteNotif]
  );

  const handleRefresh = useCallback(async () => {
    setIsManualRefreshing(true);
    try {
      await refetch();
    } finally {
      setIsManualRefreshing(false);
    }
  }, [refetch]);

  const handleBack = useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.replace(fallbackBackRoute as any);
  }, [router, fallbackBackRoute]);

  const renderItem = useCallback(
    ({ item }: { item: NormalizedNotification }) => (
      <NotificationCardRow
        item={item}
        isCompact={isCompact}
        onPress={handlePressItem}
        onDismiss={handleDismiss}
      />
    ),
    [isCompact, handlePressItem, handleDismiss]
  );

  return (
    <View style={styles.container} testID={`notifications-screen-${portal}`}>
      {/* Fixed Top Header */}
      <View style={[styles.headerRow, { paddingTop: insets.top + 8 }]}>
        <View style={styles.headerInner}>
          <View style={styles.headerLeft}>
            <TouchableOpacity
              style={styles.backButton}
              onPress={handleBack}
              activeOpacity={0.75}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessibilityLabel="Go back"
              accessibilityRole="button"
            >
              <ArrowLeft size={20} color="#0F2E28" strokeWidth={2.2} />
            </TouchableOpacity>
            <AppText
              style={[styles.headerTitle, isCompact && styles.headerTitleCompact]}
              numberOfLines={1}
            >
              Notifications
            </AppText>
          </View>

          {hasUnread ? (
            <TouchableOpacity
              style={[styles.markAllBtn, isCompact && styles.markAllBtnCompact]}
              onPress={handleMarkAllRead}
              activeOpacity={0.75}
              accessibilityLabel="Mark all as read"
              accessibilityRole="button"
            >
              <CheckCheck size={14} color="#0D5C46" strokeWidth={2.3} />
              <AppText style={[styles.markAllText, isCompact && styles.markAllTextCompact]}>
                Mark all read
              </AppText>
            </TouchableOpacity>
          ) : null}
        </View>
      </View>

      {/* Non-flex Fixed-Height Filter Chips Bar */}
      <View style={styles.chipsBarWrapper} testID="notifications-filter-bar">
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chipsScrollContent}
          style={styles.chipsScrollView}
        >
          {CHIPS.map(({ key, label }) => {
            const isActive = selectedCategory === key;
            const count = chipCounts[key] ?? 0;
            return (
              <Pressable
                key={key}
                style={[styles.chip, isActive ? styles.chipActive : styles.chipInactive]}
                onPress={() => setSelectedCategory(key)}
                accessibilityRole="button"
                accessibilityLabel={`${label}${count > 0 ? `, ${count} unread` : ''}`}
                testID={`notif-chip-${key}`}
              >
                <AppText style={[styles.chipText, isActive && styles.chipTextActive]} numberOfLines={1}>
                  {label}
                </AppText>
                {count > 0 ? (
                  <View
                    style={[
                      styles.chipCountPill,
                      isActive ? styles.chipCountPillActive : styles.chipCountPillInactive,
                    ]}
                  >
                    <AppText style={[styles.chipCountText, isActive && styles.chipCountTextActive]}>
                      {count}
                    </AppText>
                  </View>
                ) : null}
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      {/* Content */}
      {isInitialLoading ? (
        <View style={styles.centerContainer}>
          <ActivityIndicator size="large" color="#0D5C46" />
        </View>
      ) : isError ? (
        <View style={styles.centerContainer}>
          <View style={styles.emptyIconCircle}>
            <RefreshCw size={26} color="#64748B" strokeWidth={1.8} />
          </View>
          <AppText style={styles.emptyTitle}>Could not load notifications</AppText>
          <AppText style={styles.emptySubtitle}>Check your connection and try again.</AppText>
          <TouchableOpacity style={styles.retryBtn} onPress={() => void refetch()} activeOpacity={0.8}>
            <AppText style={styles.retryBtnText}>Retry</AppText>
          </TouchableOpacity>
        </View>
      ) : (
        <FlatList
          data={filteredNotifications}
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          removeClippedSubviews={false}
          initialNumToRender={12}
          maxToRenderPerBatch={12}
          contentContainerStyle={[
            styles.listContent,
            { paddingBottom: Math.max(insets.bottom, 24) + 84 },
          ]}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={isManualRefreshing}
              onRefresh={handleRefresh}
              tintColor="#0D5C46"
              colors={['#0D5C46']}
            />
          }
          ListEmptyComponent={
            <View style={styles.emptyContainer}>
              <View style={styles.emptyIconCircle}>
                <Bell size={28} color="#64748B" strokeWidth={1.8} />
              </View>
              <AppText style={styles.emptyTitle}>
                {selectedCategory === 'all'
                  ? 'No Notifications'
                  : `No ${CHIPS.find((c) => c.key === selectedCategory)?.label ?? 'Category'} Notifications`}
              </AppText>
              <AppText style={styles.emptySubtitle}>
                {selectedCategory === 'all'
                  ? "You're all caught up! Bookings, tournament alerts, and club announcements will appear here."
                  : `You're all caught up on ${FILTER_EMPTY_LABELS[selectedCategory]}.`}
              </AppText>
            </View>
          }
        />
      )}

      {/* Full Notification Message Popup Modal */}
      <Modal
        visible={Boolean(selectedNotification)}
        transparent
        animationType="fade"
        onRequestClose={() => setSelectedNotification(null)}
      >
        <View style={styles.popupBackdrop}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setSelectedNotification(null)}
            accessibilityLabel="Close notification popup"
            testID="notification-popup-backdrop"
          />
          {selectedNotification ? (
            <View style={styles.popupCard} testID="notification-detail-popup">
              {/* Popup Header: Category icon + badges + Close X */}
              <View style={styles.popupHeader}>
                <View style={styles.popupHeaderLeft}>
                  <View
                    style={[
                      styles.popupIconBox,
                      { backgroundColor: selectedNotification.meta.iconBg },
                    ]}
                  >
                    {renderCategoryIcon(selectedNotification.displayCat, 20)}
                  </View>
                  <View style={styles.popupBadgesWrap}>
                    <View
                      style={[
                        styles.tagBadge,
                        { backgroundColor: selectedNotification.meta.tagBg },
                      ]}
                    >
                      <AppText
                        style={[
                          styles.tagText,
                          { color: selectedNotification.meta.tagColor },
                        ]}
                      >
                        {selectedNotification.meta.tagLabel}
                      </AppText>
                    </View>
                    {selectedNotification.clubName ? (
                      <View style={styles.clubBadge}>
                        <AppText style={styles.clubBadgeText} numberOfLines={1}>
                          {selectedNotification.clubName}
                        </AppText>
                      </View>
                    ) : null}
                  </View>
                </View>

                <TouchableOpacity
                  style={styles.popupCloseIconBtn}
                  onPress={() => setSelectedNotification(null)}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  accessibilityLabel="Close notification details"
                  accessibilityRole="button"
                  testID="notification-popup-close-x"
                >
                  <X size={18} color="#475569" strokeWidth={2.2} />
                </TouchableOpacity>
              </View>

              {/* Popup Scrollable Body: Full Title, Full Timestamp, Full Message */}
              <ScrollView
                style={styles.popupBodyScroll}
                contentContainerStyle={styles.popupBodyContent}
                showsVerticalScrollIndicator={false}
              >
                <AppText style={styles.popupTitle}>{selectedNotification.title}</AppText>

                <View style={styles.popupTimeRow}>
                  <Clock size={13} color="#64748B" strokeWidth={2} />
                  <AppText style={styles.popupTimeText}>
                    {selectedNotification.fullTime} ({selectedNotification.relativeTime})
                  </AppText>
                </View>

                <View style={styles.popupMessageBox}>
                  <AppText style={styles.popupMessage}>{selectedNotification.message}</AppText>
                </View>
              </ScrollView>

              {/* Popup Footer Action */}
              <View style={styles.popupFooter}>
                <TouchableOpacity
                  style={styles.popupCloseBtn}
                  onPress={() => setSelectedNotification(null)}
                  activeOpacity={0.85}
                  accessibilityRole="button"
                  accessibilityLabel="Close notification"
                  testID="notification-popup-close-btn"
                >
                  <AppText style={styles.popupCloseBtnText}>Close</AppText>
                </TouchableOpacity>
              </View>
            </View>
          ) : null}
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F3F8F5',
  },
  headerRow: {
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    paddingHorizontal: 16,
    paddingBottom: 12,
    flexShrink: 0,
  },
  headerInner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    width: '100%',
    maxWidth: 680,
    alignSelf: 'center',
    minHeight: 38,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    minWidth: 0,
  },
  backButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
    flexShrink: 0,
  },
  headerTitle: {
    fontSize: 20,
    fontWeight: '800',
    color: '#0F2E28',
    letterSpacing: -0.3,
    flexShrink: 1,
  },
  headerTitleCompact: {
    fontSize: 18,
  },
  markAllBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#ECF7F1',
    borderWidth: 1,
    borderColor: '#CFE8DB',
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 999,
    flexShrink: 0,
  },
  markAllBtnCompact: {
    paddingHorizontal: 9,
    paddingVertical: 6,
  },
  markAllText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#0D5C46',
  },
  markAllTextCompact: {
    fontSize: 11.5,
  },

  // Fixed-height non-flex filter bar container prevents RN-Web height flicker
  chipsBarWrapper: {
    backgroundColor: '#F3F8F5',
    paddingTop: 12,
    paddingBottom: 8,
    flexGrow: 0,
    flexShrink: 0,
  },
  chipsScrollView: {
    flexGrow: 0,
    flexShrink: 0,
  },
  chipsScrollContent: {
    paddingHorizontal: 16,
    gap: 8,
    flexDirection: 'row',
    alignItems: 'center',
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 36,
    paddingHorizontal: 14,
    borderRadius: 999,
    flexShrink: 0,
  },
  chipActive: {
    backgroundColor: '#0D5C46',
    borderWidth: 1,
    borderColor: '#0D5C46',
  },
  chipInactive: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  chipText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: '#334155',
  },
  chipTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  chipCountPill: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 999,
  },
  chipCountPillActive: {
    backgroundColor: 'rgba(255, 255, 255, 0.22)',
  },
  chipCountPillInactive: {
    backgroundColor: '#F1F5F9',
  },
  chipCountText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#475569',
  },
  chipCountTextActive: {
    color: '#FFFFFF',
  },

  centerContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
  },
  retryBtn: {
    marginTop: 16,
    backgroundColor: '#0D5C46',
    paddingHorizontal: 24,
    height: 44,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  retryBtnText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 14,
  },

  listContent: {
    paddingHorizontal: 16,
    paddingTop: 6,
    gap: 12,
    width: '100%',
    maxWidth: 680,
    alignSelf: 'center',
  },

  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E6EFE9',
    padding: 14,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    shadowColor: '#102B2A',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04,
    shadowRadius: 5,
    elevation: 1,
  },
  cardCompact: {
    padding: 12,
    gap: 10,
  },
  cardUnread: {
    borderColor: '#BCE3CE',
    backgroundColor: '#F9FDFA',
  },
  cardIconBox: {
    width: 42,
    height: 42,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    marginTop: 2,
  },
  cardIconBoxCompact: {
    width: 38,
    height: 38,
    borderRadius: 11,
  },
  cardBody: {
    flex: 1,
    minWidth: 0,
  },
  cardTopRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
  },
  cardTitlePressable: {
    flex: 1,
    minWidth: 0,
  },
  titleLine: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
  },
  unreadDotInline: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: '#16A34A',
    marginTop: 6,
    flexShrink: 0,
  },
  cardTitle: {
    flex: 1,
    fontSize: 14.5,
    fontWeight: '600',
    color: '#0F2922',
    lineHeight: 20,
  },
  cardTitleCompact: {
    fontSize: 13.5,
    lineHeight: 18.5,
  },
  cardTitleUnread: {
    fontWeight: '700',
  },
  cardTopMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
    marginTop: 1,
  },
  cardTime: {
    fontSize: 11.5,
    fontWeight: '500',
    color: '#64748B',
  },
  dismissBtn: {
    padding: 4,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardLowerPressable: {
    marginTop: 4,
  },
  cardMessage: {
    fontSize: 13,
    color: '#475569',
    lineHeight: 18.5,
  },
  cardFooterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginTop: 10,
  },
  cardBadgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    alignItems: 'center',
    flex: 1,
    minWidth: 0,
  },
  tagBadge: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
  },
  tagText: {
    fontSize: 11,
    fontWeight: '700',
  },
  clubBadge: {
    backgroundColor: '#ECFDF5',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#C6F6D5',
    maxWidth: 180,
  },
  clubBadgeText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#166534',
  },
  emptyContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 60,
    paddingHorizontal: 32,
  },
  emptyIconCircle: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: '#E2ECE6',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  emptyTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: '#0F2922',
    marginBottom: 6,
    textAlign: 'center',
  },
  emptySubtitle: {
    fontSize: 13,
    color: '#64748B',
    textAlign: 'center',
    lineHeight: 19,
  },

  // Detail Popup Modal
  popupBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 24,
  },
  popupCard: {
    width: '100%',
    maxWidth: 460,
    maxHeight: '80%',
    backgroundColor: '#FFFFFF',
    borderRadius: 22,
    borderWidth: 1,
    borderColor: '#E2ECE6',
    padding: 20,
    shadowColor: '#0F2922',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.16,
    shadowRadius: 24,
    elevation: 10,
  },
  popupHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#EEF4F1',
  },
  popupHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
    minWidth: 0,
  },
  popupIconBox: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  popupBadgesWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
  },
  popupCloseIconBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  popupBodyScroll: {
    flexGrow: 0,
    marginTop: 14,
  },
  popupBodyContent: {
    gap: 10,
    paddingBottom: 4,
  },
  popupTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: '#0F2922',
    lineHeight: 23,
  },
  popupTimeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  popupTimeText: {
    fontSize: 12,
    fontWeight: '500',
    color: '#64748B',
  },
  popupMessageBox: {
    backgroundColor: '#F7FAF8',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E6EFE9',
    padding: 14,
    marginTop: 4,
  },
  popupMessage: {
    fontSize: 14,
    color: '#1E293B',
    lineHeight: 21,
  },
  popupFooter: {
    marginTop: 16,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#EEF4F1',
  },
  popupCloseBtn: {
    height: 44,
    borderRadius: 12,
    backgroundColor: '#0D5C46',
    alignItems: 'center',
    justifyContent: 'center',
  },
  popupCloseBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
});
