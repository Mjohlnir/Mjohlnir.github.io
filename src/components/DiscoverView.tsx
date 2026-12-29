import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, RefreshCw, Sparkles } from 'lucide-react';
import { MediaImage } from '@/src/components/MediaImage';
import { fetchDiscoverAnime, fetchDiscoverManga } from '@/src/lib/anilist';
import {
  deduplicateDiscoverByFranchise,
  explainAffinity,
  isDiscoverSpinOffCandidate,
  normalizeDiscoverFranchiseRoot,
  resolveCoverUrl,
  resolveMediaTitle,
  translateGenre,
} from '@/src/lib/mediaHelpers';
import { normalizeSearchText } from '@/src/lib/progress';
import type {
  AniListMedia,
  AnimeSeriesGroup,
  ComicEntry,
  LibraryEntry,
  MediaType,
  TmdbCoverCacheItem,
  TmdbMediaType,
  TmdbSummaryItem,
} from '@/src/types/atlas';

export type DiscoverCategory = 'MANGA' | 'ANIME' | 'SERIES' | 'MOVIE' | 'COMIC';
export type DiscoverEraFilter = 'all' | '2020plus' | '2010s' | '2000s' | 'classic';
type DiscoverFormatFilter = 'all' | 'series' | 'movie';

export function matchesDiscoverEra(year: number | null | undefined, era: DiscoverEraFilter): boolean {
  if (era === 'all') return true;
  if (!year || !Number.isFinite(year) || year <= 0) return false;
  if (era === '2020plus') return year >= 2020;
  if (era === '2010s') return year >= 2010 && year <= 2019;
  if (era === '2000s') return year >= 2000 && year <= 2009;
  if (era === 'classic') return year <= 1999;
  return true;
}

interface DiscoverViewProps {
  mangaEntries: LibraryEntry[];
  animeEntries: LibraryEntry[];
  comicsEntries?: ComicEntry[];
  seriesGroups?: AnimeSeriesGroup[];
  movieGroups?: AnimeSeriesGroup[];
  tmdbCoverCache?: Record<string, TmdbCoverCacheItem>;
  aliases: Record<string, string>;
  onOpenDiscoverMedia: (media: AniListMedia, mediaType: MediaType) => void;
  onOpenTmdb?: (tmdbId: number, mediaType: TmdbMediaType, preview?: TmdbSummaryItem) => void;
  onOpenComic?: (comicId: string) => void;
  initialMediaType?: MediaType;
  initialCandidates?: AniListMedia[];
}

