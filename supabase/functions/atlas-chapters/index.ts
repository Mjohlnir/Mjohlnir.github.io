import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.57.4';

const MANGABAKA_BASE = 'https://api.mangabaka.org/v1';
const KITSU_BASE = 'https://kitsu.io/api/edge';
const SHIKIMORI_BASE = 'https://shikimori.one/api';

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
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  };
}

function normalizeText(value: unknown): string {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function parseChapterNumber(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw > 0 && raw < 100000 ? Math.floor(raw) : null;
  }
  const match = String(raw).trim().match(/(\d+)/);
  if (!match) return null;
  const num = Number(match[1]);
  return Number.isFinite(num) && num > 0 && num < 100000 ? num : null;
}

function mapStatus(raw: unknown): string | null {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return null;
  if (s === 'releasing' || s === 'ongoing' || s === 'current') return 'RELEASING';
  if (s === 'completed' || s === 'finished' || s === 'released') return 'FINISHED';
  if (s === 'hiatus' || s === 'paused') return 'HIATUS';
  if (s === 'cancelled' || s === 'discontinued') return 'CANCELLED';
  if (s === 'upcoming' || s === 'not_yet_released') return 'NOT_YET_RELEASED';
  return null;
}

async function fetchJson(url: string, timeoutMs = 7500): Promise<unknown | null> {
  const parsed = new URL(url);
  if (
    parsed.protocol !== 'https:' ||
    !['api.mangabaka.org', 'kitsu.io', 'shikimori.one'].includes(parsed.hostname)
  ) {
    throw new Error('Blocked non-allowlisted outbound host.');
  }
  try {
    const res = await fetch(url, {
      headers: { Accept: 'application/json', 'User-Agent': 'MangaAtlas-Sync/1.0' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    return await res.json().catch(() => null);
  } catch {
    return null;
  }
}

interface MbSeries {
  id?: number;
  type?: string | null;
  state?: string | null;
  status?: string | null;
  title?: string | null;
  native_title?: string | null;
  romanized_title?: string | null;
  total_chapters?: string | number | null;
  canonical_url?: string | null;
  source?: { anilist?: { id?: number | null } | null } | null;
}

function pickMangaBaka(
  list: unknown[],
  anilistId: number,
  titles: string[],
  allowNovel: boolean,
): MbSeries | null {
  const filtered = (list || []).filter((x): x is MbSeries => {
    if (!x || typeof x !== 'object') return false;
    const item = x as MbSeries;
    if (item.state === 'merged') return false;
    if (!allowNovel && item.type === 'novel') return false;
    return true;
  });
  if (!filtered.length) return null;
  const byId = filtered.find((x) => x.source?.anilist?.id === anilistId);
  if (byId) return byId;
  const wanted = new Set(titles.map(normalizeText).filter(Boolean));
  return (
    filtered.find((x) =>
      [x.title, x.romanized_title, x.native_title].map(normalizeText).some((t) => wanted.has(t)),
    ) || null
  );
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

  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });

  const body = (await req.json().catch(() => ({}))) as { force?: boolean; maxItems?: number };
  const force = body?.force === true;
  const maxLookup = Math.min(40, Math.max(5, Number(body?.maxItems) || 25));

  const { data: mangaRows, error: libErr } = await admin
    .from('library_entries')
    .select('anilist_id,status,progress,payload')
    .eq('user_id', user.id)
    .eq('media_type', 'MANGA');

  if (libErr) {
    return Response.json({ error: libErr.message }, { status: 500, headers });
  }

  const entries = (mangaRows || []) as Array<{
    anilist_id: number;
    status: string | null;
    progress: number | null;
    payload: {
      media?: {
        format?: string | null;
        status?: string | null;
        chapters?: number | null;
        title?: { english?: string | null; romaji?: string | null; native?: string | null } | null;
      };
    } | null;
  }>;

  const ids = entries.map((e) => Number(e.anilist_id)).filter((n) => Number.isSafeInteger(n) && n > 0);
  const { data: existingRefs } = await admin
    .from('chapter_references')
    .select('*')
    .in('anilist_id', ids.length ? ids : [0]);

  const refMap = new Map<number, Record<string, unknown>>();
  for (const r of existingRefs || []) {
    refMap.set(Number((r as { anilist_id: number }).anilist_id), r as Record<string, unknown>);
  }

  const now = Date.now();
  const staleOrMissing = entries.filter((e) => {
    const media = e.payload?.media;
    if (media?.status === 'FINISHED' && media?.chapters) return false;
    const existing = refMap.get(e.anilist_id);
    if (!existing) return true;
    const hasOrig = Number(existing.original_chapters) > 0;
    const checkedTs = existing.checked_at ? Date.parse(String(existing.checked_at)) : 0;
    const ageHours = checkedTs ? (now - checkedTs) / 3600000 : Infinity;
    const ttlHours = e.status === 'CURRENT' || e.status === 'REPEATING' ? 24 : 168;
    if (force && (!hasOrig || media?.status !== 'FINISHED')) return true;
    return !hasOrig || (media?.status === 'RELEASING' && ageHours > ttlHours);
  });

  staleOrMissing.sort((a, b) => {
    const rank = (s: string | null) => (s === 'CURRENT' || s === 'REPEATING' ? 0 : s === 'PAUSED' ? 1 : 2);
    return rank(a.status) - rank(b.status);
  });

  const batch = staleOrMissing.slice(0, maxLookup);
  const upserts: Array<Record<string, unknown>> = [];
  let updated = 0;

  // 1) Batch refresh cached MangaBaka IDs
  const withMbId = batch
    .map((e) => ({
      entry: e,
      mbId: Number(refMap.get(e.anilist_id)?.mangabaka_id) || 0,
    }))
    .filter((x) => x.mbId > 0);

  if (withMbId.length > 0) {
    const qs = withMbId.map((x) => `id=${x.mbId}`).join('&');
    const json = (await fetchJson(`${MANGABAKA_BASE}/series/batch?${qs}`)) as { data?: MbSeries[] } | null;
    const mbMap = new Map<number, MbSeries>();
    for (const s of json?.data || []) {
      if (s?.id && s.state !== 'merged') mbMap.set(s.id, s);
    }
    for (const item of withMbId) {
      const s = mbMap.get(item.mbId);
      if (!s) continue;
      const orig = parseChapterNumber(s.total_chapters);
      const row = {
        anilist_id: item.entry.anilist_id,
        original_chapters: orig ?? (Number(refMap.get(item.entry.anilist_id)?.original_chapters) || null),
        original_source: orig ? 'MangaBaka' : refMap.get(item.entry.anilist_id)?.original_source ?? null,
        translation_url: s.canonical_url ?? null,
        publication_status: mapStatus(s.status) ?? refMap.get(item.entry.anilist_id)?.publication_status ?? null,
        mangabaka_id: s.id,
        checked_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      upserts.push(row);
      refMap.set(item.entry.anilist_id, row);
      if (orig) updated++;
    }
  }

  // 2) Lookup remaining unmapped items on MangaBaka / Kitsu / Shikimori
  const handled = new Set(upserts.map((u) => Number(u.anilist_id)));
  const remaining = batch.filter((e) => !handled.has(e.anilist_id));

  for (const entry of remaining) {
    const m = entry.payload?.media;
    const allowNovel = m?.format === 'NOVEL';
    const titles = [m?.title?.english, m?.title?.romaji, m?.title?.native]
      .filter((t): t is string => Boolean(t && t.trim()));

    let picked: MbSeries | null = null;
    const byId = (await fetchJson(`${MANGABAKA_BASE}/source/anilist/${entry.anilist_id}`)) as {
      data?: { series?: unknown[] };
    } | null;
    if (byId?.data?.series) {
      picked = pickMangaBaka(byId.data.series, entry.anilist_id, titles, allowNovel);
    }

    if (!picked) {
      for (const t of titles.slice(0, 2)) {
        const typeFilter = allowNovel ? '' : '&type_not=novel';
        const bySearch = (await fetchJson(
          `${MANGABAKA_BASE}/series/search?q=${encodeURIComponent(t)}${typeFilter}`,
        )) as { data?: unknown[] } | null;
        if (bySearch?.data) {
          picked = pickMangaBaka(bySearch.data, entry.anilist_id, titles, allowNovel);
          if (picked) break;
        }
      }
    }

    let orig = picked ? parseChapterNumber(picked.total_chapters) : null;
    let source = orig ? 'MangaBaka' : null;
    let pubStatus = picked ? mapStatus(picked.status) : null;
    let transUrl = picked?.canonical_url ?? null;

    if (!orig && titles[0]) {
      const kitsu = (await fetchJson(
        `${KITSU_BASE}/manga?filter[text]=${encodeURIComponent(titles[0])}&page[limit]=4`,
      )) as {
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
      } | null;
      const wanted = new Set(titles.map(normalizeText).filter(Boolean));
      const match = (kitsu?.data || []).find((d) => {
        if (!allowNovel && d.attributes?.subtype === 'novel') return false;
        const cTitles = [d.attributes?.canonicalTitle, ...Object.values(d.attributes?.titles || {})]
          .map(normalizeText)
          .filter(Boolean);
        return cTitles.some((t) => wanted.has(t));
      });
      if (match?.attributes) {
        orig = parseChapterNumber(match.attributes.chapterCount);
        if (orig) source = 'Kitsu';
        pubStatus ??= mapStatus(match.attributes.status);
        if (!transUrl && match.id) transUrl = `https://kitsu.io/manga/${match.id}`;
      }
    }

    if (!orig && titles[0]) {
      const shiki = (await fetchJson(
        `${SHIKIMORI_BASE}/mangas?search=${encodeURIComponent(titles[0])}&limit=4`,
      )) as Array<{
        name?: string | null;
        kind?: string | null;
        status?: string | null;
        chapters?: number | null;
        url?: string | null;
      }> | null;
      const wanted = new Set(titles.map(normalizeText).filter(Boolean));
      const match = (shiki || []).find(
        (d) =>
          (allowNovel || (d.kind !== 'light_novel' && d.kind !== 'novel')) &&
          wanted.has(normalizeText(d.name)),
      );
      if (match) {
        orig = parseChapterNumber(match.chapters);
        if (orig) source = 'Shikimori';
        pubStatus ??= mapStatus(match.status);
        if (!transUrl && match.url) transUrl = `https://shikimori.one${match.url}`;
      }
    }

    const row = {
      anilist_id: entry.anilist_id,
      original_chapters: orig ?? (Number(refMap.get(entry.anilist_id)?.original_chapters) || null),
      original_source: source ?? refMap.get(entry.anilist_id)?.original_source ?? null,
      translation_url: transUrl ?? refMap.get(entry.anilist_id)?.translation_url ?? null,
      publication_status: pubStatus ?? refMap.get(entry.anilist_id)?.publication_status ?? null,
      mangabaka_id: picked?.id ?? refMap.get(entry.anilist_id)?.mangabaka_id ?? null,
      checked_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    upserts.push(row);
    refMap.set(entry.anilist_id, row);
    if (orig) updated++;
  }

  if (upserts.length > 0) {
    await admin.from('chapter_references').upsert(upserts, { onConflict: 'anilist_id' });
  }

  const references: Record<string, Record<string, unknown>> = {};
  for (const [id, row] of refMap.entries()) {
    references[String(id)] = row;
  }

  return Response.json(
    {
      references,
      updated,
      pending: Math.max(0, staleOrMissing.length - batch.length),
    },
    { headers },
  );
});
