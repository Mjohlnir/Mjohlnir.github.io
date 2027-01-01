import type { CachedCharacterPortrait } from '@/src/lib/avatarCatalog';
import { extractAnimeSearchQueries } from '@/src/lib/mediaHelpers';
import type {
  ActivityItem,
  AniListMedia,
  AniListStaffCreditItem,
  AniListStaffDossier,
  MediaType,
} from '@/src/types/atlas';

const ANILIST_ENDPOINT = 'https://graphql.anilist.co';

export const ANILIST_DAILY_TTL_MS = 24 * 60 * 60 * 1000;
const ANILIST_QUERY_CACHE_KEY = 'atlas-anilist-qcache-v1';
const ANILIST_COOLDOWN_KEY = 'atlas-anilist-cooldown-v1';
const ANILIST_ACTIVITY_CACHE_PREFIX = 'atlas-anilist-activities-v1:';
const ANILIST_ACTIVITY_ATTEMPT_PREFIX = 'atlas-anilist-activity-attempt-v1:';
const MAX_PERSISTED_QUERY_ENTRIES = 140;

// Fila serializada com espaçamento mínimo (~26 req/min) e cooldown global para evitar HTTP 429 no AniList
let queueTail: Promise<unknown> = Promise.resolve();
let lastRequestAt = 0;
let memoryCooldownUntil = 0;
const MIN_SPACING_MS = 2250;

const responseCache = new Map<string, { expiresAt: number; data: unknown }>();
const CACHE_TTL_MS = 15 * 60 * 1000;

export interface CachedActivityStore {
  activities: ActivityItem[];
  fetchedAt: number;
  partial: boolean;
  oldestUserActivityAt?: number;
  windowRepairV2?: boolean;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function hasLocalStorage(): boolean {
  try {
    return typeof localStorage !== 'undefined';
  } catch {
    return false;
  }
}

export function getAniListCooldownRemainingMs(nowMs = Date.now()): number {
  let until = memoryCooldownUntil;
  if (hasLocalStorage()) {
    try {
      const stored = Number(localStorage.getItem(ANILIST_COOLDOWN_KEY) || 0);
      if (Number.isFinite(stored) && stored > until) until = stored;
    } catch {
      // ignore storage errors
    }
  }
  return Math.max(0, until - nowMs);
}

function recordAniListCooldown(seconds: number, nowMs = Date.now()): void {
  const safeSeconds = Math.min(180, Math.max(20, Math.ceil(seconds || 60)));
  const until = Math.max(memoryCooldownUntil, nowMs + safeSeconds * 1000);
  memoryCooldownUntil = until;
  if (hasLocalStorage()) {
    try {
      localStorage.setItem(ANILIST_COOLDOWN_KEY, String(until));
    } catch {
      // ignore storage errors
    }
  }
}

let persistedQueryCacheRaw: string | null = null;
let persistedQueryCacheParsed: Record<string, { expiresAt: number; data: unknown }> | null = null;

function readPersistedQueryCache(): Record<string, { expiresAt: number; data: unknown }> {
  if (!hasLocalStorage()) return {};
  try {
    const rawStr = localStorage.getItem(ANILIST_QUERY_CACHE_KEY) || '';
    if (persistedQueryCacheParsed && persistedQueryCacheRaw === rawStr) {
      return persistedQueryCacheParsed;
    }
    const raw = rawStr ? JSON.parse(rawStr) : {};
    const safe = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    persistedQueryCacheRaw = rawStr;
    persistedQueryCacheParsed = safe;
    return safe;
  } catch {
    return {};
  }
}

function readPersistedQueryEntry<T>(persistKey: string, nowMs = Date.now()): T | null {
  const store = readPersistedQueryCache();
  const entry = store[persistKey];
  if (!entry || typeof entry !== 'object') return null;
  if (!Number.isFinite(entry.expiresAt) || entry.expiresAt <= nowMs) return null;
  return entry.data as T;
}

function writePersistedQueryEntry(
  persistKey: string,
  data: unknown,
  expiresAt: number,
  nowMs = Date.now(),
): void {
  if (!hasLocalStorage()) return;
  try {
    const store = { ...readPersistedQueryCache() };
    store[persistKey] = { expiresAt, data };

    const entries = Object.entries(store).filter(
      ([, v]) => v && typeof v === 'object' && Number(v.expiresAt) > nowMs,
    );
    if (entries.length > MAX_PERSISTED_QUERY_ENTRIES) {
      entries.sort((a, b) => Number(b[1].expiresAt) - Number(a[1].expiresAt));
    }
    const trimmed = Object.fromEntries(entries.slice(0, MAX_PERSISTED_QUERY_ENTRIES));
    const serialized = JSON.stringify(trimmed);
    persistedQueryCacheRaw = serialized;
    persistedQueryCacheParsed = trimmed;
    localStorage.setItem(ANILIST_QUERY_CACHE_KEY, serialized);
  } catch {
    // ignore storage quota errors
  }
}

export function isRateLimitError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  return /\b429\b|limite temporário|too many requests|rate limit/i.test(msg);
}

export async function anilistQuery<T = Record<string, unknown>>(
  query: string,
  variables: Record<string, unknown> = {},
  options: {
    cacheKey?: string;
    persistKey?: string;
    ttlMs?: number;
    skipCache?: boolean;
  } = {},
): Promise<T> {
  const key = options.cacheKey ?? options.persistKey ?? JSON.stringify({ query, variables });
  const ttlMs = options.ttlMs ?? (options.persistKey ? ANILIST_DAILY_TTL_MS : CACHE_TTL_MS);

  if (!options.skipCache) {
    const hit = responseCache.get(key);
    if (hit && hit.expiresAt > Date.now()) {
      return hit.data as T;
    }
    if (options.persistKey) {
      const persisted = readPersistedQueryEntry<T>(options.persistKey);
      if (persisted !== null) {
        responseCache.set(key, { expiresAt: Date.now() + Math.min(ttlMs, CACHE_TTL_MS), data: persisted });
        return persisted;
      }
    }
  }

  const run = async (): Promise<T> => {
    // Re-check caches inside serialized queue in case an earlier queued call populated it
    if (!options.skipCache) {
      const hit = responseCache.get(key);
      if (hit && hit.expiresAt > Date.now()) {
        return hit.data as T;
      }
      if (options.persistKey) {
        const persisted = readPersistedQueryEntry<T>(options.persistKey);
        if (persisted !== null) {
          responseCache.set(key, { expiresAt: Date.now() + Math.min(ttlMs, CACHE_TTL_MS), data: persisted });
          return persisted;
        }
      }
    }

    const cooldownLeft = getAniListCooldownRemainingMs();
    if (cooldownLeft > 0) {
      const secs = Math.max(1, Math.ceil(cooldownLeft / 1000));
      throw new Error(
        `Limite temporário do AniList (429). Aguarde cerca de ${secs}s e tente novamente.`,
      );
    }

    const wait = Math.max(0, MIN_SPACING_MS - (Date.now() - lastRequestAt));
    if (wait > 0) await sleep(wait);

    for (let attempt = 0; attempt < 2; attempt++) {
      lastRequestAt = Date.now();
      const res = await fetch(ANILIST_ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ query, variables }),
      });

      if (res.status === 429) {
        const headerWait = Number(res.headers.get('Retry-After'));
        const retryAfter = Number.isFinite(headerWait) && headerWait > 0 ? headerWait : 15;
        if (attempt === 0 && retryAfter <= 12) {
          await sleep(retryAfter * 1000);
          continue;
        }
        recordAniListCooldown(Math.max(retryAfter, 45));
        throw new Error(
          'Limite temporário do AniList (429). Aguarde cerca de 1 minuto antes de tentar novamente.',
        );
      }

      const payload = await res.json().catch(() => null);
      const errors = Array.isArray(payload?.errors)
        ? payload.errors.map((e: { message?: string }) => e.message).filter(Boolean).join('; ')
        : '';

      if (!res.ok || errors) {
        throw new Error(errors || `AniList HTTP ${res.status}`);
      }
      if (!payload?.data) {
        throw new Error('O AniList não retornou dados válidos.');
      }

      const expiresAt = Date.now() + ttlMs;
      responseCache.set(key, { expiresAt, data: payload.data });
      if (options.persistKey) {
        writePersistedQueryEntry(options.persistKey, payload.data, expiresAt);
      }

      return payload.data as T;
    }

    throw new Error('Não foi possível consultar o AniList.');
  };

  const next = queueTail.then(run, run);
  queueTail = next.catch(() => undefined);
  return next;
}

export function compactActivityItem(item: ActivityItem): ActivityItem {
  const m = item.media;
  if (!m) return item;
  return {
    id: item.id,
    createdAt: item.createdAt,
    status: item.status ?? null,
    progress: item.progress ?? null,
    media: {
      id: m.id,
      type: m.type,
      countryOfOrigin: m.countryOfOrigin ?? null,
      format: m.format ?? null,
      duration: m.duration ?? null,
      chapters: m.chapters ?? null,
      episodes: m.episodes ?? null,
      genres: Array.isArray(m.genres) ? m.genres.slice(0, 6) : undefined,
      synonyms: Array.isArray(m.synonyms)
        ? [...m.synonyms]
            .sort((a, b) => {
              const aWestern =
                /^[\x20-\x7e\u00c0-\u024f\u2018\u2019\u2013\u2014]+$/.test(a) && /\s/.test(a)
                  ? 1
                  : 0;
              const bWestern =
                /^[\x20-\x7e\u00c0-\u024f\u2018\u2019\u2013\u2014]+$/.test(b) && /\s/.test(b)
                  ? 1
                  : 0;
              return bWestern - aWestern;
            })
            .slice(0, 16)
        : undefined,
      title: m.title
        ? {
            romaji: m.title.romaji ?? null,
            english: m.title.english ?? null,
            native: m.title.native ?? null,
          }
        : undefined,
      coverImage: m.coverImage
        ? {
            extraLarge: m.coverImage.extraLarge ?? null,
            large: m.coverImage.large ?? null,
            medium: m.coverImage.medium ?? null,
          }
        : undefined,
      staff: m.staff?.edges?.length
        ? {
            edges: m.staff.edges.slice(0, 4).map((e) => ({
              role: e.role,
              node: e.node?.name?.full ? { id: e.node.id, name: { full: e.node.name.full } } : undefined,
            })),
          }
        : undefined,
    },
  };
}

