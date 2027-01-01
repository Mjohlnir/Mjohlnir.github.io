import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Building2,
  ChevronDown,
  ChevronUp,
  Clock,
  Columns3,
  ExternalLink,
  LayoutGrid,
  List,
  Rows3,
  SlidersHorizontal,
} from 'lucide-react';
import { BannerHeader, type BannerOption } from '@/src/components/BannerHeader';
import { MediaImage } from '@/src/components/MediaImage';
import { ProgressBar } from '@/src/components/ProgressBar';
import {
  consumePendingScrollRestore,
  readWorkspaceViewState,
  saveWorkspaceViewState,
  scheduleWindowScrollRestore,
} from '@/src/lib/viewState';
import {
  batchFetchAnimeStreamingAndRelations,
  batchLookupAnimeCovers,
  fetchMainlineSeriesEpisodes,
  readCachedAnimeExternalMeta,
  type CachedAnimeExternalMeta,
} from '@/src/lib/anilist';
import {
  fetchJellyfinCatalog,
  loadSavedJellyfinSession,
  readJellyfinCatalogCache,
  type JellyfinCatalogItem,
} from '@/src/lib/jellyfin';
import { loadSavedPlexSession } from '@/src/lib/plex';
import {
  ANIME_MATCHER_VERSION,
  ANIME_STATUS_LABELS,
  applyActivityDateOverride,
  buildActivityDateOverrideKeyForAnime,
  buildActivityDateOverrideKeyForGroup,
  buildAniListAnimeExternalLinks,
  buildAnimeSeasonWatchLinks,
  buildFranchiseStreamingLinksMap,
  buildWatchEpisodeLinks,
  buildWatchGroupExternalLinks,
  compareWatchEventsByDayAndEpisode,
  computeWatchStatus,
  buildLatestActivityByMediaId,
  compareByActivityTimestampDesc,
  countStreamingEpisodesForAniListEntry,
  extractGroupMaxEpisodeHint,
  extractGroupYearHint,
  findBestAniListCandidate,
  findJellyfinCatalogMatch,
  formatIsoDate,
  formatMediaFormatLabel,
  formatWatchEpisodeLabel,
  formatWatchProviderLabel,
  getCriticalMean,
  getEffectiveActivityTimestamp,
  getEntryFallbackUpdatedTs,
  getGroupLatestThumbnail,
  inferGroupSingleSeason,
  isAnimeShortOrExtraGroup,
  isCompatibleCachedAnimeMatch,
  isSafeHttpUrl,
  isUnidentifiedWatchTitle,
  PUBLICATION_FILTER_OPTIONS,
  publicationLabel,
  readAnimeCoverCache,
  buildAmbiguousMediaTitleKeys,
  collectStudioFilterOptions,
  extractAniListStudioNames,
  matchesStudioFilter,
  resolveCoverUrl,
  resolveEffectiveAniListStatus,
  resolveEffectiveAnimeMetadata,
  resolveMatchedAnimeEntryForGroup,
  resolveMediaDisplayTitle,
  resolveMediaTitle,
  resolveWatchGroupTitle,
  translateGenre,
  translateTag,
  writeAnimeCoverCache,
  type StudioDossierTarget,
} from '@/src/lib/mediaHelpers';
import {
  collator,
  computeAnimeWatchProgress,
  computeProgress,
  countUniqueCompletedEpisodes,
  matchesSearch,
  publishedAnimeCount,
} from '@/src/lib/progress';
import {
  compareOptionalNumberDesc,
  normalizeSortKey,
  SORT_OPTION_LABELS,
  type CanonicalSortKey,
} from '@/src/lib/sortHelpers';
import type {
  ActivityDateOverridesMap,
  ActivityItem,
  AnimeCoverCacheItem,
  AnimeSeriesGroup,
  AnimeSeriesMetadata,
  BannerPreference,
  LayoutMode,
  LibraryEntry,
  ManualWatchEntriesMap,
  WatchEvent,
} from '@/src/types/atlas';
import type { WatchLinkItem } from '@/src/lib/mediaHelpers';

interface AnimeWorkspaceProps {
  animeEntries: LibraryEntry[];
  animeLastSync: string | null;
  watchEvents: WatchEvent[];
  animeGroups: AnimeSeriesGroup[];
  animeMetadata: Record<string, AnimeSeriesMetadata>;
  animeCoverCache?: Record<string, AnimeCoverCacheItem>;
  onUpdateAnimeCoverCache?: (patch: Record<string, AnimeCoverCacheItem>) => void;
  aliases: Record<string, string>;
  bannerPref: BannerPreference;
  onSaveBanner: (pref: BannerPreference) => Promise<void>;
  onUploadBanner: (file: File) => Promise<void>;
  onOpenAnimeSeries: (seriesId: string) => void;
  onOpenAnimeAniList: (id: number) => void;
  onOpenStudio?: (studio: StudioDossierTarget) => void;
  activities?: ActivityItem[];
  activityDateOverrides?: ActivityDateOverridesMap;
  manualWatchEntries?: ManualWatchEntriesMap;
  animeRatings?: Record<string, Record<string, number>>;
  readOnly?: boolean;
  viewStateScope?: string;
}

