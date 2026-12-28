import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Check, Clock, Film, PauseCircle, RefreshCw } from 'lucide-react';
import { MediaImage } from '@/src/components/MediaImage';
import { ProgressBar } from '@/src/components/ProgressBar';
import { batchLookupAnimeCovers, fetchMainlineSeriesEpisodes } from '@/src/lib/anilist';
import {
  ANIME_MATCHER_VERSION,
  ANIME_STATUS_LABELS,
  buildAmbiguousMediaTitleKeys,
  buildAmbiguousWatchGroupTitleKeys,
  buildLatestActivityByMediaId,
  classifyMangaOrigin,
  compareByActivityTimestampDesc,
  findBestAniListCandidate,
  findBestAnimeEntryForSeries,
  formatIsoDate,
  formatWatchProviderLabel,
  getEffectiveActivityTimestamp,
  getEntryFallbackUpdatedTs,
  getGroupLatestThumbnail,
  inferGroupSingleSeason,
  isSafeHttpUrl,
  isUnidentifiedWatchTitle,
  MANGA_STATUS_LABELS,
  publicationLabel,
  resolveCoverUrl,
  resolveCreators,
  resolveEffectiveAnimeMetadata,
  resolveEffectivePublicationStatus,
  resolveMediaDisplayTitle,
  resolveMediaTitle,
  resolveWatchGroupTitle,
} from '@/src/lib/mediaHelpers';
import {
  collator,
  computeAnimeWatchProgress,
  computeMangaProgress,
  computeProgress,
  countUniqueCompletedEpisodes,
  formatNum,
  matchesSearch,
  publishedAnimeCount,
} from '@/src/lib/progress';
import type {
  ActivityItem,
  AnimeCoverCacheItem,
  AnimeSeriesGroup,
  AnimeSeriesMetadata,
  ChapterReference,
  LibraryEntry,
  ProgressModel,
} from '@/src/types/atlas';

interface TrackingHubViewProps {
  mangaEntries: LibraryEntry[];
  animeEntries: LibraryEntry[];
  animeGroups?: AnimeSeriesGroup[];
  animeMetadata?: Record<string, AnimeSeriesMetadata>;
  animeCoverCache?: Record<string, AnimeCoverCacheItem>;
  onUpdateAnimeCoverCache?: (patch: Record<string, AnimeCoverCacheItem>) => void;
  aliases: Record<string, string>;
  chapterRefs: Record<string, number>;
  chapterSources: Record<string, ChapterReference>;
  onRefreshChapterSources: () => Promise<void>;
  onSaveChapterRef: (id: number, count: number | null) => Promise<void>;
  onOpenManga: (id: number) => void;
  onOpenAnimeAniList: (id: number) => void;
  onOpenAnimeSeries?: (seriesId: string) => void;
  activities?: ActivityItem[];
}

type MediaScope = 'all' | 'anime' | 'manga';

type HubFilter =
  | 'pending'
  | 'caught_up'
  | 'hiatus'
  | 'stale_or_missing'
  | 'finished_pending'
  | 'all';

type HubSort = 'updated' | 'pending_desc' | 'score' | 'progress' | 'confirmed' | 'title';

interface MangaTrackingRow {
  entry: LibraryEntry;
  title: string;
  creatorsSummary: string;
  model: ProgressModel;
  pendingCount: number;
  source?: ChapterReference;
  lastUpdatedTs: number;
}

interface AnimeTrackingRow {
  key: string;
  entry?: LibraryEntry;
  group?: AnimeSeriesGroup;
  title: string;
  coverUrl: string;
  model: ProgressModel;
  pending: number;
  lastActivityTs: number;
  sourceTags: string[];
  subtitle: string;
  score: number;
  progress: number;
  total: number;
  isHiatus: boolean;
  isPaused: boolean;
  isFinishedPending: boolean;
  isMissingRef: boolean;
}

