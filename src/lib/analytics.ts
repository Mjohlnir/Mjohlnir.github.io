import {
  computeMean,
  fuzzyToDate,
  getCriticalMean,
  resolveCoverUrl,
  resolveCreators,
  resolveMediaTitle,
} from '@/src/lib/mediaHelpers';
import { computeAnimeWatchProgress, computeMangaProgress, publishedAnimeCount } from '@/src/lib/progress';
import type {
  ActivityItem,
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
        title: `${title}: episódios acima do publicado`,
        detail: `${entry.progress} assistidos contra ${pub} episódios publicados confirmados.`,
        mediaType: 'ANIME',
        anilistId: m.id,
      });
    }
  }

  for (const group of params.animeGroups) {
    const meta = params.animeMetadata[group.id];
    const missingMeta = group.rows.filter((r) => !r.metadata).length;
    if (missingMeta > 0) {
      issues.push({
        id: `cr-meta-${group.id}`,
        severity: 'info',
        category: 'crunchyroll',
        title: `${group.title}: ${missingMeta} reproduções sem temporada/episódio`,
        detail: 'Eventos Crunchyroll sem metadados completos não entram como episódio numerado.',
        seriesId: group.id,
      });
    }
    if (!meta?.anilistId) {
      issues.push({
        id: `cr-link-${group.id}`,
        severity: 'info',
        category: 'crunchyroll',
        title: `${group.title}: sem vínculo manual com AniList`,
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
