/**
 * Aught2 Pickleball — Pending Legal Acceptances Modal
 *
 * Role-aware onboarding and policy renewal modal:
 * - Queries backend authoritative pending acceptances for the user's real role & club scope
 * - Syncs in real time via WebSocket events (`legal.document.published`, `legal.acceptance.updated`)
 * - Temporarily steps aside when user opens `/legal/...` so the full document can be read
 */
import React, { useEffect, useState, useCallback, useMemo } from 'react';
import {
  ActivityIndicator,
  Modal,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import { usePathname, useRouter } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  Building2,
  Check,
  CheckCircle2,
  ExternalLink,
  FileText,
  ShieldAlert,
} from 'lucide-react-native';

import { AppText } from '@/components/AppText';
import { Badge } from '@/components/Badge';
import { Card } from '@/components/Card';
import { sanitizeProductBranding } from '@/constants';
import {
  PendingAcceptanceItem,
  legalApi,
} from '@/services/api';
import { useAuthStore } from '@/store';
import { Colors, Radius, Spacing, Typography } from '@/theme';

const ROLE_HEADER_COPY: Record<string, { title: string; subtitle: string; badge: string }> = {
  club_owner: {
    title: 'Club Owner Legal Onboarding',
    subtitle:
      'Please review and accept your facility terms, operating agreement, and privacy policy to continue.',
    badge: 'Club Owner',
  },
  club_manager: {
    title: 'Club Manager Compliance',
    subtitle:
      'Please review and accept the club terms and privacy disclosures applicable to your manager role.',
    badge: 'Club Manager',
  },
  tournament_director: {
    title: 'Tournament Director Compliance',
    subtitle:
      'Please review and accept the club terms and privacy disclosures for your tournament operations role.',
    badge: 'Tournament Director',
  },
  staff_member: {
    title: 'Club Staff Compliance',
    subtitle:
      'Please review and accept the club terms and privacy disclosures applicable to your club staff role.',
    badge: 'Club Staff',
  },
  platform_admin: {
    title: 'Platform Admin Disclosures',
    subtitle:
      'Please review and accept the platform administration and privacy disclosures below.',
    badge: 'Platform Admin',
  },
  player: {
    title: 'Terms & Privacy Confirmation',
    subtitle:
      'Please review and accept the player terms and privacy disclosures below to continue.',
    badge: 'Player',
  },
};

function getAcceptanceKey(doc: PendingAcceptanceItem): string {
  return `${doc.version_id}:${doc.club_id || 'global'}`;
}

