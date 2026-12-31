import { searchMediaOnAniList } from './anilist';
import { extractBookFranchiseRoot, normBookKey, type BookEntry } from './books';
import { isSafeHttpUrl, resolveCoverUrl, resolveMediaTitle } from './mediaHelpers';
import { expandSearchQueryVariants, normalizeSearchStylizedText } from './progress';
import { searchTmdbCloud } from './tmdb';
import type {
  AniListMedia,
  AnimeCoverCacheItem,
  AnimeSeriesGroup,
  AnimeSeriesMetadata,
  ComicEntry,
  LibraryEntry,
  TmdbCoverCacheItem,
  TmdbMediaType,
} from '@/src/types/atlas';

export type BookAssociatedWorkKind = 'movie' | 'series' | 'anime' | 'manga' | 'comic';
export type BookAssociatedWorkOrigin = 'collection' | 'tmdb' | 'anilist';

export interface BookAssociatedWork {
  key: string;
  title: string;
  kind: BookAssociatedWorkKind;
  origin: BookAssociatedWorkOrigin;
  coverUrl?: string;
  year?: number | null;
  rating?: number | null;
  matchReason: string;
  score: number;
  // Opening targets
  anilistId?: number;
  anilistMedia?: AniListMedia;
  tmdbId?: number;
  tmdbMediaType?: TmdbMediaType;
  seriesGroupId?: string;
  comicId?: string;
}

export interface BookLocalCollectionContext {
  mangaEntries?: LibraryEntry[];
  animeEntries?: LibraryEntry[];
  seriesGroups?: AnimeSeriesGroup[];
  movieGroups?: AnimeSeriesGroup[];
  comicsEntries?: ComicEntry[];
  animeMetadata?: Record<string, AnimeSeriesMetadata>;
  animeCoverCache?: Record<string, AnimeCoverCacheItem>;
  tmdbCoverCache?: Record<string, TmdbCoverCacheItem>;
  aliases?: Record<string, string>;
}

const RELATED_CACHE_KEY = 'atlas-book-related-cache-v1';
const RELATED_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

interface RelatedCacheEntry {
  items: BookAssociatedWork[];
  expiresAt: number;
}

function getStorage(): Storage | null {
  try {
    if (typeof localStorage !== 'undefined') return localStorage;
    if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
  } catch {
    return null;
  }
  return null;
}

function readRelatedCache(): Record<string, RelatedCacheEntry> {
  const storage = getStorage();
  if (!storage) return {};
  try {
    const raw = JSON.parse(storage.getItem(RELATED_CACHE_KEY) || '{}');
    return raw && typeof raw === 'object' ? (raw as Record<string, RelatedCacheEntry>) : {};
  } catch {
    return {};
  }
}

function writeRelatedCache(cache: Record<string, RelatedCacheEntry>): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    const entries = Object.entries(cache);
    const trimmed =
      entries.length > 80
        ? Object.fromEntries(
            entries.sort((a, b) => (b[1]?.expiresAt || 0) - (a[1]?.expiresAt || 0)).slice(0, 80),
          )
        : cache;
    storage.setItem(RELATED_CACHE_KEY, JSON.stringify(trimmed));
  } catch {
    // ignore quota errors
  }
}

const GENERIC_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'from',
  'that',
  'this',
  'book',
  'livro',
  'saga',
  'series',
  'serie',
  'part',
  'parte',
  'volume',
  'vol',
  'dos',
  'das',
  'uma',
  'para',
  'como',
  'sobre',
  'historia',
  'history',
  'world',
  'mundo',
  'life',
  'vida',
  'love',
  'amor',
]);

export function buildBookMatchSignals(book: Pick<BookEntry, 'title' | 'author'>): {
  titlePhrases: string[];
  franchiseRoot: string;
  authorNames: string[];
  authorLastName: string;
} {
  const cleanTitle = book.title.trim();
  const franchiseRoot = extractBookFranchiseRoot(cleanTitle) || cleanTitle;
  const variants = new Set<string>();

  for (const base of [cleanTitle, franchiseRoot]) {
    const norm = normBookKey(base);
    if (norm.length >= 3) variants.add(norm);
    for (const v of expandSearchQueryVariants(base)) {
      const p = normBookKey(v.phrase);
      if (p.length >= 3 && !GENERIC_WORDS.has(p)) variants.add(p);
    }
  }

  const authorRaw =
    book.author && book.author !== 'Autor desconhecido' ? book.author : '';
  const authorNames = authorRaw
    .split(/[,;&]/)
    .map((a) => normBookKey(a))
    .filter((a) => a.length >= 4);
  const firstAuthorTokens = (authorNames[0] || '').split(' ').filter((w) => w.length >= 3);
  const authorLastName = firstAuthorTokens.length > 0 ? firstAuthorTokens[firstAuthorTokens.length - 1] : '';

  return {
    titlePhrases: Array.from(variants),
    franchiseRoot,
    authorNames,
    authorLastName: authorLastName.length >= 4 ? authorLastName : '',
  };
}

