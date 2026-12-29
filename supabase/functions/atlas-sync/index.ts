import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.57.4';

const ANILIST_ENDPOINT = 'https://graphql.anilist.co';
const DAILY_TTL_MS = 24 * 60 * 60 * 1000;
const ADMIN_USERS_EDGE_CACHE_TTL_MS = 60_000;
const ADMIN_USERS_SUMMARY_CACHE_KEY = 'admin:users-summary:v1';
const ADMIN_USERS_SUMMARY_CACHE_TTL_MS = 5 * 60_000;
let adminUsersEdgeCache: {
  fetchedAt: number;
  payload: Record<string, unknown>;
} | null = null;

function resolveCorsOrigin(req: Request): string {
  const origin = req.headers.get('origin') || '';
  if (
    /^https:\/\/([a-z0-9-]+\.)?(mjohlnir\.github\.io|usercontent\.goog|aistudio\.google\.com|web\.app|firebaseapp\.com)$/i.test(
      origin,
    ) ||
    /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)
  ) {
    return origin;
  }
  return 'https://mjohlnir.github.io';
}

function corsHeaders(req: Request): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': resolveCorsOrigin(req),
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  };
}

function constantTimeEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let lastAniListCallAt = 0;
async function queryAniList<T = Record<string, unknown>>(
  query: string,
  variables: Record<string, unknown> = {},
): Promise<T> {
  const gap = Math.max(0, 2100 - (Date.now() - lastAniListCallAt));
  if (gap > 0) await sleep(gap);

  for (let attempt = 0; attempt < 2; attempt++) {
    lastAniListCallAt = Date.now();
    const res = await fetch(ANILIST_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'User-Agent': 'MangaAtlas-EdgeSync/1.0',
      },
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(15000),
    });

    if (res.status === 429) {
      const retryAfter = Number(res.headers.get('retry-after')) || 20;
      if (attempt === 0 && retryAfter <= 10) {
        await sleep(retryAfter * 1000);
        continue;
      }
      throw new Error(`AniList 429: aguarde ${retryAfter}s.`);
    }

    const json = await res.json().catch(() => null);
    if (!res.ok || json?.errors?.length || !json?.data) {
      const msg = Array.isArray(json?.errors)
        ? json.errors.map((e: { message?: string }) => e.message).join('; ')
        : `AniList HTTP ${res.status}`;
      throw new Error(msg);
    }
    return json.data as T;
  }
  throw new Error('AniList query failed');
}

function convertScoreToTen(raw: unknown, scoreFormat: string | null): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  let n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return null;
  if (scoreFormat === 'POINT_100' || (scoreFormat === 'POINT_10_DECIMAL' && n > 10)) n /= 10;
  else if (scoreFormat === 'POINT_5') n *= 2;
  else if (scoreFormat === 'POINT_3') n = (n / 3) * 10;
  else if (n > 10 && n <= 100) n /= 10;
  if (n > 10) return null;
  return Math.round(n * 100) / 100;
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

const ANIME_FIELDS = `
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

const LIST_STATUS_RANK: Record<string, number> = {
  COMPLETED: 5,
  REPEATING: 5,
  CURRENT: 4,
  PAUSED: 3,
  DROPPED: 2,
  PLANNING: 1,
};

type FuzzyDateLike = { year?: number | null; month?: number | null; day?: number | null } | null | undefined;

function fuzzyDateScore(d: FuzzyDateLike): number {
  if (!d || typeof d !== 'object') return 0;
  let score = 0;
  if (Number(d.year) > 0) score += 4;
  if (Number(d.month) > 0) score += 2;
  if (Number(d.day) > 0) score += 1;
  return score;
}

function mergeFuzzyDates(existing: FuzzyDateLike, incoming: FuzzyDateLike): FuzzyDateLike {
  const exScore = fuzzyDateScore(existing);
  const inScore = fuzzyDateScore(incoming);
  if (inScore === 0 && exScore === 0) return incoming ?? existing ?? null;
  if (inScore > exScore) return incoming;
  if (exScore > inScore) return existing;
  return incoming ?? existing ?? null;
}

function extractSourceList(payload: Record<string, unknown> | null | undefined, fallback?: string): string[] {
  const set = new Set<string>();
  if (payload && Array.isArray(payload.sources)) {
    for (const s of payload.sources) {
      if (typeof s === 'string' && s.trim()) set.add(s.trim().toLowerCase());
    }
  }
  if (payload && typeof payload.source === 'string' && payload.source.trim()) {
    set.add(payload.source.trim().toLowerCase());
  }
  if (fallback) set.add(fallback);
  return [...set];
}

function mediaRichnessScore(m: Record<string, unknown> | null | undefined): number {
  if (!m || typeof m !== 'object') return 0;
  let score = 0;
  const staffEdges = (m.staff as { edges?: unknown[] } | undefined)?.edges;
  if (Array.isArray(staffEdges) && staffEdges.length > 0) score += 10 + Math.min(10, staffEdges.length);
  if (Array.isArray(m.genres) && m.genres.length > 0) score += 3;
  if (Array.isArray(m.tags) && m.tags.length > 0) score += 3;
  if (typeof m.description === 'string' && m.description.trim().length > 20) score += 4;
  if (m.coverImage && typeof m.coverImage === 'object') score += 2;
  if (typeof m.bannerImage === 'string' && m.bannerImage.trim()) score += 2;
  if (Number(m.chapters) > 0 || Number(m.episodes) > 0) score += 2;
  return score;
}

function mergeLibraryMedia(
  existingMedia: Record<string, unknown> | null | undefined,
  incomingMedia: Record<string, unknown> | null | undefined,
): Record<string, unknown> {
  const ex = existingMedia && typeof existingMedia === 'object' ? existingMedia : {};
  const inc = incomingMedia && typeof incomingMedia === 'object' ? incomingMedia : {};
  const preferIncoming = mediaRichnessScore(inc) >= mediaRichnessScore(ex);
  const base = preferIncoming ? { ...ex, ...inc } : { ...inc, ...ex };

  const exStaff = (ex.staff as { edges?: unknown[] } | undefined)?.edges;
  const inStaff = (inc.staff as { edges?: unknown[] } | undefined)?.edges;
  if ((inStaff?.length || 0) >= (exStaff?.length || 0) && inStaff?.length) {
    base.staff = inc.staff;
  } else if (exStaff?.length) {
    base.staff = ex.staff;
  }

  if (!Array.isArray(base.genres) || !base.genres.length) {
    base.genres = Array.isArray(inc.genres) && inc.genres.length ? inc.genres : ex.genres;
  }
  if (!Array.isArray(base.tags) || !base.tags.length) {
    base.tags = Array.isArray(inc.tags) && inc.tags.length ? inc.tags : ex.tags;
  }
  if (!base.description || String(base.description).trim().length < 20) {
    base.description = inc.description || ex.description;
  }
  if (!base.bannerImage) {
    base.bannerImage = inc.bannerImage || ex.bannerImage;
  }
  return base;
}

interface ExistingLibraryRow {
  anilist_id: number;
  status?: string | null;
  progress?: number | null;
  personal_score?: number | null;
  payload?: Record<string, unknown> | null;
  updated_at?: string | null;
}

function mergeLibraryEntryRecords(opts: {
  userId: string;
  mediaType: 'MANGA' | 'ANIME';
  anilistId: number;
  existing?: ExistingLibraryRow | null;
  incoming: {
    status: string | null;
    progress: number;
    progressVolumes?: number;
    score: number | null;
    updatedAt?: number | null;
    notes?: string | null;
    startedAt?: FuzzyDateLike;
    completedAt?: FuzzyDateLike;
    media: Record<string, unknown>;
    payloadExtra?: Record<string, unknown>;
    source: 'anilist' | 'myanimelist';
  };
  nowIso: string;
}): { row: Record<string, unknown>; merged: boolean } {
  const { existing, incoming } = opts;
  if (!existing) {
    return {
      merged: false,
      row: {
        user_id: opts.userId,
        media_type: opts.mediaType,
        anilist_id: opts.anilistId,
        status: incoming.status,
        progress: incoming.progress,
        personal_score: incoming.score,
        payload: {
          ...(incoming.payloadExtra || {}),
          status: incoming.status,
          progress: incoming.progress,
          progressVolumes: incoming.progressVolumes ?? 0,
          score: incoming.score ?? 0,
          updatedAt: incoming.updatedAt ?? null,
          notes: incoming.notes ?? null,
          startedAt: incoming.startedAt ?? null,
          completedAt: incoming.completedAt ?? null,
          source: incoming.source,
          sources: [incoming.source],
          media: incoming.media,
        },
        updated_at: opts.nowIso,
      },
    };
  }

  const exPayload = (existing.payload || {}) as Record<string, unknown>;
  const exProgress = Math.max(0, Math.round(Number(existing.progress ?? exPayload.progress ?? 0) || 0));
  const inProgress = Math.max(0, Math.round(Number(incoming.progress) || 0));
  const exVolumes = Math.max(0, Math.round(Number(exPayload.progressVolumes ?? 0) || 0));
  const inVolumes = Math.max(0, Math.round(Number(incoming.progressVolumes ?? 0) || 0));

  const exScoreRaw = Number(existing.personal_score ?? exPayload.score ?? 0);
  const exScore = Number.isFinite(exScoreRaw) && exScoreRaw > 0 ? exScoreRaw : null;
  const inScoreRaw = Number(incoming.score ?? 0);
  const inScore = Number.isFinite(inScoreRaw) && inScoreRaw > 0 ? inScoreRaw : null;

  const exUpdated = Number(exPayload.updatedAt) || 0;
  const inUpdated = Number(incoming.updatedAt) || 0;
  const incomingIsNewer = inUpdated > 0 && inUpdated >= exUpdated;

  const exStatus = String(existing.status ?? exPayload.status ?? '').trim() || null;
  const inStatus = incoming.status;
  const exRank = exStatus ? LIST_STATUS_RANK[exStatus] ?? 0 : 0;
  const inRank = inStatus ? LIST_STATUS_RANK[inStatus] ?? 0 : 0;

  let chosenStatus = inStatus ?? exStatus;
  if (inProgress > exProgress) {
    chosenStatus = inStatus ?? exStatus;
  } else if (exProgress > inProgress) {
    chosenStatus = exStatus ?? inStatus;
  } else if (exRank > inRank) {
    chosenStatus = exStatus;
  } else if (inRank > exRank) {
    chosenStatus = inStatus;
  } else {
    chosenStatus = incomingIsNewer ? (inStatus ?? exStatus) : (exStatus ?? inStatus);
  }

  const chosenProgress = Math.max(exProgress, inProgress);
  const chosenVolumes = Math.max(exVolumes, inVolumes);
  const chosenScore =
    inScore !== null && exScore !== null
      ? incomingIsNewer
        ? inScore
        : exScore
      : inScore ?? exScore ?? null;
  const chosenNotes =
    typeof incoming.notes === 'string' && incoming.notes.trim()
      ? incoming.notes
      : typeof exPayload.notes === 'string' && exPayload.notes.trim()
        ? exPayload.notes
        : null;
  const chosenStartedAt = mergeFuzzyDates(exPayload.startedAt as FuzzyDateLike, incoming.startedAt);
  const chosenCompletedAt = mergeFuzzyDates(exPayload.completedAt as FuzzyDateLike, incoming.completedAt);
  const maxUpdated = Math.max(exUpdated, inUpdated);
  const chosenUpdatedAt = maxUpdated > 0 ? maxUpdated : null;
  const sources = [
    ...new Set([
      ...extractSourceList(exPayload, 'anilist'),
      incoming.source,
    ]),
  ];
  const mergedMedia = mergeLibraryMedia(
    exPayload.media as Record<string, unknown> | undefined,
    incoming.media,
  );

  return {
    merged: true,
    row: {
      user_id: opts.userId,
      media_type: opts.mediaType,
      anilist_id: opts.anilistId,
      status: chosenStatus,
      progress: chosenProgress,
      personal_score: chosenScore,
      payload: {
        ...exPayload,
        ...(incoming.payloadExtra || {}),
        status: chosenStatus,
        progress: chosenProgress,
        progressVolumes: chosenVolumes,
        score: chosenScore ?? 0,
        updatedAt: chosenUpdatedAt,
        notes: chosenNotes,
        startedAt: chosenStartedAt,
        completedAt: chosenCompletedAt,
        source: incoming.source,
        sources,
        media: mergedMedia,
      },
      updated_at: opts.nowIso,
    },
  };
}

async function syncUserCollection(
  admin: SupabaseClient,
  userId: string,
  username: string,
  mediaType: 'MANGA' | 'ANIME',
): Promise<{ synced: number; removed: number; merged: number }> {
  const uRes = await queryAniList<{
    User?: { id: number; mediaListOptions?: { scoreFormat?: string } };
  }>(`query($name:String){User(name:$name){id mediaListOptions{scoreFormat}}}`, { name: username });

  if (!uRes.User?.id) throw new Error('Usuário AniList não encontrado.');
  const scoreFormat = uRes.User.mediaListOptions?.scoreFormat || null;
  const fields = mediaType === 'MANGA' ? MANGA_FIELDS : ANIME_FIELDS;
  const entries: Array<Record<string, unknown>> = [];

  for (let page = 1; page <= 50; page++) {
    const data = await queryAniList<{
      Page?: { pageInfo?: { hasNextPage?: boolean }; mediaList?: Array<Record<string, unknown>> };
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
    );
    const batch = data.Page?.mediaList || [];
    entries.push(...batch);
    if (!data.Page?.pageInfo?.hasNextPage) break;
  }

  const { data: existingRows, error: existingErr } = await admin
    .from('library_entries')
    .select('anilist_id,status,progress,personal_score,payload,updated_at')
    .eq('user_id', userId)
    .eq('media_type', mediaType);

  if (existingErr) {
    throw existingErr;
  }

  const existingById = new Map<number, ExistingLibraryRow>();
  for (const row of existingRows || []) {
    const r = row as ExistingLibraryRow;
    existingById.set(Number(r.anilist_id), r);
  }

  const nowIso = new Date().toISOString();
  let mergedCount = 0;
  const rows = entries
    .map((e) => {
      const m = e.media as Record<string, unknown> | undefined;
      const id = Number(m?.id);
      if (!Number.isSafeInteger(id) || id <= 0) return null;
      const score = convertScoreToTen(e.score, scoreFormat);
      const progress = Math.max(0, Math.round(Number(e.progress) || 0));
      const existing = existingById.get(id);
      const result = mergeLibraryEntryRecords({
        userId,
        mediaType,
        anilistId: id,
        existing,
        incoming: {
          status: (e.status as string | null) ?? null,
          progress,
          progressVolumes: Math.max(0, Math.round(Number(e.progressVolumes) || 0)),
          score,
          updatedAt: Number(e.updatedAt) || null,
          notes: typeof e.notes === 'string' ? e.notes : null,
          startedAt: e.startedAt as FuzzyDateLike,
          completedAt: e.completedAt as FuzzyDateLike,
          media: m || {},
          payloadExtra: { ...e },
          source: 'anilist',
        },
        nowIso,
      });
      if (result.merged) mergedCount++;
      return result.row;
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  const keptIds = new Set(rows.map((r) => Number(r.anilist_id)));
  const staleIds = (existingRows || [])
    .filter((r: ExistingLibraryRow) => {
      const id = Number(r.anilist_id);
      if (!Number.isFinite(id) || keptIds.has(id)) return false;
      const sources = extractSourceList(r.payload);
      // Preserve entries imported from MyAnimeList so AniList sync never deletes them
      return !sources.includes('myanimelist');
    })
    .map((r: ExistingLibraryRow) => Number(r.anilist_id));

  for (let i = 0; i < rows.length; i += 100) {
    const { error: upsertErr } = await admin.from('library_entries').upsert(rows.slice(i, i + 100), {
      onConflict: 'user_id,media_type,anilist_id',
    });
    if (upsertErr) {
      throw upsertErr;
    }
  }

  let removed = 0;
  if (staleIds.length > 0 && rows.length > 0) {
    for (let i = 0; i < staleIds.length; i += 75) {
      const slice = staleIds.slice(i, i + 75);
      const { data: delRows, error: delErr } = await admin
        .from('library_entries')
        .delete()
        .eq('user_id', userId)
        .eq('media_type', mediaType)
        .in('anilist_id', slice)
        .select('anilist_id');
      if (delErr) {
        throw delErr;
      }
      removed += Array.isArray(delRows) ? delRows.length : 0;
    }
  }

  const { error: syncErr } = await admin.from('sync_state').upsert(
    {
      user_id: userId,
      media_type: mediaType,
      last_success: nowIso,
    },
    { onConflict: 'user_id,media_type' },
  );
  if (syncErr) {
    throw syncErr;
  }

  return { synced: rows.length, removed, merged: mergedCount };
}

function mapMalStatusToAniList(rawStatus: unknown): string {
  const s = typeof rawStatus === 'string' ? rawStatus.toLowerCase() : Number(rawStatus);
  if (s === 1 || s === 'watching' || s === 'reading') return 'CURRENT';
  if (s === 2 || s === 'completed') return 'COMPLETED';
  if (s === 3 || s === 'on_hold') return 'PAUSED';
  if (s === 4 || s === 'dropped') return 'DROPPED';
  return 'PLANNING';
}

function parseMalDate(raw: unknown): { year: number | null; month: number | null; day: number | null } {
  if (typeof raw !== 'string') return { year: null, month: null, day: null };
  // MAL XML/load.json uses MM-DD-YY or YYYY-MM-DD
  const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) {
    return { year: Number(iso[1]) || null, month: Number(iso[2]) || null, day: Number(iso[3]) || null };
  }
  const us = raw.match(/^(\d{2})-(\d{2})-(\d{2})$/);
  if (us) {
    const yy = Number(us[3]);
    const year = yy >= 50 ? 1900 + yy : 2000 + yy;
    return { year, month: Number(us[1]) || null, day: Number(us[2]) || null };
  }
  return { year: null, month: null, day: null };
}

interface NormalizedMalRow {
  malId: number;
  status: string;
  progress: number;
  progressVolumes: number;
  score: number | null;
  startedAt: { year: number | null; month: number | null; day: number | null };
  completedAt: { year: number | null; month: number | null; day: number | null };
  title: string;
}

async function fetchMalPublicList(
  username: string,
  mediaType: 'MANGA' | 'ANIME',
): Promise<NormalizedMalRow[]> {
  const listKind = mediaType === 'MANGA' ? 'mangalist' : 'animelist';
  const collected: NormalizedMalRow[] = [];

  for (let offset = 0; offset <= 3000; offset += 300) {
    const url = `https://myanimelist.net/${listKind}/${encodeURIComponent(username)}/load.json?status=7&offset=${offset}`;
    const res = await fetch(url, {
      headers: {
        Accept: 'application/json',
        'User-Agent': 'MangaAtlas-EdgeSync/1.0',
      },
      signal: AbortSignal.timeout(15000),
    });
    if (res.status === 404) {
      throw new Error('Usuário MyAnimeList não encontrado ou lista privada.');
    }
    if (res.status === 400 || res.status === 403) {
      throw new Error('Lista do MyAnimeList está privada ou bloqueada.');
    }
    if (!res.ok) {
      throw new Error(`MyAnimeList HTTP ${res.status}`);
    }
    const batch = (await res.json().catch(() => null)) as Array<Record<string, unknown>> | null;
    if (!Array.isArray(batch) || !batch.length) break;

    for (const item of batch) {
      const malId = Number(mediaType === 'MANGA' ? item.manga_id : item.anime_id);
      if (!Number.isSafeInteger(malId) || malId <= 0) continue;
      const rawScore = Number(item.score);
      const score = Number.isFinite(rawScore) && rawScore > 0 ? Math.min(10, rawScore) : null;
      const progress = Math.max(
        0,
        Math.round(
          Number(mediaType === 'MANGA' ? item.num_read_chapters : item.num_watched_episodes) || 0,
        ),
      );
      const progressVolumes =
        mediaType === 'MANGA' ? Math.max(0, Math.round(Number(item.num_read_volumes) || 0)) : 0;
      const title = String(
        (mediaType === 'MANGA' ? item.manga_title : item.anime_title) || '',
      ).trim();

      collected.push({
        malId,
        status: mapMalStatusToAniList(item.status),
        progress,
        progressVolumes,
        score,
        startedAt: parseMalDate(item.start_date_string),
        completedAt: parseMalDate(item.finish_date_string),
        title,
      });
    }

    if (batch.length < 300) break;
  }

  return collected;
}

async function fetchMalApiV2List(
  username: string,
  mediaType: 'MANGA' | 'ANIME',
  clientId: string,
): Promise<NormalizedMalRow[]> {
  const endpoint = mediaType === 'MANGA' ? 'mangalist' : 'animelist';
  const collected: NormalizedMalRow[] = [];
  let nextUrl: string | null =
    `https://api.myanimelist.net/v2/users/${encodeURIComponent(username)}/${endpoint}?fields=list_status&limit=1000&nsfw=true`;

  for (let page = 0; page < 10 && nextUrl; page++) {
    const res = await fetch(nextUrl, {
      headers: {
        Accept: 'application/json',
        'X-MAL-CLIENT-ID': clientId,
      },
      signal: AbortSignal.timeout(15000),
    });
    if (res.status === 404) {
      throw new Error('Usuário MyAnimeList não encontrado.');
    }
    if (res.status === 403) {
      throw new Error('Lista do MyAnimeList está privada.');
    }
    if (!res.ok) {
      throw new Error(`MyAnimeList API HTTP ${res.status}`);
    }
    const json = (await res.json().catch(() => null)) as {
      data?: Array<{ node?: { id?: number; title?: string }; list_status?: Record<string, unknown> }>;
      paging?: { next?: string };
    } | null;
    const rows = Array.isArray(json?.data) ? json!.data! : [];
    for (const row of rows) {
      const malId = Number(row.node?.id);
      if (!Number.isSafeInteger(malId) || malId <= 0) continue;
      const st = row.list_status || {};
      const rawScore = Number(st.score);
      const score = Number.isFinite(rawScore) && rawScore > 0 ? Math.min(10, rawScore) : null;
      const progress = Math.max(
        0,
        Math.round(
          Number(mediaType === 'MANGA' ? st.num_chapters_read : st.num_episodes_watched) || 0,
        ),
      );
      const progressVolumes =
        mediaType === 'MANGA' ? Math.max(0, Math.round(Number(st.num_volumes_read) || 0)) : 0;

      collected.push({
        malId,
        status: mapMalStatusToAniList(st.status),
        progress,
        progressVolumes,
        score,
        startedAt: parseMalDate(st.start_date),
        completedAt: parseMalDate(st.finish_date),
        title: String(row.node?.title || '').trim(),
      });
    }
    nextUrl = json?.paging?.next || null;
  }

  return collected;
}

