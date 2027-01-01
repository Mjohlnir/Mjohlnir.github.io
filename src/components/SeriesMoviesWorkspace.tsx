import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Building2,
  ChevronDown,
  ChevronUp,
  Clapperboard,
  Columns3,
  ExternalLink,
  LayoutGrid,
  List,
  Rows3,
  SlidersHorizontal,
  Tv,
} from 'lucide-react';
import { BannerHeader, type BannerOption } from '@/src/components/BannerHeader';
import { MediaImage } from '@/src/components/MediaImage';
import {
  consumePendingScrollRestore,
  readWorkspaceViewState,
  saveWorkspaceViewState,
  scheduleWindowScrollRestore,
} from '@/src/lib/viewState';
import { ProgressBar } from '@/src/components/ProgressBar';
import { loadSavedJellyfinSession } from '@/src/lib/jellyfin';
import { loadSavedPlexSession } from '@/src/lib/plex';
import {
  ANIME_STATUS_LABELS,
  aggregateWatchGroupMeta,
  applyActivityDateOverride,
  buildActivityDateOverrideKeyForGroup,
  buildAmbiguousWatchGroupTitleKeys,
  buildWatchGroupExternalLinks,
  collectStudioFilterOptions,
  compareByActivityTimestampDesc,
  compareWatchEventsByDayAndEpisode,
  computeWatchStatus,
  detectBulkWatchedStreamingBatches,
  extractAniListStudioNames,
  formatIsoDate,
  formatWatchEpisodeLabel,
  formatWatchProviderLabel,
  getEffectiveActivityTimestamp,
  getGroupLatestThumbnail,
  getWatchGroupSortDate,
  getWatchGroupSortTimestamp,
  isNonWorkNoiseTitle,
  isSafeHttpUrl,
  isUnidentifiedWatchTitle,
  matchesStudioFilter,
  normalizeStudioList,
  resolveCoverUrl,
  resolveEffectiveAniListStatus,
  resolveMediaTitle,
  resolvePrimaryStreamingProvider,
  resolveWatchGroupTitle,
  translateGenre,
  type StudioDossierTarget,
} from '@/src/lib/mediaHelpers';
import {
  collator,
  computeAnimeWatchProgress,
  countUniqueCompletedEpisodes,
  matchesSearch,
} from '@/src/lib/progress';
import { doesReviewMatchMedia } from '@/src/lib/reviews';
import {
  compareBayesianDesc,
  compareOptionalNumberDesc,
  computeBayesianPriorMean,
  computeWeightedRating,
  normalizeSortKey,
  SORT_OPTION_LABELS,
  type CanonicalSortKey,
} from '@/src/lib/sortHelpers';
import {
  buildCandidateSummary,
  buildTmdbCoverCacheItem,
  fetchTmdbDossierCloud,
  hasTmdbSeriesEpisodeMeta,
  readCachedTmdbDossier,
  resolveEffectiveSeriesMetadata,
  resolvePreferredTmdbTitle,
  searchTmdbBestMatchWithFallback,
  TMDB_MATCHER_VERSION,
} from '@/src/lib/tmdb';
import {
  appendTmdbLog,
  formatTmdbDiagnosticLine,
  recordTmdbGroupOutcome,
  setTmdbWorkerProgress,
  setTmdbWorkerStatus,
} from '@/src/lib/tmdbLog';
import type {
  ActivityDateOverridesMap,
  AnimeSeriesGroup,
  AnimeSeriesMetadata,
  AtlasReview,
  BannerPreference,
  LayoutMode,
  LibraryEntry,
  TmdbCoverCacheItem,
  WatchEvent,
} from '@/src/types/atlas';

interface SeriesMoviesWorkspaceProps {
  mode: 'series' | 'movie';
  groups: AnimeSeriesGroup[];
  animeMovieEntries?: LibraryEntry[];
  aliases?: Record<string, string>;
  onOpenAnimeAniList?: (anilistId: number) => void;
  animeMetadata: Record<string, AnimeSeriesMetadata>;
  tmdbCoverCache?: Record<string, TmdbCoverCacheItem>;
  activityDateOverrides?: ActivityDateOverridesMap;
  userReviews?: AtlasReview[];
  onUpdateTmdbCoverCache?: (patch: Record<string, TmdbCoverCacheItem>) => void;
  bannerPref: BannerPreference;
  onSaveBanner: (pref: BannerPreference) => Promise<void>;
  onUploadBanner: (file: File) => Promise<void>;
  onOpenGroup: (seriesId: string) => void;
  onOpenStudio?: (studio: StudioDossierTarget) => void;
  readOnly?: boolean;
  viewStateScope?: string;
}

function formatDurationMinutes(totalMs: number): string {
  const totalMin = Math.round(totalMs / 60000);
  if (!Number.isFinite(totalMin) || totalMin <= 0) return '';
  const hours = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  if (hours === 0) return `${mins} min`;
  return mins > 0 ? `${hours}h ${String(mins).padStart(2, '0')}min` : `${hours}h`;
}

