import type {
  AniListMedia,
  AnimeSeriesMetadata,
  ChapterReference,
  LibraryEntry,
  ProgressModel,
  TrackingHealth,
  WatchEvent,
} from '@/src/types/atlas';

const ptFormatter = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 });
export const collator = new Intl.Collator('pt-BR', { sensitivity: 'base', numeric: true });

export function formatNum(value: number): string {
  return ptFormatter.format(value);
}

export function normalizeSearchText(value: unknown): string {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase('pt-BR')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenizeSearchWords(text: string): string[] {
  return text
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

export function matchesSearch(query: unknown, candidates: unknown[]): boolean {
  const needle = normalizeSearchText(query);
  if (!needle) return true;
  const tokens = tokenizeSearchWords(needle);
  if (!tokens.length) return true;

  const normalizedCandidates = candidates.map(normalizeSearchText).filter(Boolean);
  if (!normalizedCandidates.length) return false;

  const wordSet = new Set<string>();
  const joinedHaystackParts: string[] = [];
  for (const c of normalizedCandidates) {
    const words = tokenizeSearchWords(c);
    if (!words.length) continue;
    for (const w of words) wordSet.add(w);
    joinedHaystackParts.push(words.join(' '));
  }
  const normalizedHaystack = joinedHaystackParts.join(' | ');
  const phraseQuery = tokens.join(' ');
  if (phraseQuery.length >= 2 && normalizedHaystack.includes(phraseQuery)) {
    return true;
  }

  return tokens.every((token) => {
    if (token.length <= 3) {
      return wordSet.has(token);
    }
    return normalizedHaystack.includes(token);
  });
}

function toFiniteNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function toPositiveNumber(value: unknown): number | null {
  const n = toFiniteNumber(value);
  return n !== null && n > 0 ? n : null;
}

export function isStaleChapterReference(
  source?: Partial<ChapterReference> | null,
  mediaStatus?: string | null,
  nowMs = Date.now(),
): boolean {
  if (mediaStatus !== 'RELEASING') return false;
  if (!source?.checkedAt) return true;
  const ts = Date.parse(source.checkedAt);
  if (!Number.isFinite(ts)) return true;
  const ageDays = (nowMs - ts) / 86400000;
  return ageDays > 14;
}

export function computeProgress(
  current: unknown,
  total: unknown,
  complete = false,
): ProgressModel {
  const n = toFiniteNumber(current);
  const denominator = toPositiveNumber(total);
  const amount = n === null ? null : Math.max(0, n);
  const caughtUp =
    !complete && denominator !== null && amount !== null && amount >= denominator;
  const percent = complete
    ? 100
    : amount === null || denominator === null
      ? null
      : Math.min(100, 100 * (amount / denominator));

  return {
    amount,
    total: denominator,
    complete,
    caughtUp,
    percent,
  };
}

export function publishedAnimeCount(media?: Partial<AniListMedia> | null): number | null {
  if (!media) return null;
  if (media.status === 'FINISHED') return toPositiveNumber(media.episodes);
  if (media.status !== 'RELEASING') return null;
  const next = toPositiveNumber(media.nextAiringEpisode?.episode);
  return next !== null && next > 1 ? next - 1 : null;
}

export function computeMangaProgress(
  entry: Partial<LibraryEntry>,
  manualTotal?: number | null,
  source?: Partial<ChapterReference> | null,
  nowMs = Date.now(),
): ProgressModel {
  const media = entry.media ?? ({} as AniListMedia);
  const original = toPositiveNumber(source?.original_chapters);
  const translated = toPositiveNumber(source?.translated_chapters);
  const manual = toPositiveNumber(manualTotal);
  const finishedChapters = media.status === 'FINISHED' ? toPositiveNumber(media.chapters) : null;

  const candidates: Array<[number | null, string]> = [
    [finishedChapters, 'Total da obra · AniList'],
    [original, source?.original_source ? `Original · ${source.original_source}` : 'Capítulos publicados · original'],
    [manual, 'Capítulos publicados · referência pessoal'],
    [
      toPositiveNumber(source?.chapter),
      source?.source ? `Referência publicada · ${source.source}` : 'Referência publicada',
    ],
    [
      translated,
      source?.translation_source
        ? `Tradução · ${source.translation_source}`
        : 'Capítulos publicados · tradução',
    ],
  ];

  const read = toFiniteNumber(entry.progress);
  const complete = entry.status === 'COMPLETED';
  const effectivePubStatus =
    media.status === 'FINISHED' || media.status === 'CANCELLED'
      ? media.status
      : source?.publication_status || media.status || null;
  const isPublishedClosed = effectivePubStatus === 'FINISHED';
  const known = candidates.filter((pair): pair is [number, string] => pair[0] !== null);
  const selected = known.find(
    ([count]) => complete || read === null || count >= read,
  );
  const closedRef =
    !selected && isPublishedClosed && finishedChapters !== null
      ? ([finishedChapters, 'Total da obra · AniList'] as [number, string])
      : undefined;
  const manualRefBelow =
    !selected && !closedRef && manual !== null
      ? ([manual, 'Capítulos publicados · referência pessoal'] as [number, string])
      : undefined;
  const outdatedAuto = !selected && !closedRef && !manualRefBelow ? known[0] : undefined;
  const fallbackRef = closedRef ?? manualRefBelow ?? outdatedAuto;
  const note = fallbackRef
    ? `${fallbackRef[1]}: ${formatNum(fallbackRef[0])} · abaixo do progresso registrado`
    : null;

  const effectiveTotal = complete
    ? selected?.[0] ?? (read !== null && read > 0 ? read : known[0]?.[0] ?? null)
    : selected?.[0] ?? null;

  const base = computeProgress(entry.progress, effectiveTotal, complete);
  const staleReference = isStaleChapterReference(source, effectivePubStatus, nowMs);

  const pendingOriginal =
    original !== null && read !== null ? Math.max(0, original - read) : null;
  const pendingTranslated =
    translated !== null && read !== null ? Math.max(0, translated - read) : null;

  let health: TrackingHealth = 'unconfirmed';
  if (complete) {
    health = 'completed';
  } else if (closedRef || manualRefBelow || (base.total !== null && read !== null && read > base.total)) {
    health = 'inconsistent';
  } else if (effectivePubStatus === 'HIATUS') {
    health = 'hiatus';
  } else if (base.total === null) {
    health = 'unconfirmed';
  } else if (staleReference && base.caughtUp) {
    health = 'stale';
  } else if (base.caughtUp) {
    health = 'caught_up';
  } else {
    health = 'pending';
  }

  return {
    ...base,
    reference: selected?.[1] ?? null,
    note,
    originalChapters: original ?? finishedChapters,
    translatedChapters: translated,
    pendingOriginal,
    pendingTranslated,
    staleReference,
    health,
  };
}

export function countUniqueCompletedEpisodes(rows: WatchEvent[]): {
  count: number;
  unidentified: boolean;
} {
  const episodes = new Set<string>();
  let unidentified = false;

  for (const row of rows) {
    if (row.completed !== true) continue;
    const season = toFiniteNumber(row.season);
    const episode = toFiniteNumber(row.episode);
    const id = row.episode_id ?? row.id;

    if (season !== null && season >= 0 && episode !== null && episode >= 0) {
      episodes.add(`number:${season}:${episode}`);
    } else if (id !== null && id !== undefined && id !== '') {
      episodes.add(`id:${String(id)}`);
    } else {
      unidentified = true;
    }
  }

  return { count: episodes.size, unidentified };
}

export function computeAnimeWatchProgress(
  rows: WatchEvent[],
  metadata?: AnimeSeriesMetadata | null,
): ProgressModel {
  const { count, unidentified } = countUniqueCompletedEpisodes(rows);
  const seasons = new Set(rows.map((row) => toFiniteNumber(row.season)));

  const reported = [
    ...new Set(
      rows
        .map((row) => toPositiveNumber(row.series_total_episodes))
        .filter((value): value is number => value !== null),
    ),
  ];

  const hasScope =
    metadata?.confirmed === true &&
    seasons.size === 1 &&
    metadata.season !== undefined &&
    seasons.has(metadata.season);

  const wholeSeriesConfirmedTotal =
    metadata?.confirmed === true && metadata.season === undefined
      ? toPositiveNumber(metadata.episodes)
      : null;
  const seriesWideEpisodes = toPositiveNumber(metadata?.seriesEpisodes);

  const total =
    reported.length === 1
      ? reported[0]
      : hasScope
        ? toPositiveNumber(metadata?.episodes)
        : wholeSeriesConfirmedTotal ?? seriesWideEpisodes;

  const complete = metadata?.userStatus === 'COMPLETED';
  const base = computeProgress(count, unidentified ? null : total, complete);

  let health: TrackingHealth = 'unconfirmed';
  if (complete) health = 'completed';
  else if (base.total === null) health = 'unconfirmed';
  else if (base.caughtUp) health = 'caught_up';
  else health = 'pending';

  const sourceName = metadata?.sourceLabel?.trim() || 'AniList';

  return {
    ...base,
    unidentified,
    health,
    reference: hasScope
      ? `Temporada ${metadata?.season} · ${sourceName}`
      : wholeSeriesConfirmedTotal || seriesWideEpisodes
        ? `Série completa · ${sourceName}`
        : total
          ? 'Episódios exibidos na série'
          : null,
  };
}