function scoreAssociation(
  candidateTitle: string,
  candidateExtraText: string,
  signals: ReturnType<typeof buildBookMatchSignals>,
  bookAuthorDisplay: string,
): { score: number; reason: string } {
  const normTitle = normBookKey(normalizeSearchStylizedText(candidateTitle));
  const normExtra = normBookKey(normalizeSearchStylizedText(candidateExtraText));
  const combined = `${normTitle} ${normExtra}`.trim();
  const rootNorm = normBookKey(signals.franchiseRoot);

  let bestTitleScore = 0;
  let reason = '';

  if (rootNorm.length >= 3 && (normTitle === rootNorm || normTitle.startsWith(rootNorm) || ` ${normTitle} `.includes(` ${rootNorm} `))) {
    bestTitleScore = normTitle === rootNorm ? 120 : 95;
    reason = `Franquia: ${signals.franchiseRoot}`;
  } else {
    for (const phrase of signals.titlePhrases) {
      if (phrase.length < 4) continue;
      if (normTitle === phrase) {
        if (115 > bestTitleScore) {
          bestTitleScore = 115;
          reason = 'Mesmo título';
        }
      } else if (` ${normTitle} `.includes(` ${phrase} `)) {
        if (90 > bestTitleScore) {
          bestTitleScore = 90;
          reason = 'Título relacionado';
        }
      } else if (normExtra && ` ${normExtra} `.includes(` ${phrase} `)) {
        if (70 > bestTitleScore) {
          bestTitleScore = 70;
          reason = 'Título alternativo / franquia';
        }
      }
    }
  }

  let authorScore = 0;
  for (const author of signals.authorNames) {
    if (author.length >= 5 && combined.includes(author)) {
      authorScore = 85;
      reason = reason || `Autor: ${bookAuthorDisplay}`;
      break;
    }
  }
  if (!authorScore && signals.authorLastName.length >= 5 && normExtra && ` ${normExtra} `.includes(` ${signals.authorLastName} `)) {
    authorScore = 60;
    reason = reason || `Autor: ${bookAuthorDisplay}`;
  }

  const score = Math.max(bestTitleScore, authorScore) + (bestTitleScore > 0 && authorScore > 0 ? 25 : 0);
  return { score, reason: reason || 'Relacionado' };
}

