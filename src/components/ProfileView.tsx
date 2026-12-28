import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, BookOpen, Film, RefreshCw } from 'lucide-react';
import { ActivityCharts, ScoreHistogram } from '@/src/components/ActivityCharts';
import { BannerHeader, type BannerOption } from '@/src/components/BannerHeader';
import { MediaImage } from '@/src/components/MediaImage';
import { ProgressBar } from '@/src/components/ProgressBar';
import {
  collapseConsecutiveActivities,
  dedupeEmptyListActivities,
  formatActivityActionText,
} from '@/src/lib/analytics';
import { batchLookupAnimeCovers } from '@/src/lib/anilist';
import {
  ANIME_MATCHER_VERSION,
  ANIME_STATUS_LABELS,
  computeMean,
  extractGroupMaxEpisodeHint,
  extractGroupYearHint,
  findBestAniListCandidate,
  formatFuzzyDate,
  formatIsoDate,
  formatMediaFormatLabel,
  fuzzyToDate,
  getCriticalMean,
  getGroupLatestThumbnail,
  inferGroupSingleSeason,
  isKnownWesternAnimationTitle,
  isSafeHttpUrl,
  isUnidentifiedWatchTitle,
  MANGA_STATUS_LABELS,
  readAnimeCoverCache,
  resolveCoverUrl,
  resolveEffectiveAnimeMetadata,
  resolveMatchedAnimeEntryForGroup,
  resolveMediaTitle,
  resolveWatchGroupTitle,
  translateGenre,
  writeAnimeCoverCache,
} from '@/src/lib/mediaHelpers';
import { computeAnimeWatchProgress } from '@/src/lib/progress';
import type {
  ActivityItem,
  AniListMedia,
  AnimeCoverCacheItem,
  AnimeSeriesGroup,
  AnimeSeriesMetadata,
  AtlasUserRole,
  BannerPreference,
  ChapterReference,
  LibraryEntry,
  WatchEvent,
} from '@/src/types/atlas';

type NavShortcutSection = 'mangas' | 'animes' | 'acompanhamento' | 'retrospectiva';

interface ProfileViewProps {
  username: string;
  userRole?: AtlasUserRole;
  mangaEntries: LibraryEntry[];
  animeEntries: LibraryEntry[];
  watchEvents: WatchEvent[];
  animeGroups: AnimeSeriesGroup[];
  animeMetadata: Record<string, AnimeSeriesMetadata>;
  animeCoverCache?: Record<string, AnimeCoverCacheItem>;
  onUpdateAnimeCoverCache?: (patch: Record<string, AnimeCoverCacheItem>) => void;
  aliases: Record<string, string>;
  mangaRatings?: Record<string, Record<string, number>>;
  animeRatings?: Record<string, Record<string, number>>;
  chapterRefs?: Record<string, number>;
  chapterSources?: Record<string, ChapterReference>;
  activities: ActivityItem[];
  activityError: string;
  activityLoading: boolean;
  animeLastSync: string | null;
  onRefreshActivity: () => void;
  onRefreshChapterSources?: () => Promise<void>;
  onRefreshMissingStaff?: () => Promise<void>;
  bannerPref: BannerPreference;
  onSaveBanner: (pref: BannerPreference) => Promise<void>;
  onUploadBanner: (file: File) => Promise<void>;
  onOpenManga: (id: number, discoverMedia?: AniListMedia) => void;
  onOpenAnimeSeries: (seriesId: string) => void;
  onOpenAnimeAniList: (id: number, discoverMedia?: AniListMedia) => void;
  onNavigateSection?: (section: NavShortcutSection) => void;
  readOnly?: boolean;
}

