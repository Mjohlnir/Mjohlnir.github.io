import { resolveMediaTitle } from '@/src/lib/mediaHelpers';
import { normalizeSearchText } from '@/src/lib/progress';
import type { ChapterReference, LibraryEntry } from '@/src/types/atlas';

const MANGABAKA_BASE = 'https://api.mangabaka.org/v1';

interface RawMangaBakaSeries {
  id?: number;
  type?: string | null;
  state?: string | null;
  status?: string | null;
  title?: string | null;
  native_title?: string | null;
  romanized_title?: string | null;
  secondary_titles?: Record<string, Array<{ title?: string | null }>> | null;
  total_chapters?: string | number | null;
  canonical_url?: string | null;
  source?: {
    anilist?: { id?: number | null } | null;
  } | null;
}

export function mapMangaBakaStatus(
  rawStatus?: string | null,
): 'RELEASING' | 'FINISHED' | 'HIATUS' | 'CANCELLED' | 'NOT_YET_RELEASED' | null {
  const norm = String(rawStatus || '')
    .trim()
    .toLowerCase();
  if (!norm) return null;
  if (norm === 'releasing' || norm === 'ongoing') return 'RELEASING';
  if (norm === 'completed' || norm === 'finished') return 'FINISHED';
  if (norm === 'hiatus') return 'HIATUS';
  if (norm === 'cancelled' || norm === 'discontinued') return 'CANCELLED';
  if (norm === 'upcoming' || norm === 'not_yet_released') return 'NOT_YET_RELEASED';
  return null;
}

export function parsePublishedChapterNumber(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw > 0 && raw < 100000 ? raw : null;
  }
  const text = String(raw).trim();
  if (!text) return null;
  const match = text.match(/(\d+(?:\.\d+)?)/);
  if (!match) return null;
  const num = Number(match[1]);
  return Number.isFinite(num) && num > 0 && num < 100000 ? num : null;
}

function collectMangaBakaTitles(s: RawMangaBakaSeries): string[] {
  const out: string[] = [];
  if (s.title) out.push(s.title);
  if (s.native_title) out.push(s.native_title);
  if (s.romanized_title) out.push(s.romanized_title);
  if (s.secondary_titles && typeof s.secondary_titles === 'object') {
    for (const items of Object.values(s.secondary_titles)) {
      if (!Array.isArray(items)) continue;
      for (const item of items) {
        if (item?.title) out.push(item.title);
      }
    }
  }
  return out;
}

export function pickBestMangaBakaSeries(
  seriesList: unknown[],
  anilistId: number,
  candidateTitles: string[] = [],
): RawMangaBakaSeries | null {
  const candidates = (seriesList || []).filter(
    (x): x is RawMangaBakaSeries =>
      Boolean(x) &&
      typeof x === 'object' &&
      (x as RawMangaBakaSeries).type !== 'novel' &&
      (x as RawMangaBakaSeries).state !== 'merged',
  );
  if (!candidates.length) return null;

  const exactById = candidates.find((s) => s.source?.anilist?.id === anilistId);
  if (exactById) return exactById;

  const normalizedWanted = candidateTitles.map(normalizeSearchText).filter(Boolean);
  if (normalizedWanted.length) {
    const titleMatched = candidates.find((s) =>
      collectMangaBakaTitles(s)
        .map(normalizeSearchText)
        .some((t) => normalizedWanted.includes(t)),
    );
    if (titleMatched) return titleMatched;
  }

  return null;
}

export function buildChapterReferenceFromMangaBaka(
  series: RawMangaBakaSeries,
  checkedAt = new Date().toISOString(),
): ChapterReference {
  const totalChapters = parsePublishedChapterNumber(series.total_chapters);
  const pubStatus = mapMangaBakaStatus(series.status);
  return {
    chapter: totalChapters,
    original_chapters: totalChapters,
    translated_chapters: null,
    original_source: totalChapters ? 'MangaBaka' : null,
    translation_source: null,
    translation_url: series.canonical_url ?? null,
    publication_status: pubStatus,
    source: totalChapters ? 'MangaBaka' : 'Publicação original não confirmada',
    confidence: totalChapters ? 'Referência da publicação original' : 'Publicação original não confirmada',
    checkedAt,
    errors: [],
  };
}

