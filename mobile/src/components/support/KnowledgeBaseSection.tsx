/**
 * KnowledgeBaseSection — Clean, role-aware Knowledge Base for Club & Player Help & Support.
 *
 * Features:
 * - Compact role-contextual intro (zero oversized promotional banners)
 * - Continuous-typing SearchInput filtering FAQs, Guides, and Categories
 * - Responsive Browse-by-Topic grid (2 columns on mobile, 3 on tablet/desktop)
 * - Grouped FAQ sections with clear category headings and unified hairline cards
 * - Interactive Article Reader modal with formatted Markdown guide content
 * - Role-specific Legal & Policies links and quiet Support Ticket escalation
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  LayoutAnimation,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  UIManager,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import {
  AlertCircle,
  ArrowLeft,
  Award,
  BookOpen,
  Building2,
  Calendar,
  ChevronDown,
  ChevronRight,
  CreditCard,
  FileCheck,
  FileText,
  GraduationCap,
  HelpCircle,
  LifeBuoy,
  RefreshCw,
  Shield,
  ShieldCheck,
  Trophy,
  UserCheck,
} from 'lucide-react-native';

import { AppText } from '@/components/AppText';
import { Button } from '@/components/Button';
import { SearchInput } from '@/components/SearchInput';
import {
  FAQItem,
  HelpArticleItem,
  HelpCategoryItem,
  helpApi,
} from '@/services/api';
import { Colors, Radius, Spacing, getBottomNavPadding } from '@/theme';
import { ArticleReaderModal } from './ArticleReaderModal';

if (Platform.OS === 'android' && UIManager.setLayoutAnimationEnabledExperimental) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

export interface KnowledgeBaseSectionProps {
  mode: 'club' | 'player';
  clubName?: string | null;
  onContactSupport: () => void;
}

const CONTENT_MAX_WIDTH = 680;

function getCategoryIcon(slug: string, name: string) {
  const key = `${slug} ${name}`.toLowerCase();
  if (key.includes('booking') || key.includes('court-booking')) return Calendar;
  if (key.includes('payment') || key.includes('billing') || key.includes('refund')) return CreditCard;
  if (key.includes('membership') || key.includes('plan')) return Award;
  if (key.includes('tournament') || key.includes('league')) return Trophy;
  if (key.includes('lesson') || key.includes('coach')) return GraduationCap;
  if (key.includes('account') || key.includes('profile')) return UserCheck;
  if (key.includes('club-op') || key.includes('facility') || key.includes('court')) return Building2;
  if (key.includes('staff') || key.includes('role') || key.includes('permission')) return ShieldCheck;
  return HelpCircle;
}

export function KnowledgeBaseSection({
  mode,
  clubName,
  onContactSupport,
}: KnowledgeBaseSectionProps) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();

  const isClub = mode === 'club';

  const [searchQuery, setSearchQuery] = useState('');
  const [categories, setCategories] = useState<HelpCategoryItem[]>([]);
  const [selectedCategoryId, setSelectedCategoryId] = useState<string | null>(null);
  const [faqs, setFaqs] = useState<FAQItem[]>([]);
  const [articles, setArticles] = useState<HelpArticleItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [expandedFaqId, setExpandedFaqId] = useState<string | null>(null);
  const [selectedArticle, setSelectedArticle] = useState<HelpArticleItem | null>(null);

  const loadKnowledgeBase = useCallback(
    async (refresh = false) => {
      if (refresh) {
        setIsRefreshing(true);
      } else {
        setIsLoading(true);
      }
      setLoadError(null);

      try {
        const [catsRes, faqsRes, artsRes] = await Promise.all([
          helpApi.getCategories(mode),
          helpApi.getFaqs({ audience: mode }),
          helpApi.getArticles({ audience: mode }),
        ]);
        setCategories(catsRes || []);
        setFaqs(faqsRes?.items || []);
        setArticles(artsRes?.items || []);
      } catch (err: any) {
        const msg =
          err?.response?.data?.detail ||
          err?.message ||
          'Unable to load help articles right now.';
        setLoadError(msg);
      } finally {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    },
    [mode]
  );

  useEffect(() => {
    loadKnowledgeBase(false);
  }, [loadKnowledgeBase]);

  // Precompute counts per category
  const countsByCategory = useMemo(() => {
    const map: Record<string, { faqs: number; articles: number }> = {};
    faqs.forEach((f) => {
      const cid = f.category_id || '__uncategorized__';
      if (!map[cid]) map[cid] = { faqs: 0, articles: 0 };
      map[cid].faqs += 1;
    });
    articles.forEach((a) => {
      const cid = a.category_id || '__uncategorized__';
      if (!map[cid]) map[cid] = { faqs: 0, articles: 0 };
      map[cid].articles += 1;
    });
    return map;
  }, [faqs, articles]);

  const selectedCategory = useMemo(
    () => categories.find((c) => c.id === selectedCategoryId) || null,
    [categories, selectedCategoryId]
  );

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const isSearching = normalizedQuery.length > 0;

  const filteredFaqs = useMemo(() => {
    return faqs.filter((faq) => {
      const matchesCat = !selectedCategoryId || faq.category_id === selectedCategoryId;
      if (!matchesCat) return false;
      if (!normalizedQuery) return true;
      return (
        faq.question.toLowerCase().includes(normalizedQuery) ||
        faq.answer.toLowerCase().includes(normalizedQuery) ||
        (faq.category_name || '').toLowerCase().includes(normalizedQuery)
      );
    });
  }, [faqs, selectedCategoryId, normalizedQuery]);

  const filteredArticles = useMemo(() => {
    return articles.filter((art) => {
      const matchesCat = !selectedCategoryId || art.category_id === selectedCategoryId;
      if (!matchesCat) return false;
      if (!normalizedQuery) return true;
      return (
        art.title.toLowerCase().includes(normalizedQuery) ||
        art.content.toLowerCase().includes(normalizedQuery) ||
        (art.category_name || '').toLowerCase().includes(normalizedQuery)
      );
    });
  }, [articles, selectedCategoryId, normalizedQuery]);

  // Group filtered FAQs cleanly by category order
  const groupedFaqSections = useMemo(() => {
    const catById = new Map<string, HelpCategoryItem>();
    categories.forEach((c) => catById.set(c.id, c));

    const buckets = new Map<
      string,
      { id: string; title: string; slug: string; order: number; items: FAQItem[] }
    >();

    filteredFaqs.forEach((faq) => {
      const cid = faq.category_id || '__general__';
      const cat = faq.category_id ? catById.get(faq.category_id) : undefined;
      if (!buckets.has(cid)) {
        buckets.set(cid, {
          id: cid,
          title: cat?.name || faq.category_name || 'General',
          slug: cat?.slug || 'general',
          order: cat?.display_order ?? 999,
          items: [],
        });
      }
      buckets.get(cid)!.items.push(faq);
    });

    return Array.from(buckets.values()).sort((a, b) => a.order - b.order);
  }, [filteredFaqs, categories]);

  const toggleFaq = (id: string) => {
    if (Platform.OS !== 'web') {
      LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    }
    setExpandedFaqId((prev) => (prev === id ? null : id));
  };

  // Responsive topic grid calculations (prevents overflow at 320px and awkward stretching on desktop)
  const contentWidth = Math.max(280, Math.min(windowWidth, CONTENT_MAX_WIDTH) - Spacing[4] * 2);
  const gridCols = windowWidth >= 600 ? 3 : 2;
  const gridGap = 10;
  const tileWidth = Math.floor((contentWidth - gridGap * (gridCols - 1)) / gridCols);

  const legalLinks = isClub
    ? [
        {
          key: 'club_terms',
          title: 'Club Terms of Service',
          subtitle: 'Platform terms for club operators and staff',
          route: '/legal/club_terms',
          icon: FileText,
        },
        {
          key: 'privacy_policy',
          title: 'Privacy Policy',
          subtitle: 'Member data handling and privacy standards',
          route: '/legal/privacy_policy',
          icon: ShieldCheck,
        },
        {
          key: 'club_agreement',
          title: 'Club / Facility Agreement',
          subtitle: 'Facility onboarding and operational guidelines',
          route: '/legal/club_agreement',
          icon: FileCheck,
        },
      ]
    : [
        {
          key: 'player_terms',
          title: 'Terms of Service',
          subtitle: 'Player terms, bookings, and community rules',
          route: '/legal/player_terms',
          icon: FileText,
        },
        {
          key: 'privacy_policy',
          title: 'Privacy Policy',
          subtitle: 'Data protection and account privacy rights',
          route: '/legal/privacy_policy',
          icon: Shield,
        },
      ];

  const totalSearchMatches = filteredFaqs.length + filteredArticles.length;

  return (
    <>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: getBottomNavPadding(insets.bottom) + 32 },
        ]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={() => loadKnowledgeBase(true)}
            tintColor={Colors.brand.primary}
            colors={[Colors.brand.primary]}
          />
        }
      >
        <View style={styles.innerContainer}>
          {/* Compact Role Intro */}
          <View style={styles.introBlock}>
            {isClub && clubName ? (
              <View style={styles.contextPill}>
                <Building2 size={12} color={Colors.brand.primary} strokeWidth={2.2} />
                <AppText style={styles.contextPillText} numberOfLines={1}>
                  {clubName}
                </AppText>
              </View>
            ) : null}
            <AppText style={styles.introText}>
              {isClub
                ? 'Answers and operational guides for court scheduling, members, billing, and club staff.'
                : 'Answers on booking courts, memberships, payments, tournaments, events, and your account.'}
            </AppText>
          </View>

          {/* Search Field (stable position, never remounted) */}
          <SearchInput
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder={
              isClub
                ? 'Search club guides, courts, billing, staff...'
                : 'Search bookings, payments, memberships...'
            }
            placeholderTextColor={Colors.text.tertiary}
            containerStyle={styles.searchBox}
            inputStyle={styles.searchInputText}
            iconSize={17}
            iconColor={Colors.text.secondary}
            clearIconSize={16}
            clearIconColor={Colors.text.secondary}
            clearAccessibilityLabel="Clear knowledge base search"
          />

          {/* Search Status Line */}
          {isSearching ? (
            <View style={styles.searchSummaryRow}>
              <AppText style={styles.searchSummaryText}>
                {totalSearchMatches} {totalSearchMatches === 1 ? 'result' : 'results'} for "
                {searchQuery.trim()}"
                {selectedCategory ? ` in ${selectedCategory.name}` : ''}
              </AppText>
              <Pressable
                onPress={() => setSearchQuery('')}
                hitSlop={8}
                accessibilityRole="button"
              >
                <AppText style={styles.clearLink}>Clear</AppText>
              </Pressable>
            </View>
          ) : null}

          {isLoading ? (
            <View style={styles.stateBox}>
              <ActivityIndicator size="small" color={Colors.brand.primary} />
              <AppText style={styles.stateText}>Loading help content...</AppText>
            </View>
          ) : loadError ? (
            <View style={styles.errorBox}>
              <View style={styles.errorHeaderRow}>
                <AlertCircle size={18} color={Colors.status.error} />
                <AppText style={styles.errorTitle}>Unable to load Knowledge Base</AppText>
              </View>
              <AppText style={styles.errorMessage}>{loadError}</AppText>
              <Button
                label="Retry"
                variant="outline"
                size="sm"
                leftIcon={<RefreshCw size={14} color={Colors.text.primary} />}
                onPress={() => loadKnowledgeBase(false)}
              />
            </View>
          ) : (
            <>
              {/* Active Category Breadcrumb OR Topic Grid */}
              {!isSearching && selectedCategory ? (
                <View style={styles.activeCategorySection}>
                  <Pressable
                    style={styles.backToTopicsBtn}
                    onPress={() => {
                      setSelectedCategoryId(null);
                      setExpandedFaqId(null);
                    }}
                    hitSlop={8}
                    accessibilityRole="button"
                  >
                    <ArrowLeft size={15} color={Colors.brand.primary} strokeWidth={2.2} />
                    <AppText style={styles.backToTopicsText}>All Topics</AppText>
                  </Pressable>

                  <View style={styles.activeCategoryCard}>
                    {(() => {
                      const Icon = getCategoryIcon(selectedCategory.slug, selectedCategory.name);
                      return (
                        <View style={styles.topicIconBox}>
                          <Icon size={18} color={Colors.brand.primary} strokeWidth={2} />
                        </View>
                      );
                    })()}
                    <View style={styles.activeCategoryText}>
                      <AppText style={styles.activeCategoryTitle}>{selectedCategory.name}</AppText>
                      {selectedCategory.description ? (
                        <AppText style={styles.activeCategoryDesc}>
                          {selectedCategory.description}
                        </AppText>
                      ) : null}
                    </View>
                  </View>
                </View>
              ) : null}

              {!isSearching && !selectedCategory && categories.length > 0 ? (
                <View style={styles.sectionBlock}>
                  <AppText style={styles.eyebrowHeading}>Browse by Topic</AppText>
                  <View style={[styles.topicGrid, { gap: gridGap }]}>
                    {categories.map((cat) => {
                      const Icon = getCategoryIcon(cat.slug, cat.name);
                      const counts = countsByCategory[cat.id] || { faqs: 0, articles: 0 };
                      const parts: string[] = [];
                      if (counts.faqs > 0) parts.push(`${counts.faqs} FAQ${counts.faqs !== 1 ? 's' : ''}`);
                      if (counts.articles > 0)
                        parts.push(`${counts.articles} guide${counts.articles !== 1 ? 's' : ''}`);
                      const metaLabel = parts.length > 0 ? parts.join(' · ') : 'Topic overview';

                      return (
                        <TouchableOpacity
                          key={cat.id}
                          style={[styles.topicTile, { width: tileWidth }]}
                          onPress={() => {
                            setSelectedCategoryId(cat.id);
                            setExpandedFaqId(null);
                          }}
                          activeOpacity={0.75}
                          accessibilityRole="button"
                          accessibilityLabel={`Browse ${cat.name}`}
                        >
                          <View style={styles.topicIconBox}>
                            <Icon size={17} color={Colors.brand.primary} strokeWidth={2} />
                          </View>
                          <AppText style={styles.topicTitle} numberOfLines={2}>
                            {cat.name}
                          </AppText>
                          <AppText style={styles.topicMeta} numberOfLines={1}>
                            {metaLabel}
                          </AppText>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </View>
              ) : null}

              {/* Grouped FAQs */}
              {groupedFaqSections.length > 0 ? (
                <View style={styles.faqGroupsStack}>
                  {groupedFaqSections.map((group) => {
                    const GroupIcon = getCategoryIcon(group.slug, group.title);
                    return (
                      <View key={group.id} style={styles.sectionBlock}>
                        <View style={styles.groupHeaderRow}>
                          <View style={styles.groupTitleLeft}>
                            <GroupIcon size={15} color={Colors.brand.primary} strokeWidth={2.2} />
                            <AppText style={styles.groupHeading}>{group.title}</AppText>
                          </View>
                          <AppText style={styles.groupCount}>
                            {group.items.length} {group.items.length === 1 ? 'question' : 'questions'}
                          </AppText>
                        </View>

                        <View style={styles.groupedCard}>
                          {group.items.map((faq, index) => {
                            const isExpanded = expandedFaqId === faq.id;
                            const isLast = index === group.items.length - 1;
                            return (
                              <View
                                key={faq.id}
                                style={!isLast ? styles.rowBorderBottom : undefined}
                              >
                                <TouchableOpacity
                                  style={styles.faqQuestionRow}
                                  onPress={() => toggleFaq(faq.id)}
                                  activeOpacity={0.7}
                                  accessibilityRole="button"
                                  accessibilityState={{ expanded: isExpanded }}
                                >
                                  <AppText
                                    style={[
                                      styles.faqQuestionText,
                                      isExpanded && styles.faqQuestionTextActive,
                                    ]}
                                  >
                                    {faq.question}
                                  </AppText>
                                  {isExpanded ? (
                                    <ChevronDown
                                      size={18}
                                      color={Colors.brand.primary}
                                      strokeWidth={2.2}
                                    />
                                  ) : (
                                    <ChevronRight
                                      size={18}
                                      color={Colors.text.tertiary}
                                      strokeWidth={2}
                                    />
                                  )}
                                </TouchableOpacity>

                                {isExpanded ? (
                                  <View style={styles.faqAnswerBox}>
                                    <AppText style={styles.faqAnswerText}>{faq.answer}</AppText>
                                  </View>
                                ) : null}
                              </View>
                            );
                          })}
                        </View>
                      </View>
                    );
                  })}
                </View>
              ) : filteredArticles.length === 0 ? (
                <View style={styles.emptyCard}>
                  <HelpCircle size={26} color={Colors.text.tertiary} strokeWidth={1.8} />
                  <AppText style={styles.emptyTitle}>
                    {isSearching ? 'No matching results' : 'No articles in this topic yet'}
                  </AppText>
                  <AppText style={styles.emptySubtitle}>
                    {isSearching
                      ? 'Try different keywords or clear your search to browse all topics.'
                      : 'Select another topic or reach out to our support team for direct assistance.'}
                  </AppText>
                  <View style={styles.emptyActions}>
                    {isSearching ? (
                      <Button
                        label="Clear Search"
                        variant="outline"
                        size="sm"
                        onPress={() => setSearchQuery('')}
                      />
                    ) : selectedCategory ? (
                      <Button
                        label="Show All Topics"
                        variant="outline"
                        size="sm"
                        onPress={() => setSelectedCategoryId(null)}
                      />
                    ) : null}
                    <Button
                      label="Open Support Ticket"
                      variant="primary"
                      size="sm"
                      onPress={onContactSupport}
                    />
                  </View>
                </View>
              ) : null}

              {/* Guides & Walkthroughs */}
              {filteredArticles.length > 0 ? (
                <View style={styles.sectionBlock}>
                  <View style={styles.groupHeaderRow}>
                    <View style={styles.groupTitleLeft}>
                      <BookOpen size={15} color={Colors.brand.primary} strokeWidth={2.2} />
                      <AppText style={styles.groupHeading}>
                        {isClub ? 'Operations Guides' : 'Help Guides'}
                      </AppText>
                    </View>
                    <AppText style={styles.groupCount}>
                      {filteredArticles.length} {filteredArticles.length === 1 ? 'guide' : 'guides'}
                    </AppText>
                  </View>

                  <View style={styles.groupedCard}>
                    {filteredArticles.map((article, idx) => {
                      const isLast = idx === filteredArticles.length - 1;
                      return (
                        <TouchableOpacity
                          key={article.id}
                          style={[styles.guideRow, !isLast && styles.rowBorderBottom]}
                          onPress={() => setSelectedArticle(article)}
                          activeOpacity={0.7}
                          accessibilityRole="button"
                          accessibilityLabel={`Read guide: ${article.title}`}
                        >
                          <View style={styles.guideIconWrap}>
                            <BookOpen size={16} color={Colors.brand.primary} strokeWidth={2} />
                          </View>
                          <View style={styles.guideTextCol}>
                            <AppText style={styles.guideTitle} numberOfLines={2}>
                              {article.title}
                            </AppText>
                            {article.category_name ? (
                              <AppText style={styles.guideMeta} numberOfLines={1}>
                                {article.category_name}
                              </AppText>
                            ) : null}
                          </View>
                          <ChevronRight size={17} color={Colors.text.tertiary} strokeWidth={2} />
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </View>
              ) : null}

              {/* Legal & Policies (shown on main overview for clean structure) */}
              {!isSearching && !selectedCategory ? (
                <View style={styles.sectionBlock}>
                  <AppText style={styles.eyebrowHeading}>Legal & Policies</AppText>
                  <View style={styles.groupedCard}>
                    {legalLinks.map((item, idx) => {
                      const Icon = item.icon;
                      const isLast = idx === legalLinks.length - 1;
                      return (
                        <TouchableOpacity
                          key={item.key}
                          style={[styles.guideRow, !isLast && styles.rowBorderBottom]}
                          onPress={() => router.push(item.route as any)}
                          activeOpacity={0.7}
                          accessibilityRole="button"
                          accessibilityLabel={item.title}
                        >
                          <View style={styles.legalIconWrap}>
                            <Icon size={17} color={Colors.text.primary} strokeWidth={1.8} />
                          </View>
                          <View style={styles.guideTextCol}>
                            <AppText style={styles.guideTitle}>{item.title}</AppText>
                            <AppText style={styles.guideMeta} numberOfLines={2}>
                              {item.subtitle}
                            </AppText>
                          </View>
                          <ChevronRight size={17} color={Colors.text.tertiary} strokeWidth={2} />
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </View>
              ) : null}

              {/* Restrained Support Escalation Row */}
              <View style={styles.escalationRow}>
                <View style={styles.escalationLeft}>
                  <View style={styles.escalationIconBox}>
                    <LifeBuoy size={17} color={Colors.brand.primary} strokeWidth={2} />
                  </View>
                  <View style={styles.escalationTextCol}>
                    <AppText style={styles.escalationTitle}>Still need help?</AppText>
                    <AppText style={styles.escalationSub}>
                      {isClub
                        ? 'Contact platform support for your facility.'
                        : 'Submit a ticket and track replies anytime.'}
                    </AppText>
                  </View>
                </View>
                <Button
                  label="New Ticket"
                  variant="outline"
                  size="sm"
                  onPress={onContactSupport}
                />
              </View>
            </>
          )}
        </View>
      </ScrollView>

      <ArticleReaderModal
        article={selectedArticle}
        onClose={() => setSelectedArticle(null)}
      />
    </>
  );
}

const styles = StyleSheet.create({
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: Spacing[4],
    paddingTop: Spacing[3],
  },
  innerContainer: {
    width: '100%',
    maxWidth: CONTENT_MAX_WIDTH,
    alignSelf: 'center',
    gap: Spacing[4],
  },
  introBlock: {
    gap: 6,
  },
  contextPill: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: Colors.surface.default,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: Radius.md,
  },
  contextPillText: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.text.primary,
  },
  introText: {
    fontSize: 13.5,
    lineHeight: 19,
    color: Colors.text.secondary,
  },
  searchBox: {
    height: 44,
    backgroundColor: Colors.surface.default,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    borderRadius: Radius.lg,
    paddingHorizontal: 12,
    gap: 8,
  },
  searchInputText: {
    fontSize: 14,
    color: Colors.text.primary,
  },
  searchSummaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: -6,
    paddingHorizontal: 2,
    gap: 10,
  },
  searchSummaryText: {
    flex: 1,
    fontSize: 12.5,
    color: Colors.text.secondary,
  },
  clearLink: {
    fontSize: 12.5,
    fontWeight: '600',
    color: Colors.brand.primary,
  },
  stateBox: {
    paddingVertical: Spacing[8],
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  stateText: {
    fontSize: 13,
    color: Colors.text.secondary,
  },
  errorBox: {
    backgroundColor: Colors.surface.default,
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: Radius.lg,
    padding: Spacing[4],
    alignItems: 'flex-start',
    gap: 10,
  },
  errorHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  errorTitle: {
    fontSize: 14.5,
    fontWeight: '700',
    color: Colors.status.error,
  },
  errorMessage: {
    fontSize: 13,
    color: Colors.text.secondary,
    lineHeight: 19,
  },
  sectionBlock: {
    gap: 10,
  },
  eyebrowHeading: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.text.secondary,
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
  topicGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'stretch',
  },
  topicTile: {
    backgroundColor: Colors.surface.default,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    borderRadius: Radius.lg,
    padding: 12,
    gap: 6,
  },
  topicIconBox: {
    width: 32,
    height: 32,
    borderRadius: Radius.md,
    backgroundColor: Colors.brand.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  topicTitle: {
    fontSize: 13.5,
    fontWeight: '600',
    color: Colors.text.primary,
    lineHeight: 18,
  },
  topicMeta: {
    fontSize: 11.5,
    color: Colors.text.secondary,
  },
  activeCategorySection: {
    gap: 10,
  },
  backToTopicsBtn: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 4,
  },
  backToTopicsText: {
    fontSize: 13.5,
    fontWeight: '600',
    color: Colors.brand.primary,
  },
  activeCategoryCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: Colors.surface.default,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    borderLeftWidth: 3,
    borderLeftColor: Colors.brand.primary,
    borderRadius: Radius.lg,
    padding: 14,
  },
  activeCategoryText: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  activeCategoryTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: Colors.text.primary,
  },
  activeCategoryDesc: {
    fontSize: 12.5,
    color: Colors.text.secondary,
    lineHeight: 18,
  },
  faqGroupsStack: {
    gap: Spacing[4],
  },
  groupHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  groupTitleLeft: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  groupHeading: {
    fontSize: 14.5,
    fontWeight: '700',
    color: Colors.text.primary,
  },
  groupCount: {
    fontSize: 12,
    fontWeight: '500',
    color: Colors.text.secondary,
    flexShrink: 0,
  },
  groupedCard: {
    backgroundColor: Colors.surface.default,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    borderRadius: Radius.lg,
    overflow: 'hidden',
  },
  rowBorderBottom: {
    borderBottomWidth: 1,
    borderBottomColor: Colors.surface.borderLight,
  },
  faqQuestionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 15,
    paddingVertical: 14,
    gap: 12,
    minHeight: 48,
  },
  faqQuestionText: {
    flex: 1,
    fontSize: 14,
    fontWeight: '600',
    color: Colors.text.primary,
    lineHeight: 20,
  },
  faqQuestionTextActive: {
    color: Colors.brand.primaryDark,
  },
  faqAnswerBox: {
    backgroundColor: '#F8FBFA',
    borderTopWidth: 1,
    borderTopColor: Colors.surface.borderLight,
    borderLeftWidth: 3,
    borderLeftColor: Colors.brand.primary,
    paddingHorizontal: 15,
    paddingVertical: 12,
  },
  faqAnswerText: {
    fontSize: 13.5,
    lineHeight: 20,
    color: Colors.text.secondary,
  },
  guideRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 13,
    gap: 12,
  },
  guideIconWrap: {
    width: 34,
    height: 34,
    borderRadius: Radius.md,
    backgroundColor: Colors.brand.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  legalIconWrap: {
    width: 34,
    height: 34,
    borderRadius: Radius.md,
    backgroundColor: Colors.background.primary,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  guideTextCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  guideTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: Colors.text.primary,
    lineHeight: 19,
  },
  guideMeta: {
    fontSize: 12,
    color: Colors.text.secondary,
  },
  emptyCard: {
    backgroundColor: Colors.surface.default,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    borderRadius: Radius.lg,
    padding: Spacing[5],
    alignItems: 'center',
    gap: 8,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: Colors.text.primary,
    textAlign: 'center',
  },
  emptySubtitle: {
    fontSize: 13,
    color: Colors.text.secondary,
    textAlign: 'center',
    lineHeight: 19,
  },
  emptyActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 8,
    marginTop: 6,
  },
  escalationRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 12,
    backgroundColor: Colors.surface.default,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    borderRadius: Radius.lg,
    padding: 14,
  },
  escalationLeft: {
    flex: 1,
    minWidth: 180,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  escalationIconBox: {
    width: 34,
    height: 34,
    borderRadius: Radius.md,
    backgroundColor: Colors.brand.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  escalationTextCol: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  escalationTitle: {
    fontSize: 13.5,
    fontWeight: '700',
    color: Colors.text.primary,
  },
  escalationSub: {
    fontSize: 12,
    color: Colors.text.secondary,
  },
});