export function compactActivityForStorage(item: ActivityItem): ActivityItem {
  const m = item.media;
  if (!m) return item;
  const origin = String(m.countryOfOrigin || '').trim().toUpperCase();
  const nativeTitle = String(m.title?.native || '');
  const hasHangul = /[\uAC00-\uD7AF\u1100-\u11FF\u3130-\u318F]/.test(nativeTitle);
  const hasKana = /[\u3040-\u30FF]/.test(nativeTitle);
  const hasHanzi = /[\u4E00-\u9FFF]/.test(nativeTitle);
  const isNonJpEastAsian =
    origin === 'KR' ||
    origin === 'CN' ||
    origin === 'TW' ||
    (origin !== 'JP' && (hasHangul || (hasHanzi && !hasKana)));
  const normRomaji = String(m.title?.romaji || '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
  const preservedSynonyms =
    !m.title?.english && isNonJpEastAsian && Array.isArray(m.synonyms) && m.synonyms.length > 0
      ? m.synonyms
          .map((raw) => String(raw || '').replace(/\s+/g, ' ').trim())
          .filter(
            (s) =>
              s.length > 3 &&
              s.length <= 120 &&
              /\s/.test(s) &&
              /^[\x20-\x7e\u00c0-\u024f\u2018\u2019\u2013\u2014]+$/.test(s) &&
              (!normRomaji || s.toLowerCase() !== normRomaji),
          )
          .sort((a, b) => {
            const score = (s: string) =>
              (/['’]s\b/i.test(s) ? 4 : 0) +
              (
                s.match(
                  /\b(?:the|of|a|an|to|in|and|for|with|from|is|my|who|by|on|as|at|rise|sword|emperor|king|queen|prince|lord|god|master|hero|knight|demon|dragon|shadow|world|life|story|legend|chronicles|academy|hunter|dungeon|tower|system|level|reborn|rebirth|return|returned|returns)\b/gi,
                ) || []
              ).length *
                3 -
              (
                s.match(
                  /\b[a-z]*(?:eul|reul|seuneun|hamkke|beop|segareul|gwiga|hyeol|cheonma|muryeok|geom|jang|gyeong|hwang|gwang|seong|jeong|ryong|myeong)\b/gi,
                ) || []
              ).length *
                4;
            return score(b) - score(a);
          })
          .slice(0, 4)
      : [];

  return {
    id: item.id,
    createdAt: item.createdAt,
    status: item.status ?? null,
    progress: item.progress ?? null,
    media: {
      id: m.id,
      type: m.type,
      countryOfOrigin: m.countryOfOrigin ?? null,
      format: m.format ?? null,
      duration: m.duration ?? null,
      chapters: m.chapters ?? null,
      episodes: m.episodes ?? null,
      genres: Array.isArray(m.genres) ? m.genres.slice(0, 6) : undefined,
      synonyms: preservedSynonyms.length ? preservedSynonyms : undefined,
      title: m.title
        ? {
            romaji: m.title.romaji ?? null,
            english: m.title.english ?? null,
            native: m.title.native ?? null,
          }
        : undefined,
      coverImage: m.coverImage
        ? {
            extraLarge: m.coverImage.extraLarge ?? null,
            large: m.coverImage.large ?? null,
            medium: m.coverImage.medium ?? null,
          }
        : undefined,
    },
  };
}

export function mergeAniListActivities(
  existing: ActivityItem[],
  incoming: ActivityItem[],
): ActivityItem[] {
  const byId = new Map<number, ActivityItem>();
  for (const item of existing) {
    if (item && Number.isFinite(Number(item.id)) && item.createdAt > 0) {
      byId.set(Number(item.id), compactActivityItem(item));
    }
  }
  for (const item of incoming) {
    if (item && Number.isFinite(Number(item.id)) && item.createdAt > 0) {
      byId.set(Number(item.id), compactActivityItem(item));
    }
  }
  return [...byId.values()].sort((a, b) => b.createdAt - a.createdAt || b.id - a.id);
}

export function isActivityHistoryIncomplete(
  activities: ActivityItem[],
  oldestExpectedAt?: number | null,
  flaggedPartial?: boolean,
): boolean {
  if (flaggedPartial) return true;
  if (!oldestExpectedAt || oldestExpectedAt <= 0) return false;
  if (!activities.length) return true;
  const oldestLoaded = activities.reduce(
    (min, item) => (item.createdAt > 0 && (min === 0 || item.createdAt < min) ? item.createdAt : min),
    0,
  );
  return oldestLoaded === 0 || oldestLoaded > oldestExpectedAt + 3600;
}

export function readCachedAniListActivities(username: string): CachedActivityStore | null {
  if (!hasLocalStorage() || !username.trim()) return null;
  try {
    const raw = JSON.parse(
      localStorage.getItem(`${ANILIST_ACTIVITY_CACHE_PREFIX}${username.trim().toLowerCase()}`) || 'null',
    );
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.activities)) return null;
    const oldestUserActivityAt = Number(raw.oldestUserActivityAt);
    return {
      activities: raw.activities as ActivityItem[],
      fetchedAt: Number(raw.fetchedAt) || 0,
      partial: Boolean(raw.partial),
      windowRepairV2: Boolean(raw.windowRepairV2),
      oldestUserActivityAt:
        Number.isFinite(oldestUserActivityAt) && oldestUserActivityAt > 0
          ? oldestUserActivityAt
          : undefined,
    };
  } catch {
    return null;
  }
}

export function writeCachedAniListActivities(username: string, data: CachedActivityStore): void {
  if (!hasLocalStorage() || !username.trim()) return;
  const key = `${ANILIST_ACTIVITY_CACHE_PREFIX}${username.trim().toLowerCase()}`;
  const compact: CachedActivityStore = {
    activities: data.activities.map(compactActivityForStorage),
    fetchedAt: data.fetchedAt,
    partial: data.partial,
    ...(data.windowRepairV2 ? { windowRepairV2: true } : {}),
    ...(data.oldestUserActivityAt && data.oldestUserActivityAt > 0
      ? { oldestUserActivityAt: data.oldestUserActivityAt }
      : {}),
  };
  try {
    localStorage.setItem(key, JSON.stringify(compact));
  } catch {
    try {
      localStorage.removeItem(ANILIST_QUERY_CACHE_KEY);
      localStorage.setItem(key, JSON.stringify(compact));
    } catch {
      try {
        localStorage.setItem(
          key,
          JSON.stringify({
            ...compact,
            partial: true,
            activities: compact.activities.slice(0, 4000),
          }),
        );
      } catch {
        // ignore
      }
    }
  }
}

export function readLastAniListActivityAttempt(username: string): number {
  if (!hasLocalStorage() || !username.trim()) return 0;
  try {
    const val = Number(
      localStorage.getItem(`${ANILIST_ACTIVITY_ATTEMPT_PREFIX}${username.trim().toLowerCase()}`) || 0,
    );
    return Number.isFinite(val) ? val : 0;
  } catch {
    return 0;
  }
}

export function markAniListActivityAttempt(username: string, nowMs = Date.now()): void {
  if (!hasLocalStorage() || !username.trim()) return;
  try {
    localStorage.setItem(
      `${ANILIST_ACTIVITY_ATTEMPT_PREFIX}${username.trim().toLowerCase()}`,
      String(nowMs),
    );
  } catch {
    // ignore
  }
}

export function shouldAutoFetchAniListActivities(
  cached: CachedActivityStore | null,
  lastAttemptAt: number,
  nowMs = Date.now(),
  options: { checkWindowRepairV2?: boolean } = {},
): boolean {
  if (getAniListCooldownRemainingMs(nowMs) > 0) return false;
  // Trigger one-time repair sync if this client cache hasn't scanned the 120-day recent window yet
  if (
    options.checkWindowRepairV2 &&
    cached &&
    cached.activities.length > 0 &&
    !cached.windowRepairV2 &&
    (lastAttemptAt === 0 || nowMs - lastAttemptAt >= 60 * 60 * 1000)
  ) {
    return true;
  }
  if (lastAttemptAt > 0 && nowMs - lastAttemptAt < ANILIST_DAILY_TTL_MS) return false;
  if (cached && cached.activities.length > 0 && !cached.partial) {
    if (nowMs - cached.fetchedAt < ANILIST_DAILY_TTL_MS) return false;
  }
  return true;
}

const MANGA_FIELDS = `
  id type title{romaji english native} synonyms
  coverImage{extraLarge large medium} bannerImage
  description(asHtml:false)
  format status countryOfOrigin
  startDate{year month day} endDate{year month day}
  chapters volumes genres tags{name rank}
  averageScore popularity siteUrl
  staff(perPage:25){pageInfo{hasNextPage total} edges{role node{id name{full} image{medium}}}}
`;

const ANIME_LIST_FIELDS = `
  id type title{romaji english native} synonyms
  coverImage{extraLarge large medium} bannerImage
  description(asHtml:false)
  format status countryOfOrigin seasonYear
  startDate{year month day} endDate{year month day}
  episodes duration nextAiringEpisode{episode airingAt}
  genres tags{name rank}
  averageScore popularity siteUrl
  externalLinks{url site type}
  studios(isMain:true){nodes{name isAnimationStudio}}
  staff(perPage:10){edges{role node{id name{full}}}}
`;

export interface RawAniListListEntry {
  status: string;
  progress: number;
  progressVolumes?: number;
  repeat?: number;
  score: number;
  updatedAt?: number;
  notes?: string | null;
  startedAt?: { year?: number; month?: number; day?: number } | null;
  completedAt?: { year?: number; month?: number; day?: number } | null;
  media: AniListMedia;
}

export async function fetchAniListCollection(
  username: string,
  mediaType: MediaType,
  onProgress?: (count: number) => void,
): Promise<{ scoreFormat: string | null; entries: RawAniListListEntry[] }> {
  const userRes = await anilistQuery<{
    User?: { id: number; name: string; mediaListOptions?: { scoreFormat?: string } };
  }>(
    `query($name:String){User(name:$name){id name mediaListOptions{scoreFormat}}}`,
    { name: username },
    { skipCache: true },
  );

  if (!userRes.User?.id) {
    throw new Error('Usuário AniList não encontrado.');
  }

  const scoreFormat = userRes.User.mediaListOptions?.scoreFormat || null;
  const fields = mediaType === 'MANGA' ? MANGA_FIELDS : ANIME_LIST_FIELDS;
  const entries: RawAniListListEntry[] = [];

  for (let page = 1; page <= 60; page++) {
    const data = await anilistQuery<{
      Page?: {
        pageInfo?: { hasNextPage?: boolean };
        mediaList?: RawAniListListEntry[];
      };
    }>(
      `query($name:String,$page:Int,$type:MediaType){
        Page(page:$page,perPage:50){
          pageInfo{hasNextPage}
          mediaList(userName:$name,type:$type,sort:UPDATED_TIME_DESC){
            status progress progressVolumes repeat score updatedAt notes
            startedAt{year month day} completedAt{year month day}
            media{${fields}}
          }
        }
      }`,
      { name: username, page, type: mediaType },
      { skipCache: true },
    );

    const batch = data.Page?.mediaList || [];
    entries.push(...batch);
    onProgress?.(entries.length);
    if (!data.Page?.pageInfo?.hasNextPage) break;
  }

  return { scoreFormat, entries };
}

export async function fetchOldestAniListActivityTimestamp(
  username: string,
): Promise<number | null> {
  const cleanUser = username.trim();
  if (!cleanUser) return null;
  const u = await anilistQuery<{ User?: { id: number } }>(
    `query($name:String){User(name:$name){id name}}`,
    { name: cleanUser },
    {
      persistKey: `user:${cleanUser.toLowerCase()}`,
      ttlMs: ANILIST_DAILY_TTL_MS,
    },
  );
  const uid = u.User?.id;
  if (!uid) return null;

  const d = await anilistQuery<{
    Page?: { activities?: Array<{ createdAt?: number } | null> };
  }>(
    `query($id:Int){
      Page(page:1,perPage:1){
        activities(userId:$id,type:MEDIA_LIST,sort:ID){
          ... on ListActivity{createdAt}
        }
      }
    }`,
    { id: uid },
    {
      persistKey: `oldest-act:${uid}`,
      ttlMs: 7 * ANILIST_DAILY_TTL_MS,
    },
  );
  const ts = Number(d.Page?.activities?.[0]?.createdAt);
  return Number.isFinite(ts) && ts > 0 ? ts : null;
}

export async function fetchAniListActivity(
  username: string,
  mediaType?: MediaType,
  options: {
    daysBack?: number;
    maxPages?: number;
    skipCache?: boolean;
    existingActivities?: ActivityItem[];
    incremental?: boolean;
    existingPartial?: boolean;
    backfillOlder?: boolean;
    oldestExpectedAt?: number | null;
    windowRepaired?: boolean;
  } = {},
): Promise<{
  activities: ActivityItem[];
  partial: boolean;
  rateLimited?: boolean;
  fetchedAt: number;
  oldestUserActivityAt?: number | null;
  windowRepairV2?: boolean;
  errorMessage?: string;
}> {
  const cleanUser = username.trim();
  const u = await anilistQuery<{ User?: { id: number } }>(
    `query($name:String){User(name:$name){id name}}`,
    { name: cleanUser },
    {
      persistKey: `user:${cleanUser.toLowerCase()}`,
      ttlMs: ANILIST_DAILY_TTL_MS,
    },
  );

  const uid = u.User?.id;
  if (!uid) throw new Error('Usuário AniList não encontrado.');

  let expectedOldest =
    options.oldestExpectedAt && options.oldestExpectedAt > 0 ? options.oldestExpectedAt : 0;
  if (!expectedOldest) {
    expectedOldest = (await fetchOldestAniListActivityTimestamp(cleanUser).catch(() => null)) || 0;
  }

  const existing = (options.existingActivities || []).filter(
    (item) => item && item.id && item.media && (!mediaType || item.media.type === mediaType),
  );
  const existingIds = new Set(existing.map((item) => Number(item.id)));
  const knownNewestCreatedAt = existing.reduce((max, item) => Math.max(max, item.createdAt || 0), 0);

  const daysBack = options.daysBack ?? 3650;
  const maxPages = options.maxPages ?? (options.windowRepaired ? 28 : 45);
  const incremental = options.incremental ?? existing.length > 0;
  const cutoff = Math.floor((Date.now() - daysBack * 86400000) / 1000);
  const queryType =
    mediaType === 'MANGA' ? 'MANGA_LIST' : mediaType === 'ANIME' ? 'ANIME_LIST' : 'MEDIA_LIST';
  const incoming: ActivityItem[] = [];
  let reachedHistoryEnd = false;
  let rateLimited = false;
  let errorMessage = '';
  let requestsUsed = 0;

  const activityFragment = `
    ... on ListActivity{
      id createdAt status progress
      media{
        id type countryOfOrigin format duration chapters episodes genres
        title{romaji english native} synonyms
        coverImage{extraLarge large medium}
        staff(perPage:6){edges{role node{id name{full}}}}
      }
    }
  `;

  const recentRepairCutoff = Math.floor((Date.now() - 120 * 86400000) / 1000);
  let passedRecentRepairWindow = Boolean(options.windowRepaired);
  const forceScanRecentWindow = Boolean(options.skipCache || !options.windowRepaired);

  try {
    // Phase 1: check newest activities from page 1 down to the known watermark (or 95-day repair window on manual force refresh)
    for (let page = 1; requestsUsed < maxPages; page++) {
      requestsUsed++;
      const d = await anilistQuery<{
        Page?: {
          pageInfo?: { hasNextPage?: boolean };
          activities?: Array<ActivityItem | null>;
        };
      }>(
        `query($id:Int,$page:Int,$type:ActivityType){
          Page(page:$page,perPage:50){
            pageInfo{hasNextPage}
            activities(userId:$id,type:$type,sort:ID_DESC){
              ${activityFragment}
            }
          }
        }`,
        { id: uid, page, type: queryType },
        { ttlMs: ANILIST_DAILY_TTL_MS, skipCache: options.skipCache },
      );

      const raw = d.Page?.activities || [];
      let reachedKnownWatermark = false;
      const pagePassedWindow = raw.some((item) => item?.createdAt && item.createdAt < recentRepairCutoff);
      if (pagePassedWindow) {
        passedRecentRepairWindow = true;
      }
      for (const item of raw) {
        if (item && item.id && item.media && (!mediaType || item.media.type === mediaType)) {
          if (incremental && existingIds.has(Number(item.id))) {
            reachedKnownWatermark = true;
          }
          incoming.push(item);
        }
      }

      const reachedCutoff = raw.some((item) => item?.createdAt && item.createdAt < cutoff);
      const reachedTimestampOverlap =
        incremental &&
        knownNewestCreatedAt > 0 &&
        raw.some((item) => item?.createdAt && item.createdAt < knownNewestCreatedAt - 3600);

      if (!d.Page?.pageInfo?.hasNextPage || reachedCutoff) {
        passedRecentRepairWindow = true;
        reachedHistoryEnd = true;
        break;
      }
      if ((reachedKnownWatermark || reachedTimestampOverlap) && (!forceScanRecentWindow || pagePassedWindow)) {
        const combinedNow = [...existing, ...incoming];
        const stillMissingOlder = isActivityHistoryIncomplete(
          combinedNow,
          expectedOldest,
          Boolean(options.existingPartial || options.backfillOlder),
        );
        if (!stillMissingOlder) {
          reachedHistoryEnd = true;
        }
        break;
      }
      if (page >= 90) break;
    }

    // Phase 2: backfill older history below oldest known activity using createdAt_lesser
    const combinedBeforePhase2 = [...existing, ...incoming];
    const hasMissingOlder = isActivityHistoryIncomplete(
      combinedBeforePhase2,
      expectedOldest,
      Boolean(options.existingPartial || options.backfillOlder || existing.length === 0),
    );
    const shouldBackfill = !reachedHistoryEnd && requestsUsed < maxPages && hasMissingOlder;

    if (shouldBackfill) {
      let cursor = combinedBeforePhase2.reduce(
        (min, item) => (item.createdAt > 0 && (min === 0 || item.createdAt < min) ? item.createdAt : min),
        0,
      );
      let cursorPage = 1;

      while (cursor > 1 && requestsUsed < maxPages) {
        requestsUsed++;
        const d = await anilistQuery<{
          Page?: {
            pageInfo?: { hasNextPage?: boolean };
            activities?: Array<ActivityItem | null>;
          };
        }>(
          `query($id:Int,$page:Int,$type:ActivityType,$lt:Int){
            Page(page:$page,perPage:50){
              pageInfo{hasNextPage}
              activities(userId:$id,type:$type,createdAt_lesser:$lt,sort:ID_DESC){
                ${activityFragment}
              }
            }
          }`,
          { id: uid, page: cursorPage, type: queryType, lt: cursor },
          { ttlMs: ANILIST_DAILY_TTL_MS, skipCache: options.skipCache },
        );

        const raw = d.Page?.activities || [];
        let minInBatch = 0;
        let hasNewOlder = false;
        for (const item of raw) {
          if (item && item.createdAt > 0) {
            if (minInBatch === 0 || item.createdAt < minInBatch) {
              minInBatch = item.createdAt;
            }
          }
          if (item && item.id && item.media && (!mediaType || item.media.type === mediaType)) {
            if (!existingIds.has(Number(item.id))) {
              hasNewOlder = true;
              existingIds.add(Number(item.id));
            }
            incoming.push(item);
          }
        }

        const reachedCutoff = raw.some((item) => item?.createdAt && item.createdAt < cutoff);
        if (
          !d.Page?.pageInfo?.hasNextPage ||
          raw.length === 0 ||
          reachedCutoff ||
          (expectedOldest > 0 && minInBatch > 0 && minInBatch <= expectedOldest + 120)
        ) {
          reachedHistoryEnd = true;
          break;
        }
        if (cursorPage >= 45 || !hasNewOlder) {
          if (minInBatch > 0 && minInBatch < cursor) {
            cursor = minInBatch;
            cursorPage = 1;
          } else {
            break;
          }
        } else {
          cursorPage++;
        }
      }
    }
  } catch (err) {
    if (isRateLimitError(err)) {
      rateLimited = true;
      errorMessage = err instanceof Error ? err.message : 'Limite temporário do AniList (429).';
      if (existing.length === 0 && incoming.length === 0) {
        throw err;
      }
    } else if (existing.length === 0 && incoming.length === 0) {
      throw err;
    } else {
      errorMessage = err instanceof Error ? err.message : 'Falha temporária ao atualizar histórico.';
    }
  }

  const merged = mergeAniListActivities(existing, incoming);
  const partial = expectedOldest > 0
    ? isActivityHistoryIncomplete(merged, expectedOldest, false) && !reachedHistoryEnd
    : !reachedHistoryEnd;

  return {
    activities: merged,
    partial,
    rateLimited,
    fetchedAt: Date.now(),
    oldestUserActivityAt: expectedOldest || null,
    windowRepairV2: passedRecentRepairWindow && !rateLimited,
    errorMessage: errorMessage || undefined,
  };
}

export async function fetchMediaDossierDetails(id: number, type: MediaType): Promise<AniListMedia | null> {
  const data = await anilistQuery<{ Media?: AniListMedia }>(
    `query($id:Int,$type:MediaType){
      Media(id:$id,type:$type){
        id type format status episodes nextAiringEpisode{episode airingAt} duration chapters volumes seasonYear averageScore popularity siteUrl bannerImage countryOfOrigin
        externalLinks{url site type}
        startDate{year month day} endDate{year month day}
        title{english romaji native}
        synonyms
        coverImage{extraLarge large medium}
        description(asHtml:false)
        genres tags{name rank}
        studios(isMain:true){nodes{name isAnimationStudio}}
        relations{edges{relationType node{id type format status episodes chapters seasonYear averageScore startDate{year} title{english romaji native} coverImage{extraLarge large medium} siteUrl}}}
        staff(page:1,perPage:25){pageInfo{hasNextPage total} edges{role node{id name{full} image{medium}}}}
        characters(perPage:12,sort:[ROLE,FAVOURITES_DESC]){edges{role node{id name{full} image{medium}}}}
        recommendations(perPage:16,sort:[RATING_DESC]){nodes{rating mediaRecommendation{id type format title{english romaji native} coverImage{medium large} averageScore siteUrl}}}
        stats{scoreDistribution{score amount} statusDistribution{status amount}}
        trailer{id site thumbnail}
      }
    }`,
    { id, type },
    { persistKey: `dossier:v2:${type}:${id}`, ttlMs: ANILIST_DAILY_TTL_MS },
  );
  return data.Media ?? null;
}

export async function fetchAniListTagDescriptions(): Promise<Record<string, string>> {
  const data = await anilistQuery<{
    MediaTagCollection?: Array<{ name?: string | null; description?: string | null } | null>;
  }>(
    `query{MediaTagCollection{name description}}`,
    {},
    { persistKey: 'anilist-tag-descriptions:v1', ttlMs: 7 * ANILIST_DAILY_TTL_MS },
  );
  const out: Record<string, string> = {};
  for (const tag of data.MediaTagCollection || []) {
    const name = tag?.name?.trim();
    const desc = tag?.description?.trim();
    if (name && desc) {
      out[name.toLowerCase()] = desc;
    }
  }
  return out;
}

export interface FranchiseRelationEntry {
  media: NonNullable<NonNullable<AniListMedia['relations']>['edges']>[number]['node'] & { id: number };
  relationType: string;
  hop: number;
}

const FORMAT_CHRONOLOGY_WEIGHT: Record<string, number> = {
  TV: 1,
  TV_SHORT: 2,
  ONA: 3,
  OVA: 4,
  MOVIE: 5,
  SPECIAL: 6,
  MUSIC: 7,
};

export function buildFranchiseTimeline(
  rootMedia: AniListMedia,
  extraMediaList: AniListMedia[] = [],
): {
  animeEntries: FranchiseRelationEntry[];
  sourceEntries: FranchiseRelationEntry[];
} {
  const byId = new Map<number, FranchiseRelationEntry>();
  const recordNode = (
    node: NonNullable<NonNullable<AniListMedia['relations']>['edges']>[number]['node'] | null | undefined,
    relationType: string,
    hop: number,
  ) => {
    if (!node?.id || node.id === rootMedia.id) return;
    if (relationType === 'CHARACTER') return;
    const prev = byId.get(node.id);
    if (!prev || hop < prev.hop) {
      byId.set(node.id, {
        media: node,
        relationType,
        hop,
      });
    } else if (prev) {
      byId.set(node.id, {
        ...prev,
        media: {
          ...prev.media,
          ...node,
          title: node.title || prev.media.title,
          coverImage: node.coverImage || prev.media.coverImage,
        },
      });
    }
  };

  for (const edge of rootMedia.relations?.edges || []) {
    if (edge?.node) {
      recordNode(edge.node, edge.relationType || 'OTHER', 1);
    }
  }

  for (const hopMedia of extraMediaList) {
    for (const edge of hopMedia.relations?.edges || []) {
      if (edge?.node) {
        recordNode(edge.node, edge.relationType || 'OTHER', 2);
      }
    }
  }

  const sortChrono = (a: FranchiseRelationEntry, b: FranchiseRelationEntry) => {
    const ya = a.media.seasonYear || a.media.startDate?.year || 9999;
    const yb = b.media.seasonYear || b.media.startDate?.year || 9999;
    if (ya !== yb) return ya - yb;
    const wa = FORMAT_CHRONOLOGY_WEIGHT[a.media.format || ''] ?? 9;
    const wb = FORMAT_CHRONOLOGY_WEIGHT[b.media.format || ''] ?? 9;
    if (wa !== wb) return wa - wb;
    if (a.hop !== b.hop) return a.hop - b.hop;
    return a.media.id - b.media.id;
  };

  const animeEntries: FranchiseRelationEntry[] = [];
  const sourceEntries: FranchiseRelationEntry[] = [];
  for (const item of byId.values()) {
    if (item.media.type === 'MANGA') {
      sourceEntries.push(item);
    } else {
      animeEntries.push(item);
    }
  }

  return {
    animeEntries: animeEntries.sort(sortChrono),
    sourceEntries: sourceEntries.sort(sortChrono),
  };
}

export async function batchFetchMediaRelations(ids: number[]): Promise<AniListMedia[]> {
  const cleanIds = [...new Set(ids)]
    .filter((id) => Number.isSafeInteger(id) && id > 0)
    .slice(0, 12)
    .sort((a, b) => a - b);
  if (!cleanIds.length) return [];

  const q = `query { ${cleanIds
    .map(
      (id, idx) =>
        `f${idx}: Media(id:${id}){id type format status episodes chapters seasonYear averageScore startDate{year} title{english romaji native} coverImage{extraLarge large medium} siteUrl relations{edges{relationType node{id type format status episodes chapters seasonYear averageScore startDate{year} title{english romaji native} coverImage{extraLarge large medium} siteUrl}}}}`,
    )
    .join(' ')} }`;

  const data = await anilistQuery<Record<string, AniListMedia | undefined>>(q, {}, {
    persistKey: `franchise:v1:${cleanIds.join(',')}`,
    ttlMs: 7 * ANILIST_DAILY_TTL_MS,
  });

  return cleanIds.map((_, idx) => data[`f${idx}`]).filter((x): x is AniListMedia => Boolean(x));
}

const MAINLINE_SERIES_FORMATS = new Set(['TV', 'TV_SHORT', 'ONA']);

function airedEpisodeCountForNode(node?: {
  status?: string | null;
  episodes?: number | null;
  nextAiringEpisode?: { episode?: number | null } | null;
}): number {
  if (!node) return 0;
  if (typeof node.episodes === 'number' && Number.isFinite(node.episodes) && node.episodes > 0) {
    if (node.status === 'RELEASING') {
      const nextEp = Number(node.nextAiringEpisode?.episode);
      if (Number.isFinite(nextEp) && nextEp > 1) return nextEp - 1;
      return 0;
    }
    return node.episodes;
  }
  if (node.status === 'RELEASING') {
    const nextEp = Number(node.nextAiringEpisode?.episode);
    if (Number.isFinite(nextEp) && nextEp > 1) return nextEp - 1;
  }
  return 0;
}

export async function fetchMainlineSeriesEpisodes(rootId: number): Promise<number | null> {
  if (!Number.isSafeInteger(rootId) || rootId <= 0) return null;
  const cacheKey = `series-eps:v2:${rootId}`;
  const persisted = readPersistedQueryEntry<number>(cacheKey);
  if (persisted !== null && persisted > 0) return persisted;

  type ChainNode = {
    id: number;
    type?: string;
    format?: string;
    status?: string | null;
    episodes?: number | null;
    nextAiringEpisode?: { episode?: number | null } | null;
    relations?: {
      edges?: Array<{
        relationType?: string;
        node?: ChainNode | null;
      }>;
    };
  };

  const visited = new Set<number>();
  const mainlineNodes = new Map<number, ChainNode>();
  const queue: number[] = [rootId];
  let steps = 0;

  while (queue.length > 0 && steps < 12) {
    const id = queue.shift()!;
    if (visited.has(id)) continue;
    visited.add(id);
    steps++;

    const data = await anilistQuery<{ Media?: ChainNode }>(
      `query($id:Int){
        Media(id:$id,type:ANIME){
          id type format status episodes nextAiringEpisode{episode}
          relations{
            edges{
              relationType
              node{
                id type format status episodes nextAiringEpisode{episode}
              }
            }
          }
        }
      }`,
      { id },
      { persistKey: `chain-node:${id}`, ttlMs: 7 * ANILIST_DAILY_TTL_MS },
    );

    const media = data.Media;
    if (!media?.id) continue;
    if (!media.format || MAINLINE_SERIES_FORMATS.has(media.format)) {
      mainlineNodes.set(media.id, media);
    }

    for (const edge of media.relations?.edges || []) {
      const rel = edge?.relationType;
      const target = edge?.node;
      if (!target?.id || target.type !== 'ANIME') continue;
      if (rel !== 'PREQUEL' && rel !== 'SEQUEL') continue;
      const isMainline = !target.format || MAINLINE_SERIES_FORMATS.has(target.format);
      if (isMainline && !mainlineNodes.has(target.id)) {
        mainlineNodes.set(target.id, target);
      }
      // Continue traversing through OVA/SPECIAL/MOVIE bridges without summing their episodes.
      if (!visited.has(target.id)) {
        queue.push(target.id);
      }
    }
  }

  let total = 0;
  for (const node of mainlineNodes.values()) {
    total += airedEpisodeCountForNode(node);
  }
  if (total > 0) {
    writePersistedQueryEntry(cacheKey, total, Date.now() + 7 * ANILIST_DAILY_TTL_MS);
    return total;
  }
  return null;
}

export async function fetchRemainingStaffEdges(
  id: number,
  type: MediaType,
  startPage = 2,
  maxPages = 4,
): Promise<NonNullable<NonNullable<AniListMedia['staff']>['edges']>> {
  const collected: NonNullable<NonNullable<AniListMedia['staff']>['edges']> = [];
  for (let page = startPage; page <= maxPages; page++) {
    const data = await anilistQuery<{
      Media?: {
        staff?: {
          pageInfo?: { hasNextPage?: boolean };
          edges?: NonNullable<NonNullable<AniListMedia['staff']>['edges']>;
        };
      };
    }>(
      `query($id:Int,$type:MediaType,$page:Int){
        Media(id:$id,type:$type){
          staff(page:$page,perPage:25){
            pageInfo{hasNextPage}
            edges{role node{id name{full} image{medium}}}
          }
        }
      }`,
      { id, type, page },
      { persistKey: `staff:${type}:${id}:p${page}`, ttlMs: ANILIST_DAILY_TTL_MS },
    );
    const edges = data.Media?.staff?.edges || [];
    collected.push(...edges);
    if (!data.Media?.staff?.pageInfo?.hasNextPage || !edges.length) break;
  }
  return collected;
}

export async function fetchDiscoverManga(genres: string[]): Promise<AniListMedia[]> {
  const currentYear = new Date().getFullYear();
  const recentStart = (currentYear - 3) * 10000;
  const modernStart = (currentYear - 8) * 10000;
  const genreTag = genres.join(',');
  const fields = `
    id type title{romaji english native} synonyms
    coverImage{extraLarge large medium}
    description(asHtml:false)
    format status countryOfOrigin startDate{year month day}
    chapters genres tags{name rank} averageScore popularity siteUrl
    staff(perPage:6){edges{role node{name{full}}}}
    relations{edges{relationType node{id type format title{english romaji native}}}}
  `;

  const data = await anilistQuery<Record<string, { media?: AniListMedia[] }>>(
    `query($genres:[String]){
      recent: Page(page:1,perPage:30){
        media(type:MANGA,format_in:[MANGA],startDate_greater:${recentStart},sort:[POPULARITY_DESC,SCORE_DESC],genre_in:$genres,isAdult:false){${fields}}
      }
      modern: Page(page:1,perPage:30){
        media(type:MANGA,format_in:[MANGA],startDate_greater:${modernStart},sort:[SCORE_DESC,POPULARITY_DESC],genre_in:$genres,isAdult:false){${fields}}
      }
      trending: Page(page:1,perPage:25){
        media(type:MANGA,format_in:[MANGA],sort:[TRENDING_DESC,POPULARITY_DESC],isAdult:false){${fields}}
      }
      top: Page(page:1,perPage:25){
        media(type:MANGA,format_in:[MANGA,ONE_SHOT],sort:[SCORE_DESC,POPULARITY_DESC],genre_in:$genres,isAdult:false){${fields}}
      }
    }`,
    { genres: genres.length ? genres : null },
    { persistKey: `discover:v3:MANGA:${currentYear}:${genreTag}`, ttlMs: ANILIST_DAILY_TTL_MS },
  );

  const byId = new Map<number, AniListMedia>();
  for (const bucket of [data.recent, data.trending, data.modern, data.top]) {
    for (const m of bucket?.media || []) {
      if (m?.id && !byId.has(m.id)) byId.set(m.id, m);
    }
  }
  return [...byId.values()];
}

export async function fetchDiscoverAnime(genres: string[]): Promise<AniListMedia[]> {
  const currentYear = new Date().getFullYear();
  const recentStart = (currentYear - 3) * 10000;
  const modernStart = (currentYear - 8) * 10000;
  const genreTag = genres.join(',');
  const fields = `
    id type title{romaji english native} synonyms
    coverImage{extraLarge large medium} bannerImage
    description(asHtml:false)
    format status countryOfOrigin seasonYear startDate{year month day}
    episodes genres tags{name rank} averageScore popularity siteUrl
    studios(isMain:true){nodes{name}}
    relations{edges{relationType node{id type format title{english romaji native}}}}
  `;

  const data = await anilistQuery<Record<string, { media?: AniListMedia[] }>>(
    `query($genres:[String]){
      recent: Page(page:1,perPage:30){
        media(type:ANIME,format_in:[TV,ONA],startDate_greater:${recentStart},sort:[POPULARITY_DESC,SCORE_DESC],genre_in:$genres,isAdult:false){${fields}}
      }
      modern: Page(page:1,perPage:30){
        media(type:ANIME,format_in:[TV,ONA],startDate_greater:${modernStart},sort:[SCORE_DESC,POPULARITY_DESC],genre_in:$genres,isAdult:false){${fields}}
      }
      trending: Page(page:1,perPage:25){
        media(type:ANIME,format_in:[TV,ONA],sort:[TRENDING_DESC,POPULARITY_DESC],isAdult:false){${fields}}
      }
      top: Page(page:1,perPage:25){
        media(type:ANIME,format_in:[TV,ONA,MOVIE],sort:[SCORE_DESC,POPULARITY_DESC],genre_in:$genres,isAdult:false){${fields}}
      }
    }`,
    { genres: genres.length ? genres : null },
    { persistKey: `discover:v3:ANIME:${currentYear}:${genreTag}`, ttlMs: ANILIST_DAILY_TTL_MS },
  );

  const byId = new Map<number, AniListMedia>();
  for (const bucket of [data.recent, data.trending, data.modern, data.top]) {
    for (const m of bucket?.media || []) {
      if (m?.id && !byId.has(m.id)) byId.set(m.id, m);
    }
  }
  return [...byId.values()];
}

export async function fetchTopAnime(): Promise<AniListMedia[]> {
  const data = await anilistQuery<{ Page?: { media?: AniListMedia[] } }>(
    `query{
      Page(page:1,perPage:18){
        media(type:ANIME,sort:SCORE_DESC,isAdult:false){
          id type title{english romaji} coverImage{large} bannerImage averageScore siteUrl format seasonYear genres
        }
      }
    }`,
    {},
    { persistKey: 'top-anime:v1', ttlMs: ANILIST_DAILY_TTL_MS },
  );
  return data.Page?.media || [];
}

export async function fetchSeasonAnime(year: number, season: string): Promise<AniListMedia[]> {
  const data = await anilistQuery<{ Page?: { media?: AniListMedia[] } }>(
    `query($year:Int,$season:MediaSeason){
      Page(page:1,perPage:18){
        media(type:ANIME,seasonYear:$year,season:$season,sort:POPULARITY_DESC,isAdult:false){
          id type title{romaji english} coverImage{large} averageScore episodes format siteUrl genres
        }
      }
    }`,
    { year, season },
    { persistKey: `season-anime:${year}:${season}`, ttlMs: ANILIST_DAILY_TTL_MS },
  );
  return data.Page?.media || [];
}

export async function searchAnimeOnAniList(search: string): Promise<AniListMedia[]> {
  const data = await anilistQuery<{ Page?: { media?: AniListMedia[] } }>(
    `query($search:String){
      Page(perPage:8){
        media(search:$search,type:ANIME){
          id type title{english romaji native} synonyms coverImage{extraLarge large medium} bannerImage genres seasonYear format episodes status nextAiringEpisode{episode} averageScore popularity siteUrl
        }
      }
    }`,
    { search },
    { persistKey: `search-anime:${search.trim().toLowerCase()}`, ttlMs: ANILIST_DAILY_TTL_MS },
  );
  return data.Page?.media || [];
}

export async function searchMediaOnAniList(
  search: string,
  mediaType: 'ANIME' | 'MANGA',
): Promise<AniListMedia[]> {
  const data = await anilistQuery<{ Page?: { media?: AniListMedia[] } }>(
    `query($search:String,$type:MediaType){
      Page(perPage:15){
        media(search:$search,type:$type){
          id type title{english romaji native} synonyms coverImage{extraLarge large medium} description(asHtml:false) genres startDate{year} seasonYear format episodes chapters status averageScore popularity studios(isMain:true){nodes{name}} siteUrl
        }
      }
    }`,
    { search, type: mediaType },
    {
      persistKey: `search-review-${mediaType.toLowerCase()}:${search.trim().toLowerCase()}`,
      ttlMs: ANILIST_DAILY_TTL_MS,
    },
  );
  return data.Page?.media || [];
}

export async function batchLookupAnimeCovers(
  titles: string[],
): Promise<Record<string, AniListMedia[]>> {
  if (!titles.length) return {};
  const primaryTerms = titles.map((t) => extractAnimeSearchQueries(t)[0] || t);
  const queryFields = (terms: string[]) =>
    `query { ${terms
      .map(
        (term, idx) =>
          `a${idx}: Page(perPage:8){media(search:${JSON.stringify(term)},type:ANIME){id countryOfOrigin title{english romaji native} synonyms coverImage{extraLarge large} siteUrl averageScore bannerImage genres format seasonYear status episodes nextAiringEpisode{episode} popularity externalLinks{url site type}}}`,
      )
      .join(' ')} }`;

  const sig = primaryTerms.map((t) => t.trim().toLowerCase()).join('|');
  const data = await anilistQuery<Record<string, { media?: AniListMedia[] }>>(
    queryFields(primaryTerms),
    {},
    {
      persistKey: `anime-covers:v2:${sig}`,
      ttlMs: ANILIST_DAILY_TTL_MS,
    },
  );
  const out: Record<string, AniListMedia[]> = {};
  const fallbackTargets: Array<{ title: string; term: string }> = [];
  titles.forEach((t, idx) => {
    const hits = data[`a${idx}`]?.media || [];
    out[t] = hits;
    if (!hits.length) {
      const queries = extractAnimeSearchQueries(t).slice(0, 2);
      const second = queries[1];
      if (second && second.trim().toLowerCase() !== (primaryTerms[idx] || '').trim().toLowerCase()) {
        fallbackTargets.push({ title: t, term: second });
      }
    }
  });

  if (fallbackTargets.length > 0) {
    try {
      const fbTerms = fallbackTargets.map((f) => f.term);
      const fbSig = fbTerms.map((t) => t.trim().toLowerCase()).join('|');
      const fbData = await anilistQuery<Record<string, { media?: AniListMedia[] }>>(
        queryFields(fbTerms),
        {},
        {
          persistKey: `anime-covers-fb:v2:${fbSig}`,
          ttlMs: ANILIST_DAILY_TTL_MS,
        },
      );
      fallbackTargets.forEach((f, idx) => {
        const fbHits = fbData[`a${idx}`]?.media || [];
        if (fbHits.length > 0) {
          out[f.title] = fbHits;
        }
      });
    } catch {
      // Keep primary (empty) results if secondary fallback fails
    }
  }
  return out;
}

export async function batchRefreshAnimeAirings(ids: number[]): Promise<Map<number, AniListMedia>> {
  const result = new Map<number, AniListMedia>();
  const sorted = [...new Set(ids)].filter((n) => Number.isSafeInteger(n) && n > 0).sort((a, b) => a - b);
  for (let i = 0; i < sorted.length; i += 25) {
    const slice = sorted.slice(i, i + 25);
    const data = await anilistQuery<{ Page?: { media?: AniListMedia[] } }>(
      `query($ids:[Int]){
        Page(perPage:25){
          media(id_in:$ids,type:ANIME){
            id status episodes nextAiringEpisode{episode airingAt}
          }
        }
      }`,
      { ids: slice },
      { persistKey: `airings:${slice.join(',')}`, ttlMs: ANILIST_DAILY_TTL_MS },
    );
    for (const m of data.Page?.media || []) {
      result.set(m.id, m);
    }
  }
  return result;
}

export async function batchRefreshMangaMetadata(
  ids: number[],
): Promise<Map<number, AniListMedia>> {
  const result = new Map<number, AniListMedia>();
  const sorted = [...new Set(ids)]
    .filter((n) => Number.isSafeInteger(n) && n > 0)
    .sort((a, b) => a - b);

  for (let i = 0; i < sorted.length; i += 25) {
    const slice = sorted.slice(i, i + 25);
    try {
      const data = await anilistQuery<{ Page?: { media?: AniListMedia[] } }>(
        `query($ids:[Int]){
          Page(perPage:25){
            media(id_in:$ids,type:MANGA){
              ${MANGA_FIELDS}
            }
          }
        }`,
        { ids: slice },
        { persistKey: `manga-meta:${slice.join(',')}`, ttlMs: ANILIST_DAILY_TTL_MS },
      );
      for (const m of data.Page?.media || []) {
        result.set(m.id, m);
      }
    } catch (err) {
      if (result.size > 0 && isRateLimitError(err)) {
        break;
      }
      if (result.size === 0) {
        throw err;
      }
      break;
    }
  }
  return result;
}

export function extractCachedStaffByMediaId(): Map<number, NonNullable<AniListMedia['staff']>> {
  const map = new Map<number, NonNullable<AniListMedia['staff']>>();
  const store = readPersistedQueryCache();
  const nowMs = Date.now();
  for (const [key, entry] of Object.entries(store)) {
    if (!entry || typeof entry !== 'object' || Number(entry.expiresAt) <= nowMs) continue;
    const data = entry.data as Record<string, unknown> | undefined;
    if (!data) continue;
    if (key.startsWith('dossier:MANGA:')) {
      const media = data.Media as AniListMedia | undefined;
      if (media?.id && media.staff?.edges?.length) {
        map.set(media.id, media.staff);
      }
    } else if (key.startsWith('manga-meta:')) {
      const page = data.Page as { media?: AniListMedia[] } | undefined;
      for (const media of page?.media || []) {
        if (media?.id && media.staff?.edges?.length) {
          const prev = map.get(media.id);
          if (!prev || (media.staff.edges.length > (prev.edges?.length || 0))) {
            map.set(media.id, media.staff);
          }
        }
      }
    }
  }
  return map;
}

export interface CachedAnimeExternalMeta {
  externalLinks?: AniListMedia['externalLinks'];
  relations?: AniListMedia['relations'];
  expiresAt: number;
}

export const ANIME_EXTERNAL_META_STORAGE_KEY = 'atlasAnimeExternalMetaV1';
const ANIME_EXTERNAL_META_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function readCachedAnimeExternalMeta(): Record<number, CachedAnimeExternalMeta> {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = JSON.parse(localStorage.getItem(ANIME_EXTERNAL_META_STORAGE_KEY) || '{}');
    if (!raw || typeof raw !== 'object') return {};
    const now = Date.now();
    const out: Record<number, CachedAnimeExternalMeta> = {};
    for (const [k, v] of Object.entries(raw as Record<string, CachedAnimeExternalMeta>)) {
      const id = Number(k);
      if (!Number.isSafeInteger(id) || id <= 0 || !v || typeof v !== 'object') continue;
      if (Number(v.expiresAt) > now) {
        out[id] = v;
      }
    }
    return out;
  } catch {
    return {};
  }
}

