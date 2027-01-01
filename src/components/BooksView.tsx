import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  Clock,
  FileUp,
  Highlighter,
  LayoutGrid,
  List,
  Loader2,
  Pause,
  Play,
  Plus,
  Search,
  Sparkles,
  Square,
  Star,
  Trash2,
} from 'lucide-react';
import { BannerHeader, type BannerOption } from '@/src/components/BannerHeader';
import BookDossierView from '@/src/components/BookDossierView';
import { MediaImage } from '@/src/components/MediaImage';
import {
  applyEnrichedMetadataToBook,
  enqueueBookEnrichmentBatch,
  enrichBookMetadata,
  hydrateBookEnrichmentCache,
} from '@/src/lib/bookEnrichment';
import type { BookLocalCollectionContext } from '@/src/lib/bookRelations';
import {
  BOOK_STATUS_BADGE_CLASSES,
  BOOK_STATUS_LABELS,
  BOOKS_UPDATED_EVENT,
  buildSessionFromTimer,
  dedupeBooks,
  getBookTimerElapsedMs,
  hydrateBooksStore,
  makeBookId,
  mergeImportedBooks,
  mergeImportedHighlights,
  normBookKey,
  parseCalibreOrGoodreadsCsv,
  parseKindleClippings,
  parseSkoobJson,
  pauseBookTimer,
  readBookPrefs,
  readBooksStore,
  readBookTimer,
  resumeBookTimer,
  startBookTimer,
  writeBookPrefs,
  writeBooksStore,
  writeBookTimer,
  type BookEntry,
  type BookReadingSession,
  type BooksStore,
  type BookStatus,
  type BookTimerState,
  type BookViewMode,
} from '@/src/lib/books';
import { isSafeHttpUrl } from '@/src/lib/mediaHelpers';
import type { AniListMedia, BannerPreference, TmdbMediaType } from '@/src/types/atlas';

