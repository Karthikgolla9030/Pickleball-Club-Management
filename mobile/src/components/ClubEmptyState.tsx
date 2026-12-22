/**
 * ClubEmptyState — Standardized empty-state component for Club-side management screens.
 *
 * Ensures consistent typography, medium-weight headings, concise muted descriptions,
 * balanced spacing, and vertical/horizontal centering across all Club portal modules.
 */

import React from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { Colors, Typography } from '@/theme';
import { AppText } from './AppText';

export interface ClubEmptyStateProps {
  /** Emoji or illustration character rendered above the heading. Defaults to '🎾'. */
  icon?: string;
  /** Primary empty-state heading. */
  title: string;
  /** Optional concise supporting description. */
  description?: string;
  /** Optional secondary action label (never duplicate header actions). */
  actionLabel?: string;
  /** Optional action handler when actionLabel is provided. */
  onAction?: () => void;
}

export function ClubEmptyState({
  icon = '🎾',
  title,
  description,
  actionLabel,
  onAction,
}: ClubEmptyStateProps) {
  return (
    <View style={styles.container}>
      <AppText style={styles.icon} accessibilityElementsHidden>
        {icon}
      </AppText>
      <AppText style={styles.title}>{title}</AppText>
      {description ? <AppText style={styles.description}>{description}</AppText> : null}
      {actionLabel && onAction ? (
        <TouchableOpacity
          style={styles.actionButton}
          onPress={onAction}
          activeOpacity={0.85}
          accessibilityRole="button"
          accessibilityLabel={actionLabel}
        >
          <AppText style={styles.actionText}>{actionLabel}</AppText>
        </TouchableOpacity>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
    paddingTop: 28,
    paddingBottom: 28,
    minHeight: 210,
    width: '100%',
  },
  icon: {
    fontSize: 44,
    lineHeight: 52,
    textAlign: 'center',
    marginBottom: 14,
  },
  title: {
    fontSize: Typography.size.lg,
    lineHeight: 24,
    fontWeight: Typography.weight.medium,
    color: Colors.text.primary,
    textAlign: 'center',
    maxWidth: 320,
  },
  description: {
    fontSize: 14,
    lineHeight: 20,
    fontWeight: Typography.weight.regular,
    color: Colors.text.secondary,
    textAlign: 'center',
    maxWidth: 300,
    marginTop: 6,
  },
  actionButton: {
    marginTop: 18,
    backgroundColor: Colors.brand.primary,
    borderRadius: 12,
    height: 44,
    paddingHorizontal: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionText: {
    fontSize: Typography.size.base,
    lineHeight: 20,
    fontWeight: Typography.weight.medium,
    color: Colors.text.inverse,
  },
});