function writeCachedAnimeExternalMeta(store: Record<number, CachedAnimeExternalMeta>): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(ANIME_EXTERNAL_META_STORAGE_KEY, JSON.stringify(store));
  } catch {
    // ignore storage quota errors
  }
}

export async function batchFetchAnimeStreamingAndRelations(
  ids: number[],
): Promise<Map<number, CachedAnimeExternalMeta>> {
  const result = new Map<number, CachedAnimeExternalMeta>();
  const store = readCachedAnimeExternalMeta();
  const now = Date.now();
  const missing: number[] = [];

  for (const rawId of [...new Set(ids)]) {
    const id = Number(rawId);
    if (!Number.isSafeInteger(id) || id <= 0) continue;
    const cached = store[id];
    if (cached && Number(cached.expiresAt) > now) {
      result.set(id, cached);
    } else {
      missing.push(id);
    }
  }

  if (!missing.length) return result;
  const sorted = missing.sort((a, b) => a - b);
  let dirty = false;

  for (let i = 0; i < sorted.length; i += 50) {
    const slice = sorted.slice(i, i + 50);
    try {
      const data = await anilistQuery<{ Page?: { media?: AniListMedia[] } }>(
        `query($ids:[Int]){
          Page(perPage:50){
            media(id_in:$ids,type:ANIME){
              id
              externalLinks{url site type}
              relations{edges{relationType node{id type format}}}
            }
          }
        }`,
        { ids: slice },
        { persistKey: `anime-ext-meta:v1:${slice.join(',')}`, ttlMs: ANIME_EXTERNAL_META_TTL_MS },
      );
      const seen = new Set<number>();
      for (const m of data.Page?.media || []) {
        if (!m?.id) continue;
        seen.add(m.id);
        const entry: CachedAnimeExternalMeta = {
          externalLinks: Array.isArray(m.externalLinks) ? m.externalLinks : [],
          relations: m.relations,
          expiresAt: Date.now() + ANIME_EXTERNAL_META_TTL_MS,
        };
        store[m.id] = entry;
        result.set(m.id, entry);
        dirty = true;
      }
      for (const reqId of slice) {
        if (!seen.has(reqId)) {
          const empty: CachedAnimeExternalMeta = {
            externalLinks: [],
            expiresAt: Date.now() + 24 * 60 * 60 * 1000,
          };
          store[reqId] = empty;
          result.set(reqId, empty);
          dirty = true;
        }
      }
    } catch (err) {
      if (isRateLimitError(err) || result.size > 0) {
        break;
      }
      throw err;
    }
  }

  if (dirty) {
    writeCachedAnimeExternalMeta(store);
  }
  return result;
}

