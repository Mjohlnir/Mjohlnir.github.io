import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  EyeOff,
  Globe2,
  Loader2,
  MessageSquareQuote,
  Plus,
  Search,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import type {
  AnimeCoverCacheItem,
  AnimeSeriesGroup,
  AnimeSeriesMetadata,
  AtlasCommunityMember,
  AtlasReview,
  AtlasUserRole,
  ComicEntry,
  LibraryEntry,
  ReviewCategory,
  TmdbCoverCacheItem,
} from '@/src/types/atlas';
import {
  doesReviewMatchMedia,
  getScoreBandMeta,
  normalizeReviewTitleKey,
  REVIEW_CATEGORY_LABELS,
} from '@/src/lib/reviews';
import {
  buildLocalReviewCatalog,
  searchLocalReviewCatalog,
  type LocalReviewCatalogItem,
} from '@/src/lib/reviewCatalog';
import {
  CRITICAL_DIMENSIONS,
  getCriticalMean,
  isSafeHttpUrl,
  normalizeCriticalDimensions,
  resolveCoverUrl,
  resolveMediaTitle,
} from '@/src/lib/mediaHelpers';
import { searchMediaOnAniList } from '@/src/lib/anilist';
import { searchTmdbBestMatchWithFallback, searchTmdbCloud } from '@/src/lib/tmdb';
import {
  backfillReviewCoversCloud,
  listCommunityMembers,
  listReviewsCloud,
  searchComicsCatalogCloud,
  upsertReviewCloud,
} from '@/src/lib/cloud';
import { CommunityReviewCard } from '@/src/components/CommunityReviewsPanel';
import { NineDimensionsGrid, ScoreRangeSlider } from '@/src/components/ReviewEditorModal';

interface ReviewsHubViewProps {
  currentUserId?: string;
  currentUserRole?: AtlasUserRole;
  readOnly?: boolean;
  preloadedReviews?: AtlasReview[];
  ownerDisplayName?: string;
  mangaEntries?: LibraryEntry[];
  animeEntries?: LibraryEntry[];
  animeGroups?: AnimeSeriesGroup[];
  seriesGroups?: AnimeSeriesGroup[];
  movieGroups?: AnimeSeriesGroup[];
  comics?: ComicEntry[];
  animeMetadata?: Record<string, AnimeSeriesMetadata>;
  animeCoverCache?: Record<string, AnimeCoverCacheItem>;
  tmdbCoverCache?: Record<string, TmdbCoverCacheItem>;
  aliases?: Record<string, string>;
  mangaRatings?: Record<string, Record<string, number>>;
  animeRatings?: Record<string, Record<string, number>>;
  onSaveDimensions?: (
    mediaType: 'MANGA' | 'ANIME',
    anilistId: number,
    dimensions: Record<string, number>,
  ) => Promise<void>;
  onOpenCatalogItem?: (item: LocalReviewCatalogItem) => void;
  onNotify?: (text: string, tone?: 'info' | 'error' | 'success') => void;
}

const CATEGORY_TABS: Array<{ id: ReviewCategory | 'all'; label: string }> = [
  { id: 'all', label: 'Todas' },
  { id: 'anime', label: 'Animes' },
  { id: 'manga', label: 'Mangás' },
  { id: 'series', label: 'Séries' },
  { id: 'movie', label: 'Filmes' },
  { id: 'comic', label: 'Quadrinhos' },
];

type SortMode = 'recent' | 'score_desc' | 'score_asc' | 'comments';

const REVIEWS_PAGE_SIZE = 24;
const REVIEW_COVERS_CACHE_KEY = 'atlas-review-covers-v1';

interface CachedReviewCoverEntry {
  url: string | null;
  checkedAt: number;
}

const REVIEW_COVER_MISS_TTL_MS = 24 * 60 * 60 * 1000;