export const SeriesMoviesWorkspace = memo(function SeriesMoviesWorkspace({
  mode,
  groups,
  animeMovieEntries = [],
  aliases = {},
  onOpenAnimeAniList,
  animeMetadata,
  tmdbCoverCache,
  activityDateOverrides = {},
  userReviews = [],
  onUpdateTmdbCoverCache,
  bannerPref,
  onSaveBanner,
  onUploadBanner,
  onOpenGroup,
  onOpenStudio,
  readOnly = false,
  viewStateScope,
}: SeriesMoviesWorkspaceProps) {
  const isSeries = mode === 'series';
  const viewStateSection = isSeries ? 'series' : 'filmes';
  const storageKey = isSeries ? 'atlas-series-layout' : 'atlas-filmes-layout';
  const initialViewState = useMemo(
    () => readWorkspaceViewState(viewStateScope, viewStateSection),
    [viewStateScope, viewStateSection],
  );
  const initialFilters = initialViewState?.filters ?? {};

  const attemptedTmdbRef = useRef<Set<string>>(new Set());
  const attemptedManualIdRef = useRef<Map<string, number>>(new Map());
  const transientRetriesRef = useRef<Map<string, number>>(new Map());
  const tmdbUnavailableRef = useRef(false);
  const workerOwnerRef = useRef(`workspace-${mode}`);
  const onUpdateTmdbRef = useRef(onUpdateTmdbCoverCache);
  onUpdateTmdbRef.current = onUpdateTmdbCoverCache;

  const [layout, setLayout] = useState<LayoutMode>(() => {
    if (readOnly) return 'large';
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved === 'compact' || saved === 'medium' || saved === 'large' || saved === 'list') {
        return saved;
      }
    } catch {
      // ignore
    }
    return 'large';
  });

  const [statusFilter, setStatusFilter] = useState(() =>
    typeof initialFilters.statusFilter === 'string' ? initialFilters.statusFilter : 'all',
  );
  const [query, setQuery] = useState(() =>
    typeof initialFilters.query === 'string' ? initialFilters.query : '',
  );
  const [genreFilter, setGenreFilter] = useState(() =>
    typeof initialFilters.genreFilter === 'string' ? initialFilters.genreFilter : '',
  );
  const [studioFilter, setStudioFilter] = useState(() =>
    typeof initialFilters.studioFilter === 'string' ? initialFilters.studioFilter : '',
  );
  const [yearFilter, setYearFilter] = useState(() =>
    typeof initialFilters.yearFilter === 'string' ? initialFilters.yearFilter : 'all',
  );
  const [libraryFilter, setLibraryFilter] = useState(() =>
    typeof initialFilters.libraryFilter === 'string' ? initialFilters.libraryFilter : '',
  );
  const [platformFilter, setPlatformFilter] = useState(() =>
    typeof initialFilters.platformFilter === 'string' ? initialFilters.platformFilter : 'all',
  );
  const [sort, setSort] = useState<CanonicalSortKey>(() =>
    normalizeSortKey(initialFilters.sort, 'recent'),
  );
  const [showMoreFilters, setShowMoreFilters] = useState(() =>
    Boolean(initialViewState?.showMoreFilters),
  );
  const [visibleLimit, setVisibleLimit] = useState(() =>
    typeof initialViewState?.visibleLimit === 'number' && initialViewState.visibleLimit >= 48
      ? initialViewState.visibleLimit
      : 48,
  );
  const [tmdbTick, setTmdbTick] = useState(0);
  const [expandedSeries, setExpandedSeries] = useState<string | null>(() =>
    typeof initialViewState?.expandedSeries === 'string' ? initialViewState.expandedSeries : null,
  );
  const jellyfinServerUrl = useMemo(
    () => (readOnly ? null : loadSavedJellyfinSession()?.serverUrl || null),
    [readOnly],
  );
  const plexServerUrl = useMemo(
    () => (readOnly ? null : loadSavedPlexSession()?.serverUrl || null),
    [readOnly],
  );

  useEffect(() => {
    if (readOnly) return;
    try {
      localStorage.setItem(storageKey, layout);
    } catch {
      // ignore
    }
  }, [readOnly, layout, storageKey]);

  const prevModeRef = useRef(mode);
  useEffect(() => {
    if (prevModeRef.current === mode) return;
    prevModeRef.current = mode;
    const saved = readWorkspaceViewState(viewStateScope, mode === 'series' ? 'series' : 'filmes');
    const savedFilters = saved?.filters ?? {};
    setStatusFilter(typeof savedFilters.statusFilter === 'string' ? savedFilters.statusFilter : 'all');
    setQuery(typeof savedFilters.query === 'string' ? savedFilters.query : '');
    setGenreFilter(typeof savedFilters.genreFilter === 'string' ? savedFilters.genreFilter : '');
    setStudioFilter(typeof savedFilters.studioFilter === 'string' ? savedFilters.studioFilter : '');
    setYearFilter(typeof savedFilters.yearFilter === 'string' ? savedFilters.yearFilter : 'all');
    setLibraryFilter(typeof savedFilters.libraryFilter === 'string' ? savedFilters.libraryFilter : '');
    setPlatformFilter(typeof savedFilters.platformFilter === 'string' ? savedFilters.platformFilter : 'all');
    setSort(normalizeSortKey(savedFilters.sort, 'recent'));
    setShowMoreFilters(Boolean(saved?.showMoreFilters));
    setVisibleLimit(typeof saved?.visibleLimit === 'number' && saved.visibleLimit >= 48 ? saved.visibleLimit : 48);
    setExpandedSeries(typeof saved?.expandedSeries === 'string' ? saved.expandedSeries : null);
  }, [mode, viewStateScope]);

  const viewStateRef = useRef({
    filters: {} as Record<string, string | boolean>,
    visibleLimit,
    expandedSeries,
    showMoreFilters,
  });
  viewStateRef.current = {
    filters: {
      statusFilter,
      query,
      genreFilter,
      studioFilter,
      yearFilter,
      libraryFilter,
      platformFilter,
      sort,
    },
    visibleLimit,
    expandedSeries,
    showMoreFilters,
  };

  useEffect(() => {
    if (!viewStateScope) return;
    saveWorkspaceViewState(viewStateScope, viewStateSection, {
      filters: viewStateRef.current.filters,
      visibleLimit,
      expandedSeries,
      showMoreFilters,
    });
  }, [
    viewStateScope,
    viewStateSection,
    statusFilter,
    query,
    genreFilter,
    studioFilter,
    yearFilter,
    libraryFilter,
    platformFilter,
    sort,
    visibleLimit,
    expandedSeries,
    showMoreFilters,
  ]);

  useLayoutEffect(() => {
    const pendingY = consumePendingScrollRestore(viewStateScope, viewStateSection);
    if (pendingY !== null) {
      return scheduleWindowScrollRestore(pendingY);
    }
    return undefined;
  }, [viewStateScope, viewStateSection]);

  const ambiguousTitleKeys = useMemo(
    () => buildAmbiguousWatchGroupTitleKeys(groups, animeMetadata, tmdbCoverCache),
    [groups, animeMetadata, tmdbCoverCache],
  );

  const bulkBatchByGroupId = useMemo(
    () => detectBulkWatchedStreamingBatches(groups, { minBatchSize: 3 }).byGroupId,
    [groups],
  );

  const enriched = useMemo(() => {
    return groups.map((g) => {
      const baseMeta = aggregateWatchGroupMeta(g);
      const savedMeta = animeMetadata[g.id];
      const tmdbCached = tmdbCoverCache?.[g.id];
      const hasTmdbMatch = Boolean(tmdbCached && !tmdbCached.unmatched);

      const tmdbId = savedMeta?.tmdbId ?? (hasTmdbMatch ? tmdbCached?.id : undefined);
      const tmdbMediaTypeForLocal = isSeries
        ? 'tv'
        : savedMeta?.tmdbMediaType === 'tv' || tmdbCached?.mediaType === 'tv'
          ? 'tv'
          : 'movie';
      const localDossier =
        !readOnly &&
        tmdbId &&
        ((isSeries && !hasTmdbSeriesEpisodeMeta(tmdbCached)) ||
          !isSafeHttpUrl(tmdbCached?.url) ||
          typeof tmdbCached?.voteCount !== 'number')
          ? readCachedTmdbDossier(tmdbMediaTypeForLocal, tmdbId)
          : null;
      const meta = hasTmdbMatch
        ? {
            ...baseMeta,
            genres: tmdbCached?.genres?.length ? tmdbCached.genres : baseMeta.genres,
            overview: localDossier?.overview || tmdbCached?.overview || baseMeta.overview,
            year: tmdbCached?.year ?? baseMeta.year,
            communityRating: baseMeta.communityRating ?? tmdbCached?.voteAverage ?? null,
          }
        : baseMeta;
      const voteCount =
        typeof localDossier?.voteCount === 'number' && Number.isFinite(localDossier.voteCount)
          ? localDossier.voteCount
          : typeof tmdbCached?.voteCount === 'number' && Number.isFinite(tmdbCached.voteCount)
            ? tmdbCached.voteCount
            : null;

      const seasons = [
        ...new Set(
          g.rows
            .map((r) => (r.season != null && Number.isFinite(Number(r.season)) ? Number(r.season) : null))
            .filter((s): s is number => s !== null && s >= 0),
        ),
      ].sort((a, b) => a - b);

      const latest = g.rows.length
        ? g.rows.slice().sort(compareWatchEventsByDayAndEpisode)[0] ?? null
        : null;

      const effectiveSeriesMeta = isSeries
        ? resolveEffectiveSeriesMetadata(g.rows, savedMeta, localDossier, tmdbCached)
        : savedMeta;

      const resolvedTitleForProgress =
        savedMeta?.customTitle?.trim() ||
        (hasTmdbMatch ? resolvePreferredTmdbTitle(tmdbCached) : '') ||
        g.title;
      const model = isSeries
        ? computeAnimeWatchProgress(g.rows, effectiveSeriesMeta, {
            groupTitle: resolvedTitleForProgress,
          })
        : null;
      const hasIncompleteRow = g.rows.some((r) => r.completed !== true);
      const isMarkedComplete = savedMeta?.userStatus === 'COMPLETED' || model?.complete === true;
      const coverUrl =
        (hasTmdbMatch && isSafeHttpUrl(tmdbCached?.url) ? tmdbCached!.url! : '') ||
        (localDossier?.posterUrl && isSafeHttpUrl(localDossier.posterUrl) ? localDossier.posterUrl : '') ||
        getGroupLatestThumbnail(g.rows);

      const hasValidTmdbPoster = Boolean(
        hasTmdbMatch &&
          (isSafeHttpUrl(tmdbCached?.url) || isSafeHttpUrl(localDossier?.posterUrl)),
      );
      const isUserLinkedTmdb = Boolean(savedMeta?.tmdbId && tmdbCached?.id === savedMeta.tmdbId);
      const preferredTmdbTitle =
        hasValidTmdbPoster || (hasTmdbMatch && (isUserLinkedTmdb || Boolean(tmdbCached?.title)))
          ? resolvePreferredTmdbTitle({
              title: localDossier?.title || tmdbCached?.title,
              ptTitle: tmdbCached?.ptTitle,
              originalTitle: localDossier?.originalTitle || tmdbCached?.originalTitle,
              englishTitle: localDossier?.englishTitle || tmdbCached?.englishTitle,
              originalLanguage: localDossier?.originalLanguage || tmdbCached?.originalLanguage,
              originCountries: localDossier?.originCountries || tmdbCached?.originCountries,
            })
          : '';

      const baseDisplayTitle = resolveWatchGroupTitle(
        g,
        savedMeta,
        null,
        preferredTmdbTitle || meta.year != null
          ? {
              url: null,
              title: preferredTmdbTitle || g.title,
              seasonYear: meta.year ?? undefined,
            }
          : null,
        {},
        ambiguousTitleKeys,
      );
      const tmdbHasOfficialYear =
        !savedMeta?.customTitle?.trim() &&
        Boolean(preferredTmdbTitle) &&
        /\b(?:19\d{2}|20\d{2})\b/.test(preferredTmdbTitle) &&
        !/\b(?:19\d{2}|20\d{2})\b/.test(baseDisplayTitle);
      const displayTitle = tmdbHasOfficialYear ? preferredTmdbTitle : baseDisplayTitle;
      const baseActivityTs = getWatchGroupSortTimestamp(g);
      const baseActivityDate = getWatchGroupSortDate(g);
      const override = activityDateOverrides[buildActivityDateOverrideKeyForGroup(g.id)];
      const applied = applyActivityDateOverride({
        baseTs: baseActivityTs,
        baseDate: baseActivityDate,
        override,
      });
      const isDemotedBulk =
        !applied.isOverridden && Boolean(bulkBatchByGroupId[g.id]?.isLatestActivityBulk);

      const reviewCategory = isSeries ? 'series' : 'movie';
      const personalScore = (() => {
        if (!userReviews.length) return null;
        const tmdbKey = tmdbId ? `${reviewCategory}:tmdb:${tmdbId}` : null;
        const watchKey = `${reviewCategory}:watch:${g.id}`;
        const matched = userReviews.filter(
          (rev) =>
            (rev.category === reviewCategory &&
              ((tmdbKey && rev.mediaKey === tmdbKey) || rev.mediaKey === watchKey)) ||
            doesReviewMatchMedia(rev, {
              category: reviewCategory,
              mediaKey: tmdbKey || watchKey,
              title: displayTitle,
              altTitles: [g.title, preferredTmdbTitle],
              year: meta.year ?? null,
            }),
        );
        if (!matched.length) return null;
        const scores = matched
          .map((r) => Number(r.score))
          .filter((s) => Number.isFinite(s) && s > 0);
        return scores.length ? Math.max(...scores) : null;
      })();
      const cachedPopularity = (() => {
        const raw = (tmdbCached as (TmdbCoverCacheItem & { popularity?: number | null }) | undefined)
          ?.popularity;
        return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? raw : null;
      })();
      const uniqueEpisodeCount = isSeries
        ? countUniqueCompletedEpisodes(g.rows, {
            excludeMoviesAndSpecials: true,
            groupTitle: displayTitle,
          }).count ||
          g.uniqueEpisodeCount ||
          g.rows.length
        : g.rows.length;

      const studioNames = normalizeStudioList(
        [...(tmdbCached?.networks || []), ...(tmdbCached?.studios || [])],
        10,
      );

      return {
        group: g,
        displayTitle,
        meta,
        savedMeta,
        seasons,
        latest,
        model,
        hasIncompleteRow,
        isMarkedComplete,
        coverUrl,
        effectiveActivityTs: applied.ts,
        effectiveActivityDate: applied.date,
        isDemotedBulk,
        tmdbCached,
        personalScore,
        popularity: cachedPopularity,
        voteCount,
        uniqueEpisodeCount,
        studioNames,
      };
    });
  }, [groups, animeMetadata, tmdbCoverCache, isSeries, ambiguousTitleKeys, activityDateOverrides, bulkBatchByGroupId, readOnly, userReviews]);

  const bayesianStats = useMemo(() => {
    const priorMean = computeBayesianPriorMean(enriched.map((x) => x.meta.communityRating));
    const hasAnyVotes = enriched.some(
      (x) => typeof x.voteCount === 'number' && Number.isFinite(x.voteCount) && x.voteCount > 0,
    );
    const minVotes = isSeries ? 500 : 1000;
    const scoreByGroupId = new Map<string, number | null>();
    for (const x of enriched) {
      scoreByGroupId.set(
        x.group.id,
        computeWeightedRating(x.meta.communityRating, x.voteCount, priorMean, minVotes, hasAnyVotes),
      );
    }
    return { priorMean, hasAnyVotes, minVotes, scoreByGroupId };
  }, [enriched, isSeries]);

  const availablePlatforms = useMemo(() => {
    const counts = new Map<string, number>();
    for (const g of groups) {
      const seen = new Set<string>();
      for (const r of g.rows) {
        const key = (r.provider || 'jellyfin').trim().toLowerCase();
        if (!key || seen.has(key)) continue;
        seen.add(key);
        counts.set(key, (counts.get(key) || 0) + 1);
      }
    }
    const order = ['netflix', 'primevideo', 'disneyplus', 'max', 'jellyfin', 'plex', 'crunchyroll'];
    return [...counts.entries()]
      .sort((a, b) => {
        const ia = order.indexOf(a[0]);
        const ib = order.indexOf(b[0]);
        if (ia !== -1 || ib !== -1) return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
        return b[1] - a[1] || collator.compare(a[0], b[0]);
      })
      .map(([key, count]) => ({
        key,
        label: formatWatchProviderLabel(key),
        count,
      }));
  }, [groups]);

  const filterOptions = useMemo(() => {
    const genres = [...new Set(enriched.flatMap((x) => x.meta.genres))].sort((a, b) =>
      collator.compare(translateGenre(a), translateGenre(b)),
    );
    const libraries = [
      ...new Set(enriched.map((x) => x.meta.libraryName).filter((x): x is string => Boolean(x))),
    ].sort((a, b) => collator.compare(a, b));
    const years = [
      ...new Set(
        enriched.flatMap((x) => [
          ...(x.meta.year ? [String(x.meta.year)] : []),
          ...[...x.group.years],
        ]),
      ),
    ]
      .filter((y) => /^\d{4}$/.test(y))
      .sort((a, b) => b.localeCompare(a));
    const studios = collectStudioFilterOptions([
      ...enriched.map((x) => x.studioNames),
      ...(!isSeries ? animeMovieEntries.map((e) => extractAniListStudioNames(e.media, 6)) : []),
    ]);
    return { genres, libraries, years, studios };
  }, [enriched, isSeries, animeMovieEntries]);

  const statusTabs = useMemo(() => {
    if (isSeries) {
      const completeCount = enriched.filter((x) => x.isMarkedComplete || !x.hasIncompleteRow).length;
      const activeCount = enriched.filter((x) => !x.isMarkedComplete).length;
      const multiSeasonCount = enriched.filter((x) => x.seasons.length > 1).length;
      return [
        { value: 'all', label: `Todas (${enriched.length})` },
        { value: 'complete', label: `Concluídas (${completeCount})` },
        { value: 'active', label: `Em andamento (${activeCount})` },
        ...(multiSeasonCount > 0
          ? [{ value: 'multiseason', label: `Várias temporadas (${multiSeasonCount})` }]
          : []),
      ];
    }
    const watchedCount = enriched.filter((x) => x.group.completeCount > 0).length;
    const partialCount = enriched.filter((x) => x.group.completeCount === 0).length;
    return [
      { value: 'all', label: `Todos (${enriched.length})` },
      { value: 'watched', label: `Assistidos (${watchedCount})` },
      ...(partialCount > 0 ? [{ value: 'partial', label: `Em aberto (${partialCount})` }] : []),
    ];
  }, [enriched, isSeries]);

  const filtered = useMemo(() => {
    return enriched
      .filter((item) => {
        const { group: g, meta, seasons, hasIncompleteRow, isMarkedComplete } = item;

        const statusOk =
          statusFilter === 'all' ||
          (isSeries
            ? (statusFilter === 'complete' && (isMarkedComplete || !hasIncompleteRow)) ||
              (statusFilter === 'active' && !isMarkedComplete) ||
              (statusFilter === 'multiseason' && seasons.length > 1)
            : (statusFilter === 'watched' && g.completeCount > 0) ||
              (statusFilter === 'partial' && g.completeCount === 0));

        const genreOk = !genreFilter || meta.genres.includes(genreFilter);
        const studioOk = !studioFilter || matchesStudioFilter(studioFilter, item.studioNames);
        const libraryOk = !libraryFilter || meta.libraryName === libraryFilter;
        const platformOk =
          platformFilter === 'all' ||
          g.rows.some((r) => (r.provider || 'jellyfin').trim().toLowerCase() === platformFilter);
        const yearOk =
          yearFilter === 'all' || String(meta.year || '') === yearFilter || g.years.has(yearFilter);

        const tc = item.tmdbCached;
        const haystack = [
          item.displayTitle,
          g.title,
          item.savedMeta?.customTitle,
          tc?.title,
          tc?.ptTitle,
          tc?.originalTitle,
          tc?.englishTitle,
          tc?.collectionName,
          meta.overview,
          meta.libraryName,
          ...item.studioNames,
          ...meta.genres,
          ...meta.genres.map(translateGenre),
          meta.year ? String(meta.year) : '',
          ...g.rows.slice(0, 12).map((r) => r.title),
        ];

        return statusOk && genreOk && studioOk && libraryOk && platformOk && yearOk && matchesSearch(query, haystack);
      })
      .sort((a, b) => {
        const tierOf = (x: { effectiveActivityTs: number; isDemotedBulk: boolean }) =>
          x.effectiveActivityTs > 0 ? (x.isDemotedBulk ? 1 : 2) : 0;
        const compareRecent = (
          x: { effectiveActivityTs: number; isDemotedBulk: boolean; group: AnimeSeriesGroup },
          y: { effectiveActivityTs: number; isDemotedBulk: boolean; group: AnimeSeriesGroup },
        ) =>
          tierOf(y) - tierOf(x) ||
          compareByActivityTimestampDesc(
            x.effectiveActivityTs,
            y.effectiveActivityTs,
            x.group.id,
            y.group.id,
          );
        if (sort === 'personal') {
          return compareOptionalNumberDesc(
            a.personalScore,
            b.personalScore,
            a.displayTitle,
            b.displayTitle,
          );
        }
        if (sort === 'public') {
          return compareBayesianDesc(
            bayesianStats.scoreByGroupId.get(a.group.id) ?? null,
            a.voteCount,
            bayesianStats.scoreByGroupId.get(b.group.id) ?? null,
            b.voteCount,
            a.displayTitle,
            b.displayTitle,
            bayesianStats.minVotes,
          );
        }
        if (sort === 'popular') {
          return compareOptionalNumberDesc(
            a.popularity,
            b.popularity,
            a.displayTitle,
            b.displayTitle,
          );
        }
        if (sort === 'count') {
          return isSeries
            ? compareOptionalNumberDesc(
                a.uniqueEpisodeCount,
                b.uniqueEpisodeCount,
                a.displayTitle,
                b.displayTitle,
              )
            : compareOptionalNumberDesc(
                a.meta.totalDurationMs,
                b.meta.totalDurationMs,
                a.displayTitle,
                b.displayTitle,
              );
        }
        if (sort === 'year') {
          return compareOptionalNumberDesc(
            a.meta.year,
            b.meta.year,
            a.displayTitle,
            b.displayTitle,
          );
        }
        if (sort === 'alpha') {
          return collator.compare(a.displayTitle, b.displayTitle);
        }
        return compareRecent(a, b);
      });
  }, [enriched, statusFilter, isSeries, genreFilter, studioFilter, libraryFilter, platformFilter, yearFilter, query, sort]);

  const enrichmentStateRef = useRef({
    isSeries,
    groups,
    filtered,
    visibleLimit,
    animeMetadata,
    tmdbCoverCache,
  });
  enrichmentStateRef.current = {
    isSeries,
    groups,
    filtered,
    visibleLimit,
    animeMetadata,
    tmdbCoverCache,
  };
  const mountedRef = useRef(true);
  const workerActiveRef = useRef(false);
  const rerunRequestedRef = useRef(false);
  const matcherAttemptKeyRef = useRef<number>(TMDB_MATCHER_VERSION);
  if (matcherAttemptKeyRef.current !== TMDB_MATCHER_VERSION) {
    matcherAttemptKeyRef.current = TMDB_MATCHER_VERSION;
    attemptedTmdbRef.current.clear();
  }

  useEffect(() => {
    mountedRef.current = true;
    const owner = workerOwnerRef.current;
    return () => {
      mountedRef.current = false;
      if (workerActiveRef.current && !tmdbUnavailableRef.current) {
        setTmdbWorkerStatus('idle', owner);
      }
    };
  }, []);

  // Deadlock-free continuous background TMDB enrichment worker:
  // If dependencies change while a batch is in flight (StrictMode double-mount,
  // clicking "Mostrar mais 48", or an item moving to Animes/Séries), it sets
  // rerunRequestedRef = true instead of cancelling and deadlocking the worker.
  useEffect(() => {
    if (readOnly || !onUpdateTmdbRef.current) {
      if (!readOnly) appendTmdbLog('worker não iniciado: callback onUpdateTmdbCoverCache ausente');
      return;
    }
    if (tmdbUnavailableRef.current) {
      setTmdbWorkerStatus('unavailable');
      return;
    }
    if (workerActiveRef.current) {
      rerunRequestedRef.current = true;
      return;
    }

    const owner = workerOwnerRef.current;
    const runLoop = async () => {
      workerActiveRef.current = true;
      if (mountedRef.current) setTmdbWorkerStatus('running', owner);
      try {
        while (mountedRef.current && !tmdbUnavailableRef.current) {
          rerunRequestedRef.current = false;
          const snap = enrichmentStateRef.current;
          const targetMediaType = snap.isSeries ? 'tv' : 'movie';

          const visibleRank = new Map<string, number>();
          snap.filtered.slice(0, snap.visibleLimit).forEach((item, idx) => {
            visibleRank.set(item.group.id, idx);
          });

          const scoredCandidates: Array<{
            group: AnimeSeriesGroup;
            tier: number;
            visRank: number;
            activityTs: number;
            reason: string;
          }> = [];
          let skippedUnmatched = 0;
          let skippedAttempted = 0;
          let skippedComplete = 0;

          for (const g of snap.groups) {
            const savedMeta = snap.animeMetadata[g.id];
            const cached = snap.tmdbCoverCache?.[g.id];
            const manualTmdbId = savedMeta?.tmdbId;
            const hasPoster = Boolean(
              (cached && !cached.unmatched && isSafeHttpUrl(cached.url)) || getGroupLatestThumbnail(g.rows),
            );
            const cachedVer = cached?.matcherVersion ?? 1;
            const titleUnchanged = Boolean(
              !cached?.lastQueryRaw ||
                cached.lastQueryRaw.trim().toLowerCase() === g.title.trim().toLowerCase(),
            );
            const alreadyConfirmedNoPoster = Boolean(
              cached &&
                cachedVer >= TMDB_MATCHER_VERSION &&
                cached.id &&
                !cached.url &&
                titleUnchanged &&
                (!manualTmdbId || cached.id === manualTmdbId),
            );
            const manualAlreadyTried = Boolean(
              manualTmdbId && attemptedManualIdRef.current.get(g.id) === manualTmdbId,
            );
            const manualMismatch = Boolean(
              manualTmdbId &&
                !manualAlreadyTried &&
                !alreadyConfirmedNoPoster &&
                (!hasPoster || cached?.id !== manualTmdbId),
            );
            if (!manualMismatch && attemptedTmdbRef.current.has(g.id)) {
              skippedAttempted++;
              continue;
            }
            if (alreadyConfirmedNoPoster) {
              skippedUnmatched++;
              continue;
            }
            if (
              !manualTmdbId &&
              cachedVer >= TMDB_MATCHER_VERSION &&
              (cached?.unmatched ||
                cached?.reviewStatus === 'candidate_found' ||
                cached?.reviewStatus === 'ambiguous_review')
            ) {
              skippedUnmatched++;
              continue;
            }
            if (
              (isUnidentifiedWatchTitle(g.title) || isNonWorkNoiseTitle(g.title)) &&
              !manualTmdbId &&
              !cached?.id
            ) {
              continue;
            }

            const isVisible = visibleRank.has(g.id);
            const visRank = isVisible ? visibleRank.get(g.id)! : Number.MAX_SAFE_INTEGER;
            const hasTmdbId = Boolean(
              manualTmdbId || (cached && !cached.unmatched && typeof cached.id === 'number' && cached.id > 0),
            );
            const needsEpisodeMeta = Boolean(
              snap.isSeries &&
                savedMeta?.userStatus !== 'COMPLETED' &&
                !(savedMeta?.confirmed && savedMeta.episodes && savedMeta.episodes > 0) &&
                !hasTmdbSeriesEpisodeMeta(cached),
            );
            const needsArtworkUpgrade = Boolean(
              !manualTmdbId &&
                cached &&
                !cached.unmatched &&
                cached.id &&
                (cached.matcherVersion ?? 1) < TMDB_MATCHER_VERSION,
            );

            let tier: number | null = null;
            let reason = '';
            if (manualMismatch) {
              tier = 0;
              reason = `associação manual #${manualTmdbId} sem capa no card`;
            } else if (!hasPoster) {
              tier = isVisible ? 0 : 3;
              reason = isVisible ? 'visível sem capa' : 'fora da tela sem capa';
            } else if (needsArtworkUpgrade) {
              tier = isVisible ? 1 : 6;
              reason = `revalidar match v${cached?.matcherVersion ?? 1}→v${TMDB_MATCHER_VERSION}`;
            } else if (!hasTmdbId) {
              tier = isVisible ? 1 : 4;
              reason = 'sem tmdbId';
            } else if (needsEpisodeMeta) {
              tier = isVisible ? 2 : 5;
              reason = 'sem total de episódios';
            }

            if (tier === null) {
              skippedComplete++;
              continue;
            }
            scoredCandidates.push({
              group: g,
              tier,
              visRank,
              activityTs: getEffectiveActivityTimestamp({ group: g }),
              reason,
            });
          }

          scoredCandidates.sort((a, b) => {
            if (a.tier !== b.tier) return a.tier - b.tier;
            if (a.visRank !== b.visRank) return a.visRank - b.visRank;
            return compareByActivityTimestampDesc(
              a.activityTs,
              b.activityTs,
              a.group.id,
              b.group.id,
            );
          });

          const batch = scoredCandidates.slice(0, 8);
          if (!batch.length) {
            appendTmdbLog(
              `fila concluída (${snap.isSeries ? 'Séries' : 'Filmes'}): total=${snap.groups.length}, ok=${skippedComplete}, já tentados=${skippedAttempted}, sem match v${TMDB_MATCHER_VERSION}=${skippedUnmatched}`,
            );
            if (rerunRequestedRef.current) continue;
            break;
          }

          appendTmdbLog(
            `lote de ${batch.length}/${scoredCandidates.length} pendentes (${snap.isSeries ? 'Séries' : 'Filmes'}, matcher v${TMDB_MATCHER_VERSION})`,
          );
          let sawTransientError = false;

          for (const candidate of batch) {
            if (!mountedRef.current || tmdbUnavailableRef.current) break;
            const g = candidate.group;
            attemptedTmdbRef.current.add(g.id);

            const latestSnap = enrichmentStateRef.current;
            const savedMeta = latestSnap.animeMetadata[g.id];
            const cached = latestSnap.tmdbCoverCache?.[g.id];
            const manualTmdbId = savedMeta?.tmdbId;
            if (manualTmdbId) {
              attemptedManualIdRef.current.set(g.id, manualTmdbId);
            }
            setTmdbWorkerProgress(`${skippedComplete + skippedAttempted + 1}/${snap.groups.length}`);
            const hasPoster = Boolean(
              (cached && !cached.unmatched && isSafeHttpUrl(cached.url)) || getGroupLatestThumbnail(g.rows),
            );
            const needsArtworkUpgrade = Boolean(
              !manualTmdbId &&
                cached &&
                !cached.unmatched &&
                cached.id &&
                (cached.matcherVersion ?? 1) < TMDB_MATCHER_VERSION,
            );
            // Only reuse cached.id when it's manually linked OR already at the current matcher version.
            // On version upgrade (e.g. v9 -> v10), re-search from scratch to replace wrong matches!
            let targetId =
              manualTmdbId ??
              (!needsArtworkUpgrade && !cached?.unmatched ? cached?.id : undefined);
            let resolvedMediaType: 'tv' | 'movie' =
              manualTmdbId && savedMeta?.tmdbMediaType
                ? savedMeta.tmdbMediaType
                : !needsArtworkUpgrade && cached?.mediaType === 'tv'
                  ? 'tv'
                  : !needsArtworkUpgrade && cached?.mediaType === 'movie'
                    ? 'movie'
                    : targetMediaType;

            appendTmdbLog(`→ "${g.title}" (${candidate.reason})`);

            if (targetId && !needsArtworkUpgrade) {
              const local = readCachedTmdbDossier(resolvedMediaType, targetId);
              if (local && isSafeHttpUrl(local.posterUrl)) {
                onUpdateTmdbRef.current?.({ [g.id]: buildTmdbCoverCacheItem(local) });
                appendTmdbLog(`  cache local OK → #${targetId} "${local.title}"`);
                continue;
              }
            }

            try {
              if (!targetId) {
                const baseMeta = aggregateWatchGroupMeta(g);
                const fallbackRes = await searchTmdbBestMatchWithFallback({
                  title: g.title,
                  year: baseMeta.year ?? null,
                  expectedType: targetMediaType,
                  originalTitle: cached?.originalTitle ?? null,
                  originalLanguage: cached?.originalLanguage ?? null,
                  onTrace: (msg) => appendTmdbLog(`  ${msg}`),
                });
                if (!mountedRef.current) break;
                if (!fallbackRes.configured) {
                  tmdbUnavailableRef.current = true;
                  recordTmdbGroupOutcome(g.id, 'unavailable', 'TMDB não configurado no servidor');
                  appendTmdbLog('  TMDB NÃO CONFIGURADO no servidor — worker pausado.');
                  break;
                }
                if (fallbackRes.searchFailed) {
                  sawTransientError = true;
                  const tries = (transientRetriesRef.current.get(g.id) ?? 0) + 1;
                  transientRetriesRef.current.set(g.id, tries);
                  const errMsg = `${fallbackRes.diagnostic.http_status_or_error || fallbackRes.error || 'falha transitória na busca TMDB'} · ${formatTmdbDiagnosticLine(fallbackRes.diagnostic)}`;
                  recordTmdbGroupOutcome(g.id, 'error', errMsg, fallbackRes.diagnostic);
                  appendTmdbLog(`  ERRO transitório (tentativa ${tries}/2): ${errMsg}`);
                  if (tries < 2) {
                    attemptedTmdbRef.current.delete(g.id);
                  }
                  continue;
                }
                if (!fallbackRes.match) {
                  const outcomeStatus: 'candidate_found' | 'ambiguous_review' | 'unmatched' =
                    fallbackRes.reviewStatus === 'candidate_found' ||
                    fallbackRes.reviewStatus === 'ambiguous_review'
                      ? fallbackRes.reviewStatus
                      : 'unmatched';
                  const isReviewState = outcomeStatus !== 'unmatched';
                  const candidateSummary = buildCandidateSummary(fallbackRes.candidates);
                  onUpdateTmdbRef.current?.({
                    [g.id]: {
                      url: hasPoster ? (cached?.url ?? null) : null,
                      unmatched: !isReviewState,
                      reviewStatus: outcomeStatus,
                      candidatesCount: fallbackRes.diagnostic.candidates_count,
                      candidateSummary,
                      lastQueryRaw: fallbackRes.diagnostic.query_raw,
                      lastQueryCleaned: fallbackRes.diagnostic.query_cleaned,
                      endpointsTried: fallbackRes.diagnostic.endpoints_tried,
                      lastError: fallbackRes.diagnostic.http_status_or_error,
                      matcherVersion: TMDB_MATCHER_VERSION,
                    },
                  });
                  const diagLine = formatTmdbDiagnosticLine(fallbackRes.diagnostic);
                  const outcomeDetail =
                    outcomeStatus === 'ambiguous_review'
                      ? `Revisão ambígua (${fallbackRes.diagnostic.candidates_count} candidatos)${candidateSummary ? `: ${candidateSummary}` : ''} · ${diagLine}`
                      : outcomeStatus === 'candidate_found'
                        ? `Candidato encontrado para revisão${candidateSummary ? `: ${candidateSummary}` : ''} · ${diagLine}`
                        : `Sem resultados após movie/tv/multi · ${diagLine}`;
                  recordTmdbGroupOutcome(g.id, outcomeStatus, outcomeDetail, fallbackRes.diagnostic);
                  appendTmdbLog(`  [${outcomeStatus}] ${outcomeDetail}`);
                  continue;
                }
                targetId = fallbackRes.match.id;
                resolvedMediaType = fallbackRes.match.mediaType;
              }

              const dossierRes = await fetchTmdbDossierCloud(targetId, resolvedMediaType, {
                skipCache: needsArtworkUpgrade || !hasPoster,
              });
              if (!mountedRef.current) break;
              if (!dossierRes.configured) {
                tmdbUnavailableRef.current = true;
                recordTmdbGroupOutcome(g.id, 'unavailable', 'TMDB não configurado no servidor');
                appendTmdbLog('  TMDB NÃO CONFIGURADO ao carregar dossiê — worker pausado.');
                break;
              }
              if (dossierRes.error) {
                sawTransientError = true;
                const tries = (transientRetriesRef.current.get(g.id) ?? 0) + 1;
                transientRetriesRef.current.set(g.id, tries);
                recordTmdbGroupOutcome(g.id, 'error', `Erro no dossiê #${targetId}: ${dossierRes.error}`);
                appendTmdbLog(`  ERRO dossiê #${targetId} (tentativa ${tries}/2): ${dossierRes.error}`);
                if (tries < 2) {
                  attemptedTmdbRef.current.delete(g.id);
                }
                continue;
              }
              if (dossierRes.dossier) {
                const built = buildTmdbCoverCacheItem(dossierRes.dossier);
                const item = built.url ? built : { ...built, lastQueryRaw: g.title };
                onUpdateTmdbRef.current?.({ [g.id]: item });
                recordTmdbGroupOutcome(
                  g.id,
                  'saved',
                  item.url
                    ? `Capa salva (#${item.id} ${item.title})`
                    : `TMDB retornou #${item.id} (${item.title}) sem imagem de pôster`,
                );
                appendTmdbLog(
                  `  SALVO #${item.id} [${item.mediaType}] "${item.title}" capa=${item.url ? 'OK' : 'VAZIA'}`,
                );
              } else {
                recordTmdbGroupOutcome(g.id, 'error', `Dossiê #${targetId} retornou vazio`);
                appendTmdbLog(`  dossiê #${targetId} retornou vazio`);
              }
            } catch (err) {
              sawTransientError = true;
              const tries = (transientRetriesRef.current.get(g.id) ?? 0) + 1;
              transientRetriesRef.current.set(g.id, tries);
              const msg = err instanceof Error ? err.message : String(err);
              recordTmdbGroupOutcome(g.id, 'error', msg);
              appendTmdbLog(`  EXCEÇÃO (tentativa ${tries}/2): ${msg}`);
              if (tries < 2) {
                attemptedTmdbRef.current.delete(g.id);
              }
            }

            if (mountedRef.current) {
              await new Promise((r) => setTimeout(r, sawTransientError ? 500 : 120));
            }
          }

          if (mountedRef.current && !tmdbUnavailableRef.current) {
            await new Promise((r) => setTimeout(r, sawTransientError ? 900 : 180));
          }
        }
      } finally {
        workerActiveRef.current = false;
        setTmdbWorkerStatus(tmdbUnavailableRef.current ? 'unavailable' : 'idle', owner);
        if (mountedRef.current && rerunRequestedRef.current && !tmdbUnavailableRef.current) {
          rerunRequestedRef.current = false;
          setTmdbTick((t) => t + 1);
        }
      }
    };

    void runLoop();
  }, [isSeries, groups.length, visibleLimit, tmdbTick]);

  const kpiSummary = useMemo(() => {
    const totalPlays = enriched.reduce((acc, x) => acc + x.group.rows.length, 0);
    const totalHours = Math.round(
      enriched.reduce((acc, x) => acc + x.meta.totalDurationMs, 0) / 3600000,
    );
    const latestDate = enriched.reduce(
      (best, cur) => (cur.group.latestDate > best ? cur.group.latestDate : best),
      '',
    );
    return { totalPlays, totalHours, latestDate };
  }, [enriched]);

  const bannerOptions: BannerOption[] = useMemo(() => {
    return enriched
      .slice()
      .sort(
        (a, b) =>
          (bayesianStats.scoreByGroupId.get(b.group.id) ?? 0) -
          (bayesianStats.scoreByGroupId.get(a.group.id) ?? 0),
      )
      .slice(0, 25)
      .map((item) => ({
        id: item.group.id,
        title: item.displayTitle,
        image: item.coverUrl,
        score: item.meta.communityRating ?? 0,
      }));
  }, [enriched, bayesianStats]);

  const activeAdvancedCount = [
    genreFilter,
    studioFilter,
    yearFilter !== 'all' ? yearFilter : '',
    libraryFilter,
  ].filter(Boolean).length;

  function resetFilters() {
    setStatusFilter('all');
    setQuery('');
    setGenreFilter('');
    setStudioFilter('');
    setYearFilter('all');
    setLibraryFilter('');
    setPlatformFilter('all');
    setVisibleLimit(48);
  }

  return (
    <div className="space-y-6">
      <BannerHeader
        scope={isSeries ? 'series' : 'filmes'}
        discreet
        compactEditButton
        eyebrow="STREAMING NO ATLAS"
        title={isSeries ? 'Séries' : 'Filmes'}
        preference={bannerPref}
        options={bannerOptions}
        onSavePreference={onSaveBanner}
        onUploadFile={onUploadBanner}
      />

      {/* Standardized Per-Tab KPI Summary Strip */}
      <section
        data-section={isSeries ? 'series-summary' : 'filmes-summary'}
        className="grid grid-cols-2 gap-3 sm:grid-cols-4"
      >
        {(isSeries
          ? [
              { label: 'Total de séries', value: groups.length, accent: 'text-violet-300' },
              {
                label: 'Concluídas',
                value: enriched.filter((x) => x.isMarkedComplete || !x.hasIncompleteRow).length,
                accent: 'text-emerald-300',
              },
              {
                label: 'Episódios assistidos',
                value: kpiSummary.totalPlays.toLocaleString('pt-BR'),
                accent: 'text-white',
              },
              {
                label: 'Horas registradas',
                value: kpiSummary.totalHours > 0 ? `${kpiSummary.totalHours.toLocaleString('pt-BR')}h` : '—',
                accent: 'text-[#eab56b]',
              },
            ]
          : [
              { label: 'Total de filmes', value: groups.length, accent: 'text-sky-300' },
              {
                label: 'Assistidos',
                value: enriched.filter((x) => x.group.completeCount > 0).length,
                accent: 'text-emerald-300',
              },
              {
                label: 'Horas registradas',
                value: kpiSummary.totalHours > 0 ? `${kpiSummary.totalHours.toLocaleString('pt-BR')}h` : '—',
                accent: 'text-[#eab56b]',
              },
              {
                label: 'Último registro',
                value: kpiSummary.latestDate ? formatIsoDate(kpiSummary.latestDate) : '—',
                accent: 'text-white',
              },
            ]
        ).map((card) => (
          <div
            key={card.label}
            className="rounded-2xl border border-white/[0.07] bg-[#111824] px-4 py-3.5"
          >
            <div className="text-[11px] font-medium uppercase tracking-wider text-[#8d9fb6]">
              {card.label}
            </div>
            <div className={`mt-1 tabular-nums text-2xl font-bold ${card.accent}`}>
              {card.value}
            </div>
          </div>
        ))}
      </section>

      {/* Filter Bar */}
      <section className="space-y-3 rounded-2xl border border-white/[0.07] bg-[#111824] p-4 sm:p-5">
        {/* 1-click Status Tabs */}
        <div className="flex flex-wrap gap-1.5">
          {statusTabs.map((tab) => (
            <button
              key={tab.value}
              type="button"
              onClick={() => {
                setStatusFilter(tab.value);
                setVisibleLimit(48);
              }}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                statusFilter === tab.value
                  ? 'bg-violet-400 text-[#120b24]'
                  : 'border border-white/10 bg-[#0b1019] text-[#9eb0c7] hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Dynamic Platform Filter Chips (only platforms with imported content) */}
        {availablePlatforms.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 border-t border-white/[0.06] pt-2.5">
            <span className="mr-1 text-[11px] font-medium text-[#8d9fb6]">Plataforma:</span>
            <button
              type="button"
              onClick={() => {
                setPlatformFilter('all');
                setVisibleLimit(48);
              }}
              className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                platformFilter === 'all'
                  ? 'bg-white/15 text-white'
                  : 'border border-white/10 bg-[#0b1019] text-[#9eb0c7] hover:text-white'
              }`}
            >
              Todas
            </button>
            {availablePlatforms.map((plat) => (
              <button
                key={plat.key}
                type="button"
                onClick={() => {
                  setPlatformFilter(plat.key);
                  setVisibleLimit(48);
                }}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                  platformFilter === plat.key
                    ? 'bg-violet-400 text-[#120b24]'
                    : 'border border-white/10 bg-[#0b1019] text-[#9eb0c7] hover:text-white'
                }`}
              >
                {plat.label} ({plat.count})
              </button>
            ))}
          </div>
        )}

        {/* Search + Sort + Mais filtros */}
        <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center">
          <input
            type="search"
            aria-label={isSeries ? 'Buscar séries' : 'Buscar filmes'}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setVisibleLimit(48);
            }}
            placeholder={
              isSeries
                ? 'Buscar título, episódio, gênero, sinopse ou ano…'
                : 'Buscar filme, gênero, sinopse ou ano…'
            }
            className="flex-1 rounded-lg border border-white/10 bg-[#090d14] px-3.5 py-2 text-xs text-white placeholder-[#687991] outline-none focus:border-violet-400"
          />

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label={isSeries ? 'Ordenar séries' : 'Ordenar filmes'}
              value={sort}
              onChange={(e) => setSort(normalizeSortKey(e.target.value, 'recent'))}
              className="rounded-lg border border-white/10 bg-[#090d14] px-3 py-2 text-xs text-white"
            >
              <option value="recent">
                {isSeries ? SORT_OPTION_LABELS.series.recent : SORT_OPTION_LABELS.movie.recent}
              </option>
              <option value="personal">
                {isSeries ? SORT_OPTION_LABELS.series.personal : SORT_OPTION_LABELS.movie.personal}
              </option>
              <option value="public">
                {isSeries ? SORT_OPTION_LABELS.series.public : SORT_OPTION_LABELS.movie.public}
              </option>
              <option value="popular">
                {isSeries ? SORT_OPTION_LABELS.series.popular : SORT_OPTION_LABELS.movie.popular}
              </option>
              <option value="count">
                {isSeries ? SORT_OPTION_LABELS.series.count : SORT_OPTION_LABELS.movie.count}
              </option>
              <option value="year">
                {isSeries ? SORT_OPTION_LABELS.series.year : SORT_OPTION_LABELS.movie.year}
              </option>
              <option value="alpha">
                {isSeries ? SORT_OPTION_LABELS.series.alpha : SORT_OPTION_LABELS.movie.alpha}
              </option>
            </select>

            <button
              type="button"
              aria-expanded={showMoreFilters}
              onClick={() => setShowMoreFilters((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition ${
                showMoreFilters || activeAdvancedCount > 0
                  ? 'border-violet-400/50 bg-violet-400/15 text-violet-200'
                  : 'border-white/10 bg-[#090d14] text-[#cbd5e1] hover:border-white/25'
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Mais filtros</span>
              {activeAdvancedCount > 0 && (
                <span className="rounded bg-violet-400 px-1.5 py-0.5 text-[10px] font-bold text-[#120b24]">
                  {activeAdvancedCount}
                </span>
              )}
            </button>
          </div>
        </div>

        {showMoreFilters && (
          <div className="grid grid-cols-1 gap-2.5 border-t border-white/[0.06] pt-3 sm:grid-cols-2 lg:grid-cols-4">
            <select
              aria-label="Filtrar por gênero"
              value={genreFilter}
              onChange={(e) => setGenreFilter(e.target.value)}
              className="rounded-lg border border-white/10 bg-[#090d14] px-2.5 py-2 text-xs text-white"
            >
              <option value="">Todos os gêneros</option>
              {filterOptions.genres.map((g) => (
                <option key={g} value={g}>
                  {translateGenre(g)}
                </option>
              ))}
            </select>

            {filterOptions.studios.length > 0 && (
              <div className="flex items-center gap-1.5">
                <select
                  aria-label={isSeries ? 'Filtrar por emissora ou estúdio' : 'Filtrar por estúdio ou produtora'}
                  value={studioFilter}
                  onChange={(e) => setStudioFilter(e.target.value)}
                  className="min-w-0 flex-1 rounded-lg border border-white/10 bg-[#090d14] px-2.5 py-2 text-xs text-white"
                >
                  <option value="">
                    {isSeries ? 'Todas as emissoras / estúdios' : 'Todos os estúdios / produtoras'}
                  </option>
                  {filterOptions.studios.map((st) => (
                    <option key={st.key} value={st.name}>
                      {st.name} ({st.count})
                    </option>
                  ))}
                </select>
                {studioFilter && onOpenStudio && (
                  <button
                    type="button"
                    onClick={() =>
                      onOpenStudio({
                        name: studioFilter,
                        kind: isSeries ? 'mixed' : 'production',
                        source: 'tmdb',
                      })
                    }
                    aria-label={`Abrir catálogo de ${studioFilter}`}
                    title={`Abrir janela de ${studioFilter}`}
                    className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-lg border border-violet-400/40 bg-violet-400/10 text-violet-200 transition hover:bg-violet-400/20"
                  >
                    <Building2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            )}

            <select
              aria-label="Filtrar por ano"
              value={yearFilter}
              onChange={(e) => setYearFilter(e.target.value)}
              className="rounded-lg border border-white/10 bg-[#090d14] px-2.5 py-2 text-xs text-white"
            >
              <option value="all">Todos os anos</option>
              {filterOptions.years.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>

            <select
              aria-label="Filtrar por biblioteca"
              value={libraryFilter}
              onChange={(e) => setLibraryFilter(e.target.value)}
              className="rounded-lg border border-white/10 bg-[#090d14] px-2.5 py-2 text-xs text-white"
            >
              <option value="">Todas as bibliotecas</option>
              {filterOptions.libraries.map((lib) => (
                <option key={lib} value={lib}>
                  {lib}
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex items-center gap-3">
            <p role="status" className="tabular-nums text-xs text-[#9eb0c7]">
              Mostrando {Math.min(filtered.length, visibleLimit)} de {filtered.length}{' '}
              {isSeries ? 'séries' : 'filmes'}
            </p>
            {(query ||
              statusFilter !== 'all' ||
              genreFilter ||
              studioFilter ||
              yearFilter !== 'all' ||
              libraryFilter ||
              platformFilter !== 'all') && (
              <button
                type="button"
                onClick={resetFilters}
                className="text-xs font-medium text-violet-300 hover:underline"
              >
                Limpar filtros
              </button>
            )}
          </div>

          <div
            role="group"
            aria-label="Modo de visualização"
            className="flex flex-wrap items-center gap-1 rounded-lg border border-white/10 bg-[#0c121c] p-1"
          >
            {(
              [
                ['large', 'Grade ampla', 'Ampla', LayoutGrid],
                ['medium', 'Grade média', 'Média', Columns3],
                ['compact', 'Grade compacta', 'Compacta', Rows3],
                ['list', 'Lista', 'Lista', List],
              ] as const
            ).map(([modeKey, ariaLabel, shortLabel, Icon]) => (
              <button
                key={modeKey}
                type="button"
                aria-label={ariaLabel}
                title={ariaLabel}
                aria-pressed={layout === modeKey}
                onClick={() => setLayout(modeKey)}
                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition ${
                  layout === modeKey
                    ? 'bg-violet-400 font-semibold text-[#120b24]'
                    : 'text-[#8d9fb6] hover:text-white'
                }`}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">{shortLabel}</span>
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* Catalog Grid / List */}
      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-white/[0.07] bg-[#111824] p-12 text-center">
          <h3 className="font-display text-lg font-semibold text-white">
            {groups.length
              ? isSeries
                ? 'Nenhuma série corresponde aos filtros'
                : 'Nenhum filme corresponde aos filtros'
              : isSeries
                ? 'Nenhuma série importada ainda'
                : 'Nenhum filme importado ainda'}
          </h3>
          <p className="mt-2 text-sm text-[#9eb0c7]">
            {groups.length
              ? 'Limpe os filtros para visualizar todo o catálogo.'
              : 'Sincronize suas bibliotecas do Jellyfin ou importe CSV/JSON (Netflix, Prime Video, Disney+ ou Max) em Importar e Backup; séries e filmes que não sejam animes aparecerão aqui automaticamente.'}
          </p>
        </div>
      ) : (
        <div
          data-layout={layout}
          className={
            layout === 'list'
              ? 'grid grid-cols-1 gap-3'
              : layout === 'compact'
                ? 'grid grid-cols-2 gap-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6'
              : layout === 'medium'
                ? 'grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5'
                : 'grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4'
          }
        >
          {filtered.slice(0, visibleLimit).map((item) => {
            const { group: g, displayTitle, meta, seasons, model, coverUrl, effectiveActivityDate } = item;
            const isExpanded = expandedSeries === g.id;
            const durationText = formatDurationMinutes(meta.totalDurationMs);
            const genresText = meta.genres.slice(0, 2).map(translateGenre).join(' · ');

            const primaryProvider = resolvePrimaryStreamingProvider(g.rows);
            const primaryProviderLabel = primaryProvider
              ? formatWatchProviderLabel(primaryProvider)
              : isSeries
                ? 'Série'
                : 'Filme';
            const externalLinks = buildWatchGroupExternalLinks({
              group: g,
              resolvedTitle: displayTitle,
              jellyfinServerUrl,
              plexServerUrl,
              includeLetterboxd: true,
              excludeDefaultCrunchyroll: true,
            });
            const providerPillClass = (provider: string) =>
              provider === 'crunchyroll'
                ? 'text-[#ffb074]'
                : provider === 'plex'
                  ? 'text-[#f0b429]'
                  : provider === 'netflix'
                    ? 'text-rose-300'
                    : provider === 'primevideo'
                      ? 'text-sky-300'
                      : provider === 'disneyplus'
                        ? 'text-indigo-300'
                        : provider === 'max'
                          ? 'text-purple-300'
                          : 'text-violet-300';

            if (layout === 'list') {
              return (
                <article
                  key={g.id}
                  className="flex flex-wrap items-center gap-3 overflow-hidden rounded-xl border border-white/[0.07] bg-[#111824] p-3.5 transition hover:border-violet-400/40"
                >
                  <button
                    type="button"
                    onClick={() => onOpenGroup(g.id)}
                    className="flex min-w-0 flex-1 items-center gap-4 text-left"
                  >
                    <div className="aspect-[2/3] w-16 shrink-0 overflow-hidden rounded-lg border border-white/10 bg-[#0c121c]">
                      <MediaImage src={coverUrl} alt={displayTitle} title={displayTitle} kind="anime" />
                    </div>
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-[10px] font-semibold tracking-wider text-violet-300">
                            {primaryProvider
                              ? `${isSeries ? 'SÉRIE' : 'FILME'} · ${primaryProviderLabel.toUpperCase()}`
                              : isSeries
                                ? 'SÉRIE'
                                : 'FILME'}
                          </p>
                          <h3 className="truncate font-display text-sm font-semibold text-white">
                            {displayTitle}
                          </h3>
                        </div>
                        <span className="tabular-nums text-xs font-semibold text-[#eab56b]">
                          {meta.communityRating != null ? `★ ${meta.communityRating.toFixed(1)}` : ''}
                          {meta.communityRating != null && effectiveActivityDate ? ' · ' : ''}
                          {effectiveActivityDate ? formatIsoDate(effectiveActivityDate) : ''}
                        </span>
                      </div>

                      <p className="truncate text-xs text-[#9eb0c7]">
                        {[
                          meta.year ? String(meta.year) : '',
                          isSeries
                            ? `${g.uniqueEpisodeCount || g.rows.length} ep.${seasons.length > 1 ? ` · ${seasons.length} temp.` : ''}`
                            : durationText,
                          genresText,
                        ]
                          .filter(Boolean)
                          .join(' · ') || primaryProviderLabel}
                      </p>

                      {isSeries && model ? (
                        <ProgressBar model={model} unit="episódios assistidos" compact />
                      ) : meta.overview ? (
                        <p className="line-clamp-1 text-[11px] text-[#8d9fb6]">{meta.overview}</p>
                      ) : null}
                    </div>
                  </button>
                  {externalLinks.length > 0 && (
                    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                      {externalLinks.map((wl) => (
                        <a
                          key={`${g.id}-${wl.provider}`}
                          href={wl.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={`inline-flex items-center gap-1 rounded-md border border-white/10 bg-[#0b1019] px-2.5 py-1 text-[11px] font-semibold transition hover:border-white/25 ${providerPillClass(wl.provider)}`}
                        >
                          {formatWatchProviderLabel(wl.provider)}
                          <ExternalLink className="h-3 w-3" aria-hidden="true" />
                        </a>
                      ))}
                    </div>
                  )}
                </article>
              );
            }

            if (isSeries) {
              return (
                <article
                  key={g.id}
                  className="group flex flex-col overflow-hidden rounded-xl border border-white/[0.07] bg-[#111824] transition hover:border-violet-400/50"
                >
                  <button
                    type="button"
                    onClick={() => onOpenGroup(g.id)}
                    className="flex flex-1 flex-col text-left"
                  >
                    <div className="aspect-[2/3] w-full overflow-hidden bg-[#0c121c]">
                      <MediaImage
                        src={coverUrl}
                        alt={displayTitle}
                        title={displayTitle}
                        kind="anime"
                        className="transition-transform duration-300 group-hover:scale-[1.03]"
                      />
                    </div>
                    <div
                      className={`flex flex-1 flex-col justify-between ${
                        layout === 'compact' ? 'gap-1.5 p-2.5' : layout === 'medium' ? 'gap-2 p-3' : 'gap-2.5 p-3.5'
                      }`}
                    >
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2 text-[10px]">
                          <span className="truncate font-semibold tracking-wider text-violet-300">
                            {primaryProviderLabel.toUpperCase()}
                          </span>
                          {meta.officialRating && (
                            <span className="shrink-0 font-medium text-[#8d9fb6]">
                              {meta.officialRating}
                            </span>
                          )}
                        </div>
                        <h3
                          className={`line-clamp-2 font-display font-semibold text-white ${
                            layout === 'medium' || layout === 'compact' ? 'text-[13px]' : 'text-sm'
                          }`}
                        >
                          {displayTitle}
                        </h3>
                        <p className="tabular-nums truncate text-[11px] text-[#8d9fb6]">
                          {[
                            `${g.uniqueEpisodeCount || g.rows.length} ${(g.uniqueEpisodeCount || g.rows.length) === 1 ? 'ep.' : 'ep.'}`,
                            seasons.length > 1 ? `${seasons.length} temp.` : '',
                            layout !== 'compact' ? genresText : '',
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                        {model && (
                          <ProgressBar
                            model={model}
                            unit="episódios assistidos"
                            compact={layout === 'compact' || layout === 'medium'}
                          />
                        )}
                      </div>

                      <div className="tabular-nums flex items-center justify-between border-t border-white/[0.06] pt-2 text-xs">
                        <span className="font-semibold text-[#eab56b]">
                          {meta.communityRating != null ? `★ ${meta.communityRating.toFixed(1)}` : 'Em dia'}
                        </span>
                        <span className="text-[#9eb0c7]">
                          {effectiveActivityDate ? formatIsoDate(effectiveActivityDate) : meta.year || '—'}
                        </span>
                      </div>
                    </div>
                  </button>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] bg-[#0b1019]/70 px-3 py-1.5">
                    <button
                      type="button"
                      onClick={() => setExpandedSeries(isExpanded ? null : g.id)}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-violet-300 hover:underline"
                    >
                      <span>{isExpanded ? 'Ocultar' : `Episódios (${g.rows.length})`}</span>
                      {isExpanded ? (
                        <ChevronUp className="h-3 w-3" aria-hidden="true" />
                      ) : (
                        <ChevronDown className="h-3 w-3" aria-hidden="true" />
                      )}
                    </button>
                    {externalLinks.length > 0 && (
                      <div className="flex flex-wrap items-center gap-2">
                        {externalLinks.map((wl) => (
                          <a
                            key={`${g.id}-${wl.provider}`}
                            href={wl.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className={`inline-flex items-center gap-1 text-[11px] font-semibold hover:underline ${providerPillClass(wl.provider)}`}
                          >
                            {formatWatchProviderLabel(wl.provider)}
                            <ExternalLink className="h-3 w-3" aria-hidden="true" />
                          </a>
                        ))}
                      </div>
                    )}
                  </div>

                  {isExpanded && (
                    <div className="max-h-56 divide-y divide-white/[0.06] overflow-y-auto border-t border-white/[0.06] bg-[#0b1019] px-3 py-2">
                      {g.rows
                        .slice()
                        .sort(compareWatchEventsByDayAndEpisode)
                        .map((r) => {
                          const w = computeWatchStatus(r);
                          return (
                            <div key={r.id} className="flex items-center gap-3 py-1.5 text-xs">
                              <div className="min-w-0 flex-1">
                                <p className="truncate font-medium text-white">
                                  {(() => {
                                    const epLabel = formatWatchEpisodeLabel(r);
                                    const showTitle =
                                      r.title && epLabel !== r.title.trim() && !epLabel.includes(r.title.trim());
                                    return `${epLabel}${showTitle ? ` — ${r.title}` : ''}`;
                                  })()}
                                </p>
                                <p className="tabular-nums text-[10px] text-[#7c8da5]">
                                  {formatIsoDate(r.date)} ·{' '}
                                  {w.complete ? 'Assistido' : w.label || 'Progresso indisponível'}
                                </p>
                              </div>
                            </div>
                          );
                        })}
                    </div>
                  )}
                </article>
              );
            }

            // Movie card layout (portrait poster card wrapped in article to allow safe external links)
            return (
              <article
                key={g.id}
                className="group flex flex-col overflow-hidden rounded-xl border border-white/[0.07] bg-[#111824] transition hover:border-violet-400/50"
              >
                <button
                  type="button"
                  onClick={() => onOpenGroup(g.id)}
                  className="flex flex-1 flex-col text-left"
                >
                  <div className="aspect-[2/3] w-full overflow-hidden bg-[#0c121c]">
                    <MediaImage
                      src={coverUrl}
                      alt={displayTitle}
                      title={displayTitle}
                      kind="anime"
                      className="transition-transform duration-300 group-hover:scale-[1.03]"
                    />
                  </div>
                  <div
                    className={`flex flex-1 flex-col justify-between ${
                      layout === 'compact' ? 'gap-1.5 p-2.5' : layout === 'medium' ? 'gap-2 p-3' : 'gap-2.5 p-3.5'
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2 text-[10px]">
                        <span className="truncate font-semibold tracking-wider text-violet-300">
                          {primaryProviderLabel.toUpperCase()}
                        </span>
                        {meta.officialRating && (
                          <span className="shrink-0 font-medium text-[#8d9fb6]">
                            {meta.officialRating}
                          </span>
                        )}
                      </div>
                      <h3
                        className={`mt-0.5 line-clamp-2 font-display font-semibold text-white ${
                          layout === 'medium' || layout === 'compact' ? 'text-[13px]' : 'text-sm'
                        }`}
                      >
                        {displayTitle}
                      </h3>
                      {(layout === 'large' || layout === 'medium') && (
                        <p className="mt-1 truncate text-[11px] text-[#8d9fb6]">
                          {[genresText, durationText].filter(Boolean).join(' · ') || primaryProviderLabel}
                        </p>
                      )}
                      {layout === 'large' && meta.overview && (
                        <p className="mt-1.5 line-clamp-2 text-[11px] leading-relaxed text-[#7c8da5]">
                          {meta.overview}
                        </p>
                      )}
                    </div>

                    <div className="tabular-nums flex items-center justify-between border-t border-white/[0.06] pt-2 text-xs">
                      <span className="font-semibold text-[#eab56b]">
                        {meta.communityRating != null ? `★ ${meta.communityRating.toFixed(1)}` : 'Assistido'}
                      </span>
                      <span className="text-[#9eb0c7]">
                        {effectiveActivityDate ? formatIsoDate(effectiveActivityDate) : meta.year || '—'}
                      </span>
                    </div>
                  </div>
                </button>
                {externalLinks.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 border-t border-white/[0.06] bg-[#0b1019]/70 px-3 py-1.5">
                    {externalLinks.map((wl) => (
                      <a
                        key={`${g.id}-${wl.provider}`}
                        href={wl.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={`inline-flex items-center gap-1 text-[11px] font-semibold hover:underline ${providerPillClass(wl.provider)}`}
                      >
                        {formatWatchProviderLabel(wl.provider)}
                        <ExternalLink className="h-3 w-3" aria-hidden="true" />
                      </a>
                    ))}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {filtered.length > visibleLimit && (
        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() => setVisibleLimit((n) => n + 48)}
            className="flex-1 rounded-xl border border-white/10 bg-[#111824] py-3 text-xs font-semibold text-[#e2e8f0] transition hover:border-violet-400/50"
          >
            Mostrar mais 48 {isSeries ? 'séries' : 'filmes'}
          </button>
          <button
            type="button"
            onClick={() => setVisibleLimit(filtered.length)}
            className="rounded-xl border border-violet-400/30 bg-violet-400/10 px-5 py-3 text-xs font-semibold text-violet-200 transition hover:bg-violet-400/20"
          >
            Mostrar todos ({filtered.length})
          </button>
        </div>
      )}

      {!isSeries && animeMovieEntries.length > 0 && (() => {
        const matchedAnimeMovies = animeMovieEntries
          .filter((e) => {
            const m = e.media;
            if (studioFilter && !matchesStudioFilter(studioFilter, extractAniListStudioNames(m, 8))) {
              return false;
            }
            if (!query.trim()) return true;
            return matchesSearch(query, [
              resolveMediaTitle(m, aliases),
              m.title?.english,
              m.title?.romaji,
              m.title?.native,
              ...(m.synonyms || []),
              ...(m.genres || []),
              ...(m.genres || []).map(translateGenre),
              ...(m.studios?.nodes || []).map((s) => s.name),
            ]);
          })
          .sort((a, b) =>
            collator.compare(resolveMediaTitle(a.media, aliases), resolveMediaTitle(b.media, aliases)),
          );
        if (!matchedAnimeMovies.length) return null;
        return (
          <section className="space-y-3 pt-4" aria-label="Filmes de animação japonesa">
            <div className="flex flex-wrap items-baseline justify-between gap-2 border-t border-white/[0.07] pt-5">
              <h2 className="font-display text-base font-semibold text-white">
                Filmes de animação japonesa ({matchedAnimeMovies.length})
              </h2>
              <span className="text-xs text-[#8d9fb6]">
                Longas animados vindos da sua lista AniList
              </span>
            </div>
            <div
              className={
                layout === 'list'
                  ? 'grid grid-cols-1 gap-3'
                  : layout === 'compact'
                    ? 'grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6'
                    : layout === 'medium'
                      ? 'grid grid-cols-2 gap-3.5 sm:grid-cols-3 lg:grid-cols-5'
                      : 'grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4'
              }
            >
              {matchedAnimeMovies.map((e) => {
                const m = e.media;
                const title = resolveMediaTitle(m, aliases);
                const effStatus = resolveEffectiveAniListStatus({
                  entryStatus: e.status,
                  entryProgress: e.progress,
                  effectiveProgress: e.progress || 0,
                  pubTotal: m.episodes ?? 1,
                  mediaStatus: m.status,
                });
                const studio =
                  m.studios?.nodes?.find((s) => s.isAnimationStudio)?.name ||
                  m.studios?.nodes?.[0]?.name ||
                  '';
                const year = m.seasonYear || m.startDate?.year || null;
                return (
                  <article
                    key={`anime-movie-${e.anilist_id}`}
                    className="group flex flex-col overflow-hidden rounded-xl border border-white/[0.07] bg-[#111824] transition hover:border-violet-400/50"
                  >
                    <button
                      type="button"
                      onClick={() => onOpenAnimeAniList?.(e.anilist_id)}
                      className="flex flex-1 flex-col text-left"
                    >
                      <div className="aspect-[2/3] w-full overflow-hidden bg-[#0c121c]">
                        <MediaImage
                          src={resolveCoverUrl(m)}
                          alt={title}
                          title={title}
                          kind="anime"
                          className="transition-transform duration-300 group-hover:scale-[1.03]"
                        />
                      </div>
                      <div className="flex flex-1 flex-col justify-between gap-2 p-3">
                        <div>
                          <div className="flex items-center justify-between gap-2 text-[10px]">
                            <span className="truncate font-semibold tracking-wider text-violet-300">
                              FILME · ANILIST
                            </span>
                            <span className="truncate font-medium text-[#8d9fb6]">
                              {ANIME_STATUS_LABELS[effStatus] || effStatus}
                            </span>
                          </div>
                          <h3 className="mt-0.5 line-clamp-2 font-display text-sm font-semibold text-white">
                            {title}
                          </h3>
                          {studio && (
                            <p className="mt-1 truncate text-[11px] text-[#8d9fb6]">{studio}</p>
                          )}
                        </div>
                        <div className="tabular-nums flex items-center justify-between border-t border-white/[0.06] pt-2 text-xs">
                          <span className="font-semibold text-[#eab56b]">
                            {e.score > 0
                              ? `★ ${e.score.toFixed(1)}`
                              : m.averageScore
                                ? `★ ${(m.averageScore / 10).toFixed(1)}`
                                : 'Filme'}
                          </span>
                          <span className="text-[#9eb0c7]">{year || '—'}</span>
                        </div>
                      </div>
                    </button>
                  </article>
                );
              })}
            </div>
          </section>
        );
      })()}

    </div>
  );
});