const ANILIST_STAFF_DOSSIER_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const STAFF_DOSSIER_QUERY = `
  query AtlasStaffDossier($id: Int!) {
    Staff(id: $id) {
      id
      name {
        full
        native
      }
      description(asHtml: false)
      image {
        large
        medium
      }
      siteUrl
      primaryOccupations
      homeTown
      staffMedia(page: 1, perPage: 48, sort: [START_DATE_DESC, POPULARITY_DESC]) {
        edges {
          staffRole
          node {
            id
            type
            format
            averageScore
            siteUrl
            seasonYear
            startDate {
              year
            }
            coverImage {
              large
              medium
            }
            title {
              romaji
              english
              native
            }
          }
        }
      }
    }
  }
`;

const STUDIO_CATALOG_QUERY = `
  query StudioCatalog($search: String!, $page: Int!, $perPage: Int!) {
    Studio(search: $search) {
      id
      name
      isAnimationStudio
      favourites
      siteUrl
      media(page: $page, perPage: $perPage, sort: POPULARITY_DESC) {
        pageInfo {
          hasNextPage
          currentPage
          lastPage
          total
        }
        nodes {
          id
          type
          format
          seasonYear
          averageScore
          episodes
          siteUrl
          startDate {
            year
          }
          coverImage {
            large
            medium
          }
          title {
            romaji
            english
            native
          }
        }
      }
    }
  }
`;

