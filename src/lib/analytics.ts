import {
  computeMean,
  findBestAnimeEntryForSeries,
  formatWatchProviderLabel,
  fuzzyToDate,
  getCriticalMean,
  resolveCoverUrl,
  resolveCreators,
  resolveMediaTitle,
  resolveWatchGroupTitle,
  translateGenre,
} from '@/src/lib/mediaHelpers';
import {
  computeAnimeWatchProgress,
  computeMangaProgress,
  normalizeSearchText,
  publishedAnimeCount,
} from '@/src/lib/progress';
import type {
  ActivityItem,
  AnimeCoverCacheItem,
  AnimeSeriesGroup,
  AnimeSeriesMetadata,
  AuditIssue,
  ChapterReference,
  DatedTimelineEvent,
  LibraryEntry,
  MediaType,
  WatchEvent,
} from '@/src/types/atlas';

export interface HeatmapCell {
  date: Date;
  key: string;
  count: number;
  level: 0 | 1 | 2 | 3 | 4;
}

export interface ActivitySummary {
  cells: HeatmapCell[];
  weekdays: number[];
  hours: number[];
  dated: number;
  timed: number;
  maxCell: number;
  totalInWindow: number;
  activeDaysInWindow: number;
  longestStreakDays: number;
  currentStreakDays: number;
  monthlyCounts: Array<{ key: string; label: string; count: number }>;
}

function dateKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function buildRealTimelineEvents(
  activities: ActivityItem[],
  watchEvents: WatchEvent[],
  source: 'anilist' | 'crunchyroll' | 'all',
): DatedTimelineEvent[] {
  const events: DatedTimelineEvent[] = [];

  if (source === 'anilist' || source === 'all') {
    for (const a of activities) {
      if (!a.createdAt || a.createdAt <= 0) continue;
      const date = new Date(a.createdAt * 1000);
      if (!Number.isFinite(date.getTime())) continue;
      events.push({
        date,
        hasTime: true,
        source: a.media?.type === 'ANIME' ? 'anilist_anime' : 'anilist_manga',
        label: a.media?.title?.english || a.media?.title?.romaji || undefined,
      });
    }
  }

  if (source === 'crunchyroll' || source === 'all') {
    for (const w of watchEvents) {
      if (!w.date) continue;
      const parsed = /^\d{4}-\d{2}-\d{2}$/.test(w.date)
        ? new Date(`${w.date}T00:00:00`)
        : new Date(w.date);
      if (!Number.isFinite(parsed.getTime())) continue;
      const hasTime = /T\d{2}:\d{2}/.test(w.date);
      events.push({
        date: parsed,
        hasTime,
        source: 'crunchyroll',
        label: w.series,
      });
    }
  }

  return events;
}

export function summarizeTimeline(
  events: DatedTimelineEvent[],
  windowDays = 91,
  now = new Date(),
): ActivitySummary {
  const weekdays = Array(7).fill(0) as number[];
  const hours = Array(24).fill(0) as number[];
  const dayCounts = new Map<string, number>();
  const monthCounts = new Map<string, number>();
  let dated = 0;
  let timed = 0;

  for (const event of events) {
    if (!Number.isFinite(event.date.getTime()) || event.date > now) continue;
    dated++;
    weekdays[event.date.getDay()]++;
    const k = dateKey(event.date);
    dayCounts.set(k, (dayCounts.get(k) || 0) + 1);
    const mKey = `${event.date.getFullYear()}-${String(event.date.getMonth() + 1).padStart(2, '0')}`;
    monthCounts.set(mKey, (monthCounts.get(mKey) || 0) + 1);
    if (event.hasTime) {
      timed++;
      hours[event.date.getHours()]++;
    }
  }

  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const start = new Date(end);
  start.setDate(end.getDate() - (windowDays - 1));

  const rawCells: Array<{ date: Date; key: string; count: number }> = [];
  for (let i = 0; i < windowDays; i++) {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    const k = dateKey(d);
    rawCells.push({ date: d, key: k, count: dayCounts.get(k) || 0 });
  }

  const maxCell = Math.max(1, ...rawCells.map((c) => c.count));
  const cells: HeatmapCell[] = rawCells.map((c) => ({
    ...c,
    level: c.count === 0 ? 0 : (Math.min(4, Math.ceil((4 * c.count) / maxCell)) as 1 | 2 | 3 | 4),
  }));

  const totalInWindow = cells.reduce((sum, c) => sum + c.count, 0);
  const activeDaysInWindow = cells.filter((c) => c.count > 0).length;

  // Streaks calculated strictly from consecutive days present in real dated events
  const sortedDayKeys = [...dayCounts.keys()].sort();
  let longestStreakDays = 0;
  let run = 0;
  let prevTime: number | null = null;
  for (const k of sortedDayKeys) {
    const t = Date.parse(`${k}T00:00:00Z`);
    if (prevTime !== null && Math.round((t - prevTime) / 86400000) === 1) {
      run++;
    } else {
      run = 1;
    }
    if (run > longestStreakDays) longestStreakDays = run;
    prevTime = t;
  }

  let currentStreakDays = 0;
  const check = new Date(end);
  if (!dayCounts.has(dateKey(check))) {
    check.setDate(check.getDate() - 1);
  }
  while (dayCounts.has(dateKey(check))) {
    currentStreakDays++;
    check.setDate(check.getDate() - 1);
  }

  const monthFormatter = new Intl.DateTimeFormat('pt-BR', { month: 'short', year: '2-digit' });
  const monthlyCounts = [...monthCounts.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-12)
    .map(([k, count]) => {
      const [y, m] = k.split('-').map(Number);
      const label = monthFormatter.format(new Date(y, m - 1, 1));
      return { key: k, label, count };
    });

  return {
    cells,
    weekdays,
    hours,
    dated,
    timed,
    maxCell,
    totalInWindow,
    activeDaysInWindow,
    longestStreakDays,
    currentStreakDays,
    monthlyCounts,
  };
}

export interface RankedEntryItem {
  entry: LibraryEntry;
  mediaType: MediaType;
  title: string;
  criticalMean: number | null;
  anilistScore: number;
  compositeScore: number | null;
  isUnstartedPlanned: boolean;
}

export function buildRankedEntries(
  entries: LibraryEntry[],
  ratingsMap: Record<string, Record<string, number>>,
  aliases: Record<string, string>,
  options: {
    includePlannedInExperience: boolean;
    scoreSource: 'critical_or_anilist' | 'critical_only' | 'anilist_only';
  },
): {
  items: RankedEntryItem[];
  averageExperienceScore: number | null;
  excludedPlannedCount: number;
} {
  let excludedPlannedCount = 0;
  const experienceScores: number[] = [];
  const items: RankedEntryItem[] = [];

  for (const entry of entries) {
    const id = String(entry.anilist_id);
    const criticalMean = getCriticalMean(ratingsMap[id]);
    const anilistScore = entry.score > 0 ? entry.score : 0;
    const isUnstartedPlanned = entry.status === 'PLANNING' && (entry.progress || 0) === 0;

    let compositeScore: number | null = null;
    if (options.scoreSource === 'critical_only') {
      compositeScore = criticalMean;
    } else if (options.scoreSource === 'anilist_only') {
      compositeScore = anilistScore > 0 ? anilistScore : null;
    } else {
      compositeScore = criticalMean ?? (anilistScore > 0 ? anilistScore : null);
    }

    if (isUnstartedPlanned && !options.includePlannedInExperience) {
      if (compositeScore !== null) excludedPlannedCount++;
      continue;
    }

    if (compositeScore !== null) {
      experienceScores.push(compositeScore);
      items.push({
        entry,
        mediaType: entry.media_type,
        title: resolveMediaTitle(entry.media, aliases),
        criticalMean,
        anilistScore,
        compositeScore,
        isUnstartedPlanned,
      });
    }
  }

  items.sort(
    (a, b) =>
      (b.compositeScore ?? 0) - (a.compositeScore ?? 0) ||
      (b.criticalMean ?? 0) - (a.criticalMean ?? 0) ||
      b.anilistScore - a.anilistScore,
  );

  return {
    items,
    averageExperienceScore: experienceScores.length ? computeMean(experienceScores) : null,
    excludedPlannedCount,
  };
}

