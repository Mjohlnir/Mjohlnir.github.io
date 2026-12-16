import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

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

  const { data: existingRows } = await admin
    .from('library_entries')
    .select('anilist_id,payload')
    .eq('user_id', userId)
    .eq('media_type', mediaType);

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
    await admin.from('library_entries').upsert(rows.slice(i, i + 100), {
      onConflict: 'user_id,media_type,anilist_id',
    });
  }

  let removed = 0;
  if (staleIds.length > 0 && rows.length > 0) {
    for (let i = 0; i < staleIds.length; i += 75) {
      const slice = staleIds.slice(i, i + 75);
      const { data: delRows } = await admin
        .from('library_entries')
        .delete()
        .eq('user_id', userId)
        .eq('media_type', mediaType)
        .in('anilist_id', slice)
        .select('anilist_id');
      removed += Array.isArray(delRows) ? delRows.length : 0;
    }
  }

  await admin.from('sync_state').upsert(
    {
      user_id: userId,
      media_type: mediaType,
      last_success: nowIso,
    },
    { onConflict: 'user_id,media_type' },
  );

  return { synced: rows.length, removed };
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

  const maxPages = Math.min(30, Math.max(4, Number(options.maxPages) || 20));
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

  // Phase 1: latest watermark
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
    for (const item of raw) {
      if (item?.id && item.media) {
        if (existingIds.has(Number(item.id))) hitWatermark = true;
        incoming.push(item);
      }
    }
    if (!d.Page?.pageInfo?.hasNextPage) {
      reachedEnd = true;
      break;
    }
    if (hitWatermark || (knownNewest > 0 && raw.some((x) => x?.createdAt && x.createdAt < knownNewest - 3600))) {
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

Deno.serve(async (req: Request) => {
  const headers = corsHeaders(req);
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers });
  }
  if (req.method !== 'POST') {
    return Response.json({ error: 'Method not allowed' }, { status: 405, headers });
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') || '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
  if (!supabaseUrl || !anonKey || !serviceKey) {
    return Response.json({ error: 'Server configuration missing' }, { status: 500, headers });
  }

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const action = String(body.action || '');
  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });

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

  const authClient = createClient(supabaseUrl, anonKey, { auth: { persistSession: false } });
  const {
    data: { user },
    error: authError,
  } = await authClient.auth.getUser(token);
  if (authError || !user) {
    return Response.json({ error: 'Invalid session' }, { status: 401, headers });
  }

  try {
    if (action === 'sync_library') {
      const username = String(body.username || '').trim();
      const mediaType = body.mediaType === 'ANIME' ? 'ANIME' : 'MANGA';
      if (!/^[\w-]{2,50}$/.test(username)) {
        return Response.json({ error: 'Nome de usuário AniList inválido.' }, { status: 400, headers });
      }
      const res = await syncUserCollection(admin, user.id, username, mediaType);
      return Response.json({ ok: true, ...res }, { headers });
    }

    if (action === 'sync_activities') {
      const username = String(body.username || '').trim();
      if (!/^[\w-]{2,50}$/.test(username)) {
        return Response.json({ error: 'Nome de usuário AniList inválido.' }, { status: 400, headers });
      }
      const res = await syncUserActivities(admin, user.id, username, {
        force: body.force === true,
        maxPages: Number(body.maxPages) || 18,
      });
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

    return Response.json({ error: 'Unknown action' }, { status: 400, headers });
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : 'Sync failed' },
      { status: 500, headers },
    );
  }
});
