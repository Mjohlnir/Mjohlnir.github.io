import type {
  AnimeCoverCacheItem,
  AnimeSeriesGroup,
  AnimeSeriesMetadata,
  ComicEntry,
  LibraryEntry,
  ReviewCategory,
  TmdbCoverCacheItem,
} from '@/src/types/atlas';
import {
  aggregateWatchGroupMeta,
  isSafeHttpUrl,
  resolveCoverUrl,
  resolveMediaTitle,
} from '@/src/lib/mediaHelpers';

export interface LocalReviewCatalogItem {
  mediaKey: string;
  category: ReviewCategory;
  title: string;
  alternateTitles: string[];
  year: number | null;
  coverUrl: string | null;
  creator: string | null;
  subtitle: string | null;
  synopsis: string | null;
  anilistId?: number | null;
  anilistMediaType?: 'MANGA' | 'ANIME' | null;
  groupId?: string | null;
  inLibrary?: boolean;
  episodeCount?: number | null;
}

function normalizeSearchText(raw: string): string {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function cleanSynopsis(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = String(raw)
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/\s{2,}/g, ' ')
    .trim();
  return cleaned ? cleaned.slice(0, 600) : null;
}

function safeCover(raw: string | null | undefined): string | null {
  return raw && isSafeHttpUrl(raw) ? raw : null;
}

function extractStaffCreator(entry: LibraryEntry): string | null {
  const edges = entry.media.staff?.edges || [];
  const primary = edges
    .filter((e) => {
      const r = String(e.role || '').toLowerCase();
      return r.includes('story') || r.includes('original') || r.includes('art') || r.includes('director');
    })
    .map((e) => e.node?.name?.full)
    .filter((n): n is string => Boolean(n && n.trim()));
  if (primary.length > 0) return [...new Set(primary)].slice(0, 2).join(', ');
  const anyStudio = entry.media.studios?.nodes?.[0]?.name;
  return anyStudio || null;
}

export interface BuildLocalReviewCatalogInput {
  mangaEntries?: LibraryEntry[];
  animeEntries?: LibraryEntry[];
  animeGroups?: AnimeSeriesGroup[];
  seriesGroups?: AnimeSeriesGroup[];
  movieGroups?: AnimeSeriesGroup[];
  comics?: ComicEntry[];
  animeMetadata?: Record<string, AnimeSeriesMetadata>;
  animeCoverCache?: Record<string, AnimeCoverCacheItem>;
  tmdbCoverCache?: Record<string, TmdbCoverCacheItem>;
  aliases?: Record<string, string>;
}

