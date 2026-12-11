import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw, Sparkles } from 'lucide-react';
import { MediaImage } from '@/src/components/MediaImage';
import { fetchDiscoverAnime, fetchDiscoverManga } from '@/src/lib/anilist';
import { explainAffinity, resolveCoverUrl, resolveMediaTitle, translateGenre } from '@/src/lib/mediaHelpers';
import { normalizeSearchText } from '@/src/lib/progress';
import type { AniListMedia, LibraryEntry, MediaType } from '@/src/types/atlas';

interface DiscoverViewProps {
  mangaEntries: LibraryEntry[];
  animeEntries: LibraryEntry[];
  aliases: Record<string, string>;
  onOpenDiscoverMedia: (media: AniListMedia, mediaType: MediaType) => void;
}

const DISCOVER_CACHE_KEY = 'atlas-discover-cache-v1';
const DISCOVER_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const DISCOVER_TIMEOUT_MS = 18000;

interface DiscoverCacheBucket {
  signature: string;
  updatedAt: number;
  items: AniListMedia[];
}

type DiscoverCacheStore = Partial<Record<MediaType, DiscoverCacheBucket>>;

export function buildDiscoverSignature(
  mediaType: MediaType,
  entries: LibraryEntry[],
  topGenres: string[],
): string {
  const ordered = entries
    .map((e) => `${e.media.id}:${e.status || ''}:${e.score || 0}:${e.progress || 0}`)
    .sort()
    .join('|');
  let hash = 2166136261;
  for (let i = 0; i < ordered.length; i++) {
    hash ^= ordered.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `${mediaType}:${entries.length}:${topGenres.join(',')}:${(hash >>> 0).toString(36)}`;
}

function readDiscoverStore(): DiscoverCacheStore {
  try {
    const raw = JSON.parse(localStorage.getItem(DISCOVER_CACHE_KEY) || '{}');
    return raw && typeof raw === 'object' ? (raw as DiscoverCacheStore) : {};
  } catch {
    return {};
  }
}

export function readCachedDiscover(
  mediaType: MediaType,
  signature: string,
  nowMs = Date.now(),
): DiscoverCacheBucket | null {
  const store = readDiscoverStore();
  const bucket = store[mediaType];
  if (!bucket || !Array.isArray(bucket.items) || bucket.items.length === 0) return null;
  if (bucket.signature !== signature) return null;
  if (nowMs - Number(bucket.updatedAt || 0) > DISCOVER_CACHE_TTL_MS) return null;
  return bucket;
}

export function writeCachedDiscover(
  mediaType: MediaType,
  signature: string,
  items: AniListMedia[],
  nowMs = Date.now(),
): void {
  try {
    const store = readDiscoverStore();
    store[mediaType] = { signature, updatedAt: nowMs, items };
    localStorage.setItem(DISCOVER_CACHE_KEY, JSON.stringify(store));
  } catch {
    // ignore storage quota errors
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      (value) => {
        window.clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        window.clearTimeout(timer);
        reject(err);
      },
    );
  });
}

