import {
  batchFetchMediaRelations,
  batchRefreshMangaMetadata,
  fetchAniListCollection,
  fetchMediaDossierDetails,
  type RawAniListListEntry,
} from '@/src/lib/anilist';
import { extractRestoreBatches } from '@/src/lib/backup';
import type { ComicDetailResult } from '@/src/lib/comicsApi';
import {
  ANIME_MATCHER_VERSION,
  isSafeHttpUrl,
  mergeAnimeCoverCaches,
  normalizeCriticalDimensions,
} from '@/src/lib/mediaHelpers';
import { getAtlasConfig, getSupabase } from '@/src/lib/supabase';
import { compactTmdbCoverCacheItem, mergeTmdbCoverCaches } from '@/src/lib/tmdb';
import type {
  ActivityItem,
  AniListMedia,
  AnimeCoverCacheItem,
  AnimeSeriesMetadata,
  AtlasAdminUserLibraryResponse,
  AtlasInviteRecord,
  AtlasUserPermissions,
  AtlasUserRecord,
  AtlasUserRole,
  AtlasUserStatus,
  BackupPreview,
  BannerPreference,
  BannerScope,
  ChapterReference,
  ComicEntry,
  LibraryEntry,
  MediaType,
  ReviewCategory,
  ShareableSection,
  TmdbCoverCacheItem,
  WatchEvent,
  AtlasCommunityMember,
  AtlasReview,
  AtlasShareProfileSettings,
  AtlasSharedProfilePayload,
} from '@/src/types/atlas';

const BATCH_SIZE = 75;

function convertScoreToTen(raw: unknown, scoreFormat: string | null): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  let n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return null;
  if (scoreFormat === 'POINT_100' || (scoreFormat === 'POINT_10_DECIMAL' && n > 10)) {
    n /= 10;
  } else if (scoreFormat === 'POINT_5') {
    n *= 2;
  } else if (scoreFormat === 'POINT_3') {
    n = (n / 3) * 10;
  } else if (n > 10 && n <= 100) {
    n /= 10;
  }
  if (n > 10) return null;
  return Math.round(n * 100) / 100;
}

async function fetchAllRows<T = Record<string, unknown>>(
  table: string,
  userId: string,
  orderColumn?: string,
  tieBreakerColumn?: string | string[],
  options?: { columns?: string; pageSize?: number },
): Promise<T[]> {
  const db = getSupabase();
  const columns = options?.columns || '*';
  const pageSize = Math.max(100, Math.min(options?.pageSize ?? 500, 1000));
  const tieBreakers = Array.isArray(tieBreakerColumn)
    ? tieBreakerColumn
    : tieBreakerColumn
      ? [tieBreakerColumn]
      : [];
  const result: T[] = [];
  for (let offset = 0; offset < 50000; offset += pageSize) {
    let query = db
      .from(table)
      .select(columns)
      .eq('user_id', userId)
      .range(offset, offset + pageSize - 1);
    if (orderColumn) {
      query = query.order(orderColumn, { ascending: false, nullsFirst: false });
    }
    for (const tb of tieBreakers) {
      query = query.order(tb, { ascending: true });
    }
    const { data, error } = await query;
    if (error) throw error;
    const rows = (data || []) as T[];
    result.push(...rows);
    if (rows.length < pageSize) return result;
  }
  return result;
}

async function upsertBatched(
  table: string,
  rows: Record<string, unknown>[],
  onConflict: string,
  onProgress?: (done: number, total: number) => void,
): Promise<void> {
  const db = getSupabase();
  for (let i = 0; i < rows.length; i += BATCH_SIZE) {
    const slice = rows.slice(i, i + BATCH_SIZE);
    const { error } = await db.from(table).upsert(slice, { onConflict });
    if (error) {
      throw new Error(`Falha no lote ${Math.floor(i / BATCH_SIZE) + 1}: ${error.message}`);
    }
    onProgress?.(Math.min(i + BATCH_SIZE, rows.length), rows.length);
  }
}

const preferenceFingerprints = new Map<string, string>();

function prefFingerprintKey(userId: string, key: string): string {
  return `${userId}\0${key}`;
}

function serializePreferenceValue(value: unknown): string | null {
  try {
    const raw = JSON.stringify(value);
    return typeof raw === 'string' ? raw : null;
  } catch {
    return null;
  }
}

export function clearPreferenceFingerprintCache(userId?: string): void {
  if (!userId) {
    preferenceFingerprints.clear();
    return;
  }
  const prefix = `${userId}\0`;
  for (const k of preferenceFingerprints.keys()) {
    if (k.startsWith(prefix)) preferenceFingerprints.delete(k);
  }
}

export async function getPreference<T = unknown>(
  userId: string,
  key: string,
  fallback: T,
): Promise<T> {
  const db = getSupabase();
  const { data, error } = await db
    .from('user_preferences')
    .select('value')
    .eq('user_id', userId)
    .eq('preference_key', key)
    .maybeSingle();
  if (error) throw error;
  if (data && data.value !== undefined) {
    const fp = serializePreferenceValue(data.value);
    if (fp !== null) preferenceFingerprints.set(prefFingerprintKey(userId, key), fp);
  }
  return (data?.value as T) ?? fallback;
}

export async function getPreferencesBatch(
  userId: string,
  keys: string[],
): Promise<Record<string, unknown>> {
  if (!keys.length) return {};
  const db = getSupabase();
  const { data, error } = await db
    .from('user_preferences')
    .select('preference_key,value')
    .eq('user_id', userId)
    .in('preference_key', keys);
  if (error) throw error;
  const out: Record<string, unknown> = {};
  for (const row of (data || []) as Array<{ preference_key: string; value: unknown }>) {
    out[row.preference_key] = row.value;
    const fp = serializePreferenceValue(row.value);
    if (fp !== null) preferenceFingerprints.set(prefFingerprintKey(userId, row.preference_key), fp);
  }
  return out;
}

export async function setPreference(
  userId: string,
  key: string,
  value: unknown,
  options?: { force?: boolean },
): Promise<void> {
  const fpKey = prefFingerprintKey(userId, key);
  const nextFp = serializePreferenceValue(value);
  if (!options?.force && nextFp !== null && preferenceFingerprints.get(fpKey) === nextFp) {
    return;
  }
  const db = getSupabase();
  const { error } = await db.from('user_preferences').upsert(
    {
      user_id: userId,
      preference_key: key,
      value,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'user_id,preference_key' },
  );
  if (error) throw error;
  if (nextFp !== null) {
    preferenceFingerprints.set(fpKey, nextFp);
  }
}

export async function loadSavedAniListUsername(userId: string): Promise<string> {
  const saved = await getPreference<string | { name?: string }>(userId, 'anilist_username', '');
  if (typeof saved === 'string') return saved.trim();
  return typeof saved?.name === 'string' ? saved.name.trim() : '';
}

export async function saveAniListUsername(userId: string, raw: string): Promise<string> {
  const name = raw.trim();
  if (!/^[\w-]{2,50}$/.test(name)) {
    throw new Error('Informe um nome de usuário AniList válido (2 a 50 caracteres).');
  }
  await setPreference(userId, 'anilist_username', { name });
  return name;
}

interface RawDbLibraryRow {
  media_type: MediaType;
  anilist_id: number;
  status: string | null;
  progress: number | null;
  personal_score: number | null;
  payload: Partial<RawAniListListEntry> | null;
}

interface HiddenLibraryMap {
  MANGA?: number[];
  ANIME?: number[];
}

export async function loadLibraryEntries(userId: string): Promise<{
  mangas: LibraryEntry[];
  animes: LibraryEntry[];
  animeLastSync: string | null;
}> {
  const db = getSupabase();
  const [rows, syncRes, hiddenPref] = await Promise.all([
    fetchAllRows<RawDbLibraryRow>('library_entries', userId, 'updated_at', ['media_type', 'anilist_id'], {
      columns: 'media_type,anilist_id,status,progress,personal_score,payload',
      pageSize: 500,
    }),
    db
      .from('sync_state')
      .select('last_success')
      .eq('user_id', userId)
      .eq('media_type', 'ANIME')
      .maybeSingle(),
    getPreference<HiddenLibraryMap>(userId, 'hidden_library_ids', {}),
  ]);

  const hiddenManga = new Set((hiddenPref?.MANGA || []).map(Number));
  const hiddenAnime = new Set((hiddenPref?.ANIME || []).map(Number));

  const toEntry = (r: RawDbLibraryRow): LibraryEntry => {
    const p = r.payload || {};
    return {
      media_type: r.media_type === 'ANIME' ? 'ANIME' : 'MANGA',
      anilist_id: Number(r.anilist_id),
      status: r.status ?? p.status ?? null,
      progress: Number(r.progress ?? p.progress ?? 0) || 0,
      progressVolumes: p.progressVolumes ?? 0,
      score: Number(r.personal_score ?? p.score ?? 0) || 0,
      updatedAt: p.updatedAt ?? null,
      notes: p.notes ?? null,
      startedAt: p.startedAt ?? null,
      completedAt: p.completedAt ?? null,
      media: p.media || { id: Number(r.anilist_id) },
    };
  };

  const mangas: LibraryEntry[] = [];
  const animes: LibraryEntry[] = [];
  for (const row of rows) {
    const mapped = toEntry(row);
    if (mapped.media_type === 'ANIME') {
      if (!hiddenAnime.has(mapped.anilist_id)) animes.push(mapped);
    } else if (!hiddenManga.has(mapped.anilist_id)) {
      mangas.push(mapped);
    }
  }

  return {
    mangas,
    animes,
    animeLastSync: (syncRes.data?.last_success as string | null) ?? null,
  };
}

function thumbnailFromRaw(r: Record<string, unknown>): string | null {
  if (typeof r.thumbnail === 'string' && r.thumbnail) return r.thumbnail;
  const panel = (r.panel as Record<string, unknown>) || {};
  const images = (panel.images as Record<string, unknown>) || (r.images as Record<string, unknown>) || {};
  for (const candidate of [images.thumbnail, images.poster_tall]) {
    if (!Array.isArray(candidate)) continue;
    const flat = candidate.flat(3) as Array<{ width?: number; source?: string }>;
    const preferred = flat.find((x) => (x?.width ?? 0) >= 600 && x?.source) || flat.find((x) => x?.source);
    if (preferred?.source) return preferred.source;
  }
  return null;
}