export function findLocalAssociatedWorksForBook(
  book: Pick<BookEntry, 'title' | 'author'>,
  ctx: BookLocalCollectionContext,
): BookAssociatedWork[] {
  const signals = buildBookMatchSignals(book);
  if (!signals.titlePhrases.length && !signals.authorNames.length) return [];

  const results: BookAssociatedWork[] = [];
  const seenKeys = new Set<string>();
  const push = (item: BookAssociatedWork) => {
    const dedup = `${item.kind}:${normBookKey(item.title)}`;
    if (seenKeys.has(dedup)) return;
    seenKeys.add(dedup);
    results.push(item);
  };

  for (const entry of ctx.mangaEntries || []) {
    const m = entry.media;
    const title = resolveMediaTitle(m);
    const staffNames = (m.staff?.edges || []).map((e) => e.node?.name?.full || '').filter(Boolean).join(' ');
    const extra = [m.title?.english, m.title?.romaji, ...(m.synonyms || []), staffNames].filter(Boolean).join(' ');
    const match = scoreAssociation(title, extra, signals, book.author);
    if (match.score < 60) continue;
    push({
      key: `local:manga:${entry.anilist_id}`,
      title,
      kind: 'manga',
      origin: 'collection',
      coverUrl: resolveCoverUrl(m),
      year: m.startDate?.year ?? m.seasonYear ?? null,
      rating: entry.score > 0 ? entry.score : m.averageScore ? Number((m.averageScore / 10).toFixed(1)) : null,
      matchReason: match.reason,
      score: match.score,
      anilistId: entry.anilist_id,
      anilistMedia: m,
    });
  }

  for (const entry of ctx.animeEntries || []) {
    const m = entry.media;
    const title = resolveMediaTitle(m);
    const staffNames = (m.staff?.edges || []).map((e) => e.node?.name?.full || '').filter(Boolean).join(' ');
    const extra = [m.title?.english, m.title?.romaji, ...(m.synonyms || []), staffNames].filter(Boolean).join(' ');
    const match = scoreAssociation(title, extra, signals, book.author);
    if (match.score < 60) continue;
    push({
      key: `local:anime:${entry.anilist_id}`,
      title,
      kind: 'anime',
      origin: 'collection',
      coverUrl: resolveCoverUrl(m),
      year: m.seasonYear ?? m.startDate?.year ?? null,
      rating: entry.score > 0 ? entry.score : m.averageScore ? Number((m.averageScore / 10).toFixed(1)) : null,
      matchReason: match.reason,
      score: match.score,
      anilistId: entry.anilist_id,
      anilistMedia: m,
    });
  }

  const checkWatchGroups = (groups: AnimeSeriesGroup[], kind: 'movie' | 'series') => {
    for (const g of groups) {
      const meta = ctx.animeMetadata?.[g.id];
      const tmdbCached = ctx.tmdbCoverCache?.[g.id];
      const animeCached = ctx.animeCoverCache?.[g.id];
      const title =
        meta?.customTitle ||
        tmdbCached?.title ||
        animeCached?.title ||
        g.title;
      const extra = [g.title, ctx.aliases?.[g.title], tmdbCached?.collectionName, tmdbCached?.originalTitle]
        .filter(Boolean)
        .join(' ');
      const match = scoreAssociation(title, extra, signals, book.author);
      if (match.score < 60) continue;
      const tmdbId = Number(meta?.tmdbId || tmdbCached?.id || 0) || undefined;
      const rawCover = tmdbCached?.url || animeCached?.url || g.rows[0]?.thumbnail || '';
      push({
        key: `local:${kind}:${g.id}`,
        title,
        kind,
        origin: 'collection',
        coverUrl: isSafeHttpUrl(rawCover) ? rawCover : undefined,
        year: g.rows[0]?.production_year ?? null,
        rating:
          tmdbCached?.voteAverage && tmdbCached.voteAverage > 0
            ? Number(tmdbCached.voteAverage.toFixed(1))
            : null,
        matchReason: match.reason,
        score: match.score,
        seriesGroupId: g.id,
        ...(tmdbId ? { tmdbId, tmdbMediaType: kind === 'movie' ? 'movie' : 'tv' } : {}),
      });
    }
  };

  checkWatchGroups(ctx.movieGroups || [], 'movie');
  checkWatchGroups(ctx.seriesGroups || [], 'series');

  for (const c of ctx.comicsEntries || []) {
    const extra = [...(c.writers || []), ...(c.artists || []), c.publisher].filter(Boolean).join(' ');
    const match = scoreAssociation(c.title, extra, signals, book.author);
    if (match.score < 60) continue;
    push({
      key: `local:comic:${c.id}`,
      title: c.title,
      kind: 'comic',
      origin: 'collection',
      coverUrl: c.coverUrl && isSafeHttpUrl(c.coverUrl) ? c.coverUrl : undefined,
      year: c.year ?? null,
      rating: c.rating ?? null,
      matchReason: match.reason,
      score: match.score,
      comicId: c.id,
    });
  }

  return results.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title, 'pt-BR')).slice(0, 18);
}

