/**
 * Club Portal — Profile Overview Screen (/club-portal/profile)
 *
 * Clean, minimal, scannable overview displaying:
 *   - Deep forest green curved header, overlapping avatar + photo upload controls,
 *     ONE display name only, and role badge.
 *   - Profile section: compact navigation rows for Personal Information & Club Details.
 *   - Account & App section: Account & Security, Preferences, Notifications.
 *   - Support & Legal section: Help & Support, Club & Facility Terms of Service,
 *     Privacy Policy, Club/Facility Operating Agreement.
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
  Building2,
  Crown,
  FileCheck,
  FileText,
  HelpCircle,
  Lock,
  LogOut,
  ShieldCheck,
  SlidersHorizontal,
  Trophy,
  User,
  UserCheck,
} from 'lucide-react-native';

import { AppText, Screen } from '@/components';
import {
  ProfileNavSection,
  ProfileOverviewHeader,
  ProfilePhotoMenuModal,
  type ProfileNavItem,
} from '@/components/profile/ProfileOverviewComponents';
import { API_ENDPOINTS } from '@/constants';
import {
  useActiveClub,
  useAuth,
  usePermission,
  usePlayerProfile,
} from '@/hooks';
import { Colors, Radius, Spacing, getBottomNavPadding } from '@/theme';

export default function ClubProfileScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { user, logout, activeRole } = useAuth();
  const { role, activeMembership } = useActiveClub();
  const permissions = usePermission();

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
      refetchProfile();
    }, [refetchProfile])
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
    return preferred || 'Club Staff Member';
  }, [profile?.display_name, profile?.full_name, user]);

  const resolvedPhotoUrl = useMemo(() => {
    const raw = profile?.profile_image_url || (user as any)?.avatar_url;
    if (!raw || typeof raw !== 'string') return null;
    const url = raw.trim();
    if (!url) return null;
    if (url.startsWith('http') || url.startsWith('data:')) return url;
    return `${API_ENDPOINTS.BASE}${url.startsWith('/') ? '' : '/'}${url}`;
  }, [profile?.profile_image_url, user]);

  const initials = useMemo(() => {
    const parts = displayName.trim().split(/\s+/).filter(Boolean);
    if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
    return (displayName.slice(0, 2) || 'CS').toUpperCase();
  }, [displayName]);

  // Role badge
  let roleLabel = 'Staff Member';
  let RoleIcon: React.ComponentType<any> = User;
  let roleBadgeBg = '#E5F6EC';
  let roleBadgeColor = '#18794E';

  if (
    activeMembership?.custom_role_name ||
    (activeMembership as any)?.role_label
  ) {
    roleLabel =
      activeMembership?.custom_role_name ||
      (activeMembership as any)?.role_label;
    RoleIcon = UserCheck;
    roleBadgeBg = '#EDE9FE';
    roleBadgeColor = '#6D28D9';
  } else if (role === 'club_owner' || activeRole === 'club_owner') {
    roleLabel = 'Club Owner';
    RoleIcon = Crown;
    roleBadgeBg = '#FEF3C7';
    roleBadgeColor = '#B45309';
  } else if (role === 'club_manager' || activeRole === 'club_manager') {
    roleLabel = 'Club Manager';
    RoleIcon = ShieldCheck;
    roleBadgeBg = '#E0F2FE';
    roleBadgeColor = '#0E7490';
  } else if (
    role === 'tournament_director' ||
    activeRole === 'tournament_director'
  ) {
    roleLabel = 'Tournament Director';
    RoleIcon = Trophy;
    roleBadgeBg = '#EDE9FE';
    roleBadgeColor = '#7C3AED';
  }

  // ─── Photo Handlers ─────────────────────────────────────────────────────────

  const handlePickImage = async () => {
    setIsPhotoMenuVisible(false);
    try {
      const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert(
          'Permission Required',
          'Please grant access to your photo library to update your avatar.'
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
        Alert.alert(
          'Permission Required',
          'Please grant camera access to capture a profile photo.'
        );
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
        router.replace('/(auth)/login?portal=club' as any);
      } catch {
        // Handled gracefully
      }
    };

    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      if (window.confirm('Are you sure you want to sign out of your club account?')) {
        await performSignOut();
      }
      return;
    }

    Alert.alert(
      'Sign Out',
      'Are you sure you want to sign out of your club account?',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Sign Out', style: 'destructive', onPress: performSignOut },
      ]
    );
  };

  const profileSectionItems: ProfileNavItem[] = [
    {
      key: 'personal-info',
      testID: 'club-profile-nav-personal-info',
      title: 'Personal Information',
      subtitle: 'View and manage your personal account details.',
      icon: User,
      onPress: () => router.push('/club-portal/personal-info' as any),
    },
  ];

  if (permissions.canManageClub || permissions.isOwner) {
    profileSectionItems.push({
      key: 'club-details',
      testID: 'club-profile-nav-club-details',
      title: 'Club Details',
      subtitle: 'View and manage your club information.',
      icon: Building2,
      onPress: () => router.push('/club-portal/club-details' as any),
    });
  }

  return (
    <Screen style={styles.screenWrapper}>
      <ScrollView
        contentContainerStyle={[
          styles.container,
          { paddingBottom: getBottomNavPadding(insets.bottom) + 36 },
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
          subtitle="Account, club overview & support"
          displayName={displayName}
          initials={initials}
          photoUrl={resolvedPhotoUrl}
          roleLabel={roleLabel}
          RoleIcon={RoleIcon}
          roleBadgeBg={roleBadgeBg}
          roleBadgeColor={roleBadgeColor}
          isUploadingPhoto={isUploadingPhoto}
          isDeletingPhoto={isDeletingPhoto}
          onPressChangePhoto={() => setIsPhotoMenuVisible(true)}
        />

        <View style={styles.contentPadding}>
          <ProfileNavSection
            sectionTitle="Profile"
            items={profileSectionItems}
          />

          <ProfileNavSection
            sectionTitle="Account & App"
            items={[
              {
                key: 'security',
                title: 'Account & Security',
                subtitle: 'Verification, password & session',
                icon: Lock,
                onPress: () =>
                  router.push('/club-portal/account-security' as any),
                accessibilityLabel: 'Account and Security',
              },
              {
                key: 'preferences',
                title: 'Preferences',
                subtitle: 'Date, time & regional format',
                icon: SlidersHorizontal,
                onPress: () => router.push('/club-portal/preferences' as any),
              },
              {
                key: 'notifications',
                title: 'Notifications',
                subtitle: 'Booking, payment, staff & facility alerts',
                icon: Bell,
                onPress: () =>
                  router.push('/club-portal/notification-settings' as any),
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
                onPress: () => router.push('/club-portal/help-support' as any),
                accessibilityLabel: 'Help and Support',
              },
              {
                key: 'club-terms',
                title: 'Club & Facility Terms of Service',
                icon: FileText,
                onPress: () => router.push('/legal/club_terms' as any),
                accessibilityLabel: 'Club and Facility Terms of Service',
              },
              {
                key: 'privacy',
                title: 'Privacy Policy',
                icon: ShieldCheck,
                onPress: () => router.push('/legal/privacy_policy' as any),
              },
              {
                key: 'club-agreement',
                title: 'Club/Facility Operating Agreement',
                icon: FileCheck,
                onPress: () => router.push('/legal/club_agreement' as any),
                accessibilityLabel: 'Club and Facility Operating Agreement',
              },
            ]}
          />

          <TouchableOpacity
            style={styles.signOutBtn}
            onPress={handleSignOut}
            activeOpacity={0.8}
            accessibilityLabel="Sign Out of Account"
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
    gap: 18,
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
