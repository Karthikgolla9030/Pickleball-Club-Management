/**
 * LegalDocumentPreview
 *
 * Reproduces the standardized end-user Player and Club legal document layout
 * using the shared LegalDocumentSheet component so admin previews match
 * what end users see with identical typography, accordions, and spacing.
 * Never modifies or publishes the document.
 */

import React from 'react';
import { ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native';
import { ArrowLeft } from 'lucide-react-native';

import { AppText } from '@/components/AppText';
import { LegalDocumentSheet } from '@/components/legal/LegalDocumentSheet';
import type { LegalAudience } from '@/components/legal/legalDocumentConfig';

export interface LegalDocumentPreviewProps {
  documentType: string;
  audience?: LegalAudience;
  title: string;
  version: string;
  status: string;
  effectiveDate?: string | null;
  content?: string | null;
  backLabel?: string;
  onBack: () => void;
}

export function LegalDocumentPreview({
  documentType,
  audience,
  title,
  version,
  status,
  effectiveDate,
  content,
  backLabel = 'Back',
  onBack,
}: LegalDocumentPreviewProps) {
  return (
    <View style={styles.root}>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        <LegalDocumentSheet
          documentType={documentType}
          audience={audience}
          title={title}
          version={version}
          status={status}
          effectiveDate={effectiveDate}
          content={content}
        />
      </ScrollView>

      {/* Clean Back Action Bar */}
      <View style={styles.footerBar}>
        <TouchableOpacity
          style={styles.backBtn}
          onPress={onBack}
          activeOpacity={0.75}
          accessibilityRole="button"
          accessibilityLabel={backLabel}
        >
          <ArrowLeft size={16} color="#0F2E28" strokeWidth={2.2} />
          <AppText style={styles.backBtnText} numberOfLines={1}>
            {backLabel}
          </AppText>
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
    paddingTop: 4,
    paddingBottom: 16,
  },
  footerBar: {
    paddingTop: 10,
    paddingBottom: 6,
    backgroundColor: '#F8FAF9',
  },
  backBtn: {
    height: 44,
    borderRadius: 12,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  backBtnText: {
    fontSize: 14.5,
    fontWeight: '600',
    color: '#0F2E28',
  },
});
