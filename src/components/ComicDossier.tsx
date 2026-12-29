import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookMarked,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  MapPin,
  Minus,
  Plus,
  RefreshCw,
  Trash2,
  Users,
} from 'lucide-react';
import type {
  AnimeSeriesGroup,
  AtlasReview,
  AtlasUserRole,
  ComicEntry,
  ComicPublicationStatus,
  ComicStatus,
  LibraryEntry,
  ProgressModel,
  TmdbCoverCacheItem,
  TmdbMediaType,
  TmdbSummaryItem,
} from '@/src/types/atlas';
import { inferComicPublicationStatus, stripComicHtml } from '@/src/lib/comicsApi';
import { fetchComicDetailCloud } from '@/src/lib/cloud';
import { isSafeHttpUrl, resolveCoverUrl, resolveTrailerEmbedUrl } from '@/src/lib/mediaHelpers';
import { findCrossMediaAnimeMangaMatches, findCrossMediaTmdbMatches } from '@/src/lib/tmdb';
import { MediaImage } from '@/src/components/MediaImage';
import { ProgressBar } from '@/src/components/ProgressBar';
import { CommunityReviewsPanel } from '@/src/components/CommunityReviewsPanel';

const STATUS_LABELS: Record<ComicStatus, string> = {
  CURRENT: 'Lendo',
  COMPLETED: 'Concluído',
  PLANNING: 'Planejado',
  PAUSED: 'Em pausa',
  DROPPED: 'Abandonado',
};

const PUB_STATUS_LABELS: Record<ComicPublicationStatus, string> = {
  RELEASING: 'Publicando',
  FINISHED: 'Completo',
  HIATUS: 'Em hiato',
  CANCELLED: 'Cancelado',
  UNKNOWN: 'Indefinido',
};

function formatDatePtBr(raw?: string | null): string | null {
  const s = String(raw || '').trim();
  if (!s) return null;
  if (/^\d{4}$/.test(s)) return s;
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  return s;
}

function buildComicProgressModel(comic: ComicEntry): ProgressModel {
  const total = comic.totalIssues && comic.totalIssues > 0 ? comic.totalIssues : null;
  const amount = Number.isFinite(comic.issuesRead) ? Math.max(0, comic.issuesRead) : 0;
  const percent =
    total !== null ? Math.max(0, Math.min(100, Math.round((amount / total) * 100))) : null;
  const complete = comic.status === 'COMPLETED' || (total !== null && amount >= total);
  const caughtUp = total !== null && amount >= total;
  return {
    amount,
    total,
    complete,
    caughtUp,
    percent: complete ? 100 : percent,
  };
}

interface ComicDossierProps {
  comic: ComicEntry;
  readOnly?: boolean;
  currentUserId?: string;
  currentUserRole?: AtlasUserRole;
  preloadedReviews?: AtlasReview[];
  allAnimeEntries?: LibraryEntry[];
  allMangaEntries?: LibraryEntry[];
  comicsEntries?: ComicEntry[];
  seriesGroups?: AnimeSeriesGroup[];
  movieGroups?: AnimeSeriesGroup[];
  tmdbCoverCache?: Record<string, TmdbCoverCacheItem>;
  aliases?: Record<string, string>;
  onOpenAnimeAniList?: (id: number) => void;
  onOpenManga?: (id: number) => void;
  onOpenTmdb?: (tmdbId: number, mediaType: TmdbMediaType, preview?: TmdbSummaryItem) => void;
  onOpenComic?: (comicId: string) => void;
  onBack: () => void;
  onUpdate: (id: string, patch: Partial<ComicEntry>) => Promise<void>;
  onAdjustIssues: (entry: ComicEntry, delta: number) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onNotify?: (text: string, tone?: 'info' | 'error' | 'success') => void;
}