export function normalizeWatchRecord(raw: Record<string, unknown>): WatchEvent {
  const panel = (raw.panel as Record<string, unknown>) || {};
  const metaRoot = (raw.metadata as Record<string, unknown>) || {};
  const meta =
    (panel.episode_metadata as Record<string, unknown>) ||
    (metaRoot.episode_metadata as Record<string, unknown>) ||
    metaRoot;

  const id = raw.id || raw.content_id || raw.source_event_id || raw.episode_id || panel.id;
  const seriesId =
    raw.series_id || meta.series_id || raw.parent_id || raw.crunchyroll_series_id || null;
  const date =
    (raw.date as string) ||
    (raw.date_played as string) ||
    (raw.watched_at as string) ||
    (raw.updated_at as string) ||
    null;
  const duration = raw.duration_ms ?? meta.duration_ms ?? null;
  const rawPlayhead = raw.playhead ?? raw.playhead_seconds ?? raw.playhead_ms ?? null;
  const parsedPlayhead =
    rawPlayhead == null || rawPlayhead === '' ? null : Number(rawPlayhead);
  const playhead =
    parsedPlayhead !== null && Number.isFinite(parsedPlayhead) ? parsedPlayhead : null;
  const toSafeBoolean = (val: unknown): boolean => {
    if (val === true || val === 1) return true;
    if (typeof val === 'string') {
      const s = val.trim().toLowerCase();
      return s === 'true' || s === '1';
    }
    return false;
  };

  const idStr = id ? String(id) : '';
  const inferredProvider =
    typeof raw.provider === 'string' && raw.provider.trim()
      ? raw.provider.trim().toLowerCase()
      : typeof raw.source === 'string' && raw.source.trim()
        ? raw.source.trim().toLowerCase()
        : idStr.startsWith('jf:') || idStr.startsWith('jf-csv:')
          ? 'jellyfin'
          : idStr.startsWith('px:') || idStr.startsWith('px-csv:') || idStr.startsWith('px-file:')
            ? 'plex'
            : idStr.startsWith('nf:')
              ? 'netflix'
              : idStr.startsWith('pv:')
                ? 'primevideo'
                : idStr.startsWith('dp:')
                  ? 'disneyplus'
                  : idStr.startsWith('max:')
                    ? 'max'
                    : 'crunchyroll';

  const rawKind = raw.media_kind;
  const mediaKind =
    rawKind === 'anime' || rawKind === 'series' || rawKind === 'movie' ? rawKind : undefined;
  const genres = Array.isArray(raw.genres)
    ? raw.genres.map((g) => String(g || '').trim()).filter(Boolean)
    : undefined;
  const communityRating =
    raw.community_rating != null && Number.isFinite(Number(raw.community_rating))
      ? Number(raw.community_rating)
      : null;
  const productionYear =
    raw.production_year != null && Number.isInteger(Number(raw.production_year))
      ? Number(raw.production_year)
      : null;

  const seasonIdRaw = raw.season_id ?? meta.season_id ?? null;
  const safeSeriesUrl =
    typeof raw.series_url === 'string' && isSafeHttpUrl(raw.series_url) ? raw.series_url : null;
  const rawEpUrl = raw.episode_url ?? raw.url ?? panel.url;
  const safeEpisodeUrl =
    typeof rawEpUrl === 'string' && isSafeHttpUrl(rawEpUrl) ? rawEpUrl : null;

  return {
    id: idStr,
    episode_id: (raw.episode_id ?? raw.content_id ?? panel.id ?? null) as string | number | null,
    series_total_episodes:
      raw.series_total_episodes == null ? null : Number(raw.series_total_episodes),
    series_id: seriesId ? String(seriesId) : null,
    series: String(raw.series || meta.series_title || raw.series_title || ''),
    season:
      (raw.season ?? meta.season_number ?? null) === null
        ? null
        : Number(raw.season ?? meta.season_number),
    episode:
      (raw.episode ?? meta.episode_number ?? null) === null
        ? null
        : Number(raw.episode ?? meta.episode_number),
    title: String(raw.title || panel.title || meta.title || ''),
    date,
    playhead,
    duration_ms: duration == null ? null : Number(duration),
    completed: toSafeBoolean(raw.completed) || toSafeBoolean(raw.fully_watched),
    thumbnail: thumbnailFromRaw(raw),
    metadata: Boolean(
      raw.metadata === true || meta.series_title || raw.series || raw.episode != null,
    ),
    provider: inferredProvider,
    ...(mediaKind ? { media_kind: mediaKind } : {}),
    ...(typeof raw.jellyfin_library === 'string' && raw.jellyfin_library
      ? { jellyfin_library: raw.jellyfin_library }
      : {}),
    ...(genres?.length ? { genres } : {}),
    ...(typeof raw.overview === 'string' && raw.overview ? { overview: raw.overview } : {}),
    ...(communityRating !== null ? { community_rating: communityRating } : {}),
    ...(typeof raw.official_rating === 'string' && raw.official_rating
      ? { official_rating: raw.official_rating }
      : {}),
    ...(productionYear !== null ? { production_year: productionYear } : {}),
    ...(seasonIdRaw ? { season_id: String(seasonIdRaw) } : {}),
    ...(safeSeriesUrl ? { series_url: safeSeriesUrl } : {}),
    ...(safeEpisodeUrl ? { episode_url: safeEpisodeUrl } : {}),
  };
}

interface RawDbWatchRow {
  source?: string | null;
  source_event_id: string;
  crunchyroll_series_id: string | null;
  watched_at: string | null;
  completed: boolean | null;
  playhead_seconds: number | null;
  duration_ms: number | null;
  payload: Record<string, unknown> | null;
}

export async function loadWatchEvents(userId: string): Promise<WatchEvent[]> {
  const rows = await fetchAllRows<RawDbWatchRow>(
    'watch_events',
    userId,
    'watched_at',
    'source_event_id',
    {
      columns:
        'source,source_event_id,crunchyroll_series_id,watched_at,completed,playhead_seconds,duration_ms,payload',
      pageSize: 500,
    },
  );
  const seen = new Set<string>();
  const normalized: WatchEvent[] = [];
  for (const w of rows) {
    const p = w.payload || {};
    const event = normalizeWatchRecord({
      ...p,
      id: p.id || w.source_event_id,
      series_id: p.series_id || w.crunchyroll_series_id,
      date: p.date || w.watched_at,
      completed: p.completed ?? w.completed,
      playhead: p.playhead ?? w.playhead_seconds,
      duration_ms: p.duration_ms ?? w.duration_ms,
      provider: p.provider || w.source,
    });
    const dedupKey = `${String(w.source || event.provider || 'crunchyroll').toLowerCase()}::${event.id}`;
    if (event.id && seen.has(dedupKey)) continue;
    if (event.id) seen.add(dedupKey);
    normalized.push(event);
  }
  return normalized.sort((a, b) => {
    const tsA = a.date ? Date.parse(a.date) : 0;
    const tsB = b.date ? Date.parse(b.date) : 0;
    const safeA = Number.isFinite(tsA) ? tsA : 0;
    const safeB = Number.isFinite(tsB) ? tsB : 0;
    if (safeA !== safeB) return safeB - safeA;
    return String(a.id || '').localeCompare(String(b.id || ''));
  });
}

export async function loadCriticalRatings(
  userId: string,
): Promise<{ manga: Record<string, Record<string, number>>; anime: Record<string, Record<string, number>> }> {
  const rows = await fetchAllRows<{
    media_type: MediaType;
    anilist_id: number;
    dimensions: Record<string, number> | null;
  }>('critical_ratings', userId);

  const manga: Record<string, Record<string, number>> = {};
  const anime: Record<string, Record<string, number>> = {};

  for (const r of rows) {
    const key = String(r.anilist_id);
    const normalized = normalizeCriticalDimensions(r.dimensions || {});
    if (r.media_type === 'ANIME') anime[key] = normalized;
    else manga[key] = normalized;
  }
  return { manga, anime };
}

export async function saveCriticalRating(
  userId: string,
  mediaType: MediaType,
  anilistId: number,
  dimensions: Record<string, number>,
): Promise<void> {
  const sanitized = normalizeCriticalDimensions(dimensions);

  await upsertBatched(
    'critical_ratings',
    [
      {
        user_id: userId,
        media_type: mediaType,
        anilist_id: anilistId,
        dimensions: sanitized,
        updated_at: new Date().toISOString(),
      },
    ],
    'user_id,media_type,anilist_id',
  );
}

export async function saveBatchCriticalRatings(
  userId: string,
  mediaType: MediaType,
  ratingsMap: Record<string, Record<string, number>>,
): Promise<number> {
  const values = Object.entries(ratingsMap)
    .filter(([id, v]) => /^\d+$/.test(id) && v && typeof v === 'object' && !Array.isArray(v))
    .map(([id, v]) => ({
      user_id: userId,
      media_type: mediaType,
      anilist_id: Number(id),
      dimensions: normalizeCriticalDimensions(v),
      updated_at: new Date().toISOString(),
    }));

  if (values.length) {
    await upsertBatched('critical_ratings', values, 'user_id,media_type,anilist_id');
  }
  return values.length;
}

export function computeStaleLibraryIds(
  existingIds: number[],
  currentIds: Iterable<number>,
): number[] {
  const currentSet = new Set(currentIds);
  return existingIds.filter((id) => Number.isFinite(id) && !currentSet.has(id));
}

