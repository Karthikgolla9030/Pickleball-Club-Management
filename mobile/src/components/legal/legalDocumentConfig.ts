/**
 * LegalDocumentViewer (Config & Markdown Section Utilities)
 *
 * Independent configurations for all 5 player-facing and club-facing legal documents:
 * Player side:
 *   1. Player Terms of Service (player_terms)
 *   2. Player Privacy Policy (player_privacy)
 * Club side:
 *   3. Club Terms of Service (club_terms)
 *   4. Club Privacy Policy (club_privacy)
 *   5. Club Operating Agreement (club_agreement)
 */

import { PRODUCT_NAME, sanitizeProductBranding } from '@/constants';

export type LegalAudience = 'player' | 'club';

export type LegalDocumentConfigKey =
  | 'player_terms'
  | 'player_privacy'
  | 'club_terms'
  | 'club_privacy'
  | 'club_agreement';

export interface LegalDocumentConfig {
  key: LegalDocumentConfigKey;
  backendType:
    | 'player_terms'
    | 'player_privacy'
    | 'club_terms'
    | 'club_privacy'
    | 'club_agreement';
  title: string;
  categoryLabel: string;
  audience: LegalAudience;
  audienceLabel: string;
  introduction: string;
  applicabilityNote: string;
  helpRoute: '/player/help-support' | '/club-portal/help-support';
  isFacilityAgreement: boolean;
}

export const LEGAL_DOCUMENT_CONFIGS: Record<LegalDocumentConfigKey, LegalDocumentConfig> = {
  player_terms: {
    key: 'player_terms',
    backendType: 'player_terms',
    title: 'Player Terms of Service',
    categoryLabel: `${PRODUCT_NAME.toUpperCase()} · PLAYER TERMS`,
    audience: 'player',
    audienceLabel: 'Players',
    introduction:
      'These terms govern your player account, court reservations, tournament and league entries, payments, and conduct on Pickleball.',
    applicabilityNote: `Applies to registered player accounts on ${PRODUCT_NAME}.`,
    helpRoute: '/player/help-support',
    isFacilityAgreement: false,
  },
  player_privacy: {
    key: 'player_privacy',
    backendType: 'player_privacy',
    title: 'Player Privacy Policy',
    categoryLabel: `${PRODUCT_NAME.toUpperCase()} · OFFICIAL POLICY`,
    audience: 'player',
    audienceLabel: 'Players',
    introduction:
      'Learn how Pickleball collects, uses, stores, and protects your player profile, booking history, and competition records.',
    applicabilityNote: `Applies to player accounts on ${PRODUCT_NAME}.`,
    helpRoute: '/player/help-support',
    isFacilityAgreement: false,
  },
  club_terms: {
    key: 'club_terms',
    backendType: 'club_terms',
    title: 'Club Terms of Service',
    categoryLabel: `${PRODUCT_NAME.toUpperCase()} · CLUB TERMS`,
    audience: 'club',
    audienceLabel: 'Clubs',
    introduction:
      'These terms govern club facility onboarding, court scheduling, staff permissions, ledger operations, and competition management.',
    applicabilityNote: `Applies to registered club facilities and club staff on ${PRODUCT_NAME}.`,
    helpRoute: '/club-portal/help-support',
    isFacilityAgreement: false,
  },
  club_privacy: {
    key: 'club_privacy',
    backendType: 'club_privacy',
    title: 'Club Privacy Policy',
    categoryLabel: `${PRODUCT_NAME.toUpperCase()} · OFFICIAL POLICY`,
    audience: 'club',
    audienceLabel: 'Clubs',
    introduction:
      'Learn how Pickleball collects, uses, secures, and governs facility records, staff accounts, and operational data across club portals.',
    applicabilityNote: `Applies to registered club facilities and authorized club staff on ${PRODUCT_NAME}.`,
    helpRoute: '/club-portal/help-support',
    isFacilityAgreement: false,
  },
  club_agreement: {
    key: 'club_agreement',
    backendType: 'club_agreement',
    title: 'Club Operating Agreement',
    categoryLabel: `${PRODUCT_NAME.toUpperCase()} · FACILITY AGREEMENT`,
    audience: 'club',
    audienceLabel: 'Clubs',
    introduction:
      'This operating agreement sets out the platform services, facility commitments, service standards, and continuity terms for registered clubs.',
    applicabilityNote: `Applies to registered club owners and authorized facility operators on ${PRODUCT_NAME}.`,
    helpRoute: '/club-portal/help-support',
    isFacilityAgreement: true,
  },
};

