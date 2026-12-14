import { resolveMediaTitle } from '@/src/lib/mediaHelpers';
import { normalizeSearchText } from '@/src/lib/progress';
import type { ChapterReference, LibraryEntry } from '@/src/types/atlas';

const MANGABAKA_BASE = 'https://api.mangabaka.org/v1';
const KITSU_BASE = 'https://kitsu.io/api/edge';
const SHIKIMORI_BASE = 'https://shikimori.one/api';

export interface RawMangaBakaSeries {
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
  if (norm === 'releasing' || norm === 'ongoing' || norm === 'current') return 'RELEASING';
  if (norm === 'completed' || norm === 'finished' || norm === 'released') return 'FINISHED';
  if (norm === 'hiatus' || norm === 'paused') return 'HIATUS';
  if (norm === 'cancelled' || norm === 'discontinued') return 'CANCELLED';
  if (norm === 'upcoming' || norm === 'not_yet_released' || norm === 'tba' || norm === 'anons') {
    return 'NOT_YET_RELEASED';
  }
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
  options: { allowNovel?: boolean } = {},
): RawMangaBakaSeries | null {
  const candidates = (seriesList || []).filter((x): x is RawMangaBakaSeries => {
    if (!x || typeof x !== 'object') return false;
    const item = x as RawMangaBakaSeries;
    if (item.state === 'merged') return false;
    if (!options.allowNovel && item.type === 'novel') return false;
    return true;
  });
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
    confidence: totalChapters
      ? 'Referência da publicação original'
      : 'Publicação original não confirmada',
    checkedAt,
    mangabaka_id: typeof series.id === 'number' && series.id > 0 ? series.id : null,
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
        inc.original_chapters &&
        (!cur.original_chapters || inc.original_chapters >= cur.original_chapters)
          ? inc.original_source || cur.original_source
          : cur.original_source || inc.original_source,
      translation_source:
        inc.translated_chapters &&
        (!cur.translated_chapters || inc.translated_chapters >= cur.translated_chapters)
          ? inc.translation_source || cur.translation_source
          : cur.translation_source || inc.translation_source,
      publication_status: inc.publication_status ?? cur.publication_status ?? null,
      checkedAt: inc.checkedAt || cur.checkedAt || null,
      mangabaka_id: inc.mangabaka_id ?? cur.mangabaka_id ?? null,
      source: orig
        ? (inc.original_chapters &&
          (!cur.original_chapters || inc.original_chapters >= cur.original_chapters)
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

function withTimeoutSignal(ms: number, outerSignal?: AbortSignal): AbortSignal {
  const timeoutSignal =
    typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
      ? AbortSignal.timeout(ms)
      : undefined;
  if (
    outerSignal &&
    timeoutSignal &&
    typeof AbortSignal !== 'undefined' &&
    typeof AbortSignal.any === 'function'
  ) {
    return AbortSignal.any([outerSignal, timeoutSignal]);
  }
  return outerSignal ?? timeoutSignal ?? new AbortController().signal;
}

async function fetchJsonWithBackoff(
  url: string,
  options: { signal?: AbortSignal; timeoutMs?: number; retries?: number; headers?: Record<string, string> } = {},
): Promise<{ status: number; json: unknown | null }> {
  const maxRetries = options.retries ?? 2;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (options.signal?.aborted) return { status: 0, json: null };
    try {
      const res = await fetch(url, {
        headers: options.headers,
        signal: withTimeoutSignal(options.timeoutMs ?? 8000, options.signal),
      });
      if (res.status === 429 && attempt < maxRetries) {
        const retryHeader = Number(res.headers.get('retry-after'));
        const waitMs =
          Number.isFinite(retryHeader) && retryHeader > 0
            ? Math.min(8000, retryHeader * 1000)
            : 1400 * (attempt + 1);
        await sleep(waitMs);
        continue;
      }
      if (!res.ok) {
        return { status: res.status, json: null };
      }
      const json = await res.json().catch(() => null);
      return { status: res.status, json };
    } catch {
      if (attempt < maxRetries && !options.signal?.aborted) {
        await sleep(500 * (attempt + 1));
        continue;
      }
      return { status: 0, json: null };
    }
  }
  return { status: 0, json: null };
}

function buildCandidateTitles(entry: LibraryEntry, aliases: Record<string, string>): string[] {
  const raw = [
    entry.media?.title?.english,
    entry.media?.title?.romaji,
    resolveMediaTitle(entry.media, aliases),
    entry.media?.title?.native,
    ...(entry.media?.synonyms || []),
  ];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const clean = typeof item === 'string' ? item.trim() : '';
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

export async function fetchMangaBakaBatchByIds(
  seriesIds: number[],
  signal?: AbortSignal,
): Promise<Map<number, RawMangaBakaSeries>> {
  const out = new Map<number, RawMangaBakaSeries>();
  const uniqueIds = [...new Set(seriesIds.filter((n) => Number.isSafeInteger(n) && n > 0))];
  for (let i = 0; i < uniqueIds.length; i += 50) {
    if (signal?.aborted) break;
    const slice = uniqueIds.slice(i, i + 50);
    const qs = slice.map((id) => `id=${id}`).join('&');
    const res = await fetchJsonWithBackoff(`${MANGABAKA_BASE}/series/batch?${qs}`, {
      signal,
      timeoutMs: 10000,
      retries: 2,
    });
    const list = (res.json as { data?: RawMangaBakaSeries[] } | null)?.data;
    if (Array.isArray(list)) {
      for (const s of list) {
        if (s?.id && s.state !== 'merged') {
          out.set(s.id, s);
        }
      }
    }
  }
  return out;
}

async function fetchKitsuFallbackReference(
  candidateTitles: string[],
  allowNovel: boolean,
): Promise<ChapterReference | null> {
  for (const q of candidateTitles.slice(0, 2)) {
    const res = await fetchJsonWithBackoff(
      `${KITSU_BASE}/manga?filter[text]=${encodeURIComponent(q)}&page[limit]=4`,
      { timeoutMs: 7000, retries: 1 },
    );
    const items = (
      res.json as {
        data?: Array<{
          id?: string;
          attributes?: {
            canonicalTitle?: string | null;
            titles?: Record<string, string> | null;
            chapterCount?: number | null;
            status?: string | null;
            subtype?: string | null;
          };
        }>;
      } | null
    )?.data;
    if (!Array.isArray(items) || !items.length) continue;

    const wanted = new Set(candidateTitles.map(normalizeSearchText).filter(Boolean));
    const filtered = items.filter((d) => allowNovel || d.attributes?.subtype !== 'novel');
    const matched = filtered.find((d) => {
      const titles = [
        d.attributes?.canonicalTitle,
        ...Object.values(d.attributes?.titles || {}),
      ]
        .map(normalizeSearchText)
        .filter(Boolean);
      return titles.some((t) => wanted.has(t));
    });
    if (!matched?.attributes) continue;
    const chapters = parsePublishedChapterNumber(matched.attributes.chapterCount);
    const pubStatus = mapMangaBakaStatus(matched.attributes.status);
    if (!chapters && !pubStatus) continue;
    return {
      chapter: chapters,
      original_chapters: chapters,
      translated_chapters: null,
      original_source: chapters ? 'Kitsu' : null,
      translation_source: null,
      translation_url: matched.id ? `https://kitsu.io/manga/${matched.id}` : null,
      publication_status: pubStatus,
      source: chapters ? 'Kitsu' : 'Publicação original não confirmada',
      confidence: chapters
        ? 'Referência da publicação original'
        : 'Publicação original não confirmada',
      checkedAt: new Date().toISOString(),
      errors: [],
    };
  }
  return null;
}

async function fetchShikimoriFallbackReference(
  candidateTitles: string[],
  allowNovel: boolean,
): Promise<ChapterReference | null> {
  for (const q of candidateTitles.slice(0, 2)) {
    const res = await fetchJsonWithBackoff(
      `${SHIKIMORI_BASE}/mangas?search=${encodeURIComponent(q)}&limit=4`,
      { timeoutMs: 7000, retries: 1 },
    );
    const items = res.json as Array<{
      id?: number;
      name?: string | null;
      russian?: string | null;
      kind?: string | null;
      status?: string | null;
      chapters?: number | null;
      url?: string | null;
    }> | null;
    if (!Array.isArray(items) || !items.length) continue;

    const wanted = new Set(candidateTitles.map(normalizeSearchText).filter(Boolean));
    const filtered = items.filter(
      (d) => allowNovel || (d.kind !== 'light_novel' && d.kind !== 'novel'),
    );
    const matched = filtered.find((d) => wanted.has(normalizeSearchText(d.name)));
    if (!matched) continue;
    const chapters = parsePublishedChapterNumber(matched.chapters);
    const pubStatus = mapMangaBakaStatus(matched.status);
    if (!chapters && !pubStatus) continue;
    return {
      chapter: chapters,
      original_chapters: chapters,
      translated_chapters: null,
      original_source: chapters ? 'Shikimori' : null,
      translation_source: null,
      translation_url: matched.url ? `https://shikimori.one${matched.url}` : null,
      publication_status: pubStatus,
      source: chapters ? 'Shikimori' : 'Publicação original não confirmada',
      confidence: chapters
        ? 'Referência da publicação original'
        : 'Publicação original não confirmada',
      checkedAt: new Date().toISOString(),
      errors: [],
    };
  }
  return null;
}

export async function fetchMangaBakaReferenceForEntry(
  entry: LibraryEntry,
  aliases: Record<string, string> = {},
  signal?: AbortSignal,
): Promise<{ ref: ChapterReference | null; anyHttpResponse: boolean }> {
  const id = entry.media?.id || entry.anilist_id;
  if (!id) return { ref: null, anyHttpResponse: false };

  const allowNovel = entry.media?.format === 'NOVEL';
  const candidateTitles = buildCandidateTitles(entry, aliases);

  let bestPartial: ChapterReference | null = null;
  let anyHttpResponse = false;

  // 1) Primary source: MangaBaka direct AniList ID mapping
  const byId = await fetchJsonWithBackoff(`${MANGABAKA_BASE}/source/anilist/${id}`, {
    signal,
    timeoutMs: 8000,
    retries: 3,
  });
  if (byId.status > 0) anyHttpResponse = true;
  if (byId.json) {
    const seriesList = (byId.json as { data?: { series?: unknown[] } })?.data?.series || [];
    const picked = pickBestMangaBakaSeries(seriesList, id, candidateTitles, { allowNovel });
    if (picked) {
      const ref = buildChapterReferenceFromMangaBaka(picked);
      if (ref.original_chapters) return { ref, anyHttpResponse };
      bestPartial = ref;
    }
  }

  // 2) Secondary MangaBaka title search across English, Romaji, and alias variants
  const searchQueries = candidateTitles.slice(0, 3);
  for (const q of searchQueries) {
    if (signal?.aborted) break;
    const typeFilter = allowNovel ? '' : '&type_not=novel';
    const bySearch = await fetchJsonWithBackoff(
      `${MANGABAKA_BASE}/series/search?q=${encodeURIComponent(q)}${typeFilter}`,
      { signal, timeoutMs: 8000, retries: 2 },
    );
    if (bySearch.status > 0) anyHttpResponse = true;
    if (!bySearch.json) continue;
    const list = (bySearch.json as { data?: unknown[] })?.data || [];
    const picked = pickBestMangaBakaSeries(list, id, candidateTitles, { allowNovel });
    if (picked) {
      const ref = buildChapterReferenceFromMangaBaka(picked);
      if (ref.original_chapters) return { ref, anyHttpResponse };
      bestPartial ??= ref;
    }
  }

  if (signal?.aborted) return { ref: bestPartial, anyHttpResponse };

  // 3) Kitsu fallback
  const kitsuRef = await fetchKitsuFallbackReference(candidateTitles, allowNovel);
  if (kitsuRef?.original_chapters) return { ref: kitsuRef, anyHttpResponse: true };
  bestPartial ??= kitsuRef;

  if (signal?.aborted) return { ref: bestPartial, anyHttpResponse };

  // 4) Shikimori fallback
  const shikiRef = await fetchShikimoriFallbackReference(candidateTitles, allowNovel);
  if (shikiRef?.original_chapters) return { ref: shikiRef, anyHttpResponse: true };

  return { ref: bestPartial ?? shikiRef, anyHttpResponse };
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

    return (
      !hasConfirmedTotal ||
      belowProgress ||
      missingPubStatus ||
      (aniStatus === 'RELEASING' && ageHours > ttlHours)
    );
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
): Promise<{ checked: number; updated: number; networkBlocked?: boolean }> {
  const queue = selectEntriesNeedingChapterLookup(entries, sources, chapterRefs, {
    forceRefresh: options.forceRefresh,
    maxItems: options.maxItems,
  });
  if (!queue.length) return { checked: 0, updated: 0 };

  let checked = 0;
  let updated = 0;
  let anyHttpResponse = false;
  const resolvedEntryIds = new Set<string>();

  // Phase 1: Batch-refresh all queued items that already have a cached MangaBaka ID (50 per call!)
  const withMbId: Array<{ entryId: string; mbId: number }> = [];
  for (const entry of queue) {
    const id = String(entry.media?.id || entry.anilist_id);
    const mbId = sources[id]?.mangabaka_id;
    if (typeof mbId === 'number' && mbId > 0) {
      withMbId.push({ entryId: id, mbId });
    }
  }

  if (withMbId.length > 0 && !options.signal?.aborted) {
    const batchMap = await fetchMangaBakaBatchByIds(
      withMbId.map((x) => x.mbId),
      options.signal,
    );
    if (batchMap.size > 0) anyHttpResponse = true;
    const batchPatch: Record<string, ChapterReference> = {};
    for (const item of withMbId) {
      const series = batchMap.get(item.mbId);
      if (series) {
        const ref = buildChapterReferenceFromMangaBaka(series);
        batchPatch[item.entryId] = ref;
        resolvedEntryIds.add(item.entryId);
        checked++;
        if (ref.original_chapters) updated++;
      }
    }
    if (Object.keys(batchPatch).length > 0) {
      onBatchUpdate(batchPatch);
    }
  }

  // Phase 2: Resolve remaining unmapped entries cleanly with 2 polite workers & fast UI flushes
  const remaining = queue.filter((e) => !resolvedEntryIds.has(String(e.media?.id || e.anilist_id)));
  if (!remaining.length || options.signal?.aborted) {
    return { checked, updated, networkBlocked: checked > 0 && !anyHttpResponse };
  }

  let cursor = 0;
  let pendingPatch: Record<string, ChapterReference> = {};

  const flushPending = () => {
    if (Object.keys(pendingPatch).length > 0) {
      const copy = pendingPatch;
      pendingPatch = {};
      onBatchUpdate(copy);
    }
  };

  async function worker() {
    while (cursor < remaining.length) {
      if (options.signal?.aborted) break;
      const entry = remaining[cursor++];
      const id = String(entry.media?.id || entry.anilist_id);
      const result = await fetchMangaBakaReferenceForEntry(entry, aliases, options.signal);
      if (result.anyHttpResponse) anyHttpResponse = true;
      checked++;
      if (result.ref) {
        pendingPatch[id] = result.ref;
        if (result.ref.original_chapters || result.ref.publication_status) {
          updated++;
        }
      }
      if (Object.keys(pendingPatch).length >= 3) {
        flushPending();
      }
      await sleep(220);
    }
  }

  const workerCount = Math.min(2, remaining.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  flushPending();

  return { checked, updated, networkBlocked: checked > 0 && !anyHttpResponse };
}
