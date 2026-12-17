import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Award,
  BookOpen,
  CalendarRange,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Download,
  Film,
  Flame,
  Image as ImageIcon,
  LayoutGrid,
  Play,
  RefreshCw,
  Sparkles,
  Tv,
  UserCheck,
  X,
} from 'lucide-react';
import {
  buildAtlasWrapped,
  READING_PACE_PRESETS,
  type AtlasWrappedReport,
  type ReadingPaceKey,
  type WrappedMonthBucket,
} from '@/src/lib/analytics';
import { batchLookupAnimeCovers } from '@/src/lib/anilist';
import {
  ANIME_MATCHER_VERSION,
  findBestAniListCandidate,
  readAnimeCoverCache,
  translateGenre,
  writeAnimeCoverCache,
} from '@/src/lib/mediaHelpers';
import { renderWrappedCardImage, type RenderedWrappedCard } from '@/src/lib/wrappedCardImage';
import type {
  ActivityItem,
  AnimeCoverCacheItem,
  AnimeSeriesMetadata,
  LibraryEntry,
  WatchEvent,
} from '@/src/types/atlas';

interface WrappedViewProps {
  username: string;
  activities: ActivityItem[];
  activityLoading: boolean;
  activityError: string;
  activityLastSyncedAt?: number | null;
  activityPartial?: boolean;
  mangaEntries: LibraryEntry[];
  animeEntries: LibraryEntry[];
  watchEvents: WatchEvent[];
  animeMetadata?: Record<string, AnimeSeriesMetadata>;
  animeCoverCache?: Record<string, AnimeCoverCacheItem>;
  onUpdateAnimeCoverCache?: (patch: Record<string, AnimeCoverCacheItem>) => void;
  mangaRatings: Record<string, Record<string, number>>;
  animeRatings: Record<string, Record<string, number>>;
  aliases: Record<string, string>;
  initialScope?: 'manga' | 'anime';
  onRefreshActivity: () => void;
  onOpenManga: (id: number) => void;
  onOpenAnimeAniList: (id: number) => void;
  onOpenAnimeSeries: (seriesId: string) => void;
}

function formatDurationPt(totalMinutes: number): string {
  const safe = Math.max(0, Math.round(totalMinutes));
  if (safe < 60) return `${safe} min`;
  const hours = Math.floor(safe / 60);
  const mins = safe % 60;
  if (mins === 0) return `${hours.toLocaleString('pt-BR')}h`;
  return `${hours.toLocaleString('pt-BR')}h ${String(mins).padStart(2, '0')}m`;
}

function formatDaysEquivalent(totalMinutes: number): string {
  const days = totalMinutes / (60 * 24);
  if (days < 0.1) return `${Math.round(totalMinutes)} minutos`;
  return `${days.toFixed(1).replace('.', ',')} dias inteiros`;
}

