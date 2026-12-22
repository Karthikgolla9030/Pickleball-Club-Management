/**
 * Aught2 Pickleball — Club Leagues Management Screen
 *
 * Exact visual match to Screen 1 of reference mockup:
 * - Top header with hamburger menu [☰], "Leagues" bold title, "Manage and run your club leagues" subtitle,
 *   and "+ Create League" green button on the right
 * - Horizontal Status Filter Pills matching reference:
 *     "All (N)", "Registration Open (N)", "Live (N)", "Completed (N)"
 * - Direct, clean list of League Cards with zero distracting banners
 * - Three-dot overflow menu on every card with valid lifecycle actions
 * - Real backend data and synchronization
 */

import React, { useMemo, useState } from 'react';
import {
  Alert,
  FlatList,
  RefreshControl,
  ScrollView,
  StatusBar,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Check, Clock, Zap } from 'lucide-react-native';

import {
  AppText,
  ClubEmptyState,
  CreateLeagueModal,
  ErrorState,
  LeagueCard,
  LeagueOptionsMenuModal,
  LoadingState,
  PortalSectionHeader,
  SECTION_HEADER_CONTENT_GAP,
  Screen,
} from '@/components';
import { useActiveClub, useClubBranding, useClubLeagues, usePermission } from '@/hooks';
import { useDrawerStore } from '@/navigation';
import type {
  CreateLeaguePayload,
  LeagueStatus,
  LeagueSummary,
} from '@/types';
import { getLeagueLifecycle } from '@/utils/competitionLifecycle';

type FilterTabKey = 'all' | 'registration_open' | 'live' | 'completed';

