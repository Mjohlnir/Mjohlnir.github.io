import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Calendar,
  Check,
  Clock,
  Film,
  Highlighter,
  Layers,
  Loader2,
  MessageSquareQuote,
  Pause,
  Pencil,
  Play,
  RefreshCw,
  Square,
  Star,
  Trash2,
  Tv,
  X,
} from 'lucide-react';
import { MediaImage } from '@/src/components/MediaImage';
import { ProgressBar } from '@/src/components/ProgressBar';
import {
  applyEnrichedMetadataToBook,
  enrichBookMetadata,
} from '@/src/lib/bookEnrichment';
import {
  fetchExternalAssociatedWorksForBook,
  findLocalAssociatedWorksForBook,
  type BookAssociatedWork,
  type BookLocalCollectionContext,
} from '@/src/lib/bookRelations';
import {
  BOOK_STATUS_LABELS,
  getBookTimerElapsedMs,
  normBookKey,
  type BookEntry,
  type BookHighlight,
  type BookReadingSession,
  type BookStatus,
  type BookTimerState,
} from '@/src/lib/books';
import { isSafeHttpUrl } from '@/src/lib/mediaHelpers';
import type { AniListMedia, TmdbMediaType } from '@/src/types/atlas';

const STATUS_LABELS: Record<BookStatus, string> = BOOK_STATUS_LABELS;

const SOURCE_LABELS: Record<BookEntry['source'], string> = {
  manual: 'Manual',
  skoob: 'Skoob',
  goodreads: 'Goodreads',
  calibre: 'Calibre',
  kindle: 'Kindle',
  livrim: 'Livrim',
};

const KIND_LABELS: Record<BookAssociatedWork['kind'], string> = {
  movie: 'Filme',
  series: 'Série',
  anime: 'Anime',
  manga: 'Mangá',
  comic: 'HQ',
};

const ORIGIN_LABELS: Record<BookAssociatedWork['origin'], string> = {
  collection: 'Na sua coleção',
  tmdb: 'TMDb',
  anilist: 'AniList',
};