function formatLastSyncLabel(ts?: number | null): string {
  if (!ts || !Number.isFinite(ts) || ts <= 0) return '';
  try {
    return new Date(ts).toLocaleString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function buildShareSummaryText(report: AtlasWrappedReport, username: string): string {
  const periodLabel = report.year === 'all' ? 'Todo o histórico' : String(report.year);
  const scopeLabel =
    report.mediaScope === 'anime' ? 'Animes' : report.mediaScope === 'manga' ? 'Mangás' : 'Geral';
  const lines = [
    `RETROSPECTIVA ATLAS · ${scopeLabel.toUpperCase()} · ${periodLabel}${username ? ` · @${username}` : ''}`,
    `Arquétipo: ${report.archetype.title} (${report.archetype.subtitle})`,
  ];

  if (report.mediaScope !== 'anime' && report.totalChaptersRead > 0) {
    lines.push(
      `Capítulos lidos: ${report.totalChaptersRead.toLocaleString('pt-BR')} em ${report.totalMangaTitlesActive} obras`,
      `Tempo estimado de leitura: ${formatDurationPt(report.estimatedReadingMinutes)} (ritmo ${READING_PACE_PRESETS[report.pace].label})`,
    );
  }
  if (report.mediaScope !== 'manga' && report.totalAnimeEpisodesWatched > 0) {
    lines.push(
      `Animes assistidos: ${report.totalAnimeEpisodesWatched.toLocaleString('pt-BR')} episódios (${formatDurationPt(report.totalAnimeWatchMinutes)})`,
    );
  }
  if (report.peakMonth) {
    if (report.mediaScope !== 'anime' && report.peakMonth.chapters > 0) {
      lines.push(
        `Mês que mais li: ${report.peakMonth.fullLabel} (${report.peakMonth.chapters.toLocaleString('pt-BR')} capítulos)`,
      );
    } else if (report.peakMonth.episodes > 0) {
      lines.push(
        `Mês mais ativo: ${report.peakMonth.fullLabel} (${report.peakMonth.episodes.toLocaleString('pt-BR')} episódios)`,
      );
    }
  }
  if (report.mediaScope !== 'anime' && report.topMangas[0]) {
    lines.push(
      `Obra #1 em capítulos: ${report.topMangas[0].title} (${report.topMangas[0].chaptersRead} caps.)`,
    );
  } else if (report.mediaScope !== 'manga' && report.topAnimes[0]) {
    lines.push(
      `Anime #1 em episódios: ${report.topAnimes[0].title} (${report.topAnimes[0].episodesWatched} eps.)`,
    );
  }
  if (report.mediaScope !== 'anime' && report.topAuthors[0]) {
    lines.push(
      `Autor destaque: ${report.topAuthors[0].name} (${report.topAuthors[0].chaptersRead} caps.)`,
    );
  }
  lines.push(
    `Constância: ${report.activeDaysCount} dias ativos · maior sequência de ${report.longestStreakDays} dias`,
  );
  return lines.join('\n');
}

const MONTH_SHORT_COLS = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];

const MANGA_SLIDE_TITLES = [
  'Abertura',
  'Ritmo & Tempo',
  'Mês Áureo',
  'Obra #1',
  'Autor Favorito',
  'Pôster Final',
];

const ANIME_SLIDE_TITLES = [
  'Abertura',
  'Tempo & Episódios',
  'Mês Áureo',
  'Anime #1',
  'Gêneros & Fontes',
  'Pôster Final',
];

export function WrappedView({
  username,
  activities,
  activityLoading,
  activityError,
  activityLastSyncedAt,
  activityPartial,
  mangaEntries,
  animeEntries,
  watchEvents,
  animeMetadata = {},
  animeCoverCache: syncedAnimeCoverCache,
  onUpdateAnimeCoverCache,
  mangaRatings,
  animeRatings,
  aliases,
  initialScope,
  onRefreshActivity,
  onOpenManga,
  onOpenAnimeAniList,
  onOpenAnimeSeries,
}: WrappedViewProps) {
  const currentYear = new Date().getFullYear();
  const [localAnimeCoverCache, setLocalAnimeCoverCache] = useState<Record<string, AnimeCoverCacheItem>>(
    readAnimeCoverCache,
  );
  const animeCoverCache = syncedAnimeCoverCache ?? localAnimeCoverCache;

  const [mediaScope, setMediaScope] = useState<'manga' | 'anime'>(() => {
    if (initialScope) return initialScope;
    const hasMangaActivity = activities.some((a) => a.media?.type !== 'ANIME');
    const hasAnimeActivityOrWatch =
      watchEvents.length > 0 || activities.some((a) => a.media?.type === 'ANIME');
    if (hasMangaActivity) return 'manga';
    if (hasAnimeActivityOrWatch) return 'anime';
    return mangaEntries.some((e) => (e.progress || 0) > 0) ? 'manga' : 'anime';
  });
  const userToggledScope = useRef(Boolean(initialScope));

  // If manga activities arrive asynchronously right after mount and user hasn't clicked a tab yet, switch to Mangás
  useEffect(() => {
    if (userToggledScope.current) return;
    if (mediaScope === 'anime' && activities.some((a) => a.media?.type !== 'ANIME')) {
      setMediaScope('manga');
    }
  }, [activities, mediaScope]);

  const baseProbe = useMemo(
    () =>
      buildAtlasWrapped({
        activities,
        mangaEntries,
        animeEntries,
        watchEvents,
        animeMetadata,
        animeCoverCache,
        mangaRatings,
        animeRatings,
        aliases,
        year: 'all',
        pace: 'standard',
        mediaScope,
      }),
    [
      activities,
      mangaEntries,
      animeEntries,
      watchEvents,
      animeMetadata,
      animeCoverCache,
      mangaRatings,
      animeRatings,
      aliases,
      mediaScope,
    ],
  );

  const [selectedYear, setSelectedYear] = useState<number | 'all'>(() =>
    baseProbe.availableYears.includes(currentYear)
      ? currentYear
      : baseProbe.availableYears[0] ?? 'all',
  );
  const [pace, setPace] = useState<ReadingPaceKey>('standard');
  const [viewMode, setViewMode] = useState<'poster' | 'slides'>('poster');
  const [slideIndex, setSlideIndex] = useState(0);
  const [selectedMonthKey, setSelectedMonthKey] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [cardModalOpen, setCardModalOpen] = useState(false);
  const [cardRendering, setCardRendering] = useState(false);
  const [renderedCard, setRenderedCard] = useState<RenderedWrappedCard | null>(null);
  const [cardError, setCardError] = useState('');
  const [cardImageCopied, setCardImageCopied] = useState(false);

  // Sync default year once activities/scope change if the active year isn't present in this scope
  useEffect(() => {
    if (selectedYear === 'all') return;
    if (baseProbe.availableYears.length === 0) {
      setSelectedYear('all');
    } else if (!baseProbe.availableYears.includes(selectedYear)) {
      setSelectedYear(
        baseProbe.availableYears.includes(currentYear)
          ? currentYear
          : baseProbe.availableYears[0],
      );
    }
  }, [baseProbe.availableYears, selectedYear, currentYear, mediaScope]);

  const report = useMemo(
    () =>
      buildAtlasWrapped({
        activities,
        mangaEntries,
        animeEntries,
        watchEvents,
        animeMetadata,
        animeCoverCache,
        mangaRatings,
        animeRatings,
        aliases,
        year: selectedYear,
        pace,
        mediaScope,
      }),
    [
      activities,
      mangaEntries,
      animeEntries,
      watchEvents,
      animeMetadata,
      animeCoverCache,
      mangaRatings,
      animeRatings,
      aliases,
      selectedYear,
      pace,
      mediaScope,
    ],
  );

  const slideTitles = mediaScope === 'anime' ? ANIME_SLIDE_TITLES : MANGA_SLIDE_TITLES;

  useEffect(() => {
    setSlideIndex(0);
  }, [mediaScope]);

  useEffect(() => {
    if (report.peakMonth) {
      setSelectedMonthKey(report.peakMonth.key);
    } else if (report.months[0]) {
      setSelectedMonthKey(report.months[0].key);
    } else {
      setSelectedMonthKey(null);
    }
  }, [report.peakMonth, report.months, selectedYear, mediaScope]);

  useEffect(() => {
    if (viewMode !== 'slides') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') {
        setSlideIndex((i) => Math.min(slideTitles.length - 1, i + 1));
      } else if (e.key === 'ArrowLeft') {
        setSlideIndex((i) => Math.max(0, i - 1));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [viewMode, slideTitles.length]);

  useEffect(() => {
    if (!cardModalOpen) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setCardModalOpen(false);
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [cardModalOpen]);

  const selectedMonth: WrappedMonthBucket | null =
    report.months.find((m) => m.key === selectedMonthKey) || report.peakMonth || report.months[0] || null;

  const isAnimeScope = mediaScope === 'anime';
  const maxMonthUnits = Math.max(
    1,
    ...report.months.map((m) => (isAnimeScope ? m.episodes : m.chapters)),
  );

  const periodLabel = report.year === 'all' ? 'Todo o período' : String(report.year);
  const originsTotal = Math.max(
    1,
    report.origins.reduce((sum, item) => sum + item.chapters, 0),
  );
  const animeSourcesTotal = Math.max(
    1,
    report.animeSources.reduce((sum, item) => sum + item.episodes, 0),
  );

  // Group months by year (newest first) for compact multi-year timeline matrix when year === 'all'
  const yearRows = useMemo(() => {
    if (report.year !== 'all') return [];
    const byYear = new Map<number, Map<number, WrappedMonthBucket>>();
    for (const m of report.months) {
      const y = Number(m.key.slice(0, 4));
      if (!Number.isFinite(y)) continue;
      let inner = byYear.get(y);
      if (!inner) {
        inner = new Map<number, WrappedMonthBucket>();
        byYear.set(y, inner);
      }
      inner.set(m.monthIndex, m);
    }
    return [...byYear.entries()]
      .sort((a, b) => b[0] - a[0])
      .map(([yr, inner]) => {
        const list = Array.from({ length: 12 }, (_, idx) => inner.get(idx) ?? null);
        const totalUnits = list.reduce(
          (s, x) => s + (isAnimeScope ? x?.episodes ?? 0 : x?.chapters ?? 0),
          0,
        );
        return { year: yr, months: list, totalUnits };
      });
  }, [report.months, report.year, isAnimeScope]);

  const handleCopySummary = async () => {
    const text = buildShareSummaryText(report, username);
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2600);
    } catch {
      // ignore clipboard denial in restricted iframe contexts
    }
  };

  const handleGenerateCard = async () => {
    setCardModalOpen(true);
    setCardRendering(true);
    setCardError('');
    setCardImageCopied(false);
    try {
      let reportForCard = report;
      const topAnimesToResolve = isAnimeScope
        ? report.topAnimes
            .slice(0, 3)
            .filter((a) => !a.coverUrl || !/anilist\.co/i.test(a.coverUrl))
        : [];
      if (topAnimesToResolve.length > 0) {
        try {
          const lookup = await batchLookupAnimeCovers(topAnimesToResolve.map((a) => a.title));
          const patchedCoverByKey = new Map<string, string>();
          const cacheUpdates: Record<string, AnimeCoverCacheItem> = {};
          for (const item of topAnimesToResolve) {
            const candidates = lookup[item.title] || [];
            const match =
              findBestAniListCandidate(item.title, candidates, aliases) || candidates[0];
            const bestUrl = match?.coverImage?.extraLarge || match?.coverImage?.large || '';
            if (bestUrl) {
              patchedCoverByKey.set(item.key, bestUrl);
              if (item.seriesId) {
                cacheUpdates[item.seriesId] = {
                  url: bestUrl,
                  bannerImage: match?.bannerImage || undefined,
                  id: match?.id,
                  averageScore: match?.averageScore ?? null,
                  genres: match?.genres || undefined,
                  format: match?.format || undefined,
                  seasonYear: match?.seasonYear || undefined,
                  status: match?.status || undefined,
                  episodes: match?.episodes ?? null,
                  nextAiringEpisode: match?.nextAiringEpisode ?? null,
                  popularity: match?.popularity || undefined,
                  siteUrl: match?.siteUrl || undefined,
                  matcherVersion: ANIME_MATCHER_VERSION,
                };
              }
            }
          }
          if (Object.keys(cacheUpdates).length > 0) {
            if (onUpdateAnimeCoverCache) {
              onUpdateAnimeCoverCache(cacheUpdates);
            } else {
              setLocalAnimeCoverCache((prev) => {
                const next = { ...prev, ...cacheUpdates };
                writeAnimeCoverCache(next);
                return next;
              });
            }
          }
          if (patchedCoverByKey.size > 0) {
            reportForCard = {
              ...report,
              topAnimes: report.topAnimes.map((a) => ({
                ...a,
                coverUrl: patchedCoverByKey.get(a.key) || a.coverUrl,
              })),
            };
          }
        } catch {
          // Non-fatal: continue with whatever covers are already available
        }
      }

      const card = await renderWrappedCardImage(reportForCard, username);
      setRenderedCard(card);
    } catch (err) {
      setCardError(err instanceof Error ? err.message : 'Não foi possível gerar o card visual.');
    } finally {
      setCardRendering(false);
    }
  };

  const handleDownloadCard = () => {
    if (!renderedCard) return;
    const a = document.createElement('a');
    a.href = renderedCard.dataUrl;
    a.download = renderedCard.filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const handleCopyCardImage = async () => {
    if (!renderedCard) return;
    try {
      if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': renderedCard.blob })]);
        setCardImageCopied(true);
        setTimeout(() => setCardImageCopied(false), 2600);
        return;
      }
    } catch {
      // fallback below
    }
    handleDownloadCard();
  };

  const heroMosaicMangas = !isAnimeScope ? report.topMangas.slice(0, 4) : [];
  const heroMosaicAnimes = isAnimeScope ? report.topAnimes.slice(0, 4) : [];
  const topOrigin = report.origins[0] ?? null;
  const lastSyncLabel = formatLastSyncLabel(activityLastSyncedAt);
  const accentText = isAnimeScope ? 'text-[#43c9bf]' : 'text-[#eab56b]';
  const accentBg = isAnimeScope ? 'bg-[#43c9bf]' : 'bg-[#eab56b]';

  const hasSectionData = isAnimeScope
    ? report.totalEvents > 0 || report.totalAnimeEpisodesWatched > 0
    : report.totalEvents > 0 || report.totalChaptersRead > 0;

  return (
    <div className="space-y-6">
      {/* Control Header */}
      <section className="rounded-2xl border border-white/[0.08] bg-[#101622] p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <p className={`text-[11px] font-semibold uppercase tracking-[0.16em] ${accentText}`}>
              Retrospectiva Atlas · {isAnimeScope ? 'Animes' : 'Mangás'} · {periodLabel}
            </p>
            <h2 className="mt-1 font-display text-xl font-bold tracking-tight text-white">
              {isAnimeScope
                ? 'Sua jornada em animes, mês a mês'
                : 'Sua jornada em mangás, mês a mês'}
            </h2>
            <p className="mt-0.5 text-xs text-[#8d9fb6]">
              {isAnimeScope
                ? 'Baseado nas reproduções da Crunchyroll, Jellyfin e histórico de animes do AniList.'
                : 'Baseado no histórico real de leitura e biblioteca do AniList.'}
              {lastSyncLabel ? ` · Última sincronização AniList: ${lastSyncLabel} (automática 1x/dia).` : ''}
              {report.usesCompletedAtFallback && report.earliestActivityYear
                ? ` · Anos anteriores a ${report.earliestActivityYear} usam datas de início e conclusão registradas no AniList${isAnimeScope ? ' e reproduções importadas' : ''}.`
                : report.earliestActivityYear && !activityPartial
                  ? ` · Registros diários do AniList disponíveis desde ${report.earliestActivityYear}${report.availableYears.some((y) => y < report.earliestActivityYear!) ? ' (anos anteriores usam datas de início/conclusão)' : ''}.`
                  : ''}
              {activityPartial && !isAnimeScope && report.availableYears.length > 0
                ? ` · Histórico carregado desde ${report.availableYears[report.availableYears.length - 1]}; clique em Atualizar histórico para buscar anos anteriores.`
                : ''}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setViewMode((m) => (m === 'poster' ? 'slides' : 'poster'))}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#eab56b]/35 bg-[#192234] px-3 py-2 text-xs font-semibold text-[#eab56b] transition hover:bg-[#1f2b42]"
            >
              {viewMode === 'poster' ? (
                <>
                  <Play className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Modo Retrospectiva (Slides)</span>
                </>
              ) : (
                <>
                  <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Visão Completa</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleGenerateCard}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold text-[#0c121a] transition hover:brightness-105 ${accentBg}`}
            >
              <ImageIcon className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Gerar card</span>
            </button>

            <button
              type="button"
              onClick={handleCopySummary}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#141c2b] px-3 py-2 text-xs font-semibold text-[#e2e8f0] transition hover:border-[#43c9bf]/50 hover:text-white"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                  <span className="text-emerald-300">Copiado!</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5 text-[#43c9bf]" aria-hidden="true" />
                  <span>Copiar resumo</span>
                </>
              )}
            </button>

            <button
              type="button"
              disabled={activityLoading}
              onClick={onRefreshActivity}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#141c2b] px-3 py-2 text-xs font-medium text-[#cbd5e1] transition hover:border-white/20 hover:text-white disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${activityLoading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>{activityLoading ? 'Sincronizando…' : 'Atualizar histórico'}</span>
            </button>
          </div>
        </div>

        {/* Selectable Section Switcher: Mangás vs Animes */}
        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-white/[0.06] pt-4">
          <span className="mr-1 text-[11px] font-semibold uppercase tracking-wider text-[#7e92ad]">
            Seção
          </span>
          <div className="inline-flex rounded-xl border border-white/10 bg-[#0b1019] p-1">
            <button
              type="button"
              aria-pressed={!isAnimeScope}
              onClick={() => {
                userToggledScope.current = true;
                setMediaScope('manga');
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-bold transition ${
                !isAnimeScope
                  ? 'bg-[#eab56b] text-[#140e06] shadow'
                  : 'text-[#9eb0c7] hover:text-white'
              }`}
            >
              <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Mangás</span>
            </button>
            <button
              type="button"
              aria-pressed={isAnimeScope}
              onClick={() => {
                userToggledScope.current = true;
                setMediaScope('anime');
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-bold transition ${
                isAnimeScope
                  ? 'bg-[#43c9bf] text-[#071414] shadow'
                  : 'text-[#9eb0c7] hover:text-white'
              }`}
            >
              <Film className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Animes</span>
            </button>
          </div>
        </div>

        {/* Year & Pace Filters */}
        <div className="mt-3 flex flex-col gap-3 border-t border-white/[0.06] pt-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#7e92ad]">
              Período
            </span>
            {report.availableYears.map((yr) => (
              <button
                key={yr}
                type="button"
                onClick={() => setSelectedYear(yr)}
                className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold tabular-nums transition ${
                  selectedYear === yr
                    ? isAnimeScope
                      ? 'bg-[#43c9bf] text-[#071414]'
                      : 'bg-[#eab56b] text-[#140e06]'
                    : 'border border-white/[0.08] bg-[#0c121c] text-[#9eb0c7] hover:text-white'
                }`}
              >
                {yr}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setSelectedYear('all')}
              className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
                selectedYear === 'all'
                  ? isAnimeScope
                    ? 'bg-[#43c9bf] text-[#071414]'
                    : 'bg-[#eab56b] text-[#140e06]'
                  : 'border border-white/[0.08] bg-[#0c121c] text-[#9eb0c7] hover:text-white'
              }`}
            >
              Todo período
            </button>
          </div>

          {!isAnimeScope && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#7e92ad]">
                Ritmo de leitura
              </span>
              {(Object.keys(READING_PACE_PRESETS) as ReadingPaceKey[]).map((key) => {
                const preset = READING_PACE_PRESETS[key];
                return (
                  <button
                    key={key}
                    type="button"
                    title={preset.description}
                    onClick={() => setPace(key)}
                    className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
                      pace === key
                        ? 'border border-[#43c9bf]/50 bg-[#12262b] text-[#7aeae0]'
                        : 'border border-white/[0.08] bg-[#0c121c] text-[#9eb0c7] hover:text-white'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {activityError && (
          <p
            className={`mt-3 rounded-lg border px-3 py-2 text-xs ${
              activities.length > 0
                ? 'border-amber-400/30 bg-amber-950/25 text-amber-200'
                : 'border-rose-500/30 bg-rose-950/30 text-rose-200'
            }`}
          >
            {activityError}
            {activities.length > 0 ? ' Exibindo os dados já salvos em cache.' : ''}
          </p>
        )}
      </section>

      {!hasSectionData && !activityLoading ? (
        <section className="rounded-2xl border border-white/[0.08] bg-[#101622] p-8 text-center">
          <CalendarRange className={`mx-auto h-8 w-8 ${accentText}`} aria-hidden="true" />
          <h3 className="mt-3 font-display text-base font-bold text-white">
            {isAnimeScope
              ? `Sem episódios de anime registrados em ${periodLabel}`
              : `Sem leituras de mangá registradas em ${periodLabel}`}
          </h3>
          <p className="mx-auto mt-1 max-w-md text-xs text-[#8d9fb6]">
            {isAnimeScope
              ? 'Selecione outro ano disponível acima, alterne para Todo período ou importe seus históricos de Crunchyroll, Jellyfin ou AniList.'
              : 'Selecione outro ano, veja o Todo período (com o progresso acumulado da biblioteca) ou clique em Atualizar histórico.'}
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            {selectedYear !== 'all' && (
              <button
                type="button"
                onClick={() => setSelectedYear('all')}
                className={`rounded-lg px-3.5 py-2 text-xs font-bold text-[#0c121a] ${accentBg}`}
              >
                Ver Todo período
              </button>
            )}
            <button
              type="button"
              onClick={onRefreshActivity}
              className="rounded-lg border border-white/15 bg-[#151e2e] px-3.5 py-2 text-xs font-semibold text-white hover:border-white/25"
            >
              Atualizar histórico AniList
            </button>
          </div>
        </section>
      ) : viewMode === 'slides' ? (
        /* INTERACTIVE WRAPPED SLIDES MODE */
        <section className="rounded-2xl border border-white/[0.08] bg-[#0d131f] p-6">
          <div className="grid grid-cols-6 gap-1.5">
            {slideTitles.map((title, idx) => (
              <button
                key={title}
                type="button"
                aria-label={`Ir para etapa ${idx + 1}: ${title}`}
                onClick={() => setSlideIndex(idx)}
                className="group py-1 text-left"
              >
                <div className="h-1.5 overflow-hidden rounded-full bg-white/10">
                  <div
                    className={`h-full transition-all ${
                      idx <= slideIndex ? `w-full ${accentBg}` : 'w-0'
                    }`}
                  />
                </div>
                <span
                  className={`mt-1 hidden truncate text-[10px] font-medium sm:block ${
                    idx === slideIndex ? accentText : 'text-[#6d8099] group-hover:text-[#9eb0c7]'
                  }`}
                >
                  {title}
                </span>
              </button>
            ))}
          </div>

          <div className="mt-6 flex min-h-[360px] flex-col justify-between rounded-2xl border border-white/[0.07] bg-gradient-to-br from-[#131c2e] via-[#0e1522] to-[#0a1019] p-6 sm:p-8">
            {slideIndex === 0 && (
              <div className="space-y-5">
                <p className={`text-xs font-semibold uppercase tracking-[0.18em] ${accentText}`}>
                  Retrospectiva {isAnimeScope ? 'Animes' : 'Mangás'} · {periodLabel} · {username || 'Atlas'}
                </p>
                <h3 className="font-display text-3xl font-extrabold tracking-tight text-white sm:text-4xl">
                  {report.archetype.title}
                </h3>
                <p className="max-w-2xl text-sm text-[#b9c7da]">{report.archetype.subtitle}</p>
                <div className="grid gap-3 pt-2 sm:grid-cols-3">
                  <div className="rounded-xl border border-white/[0.08] bg-[#0a0f18]/80 p-4">
                    <p className="text-[11px] text-[#8d9fb6]">
                      {isAnimeScope ? 'Episódios assistidos' : 'Capítulos lidos'}
                    </p>
                    <p className={`mt-1 font-display text-2xl font-bold tabular-nums ${accentText}`}>
                      {(isAnimeScope
                        ? report.totalAnimeEpisodesWatched
                        : report.totalChaptersRead
                      ).toLocaleString('pt-BR')}
                    </p>
                  </div>
                  <div className="rounded-xl border border-white/[0.08] bg-[#0a0f18]/80 p-4">
                    <p className="text-[11px] text-[#8d9fb6]">
                      {isAnimeScope ? 'Tempo de tela' : 'Tempo estimado'}
                    </p>
                    <p className="mt-1 font-display text-2xl font-bold tabular-nums text-[#43c9bf]">
                      {formatDurationPt(
                        isAnimeScope ? report.totalAnimeWatchMinutes : report.estimatedReadingMinutes,
                      )}
                    </p>
                  </div>
                  <div className="rounded-xl border border-white/[0.08] bg-[#0a0f18]/80 p-4">
                    <p className="text-[11px] text-[#8d9fb6]">Dias ativos</p>
                    <p className="mt-1 font-display text-2xl font-bold tabular-nums text-white">
                      {report.activeDaysCount}
                    </p>
                  </div>
                </div>
              </div>
            )}

            {slideIndex === 1 && (
              <div className="space-y-5">
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#43c9bf]">
                  {isAnimeScope ? 'Tempo & Episódios' : 'Tempo & Volume'}
                </p>
                <h3 className="font-display text-3xl font-extrabold tracking-tight text-white">
                  {isAnimeScope
                    ? `${formatDurationPt(report.totalAnimeWatchMinutes)} assistindo animes`
                    : `${formatDurationPt(report.estimatedReadingMinutes)} imerso em leitura`}
                </h3>
                {isAnimeScope ? (
                  <p className="max-w-2xl text-sm text-[#b9c7da]">
                    Você acompanhou {report.totalAnimeEpisodesWatched.toLocaleString('pt-BR')} episódios em{' '}
                    {report.topAnimes.length} {report.topAnimes.length === 1 ? 'série' : 'séries'} — equivalente a cerca de{' '}
                    <span className="font-semibold text-white">
                      {formatDaysEquivalent(report.totalAnimeWatchMinutes)}
                    </span>
                    {report.confirmedAnimeMinutes > 0 ? ' com duração real registrada.' : '.'}
                  </p>
                ) : (
                  <p className="max-w-2xl text-sm text-[#b9c7da]">
                    Você leu {report.totalChaptersRead.toLocaleString('pt-BR')} capítulos em{' '}
                    {report.totalMangaTitlesActive} obras — equivalente a cerca de{' '}
                    <span className="font-semibold text-white">
                      {formatDaysEquivalent(report.estimatedReadingMinutes)}
                    </span>{' '}
                    no ritmo {READING_PACE_PRESETS[report.pace].label.toLowerCase()} (
                    {READING_PACE_PRESETS[report.pace].description}).
                  </p>
                )}
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="rounded-xl border border-white/[0.08] bg-[#0a0f18]/80 p-4">
                    <p className="text-[11px] text-[#8d9fb6]">
                      {isAnimeScope ? 'Séries em destaque' : 'Obras finalizadas no período'}
                    </p>
                    <p className="mt-1 font-display text-2xl font-bold tabular-nums text-emerald-300">
                      {isAnimeScope ? report.topAnimes.length : report.totalCompletedWorks}
                    </p>
                  </div>
                  <div className="rounded-xl border border-white/[0.08] bg-[#0a0f18]/80 p-4">
                    <p className="text-[11px] text-[#8d9fb6]">Maior sequência ativa</p>
                    <p className={`mt-1 font-display text-2xl font-bold tabular-nums ${accentText}`}>
                      {report.longestStreakDays} dias seguidos
                    </p>
                  </div>
                </div>
              </div>
            )}

            {slideIndex === 2 && (
              <div className="space-y-5">
                <p className={`text-xs font-semibold uppercase tracking-[0.18em] ${accentText}`}>
                  {isAnimeScope ? 'Mês mais ativo' : 'Mês que você mais leu'}
                </p>
                {report.peakMonth ? (
                  <>
                    <h3 className="font-display text-3xl font-extrabold tracking-tight text-white sm:text-4xl">
                      {report.peakMonth.fullLabel}
                    </h3>
                    {isAnimeScope ? (
                      <p className="text-sm text-[#b9c7da]">
                        Seu pico em animes: {report.peakMonth.episodes.toLocaleString('pt-BR')} episódios assistidos (
                        {formatDurationPt(report.peakMonth.watchMinutes)}) em {report.peakMonth.activeDays}{' '}
                        dias ativos.
                        {report.peakMonth.topAnimeTitle &&
                          ` O destaque do mês foi ${report.peakMonth.topAnimeTitle} (${report.peakMonth.topAnimeEpisodes} eps.).`}
                      </p>
                    ) : (
                      <p className="text-sm text-[#b9c7da]">
                        Seu pico absoluto: {report.peakMonth.chapters.toLocaleString('pt-BR')} capítulos lidos (
                        {formatDurationPt(report.peakMonth.readingMinutes)}) em {report.peakMonth.activeDays}{' '}
                        dias ativos.
                        {report.peakMonth.topWorkTitle &&
                          ` O destaque do mês foi ${report.peakMonth.topWorkTitle} (${report.peakMonth.topWorkChapters} caps.).`}
                      </p>
                    )}
                  </>
                ) : (
                  <h3 className="font-display text-2xl font-bold text-white">
                    Sem mês predominante neste recorte
                  </h3>
                )}
                <div className="grid grid-cols-6 gap-2 pt-2 sm:grid-cols-12">
                  {report.months.slice(-12).map((m) => {
                    const val = isAnimeScope ? m.episodes : m.chapters;
                    const pct = val > 0 ? Math.max(8, Math.round((val / maxMonthUnits) * 100)) : 0;
                    const isPeak = report.peakMonth?.key === m.key;
                    return (
                      <div key={m.key} className="flex flex-col items-center gap-1.5">
                        <div className="flex h-24 w-full items-end rounded-md bg-white/[0.04] p-0.5">
                          <div
                            style={{ height: `${pct}%` }}
                            className={`w-full rounded-sm ${
                              isAnimeScope
                                ? isPeak
                                  ? 'bg-[#43c9bf]'
                                  : 'bg-[#43c9bf]/75'
                                : isPeak
                                  ? 'bg-[#eab56b]'
                                  : 'bg-[#eab56b]/75'
                            }`}
                          />
                        </div>
                        <span className={`text-[10px] ${isPeak ? `font-bold ${accentText}` : 'text-[#8d9fb6]'}`}>
                          {m.shortLabel}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {slideIndex === 3 && (
              <div className="space-y-5">
                <p className={`text-xs font-semibold uppercase tracking-[0.18em] ${accentText}`}>
                  {isAnimeScope ? 'Anime mais assistido' : 'Obra que você mais leu capítulos'}
                </p>
                {!isAnimeScope && report.topMangas[0] ? (
                  <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
                    {report.topMangas[0].coverUrl && (
                      <img
                        src={report.topMangas[0].coverUrl}
                        alt={report.topMangas[0].title}
                        className="h-44 w-32 shrink-0 rounded-xl border border-white/10 object-cover shadow-lg"
                      />
                    )}
                    <div className="space-y-2">
                      <h3 className="font-display text-2xl font-extrabold text-white sm:text-3xl">
                        {report.topMangas[0].title}
                      </h3>
                      <p className="text-xs text-[#8d9fb6]">
                        {report.topMangas[0].origin}
                        {report.topMangas[0].creators ? ` · ${report.topMangas[0].creators}` : ''}
                      </p>
                      <p className="text-sm text-[#cbd5e1]">
                        <span className="font-bold tabular-nums text-[#eab56b]">
                          {report.topMangas[0].chaptersRead} capítulos
                        </span>{' '}
                        lidos (~{formatDurationPt(report.topMangas[0].estimatedMinutes)}).
                      </p>
                      <button
                        type="button"
                        onClick={() => onOpenManga(report.topMangas[0].mediaId)}
                        className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-[#eab56b]/40 bg-[#172033] px-3 py-1.5 text-xs font-semibold text-[#eab56b] hover:bg-[#1e2a42]"
                      >
                        Abrir dossiê da obra
                      </button>
                    </div>
                  </div>
                ) : isAnimeScope && report.topAnimes[0] ? (
                  <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
                    {report.topAnimes[0].coverUrl && (
                      <img
                        src={report.topAnimes[0].coverUrl}
                        alt={report.topAnimes[0].title}
                        className="h-44 w-32 shrink-0 rounded-xl border border-white/10 object-cover shadow-lg"
                      />
                    )}
                    <div className="space-y-2">
                      <h3 className="font-display text-2xl font-extrabold text-white sm:text-3xl">
                        {report.topAnimes[0].title}
                      </h3>
                      <p className="text-sm text-[#cbd5e1]">
                        <span className="font-bold tabular-nums text-[#43c9bf]">
                          {report.topAnimes[0].episodesWatched} episódios
                        </span>{' '}
                        assistidos ({formatDurationPt(report.topAnimes[0].watchMinutes)}).
                      </p>
                      {(report.topAnimes[0].seriesId || report.topAnimes[0].anilistId) && (
                        <button
                          type="button"
                          onClick={() => {
                            if (report.topAnimes[0].seriesId) onOpenAnimeSeries(report.topAnimes[0].seriesId);
                            else if (report.topAnimes[0].anilistId) onOpenAnimeAniList(report.topAnimes[0].anilistId);
                          }}
                          className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-[#43c9bf]/40 bg-[#11242b] px-3 py-1.5 text-xs font-semibold text-[#43c9bf] hover:bg-[#16313a]"
                        >
                          Abrir dossiê do anime
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  <p className="text-sm text-[#8d9fb6]">Sem registros detalhados neste período.</p>
                )}
              </div>
            )}

            {slideIndex === 4 && (
              <div className="space-y-5">
                {isAnimeScope ? (
                  <>
                    <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#43c9bf]">
                      Gêneros & Plataformas
                    </p>
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div className="rounded-xl border border-white/[0.08] bg-[#0a0f18]/80 p-4">
                        <p className="text-[11px] text-[#8d9fb6]">Gêneros dominantes</p>
                        <p className="mt-1 font-display text-lg font-bold text-white">
                          {report.topGenres.length
                            ? report.topGenres.slice(0, 3).map((g) => translateGenre(g.name)).join(' · ')
                            : 'Catálogo variado'}
                        </p>
                        {report.topGenres[0] && (
                          <p className="mt-1 text-xs text-[#43c9bf]">
                            #1 {translateGenre(report.topGenres[0].name)} ({report.topGenres[0].chapters} eps.)
                          </p>
                        )}
                      </div>
                      <div className="rounded-xl border border-white/[0.08] bg-[#0a0f18]/80 p-4">
                        <p className="text-[11px] text-[#8d9fb6]">Relógio & Fontes</p>
                        <p className="mt-1 font-display text-lg font-bold text-white">
                          {report.peakWeekday ? report.peakWeekday.label : 'Rotina variada'}
                          {report.peakHour ? ` · ${String(report.peakHour.hour).padStart(2, '0')}h` : ''}
                        </p>
                        <p className="mt-1 text-xs text-[#8d9fb6]">
                          {report.animeSources.map((s) => `${s.label} (${s.episodes} eps.)`).join(' · ') || 'Reproduções registradas'}
                        </p>
                      </div>
                    </div>
                  </>
                ) : (
                  <>
                    <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#43c9bf]">
                      Seu Autor Favorito
                    </p>
                    {report.topAuthors[0] ? (
                      <>
                        <h3 className="font-display text-3xl font-extrabold text-white sm:text-4xl">
                          {report.topAuthors[0].name}
                        </h3>
                        <p className="text-sm text-[#b9c7da]">
                          {report.topAuthors[0].chaptersRead.toLocaleString('pt-BR')} capítulos lidos em{' '}
                          {report.topAuthors[0].worksCount}{' '}
                          {report.topAuthors[0].worksCount === 1 ? 'obra' : 'obras'} — liderado por{' '}
                          <span className="font-semibold text-white">{report.topAuthors[0].topWorkTitle}</span>.
                        </p>
                        {report.highestRatedAuthor &&
                          report.highestRatedAuthor.name !== report.topAuthors[0].name && (
                            <div className="rounded-xl border border-white/[0.08] bg-[#0a0f18]/80 p-4 text-xs text-[#cbd5e1]">
                              Maior nota média pessoal:{' '}
                              <span className="font-bold text-[#eab56b]">
                                {report.highestRatedAuthor.name}
                              </span>{' '}
                              ({report.highestRatedAuthor.averageScore?.toFixed(2)} / 10).
                            </div>
                          )}
                      </>
                    ) : (
                      <p className="text-sm text-[#8d9fb6]">
                        Use Atualizar Autoria no Perfil ou Auditoria para enriquecer os créditos dos autores.
                      </p>
                    )}
                  </>
                )}
              </div>
            )}

            {slideIndex === 5 && (
              <div className="space-y-5">
                <p className={`text-xs font-semibold uppercase tracking-[0.18em] ${accentText}`}>
                  Cartão Resumo · {isAnimeScope ? 'Animes' : 'Mangás'} · {periodLabel}
                </p>
                <h3 className="font-display text-2xl font-extrabold text-white">
                  {report.archetype.title}
                </h3>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <div className="rounded-xl border border-white/[0.08] bg-[#0a0f18]/80 p-3.5">
                    <p className="text-[11px] text-[#8d9fb6]">
                      {isAnimeScope ? 'Episódios assistidos' : 'Capítulos lidos'}
                    </p>
                    <p className={`mt-1 text-lg font-bold tabular-nums ${accentText}`}>
                      {(isAnimeScope
                        ? report.totalAnimeEpisodesWatched
                        : report.totalChaptersRead
                      ).toLocaleString('pt-BR')}
                    </p>
                  </div>
                  <div className="rounded-xl border border-white/[0.08] bg-[#0a0f18]/80 p-3.5">
                    <p className="text-[11px] text-[#8d9fb6]">
                      {isAnimeScope ? 'Tempo de tela' : 'Tempo de leitura'}
                    </p>
                    <p className="mt-1 text-lg font-bold tabular-nums text-[#43c9bf]">
                      {formatDurationPt(
                        isAnimeScope ? report.totalAnimeWatchMinutes : report.estimatedReadingMinutes,
                      )}
                    </p>
                  </div>
                  <div className="rounded-xl border border-white/[0.08] bg-[#0a0f18]/80 p-3.5">
                    <p className="text-[11px] text-[#8d9fb6]">Mês destaque</p>
                    <p className="mt-1 text-lg font-bold text-white">
                      {report.peakMonth?.fullLabel || '—'}
                    </p>
                  </div>
                  <div className="rounded-xl border border-white/[0.08] bg-[#0a0f18]/80 p-3.5">
                    <p className="text-[11px] text-[#8d9fb6]">
                      {isAnimeScope ? 'Anime #1' : 'Obra #1'}
                    </p>
                    <p className="mt-1 truncate text-sm font-bold text-white">
                      {(isAnimeScope ? report.topAnimes[0]?.title : report.topMangas[0]?.title) || '—'}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2 pt-2">
                  <button
                    type="button"
                    onClick={handleGenerateCard}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-bold text-[#0c121a] ${accentBg}`}
                  >
                    <ImageIcon className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Gerar card (imagem)</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleCopySummary}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-4 py-2 text-xs font-semibold text-[#e2e8f0] hover:bg-white/[0.05]"
                  >
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{copied ? 'Texto copiado!' : 'Copiar resumo em texto'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode('poster')}
                    className="rounded-lg border border-white/10 px-4 py-2 text-xs font-semibold text-[#cbd5e1] hover:bg-white/[0.05]"
                  >
                    Ver painel completo
                  </button>
                </div>
              </div>
            )}

            {/* Slide navigation footer */}
            <div className="mt-6 flex items-center justify-between border-t border-white/[0.07] pt-4">
              <button
                type="button"
                disabled={slideIndex === 0}
                onClick={() => setSlideIndex((i) => Math.max(0, i - 1))}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium text-[#cbd5e1] transition hover:bg-white/[0.05] disabled:opacity-35"
              >
                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                <span>Anterior</span>
              </button>

              <span className="text-xs tabular-nums text-[#8d9fb6]">
                {slideIndex + 1} / {slideTitles.length}
              </span>

              <button
                type="button"
                disabled={slideIndex === slideTitles.length - 1}
                onClick={() => setSlideIndex((i) => Math.min(slideTitles.length - 1, i + 1))}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold text-[#0c121a] transition hover:brightness-105 disabled:opacity-35 ${accentBg}`}
              >
                <span>Próximo</span>
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        </section>
      ) : (
        /* FULL WRAPPED DASHBOARD (SCOPED TO MANGÁS OR ANIMES) */
        <div className="space-y-6">
          {/* Hero Poster & Core KPIs */}
          <section className="overflow-hidden rounded-2xl border border-white/[0.08] bg-gradient-to-br from-[#141d2e] via-[#0f1623] to-[#0a0f18] p-6">
            <div className="grid gap-6 lg:grid-cols-[1.5fr_1fr] lg:items-center">
              <div className="space-y-3">
                <div className={`flex flex-wrap items-center gap-2 text-xs font-semibold ${accentText}`}>
                  <Sparkles className="h-4 w-4" aria-hidden="true" />
                  <span>
                    {username ? `@${username}` : 'Atlas'} · {isAnimeScope ? 'Animes' : 'Mangás'} · {periodLabel}
                  </span>
                </div>
                <h3 className="font-display text-3xl font-extrabold tracking-tight text-white sm:text-4xl">
                  {report.archetype.title}
                </h3>
                <p className="max-w-2xl text-sm leading-relaxed text-[#b9c7da]">
                  {report.archetype.subtitle}
                </p>

                <div className="grid grid-cols-2 gap-3 pt-3 sm:grid-cols-4">
                  {!isAnimeScope ? (
                    <>
                      <div className="rounded-xl border border-white/[0.08] bg-[#0a0f18]/75 p-3.5">
                        <div className="flex items-center gap-1.5 text-[11px] text-[#8d9fb6]">
                          <BookOpen className="h-3.5 w-3.5 text-[#eab56b]" aria-hidden="true" />
                          <span>Capítulos lidos</span>
                        </div>
                        <p className="mt-1.5 font-display text-2xl font-bold tabular-nums text-white">
                          {report.totalChaptersRead.toLocaleString('pt-BR')}
                        </p>
                        <p className="text-[11px] text-[#7e92ad]">
                          em {report.totalMangaTitlesActive} obras
                        </p>
                      </div>

                      <div className="rounded-xl border border-white/[0.08] bg-[#0a0f18]/75 p-3.5">
                        <div className="flex items-center gap-1.5 text-[11px] text-[#8d9fb6]">
                          <Clock className="h-3.5 w-3.5 text-[#43c9bf]" aria-hidden="true" />
                          <span>Tempo de leitura</span>
                        </div>
                        <p className="mt-1.5 font-display text-2xl font-bold tabular-nums text-[#43c9bf]">
                          {formatDurationPt(report.estimatedReadingMinutes)}
                        </p>
                        <p className="text-[11px] text-[#7e92ad]">
                          {formatDaysEquivalent(report.estimatedReadingMinutes)}
                        </p>
                      </div>

                      <div className="rounded-xl border border-white/[0.08] bg-[#0a0f18]/75 p-3.5">
                        <div className="flex items-center gap-1.5 text-[11px] text-[#8d9fb6]">
                          <Award className="h-3.5 w-3.5 text-[#eab56b]" aria-hidden="true" />
                          <span>Mês que mais li</span>
                        </div>
                        <p className="mt-1.5 truncate font-display text-xl font-bold text-white">
                          {report.peakMonth?.fullLabel || '—'}
                        </p>
                        <p className="text-[11px] text-[#7e92ad]">
                          {report.peakMonth ? `${report.peakMonth.chapters.toLocaleString('pt-BR')} caps.` : 'Sem pico'}
                        </p>
                      </div>

                      <div className="rounded-xl border border-white/[0.08] bg-[#0a0f18]/75 p-3.5">
                        <div className="flex items-center gap-1.5 text-[11px] text-[#8d9fb6]">
                          <Flame className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                          <span>Constância</span>
                        </div>
                        <p className="mt-1.5 font-display text-2xl font-bold tabular-nums text-emerald-300">
                          {report.activeDaysCount} dias
                        </p>
                        <p className="text-[11px] text-[#7e92ad]">
                          máx. {report.longestStreakDays} dias seguidos
                        </p>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="rounded-xl border border-white/[0.08] bg-[#0a0f18]/75 p-3.5">
                        <div className="flex items-center gap-1.5 text-[11px] text-[#8d9fb6]">
                          <Film className="h-3.5 w-3.5 text-[#43c9bf]" aria-hidden="true" />
                          <span>Episódios assistidos</span>
                        </div>
                        <p className="mt-1.5 font-display text-2xl font-bold tabular-nums text-white">
                          {report.totalAnimeEpisodesWatched.toLocaleString('pt-BR')}
                        </p>
                        <p className="text-[11px] text-[#7e92ad]">
                          em {report.topAnimes.length} séries
                        </p>
                      </div>

                      <div className="rounded-xl border border-white/[0.08] bg-[#0a0f18]/75 p-3.5">
                        <div className="flex items-center gap-1.5 text-[11px] text-[#8d9fb6]">
                          <Clock className="h-3.5 w-3.5 text-[#43c9bf]" aria-hidden="true" />
                          <span>Tempo de tela</span>
                        </div>
                        <p className="mt-1.5 font-display text-2xl font-bold tabular-nums text-[#43c9bf]">
                          {formatDurationPt(report.totalAnimeWatchMinutes)}
                        </p>
                        <p className="text-[11px] text-[#7e92ad]">
                          {formatDaysEquivalent(report.totalAnimeWatchMinutes)}
                          {report.confirmedAnimeMinutes > 0 ? ' · real' : ''}
                        </p>
                      </div>

                      <div className="rounded-xl border border-white/[0.08] bg-[#0a0f18]/75 p-3.5">
                        <div className="flex items-center gap-1.5 text-[11px] text-[#8d9fb6]">
                          <Award className="h-3.5 w-3.5 text-[#eab56b]" aria-hidden="true" />
                          <span>Mês mais ativo</span>
                        </div>
                        <p className="mt-1.5 truncate font-display text-xl font-bold text-white">
                          {report.peakMonth?.fullLabel || '—'}
                        </p>
                        <p className="text-[11px] text-[#7e92ad]">
                          {report.peakMonth ? `${report.peakMonth.episodes.toLocaleString('pt-BR')} eps.` : 'Sem pico'}
                        </p>
                      </div>

                      <div className="rounded-xl border border-white/[0.08] bg-[#0a0f18]/75 p-3.5">
                        <div className="flex items-center gap-1.5 text-[11px] text-[#8d9fb6]">
                          <Flame className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                          <span>Constância</span>
                        </div>
                        <p className="mt-1.5 font-display text-2xl font-bold tabular-nums text-emerald-300">
                          {report.activeDaysCount} dias
                        </p>
                        <p className="text-[11px] text-[#7e92ad]">
                          máx. {report.longestStreakDays} dias seguidos
                        </p>
                      </div>
                    </>
                  )}
                </div>
              </div>

              {/* Cover Mosaic */}
              {(heroMosaicMangas.length > 0 || heroMosaicAnimes.length > 0) && (
                <div className="grid grid-cols-4 gap-2.5 lg:grid-cols-2">
                  {heroMosaicMangas.length > 0
                    ? heroMosaicMangas.map((item, idx) => (
                        <button
                          key={item.mediaId}
                          type="button"
                          onClick={() => onOpenManga(item.mediaId)}
                          className="group relative aspect-[3/4] overflow-hidden rounded-xl border border-white/10 bg-[#0b1019] text-left transition hover:border-[#eab56b]/60"
                        >
                          {item.coverUrl ? (
                            <img
                              src={item.coverUrl}
                              alt={item.title}
                              className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                            />
                          ) : (
                            <div className="flex h-full items-center justify-center p-2 text-center text-xs font-semibold text-[#8d9fb6]">
                              {item.title}
                            </div>
                          )}
                          <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/55 to-transparent p-2">
                            <p className="text-[10px] font-bold tabular-nums text-[#eab56b]">
                              #{idx + 1} · {item.chaptersRead} caps.
                            </p>
                            <p className="truncate text-[11px] font-semibold text-white">
                              {item.title}
                            </p>
                          </div>
                        </button>
                      ))
                    : heroMosaicAnimes.map((item, idx) => (
                        <button
                          key={item.key}
                          type="button"
                          onClick={() => {
                            if (item.seriesId) onOpenAnimeSeries(item.seriesId);
                            else if (item.anilistId) onOpenAnimeAniList(item.anilistId);
                          }}
                          className="group relative aspect-[3/4] overflow-hidden rounded-xl border border-white/10 bg-[#0b1019] text-left transition hover:border-[#43c9bf]/60"
                        >
                          {item.coverUrl ? (
                            <img
                              src={item.coverUrl}
                              alt={item.title}
                              className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                            />
                          ) : (
                            <div className="flex h-full items-center justify-center p-2 text-center text-xs font-semibold text-[#8d9fb6]">
                              {item.title}
                            </div>
                          )}
                          <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/55 to-transparent p-2">
                            <p className="text-[10px] font-bold tabular-nums text-[#43c9bf]">
                              #{idx + 1} · {item.episodesWatched} eps.
                            </p>
                            <p className="truncate text-[11px] font-semibold text-white">
                              {item.title}
                            </p>
                          </div>
                        </button>
                      ))}
                </div>
              )}
            </div>
          </section>

          {/* Month-by-Month Timeline */}
          <section className="rounded-2xl border border-white/[0.08] bg-[#101622] p-5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <h3 className="font-display text-base font-bold text-white">
                  Ritmo mês a mês · {isAnimeScope ? 'Animes' : 'Mangás'} ({periodLabel})
                </h3>
                <p className="text-xs text-[#8d9fb6]">
                  {isAnimeScope
                    ? 'Clique em qualquer mês para detalhar episódios assistidos, duração e anime líder.'
                    : 'Clique em qualquer mês para detalhar capítulos lidos, horas estimadas e obra líder.'}
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-4 text-[11px] text-[#9eb0c7]">
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className={`h-2.5 w-2.5 rounded-xs ${isAnimeScope ? 'bg-[#43c9bf]' : 'bg-[#eab56b]'}`}
                      aria-hidden="true"
                    />
                    <span>
                      {isAnimeScope ? 'Episódios assistidos (eps.)' : 'Capítulos lidos (caps.)'}
                    </span>
                  </span>
                </div>
              </div>
              {report.peakMonth && (
                <div className={`text-xs font-medium ${accentText}`}>
                  {isAnimeScope ? (
                    <>
                      Mês mais ativo: <span className="font-bold">{report.peakMonth.fullLabel}</span> ·{' '}
                      {report.peakMonth.episodes.toLocaleString('pt-BR')} eps.
                    </>
                  ) : (
                    <>
                      Mês que mais li: <span className="font-bold">{report.peakMonth.fullLabel}</span> ·{' '}
                      {report.peakMonth.chapters.toLocaleString('pt-BR')} caps.
                    </>
                  )}
                </div>
              )}
            </div>

            {report.year === 'all' && selectedMonth && (
              <div
                className={`mt-4 grid gap-3 rounded-xl border bg-[#0c121c] p-4 sm:grid-cols-3 ${
                  isAnimeScope ? 'border-[#43c9bf]/25' : 'border-[#eab56b]/25'
                }`}
              >
                <div>
                  <p className="text-[11px] uppercase tracking-wider text-[#7e92ad]">Mês selecionado</p>
                  <p className="mt-0.5 font-display text-base font-bold text-white">
                    {selectedMonth.fullLabel}
                  </p>
                  <p className="text-xs text-[#8d9fb6]">{selectedMonth.activeDays} dias ativos</p>
                </div>
                <div>
                  <p className="text-[11px] uppercase tracking-wider text-[#7e92ad]">
                    {isAnimeScope ? 'Episódios & duração' : 'Capítulos & tempo'}
                  </p>
                  <p className={`mt-0.5 font-display text-base font-bold tabular-nums ${accentText}`}>
                    {isAnimeScope
                      ? `${selectedMonth.episodes.toLocaleString('pt-BR')} eps.`
                      : `${selectedMonth.chapters.toLocaleString('pt-BR')} caps.`}
                  </p>
                  <p className="text-xs text-[#8d9fb6]">
                    {isAnimeScope
                      ? `${formatDurationPt(selectedMonth.watchMinutes)} assistidos`
                      : selectedMonth.chapters > 0
                        ? `~${formatDurationPt(selectedMonth.readingMinutes)} de leitura`
                        : 'Sem leitura de mangás no mês'}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] uppercase tracking-wider text-[#7e92ad]">
                    {isAnimeScope ? 'Anime mais assistido no mês' : 'Obra mais lida no mês'}
                  </p>
                  <p className="mt-0.5 truncate text-sm font-semibold text-white">
                    {isAnimeScope
                      ? selectedMonth.topAnimeTitle || 'Sem registros detalhados'
                      : selectedMonth.topWorkTitle || 'Sem registros detalhados'}
                  </p>
                  {isAnimeScope && selectedMonth.topAnimeEpisodes > 0 ? (
                    <p className="text-xs tabular-nums text-[#8d9fb6]">
                      {selectedMonth.topAnimeEpisodes} episódios neste mês
                    </p>
                  ) : !isAnimeScope && selectedMonth.topWorkChapters > 0 ? (
                    <p className="text-xs tabular-nums text-[#8d9fb6]">
                      {selectedMonth.topWorkChapters} capítulos neste mês
                    </p>
                  ) : null}
                </div>
              </div>
            )}

            {report.year !== 'all' ? (
              /* Clean 12-column unified vertical bar chart for single year */
              <div className="mt-5 grid grid-cols-6 gap-1.5 border-b border-white/[0.08] pb-3 sm:grid-cols-12 sm:gap-2">
                {report.months.map((m) => {
                  const val = isAnimeScope ? m.episodes : m.chapters;
                  const isPeak = report.peakMonth?.key === m.key;
                  const isSelected = selectedMonth?.key === m.key;
                  const barHeight =
                    val > 0 ? Math.max(10, Math.round((val / maxMonthUnits) * 100)) : 0;
                  const valueLabel =
                    val > 0 ? `${val} ${isAnimeScope ? 'eps.' : 'caps.'}` : '—';

                  return (
                    <button
                      key={m.key}
                      type="button"
                      onClick={() => setSelectedMonthKey(m.key)}
                      title={`${m.fullLabel}: ${valueLabel}`}
                      className={`group flex flex-col items-center rounded-xl px-1.5 py-2 transition ${
                        isSelected
                          ? isAnimeScope
                            ? 'bg-[#12262b] ring-1 ring-[#43c9bf]/70'
                            : 'bg-[#172135] ring-1 ring-[#eab56b]/70'
                          : 'hover:bg-white/[0.04]'
                      }`}
                    >
                      <span
                        className={`text-[10px] font-semibold tabular-nums whitespace-nowrap ${
                          val > 0 ? accentText : 'text-[#61748e]'
                        }`}
                      >
                        {valueLabel}
                      </span>

                      <div className="mt-2 flex h-28 w-full items-end justify-center px-1">
                        {val > 0 ? (
                          <div
                            style={{ height: `${barHeight}%` }}
                            className={`w-3/4 max-w-[26px] rounded-t-sm transition-all ${
                              isAnimeScope
                                ? isPeak
                                  ? 'bg-[#43c9bf]'
                                  : 'bg-[#43c9bf]/80 group-hover:bg-[#43c9bf]'
                                : isPeak
                                  ? 'bg-[#eab56b]'
                                  : 'bg-[#eab56b]/80 group-hover:bg-[#eab56b]'
                            }`}
                          />
                        ) : (
                          <div className="h-[2px] w-3/4 rounded-full bg-white/[0.07]" />
                        )}
                      </div>

                      <span
                        className={`mt-2 text-[11px] ${
                          isSelected || isPeak ? 'font-bold text-white' : 'font-medium text-[#8d9fb6]'
                        }`}
                      >
                        {m.shortLabel}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : (
              /* Compact Year-by-Year Timeline Matrix for 'Todo o período' */
              <div className="mt-5 space-y-2.5">
                {yearRows.map((row) => (
                  <div
                    key={row.year}
                    className="flex flex-col gap-2.5 rounded-xl border border-white/[0.06] bg-[#0c121c] p-3 lg:flex-row lg:items-center"
                  >
                    <div className="flex items-baseline justify-between lg:w-36 lg:shrink-0 lg:flex-col">
                      <span className="font-display text-base font-extrabold tabular-nums text-white">
                        {row.year}
                      </span>
                      <span className="text-[11px] tabular-nums text-[#8d9fb6]">
                        {row.totalUnits > 0 ? (
                          <span className={accentText}>
                            {row.totalUnits.toLocaleString('pt-BR')}{' '}
                            {isAnimeScope ? 'eps.' : 'caps.'}
                          </span>
                        ) : (
                          <span>Sem avanços</span>
                        )}
                      </span>
                    </div>

                    <div className="grid flex-1 grid-cols-4 gap-1.5 sm:grid-cols-6 md:grid-cols-12">
                      {row.months.map((m, idx) => {
                        const val = m ? (isAnimeScope ? m.episodes : m.chapters) : 0;
                        if (!m || val === 0) {
                          return (
                            <div
                              key={`${row.year}-${idx}`}
                              className="flex h-12 flex-col justify-between rounded-lg border border-white/[0.03] bg-white/[0.015] px-2 py-1.5 opacity-45"
                            >
                              <span className="text-[10px] text-[#6d8099]">{MONTH_SHORT_COLS[idx]}</span>
                              <span className="text-[10px] tabular-nums text-[#4f6078]">—</span>
                            </div>
                          );
                        }

                        const isSelected = selectedMonth?.key === m.key;
                        const isPeak = report.peakMonth?.key === m.key;
                        const pct = Math.max(14, Math.round((val / maxMonthUnits) * 100));

                        return (
                          <button
                            key={m.key}
                            type="button"
                            onClick={() => setSelectedMonthKey(m.key)}
                            title={`${m.fullLabel}: ${val} ${isAnimeScope ? 'eps.' : 'caps.'}`}
                            className={`flex h-12 flex-col justify-between rounded-lg border px-2 py-1.5 text-left transition ${
                              isSelected
                                ? isAnimeScope
                                  ? 'border-[#43c9bf] bg-[#12262b]'
                                  : 'border-[#eab56b] bg-[#1a253b]'
                                : 'border-white/[0.07] bg-[#101827] hover:border-white/25'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-1 text-[10px]">
                              <span className={isPeak ? `font-bold ${accentText}` : 'font-medium text-[#cbd5e1]'}>
                                {MONTH_SHORT_COLS[idx]}
                              </span>
                              <span className="truncate font-semibold tabular-nums text-white">
                                {val}
                              </span>
                            </div>
                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.07]">
                              <div
                                style={{ width: `${pct}%` }}
                                className={`h-full rounded-full ${accentBg}`}
                              />
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Selected month breakdown (for single year) */}
            {report.year !== 'all' && selectedMonth && (
              <div className="mt-4 grid gap-3 rounded-xl border border-white/[0.07] bg-[#0c121c] p-4 sm:grid-cols-3">
                <div>
                  <p className="text-[11px] uppercase tracking-wider text-[#7e92ad]">Mês selecionado</p>
                  <p className="mt-0.5 font-display text-base font-bold text-white">
                    {selectedMonth.fullLabel}
                  </p>
                  <p className="text-xs text-[#8d9fb6]">{selectedMonth.activeDays} dias ativos</p>
                </div>
                <div>
                  <p className="text-[11px] uppercase tracking-wider text-[#7e92ad]">
                    {isAnimeScope ? 'Episódios & duração' : 'Capítulos & tempo'}
                  </p>
                  <p className={`mt-0.5 font-display text-base font-bold tabular-nums ${accentText}`}>
                    {isAnimeScope
                      ? `${selectedMonth.episodes.toLocaleString('pt-BR')} eps.`
                      : `${selectedMonth.chapters.toLocaleString('pt-BR')} caps.`}
                  </p>
                  <p className="text-xs text-[#8d9fb6]">
                    {isAnimeScope
                      ? `${formatDurationPt(selectedMonth.watchMinutes)} assistidos`
                      : selectedMonth.chapters > 0
                        ? `~${formatDurationPt(selectedMonth.readingMinutes)} de leitura`
                        : 'Sem leitura neste mês'}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] uppercase tracking-wider text-[#7e92ad]">
                    {isAnimeScope ? 'Anime mais assistido no mês' : 'Obra mais lida no mês'}
                  </p>
                  <p className="mt-0.5 truncate text-sm font-semibold text-white">
                    {isAnimeScope
                      ? selectedMonth.topAnimeTitle || 'Sem registros detalhados'
                      : selectedMonth.topWorkTitle || 'Sem registros detalhados'}
                  </p>
                  {isAnimeScope && selectedMonth.topAnimeEpisodes > 0 ? (
                    <p className="text-xs tabular-nums text-[#8d9fb6]">
                      {selectedMonth.topAnimeEpisodes} episódios neste mês
                    </p>
                  ) : !isAnimeScope && selectedMonth.topWorkChapters > 0 ? (
                    <p className="text-xs tabular-nums text-[#8d9fb6]">
                      {selectedMonth.topWorkChapters} capítulos neste mês
                    </p>
                  ) : null}
                </div>
              </div>
            )}
          </section>

          {/* Primary Ranking + Secondary Highlight */}
          {!isAnimeScope ? (
            <div className="grid gap-6 lg:grid-cols-2">
              {/* Top Mangás */}
              <section className="rounded-2xl border border-white/[0.08] bg-[#101622] p-5">
                <div className="flex items-center justify-between">
                  <h3 className="font-display text-base font-bold text-white">
                    Obras com mais capítulos lidos
                  </h3>
                  <span className="text-xs text-[#7e92ad]">Top {report.topMangas.length}</span>
                </div>

                {report.topMangas.length === 0 ? (
                  <p className="mt-4 text-xs text-[#8d9fb6]">
                    Nenhum avanço de capítulo registrado no período selecionado.
                  </p>
                ) : (
                  <div className="mt-4 space-y-2.5">
                    {report.topMangas.map((item, idx) => (
                      <button
                        key={item.mediaId}
                        type="button"
                        onClick={() => onOpenManga(item.mediaId)}
                        className="flex w-full items-center gap-3 rounded-xl border border-white/[0.06] bg-[#0c121c] p-2.5 text-left transition hover:border-[#eab56b]/45"
                      >
                        <span
                          className={`w-6 shrink-0 text-center font-display text-sm font-extrabold tabular-nums ${
                            idx === 0 ? 'text-[#eab56b]' : 'text-[#7e92ad]'
                          }`}
                        >
                          #{idx + 1}
                        </span>
                        {item.coverUrl && (
                          <img
                            src={item.coverUrl}
                            alt={item.title}
                            className="h-12 w-9 shrink-0 rounded-md object-cover"
                          />
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-semibold text-white">{item.title}</p>
                          <p className="truncate text-[11px] text-[#8d9fb6]">
                            {item.origin}
                            {item.creators ? ` · ${item.creators}` : ''}
                          </p>
                        </div>
                        <div className="shrink-0 text-right">
                          <p className="text-xs font-bold tabular-nums text-[#eab56b]">
                            {item.chaptersRead} caps.
                          </p>
                          <p className="text-[11px] tabular-nums text-[#7e92ad]">
                            ~{formatDurationPt(item.estimatedMinutes)}
                          </p>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </section>

              {/* Favorite Authors */}
              <section className="rounded-2xl border border-white/[0.08] bg-[#101622] p-5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <UserCheck className="h-4 w-4 text-[#43c9bf]" aria-hidden="true" />
                    <h3 className="font-display text-base font-bold text-white">
                      Autores favoritos
                    </h3>
                  </div>
                  {report.highestRatedAuthor && (
                    <span className="text-[11px] text-[#eab56b]">
                      Maior nota: {report.highestRatedAuthor.name} (
                      {report.highestRatedAuthor.averageScore?.toFixed(1)})
                    </span>
                  )}
                </div>

                {report.topAuthors.length === 0 ? (
                  <p className="mt-4 text-xs text-[#8d9fb6]">
                    Sem metadados de autores disponíveis para o recorte.
                  </p>
                ) : (
                  <div className="mt-4 space-y-2.5">
                    {report.topAuthors.map((author, idx) => (
                      <div
                        key={author.name}
                        className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.06] bg-[#0c121c] px-3.5 py-2.5"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-white">
                            <span className={idx === 0 ? 'mr-2 text-[#eab56b]' : 'mr-2 text-[#7e92ad]'}>
                              #{idx + 1}
                            </span>
                            {author.name}
                          </p>
                          <p className="truncate text-[11px] text-[#8d9fb6]">
                            {author.worksCount} {author.worksCount === 1 ? 'obra' : 'obras'} · destaque:{' '}
                            {author.topWorkTitle}
                          </p>
                        </div>
                        <div className="shrink-0 text-right">
                          <p className="text-xs font-bold tabular-nums text-[#43c9bf]">
                            {author.chaptersRead.toLocaleString('pt-BR')} caps.
                          </p>
                          {author.averageScore !== null && (
                            <p className="text-[11px] tabular-nums text-[#eab56b]">
                              Média {author.averageScore.toFixed(1)}
                            </p>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          ) : (
            <section className="rounded-2xl border border-white/[0.08] bg-[#101622] p-5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Award className="h-4 w-4 text-[#43c9bf]" aria-hidden="true" />
                  <h3 className="font-display text-base font-bold text-white">
                    Animes mais assistidos
                  </h3>
                </div>
                <span className="text-xs tabular-nums text-[#7e92ad]">
                  {report.totalAnimeEpisodesWatched.toLocaleString('pt-BR')} eps. ·{' '}
                  {formatDurationPt(report.totalAnimeWatchMinutes)}
                </span>
              </div>

              {report.topAnimes.length === 0 ? (
                <p className="mt-4 text-xs text-[#8d9fb6]">
                  Sem episódios de anime registrados neste período.
                </p>
              ) : (
                <div className="mt-4 grid gap-2.5 md:grid-cols-2">
                  {report.topAnimes.map((anime, idx) => (
                    <button
                      key={anime.key}
                      type="button"
                      onClick={() => {
                        if (anime.seriesId) onOpenAnimeSeries(anime.seriesId);
                        else if (anime.anilistId) onOpenAnimeAniList(anime.anilistId);
                      }}
                      className="flex w-full items-center gap-3 rounded-xl border border-white/[0.06] bg-[#0c121c] p-2.5 text-left transition hover:border-[#43c9bf]/45"
                    >
                      <span
                        className={`w-6 shrink-0 text-center font-display text-sm font-extrabold tabular-nums ${
                          idx === 0 ? 'text-[#43c9bf]' : 'text-[#7e92ad]'
                        }`}
                      >
                        #{idx + 1}
                      </span>
                      {anime.coverUrl && (
                        <img
                          src={anime.coverUrl}
                          alt={anime.title}
                          className="h-12 w-9 shrink-0 rounded-md object-cover"
                        />
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-white">{anime.title}</p>
                        <p className="text-[11px] text-[#8d9fb6]">
                          {formatDurationPt(anime.watchMinutes)} assistidos
                        </p>
                      </div>
                      <span className="shrink-0 text-xs font-bold tabular-nums text-[#43c9bf]">
                        {anime.episodesWatched} eps.
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* Origins/Sources, Genres & Reading Clock */}
          <section className="grid gap-6 md:grid-cols-3">
            {!isAnimeScope ? (
              <div className="rounded-2xl border border-white/[0.08] bg-[#101622] p-5">
                <h3 className="font-display text-sm font-bold text-white">Origens predominantes</h3>
                {report.origins.length === 0 ? (
                  <p className="mt-3 text-xs text-[#8d9fb6]">
                    Nenhuma leitura de mangá registrada neste período.
                  </p>
                ) : (
                  <div className="mt-3 space-y-2.5">
                    {report.origins.map((o) => {
                      const pct = Math.round((o.chapters / originsTotal) * 100);
                      return (
                        <div key={o.label} className="space-y-1">
                          <div className="flex justify-between text-xs">
                            <span className="font-medium text-[#e2e8f0]">{o.label}</span>
                            <span className="tabular-nums text-[#8d9fb6]">
                              {o.chapters.toLocaleString('pt-BR')} caps. ({pct}%)
                            </span>
                          </div>
                          <div className="h-1.5 overflow-hidden rounded-full bg-white/[0.06]">
                            <div
                              style={{ width: `${Math.max(4, pct)}%` }}
                              className="h-full rounded-full bg-[#eab56b]"
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : (
              <div className="rounded-2xl border border-white/[0.08] bg-[#101622] p-5">
                <div className="flex items-center gap-2">
                  <Tv className="h-4 w-4 text-[#43c9bf]" aria-hidden="true" />
                  <h3 className="font-display text-sm font-bold text-white">Fontes de reprodução</h3>
                </div>
                {report.animeSources.length === 0 ? (
                  <p className="mt-3 text-xs text-[#8d9fb6]">
                    Nenhuma fonte de anime detalhada neste período.
                  </p>
                ) : (
                  <div className="mt-3 space-y-2.5">
                    {report.animeSources.map((src) => {
                      const pct = Math.round((src.episodes / animeSourcesTotal) * 100);
                      return (
                        <div key={src.label} className="space-y-1">
                          <div className="flex justify-between text-xs">
                            <span className="font-medium text-[#e2e8f0]">{src.label}</span>
                            <span className="tabular-nums text-[#8d9fb6]">
                              {src.episodes.toLocaleString('pt-BR')} eps. ({pct}%)
                            </span>
                          </div>
                          <div className="h-1.5 overflow-hidden rounded-full bg-white/[0.06]">
                            <div
                              style={{ width: `${Math.max(4, pct)}%` }}
                              className="h-full rounded-full bg-[#43c9bf]"
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            <div className="rounded-2xl border border-white/[0.08] bg-[#101622] p-5">
              <h3 className="font-display text-sm font-bold text-white">Gêneros que dominaram</h3>
              {report.topGenres.length === 0 ? (
                <p className="mt-3 text-xs text-[#8d9fb6]">
                  Sem gêneros mapeados para este período.
                </p>
              ) : (
                <div className="mt-3 space-y-2">
                  {report.topGenres.map((g, idx) => (
                    <div
                      key={g.name}
                      className="flex items-center justify-between rounded-lg bg-[#0c121c] px-3 py-2 text-xs"
                    >
                      <span className="font-medium text-[#e2e8f0]">
                        <span className={`mr-2 ${accentText}`}>#{idx + 1}</span>
                        {translateGenre(g.name)}
                      </span>
                      <span className="tabular-nums text-[#8d9fb6]">
                        {g.chapters.toLocaleString('pt-BR')}{' '}
                        {isAnimeScope ? 'eps.' : 'caps.'}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="flex flex-col justify-between rounded-2xl border border-white/[0.08] bg-[#101622] p-5">
              <div>
                <h3 className="font-display text-sm font-bold text-white">
                  {isAnimeScope ? 'Relógio de reprodução' : 'Relógio & Metodologia'}
                </h3>
                <div className="mt-3 space-y-2 text-xs text-[#cbd5e1]">
                  <p>
                    Dia mais forte:{' '}
                    <span className="font-semibold text-white">
                      {report.peakWeekday ? `${report.peakWeekday.label} (${report.peakWeekday.events} registros)` : '—'}
                    </span>
                  </p>
                  <p>
                    Horário de pico:{' '}
                    <span className="font-semibold text-[#43c9bf]">
                      {report.peakHour
                        ? `${String(report.peakHour.hour).padStart(2, '0')}h (${report.peakHour.periodLabel})`
                        : '—'}
                    </span>
                  </p>
                  <p className="pt-1 text-[11px] leading-relaxed text-[#7e92ad]">
                    {isAnimeScope
                      ? 'Duração calculada a partir da minutagem real dos episódios reproduzidos na Crunchyroll/Jellyfin (ou 24 min padrão por episódio).'
                      : (
                        <>
                          Tempo de leitura estimado multiplicando cada capítulo lido pelo ritmo{' '}
                          <strong className="text-[#cbd5e1]">{READING_PACE_PRESETS[pace].label}</strong> (
                          {READING_PACE_PRESETS[pace].description}).
                        </>
                      )}
                  </p>
                </div>
              </div>

              <div className="mt-4 flex flex-col gap-2">
                <button
                  type="button"
                  onClick={handleGenerateCard}
                  className={`inline-flex w-full items-center justify-center gap-1.5 rounded-xl px-3 py-2.5 text-xs font-bold text-[#0c121a] transition hover:brightness-105 ${accentBg}`}
                >
                  <ImageIcon className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Gerar card visual (PNG)</span>
                </button>
                <button
                  type="button"
                  onClick={handleCopySummary}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-white/10 bg-[#151e2e] px-3 py-2 text-xs font-semibold text-[#cbd5e1] transition hover:border-white/20 hover:text-white"
                >
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{copied ? 'Resumo copiado!' : 'Copiar resumo em texto'}</span>
                </button>
              </div>
            </div>
          </section>
        </div>
      )}

      {/* Visual Share Card Preview Modal */}
      {cardModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Card visual da Retrospectiva Atlas"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
          onClick={() => setCardModalOpen(false)}
        >
          <div
            className="flex max-h-[92vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-white/15 bg-[#0e1523] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-white/[0.08] px-5 py-3.5">
              <div>
                <h3 className="font-display text-sm font-bold text-white">
                  Card Retrospectiva · {isAnimeScope ? 'Animes' : 'Mangás'} · {periodLabel}
                </h3>
                <p className="text-[11px] text-[#8d9fb6]">
                  Pronto para baixar em alta resolução (1080 × 1350 px) ou compartilhar.
                </p>
              </div>
              <button
                type="button"
                aria-label="Fechar janela do card"
                onClick={() => setCardModalOpen(false)}
                className="rounded-lg p-1.5 text-[#8d9fb6] hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto bg-[#070b14] p-4">
              {cardRendering ? (
                <div className="flex aspect-[4/5] w-full flex-col items-center justify-center gap-3 rounded-xl border border-white/10 bg-[#0c121e]">
                  <RefreshCw className="h-6 w-6 animate-spin text-[#eab56b]" aria-hidden="true" />
                  <p className="text-xs font-medium text-[#cbd5e1]">
                    Desenhando card da retrospectiva…
                  </p>
                </div>
              ) : cardError ? (
                <p className="rounded-xl border border-rose-500/30 bg-rose-950/30 p-4 text-xs text-rose-200">
                  {cardError}
                </p>
              ) : renderedCard ? (
                <img
                  src={renderedCard.dataUrl}
                  alt={`Card Retrospectiva Atlas ${isAnimeScope ? 'Animes' : 'Mangás'} ${periodLabel}`}
                  className="mx-auto w-full rounded-xl border border-white/10 shadow-xl"
                />
              ) : null}
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-white/[0.08] px-5 py-3.5">
              <button
                type="button"
                onClick={handleCopySummary}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#141d2e] px-3 py-2 text-xs font-semibold text-[#cbd5e1] hover:text-white"
              >
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{copied ? 'Texto copiado!' : 'Copiar texto'}</span>
              </button>
              <button
                type="button"
                disabled={!renderedCard || cardRendering}
                onClick={handleCopyCardImage}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#43c9bf]/40 bg-[#12262b] px-3 py-2 text-xs font-semibold text-[#7aeae0] hover:bg-[#163137] disabled:opacity-50"
              >
                {cardImageCopied ? (
                  <Check className="h-3.5 w-3.5 text-emerald-300" aria-hidden="true" />
                ) : (
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>{cardImageCopied ? 'Imagem copiada!' : 'Copiar imagem'}</span>
              </button>
              <button
                type="button"
                disabled={!renderedCard || cardRendering}
                onClick={handleDownloadCard}
                className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-bold text-[#0c121a] hover:brightness-105 disabled:opacity-50 ${accentBg}`}
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Baixar PNG</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