export function resolveLegalDocumentConfig(
  documentType?: string | null,
  audienceHint?: LegalAudience
): LegalDocumentConfig {
  const norm = (documentType || 'player_terms').toLowerCase().trim();
  const effectiveAudience: LegalAudience = audienceHint === 'club' ? 'club' : 'player';

  if (norm === 'player_terms' || norm === 'player-terms' || norm === 'terms') {
    return LEGAL_DOCUMENT_CONFIGS.player_terms;
  }
  if (norm === 'club_terms' || norm === 'club-terms') {
    return LEGAL_DOCUMENT_CONFIGS.club_terms;
  }
  if (norm === 'club_agreement' || norm === 'club-agreement') {
    return LEGAL_DOCUMENT_CONFIGS.club_agreement;
  }
  if (norm === 'player_privacy' || norm === 'player-privacy') {
    return LEGAL_DOCUMENT_CONFIGS.player_privacy;
  }
  if (norm === 'club_privacy' || norm === 'club-privacy') {
    return LEGAL_DOCUMENT_CONFIGS.club_privacy;
  }
  if (norm === 'privacy_policy' || norm === 'privacy-policy' || norm === 'privacy') {
    return effectiveAudience === 'club'
      ? LEGAL_DOCUMENT_CONFIGS.club_privacy
      : LEGAL_DOCUMENT_CONFIGS.player_privacy;
  }

  return effectiveAudience === 'club'
    ? LEGAL_DOCUMENT_CONFIGS.club_terms
    : LEGAL_DOCUMENT_CONFIGS.player_terms;
}

export interface ParsedLegalSection {
  id: string;
  title: string;
  editableTitle: string;
  content: string;
}

export interface ParsedStructuredLegalDocument {
  extractedTitle: string | null;
  introduction: string | null;
  sections: ParsedLegalSection[];
  fallbackBody: string | null;
}

function isSupportFootnoteLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.startsWith('*') || !trimmed.endsWith('*') || trimmed.startsWith('**')) {
    return false;
  }
  const inner = trimmed.slice(1, -1).toLowerCase();
  return (
    inner.includes('help & support') ||
    inner.includes('support inquiries') ||
    inner.includes('operational assistance') ||
    inner.includes('privacy practices') ||
    inner.includes('agreement inquiries')
  );
}

/**
 * Splits a legal markdown document into:
 * - introduction: opening prose before the first section heading
 * - sections: numbered expandable headings with complete preserved body markdown
 */