export const AnimeWorkspace = memo(function AnimeWorkspace({
  animeEntries,
  animeLastSync,
  watchEvents,
  animeGroups,
  animeMetadata,
  animeCoverCache: syncedCoverCache,
  onUpdateAnimeCoverCache,
  aliases,
  bannerPref,
  onSaveBanner,
  onUploadBanner,
  onOpenAnimeSeries,
  onOpenAnimeAniList,
  onOpenStudio,
  activities = [],
  activityDateOverrides = {},
  manualWatchEntries = {},
  animeRatings = {},
  readOnly = false,
  viewStateScope,
}: AnimeWorkspaceProps) {
  const initialViewState = useMemo(
    () => readWorkspaceViewState(viewStateScope, 'animes'),
    [viewStateScope],
  );
  const initialFilters = initialViewState?.filters ?? {};

  const latestActivityByMediaId = useMemo(
    () => buildLatestActivityByMediaId(activities),
    [activities],
  );
  const [sourceTab, setSourceTab] = useState<'all' | 'anilist' | 'crunchyroll'>(() => {
    const saved = initialFilters.sourceTab;
    return saved === 'all' || saved === 'anilist' || saved === 'crunchyroll' ? saved : 'all';
  });
  const [layout, setLayout] = useState<LayoutMode>(() => {
    if (readOnly) return 'large';
    try {
      const saved = localStorage.getItem('atlas-anime-layout');
      if (saved === 'compact' || saved === 'medium' || saved === 'large' || saved === 'list') {
        return saved;
      }
    } catch {
      // ignore
    }
    return 'large';
  });

  const [query, setQuery] = useState(() =>
    typeof initialFilters.query === 'string' ? initialFilters.query : '',
  );
  const [yearFilter, setYearFilter] = useState(() =>
    typeof initialFilters.yearFilter === 'string' ? initialFilters.yearFilter : 'all',
  );
  const [statusFilter, setStatusFilter] = useState(() =>
    typeof initialFilters.statusFilter === 'string' ? initialFilters.statusFilter : 'all',
  );
  const [genreFilter, setGenreFilter] = useState(() =>
    typeof initialFilters.genreFilter === 'string' ? initialFilters.genreFilter : '',
  );
  const [studioFilter, setStudioFilter] = useState(() =>
    typeof initialFilters.studioFilter === 'string' ? initialFilters.studioFilter : '',
  );
  const [formatFilter, setFormatFilter] = useState(() =>
    typeof initialFilters.formatFilter === 'string' ? initialFilters.formatFilter : '',
  );
  const [publicationFilter, setPublicationFilter] = useState(() =>
    typeof initialFilters.publicationFilter === 'string' ? initialFilters.publicationFilter : '',
  );
  const [tagFilter, setTagFilter] = useState(() =>
    typeof initialFilters.tagFilter === 'string' ? initialFilters.tagFilter : '',
  );
  const [ratingFilter, setRatingFilter] = useState(() =>
    typeof initialFilters.ratingFilter === 'string' ? initialFilters.ratingFilter : '',
  );
  const [platformFilter, setPlatformFilter] = useState(() =>
    typeof initialFilters.platformFilter === 'string' ? initialFilters.platformFilter : 'all',
  );
  const [showShortsSection, setShowShortsSection] = useState(false);
  const [sort, setSort] = useState<CanonicalSortKey>(() =>
    normalizeSortKey(initialFilters.sort, 'recent'),
  );
  const [visibleLimit, setVisibleLimit] = useState(() =>
    typeof initialViewState?.visibleLimit === 'number' && initialViewState.visibleLimit >= 48
      ? initialViewState.visibleLimit
      : 48,
  );
  const [expandedSeries, setExpandedSeries] = useState<string | null>(() =>
    typeof initialViewState?.expandedSeries === 'string' ? initialViewState.expandedSeries : null,
  );
  const [showMoreFilters, setShowMoreFilters] = useState(() =>
    Boolean(initialViewState?.showMoreFilters),
  );

  const viewStateRef = useRef({
    filters: {} as Record<string, string | boolean>,
    visibleLimit,
    expandedSeries,
    showMoreFilters,
  });
  viewStateRef.current = {
    filters: {
      sourceTab,
      query,
      yearFilter,
      statusFilter,
      genreFilter,
      studioFilter,
      formatFilter,
      publicationFilter,
      tagFilter,
      ratingFilter,
      platformFilter,
      sort,
    },
    visibleLimit,
    expandedSeries,
    showMoreFilters,
  };

  useEffect(() => {
    if (!viewStateScope) return;
    saveWorkspaceViewState(viewStateScope, 'animes', {
      filters: viewStateRef.current.filters,
      visibleLimit,
      expandedSeries,
      showMoreFilters,
    });
  }, [
    viewStateScope,
    sourceTab,
    query,
    yearFilter,
    statusFilter,
    genreFilter,
    studioFilter,
    formatFilter,
    publicationFilter,
    tagFilter,
    ratingFilter,
    platformFilter,
    sort,
    visibleLimit,
    expandedSeries,
    showMoreFilters,
  ]);

  useLayoutEffect(() => {
    const pendingY = consumePendingScrollRestore(viewStateScope, 'animes');
    if (pendingY !== null) {
      return scheduleWindowScrollRestore(pendingY);
    }
    return undefined;
  }, [viewStateScope]);

  const [localCoverCache, setLocalCoverCache] = useState<Record<string, AnimeCoverCacheItem>>(() =>
    readOnly ? {} : readAnimeCoverCache(),
  );
  const coverCache = syncedCoverCache ?? (readOnly ? {} : localCoverCache);
  const attemptedGroupLookupRef = useRef<Set<string>>(new Set());
  const attemptedSeriesTotalRef = useRef<Set<string>>(new Set());
  const attemptedExternalMetaRef = useRef<Set<number>>(new Set());
  const [seriesTotalTick, setSeriesTotalTick] = useState(0);
  const [lookupTick, setLookupTick] = useState(0);
  const [externalMetaTick, setExternalMetaTick] = useState(0);
  const [externalMetaCache, setExternalMetaCache] = useState<Record<number, CachedAnimeExternalMeta>>(() =>
    readOnly ? {} : readCachedAnimeExternalMeta(),
  );
  const jellyfinServerUrl = useMemo(
    () => (readOnly ? null : loadSavedJellyfinSession()?.serverUrl || null),
    [readOnly],
  );
  const plexServerUrl = useMemo(
    () => (readOnly ? null : loadSavedPlexSession()?.serverUrl || null),
    [readOnly],
  );
  const [jellyfinCatalog, setJellyfinCatalog] = useState<JellyfinCatalogItem[]>(() =>
    readOnly ? [] : readJellyfinCatalogCache(loadSavedJellyfinSession()?.serverUrl || null).items,
  );

  const ambiguousTitleKeys = useMemo(
    () => buildAmbiguousMediaTitleKeys(animeEntries, aliases),
    [animeEntries, aliases],
  );

  const matchedEntryByGroupId = useMemo(() => {
    const map = new Map<string, LibraryEntry | null>();
    for (const g of animeGroups) {
      map.set(
        g.id,
        resolveMatchedAnimeEntryForGroup(
          g,
          animeEntries,
          aliases,
          animeMetadata[g.id],
          coverCache[g.id],
        ),
      );
    }
    return map;
  }, [animeGroups, animeEntries, animeMetadata, aliases, coverCache]);

  const availablePlatforms = useMemo(() => {
    const counts = new Map<string, number>();
    for (const g of animeGroups) {
      const seenInGroup = new Set<string>();
      for (const r of g.rows) {
        const key = (r.provider || 'crunchyroll').trim().toLowerCase();
        if (!key || seenInGroup.has(key)) continue;
        seenInGroup.add(key);
        counts.set(key, (counts.get(key) || 0) + 1);
      }
    }
    const order = ['crunchyroll', 'jellyfin', 'plex', 'netflix', 'primevideo', 'disneyplus', 'max'];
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
  }, [animeGroups]);

  const streamingByAniListId = useMemo(() => {
    const map = new Map<
      number,
      {
        watchedCount: number;
        providers: string[];
        groups: AnimeSeriesGroup[];
        latestDate: string;
        latestDateTs: number;
      }
    >();
    const grouped = new Map<number, AnimeSeriesGroup[]>();
    for (const g of animeGroups) {
      const matched = matchedEntryByGroupId.get(g.id);
      if (!matched) continue;
      const list = grouped.get(matched.anilist_id) ?? [];
      list.push(g);
      grouped.set(matched.anilist_id, list);
    }
    const entryById = new Map<number, LibraryEntry>();
    for (const e of animeEntries) entryById.set(e.anilist_id, e);
    for (const [id, groupsList] of grouped.entries()) {
      const rows = groupsList.flatMap((g) => g.rows);
      const providers = [...new Set(rows.map((r) => formatWatchProviderLabel(r.provider)))];
      let latestDate = '';
      for (const g of groupsList) {
        if (g.latestDate && g.latestDate > latestDate) latestDate = g.latestDate;
      }
      const latestDateTs = getEffectiveActivityTimestamp({ rows });
      const primaryGroupTitle = groupsList[0]?.title || null;
      const entry = entryById.get(id);
      const watchedCount = entry
        ? countStreamingEpisodesForAniListEntry({
            entry,
            groups: groupsList,
            groupTitle: primaryGroupTitle,
          }).count
        : countUniqueCompletedEpisodes(rows, {
            excludeMoviesAndSpecials: true,
            groupTitle: primaryGroupTitle,
          }).count;
      map.set(id, {
        watchedCount,
        providers,
        groups: groupsList,
        latestDate,
        latestDateTs,
      });
    }
    return map;
  }, [animeGroups, matchedEntryByGroupId, animeEntries]);

  const jellyfinMatchByAniListId = useMemo(() => {
    const map = new Map<number, JellyfinCatalogItem>();
    if (!jellyfinCatalog.length || !jellyfinServerUrl) return map;
    for (const e of animeEntries) {
      const m = e.media;
      const titles = [
        resolveMediaTitle(m, aliases),
        m.title?.english,
        m.title?.romaji,
        ...(m.synonyms || []),
      ];
      const year = m.seasonYear || m.startDate?.year || null;
      const preferredType = String(m.format || '').toUpperCase() === 'MOVIE' ? 'Movie' : 'Series';
      const match = findJellyfinCatalogMatch(titles, year, jellyfinCatalog, preferredType);
      if (match) map.set(e.anilist_id, match);
    }
    return map;
  }, [animeEntries, jellyfinCatalog, jellyfinServerUrl, aliases]);

  const directLinksByAniListId = useMemo(() => {
    const map = new Map<number, WatchLinkItem[]>();
    for (const e of animeEntries) {
      const m = e.media;
      const name = resolveMediaTitle(m, aliases);
      const streamingInfo = streamingByAniListId.get(e.anilist_id);
      const extLinks = m.externalLinks?.length
        ? m.externalLinks
        : externalMetaCache[e.anilist_id]?.externalLinks;
      const links = buildAniListAnimeExternalLinks({
        title: name,
        matchedGroups: streamingInfo?.groups || [],
        externalLinks: extLinks,
        jellyfinServerUrl,
        jellyfinCatalogMatch: jellyfinMatchByAniListId.get(e.anilist_id) || null,
        plexServerUrl,
      });
      if (links.length > 0) map.set(e.anilist_id, links);
    }
    return map;
  }, [
    animeEntries,
    aliases,
    streamingByAniListId,
    externalMetaCache,
    jellyfinServerUrl,
    jellyfinMatchByAniListId,
    plexServerUrl,
  ]);

  const inheritedLinksByAniListId = useMemo(
    () =>
      buildFranchiseStreamingLinksMap({
        animeEntries,
        directLinksByAniListId,
        externalMetaById: externalMetaCache,
        aliases,
      }),
    [animeEntries, directLinksByAniListId, externalMetaCache, aliases],
  );

  // Load/refresh real Jellyfin library catalog once if connected (silent on CORS/network errors)
  useEffect(() => {
    if (readOnly) return;
    const session = loadSavedJellyfinSession();
    if (!session) return;
    const cached = readJellyfinCatalogCache(session.serverUrl);
    if (cached.fresh) {
      if (cached.items.length && !jellyfinCatalog.length) {
        setJellyfinCatalog(cached.items);
      }
      return;
    }
    let cancelled = false;
    fetchJellyfinCatalog(session)
      .then((items) => {
        if (!cancelled && items.length) {
          setJellyfinCatalog(items);
        }
      })
      .catch(() => {
        // silent on CORS/expired token; user can reconnect in Importar
      });
    return () => {
      cancelled = true;
    };
  }, [readOnly, jellyfinCatalog.length]);

  // Progressive backfill for AniList externalLinks + franchise relations on existing entries
  useEffect(() => {
    if (readOnly || !animeEntries.length) return;
    const missing = animeEntries
      .filter((e) => {
        if (e.media.externalLinks !== undefined && e.media.relations?.edges?.length) return false;
        if (externalMetaCache[e.anilist_id]) return false;
        if (attemptedExternalMetaRef.current.has(e.anilist_id)) return false;
        return true;
      })
      .map((e) => e.anilist_id);

    if (!missing.length) return;
    const batch = missing.slice(0, 50);
    const hasMore = missing.length > batch.length;
    for (const id of batch) attemptedExternalMetaRef.current.add(id);

    let cancelled = false;
    let timerId: number | undefined;
    batchFetchAnimeStreamingAndRelations(batch)
      .then((fetched) => {
        if (cancelled || !fetched.size) return;
        setExternalMetaCache((prev) => {
          const next = { ...prev };
          for (const [id, meta] of fetched.entries()) {
            next[id] = meta;
          }
          return next;
        });
      })
      .catch(() => {
        // silent; will retry next session
      })
      .finally(() => {
        if (!cancelled && hasMore) {
          timerId = window.setTimeout(() => setExternalMetaTick((t) => t + 1), 800);
        }
      });

    return () => {
      cancelled = true;
      if (timerId) window.clearTimeout(timerId);
    };
  }, [readOnly, animeEntries, externalMetaCache, externalMetaTick]);

  useEffect(() => {
    if (readOnly) return;
    try {
      localStorage.setItem('atlas-anime-layout', layout);
    } catch {
      // ignore
    }
  }, [readOnly, layout]);

  // Enrich Crunchyroll/Jellyfin series covers & metadata progressively, reusing local animeEntries first
  useEffect(() => {
    if (readOnly || !animeGroups.length) return;
    const candidates = animeGroups.filter((g) => {
      const candidateTitle = animeMetadata[g.id]?.customTitle?.trim() || g.title;
      if (isUnidentifiedWatchTitle(candidateTitle)) return false;
      if (matchedEntryByGroupId.get(g.id)) return false;
      if (attemptedGroupLookupRef.current.has(g.id)) return false;
      const cached = coverCache[g.id];
      if (!cached) return true;
      if (
        !cached.unmatched &&
        !isCompatibleCachedAnimeMatch(candidateTitle, cached.title, aliases)
      ) {
        return true;
      }
      return false;
    });
    const missing = candidates.slice(0, 4);
    if (!missing.length) return;
    const hasMore = candidates.length > missing.length;

    for (const g of missing) attemptedGroupLookupRef.current.add(g.id);

    let cancelled = false;
    let timerId: number | undefined;
    const queryTitles = missing.map((g) => animeMetadata[g.id]?.customTitle?.trim() || g.title);
    batchLookupAnimeCovers(queryTitles)
      .then((res) => {
        if (cancelled) return;
        const patch: Record<string, AnimeCoverCacheItem> = {};
        for (let i = 0; i < missing.length; i++) {
          const g = missing[i];
          const qTitle = queryTitles[i];
          const candidatesList = res[qTitle] || [];
          const match = findBestAniListCandidate(
            qTitle,
            candidatesList,
            aliases,
            inferGroupSingleSeason(g.rows),
            extractGroupYearHint(g, qTitle),
            extractGroupMaxEpisodeHint(g.rows),
          );
          if (match) {
            patch[g.id] = {
              url: match.coverImage?.extraLarge || match.coverImage?.large || null,
              bannerImage: match.bannerImage || undefined,
              id: match.id,
              title: resolveMediaTitle(match, aliases),
              averageScore: match.averageScore ?? null,
              genres: match.genres || undefined,
              studios: (() => {
                const st = extractAniListStudioNames(match, 6);
                return st.length > 0 ? st : undefined;
              })(),
              format: match.format || undefined,
              seasonYear: match.seasonYear || undefined,
              status: match.status || undefined,
              episodes: match.episodes ?? null,
              nextAiringEpisode: match.nextAiringEpisode ?? null,
              popularity: match.popularity || undefined,
              siteUrl: match.siteUrl || undefined,
              matcherVersion: ANIME_MATCHER_VERSION,
            };
          } else {
            patch[g.id] = {
              url: null,
              averageScore: null,
              unmatched: true,
              matcherVersion: ANIME_MATCHER_VERSION,
            };
          }
        }
        if (onUpdateAnimeCoverCache) {
          onUpdateAnimeCoverCache(patch);
        } else if (!readOnly) {
          setLocalCoverCache((prev) => {
            const next = { ...prev, ...patch };
            writeAnimeCoverCache(next);
            return next;
          });
        }
      })
      .catch(() => {
        // silent fallback to episode thumbnails
      })
      .finally(() => {
        if (!cancelled && hasMore) {
          timerId = window.setTimeout(() => setLookupTick((t) => t + 1), 900);
        }
      });

    return () => {
      cancelled = true;
      if (timerId) window.clearTimeout(timerId);
    };
  }, [readOnly, animeGroups, coverCache, matchedEntryByGroupId, animeMetadata, aliases, onUpdateAnimeCoverCache, lookupTick]);

  // Progressive whole-series episode total lookup for multi-season Crunchyroll/Jellyfin series
  useEffect(() => {
    if (readOnly || !animeGroups.length) return;
    const candidates = animeGroups.filter((g) => {
      if (inferGroupSingleSeason(g.rows) != null) return false;
      if ((animeMetadata[g.id]?.seriesEpisodes ?? 0) > 0) return false;
      if ((coverCache[g.id]?.seriesEpisodes ?? 0) > 0) return false;
      if (attemptedSeriesTotalRef.current.has(g.id)) return false;
      const aniId =
        animeMetadata[g.id]?.anilistId ??
        matchedEntryByGroupId.get(g.id)?.anilist_id ??
        (!coverCache[g.id]?.unmatched ? coverCache[g.id]?.id : undefined);
      return Boolean(aniId);
    });
    const targets = candidates.slice(0, 6);
    if (!targets.length) return;
    const hasMoreTargets = candidates.length > targets.length;

    for (const g of targets) attemptedSeriesTotalRef.current.add(g.id);
    let cancelled = false;
    let timerId: number | undefined;
    Promise.all(
      targets.map(async (g) => {
        const aniId =
          animeMetadata[g.id]?.anilistId ??
          matchedEntryByGroupId.get(g.id)?.anilist_id ??
          coverCache[g.id]?.id;
        if (!aniId) return null;
        const total = await fetchMainlineSeriesEpisodes(aniId).catch(() => null);
        return total && total > 0 ? { g, aniId, total } : null;
      }),
    )
      .then((results) => {
        if (cancelled) return;
        const patch: Record<string, AnimeCoverCacheItem> = {};
        for (const r of results) {
          if (!r) continue;
          const base = coverCache[r.g.id] || {
            url: null,
            id: r.aniId,
            matcherVersion: ANIME_MATCHER_VERSION,
          };
          patch[r.g.id] = { ...base, id: r.aniId, seriesEpisodes: r.total };
        }
        if (!Object.keys(patch).length) return;
        if (onUpdateAnimeCoverCache) {
          onUpdateAnimeCoverCache(patch);
        } else if (!readOnly) {
          setLocalCoverCache((prev) => {
            const next = { ...prev, ...patch };
            writeAnimeCoverCache(next);
            return next;
          });
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled && hasMoreTargets) {
          timerId = window.setTimeout(() => setSeriesTotalTick((t) => t + 1), 600);
        }
      });
    return () => {
      cancelled = true;
      if (timerId) window.clearTimeout(timerId);
    };
  }, [readOnly, animeGroups, animeMetadata, coverCache, matchedEntryByGroupId, onUpdateAnimeCoverCache, seriesTotalTick]);

  const aniListFilterOptions = useMemo(() => {
    const sortAlpha = (arr: string[]) =>
      [...new Set(arr.filter(Boolean))].sort((a, b) => collator.compare(a, b));
    const observedPubs = animeEntries.map((e) => publicationLabel(e.media.status));
    const publications = [
      ...PUBLICATION_FILTER_OPTIONS,
      ...sortAlpha(observedPubs).filter(
        (v) => !(PUBLICATION_FILTER_OPTIONS as readonly string[]).includes(v),
      ),
    ];
    return {
      genres: sortAlpha(animeEntries.flatMap((e) => e.media.genres || [])),
      studios: collectStudioFilterOptions([
        ...animeEntries.map((e) => extractAniListStudioNames(e.media, 8)),
        ...animeGroups.map((g) => coverCache[g.id]?.studios || []),
      ]),
      formats: sortAlpha(animeEntries.map((e) => e.media.format || 'Não informado')),
      publications,
      tags: sortAlpha(animeEntries.flatMap((e) => (e.media.tags || []).map((t) => t.name))),
      years: [
        ...new Set(
          animeEntries
            .map((e) => String(e.media.seasonYear || e.media.startDate?.year || ''))
            .filter(Boolean),
        ),
      ].sort((a, b) => b.localeCompare(a)),
    };
  }, [animeEntries, animeGroups, coverCache]);

  const crunchyYears = useMemo(
    () =>
      [...new Set(watchEvents.map((r) => (r.date || '').slice(0, 4)).filter(Boolean))].sort((a, b) =>
        b.localeCompare(a),
      ),
    [watchEvents],
  );

  const resolveStreamingGroupStatus = (g: AnimeSeriesGroup): 'COMPLETED' | 'CURRENT' | 'PLANNING' => {
    const matchedMedia = matchedEntryByGroupId.get(g.id)?.media;
    const rawCached = coverCache[g.id];
    const effectiveMeta = resolveEffectiveAnimeMetadata(g.rows, animeMetadata[g.id], matchedMedia, rawCached);
    const model = computeAnimeWatchProgress(g.rows, effectiveMeta, {
      groupTitle: animeMetadata[g.id]?.customTitle?.trim() || rawCached?.title || g.title,
    });
    if (model.complete) return 'COMPLETED';
    if ((model.amount ?? 0) === 0) return 'PLANNING';
    return 'CURRENT';
  };

  const resolveAnimeRecentTs = (entry: LibraryEntry): number => {
    const matchedGroups = streamingByAniListId.get(entry.anilist_id)?.groups;
    const rows = matchedGroups ? matchedGroups.flatMap((g) => g.rows) : undefined;
    const baseTs = getEffectiveActivityTimestamp({
      entry,
      rows,
      latestActivityByMediaId,
    });
    const override = activityDateOverrides[buildActivityDateOverrideKeyForAnime(entry.anilist_id)];
    return applyActivityDateOverride({ baseTs, override }).ts;
  };

  const resolveAnimeGroupRecentTs = (group: AnimeSeriesGroup): number => {
    const baseTs = getEffectiveActivityTimestamp({ group });
    const override = activityDateOverrides[buildActivityDateOverrideKeyForGroup(group.id)];
    return applyActivityDateOverride({ baseTs, override }).ts;
  };

  const personalScoreOfEntry = (entry?: LibraryEntry | null): number | null => {
    if (!entry) return null;
    const crit = getCriticalMean(animeRatings[String(entry.anilist_id)]);
    if (crit !== null && crit > 0) return crit;
    return entry.score > 0 ? entry.score : null;
  };

  const groupYearOf = (group: AnimeSeriesGroup): number | null => {
    const matched = matchedEntryByGroupId.get(group.id)?.media;
    const fromMedia = matched?.seasonYear || matched?.startDate?.year;
    if (fromMedia && Number.isFinite(fromMedia)) return fromMedia;
    const fromCache = coverCache[group.id]?.seasonYear;
    if (fromCache && Number.isFinite(fromCache)) return fromCache;
    const yearsArr = [...group.years].map(Number).filter((y) => Number.isFinite(y) && y > 0);
    return yearsArr.length ? Math.max(...yearsArr) : null;
  };

  const compareGroupsBySort = (
    a: AnimeSeriesGroup,
    b: AnimeSeriesGroup,
    titleA: string,
    titleB: string,
  ): number => {
    if (sort === 'personal') {
      return compareOptionalNumberDesc(
        personalScoreOfEntry(matchedEntryByGroupId.get(a.id)),
        personalScoreOfEntry(matchedEntryByGroupId.get(b.id)),
        titleA,
        titleB,
      );
    }
    if (sort === 'public') {
      const scoreA =
        matchedEntryByGroupId.get(a.id)?.media.averageScore ?? coverCache[a.id]?.averageScore ?? null;
      const scoreB =
        matchedEntryByGroupId.get(b.id)?.media.averageScore ?? coverCache[b.id]?.averageScore ?? null;
      return compareOptionalNumberDesc(scoreA, scoreB, titleA, titleB);
    }
    if (sort === 'popular') {
      const popA =
        matchedEntryByGroupId.get(a.id)?.media.popularity ?? coverCache[a.id]?.popularity ?? null;
      const popB =
        matchedEntryByGroupId.get(b.id)?.media.popularity ?? coverCache[b.id]?.popularity ?? null;
      return compareOptionalNumberDesc(popA, popB, titleA, titleB);
    }
    if (sort === 'count') {
      const countA = a.uniqueEpisodeCount || a.rows.length;
      const countB = b.uniqueEpisodeCount || b.rows.length;
      return compareOptionalNumberDesc(countA, countB, titleA, titleB);
    }
    if (sort === 'year') {
      return compareOptionalNumberDesc(groupYearOf(a), groupYearOf(b), titleA, titleB);
    }
    if (sort === 'recent') {
      return compareByActivityTimestampDesc(
        resolveAnimeGroupRecentTs(a),
        resolveAnimeGroupRecentTs(b),
        a.id,
        b.id,
      );
    }
    return collator.compare(titleA, titleB);
  };

  const filteredCrunchyGroups = useMemo(() => {
    const titleOf = (g: AnimeSeriesGroup) =>
      resolveWatchGroupTitle(
        g,
        animeMetadata[g.id],
        matchedEntryByGroupId.get(g.id)?.media,
        coverCache[g.id],
        aliases,
      );
    return animeGroups
      .filter((g) => {
        const matchedEntry = matchedEntryByGroupId.get(g.id);
        const localMedia = matchedEntry?.media;
        const cached = coverCache[g.id];
        if (!matchedEntry && isAnimeShortOrExtraGroup(g, cached, animeMetadata[g.id])) {
          return false;
        }
        const genres = localMedia?.genres || cached?.genres || [];
        const studios = [
          ...(localMedia ? extractAniListStudioNames(localMedia, 8) : []),
          ...(cached?.studios || []),
        ];
        const displayTitle = titleOf(g);
        const stateOk =
          statusFilter === 'all' ||
          (statusFilter === 'complete' && g.rows.every((r) => r.completed === true)) ||
          (statusFilter === 'partial' && g.rows.some((r) => r.completed !== true));
        const yearOk = yearFilter === 'all' || g.years.has(yearFilter);
        const genreOk = !genreFilter || genres.includes(genreFilter);
        const studioOk = !studioFilter || matchesStudioFilter(studioFilter, studios);
        const platformOk =
          platformFilter === 'all' ||
          g.rows.some((r) => (r.provider || 'crunchyroll').trim().toLowerCase() === platformFilter);
        const queryOk = matchesSearch(query, [displayTitle, g.title, ...genres, ...studios]);
        return stateOk && yearOk && genreOk && studioOk && platformOk && queryOk;
      })
      .sort((a, b) => compareGroupsBySort(a, b, titleOf(a), titleOf(b)));
  }, [animeGroups, matchedEntryByGroupId, coverCache, animeMetadata, animeRatings, aliases, statusFilter, yearFilter, genreFilter, studioFilter, platformFilter, query, sort, activityDateOverrides]);

  const unmatchedStreamingAll = useMemo(
    () =>
      animeGroups.filter(
        (g) =>
          !matchedEntryByGroupId.get(g.id) &&
          !isAnimeShortOrExtraGroup(g, coverCache[g.id], animeMetadata[g.id]),
      ),
    [animeGroups, matchedEntryByGroupId, coverCache, animeMetadata],
  );

  const unmatchedShortExtras = useMemo(
    () =>
      animeGroups.filter(
        (g) =>
          !matchedEntryByGroupId.get(g.id) &&
          isAnimeShortOrExtraGroup(g, coverCache[g.id], animeMetadata[g.id]),
      ),
    [animeGroups, matchedEntryByGroupId, coverCache, animeMetadata],
  );

  const unmatchedStreamingGroups = useMemo(() => {
    const titleOf = (g: AnimeSeriesGroup) =>
      resolveWatchGroupTitle(
        g,
        animeMetadata[g.id],
        undefined,
        coverCache[g.id],
        aliases,
      );
    // If AniList-only advanced filters are active, streaming-only items without AniList entry don't match them
    if (formatFilter || publicationFilter || tagFilter || ratingFilter) return [];
    return unmatchedStreamingAll
      .filter((g) => {
        const cached = coverCache[g.id];
        const genres = cached?.genres || [];
        const studios = cached?.studios || [];
        const displayTitle = titleOf(g);
        const yearOk = yearFilter === 'all' || g.years.has(yearFilter);
        const genreOk = !genreFilter || genres.includes(genreFilter);
        const studioOk = !studioFilter || matchesStudioFilter(studioFilter, studios);
        const platformOk =
          platformFilter === 'all' ||
          g.rows.some((r) => (r.provider || 'crunchyroll').trim().toLowerCase() === platformFilter);
        const queryOk = matchesSearch(query, [displayTitle, g.title, ...genres, ...studios]);
        const effStatus = resolveStreamingGroupStatus(g);
        const statusOk = statusFilter === 'all' || statusFilter === effStatus;
        return yearOk && genreOk && studioOk && platformOk && queryOk && statusOk;
      })
      .sort((a, b) => compareGroupsBySort(a, b, titleOf(a), titleOf(b)));
  }, [
    unmatchedStreamingAll,
    coverCache,
    animeMetadata,
    animeRatings,
    aliases,
    yearFilter,
    genreFilter,
    studioFilter,
    formatFilter,
    publicationFilter,
    tagFilter,
    ratingFilter,
    platformFilter,
    query,
    statusFilter,
    sort,
    activityDateOverrides,
  ]);

  const filteredAniListAnimes = useMemo(() => {
    const hasQuery = Boolean(query.trim());
    return animeEntries
      .filter((e) => {
        const m = e.media;
        const manualOv = manualWatchEntries[`anilist:ANIME:${e.anilist_id}`];
        const watchedOverride = streamingByAniListId.get(e.anilist_id)?.watchedCount || 0;
        const pubTotal = publishedAnimeCount(m);
        const effProgress = Math.max(
          e.progress || 0,
          watchedOverride,
          manualOv?.episodesWatched ?? 0,
        );
        const effectiveStatus = manualOv?.status
          ? manualOv.status
          : resolveEffectiveAniListStatus({
              entryStatus: e.status,
              entryProgress: e.progress,
              effectiveProgress: effProgress,
              pubTotal,
              mediaStatus: m.status,
            });
        if (statusFilter !== 'all' && effectiveStatus !== statusFilter) return false;
        if (genreFilter && !(m.genres || []).includes(genreFilter)) return false;
        if (studioFilter && !matchesStudioFilter(studioFilter, extractAniListStudioNames(m, 8))) return false;
        if (formatFilter && (m.format || 'Não informado') !== formatFilter) return false;
        if (publicationFilter && publicationLabel(m.status) !== publicationFilter) return false;
        if (tagFilter && !(m.tags || []).some((t) => t.name === tagFilter)) return false;
        if (yearFilter !== 'all') {
          const yearStr = String(m.seasonYear || m.startDate?.year || '');
          if (yearStr !== yearFilter) return false;
        }
        if (ratingFilter) {
          const ratingOk =
            ratingFilter === 'rated'
              ? e.score > 0
              : ratingFilter === 'unrated'
                ? !(e.score > 0)
                : e.score >= Number(ratingFilter);
          if (!ratingOk) return false;
        }
        if (platformFilter !== 'all') {
          const platformOk = (streamingByAniListId.get(e.anilist_id)?.groups || []).some((g) =>
            g.rows.some((r) => (r.provider || 'crunchyroll').trim().toLowerCase() === platformFilter),
          );
          if (!platformOk) return false;
        }
        if (!hasQuery) return true;
        const title = resolveMediaTitle(m, aliases);
        const haystack = [
          title,
          m.title?.english,
          m.title?.romaji,
          m.title?.native,
          ...(m.synonyms || []),
          m.description,
          ...(m.genres || []),
          ...(m.genres || []).map(translateGenre),
          ...(m.tags || []).map((t) => t.name),
          ...(m.tags || []).map((t) => translateTag(t.name)),
          ...(m.studios?.nodes || []).map((s) => s.name),
          m.seasonYear || m.startDate?.year ? String(m.seasonYear || m.startDate?.year) : '',
        ];
        return matchesSearch(query, haystack);
      })
      .sort((a, b) => {
        const titleA = resolveMediaTitle(a.media, aliases);
        const titleB = resolveMediaTitle(b.media, aliases);
        if (sort === 'personal') {
          return compareOptionalNumberDesc(
            personalScoreOfEntry(a),
            personalScoreOfEntry(b),
            titleA,
            titleB,
          );
        }
        if (sort === 'public') {
          return compareOptionalNumberDesc(a.media.averageScore, b.media.averageScore, titleA, titleB);
        }
        if (sort === 'popular') {
          return compareOptionalNumberDesc(a.media.popularity, b.media.popularity, titleA, titleB);
        }
        if (sort === 'recent') {
          return compareByActivityTimestampDesc(
            resolveAnimeRecentTs(a),
            resolveAnimeRecentTs(b),
            a.anilist_id,
            b.anilist_id,
            getEntryFallbackUpdatedTs(a),
            getEntryFallbackUpdatedTs(b),
          );
        }
        if (sort === 'count') {
          const progA = Math.max(a.progress || 0, streamingByAniListId.get(a.anilist_id)?.watchedCount || 0);
          const progB = Math.max(b.progress || 0, streamingByAniListId.get(b.anilist_id)?.watchedCount || 0);
          return compareOptionalNumberDesc(progA, progB, titleA, titleB);
        }
        if (sort === 'year') {
          return compareOptionalNumberDesc(
            a.media.seasonYear || a.media.startDate?.year || null,
            b.media.seasonYear || b.media.startDate?.year || null,
            titleA,
            titleB,
          );
        }
        return collator.compare(titleA, titleB);
      });
  }, [
    animeEntries,
    animeRatings,
    streamingByAniListId,
    aliases,
    query,
    statusFilter,
    genreFilter,
    studioFilter,
    formatFilter,
    publicationFilter,
    tagFilter,
    yearFilter,
    ratingFilter,
    platformFilter,
    sort,
    latestActivityByMediaId,
    manualWatchEntries,
  ]);

  type UnifiedAnimeItem =
    | {
        kind: 'anilist';
        key: string;
        entry: LibraryEntry;
        sortTitle: string;
        recentTs: number;
        personalScore: number | null;
        publicScore: number | null;
        popularity: number;
        progressCount: number;
        yearNum: number | null;
      }
    | {
        kind: 'streaming';
        key: string;
        group: AnimeSeriesGroup;
        sortTitle: string;
        recentTs: number;
        personalScore: number | null;
        publicScore: number | null;
        popularity: number;
        progressCount: number;
        yearNum: number | null;
      };

  const unifiedAllItems = useMemo<UnifiedAnimeItem[]>(() => {
    const items: UnifiedAnimeItem[] = [];
    for (const entry of filteredAniListAnimes) {
      const m = entry.media;
      items.push({
        kind: 'anilist',
        key: `al-${entry.anilist_id}`,
        entry,
        sortTitle: resolveMediaTitle(m, aliases),
        recentTs: resolveAnimeRecentTs(entry),
        personalScore: personalScoreOfEntry(entry),
        publicScore: m.averageScore ?? null,
        popularity: Number(m.popularity) || 0,
        progressCount: Math.max(
          entry.progress || 0,
          streamingByAniListId.get(entry.anilist_id)?.watchedCount || 0,
        ),
        yearNum: m.seasonYear || m.startDate?.year || null,
      });
    }
    for (const group of unmatchedStreamingGroups) {
      const cached = coverCache[group.id];
      const recentTs = resolveAnimeGroupRecentTs(group);
      const yearsArr = [...group.years].map(Number).filter((y) => Number.isFinite(y) && y > 0);
      items.push({
        kind: 'streaming',
        key: `st-${group.id}`,
        group,
        sortTitle: resolveWatchGroupTitle(group, animeMetadata[group.id], undefined, cached, aliases),
        recentTs,
        personalScore: null,
        publicScore: cached?.averageScore != null ? Number(cached.averageScore) : null,
        popularity: Number(cached?.popularity) || 0,
        progressCount: group.uniqueEpisodeCount || group.rows.length,
        yearNum: cached?.seasonYear || (yearsArr.length ? Math.max(...yearsArr) : null),
      });
    }
    return items.sort((a, b) => {
      if (sort === 'personal') {
        return compareOptionalNumberDesc(a.personalScore, b.personalScore, a.sortTitle, b.sortTitle);
      }
      if (sort === 'public') {
        return compareOptionalNumberDesc(a.publicScore, b.publicScore, a.sortTitle, b.sortTitle);
      }
      if (sort === 'popular') {
        return compareOptionalNumberDesc(a.popularity, b.popularity, a.sortTitle, b.sortTitle);
      }
      if (sort === 'recent') {
        const idA = a.kind === 'anilist' ? a.entry.anilist_id : a.group.id;
        const idB = b.kind === 'anilist' ? b.entry.anilist_id : b.group.id;
        const fbA = a.kind === 'anilist' ? getEntryFallbackUpdatedTs(a.entry) : 0;
        const fbB = b.kind === 'anilist' ? getEntryFallbackUpdatedTs(b.entry) : 0;
        return compareByActivityTimestampDesc(a.recentTs, b.recentTs, idA, idB, fbA, fbB);
      }
      if (sort === 'count') {
        return compareOptionalNumberDesc(a.progressCount, b.progressCount, a.sortTitle, b.sortTitle);
      }
      if (sort === 'year') {
        return compareOptionalNumberDesc(a.yearNum, b.yearNum, a.sortTitle, b.sortTitle);
      }
      return collator.compare(a.sortTitle, b.sortTitle);
    });
  }, [filteredAniListAnimes, unmatchedStreamingGroups, aliases, streamingByAniListId, coverCache, animeMetadata, animeRatings, sort, latestActivityByMediaId, activityDateOverrides]);

  const bannerOptions: BannerOption[] = useMemo(() => {
    const fromAniList: BannerOption[] = animeEntries.slice(0, 25).map((e) => ({
      id: `anilist-${e.anilist_id}`,
      title: resolveMediaTitle(e.media, aliases),
      image: e.media.bannerImage || resolveCoverUrl(e.media),
      score: e.score || e.media.averageScore || 0,
    }));
    const fromCrunchy: BannerOption[] = animeGroups.slice(0, 25).map((g) => {
      const localMedia = matchedEntryByGroupId.get(g.id)?.media;
      return {
        id: g.id,
        title: resolveWatchGroupTitle(g, animeMetadata[g.id], localMedia, coverCache[g.id], aliases),
        image:
          localMedia?.bannerImage ||
          resolveCoverUrl(localMedia) ||
          coverCache[g.id]?.bannerImage ||
          coverCache[g.id]?.url ||
          getGroupLatestThumbnail(g.rows),
        score: Number(localMedia?.averageScore ?? coverCache[g.id]?.averageScore) || 0,
      };
    });
    return [...fromAniList, ...fromCrunchy].sort((a, b) => b.score - a.score);
  }, [animeEntries, animeGroups, matchedEntryByGroupId, coverCache, animeMetadata, aliases]);

  const totalWatchDone = useMemo(() => {
    let count = 0;
    for (const r of watchEvents) if (r.completed) count++;
    return count;
  }, [watchEvents]);

  const streamingTabLabel = useMemo(() => {
    if (availablePlatforms.length === 1) {
      return `${availablePlatforms[0].label} (${animeGroups.length})`;
    }
    return `Streaming (${animeGroups.length})`;
  }, [availablePlatforms, animeGroups.length]);

  const totalUnifiedCount = animeEntries.length + unmatchedStreamingAll.length;

  const anilistStatusTabs = useMemo(() => {
    const byStatus: Record<string, number> = {};
    for (const e of animeEntries) {
      const manualOv = manualWatchEntries[`anilist:ANIME:${e.anilist_id}`];
      const watchedOverride = streamingByAniListId.get(e.anilist_id)?.watchedCount || 0;
      const pubTotal = publishedAnimeCount(e.media);
      const effProgress = Math.max(
        e.progress || 0,
        watchedOverride,
        manualOv?.episodesWatched ?? 0,
      );
      const eff = manualOv?.status
        ? manualOv.status
        : resolveEffectiveAniListStatus({
            entryStatus: e.status,
            entryProgress: e.progress,
            effectiveProgress: effProgress,
            pubTotal,
            mediaStatus: e.media.status,
          });
      byStatus[eff] = (byStatus[eff] || 0) + 1;
    }
    if (sourceTab === 'all') {
      for (const g of unmatchedStreamingAll) {
        const eff = resolveStreamingGroupStatus(g);
        byStatus[eff] = (byStatus[eff] || 0) + 1;
      }
    }
    const baseTotal = sourceTab === 'all' ? totalUnifiedCount : animeEntries.length;
    return [
      { value: 'all', label: `Todos (${baseTotal})` },
      ...Object.entries(ANIME_STATUS_LABELS)
        .map(([code, label]) => ({
          value: code,
          label: `${label} (${byStatus[code] || 0})`,
          count: byStatus[code] || 0,
        }))
        .filter((x) => x.count > 0),
    ];
  }, [animeEntries, streamingByAniListId, sourceTab, unmatchedStreamingAll, totalUnifiedCount, animeMetadata, coverCache, manualWatchEntries]);

  const streamingStatusTabs = useMemo(() => {
    let complete = 0;
    let partial = 0;
    for (const g of animeGroups) {
      if (g.rows.every((r) => r.completed === true)) complete++;
      if (g.rows.some((r) => r.completed !== true)) partial++;
    }
    return [
      ['all', `Todos (${animeGroups.length})`],
      ['complete', `Concluídos (${complete})`],
      ['partial', `Pendentes (${partial})`],
    ] as const;
  }, [animeGroups]);

  function resetFilters() {
    setQuery('');
    setYearFilter('all');
    setStatusFilter('all');
    setGenreFilter('');
    setStudioFilter('');
    setFormatFilter('');
    setPublicationFilter('');
    setTagFilter('');
    setRatingFilter('');
    setPlatformFilter('all');
    setVisibleLimit(48);
  }

  return (
    <div className="space-y-6">
      <BannerHeader
        scope="animes"
        discreet
        compactEditButton
        eyebrow="ATLAS · ANIMES"
        title="Animes"
        preference={bannerPref}
        options={bannerOptions}
        onSavePreference={onSaveBanner}
        onUploadFile={onUploadBanner}
      />

      {/* Sub-tabs + KPI summary strip */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.07] pb-4">
        <div className="flex flex-wrap items-center gap-1 rounded-xl border border-white/[0.08] bg-[#111824] p-1">
          <button
            type="button"
            onClick={() => {
              setSourceTab('all');
              setStatusFilter('all');
              setVisibleLimit(48);
            }}
            className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
              sourceTab === 'all'
                ? 'bg-[#43c9bf] text-[#081314]'
                : 'text-[#9eb0c7] hover:text-white'
            }`}
          >
            Todos ({totalUnifiedCount})
          </button>
          <button
            type="button"
            onClick={() => {
              setSourceTab('anilist');
              setStatusFilter('all');
              setVisibleLimit(48);
            }}
            className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
              sourceTab === 'anilist'
                ? 'bg-[#43c9bf] text-[#081314]'
                : 'text-[#9eb0c7] hover:text-white'
            }`}
          >
            Coleção AniList ({animeEntries.length})
          </button>
          <button
            type="button"
            onClick={() => {
              setSourceTab('crunchyroll');
              setStatusFilter('all');
              setVisibleLimit(48);
            }}
            className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
              sourceTab === 'crunchyroll'
                ? 'bg-[#43c9bf] text-[#081314]'
                : 'text-[#9eb0c7] hover:text-white'
            }`}
          >
            {streamingTabLabel}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs text-[#7c8da5]">
          {animeLastSync && (
            <span className="tabular-nums">
              Última sync: {new Date(animeLastSync).toLocaleDateString('pt-BR')}
            </span>
          )}
        </div>
      </div>

      {/* Standardized KPI Summary Strip */}
      <section
        data-section="animes-summary"
        className="grid grid-cols-2 gap-3 sm:grid-cols-4"
      >
        {[
          { label: 'Total na aba', value: totalUnifiedCount, accent: 'text-white' },
          { label: 'Coleção AniList', value: animeEntries.length, accent: 'text-[#43c9bf]' },
          { label: 'Em streaming', value: animeGroups.length, accent: 'text-sky-300' },
          {
            label: 'Episódios registrados',
            value: totalWatchDone.toLocaleString('pt-BR'),
            accent: 'text-[#eab56b]',
          },
        ].map((card) => (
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

      {/* Streamlined Filter Bar */}
      <section className="space-y-3 rounded-2xl border border-white/[0.07] bg-[#111824] p-4 sm:p-5">
        {/* 1-click Status Tabs */}
        <div className="flex flex-wrap gap-1.5">
          {sourceTab !== 'crunchyroll'
            ? anilistStatusTabs.map((tab) => (
                <button
                  key={tab.value}
                  type="button"
                  onClick={() => {
                    setStatusFilter(tab.value);
                    setVisibleLimit(48);
                  }}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                    statusFilter === tab.value
                      ? 'bg-[#43c9bf] text-[#081314]'
                      : 'border border-white/10 bg-[#0b1019] text-[#9eb0c7] hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))
            : streamingStatusTabs.map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => {
                    setStatusFilter(value);
                    setVisibleLimit(48);
                  }}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                    statusFilter === value
                      ? 'bg-[#43c9bf] text-[#081314]'
                      : 'border border-white/10 bg-[#0b1019] text-[#9eb0c7] hover:text-white'
                  }`}
                >
                  {label}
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
                    ? 'bg-[#43c9bf] text-[#081314]'
                    : 'border border-white/10 bg-[#0b1019] text-[#9eb0c7] hover:text-white'
                }`}
              >
                {plat.label} ({plat.count})
              </button>
            ))}
          </div>
        )}

        {/* Primary Search + Sort + Mais filtros */}
        <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center">
          <input
            type="search"
            aria-label="Buscar animes"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setVisibleLimit(48);
            }}
            placeholder={
              sourceTab === 'crunchyroll'
                ? 'Buscar série em streaming (Crunchyroll, Jellyfin, Netflix…)…'
                : 'Buscar título, estúdio, gênero, tag ou sinopse…'
            }
            className="flex-1 rounded-lg border border-white/10 bg-[#090d14] px-3.5 py-2 text-xs text-white placeholder-[#687991] outline-none focus:border-[#43c9bf]"
          />

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Ordenar animes"
              value={sort}
              onChange={(e) => setSort(normalizeSortKey(e.target.value, 'recent'))}
              className="rounded-lg border border-white/10 bg-[#090d14] px-3 py-2 text-xs text-white"
            >
              <option value="recent">{SORT_OPTION_LABELS.anime.recent}</option>
              <option value="personal">{SORT_OPTION_LABELS.anime.personal}</option>
              <option value="public">{SORT_OPTION_LABELS.anime.public}</option>
              <option value="popular">{SORT_OPTION_LABELS.anime.popular}</option>
              <option value="count">{SORT_OPTION_LABELS.anime.count}</option>
              <option value="year">{SORT_OPTION_LABELS.anime.year}</option>
              <option value="alpha">{SORT_OPTION_LABELS.anime.alpha}</option>
            </select>

            {(() => {
              const activeAdvancedCount =
                sourceTab !== 'crunchyroll'
                  ? [
                      genreFilter,
                      studioFilter,
                      formatFilter,
                      publicationFilter,
                      yearFilter !== 'all' ? yearFilter : '',
                      tagFilter,
                      ratingFilter,
                    ].filter(Boolean).length
                  : [yearFilter !== 'all' ? yearFilter : '', genreFilter, studioFilter].filter(Boolean).length;
              return (
                <button
                  type="button"
                  aria-expanded={showMoreFilters}
                  onClick={() => setShowMoreFilters((v) => !v)}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition ${
                    showMoreFilters || activeAdvancedCount > 0
                      ? 'border-[#43c9bf]/50 bg-[#43c9bf]/15 text-[#43c9bf]'
                      : 'border-white/10 bg-[#090d14] text-[#cbd5e1] hover:border-white/25'
                  }`}
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Mais filtros</span>
                  {activeAdvancedCount > 0 && (
                    <span className="rounded bg-[#43c9bf] px-1.5 py-0.5 text-[10px] font-bold text-[#081314]">
                      {activeAdvancedCount}
                    </span>
                  )}
                </button>
              );
            })()}
          </div>
        </div>

        {showMoreFilters && (
          <div className="grid grid-cols-2 gap-2.5 border-t border-white/[0.06] pt-3 sm:grid-cols-3 lg:grid-cols-6">
            <select
              aria-label="Filtrar por gênero"
              value={genreFilter}
              onChange={(e) => setGenreFilter(e.target.value)}
              className="rounded-lg border border-white/10 bg-[#090d14] px-2.5 py-2 text-xs text-white"
            >
              <option value="">Todos os gêneros</option>
              {aniListFilterOptions.genres.map((g) => (
                <option key={g} value={g}>
                  {translateGenre(g)}
                </option>
              ))}
            </select>

            {aniListFilterOptions.studios.length > 0 && (
              <div className="flex items-center gap-1.5">
                <select
                  aria-label="Filtrar por estúdio"
                  value={studioFilter}
                  onChange={(e) => setStudioFilter(e.target.value)}
                  className="min-w-0 flex-1 rounded-lg border border-white/10 bg-[#090d14] px-2.5 py-2 text-xs text-white"
                >
                  <option value="">Todos os estúdios</option>
                  {aniListFilterOptions.studios.map((st) => (
                    <option key={st.key} value={st.name}>
                      {st.name} ({st.count})
                    </option>
                  ))}
                </select>
                {studioFilter && onOpenStudio && (
                  <button
                    type="button"
                    onClick={() => onOpenStudio({ name: studioFilter, kind: 'studio', source: 'anilist' })}
                    aria-label={`Abrir catálogo do estúdio ${studioFilter}`}
                    title={`Abrir janela de ${studioFilter}`}
                    className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-lg border border-[#43c9bf]/40 bg-[#43c9bf]/10 text-[#43c9bf] transition hover:bg-[#43c9bf]/20"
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
              {(sourceTab === 'crunchyroll' ? crunchyYears : aniListFilterOptions.years).map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>

            {sourceTab !== 'crunchyroll' && (
              <>
                <select
                  aria-label="Filtrar por formato"
                  value={formatFilter}
                  onChange={(e) => setFormatFilter(e.target.value)}
                  className="rounded-lg border border-white/10 bg-[#090d14] px-2.5 py-2 text-xs text-white"
                >
                  <option value="">Todos os formatos</option>
                  {aniListFilterOptions.formats.map((v) => (
                    <option key={v} value={v}>
                      {formatMediaFormatLabel(v)}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Filtrar por situação da obra"
                  value={publicationFilter}
                  onChange={(e) => setPublicationFilter(e.target.value)}
                  className="rounded-lg border border-white/10 bg-[#090d14] px-2.5 py-2 text-xs text-white"
                >
                  <option value="">Situação da obra</option>
                  {aniListFilterOptions.publications.map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Filtrar por tag"
                  value={tagFilter}
                  onChange={(e) => setTagFilter(e.target.value)}
                  className="rounded-lg border border-white/10 bg-[#090d14] px-2.5 py-2 text-xs text-white"
                >
                  <option value="">Todas as tags</option>
                  {aniListFilterOptions.tags.map((v) => (
                    <option key={v} value={v}>
                      {translateTag(v)}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Filtrar por nota"
                  value={ratingFilter}
                  onChange={(e) => setRatingFilter(e.target.value)}
                  className="rounded-lg border border-white/10 bg-[#090d14] px-2.5 py-2 text-xs text-white"
                >
                  <option value="">Qualquer nota</option>
                  <option value="rated">Apenas avaliados</option>
                  <option value="unrated">Sem avaliação</option>
                  <option value="9">Nota ≥ 9</option>
                  <option value="8">Nota ≥ 8</option>
                  <option value="7">Nota ≥ 7</option>
                </select>
              </>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex items-center gap-3">
            <p role="status" className="tabular-nums text-xs text-[#9eb0c7]">
              {sourceTab === 'all'
                ? `Mostrando ${Math.min(unifiedAllItems.length, visibleLimit)} de ${unifiedAllItems.length} animes`
                : sourceTab === 'crunchyroll'
                  ? `Mostrando ${Math.min(filteredCrunchyGroups.length, visibleLimit)} de ${filteredCrunchyGroups.length} animes`
                  : `Mostrando ${Math.min(filteredAniListAnimes.length, visibleLimit)} de ${filteredAniListAnimes.length} animes`}
            </p>
            {(query ||
              yearFilter !== 'all' ||
              statusFilter !== 'all' ||
              genreFilter ||
              studioFilter ||
              formatFilter ||
              publicationFilter ||
              tagFilter ||
              ratingFilter ||
              platformFilter !== 'all') && (
              <button
                type="button"
                onClick={resetFilters}
                className="text-xs font-medium text-[#43c9bf] hover:underline"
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
            ).map(([mode, label, shortLabel, Icon]) => (
              <button
                key={mode}
                type="button"
                aria-label={label}
                title={label}
                aria-pressed={layout === mode}
                onClick={() => setLayout(mode)}
                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition ${
                  layout === mode
                    ? 'bg-[#43c9bf] font-semibold text-[#081314]'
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

      {(() => {
        const standardGridClass =
          layout === 'list'
            ? 'grid grid-cols-1 gap-3'
            : layout === 'compact'
              ? 'grid grid-cols-2 gap-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6'
              : layout === 'medium'
                ? 'grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5'
                : 'grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4';

        const providerTextClass = (provider: string) =>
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

        const providerPillClass = (provider: string) =>
          provider === 'crunchyroll'
            ? 'border-[#f47521]/40 bg-[#f47521]/10 text-[#ffb074] hover:bg-[#f47521]/20'
            : provider === 'plex'
              ? 'border-[#e5a00d]/40 bg-[#e5a00d]/10 text-[#f7c95c] hover:bg-[#e5a00d]/20'
              : provider === 'netflix'
                ? 'border-rose-500/40 bg-rose-500/10 text-rose-200 hover:bg-rose-500/20'
                : provider === 'primevideo'
                  ? 'border-sky-400/40 bg-sky-400/10 text-sky-200 hover:bg-sky-400/20'
                  : provider === 'disneyplus'
                    ? 'border-indigo-400/40 bg-indigo-400/10 text-indigo-200 hover:bg-indigo-400/20'
                    : provider === 'max'
                      ? 'border-purple-400/40 bg-purple-400/10 text-purple-200 hover:bg-purple-400/20'
                      : 'border-violet-400/40 bg-violet-400/10 text-violet-200 hover:bg-violet-400/20';

        const renderAniListCard = (e: LibraryEntry, keyPrefix = 'al') => {
          const m = e.media;
          const manualOv = manualWatchEntries[`anilist:ANIME:${e.anilist_id}`];
          const baseName = resolveMediaTitle(m, aliases);
          const name = resolveMediaDisplayTitle(m, aliases, ambiguousTitleKeys);
          const streamingInfo = streamingByAniListId.get(e.anilist_id);
          const effectiveProgress = Math.max(
            e.progress || 0,
            streamingInfo?.watchedCount || 0,
            manualOv?.episodesWatched ?? 0,
          );
          const pubTotal = manualOv?.totalEpisodes && manualOv.totalEpisodes > 0
            ? manualOv.totalEpisodes
            : publishedAnimeCount(m);
          const effectiveStatus = manualOv?.status
            ? manualOv.status
            : resolveEffectiveAniListStatus({
                entryStatus: e.status,
                entryProgress: e.progress,
                effectiveProgress,
                pubTotal,
                mediaStatus: m.status,
              });
          const model = computeProgress(
            effectiveProgress,
            pubTotal,
            effectiveStatus === 'COMPLETED',
          );
          const studioLabel =
            m.studios?.nodes?.find((s) => s.isAnimationStudio)?.name ||
            m.studios?.nodes?.[0]?.name ||
            '';

          const pubText =
            m.status === 'FINISHED'
              ? 'Finalizado'
              : m.status === 'NOT_YET_RELEASED'
                ? 'Não lançado'
                : publicationLabel(m.status);
          const isHiatus = m.status === 'HIATUS';
          const isUnreleased = m.status === 'NOT_YET_RELEASED';
          const pubToneClass = isHiatus
            ? 'text-sky-300'
            : isUnreleased
              ? 'text-amber-300/90'
              : m.status === 'FINISHED'
                ? 'text-emerald-300/90'
                : m.status === 'CANCELLED'
                  ? 'text-rose-300/90'
                  : 'text-[#8d9fb6]';

          const extLinks = m.externalLinks?.length
            ? m.externalLinks
            : externalMetaCache[e.anilist_id]?.externalLinks;
          const watchLinks = buildAniListAnimeExternalLinks({
            title: baseName,
            matchedGroups: streamingInfo?.groups || [],
            externalLinks: extLinks,
            jellyfinServerUrl,
            jellyfinCatalogMatch: jellyfinMatchByAniListId.get(e.anilist_id) || null,
            plexServerUrl,
            inheritedLinks: inheritedLinksByAniListId.get(e.anilist_id) || [],
          });

          if (layout === 'list') {
            return (
              <article
                key={`${keyPrefix}-${e.anilist_id}`}
                className="flex flex-wrap items-center gap-3 rounded-xl border border-white/[0.07] bg-[#111824] p-3.5 transition hover:border-[#43c9bf]/50"
              >
                <button
                  type="button"
                  onClick={() => onOpenAnimeAniList(e.anilist_id)}
                  className="flex min-w-0 flex-1 items-center gap-4 text-left"
                >
                  <div className="h-24 w-16 shrink-0 overflow-hidden rounded-lg border border-white/10">
                    <MediaImage src={resolveCoverUrl(m)} alt={name} title={name} kind="anime" />
                  </div>
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex items-baseline justify-between gap-2">
                      <h3 className="truncate font-display text-sm font-semibold text-white">
                        {name}
                      </h3>
                      <span className="tabular-nums text-xs font-semibold text-[#eab56b]">
                        ★ {e.score > 0 ? e.score.toFixed(1) : '—'} · AniList {m.averageScore ?? '—'}
                      </span>
                    </div>
                    <p className="flex flex-wrap items-center gap-x-1.5 truncate text-xs text-[#9eb0c7]">
                      <span>
                        {studioLabel ? `${studioLabel} · ` : ''}
                        {formatMediaFormatLabel(m.format || 'TV')} · {m.seasonYear || m.startDate?.year || '—'} ·
                      </span>
                      <span className={`inline-flex items-center gap-1 font-medium ${pubToneClass}`}>
                        {isHiatus && <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />}
                        {`Lançamento: ${pubText}`}
                      </span>
                      {m.genres?.length ? <span>· {m.genres.slice(0, 3).map(translateGenre).join(' · ')}</span> : null}
                    </p>
                    <ProgressBar
                      model={model}
                      unit="episódios assistidos"
                      entryStatus={effectiveStatus}
                      publicationStatus={m.status}
                    />
                  </div>
                </button>
                {watchLinks.length > 0 && (
                  <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                    {watchLinks.map((wl) => {
                      const shortLabel =
                        wl.provider === 'crunchyroll' ? 'CR' : formatWatchProviderLabel(wl.provider);
                      return (
                        <a
                          key={`${e.anilist_id}-${wl.provider}`}
                          href={wl.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-semibold transition ${providerPillClass(wl.provider)}`}
                        >
                          {shortLabel}
                          <ExternalLink className="h-3 w-3" aria-hidden="true" />
                        </a>
                      );
                    })}
                  </div>
                )}
              </article>
            );
          }

          return (
            <article
              key={`${keyPrefix}-${e.anilist_id}`}
              className="group flex flex-col overflow-hidden rounded-xl border border-white/[0.07] bg-[#111824] transition hover:border-[#43c9bf]/50"
            >
              <button
                type="button"
                onClick={() => onOpenAnimeAniList(e.anilist_id)}
                className="flex flex-1 flex-col text-left"
              >
                <div className="aspect-[2/3] w-full overflow-hidden bg-[#0c121c]">
                  <MediaImage
                    src={resolveCoverUrl(m)}
                    alt={name}
                    title={name}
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
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span
                        title="Status na sua lista"
                        className={`truncate font-medium ${
                          effectiveStatus === 'COMPLETED' ? 'text-emerald-300' : 'text-[#43c9bf]'
                        }`}
                      >
                        {ANIME_STATUS_LABELS[effectiveStatus] || effectiveStatus}
                      </span>
                      {!(effectiveStatus === 'COMPLETED' && (m.status === 'FINISHED' || m.status === 'NOT_YET_RELEASED')) && (
                        <span
                          title="Situação de lançamento da obra"
                          className={`inline-flex shrink-0 items-center gap-1 text-[10px] font-medium opacity-85 ${pubToneClass}`}
                        >
                          {isHiatus && <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />}
                          {`Lançamento: ${pubText}`}
                        </span>
                      )}
                    </div>
                    <h3
                      className={`mt-0.5 line-clamp-2 font-display font-semibold text-white ${
                        layout === 'medium' || layout === 'compact' ? 'text-[13px]' : 'text-sm'
                      }`}
                    >
                      {name}
                    </h3>
                    {(layout === 'large' || layout === 'medium') && (
                      <p className="mt-1 truncate text-[11px] text-[#8d9fb6]">
                        {studioLabel || (m.genres || []).slice(0, 3).map(translateGenre).join(' · ') || formatMediaFormatLabel(m.format || 'TV')}
                      </p>
                    )}
                  </div>
                  <div className="space-y-2">
                    <ProgressBar
                      model={model}
                      unit="episódios"
                      entryStatus={effectiveStatus}
                      publicationStatus={m.status}
                      compact={layout === 'compact' || layout === 'medium'}
                    />
                    <div className="tabular-nums flex items-center justify-between border-t border-white/[0.06] pt-2 text-xs">
                      <span className="font-semibold text-[#eab56b]">
                        ★ {e.score > 0 ? e.score.toFixed(1) : '—'}
                      </span>
                      <span className="text-[#9eb0c7]">{m.averageScore ?? '—'}/100</span>
                    </div>
                  </div>
                </div>
              </button>
              <div className="flex min-h-[32px] flex-wrap items-center justify-between gap-1.5 border-t border-white/[0.06] bg-[#0b1019]/70 px-3 py-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  {watchLinks.map((wl) => (
                    <a
                      key={`${e.anilist_id}-${wl.provider}`}
                      href={wl.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={`inline-flex items-center gap-1 text-[11px] font-semibold hover:underline ${providerTextClass(wl.provider)}`}
                    >
                      {formatWatchProviderLabel(wl.provider)}
                      <ExternalLink className="h-3 w-3" aria-hidden="true" />
                    </a>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => onOpenAnimeAniList(e.anilist_id)}
                  className="ml-auto shrink-0 text-[11px] font-medium text-[#43c9bf] hover:underline"
                >
                  Episódios
                </button>
              </div>
            </article>
          );
        };

        const renderStreamingCard = (g: AnimeSeriesGroup, keyPrefix = 'st') => {
          const latest = g.rows.reduce<WatchEvent | null>(
            (best, cur) => (!best || (cur.date || '') > (best.date || '') ? cur : best),
            null,
          );
          const matchedMedia = matchedEntryByGroupId.get(g.id)?.media;
          const rawCached = coverCache[g.id];
          const explicitLinkId = animeMetadata[g.id]?.anilistId;
          const sameMatchedId = Boolean(
            rawCached?.id &&
              ((matchedMedia?.id && rawCached.id === matchedMedia.id) ||
                (explicitLinkId && rawCached.id === explicitLinkId)),
          );
          const isStaleTitleMismatch = Boolean(
            rawCached &&
              !rawCached.unmatched &&
              !sameMatchedId &&
              !isCompatibleCachedAnimeMatch(
                animeMetadata[g.id]?.customTitle?.trim() || g.title,
                rawCached.title,
                aliases,
                matchedMedia,
              ),
          );
          const cached = isStaleTitleMismatch ? undefined : rawCached;
          const displayTitle = resolveWatchGroupTitle(
            g,
            animeMetadata[g.id],
            matchedMedia,
            cached,
            aliases,
            ambiguousTitleKeys,
          );
          const coverUrl =
            resolveCoverUrl(matchedMedia) ||
            (cached?.url && isSafeHttpUrl(cached.url) ? cached.url : '') ||
            (matchedMedia ? '' : getGroupLatestThumbnail(g.rows));
          const aniScore = matchedMedia?.averageScore ?? cached?.averageScore;
          const genresText = (matchedMedia?.genres || cached?.genres || [])
            .slice(0, 2)
            .map(translateGenre)
            .join(' · ');
          const cachedForEpisodes =
            cached ??
            (rawCached &&
            !rawCached.unmatched &&
            ((rawCached.seriesEpisodes ?? 0) > 0 || (rawCached.episodes ?? 0) > 0) &&
            (!matchedMedia?.id || !rawCached.id || matchedMedia.id === rawCached.id)
              ? {
                  url: null,
                  id: rawCached.id,
                  status: rawCached.status,
                  episodes: rawCached.episodes,
                  nextAiringEpisode: rawCached.nextAiringEpisode,
                  seriesEpisodes: rawCached.seriesEpisodes,
                }
              : undefined);
          const effectiveMeta = resolveEffectiveAnimeMetadata(
            g.rows,
            animeMetadata[g.id],
            matchedMedia,
            cachedForEpisodes,
          );
          const model = computeAnimeWatchProgress(g.rows, effectiveMeta, {
            groupTitle: displayTitle,
          });
          const groupStatus = model.complete
            ? 'COMPLETED'
            : (model.amount ?? 0) === 0
              ? 'PLANNING'
              : 'CURRENT';
          const isExpanded = expandedSeries === g.id;
          const provLabels = [
            ...new Set(g.rows.map((r) => formatWatchProviderLabel(r.provider))),
          ];
          const hasOnlyJf = provLabels.length === 1 && provLabels[0].toLowerCase() === 'jellyfin';
          const seriesWatchLinks = buildWatchGroupExternalLinks({
            group: g,
            resolvedTitle: displayTitle,
            jellyfinServerUrl,
            plexServerUrl,
          });
          const seasonWatchLinks = buildAnimeSeasonWatchLinks({
            group: g,
            resolvedTitle: displayTitle,
            jellyfinServerUrl,
            plexServerUrl,
          });

          const renderEpisodeDrawer = () => (
            <div className="max-h-60 divide-y divide-white/[0.06] overflow-y-auto border-t border-white/[0.06] bg-[#0b1019] px-3 py-2">
              {(seriesWatchLinks.length > 0 || seasonWatchLinks.length > 0) && (
                <div className="flex flex-wrap items-center gap-1.5 pb-2">
                  {seriesWatchLinks.map((wl) => (
                    <a
                      key={`srv-${wl.provider}-${wl.url}`}
                      href={wl.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[10px] font-semibold ${providerPillClass(wl.provider)}`}
                    >
                      {wl.label} <ExternalLink className="h-2.5 w-2.5" aria-hidden="true" />
                    </a>
                  ))}
                  {seasonWatchLinks.map((sw) =>
                    sw.links.map((l) => (
                      <a
                        key={`sw-${sw.season}-${l.provider}`}
                        href={l.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[10px] font-semibold ${providerPillClass(l.provider)}`}
                      >
                        {l.label} <ExternalLink className="h-2.5 w-2.5" aria-hidden="true" />
                      </a>
                    )),
                  )}
                </div>
              )}
              {g.rows
                .slice()
                .sort(compareWatchEventsByDayAndEpisode)
                .map((r) => {
                  const w = computeWatchStatus(r);
                  const epLinks = buildWatchEpisodeLinks(r, displayTitle, jellyfinServerUrl, plexServerUrl);
                  const epLabel = formatWatchEpisodeLabel(r);
                  const showSubTitle = r.title && epLabel !== r.title.trim() && !epLabel.includes(r.title.trim());
                  return (
                    <div key={r.id} className="flex items-center gap-2.5 py-2 text-xs">
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium text-white">{epLabel}</p>
                        {showSubTitle && (
                          <p className="truncate text-[11px] text-[#9eb0c7]">{r.title}</p>
                        )}
                        <p className="tabular-nums text-[10px] text-[#7c8da5]">
                          {formatIsoDate(r.date)} ·{' '}
                          {w.complete ? 'Assistido' : w.label || 'Em andamento'}
                        </p>
                      </div>
                      {epLinks.length > 0 && (
                        <div className="flex shrink-0 flex-col items-end gap-1">
                          {epLinks.map((lnk) => (
                            <a
                              key={`${r.id}-${lnk.provider}`}
                              href={lnk.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[10px] font-semibold ${providerPillClass(lnk.provider)}`}
                            >
                              {lnk.label} <ExternalLink className="h-2.5 w-2.5" aria-hidden="true" />
                            </a>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
            </div>
          );

          if (layout === 'list') {
            return (
              <article
                key={`${keyPrefix}-${g.id}`}
                className="overflow-hidden rounded-xl border border-white/[0.07] bg-[#111824] transition hover:border-[#43c9bf]/50"
              >
                <div className="flex flex-wrap items-center gap-3 p-3.5">
                  <button
                    type="button"
                    onClick={() => onOpenAnimeSeries(g.id)}
                    className="flex min-w-0 flex-1 items-center gap-4 text-left"
                  >
                    <div className="h-24 w-16 shrink-0 overflow-hidden rounded-lg border border-white/10 bg-[#0c121c]">
                      <MediaImage src={coverUrl} alt={displayTitle} title={displayTitle} kind="anime" />
                    </div>
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <div className="min-w-0">
                          <p
                            className={`truncate text-[10px] font-semibold uppercase tracking-wider ${
                              hasOnlyJf ? 'text-violet-300' : 'text-[#43c9bf]'
                            }`}
                          >
                            {ANIME_STATUS_LABELS[groupStatus]} · {provLabels.join(' & ')}
                          </p>
                          <h3 className="truncate font-display text-sm font-semibold text-white">
                            {displayTitle}
                          </h3>
                        </div>
                        <span className="tabular-nums text-xs font-semibold text-[#eab56b]">
                          {aniScore ? `★ ${(aniScore / 10).toFixed(1)}` : ''}
                          {aniScore && latest?.date ? ' · ' : ''}
                          {latest?.date ? formatIsoDate(latest.date) : ''}
                        </span>
                      </div>
                      <p className="truncate text-xs text-[#9eb0c7]">
                        {[
                          `${g.uniqueEpisodeCount || g.rows.length} ep.`,
                          genresText,
                          latest ? `Último: ${formatWatchEpisodeLabel(latest)}` : '',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                      <ProgressBar
                        model={model}
                        unit="episódios assistidos"
                        entryStatus={groupStatus}
                        compact
                      />
                    </div>
                  </button>
                  <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                    {seriesWatchLinks.map((wl) => (
                      <a
                        key={`${g.id}-${wl.provider}`}
                        href={wl.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-semibold transition ${providerPillClass(wl.provider)}`}
                      >
                        {formatWatchProviderLabel(wl.provider)}
                        <ExternalLink className="h-3 w-3" aria-hidden="true" />
                      </a>
                    ))}
                    <button
                      type="button"
                      onClick={() => setExpandedSeries(isExpanded ? null : g.id)}
                      className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-white/[0.03] px-2.5 py-1 text-[11px] font-medium text-[#43c9bf] hover:border-[#43c9bf]/40"
                    >
                      <span>{isExpanded ? 'Ocultar' : `Episódios (${g.rows.length})`}</span>
                      {isExpanded ? (
                        <ChevronUp className="h-3 w-3" aria-hidden="true" />
                      ) : (
                        <ChevronDown className="h-3 w-3" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </div>
                {isExpanded && renderEpisodeDrawer()}
              </article>
            );
          }

          return (
            <article
              key={`${keyPrefix}-${g.id}`}
              className="group flex flex-col overflow-hidden rounded-xl border border-white/[0.07] bg-[#111824] transition hover:border-[#43c9bf]/50"
            >
              <button
                type="button"
                onClick={() => onOpenAnimeSeries(g.id)}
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
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span
                        className={`truncate font-medium ${
                          groupStatus === 'COMPLETED'
                            ? 'text-emerald-300'
                            : hasOnlyJf
                              ? 'text-violet-300'
                              : 'text-[#43c9bf]'
                        }`}
                      >
                        {ANIME_STATUS_LABELS[groupStatus]}
                      </span>
                      <span className="truncate text-[10px] font-semibold uppercase tracking-wider text-[#8d9fb6]">
                        {provLabels[0] || 'Streaming'}
                      </span>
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
                        {genresText || (latest ? formatWatchEpisodeLabel(latest) : provLabels.join(' & '))}
                      </p>
                    )}
                  </div>
                  <div className="space-y-2">
                    <ProgressBar
                      model={model}
                      unit="episódios"
                      entryStatus={groupStatus}
                      compact={layout === 'compact' || layout === 'medium'}
                    />
                    <div className="tabular-nums flex items-center justify-between border-t border-white/[0.06] pt-2 text-xs">
                      <span className="font-semibold text-[#eab56b]">
                        {aniScore ? `★ ${(aniScore / 10).toFixed(1)}` : `${g.uniqueEpisodeCount || g.rows.length} ep.`}
                      </span>
                      <span className="text-[#9eb0c7]">
                        {latest?.date ? formatIsoDate(latest.date) : '—'}
                      </span>
                    </div>
                  </div>
                </div>
              </button>

              <div className="flex min-h-[32px] flex-wrap items-center justify-between gap-1.5 border-t border-white/[0.06] bg-[#0b1019]/70 px-3 py-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  {seriesWatchLinks.map((wl) => (
                    <a
                      key={`${g.id}-${wl.provider}`}
                      href={wl.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={`inline-flex items-center gap-1 text-[11px] font-semibold hover:underline ${providerTextClass(wl.provider)}`}
                    >
                      {formatWatchProviderLabel(wl.provider)}
                      <ExternalLink className="h-3 w-3" aria-hidden="true" />
                    </a>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => setExpandedSeries(isExpanded ? null : g.id)}
                  className="ml-auto inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-[#43c9bf] hover:underline"
                >
                  <span>{isExpanded ? 'Ocultar' : `Episódios (${g.rows.length})`}</span>
                  {isExpanded ? (
                    <ChevronUp className="h-3 w-3" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="h-3 w-3" aria-hidden="true" />
                  )}
                </button>
              </div>

              {isExpanded && renderEpisodeDrawer()}
            </article>
          );
        };

        const activeTotalCount =
          sourceTab === 'all'
            ? unifiedAllItems.length
            : sourceTab === 'crunchyroll'
              ? filteredCrunchyGroups.length
              : filteredAniListAnimes.length;

        const hasAnyData = animeEntries.length > 0 || animeGroups.length > 0;

        return (
          <>
            {activeTotalCount === 0 ? (
              <div className="rounded-2xl border border-white/[0.07] bg-[#111824] p-12 text-center">
                <h3 className="font-display text-lg font-semibold text-white">
                  {hasAnyData
                    ? 'Nenhum anime corresponde aos filtros'
                    : 'Nenhum anime registrado'}
                </h3>
                <p className="mt-2 text-sm text-[#9eb0c7]">
                  {hasAnyData
                    ? 'Limpe os filtros para visualizar todos os animes.'
                    : 'Use o botão Sincronizar ou vá em Importar para sincronizar AniList, Crunchyroll ou Jellyfin.'}
                </p>
              </div>
            ) : (
              <div data-layout={layout} className={standardGridClass}>
                {sourceTab === 'all' &&
                  unifiedAllItems
                    .slice(0, visibleLimit)
                    .map((item) =>
                      item.kind === 'anilist'
                        ? renderAniListCard(item.entry, 'all-al')
                        : renderStreamingCard(item.group, 'all-st'),
                    )}
                {sourceTab === 'anilist' &&
                  filteredAniListAnimes
                    .slice(0, visibleLimit)
                    .map((entry) => renderAniListCard(entry, 'al'))}
                {sourceTab === 'crunchyroll' &&
                  filteredCrunchyGroups
                    .slice(0, visibleLimit)
                    .map((group) => renderStreamingCard(group, 'st'))}
              </div>
            )}

            {activeTotalCount > visibleLimit && (
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => setVisibleLimit((n) => n + 48)}
                  className="flex-1 rounded-xl border border-white/10 bg-[#111824] py-3 text-xs font-semibold text-[#e2e8f0] transition hover:border-[#43c9bf]/50"
                >
                  Mostrar mais 48 animes
                </button>
                <button
                  type="button"
                  onClick={() => setVisibleLimit(activeTotalCount)}
                  className="rounded-xl border border-[#43c9bf]/30 bg-[#43c9bf]/10 px-5 py-3 text-xs font-semibold text-[#43c9bf] transition hover:bg-[#43c9bf]/20"
                >
                  Mostrar todos ({activeTotalCount})
                </button>
              </div>
            )}

            {sourceTab !== 'anilist' && unmatchedShortExtras.length > 0 && (
              <section
                data-section="anime-shorts-extras"
                className="rounded-2xl border border-white/[0.07] bg-[#111824]/70 p-4"
              >
                <button
                  type="button"
                  aria-expanded={showShortsSection}
                  onClick={() => setShowShortsSection((prev) => !prev)}
                  className="flex w-full items-center justify-between gap-3 text-left"
                >
                  <div>
                    <h3 className="font-display text-sm font-semibold text-[#d7e0ec]">
                      Curtas, extras e mini-animes ({unmatchedShortExtras.length})
                    </h3>
                    <p className="mt-0.5 text-[11px] text-[#8d9fb6]">
                      Separados da grade principal sem apagar dados (inclui entradas residuais como temporada crua ou sem título).
                    </p>
                  </div>
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-white/10 bg-[#0b1019] px-3 py-1.5 text-[11px] font-semibold text-[#cbd5e1]">
                    {showShortsSection ? 'Ocultar' : 'Mostrar'}
                    {showShortsSection ? (
                      <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                  </span>
                </button>
                {showShortsSection && (
                  <div data-layout={layout} className={`mt-4 ${standardGridClass}`}>
                    {unmatchedShortExtras.map((group) => renderStreamingCard(group, 'short'))}
                  </div>
                )}
              </section>
            )}
          </>
        );
      })()}

    </div>
  );
});
