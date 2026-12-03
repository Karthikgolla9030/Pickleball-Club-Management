/**
 * KnowledgeBaseSection — Minimal, category-driven Knowledge Base for Player & Club Help & Support.
 *
 * Structure:
 * - Stationary full-width FAQ search input ("Search help topics...") preserving focus on continuous typing
 * - Overview: Vertically stacked role-relevant categories (icon, medium title, regular description, chevron)
 * - Category Detail View: Back navigation, category title & description, expandable FAQ list, & guides
 * - Fixed compact bottom support bar ("Need more help?" / "Raise a support ticket" + "Contact Support")
 * - Zero legal document navigation inside Help & Support (legal docs stay in Profile & Settings)
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  View,
} from 'react-native';
import {
  AlertCircle,
  ArrowLeft,
  Award,
  BarChart3,
  Bell,
  BookOpen,
  Building2,
  Calendar,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  Compass,
  CreditCard,
  GraduationCap,
  HelpCircle,
  RefreshCw,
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
import { Colors, Radius, Spacing } from '@/theme';
import { ArticleReaderModal } from './ArticleReaderModal';

if (Platform.OS === 'android' && UIManager.setLayoutAnimationEnabledExperimental) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

export interface KnowledgeBaseSectionProps {
  mode: 'club' | 'player';
  clubName?: string | null;
  selectedCategoryId?: string | null;
  onSelectCategory?: (categoryId: string | null) => void;
  onContactSupport: () => void;
}

const CONTENT_MAX_WIDTH = 680;

function getCategoryIcon(slug: string, name: string) {
  const key = `${slug} ${name}`.toLowerCase();
  if (key.includes('getting-started') || key.includes('started')) return Compass;
  if (key.includes('booking') || key.includes('court-booking')) return Calendar;
  if (key.includes('payment') || key.includes('billing') || key.includes('refund')) return CreditCard;
  if (key.includes('membership') || key.includes('plan')) return Award;
  if (key.includes('tournament') || key.includes('league') || key.includes('rating')) return Trophy;
  if (key.includes('event')) return CalendarDays;
  if (key.includes('lesson') || key.includes('coach')) return GraduationCap;
  if (key.includes('notification') || key.includes('alert')) return Bell;
  if (key.includes('account') || key.includes('profile')) return UserCheck;
  if (key.includes('report') || key.includes('analytic')) return BarChart3;
  if (key.includes('club-op') || key.includes('facility') || key.includes('court')) return Building2;
  if (key.includes('staff') || key.includes('role') || key.includes('permission')) return ShieldCheck;
  return HelpCircle;
}

function matchesSearchTokens(haystackParts: Array<string | null | undefined>, query: string): boolean {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return true;
  const haystack = haystackParts
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  if (haystack.includes(normalized)) return true;
  const tokens = normalized.split(/\s+/).filter(Boolean);
  return tokens.length > 1 && tokens.every((t) => haystack.includes(t));
}

export function KnowledgeBaseSection({
  mode,
  clubName,
  selectedCategoryId: controlledCategoryId,
  onSelectCategory,
  onContactSupport,
}: KnowledgeBaseSectionProps) {
  const scrollRef = useRef<ScrollView>(null);
  const isClub = mode === 'club';

  const [internalCategoryId, setInternalCategoryId] = useState<string | null>(null);
  const selectedCategoryId =
    controlledCategoryId !== undefined ? controlledCategoryId : internalCategoryId;

  const setSelectedCategory = useCallback(
    (categoryId: string | null) => {
      if (onSelectCategory) {
        onSelectCategory(categoryId);
      } else {
        setInternalCategoryId(categoryId);
      }
      setExpandedFaqId(null);
      scrollRef.current?.scrollTo({ y: 0, animated: false });
    },
    [onSelectCategory]
  );

  const [searchQuery, setSearchQuery] = useState('');
  const [categories, setCategories] = useState<HelpCategoryItem[]>([]);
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
          'Unable to load help topics right now.';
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

  useEffect(() => {
    setExpandedFaqId(null);
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  }, [selectedCategoryId]);

  const categoryById = useMemo(() => {
    const map = new Map<string, HelpCategoryItem>();
    categories.forEach((c) => map.set(c.id, c));
    return map;
  }, [categories]);

  // Precompute role-filtered FAQ & article counts per category
  const countsByCategory = useMemo(() => {
    const map: Record<string, { faqs: number; articles: number }> = {};
    faqs.forEach((f) => {
      const cid = f.category_id || '__general__';
      if (!map[cid]) map[cid] = { faqs: 0, articles: 0 };
      map[cid].faqs += 1;
    });
    articles.forEach((a) => {
      const cid = a.category_id || '__general__';
      if (!map[cid]) map[cid] = { faqs: 0, articles: 0 };
      map[cid].articles += 1;
    });
    return map;
  }, [faqs, articles]);

  // Display categories that have content for this audience (fall back to all if completely empty)
  const visibleCategories = useMemo(() => {
    const hasAnyContent = faqs.length > 0 || articles.length > 0;
    if (!hasAnyContent) return categories;
    return categories.filter((c) => {
      const counts = countsByCategory[c.id];
      return counts && counts.faqs + counts.articles > 0;
    });
  }, [categories, countsByCategory, faqs.length, articles.length]);

  const selectedCategory = useMemo(
    () => (selectedCategoryId ? categoryById.get(selectedCategoryId) || null : null),
    [categoryById, selectedCategoryId]
  );

  const normalizedQuery = searchQuery.trim();
  const isSearching = normalizedQuery.length > 0;

  const filteredFaqs = useMemo(() => {
    return faqs.filter((faq) => {
      const matchesCat = !selectedCategoryId || faq.category_id === selectedCategoryId;
      if (!matchesCat) return false;
      if (!isSearching) return true;
      const cat = faq.category_id ? categoryById.get(faq.category_id) : undefined;
      return matchesSearchTokens(
        [faq.question, faq.answer, faq.category_name, cat?.name, cat?.description],
        normalizedQuery
      );
    });
  }, [faqs, selectedCategoryId, isSearching, normalizedQuery, categoryById]);

  const filteredArticles = useMemo(() => {
    return articles.filter((art) => {
      const matchesCat = !selectedCategoryId || art.category_id === selectedCategoryId;
      if (!matchesCat) return false;
      if (!isSearching) return true;
      const cat = art.category_id ? categoryById.get(art.category_id) : undefined;
      return matchesSearchTokens(
        [art.title, art.content, art.category_name, cat?.name, cat?.description],
        normalizedQuery
      );
    });
  }, [articles, selectedCategoryId, isSearching, normalizedQuery, categoryById]);

  const uncategorizedFaqs = useMemo(
    () => faqs.filter((f) => !f.category_id),
    [faqs]
  );

  const uncategorizedArticles = useMemo(
    () => articles.filter((a) => !a.category_id),
    [articles]
  );

  // Group filtered FAQs cleanly by category display order
  const groupedFaqSections = useMemo(() => {
    const buckets = new Map<
      string,
      { id: string; title: string; slug: string; order: number; items: FAQItem[] }
    >();

    filteredFaqs.forEach((faq) => {
      const cid = faq.category_id || '__general__';
      const cat = faq.category_id ? categoryById.get(faq.category_id) : undefined;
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
  }, [filteredFaqs, categoryById]);

  const matchingCategories = useMemo(() => {
    if (!isSearching || selectedCategoryId) return [];
    return visibleCategories.filter((cat) =>
      matchesSearchTokens([cat.name, cat.description], normalizedQuery)
    );
  }, [isSearching, selectedCategoryId, visibleCategories, normalizedQuery]);

  const toggleFaq = (id: string) => {
    if (Platform.OS !== 'web') {
      LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    }
    setExpandedFaqId((prev) => (prev === id ? null : id));
  };

  const renderFaqCard = (items: FAQItem[]) => (
    <View style={styles.groupedCard}>
      <View style={styles.groupedCardInner}>
        {items.map((faq, index) => {
          const isExpanded = expandedFaqId === faq.id;
          const isLast = index === items.length - 1;
          return (
            <View
              key={faq.id}
              style={!isLast ? styles.rowBorderBottom : undefined}
            >
              <TouchableOpacity
                style={styles.faqQuestionRow}
                onPress={() => toggleFaq(faq.id)}
                activeOpacity={0.72}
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
                <View
                  style={[
                    styles.faqChevronWrap,
                    Platform.OS === 'web' &&
                      ({
                        transitionProperty: 'transform',
                        transitionDuration: '180ms',
                        transitionTimingFunction: 'ease-out',
                        transform: [{ rotate: isExpanded ? '90deg' : '0deg' }],
                      } as any),
                  ]}
                >
                  {Platform.OS === 'web' ? (
                    <ChevronRight
                      size={17}
                      color={isExpanded ? Colors.brand.primary : Colors.text.tertiary}
                      strokeWidth={1.9}
                    />
                  ) : isExpanded ? (
                    <ChevronDown
                      size={17}
                      color={Colors.brand.primary}
                      strokeWidth={1.9}
                    />
                  ) : (
                    <ChevronRight
                      size={17}
                      color={Colors.text.tertiary}
                      strokeWidth={1.9}
                    />
                  )}
                </View>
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

  const renderArticlesCard = (items: HelpArticleItem[]) => (
    <View style={styles.groupedCard}>
      <View style={styles.groupedCardInner}>
        {items.map((article, idx) => {
          const isLast = idx === items.length - 1;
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
                <AppText style={styles.guideTitle}>{article.title}</AppText>
                {article.category_name ? (
                  <AppText style={styles.guideMeta}>{article.category_name}</AppText>
                ) : null}
              </View>
              <ChevronRight size={17} color={Colors.text.tertiary} strokeWidth={1.9} />
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );

  const totalSearchMatches = filteredFaqs.length + filteredArticles.length;

  return (
    <View style={styles.root}>
      {/* Fixed Search Field Wrapper (never unmounted — preserves typing focus) */}
      <View style={styles.searchHeaderWrap}>
        <View style={styles.searchHeaderInner}>
          <SearchInput
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder="Search help topics..."
            placeholderTextColor={Colors.text.tertiary}
            containerStyle={styles.searchBox}
            inputStyle={styles.searchInputText}
            iconSize={17}
            iconColor={Colors.text.secondary}
            clearIconSize={16}
            clearIconColor={Colors.text.secondary}
            clearAccessibilityLabel="Clear search"
          />

          {isSearching ? (
            <View style={styles.searchSummaryRow}>
              <AppText style={styles.searchSummaryText}>
                {totalSearchMatches} {totalSearchMatches === 1 ? 'result' : 'results'} for "
                {normalizedQuery}"
                {selectedCategory ? ` in ${selectedCategory.name}` : ''}
              </AppText>
              <Pressable
                onPress={() => setSearchQuery('')}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="Clear search"
              >
                <AppText style={styles.clearLink}>Clear</AppText>
              </Pressable>
            </View>
          ) : null}
        </View>
      </View>

      {/* Scrollable Content Above Fixed Bottom Bar */}
      <ScrollView
        ref={scrollRef}
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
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
          {isLoading ? (
            <View style={styles.stateBox}>
              <ActivityIndicator size="small" color={Colors.brand.primary} />
              <AppText style={styles.stateText}>Loading help topics...</AppText>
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
          ) : selectedCategory ? (
            /* DEDICATED CATEGORY DETAIL VIEW */
            <View style={styles.sectionStack}>
              <Pressable
                style={styles.backToCategoriesBtn}
                onPress={() => setSelectedCategory(null)}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="Back to help categories"
              >
                <ArrowLeft size={16} color={Colors.brand.primary} strokeWidth={2} />
                <AppText style={styles.backToCategoriesText}>Back to Categories</AppText>
              </Pressable>

              <View style={styles.categoryHeaderCard}>
                {(() => {
                  const Icon = getCategoryIcon(selectedCategory.slug, selectedCategory.name);
                  return (
                    <View style={styles.categoryHeaderTop}>
                      <View style={styles.categoryIconBox}>
                        <Icon size={18} color={Colors.brand.primary} strokeWidth={1.9} />
                      </View>
                      <View style={styles.categoryHeaderText}>
                        <AppText style={styles.categoryHeaderTitle}>
                          {selectedCategory.name}
                        </AppText>
                        <AppText style={styles.categoryHeaderCount}>
                          {filteredFaqs.length}{' '}
                          {filteredFaqs.length === 1 ? 'question' : 'questions'}
                          {filteredArticles.length > 0
                            ? ` · ${filteredArticles.length} ${
                                filteredArticles.length === 1 ? 'guide' : 'guides'
                              }`
                            : ''}
                        </AppText>
                      </View>
                    </View>
                  );
                })()}
                {selectedCategory.description ? (
                  <AppText style={styles.categoryHeaderDesc}>
                    {selectedCategory.description}
                  </AppText>
                ) : null}
              </View>

              {filteredFaqs.length > 0 ? (
                <View style={styles.sectionBlock}>
                  <AppText style={styles.eyebrowHeading}>Questions & Answers</AppText>
                  {renderFaqCard(filteredFaqs)}
                </View>
              ) : filteredArticles.length === 0 ? (
                <View style={styles.emptyCard}>
                  <HelpCircle size={24} color={Colors.text.tertiary} strokeWidth={1.8} />
                  <AppText style={styles.emptyTitle}>
                    {isSearching ? 'No matching questions' : 'No questions in this category yet'}
                  </AppText>
                  <AppText style={styles.emptySubtitle}>
                    {isSearching
                      ? 'Try a different keyword or clear search to view all questions in this category.'
                      : 'Browse another topic or create a support ticket for direct help.'}
                  </AppText>
                  <View style={styles.emptyActions}>
                    {isSearching ? (
                      <Button
                        label="Clear Search"
                        variant="outline"
                        size="sm"
                        onPress={() => setSearchQuery('')}
                      />
                    ) : (
                      <Button
                        label="Back to Categories"
                        variant="outline"
                        size="sm"
                        onPress={() => setSelectedCategory(null)}
                      />
                    )}
                    <Button
                      label="Contact Support"
                      variant="primary"
                      size="sm"
                      onPress={onContactSupport}
                    />
                  </View>
                </View>
              ) : null}

              {filteredArticles.length > 0 ? (
                <View style={styles.sectionBlock}>
                  <AppText style={styles.eyebrowHeading}>
                    {isClub ? 'Operations Guides' : 'Step-by-Step Guides'}
                  </AppText>
                  {renderArticlesCard(filteredArticles)}
                </View>
              ) : null}
            </View>
          ) : isSearching ? (
            /* SEARCH RESULTS VIEW */
            <View style={styles.sectionStack}>
              {matchingCategories.length > 0 && filteredFaqs.length === 0 ? (
                <View style={styles.sectionBlock}>
                  <AppText style={styles.eyebrowHeading}>Matching Categories</AppText>
                  <View style={styles.groupedCard}>
                    <View style={styles.groupedCardInner}>
                      {matchingCategories.map((cat, index) => {
                        const Icon = getCategoryIcon(cat.slug, cat.name);
                        const isLast = index === matchingCategories.length - 1;
                        return (
                          <TouchableOpacity
                            key={cat.id}
                            style={[styles.categoryRow, !isLast && styles.rowBorderBottom]}
                            onPress={() => {
                              setSearchQuery('');
                              setSelectedCategory(cat.id);
                            }}
                            activeOpacity={0.72}
                            accessibilityRole="button"
                            accessibilityLabel={`Open ${cat.name}`}
                          >
                            <View style={styles.categoryIconBox}>
                              <Icon size={18} color={Colors.brand.primary} strokeWidth={1.9} />
                            </View>
                            <View style={styles.categoryTextCol}>
                              <AppText style={styles.categoryRowTitle}>{cat.name}</AppText>
                              {cat.description ? (
                                <AppText style={styles.categoryRowDesc}>
                                  {cat.description}
                                </AppText>
                              ) : null}
                            </View>
                            <ChevronRight
                              size={17}
                              color={Colors.text.tertiary}
                              strokeWidth={1.9}
                            />
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  </View>
                </View>
              ) : null}

              {groupedFaqSections.length > 0 ? (
                <View style={styles.faqGroupsStack}>
                  {groupedFaqSections.map((group) => {
                    const GroupIcon = getCategoryIcon(group.slug, group.title);
                    return (
                      <View key={group.id} style={styles.sectionBlock}>
                        <View style={styles.groupHeaderRow}>
                          <View style={styles.groupTitleLeft}>
                            <GroupIcon size={15} color={Colors.brand.primary} strokeWidth={2} />
                            <AppText style={styles.groupHeading}>{group.title}</AppText>
                          </View>
                          <AppText style={styles.groupCount}>
                            {group.items.length}{' '}
                            {group.items.length === 1 ? 'question' : 'questions'}
                          </AppText>
                        </View>
                        {renderFaqCard(group.items)}
                      </View>
                    );
                  })}
                </View>
              ) : filteredArticles.length === 0 && matchingCategories.length === 0 ? (
                <View style={styles.emptyCard}>
                  <HelpCircle size={24} color={Colors.text.tertiary} strokeWidth={1.8} />
                  <AppText style={styles.emptyTitle}>No matching help topics</AppText>
                  <AppText style={styles.emptySubtitle}>
                    Try different keywords or clear search to browse all help categories.
                  </AppText>
                  <View style={styles.emptyActions}>
                    <Button
                      label="Clear Search"
                      variant="outline"
                      size="sm"
                      onPress={() => setSearchQuery('')}
                    />
                    <Button
                      label="Contact Support"
                      variant="primary"
                      size="sm"
                      onPress={onContactSupport}
                    />
                  </View>
                </View>
              ) : null}

              {filteredArticles.length > 0 ? (
                <View style={styles.sectionBlock}>
                  <AppText style={styles.eyebrowHeading}>
                    {isClub ? 'Operations Guides' : 'Step-by-Step Guides'}
                  </AppText>
                  {renderArticlesCard(filteredArticles)}
                </View>
              ) : null}
            </View>
          ) : (
            /* DEFAULT OVERVIEW: CLEAN STACKED CATEGORIES */
            <View style={styles.sectionStack}>
              {isClub && clubName ? (
                <View style={styles.contextPill}>
                  <Building2 size={12} color={Colors.brand.primary} strokeWidth={2} />
                  <AppText style={styles.contextPillText} numberOfLines={1}>
                    {clubName}
                  </AppText>
                </View>
              ) : null}

              {visibleCategories.length > 0 ? (
                <View style={styles.sectionBlock}>
                  <AppText style={styles.eyebrowHeading}>Help Topics</AppText>
                  <View style={styles.groupedCard}>
                    <View style={styles.groupedCardInner}>
                      {visibleCategories.map((cat, index) => {
                        const Icon = getCategoryIcon(cat.slug, cat.name);
                        const isLast = index === visibleCategories.length - 1;
                        return (
                          <TouchableOpacity
                            key={cat.id}
                            style={[styles.categoryRow, !isLast && styles.rowBorderBottom]}
                            onPress={() => setSelectedCategory(cat.id)}
                            activeOpacity={0.72}
                            accessibilityRole="button"
                            accessibilityLabel={`Open ${cat.name} help category`}
                          >
                            <View style={styles.categoryIconBox}>
                              <Icon size={18} color={Colors.brand.primary} strokeWidth={1.9} />
                            </View>
                            <View style={styles.categoryTextCol}>
                              <AppText style={styles.categoryRowTitle}>{cat.name}</AppText>
                              {cat.description ? (
                                <AppText style={styles.categoryRowDesc}>
                                  {cat.description}
                                </AppText>
                              ) : null}
                            </View>
                            <ChevronRight
                              size={17}
                              color={Colors.text.tertiary}
                              strokeWidth={1.9}
                            />
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  </View>
                </View>
              ) : (
                <View style={styles.emptyCard}>
                  <HelpCircle size={24} color={Colors.text.tertiary} strokeWidth={1.8} />
                  <AppText style={styles.emptyTitle}>No help categories available</AppText>
                  <AppText style={styles.emptySubtitle}>
                    Our support team is available if you need help with your account or club.
                  </AppText>
                  <Button
                    label="Contact Support"
                    variant="primary"
                    size="sm"
                    onPress={onContactSupport}
                  />
                </View>
              )}

              {uncategorizedFaqs.length > 0 ? (
                <View style={styles.sectionBlock}>
                  <AppText style={styles.eyebrowHeading}>General Questions</AppText>
                  {renderFaqCard(uncategorizedFaqs)}
                </View>
              ) : null}

              {uncategorizedArticles.length > 0 ? (
                <View style={styles.sectionBlock}>
                  <AppText style={styles.eyebrowHeading}>
                    {isClub ? 'Operations Guides' : 'Help Guides'}
                  </AppText>
                  {renderArticlesCard(uncategorizedArticles)}
                </View>
              ) : null}
            </View>
          )}
        </View>
      </ScrollView>

      {/* Fixed Compact Bottom Support Action Bar */}
      <View style={styles.bottomActionBar}>
        <View style={styles.bottomActionInner}>
          <View style={styles.bottomActionTextCol}>
            <AppText style={styles.bottomActionTitle}>Need more help?</AppText>
            <AppText style={styles.bottomActionSubtitle}>Raise a support ticket</AppText>
          </View>
          <Button
            label="Contact Support"
            variant="primary"
            size="sm"
            onPress={onContactSupport}
            style={styles.bottomActionBtn}
          />
        </View>
      </View>

      <ArticleReaderModal
        article={selectedArticle}
        onClose={() => setSelectedArticle(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  searchHeaderWrap: {
    paddingHorizontal: Spacing[4],
    paddingTop: Spacing[1.5],
    paddingBottom: Spacing[2.5],
    backgroundColor: Colors.background.primary,
  },
  searchHeaderInner: {
    width: '100%',
    maxWidth: CONTENT_MAX_WIDTH,
    alignSelf: 'center',
    gap: 8,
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
    fontSize: 14.5,
    fontWeight: '400',
    color: Colors.text.primary,
  },
  searchSummaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 2,
    gap: 10,
  },
  searchSummaryText: {
    flex: 1,
    fontSize: 12.5,
    fontWeight: '400',
    color: Colors.text.secondary,
  },
  clearLink: {
    fontSize: 12.5,
    fontWeight: '600',
    color: Colors.brand.primary,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: Spacing[4],
    paddingTop: Spacing[1],
    paddingBottom: Spacing[6],
  },
  innerContainer: {
    width: '100%',
    maxWidth: CONTENT_MAX_WIDTH,
    alignSelf: 'center',
  },
  sectionStack: {
    gap: Spacing[4],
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
    fontWeight: '500',
    color: Colors.text.primary,
  },
  stateBox: {
    paddingVertical: Spacing[8],
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  stateText: {
    fontSize: 13.5,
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
    fontWeight: '600',
    color: Colors.status.error,
  },
  errorMessage: {
    fontSize: 13.5,
    color: Colors.text.secondary,
    lineHeight: 19,
  },
  sectionBlock: {
    gap: 8,
  },
  eyebrowHeading: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.text.secondary,
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    paddingHorizontal: 2,
  },
  groupedCard: {
    backgroundColor: Colors.surface.default,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    borderRadius: Radius.lg,
    shadowColor: '#101828',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 8,
    elevation: 1,
  },
  groupedCardInner: {
    borderRadius: Radius.lg - 1,
    overflow: 'hidden',
  },
  rowBorderBottom: {
    borderBottomWidth: 1,
    borderBottomColor: Colors.surface.borderLight,
  },
  categoryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 15,
    paddingVertical: 14,
    gap: 12,
  },
  categoryIconBox: {
    width: 36,
    height: 36,
    borderRadius: Radius.md,
    backgroundColor: Colors.brand.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  categoryTextCol: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  categoryRowTitle: {
    fontSize: 15,
    fontWeight: '500',
    color: Colors.text.primary,
    lineHeight: 20,
  },
  categoryRowDesc: {
    fontSize: 13,
    fontWeight: '400',
    color: Colors.text.secondary,
    lineHeight: 18,
  },
  backToCategoriesBtn: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 4,
    paddingRight: 8,
  },
  backToCategoriesText: {
    fontSize: 13.5,
    fontWeight: '500',
    color: Colors.brand.primary,
  },
  categoryHeaderCard: {
    backgroundColor: Colors.surface.default,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    borderRadius: Radius.lg,
    padding: 16,
    gap: 10,
    shadowColor: '#101828',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.03,
    shadowRadius: 6,
    elevation: 1,
  },
  categoryHeaderTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  categoryHeaderText: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  categoryHeaderTitle: {
    fontSize: 16.5,
    fontWeight: '600',
    color: Colors.text.primary,
    lineHeight: 22,
  },
  categoryHeaderCount: {
    fontSize: 12.5,
    fontWeight: '400',
    color: Colors.text.secondary,
  },
  categoryHeaderDesc: {
    fontSize: 13.5,
    fontWeight: '400',
    color: Colors.text.secondary,
    lineHeight: 19,
  },
  faqGroupsStack: {
    gap: 16,
  },
  groupHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 2,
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
    fontWeight: '500',
    color: Colors.text.primary,
    lineHeight: 20,
  },
  groupCount: {
    fontSize: 12,
    fontWeight: '400',
    color: Colors.text.secondary,
    flexShrink: 0,
  },
  faqQuestionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 15,
    gap: 12,
    minHeight: 52,
  },
  faqQuestionText: {
    flex: 1,
    minWidth: 0,
    fontSize: 15,
    fontWeight: '400',
    color: Colors.text.primary,
    lineHeight: 22,
  },
  faqQuestionTextActive: {
    fontWeight: '500',
    color: Colors.brand.primaryDark,
  },
  faqChevronWrap: {
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  faqAnswerBox: {
    backgroundColor: '#FAFDFB',
    borderTopWidth: 1,
    borderTopColor: Colors.surface.borderLight,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  faqAnswerText: {
    fontSize: 14,
    fontWeight: '400',
    lineHeight: 21,
    color: Colors.text.secondary,
  },
  guideRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 15,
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
  guideTextCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  guideTitle: {
    fontSize: 14.5,
    fontWeight: '500',
    color: Colors.text.primary,
    lineHeight: 20,
  },
  guideMeta: {
    fontSize: 12.5,
    fontWeight: '400',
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
    fontWeight: '600',
    color: Colors.text.primary,
    textAlign: 'center',
  },
  emptySubtitle: {
    fontSize: 13.5,
    fontWeight: '400',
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
  bottomActionBar: {
    backgroundColor: Colors.surface.default,
    borderTopWidth: 1,
    borderTopColor: Colors.surface.border,
    paddingHorizontal: Spacing[4],
    paddingTop: 10,
    paddingBottom: 20,
  },
  bottomActionInner: {
    width: '100%',
    maxWidth: CONTENT_MAX_WIDTH,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  bottomActionTextCol: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  bottomActionTitle: {
    fontSize: 13.5,
    fontWeight: '500',
    color: Colors.text.primary,
    lineHeight: 18,
  },
  bottomActionSubtitle: {
    fontSize: 12,
    fontWeight: '400',
    color: Colors.text.secondary,
    lineHeight: 16,
  },
  bottomActionBtn: {
    flexShrink: 0,
  },
});
