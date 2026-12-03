/**
 * PreferencesView — Dedicated App Preferences screen shared across Player Side and Club Side.
 *
 * Manages persisted user-scoped display settings:
 * - Time display format (12-Hour / 24-Hour)
 * - Date display format (YYYY-MM-DD / MM/DD/YYYY / DD/MM/YYYY)
 * - Language & Region (and read-only club operational timezone on Club Side)
 */

import React from 'react';
import {
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Calendar,
  CheckCircle2,
  Clock,
  Globe,
} from 'lucide-react-native';

import {
  AppHeader,
  AppText,
  Badge,
  Card,
  Screen,
} from '@/components';
import { useActiveClub } from '@/hooks';
import { usePreferencesStore, type DateFormat, type TimeFormat } from '@/store';
import { Colors, Radius, Shadows, Spacing, getBottomNavPadding } from '@/theme';

export interface PreferencesViewProps {
  mode: 'player' | 'club';
}

const CONTENT_MAX_WIDTH = 680;

const DATE_FORMATS: { key: DateFormat; label: string; example: string }[] = [
  { key: 'YYYY-MM-DD', label: 'ISO Standard (YYYY-MM-DD)', example: '2026-11-19' },
  { key: 'MM/DD/YYYY', label: 'US Format (MM/DD/YYYY)', example: '11/19/2026' },
  { key: 'DD/MM/YYYY', label: 'European Format (DD/MM/YYYY)', example: '19/11/2026' },
];