export async function fetchExternalAssociatedWorksForBook(
  book: Pick<BookEntry, 'title' | 'author'>,
  localItems: BookAssociatedWork[],
  options: { force?: boolean } = {},
): Promise<BookAssociatedWork[]> {
  const signals = buildBookMatchSignals(book);
  const query = signals.franchiseRoot.trim() || book.title.trim();
  if (!query || query.length < 2) return [];

  const cacheKey = `book-rel:${normBookKey(query)}|${normBookKey(signals.authorLastName || '')}`;
  const now = Date.now();
  if (!options.force) {
    const cache = readRelatedCache();
    const hit = cache[cacheKey];
    if (hit && hit.expiresAt > now) {
      return hit.items;
    }
  }

  const queries = Array.from(
    new Set(
      [
        query,
        ...expandSearchQueryVariants(query)
          .filter((v) => v.isAlias && v.phrase.length >= 4)
          .slice(0, 1)
          .map((v) => v.phrase),
      ].filter(Boolean),
    ),
  );

  const localTitles = new Set(localItems.map((x) => `${x.kind}:${normBookKey(x.title)}`));
  const localTmdbIds = new Set(localItems.map((x) => x.tmdbId).filter((x): x is number => Boolean(x)));
  const localAniIds = new Set(localItems.map((x) => x.anilistId).filter((x): x is number => Boolean(x)));

  const external: BookAssociatedWork[] = [];
  const seen = new Set<string>();

  const pushExt = (item: BookAssociatedWork) => {
    const key = `${item.kind}:${normBookKey(item.title)}`;
    if (localTitles.has(key) || seen.has(key)) return;
    if (item.tmdbId && localTmdbIds.has(item.tmdbId)) return;
    if (item.anilistId && localAniIds.has(item.anilistId)) return;
    seen.add(key);
    external.push(item);
  };

  await Promise.allSettled([
    ...queries.slice(0, 2).map(async (q) => {
      const res = await searchTmdbCloud(q, 'multi');
      for (const item of res.results || []) {
        if (item.mediaType !== 'movie' && item.mediaType !== 'tv') continue;
        const kind: BookAssociatedWorkKind = item.mediaType === 'movie' ? 'movie' : 'series';
        const title = item.title || item.originalTitle || '';
        if (!title) continue;
        const match = scoreAssociation(
          title,
          [item.originalTitle, item.overview].filter(Boolean).join(' '),
          signals,
          book.author,
        );
        if (match.score < 60) continue;
        pushExt({
          key: `tmdb:${item.mediaType}:${item.id}`,
          title,
          kind,
          origin: 'tmdb',
          coverUrl: item.posterUrl && isSafeHttpUrl(item.posterUrl) ? item.posterUrl : undefined,
          year: item.year ?? null,
          rating: item.voteAverage && item.voteAverage > 0 ? Number(item.voteAverage.toFixed(1)) : null,
          matchReason: match.reason,
          score: match.score,
          tmdbId: item.id,
          tmdbMediaType: item.mediaType,
        });
      }
    }),
    (async () => {
      const animeRes = await searchMediaOnAniList(queries[0], 'ANIME');
      for (const m of animeRes || []) {
        const title = resolveMediaTitle(m);
        if (!title) continue;
        const extra = [m.title?.english, m.title?.romaji, ...(m.synonyms || [])].filter(Boolean).join(' ');
        const match = scoreAssociation(title, extra, signals, book.author);
        if (match.score < 65) continue;
        pushExt({
          key: `anilist:anime:${m.id}`,
          title,
          kind: 'anime',
          origin: 'anilist',
          coverUrl: resolveCoverUrl(m),
          year: m.seasonYear ?? m.startDate?.year ?? null,
          rating: m.averageScore ? Number((m.averageScore / 10).toFixed(1)) : null,
          matchReason: match.reason,
          score: match.score,
          anilistId: m.id,
          anilistMedia: m,
        });
      }
    })(),
    (async () => {
      if (!signals.titlePhrases[0]) return;
      const mangaRes = await searchMediaOnAniList(queries[0], 'MANGA');
      for (const m of mangaRes || []) {
        const title = resolveMediaTitle(m);
        if (!title) continue;
        const extra = [m.title?.english, m.title?.romaji, ...(m.synonyms || [])].filter(Boolean).join(' ');
        const match = scoreAssociation(title, extra, signals, book.author);
        if (match.score < 70) continue;
        pushExt({
          key: `anilist:manga:${m.id}`,
          title,
          kind: 'manga',
          origin: 'anilist',
          coverUrl: resolveCoverUrl(m),
          year: m.startDate?.year ?? m.seasonYear ?? null,
          rating: m.averageScore ? Number((m.averageScore / 10).toFixed(1)) : null,
          matchReason: match.reason,
          score: match.score,
          anilistId: m.id,
          anilistMedia: m,
        });
      }
    })(),
  ]);

  const sorted = external
    .sort((a, b) => b.score - a.score || (b.rating || 0) - (a.rating || 0))
    .slice(0, 18);

  const cache = readRelatedCache();
  cache[cacheKey] = {
    items: sorted,
    expiresAt: Date.now() + RELATED_CACHE_TTL_MS,
  };
  writeRelatedCache(cache);

  return sorted;
}