async function syncMalUserCollection(
  admin: SupabaseClient,
  userId: string,
  username: string,
  mediaType: 'MANGA' | 'ANIME',
): Promise<{ synced: number; removed: number; unmatched: number; merged: number }> {
  const clientId = (Deno.env.get('MAL_CLIENT_ID') || '').trim();
  const malRows = clientId
    ? await fetchMalApiV2List(username, mediaType, clientId)
    : await fetchMalPublicList(username, mediaType);

  if (!malRows.length) {
    throw new Error('Nenhuma obra encontrada na lista pública do MyAnimeList.');
  }

  const fields = mediaType === 'MANGA' ? MANGA_FIELDS : ANIME_FIELDS;
  const byMalId = new Map<number, Record<string, unknown>>();
  const malIds = [...new Set(malRows.map((r) => r.malId))];

  for (let i = 0; i < malIds.length; i += 50) {
    const slice = malIds.slice(i, i + 50);
    const data = await queryAniList<{
      Page?: { media?: Array<Record<string, unknown> & { idMal?: number }> };
    }>(
      `query($ids:[Int],$type:MediaType){
        Page(perPage:50){
          media(idMal_in:$ids,type:$type){
            idMal
            ${fields}
          }
        }
      }`,
      { ids: slice, type: mediaType },
    );
    for (const m of data.Page?.media || []) {
      if (m.idMal && Number.isSafeInteger(Number(m.idMal))) {
        byMalId.set(Number(m.idMal), m);
      }
    }
  }

  const { data: existingRows, error: existingErr } = await admin
    .from('library_entries')
    .select('anilist_id,status,progress,personal_score,payload,updated_at')
    .eq('user_id', userId)
    .eq('media_type', mediaType);
  if (existingErr) throw existingErr;

  const existingById = new Map<number, ExistingLibraryRow>();
  for (const row of existingRows || []) {
    const r = row as ExistingLibraryRow;
    existingById.set(Number(r.anilist_id), r);
  }

  const nowIso = new Date().toISOString();
  const upsertByAnilist = new Map<number, Record<string, unknown>>();
  let unmatched = 0;
  let mergedCount = 0;

  for (const entry of malRows) {
    const media = byMalId.get(entry.malId);
    const id = Number(media?.id);
    if (!media || !Number.isSafeInteger(id) || id <= 0) {
      unmatched++;
      continue;
    }
    const existing = existingById.get(id);
    const result = mergeLibraryEntryRecords({
      userId,
      mediaType,
      anilistId: id,
      existing,
      incoming: {
        status: entry.status,
        progress: entry.progress,
        progressVolumes: entry.progressVolumes,
        score: entry.score,
        startedAt: entry.startedAt,
        completedAt: entry.completedAt,
        media,
        payloadExtra: { malId: entry.malId },
        source: 'myanimelist',
      },
      nowIso,
    });
    if (result.merged) mergedCount++;
    upsertByAnilist.set(id, result.row);
  }

  const rows = [...upsertByAnilist.values()];
  for (let i = 0; i < rows.length; i += 100) {
    const { error: upsertErr } = await admin
      .from('library_entries')
      .upsert(rows.slice(i, i + 100), { onConflict: 'user_id,media_type,anilist_id' });
    if (upsertErr) throw upsertErr;
  }

  await admin.from('sync_state').upsert(
    { user_id: userId, media_type: mediaType, last_success: nowIso },
    { onConflict: 'user_id,media_type' },
  );

  return { synced: rows.length, removed: 0, unmatched, merged: mergedCount };
}

interface CompactAct {
  id: number;
  createdAt: number;
  status?: string | null;
  progress?: string | number | null;
  media?: {
    id: number;
    type?: string;
    countryOfOrigin?: string | null;
    format?: string | null;
    duration?: number | null;
    chapters?: number | null;
    episodes?: number | null;
    genres?: string[];
    title?: { romaji?: string | null; english?: string | null; native?: string | null };
    coverImage?: { extraLarge?: string | null; large?: string | null; medium?: string | null };
  };
}

function compactAct(raw: CompactAct): CompactAct {
  const m = raw.media;
  if (!m) return raw;
  return {
    id: raw.id,
    createdAt: raw.createdAt,
    status: raw.status ?? null,
    progress: raw.progress ?? null,
    media: {
      id: m.id,
      type: m.type,
      countryOfOrigin: m.countryOfOrigin ?? null,
      format: m.format ?? null,
      duration: m.duration ?? null,
      chapters: m.chapters ?? null,
      episodes: m.episodes ?? null,
      genres: Array.isArray(m.genres) ? m.genres.slice(0, 6) : undefined,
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

async function syncUserActivities(
  admin: SupabaseClient,
  userId: string,
  username: string,
  options: { force?: boolean; maxPages?: number } = {},
): Promise<{
  activities: CompactAct[];
  partial: boolean;
  fetchedAt: number;
  oldestCreatedAt: number | null;
  windowRepairV2: boolean;
}> {
  const uRes = await queryAniList<{ User?: { id: number } }>(
    `query($name:String){User(name:$name){id}}`,
    { name: username },
  );
  const uid = uRes.User?.id;
  if (!uid) throw new Error('Usuário AniList não encontrado.');

  const { data: prefRow } = await admin
    .from('user_preferences')
    .select('value')
    .eq('user_id', userId)
    .eq('preference_key', 'anilist_activities_cache')
    .maybeSingle();

  const existingPref = (prefRow?.value as {
    username?: string;
    fetchedAt?: number;
    partial?: boolean;
    oldestUserActivityAt?: number;
    windowRepairV2?: boolean;
    activities?: CompactAct[];
  } | null) || null;

  const sameUser = existingPref?.username?.trim().toLowerCase() === username.trim().toLowerCase();
  const existing = sameUser && Array.isArray(existingPref?.activities) ? existingPref!.activities! : [];
  const existingIds = new Set(existing.map((a) => Number(a.id)));

  // Check oldest activity timestamp on AniList in 1 lightweight call to verify completeness mathematically
  let oldestUserActivityAt =
    sameUser && Number.isFinite(existingPref?.oldestUserActivityAt)
      ? Number(existingPref?.oldestUserActivityAt)
      : 0;
  if (!oldestUserActivityAt) {
    const oldestRes = await queryAniList<{
      Page?: { activities?: Array<{ createdAt?: number } | null> };
    }>(
      `query($id:Int){Page(page:1,perPage:1){activities(userId:$id,type:MEDIA_LIST,sort:ID){... on ListActivity{createdAt}}}}`,
      { id: uid },
    );
    oldestUserActivityAt = Number(oldestRes.Page?.activities?.[0]?.createdAt) || 0;
  }

  const needsWindowRepair = !sameUser || !existingPref?.windowRepairV2 || options.force === true;
  const maxPages = Math.min(45, Math.max(4, Number(options.maxPages) || (needsWindowRepair ? 34 : 20)));
  const incoming: CompactAct[] = [];
  let requestsUsed = 0;
  let reachedEnd = false;
  const knownNewest = existing.reduce((m, a) => Math.max(m, a.createdAt || 0), 0);

  const fragment = `
    ... on ListActivity{
      id createdAt status progress
      media{
        id type countryOfOrigin format duration chapters episodes genres
        title{romaji english native}
        coverImage{extraLarge large medium}
      }
    }
  `;

  const recentRepairCutoff = Math.floor(Date.now() / 1000) - 120 * 86400;
  let passedRecentWindow = Boolean(sameUser && existingPref?.windowRepairV2);

  // Phase 1: latest watermark (scan at least the recent 120-day window until windowRepairV2 completes or force is used)
  for (let page = 1; requestsUsed < maxPages; page++) {
    requestsUsed++;
    const d = await queryAniList<{
      Page?: { pageInfo?: { hasNextPage?: boolean }; activities?: Array<CompactAct | null> };
    }>(
      `query($id:Int,$page:Int){
        Page(page:$page,perPage:50){
          pageInfo{hasNextPage}
          activities(userId:$id,type:MEDIA_LIST,sort:ID_DESC){${fragment}}
        }
      }`,
      { id: uid, page },
    );
    const raw = d.Page?.activities || [];
    let hitWatermark = false;
    let pagePassedWindow = false;
    for (const item of raw) {
      if (item?.createdAt && item.createdAt < recentRepairCutoff) {
        pagePassedWindow = true;
        passedRecentWindow = true;
      }
      if (item?.id && item.media) {
        if (existingIds.has(Number(item.id))) hitWatermark = true;
        incoming.push(item);
      }
    }
    if (!d.Page?.pageInfo?.hasNextPage) {
      passedRecentWindow = true;
      reachedEnd = true;
      break;
    }
    const pastWatermark =
      hitWatermark || (knownNewest > 0 && raw.some((x) => x?.createdAt && x.createdAt < knownNewest - 3600));
    if (pastWatermark && (!needsWindowRepair || pagePassedWindow)) {
      break;
    }
  }

  // Phase 2: backfill older items using createdAt_lesser until we reach oldestUserActivityAt
  const combinedOldest = [...existing, ...incoming].reduce(
    (min, a) => (a.createdAt > 0 && (min === 0 || a.createdAt < min) ? a.createdAt : min),
    0,
  );
  const needsBackfill =
    !reachedEnd &&
    (existing.length === 0 ||
      Boolean(existingPref?.partial) ||
      (oldestUserActivityAt > 0 && (combinedOldest === 0 || combinedOldest > oldestUserActivityAt + 3600)));

  if (needsBackfill && requestsUsed < maxPages) {
    let cursor = combinedOldest || Math.floor(Date.now() / 1000);
    let cursorPage = 1;
    while (cursor > 1 && requestsUsed < maxPages) {
      requestsUsed++;
      const d = await queryAniList<{
        Page?: { pageInfo?: { hasNextPage?: boolean }; activities?: Array<CompactAct | null> };
      }>(
        `query($id:Int,$page:Int,$lt:Int){
          Page(page:$page,perPage:50){
            pageInfo{hasNextPage}
            activities(userId:$id,type:MEDIA_LIST,createdAt_lesser:$lt,sort:ID_DESC){${fragment}}
          }
        }`,
        { id: uid, page: cursorPage, lt: cursor },
      );
      const raw = d.Page?.activities || [];
      let minBatch = 0;
      let hasNew = false;
      for (const item of raw) {
        if (item?.createdAt && (minBatch === 0 || item.createdAt < minBatch)) {
          minBatch = item.createdAt;
        }
        if (item?.id && item.media) {
          if (!existingIds.has(Number(item.id))) {
            hasNew = true;
            existingIds.add(Number(item.id));
          }
          incoming.push(item);
        }
      }
      if (!d.Page?.pageInfo?.hasNextPage || raw.length === 0) {
        reachedEnd = true;
        break;
      }
      if (oldestUserActivityAt > 0 && minBatch > 0 && minBatch <= oldestUserActivityAt + 60) {
        reachedEnd = true;
        break;
      }
      if (cursorPage >= 40 || !hasNew) {
        if (minBatch > 0 && minBatch < cursor) {
          cursor = minBatch;
          cursorPage = 1;
        } else {
          break;
        }
      } else {
        cursorPage++;
      }
    }
  }

  const byId = new Map<number, CompactAct>();
  for (const item of [...existing, ...incoming]) {
    if (item?.id && item.createdAt > 0) {
      byId.set(Number(item.id), compactAct(item));
    }
  }
  const merged = [...byId.values()]
    .sort((a, b) => b.createdAt - a.createdAt || b.id - a.id)
    .slice(0, 15000);

  const finalOldest = merged.reduce(
    (min, a) => (a.createdAt > 0 && (min === 0 || a.createdAt < min) ? a.createdAt : min),
    0,
  );
  const stillPartial =
    !reachedEnd &&
    oldestUserActivityAt > 0 &&
    (finalOldest === 0 || finalOldest > oldestUserActivityAt + 3600);

  const fetchedAt = Date.now();
  await admin.from('user_preferences').upsert(
    {
      user_id: userId,
      preference_key: 'anilist_activities_cache',
      value: {
        username,
        fetchedAt,
        partial: stillPartial,
        oldestUserActivityAt,
        windowRepairV2: passedRecentWindow,
        activities: merged,
      },
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'user_id,preference_key' },
  );

  return {
    activities: merged,
    partial: stillPartial,
    fetchedAt,
    oldestCreatedAt: finalOldest || null,
    windowRepairV2: passedRecentWindow,
  };
}

const ADMIN_OWNER_EMAIL = 'rodrigotomasi.sl@gmail.com';

function isMissingTableError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  const code = String(err.code || '').toUpperCase();
  const msg = String(err.message || '');
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    code === 'PGRST204' ||
    /does not exist|relation .* does not exist|could not find the table|schema cache/i.test(msg)
  );
}

const ATLAS_MEDIA_CACHE_COOLDOWN_MS = 10 * 60 * 1000;
let atlasMediaCacheMissingUntil = 0;

function isAtlasMediaCacheDisabled(): boolean {
  return Date.now() < atlasMediaCacheMissingUntil;
}

function tripAtlasMediaCacheBreaker(
  err: { code?: string; message?: string; status?: number } | null | undefined,
): boolean {
  if (!err) return false;
  if (err.status === 404 || isMissingTableError(err)) {
    atlasMediaCacheMissingUntil = Date.now() + ATLAS_MEDIA_CACHE_COOLDOWN_MS;
    return true;
  }
  return false;
}

async function readAtlasCacheSafe(
  // deno-lint-ignore no-explicit-any
  admin: any,
  cacheKey: string,
  columns = 'payload,expires_at',
): Promise<{
  data: { payload?: unknown; expires_at?: unknown } | null;
  error: { code?: string; message?: string; status?: number } | null;
  skipped: boolean;
}> {
  if (isAtlasMediaCacheDisabled()) {
    return { data: null, error: null, skipped: true };
  }
  try {
    const res = await admin
      .from('atlas_media_cache')
      .select(columns)
      .eq('cache_key', cacheKey)
      .maybeSingle();
    const err = res?.error || (res?.status === 404 ? { status: 404, code: 'PGRST205', message: 'Not Found' } : null);
    if (err && tripAtlasMediaCacheBreaker(err)) {
      return { data: null, error: err, skipped: true };
    }
    return { data: res?.data ?? null, error: err, skipped: false };
  } catch (e) {
    const err = { message: e instanceof Error ? e.message : String(e) };
    tripAtlasMediaCacheBreaker(err);
    return { data: null, error: err, skipped: false };
  }
}

async function upsertAtlasCacheSafe(
  // deno-lint-ignore no-explicit-any
  admin: any,
  row: Record<string, unknown>,
): Promise<{
  error: { code?: string; message?: string; status?: number } | null;
  skipped: boolean;
}> {
  if (isAtlasMediaCacheDisabled()) {
    return { error: null, skipped: true };
  }
  try {
    const res = await admin.from('atlas_media_cache').upsert(row, { onConflict: 'cache_key' });
    const err = res?.error || (res?.status === 404 ? { status: 404, code: 'PGRST205', message: 'Not Found' } : null);
    if (err && tripAtlasMediaCacheBreaker(err)) {
      return { error: err, skipped: true };
    }
    return { error: err, skipped: false };
  } catch (e) {
    const err = { message: e instanceof Error ? e.message : String(e) };
    tripAtlasMediaCacheBreaker(err);
    return { error: err, skipped: false };
  }
}

async function deleteAtlasCacheSafe(
  // deno-lint-ignore no-explicit-any
  admin: any,
  cacheKey: string,
): Promise<{
  error: { code?: string; message?: string; status?: number } | null;
  skipped: boolean;
}> {
  if (isAtlasMediaCacheDisabled()) {
    return { error: null, skipped: true };
  }
  try {
    const res = await admin.from('atlas_media_cache').delete().eq('cache_key', cacheKey);
    const err = res?.error || (res?.status === 404 ? { status: 404, code: 'PGRST205', message: 'Not Found' } : null);
    if (err && tripAtlasMediaCacheBreaker(err)) {
      return { error: err, skipped: true };
    }
    return { error: err, skipped: false };
  } catch (e) {
    const err = { message: e instanceof Error ? e.message : String(e) };
    tripAtlasMediaCacheBreaker(err);
    return { error: err, skipped: false };
  }
}

const COMMUNITY_REVIEWS_PREF_KEY = '__atlas_community_reviews_v1__';

async function resolveCommunityAnchorUserId(
  // deno-lint-ignore no-explicit-any
  admin: any,
  fallbackUserId?: string,
): Promise<string | null> {
  const { data: ownerRow } = await admin
    .from('atlas_profiles')
    .select('user_id')
    .eq('email', ADMIN_OWNER_EMAIL)
    .maybeSingle();
  if (ownerRow?.user_id) return String(ownerRow.user_id);

  const { data: adminRow } = await admin
    .from('atlas_profiles')
    .select('user_id')
    .eq('role', 'admin')
    .limit(1)
    .maybeSingle();
  if (adminRow?.user_id) return String(adminRow.user_id);

  return fallbackUserId || null;
}

async function readCommunityReviewsResilient(
  // deno-lint-ignore no-explicit-any
  admin: any,
  fallbackUserId?: string,
): Promise<Array<Record<string, unknown>>> {
  const { data, error, skipped } = await readAtlasCacheSafe(admin, 'reviews:index:v1', 'payload');

  if (!error && !skipped) {
    const arr = (data?.payload as { reviews?: unknown[] } | null)?.reviews;
    if (Array.isArray(arr) && arr.length > 0) {
      return arr as Array<Record<string, unknown>>;
    }
  } else if (error && !isMissingTableError(error)) {
    throw new Error(`Não foi possível carregar o índice de críticas: ${error.message}`);
  }

  // Fallback to user_preferences when atlas_media_cache is absent or empty
  const anchorId = await resolveCommunityAnchorUserId(admin, fallbackUserId);
  let prefQuery = admin
    .from('user_preferences')
    .select('value')
    .eq('preference_key', COMMUNITY_REVIEWS_PREF_KEY);
  if (anchorId) {
    prefQuery = prefQuery.eq('user_id', anchorId);
  }
  const { data: prefData, error: prefErr } = await prefQuery
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (prefErr) {
    throw new Error(`Não foi possível carregar o índice de críticas: ${prefErr.message}`);
  }
  const prefArr = (prefData?.value as { reviews?: unknown[] } | null)?.reviews;
  return Array.isArray(prefArr) ? (prefArr as Array<Record<string, unknown>>) : [];
}

async function writeCommunityReviewsResilient(
  // deno-lint-ignore no-explicit-any
  admin: any,
  reviews: Array<Record<string, unknown>>,
  fallbackUserId?: string,
): Promise<void> {
  const nowIso = new Date().toISOString();
  const capped = reviews.slice(0, 2500);
  const attempt = async (mediaTypeLabel: string) =>
    upsertAtlasCacheSafe(admin, {
      cache_key: 'reviews:index:v1',
      media_type: mediaTypeLabel,
      anilist_id: 0,
      payload: { reviews: capped },
      expires_at: '2099-12-31T23:59:59.000Z',
      updated_at: nowIso,
    });

  let { error, skipped } = await attempt('REVIEW');
  if (!skipped && error && (error.code === '23514' || /media_type.*check/i.test(error.message || ''))) {
    const retry = await attempt('ANIME');
    error = retry.error;
    skipped = retry.skipped;
  }

  if (!skipped && !error) return;

  if (!skipped && error && !isMissingTableError(error)) {
    throw new Error(`Não foi possível salvar a crítica no banco de dados: ${error.message}`);
  }

  const anchorId = await resolveCommunityAnchorUserId(admin, fallbackUserId);
  if (!anchorId) {
    throw new Error(
      'Não foi possível salvar a crítica: tabela atlas_media_cache ausente e nenhuma conta âncora encontrada.',
    );
  }
  const { error: prefErr } = await admin.from('user_preferences').upsert(
    {
      user_id: anchorId,
      preference_key: COMMUNITY_REVIEWS_PREF_KEY,
      value: { reviews: capped },
      updated_at: nowIso,
    },
    { onConflict: 'user_id,preference_key' },
  );
  if (prefErr) {
    throw new Error(`Não foi possível salvar a crítica no banco de dados: ${prefErr.message}`);
  }
}

function extractErrorMessage(err: unknown, fallback = 'Sync failed'): string {
  const formatMsg = (msg: string, code: string) => {
    if (code === '42501' || /permission denied|row-level security/i.test(msg)) {
      return `Permissão negada no banco (${code || '42501'}): ${msg}. Verifique as permissões GRANT/RLS e se SUPABASE_SERVICE_ROLE_KEY está configurada corretamente no Supabase.`;
    }
    return code ? `${msg} (${code})` : msg;
  };
  if (err instanceof Error && err.message) {
    return formatMsg(err.message, '');
  }
  if (err && typeof err === 'object') {
    const rec = err as { message?: unknown; details?: unknown; hint?: unknown; code?: unknown };
    const msg = typeof rec.message === 'string' && rec.message.trim() ? rec.message.trim() : '';
    const code = typeof rec.code === 'string' && rec.code.trim() ? rec.code.trim() : '';
    if (msg) {
      return formatMsg(msg, code);
    }
  }
  return fallback;
}

function isVerifiedOwner(user: {
  email?: string | null;
  email_confirmed_at?: string | null;
  confirmed_at?: string | null;
  app_metadata?: { provider?: string };
}): boolean {
  const email = (user.email || '').trim().toLowerCase();
  if (email !== ADMIN_OWNER_EMAIL) return false;
  return Boolean(
    user.email_confirmed_at || user.confirmed_at || user.app_metadata?.provider === 'google',
  );
}

function generateInviteCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(10);
  crypto.getRandomValues(bytes);
  let out = 'ATLAS-';
  for (let i = 0; i < bytes.length; i++) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  return out;
}

interface AtlasUserPermissions {
  canAccessDiscover: boolean;
  canImportExternal: boolean;
  canSyncLists: boolean;
  canManageInvites: boolean;
  canAccessAudit: boolean;
}

const DEFAULT_ADMIN_PERMISSIONS: AtlasUserPermissions = {
  canAccessDiscover: true,
  canImportExternal: true,
  canSyncLists: true,
  canManageInvites: true,
  canAccessAudit: true,
};

const DEFAULT_MEMBER_PERMISSIONS: AtlasUserPermissions = {
  canAccessDiscover: true,
  canImportExternal: true,
  canSyncLists: true,
  canManageInvites: false,
  canAccessAudit: false,
};

function normalizeUserPermissions(
  role: 'admin' | 'member',
  raw: unknown,
): AtlasUserPermissions {
  if (role === 'admin') {
    return { ...DEFAULT_ADMIN_PERMISSIONS };
  }
  const src = raw && typeof raw === 'object' && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : {};
  return {
    canAccessDiscover:
      typeof src.canAccessDiscover === 'boolean'
        ? src.canAccessDiscover
        : DEFAULT_MEMBER_PERMISSIONS.canAccessDiscover,
    canImportExternal:
      typeof src.canImportExternal === 'boolean'
        ? src.canImportExternal
        : DEFAULT_MEMBER_PERMISSIONS.canImportExternal,
    canSyncLists:
      typeof src.canSyncLists === 'boolean'
        ? src.canSyncLists
        : DEFAULT_MEMBER_PERMISSIONS.canSyncLists,
    canManageInvites:
      typeof src.canManageInvites === 'boolean'
        ? src.canManageInvites
        : DEFAULT_MEMBER_PERMISSIONS.canManageInvites,
    canAccessAudit:
      typeof src.canAccessAudit === 'boolean'
        ? src.canAccessAudit
        : DEFAULT_MEMBER_PERMISSIONS.canAccessAudit,
  };
}

function extractUserDisplayName(user: {
  user_metadata?: Record<string, unknown> | null;
} | null | undefined): string | null {
  const meta = user?.user_metadata;
  if (!meta || typeof meta !== 'object') return null;
  const raw = meta.full_name ?? meta.name ?? meta.preferred_username ?? null;
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().slice(0, 120);
  return trimmed || null;
}

async function upsertProfileSafe(
  admin: SupabaseClient,
  row: Record<string, unknown>,
): Promise<void> {
  const { error } = await admin.from('atlas_profiles').upsert(row, { onConflict: 'user_id' });
  if (!error) return;
  const msg = String(error.message || '');
  // Gracefully fall back if migration 20261219120000_admin_user_permissions.sql is not yet applied
  if (/column .* (display_name|status|permissions)/i.test(msg) || error.code === '42703' || error.code === 'PGRST204') {
    const basic: Record<string, unknown> = {
      user_id: row.user_id,
      email: row.email,
      role: row.role,
      updated_at: row.updated_at,
    };
    if ('invited_by' in row) basic.invited_by = row.invited_by;
    await admin.from('atlas_profiles').upsert(basic, { onConflict: 'user_id' });
  }
}

