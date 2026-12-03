/**
 * HelpSupportScreen — Unified, role-aware Help & Support layout for Club Side and Player Side.
 *
 * Composes:
 * - Standardized AppHeader ("Help & Support", back navigation, zero clutter)
 * - Level-1 SegmentedTabs ("Knowledge Base" | "Support Tickets")
 * - KnowledgeBaseSection (search, topic grid, grouped FAQs, guides, legal links)
 * - RequesterSupportSection (role-isolated tickets, new ticket form, conversation modal)
 */

import React, { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';

import { AppHeader } from '@/components/AppHeader';
import { Screen } from '@/components/Screen';
import { SegmentedTabs } from '@/components/SegmentedTabs';
import { Colors, Spacing } from '@/theme';
import { KnowledgeBaseSection } from './KnowledgeBaseSection';
import { RequesterSupportSection } from './RequesterSupportSection';

export interface HelpSupportScreenProps {
  mode: 'club' | 'player';
  clubId?: string | null;
  clubName?: string | null;
}

type MainTab = 'kb' | 'tickets';

const MAIN_TABS: { key: MainTab; label: string }[] = [
  { key: 'kb', label: 'Knowledge Base' },
  { key: 'tickets', label: 'Support Tickets' },
];

export function HelpSupportScreen({
  mode,
  clubId = null,
  clubName = null,
}: HelpSupportScreenProps) {
  const params = useLocalSearchParams<{ tab?: string; subtab?: string }>();

  const initialMainTab: MainTab =
    params.tab === 'tickets' ? 'tickets' : 'kb';
  const initialTicketSubTab =
    params.subtab === 'submit' ? 'submit' : 'tickets';

  const [activeTab, setActiveTab] = useState<MainTab>(initialMainTab);
  const [submitSignal, setSubmitSignal] = useState(0);

  useEffect(() => {
    if (params.tab === 'tickets') {
      setActiveTab('tickets');
    } else if (params.tab === 'kb' || params.tab === 'faqs') {
      setActiveTab('kb');
    }
    if (params.subtab === 'submit') {
      setActiveTab('tickets');
      setSubmitSignal((n) => n + 1);
    }
  }, [params.tab, params.subtab]);

  const handleOpenNewTicket = () => {
    setActiveTab('tickets');
    setSubmitSignal((n) => n + 1);
  };

  return (
    <Screen safeArea edges={['left', 'right']}>
      <AppHeader
        title="Help & Support"
        showBack={true}
        showMenu={false}
        fallbackRoute={
          mode === 'club' ? '/club-portal/settings' : '/player/profile'
        }
      />

      {/* Level-1 Main Segmented Navigation */}
      <View style={styles.navBar}>
        <View style={styles.navInner}>
          <SegmentedTabs
            tabs={MAIN_TABS}
            activeTab={activeTab}
            onTabChange={setActiveTab}
          />
        </View>
      </View>

      {/* Active Workspace */}
      <View style={styles.body}>
        {activeTab === 'kb' ? (
          <KnowledgeBaseSection
            mode={mode}
            clubName={clubName}
            onContactSupport={handleOpenNewTicket}
          />
        ) : (
          <RequesterSupportSection
            mode={mode}
            defaultClubId={mode === 'club' ? clubId : null}
            clubName={mode === 'club' ? clubName : null}
            initialSubTab={initialTicketSubTab}
            subTabSignal={submitSignal}
          />
        )}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  navBar: {
    backgroundColor: Colors.background.primary,
    paddingHorizontal: Spacing[4],
    paddingTop: Spacing[3],
    paddingBottom: Spacing[2],
  },
  navInner: {
    width: '100%',
    maxWidth: 680,
    alignSelf: 'center',
  },
  body: {
    flex: 1,
  },
});