interface BooksViewProps {
  userId?: string | null;
  initialBookId?: string | null;
  onConsumeInitialBookId?: () => void;
  collectionContext?: BookLocalCollectionContext;
  bannerPref?: BannerPreference;
  onSaveBanner?: (pref: BannerPreference) => Promise<void>;
  onUploadBanner?: (file: File) => Promise<void>;
  onOpenManga?: (id: number, discoverMedia?: AniListMedia) => void;
  onOpenAnimeAniList?: (id: number, discoverMedia?: AniListMedia) => void;
  onOpenAnimeSeries?: (seriesId: string) => void;
  onOpenTmdb?: (tmdbId: number, mediaType: TmdbMediaType) => void;
  onOpenComic?: (comicId: string) => void;
  onNotify?: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

const SOURCE_LABELS: Record<BookEntry['source'], string> = {
  manual: 'Manual',
  skoob: 'Skoob',
  goodreads: 'Goodreads',
  calibre: 'Calibre',
  kindle: 'Kindle',
};

const ALL_STATUSES: BookStatus[] = ['READING', 'COMPLETED', 'PLANNING', 'DROPPED'];

function formatDurationClock(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

export default function BooksView({
  userId,
  initialBookId = null,
  onConsumeInitialBookId,
  collectionContext,
  bannerPref = { mode: 'automatic' },
  onSaveBanner,
  onUploadBanner,
  onOpenManga,
  onOpenAnimeAniList,
  onOpenAnimeSeries,
  onOpenTmdb,
  onOpenComic,
  onNotify,
}: BooksViewProps) {
  const [store, setStore] = useState<BooksStore>(() => readBooksStore(userId));
  const [timer, setTimer] = useState<BookTimerState | null>(() => readBookTimer(userId));
  const [viewMode, setViewMode] = useState<BookViewMode>(() => readBookPrefs(userId).viewMode);
  const storeRef = useRef<BooksStore>(store);
  const timerRef = useRef<BookTimerState | null>(timer);
  const storageErrorShownRef = useRef(false);
  const mutationVersionRef = useRef(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [selectedTimerBookId, setSelectedTimerBookId] = useState('');
  const [timerPagesRead, setTimerPagesRead] = useState('');
  const [timerNote, setTimerNote] = useState('');

  // Active dossier
  const [selectedBookId, setSelectedBookId] = useState<string | null>(initialBookId);

  // Filters & manual book form
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | BookStatus>('ALL');
  const [showAddBook, setShowAddBook] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newAuthor, setNewAuthor] = useState('');
  const [newPages, setNewPages] = useState('');
  const [newIsbn, setNewIsbn] = useState('');
  const [newStatus, setNewStatus] = useState<BookStatus>('READING');
  const [addingEnrich, setAddingEnrich] = useState(false);

  // Manual reading session form
  const [manualBookId, setManualBookId] = useState('');
  const [manualMinutes, setManualMinutes] = useState('30');
  const [manualPages, setManualPages] = useState('');
  const [manualDate, setManualDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [manualNote, setManualNote] = useState('');

  // Import & enrichment state
  const [importStatus, setImportStatus] = useState('');
  const [enrichProgress, setEnrichProgress] = useState<{ done: number; total: number } | null>(null);
  const [expandedBookId, setExpandedBookId] = useState<string | null>(null);
  const csvInputRef = useRef<HTMLInputElement | null>(null);
  const skoobJsonInputRef = useRef<HTMLInputElement | null>(null);
  const kindleInputRef = useRef<HTMLInputElement | null>(null);

  // Hydrate full library + enrichment cache from IndexedDB on mount / user switch
  useEffect(() => {
    let active = true;
    const versionAtStart = mutationVersionRef.current;
    const loadedTimer = readBookTimer(userId);
    timerRef.current = loadedTimer;
    setTimer(loadedTimer);
    setViewMode(readBookPrefs(userId).viewMode);
    setNowMs(Date.now());
    storageErrorShownRef.current = false;

    void hydrateBookEnrichmentCache();
    void hydrateBooksStore(userId).then((hydrated) => {
      if (!active) return;
      // Do not clobber mutations the user performed while IndexedDB was opening
      if (mutationVersionRef.current !== versionAtStart) return;
      storeRef.current = hydrated;
      setStore(hydrated);
    });
    return () => {
      active = false;
    };
  }, [userId]);

  // Listen to cross-tab storage updates (timer / prefs / IDB pointer)
  useEffect(() => {
    const syncTimerAndPrefs = () => {
      const loadedTimer = readBookTimer(userId);
      timerRef.current = loadedTimer;
      setTimer(loadedTimer);
      setNowMs(Date.now());
    };
    const onStorage = (e: StorageEvent) => {
      if (!e.key || e.key.startsWith('atlas-books-timer-')) syncTimerAndPrefs();
      if (!e.key || e.key.startsWith('atlas-books-meta-')) {
        void hydrateBooksStore(userId).then((hydrated) => {
          storeRef.current = hydrated;
          setStore(hydrated);
        });
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') setNowMs(Date.now());
    };
    window.addEventListener('storage', onStorage);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('storage', onStorage);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [userId]);

  // Consume external deep-link from Profile (Top 5 / Livros recentes)
  useEffect(() => {
    if (!initialBookId) return;
    setSelectedBookId(initialBookId);
    onConsumeInitialBookId?.();
  }, [initialBookId, onConsumeInitialBookId]);

  // Live timer tick
  useEffect(() => {
    if (!timer?.running) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [timer?.running, timer?.startedAt]);

  const notifyStorageErrorOnce = useCallback(
    (msg: string) => {
      if (storageErrorShownRef.current) return;
      storageErrorShownRef.current = true;
      onNotify?.(msg, 'error');
    },
    [onNotify],
  );

  // Synchronous memory + IndexedDB persist helpers (outside React setState updaters)
  const commitStore = useCallback(
    (updater: (prev: BooksStore) => BooksStore): BooksStore => {
      mutationVersionRef.current += 1;
      const next = updater(storeRef.current);
      storeRef.current = next;
      const saved = writeBooksStore(next, userId);
      setStore(next);
      if (saved) {
        storageErrorShownRef.current = false;
      } else {
        notifyStorageErrorOnce('Não foi possível salvar os livros localmente. Tente liberar espaço no navegador.');
      }
      return next;
    },
    [userId, notifyStorageErrorOnce],
  );

  const commitTimer = useCallback(
    (next: BookTimerState | null) => {
      timerRef.current = next;
      const saved = writeBookTimer(next, userId);
      setTimer(next);
      if (!saved) {
        notifyStorageErrorOnce('Não foi possível persistir o estado do timer localmente.');
      }
    },
    [userId, notifyStorageErrorOnce],
  );

  const handleChangeViewMode = (mode: BookViewMode) => {
    setViewMode(mode);
    writeBookPrefs({ viewMode: mode }, userId);
  };

  const runBatchEnrichment = useCallback(
    (books: BookEntry[]) => {
      const deduped = dedupeBooks(books);
      const pending = deduped.filter(
        (b) =>
          !b.coverUrl ||
          !b.synopsis ||
          !b.isbn ||
          !b.year ||
          !b.pages ||
          b.author === 'Autor desconhecido',
      );
      if (!pending.length) return;
      storageErrorShownRef.current = false;
      const total = Math.min(pending.length, 30);
      setEnrichProgress({ done: 0, total });
      enqueueBookEnrichmentBatch(
        pending,
        (bookId, meta) => {
          commitStore((prev) => ({
            ...prev,
            books: prev.books.map((b) =>
              b.id === bookId ? applyEnrichedMetadataToBook(b, meta) : b,
            ),
          }));
        },
        {
          delayMs: 260,
          maxItems: 30,
          onProgress: (done, t) => setEnrichProgress({ done, total: t }),
          onErrorOnce: (msg) => onNotify?.(msg, 'error'),
          onComplete: (enrichedCount) => {
            setEnrichProgress(null);
            if (enrichedCount > 0) {
              onNotify?.(
                `${enrichedCount} livro(s) enriquecidos via Google Books / Open Library.`,
                'success',
              );
            }
          },
        },
      );
    },
    [commitStore, onNotify],
  );

  const activeBookId = timer?.bookId || selectedTimerBookId || store.books[0]?.id || '';
  const activeBook = store.books.find((b) => b.id === activeBookId) || null;
  const elapsedMs = getBookTimerElapsedMs(timer, nowMs);
  const selectedBook = selectedBookId
    ? store.books.find((b) => b.id === selectedBookId) || null
    : null;

  const filteredBooks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return store.books
      .filter((b) => statusFilter === 'ALL' || b.status === statusFilter)
      .filter((b) =>
        !q
          ? true
          : b.title.toLowerCase().includes(q) ||
            b.author.toLowerCase().includes(q) ||
            (b.illustrator || '').toLowerCase().includes(q) ||
            (b.isbn || '').toLowerCase().includes(q) ||
            (b.tags || []).some((t) => t.toLowerCase().includes(q)),
      )
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }, [store.books, searchQuery, statusFilter]);

  const totalMinutes = useMemo(
    () => store.sessions.reduce((acc, s) => acc + (s.minutes || 0), 0),
    [store.sessions],
  );
  const completedCount = useMemo(
    () => store.books.filter((b) => b.status === 'COMPLETED').length,
    [store.books],
  );
  const missingMetaCount = useMemo(
    () =>
      store.books.filter(
        (b) => !b.coverUrl || !b.synopsis || !b.isbn || !b.year || !b.pages,
      ).length,
    [store.books],
  );

  const handleStartTimerFor = (target: BookEntry | null) => {
    if (!target) {
      onNotify?.('Adicione ou importe um livro para iniciar o timer.', 'info');
      return;
    }
    const now = Date.now();
    setNowMs(now);
    commitTimer(startBookTimer(target.id, target.title, now));
  };

  const handlePauseOrResume = () => {
    const current = timerRef.current;
    if (!current) return;
    const now = Date.now();
    setNowMs(now);
    commitTimer(current.running ? pauseBookTimer(current, now) : resumeBookTimer(current, now));
  };

  const handleFinishTimer = () => {
    const current = timerRef.current;
    if (!current) return;
    const now = Date.now();
    const pagesNum = Number(timerPagesRead) || 0;
    const session = buildSessionFromTimer(current, pagesNum, timerNote, now);
    commitStore((prev) => ({
      ...prev,
      sessions: [session, ...prev.sessions],
      books: prev.books.map((b) =>
        b.id === session.bookId
          ? {
              ...b,
              pagesRead: (b.pagesRead || 0) + session.pagesRead,
              updatedAt: now,
            }
          : b,
      ),
    }));
    commitTimer(null);
    setTimerPagesRead('');
    setTimerNote('');
    onNotify?.(`Sessão salva: ${session.minutes} min em ${session.bookTitle}.`, 'success');
  };

  const handleUpdateBook = useCallback(
    (bookId: string, patch: Partial<BookEntry>) => {
      const now = Date.now();
      commitStore((prev) => ({
        ...prev,
        books: prev.books.map((b) =>
          b.id === bookId ? { ...b, ...patch, updatedAt: now } : b,
        ),
      }));
    },
    [commitStore],
  );

  const handleReplaceBook = useCallback(
    (updated: BookEntry) => {
      commitStore((prev) => ({
        ...prev,
        books: prev.books.map((b) => (b.id === updated.id ? updated : b)),
      }));
    },
    [commitStore],
  );

  const handleAddBook = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = newTitle.trim();
    if (!title) return;
    const author = newAuthor.trim() || 'Autor desconhecido';
    const pages = Number(newPages) > 0 ? Math.trunc(Number(newPages)) : null;
    const isbn = newIsbn.trim() || null;
    const now = Date.now();
    const baseEntry: BookEntry = {
      id: makeBookId(title, author),
      title,
      author,
      pages,
      pagesRead: newStatus === 'COMPLETED' && pages ? pages : 0,
      status: newStatus,
      isbn,
      source: 'manual',
      createdAt: now,
      updatedAt: now,
    };

    commitStore((prev) => {
      const merged = mergeImportedBooks(prev.books, [baseEntry]);
      return { ...prev, books: merged.books };
    });
    setSelectedTimerBookId(baseEntry.id);
    setManualBookId(baseEntry.id);
    setNewTitle('');
    setNewAuthor('');
    setNewPages('');
    setNewIsbn('');
    setShowAddBook(false);
    onNotify?.(`Livro adicionado: ${baseEntry.title}. Buscando dados...`, 'success');

    setAddingEnrich(true);
    try {
      const meta = await enrichBookMetadata(baseEntry, { delayMs: 120 });
      if (meta) {
        commitStore((prev) => ({
          ...prev,
          books: prev.books.map((b) =>
            b.id === baseEntry.id ? applyEnrichedMetadataToBook(b, meta) : b,
          ),
        }));
      }
    } finally {
      setAddingEnrich(false);
    }
  };

  const handleAddManualSession = (e: React.FormEvent) => {
    e.preventDefault();
    const targetId = manualBookId || storeRef.current.books[0]?.id;
    const book = storeRef.current.books.find((b) => b.id === targetId);
    const minutes = Math.max(1, Math.trunc(Number(manualMinutes) || 0));
    if (!book || !minutes) return;
    const pagesRead = Math.max(0, Math.trunc(Number(manualPages) || 0));
    const now = Date.now();
    const session: BookReadingSession = {
      id: `sess:manual:${now}:${Math.random().toString(36).slice(2, 7)}`,
      bookId: book.id,
      bookTitle: book.title,
      minutes,
      pagesRead,
      date: manualDate || new Date(now).toISOString().slice(0, 10),
      ...(manualNote.trim() ? { note: manualNote.trim() } : {}),
      origin: 'manual',
      createdAt: now,
    };
    commitStore((prev) => ({
      ...prev,
      sessions: [session, ...prev.sessions],
      books: prev.books.map((b) =>
        b.id === book.id
          ? {
              ...b,
              pagesRead: (b.pagesRead || 0) + pagesRead,
              updatedAt: now,
            }
          : b,
      ),
    }));
    setManualPages('');
    setManualNote('');
    onNotify?.(`Sessão manual registrada (${minutes} min).`, 'success');
  };

  const handleCsvFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    storageErrorShownRef.current = false;
    try {
      const text = await file.text();
      const parsed = parseCalibreOrGoodreadsCsv(text);
      if (!parsed.books.length) {
        setImportStatus('Nenhum livro encontrado no CSV. Verifique as colunas (Title/Author ou Título/Autor).');
        return;
      }
      const dedupedIncoming = dedupeBooks(parsed.books);
      const merged = mergeImportedBooks(storeRef.current.books, dedupedIncoming);
      commitStore((prev) => ({
        ...prev,
        books: mergeImportedBooks(prev.books, dedupedIncoming).books,
      }));
      setImportStatus(
        `CSV (${parsed.format}) importado: ${merged.added} novos, ${merged.updated} atualizados.`,
      );
      onNotify?.(`${dedupedIncoming.length} livro(s) lidos do CSV (${parsed.format}).`, 'success');
      runBatchEnrichment(dedupedIncoming);
    } catch {
      setImportStatus('Falha ao ler o arquivo CSV.');
    }
  };

  const handleSkoobJsonFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    storageErrorShownRef.current = false;
    try {
      const text = await file.text();
      const parsed = parseSkoobJson(text);
      if (!parsed.books.length) {
        setImportStatus('Nenhum livro válido encontrado no JSON do Skoob (title/author/rating/status).');
        return;
      }
      const dedupedIncoming = dedupeBooks(parsed.books);
      const merged = mergeImportedBooks(storeRef.current.books, dedupedIncoming);
      commitStore((prev) => ({
        ...prev,
        books: mergeImportedBooks(prev.books, dedupedIncoming).books,
      }));
      setImportStatus(
        `Skoob JSON importado: ${merged.added} novos, ${merged.updated} atualizados.`,
      );
      onNotify?.(`${dedupedIncoming.length} livro(s) lidos do Skoob JSON.`, 'success');
      runBatchEnrichment(dedupedIncoming);
    } catch {
      setImportStatus('Falha ao ler o arquivo JSON do Skoob.');
    }
  };

  const handleKindleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    storageErrorShownRef.current = false;
    try {
      const text = await file.text();
      const parsed = parseKindleClippings(text);
      if (!parsed.highlights.length && !parsed.books.length) {
        setImportStatus('Nenhum destaque válido encontrado no arquivo My Clippings.txt.');
        return;
      }
      const dedupedIncoming = dedupeBooks(parsed.books);
      const mergedBooks = mergeImportedBooks(storeRef.current.books, dedupedIncoming);
      const mergedHighlights = mergeImportedHighlights(storeRef.current.highlights, parsed.highlights);
      commitStore((prev) => ({
        ...prev,
        books: mergeImportedBooks(prev.books, dedupedIncoming).books,
        highlights: mergeImportedHighlights(prev.highlights, parsed.highlights).highlights,
      }));
      setImportStatus(
        `Kindle importado: ${mergedBooks.added} livros novos e ${mergedHighlights.added} destaques adicionados.`,
      );
      onNotify?.(`${parsed.highlights.length} destaque(s) Kindle processados.`, 'success');
      runBatchEnrichment(dedupedIncoming);
    } catch {
      setImportStatus('Falha ao ler o arquivo My Clippings.txt.');
    }
  };

