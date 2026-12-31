import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Clock,
  Columns3,
  LayoutGrid,
  List,
  RefreshCw,
  Rows3,
  SlidersHorizontal,
} from 'lucide-react';
import { BannerHeader, type BannerOption } from '@/src/components/BannerHeader';
import { MediaImage } from '@/src/components/MediaImage';
import { ProgressBar } from '@/src/components/ProgressBar';
import {
  consumePendingScrollRestore,
  readWorkspaceViewState,
  saveWorkspaceViewState,
  scheduleWindowScrollRestore,
} from '@/src/lib/viewState';
import {
  applyActivityDateOverride,
  buildActivityDateOverrideKeyForManga,
  buildLatestActivityByMediaId,
  classifyMangaOrigin,
  compareByActivityTimestampDesc,
  getCriticalMean,
  getEffectiveActivityTimestamp,
  getEntryFallbackUpdatedTs,
  MANGA_STATUS_LABELS,
  PUBLICATION_FILTER_OPTIONS,
  publicationLabel,
  resolveCoverUrl,
  resolveCreators,
  resolveEffectivePublicationStatus,
  resolveMediaTitle,
  translateGenre,
  translateTag,
} from '@/src/lib/mediaHelpers';
import { collator, computeMangaProgress, matchesSearch } from '@/src/lib/progress';
import {
  compareOptionalNumberDesc,
  normalizeSortKey,
  SORT_OPTION_LABELS,
  type CanonicalSortKey,
} from '@/src/lib/sortHelpers';
import type {
  ActivityDateOverridesMap,
  ActivityItem,
  BannerPreference,
  ChapterReference,
  LayoutMode,
  LibraryEntry,
} from '@/src/types/atlas';

interface MangaWorkspaceProps {
  entries: LibraryEntry[];
  aliases: Record<string, string>;
  chapterRefs: Record<string, number>;
  chapterSources: Record<string, ChapterReference>;
  bannerPref: BannerPreference;
  missingStaffCount?: number;
  activities?: ActivityItem[];
  activityDateOverrides?: ActivityDateOverridesMap;
  mangaRatings?: Record<string, Record<string, number>>;
  onSaveBanner: (pref: BannerPreference) => Promise<void>;
  onUploadBanner: (file: File) => Promise<void>;
  onRefreshChapterSources: () => Promise<void>;
  onRefreshMissingStaff?: () => Promise<void>;
  onOpenManga: (id: number) => void;
  viewStateScope?: string;
}

