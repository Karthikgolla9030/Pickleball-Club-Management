/**
 * LegalDocumentLayout — Shared editorial legal-document screen layout for:
 *   - Player Side: Player Terms of Service, Privacy Policy
 *   - Club Side: Club & Facility Terms of Service, Privacy Policy, Club/Facility Operating Agreement
 *
 * Design principles:
 * - Sticky compact navigation header matching AppHeader proportions (Back | Title | Share)
 * - Single unified reading sheet (#FFFFFF, 1px #E2EAE6 border, maxWidth: 720)
 * - Compact Document Information section without nested cards or repeated titles
 * - Integrated Club/Facility Operating Agreement context & real acceptance status
 * - Clean editorial Markdown content rendering + subtle Help & Support footer
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Building2,
  Check,
  CheckCircle2,
  Share2,
  ShieldAlert,
} from 'lucide-react-native';

import { AppText } from '@/components/AppText';
import { Button } from '@/components/Button';
import { EmptyState, ErrorState } from '@/components/StateViews';
import { PRODUCT_NAME, sanitizeProductBranding } from '@/constants';
import {
  LegalAcceptanceItem,
  legalApi,
  LegalDocumentVersionItem,
} from '@/services/api';
import { useAuthStore } from '@/store';
import { Colors, Radius, Spacing } from '@/theme';
import { safeGoBack } from '@/utils';
import { LegalMarkdownBody, parseLegalDocumentContent } from './LegalMarkdownBody';

export interface LegalDocumentLayoutProps {
  documentType: string;
  version?: string;
}

const READING_MAX_WIDTH = 720;

const FALLBACK_TITLES: Record<string, string> = {
  player_terms: 'Player Terms of Service',
  'player-terms': 'Player Terms of Service',
  terms: 'Player Terms of Service',
  club_terms: 'Club & Facility Terms of Service',
  'club-terms': 'Club & Facility Terms of Service',
  privacy_policy: 'Privacy Policy',
  'privacy-policy': 'Privacy Policy',
  privacy: 'Privacy Policy',
  club_agreement: 'Club/Facility Operating Agreement',
  'club-agreement': 'Club/Facility Operating Agreement',
};

function formatDate(dateStr?: string | null): string {
  if (!dateStr) return 'Current';
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
}

function formatDateTime(dateStr?: string | null): string {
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

function formatPublicationStatus(status?: string | null): { label: string; isActive: boolean } {
  const s = (status || 'published').toLowerCase();
  if (s === 'published') return { label: 'Active & In Effect', isActive: true };
  if (s === 'archived') return { label: 'Archived Version', isActive: false };
  if (s === 'draft') return { label: 'Draft', isActive: false };
  return { label: s.replace(/_/g, ' '), isActive: true };
}

export function LegalDocumentLayout({ documentType, version }: LegalDocumentLayoutProps) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();

  const user = useAuthStore((s) => s.user);
  const activeMembership = useAuthStore((s) => s.activeMembership);
  const activePortal = useAuthStore((s) => s.activePortal);
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);

  const [document, setDocument] = useState<LegalDocumentVersionItem | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retryCounter, setRetryCounter] = useState(0);

  const [acceptance, setAcceptance] = useState<LegalAcceptanceItem | null>(null);
  const [isAccepting, setIsAccepting] = useState(false);
  const [acceptError, setAcceptError] = useState<string | null>(null);
  const [acceptSuccess, setAcceptSuccess] = useState<string | null>(null);
  const [shareCopied, setShareCopied] = useState(false);

  const normalizedType = (documentType || 'player_terms').toLowerCase();
  const isFacilityAgreement =
    normalizedType === 'club_agreement' || normalizedType === 'club-agreement';
  const isClubContext =
    activePortal === 'club' ||
    Boolean(activeMembership) ||
    normalizedType === 'club_terms' ||
    normalizedType === 'club-terms' ||
    isFacilityAgreement;

  const isCompactMobile = windowWidth < 360;

  useEffect(() => {
    let isMounted = true;
    setIsLoading(true);
    setError(null);
    setAcceptance(null);
    setAcceptError(null);
    setAcceptSuccess(null);

    legalApi
      .getDocument(normalizedType, version)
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
  }, [normalizedType, version, retryCounter]);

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
        const canonicalDocType =
          normalizedType === 'club-agreement'
            ? 'club_agreement'
            : normalizedType === 'club-terms'
              ? 'club_terms'
              : normalizedType === 'player-terms' || normalizedType === 'terms'
                ? 'player_terms'
                : normalizedType === 'privacy' || normalizedType === 'privacy-policy'
                  ? 'privacy_policy'
                  : normalizedType;

        const matching = acceptances.filter((a) => a.document_type === canonicalDocType);
        if (matching.length === 0) return;

        // Prefer acceptance scoped to active club + current version when available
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
  }, [isAuthenticated, normalizedType, activeMembership?.club_id, document?.version]);

  const handleBack = useCallback(() => {
    const fallback =
      activePortal === 'club' || activeMembership
        ? '/club-portal/profile'
        : isAuthenticated
          ? '/player/profile'
          : '/(auth)/login';
    safeGoBack(router, fallback);
  }, [router, activePortal, activeMembership, isAuthenticated]);

  const cleanTitle = useMemo(() => {
    const rawTitle = document?.title || FALLBACK_TITLES[normalizedType] || 'Legal Document';
    return sanitizeProductBranding(rawTitle);
  }, [document?.title, normalizedType]);

  const parsedPreview = useMemo(
    () => (document?.content ? parseLegalDocumentContent(document.content) : null),
    [document?.content]
  );

  // Use canonical "Pickleball — Title" heading once in the metadata header
  const canonicalHeading = useMemo(() => {
    if (parsedPreview?.extractedTitle) {
      return parsedPreview.extractedTitle;
    }
    if (cleanTitle.toLowerCase().startsWith(PRODUCT_NAME.toLowerCase())) {
      return cleanTitle;
    }
    return `${PRODUCT_NAME} — ${cleanTitle}`;
  }, [parsedPreview?.extractedTitle, cleanTitle]);

  const handleShare = useCallback(async () => {
    if (!document) return;
    const sanitizedBody = sanitizeProductBranding(document.content);
    const shareText = `${canonicalHeading} (Version ${document.version})\nEffective: ${formatDate(document.effective_date)}\n\n${sanitizedBody.slice(0, 500)}...`;

    if (Platform.OS === 'web') {
      try {
        const nav = typeof navigator !== 'undefined' ? navigator : undefined;
        if (nav && typeof (nav as any).share === 'function') {
          await (nav as any).share({
            title: canonicalHeading,
            text: shareText,
            url: typeof window !== 'undefined' ? window.location.href : undefined,
          });
          return;
        }
        if (nav?.clipboard?.writeText) {
          const url = typeof window !== 'undefined' ? window.location.href : '';
          await nav.clipboard.writeText(url ? `${canonicalHeading}\n${url}` : shareText);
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
        title: canonicalHeading,
        message: shareText,
      });
    } catch {
      // User cancelled share sheet
    }
  }, [document, canonicalHeading]);

  const canonicalDocType = useMemo(() => {
    if (normalizedType === 'club-agreement') return 'club_agreement';
    if (normalizedType === 'club-terms') return 'club_terms';
    if (normalizedType === 'player-terms' || normalizedType === 'terms') return 'player_terms';
    if (normalizedType === 'privacy' || normalizedType === 'privacy-policy') return 'privacy_policy';
    return normalizedType;
  }, [normalizedType]);

  const handleAcceptAgreement = useCallback(async () => {
    if (!document || isAccepting) return;
    setIsAccepting(true);
    setAcceptError(null);
    setAcceptSuccess(null);

    try {
      const res = await legalApi.acceptDocument({
        document_type: canonicalDocType,
        version_id: document.id,
        club_id: activeMembership?.club_id || null,
        source: activePortal === 'club' || activeMembership ? 'club_portal' : 'player_portal',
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
  }, [document, isAccepting, canonicalDocType, activeMembership, activePortal, queryClient]);

  const headerTitleSize = cleanTitle.length > 24 ? 16 : 17.5;
  const pubStatus = formatPublicationStatus(document?.status);
  const roleLabel = formatRoleLabel(activeMembership?.role, activeMembership?.custom_role_name);
  const clubDisplayName = acceptance?.club_name || activeMembership?.club_name || null;

  return (
    <View style={styles.screen}>
      {/* Sticky Compact Navigation Header */}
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
            <ArrowLeft size={20} color={Colors.text.primary} strokeWidth={2.1} />
          </Pressable>

          <View style={styles.headerTitleCol}>
            <AppText
              style={[styles.headerTitle, { fontSize: headerTitleSize }]}
              numberOfLines={2}
            >
              {cleanTitle}
            </AppText>
          </View>

          {shareCopied ? (
            <View style={styles.copiedPill}>
              <Check size={13} color={Colors.brand.primaryDark} strokeWidth={2.5} />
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
              <Share2 size={18} color={Colors.text.primary} strokeWidth={2} />
            </Pressable>
          )}
        </View>
      </View>

      {/* Main Content */}
      {isLoading ? (
        <View style={styles.stateCenter}>
          <ActivityIndicator size="small" color={Colors.brand.primary} />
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
            description="The requested legal policy could not be found."
            actionLabel="Go Back"
            onAction={handleBack}
          />
        </View>
      ) : (
        <ScrollView
          style={styles.scrollView}
          contentContainerStyle={[
            styles.scrollContent,
            { paddingBottom: Math.max(insets.bottom, 20) + 32 },
          ]}
          showsVerticalScrollIndicator={false}
        >
          <View
            style={[
              styles.documentSheet,
              isCompactMobile && styles.documentSheetCompact,
            ]}
          >
            {/* Compact Document Information Section */}
            <View style={styles.docInfoSection}>
              <View style={styles.eyebrowRow}>
                <AppText style={styles.eyebrowLabel}>
                  {PRODUCT_NAME.toUpperCase()} · {isFacilityAgreement ? 'FACILITY AGREEMENT' : 'OFFICIAL POLICY'}
                </AppText>
                <View style={styles.statusInline}>
                  <View
                    style={[
                      styles.statusDot,
                      {
                        backgroundColor: pubStatus.isActive
                          ? Colors.status.success
                          : Colors.text.secondary,
                      },
                    ]}
                  />
                  <AppText
                    style={[
                      styles.statusText,
                      {
                        color: pubStatus.isActive
                          ? Colors.status.success
                          : Colors.text.secondary,
                      },
                    ]}
                  >
                    {pubStatus.label}
                  </AppText>
                </View>
              </View>

              <AppText
                style={[
                  styles.docMainTitle,
                  isCompactMobile && styles.docMainTitleCompact,
                ]}
              >
                {canonicalHeading}
              </AppText>

              <AppText style={styles.metaLine}>
                Version {document.version}  ·  Effective {formatDate(document.effective_date)}
              </AppText>

              {document.change_summary ? (
                <AppText style={styles.revisionText}>
                  Revision summary: {sanitizeProductBranding(document.change_summary)}
                </AppText>
              ) : null}

              {/* Club/Facility Operating Agreement Context (Integrated cleanly, zero extra cards) */}
              {isFacilityAgreement && (clubDisplayName || roleLabel || acceptance || isAuthenticated) ? (
                <View style={styles.agreementContextBlock}>
                  {(clubDisplayName || roleLabel) ? (
                    <View style={styles.facilityContextRow}>
                      {clubDisplayName ? (
                        <View style={styles.facilityNameGroup}>
                          <Building2 size={15} color={Colors.brand.primary} strokeWidth={2} />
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
                      <CheckCircle2
                        size={16}
                        color={Colors.status.success}
                        strokeWidth={2.2}
                      />
                      <View style={styles.acceptanceCopyCol}>
                        <AppText style={styles.acceptedTitle}>
                          Agreement Accepted & Legally Active
                        </AppText>
                        <AppText style={styles.acceptedMeta}>
                          Accepted {formatDateTime(acceptance.accepted_at)}
                          {user?.full_name ? ` by ${user.full_name}` : ''}
                        </AppText>
                      </View>
                    </View>
                  ) : isAuthenticated ? (
                    <View style={styles.pendingStrip}>
                      <View style={styles.pendingTopRow}>
                        <ShieldAlert
                          size={16}
                          color={Colors.status.warning}
                          strokeWidth={2}
                        />
                        <AppText style={styles.pendingTitle}>
                          Facility Acceptance Required
                        </AppText>
                      </View>
                      <AppText style={styles.pendingSubtitle}>
                        Review the operational agreement terms below and confirm acceptance
                        {clubDisplayName ? ` for ${clubDisplayName}` : ''}.
                      </AppText>

                      {acceptError ? (
                        <View style={styles.acceptErrorRow}>
                          <AlertCircle size={14} color={Colors.status.error} />
                          <AppText style={styles.acceptErrorText}>{acceptError}</AppText>
                        </View>
                      ) : null}

                      <View style={styles.acceptBtnRow}>
                        <Button
                          label={isAccepting ? 'Recording Acceptance...' : 'Accept Operating Agreement'}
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
              ) : null}
            </View>

            {/* Separator between Document Header Info and Clauses */}
            <View style={styles.majorSeparator} />

            {/* Legal Document Content */}
            <LegalMarkdownBody content={document.content} />

            {/* Subtle Footer Section */}
            <View style={styles.footerBlock}>
              <AppText style={styles.footerText}>
                Applies to registered members and club facilities on {PRODUCT_NAME}.
              </AppText>
              {isAuthenticated ? (
                <Pressable
                  style={styles.footerLinkRow}
                  onPress={() =>
                    router.push(
                      (isClubContext
                        ? '/club-portal/help-support'
                        : '/player/help-support') as any
                    )
                  }
                  hitSlop={8}
                  accessibilityRole="button"
                >
                  <AppText style={styles.footerLinkText}>
                    Questions? Visit Help & Support
                  </AppText>
                  <ArrowRight size={14} color={Colors.brand.primary} strokeWidth={2.2} />
                </Pressable>
              ) : null}
            </View>
          </View>
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: Colors.background.primary,
  },
  header: {
    backgroundColor: Colors.surface.default,
    borderBottomWidth: 1,
    borderBottomColor: Colors.surface.border,
    paddingHorizontal: Spacing[4],
    paddingBottom: 10,
    zIndex: 10,
  },
  headerInner: {
    width: '100%',
    maxWidth: READING_MAX_WIDTH,
    alignSelf: 'center',
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  headerIconBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: Colors.surface.default,
    borderWidth: 1,
    borderColor: '#E2ECE7',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as any) : {}),
  },
  headerIconDisabled: {
    opacity: 0.45,
  },
  headerTitleCol: {
    flex: 1,
    minWidth: 0,
    justifyContent: 'center',
  },
  headerTitle: {
    fontWeight: '700',
    color: Colors.text.primary,
    lineHeight: 22,
  },
  copiedPill: {
    height: 30,
    paddingHorizontal: 10,
    borderRadius: Radius.full,
    backgroundColor: Colors.brand.primaryLight,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    flexShrink: 0,
  },
  copiedText: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.brand.primaryDark,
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
    color: Colors.text.secondary,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: Spacing[4],
    paddingTop: Spacing[4],
  },
  documentSheet: {
    width: '100%',
    maxWidth: READING_MAX_WIDTH,
    alignSelf: 'center',
    backgroundColor: Colors.surface.default,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    borderRadius: Radius.lg,
    padding: 22,
  },
  documentSheetCompact: {
    padding: 16,
  },
  docInfoSection: {
    gap: 8,
  },
  eyebrowRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
  },
  eyebrowLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.brand.primary,
    letterSpacing: 0.7,
  },
  statusInline: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  statusText: {
    fontSize: 12,
    fontWeight: '600',
  },
  docMainTitle: {
    fontSize: 20,
    fontWeight: '700',
    color: Colors.text.primary,
    lineHeight: 27,
  },
  docMainTitleCompact: {
    fontSize: 18,
    lineHeight: 24,
  },
  metaLine: {
    fontSize: 13,
    fontWeight: '500',
    color: Colors.text.secondary,
    lineHeight: 18,
  },
  revisionText: {
    fontSize: 12.5,
    color: Colors.text.secondary,
    lineHeight: 18,
  },
  agreementContextBlock: {
    marginTop: Spacing[2],
    paddingTop: Spacing[3],
    borderTopWidth: 1,
    borderTopColor: Colors.surface.borderLight,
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
    color: Colors.text.primary,
  },
  roleTag: {
    backgroundColor: Colors.background.primary,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: Radius.sm,
    flexShrink: 0,
  },
  roleTagText: {
    fontSize: 11,
    fontWeight: '600',
    color: Colors.text.secondary,
  },
  acceptedStrip: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 9,
    backgroundColor: '#F3FAF6',
    borderWidth: 1,
    borderColor: '#CBE7D5',
    borderRadius: Radius.md,
    padding: 11,
  },
  acceptanceCopyCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  acceptedTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.brand.primaryDark,
  },
  acceptedMeta: {
    fontSize: 12,
    lineHeight: 17,
    color: Colors.status.success,
  },
  pendingStrip: {
    backgroundColor: Colors.status.warningBg,
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: Radius.md,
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
    fontWeight: '700',
    color: '#92400E',
  },
  pendingSubtitle: {
    fontSize: 12.5,
    lineHeight: 18,
    color: Colors.status.warning,
  },
  acceptErrorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  acceptErrorText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '600',
    color: Colors.status.error,
  },
  acceptBtnRow: {
    alignSelf: 'flex-start',
    marginTop: 2,
  },
  acceptSuccessNote: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.status.success,
  },
  majorSeparator: {
    height: 1,
    backgroundColor: Colors.surface.border,
    marginTop: Spacing[4],
    marginBottom: Spacing[4],
  },
  footerBlock: {
    marginTop: Spacing[5],
    paddingTop: Spacing[3.5],
    borderTopWidth: 1,
    borderTopColor: Colors.surface.border,
    gap: 8,
  },
  footerText: {
    fontSize: 12.5,
    lineHeight: 18,
    color: Colors.text.secondary,
  },
  footerLinkRow: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingVertical: 2,
    ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as any) : {}),
  },
  footerLinkText: {
    fontSize: 13,
    fontWeight: '600',
    color: Colors.brand.primary,
  },
});
