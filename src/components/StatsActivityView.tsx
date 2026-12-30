import { useMemo, useState } from 'react';
import { CalendarRange, Flame, RefreshCw } from 'lucide-react';
import { ActivityCharts, ScoreHistogram } from '@/src/components/ActivityCharts';
import { MediaImage } from '@/src/components/MediaImage';
import { buildRealTimelineEvents, dedupeEmptyListActivities, summarizeTimeline } from '@/src/lib/analytics';
import {
  ANIME_STATUS_LABELS,
  classifyMangaOrigin,
  computeMean,
  formatIsoDate,
  getCriticalMean,
  MANGA_STATUS_LABELS,
  resolveCoverUrl,
  resolveMatchedAnimeEntryForGroup,
  resolveMediaTitle,
  resolveWatchGroupTitle,
  translateGenre,
} from '@/src/lib/mediaHelpers';
import type {
  ActivityItem,
  AnimeCoverCacheItem,
  AnimeSeriesGroup,
  AnimeSeriesMetadata,
  LibraryEntry,
  WatchEvent,
} from '@/src/types/atlas';

interface StatsActivityViewProps {
  mangaEntries: LibraryEntry[];
  animeEntries: LibraryEntry[];
  watchEvents: WatchEvent[];
  animeGroups: AnimeSeriesGroup[];
  animeMetadata?: Record<string, AnimeSeriesMetadata>;
  animeCoverCache?: Record<string, AnimeCoverCacheItem>;
  activities: ActivityItem[];
  activityLoading: boolean;
  activityError: string;
  aliases: Record<string, string>;
  mangaRatings?: Record<string, Record<string, number>>;
  animeRatings?: Record<string, Record<string, number>>;
  onRefreshActivity: () => void;
  onOpenWrapped?: () => void;
  onOpenManga: (id: number) => void;
  onOpenAnimeAniList: (id: number) => void;
  onOpenAnimeSeries: (seriesId: string) => void;
}

