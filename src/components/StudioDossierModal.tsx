import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Building2,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Loader2,
  Search,
  X,
} from 'lucide-react';
import {
  fetchAniListStudioCatalog,
  type AniListStudioCatalogResult,
} from '@/src/lib/anilist';
import {
  buildStudioPortfolioSummary,
  type StudioDossierTarget,
  type StudioPortfolioMediaKind,
  type StudioPortfolioWork,
} from '@/src/lib/mediaHelpers';
import type {
  AnimeCoverCacheItem,
  AnimeSeriesGroup,
  AnimeSeriesMetadata,
  ComicEntry,
  LibraryEntry,
  TmdbCoverCacheItem,
  TmdbMediaType,
} from '@/src/types/atlas';

export type { StudioDossierTarget } from '@/src/lib/mediaHelpers';

interface StudioDossierModalProps {
  studio: StudioDossierTarget | null;
  onClose: () => void;
  animeEntries: LibraryEntry[];
  comicsEntries?: ComicEntry[];
  animeGroups?: AnimeSeriesGroup[];
  seriesGroups?: AnimeSeriesGroup[];
  movieGroups?: AnimeSeriesGroup[];
  animeMetadata?: Record<string, AnimeSeriesMetadata>;
  animeCoverCache?: Record<string, AnimeCoverCacheItem>;
  tmdbCoverCache?: Record<string, TmdbCoverCacheItem>;
  aliases?: Record<string, string>;
  animeRatings?: Record<string, Record<string, number>>;
  onOpenAnimeAniList?: (anilistId: number, fromStudio?: StudioDossierTarget) => void;
  onOpenAnimeSeries?: (seriesId: string, fromStudio?: StudioDossierTarget) => void;
  onOpenTmdb?: (tmdbId: number, mediaType: TmdbMediaType, fromStudio?: StudioDossierTarget) => void;
  onOpenComic?: (comicId: string, fromStudio?: StudioDossierTarget) => void;
  variant?: 'modal' | 'page';
}

const ITEMS_PER_PAGE = 12;

type KindFilter = 'ALL' | StudioPortfolioMediaKind;
type ModalSortMode = 'completed' | 'recent' | 'personal' | 'year' | 'alpha';

const KIND_LABELS: Record<StudioPortfolioMediaKind, string> = {
  ANIME: 'Anime',
  TV: 'Série',
  MOVIE: 'Filme',
  COMIC: 'Quadrinho',
};

const KIND_PLURAL_LABELS: Record<StudioPortfolioMediaKind, string> = {
  ANIME: 'Animes',
  TV: 'Séries',
  MOVIE: 'Filmes',
  COMIC: 'Quadrinhos',
};

function resolveEyebrowLabel(target: StudioDossierTarget, byKind: Record<StudioPortfolioMediaKind, number>): string {
  if (target.kind === 'network') return 'Emissora / Rede';
  if (target.kind === 'publisher') return 'Editora';
  if (target.kind === 'production') return 'Produtora / Estúdio';
  if (target.kind === 'studio') return 'Estúdio de animação';
  const activeKinds = (Object.keys(byKind) as StudioPortfolioMediaKind[]).filter((k) => byKind[k] > 0);
  if (activeKinds.length === 1) {
    if (activeKinds[0] === 'ANIME') return 'Estúdio de animação';
    if (activeKinds[0] === 'TV') return 'Emissora / Produtora';
    if (activeKinds[0] === 'MOVIE') return 'Estúdio / Produtora';
    if (activeKinds[0] === 'COMIC') return 'Editora';
  }
  return 'Estúdio / Produtora';
}