const STAFF_SEARCH_QUERY = `
  query StaffSearch($search: String!, $perPage: Int!) {
    Page(page: 1, perPage: $perPage) {
      staff(search: $search, sort: FAVOURITES_DESC) {
        id
        name {
          full
          native
        }
        primaryOccupations
        image {
          medium
          large
        }
      }
    }
  }
`;

export interface AniListStudioCatalogItem {
  id: number;
  title: string;
  format: string | null;
  year: number | null;
  averageScore: number | null;
  episodes: number | null;
  coverUrl: string | null;
  siteUrl: string | null;
}

export interface AniListStudioCatalogResult {
  id: number;
  name: string;
  isAnimationStudio: boolean;
  favourites: number;
  siteUrl: string | null;
  hasNextPage: boolean;
  currentPage: number;
  lastPage: number | null;
  total: number;
  isTotalEstimated?: boolean;
  items: AniListStudioCatalogItem[];
}

export async function fetchAniListStudioCatalog(
  studioName: string,
  page = 1,
  perPage = 50,
): Promise<AniListStudioCatalogResult | null> {
  const cleanName = studioName.trim();
  if (!cleanName) return null;
  const safePage = Math.max(1, Math.trunc(page));
  const safePerPage = Math.min(50, Math.max(1, Math.trunc(perPage)));
  const data = await anilistQuery<{
    Studio?: {
      id?: number;
      name?: string;
      isAnimationStudio?: boolean;
      favourites?: number;
      siteUrl?: string | null;
      media?: {
        pageInfo?: {
          hasNextPage?: boolean;
          currentPage?: number | null;
          lastPage?: number | null;
          total?: number | null;
        } | null;
        nodes?: Array<{
          id?: number;
          format?: string | null;
          seasonYear?: number | null;
          averageScore?: number | null;
          episodes?: number | null;
          siteUrl?: string | null;
          startDate?: { year?: number | null } | null;
          coverImage?: { large?: string | null; medium?: string | null } | null;
          title?: { romaji?: string | null; english?: string | null; native?: string | null } | null;
        } | null> | null;
      } | null;
    } | null;
  }>(
    STUDIO_CATALOG_QUERY,
    { search: cleanName, page: safePage, perPage: safePerPage },
    {
      persistKey: `studio-catalog:v2:${cleanName.toLowerCase()}:p${safePage}:pp${safePerPage}`,
      ttlMs: ANILIST_STAFF_DOSSIER_TTL_MS,
    },
  );
  const studio = data?.Studio;
  if (!studio?.id || !studio.name) return null;
  const nodes = studio.media?.nodes || [];
  const items: AniListStudioCatalogItem[] = [];
  const seenIds = new Set<number>();
  for (const node of nodes) {
    if (!node?.id || seenIds.has(node.id)) continue;
    seenIds.add(node.id);
    const title =
      node.title?.english?.trim() ||
      node.title?.romaji?.trim() ||
      node.title?.native?.trim() ||
      `Anime #${node.id}`;
    items.push({
      id: node.id,
      title,
      format: node.format ?? null,
      year: node.seasonYear ?? node.startDate?.year ?? null,
      averageScore: typeof node.averageScore === 'number' ? node.averageScore : null,
      episodes: typeof node.episodes === 'number' ? node.episodes : null,
      coverUrl: node.coverImage?.large || node.coverImage?.medium || null,
      siteUrl: node.siteUrl ?? null,
    });
  }
  const pageInfo = studio.media?.pageInfo;
  const hasNextPage = Boolean(pageInfo?.hasNextPage);
  const reportedTotal =
    typeof pageInfo?.total === 'number' && pageInfo.total > 0 ? pageInfo.total : null;
  const reportedLastPage =
    typeof pageInfo?.lastPage === 'number' && pageInfo.lastPage > 0 ? pageInfo.lastPage : null;
  const isTotalEstimated = reportedTotal === null || (hasNextPage && reportedTotal <= items.length);
  const total = isTotalEstimated
    ? Math.max(items.length, reportedTotal ?? 0, hasNextPage ? safePage * safePerPage + 1 : items.length)
    : reportedTotal;

  return {
    id: studio.id,
    name: studio.name,
    isAnimationStudio: Boolean(studio.isAnimationStudio),
    favourites: typeof studio.favourites === 'number' ? studio.favourites : 0,
    siteUrl: studio.siteUrl ?? null,
    hasNextPage,
    currentPage: typeof pageInfo?.currentPage === 'number' ? pageInfo.currentPage : safePage,
    lastPage: reportedLastPage,
    total,
    isTotalEstimated,
    items,
  };
}