function readReviewCoversCache(): Record<string, CachedReviewCoverEntry> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(REVIEW_COVERS_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, CachedReviewCoverEntry>;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function writeReviewCoversCache(cache: Record<string, CachedReviewCoverEntry>): void {
  if (typeof window === 'undefined') return;
  try {
    const entries = Object.entries(cache).slice(-800);
    window.localStorage.setItem(REVIEW_COVERS_CACHE_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // ignore storage quota errors
  }
}

function buildReviewCoverCacheKey(review: Pick<AtlasReview, 'category' | 'mediaTitle' | 'mediaYear'>): string {
  const norm = normalizeReviewTitleKey(review.mediaTitle);
  const yearPart = review.mediaYear != null && Number.isInteger(review.mediaYear) ? String(review.mediaYear) : 'na';
  return `${review.category}::${norm}::${yearPart}`;
}

function slugifyKey(raw: string): string {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 72);
}

export const ReviewsHubView: React.FC<ReviewsHubViewProps> = ({
  currentUserId,
  currentUserRole,
  readOnly = false,
  preloadedReviews,
  ownerDisplayName,
  mangaEntries = [],
  animeEntries = [],
  animeGroups = [],
  seriesGroups = [],
  movieGroups = [],
  comics = [],
  animeMetadata = {},
  animeCoverCache = {},
  tmdbCoverCache = {},
  aliases = {},
  mangaRatings = {},
  animeRatings = {},
  onSaveDimensions,
  onOpenCatalogItem,
  onNotify,
}) => {
  const [reviews, setReviews] = useState<AtlasReview[]>(preloadedReviews || []);
  const [members, setMembers] = useState<AtlasCommunityMember[]>([]);
  const [loading, setLoading] = useState(!readOnly);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [category, setCategory] = useState<ReviewCategory | 'all'>('all');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SortMode>('recent');
  const [visibleLimit, setVisibleLimit] = useState(REVIEWS_PAGE_SIZE);
  const [fetchedCoverMap, setFetchedCoverMap] = useState<Record<string, string | null>>(() => {
    const stored = readReviewCoversCache();
    const out: Record<string, string | null> = {};
    for (const [k, v] of Object.entries(stored)) {
      if (v?.url && isSafeHttpUrl(v.url)) {
        out[k] = v.url;
      }
    }
    return out;
  });
  const coverAttemptedRef = useRef<Set<string>>(new Set());
  const coverBackfillSentRef = useRef<Set<string>>(new Set());
  const [newOpen, setNewOpen] = useState(false);
  const [editingReview, setEditingReview] = useState<AtlasReview | null>(null);
  const reviewsFeedRef = useRef<HTMLDivElement | null>(null);

  // Visual catalog search state
  const [searchCat, setSearchCat] = useState<ReviewCategory | 'all'>('all');
  const [catalogQuery, setCatalogQuery] = useState('');
  const [catalogSearched, setCatalogSearched] = useState(false);
  const [selectedItem, setSelectedItem] = useState<LocalReviewCatalogItem | null>(null);
  const [externalResults, setExternalResults] = useState<LocalReviewCatalogItem[]>([]);
  const [externalSearching, setExternalSearching] = useState(false);
  const [externalSearched, setExternalSearched] = useState(false);
  const [externalError, setExternalError] = useState<string | null>(null);
  const [manualMode, setManualMode] = useState(false);

  // Composer state for New/Edit Review modal
  const [draftCategory, setDraftCategory] = useState<ReviewCategory>('anime');
  const [draftMediaTitle, setDraftMediaTitle] = useState('');
  const [draftMediaYear, setDraftMediaYear] = useState('');
  const [draftCoverUrl, setDraftCoverUrl] = useState<string | null>(null);
  const [draftCreator, setDraftCreator] = useState<string | null>(null);
  const [draftSubtitle, setDraftSubtitle] = useState<string | null>(null);
  const [draftSynopsis, setDraftSynopsis] = useState<string | null>(null);
  const [ratingMode, setRatingMode] = useState<'simple' | 'dimensions'>('simple');
  const [draftScore, setDraftScore] = useState(85);
  const [dimensionInputs, setDimensionInputs] = useState<Record<string, string>>({});
  const [draftRatingOnly, setDraftRatingOnly] = useState(false);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftBody, setDraftBody] = useState('');
  const [draftSpoilers, setDraftSpoilers] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (readOnly) {
      setReviews(preloadedReviews || []);
      setLoading(false);
      setLoadError(null);
      return;
    }
    let active = true;
    setLoading(true);
    setLoadError(null);
    Promise.all([
      listReviewsCloud(),
      listCommunityMembers().catch(() => [] as AtlasCommunityMember[]),
    ])
      .then(([revRows, memberRows]) => {
        if (!active) return;
        setReviews(revRows);
        setMembers(memberRows);
      })
      .catch((err) => {
        if (active) {
          const msg =
            err instanceof Error ? err.message : 'Não foi possível carregar as críticas.';
          setLoadError(msg);
          onNotify?.(msg, 'error');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [readOnly, preloadedReviews]);

  const localCatalog = useMemo(
    () =>
      buildLocalReviewCatalog({
        mangaEntries,
        animeEntries,
        animeGroups,
        seriesGroups,
        movieGroups,
        comics,
        animeMetadata,
        animeCoverCache,
        tmdbCoverCache,
        aliases,
      }),
    [
      mangaEntries,
      animeEntries,
      animeGroups,
      seriesGroups,
      movieGroups,
      comics,
      animeMetadata,
      animeCoverCache,
      tmdbCoverCache,
      aliases,
    ],
  );

  const localSearchResults = useMemo(
    () => searchLocalReviewCatalog(localCatalog, catalogQuery, searchCat, 15),
    [localCatalog, catalogQuery, searchCat],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = reviews.filter((r) => {
      if (category !== 'all' && r.category !== category) return false;
      if (!q) return true;
      return (
        r.mediaTitle.toLowerCase().includes(q) ||
        r.authorName.toLowerCase().includes(q) ||
        r.title.toLowerCase().includes(q) ||
        r.body.toLowerCase().includes(q)
      );
    });
    return [...list].sort((a, b) => {
      if (sort === 'score_desc') return b.score - a.score;
      if (sort === 'score_asc') return a.score - b.score;
      if (sort === 'comments') return b.comments.length - a.comments.length;
      return String(b.updatedAt || b.createdAt).localeCompare(
        String(a.updatedAt || a.createdAt),
      );
    });
  }, [reviews, category, query, sort]);

  const catalogIndex = useMemo(() => {
    const byKey = new Map<string, LocalReviewCatalogItem>();
    const byTitle = new Map<string, LocalReviewCatalogItem[]>();
    const pushTitle = (norm: string, item: LocalReviewCatalogItem) => {
      if (norm.length < 3) return;
      const list = byTitle.get(norm);
      if (list) {
        if (!list.includes(item)) list.push(item);
      } else {
        byTitle.set(norm, [item]);
      }
    };
    for (const item of localCatalog) {
      byKey.set(item.mediaKey, item);
      pushTitle(normalizeReviewTitleKey(item.title), item);
      for (const alt of item.alternateTitles) {
        pushTitle(normalizeReviewTitleKey(alt), item);
      }
    }
    return { byKey, byTitle };
  }, [localCatalog]);

  const matchReviewToCatalog = useMemo(() => {
    return (review: AtlasReview): LocalReviewCatalogItem | undefined => {
      const exact = catalogIndex.byKey.get(review.mediaKey);
      if (exact) return exact;
      const revKey = normalizeReviewTitleKey(review.mediaTitle);
      if (!revKey || revKey.length < 3) return undefined;
      const bucket = catalogIndex.byTitle.get(revKey);
      if (!bucket || bucket.length === 0) return undefined;
      const matches = bucket.filter((item) =>
        doesReviewMatchMedia(review, {
          mediaKey: item.mediaKey,
          category: item.category,
          title: item.title,
          altTitles: item.alternateTitles,
          year: item.year,
        }),
      );
      if (!matches.length) return undefined;
      return matches.find((i) => Boolean(i.coverUrl)) || matches[0];
    };
  }, [catalogIndex]);

  const visibleReviews = useMemo(
    () => filtered.slice(0, visibleLimit),
    [filtered, visibleLimit],
  );

  useEffect(() => {
    setVisibleLimit(REVIEWS_PAGE_SIZE);
  }, [category, query, sort]);

  useEffect(() => {
    if (loading || visibleReviews.length === 0) return;
    const stored = readReviewCoversCache();
    const now = Date.now();
    const pending: Array<{ key: string; review: AtlasReview }> = [];
    const seen = new Set<string>();
    const immediateBackfill: Array<{ reviewId: string; mediaCoverUrl: string }> = [];
    const canBackfill = (review: AtlasReview) =>
      !readOnly &&
      Boolean(currentUserId) &&
      (currentUserRole === 'admin' || review.authorUserId === currentUserId);

    for (const review of visibleReviews) {
      if (review.mediaCoverUrl && isSafeHttpUrl(review.mediaCoverUrl)) continue;
      const matched = matchReviewToCatalog(review);
      if (matched?.coverUrl && isSafeHttpUrl(matched.coverUrl)) {
        if (canBackfill(review) && !coverBackfillSentRef.current.has(review.id)) {
          coverBackfillSentRef.current.add(review.id);
          immediateBackfill.push({ reviewId: review.id, mediaCoverUrl: matched.coverUrl });
        }
        continue;
      }
      if (review.category !== 'movie' && review.category !== 'series' && review.category !== 'anime') {
        continue;
      }
      const key = buildReviewCoverCacheKey(review);
      const cached = stored[key];
      if (cached?.url && isSafeHttpUrl(cached.url)) {
        if (canBackfill(review) && !coverBackfillSentRef.current.has(review.id)) {
          coverBackfillSentRef.current.add(review.id);
          immediateBackfill.push({ reviewId: review.id, mediaCoverUrl: cached.url });
        }
        continue;
      }
      if (seen.has(key) || coverAttemptedRef.current.has(key)) continue;
      if (cached && now - cached.checkedAt < REVIEW_COVER_MISS_TTL_MS) continue;
      seen.add(key);
      coverAttemptedRef.current.add(key);
      pending.push({ key, review });
      if (pending.length >= 16) break;
    }

    if (immediateBackfill.length > 0) {
      void backfillReviewCoversCloud(immediateBackfill).catch(() => {
        // Non-fatal background persistence; local display already has the cover
      });
    }

    if (!pending.length) return;
    let cancelled = false;

    const run = async () => {
      let tmdbUnavailable = false;
      const batchSize = 4;
      const dbBackfillUpdates: Array<{ reviewId: string; mediaCoverUrl: string }> = [];
      for (let i = 0; i < pending.length && !cancelled && !tmdbUnavailable; i += batchSize) {
        const chunk = pending.slice(i, i + batchSize);
        const updates: Record<string, string | null> = {};
        let cacheDirty = false;
        await Promise.all(
          chunk.map(async ({ key, review }) => {
            try {
              const expectedType = review.category === 'series' ? 'tv' : 'movie';
              const res = await searchTmdbBestMatchWithFallback({
                title: review.mediaTitle,
                year: review.mediaYear,
                expectedType: review.category === 'anime' ? null : expectedType,
              });
              if (!res.configured) {
                tmdbUnavailable = true;
                return;
              }
              if (res.searchFailed) return;
              const poster = res.match?.posterUrl && isSafeHttpUrl(res.match.posterUrl)
                ? res.match.posterUrl
                : null;
              stored[key] = { url: poster, checkedAt: Date.now() };
              cacheDirty = true;
              if (poster) {
                updates[key] = poster;
                if (canBackfill(review) && !coverBackfillSentRef.current.has(review.id)) {
                  coverBackfillSentRef.current.add(review.id);
                  dbBackfillUpdates.push({ reviewId: review.id, mediaCoverUrl: poster });
                }
              }
            } catch {
              // ignore transient cover lookup errors
            }
          }),
        );
        if (cacheDirty) writeReviewCoversCache(stored);
        if (!cancelled && Object.keys(updates).length > 0) {
          setFetchedCoverMap((prev) => ({ ...prev, ...updates }));
        }
      }
      if (!cancelled && dbBackfillUpdates.length > 0) {
        void backfillReviewCoversCloud(dbBackfillUpdates).catch(() => {
          // Non-fatal background persistence
        });
      }
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [loading, visibleReviews, matchReviewToCatalog, readOnly, currentUserId, currentUserRole]);

  const counts = useMemo(() => {
    const map: Record<string, number> = { all: reviews.length };
    for (const r of reviews) map[r.category] = (map[r.category] || 0) + 1;
    return map;
  }, [reviews]);

  const parsedDimensions = useMemo(() => {
    const out: Record<string, number> = {};
    for (const dim of CRITICAL_DIMENSIONS) {
      const raw = (dimensionInputs[dim] || '').trim().replace(',', '.');
      if (!raw) continue;
      const n = Number(raw);
      if (Number.isFinite(n) && n >= 0 && n <= 10) out[dim] = n;
    }
    return out;
  }, [dimensionInputs]);

  const dimMean10 = useMemo(() => getCriticalMean(parsedDimensions), [parsedDimensions]);
  const effectiveScore =
    ratingMode === 'dimensions' && dimMean10 !== null
      ? Math.max(0, Math.min(100, Math.round(dimMean10 * 10)))
      : Math.max(0, Math.min(100, Math.round(draftScore)));

  const resetDimensions = (dims?: Record<string, number> | null) => {
    const norm = normalizeCriticalDimensions(dims || null);
    const next: Record<string, string> = {};
    for (const dim of CRITICAL_DIMENSIONS) {
      next[dim] = norm[dim] !== undefined ? String(norm[dim]) : '';
    }
    setDimensionInputs(next);
    return Object.keys(norm).length > 0 ? norm : null;
  };

  const openNewModal = () => {
    setEditingReview(null);
    setSelectedItem(null);
    setManualMode(false);
    setSearchCat(category);
    setCatalogQuery('');
    setCatalogSearched(false);
    setExternalResults([]);
    setExternalSearched(false);
    setExternalError(null);
    setDraftCategory(category === 'all' ? 'anime' : category);
    setDraftMediaTitle('');
    setDraftMediaYear('');
    setDraftCoverUrl(null);
    setDraftCreator(null);
    setDraftSubtitle(null);
    setDraftSynopsis(null);
    setRatingMode('simple');
    setDraftScore(85);
    resetDimensions(null);
    setDraftRatingOnly(false);
    setDraftTitle('');
    setDraftBody('');
    setDraftSpoilers(false);
    setFormError(null);
    setNewOpen(true);
  };

  const handleSearchExternal = async () => {
    const q = catalogQuery.trim();
    if (q.length < 2) {
      setExternalError('Digite pelo menos 2 caracteres para buscar fora da biblioteca.');
      return;
    }
    setExternalSearching(true);
    setExternalSearched(true);
    setExternalError(null);
    const localKeySet = new Set(localSearchResults.map((x) => x.mediaKey));
    const found: LocalReviewCatalogItem[] = [];
    try {
      const cat = searchCat === 'all' ? 'anime' : searchCat;
      if (cat === 'anime' || cat === 'manga') {
        const mediaType = cat === 'manga' ? 'MANGA' : 'ANIME';
        const rows = await searchMediaOnAniList(q, mediaType);
        for (const m of rows) {
          const mediaKey = `${cat}:al:${m.id}`;
          if (localKeySet.has(mediaKey)) continue;
          found.push({
            mediaKey,
            category: cat,
            title: resolveMediaTitle(m, aliases),
            alternateTitles: [m.title?.romaji, m.title?.english, m.title?.native].filter(
              (x): x is string => Boolean(x),
            ),
            year: m.seasonYear || m.startDate?.year || null,
            coverUrl: resolveCoverUrl(m) || null,
            creator: m.studios?.nodes?.[0]?.name || null,
            subtitle: [
              m.format || (cat === 'manga' ? 'Mangá' : 'Anime'),
              cat === 'manga'
                ? m.chapters
                  ? `${m.chapters} cap.`
                  : null
                : m.episodes
                  ? `${m.episodes} ep.`
                  : null,
            ]
              .filter(Boolean)
              .join(' · '),
            synopsis: m.description ? String(m.description).slice(0, 500) : null,
            anilistId: m.id,
            anilistMediaType: mediaType,
            inLibrary: false,
            episodeCount: cat === 'manga' ? m.chapters ?? null : m.episodes ?? null,
          });
        }
      } else if (cat === 'movie' || cat === 'series') {
        const tmdbType = cat === 'movie' ? 'movie' : 'tv';
        const res = await searchTmdbCloud(q, tmdbType);
        if (!res.configured || res.error) {
          setExternalError(res.error || 'Busca externa TMDB indisponível no momento.');
        }
        for (const item of res.results || []) {
          const mediaKey = `${cat}:tmdb:${item.id}`;
          if (localKeySet.has(mediaKey)) continue;
          found.push({
            mediaKey,
            category: cat,
            title: item.title,
            alternateTitles: [item.originalTitle].filter((x): x is string => Boolean(x)),
            year: item.year ?? null,
            coverUrl: item.posterUrl || null,
            creator: null,
            subtitle: cat === 'movie' ? 'Filme · TMDB' : 'Série · TMDB',
            synopsis: item.overview || null,
            anilistId: null,
            anilistMediaType: null,
            inLibrary: false,
          });
        }
      } else if (cat === 'comic') {
        const res = await searchComicsCatalogCloud(q);
        if (!res.configured || res.error) {
          setExternalError(res.error || 'Busca externa Comic Vine indisponível no momento.');
        }
        for (const item of res.results || []) {
          const mediaKey = `comic:${item.source}:${item.externalId}`;
          if (localKeySet.has(mediaKey)) continue;
          found.push({
            mediaKey,
            category: 'comic',
            title: item.title,
            alternateTitles: [item.title],
            year: item.year ?? null,
            coverUrl: item.coverUrl || null,
            creator: item.publisher || null,
            subtitle: [item.publisher, item.totalIssues ? `${item.totalIssues} ed.` : null]
              .filter(Boolean)
              .join(' · '),
            synopsis: item.description || null,
            anilistId: null,
            anilistMediaType: null,
            inLibrary: false,
          });
        }
      }
      setExternalResults(found);
    } catch (err) {
      setExternalError(
        err instanceof Error ? err.message : 'Falha ao consultar catálogo externo.',
      );
      setExternalResults([]);
    } finally {
      setExternalSearching(false);
    }
  };

  const handleSelectCatalogItem = (item: LocalReviewCatalogItem) => {
    setSelectedItem(item);
    setManualMode(false);
    setDraftCategory(item.category);
    setDraftMediaTitle(item.title);
    setDraftMediaYear(item.year ? String(item.year) : '');
    setDraftCoverUrl(item.coverUrl);
    setDraftCreator(item.creator);
    setDraftSubtitle(item.subtitle);
    setDraftSynopsis(item.synopsis);
    setFormError(null);
    const existingDims =
      item.anilistId && item.anilistMediaType === 'MANGA'
        ? mangaRatings[String(item.anilistId)]
        : item.anilistId && item.anilistMediaType === 'ANIME'
          ? animeRatings[String(item.anilistId)]
          : null;
    const norm = resetDimensions(existingDims || null);
    if (norm) {
      const m = getCriticalMean(norm);
      if (m !== null) {
        setDraftScore(Math.round(m * 10));
        setRatingMode('dimensions');
      }
    } else {
      setRatingMode('simple');
    }
  };

  const openEditModal = (review: AtlasReview) => {
    setEditingReview(review);
    setSelectedItem(null);
    setManualMode(true);
    setDraftCategory(review.category);
    setDraftMediaTitle(review.mediaTitle);
    setDraftMediaYear(review.mediaYear ? String(review.mediaYear) : '');
    setDraftCoverUrl(review.mediaCoverUrl ?? null);
    setDraftCreator(null);
    setDraftSubtitle(REVIEW_CATEGORY_LABELS[review.category]);
    setDraftSynopsis(null);
    setDraftScore(Math.round(review.score));
    const alMatch = review.mediaKey.match(/^(manga|anime):al:(\d+)$/);
    const existingDims = alMatch
      ? alMatch[1] === 'manga'
        ? mangaRatings[alMatch[2]]
        : animeRatings[alMatch[2]]
      : null;
    const norm = resetDimensions(existingDims || null);
    setRatingMode(norm ? 'dimensions' : 'simple');
    setDraftRatingOnly(review.ratingOnly);
    setDraftTitle(review.title);
    setDraftBody(review.body);
    setDraftSpoilers(review.containsSpoilers);
    setFormError(null);
    setNewOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const titleTrim = draftMediaTitle.trim();
    if (!titleTrim) {
      setFormError('Busque e selecione uma obra da sua biblioteca ou do catálogo externo.');
      return;
    }
    if (!draftRatingOnly && !draftBody.trim()) {
      setFormError('Escreva sua crítica ou marque "Dar apenas nota".');
      return;
    }
    if (ratingMode === 'dimensions' && Object.keys(parsedDimensions).length === 0) {
      setFormError('Preencha ao menos uma das 9 dimensões ou mude para "Nota simples".');
      return;
    }
    const yearNum = Number(draftMediaYear);
    const mediaYear =
      draftMediaYear.trim() && Number.isInteger(yearNum) && yearNum >= 1888 && yearNum <= 2100
        ? yearNum
        : null;
    const mediaKey =
      editingReview?.mediaKey ||
      selectedItem?.mediaKey ||
      `${draftCategory}:manual:${slugifyKey(titleTrim) || 'obra'}${mediaYear ? `-${mediaYear}` : ''}`;

    setSaving(true);
    setFormError(null);
    try {
      const alMatch = mediaKey.match(/^(manga|anime):al:(\d+)$/);
      if (
        onSaveDimensions &&
        Object.keys(parsedDimensions).length > 0 &&
        (selectedItem?.anilistId && selectedItem.anilistMediaType
          ? true
          : Boolean(alMatch))
      ) {
        const targetType = selectedItem?.anilistMediaType || (alMatch![1] === 'manga' ? 'MANGA' : 'ANIME');
        const targetId = selectedItem?.anilistId || Number(alMatch![2]);
        if (targetId > 0) {
          await onSaveDimensions(targetType, targetId, parsedDimensions);
        }
      }

      const saved = await upsertReviewCloud({
        mediaKey,
        category: draftCategory,
        mediaTitle: titleTrim,
        mediaCoverUrl: draftCoverUrl ?? editingReview?.mediaCoverUrl ?? null,
        mediaYear,
        score: effectiveScore,
        title: draftRatingOnly ? '' : draftTitle.trim().slice(0, 140),
        body: draftRatingOnly ? '' : draftBody.trim().slice(0, 4000),
        ratingOnly: draftRatingOnly,
        containsSpoilers: draftRatingOnly ? false : draftSpoilers,
        source: editingReview?.source || 'atlas',
        sourceUrl: editingReview?.sourceUrl ?? null,
      });
      setReviews((prev) => [saved, ...prev.filter((item) => item.id !== saved.id)]);
      setCategory('all');
      setQuery('');
      setNewOpen(false);
      onNotify?.('Crítica salva e publicada com sucesso!', 'success');
      window.setTimeout(() => {
        reviewsFeedRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 120);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Não foi possível salvar a crítica.');
    } finally {
      setSaving(false);
    }
  };

  const band = getScoreBandMeta(effectiveScore);
  const showComposerForm = Boolean(editingReview || selectedItem || manualMode);

  const renderResultRow = (item: LocalReviewCatalogItem) => (
    <button
      key={item.mediaKey}
      type="button"
      onClick={() => handleSelectCatalogItem(item)}
      className="flex w-full items-center gap-3 rounded-xl border border-white/8 bg-[#0a0d12] p-2.5 text-left transition hover:border-emerald-400/40 hover:bg-[#0e141c]"
    >
      {item.coverUrl ? (
        <img
          src={item.coverUrl}
          alt={item.title}
          className="h-14 w-10 shrink-0 rounded-md border border-white/10 object-cover"
        />
      ) : (
        <div className="flex h-14 w-10 shrink-0 items-center justify-center rounded-md border border-white/10 bg-white/5 text-[10px] font-bold text-slate-400">
          {REVIEW_CATEGORY_LABELS[item.category].slice(0, 2).toUpperCase()}
        </div>
      )}
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="truncate text-sm font-semibold text-white">{item.title}</span>
          {item.inLibrary ? (
            <span className="shrink-0 rounded border border-emerald-400/35 bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
              Na biblioteca
            </span>
          ) : (
            <span className="shrink-0 rounded border border-sky-400/30 bg-sky-500/10 px-1.5 py-0.5 text-[10px] font-medium text-sky-300">
              Externo
            </span>
          )}
        </div>
        <div className="mt-0.5 truncate text-xs text-slate-400">
          {[
            REVIEW_CATEGORY_LABELS[item.category],
            item.year || null,
            item.subtitle || null,
            item.creator || null,
          ]
            .filter(Boolean)
            .join(' · ')}
        </div>
      </div>
      <span className="shrink-0 rounded-lg px-2.5 py-1 text-xs font-semibold text-emerald-400">
        Selecionar
      </span>
    </button>
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.18em] text-amber-300/90">
            <MessageSquareQuote className="h-4 w-4" />
            {readOnly && ownerDisplayName
              ? `Críticas de ${ownerDisplayName}`
              : 'Comunidade & Críticas'}
          </div>
          <h2 className="mt-1 text-2xl font-bold text-white">Críticas e notas</h2>
          <p className="mt-1 text-sm text-slate-400">
            {readOnly
              ? 'Análises e notas publicadas neste perfil, incluindo críticas migradas do Letterboxd.'
              : 'Veja as análises de outros usuários em animes, mangás, séries, filmes e quadrinhos, com comentários e menções @usuario.'}
          </p>
        </div>

        {!readOnly && currentUserId && (
          <button
            type="button"
            onClick={openNewModal}
            className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-semibold text-[#140e06] transition hover:bg-amber-400"
          >
            <Plus className="h-4 w-4" />
            Nova crítica
          </button>
        )}
      </div>

      {loadError && (
        <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
          {loadError}
        </div>
      )}

      <div className="flex flex-col gap-3 rounded-2xl border border-white/10 bg-[#0f131b] p-4">
        <div className="flex flex-wrap items-center gap-2">
          {CATEGORY_TABS.map((tab) => {
            const active = category === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setCategory(tab.id)}
                className={`rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                  active
                    ? 'border-amber-400/50 bg-amber-500/15 text-amber-200'
                    : 'border-white/10 bg-white/5 text-slate-300 hover:bg-white/10'
                }`}
              >
                {tab.label} ({counts[tab.id] || 0})
              </button>
            );
          })}
        </div>

        <div className="flex flex-col gap-2 sm:flex-row">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filtrar por obra, autor ou trecho da crítica..."
              className="w-full rounded-xl border border-white/10 bg-[#0a0d12] py-2 pl-9 pr-3 text-sm text-white outline-none placeholder:text-slate-500 focus:border-amber-400/50"
            />
          </div>
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as SortMode)}
            className="rounded-xl border border-white/10 bg-[#0a0d12] px-3 py-2 text-sm text-slate-200 outline-none focus:border-amber-400/50"
          >
            <option value="recent">Mais recentes</option>
            <option value="score_desc">Maior nota</option>
            <option value="score_asc">Menor nota</option>
            <option value="comments">Mais comentadas</option>
          </select>
        </div>
      </div>

      <div ref={reviewsFeedRef} className="scroll-mt-24">
        {loading ? (
          <div className="rounded-2xl border border-white/10 bg-[#0f131b] p-8 text-center text-sm text-slate-400">
            Carregando críticas...
          </div>
        ) : filtered.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-white/12 bg-[#0d1118] p-10 text-center">
            <p className="text-sm font-medium text-slate-200">
              Nenhuma crítica encontrada para os filtros atuais.
            </p>
            <p className="mt-1 text-xs text-slate-400">
              Você pode avaliar qualquer obra direto no dossiê, importar seu CSV do Letterboxd ou clicar em &ldquo;Nova crítica&rdquo;.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {visibleReviews.map((review) => {
              const matchedItem = matchReviewToCatalog(review);
              const fallbackKey = buildReviewCoverCacheKey(review);
              const lazyCover = fetchedCoverMap[fallbackKey] || null;
              const resolvedCover =
                (review.mediaCoverUrl && isSafeHttpUrl(review.mediaCoverUrl)
                  ? review.mediaCoverUrl
                  : null) ||
                (matchedItem?.coverUrl && isSafeHttpUrl(matchedItem.coverUrl)
                  ? matchedItem.coverUrl
                  : null) ||
                lazyCover;
              const enrichedReview =
                resolvedCover && resolvedCover !== review.mediaCoverUrl
                  ? { ...review, mediaCoverUrl: resolvedCover }
                  : review;
              return (
                <CommunityReviewCard
                  key={review.id}
                  review={enrichedReview}
                  currentUserId={currentUserId}
                  currentUserRole={currentUserRole}
                  members={members}
                  readOnly={readOnly}
                  showMediaHeader
                  onEdit={openEditModal}
                  onOpenMedia={
                    matchedItem && onOpenCatalogItem
                      ? () => onOpenCatalogItem(matchedItem)
                      : undefined
                  }
                  onUpdated={(updated) =>
                    setReviews((prev) => prev.map((r) => (r.id === updated.id ? updated : r)))
                  }
                  onDeleted={(reviewId) =>
                    setReviews((prev) => prev.filter((r) => r.id !== reviewId))
                  }
                  onNotify={onNotify}
                />
              );
            })}

            {filtered.length > visibleReviews.length && (
              <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setVisibleLimit((prev) => prev + REVIEWS_PAGE_SIZE)}
                  className="rounded-xl border border-white/12 bg-[#111824] px-5 py-2.5 text-xs font-semibold text-white transition hover:border-amber-400/50 hover:bg-[#161f2e]"
                >
                  Mostrar mais {Math.min(REVIEWS_PAGE_SIZE, filtered.length - visibleReviews.length)} críticas (
                  {filtered.length - visibleReviews.length} restantes)
                </button>
                <button
                  type="button"
                  onClick={() => setVisibleLimit(filtered.length)}
                  className="rounded-xl border border-white/10 bg-transparent px-4 py-2.5 text-xs font-medium text-slate-300 transition hover:border-white/25 hover:text-white"
                >
                  Mostrar todas ({filtered.length})
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {!readOnly && newOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="Nova crítica"
        >
          <form
            onSubmit={handleSave}
            className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-white/12 bg-[#0d1016] shadow-2xl"
          >
            <div className="flex items-start justify-between gap-4 border-b border-white/10 px-6 py-5">
              <div>
                <h3 className="text-xl font-bold text-white">
                  {editingReview ? 'Editar crítica' : 'Publicar nova crítica'}
                </h3>
                <p className="mt-0.5 text-xs text-slate-400">
                  {editingReview
                    ? 'Atualize sua nota (simples ou 9 dimensões) e sua análise.'
                    : 'Mostramos primeiro obras da sua biblioteca para vincular direto ao dossiê, com opção de buscar fora dela.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setNewOpen(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white"
                aria-label="Fechar"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
              {formError && (
                <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
                  {formError}
                </div>
              )}

              {!editingReview && (
                <div className="rounded-2xl border border-white/10 bg-[#11161f] p-4">
                  <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-emerald-400">
                      Buscar obra (biblioteca primeiro)
                    </span>
                    <span className="text-[11px] text-slate-400">
                      {localCatalog.length} obras na biblioteca
                    </span>
                  </div>

                  <div className="flex flex-col gap-2 sm:flex-row">
                    <select
                      value={searchCat}
                      onChange={(e) => {
                        setSearchCat(e.target.value as ReviewCategory | 'all');
                        setCatalogSearched(true);
                        setExternalSearched(false);
                        setExternalResults([]);
                      }}
                      className="rounded-xl border border-white/12 bg-[#0a0d12] px-3 py-2.5 text-sm text-white outline-none focus:border-emerald-400/60"
                    >
                      <option value="all">Todas categorias</option>
                      {(Object.keys(REVIEW_CATEGORY_LABELS) as ReviewCategory[]).map((cat) => (
                        <option key={cat} value={cat}>
                          {REVIEW_CATEGORY_LABELS[cat]}
                        </option>
                      ))}
                    </select>
                    <div className="relative flex-1">
                      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
                      <input
                        type="text"
                        value={catalogQuery}
                        onChange={(e) => {
                          setCatalogQuery(e.target.value);
                          setCatalogSearched(true);
                          setExternalSearched(false);
                          setExternalResults([]);
                        }}
                        placeholder="Ex: Haikyu, Berserk, Duna, Old Man Logan..."
                        className="w-full rounded-xl border border-white/12 bg-[#0a0d12] py-2.5 pl-9 pr-3 text-sm text-white outline-none placeholder:text-slate-500 focus:border-emerald-400/60"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => setCatalogSearched(true)}
                      className="rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-emerald-500"
                    >
                      Buscar
                    </button>
                  </div>

                  {catalogSearched && !selectedItem && (
                    <div className="mt-3 space-y-3">
                      <div className="max-h-64 space-y-1.5 overflow-y-auto pr-1">
                        {localSearchResults.length === 0 ? (
                          <div className="rounded-xl border border-dashed border-white/10 bg-[#0a0d12] px-4 py-4 text-center text-xs text-slate-400">
                            Nenhum resultado encontrado na sua biblioteca para &ldquo;{catalogQuery}&rdquo;.
                          </div>
                        ) : (
                          localSearchResults.map(renderResultRow)
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 border-t border-white/8 pt-3">
                        <button
                          type="button"
                          onClick={handleSearchExternal}
                          disabled={externalSearching || catalogQuery.trim().length < 2}
                          className="inline-flex items-center gap-2 rounded-xl border border-sky-400/30 bg-sky-500/10 px-3.5 py-2 text-xs font-semibold text-sky-200 transition hover:bg-sky-500/20 disabled:opacity-45"
                        >
                          {externalSearching ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Globe2 className="h-3.5 w-3.5" />
                          )}
                          Buscar fora da minha biblioteca
                          {searchCat !== 'all'
                            ? ` (${REVIEW_CATEGORY_LABELS[searchCat]})`
                            : ' (AniList / catálogo)'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setManualMode((v) => !v);
                            setSelectedItem(null);
                          }}
                          className="rounded-xl border border-white/10 bg-[#0a0d12] px-3 py-2 text-xs text-slate-300 transition hover:bg-white/5"
                        >
                          {manualMode ? 'Ocultar manual' : 'Preencher manualmente'}
                        </button>
                      </div>

                      {externalError && (
                        <div className="rounded-xl border border-amber-400/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-100">
                          {externalError}
                        </div>
                      )}

                      {externalSearched && !externalSearching && (
                        <div className="max-h-60 space-y-1.5 overflow-y-auto pr-1">
                          <div className="text-[11px] font-semibold uppercase tracking-wider text-sky-300/90">
                            Resultados fora da sua biblioteca ({externalResults.length})
                          </div>
                          {externalResults.length === 0 && !externalError ? (
                            <div className="rounded-xl border border-dashed border-white/10 bg-[#0a0d12] px-4 py-3 text-center text-xs text-slate-400">
                              Nenhum título adicional encontrado.
                            </div>
                          ) : (
                            externalResults.map(renderResultRow)
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {!catalogSearched && !selectedItem && (
                    <div className="mt-3">
                      <button
                        type="button"
                        onClick={() => {
                          setManualMode((v) => !v);
                          setSelectedItem(null);
                        }}
                        className="rounded-lg border border-white/10 bg-[#0a0d12] px-3 py-1.5 text-xs text-slate-300 transition hover:bg-white/5"
                      >
                        {manualMode ? 'Ocultar cadastro manual' : 'Não encontrou? Preencher obra manualmente'}
                      </button>
                    </div>
                  )}
                </div>
              )}

              {selectedItem && !editingReview && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-200">
                  <span className="inline-flex items-center gap-2 font-medium">
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                    {selectedItem.inLibrary ? 'Obra selecionada da biblioteca:' : 'Obra selecionada do catálogo externo:'}{' '}
                    <strong>{selectedItem.title}</strong>
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedItem(null);
                      setCatalogSearched(true);
                    }}
                    className="font-semibold text-emerald-300 underline hover:text-emerald-200"
                  >
                    Trocar obra
                  </button>
                </div>
              )}

              {showComposerForm && (
                <>
                  <div className="grid gap-4 rounded-xl border border-white/10 bg-[#12161f] p-4 sm:grid-cols-[1fr_132px]">
                    <div className="space-y-3">
                      <div>
                        <label className="mb-1 block text-xs font-medium text-slate-400">
                          Título da obra
                        </label>
                        <input
                          type="text"
                          value={draftMediaTitle}
                          onChange={(e) => setDraftMediaTitle(e.target.value)}
                          disabled={Boolean(editingReview || selectedItem)}
                          placeholder="Nome da obra"
                          className="w-full rounded-xl border border-white/12 bg-[#0a0d12] px-3.5 py-2 text-sm font-medium text-white outline-none placeholder:text-slate-500 focus:border-amber-400/50 disabled:opacity-80"
                        />
                      </div>
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div>
                          <label className="mb-1 block text-xs font-medium text-slate-400">
                            Categoria
                          </label>
                          <select
                            value={draftCategory}
                            onChange={(e) => setDraftCategory(e.target.value as ReviewCategory)}
                            disabled={Boolean(editingReview || selectedItem)}
                            className="w-full rounded-xl border border-white/12 bg-[#0a0d12] px-3 py-2 text-sm text-white outline-none disabled:opacity-80"
                          >
                            {(Object.keys(REVIEW_CATEGORY_LABELS) as ReviewCategory[]).map((cat) => (
                              <option key={cat} value={cat}>
                                {REVIEW_CATEGORY_LABELS[cat]}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="mb-1 block text-xs font-medium text-slate-400">
                            Ano de lançamento
                          </label>
                          <input
                            type="number"
                            value={draftMediaYear}
                            onChange={(e) => setDraftMediaYear(e.target.value)}
                            disabled={Boolean(selectedItem && selectedItem.year)}
                            placeholder="Ex: 2014"
                            className="w-full rounded-xl border border-white/12 bg-[#0a0d12] px-3 py-2 text-sm text-white outline-none disabled:opacity-80"
                          />
                        </div>
                      </div>
                      {(draftCreator || draftSubtitle) && (
                        <div className="text-xs text-slate-300">
                          {[draftCreator, draftSubtitle].filter(Boolean).join(' · ')}
                        </div>
                      )}
                      {draftSynopsis && (
                        <p className="line-clamp-3 text-xs leading-relaxed text-slate-400">
                          {draftSynopsis}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-col items-center">
                      <span className="mb-1.5 text-[11px] font-medium text-slate-400">
                        Prévia da capa
                      </span>
                      {draftCoverUrl && isSafeHttpUrl(draftCoverUrl) ? (
                        <img
                          src={draftCoverUrl}
                          alt={draftMediaTitle || 'Capa'}
                          className="aspect-[2/3] w-28 rounded-xl border border-white/10 object-cover shadow-lg"
                        />
                      ) : (
                        <div className="flex aspect-[2/3] w-28 items-center justify-center rounded-xl border border-dashed border-white/15 bg-[#0a0d12] text-center text-[11px] text-slate-500">
                          Sem capa
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="rounded-xl border border-white/10 bg-[#12161f] p-4">
                    <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                      <div className="inline-flex rounded-xl border border-white/10 bg-[#0a0d12] p-1">
                        <button
                          type="button"
                          onClick={() => setRatingMode('simple')}
                          className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                            ratingMode === 'simple'
                              ? 'bg-white/15 text-white'
                              : 'text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          <Sparkles className="h-3.5 w-3.5" />
                          Nota simples
                        </button>
                        <button
                          type="button"
                          onClick={() => setRatingMode('dimensions')}
                          className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                            ratingMode === 'dimensions'
                              ? 'bg-amber-500/20 text-amber-200'
                              : 'text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          <SlidersHorizontal className="h-3.5 w-3.5" />
                          9 dimensões
                        </button>
                      </div>

                      <div className="flex items-center gap-2">
                        <div className="text-right">
                          <div className="text-[11px] text-slate-400">Sua nota (0 a 100)</div>
                          <div className={`text-sm font-bold ${band.textClass}`}>{band.label}</div>
                        </div>
                        {ratingMode === 'simple' && (
                          <input
                            type="number"
                            min={0}
                            max={100}
                            value={draftScore}
                            onChange={(e) =>
                              setDraftScore(
                                Math.max(0, Math.min(100, Math.round(Number(e.target.value) || 0))),
                              )
                            }
                            className="h-11 w-16 rounded-xl border border-white/12 bg-[#0a0d12] text-center text-base font-bold text-white"
                          />
                        )}
                        <div
                          className={`flex h-11 w-11 items-center justify-center rounded-xl text-lg font-extrabold ${band.badgeBg} ${band.badgeText}`}
                        >
                          {effectiveScore}
                        </div>
                      </div>
                    </div>

                    {ratingMode === 'simple' ? (
                      <div>
                        <ScoreRangeSlider score={draftScore} onChange={setDraftScore} />
                        <div className="mt-2 flex justify-between text-[11px] text-slate-400">
                          <span>0 · Rejeição</span>
                          <span>50 · Misto</span>
                          <span>75 · Favorável</span>
                          <span>100 · Obra-prima</span>
                        </div>
                      </div>
                    ) : (
                      <NineDimensionsGrid
                        values={dimensionInputs}
                        onChange={(dim, val) =>
                          setDimensionInputs((prev) => ({ ...prev, [dim]: val }))
                        }
                      />
                    )}
                  </div>

                  <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-white/10 bg-[#12161f] px-4 py-3 text-sm text-white">
                    <input
                      type="checkbox"
                      checked={draftRatingOnly}
                      onChange={(e) => setDraftRatingOnly(e.target.checked)}
                      className="h-4 w-4 accent-emerald-500"
                    />
                    Dar apenas nota (sem texto de crítica)
                  </label>

                  {!draftRatingOnly && (
                    <>
                      <input
                        type="text"
                        maxLength={140}
                        value={draftTitle}
                        onChange={(e) => setDraftTitle(e.target.value)}
                        placeholder="Título da crítica (opcional)"
                        className="w-full rounded-xl border border-white/12 bg-[#0a0d12] px-3.5 py-2.5 text-sm text-white outline-none placeholder:text-slate-500 focus:border-amber-400/50"
                      />
                      <textarea
                        rows={5}
                        maxLength={4000}
                        value={draftBody}
                        onChange={(e) => setDraftBody(e.target.value)}
                        placeholder="Escreva sua análise completa..."
                        className="w-full rounded-xl border border-white/12 bg-[#0a0d12] px-3.5 py-3 text-sm text-white outline-none placeholder:text-slate-500 focus:border-amber-400/50"
                      />
                      <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-white/10 bg-[#12161f] px-4 py-3 text-sm text-white">
                        <input
                          type="checkbox"
                          checked={draftSpoilers}
                          onChange={(e) => setDraftSpoilers(e.target.checked)}
                          className="h-4 w-4 accent-amber-500"
                        />
                        <span className="inline-flex items-center gap-1.5">
                          <EyeOff className="h-4 w-4 text-amber-400" />
                          Esta crítica contém spoilers
                        </span>
                      </label>
                    </>
                  )}
                </>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-white/10 bg-[#0b0e14] px-6 py-4">
              <button
                type="button"
                onClick={() => setNewOpen(false)}
                className="rounded-xl border border-white/12 bg-white/5 px-4 py-2 text-sm text-slate-200 hover:bg-white/10"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={saving || !showComposerForm}
                className="rounded-xl bg-white px-5 py-2 text-sm font-semibold text-[#0d1016] hover:bg-slate-200 disabled:opacity-40"
              >
                {saving ? 'Salvando...' : editingReview ? 'Salvar alterações' : 'Publicar'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
