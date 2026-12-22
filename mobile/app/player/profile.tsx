/**
 * Player Profile Overview Screen (/player/profile)
 *
 * Clean, minimal, scannable overview displaying:
 *   - Deep forest green curved header, overlapping avatar + photo upload controls,
 *     ONE display name only, and restrained Player role badge.
 *   - Profile section: compact navigation rows for Personal Information & Playing Details.
 *   - Account & App section: Account & Security, Preferences, Notifications.
 *   - Support & Legal section: Help & Support, Terms of Service, Privacy Policy.
 *   - Sign Out button.
 */

import React, { useCallback, useMemo, useState } from 'react';
import {
  Alert,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as ImagePicker from 'expo-image-picker';
import {
  Bell,
  FileText,
  HelpCircle,
  Lock,
  LogOut,
  Shield,
  SlidersHorizontal,
  Trophy,
  User,
} from 'lucide-react-native';

import { AppText, Screen } from '@/components';
import {
  ProfileNavSection,
  ProfileOverviewHeader,
  ProfilePhotoMenuModal,
} from '@/components/profile/ProfileOverviewComponents';
import { API_ENDPOINTS } from '@/constants';
import { useAuth, usePlayerProfile } from '@/hooks';
import { Colors, Radius, Spacing, getBottomNavPadding } from '@/theme';

export default function PlayerProfileScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { user, logout, isAuthenticated, isLoading: authLoading, isPlatformAdmin } = useAuth();

  const {
    profile,
    isLoading: isProfileLoading,
    refetch: refetchProfile,
    uploadPhoto,
    isUploadingPhoto,
    deletePhoto,
    isDeletingPhoto,
  } = usePlayerProfile();

  useFocusEffect(
    useCallback(() => {
      if (authLoading || !isAuthenticated || isPlatformAdmin) return;
      refetchProfile();
    }, [authLoading, isAuthenticated, isPlatformAdmin, refetchProfile])
  );

  const [refreshing, setRefreshing] = useState(false);
  const [isPhotoMenuVisible, setIsPhotoMenuVisible] = useState(false);

  const onRefresh = async () => {
    setRefreshing(true);
    await refetchProfile();
    setRefreshing(false);
  };

  // Single Display Name ONLY below the profile picture
  const displayName = useMemo(() => {
    const preferred =
      profile?.display_name?.trim() ||
      (user as any)?.display_name?.trim() ||
      profile?.full_name?.trim() ||
      user?.full_name?.trim();
    return preferred || 'Player';
  }, [profile?.display_name, profile?.full_name, user]);

  const resolvedPhotoUrl = useMemo(() => {
    if (!profile?.profile_image_url) return null;
    const url = profile.profile_image_url.trim();
    if (!url) return null;
    if (url.startsWith('http') || url.startsWith('data:')) return url;
    return `${API_ENDPOINTS.BASE}${url.startsWith('/') ? '' : '/'}${url}`;
  }, [profile?.profile_image_url]);

  const initials = useMemo(() => {
    const parts = displayName.trim().split(/\s+/).filter(Boolean);
    if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
    return (displayName.slice(0, 2) || 'PL').toUpperCase();
  }, [displayName]);

  // ─── Photo Handlers ─────────────────────────────────────────────────────────

  const handlePickImage = async () => {
    setIsPhotoMenuVisible(false);
    try {
      const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert(
          'Permission Required',
          'Please grant access to your photo library.'
        );
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.8,
        base64: true,
      });
      if (!result.canceled && result.assets?.length) {
        const asset = result.assets[0];
        const mime = asset.mimeType || 'image/jpeg';
        const b64 = asset.base64
          ? `data:${mime};base64,${asset.base64}`
          : asset.uri;
        await uploadPhoto(b64);
      }
    } catch (err: unknown) {
      Alert.alert(
        'Upload Error',
        err instanceof Error ? err.message : 'Could not upload photo.'
      );
    }
  };

  const handleTakePhoto = async () => {
    setIsPhotoMenuVisible(false);
    try {
      const { status } = await ImagePicker.requestCameraPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert('Permission Required', 'Please grant camera access.');
        return;
      }
      const result = await ImagePicker.launchCameraAsync({
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.8,
        base64: true,
      });
      if (!result.canceled && result.assets?.length) {
        const asset = result.assets[0];
        const mime = asset.mimeType || 'image/jpeg';
        const b64 = asset.base64
          ? `data:${mime};base64,${asset.base64}`
          : asset.uri;
        await uploadPhoto(b64);
      }
    } catch (err: unknown) {
      Alert.alert(
        'Camera Error',
        err instanceof Error ? err.message : 'Could not take photo.'
      );
    }
  };

  const handleDeletePhoto = async () => {
    setIsPhotoMenuVisible(false);
    try {
      await deletePhoto();
    } catch (err: unknown) {
      Alert.alert(
        'Error',
        err instanceof Error ? err.message : 'Could not remove photo.'
      );
    }
  };

  // ─── Sign Out ───────────────────────────────────────────────────────────────

  const handleSignOut = async () => {
    const performSignOut = async () => {
      try {
        await logout();
        router.replace('/(auth)/welcome' as any);
      } catch {
        // Handled gracefully
      }
    };

    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      if (window.confirm('Are you sure you want to sign out of your player account?')) {
        await performSignOut();
      }
      return;
    }

    Alert.alert(
      'Sign Out',
      'Are you sure you want to sign out of your player account?',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Sign Out', style: 'destructive', onPress: performSignOut },
      ]
    );
  };

  return (
    <Screen style={styles.screenWrapper}>
      <ScrollView
        contentContainerStyle={[
          styles.container,
          { paddingBottom: getBottomNavPadding(insets.bottom) + 16 },
        ]}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing || isProfileLoading}
            onRefresh={onRefresh}
            tintColor={Colors.brand.primary}
          />
        }
      >
        <ProfileOverviewHeader
          title="My Profile"
          subtitle="Account, playing preferences & support"
          displayName={displayName}
          initials={initials}
          photoUrl={resolvedPhotoUrl}
          roleLabel="Player"
          RoleIcon={User}
          roleBadgeBg="#E5F6EC"
          roleBadgeColor="#18794E"
          isUploadingPhoto={isUploadingPhoto}
          isDeletingPhoto={isDeletingPhoto}
          onPressChangePhoto={() => setIsPhotoMenuVisible(true)}
        />

        <View style={styles.contentPadding}>
          <ProfileNavSection
            sectionTitle="Profile"
            items={[
              {
                key: 'personal-info',
                testID: 'profile-nav-personal-info',
                title: 'Personal Information',
                subtitle: 'View and manage your personal details.',
                icon: User,
                onPress: () => router.push('/player/personal-info' as any),
              },
              {
                key: 'playing-details',
                testID: 'profile-nav-playing-details',
                title: 'Playing Details',
                subtitle: 'View and manage your playing preferences.',
                icon: Trophy,
                onPress: () => router.push('/player/playing-details' as any),
              },
            ]}
          />

          <ProfileNavSection
            sectionTitle="Account & App"
            items={[
              {
                key: 'security',
                title: 'Account & Security',
                subtitle: 'Verification, password & session',
                icon: Lock,
                onPress: () => router.push('/player/account-security' as any),
                accessibilityLabel: 'Account and Security',
              },
              {
                key: 'preferences',
                title: 'Preferences',
                subtitle: 'Date, time & regional format',
                icon: SlidersHorizontal,
                onPress: () => router.push('/player/preferences' as any),
              },
              {
                key: 'notifications',
                title: 'Notifications',
                subtitle: 'Booking, match & payment alerts',
                icon: Bell,
                onPress: () =>
                  router.push('/player/notification-settings' as any),
              },
            ]}
          />

          <ProfileNavSection
            sectionTitle="Support & Legal"
            items={[
              {
                key: 'help',
                title: 'Help & Support',
                icon: HelpCircle,
                onPress: () => router.push('/player/help-support' as any),
                accessibilityLabel: 'Help and Support',
              },
              {
                key: 'terms',
                title: 'Terms of Service',
                icon: FileText,
                onPress: () => router.push('/legal/player_terms?audience=player' as any),
              },
              {
                key: 'privacy',
                title: 'Privacy Policy',
                icon: Shield,
                onPress: () => router.push('/legal/privacy_policy?audience=player' as any),
              },
            ]}
          />

          <TouchableOpacity
            style={styles.signOutBtn}
            onPress={handleSignOut}
            activeOpacity={0.8}
            accessibilityLabel="Sign Out of Player Account"
            accessibilityRole="button"
          >
            <LogOut size={18} color="#DC2626" strokeWidth={2} />
            <AppText style={styles.signOutBtnText}>Sign Out</AppText>
          </TouchableOpacity>
        </View>
      </ScrollView>

      <ProfilePhotoMenuModal
        visible={isPhotoMenuVisible}
        hasPhoto={Boolean(resolvedPhotoUrl)}
        onClose={() => setIsPhotoMenuVisible(false)}
        onPickImage={handlePickImage}
        onTakePhoto={handleTakePhoto}
        onDeletePhoto={handleDeletePhoto}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  screenWrapper: {
    flex: 1,
    backgroundColor: '#F3F8F5',
  },
  container: {
    gap: 0,
  },
  contentPadding: {
    width: '100%',
    maxWidth: 680,
    alignSelf: 'center',
    paddingHorizontal: Spacing[4],
    gap: 20,
  },
  signOutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 14,
    borderRadius: Radius.xl,
    borderWidth: 1,
    borderColor: '#FECACA',
    backgroundColor: '#FEF2F2',
    marginTop: 4,
  },
  signOutBtnText: {
    fontSize: 14.5,
    fontWeight: '700',
    color: '#DC2626',
  },
});
