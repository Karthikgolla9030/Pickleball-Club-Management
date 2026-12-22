/**
 * Aught2 Pickleball — Player Leagues Screen
 *
 * Dedicated platform-wide player league discovery screen:
 *   - Top header with hamburger menu control and title "Leagues"
 *   - Integrated search bar (search by league name or host club) + filter button
 *   - 4 Status pills: All Leagues, Registration Open, Live / Playoffs, Completed with dynamic counts
 *   - Filter modal sheet for Status, Format (Singles/Doubles), and Host Club
 *   - Club filter banner when scoped to a specific club
 *   - Spacious cards matching Player Side design system with court thumbnails,
 *     authoritative lifecycle status badges, natural wrapping titles, host club link, and actions
 *   - Full integration with dedicated registration modal and saved registration details modal
 */

import React, { useMemo, useState } from 'react';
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
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Check, SlidersHorizontal, X } from 'lucide-react-native';

import {
  AppText,
  EmptyState,
  ErrorState,
  LeagueCard,
  LoadingState,
  PortalSectionHeader,
  SECTION_HEADER_CONTENT_GAP,
  SearchInput,
} from '@/components';
import {
  LeagueRegistrationDetailsModal,
  LeagueRegistrationModal,
} from '@/components/league-registration';
import { usePlayerLeagues } from '@/hooks';
import { Colors, Radius, Shadows, Spacing, Typography } from '@/theme';
import { getLeagueLifecycle } from '@/utils/competitionLifecycle';
import type { LeagueSummary } from '@/types';

type StatusTabKey = 'all' | 'registration_open' | 'live' | 'completed';
type FormatFilterKey = 'all' | 'singles' | 'doubles';

