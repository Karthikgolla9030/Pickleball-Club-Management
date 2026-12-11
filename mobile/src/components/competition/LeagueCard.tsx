/**
 * Aught2 Pickleball — LeagueCard Component
 *
 * Exact visual match to Screen 1 of reference mockup:
 * - Rounded white card with subtle border & soft shadow
 * - Sports thumbnail on the left (104x104, rounded corners)
 * - Status pill with icon/dot on the right + chevron
 * - League title (bold text, natural wrap)
 * - Subtitle: {weeks} Weeks • {teams} Teams • {format}
 * - Contextual bottom row:
 *   - For Live: "Week X of Y", "N of Total matches", "%", teal progress bar
 *   - For Upcoming: "Starts Mon, 5 Oct 2026"
 *   - For Open Registration: "Registration closes 15 Sep 2026"
 *   - For Registration Closed: "Registration closed 1 Aug 2026"
 *   - For Completed: "Completed on {date}"
 * - Contextual primary action (Register / Show Details / View Live League / View Results)
 */

import React from 'react';
import {
  Image,
  ImageSourcePropType,
  StyleSheet,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import {
  Award,
  Building2,
  CheckCircle2,
  ChevronRight,
  Clock,
  Lock,
  MoreVertical,
  Trophy,
  UserPlus,
  Users,
} from 'lucide-react-native';

import { AppText } from '@/components/AppText';
import { Colors, Radius, Shadows, Spacing } from '@/theme';
import type { ClubBranding, LeagueStatus, LeagueSummary } from '@/types';
import { formatDate } from '@/utils/formatters';
import { getLeagueLifecycle } from '@/utils/competitionLifecycle';
import { resolveMediaUrl } from '@/utils';
import { resolveLeagueBanner, BUILTIN_FALLBACKS } from '@/utils/imageResolution';
import { useClubBranding, usePlatformBanners } from '@/hooks';

export interface LeagueCardProps {
  league: LeagueSummary;
  onPress: () => void;
  onRegisterPress?: () => void;
  onViewRegistrationPress?: () => void;
  onClubPress?: (clubId: string) => void;
  imageIndex?: number;
  clubCoverUrl?: string | null;
  clubBranding?: ClubBranding | null;
  onOptionsPress?: () => void;
  onManagePress?: () => void;
  actionLabel?: string;
  variant?: 'player' | 'club';
}

interface StatusConfig {
  label: string;
  bg: string;
  text: string;
  dotColor?: string;
  icon?: 'dot' | 'clock' | 'users' | 'lock' | 'check';
}

export function getAuthoritativeStatusConfig(
  status: LeagueStatus | string,
  regStatus?: string | null,
  competitionStatus?: string | null
): StatusConfig {
  const normComp = String(competitionStatus || '').toLowerCase();
  const norm = String(status || '').toLowerCase();
  const normReg = String(regStatus || '').toLowerCase();

  if (normComp === 'cancelled' || norm === 'cancelled') {
    return {
      label: 'Cancelled',
      bg: '#FEE2E2',
      text: '#B91C1C',
      icon: 'lock',
    };
  }

  if (normComp === 'completed' || norm === 'completed') {
    return {
      label: 'Completed',
      bg: '#F1F5F9',
      text: '#475569',
      icon: 'check',
    };
  }

  if (norm === 'playoffs') {
    return {
      label: 'Playoffs',
      bg: '#F3E8FF',
      text: '#7E22CE',
      dotColor: '#9333EA',
      icon: 'dot',
    };
  }

  if (normComp === 'in_progress' || norm === 'in_progress' || norm === 'live') {
    return {
      label: 'In Progress',
      bg: '#DCFCE7',
      text: '#15803D',
      dotColor: '#16A34A',
      icon: 'dot',
    };
  }

  if (normComp === 'not_conducted' || norm === 'not_conducted') {
    return {
      label: 'Not Conducted',
      bg: '#F1F5F9',
      text: '#475569',
      icon: 'lock',
    };
  }

  if (normComp === 'results_pending' || norm === 'results_pending') {
    return {
      label: 'Results Pending',
      bg: '#FEF3C7',
      text: '#B45309',
      icon: 'clock',
    };
  }

  if (normComp === 'postponed') {
    return {
      label: 'Postponed',
      bg: '#FEF3C7',
      text: '#B45309',
      icon: 'clock',
    };
  }

  if (normReg === 'full') {
    return {
      label: 'Full',
      bg: '#FEF3C7',
      text: '#B45309',
      icon: 'lock',
    };
  }

  if (normReg === 'not_open') {
    return {
      label: 'Not Open',
      bg: '#E0F2FE',
      text: '#0284C7',
      icon: 'clock',
    };
  }

  if (normReg === 'open' || norm === 'registration_open') {
    return {
      label: 'Open Registration',
      bg: '#DCFCE7',
      text: '#15803D',
      icon: 'users',
    };
  }

  if (normReg === 'closed' || norm === 'registration_closed') {
    return {
      label: 'Registration Closed',
      bg: '#F1F5F9',
      text: '#475569',
      icon: 'lock',
    };
  }

  if (norm === 'upcoming' || norm === 'draft' || norm === 'scheduled') {
    return {
      label: 'Upcoming',
      bg: '#E0F2FE',
      text: '#0284C7',
      icon: 'clock',
    };
  }

  return {
    label: norm
      .replace(/_/g, ' ')
      .replace(/\b\w/g, (c) => c.toUpperCase()),
    bg: '#F1F5F9',
    text: '#475569',
    icon: 'dot',
  };
}

export function LeagueCard({
  league,
  onPress,
  onRegisterPress,
  onViewRegistrationPress,
  onClubPress,
  imageIndex = 0,
  clubCoverUrl,
  clubBranding,
  onOptionsPress,
  onManagePress,
  actionLabel,
  variant,
}: LeagueCardProps) {
  const { width: viewportWidth } = useWindowDimensions();
  const isCompact = viewportWidth < 360;
  const isPlayerLayout = variant === 'player' || (!onOptionsPress && variant !== 'club');

  const totalWeeks = league.total_weeks || league.number_of_weeks || 12;
  const currentWeek = league.current_week || 1;
  const teamCount = league.current_teams_count ?? league.teams_count ?? 0;
  const maxTeams = league.max_teams || 12;
  const formatLabel = (league.team_size ?? 2) === 1 ? 'Singles' : (league.category || 'Doubles');

  const lc = getLeagueLifecycle(league);
  const statusConfig = getAuthoritativeStatusConfig(
    league.status,
    lc.registrationStatus,
    lc.competitionStatus
  );
  const isLive = lc.isLive;
  const isCompleted = lc.isCompleted;
  const isNotConducted = lc.isNotConducted;
  const isResultsPending = lc.isResultsPending;
  const isOpenReg = lc.isRegOpen;
  const isClosedReg = lc.isRegClosed;
  const isUpcoming = lc.isUpcoming || lc.isPostponed || lc.isDraft;
  const isRegistered = Boolean(league.is_registered);
  const canViewResults = lc.canViewResults;

  // Match counts for progress bar
  const totalMatches = league.total_matches_count || (maxTeams * (maxTeams - 1) / 2) || 66;
  const completedMatches = league.completed_matches_count || 0;
  const progressPct = totalMatches > 0 ? Math.min(100, Math.round((completedMatches / totalMatches) * 100)) : 0;

  const { branding: fetchedClubBranding } = useClubBranding(clubBranding ? null : league.club_id);
  const { banners: platformBanners } = usePlatformBanners();
  const activeClubBranding = clubBranding || fetchedClubBranding;
  const resolvedCustomOrDefault = resolveLeagueBanner(
    league,
    activeClubBranding,
    platformBanners,
    { allowBuiltinFallback: false }
  );
  const playerFallbackImg = BUILTIN_FALLBACKS.event ?? BUILTIN_FALLBACKS.league;
  const fallbackImg = isPlayerLayout ? playerFallbackImg : BUILTIN_FALLBACKS.league;
  const imgSource = resolvedCustomOrDefault ?? fallbackImg;
  const [currentImg, setCurrentImg] = React.useState<ImageSourcePropType | null>(() => imgSource);

  React.useEffect(() => {
    setCurrentImg(imgSource);
  }, [imgSource]);

  const formatCardDate = (dateStr?: string | null): string => {
    if (!dateStr) return '';
    try {
      const d = new Date(dateStr);
      const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
      const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      return `${days[d.getDay()]}, ${d.getDate()} ${months[d.getMonth()]} ${d.getFullYear()}`;
    } catch {
      return dateStr;
    }
  };

  const formatShortDate = (dateStr?: string | null): string => {
    if (!dateStr) return '';
    try {
      const d = new Date(dateStr);
      const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      return `${d.getDate()} ${months[d.getMonth()]} ${d.getFullYear()}`;
    } catch {
      return dateStr;
    }
  };

  const hasPrimaryAction =
    Boolean(onOptionsPress) || isLive || isRegistered || isOpenReg || canViewResults;

  return (
    <TouchableOpacity
      style={[styles.cardContainer, isCompact && styles.cardContainerCompact]}
      onPress={onPress}
      activeOpacity={0.92}
      accessibilityRole="button"
      accessibilityLabel={`League: ${league.name}`}
    >
      {/* Upper Area: Left rectangular thumbnail + Right info column */}
      <View style={[styles.upperRow, isCompact && styles.upperRowCompact]}>
        {/* Left Column: League Image / Thumbnail */}
        <View style={[styles.imageWrapper, isCompact && styles.imageWrapperCompact]}>
          {currentImg ? (
            <Image
              source={currentImg}
              style={styles.thumbnail}
              resizeMode="cover"
              onError={() => setCurrentImg(fallbackImg)}
            />
          ) : (
            <View style={styles.thumbnailFallback}>
              <Award size={24} color="#18794E" strokeWidth={1.8} />
            </View>
          )}
        </View>

        {/* Right Column: Category + Status, Title, Club, Metadata */}
        <View style={styles.rightCol}>
          {/* Top Row: League category badge left + Status badge right */}
          <View style={[styles.topRow, isCompact && styles.topRowCompact]}>
            {isPlayerLayout ? (
              <View style={[styles.categoryBadge, isCompact && styles.categoryBadgeCompact]}>
                <Trophy
                  size={isCompact ? 10 : 11}
                  color="#6D28D9"
                  strokeWidth={2.1}
                  style={[styles.badgeIcon, isCompact && styles.badgeIconCompact]}
                />
                <AppText
                  style={[styles.categoryBadgeText, isCompact && styles.categoryBadgeTextCompact]}
                  numberOfLines={1}
                >
                  League
                </AppText>
              </View>
            ) : null}

            <View style={styles.topRightGroup}>
              <View
                style={[
                  styles.statusBadge,
                  isCompact && styles.statusBadgeCompact,
                  { backgroundColor: statusConfig.bg },
                ]}
              >
                {!isPlayerLayout && statusConfig.icon === 'dot' && (
                  <View
                    style={[
                      styles.statusDot,
                      { backgroundColor: statusConfig.dotColor || statusConfig.text },
                    ]}
                  />
                )}
                {!isPlayerLayout && statusConfig.icon === 'clock' && (
                  <Clock size={11} color={statusConfig.text} style={styles.badgeIcon} />
                )}
                {!isPlayerLayout && statusConfig.icon === 'users' && (
                  <Users size={11} color={statusConfig.text} style={styles.badgeIcon} />
                )}
                {!isPlayerLayout && statusConfig.icon === 'lock' && (
                  <Lock size={11} color={statusConfig.text} style={styles.badgeIcon} />
                )}
                {!isPlayerLayout && statusConfig.icon === 'check' && (
                  <CheckCircle2 size={11} color={statusConfig.text} style={styles.badgeIcon} />
                )}
                <AppText
                  style={[
                    styles.statusText,
                    isCompact && styles.statusTextCompact,
                    { color: statusConfig.text },
                  ]}
                  numberOfLines={1}
                  ellipsizeMode="tail"
                >
                  {statusConfig.label}
                </AppText>
              </View>

              {onOptionsPress ? (
                <TouchableOpacity
                  onPress={(e) => {
                    e.stopPropagation?.();
                    onOptionsPress();
                  }}
                  hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                  style={styles.optionsButton}
                  accessibilityLabel="League options"
                  accessibilityRole="button"
                >
                  <MoreVertical size={18} color="#64748B" strokeWidth={2.2} />
                </TouchableOpacity>
              ) : null}
            </View>
          </View>

          {/* Title */}
          <AppText style={styles.leagueName}>
            {league.name}
          </AppText>

          {/* Club Information */}
          {league.club_name ? (
            <TouchableOpacity
              onPress={(e) => {
                if (onClubPress) {
                  e.stopPropagation?.();
                  onClubPress(league.club_id);
                }
              }}
              disabled={!onClubPress}
              hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
              activeOpacity={0.75}
              style={styles.clubNameWrapper}
              accessibilityLabel={`Hosted by ${league.club_name}`}
              accessibilityRole={onClubPress ? 'button' : undefined}
            >
              <Building2 size={13} color="#475569" strokeWidth={1.9} style={styles.clubIcon} />
              <AppText style={styles.clubNameText}>
                {league.club_name}
              </AppText>
            </TouchableOpacity>
          ) : null}

          {/* League Metadata: Number of teams | Singles/Doubles format */}
          {isPlayerLayout ? (
            <View style={styles.metaRow}>
              <View style={styles.metaItem}>
                <Users size={13} color="#64748B" strokeWidth={1.9} style={styles.metaIcon} />
                <AppText style={styles.metaItemText} numberOfLines={1}>
                  {`${maxTeams || teamCount} Teams`}
                </AppText>
              </View>
              <View style={styles.metaDivider} />
              <View style={styles.metaItem}>
                <UserPlus size={13} color="#64748B" strokeWidth={1.9} style={styles.metaIcon} />
                <AppText style={styles.metaItemText} numberOfLines={1}>
                  {formatLabel}
                </AppText>
              </View>
            </View>
          ) : (
            <AppText style={styles.subtitleText}>
              {`${totalWeeks} Weeks  •  ${maxTeams || teamCount} Teams  •  ${formatLabel}`}
            </AppText>
          )}

          {/* Live progress bar (only when live / playoffs) */}
          {isLive ? (
            <View style={styles.liveProgressContainer}>
              <View style={styles.progressLabelRow}>
                <AppText style={styles.progressWeekText}>
                  Week {currentWeek} of {totalWeeks}
                </AppText>
                <AppText style={styles.progressMatchesText}>
                  {completedMatches} of {totalMatches} matches{'   '}
                  <AppText style={styles.progressPctText}>{progressPct}%</AppText>
                </AppText>
              </View>
              <View style={styles.progressBarTrack}>
                <View style={[styles.progressBarFill, { width: `${Math.max(4, progressPct)}%` }]} />
              </View>
            </View>
          ) : !isPlayerLayout && isUpcoming ? (
            <View style={styles.dateRow}>
              <AppText style={styles.dateText}>
                Starts {formatCardDate(league.start_date) || 'Coming Soon'}
              </AppText>
            </View>
          ) : !isPlayerLayout && isOpenReg && league.registration_close_at ? (
            <View style={styles.dateRow}>
              <AppText style={styles.dateText}>
                Registration closes {formatShortDate(league.registration_close_at)}
              </AppText>
            </View>
          ) : !isPlayerLayout && isClosedReg && league.registration_close_at ? (
            <View style={styles.dateRow}>
              <AppText style={styles.dateText}>
                Registration closed {formatShortDate(league.registration_close_at)}
              </AppText>
            </View>
          ) : !isPlayerLayout && isCompleted ? (
            <View style={styles.dateRow}>
              <AppText style={styles.dateText}>
                Completed {formatShortDate(league.end_date || league.updated_at)}
              </AppText>
            </View>
          ) : null}
        </View>
      </View>

      {/* Bottom Action Area */}
      <View style={styles.bottomRow}>
        <View style={styles.actionSlot}>
          {onOptionsPress ? (
            <TouchableOpacity
              style={styles.manageButton}
              onPress={onManagePress || onPress}
              activeOpacity={0.8}
              hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
            >
              <AppText style={styles.manageButtonText} numberOfLines={1}>
                {actionLabel || (isLive ? 'Manage Live League' : canViewResults ? 'View Results' : 'Manage League')}
              </AppText>
            </TouchableOpacity>
          ) : isLive ? (
            <TouchableOpacity
              style={styles.liveButton}
              onPress={onPress}
              activeOpacity={0.8}
              hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
            >
              <AppText style={styles.liveButtonText} numberOfLines={1}>
                View Live League
              </AppText>
            </TouchableOpacity>
          ) : isRegistered ? (
            <TouchableOpacity
              style={styles.registeredButton}
              onPress={onViewRegistrationPress || onPress}
              activeOpacity={0.8}
              hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
            >
              <CheckCircle2 size={14} color="#0D5C46" style={styles.actionIcon} />
              <AppText style={styles.registeredButtonText} numberOfLines={1}>
                View Registration Details
              </AppText>
            </TouchableOpacity>
          ) : isOpenReg ? (
            <TouchableOpacity
              style={styles.registerButton}
              onPress={onRegisterPress || onPress}
              activeOpacity={0.8}
              hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
            >
              <AppText style={styles.registerButtonText} numberOfLines={1}>
                Register
              </AppText>
            </TouchableOpacity>
          ) : canViewResults ? (
            <TouchableOpacity
              style={styles.resultsButton}
              onPress={onPress}
              activeOpacity={0.8}
              hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
            >
              <AppText style={styles.resultsButtonText} numberOfLines={1}>
                View Results
              </AppText>
            </TouchableOpacity>
          ) : !hasPrimaryAction ? (
            <AppText style={styles.viewDetailsLabel} numberOfLines={1}>
              View League Details
            </AppText>
          ) : null}
        </View>

        <View style={styles.chevronIndicator}>
          <ChevronRight size={18} color="#64748B" strokeWidth={2} />
        </View>
      </View>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  cardContainer: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#E6EFE9',
    padding: 16,
    marginBottom: 14,
    ...Shadows.sm,
  },
  cardContainerCompact: {
    padding: 12,
  },
  upperRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 14,
  },
  upperRowCompact: {
    gap: 10,
  },
  imageWrapper: {
    width: 84,
    height: 98,
    borderRadius: 14,
    overflow: 'hidden',
    backgroundColor: '#F1F5F9',
    flexShrink: 0,
  },
  imageWrapperCompact: {
    width: 64,
    height: 76,
    borderRadius: 12,
  },
  thumbnail: {
    width: '100%',
    height: '100%',
  },
  thumbnailFallback: {
    width: '100%',
    height: '100%',
    backgroundColor: '#E8F5EE',
    alignItems: 'center',
    justifyContent: 'center',
  },
  rightCol: {
    flex: 1,
    minWidth: 0,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 6,
  },
  topRowCompact: {
    gap: 4,
  },
  categoryBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#EDE9FE',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: Radius.full,
    flexShrink: 0,
  },
  categoryBadgeCompact: {
    paddingHorizontal: 6,
    paddingVertical: 2.5,
  },
  categoryBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#5B21B6',
    lineHeight: 14,
  },
  categoryBadgeTextCompact: {
    fontSize: 10.5,
    lineHeight: 13,
  },
  topRightGroup: {
    flexShrink: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 6,
  },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: Radius.full,
    gap: 4,
    flexShrink: 1,
    maxWidth: '100%',
  },
  statusBadgeCompact: {
    paddingHorizontal: 7,
    paddingVertical: 2.5,
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    flexShrink: 0,
  },
  badgeIcon: {
    marginRight: 3.5,
    flexShrink: 0,
  },
  badgeIconCompact: {
    marginRight: 2.5,
  },
  statusText: {
    fontSize: 11,
    fontWeight: '700',
    lineHeight: 14,
    flexShrink: 1,
  },
  statusTextCompact: {
    fontSize: 10.5,
    lineHeight: 13,
  },
  leagueName: {
    fontSize: 16,
    fontWeight: '700',
    color: '#0F2922',
    lineHeight: 21,
    letterSpacing: -0.2,
  },
  clubNameWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 5,
    alignSelf: 'flex-start',
    maxWidth: '100%',
    minWidth: 0,
    gap: 5,
  },
  clubIcon: {
    flexShrink: 0,
  },
  clubNameText: {
    fontSize: 13,
    color: '#334155',
    fontWeight: '500',
    lineHeight: 18,
    flexShrink: 1,
    minWidth: 0,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 7,
  },
  metaItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4.5,
  },
  metaIcon: {
    flexShrink: 0,
  },
  metaItemText: {
    fontSize: 12.5,
    color: '#475569',
    fontWeight: '500',
    lineHeight: 17,
  },
  metaDivider: {
    width: 1,
    height: 12,
    backgroundColor: '#CBD5E1',
  },
  subtitleText: {
    fontSize: 13,
    color: '#475569',
    fontWeight: '500',
    lineHeight: 18,
    marginTop: 6,
  },
  liveProgressContainer: {
    marginTop: 8,
  },
  progressLabelRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 6,
    marginBottom: 4,
  },
  progressWeekText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#0F172A',
    lineHeight: 16,
  },
  progressMatchesText: {
    fontSize: 11,
    color: '#64748B',
    fontWeight: '500',
    lineHeight: 16,
  },
  progressPctText: {
    fontWeight: '800',
    color: '#0D9488',
  },
  progressBarTrack: {
    height: 5,
    backgroundColor: '#E2E8F0',
    borderRadius: 3,
    overflow: 'hidden',
  },
  progressBarFill: {
    height: '100%',
    backgroundColor: '#0D9488',
    borderRadius: 3,
  },
  dateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginTop: 6,
  },
  dateText: {
    fontSize: 12,
    color: '#64748B',
    fontWeight: '500',
    lineHeight: 16,
    flexShrink: 1,
    minWidth: 0,
  },
  bottomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    marginTop: 14,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#EEF2F0',
  },
  actionSlot: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
  },
  actionIcon: {
    flexShrink: 0,
  },
  chevronIndicator: {
    flexShrink: 0,
    paddingLeft: 4,
  },
  registerButton: {
    backgroundColor: '#065F46',
    paddingHorizontal: 16,
    paddingVertical: 7.5,
    borderRadius: Radius.full,
    maxWidth: '100%',
  },
  registerButtonText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#FFFFFF',
    lineHeight: 17,
  },
  registeredButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#C6F6D5',
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: Radius.full,
    maxWidth: '100%',
  },
  registeredButtonText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#0F3D2E',
    lineHeight: 17,
    flexShrink: 1,
  },
  liveButton: {
    backgroundColor: '#0D9488',
    paddingHorizontal: 14,
    paddingVertical: 7.5,
    borderRadius: Radius.full,
    maxWidth: '100%',
  },
  liveButtonText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#FFFFFF',
    lineHeight: 17,
  },
  resultsButton: {
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: Radius.full,
    maxWidth: '100%',
  },
  resultsButtonText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#334155',
    lineHeight: 17,
  },
  viewDetailsLabel: {
    fontSize: 12.5,
    fontWeight: '600',
    color: '#475569',
    lineHeight: 17,
  },
  optionsButton: {
    padding: 4,
    borderRadius: 8,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  manageButton: {
    backgroundColor: '#064E3B',
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: Radius.md,
    maxWidth: '100%',
  },
  manageButtonText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#FFFFFF',
    lineHeight: 17,
  },
});
