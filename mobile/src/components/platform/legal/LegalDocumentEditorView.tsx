/**
 * LegalDocumentEditorView
 *
 * Structured & Markdown New Version / Draft Editor:
 * - Document Type & Audience identification pills
 * - Auto-incremented Version number + Effective Date + Change Summary
 * - Structured Sections editor (editable Introduction + add/edit/reorder/remove numbered sections
 *   supporting subheadings, paragraphs, bullet lists, numbered lists, and bold text formatting)
 *   plus Raw Markdown mode synced cleanly without altering existing wording
 * - Footer actions above bottom navigation: Save Draft, Preview, Publish
 */

import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  ScrollView,
  StyleSheet,
  Switch,
  TextInput,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Bold,
  Calendar,
  Eye,
  Heading2,
  List,
  ListOrdered,
  Plus,
  Save,
  Send,
  Trash2,
} from 'lucide-react-native';

import { AppText } from '@/components/AppText';
import { FormLabel } from '@/components/FormPrimitives';
import {
  EditableLegalSection,
  parseLegalSections,
  serializeStructuredLegalContent,
} from '@/components/legal/legalDocumentConfig';
import type { LegalEditorFormData } from './LegalDocumentEditorModal';

export interface LegalDocumentEditorViewProps {
  documentTypeLabel: string;
  audienceLabel: string;
  formData: LegalEditorFormData;
  existingVersionStrings: string[];
  isSubmitting: boolean;
  onChange: (next: LegalEditorFormData) => void;
  onSaveDraft: (data: LegalEditorFormData) => void;
  onPreview: (data: LegalEditorFormData) => void;
  onRequestPublish: (data: LegalEditorFormData) => void;
}

function isValidIsoDateInput(dateStr?: string): boolean {
  if (!dateStr || !dateStr.trim()) return false;
  const trimmed = dateStr.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return false;
  const parsed = new Date(`${trimmed}T00:00:00.000Z`);
  return !isNaN(parsed.getTime());
}