export function PendingAcceptancesModal() {
  const router = useRouter();
  const pathname = usePathname();
  const queryClient = useQueryClient();
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const userId = useAuthStore((s) => s.user?.id || null);
  const activeMembership = useAuthStore((s) => s.activeMembership);

  const [acceptedKeys, setAcceptedKeys] = useState<Record<string, boolean>>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const { data } = useQuery({
    queryKey: ['legal', 'pending-acceptances', userId, activeMembership?.club_id || null],
    queryFn: () => legalApi.getPendingAcceptances(activeMembership?.club_id || null),
    enabled: Boolean(isAuthenticated && userId),
    staleTime: 15_000,
    retry: 1,
  });

  const pendingDocs = useMemo(
    () => (data?.has_pending && Array.isArray(data?.pending_documents) ? data.pending_documents : []),
    [data]
  );

  // Prune stale checked keys when pending list changes
  useEffect(() => {
    setAcceptedKeys((prev) => {
      const validKeys = new Set(pendingDocs.map(getAcceptanceKey));
      const next: Record<string, boolean> = {};
      for (const k of Object.keys(prev)) {
        if (validKeys.has(k) && prev[k]) next[k] = true;
      }
      return next;
    });
  }, [pendingDocs]);

  const isViewingLegalDocPage = Boolean(pathname && pathname.startsWith('/legal'));
  const isOpen = Boolean(isAuthenticated && pendingDocs.length > 0 && !isViewingLegalDocPage);

  const resolvedRole = data?.resolved_role || 'player';
  const isRenewedUpdate = pendingDocs.some((d) => d.requires_renewed_acceptance);
  const headerCopy = ROLE_HEADER_COPY[resolvedRole] || ROLE_HEADER_COPY.player;

  const toggleCheck = useCallback((doc: PendingAcceptanceItem) => {
    const key = getAcceptanceKey(doc);
    setAcceptedKeys((prev) => ({
      ...prev,
      [key]: !prev[key],
    }));
  }, []);

  const allChecked =
    pendingDocs.length > 0 &&
    pendingDocs.every((doc) => Boolean(acceptedKeys[getAcceptanceKey(doc)]));

  const handleAcceptAll = async () => {
    if (!allChecked || isSubmitting) return;
    setIsSubmitting(true);
    setSubmitError(null);

    try {
      for (const doc of pendingDocs) {
        const scopedClubId =
          doc.club_id ?? (doc.requires_club_scope ? activeMembership?.club_id || null : null);
        await legalApi.acceptDocument({
          document_type: doc.document_type,
          version_id: doc.version_id,
          club_id: scopedClubId,
          source: doc.requires_renewed_acceptance
            ? 'renewed_acceptance_modal'
            : `${resolvedRole}_onboarding_modal`,
        });
      }
      setAcceptedKeys({});
      await queryClient.invalidateQueries({ queryKey: ['legal'] });
      await queryClient.invalidateQueries({
        predicate: (q) => {
          const k0 = Array.isArray(q.queryKey) ? q.queryKey[0] : null;
          const k1 = Array.isArray(q.queryKey) ? q.queryKey[1] : null;
          return !(k0 === 'platform' && (k1 === 'branding' || k1 === 'banners'));
        },
      });
    } catch (err: any) {
      setSubmitError(
        err?.response?.data?.detail?.message ||
          err?.response?.data?.detail ||
          err?.message ||
          'Failed to record acceptance. Please try again.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!isOpen) {
    return null;
  }

  return (
    <Modal
      visible={isOpen}
      transparent
      animationType="fade"
      onRequestClose={() => {
        // Prevent dismissal without acceptance
      }}
    >
      <View style={styles.overlay}>
        <Card style={styles.modalCard}>
          {/* Header */}
          <View style={styles.header}>
            <View style={styles.iconCircle}>
              <ShieldAlert size={24} color="#D97706" />
            </View>
            <View style={styles.headerText}>
              <View style={styles.headerTitleRow}>
                <AppText style={styles.title}>
                  {isRenewedUpdate ? 'Updated Legal Terms' : headerCopy.title}
                </AppText>
                <Badge variant="default" size="sm" label={headerCopy.badge} />
              </View>
              <AppText style={styles.subtitle}>
                {isRenewedUpdate
                  ? 'We have updated terms applicable to your role. Please review and accept below to continue.'
                  : headerCopy.subtitle}
              </AppText>
            </View>
          </View>

          {submitError && (
            <View style={styles.errorBox}>
              <AlertCircle size={16} color="#DC2626" />
              <AppText style={styles.errorText}>{submitError}</AppText>
            </View>
          )}

          {/* Pending Documents List */}
          <ScrollView style={styles.body} showsVerticalScrollIndicator={false}>
            {pendingDocs.map((doc) => {
              const itemKey = getAcceptanceKey(doc);
              const isChecked = Boolean(acceptedKeys[itemKey]);
              const cleanDocTitle = sanitizeProductBranding(doc.document_title);
              const cleanSummary = doc.content_summary
                ? sanitizeProductBranding(doc.content_summary)
                : '';
              return (
                <View key={itemKey} style={styles.docItem}>
                  <View style={styles.docHeader}>
                    <View style={styles.docTitleRow}>
                      <FileText size={16} color={Colors.brand.primary} />
                      <AppText style={styles.docTitle}>{cleanDocTitle}</AppText>
                      <Badge variant="success" size="sm" label={`v${doc.version}`} />
                    </View>

                    <TouchableOpacity
                      style={styles.reviewBtn}
                      onPress={() =>
                        router.push(
                          `/legal/${doc.document_type}?audience=${
                            resolvedRole === 'player' ? 'player' : 'club'
                          }` as any
                        )
                      }
                      activeOpacity={0.7}
                    >
                      <AppText style={styles.reviewBtnText}>Read Full Document</AppText>
                      <ExternalLink size={12} color={Colors.brand.primary} />
                    </TouchableOpacity>
                  </View>

                  {doc.club_name ? (
                    <View style={styles.clubScopeRow}>
                      <Building2 size={12} color="#15803D" />
                      <AppText style={styles.clubScopeText}>
                        Facility Scope: {doc.club_name}
                      </AppText>
                    </View>
                  ) : null}

                  {cleanSummary ? (
                    <AppText style={styles.docSummary}>{cleanSummary}</AppText>
                  ) : null}

                  {doc.effective_date && (
                    <AppText style={styles.docDate}>
                      Effective Date: {new Date(doc.effective_date).toLocaleDateString()}
                    </AppText>
                  )}

                  {/* Accept Checkbox */}
                  <TouchableOpacity
                    style={styles.checkboxRow}
                    onPress={() => toggleCheck(doc)}
                    activeOpacity={0.8}
                  >
                    <View style={[styles.checkbox, isChecked && styles.checkboxActive]}>
                      {isChecked && <Check size={14} color="#FFFFFF" strokeWidth={3} />}
                    </View>
                    <AppText style={styles.checkboxLabel}>
                      I have read and agree to {cleanDocTitle} (v{doc.version})
                      {doc.club_name ? ` for ${doc.club_name}` : ''}
                    </AppText>
                  </TouchableOpacity>
                </View>
              );
            })}
          </ScrollView>

          {/* Footer Actions */}
          <View style={styles.footer}>
            <TouchableOpacity
              style={[styles.acceptBtn, (!allChecked || isSubmitting) && styles.acceptBtnDisabled]}
              onPress={handleAcceptAll}
              disabled={!allChecked || isSubmitting}
              activeOpacity={0.8}
            >
              {isSubmitting ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <>
                  <CheckCircle2 size={18} color="#FFFFFF" />
                  <AppText style={styles.acceptBtnText}>Accept & Continue</AppText>
                </>
              )}
            </TouchableOpacity>
          </View>
        </Card>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.75)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: Spacing[4],
  },
  modalCard: {
    width: '100%',
    maxWidth: 540,
    backgroundColor: '#FFFFFF',
    borderRadius: Radius.xl,
    padding: Spacing[5],
    maxHeight: '90%',
  },
  header: {
    flexDirection: 'row',
    gap: Spacing[3],
    marginBottom: Spacing[4],
  },
  iconCircle: {
    width: 44,
    height: 44,
    borderRadius: Radius.full,
    backgroundColor: '#FEF3C7',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  headerText: {
    flex: 1,
  },
  headerTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 4,
  },
  title: {
    fontSize: Typography.size.base,
    fontWeight: '800',
    color: '#0F172A',
  },
  clubScopeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#ECFDF5',
    alignSelf: 'flex-start',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: Radius.sm,
    marginBottom: 6,
  },
  clubScopeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#15803D',
  },
  subtitle: {
    fontSize: Typography.size.xs,
    color: '#64748B',
    lineHeight: 18,
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
    borderWidth: 1,
    borderRadius: Radius.md,
    padding: Spacing[2],
    marginBottom: Spacing[2],
  },
  errorText: {
    fontSize: Typography.size.xs,
    color: '#DC2626',
    flex: 1,
  },
  body: {
    maxHeight: 380,
  },
  docItem: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: Radius.lg,
    padding: Spacing[4],
    marginBottom: Spacing[2],
  },
  docHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
    flexWrap: 'wrap',
    gap: 6,
  },
  docTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  docTitle: {
    fontSize: Typography.size.sm,
    fontWeight: '700',
    color: '#0F172A',
  },
  reviewBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  reviewBtnText: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.brand.primary,
  },
  docSummary: {
    fontSize: Typography.size.xs,
    color: '#475569',
    lineHeight: 18,
    marginBottom: 6,
  },
  docDate: {
    fontSize: 11,
    color: '#64748B',
    marginBottom: 8,
  },
  checkboxRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing[3],
    marginTop: 4,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#EEF2F6',
  },
  checkbox: {
    width: 20,
    height: 20,
    borderRadius: 5,
    borderWidth: 2,
    borderColor: '#CBD5E1',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFFFFF',
  },
  checkboxActive: {
    backgroundColor: Colors.brand.primary,
    borderColor: Colors.brand.primary,
  },
  checkboxLabel: {
    fontSize: Typography.size.xs,
    fontWeight: '600',
    color: '#1E293B',
    flex: 1,
  },
  footer: {
    marginTop: Spacing[4],
    paddingTop: Spacing[2],
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
  },
  acceptBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: Colors.brand.primary,
    borderRadius: Radius.md,
    height: 44,
  },
  acceptBtnDisabled: {
    opacity: 0.5,
  },
  acceptBtnText: {
    fontSize: Typography.size.sm,
    fontWeight: '700',
    color: '#FFFFFF',
  },
});