export const MangaWorkspace = memo(function MangaWorkspace({
  entries,
  aliases,
  chapterRefs,
  chapterSources,
  bannerPref,
  missingStaffCount = 0,
  activities = [],
  activityDateOverrides = {},
  mangaRatings = {},
  onSaveBanner,
  onUploadBanner,
  onRefreshChapterSources,
  onRefreshMissingStaff,
  onOpenManga,
  viewStateScope,
}: MangaWorkspaceProps) {
  const initialViewState = useMemo(
    () => readWorkspaceViewState(viewStateScope, 'mangas'),
    [viewStateScope],
  );
  const initialFilters = initialViewState?.filters ?? {};

  const [layout, setLayout] = useState<LayoutMode>(() => {
    try {
      const saved = localStorage.getItem('manga-atlas-layout');
      if (saved === 'compact' || saved === 'medium' || saved === 'large' || saved === 'list') {
        return saved;
      }
    } catch {
      // ignore storage errors
    }
    return 'large';
  });

  const [query, setQuery] = useState(() =>
    typeof initialFilters.query === 'string' ? initialFilters.query : '',
  );
  const [status, setStatus] = useState(() =>
    typeof initialFilters.status === 'string' ? initialFilters.status : '',
  );
  const [genre, setGenre] = useState(() =>
    typeof initialFilters.genre === 'string' ? initialFilters.genre : '',
  );
  const [format, setFormat] = useState(() =>
    typeof initialFilters.format === 'string' ? initialFilters.format : '',
  );
  const [country, setCountry] = useState(() =>
    typeof initialFilters.country === 'string' ? initialFilters.country : '',
  );
  const [publication, setPublication] = useState(() =>
    typeof initialFilters.publication === 'string' ? initialFilters.publication : '',
  );
  const [tag, setTag] = useState(() =>
    typeof initialFilters.tag === 'string' ? initialFilters.tag : '',
  );
  const [creator, setCreator] = useState(() =>
    typeof initialFilters.creator === 'string' ? initialFilters.creator : '',
  );
  const [year, setYear] = useState(() =>
    typeof initialFilters.year === 'string' ? initialFilters.year : '',
  );
  const [ratingFilter, setRatingFilter] = useState(() =>
    typeof initialFilters.ratingFilter === 'string' ? initialFilters.ratingFilter : '',
  );
  const [sort, setSort] = useState<CanonicalSortKey>(() =>
    normalizeSortKey(initialFilters.sort, 'personal'),
  );
  const [visibleLimit, setVisibleLimit] = useState(() =>
    typeof initialViewState?.visibleLimit === 'number' && initialViewState.visibleLimit >= 48
      ? initialViewState.visibleLimit
      : 48,
  );
  const [showMoreFilters, setShowMoreFilters] = useState(() =>
    Boolean(initialViewState?.showMoreFilters),
  );

  const [refreshingChapters, setRefreshingChapters] = useState(false);
  const [refreshingStaff, setRefreshingStaff] = useState(false);
  const [chapterStatusMsg, setChapterStatusMsg] = useState('');

  const viewStateRef = useRef({
    filters: {} as Record<string, string | boolean>,
    visibleLimit,
    showMoreFilters,
  });
  viewStateRef.current = {
    filters: {
      query,
      status,
      genre,
      format,
      country,
      publication,
      tag,
      creator,
      year,
      ratingFilter,
      sort,
    },
    visibleLimit,
    showMoreFilters,
  };

  useEffect(() => {
    if (!viewStateScope) return;
    saveWorkspaceViewState(viewStateScope, 'mangas', {
      filters: viewStateRef.current.filters,
      visibleLimit,
      showMoreFilters,
    });
  }, [
    viewStateScope,
    query,
    status,
    genre,
    format,
    country,
    publication,
    tag,
    creator,
    year,
    ratingFilter,
    sort,
    visibleLimit,
    showMoreFilters,
  ]);

  useLayoutEffect(() => {
    const pendingY = consumePendingScrollRestore(viewStateScope, 'mangas');
    if (pendingY !== null) {
      return scheduleWindowScrollRestore(pendingY);
    }
    return undefined;
  }, [viewStateScope]);

  useEffect(() => {
    try {
      localStorage.setItem('manga-atlas-layout', layout);
    } catch {
      // ignore
    }
  }, [layout]);

  const mangaMetaById = useMemo(() => {
    const map = new Map<
      number,
      {
        name: string;
        creators: ReturnType<typeof resolveCreators>;
        origin: string;
        effectivePub: string | null;
        pubText: string;
        statusLabel: string;
        yearStr: string;
      }
    >();
    for (const e of entries) {
      const m = e.media;
      const effectivePub = resolveEffectivePublicationStatus(m, chapterSources[String(m.id)]);
      map.set(m.id, {
        name: resolveMediaTitle(m, aliases),
        creators: resolveCreators(m),
        origin: classifyMangaOrigin(m),
        effectivePub,
        pubText: publicationLabel(effectivePub),
        statusLabel: MANGA_STATUS_LABELS[e.status || ''] || e.status || '',
        yearStr: String(m.startDate?.year || ''),
      });
    }
    return map;
  }, [entries, aliases, chapterSources]);

  const latestActivityByMediaId = useMemo(
    () => buildLatestActivityByMediaId(activities),
    [activities],
  );

  const activityTsByMediaId = useMemo(() => {
    const map = new Map<number, number>();
    for (const e of entries) {
      const baseTs = getEffectiveActivityTimestamp({ entry: e, latestActivityByMediaId });
      const override = activityDateOverrides[buildActivityDateOverrideKeyForManga(e.media.id)];
      map.set(e.media.id, applyActivityDateOverride({ baseTs, override }).ts);
    }
    return map;
  }, [entries, latestActivityByMediaId, activityDateOverrides]);

  const filterOptions = useMemo(() => {
    const sortAlpha = (arr: string[]) =>
      [...new Set(arr.filter(Boolean))].sort((a, b) => collator.compare(a, b));
    const observedPubs: string[] = [];
    const statusesRaw: string[] = [];
    const genresRaw: string[] = [];
    const formatsRaw: string[] = [];
    const countriesRaw: string[] = [];
    const tagsRaw: string[] = [];
    const creatorsRaw: string[] = [];
    const yearsSet = new Set<string>();

    for (const e of entries) {
      const m = e.media;
      const meta = mangaMetaById.get(m.id)!;
      observedPubs.push(meta.pubText);
      statusesRaw.push(meta.statusLabel);
      if (m.genres?.length) for (const g of m.genres) genresRaw.push(g);
      formatsRaw.push(m.format || 'Não informado');
      countriesRaw.push(meta.origin);
      if (m.tags?.length) for (const t of m.tags) tagsRaw.push(t.name);
      if (meta.creators.names.length) for (const c of meta.creators.names) creatorsRaw.push(c);
      if (meta.yearStr) yearsSet.add(meta.yearStr);
    }

    const publications = [
      ...PUBLICATION_FILTER_OPTIONS,
      ...sortAlpha(observedPubs).filter(
        (v) => !(PUBLICATION_FILTER_OPTIONS as readonly string[]).includes(v),
      ),
    ];
    return {
      statuses: sortAlpha(statusesRaw),
      genres: sortAlpha(genresRaw),
      formats: sortAlpha(formatsRaw),
      countries: sortAlpha(countriesRaw),
      publications,
      tags: sortAlpha(tagsRaw),
      creators: sortAlpha(creatorsRaw),
      years: [...yearsSet].sort((a, b) => b.localeCompare(a)),
    };
  }, [entries, mangaMetaById]);

  const filtered = useMemo(() => {
    const hasQuery = Boolean(query.trim());
    const out = entries.filter((e) => {
      const m = e.media;
      const meta = mangaMetaById.get(m.id)!;

      if (status && meta.statusLabel !== status) return false;
      if (genre && !(m.genres || []).includes(genre)) return false;
      if (format && (m.format || 'Não informado') !== format) return false;
      if (country && meta.origin !== country) return false;
      if (publication && meta.pubText !== publication) return false;
      if (tag && !(m.tags || []).some((t) => t.name === tag)) return false;
      if (creator && !meta.creators.names.includes(creator)) return false;
      if (year && meta.yearStr !== year) return false;
      if (ratingFilter) {
        const ratingOk =
          ratingFilter === 'rated'
            ? e.score > 0
            : ratingFilter === 'unrated'
              ? !(e.score > 0)
              : e.score >= Number(ratingFilter);
        if (!ratingOk) return false;
      }

      if (!hasQuery) return true;
      const haystack = [
        meta.name,
        m.title?.english,
        m.title?.romaji,
        m.title?.native,
        ...(m.synonyms || []),
        m.description,
        ...(m.genres || []),
        ...(m.genres || []).map(translateGenre),
        ...(m.tags || []).map((t) => t.name),
        ...(m.tags || []).map((t) => translateTag(t.name)),
        ...meta.creators.names,
        meta.yearStr,
      ];
      return matchesSearch(query, haystack);
    });

    const personalScoreOf = (entry: LibraryEntry): number | null => {
      const crit = getCriticalMean(mangaRatings[String(entry.media.id)]);
      if (crit !== null && crit > 0) return crit;
      return entry.score > 0 ? entry.score : null;
    };

    out.sort((a, b) => {
      const nameA = mangaMetaById.get(a.media.id)?.name || '';
      const nameB = mangaMetaById.get(b.media.id)?.name || '';
      if (sort === 'personal') {
        return compareOptionalNumberDesc(personalScoreOf(a), personalScoreOf(b), nameA, nameB);
      }
      if (sort === 'public') {
        return compareOptionalNumberDesc(a.media.averageScore, b.media.averageScore, nameA, nameB);
      }
      if (sort === 'popular') {
        return compareOptionalNumberDesc(a.media.popularity, b.media.popularity, nameA, nameB);
      }
      if (sort === 'year') {
        return compareOptionalNumberDesc(a.media.startDate?.year, b.media.startDate?.year, nameA, nameB);
      }
      if (sort === 'count') {
        return compareOptionalNumberDesc(a.progress, b.progress, nameA, nameB);
      }
      if (sort === 'recent') {
        return compareByActivityTimestampDesc(
          activityTsByMediaId.get(a.media.id) ?? 0,
          activityTsByMediaId.get(b.media.id) ?? 0,
          a.media.id,
          b.media.id,
          getEntryFallbackUpdatedTs(a),
          getEntryFallbackUpdatedTs(b),
        );
      }
      return collator.compare(nameA, nameB);
    });
    return out;
  }, [
    entries,
    mangaMetaById,
    activityTsByMediaId,
    mangaRatings,
    query,
    status,
    genre,
    format,
    country,
    publication,
    tag,
    creator,
    year,
    ratingFilter,
    sort,
  ]);

  const bannerOptions: BannerOption[] = useMemo(
    () =>
      entries
        .slice()
        .sort((a, b) => (b.score || 0) - (a.score || 0))
        .slice(0, 40)
        .map((e) => ({
          id: String(e.media.id),
          title: mangaMetaById.get(e.media.id)?.name || resolveMediaTitle(e.media, aliases),
          image: e.media.bannerImage || resolveCoverUrl(e.media),
          score: e.score || 0,
        })),
    [entries, mangaMetaById, aliases],
  );

  const { kpis, statusTabs } = useMemo(() => {
    let current = 0;
    let completed = 0;
    let planning = 0;
    let rated = 0;
    const byStatus: Record<string, number> = {};
    for (const e of entries) {
      const st = e.status || '';
      byStatus[st] = (byStatus[st] || 0) + 1;
      if (st === 'CURRENT') current++;
      else if (st === 'COMPLETED') completed++;
      else if (st === 'PLANNING') planning++;
      if (e.score > 0) rated++;
    }
    return {
      kpis: [
        { label: 'Na biblioteca', value: entries.length },
        { label: 'Lendo', value: current },
        { label: 'Concluídos', value: completed },
        { label: 'Planejados', value: planning },
        { label: 'Avaliados', value: rated },
      ],
      statusTabs: [
        { value: '', label: `Todos (${entries.length})` },
        ...Object.entries(MANGA_STATUS_LABELS)
          .map(([code, label]) => ({
            value: label,
            label: `${label} (${byStatus[code] || 0})`,
            count: byStatus[code] || 0,
          }))
          .filter((x) => x.count > 0),
      ],
    };
  }, [entries]);

  function resetFilters() {
    setQuery('');
    setStatus('');
    setGenre('');
    setFormat('');
    setCountry('');
    setPublication('');
    setTag('');
    setCreator('');
    setYear('');
    setRatingFilter('');
    setVisibleLimit(48);
  }

  return (
    <div className="space-y-6">
      {/* Standardized KPI Summary Strip */}
      <section
        data-section="mangas-summary"
        className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5"
      >
        {kpis.map((k, idx) => (
          <div
            key={k.label}
            className="rounded-2xl border border-white/[0.07] bg-[#111824] px-4 py-3.5"
          >
            <div className="text-[11px] font-medium uppercase tracking-wider text-[#8d9fb6]">
              {k.label}
            </div>
            <div
              className={`mt-1 tabular-nums text-2xl font-bold ${
                idx === 1
                  ? 'text-[#eab56b]'
                  : idx === 2
                    ? 'text-emerald-300'
                    : idx === 3
                      ? 'text-sky-300'
                      : 'text-white'
              }`}
            >
              {k.value}
            </div>
          </div>
        ))}
      </section>

      <div className="flex flex-wrap items-center justify-end gap-4 border-b border-white/[0.07] pb-4">

        <div className="flex flex-wrap items-center gap-2">
          {missingStaffCount > 0 && onRefreshMissingStaff && (
            <button
              type="button"
              disabled={refreshingStaff}
              onClick={async () => {
                setRefreshingStaff(true);
                setChapterStatusMsg('Consultando autor e artista no AniList…');
                try {
                  await onRefreshMissingStaff();
                  setChapterStatusMsg('');
                } catch (err) {
                  setChapterStatusMsg(err instanceof Error ? err.message : 'Erro ao atualizar autoria.');
                } finally {
                  setRefreshingStaff(false);
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#eab56b]/35 bg-[#161e2e] px-3 py-1.5 text-xs font-medium text-[#eab56b] transition hover:bg-[#1e2940] disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${refreshingStaff ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              Completar autoria ({missingStaffCount})
            </button>
          )}

          <button
            type="button"
            disabled={refreshingChapters}
            onClick={async () => {
              setRefreshingChapters(true);
              setChapterStatusMsg('Consultando referências…');
              try {
                await onRefreshChapterSources();
                setChapterStatusMsg('Referências atualizadas.');
              } catch (err) {
                setChapterStatusMsg(err instanceof Error ? err.message : 'Erro ao atualizar.');
              } finally {
                setRefreshingChapters(false);
              }
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#111824] px-3 py-1.5 text-xs font-medium text-[#d7e0ec] transition hover:border-[#eab56b]/50 disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${refreshingChapters ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            Atualizar capítulos publicados
          </button>
        </div>
      </div>

      {/* Streamlined Filter Bar */}
      <section className="space-y-3 rounded-2xl border border-white/[0.07] bg-[#111824] p-4 sm:p-5">
        {/* 1-click Status Tabs */}
        <div className="flex flex-wrap gap-1.5">
          {statusTabs.map((tab) => (
            <button
              key={tab.value || 'all'}
              type="button"
              onClick={() => {
                setStatus(tab.value);
                setVisibleLimit(48);
              }}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                status === tab.value
                  ? 'bg-[#eab56b] text-[#140e06]'
                  : 'border border-white/10 bg-[#0b1019] text-[#9eb0c7] hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Primary Search + Sort + Toggle Advanced + Layout */}
        <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center">
          <input
            type="search"
            aria-label="Buscar mangás"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setVisibleLimit(48);
            }}
            placeholder="Buscar título, sinônimo, autor, gênero ou tag…"
            className="flex-1 rounded-lg border border-white/10 bg-[#090d14] px-3.5 py-2 text-xs text-white placeholder-[#687991] outline-none focus:border-[#eab56b]"
          />

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Ordenar mangás"
              value={sort}
              onChange={(e) => setSort(normalizeSortKey(e.target.value, 'personal'))}
              className="rounded-lg border border-white/10 bg-[#090d14] px-3 py-2 text-xs text-white"
            >
              <option value="recent">{SORT_OPTION_LABELS.manga.recent}</option>
              <option value="personal">{SORT_OPTION_LABELS.manga.personal}</option>
              <option value="public">{SORT_OPTION_LABELS.manga.public}</option>
              <option value="popular">{SORT_OPTION_LABELS.manga.popular}</option>
              <option value="count">{SORT_OPTION_LABELS.manga.count}</option>
              <option value="year">{SORT_OPTION_LABELS.manga.year}</option>
              <option value="alpha">{SORT_OPTION_LABELS.manga.alpha}</option>
            </select>

            {(() => {
              const activeAdvancedCount = [
                genre,
                country,
                format,
                publication,
                creator,
                year,
                tag,
                ratingFilter,
              ].filter(Boolean).length;
              return (
                <button
                  type="button"
                  aria-expanded={showMoreFilters}
                  onClick={() => setShowMoreFilters((v) => !v)}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition ${
                    showMoreFilters || activeAdvancedCount > 0
                      ? 'border-[#eab56b]/50 bg-[#eab56b]/15 text-[#eab56b]'
                      : 'border-white/10 bg-[#090d14] text-[#cbd5e1] hover:border-white/25'
                  }`}
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Mais filtros</span>
                  {activeAdvancedCount > 0 && (
                    <span className="rounded bg-[#eab56b] px-1.5 py-0.5 text-[10px] font-bold text-[#140e06]">
                      {activeAdvancedCount}
                    </span>
                  )}
                </button>
              );
            })()}
          </div>
        </div>

        {showMoreFilters && (
          <div className="grid grid-cols-2 gap-2.5 border-t border-white/[0.06] pt-3 sm:grid-cols-4">
            <select
              aria-label="Filtrar por gênero"
              value={genre}
              onChange={(e) => setGenre(e.target.value)}
              className="rounded-lg border border-white/10 bg-[#090d14] px-2.5 py-2 text-xs text-white"
            >
              <option value="">Todos os gêneros</option>
              {filterOptions.genres.map((v) => (
                <option key={v} value={v}>
                  {translateGenre(v)}
                </option>
              ))}
            </select>

            <select
              aria-label="Filtrar por origem"
              value={country}
              onChange={(e) => setCountry(e.target.value)}
              className="rounded-lg border border-white/10 bg-[#090d14] px-2.5 py-2 text-xs text-white"
            >
              <option value="">Todas as origens</option>
              {filterOptions.countries.map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>

            <select
              aria-label="Filtrar por formato"
              value={format}
              onChange={(e) => setFormat(e.target.value)}
              className="rounded-lg border border-white/10 bg-[#090d14] px-2.5 py-2 text-xs text-white"
            >
              <option value="">Todos os formatos</option>
              {filterOptions.formats.map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>

            <select
              aria-label="Filtrar por situação da obra"
              value={publication}
              onChange={(e) => setPublication(e.target.value)}
              className="rounded-lg border border-white/10 bg-[#090d14] px-2.5 py-2 text-xs text-white"
            >
              <option value="">Situação da obra</option>
              {filterOptions.publications.map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>

            <select
              aria-label="Filtrar por autor"
              value={creator}
              onChange={(e) => setCreator(e.target.value)}
              className="rounded-lg border border-white/10 bg-[#090d14] px-2.5 py-2 text-xs text-white"
            >
              <option value="">Todos os autores</option>
              {filterOptions.creators.map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>

            <select
              aria-label="Filtrar por ano"
              value={year}
              onChange={(e) => setYear(e.target.value)}
              className="rounded-lg border border-white/10 bg-[#090d14] px-2.5 py-2 text-xs text-white"
            >
              <option value="">Todos os anos</option>
              {filterOptions.years.map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>

            <select
              aria-label="Filtrar por tag"
              value={tag}
              onChange={(e) => setTag(e.target.value)}
              className="rounded-lg border border-white/10 bg-[#090d14] px-2.5 py-2 text-xs text-white"
            >
              <option value="">Todas as tags</option>
              {filterOptions.tags.map((v) => (
                <option key={v} value={v}>
                  {translateTag(v)}
                </option>
              ))}
            </select>

            <select
              aria-label="Filtrar por nota"
              value={ratingFilter}
              onChange={(e) => setRatingFilter(e.target.value)}
              className="rounded-lg border border-white/10 bg-[#090d14] px-2.5 py-2 text-xs text-white"
            >
              <option value="">Qualquer nota</option>
              <option value="rated">Apenas avaliados</option>
              <option value="unrated">Sem avaliação</option>
              <option value="9">Nota ≥ 9</option>
              <option value="8">Nota ≥ 8</option>
              <option value="7">Nota ≥ 7</option>
            </select>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex flex-wrap items-center gap-3">
            <p role="status" className="tabular-nums text-xs text-[#9eb0c7]">
              {filtered.length
                ? `Mostrando ${Math.min(filtered.length, visibleLimit)} de ${filtered.length} obras`
                : 'Nenhum resultado encontrado'}
            </p>

            {(query ||
              status ||
              genre ||
              country ||
              format ||
              publication ||
              creator ||
              year ||
              tag ||
              ratingFilter) && (
              <button
                type="button"
                onClick={resetFilters}
                className="text-xs font-medium text-[#eab56b] hover:underline"
              >
                Limpar filtros
              </button>
            )}
          </div>

          <div
            role="group"
            aria-label="Modo de visualização"
            className="flex flex-wrap items-center gap-1 rounded-lg border border-white/10 bg-[#0c121c] p-1"
          >
            {(
              [
                ['large', 'Grade ampla', 'Ampla', LayoutGrid],
                ['medium', 'Grade média', 'Média', Columns3],
                ['compact', 'Grade compacta', 'Compacta', Rows3],
                ['list', 'Lista', 'Lista', List],
              ] as const
            ).map(([mode, label, shortLabel, Icon]) => (
              <button
                key={mode}
                type="button"
                aria-label={label}
                title={label}
                aria-pressed={layout === mode}
                onClick={() => setLayout(mode)}
                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition ${
                  layout === mode
                    ? 'bg-[#eab56b] font-semibold text-[#140e06]'
                    : 'text-[#8d9fb6] hover:text-white'
                }`}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">{shortLabel}</span>
              </button>
            ))}
          </div>
        </div>

        {chapterStatusMsg && (
          <p role="status" className="text-xs text-[#eab56b]">
            {chapterStatusMsg}
          </p>
        )}
      </section>

      {/* Grid / List */}
      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-white/[0.07] bg-[#111824] p-12 text-center">
          <h3 className="font-display text-lg font-semibold text-white">
            {entries.length ? 'Nenhuma obra corresponde aos filtros' : 'Biblioteca de mangás vazia'}
          </h3>
          <p className="mt-2 text-sm text-[#9eb0c7]">
            {entries.length
              ? 'Tente limpar os filtros para visualizar sua coleção completa.'
              : 'Use o botão Sincronizar no cabeçalho para importar seus mangás do AniList.'}
          </p>
          {entries.length > 0 && (
            <button
              type="button"
              onClick={resetFilters}
              className="mt-4 rounded-lg bg-[#eab56b] px-4 py-2 text-xs font-bold text-[#140e06]"
            >
              Limpar filtros
            </button>
          )}
        </div>
      ) : (
        <div
          data-layout={layout}
          className={
            layout === 'list'
              ? 'grid grid-cols-1 gap-3'
              : layout === 'compact'
                ? 'grid grid-cols-2 gap-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6'
                : layout === 'medium'
                  ? 'grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5'
                  : 'grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4'
          }
        >
          {filtered.slice(0, visibleLimit).map((e) => {
            const m = e.media;
            const meta = mangaMetaById.get(m.id)!;
            const name = meta.name;
            const creators = meta.creators;
            const model = computeMangaProgress(
              e,
              chapterRefs[String(m.id)],
              chapterSources[String(m.id)],
            );
            const primaryScore = e.score > 0 ? e.score.toFixed(1) : '—';

            const effectivePub = meta.effectivePub;
            const pubText = meta.pubText;
            const isHiatus = effectivePub === 'HIATUS';
            const pubToneClass =
              isHiatus
                ? 'text-sky-300'
                : effectivePub === 'FINISHED'
                  ? 'text-emerald-300/90'
                  : effectivePub === 'CANCELLED'
                    ? 'text-rose-300/90'
                    : 'text-[#8d9fb6]';

            const activityTs = activityTsByMediaId.get(m.id) ?? 0;
            const activityDateText =
              activityTs > 0 ? new Date(activityTs * 1000).toLocaleDateString('pt-BR') : '';

            if (layout === 'list') {
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => onOpenManga(m.id)}
                  className="flex items-center gap-4 rounded-xl border border-white/[0.07] bg-[#111824] p-3.5 text-left transition hover:border-[#eab56b]/45"
                >
                  <div className="h-24 w-16 shrink-0 overflow-hidden rounded-lg border border-white/10">
                    <MediaImage src={resolveCoverUrl(m)} alt={name} title={name} />
                  </div>
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <h3 className="truncate font-display text-sm font-semibold text-white">
                        {name}
                      </h3>
                      <span className="tabular-nums text-xs font-semibold text-[#eab56b]">
                        ★ {primaryScore} · AniList {m.averageScore ?? '—'}
                        {activityDateText ? (
                          <span className="font-normal text-[#7c8da5]"> · {activityDateText}</span>
                        ) : null}
                      </span>
                    </div>
                    <p className="flex flex-wrap items-center gap-x-1.5 truncate text-xs text-[#9eb0c7]">
                      <span>
                        {creators.summary} · {classifyMangaOrigin(m)} ·{' '}
                        {m.startDate?.year || 'Ano indisponível'} ·
                      </span>
                      <span className={`inline-flex items-center gap-1 font-medium ${pubToneClass}`}>
                        {isHiatus && <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />}
                        {pubText}
                      </span>
                    </p>
                    <ProgressBar
                      model={model}
                      unit="capítulos lidos"
                      entryStatus={e.status}
                      publicationStatus={effectivePub}
                    />
                  </div>
                </button>
              );
            }

            return (
              <button
                key={m.id}
                type="button"
                onClick={() => onOpenManga(m.id)}
                className="group flex flex-col overflow-hidden rounded-xl border border-white/[0.07] bg-[#111824] text-left transition hover:border-[#eab56b]/50"
              >
                <div className="aspect-[2/3] w-full overflow-hidden bg-[#0c121c]">
                  <MediaImage
                    src={resolveCoverUrl(m)}
                    alt={`Capa de ${name}`}
                    title={name}
                    className="transition-transform duration-300 group-hover:scale-[1.03]"
                  />
                </div>
                <div
                  className={`flex flex-1 flex-col justify-between ${
                    layout === 'medium' ? 'gap-2 p-3' : 'gap-2.5 p-3.5'
                  }`}
                >
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="truncate font-medium text-[#eab56b]">
                        {MANGA_STATUS_LABELS[e.status || ''] || e.status}
                      </span>
                      <span className={`inline-flex shrink-0 items-center gap-1 font-medium ${pubToneClass}`}>
                        {isHiatus && <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />}
                        {pubText}
                      </span>
                    </div>
                    <h3
                      className={`line-clamp-2 font-display font-semibold leading-snug text-white ${
                        layout === 'medium' ? 'text-[13px]' : 'text-sm'
                      }`}
                    >
                      {name}
                    </h3>
                    {(layout === 'large' || layout === 'medium') && (
                      <p className="truncate text-[11px] text-[#8d9fb6]">
                        {creators.hasStaff ? creators.summary : (m.genres || []).slice(0, 3).map(translateGenre).join(' · ') || classifyMangaOrigin(m)}
                      </p>
                    )}
                  </div>

                  <div className="space-y-2">
                    <ProgressBar
                      model={model}
                      unit="capítulos"
                      entryStatus={e.status}
                      publicationStatus={effectivePub}
                      compact={layout === 'compact' || layout === 'medium'}
                    />
                    <div className="tabular-nums flex items-center justify-between border-t border-white/[0.06] pt-2 text-xs">
                      <span className="font-semibold text-[#eab56b]">
                        ★ {primaryScore}{' '}
                        {layout !== 'medium' && layout !== 'compact' && (
                          <span className="font-normal text-[#7c8da5]">nota</span>
                        )}
                      </span>
                      <span className="text-[#9eb0c7]">{m.averageScore ?? '—'}/100</span>
                    </div>
                    {activityDateText ? (
                      <p className="tabular-nums truncate text-[10px] text-[#7c8da5]">
                        {layout === 'compact' ? activityDateText : `Últ. leitura: ${activityDateText}`}
                      </p>
                    ) : null}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {filtered.length > visibleLimit && (
        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() => setVisibleLimit((n) => n + 48)}
            className="flex-1 rounded-xl border border-white/10 bg-[#111824] py-3 text-xs font-semibold text-[#e2e8f0] transition hover:border-[#eab56b]/50"
          >
            Mostrar mais {Math.min(48, filtered.length - visibleLimit)} obras
          </button>
          <button
            type="button"
            onClick={() => setVisibleLimit(filtered.length)}
            className="rounded-xl border border-[#eab56b]/30 bg-[#eab56b]/10 px-5 py-3 text-xs font-semibold text-[#eab56b] transition hover:bg-[#eab56b]/20"
          >
            Mostrar todos ({filtered.length})
          </button>
        </div>
      )}

      {/* Footer category banner for Mangas (per DECISOES_INTERFACE.md) */}
      <BannerHeader
        scope="mangas"
        eyebrow="COLEÇÃO EDITORIAL"
        title="Mangás"
        preference={bannerPref}
        options={bannerOptions}
        onSavePreference={onSaveBanner}
        onUploadFile={onUploadBanner}
      />
    </div>
  );
});