export function LegalDocumentEditorView({
  documentTypeLabel,
  audienceLabel,
  formData,
  existingVersionStrings,
  isSubmitting,
  onChange,
  onSaveDraft,
  onPreview,
  onRequestPublish,
}: LegalDocumentEditorViewProps) {
  const { width } = useWindowDimensions();
  const isCompact = width < 380;

  const [validationError, setValidationError] = useState<string | null>(null);
  const [editorMode, setEditorMode] = useState<'structured' | 'markdown'>('structured');
  const [introduction, setIntroduction] = useState<string>('');
  const [sections, setSections] = useState<EditableLegalSection[]>([]);
  const [activeSectionIdx, setActiveSectionIdx] = useState<number | null>(null);
  const [rawSelection, setRawSelection] = useState<{ start: number; end: number }>({
    start: 0,
    end: 0,
  });

  // Hydrate structured fields once when editor opens for a document/versionId
  useEffect(() => {
    const parsed = parseLegalSections(formData.content);
    setIntroduction(parsed.introduction || '');
    if (parsed.sections.length > 0) {
      setSections(
        parsed.sections.map((s, idx) => ({
          id: `edit-sec-${idx}-${Date.now()}`,
          title: s.editableTitle,
          content: s.content,
        }))
      );
    } else if (parsed.fallbackBody) {
      setSections([
        {
          id: `edit-sec-0-${Date.now()}`,
          title: 'General Provisions',
          content: parsed.fallbackBody,
        },
      ]);
    } else {
      setSections([
        {
          id: `edit-sec-0-${Date.now()}`,
          title: 'Overview',
          content: '',
        },
      ]);
    }
    setActiveSectionIdx(0);
    // Re-run only when switching version/draft identity
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [formData.versionId]);

  const syncMarkdownFromStructured = (
    nextIntro: string,
    nextSections: EditableLegalSection[],
    overrides?: Partial<LegalEditorFormData>
  ) => {
    const mergedTitle = overrides?.title ?? formData.title;
    const mergedVer = overrides?.version ?? formData.version;
    const mergedDate = overrides?.effective_date ?? formData.effective_date;
    const serialized = serializeStructuredLegalContent({
      documentTitle: mergedTitle || documentTypeLabel,
      version: mergedVer || '1.0',
      effectiveDate: mergedDate,
      introduction: nextIntro,
      sections: nextSections,
    });
    onChange({
      ...formData,
      ...overrides,
      content: serialized,
    });
  };

  const handleModeSwitch = (nextMode: 'structured' | 'markdown') => {
    if (nextMode === editorMode) return;
    if (nextMode === 'structured') {
      const parsed = parseLegalSections(formData.content);
      setIntroduction(parsed.introduction || '');
      if (parsed.sections.length > 0) {
        setSections(
          parsed.sections.map((s, idx) => ({
            id: `edit-sec-${idx}-${Date.now()}`,
            title: s.editableTitle,
            content: s.content,
          }))
        );
      } else if (parsed.fallbackBody) {
        setSections([
          {
            id: `edit-sec-0-${Date.now()}`,
            title: 'General Provisions',
            content: parsed.fallbackBody,
          },
        ]);
      }
    }
    setEditorMode(nextMode);
  };

  const handleIntroChange = (text: string) => {
    setIntroduction(text);
    syncMarkdownFromStructured(text, sections);
  };

  const handleSectionTitleChange = (idx: number, titleText: string) => {
    const next = sections.map((s, i) => (i === idx ? { ...s, title: titleText } : s));
    setSections(next);
    syncMarkdownFromStructured(introduction, next);
  };

  const handleSectionContentChange = (idx: number, bodyText: string) => {
    const next = sections.map((s, i) => (i === idx ? { ...s, content: bodyText } : s));
    setSections(next);
    syncMarkdownFromStructured(introduction, next);
  };

  const handleAddSection = () => {
    const next = [
      ...sections,
      {
        id: `edit-sec-${Date.now()}-${sections.length}`,
        title: `Section ${sections.length + 1}`,
        content: '',
      },
    ];
    setSections(next);
    setActiveSectionIdx(next.length - 1);
    syncMarkdownFromStructured(introduction, next);
  };

  const handleMoveSection = (idx: number, direction: -1 | 1) => {
    const target = idx + direction;
    if (target < 0 || target >= sections.length) return;
    const next = [...sections];
    const [moved] = next.splice(idx, 1);
    next.splice(target, 0, moved);
    setSections(next);
    setActiveSectionIdx(target);
    syncMarkdownFromStructured(introduction, next);
  };

  const handleRemoveSection = (idx: number) => {
    if (sections.length <= 1) return;
    const next = sections.filter((_, i) => i !== idx);
    setSections(next);
    setActiveSectionIdx(Math.min(idx, next.length - 1));
    syncMarkdownFromStructured(introduction, next);
  };

  const insertFormatInSection = (idx: number, snippet: string) => {
    const sec = sections[idx];
    if (!sec) return;
    const current = sec.content || '';
    const prefix = current.trim().length > 0 && !current.endsWith('\n') ? '\n' : '';
    handleSectionContentChange(idx, `${current}${prefix}${snippet}`);
  };

  const insertFormatInRaw = (prefix: string, suffix = '') => {
    const content = formData.content || '';
    const start = Math.min(rawSelection.start, content.length);
    const end = Math.min(Math.max(rawSelection.end, start), content.length);
    const selectedText = content.slice(start, end);
    const insertion = suffix
      ? `${prefix}${selectedText || 'highlighted text'}${suffix}`
      : `${start > 0 && content[start - 1] !== '\n' ? '\n' : ''}${prefix}${selectedText}`;
    const updated = content.slice(0, start) + insertion + content.slice(end);
    onChange({ ...formData, content: updated });
  };

  const validateForm = (requireSummaryForPublish: boolean): boolean => {
    const cleanVer = formData.version.trim();
    if (!cleanVer) {
      setValidationError('Please enter a version number (e.g. 1.1).');
      return false;
    }
    if (!/^\d+(\.\d+){0,2}$/.test(cleanVer.replace(/^v/i, ''))) {
      setValidationError('Version must be numeric (e.g. 1.0 or 1.1).');
      return false;
    }
    if (!formData.versionId) {
      const normalized = cleanVer.replace(/^v/i, '').toLowerCase();
      const collision = existingVersionStrings.some(
        (v) => v.trim().replace(/^v/i, '').toLowerCase() === normalized
      );
      if (collision) {
        setValidationError(
          `Version ${cleanVer} already exists. Please use a newer version number.`
        );
        return false;
      }
    }
    if (!formData.title.trim()) {
      setValidationError('Please enter a document title.');
      return false;
    }
    if (!isValidIsoDateInput(formData.effective_date)) {
      setValidationError('Please enter a valid Effective Date in YYYY-MM-DD format.');
      return false;
    }
    if (requireSummaryForPublish && !(formData.change_summary || '').trim()) {
      setValidationError('Please enter a brief Change Summary describing this update.');
      return false;
    }
    if (editorMode === 'structured') {
      const hasEmptyTitle = sections.some((s) => !s.title.trim());
      if (hasEmptyTitle) {
        setValidationError('Every numbered section must have a heading.');
        return false;
      }
      const hasBodyContent =
        introduction.trim().length > 0 ||
        sections.some((s) => s.content.trim().length > 0);
      if (!hasBodyContent) {
        setValidationError('Document content cannot be empty.');
        return false;
      }
    } else if (!formData.content.trim()) {
      setValidationError('Document content cannot be empty.');
      return false;
    }
    setValidationError(null);
    return true;
  };

  const handleSetToday = () => {
    const today = new Date().toISOString().split('T')[0];
    if (editorMode === 'structured') {
      syncMarkdownFromStructured(introduction, sections, { effective_date: today });
    } else {
      onChange({ ...formData, effective_date: today });
    }
  };

  return (
    <View style={styles.root}>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {validationError ? (
          <View style={styles.errorBanner}>
            <AlertCircle size={16} color="#DC2626" />
            <AppText style={styles.errorText}>{validationError}</AppText>
          </View>
        ) : null}

        {/* Document Type, Version & Metadata Card */}
        <View style={styles.card}>
          <View style={styles.docTypeRow}>
            <View style={styles.docTypePill}>
              <AppText style={styles.docTypeText}>{documentTypeLabel}</AppText>
            </View>
            <View style={styles.audiencePill}>
              <AppText style={styles.audienceText}>{audienceLabel}</AppText>
            </View>
          </View>

          <View style={[styles.twoColRow, isCompact && styles.twoColStacked]}>
            <View style={styles.fieldCol}>
              <FormLabel label="Version Number" required style={styles.fieldLabel} />
              <TextInput
                style={[styles.input, Boolean(formData.versionId) && styles.inputReadonly]}
                value={formData.version}
                editable={!formData.versionId}
                onChangeText={(t) => {
                  const nextVer = t.replace(/^v/i, '');
                  if (editorMode === 'structured') {
                    syncMarkdownFromStructured(introduction, sections, { version: nextVer });
                  } else {
                    onChange({ ...formData, version: nextVer });
                  }
                }}
                placeholder="1.1"
                placeholderTextColor="#94A3B8"
              />
            </View>

            <View style={styles.fieldCol}>
              <View style={styles.labelRow}>
                <FormLabel label="Effective Date" required style={styles.fieldLabel} />
                <TouchableOpacity onPress={handleSetToday} hitSlop={6}>
                  <AppText style={styles.quickActionLink}>Today</AppText>
                </TouchableOpacity>
              </View>
              <View style={styles.dateInputWrap}>
                <Calendar size={15} color="#64748B" />
                <TextInput
                  style={styles.dateInput}
                  value={formData.effective_date || ''}
                  onChangeText={(t) => {
                    if (editorMode === 'structured') {
                      syncMarkdownFromStructured(introduction, sections, { effective_date: t });
                    } else {
                      onChange({ ...formData, effective_date: t });
                    }
                  }}
                  placeholder="YYYY-MM-DD"
                  placeholderTextColor="#94A3B8"
                  maxLength={10}
                />
              </View>
            </View>
          </View>

          <View style={styles.fieldBlock}>
            <FormLabel label="Document Title" required style={styles.fieldLabel} />
            <TextInput
              style={styles.input}
              value={formData.title}
              onChangeText={(t) => {
                if (editorMode === 'structured') {
                  syncMarkdownFromStructured(introduction, sections, { title: t });
                } else {
                  onChange({ ...formData, title: t });
                }
              }}
              placeholder={documentTypeLabel}
              placeholderTextColor="#94A3B8"
            />
          </View>

          <View style={styles.fieldBlock}>
            <FormLabel label="Change Summary" required style={styles.fieldLabel} />
            <TextInput
              style={styles.input}
              value={formData.change_summary || ''}
              onChangeText={(t) => onChange({ ...formData, change_summary: t })}
              placeholder="Summarize what changed in this version"
              placeholderTextColor="#94A3B8"
            />
          </View>

          <View style={styles.switchCard}>
            <View style={styles.switchTextCol}>
              <AppText style={styles.switchTitle}>Require Renewed Acceptance</AppText>
              <AppText style={styles.switchDesc}>
                Prompt active users to review and accept when published.
              </AppText>
            </View>
            <Switch
              value={Boolean(formData.requires_renewed_acceptance)}
              onValueChange={(v) =>
                onChange({ ...formData, requires_renewed_acceptance: v })
              }
              trackColor={{ false: '#CBD5E1', true: '#86EFAC' }}
              thumbColor={formData.requires_renewed_acceptance ? '#15803D' : '#F1F5F9'}
            />
          </View>
        </View>

        {/* Structured Legal Content Editor Card */}
        <View style={styles.card}>
          <View style={styles.editorHeader}>
            <AppText style={styles.fieldLabel}>Legal Content</AppText>

            <View style={styles.modeSwitcher}>
              <TouchableOpacity
                style={[
                  styles.modePill,
                  editorMode === 'structured' && styles.modePillActive,
                ]}
                onPress={() => handleModeSwitch('structured')}
                activeOpacity={0.75}
              >
                <AppText
                  style={[
                    styles.modePillText,
                    editorMode === 'structured' && styles.modePillTextActive,
                  ]}
                >
                  Structured
                </AppText>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.modePill,
                  editorMode === 'markdown' && styles.modePillActive,
                ]}
                onPress={() => handleModeSwitch('markdown')}
                activeOpacity={0.75}
              >
                <AppText
                  style={[
                    styles.modePillText,
                    editorMode === 'markdown' && styles.modePillTextActive,
                  ]}
                >
                  Markdown
                </AppText>
              </TouchableOpacity>
            </View>
          </View>

          {editorMode === 'structured' ? (
            <View style={styles.structuredWrap}>
              {/* Introduction */}
              <View style={styles.fieldBlock}>
                <AppText style={styles.subFieldLabel}>Introduction</AppText>
                <TextInput
                  style={styles.introArea}
                  value={introduction}
                  onChangeText={handleIntroChange}
                  placeholder="Short overview shown above the numbered sections..."
                  placeholderTextColor="#94A3B8"
                  multiline
                  textAlignVertical="top"
                />
              </View>

              {/* Numbered Sections */}
              <View style={styles.sectionsHeaderRow}>
                <AppText style={styles.subFieldLabel}>
                  Numbered Sections ({sections.length})
                </AppText>
                <TouchableOpacity
                  style={styles.addSectionBtn}
                  onPress={handleAddSection}
                  activeOpacity={0.75}
                >
                  <Plus size={14} color="#15803D" strokeWidth={2.3} />
                  <AppText style={styles.addSectionBtnText}>Add Section</AppText>
                </TouchableOpacity>
              </View>

              <View style={styles.sectionsList}>
                {sections.map((sec, idx) => {
                  const isFocused = activeSectionIdx === idx;
                  return (
                    <View
                      key={sec.id}
                      style={[styles.sectionCard, isFocused && styles.sectionCardFocused]}
                    >
                      <View style={styles.sectionTopBar}>
                        <View style={styles.sectionNumberBadge}>
                          <AppText style={styles.sectionNumberText}>{idx + 1}</AppText>
                        </View>

                        <TextInput
                          style={styles.sectionHeadingInput}
                          value={sec.title}
                          onFocus={() => setActiveSectionIdx(idx)}
                          onChangeText={(t) => handleSectionTitleChange(idx, t)}
                          placeholder={`Section ${idx + 1} Heading`}
                          placeholderTextColor="#94A3B8"
                        />

                        <View style={styles.sectionControls}>
                          <TouchableOpacity
                            style={[styles.miniIconBtn, idx === 0 && styles.miniBtnDisabled]}
                            onPress={() => handleMoveSection(idx, -1)}
                            disabled={idx === 0}
                            accessibilityLabel="Move section up"
                          >
                            <ArrowUp size={13} color="#475569" />
                          </TouchableOpacity>

                          <TouchableOpacity
                            style={[
                              styles.miniIconBtn,
                              idx === sections.length - 1 && styles.miniBtnDisabled,
                            ]}
                            onPress={() => handleMoveSection(idx, 1)}
                            disabled={idx === sections.length - 1}
                            accessibilityLabel="Move section down"
                          >
                            <ArrowDown size={13} color="#475569" />
                          </TouchableOpacity>

                          <TouchableOpacity
                            style={[
                              styles.miniIconBtn,
                              styles.miniDeleteBtn,
                              sections.length <= 1 && styles.miniBtnDisabled,
                            ]}
                            onPress={() => handleRemoveSection(idx)}
                            disabled={sections.length <= 1}
                            accessibilityLabel="Remove section"
                          >
                            <Trash2 size={13} color="#DC2626" />
                          </TouchableOpacity>
                        </View>
                      </View>

                      {/* Section Formatting Helpers */}
                      <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        contentContainerStyle={styles.toolbarRow}
                      >
                        <TouchableOpacity
                          style={styles.toolBtn}
                          onPress={() => insertFormatInSection(idx, '## Subheading')}
                          activeOpacity={0.7}
                        >
                          <Heading2 size={13} color="#0F2E28" />
                          <AppText style={styles.toolBtnText}>Subheading</AppText>
                        </TouchableOpacity>

                        <TouchableOpacity
                          style={styles.toolBtn}
                          onPress={() => insertFormatInSection(idx, '**Bold Text**: ')}
                          activeOpacity={0.7}
                        >
                          <Bold size={13} color="#0F2E28" />
                          <AppText style={styles.toolBtnText}>Bold</AppText>
                        </TouchableOpacity>

                        <TouchableOpacity
                          style={styles.toolBtn}
                          onPress={() => insertFormatInSection(idx, '- Bullet point')}
                          activeOpacity={0.7}
                        >
                          <List size={13} color="#0F2E28" />
                          <AppText style={styles.toolBtnText}>Bullet</AppText>
                        </TouchableOpacity>

                        <TouchableOpacity
                          style={styles.toolBtn}
                          onPress={() => insertFormatInSection(idx, '1. Numbered item')}
                          activeOpacity={0.7}
                        >
                          <ListOrdered size={13} color="#0F2E28" />
                          <AppText style={styles.toolBtnText}>Numbered</AppText>
                        </TouchableOpacity>
                      </ScrollView>

                      <TextInput
                        style={styles.sectionBodyInput}
                        value={sec.content}
                        onFocus={() => setActiveSectionIdx(idx)}
                        onChangeText={(t) => handleSectionContentChange(idx, t)}
                        placeholder="Enter section paragraphs, subheadings (##), bullet lists (-), and numbered clauses (1.)..."
                        placeholderTextColor="#94A3B8"
                        multiline
                        textAlignVertical="top"
                      />
                    </View>
                  );
                })}
              </View>
            </View>
          ) : (
            <View style={styles.structuredWrap}>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.toolbarRow}
              >
                <TouchableOpacity
                  style={styles.toolBtn}
                  onPress={() => insertFormatInRaw('### 1. ')}
                  activeOpacity={0.7}
                >
                  <Heading2 size={13} color="#0F2E28" />
                  <AppText style={styles.toolBtnText}>Section</AppText>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.toolBtn}
                  onPress={() => insertFormatInRaw('**', '**')}
                  activeOpacity={0.7}
                >
                  <Bold size={13} color="#0F2E28" />
                  <AppText style={styles.toolBtnText}>Bold</AppText>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.toolBtn}
                  onPress={() => insertFormatInRaw('- ')}
                  activeOpacity={0.7}
                >
                  <List size={13} color="#0F2E28" />
                  <AppText style={styles.toolBtnText}>Bullet</AppText>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.toolBtn}
                  onPress={() => insertFormatInRaw('1. ')}
                  activeOpacity={0.7}
                >
                  <ListOrdered size={13} color="#0F2E28" />
                  <AppText style={styles.toolBtnText}>Numbered</AppText>
                </TouchableOpacity>
              </ScrollView>

              <TextInput
                style={styles.textArea}
                value={formData.content}
                onChangeText={(t) => onChange({ ...formData, content: t })}
                onSelectionChange={(e) => setRawSelection(e.nativeEvent.selection)}
                placeholder="Write legal document markdown (#, ### 1., -, 1.)..."
                placeholderTextColor="#94A3B8"
                multiline
                textAlignVertical="top"
              />
            </View>
          )}
        </View>
      </ScrollView>

      {/* Bottom Sticky Action Row */}
      <View style={styles.footerBar}>
        <TouchableOpacity
          style={[styles.secondaryBtn, isSubmitting && styles.btnDisabled]}
          onPress={() => {
            if (validateForm(false)) onSaveDraft(formData);
          }}
          disabled={isSubmitting}
          activeOpacity={0.75}
          accessibilityRole="button"
          accessibilityLabel="Save as draft"
        >
          <Save size={15} color="#0F2E28" strokeWidth={2} />
          <AppText style={styles.secondaryBtnText} numberOfLines={1}>
            Save Draft
          </AppText>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.secondaryBtn, isSubmitting && styles.btnDisabled]}
          onPress={() => {
            if (validateForm(false)) onPreview(formData);
          }}
          disabled={isSubmitting}
          activeOpacity={0.75}
          accessibilityRole="button"
          accessibilityLabel="Preview draft"
        >
          <Eye size={15} color="#0F2E28" strokeWidth={2} />
          <AppText style={styles.secondaryBtnText} numberOfLines={1}>
            Preview
          </AppText>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.primaryBtn, isSubmitting && styles.btnDisabled]}
          onPress={() => {
            if (validateForm(true)) onRequestPublish(formData);
          }}
          disabled={isSubmitting}
          activeOpacity={0.82}
          accessibilityRole="button"
          accessibilityLabel="Publish version"
        >
          {isSubmitting ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <>
              <Send size={14} color="#FFFFFF" strokeWidth={2.1} />
              <AppText style={styles.primaryBtnText} numberOfLines={1}>
                Publish
              </AppText>
            </>
          )}
        </TouchableOpacity>
      </View>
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
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingBottom: 16,
    gap: 12,
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  errorText: {
    flex: 1,
    fontSize: 13,
    fontWeight: '500',
    color: '#DC2626',
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 16,
    padding: 16,
    gap: 14,
    ...Platform.select({
      web: { boxShadow: '0 2px 6px rgba(15, 46, 40, 0.04)' },
      default: { elevation: 1 },
    }),
  },
  docTypeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    flexWrap: 'wrap',
  },
  docTypePill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: '#EBF8EF',
    borderWidth: 1,
    borderColor: '#CBEBD4',
  },
  docTypeText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#15803D',
  },
  audiencePill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  audienceText: {
    fontSize: 12,
    fontWeight: '500',
    color: '#475569',
  },
  twoColRow: {
    flexDirection: 'row',
    gap: 12,
  },
  twoColStacked: {
    flexDirection: 'column',
  },
  fieldCol: {
    flex: 1,
    gap: 6,
  },
  fieldBlock: {
    gap: 6,
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  fieldLabel: {
    fontSize: 13.5,
    fontWeight: '600',
    color: '#0F2E28',
  },
  subFieldLabel: {
    fontSize: 12.5,
    fontWeight: '600',
    color: '#475569',
  },
  quickActionLink: {
    fontSize: 12.5,
    fontWeight: '600',
    color: '#15803D',
  },
  input: {
    height: 44,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 12,
    fontSize: 14,
    color: '#0F2E28',
  },
  inputReadonly: {
    backgroundColor: '#F8FAFC',
    color: '#64748B',
  },
  dateInputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 44,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 12,
  },
  dateInput: {
    flex: 1,
    fontSize: 14,
    color: '#0F2E28',
    height: '100%',
  },
  switchCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    backgroundColor: '#F8FAF9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    padding: 12,
  },
  switchTextCol: {
    flex: 1,
    gap: 2,
  },
  switchTitle: {
    fontSize: 13.5,
    fontWeight: '600',
    color: '#0F2E28',
  },
  switchDesc: {
    fontSize: 12,
    color: '#64748B',
    lineHeight: 17,
  },
  editorHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  modeSwitcher: {
    flexDirection: 'row',
    backgroundColor: '#F1F5F9',
    borderRadius: 10,
    padding: 3,
    gap: 2,
  },
  modePill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 7,
  },
  modePillActive: {
    backgroundColor: '#FFFFFF',
    ...Platform.select({
      web: { boxShadow: '0 1px 2px rgba(15, 46, 40, 0.08)' },
      default: { elevation: 1 },
    }),
  },
  modePillText: {
    fontSize: 12,
    fontWeight: '500',
    color: '#64748B',
  },
  modePillTextActive: {
    color: '#0F2E28',
    fontWeight: '600',
  },
  structuredWrap: {
    gap: 12,
  },
  introArea: {
    minHeight: 74,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13.5,
    lineHeight: 20,
    color: '#0F2E28',
  },
  sectionsHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  addSectionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#EBF8EF',
    borderWidth: 1,
    borderColor: '#CBEBD4',
  },
  addSectionBtnText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: '#15803D',
  },
  sectionsList: {
    gap: 12,
  },
  sectionCard: {
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    padding: 12,
    backgroundColor: '#FAFDFB',
    gap: 10,
  },
  sectionCardFocused: {
    borderColor: '#86EFAC',
    backgroundColor: '#FFFFFF',
  },
  sectionTopBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  sectionNumberBadge: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: '#EBF8EF',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  sectionNumberText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#15803D',
  },
  sectionHeadingInput: {
    flex: 1,
    height: 38,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 10,
    fontSize: 13.5,
    fontWeight: '600',
    color: '#0F2E28',
    minWidth: 0,
  },
  sectionControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    flexShrink: 0,
  },
  miniIconBtn: {
    width: 28,
    height: 28,
    borderRadius: 7,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  miniDeleteBtn: {
    borderColor: '#FECACA',
    backgroundColor: '#FEF2F2',
  },
  miniBtnDisabled: {
    opacity: 0.4,
  },
  toolbarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  toolBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 30,
    paddingHorizontal: 9,
    borderRadius: 8,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  toolBtnText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: '#0F2E28',
  },
  sectionBodyInput: {
    minHeight: 110,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 11,
    paddingVertical: 9,
    fontSize: 13.5,
    lineHeight: 20,
    color: '#0F2E28',
  },
  textArea: {
    minHeight: 260,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#FFFFFF',
    padding: 12,
    fontSize: 13.5,
    lineHeight: 20,
    color: '#0F2E28',
  },
  footerBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingTop: 10,
    paddingBottom: 6,
    backgroundColor: '#F8FAF9',
  },
  secondaryBtn: {
    flex: 1,
    height: 44,
    borderRadius: 12,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 8,
  },
  secondaryBtnText: {
    fontSize: 13.5,
    fontWeight: '600',
    color: '#0F2E28',
  },
  primaryBtn: {
    flex: 1,
    height: 44,
    borderRadius: 12,
    backgroundColor: '#15803D',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 8,
  },
  primaryBtnText: {
    fontSize: 13.5,
    fontWeight: '600',
    color: '#FFFFFF',
  },
  btnDisabled: {
    opacity: 0.55,
  },
});