export async function invokeAtlasSyncEdge<T = Record<string, unknown>>(
  action:
    | 'sync_library'
    | 'sync_mal_library'
    | 'sync_activities'
    | 'backfill_missing_staff'
    | 'media_dossier'
    | 'franchise_relations'
    | 'tmdb_search'
    | 'tmdb_dossier'
    | 'tmdb_person'
    | 'profile_status'
    | 'redeem_invite'
    | 'admin_list_invites'
    | 'admin_create_invite'
    | 'admin_revoke_invite'
    | 'admin_list_users'
    | 'admin_update_user'
    | 'admin_get_user_library'
    | 'admin_save_user_tmdb_cache'
    | 'get_share_settings'
    | 'save_share_settings'
    | 'list_community_members'
    | 'list_reviews'
    | 'upsert_review'
    | 'batch_import_reviews'
    | 'backfill_review_covers'
    | 'delete_review'
    | 'toggle_review_reaction'
    | 'add_review_comment'
    | 'delete_review_comment'
    | 'comics_status'
    | 'comics_search'
    | 'comics_detail',
  payload: Record<string, unknown>,
): Promise<{ supported: true; data: T } | { supported: false; status?: number; error?: string }> {
  try {
    const db = getSupabase();
    const cfg = getAtlasConfig();
    if (!cfg.supabaseUrl || !cfg.supabaseAnonKey) {
      return { supported: false };
    }
    const {
      data: { session },
    } = await db.auth.getSession();
    if (!session?.access_token) {
      return { supported: false };
    }

    const res = await fetch(`${cfg.supabaseUrl}/functions/v1/atlas-sync`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${session.access_token}`,
        apikey: cfg.supabaseAnonKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ action, ...payload }),
    });

    if (res.status === 404 || res.status === 401 || res.status === 403 || res.status >= 500) {
      const body = await res.json().catch(() => null);
      return { supported: false, status: res.status, error: body?.error };
    }

    const data = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
    if (!res.ok || !data) {
      return { supported: false, status: res.status, error: data?.error };
    }
    return { supported: true, data };
  } catch (err) {
    return { supported: false, error: err instanceof Error ? err.message : undefined };
  }
}

export async function loadSyncedAnimeCoverCache(
  userId: string,
): Promise<Record<string, AnimeCoverCacheItem>> {
  const saved = await getPreference<Record<string, AnimeCoverCacheItem> | null>(
    userId,
    'anime_covers_cache',
    null,
  );
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return {};
  return mergeAnimeCoverCaches({}, saved);
}

export function compactAnimeCoverCacheForSync(
  cache: Record<string, AnimeCoverCacheItem>,
  maxEntries = 2500,
): Record<string, AnimeCoverCacheItem> {
  const ranked = Object.entries(cache || {})
    .filter(([, v]) => {
      if (!v || typeof v !== 'object') return false;
      const isMatched =
        !v.unmatched &&
        (Boolean(v.id && v.id > 0) || Boolean(v.url) || Boolean(v.seriesEpisodes && v.seriesEpisodes > 0));
      if (isMatched) return true;
      return Boolean(v.unmatched && (v.matcherVersion ?? 1) >= ANIME_MATCHER_VERSION);
    })
    .map(([k, v]) => {
      const isMatched =
        !v.unmatched &&
        (Boolean(v.id && v.id > 0) || Boolean(v.url) || Boolean(v.seriesEpisodes && v.seriesEpisodes > 0));
      const score =
        (isMatched ? 1000 : 0) +
        (v.seriesEpisodes && v.seriesEpisodes > 0 ? 40 : 0) +
        (v.id && v.id > 0 ? 20 : 0) +
        (v.url ? 10 : 0) +
        (v.episodes && v.episodes > 0 ? 4 : 0) +
        (v.title ? 2 : 0) +
        Math.min(v.matcherVersion ?? 1, 9) * 0.1;
      return { k, v, score };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, maxEntries);

  const out: Record<string, AnimeCoverCacheItem> = {};
  for (const { k, v } of ranked) {
    out[k] = v;
  }
  return out;
}

export async function saveSyncedAnimeCoverCache(
  userId: string,
  cache: Record<string, AnimeCoverCacheItem>,
): Promise<void> {
  await setPreference(userId, 'anime_covers_cache', compactAnimeCoverCacheForSync(cache, 2500));
}

export async function loadSyncedTmdbCoverCache(
  userId: string,
): Promise<Record<string, TmdbCoverCacheItem>> {
  const saved = await getPreference<Record<string, TmdbCoverCacheItem> | null>(
    userId,
    'tmdb_covers_cache',
    null,
  );
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return {};
  return mergeTmdbCoverCaches({}, saved);
}

export async function saveSyncedTmdbCoverCache(
  userId: string,
  cache: Record<string, TmdbCoverCacheItem>,
): Promise<void> {
  const matched = Object.entries(cache || {})
    .filter(([, v]) => v && !v.unmatched && (Boolean(v.id && v.id > 0) || Boolean(v.url)))
    .sort(([, a], [, b]) => {
      const scoreA = (a.id ? 2 : 0) + (a.url ? 1 : 0);
      const scoreB = (b.id ? 2 : 0) + (b.url ? 1 : 0);
      if (scoreB !== scoreA) return scoreB - scoreA;
      return (b.matcherVersion ?? 1) - (a.matcherVersion ?? 1);
    })
    .slice(0, 4000);

  const compact: Record<string, TmdbCoverCacheItem> = {};
  for (const [k, v] of matched) {
    compact[k] = compactTmdbCoverCacheItem(v, { dropOverview: true, dropBackdrop: true });
  }
  await setPreference(userId, 'tmdb_covers_cache', compact);
}

export async function syncMyAnimeListToCloud(
  rawUsername: string,
  mediaType: MediaType,
  onStatus?: (text: string) => void,
): Promise<{ synced: number; removed: number; unmatched?: number; merged?: number }> {
  const username = rawUsername.trim();
  if (!/^[\w-]{2,50}$/.test(username)) {
    throw new Error('Informe um nome de usuário válido do MyAnimeList.');
  }
  onStatus?.(
    `Sincronizando ${mediaType === 'MANGA' ? 'mangás' : 'animes'} do MyAnimeList (${username})…`,
  );
  const edge = await invokeAtlasSyncEdge<{
    ok?: boolean;
    synced?: number;
    removed?: number;
    unmatched?: number;
    merged?: number;
    error?: string;
  }>('sync_mal_library', { username, mediaType });
  if (!edge.supported) {
    throw new Error(
      edge.error ||
        'A sincronização com o MyAnimeList requer o servidor atlas-sync atualizado no Supabase.',
    );
  }
  return {
    synced: Number(edge.data.synced) || 0,
    removed: Number(edge.data.removed) || 0,
    unmatched: Number(edge.data.unmatched) || 0,
    merged: Number(edge.data.merged) || 0,
  };
}

export async function syncAniListToCloud(
  userId: string,
  rawUsername: string,
  mediaType: MediaType,
  onStatus?: (text: string) => void,
): Promise<{ synced: number; removed: number; merged?: number }> {
  const username = await saveAniListUsername(userId, rawUsername);
  onStatus?.(
    `Sincronizando ${mediaType === 'MANGA' ? 'mangás' : 'animes'} de ${username} no servidor…`,
  );

  const edgeRes = await invokeAtlasSyncEdge<{
    synced?: number;
    removed?: number;
    merged?: number;
  }>('sync_library', {
    username,
    mediaType,
  });
  if (edgeRes.supported && Number(edgeRes.data?.synced) > 0) {
    return {
      synced: Number(edgeRes.data.synced) || 0,
      removed: Number(edgeRes.data.removed) || 0,
      merged: Number(edgeRes.data.merged) || 0,
    };
  }

  onStatus?.(`Consultando ${mediaType === 'MANGA' ? 'mangás' : 'animes'} públicos de ${username}…`);

  const { scoreFormat, entries } = await fetchAniListCollection(username, mediaType, (count) => {
    onStatus?.(`AniList: ${count} ${mediaType === 'MANGA' ? 'mangás' : 'animes'} encontrados…`);
  });

  const existingRows = await fetchAllRows<RawDbLibraryRow>('library_entries', userId);
  const existingStaffByKey = new Map<string, AniListMedia['staff']>();
  for (const r of existingRows) {
    const t = r.media_type === 'ANIME' ? 'ANIME' : 'MANGA';
    const st = r.payload?.media?.staff;
    if (st?.edges?.length) {
      existingStaffByKey.set(`${t}:${Number(r.anilist_id)}`, st);
    }
  }

  const existingById = new Map<number, RawDbLibraryRow>();
  for (const r of existingRows) {
    if ((r.media_type === 'ANIME' ? 'ANIME' : 'MANGA') === mediaType) {
      existingById.set(Number(r.anilist_id), r);
    }
  }

  let mergedCount = 0;
  const normalized = entries
    .filter((e) => Number.isSafeInteger(Number(e?.media?.id)) && Number(e.media.id) > 0)
    .map((e) => {
      const id = Number(e.media.id);
      const score = convertScoreToTen(e.score, scoreFormat);
      const progress = Math.max(0, Math.round(Number(e.progress) || 0));
      const existing = existingById.get(id);
      const exPayload = (existing?.payload || {}) as Record<string, unknown>;
      const exProgress = Math.max(0, Math.round(Number(existing?.progress ?? exPayload.progress ?? 0) || 0));
      const chosenProgress = Math.max(exProgress, progress);
      const exScoreRaw = Number(existing?.personal_score ?? exPayload.score ?? 0);
      const exScore = Number.isFinite(exScoreRaw) && exScoreRaw > 0 ? exScoreRaw : null;
      const inScore = score !== null && score > 0 ? score : null;
      const chosenScore = inScore ?? exScore ?? null;
      const existingStaff = existingStaffByKey.get(`${mediaType}:${id}`);
      const mergedMedia: AniListMedia =
        e.media.staff?.edges?.length || !existingStaff
          ? e.media
          : { ...e.media, staff: existingStaff };
      const exSources = Array.isArray(exPayload.sources)
        ? (exPayload.sources as string[]).filter((s) => typeof s === 'string')
        : [];
      if (typeof exPayload.source === 'string' && exPayload.source) {
        exSources.push(exPayload.source);
      }
      const sources = [...new Set([...exSources, 'anilist'])];
      if (existing) mergedCount++;
      const statusRank: Record<string, number> = {
        COMPLETED: 5,
        REPEATING: 5,
        CURRENT: 4,
        PAUSED: 3,
        DROPPED: 2,
        PLANNING: 1,
      };
      const exStatus = existing?.status ?? (typeof exPayload.status === 'string' ? exPayload.status : null);
      const inStatus = e.status || null;
      const chosenStatus =
        exProgress > progress
          ? exStatus || inStatus
          : progress > exProgress
            ? inStatus || exStatus
            : (statusRank[inStatus || ''] ?? 0) >= (statusRank[exStatus || ''] ?? 0)
              ? inStatus || exStatus
              : exStatus || inStatus;
      return {
        user_id: userId,
        media_type: mediaType,
        anilist_id: id,
        status: chosenStatus,
        progress: chosenProgress,
        personal_score: chosenScore,
        payload: {
          ...exPayload,
          ...e,
          status: chosenStatus,
          progress: chosenProgress,
          score: chosenScore ?? 0,
          source: 'anilist',
          sources,
          media: mergedMedia,
        },
        updated_at: new Date().toISOString(),
      };
    });

  const unique = [...new Map(normalized.map((item) => [item.anilist_id, item])).values()];
  if (!unique.length) {
    throw new Error(
      `O AniList não retornou ${mediaType === 'MANGA' ? 'mangás' : 'animes'} para este usuário.`,
    );
  }

  await upsertBatched('library_entries', unique, 'user_id,media_type,anilist_id', (done, total) => {
    onStatus?.(`Salvando registros: ${done}/${total}`);
  });

  // Remove entries deleted from AniList, but keep MAL-imported entries intact
  const db = getSupabase();
  const existingIds = existingRows
    .filter((r) => {
      if ((r.media_type === 'ANIME' ? 'ANIME' : 'MANGA') !== mediaType) return false;
      const p = (r.payload || {}) as Record<string, unknown>;
      const src = typeof p.source === 'string' ? p.source.toLowerCase() : '';
      const srcs = Array.isArray(p.sources) ? p.sources.map((s) => String(s).toLowerCase()) : [];
      return src !== 'myanimelist' && !srcs.includes('myanimelist');
    })
    .map((r) => Number(r.anilist_id));
  const staleIds = computeStaleLibraryIds(
    existingIds,
    unique.map((u) => u.anilist_id),
  );

  const deletedSet = new Set<number>();
  if (staleIds.length) {
    onStatus?.(`Removendo ${staleIds.length} obra(s) excluída(s) do AniList…`);
    for (let i = 0; i < staleIds.length; i += BATCH_SIZE) {
      const slice = staleIds.slice(i, i + BATCH_SIZE);
      const { data: deletedRows, error } = await db
        .from('library_entries')
        .delete()
        .eq('user_id', userId)
        .eq('media_type', mediaType)
        .in('anilist_id', slice)
        .select('anilist_id');
      if (!error && Array.isArray(deletedRows)) {
        for (const row of deletedRows) {
          deletedSet.add(Number((row as { anilist_id: number }).anilist_id));
        }
      }
    }
  }

  // Fallback for Supabase RLS policies without DELETE permission + unhide re-added works
  const currentSet = new Set(unique.map((u) => u.anilist_id));
  const hiddenPref = await getPreference<HiddenLibraryMap>(userId, 'hidden_library_ids', {});
  const prevHidden = (hiddenPref?.[mediaType] || []).map(Number).filter((id) => !currentSet.has(id));
  const unremovedStale = staleIds.filter((id) => !deletedSet.has(id));
  const nextHiddenForType = [...new Set([...prevHidden, ...unremovedStale])];
  const prevRawList = (hiddenPref?.[mediaType] || []).map(Number);

  if (
    nextHiddenForType.length !== prevRawList.length ||
    nextHiddenForType.some((id, idx) => id !== prevRawList[idx])
  ) {
    await setPreference(userId, 'hidden_library_ids', {
      ...hiddenPref,
      [mediaType]: nextHiddenForType,
    });
  }

  return { synced: unique.length, removed: staleIds.length, merged: mergedCount };
}

export async function removeSingleLibraryEntry(
  userId: string,
  mediaType: MediaType,
  anilistId: number,
): Promise<void> {
  const db = getSupabase();
  const { data: deletedRows, error } = await db
    .from('library_entries')
    .delete()
    .eq('user_id', userId)
    .eq('media_type', mediaType)
    .eq('anilist_id', anilistId)
    .select('anilist_id');

  const actuallyDeleted = !error && Array.isArray(deletedRows) && deletedRows.length > 0;
  if (!actuallyDeleted) {
    const hiddenPref = await getPreference<HiddenLibraryMap>(userId, 'hidden_library_ids', {});
    const prevList = (hiddenPref?.[mediaType] || []).map(Number);
    if (!prevList.includes(anilistId)) {
      await setPreference(userId, 'hidden_library_ids', {
        ...hiddenPref,
        [mediaType]: [...prevList, anilistId],
      });
    }
  }
}

export async function removeWatchGroupFromCloud(
  userId: string,
  groupId: string,
): Promise<{ deletedCount: number; hidden: boolean }> {
  const db = getSupabase();
  let deletedCount = 0;
  try {
    const { data: deletedRows, error } = await db
      .from('watch_events')
      .delete()
      .eq('user_id', userId)
      .eq('crunchyroll_series_id', groupId)
      .select('source_event_id');
    if (!error && Array.isArray(deletedRows)) {
      deletedCount = deletedRows.length;
    }
  } catch {
    // Keep fallback hidden list even if remote delete is partially blocked
  }

  const prevHidden = await getPreference<string[]>(userId, 'hidden_watch_group_ids', []);
  const safePrev = Array.isArray(prevHidden)
    ? prevHidden.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
    : [];
  const nextHidden = safePrev.includes(groupId) ? safePrev : [...safePrev, groupId];
  await setPreference(userId, 'hidden_watch_group_ids', nextHidden);

  return { deletedCount, hidden: true };
}

export async function importAniListFileToCloud(
  userId: string,
  file: File,
  onStatus?: (text: string) => void,
): Promise<number> {
  if (file.size > 55 * 1024 * 1024) {
    throw new Error('Arquivo acima do limite de 55 MB.');
  }
  const parsed = JSON.parse(await file.text());
  const lists = parsed?.data?.MediaListCollection?.lists || parsed?.MediaListCollection?.lists || parsed?.lists;
  if (!Array.isArray(lists)) {
    throw new Error('Estrutura JSON AniList incompatível.');
  }

  const existingRows = await fetchAllRows<RawDbLibraryRow>('library_entries', userId);
  const existingMediaByKey = new Map<string, AniListMedia>();
  for (const r of existingRows) {
    const t = r.media_type === 'ANIME' ? 'ANIME' : 'MANGA';
    if (r.payload?.media) {
      existingMediaByKey.set(`${t}:${Number(r.anilist_id)}`, r.payload.media);
    }
  }

  const rawEntries = lists.flatMap((l: { entries?: RawAniListListEntry[] }) => l.entries || []);
  const values = rawEntries
    .filter((e) => Number.isSafeInteger(Number(e?.media?.id)) && Number(e.media.id) > 0)
    .map((e) => {
      const type: MediaType = e.media.type === 'ANIME' ? 'ANIME' : 'MANGA';
      const score = convertScoreToTen(e.score, null);
      const prevMedia = existingMediaByKey.get(`${type}:${Number(e.media.id)}`);
      const mergedMedia: AniListMedia = prevMedia
        ? {
            ...prevMedia,
            ...e.media,
            staff: e.media.staff?.edges?.length ? e.media.staff : prevMedia.staff,
          }
        : e.media;
      return {
        user_id: userId,
        media_type: type,
        anilist_id: Number(e.media.id),
        status: e.status || null,
        progress: Math.max(0, Math.round(Number(e.progress) || 0)),
        personal_score: score,
        payload: { ...e, score: score ?? 0, media: mergedMedia },
        updated_at: new Date().toISOString(),
      };
    });

  if (!values.length) {
    throw new Error('Nenhum registro válido encontrado no JSON.');
  }

  await upsertBatched('library_entries', values, 'user_id,media_type,anilist_id', (done, total) => {
    onStatus?.(`Importando AniList: ${done}/${total}`);
  });
  return values.length;
}

async function importWatchRowsForSource(
  userId: string,
  source: string,
  rows: Record<string, unknown>[],
  onStatus?: (text: string) => void,
): Promise<number> {
  const mapped = rows.map((raw, idx) => {
    const p = normalizeWatchRecord({ ...raw, provider: raw.provider || source });
    if (!p.id) {
      throw new Error(`Reprodução ${idx + 1} sem identificador; importação cancelada para evitar duplicidades.`);
    }
    return {
      user_id: userId,
      source,
      source_event_id: p.id,
      crunchyroll_series_id: p.series_id,
      watched_at:
        p.date && Number.isFinite(Date.parse(p.date)) ? new Date(p.date).toISOString() : null,
      completed: p.completed,
      playhead_seconds: p.playhead,
      duration_ms: p.duration_ms == null ? null : Math.round(p.duration_ms),
      payload: { ...p, provider: p.provider || source },
    };
  });

  const unique = [...new Map(mapped.map((x) => [x.source_event_id, x])).values()];
  if (!unique.length) {
    throw new Error('Nenhuma reprodução válida encontrada.');
  }

  try {
    await upsertBatched('watch_events', unique, 'user_id,source,source_event_id', (done, total) => {
      onStatus?.(`Importando reproduções: ${done}/${total}`);
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String((err as { message?: string })?.message || err);
    const code = (err as { code?: string })?.code;
    // Fallback gracefully if remote Supabase watch_events table restricts `source` via CHECK constraint
    if (source !== 'crunchyroll' && (code === '23514' || /check constraint|watch_events_source/i.test(msg))) {
      const fallbackRows = unique.map((item) => ({ ...item, source: 'crunchyroll' }));
      await upsertBatched('watch_events', fallbackRows, 'user_id,source,source_event_id', (done, total) => {
        onStatus?.(`Importando reproduções: ${done}/${total}`);
      });
    } else {
      throw err;
    }
  }
  return unique.length;
}

export async function importCrunchyrollRowsToCloud(
  userId: string,
  rows: Record<string, unknown>[],
  onStatus?: (text: string) => void,
): Promise<number> {
  return importWatchRowsForSource(userId, 'crunchyroll', rows, onStatus);
}

export async function importJellyfinRowsToCloud(
  userId: string,
  rows: Record<string, unknown>[],
  onStatus?: (text: string) => void,
): Promise<number> {
  return importWatchRowsForSource(userId, 'jellyfin', rows, onStatus);
}

export async function importPlexRowsToCloud(
  userId: string,
  rows: Record<string, unknown>[],
  onStatus?: (text: string) => void,
): Promise<number> {
  return importWatchRowsForSource(userId, 'plex', rows, onStatus);
}

export async function importStreamingRowsToCloud(
  userId: string,
  platform: 'netflix' | 'primevideo' | 'disneyplus' | 'max',
  rows: Record<string, unknown>[],
  onStatus?: (text: string) => void,
): Promise<number> {
  return importWatchRowsForSource(userId, platform, rows, onStatus);
}

export async function importLetterboxdRowsToCloud(
  userId: string,
  rows: Record<string, unknown>[],
  onStatus?: (text: string) => void,
): Promise<number> {
  return importWatchRowsForSource(userId, 'letterboxd', rows, onStatus);
}

export async function importCrunchyrollFileToCloud(
  userId: string,
  file: File,
  onStatus?: (text: string) => void,
): Promise<number> {
  if (file.size > 55 * 1024 * 1024) {
    throw new Error('Arquivo acima do limite de 55 MB.');
  }
  const parsed = JSON.parse(await file.text());
  const rows: Record<string, unknown>[] | null = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.data)
      ? parsed.data
      : Array.isArray(parsed?.data?.items)
        ? parsed.data.items
        : Array.isArray(parsed?.items)
          ? parsed.items
          : null;

  if (!rows) {
    throw new Error('O JSON não contém um histórico Crunchyroll/Itamae reconhecível.');
  }

  return importCrunchyrollRowsToCloud(userId, rows, onStatus);
}

export async function loadAllAnimeSeriesMetadata(
  userId: string,
): Promise<Record<string, AnimeSeriesMetadata>> {
  const db = getSupabase();
  const { data, error } = await db
    .from('user_preferences')
    .select('preference_key,value')
    .eq('user_id', userId)
    .like('preference_key', 'anime-progress:%');
  if (error) throw error;
  return Object.fromEntries(
    (data || []).map((row) => [
      String(row.preference_key).slice(15),
      row.value as AnimeSeriesMetadata,
    ]),
  );
}

export async function saveAnimeSeriesMetadata(
  userId: string,
  seriesId: string,
  value: AnimeSeriesMetadata,
): Promise<AnimeSeriesMetadata> {
  if (!seriesId || seriesId.length > 200) {
    throw new Error('Identificador de série inválido.');
  }
  const saved: AnimeSeriesMetadata = {
    userStatus: value.userStatus === 'COMPLETED' ? 'COMPLETED' : null,
  };
  if (
    value.confirmed === true &&
    value.season !== undefined &&
    Number.isInteger(value.season) &&
    value.season >= 0 &&
    value.episodes !== undefined &&
    Number.isInteger(value.episodes) &&
    value.episodes > 0
  ) {
    saved.confirmed = true;
    saved.season = value.season;
    saved.episodes = value.episodes;
    if (Number.isSafeInteger(value.anilistId) && (value.anilistId ?? 0) > 0) {
      saved.anilistId = value.anilistId;
    }
  }
  if (
    Number.isSafeInteger(value.tmdbId) &&
    (value.tmdbId ?? 0) > 0 &&
    (value.tmdbMediaType === 'movie' || value.tmdbMediaType === 'tv')
  ) {
    saved.tmdbId = value.tmdbId;
    saved.tmdbMediaType = value.tmdbMediaType;
  }
  await setPreference(userId, `anime-progress:${seriesId}`, saved);
  return saved;
}

export const ACTIVITY_DATE_OVERRIDES_KEY = 'activity-date-overrides';

function normalizeOverrideDate(raw?: string | null): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const ym = /^(\d{4})-(\d{2})$/.exec(trimmed);
  if (ym) {
    const year = Number(ym[1]);
    const month = Number(ym[2]);
    if (year >= 1900 && year <= 2100 && month >= 1 && month <= 12) {
      return `${ym[1]}-${ym[2]}-01`;
    }
    return null;
  }
  const ymd = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
  if (!ymd) return null;
  const year = Number(ymd[1]);
  const month = Number(ymd[2]);
  const day = Number(ymd[3]);
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const candidate = `${ymd[1]}-${ymd[2]}-${ymd[3]}`;
  const parsed = Date.parse(`${candidate}T12:00:00Z`);
  if (!Number.isFinite(parsed)) return null;
  return candidate;
}

export async function loadActivityDateOverrides(
  userId: string,
): Promise<Record<string, { mode: 'auto' | 'manual' | 'past'; date?: string | null; updatedAt?: number }>> {
  const raw = await getPreference<Record<string, unknown>>(
    userId,
    ACTIVITY_DATE_OVERRIDES_KEY,
    {},
  );
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<
    string,
    { mode: 'auto' | 'manual' | 'past'; date?: string | null; updatedAt?: number }
  > = {};
  for (const [key, value] of Object.entries(raw)) {
    if (!key || key.length > 240 || !value || typeof value !== 'object' || Array.isArray(value)) {
      continue;
    }
    const obj = value as { mode?: unknown; date?: unknown; updatedAt?: unknown };
    if (obj.mode === 'past') {
      out[key] = {
        mode: 'past',
        updatedAt:
          typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt)
            ? obj.updatedAt
            : undefined,
      };
    } else if (obj.mode === 'manual') {
      const date = normalizeOverrideDate(typeof obj.date === 'string' ? obj.date : null);
      if (!date) continue;
      out[key] = {
        mode: 'manual',
        date,
        updatedAt:
          typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt)
            ? obj.updatedAt
            : undefined,
      };
    }
  }
  return out;
}

export async function saveActivityDateOverrides(
  userId: string,
  overrides: Record<
    string,
    { mode: 'auto' | 'manual' | 'past'; date?: string | null; updatedAt?: number }
  >,
): Promise<
  Record<string, { mode: 'auto' | 'manual' | 'past'; date?: string | null; updatedAt?: number }>
> {
  const clean: Record<
    string,
    { mode: 'auto' | 'manual' | 'past'; date?: string | null; updatedAt?: number }
  > = {};
  for (const [key, value] of Object.entries(overrides || {})) {
    if (!key || key.length > 240 || !value) continue;
    if (value.mode === 'past') {
      clean[key] = {
        mode: 'past',
        updatedAt:
          typeof value.updatedAt === 'number' && Number.isFinite(value.updatedAt)
            ? value.updatedAt
            : Date.now(),
      };
    } else if (value.mode === 'manual') {
      const date = normalizeOverrideDate(value.date);
      if (!date) continue;
      clean[key] = {
        mode: 'manual',
        date,
        updatedAt:
          typeof value.updatedAt === 'number' && Number.isFinite(value.updatedAt)
            ? value.updatedAt
            : Date.now(),
      };
    }
  }
  await setPreference(userId, ACTIVITY_DATE_OVERRIDES_KEY, clean);
  return clean;
}

export async function fetchChapterReferencesFromEdge(): Promise<{
  references: Record<string, ChapterReference>;
  checked: number;
  pending: number;
}> {
  const db = getSupabase();
  const cfg = getAtlasConfig();
  const {
    data: { session },
  } = await db.auth.getSession();
  if (!session?.access_token) {
    throw new Error('Sessão expirada.');
  }

  const res = await fetch(`${cfg.supabaseUrl}/functions/v1/atlas-chapters`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${session.access_token}`,
      apikey: cfg.supabaseAnonKey,
      'Content-Type': 'application/json',
    },
    body: '{}',
  });

  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (/permission denied.*chapter_references/i.test(payload.error || '')) {
      throw new Error(
        'O Supabase ainda não permite consultar o catálogo de capítulos publicados.',
      );
    }
    throw new Error(payload.error || 'Falha ao consultar referências de capítulos.');
  }

  const out: Record<string, ChapterReference> = {};
  for (const [id, r] of Object.entries(
    (payload.references || {}) as Record<string, Record<string, unknown>>,
  )) {
    const orig = Number(r.original_chapters) || null;
    const translated = Number(r.translated_chapters) || null;
    out[id] = {
      chapter: orig,
      original_chapters: orig,
      translated_chapters: translated,
      original_source: (r.original_source as string | null) ?? null,
      translation_source: (r.translation_source as string | null) ?? null,
      translation_url: (r.translation_url as string | null) ?? null,
      publication_status: (r.publication_status as string | null) ?? null,
      mangabaka_id: Number(r.mangabaka_id) || null,
      source: orig ? String(r.original_source || 'Fonte original') : 'Publicação original não confirmada',
      confidence: orig ? 'Referência da publicação original' : 'Publicação original não confirmada',
      checkedAt: (r.checked_at as string | null) ?? null,
      errors: r.error_message ? [String(r.error_message)] : [],
    };
  }

  return {
    references: out,
    checked: Number(payload.updated) || 0,
    pending: Number(payload.pending) || 0,
  };
}

