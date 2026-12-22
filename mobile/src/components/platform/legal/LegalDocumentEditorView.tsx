/**
 * LegalDocumentEditorView
 *
 * Dedicated full-screen New Version / Draft Editor experience:
 * - Document Type identifier badge
 * - Auto-incremented Version identifier + Effective Date + Change Summary
 * - Rich-text/Markdown formatting toolbar (H1, H2, Bold, Bullet, Numbered Clause) + editor
 * - Mandatory renewed acceptance switch
 * - Footer actions above bottom navigation: Save as Draft, Preview, and Publish (confirmed)
 */

import React, { useState } from 'react';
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
  Bold,
  Calendar,
  Eye,
  Heading1,
  Heading2,
  List,
  ListOrdered,
  Save,
  Send,
} from 'lucide-react-native';

import { AppText } from '@/components/AppText';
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
  const [selection, setSelection] = useState<{ start: number; end: number }>({
    start: 0,
    end: 0,
  });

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
    if (!formData.content.trim()) {
      setValidationError('Document content cannot be empty.');
      return false;
    }
    setValidationError(null);
    return true;
  };

  const applySnippet = (prefix: string, suffix = '') => {
    const content = formData.content || '';
    const start = Math.min(selection.start, content.length);
    const end = Math.min(Math.max(selection.end, start), content.length);
    const selectedText = content.slice(start, end);
    const insertion = suffix
      ? `${prefix}${selectedText || 'highlighted text'}${suffix}`
      : `${start > 0 && content[start - 1] !== '\n' ? '\n' : ''}${prefix}${selectedText}`;
    const updated = content.slice(0, start) + insertion + content.slice(end);
    onChange({ ...formData, content: updated });
  };

  const handleSetToday = () => {
    const today = new Date().toISOString().split('T')[0];
    onChange({ ...formData, effective_date: today });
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

        {/* Document Type & Identity Card */}
        <View style={styles.card}>
          <View style={styles.docTypeRow}>
            <View style={styles.docTypePill}>
              <AppText style={styles.docTypeText}>{documentTypeLabel}</AppText>
            </View>
            <View style={styles.audiencePill}>
              <AppText style={styles.audienceText}>{audienceLabel}</AppText>
            </View>
          </View>

          {/* Version + Effective Date */}
          <View style={[styles.twoColRow, isCompact && styles.twoColStacked]}>
            <View style={styles.fieldCol}>
              <AppText style={styles.fieldLabel}>Version Number *</AppText>
              <TextInput
                style={[styles.input, Boolean(formData.versionId) && styles.inputReadonly]}
                value={formData.version}
                editable={!formData.versionId}
                onChangeText={(t) =>
                  onChange({ ...formData, version: t.replace(/^v/i, '') })
                }
                placeholder="1.1"
                placeholderTextColor="#94A3B8"
              />
            </View>

            <View style={styles.fieldCol}>
              <View style={styles.labelRow}>
                <AppText style={styles.fieldLabel}>Effective Date *</AppText>
                <TouchableOpacity onPress={handleSetToday} hitSlop={6}>
                  <AppText style={styles.quickActionLink}>Today</AppText>
                </TouchableOpacity>
              </View>
              <View style={styles.dateInputWrap}>
                <Calendar size={15} color="#64748B" />
                <TextInput
                  style={styles.dateInput}
                  value={formData.effective_date || ''}
                  onChangeText={(t) => onChange({ ...formData, effective_date: t })}
                  placeholder="YYYY-MM-DD"
                  placeholderTextColor="#94A3B8"
                  maxLength={10}
                />
              </View>
            </View>
          </View>

          {/* Document Title */}
          <View style={styles.fieldBlock}>
            <AppText style={styles.fieldLabel}>Document Title *</AppText>
            <TextInput
              style={styles.input}
              value={formData.title}
              onChangeText={(t) => onChange({ ...formData, title: t })}
              placeholder={documentTypeLabel}
              placeholderTextColor="#94A3B8"
            />
          </View>

          {/* Change Summary */}
          <View style={styles.fieldBlock}>
            <AppText style={styles.fieldLabel}>Change Summary *</AppText>
            <TextInput
              style={styles.input}
              value={formData.change_summary || ''}
              onChangeText={(t) => onChange({ ...formData, change_summary: t })}
              placeholder="Summarize what changed in this version"
              placeholderTextColor="#94A3B8"
            />
          </View>

          {/* Renewed Acceptance Toggle */}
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

        {/* Rich Text / Markdown Document Editor Card */}
        <View style={styles.card}>
          <View style={styles.editorHeader}>
            <AppText style={styles.fieldLabel}>Document Content *</AppText>
            <AppText style={styles.charCount}>
              {(formData.content || '').trim().length} chars
            </AppText>
          </View>

          {/* Formatting Toolbar */}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.toolbarRow}
          >
            <TouchableOpacity
              style={styles.toolBtn}
              onPress={() => applySnippet('# ')}
              activeOpacity={0.7}
              accessibilityLabel="Insert main heading"
            >
              <Heading1 size={14} color="#0F2E28" />
              <AppText style={styles.toolBtnText}>H1</AppText>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.toolBtn}
              onPress={() => applySnippet('## ')}
              activeOpacity={0.7}
              accessibilityLabel="Insert section heading"
            >
              <Heading2 size={14} color="#0F2E28" />
              <AppText style={styles.toolBtnText}>H2</AppText>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.toolBtn}
              onPress={() => applySnippet('**', '**')}
              activeOpacity={0.7}
              accessibilityLabel="Bold text"
            >
              <Bold size={14} color="#0F2E28" />
              <AppText style={styles.toolBtnText}>Bold</AppText>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.toolBtn}
              onPress={() => applySnippet('- ')}
              activeOpacity={0.7}
              accessibilityLabel="Insert bullet item"
            >
              <List size={14} color="#0F2E28" />
              <AppText style={styles.toolBtnText}>Bullet</AppText>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.toolBtn}
              onPress={() => applySnippet('1. ')}
              activeOpacity={0.7}
              accessibilityLabel="Insert numbered clause"
            >
              <ListOrdered size={14} color="#0F2E28" />
              <AppText style={styles.toolBtnText}>Clause</AppText>
            </TouchableOpacity>
          </ScrollView>

          <TextInput
            style={styles.textArea}
            value={formData.content}
            onChangeText={(t) => onChange({ ...formData, content: t })}
            onSelectionChange={(e) => setSelection(e.nativeEvent.selection)}
            placeholder="Write legal clauses using headings (#, ##), numbered sections (1.), and bullets (-)."
            placeholderTextColor="#94A3B8"
            multiline
            textAlignVertical="top"
          />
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
  },
  charCount: {
    fontSize: 12,
    color: '#64748B',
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
    height: 32,
    paddingHorizontal: 10,
    borderRadius: 8,
    backgroundColor: '#F4F7F5',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  toolBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#0F2E28',
  },
  textArea: {
    minHeight: 240,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#FFFFFF',
    padding: 12,
    fontSize: 14,
    lineHeight: 21,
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