async function resolveUserAccess(
  admin: SupabaseClient,
  user: {
    id: string;
    email?: string | null;
    email_confirmed_at?: string | null;
    confirmed_at?: string | null;
    app_metadata?: { provider?: string };
    user_metadata?: Record<string, unknown>;
  },
): Promise<{
  role: 'admin' | 'member';
  status: 'active' | 'suspended';
  permissions: AtlasUserPermissions;
  accessAllowed: boolean;
  tablesReady: boolean;
}> {
  const owner = isVerifiedOwner(user);
  const cleanEmail = (user.email || '').trim().toLowerCase();
  const displayName = extractUserDisplayName(user);

  let profileRow: Record<string, unknown> | null = null;
  let profileErr: { code?: string; message?: string } | null = null;

  const fullQuery = await admin
    .from('atlas_profiles')
    .select('user_id, role, email, display_name, status, permissions')
    .eq('user_id', user.id)
    .maybeSingle();

  if (
    fullQuery.error &&
    (/column .* (display_name|status|permissions)/i.test(String(fullQuery.error.message || '')) ||
      fullQuery.error.code === '42703')
  ) {
    const legacyQuery = await admin
      .from('atlas_profiles')
      .select('user_id, role, email')
      .eq('user_id', user.id)
      .maybeSingle();
    profileRow = legacyQuery.data as Record<string, unknown> | null;
    profileErr = legacyQuery.error;
  } else {
    profileRow = fullQuery.data as Record<string, unknown> | null;
    profileErr = fullQuery.error;
  }

  if (isMissingTableError(profileErr)) {
    const role = owner ? 'admin' : 'member';
    return {
      role,
      status: 'active',
      permissions: normalizeUserPermissions(role, null),
      accessAllowed: true,
      tablesReady: false,
    };
  }

  // Also ensure atlas_invites table exists before reporting tablesReady
  const { error: invitesProbeErr } = await admin
    .from('atlas_invites')
    .select('id')
    .limit(1);
  if (isMissingTableError(invitesProbeErr)) {
    const role = owner ? 'admin' : 'member';
    return {
      role,
      status: 'active',
      permissions: normalizeUserPermissions(role, null),
      accessAllowed: true,
      tablesReady: false,
    };
  }

  if (owner) {
    if (!profileRow || profileRow.role !== 'admin' || (displayName && !profileRow.display_name)) {
      await upsertProfileSafe(admin, {
        user_id: user.id,
        email: cleanEmail || ADMIN_OWNER_EMAIL,
        role: 'admin',
        status: 'active',
        display_name: displayName ?? (profileRow?.display_name as string | null) ?? null,
        permissions: DEFAULT_ADMIN_PERMISSIONS,
        updated_at: new Date().toISOString(),
      });
    }
    return {
      role: 'admin',
      status: 'active',
      permissions: { ...DEFAULT_ADMIN_PERMISSIONS },
      accessAllowed: true,
      tablesReady: true,
    };
  }

  if (profileRow) {
    if (displayName && !profileRow.display_name) {
      await upsertProfileSafe(admin, {
        user_id: user.id,
        email: cleanEmail || String(profileRow.email || user.id),
        role: profileRow.role === 'admin' ? 'admin' : 'member',
        display_name: displayName,
        updated_at: new Date().toISOString(),
      });
    }
    const role = profileRow.role === 'admin' ? 'admin' : 'member';
    const status = profileRow.status === 'suspended' ? 'suspended' : 'active';
    return {
      role,
      status,
      permissions: normalizeUserPermissions(role, profileRow.permissions),
      accessAllowed: status !== 'suspended',
      tablesReady: true,
    };
  }

  // Auto-link pending invite addressed specifically to this verified email
  if (cleanEmail) {
    const { data: matchingInvite } = await admin
      .from('atlas_invites')
      .select('id, role, created_by, expires_at')
      .eq('status', 'pending')
      .ilike('email', cleanEmail)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (
      matchingInvite &&
      (!matchingInvite.expires_at || Date.parse(matchingInvite.expires_at) > Date.now())
    ) {
      const assignedRole = matchingInvite.role === 'admin' ? 'admin' : 'member';
      await admin
        .from('atlas_invites')
        .update({
          status: 'accepted',
          accepted_by: user.id,
          accepted_at: new Date().toISOString(),
        })
        .eq('id', matchingInvite.id);

      await upsertProfileSafe(admin, {
        user_id: user.id,
        email: cleanEmail,
        display_name: displayName,
        role: assignedRole,
        status: 'active',
        permissions: normalizeUserPermissions(assignedRole, null),
        invited_by: matchingInvite.created_by ?? null,
        updated_at: new Date().toISOString(),
      });
      return {
        role: assignedRole,
        status: 'active',
        permissions: normalizeUserPermissions(assignedRole, null),
        accessAllowed: true,
        tablesReady: true,
      };
    }
  }

  await upsertProfileSafe(admin, {
    user_id: user.id,
    email: cleanEmail || user.id,
    display_name: displayName,
    role: 'member',
    status: 'active',
    permissions: DEFAULT_MEMBER_PERMISSIONS,
    updated_at: new Date().toISOString(),
  });

  return {
    role: 'member',
    status: 'active',
    permissions: { ...DEFAULT_MEMBER_PERMISSIONS },
    accessAllowed: true,
    tablesReady: true,
  };
}

