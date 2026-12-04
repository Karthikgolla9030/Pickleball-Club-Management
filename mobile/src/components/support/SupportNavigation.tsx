/**
 * SupportNavigation — Shared Level-1 and Level-2 navigation controls for
 * Player Side & Club Side Help & Support screens.
 *
 * Designed to stay lightweight, restrained, and legible at narrow mobile widths
 * without stacked chrome bars or oversized pill buttons.
 */

import React from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { MessageSquare, Plus } from 'lucide-react-native';

import { AppText } from '@/components/AppText';
import { Colors, Shadows } from '@/theme';

export interface SupportTabItem<T extends string> {
  key: T;
  label: string;
}

export interface SupportMainTabsProps<T extends string> {
  tabs: SupportTabItem<T>[];
  activeTab: T;
  onTabChange: (tab: T) => void;
}

/**
 * Slim segmented track for Knowledge Base | Support Tickets.
 */
export function SupportMainTabs<T extends string>({
  tabs,
  activeTab,
  onTabChange,
}: SupportMainTabsProps<T>) {
  return (
    <View style={styles.mainTrack}>
      {tabs.map((tab) => {
        const isActive = tab.key === activeTab;
        return (
          <TouchableOpacity
            key={tab.key}
            style={[styles.mainTab, isActive && styles.mainTabActive]}
            onPress={() => onTabChange(tab.key)}
            activeOpacity={0.8}
            accessibilityRole="tab"
            accessibilityLabel={tab.label}
            accessibilityState={{ selected: isActive }}
          >
            <AppText
              style={[
                styles.mainTabLabel,
                isActive ? styles.mainTabLabelActive : styles.mainTabLabelInactive,
              ]}
              numberOfLines={1}
            >
              {tab.label}
            </AppText>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

export type TicketSubTab = 'tickets' | 'submit';

export interface SupportSubNavProps {
  activeSubTab: TicketSubTab;
  onSubTabChange: (subTab: TicketSubTab) => void;
  totalTicketCount?: number;
}

/**
 * Clean underline sub-navigation inside Support Tickets (My Tickets | New Ticket).
 * Sits cleanly on page surface with a single hairline bottom border so it never
 * competes visually with the page heading or the primary submit action.
 */
export function SupportSubNav({
  activeSubTab,
  onSubTabChange,
  totalTicketCount = 0,
}: SupportSubNavProps) {
  return (
    <View style={styles.subNavContainer}>
      <View style={styles.subNavInner}>
        <TouchableOpacity
          style={[styles.subNavTab, activeSubTab === 'tickets' && styles.subNavTabActive]}
          onPress={() => onSubTabChange('tickets')}
          activeOpacity={0.75}
          accessibilityRole="tab"
          accessibilityState={{ selected: activeSubTab === 'tickets' }}
        >
          <MessageSquare
            size={14}
            color={activeSubTab === 'tickets' ? Colors.brand.primary : Colors.text.secondary}
            strokeWidth={2}
          />
          <AppText
            style={[
              styles.subNavLabel,
              activeSubTab === 'tickets' && styles.subNavLabelActive,
            ]}
            numberOfLines={1}
          >
            My Tickets
          </AppText>
          {totalTicketCount > 0 ? (
            <View
              style={[
                styles.countPill,
                activeSubTab === 'tickets' && styles.countPillActive,
              ]}
            >
              <AppText
                style={[
                  styles.countPillText,
                  activeSubTab === 'tickets' && styles.countPillTextActive,
                ]}
              >
                {totalTicketCount}
              </AppText>
            </View>
          ) : null}
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.subNavTab, activeSubTab === 'submit' && styles.subNavTabActive]}
          onPress={() => onSubTabChange('submit')}
          activeOpacity={0.75}
          accessibilityRole="tab"
          accessibilityState={{ selected: activeSubTab === 'submit' }}
        >
          <Plus
            size={15}
            color={activeSubTab === 'submit' ? Colors.brand.primary : Colors.text.secondary}
            strokeWidth={2.2}
          />
          <AppText
            style={[
              styles.subNavLabel,
              activeSubTab === 'submit' && styles.subNavLabelActive,
            ]}
            numberOfLines={1}
          >
            New Ticket
          </AppText>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const CONTENT_MAX_WIDTH = 680;

const styles = StyleSheet.create({
  mainTrack: {
    flexDirection: 'row',
    backgroundColor: '#E6EFEA',
    borderRadius: 12,
    padding: 3,
    gap: 3,
  },
  mainTab: {
    flex: 1,
    minWidth: 0,
    height: 34,
    borderRadius: 9.5,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  mainTabActive: {
    backgroundColor: Colors.brand.primary,
    ...Shadows.sm,
  },
  mainTabLabel: {
    fontSize: 13,
    letterSpacing: -0.1,
    textAlign: 'center',
  },
  mainTabLabelActive: {
    color: '#FFFFFF',
    fontWeight: '600',
  },
  mainTabLabelInactive: {
    color: '#465D57',
    fontWeight: '500',
  },
  subNavContainer: {
    backgroundColor: Colors.background.primary,
    borderBottomWidth: 1,
    borderBottomColor: '#DCE8E2',
    paddingHorizontal: 16,
  },
  subNavInner: {
    width: '100%',
    maxWidth: CONTENT_MAX_WIDTH,
    alignSelf: 'center',
    flexDirection: 'row',
    gap: 4,
  },
  subNavTab: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 11,
    borderBottomWidth: 2,
    borderBottomColor: 'transparent',
  },
  subNavTabActive: {
    borderBottomColor: Colors.brand.primary,
  },
  subNavLabel: {
    fontSize: 13.5,
    fontWeight: '500',
    color: Colors.text.secondary,
  },
  subNavLabelActive: {
    color: Colors.brand.primary,
    fontWeight: '600',
  },
  countPill: {
    minWidth: 19,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 5,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#DCE8E2',
    alignItems: 'center',
    justifyContent: 'center',
  },
  countPillActive: {
    backgroundColor: Colors.brand.primaryLight,
    borderColor: '#CBE7D5',
  },
  countPillText: {
    fontSize: 11,
    fontWeight: '600',
    color: Colors.text.secondary,
  },
  countPillTextActive: {
    color: Colors.brand.primaryDark,
    fontWeight: '700',
  },
});