export function runAccountDataAudit(params: {
  mangaEntries: LibraryEntry[];
  animeEntries: LibraryEntry[];
  animeGroups: AnimeSeriesGroup[];
  animeMetadata: Record<string, AnimeSeriesMetadata>;
  animeCoverCache?: Record<string, AnimeCoverCacheItem>;
  aliases: Record<string, string>;
  chapterRefs: Record<string, number>;
  chapterSources: Record<string, ChapterReference>;
  mangaRatings: Record<string, Record<string, number>>;
  animeRatings: Record<string, Record<string, number>>;
}): AuditIssue[] {
  const issues: AuditIssue[] = [];
  const mangaIds = new Set(params.mangaEntries.map((e) => e.anilist_id));
  const animeIds = new Set(params.animeEntries.map((e) => e.anilist_id));

  for (const entry of params.mangaEntries) {
    const m = entry.media;
    const title = resolveMediaTitle(m, params.aliases);
    const creators = resolveCreators(m);
    const prog = computeMangaProgress(
      entry,
      params.chapterRefs[String(m.id)],
      params.chapterSources[String(m.id)],
    );

    if (!resolveCoverUrl(m)) {
      issues.push({
        id: `manga-cover-${m.id}`,
        severity: 'warning',
        category: 'metadata',
        title: `${title} sem capa`,
        detail: 'Imagem de capa indisponível no registro AniList sincronizado.',
        mediaType: 'MANGA',
        anilistId: m.id,
      });
    }

    if (!creators.hasStaff) {
      issues.push({
        id: `manga-staff-${m.id}`,
        severity: 'warning',
        category: 'metadata',
        title: `${title} sem autoria registrada`,
        detail: 'Equipe/autores ausentes nos metadados locais; recomenda-se atualizar metadados.',
        mediaType: 'MANGA',
        anilistId: m.id,
      });
    }

    if (prog.health === 'inconsistent') {
      issues.push({
        id: `manga-prog-${m.id}`,
        severity: 'error',
        category: 'progress',
        title: `${title}: progresso acima da referência`,
        detail: `${entry.progress} capítulos lidos contra referência (${prog.note || prog.total || 'desconhecida'}).`,
        mediaType: 'MANGA',
        anilistId: m.id,
      });
    } else if (
      (entry.status === 'CURRENT' || entry.status === 'REPEATING') &&
      m.status === 'RELEASING' &&
      prog.total === null
    ) {
      issues.push({
        id: `manga-ref-missing-${m.id}`,
        severity: 'info',
        category: 'chapters',
        title: `${title}: sem total de capítulos confirmado`,
        detail: `${entry.progress} capítulos lidos sem referência original ou manual confirmada.`,
        mediaType: 'MANGA',
        anilistId: m.id,
      });
    } else if (
      (entry.status === 'CURRENT' || entry.status === 'REPEATING') &&
      prog.staleReference
    ) {
      issues.push({
        id: `manga-ref-stale-${m.id}`,
        severity: 'warning',
        category: 'chapters',
        title: `${title}: referência de capítulo desatualizada`,
        detail: 'Obra em publicação sem verificação recente (> 14 dias).',
        mediaType: 'MANGA',
        anilistId: m.id,
      });
    }

    if (entry.score < 0 || entry.score > 10) {
      issues.push({
        id: `manga-score-${m.id}`,
        severity: 'error',
        category: 'ratings',
        title: `${title}: nota fora da escala`,
        detail: `Nota pessoal registrada (${entry.score}) fora da faixa 0–10.`,
        mediaType: 'MANGA',
        anilistId: m.id,
      });
    }

    const start = fuzzyToDate(entry.startedAt);
    const end = fuzzyToDate(entry.completedAt);
    if (start && end && end < start) {
      issues.push({
        id: `manga-dates-${m.id}`,
        severity: 'warning',
        category: 'dates',
        title: `${title}: data de conclusão anterior ao início`,
        detail: 'Verifique as datas registradas no AniList.',
        mediaType: 'MANGA',
        anilistId: m.id,
      });
    }
  }

  for (const entry of params.animeEntries) {
    const m = entry.media;
    const title = resolveMediaTitle(m, params.aliases);
    const pub = publishedAnimeCount(m);
    if (pub !== null && entry.progress > pub && entry.status !== 'COMPLETED') {
      issues.push({
        id: `anime-prog-${m.id}`,
        severity: 'warning',
        category: 'progress',
        title: `${title}: episódios acima do exibido`,
        detail: `${entry.progress} assistidos contra ${pub} episódios exibidos confirmados.`,
        mediaType: 'ANIME',
        anilistId: m.id,
      });
    }
  }

  for (const group of params.animeGroups) {
    const meta = params.animeMetadata[group.id];
    const cached = params.animeCoverCache?.[group.id];
    const groupTitle = resolveWatchGroupTitle(group, meta, undefined, cached, params.aliases);
    const missingMeta = group.rows.filter((r) => !r.metadata).length;
    if (missingMeta > 0) {
      issues.push({
        id: `cr-meta-${group.id}`,
        severity: 'info',
        category: 'crunchyroll',
        title: `${groupTitle}: ${missingMeta} reproduções sem temporada/episódio`,
        detail: 'Eventos Crunchyroll sem metadados completos não entram como episódio numerado.',
        seriesId: group.id,
      });
    }
    if (!meta?.anilistId) {
      issues.push({
        id: `cr-link-${group.id}`,
        severity: 'info',
        category: 'crunchyroll',
        title: `${groupTitle}: sem vínculo manual com AniList`,
        detail: 'Associe no dossiê para cruzar temporada e total oficial de episódios.',
        seriesId: group.id,
      });
    }
  }

  for (const id of Object.keys(params.mangaRatings)) {
    if (!mangaIds.has(Number(id))) {
      issues.push({
        id: `orphan-mrating-${id}`,
        severity: 'info',
        category: 'ratings',
        title: `Avaliação crítica de mangá fora da lista atual (#${id})`,
        detail: 'Avaliação preservada no Supabase mesmo sem a obra na biblioteca sincronizada.',
        mediaType: 'MANGA',
        anilistId: Number(id),
      });
    }
  }
  for (const id of Object.keys(params.animeRatings)) {
    if (!animeIds.has(Number(id))) {
      issues.push({
        id: `orphan-arating-${id}`,
        severity: 'info',
        category: 'ratings',
        title: `Avaliação crítica de anime fora da lista atual (#${id})`,
        detail: 'Avaliação preservada no Supabase.',
        mediaType: 'ANIME',
        anilistId: Number(id),
      });
    }
  }

  return issues;
}

export function collapseConsecutiveActivities(activities: ActivityItem[]): ActivityItem[] {
  const result: ActivityItem[] = [];
  for (const item of activities) {
    const prev = result[result.length - 1];
    const prevId = Number(prev?.media?.id);
    const curId = Number(item?.media?.id);
    if (prev && prevId > 0 && curId > 0 && prevId === curId) {
      continue;
    }
    result.push(item);
  }
  return result;
}

function getActivityProgressActionKind(status?: string | null): 'read' | 'watch' | null {
  const s = String(status || '').toLowerCase();
  if (s.includes('read')) return 'read';
  if (s.includes('watched')) return 'watch';
  return null;
}

