/**
 * Pickleball — Standardized Platform Admin Legal Document Manager
 *
 * Dedicated administrative interface for managing:
 * - Player Terms of Service (player_terms)
 * - Club Terms of Service (club_terms)
 * - Privacy Policy (privacy_policy)
 * - Club Agreement (club_agreement)
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Edit2,
  Eye,
  FileCheck,
  FileText,
  Plus,
  RefreshCw,
  Send,
  Shield,
  X,
} from 'lucide-react-native';

import { AppText } from '@/components/AppText';
import {
  LegalDocumentDetailResponse,
  LegalDocumentVersionItem,
  platformLegalApi,
} from '@/services/api';

import {
  LegalAudienceBadge,
  LegalEmptyState,
  LegalPageHeader,
  LegalPreviewModal,
  LegalPublishConfirmModal,
  LegalStatusBadge,
} from './legal/LegalSharedComponents';
import {
  LegalDocumentEditorModal,
  LegalEditorFormData,
} from './legal/LegalDocumentEditorModal';
import { LegalVersionHistoryCard } from './legal/LegalVersionHistoryCard';

export type LegalDocType = 'player_terms' | 'club_terms' | 'privacy_policy' | 'club_agreement';

interface LegalDocumentManagerProps {
  documentType: LegalDocType;
  onBack?: () => void;
}

interface DocMetaConfig {
  title: string;
  subtitle: string;
  icon: any;
  defaultTitle: string;
}

const DOC_CONFIGS: Record<LegalDocType, DocMetaConfig> = {
  player_terms: {
    title: 'Player Terms of Service',
    subtitle: 'Active player agreement & version history',
    icon: FileText,
    defaultTitle: 'Player Terms of Service',
  },
  club_terms: {
    title: 'Club Terms of Service',
    subtitle: 'Active facility terms & version history',
    icon: FileText,
    defaultTitle: 'Club & Facility Terms of Service',
  },
  privacy_policy: {
    title: 'Privacy Policy',
    subtitle: 'Platform data policy & version history',
    icon: Shield,
    defaultTitle: 'Platform Privacy Policy',
  },
  club_agreement: {
    title: 'Club Agreement',
    subtitle: 'Required on club registration',
    icon: FileCheck,
    defaultTitle: 'Club/Facility Operating Agreement',
  },
};

function formatLegalDate(iso?: string | null, fallback = 'Immediate'): string {
  if (!iso) return fallback;
  try {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return fallback;
    return d.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  } catch {
    return fallback;
  }
}

export function LegalDocumentManager({ documentType, onBack }: LegalDocumentManagerProps) {
  const router = useRouter();
  const { width } = useWindowDimensions();
  const isNarrow = width < 480;

  const config = DOC_CONFIGS[documentType] || DOC_CONFIGS.player_terms;
  const IconComponent = config.icon;

  // Data states
  const [docDetail, setDocDetail] = useState<LegalDocumentDetailResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Content reading toggle
  const [isContentExpanded, setIsContentExpanded] = useState(false);

  // Modals
  const [editorModalOpen, setEditorModalOpen] = useState(false);
  const [editorInitialData, setEditorInitialData] = useState<LegalEditorFormData>({
    version: '',
    title: '',
    content: '',
    requires_renewed_acceptance: false,
  });
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Publish Confirm Modal
  const [publishModalOpen, setPublishModalOpen] = useState(false);
  const [versionToPublish, setVersionToPublish] = useState<LegalDocumentVersionItem | null>(null);

  // Preview Modal
  const [previewVersion, setPreviewVersion] = useState<LegalDocumentVersionItem | null>(null);

  const clearAlerts = () => {
    setError(null);
    setSuccessMsg(null);
  };

  const loadDocument = useCallback(async (isSilent = false) => {
    if (!isSilent) setIsLoading(true);
    else setIsRefreshing(true);
    clearAlerts();

    try {
      // First attempt fast by-type lookup
      try {
        const detail = await platformLegalApi.getDocumentByType(documentType);
        if (detail && detail.id) {
          setDocDetail(detail);
          setIsLoading(false);
          setIsRefreshing(false);
          return;
        }
      } catch {
        // Fallback to list search
      }

      // Fallback: list all documents and find matching document_type
      const docs = await platformLegalApi.listDocuments();
      const match = docs.find((d) => d.document_type === documentType);
      if (match) {
        const detail = await platformLegalApi.getDocument(match.id);
        setDocDetail(detail);
      } else {
        setError(`No document record found for "${config.title}".`);
      }
    } catch (err: any) {
      setError(err?.response?.data?.detail || err?.message || 'Failed to load document details');
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, [documentType, config.title]);

  useEffect(() => {
    loadDocument();
  }, [loadDocument]);

  // Derived versions
  const publishedVersion = docDetail?.current_version || null;
  const draftVersions = (docDetail?.versions || []).filter((v) => v.status === 'draft');
  const activeDraft = draftVersions.length > 0 ? draftVersions[0] : null;
  const allVersions = docDetail?.versions || [];

  // Open Draft Editor for New Version
  const handleOpenNewDraft = (baseVersion?: LegalDocumentVersionItem | null) => {
    clearAlerts();
    const nextVer = baseVersion
      ? `${(parseFloat(baseVersion.version) + 0.1).toFixed(1)}`
      : '1.0';

    setEditorInitialData({
      version: nextVer,
      title: baseVersion?.title || docDetail?.title || config.defaultTitle,
      content: baseVersion?.content || '',
      change_summary: '',
      requires_renewed_acceptance: false,
      effective_date: new Date().toISOString().split('T')[0],
    });
    setEditorModalOpen(true);
  };

  // Open Draft Editor for Existing Draft
  const handleEditDraft = (draft: LegalDocumentVersionItem) => {
    clearAlerts();
    setEditorInitialData({
      versionId: draft.id,
      version: draft.version,
      title: draft.title,
      content: draft.content,
      change_summary: draft.change_summary || '',
      requires_renewed_acceptance: Boolean(draft.requires_renewed_acceptance),
      effective_date: draft.effective_date ? draft.effective_date.split('T')[0] : '',
    });
    setEditorModalOpen(true);
  };

  // Save Draft Handler
  const handleSaveDraft = async (formData: LegalEditorFormData) => {
    if (!docDetail) return;
    setIsSubmitting(true);
    clearAlerts();
    try {
      if (formData.versionId) {
        // Update existing draft
        await platformLegalApi.updateVersion(formData.versionId, {
          title: formData.title.trim() || config.defaultTitle,
          content: formData.content.trim(),
          change_summary: formData.change_summary?.trim(),
          requires_renewed_acceptance: formData.requires_renewed_acceptance,
          effective_date: formData.effective_date
            ? new Date(formData.effective_date).toISOString()
            : undefined,
        });
        setSuccessMsg(`Draft version ${formData.version} updated successfully.`);
      } else {
        // Create new draft
        await platformLegalApi.createVersion(docDetail.id, {
          version: formData.version.trim(),
          title: formData.title.trim() || config.defaultTitle,
          content: formData.content.trim(),
          change_summary: formData.change_summary?.trim(),
          requires_renewed_acceptance: formData.requires_renewed_acceptance,
          effective_date: formData.effective_date
            ? new Date(formData.effective_date).toISOString()
            : undefined,
        });
        setSuccessMsg(`New draft version ${formData.version} created.`);
      }
      setEditorModalOpen(false);
      await loadDocument(true);
    } catch (err: any) {
      setError(err?.response?.data?.detail || err?.message || 'Failed to save draft version');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Publish from Editor Handler
  const handlePublishFromEditor = async (formData: LegalEditorFormData) => {
    if (!docDetail) return;
    setIsSubmitting(true);
    clearAlerts();
    try {
      let versionId = formData.versionId;
      if (!versionId) {
        const created = await platformLegalApi.createVersion(docDetail.id, {
          version: formData.version.trim(),
          title: formData.title.trim() || config.defaultTitle,
          content: formData.content.trim(),
          change_summary: formData.change_summary?.trim(),
          requires_renewed_acceptance: formData.requires_renewed_acceptance,
        });
        versionId = created.id;
      }

      await platformLegalApi.publishVersion(versionId, {
        effective_date: new Date().toISOString(),
        requires_renewed_acceptance: formData.requires_renewed_acceptance,
        change_summary: formData.change_summary || undefined,
      });

      setSuccessMsg(`Version ${formData.version} published live successfully.`);
      setEditorModalOpen(false);
      await loadDocument(true);
    } catch (err: any) {
      setError(err?.response?.data?.detail || err?.message || 'Failed to publish version');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Confirm Publish Handler
  const handleConfirmPublish = async () => {
    if (!versionToPublish) return;
    setIsSubmitting(true);
    clearAlerts();
    try {
      await platformLegalApi.publishVersion(versionToPublish.id, {
        effective_date: new Date().toISOString(),
        requires_renewed_acceptance: versionToPublish.requires_renewed_acceptance,
        change_summary: versionToPublish.change_summary || undefined,
      });
      setSuccessMsg(
        `Version ${versionToPublish.version} has been published and is now the active official version.`
      );
      setPublishModalOpen(false);
      setVersionToPublish(null);
      await loadDocument(true);
    } catch (err: any) {
      setError(err?.response?.data?.detail || err?.message || 'Failed to publish version');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleBack = () => {
    if (onBack) {
      onBack();
    } else {
      router.push('/platform/settings' as any);
    }
  };

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.contentContainer}
      showsVerticalScrollIndicator={false}
    >
      {/* ─── Compact Toolbar Header ───────────────────────────────────── */}
      <LegalPageHeader
        title={config.title}
        subtitle={config.subtitle}
        icon={IconComponent}
        onBack={handleBack}
        primaryAction={{
          label: 'New Version',
          icon: Plus,
          onPress: () => handleOpenNewDraft(publishedVersion),
        }}
        secondaryAction={{
          label: 'Refresh',
          icon: RefreshCw,
          onPress: () => loadDocument(true),
          disabled: isRefreshing,
        }}
      />

      {/* ─── Status Alerts ─────────────────────────────────────────────── */}
      {error && (
        <View style={styles.alertError}>
          <AlertCircle size={15} color="#DC2626" />
          <AppText style={styles.alertErrorText}>{error}</AppText>
          <TouchableOpacity onPress={clearAlerts} style={styles.alertDismissBtn}>
            <X size={14} color="#DC2626" />
          </TouchableOpacity>
        </View>
      )}

      {successMsg && (
        <View style={styles.alertSuccess}>
          <CheckCircle2 size={15} color="#15803D" />
          <AppText style={styles.alertSuccessText}>{successMsg}</AppText>
          <TouchableOpacity onPress={clearAlerts} style={styles.alertDismissBtn}>
            <X size={14} color="#15803D" />
          </TouchableOpacity>
        </View>
      )}

      {/* ─── Main Content ──────────────────────────────────────────────── */}
      {isLoading ? (
        <View style={styles.loadingWrap}>
          <ActivityIndicator size="small" color="#15803D" />
          <AppText style={styles.loadingText}>Loading document information...</AppText>
        </View>
      ) : (
        <View style={styles.cardsStack}>
          {/* ─── 1. ACTIVE PUBLISHED VERSION CARD ──────────────────────────── */}
          <View style={styles.card}>
            <View style={styles.cardHeader}>
              <View style={styles.cardHeaderLeft}>
                <LegalStatusBadge status="published" size="md" />
                {publishedVersion && (
                  <View style={styles.versionBadge}>
                    <AppText style={styles.versionBadgeText}>
                      v{publishedVersion.version}
                    </AppText>
                  </View>
                )}
                {docDetail?.target_audience && (
                  <LegalAudienceBadge audience={docDetail.target_audience} />
                )}
              </View>

              {publishedVersion && (
                <View style={styles.cardHeaderActions}>
                  <TouchableOpacity
                    style={styles.btnSecondary}
                    onPress={() => setPreviewVersion(publishedVersion)}
                    activeOpacity={0.7}
                  >
                    <Eye size={13.5} color="#0F2E28" />
                    <AppText style={styles.btnSecondaryText}>Preview</AppText>
                  </TouchableOpacity>
                </View>
              )}
            </View>

            {publishedVersion ? (
              <>
                {/* Flat Metadata Strip (Zero nested boxes) */}
                <View style={styles.metaStrip}>
                  <View style={styles.metaCell}>
                    <AppText style={styles.metaCellLabel}>Effective</AppText>
                    <AppText style={styles.metaCellValue}>
                      {formatLegalDate(publishedVersion.effective_date, 'Immediate')}
                    </AppText>
                  </View>

                  <View style={styles.metaVerticalDivider} />

                  <View style={styles.metaCell}>
                    <AppText style={styles.metaCellLabel}>Published</AppText>
                    <AppText style={styles.metaCellValue}>
                      {formatLegalDate(publishedVersion.published_at, '—')}
                    </AppText>
                  </View>

                  <View style={styles.metaVerticalDivider} />

                  <View style={styles.metaCell}>
                    <AppText style={styles.metaCellLabel}>Re-acceptance</AppText>
                    <AppText style={styles.metaCellValue}>
                      {publishedVersion.requires_renewed_acceptance ? 'Mandatory' : 'Optional'}
                    </AppText>
                  </View>
                </View>

                {/* Clean Key-Value Rows */}
                {publishedVersion.change_summary ? (
                  <View style={styles.infoLineRow}>
                    <AppText style={styles.infoLineLabel}>Summary</AppText>
                    <AppText style={styles.infoLineValue}>{publishedVersion.change_summary}</AppText>
                  </View>
                ) : null}

                {docDetail?.applicable_roles && docDetail.applicable_roles.length > 0 ? (
                  <View style={styles.infoLineRow}>
                    <AppText style={styles.infoLineLabel}>
                      Applies to ({docDetail.is_mandatory === false ? 'Optional' : 'Mandatory'})
                    </AppText>
                    <AppText style={styles.infoLineValue}>
                      {docDetail.applicable_roles
                        .map((r) => r.replace(/_/g, ' ').replace(/\b\w/g, (ch) => ch.toUpperCase()))
                        .join(' · ')}
                    </AppText>
                  </View>
                ) : null}

                {/* Content Preview with Expand Toggle */}
                <View style={styles.contentPreviewSection}>
                  <TouchableOpacity
                    style={styles.previewToggleRow}
                    onPress={() => setIsContentExpanded((p) => !p)}
                    activeOpacity={0.7}
                  >
                    <AppText style={styles.previewToggleTitle}>Document Content</AppText>
                    <View style={styles.previewToggleRight}>
                      <AppText style={styles.previewToggleActionText}>
                        {isContentExpanded ? 'Collapse' : 'Expand full text'}
                      </AppText>
                      {isContentExpanded ? (
                        <ChevronUp size={15} color="#15803D" />
                      ) : (
                        <ChevronDown size={15} color="#15803D" />
                      )}
                    </View>
                  </TouchableOpacity>

                  <View style={styles.contentTextBox}>
                    <AppText
                      style={styles.contentText}
                      numberOfLines={isContentExpanded ? undefined : 4}
                    >
                      {publishedVersion.content}
                    </AppText>
                  </View>
                </View>
              </>
            ) : (
              <LegalEmptyState
                icon={FileText}
                title="No Published Version"
                description="Create and publish a draft version to activate this document."
                actionLabel="Create Initial Version"
                onAction={() => handleOpenNewDraft(null)}
              />
            )}
          </View>

          {/* ─── 2. PENDING DRAFT VERSION CARD (IF AVAILABLE) ──────────────── */}
          {activeDraft && (
            <View style={[styles.card, styles.draftCard]}>
              <View style={styles.cardHeader}>
                <View style={styles.cardHeaderLeft}>
                  <LegalStatusBadge status="draft" size="md" />
                  <View style={styles.versionBadge}>
                    <AppText style={styles.versionBadgeText}>v{activeDraft.version}</AppText>
                  </View>
                </View>

                <View style={styles.cardHeaderActions}>
                  <TouchableOpacity
                    style={styles.btnSecondary}
                    onPress={() => setPreviewVersion(activeDraft)}
                    activeOpacity={0.7}
                  >
                    <Eye size={13.5} color="#0F2E28" />
                    <AppText style={styles.btnSecondaryText}>Preview</AppText>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={styles.btnSecondary}
                    onPress={() => handleEditDraft(activeDraft)}
                    activeOpacity={0.7}
                  >
                    <Edit2 size={13.5} color="#0F2E28" />
                    <AppText style={styles.btnSecondaryText}>Edit</AppText>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={styles.btnPublishPrimary}
                    onPress={() => {
                      setVersionToPublish(activeDraft);
                      setPublishModalOpen(true);
                    }}
                    activeOpacity={0.8}
                  >
                    <Send size={12.5} color="#FFFFFF" />
                    <AppText style={styles.btnPublishPrimaryText}>Publish</AppText>
                  </TouchableOpacity>
                </View>
              </View>

              <View style={styles.metaStrip}>
                <View style={styles.metaCell}>
                  <AppText style={styles.metaCellLabel}>Created</AppText>
                  <AppText style={styles.metaCellValue}>
                    {formatLegalDate(activeDraft.created_at, '—')}
                  </AppText>
                </View>

                <View style={styles.metaVerticalDivider} />

                <View style={styles.metaCell}>
                  <AppText style={styles.metaCellLabel}>Effective</AppText>
                  <AppText style={styles.metaCellValue}>
                    {formatLegalDate(activeDraft.effective_date, 'Immediate')}
                  </AppText>
                </View>

                <View style={styles.metaVerticalDivider} />

                <View style={styles.metaCell}>
                  <AppText style={styles.metaCellLabel}>Re-acceptance</AppText>
                  <AppText style={styles.metaCellValue}>
                    {activeDraft.requires_renewed_acceptance ? 'Mandatory' : 'Optional'}
                  </AppText>
                </View>
              </View>

              {activeDraft.change_summary ? (
                <View style={styles.infoLineRow}>
                  <AppText style={styles.infoLineLabel}>Planned Changes</AppText>
                  <AppText style={styles.infoLineValue}>{activeDraft.change_summary}</AppText>
                </View>
              ) : null}
            </View>
          )}

          {/* ─── 3. STANDARDIZED VERSION HISTORY ───────────────────────────── */}
          <LegalVersionHistoryCard
            versions={allVersions}
            onPreviewVersion={(ver) => setPreviewVersion(ver)}
            onEditDraft={(ver) => handleEditDraft(ver)}
            onPublishDraft={(ver) => {
              setVersionToPublish(ver);
              setPublishModalOpen(true);
            }}
          />
        </View>
      )}

      {/* ─── STANDARDIZED DRAFT EDITOR MODAL ─────────────────────────────── */}
      <LegalDocumentEditorModal
        visible={editorModalOpen}
        documentTypeLabel={config.title}
        initialData={editorInitialData}
        isSubmitting={isSubmitting}
        onClose={() => setEditorModalOpen(false)}
        onSaveDraft={handleSaveDraft}
        onPublishNow={handlePublishFromEditor}
      />

      {/* ─── STANDARDIZED PUBLISH CONFIRM MODAL ──────────────────────────── */}
      <LegalPublishConfirmModal
        visible={publishModalOpen}
        documentTitle={config.title}
        versionString={versionToPublish?.version || '1.0'}
        requiresRenewedAcceptance={Boolean(versionToPublish?.requires_renewed_acceptance)}
        isSubmitting={isSubmitting}
        onConfirm={handleConfirmPublish}
        onCancel={() => {
          setPublishModalOpen(false);
          setVersionToPublish(null);
        }}
      />

      {/* ─── STANDARDIZED PREVIEW MODAL ──────────────────────────────────── */}
      <LegalPreviewModal
        visible={Boolean(previewVersion)}
        title={`${previewVersion?.title || config.title} (v${previewVersion?.version || ''})`}
        subtitle={`Status: ${(previewVersion?.status || '').toUpperCase()} • Effective: ${
          previewVersion?.effective_date
            ? new Date(previewVersion.effective_date).toLocaleDateString()
            : 'Immediate'
        }`}
        content={previewVersion?.content}
        onClose={() => setPreviewVersion(null)}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F8FAF9',
  },
  contentContainer: {
    paddingHorizontal: 0,
    paddingTop: 4,
    paddingBottom: 96,
    maxWidth: 780,
    width: '100%',
    alignSelf: 'center',
  },

  // ─── Alerts ───────────────────────────────────────────────────────────────
  alertError: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
    marginBottom: 10,
  },
  alertErrorText: {
    flex: 1,
    fontSize: 12,
    color: '#DC2626',
    fontWeight: '600',
  },
  alertSuccess: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#F0FDF4',
    borderWidth: 1,
    borderColor: '#BBF7D0',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
    marginBottom: 10,
  },
  alertSuccessText: {
    flex: 1,
    fontSize: 12,
    color: '#15803D',
    fontWeight: '600',
  },
  alertDismissBtn: {
    padding: 2,
  },

  loadingWrap: {
    paddingVertical: 40,
    alignItems: 'center',
    gap: 8,
  },
  loadingText: {
    fontSize: 12.5,
    color: '#64748B',
  },

  // ─── Card Stack ───────────────────────────────────────────────────────────
  cardsStack: {
    gap: 14,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 14,
    padding: 16,
    ...Platform.select({
      web: { boxShadow: '0 1px 3px rgba(15, 46, 40, 0.04)' },
      default: { elevation: 1 },
    }),
  },
  draftCard: {
    borderColor: '#FDE68A',
    borderLeftWidth: 3.5,
    borderLeftColor: '#D97706',
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
    marginBottom: 12,
    flexWrap: 'wrap',
    gap: 8,
  },
  cardHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  versionBadge: {
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  versionBadgeText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#0F2E28',
  },
  cardHeaderActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  btnSecondary: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 32,
    paddingHorizontal: 11,
    borderRadius: 8,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  btnSecondaryText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#0F2E28',
  },
  btnPublishPrimary: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 32,
    paddingHorizontal: 12,
    borderRadius: 8,
    backgroundColor: '#15803D',
  },
  btnPublishPrimaryText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#FFFFFF',
  },

  // ─── Flat Metadata Strip & Info Rows ──────────────────────────────────────
  metaStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  metaCell: {
    flex: 1,
    minWidth: 0,
  },
  metaVerticalDivider: {
    width: 1,
    height: 28,
    backgroundColor: '#E2E8F0',
    marginHorizontal: 12,
  },
  metaCellLabel: {
    fontSize: 11.5,
    fontWeight: '500',
    color: '#64748B',
    marginBottom: 2,
  },
  metaCellValue: {
    fontSize: 13.5,
    fontWeight: '700',
    color: '#0F2E28',
  },
  infoLineRow: {
    paddingVertical: 11,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
    gap: 3,
  },
  infoLineLabel: {
    fontSize: 11.5,
    fontWeight: '600',
    color: '#64748B',
  },
  infoLineValue: {
    fontSize: 13.5,
    fontWeight: '500',
    color: '#0F2E28',
    lineHeight: 19,
  },

  // ─── Preview Section ──────────────────────────────────────────────────────
  contentPreviewSection: {
    marginTop: 12,
  },
  previewToggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 2,
  },
  previewToggleTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0F2E28',
  },
  previewToggleRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  previewToggleActionText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: '#15803D',
  },
  contentTextBox: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    padding: 12,
    marginTop: 8,
  },
  contentText: {
    fontSize: 13,
    color: '#334155',
    lineHeight: 20,
  },
});
