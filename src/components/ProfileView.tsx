import { useEffect, useMemo, useRef, useState } from 'react';
import { Clock, RefreshCw } from 'lucide-react';
import { ActivityCharts, ScoreHistogram } from '@/src/components/ActivityCharts';
import { BannerHeader, type BannerOption } from '@/src/components/BannerHeader';
import { MediaImage } from '@/src/components/MediaImage';
import { ProgressBar } from '@/src/components/ProgressBar';
import { collapseConsecutiveActivities } from '@/src/lib/analytics';
import { batchLookupAnimeCovers } from '@/src/lib/anilist';
import {
  ANIME_MATCHER_VERSION,
  ANIME_STATUS_LABELS,
  classifyMangaOrigin,
  computeMean,
  findBestAniListCandidate,
  findBestAnimeEntryForSeries,
  formatFuzzyDate,
  formatIsoDate,
  fuzzyToDate,
  getCriticalMean,
  getGroupLatestThumbnail,
  inferGroupSingleSeason,
  isSafeHttpUrl,
  MANGA_STATUS_LABELS,
  PUBLICATION_FILTER_OPTIONS,
  publicationLabel,
  readAnimeCoverCache,
  resolveCoverUrl,
  resolveCreators,
  resolveEffectiveAnimeMetadata,
  resolveEffectivePublicationStatus,
  resolveMediaTitle,
  translateGenre,
  writeAnimeCoverCache,
} from '@/src/lib/mediaHelpers';
import {
  collator,
  computeAnimeWatchProgress,
  computeMangaProgress,
  matchesSearch,
} from '@/src/lib/progress';
import type {
  ActivityItem,
  AnimeCoverCacheItem,
  AnimeSeriesGroup,
  AnimeSeriesMetadata,
  BannerPreference,
  ChapterReference,
  LibraryEntry,
  WatchEvent,
} from '@/src/types/atlas';

interface ProfileViewProps {
  username: string;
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
  chapterRefs: Record<string, number>;
  chapterSources: Record<string, ChapterReference>;
  activities: ActivityItem[];
  activityError: string;
  activityLoading: boolean;
  animeLastSync: string | null;
  onRefreshActivity: () => void;
  onRefreshChapterSources: () => Promise<void>;
  onRefreshMissingStaff: () => Promise<void>;
  bannerPref: BannerPreference;
  onSaveBanner: (pref: BannerPreference) => Promise<void>;
  onUploadBanner: (file: File) => Promise<void>;
  onOpenManga: (id: number) => void;
  onOpenAnimeSeries: (seriesId: string) => void;
  onOpenAnimeAniList: (id: number) => void;
}

