/**
 * ArticleReaderModal — Clean Knowledge Base guide viewer with lightweight
 * Markdown block formatting (headings, numbered lists, bullets, and bold text).
 */

import React from 'react';
import {
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { X } from 'lucide-react-native';

import { AppText } from '@/components/AppText';
import { Badge } from '@/components/Badge';
import type { HelpArticleItem } from '@/services/api';
import { Colors, Radius, Spacing } from '@/theme';

interface ArticleReaderModalProps {
  article: HelpArticleItem | null;
  onClose: () => void;
}

function renderInlineBold(text: string, baseStyle: any) {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <Text key={idx} style={[baseStyle, styles.inlineBold]}>
          {part.slice(2, -2)}
        </Text>
      );
    }
    return <Text key={idx}>{part}</Text>;
  });
}

function renderFormattedContent(raw: string) {
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  const blocks: React.ReactNode[] = [];

  lines.forEach((line, idx) => {
    const trimmed = line.trim();
    if (!trimmed) {
      blocks.push(<View key={`sp-${idx}`} style={styles.paragraphSpacer} />);
      return;
    }

    if (trimmed === '---' || trimmed === '***') {
      blocks.push(<View key={`hr-${idx}`} style={styles.divider} />);
      return;
    }

    if (trimmed.startsWith('### ')) {
      blocks.push(
        <AppText key={`h3-${idx}`} style={styles.h3}>
          {trimmed.slice(4).trim()}
        </AppText>
      );
      return;
    }

    if (trimmed.startsWith('## ')) {
      blocks.push(
        <AppText key={`h2-${idx}`} style={styles.h2}>
          {trimmed.slice(3).trim()}
        </AppText>
      );
      return;
    }

    if (trimmed.startsWith('# ')) {
      blocks.push(
        <AppText key={`h1-${idx}`} style={styles.h1}>
          {trimmed.slice(2).trim()}
        </AppText>
      );
      return;
    }

    if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
      blocks.push(
        <View key={`ul-${idx}`} style={styles.listRow}>
          <View style={styles.bulletDot} />
          <Text style={[styles.bodyText, styles.listBodyText]}>
            {renderInlineBold(trimmed.slice(2).trim(), styles.bodyText)}
          </Text>
        </View>
      );
      return;
    }

    const numMatch = trimmed.match(/^(\d+\.)\s+(.*)$/);
    if (numMatch) {
      blocks.push(
        <View key={`ol-${idx}`} style={styles.listRow}>
          <AppText style={styles.numMarker}>{numMatch[1]}</AppText>
          <Text style={[styles.bodyText, styles.listBodyText]}>
            {renderInlineBold(numMatch[2], styles.bodyText)}
          </Text>
        </View>
      );
      return;
    }

    blocks.push(
      <Text key={`p-${idx}`} style={styles.bodyText}>
        {renderInlineBold(trimmed, styles.bodyText)}
      </Text>
    );
  });

  return blocks;
}

export function ArticleReaderModal({ article, onClose }: ArticleReaderModalProps) {
  const insets = useSafeAreaInsets();

  return (
    <Modal
      visible={!!article}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      {article && (
        <View style={styles.container}>
          <View
            style={[
              styles.header,
              { paddingTop: Platform.OS === 'web' ? 14 : Math.max(insets.top, 14) },
            ]}
          >
            <View style={styles.headerInner}>
              <View style={styles.headerTitleCol}>
                {article.category_name ? (
                  <AppText style={styles.headerEyebrow} numberOfLines={1}>
                    {article.category_name}
                  </AppText>
                ) : null}
                <AppText style={styles.headerTitle} numberOfLines={1}>
                  Guide
                </AppText>
              </View>
              <Pressable
                style={styles.closeBtn}
                onPress={onClose}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="Close guide"
              >
                <X size={20} color={Colors.text.primary} strokeWidth={2} />
              </Pressable>
            </View>
          </View>

          <ScrollView
            style={styles.scroll}
            contentContainerStyle={[
              styles.scrollContent,
              { paddingBottom: Math.max(insets.bottom, 20) + 32 },
            ]}
            showsVerticalScrollIndicator={false}
          >
            <View style={styles.contentWrap}>
              {article.category_name ? (
                <View style={styles.badgeWrap}>
                  <Badge label={article.category_name} variant="registration_open" size="sm" />
                </View>
              ) : null}
              <AppText style={styles.articleTitle}>{article.title}</AppText>
              <View style={styles.articleBody}>{renderFormattedContent(article.content)}</View>
            </View>
          </ScrollView>
        </View>
      )}
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.background.primary,
  },
  header: {
    backgroundColor: Colors.surface.default,
    borderBottomWidth: 1,
    borderBottomColor: Colors.surface.border,
    paddingBottom: 12,
    paddingHorizontal: Spacing[4],
  },
  headerInner: {
    width: '100%',
    maxWidth: 680,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  headerTitleCol: {
    flex: 1,
    minWidth: 0,
  },
  headerEyebrow: {
    fontSize: 11,
    fontWeight: '600',
    color: Colors.brand.primary,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  headerTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: Colors.text.primary,
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: Colors.background.primary,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as any) : {}),
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: Spacing[4],
    paddingTop: Spacing[5],
  },
  contentWrap: {
    width: '100%',
    maxWidth: 680,
    alignSelf: 'center',
    backgroundColor: Colors.surface.default,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    borderRadius: Radius.lg,
    padding: Spacing[5],
  },
  badgeWrap: {
    alignSelf: 'flex-start',
    marginBottom: Spacing[2.5],
  },
  articleTitle: {
    fontSize: 20,
    fontWeight: '700',
    color: Colors.text.primary,
    lineHeight: 27,
    marginBottom: Spacing[4],
  },
  articleBody: {
    gap: 4,
  },
  h1: {
    fontSize: 17,
    fontWeight: '700',
    color: Colors.text.primary,
    lineHeight: 24,
    marginTop: Spacing[2],
    marginBottom: Spacing[1.5],
  },
  h2: {
    fontSize: 15.5,
    fontWeight: '700',
    color: Colors.text.primary,
    lineHeight: 22,
    marginTop: Spacing[3],
    marginBottom: Spacing[1],
  },
  h3: {
    fontSize: 14.5,
    fontWeight: '700',
    color: Colors.brand.primary,
    lineHeight: 20,
    marginTop: Spacing[3],
    marginBottom: Spacing[1],
  },
  bodyText: {
    fontSize: 14,
    lineHeight: 21,
    color: Colors.text.secondary,
  },
  listBodyText: {
    flex: 1,
    minWidth: 0,
  },
  inlineBold: {
    fontWeight: '700',
    color: Colors.text.primary,
  },
  listRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    paddingLeft: 2,
    marginVertical: 2,
  },
  bulletDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
    backgroundColor: Colors.brand.primary,
    marginTop: 8,
    flexShrink: 0,
  },
  numMarker: {
    fontSize: 13.5,
    fontWeight: '700',
    color: Colors.brand.primary,
    minWidth: 18,
    lineHeight: 21,
  },
  paragraphSpacer: {
    height: 6,
  },
  divider: {
    height: 1,
    backgroundColor: Colors.surface.borderLight,
    marginVertical: Spacing[3],
  },
});