export function DiscoverView({
  mangaEntries,
  animeEntries,
  aliases,
  onOpenDiscoverMedia,
}: DiscoverViewProps) {
  const [mediaType, setMediaType] = useState<MediaType>('MANGA');
  const [candidatesByType, setCandidatesByType] = useState<Partial<Record<MediaType, AniListMedia[]>>>({});
  const [cacheMetaByType, setCacheMetaByType] = useState<Partial<Record<MediaType, { updatedAt: number; fromCache: boolean }>>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const requestSeqRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const referenceEntries = mediaType === 'MANGA' ? mangaEntries : animeEntries;

  const topGenres = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const e of referenceEntries) {
      if (e.status === 'DROPPED' || (e.score > 0 && e.score < 6)) continue;
      if (e.score < 7.5 && e.status !== 'COMPLETED') continue;
      for (const g of e.media.genres || []) {
        counts[g] = (counts[g] || 0) + (e.score >= 8.5 ? 2 : 1);
      }
    }
    return Object.entries(counts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([g]) => g);
  }, [referenceEntries]);

  const librarySignature = useMemo(
    () => buildDiscoverSignature(mediaType, referenceEntries, topGenres),
    [mediaType, referenceEntries, topGenres],
  );

  const loadRecommendations = useCallback(
    async (forceRefresh: boolean) => {
      if (!forceRefresh) {
        const cached = readCachedDiscover(mediaType, librarySignature);
        if (cached) {
          setCandidatesByType((prev) => ({ ...prev, [mediaType]: cached.items }));
          setCacheMetaByType((prev) => ({
            ...prev,
            [mediaType]: { updatedAt: cached.updatedAt, fromCache: true },
          }));
          setError('');
          setLoading(false);
          return;
        }
      }

      const seq = ++requestSeqRef.current;
      setLoading(true);
      setError('');

      try {
        const loader =
          mediaType === 'MANGA'
            ? fetchDiscoverManga(topGenres)
            : fetchDiscoverAnime(topGenres);
        const res = await withTimeout(
          loader,
          DISCOVER_TIMEOUT_MS,
          'O AniList demorou para responder. Tente atualizar novamente em instantes.',
        );
        if (!mountedRef.current || requestSeqRef.current !== seq) return;

        const now = Date.now();
        writeCachedDiscover(mediaType, librarySignature, res, now);
        setCandidatesByType((prev) => ({ ...prev, [mediaType]: res }));
        setCacheMetaByType((prev) => ({
          ...prev,
          [mediaType]: { updatedAt: now, fromCache: false },
        }));
      } catch (err) {
        if (!mountedRef.current || requestSeqRef.current !== seq) return;
        setError(
          err instanceof Error
            ? err.message
            : 'Falha ao consultar recomendações no AniList.',
        );
      } finally {
        if (mountedRef.current && requestSeqRef.current === seq) {
          setLoading(false);
        }
      }
    },
    [mediaType, librarySignature, topGenres],
  );

  useEffect(() => {
    void loadRecommendations(false);
  }, [loadRecommendations]);

  const activeCandidates = candidatesByType[mediaType] || [];
  const activeMeta = cacheMetaByType[mediaType];

  const recommendations = useMemo(() => {
    const ownedIds = new Set(referenceEntries.map((e) => Number(e.media.id)));
    const ownedTitles = new Set(
      referenceEntries.map((e) => normalizeSearchText(resolveMediaTitle(e.media, aliases))),
    );

    return activeCandidates
      .filter(
        (m) =>
          !ownedIds.has(Number(m.id)) &&
          !ownedTitles.has(normalizeSearchText(resolveMediaTitle(m, aliases))),
      )
      .map((media) => ({
        media,
        affinity: explainAffinity(media, referenceEntries),
      }))
      .sort((a, b) => b.affinity.score - a.affinity.score);
  }, [activeCandidates, referenceEntries, aliases]);

  return (
    <div className="space-y-6">
      <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-white/[0.07] bg-[#111824] p-5">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#eab56b]">
            <Sparkles className="h-4 w-4" aria-hidden="true" />
            <span>DESCOBERTA POR AFINIDADE</span>
          </div>
          <p className="text-xs text-[#9eb0c7]">
            Sugestões calculadas a partir dos seus gêneros, temas e notas positivas (cache local automático enquanto sua biblioteca não muda).
          </p>
          {topGenres.length > 0 && (
            <p className="text-[11px] text-[#7c8da5]">
              Base de preferência detectada: {topGenres.map(translateGenre).join(' · ')}
              {activeMeta
                ? ` · ${activeMeta.fromCache ? 'cache local sem novas chamadas' : 'atualizado'} (${new Date(activeMeta.updatedAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })})`
                : ''}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadRecommendations(true)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#0b1019] px-3 py-2 text-xs font-semibold text-[#cbd5e1] transition hover:border-[#eab56b]/50 hover:text-white disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            {loading ? 'Consultando…' : 'Atualizar sugestões'}
          </button>

          <div className="inline-flex rounded-xl border border-white/10 bg-[#0b1019] p-1">
            <button
              type="button"
              onClick={() => setMediaType('MANGA')}
              className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                mediaType === 'MANGA' ? 'bg-[#eab56b] text-[#140e06]' : 'text-[#9eb0c7] hover:text-white'
              }`}
            >
              Descobrir Mangás
            </button>
            <button
              type="button"
              onClick={() => setMediaType('ANIME')}
              className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                mediaType === 'ANIME' ? 'bg-[#43c9bf] text-[#081314]' : 'text-[#9eb0c7] hover:text-white'
              }`}
            >
              Descobrir Animes
            </button>
          </div>
        </div>
      </section>

      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-200"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadRecommendations(true)}
            className="rounded-lg bg-rose-500/20 px-3 py-1.5 font-semibold text-white hover:bg-rose-500/30"
          >
            Tentar novamente
          </button>
        </div>
      )}

      {loading && recommendations.length === 0 ? (
        <p className="py-10 text-center text-sm text-[#9eb0c7]">
          Calculando afinidades com base na sua coleção…
        </p>
      ) : recommendations.length === 0 ? (
        <div className="rounded-2xl border border-white/[0.07] bg-[#111824] p-10 text-center text-sm text-[#9eb0c7]">
          Nenhuma sugestão disponível no momento. Clique em Atualizar sugestões para consultar o AniList.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {recommendations.slice(0, 48).map(({ media, affinity }) => {
            const title = resolveMediaTitle(media, aliases);
            return (
              <button
                key={media.id}
                type="button"
                onClick={() => onOpenDiscoverMedia(media, mediaType)}
                className="group flex flex-col overflow-hidden rounded-xl border border-white/[0.07] bg-[#111824] text-left transition hover:border-[#eab56b]/50"
              >
                <div className="aspect-[2/3] w-full overflow-hidden bg-[#0c121c]">
                  <MediaImage
                    src={resolveCoverUrl(media)}
                    alt={title}
                    kind={mediaType === 'ANIME' ? 'anime' : 'manga'}
                    className="transition-transform duration-300 group-hover:scale-[1.03]"
                  />
                </div>
                <div className="flex flex-1 flex-col justify-between gap-2.5 p-4">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="font-semibold text-[#eab56b]">
                        Afinidade {affinity.score.toFixed(1)}
                      </span>
                      <span className="tabular-nums text-[#8d9fb6]">
                        {media.format || mediaType} · {media.averageScore ?? '—'}/100
                      </span>
                    </div>
                    <h3 className="line-clamp-2 font-display text-sm font-semibold text-white">
                      {title}
                    </h3>
                    <p className="line-clamp-2 text-[11px] leading-relaxed text-[#9eb0c7]">
                      {affinity.reason}
                    </p>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