export function ProfileView({
  username,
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
  chapterRefs,
  chapterSources,
  activities,
  activityError,
  activityLoading,
  animeLastSync,
  onRefreshActivity,
  onRefreshChapterSources,
  onRefreshMissingStaff,
  bannerPref,
  onSaveBanner,
  onUploadBanner,
  onOpenManga,
  onOpenAnimeSeries,
  onOpenAnimeAniList,
}: ProfileViewProps) {
  const [scopeMode, setScopeMode] = useState<'manga' | 'anime' | 'consolidado'>('manga');
  const [query, setQuery] = useState('');
  const [classFilter, setClassFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [publicationFilter, setPublicationFilter] = useState('');
  const [yearFilter, setYearFilter] = useState('');
  const [authorFilter, setAuthorFilter] = useState('');
  const [sortBy, setSortBy] = useState('recent');
  const [limit, setLimit] = useState(30);
  const [refreshingChapters, setRefreshingChapters] = useState(false);
  const [refreshingStaff, setRefreshingStaff] = useState(false);
  const [localCoverCache, setLocalCoverCache] = useState<Record<string, AnimeCoverCacheItem>>(readAnimeCoverCache);
  const coverCache = syncedCoverCache ?? localCoverCache;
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

  const collapsedFeedActivities = useMemo(
    () => collapseConsecutiveActivities(activities).slice(0, 10),
    [activities],
  );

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
        .sort((a, b) => (b.score || 0) - (a.score || 0) || (b.media.averageScore || 0) - (a.media.averageScore || 0))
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
    return Object.entries(map).sort((a, b) => b[1] - a[1]).slice(0, 6);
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

  const filterChoices = useMemo(() => {
    const classes = [...new Set(mangaEntries.map((e) => classifyMangaOrigin(e.media)))].sort();
    const statuses = [
      ...new Set(mangaEntries.map((e) => MANGA_STATUS_LABELS[e.status || ''] || e.status || '')),
    ]
      .filter(Boolean)
      .sort();
    const years = [
      ...new Set(mangaEntries.map((e) => String(e.media.startDate?.year || '')).filter(Boolean)),
    ].sort((a, b) => b.localeCompare(a));
    const authors = [
      ...new Set(mangaEntries.flatMap((e) => resolveCreators(e.media).names)),
    ].sort((a, b) => collator.compare(a, b));
    const observedPubs = [
      ...new Set(
        mangaEntries.map((e) =>
          publicationLabel(
            resolveEffectivePublicationStatus(e.media, chapterSources[String(e.media.id)]),
          ),
        ),
      ),
    ].filter(Boolean);
    const publications = [
      ...PUBLICATION_FILTER_OPTIONS,
      ...observedPubs
        .filter((v) => !(PUBLICATION_FILTER_OPTIONS as readonly string[]).includes(v))
        .sort((a, b) => collator.compare(a, b)),
    ];
    return { classes, statuses, publications, years, authors };
  }, [mangaEntries, chapterSources]);

  const filteredEntries = useMemo(() => {
    const list = mangaEntries.filter((e) => {
      const m = e.media;
      const title = resolveMediaTitle(m, aliases);
      const creators = resolveCreators(m);
      const statusName = MANGA_STATUS_LABELS[e.status || ''] || e.status || '';
      const effectivePub = resolveEffectivePublicationStatus(m, chapterSources[String(m.id)]);
      return (
        matchesSearch(query, [title, m.title?.english, m.title?.romaji, ...creators.names]) &&
        (!classFilter || classifyMangaOrigin(m) === classFilter) &&
        (!statusFilter || statusName === statusFilter) &&
        (!publicationFilter || publicationLabel(effectivePub) === publicationFilter) &&
        (!yearFilter || String(m.startDate?.year || '') === yearFilter) &&
        (!authorFilter || creators.names.includes(authorFilter))
      );
    });

    list.sort((a, b) => {
      if (sortBy === 'score') return (b.score || 0) - (a.score || 0);
      if (sortBy === 'progress') return (b.progress || 0) - (a.progress || 0);
      if (sortBy === 'title') {
        return collator.compare(
          resolveMediaTitle(a.media, aliases),
          resolveMediaTitle(b.media, aliases),
        );
      }
      return (b.updatedAt || 0) - (a.updatedAt || 0);
    });

    return list;
  }, [
    mangaEntries,
    aliases,
    query,
    classFilter,
    statusFilter,
    publicationFilter,
    yearFilter,
    authorFilter,
    sortBy,
    chapterSources,
  ]);

  const recentAnimes = useMemo(() => {
    const groupMap = new Map(animeGroups.map((g) => [g.id, g]));
    return watchEvents
      .slice()
      .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))
      .slice(0, 6)
      .map((row) => ({
        row,
        group: groupMap.get(row.series_id || `sem-id-${row.id}`),
      }));
  }, [watchEvents, animeGroups]);

  const recentAnimeMatches = useMemo(() => {
    const out = new Map<string, LibraryEntry | null>();
    for (const { row, group } of recentAnimes) {
      const seriesId = row.series_id || `sem-id-${row.id}`;
      if (out.has(seriesId)) continue;
      const rows = group?.rows || [row];
      const title = row.series || group?.title || '';
      const season = inferGroupSingleSeason(rows);
      out.set(seriesId, findBestAnimeEntryForSeries(title, animeEntries, aliases, season));
    }
    return out;
  }, [recentAnimes, animeEntries, aliases]);

  useEffect(() => {
    if (!recentAnimes.length) return;
    const missingBySeries = new Map<
      string,
      { seriesId: string; title: string; season: number | null }
    >();
    for (const { row, group } of recentAnimes) {
      const seriesId = row.series_id || `sem-id-${row.id}`;
      if (missingBySeries.has(seriesId)) continue;
      if (recentAnimeMatches.get(seriesId)) continue;
      if (coverCache[seriesId]) continue;
      const saved = animeMetadata[seriesId];
      if (saved?.confirmed && saved.episodes && saved.episodes > 0) continue;
      const title = (row.series || group?.title || '').trim();
      if (!title || title === 'Título não identificado') continue;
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
          const match = findBestAniListCandidate(
            item.title,
            candidates,
            aliases,
            item.season,
          );
          if (match) {
            patch[item.seriesId] = {
              url: match.coverImage?.extraLarge || match.coverImage?.large || null,
              bannerImage: match.bannerImage || undefined,
              id: match.id,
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
        } else {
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
  }, [recentAnimes, recentAnimeMatches, coverCache, animeMetadata, aliases, onUpdateAnimeCoverCache]);

  const missingStaffCount = useMemo(
    () =>
      mangaEntries.filter(
        (e) => !(e.media.staff?.edges || []).some((s) => Boolean(s.role && s.node?.name?.full)),
      ).length,
    [mangaEntries],
  );

  function activityActionText(a: ActivityItem): string {
    const status = (a.status || '').toLowerCase();
    const prog = a.progress ? ` ${a.progress}` : '';
    if (status.includes('read')) return `Leu capítulo${prog}`;
    if (status.includes('watched')) return `Assistiu ep.${prog}`;
    if (status.includes('completed')) return 'Concluiu a obra';
    if (status.includes('plans')) return 'Adicionou aos planejados';
    if (status.includes('paused')) return 'Pausou';
    if (status.includes('dropped')) return 'Abandonou';
    return `${a.status || 'Atualizou'}${prog}`;
  }

  return (
    <div className="space-y-8">
      <BannerHeader
        scope="profile"
        eyebrow="PERFIL DO LEITOR"
        title={username || 'Minha Biblioteca'}
        subtitle="Panorama real de mangás, animes, histórico datado de leitura/reprodução e avaliações pessoais."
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

      {/* Scope Toggle between Manga / Anime / Consolidado (without mixing units) */}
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

        {animeLastSync && (
          <p className="tabular-nums text-xs text-[#7c8da5]">
            Última sincronização registrada: {new Date(animeLastSync).toLocaleString('pt-BR')}
          </p>
        )}
      </div>

      {/* Classic 3-column Python Profile Layout */}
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
                        {info.count} · ★ {info.scores.length ? computeMean(info.scores).toFixed(1) : '—'}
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
                <p className="text-xs text-[#7c8da5]">Sincronize o AniList para ver seus gêneros.</p>
              )}
            </div>
          </section>

          <section className="rounded-2xl border border-white/[0.07] bg-[#111824] p-5">
            <h2 className="font-display text-base font-semibold text-white">Distribuição por status</h2>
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
                    <span className="text-[#cbd5e1]">{fmt}</span>
                    <span className="tabular-nums font-semibold text-[#eab56b]">{count}</span>
                  </div>
                ))
              ) : (
                <p className="text-xs text-[#7c8da5]">Sem formatos registrados.</p>
              )}
            </div>
          </section>
        </aside>

        {/* Center column: Recent AniList feed + Quick Collection */}
        <div className="space-y-6 lg:col-span-6">
          <section className="rounded-2xl border border-white/[0.07] bg-[#111824] p-5">
            <div className="flex items-center justify-between gap-3">
              <h2 className="font-display text-base font-semibold text-white">
                Últimas leituras no AniList
              </h2>
              <button
                type="button"
                disabled={activityLoading}
                onClick={onRefreshActivity}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#172030] px-3 py-1.5 text-xs font-medium text-[#d7e0ec] transition hover:border-[#eab56b]/50 disabled:opacity-50"
              >
                <RefreshCw className={`h-3 w-3 ${activityLoading ? 'animate-spin' : ''}`} aria-hidden="true" />
                Atualizar feed
              </button>
            </div>

            {activityError ? (
              <p className="mt-3 text-xs text-[#9eb0c7]">{activityError}</p>
            ) : activities.length ? (
              <>
                <div className="mt-4 flex gap-3 overflow-x-auto pb-2">
                  {collapsedFeedActivities.map((a) => (
                    <button
                      key={a.id}
                      type="button"
                      onClick={() =>
                        a.media.type === 'ANIME'
                          ? onOpenAnimeAniList(a.media.id)
                          : onOpenManga(a.media.id)
                      }
                      className="group w-28 shrink-0 text-left focus-visible:outline-2 focus-visible:outline-[#eab56b]"
                    >
                      <div className="aspect-[2/3] overflow-hidden rounded-lg border border-white/10 bg-[#0c121c]">
                        <MediaImage
                          src={resolveCoverUrl(a.media)}
                          alt={resolveMediaTitle(a.media, aliases)}
                          title={resolveMediaTitle(a.media, aliases)}
                          kind={a.media.type === 'ANIME' ? 'anime' : 'manga'}
                        />
                      </div>
                      <p className="mt-2 truncate text-xs font-semibold text-[#eef2f7] group-hover:text-[#eab56b]">
                        {resolveMediaTitle(a.media, aliases)}
                      </p>
                      <p className="truncate text-[11px] text-[#9eb0c7]">{activityActionText(a)}</p>
                      <p className="tabular-nums text-[10px] text-[#7c8da5]">
                        {new Date(a.createdAt * 1000).toLocaleDateString('pt-BR')}
                      </p>
                    </button>
                  ))}
                </div>

                {/* Activity history list (15 items like legacy Python) */}
                <div className="mt-4 border-t border-white/[0.06] pt-4">
                  <h3 className="text-xs font-semibold text-[#cbd5e1]">Histórico recente do AniList</h3>
                  <div className="mt-2.5 max-h-64 divide-y divide-white/[0.05] overflow-y-auto">
                    {activities.slice(0, 15).map((a) => (
                      <button
                        key={`hist-${a.id}`}
                        type="button"
                        onClick={() =>
                          a.media.type === 'ANIME'
                            ? onOpenAnimeAniList(a.media.id)
                            : onOpenManga(a.media.id)
                        }
                        className="flex w-full items-center gap-3 py-2 text-left transition hover:bg-white/[0.03]"
                      >
                        <div className="h-10 w-7 shrink-0 overflow-hidden rounded bg-[#0c121c]">
                          <MediaImage
                            src={resolveCoverUrl(a.media)}
                            alt={resolveMediaTitle(a.media, aliases)}
                            kind={a.media.type === 'ANIME' ? 'anime' : 'manga'}
                          />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-semibold text-white">
                            {resolveMediaTitle(a.media, aliases)}
                          </p>
                          <p className="truncate text-[11px] text-[#8d9fb6]">{activityActionText(a)}</p>
                        </div>
                        <time className="tabular-nums shrink-0 text-[11px] text-[#7c8da5]">
                          {new Date(a.createdAt * 1000).toLocaleDateString('pt-BR')}
                        </time>
                      </button>
                    ))}
                  </div>
                </div>
              </>
            ) : (
              <p className="mt-3 text-xs text-[#8d9fb6]">
                {activityLoading ? 'Consultando atividades do AniList…' : 'Nenhuma atividade recente encontrada.'}
              </p>
            )}
          </section>

          <section className="rounded-2xl border border-white/[0.07] bg-[#111824] p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-base font-semibold text-white">Minha coleção rápida</h2>
                <p className="tabular-nums text-xs text-[#8d9fb6]">
                  {filteredEntries.length} {filteredEntries.length === 1 ? 'resultado' : 'resultados'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {missingStaffCount > 0 && (
                  <button
                    type="button"
                    disabled={refreshingStaff}
                    onClick={async () => {
                      setRefreshingStaff(true);
                      try {
                        await onRefreshMissingStaff();
                      } finally {
                        setRefreshingStaff(false);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-200 transition hover:bg-amber-500/20 disabled:opacity-50"
                  >
                    <RefreshCw className={`h-3 w-3 ${refreshingStaff ? 'animate-spin' : ''}`} aria-hidden="true" />
                    Completar autoria ({missingStaffCount})
                  </button>
                )}

                <button
                  type="button"
                  disabled={refreshingChapters}
                  onClick={async () => {
                    setRefreshingChapters(true);
                    try {
                      await onRefreshChapterSources();
                    } finally {
                      setRefreshingChapters(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#172030] px-3 py-1.5 text-xs font-medium text-[#d7e0ec] transition hover:border-[#eab56b]/50 disabled:opacity-50"
                >
                  <RefreshCw className={`h-3 w-3 ${refreshingChapters ? 'animate-spin' : ''}`} aria-hidden="true" />
                  Atualizar capítulos
                </button>
              </div>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              <input
                type="search"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setLimit(30);
                }}
                placeholder="Buscar título ou autor…"
                className="rounded-lg border border-white/10 bg-[#0a0f17] px-3 py-2 text-xs text-white placeholder-[#687991] outline-none focus:border-[#eab56b] sm:col-span-2 lg:col-span-3"
              />
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="rounded-lg border border-white/10 bg-[#0a0f17] px-2.5 py-2 text-xs text-white"
              >
                <option value="">Todos os status</option>
                {filterChoices.statuses.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
              <select
                value={classFilter}
                onChange={(e) => setClassFilter(e.target.value)}
                className="rounded-lg border border-white/10 bg-[#0a0f17] px-2.5 py-2 text-xs text-white"
              >
                <option value="">Todas as origens</option>
                {filterChoices.classes.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value)}
                className="rounded-lg border border-white/10 bg-[#0a0f17] px-2.5 py-2 text-xs text-white"
              >
                <option value="recent">Atualização recente</option>
                <option value="score">Maior nota</option>
                <option value="progress">Mais capítulos</option>
                <option value="title">Ordem alfabética</option>
              </select>
              <select
                aria-label="Filtrar por situação da obra"
                value={publicationFilter}
                onChange={(e) => setPublicationFilter(e.target.value)}
                className="rounded-lg border border-white/10 bg-[#0a0f17] px-2.5 py-2 text-xs text-white"
              >
                <option value="">Situação da obra</option>
                {filterChoices.publications.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
              <select
                value={yearFilter}
                onChange={(e) => setYearFilter(e.target.value)}
                className="rounded-lg border border-white/10 bg-[#0a0f17] px-2.5 py-2 text-xs text-white"
              >
                <option value="">Todos os anos</option>
                {filterChoices.years.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
              <select
                value={authorFilter}
                onChange={(e) => setAuthorFilter(e.target.value)}
                className="rounded-lg border border-white/10 bg-[#0a0f17] px-2.5 py-2 text-xs text-white"
              >
                <option value="">Todos os autores</option>
                {filterChoices.authors.map((a) => (
                  <option key={a} value={a}>
                    {a}
                  </option>
                ))}
              </select>
            </div>

            <div className="mt-4 divide-y divide-white/[0.06]">
              {filteredEntries.slice(0, limit).map((e) => {
                const m = e.media;
                const name = resolveMediaTitle(m, aliases);
                const model = computeMangaProgress(
                  e,
                  chapterRefs[String(m.id)],
                  chapterSources[String(m.id)],
                );
                const creators = resolveCreators(m);
                const effectivePub = resolveEffectivePublicationStatus(m, chapterSources[String(m.id)]);
                const isHiatus = effectivePub === 'HIATUS';

                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => onOpenManga(m.id)}
                    className="flex w-full items-center gap-3.5 py-3 text-left transition hover:bg-white/[0.03] focus-visible:outline-2 focus-visible:outline-[#eab56b]"
                  >
                    <div className="h-16 w-11 shrink-0 overflow-hidden rounded-md border border-white/10 bg-[#0c121c]">
                      <MediaImage src={resolveCoverUrl(m)} alt={name} title={name} />
                    </div>
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex items-baseline justify-between gap-2">
                        <p className="truncate text-sm font-semibold text-white">{name}</p>
                        <span className="tabular-nums shrink-0 text-xs font-semibold text-[#eab56b]">
                          ★ {e.score > 0 ? e.score.toFixed(1) : '—'}
                        </span>
                      </div>
                      <p className="flex flex-wrap items-center gap-x-1.5 truncate text-[11px] text-[#8d9fb6]">
                        <span>
                          {classifyMangaOrigin(m)} · {MANGA_STATUS_LABELS[e.status || ''] || e.status} ·
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 font-medium ${
                            isHiatus
                              ? 'text-sky-300'
                              : effectivePub === 'FINISHED'
                                ? 'text-emerald-300/90'
                                : effectivePub === 'CANCELLED'
                                  ? 'text-rose-300/90'
                                  : 'text-[#9eb0c7]'
                          }`}
                        >
                          {isHiatus && <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />}
                          {publicationLabel(effectivePub)}
                        </span>
                        <span>· {creators.summary}</span>
                      </p>
                      <ProgressBar
                        model={model}
                        unit="cap."
                        entryStatus={e.status}
                        publicationStatus={effectivePub}
                        compact
                      />
                    </div>
                  </button>
                );
              })}

              {filteredEntries.length === 0 && (
                <p className="py-8 text-center text-xs text-[#7c8da5]">
                  Nenhuma obra encontrada com os filtros selecionados.
                </p>
              )}
            </div>

            {filteredEntries.length > limit && (
              <button
                type="button"
                onClick={() => setLimit((n) => n + 40)}
                className="mt-4 w-full rounded-lg border border-white/10 bg-[#172030] py-2 text-xs font-semibold text-[#d7e0ec] transition hover:border-[#eab56b]/50"
              >
                Mostrar mais obras ({filteredEntries.length - limit} restantes)
              </button>
            )}
          </section>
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
            <p className="mt-1 text-[11px] text-[#8d9fb6]">
              Dias corridos desde a data de início registrada no AniList (não equivale a tempo ativo de leitura).
            </p>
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
                          {days.toLocaleString('pt-BR')} dias · desde {formatFuzzyDate(entry.startedAt)}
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

      {/* Anime Recent Strip */}
      {(recentAnimes.length > 0 || animeEntries.length > 0) && (
        <section className="rounded-2xl border border-white/[0.07] bg-[#111824] p-5">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-semibold text-white">
                Reproduções recentes de animes
              </h2>
              <p className="text-xs text-[#8d9fb6]">
                Histórico Crunchyroll ({watchEvents.length.toLocaleString('pt-BR')} reproduções) e coleção AniList ({animeEntries.length} animes).
              </p>
            </div>
          </div>

          {recentAnimes.length > 0 ? (
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {recentAnimes.map(({ row, group }) => {
                const seriesId = row.series_id || `sem-id-${row.id}`;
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
                const seriesTitle = row.series || 'Título não identificado';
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
                          {row.episode != null ? `Ep. ${row.episode}` : 'Episódio não informado'} ·{' '}
                          {row.completed ? 'Concluída' : 'Parcial'}
                        </p>
                      </div>
                      <ProgressBar model={model} unit="episódios assistidos" compact />
                    </div>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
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
  );
}