export function TrackingHubView({
  mangaEntries,
  animeEntries,
  animeGroups = [],
  animeMetadata = {},
  animeCoverCache = {},
  onUpdateAnimeCoverCache,
  aliases,
  chapterRefs,
  chapterSources,
  onRefreshChapterSources,
  onSaveChapterRef,
  onOpenManga,
  onOpenAnimeAniList,
  onOpenAnimeSeries,
  activities = [],
}: TrackingHubViewProps) {
  const latestActivityByMediaId = useMemo(
    () => buildLatestActivityByMediaId(activities),
    [activities],
  );
  const [mediaScope, setMediaScope] = useState<MediaScope>('all');
  const [filter, setFilter] = useState<HubFilter>('pending');
  const [sortBy, setSortBy] = useState<HubSort>('updated');
  const [query, setQuery] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [manualInput, setManualInput] = useState('');
  const [enrichTick, setEnrichTick] = useState(0);
  const [visibleAnimeLimit, setVisibleAnimeLimit] = useState(60);
  const [visibleMangaLimit, setVisibleMangaLimit] = useState(60);
  const attemptedLookupRef = useRef<Set<string>>(new Set());
  const attemptedSeriesTotalRef = useRef<Set<string>>(new Set());

  const matchedEntryByGroupId = useMemo(() => {
    const map = new Map<string, LibraryEntry | null>();
    for (const g of animeGroups) {
      const candidateTitle = animeMetadata[g.id]?.customTitle?.trim() || g.title;
      const matchQuery =
        candidateTitle && !isUnidentifiedWatchTitle(candidateTitle) ? candidateTitle : '';
      map.set(
        g.id,
        matchQuery
          ? findBestAnimeEntryForSeries(
              matchQuery,
              animeEntries,
              aliases,
              inferGroupSingleSeason(g.rows),
            )
          : null,
      );
    }
    return map;
  }, [animeGroups, animeEntries, animeMetadata, aliases]);

  // Progressively enrich missing AniList metadata and whole-series episode totals right inside Tracking Hub
  useEffect(() => {
    if (!onUpdateAnimeCoverCache || !animeGroups.length) return;
    let cancelled = false;
    let timerId: number | undefined;

    const missingMetaGroups = animeGroups
      .filter((g) => {
        if (animeMetadata[g.id]?.userStatus === 'COMPLETED') return false;
        const candidateTitle = animeMetadata[g.id]?.customTitle?.trim() || g.title;
        if (isUnidentifiedWatchTitle(candidateTitle)) return false;
        if (attemptedLookupRef.current.has(g.id)) return false;
        if (matchedEntryByGroupId.get(g.id)) return false;
        return !animeCoverCache[g.id];
      })
      .slice(0, 4);

    if (missingMetaGroups.length > 0) {
      for (const g of missingMetaGroups) attemptedLookupRef.current.add(g.id);
      const queryTitles = missingMetaGroups.map((g) => animeMetadata[g.id]?.customTitle?.trim() || g.title);
      batchLookupAnimeCovers(queryTitles)
        .then((res) => {
          if (cancelled) return;
          const patch: Record<string, AnimeCoverCacheItem> = {};
          for (let i = 0; i < missingMetaGroups.length; i++) {
            const g = missingMetaGroups[i];
            const qTitle = queryTitles[i];
            const match = findBestAniListCandidate(
              qTitle,
              res[qTitle] || [],
              aliases,
              inferGroupSingleSeason(g.rows),
            );
            if (match) {
              patch[g.id] = {
                url: match.coverImage?.extraLarge || match.coverImage?.large || null,
                bannerImage: match.bannerImage || undefined,
                id: match.id,
                title: resolveMediaTitle(match, aliases),
                averageScore: match.averageScore ?? null,
                genres: match.genres || undefined,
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
          if (Object.keys(patch).length) onUpdateAnimeCoverCache(patch);
        })
        .catch(() => {})
        .finally(() => {
          if (!cancelled) {
            timerId = window.setTimeout(() => setEnrichTick((t) => t + 1), 450);
          }
        });
      return () => {
        cancelled = true;
        if (timerId) window.clearTimeout(timerId);
      };
    }

    const allMissingTotalGroups = animeGroups.filter((g) => {
      if (animeMetadata[g.id]?.userStatus === 'COMPLETED') return false;
      if (inferGroupSingleSeason(g.rows) != null) return false;
      if ((animeMetadata[g.id]?.seriesEpisodes ?? 0) > 0) return false;
      if ((animeCoverCache[g.id]?.seriesEpisodes ?? 0) > 0) return false;
      if (attemptedSeriesTotalRef.current.has(g.id)) return false;
      const matched = matchedEntryByGroupId.get(g.id);
      const aniId =
        animeMetadata[g.id]?.anilistId ??
        matched?.anilist_id ??
        (!animeCoverCache[g.id]?.unmatched ? animeCoverCache[g.id]?.id : undefined);
      return Boolean(aniId);
    });
    const missingTotalGroups = allMissingTotalGroups.slice(0, 4);

    if (!missingTotalGroups.length) return;
    const hasMoreTotals = allMissingTotalGroups.length > missingTotalGroups.length;
    for (const g of missingTotalGroups) attemptedSeriesTotalRef.current.add(g.id);

    Promise.all(
      missingTotalGroups.map(async (g) => {
        const matched = matchedEntryByGroupId.get(g.id);
        const aniId =
          animeMetadata[g.id]?.anilistId ??
          matched?.anilist_id ??
          animeCoverCache[g.id]?.id;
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
          const base = animeCoverCache[r.g.id] || {
            url: null,
            id: r.aniId,
            matcherVersion: ANIME_MATCHER_VERSION,
          };
          patch[r.g.id] = { ...base, id: r.aniId, seriesEpisodes: r.total };
        }
        if (Object.keys(patch).length) onUpdateAnimeCoverCache(patch);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled && hasMoreTotals) {
          timerId = window.setTimeout(() => setEnrichTick((t) => t + 1), 600);
        }
      });

    return () => {
      cancelled = true;
      if (timerId) window.clearTimeout(timerId);
    };
  }, [
    animeGroups,
    matchedEntryByGroupId,
    animeMetadata,
    animeCoverCache,
    aliases,
    onUpdateAnimeCoverCache,
    enrichTick,
  ]);

  const mangaRows = useMemo<MangaTrackingRow[]>(() => {
    return mangaEntries
      .filter((e) => e.status === 'CURRENT' || e.status === 'REPEATING' || e.status === 'PAUSED')
      .map((entry) => {
        const id = String(entry.media.id);
        const source = chapterSources[id];
        const model = computeMangaProgress(entry, chapterRefs[id], source);
        const pendingCount =
          model.total !== null && model.amount !== null
            ? Math.max(0, model.total - model.amount)
            : 0;
        return {
          entry,
          title: resolveMediaTitle(entry.media, aliases),
          creatorsSummary: resolveCreators(entry.media).summary,
          model,
          pendingCount,
          source,
          lastUpdatedTs: getEffectiveActivityTimestamp({ entry, latestActivityByMediaId }),
        };
      });
  }, [mangaEntries, aliases, chapterRefs, chapterSources, latestActivityByMediaId]);

  const ambiguousTitleKeys = useMemo(() => {
    const merged = buildAmbiguousMediaTitleKeys(animeEntries, aliases);
    const fromGroups = buildAmbiguousWatchGroupTitleKeys(
      animeGroups,
      animeMetadata,
      undefined,
      animeCoverCache,
      aliases,
    );
    for (const key of fromGroups) merged.add(key);
    return merged;
  }, [animeEntries, animeGroups, animeMetadata, animeCoverCache, aliases]);

  const animeTrackingRows = useMemo<AnimeTrackingRow[]>(() => {
    const groupsByAniListId = new Map<number, AnimeSeriesGroup[]>();
    const unmatchedGroups: AnimeSeriesGroup[] = [];

    for (const g of animeGroups) {
      const matched = matchedEntryByGroupId.get(g.id);
      if (matched) {
        const list = groupsByAniListId.get(matched.anilist_id) ?? [];
        list.push(g);
        groupsByAniListId.set(matched.anilist_id, list);
      } else {
        unmatchedGroups.push(g);
      }
    }

    const rows: AnimeTrackingRow[] = [];

    for (const entry of animeEntries) {
      const isOngoingEntry =
        entry.status === 'CURRENT' ||
        entry.status === 'REPEATING' ||
        entry.status === 'PAUSED' ||
        (entry.media.status === 'RELEASING' &&
          entry.status !== 'COMPLETED' &&
          entry.status !== 'DROPPED');
      if (!isOngoingEntry) continue;

      const matchedGroups = groupsByAniListId.get(entry.anilist_id) ?? [];
      const streamingRows = matchedGroups.flatMap((g) => g.rows);
      const watchedFromStreaming = streamingRows.length
        ? countUniqueCompletedEpisodes(streamingRows, {
            excludeMoviesAndSpecials: true,
            groupTitle: matchedGroups[0]?.title || entry.media.title?.english || entry.media.title?.romaji || null,
          }).count
        : 0;
      const effectiveProgress = Math.max(entry.progress || 0, watchedFromStreaming);

      const providers = new Set<string>(['AniList']);
      for (const r of streamingRows) {
        providers.add(formatWatchProviderLabel(r.provider));
      }

      const pub = publishedAnimeCount(entry.media);
      const model = computeProgress(effectiveProgress, pub, entry.status === 'COMPLETED');
      const pending =
        model.total !== null && model.amount !== null
          ? Math.max(0, model.total - model.amount)
          : 0;
      const isHiatus = entry.media.status === 'HIATUS';
      const isPaused = entry.status === 'PAUSED';
      const nextEp = entry.media.nextAiringEpisode?.episode
        ? ` · Próx. ep. ${entry.media.nextAiringEpisode.episode}`
        : '';

      rows.push({
        key: `al-${entry.anilist_id}`,
        entry,
        group: matchedGroups[0],
        title: resolveMediaDisplayTitle(entry.media, aliases, ambiguousTitleKeys),
        coverUrl: resolveCoverUrl(entry.media),
        model,
        pending,
        lastActivityTs: getEffectiveActivityTimestamp({
          entry,
          rows: streamingRows,
          latestActivityByMediaId,
        }),
        sourceTags: [...providers],
        subtitle: `${ANIME_STATUS_LABELS[entry.status || ''] || entry.status} · ${publicationLabel(entry.media.status)}${nextEp}`,
        score: entry.score || 0,
        progress: effectiveProgress,
        total: model.total || 0,
        isHiatus,
        isPaused,
        isFinishedPending: entry.media.status === 'FINISHED' && pending > 0,
        isMissingRef: model.total === null,
      });
    }

    for (const g of unmatchedGroups) {
      const savedMeta = animeMetadata[g.id];
      if (savedMeta?.userStatus === 'COMPLETED') continue;
      const cached = animeCoverCache[g.id];
      const effectiveMeta = resolveEffectiveAnimeMetadata(g.rows, savedMeta, undefined, cached);
      const model = computeAnimeWatchProgress(g.rows, effectiveMeta);
      const hasPartialEpisode = g.rows.some((r) => r.completed !== true);
      if (model.caughtUp && !hasPartialEpisode) continue;
      if (isUnidentifiedWatchTitle(g.title)) continue;

      const pending =
        model.total !== null && model.amount !== null
          ? Math.max(0, model.total - model.amount)
          : 0;
      const providers = new Set<string>();
      for (const r of g.rows) {
        providers.add(formatWatchProviderLabel(r.provider));
      }
      const coverUrl =
        (cached?.url && isSafeHttpUrl(cached.url) ? cached.url : '') ||
        getGroupLatestThumbnail(g.rows);

      rows.push({
        key: `stream-${g.id}`,
        group: g,
        title: resolveWatchGroupTitle(g, savedMeta, undefined, cached, aliases, ambiguousTitleKeys),
        coverUrl,
        model,
        pending,
        lastActivityTs: getEffectiveActivityTimestamp({ group: g }),
        sourceTags: [...providers],
        subtitle: `${[...providers].join(' & ')} · ${g.rows.length} reproduções registradas`,
        score: cached?.averageScore ? cached.averageScore / 10 : 0,
        progress: model.amount || 0,
        total: model.total || 0,
        isHiatus: cached?.status === 'HIATUS',
        isPaused: false,
        isFinishedPending: cached?.status === 'FINISHED' && pending > 0,
        isMissingRef: model.total === null,
      });
    }

    return rows;
  }, [animeEntries, animeGroups, matchedEntryByGroupId, animeMetadata, animeCoverCache, aliases, latestActivityByMediaId, ambiguousTitleKeys]);

  const stats = useMemo(() => {
    let mangaWithPending = 0;
    let totalPendingChapters = 0;
    let mangaCaughtUp = 0;
    let mangaHiatusOrPaused = 0;
    let mangaStaleOrUnconfirmed = 0;
    let mangaFinishedPending = 0;

    for (const row of mangaRows) {
      const effectivePub = resolveEffectivePublicationStatus(row.entry.media, row.source);
      if (row.pendingCount > 0) {
        mangaWithPending++;
        totalPendingChapters += row.pendingCount;
      }
      if (row.model.caughtUp) mangaCaughtUp++;
      if (effectivePub === 'HIATUS' || row.entry.status === 'PAUSED') mangaHiatusOrPaused++;
      if (
        row.model.staleReference ||
        row.model.total === null ||
        row.model.health === 'inconsistent'
      ) {
        mangaStaleOrUnconfirmed++;
      }
      if (effectivePub === 'FINISHED' && row.pendingCount > 0) {
        mangaFinishedPending++;
      }
    }

    let animeWithPending = 0;
    let totalPendingEpisodes = 0;
    let animeCaughtUp = 0;
    let animeHiatusOrPaused = 0;
    let animeMissingRef = 0;
    let animeFinishedPending = 0;

    for (const row of animeTrackingRows) {
      if (row.pending > 0) {
        animeWithPending++;
        totalPendingEpisodes += row.pending;
      }
      if (row.model.caughtUp) animeCaughtUp++;
      if (row.isHiatus || row.isPaused) animeHiatusOrPaused++;
      if (row.isMissingRef) animeMissingRef++;
      if (row.isFinishedPending) animeFinishedPending++;
    }

    return {
      totalMangaTracked: mangaRows.length,
      totalAnimeTracked: animeTrackingRows.length,
      totalTracked: mangaRows.length + animeTrackingRows.length,
      withPending:
        mediaScope === 'anime'
          ? animeWithPending
          : mediaScope === 'manga'
            ? mangaWithPending
            : animeWithPending + mangaWithPending,
      animeWithPending,
      mangaWithPending,
      totalPendingChapters,
      totalPendingEpisodes,
      caughtUp:
        mediaScope === 'anime'
          ? animeCaughtUp
          : mediaScope === 'manga'
            ? mangaCaughtUp
            : animeCaughtUp + mangaCaughtUp,
      hiatusOrPaused:
        mediaScope === 'anime'
          ? animeHiatusOrPaused
          : mediaScope === 'manga'
            ? mangaHiatusOrPaused
            : animeHiatusOrPaused + mangaHiatusOrPaused,
      staleOrUnconfirmed:
        mediaScope === 'anime'
          ? animeMissingRef
          : mediaScope === 'manga'
            ? mangaStaleOrUnconfirmed
            : animeMissingRef + mangaStaleOrUnconfirmed,
      finishedPending:
        mediaScope === 'anime'
          ? animeFinishedPending
          : mediaScope === 'manga'
            ? mangaFinishedPending
            : animeFinishedPending + mangaFinishedPending,
    };
  }, [mangaRows, animeTrackingRows, mediaScope]);

  const filteredAnimeRows = useMemo(() => {
    const out = animeTrackingRows.filter((row) => {
      if (
        !matchesSearch(query, [
          row.title,
          row.entry?.media.title?.romaji,
          ...(row.entry?.media.genres || []),
          ...row.sourceTags,
        ])
      ) {
        return false;
      }
      if (filter === 'pending') return row.pending > 0 || row.model.total === null;
      if (filter === 'caught_up') return row.model.caughtUp;
      if (filter === 'hiatus') return row.isHiatus || row.isPaused;
      if (filter === 'stale_or_missing') return row.isMissingRef;
      if (filter === 'finished_pending') return row.isFinishedPending;
      return true;
    });

    out.sort((a, b) => {
      if (sortBy === 'updated') {
        return compareByActivityTimestampDesc(
          a.lastActivityTs,
          b.lastActivityTs,
          a.entry?.anilist_id ?? a.group?.id ?? a.key,
          b.entry?.anilist_id ?? b.group?.id ?? b.key,
          getEntryFallbackUpdatedTs(a.entry),
          getEntryFallbackUpdatedTs(b.entry),
        );
      }
      if (sortBy === 'pending_desc') {
        return b.pending - a.pending || b.lastActivityTs - a.lastActivityTs;
      }
      if (sortBy === 'score') return b.score - a.score || b.lastActivityTs - a.lastActivityTs;
      if (sortBy === 'progress') return b.progress - a.progress;
      if (sortBy === 'confirmed') return b.total - a.total;
      return collator.compare(a.title, b.title);
    });

    return out;
  }, [animeTrackingRows, query, filter, sortBy]);

  const filteredMangaRows = useMemo(() => {
    const out = mangaRows.filter((row) => {
      const effectivePub = resolveEffectivePublicationStatus(row.entry.media, row.source);
      if (
        !matchesSearch(query, [
          row.title,
          row.entry.media.title?.romaji,
          row.creatorsSummary,
          ...(row.entry.media.genres || []),
        ])
      ) {
        return false;
      }
      if (filter === 'pending') return row.pendingCount > 0;
      if (filter === 'caught_up') return row.model.caughtUp;
      if (filter === 'hiatus') return effectivePub === 'HIATUS' || row.entry.status === 'PAUSED';
      if (filter === 'stale_or_missing') {
        return (
          row.model.staleReference ||
          row.model.total === null ||
          row.model.health === 'inconsistent'
        );
      }
      if (filter === 'finished_pending') {
        return effectivePub === 'FINISHED' && row.pendingCount > 0;
      }
      return true;
    });

    out.sort((a, b) => {
      if (sortBy === 'updated') {
        return compareByActivityTimestampDesc(
          a.lastUpdatedTs,
          b.lastUpdatedTs,
          a.entry.anilist_id,
          b.entry.anilist_id,
          getEntryFallbackUpdatedTs(a.entry),
          getEntryFallbackUpdatedTs(b.entry),
        );
      }
      if (sortBy === 'pending_desc') {
        return b.pendingCount - a.pendingCount || (b.entry.score || 0) - (a.entry.score || 0);
      }
      if (sortBy === 'score') {
        return (b.entry.score || 0) - (a.entry.score || 0);
      }
      if (sortBy === 'progress') {
        return (b.entry.progress || 0) - (a.entry.progress || 0);
      }
      if (sortBy === 'confirmed') {
        return (b.model.total || 0) - (a.model.total || 0);
      }
      return collator.compare(a.title, b.title);
    });

    return out;
  }, [mangaRows, query, filter, sortBy]);

  const showAnimes = mediaScope === 'all' || mediaScope === 'anime';
  const showMangas = mediaScope === 'all' || mediaScope === 'manga';

  return (
    <div className="space-y-6">
      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <div className="rounded-xl border border-white/[0.07] bg-[#111824] p-4">
          <p className="tabular-nums text-2xl font-bold text-[#43c9bf]">{stats.totalAnimeTracked}</p>
          <p className="mt-0.5 text-xs text-[#8d9fb6]">Animes em andamento</p>
        </div>
        <div className="rounded-xl border border-white/[0.07] bg-[#111824] p-4">
          <p className="tabular-nums text-2xl font-bold text-[#eab56b]">{stats.totalMangaTracked}</p>
          <p className="mt-0.5 text-xs text-[#8d9fb6]">Mangás em andamento</p>
        </div>
        <div className="rounded-xl border border-white/[0.07] bg-[#111824] p-4">
          <p className="tabular-nums text-2xl font-bold text-[#43c9bf]">
            {stats.totalPendingEpisodes.toLocaleString('pt-BR')}
          </p>
          <p className="mt-0.5 text-xs text-[#8d9fb6]">Episódios pendentes</p>
        </div>
        <div className="rounded-xl border border-white/[0.07] bg-[#111824] p-4">
          <p className="tabular-nums text-2xl font-bold text-[#eab56b]">
            {stats.totalPendingChapters.toLocaleString('pt-BR')}
          </p>
          <p className="mt-0.5 text-xs text-[#8d9fb6]">Capítulos pendentes</p>
        </div>
        <div className="rounded-xl border border-white/[0.07] bg-[#111824] p-4">
          <p className="tabular-nums text-2xl font-bold text-emerald-300">{stats.caughtUp}</p>
          <p className="mt-0.5 text-xs text-[#8d9fb6]">Em dia (não concluídas)</p>
        </div>
        <div className="rounded-xl border border-white/[0.07] bg-[#111824] p-4">
          <p className="tabular-nums text-2xl font-bold text-slate-300">{stats.hiatusOrPaused}</p>
          <p className="mt-0.5 text-xs text-[#8d9fb6]">Em hiato / pausadas</p>
        </div>
      </div>

      {/* Controls */}
      <section className="space-y-4 rounded-2xl border border-white/[0.07] bg-[#111824] p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Media switcher */}
          <div className="inline-flex rounded-xl border border-white/[0.08] bg-[#0b1019] p-1">
            {(
              [
                ['all', `Tudo (${stats.totalTracked})`],
                ['anime', `Animes (${stats.totalAnimeTracked})`],
                ['manga', `Mangás (${stats.totalMangaTracked})`],
              ] as Array<[MediaScope, string]>
            ).map(([scope, label]) => (
              <button
                key={scope}
                type="button"
                onClick={() => setMediaScope(scope)}
                className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                  mediaScope === scope
                    ? scope === 'anime'
                      ? 'bg-[#43c9bf] text-[#081314]'
                      : 'bg-[#eab56b] text-[#140e06]'
                    : 'text-[#9eb0c7] hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <button
            type="button"
            disabled={refreshing}
            onClick={async () => {
              setRefreshing(true);
              try {
                await onRefreshChapterSources();
              } finally {
                setRefreshing(false);
              }
            }}
            className="inline-flex items-center gap-2 rounded-lg border border-[#eab56b]/40 bg-[#eab56b]/15 px-3.5 py-2 text-xs font-semibold text-[#eab56b] transition hover:bg-[#eab56b]/25 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} aria-hidden="true" />
            {refreshing ? 'Verificando referências…' : 'Verificar lançamentos'}
          </button>
        </div>

        {/* Status pills */}
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              ['pending', `Pendências (${stats.withPending})`],
              ['caught_up', `Em dia (${stats.caughtUp})`],
              ['finished_pending', `Finalizadas pendentes (${stats.finishedPending})`],
              ['hiatus', `Hiato/Pausadas (${stats.hiatusOrPaused})`],
              ['stale_or_missing', `Sem ref. / desatualizada (${stats.staleOrUnconfirmed})`],
              [
                'all',
                mediaScope === 'anime'
                  ? `Todos animes (${stats.totalAnimeTracked})`
                  : mediaScope === 'manga'
                    ? `Todos mangás (${stats.totalMangaTracked})`
                    : `Todas as obras (${stats.totalTracked})`,
              ],
            ] as Array<[HubFilter, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setFilter(id)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                filter === id
                  ? 'bg-[#eab56b] text-[#140e06]'
                  : 'border border-white/10 bg-[#0b1019] text-[#9eb0c7] hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filtrar por título, autor, gênero ou fonte…"
            className="rounded-lg border border-white/10 bg-[#090d14] px-3.5 py-2 text-xs text-white placeholder-[#687991] outline-none focus:border-[#eab56b] sm:col-span-2"
          />

          <select
            aria-label="Ordenar acompanhamento"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as HubSort)}
            className="rounded-lg border border-white/10 bg-[#090d14] px-3 py-2 text-xs text-white"
          >
            <option value="updated">Atividade mais recente</option>
            <option value="pending_desc">Mais pendentes</option>
            <option value="score">Maior nota pessoal</option>
            <option value="confirmed">Maior total confirmado</option>
            <option value="progress">Mais avançados</option>
            <option value="title">Ordem alfabética</option>
          </select>
        </div>
      </section>

      {/* Animes in Tracking */}
      {showAnimes && (
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Film className="h-4 w-4 text-[#43c9bf]" aria-hidden="true" />
              <h2 className="font-display text-base font-semibold text-white">
                Animes em acompanhamento ({filteredAnimeRows.length})
              </h2>
            </div>
            <span className="text-xs text-[#8d9fb6]">
              Progresso unificado AniList + Crunchyroll + Jellyfin
            </span>
          </div>

          {filteredAnimeRows.length === 0 ? (
            <div className="rounded-2xl border border-white/[0.07] bg-[#111824] p-8 text-center text-sm text-[#8d9fb6]">
              Nenhum anime neste recorte de acompanhamento.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
              {filteredAnimeRows.slice(0, visibleAnimeLimit).map((row) => (
                <div
                  key={row.key}
                  className="flex items-center gap-4 rounded-xl border border-white/[0.07] bg-[#111824] p-4 transition hover:border-[#43c9bf]/40"
                >
                  <button
                    type="button"
                    onClick={() => {
                      if (row.entry) onOpenAnimeAniList(row.entry.anilist_id);
                      else if (row.group && onOpenAnimeSeries) onOpenAnimeSeries(row.group.id);
                    }}
                    className="flex min-w-0 flex-1 items-center gap-4 text-left"
                  >
                    <div className="h-24 w-16 shrink-0 overflow-hidden rounded-lg border border-white/10 bg-[#0b1019]">
                      <MediaImage src={row.coverUrl} alt={row.title} kind="anime" />
                    </div>
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <h3 className="truncate font-display text-sm font-semibold text-white">
                          {row.title}
                        </h3>
                        <span
                          className={`tabular-nums shrink-0 text-xs font-semibold ${
                            row.pending > 0
                              ? 'text-[#43c9bf]'
                              : row.model.caughtUp
                                ? 'text-emerald-300'
                                : 'text-amber-300'
                          }`}
                        >
                          {row.pending > 0
                            ? `${row.pending} ep. disponíveis`
                            : row.model.caughtUp
                              ? 'Em dia'
                              : 'Acompanhando'}
                        </span>
                      </div>
                      <p className="truncate text-xs text-[#8d9fb6]">{row.subtitle}</p>
                      <ProgressBar
                        model={row.model}
                        unit="episódios"
                        entryStatus={row.entry?.status}
                        publicationStatus={row.entry?.media.status}
                      />
                      <p className="tabular-nums truncate text-[11px] text-[#7c8da5]">
                        Fontes: {row.sourceTags.join(' + ')}
                        {(() => {
                          const displayTs =
                            row.lastActivityTs > 0
                              ? row.lastActivityTs
                              : getEntryFallbackUpdatedTs(row.entry);
                          return displayTs > 0
                            ? ` · Atualizado em ${new Date(displayTs * 1000).toLocaleDateString('pt-BR')}`
                            : '';
                        })()}
                        {row.entry && row.entry.score > 0
                          ? ` · ★ ${row.entry.score.toFixed(1)}`
                          : ''}
                      </p>
                    </div>
                  </button>
                </div>
              ))}
            </div>
          )}
          {filteredAnimeRows.length > visibleAnimeLimit && (
            <button
              type="button"
              onClick={() => setVisibleAnimeLimit((n) => n + 60)}
              className="w-full rounded-xl border border-white/10 bg-[#111824] py-2.5 text-xs font-semibold text-[#e2e8f0] transition hover:border-[#43c9bf]/50"
            >
              Mostrar mais {Math.min(60, filteredAnimeRows.length - visibleAnimeLimit)} animes
            </button>
          )}
        </section>
      )}

      {/* Mangás in Tracking */}
      {showMangas && (
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-base font-semibold text-white">
              Mangás em acompanhamento ({filteredMangaRows.length})
            </h2>
            <span className="text-xs text-[#8d9fb6]">
              Ordenado por atividade recente no AniList
            </span>
          </div>

          {filteredMangaRows.length === 0 ? (
            <div className="rounded-2xl border border-white/[0.07] bg-[#111824] p-10 text-center text-sm text-[#8d9fb6]">
              Nenhum mangá encontrado neste recorte de acompanhamento.
            </div>
          ) : (
            <div className="space-y-3">
              {filteredMangaRows.slice(0, visibleMangaLimit).map(
                ({ entry, title, creatorsSummary, model, pendingCount, source, lastUpdatedTs }) => {
                  const id = entry.media.id;
                  const isEditing = editingId === id;
                  const effectivePub = resolveEffectivePublicationStatus(entry.media, source);
                  const badgeText =
                    model.health === 'inconsistent'
                      ? 'Divergência de referência'
                      : pendingCount > 0
                        ? `${formatNum(pendingCount)} cap. pendentes`
                        : model.health === 'hiatus'
                          ? model.caughtUp
                            ? 'Em Hiato · Em dia'
                            : 'Em Hiato'
                          : model.caughtUp
                            ? 'Em dia · aguardando lançamento'
                            : model.note?.includes('abaixo do progresso registrado')
                              ? 'Ref. externa desatualizada'
                              : 'Sem total confirmado';

                  return (
                    <div
                      key={id}
                      className="flex flex-col gap-4 rounded-xl border border-white/[0.07] bg-[#111824] p-4"
                    >
                      <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
                        <button
                          type="button"
                          onClick={() => onOpenManga(id)}
                          className="flex min-w-0 flex-1 items-start gap-4 text-left focus-visible:outline-2 focus-visible:outline-[#eab56b]"
                        >
                          <div className="h-24 w-16 shrink-0 overflow-hidden rounded-lg border border-white/10 bg-[#0b1019]">
                            <MediaImage src={resolveCoverUrl(entry.media)} alt={title} />
                          </div>
                          <div className="min-w-0 flex-1 space-y-1.5">
                            <div className="flex flex-wrap items-baseline justify-between gap-2">
                              <h3 className="truncate font-display text-sm font-semibold text-white sm:text-base">
                                {title}
                              </h3>
                              <span
                                className={`inline-flex items-center gap-1 text-xs font-semibold ${
                                  model.health === 'inconsistent'
                                    ? 'text-rose-300'
                                    : pendingCount > 0
                                      ? 'text-[#eab56b]'
                                      : model.health === 'hiatus'
                                        ? 'text-sky-300'
                                        : model.caughtUp
                                          ? 'text-[#43c9bf]'
                                          : 'text-amber-300'
                                }`}
                              >
                                {model.health === 'inconsistent' && (
                                  <AlertTriangle className="h-3.5 w-3.5" />
                                )}
                                {model.caughtUp && model.health !== 'hiatus' && (
                                  <Check className="h-3.5 w-3.5" />
                                )}
                                {model.health === 'hiatus' && <Clock className="h-3.5 w-3.5" />}
                                {pendingCount > 0 && <PauseCircle className="h-3.5 w-3.5" />}
                                {badgeText}
                              </span>
                            </div>

                            <p className="truncate text-xs text-[#8d9fb6]">
                              {classifyMangaOrigin(entry.media)} ·{' '}
                              {MANGA_STATUS_LABELS[entry.status || ''] || entry.status} ·{' '}
                              {publicationLabel(effectivePub)} · {creatorsSummary}
                            </p>

                            <ProgressBar
                              model={model}
                              unit="capítulos lidos"
                              entryStatus={entry.status}
                              publicationStatus={effectivePub}
                            />

                            <p className="tabular-nums text-[11px] text-[#7c8da5]">
                              {(() => {
                                const displayTs =
                                  lastUpdatedTs > 0
                                    ? lastUpdatedTs
                                    : getEntryFallbackUpdatedTs(entry);
                                return displayTs > 0
                                  ? `Atualizado em ${new Date(displayTs * 1000).toLocaleDateString('pt-BR')} · `
                                  : '';
                              })()}
                              {source?.checkedAt
                                ? `Verificado em ${formatIsoDate(source.checkedAt)}`
                                : 'Sem verificação automática recente'}
                              {chapterRefs[String(id)]
                                ? ` · Ref. manual: ${chapterRefs[String(id)]}`
                                : ''}
                              {entry.score > 0 ? ` · Minha nota: ★ ${entry.score.toFixed(1)}` : ''}
                            </p>
                          </div>
                        </button>

                        <div className="flex shrink-0 items-center gap-2 self-end sm:self-center">
                          <button
                            type="button"
                            onClick={() => {
                              if (isEditing) {
                                setEditingId(null);
                              } else {
                                setEditingId(id);
                                setManualInput(
                                  chapterRefs[String(id)]
                                    ? String(chapterRefs[String(id)])
                                    : model.total
                                      ? String(model.total)
                                      : '',
                                );
                              }
                            }}
                            className="rounded-lg border border-white/10 bg-[#0b1019] px-3 py-1.5 text-xs font-medium text-[#cbd5e1] transition hover:border-[#eab56b]/50 hover:text-white"
                          >
                            {isEditing ? 'Fechar' : 'Ajustar referência'}
                          </button>
                          <button
                            type="button"
                            onClick={() => onOpenManga(id)}
                            className="rounded-lg bg-[#172235] px-3 py-1.5 text-xs font-semibold text-[#eab56b] transition hover:bg-[#1e2c44]"
                          >
                            Abrir ficha
                          </button>
                        </div>
                      </div>

                      {isEditing && (
                        <div className="flex flex-wrap items-end gap-2 rounded-lg border border-white/[0.06] bg-[#0b1019] p-3">
                          <label className="flex-1 text-xs text-[#cbd5e1]">
                            Último capítulo publicado (referência manual para esta obra)
                            <input
                              type="number"
                              min={1}
                              max={99999}
                              value={manualInput}
                              onChange={(e) => setManualInput(e.target.value)}
                              className="tabular-nums mt-1 w-full rounded-lg border border-white/10 bg-[#090d14] px-3 py-1.5 text-xs text-white"
                            />
                          </label>
                          <button
                            type="button"
                            onClick={async () => {
                              const n = Number(manualInput);
                              await onSaveChapterRef(id, Number.isInteger(n) && n > 0 ? n : null);
                              setEditingId(null);
                            }}
                            className="rounded-lg bg-[#eab56b] px-3.5 py-1.5 text-xs font-bold text-[#140e06]"
                          >
                            Salvar
                          </button>
                        </div>
                      )}
                    </div>
                  );
                },
              )}
            </div>
          )}
          {filteredMangaRows.length > visibleMangaLimit && (
            <button
              type="button"
              onClick={() => setVisibleMangaLimit((n) => n + 60)}
              className="w-full rounded-xl border border-white/10 bg-[#111824] py-2.5 text-xs font-semibold text-[#e2e8f0] transition hover:border-[#eab56b]/50"
            >
              Mostrar mais {Math.min(60, filteredMangaRows.length - visibleMangaLimit)} mangás
            </button>
          )}
        </section>
      )}
    </div>
  );
}
