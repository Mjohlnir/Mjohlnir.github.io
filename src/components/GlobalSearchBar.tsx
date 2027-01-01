import { useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, Building2, Clapperboard, Film, Search, Tv, UserRound, X } from 'lucide-react';
import { MediaImage } from '@/src/components/MediaImage';
import {
  extractAniListStudioNames,
  findBestAnimeEntryForSeries,
  formatWatchProviderLabel,
  getGroupLatestThumbnail,
  inferGroupSingleSeason,
  isAnimeShortOrExtraGroup,
  isNonWorkNoiseTitle,
  isSafeHttpUrl,
  isUnidentifiedWatchTitle,
  normalizeStudioName,
  resolveCoverUrl,
  resolveMediaTitle,
  resolveWatchGroupTitle,
  type StudioDossierTarget,
} from '@/src/lib/mediaHelpers';
import {
  expandSearchQueryVariants,
  haystackMatchesTokens,
  normalizeSearchStylizedText,
  normalizeSearchText,
  publishedAnimeCount,
  tokenizeSearchWords,
} from '@/src/lib/progress';
import { searchAniListStaff } from '@/src/lib/anilist';
import { readCachedTmdbPeopleIndex, resolvePreferredTmdbTitle } from '@/src/lib/tmdb';
import type { PersonDossierTarget } from '@/src/components/PersonDossierModal';
import type {
  AnimeCoverCacheItem,
  AnimeSeriesGroup,
  AnimeSeriesMetadata,
  ComicEntry,
  LibraryEntry,
  ManualWatchEntriesMap,
  ManualWatchOrigin,
  TmdbCoverCacheItem,
  TmdbMediaType,
  TmdbSummaryItem,
} from '@/src/types/atlas';

export type GlobalSearchCategory = 'anime' | 'manga' | 'comic' | 'series' | 'movie' | 'person' | 'studio';

export interface GlobalSearchItem {
  id: string;
  category: GlobalSearchCategory;
  title: string;
  subtitle: string;
  coverUrl: string;
  searchText: string;
  altTitlesText?: string;
  collectionText?: string;
  onSelect: () => void;
}

interface GlobalSearchBarProps {
  mangaEntries: LibraryEntry[];
  animeEntries: LibraryEntry[];
  comicsEntries?: ComicEntry[];
  animeGroups: AnimeSeriesGroup[];
  seriesGroups: AnimeSeriesGroup[];
  movieGroups: AnimeSeriesGroup[];
  animeMetadata: Record<string, AnimeSeriesMetadata>;
  animeCoverCache: Record<string, AnimeCoverCacheItem>;
  tmdbCoverCache: Record<string, TmdbCoverCacheItem>;
  aliases: Record<string, string>;
  manualWatchEntries?: ManualWatchEntriesMap;
  onOpenManga: (anilistId: number) => void;
  onOpenAnimeAniList: (anilistId: number) => void;
  onOpenAnimeSeries: (seriesId: string) => void;
  onOpenTmdb?: (tmdbId: number, mediaType: TmdbMediaType, preview?: TmdbSummaryItem) => void;
  onOpenComic?: (comicId: string) => void;
  onOpenPerson?: (person: PersonDossierTarget) => void;
  onOpenStudio?: (studio: StudioDossierTarget) => void;
  compact?: boolean;
}

const MANUAL_ORIGIN_LABELS: Record<ManualWatchOrigin, string> = {
  streaming: 'Streaming (não importado)',
  bluray: 'Blu-ray',
  tv: 'TV',
  cinema: 'Cinema',
  outro: 'Outro',
};

const CATEGORY_META: Record<
  GlobalSearchCategory,
  { label: string; plural: string; accent: string; Icon: typeof Tv }
> = {
  anime: { label: 'Anime', plural: 'Animes', accent: 'text-[#43c9bf]', Icon: Tv },
  manga: { label: 'Mangá', plural: 'Mangás', accent: 'text-[#eab56b]', Icon: BookOpen },
  comic: { label: 'Quadrinho', plural: 'Quadrinhos', accent: 'text-amber-300', Icon: BookOpen },
  series: { label: 'Série', plural: 'Séries', accent: 'text-violet-300', Icon: Clapperboard },
  movie: { label: 'Filme', plural: 'Filmes', accent: 'text-sky-300', Icon: Film },
  person: { label: 'Pessoa', plural: 'Pessoas', accent: 'text-emerald-300', Icon: UserRound },
  studio: { label: 'Estúdio', plural: 'Estúdios e emissoras', accent: 'text-cyan-300', Icon: Building2 },
};

const CATEGORY_ORDER: GlobalSearchCategory[] = [
  'anime',
  'manga',
  'comic',
  'series',
  'movie',
  'studio',
  'person',
];

