/**
 * Pickleball Multi-Club Platform — Platform Admin Clubs Directory
 *
 * Dedicated administrative overview for authorized platform owners:
 * - Visual match to mobile reference screenshot:
 *   - Top header with official Pickleball product logo (no menu button)
 *   - Title "Clubs" & subtitle "All registered facilities on the platform"
 *   - 2x2 summary metric cards with icon squircles (Total, Active, Inactive/Suspended, Platform Members)
 *   - Status filter pills with counts (All Facilities, Active, Inactive)
 *   - Search input with right-aligned filter button
 *   - Club cards featuring that specific club's own uploaded logo (from real media URL),
 *     or neutral placeholder if not uploaded / on load error
 *   - Metadata hierarchy: Name, Status badge, slug (/slug), active members, registration date, location
 *   - "Inspect Facility Profile" solid green button on the right, slightly lower
 * - Comprehensive Facility Inspection modal preserving real-time status management (Suspend / Reactivate)
 * - Links to public club discovery view without duplicating club management controls
 * - Standardized PlatformShell with consistent navigation, zero overlap under bottom navbar
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  FlatList,
  Image,
  Linking,
  Modal,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AlertCircle,
  AlertTriangle,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  Eye,
  Globe,
  Info,
  Link2,
  Mail,
  MapPin,
  PauseCircle,
  Phone,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  User,
  Users,
  X,
  XCircle,
} from 'lucide-react-native';

import {
  AppText,
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingState,
  PlatformButton,
  PlatformShell,
  SearchInput,
} from '@/components';
import {
  PlatformClubItem,
  PlatformClubsSummary,
  platformApplicationsApi,
} from '@/services/api/clubApplications';
import { usePlatformRealtimeSync } from '@/hooks/usePlatformRealtimeSync';
import { Radius, Spacing } from '@/theme';
import { resolveMediaUrl } from '@/utils';

type StatusFilter = 'all' | 'active' | 'inactive';

function formatRegistrationDate(dateStr?: string | null): string {
  if (!dateStr) return '';
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return '';
  return `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}`;
}

const ORDERED_WEEKDAYS = [
  { abbr: 'mon', full: 'Monday' },
  { abbr: 'tue', full: 'Tuesday' },
  { abbr: 'wed', full: 'Wednesday' },
  { abbr: 'thu', full: 'Thursday' },
  { abbr: 'fri', full: 'Friday' },
  { abbr: 'sat', full: 'Saturday' },
  { abbr: 'sun', full: 'Sunday' },
] as const;

function formatOperatingDays(raw?: string | null): string {
  if (!raw || !raw.trim()) return 'Schedule not configured';
  const trimmed = raw.trim();
  if (/closed/i.test(trimmed)) return 'Closed';

  // Handle comma/array-like lists such as "Mon,Tue,Wed,Thu,Fri,Sat,Sun" or '["Mon","Tue"]'
  const cleaned = trimmed.replace(/[\[\]"']/g, '');
  const parts = cleaned
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);

  if (parts.length <= 1) {
    return cleaned.replace(/\s*-\s*/g, ' – ');
  }

  const indices: number[] = [];
  for (const part of parts) {
    const key = part.toLowerCase().slice(0, 3);
    const idx = ORDERED_WEEKDAYS.findIndex((d) => d.abbr === key);
    if (idx === -1) {
      return parts.join(', ');
    }
    if (!indices.includes(idx)) indices.push(idx);
  }
  indices.sort((a, b) => a - b);

  if (indices.length === 7) return 'Monday – Sunday';
  if (
    indices.length === 5 &&
    indices[0] === 0 &&
    indices[4] === 4
  ) {
    return 'Monday – Friday';
  }
  if (indices.length === 2 && indices[0] === 5 && indices[1] === 6) {
    return 'Saturday – Sunday';
  }

  // Contiguous multi-day span (>= 3 days)
  const isContiguous =
    indices.length >= 3 &&
    indices.every((v, i) => i === 0 || v === indices[i - 1] + 1);
  if (isContiguous) {
    return `${ORDERED_WEEKDAYS[indices[0]].full} – ${ORDERED_WEEKDAYS[indices[indices.length - 1]].full}`;
  }

  return indices.map((i) => ORDERED_WEEKDAYS[i].full).join(', ');
}

function formatOperatingHours(opening?: string | null, closing?: string | null): string {
  if (!opening && !closing) return 'Hours not specified';
  const start = opening ? opening.slice(0, 5) : '--:--';
  const end = closing ? closing.slice(0, 5) : '--:--';
  return `${start} – ${end}`;
}