export function StatsActivityView({
  mangaEntries,
  animeEntries,
  watchEvents,
  animeGroups,
  animeMetadata = {},
  animeCoverCache = {},
  activities,
  activityLoading,
  activityError,
  aliases,
  mangaRatings = {},
  animeRatings = {},
  onRefreshActivity,
  onOpenWrapped,
  onOpenManga,
  onOpenAnimeAniList,
  onOpenAnimeSeries,
}: StatsActivityViewProps) {
  const [scope, setScope] = useState<'manga' | 'anime' | 'consolidado'>('consolidado');
  const [logTab, setLogTab] = useState<'anilist' | 'crunchyroll'>('anilist');

  const animeOnlyEntries = useMemo(
    () => animeEntries.filter((e) => e.media.format !== 'MOVIE'),
    [animeEntries],
  );

  const unifiedAnimeCount = useMemo(() => {
    let unmatched = 0;
    for (const g of animeGroups) {
      if (
        !resolveMatchedAnimeEntryForGroup(
          g,
          animeOnlyEntries,
          aliases,
          animeMetadata[g.id],
          animeCoverCache[g.id],
        )
      ) {
        unmatched++;
      }
    }
    return animeOnlyEntries.length + unmatched;
  }, [animeOnlyEntries, animeGroups, aliases, animeMetadata, animeCoverCache]);

  const pool = useMemo(() => {
    if (scope === 'manga') return mangaEntries;
    if (scope === 'anime') return animeOnlyEntries;
    return [...mangaEntries, ...animeOnlyEntries];
  }, [scope, mangaEntries, animeOnlyEntries]);

  const entryMediaById = useMemo(() => {
    const map = new Map<number, LibraryEntry['media']>();
    for (const e of mangaEntries) map.set(e.media.id, e.media);
    for (const e of animeEntries) map.set(e.media.id, e.media);
    return map;
  }, [mangaEntries, animeEntries]);

  const timelineSummary = useMemo(() => {
    const src = scope === 'manga' ? 'anilist' : scope === 'anime' ? 'crunchyroll' : 'all';
    return summarizeTimeline(buildRealTimelineEvents(activities, watchEvents, src), 91);
  }, [activities, watchEvents, scope]);

  const genreStats = useMemo(() => {
    const map: Record<string, { count: number; scores: number[] }> = {};
    for (const e of pool) {
      for (const g of e.media.genres || []) {
        const slot = (map[g] ??= { count: 0, scores: [] });
        slot.count++;
        if (e.score > 0) slot.scores.push(e.score);
      }
    }
    const items = Object.entries(map).sort((a, b) => b[1].count - a[1].count).slice(0, 14);
    const max = Math.max(1, ...items.map(([, v]) => v.count));
    return { items, max };
  }, [pool]);

  const originStats = useMemo(() => {
    const map: Record<string, number> = {};
    for (const e of mangaEntries) {
      const origin = classifyMangaOrigin(e.media);
      map[origin] = (map[origin] || 0) + 1;
    }
    return Object.entries(map).sort((a, b) => b[1] - a[1]);
  }, [mangaEntries]);

  const yearStats = useMemo(() => {
    const map: Record<string, number> = {};
    for (const e of pool) {
      const yr = e.media.seasonYear || e.media.startDate?.year;
      if (!yr) continue;
      const key = String(yr);
      map[key] = (map[key] || 0) + 1;
    }
    const items = Object.entries(map).sort(([a], [b]) => a.localeCompare(b)).slice(-14);
    const peak = Math.max(1, ...items.map(([, c]) => c));
    return { items, peak };
  }, [pool]);

  const personalScores = useMemo(() => {
    const list: number[] = [];
    for (const e of pool) {
      const ratingsMap = e.media_type === 'ANIME' ? animeRatings : mangaRatings;
      const crit = getCriticalMean(ratingsMap[String(e.anilist_id)]);
      const effective = crit ?? (e.score > 0 ? e.score : null);
      if (effective !== null && effective > 0) list.push(effective);
    }
    return list;
  }, [pool, mangaRatings, animeRatings]);
  const communityScores = useMemo(
    () => pool.filter((e) => (e.media.averageScore || 0) > 0).map((e) => (e.media.averageScore || 0) / 10),
    [pool],
  );

  const groupById = useMemo(
    () => new Map(animeGroups.map((g) => [g.id, g])),
    [animeGroups],
  );

  const mostWatchedGroups = useMemo(
    () => animeGroups.slice().sort((a, b) => b.rows.length - a.rows.length).slice(0, 6),
    [animeGroups],
  );

  const monthPeak = Math.max(1, ...timelineSummary.monthlyCounts.map((m) => m.count));

  return (
    <div className="space-y-6">
      {/* Top Scope Selector + Real Streaks */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="inline-flex rounded-xl border border-white/[0.08] bg-[#111824] p-1">
          {(
            [
              ['consolidado', 'Panorama Consolidado'],
              ['manga', `Mangás (${mangaEntries.length})`],
              ['anime', `Animes (${unifiedAnimeCount})`],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setScope(id)}
              className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                scope === id ? 'bg-[#eab56b] text-[#140e06]' : 'text-[#9eb0c7] hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onOpenWrapped && (
            <button
              type="button"
              onClick={onOpenWrapped}
              className="inline-flex items-center gap-2 rounded-lg bg-[#eab56b] px-3.5 py-2 text-xs font-bold text-[#140e06] transition hover:brightness-105"
            >
              <CalendarRange className="h-3.5 w-3.5" aria-hidden="true" />
              Abrir Retrospectiva Atlas
            </button>
          )}
          <button
            type="button"
            disabled={activityLoading}
            onClick={onRefreshActivity}
            className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-[#111824] px-3.5 py-2 text-xs font-semibold text-[#e2e8f0] hover:border-[#eab56b]/50 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${activityLoading ? 'animate-spin' : ''}`} aria-hidden="true" />
            Atualizar feed AniList
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-white/[0.07] bg-[#111824] p-4">
          <p className="tabular-nums text-2xl font-bold text-white">
            {timelineSummary.dated.toLocaleString('pt-BR')}
          </p>
          <p className="mt-0.5 text-xs text-[#8d9fb6]">Eventos reais com data</p>
        </div>
        <div className="rounded-xl border border-white/[0.07] bg-[#111824] p-4">
          <div className="flex items-center gap-2">
            <Flame className="h-5 w-5 text-[#eab56b]" aria-hidden="true" />
            <p className="tabular-nums text-2xl font-bold text-[#eab56b]">
              {timelineSummary.currentStreakDays}d
            </p>
          </div>
          <p className="mt-0.5 text-xs text-[#8d9fb6]">Sequência atual</p>
        </div>
        <div className="rounded-xl border border-white/[0.07] bg-[#111824] p-4">
          <p className="tabular-nums text-2xl font-bold text-[#43c9bf]">
            {timelineSummary.longestStreakDays}d
          </p>
          <p className="mt-0.5 text-xs text-[#8d9fb6]">Maior sequência registrada</p>
        </div>
        <div className="rounded-xl border border-white/[0.07] bg-[#111824] p-4">
          <p className="tabular-nums text-2xl font-bold text-white">
            {personalScores.length ? computeMean(personalScores).toFixed(2) : '—'}
          </p>
          <p className="mt-0.5 text-xs text-[#8d9fb6]">
            Média pessoal vs. {communityScores.length ? computeMean(communityScores).toFixed(2) : '—'} AniList
          </p>
        </div>
      </div>

      {/* Heatmap + Monthly Evolution */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <section className="rounded-2xl border border-white/[0.07] bg-[#111824] p-5 lg:col-span-7">
          <ActivityCharts
            activities={activities}
            watchEvents={watchEvents}
            activityLoading={activityLoading}
            activityError={activityError}
          />
        </section>

        <section className="space-y-6 rounded-2xl border border-white/[0.07] bg-[#111824] p-5 lg:col-span-5">
          <div>
            <h3 className="font-display text-base font-semibold text-white">
              Evolução mensal
            </h3>
            <p className="mt-1 text-xs text-[#8d9fb6]">
              Últimos 12 meses
            </p>

            {timelineSummary.monthlyCounts.length === 0 ? (
              <p className="mt-4 text-xs text-[#7c8da5]">Sem eventos datados na amostra.</p>
            ) : (
              <div className="mt-4 grid grid-cols-6 items-end gap-2 sm:grid-cols-12">
                {timelineSummary.monthlyCounts.map((m) => (
                  <div
                    key={m.key}
                    title={`${m.label}: ${m.count} eventos`}
                    className="flex flex-col items-center gap-1"
                  >
                    <span className="tabular-nums text-[9px] text-[#9eb0c7]">{m.count}</span>
                    <div className="flex h-24 w-full items-end overflow-hidden rounded bg-[#182233]">
                      <div
                        className="w-full rounded-t bg-[#43c9bf]"
                        style={{ height: `${Math.max(8, (m.count / monthPeak) * 100)}%` }}
                      />
                    </div>
                    <span className="text-[9px] text-[#7c8da5]">{m.label}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="border-t border-white/[0.06] pt-5">
            <ScoreHistogram
              scores={personalScores}
              totalCount={pool.length}
              title="Suas notas (1–10)"
              accent="gold"
            />
          </div>

          <div className="border-t border-white/[0.06] pt-5">
            <ScoreHistogram
              scores={communityScores}
              totalCount={pool.length}
              title="Notas da comunidade AniList"
              accent="cyan"
            />
          </div>
        </section>
      </div>

      {/* Genres, Origins & Release Years */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <section className="rounded-2xl border border-white/[0.07] bg-[#111824] p-5">
          <h3 className="font-display text-base font-semibold text-white">Gêneros da seleção</h3>
          <div className="mt-4 space-y-2.5">
            {genreStats.items.map(([g, info]) => (
              <div key={g} className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[#e2e8f0]">{translateGenre(g)}</span>
                  <span className="tabular-nums text-[#9eb0c7]">
                    {info.count} · ★ {info.scores.length ? computeMean(info.scores).toFixed(1) : '—'}
                  </span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-[#182233]">
                  <div
                    className="h-full rounded-full bg-[#eab56b]"
                    style={{ width: `${(info.count / genreStats.max) * 100}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="space-y-6 rounded-2xl border border-white/[0.07] bg-[#111824] p-5">
          <div>
            <h3 className="font-display text-base font-semibold text-white">Origens dos mangás</h3>
            <div className="mt-3 space-y-2.5">
              {originStats.map(([origin, count]) => (
                <div key={origin} className="flex items-center justify-between text-xs">
                  <span className="text-[#e2e8f0]">{origin}</span>
                  <span className="tabular-nums font-semibold text-[#eab56b]">{count}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="border-t border-white/[0.06] pt-4">
            <h3 className="font-display text-base font-semibold text-white">
              Séries mais assistidas (Streaming)
            </h3>
            <div className="mt-3 space-y-2">
              {mostWatchedGroups.length ? (
                mostWatchedGroups.map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => onOpenAnimeSeries(g.id)}
                    className="flex w-full items-center justify-between rounded-lg p-1.5 text-left text-xs transition hover:bg-white/[0.04]"
                  >
                    <span className="min-w-0 flex-1 truncate text-[#e2e8f0]">
                      {resolveWatchGroupTitle(
                        g,
                        animeMetadata[g.id],
                        null,
                        animeCoverCache[g.id],
                        aliases,
                      )}
                    </span>
                    <span className="tabular-nums shrink-0 text-[#43c9bf]">
                      {g.uniqueEpisodeCount} ep. ({g.rows.length} repr.)
                    </span>
                  </button>
                ))
              ) : (
                <p className="text-xs text-[#7c8da5]">Sem histórico Crunchyroll ou Jellyfin importado.</p>
              )}
            </div>
          </div>
        </section>

        <section className="rounded-2xl border border-white/[0.07] bg-[#111824] p-5">
          <h3 className="font-display text-base font-semibold text-white">Obras por ano de lançamento</h3>
          <div className="mt-4 space-y-2">
            {yearStats.items.map(([yr, count]) => (
              <div key={yr} className="grid grid-cols-[44px_1fr_36px] items-center gap-2 text-xs">
                <span className="tabular-nums text-[#cbd5e1]">{yr}</span>
                <div className="h-2 overflow-hidden rounded-full bg-[#182233]">
                  <div
                    className="h-full rounded-full bg-[#43c9bf]"
                    style={{ width: `${(count / yearStats.peak) * 100}%` }}
                  />
                </div>
                <span className="tabular-nums text-right text-[#8d9fb6]">{count}</span>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Separated Event Feed Logs */}
      <section className="rounded-2xl border border-white/[0.07] bg-[#111824] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.06] pb-3">
          <h3 className="font-display text-base font-semibold text-white">
            Registro de atividades recentes
          </h3>
          <div className="inline-flex rounded-lg border border-white/10 bg-[#0b1019] p-0.5">
            <button
              type="button"
              onClick={() => setLogTab('anilist')}
              className={`rounded-md px-3 py-1 text-xs font-semibold ${
                logTab === 'anilist' ? 'bg-[#eab56b] text-[#140e06]' : 'text-[#9eb0c7]'
              }`}
            >
              Feed AniList ({activities.length})
            </button>
            <button
              type="button"
              onClick={() => setLogTab('crunchyroll')}
              className={`rounded-md px-3 py-1 text-xs font-semibold ${
                logTab === 'crunchyroll' ? 'bg-[#43c9bf] text-[#081314]' : 'text-[#9eb0c7]'
              }`}
            >
              Crunchyroll / Jellyfin ({watchEvents.length})
            </button>
          </div>
        </div>

        {logTab === 'anilist' ? (
          <div className="mt-3 max-h-80 divide-y divide-white/[0.05] overflow-y-auto">
            {dedupeEmptyListActivities(activities).slice(0, 40).map((a) => {
              const lib = entryMediaById.get(a.media.id);
              const mergedSynonyms = lib
                ? [...new Set([...(lib.synonyms || []), ...(a.media.synonyms || [])].filter(Boolean))]
                : [];
              const richMedia = lib
                ? {
                    ...a.media,
                    ...lib,
                    title: {
                      romaji: lib.title?.romaji || a.media.title?.romaji || null,
                      english: lib.title?.english || a.media.title?.english || null,
                      native: lib.title?.native || a.media.title?.native || null,
                    },
                    synonyms: mergedSynonyms.length ? mergedSynonyms : undefined,
                    countryOfOrigin: lib.countryOfOrigin || a.media.countryOfOrigin,
                  }
                : a.media;
              const actTitle = resolveMediaTitle(richMedia, aliases);
              return (
                <button
                  key={a.id}
                  type="button"
                  onClick={() =>
                    a.media.type === 'ANIME'
                      ? onOpenAnimeAniList(a.media.id)
                      : onOpenManga(a.media.id)
                  }
                  className="flex w-full items-center gap-3 py-2.5 text-left transition hover:bg-white/[0.03]"
                >
                  <div className="h-11 w-8 shrink-0 overflow-hidden rounded bg-[#0c121c]">
                    <MediaImage src={resolveCoverUrl(richMedia)} alt={actTitle} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-semibold text-white">{actTitle}</p>
                    <p className="text-[11px] text-[#8d9fb6]">
                      {MANGA_STATUS_LABELS[a.status || ''] || ANIME_STATUS_LABELS[a.status || ''] || a.status}
                      {a.progress ? ` · ${a.progress}` : ''}
                    </p>
                  </div>
                  <time className="tabular-nums shrink-0 text-[11px] text-[#7c8da5]">
                    {new Date(a.createdAt * 1000).toLocaleString('pt-BR')}
                  </time>
                </button>
              );
            })}
            {activities.length === 0 && (
              <p className="py-6 text-center text-xs text-[#7c8da5]">
                Nenhuma atividade retornada pelo AniList.
              </p>
            )}
          </div>
        ) : (
          <div className="mt-3 max-h-80 divide-y divide-white/[0.05] overflow-y-auto">
            {watchEvents.slice(0, 50).map((w) => {
              const seriesId = w.series_id || `sem-id-${w.id}`;
              const displayTitle = resolveWatchGroupTitle(
                groupById.get(seriesId) || { id: seriesId, title: w.series || '' },
                animeMetadata[seriesId],
                null,
                animeCoverCache[seriesId],
                aliases,
              );
              return (
                <button
                  key={w.id}
                  type="button"
                  onClick={() => onOpenAnimeSeries(seriesId)}
                  className="flex w-full items-center justify-between gap-4 py-2.5 text-left text-xs transition hover:bg-white/[0.03]"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold text-white">{displayTitle}</p>
                    <p className="truncate text-[11px] text-[#8d9fb6]">
                      {w.metadata ? `T${w.season ?? '?'} · Ep. ${w.episode ?? '?'}` : 'Sem metadados'}
                      {w.title ? ` — ${w.title}` : ''}
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className={w.completed ? 'text-emerald-400' : 'text-[#9eb0c7]'}>
                      {w.completed ? 'Concluído' : 'Reprodução parcial'}
                    </p>
                    <p className="tabular-nums text-[10px] text-[#7c8da5]">{formatIsoDate(w.date)}</p>
                  </div>
                </button>
              );
            })}
            {watchEvents.length === 0 && (
              <p className="py-6 text-center text-xs text-[#7c8da5]">
                Nenhuma reprodução Crunchyroll ou Jellyfin importada.
              </p>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