export const ComicDossier: React.FC<ComicDossierProps> = ({
  comic,
  readOnly = false,
  currentUserId,
  currentUserRole,
  preloadedReviews,
  allAnimeEntries = [],
  allMangaEntries = [],
  comicsEntries = [],
  seriesGroups = [],
  movieGroups = [],
  tmdbCoverCache = {},
  aliases = {},
  onOpenAnimeAniList,
  onOpenManga,
  onOpenTmdb,
  onOpenComic,
  onBack,
  onUpdate,
  onAdjustIssues,
  onDelete,
  onNotify,
}) => {
  const [recsPage, setRecsPage] = useState(0);
  const crossMediaRecs = useMemo(() => {
    const terms = [...(comic.genres || []), ...(comic.concepts || [])];
    const animeMangaComics = findCrossMediaAnimeMangaMatches({
      genres: terms,
      title: comic.title,
      overview: comic.description || comic.deck || null,
      keywords: terms,
      animeEntries: allAnimeEntries,
      mangaEntries: allMangaEntries,
      comicsEntries: comicsEntries.filter((c) => c.id !== comic.id),
      aliases,
      limit: 18,
    });
    const tmdbHits = findCrossMediaTmdbMatches({
      genres: terms,
      title: comic.title,
      overview: comic.description || comic.deck || null,
      keywords: terms,
      seriesGroups,
      movieGroups,
      tmdbCoverCache,
      limit: 12,
    });
    return [...animeMangaComics, ...tmdbHits].sort((a, b) => b.score - a.score).slice(0, 24);
  }, [comic, allAnimeEntries, allMangaEntries, comicsEntries, seriesGroups, movieGroups, tmdbCoverCache, aliases]);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [openReviewSignal, setOpenReviewSignal] = useState(0);
  const [trailerInput, setTrailerInput] = useState(comic.trailerUrl || '');
  const [editingTrailer, setEditingTrailer] = useState(false);
  const [showAllTags, setShowAllTags] = useState(false);
  const autoEnrichedIdRef = useRef<string | null>(null);

  useEffect(() => {
    setConfirmDelete(false);
    setTrailerInput(comic.trailerUrl || '');
    setEditingTrailer(false);
    setShowAllTags(false);
  }, [comic.id]);

  const safeCover = comic.coverUrl && isSafeHttpUrl(comic.coverUrl) ? comic.coverUrl : null;
  const safeSiteUrl = comic.siteUrl && isSafeHttpUrl(comic.siteUrl) ? comic.siteUrl : null;
  const pubKey: ComicPublicationStatus = comic.publicationStatus || 'UNKNOWN';
  const progressModel = buildComicProgressModel(comic);
  const tagsList = comic.concepts?.length ? comic.concepts : comic.genres || [];
  const youtubeTrailerSearchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(
    `${comic.title} ${comic.publisher || ''} comic trailer`.trim(),
  )}`;
  const trailerEmbedUrl = useMemo(
    () => resolveTrailerEmbedUrl(null, comic.trailerUrl || null),
    [comic.trailerUrl],
  );

  const staffList = useMemo(() => {
    if (comic.staffCredits && comic.staffCredits.length > 0) return comic.staffCredits;
    const fallback: Array<{ name: string; role: string; roleLabel: string }> = [];
    for (const w of comic.writers || []) {
      fallback.push({ name: w, role: 'writer', roleLabel: 'Roteirista' });
    }
    for (const a of comic.artists || []) {
      fallback.push({ name: a, role: 'artist', roleLabel: 'Artista' });
    }
    return fallback;
  }, [comic.staffCredits, comic.writers, comic.artists]);

  const headlineCreators = useMemo(() => {
    const parts: string[] = [];
    if (comic.writers.length) parts.push(`Roteiro: ${comic.writers.slice(0, 2).join(', ')}`);
    if (comic.artists.length) parts.push(`Arte: ${comic.artists.slice(0, 2).join(', ')}`);
    return parts.join(' · ');
  }, [comic.writers, comic.artists]);

  const handleRefreshFromComicVine = async (silent = false) => {
    if (readOnly || !comic.externalId || comic.source !== 'comicvine' || refreshing) return;
    setRefreshing(true);
    try {
      const { detail, error } = await fetchComicDetailCloud(comic.externalId);
      if (!detail) {
        if (!silent) {
          onNotify?.(error || 'Não foi possível atualizar a ficha do Comic Vine.', 'error');
        }
        return;
      }
      const nextPub: ComicPublicationStatus =
        detail.publicationStatus && detail.publicationStatus !== 'UNKNOWN'
          ? detail.publicationStatus
          : inferComicPublicationStatus(detail.lastIssueDate) !== 'UNKNOWN'
            ? inferComicPublicationStatus(detail.lastIssueDate)
            : pubKey;
      const cleanDesc = stripComicHtml(detail.description);
      const nextConcepts = Array.isArray(detail.concepts) ? detail.concepts : [];
      await onUpdate(comic.id, {
        title: detail.title || comic.title,
        publisher: detail.publisher || comic.publisher,
        year: detail.year ?? comic.year,
        releaseDate: detail.releaseDate ?? comic.releaseDate ?? null,
        lastIssueDate: detail.lastIssueDate ?? comic.lastIssueDate ?? null,
        firstIssue: detail.firstIssue ?? comic.firstIssue ?? null,
        lastIssue: detail.lastIssue ?? comic.lastIssue ?? null,
        totalIssues: detail.totalIssues ?? comic.totalIssues,
        publicationStatus: nextPub,
        coverUrl:
          detail.coverUrl && isSafeHttpUrl(detail.coverUrl) ? detail.coverUrl : comic.coverUrl,
        deck: detail.deck ?? comic.deck ?? null,
        description: cleanDesc || comic.description,
        writers: detail.writers?.length ? detail.writers : comic.writers,
        artists: detail.artists?.length ? detail.artists : comic.artists,
        staffCredits: detail.staffCredits?.length ? detail.staffCredits : comic.staffCredits,
        characters: detail.characters?.length ? detail.characters : comic.characters,
        concepts: nextConcepts.length ? nextConcepts : comic.concepts,
        locations: detail.locations?.length ? detail.locations : comic.locations,
        genres: nextConcepts.length ? nextConcepts.slice(0, 8) : comic.genres,
        siteUrl:
          detail.siteUrl && isSafeHttpUrl(detail.siteUrl) ? detail.siteUrl : comic.siteUrl ?? null,
      });
      if (!silent) {
        onNotify?.('Ficha completa atualizada pelo Comic Vine!', 'success');
      }
    } catch (err) {
      if (!silent) {
        onNotify?.(
          err instanceof Error ? err.message : 'Falha ao consultar o Comic Vine.',
          'error',
        );
      }
    } finally {
      setRefreshing(false);
    }
  };

  // Automatically enrich older imported Comic Vine entries once when opened in owner mode
  useEffect(() => {
    if (readOnly || comic.source !== 'comicvine' || !comic.externalId) return;
    if (autoEnrichedIdRef.current === comic.id) return;
    const isSparse =
      !comic.staffCredits?.length ||
      !comic.lastIssueDate ||
      !comic.description ||
      comic.description.length < 40;
    if (!isSparse) return;
    autoEnrichedIdRef.current = comic.id;
    void handleRefreshFromComicVine(true);
  }, [comic.id, readOnly]);

  const dateRangeText = useMemo(() => {
    const start = formatDatePtBr(comic.releaseDate) || (comic.year ? String(comic.year) : null);
    const end = formatDatePtBr(comic.lastIssueDate);
    if (start && end && start !== end) return `${start} → ${end}`;
    return start || end || null;
  }, [comic.releaseDate, comic.lastIssueDate, comic.year]);

  const catalogLabel =
    comic.source === 'comicvine'
      ? `Comic Vine${comic.externalId ? ` #${comic.externalId}` : ''}`
      : comic.source === 'metron'
        ? 'Metron'
        : 'Cadastro manual';

  const technicalRows = [
    { label: 'Editora', value: comic.publisher || 'Independente' },
    {
      label: 'Total de edições',
      value: comic.totalIssues ? `${comic.totalIssues} edições` : 'Em aberto / Não informado',
    },
    { label: 'Status de publicação', value: PUB_STATUS_LABELS[pubKey] },
    {
      label: 'Início',
      value: formatDatePtBr(comic.releaseDate) || (comic.year ? String(comic.year) : 'Não informado'),
    },
    {
      label: 'Última edição',
      value: formatDatePtBr(comic.lastIssueDate) || 'Não informado',
    },
    { label: 'Catálogo', value: catalogLabel },
    {
      label: 'Roteiro principal',
      value: comic.writers.length ? comic.writers.join(', ') : 'Não informado',
    },
    {
      label: 'Arte principal',
      value: comic.artists.length ? comic.artists.join(', ') : 'Não informado',
    },
  ];

  const handleSaveTrailerUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = trailerInput.trim();
    if (trimmed && !isSafeHttpUrl(trimmed)) {
      onNotify?.('Informe uma URL válida começando com https:// ou http://.', 'error');
      return;
    }
    await onUpdate(comic.id, { trailerUrl: trimmed || null });
    setEditingTrailer(false);
    onNotify?.(trimmed ? 'Link de trailer salvo.' : 'Link de trailer removido.', 'success');
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-[#111824] px-3.5 py-2 text-xs font-medium text-[#d7e0ec] transition hover:border-white/25 hover:text-white"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Voltar para Quadrinhos
        </button>

        {!readOnly && comic.source === 'comicvine' && comic.externalId && (
          <button
            type="button"
            disabled={refreshing}
            onClick={() => handleRefreshFromComicVine(false)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/12 bg-[#111824] px-3.5 py-2 text-xs font-medium text-[#eab56b] transition hover:border-[#eab56b]/45 hover:bg-[#eab56b]/10 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} aria-hidden="true" />
            {refreshing ? 'Atualizando ficha…' : 'Atualizar ficha do Comic Vine'}
          </button>
        )}
      </div>

      {/* Hero matching MediaDossier (banner fade, left poster + tags stack, right eyebrow + metadata grid + progress) */}
      <section className="relative overflow-hidden rounded-2xl border border-white/[0.07] bg-[#111824]">
        {safeCover && (
          <>
            <div
              aria-hidden="true"
              className="absolute inset-x-0 top-0 h-52 bg-cover bg-center opacity-40"
              style={{ backgroundImage: `url(${JSON.stringify(safeCover)})` }}
            />
            <div
              aria-hidden="true"
              className="absolute inset-x-0 top-0 h-52 bg-gradient-to-b from-[#111824]/30 via-[#111824]/80 to-[#111824]"
            />
          </>
        )}

        <div className="relative z-10 grid grid-cols-1 gap-6 p-6 sm:p-8 lg:grid-cols-[220px_1fr]">
          {/* Left column: Cover poster + Tags stacked below the photo */}
          <div className="flex flex-col gap-3">
            <div className="aspect-[2/3] w-44 overflow-hidden rounded-xl border border-white/15 bg-[#0b1019] shadow-xl lg:w-full">
              {safeCover ? (
                <img src={safeCover} alt={comic.title} className="h-full w-full object-cover" />
              ) : (
                <div className="flex h-full w-full flex-col items-center justify-center gap-2 p-4 text-center">
                  <BookMarked className="h-10 w-10 text-[#64748b]" aria-hidden="true" />
                  <span className="text-xs text-[#8d9fb6]">{comic.publisher || 'Quadrinho'}</span>
                </div>
              )}
            </div>

            {tagsList.length > 0 ? (
              <div className="space-y-2" aria-label="Tags da obra">
                <div className="flex flex-wrap gap-2">
                  {(showAllTags ? tagsList.slice(0, 18) : tagsList.slice(0, 10)).map((tag) => (
                    <span
                      key={tag}
                      className="rounded-md border border-white/10 bg-[#0b1019]/90 px-2.5 py-1 text-xs font-medium leading-tight text-[#d7e0ec]"
                    >
                      {tag}
                    </span>
                  ))}
                  {tagsList.length > 10 && (
                    <button
                      type="button"
                      onClick={() => setShowAllTags((v) => !v)}
                      className="rounded-md border border-[#eab56b]/35 bg-[#eab56b]/10 px-2.5 py-1 text-xs font-semibold leading-tight text-[#eab56b] transition hover:bg-[#eab56b]/20"
                    >
                      {showAllTags ? 'Menos' : `+${Math.min(tagsList.length, 18) - 10}`}
                    </button>
                  )}
                </div>
              </div>
            ) : null}
          </div>

          {/* Right column: Unboxed eyebrow, Title, Subtitle, Synopsis, Inline 4-col metadata, Progress, Actions */}
          <div className="min-w-0 space-y-4">
            <div>
              <p className="text-xs font-medium text-[#eab56b]">
                {`QUADRINHO · ${STATUS_LABELS[comic.status]}`}
              </p>
              <h1 className="mt-1 font-display text-2xl font-bold tracking-tight text-white sm:text-4xl">
                {comic.title}
              </h1>
              {comic.deck && (
                <p className="mt-1 text-xs italic text-[#cbd5e1]/85">{comic.deck}</p>
              )}
              {headlineCreators && (
                <p className="mt-1 text-xs font-medium text-[#cbd5e1]">{headlineCreators}</p>
              )}
            </div>

            {tagsList.length > 0 && (
              <p className="text-xs font-medium text-[#a8b8cd]">
                {tagsList.slice(0, 6).join(' · ')}
              </p>
            )}

            <p className="max-w-3xl text-sm leading-relaxed text-[#cbd5e1]">
              {comic.description || 'Sinopse ainda não carregada para este quadrinho.'}
            </p>

            {/* Editorial Metadata Grid matching MediaDossier */}
            <div className="grid grid-cols-2 gap-3 rounded-xl border border-white/[0.07] bg-[#0b1019]/80 p-3.5 text-xs sm:grid-cols-4">
              <div>
                <span className="block text-[10px] text-[#7c8da5]">Situação editorial</span>
                <strong className="text-white">{PUB_STATUS_LABELS[pubKey]}</strong>
              </div>
              <div>
                <span className="block text-[10px] text-[#7c8da5]">Editora / Formato</span>
                <strong className="tabular-nums text-white">
                  {comic.publisher || 'Independente'}
                  {comic.totalIssues ? ` · ${comic.totalIssues} ed.` : ''}
                </strong>
              </div>
              <div>
                <span className="block text-[10px] text-[#7c8da5]">Lançamento</span>
                <strong className="tabular-nums text-white">{dateRangeText || '—'}</strong>
              </div>
              <div>
                <span className="block text-[10px] text-[#7c8da5]">Progresso atual</span>
                <strong className="tabular-nums text-[#eab56b]">
                  {comic.issuesRead}
                  {comic.totalIssues ? ` / ${comic.totalIssues} ed.` : ' ed.'}
                </strong>
              </div>
              <div>
                <span className="block text-[10px] text-[#7c8da5]">Roteiro principal</span>
                <strong className="line-clamp-1 text-white">
                  {comic.writers.length ? comic.writers.join(', ') : '—'}
                </strong>
              </div>
              <div>
                <span className="block text-[10px] text-[#7c8da5]">Arte principal</span>
                <strong className="line-clamp-1 text-white">
                  {comic.artists.length ? comic.artists.join(', ') : '—'}
                </strong>
              </div>
              <div>
                <span className="block text-[10px] text-[#7c8da5]">Catálogo</span>
                <strong className="text-white">{catalogLabel}</strong>
              </div>
              <div>
                <span className="block text-[10px] text-[#7c8da5]">Referências externas</span>
                <div className="flex flex-wrap items-center gap-2 font-semibold">
                  {safeSiteUrl ? (
                    <a
                      href={safeSiteUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[#eab56b] hover:underline"
                    >
                      Comic Vine
                    </a>
                  ) : (
                    <span className="text-[#7c8da5]">—</span>
                  )}
                </div>
              </div>
            </div>

            {/* Reading progress bar & compact controls */}
            <div className="space-y-2.5 rounded-xl border border-white/[0.07] bg-[#0b1019]/80 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-[#9eb0c7]">Progresso de leitura</span>
                <span className="tabular-nums font-medium text-white">
                  {comic.issuesRead}
                  {comic.totalIssues ? ` / ${comic.totalIssues} edições` : ' edições lidas'}
                </span>
              </div>
              <ProgressBar
                model={progressModel}
                unit="ed."
                entryStatus={comic.status}
                publicationStatus={pubKey === 'UNKNOWN' ? null : pubKey}
              />

              {!readOnly && (
                <div className="flex flex-wrap items-center gap-2 pt-1.5">
                  <div className="inline-flex items-center rounded-lg border border-white/10 bg-[#111824]">
                    <button
                      type="button"
                      onClick={() => onAdjustIssues(comic, -1)}
                      className="p-1.5 text-[#cbd5e1] transition hover:bg-white/10 hover:text-white"
                      aria-label="Diminuir edição"
                    >
                      <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <input
                      type="number"
                      min={0}
                      max={comic.totalIssues ?? undefined}
                      value={comic.issuesRead}
                      onChange={(e) => {
                        const nextVal = Math.max(0, Math.round(Number(e.target.value) || 0));
                        const clamped = comic.totalIssues
                          ? Math.min(comic.totalIssues, nextVal)
                          : nextVal;
                        void onUpdate(comic.id, { issuesRead: clamped });
                      }}
                      className="w-14 bg-transparent text-center text-xs font-semibold tabular-nums text-white outline-none"
                      aria-label="Edições lidas"
                    />
                    <button
                      type="button"
                      onClick={() => onAdjustIssues(comic, 1)}
                      className="p-1.5 text-[#cbd5e1] transition hover:bg-white/10 hover:text-white"
                      aria-label="Adicionar edição"
                    >
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>

                  <select
                    value={comic.status}
                    onChange={(e) => {
                      const nextStatus = e.target.value as ComicStatus;
                      const patch: Partial<ComicEntry> = { status: nextStatus };
                      if (
                        nextStatus === 'COMPLETED' &&
                        comic.totalIssues &&
                        comic.issuesRead < comic.totalIssues
                      ) {
                        patch.issuesRead = comic.totalIssues;
                      }
                      void onUpdate(comic.id, patch);
                    }}
                    className="rounded-lg border border-white/10 bg-[#111824] px-2.5 py-1.5 text-xs font-medium text-white outline-none focus:border-[#eab56b]"
                    aria-label="Status de leitura"
                  >
                    {(Object.keys(STATUS_LABELS) as ComicStatus[]).map((s) => (
                      <option key={s} value={s}>
                        {STATUS_LABELS[s]}
                      </option>
                    ))}
                  </select>

                  <select
                    value={pubKey}
                    onChange={(e) =>
                      onUpdate(comic.id, {
                        publicationStatus: e.target.value as ComicPublicationStatus,
                      })
                    }
                    className="rounded-lg border border-white/10 bg-[#111824] px-2.5 py-1.5 text-xs font-medium text-white outline-none focus:border-[#eab56b]"
                    aria-label="Status de publicação"
                  >
                    {(Object.keys(PUB_STATUS_LABELS) as ComicPublicationStatus[]).map((s) => (
                      <option key={s} value={s}>
                        Publicação: {PUB_STATUS_LABELS[s]}
                      </option>
                    ))}
                  </select>

                  {comic.totalIssues && comic.status !== 'COMPLETED' && (
                    <button
                      type="button"
                      onClick={() =>
                        onUpdate(comic.id, {
                          status: 'COMPLETED',
                          issuesRead: comic.totalIssues!,
                        })
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-400/35 bg-emerald-500/10 px-3 py-1.5 text-xs font-semibold text-emerald-300 transition hover:bg-emerald-500/20"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Marcar concluída
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Action buttons matching MediaDossier */}
            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              {!readOnly && (
                <button
                  type="button"
                  onClick={() => setOpenReviewSignal((n) => n + 1)}
                  className="rounded-lg bg-[#eab56b] px-4 py-2 text-xs font-bold text-[#140e06] transition hover:brightness-105"
                >
                  Editar avaliação crítica e título
                </button>
              )}

              {safeSiteUrl && (
                <a
                  href={safeSiteUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-4 py-2 text-xs font-medium text-[#d7e0ec] transition hover:border-white/30"
                >
                  Ver no Comic Vine <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
              )}

              {!readOnly &&
                (confirmDelete ? (
                  <div className="inline-flex items-center gap-2 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-1.5">
                    <span className="text-xs text-rose-200">Remover esta HQ?</span>
                    <button
                      type="button"
                      onClick={() => onDelete(comic.id)}
                      className="rounded bg-rose-500 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-rose-400"
                    >
                      Confirmar
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      className="text-[11px] text-[#cbd5e1] hover:text-white"
                    >
                      Cancelar
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-2 text-xs text-[#9eb0c7] transition hover:border-rose-500/40 hover:text-rose-200"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Remover da estante
                  </button>
                ))}
            </div>
          </div>
        </div>
      </section>

      {/* Embedded Trailer directly after Hero matching MediaDossier */}
      <section className="rounded-2xl border border-white/[0.07] bg-[#111824] p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-lg font-semibold text-white">Trailer e vídeos</h2>
          <div className="flex flex-wrap items-center gap-3">
            {!readOnly && (
              <button
                type="button"
                onClick={() => setEditingTrailer((v) => !v)}
                className="rounded-lg border border-white/12 bg-[#0b1019] px-3 py-1.5 text-xs font-medium text-[#d7e0ec] transition hover:border-white/25 hover:text-white"
              >
                {comic.trailerUrl ? 'Alterar vídeo' : 'Adicionar link de trailer'}
              </button>
            )}
            <a
              href={youtubeTrailerSearchUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#eab56b] hover:underline"
            >
              Buscar no YouTube <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          </div>
        </div>

        {!readOnly && editingTrailer && (
          <form onSubmit={handleSaveTrailerUrl} className="mt-4 flex flex-col gap-2 sm:flex-row">
            <input
              type="url"
              value={trailerInput}
              onChange={(e) => setTrailerInput(e.target.value)}
              placeholder="Cole um link do YouTube (ex: https://www.youtube.com/watch?v=...)"
              className="flex-1 rounded-lg border border-white/15 bg-[#090d14] px-3.5 py-2 text-xs text-white outline-none focus:border-[#eab56b]"
            />
            <button
              type="submit"
              className="rounded-lg bg-[#eab56b] px-4 py-2 text-xs font-bold text-[#140e06]"
            >
              Salvar
            </button>
          </form>
        )}

        {trailerEmbedUrl ? (
          <div className="mt-4 overflow-hidden rounded-xl border border-white/10 bg-[#070a10]">
            <div className="aspect-video w-full">
              <iframe
                src={trailerEmbedUrl}
                title={`Trailer de ${comic.title}`}
                className="h-full w-full"
                loading="lazy"
                referrerPolicy="strict-origin-when-cross-origin"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                allowFullScreen
              />
            </div>
          </div>
        ) : (
          <p className="mt-3 text-xs text-[#8d9fb6]">
            Nenhum trailer incorporado ainda. Clique em &ldquo;Adicionar link de trailer&rdquo; para colar um vídeo do YouTube e assistir direto na página, ou use a busca acima.
          </p>
        )}
      </section>

      {/* Characters & Staff 2-column grid matching MediaDossier */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="rounded-2xl border border-white/[0.07] bg-[#111824] p-6">
          <h2 className="flex items-center gap-2 font-display text-lg font-semibold text-white">
            <Users className="h-4 w-4 text-[#eab56b]" aria-hidden="true" />
            Personagens principais ({comic.characters?.length || 0})
          </h2>
          {comic.characters && comic.characters.length > 0 ? (
            <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
              {comic.characters.slice(0, 20).map((ch) => (
                <div
                  key={ch}
                  className="flex items-center gap-3 rounded-xl border border-white/[0.06] bg-[#0b1019] px-3 py-2.5"
                >
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-[#141c2b] text-[11px] font-bold text-[#eab56b]">
                    {ch.trim().slice(0, 2).toUpperCase()}
                  </div>
                  <span className="truncate text-xs font-medium text-white">{ch}</span>
                </div>
              ))}
            </div>
          ) : (
            <p className="mt-3 text-xs text-[#7c8da5]">
              Personagens indisponíveis. Clique em &ldquo;Atualizar ficha do Comic Vine&rdquo; acima para importar.
            </p>
          )}
        </section>

        <section className="rounded-2xl border border-white/[0.07] bg-[#111824] p-6">
          <h2 className="font-display text-lg font-semibold text-white">
            Equipe técnica e criação ({staffList.length})
          </h2>
          {staffList.length > 0 ? (
            <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
              {staffList.map((member, idx) => (
                <div
                  key={`${member.name}-${member.roleLabel}-${idx}`}
                  className="rounded-xl border border-white/[0.06] bg-[#0b1019] px-3.5 py-2.5"
                >
                  <div className="truncate text-xs font-semibold text-white">{member.name}</div>
                  <div className="mt-0.5 text-[11px] font-medium text-[#eab56b]/90">
                    {member.roleLabel}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="mt-3 text-xs text-[#7c8da5]">
              Nenhum crédito detalhado salvo ainda. Clique em &ldquo;Atualizar ficha do Comic Vine&rdquo; acima para importar roteirista, desenhista, colorista, letrista, capa e editor.
            </p>
          )}
        </section>
      </div>

      {/* Ficha técnica completa & Edições */}
      <section className="rounded-2xl border border-white/[0.07] bg-[#111824] p-6">
        <h2 className="font-display text-lg font-semibold text-white">Ficha técnica completa</h2>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {technicalRows.map((row) => (
            <div
              key={row.label}
              className="rounded-xl border border-white/[0.06] bg-[#0b1019] px-3.5 py-3"
            >
              <div className="text-[10px] font-medium text-[#7c8da5]">{row.label}</div>
              <div className="mt-1 text-xs font-semibold text-white">{row.value}</div>
            </div>
          ))}
        </div>

        {(comic.firstIssue || comic.lastIssue) && (
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            {comic.firstIssue && (
              <div className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.06] bg-[#0b1019] px-4 py-3">
                <div>
                  <div className="text-[10px] font-medium text-[#7c8da5]">Primeira edição</div>
                  <div className="mt-0.5 text-xs font-semibold text-white">
                    #{comic.firstIssue.number || '1'}
                    {comic.firstIssue.name ? ` · ${comic.firstIssue.name}` : ''}
                  </div>
                  {comic.firstIssue.coverDate && (
                    <div className="text-[11px] tabular-nums text-[#8d9fb6]">
                      {formatDatePtBr(comic.firstIssue.coverDate)}
                    </div>
                  )}
                </div>
                {comic.firstIssue.siteUrl && isSafeHttpUrl(comic.firstIssue.siteUrl) && (
                  <a
                    href={comic.firstIssue.siteUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="rounded-lg border border-white/10 bg-[#111824] p-2 text-[#eab56b] transition hover:border-[#eab56b]/40"
                    title="Abrir primeira edição"
                  >
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  </a>
                )}
              </div>
            )}

            {comic.lastIssue && (
              <div className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.06] bg-[#0b1019] px-4 py-3">
                <div>
                  <div className="text-[10px] font-medium text-[#7c8da5]">
                    Última edição publicada
                  </div>
                  <div className="mt-0.5 text-xs font-semibold text-white">
                    #{comic.lastIssue.number || String(comic.totalIssues || '?')}
                    {comic.lastIssue.name ? ` · ${comic.lastIssue.name}` : ''}
                  </div>
                  {comic.lastIssue.coverDate && (
                    <div className="text-[11px] tabular-nums text-[#8d9fb6]">
                      {formatDatePtBr(comic.lastIssue.coverDate)}
                    </div>
                  )}
                </div>
                {comic.lastIssue.siteUrl && isSafeHttpUrl(comic.lastIssue.siteUrl) && (
                  <a
                    href={comic.lastIssue.siteUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="rounded-lg border border-white/10 bg-[#111824] p-2 text-[#eab56b] transition hover:border-[#eab56b]/40"
                    title="Abrir última edição"
                  >
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  </a>
                )}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Locais e cenários */}
      {comic.locations && comic.locations.length > 0 && (
        <section className="rounded-2xl border border-white/[0.07] bg-[#111824] p-6">
          <h2 className="flex items-center gap-2 font-display text-lg font-semibold text-white">
            <MapPin className="h-4 w-4 text-sky-300" aria-hidden="true" />
            Locais e cenários ({comic.locations.length})
          </h2>
          <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
            {comic.locations.map((loc) => (
              <div
                key={loc}
                className="truncate rounded-xl border border-white/[0.06] bg-[#0b1019] px-3 py-2 text-xs font-medium text-[#d7e0ec]"
              >
                {loc}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Recomendações e semelhantes (paridade cruzada) */}
      {crossMediaRecs.length > 0 && (() => {
        const PER_PAGE = 12;
        const totalPages = Math.max(1, Math.ceil(crossMediaRecs.length / PER_PAGE));
        const safePage = Math.min(recsPage, totalPages - 1);
        const visible = crossMediaRecs.slice(safePage * PER_PAGE, (safePage + 1) * PER_PAGE);
        return (
          <section className="rounded-2xl border border-white/[0.07] bg-[#111824] p-6" data-section="comic-recomendacoes">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-lg font-semibold text-white">
                Recomendações e semelhantes ({crossMediaRecs.length})
              </h2>
              {totalPages > 1 && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={safePage === 0}
                    onClick={() => setRecsPage((p) => Math.max(0, p - 1))}
                    aria-label="Página anterior de recomendações"
                    className="flex h-7 w-7 items-center justify-center rounded-md border border-white/15 text-white transition hover:border-[#eab56b]/50 disabled:cursor-not-allowed disabled:opacity-35"
                  >
                    <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                  </button>
                  <span className="tabular-nums text-[11px] text-[#9eb0c7]">
                    {safePage + 1}/{totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={safePage >= totalPages - 1}
                    onClick={() => setRecsPage((p) => Math.min(totalPages - 1, p + 1))}
                    aria-label="Próxima página de recomendações"
                    className="flex h-7 w-7 items-center justify-center rounded-md border border-white/15 text-white transition hover:border-[#eab56b]/50 disabled:cursor-not-allowed disabled:opacity-35"
                  >
                    <ChevronRight className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              )}
            </div>
            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4 md:grid-cols-6">
              {visible.map((match) => {
                const isComic = match.mediaType === 'COMIC' && match.comic;
                const isTmdb = (match.mediaType === 'SERIES' || match.mediaType === 'MOVIE') && match.tmdbCache?.id;
                const coverUrl = isComic
                  ? match.comic!.coverUrl || ''
                  : isTmdb
                    ? match.tmdbCache!.url || ''
                    : match.entry
                      ? resolveCoverUrl(match.entry.media)
                      : '';
                const badge =
                  match.mediaType === 'COMIC'
                    ? 'Quadrinho'
                    : match.mediaType === 'MOVIE'
                      ? 'Filme'
                      : match.mediaType === 'SERIES'
                        ? 'Série'
                        : match.mediaType === 'ANIME'
                          ? 'Anime'
                          : 'Mangá';
                const badgeClass =
                  match.mediaType === 'COMIC'
                    ? 'text-amber-300'
                    : match.mediaType === 'MOVIE'
                      ? 'text-sky-300'
                      : match.mediaType === 'SERIES'
                        ? 'text-violet-300'
                        : match.mediaType === 'ANIME'
                          ? 'text-[#43c9bf]'
                          : 'text-[#eab56b]';
                const handleOpen = isComic && onOpenComic
                  ? () => onOpenComic(match.comic!.id)
                  : isTmdb && onOpenTmdb
                    ? () => {
                        const mt: TmdbMediaType = match.mediaType === 'MOVIE' ? 'movie' : 'tv';
                        const tc = match.tmdbCache!;
                        onOpenTmdb(tc.id!, mt, {
                          id: tc.id!,
                          mediaType: mt,
                          title: match.title,
                          originalTitle: tc.originalTitle ?? null,
                          year: tc.year ?? null,
                          posterUrl: tc.url ?? null,
                          backdropUrl: tc.backdropUrl ?? null,
                          overview: null,
                          voteAverage: tc.voteAverage ?? null,
                        });
                      }
                    : match.entry
                      ? () =>
                          match.mediaType === 'ANIME'
                            ? onOpenAnimeAniList?.(match.entry!.media.id)
                            : onOpenManga?.(match.entry!.media.id)
                      : undefined;
                const key = isComic
                  ? `comic:${match.comic!.id}`
                  : isTmdb
                    ? `tmdb:${match.mediaType}:${match.tmdbCache!.id}`
                    : `${match.mediaType}:${match.entry?.media.id}`;
                return (
                  <button
                    key={key}
                    type="button"
                    disabled={!handleOpen}
                    onClick={handleOpen}
                    className="flex flex-col overflow-hidden rounded-xl border border-white/[0.08] bg-[#0b1019] text-left transition hover:border-[#eab56b]/50 disabled:cursor-default"
                  >
                    <div className="relative aspect-[2/3] w-full overflow-hidden">
                      <MediaImage
                        src={coverUrl}
                        alt={match.title}
                        kind={match.mediaType === 'MANGA' || match.mediaType === 'COMIC' ? 'manga' : 'anime'}
                      />
                      <span className={`absolute left-2 top-2 rounded bg-[#0b1019]/90 px-1.5 py-0.5 text-[10px] font-semibold ring-1 ring-white/10 ${badgeClass}`}>
                        {badge}
                      </span>
                    </div>
                    <div className="flex flex-1 flex-col justify-between gap-1.5 p-2.5">
                      <p className="line-clamp-2 text-xs font-semibold text-white">{match.title}</p>
                      <p className="line-clamp-2 text-[11px] text-[#8d9fb6]">{match.reason}</p>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        );
      })()}

      {/* Single Unified Community Reviews Panel (9 dimensões + Nota simples + @menções) */}
      <CommunityReviewsPanel
        mediaKey={`comic:${comic.id}`}
        category="comic"
        mediaTitle={comic.title}
        mediaCoverUrl={safeCover}
        mediaYear={comic.year}
        mediaPreview={{
          coverUrl: safeCover,
          year: comic.year,
          creator: comic.writers.length ? comic.writers.join(', ') : comic.publisher,
          subtitle: [comic.publisher, comic.totalIssues ? `${comic.totalIssues} ed.` : null]
            .filter(Boolean)
            .join(' · '),
          synopsis: comic.description,
        }}
        currentUserId={currentUserId}
        currentUserRole={currentUserRole}
        readOnly={readOnly}
        preloadedReviews={preloadedReviews}
        openEditorSignal={openReviewSignal}
        onNotify={onNotify}
      />
    </div>
  );
};
