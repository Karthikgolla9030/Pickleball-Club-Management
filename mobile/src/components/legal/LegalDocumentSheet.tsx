/**
 * LegalDocumentSheet — Pure Standardized Visual Sheet
 *
 * Shared directly by BOTH end-user LegalDocumentViewer (Player & Club)
 * AND Platform Admin LegalDocumentPreview so admin previews match
 * the production end-user layout cleanly.
 */

import React, { useCallback, useMemo, useState } from 'react';
import {
  LayoutAnimation,
  Platform,
  Pressable,
  StyleSheet,
  UIManager,
  useWindowDimensions,
  View,
} from 'react-native';
import {
  ArrowRight,
  ChevronDown,
  ChevronUp,
} from 'lucide-react-native';

import { AppText } from '@/components/AppText';
import { LegalMarkdownBody } from './LegalMarkdownBody';
import {
  LegalAudience,
  parseLegalSections,
  resolveLegalDocumentConfig,
} from './legalDocumentConfig';

if (
  Platform.OS === 'android' &&
  UIManager.setLayoutAnimationEnabledExperimental
) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

export function formatLegalSheetDate(dateStr?: string | null): string {
  if (!dateStr) return 'Current';
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

export function getLegalStatusLabel(status?: string | null): {
  label: string;
  isActive: boolean;
} {
  const s = (status || 'published').toLowerCase();
  if (s === 'published') return { label: 'Active & In Effect', isActive: true };
  if (s === 'archived') return { label: 'Archived', isActive: false };
  if (s === 'draft') return { label: 'Draft', isActive: false };
  return { label: s.replace(/_/g, ' '), isActive: true };
}

export interface LegalDocumentSheetProps {
  documentType: string;
  audience?: LegalAudience;
  title?: string;
  version?: string | null;
  status?: string | null;
  effectiveDate?: string | null;
  content?: string | null;
  agreementContextSlot?: React.ReactNode;
  onPressHelpSupport?: () => void;
  supportFooterMessage?: string | null;
}

export function LegalDocumentSheet({
  documentType,
  audience,
  title,
  version,
  status,
  effectiveDate,
  content,
  agreementContextSlot,
  onPressHelpSupport,
  supportFooterMessage,
}: LegalDocumentSheetProps) {
  const { width: windowWidth } = useWindowDimensions();
  const isCompactMobile = windowWidth < 375;

  const config = useMemo(
    () => resolveLegalDocumentConfig(documentType, audience),
    [documentType, audience]
  );

  const parsedContent = useMemo(
    () => parseLegalSections(content),
    [content]
  );

  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

  const toggleSection = useCallback((sectionId: string) => {
    if (Platform.OS !== 'web') {
      LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    }
    setExpandedIds((prev) => ({
      ...prev,
      [sectionId]: !prev[sectionId],
    }));
  }, []);

  const displayTitle = title?.trim() || config.title;
  const displayIntro = parsedContent.introduction || config.introduction;
  const statusDisplay = getLegalStatusLabel(status);
  const cleanVersion = (version || '1.0').replace(/^v/i, '');

  return (
    <View
      style={[
        styles.documentSheet,
        isCompactMobile && styles.documentSheetCompact,
      ]}
    >
      {/* Document Overview */}
      <View style={styles.overviewBlock}>
        <View style={styles.eyebrowRow}>
          <AppText style={styles.eyebrowLabel} numberOfLines={1}>
            {config.categoryLabel}
          </AppText>

          <View
            style={[
              styles.statusPill,
              !statusDisplay.isActive && styles.statusPillMuted,
            ]}
          >
            <View
              style={[
                styles.statusDot,
                {
                  backgroundColor: statusDisplay.isActive ? '#16A34A' : '#64748B',
                },
              ]}
            />
            <AppText
              style={[
                styles.statusPillText,
                !statusDisplay.isActive && styles.statusPillTextMuted,
              ]}
            >
              {statusDisplay.label}
            </AppText>
          </View>
        </View>

        <AppText
          style={[
            styles.docMainTitle,
            isCompactMobile && styles.docMainTitleCompact,
          ]}
        >
          {displayTitle}
        </AppText>

        <AppText style={styles.metaLine}>
          Version {cleanVersion}  |  Effective {formatLegalSheetDate(effectiveDate)}
        </AppText>

        {agreementContextSlot}
      </View>

      {/* Concise Document Introduction */}
      <AppText style={styles.introText}>{displayIntro}</AppText>

      {/* Expandable Numbered Accordion Sections */}
      {parsedContent.sections.length > 0 ? (
        <View style={styles.accordionList}>
          {parsedContent.sections.map((section) => {
            const isOpen = Boolean(expandedIds[section.id]);
            return (
              <View key={section.id} style={styles.accordionItem}>
                <Pressable
                  style={styles.accordionHeader}
                  onPress={() => toggleSection(section.id)}
                  accessibilityRole="button"
                  accessibilityState={{ expanded: isOpen }}
                  accessibilityLabel={section.title}
                >
                  <AppText style={styles.accordionTitle}>{section.title}</AppText>
                  {isOpen ? (
                    <ChevronUp size={18} color="#334155" strokeWidth={2} />
                  ) : (
                    <ChevronDown size={18} color="#334155" strokeWidth={2} />
                  )}
                </Pressable>

                {isOpen ? (
                  <View style={styles.accordionBody}>
                    <LegalMarkdownBody content={section.content} />
                  </View>
                ) : null}
              </View>
            );
          })}
        </View>
      ) : parsedContent.fallbackBody ? (
        <View style={styles.fallbackBodyWrap}>
          <LegalMarkdownBody content={parsedContent.fallbackBody} />
        </View>
      ) : null}

      {/* Help & Support Footer */}
      <View style={styles.footerWrap}>
        <Pressable
          style={styles.supportCardBtn}
          onPress={onPressHelpSupport}
          disabled={!onPressHelpSupport}
          accessibilityRole={onPressHelpSupport ? 'button' : 'text'}
          accessibilityLabel="Questions? Visit Help and Support"
        >
          <AppText style={styles.supportCardText}>
            Questions? Visit Help &amp; Support
          </AppText>
          <ArrowRight size={16} color="#15803D" strokeWidth={2.1} />
        </Pressable>

        <AppText style={styles.applicabilityText}>
          {supportFooterMessage || config.applicabilityNote}
        </AppText>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  documentSheet: {
    width: '100%',
    maxWidth: 720,
    alignSelf: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E5ECE8',
    borderRadius: 18,
    padding: 20,
    ...Platform.select({
      web: { boxShadow: '0 4px 16px rgba(15, 46, 40, 0.04)' },
      default: { elevation: 1 },
    }),
  },
  documentSheetCompact: {
    padding: 16,
  },
  overviewBlock: {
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
    fontSize: 11.5,
    fontWeight: '600',
    color: '#475569',
    letterSpacing: 0.6,
    flexShrink: 1,
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: '#EAF6EE',
  },
  statusPillMuted: {
    backgroundColor: '#F1F5F9',
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  statusPillText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#15803D',
  },
  statusPillTextMuted: {
    color: '#64748B',
  },
  docMainTitle: {
    fontSize: 21,
    fontWeight: '600',
    color: '#0E3B2E',
    lineHeight: 28,
    marginTop: 2,
  },
  docMainTitleCompact: {
    fontSize: 19,
    lineHeight: 25,
  },
  metaLine: {
    fontSize: 13.5,
    fontWeight: '400',
    color: '#64748B',
    lineHeight: 19,
  },
  introText: {
    fontSize: 14.5,
    fontWeight: '400',
    color: '#475569',
    lineHeight: 22,
    marginTop: 14,
    marginBottom: 18,
  },
  accordionList: {
    gap: 10,
  },
  accordionItem: {
    borderWidth: 1,
    borderColor: '#E5ECE8',
    borderRadius: 12,
    backgroundColor: '#FFFFFF',
    overflow: 'hidden',
  },
  accordionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 15,
    gap: 12,
    ...(Platform.OS === 'web'
      ? ({ outlineStyle: 'none', cursor: 'pointer' } as any)
      : {}),
  },
  accordionTitle: {
    flex: 1,
    minWidth: 0,
    fontSize: 15,
    fontWeight: '500',
    color: '#0E3B2E',
    lineHeight: 21,
  },
  accordionBody: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 8,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
    backgroundColor: '#FCFEFD',
  },
  fallbackBodyWrap: {
    marginTop: 4,
  },
  footerWrap: {
    marginTop: 18,
    gap: 10,
  },
  supportCardBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F3F9F5',
    borderWidth: 1,
    borderColor: '#E3EFE7',
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
    gap: 10,
    ...(Platform.OS === 'web'
      ? ({ outlineStyle: 'none', cursor: 'pointer' } as any)
      : {}),
  },
  supportCardText: {
    flex: 1,
    fontSize: 14.5,
    fontWeight: '500',
    color: '#15803D',
  },
  applicabilityText: {
    fontSize: 12.5,
    color: '#64748B',
    lineHeight: 18,
    paddingHorizontal: 2,
  },
});
