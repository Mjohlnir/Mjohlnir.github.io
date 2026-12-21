import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookMarked,
  CheckCircle2,
  ExternalLink,
  Film,
  MapPin,
  Minus,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  Users,
} from 'lucide-react';
import type {
  AtlasReview,
  AtlasUserRole,
  ComicEntry,
  ComicPublicationStatus,
  ComicStatus,
  ProgressModel,
} from '@/src/types/atlas';
import { inferComicPublicationStatus, stripComicHtml } from '@/src/lib/comicsApi';
import { fetchComicDetailCloud } from '@/src/lib/cloud';
import { isSafeHttpUrl, resolveTrailerEmbedUrl } from '@/src/lib/mediaHelpers';
import { ProgressBar } from '@/src/components/ProgressBar';
import { CommunityReviewsPanel } from '@/src/components/CommunityReviewsPanel';

const STATUS_LABELS: Record<ComicStatus, string> = {
  CURRENT: 'Lendo',
  COMPLETED: 'Concluído',
  PLANNING: 'Planejado',
  PAUSED: 'Em pausa',
  DROPPED: 'Abandonado',
};

const STATUS_BADGE_CLASSES: Record<ComicStatus, string> = {
  CURRENT: 'bg-[#eab56b]/90 text-[#140e06]',
  COMPLETED: 'bg-emerald-500/90 text-[#051a12]',
  PLANNING: 'bg-sky-500/85 text-[#061826]',
  PAUSED: 'bg-amber-400/85 text-[#140e06]',
  DROPPED: 'bg-rose-500/85 text-white',
};

const PUB_STATUS_LABELS: Record<ComicPublicationStatus, string> = {
  RELEASING: 'Publicando',
  FINISHED: 'Completo',
  HIATUS: 'Em hiato',
  CANCELLED: 'Cancelado',
  UNKNOWN: 'Indefinido',
};

