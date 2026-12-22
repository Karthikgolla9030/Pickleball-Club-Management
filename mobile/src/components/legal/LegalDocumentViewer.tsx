/**
 * LegalDocumentViewer — Unified, Standardized Legal Document Experience
 *
 * Uses LegalDocumentSheet so Player & Club views stay 100% consistent with
 * Platform Admin Previews while preserving real backend loading, Share,
 * Club Operating Agreement acceptance tracking, and portal Help & Support routing.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  ActivityIndicator,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AlertCircle,
  ArrowLeft,
  Building2,
  Check,
  CheckCircle2,
  Share2,
  ShieldAlert,
} from 'lucide-react-native';

import { AppText } from '@/components/AppText';
import { Button } from '@/components/Button';
import { EmptyState, ErrorState } from '@/components/StateViews';
import { sanitizeProductBranding } from '@/constants';
import { usePlatformBranding } from '@/hooks/usePlatformBranding';
import {
  LegalAcceptanceItem,
  legalApi,
  LegalDocumentVersionItem,
} from '@/services/api';
import { useAuthStore } from '@/store';
import { Colors, Radius, Spacing } from '@/theme';
import { safeGoBack } from '@/utils';
import {
  formatLegalSheetDate,
  LegalDocumentSheet,
} from './LegalDocumentSheet';
import {
  LegalAudience,
  resolveLegalDocumentConfig,
} from './legalDocumentConfig';

export interface LegalDocumentViewerProps {
  documentType: string;
  audience?: LegalAudience;
  version?: string;
}

const SHEET_MAX_WIDTH = 720;

function formatAcceptedAt(dateStr?: string | null): string {
  if (!dateStr) return '—';
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function formatRoleLabel(role?: string | null, customName?: string | null): string | null {
  if (customName && customName.trim()) return customName.trim();
  if (!role) return null;
  return role
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function LegalDocumentViewer({
  documentType,
  audience,
  version,
}: LegalDocumentViewerProps) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const insets = useSafeAreaInsets();
  const { supportEmail } = usePlatformBranding();

  const user = useAuthStore((s) => s.user);
  const activeMembership = useAuthStore((s) => s.activeMembership);
  const activePortal = useAuthStore((s) => s.activePortal);
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);

  const inferredAudience: LegalAudience =
    audience ||
    (activePortal === 'club' || Boolean(activeMembership) ? 'club' : 'player');

  const config = useMemo(
    () => resolveLegalDocumentConfig(documentType, inferredAudience),
    [documentType, inferredAudience]
  );

  const [document, setDocument] = useState<LegalDocumentVersionItem | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retryCounter, setRetryCounter] = useState(0);

  const [acceptance, setAcceptance] = useState<LegalAcceptanceItem | null>(null);
  const [isAccepting, setIsAccepting] = useState(false);
  const [acceptError, setAcceptError] = useState<string | null>(null);
  const [acceptSuccess, setAcceptSuccess] = useState<string | null>(null);

  const [shareCopied, setShareCopied] = useState(false);
  const [supportFallbackMsg, setSupportFallbackMsg] = useState<string | null>(null);

  useEffect(() => {
    let isMounted = true;
    setIsLoading(true);
    setError(null);
    setAcceptance(null);
    setAcceptError(null);
    setAcceptSuccess(null);

    legalApi
      .getDocument(config.backendType, version, config.audience)
      .then((doc) => {
        if (isMounted) setDocument(doc);
      })
      .catch((err) => {
        if (isMounted) {
          const msg =
            err?.response?.data?.detail ||
            err?.message ||
            'Unable to load this legal document at this time.';
          setError(msg);
        }
      })
      .finally(() => {
        if (isMounted) setIsLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, [config.backendType, config.audience, version, retryCounter]);

  useEffect(() => {
    let isMounted = true;
    if (!isAuthenticated) {
      setAcceptance(null);
      return;
    }

    legalApi
      .getMyAcceptances()
      .then((acceptances) => {
        if (!isMounted || !Array.isArray(acceptances)) return;
        const matching = acceptances.filter(
          (a) =>
            a.document_type === config.backendType ||
            ((config.backendType === 'player_privacy' || config.backendType === 'club_privacy') &&
              a.document_type === 'privacy_policy')
        );
        if (matching.length === 0) return;

        const exactClubAndVersion =
          activeMembership?.club_id && document?.version
            ? matching.find(
                (a) =>
                  a.club_id === activeMembership.club_id &&
                  a.document_version === document.version
              )
            : undefined;
        const exactClub = activeMembership?.club_id
          ? matching.find((a) => a.club_id === activeMembership.club_id)
          : undefined;
        const exactVersion = document?.version
          ? matching.find((a) => a.document_version === document.version)
          : undefined;

        setAcceptance(exactClubAndVersion || exactClub || exactVersion || matching[0]);
      })
      .catch(() => {});

    return () => {
      isMounted = false;
    };
  }, [
    isAuthenticated,
    config.backendType,
    activeMembership?.club_id,
    document?.version,
  ]);

  const displayTitle = useMemo(
    () => sanitizeProductBranding(document?.title || config.title),
    [document?.title, config.title]
  );

  const roleLabel = formatRoleLabel(
    activeMembership?.role,
    activeMembership?.custom_role_name
  );
  const clubDisplayName = acceptance?.club_name || activeMembership?.club_name || null;

  const handleBack = useCallback(() => {
    const fallback =
      config.audience === 'club' || activePortal === 'club' || activeMembership
        ? isAuthenticated
          ? '/club-portal/profile'
          : '/(auth)/register-club'
        : isAuthenticated
          ? '/player/profile'
          : '/(auth)/login';
    safeGoBack(router, fallback);
  }, [router, config.audience, activePortal, activeMembership, isAuthenticated]);

  const handleShare = useCallback(async () => {
    if (!document) return;
    const bodyText = sanitizeProductBranding(document.content);
    const shareText = `${displayTitle} (Version ${document.version})\nEffective: ${formatLegalSheetDate(document.effective_date)}\n\n${bodyText.slice(0, 500)}...`;

    if (Platform.OS === 'web') {
      try {
        const nav = typeof navigator !== 'undefined' ? navigator : undefined;
        if (nav && typeof (nav as any).share === 'function') {
          await (nav as any).share({
            title: displayTitle,
            text: shareText,
            url: typeof window !== 'undefined' ? window.location.href : undefined,
          });
          return;
        }
        if (nav?.clipboard?.writeText) {
          const url = typeof window !== 'undefined' ? window.location.href : '';
          await nav.clipboard.writeText(url ? `${displayTitle}\n${url}` : shareText);
          setShareCopied(true);
          setTimeout(() => setShareCopied(false), 2200);
          return;
        }
      } catch {
        // Fallback below
      }
    }

    try {
      await Share.share({
        title: displayTitle,
        message: shareText,
      });
    } catch {
      // Cancelled
    }
  }, [document, displayTitle]);

  const handleAcceptAgreement = useCallback(async () => {
    if (!document || isAccepting) return;
    setIsAccepting(true);
    setAcceptError(null);
    setAcceptSuccess(null);

    try {
      const res = await legalApi.acceptDocument({
        document_type: config.backendType,
        version_id: document.id,
        club_id: activeMembership?.club_id || null,
        source:
          config.audience === 'club' || activePortal === 'club' || activeMembership
            ? 'club_portal'
            : 'player_portal',
      });
      setAcceptance(res);
      setAcceptSuccess('Operating agreement accepted and recorded.');
      queryClient.invalidateQueries({ queryKey: ['legal'] });
    } catch (err: any) {
      const msg =
        err?.response?.data?.detail?.message ||
        err?.response?.data?.detail ||
        err?.message ||
        'Failed to record agreement acceptance.';
      setAcceptError(msg);
    } finally {
      setIsAccepting(false);
    }
  }, [
    document,
    isAccepting,
    config.backendType,
    config.audience,
    activeMembership,
    activePortal,
    queryClient,
  ]);

  const handlePressSupport = useCallback(async () => {
    if (isAuthenticated) {
      router.push(config.helpRoute as any);
      return;
    }
    const mailUrl = `mailto:${supportEmail}?subject=${encodeURIComponent(
      `${displayTitle} Inquiry`
    )}`;
    try {
      const supported = await Linking.canOpenURL(mailUrl);
      if (supported) {
        await Linking.openURL(mailUrl);
        return;
      }
    } catch {
      // Inline message fallback
    }
    setSupportFallbackMsg(`Contact support at ${supportEmail}`);
  }, [isAuthenticated, router, config.helpRoute, supportEmail, displayTitle]);

  const agreementContextSlot =
    config.isFacilityAgreement &&
    (clubDisplayName || roleLabel || acceptance || isAuthenticated) ? (
      <View style={styles.agreementContextBlock}>
        {(clubDisplayName || roleLabel) ? (
          <View style={styles.facilityContextRow}>
            {clubDisplayName ? (
              <View style={styles.facilityNameGroup}>
                <Building2 size={15} color="#15803D" strokeWidth={2} />
                <AppText style={styles.facilityNameText} numberOfLines={2}>
                  {clubDisplayName}
                </AppText>
              </View>
            ) : null}
            {roleLabel ? (
              <View style={styles.roleTag}>
                <AppText style={styles.roleTagText}>{roleLabel}</AppText>
              </View>
            ) : null}
          </View>
        ) : null}

        {acceptance ? (
          <View style={styles.acceptedStrip}>
            <CheckCircle2 size={16} color="#15803D" strokeWidth={2.2} />
            <View style={styles.acceptanceCopyCol}>
              <AppText style={styles.acceptedTitle}>
                Agreement Accepted &amp; Active
              </AppText>
              <AppText style={styles.acceptedMeta}>
                Accepted {formatAcceptedAt(acceptance.accepted_at)}
                {user?.full_name ? ` by ${user.full_name}` : ''}
              </AppText>
            </View>
          </View>
        ) : isAuthenticated ? (
          <View style={styles.pendingStrip}>
            <View style={styles.pendingTopRow}>
              <ShieldAlert size={16} color="#B45309" strokeWidth={2} />
              <AppText style={styles.pendingTitle}>
                Facility Acceptance Required
              </AppText>
            </View>
            <AppText style={styles.pendingSubtitle}>
              Review the operating agreement sections below and confirm acceptance
              {clubDisplayName ? ` for ${clubDisplayName}` : ''}.
            </AppText>

            {acceptError ? (
              <View style={styles.acceptErrorRow}>
                <AlertCircle size={14} color="#DC2626" />
                <AppText style={styles.acceptErrorText}>{acceptError}</AppText>
              </View>
            ) : null}

            <View style={styles.acceptBtnRow}>
              <Button
                label={
                  isAccepting ? 'Recording Acceptance...' : 'Accept Operating Agreement'
                }
                variant="primary"
                size="sm"
                loading={isAccepting}
                disabled={isAccepting}
                onPress={handleAcceptAgreement}
              />
            </View>
          </View>
        ) : null}

        {acceptSuccess ? (
          <AppText style={styles.acceptSuccessNote}>{acceptSuccess}</AppText>
        ) : null}
      </View>
    ) : null;

  return (
    <View style={styles.screen}>
      {/* Sticky Header */}
      <View
        style={[
          styles.header,
          { paddingTop: Platform.OS === 'web' ? 12 : Math.max(insets.top, 10) },
        ]}
      >
        <View style={styles.headerInner}>
          <Pressable
            style={styles.headerIconBtn}
            onPress={handleBack}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Go back"
          >
            <ArrowLeft size={20} color="#0F2E28" strokeWidth={2.1} />
          </Pressable>

          <AppText style={styles.headerTitle} numberOfLines={1}>
            {displayTitle}
          </AppText>

          {shareCopied ? (
            <View style={styles.copiedPill}>
              <Check size={13} color="#15803D" strokeWidth={2.4} />
              <AppText style={styles.copiedText}>Copied</AppText>
            </View>
          ) : (
            <Pressable
              style={[styles.headerIconBtn, !document && styles.headerIconDisabled]}
              onPress={handleShare}
              disabled={!document}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Share document"
            >
              <Share2 size={18} color="#0F2E28" strokeWidth={2} />
            </Pressable>
          )}
        </View>
      </View>

      {/* Body */}
      {isLoading ? (
        <View style={styles.stateCenter}>
          <ActivityIndicator size="small" color="#15803D" />
          <AppText style={styles.loadingText}>Loading document...</AppText>
        </View>
      ) : error ? (
        <View style={styles.stateCenter}>
          <ErrorState
            message={error}
            onRetry={() => setRetryCounter((n) => n + 1)}
          />
        </View>
      ) : !document ? (
        <View style={styles.stateCenter}>
          <EmptyState
            title="Document Unavailable"
            description="The requested legal document could not be found."
            actionLabel="Go Back"
            onAction={handleBack}
          />
        </View>
      ) : (
        <ScrollView
          style={styles.scrollView}
          contentContainerStyle={[
            styles.scrollContent,
            { paddingBottom: Math.max(insets.bottom, 20) + 28 },
          ]}
          showsVerticalScrollIndicator={false}
        >
          <LegalDocumentSheet
            documentType={config.key}
            audience={config.audience}
            title={displayTitle}
            version={document.version}
            status={document.status}
            effectiveDate={document.effective_date}
            content={document.content}
            agreementContextSlot={agreementContextSlot}
            onPressHelpSupport={handlePressSupport}
            supportFooterMessage={supportFallbackMsg}
          />
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: '#F7FAF8',
  },
  header: {
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E5ECE8',
    paddingHorizontal: Spacing[4],
    paddingBottom: 10,
    zIndex: 10,
  },
  headerInner: {
    width: '100%',
    maxWidth: SHEET_MAX_WIDTH,
    alignSelf: 'center',
    minHeight: 42,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  headerIconBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2ECE7',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    ...(Platform.OS === 'web'
      ? ({ outlineStyle: 'none', cursor: 'pointer' } as any)
      : {}),
  },
  headerIconDisabled: {
    opacity: 0.45,
  },
  headerTitle: {
    flex: 1,
    minWidth: 0,
    fontSize: 17,
    fontWeight: '600',
    color: '#0E3B2E',
  },
  copiedPill: {
    height: 30,
    paddingHorizontal: 10,
    borderRadius: Radius.full,
    backgroundColor: '#EAF6EE',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    flexShrink: 0,
  },
  copiedText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#15803D',
  },
  stateCenter: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: Spacing[6],
    gap: 10,
  },
  loadingText: {
    fontSize: 13.5,
    color: '#64748B',
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: Spacing[4],
    paddingTop: Spacing[4],
  },
  agreementContextBlock: {
    marginTop: 10,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
    gap: 10,
  },
  facilityContextRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
  },
  facilityNameGroup: {
    flex: 1,
    minWidth: 150,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  facilityNameText: {
    flex: 1,
    fontSize: 13.5,
    fontWeight: '600',
    color: '#0E3B2E',
  },
  roleTag: {
    backgroundColor: '#F8FAF9',
    borderWidth: 1,
    borderColor: '#E2ECE7',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: Radius.sm,
    flexShrink: 0,
  },
  roleTagText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#475569',
  },
  acceptedStrip: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 9,
    backgroundColor: '#F3FAF6',
    borderWidth: 1,
    borderColor: '#CBE7D5',
    borderRadius: 12,
    padding: 12,
  },
  acceptanceCopyCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  acceptedTitle: {
    fontSize: 13,
    fontWeight: '600',
    color: '#15803D',
  },
  acceptedMeta: {
    fontSize: 12,
    lineHeight: 17,
    color: '#166534',
  },
  pendingStrip: {
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 12,
    padding: 12,
    gap: 8,
  },
  pendingTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  pendingTitle: {
    fontSize: 13,
    fontWeight: '600',
    color: '#92400E',
  },
  pendingSubtitle: {
    fontSize: 12.5,
    lineHeight: 18,
    color: '#B45309',
  },
  acceptErrorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  acceptErrorText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '500',
    color: Colors.status.error,
  },
  acceptBtnRow: {
    alignSelf: 'flex-start',
    marginTop: 2,
  },
  acceptSuccessNote: {
    fontSize: 12,
    fontWeight: '600',
    color: '#15803D',
  },
});