export default function ClubLeaguesScreen() {
  const insets = useSafeAreaInsets();
  const openDrawer = useDrawerStore((s) => s.openDrawer);
  const { clubId } = useActiveClub();
  const { branding } = useClubBranding(clubId);
  const { canManageTournaments, canManageLeagues } = usePermission();
  const canManage = canManageTournaments || canManageLeagues;
  const searchParams = useLocalSearchParams<{ create?: string }>();

  // Modals / filter state
  const [activeTab, setActiveTab] = useState<FilterTabKey>('all');
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);

  React.useEffect(() => {
    if (searchParams.create === 'true') {
      setEditingLeague(null);
      setIsCreateModalOpen(true);
      router.setParams({ create: undefined });
    }
  }, [searchParams.create]);
  const [editingLeague, setEditingLeague] = useState<LeagueSummary | null>(null);
  const [optionsMenuLeague, setOptionsMenuLeague] = useState<LeagueSummary | null>(null);
  const [isActionProcessing, setIsActionProcessing] = useState(false);

  // Fetch all leagues for active club with lifecycle action mutations
  const {
    data: leagues,
    isLoading,
    isError,
    error,
    refetch,
    isRefetching,
    createLeague,
    isCreating,
    updateLeague,
    isUpdating,
    openRegistration,
    closeRegistration,
    startLeague,
    completeLeague,
    cancelLeague,
    generateSchedule,
  } = useClubLeagues(clubId);

  // Compute status counts dynamically using authoritative lifecycle
  const counts = useMemo(() => {
    const all = leagues?.length ?? 0;
    const regOpen = leagues?.filter((l) => getLeagueLifecycle(l).isRegOpen).length ?? 0;
    const live = leagues?.filter((l) => getLeagueLifecycle(l).isLive).length ?? 0;
    const completed = leagues?.filter((l) => getLeagueLifecycle(l).isCompleted).length ?? 0;

    return { all, regOpen, live, completed };
  }, [leagues]);

  // Compute filtered list based on active tab
  const filteredLeagues = useMemo(() => {
    if (!leagues) return [];

    switch (activeTab) {
      case 'registration_open':
        return leagues.filter((l) => getLeagueLifecycle(l).isRegOpen);
      case 'live':
        return leagues.filter((l) => getLeagueLifecycle(l).isLive);
      case 'completed':
        return leagues.filter((l) => getLeagueLifecycle(l).isCompleted);
      case 'all':
      default:
        return leagues;
    }
  }, [leagues, activeTab]);

  const handleOpenCreateModal = () => {
    setEditingLeague(null);
    setIsCreateModalOpen(true);
  };

  const handleCreateLeague = async (payload: CreateLeaguePayload) => {
    await createLeague(payload);
    setIsCreateModalOpen(false);
  };

  const handleUpdateLeague = async (leagueId: string, payload: Partial<CreateLeaguePayload>) => {
    await updateLeague({ leagueId, payload });
    setIsCreateModalOpen(false);
    setEditingLeague(null);
  };

  const handleLeaguePress = (leagueId: string) => {
    router.push({
      pathname: '/club-portal/league-details' as any,
      params: { id: leagueId },
    });
  };

  const handleOpenOptionsMenu = (league: LeagueSummary) => {
    setOptionsMenuLeague(league);
  };

  // ─── Lifecycle Actions ──────────────────────────────────────────────────────

  const handlePublishLeague = async (league: LeagueSummary) => {
    setIsActionProcessing(true);
    try {
      await openRegistration(league.id);
      void refetch();
      Alert.alert(
        'Registration Opened!',
        `Registration is now open for "${league.name}". Players can now discover and register their entries in the Player App.`
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to open registration';
      Alert.alert('Error', msg);
    } finally {
      setIsActionProcessing(false);
    }
  };

  const handleConfirmCloseRegistration = (league: LeagueSummary) => {
    Alert.alert(
      'Close Registration',
      `Are you sure you want to close registration for "${league.name}"? No new teams or players will be able to register. Current entries will be finalized.`,
      [
        { text: 'Keep Open', style: 'cancel' },
        {
          text: 'Close Registration',
          style: 'default',
          onPress: async () => {
            setIsActionProcessing(true);
            try {
              await closeRegistration(league.id);
              void refetch();
              Alert.alert(
                'Registration Closed',
                `Registration has been closed for "${league.name}". You may now review rosters and generate regular season fixtures.`
              );
            } catch (err: unknown) {
              const msg = err instanceof Error ? err.message : 'Failed to close registration';
              Alert.alert('Error', msg);
            } finally {
              setIsActionProcessing(false);
            }
          },
        },
      ]
    );
  };

  const handleConfirmStartLeague = (league: LeagueSummary) => {
    Alert.alert(
      'Start League Play',
      `Are you sure you want to start "${league.name}"? This transitions the league to Live / In Progress and marks Week 1 as active.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Start League',
          style: 'default',
          onPress: async () => {
            setIsActionProcessing(true);
            try {
              await startLeague(league.id);
              void refetch();
              Alert.alert(
                'League Started!',
                `"${league.name}" is now live! Week 1 matches can now be scored and tracked.`
              );
            } catch (err: unknown) {
              const msg = err instanceof Error ? err.message : 'Failed to start league';
              Alert.alert('Error', msg);
            } finally {
              setIsActionProcessing(false);
            }
          },
        },
      ]
    );
  };

  const handleConfirmCompleteLeague = (league: LeagueSummary) => {
    Alert.alert(
      'Complete League Competition',
      `Are you sure you want to mark "${league.name}" as completed? This will lock final standings and record results permanently.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Complete League',
          style: 'default',
          onPress: async () => {
            setIsActionProcessing(true);
            try {
              await completeLeague(league.id);
              void refetch();
              Alert.alert(
                'League Completed!',
                `"${league.name}" has been marked as completed! Final standings and championship results are locked.`
              );
            } catch (err: unknown) {
              const msg = err instanceof Error ? err.message : 'Failed to complete league';
              Alert.alert('Error', msg);
            } finally {
              setIsActionProcessing(false);
            }
          },
        },
      ]
    );
  };

  const handleConfirmCancelLeague = (league: LeagueSummary) => {
    Alert.alert(
      'Cancel League',
      `Are you sure you want to cancel "${league.name}"? This action halts all league play and marks it as cancelled. Existing records will be preserved for history.`,
      [
        { text: 'Keep League', style: 'cancel' },
        {
          text: 'Cancel League',
          style: 'destructive',
          onPress: async () => {
            setIsActionProcessing(true);
            try {
              await cancelLeague(league.id);
              void refetch();
              Alert.alert('League Cancelled', `"${league.name}" has been marked as cancelled.`);
            } catch (err: unknown) {
              const msg = err instanceof Error ? err.message : 'Failed to cancel league';
              Alert.alert('Error', msg);
            } finally {
              setIsActionProcessing(false);
            }
          },
        },
      ]
    );
  };

  // Horizontal status filter tabs matching Club Tournaments reference styling
  const renderHeader = () => (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={styles.statusTabsScrollView}
      contentContainerStyle={styles.statusTabsRow}
      testID="league-filter-row"
    >
      {/* Tab: All */}
      <TouchableOpacity
        style={[
          styles.statusTab,
          activeTab === 'all' && styles.statusTabActive,
        ]}
        onPress={() => setActiveTab('all')}
        activeOpacity={0.75}
        testID="league-filter-all"
      >
        <AppText
          style={[
            styles.statusTabText,
            activeTab === 'all' && styles.statusTabTextActive,
          ]}
          numberOfLines={1}
        >
          All ({counts.all})
        </AppText>
      </TouchableOpacity>

      {/* Tab: Registration Open */}
      <TouchableOpacity
        style={[
          styles.statusTab,
          activeTab === 'registration_open' && styles.statusTabActive,
        ]}
        onPress={() => setActiveTab('registration_open')}
        activeOpacity={0.75}
        testID="league-filter-registration_open"
      >
        <Clock
          size={14}
          color={activeTab === 'registration_open' ? '#FFFFFF' : '#3D544F'}
        />
        <AppText
          style={[
            styles.statusTabText,
            activeTab === 'registration_open' && styles.statusTabTextActive,
          ]}
          numberOfLines={1}
        >
          Registration Open ({counts.regOpen})
        </AppText>
      </TouchableOpacity>

      {/* Tab: Live */}
      <TouchableOpacity
        style={[
          styles.statusTab,
          activeTab === 'live' && styles.statusTabActive,
        ]}
        onPress={() => setActiveTab('live')}
        activeOpacity={0.75}
        testID="league-filter-live"
      >
        <Zap
          size={14}
          color={activeTab === 'live' ? '#FFFFFF' : '#3D544F'}
        />
        <AppText
          style={[
            styles.statusTabText,
            activeTab === 'live' && styles.statusTabTextActive,
          ]}
          numberOfLines={1}
        >
          Live ({counts.live})
        </AppText>
      </TouchableOpacity>

      {/* Tab: Completed */}
      <TouchableOpacity
        style={[
          styles.statusTab,
          activeTab === 'completed' && styles.statusTabActive,
        ]}
        onPress={() => setActiveTab('completed')}
        activeOpacity={0.75}
        testID="league-filter-completed"
      >
        <Check
          size={14}
          color={activeTab === 'completed' ? '#FFFFFF' : '#3D544F'}
        />
        <AppText
          style={[
            styles.statusTabText,
            activeTab === 'completed' && styles.statusTabTextActive,
          ]}
          numberOfLines={1}
        >
          Completed ({counts.completed})
        </AppText>
      </TouchableOpacity>
    </ScrollView>
  );

  return (
    <Screen style={styles.screenContainer}>
      <StatusBar barStyle="dark-content" backgroundColor="#FFFFFF" />

      {/* Standardized Unified Top Header */}
      <PortalSectionHeader
        title="Leagues"
        bottomGap
        rightElement={
          canManage ? (
            <TouchableOpacity
              style={styles.headerCreateBtn}
              onPress={handleOpenCreateModal}
              activeOpacity={0.8}
              accessibilityRole="button"
              accessibilityLabel="Create League"
            >
              <AppText style={styles.headerCreateBtnText}>+ Create League</AppText>
            </TouchableOpacity>
          ) : undefined
        }
      />

      {/* Main List Area */}
      {isLoading ? (
        <LoadingState message="Loading club leagues..." />
      ) : isError ? (
        <ErrorState
          message={error?.message || 'Failed to load leagues'}
          onRetry={refetch}
        />
      ) : (
        <FlatList
          data={filteredLeagues}
          keyExtractor={(item) => item.id}
          ListHeaderComponent={renderHeader()}
          contentContainerStyle={[
            styles.listContentContainer,
            filteredLeagues.length === 0 && [
              styles.listContentEmpty,
              { paddingBottom: Math.max(insets.bottom + 24, 36) },
            ],
          ]}
          renderItem={({ item, index }) => (
            <LeagueCard
              league={item}
              imageIndex={index}
              clubBranding={branding}
              onPress={() => handleLeaguePress(item.id)}
              onOptionsPress={() => handleOpenOptionsMenu(item)}
            />
          )}
          ListEmptyComponent={
            <ClubEmptyState
              title={
                activeTab === 'all'
                  ? 'No Leagues Created Yet'
                  : `No ${
                      activeTab === 'registration_open'
                        ? 'Open'
                        : activeTab === 'live'
                        ? 'Live'
                        : 'Completed'
                    } Leagues`
              }
              description={
                activeTab === 'all'
                  ? 'Create a league to run multi-week seasons and playoffs.'
                  : 'Switch filter tabs to view other leagues.'
              }
            />
          }
          refreshControl={
            <RefreshControl
              refreshing={isRefetching}
              onRefresh={refetch}
              tintColor="#064E3B"
            />
          }
        />
      )}

      {/* Create League Modal Sheet */}
      <CreateLeagueModal
        visible={isCreateModalOpen}
        onClose={() => {
          setIsCreateModalOpen(false);
          setEditingLeague(null);
        }}
        onSubmit={handleCreateLeague}
        isCreating={isCreating}
        leagueToEdit={editingLeague}
        onUpdate={handleUpdateLeague}
        isUpdating={isUpdating}
        clubId={clubId}
        clubBranding={branding}
      />

      {/* Standardized League Options Action Sheet (3-dot menu) */}
      <LeagueOptionsMenuModal
        visible={Boolean(optionsMenuLeague)}
        onClose={() => setOptionsMenuLeague(null)}
        league={optionsMenuLeague}
        canManage={canManage}
        isProcessing={isActionProcessing}
        onPublishPress={(l) => {
          setOptionsMenuLeague(null);
          void handlePublishLeague(l);
        }}
        onCloseRegistrationPress={(l) => {
          setOptionsMenuLeague(null);
          handleConfirmCloseRegistration(l);
        }}
        onStartLeaguePress={(l) => {
          setOptionsMenuLeague(null);
          handleConfirmStartLeague(l);
        }}
        onGenerateSchedulePress={(l) => {
          setOptionsMenuLeague(null);
          handleLeaguePress(l.id);
        }}
        onGeneratePlayoffsPress={(l) => {
          setOptionsMenuLeague(null);
          handleLeaguePress(l.id);
        }}
        onCompletePress={(l) => {
          setOptionsMenuLeague(null);
          handleConfirmCompleteLeague(l);
        }}
        onViewResultsPress={(l) => {
          setOptionsMenuLeague(null);
          handleLeaguePress(l.id);
        }}
        onEditLeaguePress={(l) => {
          setOptionsMenuLeague(null);
          setEditingLeague(l);
          setIsCreateModalOpen(true);
        }}
        onManagePress={(l) => {
          setOptionsMenuLeague(null);
          handleLeaguePress(l.id);
        }}
        onCancelPress={(l) => {
          setOptionsMenuLeague(null);
          handleConfirmCancelLeague(l);
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  screenContainer: {
    flex: 1,
    backgroundColor: '#F4F8F5',
  },
  headerCreateBtn: {
    backgroundColor: '#176B57',
    paddingHorizontal: 14,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerCreateBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  statusTabsScrollView: {
    marginHorizontal: -16,
    marginBottom: 12,
  },
  statusTabsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
  },
  statusTab: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2EAE6',
    borderRadius: 17,
    height: 34,
    minHeight: 34,
    paddingHorizontal: 14,
    flexShrink: 0,
  },
  statusTabActive: {
    backgroundColor: '#176B57',
    borderColor: '#176B57',
  },
  statusTabText: {
    fontSize: 12.5,
    fontWeight: '500',
    color: '#3D544F',
    letterSpacing: 0.1,
  },
  statusTabTextActive: {
    color: '#FFFFFF',
    fontWeight: '600',
  },
  listContentContainer: {
    paddingHorizontal: 16,
    paddingTop: SECTION_HEADER_CONTENT_GAP,
    paddingBottom: 110,
  },
  listContentEmpty: {
    flexGrow: 1,
  },
});
