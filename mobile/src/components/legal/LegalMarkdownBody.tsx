/**
 * LegalMarkdownBody — Clean editorial legal-document parser and renderer.
 *
 * - Normalizes any legacy product-name strings via sanitizeProductBranding.
 * - Extracts optional leading H1 / Version+Date submeta so titles and metadata
 *   never repeat redundantly beneath the Compact Document Information header.
 * - Renders structured section headings, numbered lists, scannable bullet lists,
 *   horizontal separators, bold/italic emphasis, and closing footnotes.
 */

import React, { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { AppText } from '@/components/AppText';
import { sanitizeProductBranding } from '@/constants';
import { Colors, Spacing } from '@/theme';

export interface ParsedLegalBlock {
  type: 'h2' | 'h3' | 'divider' | 'bullet_list' | 'numbered_list' | 'paragraph' | 'footnote';
  text?: string;
  items?: Array<{ marker?: string; text: string }>;
}

export interface ParsedLegalDocument {
  extractedTitle: string | null;
  blocks: ParsedLegalBlock[];
}

function renderInlineFormatting(text: string, keyPrefix: string): React.ReactNode {
  if (!text) return null;
  const regex = /(\*\*[^*]+\*\*|\*[^*]+\*)/g;
  const elements: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let tokenIdx = 0;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      elements.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**') && token.length > 4) {
      elements.push(
        <Text key={`${keyPrefix}-b-${tokenIdx++}`} style={styles.boldText}>
          {token.slice(2, -2)}
        </Text>
      );
    } else if (token.startsWith('*') && token.endsWith('*') && token.length > 2) {
      elements.push(
        <Text key={`${keyPrefix}-i-${tokenIdx++}`} style={styles.italicText}>
          {token.slice(1, -1)}
        </Text>
      );
    } else {
      elements.push(token);
    }
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < text.length) {
    elements.push(text.slice(lastIndex));
  }

  return elements.length > 0 ? elements : text;
}

export function parseLegalDocumentContent(rawMarkdown: string): ParsedLegalDocument {
  const sanitized = sanitizeProductBranding(rawMarkdown || '');
  const lines = sanitized.replace(/\r\n/g, '\n').split('\n');

  let extractedTitle: string | null = null;
  let startIndex = 0;

  // Skip leading empty lines and inspect first H1 + optional **Version...** line
  while (startIndex < lines.length && !lines[startIndex].trim()) {
    startIndex++;
  }
  if (startIndex < lines.length && lines[startIndex].trim().startsWith('# ')) {
    extractedTitle = lines[startIndex].trim().slice(2).trim();
    startIndex++;
    while (startIndex < lines.length && !lines[startIndex].trim()) {
      startIndex++;
    }
    const nextTrimmed = startIndex < lines.length ? lines[startIndex].trim() : '';
    if (
      nextTrimmed &&
      (nextTrimmed.startsWith('**Version') ||
        (nextTrimmed.startsWith('**') && nextTrimmed.toLowerCase().includes('effective date')))
    ) {
      startIndex++;
    }
  }

  const blocks: ParsedLegalBlock[] = [];
  let currentBullets: Array<{ text: string }> = [];
  let currentNumbered: Array<{ marker: string; text: string }> = [];
  let currentParagraphLines: string[] = [];

  const flushBullets = () => {
    if (currentBullets.length > 0) {
      blocks.push({ type: 'bullet_list', items: [...currentBullets] });
      currentBullets = [];
    }
  };

  const flushNumbered = () => {
    if (currentNumbered.length > 0) {
      blocks.push({ type: 'numbered_list', items: [...currentNumbered] });
      currentNumbered = [];
    }
  };

  const flushParagraph = () => {
    if (currentParagraphLines.length > 0) {
      const fullText = currentParagraphLines.join(' ').trim();
      if (fullText) {
        if (fullText.startsWith('*') && fullText.endsWith('*') && !fullText.startsWith('**')) {
          blocks.push({ type: 'footnote', text: fullText.slice(1, -1).trim() });
        } else {
          blocks.push({ type: 'paragraph', text: fullText });
        }
      }
      currentParagraphLines = [];
    }
  };

  for (let i = startIndex; i < lines.length; i++) {
    const trimmed = lines[i].trim();

    if (!trimmed) {
      flushBullets();
      flushNumbered();
      flushParagraph();
      continue;
    }

    if (trimmed === '---' || trimmed === '***' || trimmed === '___') {
      flushBullets();
      flushNumbered();
      flushParagraph();
      blocks.push({ type: 'divider' });
      continue;
    }

    if (trimmed.startsWith('# ')) {
      flushBullets();
      flushNumbered();
      flushParagraph();
      blocks.push({ type: 'h2', text: trimmed.slice(2).trim() });
      continue;
    }

    if (trimmed.startsWith('## ')) {
      flushBullets();
      flushNumbered();
      flushParagraph();
      blocks.push({ type: 'h2', text: trimmed.slice(3).trim() });
      continue;
    }

    if (trimmed.startsWith('### ')) {
      flushBullets();
      flushNumbered();
      flushParagraph();
      blocks.push({ type: 'h3', text: trimmed.slice(4).trim() });
      continue;
    }

    if (/^[-*]\s+/.test(trimmed)) {
      flushNumbered();
      flushParagraph();
      currentBullets.push({ text: trimmed.replace(/^[-*]\s+/, '').trim() });
      continue;
    }

    const numMatch = trimmed.match(/^(\d+\.)\s+(.*)$/);
    if (numMatch) {
      flushBullets();
      flushParagraph();
      currentNumbered.push({ marker: numMatch[1], text: numMatch[2].trim() });
      continue;
    }

    flushBullets();
    flushNumbered();
    currentParagraphLines.push(trimmed);
  }

  flushBullets();
  flushNumbered();
  flushParagraph();

  // Drop redundant leading/trailing dividers if adjacent to outer document borders
  while (blocks.length > 0 && blocks[0].type === 'divider') {
    blocks.shift();
  }
  while (blocks.length > 0 && blocks[blocks.length - 1].type === 'divider') {
    blocks.pop();
  }

  return { extractedTitle, blocks };
}

