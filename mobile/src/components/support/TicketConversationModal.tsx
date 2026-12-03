/**
 * TicketConversationModal — Ticket detail view, metadata summary, conversation thread,
 * and keyboard-safe reply composer for Club Side & Player Side support tickets.
 */

import React, { useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AlertCircle,
  Building2,
  CheckCircle2,
  RefreshCw,
  Send,
  X,
} from 'lucide-react-native';

import { AppText } from '@/components/AppText';
import { Badge } from '@/components/Badge';
import { Button } from '@/components/Button';
import type { PlatformSupportTicketDetailResponse } from '@/services/api';
import { Colors, Radius, Spacing } from '@/theme';

interface TicketConversationModalProps {
  visible: boolean;
  ticket: PlatformSupportTicketDetailResponse | null;
  isLoading: boolean;
  loadError: string | null;
  onRetryLoad: () => void;
  onClose: () => void;
  replyMessage: string;
  onChangeReplyMessage: (text: string) => void;
  isSendingReply: boolean;
  replyError: string | null;
  onSendReply: () => void;
}

export function getTicketStatusBadgeVariant(
  status: string
): 'success' | 'warning' | 'info' | 'error' | 'default' {
  switch (status) {
    case 'open':
      return 'info';
    case 'in_progress':
      return 'warning';
    case 'waiting_for_requester':
      return 'warning';
    case 'resolved':
      return 'success';
    case 'closed':
      return 'default';
    default:
      return 'default';
  }
}

export function getPriorityAccent(priority: string): string {
  switch ((priority || '').toLowerCase()) {
    case 'urgent':
      return Colors.status.error;
    case 'high':
      return Colors.status.warning;
    case 'medium':
      return Colors.status.info;
    case 'low':
    default:
      return Colors.text.secondary;
  }
}

export function formatSupportDateTime(isoString?: string | null): string {
  if (!isoString) return '—';
  try {
    const d = new Date(isoString);
    return d.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  } catch {
    return isoString;
  }
}

const WEB_TEXTAREA_RESET =
  Platform.OS === 'web'
    ? ({ outlineStyle: 'none', outlineWidth: 0, boxShadow: 'none' } as any)
    : undefined;

