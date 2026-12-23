/**
 * Player Portal — Dedicated Playing Details Screen (/player/playing-details)
 *
 * Displays all existing playing attributes (Skill Rating / DUPR, Play Style,
 * Preferred Format, Dominant Hand) with Edit Playing Details workflow,
 * full numerical rating validation, backend synchronization, and unsaved-changes check.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Edit3, Trophy } from 'lucide-react-native';

import {
  AppHeader,
  AppText,
  Badge,
  Button,
  Card,
  FormLabel,
  LoadingState,
  Screen,
} from '@/components';
import { usePlayerProfile } from '@/hooks';
import { Colors, Radius, Shadows, Spacing, getBottomNavPadding } from '@/theme';
import {
  DOMINANT_HAND_OPTIONS,
  formatSkillRatingValue,
  isPlayingDetailsSaved,
  PLAY_STYLE_OPTIONS,
  PLAYER_SKILL_RATING_OPTIONS,
  PREFERRED_FORMAT_OPTIONS,
  resolvePlayingDetailsFromProfile,
} from '@/utils/playerProfile';

function confirmDiscardUnsaved(onConfirm: () => void) {
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    if (
      window.confirm(
        'You have unsaved playing detail changes. Discard changes and go back?'
      )
    ) {
      onConfirm();
    }
    return;
  }
  Alert.alert(
    'Unsaved Changes',
    'You have unsaved playing detail changes. Discard them?',
    [
      { text: 'Keep Editing', style: 'cancel' },
      { text: 'Discard', style: 'destructive', onPress: onConfirm },
    ]
  );
}

export default function PlayerPlayingDetailsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const {
    profile,
    isLoading: isProfileLoading,
    refetch: refetchProfile,
    updateProfile,
    isUpdatingProfile,
  } = usePlayerProfile();

  const [refreshing, setRefreshing] = useState(false);
  const hasSavedPlaying = useMemo(
    () => isPlayingDetailsSaved(profile),
    [profile]
  );
  const resolvedPlaying = useMemo(
    () => resolvePlayingDetailsFromProfile(profile),
    [profile]
  );
  const [isEditingPlaying, setIsEditingPlaying] = useState(false);

  const [editSkillLevel, setEditSkillLevel] = useState('');
  const [editPlayStyle, setEditPlayStyle] = useState('');
  const [editPreferredFormat, setEditPreferredFormat] = useState('');
  const [editDominantHand, setEditDominantHand] = useState('');
  const [playingErrors, setPlayingErrors] = useState<Record<string, string>>({});
  const [playingSubmitError, setPlayingSubmitError] = useState<string | null>(null);

  const syncPlayingDraftFromBackend = useCallback(() => {
    setEditSkillLevel(formatSkillRatingValue(resolvedPlaying.skillRating));
    setEditPlayStyle(resolvedPlaying.playStyle || '');
    setEditPreferredFormat(resolvedPlaying.preferredFormat || '');
    setEditDominantHand(resolvedPlaying.dominantHand || '');
    setPlayingErrors({});
    setPlayingSubmitError(null);
  }, [resolvedPlaying]);

  useEffect(() => {
    if (!isEditingPlaying) {
      syncPlayingDraftFromBackend();
    }
  }, [resolvedPlaying, isEditingPlaying, syncPlayingDraftFromBackend]);

  const playingFormVisible = !hasSavedPlaying || isEditingPlaying;

  const isDirty = useMemo(() => {
    if (!playingFormVisible) return false;
    return (
      editSkillLevel !== formatSkillRatingValue(resolvedPlaying.skillRating) ||
      editPlayStyle !== (resolvedPlaying.playStyle || '') ||
      editPreferredFormat !== (resolvedPlaying.preferredFormat || '') ||
      editDominantHand !== (resolvedPlaying.dominantHand || '')
    );
  }, [
    playingFormVisible,
    editSkillLevel,
    editPlayStyle,
    editPreferredFormat,
    editDominantHand,
    resolvedPlaying,
  ]);

  const handleBackNavigation = () => {
    const goBackToProfile = () => {
      if (router.canGoBack()) {
        router.back();
      } else {
        router.replace('/player/profile' as any);
      }
    };
    if (isDirty) {
      confirmDiscardUnsaved(goBackToProfile);
      return;
    }
    goBackToProfile();
  };

  const onRefresh = async () => {
    setRefreshing(true);
    await refetchProfile();
    setRefreshing(false);
  };

  const validatePlayingDetails = (): boolean => {
    const errs: Record<string, string> = {};
    if (!editPlayStyle) errs.playStyle = 'Please select your play style';
    if (!editPreferredFormat) {
      errs.preferredFormat = 'Please select your preferred format';
    }
    if (!editDominantHand) errs.dominantHand = 'Please select your dominant hand';
    const numericSkill = Number(editSkillLevel);
    if (
      !editSkillLevel ||
      !Number.isFinite(numericSkill) ||
      numericSkill < 1.0 ||
      numericSkill > 7.0
    ) {
      errs.skillLevel = 'Please select a valid skill rating';
    }
    setPlayingErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const handleSavePlayingDetails = async () => {
    if (!validatePlayingDetails()) return;
    setPlayingSubmitError(null);
    try {
      await updateProfile({
        play_style: editPlayStyle,
        preferred_format: editPreferredFormat,
        dominant_hand: editDominantHand,
        skill_rating: Number(editSkillLevel),
      });
      await refetchProfile();
      setIsEditingPlaying(false);
    } catch (err: unknown) {
      setPlayingSubmitError(
        err instanceof Error
          ? err.message
          : 'Could not save playing details.'
      );
    }
  };

  const handleCancelPlayingEdit = () => {
    if (isDirty) {
      confirmDiscardUnsaved(() => {
        syncPlayingDraftFromBackend();
        setIsEditingPlaying(false);
      });
      return;
    }
    syncPlayingDraftFromBackend();
    setIsEditingPlaying(false);
  };

  if (isProfileLoading && !profile) {
    return (
      <Screen safeArea edges={['left', 'right']}>
        <AppHeader
          title="Playing Details"
          showBack
          showMenu={false}
          fallbackRoute="/player/profile"
        />
        <LoadingState message="Loading playing details..." />
      </Screen>
    );
  }

  return (
    <Screen safeArea edges={['left', 'right']} style={styles.screenWrapper}>
      <AppHeader
        title="Playing Details"
        showBack
        showMenu={false}
        fallbackRoute="/player/profile"
        onBack={handleBackNavigation}
      />

      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: getBottomNavPadding(insets.bottom) + 32 },
        ]}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={Colors.brand.primary}
          />
        }
      >
        <View style={styles.innerContainer}>
          <Card style={styles.infoCard}>
            <View style={styles.cardHeaderRow}>
              <View style={styles.cardHeaderTitleGroup}>
                <Trophy size={18} color={Colors.brand.primary} strokeWidth={2.2} />
                <AppText style={styles.cardHeading}>Playing Profile</AppText>
              </View>
              {!playingFormVisible ? (
                <TouchableOpacity
                  testID="edit-playing-details-btn"
                  style={styles.editActionBtn}
                  onPress={() => {
                    syncPlayingDraftFromBackend();
                    setIsEditingPlaying(true);
                  }}
                  activeOpacity={0.75}
                  accessibilityRole="button"
                  accessibilityLabel="Edit Playing Details"
                >
                  <Edit3 size={13} color={Colors.brand.primary} strokeWidth={2.2} />
                  <AppText style={styles.editActionText}>
                    Edit Playing Details
                  </AppText>
                </TouchableOpacity>
              ) : null}
            </View>

            <View style={styles.infoDivider} />

            {!playingFormVisible ? (
              <>
                <View style={styles.infoFieldRow}>
                  <AppText style={styles.infoFieldLabel}>Skill Rating</AppText>
                  <Badge
                    label={`${formatSkillRatingValue(resolvedPlaying.skillRating)} DUPR`}
                    variant="success"
                    size="sm"
                  />
                </View>
                <View style={styles.infoRowDivider} />

                <View style={styles.infoFieldRow}>
                  <AppText style={styles.infoFieldLabel}>Play Style</AppText>
                  <AppText style={styles.infoFieldValue}>
                    {resolvedPlaying.playStyle || 'Not set'}
                  </AppText>
                </View>
                <View style={styles.infoRowDivider} />

                <View style={styles.infoFieldRow}>
                  <AppText style={styles.infoFieldLabel}>
                    Preferred Format
                  </AppText>
                  <AppText style={styles.infoFieldValue}>
                    {resolvedPlaying.preferredFormat || 'Not set'}
                  </AppText>
                </View>
                <View style={styles.infoRowDivider} />

                <View style={styles.infoFieldRow}>
                  <AppText style={styles.infoFieldLabel}>Dominant Hand</AppText>
                  <AppText style={styles.infoFieldValue}>
                    {resolvedPlaying.dominantHand || 'Not set'}
                  </AppText>
                </View>
              </>
            ) : (
              <View style={styles.editFormBlock}>
                {!hasSavedPlaying ? (
                  <AppText style={styles.incompleteHint}>
                    Select your play preferences and numerical DUPR rating, then save to sync across registrations.
                  </AppText>
                ) : null}

                <View style={styles.fieldGroup}>
                  <AppText style={styles.modalSectionLabel}>
                    Skill Rating (DUPR Scale) *
                  </AppText>
                  <View style={styles.pillSelectionGrid}>
                    {PLAYER_SKILL_RATING_OPTIONS.map((level) => {
                      const isSelected = editSkillLevel === level;
                      return (
                        <TouchableOpacity
                          key={level}
                          style={[
                            styles.selectionPill,
                            isSelected && styles.selectionPillActive,
                          ]}
                          onPress={() => {
                            setEditSkillLevel(level);
                            setPlayingErrors((p) => ({ ...p, skillLevel: '' }));
                          }}
                          activeOpacity={0.75}
                        >
                          <AppText
                            style={[
                              styles.selectionPillText,
                              isSelected && styles.selectionPillTextActive,
                            ]}
                          >
                            {level}
                          </AppText>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                  {playingErrors.skillLevel ? (
                    <AppText style={styles.inlineError}>
                      {playingErrors.skillLevel}
                    </AppText>
                  ) : null}
                </View>

                <View style={styles.fieldGroup}>
                  <FormLabel label="Play Style" required style={styles.modalSectionLabel} />
                  <View style={styles.pillSelectionGrid}>
                    {PLAY_STYLE_OPTIONS.map((styleOpt) => {
                      const isSelected = editPlayStyle === styleOpt;
                      return (
                        <TouchableOpacity
                          key={styleOpt}
                          style={[
                            styles.selectionPill,
                            isSelected && styles.selectionPillActive,
                          ]}
                          onPress={() => {
                            setEditPlayStyle(styleOpt);
                            setPlayingErrors((p) => ({ ...p, playStyle: '' }));
                          }}
                          activeOpacity={0.75}
                        >
                          <AppText
                            style={[
                              styles.selectionPillText,
                              isSelected && styles.selectionPillTextActive,
                            ]}
                          >
                            {styleOpt}
                          </AppText>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                  {playingErrors.playStyle ? (
                    <AppText style={styles.inlineError}>
                      {playingErrors.playStyle}
                    </AppText>
                  ) : null}
                </View>

                <View style={styles.fieldGroup}>
                  <AppText style={styles.modalSectionLabel}>
                    Preferred Format *
                  </AppText>
                  <View style={styles.pillSelectionGrid}>
                    {PREFERRED_FORMAT_OPTIONS.map((formatOpt) => {
                      const isSelected = editPreferredFormat === formatOpt;
                      return (
                        <TouchableOpacity
                          key={formatOpt}
                          style={[
                            styles.selectionPill,
                            isSelected && styles.selectionPillActive,
                          ]}
                          onPress={() => {
                            setEditPreferredFormat(formatOpt);
                            setPlayingErrors((p) => ({
                              ...p,
                              preferredFormat: '',
                            }));
                          }}
                          activeOpacity={0.75}
                        >
                          <AppText
                            style={[
                              styles.selectionPillText,
                              isSelected && styles.selectionPillTextActive,
                            ]}
                          >
                            {formatOpt}
                          </AppText>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                  {playingErrors.preferredFormat ? (
                    <AppText style={styles.inlineError}>
                      {playingErrors.preferredFormat}
                    </AppText>
                  ) : null}
                </View>

                <View style={styles.fieldGroup}>
                  <AppText style={styles.modalSectionLabel}>
                    Dominant Hand *
                  </AppText>
                  <View style={styles.pillSelectionGrid}>
                    {DOMINANT_HAND_OPTIONS.map((handOpt) => {
                      const isSelected = editDominantHand === handOpt;
                      return (
                        <TouchableOpacity
                          key={handOpt}
                          style={[
                            styles.selectionPill,
                            isSelected && styles.selectionPillActive,
                          ]}
                          onPress={() => {
                            setEditDominantHand(handOpt);
                            setPlayingErrors((p) => ({
                              ...p,
                              dominantHand: '',
                            }));
                          }}
                          activeOpacity={0.75}
                        >
                          <AppText
                            style={[
                              styles.selectionPillText,
                              isSelected && styles.selectionPillTextActive,
                            ]}
                          >
                            {handOpt}
                          </AppText>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                  {playingErrors.dominantHand ? (
                    <AppText style={styles.inlineError}>
                      {playingErrors.dominantHand}
                    </AppText>
                  ) : null}
                </View>

                {playingSubmitError ? (
                  <AppText style={styles.inlineError}>
                    {playingSubmitError}
                  </AppText>
                ) : null}

                {hasSavedPlaying && isEditingPlaying ? (
                  <View style={styles.editActionRow}>
                    <Button
                      label="Cancel"
                      variant="secondary"
                      onPress={handleCancelPlayingEdit}
                      disabled={isUpdatingProfile}
                      style={styles.cancelBtn}
                    />
                    <Button
                      testID="save-playing-changes-btn"
                      label="Save Changes"
                      variant="primary"
                      loading={isUpdatingProfile}
                      onPress={handleSavePlayingDetails}
                      style={styles.saveChangesBtn}
                    />
                  </View>
                ) : (
                  <Button
                    testID="save-playing-details-btn"
                    label="Save Playing Details"
                    variant="primary"
                    loading={isUpdatingProfile}
                    onPress={handleSavePlayingDetails}
                    style={styles.sectionActionBtn}
                  />
                )}
              </View>
            )}
          </Card>
        </View>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  screenWrapper: {
    flex: 1,
    backgroundColor: '#F3F8F5',
  },
  scrollContent: {
    paddingHorizontal: Spacing[4],
    paddingTop: Spacing[4],
  },
  innerContainer: {
    width: '100%',
    maxWidth: 680,
    alignSelf: 'center',
  },
  infoCard: {
    padding: 16,
    borderRadius: Radius.xl,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    backgroundColor: Colors.surface.default,
    ...Shadows.sm,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  cardHeaderTitleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  cardHeading: {
    fontSize: 16,
    fontWeight: '700',
    color: Colors.text.primary,
  },
  editActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#E7F5EE',
  },
  editActionText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: Colors.brand.primary,
  },
  infoDivider: {
    height: 1,
    backgroundColor: Colors.surface.border,
    marginVertical: 12,
  },
  infoFieldRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
    paddingVertical: 10,
  },
  infoFieldLabel: {
    fontSize: 13.5,
    color: Colors.text.secondary,
  },
  infoFieldValue: {
    fontSize: 14,
    fontWeight: '600',
    color: Colors.text.primary,
  },
  infoRowDivider: {
    height: 1,
    backgroundColor: '#EFF5F1',
  },
  editFormBlock: {
    gap: 14,
  },
  incompleteHint: {
    fontSize: 12.5,
    color: Colors.text.secondary,
    backgroundColor: '#F6FAF8',
    padding: 10,
    borderRadius: 9,
  },
  fieldGroup: {
    gap: 6,
  },
  modalSectionLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: Colors.text.primary,
  },
  pillSelectionGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  selectionPill: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: '#D5E1DB',
    backgroundColor: '#FFFFFF',
  },
  selectionPillActive: {
    backgroundColor: '#E7F5EE',
    borderColor: Colors.brand.primary,
  },
  selectionPillText: {
    fontSize: 13,
    fontWeight: '500',
    color: Colors.text.secondary,
  },
  selectionPillTextActive: {
    color: Colors.brand.primary,
    fontWeight: '700',
  },
  inlineError: {
    fontSize: 12.5,
    color: Colors.status.error,
  },
  editActionRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 4,
  },
  cancelBtn: {
    flex: 1,
  },
  saveChangesBtn: {
    flex: 1.4,
  },
  sectionActionBtn: {
    marginTop: 4,
  },
});