export function parseLegalSections(rawMarkdown?: string | null): ParsedStructuredLegalDocument {
  const sanitized = sanitizeProductBranding(rawMarkdown || '');
  const lines = sanitized.replace(/\r\n/g, '\n').split('\n');

  let extractedTitle: string | null = null;
  let index = 0;

  while (index < lines.length && !lines[index].trim()) {
    index++;
  }

  if (index < lines.length && lines[index].trim().startsWith('# ')) {
    extractedTitle = lines[index].trim().slice(2).trim();
    index++;
    while (index < lines.length && !lines[index].trim()) {
      index++;
    }
    const nextTrimmed = index < lines.length ? lines[index].trim() : '';
    if (
      nextTrimmed &&
      (nextTrimmed.startsWith('**Version') ||
        (nextTrimmed.startsWith('**') && nextTrimmed.toLowerCase().includes('effective date')))
    ) {
      index++;
    }
  }

  const introLines: string[] = [];
  const rawSections: Array<{ heading: string; bodyLines: string[] }> = [];
  let currentSection: { heading: string; bodyLines: string[] } | null = null;

  for (let i = index; i < lines.length; i++) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    if (trimmed === '---' || trimmed === '***' || trimmed === '___') {
      continue;
    }

    if (isSupportFootnoteLine(trimmed)) {
      continue;
    }

    // Match top-level document section headings (#, ###, or numbered ##)
    const h3Match = trimmed.match(/^###\s+(.*)$/);
    const h2NumberedMatch = trimmed.match(/^##\s+(\d+\.\s+.*)$/);
    const h2PlainMatch = !currentSection ? trimmed.match(/^##\s+(.*)$/) : null;
    const h1SectionMatch = trimmed.match(/^#\s+(.*)$/);
    const headingMatch = h3Match || h2NumberedMatch || h2PlainMatch || h1SectionMatch;

    if (headingMatch) {
      if (currentSection) {
        rawSections.push(currentSection);
      }
      currentSection = {
        heading: headingMatch[1].trim(),
        bodyLines: [],
      };
      continue;
    }

    if (currentSection) {
      currentSection.bodyLines.push(rawLine);
    } else if (trimmed) {
      introLines.push(trimmed);
    }
  }

  if (currentSection) {
    rawSections.push(currentSection);
  }

  const sections: ParsedLegalSection[] = rawSections
    .map((sec, idx) => {
      const stripped = sec.heading.replace(/^\d+\.\s+/, '').trim();
      const title = `${idx + 1}. ${stripped || sec.heading}`;
      const body = sec.bodyLines.join('\n').trim();
      return {
        id: `sec-${idx + 1}`,
        title,
        editableTitle: stripped || sec.heading,
        content: body,
      };
    })
    .filter((sec) => Boolean(sec.editableTitle));

  const introduction = introLines.length > 0 ? introLines.join(' ').trim() : null;

  return {
    extractedTitle,
    introduction,
    sections,
    fallbackBody: sections.length === 0 ? lines.slice(index).join('\n').trim() || null : null,
  };
}

export interface EditableLegalSection {
  id: string;
  title: string;
  content: string;
}

export function serializeStructuredLegalContent(params: {
  documentTitle: string;
  version: string;
  effectiveDate?: string;
  introduction: string;
  sections: EditableLegalSection[];
}): string {
  const cleanTitle = (params.documentTitle || 'Legal Document').trim();
  const cleanVersion = (params.version || '1.0').trim().replace(/^v/i, '');
  let dateLabel = 'Current';
  if (params.effectiveDate) {
    const parsed = new Date(
      params.effectiveDate.includes('T')
        ? params.effectiveDate
        : `${params.effectiveDate}T00:00:00.000Z`
    );
    if (!isNaN(parsed.getTime())) {
      dateLabel = parsed.toLocaleDateString('en-US', {
        month: 'long',
        day: 'numeric',
        year: 'numeric',
      });
    }
  }

  const parts: string[] = [
    `# ${PRODUCT_NAME} — ${cleanTitle}`,
    `**Version ${cleanVersion}** • *Effective Date: ${dateLabel}*`,
  ];

  const intro = params.introduction.trim();
  if (intro) {
    parts.push('', intro);
  }

  const validSections = params.sections.filter(
    (s) => s.title.trim().length > 0 || s.content.trim().length > 0
  );
  if (validSections.length > 0) {
    parts.push('', '---');
    validSections.forEach((sec, idx) => {
      const heading = sec.title.trim().replace(/^\d+\.\s+/, '') || `Section ${idx + 1}`;
      parts.push('', `### ${idx + 1}. ${heading}`);
      if (sec.content.trim()) {
        parts.push(sec.content.trim());
      }
    });
  }

  return parts.join('\n').trim();
}
