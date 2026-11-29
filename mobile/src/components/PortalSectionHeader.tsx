/**
 * PortalSectionHeader — Standardized top header across Player and Club sections.
 *
 * Matches the Player Side Tournaments reference header:
 * - Pure white (#FFFFFF) bar with 1px #E2E8F0 bottom border
 * - Safe-area top padding (insets.top + 6)
 * - Left: 38x38 borderless Hamburger Menu button (or Back arrow when showBack=true)
 * - Center/Left: Bold #0F2E28 22px title (weight 800, -0.3 tracking) + optional compact subtitle
 * - Right: Optional page-specific action (e.g. Club Create button or Player Tournaments Bell)
 */

import React from 'react';
import {
  StyleProp,
  StyleSheet,
  TouchableOpacity,
  View,
  ViewStyle,
} from 'react-native';
import { usePathname, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ArrowLeft, Menu } from 'lucide-react-native';

import { AppText } from './AppText';
import { useDrawerStore } from '@/navigation';
import { safeGoBack } from '@/utils';

export interface PortalSectionHeaderProps {
  title: string;
  subtitle?: string;
  showMenu?: boolean;
  showBack?: boolean;
  onBack?: () => void;
  fallbackRoute?: string;
  rightElement?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}

export function PortalSectionHeader({
  title,
  subtitle,
  showMenu = true,
  showBack = false,
  onBack,
  fallbackRoute,
  rightElement,
  style,
}: PortalSectionHeaderProps) {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const pathname = usePathname();
  const openDrawer = useDrawerStore((s) => s.openDrawer);

  const resolvedFallback =
    fallbackRoute ||
    (pathname.startsWith('/club-portal')
      ? '/club-portal'
      : pathname.startsWith('/platform')
        ? '/platform'
        : '/player');

  const handleBackPress = () => {
    if (onBack) {
      onBack();
      return;
    }
    safeGoBack(router, resolvedFallback);
  };

  return (
    <View style={[styles.headerContainer, { paddingTop: insets.top + 6 }, style]}>
      <View style={[styles.headerInner, !!subtitle && styles.headerInnerWithSubtitle]}>
        {showBack ? (
          <TouchableOpacity
            style={styles.headerIconButton}
            onPress={handleBackPress}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            accessibilityLabel="Go back"
            accessibilityRole="button"
          >
            <ArrowLeft size={22} color="#0F2E28" strokeWidth={2.2} />
          </TouchableOpacity>
        ) : showMenu ? (
          <TouchableOpacity
            style={styles.headerIconButton}
            onPress={openDrawer}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            accessibilityLabel="Open navigation menu"
            accessibilityRole="button"
          >
            <Menu size={24} color="#0F2E28" strokeWidth={2.2} />
          </TouchableOpacity>
        ) : (
          <View style={styles.headerIconButton} />
        )}

        <View
          style={[
            styles.headerTitleContainer,
            !!rightElement && styles.headerTitleWithRight,
          ]}
        >
          <AppText
            variant="title"
            bold
            numberOfLines={2}
            style={styles.headerTitle}
          >
            {title}
          </AppText>
          {subtitle ? (
            <AppText
              variant="caption"
              numberOfLines={1}
              style={styles.headerSubtitle}
            >
              {subtitle}
            </AppText>
          ) : null}
        </View>

        {rightElement ? (
          <View style={styles.headerRightGroup}>{rightElement}</View>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  headerContainer: {
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    zIndex: 10,
  },
  headerInner: {
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    justifyContent: 'space-between',
    width: '100%',
  },
  headerInnerWithSubtitle: {
    paddingVertical: 6,
  },
  headerIconButton: {
    width: 38,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
    flexShrink: 0,
  },
  headerTitleContainer: {
    flex: 1,
    minWidth: 0,
    marginLeft: 8,
    justifyContent: 'center',
  },
  headerTitleWithRight: {
    marginRight: 10,
  },
  headerTitle: {
    fontSize: 22,
    fontWeight: '800',
    color: '#0F2E28',
    letterSpacing: -0.3,
    lineHeight: 26,
  },
  headerSubtitle: {
    fontSize: 12,
    lineHeight: 15,
    color: '#64748B',
    marginTop: 1,
  },
  headerRightGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 0,
  },
});