function getLocalDayKeyFromUnixSeconds(sec?: number | null): string {
  const n = Number(sec);
  if (!Number.isFinite(n) || n <= 0) return '';
  const d = new Date(n * 1000);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Remove entradas truncadas/vazias de "Leu capítulo" / "Assistiu ep." (sem progresso numérico)
 * SOMENTE quando já existir outra entrada com progresso numérico válido para a mesma obra,
 * mesmo tipo de ação e mesma data. Preserva entradas sem par completo.
 */
export function dedupeEmptyListActivities(
  activities: ActivityItem[],
  getDayKey?: (item: ActivityItem) => string,
): ActivityItem[] {
  if (!Array.isArray(activities) || activities.length <= 1) return activities;
  const resolveDay = (a: ActivityItem): string =>
    getDayKey ? getDayKey(a) : getLocalDayKeyFromUnixSeconds(a.createdAt);

  const completeKeys = new Set<string>();
  for (const a of activities) {
    const mediaId = Number(a?.media?.id);
    const kind = getActivityProgressActionKind(a?.status);
    if (!mediaId || !kind) continue;
    const hasProgress = /\d/.test(String(a?.progress ?? '').trim());
    if (!hasProgress) continue;
    const dayKey = resolveDay(a);
    if (!dayKey) continue;
    completeKeys.add(`${mediaId}::${kind}::${dayKey}`);
  }

  if (completeKeys.size === 0) return activities;

  return activities.filter((a) => {
    const mediaId = Number(a?.media?.id);
    const kind = getActivityProgressActionKind(a?.status);
    if (!mediaId || !kind) return true;
    const hasProgress = /\d/.test(String(a?.progress ?? '').trim());
    if (hasProgress) return true;
    const dayKey = resolveDay(a);
    if (!dayKey) return true;
    return !completeKeys.has(`${mediaId}::${kind}::${dayKey}`);
  });
}

const MULTI_CHAPTER_PROGRESS_RE = /\d+\s*(?:[-–—,/]|\be\b|\bto\b)\s*\d+/i;

/**
 * Formata a descrição de uma atividade do AniList.
 * Para leitura de múltiplos capítulos/intervalo (ex.: "1 - 18", "333 - 338"),
 * usa o plural ("Leu os capítulos ..."); para 1 capítulo específico, mantém o singular.
 */
export function formatActivityActionText(a: ActivityItem): string {
  const status = String(a?.status || '').toLowerCase();
  const rawProg = String(a?.progress ?? '').trim();
  const hasDigits = /\d/.test(rawProg);
  const prog = rawProg ? ` ${rawProg}` : '';
  if (status.includes('read')) {
    if (!hasDigits) return 'Leu capítulo';
    if (MULTI_CHAPTER_PROGRESS_RE.test(rawProg)) {
      return `Leu os capítulos ${rawProg}`;
    }
    return `Leu capítulo ${rawProg}`;
  }
  if (status.includes('watched')) return `Assistiu ep.${prog}`;
  if (status.includes('completed')) return 'Concluiu a obra';
  if (status.includes('plans')) return 'Adicionou aos planejados';
  if (status.includes('paused')) return 'Pausou';
  if (status.includes('dropped')) return 'Abandonou';
  return `${a?.status || 'Atualizou'}${prog}`;
}

export type ReadingPaceKey = 'fast' | 'standard' | 'deep';

export const READING_PACE_PRESETS: Record<
  ReadingPaceKey,
  {
    label: string;
    mangaMinPerChap: number;
    manhwaMinPerChap: number;
    manhuaMinPerChap: number;
    description: string;
  }
> = {
  fast: {
    label: 'Ágil',
    mangaMinPerChap: 4,
    manhwaMinPerChap: 3.5,
    manhuaMinPerChap: 3,
    description: '~4 min/cap. mangá · ~3,5 min/cap. webtoon',
  },
  standard: {
    label: 'Padrão',
    mangaMinPerChap: 6,
    manhwaMinPerChap: 5,
    manhuaMinPerChap: 4.5,
    description: '~6 min/cap. mangá · ~5 min/cap. webtoon',
  },
  deep: {
    label: 'Imersivo',
    mangaMinPerChap: 9,
    manhwaMinPerChap: 7,
    manhuaMinPerChap: 6,
    description: '~9 min/cap. mangá · ~7 min/cap. webtoon',
  },
};

export interface WrappedMonthBucket {
  monthIndex: number;
  key: string;
  shortLabel: string;
  fullLabel: string;
  chapters: number;
  episodes: number;
  readingMinutes: number;
  watchMinutes: number;
  events: number;
  activeDays: number;
  topWorkTitle: string | null;
  topWorkChapters: number;
  topAnimeTitle: string | null;
  topAnimeEpisodes: number;
}

export interface WrappedMangaRankItem {
  mediaId: number;
  title: string;
  coverUrl: string;
  origin: string;
  creators: string;
  chaptersRead: number;
  estimatedMinutes: number;
  personalScore: number | null;
  status: string | null;
}

export interface WrappedAnimeRankItem {
  key: string;
  title: string;
  coverUrl: string;
  episodesWatched: number;
  watchMinutes: number;
  confirmedMinutes: number;
  anilistId?: number;
  seriesId?: string;
}

export interface WrappedAuthorRankItem {
  name: string;
  chaptersRead: number;
  worksCount: number;
  averageScore: number | null;
  topWorkTitle: string;
}

export type WrappedMediaScope = 'all' | 'manga' | 'anime';

export interface AtlasWrappedReport {
  mediaScope: WrappedMediaScope;
  year: number | 'all';
  availableYears: number[];
  earliestActivityYear: number | null;
  usesCompletedAtFallback: boolean;
  pace: ReadingPaceKey;
  totalChaptersRead: number;
  totalMangaTitlesActive: number;
  totalCompletedWorks: number;
  estimatedReadingMinutes: number;
  totalAnimeEpisodesWatched: number;
  totalAnimeWatchMinutes: number;
  confirmedAnimeMinutes: number;
  activeDaysCount: number;
  longestStreakDays: number;
  totalEvents: number;
  months: WrappedMonthBucket[];
  peakMonth: WrappedMonthBucket | null;
  topMangas: WrappedMangaRankItem[];
  topAnimes: WrappedAnimeRankItem[];
  topAuthors: WrappedAuthorRankItem[];
  highestRatedAuthor: WrappedAuthorRankItem | null;
  topGenres: Array<{ name: string; count: number; chapters: number }>;
  genreMetric: 'chapters' | 'episodes';
  origins: Array<{ label: string; chapters: number; titles: number }>;
  animeSources: Array<{ label: string; episodes: number; minutes: number }>;
  peakWeekday: { index: number; label: string; events: number } | null;
  peakHour: { hour: number; events: number; periodLabel: string } | null;
  archetype: { title: string; subtitle: string };
}

const MONTH_SHORT_PT = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
const MONTH_FULL_PT = [
  'Janeiro',
  'Fevereiro',
  'Março',
  'Abril',
  'Maio',
  'Junho',
  'Julho',
  'Agosto',
  'Setembro',
  'Outubro',
  'Novembro',
  'Dezembro',
];
const WEEKDAY_FULL_PT = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];

function minutesPerChapterForOrigin(
  countryOfOrigin: string | null | undefined,
  pace: ReadingPaceKey,
): number {
  const preset = READING_PACE_PRESETS[pace];
  if (countryOfOrigin === 'KR') return preset.manhwaMinPerChap;
  if (countryOfOrigin === 'CN' || countryOfOrigin === 'TW') return preset.manhuaMinPerChap;
  return preset.mangaMinPerChap;
}

function parseProgressRange(raw: unknown): { start: number; end: number } | null {
  if (raw === null || raw === undefined) return null;
  const text = String(raw).trim();
  if (!text) return null;
  const range = text.match(/(\d+)\s*[-–]\s*(\d+)/);
  if (range) {
    const a = Number(range[1]);
    const b = Number(range[2]);
    if (Number.isFinite(a) && Number.isFinite(b)) {
      return { start: Math.min(a, b), end: Math.max(a, b) };
    }
  }
  const single = text.match(/(\d+)/);
  if (single) {
    const n = Number(single[1]);
    if (Number.isFinite(n) && n > 0) return { start: n, end: n };
  }
  return null;
}

function classifyOriginShort(country?: string | null, format?: string | null): string {
  if (country === 'KR') return 'Manhwa / Webtoon';
  if (country === 'CN' || country === 'TW') return 'Manhua';
  if (country === 'JP') return 'Mangá';
  return format || 'Outro';
}