export function buildLocalReviewCatalog(
  input: BuildLocalReviewCatalogInput,
): LocalReviewCatalogItem[] {
  const items: LocalReviewCatalogItem[] = [];
  const seenKeys = new Set<string>();
  const aliases = input.aliases || {};
  const metaMap = input.animeMetadata || {};
  const animeCovers = input.animeCoverCache || {};
  const tmdbCovers = input.tmdbCoverCache || {};

  const pushUnique = (item: LocalReviewCatalogItem) => {
    if (!item.title.trim() || seenKeys.has(item.mediaKey)) return;
    seenKeys.add(item.mediaKey);
    items.push(item);
  };

  // 1) AniList library entries ALWAYS take priority so review mediaKey matches the dossier exactly
  for (const entry of input.mangaEntries || []) {
    const m = entry.media;
    const title = resolveMediaTitle(m, aliases);
    const alts = [m.title?.romaji, m.title?.english, m.title?.native, aliases[String(m.id)]]
      .filter((t): t is string => Boolean(t && t.trim()));
    pushUnique({
      mediaKey: `manga:al:${m.id}`,
      category: 'manga',
      title,
      alternateTitles: [...new Set(alts)],
      year: m.startDate?.year ?? null,
      coverUrl: safeCover(resolveCoverUrl(m)),
      creator: extractStaffCreator(entry),
      subtitle: [m.format || 'Mangá', m.chapters ? `${m.chapters} cap.` : null]
        .filter(Boolean)
        .join(' · '),
      synopsis: cleanSynopsis(m.description),
      anilistId: m.id,
      anilistMediaType: 'MANGA',
      inLibrary: true,
      episodeCount: m.chapters ?? null,
    });
  }

  for (const entry of input.animeEntries || []) {
    const m = entry.media;
    const title = resolveMediaTitle(m, aliases);
    const alts = [m.title?.romaji, m.title?.english, m.title?.native, aliases[String(m.id)]]
      .filter((t): t is string => Boolean(t && t.trim()));
    pushUnique({
      mediaKey: `anime:al:${m.id}`,
      category: 'anime',
      title,
      alternateTitles: [...new Set(alts)],
      year: m.startDate?.year ?? null,
      coverUrl: safeCover(resolveCoverUrl(m)),
      creator: extractStaffCreator(entry),
      subtitle: [m.format || 'Anime', m.episodes ? `${m.episodes} ep.` : null]
        .filter(Boolean)
        .join(' · '),
      synopsis: cleanSynopsis(m.description),
      anilistId: m.id,
      anilistMediaType: 'ANIME',
      inLibrary: true,
      episodeCount: m.episodes ?? null,
    });
  }

  // 2) Streaming/watch groups (skip anime groups whose AniList ID or exact normalized title is already covered)
  const existingAnimeTitleSet = new Set(
    items
      .filter((i) => i.category === 'anime' && i.inLibrary)
      .flatMap((i) => [normalizeSearchText(i.title), ...i.alternateTitles.map(normalizeSearchText)]),
  );

  const pushWatchGroups = (groups: AnimeSeriesGroup[], cat: 'anime' | 'series' | 'movie') => {
    for (const g of groups) {
      const meta = metaMap[g.id];
      const animeCache = animeCovers[g.id] || animeCovers[g.title.toLowerCase()];
      const tmdbCache =
        tmdbCovers[g.id] ||
        (meta?.tmdbId ? tmdbCovers[`${cat === 'movie' ? 'movie' : 'tv'}:${meta.tmdbId}`] : undefined) ||
        tmdbCovers[g.title.toLowerCase()];
      const validTmdb = tmdbCache && !tmdbCache.unmatched ? tmdbCache : undefined;
      const resolvedTmdbId = meta?.tmdbId || validTmdb?.id || null;
      const mediaKey =
        cat === 'anime' && meta?.anilistId
          ? `anime:al:${meta.anilistId}`
          : resolvedTmdbId
            ? `${cat}:tmdb:${resolvedTmdbId}`
            : `${cat}:watch:${g.id}`;
      if (seenKeys.has(mediaKey)) continue;

      const groupMeta = aggregateWatchGroupMeta(g);
      const displayTitle =
        meta?.customTitle ||
        (cat === 'anime' ? animeCache?.title : validTmdb?.title) ||
        g.title;
      // Avoid creating duplicate shadow entry for an anime already in AniList library
      if (cat === 'anime' && !meta?.anilistId && existingAnimeTitleSet.has(normalizeSearchText(displayTitle))) {
        continue;
      }

      const alts = [
        g.title,
        meta?.customTitle,
        animeCache?.title,
        validTmdb?.title,
        validTmdb?.originalTitle,
        validTmdb?.englishTitle,
        ...(Array.isArray(g.rows) ? g.rows.map((r) => r.series) : []),
      ].filter((t): t is string => Boolean(t && t.trim()));
      const sourceLabel = meta?.sourceLabel || g.rows?.[0]?.provider || null;
      const thumbFallback = Array.isArray(g.rows)
        ? g.rows.map((r) => r.thumbnail).find((u) => safeCover(u))
        : null;
      pushUnique({
        mediaKey,
        category: cat,
        title: displayTitle,
        alternateTitles: [...new Set(alts)],
        year: validTmdb?.year || animeCache?.seasonYear || groupMeta.year || null,
        coverUrl: safeCover(validTmdb?.url || animeCache?.url || thumbFallback),
        creator: sourceLabel ? `Streaming: ${sourceLabel}` : null,
        subtitle:
          cat === 'movie'
            ? (validTmdb?.genres?.length ? validTmdb.genres : groupMeta.genres).slice(0, 2).join(' · ') || 'Filme'
            : g.uniqueEpisodeCount > 0
              ? `${g.uniqueEpisodeCount} ep. registrados`
              : cat === 'series'
                ? 'Série'
                : 'Anime',
        synopsis: cleanSynopsis(validTmdb?.overview || groupMeta.overview || null),
        anilistId: cat === 'anime' && meta?.anilistId ? meta.anilistId : null,
        anilistMediaType: cat === 'anime' && meta?.anilistId ? 'ANIME' : null,
        groupId: g.id,
        inLibrary: true,
        episodeCount: g.uniqueEpisodeCount || null,
      });
    }
  };

  pushWatchGroups(input.animeGroups || [], 'anime');
  pushWatchGroups(input.seriesGroups || [], 'series');
  pushWatchGroups(input.movieGroups || [], 'movie');

  // 3) Comics library
  for (const comic of input.comics || []) {
    pushUnique({
      mediaKey: `comic:${comic.id}`,
      category: 'comic',
      title: comic.title,
      alternateTitles: [comic.title],
      year: comic.year ?? null,
      coverUrl: safeCover(comic.coverUrl),
      creator: comic.writers?.length ? comic.writers.slice(0, 2).join(', ') : comic.publisher || null,
      subtitle: [comic.publisher, comic.totalIssues ? `${comic.totalIssues} ed.` : null]
        .filter(Boolean)
        .join(' · ') || 'Quadrinho',
      synopsis: cleanSynopsis(comic.description || comic.notes),
      anilistId: null,
      anilistMediaType: null,
      inLibrary: true,
      episodeCount: comic.totalIssues ?? null,
    });
  }

  return items;
}

export function searchLocalReviewCatalog(
  catalog: LocalReviewCatalogItem[],
  query: string,
  category: ReviewCategory | 'all' = 'all',
  limit = 20,
): LocalReviewCatalogItem[] {
  const scoped = category === 'all' ? catalog : catalog.filter((item) => item.category === category);
  const qNorm = normalizeSearchText(query);
  if (!qNorm) {
    return scoped.slice(0, limit);
  }
  const scored: Array<{ item: LocalReviewCatalogItem; score: number }> = [];
  for (const item of scoped) {
    const titleNorm = normalizeSearchText(item.title);
    const altNorms = item.alternateTitles.map(normalizeSearchText);
    const creatorNorm = normalizeSearchText(item.creator || '');
    let score = 0;
    if (titleNorm === qNorm || altNorms.includes(qNorm)) {
      score = 100;
    } else if (titleNorm.startsWith(qNorm) || altNorms.some((a) => a.startsWith(qNorm))) {
      score = 80;
    } else if (titleNorm.includes(qNorm) || altNorms.some((a) => a.includes(qNorm))) {
      score = 60;
    } else if (creatorNorm && creatorNorm.includes(qNorm)) {
      score = 30;
    }
    if (score > 0) {
      if (item.inLibrary) score += 25;
      if (item.anilistId) score += 10;
      scored.push({ item, score });
    }
  }
  scored.sort(
    (a, b) =>
      b.score - a.score ||
      Number(Boolean(b.item.inLibrary)) - Number(Boolean(a.item.inLibrary)) ||
      a.item.title.localeCompare(b.item.title),
  );
  return scored.slice(0, limit).map((s) => s.item);
}
