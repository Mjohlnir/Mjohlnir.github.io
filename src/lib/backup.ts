import { normalizeCriticalDimensions } from '@/src/lib/mediaHelpers';
import { normalizeWatchRecord } from '@/src/lib/cloud';
import type { BackupPreview, MediaType } from '@/src/types/atlas';

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

export function validateAccountBackup(payload: unknown): BackupPreview {
  const warnings: string[] = [];

  if (!isRecord(payload)) {
    return {
      valid: false,
      version: '?',
      exportedAt: null,
      mangaCount: 0,
      animeCount: 0,
      watchEventCount: 0,
      criticalRatingCount: 0,
      preferenceCount: 0,
      warnings: ['O arquivo JSON precisa ser um objeto de backup válido do Manga Atlas.'],
      raw: {},
    };
  }

  const lib = Array.isArray(payload.library_entries) ? payload.library_entries : [];
  const watch = Array.isArray(payload.watch_events) ? payload.watch_events : [];
  const ratings = Array.isArray(payload.critical_ratings) ? payload.critical_ratings : [];
  const prefs = Array.isArray(payload.user_preferences) ? payload.user_preferences : [];

  if (!lib.length && !watch.length && !ratings.length && !prefs.length) {
    warnings.push('O arquivo não possui nenhuma entrada reconhecida nas seções de biblioteca, reproduções, avaliações ou preferências.');
  }

  let mangaCount = 0;
  let animeCount = 0;
  for (const item of lib) {
    if (!isRecord(item) || !Number.isSafeInteger(Number(item.anilist_id))) continue;
    if (item.media_type === 'ANIME') animeCount++;
    else mangaCount++;
  }

  let validWatch = 0;
  for (const item of watch) {
    if (!isRecord(item)) continue;
    const rec = normalizeWatchRecord(item);
    if (rec.id) validWatch++;
  }
  if (watch.length > validWatch) {
    warnings.push(`${watch.length - validWatch} eventos de reprodução sem identificador serão ignorados.`);
  }

  let validRatings = 0;
  for (const item of ratings) {
    if (!isRecord(item) || !Number.isSafeInteger(Number(item.anilist_id))) continue;
    const dims = normalizeCriticalDimensions(item.dimensions as Record<string, unknown>);
    if (Object.keys(dims).length > 0) validRatings++;
  }

  let validPrefs = 0;
  for (const item of prefs) {
    if (isRecord(item) && typeof item.preference_key === 'string' && item.preference_key.trim()) {
      validPrefs++;
    }
  }

  const hasContent = mangaCount + animeCount + validWatch + validRatings + validPrefs > 0;

  return {
    valid: hasContent,
    version: typeof payload.version === 'number' || typeof payload.version === 'string' ? payload.version : 1,
    exportedAt: typeof payload.exportedAt === 'string' ? payload.exportedAt : null,
    mangaCount,
    animeCount,
    watchEventCount: validWatch,
    criticalRatingCount: validRatings,
    preferenceCount: validPrefs,
    warnings,
    raw: payload,
  };
}

export function extractRestoreBatches(userId: string, preview: BackupPreview) {
  const payload = preview.raw;
  const now = new Date().toISOString();

  const libRaw = Array.isArray(payload.library_entries) ? payload.library_entries : [];
  const libraryRows = libRaw
    .filter((r): r is Record<string, unknown> => isRecord(r) && Number.isSafeInteger(Number(r.anilist_id)) && Number(r.anilist_id) > 0)
    .map((r) => {
      const mediaType: MediaType = r.media_type === 'ANIME' ? 'ANIME' : 'MANGA';
      const score = Number(r.personal_score);
      return {
        user_id: userId,
        media_type: mediaType,
        anilist_id: Number(r.anilist_id),
        status: typeof r.status === 'string' ? r.status : null,
        progress: Math.max(0, Math.round(Number(r.progress) || 0)),
        personal_score: Number.isFinite(score) && score >= 0 && score <= 10 ? score : null,
        payload: isRecord(r.payload) ? r.payload : { media: { id: Number(r.anilist_id) } },
        updated_at: now,
      };
    });

  const watchRaw = Array.isArray(payload.watch_events) ? payload.watch_events : [];
  const watchRows = watchRaw
    .filter(isRecord)
    .map((raw) => {
      const merged = isRecord(raw.payload) ? { ...raw.payload, ...raw } : raw;
      const p = normalizeWatchRecord(merged);
      if (!p.id) return null;
      return {
        user_id: userId,
        source: 'crunchyroll',
        source_event_id: p.id,
        crunchyroll_series_id: p.series_id,
        watched_at:
          p.date && Number.isFinite(Date.parse(p.date)) ? new Date(p.date).toISOString() : null,
        completed: p.completed,
        playhead_seconds: p.playhead,
        duration_ms: p.duration_ms == null ? null : Math.round(p.duration_ms),
        payload: p,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  const ratingsRaw = Array.isArray(payload.critical_ratings) ? payload.critical_ratings : [];
  const ratingRows = ratingsRaw
    .filter((r): r is Record<string, unknown> => isRecord(r) && Number.isSafeInteger(Number(r.anilist_id)) && Number(r.anilist_id) > 0)
    .map((r) => ({
      user_id: userId,
      media_type: r.media_type === 'ANIME' ? 'ANIME' : 'MANGA',
      anilist_id: Number(r.anilist_id),
      dimensions: normalizeCriticalDimensions(r.dimensions as Record<string, unknown>),
      updated_at: now,
    }))
    .filter((r) => Object.keys(r.dimensions).length > 0);

  const prefsRaw = Array.isArray(payload.user_preferences) ? payload.user_preferences : [];
  const prefRows = prefsRaw
    .filter((r): r is Record<string, unknown> => isRecord(r) && typeof r.preference_key === 'string' && r.preference_key.trim().length > 0)
    .map((r) => ({
      user_id: userId,
      preference_key: String(r.preference_key).trim(),
      value: r.value ?? null,
      updated_at: now,
    }));

  return { libraryRows, watchRows, ratingRows, prefRows };
}
