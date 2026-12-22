/**
 * Pickleball — Standardized Platform Admin Legal Document Manager
 *
 * Unified management experience for:
 * - Player Terms of Service (player_terms)
 * - Club Terms of Service (club_terms)
 * - Privacy Policy (privacy_policy)
 * - Club Agreement (club_agreement)
 *
 * Views:
 * - overview: Status pills, Document Information card, Document Content card, Version History card, bottom actions
 * - preview: Dedicated scrollable formatted document reader
 * - history: Descending version history list with read-only inspection & draft actions
 * - editor: New version / Draft editor with auto-incremented versioning, Save Draft, Preview, and Publish
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { AlertCircle, CheckCircle2, FileText, X } from 'lucide-react-native';

import { AppText } from '@/components/AppText';
import {
  LegalDocumentDetailResponse,
  LegalDocumentVersionItem,
  platformLegalApi,
} from '@/services/api';

import {
  DocumentContentCard,
  DocumentMetadata,
  DocumentStatus,
  getNextLegalVersionNumber,
  LEGAL_DOC_CONFIGS,
  LegalDocType,
  LegalDocumentActions,
  LegalDocumentEditorView,
  LegalDocumentPreview,
  LegalEmptyState,
  LegalPublishConfirmModal,
  VersionHistoryCard,
  VersionHistoryList,
  formatLegalDisplayDate,
} from './legal';
import type { LegalEditorFormData } from './legal/LegalDocumentEditorModal';

export type { LegalDocType };

export interface LegalHeaderState {
  title: string;
  onBack?: () => void;
  showRefresh: boolean;
}

interface LegalDocumentManagerProps {
  documentType: LegalDocType;
  onBack?: () => void;
  refreshTrigger?: number;
  onRefreshingChange?: (refreshing: boolean) => void;
  onHeaderStateChange?: (state: LegalHeaderState) => void;
}

type ManagerView = 'overview' | 'preview' | 'history' | 'editor';

interface PreviewTarget {
  title: string;
  version: string;
  status: string;
  effectiveDate?: string | null;
  publishedAt?: string | null;
  changeSummary?: string | null;
  content?: string | null;
}

export function LegalDocumentManager({
  documentType,
  onBack,
  refreshTrigger = 0,
  onRefreshingChange,
  onHeaderStateChange,
}: LegalDocumentManagerProps) {
  const router = useRouter();
  const config = LEGAL_DOC_CONFIGS[documentType] || LEGAL_DOC_CONFIGS.player_terms;

  // Data state
  const [docDetail, setDocDetail] = useState<LegalDocumentDetailResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Sub-view navigation state
  const [activeView, setActiveView] = useState<ManagerView>('overview');
  const [previewReturnView, setPreviewReturnView] = useState<ManagerView>('overview');
  const [previewTarget, setPreviewTarget] = useState<PreviewTarget | null>(null);

  // Editor form state
  const [editorFormData, setEditorFormData] = useState<LegalEditorFormData>({
    version: '1.0',
    title: config.defaultDocumentTitle,
    content: '',
    change_summary: '',
    requires_renewed_acceptance: false,
    effective_date: new Date().toISOString().split('T')[0],
  });

  // Publish confirmation state
  const [publishModalOpen, setPublishModalOpen] = useState(false);
  const [pendingPublishSource, setPendingPublishSource] = useState<
    | { kind: 'draft'; draft: LegalDocumentVersionItem }
    | { kind: 'editor'; formData: LegalEditorFormData }
    | null
  >(null);

  useEffect(() => {
    onRefreshingChange?.(isRefreshing);
  }, [isRefreshing, onRefreshingChange]);

  // Reset sub-view if documentType changes
  useEffect(() => {
    setActiveView('overview');
    setPreviewTarget(null);
    setPublishModalOpen(false);
    setPendingPublishSource(null);
  }, [documentType]);

  const clearAlerts = () => {
    setError(null);
    setSuccessMsg(null);
  };

  const loadDocument = useCallback(
    async (isSilent = false) => {
      if (!isSilent) setIsLoading(true);
      else setIsRefreshing(true);
      clearAlerts();

      try {
        try {
          const detail = await platformLegalApi.getDocumentByType(documentType);
          if (detail && detail.id) {
            setDocDetail(detail);
            return;
          }
        } catch {
          // Fallback to listing all documents and resolving by type
        }

        const docs = await platformLegalApi.listDocuments();
        const match = docs.find((d) => d.document_type === documentType);
        if (match) {
          const detail = await platformLegalApi.getDocument(match.id);
          setDocDetail(detail);
        } else {
          setError(`No document record found for "${config.title}".`);
        }
      } catch (err: any) {
        setError(
          err?.response?.data?.detail ||
            err?.message ||
            'Failed to load document details'
        );
      } finally {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    },
    [documentType, config.title]
  );

  useEffect(() => {
    loadDocument();
  }, [loadDocument]);

  useEffect(() => {
    if (refreshTrigger > 0) {
      loadDocument(true);
    }
  }, [refreshTrigger, loadDocument]);

  const allVersions = useMemo(() => docDetail?.versions || [], [docDetail]);
  const publishedVersion = docDetail?.current_version || null;
  const draftVersions = useMemo(
    () => allVersions.filter((v) => (v.status || '').toLowerCase() === 'draft'),
    [allVersions]
  );
  const activeDraft = draftVersions.length > 0 ? draftVersions[0] : null;
  const primaryVersion = publishedVersion || activeDraft || null;

  const audienceLabel = useMemo(() => {
    const raw = (docDetail?.target_audience || '').toLowerCase().trim();
    if (raw === 'player') return 'Players';
    if (raw === 'club') return 'Clubs';
    if (raw === 'all') return 'All Users';
    return config.audienceLabel;
  }, [docDetail?.target_audience, config.audienceLabel]);

  const existingVersionStrings = useMemo(
    () => allVersions.map((v) => v.version).filter(Boolean),
    [allVersions]
  );

  const navigateExitOverview = useCallback(() => {
    if (onBack) {
      onBack();
    } else {
      router.push('/platform/settings' as any);
    }
  }, [onBack, router]);

  const handleSubBack = useCallback(() => {
    if (activeView === 'preview') {
      setActiveView(previewReturnView);
      setPreviewTarget(null);
      return;
    }
    if (activeView === 'history' || activeView === 'editor') {
      setActiveView('overview');
      return;
    }
    navigateExitOverview();
  }, [activeView, previewReturnView, navigateExitOverview]);

  const onHeaderStateChangeRef = useRef(onHeaderStateChange);
  onHeaderStateChangeRef.current = onHeaderStateChange;

  useEffect(() => {
    if (!onHeaderStateChangeRef.current) return;
    if (activeView === 'overview') {
      onHeaderStateChangeRef.current({
        title: config.title,
        onBack: onBack,
        showRefresh: true,
      });
    } else if (activeView === 'history') {
      onHeaderStateChangeRef.current({
        title: 'Version History',
        onBack: handleSubBack,
        showRefresh: true,
      });
    } else if (activeView === 'preview') {
      onHeaderStateChangeRef.current({
        title: 'Document Preview',
        onBack: handleSubBack,
        showRefresh: false,
      });
    } else if (activeView === 'editor') {
      onHeaderStateChangeRef.current({
        title: editorFormData.versionId
          ? `Edit Draft v${editorFormData.version.replace(/^v/i, '')}`
          : 'New Version',
        onBack: handleSubBack,
        showRefresh: false,
      });
    }
  }, [
    activeView,
    config.title,
    onBack,
    handleSubBack,
    editorFormData.versionId,
    editorFormData.version,
  ]);

  const openVersionPreview = (
    ver: LegalDocumentVersionItem,
    returnTo: ManagerView
  ) => {
    setPreviewTarget({
      title: ver.title || config.defaultDocumentTitle,
      version: ver.version,
      status: ver.status,
      effectiveDate: ver.effective_date,
      publishedAt: ver.published_at,
      changeSummary: ver.change_summary,
      content: ver.content,
    });
    setPreviewReturnView(returnTo);
    setActiveView('preview');
  };

  const openUnsavedPreview = (data: LegalEditorFormData) => {
    setPreviewTarget({
      title: data.title.trim() || config.defaultDocumentTitle,
      version: data.version.trim() || '1.0',
      status: 'draft',
      effectiveDate: data.effective_date
        ? new Date(`${data.effective_date}T00:00:00.000Z`).toISOString()
        : null,
      publishedAt: null,
      changeSummary: data.change_summary,
      content: data.content,
    });
    setPreviewReturnView('editor');
    setActiveView('preview');
  };

  const openNewVersionEditor = () => {
    clearAlerts();
    const baseVersion = publishedVersion || activeDraft || null;
    const nextVersion = getNextLegalVersionNumber(allVersions);
    setEditorFormData({
      version: nextVersion,
      title: baseVersion?.title || docDetail?.title || config.defaultDocumentTitle,
      content: baseVersion?.content || '',
      change_summary: '',
      requires_renewed_acceptance: false,
      effective_date: new Date().toISOString().split('T')[0],
    });
    setActiveView('editor');
  };

  const openEditDraftEditor = (draft: LegalDocumentVersionItem) => {
    clearAlerts();
    setEditorFormData({
      versionId: draft.id,
      version: draft.version.replace(/^v/i, ''),
      title: draft.title || config.defaultDocumentTitle,
      content: draft.content || '',
      change_summary: draft.change_summary || '',
      requires_renewed_acceptance: Boolean(draft.requires_renewed_acceptance),
      effective_date: draft.effective_date
        ? draft.effective_date.split('T')[0]
        : new Date().toISOString().split('T')[0],
    });
    setActiveView('editor');
  };

  const parseIsoEffectiveDate = (dateStr?: string): string | undefined => {
    if (!dateStr || !dateStr.trim()) return undefined;
    const d = new Date(`${dateStr.trim()}T00:00:00.000Z`);
    return isNaN(d.getTime()) ? undefined : d.toISOString();
  };

  const handleSaveDraft = async (formData: LegalEditorFormData) => {
    if (!docDetail) return;
    setIsSubmitting(true);
    clearAlerts();
    try {
      const effectiveIso = parseIsoEffectiveDate(formData.effective_date);
      if (formData.versionId) {
        await platformLegalApi.updateVersion(formData.versionId, {
          title: formData.title.trim() || config.defaultDocumentTitle,
          content: formData.content.trim(),
          change_summary: formData.change_summary?.trim(),
          requires_renewed_acceptance: formData.requires_renewed_acceptance,
          effective_date: effectiveIso,
        });
        setSuccessMsg(`Draft v${formData.version} updated successfully.`);
      } else {
        await platformLegalApi.createVersion(docDetail.id, {
          version: formData.version.trim(),
          title: formData.title.trim() || config.defaultDocumentTitle,
          content: formData.content.trim(),
          change_summary: formData.change_summary?.trim(),
          requires_renewed_acceptance: formData.requires_renewed_acceptance,
          effective_date: effectiveIso,
        });
        setSuccessMsg(`Draft v${formData.version} saved without altering the active version.`);
      }
      setActiveView('overview');
      await loadDocument(true);
    } catch (err: any) {
      setError(
        err?.response?.data?.detail || err?.message || 'Failed to save draft version'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleConfirmPublish = async () => {
    if (!docDetail || !pendingPublishSource) return;
    setIsSubmitting(true);
    clearAlerts();
    try {
      if (pendingPublishSource.kind === 'draft') {
        const draft = pendingPublishSource.draft;
        await platformLegalApi.publishVersion(draft.id, {
          effective_date: draft.effective_date || new Date().toISOString(),
          requires_renewed_acceptance: draft.requires_renewed_acceptance,
          change_summary: draft.change_summary || undefined,
        });
        setSuccessMsg(`Version v${draft.version} published live.`);
      } else {
        const formData = pendingPublishSource.formData;
        const effectiveIso =
          parseIsoEffectiveDate(formData.effective_date) || new Date().toISOString();
        let targetVersionId = formData.versionId;

        if (!targetVersionId) {
          const created = await platformLegalApi.createVersion(docDetail.id, {
            version: formData.version.trim(),
            title: formData.title.trim() || config.defaultDocumentTitle,
            content: formData.content.trim(),
            change_summary: formData.change_summary?.trim(),
            requires_renewed_acceptance: formData.requires_renewed_acceptance,
            effective_date: effectiveIso,
          });
          targetVersionId = created.id;
        } else {
          await platformLegalApi.updateVersion(targetVersionId, {
            title: formData.title.trim() || config.defaultDocumentTitle,
            content: formData.content.trim(),
            change_summary: formData.change_summary?.trim(),
            requires_renewed_acceptance: formData.requires_renewed_acceptance,
            effective_date: effectiveIso,
          });
        }

        await platformLegalApi.publishVersion(targetVersionId, {
          effective_date: effectiveIso,
          requires_renewed_acceptance: formData.requires_renewed_acceptance,
          change_summary: formData.change_summary?.trim() || undefined,
        });
        setSuccessMsg(`Version v${formData.version} published live.`);
      }

      setPublishModalOpen(false);
      setPendingPublishSource(null);
      setActiveView('overview');
      await loadDocument(true);
    } catch (err: any) {
      setError(
        err?.response?.data?.detail || err?.message || 'Failed to publish version'
      );
      setPublishModalOpen(false);
    } finally {
      setIsSubmitting(false);
    }
  };

  if (isLoading) {
    return (
      <View style={styles.loadingWrap}>
        <ActivityIndicator size="small" color="#15803D" />
        <AppText style={styles.loadingText}>Loading document details...</AppText>
      </View>
    );
  }

  return (
    <View style={styles.root}>
      {/* Inline Alerts */}
      {error ? (
        <View style={styles.alertError}>
          <AlertCircle size={15} color="#DC2626" />
          <AppText style={styles.alertErrorText}>{error}</AppText>
          <TouchableOpacity onPress={clearAlerts} style={styles.alertDismissBtn}>
            <X size={14} color="#DC2626" />
          </TouchableOpacity>
        </View>
      ) : null}

      {successMsg ? (
        <View style={styles.alertSuccess}>
          <CheckCircle2 size={15} color="#15803D" />
          <AppText style={styles.alertSuccessText}>{successMsg}</AppText>
          <TouchableOpacity onPress={clearAlerts} style={styles.alertDismissBtn}>
            <X size={14} color="#15803D" />
          </TouchableOpacity>
        </View>
      ) : null}

      {/* View Switcher */}
      {activeView === 'preview' && previewTarget ? (
        <LegalDocumentPreview
          documentType={documentType}
          audience={
            documentType === 'player_terms' || documentType === 'player_privacy'
              ? 'player'
              : 'club'
          }
          title={previewTarget.title}
          version={previewTarget.version}
          status={previewTarget.status}
          effectiveDate={previewTarget.effectiveDate}
          content={previewTarget.content}
          backLabel={
            previewReturnView === 'editor'
              ? 'Back to Editor'
              : previewReturnView === 'history'
                ? 'Back to Version History'
                : 'Back'
          }
          onBack={handleSubBack}
        />
      ) : activeView === 'history' ? (
        <VersionHistoryList
          versions={allVersions}
          onViewVersion={(ver) => openVersionPreview(ver, 'history')}
          onEditDraft={(ver) => openEditDraftEditor(ver)}
          onPublishDraft={(ver) => {
            setPendingPublishSource({ kind: 'draft', draft: ver });
            setPublishModalOpen(true);
          }}
        />
      ) : activeView === 'editor' ? (
        <LegalDocumentEditorView
          documentTypeLabel={config.title}
          audienceLabel={audienceLabel}
          formData={editorFormData}
          existingVersionStrings={existingVersionStrings}
          isSubmitting={isSubmitting}
          onChange={setEditorFormData}
          onSaveDraft={handleSaveDraft}
          onPreview={openUnsavedPreview}
          onRequestPublish={(formData) => {
            setPendingPublishSource({ kind: 'editor', formData });
            setPublishModalOpen(true);
          }}
        />
      ) : (
        <View style={styles.overviewContainer}>
          <ScrollView
            style={styles.overviewScroll}
            contentContainerStyle={styles.overviewContent}
            showsVerticalScrollIndicator={false}
          >
            {/* 1. Compact Status Badges */}
            <DocumentStatus
              status={
                publishedVersion
                  ? 'published'
                  : activeDraft
                    ? 'draft'
                    : 'unset'
              }
              version={primaryVersion?.version}
              audienceLabel={audienceLabel}
              pendingDraft={publishedVersion ? activeDraft : null}
              onPressPendingDraft={(draft) => openEditDraftEditor(draft)}
            />

            {/* 2. Document Information Card or Empty State */}
            {primaryVersion ? (
              <>
                <DocumentMetadata
                  effectiveDate={primaryVersion.effective_date}
                  publishedAt={primaryVersion.published_at}
                  changeSummary={primaryVersion.change_summary}
                  requiresRenewedAcceptance={Boolean(
                    primaryVersion.requires_renewed_acceptance
                  )}
                  isDraftOnly={!publishedVersion && Boolean(activeDraft)}
                />

                {/* 3. Document Content Navigation Card */}
                <DocumentContentCard
                  onPress={() => openVersionPreview(primaryVersion, 'overview')}
                />
              </>
            ) : (
              <LegalEmptyState
                icon={FileText}
                title="No Version Created Yet"
                description="Create and publish an initial version to activate this legal document."
                actionLabel="New Version"
                onAction={openNewVersionEditor}
              />
            )}

            {/* 4. Version History Navigation Card */}
            <VersionHistoryCard
              totalVersions={allVersions.length}
              onPress={() => {
                clearAlerts();
                setActiveView('history');
              }}
            />
          </ScrollView>

          {/* 5. Bottom Actions Above Bottom Navigation */}
          <LegalDocumentActions
            onPreview={() => {
              if (primaryVersion) {
                openVersionPreview(primaryVersion, 'overview');
              }
            }}
            onNewVersion={openNewVersionEditor}
            previewDisabled={!primaryVersion}
          />
        </View>
      )}

      {/* Confirm Publish Modal */}
      <LegalPublishConfirmModal
        visible={publishModalOpen}
        documentTitle={config.title}
        versionString={
          pendingPublishSource?.kind === 'draft'
            ? pendingPublishSource.draft.version
            : pendingPublishSource?.kind === 'editor'
              ? pendingPublishSource.formData.version
              : '1.0'
        }
        effectiveDateLabel={
          pendingPublishSource?.kind === 'draft'
            ? formatLegalDisplayDate(
                pendingPublishSource.draft.effective_date,
                'Immediate (Today)'
              )
            : pendingPublishSource?.kind === 'editor'
              ? formatLegalDisplayDate(
                  parseIsoEffectiveDate(pendingPublishSource.formData.effective_date),
                  'Immediate (Today)'
                )
              : 'Immediate (Today)'
        }
        requiresRenewedAcceptance={
          pendingPublishSource?.kind === 'draft'
            ? Boolean(pendingPublishSource.draft.requires_renewed_acceptance)
            : Boolean(pendingPublishSource?.formData.requires_renewed_acceptance)
        }
        isSubmitting={isSubmitting}
        onConfirm={handleConfirmPublish}
        onCancel={() => {
          setPublishModalOpen(false);
          setPendingPublishSource(null);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    maxWidth: 780,
    width: '100%',
    alignSelf: 'center',
  },
  overviewContainer: {
    flex: 1,
    justifyContent: 'space-between',
  },
  overviewScroll: {
    flex: 1,
  },
  overviewContent: {
    paddingTop: 4,
    paddingBottom: 16,
    gap: 14,
  },
  loadingWrap: {
    flex: 1,
    paddingVertical: 48,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  loadingText: {
    fontSize: 13,
    color: '#64748B',
  },
  alertError: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    marginBottom: 10,
  },
  alertErrorText: {
    flex: 1,
    fontSize: 12.5,
    color: '#DC2626',
    fontWeight: '500',
  },
  alertSuccess: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#F0FDF4',
    borderWidth: 1,
    borderColor: '#BBF7D0',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    marginBottom: 10,
  },
  alertSuccessText: {
    flex: 1,
    fontSize: 12.5,
    color: '#15803D',
    fontWeight: '500',
  },
  alertDismissBtn: {
    padding: 2,
  },
});