export interface AniListStudioAggregatedCatalog extends AniListStudioCatalogResult {
  loadedPages: number;
  nextPageToFetch: number | null;
}

export async function fetchAllAniListStudioCatalog(
  studioName: string,
  options: {
    startPage?: number;
    maxPages?: number;
    perPage?: number;
    existing?: AniListStudioAggregatedCatalog | null;
  } = {},
): Promise<AniListStudioAggregatedCatalog | null> {
  const startPage = Math.max(1, Math.trunc(options.startPage ?? 1));
  const maxPages = Math.min(10, Math.max(1, Math.trunc(options.maxPages ?? 6)));
  const perPage = Math.min(50, Math.max(1, Math.trunc(options.perPage ?? 50)));

  const items: AniListStudioCatalogItem[] = [...(options.existing?.items || [])];
  const seenIds = new Set<number>(items.map((item) => item.id));
  let base: AniListStudioCatalogResult | null = options.existing ?? null;
  let page = startPage;
  let fetchedPages = 0;
  let hasNextPage = false;

  while (fetchedPages < maxPages) {
    const res = await fetchAniListStudioCatalog(studioName, page, perPage);
    if (!res) break;
    base = res;
    fetchedPages += 1;
    let added = 0;
    for (const item of res.items) {
      if (seenIds.has(item.id)) continue;
      seenIds.add(item.id);
      items.push(item);
      added += 1;
    }
    hasNextPage = res.hasNextPage;
    if (!hasNextPage || (res.items.length === 0) || (added === 0 && !res.hasNextPage)) {
      hasNextPage = false;
      break;
    }
    page += 1;
  }

  if (!base) return null;
  const authoritativeTotal =
    !base.isTotalEstimated && base.total >= items.length
      ? base.total
      : hasNextPage
        ? Math.max(items.length + 1, base.total)
        : items.length;

  return {
    ...base,
    items,
    total: authoritativeTotal,
    isTotalEstimated: hasNextPage && base.isTotalEstimated,
    hasNextPage,
    loadedPages: (options.existing?.loadedPages ?? 0) + fetchedPages,
    nextPageToFetch: hasNextPage ? page : null,
  };
}