  const handleStatusChange = (bookId: string, status: BookStatus) => {
    handleUpdateBook(bookId, {
      status,
      ...(status === 'COMPLETED'
        ? (() => {
            const b = storeRef.current.books.find((x) => x.id === bookId);
            return b?.pages ? { pagesRead: b.pages } : {};
          })()
        : {}),
    });
  };

  const handleDeleteBook = (bookId: string) => {
    commitStore((prev) => ({
      ...prev,
      books: prev.books.filter((b) => b.id !== bookId),
      sessions: prev.sessions.filter((s) => s.bookId !== bookId),
    }));
    if (timerRef.current?.bookId === bookId) commitTimer(null);
    if (selectedBookId === bookId) setSelectedBookId(null);
  };

  const handleDeleteSession = (sessionId: string) => {
    commitStore((prev) => ({
      ...prev,
      sessions: prev.sessions.filter((s) => s.id !== sessionId),
    }));
  };

  const bannerOptions: BannerOption[] = useMemo(
    () =>
      store.books
        .filter((b) => b.coverUrl && isSafeHttpUrl(b.coverUrl))
        .map((b) => ({
          id: b.id,
          title: b.title,
          image: b.coverUrl || '',
          score: typeof b.rating === 'number' ? b.rating : 0,
        }))
        .sort((a, b) => b.score - a.score)
        .slice(0, 30),
    [store.books],
  );

