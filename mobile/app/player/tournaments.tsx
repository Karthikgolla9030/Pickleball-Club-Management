/**
 * Aught2 Pickleball — Player Tournaments Discovery Screen
 *
 * Implements the exact Player-Side Tournament Discovery Page:
 *   - Fixed top header: Hamburger menu [☰], "Tournaments" title, Search [🔍], Bell [🔔] with unread dot
 *   - Premium Discover Hero Banner: Pickleball court imagery, DISCOVER badge, Tournaments heading,
 *     subtitle, integrated search bar with filter sliders button
 *   - 4 Tournament Status Tabs: All (${total}), Registration Open (${open}), Live Now (${live}), Completed (${completed})
 *     with active dark teal (#064E3B) state and dynamic counts
 *   - Side-by-side tournament cards with status badges, format pills, favorites toggle, metadata,
 *     and contextual action buttons ('Register →', 'Watch Live →', 'View Results →')
 *   - Filter modal supporting format, club, and status filters
 *   - Fully connected to backend APIs, real data, and favorites persistence
 */

import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  ImageBackground,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Check,
  ChevronRight,
  Filter,
  LayoutGrid,
  Radio,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Trophy,
  UserPlus,
  X,
} from 'lucide-react-native';

import {
  AppText,
  EmptyState,
  ErrorState,
  LoadingState,
  PlayerTournamentCard,
  PortalSectionHeader,
  Screen,
  SearchInput,
} from '@/components';
import {
  RegistrationDetailsModal,
  TournamentRegistrationModal,
} from '@/components/tournament-registration';
import { useAuth, useClubDiscovery, usePlayerTournaments, useTournamentFavorites } from '@/hooks';
import { Colors, Radius, Shadows, Spacing, Typography } from '@/theme';
import type { TournamentDiscoveryItem, TournamentFormat } from '@/types';
import { getTournamentLifecycle } from '@/utils/competitionLifecycle';

type StatusTabKey = 'all' | 'registration_open' | 'live' | 'completed';

const FORMAT_OPTIONS: { key: string; label: string }[] = [
  { key: 'all', label: 'All Formats' },
  { key: 'pool_play', label: 'Pool Play' },
  { key: 'round_robin', label: 'Round Robin' },
  { key: 'bracket', label: 'Bracket' },
  { key: 'scramble', label: 'Scramble' },
];

