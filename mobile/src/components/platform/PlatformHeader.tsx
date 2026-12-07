/**
 * Pickleball — PlatformHeader
 *
 * Matches the Club Side and Player Side Home header across mobile, tablet, and desktop:
 * - Left: Transparent Pickleball brand logo (96x40)
 * - Right: Circular white bordered icon buttons (40x40, radius 20, border #E2ECE7)
 *   for Hamburger Menu (opens shared AppDrawer) and Refresh action
 * - Non-Home section screens render PortalSectionHeader directly via PlatformShell.
 */

import React from 'react';
import {
  Image,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Menu, RefreshCw } from 'lucide-react-native';

import { PortalSectionHeader } from '@/components/PortalSectionHeader';
import { usePlatformBranding } from '@/hooks';
import { useDrawerStore } from '@/navigation';
import { PlatformOwnerProfile } from '@/services/api/clubApplications';

export type PlatformTabKey =
  | 'overview'
  | 'applications'
  | 'clubs'
  | 'users'
  | 'audit'
  | 'support'
  | 'settings'
  | 'banners';

interface PlatformHeaderProps {
  activeTab: PlatformTabKey;
  title?: string;
  showBack?: boolean;
  onBack?: () => void;
  fallbackRoute?: string;
  adminUser?: PlatformOwnerProfile | null;
  onRefresh?: () => void;
  isRefreshing?: boolean;
  rightElement?: React.ReactNode;
  onSignOut?: () => void;
}

export function PlatformHeader({
  activeTab,
  title,
  showBack = false,
  onBack,
  fallbackRoute,
  onRefresh,
  isRefreshing = false,
  rightElement,
}: PlatformHeaderProps) {
  const insets = useSafeAreaInsets();
  const openDrawer = useDrawerStore((s) => s.openDrawer);
  const { platformName } = usePlatformBranding();

  // Section & sub-screens use the exact Club/Player PortalSectionHeader
  if (activeTab !== 'overview' || title) {
    return (
      <PortalSectionHeader
        title={title || 'Platform Admin'}
        showMenu={!showBack}
        showBack={showBack}
        onBack={onBack}
        fallbackRoute={fallbackRoute}
        rightElement={rightElement}
      />
    );
  }

  // Home / Overview uses the exact Club/Player Home header bar across all viewports
  return (
    <View
      style={[
        styles.topHeaderRow,
        {
          paddingTop: Math.max(insets.top, 16) + 10,
          paddingBottom: 14,
        },
      ]}
    >
      {/* Left: Pickleball Logo */}
      <View style={styles.logoSlot}>
        <Image
          source={require('../../../assets/pickleball_logo_transparent.png')}
          style={styles.headerLogoImage}
          resizeMode="contain"
          accessibilityLabel={platformName || 'Pickleball'}
        />
      </View>

      {/* Right: Hamburger Menu & Refresh Circle Buttons */}
      <View style={styles.headerActionsGroup}>
        <TouchableOpacity
          style={styles.iconCircleBtn}
          onPress={openDrawer}
          activeOpacity={0.75}
          accessibilityLabel="Open Navigation Menu"
          accessibilityRole="button"
        >
          <Menu size={19} color="#2A4540" strokeWidth={2.3} />
        </TouchableOpacity>

        {rightElement}

        {onRefresh && (
          <TouchableOpacity
            style={styles.iconCircleBtn}
            onPress={onRefresh}
            disabled={isRefreshing}
            activeOpacity={0.75}
            accessibilityLabel="Refresh current view"
            accessibilityRole="button"
          >
            <RefreshCw
              size={17}
              color={isRefreshing ? '#94A3B8' : '#2A4540'}
              strokeWidth={2.2}
            />
          </TouchableOpacity>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  topHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    backgroundColor: '#F4F8F6',
    zIndex: 10,
  },
  logoSlot: {
    justifyContent: 'center',
  },
  headerLogoImage: {
    width: 96,
    height: 40,
  },
  headerActionsGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  iconCircleBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#FFFFFF',
    borderColor: '#E2ECE7',
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#102F2B',
    shadowOffset: { width: 0, height: 1.5 },
    shadowOpacity: 0.05,
    shadowRadius: 3,
    elevation: 1.5,
  },
});