export default function PlatformClubsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();

  const [clubs, setClubs] = useState<PlatformClubItem[]>([]);
  const [clubsSummary, setClubsSummary] = useState<PlatformClubsSummary | null>(null);
  const [filter, setFilter] = useState<StatusFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Detail Modal
  const [selectedClub, setSelectedClub] = useState<PlatformClubItem | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const handleCopyValue = (key: string, value?: string | null) => {
    if (!value) return;
    if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(value).catch(() => {});
    }
    setCopiedKey(key);
    setTimeout(() => {
      setCopiedKey((prev) => (prev === key ? null : prev));
    }, 2000);
  };

  // Administrative Public Facility Preview (In-App Preview without portal/session switching)
  const [previewClub, setPreviewClub] = useState<PlatformClubItem | null>(null);

  const openPublicPreview = (club: PlatformClubItem) => {
    setSelectedClub(null);
    setPreviewClub(club);
  };

  const closePublicPreview = () => {
    const club = previewClub;
    setPreviewClub(null);
    if (club) {
      setSelectedClub(club);
    }
  };

  const handleViewPublicClub = (club: PlatformClubItem) => {
    openPublicPreview(club);
  };

  const handleOpenInNewTab = (club: PlatformClubItem) => {
    const rawIdentifier = club.slug || club.id || '';
    const cleanIdentifier = String(rawIdentifier).replace(/^\/+/, '');
    const targetUrl = `/club/${encodeURIComponent(cleanIdentifier)}`;
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      window.open(targetUrl, '_blank');
    } else {
      Linking.openURL(targetUrl).catch(() => {});
    }
  };

  // Status Change State (Suspend / Reactivate)
  const [statusTarget, setStatusTarget] = useState<{
    club: PlatformClubItem;
    targetActive: boolean;
  } | null>(null);
  const [statusReason, setStatusReason] = useState('');
  const [isUpdatingStatus, setIsUpdatingStatus] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [statusSuccessMessage, setStatusSuccessMessage] = useState<string | null>(null);

  const isMobile = width < 768;

  const openStatusModal = (club: PlatformClubItem, targetActive: boolean) => {
    setStatusTarget({ club, targetActive });
    setStatusReason('');
    setStatusError(null);
  };

  const handleStatusSubmit = async () => {
    if (!statusTarget) return;
    const trimmed = statusReason.trim();
    if (trimmed.length < 5) {
      setStatusError('Please enter an administrative reason of at least 5 characters.');
      return;
    }

    setIsUpdatingStatus(true);
    setStatusError(null);

    try {
      const res = await platformApplicationsApi.updateClubStatus(
        statusTarget.club.id,
        statusTarget.targetActive,
        trimmed
      );

      // Update in clubs array
      setClubs((prev) =>
        prev.map((c) => (c.id === res.id ? { ...c, is_active: res.is_active } : c))
      );

      // Update currently selected club
      if (selectedClub && selectedClub.id === res.id) {
        setSelectedClub((prev) => (prev ? { ...prev, is_active: res.is_active } : null));
      }

      setStatusSuccessMessage(
        res.is_active
          ? `Facility "${res.name}" has been successfully reactivated.`
          : `Facility "${res.name}" has been suspended from the platform.`
      );
      setStatusTarget(null);
      setStatusReason('');
    } catch (err: any) {
      const msg =
        err?.response?.data?.detail ||
        err?.message ||
        'Failed to update facility status. Please verify permissions and try again.';
      setStatusError(msg);
    } finally {
      setIsUpdatingStatus(false);
    }
  };

  const fetchClubs = useCallback(async (isRefresh = false) => {
    if (isRefresh) {
      setIsRefreshing(true);
    } else {
      setIsLoading(true);
    }
    setError(null);

    try {
      const res = await platformApplicationsApi.listClubs();
      setClubs(res.items || []);
      setClubsSummary(res.summary ?? null);
    } catch (err: any) {
      const msg = err?.response?.data?.detail || err?.message || 'Failed to fetch platform clubs';
      setError(msg);
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, []);

  const didMountRef = useRef(false);
  useEffect(() => {
    didMountRef.current = true;
    fetchClubs();
  }, [fetchClubs]);

  useFocusEffect(
    useCallback(() => {
      if (!didMountRef.current) return;
      fetchClubs(true);
    }, [fetchClubs])
  );

  usePlatformRealtimeSync(() => fetchClubs(true), true);

  const activeCount = clubsSummary?.active_facilities ?? clubs.filter((c) => c.is_active).length;
  const inactiveCount = clubsSummary?.inactive_facilities ?? clubs.filter((c) => !c.is_active).length;
  const totalCount = clubsSummary?.total_facilities ?? clubs.length;

  const filteredClubs = clubs
    .filter((c) => {
      if (filter === 'active') return c.is_active;
      if (filter === 'inactive') return !c.is_active;
      return true;
    })
    .filter((c) => {
      if (!searchQuery.trim()) return true;
      const query = searchQuery.toLowerCase();
      return (
        c.name.toLowerCase().includes(query) ||
        c.slug.toLowerCase().includes(query) ||
        (c.city && c.city.toLowerCase().includes(query)) ||
        (c.state && c.state.toLowerCase().includes(query)) ||
        (c.contact_email && c.contact_email.toLowerCase().includes(query))
      );
    });

  return (
    <PlatformShell
      activeTab="clubs"
      onRefresh={() => fetchClubs(true)}
      isRefreshing={isRefreshing}
    >
      {isLoading ? (
        <LoadingState message="Loading platform facilities directory..." />
      ) : error ? (
        <ErrorState message={error} onRetry={() => fetchClubs(true)} />
      ) : (
        <FlatList
          data={filteredClubs}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.listContent}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={isRefreshing}
              onRefresh={() => fetchClubs(true)}
              tintColor="#18794E"
            />
          }
          ListHeaderComponent={
            <View style={styles.listHeaderWrapper}>
              {/* Screen Title & Subtitle */}
              <View style={styles.headerSection}>
                <AppText style={styles.screenTitle}>Clubs</AppText>
                <AppText style={styles.screenSubtitle}>
                  All registered facilities on the platform
                </AppText>
              </View>

              {/* Facility Summary Metrics Grid */}
              <View style={styles.kpiGrid}>
                {/* Total Facilities */}
                <View style={[styles.kpiCard, isMobile ? styles.kpiCardMobile : styles.kpiCardDesktop]}>
                  <View style={[styles.kpiIconBox, { backgroundColor: '#E6F4EA' }]}>
                    <Building2 size={20} color="#16A34A" />
                  </View>
                  <View style={styles.kpiTextBox}>
                    <AppText style={styles.kpiLabel}>Total Facilities</AppText>
                    <AppText style={styles.kpiValue}>{totalCount}</AppText>
                  </View>
                </View>

                {/* Active Facilities */}
                <View style={[styles.kpiCard, isMobile ? styles.kpiCardMobile : styles.kpiCardDesktop]}>
                  <View style={[styles.kpiIconBox, { backgroundColor: '#E0F2FE' }]}>
                    <Users size={20} color="#0284C7" />
                  </View>
                  <View style={styles.kpiTextBox}>
                    <AppText style={styles.kpiLabel}>Active Facilities</AppText>
                    <AppText style={styles.kpiValue}>{activeCount}</AppText>
                  </View>
                </View>

                {/* Inactive / Suspended */}
                <View style={[styles.kpiCard, isMobile ? styles.kpiCardMobile : styles.kpiCardDesktop]}>
                  <View style={[styles.kpiIconBox, { backgroundColor: '#FEF3C7' }]}>
                    <PauseCircle size={20} color="#D97706" />
                  </View>
                  <View style={styles.kpiTextBox}>
                    <AppText style={styles.kpiLabel}>Inactive / Suspended</AppText>
                    <AppText style={styles.kpiValue}>{inactiveCount}</AppText>
                  </View>
                </View>
              </View>

              {/* Status Filter Tabs (Horizontally Scrollable) */}
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={styles.filterScroll}
                contentContainerStyle={styles.filterRow}
              >
                <TouchableOpacity
                  style={[styles.filterPill, filter === 'all' && styles.filterPillActive]}
                  onPress={() => setFilter('all')}
                  activeOpacity={0.7}
                >
                  <AppText style={[styles.filterPillText, filter === 'all' && styles.filterPillTextActive]}>
                    All Facilities
                  </AppText>
                  <View
                    style={[
                      styles.filterBadge,
                      filter === 'all' ? styles.filterBadgeActive : styles.filterBadgeInactive,
                    ]}
                  >
                    <AppText
                      style={[
                        styles.filterBadgeText,
                        filter === 'all' ? styles.filterBadgeTextActive : styles.filterBadgeTextInactive,
                      ]}
                    >
                      {totalCount}
                    </AppText>
                  </View>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.filterPill, filter === 'active' && styles.filterPillActive]}
                  onPress={() => setFilter('active')}
                  activeOpacity={0.7}
                >
                  <AppText style={[styles.filterPillText, filter === 'active' && styles.filterPillTextActive]}>
                    Active
                  </AppText>
                  <View
                    style={[
                      styles.filterBadge,
                      filter === 'active' ? styles.filterBadgeActive : styles.filterBadgeInactive,
                    ]}
                  >
                    <AppText
                      style={[
                        styles.filterBadgeText,
                        filter === 'active' ? styles.filterBadgeTextActive : styles.filterBadgeTextInactive,
                      ]}
                    >
                      {activeCount}
                    </AppText>
                  </View>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.filterPill, filter === 'inactive' && styles.filterPillActive]}
                  onPress={() => setFilter('inactive')}
                  activeOpacity={0.7}
                >
                  <AppText style={[styles.filterPillText, filter === 'inactive' && styles.filterPillTextActive]}>
                    Inactive
                  </AppText>
                  <View
                    style={[
                      styles.filterBadge,
                      filter === 'inactive' ? styles.filterBadgeActive : styles.filterBadgeInactive,
                    ]}
                  >
                    <AppText
                      style={[
                        styles.filterBadgeText,
                        filter === 'inactive' ? styles.filterBadgeTextActive : styles.filterBadgeTextInactive,
                      ]}
                    >
                      {inactiveCount}
                    </AppText>
                  </View>
                </TouchableOpacity>
              </ScrollView>

              {/* Search Bar & Filter Button */}
              <View style={styles.searchRow}>
                <SearchInput
                  containerStyle={styles.searchBox}
                  inputStyle={styles.searchInput}
                  iconSize={18}
                  iconColor="#9CA3AF"
                  iconStyle={styles.searchIcon}
                  clearIconSize={16}
                  clearIconColor="#667776"
                  placeholder="Search by facility name, slug, city, or contact email"
                  placeholderTextColor="#9CA3AF"
                  value={searchQuery}
                  onChangeText={setSearchQuery}
                  clearAccessibilityLabel="Clear club search"
                />

                <TouchableOpacity
                  style={styles.filterBtn}
                  onPress={() => {
                    if (filter === 'all') setFilter('active');
                    else if (filter === 'active') setFilter('inactive');
                    else setFilter('all');
                  }}
                  activeOpacity={0.7}
                  accessibilityLabel="Cycle facility status filter"
                  accessibilityRole="button"
                >
                  <SlidersHorizontal size={18} color="#4B5563" />
                </TouchableOpacity>
              </View>
            </View>
          }
          ListEmptyComponent={
            <Card style={styles.emptyCard}>
              <EmptyState
                icon="🏢"
                title="No Facilities Found"
                description={
                  searchQuery
                    ? `No registered clubs match the query "${searchQuery}".`
                    : filter !== 'all'
                    ? `No clubs found with status "${filter}".`
                    : 'There are currently no approved clubs on the platform.'
                }
              />
            </Card>
          }
          renderItem={({ item }) => (
            <ClubItemCard
              item={item}
              onInspect={(club) => setSelectedClub(club)}
            />
          )}
        />
      )}

      {/* ─── Club Details Inspection Modal ───────────────────────────────────── */}
      <Modal
        visible={!!selectedClub}
        animationType={isMobile ? 'slide' : 'fade'}
        transparent
        onRequestClose={() => setSelectedClub(null)}
      >
        <View
          style={[
            styles.modalOverlay,
            !isMobile && styles.modalOverlayDesktop,
          ]}
        >
          <TouchableOpacity
            style={styles.modalBackdropHit}
            activeOpacity={1}
            onPress={() => setSelectedClub(null)}
            accessibilityLabel="Close facility inspection overlay"
          />

          <View
            style={[
              styles.modalCard,
              isMobile ? styles.modalCardMobile : styles.modalCardDesktop,
            ]}
          >
            {/* 1. Compact Sticky Header */}
            <View style={styles.modalHeader}>
              <View style={styles.modalHeaderTitleGroup}>
                <View style={styles.modalTitleRow}>
                  <AppText style={styles.modalClubTitle}>
                    {selectedClub?.name}
                  </AppText>
                </View>

                <View style={styles.modalMetaLine}>
                  <AppText style={styles.modalMetaSlug} numberOfLines={1}>
                    /{selectedClub?.slug}
                  </AppText>
                </View>

                {selectedClub?.id && (
                  <View style={styles.modalIdRow}>
                    <AppText style={styles.modalIdText} selectable>
                      Platform ID: {selectedClub.id}
                    </AppText>
                    <TouchableOpacity
                      style={styles.inlineCopyBtn}
                      onPress={() => handleCopyValue('id', selectedClub.id)}
                      hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                      accessibilityRole="button"
                      accessibilityLabel="Copy Platform ID"
                    >
                      {copiedKey === 'id' ? (
                        <Check size={12} color="#15803D" strokeWidth={2.5} />
                      ) : (
                        <Copy size={12} color="#64748B" />
                      )}
                      <AppText
                        style={[
                          styles.inlineCopyText,
                          copiedKey === 'id' && { color: '#15803D' },
                        ]}
                      >
                        {copiedKey === 'id' ? 'Copied' : 'Copy'}
                      </AppText>
                    </TouchableOpacity>
                  </View>
                )}
              </View>

              <TouchableOpacity
                onPress={() => setSelectedClub(null)}
                style={styles.modalCloseBtn}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                accessibilityRole="button"
                accessibilityLabel="Close facility inspection"
              >
                <X size={18} color="#334155" strokeWidth={2.2} />
              </TouchableOpacity>
            </View>

            {/* 2. Independently Scrollable Body */}
            <ScrollView
              style={styles.modalScroll}
              contentContainerStyle={styles.modalBody}
              showsVerticalScrollIndicator={false}
            >
              {selectedClub && (
                <>
                  {statusSuccessMessage && (
                    <View style={styles.modalSuccessBanner}>
                      <CheckCircle2 size={16} color="#15803D" style={{ flexShrink: 0 }} />
                      <AppText style={styles.modalSuccessText}>{statusSuccessMessage}</AppText>
                    </View>
                  )}

                  {/* Compact Facility Status Card */}
                  <View style={styles.modalSection}>
                    <AppText style={styles.modalSectionTitle}>Facility Status</AppText>
                    <View
                      style={[
                        styles.modalStatusCard,
                        selectedClub.is_active
                          ? styles.statusBannerActive
                          : styles.statusBannerInactive,
                      ]}
                    >
                      <View
                        style={[
                          styles.statusTagPill,
                          selectedClub.is_active
                            ? styles.statusTagPillActive
                            : styles.statusTagPillInactive,
                        ]}
                      >
                        <View
                          style={[
                            styles.statusTagDot,
                            { backgroundColor: selectedClub.is_active ? '#16A34A' : '#DC2626' },
                          ]}
                        />
                        <AppText
                          style={[
                            styles.statusTagText,
                            { color: selectedClub.is_active ? '#15803D' : '#DC2626' },
                          ]}
                        >
                          {selectedClub.is_active ? 'Active' : 'Suspended'}
                        </AppText>
                      </View>
                      <AppText style={styles.statusBannerDesc}>
                        {selectedClub.is_active
                          ? 'All facility services are operational.'
                          : 'This facility is suspended from platform operations.'}
                      </AppText>
                    </View>
                  </View>

                  {/* Overview Statistics (2 balanced metric cards + compact metadata rows) */}
                  <View style={styles.modalSection}>
                    <AppText style={styles.modalSectionTitle}>Overview</AppText>
                    <View style={styles.modalStatRow}>
                      <View style={styles.modalStatCard}>
                        <View style={styles.modalStatHeader}>
                          <View style={[styles.modalStatIcon, { backgroundColor: '#ECFDF5' }]}>
                            <Users size={15} color="#15803D" />
                          </View>
                          <AppText style={styles.modalStatLabel}>Active Players</AppText>
                        </View>
                        <AppText style={styles.modalStatNumber}>
                          {selectedClub.active_members_count}
                        </AppText>
                      </View>

                      <View style={styles.modalStatCard}>
                        <View style={styles.modalStatHeader}>
                          <View style={[styles.modalStatIcon, { backgroundColor: '#EFF6FF' }]}>
                            <ShieldCheck size={15} color="#0284C7" />
                          </View>
                          <AppText style={styles.modalStatLabel}>Club Staff</AppText>
                        </View>
                        <AppText style={styles.modalStatNumber}>
                          {selectedClub.staff_count ?? 0}
                        </AppText>
                      </View>
                    </View>

                    <View style={styles.modalSectionCard}>
                      <View style={styles.compactMetaRow}>
                        <View style={styles.compactMetaLeft}>
                          <Link2 size={14} color="#64748B" style={styles.compactMetaIcon} />
                          <View style={styles.infoTextCol}>
                            <AppText style={styles.infoLabel}>Unique Slug</AppText>
                            <AppText style={styles.infoValueMono} selectable>
                              /{selectedClub.slug}
                            </AppText>
                          </View>
                        </View>
                        <TouchableOpacity
                          style={styles.inlineCopyBtn}
                          onPress={() => handleCopyValue('slug', `/${selectedClub.slug}`)}
                          hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                          accessibilityRole="button"
                          accessibilityLabel="Copy Unique Slug"
                        >
                          {copiedKey === 'slug' ? (
                            <Check size={12} color="#15803D" strokeWidth={2.5} />
                          ) : (
                            <Copy size={12} color="#64748B" />
                          )}
                          <AppText
                            style={[
                              styles.inlineCopyText,
                              copiedKey === 'slug' && { color: '#15803D' },
                            ]}
                          >
                            {copiedKey === 'slug' ? 'Copied' : 'Copy'}
                          </AppText>
                        </TouchableOpacity>
                      </View>

                      <View style={styles.rowDivider} />

                      <View style={styles.compactMetaRow}>
                        <View style={styles.compactMetaLeft}>
                          <Clock size={14} color="#64748B" style={styles.compactMetaIcon} />
                          <View style={styles.infoTextCol}>
                            <AppText style={styles.infoLabel}>Timezone</AppText>
                            <AppText style={styles.infoValue}>
                              {selectedClub.timezone || 'UTC'}
                            </AppText>
                          </View>
                        </View>
                        {selectedClub.created_at ? (
                          <View style={styles.compactDateBadge}>
                            <Calendar size={12} color="#64748B" />
                            <AppText style={styles.compactDateText}>
                              Since {formatRegistrationDate(selectedClub.created_at)}
                            </AppText>
                          </View>
                        ) : null}
                      </View>
                    </View>
                  </View>

                  {/* Contact & Location */}
                  <View style={styles.modalSection}>
                    <AppText style={styles.modalSectionTitle}>Contact & Location</AppText>
                    <View style={styles.modalSectionCard}>
                      <View style={styles.infoRow}>
                        <MapPin size={15} color="#64748B" style={styles.infoIcon} />
                        <View style={styles.infoTextCol}>
                          <AppText style={styles.infoLabel}>Physical Address</AppText>
                          <AppText style={styles.infoValue}>
                            {[
                              selectedClub.address_line1,
                              selectedClub.address_line2,
                              selectedClub.city,
                              selectedClub.state,
                              selectedClub.postal_code,
                              selectedClub.country,
                            ]
                              .filter(Boolean)
                              .join(', ') || 'No physical address recorded'}
                          </AppText>
                        </View>
                      </View>

                      {selectedClub.contact_email ? (
                        <>
                          <View style={styles.rowDivider} />
                          <View style={styles.infoRow}>
                            <Mail size={15} color="#64748B" style={styles.infoIcon} />
                            <View style={styles.infoTextCol}>
                              <AppText style={styles.infoLabel}>Contact Email</AppText>
                              <AppText style={styles.infoValue} selectable>
                                {selectedClub.contact_email}
                              </AppText>
                            </View>
                          </View>
                        </>
                      ) : null}

                      {selectedClub.contact_phone ? (
                        <>
                          <View style={styles.rowDivider} />
                          <View style={styles.infoRow}>
                            <Phone size={15} color="#64748B" style={styles.infoIcon} />
                            <View style={styles.infoTextCol}>
                              <AppText style={styles.infoLabel}>Contact Phone</AppText>
                              <AppText style={styles.infoValue} selectable>
                                {selectedClub.contact_phone}
                              </AppText>
                            </View>
                          </View>
                        </>
                      ) : null}

                      {selectedClub.website ? (
                        <>
                          <View style={styles.rowDivider} />
                          <View style={styles.infoRow}>
                            <Globe size={15} color="#64748B" style={styles.infoIcon} />
                            <View style={styles.infoTextCol}>
                              <AppText style={styles.infoLabel}>Official Website</AppText>
                              <AppText style={[styles.infoValue, { color: '#15803D' }]} selectable>
                                {selectedClub.website}
                              </AppText>
                            </View>
                          </View>
                        </>
                      ) : null}
                    </View>
                  </View>

                  {/* Operating Schedule */}
                  <View style={styles.modalSection}>
                    <AppText style={styles.modalSectionTitle}>Operating Schedule</AppText>
                    <View style={styles.modalSectionCard}>
                      <View style={styles.infoRow}>
                        <Clock size={15} color="#64748B" style={styles.infoIcon} />
                        <View style={styles.infoTextCol}>
                          <AppText style={styles.scheduleDaysText}>
                            {formatOperatingDays(selectedClub.operating_days)}
                          </AppText>
                          <AppText style={styles.scheduleHoursText}>
                            {formatOperatingHours(
                              selectedClub.opening_time,
                              selectedClub.closing_time
                            )}
                          </AppText>
                        </View>
                      </View>
                    </View>
                  </View>
                </>
              )}
            </ScrollView>

            {/* 3. Compact Fixed Bottom Action Bar */}
            {selectedClub && (
              <View
                style={[
                  styles.modalFooter,
                  width < 360 ? styles.modalFooterStacked : !isMobile ? styles.modalFooterDesktop : null,
                  { paddingBottom: Math.max(insets.bottom, 12) + 2 },
                ]}
              >
                {selectedClub.is_active ? (
                  <TouchableOpacity
                    style={[styles.suspendBtn, !isMobile && styles.footerBtnDesktop]}
                    onPress={() => openStatusModal(selectedClub, false)}
                    activeOpacity={0.8}
                    accessibilityRole="button"
                    accessibilityLabel="Suspend Facility"
                  >
                    <ShieldAlert size={15} color="#DC2626" />
                    <AppText style={styles.suspendBtnText}>Suspend Facility</AppText>
                  </TouchableOpacity>
                ) : (
                  <TouchableOpacity
                    style={[styles.reactivateBtn, !isMobile && styles.footerBtnDesktop]}
                    onPress={() => openStatusModal(selectedClub, true)}
                    activeOpacity={0.8}
                    accessibilityRole="button"
                    accessibilityLabel="Reactivate Facility"
                  >
                    <CheckCircle2 size={15} color="#15803D" />
                    <AppText style={styles.reactivateBtnText}>Reactivate Facility</AppText>
                  </TouchableOpacity>
                )}

                <TouchableOpacity
                  style={[styles.viewPublicBtn, !isMobile && styles.footerBtnDesktop]}
                  onPress={() => openPublicPreview(selectedClub)}
                  activeOpacity={0.8}
                  accessibilityRole="button"
                  accessibilityLabel="View Public Club"
                >
                  <ExternalLink size={15} color="#15803D" />
                  <AppText style={styles.viewPublicBtnText}>View Public Club</AppText>
                </TouchableOpacity>
              </View>
            )}
          </View>
        </View>
      </Modal>

      {/* ─── Administrative Public Facility Preview Modal ──────────────────────── */}
      <Modal
        visible={!!previewClub}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={closePublicPreview}
      >
        <View style={styles.previewModalContainer}>
          {/* Header Bar */}
          <View style={styles.previewHeaderBar}>
            <View style={styles.previewHeaderLeft}>
              <View style={styles.previewShieldBadge}>
                <ShieldCheck size={14} color="#0E7490" />
                <AppText style={styles.previewShieldText}>ADMIN PREVIEW</AppText>
              </View>
              <AppText variant="heading3" color="primary" numberOfLines={1}>
                {previewClub?.name}
              </AppText>
            </View>

            <View style={styles.previewHeaderActions}>
              <TouchableOpacity
                style={styles.newTabBtn}
                onPress={() => previewClub && handleOpenInNewTab(previewClub)}
                activeOpacity={0.8}
                accessibilityLabel="Open in new browser tab"
              >
                <ExternalLink size={14} color="#176F5B" />
                <AppText style={styles.newTabBtnText}>Open New Tab</AppText>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.closePreviewBtn}
                onPress={closePublicPreview}
                activeOpacity={0.8}
                accessibilityLabel="Close facility preview"
              >
                <X size={18} color="#15362B" />
              </TouchableOpacity>
            </View>
          </View>

          {previewClub && (
            <ScrollView
              contentContainerStyle={styles.previewScrollContent}
              showsVerticalScrollIndicator={false}
            >
              {/* Notice Banner */}
              <View style={styles.previewNoticeCard}>
                <Info size={16} color="#0E7490" style={{ marginTop: 2 }} />
                <View style={{ flex: 1 }}>
                  <AppText style={styles.previewNoticeTitle}>Public Facility Inspection Mode</AppText>
                  <AppText style={styles.previewNoticeBody}>
                    Previewing this club facility as prospective players and the public see it. Platform Administrator session and permissions remain completely isolated.
                  </AppText>
                </View>
              </View>

              {/* Hero Banner Card */}
              <View style={styles.previewHeroCard}>
                {previewClub.cover_image_url ? (
                    <Image
                      source={{ uri: resolveMediaUrl(previewClub.cover_image_url) }}
                      style={styles.previewHeroImage}
                      resizeMode="cover"
                    />
                  ) : null}
                <View style={styles.previewHeroOverlay} />

                <View style={styles.previewHeroContent}>
                  <View style={styles.previewTopRow}>
                    <View style={styles.previewLogoWrap}>
                      {previewClub.logo_url ? (
                          <Image
                            source={{ uri: resolveMediaUrl(previewClub.logo_url) }}
                            style={styles.previewLogo}
                            resizeMode="contain"
                          />
                        ) : (
                          <Building2 size={26} color="#15803D" strokeWidth={1.8} />
                        )}
                    </View>

                    <View
                      style={[
                        styles.previewStatusPill,
                        { backgroundColor: previewClub.is_active ? 'rgba(234, 246, 240, 0.95)' : 'rgba(254, 226, 226, 0.95)' },
                      ]}
                    >
                      <CheckCircle2
                        size={12}
                        color={previewClub.is_active ? '#15803D' : '#DC2626'}
                        strokeWidth={2.4}
                      />
                      <AppText
                        style={[
                          styles.previewStatusText,
                          { color: previewClub.is_active ? '#15803D' : '#DC2626' },
                        ]}
                      >
                        {previewClub.is_active ? 'ACTIVE' : 'SUSPENDED'}
                      </AppText>
                    </View>
                  </View>

                  <AppText variant="heading2" style={styles.previewClubName}>
                    {previewClub.name}
                  </AppText>

                  {previewClub.short_description ? (
                    <AppText style={styles.previewTagline}>
                      {previewClub.short_description}
                    </AppText>
                  ) : null}

                  <View style={styles.previewMetaCol}>
                    <View style={styles.previewMetaItem}>
                      <MapPin size={13} color="#C4DDD4" />
                      <AppText style={styles.previewMetaText}>
                        {[previewClub.address_line1, previewClub.city, previewClub.state, previewClub.country]
                          .filter(Boolean)
                          .join(', ') || 'Address not listed'}
                      </AppText>
                    </View>

                    <View style={styles.previewMetaItem}>
                      <Clock size={13} color="#C4DDD4" />
                      <AppText style={styles.previewMetaText}>
                        {previewClub.operating_days || 'Mon - Sun'} · {previewClub.opening_time ? `${previewClub.opening_time.slice(0, 5)} - ${previewClub.closing_time?.slice(0, 5)}` : 'Standard Hours'} ({previewClub.timezone || 'UTC'})
                      </AppText>
                    </View>
                  </View>
                </View>
              </View>

              {/* Facility Metrics Card */}
              <View style={styles.previewSectionCard}>
                <AppText variant="heading3" color="primary">Facility Overview</AppText>
                <View style={styles.previewMetricsGrid}>
                  <View style={styles.previewMetricItem}>
                    <AppText style={styles.previewMetricVal}>{previewClub.active_members_count ?? 0}</AppText>
                    <AppText style={styles.previewMetricLbl}>Active Members</AppText>
                  </View>
                  <View style={styles.previewMetricItem}>
                    <AppText style={styles.previewMetricVal}>/{previewClub.slug}</AppText>
                    <AppText style={styles.previewMetricLbl}>Public Slug</AppText>
                  </View>
                  <View style={styles.previewMetricItem}>
                    <AppText style={styles.previewMetricVal}>{previewClub.timezone || 'UTC'}</AppText>
                    <AppText style={styles.previewMetricLbl}>Timezone</AppText>
                  </View>
                </View>
              </View>

              {/* About Section */}
              <View style={styles.previewSectionCard}>
                <AppText variant="heading3" color="primary">About This Club</AppText>
                <AppText style={styles.previewAboutBody}>
                  {previewClub.description || previewClub.short_description || `${previewClub.name} is a verified pickleball facility registered on the platform.`}
                </AppText>

                <View style={styles.previewContactList}>
                  {previewClub.contact_email ? (
                    <View style={styles.previewContactRow}>
                      <Mail size={15} color="#5A716A" />
                      <AppText style={styles.previewContactText}>{previewClub.contact_email}</AppText>
                    </View>
                  ) : null}

                  {previewClub.contact_phone ? (
                    <View style={styles.previewContactRow}>
                      <Phone size={15} color="#5A716A" />
                      <AppText style={styles.previewContactText}>{previewClub.contact_phone}</AppText>
                    </View>
                  ) : null}

                  {previewClub.website ? (
                    <TouchableOpacity
                      style={styles.previewContactRow}
                      onPress={() => Linking.openURL(previewClub.website!.startsWith('http') ? previewClub.website! : `https://${previewClub.website}`)}
                      activeOpacity={0.7}
                    >
                      <Globe size={15} color="#176F5B" />
                      <AppText style={[styles.previewContactText, { color: '#176F5B', textDecorationLine: 'underline' }]}>
                        {previewClub.website}
                      </AppText>
                    </TouchableOpacity>
                  ) : null}
                </View>
              </View>
            </ScrollView>
          )}
        </View>
      </Modal>

      {/* ─── Administrative Status Change Confirmation Modal ─────────────────── */}
      <Modal
        visible={!!statusTarget}
        animationType="fade"
        transparent
        onRequestClose={() => setStatusTarget(null)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.confirmModalCard}>
            <View style={styles.confirmModalHeader}>
              <View
                style={[
                  styles.confirmModalIconWrap,
                  { backgroundColor: statusTarget?.targetActive ? '#EAF6F0' : '#FEE2E2' },
                ]}
              >
                {statusTarget?.targetActive ? (
                  <CheckCircle2 size={24} color="#18794E" />
                ) : (
                  <ShieldAlert size={24} color="#DC2626" />
                )}
              </View>
              <AppText variant="heading3" color="primary" style={styles.confirmModalTitle}>
                {statusTarget?.targetActive ? 'Reactivate Facility' : 'Suspend Facility'}
              </AppText>
              <AppText variant="bodySmall" color="secondary" style={styles.confirmModalSubtitle}>
                {statusTarget?.targetActive
                  ? `Reactivate "${statusTarget.club.name}". All member activities, courts, and portals will resume normal operation.`
                  : `Suspend "${statusTarget?.club.name}". Facility access will be paused immediately across the platform.`}
              </AppText>
            </View>

            <View style={styles.confirmReasonBox}>
              <AppText variant="caption" color="primary" style={styles.reasonLabel}>
                Administrative Audit Reason (Required)
              </AppText>
              <TextInput
                style={styles.reasonInput}
                placeholder={
                  statusTarget?.targetActive
                    ? 'State the reason for reactivation (e.g. Compliance verified, payment resolved)...'
                    : 'State the administrative reason for suspension (e.g. Terms violation, operator request)...'
                }
                placeholderTextColor="#8FA39E"
                multiline
                numberOfLines={3}
                value={statusReason}
                onChangeText={setStatusReason}
              />
              {statusError && (
                <View style={styles.reasonErrorRow}>
                  <AlertCircle size={14} color="#DC2626" />
                  <AppText style={styles.reasonErrorText}>{statusError}</AppText>
                </View>
              )}
            </View>

            <View style={styles.confirmModalActions}>
              <TouchableOpacity
                style={styles.cancelBtn}
                onPress={() => setStatusTarget(null)}
                disabled={isUpdatingStatus}
              >
                <AppText style={styles.cancelBtnText}>Cancel</AppText>
              </TouchableOpacity>

              {statusTarget?.targetActive ? (
                <PlatformButton
                  size="sm"
                  label={isUpdatingStatus ? 'Updating...' : 'Confirm Reactivation'}
                  onPress={handleStatusSubmit}
                  loading={isUpdatingStatus}
                />
              ) : (
                <TouchableOpacity
                  style={[styles.submitBtn, styles.submitBtnSuspend]}
                  onPress={handleStatusSubmit}
                  disabled={isUpdatingStatus}
                >
                  <AppText style={styles.submitBtnText}>
                    {isUpdatingStatus ? 'Updating...' : 'Confirm Suspension'}
                  </AppText>
                </TouchableOpacity>
              )}
            </View>
          </View>
        </View>
      </Modal>
    </PlatformShell>
  );
}