export default function StudioDossierModal({
  studio,
  onClose,
  animeEntries,
  comicsEntries = [],
  animeGroups = [],
  seriesGroups = [],
  movieGroups = [],
  animeMetadata = {},
  animeCoverCache = {},
  tmdbCoverCache = {},
  aliases = {},
  animeRatings = {},
  onOpenAnimeAniList,
  onOpenAnimeSeries,
  onOpenTmdb,
  onOpenComic,
  variant = 'modal',
}: StudioDossierModalProps) {
  const [scopeMode, setScopeMode] = useState<'collection' | 'catalog'>('collection');
  const [catalogData, setCatalogData] = useState<AniListStudioCatalogResult | null>(null);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogPage, setCatalogPage] = useState(1);
  const [kindFilter, setKindFilter] = useState<KindFilter>('ALL');
  const [sortMode, setSortMode] = useState<ModalSortMode>('completed');
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(0);

  useEffect(() => {
    if (!studio) return;
    setScopeMode('collection');
    setCatalogData(null);
    setCatalogPage(1);
    setKindFilter('ALL');
    setSortMode('completed');
    setSearchQuery('');
    setPage(0);
  }, [studio?.name, studio?.kind]);

  useEffect(() => {
    if (!studio || scopeMode !== 'catalog') return;
    let cancelled = false;
    setCatalogLoading(true);
    fetchAniListStudioCatalog(studio.name, catalogPage, 24)
      .then((res) => {
        if (!cancelled) setCatalogData(res);
      })
      .catch(() => {
        if (!cancelled) setCatalogData(null);
      })
      .finally(() => {
        if (!cancelled) setCatalogLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [studio, scopeMode, catalogPage]);

  useEffect(() => {
    if (!studio) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [studio, onClose]);

  const summary = useMemo(() => {
    if (!studio?.name?.trim()) {
      return {
        name: '',
        normalizedKey: '',
        works: [] as StudioPortfolioWork[],
        totalCount: 0,
        completedCount: 0,
        inProgressCount: 0,
        avgPersonalScore: null as number | null,
        byKind: { ANIME: 0, TV: 0, MOVIE: 0, COMIC: 0 } as Record<StudioPortfolioMediaKind, number>,
        relatedNames: [] as string[],
      };
    }
    return buildStudioPortfolioSummary({
      studioName: studio.name,
      animeEntries,
      comicsEntries,
      animeGroups,
      seriesGroups,
      movieGroups,
      animeMetadata,
      animeCoverCache,
      tmdbCoverCache,
      aliases,
      animeRatings,
    });
  }, [
    studio,
    animeEntries,
    comicsEntries,
    animeGroups,
    seriesGroups,
    movieGroups,
    animeMetadata,
    animeCoverCache,
    tmdbCoverCache,
    aliases,
    animeRatings,
  ]);

  const filteredWorks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = summary.works.filter((w) => {
      if (kindFilter !== 'ALL' && w.kind !== kindFilter) return false;
      if (!q) return true;
      return (
        w.title.toLowerCase().includes(q) ||
        w.studios.some((s) => s.toLowerCase().includes(q)) ||
        (w.year ? String(w.year).includes(q) : false)
      );
    });
    return [...list].sort((a, b) => {
      if (sortMode === 'alpha') return a.title.localeCompare(b.title, 'pt-BR');
      if (sortMode === 'year') {
        return (b.year || 0) - (a.year || 0) || a.title.localeCompare(b.title, 'pt-BR');
      }
      if (sortMode === 'personal') {
        const sa = a.personalScore ?? a.publicScore ?? -1;
        const sb = b.personalScore ?? b.publicScore ?? -1;
        return sb - sa || a.title.localeCompare(b.title, 'pt-BR');
      }
      if (sortMode === 'recent') {
        return (
          b.latestActivityTs - a.latestActivityTs ||
          Number(b.completed) - Number(a.completed) ||
          (b.year || 0) - (a.year || 0) ||
          a.title.localeCompare(b.title, 'pt-BR')
        );
      }
      // Default: 'completed' — CONCLUÍDO first, then in progress, then year/activity
      return (
        Number(b.completed) - Number(a.completed) ||
        Number(b.inProgress) - Number(a.inProgress) ||
        b.latestActivityTs - a.latestActivityTs ||
        (b.year || 0) - (a.year || 0) ||
        a.title.localeCompare(b.title, 'pt-BR')
      );
    });
  }, [summary.works, kindFilter, searchQuery, sortMode]);

  useEffect(() => {
    setPage(0);
  }, [kindFilter, searchQuery, sortMode]);

  if (!studio) return null;

  const totalPages = Math.max(1, Math.ceil(filteredWorks.length / ITEMS_PER_PAGE));
  const safePage = Math.min(page, totalPages - 1);
  const visibleWorks = filteredWorks.slice(
    safePage * ITEMS_PER_PAGE,
    (safePage + 1) * ITEMS_PER_PAGE,
  );

  const availableKindTabs: Array<{ key: KindFilter; label: string }> = [
    { key: 'ALL', label: `Todos (${summary.totalCount})` },
    ...(['ANIME', 'TV', 'MOVIE', 'COMIC'] as StudioPortfolioMediaKind[])
      .filter((k) => summary.byKind[k] > 0)
      .map((k) => ({ key: k, label: `${KIND_PLURAL_LABELS[k]} (${summary.byKind[k]})` })),
  ];

  const canOpenWork = (work: StudioPortfolioWork): boolean => {
    if (work.kind === 'COMIC') return Boolean(work.comicId && onOpenComic);
    if (work.seriesId && onOpenAnimeSeries) return true;
    if (work.anilistId && onOpenAnimeAniList) return true;
    if (work.tmdbId && work.tmdbMediaType && onOpenTmdb) return true;
    return false;
  };

  const handleOpenWork = (work: StudioPortfolioWork) => {
    if (!studio) return;
    if (work.kind === 'COMIC' && work.comicId && onOpenComic) {
      onClose();
      onOpenComic(work.comicId, studio);
      return;
    }
    if (work.seriesId && onOpenAnimeSeries) {
      onClose();
      onOpenAnimeSeries(work.seriesId, studio);
      return;
    }
    if (work.anilistId && onOpenAnimeAniList) {
      onClose();
      onOpenAnimeAniList(work.anilistId, studio);
      return;
    }
    if (work.tmdbId && work.tmdbMediaType && onOpenTmdb) {
      onClose();
      onOpenTmdb(work.tmdbId, work.tmdbMediaType, studio);
    }
  };

  const innerContent = (
      <div
        className={
          variant === 'page'
            ? 'relative w-full rounded-2xl border border-white/[0.08] bg-[#0d1420] shadow-lg'
            : 'relative max-h-[88vh] w-full max-w-4xl overflow-y-auto rounded-2xl border border-white/[0.1] bg-[#0d1420] shadow-2xl'
        }
        onClick={(e) => e.stopPropagation()}
      >
        {variant === 'page' ? (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] px-4 py-3 sm:px-6 md:px-8">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#111927] px-3 py-1.5 text-xs font-semibold text-white transition hover:border-[#eab56b]/50"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              Voltar
            </button>
            {catalogData?.siteUrl && (
              <a
                href={catalogData.siteUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-xs font-medium text-[#9eb0c7] hover:text-white"
              >
                AniList
                <ExternalLink className="h-3 w-3" aria-hidden="true" />
              </a>
            )}
          </div>
        ) : (
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar janela de estúdio"
            className="absolute right-4 top-4 z-10 flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-[#111927] text-[#9eb0c7] transition hover:border-white/25 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        )}

        <div className="p-6 md:p-8">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
            <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-[#111927] text-[#eab56b]">
              <Building2 className="h-7 w-7" aria-hidden="true" />
            </div>

            <div className="min-w-0 flex-1 pr-8">
              <div className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#8d9fb6]">
                {resolveEyebrowLabel(studio, summary.byKind)}
              </div>
              <h2 className="mt-1 font-display text-2xl font-bold leading-tight text-white">
                {studio.name}
              </h2>

              <div className="mt-3 flex flex-wrap items-center gap-2">
                <span className="rounded-md border border-white/10 bg-[#111927] px-2.5 py-0.5 font-mono text-[10px] uppercase tracking-[0.06em] text-[#cbd5e1]">
                  {summary.completedCount} concluídos · {summary.inProgressCount} em andamento · {summary.totalCount} no catálogo
                </span>
                {summary.avgPersonalScore !== null && (
                  <span className="rounded-md border border-amber-500/35 bg-amber-500/10 px-2.5 py-0.5 font-mono text-[10px] uppercase tracking-[0.06em] text-amber-300">
                    Média pessoal {summary.avgPersonalScore.toFixed(1)}
                  </span>
                )}
              </div>

              {summary.relatedNames.length > 0 && (
                <p className="mt-2 text-xs text-[#8d9fb6]">
                  Também agrupado: {summary.relatedNames.join(' · ')}
                </p>
              )}
            </div>
          </div>

          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.08] pt-4">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-lg border border-white/10 bg-[#111927] p-0.5" role="tablist" aria-label="Escopo do estúdio">
                <button
                  type="button"
                  role="tab"
                  aria-selected={scopeMode === 'collection'}
                  onClick={() => setScopeMode('collection')}
                  className={`rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                    scopeMode === 'collection' ? 'bg-[#eab56b] text-[#140e06]' : 'text-[#9eb0c7] hover:text-white'
                  }`}
                >
                  Na minha coleção ({summary.totalCount})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={scopeMode === 'catalog'}
                  onClick={() => setScopeMode('catalog')}
                  className={`rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                    scopeMode === 'catalog' ? 'bg-[#eab56b] text-[#140e06]' : 'text-[#9eb0c7] hover:text-white'
                  }`}
                >
                  Catálogo completo{catalogData?.total ? ` (${catalogData.total})` : ''}
                </button>
              </div>
              {scopeMode === 'collection' && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {availableKindTabs.map((tab) => (
                    <button
                      key={tab.key}
                      type="button"
                      onClick={() => setKindFilter(tab.key)}
                      className={`rounded-md border px-2.5 py-1 text-xs font-medium transition ${
                        kindFilter === tab.key
                          ? 'border-[#eab56b] bg-[#eab56b]/15 text-[#f4cb8d]'
                          : 'border-white/10 bg-[#111927] text-[#9eb0c7] hover:border-white/25 hover:text-white'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {summary.works.length > 8 && (
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#7c8da5]" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filtrar obras..."
                    aria-label="Filtrar obras deste estúdio"
                    className="w-40 rounded-md border border-white/10 bg-[#111927] py-1 pl-8 pr-2.5 text-xs text-white outline-none placeholder:text-[#6d8099] focus:border-[#eab56b]/60"
                  />
                </div>
              )}
              <select
                aria-label="Ordenar obras do estúdio"
                value={sortMode}
                onChange={(e) => setSortMode(e.target.value as ModalSortMode)}
                className="rounded-md border border-white/10 bg-[#111927] px-2.5 py-1 text-xs text-white focus:border-[#eab56b]/60 focus:outline-none"
              >
                <option value="completed">Concluídos primeiro</option>
                <option value="recent">Mais recentes</option>
                <option value="personal">Melhor nota</option>
                <option value="year">Ano de lançamento</option>
                <option value="alpha">Ordem A–Z</option>
              </select>
            </div>
          </div>

          <div className="mt-5">
            {scopeMode === 'catalog' ? (
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#8d9fb6]">
                    Catálogo completo (AniList)
                  </h3>
                  {(catalogPage > 1 || catalogData?.hasNextPage) && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={catalogPage <= 1 || catalogLoading}
                        onClick={() => setCatalogPage((p) => Math.max(1, p - 1))}
                        aria-label="Página anterior"
                        className="flex h-7 w-7 items-center justify-center rounded-md border border-white/10 bg-[#111927] text-white transition hover:border-white/25 disabled:cursor-not-allowed disabled:opacity-35"
                      >
                        <ChevronLeft className="h-4 w-4" />
                      </button>
                      <span className="font-mono text-[10px] text-[#8d9fb6]">Pág. {catalogPage}</span>
                      <button
                        type="button"
                        disabled={!catalogData?.hasNextPage || catalogLoading}
                        onClick={() => setCatalogPage((p) => p + 1)}
                        aria-label="Próxima página"
                        className="flex h-7 w-7 items-center justify-center rounded-md border border-white/10 bg-[#111927] text-white transition hover:border-white/25 disabled:cursor-not-allowed disabled:opacity-35"
                      >
                        <ChevronRight className="h-4 w-4" />
                      </button>
                    </div>
                  )}
                </div>
                {catalogLoading ? (
                  <div className="mt-4 flex items-center gap-2 text-xs text-[#8d9fb6]">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Carregando catálogo completo via AniList…
                  </div>
                ) : !catalogData?.items.length ? (
                  <p className="mt-4 rounded-lg border border-white/[0.08] bg-[#111927] p-4 text-xs text-[#8d9fb6]">
                    Nenhum resultado encontrado para este estúdio no catálogo completo do AniList.
                  </p>
                ) : (
                  <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
                    {[...catalogData.items]
                      .sort((a, b) => {
                        const ea = animeEntries.find((e) => e.media.id === a.id);
                        const eb = animeEntries.find((e) => e.media.id === b.id);
                        const ca = ea?.status === 'COMPLETED' ? 2 : ea ? 1 : 0;
                        const cb = eb?.status === 'COMPLETED' ? 2 : eb ? 1 : 0;
                        return cb - ca;
                      })
                      .map((item) => {
                        const libEntry = animeEntries.find((e) => e.media.id === item.id);
                        const isCompleted = libEntry?.status === 'COMPLETED';
                        const inCollection = Boolean(libEntry);
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => {
                              if (onOpenAnimeAniList && studio) {
                                onClose();
                                onOpenAnimeAniList(item.id, studio);
                              }
                            }}
                            className="group text-left transition hover:opacity-95"
                          >
                            <div className="relative aspect-[2/3] w-full overflow-hidden rounded-lg border border-white/[0.08] bg-[#090d14]">
                              {item.coverUrl ? (
                                <img
                                  src={item.coverUrl}
                                  alt={item.title}
                                  className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                                  loading="lazy"
                                />
                              ) : (
                                <div className="flex h-full items-center justify-center px-2 text-center font-mono text-[10px] text-[#7c8da5]">
                                  Sem capa
                                </div>
                              )}
                              {inCollection && (
                                <span
                                  className={`absolute left-1.5 top-1.5 rounded border px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase tracking-[0.04em] ${
                                    isCompleted
                                      ? 'border-emerald-500/50 bg-emerald-950/90 text-emerald-200'
                                      : 'border-amber-500/45 bg-[#090d14]/85 text-amber-200'
                                  }`}
                                >
                                  {isCompleted ? 'Concluído' : 'Na coleção'}
                                </span>
                              )}
                            </div>
                            <div className="mt-1.5 truncate text-xs font-semibold text-white">{item.title}</div>
                            <div className="truncate font-mono text-[10px] text-[#8d9fb6]">
                              {[item.format, item.year, item.averageScore ? `${item.averageScore}%` : null]
                                .filter(Boolean)
                                .join(' · ')}
                            </div>
                          </button>
                        );
                      })}
                  </div>
                )}
              </div>
            ) : (
              <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#8d9fb6]">
                Obras no seu catálogo ({filteredWorks.length})
              </h3>
              {totalPages > 1 && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={safePage === 0}
                    onClick={() => setPage((p) => Math.max(0, p - 1))}
                    aria-label="Página anterior"
                    className="flex h-7 w-7 items-center justify-center rounded-md border border-white/10 bg-[#111927] text-white transition hover:border-white/25 disabled:cursor-not-allowed disabled:opacity-35"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <span className="font-mono text-[10px] text-[#8d9fb6]">
                    {safePage + 1}/{totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={safePage >= totalPages - 1}
                    onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                    aria-label="Próxima página"
                    className="flex h-7 w-7 items-center justify-center rounded-md border border-white/10 bg-[#111927] text-white transition hover:border-white/25 disabled:cursor-not-allowed disabled:opacity-35"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              )}
            </div>

            {visibleWorks.length === 0 ? (
              <p className="mt-4 rounded-lg border border-white/[0.08] bg-[#111927] p-4 text-xs text-[#8d9fb6]">
                Nenhum resultado encontrado para este estúdio no seu catálogo local com os filtros atuais.
              </p>
            ) : (
              <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
                {visibleWorks.map((work) => {
                  const openable = canOpenWork(work);
                  const scoreBadge =
                    work.personalScore !== null
                      ? `Nota ${work.personalScore.toFixed(1)}`
                      : work.publicScore !== null
                        ? `${work.publicScore.toFixed(1)}`
                        : null;
                  const cardBody = (
                    <>
                      <div className="relative aspect-[2/3] w-full overflow-hidden rounded-lg border border-white/[0.08] bg-[#090d14]">
                        {work.coverUrl ? (
                          <img
                            src={work.coverUrl}
                            alt={work.title}
                            className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                            loading="lazy"
                          />
                        ) : (
                          <div className="flex h-full items-center justify-center px-2 text-center font-mono text-[10px] text-[#7c8da5]">
                            Sem capa
                          </div>
                        )}
                        <span
                          className={`absolute left-1.5 top-1.5 rounded border px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase tracking-[0.04em] ${
                            work.completed
                              ? 'border-emerald-500/50 bg-emerald-950/90 text-emerald-200'
                              : work.inProgress
                                ? 'border-amber-500/45 bg-[#090d14]/85 text-amber-200'
                                : 'border-white/15 bg-[#090d14]/85 text-[#cbd5e1]'
                          }`}
                        >
                          {work.completed ? 'Concluído' : work.inProgress ? 'Em andamento' : 'No catálogo'}
                        </span>
                      </div>
                      <div className="mt-1.5 truncate text-xs font-semibold text-white">
                        {work.title}
                      </div>
                      <div className="truncate font-mono text-[10px] text-[#8d9fb6]">
                        {[KIND_LABELS[work.kind], work.year, work.roleLabel, scoreBadge]
                          .filter(Boolean)
                          .join(' · ')}
                      </div>
                    </>
                  );

                  if (openable) {
                    return (
                      <button
                        key={work.key}
                        type="button"
                        onClick={() => handleOpenWork(work)}
                        className="group text-left transition hover:opacity-95"
                      >
                        {cardBody}
                      </button>
                    );
                  }
                  return (
                    <div key={work.key} className="group text-left">
                      {cardBody}
                    </div>
                  );
                })}
              </div>
            )}
              </>
            )}
          </div>
        </div>
      </div>
  );

  if (variant === 'page') {
    return (
      <div className="w-full" data-page="studio-dossier" aria-label={`Catálogo de ${studio.name}`}>
        {innerContent}
      </div>
    );
  }

  return (
    <div
      className="fixed inset-0 z-[92] flex items-center justify-center bg-black/75 p-2 backdrop-blur-xs sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Catálogo de ${studio.name}`}
      data-modal="studio-dossier"
      onClick={onClose}
    >
      {innerContent}
    </div>
  );
}