export function buildAtlasWrapped(params: {
  activities: ActivityItem[];
  mangaEntries: LibraryEntry[];
  animeEntries: LibraryEntry[];
  watchEvents: WatchEvent[];
  animeMetadata?: Record<string, AnimeSeriesMetadata>;
  animeCoverCache?: Record<string, AnimeCoverCacheItem>;
  mangaRatings: Record<string, Record<string, number>>;
  animeRatings: Record<string, Record<string, number>>;
  aliases: Record<string, string>;
  year: number | 'all';
  pace?: ReadingPaceKey;
  mediaScope?: WrappedMediaScope;
  now?: Date;
}): AtlasWrappedReport {
  const mediaScope: WrappedMediaScope = params.mediaScope ?? 'all';
  const includeManga = mediaScope !== 'anime';
  const includeAnime = mediaScope !== 'manga';
  const pace = params.pace ?? 'standard';
  const now = params.now ?? new Date();
  const mangaById = new Map<number, LibraryEntry>(params.mangaEntries.map((e) => [e.anilist_id, e]));
  const animeById = new Map<number, LibraryEntry>(params.animeEntries.map((e) => [e.anilist_id, e]));
  const animeMetadata = params.animeMetadata ?? {};
  const animeCoverCache = params.animeCoverCache ?? {};

  const yearsSet = new Set<number>();
  const chronological = params.activities
    .filter((a) => a.createdAt > 0 && a.createdAt * 1000 <= now.getTime())
    .slice()
    .sort((a, b) => a.createdAt - b.createdAt);

  let earliestMangaActivityYear = Infinity;
  let earliestAnimeActivityYear = Infinity;

  for (const a of chronological) {
    const yr = new Date(a.createdAt * 1000).getFullYear();
    const isMangaAct = a.media?.type !== 'ANIME';
    if (isMangaAct) {
      if (yr < earliestMangaActivityYear) earliestMangaActivityYear = yr;
      if (includeManga) yearsSet.add(yr);
    } else {
      if (yr < earliestAnimeActivityYear) earliestAnimeActivityYear = yr;
      if (includeAnime) yearsSet.add(yr);
    }
  }
  if (includeAnime) {
    for (const w of params.watchEvents) {
      if (!w.date) continue;
      const d = /^\d{4}-\d{2}-\d{2}$/.test(w.date) ? new Date(`${w.date}T00:00:00`) : new Date(w.date);
      if (Number.isFinite(d.getTime()) && d <= now) {
        yearsSet.add(d.getFullYear());
      }
    }
  }

  const earliestCandidates: number[] = [];
  if (includeManga && Number.isFinite(earliestMangaActivityYear)) {
    earliestCandidates.push(earliestMangaActivityYear);
  }
  if (includeAnime && Number.isFinite(earliestAnimeActivityYear)) {
    earliestCandidates.push(earliestAnimeActivityYear);
  }
  const earliestActivityYear = earliestCandidates.length > 0 ? Math.min(...earliestCandidates) : null;

  const currentYear = now.getFullYear();
  const resolveFuzzyDateInfo = (
    fuzzy: { year?: number | null; month?: number | null; day?: number | null } | null | undefined,
    earliestYrForType: number,
  ) => {
    const y = fuzzy?.year;
    if (!y || !Number.isInteger(y) || y < 1980 || y > currentYear) return null;
    if (y >= earliestYrForType) return null;
    const rawMonth = fuzzy?.month;
    const rawDay = fuzzy?.day;
    const hasExactMonth = Boolean(rawMonth && rawMonth >= 1 && rawMonth <= 12);
    const hasExactDay = Boolean(hasExactMonth && rawDay && rawDay >= 1 && rawDay <= 31);
    const m = hasExactMonth ? rawMonth! : 12;
    const d = hasExactDay ? rawDay! : 1;
    const dt = new Date(y, m - 1, d, 12, 0, 0);
    if (!Number.isFinite(dt.getTime()) || dt > now) return null;
    return {
      year: y,
      date: dt,
      hasExactDay,
    };
  };

  const getMangaUnits = (entry: LibraryEntry) =>
    Math.max(0, Number(entry.progress) || 0) ||
    (entry.status === 'COMPLETED' ? Math.max(0, Number(entry.media.chapters) || 0) : 0);

  const getAnimeUnits = (entry: LibraryEntry) =>
    Math.max(0, Number(entry.progress) || 0) ||
    (entry.status === 'COMPLETED'
      ? Math.max(0, Number(entry.media.episodes) || (entry.media.format === 'MOVIE' ? 1 : 0))
      : 0);

  if (includeManga) {
    for (const entry of params.mangaEntries) {
      if (getMangaUnits(entry) <= 0) continue;
      const compInfo = resolveFuzzyDateInfo(entry.completedAt, earliestMangaActivityYear);
      const startInfo = resolveFuzzyDateInfo(entry.startedAt, earliestMangaActivityYear);
      if (compInfo) yearsSet.add(compInfo.year);
      if (startInfo) yearsSet.add(startInfo.year);
    }
  }
  if (includeAnime) {
    for (const entry of params.animeEntries) {
      if (getAnimeUnits(entry) <= 0) continue;
      const compInfo = resolveFuzzyDateInfo(entry.completedAt, earliestAnimeActivityYear);
      const startInfo = resolveFuzzyDateInfo(entry.startedAt, earliestAnimeActivityYear);
      if (compInfo) yearsSet.add(compInfo.year);
      if (startInfo) yearsSet.add(startInfo.year);
    }
  }

  const availableYears = [...yearsSet].sort((a, b) => b - a);
  const inYear = (d: Date) => params.year === 'all' || d.getFullYear() === params.year;

  // Walk chronologically to compute real deltas across sequential single-number progress updates
  const lastEndByMedia = new Map<number, number>();
  const activityDeltaByMedia = new Map<number, number>();
  const activeDaysSet = new Set<string>();
  const weekdayCounts = Array(7).fill(0) as number[];
  const hourCounts = Array(24).fill(0) as number[];

  const monthMap = new Map<
    string,
    {
      monthIndex: number;
      key: string;
      shortLabel: string;
      fullLabel: string;
      chapters: number;
      episodes: number;
      readingMinutes: number;
      watchMinutes: number;
      events: number;
      days: Set<string>;
      mangaChapters: Map<number, { title: string; chapters: number }>;
      animeEpisodes: Map<string, { title: string; episodes: number }>;
    }
  >();

  if (params.year !== 'all') {
    for (let m = 0; m < 12; m++) {
      const key = `${params.year}-${String(m + 1).padStart(2, '0')}`;
      monthMap.set(key, {
        monthIndex: m,
        key,
        shortLabel: MONTH_SHORT_PT[m],
        fullLabel: `${MONTH_FULL_PT[m]} ${params.year}`,
        chapters: 0,
        episodes: 0,
        readingMinutes: 0,
        watchMinutes: 0,
        events: 0,
        days: new Set(),
        mangaChapters: new Map(),
        animeEpisodes: new Map(),
      });
    }
  }

  const ensureMonth = (d: Date) => {
    const m = d.getMonth();
    const y = d.getFullYear();
    const key = `${y}-${String(m + 1).padStart(2, '0')}`;
    let bucket = monthMap.get(key);
    if (!bucket) {
      bucket = {
        monthIndex: m,
        key,
        shortLabel: params.year === 'all' ? `${MONTH_SHORT_PT[m]}/${String(y).slice(-2)}` : MONTH_SHORT_PT[m],
        fullLabel: `${MONTH_FULL_PT[m]} ${y}`,
        chapters: 0,
        episodes: 0,
        readingMinutes: 0,
        watchMinutes: 0,
        events: 0,
        days: new Set(),
        mangaChapters: new Map(),
        animeEpisodes: new Map(),
      };
      monthMap.set(key, bucket);
    }
    return bucket;
  };

  const mergeRichMedia = (
    primary?: ActivityItem['media'],
    fallback?: ActivityItem['media'],
  ): ActivityItem['media'] | undefined => {
    if (!fallback) return primary;
    if (!primary) return fallback;
    const primaryEdges = primary.staff?.edges || [];
    const fallbackEdges = fallback.staff?.edges || [];
    return {
      ...fallback,
      ...primary,
      staff: primaryEdges.length >= fallbackEdges.length ? (primary.staff ?? fallback.staff) : fallback.staff,
    };
  };

  const mangaAccum = new Map<
    number,
    {
      media: ActivityItem['media'];
      chaptersRead: number;
      estimatedMinutes: number;
    }
  >();
  const aniAnimeAccum = new Map<
    number,
    {
      media: ActivityItem['media'];
      episodesWatched: number;
      watchMinutes: number;
    }
  >();
  const aniAnimeMonthEvents: Array<{
    mediaId: number;
    title: string;
    date: Date;
    episodes: number;
    watchMinutes: number;
  }> = [];

  let totalChaptersRead = 0;
  let estimatedReadingMinutes = 0;
  let totalCompletedWorks = 0;
  let totalEvents = 0;
  let aniListAnimeEpisodes = 0;
  let aniListAnimeMinutes = 0;

  for (const act of chronological) {
    const d = new Date(act.createdAt * 1000);
    const mediaId = act.media?.id;
    if (!mediaId) continue;

    const isManga = act.media.type !== 'ANIME';
    if (isManga && !includeManga) continue;
    if (!isManga && !includeAnime) continue;

    const statusLower = (act.status || '').toLowerCase();
    const parsed = parseProgressRange(act.progress);
    const isRead = /read|reread/.test(statusLower);
    const isWatch = /watch|rewatch/.test(statusLower);
    const isComplete = statusLower.includes('completed');

    let delta = 0;
    if (parsed && (isRead || isWatch)) {
      if (parsed.end > parsed.start) {
        delta = parsed.end - parsed.start + 1;
      } else {
        const prev = lastEndByMedia.get(mediaId);
        if (prev !== undefined && parsed.end > prev) {
          delta = parsed.end - prev;
        } else {
          delta = parsed.end <= 3 ? parsed.end : 1;
        }
      }
      lastEndByMedia.set(mediaId, parsed.end);
    }
    if (delta > 0) {
      activityDeltaByMedia.set(mediaId, (activityDeltaByMedia.get(mediaId) || 0) + delta);
    }

    if (!inYear(d)) continue;

    totalEvents++;
    const dKey = dateKey(d);
    activeDaysSet.add(dKey);
    weekdayCounts[d.getDay()]++;
    hourCounts[d.getHours()]++;

    const bucket = ensureMonth(d);
    bucket.events++;
    bucket.days.add(dKey);

    if (isComplete) totalCompletedWorks++;

    if (isManga && delta > 0) {
      const lib = mangaById.get(mediaId);
      const mergedMedia = mergeRichMedia(lib?.media, act.media) ?? act.media;
      const mins = delta * minutesPerChapterForOrigin(mergedMedia.countryOfOrigin, pace);
      const title = resolveMediaTitle(mergedMedia, params.aliases);

      totalChaptersRead += delta;
      estimatedReadingMinutes += mins;

      bucket.chapters += delta;
      bucket.readingMinutes += mins;
      const mc = bucket.mangaChapters.get(mediaId) || { title, chapters: 0 };
      mc.chapters += delta;
      bucket.mangaChapters.set(mediaId, mc);

      const mSlot = mangaAccum.get(mediaId) || {
        media: mergedMedia,
        chaptersRead: 0,
        estimatedMinutes: 0,
      };
      mSlot.chaptersRead += delta;
      mSlot.estimatedMinutes += mins;
      mangaAccum.set(mediaId, mSlot);
    } else if (!isManga && delta > 0) {
      const lib = animeById.get(mediaId);
      const mergedMedia = mergeRichMedia(lib?.media, act.media) ?? act.media;
      const epMins = delta * (mergedMedia.duration && mergedMedia.duration > 0 ? mergedMedia.duration : 24);
      const title = resolveMediaTitle(mergedMedia, params.aliases);
      aniListAnimeEpisodes += delta;
      aniListAnimeMinutes += epMins;

      const aSlot = aniAnimeAccum.get(mediaId) || {
        media: mergedMedia,
        episodesWatched: 0,
        watchMinutes: 0,
      };
      aSlot.episodesWatched += delta;
      aSlot.watchMinutes += epMins;
      aniAnimeAccum.set(mediaId, aSlot);

      aniAnimeMonthEvents.push({
        mediaId,
        title,
        date: d,
        episodes: delta,
        watchMinutes: epMins,
      });
    }
  }

  // Process Crunchyroll & Jellyfin watch events in selected year
  const animeTitleLookup = new Map<string, LibraryEntry>();
  if (includeAnime) {
    for (const e of params.animeEntries) {
      const candidates = [
        resolveMediaTitle(e.media, params.aliases),
        e.media.title?.english,
        e.media.title?.romaji,
        e.media.title?.native,
        ...(e.media.synonyms || []),
      ];
      for (const c of candidates) {
        if (!c) continue;
        const norm = normalizeSearchText(c);
        if (norm) animeTitleLookup.set(norm, e);
        animeTitleLookup.set(c.trim().toLowerCase(), e);
      }
    }
  }

  const crunchySeriesAccum = new Map<
    string,
    {
      seriesId: string;
      title: string;
      episodes: Set<string>;
      watchMinutes: number;
      confirmedMinutes: number;
      coverUrl: string;
      matchedAnilistId?: number;
    }
  >();
  const watchProviderAccum = new Map<string, { episodes: number; minutes: number }>();
  let crunchyEpisodes = 0;
  let crunchyMinutes = 0;
  let crunchyConfirmedMinutes = 0;

  if (includeAnime) {
    for (const w of params.watchEvents) {
      if (!w.date) continue;
      const d = /^\d{4}-\d{2}-\d{2}$/.test(w.date) ? new Date(`${w.date}T00:00:00`) : new Date(w.date);
      if (!Number.isFinite(d.getTime()) || d > now || !inYear(d)) continue;

      totalEvents++;
      const dKey = dateKey(d);
      activeDaysSet.add(dKey);
      weekdayCounts[d.getDay()]++;
      if (/T\d{2}:\d{2}/.test(w.date)) {
        hourCounts[d.getHours()]++;
      }

      const bucket = ensureMonth(d);
      bucket.events++;
      bucket.days.add(dKey);

      if (!w.completed) continue;
      crunchyEpisodes++;
      const hasDur = Boolean(w.duration_ms && w.duration_ms > 0);
      const mins = hasDur ? w.duration_ms! / 60000 : 24;
      crunchyMinutes += mins;
      if (hasDur) crunchyConfirmedMinutes += mins;

      const providerLabel = formatWatchProviderLabel(w.provider);
      const provSlot = watchProviderAccum.get(providerLabel) || { episodes: 0, minutes: 0 };
      provSlot.episodes += 1;
      provSlot.minutes += mins;
      watchProviderAccum.set(providerLabel, provSlot);

      bucket.episodes++;
      bucket.watchMinutes += mins;

      const sKey = w.series_id || `title:${w.series || w.id}`;
      const linkedMeta = w.series_id ? animeMetadata[w.series_id] : undefined;
      const matchedEntry =
        (linkedMeta?.anilistId ? animeById.get(linkedMeta.anilistId) : undefined) ||
        (w.series
          ? animeTitleLookup.get(normalizeSearchText(w.series)) ||
            animeTitleLookup.get(w.series.trim().toLowerCase()) ||
            findBestAnimeEntryForSeries(w.series, params.animeEntries, params.aliases, w.season) ||
            undefined
          : undefined);
      const linkedMedia = matchedEntry?.media;
      const cachedItem = w.series_id ? animeCoverCache[w.series_id] : animeCoverCache[sKey];
      const cachedCover = cachedItem?.url || '';
      const resolvedAniCover = resolveCoverUrl(linkedMedia) || cachedCover;
      const seriesId = w.series_id || `sem-id-${w.id}`;
      const resolvedTitle = resolveWatchGroupTitle(
        { id: seriesId, title: w.series || 'Título não identificado' },
        linkedMeta,
        linkedMedia,
        cachedItem,
        params.aliases,
      );
      const slot = crunchySeriesAccum.get(sKey) || {
        seriesId,
        title: resolvedTitle,
        episodes: new Set<string>(),
        watchMinutes: 0,
        confirmedMinutes: 0,
        coverUrl: resolvedAniCover || w.thumbnail || '',
        matchedAnilistId: linkedMeta?.anilistId || matchedEntry?.anilist_id || animeCoverCache[sKey]?.id,
      };
      if (slot.title === 'Título não identificado' && resolvedTitle !== 'Título não identificado') {
        slot.title = resolvedTitle;
      }
      const epId =
        w.season !== null && w.episode !== null
          ? `${w.season}:${w.episode}`
          : String(w.episode_id || w.id);
      slot.episodes.add(epId);
      slot.watchMinutes += mins;
      if (hasDur) slot.confirmedMinutes += mins;
      if (resolvedAniCover && !slot.coverUrl.includes('anilist.co')) {
        slot.coverUrl = resolvedAniCover;
      } else if (!slot.coverUrl && w.thumbnail) {
        slot.coverUrl = w.thumbnail;
      }
      crunchySeriesAccum.set(sKey, slot);

      const monthAnime = bucket.animeEpisodes.get(sKey) || { title: slot.title, episodes: 0 };
      monthAnime.episodes += 1;
      bucket.animeEpisodes.set(sKey, monthAnime);
    }
  }

  const watchedSeriesNorms = new Set(
    [...crunchySeriesAccum.values()].map((s) => normalizeSearchText(s.title)).filter(Boolean),
  );
  const watchedLinkedIds = new Set(
    [...crunchySeriesAccum.values()]
      .map((s) => s.matchedAnilistId ?? animeMetadata[s.seriesId]?.anilistId)
      .filter((id): id is number => Boolean(id)),
  );

  // Include pre-activity library entries (AniList startedAt / completedAt earlier than the account's first ListActivity)
  let usesCompletedAtFallback = false;

  const pickPreActivityAnchor = (
    entry: LibraryEntry,
    earliestYrForType: number,
    totalUnits: number,
  ): {
    info: { year: number; date: Date; hasExactDay: boolean };
    units: number;
    isCompletion: boolean;
  } | null => {
    const compInfo = resolveFuzzyDateInfo(entry.completedAt, earliestYrForType);
    const startInfo = resolveFuzzyDateInfo(entry.startedAt, earliestYrForType);
    if (!compInfo && !startInfo) return null;

    const loggedDelta = activityDeltaByMedia.get(entry.anilist_id) || 0;
    const preDelta = Math.max(0, totalUnits - loggedDelta);

    if (params.year === 'all') {
      const anchor = compInfo ?? startInfo;
      if (!anchor || preDelta <= 0) return null;
      return {
        info: anchor,
        units: preDelta,
        isCompletion: Boolean(compInfo),
      };
    }

    if (compInfo && compInfo.year === params.year) {
      const units = preDelta > 0 ? preDelta : 1;
      return { info: compInfo, units, isCompletion: true };
    }
    if (startInfo && startInfo.year === params.year) {
      const completedInOtherYear = Boolean(
        entry.completedAt?.year && entry.completedAt.year !== startInfo.year,
      );
      const units = completedInOtherYear ? 1 : preDelta > 0 ? preDelta : 1;
      return { info: startInfo, units, isCompletion: false };
    }
    return null;
  };

  if (includeManga) {
    for (const entry of params.mangaEntries) {
      const totalUnits = getMangaUnits(entry);
      if (totalUnits <= 0) continue;
      const picked = pickPreActivityAnchor(entry, earliestMangaActivityYear, totalUnits);
      if (!picked) continue;

      const { info, units, isCompletion } = picked;
      usesCompletedAtFallback = true;
      totalEvents++;
      if (isCompletion) totalCompletedWorks++;
      const bucket = ensureMonth(info.date);
      bucket.events++;
      if (info.hasExactDay) {
        const dKey = dateKey(info.date);
        activeDaysSet.add(dKey);
        weekdayCounts[info.date.getDay()]++;
        bucket.days.add(dKey);
      }

      const mins = units * minutesPerChapterForOrigin(entry.media.countryOfOrigin, pace);
      const title = resolveMediaTitle(entry.media, params.aliases);

      totalChaptersRead += units;
      estimatedReadingMinutes += mins;

      bucket.chapters += units;
      bucket.readingMinutes += mins;
      const mc = bucket.mangaChapters.get(entry.anilist_id) || { title, chapters: 0 };
      mc.chapters += units;
      bucket.mangaChapters.set(entry.anilist_id, mc);

      const mSlot = mangaAccum.get(entry.anilist_id) || {
        media: entry.media,
        chaptersRead: 0,
        estimatedMinutes: 0,
      };
      mSlot.chaptersRead += units;
      mSlot.estimatedMinutes += mins;
      mangaAccum.set(entry.anilist_id, mSlot);
    }
  }

  if (includeAnime) {
    for (const entry of params.animeEntries) {
      const totalUnits = getAnimeUnits(entry);
      if (totalUnits <= 0) continue;
      const picked = pickPreActivityAnchor(entry, earliestAnimeActivityYear, totalUnits);
      if (!picked) continue;

      const title = resolveMediaTitle(entry.media, params.aliases);
      if (watchedLinkedIds.has(entry.anilist_id) || watchedSeriesNorms.has(normalizeSearchText(title))) {
        continue;
      }

      const { info, units, isCompletion } = picked;
      usesCompletedAtFallback = true;
      totalEvents++;
      if (isCompletion) totalCompletedWorks++;
      const bucket = ensureMonth(info.date);
      bucket.events++;
      if (info.hasExactDay) {
        const dKey = dateKey(info.date);
        activeDaysSet.add(dKey);
        weekdayCounts[info.date.getDay()]++;
        bucket.days.add(dKey);
      }

      const epMins = units * (entry.media.duration && entry.media.duration > 0 ? entry.media.duration : 24);
      aniListAnimeEpisodes += units;
      aniListAnimeMinutes += epMins;

      const aSlot = aniAnimeAccum.get(entry.anilist_id) || {
        media: entry.media,
        episodesWatched: 0,
        watchMinutes: 0,
      };
      aSlot.episodesWatched += units;
      aSlot.watchMinutes += epMins;
      aniAnimeAccum.set(entry.anilist_id, aSlot);

      aniAnimeMonthEvents.push({
        mediaId: entry.anilist_id,
        title,
        date: info.date,
        episodes: units,
        watchMinutes: epMins,
      });
    }
  }

  // Merge AniList anime episodes into monthly buckets:
  // - In 'all': keep when Crunchyroll/Jellyfin didn't cover episodes (backward-compatible)
  // - In 'anime': also include non-duplicate AniList anime events alongside watchEvents
  let extraAniEpisodes = 0;
  let extraAniMinutes = 0;
  if (includeAnime && aniListAnimeEpisodes > 0) {
    if (crunchyEpisodes === 0) {
      for (const ev of aniAnimeMonthEvents) {
        const bucket = ensureMonth(ev.date);
        bucket.episodes += ev.episodes;
        bucket.watchMinutes += ev.watchMinutes;
        const aKey = `anilist-${ev.mediaId}`;
        const monthAnime = bucket.animeEpisodes.get(aKey) || { title: ev.title, episodes: 0 };
        monthAnime.episodes += ev.episodes;
        bucket.animeEpisodes.set(aKey, monthAnime);
      }
      if (aniListAnimeEpisodes > 0) {
        watchProviderAccum.set('AniList', {
          episodes: aniListAnimeEpisodes,
          minutes: aniListAnimeMinutes,
        });
      }
    } else if (mediaScope === 'anime') {
      for (const ev of aniAnimeMonthEvents) {
        if (watchedLinkedIds.has(ev.mediaId)) continue;
        if (watchedSeriesNorms.has(normalizeSearchText(ev.title))) continue;
        const bucket = ensureMonth(ev.date);
        bucket.episodes += ev.episodes;
        bucket.watchMinutes += ev.watchMinutes;
        extraAniEpisodes += ev.episodes;
        extraAniMinutes += ev.watchMinutes;
        const aKey = `anilist-${ev.mediaId}`;
        const monthAnime = bucket.animeEpisodes.get(aKey) || { title: ev.title, episodes: 0 };
        monthAnime.episodes += ev.episodes;
        bucket.animeEpisodes.set(aKey, monthAnime);
      }
      if (extraAniEpisodes > 0) {
        watchProviderAccum.set('AniList', {
          episodes: extraAniEpisodes,
          minutes: extraAniMinutes,
        });
      }
    }
  }

  // When viewing the entire history ('all'), reconcile cumulative chapter progress from the user's library
  // so older reads beyond AniList's activity feed depth (e.g. Tower of God, Nano Machine) rank accurately.
  if (params.year === 'all' && includeManga) {
    for (const entry of params.mangaEntries) {
      const entryProgress = Math.max(0, Number(entry.progress) || 0);
      if (entryProgress <= 0) continue;
      const existing = mangaAccum.get(entry.anilist_id);
      const mergedMedia = mergeRichMedia(entry.media, existing?.media)!;
      const minPerChap = minutesPerChapterForOrigin(mergedMedia.countryOfOrigin, pace);

      if (!existing) {
        const mins = entryProgress * minPerChap;
        mangaAccum.set(entry.anilist_id, {
          media: mergedMedia,
          chaptersRead: entryProgress,
          estimatedMinutes: mins,
        });
        totalChaptersRead += entryProgress;
        estimatedReadingMinutes += mins;
      } else if (entryProgress > existing.chaptersRead) {
        const extra = entryProgress - existing.chaptersRead;
        const extraMins = extra * minPerChap;
        existing.media = mergedMedia;
        existing.chaptersRead = entryProgress;
        existing.estimatedMinutes += extraMins;
        totalChaptersRead += extra;
        estimatedReadingMinutes += extraMins;
      }
    }

    const completedInLib = params.mangaEntries.filter((e) => e.status === 'COMPLETED').length;
    if (completedInLib > totalCompletedWorks) {
      totalCompletedWorks = completedInLib;
    }
  }

  // In 'anime' scope + 'all' years, reconcile cumulative AniList anime progress without duplicating watchEvents
  if (params.year === 'all' && mediaScope === 'anime') {
    let libExtraEps = 0;
    let libExtraMins = 0;
    for (const entry of params.animeEntries) {
      const entryProgress = Math.max(0, Number(entry.progress) || 0);
      if (entryProgress <= 0) continue;
      const title = resolveMediaTitle(entry.media, params.aliases);
      if (watchedLinkedIds.has(entry.anilist_id) || watchedSeriesNorms.has(normalizeSearchText(title))) {
        continue;
      }
      const existing = aniAnimeAccum.get(entry.anilist_id);
      const mergedMedia = mergeRichMedia(entry.media, existing?.media)!;
      const dur = mergedMedia.duration && mergedMedia.duration > 0 ? mergedMedia.duration : 24;
      if (!existing) {
        const mins = entryProgress * dur;
        aniAnimeAccum.set(entry.anilist_id, {
          media: mergedMedia,
          episodesWatched: entryProgress,
          watchMinutes: mins,
        });
        libExtraEps += entryProgress;
        libExtraMins += mins;
      } else if (entryProgress > existing.episodesWatched) {
        const extra = entryProgress - existing.episodesWatched;
        const extraMins = extra * dur;
        existing.media = mergedMedia;
        existing.episodesWatched = entryProgress;
        existing.watchMinutes += extraMins;
        libExtraEps += extra;
        libExtraMins += extraMins;
      }
    }
    if (libExtraEps > 0 && crunchyEpisodes > 0) {
      extraAniEpisodes += libExtraEps;
      extraAniMinutes += libExtraMins;
      const cur = watchProviderAccum.get('AniList') || { episodes: 0, minutes: 0 };
      watchProviderAccum.set('AniList', {
        episodes: cur.episodes + libExtraEps,
        minutes: cur.minutes + libExtraMins,
      });
    } else if (libExtraEps > 0 && crunchyEpisodes === 0) {
      aniListAnimeEpisodes += libExtraEps;
      aniListAnimeMinutes += libExtraMins;
      watchProviderAccum.set('AniList', {
        episodes: aniListAnimeEpisodes,
        minutes: aniListAnimeMinutes,
      });
    }
    const completedAnimeInLib = params.animeEntries.filter((e) => e.status === 'COMPLETED').length;
    if (completedAnimeInLib > totalCompletedWorks) {
      totalCompletedWorks = completedAnimeInLib;
    }
  }

  // Build sorted months
  const months: WrappedMonthBucket[] = [...monthMap.values()]
    .sort((a, b) => a.key.localeCompare(b.key))
    .map((b) => {
      let topWorkTitle: string | null = null;
      let topWorkChapters = 0;
      for (const item of b.mangaChapters.values()) {
        if (item.chapters > topWorkChapters) {
          topWorkChapters = item.chapters;
          topWorkTitle = item.title;
        }
      }
      let topAnimeTitle: string | null = null;
      let topAnimeEpisodes = 0;
      for (const item of b.animeEpisodes.values()) {
        if (item.episodes > topAnimeEpisodes) {
          topAnimeEpisodes = item.episodes;
          topAnimeTitle = item.title;
        }
      }
      return {
        monthIndex: b.monthIndex,
        key: b.key,
        shortLabel: b.shortLabel,
        fullLabel: b.fullLabel,
        chapters: b.chapters,
        episodes: b.episodes,
        readingMinutes: Math.round(b.readingMinutes),
        watchMinutes: Math.round(b.watchMinutes),
        events: b.events,
        activeDays: b.days.size,
        topWorkTitle,
        topWorkChapters,
        topAnimeTitle,
        topAnimeEpisodes,
      };
    });

  const peakMonth =
    months
      .filter((m) => m.chapters > 0 || m.episodes > 0 || m.events > 0)
      .sort((a, b) =>
        mediaScope === 'anime'
          ? b.episodes - a.episodes || b.events - a.events
          : b.chapters - a.chapters || b.episodes - a.episodes || b.events - a.events,
      )[0] ?? null;

  // Longest streak within selected period
  const sortedDays = [...activeDaysSet].sort();
  let longestStreakDays = 0;
  let streakRun = 0;
  let prevTs: number | null = null;
  for (const k of sortedDays) {
    const ts = Date.parse(`${k}T00:00:00Z`);
    if (prevTs !== null && Math.round((ts - prevTs) / 86400000) === 1) streakRun++;
    else streakRun = 1;
    if (streakRun > longestStreakDays) longestStreakDays = streakRun;
    prevTs = ts;
  }

  // Top Mangás
  const topMangas: WrappedMangaRankItem[] = includeManga
    ? [...mangaAccum.entries()]
        .map(([mediaId, item]) => {
          const lib = mangaById.get(mediaId);
          const crit = getCriticalMean(params.mangaRatings[String(mediaId)]);
          const personalScore = crit ?? (lib && lib.score > 0 ? lib.score : null);
          return {
            mediaId,
            title: resolveMediaTitle(item.media, params.aliases),
            coverUrl: resolveCoverUrl(item.media),
            origin: classifyOriginShort(item.media.countryOfOrigin, item.media.format),
            creators: resolveCreators(item.media).summary,
            chaptersRead: item.chaptersRead,
            estimatedMinutes: Math.round(item.estimatedMinutes),
            personalScore,
            status: lib?.status ?? null,
          };
        })
        .sort((a, b) => b.chaptersRead - a.chaptersRead || (b.personalScore ?? 0) - (a.personalScore ?? 0))
        .slice(0, 10)
    : [];

  // Top Animes
  const crunchyItems: WrappedAnimeRankItem[] = [...crunchySeriesAccum.values()].map((s) => ({
    key: s.seriesId,
    title: s.title,
    coverUrl: s.coverUrl,
    episodesWatched: s.episodes.size,
    watchMinutes: Math.round(s.watchMinutes),
    confirmedMinutes: Math.round(s.confirmedMinutes),
    seriesId: s.seriesId,
    anilistId: s.matchedAnilistId ?? animeMetadata[s.seriesId]?.anilistId,
  }));

  const aniOnlyItems: WrappedAnimeRankItem[] = [...aniAnimeAccum.entries()]
    .filter(([id, s]) => {
      if (crunchyItems.length === 0) return true;
      if (mediaScope !== 'anime') return false;
      const title = resolveMediaTitle(s.media, params.aliases);
      return !watchedLinkedIds.has(id) && !watchedSeriesNorms.has(normalizeSearchText(title));
    })
    .map(([id, s]) => ({
      key: `anilist-${id}`,
      title: resolveMediaTitle(s.media, params.aliases),
      coverUrl: resolveCoverUrl(s.media),
      episodesWatched: s.episodesWatched,
      watchMinutes: Math.round(s.watchMinutes),
      confirmedMinutes: 0,
      anilistId: id,
    }));

  const topAnimes: WrappedAnimeRankItem[] = includeAnime
    ? [...crunchyItems, ...aniOnlyItems]
        .sort((a, b) => b.episodesWatched - a.episodesWatched || b.watchMinutes - a.watchMinutes)
        .slice(0, 10)
    : [];

  // Favorite Authors (only in manga / all)
  const authorMap = new Map<
    string,
    {
      chaptersRead: number;
      works: Set<number>;
      scores: number[];
      topWorkTitle: string;
      topWorkWeight: number;
    }
  >();

  const registerAuthorWork = (
    media: ActivityItem['media'],
    mediaId: number,
    chapters: number,
    score: number | null,
  ) => {
    const creators = resolveCreators(media);
    if (!creators.hasStaff) return;
    const title = resolveMediaTitle(media, params.aliases);
    for (const name of creators.names) {
      const slot = authorMap.get(name) || {
        chaptersRead: 0,
        works: new Set<number>(),
        scores: [],
        topWorkTitle: title,
        topWorkWeight: -1,
      };
      slot.chaptersRead += chapters;
      slot.works.add(mediaId);
      if (score !== null && score > 0) slot.scores.push(score);
      const weight = chapters > 0 ? chapters : score ?? 0;
      if (weight > slot.topWorkWeight) {
        slot.topWorkWeight = weight;
        slot.topWorkTitle = title;
      }
      authorMap.set(name, slot);
    }
  };

  if (includeManga) {
    for (const [mediaId, item] of mangaAccum.entries()) {
      const lib = mangaById.get(mediaId);
      const crit = getCriticalMean(params.mangaRatings[String(mediaId)]);
      const score = crit ?? (lib && lib.score > 0 ? lib.score : null);
      registerAuthorWork(item.media, mediaId, item.chaptersRead, score);
    }
  }

  const allAuthors: WrappedAuthorRankItem[] = [...authorMap.entries()].map(([name, s]) => ({
    name,
    chaptersRead: s.chaptersRead,
    worksCount: s.works.size,
    averageScore: s.scores.length ? computeMean(s.scores) : null,
    topWorkTitle: s.topWorkTitle,
  }));

  const topAuthors = allAuthors
    .slice()
    .sort(
      (a, b) =>
        b.chaptersRead - a.chaptersRead ||
        b.worksCount - a.worksCount ||
        (b.averageScore ?? 0) - (a.averageScore ?? 0),
    )
    .slice(0, 6);

  const highestRatedAuthor =
    allAuthors
      .filter((a) => a.averageScore !== null)
      .slice()
      .sort(
        (a, b) =>
          (b.averageScore ?? 0) - (a.averageScore ?? 0) ||
          b.worksCount - a.worksCount ||
          b.chaptersRead - a.chaptersRead,
      )[0] ?? null;

  // Genres & Origins strictly scoped to the selected period & mediaScope
  const genreMap = new Map<string, { count: number; chapters: number }>();
  const originMap = new Map<string, { chapters: number; titles: Set<number> }>();
  let genreMetric: 'chapters' | 'episodes' = mediaScope === 'anime' ? 'episodes' : 'chapters';

  if (includeManga && mangaAccum.size > 0) {
    for (const [id, v] of mangaAccum.entries()) {
      const origin = classifyOriginShort(v.media.countryOfOrigin, v.media.format);
      const oSlot = originMap.get(origin) || { chapters: 0, titles: new Set<number>() };
      oSlot.chapters += v.chaptersRead;
      oSlot.titles.add(id);
      originMap.set(origin, oSlot);

      for (const g of v.media.genres || []) {
        const gSlot = genreMap.get(g) || { count: 0, chapters: 0 };
        gSlot.count++;
        gSlot.chapters += v.chaptersRead;
        genreMap.set(g, gSlot);
      }
    }
  } else if (includeAnime && (crunchySeriesAccum.size > 0 || aniAnimeAccum.size > 0)) {
    genreMetric = 'episodes';
    if (crunchySeriesAccum.size > 0) {
      for (const s of crunchySeriesAccum.values()) {
        const linkedId = s.matchedAnilistId ?? animeMetadata[s.seriesId]?.anilistId;
        const matched =
          (linkedId ? animeById.get(linkedId) : undefined) ||
          animeTitleLookup.get(normalizeSearchText(s.title)) ||
          animeTitleLookup.get(s.title.trim().toLowerCase()) ||
          findBestAnimeEntryForSeries(s.title, params.animeEntries, params.aliases);
        const genres = matched?.media.genres || animeCoverCache[s.seriesId]?.genres || [];
        const eps = s.episodes.size;
        for (const g of genres) {
          const gSlot = genreMap.get(g) || { count: 0, chapters: 0 };
          gSlot.count++;
          gSlot.chapters += eps;
          genreMap.set(g, gSlot);
        }
      }
      if (mediaScope === 'anime') {
        for (const [id, s] of aniAnimeAccum.entries()) {
          const title = resolveMediaTitle(s.media, params.aliases);
          if (watchedLinkedIds.has(id) || watchedSeriesNorms.has(normalizeSearchText(title))) {
            continue;
          }
          for (const g of s.media.genres || []) {
            const gSlot = genreMap.get(g) || { count: 0, chapters: 0 };
            gSlot.count++;
            gSlot.chapters += s.episodesWatched;
            genreMap.set(g, gSlot);
          }
        }
      }
    } else {
      for (const s of aniAnimeAccum.values()) {
        for (const g of s.media.genres || []) {
          const gSlot = genreMap.get(g) || { count: 0, chapters: 0 };
          gSlot.count++;
          gSlot.chapters += s.episodesWatched;
          genreMap.set(g, gSlot);
        }
      }
    }
  }

  const topGenres = [...genreMap.entries()]
    .map(([name, v]) => ({ name, count: v.count, chapters: v.chapters }))
    .sort((a, b) => b.chapters - a.chapters || b.count - a.count)
    .slice(0, 6);

  const origins = [...originMap.entries()]
    .map(([label, v]) => ({ label, chapters: v.chapters, titles: v.titles.size }))
    .sort((a, b) => b.chapters - a.chapters || b.titles - a.titles);

  const animeSources = [...watchProviderAccum.entries()]
    .map(([label, v]) => ({ label, episodes: v.episodes, minutes: Math.round(v.minutes) }))
    .sort((a, b) => b.episodes - a.episodes);

  const maxWd = Math.max(...weekdayCounts);
  const peakWeekdayIdx = maxWd > 0 ? weekdayCounts.indexOf(maxWd) : -1;
  const peakWeekday =
    peakWeekdayIdx >= 0
      ? {
          index: peakWeekdayIdx,
          label: WEEKDAY_FULL_PT[peakWeekdayIdx],
          events: maxWd,
        }
      : null;

  const maxHr = Math.max(...hourCounts);
  const peakHrIdx = maxHr > 0 ? hourCounts.indexOf(maxHr) : -1;
  const periodForHour = (h: number) => {
    if (h < 6) return 'Madrugada';
    if (h < 12) return 'Manhã';
    if (h < 18) return 'Tarde';
    return 'Noite';
  };
  const peakHour =
    peakHrIdx >= 0
      ? { hour: peakHrIdx, events: maxHr, periodLabel: periodForHour(peakHrIdx) }
      : null;

  const totalAnimeEpisodesWatched = includeAnime
    ? crunchyEpisodes > 0
      ? crunchyEpisodes + extraAniEpisodes
      : aniListAnimeEpisodes
    : 0;
  const totalAnimeWatchMinutes = includeAnime
    ? Math.round(crunchyEpisodes > 0 ? crunchyMinutes + extraAniMinutes : aniListAnimeMinutes)
    : 0;
  const confirmedAnimeMinutes = includeAnime ? Math.round(crunchyConfirmedMinutes) : 0;

  const totalMangaTitlesActive = includeManga ? mangaAccum.size : 0;

  // Archetype strictly backed by real stats and scoped to Manga vs Anime
  const topOrigin = origins[0];
  const originShare =
    totalChaptersRead > 0 && topOrigin
      ? Math.round((topOrigin.chapters / totalChaptersRead) * 100)
      : 0;
  let archetype =
    mediaScope === 'anime'
      ? {
          title: 'Maratonista de Animes',
          subtitle: `${totalAnimeEpisodesWatched.toLocaleString('pt-BR')} episódios acompanhados em ${topAnimes.length} séries`,
        }
      : mediaScope === 'manga'
        ? {
            title: 'Leitor Incansável',
            subtitle: `${totalChaptersRead.toLocaleString('pt-BR')} capítulos lidos em ${totalMangaTitlesActive} obras`,
          }
        : {
            title: 'Explorador do Catálogo',
            subtitle: `${totalChaptersRead.toLocaleString('pt-BR')} capítulos e ${totalAnimeEpisodesWatched.toLocaleString('pt-BR')} episódios acompanhados`,
          };

  if (includeManga && topOrigin?.label === 'Manhwa / Webtoon' && originShare >= 50) {
    archetype = {
      title: 'Maratonista de Webtoons',
      subtitle: `${originShare}% dos capítulos lidos no período vieram de Manhwas/Webtoons`,
    };
  } else if (peakHour && (peakHour.hour >= 22 || peakHour.hour < 4)) {
    archetype = {
      title: 'Coruja da Madrugada',
      subtitle: `Horário favorito às ${String(peakHour.hour).padStart(2, '0')}h (${peakHour.events} registros)`,
    };
  } else if (longestStreakDays >= 7) {
    archetype = {
      title: mediaScope === 'anime' ? 'Maratonista Inquebrável' : 'Ritmo Inquebrável',
      subtitle: `Sequência máxima de ${longestStreakDays} dias seguidos ativos`,
    };
  } else if (topGenres[0]) {
    const unitWord = genreMetric === 'episodes' ? 'episódios' : 'capítulos';
    archetype = {
      title: `Especialista em ${translateGenre(topGenres[0].name)}`,
      subtitle: `${topGenres[0].chapters.toLocaleString('pt-BR')} ${unitWord} no seu gênero #1`,
    };
  }

  return {
    mediaScope,
    year: params.year,
    availableYears,
    earliestActivityYear,
    usesCompletedAtFallback,
    pace,
    totalChaptersRead,
    totalMangaTitlesActive,
    totalCompletedWorks,
    estimatedReadingMinutes: Math.round(estimatedReadingMinutes),
    totalAnimeEpisodesWatched,
    totalAnimeWatchMinutes,
    confirmedAnimeMinutes,
    activeDaysCount: activeDaysSet.size,
    longestStreakDays,
    totalEvents,
    months,
    peakMonth,
    topMangas,
    topAnimes,
    topAuthors,
    highestRatedAuthor,
    topGenres,
    genreMetric,
    origins,
    animeSources,
    peakWeekday,
    peakHour,
    archetype,
  };
}