export function PreferencesView({ mode }: PreferencesViewProps) {
  const insets = useSafeAreaInsets();
  const isClub = mode === 'club';
  const { clubName, clubTimezone } = useActiveClub();
  const { dateFormat, timeFormat, setDateFormat, setTimeFormat } = usePreferencesStore();

  return (
    <Screen safeArea edges={['left', 'right']}>
      <AppHeader
        title="Preferences"
        showBack={true}
        showMenu={false}
        fallbackRoute={isClub ? '/club-portal/profile' : '/player/profile'}
      />

      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: getBottomNavPadding(insets.bottom) + 28 },
        ]}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.innerContainer}>
          {/* ─── 1. TIME DISPLAY FORMAT ─── */}
          <Card style={styles.card}>
            <View style={styles.cardHeaderGroup}>
              <View style={styles.cardIconBox}>
                <Clock size={18} color={Colors.brand.primary} strokeWidth={2} />
              </View>
              <View style={styles.cardTitleCol}>
                <AppText style={styles.cardTitle}>Time Display Format</AppText>
                <AppText style={styles.cardSubtitle}>
                  Choose how court hours and event schedules appear across your account
                </AppText>
              </View>
            </View>

            <View style={styles.divider} />

            <View style={styles.optionsRow}>
              {(
                [
                  { key: '12h', label: '12-Hour (e.g. 2:30 PM)' },
                  { key: '24h', label: '24-Hour (e.g. 14:30)' },
                ] as { key: TimeFormat; label: string }[]
              ).map((opt) => {
                const isSelected = timeFormat === opt.key;
                return (
                  <TouchableOpacity
                    key={opt.key}
                    style={[styles.optionPill, isSelected && styles.optionPillActive]}
                    onPress={() => setTimeFormat(opt.key)}
                    activeOpacity={0.75}
                    accessibilityRole="button"
                    accessibilityState={{ selected: isSelected }}
                  >
                    <AppText
                      style={[
                        styles.optionPillText,
                        isSelected && styles.optionPillTextActive,
                      ]}
                    >
                      {opt.label}
                    </AppText>
                    {isSelected ? (
                      <CheckCircle2 size={15} color={Colors.brand.primary} strokeWidth={2.1} />
                    ) : null}
                  </TouchableOpacity>
                );
              })}
            </View>
          </Card>

          {/* ─── 2. DATE DISPLAY FORMAT ─── */}
          <Card style={styles.card}>
            <View style={styles.cardHeaderGroup}>
              <View style={styles.cardIconBox}>
                <Calendar size={18} color={Colors.brand.primary} strokeWidth={2} />
              </View>
              <View style={styles.cardTitleCol}>
                <AppText style={styles.cardTitle}>Date Display Format</AppText>
                <AppText style={styles.cardSubtitle}>
                  Select how booking dates and competition calendars are shown
                </AppText>
              </View>
            </View>

            <View style={styles.divider} />

            <View style={styles.optionsColumn}>
              {DATE_FORMATS.map((item) => {
                const isSelected = dateFormat === item.key;
                return (
                  <TouchableOpacity
                    key={item.key}
                    style={[styles.formatCard, isSelected && styles.formatCardActive]}
                    onPress={() => setDateFormat(item.key)}
                    activeOpacity={0.75}
                    accessibilityRole="button"
                    accessibilityState={{ selected: isSelected }}
                  >
                    <View style={styles.formatCardLeft}>
                      <AppText
                        style={[
                          styles.formatCardLabel,
                          isSelected && styles.formatCardLabelActive,
                        ]}
                      >
                        {item.label}
                      </AppText>
                      <AppText style={styles.formatCardExample}>
                        Example: {item.example}
                      </AppText>
                    </View>
                    {isSelected ? (
                      <CheckCircle2 size={16} color={Colors.brand.primary} strokeWidth={2.1} />
                    ) : (
                      <View style={styles.formatRadioCircle} />
                    )}
                  </TouchableOpacity>
                );
              })}
            </View>
          </Card>

          {/* ─── 3. LANGUAGE & REGIONAL CONTEXT ─── */}
          <Card style={styles.card}>
            <View style={styles.cardHeaderGroup}>
              <View style={styles.cardIconBox}>
                <Globe size={18} color={Colors.brand.primary} strokeWidth={2} />
              </View>
              <View style={styles.cardTitleCol}>
                <AppText style={styles.cardTitle}>Language & Region</AppText>
                <AppText style={styles.cardSubtitle}>
                  {isClub
                    ? 'App interface language and read-only active facility timezone'
                    : 'Application interface localization'}
                </AppText>
              </View>
            </View>

            <View style={styles.divider} />

            <View style={styles.infoRow}>
              <View style={styles.infoTextCol}>
                <AppText style={styles.infoRowTitle}>Interface Language</AppText>
                <AppText style={styles.infoRowSub}>Currently supported language</AppText>
              </View>
              <Badge label="English (US)" variant="default" size="sm" noUppercase />
            </View>

            {isClub && clubName ? (
              <>
                <View style={styles.rowDivider} />
                <View style={styles.infoRow}>
                  <View style={styles.infoTextCol}>
                    <AppText style={styles.infoRowTitle}>Facility Timezone</AppText>
                    <AppText style={styles.infoRowSub}>
                      {clubName} · Managed in Club Details
                    </AppText>
                  </View>
                  <Badge
                    label={clubTimezone || 'America/Chicago'}
                    variant="info"
                    size="sm"
                    noUppercase
                  />
                </View>
              </>
            ) : null}
          </Card>
        </View>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  scrollContent: {
    paddingHorizontal: Spacing[4],
    paddingTop: Spacing[3.5],
  },
  innerContainer: {
    width: '100%',
    maxWidth: CONTENT_MAX_WIDTH,
    alignSelf: 'center',
    gap: 14,
  },
  card: {
    backgroundColor: Colors.surface.default,
    borderRadius: Radius.xl,
    padding: Spacing[4],
    borderWidth: 1,
    borderColor: Colors.surface.border,
    ...Shadows.sm,
  },
  cardHeaderGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  cardIconBox: {
    width: 36,
    height: 36,
    borderRadius: Radius.md,
    backgroundColor: Colors.brand.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  cardTitleCol: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  cardTitle: {
    fontSize: 15.5,
    fontWeight: '600',
    color: Colors.text.primary,
  },
  cardSubtitle: {
    fontSize: 12.5,
    fontWeight: '400',
    color: Colors.text.secondary,
    lineHeight: 17,
  },
  divider: {
    height: 1,
    backgroundColor: Colors.surface.borderLight,
    marginVertical: 12,
  },
  rowDivider: {
    height: 1,
    backgroundColor: Colors.surface.borderLight,
    marginVertical: 10,
  },
  optionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  optionPill: {
    flex: 1,
    minWidth: 136,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 11,
    borderRadius: Radius.lg,
    backgroundColor: Colors.background.primary,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    gap: 8,
  },
  optionPillActive: {
    backgroundColor: Colors.brand.primaryLight,
    borderColor: Colors.brand.primary,
  },
  optionPillText: {
    flex: 1,
    fontSize: 13,
    fontWeight: '500',
    color: Colors.text.primary,
  },
  optionPillTextActive: {
    color: Colors.brand.primaryDark,
    fontWeight: '600',
  },
  optionsColumn: {
    gap: 8,
  },
  formatCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 13,
    paddingVertical: 11,
    borderRadius: Radius.lg,
    backgroundColor: Colors.background.primary,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    gap: 10,
  },
  formatCardActive: {
    backgroundColor: Colors.brand.primaryLight,
    borderColor: Colors.brand.primary,
  },
  formatCardLeft: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  formatCardLabel: {
    fontSize: 13.5,
    fontWeight: '500',
    color: Colors.text.primary,
  },
  formatCardLabelActive: {
    color: Colors.brand.primaryDark,
    fontWeight: '600',
  },
  formatCardExample: {
    fontSize: 12,
    fontWeight: '400',
    color: Colors.text.secondary,
  },
  formatRadioCircle: {
    width: 17,
    height: 17,
    borderRadius: 8.5,
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
    flexShrink: 0,
  },
  infoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 10,
    paddingVertical: 4,
  },
  infoTextCol: {
    flex: 1,
    minWidth: 150,
    gap: 2,
  },
  infoRowTitle: {
    fontSize: 13.5,
    fontWeight: '500',
    color: Colors.text.primary,
  },
  infoRowSub: {
    fontSize: 12,
    fontWeight: '400',
    color: Colors.text.secondary,
  },
});
