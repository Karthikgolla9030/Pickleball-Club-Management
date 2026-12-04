/**
 * HelpSupportScreen — Unified, role-aware Help & Support layout for Club Side and Player Side.
 *
 * Composes:
 * - Standardized AppHeader ("Help & Support", "Find answers and get assistance", back navigation)
 * - Level-1 SegmentedTabs ("Knowledge Base" | "Support Tickets")
 * - KnowledgeBaseSection (search, stacked categories, category detail view, fixed bottom CTA)
 * - RequesterSupportSection (role-isolated tickets, new ticket form, conversation modal)
 */

import React, { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';

import { AppHeader } from '@/components/AppHeader';
import { Screen } from '@/components/Screen';
import { Colors, Spacing } from '@/theme';
import { KnowledgeBaseSection } from './KnowledgeBaseSection';
import { RequesterSupportSection } from './RequesterSupportSection';
import { SupportMainTabs, TicketSubTab } from './SupportNavigation';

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
  const [selectedCategoryId, setSelectedCategoryId] = useState<string | null>(null);
  const [ticketSubTabIntent, setTicketSubTabIntent] = useState<TicketSubTab>(
    initialTicketSubTab
  );
  const [activeTicketSubTab, setActiveTicketSubTab] = useState<TicketSubTab>(
    initialTicketSubTab
  );
  const [submitSignal, setSubmitSignal] = useState(0);

  useEffect(() => {
    if (params.tab === 'tickets') {
      setActiveTab('tickets');
    } else if (params.tab === 'kb' || params.tab === 'faqs') {
      setActiveTab('kb');
    }
    if (params.subtab === 'submit') {
      setTicketSubTabIntent('submit');
      setActiveTicketSubTab('submit');
      setActiveTab('tickets');
      setSubmitSignal((n) => n + 1);
    }
  }, [params.tab, params.subtab]);

  const handleTabChange = (tab: MainTab) => {
    if (tab === 'tickets') {
      setTicketSubTabIntent('tickets');
      setActiveTicketSubTab('tickets');
    }
    setActiveTab(tab);
  };

  const handleOpenNewTicket = () => {
    setTicketSubTabIntent('submit');
    setActiveTicketSubTab('submit');
    setActiveTab('tickets');
    setSubmitSignal((n) => n + 1);
  };

  const isCategoryDetailOpen = activeTab === 'kb' && selectedCategoryId !== null;
  const isNewTicketView = activeTab === 'tickets' && activeTicketSubTab === 'submit';

  return (
    <Screen safeArea edges={['left', 'right']}>
      <AppHeader
        title={isNewTicketView ? 'New Support Ticket' : 'Help & Support'}
        subtitle={
          isNewTicketView
            ? 'Submit an issue or inquiry to our support team'
            : 'Find answers and get assistance'
        }
        showBack={true}
        showMenu={false}
        onBack={
          isCategoryDetailOpen
            ? () => setSelectedCategoryId(null)
            : undefined
        }
        fallbackRoute={
          mode === 'club' ? '/club-portal/profile' : '/player/profile'
        }
      />

      {/* Level-1 Main Segmented Navigation */}
      <View style={styles.navBar}>
        <View style={styles.navInner}>
          <SupportMainTabs
            tabs={MAIN_TABS}
            activeTab={activeTab}
            onTabChange={handleTabChange}
          />
        </View>
      </View>

      {/* Active Workspace */}
      <View style={styles.body}>
        {activeTab === 'kb' ? (
          <KnowledgeBaseSection
            mode={mode}
            clubName={clubName}
            selectedCategoryId={selectedCategoryId}
            onSelectCategory={setSelectedCategoryId}
            onContactSupport={handleOpenNewTicket}
          />
        ) : (
          <RequesterSupportSection
            mode={mode}
            defaultClubId={mode === 'club' ? clubId : null}
            clubName={mode === 'club' ? clubName : null}
            initialSubTab={ticketSubTabIntent}
            subTabSignal={submitSignal}
            onSubTabChange={setActiveTicketSubTab}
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
    paddingBottom: Spacing[2.5],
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