async function backfillMissingMangaStaff(
  admin: SupabaseClient,
  userId: string,
  maxItems = 150,
): Promise<{
  updated: number;
  checked: number;
  remaining: number;
  rateLimited: boolean;
}> {
  const { data: rows, error } = await admin
    .from('library_entries')
    .select('anilist_id, status, progress, personal_score, payload')
    .eq('user_id', userId)
    .eq('media_type', 'MANGA');

  if (error || !rows) {
    throw error || new Error('Falha ao consultar biblioteca de mangás.');
  }

  type RowShape = {
    anilist_id: number;
    status: string | null;
    progress: number;
    personal_score: number | null;
    payload: {
      status?: string | null;
      progress?: number;
      progressVolumes?: number;
      score?: number;
      updatedAt?: number | null;
      notes?: string | null;
      startedAt?: unknown;
      completedAt?: unknown;
      media?: {
        id?: number;
        staff?: { edges?: Array<{ role?: string | null; node?: { name?: { full?: string | null } } | null }> };
        [key: string]: unknown;
      };
    };
  };

  const missingRows = (rows as RowShape[]).filter((r) => {
    const edges = r.payload?.media?.staff?.edges || [];
    return !edges.some((edge) => Boolean(edge.role && edge.node?.name?.full));
  });

  if (!missingRows.length) {
    return { updated: 0, checked: 0, remaining: 0, rateLimited: false };
  }

  const cap = Math.min(200, Math.max(25, Number(maxItems) || 150));
  const batch = missingRows.slice(0, cap);
  const byId = new Map(batch.map((r) => [Number(r.anilist_id), r]));
  const ids = [...byId.keys()].filter((id) => Number.isSafeInteger(id) && id > 0);

  let updated = 0;
  let checked = 0;
  let rateLimited = false;
  const upsertRows: Array<Record<string, unknown>> = [];

  for (let i = 0; i < ids.length; i += 25) {
    const slice = ids.slice(i, i + 25);
    try {
      const data = await queryAniList<{
        Page?: { media?: Array<Record<string, unknown> & { id: number; staff?: { edges?: unknown[] } }> };
      }>(
        `query($ids:[Int]){
          Page(perPage:25){
            media(id_in:$ids,type:MANGA){
              ${MANGA_FIELDS}
            }
          }
        }`,
        { ids: slice },
      );

      checked += slice.length;
      const nowIso = new Date().toISOString();
      for (const freshMedia of data.Page?.media || []) {
        const row = byId.get(Number(freshMedia.id));
        if (!row) continue;
        const freshStaff = (freshMedia.staff as { edges?: unknown[] } | undefined)?.edges || [];
        if (!freshStaff.length) continue;

        const existingPayload = row.payload || {};
        const mergedMedia = {
          ...(existingPayload.media || {}),
          ...freshMedia,
        };
        upsertRows.push({
          user_id: userId,
          media_type: 'MANGA',
          anilist_id: row.anilist_id,
          status: row.status,
          progress: row.progress,
          personal_score: row.personal_score,
          payload: {
            ...existingPayload,
            media: mergedMedia,
          },
          updated_at: nowIso,
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (/429/.test(msg)) {
        rateLimited = true;
        break;
      }
      if (upsertRows.length === 0) throw err;
      break;
    }
  }

  for (let i = 0; i < upsertRows.length; i += 100) {
    const chunk = upsertRows.slice(i, i + 100);
    const { error: upsertErr } = await admin
      .from('library_entries')
      .upsert(chunk, { onConflict: 'user_id,media_type,anilist_id' });
    if (upsertErr) throw upsertErr;
    updated += chunk.length;
  }

  return {
    updated,
    checked,
    remaining: Math.max(0, missingRows.length - updated),
    rateLimited,
  };
}

async function fetchAndCacheDossier(
  admin: SupabaseClient,
  mediaId: number,
  mediaType: 'MANGA' | 'ANIME',
): Promise<Record<string, unknown> | null> {
  const cacheKey = `dossier:${mediaType}:${mediaId}`;
  const { data: cached } = await readAtlasCacheSafe(admin, cacheKey, 'payload,expires_at');

  if (cached?.payload && cached.expires_at && Date.parse(String(cached.expires_at)) > Date.now()) {
    return cached.payload as Record<string, unknown>;
  }

  const res = await queryAniList<{ Media?: Record<string, unknown> }>(
    `query($id:Int,$type:MediaType){
      Media(id:$id,type:$type){
        id type format status episodes nextAiringEpisode{episode airingAt} duration chapters volumes seasonYear averageScore popularity siteUrl bannerImage countryOfOrigin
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
    { id: mediaId, type: mediaType },
  );

  if (!res.Media) return null;
  const nowIso = new Date().toISOString();
  const expiresAt = new Date(Date.now() + DAILY_TTL_MS).toISOString();
  await upsertAtlasCacheSafe(admin, {
    cache_key: cacheKey,
    media_type: mediaType,
    anilist_id: mediaId,
    payload: res.Media,
    expires_at: expiresAt,
    updated_at: nowIso,
  });
  return res.Media;
}

async function fetchAndCacheFranchiseRelations(
  admin: SupabaseClient,
  mediaIds: number[],
): Promise<Array<Record<string, unknown>>> {
  const cleanIds = [...new Set(mediaIds)]
    .filter((id) => Number.isSafeInteger(id) && id > 0)
    .slice(0, 12)
    .sort((a, b) => a - b);
  if (!cleanIds.length) return [];

  const cacheKey = `franchise:v1:${cleanIds.join(',')}`;
  const { data: cached } = await readAtlasCacheSafe(admin, cacheKey, 'payload,expires_at');

  if (cached?.payload && cached.expires_at && Date.parse(String(cached.expires_at)) > Date.now()) {
    return Array.isArray(cached.payload) ? (cached.payload as Array<Record<string, unknown>>) : [];
  }

  const aliases = cleanIds
    .map(
      (id, idx) =>
        `f${idx}: Media(id:${id}){id type format status episodes chapters seasonYear averageScore startDate{year} title{english romaji native} coverImage{extraLarge large medium} siteUrl relations{edges{relationType node{id type format status episodes chapters seasonYear averageScore startDate{year} title{english romaji native} coverImage{extraLarge large medium} siteUrl}}}}`,
    )
    .join(' ');
  const data = await queryAniList<Record<string, Record<string, unknown>>>(`query { ${aliases} }`);
  const list = cleanIds.map((_, idx) => data[`f${idx}`]).filter(Boolean);

  const nowIso = new Date().toISOString();
  const expiresAt = new Date(Date.now() + 7 * DAILY_TTL_MS).toISOString();
  await upsertAtlasCacheSafe(admin, {
    cache_key: cacheKey,
    media_type: 'ANIME',
    anilist_id: cleanIds[0],
    payload: list,
    expires_at: expiresAt,
    updated_at: nowIso,
  });
  return list;
}

const TMDB_API_BASE = 'https://api.themoviedb.org/3';
const TMDB_IMG_BASE = 'https://image.tmdb.org/t/p';

function tmdbImg(
  path: unknown,
  size: 'w185' | 'w342' | 'w500' | 'w780' | 'w1280' = 'w500',
): string | null {
  if (typeof path !== 'string' || !path.startsWith('/')) return null;
  if (!/^\/[a-zA-Z0-9_.-]+\.(jpg|jpeg|png|webp|svg)$/i.test(path)) return null;
  return `${TMDB_IMG_BASE}/${size}${path}`;
}

function getTmdbAuth(): { mode: 'bearer' | 'key'; value: string } | null {
  const token = (Deno.env.get('TMDB_READ_TOKEN') || '').trim();
  if (token) return { mode: 'bearer', value: token };
  const apiKey = (Deno.env.get('TMDB_API_KEY') || '').trim();
  if (apiKey) return { mode: 'key', value: apiKey };
  return null;
}

async function tmdbFetch<T = Record<string, unknown>>(
  path: string,
  params: Record<string, string | number | boolean | undefined> = {},
): Promise<T> {
  const auth = getTmdbAuth();
  if (!auth) {
    throw new Error('TMDB_NOT_CONFIGURED');
  }
  const url = new URL(`${TMDB_API_BASE}${path}`);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') {
      url.searchParams.set(k, String(v));
    }
  }
  if (auth.mode === 'key') {
    url.searchParams.set('api_key', auth.value);
  }
  const maxRetries = 2;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const res = await fetch(url.toString(), {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        ...(auth.mode === 'bearer' ? { Authorization: `Bearer ${auth.value}` } : {}),
      },
      signal: AbortSignal.timeout(12000),
    });
    if ((res.status === 429 || res.status === 502 || res.status === 503) && attempt < maxRetries) {
      const retryAfterRaw = res.headers.get('Retry-After');
      const retryAfterSec = retryAfterRaw ? Number(retryAfterRaw) : NaN;
      const waitMs = Number.isFinite(retryAfterSec) && retryAfterSec > 0
        ? Math.min(2500, Math.max(400, Math.round(retryAfterSec * 1000)))
        : 600 * (attempt + 1) + attempt * 200;
      await new Promise((r) => setTimeout(r, waitMs));
      continue;
    }
    const json = (await res.json().catch(() => null)) as
      | (T & { status_message?: string })
      | null;
    if (!res.ok || !json) {
      throw new Error(json?.status_message || `TMDB HTTP ${res.status}`);
    }
    return json;
  }
  throw new Error('TMDB HTTP 429');
}

const LATIN_TITLE_RE = /^[\x20-\x7E\u00C0-\u024F\u2010-\u2027]+$/;

function isBrazilianOrJapaneseTmdb(
  originalLanguage: string | null,
  originCountries: string[],
): { isBrazilian: boolean; isJapanese: boolean } {
  const lang = (originalLanguage || '').trim().toLowerCase();
  const countries = originCountries.map((c) => c.trim().toUpperCase());
  return {
    isBrazilian: lang === 'pt' || countries.includes('BR'),
    isJapanese: lang === 'ja' || countries.includes('JP'),
  };
}

function resolveTmdbTitleForServer(opts: {
  ptTitle: string;
  originalTitle: string | null;
  englishTitle?: string | null;
  originalLanguage: string | null;
  originCountries: string[];
}): string {
  const { isBrazilian } = isBrazilianOrJapaneseTmdb(opts.originalLanguage, opts.originCountries);
  // Obras brasileiras mantêm sempre o título original em português (nunca traduzir para inglês)
  if (isBrazilian) {
    return opts.ptTitle || opts.originalTitle || opts.englishTitle || 'Sem título';
  }
  // Obras estrangeiras seguem padronizadas em inglês (sinopses continuam em português)
  if (opts.englishTitle) return opts.englishTitle;
  if (
    opts.originalTitle &&
    (opts.originalLanguage === 'en' || LATIN_TITLE_RE.test(opts.originalTitle))
  ) {
    return opts.originalTitle;
  }
  return opts.ptTitle || opts.originalTitle || 'Sem título';
}

function normalizeTmdbSummary(
  item: Record<string, unknown>,
  fallbackType?: 'movie' | 'tv',
  englishTitle?: string | null,
  overrides?: {
    posterPath?: unknown;
    backdropPath?: unknown;
    overview?: string | null;
  },
): Record<string, unknown> | null {
  const rawType = item.media_type === 'movie' || item.media_type === 'tv' ? item.media_type : fallbackType;
  if (rawType !== 'movie' && rawType !== 'tv') return null;
  const id = Number(item.id);
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  const releaseDate =
    typeof item.release_date === 'string' && item.release_date
      ? item.release_date
      : typeof item.first_air_date === 'string' && item.first_air_date
        ? item.first_air_date
        : null;
  const yearMatch = releaseDate?.match(/^(\d{4})/);
  const voteAverage =
    item.vote_average != null && Number.isFinite(Number(item.vote_average)) && Number(item.vote_average) > 0
      ? Math.round(Number(item.vote_average) * 10) / 10
      : null;

  const originalLanguage =
    typeof item.original_language === 'string' ? item.original_language : null;
  const originCountries = Array.isArray(item.origin_country)
    ? (item.origin_country as string[]).filter(Boolean)
    : [];
  const ptTitle = String(
    item.title || item.name || item.original_title || item.original_name || '',
  ).trim();
  const originalTitle =
    String(item.original_title || item.original_name || '').trim() || null;
  const cleanEnglish = englishTitle && englishTitle.trim() ? englishTitle.trim() : null;
  const rawOverview =
    overrides?.overview && overrides.overview.trim()
      ? overrides.overview.trim()
      : typeof item.overview === 'string' && item.overview.trim()
        ? item.overview.trim()
        : null;
  const posterPath = overrides?.posterPath ?? item.poster_path;
  const backdropPath = overrides?.backdropPath ?? item.backdrop_path;

  return {
    id,
    mediaType: rawType,
    title: resolveTmdbTitleForServer({
      ptTitle,
      originalTitle,
      englishTitle: cleanEnglish,
      originalLanguage,
      originCountries,
    }),
    ptTitle: ptTitle || null,
    originalTitle,
    englishTitle: cleanEnglish,
    originalLanguage,
    originCountries,
    overview: rawOverview,
    posterUrl: tmdbImg(posterPath, 'w500'),
    backdropUrl: tmdbImg(backdropPath, 'w1280'),
    releaseDate,
    year: yearMatch ? Number(yearMatch[1]) : null,
    voteAverage,
    voteCount: Number.isFinite(Number(item.vote_count)) ? Number(item.vote_count) : null,
    popularity: Number.isFinite(Number(item.popularity)) ? Number(item.popularity) : null,
    genreIds: Array.isArray(item.genre_ids)
      ? item.genre_ids.map(Number).filter((n) => Number.isFinite(n))
      : [],
  };
}

async function searchTmdbCatalog(
  admin: SupabaseClient,
  query: string,
  mediaType: 'movie' | 'tv' | 'multi',
  year?: number | null,
): Promise<Array<Record<string, unknown>>> {
  const cleanQuery = query.trim().slice(0, 120);
  if (cleanQuery.length < 1 || (cleanQuery.length < 2 && !year)) return [];

  const normQuery = cleanQuery
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
  const safeYear = year && Number.isInteger(year) && year >= 1900 && year <= 2100 ? year : null;
  const cacheKey = `tmdb:search:v6:${mediaType}:${safeYear ?? 'any'}:${normQuery}`.slice(0, 180);

  const { data: cached } = await readAtlasCacheSafe(admin, cacheKey, 'payload,expires_at');
  if (
    cached?.payload &&
    Array.isArray((cached.payload as { results?: unknown[] }).results) &&
    cached.expires_at &&
    Date.parse(String(cached.expires_at)) > Date.now()
  ) {
    return (cached.payload as { results: Array<Record<string, unknown>> }).results;
  }

  const path =
    mediaType === 'movie'
      ? '/search/movie'
      : mediaType === 'tv'
        ? '/search/tv'
        : '/search/multi';

  const makeParams = (language: string, includeYear: boolean): Record<string, string | number | boolean | undefined> => {
    const p: Record<string, string | number | boolean | undefined> = {
      query: cleanQuery,
      language,
      include_adult: false,
      page: 1,
    };
    if (includeYear && safeYear) {
      if (mediaType === 'movie') p.primary_release_year = safeYear;
      else if (mediaType === 'tv') p.first_air_date_year = safeYear;
    }
    return p;
  };

  const hasYearFilter = Boolean(safeYear && mediaType !== 'multi');
  let [ptData, enData] = await Promise.all([
    tmdbFetch<{ results?: Array<Record<string, unknown>> }>(path, makeParams('pt-BR', hasYearFilter)),
    tmdbFetch<{ results?: Array<Record<string, unknown>> }>(path, makeParams('en-US', hasYearFilter)),
  ]);
  let ptResults = Array.isArray(ptData.results) ? ptData.results : [];
  let enResults = Array.isArray(enData.results) ? enData.results : [];

  if (!ptResults.length && !enResults.length && hasYearFilter) {
    [ptData, enData] = await Promise.all([
      tmdbFetch<{ results?: Array<Record<string, unknown>> }>(path, makeParams('pt-BR', false)),
      tmdbFetch<{ results?: Array<Record<string, unknown>> }>(path, makeParams('en-US', false)),
    ]);
    ptResults = Array.isArray(ptData.results) ? ptData.results : [];
    enResults = Array.isArray(enData.results) ? enData.results : [];
  }

  const fallbackType = mediaType === 'multi' ? undefined : mediaType;
  const enByKey = new Map<string, Record<string, unknown>>();
  for (const r of enResults) {
    const t = r.media_type === 'movie' || r.media_type === 'tv' ? r.media_type : fallbackType;
    const id = Number(r.id);
    if (!t || !Number.isSafeInteger(id) || id <= 0) continue;
    enByKey.set(`${t}:${id}`, r);
  }
  const ptOverviewByKey = new Map<string, string>();
  for (const r of ptResults) {
    const t = r.media_type === 'movie' || r.media_type === 'tv' ? r.media_type : fallbackType;
    const id = Number(r.id);
    if (!t || !Number.isSafeInteger(id) || id <= 0) continue;
    const ov = typeof r.overview === 'string' && r.overview.trim() ? r.overview.trim() : '';
    if (ov) ptOverviewByKey.set(`${t}:${id}`, ov);
  }

  const merged: Array<Record<string, unknown>> = [];
  const seenKeys = new Set<string>();
  for (const r of [...ptResults, ...enResults]) {
    const t = r.media_type === 'movie' || r.media_type === 'tv' ? r.media_type : fallbackType;
    const id = Number(r.id);
    if (!t || !Number.isSafeInteger(id) || id <= 0) continue;
    const k = `${t}:${id}`;
    if (seenKeys.has(k)) continue;
    seenKeys.add(k);
    const enMatch = enByKey.get(k);
    const enTitle = enMatch ? String(enMatch.title || enMatch.name || '').trim() || null : null;
    const origLang = typeof r.original_language === 'string' ? r.original_language : null;
    const origCountries = Array.isArray(r.origin_country)
      ? (r.origin_country as string[]).filter(Boolean)
      : [];
    const { isBrazilian } = isBrazilianOrJapaneseTmdb(origLang, origCountries);
    const normalized = normalizeTmdbSummary(r, fallbackType, enTitle, {
      posterPath: isBrazilian ? r.poster_path || enMatch?.poster_path : enMatch?.poster_path || r.poster_path,
      backdropPath: isBrazilian
        ? r.backdrop_path || enMatch?.backdrop_path
        : enMatch?.backdrop_path || r.backdrop_path,
      overview: ptOverviewByKey.get(k) || null,
    });
    if (normalized) merged.push(normalized);
  }

  const finalResults = merged.slice(0, 15);
  const ttlMs = finalResults.length > 0 ? 30 * 24 * 60 * 60 * 1000 : DAILY_TTL_MS;
  const nowIso = new Date().toISOString();
  await upsertAtlasCacheSafe(admin, {
    cache_key: cacheKey,
    media_type: 'ANIME',
    anilist_id: 0,
    payload: { results: finalResults },
    expires_at: new Date(Date.now() + ttlMs).toISOString(),
    updated_at: nowIso,
  });

  return finalResults;
}

const CREW_PRIORITY_ORDER: Record<string, number> = {
  Director: 1,
  Creator: 2,
  Showrunner: 3,
  'Series Director': 4,
  Screenplay: 5,
  Writer: 6,
  Story: 7,
  Novel: 8,
  Characters: 9,
  'Executive Producer': 10,
  Producer: 11,
  'Director of Photography': 12,
  Cinematography: 13,
  'Original Music Composer': 14,
  Music: 15,
  Editor: 16,
  'Production Design': 17,
  'Art Direction': 18,
  'Costume Design': 19,
};

function extractContentRating(
  raw: Record<string, unknown>,
  mediaType: 'movie' | 'tv',
): string | null {
  if (mediaType === 'tv') {
    const list = ((raw.content_ratings as { results?: Array<{ iso_3166_1?: string; rating?: string }> })?.results || []);
    const br = list.find((x) => x.iso_3166_1 === 'BR' && x.rating);
    const us = list.find((x) => x.iso_3166_1 === 'US' && x.rating);
    return br?.rating || us?.rating || null;
  }
  const list = ((raw.release_dates as { results?: Array<{ iso_3166_1?: string; release_dates?: Array<{ certification?: string }> }> })?.results || []);
  const findCert = (country: string) => {
    const entry = list.find((x) => x.iso_3166_1 === country);
    const found = (entry?.release_dates || []).find((d) => d.certification && d.certification.trim());
    return found?.certification?.trim() || null;
  };
  return findCert('BR') || findCert('US') || null;
}

function pickBestTmdbImagePath(
  images: unknown,
  preferredLang: 'en' | 'pt' | 'ja',
  fallbackPath: unknown,
): string | null {
  if (Array.isArray(images) && images.length > 0) {
    const list = images as Array<{
      file_path?: string;
      iso_639_1?: string | null;
      vote_average?: number;
      vote_count?: number;
    }>;
    const score = (img: { vote_average?: number; vote_count?: number }) =>
      (Number(img.vote_count) || 0) > 0
        ? (Number(img.vote_average) || 0) * 10 + Math.min(20, Number(img.vote_count) || 0)
        : 0;
    const matchingLang = list
      .filter((img) => typeof img.file_path === 'string' && img.file_path.startsWith('/') && img.iso_639_1 === preferredLang)
      .sort((a, b) => score(b) - score(a));
    if (matchingLang[0]?.file_path) return matchingLang[0].file_path;

    const textless = list
      .filter((img) => typeof img.file_path === 'string' && img.file_path.startsWith('/') && img.iso_639_1 == null)
      .sort((a, b) => score(b) - score(a));
    if (textless[0]?.file_path) return textless[0].file_path;
  }
  return typeof fallbackPath === 'string' && fallbackPath.startsWith('/') ? fallbackPath : null;
}

async function fetchAndCacheTmdbDossier(
  admin: SupabaseClient,
  tmdbId: number,
  mediaType: 'movie' | 'tv',
): Promise<Record<string, unknown>> {
  const cacheKey = `tmdb:v6:${mediaType}:${tmdbId}`;
  const { data: cached } = await readAtlasCacheSafe(admin, cacheKey, 'payload,expires_at');
  if (cached?.payload && cached.expires_at && Date.parse(String(cached.expires_at)) > Date.now()) {
    const cachedPayload = cached.payload as Record<string, unknown>;
    if (
      mediaType === 'tv' &&
      typeof cachedPayload.overview === 'string' &&
      cachedPayload.overview.trim() &&
      Array.isArray(cachedPayload.seasons) &&
      cachedPayload.seasons.length === 1
    ) {
      const onlySeason = cachedPayload.seasons[0] as Record<string, unknown>;
      const sOverview = typeof onlySeason?.overview === 'string' ? onlySeason.overview.trim() : '';
      if (!sOverview) {
        return {
          ...cachedPayload,
          seasons: [{ ...onlySeason, overview: cachedPayload.overview.trim() }],
        };
      }
    }
    return cachedPayload;
  }

  const append =
    mediaType === 'tv'
      ? 'credits,aggregate_credits,videos,recommendations,similar,external_ids,content_ratings'
      : 'credits,videos,recommendations,similar,external_ids,release_dates';

  const raw = await tmdbFetch<Record<string, unknown>>(`/${mediaType}/${tmdbId}`, {
    language: 'pt-BR',
    append_to_response: append,
  });

  const originCountries = Array.isArray(raw.origin_country)
    ? (raw.origin_country as string[]).filter(Boolean)
    : Array.isArray(raw.production_countries)
      ? (raw.production_countries as Array<{ iso_3166_1?: string }>)
          .map((c) => String(c?.iso_3166_1 || '').trim())
          .filter(Boolean)
      : [];
  const originalLanguage =
    typeof raw.original_language === 'string' ? raw.original_language : null;

  let overview = typeof raw.overview === 'string' && raw.overview.trim() ? raw.overview.trim() : null;
  let tagline = typeof raw.tagline === 'string' && raw.tagline.trim() ? raw.tagline.trim() : null;
  let englishTitle: string | null = null;
  let englishPosterPath: string | null = null;
  let englishBackdropPath: string | null = null;

  // Try pt-PT synopsis when pt-BR overview is missing so synopses stay in Portuguese
  if (!overview) {
    try {
      const ptRaw = await tmdbFetch<Record<string, unknown>>(`/${mediaType}/${tmdbId}`, {
        language: 'pt-PT',
      });
      if (typeof ptRaw.overview === 'string' && ptRaw.overview.trim()) {
        overview = ptRaw.overview.trim();
      }
      if (!tagline && typeof ptRaw.tagline === 'string' && ptRaw.tagline.trim()) {
        tagline = ptRaw.tagline.trim();
      }
    } catch {
      // non-fatal pt-PT fallback
    }
  }

  const { isBrazilian } = isBrazilianOrJapaneseTmdb(originalLanguage, originCountries);

  let englishSeasonOverviews = new Map<number, string>();
  // Para obras estrangeiras, busca metadados e pôsteres em inglês (ou sem texto).
  // Para obras brasileiras, preserva título e pôster em português do Brasil.
  if (!isBrazilian) {
    try {
      const enRaw = await tmdbFetch<Record<string, unknown>>(`/${mediaType}/${tmdbId}`, {
        language: 'en-US',
        append_to_response: 'images',
        include_image_language: 'en,null',
      });
      if (!overview && typeof enRaw.overview === 'string' && enRaw.overview.trim()) {
        overview = enRaw.overview.trim();
      }
      if (!tagline && typeof enRaw.tagline === 'string' && enRaw.tagline.trim()) {
        tagline = enRaw.tagline.trim();
      }
      if (mediaType === 'tv' && Array.isArray(enRaw.seasons)) {
        for (const es of enRaw.seasons as Array<Record<string, unknown>>) {
          const sn = Number(es?.season_number);
          const ov = typeof es?.overview === 'string' ? es.overview.trim() : '';
          if (Number.isFinite(sn) && ov) {
            englishSeasonOverviews.set(sn, ov);
          }
        }
      }
      const enName = String(enRaw.title || enRaw.name || '').trim();
      if (enName) englishTitle = enName;
      const enImages = enRaw.images as { posters?: unknown[]; backdrops?: unknown[] } | undefined;
      englishPosterPath = pickBestTmdbImagePath(enImages?.posters, 'en', enRaw.poster_path);
      englishBackdropPath = pickBestTmdbImagePath(enImages?.backdrops, 'en', enRaw.backdrop_path);
    } catch {
      // keep PT-BR data if en-US request fails
    }
  }

  // Cast normalization (use aggregate_credits on TV when richer)
  const rawAggCast = ((raw.aggregate_credits as { cast?: Array<Record<string, unknown>> })?.cast || []);
  const rawCreditsCast = ((raw.credits as { cast?: Array<Record<string, unknown>> })?.cast || []);
  const castSource = mediaType === 'tv' && rawAggCast.length ? rawAggCast : rawCreditsCast;
  const cast = castSource
    .map((c) => {
      const rolesArr = Array.isArray(c.roles)
        ? (c.roles as Array<{ character?: string; episode_count?: number }>)
        : [];
      const character = rolesArr.length
        ? rolesArr
            .map((r) => r.character)
            .filter(Boolean)
            .slice(0, 2)
            .join(' / ')
        : typeof c.character === 'string'
          ? c.character
          : '';
      return {
        id: Number(c.id),
        name: String(c.name || '').trim(),
        character: character.trim(),
        profileUrl: tmdbImg(c.profile_path, 'w185'),
        episodeCount:
          Number.isFinite(Number(c.total_episode_count))
            ? Number(c.total_episode_count)
            : null,
        order: Number.isFinite(Number(c.order)) ? Number(c.order) : 999,
      };
    })
    .filter((c) => Number.isFinite(c.id) && c.name)
    .sort((a, b) => a.order - b.order)
    .slice(0, 18);

  // Crew normalization: creators + prioritized key technical roles
  const crewByKey = new Map<
    string,
    {
      id: number;
      name: string;
      jobs: string[];
      department: string;
      profileUrl: string | null;
      priority: number;
    }
  >();

  const pushCrew = (
    id: number,
    name: string,
    job: string,
    department: string,
    profilePath: unknown,
  ) => {
    if (!Number.isFinite(id) || !name) return;
    const key = String(id);
    const priority = CREW_PRIORITY_ORDER[job] ?? 50;
    const existing = crewByKey.get(key);
    if (existing) {
      if (job && !existing.jobs.includes(job)) existing.jobs.push(job);
      existing.priority = Math.min(existing.priority, priority);
      if (!existing.profileUrl) existing.profileUrl = tmdbImg(profilePath, 'w185');
      return;
    }
    crewByKey.set(key, {
      id,
      name,
      jobs: job ? [job] : [],
      department,
      profileUrl: tmdbImg(profilePath, 'w185'),
      priority,
    });
  };

  if (Array.isArray(raw.created_by)) {
    for (const creator of raw.created_by as Array<Record<string, unknown>>) {
      pushCrew(
        Number(creator.id),
        String(creator.name || '').trim(),
        'Creator',
        'Writing',
        creator.profile_path,
      );
    }
  }

  const rawCrew = ((raw.credits as { crew?: Array<Record<string, unknown>> })?.crew || []);
  for (const member of rawCrew) {
    pushCrew(
      Number(member.id),
      String(member.name || '').trim(),
      String(member.job || '').trim(),
      String(member.department || '').trim(),
      member.profile_path,
    );
  }
  if (mediaType === 'tv') {
    const aggCrew = ((raw.aggregate_credits as { crew?: Array<Record<string, unknown>> })?.crew || []);
    for (const member of aggCrew) {
      const topJob = Array.isArray(member.jobs)
        ? String((member.jobs[0] as { job?: string } | undefined)?.job || '')
        : '';
      pushCrew(
        Number(member.id),
        String(member.name || '').trim(),
        topJob.trim(),
        String(member.department || '').trim(),
        member.profile_path,
      );
    }
  }

  const crew = [...crewByKey.values()]
    .sort((a, b) => a.priority - b.priority)
    .slice(0, 24)
    .map((m) => ({
      id: m.id,
      name: m.name,
      job: m.jobs.slice(0, 3).join(' · '),
      department: m.department,
      profileUrl: m.profileUrl,
    }));

  // Franchise / Collection for movies
  let collection: Record<string, unknown> | null = null;
  const colRaw = raw.belongs_to_collection as { id?: number; name?: string } | null | undefined;
  if (mediaType === 'movie' && colRaw?.id && Number.isSafeInteger(Number(colRaw.id))) {
    try {
      const colData = await tmdbFetch<Record<string, unknown>>(`/collection/${Number(colRaw.id)}`, {
        language: 'pt-BR',
      });
      const parts = Array.isArray(colData.parts)
        ? (colData.parts as Array<Record<string, unknown>>)
            .map((p) => normalizeTmdbSummary(p, 'movie'))
            .filter((x): x is Record<string, unknown> => x !== null)
            .sort((a, b) => String(a.releaseDate || '9999').localeCompare(String(b.releaseDate || '9999')))
        : [];
      collection = {
        id: Number(colData.id || colRaw.id),
        name: String(colData.name || colRaw.name || 'Coleção').trim(),
        overview: typeof colData.overview === 'string' ? colData.overview.trim() || null : null,
        posterUrl: tmdbImg(colData.poster_path, 'w500'),
        backdropUrl: tmdbImg(colData.backdrop_path, 'w1280'),
        parts,
      };
    } catch {
      // ignore collection fetch errors
    }
  }

  // Seasons for TV series (with /tv/{id}/season/{n} fallback when overview is empty)
  const seasons =
    mediaType === 'tv' && Array.isArray(raw.seasons)
      ? (raw.seasons as Array<Record<string, unknown>>)
          .map((s) => {
            const seasonNumber = Number(s.season_number ?? 0);
            const ptOverview = typeof s.overview === 'string' && s.overview.trim() ? s.overview.trim() : null;
            return {
              id: Number(s.id),
              seasonNumber,
              name: String(s.name || `Temporada ${s.season_number ?? ''}`).trim(),
              episodeCount: Number(s.episode_count ?? 0),
              airDate: typeof s.air_date === 'string' && s.air_date ? s.air_date : null,
              posterUrl: tmdbImg(s.poster_path, 'w342'),
              overview: ptOverview || englishSeasonOverviews.get(seasonNumber) || null,
            };
          })
          .filter((s) => s.episodeCount > 0 || s.seasonNumber > 0)
          .sort((a, b) => a.seasonNumber - b.seasonNumber)
      : [];

  if (mediaType === 'tv' && seasons.length > 0) {
    const missingOverviewTargets = seasons
      .filter((s) => !s.overview && s.seasonNumber > 0)
      .slice(0, 6);
    if (missingOverviewTargets.length > 0) {
      await Promise.all(
        missingOverviewTargets.map(async (seasonItem) => {
          try {
            const ptSeason = await tmdbFetch<Record<string, unknown>>(
              `/tv/${tmdbId}/season/${seasonItem.seasonNumber}`,
              { language: 'pt-BR' },
            );
            const ptOv = typeof ptSeason?.overview === 'string' ? ptSeason.overview.trim() : '';
            if (ptOv) {
              seasonItem.overview = ptOv;
              return;
            }
          } catch {
            // non-fatal PT-BR season fallback
          }
          if (!isBrazilian) {
            try {
              const enSeason = await tmdbFetch<Record<string, unknown>>(
                `/tv/${tmdbId}/season/${seasonItem.seasonNumber}`,
                { language: 'en-US' },
              );
              const enOv = typeof enSeason?.overview === 'string' ? enSeason.overview.trim() : '';
              if (enOv) {
                seasonItem.overview = enOv;
              }
            } catch {
              // non-fatal EN season fallback
            }
          }
        }),
      );
    }
    if (seasons.length === 1 && !seasons[0].overview && overview) {
      seasons[0].overview = overview;
    }
  }

  // Trailer (YouTube only, strictly validated ID)
  const videos = ((raw.videos as { results?: Array<Record<string, unknown>> })?.results || []);
  const ytVideos = videos.filter(
    (v) =>
      v.site === 'YouTube' &&
      typeof v.key === 'string' &&
      /^[a-zA-Z0-9_-]{6,32}$/.test(v.key) &&
      (v.type === 'Trailer' || v.type === 'Teaser'),
  );
  const pickedVideo =
    ytVideos.find((v) => v.type === 'Trailer' && v.iso_639_1 === 'pt') ||
    ytVideos.find((v) => v.type === 'Trailer' && v.official === true) ||
    ytVideos.find((v) => v.type === 'Trailer') ||
    ytVideos[0];

  const extIds = (raw.external_ids as Record<string, unknown>) || {};
  const imdbId =
    typeof extIds.imdb_id === 'string' && /^tt\d{5,12}$/.test(extIds.imdb_id)
      ? extIds.imdb_id
      : null;

  const recs = (((raw.recommendations as { results?: Array<Record<string, unknown>> })?.results) || [])
    .map((r) => normalizeTmdbSummary(r, mediaType))
    .filter((x): x is Record<string, unknown> => x !== null)
    .slice(0, 20);

  const sim = (((raw.similar as { results?: Array<Record<string, unknown>> })?.results) || [])
    .map((r) => normalizeTmdbSummary(r, mediaType))
    .filter((x): x is Record<string, unknown> => x !== null)
    .slice(0, 20);

  const releaseDate =
    typeof raw.release_date === 'string' && raw.release_date
      ? raw.release_date
      : typeof raw.first_air_date === 'string' && raw.first_air_date
        ? raw.first_air_date
        : null;
  const lastAirDate =
    typeof raw.last_air_date === 'string' && raw.last_air_date ? raw.last_air_date : null;
  const yearMatch = releaseDate?.match(/^(\d{4})/);

  const episodeRunTimes = Array.isArray(raw.episode_run_time)
    ? (raw.episode_run_time as unknown[]).map(Number).filter((n) => Number.isFinite(n) && n > 0)
    : [];
  const runtimeMinutes =
    mediaType === 'movie'
      ? Number.isFinite(Number(raw.runtime)) && Number(raw.runtime) > 0
        ? Number(raw.runtime)
        : null
      : episodeRunTimes[0] ?? null;

  const lastEpRaw =
    mediaType === 'tv' && raw.last_episode_to_air && typeof raw.last_episode_to_air === 'object'
      ? (raw.last_episode_to_air as Record<string, unknown>)
      : null;
  const nextEpRaw =
    mediaType === 'tv' && raw.next_episode_to_air && typeof raw.next_episode_to_air === 'object'
      ? (raw.next_episode_to_air as Record<string, unknown>)
      : null;

  const ptTitle = String(
    raw.title || raw.name || raw.original_title || raw.original_name || '',
  ).trim();
  const originalTitle =
    String(raw.original_title || raw.original_name || '').trim() || null;
  const resolvedTitle = resolveTmdbTitleForServer({
    ptTitle,
    originalTitle,
    englishTitle,
    originalLanguage,
    originCountries,
  });
  const preferredPosterPath = isBrazilian ? raw.poster_path : englishPosterPath || raw.poster_path;
  const preferredBackdropPath = isBrazilian ? raw.backdrop_path : englishBackdropPath || raw.backdrop_path;

  const dossier: Record<string, unknown> = {
    id: tmdbId,
    mediaType,
    title: resolvedTitle,
    originalTitle,
    englishTitle,
    tagline,
    overview,
    posterUrl: tmdbImg(preferredPosterPath, 'w500'),
    backdropUrl: tmdbImg(preferredBackdropPath, 'w1280'),
    status: typeof raw.status === 'string' ? raw.status : null,
    releaseDate,
    lastAirDate,
    year: yearMatch ? Number(yearMatch[1]) : null,
    runtimeMinutes,
    numberOfSeasons:
      mediaType === 'tv' && Number.isFinite(Number(raw.number_of_seasons))
        ? Number(raw.number_of_seasons)
        : null,
    numberOfEpisodes:
      mediaType === 'tv' && Number.isFinite(Number(raw.number_of_episodes))
        ? Number(raw.number_of_episodes)
        : null,
    lastAiredSeason:
      lastEpRaw && Number.isFinite(Number(lastEpRaw.season_number))
        ? Number(lastEpRaw.season_number)
        : null,
    lastAiredEpisode:
      lastEpRaw && Number.isFinite(Number(lastEpRaw.episode_number))
        ? Number(lastEpRaw.episode_number)
        : null,
    nextAiredSeason:
      nextEpRaw && Number.isFinite(Number(nextEpRaw.season_number))
        ? Number(nextEpRaw.season_number)
        : null,
    nextAiredEpisode:
      nextEpRaw && Number.isFinite(Number(nextEpRaw.episode_number))
        ? Number(nextEpRaw.episode_number)
        : null,
    voteAverage:
      raw.vote_average != null && Number.isFinite(Number(raw.vote_average)) && Number(raw.vote_average) > 0
        ? Math.round(Number(raw.vote_average) * 10) / 10
        : null,
    voteCount: Number.isFinite(Number(raw.vote_count)) ? Number(raw.vote_count) : null,
    contentRating: extractContentRating(raw, mediaType),
    genres: Array.isArray(raw.genres)
      ? (raw.genres as Array<{ name?: string }>).map((g) => String(g?.name || '').trim()).filter(Boolean)
      : [],
    networks: Array.isArray(raw.networks)
      ? (raw.networks as Array<{ name?: string }>).map((n) => String(n?.name || '').trim()).filter(Boolean)
      : [],
    studios: Array.isArray(raw.production_companies)
      ? (raw.production_companies as Array<{ name?: string }>)
          .map((c) => String(c?.name || '').trim())
          .filter(Boolean)
          .slice(0, 4)
      : [],
    originCountries,
    originalLanguage,
    imdbId,
    tmdbUrl: `https://www.themoviedb.org/${mediaType}/${tmdbId}`,
    trailerUrl: pickedVideo ? `https://www.youtube.com/watch?v=${pickedVideo.key}` : null,
    trailerName: pickedVideo && typeof pickedVideo.name === 'string' ? pickedVideo.name : null,
    cast,
    crew,
    seasons,
    collection,
    recommendations: recs,
    similar: sim,
  };

  const nowIso = new Date().toISOString();
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  await upsertAtlasCacheSafe(admin, {
    cache_key: cacheKey,
    media_type: 'ANIME',
    anilist_id: tmdbId,
    payload: dossier,
    expires_at: expiresAt,
    updated_at: nowIso,
  });

  return dossier;
}

Deno.serve(async (req: Request) => {
  const headers = corsHeaders(req);
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers });
  }
  if (req.method !== 'POST') {
    return Response.json({ error: 'Method not allowed' }, { status: 405, headers });
  }

  const supabaseUrl = (Deno.env.get('SUPABASE_URL') || '').trim();
  const anonKey = (Deno.env.get('SUPABASE_ANON_KEY') || '').trim();
  const serviceKey = (
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ||
    Deno.env.get('SUPABASE_SECRET_KEY') ||
    ''
  ).trim();
  if (!supabaseUrl || !anonKey || !serviceKey) {
    return Response.json(
      { error: 'Configuração do servidor ausente (SUPABASE_URL / ANON / SERVICE_ROLE_KEY).' },
      { status: 500, headers },
    );
  }
  if (serviceKey.startsWith('sb_publishable_') || serviceKey === anonKey) {
    return Response.json(
      { error: 'SUPABASE_SERVICE_ROLE_KEY está configurada com uma chave pública (publishable/anon) em vez da chave service_role/secret.' },
      { status: 500, headers },
    );
  }

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const action = String(body.action || '');
  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });

  // Cron mode (for pg_cron or scheduled GitHub Actions)
  if (action === 'cron') {
    const cronSecret = Deno.env.get('ATLAS_CRON_SECRET') || '';
    const providedSecret = req.headers.get('x-cron-secret') || '';
    if (!cronSecret || !constantTimeEqual(cronSecret, providedSecret)) {
      return Response.json({ error: 'Unauthorized' }, { status: 401, headers });
    }
    const { data: users } = await admin
      .from('user_preferences')
      .select('user_id,value')
      .eq('preference_key', 'anilist_username');

    const summary: Array<{ userId: string; status: string }> = [];
    for (const row of (users || []).slice(0, 10)) {
      const uid = String((row as { user_id: string }).user_id);
      const val = (row as { value: string | { name?: string } }).value;
      const uname = typeof val === 'string' ? val.trim() : String(val?.name || '').trim();
      if (!/^[\w-]{2,50}$/.test(uname)) continue;
      try {
        await syncUserCollection(admin, uid, uname, 'MANGA');
        await syncUserCollection(admin, uid, uname, 'ANIME');
        await syncUserActivities(admin, uid, uname, { maxPages: 14 });
        await backfillMissingMangaStaff(admin, uid, 75).catch(() => null);
        summary.push({ userId: uid, status: 'ok' });
      } catch (err) {
        summary.push({ userId: uid, status: err instanceof Error ? err.message : 'error' });
      }
    }
    return Response.json({ ok: true, processed: summary.length, summary }, { headers });
  }

  // Public shared profile (strictly gated by owner-enabled share slug; never returns email or unchecked sections)
  if (action === 'get_shared_profile') {
    const rawSlug = String(body.slug || '')
      .trim()
      .toLowerCase();
    if (!/^[a-z0-9-]{4,48}$/.test(rawSlug)) {
      return Response.json({ error: 'Link de compartilhamento inválido.' }, { status: 400, headers });
    }
    const { data: slugRow } = await readAtlasCacheSafe(
      admin,
      `share_slug:${rawSlug}`,
      'payload',
    );
    let slugMeta = (slugRow?.payload || null) as {
      userId?: string;
      enabled?: boolean;
      sections?: string[];
    } | null;

    // Fallback: look up directly in user_preferences if the share_slug cache row wasn't written yet
    // (for example, when saved before the media_type CHECK constraint migration was applied).
    if (!slugMeta?.userId) {
      const { data: prefCandidates } = await admin
        .from('user_preferences')
        .select('user_id, value')
        .eq('preference_key', 'share_profile_settings')
        .limit(500);
      const matched = (prefCandidates || []).find((row) => {
        const val = (row as { value?: { slug?: string } }).value;
        return String(val?.slug || '').trim().toLowerCase() === rawSlug;
      }) as { user_id: string; value?: { enabled?: boolean; slug?: string; sections?: string[] } } | undefined;
      if (matched?.user_id) {
        slugMeta = {
          userId: String(matched.user_id),
          enabled: Boolean(matched.value?.enabled),
          sections: Array.isArray(matched.value?.sections) ? matched.value!.sections : [],
        };
      }
    }

    if (!slugMeta?.userId) {
      return Response.json(
        {
          code: 'not_found',
          error:
            'Este perfil compartilhado não foi encontrado. Verifique se o proprietário já ativou e salvou o link público em "Compartilhar perfil".',
        },
        { status: 404, headers },
      );
    }
    if (!slugMeta.enabled) {
      return Response.json(
        {
          code: 'disabled',
          error:
            'Este perfil está privado no momento. Ative a chave "Link público ativado" e clique em "Salvar compartilhamento" para liberar o acesso somente leitura.',
        },
        { status: 404, headers },
      );
    }

    const ownerId = String(slugMeta.userId);
    const { data: ownerPrefRow } = await admin
      .from('user_preferences')
      .select('value')
      .eq('user_id', ownerId)
      .eq('preference_key', 'share_profile_settings')
      .maybeSingle();
    const liveShare = (ownerPrefRow?.value || null) as {
      enabled?: boolean;
      slug?: string;
      sections?: string[];
      updatedAt?: string | null;
    } | null;
    if (!liveShare?.enabled || String(liveShare.slug || '').toLowerCase() !== rawSlug) {
      return Response.json(
        {
          code: 'disabled',
          error:
            'Este link de compartilhamento está desativado pelo proprietário. Peça para ativar e salvar o compartilhamento.',
        },
        { status: 404, headers },
      );
    }

    const VALID_SHARE_SECTIONS = new Set([
      'perfil',
      'acompanhamento',
      'mangas',
      'animes',
      'series',
      'filmes',
      'quadrinhos',
      'criticas',
      'ranking',
      'estatisticas',
      'retrospectiva',
    ]);
    const allowedSections = (Array.isArray(liveShare.sections) ? liveShare.sections : []).filter(
      (s): s is string => VALID_SHARE_SECTIONS.has(String(s)),
    );
    const allowedSet = new Set(allowedSections);

    const needsMangas =
      allowedSet.has('mangas') ||
      allowedSet.has('perfil') ||
      allowedSet.has('acompanhamento') ||
      allowedSet.has('ranking') ||
      allowedSet.has('estatisticas') ||
      allowedSet.has('retrospectiva');
    const needsAnimes =
      allowedSet.has('animes') ||
      allowedSet.has('perfil') ||
      allowedSet.has('acompanhamento') ||
      allowedSet.has('ranking') ||
      allowedSet.has('estatisticas') ||
      allowedSet.has('retrospectiva');
    const needsWatch =
      allowedSet.has('animes') ||
      allowedSet.has('series') ||
      allowedSet.has('filmes') ||
      allowedSet.has('perfil') ||
      allowedSet.has('acompanhamento') ||
      allowedSet.has('estatisticas') ||
      allowedSet.has('retrospectiva');

    const fetchRows = async (
      table: string,
      columns: string,
      orderCol: string | null,
      maxRows: number,
      tieBreakerCol: string | string[] | null = null,
    ) => {
      const out: Array<Record<string, unknown>> = [];
      const pageSize = 500;
      const tieBreakers = Array.isArray(tieBreakerCol)
        ? tieBreakerCol
        : tieBreakerCol
          ? [tieBreakerCol]
          : [];
      for (let from = 0; from < maxRows; from += pageSize) {
        let batch: Array<Record<string, unknown>> | null = null;
        let lastErr: unknown = null;
        for (let attempt = 0; attempt < 2; attempt++) {
          let q = admin.from(table).select(columns).eq('user_id', ownerId);
          if (orderCol) q = q.order(orderCol, { ascending: false, nullsFirst: false });
          for (const tb of tieBreakers) {
            q = q.order(tb, { ascending: true });
          }
          q = q.range(from, from + pageSize - 1);
          const { data, error } = await q;
          if (!error) {
            batch = (data || []) as Array<Record<string, unknown>>;
            lastErr = null;
            break;
          }
          lastErr = error;
          if (attempt === 0) {
            await new Promise((resolve) => setTimeout(resolve, 250));
          }
        }
        if (lastErr || batch === null) {
          throw new Error(
            `Falha ao carregar ${table} (offset ${from}): ${
              lastErr && typeof lastErr === 'object' && 'message' in lastErr
                ? String((lastErr as { message?: unknown }).message || 'erro desconhecido')
                : 'erro desconhecido'
            }`,
          );
        }
        out.push(...batch);
        if (batch.length < pageSize) break;
      }
      return out;
    };

    const [
      ownerProfileRes,
      prefsRes,
      animeProgressRes,
      syncRes,
      libRows,
      watchRows,
      ratingRows,
      revIdxRes,
    ] = await Promise.all([
      admin
        .from('atlas_profiles')
        .select('display_name, role, email')
        .eq('user_id', ownerId)
        .maybeSingle(),
      admin
        .from('user_preferences')
        .select('preference_key, value')
        .eq('user_id', ownerId)
        .in('preference_key', [
          'anilist_username',
          'hidden_library_ids',
          'anime_covers_cache',
          'tmdb_covers_cache',
          'aliases',
          'media_category_overrides',
          'activity-date-overrides',
          'chapter_refs',
          'chapter_sources_cache',
          'anilist_activities_cache',
          'comics_library',
          'profile_banner',
          'mangas_banner',
          'animes_banner',
          'series_banner',
          'filmes_banner',
        ]),
      needsWatch
        ? admin
            .from('user_preferences')
            .select('preference_key, value')
            .eq('user_id', ownerId)
            .like('preference_key', 'anime-progress:%')
        : Promise.resolve({ data: [] as Array<{ preference_key?: string; value?: unknown }> }),
      admin.from('sync_state').select('media_type, last_success').eq('user_id', ownerId),
      needsMangas || needsAnimes
        ? fetchRows(
            'library_entries',
            'media_type, anilist_id, status, progress, personal_score, payload',
            'updated_at',
            50000,
            ['media_type', 'anilist_id'],
          )
        : Promise.resolve([]),
      needsWatch
        ? fetchRows(
            'watch_events',
            'source, source_event_id, crunchyroll_series_id, watched_at, completed, playhead_seconds, duration_ms, payload',
            'watched_at',
            50000,
            'source_event_id',
          )
        : Promise.resolve([]),
      allowedSet.has('ranking') || allowedSet.has('perfil') || allowedSet.has('estatisticas') || allowedSet.has('retrospectiva')
        ? fetchRows('critical_ratings', 'media_type, anilist_id, dimensions', null, 10000)
        : Promise.resolve([]),
      allowedSet.has('criticas')
        ? readCommunityReviewsResilient(admin, ownerId).catch(() => [])
        : Promise.resolve([]),
    ]);

    const prefMap: Record<string, unknown> = {};
    for (const p of (prefsRes.data || []) as Array<{ preference_key?: string; value?: unknown }>) {
      if (p.preference_key) prefMap[p.preference_key] = p.value;
    }

    const animeMetadataMap: Record<string, unknown> = {};
    for (const row of (animeProgressRes.data || []) as Array<{
      preference_key?: string;
      value?: unknown;
    }>) {
      const k = String(row.preference_key || '');
      if (k.startsWith('anime-progress:') && row.value && typeof row.value === 'object') {
        animeMetadataMap[k.slice(15)] = row.value;
      }
    }

    const rawUser = prefMap.anilist_username;
    const anilistUsername =
      typeof rawUser === 'string'
        ? rawUser.trim()
        : rawUser && typeof rawUser === 'object' && typeof (rawUser as { name?: unknown }).name === 'string'
          ? String((rawUser as { name: string }).name).trim()
          : '';
    const safeAniList = /^[\w-]{2,50}$/.test(anilistUsername) ? anilistUsername : null;
    const ownerProfile = ownerProfileRes.data as { display_name?: string | null; role?: string | null; email?: string | null } | null;
    const ownerEmail = String(ownerProfile?.email || '').trim().toLowerCase();
    const displayName =
      String(ownerProfile?.display_name || '').trim() || safeAniList || 'Usuário Atlas';
    const ownerRole = ownerEmail === ADMIN_OWNER_EMAIL || ownerProfile?.role === 'admin' ? 'admin' : 'member';

    const hiddenObj = (prefMap.hidden_library_ids || {}) as { MANGA?: unknown[]; ANIME?: unknown[] };
    const hiddenManga = new Set((Array.isArray(hiddenObj.MANGA) ? hiddenObj.MANGA : []).map(Number));
    const hiddenAnime = new Set((Array.isArray(hiddenObj.ANIME) ? hiddenObj.ANIME : []).map(Number));

    const mapLib = (row: Record<string, unknown>) => {
      const payload = (row.payload && typeof row.payload === 'object' ? row.payload : {}) as Record<string, unknown>;
      const mediaType = String(row.media_type || 'MANGA').toUpperCase() === 'ANIME' ? 'ANIME' : 'MANGA';
      return {
        media_type: mediaType,
        anilist_id: Number(row.anilist_id),
        status: (row.status as string | null) ?? (payload.status as string | null) ?? null,
        progress: Number(row.progress ?? payload.progress ?? 0) || 0,
        progressVolumes: Number(payload.progressVolumes ?? 0) || undefined,
        score: Number(row.personal_score ?? payload.score ?? 0) || 0,
        updatedAt: typeof payload.updatedAt === 'number' ? payload.updatedAt : null,
        notes: null,
        startedAt: payload.startedAt || null,
        completedAt: payload.completedAt || null,
        media: (payload.media && typeof payload.media === 'object' ? payload.media : { id: Number(row.anilist_id), type: mediaType }) as Record<string, unknown>,
      };
    };

    const mappedMangas = needsMangas
      ? libRows
          .filter((r) => String(r.media_type || '').toUpperCase() !== 'ANIME' && !hiddenManga.has(Number(r.anilist_id)))
          .map(mapLib)
      : [];
    const mappedAnimes = needsAnimes
      ? libRows
          .filter((r) => String(r.media_type || '').toUpperCase() === 'ANIME' && !hiddenAnime.has(Number(r.anilist_id)))
          .map(mapLib)
      : [];

    const mappedWatch = needsWatch
      ? watchRows.map((row) => {
          const payload = (row.payload && typeof row.payload === 'object' ? row.payload : {}) as Record<string, unknown>;
          return {
            id: String(row.source_event_id || payload.id || ''),
            episode_id: payload.episode_id ?? row.source_event_id ?? null,
            series_total_episodes: payload.series_total_episodes ?? null,
            series_id: (row.crunchyroll_series_id as string | null) ?? (payload.series_id as string | null) ?? null,
            series: String(payload.series || ''),
            season: payload.season != null ? Number(payload.season) : null,
            episode: payload.episode != null ? Number(payload.episode) : null,
            title: String(payload.title || ''),
            date: (row.watched_at as string | null) ?? (payload.date as string | null) ?? null,
            playhead: row.playhead_seconds != null ? Number(row.playhead_seconds) : null,
            duration_ms: row.duration_ms != null ? Number(row.duration_ms) : null,
            completed: Boolean(row.completed ?? payload.completed),
            thumbnail: typeof payload.thumbnail === 'string' ? payload.thumbnail : null,
            metadata: Boolean(payload.metadata),
            provider: String(payload.provider || row.source || 'crunchyroll'),
            media_kind: payload.media_kind ?? undefined,
            jellyfin_library: payload.jellyfin_library ?? null,
            genres: Array.isArray(payload.genres) ? payload.genres : undefined,
            overview: typeof payload.overview === 'string' ? payload.overview : null,
            community_rating: payload.community_rating != null ? Number(payload.community_rating) : null,
            official_rating: typeof payload.official_rating === 'string' ? payload.official_rating : null,
            production_year: payload.production_year != null ? Number(payload.production_year) : null,
            season_id: typeof payload.season_id === 'string' ? payload.season_id : null,
            series_url: typeof payload.series_url === 'string' ? payload.series_url : null,
            episode_url: typeof payload.episode_url === 'string' ? payload.episode_url : null,
          };
        })
      : [];

    const mangaRatings: Record<string, Record<string, number>> = {};
    const animeRatings: Record<string, Record<string, number>> = {};
    for (const r of ratingRows) {
      const dims = r.dimensions && typeof r.dimensions === 'object' ? (r.dimensions as Record<string, number>) : {};
      const id = String(r.anilist_id);
      if (String(r.media_type || '').toUpperCase() === 'ANIME') animeRatings[id] = dims;
      else mangaRatings[id] = dims;
    }

    const lastSync = { manga: null as string | null, anime: null as string | null };
    for (const s of (syncRes.data || []) as Array<{ media_type?: string; last_success?: string | null }>) {
      if (s.media_type === 'MANGA') lastSync.manga = s.last_success ?? null;
      if (s.media_type === 'ANIME') lastSync.anime = s.last_success ?? null;
    }

    const allReviews = Array.isArray(revIdxRes)
      ? (revIdxRes as Array<{ authorUserId?: string }>)
      : [];
    const ownerReviews = allowedSet.has('criticas')
      ? allReviews.filter((r) => String(r.authorUserId || '') === ownerId)
      : [];

    return Response.json(
      {
        ok: true,
        owner: {
          userId: ownerId,
          displayName,
          role: ownerRole,
          anilistUsername: safeAniList,
        },
        share: {
          enabled: true,
          slug: rawSlug,
          sections: allowedSections,
          updatedAt: liveShare.updatedAt || null,
        },
        mangas: mappedMangas,
        animes: mappedAnimes,
        watchEvents: mappedWatch,
        animeMetadata: animeMetadataMap,
        animeCoverCache: (prefMap.anime_covers_cache && typeof prefMap.anime_covers_cache === 'object' ? prefMap.anime_covers_cache : {}) as Record<string, unknown>,
        tmdbCoverCache: (() => {
          const raw = prefMap.tmdb_covers_cache;
          if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {} as Record<string, unknown>;
          const compact: Record<string, unknown> = {};
          for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
            if (!v || typeof v !== 'object' || Array.isArray(v)) continue;
            const item = { ...(v as Record<string, unknown>) };
            delete item.overview;
            delete item.backdrop;
            delete item.backdropUrl;
            compact[k] = item;
          }
          return compact;
        })(),
        categoryOverrides: (prefMap.media_category_overrides && typeof prefMap.media_category_overrides === 'object' && !Array.isArray(prefMap.media_category_overrides) ? prefMap.media_category_overrides : {}) as Record<string, unknown>,
        activityDateOverrides: (prefMap['activity-date-overrides'] && typeof prefMap['activity-date-overrides'] === 'object' && !Array.isArray(prefMap['activity-date-overrides']) ? prefMap['activity-date-overrides'] : {}) as Record<string, unknown>,
        mangaRatings,
        animeRatings,
        aliases: (prefMap.aliases && typeof prefMap.aliases === 'object' ? prefMap.aliases : {}) as Record<string, unknown>,
        chapterRefs: (prefMap.chapter_refs && typeof prefMap.chapter_refs === 'object' ? prefMap.chapter_refs : {}) as Record<string, unknown>,
        chapterSources: (prefMap.chapter_sources_cache && typeof prefMap.chapter_sources_cache === 'object' ? prefMap.chapter_sources_cache : {}) as Record<string, unknown>,
        banners: {
          profile: prefMap.profile_banner || { mode: 'automatic' },
          mangas: prefMap.mangas_banner || { mode: 'automatic' },
          animes: prefMap.animes_banner || { mode: 'automatic' },
          series: prefMap.series_banner || { mode: 'automatic' },
          filmes: prefMap.filmes_banner || { mode: 'automatic' },
        },
        comics: allowedSet.has('quadrinhos') && Array.isArray(prefMap.comics_library) ? prefMap.comics_library : [],
        reviews: ownerReviews,
        ...(() => {
          const wantsActivities =
            allowedSet.has('perfil') ||
            allowedSet.has('mangas') ||
            allowedSet.has('animes') ||
            allowedSet.has('estatisticas') ||
            allowedSet.has('retrospectiva');
          const rawCache = prefMap.anilist_activities_cache as {
            username?: unknown;
            fetchedAt?: unknown;
            activities?: unknown[];
          } | undefined;
          if (!wantsActivities || !rawCache || !Array.isArray(rawCache.activities)) {
            return { activities: [] as Array<Record<string, unknown>>, activityLastSyncedAt: null as number | null };
          }
          const cacheUser = String(rawCache.username || '').trim().toLowerCase();
          if (safeAniList && cacheUser && cacheUser !== safeAniList.toLowerCase()) {
            return { activities: [] as Array<Record<string, unknown>>, activityLastSyncedAt: null as number | null };
          }
          const compactActivities = rawCache.activities
            .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
            .slice()
            .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0))
            .slice(0, 100);
          return {
            activities: compactActivities,
            activityLastSyncedAt:
              typeof rawCache.fetchedAt === 'number' && Number.isFinite(rawCache.fetchedAt)
                ? rawCache.fetchedAt
                : null,
          };
        })(),
        lastSync,
      },
      { headers },
    );
  }

  // User-authenticated actions
  const authHeader = req.headers.get('authorization') || '';
  const token = authHeader.replace(/^Bearer\s+/i, '').trim();
  if (!token) {
    return Response.json({ error: 'Unauthorized' }, { status: 401, headers });
  }

  const authClient = createClient(supabaseUrl, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const {
    data: { user },
    error: authError,
  } = await authClient.auth.getUser(token);
  if (authError || !user) {
    return Response.json({ error: 'Invalid session' }, { status: 401, headers });
  }

  try {
    if (action === 'profile_status') {
      const access = await resolveUserAccess(admin, user);
      return Response.json({ ok: true, ...access }, { headers });
    }

    if (action === 'redeem_invite') {
      const rawCode = String(body.code || '').trim().toUpperCase();
      if (!/^[A-Z0-9-]{6,32}$/.test(rawCode)) {
        return Response.json({ error: 'Código de convite inválido.' }, { status: 400, headers });
      }
      if (isVerifiedOwner(user)) {
        return Response.json(
          { error: 'Sua conta já possui acesso administrativo ativo.' },
          { status: 409, headers },
        );
      }

      // Prevent users who already have a profile or already accepted an invite from reusing links
      let existingProfile: Record<string, unknown> | null = null;
      const existingProfRes = await admin
        .from('atlas_profiles')
        .select('user_id, role, status, invited_by')
        .eq('user_id', user.id)
        .maybeSingle();
      if (
        existingProfRes.error &&
        (/column .* (status|invited_by)/i.test(String(existingProfRes.error.message || '')) ||
          existingProfRes.error.code === '42703')
      ) {
        const legacyProfRes = await admin
          .from('atlas_profiles')
          .select('user_id, role')
          .eq('user_id', user.id)
          .maybeSingle();
        existingProfile = legacyProfRes.data as Record<string, unknown> | null;
      } else if (isMissingTableError(existingProfRes.error)) {
        return Response.json(
          { error: 'Tabela de perfis ainda não aplicada no banco de dados.' },
          { status: 400, headers },
        );
      } else {
        existingProfile = existingProfRes.data as Record<string, unknown> | null;
      }

      if (existingProfile) {
        if (existingProfile.status === 'suspended') {
          return Response.json(
            { error: 'Sua conta está suspensa e não pode utilizar convites.' },
            { status: 403, headers },
          );
        }
        return Response.json(
          { error: 'Sua conta já possui um perfil ativo e não pode reutilizar outro convite.' },
          { status: 409, headers },
        );
      }

      const { data: priorAcceptedInvite, error: priorInvErr } = await admin
        .from('atlas_invites')
        .select('id')
        .eq('accepted_by', user.id)
        .eq('status', 'accepted')
        .limit(1)
        .maybeSingle();
      if (isMissingTableError(priorInvErr)) {
        return Response.json(
          { error: 'Tabela de convites ainda não aplicada no banco de dados.' },
          { status: 400, headers },
        );
      }
      if (priorAcceptedInvite?.id) {
        return Response.json(
          { error: 'Sua conta já utilizou um convite anteriormente.' },
          { status: 409, headers },
        );
      }

      const { data: invite, error: invErr } = await admin
        .from('atlas_invites')
        .select('id, code, email, role, status, expires_at, created_by')
        .eq('code', rawCode)
        .maybeSingle();

      if (isMissingTableError(invErr)) {
        return Response.json(
          { error: 'Tabela de convites ainda não aplicada no banco de dados.' },
          { status: 400, headers },
        );
      }
      if (!invite) {
        return Response.json({ error: 'Convite não encontrado.' }, { status: 404, headers });
      }
      if (invite.status !== 'pending') {
        return Response.json({ error: 'Este convite já foi utilizado ou revogado.' }, { status: 400, headers });
      }
      if (invite.expires_at && Date.parse(invite.expires_at) <= Date.now()) {
        return Response.json({ error: 'Este convite expirou.' }, { status: 400, headers });
      }
      const cleanEmail = (user.email || '').trim().toLowerCase();
      if (invite.email && invite.email.trim().toLowerCase() !== cleanEmail) {
        return Response.json(
          { error: 'Este convite está reservado para outro endereço de e-mail.' },
          { status: 403, headers },
        );
      }

      const assignedRole = invite.role === 'admin' ? 'admin' : 'member';
      const nowIso = new Date().toISOString();
      const { data: claimedInvite, error: claimErr } = await admin
        .from('atlas_invites')
        .update({
          status: 'accepted',
          accepted_by: user.id,
          accepted_at: nowIso,
        })
        .eq('id', invite.id)
        .eq('status', 'pending')
        .select('id')
        .maybeSingle();

      if (claimErr) {
        return Response.json(
          { error: extractErrorMessage(claimErr, 'Não foi possível validar o convite.') },
          { status: 500, headers },
        );
      }
      if (!claimedInvite?.id) {
        return Response.json(
          { error: 'Este convite já foi utilizado ou revogado.' },
          { status: 409, headers },
        );
      }

      await upsertProfileSafe(admin, {
        user_id: user.id,
        email: cleanEmail || user.id,
        display_name: extractUserDisplayName(user),
        role: assignedRole,
        status: 'active',
        permissions: normalizeUserPermissions(assignedRole, null),
        invited_by: invite.created_by ?? null,
        updated_at: nowIso,
      });

      adminUsersEdgeCache = null;
      await deleteAtlasCacheSafe(admin, ADMIN_USERS_SUMMARY_CACHE_KEY);

      return Response.json({ ok: true, role: assignedRole }, { headers });
    }

    if (action === 'admin_list_invites') {
      const access = await resolveUserAccess(admin, user);
      if (access.role !== 'admin') {
        return Response.json({ error: 'Acesso restrito ao administrador.' }, { status: 403, headers });
      }
      if (!access.tablesReady) {
        return Response.json({ ok: true, tablesReady: false, invites: [] }, { headers });
      }
      const { data: invites, error: listErr } = await admin
        .from('atlas_invites')
        .select('id, code, email, note, role, status, created_at, expires_at, accepted_at, accepted_by')
        .order('created_at', { ascending: false })
        .limit(100);
      if (isMissingTableError(listErr)) {
        return Response.json({ ok: true, tablesReady: false, invites: [] }, { headers });
      }
      if (listErr) {
        return Response.json(
          { error: extractErrorMessage(listErr, 'Erro ao listar convites.') },
          { status: 500, headers },
        );
      }

      const rawInvites = (invites || []) as Array<Record<string, unknown>>;
      const accepterIds = [
        ...new Set(
          rawInvites
            .map((inv) => (typeof inv.accepted_by === 'string' ? inv.accepted_by : ''))
            .filter(Boolean),
        ),
      ];

      const profileMap = new Map<string, { email?: string | null; display_name?: string | null }>();
      if (accepterIds.length > 0) {
        const profRes = await admin
          .from('atlas_profiles')
          .select('user_id, email, display_name')
          .in('user_id', accepterIds);
        if (profRes.error && (/display_name/i.test(String(profRes.error.message || '')) || profRes.error.code === '42703')) {
          const fallbackRes = await admin
            .from('atlas_profiles')
            .select('user_id, email')
            .in('user_id', accepterIds);
          for (const p of (fallbackRes.data || []) as Array<{ user_id: string; email?: string | null }>) {
            profileMap.set(p.user_id, { email: p.email ?? null, display_name: null });
          }
        } else {
          for (const p of (profRes.data || []) as Array<{
            user_id: string;
            email?: string | null;
            display_name?: string | null;
          }>) {
            profileMap.set(p.user_id, { email: p.email ?? null, display_name: p.display_name ?? null });
          }
        }

        // Fill any missing name/email from auth.users
        for (const uid of accepterIds) {
          const existing = profileMap.get(uid);
          if (existing?.email && existing?.display_name) continue;
          try {
            const { data: authUserData } = await admin.auth.admin.getUserById(uid);
            const authUser = authUserData?.user;
            if (authUser) {
              profileMap.set(uid, {
                email: existing?.email || authUser.email || null,
                display_name: existing?.display_name || extractUserDisplayName(authUser),
              });
            }
          } catch {
            // non-fatal fallback
          }
        }
      }

      const enrichedInvites = rawInvites.map((inv) => {
        const uid = typeof inv.accepted_by === 'string' ? inv.accepted_by : '';
        const accepter = uid ? profileMap.get(uid) : undefined;
        return {
          ...inv,
          accepted_by_email: accepter?.email ?? null,
          accepted_by_name: accepter?.display_name ?? null,
        };
      });

      return Response.json({ ok: true, tablesReady: true, invites: enrichedInvites }, { headers });
    }

    if (action === 'admin_list_users') {
      const access = await resolveUserAccess(admin, user);
      if (access.role !== 'admin') {
        return Response.json({ error: 'Acesso restrito ao administrador.' }, { status: 403, headers });
      }
      if (!access.tablesReady) {
        return Response.json({ ok: true, tablesReady: false, migrationReady: false, users: [] }, { headers });
      }
      if (
        !body.force &&
        adminUsersEdgeCache &&
        Date.now() - adminUsersEdgeCache.fetchedAt < ADMIN_USERS_EDGE_CACHE_TTL_MS
      ) {
        return Response.json(adminUsersEdgeCache.payload, { headers });
      }
      if (!body.force) {
        const { data: persistedCache } = await readAtlasCacheSafe(
          admin,
          ADMIN_USERS_SUMMARY_CACHE_KEY,
          'payload,expires_at',
        );
        if (
          persistedCache?.payload &&
          persistedCache.expires_at &&
          Date.parse(String(persistedCache.expires_at)) > Date.now()
        ) {
          const payload = persistedCache.payload as Record<string, unknown>;
          adminUsersEdgeCache = { fetchedAt: Date.now(), payload };
          return Response.json(payload, { headers });
        }
      }

      let migrationReady = true;
      let rows: Array<Record<string, unknown>> = [];
      const [fullRes, authResult] = await Promise.all([
        admin
          .from('atlas_profiles')
          .select('user_id, email, display_name, role, status, permissions, created_at, updated_at')
          .order('created_at', { ascending: true })
          .limit(300),
        admin.auth.admin.listUsers({ perPage: 200 }).catch(() => ({ data: null })),
      ]);

      if (
        fullRes.error &&
        (/column .* (display_name|status|permissions)/i.test(String(fullRes.error.message || '')) ||
          fullRes.error.code === '42703')
      ) {
        migrationReady = false;
        const legacyRes = await admin
          .from('atlas_profiles')
          .select('user_id, email, role, created_at, updated_at')
          .order('created_at', { ascending: true })
          .limit(300);
        if (legacyRes.error) {
          return Response.json(
            { error: extractErrorMessage(legacyRes.error, 'Erro ao listar usuários.') },
            { status: 500, headers },
          );
        }
        rows = (legacyRes.data || []) as Array<Record<string, unknown>>;
      } else if (fullRes.error) {
        return Response.json(
          { error: extractErrorMessage(fullRes.error, 'Erro ao listar usuários.') },
          { status: 500, headers },
        );
      } else {
        rows = (fullRes.data || []) as Array<Record<string, unknown>>;
      }

      const authMap = new Map<string, { display_name: string | null; email: string | null; last_sign_in_at: string | null }>();
      for (const u of authResult?.data?.users || []) {
        authMap.set(u.id, {
          display_name: extractUserDisplayName(u),
          email: u.email ?? null,
          last_sign_in_at: u.last_sign_in_at ?? null,
        });
      }

      const sanitizeAniListUsername = (raw: unknown): string | null => {
        const candidate =
          typeof raw === 'string'
            ? raw.trim()
            : raw && typeof raw === 'object' && typeof (raw as { name?: unknown }).name === 'string'
              ? String((raw as { name: string }).name).trim()
              : '';
        return /^[\w-]{2,50}$/.test(candidate) ? candidate : null;
      };

      const inferSummaryProvider = (source: unknown, eventId: unknown): string => {
        const src = String(source || '').trim().toLowerCase();
        if (src === 'hbo') return 'max';
        if (src && src !== 'crunchyroll') return src;
        const idStr = String(eventId || '').trim().toLowerCase();
        if (idStr.startsWith('jf-') || idStr.startsWith('jellyfin:')) return 'jellyfin';
        if (idStr.startsWith('px-') || idStr.startsWith('px:') || idStr.startsWith('plex:')) return 'plex';
        if (idStr.startsWith('nf-') || idStr.startsWith('netflix:')) return 'netflix';
        if (idStr.startsWith('pv-') || idStr.startsWith('primevideo:')) return 'primevideo';
        if (idStr.startsWith('dp-') || idStr.startsWith('disneyplus:')) return 'disneyplus';
        if (idStr.startsWith('max-') || idStr.startsWith('max:') || idStr.startsWith('hbo:')) return 'max';
        return src || 'crunchyroll';
      };

      // Bounded parallel windowed scanner (avoids exact row counts and serial 50-page loops)
      const fetchTableWindowed = async (
        table: string,
        columns: string,
        maxRows: number,
        onRow: (row: Record<string, unknown>) => void,
        concurrency = 4,
      ): Promise<boolean> => {
        const pageSize = 1000;
        let offset = 0;
        while (offset < maxRows) {
          const offsets: number[] = [];
          for (let i = 0; i < concurrency && offset + i * pageSize < maxRows; i += 1) {
            offsets.push(offset + i * pageSize);
          }
          const results = await Promise.all(
            offsets.map((from) =>
              admin
                .from(table)
                .select(columns)
                .range(from, from + pageSize - 1),
            ),
          );
          let reachedEnd = false;
          for (const res of results) {
            if (res.error) {
              if (isMissingTableError(res.error)) return false;
              throw res.error;
            }
            const batch = (res.data || []) as Array<Record<string, unknown>>;
            for (const row of batch) onRow(row);
            if (batch.length < pageSize) {
              reachedEnd = true;
            }
          }
          if (reachedEnd) return false;
          offset += offsets.length * pageSize;
        }
        return true;
      };

      const summaryMap = new Map<
        string,
        {
          mangaCount: number;
          animeCount: number;
          watchEventCount: number;
          streamingCounts: Record<string, number>;
          anilistUsername: string | null;
        }
      >();
      const ensureSummary = (uid: string) => {
        let entry = summaryMap.get(uid);
        if (!entry) {
          entry = {
            mangaCount: 0,
            animeCount: 0,
            watchEventCount: 0,
            streamingCounts: {},
            anilistUsername: null,
          };
          summaryMap.set(uid, entry);
        }
        return entry;
      };

      let importSummaryReady = true;
      try {
        const userIds = rows.map((r) => String(r.user_id || '')).filter(Boolean);
        const prefPromise = userIds.length
          ? admin
              .from('user_preferences')
              .select('user_id, value')
              .eq('preference_key', 'anilist_username')
              .in('user_id', userIds.slice(0, 300))
          : Promise.resolve({ data: [], error: null });

        const [prefRes] = await Promise.all([
          prefPromise,
          fetchTableWindowed(
            'watch_events',
            'user_id, source, source_event_id',
            24000,
            (row) => {
              const uid = String(row.user_id || '');
              if (!uid) return;
              const s = ensureSummary(uid);
              s.watchEventCount += 1;
              const provider = inferSummaryProvider(row.source, row.source_event_id);
              s.streamingCounts[provider] = (s.streamingCounts[provider] || 0) + 1;
            },
            4,
          ),
          fetchTableWindowed(
            'library_entries',
            'user_id, media_type',
            24000,
            (row) => {
              const uid = String(row.user_id || '');
              if (!uid) return;
              const s = ensureSummary(uid);
              if (String(row.media_type || '').toUpperCase() === 'ANIME') s.animeCount += 1;
              else s.mangaCount += 1;
            },
            4,
          ),
        ]);

        if (prefRes.error && !isMissingTableError(prefRes.error)) {
          throw prefRes.error;
        }
        for (const row of (prefRes.data || []) as Array<Record<string, unknown>>) {
          const uid = String(row.user_id || '');
          if (!uid) continue;
          const name = sanitizeAniListUsername(row.value);
          if (name) ensureSummary(uid).anilistUsername = name;
        }
      } catch {
        importSummaryReady = false;
      }

      const users = rows
        .map((r) => {
          const uid = String(r.user_id || '');
          const authMeta = authMap.get(uid);
          const email = String(r.email || authMeta?.email || '').trim().toLowerCase();
          const isOwner = email === ADMIN_OWNER_EMAIL;
          const role: 'admin' | 'member' = isOwner || r.role === 'admin' ? 'admin' : 'member';
          const status: 'active' | 'suspended' =
            isOwner ? 'active' : r.status === 'suspended' ? 'suspended' : 'active';
          const agg = importSummaryReady ? ensureSummary(uid) : null;
          const importSummary = agg
            ? {
                mangaCount: agg.mangaCount,
                animeCount: agg.animeCount,
                watchEventCount: agg.watchEventCount,
                streamingProviders: Object.keys(agg.streamingCounts).sort((a, b) => a.localeCompare(b)),
                streamingCounts: agg.streamingCounts,
                hasAniList: agg.mangaCount > 0 || agg.animeCount > 0,
                hasStreaming: agg.watchEventCount > 0,
                anilistUsername: agg.anilistUsername,
              }
            : undefined;
          return {
            user_id: uid,
            email,
            display_name:
              (typeof r.display_name === 'string' && r.display_name.trim()) ||
              authMeta?.display_name ||
              null,
            role,
            status,
            permissions: normalizeUserPermissions(role, r.permissions),
            isOwner,
            created_at: (r.created_at as string | null) ?? null,
            updated_at: (r.updated_at as string | null) ?? null,
            last_sign_in_at: authMeta?.last_sign_in_at ?? null,
            ...(importSummary ? { importSummary } : {}),
          };
        })
        .sort((a, b) => {
          if (a.isOwner !== b.isOwner) return a.isOwner ? -1 : 1;
          if (a.role !== b.role) return a.role === 'admin' ? -1 : 1;
          return a.email.localeCompare(b.email);
        });

      const responsePayload = { ok: true, tablesReady: true, migrationReady, users };
      adminUsersEdgeCache = { fetchedAt: Date.now(), payload: responsePayload };
      if (importSummaryReady) {
        await upsertAtlasCacheSafe(admin, {
          cache_key: ADMIN_USERS_SUMMARY_CACHE_KEY,
          provider: 'atlas',
          payload: responsePayload,
          expires_at: new Date(Date.now() + ADMIN_USERS_SUMMARY_CACHE_TTL_MS).toISOString(),
          updated_at: new Date().toISOString(),
        });
      }
      return Response.json(responsePayload, { headers });
    }

    if (action === 'admin_get_user_library') {
      const access = await resolveUserAccess(admin, user);
      if (access.role !== 'admin') {
        return Response.json({ error: 'Acesso restrito ao administrador.' }, { status: 403, headers });
      }
      const targetUserId = String(body.userId || '').trim();
      if (!/^[0-9a-f-]{36}$/i.test(targetUserId)) {
        return Response.json({ error: 'Identificador de usuário inválido.' }, { status: 400, headers });
      }

      const { data: targetRow, error: targetErr } = await admin
        .from('atlas_profiles')
        .select('user_id, email, display_name, role, status')
        .eq('user_id', targetUserId)
        .maybeSingle();

      if (isMissingTableError(targetErr)) {
        return Response.json(
          { error: 'Tabela de perfis não encontrada no Supabase.' },
          { status: 400, headers },
        );
      }
      if (!targetRow) {
        return Response.json({ error: 'Usuário não encontrado.' }, { status: 404, headers });
      }

      const sanitizeAniListUsername = (raw: unknown): string | null => {
        const candidate =
          typeof raw === 'string'
            ? raw.trim()
            : raw && typeof raw === 'object' && typeof (raw as { name?: unknown }).name === 'string'
              ? String((raw as { name: string }).name).trim()
              : '';
        return /^[\w-]{2,50}$/.test(candidate) ? candidate : null;
      };

      const fetchUserRows = async (
        table: string,
        columns: string,
        orderCol: string | null,
        maxRows: number,
      ): Promise<{ rows: Array<Record<string, unknown>>; truncated: boolean }> => {
        const out: Array<Record<string, unknown>> = [];
        const pageSize = 1000;
        let truncated = false;
        for (let from = 0; from < maxRows; from += pageSize) {
          let query = admin
            .from(table)
            .select(columns)
            .eq('user_id', targetUserId);
          if (orderCol) query = query.order(orderCol, { ascending: false });
          query = query.range(from, from + pageSize - 1);
          const { data, error } = await query;
          if (error) {
            if (isMissingTableError(error)) return { rows: out, truncated: false };
            throw error;
          }
          const batch = (data || []) as Array<Record<string, unknown>>;
          out.push(...batch);
          if (batch.length < pageSize) break;
          if (from + pageSize >= maxRows) truncated = true;
        }
        return { rows: out, truncated };
      };

      const MAX_LIBRARY_ROWS = 5000;
      const MAX_WATCH_ROWS = 5000;

      const [libRes, watchRes, prefsRes, syncRes] = await Promise.all([
        fetchUserRows(
          'library_entries',
          'media_type, anilist_id, status, progress, personal_score, payload',
          'updated_at',
          MAX_LIBRARY_ROWS,
        ),
        fetchUserRows(
          'watch_events',
          'source, source_event_id, crunchyroll_series_id, watched_at, completed, playhead_seconds, duration_ms, payload',
          'watched_at',
          MAX_WATCH_ROWS,
        ),
        admin
          .from('user_preferences')
          .select('preference_key, value')
          .eq('user_id', targetUserId)
          .in('preference_key', ['anilist_username', 'hidden_library_ids', 'tmdb_cover_cache', 'anime_metadata']),
        admin
          .from('sync_state')
          .select('media_type, last_success')
          .eq('user_id', targetUserId),
      ]);

      let anilistUsername: string | null = null;
      const hiddenManga = new Set<number>();
      const hiddenAnime = new Set<number>();
      let tmdbCoverCache: Record<string, unknown> = {};
      let animeMetadata: Record<string, unknown> = {};
      if (!prefsRes.error && Array.isArray(prefsRes.data)) {
        for (const pref of prefsRes.data as Array<{ preference_key?: string; value?: unknown }>) {
          if (pref.preference_key === 'anilist_username') {
            anilistUsername = sanitizeAniListUsername(pref.value);
          } else if (pref.preference_key === 'tmdb_cover_cache' && pref.value && typeof pref.value === 'object') {
            tmdbCoverCache = pref.value as Record<string, unknown>;
          } else if (pref.preference_key === 'anime_metadata' && pref.value && typeof pref.value === 'object') {
            animeMetadata = pref.value as Record<string, unknown>;
          } else if (pref.preference_key === 'hidden_library_ids' && pref.value && typeof pref.value === 'object') {
            const map = pref.value as { MANGA?: unknown[]; ANIME?: unknown[] };
            for (const id of Array.isArray(map.MANGA) ? map.MANGA : []) {
              const n = Number(id);
              if (Number.isFinite(n)) hiddenManga.add(n);
            }
            for (const id of Array.isArray(map.ANIME) ? map.ANIME : []) {
              const n = Number(id);
              if (Number.isFinite(n)) hiddenAnime.add(n);
            }
          }
        }
      }

      const visibleLibrary = libRes.rows.filter((row) => {
        const id = Number(row.anilist_id);
        if (String(row.media_type || '').toUpperCase() === 'ANIME') {
          return !hiddenAnime.has(id);
        }
        return !hiddenManga.has(id);
      });

      let mangaCount = 0;
      let animeCount = 0;
      for (const row of visibleLibrary) {
        if (String(row.media_type || '').toUpperCase() === 'ANIME') animeCount += 1;
        else mangaCount += 1;
      }

      const streamingCounts: Record<string, number> = {};
      for (const row of watchRes.rows) {
        const payloadObj =
          row.payload && typeof row.payload === 'object' ? (row.payload as Record<string, unknown>) : {};
        const rawProv = String(payloadObj.provider || row.source || 'crunchyroll').trim().toLowerCase();
        const provider = rawProv === 'hbo' ? 'max' : rawProv || 'crunchyroll';
        streamingCounts[provider] = (streamingCounts[provider] || 0) + 1;
      }

      const lastSync = { manga: null as string | null, anime: null as string | null };
      if (!syncRes.error && Array.isArray(syncRes.data)) {
        for (const s of syncRes.data as Array<{ media_type?: string; last_success?: string | null }>) {
          if (s.media_type === 'MANGA') lastSync.manga = s.last_success ?? null;
          if (s.media_type === 'ANIME') lastSync.anime = s.last_success ?? null;
        }
      }

      const targetEmail = String(targetRow.email || '').trim().toLowerCase();
      const targetRole: 'admin' | 'member' =
        targetEmail === ADMIN_OWNER_EMAIL || targetRow.role === 'admin' ? 'admin' : 'member';
      const targetStatus: 'active' | 'suspended' =
        targetEmail === ADMIN_OWNER_EMAIL
          ? 'active'
          : targetRow.status === 'suspended'
            ? 'suspended'
            : 'active';

      return Response.json(
        {
          ok: true,
          user: {
            user_id: String(targetRow.user_id),
            email: targetEmail,
            display_name: (targetRow.display_name as string | null) ?? null,
            role: targetRole,
            status: targetStatus,
            anilistUsername,
          },
          summary: {
            mangaCount,
            animeCount,
            watchEventCount: watchRes.rows.length,
            streamingProviders: Object.keys(streamingCounts).sort((a, b) => a.localeCompare(b)),
            streamingCounts,
            hasAniList: mangaCount > 0 || animeCount > 0,
            hasStreaming: watchRes.rows.length > 0,
            anilistUsername,
          },
          libraryEntries: visibleLibrary,
          watchEvents: watchRes.rows,
          truncated: {
            library: libRes.truncated,
            watchEvents: watchRes.truncated,
          },
          lastSync,
          tmdbCoverCache,
          animeMetadata,
        },
        { headers },
      );
    }

    if (action === 'admin_save_user_tmdb_cache') {
      const access = await resolveUserAccess(admin, user);
      if (access.role !== 'admin') {
        return Response.json({ error: 'Acesso restrito ao administrador.' }, { status: 403, headers });
      }
      const targetUserId = String(body.userId || '').trim();
      if (!/^[0-9a-f-]{36}$/i.test(targetUserId)) {
        return Response.json({ error: 'Identificador de usuário inválido.' }, { status: 400, headers });
      }
      const rawPatch =
        body.patch && typeof body.patch === 'object' && !Array.isArray(body.patch)
          ? (body.patch as Record<string, unknown>)
          : null;
      if (!rawPatch || !Object.keys(rawPatch).length) {
        return Response.json({ ok: true, saved: 0 }, { headers });
      }

      const { data: existingPref } = await admin
        .from('user_preferences')
        .select('value')
        .eq('user_id', targetUserId)
        .eq('preference_key', 'tmdb_cover_cache')
        .maybeSingle();

      const merged: Record<string, unknown> = {
        ...((existingPref?.value && typeof existingPref.value === 'object'
          ? (existingPref.value as Record<string, unknown>)
          : {})),
      };
      let saved = 0;
      for (const [k, v] of Object.entries(rawPatch)) {
        if (!k || k.length > 260 || !v || typeof v !== 'object') continue;
        merged[k] = v;
        saved += 1;
      }

      const keys = Object.keys(merged);
      if (keys.length > 4000) {
        for (const k of keys.slice(0, keys.length - 4000)) {
          delete merged[k];
        }
      }

      const { error: upsertErr } = await admin.from('user_preferences').upsert(
        {
          user_id: targetUserId,
          preference_key: 'tmdb_cover_cache',
          value: merged,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'user_id,preference_key' },
      );
      if (upsertErr) {
        return Response.json(
          { error: extractErrorMessage(upsertErr, 'Falha ao salvar capas TMDB do usuário.') },
          { status: 500, headers },
        );
      }

      return Response.json({ ok: true, saved }, { headers });
    }

    if (action === 'admin_update_user') {
      const access = await resolveUserAccess(admin, user);
      if (access.role !== 'admin') {
        return Response.json({ error: 'Acesso restrito ao administrador.' }, { status: 403, headers });
      }
      adminUsersEdgeCache = null;
      await deleteAtlasCacheSafe(admin, ADMIN_USERS_SUMMARY_CACHE_KEY);
      const targetUserId = String(body.userId || '').trim();
      if (!/^[0-9a-f-]{36}$/i.test(targetUserId)) {
        return Response.json({ error: 'Identificador de usuário inválido.' }, { status: 400, headers });
      }

      const { data: targetRow, error: targetErr } = await admin
        .from('atlas_profiles')
        .select('user_id, email, role')
        .eq('user_id', targetUserId)
        .maybeSingle();

      if (isMissingTableError(targetErr)) {
        return Response.json(
          { error: 'Aplique a migração SQL de permissões de usuários no Supabase primeiro.' },
          { status: 400, headers },
        );
      }
      if (!targetRow) {
        return Response.json({ error: 'Usuário não encontrado.' }, { status: 404, headers });
      }

      const targetEmail = String(targetRow.email || '').trim().toLowerCase();
      const isTargetOwner = targetEmail === ADMIN_OWNER_EMAIL;
      const requestedRole: 'admin' | 'member' =
        body.role === 'admin' ? 'admin' : body.role === 'member' ? 'member' : (targetRow.role === 'admin' ? 'admin' : 'member');
      const requestedStatus: 'active' | 'suspended' =
        body.status === 'suspended' ? 'suspended' : 'active';

      if (isTargetOwner && (requestedRole !== 'admin' || requestedStatus !== 'active')) {
        return Response.json(
          { error: 'A conta proprietária não pode ser rebaixada nem suspensa.' },
          { status: 400, headers },
        );
      }

      const permissions = normalizeUserPermissions(requestedRole, body.permissions);
      const nowIso = new Date().toISOString();

      const updateRes = await admin
        .from('atlas_profiles')
        .update({
          role: requestedRole,
          status: requestedStatus,
          permissions,
          updated_at: nowIso,
        })
        .eq('user_id', targetUserId)
        .select('user_id, email, display_name, role, status, permissions, created_at, updated_at')
        .single();

      if (updateRes.error) {
        if (
          /column .* (status|permissions)/i.test(String(updateRes.error.message || '')) ||
          updateRes.error.code === '42703'
        ) {
          return Response.json(
            { error: 'Aplique a migração SQL 20261219120000_admin_user_permissions.sql no Supabase para salvar status e permissões.' },
            { status: 400, headers },
          );
        }
        return Response.json(
          { error: extractErrorMessage(updateRes.error, 'Falha ao atualizar usuário.') },
          { status: 500, headers },
        );
      }

      const updated = updateRes.data as Record<string, unknown>;
      return Response.json(
        {
          ok: true,
          user: {
            user_id: String(updated.user_id),
            email: String(updated.email || '').trim().toLowerCase(),
            display_name: (updated.display_name as string | null) ?? null,
            role: updated.role === 'admin' ? 'admin' : 'member',
            status: updated.status === 'suspended' ? 'suspended' : 'active',
            permissions: normalizeUserPermissions(
              updated.role === 'admin' ? 'admin' : 'member',
              updated.permissions,
            ),
            isOwner: isTargetOwner,
            created_at: (updated.created_at as string | null) ?? null,
            updated_at: (updated.updated_at as string | null) ?? null,
            last_sign_in_at: null,
          },
        },
        { headers },
      );
    }

    if (action === 'admin_create_invite') {
      const access = await resolveUserAccess(admin, user);
      if (access.role !== 'admin') {
        return Response.json({ error: 'Acesso restrito ao administrador.' }, { status: 403, headers });
      }
      if (!access.tablesReady) {
        return Response.json(
          { error: 'Aplique a migração SQL de perfis e convites no Supabase primeiro.' },
          { status: 400, headers },
        );
      }
      const email = String(body.email || '').trim().toLowerCase();
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return Response.json({ error: 'E-mail de convidado inválido.' }, { status: 400, headers });
      }
      const note = String(body.note || '').trim().slice(0, 160) || null;
      const days = Math.min(30, Math.max(1, Math.round(Number(body.expiresDays) || 7)));
      const expiresAt = new Date(Date.now() + days * 86400000).toISOString();

      let created = null;
      let createErr: { code?: string; message?: string } | null = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        const code = generateInviteCode();
        const insertRes = await admin
          .from('atlas_invites')
          .insert({
            code,
            email: email || null,
            note,
            role: 'member',
            status: 'pending',
            created_by: user.id,
            expires_at: expiresAt,
          })
          .select('id, code, email, note, role, status, created_at, expires_at, accepted_at')
          .single();
        created = insertRes.data;
        createErr = insertRes.error;
        if (!createErr || createErr.code !== '23505') break;
      }

      if (isMissingTableError(createErr)) {
        return Response.json(
          { error: 'Aplique a migração SQL de perfis e convites no Supabase primeiro.' },
          { status: 400, headers },
        );
      }
      if (createErr || !created) {
        return Response.json(
          { error: extractErrorMessage(createErr, 'Falha ao gravar convite no banco.') },
          { status: 500, headers },
        );
      }
      return Response.json({ ok: true, invite: created }, { headers });
    }

    if (action === 'admin_revoke_invite') {
      const access = await resolveUserAccess(admin, user);
      if (access.role !== 'admin') {
        return Response.json({ error: 'Acesso restrito ao administrador.' }, { status: 403, headers });
      }
      const inviteId = String(body.inviteId || '').trim();
      if (!/^[0-9a-f-]{36}$/i.test(inviteId)) {
        return Response.json({ error: 'Identificador de convite inválido.' }, { status: 400, headers });
      }
      const { error: revErr } = await admin
        .from('atlas_invites')
        .update({ status: 'revoked' })
        .eq('id', inviteId);
      if (isMissingTableError(revErr)) {
        return Response.json(
          { error: 'Aplique a migração SQL de perfis e convites no Supabase primeiro.' },
          { status: 400, headers },
        );
      }
      if (revErr) {
        return Response.json(
          { error: extractErrorMessage(revErr, 'Falha ao revogar convite.') },
          { status: 500, headers },
        );
      }
      return Response.json({ ok: true }, { headers });
    }

    if (action === 'sync_library') {
      const username = String(body.username || '').trim();
      const mediaType = body.mediaType === 'ANIME' ? 'ANIME' : 'MANGA';
      if (!/^[\w-]{2,50}$/.test(username)) {
        return Response.json({ error: 'Nome de usuário AniList inválido.' }, { status: 400, headers });
      }
      const res = await syncUserCollection(admin, user.id, username, mediaType);
      return Response.json({ ok: true, ...res }, { headers });
    }

    if (action === 'sync_mal_library') {
      const username = String(body.username || '').trim();
      const mediaType = body.mediaType === 'ANIME' ? 'ANIME' : 'MANGA';
      if (!/^[\w-]{2,50}$/.test(username)) {
        return Response.json({ error: 'Nome de usuário MyAnimeList inválido.' }, { status: 400, headers });
      }
      const res = await syncMalUserCollection(admin, user.id, username, mediaType);
      return Response.json({ ok: true, ...res }, { headers });
    }

    if (action === 'sync_activities') {
      const username = String(body.username || '').trim();
      if (!/^[\w-]{2,50}$/.test(username)) {
        return Response.json({ error: 'Nome de usuário AniList inválido.' }, { status: 400, headers });
      }
      const res = await syncUserActivities(admin, user.id, username, {
        force: body.force === true,
        maxPages: Number(body.maxPages) || 28,
      });
      return Response.json({ ok: true, ...res }, { headers });
    }

    if (action === 'backfill_missing_staff') {
      const maxItems = Math.min(200, Math.max(25, Number(body.maxItems) || 150));
      const res = await backfillMissingMangaStaff(admin, user.id, maxItems);
      return Response.json({ ok: true, ...res }, { headers });
    }

    if (action === 'media_dossier') {
      const mediaId = Number(body.mediaId);
      const mediaType = body.mediaType === 'ANIME' ? 'ANIME' : 'MANGA';
      if (!Number.isSafeInteger(mediaId) || mediaId <= 0) {
        return Response.json({ error: 'ID de mídia inválido.' }, { status: 400, headers });
      }
      const media = await fetchAndCacheDossier(admin, mediaId, mediaType);
      return Response.json({ ok: true, media }, { headers });
    }

    if (action === 'franchise_relations') {
      const rawIds = Array.isArray(body.mediaIds) ? body.mediaIds : [];
      const mediaIds = rawIds.map(Number).filter((n) => Number.isSafeInteger(n) && n > 0).slice(0, 12);
      if (!mediaIds.length) {
        return Response.json({ error: 'Lista de IDs inválida.' }, { status: 400, headers });
      }
      const items = await fetchAndCacheFranchiseRelations(admin, mediaIds);
      return Response.json({ ok: true, items }, { headers });
    }

    if (action === 'tmdb_search') {
      if (!getTmdbAuth()) {
        return Response.json(
          {
            ok: false,
            configured: false,
            code: 'TMDB_NOT_CONFIGURED',
            error: 'Token TMDB não configurado no servidor.',
          },
          { headers },
        );
      }
      const query = String(body.query || '').trim();
      const mediaType =
        body.mediaType === 'movie' || body.mediaType === 'tv' ? body.mediaType : 'multi';
      const year =
        body.year != null && Number.isInteger(Number(body.year)) ? Number(body.year) : null;
      if (query.length < 1 || (query.length < 2 && !year)) {
        return Response.json({ error: 'Informe um título para buscar no TMDB.' }, { status: 400, headers });
      }
      try {
        const results = await searchTmdbCatalog(admin, query, mediaType, year);
        return Response.json({ ok: true, configured: true, results }, { headers });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Falha temporária ao consultar TMDB.';
        const isRateLimit = /\b429\b/.test(msg);
        return Response.json(
          { ok: false, configured: true, results: [], error: msg },
          { status: isRateLimit ? 429 : 502, headers },
        );
      }
    }

    if (action === 'tmdb_dossier') {
      if (!getTmdbAuth()) {
        return Response.json(
          {
            ok: false,
            configured: false,
            code: 'TMDB_NOT_CONFIGURED',
            error: 'Token TMDB não configurado no servidor.',
          },
          { headers },
        );
      }
      const tmdbId = Number(body.tmdbId);
      const mediaType = body.mediaType === 'tv' ? 'tv' : body.mediaType === 'movie' ? 'movie' : null;
      if (!Number.isSafeInteger(tmdbId) || tmdbId <= 0 || !mediaType) {
        return Response.json({ error: 'Identificador TMDB inválido.' }, { status: 400, headers });
      }
      const dossier = await fetchAndCacheTmdbDossier(admin, tmdbId, mediaType);
      return Response.json({ ok: true, configured: true, dossier }, { headers });
    }

    if (action === 'tmdb_person') {
      if (!getTmdbAuth()) {
        return Response.json(
          {
            ok: false,
            configured: false,
            code: 'TMDB_NOT_CONFIGURED',
            error: 'Token TMDB não configurado no servidor.',
          },
          { headers },
        );
      }
      const personId = Number(body.personId);
      if (!Number.isSafeInteger(personId) || personId <= 0) {
        return Response.json({ error: 'Identificador de pessoa TMDB inválido.' }, { status: 400, headers });
      }
      const personCacheKey = `tmdb:person:v1:${personId}`;
      const { data: cachedPerson } = await readAtlasCacheSafe(admin, personCacheKey, 'payload,expires_at');
      if (
        cachedPerson?.payload &&
        cachedPerson.expires_at &&
        Date.parse(String(cachedPerson.expires_at)) > Date.now()
      ) {
        return Response.json({ ok: true, configured: true, person: cachedPerson.payload }, { headers });
      }
      const rawPerson = await tmdbFetch<Record<string, unknown>>(`/person/${personId}`, {
        language: 'pt-BR',
        append_to_response: 'combined_credits,external_ids',
      });
      let biography =
        typeof rawPerson.biography === 'string' && rawPerson.biography.trim()
          ? rawPerson.biography.trim()
          : null;
      if (!biography) {
        try {
          const enPerson = await tmdbFetch<Record<string, unknown>>(`/person/${personId}`, {
            language: 'en-US',
          });
          if (typeof enPerson.biography === 'string' && enPerson.biography.trim()) {
            biography = enPerson.biography.trim();
          }
        } catch {
          // keep pt-BR response if en-US fails
        }
      }
      const cc = (rawPerson.combined_credits as {
        cast?: Array<Record<string, unknown>>;
        crew?: Array<Record<string, unknown>>;
      }) || {};
      const mapCredit = (
        c: Record<string, unknown>,
        department: 'acting' | 'crew',
      ): Record<string, unknown> | null => {
        const mType = c.media_type === 'tv' ? 'tv' : c.media_type === 'movie' ? 'movie' : null;
        const cid = Number(c.id);
        if (!mType || !Number.isSafeInteger(cid) || cid <= 0) return null;
        const title = String(c.title || c.name || c.original_title || c.original_name || '').trim();
        if (!title) return null;
        const releaseDate =
          typeof c.release_date === 'string' && c.release_date
            ? c.release_date
            : typeof c.first_air_date === 'string' && c.first_air_date
              ? c.first_air_date
              : null;
        const ym = releaseDate?.match(/^(\d{4})/);
        return {
          id: cid,
          mediaType: mType,
          title,
          originalTitle: String(c.original_title || c.original_name || '').trim() || null,
          year: ym ? Number(ym[1]) : null,
          releaseDate,
          posterUrl: tmdbImg(c.poster_path, 'w342'),
          voteAverage:
            c.vote_average != null && Number.isFinite(Number(c.vote_average)) && Number(c.vote_average) > 0
              ? Math.round(Number(c.vote_average) * 10) / 10
              : null,
          role:
            department === 'acting'
              ? typeof c.character === 'string' && c.character.trim()
                ? c.character.trim()
                : null
              : typeof c.job === 'string' && c.job.trim()
                ? c.job.trim()
                : null,
          department,
          episodeCount:
            c.episode_count != null && Number.isFinite(Number(c.episode_count))
              ? Number(c.episode_count)
              : null,
          _pop: Number.isFinite(Number(c.popularity)) ? Number(c.popularity) : 0,
        };
      };
      const dedupeCredits = (items: Array<Record<string, unknown> | null>) => {
        const seen = new Map<string, Record<string, unknown>>();
        for (const item of items) {
          if (!item) continue;
          const k = `${item.mediaType}:${item.id}`;
          const prev = seen.get(k);
          if (!prev) {
            seen.set(k, item);
          } else if (item.role && !String(prev.role || '').includes(String(item.role))) {
            prev.role = prev.role ? `${prev.role} · ${item.role}` : item.role;
          }
        }
        return [...seen.values()]
          .sort((a, b) => Number(b._pop || 0) - Number(a._pop || 0) || Number(b.year || 0) - Number(a.year || 0))
          .slice(0, 48)
          .map(({ _pop, ...rest }) => rest);
      };
      const extIds = (rawPerson.external_ids as Record<string, unknown>) || {};
      const personPayload = {
        id: personId,
        name: String(rawPerson.name || 'Pessoa').trim(),
        biography,
        profileUrl: tmdbImg(rawPerson.profile_path, 'w342'),
        birthday: typeof rawPerson.birthday === 'string' && rawPerson.birthday ? rawPerson.birthday : null,
        deathday: typeof rawPerson.deathday === 'string' && rawPerson.deathday ? rawPerson.deathday : null,
        placeOfBirth:
          typeof rawPerson.place_of_birth === 'string' && rawPerson.place_of_birth
            ? rawPerson.place_of_birth
            : null,
        knownForDepartment:
          typeof rawPerson.known_for_department === 'string' && rawPerson.known_for_department
            ? rawPerson.known_for_department
            : null,
        imdbId:
          typeof extIds.imdb_id === 'string' && /^nm\d{5,12}$/.test(extIds.imdb_id)
            ? extIds.imdb_id
            : null,
        tmdbUrl: `https://www.themoviedb.org/person/${personId}`,
        castCredits: dedupeCredits((cc.cast || []).map((c) => mapCredit(c, 'acting'))),
        crewCredits: dedupeCredits((cc.crew || []).map((c) => mapCredit(c, 'crew'))),
      };
      const nowIso = new Date().toISOString();
      const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
      await upsertAtlasCacheSafe(admin, {
        cache_key: personCacheKey,
        media_type: 'TMDB_PERSON',
        anilist_id: personId,
        payload: personPayload,
        expires_at: expiresAt,
        updated_at: nowIso,
      });
      return Response.json({ ok: true, configured: true, person: personPayload }, { headers });
    }

    if (action === 'get_share_settings') {
      const { data: row } = await admin
        .from('user_preferences')
        .select('value')
        .eq('user_id', user.id)
        .eq('preference_key', 'share_profile_settings')
        .maybeSingle();
      const raw = (row?.value || null) as {
        enabled?: boolean;
        slug?: string;
        sections?: string[];
        updatedAt?: string | null;
      } | null;
      return Response.json(
        {
          ok: true,
          settings: raw || {
            enabled: false,
            slug: '',
            sections: ['perfil', 'mangas', 'animes', 'series', 'filmes', 'criticas', 'ranking'],
            updatedAt: null,
          },
        },
        { headers },
      );
    }

    if (action === 'save_share_settings') {
      const enabled = Boolean(body.enabled);
      const rawSlug = String(body.slug || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 48);
      if (rawSlug.length < 4) {
        return Response.json(
          { error: 'O identificador do link deve ter ao menos 4 caracteres (letras, números ou hífen).' },
          { status: 400, headers },
        );
      }

      const VALID_SECTIONS = new Set([
        'perfil',
        'acompanhamento',
        'mangas',
        'animes',
        'series',
        'filmes',
        'quadrinhos',
        'criticas',
        'ranking',
        'estatisticas',
        'retrospectiva',
      ]);
      const sections = [...new Set(
        (Array.isArray(body.sections) ? body.sections : [])
          .map((s) => String(s))
          .filter((s) => VALID_SECTIONS.has(s)),
      )];
      if (enabled && !sections.length) {
        return Response.json(
          { error: 'Selecione pelo menos uma tela para compartilhar.' },
          { status: 400, headers },
        );
      }

      // Check slug collision with other users (atlas_media_cache + user_preferences fallback)
      let existingOwner: string | undefined;
      const { data: existingSlug, error: existingSlugErr, skipped: existingSlugSkipped } =
        await readAtlasCacheSafe(admin, `share_slug:${rawSlug}`, 'payload');
      if (!existingSlugErr && !existingSlugSkipped) {
        existingOwner = (existingSlug?.payload as { userId?: string } | null)?.userId;
      }
      if (!existingOwner) {
        const { data: prefCandidates } = await admin
          .from('user_preferences')
          .select('user_id, value')
          .eq('preference_key', 'share_profile_settings')
          .limit(500);
        const collided = (prefCandidates || []).find((row) => {
          const val = (row as { user_id?: string; value?: { slug?: string } }).value;
          return (
            String(val?.slug || '').trim().toLowerCase() === rawSlug &&
            String((row as { user_id?: string }).user_id || '') !== user.id
          );
        }) as { user_id?: string } | undefined;
        if (collided?.user_id) existingOwner = String(collided.user_id);
      }
      if (existingOwner && existingOwner !== user.id) {
        return Response.json(
          { error: 'Este identificador de link já está em uso por outro usuário.' },
          { status: 409, headers },
        );
      }

      // Release previous slug if user renamed it
      const { data: prevPref } = await admin
        .from('user_preferences')
        .select('value')
        .eq('user_id', user.id)
        .eq('preference_key', 'share_profile_settings')
        .maybeSingle();
      const prevSlug = String((prevPref?.value as { slug?: string } | null)?.slug || '').toLowerCase();
      if (prevSlug && prevSlug !== rawSlug) {
        await deleteAtlasCacheSafe(admin, `share_slug:${prevSlug}`);
      }

      const nowIso = new Date().toISOString();
      const settings = { enabled, slug: rawSlug, sections, updatedAt: nowIso };
      const { error: prefErr } = await admin.from('user_preferences').upsert(
        {
          user_id: user.id,
          preference_key: 'share_profile_settings',
          value: settings,
          updated_at: nowIso,
        },
        { onConflict: 'user_id,preference_key' },
      );
      if (prefErr) {
        throw new Error(`Não foi possível salvar preferências de compartilhamento: ${prefErr.message}`);
      }

      const upsertShareRow = async (mediaTypeLabel: string) =>
        upsertAtlasCacheSafe(admin, {
          cache_key: `share_slug:${rawSlug}`,
          media_type: mediaTypeLabel,
          anilist_id: 0,
          payload: { userId: user.id, slug: rawSlug, enabled, sections },
          expires_at: '2099-12-31T23:59:59.000Z',
          updated_at: nowIso,
        });

      let { error: slugErr, skipped: slugSkipped } = await upsertShareRow('SHARE');
      if (!slugSkipped && slugErr && (slugErr.code === '23514' || /media_type.*check/i.test(slugErr.message || ''))) {
        const retry = await upsertShareRow('ANIME');
        slugErr = retry.error;
      }
      if (slugErr && !isMissingTableError(slugErr)) {
        throw new Error(`Não foi possível registrar o link público no banco: ${slugErr.message}`);
      }

      return Response.json({ ok: true, settings }, { headers });
    }

    if (action === 'list_community_members') {
      const { data: profs } = await admin
        .from('atlas_profiles')
        .select('user_id, display_name, role, status, email')
        .limit(200);
      const members = (profs || [])
        .filter((p) => String((p as { status?: string }).status || 'active') !== 'suspended')
        .map((p) => {
          const row = p as { user_id: string; display_name?: string | null; role?: string | null; email?: string | null };
          const emailPrefix = String(row.email || '').split('@')[0] || 'membro';
          const displayName = String(row.display_name || '').trim() || emailPrefix;
          const handle = displayName
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase()
            .replace(/[^a-z0-9._-]+/g, '')
            .slice(0, 28) || 'membro';
          const role =
            String(row.email || '').toLowerCase() === ADMIN_OWNER_EMAIL || row.role === 'admin'
              ? 'admin'
              : 'member';
          return { userId: String(row.user_id), displayName, handle, role };
        });
      return Response.json({ ok: true, members }, { headers });
    }

    const readReviewsIndex = async (): Promise<Array<Record<string, unknown>>> =>
      readCommunityReviewsResilient(admin, user.id);

    const writeReviewsIndex = async (reviews: Array<Record<string, unknown>>) =>
      writeCommunityReviewsResilient(admin, reviews, user.id);

    const resolveCallerIdentity = async () => {
      const access = await resolveUserAccess(admin, user);
      const { data: prof } = await admin
        .from('atlas_profiles')
        .select('display_name')
        .eq('user_id', user.id)
        .maybeSingle();
      const fallback = String(user.email || '').split('@')[0] || 'Usuário Atlas';
      const displayName = String((prof as { display_name?: string | null } | null)?.display_name || '').trim() || fallback;
      return { role: access.role, displayName };
    };

    const sanitizeSafeUrl = (raw: unknown): string | null => {
      const s = String(raw || '').trim();
      if (!s) return null;
      try {
        const parsed = new URL(s);
        return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : null;
      } catch {
        return null;
      }
    };

    const extractMentionsSafe = (text: string): string[] => {
      const out = new Set<string>();
      const re = /(?:^|\s)@([a-zA-Z0-9._-]{2,32})/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(text)) !== null) {
        out.add(m[1].toLowerCase());
        if (out.size >= 10) break;
      }
      return [...out];
    };

    if (action === 'list_reviews') {
      const mediaKey = typeof body.mediaKey === 'string' ? body.mediaKey.trim() : '';
      const category = typeof body.category === 'string' ? body.category.trim().toLowerCase() : '';
      const authorUserId = typeof body.authorUserId === 'string' ? body.authorUserId.trim() : '';
      const all = await readReviewsIndex();
      let filtered = all;
      if (mediaKey) filtered = filtered.filter((r) => String(r.mediaKey || '') === mediaKey);
      if (category && category !== 'all') filtered = filtered.filter((r) => String(r.category || '') === category);
      if (authorUserId) filtered = filtered.filter((r) => String(r.authorUserId || '') === authorUserId);
      filtered = filtered
        .slice()
        .sort((a, b) => String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')));
      return Response.json({ ok: true, reviews: filtered.slice(0, 500) }, { headers });
    }

    if (action === 'upsert_review') {
      const mediaKey = String(body.mediaKey || '').trim().slice(0, 140);
      const validCats = new Set(['anime', 'manga', 'series', 'movie', 'comic']);
      const category = validCats.has(String(body.category || '')) ? String(body.category) : '';
      const mediaTitle = String(body.mediaTitle || '').trim().slice(0, 220);
      if (!mediaKey || !category || !mediaTitle) {
        return Response.json({ error: 'Dados da obra incompletos para salvar a crítica.' }, { status: 400, headers });
      }
      const score = Math.max(0, Math.min(100, Math.round(Number(body.score) || 0)));
      const ratingOnly = Boolean(body.ratingOnly);
      const title = ratingOnly ? '' : String(body.title || '').trim().slice(0, 140);
      const bodyText = ratingOnly ? '' : String(body.body || '').trim().slice(0, 4000);
      const containsSpoilers = ratingOnly ? false : Boolean(body.containsSpoilers);
      const mediaCoverUrl = sanitizeSafeUrl(body.mediaCoverUrl);
      const mediaYear =
        body.mediaYear != null && Number.isInteger(Number(body.mediaYear)) ? Number(body.mediaYear) : null;
      const source = body.source === 'letterboxd' ? 'letterboxd' : 'atlas';
      const sourceUrl = sanitizeSafeUrl(body.sourceUrl);

      const { role, displayName } = await resolveCallerIdentity();
      const nowIso = new Date().toISOString();
      const all = await readReviewsIndex();
      const idx = all.findIndex(
        (r) => String(r.mediaKey || '') === mediaKey && String(r.authorUserId || '') === user.id,
      );

      let saved: Record<string, unknown>;
      if (idx !== -1) {
        const prev = all[idx];
        saved = {
          ...prev,
          category,
          mediaTitle,
          mediaCoverUrl: mediaCoverUrl ?? prev.mediaCoverUrl ?? null,
          mediaYear: mediaYear ?? prev.mediaYear ?? null,
          authorName: displayName,
          authorRole: role,
          score,
          title,
          body: bodyText,
          ratingOnly,
          containsSpoilers,
          source,
          sourceUrl: sourceUrl ?? prev.sourceUrl ?? null,
          updatedAt: nowIso,
        };
        all[idx] = saved;
      } else {
        saved = {
          id: crypto.randomUUID(),
          mediaKey,
          category,
          mediaTitle,
          mediaCoverUrl,
          mediaYear,
          authorUserId: user.id,
          authorName: displayName,
          authorRole: role,
          score,
          title,
          body: bodyText,
          ratingOnly,
          containsSpoilers,
          source,
          sourceUrl,
          createdAt: nowIso,
          updatedAt: nowIso,
          likes: [],
          dislikes: [],
          comments: [],
        };
        all.unshift(saved);
      }

      await writeReviewsIndex(all);
      return Response.json({ ok: true, review: saved }, { headers });
    }

    if (action === 'batch_import_reviews') {
      const incoming = Array.isArray(body.reviews) ? body.reviews.slice(0, 500) : [];
      if (!incoming.length) {
        return Response.json({ ok: true, imported: 0 }, { headers });
      }
      const { role, displayName } = await resolveCallerIdentity();
      const validCats = new Set(['anime', 'manga', 'series', 'movie', 'comic']);
      const all = await readReviewsIndex();
      const normTitleForImport = (raw: string) =>
        String(raw || '')
          .replace(/\s*\(\d{4}\)\s*$/, '')
          .replace(/^(.{4,}?)\s+1\s*[:\-–—]\s+(.+)$/, '$1: $2')
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase()
          .replace(/['’‘]/g, '')
          .replace(/[^\p{L}\p{N}]+/gu, ' ')
          .replace(/^(?:the|a|an|o|os|as)\s+/i, '')
          .replace(/\s+/g, ' ')
          .trim();

      const reviewByKey = new Map<string, Record<string, unknown>>();
      const reviewByTitle = new Map<string, Record<string, unknown>>();
      for (const r of all) {
        const uid = String(r.authorUserId || '');
        reviewByKey.set(`${uid}::${String(r.mediaKey || '')}`, r);
        const cat = String(r.category || 'movie');
        const tNorm = normTitleForImport(String(r.mediaTitle || ''));
        if (tNorm.length >= 3) {
          const yPart = r.mediaYear != null && Number.isInteger(Number(r.mediaYear)) ? String(r.mediaYear) : 'na';
          reviewByTitle.set(`${uid}::${cat}::${tNorm}::${yPart}`, r);
          if (!reviewByTitle.has(`${uid}::${cat}::${tNorm}::any`)) {
            reviewByTitle.set(`${uid}::${cat}::${tNorm}::any`, r);
          }
        }
      }

      let imported = 0;
      const nowIso = new Date().toISOString();
      const newEntries: Record<string, unknown>[] = [];
      for (const rawItem of incoming) {
        const item = (rawItem || {}) as Record<string, unknown>;
        const mediaKey = String(item.mediaKey || '').trim().slice(0, 140);
        const category = validCats.has(String(item.category || '')) ? String(item.category) : 'movie';
        const mediaTitle = String(item.mediaTitle || '').trim().slice(0, 220);
        if (!mediaKey || !mediaTitle) continue;
        const score = Math.max(0, Math.min(100, Math.round(Number(item.score) || 0)));
        const bodyText = String(item.body || '').trim().slice(0, 4000);
        const hasBody = bodyText.length > 0;
        const ratingOnly = hasBody ? false : true;
        const title = ratingOnly ? '' : String(item.title || '').trim().slice(0, 140);
        const containsSpoilers = Boolean(item.containsSpoilers);
        const sourceUrl = sanitizeSafeUrl(item.sourceUrl);
        const mediaCoverUrl = sanitizeSafeUrl(item.mediaCoverUrl);
        const mediaYear =
          item.mediaYear != null && Number.isInteger(Number(item.mediaYear)) ? Number(item.mediaYear) : null;
        const createdAt =
          typeof item.createdAt === 'string' && !Number.isNaN(Date.parse(item.createdAt))
            ? item.createdAt
            : nowIso;

        const lookupKey = `${user.id}::${mediaKey}`;
        const tNorm = normTitleForImport(mediaTitle);
        const prev =
          reviewByKey.get(lookupKey) ||
          (tNorm.length >= 3
            ? reviewByTitle.get(`${user.id}::${category}::${tNorm}::${mediaYear ?? 'na'}`) ||
              (mediaYear == null ? reviewByTitle.get(`${user.id}::${category}::${tNorm}::any`) : undefined)
            : undefined);
        if (prev) {
          const prevBody = String(prev.body || '').trim();
          const mergedBody = bodyText.length >= prevBody.length ? bodyText : prevBody;
          prev.score = score;
          prev.title = title || prev.title || '';
          prev.body = mergedBody;
          prev.ratingOnly = mergedBody.length === 0;
          prev.containsSpoilers = Boolean(prev.containsSpoilers) || containsSpoilers;
          prev.sourceUrl = sourceUrl ?? prev.sourceUrl ?? null;
          prev.mediaCoverUrl = mediaCoverUrl ?? prev.mediaCoverUrl ?? null;
          prev.updatedAt = nowIso;
          imported++;
        } else {
          const entry: Record<string, unknown> = {
            id: crypto.randomUUID(),
            mediaKey,
            category,
            mediaTitle,
            mediaCoverUrl,
            mediaYear,
            authorUserId: user.id,
            authorName: displayName,
            authorRole: role,
            score,
            title,
            body: bodyText,
            ratingOnly,
            containsSpoilers,
            source: 'letterboxd',
            sourceUrl,
            createdAt,
            updatedAt: nowIso,
            likes: [],
            dislikes: [],
            comments: [],
          };
          newEntries.push(entry);
          reviewByKey.set(lookupKey, entry);
          if (tNorm.length >= 3) {
            reviewByTitle.set(`${user.id}::${category}::${tNorm}::${mediaYear ?? 'na'}`, entry);
            reviewByTitle.set(`${user.id}::${category}::${tNorm}::any`, entry);
          }
          imported++;
        }
      }
      if (newEntries.length > 0) {
        all.unshift(...newEntries);
      }
      await writeReviewsIndex(all);
      return Response.json({ ok: true, imported }, { headers });
    }

    if (action === 'backfill_review_covers') {
      const incoming = Array.isArray(body.updates) ? body.updates.slice(0, 120) : [];
      if (!incoming.length) {
        return Response.json({ ok: true, updated: 0 }, { headers });
      }
      const { role } = await resolveCallerIdentity();
      const isAdmin = role === 'admin';
      const coverByReviewId = new Map<string, string>();
      for (const raw of incoming) {
        const item = (raw || {}) as Record<string, unknown>;
        const reviewId = String(item.reviewId || '').trim();
        const url = sanitizeSafeUrl(item.mediaCoverUrl);
        if (reviewId && url) {
          coverByReviewId.set(reviewId, url);
        }
      }
      if (!coverByReviewId.size) {
        return Response.json({ ok: true, updated: 0 }, { headers });
      }
      const all = await readReviewsIndex();
      let updated = 0;
      for (const r of all) {
        const rid = String(r.id || '');
        const nextUrl = coverByReviewId.get(rid);
        if (!nextUrl) continue;
        if (r.mediaCoverUrl && sanitizeSafeUrl(r.mediaCoverUrl)) continue;
        if (!isAdmin && String(r.authorUserId || '') !== user.id) continue;
        r.mediaCoverUrl = nextUrl;
        updated++;
      }
      if (updated > 0) {
        await writeReviewsIndex(all);
      }
      return Response.json({ ok: true, updated }, { headers });
    }

    if (action === 'delete_review') {
      const reviewId = String(body.reviewId || '').trim();
      const { role } = await resolveCallerIdentity();
      const all = await readReviewsIndex();
      const target = all.find((r) => String(r.id || '') === reviewId);
      if (!target) {
        return Response.json({ error: 'Crítica não encontrada.' }, { status: 404, headers });
      }
      if (String(target.authorUserId || '') !== user.id && role !== 'admin') {
        return Response.json({ error: 'Você só pode excluir suas próprias críticas.' }, { status: 403, headers });
      }
      const next = all.filter((r) => String(r.id || '') !== reviewId);
      await writeReviewsIndex(next);
      return Response.json({ ok: true }, { headers });
    }

    if (action === 'toggle_review_reaction') {
      const reviewId = String(body.reviewId || '').trim();
      const reaction = body.reaction === 'dislike' ? 'dislike' : 'like';
      const all = await readReviewsIndex();
      const idx = all.findIndex((r) => String(r.id || '') === reviewId);
      if (idx === -1) {
        return Response.json({ error: 'Crítica não encontrada.' }, { status: 404, headers });
      }
      const item = all[idx];
      const likes = new Set(Array.isArray(item.likes) ? (item.likes as string[]) : []);
      const dislikes = new Set(Array.isArray(item.dislikes) ? (item.dislikes as string[]) : []);
      if (reaction === 'like') {
        if (likes.has(user.id)) likes.delete(user.id);
        else {
          likes.add(user.id);
          dislikes.delete(user.id);
        }
      } else {
        if (dislikes.has(user.id)) dislikes.delete(user.id);
        else {
          dislikes.add(user.id);
          likes.delete(user.id);
        }
      }
      const updated = { ...item, likes: [...likes], dislikes: [...dislikes] };
      all[idx] = updated;
      await writeReviewsIndex(all);
      return Response.json({ ok: true, review: updated }, { headers });
    }

    if (action === 'add_review_comment') {
      const reviewId = String(body.reviewId || '').trim();
      const commentBody = String(body.body || '').trim().slice(0, 1200);
      if (!commentBody) {
        return Response.json({ error: 'Escreva um comentário antes de enviar.' }, { status: 400, headers });
      }
      const containsSpoilers = Boolean(body.containsSpoilers);
      const { role, displayName } = await resolveCallerIdentity();
      const all = await readReviewsIndex();
      const idx = all.findIndex((r) => String(r.id || '') === reviewId);
      if (idx === -1) {
        return Response.json({ error: 'Crítica não encontrada.' }, { status: 404, headers });
      }
      const item = all[idx];
      const comments = Array.isArray(item.comments) ? [...(item.comments as Array<Record<string, unknown>>)] : [];
      const newComment = {
        id: crypto.randomUUID(),
        authorUserId: user.id,
        authorName: displayName,
        authorRole: role,
        body: commentBody,
        containsSpoilers,
        createdAt: new Date().toISOString(),
        mentions: extractMentionsSafe(commentBody),
      };
      comments.push(newComment);
      const updated = { ...item, comments };
      all[idx] = updated;
      await writeReviewsIndex(all);
      return Response.json({ ok: true, review: updated, comment: newComment }, { headers });
    }

    if (action === 'delete_review_comment') {
      const reviewId = String(body.reviewId || '').trim();
      const commentId = String(body.commentId || '').trim();
      const { role } = await resolveCallerIdentity();
      const all = await readReviewsIndex();
      const idx = all.findIndex((r) => String(r.id || '') === reviewId);
      if (idx === -1) {
        return Response.json({ error: 'Crítica não encontrada.' }, { status: 404, headers });
      }
      const item = all[idx];
      const comments = Array.isArray(item.comments) ? (item.comments as Array<Record<string, unknown>>) : [];
      const target = comments.find((c) => String(c.id || '') === commentId);
      if (!target) {
        return Response.json({ error: 'Comentário não encontrado.' }, { status: 404, headers });
      }
      if (String(target.authorUserId || '') !== user.id && role !== 'admin') {
        return Response.json({ error: 'Você só pode excluir seus próprios comentários.' }, { status: 403, headers });
      }
      const updated = { ...item, comments: comments.filter((c) => String(c.id || '') !== commentId) };
      all[idx] = updated;
      await writeReviewsIndex(all);
      return Response.json({ ok: true, review: updated }, { headers });
    }

    const cleanComicVineHtml = (raw: unknown): string | null => {
      const input = String(raw || '').trim();
      if (!input) return null;
      const stripped = input
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/(p|div|li|h[1-6])>/gi, '\n')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&quot;/gi, '"')
        .replace(/&#39;|&apos;/gi, "'")
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .replace(/[ \t]{2,}/g, ' ')
        .trim();
      return stripped ? stripped.slice(0, 1200) : null;
    };

    const safeComicHttpUrl = (raw: unknown): string | null => {
      const s = String(raw || '').trim();
      if (!s) return null;
      try {
        const u = new URL(s);
        return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : null;
      } catch {
        return null;
      }
    };

    const parseComicYear = (raw: unknown): number | null => {
      const match = String(raw || '').match(/(19|20)\d{2}/);
      return match ? Number(match[0]) : null;
    };

    if (action === 'comics_status') {
      const hasComicVine = Boolean((Deno.env.get('COMICVINE_API_KEY') || '').trim());
      const hasMetron = Boolean((Deno.env.get('METRON_API_TOKEN') || '').trim());
      return Response.json(
        {
          ok: true,
          configured: hasComicVine || hasMetron,
          provider: hasComicVine ? 'comicvine' : hasMetron ? 'metron' : null,
        },
        { headers },
      );
    }

    if (action === 'comics_search') {
      const comicVineKey = (Deno.env.get('COMICVINE_API_KEY') || '').trim();
      const queryText = String(body.query || '').trim().slice(0, 120);
      if (!comicVineKey) {
        return Response.json(
          {
            ok: false,
            configured: false,
            provider: null,
            error:
              'A chave COMICVINE_API_KEY ainda não está configurada nos segredos do servidor Supabase (Edge Function atlas-sync).',
            results: [],
          },
          { status: 503, headers },
        );
      }
      if (queryText.length < 2) {
        return Response.json(
          { ok: true, configured: true, provider: 'comicvine', results: [] },
          { headers },
        );
      }
      const url = new URL('https://comicvine.gamespot.com/api/search/');
      url.searchParams.set('api_key', comicVineKey);
      url.searchParams.set('format', 'json');
      url.searchParams.set('resources', 'volume');
      url.searchParams.set('query', queryText);
      url.searchParams.set('limit', '15');
      url.searchParams.set(
        'field_list',
        'id,name,start_year,count_of_issues,publisher,image,deck,description,site_detail_url',
      );
      const upstream = await fetch(url.toString(), {
        headers: {
          'User-Agent': 'MangaAtlas/1.0 (+https://mjohlnir.github.io)',
          Accept: 'application/json',
        },
      });
      if (!upstream.ok) {
        return Response.json(
          {
            ok: false,
            configured: true,
            provider: 'comicvine',
            error: `Comic Vine respondeu com erro (${upstream.status}). Verifique a chave COMICVINE_API_KEY.`,
            results: [],
          },
          { status: 502, headers },
        );
      }
      const payload = (await upstream.json().catch(() => ({}))) as {
        status_code?: number;
        error?: string;
        results?: Array<Record<string, unknown>>;
      };
      if (payload.status_code && payload.status_code !== 1) {
        return Response.json(
          {
            ok: false,
            configured: true,
            provider: 'comicvine',
            error: payload.error || 'Falha ao consultar o catálogo Comic Vine.',
            results: [],
          },
          { status: 502, headers },
        );
      }
      const results = (Array.isArray(payload.results) ? payload.results : [])
        .map((item) => {
          const id = String(item.id || '').trim();
          const name = String(item.name || '').trim();
          if (!id || !name) return null;
          const img = (item.image || {}) as Record<string, unknown>;
          const pub = (item.publisher || {}) as Record<string, unknown>;
          const totalIssues = Number(item.count_of_issues);
          return {
            externalId: id,
            source: 'comicvine',
            title: name,
            publisher: String(pub.name || '').trim() || 'Independente',
            year: parseComicYear(item.start_year),
            totalIssues: Number.isFinite(totalIssues) && totalIssues > 0 ? Math.round(totalIssues) : null,
            coverUrl: safeComicHttpUrl(
              img.super_url || img.medium_url || img.small_url || img.thumb_url,
            ),
            description: cleanComicVineHtml(item.deck) || cleanComicVineHtml(item.description),
            siteUrl: safeComicHttpUrl(item.site_detail_url),
          };
        })
        .filter((r): r is NonNullable<typeof r> => r !== null);
      return Response.json(
        { ok: true, configured: true, provider: 'comicvine', results },
        { headers },
      );
    }

    if (action === 'comics_detail') {
      const comicVineKey = (Deno.env.get('COMICVINE_API_KEY') || '').trim();
      const rawId = String(body.externalId || '').trim();
      if (!comicVineKey) {
        return Response.json(
          {
            ok: false,
            configured: false,
            error:
              'A chave COMICVINE_API_KEY ainda não está configurada nos segredos do servidor Supabase.',
          },
          { status: 503, headers },
        );
      }
      if (!/^\d{1,12}$/.test(rawId)) {
        return Response.json(
          { ok: false, configured: true, error: 'Identificador de volume inválido.' },
          { status: 400, headers },
        );
      }
      const volUrl = new URL(`https://comicvine.gamespot.com/api/volume/4050-${rawId}/`);
      volUrl.searchParams.set('api_key', comicVineKey);
      volUrl.searchParams.set('format', 'json');
      volUrl.searchParams.set(
        'field_list',
        'id,name,start_year,count_of_issues,publisher,image,deck,description,people,characters,concepts,locations,first_issue,last_issue,site_detail_url',
      );
      const upstream = await fetch(volUrl.toString(), {
        headers: {
          'User-Agent': 'MangaAtlas/1.0 (+https://mjohlnir.github.io)',
          Accept: 'application/json',
        },
      });
      if (!upstream.ok) {
        return Response.json(
          { ok: false, configured: true, error: `Comic Vine respondeu com erro (${upstream.status}).` },
          { status: 502, headers },
        );
      }
      const payload = (await upstream.json().catch(() => ({}))) as {
        status_code?: number;
        error?: string;
        results?: Record<string, unknown>;
      };
      if (payload.status_code && payload.status_code !== 1) {
        return Response.json(
          { ok: false, configured: true, error: payload.error || 'Volume não encontrado no Comic Vine.' },
          { status: 502, headers },
        );
      }
      const item = payload.results || {};
      const img = (item.image || {}) as Record<string, unknown>;
      const pub = (item.publisher || {}) as Record<string, unknown>;
      const firstIssueRaw = (item.first_issue || {}) as Record<string, unknown>;
      const lastIssueRaw = (item.last_issue || {}) as Record<string, unknown>;
      const totalIssues = Number(item.count_of_issues);
      const writers: string[] = [];
      const artists: string[] = [];
      const staffCredits: Array<{ name: string; role: string; roleLabel: string }> = [];
      const staffSeen = new Set<string>();
      const translateRolePt = (rawRole: string): string => {
        const r = rawRole.toLowerCase();
        if (r.includes('writer') || r.includes('script') || r.includes('plotter') || r.includes('story')) return 'Roteirista';
        if (r.includes('penciler') || r.includes('penciller')) return 'Desenhista';
        if (r.includes('inker')) return 'Arte-final';
        if (r.includes('colorist') || r.includes('colourist')) return 'Colorista';
        if (r.includes('letterer')) return 'Letrista';
        if (r.includes('cover')) return 'Capa';
        if (r.includes('editor')) return 'Editor';
        if (r.includes('creator')) return 'Criador';
        if (r.includes('artist') || r.includes('illustrator') || r.includes('painter')) return 'Artista';
        return rawRole ? rawRole.charAt(0).toUpperCase() + rawRole.slice(1) : 'Equipe';
      };
      const pushCredit = (pName: string, rawRole: string) => {
        const cleanName = pName.trim();
        const rolePart = rawRole.split(',')[0]?.trim() || 'staff';
        if (!cleanName) return;
        const roleLabel = translateRolePt(rolePart);
        const key = `${cleanName.toLowerCase()}|${roleLabel.toLowerCase()}`;
        if (!staffSeen.has(key) && staffCredits.length < 32) {
          staffSeen.add(key);
          staffCredits.push({ name: cleanName, role: rolePart, roleLabel });
        }
        const rl = rawRole.toLowerCase();
        if ((rl.includes('writer') || rl.includes('script') || rl.includes('plotter')) && !writers.includes(cleanName)) {
          writers.push(cleanName);
        }
        if (
          (rl.includes('penciler') ||
            rl.includes('penciller') ||
            rl.includes('artist') ||
            rl.includes('inker') ||
            rl.includes('illustrator') ||
            rl.includes('colorist')) &&
          !artists.includes(cleanName)
        ) {
          artists.push(cleanName);
        }
      };

      const fetchIssueMeta = async (issueId: string) => {
        if (!/^\d{1,12}$/.test(issueId)) return null;
        try {
          const issUrl = new URL(`https://comicvine.gamespot.com/api/issue/4000-${issueId}/`);
          issUrl.searchParams.set('api_key', comicVineKey);
          issUrl.searchParams.set('format', 'json');
          issUrl.searchParams.set('field_list', 'issue_number,name,cover_date,person_credits,site_detail_url');
          const issRes = await fetch(issUrl.toString(), {
            headers: {
              'User-Agent': 'MangaAtlas/1.0 (+https://mjohlnir.github.io)',
              Accept: 'application/json',
            },
          });
          if (!issRes.ok) return null;
          const issJson = (await issRes.json().catch(() => ({}))) as {
            results?: {
              issue_number?: string;
              name?: string;
              cover_date?: string;
              site_detail_url?: string;
              person_credits?: Array<{ name?: string; role?: string }>;
            };
          };
          return issJson.results || null;
        } catch {
          return null;
        }
      };

      const firstIssueId = String(firstIssueRaw.id || '').trim();
      const lastIssueId = String(lastIssueRaw.id || '').trim();
      const [firstIssMeta, lastIssMeta] = await Promise.all([
        fetchIssueMeta(firstIssueId),
        lastIssueId && lastIssueId !== firstIssueId ? fetchIssueMeta(lastIssueId) : Promise.resolve(null),
      ]);

      const releaseDate = String(firstIssMeta?.cover_date || '').trim() || null;
      const lastIssueDate = String(lastIssMeta?.cover_date || (lastIssueId === firstIssueId ? releaseDate : '') || '').trim() || null;

      for (const person of firstIssMeta?.person_credits || []) {
        pushCredit(String(person.name || ''), String(person.role || 'staff'));
      }
      for (const person of lastIssMeta?.person_credits || []) {
        pushCredit(String(person.name || ''), String(person.role || 'staff'));
      }
      if (Array.isArray(item.people)) {
        for (const p of (item.people as Array<Record<string, unknown>>).slice(0, 16)) {
          const pName = String(p.name || '').trim();
          if (pName) {
            if (!staffCredits.some((c) => c.name.toLowerCase() === pName.toLowerCase())) {
              pushCredit(pName, 'staff');
            }
            if (writers.length === 0 && !writers.includes(pName)) writers.push(pName);
          }
        }
      }

      const extractNames = (arr: unknown, cap: number): string[] => {
        if (!Array.isArray(arr)) return [];
        const out: string[] = [];
        for (const entry of arr) {
          const n = String((entry as Record<string, unknown>)?.name || '').trim();
          if (n && !out.includes(n)) out.push(n);
          if (out.length >= cap) break;
        }
        return out;
      };

      const rawDeck = cleanComicVineHtml(item.deck);
      const rawDesc = cleanComicVineHtml(item.description);
      const fullDescription =
        rawDesc && (!rawDeck || rawDesc.length > rawDeck.length + 20)
          ? rawDesc.slice(0, 4000)
          : rawDeck || rawDesc || null;

      let publicationStatus: 'RELEASING' | 'FINISHED' | 'UNKNOWN' = 'UNKNOWN';
      if (lastIssueDate) {
        const ts = Date.parse(lastIssueDate);
        if (Number.isFinite(ts)) {
          publicationStatus = (Date.now() - ts) / 86400000 > 180 ? 'FINISHED' : 'RELEASING';
        }
      }

      return Response.json(
        {
          ok: true,
          configured: true,
          provider: 'comicvine',
          detail: {
            externalId: rawId,
            source: 'comicvine',
            title: String(item.name || '').trim() || `Volume ${rawId}`,
            publisher: String(pub.name || '').trim() || 'Independente',
            year: parseComicYear(releaseDate) || parseComicYear(item.start_year),
            releaseDate: releaseDate || (parseComicYear(item.start_year) ? String(parseComicYear(item.start_year)) : null),
            lastIssueDate,
            firstIssue: firstIssueRaw.id
              ? {
                  number: firstIssMeta?.issue_number || String(firstIssueRaw.issue_number || '') || null,
                  name: firstIssMeta?.name || String(firstIssueRaw.name || '') || null,
                  coverDate: releaseDate,
                  siteUrl: safeComicHttpUrl(firstIssMeta?.site_detail_url || firstIssueRaw.site_detail_url),
                }
              : null,
            lastIssue: lastIssueRaw.id
              ? {
                  number: lastIssMeta?.issue_number || String(lastIssueRaw.issue_number || '') || null,
                  name: lastIssMeta?.name || String(lastIssueRaw.name || '') || null,
                  coverDate: lastIssueDate,
                  siteUrl: safeComicHttpUrl(lastIssMeta?.site_detail_url || lastIssueRaw.site_detail_url),
                }
              : null,
            publicationStatus,
            totalIssues: Number.isFinite(totalIssues) && totalIssues > 0 ? Math.round(totalIssues) : null,
            coverUrl: safeComicHttpUrl(
              img.super_url || img.medium_url || img.small_url || img.thumb_url,
            ),
            deck: rawDeck,
            description: fullDescription,
            writers: writers.slice(0, 10),
            artists: artists.slice(0, 10),
            staffCredits,
            characters: extractNames(item.characters, 16),
            concepts: extractNames(item.concepts, 12),
            locations: extractNames(item.locations, 10),
            siteUrl: safeComicHttpUrl(item.site_detail_url),
          },
        },
        { headers },
      );
    }

    return Response.json({ error: 'Unknown action' }, { status: 400, headers });
  } catch (err) {
    return Response.json(
      { error: extractErrorMessage(err, 'Falha interna ao processar solicitação.') },
      { status: 500, headers },
    );
  }
});
