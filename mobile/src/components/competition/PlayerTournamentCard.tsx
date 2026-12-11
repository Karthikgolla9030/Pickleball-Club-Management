/**
 * Aught2 Pickleball — PlayerTournamentCard Component
 *
 * Clean, minimal & professional tournament card for player discovery.
 * Displays ONLY essential information:
 *   1. Full-width tournament banner image with status & format badges
 *   2. Tournament name (prominent, max 2 lines)
 *   3. Skill level (subtle pill, e.g. "3.5 Level")
 *   4. Calendar icon with tournament date or date range
 *   5. Contextual single action button matching lifecycle:
 *      - "Register Now →" (Registration open)
 *      - "Registered · Show Details" (Already registered player)
 *      - "View Tournament →" (Live · In Progress)
 *      - "View Results →" (Completed)
 *      - "Registration Opens Soon" (Upcoming)
 *
 * All detailed descriptions, rules, capacity counts, venue and scoring rules
 * are intentionally omitted here as they are fully available on the details page.
 */

import React, { useMemo } from 'react';
import {
  Image,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  Calendar,
  CheckCircle2,
  Clock,
  Heart,
  Lock,
  MapPin,
  Radio,
  Trophy,
  UserPlus,
  Users,
} from 'lucide-react-native';

import { AppText } from '@/components/AppText';
import { Shadows } from '@/theme';
import type { ClubBranding, TournamentDiscoveryItem, TournamentFormat } from '@/types';
import { getTournamentRegistrationMetrics, parseTournamentConfig } from '@/utils/tournamentCapacity';
import { getTournamentLifecycle } from '@/utils/competitionLifecycle';
import { resolveMediaUrl } from '@/utils';
import { resolveTournamentBanner, getTournamentBuiltinFallback } from '@/utils/imageResolution';
import { useClubBranding, usePlatformBanners } from '@/hooks';

export interface PlayerTournamentCardProps {
  tournament: TournamentDiscoveryItem;
  index?: number;
  clubCoverUrl?: string | null;
  clubBranding?: ClubBranding | null;
  isFavorite?: boolean;
  isRegistered?: boolean;
  registrationStatus?: string | null;
  onToggleFavorite?: () => void;
  onPress?: () => void;
  onActionPress?: () => void;
  onClubPress?: (clubId: string) => void;
}



function formatTournamentDate(dateStr: string): string {
  try {
    const d = new Date(dateStr);
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return `${d.getDate()} ${months[d.getMonth()]} ${d.getFullYear()}`;
  } catch {
    return dateStr;
  }
}

function formatTournamentDateRange(startStr: string, endStr: string): string {
  if (!startStr) return 'TBD';
  const startFmt = formatTournamentDate(startStr);
  if (!endStr || startStr === endStr) return startFmt;
  const endFmt = formatTournamentDate(endStr);
  if (startFmt === endFmt) return startFmt;
  return `${startFmt} – ${endFmt}`;
}

