/**
 * PolicyActionMenuSheet — Clean contextual bottom-sheet action menu for each policy card.
 * Keeps cards uncluttered while surfacing every role- and status-permitted workflow action.
 */

import React from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';
import {
  Archive,
  Edit3,
  Eye,
  History,
  RotateCcw,
  Send,
  Trash2,
} from 'lucide-react-native';

import { AppText } from '@/components/AppText';
import { ModalSheet } from '@/components/ModalSheet';
import type { ClubPolicyItem } from '@/services/api/clubPolicies';
import { Colors } from '@/theme';

export interface PolicyActionMenuSheetProps {
  visible: boolean;
  policy: ClubPolicyItem | null;
  isBusy?: boolean;
  onClose: () => void;
  onView: (policy: ClubPolicyItem) => void;
  onEdit: (policy: ClubPolicyItem) => void;
  onPublish: (policy: ClubPolicyItem) => void;
  onHistory: (policy: ClubPolicyItem) => void;
  onDiscardDraft: (policy: ClubPolicyItem) => void;
  onArchive: (policy: ClubPolicyItem) => void;
  onRestore: (policy: ClubPolicyItem) => void;
}

export function PolicyActionMenuSheet({
  visible,
  policy,
  isBusy = false,
  onClose,
  onView,
  onEdit,
  onPublish,
  onHistory,
  onDiscardDraft,
  onArchive,
  onRestore,
}: PolicyActionMenuSheetProps) {
  if (!policy) return null;

  const canEdit = !policy.is_archived;
  const canPublish =
    (policy.status === 'draft' || policy.has_unpublished_draft) && !policy.is_archived;
  const canDiscardDraft =
    policy.has_unpublished_draft && policy.status === 'published' && !policy.is_archived;
  const canArchive = !policy.is_archived;

  const handleAction = (cb: (p: ClubPolicyItem) => void) => {
    onClose();
    cb(policy);
  };

  return (
    <ModalSheet
      visible={visible}
      onClose={onClose}
      title={policy.title}
      subtitle={`${policy.category_label} · ${policy.status.charAt(0).toUpperCase() + policy.status.slice(1)}`}
    >
      <View style={styles.list}>
        <TouchableOpacity
          style={styles.actionRow}
          onPress={() => handleAction(onView)}
          activeOpacity={0.75}
          accessibilityRole="button"
        >
          <View style={styles.iconBox}>
            <Eye size={17} color={Colors.brand.primary} strokeWidth={2} />
          </View>
          <View style={styles.textCol}>
            <AppText style={styles.actionLabel}>View Policy Details</AppText>
            <AppText style={styles.actionDesc}>Read formatted terms and settings</AppText>
          </View>
        </TouchableOpacity>

        {canEdit ? (
          <TouchableOpacity
            style={styles.actionRow}
            onPress={() => handleAction(onEdit)}
            disabled={isBusy}
            activeOpacity={0.75}
            accessibilityRole="button"
          >
            <View style={styles.iconBox}>
              <Edit3 size={17} color={Colors.brand.primary} strokeWidth={2} />
            </View>
            <View style={styles.textCol}>
              <AppText style={styles.actionLabel}>
                {policy.has_unpublished_draft ? 'Edit Draft' : 'Edit Policy'}
              </AppText>
              <AppText style={styles.actionDesc}>
                {policy.status === 'published' && !policy.has_unpublished_draft
                  ? 'Creates a new draft version without affecting active players'
                  : 'Update rules, applicability, or acceptance settings'}
              </AppText>
            </View>
          </TouchableOpacity>
        ) : null}

        {canPublish ? (
          <TouchableOpacity
            style={styles.actionRow}
            onPress={() => handleAction(onPublish)}
            disabled={isBusy}
            activeOpacity={0.75}
            accessibilityRole="button"
          >
            <View style={[styles.iconBox, styles.iconBoxPrimary]}>
              <Send size={16} color="#FFFFFF" strokeWidth={2.1} />
            </View>
            <View style={styles.textCol}>
              <AppText style={[styles.actionLabel, { color: Colors.brand.primaryDark }]}>
                {policy.status === 'published' ? 'Publish Draft Update' : 'Publish Policy'}
              </AppText>
              <AppText style={styles.actionDesc}>
                Make active for players in selected club activities
              </AppText>
            </View>
          </TouchableOpacity>
        ) : null}

        <TouchableOpacity
          style={styles.actionRow}
          onPress={() => handleAction(onHistory)}
          activeOpacity={0.75}
          accessibilityRole="button"
        >
          <View style={styles.iconBox}>
            <History size={17} color={Colors.text.secondary} strokeWidth={2} />
          </View>
          <View style={styles.textCol}>
            <AppText style={styles.actionLabel}>
              Version History ({policy.version_count})
            </AppText>
            <AppText style={styles.actionDesc}>Inspect past revisions and notes</AppText>
          </View>
        </TouchableOpacity>

        {canDiscardDraft ? (
          <TouchableOpacity
            style={styles.actionRow}
            onPress={() => handleAction(onDiscardDraft)}
            disabled={isBusy}
            activeOpacity={0.75}
            accessibilityRole="button"
          >
            <View style={[styles.iconBox, styles.iconBoxDanger]}>
              <Trash2 size={17} color="#B91C1C" strokeWidth={2} />
            </View>
            <View style={styles.textCol}>
              <AppText style={[styles.actionLabel, { color: '#B91C1C' }]}>
                Discard Draft
              </AppText>
              <AppText style={styles.actionDesc}>
                Remove staged draft edits and keep published version
              </AppText>
            </View>
          </TouchableOpacity>
        ) : null}

        {canArchive ? (
          <TouchableOpacity
            style={[styles.actionRow, styles.actionRowLast]}
            onPress={() => handleAction(onArchive)}
            disabled={isBusy}
            activeOpacity={0.75}
            accessibilityRole="button"
          >
            <View style={[styles.iconBox, styles.iconBoxMuted]}>
              <Archive size={17} color="#64748B" strokeWidth={2} />
            </View>
            <View style={styles.textCol}>
              <AppText style={styles.actionLabel}>Archive Policy</AppText>
              <AppText style={styles.actionDesc}>
                Remove from active player flows while keeping history
              </AppText>
            </View>
          </TouchableOpacity>
        ) : (
          <TouchableOpacity
            style={[styles.actionRow, styles.actionRowLast]}
            onPress={() => handleAction(onRestore)}
            disabled={isBusy}
            activeOpacity={0.75}
            accessibilityRole="button"
          >
            <View style={styles.iconBox}>
              <RotateCcw size={17} color={Colors.brand.primary} strokeWidth={2} />
            </View>
            <View style={styles.textCol}>
              <AppText style={[styles.actionLabel, { color: Colors.brand.primaryDark }]}>
                Restore to Draft
              </AppText>
              <AppText style={styles.actionDesc}>
                Bring archived policy back as an editable draft
              </AppText>
            </View>
          </TouchableOpacity>
        )}
      </View>
    </ModalSheet>
  );
}

const styles = StyleSheet.create({
  list: {
    paddingVertical: 4,
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#EEF3F0',
  },
  actionRowLast: {
    borderBottomWidth: 0,
  },
  iconBox: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: '#E7F5EE',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  iconBoxPrimary: {
    backgroundColor: Colors.brand.primary,
  },
  iconBoxDanger: {
    backgroundColor: '#FEE2E2',
  },
  iconBoxMuted: {
    backgroundColor: '#F1F5F9',
  },
  textCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  actionLabel: {
    fontSize: 14.5,
    fontWeight: '600',
    color: Colors.text.primary,
  },
  actionDesc: {
    fontSize: 12,
    fontWeight: '400',
    color: Colors.text.secondary,
    lineHeight: 16.5,
  },
});