export async function searchAniListStaff(
  query: string,
  perPage = 6,
): Promise<Array<{ id: number; name: string; role: string; photoUrl: string | null }>> {
  const clean = query.trim();
  if (clean.length < 3) return [];
  const data = await anilistQuery<{
    Page?: {
      staff?: Array<{
        id?: number;
        name?: { full?: string | null; native?: string | null } | null;
        primaryOccupations?: Array<string | null> | null;
        image?: { medium?: string | null; large?: string | null } | null;
      } | null> | null;
    } | null;
  }>(
    STAFF_SEARCH_QUERY,
    { search: clean, perPage: Math.min(12, Math.max(1, perPage)) },
    {
      persistKey: `staff-search:v1:${clean.toLowerCase()}`,
      ttlMs: ANILIST_STAFF_DOSSIER_TTL_MS,
    },
  );
  const staff = data?.Page?.staff || [];
  return staff
    .filter((s): s is NonNullable<typeof s> & { id: number } => Boolean(s?.id && s?.name?.full?.trim()))
    .map((s) => ({
      id: s.id,
      name: s.name!.full!.trim(),
      role: (s.primaryOccupations || []).filter(Boolean).slice(0, 2).join(', ') || 'Equipe criativa',
      photoUrl: s.image?.medium || s.image?.large || null,
    }));
}