export function PlayerTournamentCard({
  tournament,
  index = 0,
  clubCoverUrl,
  clubBranding,
  isFavorite = false,
  isRegistered: isRegisteredProp,
  registrationStatus: registrationStatusProp,
  onToggleFavorite,
  onPress,
  onActionPress,
  onClubPress,
}: PlayerTournamentCardProps) {
  const isRegistered = isRegisteredProp ?? Boolean(tournament.is_registered);
  const regStatus = registrationStatusProp ?? tournament.my_registration_status;
  const format = tournament.format;
  const status = tournament.status;

  // Format badge styling matching reference colors
  const getFormatBadge = (fmt: TournamentFormat) => {
    switch (fmt) {
      case 'pool_play':
        return { label: 'POOL PLAY', bg: '#EDE9FE', text: '#7C3AED' };
      case 'round_robin':
        return { label: 'ROUND ROBIN', bg: '#DBEAFE', text: '#1D4ED8' };
      case 'bracket':
        return { label: 'BRACKET', bg: '#FFEDD5', text: '#EA580C' };
      case 'scramble':
        return { label: 'SCRAMBLE', bg: '#DCFCE7', text: '#15803D' };
      default:
        return { label: String(fmt || 'TOURNAMENT').toUpperCase(), bg: '#EDE9FE', text: '#7C3AED' };
    }
  };

  const formatBadge = getFormatBadge(format);
  const parsed = useMemo(() => parseTournamentConfig(tournament), [tournament]);
  const entryLabel = parsed?.capacity?.entryLabel ? `${parsed.capacity.entryLabel.toLowerCase()} ` : '';

  // Authoritative dual lifecycle status resolved by backend
  const lc = getTournamentLifecycle(tournament);
  const regMetrics = getTournamentRegistrationMetrics(tournament);
  const maxCap = tournament.max_participants || 16;
  const currentCount = regMetrics.registeredCount;
  const isCancelled = lc.isCancelled;
  const isNotConducted = lc.isNotConducted;
  const isResultsPending = lc.isResultsPending;
  const isCompleted = lc.isCompleted;
  const canViewResults = lc.canViewResults;
  const isLive = lc.isLive;
  const isRegClosed =
    lc.isRegClosed && !isCompleted && !isNotConducted && !isResultsPending && !isCancelled && !isLive;
  const isUpcoming = (lc.isUpcoming || lc.isPostponed) && lc.isRegNotOpen;
  const isRegOpen = lc.isRegOpen || lc.isFull;
  const isFull = lc.isFull;

  const { branding: fetchedClubBranding } = useClubBranding(clubBranding ? null : tournament.club_id);
  const { banners: platformBanners } = usePlatformBanners();
  const activeClubBranding = clubBranding || fetchedClubBranding;

  const imageSource = resolveTournamentBanner(
    tournament,
    activeClubBranding,
    platformBanners
  );
  const [currentImg, setCurrentImg] = React.useState(() => imageSource);
  React.useEffect(() => {
    setCurrentImg(imageSource);
  }, [imageSource]);

  // Status Badge rendered on the top-left of the banner image
  const renderStatusBadge = () => {
    if (isCompleted) {
      return (
        <View style={styles.statusBadgeCompleted}>
          <Trophy size={11} color="#FFFFFF" style={{ marginRight: 4 }} strokeWidth={2.2} />
          <AppText style={styles.statusBadgeTextWhite}>Completed</AppText>
        </View>
      );
    }
    if (isNotConducted) {
      return (
        <View style={styles.statusBadgeClosed}>
          <Lock size={11} color="#FFFFFF" style={{ marginRight: 4 }} strokeWidth={2.2} />
          <AppText style={styles.statusBadgeTextWhite}>Not Conducted</AppText>
        </View>
      );
    }
    if (isResultsPending) {
      return (
        <View style={styles.statusBadgeUpcoming}>
          <Clock size={11} color="#92400E" style={{ marginRight: 4 }} strokeWidth={2.2} />
          <AppText style={styles.statusBadgeTextUpcoming}>Results Pending</AppText>
        </View>
      );
    }
    if (isCancelled) {
      return (
        <View style={styles.statusBadgeCancelled}>
          <AlertTriangle size={11} color="#FFFFFF" style={{ marginRight: 4 }} strokeWidth={2.4} />
          <AppText style={styles.statusBadgeTextWhite}>Cancelled</AppText>
        </View>
      );
    }
    if (isLive) {
      return (
        <View style={styles.statusBadgeLive}>
          <Radio size={11} color="#FFFFFF" style={{ marginRight: 4 }} strokeWidth={2.4} />
          <AppText style={styles.statusBadgeTextWhite}>In Progress</AppText>
        </View>
      );
    }
    if (lc.isPostponed) {
      return (
        <View style={styles.statusBadgeUpcoming}>
          <Clock size={11} color="#92400E" style={{ marginRight: 4 }} strokeWidth={2.4} />
          <AppText style={styles.statusBadgeTextUpcoming}>Postponed</AppText>
        </View>
      );
    }
    if (isRegOpen && !isFull) {
      return (
        <View style={styles.statusBadgeRegOpen}>
          <UserPlus size={11} color="#FFFFFF" style={{ marginRight: 4 }} strokeWidth={2.4} />
          <AppText style={styles.statusBadgeTextWhite}>Registration Open</AppText>
        </View>
      );
    }
    if (isFull) {
      return (
        <View style={styles.statusBadgeUpcoming}>
          <Lock size={11} color="#92400E" style={{ marginRight: 4 }} strokeWidth={2.4} />
          <AppText style={styles.statusBadgeTextUpcoming}>Full</AppText>
        </View>
      );
    }
    if (isUpcoming) {
      return (
        <View style={styles.statusBadgeUpcoming}>
          <Clock size={11} color="#92400E" style={{ marginRight: 4 }} strokeWidth={2.4} />
          <AppText style={styles.statusBadgeTextUpcoming}>Upcoming · Not Open</AppText>
        </View>
      );
    }
    if (isRegClosed) {
      return (
        <View style={styles.statusBadgeClosed}>
          <Lock size={11} color="#FFFFFF" style={{ marginRight: 4 }} strokeWidth={2.4} />
          <AppText style={styles.statusBadgeTextWhite}>Registration Closed</AppText>
        </View>
      );
    }
    return null;
  };

  // Action button rendering matching tournament lifecycle
  const renderActionButton = () => {
    if (isCompleted && canViewResults) {
      return (
        <TouchableOpacity
          style={styles.btnCompleted}
          onPress={onActionPress || onPress}
          activeOpacity={0.82}
          accessibilityRole="button"
          accessibilityLabel={`View results for ${tournament.name}`}
        >
          <Trophy size={14} color="#064E3B" strokeWidth={2.2} style={{ marginRight: 6 }} />
          <AppText style={styles.btnCompletedText}>View Results</AppText>
          <ArrowRight size={14} color="#064E3B" strokeWidth={2.4} style={{ marginLeft: 6 }} />
        </TouchableOpacity>
      );
    }

    if (isNotConducted) {
      return (
        <View style={styles.btnClosed}>
          <Lock size={14} color="#64748B" strokeWidth={2.2} style={{ marginRight: 6 }} />
          <AppText style={styles.btnClosedText} numberOfLines={1}>
            {lc.outcomeReasonLabel || 'Not Conducted'}
          </AppText>
        </View>
      );
    }

    if (isResultsPending || (isCompleted && !canViewResults)) {
      return (
        <TouchableOpacity
          style={styles.btnClosed}
          onPress={onActionPress || onPress}
          activeOpacity={0.82}
        >
          <Clock size={14} color="#92400E" strokeWidth={2.2} style={{ marginRight: 6 }} />
          <AppText style={[styles.btnClosedText, { color: '#92400E' }]} numberOfLines={1}>
            Results Pending
          </AppText>
        </TouchableOpacity>
      );
    }

    if (isLive) {
      return (
        <TouchableOpacity
          style={styles.btnLive}
          onPress={onActionPress || onPress}
          activeOpacity={0.82}
          accessibilityRole="button"
          accessibilityLabel={`View live tournament for ${tournament.name}`}
        >
          <Radio size={14} color="#FFFFFF" strokeWidth={2.2} style={{ marginRight: 6 }} />
          <AppText style={styles.btnLiveText}>View Tournament</AppText>
          <ArrowRight size={14} color="#FFFFFF" strokeWidth={2.4} style={{ marginLeft: 6 }} />
        </TouchableOpacity>
      );
    }

    // If player has already registered, always show "Registered · Show Details"
    if (isRegistered) {
      const isConfirmed = !regStatus || regStatus === 'confirmed';
      const isPending = regStatus === 'pending';
      const isWaitlisted = regStatus === 'waitlisted';

      return (
        <TouchableOpacity
          style={[
            styles.btnRegistered,
            isPending && styles.btnPending,
            isWaitlisted && styles.btnWaitlisted,
          ]}
          onPress={onActionPress}
          activeOpacity={0.85}
          accessibilityRole="button"
          accessibilityLabel={`View registration details for ${tournament.name}`}
        >
          {isConfirmed ? (
            <CheckCircle2 size={15} color="#064E3B" strokeWidth={2.2} style={{ marginRight: 6 }} />
          ) : (
            <Clock size={15} color={isPending ? '#92400E' : '#1E40AF'} strokeWidth={2.2} style={{ marginRight: 6 }} />
          )}
          <AppText
            style={[
              styles.btnRegisteredText,
              isPending && styles.btnPendingText,
              isWaitlisted && styles.btnWaitlistedText,
            ]}
          >
            {isConfirmed
              ? 'Registered · Show Details'
              : isPending
              ? 'Pending · Show Details'
              : 'Waitlisted · Show Details'}
          </AppText>
        </TouchableOpacity>
      );
    }

    if (isUpcoming) {
      return (
        <View style={styles.btnUpcoming}>
          <Clock size={14} color="#92400E" strokeWidth={2.2} style={{ marginRight: 6 }} />
          <AppText style={styles.btnUpcomingText}>Registration Opens Soon</AppText>
        </View>
      );
    }

    if (isCancelled) {
      return (
        <View style={styles.btnCancelled}>
          <AlertTriangle size={14} color="#DC2626" strokeWidth={2.2} style={{ marginRight: 6 }} />
          <AppText style={styles.btnCancelledText}>Tournament Cancelled</AppText>
        </View>
      );
    }

    if (isRegClosed) {
      return (
        <View style={styles.btnClosed}>
          <Lock size={14} color="#64748B" strokeWidth={2.2} style={{ marginRight: 6 }} />
          <AppText style={styles.btnClosedText}>Registration Closed</AppText>
        </View>
      );
    }

    if (isRegOpen) {
      if (isFull) {
        return (
          <View style={styles.btnClosed}>
            <AppText style={styles.btnClosedText}>Tournament Full</AppText>
          </View>
        );
      }

      return (
        <TouchableOpacity
          style={styles.btnPrimary}
          onPress={onActionPress || onPress}
          activeOpacity={0.85}
          accessibilityRole="button"
          accessibilityLabel={`Register now for ${tournament.name}`}
        >
          <AppText style={styles.btnPrimaryText}>Register Now</AppText>
          <ArrowRight size={14} color="#FFFFFF" strokeWidth={2.4} style={{ marginLeft: 6 }} />
        </TouchableOpacity>
      );
    }

    return null;
  };

  // Formatted club & venue location string (deduplicated)
  const venueLocationText = useMemo(() => {
    const clubName = tournament.club_name?.trim();
    const rawLocation = tournament.location_name?.trim();
    if (!clubName && !rawLocation) return '';
    if (clubName && !rawLocation) return clubName;
    if (!clubName && rawLocation) return rawLocation;
    if (rawLocation!.toLowerCase().startsWith(clubName!.toLowerCase())) {
      return rawLocation!;
    }
    return `${clubName} — ${rawLocation}`;
  }, [tournament.club_name, tournament.location_name]);

  const handleCardPress = onActionPress || onPress;

  return (
    <TouchableOpacity
      style={styles.cardContainer}
      activeOpacity={handleCardPress ? 0.94 : 1}
      onPress={handleCardPress}
      disabled={!handleCardPress}
    >
      {/* ─── Top Banner Area (Image + Status Badge + Format Badge + Favorite) ─── */}
      <View style={styles.bannerContainer}>
        {currentImg ? (
          <Image
            source={currentImg}
            style={styles.bannerImage}
            resizeMode="cover"
            onError={() => {
              const fallback = getTournamentBuiltinFallback(tournament.format);
              if (fallback && currentImg !== fallback) {
                setCurrentImg(fallback);
              }
            }}
          />
        ) : null}

        {/* Subtle Dark Scrim Overlays for High Contrast Readability */}
        <View style={styles.bannerScrimTop} pointerEvents="none" />
        <View style={styles.bannerScrimBottom} pointerEvents="none" />

        {/* Top-Left: Lifecycle Status Badge */}
        <View style={styles.statusBadgeWrap}>
          {renderStatusBadge()}
        </View>

        {/* Top-Right: Translucent Favorite Heart Button */}
        {onToggleFavorite && (
          <TouchableOpacity
            style={styles.favoriteButton}
            onPress={onToggleFavorite}
            activeOpacity={0.75}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            accessibilityLabel={isFavorite ? 'Remove from favorites' : 'Add to favorites'}
          >
            <Heart
              size={15}
              color={isFavorite ? '#EF4444' : '#FFFFFF'}
              fill={isFavorite ? '#EF4444' : 'transparent'}
              strokeWidth={2.2}
            />
          </TouchableOpacity>
        )}

        {/* Bottom-Left: Tournament Format Badge */}
        <View style={[styles.formatBadge, { backgroundColor: formatBadge.bg }]}>
          <AppText
            variant="caption"
            bold
            style={[styles.formatBadgeText, { color: formatBadge.text }]}
          >
            {formatBadge.label}
          </AppText>
        </View>
      </View>

      {/* ─── Bottom Info Section: Clean, Minimal & Professional ─── */}
      <View style={styles.infoSection}>
        {/* 1. Tournament Title (wraps naturally onto multiple lines) */}
        <AppText variant="body" bold style={styles.titleText}>
          {tournament.name}
        </AppText>

        {/* 2. Skill Level Badge (has its own space, never collides with title) */}
        {parsed.skillLevelDisplay ? (
          <View style={styles.skillRow}>
            <View style={styles.skillPill}>
              <AppText style={styles.skillPillText}>
                Skill Level: {parsed.skillLevelDisplay}
              </AppText>
            </View>
          </View>
        ) : null}

        {/* 3. Hosting Club and Venue / Location (wraps completely, no truncation) */}
        {venueLocationText ? (
          <TouchableOpacity
            style={styles.clubRow}
            onPress={(e) => {
              if (onClubPress && tournament.club_id) {
                e.stopPropagation?.();
                onClubPress(tournament.club_id);
              }
            }}
            disabled={!onClubPress || !tournament.club_id}
            activeOpacity={0.75}
            accessibilityLabel={`Hosted by ${venueLocationText}`}
            accessibilityRole={onClubPress && tournament.club_id ? 'button' : undefined}
          >
            <Building2 size={14} color="#065F46" strokeWidth={2.2} style={styles.metaIcon} />
            <AppText style={styles.clubText}>
              {venueLocationText}
            </AppText>
          </TouchableOpacity>
        ) : null}

        {/* 4. Calendar Icon & Date Range */}
        <View style={styles.metaRow}>
          <Calendar size={14} color="#64748B" strokeWidth={2} style={styles.metaIcon} />
          <AppText style={styles.metaText}>
            {formatTournamentDateRange(tournament.start_date, tournament.end_date)}
          </AppText>
        </View>

        {/* 5. Capacity & Registered Count */}
        <View style={[styles.metaRow, { marginTop: 4, marginBottom: 14 }]}>
          <Users size={14} color="#64748B" strokeWidth={2} style={styles.metaIcon} />
          <AppText style={styles.metaText}>
            {currentCount} / {maxCap} {regMetrics.registeredLabel}
            {regMetrics.playersBreakdownText ? ` • ${regMetrics.playersBreakdownText}` : ''}
          </AppText>
        </View>

        {/* 6. Registration Action */}
        <View style={styles.actionRow}>
          {renderActionButton()}
        </View>
      </View>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  cardContainer: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginHorizontal: 16,
    marginBottom: 16,
    overflow: 'hidden',
    ...Shadows.sm,
  },

  /* ─── Banner Section ─── */
  bannerContainer: {
    height: 142,
    width: '100%',
    position: 'relative',
    backgroundColor: '#0F172A',
    overflow: 'hidden',
  },
  bannerImage: {
    width: '100%',
    height: '100%',
  },
  bannerScrimTop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 48,
    backgroundColor: 'rgba(0, 0, 0, 0.25)',
  },
  bannerScrimBottom: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    height: 44,
    backgroundColor: 'rgba(0, 0, 0, 0.22)',
  },

  /* ─── Status Badges ─── */
  statusBadgeWrap: {
    position: 'absolute',
    top: 10,
    left: 10,
    zIndex: 2,
  },
  statusBadgeRegOpen: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#064E3B',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.2,
    shadowRadius: 2,
    elevation: 2,
  },
  statusBadgeLive: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#EA580C',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.2,
    shadowRadius: 2,
    elevation: 2,
  },
  statusBadgeCompleted: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#334155',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.2,
    shadowRadius: 2,
    elevation: 2,
  },
  statusBadgeUpcoming: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#FDE68A',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1,
    shadowRadius: 2,
    elevation: 2,
  },
  statusBadgeCancelled: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#DC2626',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  statusBadgeClosed: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#475569',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  statusBadgeTextWhite: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.2,
  },
  statusBadgeTextUpcoming: {
    color: '#92400E',
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.2,
  },

  /* ─── Favorite Button ─── */
  favoriteButton: {
    position: 'absolute',
    top: 10,
    right: 10,
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(15, 23, 42, 0.45)',
    justifyContent: 'center',
    alignItems: 'center',
    zIndex: 2,
  },

  /* ─── Format Badge Over Banner ─── */
  formatBadge: {
    position: 'absolute',
    bottom: 10,
    left: 10,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    zIndex: 2,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.18,
    shadowRadius: 2,
    elevation: 2,
  },
  formatBadgeText: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.5,
  },

  /* ─── Info Section Below Banner ─── */
  infoSection: {
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 18,
    backgroundColor: '#FFFFFF',
    width: '100%',
  },
  titleText: {
    width: '100%',
    fontSize: 16.5,
    lineHeight: 22,
    fontWeight: '700',
    color: '#0F172A',
  },
  skillRow: {
    marginTop: 6,
    flexDirection: 'row',
  },
  skillPill: {
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    alignSelf: 'flex-start',
  },
  skillPillText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#475569',
  },
  clubRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    width: '100%',
    marginTop: 8,
    marginBottom: 6,
  },
  metaIcon: {
    marginTop: 2,
    marginRight: 6,
    flexShrink: 0,
  },
  clubText: {
    flex: 1,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '600',
    color: '#065F46',
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
    width: '100%',
    minWidth: 0,
    marginTop: 4,
  },
  metaText: {
    flex: 1,
    minWidth: 0,
    flexShrink: 1,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '500',
    color: '#64748B',
  },
  actionRow: {
    width: '100%',
  },

  /* ─── Action Buttons ─── */
  btnPrimary: {
    width: '100%',
    height: 42,
    backgroundColor: '#005A36',
    borderRadius: 10,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: '#005A36',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.18,
    shadowRadius: 4,
    elevation: 2,
  },
  btnPrimaryText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },

  btnRegistered: {
    width: '100%',
    height: 42,
    backgroundColor: '#ECFDF5',
    borderWidth: 1.2,
    borderColor: '#A7F3D0',
    borderRadius: 10,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
  },
  btnRegisteredText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#064E3B',
  },
  btnPending: {
    backgroundColor: '#FEF3C7',
    borderColor: '#FDE68A',
  },
  btnPendingText: {
    color: '#92400E',
  },
  btnWaitlisted: {
    backgroundColor: '#EFF6FF',
    borderColor: '#BFDBFE',
  },
  btnWaitlistedText: {
    color: '#1E40AF',
  },

  btnLive: {
    width: '100%',
    height: 42,
    backgroundColor: '#EA580C',
    borderRadius: 10,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: '#EA580C',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.18,
    shadowRadius: 4,
    elevation: 2,
  },
  btnLiveText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },

  btnCompleted: {
    width: '100%',
    height: 42,
    backgroundColor: '#F8FAF9',
    borderWidth: 1.2,
    borderColor: '#064E3B',
    borderRadius: 10,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
  },
  btnCompletedText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#064E3B',
  },

  btnUpcoming: {
    width: '100%',
    height: 42,
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 10,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
  },
  btnUpcomingText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#92400E',
  },

  btnCancelled: {
    width: '100%',
    height: 42,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 10,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
  },
  btnCancelledText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#DC2626',
  },

  btnClosed: {
    width: '100%',
    height: 42,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
  },
  btnClosedText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#64748B',
  },
});