function formatClock(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

export interface BookDossierViewProps {
  book: BookEntry;
  sessions: BookReadingSession[];
  highlights: BookHighlight[];
  timer: BookTimerState | null;
  nowMs: number;
  collectionContext?: BookLocalCollectionContext;
  onBack: () => void;
  onUpdateBook: (bookId: string, patch: Partial<BookEntry>) => void;
  onReplaceBook: (updated: BookEntry) => void;
  onDeleteBook: (bookId: string) => void;
  onStartTimer: (book: BookEntry) => void;
  onPauseOrResumeTimer: () => void;
  onFinishTimer: () => void;
  onOpenManga?: (id: number, discoverMedia?: AniListMedia) => void;
  onOpenAnimeAniList?: (id: number, discoverMedia?: AniListMedia) => void;
  onOpenAnimeSeries?: (seriesId: string) => void;
  onOpenTmdb?: (tmdbId: number, mediaType: TmdbMediaType) => void;
  onOpenComic?: (comicId: string) => void;
  onOpenReviews?: () => void;
  onNotify?: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

export default function BookDossierView({
  book,
  sessions,
  highlights,
  timer,
  nowMs,
  collectionContext,
  onBack,
  onUpdateBook,
  onReplaceBook,
  onDeleteBook,
  onStartTimer,
  onPauseOrResumeTimer,
  onFinishTimer,
  onOpenManga,
  onOpenAnimeAniList,
  onOpenAnimeSeries,
  onOpenTmdb,
  onOpenComic,
  onOpenReviews,
  onNotify,
}: BookDossierViewProps) {
  const [enriching, setEnriching] = useState(false);
  const [editing, setEditing] = useState(false);
  const [pagesReadDraft, setPagesReadDraft] = useState(String(book.pagesRead ?? 0));
  const [ratingDraft, setRatingDraft] = useState(book.rating ? String(book.rating) : '');

  // Editable ficha fields (manual override for title, author, ISBN, cover, series, synopsis)
  const [editTitle, setEditTitle] = useState(book.title);
  const [editAuthor, setEditAuthor] = useState(book.author);
  const [editIllustrator, setEditIllustrator] = useState(book.illustrator || '');
  const [editSeries, setEditSeries] = useState(book.series || '');
  const [editYear, setEditYear] = useState(book.year ? String(book.year) : '');
  const [editPages, setEditPages] = useState(book.pages ? String(book.pages) : '');
  const [editIsbn, setEditIsbn] = useState(book.isbn || '');
  const [editPublisher, setEditPublisher] = useState(book.publisher || '');
  const [editCoverUrl, setEditCoverUrl] = useState(book.coverUrl || '');
  const [editSynopsis, setEditSynopsis] = useState(book.synopsis || '');

  // Associated works state
  const [externalWorks, setExternalWorks] = useState<BookAssociatedWork[]>([]);
  const [loadingRelated, setLoadingRelated] = useState(false);
  const [relatedLoadedKey, setRelatedLoadedKey] = useState('');

  useEffect(() => {
    setPagesReadDraft(String(book.pagesRead ?? 0));
    setRatingDraft(book.rating ? String(book.rating) : '');
    setEditTitle(book.title);
    setEditAuthor(book.author);
    setEditIllustrator(book.illustrator || '');
    setEditSeries(book.series || '');
    setEditYear(book.year ? String(book.year) : '');
    setEditPages(book.pages ? String(book.pages) : '');
    setEditIsbn(book.isbn || '');
    setEditPublisher(book.publisher || '');
    setEditCoverUrl(book.coverUrl || '');
    setEditSynopsis(book.synopsis || '');
  }, [
    book.id,
    book.title,
    book.pagesRead,
    book.rating,
    book.author,
    book.illustrator,
    book.series,
    book.year,
    book.pages,
    book.isbn,
    book.publisher,
    book.coverUrl,
    book.synopsis,
  ]);

  const bookSessions = useMemo(
    () => sessions.filter((s) => s.bookId === book.id).sort((a, b) => b.createdAt - a.createdAt),
    [sessions, book.id],
  );
  const bookHighlights = useMemo(
    () => highlights.filter((h) => normBookKey(h.bookTitle) === normBookKey(book.title)),
    [highlights, book.title],
  );
  const totalBookMinutes = useMemo(
    () => bookSessions.reduce((acc, s) => acc + (s.minutes || 0), 0),
    [bookSessions],
  );

  const localAssociated = useMemo(
    () => findLocalAssociatedWorksForBook(book, collectionContext || {}),
    [book, collectionContext],
  );

  useEffect(() => {
    const key = `${book.id}:${book.title}:${book.author}`;
    if (relatedLoadedKey === key) return;
    let active = true;
    setLoadingRelated(true);
    fetchExternalAssociatedWorksForBook(book, localAssociated)
      .then((items) => {
        if (!active) return;
        setExternalWorks(items);
        setRelatedLoadedKey(key);
      })
      .catch(() => {
        if (!active) return;
        setExternalWorks([]);
        setRelatedLoadedKey(key);
      })
      .finally(() => {
        if (active) setLoadingRelated(false);
      });
    return () => {
      active = false;
    };
  }, [book.id, book.title, book.author, localAssociated, relatedLoadedKey]);

  const associatedWorks = useMemo(
    () => [...localAssociated, ...externalWorks].slice(0, 24),
    [localAssociated, externalWorks],
  );

  const isTimerForThisBook = timer?.bookId === book.id;
  const elapsedMs = isTimerForThisBook ? getBookTimerElapsedMs(timer, nowMs) : 0;
  const progressPct =
    book.pages && book.pages > 0
      ? Math.min(100, Math.round(((book.pagesRead || 0) / book.pages) * 100))
      : book.status === 'COMPLETED'
        ? 100
        : 0;
  const safeCover = book.coverUrl && isSafeHttpUrl(book.coverUrl) ? book.coverUrl : '';

  const handleRefreshEnrichment = async () => {
    setEnriching(true);
    try {
      const meta = await enrichBookMetadata(book, { force: true, delayMs: 120 });
      if (!meta) {
        onNotify?.('Nenhum dado adicional encontrado em Google Books / Open Library.', 'info');
        return;
      }
      const updated = applyEnrichedMetadataToBook(book, meta);
      onReplaceBook(updated);
      onNotify?.(
        `Ficha atualizada via ${meta.sources
          .map((s) => (s === 'google-books' ? 'Google Books' : 'Open Library'))
          .join(' + ')}.`,
        'success',
      );
    } finally {
      setEnriching(false);
    }
  };

  const handleRefreshRelated = async () => {
    setLoadingRelated(true);
    try {
      const items = await fetchExternalAssociatedWorksForBook(book, localAssociated, { force: true });
      setExternalWorks(items);
    } finally {
      setLoadingRelated(false);
    }
  };

  const handleSaveEdit = (e: React.FormEvent) => {
    e.preventDefault();
    const pagesNum = Number(editPages);
    const yearNum = Number(editYear);
    const trimmedTitle = editTitle.trim();
    const trimmedCover = editCoverUrl.trim();
    const trimmedSynopsis = editSynopsis.trim();
    onUpdateBook(book.id, {
      ...(trimmedTitle ? { title: trimmedTitle } : {}),
      author: editAuthor.trim() || 'Autor desconhecido',
      illustrator: editIllustrator.trim() || undefined,
      series: editSeries.trim() || undefined,
      year: Number.isFinite(yearNum) && yearNum >= 1000 && yearNum <= 2100 ? Math.trunc(yearNum) : undefined,
      pages: Number.isFinite(pagesNum) && pagesNum > 0 ? Math.trunc(pagesNum) : null,
      isbn: editIsbn.trim() || null,
      publisher: editPublisher.trim() || undefined,
      coverUrl:
        trimmedCover && /^https?:\/\//i.test(trimmedCover)
          ? trimmedCover.replace(/^http:\/\//i, 'https://')
          : undefined,
      synopsis: trimmedSynopsis || undefined,
    });
    setEditing(false);
    onNotify?.('Ficha do livro salva.', 'success');
  };

  const handleOpenAssociatedWork = (work: BookAssociatedWork) => {
    if (work.kind === 'manga' && work.anilistId && onOpenManga) {
      onOpenManga(work.anilistId, work.origin === 'anilist' ? work.anilistMedia : undefined);
      return;
    }
    if (work.kind === 'anime' && work.anilistId && onOpenAnimeAniList) {
      onOpenAnimeAniList(work.anilistId, work.origin === 'anilist' ? work.anilistMedia : undefined);
      return;
    }
    if ((work.kind === 'movie' || work.kind === 'series') && work.tmdbId && onOpenTmdb) {
      onOpenTmdb(work.tmdbId, work.tmdbMediaType || (work.kind === 'movie' ? 'movie' : 'tv'));
      return;
    }
    if (work.seriesGroupId && onOpenAnimeSeries) {
      onOpenAnimeSeries(work.seriesGroupId);
      return;
    }
    if (work.kind === 'comic' && work.comicId && onOpenComic) {
      onOpenComic(work.comicId);
      return;
    }
    onNotify?.('Esta obra externa não possui dossiê disponível neste contexto.', 'info');
  };

  return (
    <div className="space-y-6" data-page="book-dossier">
      {/* Hero Banner */}
      <section className="relative overflow-hidden rounded-3xl border border-white/[0.08] bg-[#0d1420]">
        {safeCover && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 scale-110 bg-cover bg-center opacity-20 blur-2xl"
            style={{ backgroundImage: `url(${JSON.stringify(safeCover)})` }}
          />
        )}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#0d1420] via-[#0d1420]/80 to-[#0d1420]/40"
        />

        <div className="relative p-5 sm:p-7">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-[#0b1019]/85 px-3 py-1.5 text-xs font-semibold text-white transition hover:border-[#eab56b]/60"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              Voltar à Biblioteca
            </button>
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-lg border border-white/12 bg-[#0b1019]/80 px-2.5 py-1 text-[11px] font-medium text-[#cbd5e1]">
                {SOURCE_LABELS[book.source]}
              </span>
              {(book.enrichedSources || []).map((src) => (
                <span
                  key={src}
                  className="rounded-lg border border-sky-400/30 bg-sky-500/10 px-2.5 py-1 text-[11px] font-medium text-sky-200"
                >
                  {src === 'google-books' ? 'Google Books' : 'Open Library'}
                </span>
              ))}
              <button
                type="button"
                disabled={enriching}
                onClick={handleRefreshEnrichment}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-[#0b1019]/85 px-3 py-1.5 text-xs font-semibold text-sky-200 transition hover:border-sky-400/60 disabled:opacity-60"
              >
                {enriching ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                Atualizar dados
              </button>
              <button
                type="button"
                onClick={() => setEditing((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-[#0b1019]/85 px-3 py-1.5 text-xs font-semibold text-white transition hover:border-[#eab56b]/60"
              >
                <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                {editing ? 'Fechar edição' : 'Editar ficha'}
              </button>
            </div>
          </div>

          <div className="flex flex-col gap-6 sm:flex-row">
            <div className="mx-auto aspect-[2/3] w-40 shrink-0 overflow-hidden rounded-2xl border border-white/15 bg-[#090d14] shadow-2xl sm:mx-0 sm:w-48">
              <MediaImage
                src={safeCover}
                alt={book.title}
                title={book.title}
                kind="manga"
              />
            </div>

            <div className="min-w-0 flex-1 space-y-4">
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-[#eab56b]">
                  Dossiê de Livro
                </p>
                <h1 className="mt-1 font-display text-2xl font-bold tracking-tight text-white sm:text-3xl">
                  {book.title}
                </h1>
                <p className="mt-1 text-sm text-[#cbd5e1]">
                  {book.author}
                  {book.illustrator ? ` · Arte: ${book.illustrator}` : ''}
                  {book.series ? ` · Série: ${book.series}` : ''}
                </p>
              </div>

              <div className="flex flex-wrap gap-2 text-xs text-[#b8c6d8]">
                {book.year && (
                  <span className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#0b1019]/70 px-2.5 py-1">
                    <Calendar className="h-3.5 w-3.5 text-[#eab56b]" aria-hidden="true" />
                    {book.year}
                  </span>
                )}
                {book.pages && (
                  <span className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#0b1019]/70 px-2.5 py-1">
                    <BookOpen className="h-3.5 w-3.5 text-[#43c9bf]" aria-hidden="true" />
                    {book.pages} páginas
                  </span>
                )}
                {book.isbn && (
                  <span className="rounded-lg border border-white/10 bg-[#0b1019]/70 px-2.5 py-1 font-mono text-[11px]">
                    ISBN {book.isbn}
                  </span>
                )}
                {book.publisher && (
                  <span className="rounded-lg border border-white/10 bg-[#0b1019]/70 px-2.5 py-1">
                    {book.publisher}
                  </span>
                )}
                {book.language && (
                  <span className="rounded-lg border border-white/10 bg-[#0b1019]/70 px-2.5 py-1 uppercase">
                    {book.language}
                  </span>
                )}
              </div>

              {/* Status + progress + rating */}
              <div className="grid grid-cols-1 gap-3 rounded-2xl border border-white/[0.08] bg-[#0b1019]/75 p-4 sm:grid-cols-3">
                <label className="space-y-1">
                  <span className="block text-[10px] font-semibold uppercase tracking-wider text-[#8d9fb6]">
                    Status
                  </span>
                  <select
                    value={book.status}
                    onChange={(e) => {
                      const nextStatus = e.target.value as BookStatus;
                      onUpdateBook(book.id, {
                        status: nextStatus,
                        ...(nextStatus === 'COMPLETED' && book.pages ? { pagesRead: book.pages } : {}),
                      });
                    }}
                    className="w-full rounded-lg border border-white/12 bg-[#111824] px-2.5 py-1.5 text-xs font-medium text-white outline-none"
                  >
                    {(Object.keys(STATUS_LABELS) as BookStatus[]).map((st) => (
                      <option key={st} value={st}>
                        {STATUS_LABELS[st]}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="block text-[10px] font-semibold uppercase tracking-wider text-[#8d9fb6]">
                    Páginas lidas
                  </span>
                  <div className="flex gap-1.5">
                    <input
                      type="number"
                      min={0}
                      max={book.pages ? Math.max(book.pages, 9999) : 9999}
                      value={pagesReadDraft}
                      onChange={(e) => setPagesReadDraft(e.target.value)}
                      onBlur={() => {
                        const n = Math.max(0, Math.trunc(Number(pagesReadDraft) || 0));
                        onUpdateBook(book.id, { pagesRead: n });
                      }}
                      className="w-full rounded-lg border border-white/12 bg-[#111824] px-2.5 py-1.5 text-xs tabular-nums text-white outline-none"
                    />
                    <span className="self-center text-xs text-[#8d9fb6]">
                      /{book.pages ?? '—'}
                    </span>
                  </div>
                </label>

                <label className="space-y-1">
                  <span className="block text-[10px] font-semibold uppercase tracking-wider text-[#8d9fb6]">
                    Nota (0–10)
                  </span>
                  <div className="relative flex items-center">
                    <Star className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[#eab56b]" aria-hidden="true" />
                    <input
                      type="number"
                      step={0.5}
                      min={0}
                      max={10}
                      placeholder="—"
                      value={ratingDraft}
                      onChange={(e) => setRatingDraft(e.target.value)}
                      onBlur={() => {
                        const n = Number(ratingDraft);
                        onUpdateBook(book.id, {
                          rating: Number.isFinite(n) && n > 0 ? Math.min(10, Number(n.toFixed(1))) : null,
                        });
                      }}
                      className="w-full rounded-lg border border-white/12 bg-[#111824] py-1.5 pl-8 pr-2.5 text-xs tabular-nums text-white outline-none"
                    />
                  </div>
                </label>
              </div>

              {(book.pages || book.status === 'COMPLETED') && (
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px] text-[#9eb0c7]">
                    <span>Progresso de leitura</span>
                    <span className="tabular-nums font-semibold text-white">{progressPct}%</span>
                  </div>
                  <ProgressBar
                    model={{
                      amount: book.pagesRead || 0,
                      total: book.pages ?? null,
                      complete: book.status === 'COMPLETED',
                      caughtUp: false,
                      percent: progressPct,
                      unidentified: false,
                      reference: null,
                      note: null,
                    }}
                    unit="pág."
                    entryStatus={book.status}
                    compact
                  />
                </div>
              )}

              {/* Timer & quick actions */}
              <div className="flex flex-wrap items-center gap-2">
                {!isTimerForThisBook ? (
                  <button
                    type="button"
                    onClick={() => onStartTimer(book)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#eab56b] px-4 py-2 text-xs font-bold text-[#0b1019] transition hover:bg-[#f2c583]"
                  >
                    <Play className="h-3.5 w-3.5" aria-hidden="true" />
                    {timer ? 'Trocar timer para este livro' : 'Iniciar timer'}
                  </button>
                ) : (
                  <>
                    <span className="inline-flex items-center gap-2 rounded-xl border border-emerald-400/35 bg-emerald-500/10 px-3 py-2 font-mono text-xs font-bold tabular-nums text-emerald-200">
                      <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                      {formatClock(elapsedMs)}
                    </span>
                    <button
                      type="button"
                      onClick={onPauseOrResumeTimer}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-[#0b1019] px-3 py-2 text-xs font-semibold text-white hover:border-white/30"
                    >
                      {timer?.running ? (
                        <>
                          <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                          Pausar
                        </>
                      ) : (
                        <>
                          <Play className="h-3.5 w-3.5" aria-hidden="true" />
                          Retomar
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={onFinishTimer}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-3 py-2 text-xs font-bold text-[#04130d] hover:bg-emerald-400"
                    >
                      <Square className="h-3.5 w-3.5" aria-hidden="true" />
                      Finalizar sessão
                    </button>
                  </>
                )}

                <span className="ml-auto text-xs text-[#9eb0c7]">
                  {totalBookMinutes > 0
                    ? `${totalBookMinutes} min lidos (${bookSessions.length} sess${bookSessions.length === 1 ? 'ão' : 'ões'})`
                    : 'Sem sessões registradas'}
                </span>
              </div>

              {book.tags && book.tags.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {book.tags.map((tag) => (
                    <span
                      key={tag}
                      className="rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[11px] text-[#b8c6d8]"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Editable Ficha */}
      {editing && (
        <form
          onSubmit={handleSaveEdit}
          className="space-y-3 rounded-2xl border border-[#eab56b]/35 bg-[#111824] p-5"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-white">Editar ficha do livro</h2>
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="rounded-lg p-1 text-[#8d9fb6] hover:text-white"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="space-y-1 sm:col-span-2">
              <span className="block text-[11px] text-[#8d9fb6]">Título</span>
              <input
                type="text"
                required
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
                className="w-full rounded-lg border border-white/12 bg-[#0b1019] px-3 py-1.5 text-xs text-white outline-none"
              />
            </label>
            <label className="space-y-1">
              <span className="block text-[11px] text-[#8d9fb6]">Série / Coleção</span>
              <input
                type="text"
                value={editSeries}
                onChange={(e) => setEditSeries(e.target.value)}
                placeholder="Ex.: Crônicas de Gelo e Fogo"
                className="w-full rounded-lg border border-white/12 bg-[#0b1019] px-3 py-1.5 text-xs text-white outline-none"
              />
            </label>
            <label className="space-y-1">
              <span className="block text-[11px] text-[#8d9fb6]">Autor(a)</span>
              <input
                type="text"
                value={editAuthor}
                onChange={(e) => setEditAuthor(e.target.value)}
                className="w-full rounded-lg border border-white/12 bg-[#0b1019] px-3 py-1.5 text-xs text-white outline-none"
              />
            </label>
            <label className="space-y-1">
              <span className="block text-[11px] text-[#8d9fb6]">Artista / Ilustrador</span>
              <input
                type="text"
                value={editIllustrator}
                onChange={(e) => setEditIllustrator(e.target.value)}
                className="w-full rounded-lg border border-white/12 bg-[#0b1019] px-3 py-1.5 text-xs text-white outline-none"
              />
            </label>
            <label className="space-y-1">
              <span className="block text-[11px] text-[#8d9fb6]">Editora</span>
              <input
                type="text"
                value={editPublisher}
                onChange={(e) => setEditPublisher(e.target.value)}
                className="w-full rounded-lg border border-white/12 bg-[#0b1019] px-3 py-1.5 text-xs text-white outline-none"
              />
            </label>
            <label className="space-y-1">
              <span className="block text-[11px] text-[#8d9fb6]">Ano</span>
              <input
                type="number"
                value={editYear}
                onChange={(e) => setEditYear(e.target.value)}
                className="w-full rounded-lg border border-white/12 bg-[#0b1019] px-3 py-1.5 text-xs text-white outline-none"
              />
            </label>
            <label className="space-y-1">
              <span className="block text-[11px] text-[#8d9fb6]">Páginas totais</span>
              <input
                type="number"
                value={editPages}
                onChange={(e) => setEditPages(e.target.value)}
                className="w-full rounded-lg border border-white/12 bg-[#0b1019] px-3 py-1.5 text-xs text-white outline-none"
              />
            </label>
            <label className="space-y-1">
              <span className="block text-[11px] text-[#8d9fb6]">ISBN / ISBN-13</span>
              <input
                type="text"
                value={editIsbn}
                onChange={(e) => setEditIsbn(e.target.value)}
                placeholder="978..."
                className="w-full rounded-lg border border-white/12 bg-[#0b1019] px-3 py-1.5 text-xs font-mono text-white outline-none"
              />
            </label>
          </div>
          <label className="block space-y-1">
            <span className="block text-[11px] text-[#8d9fb6]">URL da capa</span>
            <input
              type="url"
              value={editCoverUrl}
              onChange={(e) => setEditCoverUrl(e.target.value)}
              placeholder="https://..."
              className="w-full rounded-lg border border-white/12 bg-[#0b1019] px-3 py-1.5 text-xs text-white outline-none"
            />
          </label>
          <label className="block space-y-1">
            <span className="block text-[11px] text-[#8d9fb6]">Sinopse</span>
            <textarea
              rows={4}
              value={editSynopsis}
              onChange={(e) => setEditSynopsis(e.target.value)}
              className="w-full rounded-lg border border-white/12 bg-[#0b1019] px-3 py-2 text-xs text-white outline-none"
            />
          </label>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                onDeleteBook(book.id);
                onBack();
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-400/35 px-3 py-1.5 text-xs font-semibold text-rose-300 hover:bg-rose-500/10"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              Remover livro
            </button>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#eab56b] px-4 py-1.5 text-xs font-bold text-[#0b1019] hover:bg-[#f2c583]"
            >
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
              Salvar ficha
            </button>
          </div>
        </form>
      )}

      {/* Sinopse PT-BR + Críticas */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <section className="rounded-2xl border border-white/[0.08] bg-[#111824] p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-sm font-semibold text-white">Sinopse</h2>
            {!book.synopsis && (
              <button
                type="button"
                onClick={() => setEditing(true)}
                className="text-[11px] font-medium text-[#eab56b] hover:underline"
              >
                Adicionar manualmente
              </button>
            )}
          </div>
          {book.synopsis ? (
            <p className="mt-2.5 whitespace-pre-line text-sm leading-relaxed text-[#cbd5e1]">
              {book.synopsis}
            </p>
          ) : (
            <p className="mt-2.5 rounded-xl border border-dashed border-white/10 bg-[#0b1019] px-3.5 py-4 text-xs leading-relaxed text-[#8d9fb6]">
              Nenhuma sinopse em português disponível ainda. Edite a ficha manualmente ou clique em &quot;Atualizar dados&quot;.
            </p>
          )}
        </section>

        <section
          data-section="book-reviews-link"
          className="flex flex-col justify-between gap-3 rounded-2xl border border-white/[0.08] bg-[#111824] p-4 sm:p-5"
        >
          <div className="space-y-2">
            <h2 className="flex items-center gap-2 font-display text-sm font-semibold text-white">
              <MessageSquareQuote className="h-4 w-4 text-[#eab56b]" aria-hidden="true" />
              Críticas
            </h2>
            {book.notes?.trim() ? (
              <blockquote className="rounded-xl border-l-2 border-[#eab56b]/60 bg-[#0b1019] px-3 py-2 text-xs leading-relaxed text-[#cbd5e1]">
                {book.notes}
              </blockquote>
            ) : (
              <p className="text-xs leading-relaxed text-[#8d9fb6]">
                Registre e gerencie suas avaliações e resenhas completas na central de Críticas do Atlas.
              </p>
            )}
          </div>
          {onOpenReviews && (
            <button
              type="button"
              onClick={onOpenReviews}
              className="inline-flex w-fit items-center gap-1.5 rounded-xl border border-[#eab56b]/40 bg-[#eab56b]/10 px-3.5 py-2 text-xs font-semibold text-[#eab56b] transition hover:bg-[#eab56b]/20"
            >
              <MessageSquareQuote className="h-3.5 w-3.5" aria-hidden="true" />
              Abrir Críticas
            </button>
          )}
        </section>
      </div>

      {/* Associated Works */}
      <section
        data-section="book-associated-works"
        className="rounded-2xl border border-white/[0.08] bg-[#111824] p-4 sm:p-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 font-display text-base font-semibold text-white">
            <Layers className="h-4 w-4 text-[#eab56b]" aria-hidden="true" />
            Obras associadas ({associatedWorks.length})
          </h2>
          <button
            type="button"
            disabled={loadingRelated}
            onClick={handleRefreshRelated}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/12 bg-[#0b1019] px-2.5 py-1 text-[11px] font-medium text-[#cbd5e1] transition hover:border-white/30 disabled:opacity-60"
          >
            {loadingRelated ? (
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCw className="h-3 w-3" aria-hidden="true" />
            )}
            Atualizar
          </button>
        </div>

        {loadingRelated && associatedWorks.length === 0 ? (
          <p className="mt-4 text-xs text-[#8d9fb6]">
            Buscando filmes, séries e animes relacionados no Atlas, TMDb e AniList...
          </p>
        ) : associatedWorks.length === 0 ? (
          <p className="mt-4 rounded-xl border border-dashed border-white/10 bg-[#0b1019] px-4 py-6 text-center text-xs text-[#8d9fb6]">
            Nenhum resultado encontrado para obras associadas a este título ou autor.
          </p>
        ) : (
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {associatedWorks.map((work) => {
              const Icon =
                work.kind === 'movie'
                  ? Film
                  : work.kind === 'series'
                    ? Tv
                    : work.kind === 'anime'
                      ? Tv
                      : BookOpen;
              return (
                <button
                  key={work.key}
                  type="button"
                  onClick={() => handleOpenAssociatedWork(work)}
                  className="flex items-center gap-3 rounded-xl border border-white/[0.08] bg-[#0b1019] p-3 text-left transition hover:border-[#eab56b]/55"
                >
                  <div className="aspect-[2/3] w-12 shrink-0 overflow-hidden rounded-lg border border-white/10 bg-[#090d14]">
                    <MediaImage
                      src={work.coverUrl || ''}
                      alt={work.title}
                      title={work.title}
                      kind={work.kind === 'manga' || work.kind === 'comic' ? 'manga' : 'anime'}
                    />
                  </div>
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="truncate text-xs font-semibold text-white">{work.title}</p>
                    <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-[#8d9fb6]">
                      <span className="inline-flex items-center gap-1 text-[#cbd5e1]">
                        <Icon className="h-3 w-3" aria-hidden="true" />
                        {KIND_LABELS[work.kind]}
                      </span>
                      {work.year && <span>· {work.year}</span>}
                      {work.rating ? <span>· ★ {work.rating.toFixed(1)}</span> : null}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${
                          work.origin === 'collection'
                            ? 'border-emerald-400/35 bg-emerald-500/10 text-emerald-200'
                            : 'border-white/10 bg-white/[0.04] text-[#9eb0c7]'
                        }`}
                      >
                        {ORIGIN_LABELS[work.origin]}
                      </span>
                      <span className="truncate text-[10px] text-[#7c8da5]">{work.matchReason}</span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Highlights & Sessions */}
      {(bookHighlights.length > 0 || bookSessions.length > 0) && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {bookHighlights.length > 0 && (
            <section className="rounded-2xl border border-white/[0.08] bg-[#111824] p-5">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
                <Highlighter className="h-4 w-4 text-sky-300" aria-hidden="true" />
                Destaques Kindle ({bookHighlights.length})
              </h2>
              <div className="mt-3 max-h-80 space-y-2 overflow-y-auto pr-1">
                {bookHighlights.map((hl) => (
                  <blockquote
                    key={hl.id}
                    className="rounded-xl border-l-2 border-[#eab56b]/70 bg-[#0b1019] px-3 py-2 text-xs text-[#d7e0ec]"
                  >
                    <p>{hl.text}</p>
                    <span className="mt-1 block text-[10px] text-[#7c8da5]">
                      {[hl.page ? `pág. ${hl.page}` : '', hl.location ? `pos. ${hl.location}` : '', hl.addedAt || '']
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </blockquote>
                ))}
              </div>
            </section>
          )}

          {bookSessions.length > 0 && (
            <section className="rounded-2xl border border-white/[0.08] bg-[#111824] p-5">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
                <Clock className="h-4 w-4 text-emerald-300" aria-hidden="true" />
                Sessões deste livro ({bookSessions.length})
              </h2>
              <div className="mt-3 max-h-80 space-y-2 overflow-y-auto pr-1">
                {bookSessions.map((s) => (
                  <div
                    key={s.id}
                    className="rounded-xl border border-white/[0.06] bg-[#0b1019] px-3 py-2 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-white">{s.date}</span>
                      <span className="tabular-nums text-[#9eb0c7]">
                        {s.minutes} min{s.pagesRead > 0 ? ` · ${s.pagesRead} pág.` : ''} · {s.origin}
                      </span>
                    </div>
                    {s.note && <p className="mt-1 text-[11px] text-[#7c8da5]">{s.note}</p>}
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