export async function syncAniListActivitiesCloudFirst(
  username: string,
  options: { force?: boolean; maxPages?: number } = {},
): Promise<
  | {
      supported: true;
      activities: ActivityItem[];
      partial: boolean;
      fetchedAt: number;
      oldestCreatedAt: number | null;
      windowRepairV2: boolean;
    }
  | { supported: false; error?: string }
> {
  const res = await invokeAtlasSyncEdge<{
    activities?: ActivityItem[];
    partial?: boolean;
    fetchedAt?: number;
    oldestCreatedAt?: number | null;
    windowRepairV2?: boolean;
  }>('sync_activities', {
    username,
    force: options.force === true,
    maxPages: options.maxPages ?? 34,
  });
  if (!res.supported || !Array.isArray(res.data?.activities)) {
    return { supported: false, error: res.supported ? undefined : res.error };
  }
  return {
    supported: true,
    activities: res.data.activities,
    partial: Boolean(res.data.partial),
    fetchedAt: Number(res.data.fetchedAt) || Date.now(),
    oldestCreatedAt: res.data.oldestCreatedAt ?? null,
    windowRepairV2: Boolean(res.data.windowRepairV2),
  };
}

export async function fetchMediaDossierCloudFirst(
  mediaId: number,
  mediaType: MediaType,
): Promise<AniListMedia | null> {
  const edgeRes = await invokeAtlasSyncEdge<{ media?: AniListMedia | null }>('media_dossier', {
    mediaId,
    mediaType,
  });
  if (edgeRes.supported && edgeRes.data?.media) {
    return edgeRes.data.media;
  }
  return fetchMediaDossierDetails(mediaId, mediaType);
}