export function ProfileView({
  username,
  userRole = 'member',
  mangaEntries,
  animeEntries,
  watchEvents,
  animeGroups,
  animeMetadata,
  animeCoverCache: syncedCoverCache,
  onUpdateAnimeCoverCache,
  aliases,
  mangaRatings = {},
  animeRatings = {},
  activities,
  activityError,
  activityLoading,
  animeLastSync,
  onRefreshActivity,
  bannerPref,
  onSaveBanner,
  onUploadBanner,
  onOpenManga,
  onOpenAnimeSeries,
  onOpenAnimeAniList,
  onNavigateSection,
  readOnly = false,
}: ProfileViewProps) {
  const [scopeMode, setScopeMode] = useState<'manga' | 'anime' | 'consolidado'>('manga');
  const [localCoverCache, setLocalCoverCache] = useState<Record<string, AnimeCoverCacheItem>>(() =>
    readOnly ? {} : readAnimeCoverCache(),
  );
  const coverCache = syncedCoverCache ?? (readOnly ? {} : localCoverCache);
  const recentBatchLookupSigRef = useRef('');

  const activeCollection = useMemo(() => {
    if (scopeMode === 'manga') return mangaEntries;
    if (scopeMode === 'anime') return animeEntries;
    return [...mangaEntries, ...animeEntries];
  }, [scopeMode, mangaEntries, animeEntries]);

  const personalScoresList = useMemo(() => {
    const scores: number[] = [];
    for (const e of activeCollection) {
      const ratingsMap = e.media_type === 'ANIME' ? animeRatings : mangaRatings;
      const crit = getCriticalMean(ratingsMap[String(e.anilist_id)]);
      const effective = crit ?? (e.score > 0 ? e.score : null);
      if (effective !== null && effective > 0) scores.push(effective);
    }
    return scores;
  }, [activeCollection, mangaRatings, animeRatings]);

  const averagePersonalScore = personalScoresList.length
    ? computeMean(personalScoresList)
    : null;

  const getEffectiveActivityTs = useMemo(() => {
    const entryMap = new Map<string, LibraryEntry>();
    for (const e of mangaEntries) entryMap.set(`MANGA:${e.media.id}`, e);
    for (const e of animeEntries) entryMap.set(`ANIME:${e.media.id}`, e);
    return (a: ActivityItem): number => {
      const matched = entryMap.get(`${a.media.type}:${a.media.id}`);
      const completed = fuzzyToDate(matched?.completedAt);
      if (completed && Number.isFinite(completed.getTime()) && /conclu/i.test(activityActionText(a))) {
        return Math.floor(completed.getTime() / 1000);
      }
      return a.createdAt || 0;
    };
  }, [mangaEntries, animeEntries]);

  const sortedActivities = useMemo(
    () => [...activities].sort((a, b) => getEffectiveActivityTs(b) - getEffectiveActivityTs(a)),
    [activities, getEffectiveActivityTs],
  );

  const cleanedSortedActivities = useMemo(
    () =>
      dedupeEmptyListActivities(sortedActivities, (item) => {
        const ts = getEffectiveActivityTs(item);
        if (!Number.isFinite(ts) || ts <= 0) return '';
        const d = new Date(ts * 1000);
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      }),
    [sortedActivities, getEffectiveActivityTs],
  );

  const collapsedFeedActivities = useMemo(
    () => collapseConsecutiveActivities(cleanedSortedActivities).slice(0, 10),
    [cleanedSortedActivities],
  );

  const entryMediaById = useMemo(() => {
    const map = new Map<number, LibraryEntry['media']>();
    for (const e of mangaEntries) map.set(e.media.id, e.media);
    for (const e of animeEntries) map.set(e.media.id, e.media);
    return map;
  }, [mangaEntries, animeEntries]);

  const enrichActivityMedia = (media: ActivityItem['media']): ActivityItem['media'] => {
    const lib = entryMediaById.get(media.id);
    if (!lib) return media;
    const mergedSynonyms = [
      ...new Set([...(lib.synonyms || []), ...(media.synonyms || [])].filter(Boolean)),
    ];
    return {
      ...media,
      ...lib,
      title: {
        romaji: lib.title?.romaji || media.title?.romaji || null,
        english: lib.title?.english || media.title?.english || null,
        native: lib.title?.native || media.title?.native || null,
      },
      synonyms: mergedSynonyms.length ? mergedSynonyms : undefined,
      countryOfOrigin: lib.countryOfOrigin || media.countryOfOrigin,
    };
  };

  const totalChaptersRead = useMemo(
    () => mangaEntries.reduce((acc, e) => acc + Math.max(0, e.progress || 0), 0),
    [mangaEntries],
  );
  const totalVolumesRead = useMemo(
    () => mangaEntries.reduce((acc, e) => acc + Math.max(0, e.progressVolumes || 0), 0),
    [mangaEntries],
  );

  const watchStats = useMemo(() => {
    let completed = 0;
    let totalDurationMs = 0;
    let timedCount = 0;
    for (const w of watchEvents) {
      if (w.completed) completed++;
      if (w.duration_ms && w.duration_ms > 0 && w.completed) {
        totalDurationMs += w.duration_ms;
        timedCount++;
      }
    }
    return {
      completed,
      hoursConfirmed: totalDurationMs > 0 ? totalDurationMs / 3600000 : null,
      timedCount,
    };
  }, [watchEvents]);

  const bannerOptions: BannerOption[] = useMemo(
    () =>
      [...mangaEntries, ...animeEntries]
        .slice()
        .sort(
          (a, b) =>
            (b.score || 0) - (a.score || 0) ||
            (b.media.averageScore || 0) - (a.media.averageScore || 0),
        )
        .slice(0, 40)
        .map((e) => ({
          id: String(e.media.id),
          title: resolveMediaTitle(e.media, aliases),
          image: e.media.bannerImage || resolveCoverUrl(e.media),
          score: e.score || 0,
        })),
    [mangaEntries, animeEntries, aliases],
  );

  const topGenres = useMemo(() => {
    const map: Record<string, { count: number; scores: number[] }> = {};
    for (const e of activeCollection) {
      for (const g of e.media.genres || []) {
        const slot = (map[g] ??= { count: 0, scores: [] });
        slot.count++;
        if (e.score > 0) slot.scores.push(e.score);
      }
    }
    return Object.entries(map)
      .sort((a, b) => b[1].count - a[1].count)
      .slice(0, 8);
  }, [activeCollection]);

  const maxGenreCount = Math.max(1, ...topGenres.map(([, v]) => v.count));

  const statusCounts = useMemo(() => {
    const labels = scopeMode === 'anime' ? ANIME_STATUS_LABELS : MANGA_STATUS_LABELS;
    return Object.entries(labels)
      .map(([key, label]) => ({
        label,
        count: activeCollection.filter((e) => e.status === key).length,
      }))
      .filter((x) => x.count > 0);
  }, [activeCollection, scopeMode]);

  const formatCounts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const e of activeCollection) {
      const f = e.media.format || 'Não informado';
      map[f] = (map[f] || 0) + 1;
    }
    return Object.entries(map)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6);
  }, [activeCollection]);

  const longestActiveReads = useMemo(() => {
    const now = Date.now();
    return mangaEntries
      .filter((e) => e.status === 'CURRENT' && fuzzyToDate(e.startedAt))
      .map((e) => {
        const start = fuzzyToDate(e.startedAt)!;
        const days = Math.max(1, Math.round((now - start.getTime()) / 86400000));
        return { entry: e, days };
      })
      .sort((a, b) => b.days - a.days)
      .slice(0, 5);
  }, [mangaEntries]);

  const recentAnimes = useMemo(() => {
    const groupMap = new Map<string, AnimeSeriesGroup>();
    const groupByRowId = new Map<string, AnimeSeriesGroup>();
    for (const g of animeGroups) {
      groupMap.set(g.id, g);
      for (const r of g.rows) {
        if (r?.id) groupByRowId.set(r.id, g);
      }
    }
    const seenWorkIds = new Set<string>();
    const result: Array<{ row: WatchEvent; group: AnimeSeriesGroup | undefined; workId: string }> = [];
    const sorted = watchEvents
      .filter((row) => !isKnownWesternAnimationTitle(row.series || row.title))
      .slice()
      .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
    for (const row of sorted) {
      const group = groupByRowId.get(row.id) || groupMap.get(row.series_id || `sem-id-${row.id}`);
      const workId = group?.id || row.series_id || `sem-id-${row.id}`;
      if (seenWorkIds.has(workId)) continue;
      seenWorkIds.add(workId);
      result.push({ row, group, workId });
      if (result.length >= 6) break;
    }
    return result;
  }, [watchEvents, animeGroups]);

  const recentAnimeMatches = useMemo(() => {
    const out = new Map<string, LibraryEntry | null>();
    for (const { row, group, workId } of recentAnimes) {
      const seriesId = workId;
      if (out.has(seriesId)) continue;
      const rows = group?.rows || [row];
      const savedMeta = animeMetadata[seriesId];
      const candidateGroup: AnimeSeriesGroup = group || {
        id: seriesId,
        title: row.series || '',
        rows,
        latestDate: row.date || '',
        completeCount: row.completed ? 1 : 0,
        uniqueEpisodeCount: row.episode != null ? 1 : 0,
        years: new Set(row.date ? [row.date.slice(0, 4)] : []),
      };
      out.set(
        seriesId,
        resolveMatchedAnimeEntryForGroup(
          candidateGroup,
          animeEntries,
          aliases,
          savedMeta,
          coverCache[seriesId],
        ),
      );
    }
    return out;
  }, [recentAnimes, animeEntries, animeMetadata, aliases, coverCache]);

  useEffect(() => {
    if (readOnly || !recentAnimes.length) return;
    const missingBySeries = new Map<
      string,
      { seriesId: string; title: string; season: number | null }
    >();
    for (const { row, group, workId } of recentAnimes) {
      const seriesId = workId;
      if (missingBySeries.has(seriesId)) continue;
      if (recentAnimeMatches.get(seriesId)) continue;
      if (coverCache[seriesId]) continue;
      const saved = animeMetadata[seriesId];
      if (saved?.confirmed && saved.episodes && saved.episodes > 0) continue;
      const title = (saved?.customTitle?.trim() || row.series || group?.title || '').trim();
      if (!title || isUnidentifiedWatchTitle(title)) continue;
      missingBySeries.set(seriesId, {
        seriesId,
        title,
        season: inferGroupSingleSeason(group?.rows || [row]),
      });
    }
    if (!missingBySeries.size) return;
    const missingList = [...missingBySeries.values()];
    const sig = missingList.map((m) => `${m.seriesId}:${m.title}`).join('|');
    if (recentBatchLookupSigRef.current === sig) return;
    recentBatchLookupSigRef.current = sig;

    let cancelled = false;
    const uniqueTitles = [...new Set(missingList.map((m) => m.title))];
    batchLookupAnimeCovers(uniqueTitles)
      .then((res) => {
        if (cancelled) return;
        const patch: Record<string, AnimeCoverCacheItem> = {};
        for (const item of missingList) {
          const candidates = res[item.title] || [];
          const grp = animeGroups.find((g) => g.id === item.seriesId);
          const match = findBestAniListCandidate(
            item.title,
            candidates,
            aliases,
            item.season,
            grp ? extractGroupYearHint(grp, item.title) : null,
            grp ? extractGroupMaxEpisodeHint(grp.rows) : null,
          );
          if (match) {
            patch[item.seriesId] = {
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
            patch[item.seriesId] = {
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
        // fallback gracefully to local metadata/thumbnails
      });

    return () => {
      cancelled = true;
    };
  }, [readOnly, recentAnimes, recentAnimeMatches, coverCache, animeMetadata, aliases, onUpdateAnimeCoverCache]);

  function activityActionText(a: ActivityItem): string {
    return formatActivityActionText(a);
  }

  return (
    <div className="space-y-8">
      <BannerHeader
        scope="profile"
        eyebrow={userRole === 'admin' ? 'PERFIL DO LEITOR · ADMIN' : 'PERFIL DO LEITOR'}
        title={username || 'Minha Biblioteca'}
        preference={bannerPref}
        options={bannerOptions}
        onSavePreference={onSaveBanner}
        onUploadFile={onUploadBanner}
      >
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <div className="rounded-xl border border-white/10 bg-[#0d1420]/85 px-4 py-3 backdrop-blur">
            <p className="tabular-nums text-2xl font-bold text-[#eab56b]">{mangaEntries.length}</p>
            <p className="mt-0.5 text-xs text-[#a5b6cc]">Mangás</p>
          </div>
          <div className="rounded-xl border border-white/10 bg-[#0d1420]/85 px-4 py-3 backdrop-blur">
            <p className="tabular-nums text-2xl font-bold text-white">
              {totalChaptersRead.toLocaleString('pt-BR')}
            </p>
            <p className="mt-0.5 text-xs text-[#a5b6cc]">
              Capítulos lidos{totalVolumesRead > 0 ? ` · ${totalVolumesRead} vol.` : ''}
            </p>
          </div>
          <div className="rounded-xl border border-white/10 bg-[#0d1420]/85 px-4 py-3 backdrop-blur">
            <p className="tabular-nums text-2xl font-bold text-white">
              {averagePersonalScore === null ? '—' : averagePersonalScore.toFixed(2)}
            </p>
            <p className="mt-0.5 text-xs text-[#a5b6cc]">Média pessoal</p>
          </div>
          <div className="rounded-xl border border-white/10 bg-[#0d1420]/85 px-4 py-3 backdrop-blur">
            <p className="tabular-nums text-2xl font-bold text-[#43c9bf]">
              {animeEntries.length + animeGroups.length}
            </p>
            <p className="mt-0.5 text-xs text-[#a5b6cc]">Animes e séries</p>
          </div>
          <div className="rounded-xl border border-white/10 bg-[#0d1420]/85 px-4 py-3 backdrop-blur">
            <p className="tabular-nums text-2xl font-bold text-white">
              {watchStats.completed.toLocaleString('pt-BR')}
            </p>
            <p className="mt-0.5 text-xs text-[#a5b6cc]">Reproduções concluídas</p>
          </div>
          <div className="rounded-xl border border-white/10 bg-[#0d1420]/85 px-4 py-3 backdrop-blur">
            <p className="tabular-nums text-2xl font-bold text-white">
              {watchStats.hoursConfirmed !== null
                ? `${watchStats.hoursConfirmed.toFixed(0)}h`
                : '—'}
            </p>
            <p className="mt-0.5 text-xs text-[#a5b6cc]">
              {watchStats.hoursConfirmed !== null
                ? `Reprodução registrada (${watchStats.timedCount} ep.)`
                : 'Duração não informada'}
            </p>
          </div>
        </div>
      </BannerHeader>

      {/* Scope Toggle + Quick Library Shortcuts */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-xl border border-white/[0.08] bg-[#111824] p-1">
          {(
            [
              ['manga', `Mangás (${mangaEntries.length})`],
              ['anime', `Animes AniList (${animeEntries.length})`],
              ['consolidado', `Consolidado (${mangaEntries.length + animeEntries.length})`],
            ] as const
          ).map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              onClick={() => setScopeMode(mode)}
              className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                scopeMode === mode
                  ? 'bg-[#eab56b] text-[#140e06]'
                  : 'text-[#9eb0c7] hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {onNavigateSection && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => onNavigateSection('mangas')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#111824] px-3 py-1.5 text-xs font-medium text-[#eab56b] transition hover:border-[#eab56b]/40"
              >
                <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                Estante de Mangás
                <ArrowRight className="h-3 w-3" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => onNavigateSection('animes')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#111824] px-3 py-1.5 text-xs font-medium text-[#43c9bf] transition hover:border-[#43c9bf]/40"
              >
                <Film className="h-3.5 w-3.5" aria-hidden="true" />
                Catálogo de Animes
                <ArrowRight className="h-3 w-3" aria-hidden="true" />
              </button>
            </div>
          )}
          {animeLastSync && (
            <p className="tabular-nums text-xs text-[#7c8da5]">
              Última sincronização registrada: {new Date(animeLastSync).toLocaleString('pt-BR')}
            </p>
          )}
        </div>
      </div>

      {/* 3-column Identity & Recent Activity Overview */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left sidebar: Genres + Status distribution + Formats */}
        <aside className="space-y-6 lg:col-span-3">
          <section className="rounded-2xl border border-white/[0.07] bg-[#111824] p-5">
            <h2 className="font-display text-base font-semibold text-white">Gêneros favoritos</h2>
            <div className="mt-4 space-y-3">
              {topGenres.length ? (
                topGenres.map(([genre, info]) => (
                  <div key={genre} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-[#e2e8f0]">{translateGenre(genre)}</span>
                      <span className="tabular-nums text-[#9eb0c7]">
                        {info.count} · ★{' '}
                        {info.scores.length ? computeMean(info.scores).toFixed(1) : '—'}
                      </span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-[#1e293b]">
                      <div
                        className="h-full rounded-full bg-[#eab56b]"
                        style={{ width: `${(info.count / maxGenreCount) * 100}%` }}
                      />
                    </div>
                  </div>
                ))
              ) : (
                <p className="text-xs text-[#7c8da5]">
                  Sincronize o AniList para ver seus gêneros.
                </p>
              )}
            </div>
          </section>

          <section className="rounded-2xl border border-white/[0.07] bg-[#111824] p-5">
            <h2 className="font-display text-base font-semibold text-white">
              Distribuição por status
            </h2>
            <div className="mt-4 space-y-3">
              {statusCounts.length ? (
                statusCounts.map((item) => (
                  <div key={item.label} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-[#e2e8f0]">{item.label}</span>
                      <span className="tabular-nums text-[#9eb0c7]">{item.count}</span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-[#1e293b]">
                      <div
                        className="h-full rounded-full bg-[#43c9bf]"
                        style={{
                          width: `${activeCollection.length ? (item.count / activeCollection.length) * 100 : 0}%`,
                        }}
                      />
                    </div>
                  </div>
                ))
              ) : (
                <p className="text-xs text-[#7c8da5]">Nenhuma obra carregada.</p>
              )}
            </div>
          </section>

          <section className="rounded-2xl border border-white/[0.07] bg-[#111824] p-5">
            <h2 className="font-display text-base font-semibold text-white">Formatos na seleção</h2>
            <div className="mt-3 space-y-2.5">
              {formatCounts.length ? (
                formatCounts.map(([fmt, count]) => (
                  <div key={fmt} className="flex items-center justify-between text-xs">
                    <span className="text-[#cbd5e1]">{formatMediaFormatLabel(fmt)}</span>
                    <span className="tabular-nums font-semibold text-[#eab56b]">{count}</span>
                  </div>
                ))
              ) : (
                <p className="text-xs text-[#7c8da5]">Sem formatos registrados.</p>
              )}
            </div>
          </section>
        </aside>

        {/* Center column: Recent AniList feed + Recent Anime watches */}
        <div className="space-y-6 lg:col-span-6">
          <section className="rounded-2xl border border-white/[0.07] bg-[#111824] p-5">
            <div className="flex items-center justify-between gap-3">
              <h2 className="font-display text-base font-semibold text-white">
                Últimas leituras no AniList
              </h2>
              <button
                type="button"
                disabled={readOnly || activityLoading}
                onClick={readOnly ? undefined : onRefreshActivity}
                title={
                  readOnly
                    ? 'Modo somente leitura: apenas o dono pode atualizar o feed'
                    : 'Atualizar atividades do AniList'
                }
                aria-label={
                  readOnly
                    ? 'Feed em modo somente leitura'
                    : 'Atualizar feed de atividades do AniList'
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#172030] px-3 py-1.5 text-xs font-medium text-[#d7e0ec] transition hover:border-[#eab56b]/50 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3 w-3 ${!readOnly && activityLoading ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                {readOnly ? 'Somente leitura' : 'Atualizar feed'}
              </button>
            </div>

            {activityError ? (
              <p className="mt-3 text-xs text-[#9eb0c7]">{activityError}</p>
            ) : activities.length ? (
              <>
                <div className="mt-4 flex gap-3 overflow-x-auto pb-2">
                  {collapsedFeedActivities.map((a) => {
                    const richMedia = enrichActivityMedia(a.media);
                    const actTitle = resolveMediaTitle(richMedia, aliases);
                    const matchedEntry =
                      a.media.type === 'ANIME'
                        ? animeEntries.find((e) => e.media.id === a.media.id)
                        : mangaEntries.find((e) => e.media.id === a.media.id);
                    const actYear = new Date(a.createdAt * 1000).getFullYear();
                    const completedYear = matchedEntry?.completedAt?.year;
                    const showCompletedYear =
                      Boolean(completedYear) &&
                      completedYear !== actYear &&
                      /conclu/i.test(activityActionText(a));
                    return (
                      <button
                        key={a.id}
                        type="button"
                        onClick={() =>
                          a.media.type === 'ANIME'
                            ? onOpenAnimeAniList(a.media.id, richMedia)
                            : onOpenManga(a.media.id, richMedia)
                        }
                        className="group w-28 shrink-0 text-left focus-visible:outline-2 focus-visible:outline-[#eab56b]"
                      >
                        <div className="aspect-[2/3] overflow-hidden rounded-lg border border-white/10 bg-[#0c121c]">
                          <MediaImage
                            src={resolveCoverUrl(richMedia)}
                            alt={actTitle}
                            title={actTitle}
                            kind={a.media.type === 'ANIME' ? 'anime' : 'manga'}
                          />
                        </div>
                        <p className="mt-2 truncate text-xs font-semibold text-[#eef2f7] group-hover:text-[#eab56b]">
                          {actTitle}
                        </p>
                        <p className="truncate text-[11px] text-[#9eb0c7]">
                          {activityActionText(a)}
                        </p>
                        <p className="tabular-nums text-[10px] text-[#7c8da5]">
                          {showCompletedYear
                            ? `Concl. ${completedYear}`
                            : new Date(a.createdAt * 1000).toLocaleDateString('pt-BR')}
                        </p>
                      </button>
                    );
                  })}
                </div>

                <div className="mt-4 border-t border-white/[0.06] pt-4">
                  <h3 className="text-xs font-semibold text-[#cbd5e1]">
                    Histórico recente do AniList
                  </h3>
                  <div className="mt-2.5 max-h-64 divide-y divide-white/[0.05] overflow-y-auto">
                    {cleanedSortedActivities.slice(0, 15).map((a) => {
                      const richMedia = enrichActivityMedia(a.media);
                      const actTitle = resolveMediaTitle(richMedia, aliases);
                      const matchedEntry =
                        a.media.type === 'ANIME'
                          ? animeEntries.find((e) => e.media.id === a.media.id)
                          : mangaEntries.find((e) => e.media.id === a.media.id);
                      const actYear = new Date(a.createdAt * 1000).getFullYear();
                      const completedYear = matchedEntry?.completedAt?.year;
                      const showCompletedYear =
                        Boolean(completedYear) &&
                        completedYear !== actYear &&
                        /conclu/i.test(activityActionText(a));
                      return (
                        <button
                          key={`hist-${a.id}`}
                          type="button"
                          onClick={() =>
                            a.media.type === 'ANIME'
                              ? onOpenAnimeAniList(a.media.id, richMedia)
                              : onOpenManga(a.media.id, richMedia)
                          }
                          className="flex w-full items-center gap-3 py-2 text-left transition hover:bg-white/[0.03]"
                        >
                          <div className="h-10 w-7 shrink-0 overflow-hidden rounded bg-[#0c121c]">
                            <MediaImage
                              src={resolveCoverUrl(richMedia)}
                              alt={actTitle}
                              kind={a.media.type === 'ANIME' ? 'anime' : 'manga'}
                            />
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-xs font-semibold text-white">{actTitle}</p>
                            <p className="truncate text-[11px] text-[#8d9fb6]">
                              {activityActionText(a)}
                            </p>
                          </div>
                          <time className="tabular-nums shrink-0 text-[11px] text-[#7c8da5]">
                            {showCompletedYear
                              ? `Concl. ${completedYear} · reg. ${new Date(a.createdAt * 1000).toLocaleDateString('pt-BR')}`
                              : new Date(a.createdAt * 1000).toLocaleDateString('pt-BR')}
                          </time>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </>
            ) : (
              <p className="mt-3 text-xs text-[#8d9fb6]">
                {activityLoading
                  ? 'Consultando atividades do AniList…'
                  : 'Nenhuma atividade recente encontrada.'}
              </p>
            )}
          </section>

          {(recentAnimes.length > 0 || animeEntries.length > 0) && (
            <section className="rounded-2xl border border-white/[0.07] bg-[#111824] p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-base font-semibold text-white">
                    Reproduções recentes de animes
                  </h2>
                  <p className="text-xs text-[#8d9fb6]">
                    Streaming ({watchEvents.length.toLocaleString('pt-BR')} reproduções) e coleção
                    AniList ({animeEntries.length} animes).
                  </p>
                </div>
                {onNavigateSection && (
                  <button
                    type="button"
                    onClick={() => onNavigateSection('animes')}
                    className="text-xs font-medium text-[#43c9bf] hover:underline"
                  >
                    Ver todos →
                  </button>
                )}
              </div>

              {recentAnimes.length > 0 ? (
                <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {recentAnimes.map(({ row, group, workId }) => {
                    const seriesId = workId;
                    const rows = group?.rows || [row];
                    const matchedEntry = recentAnimeMatches.get(seriesId) ?? null;
                    const cachedCover = coverCache[seriesId];
                    const effectiveMeta = resolveEffectiveAnimeMetadata(
                      rows,
                      animeMetadata[seriesId],
                      matchedEntry?.media,
                      cachedCover,
                    );
                    const model = computeAnimeWatchProgress(rows, effectiveMeta);
                    const seriesTitle = resolveWatchGroupTitle(
                      group || { id: seriesId, title: row.series || '' },
                      animeMetadata[seriesId],
                      matchedEntry?.media,
                      cachedCover,
                      aliases,
                    );
                    const cardArt =
                      resolveCoverUrl(matchedEntry?.media) ||
                      (cachedCover?.url && isSafeHttpUrl(cachedCover.url) ? cachedCover.url : '') ||
                      (isSafeHttpUrl(row.thumbnail) ? row.thumbnail! : '') ||
                      getGroupLatestThumbnail(rows);
                    return (
                      <button
                        key={row.id}
                        type="button"
                        onClick={() => onOpenAnimeSeries(seriesId)}
                        className="flex items-center gap-3.5 rounded-xl border border-white/[0.08] bg-[#0c121c] p-3.5 text-left transition hover:border-[#43c9bf]/50"
                      >
                        <div className="aspect-[2/3] w-14 shrink-0 overflow-hidden rounded-lg border border-white/10 bg-[#090d14]">
                          <MediaImage
                            src={cardArt}
                            alt={seriesTitle}
                            title={seriesTitle}
                            kind="anime"
                          />
                        </div>
                        <div className="min-w-0 flex-1 space-y-2">
                          <div>
                            <p className="truncate text-sm font-semibold text-white">
                              {seriesTitle}
                            </p>
                            <p className="mt-0.5 truncate text-xs text-[#8d9fb6]">
                              {formatIsoDate(row.date)} ·{' '}
                              {row.episode != null
                                ? `Ep. ${row.episode}`
                                : 'Episódio não informado'}{' '}
                              · {row.completed ? 'Concluída' : 'Parcial'}
                            </p>
                          </div>
                          <ProgressBar model={model} unit="episódios assistidos" compact />
                        </div>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
                  {animeEntries.slice(0, 6).map((e) => (
                    <button
                      key={e.anilist_id}
                      type="button"
                      onClick={() => onOpenAnimeAniList(e.anilist_id)}
                      className="text-left"
                    >
                      <div className="aspect-[2/3] overflow-hidden rounded-lg border border-white/10">
                        <MediaImage
                          src={resolveCoverUrl(e.media)}
                          alt={resolveMediaTitle(e.media, aliases)}
                          kind="anime"
                        />
                      </div>
                      <p className="mt-1.5 truncate text-xs font-medium text-white">
                        {resolveMediaTitle(e.media, aliases)}
                      </p>
                    </button>
                  ))}
                </div>
              )}
            </section>
          )}
        </div>

        {/* Right sidebar: Heatmap + Weekday/Hour charts + Longest reads + Score distribution */}
        <aside className="space-y-6 lg:col-span-3">
          <section className="rounded-2xl border border-white/[0.07] bg-[#111824] p-5">
            <ActivityCharts
              activities={activities}
              watchEvents={watchEvents}
              activityLoading={activityLoading}
              activityError={activityError}
              compact
            />
          </section>

          <section className="rounded-2xl border border-white/[0.07] bg-[#111824] p-5">
            <h2 className="font-display text-base font-semibold text-white">Leituras mais longas</h2>
            <div className="mt-3 space-y-2.5">
              {longestActiveReads.length ? (
                longestActiveReads.map(({ entry, days }) => {
                  const name = resolveMediaTitle(entry.media, aliases);
                  return (
                    <button
                      key={entry.media.id}
                      type="button"
                      onClick={() => onOpenManga(entry.media.id)}
                      className="flex w-full items-center gap-3 rounded-lg p-1.5 text-left transition hover:bg-white/[0.04]"
                    >
                      <div className="h-11 w-8 shrink-0 overflow-hidden rounded bg-[#0c121c]">
                        <MediaImage src={resolveCoverUrl(entry.media)} alt={name} />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-semibold text-white">{name}</p>
                        <p className="tabular-nums text-[11px] text-[#9eb0c7]">
                          {days.toLocaleString('pt-BR')} dias · desde{' '}
                          {formatFuzzyDate(entry.startedAt)}
                        </p>
                      </div>
                    </button>
                  );
                })
              ) : (
                <p className="text-xs text-[#7c8da5]">Datas de início não disponíveis.</p>
              )}
            </div>
          </section>

          <section className="rounded-2xl border border-white/[0.07] bg-[#111824] p-5">
            <ScoreHistogram
              scores={personalScoresList}
              totalCount={activeCollection.length}
              title="Notas pessoais"
              accent={scopeMode === 'anime' ? 'cyan' : 'gold'}
            />
          </section>
        </aside>
      </div>
    </div>
  );
}
