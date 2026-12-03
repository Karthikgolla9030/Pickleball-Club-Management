/**
 * Shared Profile Overview UI Components for Player Side & Club Side
 *
 * Ensures consistent header design (deep forest green curved banner,
 * overlapping circular avatar with photo upload/remove controls, ONE single
 * display name below the avatar — no duplicate names or emails — and a clean
 * role pill) plus compact, structured navigation card groups.
 */

import React from 'react';
import {
  ActivityIndicator,
  Image,
  Platform,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Camera,
  ChevronRight,
  Trash2,
} from 'lucide-react-native';

import { AppText } from '@/components/AppText';
import { ModalSheet } from '@/components/ModalSheet';
import { Colors, Radius, Shadows, Spacing } from '@/theme';

export interface ProfileOverviewHeaderProps {
  title: string;
  subtitle: string;
  displayName: string;
  initials: string;
  photoUrl?: string | null;
  roleLabel: string;
  RoleIcon: React.ComponentType<any>;
  roleBadgeBg?: string;
  roleBadgeColor?: string;
  isUploadingPhoto?: boolean;
  isDeletingPhoto?: boolean;
  onPressChangePhoto: () => void;
}

export function ProfileOverviewHeader({
  title,
  subtitle,
  displayName,
  initials,
  photoUrl,
  roleLabel,
  RoleIcon,
  roleBadgeBg = '#E5F6EC',
  roleBadgeColor = '#18794E',
  isUploadingPhoto = false,
  isDeletingPhoto = false,
  onPressChangePhoto,
}: ProfileOverviewHeaderProps) {
  const insets = useSafeAreaInsets();

  return (
    <>
      <View style={[styles.headerContainer, { paddingTop: insets.top + 8 }]}>
        <View style={styles.headerTopRow}>
          <View style={styles.headerTitleBlock}>
            <AppText style={styles.headerTitle}>{title}</AppText>
            <AppText style={styles.headerSubtitle}>{subtitle}</AppText>
          </View>
        </View>
      </View>

      <View style={styles.identitySection}>
        <View style={styles.avatarWrapper}>
          <View style={styles.avatarCircle}>
            {photoUrl ? (
              <Image
                source={{ uri: photoUrl }}
                style={styles.avatarImage}
                resizeMode="cover"
              />
            ) : (
              <View style={styles.avatarFallback}>
                <AppText style={styles.avatarInitials}>{initials}</AppText>
              </View>
            )}
          </View>

          <TouchableOpacity
            style={styles.cameraBadge}
            onPress={onPressChangePhoto}
            activeOpacity={0.8}
            accessibilityLabel="Change profile photo"
            accessibilityRole="button"
          >
            {isUploadingPhoto || isDeletingPhoto ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <Camera size={13} color="#FFFFFF" strokeWidth={2.2} />
            )}
          </TouchableOpacity>
        </View>

        {/* Strictly ONE display name only — no duplicate names or email */}
        <AppText style={styles.userName} numberOfLines={2}>
          {displayName}
        </AppText>

        <View style={[styles.roleBadge, { backgroundColor: roleBadgeBg }]}>
          <RoleIcon size={12} color={roleBadgeColor} strokeWidth={2.2} />
          <AppText style={[styles.roleBadgeText, { color: roleBadgeColor }]}>
            {roleLabel}
          </AppText>
        </View>
      </View>
    </>
  );
}

export interface ProfileNavItem {
  key: string;
  title: string;
  subtitle?: string;
  icon: React.ComponentType<any>;
  onPress: () => void;
  accessibilityLabel?: string;
  testID?: string;
}

export interface ProfileNavSectionProps {
  sectionTitle: string;
  items: ProfileNavItem[];
}

export function ProfileNavSection({ sectionTitle, items }: ProfileNavSectionProps) {
  if (items.length === 0) return null;

  return (
    <View style={styles.sectionBlock}>
      <AppText style={styles.sectionHeaderTitle}>{sectionTitle}</AppText>
      <View style={styles.groupCard}>
        {items.map((item, idx) => {
          const Icon = item.icon;
          const isLast = idx === items.length - 1;
          return (
            <React.Fragment key={item.key}>
              <TouchableOpacity
                testID={item.testID}
                style={styles.settingRow}
                onPress={item.onPress}
                activeOpacity={0.72}
                accessibilityRole="button"
                accessibilityLabel={item.accessibilityLabel || item.title}
              >
                <View style={styles.rowLeft}>
                  <View style={styles.rowIconBox}>
                    <Icon size={17} color={Colors.brand.primary} strokeWidth={1.9} />
                  </View>
                  <View style={styles.rowTextCol}>
                    <AppText style={styles.rowLabel}>{item.title}</AppText>
                    {item.subtitle ? (
                      <AppText style={styles.rowSubLabel}>{item.subtitle}</AppText>
                    ) : null}
                  </View>
                </View>
                <ChevronRight size={17} color="#94A3B8" strokeWidth={1.9} />
              </TouchableOpacity>
              {!isLast ? <View style={styles.rowDivider} /> : null}
            </React.Fragment>
          );
        })}
      </View>
    </View>
  );
}