export async function fetchFranchiseRelationsCloudFirst(mediaIds: number[]): Promise<AniListMedia[]> {
  const cleanIds = [...new Set(mediaIds)]
    .filter((id) => Number.isSafeInteger(id) && id > 0)
    .slice(0, 12);
  if (!cleanIds.length) return [];
  const edgeRes = await invokeAtlasSyncEdge<{ items?: AniListMedia[] }>('franchise_relations', {
    mediaIds: cleanIds,
  });
  if (edgeRes.supported && Array.isArray(edgeRes.data?.items)) {
    return edgeRes.data.items;
  }
  return batchFetchMediaRelations(cleanIds);
}

export async function refreshMissingMangaStaffDetailed(
  userId: string,
  entries: LibraryEntry[],
  onStatus?: (text: string) => void,
  options: { maxItems?: number } = {},
): Promise<{ updated: number; remaining: number; rateLimited?: boolean }> {
  const missing = entries.filter(
    (e) =>
      !(e.media.staff?.edges || []).some((edge) => Boolean(edge.role && edge.node?.name?.full)),
  );
  if (!missing.length) return { updated: 0, remaining: 0 };

  const edgeLimit = Math.min(200, Math.max(25, options.maxItems ?? 175));
  onStatus?.(`Consultando autoria de até ${Math.min(missing.length, edgeLimit)} mangás no servidor…`);
  const edgeRes = await invokeAtlasSyncEdge<{
    updated?: number;
    remaining?: number;
    rateLimited?: boolean;
  }>('backfill_missing_staff', { maxItems: edgeLimit });

  if (edgeRes.supported && edgeRes.data) {
    const updated = Number(edgeRes.data.updated) || 0;
    const remaining = Number(edgeRes.data.remaining) || 0;
    const rateLimited = Boolean(edgeRes.data.rateLimited);
    if (updated > 0 || !rateLimited) {
      return { updated, remaining, rateLimited };
    }
  }

  const limit = options.maxItems ?? 400;
  const batchTarget = missing.slice(0, limit);
  const targetIds = batchTarget.map((e) => e.anilist_id);
  onStatus?.(`Consultando autoria de ${targetIds.length} mangás no AniList…`);
  const fetched = await batchRefreshMangaMetadata(targetIds);

  const updates = batchTarget
    .map((entry) => {
      const freshMedia = fetched.get(entry.anilist_id);
      if (!freshMedia) return null;
      const mergedStaff = freshMedia.staff?.edges?.length
        ? freshMedia.staff
        : entry.media.staff;
      return {
        user_id: userId,
        media_type: 'MANGA' as const,
        anilist_id: entry.anilist_id,
        status: entry.status,
        progress: entry.progress,
        personal_score: entry.score > 0 ? entry.score : null,
        payload: {
          status: entry.status,
          progress: entry.progress,
          progressVolumes: entry.progressVolumes,
          score: entry.score,
          updatedAt: entry.updatedAt,
          notes: entry.notes,
          startedAt: entry.startedAt,
          completedAt: entry.completedAt,
          media: { ...entry.media, ...freshMedia, staff: mergedStaff },
        },
        updated_at: new Date().toISOString(),
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  if (updates.length) {
    await upsertBatched('library_entries', updates, 'user_id,media_type,anilist_id', (done, total) => {
      onStatus?.(`Atualizando autoria e metadados: ${done}/${total}`);
    });
  }
  return {
    updated: updates.length,
    remaining: Math.max(0, missing.length - updates.length),
  };
}

export async function refreshMissingMangaStaffInCloud(
  userId: string,
  entries: LibraryEntry[],
  onStatus?: (text: string) => void,
  options: { maxItems?: number } = {},
): Promise<number> {
  const res = await refreshMissingMangaStaffDetailed(userId, entries, onStatus, options);
  return res.updated;
}

const ADMIN_OWNER_EMAIL = 'rodrigotomasi.sl@gmail.com';

export const DEFAULT_ADMIN_PERMISSIONS: AtlasUserPermissions = {
  canAccessDiscover: true,
  canImportExternal: true,
  canSyncLists: true,
  canManageInvites: true,
  canAccessAudit: true,
};

export const DEFAULT_MEMBER_PERMISSIONS: AtlasUserPermissions = {
  canAccessDiscover: true,
  canImportExternal: true,
  canSyncLists: true,
  canManageInvites: false,
  canAccessAudit: false,
};

export function normalizeUserPermissions(
  role: AtlasUserRole,
  raw: unknown,
): AtlasUserPermissions {
  if (role === 'admin') return { ...DEFAULT_ADMIN_PERMISSIONS };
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

export async function fetchAtlasAccessProfile(userEmail?: string | null): Promise<{
  role: AtlasUserRole;
  status: AtlasUserStatus;
  permissions: AtlasUserPermissions;
  tablesReady: boolean;
}> {
  const edgeRes = await invokeAtlasSyncEdge<{
    role?: AtlasUserRole;
    status?: AtlasUserStatus;
    permissions?: Partial<AtlasUserPermissions>;
    tablesReady?: boolean;
  }>('profile_status', {});
  if (edgeRes.supported && edgeRes.data?.role) {
    const role: AtlasUserRole = edgeRes.data.role === 'admin' ? 'admin' : 'member';
    const status: AtlasUserStatus = edgeRes.data.status === 'suspended' ? 'suspended' : 'active';
    return {
      role,
      status,
      permissions: normalizeUserPermissions(role, edgeRes.data.permissions),
      tablesReady: Boolean(edgeRes.data.tablesReady),
    };
  }
  const cleanEmail = (userEmail || '').trim().toLowerCase();
  const role: AtlasUserRole = cleanEmail === ADMIN_OWNER_EMAIL ? 'admin' : 'member';
  return {
    role,
    status: 'active',
    permissions: normalizeUserPermissions(role, null),
    tablesReady: false,
  };
}

export async function redeemAtlasInvite(code: string): Promise<{ ok: boolean; role?: AtlasUserRole; error?: string }> {
  const cleanCode = code.trim().toUpperCase();
  if (!cleanCode) return { ok: false, error: 'Código vazio.' };
  const res = await invokeAtlasSyncEdge<{ ok?: boolean; role?: AtlasUserRole; error?: string }>(
    'redeem_invite',
    { code: cleanCode },
  );
  if (!res.supported) {
    return { ok: false, error: res.error || 'Falha ao validar convite.' };
  }
  return { ok: true, role: res.data.role || 'member' };
}

function isMissingRelationError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  const code = String(err.code || '').toUpperCase();
  const msg = String(err.message || '');
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    code === 'PGRST204' ||
    /does not exist|could not find the table|schema cache|migração sql/i.test(msg)
  );
}

function generateLocalInviteCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(10);
  globalThis.crypto.getRandomValues(bytes);
  let out = 'ATLAS-';
  for (let i = 0; i < bytes.length; i++) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  return out;
}

const INVITE_MIGRATION_HINT =
  'Aplique a migração SQL de perfis e convites (20261218000000_atlas_admin_and_invites.sql) no Supabase e execute "Deploy Supabase Backend" no GitHub Actions.';

export async function listAdminInvites(): Promise<{
  tablesReady: boolean;
  invites: AtlasInviteRecord[];
}> {
  const res = await invokeAtlasSyncEdge<{
    tablesReady?: boolean;
    invites?: AtlasInviteRecord[];
  }>('admin_list_invites', {});
  if (res.supported) {
    return {
      tablesReady: Boolean(res.data.tablesReady),
      invites: Array.isArray(res.data.invites) ? res.data.invites : [],
    };
  }

  // Fallback directly to RLS-protected Supabase table (restricted by public.is_atlas_admin())
  const db = getSupabase();
  const { data, error } = await db
    .from('atlas_invites')
    .select('id, code, email, note, role, status, created_at, expires_at, accepted_at, accepted_by')
    .order('created_at', { ascending: false })
    .limit(100);

  if (isMissingRelationError(error)) {
    return { tablesReady: false, invites: [] };
  }
  if (error) {
    if (res.error && /sync failed|unknown action/i.test(res.error)) {
      throw new Error(INVITE_MIGRATION_HINT);
    }
    throw new Error(error.message || res.error || 'Não foi possível listar convites.');
  }

  const rawInvites = Array.isArray(data) ? (data as AtlasInviteRecord[]) : [];
  const accepterIds = [
    ...new Set(rawInvites.map((inv) => inv.accepted_by || '').filter(Boolean)),
  ];
  if (accepterIds.length > 0) {
    const { data: profiles } = await db
      .from('atlas_profiles')
      .select('user_id, email')
      .in('user_id', accepterIds);
    const emailById = new Map<string, string>();
    for (const p of (profiles || []) as Array<{ user_id: string; email?: string }>) {
      if (p.user_id && p.email) emailById.set(p.user_id, p.email);
    }
    return {
      tablesReady: true,
      invites: rawInvites.map((inv) => ({
        ...inv,
        accepted_by_email: inv.accepted_by ? emailById.get(inv.accepted_by) || null : null,
      })),
    };
  }

  return {
    tablesReady: true,
    invites: rawInvites,
  };
}

const USERS_MIGRATION_HINT =
  'Aplique a migração SQL de permissões de usuários (20261219120000_admin_user_permissions.sql) no Supabase e execute o deploy de atlas-sync.';

const ADMIN_USERS_CACHE_TTL_MS = 15 * 60_000;
let adminUsersCache: {
  fetchedAt: number;
  data: { tablesReady: boolean; migrationReady: boolean; users: AtlasUserRecord[] };
} | null = null;
let adminUsersInFlight: Promise<{
  tablesReady: boolean;
  migrationReady: boolean;
  users: AtlasUserRecord[];
}> | null = null;

export function invalidateAdminUsersCache(): void {
  adminUsersCache = null;
}

export async function listAdminUsers(options?: { force?: boolean }): Promise<{
  tablesReady: boolean;
  migrationReady: boolean;
  users: AtlasUserRecord[];
}> {
  if (
    !options?.force &&
    adminUsersCache &&
    Date.now() - adminUsersCache.fetchedAt < ADMIN_USERS_CACHE_TTL_MS
  ) {
    return adminUsersCache.data;
  }
  if (!options?.force && adminUsersInFlight) {
    return adminUsersInFlight;
  }

  const run = (async () => {
    const res = await invokeAtlasSyncEdge<{
      tablesReady?: boolean;
      migrationReady?: boolean;
      users?: AtlasUserRecord[];
    }>('admin_list_users', { ...(options?.force ? { force: true } : {}) });

    if (res.supported) {
      const payload = {
        tablesReady: Boolean(res.data.tablesReady),
        migrationReady: res.data.migrationReady !== false,
        users: Array.isArray(res.data.users) ? res.data.users : [],
      };
      adminUsersCache = { fetchedAt: Date.now(), data: payload };
      return payload;
    }

  if (res.status === 403) {
    throw new Error(res.error || 'Acesso restrito ao administrador.');
  }

  const db = getSupabase();
  let migrationReady = true;
  let rawRows: Array<Record<string, unknown>> = [];

  const fullRes = await db
    .from('atlas_profiles')
    .select('user_id, email, display_name, role, status, permissions, created_at, updated_at')
    .order('created_at', { ascending: true })
    .limit(300);

  if (
    fullRes.error &&
    (/column .* (display_name|status|permissions)/i.test(String(fullRes.error.message || '')) ||
      fullRes.error.code === '42703')
  ) {
    migrationReady = false;
    const legacyRes = await db
      .from('atlas_profiles')
      .select('user_id, email, role, created_at, updated_at')
      .order('created_at', { ascending: true })
      .limit(300);
    if (isMissingRelationError(legacyRes.error)) {
      return { tablesReady: false, migrationReady: false, users: [] };
    }
    if (legacyRes.error) {
      throw new Error(legacyRes.error.message || res.error || USERS_MIGRATION_HINT);
    }
    rawRows = (legacyRes.data || []) as Array<Record<string, unknown>>;
  } else if (isMissingRelationError(fullRes.error)) {
    return { tablesReady: false, migrationReady: false, users: [] };
  } else if (fullRes.error) {
    throw new Error(fullRes.error.message || res.error || 'Não foi possível listar usuários.');
  } else {
    rawRows = (fullRes.data || []) as Array<Record<string, unknown>>;
  }

  const users: AtlasUserRecord[] = rawRows
    .map((r) => {
      const email = String(r.email || '').trim().toLowerCase();
      const isOwner = email === ADMIN_OWNER_EMAIL;
      const role: AtlasUserRole = isOwner || r.role === 'admin' ? 'admin' : 'member';
      const status: AtlasUserStatus =
        isOwner ? 'active' : r.status === 'suspended' ? 'suspended' : 'active';
      return {
        user_id: String(r.user_id || ''),
        email,
        display_name: typeof r.display_name === 'string' ? r.display_name : null,
        role,
        status,
        permissions: normalizeUserPermissions(role, r.permissions),
        isOwner,
        created_at: (r.created_at as string | null) ?? null,
        updated_at: (r.updated_at as string | null) ?? null,
        last_sign_in_at: null,
      };
    })
    .sort((a, b) => {
      if (a.isOwner !== b.isOwner) return a.isOwner ? -1 : 1;
      if (a.role !== b.role) return a.role === 'admin' ? -1 : 1;
      return a.email.localeCompare(b.email);
    });

  const payload = { tablesReady: true, migrationReady, users };
  adminUsersCache = { fetchedAt: Date.now(), data: payload };
  return payload;
  })();

  adminUsersInFlight = run;
  try {
    return await run;
  } finally {
    if (adminUsersInFlight === run) adminUsersInFlight = null;
  }
}

export async function updateAdminUser(payload: {
  userId: string;
  role: AtlasUserRole;
  status: AtlasUserStatus;
  permissions: AtlasUserPermissions;
}): Promise<AtlasUserRecord> {
  const res = await invokeAtlasSyncEdge<{ user?: AtlasUserRecord }>('admin_update_user', {
    userId: payload.userId,
    role: payload.role,
    status: payload.status,
    permissions: payload.permissions,
  });

  if (res.supported && res.data.user) {
    invalidateAdminUsersCache();
    return res.data.user;
  }

  throw new Error((!res.supported ? res.error : undefined) || USERS_MIGRATION_HINT);
}

export function sanitizeAniListUsername(raw: unknown): string | null {
  const candidate =
    typeof raw === 'string'
      ? raw.trim()
      : raw && typeof raw === 'object' && typeof (raw as { name?: unknown }).name === 'string'
        ? String((raw as { name: string }).name).trim()
        : '';
  return /^[\w-]{2,50}$/.test(candidate) ? candidate : null;
}

export function buildSafeAniListProfileUrl(raw: unknown): string | null {
  const clean = sanitizeAniListUsername(raw);
  return clean ? `https://anilist.co/user/${encodeURIComponent(clean)}` : null;
}

export async function fetchAdminUserLibrary(userId: string): Promise<AtlasAdminUserLibraryResponse> {
  const targetId = String(userId || '').trim();
  if (!/^[0-9a-f-]{36}$/i.test(targetId)) {
    throw new Error('Identificador de usuário inválido.');
  }

  const res = await invokeAtlasSyncEdge<{
    ok?: boolean;
    error?: string;
    user?: AtlasAdminUserLibraryResponse['user'];
    summary?: AtlasAdminUserLibraryResponse['summary'];
    libraryEntries?: RawDbLibraryRow[];
    watchEvents?: RawDbWatchRow[];
    truncated?: { library?: boolean; watchEvents?: boolean };
    lastSync?: { manga?: string | null; anime?: string | null };
    tmdbCoverCache?: Record<string, TmdbCoverCacheItem>;
    animeMetadata?: Record<string, AnimeSeriesMetadata>;
  }>('admin_get_user_library', { userId: targetId });

  if (!res.supported) {
    if (res.status === 403) {
      throw new Error(res.error || 'Acesso restrito ao administrador.');
    }
    throw new Error(
      res.error ||
        'Para visualizar a biblioteca de outros usuários, faça o deploy da função atlas-sync atualizada no Supabase.',
    );
  }

  if (!res.data.user || !res.data.summary) {
    throw new Error(res.data.error || 'Resposta incompleta ao carregar a biblioteca do usuário.');
  }

  const mangas: LibraryEntry[] = [];
  const animes: LibraryEntry[] = [];
  for (const r of res.data.libraryEntries || []) {
    const p = (r.payload || {}) as Partial<RawAniListListEntry>;
    const entry: LibraryEntry = {
      media_type: r.media_type === 'ANIME' ? 'ANIME' : 'MANGA',
      anilist_id: Number(r.anilist_id),
      status: r.status ?? p.status ?? null,
      progress: Number(r.progress ?? p.progress ?? 0) || 0,
      progressVolumes: p.progressVolumes ?? 0,
      score: Number(r.personal_score ?? p.score ?? 0) || 0,
      updatedAt: p.updatedAt ?? null,
      notes: p.notes ?? null,
      startedAt: p.startedAt ?? null,
      completedAt: p.completedAt ?? null,
      media: p.media || { id: Number(r.anilist_id) },
    };
    if (entry.media_type === 'ANIME') animes.push(entry);
    else mangas.push(entry);
  }

  const watchEvents: WatchEvent[] = (res.data.watchEvents || [])
    .map((w) => {
      const p = (w.payload || {}) as Record<string, unknown>;
      return normalizeWatchRecord({
        ...p,
        id: p.id || w.source_event_id,
        series_id: p.series_id || w.crunchyroll_series_id,
        date: p.date || w.watched_at,
        completed: p.completed ?? w.completed,
        playhead: p.playhead ?? w.playhead_seconds,
        duration_ms: p.duration_ms ?? w.duration_ms,
        provider: p.provider || w.source,
      });
    })
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));

  return {
    user: {
      ...res.data.user,
      anilistUsername: sanitizeAniListUsername(res.data.user.anilistUsername),
    },
    summary: {
      ...res.data.summary,
      anilistUsername: sanitizeAniListUsername(res.data.summary.anilistUsername),
    },
    mangas,
    animes,
    watchEvents,
    truncated: {
      library: Boolean(res.data.truncated?.library),
      watchEvents: Boolean(res.data.truncated?.watchEvents),
    },
    lastSync: {
      manga: res.data.lastSync?.manga ?? null,
      anime: res.data.lastSync?.anime ?? null,
    },
    tmdbCoverCache:
      res.data.tmdbCoverCache && typeof res.data.tmdbCoverCache === 'object'
        ? res.data.tmdbCoverCache
        : {},
    animeMetadata:
      res.data.animeMetadata && typeof res.data.animeMetadata === 'object'
        ? res.data.animeMetadata
        : {},
  };
}

