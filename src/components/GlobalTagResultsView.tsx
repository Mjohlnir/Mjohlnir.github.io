import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, BookOpen, Clapperboard, ExternalLink, Film, Tag, Tv } from 'lucide-react';
import { MediaImage } from '@/src/components/MediaImage';
import { fetchAniListTagDescriptions } from '@/src/lib/anilist';
import {
  formatMediaFormatLabel,
  formatWatchProviderLabel,
  getGroupLatestThumbnail,
  getTagDescription,
  getTagWikipediaUrl,
  isSafeHttpUrl,
  resolveCoverUrl,
  resolveMatchedAnimeEntryForGroup,
  resolveMediaTitle,
  resolveWatchGroupTitle,
  translateGenre,
  translateTag,
} from '@/src/lib/mediaHelpers';
import { collator, normalizeSearchText } from '@/src/lib/progress';
import { resolvePreferredTmdbTitle } from '@/src/lib/tmdb';
import type {
  AniListMedia,
  AnimeCoverCacheItem,
  AnimeSeriesGroup,
  AnimeSeriesMetadata,
  LibraryEntry,
  TmdbCoverCacheItem,
} from '@/src/types/atlas';

const TAG_DESC_CACHE_KEY = 'atlas-dynamic-tag-desc-v1';

function readCachedTagDesc(key: string): { description: string; wikiUrl?: string } | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = JSON.parse(localStorage.getItem(TAG_DESC_CACHE_KEY) || '{}');
    const hit = raw && typeof raw === 'object' ? raw[key] : null;
    if (hit && typeof hit.description === 'string' && hit.description.trim()) {
      return {
        description: hit.description.trim(),
        wikiUrl: typeof hit.wikiUrl === 'string' && isSafeHttpUrl(hit.wikiUrl) ? hit.wikiUrl : undefined,
      };
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

function writeCachedTagDesc(key: string, value: { description: string; wikiUrl?: string }): void {
  if (typeof window === 'undefined') return;
  try {
    const raw = JSON.parse(localStorage.getItem(TAG_DESC_CACHE_KEY) || '{}');
    const store = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    store[key] = value;
    localStorage.setItem(TAG_DESC_CACHE_KEY, JSON.stringify(store));
  } catch {
    // ignore storage quota errors
  }
}

async function fetchWikipediaSummary(
  lang: 'pt' | 'en',
  title: string,
): Promise<{ description: string; wikiUrl: string } | null> {
  const clean = title.trim();
  if (!clean) return null;
  try {
    const res = await fetch(
      `https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(clean.replace(/\s+/g, '_'))}`,
      { headers: { Accept: 'application/json' } },
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      type?: string;
      extract?: string;
      content_urls?: { desktop?: { page?: string } };
    };
    if (data.type === 'disambiguation' || !data.extract) return null;
    const extract = data.extract.trim();
    if (extract.length < 40) return null;
    const wikiUrl = data.content_urls?.desktop?.page || '';
    return {
      description: extract.length > 420 ? `${extract.slice(0, 417).trim()}...` : extract,
      wikiUrl: isSafeHttpUrl(wikiUrl)
        ? wikiUrl
        : `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(clean.replace(/\s+/g, '_'))}`,
    };
  } catch {
    return null;
  }
}

interface GlobalTagResultsViewProps {
  tagName: string;
  mangaEntries: LibraryEntry[];
  animeEntries: LibraryEntry[];
  animeGroups: AnimeSeriesGroup[];
  seriesGroups: AnimeSeriesGroup[];
  movieGroups: AnimeSeriesGroup[];
  animeMetadata: Record<string, AnimeSeriesMetadata>;
  animeCoverCache?: Record<string, AnimeCoverCacheItem>;
  tmdbCoverCache?: Record<string, TmdbCoverCacheItem>;
  aliases: Record<string, string>;
  onClear: () => void;
  onOpenManga: (id: number, discoverMedia?: AniListMedia) => void;
  onOpenAnimeAniList: (id: number, discoverMedia?: AniListMedia) => void;
  onOpenAnimeSeries: (seriesId: string) => void;
}

type TagCategoryFilter = 'all' | 'animes' | 'mangas' | 'series' | 'movies';

interface TagCardItem {
  id: string;
  title: string;
  subtitle: string;
  coverUrl: string;
  imageKind: 'manga' | 'anime';
  sourceBadge?: string;
  scoreLabel?: string;
  onClick: () => void;
}

function matchesTagToken(
  needleRaw: string,
  needlePt: string,
  tags?: Array<{ name?: string | null }> | null,
  genres?: string[] | null,
): boolean {
  const candidates: string[] = [];
  for (const t of tags || []) {
    if (t?.name) {
      candidates.push(normalizeSearchText(t.name));
      candidates.push(normalizeSearchText(translateTag(t.name)));
    }
  }
  for (const g of genres || []) {
    if (g) {
      candidates.push(normalizeSearchText(g));
      candidates.push(normalizeSearchText(translateGenre(g)));
    }
  }
  if (!candidates.length) return false;
  return candidates.some((c) => c === needleRaw || c === needlePt);
}

export function GlobalTagResultsView({
  tagName,
  mangaEntries,
  animeEntries,
  animeGroups,
  seriesGroups,
  movieGroups,
  animeMetadata,
  animeCoverCache = {},
  tmdbCoverCache = {},
  aliases,
  onClear,
  onOpenManga,
  onOpenAnimeAniList,
  onOpenAnimeSeries,
}: GlobalTagResultsViewProps) {
  const [activeCategory, setActiveCategory] = useState<TagCategoryFilter>('all');
  const [dynamicTagInfo, setDynamicTagInfo] = useState<{
    description: string;
    wikiUrl?: string;
  } | null>(null);

  useEffect(() => {
    setActiveCategory('all');
  }, [tagName]);

  const translatedLabel = translateTag(tagName);
  const displayTag =
    translatedLabel && translatedLabel !== tagName ? translatedLabel : translateGenre(tagName);

  const curatedTagInfo = useMemo(() => getTagDescription(tagName), [tagName]);
  const baseWikiUrl = useMemo(() => getTagWikipediaUrl(tagName), [tagName]);

  useEffect(() => {
    if (curatedTagInfo?.description) {
      setDynamicTagInfo(null);
      return;
    }
    const cacheKey = tagName.trim().toLowerCase();
    const cached = readCachedTagDesc(cacheKey);
    if (cached) {
      setDynamicTagInfo(cached);
      return;
    }

    let cancelled = false;
    setDynamicTagInfo(null);

    (async () => {
      // 1) Try AniList official tag description first (accurate for anime/manga taxonomy)
      const aniMap = await fetchAniListTagDescriptions().catch(() => ({} as Record<string, string>));
      const aniDesc = aniMap[cacheKey];
      // 2) Try Wikipedia PT summary for localized explanation
      const wikiPt = await fetchWikipediaSummary('pt', displayTag);
      if (cancelled) return;
      if (wikiPt) {
        writeCachedTagDesc(cacheKey, wikiPt);
        setDynamicTagInfo(wikiPt);
        return;
      }
      if (aniDesc) {
        const result = { description: aniDesc };
        writeCachedTagDesc(cacheKey, result);
        setDynamicTagInfo(result);
        return;
      }
      const wikiEn = await fetchWikipediaSummary('en', tagName);
      if (cancelled) return;
      if (wikiEn) {
        writeCachedTagDesc(cacheKey, wikiEn);
        setDynamicTagInfo(wikiEn);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [tagName, displayTag, curatedTagInfo]);

  const tagInfo = curatedTagInfo || dynamicTagInfo;
  const wikiUrl = (tagInfo?.wikiUrl && isSafeHttpUrl(tagInfo.wikiUrl) ? tagInfo.wikiUrl : '') || baseWikiUrl;

  const grouped = useMemo(() => {
    const needleRaw = normalizeSearchText(tagName);
    const needlePt = normalizeSearchText(displayTag);

    const animes: TagCardItem[] = [];
    const seenAniListIds = new Set<number>();

    for (const e of animeEntries) {
      if (matchesTagToken(needleRaw, needlePt, e.media.tags, e.media.genres)) {
        seenAniListIds.add(e.anilist_id);
        const title = resolveMediaTitle(e.media, aliases);
        const year = e.media.seasonYear || e.media.startDate?.year;
        animes.push({
          id: `anime-${e.anilist_id}`,
          title,
          subtitle: [formatMediaFormatLabel(e.media.format || 'TV'), year].filter(Boolean).join(' · '),
          coverUrl: resolveCoverUrl(e.media),
          imageKind: 'anime',
          sourceBadge: 'Na biblioteca',
          scoreLabel: e.score > 0 ? `★ ${e.score.toFixed(1)}` : undefined,
          onClick: () => onOpenAnimeAniList(e.anilist_id),
        });
      }
    }

    for (const g of animeGroups) {
      const meta = animeMetadata[g.id];
      const cached = animeCoverCache[g.id];
      const matched = resolveMatchedAnimeEntryForGroup(g, animeEntries, aliases, meta, cached);
      if (matched && seenAniListIds.has(matched.anilist_id)) continue;
      if (matched && matchesTagToken(needleRaw, needlePt, matched.media.tags, matched.media.genres)) {
        seenAniListIds.add(matched.anilist_id);
        const title = resolveMediaTitle(matched.media, aliases);
        const year = matched.media.seasonYear || matched.media.startDate?.year;
        animes.push({
          id: `anime-${matched.anilist_id}`,
          title,
          subtitle: [formatMediaFormatLabel(matched.media.format || 'TV'), year].filter(Boolean).join(' · '),
          coverUrl: resolveCoverUrl(matched.media),
          imageKind: 'anime',
          sourceBadge: 'Na biblioteca',
          scoreLabel: matched.score > 0 ? `★ ${matched.score.toFixed(1)}` : undefined,
          onClick: () => onOpenAnimeAniList(matched.anilist_id),
        });
        continue;
      }
      if (matchesTagToken(needleRaw, needlePt, null, cached?.genres)) {
        const title = resolveWatchGroupTitle(g, meta, matched?.media || null, cached, aliases);
        const providers = [...new Set(g.rows.map((r) => formatWatchProviderLabel(r.provider)))].join(
          ' · ',
        );
        animes.push({
          id: `watch-anime-${g.id}`,
          title,
          subtitle: providers || 'Streaming',
          coverUrl:
            (cached?.url && isSafeHttpUrl(cached.url) ? cached.url : '') ||
            getGroupLatestThumbnail(g.rows),
          imageKind: 'anime',
          sourceBadge: 'No streaming',
          onClick: () => onOpenAnimeSeries(g.id),
        });
      }
    }

    const mangas: TagCardItem[] = [];
    for (const e of mangaEntries) {
      if (matchesTagToken(needleRaw, needlePt, e.media.tags, e.media.genres)) {
        const title = resolveMediaTitle(e.media, aliases);
        const year = e.media.startDate?.year;
        mangas.push({
          id: `manga-${e.anilist_id}`,
          title,
          subtitle: [formatMediaFormatLabel(e.media.format || 'MANGA'), year].filter(Boolean).join(' · '),
          coverUrl: resolveCoverUrl(e.media),
          imageKind: 'manga',
          sourceBadge: 'Na biblioteca',
          scoreLabel: e.score > 0 ? `★ ${e.score.toFixed(1)}` : undefined,
          onClick: () => onOpenManga(e.anilist_id),
        });
      }
    }

    const mapTmdbGroups = (groups: AnimeSeriesGroup[], kindLabel: string): TagCardItem[] => {
      const items: TagCardItem[] = [];
      for (const g of groups) {
        const cached = tmdbCoverCache[g.id];
        if (!matchesTagToken(needleRaw, needlePt, null, cached?.genres)) continue;
        const meta = animeMetadata[g.id];
        const title =
          meta?.customTitle?.trim() ||
          resolvePreferredTmdbTitle(cached) ||
          g.title;
        const year = cached?.year || undefined;
        const providers = [...new Set(g.rows.map((r) => formatWatchProviderLabel(r.provider)))].join(
          ' · ',
        );
        items.push({
          id: `tmdb-${g.id}`,
          title,
          subtitle: [kindLabel, year, providers].filter(Boolean).join(' · '),
          coverUrl:
            (cached?.url && isSafeHttpUrl(cached.url) ? cached.url : '') ||
            getGroupLatestThumbnail(g.rows),
          imageKind: 'anime',
          sourceBadge: providers || 'No streaming',
          scoreLabel:
            cached?.voteAverage && cached.voteAverage > 0
              ? `★ ${cached.voteAverage.toFixed(1)}`
              : undefined,
          onClick: () => onOpenAnimeSeries(g.id),
        });
      }
      return items.sort((a, b) => collator.compare(a.title, b.title));
    };

    const series = mapTmdbGroups(seriesGroups, 'Série');
    const movies = mapTmdbGroups(movieGroups, 'Filme');

    animes.sort((a, b) => collator.compare(a.title, b.title));
    mangas.sort((a, b) => collator.compare(a.title, b.title));

    return {
      animes,
      mangas,
      series,
      movies,
      total: animes.length + mangas.length + series.length + movies.length,
    };
  }, [
    tagName,
    displayTag,
    mangaEntries,
    animeEntries,
    animeGroups,
    seriesGroups,
    movieGroups,
    animeMetadata,
    animeCoverCache,
    tmdbCoverCache,
    aliases,
    onOpenManga,
    onOpenAnimeAniList,
    onOpenAnimeSeries,
  ]);

  const allSections: Array<{
    key: Exclude<TagCategoryFilter, 'all'>;
    label: string;
    icon: typeof Tv;
    accent: string;
    items: TagCardItem[];
  }> = [
    { key: 'animes', label: 'Animes', icon: Tv, accent: 'text-[#43c9bf]', items: grouped.animes },
    { key: 'mangas', label: 'Mangás', icon: BookOpen, accent: 'text-[#eab56b]', items: grouped.mangas },
    { key: 'series', label: 'Séries', icon: Clapperboard, accent: 'text-violet-300', items: grouped.series },
    { key: 'movies', label: 'Filmes', icon: Film, accent: 'text-sky-300', items: grouped.movies },
  ];

  const availableSections = allSections.filter((s) => s.items.length > 0);
  const visibleSections =
    activeCategory === 'all'
      ? availableSections
      : availableSections.filter((s) => s.key === activeCategory);

  return (
    <div className="space-y-6">
      <section className="space-y-4 rounded-2xl border border-white/[0.07] bg-[#111824] p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#eab56b]/30 bg-[#eab56b]/10 text-[#eab56b]">
              <Tag className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="space-y-1">
              <h1 className="font-display text-xl font-bold text-white">
                Tag: {displayTag}
                {displayTag !== tagName ? (
                  <span className="ml-2 text-xs font-normal text-[#8d9fb6]">({tagName})</span>
                ) : null}
              </h1>
              <p className="tabular-nums text-xs text-[#9eb0c7]">
                {grouped.total} {grouped.total === 1 ? 'obra encontrada' : 'obras encontradas'} no
                Atlas (animes, mangás, séries e filmes).
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClear}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-[#0b1019] px-3.5 py-2 text-xs font-semibold text-[#d7e0ec] transition hover:border-[#eab56b]/50 hover:text-white"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Limpar filtro
          </button>
        </div>

        {(tagInfo?.description || isSafeHttpUrl(wikiUrl)) && (
          <div className="rounded-xl border border-white/[0.06] bg-[#0b1019]/80 px-4 py-3 text-xs leading-relaxed text-[#cbd5e1]">
            {tagInfo?.description && <p>{tagInfo.description}</p>}
            {isSafeHttpUrl(wikiUrl) && (
              <a
                href={wikiUrl}
                target="_blank"
                rel="noopener noreferrer"
                className={`${tagInfo?.description ? 'mt-1.5 ' : ''}inline-flex items-center gap-1 text-[11px] font-semibold text-[#43c9bf] hover:underline`}
              >
                Saiba mais sobre "{displayTag}" na Wikipédia
                <ExternalLink className="h-3 w-3" aria-hidden="true" />
              </a>
            )}
          </div>
        )}

        {grouped.total > 0 && (
          <div
            role="tablist"
            aria-label="Filtrar resultados da tag por categoria"
            className="flex flex-wrap items-center gap-1.5 border-t border-white/[0.06] pt-3"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeCategory === 'all'}
              onClick={() => setActiveCategory('all')}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                activeCategory === 'all'
                  ? 'bg-[#eab56b] text-[#140e06]'
                  : 'border border-white/10 bg-[#0b1019] text-[#9eb0c7] hover:text-white'
              }`}
            >
              Todos ({grouped.total})
            </button>
            {availableSections.map((sec) => {
              const Icon = sec.icon;
              const isSelected = activeCategory === sec.key;
              return (
                <button
                  key={sec.key}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => setActiveCategory(sec.key)}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                    isSelected
                      ? 'bg-[#eab56b] text-[#140e06]'
                      : 'border border-white/10 bg-[#0b1019] text-[#9eb0c7] hover:text-white'
                  }`}
                >
                  <Icon
                    className={`h-3.5 w-3.5 ${isSelected ? 'text-[#140e06]' : sec.accent}`}
                    aria-hidden="true"
                  />
                  <span>
                    {sec.label} ({sec.items.length})
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {grouped.total === 0 ? (
        <div className="rounded-2xl border border-white/[0.07] bg-[#111824] p-12 text-center">
          <h2 className="font-display text-lg font-semibold text-white">
            Nenhuma outra obra com essa tag na sua biblioteca
          </h2>
          <p className="mt-2 text-sm text-[#9eb0c7]">
            Sincronize mais títulos ou limpe o filtro para continuar navegando.
          </p>
        </div>
      ) : (
        <div className="space-y-8">
          {visibleSections.map((sec) => {
            const Icon = sec.icon;
            return (
              <section key={sec.key} className="space-y-3">
                <div className="flex flex-wrap items-center gap-2 border-b border-white/[0.07] pb-2">
                  <Icon className={`h-4 w-4 ${sec.accent}`} aria-hidden="true" />
                  <h2 className="font-display text-base font-semibold text-white">{sec.label}</h2>
                  <span className="tabular-nums text-xs text-[#8d9fb6]">({sec.items.length})</span>
                </div>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
                  {sec.items.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={item.onClick}
                      className="group flex flex-col overflow-hidden rounded-xl border border-white/[0.07] bg-[#111824] text-left transition hover:border-[#eab56b]/50"
                    >
                      <div className="relative aspect-[2/3] w-full overflow-hidden bg-[#0c121c]">
                        <MediaImage
                          src={item.coverUrl}
                          alt={item.title}
                          title={item.title}
                          kind={item.imageKind}
                          className="transition-transform duration-300 group-hover:scale-[1.03]"
                        />
                        {item.sourceBadge && (
                          <span
                            className={`absolute left-2 top-2 rounded-md px-2 py-0.5 text-[10px] font-semibold backdrop-blur-sm ${
                              item.sourceBadge === 'Na biblioteca'
                                ? 'bg-emerald-500/85 text-[#041b12]'
                                : 'bg-[#090d14]/85 text-[#cbd5e1] border border-white/15'
                            }`}
                          >
                            {item.sourceBadge}
                          </span>
                        )}
                      </div>
                      <div className="flex flex-1 flex-col justify-between gap-1 p-3">
                        <div>
                          <h3 className="line-clamp-2 font-display text-sm font-semibold text-white group-hover:text-[#eab56b]">
                            {item.title}
                          </h3>
                          <p className="mt-0.5 truncate text-[11px] text-[#8d9fb6]">
                            {item.subtitle}
                          </p>
                        </div>
                        {item.scoreLabel && (
                          <span className="tabular-nums text-xs font-semibold text-[#eab56b]">
                            {item.scoreLabel}
                          </span>
                        )}
                      </div>
                    </button>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