/**
 * Single Facility Card matching the visual reference:
 * - Left: Club's own uploaded logo, scoped to this facility, loaded from real media URL
 * - Fallback: Clean neutral placeholder if no logo or load error
 * - Right: Name, ACTIVE/INACTIVE pill, slug, active members count, registered date, location
 * - Bottom Right: "Inspect Facility Profile" solid green button
 */
function ClubItemCard({
  item,
  onInspect,
}: {
  item: PlatformClubItem;
  onInspect: (club: PlatformClubItem) => void;
}) {
  const [imgError, setImgError] = useState(false);
  const logoUri = item.logo_url ? resolveMediaUrl(item.logo_url) : null;
  const hasValidLogo = !!logoUri && !imgError;

  return (
    <Card style={styles.clubCard}>
      <View style={styles.clubCardContent}>
        {/* Left: Club's Own Uploaded Logo / Neutral Placeholder */}
        <View style={styles.logoContainer}>
          {hasValidLogo ? (
            <Image
              source={{ uri: logoUri }}
              style={styles.clubLogoImage}
              resizeMode="contain"
              onError={() => setImgError(true)}
            />
          ) : (
            <View style={styles.logoPlaceholder}>
              <Building2 size={32} color="#9CA3AF" />
            </View>
          )}
        </View>

        {/* Right: Facility Details */}
        <View style={styles.clubDetailsCol}>
          {/* Name & Status */}
          <View style={styles.clubHeaderRow}>
            <AppText style={styles.clubNameText} numberOfLines={1}>
              {item.name}
            </AppText>
            <View
              style={[
                styles.statusPill,
                { backgroundColor: item.is_active ? '#E6F4EA' : '#F3F4F6' },
              ]}
            >
              <View
                style={[
                  styles.statusDot,
                  { backgroundColor: item.is_active ? '#16A34A' : '#9CA3AF' },
                ]}
              />
              <AppText
                style={[
                  styles.statusLabel,
                  { color: item.is_active ? '#15803D' : '#6B7280' },
                ]}
              >
                {item.is_active ? 'ACTIVE' : 'INACTIVE'}
              </AppText>
            </View>
          </View>

          {/* Slug */}
          <View style={styles.clubMetaRow}>
            <Link2 size={13} color="#64748B" />
            <AppText style={styles.clubMetaText} numberOfLines={1}>
              /{item.slug}
            </AppText>
          </View>

          {/* Members */}
          <View style={styles.clubMetaRow}>
            <Users size={13} color="#64748B" />
            <AppText style={styles.clubMetaText}>
              {item.active_members_count} active player {item.active_members_count === 1 ? 'member' : 'members'}
              {item.staff_count !== undefined ? ` • ${item.staff_count} staff` : ''}
            </AppText>
          </View>

          {/* Registration Date */}
          {item.created_at && (
            <View style={styles.clubMetaRow}>
              <Calendar size={13} color="#64748B" />
              <AppText style={styles.clubMetaText}>
                Registered {formatRegistrationDate(item.created_at)}
              </AppText>
            </View>
          )}

          {/* Location */}
          <View style={styles.clubMetaRow}>
            <MapPin size={13} color="#64748B" />
            <AppText style={styles.clubMetaText} numberOfLines={1}>
              {item.city ? `${item.city}, ${item.state || item.country}` : item.country || 'Location unlisted'}
            </AppText>
          </View>
        </View>
      </View>

      {/* Bottom Action: Inspect Facility Profile Button (Standardized Platform Green) */}
      <View style={styles.inspectBtnRow}>
        <PlatformButton
          size="sm"
          label="Inspect Facility Profile"
          leftIcon={<Eye size={14} color="#FFFFFF" strokeWidth={2.2} />}
          onPress={() => onInspect(item)}
          accessibilityLabel={`Inspect profile for ${item.name}`}
        />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  listContent: {
    paddingBottom: 36,
  },
  listHeaderWrapper: {
    paddingBottom: 4,
  },

  // ─── Header Section ────────────────────────────────────────────────────────
  headerSection: {
    paddingTop: 2,
    paddingBottom: 12,
  },
  screenTitle: {
    fontSize: 27,
    fontWeight: '700',
    color: '#0F172A',
    letterSpacing: -0.5,
    lineHeight: 32,
    ...Platform.select({
      web: {
        fontSize: 'clamp(25px, 6vw, 29px)' as any,
      },
    }),
  },
  screenSubtitle: {
    fontSize: 14,
    color: '#64748B',
    lineHeight: 20,
    marginTop: 4,
    flexWrap: 'wrap',
  },

  // ─── Facility KPI Grid ─────────────────────────────────────────────────────
  kpiGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginBottom: 16,
  },
  kpiCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#F1F5F9',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    ...Platform.select({
      web: {
        boxShadow: '0 1px 3px rgba(0,0,0,0.03)',
      },
      default: {
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 1 },
        shadowOpacity: 0.03,
        shadowRadius: 3,
        elevation: 1,
      },
    }),
  },
  kpiCardMobile: {
    flexGrow: 1,
    flexBasis: '46%',
    minWidth: 132,
  },
  kpiCardDesktop: {
    flex: 1,
    minWidth: 0,
  },
  kpiIconBox: {
    width: 38,
    height: 38,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  kpiTextBox: {
    flex: 1,
  },
  kpiLabel: {
    fontSize: 11.5,
    color: '#64748B',
    marginBottom: 2,
  },
  kpiValue: {
    fontSize: 22,
    fontWeight: '800',
    color: '#0F172A',
    letterSpacing: -0.4,
  },

  // ─── Filter Pills ──────────────────────────────────────────────────────────
  filterScroll: {
    marginBottom: 14,
    width: '100%',
  },
  filterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  filterPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 18,
  },
  filterPillActive: {
    backgroundColor: '#15803D',
  },
  filterPillText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: '#334155',
  },
  filterPillTextActive: {
    color: '#FFFFFF',
  },
  filterBadge: {
    borderRadius: 10,
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    minWidth: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterBadgeActive: {
    backgroundColor: '#166534',
  },
  filterBadgeInactive: {
    backgroundColor: '#E2E8F0',
  },
  filterBadgeText: {
    fontSize: 11,
    fontWeight: '700',
  },
  filterBadgeTextActive: {
    color: '#FFFFFF',
  },
  filterBadgeTextInactive: {
    color: '#475569',
  },

  // ─── Search Bar Row ────────────────────────────────────────────────────────
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 14,
    width: '100%',
  },
  searchBox: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    paddingHorizontal: 12,
    height: 44,
    ...Platform.select({
      web: {
        boxShadow: '0 1px 2px rgba(0,0,0,0.02)',
      },
    }),
  },
  searchIcon: {
    marginRight: 8,
    flexShrink: 0,
  },
  searchInput: {
    flex: 1,
    minWidth: 0,
    fontSize: 13.5,
    color: '#0F172A',
    paddingVertical: 0,
  },
  filterBtn: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    ...Platform.select({
      web: {
        boxShadow: '0 1px 2px rgba(0,0,0,0.02)',
      },
    }),
  },

  // ─── Facility Card ─────────────────────────────────────────────────────────
  clubCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 16,
    borderWidth: 1,
    borderColor: '#F1F5F9',
    marginBottom: 12,
    ...Platform.select({
      web: {
        boxShadow: '0 1px 3px rgba(0,0,0,0.03)',
      },
      default: {
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 1 },
        shadowOpacity: 0.03,
        shadowRadius: 3,
        elevation: 1,
      },
    }),
  },
  clubCardContent: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  logoContainer: {
    width: 76,
    height: 76,
    borderRadius: 14,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#F1F5F9',
    overflow: 'hidden',
    padding: 4,
  },
  clubLogoImage: {
    width: '100%',
    height: '100%',
  },
  logoPlaceholder: {
    width: 76,
    height: 76,
    borderRadius: 14,
    backgroundColor: '#F8FAFC',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  clubDetailsCol: {
    flex: 1,
    marginLeft: 14,
  },
  clubHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  clubNameText: {
    fontSize: 16,
    fontWeight: '700',
    color: '#0F172A',
    flex: 1,
    marginRight: 8,
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 12,
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    marginRight: 5,
  },
  statusLabel: {
    fontSize: 11,
    fontWeight: '700',
  },
  clubMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 3,
  },
  clubMetaText: {
    fontSize: 12.5,
    color: '#64748B',
  },

  // ─── Inspect Facility Profile Action ───────────────────────────────────────
  inspectBtnRow: {
    alignItems: 'flex-end',
    marginTop: 10,
  },
  inspectFacilityBtn: {
    backgroundColor: '#15803D',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
    height: 36,
    ...Platform.select({
      web: {
        boxShadow: '0 1px 2px rgba(21,128,61,0.2)',
      },
      default: {
        elevation: 1,
      },
    }),
  },
  inspectFacilityBtnText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#FFFFFF',
  },

  emptyCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: Radius.lg,
    borderWidth: 1,
    borderColor: '#E2EBE6',
    padding: Spacing.lg,
  },

  // ─── Inspection Sheet / Dialog Styles ──────────────────────────────────────
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.5)',
    justifyContent: 'flex-end',
  },
  modalOverlayDesktop: {
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  modalBackdropHit: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  modalCard: {
    backgroundColor: '#F8FAFC',
    width: '100%',
    flexDirection: 'column',
    overflow: 'hidden',
    ...Platform.select({
      web: {
        boxShadow: '0 20px 50px rgba(15, 23, 42, 0.2)',
      },
      default: {
        elevation: 10,
      },
    }),
  },
  modalCardMobile: {
    height: '92%',
    maxHeight: '92%',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
  },
  modalCardDesktop: {
    maxWidth: 620,
    maxHeight: '88%',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    flexShrink: 0,
    zIndex: 2,
    gap: 10,
  },
  modalHeaderTitleGroup: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  modalTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minWidth: 0,
  },
  modalClubTitle: {
    fontSize: 18,
    lineHeight: 24,
    fontWeight: '700',
    color: '#0F172A',
    letterSpacing: -0.3,
    flexShrink: 1,
  },
  modalMetaLine: {
    flexDirection: 'row',
    alignItems: 'center',
    minWidth: 0,
  },
  modalMetaSlug: {
    fontSize: 12.5,
    fontWeight: '600',
    color: '#475569',
  },
  modalIdRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
    minWidth: 0,
  },
  modalIdText: {
    fontSize: 11.5,
    color: '#64748B',
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    flexShrink: 1,
    ...Platform.select({
      web: {
        wordBreak: 'break-all',
        overflowWrap: 'anywhere',
      },
    }),
  },
  inlineCopyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    flexShrink: 0,
  },
  inlineCopyText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#475569',
  },
  modalCloseBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#F1F5F9',
    flexShrink: 0,
  },
  modalScroll: {
    flex: 1,
    minHeight: 0,
  },
  modalBody: {
    padding: 16,
    paddingBottom: 24,
    gap: 16,
  },
  modalSuccessBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#F0FDF4',
    borderWidth: 1,
    borderColor: '#BBF7D0',
    padding: 12,
    borderRadius: 12,
  },
  modalSuccessText: {
    fontSize: 13,
    color: '#15803D',
    fontWeight: '600',
    flex: 1,
    minWidth: 0,
  },
  modalStatusCard: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 14,
    borderWidth: 1,
  },
  statusBannerActive: {
    backgroundColor: '#F0FDF4',
    borderColor: '#BBF7D0',
  },
  statusBannerInactive: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
  },
  statusTagPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    flexShrink: 0,
  },
  statusTagPillActive: {
    backgroundColor: '#DCFCE7',
  },
  statusTagPillInactive: {
    backgroundColor: '#FEE2E2',
  },
  statusTagDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  statusTagText: {
    fontSize: 12,
    fontWeight: '700',
  },
  statusBannerDesc: {
    flex: 1,
    minWidth: 180,
    fontSize: 13,
    lineHeight: 18,
    color: '#334155',
  },
  modalStatRow: {
    flexDirection: 'row',
    gap: 10,
  },
  modalStatCard: {
    flex: 1,
    minWidth: 0,
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 12,
    gap: 8,
  },
  modalStatHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minWidth: 0,
  },
  modalStatIcon: {
    width: 28,
    height: 28,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  modalStatLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: '#64748B',
    flexShrink: 1,
  },
  modalStatNumber: {
    fontSize: 22,
    lineHeight: 26,
    fontWeight: '700',
    color: '#0F172A',
    letterSpacing: -0.4,
  },
  compactMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    minWidth: 0,
  },
  compactMetaLeft: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    flex: 1,
    minWidth: 0,
  },
  compactMetaIcon: {
    marginTop: 3,
    flexShrink: 0,
  },
  compactDateBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    backgroundColor: '#F1F5F9',
    flexShrink: 0,
  },
  compactDateText: {
    fontSize: 11.5,
    color: '#475569',
    fontWeight: '500',
  },
  modalSection: {
    gap: 8,
  },
  modalSectionTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#475569',
    letterSpacing: 0.1,
  },
  modalSectionCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 14,
    gap: 12,
  },
  rowDivider: {
    height: 1,
    backgroundColor: '#F1F5F9',
  },
  infoRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    minWidth: 0,
  },
  infoIcon: {
    marginTop: 2,
    flexShrink: 0,
  },
  infoTextCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  infoLabel: {
    fontSize: 11.5,
    fontWeight: '500',
    color: '#64748B',
  },
  infoValue: {
    fontSize: 13.5,
    lineHeight: 19,
    fontWeight: '500',
    color: '#0F172A',
    ...Platform.select({
      web: {
        wordBreak: 'break-word',
        overflowWrap: 'anywhere',
      },
    }),
  },
  infoValueMono: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '600',
    color: '#0F172A',
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    ...Platform.select({
      web: {
        wordBreak: 'break-word',
        overflowWrap: 'anywhere',
      },
    }),
  },
  scheduleDaysText: {
    fontSize: 13.5,
    lineHeight: 19,
    fontWeight: '600',
    color: '#0F172A',
  },
  scheduleHoursText: {
    fontSize: 13,
    lineHeight: 18,
    color: '#475569',
    marginTop: 1,
  },
  modalFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 16,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    gap: 10,
    flexShrink: 0,
    zIndex: 2,
  },
  modalFooterStacked: {
    flexDirection: 'column',
    alignItems: 'stretch',
  },
  modalFooterDesktop: {
    justifyContent: 'flex-end',
  },
  footerBtnDesktop: {
    flex: 0,
    minWidth: 160,
  },
  suspendBtn: {
    flex: 1,
    height: 40,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 14,
    borderRadius: 10,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
  },
  suspendBtnText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#DC2626',
  },
  reactivateBtn: {
    flex: 1,
    height: 40,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 14,
    borderRadius: 10,
    backgroundColor: '#F0FDF4',
    borderWidth: 1,
    borderColor: '#BBF7D0',
  },
  reactivateBtnText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#15803D',
  },
  viewPublicBtn: {
    flex: 1,
    height: 40,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 14,
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#15803D',
  },
  viewPublicBtnText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#15803D',
  },
  confirmModalCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: Radius.xl,
    padding: Spacing.lg,
    width: '90%',
    maxWidth: 480,
    alignSelf: 'center',
    marginVertical: 'auto',
    gap: Spacing.md,
  },
  confirmModalHeader: {
    alignItems: 'center',
    gap: 8,
    textAlign: 'center',
  },
  confirmModalIconWrap: {
    width: 48,
    height: 48,
    borderRadius: Radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmModalTitle: {
    textAlign: 'center',
  },
  confirmModalSubtitle: {
    textAlign: 'center',
    lineHeight: 18,
  },
  confirmReasonBox: {
    gap: 6,
  },
  reasonLabel: {
    fontSize: 12,
    fontWeight: '600',
  },
  reasonInput: {
    backgroundColor: '#F8FAF9',
    borderWidth: 1,
    borderColor: '#D7E5DE',
    borderRadius: Radius.md,
    padding: Spacing.sm,
    fontSize: 13,
    color: '#122521',
    minHeight: 70,
    textAlignVertical: 'top',
  },
  reasonErrorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 2,
  },
  reasonErrorText: {
    fontSize: 11.5,
    color: '#DC2626',
  },
  confirmModalActions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 10,
    marginTop: 4,
  },
  cancelBtn: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: Radius.md,
    backgroundColor: '#F3F4F6',
  },
  cancelBtnText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#4B5563',
  },
  submitBtn: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: Radius.md,
  },
  submitBtnSuspend: {
    backgroundColor: '#DC2626',
  },
  submitBtnReactivate: {
    backgroundColor: '#18794E',
  },
  submitBtnText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#FFFFFF',
  },

  // ─── Administrative Public Facility Preview Modal ──────────────────────────
  previewModalContainer: {
    flex: 1,
    backgroundColor: '#F8FAF9',
  },
  previewHeaderBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  previewHeaderLeft: {
    flex: 1,
    gap: 4,
    marginRight: 12,
  },
  previewShieldBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    alignSelf: 'flex-start',
    backgroundColor: '#E0F2FE',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: Radius.full,
  },
  previewShieldText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#0369A1',
    letterSpacing: 0.5,
  },
  previewHeaderActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  newTabBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: Radius.md,
    borderWidth: 1,
    borderColor: '#D1E5DE',
    backgroundColor: '#F0FDF4',
  },
  newTabBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#15803D',
  },
  closePreviewBtn: {
    width: 32,
    height: 32,
    borderRadius: Radius.full,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#F1F5F9',
  },
  previewScrollContent: {
    padding: 16,
    gap: 16,
    maxWidth: 900,
    width: '100%',
    alignSelf: 'center',
    paddingBottom: 48,
  },
  previewNoticeCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    backgroundColor: '#F0F9FF',
    borderWidth: 1,
    borderColor: '#BAE6FD',
    borderRadius: Radius.lg,
    padding: 12,
  },
  previewNoticeTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0369A1',
    marginBottom: 2,
  },
  previewNoticeBody: {
    fontSize: 12,
    color: '#0284C7',
    lineHeight: 17,
  },
  previewHeroCard: {
    position: 'relative',
    borderRadius: Radius.xl,
    overflow: 'hidden',
    minHeight: 200,
    backgroundColor: '#0F172A',
  },
  previewHeroImage: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    width: '100%',
    height: '100%',
  },
  previewHeroOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(15, 23, 42, 0.7)',
  },
  previewHeroContent: {
    padding: 20,
    gap: 10,
    position: 'relative',
  },
  previewTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
  },
  previewLogoWrap: {
    width: 60,
    height: 60,
    borderRadius: Radius.lg,
    backgroundColor: '#FFFFFF',
    padding: 4,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.2)',
  },
  previewLogo: {
    width: '100%',
    height: '100%',
  },
  previewStatusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: Radius.full,
  },
  previewStatusText: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.3,
  },
  previewClubName: {
    color: '#FFFFFF',
    fontSize: 22,
    fontWeight: '700',
  },
  previewTagline: {
    color: '#E2E8F0',
    fontSize: 13,
    lineHeight: 18,
  },
  previewMetaCol: {
    gap: 6,
    marginTop: 4,
  },
  previewMetaItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  previewMetaText: {
    color: '#CBD5E1',
    fontSize: 12,
  },
  previewSectionCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: Radius.xl,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    gap: 12,
  },
  previewMetricsGrid: {
    flexDirection: 'row',
    gap: 12,
  },
  previewMetricItem: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    borderRadius: Radius.md,
    padding: 12,
    borderWidth: 1,
    borderColor: '#F1F5F9',
  },
  previewMetricVal: {
    fontSize: 16,
    fontWeight: '700',
    color: '#0F172A',
  },
  previewMetricLbl: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 2,
  },
  previewAboutBody: {
    fontSize: 13,
    color: '#475569',
    lineHeight: 20,
  },
  previewContactList: {
    gap: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  previewContactRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  previewContactText: {
    fontSize: 13,
    color: '#334155',
  },
});