export function TicketConversationModal({
  visible,
  ticket,
  isLoading,
  loadError,
  onRetryLoad,
  onClose,
  replyMessage,
  onChangeReplyMessage,
  isSendingReply,
  replyError,
  onSendReply,
}: TicketConversationModalProps) {
  const insets = useSafeAreaInsets();
  const [replyFocused, setReplyFocused] = useState(false);

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        style={styles.modalRoot}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        {/* Top Modal Header */}
        <View
          style={[
            styles.header,
            { paddingTop: Platform.OS === 'web' ? 14 : Math.max(insets.top, 14) },
          ]}
        >
          <View style={styles.headerInner}>
            <View style={styles.headerLeft}>
              {ticket ? (
                <>
                  <View style={styles.refRow}>
                    <View style={styles.refTag}>
                      <AppText style={styles.refTagText}>{ticket.reference_number}</AppText>
                    </View>
                    <Badge
                      label={
                        ticket.status === 'waiting_for_requester'
                          ? 'Action Needed'
                          : ticket.status_label
                      }
                      variant={getTicketStatusBadgeVariant(ticket.status)}
                      size="sm"
                    />
                  </View>
                  <AppText style={styles.subjectTitle} numberOfLines={2}>
                    {ticket.subject}
                  </AppText>
                </>
              ) : (
                <AppText style={styles.subjectTitle}>Support Ticket</AppText>
              )}
            </View>

            <Pressable
              onPress={onClose}
              style={styles.closeBtn}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Close ticket conversation"
            >
              <X size={20} color={Colors.text.primary} strokeWidth={2} />
            </Pressable>
          </View>
        </View>

        {/* Body */}
        {isLoading ? (
          <View style={styles.centerBox}>
            <ActivityIndicator size="small" color={Colors.brand.primary} />
            <AppText style={styles.stateLabel}>Loading ticket conversation...</AppText>
          </View>
        ) : loadError ? (
          <View style={styles.centerBox}>
            <View style={styles.errorCard}>
              <View style={styles.errorHeader}>
                <AlertCircle size={18} color={Colors.status.error} />
                <AppText style={styles.errorTitle}>Could not open ticket</AppText>
              </View>
              <AppText style={styles.errorDesc}>{loadError}</AppText>
              <Button
                label="Retry"
                variant="outline"
                size="sm"
                leftIcon={<RefreshCw size={14} color={Colors.text.primary} />}
                onPress={onRetryLoad}
              />
            </View>
          </View>
        ) : ticket ? (
          <ScrollView
            style={styles.scroll}
            contentContainerStyle={[
              styles.scrollContent,
              { paddingBottom: Math.max(insets.bottom, 16) + 28 },
            ]}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            <View style={styles.contentWrap}>
              {/* Compact Ticket Metadata Card */}
              <View style={styles.metaCard}>
                <View style={styles.metaGrid}>
                  <View style={styles.metaCell}>
                    <AppText style={styles.metaLabel}>Category</AppText>
                    <AppText style={styles.metaValue} numberOfLines={1}>
                      {ticket.category_label}
                    </AppText>
                  </View>
                  <View style={styles.metaCell}>
                    <AppText style={styles.metaLabel}>Priority</AppText>
                    <View style={styles.priorityRow}>
                      <View
                        style={[
                          styles.priorityDot,
                          { backgroundColor: getPriorityAccent(ticket.priority) },
                        ]}
                      />
                      <AppText style={styles.metaValue}>{ticket.priority_label}</AppText>
                    </View>
                  </View>
                  <View style={styles.metaCell}>
                    <AppText style={styles.metaLabel}>Created</AppText>
                    <AppText style={styles.metaValue}>
                      {formatSupportDateTime(ticket.created_at)}
                    </AppText>
                  </View>
                  <View style={styles.metaCell}>
                    <AppText style={styles.metaLabel}>Last Updated</AppText>
                    <AppText style={styles.metaValue}>
                      {formatSupportDateTime(ticket.updated_at)}
                    </AppText>
                  </View>
                </View>

                {ticket.club_name ? (
                  <View style={styles.metaExtraRow}>
                    <Building2 size={13} color={Colors.brand.primary} />
                    <AppText style={styles.metaExtraText}>
                      Club Facility: {ticket.club_name}
                    </AppText>
                  </View>
                ) : null}

                {ticket.assigned_admin_name ? (
                  <View style={styles.metaExtraRow}>
                    <CheckCircle2 size={13} color={Colors.text.secondary} />
                    <AppText style={styles.metaExtraSubText}>
                      Assigned to {ticket.assigned_admin_name}
                    </AppText>
                  </View>
                ) : null}
              </View>

              {/* Conversation Thread */}
              <View style={styles.threadSection}>
                <AppText style={styles.sectionEyebrow}>
                  Conversation ({ticket.messages?.length || 0})
                </AppText>

                <View style={styles.threadList}>
                  {ticket.messages?.map((msg, idx) => {
                    const isAdmin = msg.sender_role === 'platform_admin';
                    const isStaff = msg.sender_role === 'club_staff';
                    const senderLabel = isAdmin
                      ? 'Platform Support'
                      : isStaff
                        ? msg.sender_name || 'Club Staff'
                        : 'You';

                    return (
                      <View
                        key={msg.id || idx}
                        style={[
                          styles.messageCard,
                          isAdmin ? styles.messageAdmin : styles.messageRequester,
                        ]}
                      >
                        <View style={styles.messageTop}>
                          <View
                            style={[
                              styles.senderChip,
                              isAdmin ? styles.senderChipAdmin : styles.senderChipUser,
                            ]}
                          >
                            <AppText
                              style={[
                                styles.senderChipText,
                                isAdmin
                                  ? styles.senderChipTextAdmin
                                  : styles.senderChipTextUser,
                              ]}
                            >
                              {senderLabel}
                            </AppText>
                          </View>
                          <AppText style={styles.messageTime}>
                            {formatSupportDateTime(msg.created_at)}
                          </AppText>
                        </View>
                        <AppText style={styles.messageBody}>{msg.message}</AppText>
                      </View>
                    );
                  })}
                </View>
              </View>

              {/* Resolved Reopen Banner */}
              {ticket.status === 'resolved' ? (
                <View style={styles.resolvedNotice}>
                  <CheckCircle2 size={16} color={Colors.status.success} />
                  <AppText style={styles.resolvedNoticeText}>
                    This ticket is marked as resolved. Sending a reply below will automatically
                    reopen the inquiry.
                  </AppText>
                </View>
              ) : null}

              {/* Reply Composer or Closed Banner */}
              {ticket.status !== 'closed' ? (
                <View style={styles.replyCard}>
                  <AppText style={styles.replyHeading}>
                    {ticket.status === 'resolved' ? 'Reopen with Reply' : 'Add a Reply'}
                  </AppText>

                  {replyError ? (
                    <View style={styles.inlineErrorBox}>
                      <AlertCircle size={14} color={Colors.status.error} />
                      <AppText style={styles.inlineErrorText}>{replyError}</AppText>
                    </View>
                  ) : null}

                  <View
                    style={[
                      styles.replyInputWrap,
                      replyFocused && styles.replyInputWrapFocused,
                    ]}
                  >
                    <TextInput
                      style={[styles.replyInput, WEB_TEXTAREA_RESET]}
                      placeholder={
                        ticket.status === 'resolved'
                          ? 'Describe what still needs assistance...'
                          : 'Write your message to support...'
                      }
                      placeholderTextColor={Colors.text.tertiary}
                      multiline
                      numberOfLines={3}
                      textAlignVertical="top"
                      value={replyMessage}
                      onChangeText={onChangeReplyMessage}
                      onFocus={() => setReplyFocused(true)}
                      onBlur={() => setReplyFocused(false)}
                      editable={!isSendingReply}
                    />
                  </View>

                  <View style={styles.replyActions}>
                    <Button
                      label={
                        isSendingReply
                          ? 'Sending...'
                          : ticket.status === 'resolved'
                            ? 'Reply & Reopen'
                            : 'Send Reply'
                      }
                      variant="primary"
                      size="sm"
                      leftIcon={<Send size={14} color={Colors.white} />}
                      loading={isSendingReply}
                      disabled={!replyMessage.trim() || isSendingReply}
                      onPress={onSendReply}
                    />
                  </View>
                </View>
              ) : (
                <View style={styles.closedNotice}>
                  <CheckCircle2 size={16} color={Colors.text.secondary} />
                  <AppText style={styles.closedNoticeText}>
                    This ticket is closed. Submit a new ticket if you need further assistance.
                  </AppText>
                </View>
              )}
            </View>
          </ScrollView>
        ) : null}
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  modalRoot: {
    flex: 1,
    backgroundColor: Colors.background.primary,
  },
  header: {
    backgroundColor: Colors.surface.default,
    borderBottomWidth: 1,
    borderBottomColor: Colors.surface.border,
    paddingHorizontal: Spacing[4],
    paddingBottom: 12,
  },
  headerInner: {
    width: '100%',
    maxWidth: 680,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 12,
  },
  headerLeft: {
    flex: 1,
    minWidth: 0,
    gap: 6,
  },
  refRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  refTag: {
    backgroundColor: Colors.background.primary,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    borderRadius: Radius.sm,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  refTagText: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.text.primary,
  },
  subjectTitle: {
    fontSize: 16.5,
    fontWeight: '700',
    color: Colors.text.primary,
    lineHeight: 22,
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: Colors.background.primary,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as any) : {}),
  },
  centerBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: Spacing[4],
    gap: 10,
  },
  stateLabel: {
    fontSize: 13,
    color: Colors.text.secondary,
  },
  errorCard: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: Colors.surface.default,
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: Radius.lg,
    padding: Spacing[4],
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
  errorDesc: {
    fontSize: 13,
    color: Colors.text.secondary,
    lineHeight: 19,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: Spacing[4],
    paddingTop: Spacing[4],
  },
  contentWrap: {
    width: '100%',
    maxWidth: 680,
    alignSelf: 'center',
    gap: Spacing[4],
  },
  metaCard: {
    backgroundColor: Colors.surface.default,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    borderRadius: Radius.lg,
    padding: 14,
    gap: 12,
  },
  metaGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    rowGap: 10,
    columnGap: 12,
  },
  metaCell: {
    width: '47%',
    minWidth: 125,
    gap: 2,
  },
  metaLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: Colors.text.secondary,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  metaValue: {
    fontSize: 13,
    fontWeight: '600',
    color: Colors.text.primary,
  },
  priorityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  priorityDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  metaExtraRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: Colors.surface.borderLight,
  },
  metaExtraText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: Colors.brand.primary,
    flex: 1,
  },
  metaExtraSubText: {
    fontSize: 12.5,
    color: Colors.text.secondary,
    flex: 1,
  },
  threadSection: {
    gap: 10,
  },
  sectionEyebrow: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.text.secondary,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  threadList: {
    gap: 10,
  },
  messageCard: {
    borderRadius: Radius.lg,
    padding: 14,
    borderWidth: 1,
    gap: 8,
  },
  messageRequester: {
    backgroundColor: '#F6FBF8',
    borderColor: '#D6E8DE',
  },
  messageAdmin: {
    backgroundColor: Colors.surface.default,
    borderColor: Colors.surface.border,
    borderLeftWidth: 3,
    borderLeftColor: Colors.brand.primary,
  },
  messageTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
  },
  senderChip: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: Radius.sm,
  },
  senderChipAdmin: {
    backgroundColor: Colors.brand.primaryLight,
  },
  senderChipUser: {
    backgroundColor: Colors.surface.default,
    borderWidth: 1,
    borderColor: Colors.surface.border,
  },
  senderChipText: {
    fontSize: 11,
    fontWeight: '700',
  },
  senderChipTextAdmin: {
    color: Colors.brand.primaryDark,
  },
  senderChipTextUser: {
    color: Colors.text.primary,
  },
  messageTime: {
    fontSize: 11,
    color: Colors.text.secondary,
  },
  messageBody: {
    fontSize: 13.5,
    lineHeight: 20,
    color: Colors.text.primary,
  },
  resolvedNotice: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: Colors.status.successBg,
    borderWidth: 1,
    borderColor: '#CBE7D5',
    borderRadius: Radius.md,
    padding: 12,
  },
  resolvedNoticeText: {
    flex: 1,
    fontSize: 12.5,
    lineHeight: 18,
    color: Colors.brand.primaryDark,
    fontWeight: '500',
  },
  replyCard: {
    backgroundColor: Colors.surface.default,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    borderRadius: Radius.lg,
    padding: 14,
    gap: 10,
  },
  replyHeading: {
    fontSize: 13.5,
    fontWeight: '700',
    color: Colors.text.primary,
  },
  inlineErrorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: Colors.status.errorBg,
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: Radius.sm,
    padding: 9,
  },
  inlineErrorText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '600',
    color: Colors.status.error,
  },
  replyInputWrap: {
    backgroundColor: Colors.background.primary,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    borderRadius: Radius.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    minHeight: 88,
  },
  replyInputWrapFocused: {
    backgroundColor: Colors.surface.default,
    borderColor: Colors.brand.primary,
    borderWidth: 1.5,
  },
  replyInput: {
    fontSize: 14,
    lineHeight: 20,
    color: Colors.text.primary,
    minHeight: 68,
    padding: 0,
  },
  replyActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
  },
  closedNotice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: Colors.surface.default,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    borderRadius: Radius.md,
    padding: 12,
  },
  closedNoticeText: {
    flex: 1,
    fontSize: 12.5,
    lineHeight: 18,
    color: Colors.text.secondary,
  },
});