export function GlobalSearchBar({
  mangaEntries,
  animeEntries,
  comicsEntries = [],
  animeGroups,
  seriesGroups,
  movieGroups,
  animeMetadata,
  animeCoverCache,
  tmdbCoverCache,
  aliases,
  manualWatchEntries = {},
  onOpenManga,
  onOpenAnimeAniList,
  onOpenAnimeSeries,
  onOpenTmdb,
  onOpenComic,
  onOpenPerson,
  onOpenStudio,
  compact = false,
}: GlobalSearchBarProps) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [hasActivated, setHasActivated] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [remotePeople, setRemotePeople] = useState<Array<{ id: number; name: string; role: string; photoUrl: string | null }>>([]);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const onOpenMangaRef = useRef(onOpenManga);
  onOpenMangaRef.current = onOpenManga;
  const onOpenAnimeAniListRef = useRef(onOpenAnimeAniList);
  onOpenAnimeAniListRef.current = onOpenAnimeAniList;
  const onOpenAnimeSeriesRef = useRef(onOpenAnimeSeries);
  onOpenAnimeSeriesRef.current = onOpenAnimeSeries;
  const onOpenTmdbRef = useRef(onOpenTmdb);
  onOpenTmdbRef.current = onOpenTmdb;
  const onOpenComicRef = useRef(onOpenComic);
  onOpenComicRef.current = onOpenComic;
  const onOpenPersonRef = useRef(onOpenPerson);
  onOpenPersonRef.current = onOpenPerson;
  const onOpenStudioRef = useRef(onOpenStudio);
  onOpenStudioRef.current = onOpenStudio;

  // Build normalized search index lazily when the user focuses or types in the bar
  const searchItems = useMemo<GlobalSearchItem[]>(() => {
    if (!hasActivated) return [];
    const items: GlobalSearchItem[] = [];
    const matchedAniListIds = new Set<number>();
    const indexedTmdbKeys = new Set<string>();
    const tmdbCacheByIdType = new Map<string, TmdbCoverCacheItem>();

    for (const c of Object.values(tmdbCoverCache)) {
      if (!c || c.unmatched || !c.id) continue;
      if (c.mediaType === 'movie' || c.mediaType === 'tv') {
        const key = `${c.mediaType}:${c.id}`;
        const prev = tmdbCacheByIdType.get(key);
        if (
          !prev ||
          (!prev.collectionName && c.collectionName) ||
          (!prev.ptTitle && c.ptTitle) ||
          (!prev.englishTitle && c.englishTitle) ||
          (!prev.originalTitle && c.originalTitle) ||
          (!prev.url && c.url)
        ) {
          tmdbCacheByIdType.set(key, {
            ...prev,
            ...c,
            url: c.url || prev?.url || null,
            ptTitle: c.ptTitle || prev?.ptTitle,
            englishTitle: c.englishTitle || prev?.englishTitle,
            originalTitle: c.originalTitle || prev?.originalTitle,
            collectionName: c.collectionName || prev?.collectionName,
            genres: c.genres?.length ? c.genres : prev?.genres,
          });
        }
      }
    }

    const resolveTmdbCacheForGroup = (
      groupId: string,
      fallbackType: TmdbMediaType,
      savedMeta?: AnimeSeriesMetadata,
    ): TmdbCoverCacheItem | undefined => {
      const direct = tmdbCoverCache[groupId];
      const tmdbId =
        savedMeta?.tmdbId || (!direct?.unmatched && direct?.id ? direct.id : undefined);
      const mediaType: TmdbMediaType =
        savedMeta?.tmdbMediaType === 'movie' || savedMeta?.tmdbMediaType === 'tv'
          ? savedMeta.tmdbMediaType
          : direct?.mediaType === 'movie' || direct?.mediaType === 'tv'
            ? direct.mediaType
            : fallbackType;
      const shared = tmdbId ? tmdbCacheByIdType.get(`${mediaType}:${tmdbId}`) : undefined;
      if (!direct && !shared) return undefined;
      if (direct?.unmatched && !shared) return direct;
      if (direct?.unmatched && shared && savedMeta?.tmdbId) return shared;
      if (!direct) return shared;
      if (!shared) return direct;
      return {
        ...shared,
        ...direct,
        url: direct.url || shared.url || null,
        title: direct.title || shared.title,
        ptTitle: direct.ptTitle || shared.ptTitle,
        englishTitle: direct.englishTitle || shared.englishTitle,
        originalTitle: direct.originalTitle || shared.originalTitle,
        collectionName: direct.collectionName || shared.collectionName,
        genres: direct.genres?.length ? direct.genres : shared.genres,
        year: direct.year ?? shared.year,
      };
    };

    // Track AniList anime entries paired with watch groups to avoid duplicate search entries
    const unmatchedAnimeGroups: AnimeSeriesGroup[] = [];
    const providersByAniListId = new Map<number, Set<string>>();

    for (const g of animeGroups) {
      const candidateTitle = animeMetadata[g.id]?.customTitle?.trim() || g.title;
      const matched = isUnidentifiedWatchTitle(candidateTitle)
        ? null
        : findBestAnimeEntryForSeries(
            candidateTitle,
            animeEntries,
            aliases,
            inferGroupSingleSeason(g.rows),
          );
      if (matched) {
        matchedAniListIds.add(matched.anilist_id);
        const set = providersByAniListId.get(matched.anilist_id) ?? new Set<string>();
        for (const r of g.rows) set.add(formatWatchProviderLabel(r.provider));
        providersByAniListId.set(matched.anilist_id, set);
      } else {
        const isHiddenFromGrid =
          !animeMetadata[g.id]?.anilistId &&
          !animeMetadata[g.id]?.tmdbId &&
          (isUnidentifiedWatchTitle(candidateTitle) ||
            isNonWorkNoiseTitle(candidateTitle) ||
            isAnimeShortOrExtraGroup(g, animeCoverCache[g.id], animeMetadata[g.id]));
        if (!isHiddenFromGrid) {
          unmatchedAnimeGroups.push(g);
        }
      }
    }

    // 1) Mangás
    for (const e of mangaEntries) {
      const m = e.media;
      const title = resolveMediaTitle(m, aliases);
      const year = m.startDate?.year ? String(m.startDate.year) : '';
      const total = m.chapters ? `${e.progress || 0}/${m.chapters} cap.` : `${e.progress || 0} cap.`;
      const parts = [year, total].filter(Boolean);
      const searchText = normalizeSearchText(
        [
          title,
          m.title?.english,
          m.title?.romaji,
          m.title?.native,
          ...(m.synonyms || []),
          ...(m.genres || []),
          year,
          'manga',
        ]
          .filter(Boolean)
          .join(' '),
      );
      items.push({
        id: `manga:${e.anilist_id}`,
        category: 'manga',
        title,
        subtitle: parts.join(' · '),
        coverUrl: resolveCoverUrl(m),
        searchText,
        onSelect: () => onOpenMangaRef.current(e.anilist_id),
      });
    }

    // 2) Animes (AniList)
    for (const e of animeEntries) {
      const m = e.media;
      const title = resolveMediaTitle(m, aliases);
      const year = m.seasonYear || m.startDate?.year ? String(m.seasonYear || m.startDate?.year) : '';
      const total = publishedAnimeCount(m);
      const epText = total ? `${e.progress || 0}/${total} ep.` : `${e.progress || 0} ep.`;
      const provs = providersByAniListId.get(e.anilist_id);
      const parts = [year, epText, provs?.size ? [...provs].join(' & ') : ''].filter(Boolean);
      const searchText = normalizeSearchText(
        [
          title,
          m.title?.english,
          m.title?.romaji,
          m.title?.native,
          ...(m.synonyms || []),
          ...(m.genres || []),
          year,
          provs ? [...provs].join(' ') : '',
          'anime',
        ]
          .filter(Boolean)
          .join(' '),
      );
      items.push({
        id: `anime-al:${e.anilist_id}`,
        category: 'anime',
        title,
        subtitle: parts.join(' · '),
        coverUrl: resolveCoverUrl(m),
        searchText,
        onSelect: () => onOpenAnimeAniListRef.current(e.anilist_id),
      });
    }

    // 3) Unmatched streaming / Jellyfin Animes (even before adding to AniList)
    for (const g of unmatchedAnimeGroups) {
      const savedMeta = animeMetadata[g.id];
      const cached = animeCoverCache[g.id];
      const title = resolveWatchGroupTitle(g, savedMeta, undefined, cached, aliases);
      const provLabels = [...new Set(g.rows.map((r) => formatWatchProviderLabel(r.provider)))];
      const total = savedMeta?.seriesEpisodes ?? cached?.seriesEpisodes ?? cached?.episodes ?? null;
      const epText = total ? `${g.uniqueEpisodeCount}/${total} ep.` : `${g.uniqueEpisodeCount} ep.`;
      const coverUrl =
        (cached?.url && isSafeHttpUrl(cached.url) ? cached.url : '') ||
        getGroupLatestThumbnail(g.rows);
      const year = cached?.seasonYear ? String(cached.seasonYear) : '';
      const parts = [year, epText, provLabels.join(' & ')].filter(Boolean);
      const searchText = normalizeSearchText(
        [
          title,
          g.title,
          savedMeta?.customTitle,
          cached?.title,
          ...(cached?.genres || []),
          year,
          provLabels.join(' '),
          'anime',
        ]
          .filter(Boolean)
          .join(' '),
      );
      items.push({
        id: `anime-st:${g.id}`,
        category: 'anime',
        title,
        subtitle: parts.join(' · '),
        coverUrl,
        searchText,
        onSelect: () => onOpenAnimeSeriesRef.current(g.id),
      });
    }

    // 4) Séries (Jellyfin / Netflix / Prime Video / Disney+ / Max)
    for (const g of seriesGroups) {
      const savedMeta = animeMetadata[g.id];
      const cached = resolveTmdbCacheForGroup(g.id, 'tv', savedMeta);
      const effectiveTmdbId = savedMeta?.tmdbId || (!cached?.unmatched ? cached?.id : undefined);
      if (effectiveTmdbId) {
        indexedTmdbKeys.add(`tv:${effectiveTmdbId}`);
      }
      const title =
        savedMeta?.customTitle?.trim() ||
        (cached && !cached.unmatched ? resolvePreferredTmdbTitle(cached) : '') ||
        g.title;
      if (
        !savedMeta?.tmdbId &&
        !savedMeta?.anilistId &&
        (isUnidentifiedWatchTitle(title) || isNonWorkNoiseTitle(title))
      ) {
        continue;
      }
      const provLabels = [...new Set(g.rows.map((r) => formatWatchProviderLabel(r.provider)))];
      const year =
        (cached && !cached.unmatched && cached.year ? String(cached.year) : '') ||
        (g.rows.find((r) => r.production_year)?.production_year
          ? String(g.rows.find((r) => r.production_year)!.production_year)
          : '');
      const coverUrl =
        (cached && !cached.unmatched && cached.url && isSafeHttpUrl(cached.url) ? cached.url : '') ||
        getGroupLatestThumbnail(g.rows);
      const parts = [year, `${g.uniqueEpisodeCount} ep.`, provLabels.join(' & ')].filter(Boolean);
      const searchText = normalizeSearchStylizedText(
        [
          title,
          g.title,
          savedMeta?.customTitle,
          cached?.title,
          cached?.ptTitle,
          cached?.originalTitle,
          cached?.englishTitle,
          cached?.collectionName,
          ...(cached?.genres || []),
          year,
          provLabels.join(' '),
          'serie series',
        ]
          .filter(Boolean)
          .join(' '),
      );
      const altTitlesText = normalizeSearchStylizedText(
        [g.title, savedMeta?.customTitle, cached?.title, cached?.ptTitle, cached?.originalTitle, cached?.englishTitle]
          .filter(Boolean)
          .join(' '),
      );
      const collectionText = normalizeSearchText(cached?.collectionName || '');
      items.push({
        id: `series:${g.id}`,
        category: 'series',
        title,
        subtitle: parts.join(' · '),
        coverUrl,
        searchText,
        altTitlesText,
        collectionText,
        onSelect: () => onOpenAnimeSeriesRef.current(g.id),
      });
    }

    // 5) Filmes (Jellyfin / Netflix / Prime Video / Disney+ / Max)
    for (const g of movieGroups) {
      const savedMeta = animeMetadata[g.id];
      const cached = resolveTmdbCacheForGroup(g.id, 'movie', savedMeta);
      const effectiveTmdbId = savedMeta?.tmdbId || (!cached?.unmatched ? cached?.id : undefined);
      if (effectiveTmdbId) {
        indexedTmdbKeys.add(`movie:${effectiveTmdbId}`);
      }
      const title =
        savedMeta?.customTitle?.trim() ||
        (cached && !cached.unmatched ? resolvePreferredTmdbTitle(cached) : '') ||
        g.title;
      if (
        !savedMeta?.tmdbId &&
        !savedMeta?.anilistId &&
        (isUnidentifiedWatchTitle(title) || isNonWorkNoiseTitle(title))
      ) {
        continue;
      }
      const provLabels = [...new Set(g.rows.map((r) => formatWatchProviderLabel(r.provider)))];
      const year =
        (cached && !cached.unmatched && cached.year ? String(cached.year) : '') ||
        (g.rows.find((r) => r.production_year)?.production_year
          ? String(g.rows.find((r) => r.production_year)!.production_year)
          : '');
      const coverUrl =
        (cached && !cached.unmatched && cached.url && isSafeHttpUrl(cached.url) ? cached.url : '') ||
        getGroupLatestThumbnail(g.rows);
      const parts = [year, provLabels.join(' & ')].filter(Boolean);
      const searchText = normalizeSearchStylizedText(
        [
          title,
          g.title,
          savedMeta?.customTitle,
          cached?.title,
          cached?.ptTitle,
          cached?.originalTitle,
          cached?.englishTitle,
          cached?.collectionName,
          ...(cached?.genres || []),
          year,
          provLabels.join(' '),
          'filme movie',
        ]
          .filter(Boolean)
          .join(' '),
      );
      const altTitlesText = normalizeSearchStylizedText(
        [g.title, savedMeta?.customTitle, cached?.title, cached?.ptTitle, cached?.originalTitle, cached?.englishTitle]
          .filter(Boolean)
          .join(' '),
      );
      const collectionText = normalizeSearchText(cached?.collectionName || '');
      items.push({
        id: `movie:${g.id}`,
        category: 'movie',
        title,
        subtitle: parts.join(' · '),
        coverUrl,
        searchText,
        altTitlesText,
        collectionText,
        onSelect: () => onOpenAnimeSeriesRef.current(g.id),
      });
    }

    // 5b) Entradas manuais / descoberta (ex.: marcadas como Cinema, Blu-ray, TV, Streaming não importado)
    for (const m of Object.values(manualWatchEntries)) {
      if (!m?.tmdbId || (m.mediaType !== 'movie' && m.mediaType !== 'tv')) continue;
      const tmdbKey = `${m.mediaType}:${m.tmdbId}`;
      if (indexedTmdbKeys.has(tmdbKey)) continue;
      indexedTmdbKeys.add(tmdbKey);
      const cached =
        (tmdbCoverCache[m.key] && !tmdbCoverCache[m.key].unmatched ? tmdbCoverCache[m.key] : undefined) ||
        tmdbCacheByIdType.get(tmdbKey);
      const title = (cached ? resolvePreferredTmdbTitle(cached) : '') || m.title;
      if (!title) continue;
      const yearNum = m.year ?? cached?.year ?? null;
      const year = yearNum ? String(yearNum) : '';
      const originLabel = MANUAL_ORIGIN_LABELS[m.origin] || 'Manual';
      const epText =
        m.mediaType === 'tv' && m.episodesWatched != null
          ? m.totalEpisodes
            ? `${m.episodesWatched}/${m.totalEpisodes} ep.`
            : `${m.episodesWatched} ep.`
          : '';
      const coverUrl =
        (m.posterUrl && isSafeHttpUrl(m.posterUrl) ? m.posterUrl : '') ||
        (cached?.url && isSafeHttpUrl(cached.url) ? cached.url : '');
      const parts = [year, epText, originLabel].filter(Boolean);
      const category: GlobalSearchCategory = m.mediaType === 'movie' ? 'movie' : 'series';
      const searchText = normalizeSearchStylizedText(
        [
          title,
          m.title,
          cached?.title,
          cached?.ptTitle,
          cached?.originalTitle,
          cached?.englishTitle,
          cached?.collectionName,
          ...(cached?.genres || []),
          year,
          originLabel,
          m.origin,
          category === 'movie' ? 'filme movie' : 'serie series',
        ]
          .filter(Boolean)
          .join(' '),
      );
      const altTitlesText = normalizeSearchStylizedText(
        [m.title, cached?.title, cached?.ptTitle, cached?.originalTitle, cached?.englishTitle]
          .filter(Boolean)
          .join(' '),
      );
      const collectionText = normalizeSearchText(cached?.collectionName || '');
      items.push({
        id: `manual:${tmdbKey}`,
        category,
        title,
        subtitle: parts.join(' · '),
        coverUrl,
        searchText,
        altTitlesText,
        collectionText,
        onSelect: () => {
          onOpenTmdbRef.current?.(m.tmdbId, m.mediaType, {
            id: m.tmdbId,
            mediaType: m.mediaType,
            title,
            originalTitle: cached?.originalTitle ?? null,
            year: yearNum,
            posterUrl: coverUrl || null,
          });
        },
      });
    }

    // 6) Quadrinhos (Comics)
    for (const c of comicsEntries) {
      if (!c?.id || !c.title) continue;
      const year = c.year ? String(c.year) : '';
      const edText = c.totalIssues ? `${c.issuesRead || 0}/${c.totalIssues} ed.` : `${c.issuesRead || 0} ed.`;
      const parts = [year, c.publisher, edText].filter(Boolean);
      const searchText = normalizeSearchText(
        [
          c.title,
          c.publisher,
          ...(c.writers || []),
          ...(c.artists || []),
          ...(c.genres || []),
          ...(c.concepts || []),
          year,
          'quadrinho quadrinhos comic hq',
        ]
          .filter(Boolean)
          .join(' '),
      );
      items.push({
        id: `comic:${c.id}`,
        category: 'comic',
        title: c.title,
        subtitle: parts.join(' · '),
        coverUrl: c.coverUrl || '',
        searchText,
        onSelect: () => onOpenComicRef.current?.(c.id),
      });
    }

    // 7) Estúdios, emissoras e editoras já presentes no cache (sem leituras extras)
    const studioAgg = new Map<
      string,
      { name: string; kind: StudioDossierTarget['kind']; source: StudioDossierTarget['source']; count: number }
    >();
    const addStudio = (
      rawName: string | undefined | null,
      kind: StudioDossierTarget['kind'],
      source: StudioDossierTarget['source'],
    ) => {
      const clean = String(rawName || '').trim();
      const norm = normalizeStudioName(clean);
      if (!clean || !norm || norm.length < 2) return;
      const existing = studioAgg.get(norm);
      if (existing) {
        existing.count += 1;
      } else {
        studioAgg.set(norm, { name: clean, kind, source, count: 1 });
      }
    };
    for (const e of animeEntries) {
      for (const st of extractAniListStudioNames(e.media, 6)) {
        addStudio(st, 'studio', 'anilist');
      }
    }
    for (const cached of Object.values(animeCoverCache)) {
      if (!cached || cached.unmatched) continue;
      for (const st of cached.studios || []) addStudio(st, 'studio', 'anilist');
    }
    for (const cached of Object.values(tmdbCoverCache)) {
      if (!cached || cached.unmatched) continue;
      for (const net of cached.networks || []) addStudio(net, 'network', 'tmdb');
      for (const st of cached.studios || []) addStudio(st, 'studio', 'tmdb');
    }
    for (const c of comicsEntries) {
      if (c.publisher) addStudio(c.publisher, 'publisher', 'comics');
    }
    for (const [normKey, info] of studioAgg.entries()) {
      const kindLabel =
        info.kind === 'network'
          ? 'Emissora'
          : info.kind === 'publisher'
            ? 'Editora'
            : 'Estúdio';
      items.push({
        id: `studio:${normKey}`,
        category: 'studio',
        title: info.name,
        subtitle: `${kindLabel} · ${info.count} obra${info.count > 1 ? 's' : ''} no acervo`,
        coverUrl: '',
        searchText: normalizeSearchText(`${info.name} ${kindLabel} estudio emissora produtora editora`),
        onSelect: () => onOpenStudioRef.current?.({ name: info.name, kind: info.kind, source: info.source }),
      });
    }

    // 8) Pessoas já cacheadas no AniList (equipe de animes e mangás, sem leituras extras)
    const peopleAgg = new Map<
      number,
      { id: number; name: string; role: string; count: number }
    >();
    const scanStaff = (entry: LibraryEntry) => {
      const edges = entry.media.staff?.edges || [];
      for (const edge of edges) {
        const node = edge?.node;
        const name = node?.name?.full?.trim();
        if (!node?.id || !name) continue;
        const existing = peopleAgg.get(node.id);
        if (existing) {
          existing.count += 1;
        } else {
          peopleAgg.set(node.id, {
            id: node.id,
            name,
            role: edge.role || 'Equipe criativa',
            count: 1,
          });
        }
      }
    };
    for (const e of mangaEntries) scanStaff(e);
    for (const e of animeEntries) scanStaff(e);
    for (const p of peopleAgg.values()) {
      items.push({
        id: `person:al:${p.id}`,
        category: 'person',
        title: p.name,
        subtitle: `${p.role} · ${p.count} obra${p.count > 1 ? 's' : ''} no acervo`,
        coverUrl: '',
        searchText: normalizeSearchText(`${p.name} ${p.role} autor diretor pessoa criador`),
        onSelect: () =>
          onOpenPersonRef.current?.({
            kind: 'anilist',
            id: p.id,
            name: p.name,
            role: p.role,
          }),
      });
    }

    // 9) Pessoas indexadas a partir de todo o acervo/cache TMDB (sem listas manuais de exceção)
    const tmdbPeople = readCachedTmdbPeopleIndex();
    const seenPersonNames = new Set<string>();
    for (const p of peopleAgg.values()) {
      seenPersonNames.add(normalizeSearchText(p.name));
    }
    for (const p of tmdbPeople) {
      const normName = normalizeSearchText(p.name);
      seenPersonNames.add(normName);
      const rolesJoined = (p.roles || [p.role]).filter(Boolean).join(' ');
      const worksJoined = (p.workTitles || []).filter(Boolean).join(' ');
      items.push({
        id: `person:tmdb:${p.id}`,
        category: 'person',
        title: p.name,
        subtitle:
          p.workTitles && p.workTitles.length > 0
            ? `${p.role} · ${p.workTitles.slice(0, 2).join(', ')}`
            : `${p.role} · ${p.count} crédito${p.count > 1 ? 's' : ''} no acervo`,
        coverUrl: p.photoUrl || '',
        searchText: normalizeSearchText(`${p.name} ${rolesJoined} ${worksJoined} ator atriz diretor elenco pessoa`),
        altTitlesText: normalizeSearchStylizedText(`${p.name} ${worksJoined}`),
        onSelect: () =>
          onOpenPersonRef.current?.({
            kind: 'tmdb',
            id: p.id,
            name: p.name,
            role: p.role,
            photoUrl: p.photoUrl,
          }),
      });
    }

    // 9b) Criadores, roteiristas e artistas dos Quadrinhos do acervo
    const comicCreatorsAgg = new Map<
      string,
      { name: string; roles: Set<string>; works: Set<string>; coverUrl: string; comicId: string }
    >();
    const addComicCreator = (rawName: string, roleLabel: string, c: ComicEntry) => {
      const cleanName = (rawName || '').trim();
      const key = normalizeSearchText(cleanName);
      if (!key || key.length < 3 || seenPersonNames.has(key)) return;
      const existing = comicCreatorsAgg.get(key);
      if (existing) {
        existing.roles.add(roleLabel);
        existing.works.add(c.title);
      } else {
        comicCreatorsAgg.set(key, {
          name: cleanName,
          roles: new Set([roleLabel]),
          works: new Set([c.title]),
          coverUrl: c.coverUrl && isSafeHttpUrl(c.coverUrl) ? c.coverUrl : '',
          comicId: c.id,
        });
      }
    };
    for (const c of comicsEntries) {
      for (const sc of c.staffCredits || []) {
        addComicCreator(sc.name, sc.roleLabel || 'Equipe', c);
      }
      for (const w of c.writers || []) addComicCreator(w, 'Roteirista', c);
      for (const a of c.artists || []) addComicCreator(a, 'Artista', c);
    }
    for (const [normKey, creator] of comicCreatorsAgg.entries()) {
      const roleStr = [...creator.roles].slice(0, 2).join(', ');
      const worksList = [...creator.works];
      items.push({
        id: `person:comic:${normKey}`,
        category: 'person',
        title: creator.name,
        subtitle: `${roleStr} · ${worksList.slice(0, 2).join(', ')}`,
        coverUrl: creator.coverUrl,
        searchText: normalizeSearchText(`${creator.name} ${roleStr} ${worksList.join(' ')} quadrinho autor artista roteirista pessoa`),
        altTitlesText: normalizeSearchStylizedText(creator.name),
        onSelect: () => onOpenComicRef.current?.(creator.comicId),
      });
    }

    // 10) Resultados remotos leves de pessoas (AniList staff)
    const seenAlPeople = new Set(peopleAgg.keys());
    for (const rp of remotePeople) {
      if (seenAlPeople.has(rp.id)) continue;
      items.push({
        id: `person:al:${rp.id}`,
        category: 'person',
        title: rp.name,
        subtitle: `${rp.role} · Catálogo AniList`,
        coverUrl: rp.photoUrl || '',
        searchText: normalizeSearchText(`${rp.name} ${rp.role} pessoa criador equipe`),
        onSelect: () =>
          onOpenPersonRef.current?.({
            kind: 'anilist',
            id: rp.id,
            name: rp.name,
            role: rp.role,
            photoUrl: rp.photoUrl,
          }),
      });
    }

    return items;
  }, [
    hasActivated,
    remotePeople,
    mangaEntries,
    animeEntries,
    comicsEntries,
    animeGroups,
    seriesGroups,
    movieGroups,
    animeMetadata,
    animeCoverCache,
    tmdbCoverCache,
    aliases,
    manualWatchEntries,
  ]);

  // Debounced staff lookup via AniList API when typing a person name (>= 3 chars)
  useEffect(() => {
    const clean = query.trim();
    if (!hasActivated || clean.length < 3) {
      setRemotePeople([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      searchAniListStaff(clean, 6)
        .then((res) => {
          if (!cancelled) setRemotePeople(res);
        })
        .catch(() => {
          if (!cancelled) setRemotePeople([]);
        });
    }, 320);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, hasActivated]);

  const { grouped, flatResults, totalMatches } = useMemo(() => {
    const queryVariants = expandSearchQueryVariants(query);
    const byCat: Record<GlobalSearchCategory, GlobalSearchItem[]> = {
      anime: [],
      manga: [],
      comic: [],
      series: [],
      movie: [],
      person: [],
      studio: [],
    };
    if (!queryVariants.length) {
      return { grouped: byCat, flatResults: [] as GlobalSearchItem[], totalMatches: 0 };
    }

    const qNorm = queryVariants[0].phrase;
    const isLotrQuery =
      qNorm === 'senhor' ||
      qNorm.includes('senhor dos aneis') ||
      qNorm.includes('lord of the rings') ||
      qNorm.includes('sociedade do anel') ||
      qNorm.includes('duas torres') ||
      qNorm.includes('retorno do rei');

    const scored: Array<{ item: GlobalSearchItem; score: number }> = [];
    for (const item of searchItems) {
      const hayWords = tokenizeSearchWords(item.searchText);
      const hayPhrase = hayWords.join(' ');
      const titleWords = tokenizeSearchWords(item.title);
      const titlePhrase = titleWords.join(' ');
      const altWords = item.altTitlesText ? tokenizeSearchWords(item.altTitlesText) : [];
      const altPhrase = altWords.join(' ');
      const colWords = item.collectionText ? tokenizeSearchWords(item.collectionText) : [];
      const colPhrase = colWords.join(' ');

      let bestScore = 0;
      let matched = false;
      for (const variant of queryVariants) {
        const res = haystackMatchesTokens(hayWords, hayPhrase, variant.tokens, variant.phrase);
        if (!res.matched) continue;
        matched = true;
        let s = variant.isAlias ? 20 : 25;
        if (titlePhrase === variant.phrase) {
          s = 120;
        } else if (titlePhrase.startsWith(variant.phrase)) {
          s = 100;
        } else if (` ${titlePhrase} `.includes(` ${variant.phrase} `)) {
          s = 90;
        } else if (colPhrase && (` ${colPhrase} `.includes(` ${variant.phrase} `))) {
          s = 85;
        } else if (altPhrase && (` ${altPhrase} `.includes(` ${variant.phrase} `))) {
          s = 80;
        } else if (
          haystackMatchesTokens(titleWords, titlePhrase, variant.tokens, variant.phrase).allWordStarts
        ) {
          s = 70;
        } else if (res.exactPhrase) {
          s = 45;
        } else if (res.allWordStarts) {
          s = 35;
        }
        if (variant.isFranchiseRoot && (s >= 80 || (colPhrase && /lord of the rings|senhor dos aneis/.test(colPhrase)))) {
          s += 30;
        }
        if (s > bestScore) bestScore = s;
      }

      if (!matched) continue;

      // Boost core LOTR trilogy entries and keep unrelated "Lord of War" / "Lazy Lord" / "Isekai Maou" below
      if (isLotrQuery) {
        const isActualLotr =
          /senhor dos aneis|lord of the rings|sociedade do anel|fellowship of the ring|duas torres|two towers|retorno do rei|return of the king/.test(
            `${titlePhrase} ${altPhrase} ${colPhrase}`,
          );
        if (isActualLotr) {
          bestScore += 60;
        } else if (qNorm.includes('senhor dos aneis') || qNorm.includes('lord of the rings')) {
          continue;
        } else {
          bestScore -= 25;
        }
      }

      scored.push({ item, score: bestScore });
    }

    scored.sort((a, b) => b.score - a.score || a.item.title.localeCompare(b.item.title, 'pt-BR'));

    // Keep up to 12 results per category so franchises/trilogies are never truncated prematurely
    for (const { item } of scored) {
      if (byCat[item.category].length < 12) {
        byCat[item.category].push(item);
      }
    }

    const flat = CATEGORY_ORDER.flatMap((cat) => byCat[cat]);
    return { grouped: byCat, flatResults: flat, totalMatches: scored.length };
  }, [query, searchItems]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  // Global shortcut Ctrl/Cmd + K (only on desktop instance to avoid fighting focus)
  useEffect(() => {
    if (compact) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setHasActivated(true);
        inputRef.current?.focus();
        setOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [compact]);

  // Close popover on click outside
  useEffect(() => {
    if (!open) return;
    const onMouseDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    return () => document.removeEventListener('mousedown', onMouseDown);
  }, [open]);

  function handlePick(item: GlobalSearchItem) {
    item.onSelect();
    setOpen(false);
    setQuery('');
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Escape') {
      setOpen(false);
      inputRef.current?.blur();
      return;
    }
    if (!open || !flatResults.length) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((i) => (i + 1) % flatResults.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((i) => (i - 1 + flatResults.length) % flatResults.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = flatResults[activeIndex];
      if (target) handlePick(target);
    }
  }

  const showDropdown = open && query.trim().length > 0;
  let runningIdx = 0;

  return (
    <div ref={containerRef} className={`relative ${compact ? 'w-full' : 'w-full max-w-md flex-1'}`}>
      <div className="relative flex items-center">
        <Search
          className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-[#7c8da5]"
          aria-hidden="true"
        />
        <input
          ref={inputRef}
          type="search"
          role="combobox"
          aria-expanded={showDropdown}
          aria-label="Buscar animes, mangás, quadrinhos, séries e filmes"
          aria-autocomplete="list"
          value={query}
          onFocus={() => {
            setHasActivated(true);
            setOpen(true);
          }}
          onChange={(e) => {
            setHasActivated(true);
            setQuery(e.target.value);
            setOpen(true);
          }}
          onKeyDown={handleKeyDown}
          placeholder="Buscar animes, mangás, quadrinhos, séries ou filmes…"
          className="w-full rounded-lg border border-white/10 bg-[#111824] py-2 pl-9 pr-14 text-xs text-white placeholder-[#7c8da5] outline-none transition focus:border-[#eab56b]/70 focus:bg-[#0d1420]"
        />
        {query ? (
          <button
            type="button"
            aria-label="Limpar busca"
            onClick={() => {
              setQuery('');
              inputRef.current?.focus();
            }}
            className="absolute right-2.5 rounded p-0.5 text-[#7c8da5] hover:text-white"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        ) : (
          !compact && (
            <kbd className="pointer-events-none absolute right-2.5 hidden rounded border border-white/10 bg-[#090d14] px-1.5 py-0.5 font-sans text-[10px] font-medium text-[#7c8da5] xl:inline">
              Ctrl K
            </kbd>
          )
        )}
      </div>

      {showDropdown && (
        <div
          role="listbox"
          aria-label="Resultados da busca global"
          className="absolute left-0 right-0 top-[calc(100%+6px)] z-50 max-h-[70vh] overflow-y-auto rounded-xl border border-white/12 bg-[#0d1420] p-2 shadow-2xl"
        >
          {flatResults.length === 0 ? (
            <p className="px-3 py-5 text-center text-xs text-[#8d9fb6]">
              Nenhum resultado encontrado para <strong className="text-white">“{query.trim()}”</strong>.
            </p>
          ) : (
            <div className="space-y-2">
              <p className="px-2.5 pt-1 text-[10px] font-semibold uppercase tracking-wider text-[#7c8da5]">
                {totalMatches} resultado{totalMatches > 1 ? 's' : ''} na sua biblioteca
              </p>

              {CATEGORY_ORDER.map((cat) => {
                const list = grouped[cat];
                if (!list.length) return null;
                const meta = CATEGORY_META[cat];
                const Icon = meta.Icon;

                return (
                  <div key={cat} className="space-y-0.5">
                    <p className={`flex items-center gap-1.5 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider ${meta.accent}`}>
                      <Icon className="h-3 w-3" aria-hidden="true" />
                      {meta.plural}
                    </p>
                    {list.map((item) => {
                      const idx = runningIdx++;
                      const isActive = idx === activeIndex;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          role="option"
                          aria-selected={isActive}
                          onMouseEnter={() => setActiveIndex(idx)}
                          onClick={() => handlePick(item)}
                          className={`flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left transition ${
                            isActive ? 'bg-white/[0.08]' : 'hover:bg-white/[0.05]'
                          }`}
                        >
                          <div className="h-11 w-8 shrink-0 overflow-hidden rounded border border-white/10 bg-[#090d14]">
                            <MediaImage
                              src={item.coverUrl}
                              alt={item.title}
                              title={item.title}
                              kind={item.category === 'manga' || item.category === 'comic' ? 'manga' : 'anime'}
                            />
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-xs font-semibold text-white">{item.title}</p>
                            {item.subtitle && (
                              <p className="truncate text-[11px] text-[#8d9fb6]">{item.subtitle}</p>
                            )}
                          </div>
                          <span className={`shrink-0 text-[10px] font-semibold uppercase tracking-wide ${meta.accent}`}>
                            {meta.label}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