const DISCOVER_CACHE_KEY = 'atlas-discover-cache-v3';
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
  comicsEntries = [],
  seriesGroups = [],
  movieGroups = [],
  tmdbCoverCache = {},
  aliases,
  onOpenDiscoverMedia,
  onOpenTmdb,
  onOpenComic,
  initialMediaType = 'MANGA',
  initialCandidates,
}: DiscoverViewProps) {
  const [discoverCategory, setDiscoverCategory] = useState<DiscoverCategory>(initialMediaType);
  const mediaType: MediaType = discoverCategory === 'ANIME' ? 'ANIME' : 'MANGA';
  const [candidatesByType, setCandidatesByType] = useState<Partial<Record<MediaType, AniListMedia[]>>>(
    () => (initialCandidates ? { [initialMediaType]: initialCandidates } : {}),
  );
  const [cacheMetaByType, setCacheMetaByType] = useState<Partial<Record<MediaType, { updatedAt: number; fromCache: boolean }>>>({});
  const [expandedFranchiseId, setExpandedFranchiseId] = useState<number | null>(null);
  const [eraFilter, setEraFilter] = useState<DiscoverEraFilter>('all');
  const [formatFilter, setFormatFilter] = useState<DiscoverFormatFilter>('all');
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
    const ownedRoots = new Set(
      referenceEntries
        .map((e) => normalizeDiscoverFranchiseRoot(resolveMediaTitle(e.media, aliases)))
        .filter((root) => root.length >= 5),
    );
    const currentYear = new Date().getFullYear();

    const unowned = activeCandidates.filter((m) => {
      if (ownedIds.has(Number(m.id))) return false;
      const title = resolveMediaTitle(m, aliases);
      if (ownedTitles.has(normalizeSearchText(title))) return false;

      // Exclude SPECIAL/OVA/TV_SHORT/MUSIC clutter from Discover feed
      const fmt = String(m.format || '').toUpperCase();
      if (fmt === 'SPECIAL' || fmt === 'OVA' || fmt === 'TV_SHORT' || fmt === 'MUSIC') {
        return false;
      }

      // Apply format filter
      if (formatFilter === 'series' && fmt === 'MOVIE') return false;
      if (formatFilter === 'movie' && fmt !== 'MOVIE') return false;

      // Apply era filter (2020+, 2010–2019, 2000–2009, Clássicos <= 1999)
      const year = m.seasonYear || m.startDate?.year || 0;
      if (!matchesDiscoverEra(year, eraFilter)) return false;

      // Skip movies/specials/sequels belonging to a franchise already in the user's library
      // while explicitly preserving genuine spin-offs (e.g. Sword Oratoria).
      const isSpinOff = isDiscoverSpinOffCandidate(m, aliases);
      if (!isSpinOff) {
        const linksOwnedFranchise = (m.relations?.edges || []).some((edge) => {
          const rel = String(edge?.relationType || '').toUpperCase();
          if (rel === 'SPIN_OFF' || rel === 'CHARACTER') return false;
          return edge?.node?.id != null && ownedIds.has(Number(edge.node.id));
        });
        if (linksOwnedFranchise) return false;
        const root = normalizeDiscoverFranchiseRoot(title);
        if (root.length >= 5 && ownedRoots.has(root)) return false;
      }

      return true;
    });

    const ranked = unowned
      .map((media) => ({
        media,
        affinity: explainAffinity(media, referenceEntries),
      }))
      .sort((a, b) => b.affinity.score - a.affinity.score);

    const affinityById = new Map(ranked.map((r) => [r.media.id, r.affinity]));
    const groups = deduplicateDiscoverByFranchise(
      ranked.map((r) => r.media),
      aliases,
    ).map((group) => ({
      media: group.primary,
      siblings: group.siblings,
      affinity:
        affinityById.get(group.primary.id) || explainAffinity(group.primary, referenceEntries),
    }));

    // Interleave eras in "all" mode so recent hits, modern gems, and classics mix cleanly
    if (eraFilter !== 'all' || groups.length <= 6) {
      return groups;
    }

    const recentBucket: typeof groups = [];
    const tensBucket: typeof groups = [];
    const zerosBucket: typeof groups = [];
    const classicBucket: typeof groups = [];
    for (const item of groups) {
      const year = item.media.seasonYear || item.media.startDate?.year || 0;
      if (year >= 2020) recentBucket.push(item);
      else if (year >= 2010) tensBucket.push(item);
      else if (year >= 2000) zerosBucket.push(item);
      else classicBucket.push(item);
    }

    const mixed: typeof groups = [];
    const queues = [recentBucket, tensBucket, zerosBucket, classicBucket];
    const safetyMax = groups.length * 2;
    let added = 0;
    let step = 0;
    const usedIds = new Set<number>();
    while (usedIds.size < groups.length && step < safetyMax) {
      const q = queues[step % queues.length];
      while (q.length > 0 && usedIds.has(q[0].media.id)) q.shift();
      const next = q.shift();
      if (next) {
        usedIds.add(next.media.id);
        mixed.push(next);
        added++;
      }
      step++;
      if (added === groups.length) break;
    }
    return mixed;
  }, [activeCandidates, referenceEntries, aliases, eraFilter, formatFilter]);

  const localCatalogItems = useMemo(() => {
    if (discoverCategory === 'MANGA' || discoverCategory === 'ANIME') return [];
    if (discoverCategory === 'COMIC') {
      return comicsEntries
        .filter((c) => matchesDiscoverEra(c.year, eraFilter))
        .map((c) => ({
          id: `comic:${c.id}`,
          title: c.title,
          coverUrl: c.coverUrl || '',
          year: c.year ?? null,
          score: c.rating != null ? `${c.rating}/10` : null,
          subtitle: [c.publisher, c.year, ...(c.genres || []).slice(0, 2)].filter(Boolean).join(' · '),
          kind: 'manga' as const,
          onOpen: () => onOpenComic?.(c.id),
        }))
        .sort((a, b) => (b.year || 0) - (a.year || 0));
    }
    const groups = discoverCategory === 'MOVIE' ? movieGroups : seriesGroups;
    const mt: TmdbMediaType = discoverCategory === 'MOVIE' ? 'movie' : 'tv';
    const seen = new Set<string>();
    const out: Array<{
      id: string;
      title: string;
      coverUrl: string;
      year: number | null;
      score: string | null;
      subtitle: string;
      kind: 'anime';
      onOpen: () => void;
    }> = [];
    for (const g of groups) {
      const cached = tmdbCoverCache[g.id];
      if (!cached || cached.unmatched || !cached.id) continue;
      const key = `${mt}:${cached.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const year = cached.year ?? g.rows.find((r) => r.production_year)?.production_year ?? null;
      if (!matchesDiscoverEra(year, eraFilter)) continue;
      const title = cached.ptTitle || cached.title || g.title;
      out.push({
        id: key,
        title,
        coverUrl: cached.url || '',
        year,
        score: cached.voteAverage != null ? `${cached.voteAverage.toFixed(1)}/10` : null,
        subtitle: [year, ...(cached.genres || []).slice(0, 2)].filter(Boolean).join(' · '),
        kind: 'anime',
        onOpen: () =>
          onOpenTmdb?.(cached.id!, mt, {
            id: cached.id!,
            mediaType: mt,
            title,
            originalTitle: cached.originalTitle ?? null,
            year,
            posterUrl: cached.url ?? null,
            backdropUrl: cached.backdropUrl ?? null,
            overview: null,
            voteAverage: cached.voteAverage ?? null,
          }),
      });
    }
    return out.sort((a, b) => (b.year || 0) - (a.year || 0));
  }, [discoverCategory, comicsEntries, movieGroups, seriesGroups, tmdbCoverCache, eraFilter, onOpenComic, onOpenTmdb]);

  return (
    <div className="space-y-6">
      <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-white/[0.07] bg-[#111824] p-5">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#eab56b]">
            <Sparkles className="h-4 w-4" aria-hidden="true" />
            <span>DESCOBERTA POR AFINIDADE</span>
          </div>
          {topGenres.length > 0 && (
            <p className="text-[11px] text-[#7c8da5]">
              Base de preferência: {topGenres.map(translateGenre).join(' · ')}
              {activeMeta
                ? ` · ${new Date(activeMeta.updatedAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`
                : ''}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <select
            aria-label="Filtrar época"
            value={eraFilter}
            onChange={(e) => setEraFilter(e.target.value as DiscoverEraFilter)}
            className="rounded-xl border border-white/10 bg-[#0b1019] px-3 py-2 text-xs font-medium text-[#cbd5e1]"
          >
            <option value="all">Todas as épocas</option>
            <option value="2020plus">Recentes (2020+)</option>
            <option value="2010s">2010–2019</option>
            <option value="2000s">2000–2009</option>
            <option value="classic">Clássicos (até 1999)</option>
          </select>

          {discoverCategory === 'ANIME' && (
            <select
              aria-label="Filtrar formato"
              value={formatFilter}
              onChange={(e) => setFormatFilter(e.target.value as DiscoverFormatFilter)}
              className="rounded-xl border border-white/10 bg-[#0b1019] px-3 py-2 text-xs font-medium text-[#cbd5e1]"
            >
              <option value="all">Todos os formatos</option>
              <option value="series">Séries (TV/ONA)</option>
              <option value="movie">Filmes</option>
            </select>
          )}

          {(discoverCategory === 'MANGA' || discoverCategory === 'ANIME') && (
            <button
              type="button"
              disabled={loading}
              onClick={() => void loadRecommendations(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#0b1019] px-3 py-2 text-xs font-semibold text-[#cbd5e1] transition hover:border-[#eab56b]/50 hover:text-white disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
              {loading ? 'Consultando…' : 'Atualizar sugestões'}
            </button>
          )}

          <div className="inline-flex flex-wrap rounded-xl border border-white/10 bg-[#0b1019] p-1">
            {(
              [
                { id: 'MANGA', label: 'Mangás', active: 'bg-[#eab56b] text-[#140e06]' },
                { id: 'ANIME', label: 'Animes', active: 'bg-[#43c9bf] text-[#081314]' },
                { id: 'SERIES', label: 'Séries', active: 'bg-violet-400 text-[#120b24]' },
                { id: 'MOVIE', label: 'Filmes', active: 'bg-sky-400 text-[#081421]' },
                { id: 'COMIC', label: 'Quadrinhos', active: 'bg-amber-300 text-[#1c1304]' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setDiscoverCategory(tab.id);
                  if (tab.id !== 'ANIME') setFormatFilter('all');
                }}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  discoverCategory === tab.id ? tab.active : 'text-[#9eb0c7] hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
      </section>

      {discoverCategory !== 'MANGA' && discoverCategory !== 'ANIME' ? (
        localCatalogItems.length === 0 ? (
          <div className="rounded-2xl border border-white/[0.07] bg-[#111824] p-10 text-center text-sm text-[#9eb0c7]">
            Nenhum título em cache para esta categoria e época. Ajuste o filtro de época ou sincronize seus metadados.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {localCatalogItems.slice(0, 48).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={item.onOpen}
                className="group flex flex-col overflow-hidden rounded-xl border border-white/[0.07] bg-[#111824] text-left transition hover:border-[#eab56b]/50"
              >
                <div className="aspect-[2/3] w-full overflow-hidden bg-[#0c121c]">
                  <MediaImage
                    src={item.coverUrl}
                    alt={item.title}
                    kind={item.kind}
                    className="transition-transform duration-300 group-hover:scale-[1.03]"
                  />
                </div>
                <div className="flex flex-1 flex-col justify-between gap-2 p-4">
                  <div className="space-y-1">
                    {item.score && (
                      <p className="text-[11px] font-semibold text-[#eab56b]">Nota {item.score}</p>
                    )}
                    <h3 className="line-clamp-2 font-display text-sm font-semibold text-white">
                      {item.title}
                    </h3>
                    {item.subtitle && (
                      <p className="line-clamp-2 text-[11px] text-[#8d9fb6]">{item.subtitle}</p>
                    )}
                  </div>
                </div>
              </button>
            ))}
          </div>
        )
      ) : (
      <>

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
          {recommendations.slice(0, 48).map(({ media, siblings, affinity }) => {
            const title = resolveMediaTitle(media, aliases);
            const isExpanded = expandedFranchiseId === media.id;
            return (
              <article
                key={media.id}
                className="flex flex-col overflow-hidden rounded-xl border border-white/[0.07] bg-[#111824] transition hover:border-[#eab56b]/50"
              >
                <button
                  type="button"
                  onClick={() => onOpenDiscoverMedia(media, mediaType)}
                  className="group flex flex-1 flex-col text-left"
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
                          {[
                            media.format || mediaType,
                            media.seasonYear || media.startDate?.year || null,
                            media.averageScore != null ? `${media.averageScore}/100` : null,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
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

                {siblings.length > 0 && (
                  <div className="border-t border-white/[0.06] bg-[#0b1019] px-4 py-2.5">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedFranchiseId((cur) => (cur === media.id ? null : media.id))
                      }
                      className="flex w-full items-center justify-between text-[11px] font-semibold text-[#43c9bf] hover:underline"
                    >
                      <span>Mais títulos da franquia (+{siblings.length})</span>
                      {isExpanded ? (
                        <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                    </button>

                    {isExpanded && (
                      <div className="mt-2.5 space-y-1.5 border-t border-white/[0.06] pt-2">
                        {siblings.map((sib) => {
                          const sibTitle = resolveMediaTitle(sib, aliases);
                          return (
                            <button
                              key={sib.id}
                              type="button"
                              onClick={() => onOpenDiscoverMedia(sib, mediaType)}
                              className="flex w-full items-center gap-2 rounded-lg border border-white/[0.06] bg-[#111824] p-1.5 text-left transition hover:border-[#43c9bf]/50"
                            >
                              <div className="h-10 w-7 shrink-0 overflow-hidden rounded bg-[#0c121c]">
                                <MediaImage
                                  src={resolveCoverUrl(sib)}
                                  alt={sibTitle}
                                  kind={mediaType === 'ANIME' ? 'anime' : 'manga'}
                                />
                              </div>
                              <div className="min-w-0 flex-1">
                                <p className="truncate text-[11px] font-semibold text-white">
                                  {sibTitle}
                                </p>
                                <p className="tabular-nums text-[10px] text-[#8d9fb6]">
                                  {sib.format || mediaType} · {sib.averageScore ?? '—'}/100
                                </p>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
      </>
      )}
    </div>
  );
}