export async function saveAdminUserTmdbCache(
  userId: string,
  patch: Record<string, TmdbCoverCacheItem>,
): Promise<{ ok: boolean; saved?: number; unsupported?: boolean; error?: string }> {
  const targetId = String(userId || '').trim();
  if (!/^[0-9a-f-]{36}$/i.test(targetId)) {
    return { ok: false, error: 'Identificador de usuário inválido.' };
  }
  if (!Object.keys(patch).length) return { ok: true, saved: 0 };

  const res = await invokeAtlasSyncEdge<{ ok?: boolean; saved?: number; error?: string }>(
    'admin_save_user_tmdb_cache',
    { userId: targetId, patch },
  );
  if (!res.supported) {
    return {
      ok: false,
      unsupported: true,
      error:
        res.error ||
        'Ação admin_save_user_tmdb_cache indisponível — faça o deploy da função atlas-sync atualizada no Supabase.',
    };
  }
  return { ok: true, saved: res.data.saved ?? Object.keys(patch).length };
}

export async function createAdminInvite(input: {
  email?: string;
  note?: string;
  expiresDays?: number;
}): Promise<AtlasInviteRecord> {
  const email = input.email?.trim().toLowerCase() || '';
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('E-mail de convidado inválido.');
  }
  const note = input.note?.trim().slice(0, 160) || '';
  const expiresDays = Math.min(30, Math.max(1, Math.round(Number(input.expiresDays) || 7)));

  const res = await invokeAtlasSyncEdge<{ invite?: AtlasInviteRecord }>('admin_create_invite', {
    email,
    note,
    expiresDays,
  });
  if (res.supported && res.data.invite) {
    return res.data.invite;
  }

  const edgeStatus = !res.supported ? res.status : undefined;
  const edgeError = !res.supported ? res.error : undefined;

  // Do not silently bypass explicit admin/validation rejections (403/400) unless it is an outdated Edge Function error
  if (edgeStatus === 403 || (edgeStatus === 400 && edgeError && !/unknown action/i.test(edgeError))) {
    throw new Error(edgeError || 'Não foi possível gerar o convite.');
  }

  // Fallback directly to RLS-protected Supabase insert (enforced by public.is_atlas_admin())
  const db = getSupabase();
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user) {
    throw new Error('Sessão expirada. Faça login novamente.');
  }
  const expiresAt = new Date(Date.now() + expiresDays * 86400000).toISOString();
  const { data: created, error } = await db
    .from('atlas_invites')
    .insert({
      code: generateLocalInviteCode(),
      email: email || null,
      note: note || null,
      role: 'member',
      status: 'pending',
      created_by: user.id,
      expires_at: expiresAt,
    })
    .select('id, code, email, note, role, status, created_at, expires_at, accepted_at')
    .single();

  if (isMissingRelationError(error)) {
    throw new Error(INVITE_MIGRATION_HINT);
  }
  if (error || !created) {
    if (edgeError && /sync failed|unknown action/i.test(edgeError)) {
      throw new Error(INVITE_MIGRATION_HINT);
    }
    throw new Error(error?.message || edgeError || 'Falha ao gerar convite.');
  }
  return created as AtlasInviteRecord;
}

