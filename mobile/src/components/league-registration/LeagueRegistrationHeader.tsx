/**
 * Compact header & clean 3-step horizontal progress indicator for League Registration.
 */
import React from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { Check, X } from 'lucide-react-native';

import { AppText } from '@/components/AppText';
import { Colors } from '@/theme';
import type { LeagueRegistrationStep } from './types';

interface LeagueRegistrationHeaderProps {
  leagueName: string;
  currentStep: LeagueRegistrationStep;
  onClose: () => void;
}

const STEPS: { num: LeagueRegistrationStep; label: string }[] = [
  { num: 1, label: 'Roster' },
  { num: 2, label: 'Skill Rating' },
  { num: 3, label: 'Checkout' },
];

export function LeagueRegistrationHeader({
  leagueName,
  currentStep,
  onClose,
}: LeagueRegistrationHeaderProps) {
  return (
    <View style={styles.wrapper}>
      <View style={styles.topRow}>
        <View style={styles.titleBlock}>
          <AppText style={styles.title}>League Registration</AppText>
          <AppText style={styles.subtitle} numberOfLines={1}>
            {leagueName}
          </AppText>
        </View>
        <TouchableOpacity
          onPress={onClose}
          style={styles.closeBtn}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          accessibilityRole="button"
          accessibilityLabel="Close league registration"
        >
          <X size={18} color="#475569" />
        </TouchableOpacity>
      </View>

      <View style={styles.stepperRow}>
        {STEPS.map((s, idx) => {
          const isCompleted = currentStep > s.num;
          const isActive = currentStep === s.num;
          return (
            <React.Fragment key={s.num}>
              <View style={styles.stepItem}>
                <View
                  style={[
                    styles.stepCircle,
                    isActive && styles.stepCircleActive,
                    isCompleted && styles.stepCircleCompleted,
                  ]}
                >
                  {isCompleted ? (
                    <Check size={12} color="#FFFFFF" strokeWidth={3} />
                  ) : (
                    <AppText
                      style={[
                        styles.stepNumber,
                        (isActive || isCompleted) && styles.stepNumberActive,
                      ]}
                    >
                      {s.num}
                    </AppText>
                  )}
                </View>
                <AppText
                  style={[
                    styles.stepLabel,
                    (isActive || isCompleted) && styles.stepLabelActive,
                  ]}
                  numberOfLines={1}
                >
                  {s.label}
                </AppText>
              </View>
              {idx < STEPS.length - 1 ? (
                <View
                  style={[
                    styles.connector,
                    currentStep > s.num && styles.connectorActive,
                  ]}
                />
              ) : null}
            </React.Fragment>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    backgroundColor: Colors.white,
    borderBottomWidth: 1,
    borderBottomColor: '#E2ECE7',
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 10,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    marginBottom: 10,
  },
  titleBlock: {
    flex: 1,
    minWidth: 0,
  },
  title: {
    fontSize: 17,
    fontWeight: '800',
    color: '#0F2E28',
    letterSpacing: -0.2,
  },
  subtitle: {
    fontSize: 12.5,
    color: '#64748B',
    marginTop: 1,
    fontWeight: '500',
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  stepperRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  stepCircle: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepCircleActive: {
    backgroundColor: Colors.brand.primary,
  },
  stepCircleCompleted: {
    backgroundColor: '#059669',
  },
  stepNumber: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#64748B',
  },
  stepNumberActive: {
    color: '#FFFFFF',
  },
  stepLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: '#94A3B8',
  },
  stepLabelActive: {
    color: '#0F2E28',
    fontWeight: '700',
  },
  connector: {
    width: 24,
    height: 2,
    backgroundColor: '#E2E8F0',
    marginHorizontal: 8,
  },
  connectorActive: {
    backgroundColor: '#059669',
  },
});