export default function PlayerTournamentsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const searchInputRef = useRef<TextInput>(null);
  const { clubId: paramClubId } = useLocalSearchParams<{ clubId?: string }>();

  // Filter States
  const [activeTab, setActiveTab] = useState<StatusTabKey>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [formatFilter, setFormatFilter] = useState<string>('all');
  const [clubFilter, setClubFilter] = useState<string>(paramClubId || 'all');
  const [showFilterModal, setShowFilterModal] = useState(false);
  const [registeringTournament, setRegisteringTournament] = useState<TournamentDiscoveryItem | null>(null);
  const [viewingRegistrationTournament, setViewingRegistrationTournament] = useState<TournamentDiscoveryItem | null>(null);

  React.useEffect(() => {
    if (paramClubId) {
      setClubFilter(paramClubId);
    }
  }, [paramClubId]);

  // Queries & Favorites
  const { isAuthenticated, isLoading: authLoading, isPlatformAdmin } = useAuth();
  const {
    tournaments,
    isLoading,
    isRefetching,
    error,
    refetch,
  } = usePlayerTournaments(clubFilter !== 'all' ? clubFilter : undefined);

  // Automatically refresh tournaments when player visits or switches back to this screen
  useFocusEffect(
    useCallback(() => {
      if (authLoading || !isAuthenticated || isPlatformAdmin) return;
      void refetch();
    }, [authLoading, isAuthenticated, isPlatformAdmin, refetch])
  );

  const { isFavorite, toggleFavorite } = useTournamentFavorites();

  // Dynamic counts for status tabs
  const tabCounts = useMemo(() => {
    let regOpen = 0;
    let live = 0;
    let completed = 0;
    let totalPublished = 0;

    tournaments.forEach((t) => {
      const lc = getTournamentLifecycle(t);
      // Draft tournaments must NEVER be visible or counted on player side
      if (lc.isDraft) return;
      totalPublished++;

      if (lc.isCompleted && !lc.isCancelled) {
        completed++;
      } else if (lc.isLive && !lc.isCancelled) {
        live++;
      } else if (lc.isRegOpen && !lc.isCancelled) {
        regOpen++;
      }
    });

    return {
      all: totalPublished,
      registration_open: regOpen,
      live: live,
      completed: completed,
    };
  }, [tournaments]);

  const { clubs: publicClubs } = useClubDiscovery();

  // Extract unique clubs for filter sheet
  const clubOptions = useMemo(() => {
    const clubsMap = new Map<string, string>();
    if (publicClubs && publicClubs.length > 0) {
      publicClubs.forEach((c) => {
        clubsMap.set(c.id, c.name);
      });
    }
    tournaments.forEach((t) => {
      if (t.status === 'draft') return;
      if (t.club_id && t.club_name) {
        clubsMap.set(t.club_id, t.club_name);
      }
    });
    return Array.from(clubsMap.entries()).map(([id, name]) => ({ id, name }));
  }, [publicClubs, tournaments]);

  // Filter tournaments list
  const filteredTournaments = useMemo(() => {
    const results = tournaments.filter((t) => {
      const lc = getTournamentLifecycle(t);
      // Draft tournaments are strictly forbidden on player side
      if (lc.isDraft) return false;

      // 1. Status Tab filter
      if (activeTab === 'registration_open') {
        if (!lc.isRegOpen) return false;
      } else if (activeTab === 'live') {
        if (!lc.isLive) return false;
      } else if (activeTab === 'completed') {
        if (!lc.isCompleted || lc.isCancelled) return false;
      }

      // 2. Format filter
      if (formatFilter !== 'all' && t.format !== formatFilter) {
        return false;
      }

      // 3. Club filter
      if (clubFilter !== 'all' && t.club_id !== clubFilter) {
        return false;
      }

      // 4. Search query
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const matchName = t.name.toLowerCase().includes(q);
        const matchClub = t.club_name.toLowerCase().includes(q);
        const matchLoc = (t.location_name || '').toLowerCase().includes(q);
        const matchFmt = (t.format_label || t.format || '').toLowerCase().includes(q);
        const matchDesc = (t.description || '').toLowerCase().includes(q);
        if (!matchName && !matchClub && !matchLoc && !matchFmt && !matchDesc) {
          return false;
        }
      }

      return true;
    });

    // Stable sort by scheduled start date
    return results.sort((a, b) => new Date(a.start_date).getTime() - new Date(b.start_date).getTime());
  }, [tournaments, activeTab, formatFilter, clubFilter, searchQuery]);

  // Clear all filters
  const handleClearFilters = () => {
    setActiveTab('all');
    setSearchQuery('');
    setFormatFilter('all');
    setClubFilter('all');
  };

  const hasExtraFilters = formatFilter !== 'all' || clubFilter !== 'all';

  return (
    <Screen safeArea={false} style={styles.screen}>
      {/* ─── PHASE 1: PAGE HEADER ─── */}
      <PortalSectionHeader title="Tournaments" />

      <FlatList
        data={filteredTournaments}
        keyExtractor={(item) => item.id}
        contentContainerStyle={[
          styles.listContent,
          { paddingBottom: Math.max(insets.bottom + 24, 36) },
          filteredTournaments.length === 0 && styles.listContentEmpty,
        ]}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={isRefetching}
            onRefresh={() => void refetch()}
            colors={['#064E3B']}
            tintColor="#064E3B"
          />
        }
        ListHeaderComponent={
          <>
            {/* ─── PHASE 1: DISCOVER HERO BANNER ─── */}
            <View style={styles.heroWrapper}>
              <ImageBackground
                source={require('../../assets/tournaments/hero_discover_banner.jpg')}
                style={styles.heroBackground}
                imageStyle={styles.heroImageStyle}
              >
                {/* Gradient tint overlay */}
                <View style={styles.heroOverlay} />

                {/* Banner Content */}
                <View style={styles.heroContent}>
                  <AppText variant="caption" bold style={styles.heroTag}>
                    DISCOVER
                  </AppText>

                  <AppText variant="title" bold style={styles.heroHeading}>
                    Tournaments
                  </AppText>

                  <AppText variant="caption" style={styles.heroSubtitle}>
                    Browse pickleball competitions across your clubs
                  </AppText>

                  {/* Search Bar Capsule with Filter Button */}
                  <SearchInput
                    ref={searchInputRef}
                    containerStyle={styles.searchCapsule}
                    focusVariant="dark"
                    inputStyle={styles.searchInput}
                    iconSize={16}
                    iconColor="rgba(255, 255, 255, 0.75)"
                    iconStyle={styles.searchIcon}
                    clearIconSize={15}
                    clearIconColor="rgba(255, 255, 255, 0.75)"
                    clearButtonStyle={styles.searchClearBtn}
                    value={searchQuery}
                    onChangeText={setSearchQuery}
                    placeholder="Search tournaments, clubs or locations..."
                    placeholderTextColor="rgba(255, 255, 255, 0.6)"
                    clearAccessibilityLabel="Clear tournament search"
                    rightElement={
                      <TouchableOpacity
                        onPress={() => setShowFilterModal(true)}
                        style={[
                          styles.heroFilterButton,
                          hasExtraFilters && styles.heroFilterButtonActive,
                        ]}
                        activeOpacity={0.8}
                        accessibilityLabel="Open tournament filters"
                        accessibilityRole="button"
                      >
                        <SlidersHorizontal
                          size={16}
                          color={hasExtraFilters ? '#34D399' : '#FFFFFF'}
                          strokeWidth={2}
                        />
                      </TouchableOpacity>
                    }
                  />
                </View>
              </ImageBackground>
            </View>

            {/* ─── PHASE 1: STATUS TABS ─── */}
            <View style={styles.tabsWrapper}>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.tabsScrollContent}
              >
                {/* 1. All */}
                <TouchableOpacity
                  style={[
                    styles.statusTab,
                    activeTab === 'all' ? styles.statusTabActive : styles.statusTabInactive,
                  ]}
                  onPress={() => setActiveTab('all')}
                  activeOpacity={0.8}
                >
                  <LayoutGrid
                    size={15}
                    color={activeTab === 'all' ? '#FFFFFF' : '#334155'}
                    strokeWidth={2}
                  />
                  <AppText
                    variant="caption"
                    bold
                    style={[
                      styles.statusTabText,
                      activeTab === 'all' && styles.statusTabTextActive,
                    ]}
                  >
                    All
                  </AppText>
                  <View
                    style={[
                      styles.statusTabBadge,
                      activeTab === 'all' ? styles.statusTabBadgeActive : styles.statusTabBadgeInactive,
                    ]}
                  >
                    <AppText
                      variant="caption"
                      bold
                      style={[
                        styles.statusTabBadgeText,
                        activeTab === 'all' && styles.statusTabBadgeTextActive,
                      ]}
                    >
                      {tabCounts.all}
                    </AppText>
                  </View>
                </TouchableOpacity>

                {/* 2. Registration Open */}
                <TouchableOpacity
                  style={[
                    styles.statusTab,
                    activeTab === 'registration_open' ? styles.statusTabActive : styles.statusTabInactive,
                  ]}
                  onPress={() => setActiveTab('registration_open')}
                  activeOpacity={0.8}
                >
                  <UserPlus
                    size={15}
                    color={activeTab === 'registration_open' ? '#FFFFFF' : '#334155'}
                    strokeWidth={2}
                  />
                  <AppText
                    variant="caption"
                    bold
                    style={[
                      styles.statusTabText,
                      activeTab === 'registration_open' && styles.statusTabTextActive,
                    ]}
                  >
                    Registration Open
                  </AppText>
                  <View
                    style={[
                      styles.statusTabBadge,
                      activeTab === 'registration_open' ? styles.statusTabBadgeActive : styles.statusTabBadgeInactive,
                    ]}
                  >
                    <AppText
                      variant="caption"
                      bold
                      style={[
                        styles.statusTabBadgeText,
                        activeTab === 'registration_open' && styles.statusTabBadgeTextActive,
                      ]}
                    >
                      {tabCounts.registration_open}
                    </AppText>
                  </View>
                </TouchableOpacity>

                {/* 3. Live Now */}
                <TouchableOpacity
                  style={[
                    styles.statusTab,
                    activeTab === 'live' ? styles.statusTabActive : styles.statusTabInactive,
                  ]}
                  onPress={() => setActiveTab('live')}
                  activeOpacity={0.8}
                >
                  <Radio
                    size={15}
                    color={activeTab === 'live' ? '#FFFFFF' : '#334155'}
                    strokeWidth={2}
                  />
                  <AppText
                    variant="caption"
                    bold
                    style={[
                      styles.statusTabText,
                      activeTab === 'live' && styles.statusTabTextActive,
                    ]}
                  >
                    Live Now
                  </AppText>
                  <View
                    style={[
                      styles.statusTabBadge,
                      activeTab === 'live' ? styles.statusTabBadgeActive : styles.statusTabBadgeInactive,
                    ]}
                  >
                    <AppText
                      variant="caption"
                      bold
                      style={[
                        styles.statusTabBadgeText,
                        activeTab === 'live' && styles.statusTabBadgeTextActive,
                      ]}
                    >
                      {tabCounts.live}
                    </AppText>
                  </View>
                </TouchableOpacity>

                {/* 4. Completed */}
                <TouchableOpacity
                  style={[
                    styles.statusTab,
                    activeTab === 'completed' ? styles.statusTabActive : styles.statusTabInactive,
                  ]}
                  onPress={() => setActiveTab('completed')}
                  activeOpacity={0.8}
                >
                  <Trophy
                    size={15}
                    color={activeTab === 'completed' ? '#FFFFFF' : '#334155'}
                    strokeWidth={2}
                  />
                  <AppText
                    variant="caption"
                    bold
                    style={[
                      styles.statusTabText,
                      activeTab === 'completed' && styles.statusTabTextActive,
                    ]}
                  >
                    Completed
                  </AppText>
                  <View
                    style={[
                      styles.statusTabBadge,
                      activeTab === 'completed' ? styles.statusTabBadgeActive : styles.statusTabBadgeInactive,
                    ]}
                  >
                    <AppText
                      variant="caption"
                      bold
                      style={[
                        styles.statusTabBadgeText,
                        activeTab === 'completed' && styles.statusTabBadgeTextActive,
                      ]}
                    >
                      {tabCounts.completed}
                    </AppText>
                  </View>
                </TouchableOpacity>
              </ScrollView>
            </View>

            {/* Active Filters Pill Row */}
            {(hasExtraFilters || searchQuery.length > 0) && (
              <View style={styles.activeFiltersRow}>
                <AppText variant="caption" style={styles.activeFiltersText} numberOfLines={1}>
                  Showing results for:{' '}
                  {[
                    searchQuery ? `"${searchQuery}"` : null,
                    formatFilter !== 'all' ? `Format: ${formatFilter.replace('_', ' ').toUpperCase()}` : null,
                    clubFilter !== 'all'
                      ? `Club: ${clubOptions.find((c) => c.id === clubFilter)?.name || 'Filtered'}`
                      : null,
                  ]
                    .filter(Boolean)
                    .join(' • ')}
                </AppText>
                <TouchableOpacity onPress={handleClearFilters} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                  <AppText variant="caption" bold style={styles.clearFiltersLink}>
                    Clear All
                  </AppText>
                </TouchableOpacity>
              </View>
            )}
          </>
        }
        renderItem={({ item, index }) => {
          const handleTournamentAction = () => {
            const lc = getTournamentLifecycle(item);

            // 1. Live, completed, or finalized/ended tournaments navigate to the tournament details screen
            if (lc.isLive || lc.isCompleted || lc.isNotConducted || lc.isResultsPending) {
              router.push({
                pathname: '/player/tournament-details' as any,
                params: { id: item.id },
              });
              return;
            }

            // 2. If tournament is cancelled, inform the player
            if (lc.isCancelled) {
              Alert.alert(
                'Tournament Cancelled',
                `"${item.name}" was cancelled by the tournament organizers.`
              );
              return;
            }

            // 3. If already registered (and tournament is NOT live/completed),
            //    show the registration details / status modal.
            if (item.is_registered) {
              setViewingRegistrationTournament(item);
              return;
            }

            // 4. If registration is closed or tournament is full
            if (lc.isRegClosed || lc.isFull) {
              Alert.alert(
                lc.isFull ? 'Tournament Full' : 'Registration Closed',
                lc.isFull
                  ? 'This tournament has reached maximum capacity.'
                  : 'Registration for this tournament has closed. Check back when the tournament goes live!'
              );
              return;
            }

            // 5. If registration is open, open the 3-step registration flow.
            if (lc.canRegister) {
              setRegisteringTournament(item);
              return;
            }

            // 6. Upcoming / postponed tournament before opening window
            Alert.alert(
              lc.isPostponed ? 'Tournament Postponed' : 'Registration Opens Soon',
              item.registration_open_at
                ? `Registration opens on ${new Date(item.registration_open_at).toLocaleDateString(undefined, {
                    weekday: 'short',
                    month: 'short',
                    day: 'numeric',
                  })}.`
                : 'Registration will open soon. Check back shortly!'
            );
          };

          const handleOpenTournamentDetails = () => {
            router.push({
              pathname: '/player/tournament-details' as any,
              params: { id: item.id },
            });
          };

          return (
            <PlayerTournamentCard
              tournament={item}
              index={index}
              isFavorite={isFavorite(item.id)}
              isRegistered={item.is_registered}
              registrationStatus={item.my_registration_status}
              onToggleFavorite={() => toggleFavorite(item.id)}
              onPress={handleOpenTournamentDetails}
              onActionPress={handleTournamentAction}
              onClubPress={(clubId) =>
                router.push({
                  pathname: '/player/club-details' as any,
                  params: { id: clubId },
                })
              }
            />
          );
        }}
        ListEmptyComponent={
          isLoading ? (
            <LoadingState message="Discovering tournaments..." />
          ) : error ? (
            <ErrorState message={error.message} onRetry={() => void refetch()} />
          ) : searchQuery || hasExtraFilters ? (
            <EmptyState
              title="No Tournaments Found"
              description="We couldn't find any tournaments matching your search or filters."
              actionLabel="Reset Filters"
              onAction={handleClearFilters}
            />
          ) : (
            <View style={styles.emptyContainer}>
              <AppText style={styles.emptyIllustration} accessibilityElementsHidden>
                🎾
              </AppText>
              <AppText style={styles.emptyMessage}>
                No tournaments available right now.
              </AppText>
              <TouchableOpacity
                onPress={() => void refetch()}
                disabled={isRefetching}
                activeOpacity={0.75}
                style={[styles.emptyRefreshButton, isRefetching && styles.emptyRefreshButtonBusy]}
                accessibilityRole="button"
                accessibilityLabel="Refresh tournaments"
                accessibilityState={{ disabled: isRefetching, busy: isRefetching }}
              >
                {isRefetching ? (
                  <ActivityIndicator size="small" color={Colors.brand.primary} />
                ) : (
                  <AppText style={styles.emptyRefreshText}>Refresh</AppText>
                )}
              </TouchableOpacity>
            </View>
          )
        }
      />

      {/* ─── PHASE 3: FILTER MODAL SHEET ─── */}
      <Modal
        visible={showFilterModal}
        transparent
        animationType="slide"
        onRequestClose={() => setShowFilterModal(false)}
      >
        <View style={styles.modalBackdrop}>
          <Pressable style={styles.modalDismissArea} onPress={() => setShowFilterModal(false)} />
          <View style={[styles.modalSheet, { paddingBottom: Math.max(insets.bottom, 20) }]}>
            {/* Sheet Handle */}
            <View style={styles.modalHandle} />

            {/* Sheet Header */}
            <View style={styles.modalHeader}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <SlidersHorizontal size={20} color="#064E3B" strokeWidth={2.2} />
                <AppText variant="title" bold style={styles.modalTitle}>
                  Filter Tournaments
                </AppText>
              </View>
              <TouchableOpacity
                onPress={() => setShowFilterModal(false)}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                style={styles.modalCloseBtn}
              >
                <X size={20} color="#64748B" />
              </TouchableOpacity>
            </View>

            <ScrollView style={styles.modalBody} showsVerticalScrollIndicator={false}>
              {/* Format Filter Section */}
              <AppText variant="caption" bold style={styles.filterSectionTitle}>
                TOURNAMENT FORMAT
              </AppText>
              <View style={styles.filterChipsWrap}>
                {FORMAT_OPTIONS.map((opt) => {
                  const isSelected = formatFilter === opt.key;
                  return (
                    <TouchableOpacity
                      key={opt.key}
                      style={[
                        styles.filterChip,
                        isSelected && styles.filterChipSelected,
                      ]}
                      onPress={() => setFormatFilter(opt.key)}
                      activeOpacity={0.8}
                    >
                      {isSelected && <Check size={14} color="#FFFFFF" style={{ marginRight: 5 }} />}
                      <AppText
                        variant="caption"
                        bold={isSelected}
                        style={[
                          styles.filterChipText,
                          isSelected && styles.filterChipTextSelected,
                        ]}
                      >
                        {opt.label}
                      </AppText>
                    </TouchableOpacity>
                  );
                })}
              </View>

              {/* Club Filter Section */}
              {clubOptions.length > 0 && (
                <>
                  <AppText variant="caption" bold style={[styles.filterSectionTitle, { marginTop: 18 }]}>
                    CLUB
                  </AppText>
                  <View style={styles.filterChipsWrap}>
                    <TouchableOpacity
                      style={[
                        styles.filterChip,
                        clubFilter === 'all' && styles.filterChipSelected,
                      ]}
                      onPress={() => setClubFilter('all')}
                      activeOpacity={0.8}
                    >
                      {clubFilter === 'all' && <Check size={14} color="#FFFFFF" style={{ marginRight: 5 }} />}
                      <AppText
                        variant="caption"
                        bold={clubFilter === 'all'}
                        style={[
                          styles.filterChipText,
                          clubFilter === 'all' && styles.filterChipTextSelected,
                        ]}
                      >
                        All Clubs
                      </AppText>
                    </TouchableOpacity>

                    {clubOptions.map((club) => {
                      const isSelected = clubFilter === club.id;
                      return (
                        <TouchableOpacity
                          key={club.id}
                          style={[
                            styles.filterChip,
                            isSelected && styles.filterChipSelected,
                          ]}
                          onPress={() => setClubFilter(club.id)}
                          activeOpacity={0.8}
                        >
                          {isSelected && <Check size={14} color="#FFFFFF" style={{ marginRight: 5 }} />}
                          <AppText
                            variant="caption"
                            bold={isSelected}
                            style={[
                              styles.filterChipText,
                              isSelected && styles.filterChipTextSelected,
                            ]}
                          >
                            {club.name}
                          </AppText>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </>
              )}

              {/* Status Section */}
              <AppText variant="caption" bold style={[styles.filterSectionTitle, { marginTop: 18 }]}>
                STATUS
              </AppText>
              <View style={styles.filterChipsWrap}>
                {(['all', 'registration_open', 'live', 'completed'] as StatusTabKey[]).map((tab) => {
                  const isSelected = activeTab === tab;
                  const labels: Record<StatusTabKey, string> = {
                    all: 'All Statuses',
                    registration_open: 'Registration Open',
                    live: 'Live Now',
                    completed: 'Completed',
                  };
                  return (
                    <TouchableOpacity
                      key={tab}
                      style={[
                        styles.filterChip,
                        isSelected && styles.filterChipSelected,
                      ]}
                      onPress={() => setActiveTab(tab)}
                      activeOpacity={0.8}
                    >
                      {isSelected && <Check size={14} color="#FFFFFF" style={{ marginRight: 5 }} />}
                      <AppText
                        variant="caption"
                        bold={isSelected}
                        style={[
                          styles.filterChipText,
                          isSelected && styles.filterChipTextSelected,
                        ]}
                      >
                        {labels[tab]}
                      </AppText>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </ScrollView>

            {/* Modal Actions */}
            <View style={styles.modalActions}>
              <TouchableOpacity
                style={styles.modalResetButton}
                onPress={() => {
                  setFormatFilter('all');
                  setClubFilter('all');
                  setActiveTab('all');
                }}
                activeOpacity={0.8}
              >
                <RotateCcw size={15} color="#475569" style={{ marginRight: 6 }} />
                <AppText variant="caption" bold style={styles.modalResetText}>
                  Reset
                </AppText>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.modalApplyButton}
                onPress={() => setShowFilterModal(false)}
                activeOpacity={0.85}
              >
                <AppText variant="caption" bold style={styles.modalApplyText}>
                  Apply Filters
                </AppText>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* ─── 3-STEP TOURNAMENT REGISTRATION MODAL ─── */}
      <TournamentRegistrationModal
        visible={!!registeringTournament}
        tournament={registeringTournament}
        onClose={() => setRegisteringTournament(null)}
        onSuccess={() => {
          setRegisteringTournament(null);
          void refetch();
        }}
      />

      {/* ─── REGISTRATION DETAILS MODAL ─── */}
      <RegistrationDetailsModal
        visible={!!viewingRegistrationTournament}
        tournament={viewingRegistrationTournament}
        onClose={() => setViewingRegistrationTournament(null)}
        onCancelled={() => {
          setViewingRegistrationTournament(null);
          void refetch();
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  screen: {
    backgroundColor: '#F8FAFC',
    flex: 1,
  },

  /* ─── Hero Banner ─── */
  heroWrapper: {
    marginHorizontal: 16,
    marginTop: 16,
    marginBottom: 16,
    borderRadius: 20,
    overflow: 'hidden',
    backgroundColor: '#064E3B',
    ...Shadows.md,
  },
  heroBackground: {
    width: '100%',
    position: 'relative',
  },
  heroImageStyle: {
    borderRadius: 20,
    resizeMode: 'cover',
  },
  heroOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(6, 78, 59, 0.72)',
  },
  heroContent: {
    padding: 20,
    zIndex: 2,
  },
  heroTag: {
    fontSize: 10.5,
    color: '#86EFAC',
    letterSpacing: 1.8,
    marginBottom: 4,
  },
  heroHeading: {
    fontSize: 27,
    color: '#FFFFFF',
    fontWeight: '800',
    letterSpacing: -0.4,
    marginBottom: 4,
  },
  heroSubtitle: {
    fontSize: 12.5,
    color: 'rgba(255, 255, 255, 0.82)',
    lineHeight: 17.5,
    marginBottom: 18,
  },
  searchCapsule: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.28)',
    borderRadius: 14,
    height: 44,
    paddingHorizontal: 12,
  },
  searchIcon: {
    marginRight: 8,
  },
  searchInput: {
    flex: 1,
    color: '#FFFFFF',
    fontSize: 12.5,
    paddingVertical: 0,
  },
  searchClearBtn: {
    padding: 4,
    marginRight: 6,
  },
  heroFilterButton: {
    width: 32,
    height: 32,
    borderRadius: 8,
    backgroundColor: 'rgba(255, 255, 255, 0.15)',
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 4,
  },
  heroFilterButtonActive: {
    backgroundColor: 'rgba(52, 211, 153, 0.3)',
  },

  /* ─── Status Tabs ─── */
  tabsWrapper: {
    marginBottom: 12,
  },
  tabsScrollContent: {
    paddingHorizontal: 16,
    paddingRight: 24,  // trailing space so last tab scrolls fully into view
    gap: 8,
  },
  statusTab: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 13,
    height: 36,
    borderRadius: 18,
    gap: 6,
    flexShrink: 0,  // never compress tab on small screens
  },
  statusTabActive: {
    backgroundColor: Colors.brand.primary,
  },
  statusTabInactive: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2ECE7',
  },
  statusTabText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: '#63756E',
  },
  statusTabTextActive: {
    color: '#FFFFFF',
  },
  statusTabBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 10,
    marginLeft: 2,
  },
  statusTabBadgeActive: {
    backgroundColor: 'rgba(255, 255, 255, 0.22)',
  },
  statusTabBadgeInactive: {
    backgroundColor: '#F1F5F9',
  },
  statusTabBadgeText: {
    fontSize: 11,
    color: '#475569',
  },
  statusTabBadgeTextActive: {
    color: '#FFFFFF',
  },

  /* ─── Active Filters Bar ─── */
  activeFiltersRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#E6F4EA',
    marginHorizontal: 16,
    marginBottom: 12,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#A7D7B9',
  },
  activeFiltersText: {
    flex: 1,
    fontSize: 11,
    color: '#064E3B',
    marginRight: 8,
  },
  clearFiltersLink: {
    fontSize: 11,
    color: '#064E3B',
    textDecorationLine: 'underline',
  },

  /* ─── List & Empty State ─── */
  listContent: {
    paddingBottom: 36,
  },
  listContentEmpty: {
    flexGrow: 1,
  },
  emptyContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
    paddingTop: 32,
    paddingBottom: 32,
    minHeight: 220,
  },
  emptyIllustration: {
    fontSize: 48,
    lineHeight: 56,
    textAlign: 'center',
    marginBottom: 14,
  },
  emptyMessage: {
    fontSize: 15.5,
    lineHeight: 22,
    fontWeight: Typography.weight.medium,
    color: Colors.text.primary,
    textAlign: 'center',
    marginBottom: 18,
  },
  emptyRefreshButton: {
    minWidth: 120,
    height: 44,
    paddingHorizontal: 28,
    borderRadius: 14,
    backgroundColor: Colors.background.secondary,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    alignItems: 'center',
    justifyContent: 'center',
    ...Shadows.sm,
  },
  emptyRefreshButtonBusy: {
    opacity: 0.75,
  },
  emptyRefreshText: {
    fontSize: Typography.size.base,
    lineHeight: 20,
    fontWeight: Typography.weight.medium,
    color: Colors.brand.primary,
  },

  /* ─── Modal Sheet ─── */
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'flex-end',
  },
  modalDismissArea: {
    flex: 1,
  },
  modalSheet: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingTop: 12,
    paddingHorizontal: 20,
    maxHeight: '80%',
  },
  modalHandle: {
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#CBD5E1',
    alignSelf: 'center',
    marginBottom: 14,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  modalTitle: {
    fontSize: 18,
    color: '#0F172A',
  },
  modalCloseBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalBody: {
    marginVertical: 14,
  },
  filterSectionTitle: {
    fontSize: 11,
    color: '#64748B',
    letterSpacing: 0.8,
    marginBottom: 8,
  },
  filterChipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  filterChip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  filterChipSelected: {
    backgroundColor: '#064E3B',
    borderColor: '#064E3B',
  },
  filterChipText: {
    fontSize: 12,
    color: '#334155',
  },
  filterChipTextSelected: {
    color: '#FFFFFF',
  },
  modalActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingTop: 14,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  modalResetButton: {
    flex: 1,
    height: 46,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFFFFF',
  },
  modalResetText: {
    color: '#475569',
    fontSize: 13,
  },
  modalApplyButton: {
    flex: 2,
    height: 46,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#064E3B',
  },
  modalApplyText: {
    color: '#FFFFFF',
    fontSize: 13,
  },
});