export async function revokeAdminInvite(inviteId: string): Promise<void> {
  const res = await invokeAtlasSyncEdge('admin_revoke_invite', { inviteId });
  if (res.supported) return;

  if (res.status === 403 || (res.status === 400 && res.error && !/unknown action/i.test(res.error))) {
    throw new Error(res.error || 'Falha ao revogar convite.');
  }

  const db = getSupabase();
  const { error } = await db
    .from('atlas_invites')
    .update({ status: 'revoked' })
    .eq('id', inviteId);
  if (isMissingRelationError(error)) {
    throw new Error(INVITE_MIGRATION_HINT);
  }
  if (error) {
    throw new Error(error.message || res.error || 'Falha ao revogar convite.');
  }
}

export async function updateLibraryEntryMediaStaffInCloud(
  userId: string,
  entry: LibraryEntry,
  staff: NonNullable<AniListMedia['staff']>,
): Promise<void> {
  if (!staff.edges?.length) return;
  await upsertBatched(
    'library_entries',
    [
      {
        user_id: userId,
        media_type: entry.media_type,
        anilist_id: entry.anilist_id,
        status: entry.status,
        progress: entry.progress,
        personal_score: entry.score > 0 ? entry.score : null,
        payload: {
          status: entry.status,
          progress: entry.progress,
          progressVolumes: entry.progressVolumes,
          score: entry.score,
          updatedAt: entry.updatedAt,
          notes: entry.notes,
          startedAt: entry.startedAt,
          completedAt: entry.completedAt,
          media: { ...entry.media, staff },
        },
        updated_at: new Date().toISOString(),
      },
    ],
    'user_id,media_type,anilist_id',
  );
}

export async function resolveBannerPreference(
  value: BannerPreference | null | undefined,
): Promise<BannerPreference> {
  if (value?.mode === 'upload' && value.path) {
    const db = getSupabase();
    const { data, error } = await db.storage
      .from('atlas-banners')
      .createSignedUrl(value.path, 3600);
    return { ...value, url: error ? '' : data?.signedUrl || '' };
  }
  return value || { mode: 'automatic' };
}

export async function readBanner(
  userId: string,
  scope: BannerScope,
): Promise<BannerPreference> {
  const value = await getPreference<BannerPreference>(userId, `${scope}_banner`, {
    mode: 'automatic',
  });
  return resolveBannerPreference(value);
}

export async function saveBanner(
  userId: string,
  scope: BannerScope,
  value: BannerPreference,
): Promise<BannerPreference> {
  await setPreference(userId, `${scope}_banner`, value);
  return readBanner(userId, scope);
}

export async function uploadBannerFile(
  userId: string,
  scope: BannerScope,
  file: File,
): Promise<BannerPreference> {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    throw new Error('Use JPG, PNG ou WebP.');
  }
  if (file.size > 5 * 1024 * 1024) {
    throw new Error('A imagem deve ter no máximo 5 MB.');
  }
  const db = getSupabase();
  const ext = file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg';
  const path = `${userId}/${scope}-banner.${ext}`;
  const { error } = await db.storage.from('atlas-banners').upload(path, file, {
    upsert: true,
    contentType: file.type,
    cacheControl: '3600',
  });
  if (error) throw error;
  return saveBanner(userId, scope, { mode: 'upload', path });
}

export async function exportFullAccountBackup(userId: string): Promise<Record<string, unknown>> {
  const [lib, watch, ratings, prefs] = await Promise.all([
    fetchAllRows('library_entries', userId),
    fetchAllRows('watch_events', userId, 'watched_at', 'source_event_id'),
    fetchAllRows('critical_ratings', userId),
    fetchAllRows('user_preferences', userId),
  ]);
  return {
    version: 2,
    exportedAt: new Date().toISOString(),
    library_entries: lib,
    watch_events: watch,
    critical_ratings: ratings,
    user_preferences: prefs.filter(
      (row) =>
        String((row as { preference_key?: string }).preference_key || '') !==
        '__atlas_community_reviews_v1__',
    ),
  };
}

export async function restoreAccountBackup(
  userId: string,
  preview: BackupPreview,
  onStatus?: (text: string) => void,
): Promise<{
  library: number;
  watch: number;
  ratings: number;
  preferences: number;
}> {
  if (!preview.valid) {
    throw new Error('O backup não passou na validação estrutural.');
  }
  const { libraryRows, watchRows, ratingRows, prefRows } = extractRestoreBatches(userId, preview);

  if (libraryRows.length) {
    await upsertBatched('library_entries', libraryRows, 'user_id,media_type,anilist_id', (d, t) =>
      onStatus?.(`Restaurando biblioteca: ${d}/${t}`),
    );
  }
  if (watchRows.length) {
    await upsertBatched('watch_events', watchRows, 'user_id,source,source_event_id', (d, t) =>
      onStatus?.(`Restaurando reproduções: ${d}/${t}`),
    );
  }
  if (ratingRows.length) {
    await upsertBatched('critical_ratings', ratingRows, 'user_id,media_type,anilist_id', (d, t) =>
      onStatus?.(`Restaurando avaliações críticas: ${d}/${t}`),
    );
  }
  if (prefRows.length) {
    await upsertBatched('user_preferences', prefRows, 'user_id,preference_key', (d, t) =>
      onStatus?.(`Restaurando preferências: ${d}/${t}`),
    );
  }

  return {
    library: libraryRows.length,
    watch: watchRows.length,
    ratings: ratingRows.length,
    preferences: prefRows.length,
  };
}

async function callAtlasEdge<T = Record<string, unknown>>(
  action: Parameters<typeof invokeAtlasSyncEdge>[0],
  payload: Record<string, unknown> = {},
): Promise<T> {
  const res = await invokeAtlasSyncEdge<T>(action, payload);
  if (!res.supported) {
    throw new Error(
      res.error ||
        'Serviço do servidor indisponível no momento. Verifique se a função atlas-sync foi publicada.',
    );
  }
  return res.data;
}

export async function getShareProfileSettings(): Promise<AtlasShareProfileSettings> {
  const res = await callAtlasEdge<{ settings?: AtlasShareProfileSettings }>(
    'get_share_settings',
    {},
  );
  return (
    res.settings || {
      enabled: false,
      slug: '',
      sections: ['perfil', 'mangas', 'animes', 'series', 'filmes', 'criticas', 'ranking'],
      updatedAt: null,
    }
  );
}

export async function saveShareProfileSettings(params: {
  enabled: boolean;
  slug: string;
  sections: ShareableSection[];
}): Promise<AtlasShareProfileSettings> {
  const res = await callAtlasEdge<{ settings: AtlasShareProfileSettings }>(
    'save_share_settings',
    params,
  );
  return res.settings;
}

export async function fetchPublicSharedProfile(slug: string): Promise<AtlasSharedProfilePayload> {
  const cfg = getAtlasConfig();
  const res = await fetch(`${cfg.supabaseUrl}/functions/v1/atlas-sync`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: cfg.supabaseAnonKey,
    },
    body: JSON.stringify({ action: 'get_shared_profile', slug }),
  });
  const data = (await res.json().catch(() => ({}))) as AtlasSharedProfilePayload & {
    error?: string;
    code?: string;
  };
  if (!res.ok) {
    if (data.error === 'Unknown action') {
      throw new Error(
        'A função de compartilhamento ainda não foi atualizada no servidor Supabase (redeploy de atlas-sync necessário).',
      );
    }
    throw new Error(
      data.error ||
        'Perfil compartilhado não encontrado ou privado. Peça ao proprietário para ativar e salvar o link público.',
    );
  }
  return data;
}

