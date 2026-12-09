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
  View,
} from 'react-native';
import {
  Building2,
  Calendar,
  CheckCircle2,
  ChevronRight,
  Clock,
  Lock,
  MoreVertical,
  Trophy,
  Users,
  Award,
} from 'lucide-react-native';

import { AppText } from '@/components/AppText';
import { Colors, Radius, Shadows, Spacing } from '@/theme';
import type { ClubBranding, LeagueStatus, LeagueSummary } from '@/types';
import { formatDate } from '@/utils/formatters';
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
  regStatus?: string | null
): StatusConfig {
  const norm = String(status || '').toLowerCase();
  const normReg = String(regStatus || '').toLowerCase();

  if (norm === 'in_progress' || norm === 'live') {
    return {
      label: 'LIVE / IN PROGRESS',
      bg: '#DCFCE7',
      text: '#15803D',
      dotColor: '#16A34A',
      icon: 'dot',
    };
  }

  if (norm === 'playoffs') {
    return {
      label: 'PLAYOFFS',
      bg: '#F3E8FF',
      text: '#7E22CE',
      dotColor: '#9333EA',
      icon: 'dot',
    };
  }

  if (norm === 'completed') {
    return {
      label: 'COMPLETED',
      bg: '#F1F5F9',
      text: '#475569',
      icon: 'check',
    };
  }

  if (norm === 'registration_open' || (norm === 'draft' && normReg === 'open') || normReg === 'open') {
    return {
      label: 'OPEN REGISTRATION',
      bg: '#FEF3C7',
      text: '#B45309',
      icon: 'users',
    };
  }

  if (norm === 'registration_closed' || normReg === 'closed') {
    return {
      label: 'REGISTRATION CLOSED',
      bg: '#F1F5F9',
      text: '#64748B',
      icon: 'lock',
    };
  }

  if (norm === 'upcoming' || norm === 'draft' || norm === 'scheduled') {
    return {
      label: 'UPCOMING',
      bg: '#E0F2FE',
      text: '#0284C7',
      icon: 'clock',
    };
  }

  return {
    label: norm.replace(/_/g, ' ').toUpperCase(),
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
}: LeagueCardProps) {
  const totalWeeks = league.total_weeks || league.number_of_weeks || 12;
  const currentWeek = league.current_week || 1;
  const teamCount = league.current_teams_count ?? league.teams_count ?? 0;
  const maxTeams = league.max_teams || 12;
  const formatLabel = (league.team_size ?? 2) === 1 ? 'Singles' : (league.category || 'Doubles');

  const statusConfig = getAuthoritativeStatusConfig(league.status, league.registration_status);
  const isLive = league.status === 'in_progress';
  const isCompleted = league.status === 'completed';
  const isOpenReg = league.status === 'registration_open' || league.registration_status === 'open';
  const isClosedReg = league.status === 'registration_closed' || league.registration_status === 'closed';
  const isUpcoming = league.status === 'draft' && !isOpenReg;
  const isRegistered = Boolean(league.is_registered);

  // Match counts for progress bar
  const totalMatches = league.total_matches_count || (maxTeams * (maxTeams - 1) / 2) || 66;
  const completedMatches = league.completed_matches_count || 0;
  const progressPct = totalMatches > 0 ? Math.min(100, Math.round((completedMatches / totalMatches) * 100)) : 0;

  const { branding: fetchedClubBranding } = useClubBranding(clubBranding ? null : league.club_id);
  const { banners: platformBanners } = usePlatformBanners();
  const activeClubBranding = clubBranding || fetchedClubBranding;
  const imgSource = resolveLeagueBanner(league, activeClubBranding, platformBanners);
  const [currentImg, setCurrentImg] = React.useState<ImageSourcePropType | null>(() => imgSource ?? BUILTIN_FALLBACKS.league);

  React.useEffect(() => {
    setCurrentImg(imgSource ?? BUILTIN_FALLBACKS.league);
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
    Boolean(onOptionsPress) || isLive || isRegistered || isOpenReg || isCompleted;

  return (
    <TouchableOpacity
      style={styles.cardContainer}
      onPress={onPress}
      activeOpacity={0.92}
      accessibilityRole="button"
      accessibilityLabel={`League: ${league.name}`}
    >
      {/* Top Row: Thumbnail on left, Status Badge (and optional club options) on right */}
      <View style={styles.topRow}>
        <View style={styles.imageWrapper}>
          {currentImg ? (
            <Image
              source={currentImg}
              style={styles.thumbnail}
              resizeMode="cover"
              onError={() => setCurrentImg(BUILTIN_FALLBACKS.league)}
            />
          ) : (
            <View style={styles.thumbnailFallback}>
              <Award size={22} color="#18794E" strokeWidth={1.8} />
            </View>
          )}
        </View>

        <View style={styles.topRightGroup}>
          <View style={[styles.statusBadge, { backgroundColor: statusConfig.bg }]}>
            {statusConfig.icon === 'dot' && (
              <View
                style={[
                  styles.statusDot,
                  { backgroundColor: statusConfig.dotColor || statusConfig.text },
                ]}
              />
            )}
            {statusConfig.icon === 'clock' && (
              <Clock size={11} color={statusConfig.text} style={styles.badgeIcon} />
            )}
            {statusConfig.icon === 'users' && (
              <Users size={11} color={statusConfig.text} style={styles.badgeIcon} />
            )}
            {statusConfig.icon === 'lock' && (
              <Lock size={11} color={statusConfig.text} style={styles.badgeIcon} />
            )}
            {statusConfig.icon === 'check' && (
              <CheckCircle2 size={11} color={statusConfig.text} style={styles.badgeIcon} />
            )}
            <AppText
              style={[styles.statusText, { color: statusConfig.text }]}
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

      {/* Main Information: Title, Club Name, Metadata & Contextual Schedule */}
      <View style={styles.mainInfoBlock}>
        <AppText style={styles.leagueName}>
          {league.name}
        </AppText>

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
            <Building2 size={13} color="#065F46" strokeWidth={2.1} style={styles.clubIcon} />
            <AppText style={styles.clubNameText}>
              {league.club_name}
            </AppText>
          </TouchableOpacity>
        ) : null}

        <AppText style={styles.subtitleText}>
          {`${totalWeeks} Weeks  •  ${maxTeams || teamCount} Teams  •  ${formatLabel}`}
        </AppText>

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
        ) : isUpcoming ? (
          <View style={styles.dateRow}>
            <Calendar size={12} color="#64748B" strokeWidth={2} style={styles.dateIcon} />
            <AppText style={styles.dateText}>
              Starts {formatCardDate(league.start_date) || 'Coming Soon'}
            </AppText>
          </View>
        ) : isOpenReg && league.registration_close_at ? (
          <View style={styles.dateRow}>
            <Calendar size={12} color="#64748B" strokeWidth={2} style={styles.dateIcon} />
            <AppText style={styles.dateText}>
              Registration closes {formatShortDate(league.registration_close_at)}
            </AppText>
          </View>
        ) : isClosedReg && league.registration_close_at ? (
          <View style={styles.dateRow}>
            <Calendar size={12} color="#64748B" strokeWidth={2} style={styles.dateIcon} />
            <AppText style={styles.dateText}>
              Registration closed {formatShortDate(league.registration_close_at)}
            </AppText>
          </View>
        ) : isCompleted ? (
          <View style={styles.dateRow}>
            <Calendar size={12} color="#64748B" strokeWidth={2} style={styles.dateIcon} />
            <AppText style={styles.dateText}>
              Completed {formatShortDate(league.end_date || league.updated_at)}
            </AppText>
          </View>
        ) : null}
      </View>

      {/* Bottom Area: Contextual Action + Subtle Navigation Indicator */}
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
                {actionLabel || (isLive ? 'Manage Live League' : isCompleted ? 'View Results' : 'Manage League')}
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
              <CheckCircle2 size={14} color="#065F46" style={styles.actionIcon} />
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
          ) : isCompleted ? (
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
          <ChevronRight size={18} color="#94A3B8" strokeWidth={2} />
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
    borderColor: '#E8EFEA',
    padding: 16,
    marginBottom: 14,
    ...Shadows.sm,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  imageWrapper: {
    width: 56,
    height: 56,
    borderRadius: 12,
    overflow: 'hidden',
    backgroundColor: '#F1F5F9',
    flexShrink: 0,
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
  topRightGroup: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 8,
  },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: Radius.full,
    gap: 4.5,
    flexShrink: 1,
    maxWidth: '100%',
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    flexShrink: 0,
  },
  badgeIcon: {
    flexShrink: 0,
  },
  statusText: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.35,
    lineHeight: 14,
    flexShrink: 1,
  },
  mainInfoBlock: {
    marginTop: 12,
    minWidth: 0,
  },
  leagueName: {
    fontSize: 16.5,
    fontWeight: '700',
    color: '#0F172A',
    lineHeight: 22,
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
    color: '#065F46',
    fontWeight: '600',
    lineHeight: 18,
    flexShrink: 1,
    minWidth: 0,
  },
  subtitleText: {
    fontSize: 13,
    color: '#475569',
    fontWeight: '500',
    lineHeight: 18,
    marginTop: 6,
  },
  liveProgressContainer: {
    marginTop: 10,
  },
  progressLabelRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 6,
    marginBottom: 5,
  },
  progressWeekText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#0F172A',
    lineHeight: 16,
  },
  progressMatchesText: {
    fontSize: 11.5,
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
  dateIcon: {
    flexShrink: 0,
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
    paddingVertical: 7,
    borderRadius: Radius.md,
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
    borderColor: '#A7F3D0',
    paddingHorizontal: 12,
    paddingVertical: 6.5,
    borderRadius: Radius.full,
    maxWidth: '100%',
  },
  registeredButtonText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#065F46',
    lineHeight: 17,
    flexShrink: 1,
  },
  liveButton: {
    backgroundColor: '#0D9488',
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: Radius.md,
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
    paddingVertical: 6.5,
    borderRadius: Radius.md,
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