export async function fetchAniListStaffDossier(
  staffId: number,
  options: { skipCache?: boolean } = {},
): Promise<AniListStaffDossier | null> {
  if (!Number.isFinite(staffId) || staffId <= 0) return null;
  const cleanId = Math.trunc(staffId);

  const data = await anilistQuery<{
    Staff?: {
      id?: number;
      name?: { full?: string | null; native?: string | null } | null;
      description?: string | null;
      image?: { large?: string | null; medium?: string | null } | null;
      siteUrl?: string | null;
      primaryOccupations?: Array<string | null> | null;
      homeTown?: string | null;
      staffMedia?: {
        edges?: Array<{
          staffRole?: string | null;
          node?: {
            id?: number;
            type?: MediaType;
            format?: string | null;
            averageScore?: number | null;
            siteUrl?: string | null;
            seasonYear?: number | null;
            startDate?: { year?: number | null } | null;
            coverImage?: { large?: string | null; medium?: string | null } | null;
            title?: { romaji?: string | null; english?: string | null; native?: string | null } | null;
          } | null;
        } | null> | null;
      } | null;
    } | null;
  }>(
    STAFF_DOSSIER_QUERY,
    { id: cleanId },
    {
      persistKey: `staff-dossier:v1:${cleanId}`,
      ttlMs: ANILIST_STAFF_DOSSIER_TTL_MS,
      skipCache: options.skipCache,
    },
  );

  const staff = data?.Staff;
  if (!staff?.id) return null;

  const seen = new Set<string>();
  const credits: AniListStaffCreditItem[] = [];
  for (const edge of staff.staffMedia?.edges ?? []) {
    const node = edge?.node;
    if (!node?.id || !node.type) continue;
    const key = `${node.type}:${node.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const title =
      node.title?.english?.trim() ||
      node.title?.romaji?.trim() ||
      node.title?.native?.trim() ||
      `#${node.id}`;
    credits.push({
      id: node.id,
      type: node.type,
      title,
      year: node.seasonYear ?? node.startDate?.year ?? null,
      format: node.format ?? null,
      coverUrl: node.coverImage?.large ?? node.coverImage?.medium ?? null,
      averageScore: typeof node.averageScore === 'number' ? node.averageScore : null,
      staffRole: edge?.staffRole ?? null,
      siteUrl: node.siteUrl ?? null,
    });
  }

  return {
    id: staff.id,
    name: staff.name?.full?.trim() || staff.name?.native?.trim() || `Staff #${staff.id}`,
    nativeName: staff.name?.native ?? null,
    description: staff.description ?? null,
    imageUrl: staff.image?.large ?? staff.image?.medium ?? null,
    siteUrl: staff.siteUrl ?? null,
    primaryOccupations: Array.isArray(staff.primaryOccupations)
      ? staff.primaryOccupations.filter((o): o is string => Boolean(o && o.trim()))
      : [],
    homeTown: staff.homeTown ?? null,
    credits,
  };
}

/**
 * Lê retratos de personagens já cacheados localmente (dossiês `dossier:v2:*` e
 * buscas `avatar-portraits:v1:*`) sem disparar nenhuma chamada de rede ou Supabase.
 */
export function readCachedDossierCharacters(): CachedCharacterPortrait[] {
  if (!hasLocalStorage()) return [];
  const store = readPersistedQueryCache();
  const out: CachedCharacterPortrait[] = [];
  const seen = new Set<string>();
  const now = Date.now();

  const registerMedia = (media: {
    id?: number | null;
    type?: string | null;
    title?: { english?: string | null; romaji?: string | null; native?: string | null } | null;
    characters?: {
      edges?: Array<{
        role?: string | null;
        node?: {
          id?: number | null;
          name?: { full?: string | null } | null;
          image?: { large?: string | null; medium?: string | null } | null;
        } | null;
      } | null> | null;
    } | null;
  } | null | undefined) => {
    if (!media?.id || (media.type !== 'ANIME' && media.type !== 'MANGA')) return;
    const mediaTitle =
      media.title?.english?.trim() ||
      media.title?.romaji?.trim() ||
      media.title?.native?.trim() ||
      '';
    for (const edge of media.characters?.edges || []) {
      const node = edge?.node;
      const imageUrl = String(node?.image?.large || node?.image?.medium || '').trim();
      const name = String(node?.name?.full || '').trim();
      if (!name || !imageUrl) continue;
      const key = `${media.type}:${media.id}:${node?.id || name}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        id: node?.id || name,
        name,
        imageUrl,
        role: String(edge?.role || 'SUPPORTING').toUpperCase(),
        mediaId: media.id,
        mediaType: media.type,
        mediaTitle,
      });
    }
  };

  for (const [key, entry] of Object.entries(store)) {
    if (!entry || typeof entry !== 'object') continue;
    if (!Number.isFinite(entry.expiresAt) || entry.expiresAt <= now) continue;
    if (key.startsWith('dossier:v2:')) {
      const payload = entry.data as { Media?: Parameters<typeof registerMedia>[0] } | null;
      registerMedia(payload?.Media);
    } else if (key.startsWith('avatar-portraits:v1:')) {
      const payload = entry.data as Record<string, Parameters<typeof registerMedia>[0]> | null;
      if (payload && typeof payload === 'object') {
        for (const media of Object.values(payload)) {
          registerMedia(media);
        }
      }
    }
  }

  return out;
}

/**
 * Busca retratos de protagonistas (`MAIN`) em uma única query GraphQL com aliases
 * (respeitando fila serializada, cooldown 429 e cache local de 7 dias).
 */
export async function fetchBatchMainCharacters(
  items: Array<{ id: number; type: 'ANIME' | 'MANGA' }>,
): Promise<CachedCharacterPortrait[]> {
  const unique: Array<{ id: number; type: 'ANIME' | 'MANGA' }> = [];
  const seen = new Set<string>();
  for (const item of items) {
    if (!Number.isFinite(item.id) || item.id <= 0) continue;
    const k = `${item.type}:${item.id}`;
    if (seen.has(k)) continue;
    seen.add(k);
    unique.push(item);
    if (unique.length >= 12) break;
  }
  if (unique.length === 0) return [];

  const sig = unique
    .map((x) => `${x.type[0]}${x.id}`)
    .sort()
    .join('-');

  const fields = unique
    .map(
      (item, idx) =>
        `m${idx}: Media(id:${Math.trunc(item.id)},type:${item.type}){id type title{english romaji native} characters(perPage:4,sort:[ROLE,FAVOURITES_DESC]){edges{role node{id name{full} image{large medium}}}}}`,
    )
    .join('\n');

  const data = await anilistQuery<
    Record<
      string,
      {
        id?: number;
        type?: 'ANIME' | 'MANGA';
        title?: { english?: string | null; romaji?: string | null; native?: string | null } | null;
        characters?: {
          edges?: Array<{
            role?: string | null;
            node?: {
              id?: number | null;
              name?: { full?: string | null } | null;
              image?: { large?: string | null; medium?: string | null } | null;
            } | null;
          } | null> | null;
        } | null;
      } | null
    >
  >(
    `query{\n${fields}\n}`,
    {},
    { persistKey: `avatar-portraits:v1:${sig}`, ttlMs: 7 * ANILIST_DAILY_TTL_MS },
  );

  const out: CachedCharacterPortrait[] = [];
  for (const media of Object.values(data || {})) {
    if (!media?.id || (media.type !== 'ANIME' && media.type !== 'MANGA')) continue;
    const mediaTitle =
      media.title?.english?.trim() ||
      media.title?.romaji?.trim() ||
      media.title?.native?.trim() ||
      '';
    for (const edge of media.characters?.edges || []) {
      const node = edge?.node;
      const imageUrl = String(node?.image?.large || node?.image?.medium || '').trim();
      const name = String(node?.name?.full || '').trim();
      if (!name || !imageUrl) continue;
      out.push({
        id: node?.id || name,
        name,
        imageUrl,
        role: String(edge?.role || 'SUPPORTING').toUpperCase(),
        mediaId: media.id,
        mediaType: media.type,
        mediaTitle,
      });
    }
  }
  return out;
}

export async function fetchSeasonalUpcomingAnime(
  season: 'WINTER' | 'SPRING' | 'SUMMER' | 'FALL',
  year: number,
  options: {
    page?: number;
    perPage?: number;
    onlyFuture?: boolean;
    skipCache?: boolean;
  } = {},
): Promise<{ items: AniListMedia[]; hasNextPage: boolean }> {
  const page = Math.max(1, Math.trunc(options.page || 1));
  const perPage = Math.min(50, Math.max(6, Math.trunc(options.perPage || 24)));
  const statusClause = options.onlyFuture ? ', status: NOT_YET_RELEASED' : '';
  const query = `query($season: MediaSeason, $year: Int, $page: Int, $perPage: Int) {
    Page(page: $page, perPage: $perPage) {
      pageInfo { hasNextPage }
      media(type: ANIME, season: $season, seasonYear: $year${statusClause}, sort: [POPULARITY_DESC], isAdult: false) {
        id
        type
        title { english romaji native }
        synonyms
        coverImage { extraLarge large medium }
        bannerImage
        description(asHtml: false)
        format
        status
        episodes
        seasonYear
        startDate { year month day }
        nextAiringEpisode { episode airingAt }
        genres
        averageScore
        popularity
        siteUrl
        studios(isMain: true) { nodes { name isAnimationStudio } }
      }
    }
  }`;

  const data = await anilistQuery<{
    Page?: {
      pageInfo?: { hasNextPage?: boolean } | null;
      media?: AniListMedia[] | null;
    } | null;
  }>(
    query,
    { season, year, page, perPage },
    {
      persistKey: `seasonal-upcoming:v1:${season}:${year}:${options.onlyFuture ? 'future' : 'all'}:${page}`,
      ttlMs: 30 * 60 * 1000,
      skipCache: options.skipCache,
    },
  );
  return {
    items: (data?.Page?.media || []).filter((m): m is AniListMedia => Boolean(m?.id)),
    hasNextPage: Boolean(data?.Page?.pageInfo?.hasNextPage),
  };
}
