import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.57.4';

const ANILIST_ENDPOINT = 'https://graphql.anilist.co';
const DAILY_TTL_MS = 24 * 60 * 60 * 1000;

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
  studios(isMain:true){nodes{name isAnimationStudio}}
  staff(perPage:10){edges{role node{id name{full}}}}
`;

async function syncUserCollection(
  admin: SupabaseClient,
  userId: string,
  username: string,
  mediaType: 'MANGA' | 'ANIME',
): Promise<{ synced: number; removed: number }> {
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
    .select('anilist_id,payload')
    .eq('user_id', userId)
    .eq('media_type', mediaType);

  if (existingErr) {
    throw existingErr;
  }

  const staffCache = new Map<number, unknown>();
  for (const row of existingRows || []) {
    const r = row as { anilist_id: number; payload?: { media?: { staff?: { edges?: unknown[] } } } };
    if (r.payload?.media?.staff?.edges?.length) {
      staffCache.set(Number(r.anilist_id), r.payload.media.staff);
    }
  }

  const nowIso = new Date().toISOString();
  const rows = entries
    .map((e) => {
      const m = e.media as Record<string, unknown> | undefined;
      const id = Number(m?.id);
      if (!Number.isSafeInteger(id) || id <= 0) return null;
      const score = convertScoreToTen(e.score, scoreFormat);
      const progress = Math.max(0, Math.round(Number(e.progress) || 0));
      const existingStaff = staffCache.get(id);
      const staff = (m?.staff as { edges?: unknown[] } | undefined)?.edges?.length
        ? m?.staff
        : existingStaff ?? m?.staff;
      return {
        user_id: userId,
        media_type: mediaType,
        anilist_id: id,
        status: (e.status as string | null) ?? null,
        progress,
        personal_score: score,
        payload: { ...e, score: score ?? 0, media: { ...m, staff } },
        updated_at: nowIso,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  const keptIds = new Set(rows.map((r) => r.anilist_id));
  const staleIds = (existingRows || [])
    .map((r: { anilist_id: number }) => Number(r.anilist_id))
    .filter((id: number) => Number.isFinite(id) && !keptIds.has(id));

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

  return { synced: rows.length, removed };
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
): Promise<{ synced: number; removed: number; unmatched: number }> {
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
    .select('anilist_id,payload')
    .eq('user_id', userId)
    .eq('media_type', mediaType);
  if (existingErr) throw existingErr;

  const staffCache = new Map<number, unknown>();
  for (const row of existingRows || []) {
    const r = row as { anilist_id: number; payload?: { media?: { staff?: { edges?: unknown[] } } } };
    if (r.payload?.media?.staff?.edges?.length) {
      staffCache.set(Number(r.anilist_id), r.payload.media.staff);
    }
  }

  const nowIso = new Date().toISOString();
  const upsertByAnilist = new Map<number, Record<string, unknown>>();
  let unmatched = 0;

  for (const entry of malRows) {
    const media = byMalId.get(entry.malId);
    const id = Number(media?.id);
    if (!media || !Number.isSafeInteger(id) || id <= 0) {
      unmatched++;
      continue;
    }
    const existingStaff = staffCache.get(id);
    const staff = (media.staff as { edges?: unknown[] } | undefined)?.edges?.length
      ? media.staff
      : existingStaff ?? media.staff;
    upsertByAnilist.set(id, {
      user_id: userId,
      media_type: mediaType,
      anilist_id: id,
      status: entry.status,
      progress: entry.progress,
      personal_score: entry.score,
      payload: {
        status: entry.status,
        progress: entry.progress,
        progressVolumes: entry.progressVolumes,
        score: entry.score ?? 0,
        startedAt: entry.startedAt,
        completedAt: entry.completedAt,
        source: 'myanimelist',
        malId: entry.malId,
        media: { ...media, staff },
      },
      updated_at: nowIso,
    });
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

  return { synced: rows.length, removed: 0, unmatched };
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

async function resolveUserAccess(
  admin: SupabaseClient,
  user: {
    id: string;
    email?: string | null;
    email_confirmed_at?: string | null;
    confirmed_at?: string | null;
    app_metadata?: { provider?: string };
  },
): Promise<{
  role: 'admin' | 'member';
  accessAllowed: boolean;
  tablesReady: boolean;
}> {
  const owner = isVerifiedOwner(user);
  const cleanEmail = (user.email || '').trim().toLowerCase();

  const { data: profileRow, error: profileErr } = await admin
    .from('atlas_profiles')
    .select('user_id, role, email')
    .eq('user_id', user.id)
    .maybeSingle();

  if (isMissingTableError(profileErr)) {
    return {
      role: owner ? 'admin' : 'member',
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
    return {
      role: owner ? 'admin' : 'member',
      accessAllowed: true,
      tablesReady: false,
    };
  }

  if (owner) {
    if (!profileRow || profileRow.role !== 'admin') {
      await admin.from('atlas_profiles').upsert(
        {
          user_id: user.id,
          email: cleanEmail || ADMIN_OWNER_EMAIL,
          role: 'admin',
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'user_id' },
      );
    }
    return { role: 'admin', accessAllowed: true, tablesReady: true };
  }

  if (profileRow) {
    return {
      role: profileRow.role === 'admin' ? 'admin' : 'member',
      accessAllowed: true,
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

      await admin.from('atlas_profiles').upsert(
        {
          user_id: user.id,
          email: cleanEmail,
          role: assignedRole,
          invited_by: matchingInvite.created_by ?? null,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'user_id' },
      );
      return { role: assignedRole, accessAllowed: true, tablesReady: true };
    }
  }

  await admin.from('atlas_profiles').upsert(
    {
      user_id: user.id,
      email: cleanEmail || user.id,
      role: 'member',
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'user_id' },
  );

  return { role: 'member', accessAllowed: true, tablesReady: true };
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
  const { data: cached } = await admin
    .from('atlas_media_cache')
    .select('payload,expires_at')
    .eq('cache_key', cacheKey)
    .maybeSingle();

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
  await admin.from('atlas_media_cache').upsert(
    {
      cache_key: cacheKey,
      media_type: mediaType,
      anilist_id: mediaId,
      payload: res.Media,
      expires_at: expiresAt,
      updated_at: nowIso,
    },
    { onConflict: 'cache_key' },
  );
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
  const { data: cached } = await admin
    .from('atlas_media_cache')
    .select('payload,expires_at')
    .eq('cache_key', cacheKey)
    .maybeSingle();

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
  await admin.from('atlas_media_cache').upsert(
    {
      cache_key: cacheKey,
      media_type: 'ANIME',
      anilist_id: cleanIds[0],
      payload: list,
      expires_at: expiresAt,
      updated_at: nowIso,
    },
    { onConflict: 'cache_key' },
  );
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
  const res = await fetch(url.toString(), {
    method: 'GET',
    headers: {
      Accept: 'application/json',
      ...(auth.mode === 'bearer' ? { Authorization: `Bearer ${auth.value}` } : {}),
    },
    signal: AbortSignal.timeout(12000),
  });
  const json = (await res.json().catch(() => null)) as
    | (T & { status_message?: string })
    | null;
  if (!res.ok || !json) {
    throw new Error(json?.status_message || `TMDB HTTP ${res.status}`);
  }
  return json;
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
  const { isBrazilian, isJapanese } = isBrazilianOrJapaneseTmdb(
    opts.originalLanguage,
    opts.originCountries,
  );
  if (isBrazilian) return opts.ptTitle || opts.originalTitle || opts.englishTitle || 'Sem título';
  if (isJapanese) return opts.originalTitle || opts.ptTitle || opts.englishTitle || 'Sem título';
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

  return {
    id,
    mediaType: rawType,
    title: resolveTmdbTitleForServer({
      ptTitle,
      originalTitle,
      originalLanguage,
      originCountries,
    }),
    originalTitle,
    originalLanguage,
    originCountries,
    overview: typeof item.overview === 'string' && item.overview.trim() ? item.overview.trim() : null,
    posterUrl: tmdbImg(item.poster_path, 'w500'),
    backdropUrl: tmdbImg(item.backdrop_path, 'w1280'),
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
  query: string,
  mediaType: 'movie' | 'tv' | 'multi',
  year?: number | null,
): Promise<Array<Record<string, unknown>>> {
  const cleanQuery = query.trim().slice(0, 120);
  if (cleanQuery.length < 2) return [];

  const path =
    mediaType === 'movie'
      ? '/search/movie'
      : mediaType === 'tv'
        ? '/search/tv'
        : '/search/multi';

  const baseParams: Record<string, string | number | boolean | undefined> = {
    query: cleanQuery,
    language: 'pt-BR',
    include_adult: false,
    page: 1,
  };
  if (year && Number.isInteger(year) && year >= 1900 && year <= 2100) {
    if (mediaType === 'movie') baseParams.primary_release_year = year;
    else if (mediaType === 'tv') baseParams.first_air_date_year = year;
  }

  let data = await tmdbFetch<{ results?: Array<Record<string, unknown>> }>(path, baseParams);
  let results = Array.isArray(data.results) ? data.results : [];

  if (!results.length && (baseParams.primary_release_year || baseParams.first_air_date_year)) {
    delete baseParams.primary_release_year;
    delete baseParams.first_air_date_year;
    data = await tmdbFetch<{ results?: Array<Record<string, unknown>> }>(path, baseParams);
    results = Array.isArray(data.results) ? data.results : [];
  }

  const fallbackType = mediaType === 'multi' ? undefined : mediaType;
  return results
    .map((r) => normalizeTmdbSummary(r, fallbackType))
    .filter((x): x is Record<string, unknown> => x !== null)
    .slice(0, 12);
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

async function fetchAndCacheTmdbDossier(
  admin: SupabaseClient,
  tmdbId: number,
  mediaType: 'movie' | 'tv',
): Promise<Record<string, unknown>> {
  const cacheKey = `tmdb:v2:${mediaType}:${tmdbId}`;
  try {
    const { data: cached } = await admin
      .from('atlas_media_cache')
      .select('payload,expires_at')
      .eq('cache_key', cacheKey)
      .maybeSingle();

    if (cached?.payload && cached.expires_at && Date.parse(String(cached.expires_at)) > Date.now()) {
      return cached.payload as Record<string, unknown>;
    }
  } catch {
    // non-fatal cache read miss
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
  const { isBrazilian, isJapanese } = isBrazilianOrJapaneseTmdb(originalLanguage, originCountries);

  let overview = typeof raw.overview === 'string' && raw.overview.trim() ? raw.overview.trim() : null;
  let tagline = typeof raw.tagline === 'string' && raw.tagline.trim() ? raw.tagline.trim() : null;
  let englishTitle: string | null = null;
  let englishPosterPath: string | null = null;
  let englishBackdropPath: string | null = null;

  // Fetch en-US metadata when we need English title/artwork OR when PT-BR overview/tagline is missing
  if ((!isBrazilian && !isJapanese) || !overview) {
    try {
      const enRaw = await tmdbFetch<Record<string, unknown>>(`/${mediaType}/${tmdbId}`, {
        language: 'en-US',
      });
      if (!overview && typeof enRaw.overview === 'string' && enRaw.overview.trim()) {
        overview = enRaw.overview.trim();
      }
      if (!tagline && typeof enRaw.tagline === 'string' && enRaw.tagline.trim()) {
        tagline = enRaw.tagline.trim();
      }
      const enName = String(enRaw.title || enRaw.name || '').trim();
      if (enName) englishTitle = enName;
      if (typeof enRaw.poster_path === 'string' && enRaw.poster_path.startsWith('/')) {
        englishPosterPath = enRaw.poster_path;
      }
      if (typeof enRaw.backdrop_path === 'string' && enRaw.backdrop_path.startsWith('/')) {
        englishBackdropPath = enRaw.backdrop_path;
      }
    } catch {
      // keep PT-BR data if en-US fallback fails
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

  // Seasons for TV series
  const seasons =
    mediaType === 'tv' && Array.isArray(raw.seasons)
      ? (raw.seasons as Array<Record<string, unknown>>)
          .map((s) => ({
            id: Number(s.id),
            seasonNumber: Number(s.season_number ?? 0),
            name: String(s.name || `Temporada ${s.season_number ?? ''}`).trim(),
            episodeCount: Number(s.episode_count ?? 0),
            airDate: typeof s.air_date === 'string' && s.air_date ? s.air_date : null,
            posterUrl: tmdbImg(s.poster_path, 'w342'),
            overview: typeof s.overview === 'string' && s.overview.trim() ? s.overview.trim() : null,
          }))
          .filter((s) => s.episodeCount > 0 || s.seasonNumber > 0)
          .sort((a, b) => a.seasonNumber - b.seasonNumber)
      : [];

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
    .slice(0, 12);

  const sim = (((raw.similar as { results?: Array<Record<string, unknown>> })?.results) || [])
    .map((r) => normalizeTmdbSummary(r, mediaType))
    .filter((x): x is Record<string, unknown> => x !== null)
    .slice(0, 12);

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
  const preferredPosterPath =
    !isBrazilian && !isJapanese && englishPosterPath ? englishPosterPath : raw.poster_path;
  const preferredBackdropPath =
    !isBrazilian && !isJapanese && englishBackdropPath ? englishBackdropPath : raw.backdrop_path;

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

  try {
    const nowIso = new Date().toISOString();
    const expiresAt = new Date(Date.now() + DAILY_TTL_MS).toISOString();
    await admin.from('atlas_media_cache').upsert(
      {
        cache_key: cacheKey,
        media_type: 'ANIME',
        anilist_id: tmdbId,
        payload: dossier,
        expires_at: expiresAt,
        updated_at: nowIso,
      },
      { onConflict: 'cache_key' },
    );
  } catch {
    // non-fatal cache write error
  }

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
      await admin
        .from('atlas_invites')
        .update({
          status: 'accepted',
          accepted_by: user.id,
          accepted_at: new Date().toISOString(),
        })
        .eq('id', invite.id);

      await admin.from('atlas_profiles').upsert(
        {
          user_id: user.id,
          email: cleanEmail || user.id,
          role: assignedRole,
          invited_by: invite.created_by ?? null,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'user_id' },
      );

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
        .select('id, code, email, note, role, status, created_at, expires_at, accepted_at')
        .order('created_at', { ascending: false })
        .limit(50);
      if (isMissingTableError(listErr)) {
        return Response.json({ ok: true, tablesReady: false, invites: [] }, { headers });
      }
      if (listErr) {
        return Response.json(
          { error: extractErrorMessage(listErr, 'Erro ao listar convites.') },
          { status: 500, headers },
        );
      }
      return Response.json({ ok: true, tablesReady: true, invites: invites || [] }, { headers });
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
      if (query.length < 2) {
        return Response.json({ error: 'Informe um título para buscar no TMDB.' }, { status: 400, headers });
      }
      const results = await searchTmdbCatalog(query, mediaType, year);
      return Response.json({ ok: true, configured: true, results }, { headers });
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

    return Response.json({ error: 'Unknown action' }, { status: 400, headers });
  } catch (err) {
    return Response.json(
      { error: extractErrorMessage(err, 'Falha interna ao processar solicitação.') },
      { status: 500, headers },
    );
  }
});