export function mergeChapterReferences(
  prev: Record<string, ChapterReference>,
  incoming: Record<string, ChapterReference>,
): Record<string, ChapterReference> {
  const next: Record<string, ChapterReference> = { ...prev };
  for (const [id, inc] of Object.entries(incoming || {})) {
    if (!inc) continue;
    const cur = next[id];
    if (!cur) {
      next[id] = inc;
      continue;
    }

    const pickHigher = (a?: number | null, b?: number | null): number | null => {
      const na = typeof a === 'number' && Number.isFinite(a) && a > 0 ? a : null;
      const nb = typeof b === 'number' && Number.isFinite(b) && b > 0 ? b : null;
      if (na !== null && nb !== null) return Math.max(na, nb);
      return nb ?? na ?? null;
    };

    const orig = pickHigher(cur.original_chapters, inc.original_chapters);
    const trans = pickHigher(cur.translated_chapters, inc.translated_chapters);
    const chap = pickHigher(cur.chapter, inc.chapter) ?? orig;

    next[id] = {
      ...cur,
      ...inc,
      chapter: chap,
      original_chapters: orig,
      translated_chapters: trans,
      original_source:
        inc.original_chapters && (!cur.original_chapters || inc.original_chapters >= cur.original_chapters)
          ? inc.original_source || cur.original_source
          : cur.original_source || inc.original_source,
      translation_source:
        inc.translated_chapters && (!cur.translated_chapters || inc.translated_chapters >= cur.translated_chapters)
          ? inc.translation_source || cur.translation_source
          : cur.translation_source || inc.translation_source,
      publication_status: inc.publication_status ?? cur.publication_status ?? null,
      checkedAt: inc.checkedAt || cur.checkedAt || null,
      source: orig
        ? (inc.original_chapters && (!cur.original_chapters || inc.original_chapters >= cur.original_chapters)
            ? inc.source || inc.original_source
            : cur.source || cur.original_source) || 'Fonte original'
        : inc.source || cur.source,
    };
  }
  return next;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function fetchMangaBakaReferenceForEntry(
  entry: LibraryEntry,
  aliases: Record<string, string> = {},
): Promise<ChapterReference | null> {
  const id = entry.media?.id || entry.anilist_id;
  if (!id) return null;

  const candidateTitles = [
    resolveMediaTitle(entry.media, aliases),
    entry.media?.title?.english,
    entry.media?.title?.romaji,
    entry.media?.title?.native,
    ...(entry.media?.synonyms || []),
  ].filter((t): t is string => Boolean(t && t.trim()));

  try {
    const res = await fetch(`${MANGABAKA_BASE}/source/anilist/${id}`, {
      signal: AbortSignal.timeout(7000),
    });
    if (res.ok) {
      const json = await res.json();
      const picked = pickBestMangaBakaSeries(json?.data?.series || [], id, candidateTitles);
      if (picked) {
        return buildChapterReferenceFromMangaBaka(picked);
      }
    } else if (res.status === 429) {
      return null;
    }
  } catch {
    // try title fallback below
  }

  const primaryTitle = candidateTitles[0];
  if (!primaryTitle) return null;

  try {
    const res = await fetch(
      `${MANGABAKA_BASE}/series/search?q=${encodeURIComponent(primaryTitle)}&type_not=novel`,
      { signal: AbortSignal.timeout(7000) },
    );
    if (!res.ok) return null;
    const json = await res.json();
    const picked = pickBestMangaBakaSeries(json?.data || [], id, candidateTitles);
    if (picked) {
      return buildChapterReferenceFromMangaBaka(picked);
    }
  } catch {
    return null;
  }

  return null;
}

export function selectEntriesNeedingChapterLookup(
  entries: LibraryEntry[],
  sources: Record<string, ChapterReference>,
  chapterRefs: Record<string, number>,
  options: { forceRefresh?: boolean; maxItems?: number } = {},
): LibraryEntry[] {
  const now = Date.now();
  const force = options.forceRefresh === true;

  const priorityScore = (e: LibraryEntry): number => {
    if (e.status === 'CURRENT' || e.status === 'REPEATING') return 0;
    if (e.status === 'PAUSED') return 1;
    if (e.status === 'PLANNING') return 2;
    return 3;
  };

  const candidates = entries.filter((e) => {
    const id = String(e.media?.id || e.anilist_id);
    const src = sources[id];
    const manual = chapterRefs[id];
    const aniStatus = e.media?.status;
    const isFinishedOnAniList = aniStatus === 'FINISHED' && Boolean(e.media?.chapters);

    if (isFinishedOnAniList && !force) return false;

    const hasConfirmedTotal = Boolean(
      src?.original_chapters || src?.chapter || src?.translated_chapters || manual || isFinishedOnAniList,
    );
    const belowProgress =
      typeof e.progress === 'number' &&
      e.progress > 0 &&
      (src?.original_chapters ?? src?.chapter ?? 0) < e.progress &&
      !manual;
    const missingPubStatus = aniStatus === 'RELEASING' && !src?.publication_status;

    const checkedTs = src?.checkedAt ? Date.parse(src.checkedAt) : NaN;
    const ageHours = Number.isFinite(checkedTs) ? (now - checkedTs) / 3600000 : Infinity;
    const ttlHours = e.status === 'CURRENT' || e.status === 'REPEATING' ? 24 : 168;

    if (force) {
      return aniStatus !== 'FINISHED' || !hasConfirmedTotal || belowProgress;
    }

    return !hasConfirmedTotal || belowProgress || missingPubStatus || (aniStatus === 'RELEASING' && ageHours > ttlHours);
  });

  candidates.sort(
    (a, b) => priorityScore(a) - priorityScore(b) || (b.updatedAt || 0) - (a.updatedAt || 0),
  );

  return typeof options.maxItems === 'number' ? candidates.slice(0, options.maxItems) : candidates;
}

export async function enrichMissingMangaChapters(
  entries: LibraryEntry[],
  sources: Record<string, ChapterReference>,
  chapterRefs: Record<string, number>,
  aliases: Record<string, string>,
  onBatchUpdate: (patch: Record<string, ChapterReference>) => void,
  options: { forceRefresh?: boolean; maxItems?: number; signal?: AbortSignal } = {},
): Promise<{ checked: number; updated: number }> {
  const queue = selectEntriesNeedingChapterLookup(entries, sources, chapterRefs, {
    forceRefresh: options.forceRefresh,
    maxItems: options.maxItems ?? 45,
  });
  if (!queue.length) return { checked: 0, updated: 0 };

  let checked = 0;
  let updated = 0;
  let pendingPatch: Record<string, ChapterReference> = {};

  for (const entry of queue) {
    if (options.signal?.aborted) break;
    const id = String(entry.media?.id || entry.anilist_id);
    const ref = await fetchMangaBakaReferenceForEntry(entry, aliases);
    checked++;
    if (ref) {
      pendingPatch[id] = ref;
      updated++;
    }
    if (Object.keys(pendingPatch).length >= 5) {
      onBatchUpdate(pendingPatch);
      pendingPatch = {};
    }
    await sleep(180);
  }

  if (Object.keys(pendingPatch).length > 0) {
    onBatchUpdate(pendingPatch);
  }

  return { checked, updated };
}