export default function PlayerLeaguesScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { clubId: paramClubId } = useLocalSearchParams<{ clubId?: string }>();
  const [clubFilter, setClubFilter] = useState<string | null>(paramClubId || null);
  const [activeTab, setActiveTab] = useState<StatusTabKey>('all');
  const [formatFilter, setFormatFilter] = useState<FormatFilterKey>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Filter sheet state
  const [isFilterSheetVisible, setIsFilterSheetVisible] = useState(false);
  const [draftTab, setDraftTab] = useState<StatusTabKey>('all');
  const [draftFormat, setDraftFormat] = useState<FormatFilterKey>('all');
  const [draftClubId, setDraftClubId] = useState<string | null>(null);

  React.useEffect(() => {
    if (paramClubId) {
      setClubFilter(paramClubId);
    }
  }, [paramClubId]);

  // Selected league for modals
  const [registerLeague, setRegisterLeague] = useState<LeagueSummary | null>(null);
  const [detailsLeague, setDetailsLeague] = useState<LeagueSummary | null>(null);

  // Authoritative leagues query from backend
  const {
    data: leagues,
    isLoading,
    isError,
    error,
    refetch,
    isRefetching,
  } = usePlayerLeagues(undefined, clubFilter || undefined);

  const filteredClubName = useMemo(() => {
    if (!clubFilter) return null;
    const match = leagues?.find((l) => l.club_id === clubFilter);
    return match?.club_name || 'Selected Club';
  }, [clubFilter, leagues]);

  const clubOptions = useMemo(() => {
    if (!leagues) return [];
    const seen = new Map<string, string>();
    for (const l of leagues) {
      if (l.status === 'draft') continue;
      if (l.club_id && l.club_name && !seen.has(l.club_id)) {
        seen.set(l.club_id, l.club_name);
      }
    }
    return Array.from(seen.entries())
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [leagues]);

  // Dynamic counts for status tabs
  const tabCounts = useMemo(() => {
    let regOpen = 0;
    let live = 0;
    let completed = 0;
    let total = 0;

    (leagues || []).forEach((l) => {
      const lc = getLeagueLifecycle(l);
      if (lc.isDraft) return;
      total++;
      if (lc.isRegOpen) {
        regOpen++;
      } else if (lc.isLive) {
        live++;
      } else if (lc.isCompleted && !lc.isCancelled) {
        completed++;
      }
    });

    return { all: total, registration_open: regOpen, live, completed };
  }, [leagues]);

  // Filtered leagues according to search and active tab
  const filteredLeagues = useMemo(() => {
    if (!leagues) return [];

    return leagues.filter((l) => {
      const lc = getLeagueLifecycle(l);
      if (lc.isDraft) return false;

      // 1. Tab filter
      if (activeTab === 'registration_open') {
        if (!lc.isRegOpen) return false;
      } else if (activeTab === 'live') {
        if (!lc.isLive) return false;
      } else if (activeTab === 'completed') {
        if (!lc.isCompleted || lc.isCancelled) return false;
      }

      // 2. Format filter
      if (formatFilter === 'singles' && l.team_size !== 1) return false;
      if (formatFilter === 'doubles' && l.team_size === 1) return false;

      // 3. Search query filter
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const matchName = l.name.toLowerCase().includes(q);
        const matchClub = (l.club_name || '').toLowerCase().includes(q);
        const matchDesc = (l.description || '').toLowerCase().includes(q);
        if (!matchName && !matchClub && !matchDesc) return false;
      }

      return true;
    });
  }, [leagues, activeTab, formatFilter, searchQuery]);

  const handleOpenLeague = (league: LeagueSummary) => {
    router.push({
      pathname: '/player/league-details',
      params: { id: league.id },
    } as any);
  };

  const handleRegisterPress = (league: LeagueSummary) => {
    setRegisterLeague(league);
  };

  const handleViewRegistrationPress = (league: LeagueSummary) => {
    setDetailsLeague(league);
  };

  const handleClubPress = (clubId: string) => {
    router.push({
      pathname: '/player/club-details',
      params: { id: clubId },
    } as any);
  };

  const handleRegistrationSuccess = () => {
    setRegisterLeague(null);
    void refetch();
  };

  const handleRegistrationCancelled = () => {
    setDetailsLeague(null);
    void refetch();
  };

  const handleClearFilters = () => {
    setSearchQuery('');
    setActiveTab('all');
    setFormatFilter('all');
    setClubFilter(null);
  };

  const hasSecondaryFilters = formatFilter !== 'all' || Boolean(clubFilter);
  const hasAnyFilters =
    Boolean(searchQuery.trim()) || activeTab !== 'all' || hasSecondaryFilters;

  const openFilterSheet = () => {
    setDraftTab(activeTab);
    setDraftFormat(formatFilter);
    setDraftClubId(clubFilter);
    setIsFilterSheetVisible(true);
  };

  const resetDraftFilters = () => {
    setDraftTab('all');
    setDraftFormat('all');
    setDraftClubId(null);
  };

  const applyFilterSheet = () => {
    setActiveTab(draftTab);
    setFormatFilter(draftFormat);
    setClubFilter(draftClubId);
    setIsFilterSheetVisible(false);
  };

  return (
    <View style={styles.container}>
      {/* Top Header with Hamburger Menu */}
      <PortalSectionHeader title="Leagues" />

      {/* Search + Filter Row */}
      <View style={styles.searchBarContainer}>
        <View style={styles.searchRow}>
          <SearchInput
            containerStyle={styles.searchBarInner}
            inputStyle={styles.searchInput}
            iconSize={17}
            iconColor="#64748B"
            iconStyle={styles.searchIcon}
            clearIconSize={16}
            clearIconColor="#64748B"
            placeholder="Search leagues or host club..."
            placeholderTextColor="#94A3B8"
            value={searchQuery}
            onChangeText={setSearchQuery}
            accessibilityLabel="Search leagues"
            clearAccessibilityLabel="Clear search text"
          />
          <TouchableOpacity
            style={[styles.filterButton, hasSecondaryFilters && styles.filterButtonActive]}
            onPress={openFilterSheet}
            activeOpacity={0.8}
            accessibilityRole="button"
            accessibilityLabel="Filter leagues"
            testID="leagues-filter-button"
          >
            <SlidersHorizontal
              size={18}
              color={hasSecondaryFilters ? '#FFFFFF' : '#0D5C46'}
              strokeWidth={2}
            />
          </TouchableOpacity>
        </View>
      </View>

      {/* Status Filter Pills Row */}
      <View style={styles.tabsContainer}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.tabsScrollContent}
        >
          {/* 1. All Leagues */}
          <TouchableOpacity
            style={[
              styles.statusTab,
              activeTab === 'all' ? styles.statusTabActive : styles.statusTabInactive,
            ]}
            onPress={() => setActiveTab('all')}
            activeOpacity={0.8}
          >
            <AppText
              variant="caption"
              bold
              style={[styles.statusTabText, activeTab === 'all' && styles.statusTabTextActive]}
            >
              All Leagues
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
                activeTab === 'registration_open'
                  ? styles.statusTabBadgeActive
                  : styles.statusTabBadgeInactive,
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

          {/* 3. Live / Playoffs */}
          <TouchableOpacity
            style={[
              styles.statusTab,
              activeTab === 'live' ? styles.statusTabActive : styles.statusTabInactive,
            ]}
            onPress={() => setActiveTab('live')}
            activeOpacity={0.8}
          >
            <AppText
              variant="caption"
              bold
              style={[styles.statusTabText, activeTab === 'live' && styles.statusTabTextActive]}
            >
              Live / Playoffs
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
                activeTab === 'completed'
                  ? styles.statusTabBadgeActive
                  : styles.statusTabBadgeInactive,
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

      {/* Active Secondary Filter Pills (Club / Format) */}
      {(clubFilter || formatFilter !== 'all') && (
        <View style={styles.filterBanner}>
          {clubFilter && (
            <View style={styles.filterPill}>
              <AppText style={styles.filterPillText} numberOfLines={1}>
                Club: {filteredClubName}
              </AppText>
              <TouchableOpacity
                onPress={() => setClubFilter(null)}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                style={styles.filterCloseBtn}
                accessibilityLabel="Clear club filter"
                accessibilityRole="button"
              >
                <X size={14} color="#0D5C46" />
              </TouchableOpacity>
            </View>
          )}
          {formatFilter !== 'all' && (
            <View style={styles.filterPill}>
              <AppText style={styles.filterPillText} numberOfLines={1}>
                Format: {formatFilter === 'singles' ? 'Singles' : 'Doubles'}
              </AppText>
              <TouchableOpacity
                onPress={() => setFormatFilter('all')}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                style={styles.filterCloseBtn}
                accessibilityLabel="Clear format filter"
                accessibilityRole="button"
              >
                <X size={14} color="#0D5C46" />
              </TouchableOpacity>
            </View>
          )}
        </View>
      )}

      {/* Main Content */}
      {isLoading && !isRefetching ? (
        <LoadingState message="Loading available leagues..." />
      ) : isError ? (
        <ErrorState
          message={error?.message || 'Failed to load leagues. Please try again.'}
          onRetry={() => void refetch()}
        />
      ) : (
        <FlatList
          data={filteredLeagues}
          keyExtractor={(item) => item.id}
          contentContainerStyle={[
            styles.listContent,
            filteredLeagues.length === 0
              ? [styles.listContentEmpty, { paddingBottom: Math.max(insets.bottom + 24, 36) }]
              : { paddingBottom: Math.max(insets.bottom, 24) + 84 },
          ]}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={isRefetching}
              onRefresh={() => void refetch()}
              tintColor={Colors.brand.primary}
              colors={[Colors.brand.primary]}
            />
          }
          renderItem={({ item, index }) => (
            <LeagueCard
              league={item}
              variant="player"
              imageIndex={index}
              onPress={() => handleOpenLeague(item)}
              onRegisterPress={() => handleRegisterPress(item)}
              onViewRegistrationPress={() => handleViewRegistrationPress(item)}
              onClubPress={handleClubPress}
            />
          )}
          ListEmptyComponent={
            hasAnyFilters ? (
              <EmptyState
                title="No Matching Leagues"
                description="No leagues match your search or filter criteria. Try adjusting your filters or search query."
                actionLabel="Clear All Filters"
                onAction={handleClearFilters}
              />
            ) : (
              <View style={styles.emptyContainer}>
                <AppText style={styles.emptyIllustration} accessibilityElementsHidden>
                  🎾
                </AppText>
                <AppText style={styles.emptyMessage}>
                  No Leagues Available
                </AppText>
                <TouchableOpacity
                  onPress={() => void refetch()}
                  disabled={isRefetching}
                  activeOpacity={0.75}
                  style={[styles.emptyRefreshButton, isRefetching && styles.emptyRefreshButtonBusy]}
                  accessibilityRole="button"
                  accessibilityLabel="Refresh leagues"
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
      )}

      {/* Filter Bottom Sheet Modal */}
      <Modal
        visible={isFilterSheetVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setIsFilterSheetVisible(false)}
      >
        <Pressable
          style={styles.modalBackdrop}
          onPress={() => setIsFilterSheetVisible(false)}
        >
          <Pressable
            style={[
              styles.modalSheet,
              { paddingBottom: Math.max(insets.bottom, 20) },
            ]}
            onPress={(e) => e.stopPropagation()}
          >
            <View style={styles.modalHeader}>
              <AppText style={styles.modalTitle}>Filter Leagues</AppText>
              <TouchableOpacity
                onPress={() => setIsFilterSheetVisible(false)}
                style={styles.modalCloseBtn}
                accessibilityRole="button"
                accessibilityLabel="Close filters"
              >
                <X size={20} color="#475569" />
              </TouchableOpacity>
            </View>

            <ScrollView
              showsVerticalScrollIndicator={false}
              contentContainerStyle={styles.modalBody}
            >
              {/* Status Group */}
              <View style={styles.filterGroup}>
                <AppText style={styles.filterGroupTitle}>League Status</AppText>
                <View style={styles.filterChipsWrap}>
                  {(
                    [
                      { key: 'all', label: `All Leagues (${tabCounts.all})` },
                      {
                        key: 'registration_open',
                        label: `Registration Open (${tabCounts.registration_open})`,
                      },
                      { key: 'live', label: `Live / Playoffs (${tabCounts.live})` },
                      { key: 'completed', label: `Completed (${tabCounts.completed})` },
                    ] as const
                  ).map((option) => {
                    const selected = draftTab === option.key;
                    return (
                      <TouchableOpacity
                        key={option.key}
                        style={[styles.modalChip, selected && styles.modalChipActive]}
                        onPress={() => setDraftTab(option.key)}
                        activeOpacity={0.8}
                      >
                        {selected && <Check size={14} color="#FFFFFF" strokeWidth={2.5} />}
                        <AppText
                          style={[
                            styles.modalChipText,
                            selected && styles.modalChipTextActive,
                          ]}
                        >
                          {option.label}
                        </AppText>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>

              {/* Format Group */}
              <View style={styles.filterGroup}>
                <AppText style={styles.filterGroupTitle}>Format</AppText>
                <View style={styles.filterChipsWrap}>
                  {(
                    [
                      { key: 'all', label: 'All Formats' },
                      { key: 'doubles', label: 'Doubles' },
                      { key: 'singles', label: 'Singles' },
                    ] as const
                  ).map((option) => {
                    const selected = draftFormat === option.key;
                    return (
                      <TouchableOpacity
                        key={option.key}
                        style={[styles.modalChip, selected && styles.modalChipActive]}
                        onPress={() => setDraftFormat(option.key)}
                        activeOpacity={0.8}
                      >
                        {selected && <Check size={14} color="#FFFFFF" strokeWidth={2.5} />}
                        <AppText
                          style={[
                            styles.modalChipText,
                            selected && styles.modalChipTextActive,
                          ]}
                        >
                          {option.label}
                        </AppText>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>

              {/* Host Club Group */}
              {(clubOptions.length > 1 || Boolean(clubFilter)) && (
                <View style={styles.filterGroup}>
                  <AppText style={styles.filterGroupTitle}>Host Club</AppText>
                  <View style={styles.filterChipsWrap}>
                    <TouchableOpacity
                      style={[styles.modalChip, draftClubId === null && styles.modalChipActive]}
                      onPress={() => setDraftClubId(null)}
                      activeOpacity={0.8}
                    >
                      {draftClubId === null && (
                        <Check size={14} color="#FFFFFF" strokeWidth={2.5} />
                      )}
                      <AppText
                        style={[
                          styles.modalChipText,
                          draftClubId === null && styles.modalChipTextActive,
                        ]}
                      >
                        All Clubs
                      </AppText>
                    </TouchableOpacity>
                    {clubOptions.map((club) => {
                      const selected = draftClubId === club.id;
                      return (
                        <TouchableOpacity
                          key={club.id}
                          style={[styles.modalChip, selected && styles.modalChipActive]}
                          onPress={() => setDraftClubId(club.id)}
                          activeOpacity={0.8}
                        >
                          {selected && (
                            <Check size={14} color="#FFFFFF" strokeWidth={2.5} />
                          )}
                          <AppText
                            style={[
                              styles.modalChipText,
                              selected && styles.modalChipTextActive,
                            ]}
                          >
                            {club.name}
                          </AppText>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </View>
              )}
            </ScrollView>

            <View style={styles.modalFooter}>
              <TouchableOpacity
                style={styles.modalResetBtn}
                onPress={resetDraftFilters}
                activeOpacity={0.8}
              >
                <AppText style={styles.modalResetText}>Reset</AppText>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.modalApplyBtn}
                onPress={applyFilterSheet}
                activeOpacity={0.85}
              >
                <AppText style={styles.modalApplyText}>Apply Filters</AppText>
              </TouchableOpacity>
            </View>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Dedicated Multi-Step Registration Modal */}
      <LeagueRegistrationModal
        visible={Boolean(registerLeague)}
        league={registerLeague}
        onClose={() => setRegisterLeague(null)}
        onSuccess={handleRegistrationSuccess}
      />

      {/* Saved Registration Details Modal */}
      <LeagueRegistrationDetailsModal
        visible={Boolean(detailsLeague)}
        league={detailsLeague}
        onClose={() => setDetailsLeague(null)}
        onCancelled={handleRegistrationCancelled}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F3F8F5',
  },
  header: {
    backgroundColor: '#F3F8F5',
    paddingBottom: 2,
  },
  searchBarContainer: {
    paddingHorizontal: Spacing.md,
    paddingTop: SECTION_HEADER_CONTENT_GAP,
    paddingBottom: 10,
    backgroundColor: '#F3F8F5',
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    width: '100%',
    maxWidth: 680,
    alignSelf: 'center',
  },
  searchBarInner: {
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
  },
  filterButton: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: '#ECF7F1',
    borderWidth: 1,
    borderColor: '#CFE8DB',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  filterButtonActive: {
    backgroundColor: '#0D5C46',
    borderColor: '#0D5C46',
  },
  searchIcon: {
    marginRight: 8,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    color: '#0F172A',
    paddingVertical: 0,
  },
  tabsContainer: {
    backgroundColor: '#F3F8F5',
    paddingBottom: 8,
  },
  tabsScrollContent: {
    paddingHorizontal: Spacing.md,
    gap: 8,
    paddingVertical: 2,
  },
  statusTab: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: Radius.full,
    gap: 6,
  },
  statusTabActive: {
    backgroundColor: '#0D5C46',
  },
  statusTabInactive: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  statusTabText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#334155',
  },
  statusTabTextActive: {
    color: '#FFFFFF',
  },
  statusTabBadge: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: Radius.full,
  },
  statusTabBadgeActive: {
    backgroundColor: 'rgba(255, 255, 255, 0.22)',
  },
  statusTabBadgeInactive: {
    backgroundColor: '#F1F5F9',
  },
  statusTabBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#475569',
  },
  statusTabBadgeTextActive: {
    color: '#FFFFFF',
  },
  listContent: {
    paddingHorizontal: Spacing.md,
    paddingTop: 10,
    width: '100%',
    maxWidth: 680,
    alignSelf: 'center',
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
  filterBanner: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingHorizontal: Spacing.md,
    paddingBottom: Spacing.sm,
    backgroundColor: '#F3F8F5',
    width: '100%',
    maxWidth: 680,
    alignSelf: 'center',
  },
  filterPill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    backgroundColor: '#ECF7F1',
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: Radius.full,
    borderWidth: 1,
    borderColor: '#CFE8DB',
    gap: 6,
  },
  filterPillText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#0D5C46',
    maxWidth: 220,
  },
  filterCloseBtn: {
    padding: 2,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.45)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingTop: 16,
    paddingHorizontal: 20,
    maxHeight: '80%',
    width: '100%',
    maxWidth: 680,
    alignSelf: 'center',
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  modalTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: '#0F172A',
  },
  modalCloseBtn: {
    padding: 4,
  },
  modalBody: {
    paddingVertical: 16,
    gap: 18,
  },
  filterGroup: {
    gap: 10,
  },
  filterGroupTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#475569',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  filterChipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  modalChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: Radius.full,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  modalChipActive: {
    backgroundColor: '#0D5C46',
    borderColor: '#0D5C46',
  },
  modalChipText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#334155',
  },
  modalChipTextActive: {
    color: '#FFFFFF',
  },
  modalFooter: {
    flexDirection: 'row',
    gap: 10,
    paddingTop: 14,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
  },
  modalResetBtn: {
    flex: 1,
    height: 44,
    borderRadius: 12,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalResetText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#334155',
  },
  modalApplyBtn: {
    flex: 2,
    height: 44,
    borderRadius: 12,
    backgroundColor: '#0D5C46',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalApplyText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
});