const PUB_STATUS_CLASSES: Record<ComicPublicationStatus, string> = {
  RELEASING: 'border-emerald-400/35 bg-emerald-500/15 text-emerald-300',
  FINISHED: 'border-sky-400/35 bg-sky-500/15 text-sky-300',
  HIATUS: 'border-amber-400/35 bg-amber-500/15 text-amber-200',
  CANCELLED: 'border-rose-400/35 bg-rose-500/15 text-rose-300',
  UNKNOWN: 'border-white/15 bg-white/5 text-slate-300',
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
  onBack,
  onUpdate,
  onAdjustIssues,
  onDelete,
  onNotify,
}) => {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [openReviewSignal, setOpenReviewSignal] = useState(0);
  const [trailerInput, setTrailerInput] = useState(comic.trailerUrl || '');
  const [editingTrailer, setEditingTrailer] = useState(false);
  const autoEnrichedIdRef = useRef<string | null>(null);

  useEffect(() => {
    setConfirmDelete(false);
    setTrailerInput(comic.trailerUrl || '');
    setEditingTrailer(false);
  }, [comic.id]);

  const safeCover = comic.coverUrl && isSafeHttpUrl(comic.coverUrl) ? comic.coverUrl : null;
  const safeSiteUrl = comic.siteUrl && isSafeHttpUrl(comic.siteUrl) ? comic.siteUrl : null;
  const pubKey: ComicPublicationStatus = comic.publicationStatus || 'UNKNOWN';
  const progressModel = buildComicProgressModel(comic);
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
    if (start && end && start !== end) return `${start} — ${end}`;
    return start || end || null;
  }, [comic.releaseDate, comic.lastIssueDate, comic.year]);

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
    {
      label: 'Catálogo',
      value:
        comic.source === 'comicvine'
          ? `Comic Vine${comic.externalId ? ` #${comic.externalId}` : ''}`
          : comic.source === 'metron'
            ? 'Metron'
            : 'Cadastro manual',
    },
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
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-[#111824] px-3.5 py-2 text-xs font-semibold text-slate-200 transition hover:bg-white/10"
        >
          <ArrowLeft className="h-4 w-4" />
          Voltar para Quadrinhos
        </button>

        {!readOnly && comic.source === 'comicvine' && comic.externalId && (
          <button
            type="button"
            disabled={refreshing}
            onClick={() => handleRefreshFromComicVine(false)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/12 bg-[#111824] px-3.5 py-2 text-xs font-semibold text-amber-200 transition hover:border-amber-400/40 hover:bg-amber-500/10 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            {refreshing ? 'Atualizando ficha...' : 'Atualizar ficha do Comic Vine'}
          </button>
        )}
      </div>

      {/* Hero Section matching MediaDossier */}
      <section className="relative overflow-hidden rounded-2xl border border-white/[0.08] bg-[#111824]">
        {safeCover && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-cover bg-center opacity-20 blur-2xl"
            style={{ backgroundImage: `url(${safeCover})` }}
          />
        )}
        <div className="relative grid gap-6 p-6 md:grid-cols-[230px_1fr] md:p-8">
          <div className="mx-auto w-48 md:mx-0 md:w-full">
            <div className="aspect-[2/3] w-full overflow-hidden rounded-2xl border border-white/12 bg-[#0a0d12] shadow-2xl">
              {safeCover ? (
                <img src={safeCover} alt={comic.title} className="h-full w-full object-cover" />
              ) : (
                <div className="flex h-full w-full flex-col items-center justify-center gap-2 p-4 text-center">
                  <BookMarked className="h-10 w-10 text-slate-600" />
                  <span className="text-xs text-slate-400">{comic.publisher}</span>
                </div>
              )}
            </div>
          </div>

          <div className="flex min-w-0 flex-col space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-lg bg-amber-500/20 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wider text-amber-300">
                Quadrinho
              </span>
              <span
                className={`rounded-lg px-2.5 py-1 text-[11px] font-bold ${STATUS_BADGE_CLASSES[comic.status]}`}
              >
                {STATUS_LABELS[comic.status]}
              </span>
              <span
                className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold ${PUB_STATUS_CLASSES[pubKey]}`}
              >
                {PUB_STATUS_LABELS[pubKey]}
              </span>
              {comic.source === 'comicvine' && (
                <span className="rounded-lg border border-white/12 bg-white/5 px-2.5 py-1 text-[11px] text-slate-300">
                  Comic Vine
                </span>
              )}
            </div>

            <div>
              <h1 className="font-display text-3xl font-bold text-white md:text-4xl">
                {comic.title}
              </h1>
              <p className="mt-1.5 text-sm text-slate-300">
                {[
                  comic.publisher,
                  dateRangeText,
                  comic.totalIssues ? `${comic.totalIssues} edições` : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            </div>

            {(comic.concepts?.length || comic.genres?.length) ? (
              <div className="flex flex-wrap gap-1.5" aria-label="Temas e conceitos da obra">
                {(comic.concepts?.length ? comic.concepts : comic.genres).slice(0, 10).map((tag) => (
                  <span
                    key={tag}
                    className="rounded-md border border-white/10 bg-[#0b1018]/80 px-2.5 py-1 text-[11px] font-medium text-slate-200"
                  >
                    {tag}
                  </span>
                ))}
              </div>
            ) : null}

            {comic.description && (
              <p className="max-w-3xl whitespace-pre-line text-sm leading-relaxed text-slate-200">
                {comic.description}
              </p>
            )}

            {/* Progress Box */}
            <div className="rounded-xl border border-white/10 bg-[#0b1018]/85 p-4">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-white">Progresso de leitura</span>
              </div>
              <ProgressBar
                model={progressModel}
                unit="ed."
                entryStatus={comic.status}
                publicationStatus={pubKey === 'UNKNOWN' ? null : pubKey}
              />

              {!readOnly && (
                <div className="mt-4 flex flex-wrap items-center gap-2.5">
                  <div className="inline-flex items-center rounded-xl border border-white/12 bg-[#121824]">
                    <button
                      type="button"
                      onClick={() => onAdjustIssues(comic, -1)}
                      className="p-2 text-slate-300 transition hover:bg-white/10 hover:text-white"
                      aria-label="Diminuir edição"
                    >
                      <Minus className="h-4 w-4" />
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
                      className="w-16 bg-transparent text-center text-sm font-bold tabular-nums text-white outline-none"
                      aria-label="Edições lidas"
                    />
                    <button
                      type="button"
                      onClick={() => onAdjustIssues(comic, 1)}
                      className="p-2 text-slate-300 transition hover:bg-white/10 hover:text-white"
                      aria-label="Adicionar edição"
                    >
                      <Plus className="h-4 w-4" />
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
                    className="rounded-xl border border-white/12 bg-[#121824] px-3 py-2 text-xs font-semibold text-white outline-none"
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
                    className="rounded-xl border border-white/12 bg-[#121824] px-3 py-2 text-xs font-semibold text-white outline-none"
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
                      className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500/20 px-3 py-2 text-xs font-semibold text-emerald-300 transition hover:bg-emerald-500/30"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Marcar concluída
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Action Buttons */}
            <div className="mt-auto flex flex-wrap items-center gap-2 pt-2">
              {!readOnly && (
                <button
                  type="button"
                  onClick={() => setOpenReviewSignal((n) => n + 1)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#eab56b] px-4 py-2 text-xs font-bold text-[#140e06] transition hover:brightness-105"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  Editar avaliação crítica e título
                </button>
              )}

              {safeSiteUrl && (
                <a
                  href={safeSiteUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/12 bg-white/5 px-3.5 py-2 text-xs font-semibold text-slate-100 transition hover:bg-white/10"
                >
                  Ver no Comic Vine
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              )}

              <a
                href={youtubeTrailerSearchUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/12 bg-white/5 px-3.5 py-2 text-xs font-semibold text-slate-100 transition hover:bg-white/10"
              >
                <Film className="h-3.5 w-3.5" />
                Trailers e vídeos
                <ExternalLink className="h-3.5 w-3.5" />
              </a>

              {!readOnly &&
                (confirmDelete ? (
                  <div className="inline-flex items-center gap-2 rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 py-1.5 text-xs text-rose-200">
                    <span>Remover esta HQ?</span>
                    <button
                      type="button"
                      onClick={() => onDelete(comic.id)}
                      className="rounded bg-rose-500 px-2 py-0.5 font-bold text-white hover:bg-rose-400"
                    >
                      Confirmar
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      className="text-slate-300 hover:text-white"
                    >
                      Cancelar
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/12 bg-white/5 px-3.5 py-2 text-xs font-medium text-slate-300 transition hover:border-rose-500/40 hover:bg-rose-500/15 hover:text-rose-200"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Remover da estante
                  </button>
                ))}
            </div>
          </div>
        </div>
      </section>

      {/* Ficha técnica completa */}
      <section className="rounded-2xl border border-white/[0.07] bg-[#111824] p-6">
        <h2 className="font-display text-lg font-semibold text-white">Ficha técnica completa</h2>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {technicalRows.map((row) => (
            <div
              key={row.label}
              className="rounded-xl border border-white/8 bg-[#0b1018]/80 px-3.5 py-3"
            >
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[#8d9fb6]">
                {row.label}
              </div>
              <div className="mt-1 text-sm font-medium text-white">{row.value}</div>
            </div>
          ))}
        </div>

        {(comic.firstIssue || comic.lastIssue) && (
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            {comic.firstIssue && (
              <div className="flex items-center justify-between gap-3 rounded-xl border border-white/8 bg-[#0b1018]/80 px-4 py-3">
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-[#8d9fb6]">
                    Primeira edição
                  </div>
                  <div className="mt-0.5 text-sm font-semibold text-white">
                    #{comic.firstIssue.number || '1'}
                    {comic.firstIssue.name ? ` · ${comic.firstIssue.name}` : ''}
                  </div>
                  {comic.firstIssue.coverDate && (
                    <div className="text-xs text-slate-400">
                      {formatDatePtBr(comic.firstIssue.coverDate)}
                    </div>
                  )}
                </div>
                {comic.firstIssue.siteUrl && isSafeHttpUrl(comic.firstIssue.siteUrl) && (
                  <a
                    href={comic.firstIssue.siteUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="rounded-lg border border-white/10 bg-white/5 p-2 text-amber-300 hover:bg-white/10"
                    title="Abrir primeira edição"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                )}
              </div>
            )}

            {comic.lastIssue && (
              <div className="flex items-center justify-between gap-3 rounded-xl border border-white/8 bg-[#0b1018]/80 px-4 py-3">
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-[#8d9fb6]">
                    Última edição publicada
                  </div>
                  <div className="mt-0.5 text-sm font-semibold text-white">
                    #{comic.lastIssue.number || String(comic.totalIssues || '?')}
                    {comic.lastIssue.name ? ` · ${comic.lastIssue.name}` : ''}
                  </div>
                  {comic.lastIssue.coverDate && (
                    <div className="text-xs text-slate-400">
                      {formatDatePtBr(comic.lastIssue.coverDate)}
                    </div>
                  )}
                </div>
                {comic.lastIssue.siteUrl && isSafeHttpUrl(comic.lastIssue.siteUrl) && (
                  <a
                    href={comic.lastIssue.siteUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="rounded-lg border border-white/10 bg-white/5 p-2 text-amber-300 hover:bg-white/10"
                    title="Abrir última edição"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                )}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Equipe completa */}
      <section className="rounded-2xl border border-white/[0.07] bg-[#111824] p-6">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-display text-lg font-semibold text-white">
            Equipe técnica e criação ({staffList.length})
          </h2>
        </div>
        {staffList.length > 0 ? (
          <div className="mt-4 grid gap-2.5 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
            {staffList.map((member, idx) => (
              <div
                key={`${member.name}-${member.roleLabel}-${idx}`}
                className="rounded-xl border border-white/8 bg-[#0b1018]/80 px-3.5 py-2.5"
              >
                <div className="truncate text-sm font-semibold text-white">{member.name}</div>
                <div className="mt-0.5 text-[11px] font-medium text-amber-300/90">
                  {member.roleLabel}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="mt-2 text-xs text-slate-400">
            Nenhum crédito detalhado salvo ainda. Clique em &ldquo;Atualizar ficha do Comic Vine&rdquo; acima para importar roteirista, desenhista, colorista, letrista, capa e editor.
          </p>
        )}
      </section>

      {/* Personagens e Locais */}
      {((comic.characters && comic.characters.length > 0) ||
        (comic.locations && comic.locations.length > 0)) && (
        <section className="grid gap-4 md:grid-cols-2">
          {comic.characters && comic.characters.length > 0 && (
            <div className="rounded-2xl border border-white/[0.07] bg-[#111824] p-6">
              <h2 className="flex items-center gap-2 font-display text-lg font-semibold text-white">
                <Users className="h-4 w-4 text-amber-300" />
                Personagens principais ({comic.characters.length})
              </h2>
              <div className="mt-4 flex flex-wrap gap-2">
                {comic.characters.map((ch) => (
                  <span
                    key={ch}
                    className="rounded-lg border border-white/10 bg-[#0b1018]/85 px-3 py-1.5 text-xs font-medium text-slate-200"
                  >
                    {ch}
                  </span>
                ))}
              </div>
            </div>
          )}

          {comic.locations && comic.locations.length > 0 && (
            <div className="rounded-2xl border border-white/[0.07] bg-[#111824] p-6">
              <h2 className="flex items-center gap-2 font-display text-lg font-semibold text-white">
                <MapPin className="h-4 w-4 text-sky-300" />
                Locais e cenários ({comic.locations.length})
              </h2>
              <div className="mt-4 flex flex-wrap gap-2">
                {comic.locations.map((loc) => (
                  <span
                    key={loc}
                    className="rounded-lg border border-white/10 bg-[#0b1018]/85 px-3 py-1.5 text-xs font-medium text-slate-200"
                  >
                    {loc}
                  </span>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {/* Trailer e vídeos */}
      <section className="rounded-2xl border border-white/[0.07] bg-[#111824] p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-lg font-semibold text-white">Trailer e vídeos</h2>
          <div className="flex flex-wrap items-center gap-2">
            {!readOnly && (
              <button
                type="button"
                onClick={() => setEditingTrailer((v) => !v)}
                className="rounded-lg border border-white/12 bg-white/5 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-white/10"
              >
                {comic.trailerUrl ? 'Alterar vídeo' : 'Adicionar link de trailer'}
              </button>
            )}
            <a
              href={youtubeTrailerSearchUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/12 bg-white/5 px-3 py-1.5 text-xs font-semibold text-amber-300 hover:bg-white/10"
            >
              Buscar no YouTube
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </div>
        </div>

        {!readOnly && editingTrailer && (
          <form onSubmit={handleSaveTrailerUrl} className="mt-3 flex flex-col gap-2 sm:flex-row">
            <input
              type="url"
              value={trailerInput}
              onChange={(e) => setTrailerInput(e.target.value)}
              placeholder="Cole um link do YouTube (ex: https://www.youtube.com/watch?v=...)"
              className="flex-1 rounded-xl border border-white/12 bg-[#0a0d12] px-3.5 py-2 text-xs text-white outline-none focus:border-amber-400/50"
            />
            <button
              type="submit"
              className="rounded-xl bg-[#eab56b] px-4 py-2 text-xs font-bold text-[#140e06]"
            >
              Salvar
            </button>
          </form>
        )}

        {trailerEmbedUrl ? (
          <div className="mt-4 aspect-video w-full max-w-3xl overflow-hidden rounded-xl border border-white/10 bg-black">
            <iframe
              src={trailerEmbedUrl}
              title={`Trailer de ${comic.title}`}
              className="h-full w-full"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
              allowFullScreen
            />
          </div>
        ) : (
          <p className="mt-3 text-xs text-slate-400">
            Nenhum trailer incorporado ainda. Use o botão acima para pesquisar trailers e análises no YouTube ou cole um link oficial para incorporar aqui.
          </p>
        )}
      </section>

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
