/**
 * RequesterSupportSection — Redesigned Support Ticket management & submission
 * workspace shared consistently across Club Side and Player Side.
 *
 * Features:
 * - Clean underline Level-2 navigation (My Tickets | New Ticket)
 * - Club Side facility context isolation + Player Side optional club selector
 * - Restrained status filters with accurate aggregate counts
 * - Compact ticket cards displaying Subject, ID, Category, Status, Priority, Created & Updated dates
 * - Keyboard-safe New Ticket form using shared Input & SelectPickerInput primitives
 * - Full TicketConversationModal with loading/error states and reply/reopen support
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AlertCircle,
  Building2,
  CheckCircle2,
  ChevronRight,
  LifeBuoy,
  MessageSquare,
  Plus,
  RefreshCw,
  Send,
  Tag,
  X,
} from 'lucide-react-native';

import { AppText } from '@/components/AppText';
import { Badge } from '@/components/Badge';
import { Button } from '@/components/Button';
import { Input } from '@/components/Input';
import { SelectPickerInput, SelectPickerOption } from '@/components/SelectPickerInput';
import {
  clubsApi,
  PlatformSupportTicketDetailResponse,
  PlatformSupportTicketItem,
  supportApi,
} from '@/services/api';
import { Colors, Radius, Spacing, getBottomNavPadding } from '@/theme';
import {
  getPriorityAccent,
  getTicketStatusBadgeVariant,
  TicketConversationModal,
} from './TicketConversationModal';

export interface RequesterSupportSectionProps {
  defaultClubId?: string | null;
  clubName?: string | null;
  mode?: 'player' | 'club';
  initialSubTab?: 'tickets' | 'submit';
  subTabSignal?: number;
}

const CONTENT_MAX_WIDTH = 680;
const NONE_CLUB_VALUE = '__none__';

const PLAYER_CATEGORIES: SelectPickerOption[] = [
  { value: 'booking', label: 'Court Booking', subtitle: 'Court reservations, slots & cancellations' },
  { value: 'membership', label: 'Membership & Plans', subtitle: 'Club plans, renewals & member pricing' },
  { value: 'billing', label: 'Billing & Payments', subtitle: 'Receipts, charges & refund inquiries' },
  { value: 'tournament', label: 'Tournaments & Leagues', subtitle: 'Registrations, schedules & standings' },
  { value: 'account', label: 'Account & Login', subtitle: 'Profile, rating & sign-in assistance' },
  { value: 'technical', label: 'Technical Bug / App', subtitle: 'App glitches or unexpected errors' },
  { value: 'facility', label: 'Club Facility & Ops', subtitle: 'Facility details or on-site court issues' },
  { value: 'general', label: 'General Inquiry', subtitle: 'Other player questions' },
  { value: 'other', label: 'Other' },
];

const CLUB_CATEGORIES: SelectPickerOption[] = [
  { value: 'facility', label: 'Club Facility & Ops', subtitle: 'Courts, hours, maintenance & staff access' },
  { value: 'booking', label: 'Court Booking', subtitle: 'Player bookings, rules & calendar conflicts' },
  { value: 'billing', label: 'Billing & Payments', subtitle: 'Payouts, payment gateway & refunds' },
  { value: 'membership', label: 'Membership & Plans', subtitle: 'Club plans, renewals & member management' },
  { value: 'tournament', label: 'Tournaments & Leagues', subtitle: 'Draws, brackets, leagues & scoring' },
  { value: 'technical', label: 'Technical Bug / App', subtitle: 'Platform bugs or performance issues' },
  { value: 'account', label: 'Account & Login', subtitle: 'Staff login & permission issues' },
  { value: 'general', label: 'General Inquiry', subtitle: 'General platform questions' },
  { value: 'other', label: 'Other' },
];

const PRIORITIES = [
  { key: 'low', label: 'Low' },
  { key: 'medium', label: 'Medium' },
  { key: 'high', label: 'High' },
  { key: 'urgent', label: 'Urgent' },
] as const;

const STATUS_TABS = [
  { key: 'all', label: 'All' },
  { key: 'open', label: 'Open' },
  { key: 'in_progress', label: 'In Progress' },
  { key: 'waiting_for_requester', label: 'Action Needed' },
  { key: 'resolved', label: 'Resolved' },
  { key: 'closed', label: 'Closed' },
] as const;

function formatShortDate(isoString?: string | null): string {
  if (!isoString) return '—';
  try {
    const d = new Date(isoString);
    return d.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  } catch {
    return isoString;
  }
}

export function RequesterSupportSection({
  defaultClubId,
  clubName,
  mode = 'player',
  initialSubTab = 'tickets',
  subTabSignal = 0,
}: RequesterSupportSectionProps) {
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();
  const isCompactWidth = windowWidth < 360;
  const isClub = mode === 'club';

  const [activeSubTab, setActiveSubTab] = useState<'tickets' | 'submit'>(initialSubTab);

  // Allow parent (e.g. Knowledge Base "New Ticket" CTA) to switch cleanly to New Ticket
  const lastSignalRef = useRef(subTabSignal);
  useEffect(() => {
    if (subTabSignal !== lastSignalRef.current) {
      lastSignalRef.current = subTabSignal;
      if (subTabSignal > 0) {
        setActiveSubTab('submit');
        setFormError(null);
      }
    }
  }, [subTabSignal]);

  // Tickets List State
  const [tickets, setTickets] = useState<PlatformSupportTicketItem[]>([]);
  const [isLoadingTickets, setIsLoadingTickets] = useState(true);
  const [isRefreshingTickets, setIsRefreshingTickets] = useState(false);
  const [ticketError, setTicketError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [statusCounts, setStatusCounts] = useState<Record<string, number>>({});
  const [recentSuccessBanner, setRecentSuccessBanner] = useState<string | null>(null);

  // Player Related-Club Picker
  const [clubsList, setClubsList] = useState<Array<{ id: string; name: string }>>([]);
  const [isLoadingClubs, setIsLoadingClubs] = useState(false);
  const [selectedClubId, setSelectedClubId] = useState<string>(NONE_CLUB_VALUE);

  // Form State
  const [subject, setSubject] = useState('');
  const [category, setCategory] = useState(isClub ? 'facility' : 'booking');
  const [priority, setPriority] = useState('medium');
  const [description, setDescription] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [subjectError, setSubjectError] = useState<string | null>(null);
  const [descriptionError, setDescriptionError] = useState<string | null>(null);

  // Detail / Conversation Modal State
  const [detailModalVisible, setDetailModalVisible] = useState(false);
  const [activeTicketId, setActiveTicketId] = useState<string | null>(null);
  const [selectedTicket, setSelectedTicket] =
    useState<PlatformSupportTicketDetailResponse | null>(null);
  const [isLoadingDetail, setIsLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [replyMessage, setReplyMessage] = useState('');
  const [isSendingReply, setIsSendingReply] = useState(false);
  const [replyError, setReplyError] = useState<string | null>(null);

  useEffect(() => {
    if (!isClub) {
      setIsLoadingClubs(true);
      clubsApi
        .discoverPublicClubs({ page_size: 50 })
        .then((res) => {
          if (res?.items) {
            setClubsList(res.items.map((c: any) => ({ id: c.id, name: c.name })));
          }
        })
        .catch(() => {})
        .finally(() => setIsLoadingClubs(false));
    }
  }, [isClub]);

  const clubPickerOptions = useMemo<SelectPickerOption[]>(() => {
    return [
      {
        value: NONE_CLUB_VALUE,
        label: 'None / General Inquiry',
        subtitle: 'Not tied to a specific club facility',
      },
      ...clubsList.map((c) => ({
        value: c.id,
        label: c.name,
      })),
    ];
  }, [clubsList]);

  const fetchMyTickets = useCallback(
    async (isRefresh = false) => {
      if (isRefresh) {
        setIsRefreshingTickets(true);
      } else {
        setIsLoadingTickets(true);
      }
      setTicketError(null);

      try {
        const res = await supportApi.listMyTickets({
          status: statusFilter !== 'all' ? statusFilter : undefined,
          club_id: isClub ? defaultClubId || undefined : undefined,
          page: 1,
          pageSize: 50,
        });
        setTickets(res.items || []);
        setStatusCounts(res.status_counts || {});
      } catch (err: any) {
        const msg =
          err?.response?.data?.detail ||
          err?.message ||
          'Failed to load your support tickets.';
        setTicketError(msg);
      } finally {
        setIsLoadingTickets(false);
        setIsRefreshingTickets(false);
      }
    },
    [statusFilter, isClub, defaultClubId]
  );

  useEffect(() => {
    fetchMyTickets(false);
  }, [fetchMyTickets]);

  const totalTicketCount = useMemo(() => {
    const fromCounts = Object.values(statusCounts).reduce(
      (sum, val) => sum + Number(val || 0),
      0
    );
    return fromCounts > 0 ? fromCounts : tickets.length;
  }, [statusCounts, tickets.length]);

  const handleSubmitTicket = async () => {
    const trimmedSubject = subject.trim();
    const trimmedDescription = description.trim();

    let hasErr = false;
    if (trimmedSubject.length < 3) {
      setSubjectError('Enter a brief subject (at least 3 characters).');
      hasErr = true;
    } else {
      setSubjectError(null);
    }

    if (trimmedDescription.length < 5) {
      setDescriptionError('Please describe your issue (at least 5 characters).');
      hasErr = true;
    } else {
      setDescriptionError(null);
    }

    if (hasErr) {
      setFormError('Please review the highlighted fields below.');
      return;
    }

    setIsSubmitting(true);
    setFormError(null);

    const targetClubId = isClub
      ? defaultClubId || null
      : selectedClubId && selectedClubId !== NONE_CLUB_VALUE
        ? selectedClubId
        : null;

    try {
      const created = await supportApi.createTicket({
        subject: trimmedSubject,
        description: trimmedDescription,
        category,
        priority,
        club_id: targetClubId,
        source_portal: isClub ? 'club' : 'player',
      });

      setSubject('');
      setDescription('');
      setSubjectError(null);
      setDescriptionError(null);
      setCategory(isClub ? 'facility' : 'booking');
      setPriority('medium');
      if (!isClub) setSelectedClubId(NONE_CLUB_VALUE);

      setStatusFilter('all');
      setRecentSuccessBanner(
        `Ticket ${created.reference_number} submitted. Our support team has been notified.`
      );
      setActiveSubTab('tickets');
      await fetchMyTickets(true);
    } catch (err: any) {
      const msg =
        err?.response?.data?.detail || err?.message || 'Failed to submit support ticket.';
      setFormError(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  const loadTicketDetail = useCallback(async (ticketId: string) => {
    setActiveTicketId(ticketId);
    setDetailModalVisible(true);
    setIsLoadingDetail(true);
    setDetailError(null);
    setReplyError(null);
    setReplyMessage('');

    try {
      const detail = await supportApi.getMyTicket(ticketId);
      setSelectedTicket(detail);
    } catch (err: any) {
      const msg =
        err?.response?.data?.detail ||
        err?.message ||
        'Failed to load ticket conversation.';
      setDetailError(msg);
      setSelectedTicket(null);
    } finally {
      setIsLoadingDetail(false);
    }
  }, []);

  const handleCloseDetailModal = () => {
    setDetailModalVisible(false);
    setSelectedTicket(null);
    setDetailError(null);
    setReplyError(null);
    setReplyMessage('');
  };

  const handleSendRequesterReply = async () => {
    if (!selectedTicket || !replyMessage.trim() || isSendingReply) return;

    setIsSendingReply(true);
    setReplyError(null);

    try {
      const updated = await supportApi.replyToTicket(
        selectedTicket.id,
        replyMessage.trim()
      );
      setSelectedTicket(updated);
      setReplyMessage('');
      fetchMyTickets(true);
    } catch (err: any) {
      const msg = err?.response?.data?.detail || err?.message || 'Failed to send reply.';
      setReplyError(msg);
    } finally {
      setIsSendingReply(false);
    }
  };

  const categoryOptions = isClub ? CLUB_CATEGORIES : PLAYER_CATEGORIES;
  const bottomScrollSpace = getBottomNavPadding(insets.bottom) + 32;

  return (
    <View style={styles.root}>
      {/* Level-2 Sub-Navigation (Underline tabs — visually distinct from Level-1 SegmentedTabs) */}
      <View style={styles.subNavWrapper}>
        <View style={styles.subNavInner}>
          <TouchableOpacity
            style={[styles.subNavTab, activeSubTab === 'tickets' && styles.subNavTabActive]}
            onPress={() => setActiveSubTab('tickets')}
            activeOpacity={0.75}
            accessibilityRole="tab"
            accessibilityState={{ selected: activeSubTab === 'tickets' }}
          >
            <MessageSquare
              size={15}
              color={activeSubTab === 'tickets' ? Colors.brand.primary : Colors.text.secondary}
              strokeWidth={2}
            />
            <AppText
              style={[
                styles.subNavLabel,
                activeSubTab === 'tickets' && styles.subNavLabelActive,
              ]}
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
            onPress={() => {
              setActiveSubTab('submit');
              setFormError(null);
            }}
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
            >
              New Ticket
            </AppText>
          </TouchableOpacity>
        </View>
      </View>

      {/* SUB-VIEW A: MY TICKETS */}
      {activeSubTab === 'tickets' ? (
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={[
            styles.scrollContent,
            { paddingBottom: bottomScrollSpace },
          ]}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={isRefreshingTickets}
              onRefresh={() => fetchMyTickets(true)}
              tintColor={Colors.brand.primary}
              colors={[Colors.brand.primary]}
            />
          }
        >
          <View style={styles.innerContainer}>
            {/* Club Facility Context Strip on Club Side */}
            {isClub ? (
              <View style={styles.clubScopeStrip}>
                <View style={styles.clubScopeLeft}>
                  <Building2 size={14} color={Colors.brand.primary} strokeWidth={2} />
                  <AppText style={styles.clubScopeText} numberOfLines={1}>
                    {clubName || 'Active Club Facility'}
                  </AppText>
                </View>
                <AppText style={styles.clubScopeCaption}>Club Support</AppText>
              </View>
            ) : null}

            {/* Post-Submission Success Confirmation */}
            {recentSuccessBanner ? (
              <View style={styles.successBanner}>
                <CheckCircle2 size={16} color={Colors.status.success} />
                <AppText style={styles.successBannerText}>{recentSuccessBanner}</AppText>
                <Pressable
                  onPress={() => setRecentSuccessBanner(null)}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel="Dismiss confirmation"
                >
                  <X size={15} color={Colors.brand.primaryDark} />
                </Pressable>
              </View>
            ) : null}

            {/* Status Filter Strip */}
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.filterStripContent}
            >
              {STATUS_TABS.map((tab) => {
                const count =
                  tab.key === 'all' ? totalTicketCount : statusCounts[tab.key] || 0;
                const isActive = statusFilter === tab.key;
                return (
                  <TouchableOpacity
                    key={tab.key}
                    style={[styles.filterChip, isActive && styles.filterChipActive]}
                    onPress={() => setStatusFilter(tab.key)}
                    activeOpacity={0.75}
                    accessibilityRole="button"
                    accessibilityState={{ selected: isActive }}
                  >
                    <AppText
                      style={[
                        styles.filterChipText,
                        isActive && styles.filterChipTextActive,
                      ]}
                    >
                      {tab.label}
                      {count > 0 ? ` (${count})` : ''}
                    </AppText>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>

            {/* Tickets List / Loading / Error / Empty */}
            {isLoadingTickets && !isRefreshingTickets ? (
              <View style={styles.centerBox}>
                <ActivityIndicator size="small" color={Colors.brand.primary} />
                <AppText style={styles.stateText}>Loading support tickets...</AppText>
              </View>
            ) : ticketError ? (
              <View style={styles.errorCard}>
                <View style={styles.errorHeader}>
                  <AlertCircle size={18} color={Colors.status.error} />
                  <AppText style={styles.errorTitle}>Unable to load tickets</AppText>
                </View>
                <AppText style={styles.errorMessage}>
                  {ticketError.toLowerCase().includes('dataerror') ||
                  ticketError.toLowerCase().includes('sql') ||
                  ticketError.toLowerCase().includes('psycopg')
                    ? 'A temporary system issue occurred while loading your tickets. Please try again.'
                    : ticketError}
                </AppText>
                <Button
                  label="Retry"
                  variant="outline"
                  size="sm"
                  leftIcon={<RefreshCw size={14} color={Colors.text.primary} />}
                  onPress={() => fetchMyTickets(false)}
                />
              </View>
            ) : tickets.length === 0 ? (
              <View style={styles.emptyCard}>
                <View style={styles.emptyIconBox}>
                  <LifeBuoy size={24} color={Colors.brand.primary} strokeWidth={1.8} />
                </View>
                <AppText style={styles.emptyTitle}>
                  {statusFilter !== 'all'
                    ? 'No matching tickets'
                    : 'No support tickets yet'}
                </AppText>
                <AppText style={styles.emptyDesc}>
                  {statusFilter !== 'all'
                    ? 'There are no tickets with this status. Try another filter.'
                    : isClub
                      ? 'Submit a ticket whenever your club team needs billing, facility, or technical support.'
                      : 'Have a question about a booking, payment, or membership? Submit a ticket anytime.'}
                </AppText>
                <Button
                  label={
                    statusFilter !== 'all' ? 'Show All Tickets' : 'Create Support Ticket'
                  }
                  variant={statusFilter !== 'all' ? 'outline' : 'primary'}
                  size="sm"
                  onPress={() => {
                    if (statusFilter !== 'all') {
                      setStatusFilter('all');
                    } else {
                      setActiveSubTab('submit');
                    }
                  }}
                />
              </View>
            ) : (
              <View style={styles.ticketsStack}>
                {tickets.map((t) => {
                  const isWaitingOnMe = t.status === 'waiting_for_requester';
                  return (
                    <TouchableOpacity
                      key={t.id}
                      style={[styles.ticketCard, isWaitingOnMe && styles.ticketCardAction]}
                      activeOpacity={0.78}
                      onPress={() => loadTicketDetail(t.id)}
                      accessibilityRole="button"
                      accessibilityLabel={`Open ticket ${t.reference_number}: ${t.subject}`}
                    >
                      {isWaitingOnMe ? (
                        <View style={styles.actionNotice}>
                          <AlertCircle size={13} color={Colors.status.warning} />
                          <AppText style={styles.actionNoticeText}>
                            Support replied — awaiting your response
                          </AppText>
                        </View>
                      ) : null}

                      {/* Row 1: ID + Status | Priority */}
                      <View style={styles.ticketTopRow}>
                        <View style={styles.ticketTopLeft}>
                          <View style={styles.refPill}>
                            <AppText style={styles.refPillText}>{t.reference_number}</AppText>
                          </View>
                          <Badge
                            label={
                              t.status === 'waiting_for_requester'
                                ? 'Action Needed'
                                : t.status_label
                            }
                            variant={getTicketStatusBadgeVariant(t.status)}
                            size="sm"
                          />
                        </View>

                        <View style={styles.priorityTag}>
                          <View
                            style={[
                              styles.priorityDot,
                              { backgroundColor: getPriorityAccent(t.priority) },
                            ]}
                          />
                          <AppText style={styles.priorityLabel}>{t.priority_label}</AppText>
                        </View>
                      </View>

                      {/* Row 2: Subject & Snippet */}
                      <View style={styles.ticketBodyBlock}>
                        <AppText style={styles.ticketSubject} numberOfLines={2}>
                          {t.subject}
                        </AppText>
                        <AppText style={styles.ticketSnippet} numberOfLines={2}>
                          {t.description}
                        </AppText>
                      </View>

                      {/* Optional Club Name (Player context or multi-club clarity) */}
                      {t.club_name ? (
                        <View style={styles.ticketClubRow}>
                          <Building2 size={12} color={Colors.text.secondary} />
                          <AppText style={styles.ticketClubText} numberOfLines={1}>
                            {t.club_name}
                          </AppText>
                        </View>
                      ) : null}

                      {/* Footer Metadata */}
                      <View style={styles.ticketFooter}>
                        <View style={styles.ticketMetaTop}>
                          <View style={styles.metaChip}>
                            <Tag size={12} color={Colors.text.secondary} />
                            <AppText style={styles.metaChipText} numberOfLines={1}>
                              {t.category_label}
                            </AppText>
                          </View>
                          <View style={styles.metaReplies}>
                            <MessageSquare size={12} color={Colors.text.secondary} />
                            <AppText style={styles.metaRepliesText}>
                              {t.messages_count}{' '}
                              {t.messages_count === 1 ? 'reply' : 'replies'}
                            </AppText>
                          </View>
                        </View>

                        <View style={styles.ticketDateRow}>
                          <AppText style={styles.ticketDateText} numberOfLines={2}>
                            Created {formatShortDate(t.created_at)} · Updated{' '}
                            {formatShortDate(t.updated_at)}
                          </AppText>
                          <ChevronRight size={15} color={Colors.text.tertiary} />
                        </View>
                      </View>
                    </TouchableOpacity>
                  );
                })}
              </View>
            )}
          </View>
        </ScrollView>
      ) : (
        /* SUB-VIEW B: NEW TICKET FORM */
        <KeyboardAvoidingView
          style={styles.keyboardWrap}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <ScrollView
            style={styles.scroll}
            contentContainerStyle={[
              styles.scrollContent,
              { paddingBottom: bottomScrollSpace },
            ]}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            <View style={styles.innerContainer}>
              <View style={styles.formCard}>
                <View style={styles.formTitleBlock}>
                  <AppText style={styles.formTitle}>Submit a Support Ticket</AppText>
                  <AppText style={styles.formSubtitle}>
                    {isClub
                      ? 'Send an operational or billing request directly to platform support.'
                      : 'Provide details below and our support team will follow up in this thread.'}
                  </AppText>
                </View>

                {formError ? (
                  <View style={styles.formErrorBox}>
                    <AlertCircle size={15} color={Colors.status.error} />
                    <AppText style={styles.formErrorText}>{formError}</AppText>
                  </View>
                ) : null}

                {/* Subject */}
                <Input
                  label="Subject *"
                  placeholder={
                    isClub
                      ? 'e.g. Court payout status or staff role issue'
                      : 'e.g. Refund question for Sunday court booking'
                  }
                  value={subject}
                  onChangeText={(txt) => {
                    setSubject(txt);
                    if (subjectError && txt.trim().length >= 3) setSubjectError(null);
                  }}
                  error={subjectError || undefined}
                  maxLength={255}
                  editable={!isSubmitting}
                  autoCapitalize="sentences"
                />

                {/* Category */}
                <SelectPickerInput
                  label="Category"
                  value={category}
                  options={categoryOptions}
                  onChange={setCategory}
                  modalTitle="Select Support Category"
                  leadingIcon={<Tag size={16} color={Colors.text.secondary} />}
                  disabled={isSubmitting}
                />

                {/* Priority (4-col on >=360px, clean 2x2 wrap on 320px to prevent truncation) */}
                <View style={styles.fieldGroup}>
                  <AppText style={styles.fieldLabel}>Priority</AppText>
                  <View
                    style={[
                      styles.priorityGrid,
                      isCompactWidth && styles.priorityGridCompact,
                    ]}
                  >
                    {PRIORITIES.map((pri) => {
                      const isActive = priority === pri.key;
                      const dotColor = getPriorityAccent(pri.key);
                      return (
                        <TouchableOpacity
                          key={pri.key}
                          style={[
                            styles.priorityOption,
                            isCompactWidth ? styles.priorityOptionCompact : styles.priorityOptionFlex,
                            isActive && styles.priorityOptionActive,
                          ]}
                          onPress={() => setPriority(pri.key)}
                          disabled={isSubmitting}
                          activeOpacity={0.75}
                          accessibilityRole="button"
                          accessibilityState={{ selected: isActive }}
                        >
                          <View
                            style={[styles.priorityDotSmall, { backgroundColor: dotColor }]}
                          />
                          <AppText
                            style={[
                              styles.priorityOptionText,
                              isActive && styles.priorityOptionTextActive,
                            ]}
                            numberOfLines={1}
                          >
                            {pri.label}
                          </AppText>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </View>

                {/* Club / Facility Context */}
                {isClub ? (
                  <View style={styles.fieldGroup}>
                    <AppText style={styles.fieldLabel}>Club Facility</AppText>
                    <View style={styles.lockedClubBox}>
                      <Building2 size={16} color={Colors.brand.primary} strokeWidth={2} />
                      <AppText style={styles.lockedClubText} numberOfLines={1}>
                        {clubName || 'Active Club Facility'}
                      </AppText>
                      <AppText style={styles.lockedClubHint}>Linked</AppText>
                    </View>
                  </View>
                ) : (
                  <SelectPickerInput
                    label="Related Club (Optional)"
                    value={selectedClubId}
                    options={clubPickerOptions}
                    onChange={setSelectedClubId}
                    placeholder="None / General Inquiry"
                    modalTitle="Select Related Club"
                    leadingIcon={<Building2 size={16} color={Colors.text.secondary} />}
                    isLoading={isLoadingClubs}
                    loadingMessage="Loading clubs..."
                    disabled={isSubmitting}
                  />
                )}

                {/* Description */}
                <View style={styles.descriptionWrap}>
                  <Input
                    label="Description *"
                    placeholder="Include relevant dates, court names, transaction IDs, or steps to reproduce..."
                    multiline
                    numberOfLines={5}
                    value={description}
                    onChangeText={(txt) => {
                      setDescription(txt);
                      if (descriptionError && txt.trim().length >= 5) {
                        setDescriptionError(null);
                      }
                    }}
                    error={descriptionError || undefined}
                    maxLength={5000}
                    editable={!isSubmitting}
                    autoCapitalize="sentences"
                    style={styles.descriptionInput}
                  />
                  <AppText style={styles.charCounter}>
                    {description.length} / 5000
                  </AppText>
                </View>

                {/* Accessible Submit Action inside Scrollable Flow */}
                <View style={styles.submitBtnWrap}>
                  <Button
                    label={isSubmitting ? 'Submitting Ticket...' : 'Submit Support Ticket'}
                    variant="primary"
                    size="md"
                    leftIcon={<Send size={15} color={Colors.white} />}
                    loading={isSubmitting}
                    disabled={isSubmitting}
                    onPress={handleSubmitTicket}
                  />
                </View>
              </View>
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      )}

      {/* Ticket Detail & Conversation Modal */}
      <TicketConversationModal
        visible={detailModalVisible}
        ticket={selectedTicket}
        isLoading={isLoadingDetail}
        loadError={detailError}
        onRetryLoad={() => {
          if (activeTicketId) loadTicketDetail(activeTicketId);
        }}
        onClose={handleCloseDetailModal}
        replyMessage={replyMessage}
        onChangeReplyMessage={setReplyMessage}
        isSendingReply={isSendingReply}
        replyError={replyError}
        onSendReply={handleSendRequesterReply}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  subNavWrapper: {
    backgroundColor: Colors.surface.default,
    borderBottomWidth: 1,
    borderBottomColor: Colors.surface.border,
    paddingHorizontal: Spacing[4],
  },
  subNavInner: {
    width: '100%',
    maxWidth: CONTENT_MAX_WIDTH,
    alignSelf: 'center',
    flexDirection: 'row',
  },
  subNavTab: {
    flex: 1,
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
    fontWeight: '600',
    color: Colors.text.secondary,
  },
  subNavLabelActive: {
    color: Colors.brand.primary,
    fontWeight: '700',
  },
  countPill: {
    minWidth: 20,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 6,
    backgroundColor: Colors.background.primary,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  countPillActive: {
    backgroundColor: Colors.brand.primaryLight,
    borderColor: '#CBE7D5',
  },
  countPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.text.secondary,
  },
  countPillTextActive: {
    color: Colors.brand.primaryDark,
  },
  keyboardWrap: {
    flex: 1,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: Spacing[4],
    paddingTop: Spacing[3.5],
  },
  innerContainer: {
    width: '100%',
    maxWidth: CONTENT_MAX_WIDTH,
    alignSelf: 'center',
    gap: Spacing[3],
  },
  clubScopeStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    backgroundColor: Colors.surface.default,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    borderRadius: Radius.md,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  clubScopeLeft: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  clubScopeText: {
    flex: 1,
    fontSize: 13,
    fontWeight: '600',
    color: Colors.text.primary,
  },
  clubScopeCaption: {
    fontSize: 11.5,
    fontWeight: '600',
    color: Colors.brand.primary,
    flexShrink: 0,
  },
  successBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: Colors.status.successBg,
    borderWidth: 1,
    borderColor: '#CBE7D5',
    borderRadius: Radius.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  successBannerText: {
    flex: 1,
    fontSize: 12.5,
    fontWeight: '600',
    color: Colors.brand.primaryDark,
    lineHeight: 18,
  },
  filterStripContent: {
    gap: 7,
    paddingVertical: 2,
    paddingRight: 4,
  },
  filterChip: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: Radius.md,
    backgroundColor: Colors.surface.default,
    borderWidth: 1,
    borderColor: Colors.surface.border,
  },
  filterChipActive: {
    backgroundColor: Colors.brand.primaryLight,
    borderColor: Colors.brand.primary,
  },
  filterChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.text.secondary,
  },
  filterChipTextActive: {
    color: Colors.brand.primaryDark,
    fontWeight: '700',
  },
  centerBox: {
    paddingVertical: Spacing[8],
    alignItems: 'center',
    gap: 8,
  },
  stateText: {
    fontSize: 13,
    color: Colors.text.secondary,
  },
  errorCard: {
    backgroundColor: Colors.surface.default,
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: Radius.lg,
    padding: Spacing[4],
    alignItems: 'flex-start',
    gap: 10,
  },
  errorHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  errorTitle: {
    fontSize: 14.5,
    fontWeight: '700',
    color: Colors.status.error,
  },
  errorMessage: {
    fontSize: 13,
    color: Colors.text.secondary,
    lineHeight: 19,
  },
  emptyCard: {
    backgroundColor: Colors.surface.default,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    borderRadius: Radius.lg,
    paddingVertical: Spacing[6],
    paddingHorizontal: Spacing[4],
    alignItems: 'center',
    gap: 8,
  },
  emptyIconBox: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: Colors.brand.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: Colors.text.primary,
    textAlign: 'center',
  },
  emptyDesc: {
    fontSize: 13,
    lineHeight: 19,
    color: Colors.text.secondary,
    textAlign: 'center',
    maxWidth: 340,
    marginBottom: 4,
  },
  ticketsStack: {
    gap: 10,
  },
  ticketCard: {
    backgroundColor: Colors.surface.default,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    borderRadius: Radius.lg,
    padding: 14,
    gap: 10,
  },
  ticketCardAction: {
    borderColor: '#F5D08A',
  },
  actionNotice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: Colors.status.warningBg,
    borderRadius: Radius.sm,
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  actionNoticeText: {
    flex: 1,
    fontSize: 11.5,
    fontWeight: '600',
    color: Colors.status.warning,
  },
  ticketTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
  },
  ticketTopLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  refPill: {
    backgroundColor: Colors.background.primary,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    borderRadius: Radius.sm,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  refPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.text.primary,
  },
  priorityTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  priorityDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  priorityDotSmall: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  priorityLabel: {
    fontSize: 11.5,
    fontWeight: '600',
    color: Colors.text.secondary,
  },
  ticketBodyBlock: {
    gap: 3,
  },
  ticketSubject: {
    fontSize: 15,
    fontWeight: '700',
    color: Colors.text.primary,
    lineHeight: 20,
  },
  ticketSnippet: {
    fontSize: 13,
    color: Colors.text.secondary,
    lineHeight: 18,
  },
  ticketClubRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  ticketClubText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '600',
    color: Colors.brand.primary,
  },
  ticketFooter: {
    borderTopWidth: 1,
    borderTopColor: Colors.surface.borderLight,
    paddingTop: 9,
    gap: 6,
  },
  ticketMetaTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  metaChip: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  metaChipText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '500',
    color: Colors.text.secondary,
  },
  metaReplies: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    flexShrink: 0,
  },
  metaRepliesText: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.text.secondary,
  },
  ticketDateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  ticketDateText: {
    flex: 1,
    fontSize: 11.5,
    color: Colors.text.secondary,
  },
  formCard: {
    backgroundColor: Colors.surface.default,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    borderRadius: Radius.lg,
    padding: Spacing[4],
    gap: Spacing[3.5],
  },
  formTitleBlock: {
    gap: 3,
    paddingBottom: 4,
    borderBottomWidth: 1,
    borderBottomColor: Colors.surface.borderLight,
  },
  formTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: Colors.text.primary,
  },
  formSubtitle: {
    fontSize: 13,
    color: Colors.text.secondary,
    lineHeight: 18,
  },
  formErrorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: Colors.status.errorBg,
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: Radius.md,
    padding: 10,
  },
  formErrorText: {
    flex: 1,
    fontSize: 12.5,
    fontWeight: '600',
    color: Colors.status.error,
  },
  fieldGroup: {
    gap: Spacing[1.5],
  },
  fieldLabel: {
    fontSize: 13.5,
    fontWeight: '600',
    color: Colors.text.primary,
  },
  priorityGrid: {
    flexDirection: 'row',
    gap: 6,
  },
  priorityGridCompact: {
    flexWrap: 'wrap',
  },
  priorityOption: {
    minHeight: 40,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    backgroundColor: Colors.surface.default,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    borderRadius: Radius.md,
    paddingHorizontal: 6,
  },
  priorityOptionFlex: {
    flex: 1,
    minWidth: 0,
  },
  priorityOptionCompact: {
    flexBasis: '47%',
    flexGrow: 1,
    flexShrink: 0,
  },
  priorityOptionActive: {
    backgroundColor: Colors.brand.primaryLight,
    borderColor: Colors.brand.primary,
    borderWidth: 1.5,
  },
  priorityOptionText: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.text.secondary,
  },
  priorityOptionTextActive: {
    color: Colors.brand.primaryDark,
    fontWeight: '700',
  },
  lockedClubBox: {
    height: 46,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    backgroundColor: Colors.background.primary,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    borderRadius: Radius.lg,
    paddingHorizontal: 12,
  },
  lockedClubText: {
    flex: 1,
    fontSize: 13.5,
    fontWeight: '600',
    color: Colors.text.primary,
  },
  lockedClubHint: {
    fontSize: 11.5,
    fontWeight: '600',
    color: Colors.brand.primary,
    flexShrink: 0,
  },
  descriptionWrap: {
    gap: 4,
  },
  descriptionInput: {
    minHeight: 118,
  },
  charCounter: {
    alignSelf: 'flex-end',
    fontSize: 11,
    color: Colors.text.tertiary,
  },
  submitBtnWrap: {
    paddingTop: 4,
  },
});