interface LegalMarkdownBodyProps {
  content: string;
}

export function LegalMarkdownBody({ content }: LegalMarkdownBodyProps) {
  const { blocks } = useMemo(() => parseLegalDocumentContent(content), [content]);

  return (
    <View style={styles.body}>
      {blocks.map((block, idx) => {
        switch (block.type) {
          case 'divider':
            return <View key={`div-${idx}`} style={styles.sectionDivider} />;

          case 'h2':
            return (
              <AppText key={`h2-${idx}`} style={styles.h2}>
                {renderInlineFormatting(block.text || '', `h2-${idx}`)}
              </AppText>
            );

          case 'h3':
            return (
              <AppText key={`h3-${idx}`} style={styles.h3}>
                {renderInlineFormatting(block.text || '', `h3-${idx}`)}
              </AppText>
            );

          case 'bullet_list':
            return (
              <View key={`ul-${idx}`} style={styles.list}>
                {block.items?.map((item, itemIdx) => (
                  <View key={`ul-i-${itemIdx}`} style={styles.listRow}>
                    <View style={styles.bulletDot} />
                    <Text style={styles.listText}>
                      {renderInlineFormatting(item.text, `b-${idx}-${itemIdx}`)}
                    </Text>
                  </View>
                ))}
              </View>
            );

          case 'numbered_list':
            return (
              <View key={`ol-${idx}`} style={styles.list}>
                {block.items?.map((item, itemIdx) => (
                  <View key={`ol-i-${itemIdx}`} style={styles.listRow}>
                    <AppText style={styles.numMarker}>{item.marker}</AppText>
                    <Text style={styles.listText}>
                      {renderInlineFormatting(item.text, `n-${idx}-${itemIdx}`)}
                    </Text>
                  </View>
                ))}
              </View>
            );

          case 'footnote':
            return (
              <View key={`fn-${idx}`} style={styles.footnoteBlock}>
                <AppText style={styles.footnoteText}>
                  {renderInlineFormatting(block.text || '', `fn-${idx}`)}
                </AppText>
              </View>
            );

          case 'paragraph':
          default:
            return (
              <Text key={`p-${idx}`} style={styles.paragraph}>
                {renderInlineFormatting(block.text || '', `p-${idx}`)}
              </Text>
            );
        }
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  body: {
    gap: 0,
  },
  sectionDivider: {
    height: 1,
    backgroundColor: Colors.surface.borderLight,
    marginVertical: Spacing[4],
  },
  h2: {
    fontSize: 16,
    fontWeight: '700',
    color: Colors.text.primary,
    lineHeight: 23,
    marginTop: Spacing[4],
    marginBottom: Spacing[2],
  },
  h3: {
    fontSize: 15,
    fontWeight: '700',
    color: Colors.brand.primaryDark,
    lineHeight: 22,
    marginTop: Spacing[3.5],
    marginBottom: Spacing[2],
  },
  paragraph: {
    fontSize: 14.5,
    lineHeight: 23,
    color: '#334155',
    marginBottom: Spacing[3],
  },
  boldText: {
    fontWeight: '700',
    color: Colors.text.primary,
  },
  italicText: {
    fontStyle: 'italic',
    color: Colors.text.secondary,
  },
  list: {
    gap: 8,
    marginBottom: Spacing[3],
  },
  listRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    paddingLeft: 2,
  },
  bulletDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
    backgroundColor: Colors.brand.primary,
    marginTop: 9,
    flexShrink: 0,
  },
  numMarker: {
    fontSize: 14,
    fontWeight: '700',
    color: Colors.brand.primary,
    minWidth: 20,
    lineHeight: 22,
  },
  listText: {
    flex: 1,
    minWidth: 0,
    fontSize: 14.5,
    lineHeight: 22,
    color: '#334155',
  },
  footnoteBlock: {
    marginTop: Spacing[2],
    paddingTop: Spacing[3],
    borderTopWidth: 1,
    borderTopColor: Colors.surface.borderLight,
  },
  footnoteText: {
    fontSize: 13,
    lineHeight: 19,
    color: Colors.text.secondary,
    fontStyle: 'italic',
  },
});