  // Dedicated Book Dossier page
  if (selectedBook) {
    return (
      <BookDossierView
        book={selectedBook}
        sessions={store.sessions}
        highlights={store.highlights}
        timer={timer}
        nowMs={nowMs}
        collectionContext={collectionContext}
        onBack={() => setSelectedBookId(null)}
        onUpdateBook={handleUpdateBook}
        onReplaceBook={handleReplaceBook}
        onDeleteBook={handleDeleteBook}
        onStartTimer={handleStartTimerFor}
        onPauseOrResumeTimer={handlePauseOrResume}
        onFinishTimer={handleFinishTimer}
        onOpenManga={onOpenManga}
        onOpenAnimeAniList={onOpenAnimeAniList}
        onOpenAnimeSeries={onOpenAnimeSeries}
        onOpenTmdb={onOpenTmdb}
        onOpenComic={onOpenComic}
        onNotify={onNotify}
      />
    );
  }

  return (
    <div className="space-y-6" data-section="books-workspace" data-persistence-event={BOOKS_UPDATED_EVENT}>
      <BannerHeader
        scope="livros"
        discreet
        compactEditButton
        readOnly={!onSaveBanner}
        eyebrow="ESTANTE PESSOAL"
        title="Livros"
        preference={bannerPref}
        options={bannerOptions}
        onSavePreference={onSaveBanner || (async () => {})}
        onUploadFile={onUploadBanner || (async () => {})}
      />

      {/* KPI Strip */}
      <div className="grid grid-cols-1 gap-3 min-[400px]:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-white/[0.08] bg-[#111824] p-4">
          <div className="text-[11px] font-medium uppercase tracking-wider text-[#8d9fb6]">Livros</div>
          <div className="mt-1 tabular-nums text-2xl font-bold text-white">{store.books.length}</div>
        </div>
        <div className="rounded-xl border border-white/[0.08] bg-[#111824] p-4">
          <div className="text-[11px] font-medium uppercase tracking-wider text-[#8d9fb6]">Concluídos</div>
          <div className="mt-1 tabular-nums text-2xl font-bold text-emerald-300">{completedCount}</div>
        </div>
        <div className="rounded-xl border border-white/[0.08] bg-[#111824] p-4">
          <div className="text-[11px] font-medium uppercase tracking-wider text-[#8d9fb6]">Tempo lido</div>
          <div className="mt-1 tabular-nums text-2xl font-bold text-[#eab56b]">
            {totalMinutes >= 60 ? `${(totalMinutes / 60).toFixed(1)}h` : `${totalMinutes} min`}
          </div>
        </div>
        <div className="rounded-xl border border-white/[0.08] bg-[#111824] p-4">
          <div className="text-[11px] font-medium uppercase tracking-wider text-[#8d9fb6]">Destaques Kindle</div>
          <div className="mt-1 tabular-nums text-2xl font-bold text-sky-300">{store.highlights.length}</div>
        </div>
      </div>

      {/* Timer + Manual session + Importers */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* Persistent Timer */}
        <section className="rounded-2xl border border-white/[0.08] bg-[#111824] p-5" data-section="books-timer">
          <div className="flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
              <Clock className="h-4 w-4 text-[#eab56b]" aria-hidden="true" />
              Timer de leitura
            </h2>
            {timer && (
              <span className="font-mono text-[10px] uppercase tracking-wider text-emerald-300">
                {timer.running ? 'Ativo' : 'Pausado'}
              </span>
            )}
          </div>

          <div className="mt-3">
            <select
              aria-label="Livro do timer"
              value={activeBookId}
              disabled={Boolean(timer)}
              onChange={(e) => setSelectedTimerBookId(e.target.value)}
              className="w-full rounded-lg border border-white/12 bg-[#0b1019] px-3 py-2 text-xs text-white outline-none disabled:opacity-60"
            >
              {store.books.length === 0 ? (
                <option value="">Adicione um livro primeiro</option>
              ) : (
                store.books.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.title}
                  </option>
                ))
              )}
            </select>
          </div>

          <div className="mt-4 flex items-center justify-center rounded-xl border border-white/[0.06] bg-[#0b1019] py-5 font-mono text-3xl font-bold tabular-nums text-white">
            {formatDurationClock(elapsedMs)}
          </div>

          {timer && (
            <div className="mt-3 grid grid-cols-2 gap-2">
              <input
                type="number"
                min={0}
                placeholder="Páginas lidas"
                value={timerPagesRead}
                onChange={(e) => setTimerPagesRead(e.target.value)}
                className="rounded-lg border border-white/12 bg-[#0b1019] px-2.5 py-1.5 text-xs text-white outline-none"
              />
              <input
                type="text"
                placeholder="Nota rápida"
                value={timerNote}
                onChange={(e) => setTimerNote(e.target.value)}
                className="rounded-lg border border-white/12 bg-[#0b1019] px-2.5 py-1.5 text-xs text-white outline-none"
              />
            </div>
          )}

          <div className="mt-3 flex flex-wrap gap-2">
            {!timer ? (
              <button
                type="button"
                onClick={() => handleStartTimerFor(activeBook)}
                disabled={!activeBook}
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#eab56b] px-3 py-2 text-xs font-semibold text-[#0b1019] transition hover:bg-[#f2c583] disabled:opacity-45"
              >
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
                Iniciar
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={handlePauseOrResume}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-white/15 bg-[#0b1019] px-3 py-2 text-xs font-semibold text-white transition hover:border-white/30"
                >
                  {timer.running ? (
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
                  onClick={handleFinishTimer}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-2 text-xs font-semibold text-[#04130d] transition hover:bg-emerald-400"
                >
                  <Square className="h-3.5 w-3.5" aria-hidden="true" />
                  Finalizar
                </button>
              </>
            )}
          </div>
        </section>

        {/* Manual Reading Session */}
        <section className="rounded-2xl border border-white/[0.08] bg-[#111824] p-5" data-section="books-manual-session">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
            <BookOpen className="h-4 w-4 text-[#43c9bf]" aria-hidden="true" />
            Registrar sessão manual
          </h2>
          <form onSubmit={handleAddManualSession} className="mt-3 space-y-2.5">
            <select
              aria-label="Livro da sessão"
              value={manualBookId || store.books[0]?.id || ''}
              onChange={(e) => setManualBookId(e.target.value)}
              className="w-full rounded-lg border border-white/12 bg-[#0b1019] px-3 py-2 text-xs text-white outline-none"
            >
              {store.books.length === 0 ? (
                <option value="">Adicione um livro primeiro</option>
              ) : (
                store.books.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.title}
                  </option>
                ))
              )}
            </select>
            <div className="grid grid-cols-1 gap-2 min-[400px]:grid-cols-3">
              <label className="space-y-1">
                <span className="block text-[10px] text-[#8d9fb6]">Minutos</span>
                <input
                  type="number"
                  min={1}
                  required
                  value={manualMinutes}
                  onChange={(e) => setManualMinutes(e.target.value)}
                  className="w-full rounded-lg border border-white/12 bg-[#0b1019] px-2.5 py-1.5 text-xs text-white tabular-nums outline-none"
                />
              </label>
              <label className="space-y-1">
                <span className="block text-[10px] text-[#8d9fb6]">Páginas</span>
                <input
                  type="number"
                  min={0}
                  value={manualPages}
                  onChange={(e) => setManualPages(e.target.value)}
                  placeholder="0"
                  className="w-full rounded-lg border border-white/12 bg-[#0b1019] px-2.5 py-1.5 text-xs text-white tabular-nums outline-none"
                />
              </label>
              <label className="space-y-1">
                <span className="block text-[10px] text-[#8d9fb6]">Data</span>
                <input
                  type="date"
                  value={manualDate}
                  onChange={(e) => setManualDate(e.target.value)}
                  className="w-full rounded-lg border border-white/12 bg-[#0b1019] px-2 py-1.5 text-xs text-white outline-none"
                />
              </label>
            </div>
            <input
              type="text"
              placeholder="Nota opcional (ex.: capítulo 4)"
              value={manualNote}
              onChange={(e) => setManualNote(e.target.value)}
              className="w-full rounded-lg border border-white/12 bg-[#0b1019] px-3 py-1.5 text-xs text-white outline-none"
            />
            <button
              type="submit"
              disabled={!store.books.length}
              className="w-full rounded-lg border border-[#43c9bf]/40 bg-[#43c9bf]/15 px-3 py-2 text-xs font-semibold text-[#43c9bf] transition hover:bg-[#43c9bf]/25 disabled:opacity-45"
            >
              Salvar sessão
            </button>
          </form>
        </section>

        {/* Local Importers */}
        <section className="rounded-2xl border border-white/[0.08] bg-[#111824] p-5" data-section="books-importers">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
            <FileUp className="h-4 w-4 text-sky-300" aria-hidden="true" />
            Importar localmente
          </h2>
          <div className="mt-3 space-y-2">
            <input
              ref={csvInputRef}
              type="file"
              accept=".csv,text/csv"
              className="sr-only"
              onChange={handleCsvFile}
            />
            <button
              type="button"
              onClick={() => csvInputRef.current?.click()}
              className="flex w-full items-center justify-between rounded-lg border border-white/12 bg-[#0b1019] px-3 py-2 text-left text-xs text-white transition hover:border-sky-400/50"
            >
              <span className="font-semibold">CSV (Skoob / Calibre / Goodreads)</span>
              <span className="text-[11px] text-[#8d9fb6]">.csv</span>
            </button>

            <input
              ref={skoobJsonInputRef}
              type="file"
              accept=".json,application/json"
              className="sr-only"
              onChange={handleSkoobJsonFile}
            />
            <button
              type="button"
              onClick={() => skoobJsonInputRef.current?.click()}
              className="flex w-full items-center justify-between rounded-lg border border-white/12 bg-[#0b1019] px-3 py-2 text-left text-xs text-white transition hover:border-violet-400/50"
            >
              <span className="font-semibold">JSON do Skoob</span>
              <span className="text-[11px] text-[#8d9fb6]">.json</span>
            </button>

            <input
              ref={kindleInputRef}
              type="file"
              accept=".txt,text/plain"
              className="sr-only"
              onChange={handleKindleFile}
            />
            <button
              type="button"
              onClick={() => kindleInputRef.current?.click()}
              className="flex w-full items-center justify-between rounded-lg border border-white/12 bg-[#0b1019] px-3 py-2 text-left text-xs text-white transition hover:border-amber-400/50"
            >
              <span className="font-semibold">My Clippings.txt (Kindle)</span>
              <span className="text-[11px] text-[#8d9fb6]">.txt</span>
            </button>

            {missingMetaCount > 0 && (
              <button
                type="button"
                disabled={Boolean(enrichProgress)}
                onClick={() => runBatchEnrichment(store.books)}
                className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-sky-400/35 bg-sky-500/10 px-3 py-2 text-xs font-semibold text-sky-200 transition hover:bg-sky-500/20 disabled:opacity-60"
              >
                {enrichProgress ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    Enriquecendo {enrichProgress.done}/{enrichProgress.total}...
                  </>
                ) : (
                  <>
                    <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                    Enriquecer {missingMetaCount} livro(s) via API
                  </>
                )}
              </button>
            )}

            {importStatus && (
              <p className="rounded-lg border border-emerald-400/25 bg-emerald-500/10 px-3 py-2 text-[11px] text-emerald-200">
                {importStatus}
              </p>
            )}
          </div>
        </section>
      </div>

      {/* Books Library (Grade / Lista parity) */}
      <section className="rounded-2xl border border-white/[0.08] bg-[#111824] p-4 sm:p-5" data-section="books-library">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold text-white">Biblioteca ({filteredBooks.length})</h2>
            <div className="flex flex-wrap gap-1">
              {(['ALL', ...ALL_STATUSES] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`rounded-md border px-2 py-1 text-[11px] font-medium transition ${
                    statusFilter === st
                      ? 'border-[#eab56b] bg-[#eab56b]/15 text-[#eab56b]'
                      : 'border-white/10 bg-[#0b1019] text-[#8d9fb6] hover:text-white'
                  }`}
                >
                  {st === 'ALL' ? 'Todos' : BOOK_STATUS_LABELS[st]}
                </button>
              ))}
            </div>
          </div>

          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
            <div className="relative min-w-0 flex-1 sm:w-52 sm:flex-none">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#8d9fb6]" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar livro, autor ou ISBN..."
                className="w-full rounded-lg border border-white/12 bg-[#0b1019] py-2 pl-8 pr-2.5 text-xs text-white outline-none placeholder:text-[#6f8096] focus:border-white/30 sm:py-1.5"
              />
            </div>

            {/* Grade / Lista Toggle */}
            <div
              role="group"
              aria-label="Modo de visualização"
              className="flex rounded-lg border border-white/12 bg-[#0b1019] p-0.5"
            >
              <button
                type="button"
                aria-pressed={viewMode === 'grid'}
                onClick={() => handleChangeViewMode('grid')}
                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition ${
                  viewMode === 'grid'
                    ? 'bg-[#eab56b] text-[#0b1019]'
                    : 'text-[#8d9fb6] hover:text-white'
                }`}
              >
                <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />
                Grade
              </button>
              <button
                type="button"
                aria-pressed={viewMode === 'list'}
                onClick={() => handleChangeViewMode('list')}
                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition ${
                  viewMode === 'list'
                    ? 'bg-[#eab56b] text-[#0b1019]'
                    : 'text-[#8d9fb6] hover:text-white'
                }`}
              >
                <List className="h-3.5 w-3.5" aria-hidden="true" />
                Lista
              </button>
            </div>

            <button
              type="button"
              onClick={() => setShowAddBook((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#eab56b] px-3 py-1.5 text-xs font-semibold text-[#0b1019] transition hover:bg-[#f2c583]"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Adicionar livro
            </button>
          </div>
        </div>

        {showAddBook && (
          <form onSubmit={handleAddBook} className="mt-4 grid grid-cols-1 gap-2 rounded-xl border border-white/10 bg-[#0b1019] p-3 sm:grid-cols-6">
            <input
              type="text"
              required
              placeholder="Título do livro"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              className="rounded-lg border border-white/12 bg-[#111824] px-2.5 py-1.5 text-xs text-white outline-none sm:col-span-2"
            />
            <input
              type="text"
              placeholder="Autor"
              value={newAuthor}
              onChange={(e) => setNewAuthor(e.target.value)}
              className="rounded-lg border border-white/12 bg-[#111824] px-2.5 py-1.5 text-xs text-white outline-none"
            />
            <input
              type="text"
              placeholder="ISBN (opcional)"
              value={newIsbn}
              onChange={(e) => setNewIsbn(e.target.value)}
              className="rounded-lg border border-white/12 bg-[#111824] px-2.5 py-1.5 text-xs font-mono text-white outline-none"
            />
            <input
              type="number"
              min={1}
              placeholder="Páginas"
              value={newPages}
              onChange={(e) => setNewPages(e.target.value)}
              className="rounded-lg border border-white/12 bg-[#111824] px-2.5 py-1.5 text-xs text-white tabular-nums outline-none"
            />
            <div className="flex gap-1.5">
              <select
                value={newStatus}
                onChange={(e) => setNewStatus(e.target.value as BookStatus)}
                className="flex-1 rounded-lg border border-white/12 bg-[#111824] px-2 py-1.5 text-xs text-white outline-none"
              >
                {ALL_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {BOOK_STATUS_LABELS[st]}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                disabled={addingEnrich}
                className="rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-[#04130d] hover:bg-emerald-400 disabled:opacity-60"
              >
                Salvar
              </button>
            </div>
          </form>
        )}

        {filteredBooks.length === 0 ? (
          <p className="mt-4 rounded-xl border border-dashed border-white/10 bg-[#0b1019] px-4 py-8 text-center text-xs text-[#8d9fb6]">
            Nenhum resultado encontrado.
          </p>
        ) : viewMode === 'grid' ? (
          <div
            data-view-mode="grid"
            className="mt-4 grid grid-cols-2 gap-3.5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6"
          >
            {filteredBooks.map((book) => {
              const safeCover = book.coverUrl && isSafeHttpUrl(book.coverUrl) ? book.coverUrl : '';
              const progressPct =
                book.pages && book.pages > 0
                  ? Math.min(100, Math.round(((book.pagesRead || 0) / book.pages) * 100))
                  : book.status === 'COMPLETED'
                    ? 100
                    : 0;
              return (
                <article
                  key={book.id}
                  data-book-card={book.id}
                  className="group flex flex-col overflow-hidden rounded-xl border border-white/[0.08] bg-[#0b1019] transition hover:border-[#eab56b]/55"
                >
                  <div className="relative aspect-[2/3] w-full overflow-hidden bg-[#090d14]">
                    <button
                      type="button"
                      onClick={() => setSelectedBookId(book.id)}
                      aria-label={`Abrir dossiê de ${book.title}`}
                      className="h-full w-full text-left"
                    >
                      <MediaImage
                        src={safeCover}
                        alt={book.title}
                        title={book.title}
                        kind="manga"
                        className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.03]"
                      />
                    </button>

                    {/* Status Badge */}
                    <span
                      className={`pointer-events-none absolute left-2 top-2 rounded-md border px-1.5 py-0.5 text-[10px] font-semibold backdrop-blur ${BOOK_STATUS_BADGE_CLASSES[book.status]}`}
                    >
                      {BOOK_STATUS_LABELS[book.status]}
                    </span>

                    {/* Rating Badge */}
                    {book.rating && book.rating > 0 && (
                      <span className="pointer-events-none absolute right-2 top-2 inline-flex items-center gap-0.5 rounded-md border border-[#eab56b]/45 bg-[#0b1019]/85 px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-[#eab56b] backdrop-blur">
                        <Star className="h-2.5 w-2.5 fill-current" aria-hidden="true" />
                        {book.rating.toFixed(1)}
                      </span>
                    )}

                    {/* Quick Dossier overlay on hover */}
                    <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-end justify-between bg-gradient-to-t from-[#090d14]/95 via-[#090d14]/55 to-transparent p-2 opacity-0 transition group-hover:opacity-100">
                      <button
                        type="button"
                        onClick={() => setSelectedBookId(book.id)}
                        className="pointer-events-auto rounded-lg bg-[#eab56b] px-2.5 py-1 text-[10px] font-bold text-[#0b1019] shadow hover:bg-[#f2c583]"
                      >
                        Dossiê
                      </button>
                      <button
                        type="button"
                        aria-label={`Remover ${book.title}`}
                        onClick={() => handleDeleteBook(book.id)}
                        className="pointer-events-auto rounded-lg border border-white/15 bg-[#0b1019]/85 p-1 text-[#cbd5e1] hover:border-rose-400/50 hover:text-rose-300"
                      >
                        <Trash2 className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  {/* Card Footer */}
                  <div className="flex flex-1 flex-col gap-1.5 p-2.5">
                    <button
                      type="button"
                      onClick={() => setSelectedBookId(book.id)}
                      className="text-left"
                    >
                      <h3 className="line-clamp-2 text-xs font-semibold leading-snug text-white group-hover:text-[#eab56b]">
                        {book.title}
                      </h3>
                      <p className="mt-0.5 truncate text-[11px] text-[#8d9fb6]">
                        {book.author}
                        {book.year ? ` · ${book.year}` : ''}
                      </p>
                    </button>

                    <div className="mt-auto space-y-1.5 pt-1">
                      {(book.pages || book.status === 'COMPLETED') && (
                        <div className="h-1 w-full overflow-hidden rounded-full bg-white/[0.08]">
                          <div
                            className={`h-full rounded-full ${
                              book.status === 'COMPLETED'
                                ? 'bg-emerald-400'
                                : book.status === 'DROPPED'
                                  ? 'bg-rose-400'
                                  : 'bg-[#43c9bf]'
                            }`}
                            style={{ width: `${progressPct}%` }}
                          />
                        </div>
                      )}
                      <select
                        aria-label={`Status de ${book.title}`}
                        value={book.status}
                        onChange={(e) => handleStatusChange(book.id, e.target.value as BookStatus)}
                        className="w-full rounded-md border border-white/10 bg-[#111824] px-1.5 py-1 text-[10px] font-medium text-[#cbd5e1] outline-none hover:border-white/25"
                      >
                        {ALL_STATUSES.map((st) => (
                          <option key={st} value={st}>
                            {BOOK_STATUS_LABELS[st]}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <div data-view-mode="list" className="mt-4 space-y-2.5">
            {filteredBooks.map((book) => {
              const bookHighlights = store.highlights.filter(
                (h) => normBookKey(h.bookTitle) === normBookKey(book.title),
              );
              const isExpanded = expandedBookId === book.id;
              const safeCover = book.coverUrl && isSafeHttpUrl(book.coverUrl) ? book.coverUrl : '';
              return (
                <div
                  key={book.id}
                  data-book-card={book.id}
                  className="rounded-xl border border-white/[0.08] bg-[#0b1019] p-3 transition hover:border-white/20"
                >
                  <div className="flex items-start gap-3">
                    <button
                      type="button"
                      onClick={() => setSelectedBookId(book.id)}
                      className="aspect-[2/3] w-12 shrink-0 overflow-hidden rounded-lg border border-white/10 bg-[#090d14]"
                      aria-label={`Abrir dossiê de ${book.title}`}
                    >
                      <MediaImage
                        src={safeCover}
                        alt={book.title}
                        title={book.title}
                        kind="manga"
                      />
                    </button>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => setSelectedBookId(book.id)}
                          className="min-w-0 text-left"
                        >
                          <h3 className="truncate text-sm font-semibold text-white hover:text-[#eab56b]">
                            {book.title}
                          </h3>
                          <p className="truncate text-xs text-[#8d9fb6]">
                            {book.author}
                            {book.year ? ` · ${book.year}` : ''}
                            {book.pages ? ` · ${book.pagesRead || 0}/${book.pages} pág.` : ''}
                            {book.rating ? ` · ★ ${book.rating.toFixed(1)}` : ''}
                          </p>
                        </button>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <select
                            aria-label={`Status de ${book.title}`}
                            value={book.status}
                            onChange={(e) => handleStatusChange(book.id, e.target.value as BookStatus)}
                            className="rounded-md border border-white/12 bg-[#111824] px-2 py-1 text-[11px] text-white outline-none"
                          >
                            {ALL_STATUSES.map((st) => (
                              <option key={st} value={st}>
                                {BOOK_STATUS_LABELS[st]}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            aria-label={`Remover ${book.title}`}
                            onClick={() => handleDeleteBook(book.id)}
                            className="rounded-md border border-white/10 p-1 text-[#8d9fb6] hover:border-rose-400/40 hover:text-rose-300"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      </div>

                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        <span
                          className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${BOOK_STATUS_BADGE_CLASSES[book.status]}`}
                        >
                          {BOOK_STATUS_LABELS[book.status]}
                        </span>
                        <span className="rounded border border-white/10 bg-white/[0.04] px-1.5 py-0.5 text-[10px] text-[#9eb0c7]">
                          {SOURCE_LABELS[book.source]}
                        </span>
                        {(book.enrichedSources || []).map((src) => (
                          <span
                            key={src}
                            className="rounded border border-sky-400/25 bg-sky-500/10 px-1.5 py-0.5 text-[10px] text-sky-200"
                          >
                            {src === 'google-books' ? 'Google Books' : 'Open Library'}
                          </span>
                        ))}
                        {book.notes?.trim() && (
                          <span className="rounded border border-amber-400/25 bg-amber-500/10 px-1.5 py-0.5 text-[10px] text-amber-200">
                            Com notas
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => setSelectedBookId(book.id)}
                          className="ml-auto text-[11px] font-medium text-[#eab56b] hover:underline"
                        >
                          Abrir dossiê →
                        </button>
                      </div>
                    </div>
                  </div>
                  {bookHighlights.length > 0 && (
                    <div className="mt-2">
                      <button
                        type="button"
                        onClick={() => setExpandedBookId(isExpanded ? null : book.id)}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-sky-300 hover:text-sky-200"
                      >
                        <Highlighter className="h-3 w-3" aria-hidden="true" />
                        {bookHighlights.length} destaque{bookHighlights.length > 1 ? 's' : ''} Kindle
                      </button>
                      {isExpanded && (
                        <div className="mt-2 space-y-1.5 border-t border-white/[0.06] pt-2">
                          {bookHighlights.slice(0, 8).map((hl) => (
                            <blockquote
                              key={hl.id}
                              className="rounded-lg border-l-2 border-[#eab56b]/60 bg-[#111824] px-2.5 py-1.5 text-[11px] text-[#d7e0ec]"
                            >
                              <p>{hl.text}</p>
                              <span className="mt-0.5 block text-[10px] text-[#7c8da5]">
                                {[hl.page ? `pág. ${hl.page}` : '', hl.location ? `pos. ${hl.location}` : '']
                                  .filter(Boolean)
                                  .join(' · ')}
                              </span>
                            </blockquote>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Session History */}
      <section className="rounded-2xl border border-white/[0.08] bg-[#111824] p-5" data-section="books-history">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
          <CheckCircle2 className="h-4 w-4 text-emerald-300" aria-hidden="true" />
          Histórico de sessões ({store.sessions.length})
        </h2>
        {store.sessions.length === 0 ? (
          <p className="mt-3 text-xs text-[#8d9fb6]">
            Nenhuma sessão registrada ainda. Inicie o timer ou registre uma sessão manual.
          </p>
        ) : (
          <div className="mt-3 space-y-2">
            {store.sessions.slice(0, 25).map((s) => (
              <div
                key={s.id}
                className="flex items-center justify-between gap-3 rounded-lg border border-white/[0.06] bg-[#0b1019] px-3 py-2 text-xs"
              >
                <div className="min-w-0">
                  <span className="font-semibold text-white">{s.bookTitle}</span>
                  <span className="ml-2 text-[#8d9fb6]">
                    {s.date} · {s.minutes} min
                    {s.pagesRead > 0 ? ` · ${s.pagesRead} pág.` : ''}
                    {s.origin === 'timer' ? ' · timer' : ' · manual'}
                  </span>
                  {s.note && <p className="truncate text-[11px] text-[#7c8da5]">{s.note}</p>}
                </div>
                <button
                  type="button"
                  aria-label="Remover sessão"
                  onClick={() => handleDeleteSession(s.id)}
                  className="shrink-0 text-[#8d9fb6] hover:text-rose-300"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