export interface ProfilePhotoMenuModalProps {
  visible: boolean;
  hasPhoto: boolean;
  onClose: () => void;
  onPickImage: () => void;
  onTakePhoto: () => void;
  onDeletePhoto: () => void;
}

export function ProfilePhotoMenuModal({
  visible,
  hasPhoto,
  onClose,
  onPickImage,
  onTakePhoto,
  onDeletePhoto,
}: ProfilePhotoMenuModalProps) {
  return (
    <ModalSheet visible={visible} onClose={onClose} title="Profile Photo">
      <View style={styles.photoMenuContent}>
        <TouchableOpacity
          style={styles.photoMenuOption}
          onPress={onPickImage}
          activeOpacity={0.7}
        >
          <Camera size={18} color={Colors.brand.primary} />
          <AppText style={styles.photoMenuOptionText}>
            Choose from Photo Library
          </AppText>
        </TouchableOpacity>

        {Platform.OS !== 'web' && (
          <TouchableOpacity
            style={styles.photoMenuOption}
            onPress={onTakePhoto}
            activeOpacity={0.7}
          >
            <Camera size={18} color={Colors.brand.primary} />
            <AppText style={styles.photoMenuOptionText}>Take Photo</AppText>
          </TouchableOpacity>
        )}

        {hasPhoto ? (
          <TouchableOpacity
            style={[styles.photoMenuOption, styles.photoMenuOptionDestructive]}
            onPress={onDeletePhoto}
            activeOpacity={0.7}
          >
            <Trash2 size={18} color={Colors.status.error} />
            <AppText style={styles.photoMenuOptionDestructiveText}>
              Remove Photo
            </AppText>
          </TouchableOpacity>
        ) : null}
      </View>
    </ModalSheet>
  );
}

const styles = StyleSheet.create({
  headerContainer: {
    backgroundColor: '#176B57',
    paddingHorizontal: 20,
    paddingBottom: 55,
    borderBottomLeftRadius: 36,
    borderBottomRightRadius: 36,
  },
  headerTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 6,
  },
  headerTitleBlock: {
    flex: 1,
    gap: 3,
  },
  headerTitle: {
    fontSize: 22,
    fontWeight: '700',
    color: '#FFFFFF',
    lineHeight: 26,
  },
  headerSubtitle: {
    fontSize: 12.5,
    fontWeight: '400',
    color: 'rgba(255, 255, 255, 0.85)',
  },
  identitySection: {
    alignItems: 'center',
    marginTop: -45,
    paddingHorizontal: Spacing[4],
    marginBottom: 18,
  },
  avatarWrapper: {
    position: 'relative',
    marginBottom: 12,
  },
  avatarCircle: {
    width: 90,
    height: 90,
    borderRadius: 45,
    borderWidth: 3.5,
    borderColor: '#FFFFFF',
    backgroundColor: '#E5F6EC',
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    ...Shadows.md,
  },
  avatarImage: {
    width: '100%',
    height: '100%',
  },
  avatarFallback: {
    width: '100%',
    height: '100%',
    backgroundColor: '#176B57',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarInitials: {
    fontSize: 28,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  cameraBadge: {
    position: 'absolute',
    right: 0,
    bottom: 0,
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: Colors.brand.primary,
    borderWidth: 2,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    ...Shadows.sm,
  },
  userName: {
    fontSize: 19,
    fontWeight: '700',
    color: Colors.text.primary,
    textAlign: 'center',
  },
  roleBadge: {
    marginTop: 7,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  roleBadgeText: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  sectionBlock: {
    gap: 9,
  },
  sectionHeaderTitle: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.text.secondary,
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    paddingHorizontal: 4,
  },
  groupCard: {
    backgroundColor: Colors.surface.default,
    borderRadius: Radius.xl,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    overflow: 'hidden',
    ...Shadows.sm,
  },
  settingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 15,
    gap: 12,
  },
  rowLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  rowIconBox: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: '#E7F5EE',
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowTextCol: {
    flex: 1,
    gap: 3,
  },
  rowLabel: {
    fontSize: 14.5,
    fontWeight: '600',
    color: Colors.text.primary,
  },
  rowSubLabel: {
    fontSize: 12.5,
    color: Colors.text.secondary,
    lineHeight: 17.5,
  },
  rowDivider: {
    height: 1,
    backgroundColor: Colors.surface.border,
    marginLeft: 64,
  },
  photoMenuContent: {
    paddingVertical: 4,
    gap: 6,
  },
  photoMenuOption: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 13,
    paddingHorizontal: 14,
    borderRadius: Radius.lg,
    backgroundColor: '#F7FAF8',
  },
  photoMenuOptionText: {
    fontSize: 14.5,
    fontWeight: '600',
    color: Colors.text.primary,
  },
  photoMenuOptionDestructive: {
    backgroundColor: '#FEF2F2',
  },
  photoMenuOptionDestructiveText: {
    fontSize: 14.5,
    fontWeight: '600',
    color: Colors.status.error,
  },
});