const REVIEWS_CACHE_TTL_MS = 60_000;
const reviewsCacheMap = new Map<string, { fetchedAt: number; reviews: AtlasReview[] }>();
const reviewsInFlightMap = new Map<string, Promise<AtlasReview[]>>();
let communityMembersCache: { fetchedAt: number; members: AtlasCommunityMember[] } | null = null;
let communityMembersInFlight: Promise<AtlasCommunityMember[]> | null = null;

export function invalidateReviewsCache(): void {
  reviewsCacheMap.clear();
}

export async function listCommunityMembers(options?: {
  force?: boolean;
}): Promise<AtlasCommunityMember[]> {
  if (
    !options?.force &&
    communityMembersCache &&
    Date.now() - communityMembersCache.fetchedAt < REVIEWS_CACHE_TTL_MS
  ) {
    return communityMembersCache.members;
  }
  if (!options?.force && communityMembersInFlight) {
    return communityMembersInFlight;
  }
  const promise = callAtlasEdge<{ members?: AtlasCommunityMember[] }>(
    'list_community_members',
    {},
  )
    .then((res) => {
      const members = Array.isArray(res.members) ? res.members : [];
      communityMembersCache = { fetchedAt: Date.now(), members };
      return members;
    })
    .finally(() => {
      if (communityMembersInFlight === promise) communityMembersInFlight = null;
    });
  communityMembersInFlight = promise;
  return promise;
}

export async function listReviewsCloud(params?: {
  mediaKey?: string;
  category?: ReviewCategory | 'all';
  authorUserId?: string;
  force?: boolean;
}): Promise<AtlasReview[]> {
  const { force, ...queryParams } = params || {};
  const cacheKey = `${queryParams.mediaKey || ''}::${queryParams.category || 'all'}::${queryParams.authorUserId || ''}`;
  const cached = reviewsCacheMap.get(cacheKey);
  if (!force && cached && Date.now() - cached.fetchedAt < REVIEWS_CACHE_TTL_MS) {
    return cached.reviews;
  }
  if (!force) {
    const existing = reviewsInFlightMap.get(cacheKey);
    if (existing) return existing;
  }
  const promise = callAtlasEdge<{ reviews?: AtlasReview[] }>(
    'list_reviews',
    queryParams as Record<string, unknown>,
  )
    .then((res) => {
      const reviews = Array.isArray(res.reviews) ? res.reviews : [];
      reviewsCacheMap.set(cacheKey, { fetchedAt: Date.now(), reviews });
      return reviews;
    })
    .finally(() => {
      if (reviewsInFlightMap.get(cacheKey) === promise) reviewsInFlightMap.delete(cacheKey);
    });
  reviewsInFlightMap.set(cacheKey, promise);
  return promise;
}

export async function upsertReviewCloud(params: {
  mediaKey: string;
  category: ReviewCategory;
  mediaTitle: string;
  mediaCoverUrl?: string | null;
  mediaYear?: number | null;
  score: number;
  title: string;
  body: string;
  ratingOnly: boolean;
  containsSpoilers: boolean;
  source?: 'atlas' | 'letterboxd';
  sourceUrl?: string | null;
}): Promise<AtlasReview> {
  const res = await callAtlasEdge<{ review: AtlasReview }>(
    'upsert_review',
    params as unknown as Record<string, unknown>,
  );
  invalidateReviewsCache();
  return res.review;
}

export async function batchImportReviewsCloud(
  reviews: Array<{
    mediaKey: string;
    category: ReviewCategory;
    mediaTitle: string;
    mediaCoverUrl?: string | null;
    mediaYear?: number | null;
    score: number;
    title: string;
    body: string;
    ratingOnly: boolean;
    containsSpoilers: boolean;
    source: 'letterboxd';
    sourceUrl?: string | null;
    createdAt?: string | null;
  }>,
): Promise<number> {
  let totalImported = 0;
  for (let i = 0; i < reviews.length; i += 250) {
    const chunk = reviews.slice(i, i + 250);
    const res = await callAtlasEdge<{ imported?: number }>('batch_import_reviews', {
      reviews: chunk,
    });
    totalImported += Number(res.imported || 0);
  }
  invalidateReviewsCache();
  return totalImported;
}

export async function backfillReviewCoversCloud(
  updates: Array<{ reviewId: string; mediaCoverUrl: string }>,
): Promise<number> {
  const clean = updates.filter((u) => u.reviewId && u.mediaCoverUrl);
  if (!clean.length) return 0;
  let totalUpdated = 0;
  for (let i = 0; i < clean.length; i += 100) {
    const chunk = clean.slice(i, i + 100);
    const res = await callAtlasEdge<{ updated?: number }>('backfill_review_covers', {
      updates: chunk,
    });
    totalUpdated += Number(res.updated || 0);
  }
  if (totalUpdated > 0) {
    invalidateReviewsCache();
  }
  return totalUpdated;
}

export async function deleteReviewCloud(reviewId: string): Promise<void> {
  await callAtlasEdge('delete_review', { reviewId });
  invalidateReviewsCache();
}

export async function toggleReviewReactionCloud(
  reviewId: string,
  reaction: 'like' | 'dislike',
): Promise<AtlasReview> {
  const res = await callAtlasEdge<{ review: AtlasReview }>('toggle_review_reaction', {
    reviewId,
    reaction,
  });
  invalidateReviewsCache();
  return res.review;
}

export async function addReviewCommentCloud(
  reviewId: string,
  body: string,
  containsSpoilers: boolean,
): Promise<AtlasReview> {
  const res = await callAtlasEdge<{ review: AtlasReview }>('add_review_comment', {
    reviewId,
    body,
    containsSpoilers,
  });
  invalidateReviewsCache();
  return res.review;
}

export async function deleteReviewCommentCloud(
  reviewId: string,
  commentId: string,
): Promise<AtlasReview> {
  const res = await callAtlasEdge<{ review: AtlasReview }>('delete_review_comment', {
    reviewId,
    commentId,
  });
  invalidateReviewsCache();
  return res.review;
}

export async function loadComicsLibrary(userId: string): Promise<ComicEntry[]> {
  const rows = await getPreference<ComicEntry[]>(userId, 'comics_library', []);
  return Array.isArray(rows) ? rows : [];
}

export async function saveComicsLibrary(userId: string, comics: ComicEntry[]): Promise<void> {
  await setPreference(userId, 'comics_library', comics);
}

export async function checkComicsApiStatusCloud(): Promise<{
  configured: boolean;
  provider: 'comicvine' | 'metron' | null;
  runtime?: 'supabase' | 'dev-preview' | null;
}> {
  try {
    const res = await callAtlasEdge<{
      configured?: boolean;
      provider?: 'comicvine' | 'metron' | null;
    }>('comics_status', {});
    if (res.configured) {
      return { configured: true, provider: res.provider ?? null, runtime: 'supabase' };
    }
  } catch {
    // Fallback to local dev preview proxy below
  }
  try {
    const localRes = await fetch('/api/comics/status');
    if (localRes.ok) {
      const data = (await localRes.json().catch(() => ({}))) as {
        configured?: boolean;
        provider?: 'comicvine' | 'metron' | null;
      };
      if (data.configured) {
        return { configured: true, provider: data.provider ?? 'comicvine', runtime: 'dev-preview' };
      }
    }
  } catch {
    // Static host without /api/comics proxy
  }
  return { configured: false, provider: null, runtime: null };
}

export async function searchComicsCatalogCloud(query: string): Promise<{
  configured: boolean;
  results: Array<{
    externalId: string;
    source: 'comicvine' | 'metron';
    title: string;
    publisher: string;
    year: number | null;
    totalIssues: number | null;
    coverUrl: string | null;
    description: string | null;
    siteUrl?: string | null;
  }>;
  runtime: 'supabase' | 'dev-preview' | null;
  error?: string;
}> {
  const q = query.trim();
  if (q.length < 2) {
    return { configured: true, results: [], runtime: null };
  }
  let edgeError: string | undefined;
  try {
    const edge = await invokeAtlasSyncEdge<{
      ok?: boolean;
      configured?: boolean;
      results?: Array<{
        externalId: string;
        source: 'comicvine' | 'metron';
        title: string;
        publisher: string;
        year: number | null;
        totalIssues: number | null;
        coverUrl: string | null;
        description: string | null;
        siteUrl?: string | null;
      }>;
      error?: string;
    }>('comics_search', { query: q });
    if (edge.supported && edge.data.configured && Array.isArray(edge.data.results)) {
      return {
        configured: true,
        results: edge.data.results,
        runtime: 'supabase',
        error: edge.data.error,
      };
    }
    if (!edge.supported) {
      edgeError = edge.error;
    } else {
      edgeError = edge.data.error;
    }
  } catch (err) {
    edgeError = err instanceof Error ? err.message : undefined;
  }

  // Try Vite dev-preview proxy (/api/comics/search) when available
  try {
    const localRes = await fetch(`/api/comics/search?q=${encodeURIComponent(q)}`);
    const contentType = localRes.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      const localData = (await localRes.json().catch(() => ({}))) as {
        configured?: boolean;
        results?: Array<{
          externalId: string;
          source: 'comicvine' | 'metron';
          title: string;
          publisher: string;
          year: number | null;
          totalIssues: number | null;
          coverUrl: string | null;
          description: string | null;
          siteUrl?: string | null;
        }>;
        error?: string;
      };
      if (localRes.ok && localData.configured) {
        return {
          configured: true,
          results: Array.isArray(localData.results) ? localData.results : [],
          runtime: 'dev-preview',
        };
      }
      if (localData.error) {
        edgeError = localData.error;
      }
    }
  } catch {
    // Ignore on static hosts
  }

  return {
    configured: false,
    results: [],
    runtime: null,
    error:
      edgeError ||
      'A chave COMICVINE_API_KEY precisa ser configurada nos segredos do Supabase (atlas-sync) e a função republicada para funcionar em produção.',
  };
}

export async function fetchComicDetailCloud(externalId: string): Promise<{
  detail: ComicDetailResult | null;
  error?: string;
}> {
  const id = String(externalId || '').trim();
  if (!/^\d{1,12}$/.test(id)) {
    return { detail: null, error: 'Identificador inválido.' };
  }
  try {
    const edge = await invokeAtlasSyncEdge<{
      configured?: boolean;
      detail?: ComicDetailResult;
      error?: string;
    }>('comics_detail', { externalId: id });
    if (edge.supported && edge.data.detail) {
      return { detail: edge.data.detail };
    }
  } catch {
    // fallback to dev-preview proxy
  }
  try {
    const localRes = await fetch(`/api/comics/detail?id=${encodeURIComponent(id)}`);
    const contentType = localRes.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      const localData = (await localRes.json().catch(() => ({}))) as {
        detail?: ComicDetailResult;
        error?: string;
      };
      if (localRes.ok && localData.detail) {
        return { detail: localData.detail };
      }
      return { detail: null, error: localData.error };
    }
  } catch {
    // ignore
  }
  return { detail: null, error: 'Não foi possível carregar os detalhes completos deste volume.' };
}
