import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  BookMarked,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Columns3,
  ExternalLink,
  LayoutGrid,
  List,
  Loader2,
  Minus,
  Plus,
  Rows3,
  Search,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AtlasReview,
  AtlasUserRole,
  ComicEntry,
  ComicPublicationStatus,
  ComicStatus,
  ProgressModel,
} from '@/src/types/atlas';
import {
  COMICS_API_PROVIDERS,
  stripComicHtml,
  type ComicSearchResult,
} from '@/src/lib/comicsApi';
import {
  checkComicsApiStatusCloud,
  fetchComicDetailCloud,
  searchComicsCatalogCloud,
} from '@/src/lib/cloud';
import { isSafeHttpUrl } from '@/src/lib/mediaHelpers';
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

type LayoutMode = 'large' | 'medium' | 'compact' | 'list';
type SortMode = 'updated' | 'title' | 'year_desc' | 'rating_desc' | 'progress_desc';

interface ComicsWorkspaceProps {
  comics: ComicEntry[];
  readOnly?: boolean;
  currentUserId?: string;
  currentUserRole?: AtlasUserRole;
  preloadedReviews?: AtlasReview[];
  onSaveComics?: (next: ComicEntry[]) => Promise<void> | void;
  onNotify?: (text: string, tone?: 'info' | 'error' | 'success') => void;
}

function getComicProgressPercent(comic: ComicEntry): number | null {
  if (!comic.totalIssues || comic.totalIssues <= 0) return null;
  return Math.max(0, Math.min(100, Math.round((comic.issuesRead / comic.totalIssues) * 100)));
}

function formatComicProgressCaption(comic: ComicEntry): string {
  if (comic.totalIssues && comic.totalIssues > 0) {
    const pct = getComicProgressPercent(comic) ?? 0;
    return `${comic.issuesRead} / ${comic.totalIssues} ed. (${pct}%)`;
  }
  return `${comic.issuesRead} ed. lidas`;
}

function buildComicProgressModel(comic: ComicEntry): ProgressModel {
  const total = comic.totalIssues && comic.totalIssues > 0 ? comic.totalIssues : null;
  const amount = Number.isFinite(comic.issuesRead) ? Math.max(0, comic.issuesRead) : 0;
  const percent = getComicProgressPercent(comic);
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

export const ComicsWorkspace: React.FC<ComicsWorkspaceProps> = ({
  comics,
  readOnly = false,
  currentUserId,
  currentUserRole,
  preloadedReviews,
  onSaveComics,
  onNotify,
}) => {
  const [apiStatus, setApiStatus] = useState<{
    configured: boolean;
    provider: 'comicvine' | 'metron' | null;
    runtime?: 'supabase' | 'dev-preview' | null;
  }>({ configured: false, provider: null, runtime: null });
  const [statusFilter, setStatusFilter] = useState<ComicStatus | 'ALL'>('ALL');
  const [pubStatusFilter, setPubStatusFilter] = useState<ComicPublicationStatus | 'ALL'>('ALL');
  const [publisherFilter, setPublisherFilter] = useState('ALL');
  const [sortMode, setSortMode] = useState<SortMode>('updated');
  const [query, setQuery] = useState('');
  const [layout, setLayout] = useState<LayoutMode>('medium');
  const [selectedComicId, setSelectedComicId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);

  // Comic Vine search modal state (Cobra Critic style)
  const [cvQuery, setCvQuery] = useState('');
  const [cvSearching, setCvSearching] = useState(false);
  const [cvLoadingDetail, setCvLoadingDetail] = useState(false);
  const [cvError, setCvError] = useState<string | null>(null);
  const [cvResults, setCvResults] = useState<ComicSearchResult[]>([]);
  const [cvSearched, setCvSearched] = useState(false);
  const [selectedExternal, setSelectedExternal] = useState<{
    externalId: string;
    source: 'comicvine' | 'metron';
    title: string;
    siteUrl?: string | null;
  } | null>(null);
  const [manualOpen, setManualOpen] = useState(false);

  // Add/Import form fields
  const [title, setTitle] = useState('');
  const [publisher, setPublisher] = useState('');
  const [releaseDate, setReleaseDate] = useState('');
  const [year, setYear] = useState('');
  const [writersInput, setWritersInput] = useState('');
  const [artistsInput, setArtistsInput] = useState('');
  const [totalIssues, setTotalIssues] = useState('');
  const [issuesRead, setIssuesRead] = useState('0');
  const [status, setStatus] = useState<ComicStatus>('PLANNING');
  const [pubStatus, setPubStatus] = useState<ComicPublicationStatus>('UNKNOWN');
  const [coverUrl, setCoverUrl] = useState('');
  const [description, setDescription] = useState('');
  const [rating, setRating] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  // Dossier notes state
  const [dossierNotes, setDossierNotes] = useState('');
  const [dossierRatingInput, setDossierRatingInput] = useState('');
  const [dossierSavedFlash, setDossierSavedFlash] = useState(false);

  useEffect(() => {
    if (readOnly) return;
    checkComicsApiStatusCloud()
      .then(setApiStatus)
      .catch(() => setApiStatus({ configured: false, provider: null, runtime: null }));
  }, [readOnly]);

  const selectedComic = useMemo(
    () => (selectedComicId ? comics.find((c) => c.id === selectedComicId) || null : null),
    [comics, selectedComicId],
  );

  useEffect(() => {
    if (selectedComic) {
      setDossierNotes(selectedComic.notes || '');
      setDossierRatingInput(selectedComic.rating !== null ? String(selectedComic.rating) : '');
      setConfirmDeleteId(null);
      setDossierSavedFlash(false);
    }
  }, [selectedComic?.id]);

  const stats = useMemo(() => {
    const total = comics.length;
    const reading = comics.filter((c) => c.status === 'CURRENT').length;
    const completed = comics.filter((c) => c.status === 'COMPLETED').length;
    const planning = comics.filter((c) => c.status === 'PLANNING').length;
    const issuesSum = comics.reduce((acc, c) => acc + (Number(c.issuesRead) || 0), 0);
    const rated = comics.filter((c) => c.rating !== null && Number.isFinite(c.rating));
    const avgRating = rated.length
      ? Math.round(rated.reduce((acc, c) => acc + Number(c.rating), 0) / rated.length)
      : null;
    return { total, reading, completed, planning, issuesSum, avgRating };
  }, [comics]);

  const publishers = useMemo(
    () =>
      [...new Set(comics.map((c) => c.publisher).filter(Boolean))].sort((a, b) =>
        a.localeCompare(b),
      ),
    [comics],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = comics.filter((c) => {
      if (statusFilter !== 'ALL' && c.status !== statusFilter) return false;
      const cPub = c.publicationStatus || 'UNKNOWN';
      if (pubStatusFilter !== 'ALL' && cPub !== pubStatusFilter) return false;
      if (publisherFilter !== 'ALL' && c.publisher !== publisherFilter) return false;
      if (!q) return true;
      return (
        c.title.toLowerCase().includes(q) ||
        c.publisher.toLowerCase().includes(q) ||
        c.writers.some((w) => w.toLowerCase().includes(q)) ||
        c.artists.some((a) => a.toLowerCase().includes(q))
      );
    });
    return [...list].sort((a, b) => {
      if (sortMode === 'title') return a.title.localeCompare(b.title);
      if (sortMode === 'year_desc') return (b.year || 0) - (a.year || 0);
      if (sortMode === 'rating_desc') return (b.rating ?? -1) - (a.rating ?? -1);
      if (sortMode === 'progress_desc') {
        return (getComicProgressPercent(b) ?? -1) - (getComicProgressPercent(a) ?? -1);
      }
      return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''));
    });
  }, [comics, statusFilter, pubStatusFilter, publisherFilter, query, sortMode]);

  const existingExternalIds = useMemo(
    () => new Set(comics.map((c) => (c.externalId ? `${c.source}:${c.externalId}` : ''))),
    [comics],
  );

  const updateComic = async (id: string, patch: Partial<ComicEntry>) => {
    if (readOnly || !onSaveComics) return;
    await onSaveComics(
      comics.map((c) =>
        c.id === id ? { ...c, ...patch, updatedAt: new Date().toISOString() } : c,
      ),
    );
  };

  const handleAdjustIssues = async (entry: ComicEntry, delta: number) => {
    if (readOnly || !onSaveComics) return;
    const rawNext = Math.max(0, entry.issuesRead + delta);
    const nextRead = entry.totalIssues ? Math.min(entry.totalIssues, rawNext) : rawNext;
    const nextStatus: ComicStatus =
      entry.totalIssues && nextRead >= entry.totalIssues
        ? 'COMPLETED'
        : nextRead > 0 && entry.status === 'PLANNING'
          ? 'CURRENT'
          : entry.status;
    await updateComic(entry.id, { issuesRead: nextRead, status: nextStatus });
  };

  const handleDelete = async (id: string) => {
    if (readOnly || !onSaveComics) return;
    await onSaveComics(comics.filter((c) => c.id !== id));
    if (selectedComicId === id) setSelectedComicId(null);
    setConfirmDeleteId(null);
    onNotify?.('HQ removida da estante.', 'info');
  };

  const resetModalForm = () => {
    setCvQuery('');
    setCvResults([]);
    setCvError(null);
    setCvSearched(false);
    setSelectedExternal(null);
    setManualOpen(false);
    setTitle('');
    setPublisher('');
    setReleaseDate('');
    setYear('');
    setWritersInput('');
    setArtistsInput('');
    setTotalIssues('');
    setIssuesRead('0');
    setStatus('PLANNING');
    setPubStatus('UNKNOWN');
    setCoverUrl('');
    setDescription('');
    setRating('');
    setNotes('');
  };

  const openAddModal = () => {
    resetModalForm();
    setAddOpen(true);
  };

  const handleSearchComicVine = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const q = cvQuery.trim();
    if (q.length < 2) {
      setCvError('Digite pelo menos 2 caracteres para buscar no Comic Vine.');
      return;
    }
    setCvSearching(true);
    setCvError(null);
    setCvSearched(true);
    setSelectedExternal(null);
    try {
      const res = await searchComicsCatalogCloud(q);
      if (res.configured) {
        setApiStatus({
          configured: true,
          provider: 'comicvine',
          runtime: res.runtime,
        });
      }
      if (!res.configured || res.error) {
        setCvError(
          res.error ||
            'Configure a variável COMICVINE_API_KEY nos segredos da Edge Function atlas-sync no Supabase e republique a função.',
        );
      }
      setCvResults(res.results || []);
    } catch (err) {
      setCvError(err instanceof Error ? err.message : 'Falha ao buscar no Comic Vine.');
      setCvResults([]);
    } finally {
      setCvSearching(false);
    }
  };

  const handleSelectResult = async (result: ComicSearchResult) => {
    setCvLoadingDetail(true);
    setCvError(null);
    setTitle(result.title);
    setPublisher(result.publisher || 'Independente');
    setYear(result.year ? String(result.year) : '');
    setReleaseDate(result.year ? String(result.year) : '');
    setTotalIssues(result.totalIssues ? String(result.totalIssues) : '');
    setCoverUrl(result.coverUrl || '');
    setDescription(stripComicHtml(result.description) || '');
    setWritersInput('');
    setArtistsInput('');
    setPubStatus('UNKNOWN');
    setSelectedExternal({
      externalId: result.externalId,
      source: result.source,
      title: result.title,
      siteUrl: result.siteUrl ?? null,
    });
    setManualOpen(true);

    try {
      const { detail } = await fetchComicDetailCloud(result.externalId);
      if (detail) {
        setTitle(detail.title || result.title);
        setPublisher(detail.publisher || result.publisher || 'Independente');
        if (detail.year) setYear(String(detail.year));
        if (detail.releaseDate) setReleaseDate(detail.releaseDate);
        if (detail.totalIssues) setTotalIssues(String(detail.totalIssues));
        if (detail.coverUrl) setCoverUrl(detail.coverUrl);
        if (detail.description) setDescription(stripComicHtml(detail.description) || '');
        if (detail.writers?.length) setWritersInput(detail.writers.join(', '));
        if (detail.artists?.length) setArtistsInput(detail.artists.join(', '));
        if (detail.siteUrl) {
          setSelectedExternal((prev) => (prev ? { ...prev, siteUrl: detail.siteUrl } : prev));
        }
      }
    } catch {
      // already populated from search result
    } finally {
      setCvLoadingDetail(false);
    }
  };

  const handleQuickImportResult = async (result: ComicSearchResult) => {
    if (readOnly || !onSaveComics) return;
    const dupKey = `${result.source}:${result.externalId}`;
    if (existingExternalIds.has(dupKey)) {
      onNotify?.(`"${result.title}" já está na sua estante.`, 'info');
      return;
    }
    setCvLoadingDetail(true);
    try {
      const { detail } = await fetchComicDetailCloud(result.externalId);
      const src = detail || result;
      const entry: ComicEntry = {
        id: `${src.source}:${src.externalId}`,
        title: src.title,
        publisher: src.publisher || 'Independente',
        year: src.year ?? null,
        releaseDate: detail?.releaseDate ?? null,
        issuesRead: 0,
        totalIssues: src.totalIssues ?? null,
        status: 'PLANNING',
        publicationStatus: 'UNKNOWN',
        rating: null,
        coverUrl: src.coverUrl && isSafeHttpUrl(src.coverUrl) ? src.coverUrl : null,
        writers: detail?.writers || [],
        artists: detail?.artists || [],
        genres: [],
        description: stripComicHtml(src.description),
        externalId: src.externalId,
        source: src.source,
        siteUrl: (detail?.siteUrl || result.siteUrl) ?? null,
        notes: null,
        updatedAt: new Date().toISOString(),
      };
      await onSaveComics([entry, ...comics]);
      onNotify?.(`"${entry.title}" importada do Comic Vine!`, 'success');
    } catch (err) {
      onNotify?.(
        err instanceof Error ? err.message : 'Não foi possível importar esta HQ.',
        'error',
      );
    } finally {
      setCvLoadingDetail(false);
    }
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnly || !title.trim() || !onSaveComics || saving) return;
    setSaving(true);
    try {
      const safeCover = coverUrl.trim() && isSafeHttpUrl(coverUrl.trim()) ? coverUrl.trim() : null;
      const parsedYear = Number(year);
      const yearFromRelease = (releaseDate.match(/(19|20)\d{2}/) || [])[0];
      const finalYear =
        year.trim() && Number.isInteger(parsedYear)
          ? parsedYear
          : yearFromRelease
            ? Number(yearFromRelease)
            : null;
      const parsedTotal = Number(totalIssues);
      const parsedRead = Math.max(0, Number(issuesRead) || 0);
      const parsedRating = Number(rating);
      const writers = writersInput
        .split(',')
        .map((w) => w.trim())
        .filter(Boolean);
      const artists = artistsInput
        .split(',')
        .map((a) => a.trim())
        .filter(Boolean);

      const entryId = selectedExternal
        ? `${selectedExternal.source}:${selectedExternal.externalId}`
        : `manual:${Date.now()}`;
      const entry: ComicEntry = {
        id: entryId,
        title: title.trim(),
        publisher: publisher.trim() || 'Independente',
        year: finalYear,
        releaseDate: releaseDate.trim() || null,
        issuesRead: parsedRead,
        totalIssues: totalIssues.trim() && parsedTotal > 0 ? Math.round(parsedTotal) : null,
        status,
        publicationStatus: pubStatus,
        rating:
          rating.trim() && Number.isFinite(parsedRating)
            ? Math.max(0, Math.min(100, Math.round(parsedRating)))
            : null,
        coverUrl: safeCover,
        writers,
        artists,
        genres: [],
        description: stripComicHtml(description),
        externalId: selectedExternal?.externalId ?? null,
        source: selectedExternal?.source ?? 'manual',
        siteUrl:
          selectedExternal?.siteUrl && isSafeHttpUrl(selectedExternal.siteUrl)
            ? selectedExternal.siteUrl
            : null,
        notes: notes.trim() || null,
        updatedAt: new Date().toISOString(),
      };

      const next = [entry, ...comics.filter((c) => c.id !== entry.id)];
      await onSaveComics(next);
      setAddOpen(false);
      resetModalForm();
      onNotify?.('HQ salva na estante!', 'success');
    } finally {
      setSaving(false);
    }
  };

  // ==================== COMIC DOSSIER VIEW ====================
  if (selectedComic) {
    const safeCover =
      selectedComic.coverUrl && isSafeHttpUrl(selectedComic.coverUrl)
        ? selectedComic.coverUrl
        : null;
    const safeSiteUrl =
      selectedComic.siteUrl && isSafeHttpUrl(selectedComic.siteUrl)
        ? selectedComic.siteUrl
        : null;
    const pubKey: ComicPublicationStatus = selectedComic.publicationStatus || 'UNKNOWN';
    const progressModel = buildComicProgressModel(selectedComic);

    return (
      <div className="space-y-6">
        <button
          type="button"
          onClick={() => setSelectedComicId(null)}
          className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-[#111824] px-3.5 py-2 text-xs font-semibold text-slate-200 transition hover:bg-white/10"
        >
          <ArrowLeft className="h-4 w-4" />
          Voltar para Quadrinhos
        </button>

        {/* Hero Section matching MediaDossier */}
        <section className="relative overflow-hidden rounded-2xl border border-white/[0.08] bg-[#111824]">
          {safeCover && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 bg-cover bg-center opacity-20 blur-2xl"
              style={{ backgroundImage: `url(${safeCover})` }}
            />
          )}
          <div className="relative grid gap-6 p-6 md:grid-cols-[220px_1fr] md:p-8">
            <div className="mx-auto w-48 md:mx-0 md:w-full">
              <div className="aspect-[2/3] w-full overflow-hidden rounded-2xl border border-white/12 bg-[#0a0d12] shadow-2xl">
                {safeCover ? (
                  <img
                    src={safeCover}
                    alt={selectedComic.title}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex h-full w-full flex-col items-center justify-center gap-2 p-4 text-center">
                    <BookMarked className="h-10 w-10 text-slate-600" />
                    <span className="text-xs text-slate-400">{selectedComic.publisher}</span>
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
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-bold ${STATUS_BADGE_CLASSES[selectedComic.status]}`}
                >
                  {STATUS_LABELS[selectedComic.status]}
                </span>
                <span
                  className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold ${PUB_STATUS_CLASSES[pubKey]}`}
                >
                  {PUB_STATUS_LABELS[pubKey]}
                </span>
                {selectedComic.source === 'comicvine' && (
                  <span className="rounded-lg border border-white/12 bg-white/5 px-2.5 py-1 text-[11px] text-slate-300">
                    Comic Vine
                  </span>
                )}
              </div>

              <div>
                <h1 className="font-display text-3xl font-bold text-white md:text-4xl">
                  {selectedComic.title}
                </h1>
                <p className="mt-1.5 text-sm text-slate-300">
                  {[
                    selectedComic.publisher,
                    selectedComic.releaseDate || selectedComic.year || null,
                    selectedComic.totalIssues ? `${selectedComic.totalIssues} edições` : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              </div>

              {(selectedComic.writers.length > 0 || selectedComic.artists.length > 0) && (
                <div className="grid gap-3 text-xs sm:grid-cols-2">
                  {selectedComic.writers.length > 0 && (
                    <div className="rounded-xl border border-white/10 bg-[#0b1018]/80 px-3.5 py-2.5">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                        Roteirista(s)
                      </div>
                      <div className="mt-1 font-medium text-white">
                        {selectedComic.writers.join(', ')}
                      </div>
                    </div>
                  )}
                  {selectedComic.artists.length > 0 && (
                    <div className="rounded-xl border border-white/10 bg-[#0b1018]/80 px-3.5 py-2.5">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                        Artista(s)
                      </div>
                      <div className="mt-1 font-medium text-white">
                        {selectedComic.artists.join(', ')}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {selectedComic.description && (
                <p className="max-w-3xl whitespace-pre-line text-sm leading-relaxed text-slate-200">
                  {selectedComic.description}
                </p>
              )}

              {/* Progress Box */}
              <div className="rounded-xl border border-white/10 bg-[#0b1018]/85 p-4">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-white">Progresso de leitura</span>
                  <span className="tabular-nums text-slate-300">
                    {formatComicProgressCaption(selectedComic)}
                  </span>
                </div>
                <ProgressBar
                  model={progressModel}
                  unit="ed."
                  entryStatus={selectedComic.status}
                  publicationStatus={pubKey === 'UNKNOWN' ? null : pubKey}
                />

                {!readOnly && (
                  <div className="mt-4 flex flex-wrap items-center gap-2.5">
                    <div className="inline-flex items-center rounded-xl border border-white/12 bg-[#121824]">
                      <button
                        type="button"
                        onClick={() => handleAdjustIssues(selectedComic, -1)}
                        className="p-2 text-slate-300 transition hover:bg-white/10 hover:text-white"
                        aria-label="Diminuir edição"
                      >
                        <Minus className="h-4 w-4" />
                      </button>
                      <input
                        type="number"
                        min={0}
                        max={selectedComic.totalIssues ?? undefined}
                        value={selectedComic.issuesRead}
                        onChange={(e) => {
                          const nextVal = Math.max(0, Math.round(Number(e.target.value) || 0));
                          const clamped = selectedComic.totalIssues
                            ? Math.min(selectedComic.totalIssues, nextVal)
                            : nextVal;
                          void updateComic(selectedComic.id, { issuesRead: clamped });
                        }}
                        className="w-16 bg-transparent text-center text-sm font-bold tabular-nums text-white outline-none"
                        aria-label="Edições lidas"
                      />
                      <button
                        type="button"
                        onClick={() => handleAdjustIssues(selectedComic, 1)}
                        className="p-2 text-slate-300 transition hover:bg-white/10 hover:text-white"
                        aria-label="Adicionar edição"
                      >
                        <Plus className="h-4 w-4" />
                      </button>
                    </div>

                    <select
                      value={selectedComic.status}
                      onChange={(e) =>
                        updateComic(selectedComic.id, {
                          status: e.target.value as ComicStatus,
                        })
                      }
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
                        updateComic(selectedComic.id, {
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

                    {selectedComic.totalIssues && selectedComic.status !== 'COMPLETED' && (
                      <button
                        type="button"
                        onClick={() =>
                          updateComic(selectedComic.id, {
                            status: 'COMPLETED',
                            issuesRead: selectedComic.totalIssues!,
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

              <div className="mt-auto flex flex-wrap items-center gap-2 pt-2">
                {safeSiteUrl && (
                  <a
                    href={safeSiteUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#eab56b] px-4 py-2 text-xs font-bold text-[#140e06] transition hover:brightness-105"
                  >
                    Ver no Comic Vine
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                )}

                {!readOnly && (
                  confirmDeleteId === selectedComic.id ? (
                    <div className="inline-flex items-center gap-2 rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 py-1.5 text-xs text-rose-200">
                      <span>Remover esta HQ?</span>
                      <button
                        type="button"
                        onClick={() => handleDelete(selectedComic.id)}
                        className="rounded bg-rose-500 px-2 py-0.5 font-bold text-white hover:bg-rose-400"
                      >
                        Confirmar
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="text-slate-300 hover:text-white"
                      >
                        Cancelar
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(selectedComic.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-white/12 bg-white/5 px-3.5 py-2 text-xs font-medium text-slate-300 transition hover:border-rose-500/40 hover:bg-rose-500/15 hover:text-rose-200"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Remover da estante
                    </button>
                  )
                )}
              </div>
            </div>
          </div>
        </section>

        {/* Personal Notes & Rating */}
        {!readOnly && (
          <section className="rounded-2xl border border-white/[0.07] bg-[#111824] p-6">
            <h2 className="font-display text-lg font-semibold text-white">
              Nota pessoal e anotações
            </h2>
            <div className="mt-4 grid gap-4 md:grid-cols-[160px_1fr]">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-400">
                  Nota pessoal (0–100)
                </label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={dossierRatingInput}
                  onChange={(e) => setDossierRatingInput(e.target.value)}
                  placeholder="Ex: 90"
                  className="w-full rounded-xl border border-white/12 bg-[#0a0d12] px-3.5 py-2.5 text-sm font-bold text-white outline-none focus:border-amber-400/50"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-400">
                  Observações pessoais
                </label>
                <textarea
                  rows={2}
                  value={dossierNotes}
                  onChange={(e) => setDossierNotes(e.target.value)}
                  placeholder="Edição brasileira, ordem de leitura, destaques..."
                  className="w-full rounded-xl border border-white/12 bg-[#0a0d12] px-3.5 py-2 text-sm text-white outline-none focus:border-amber-400/50"
                />
              </div>
            </div>
            <div className="mt-3 flex items-center justify-end gap-3">
              {dossierSavedFlash && (
                <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-300">
                  <Check className="h-3.5 w-3.5" /> Salvo!
                </span>
              )}
              <button
                type="button"
                onClick={async () => {
                  const trimmed = dossierRatingInput.trim();
                  const parsed = trimmed ? Number(trimmed) : null;
                  await updateComic(selectedComic.id, {
                    rating:
                      parsed !== null && Number.isFinite(parsed)
                        ? Math.max(0, Math.min(100, Math.round(parsed)))
                        : null,
                    notes: dossierNotes.trim() || null,
                  });
                  setDossierSavedFlash(true);
                  window.setTimeout(() => setDossierSavedFlash(false), 2000);
                }}
                className="rounded-xl bg-[#eab56b] px-4 py-2 text-xs font-bold text-[#140e06] transition hover:brightness-105"
              >
                Salvar alterações
              </button>
            </div>
          </section>
        )}

        {/* Community Reviews Panel */}
        <CommunityReviewsPanel
          mediaKey={`comic:${selectedComic.id}`}
          category="comic"
          mediaTitle={selectedComic.title}
          mediaCoverUrl={safeCover}
          mediaYear={selectedComic.year}
          mediaPreview={{
            coverUrl: safeCover,
            year: selectedComic.year,
            creator: selectedComic.writers.length
              ? selectedComic.writers.join(', ')
              : selectedComic.publisher,
            subtitle: [
              selectedComic.publisher,
              selectedComic.totalIssues ? `${selectedComic.totalIssues} ed.` : null,
            ]
              .filter(Boolean)
              .join(' · '),
            synopsis: selectedComic.description,
          }}
          currentUserId={currentUserId}
          currentUserRole={currentUserRole}
          readOnly={readOnly}
          preloadedReviews={preloadedReviews}
          onNotify={onNotify}
        />
      </div>
    );
  }

  // ==================== COMICS LIBRARY GRID/LIST VIEW ====================
  const showFormFields = Boolean(selectedExternal || manualOpen);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.18em] text-amber-300/90">
            <BookMarked className="h-4 w-4" />
            Coleção · Quadrinhos
          </div>
          <h2 className="mt-1 font-display text-2xl font-bold text-white md:text-3xl">
            Estante de Quadrinhos
          </h2>
          <p className="mt-1 text-sm text-[#9eb0c7]">
            Clique em qualquer HQ para abrir o dossiê completo com progresso, status de publicação, anotações e críticas.
          </p>
        </div>

        {!readOnly && (
          <button
            type="button"
            onClick={openAddModal}
            className="inline-flex items-center gap-2 rounded-xl bg-[#eab56b] px-4 py-2.5 text-sm font-bold text-[#140e06] transition hover:brightness-105"
          >
            <Plus className="h-4 w-4" />
            Adicionar HQ
          </button>
        )}
      </div>

      {/* Standardized Stats Strip */}
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {[
          { label: 'Total de HQs', value: stats.total, accent: 'text-white' },
          { label: 'Lendo', value: stats.reading, accent: 'text-[#eab56b]' },
          { label: 'Concluídas', value: stats.completed, accent: 'text-emerald-300' },
          { label: 'Planejadas', value: stats.planning, accent: 'text-sky-300' },
          { label: 'Edições lidas', value: stats.issuesSum, accent: 'text-white' },
          {
            label: 'Nota média',
            value: stats.avgRating !== null ? stats.avgRating : '—',
            accent: 'text-amber-300',
          },
        ].map((card) => (
          <div
            key={card.label}
            className="rounded-2xl border border-white/[0.07] bg-[#111824] px-4 py-3.5"
          >
            <div className="text-[11px] font-medium uppercase tracking-wider text-[#8d9fb6]">
              {card.label}
            </div>
            <div className={`mt-1 tabular-nums text-2xl font-bold ${card.accent}`}>
              {card.value}
            </div>
          </div>
        ))}
      </section>

      {!readOnly && !apiStatus.configured && (
        <div className="rounded-2xl border border-amber-400/20 bg-[#12151e] p-4">
          <div className="text-sm font-semibold text-white">
            Comic Vine ainda não conectado neste ambiente
          </div>
          <p className="mt-1 text-xs leading-relaxed text-slate-300">
            Configure <code>COMICVINE_API_KEY</code> nos segredos da Edge Function <code>atlas-sync</code> no Supabase para ativar a importação automática.
          </p>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            {COMICS_API_PROVIDERS.map((provider) => (
              <div
                key={provider.id}
                className="flex items-start justify-between gap-3 rounded-xl border border-white/10 bg-[#0b0e14] p-3"
              >
                <div>
                  <div className="text-xs font-semibold text-white">{provider.name}</div>
                  <p className="mt-0.5 text-[11px] text-slate-400">{provider.description}</p>
                </div>
                <a
                  href={provider.website}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="shrink-0 rounded-lg border border-white/10 bg-white/5 p-1.5 text-amber-300 hover:bg-white/10"
                  title={`Abrir ${provider.name}`}
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Standardized Filter & Layout Toolbar */}
      <section className="space-y-3 rounded-2xl border border-white/[0.07] bg-[#111824] p-4">
        <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#7f93ad]" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar título, editora, roteirista ou artista..."
              className="w-full rounded-lg border border-white/10 bg-[#090d14] py-2 pl-9 pr-3 text-sm text-white outline-none placeholder:text-[#6f839c] focus:border-amber-400/50"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filtrar por status de leitura"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as ComicStatus | 'ALL')}
              className="rounded-lg border border-white/10 bg-[#090d14] px-2.5 py-2 text-xs text-white"
            >
              <option value="ALL">Todos os status</option>
              {(Object.keys(STATUS_LABELS) as ComicStatus[]).map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABELS[s]}
                </option>
              ))}
            </select>
            <select
              aria-label="Filtrar por status de publicação"
              value={pubStatusFilter}
              onChange={(e) =>
                setPubStatusFilter(e.target.value as ComicPublicationStatus | 'ALL')
              }
              className="rounded-lg border border-white/10 bg-[#090d14] px-2.5 py-2 text-xs text-white"
            >
              <option value="ALL">Toda publicação</option>
              {(Object.keys(PUB_STATUS_LABELS) as ComicPublicationStatus[]).map((s) => (
                <option key={s} value={s}>
                  {PUB_STATUS_LABELS[s]}
                </option>
              ))}
            </select>
            {publishers.length > 0 && (
              <select
                aria-label="Filtrar por editora"
                value={publisherFilter}
                onChange={(e) => setPublisherFilter(e.target.value)}
                className="rounded-lg border border-white/10 bg-[#090d14] px-2.5 py-2 text-xs text-white"
              >
                <option value="ALL">Todas as editoras</option>
                {publishers.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            )}
            <select
              aria-label="Ordenar quadrinhos"
              value={sortMode}
              onChange={(e) => setSortMode(e.target.value as SortMode)}
              className="rounded-lg border border-white/10 bg-[#090d14] px-2.5 py-2 text-xs text-white"
            >
              <option value="updated">Mais recentes</option>
              <option value="title">Título (A–Z)</option>
              <option value="year_desc">Ano (mais novo)</option>
              <option value="rating_desc">Maior nota</option>
              <option value="progress_desc">Maior progresso</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex items-center gap-3">
            <p className="tabular-nums text-xs text-[#9eb0c7]">
              Mostrando {filtered.length} de {comics.length} quadrinhos
            </p>
            {(query || statusFilter !== 'ALL' || pubStatusFilter !== 'ALL' || publisherFilter !== 'ALL') && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setStatusFilter('ALL');
                  setPubStatusFilter('ALL');
                  setPublisherFilter('ALL');
                }}
                className="text-xs font-medium text-amber-300 hover:underline"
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
            ).map(([modeKey, ariaLabel, shortLabel, Icon]) => (
              <button
                key={modeKey}
                type="button"
                aria-label={ariaLabel}
                title={ariaLabel}
                aria-pressed={layout === modeKey}
                onClick={() => setLayout(modeKey)}
                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition ${
                  layout === modeKey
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
      </section>

      {/* Catalog Grid / List */}
      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-white/[0.07] bg-[#111824] p-12 text-center">
          <h3 className="font-display text-lg font-semibold text-white">
            {comics.length
              ? 'Nenhum quadrinho corresponde aos filtros'
              : 'Nenhum quadrinho cadastrado ainda'}
          </h3>
          <p className="mt-2 text-sm text-[#9eb0c7]">
            {readOnly
              ? 'Este perfil ainda não adicionou HQs.'
              : 'Clique em "Adicionar HQ" para buscar no catálogo Comic Vine ou cadastrar manualmente.'}
          </p>
          {!readOnly && !comics.length && (
            <button
              type="button"
              onClick={openAddModal}
              className="mt-4 inline-flex items-center gap-2 rounded-xl bg-[#eab56b] px-4 py-2 text-xs font-bold text-[#140e06] transition hover:brightness-105"
            >
              <Search className="h-3.5 w-3.5" />
              Buscar HQ no Comic Vine
            </button>
          )}
        </div>
      ) : layout === 'list' ? (
        <div className="space-y-2.5">
          {filtered.map((comic) => {
            const pubKey: ComicPublicationStatus = comic.publicationStatus || 'UNKNOWN';
            const progressModel = buildComicProgressModel(comic);
            return (
              <article
                key={comic.id}
                role="button"
                tabIndex={0}
                onClick={() => setSelectedComicId(comic.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setSelectedComicId(comic.id);
                  }
                }}
                className="group flex cursor-pointer flex-wrap items-center gap-4 rounded-2xl border border-white/[0.07] bg-[#111824] p-3.5 transition hover:border-amber-400/35 hover:bg-[#151d2b]"
              >
                <div className="h-20 w-14 shrink-0 overflow-hidden rounded-lg border border-white/10 bg-[#090d14]">
                  {comic.coverUrl && isSafeHttpUrl(comic.coverUrl) ? (
                    <img
                      src={comic.coverUrl}
                      alt={comic.title}
                      className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                      loading="lazy"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-slate-600">
                      <BookMarked className="h-5 w-5" />
                    </div>
                  )}
                </div>

                <div className="min-w-[200px] flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-bold text-white transition group-hover:text-amber-300">
                      {comic.title}
                    </h3>
                    <span
                      className={`rounded-md px-2 py-0.5 text-[10px] font-bold ${STATUS_BADGE_CLASSES[comic.status]}`}
                    >
                      {STATUS_LABELS[comic.status]}
                    </span>
                    <span
                      className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold ${PUB_STATUS_CLASSES[pubKey]}`}
                    >
                      {PUB_STATUS_LABELS[pubKey]}
                    </span>
                  </div>
                  <div className="text-xs text-[#9eb0c7]">
                    {[
                      comic.publisher,
                      comic.year || null,
                      comic.writers.length ? comic.writers.slice(0, 2).join(', ') : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </div>
                  <div className="max-w-sm">
                    <ProgressBar
                      model={progressModel}
                      unit="ed."
                      entryStatus={comic.status}
                      publicationStatus={pubKey === 'UNKNOWN' ? null : pubKey}
                      compact
                    />
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  <span className="tabular-nums text-xs text-slate-300">
                    {formatComicProgressCaption(comic)}
                  </span>
                  {comic.rating !== null && (
                    <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/20 px-2 py-1 text-xs font-bold text-emerald-300">
                      <Star className="h-3 w-3 fill-current" />
                      {comic.rating}
                    </span>
                  )}
                  {!readOnly && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleAdjustIssues(comic, 1);
                      }}
                      className="rounded-lg border border-white/12 bg-white/5 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-white/10"
                    >
                      +1 ed.
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <div
          className={
            layout === 'large'
              ? 'grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3'
              : layout === 'compact'
                ? 'grid grid-cols-2 gap-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6'
                : 'grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5'
          }
        >
          {filtered.map((comic) => {
            const pubKey: ComicPublicationStatus = comic.publicationStatus || 'UNKNOWN';
            const progressModel = buildComicProgressModel(comic);
            return (
              <article
                key={comic.id}
                role="button"
                tabIndex={0}
                onClick={() => setSelectedComicId(comic.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setSelectedComicId(comic.id);
                  }
                }}
                className="group flex h-full cursor-pointer flex-col overflow-hidden rounded-2xl border border-white/[0.07] bg-[#111824] transition duration-200 hover:-translate-y-0.5 hover:border-amber-400/40 hover:shadow-xl hover:shadow-black/40"
              >
                <div className="relative aspect-[2/3] w-full overflow-hidden bg-[#090d14]">
                  {comic.coverUrl && isSafeHttpUrl(comic.coverUrl) ? (
                    <img
                      src={comic.coverUrl}
                      alt={comic.title}
                      className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                      loading="lazy"
                    />
                  ) : (
                    <div className="flex h-full w-full flex-col items-center justify-center gap-2 p-4 text-center">
                      <BookMarked className="h-8 w-8 text-slate-600" />
                      <span className="text-xs font-medium text-slate-400">{comic.publisher}</span>
                    </div>
                  )}

                  <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between gap-2 bg-gradient-to-b from-black/75 via-black/30 to-transparent p-2.5">
                    <span
                      className={`rounded-md px-2 py-0.5 text-[10px] font-bold shadow ${STATUS_BADGE_CLASSES[comic.status]}`}
                    >
                      {STATUS_LABELS[comic.status]}
                    </span>
                    {comic.rating !== null && (
                      <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/95 px-2 py-0.5 text-[10px] font-extrabold text-white shadow">
                        <Star className="h-2.5 w-2.5 fill-current" />
                        {comic.rating}
                      </span>
                    )}
                  </div>

                  {pubKey !== 'UNKNOWN' && (
                    <div className="pointer-events-none absolute bottom-2 left-2">
                      <span
                        className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold backdrop-blur-sm ${PUB_STATUS_CLASSES[pubKey]}`}
                      >
                        {PUB_STATUS_LABELS[pubKey]}
                      </span>
                    </div>
                  )}
                </div>

                <div className="flex flex-1 flex-col p-3.5">
                  <h3 className="line-clamp-2 text-sm font-bold leading-snug text-white transition group-hover:text-amber-300">
                    {comic.title}
                  </h3>
                  <div className="mt-1 text-xs text-[#9eb0c7]">
                    {comic.publisher}
                    {comic.year ? ` · ${comic.year}` : ''}
                  </div>
                  {comic.writers.length > 0 && layout !== 'compact' && (
                    <div className="mt-1 line-clamp-1 text-[11px] text-[#7f93ad]">
                      {comic.writers.join(', ')}
                    </div>
                  )}

                  <div className="mt-auto pt-3 space-y-2">
                    <div className="flex items-center justify-between text-[11px] text-slate-300">
                      <span className="tabular-nums font-medium">
                        {formatComicProgressCaption(comic)}
                      </span>
                      {pubKey === 'UNKNOWN' && layout !== 'compact' && (
                        <span className="text-[10px] text-slate-500">Ver dossiê →</span>
                      )}
                    </div>
                    <ProgressBar
                      model={progressModel}
                      unit="ed."
                      entryStatus={comic.status}
                      publicationStatus={pubKey === 'UNKNOWN' ? null : pubKey}
                      compact
                    />

                    {!readOnly && (
                      <div className="flex items-center gap-1.5 pt-1">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleAdjustIssues(comic, 1);
                          }}
                          className="flex-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-[11px] font-semibold text-white transition hover:bg-amber-500/20 hover:text-amber-200"
                        >
                          +1 edição
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedComicId(comic.id);
                          }}
                          className="rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-[11px] font-medium text-slate-300 transition hover:bg-white/10 hover:text-white"
                        >
                          Dossiê
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Add / Import Comic Modal */}
      {!readOnly && addOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="Cadastrar nova HQ"
        >
          <div className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-white/12 bg-[#0d1016] shadow-2xl">
            <div className="flex items-start justify-between gap-4 border-b border-white/10 px-6 py-5">
              <div>
                <h3 className="text-xl font-bold text-white">Cadastrar nova HQ</h3>
                <p className="mt-0.5 text-xs text-slate-400">
                  Busque automaticamente no catálogo Comic Vine ou preencha a ficha manualmente.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAddOpen(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white"
                aria-label="Fechar"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
              <form
                onSubmit={handleSearchComicVine}
                className="rounded-2xl border border-white/10 bg-[#11161f] p-4"
              >
                <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-emerald-400">
                    Importar dados do Comic Vine
                  </span>
                  <span className="text-[11px] text-slate-400">
                    Preenche capa, editora, data, roteiristas, artistas e sinopse
                  </span>
                </div>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <div className="relative flex-1">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
                    <input
                      type="text"
                      value={cvQuery}
                      onChange={(e) => setCvQuery(e.target.value)}
                      placeholder="Ex: Old Man Logan, Watchmen, Sandman, Batman..."
                      className="w-full rounded-xl border border-emerald-500/40 bg-[#0a0d12] py-2.5 pl-9 pr-3 text-sm text-white outline-none placeholder:text-slate-500 focus:border-emerald-400"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={cvSearching}
                    className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-50"
                  >
                    {cvSearching && <Loader2 className="h-4 w-4 animate-spin" />}
                    Buscar
                  </button>
                </div>

                {cvError && (
                  <div className="mt-3 rounded-xl border border-amber-400/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-100">
                    {cvError}
                  </div>
                )}

                {cvSearched && !cvSearching && cvResults.length === 0 && !cvError && (
                  <div className="mt-3 rounded-xl border border-dashed border-white/10 bg-[#0a0d12] px-4 py-5 text-center text-xs text-slate-400">
                    Nenhum volume encontrado no Comic Vine para &ldquo;{cvQuery}&rdquo;.
                  </div>
                )}

                {cvResults.length > 0 && !selectedExternal && (
                  <div className="mt-3 max-h-64 space-y-1.5 overflow-y-auto pr-1">
                    {cvResults.map((item) => {
                      const alreadyAdded = existingExternalIds.has(`${item.source}:${item.externalId}`);
                      return (
                        <div
                          key={`${item.source}:${item.externalId}`}
                          className="flex items-center gap-3 rounded-xl border border-white/8 bg-[#0a0d12] p-2.5 transition hover:border-emerald-400/35"
                        >
                          {item.coverUrl && isSafeHttpUrl(item.coverUrl) ? (
                            <img
                              src={item.coverUrl}
                              alt={item.title}
                              className="h-14 w-10 shrink-0 rounded-md border border-white/10 object-cover"
                              loading="lazy"
                            />
                          ) : (
                            <div className="flex h-14 w-10 shrink-0 items-center justify-center rounded-md border border-white/10 bg-white/5 text-slate-500">
                              <BookMarked className="h-4 w-4" />
                            </div>
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-sm font-semibold text-white">
                              {item.title}
                            </div>
                            <div className="mt-0.5 truncate text-xs text-slate-400">
                              {[
                                item.year || null,
                                item.publisher || null,
                                item.totalIssues ? `${item.totalIssues} ed.` : null,
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </div>
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleQuickImportResult(item)}
                              disabled={cvLoadingDetail || alreadyAdded}
                              className="rounded-lg border border-white/12 bg-white/5 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-white/10 disabled:opacity-40"
                            >
                              {alreadyAdded ? 'Adicionada' : 'Importar'}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSelectResult(item)}
                              disabled={cvLoadingDetail}
                              className="rounded-lg px-2.5 py-1.5 text-xs font-semibold text-emerald-400 transition hover:bg-emerald-500/10"
                            >
                              Selecionar
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </form>

              {cvLoadingDetail && (
                <div className="flex items-center gap-2 rounded-xl border border-white/10 bg-[#12161f] px-4 py-3 text-xs text-slate-300">
                  <Loader2 className="h-4 w-4 animate-spin text-emerald-400" />
                  Carregando ficha técnica completa (capa, roteiristas, artistas e data)...
                </div>
              )}

              {selectedExternal && !cvLoadingDetail && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-200">
                  <span className="inline-flex items-center gap-2 font-medium">
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                    Dados importados do Comic Vine! Revise os campos e salve abaixo.
                  </span>
                  <button
                    type="button"
                    onClick={() => setSelectedExternal(null)}
                    className="font-semibold text-emerald-300 underline hover:text-emerald-200"
                  >
                    Trocar HQ
                  </button>
                </div>
              )}

              {!selectedExternal && (
                <button
                  type="button"
                  onClick={() => setManualOpen((v) => !v)}
                  className="inline-flex items-center gap-2 rounded-xl border border-white/12 bg-[#11161f] px-4 py-2.5 text-xs font-medium text-slate-200 transition hover:bg-white/5"
                >
                  Adicionar HQ manualmente
                  {manualOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                </button>
              )}

              {showFormFields && (
                <form id="atlas-comic-save-form" onSubmit={handleAdd} className="space-y-4">
                  <div className="grid gap-4 rounded-xl border border-white/10 bg-[#12161f] p-4 sm:grid-cols-[1fr_144px]">
                    <div className="space-y-3">
                      <div>
                        <label className="mb-1 block text-xs font-medium text-slate-400">
                          Título da HQ
                        </label>
                        <input
                          type="text"
                          required
                          value={title}
                          onChange={(e) => setTitle(e.target.value)}
                          placeholder="Ex: Wolverine: Old Man Logan"
                          className="w-full rounded-xl border border-white/12 bg-[#0a0d12] px-3.5 py-2 text-sm text-white outline-none focus:border-amber-400/50"
                        />
                      </div>

                      <div className="grid gap-3 sm:grid-cols-2">
                        <div>
                          <label className="mb-1 block text-xs font-medium text-slate-400">
                            Editora
                          </label>
                          <input
                            type="text"
                            value={publisher}
                            onChange={(e) => setPublisher(e.target.value)}
                            placeholder="Marvel, DC, Image..."
                            className="w-full rounded-xl border border-white/12 bg-[#0a0d12] px-3.5 py-2 text-sm text-white outline-none focus:border-amber-400/50"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-xs font-medium text-slate-400">
                            Data de publicação / Ano
                          </label>
                          <input
                            type="text"
                            value={releaseDate}
                            onChange={(e) => {
                              setReleaseDate(e.target.value);
                              const ym = e.target.value.match(/(19|20)\d{2}/);
                              if (ym) setYear(ym[0]);
                            }}
                            placeholder="Ex: 2016-01-27 ou 2016"
                            className="w-full rounded-xl border border-white/12 bg-[#0a0d12] px-3.5 py-2 text-sm text-white outline-none focus:border-amber-400/50"
                          />
                        </div>
                      </div>

                      <div className="grid gap-3 sm:grid-cols-2">
                        <div>
                          <label className="mb-1 block text-xs font-medium text-slate-400">
                            Roteirista(s)
                          </label>
                          <input
                            type="text"
                            value={writersInput}
                            onChange={(e) => setWritersInput(e.target.value)}
                            placeholder="Ex: Mark Millar, Jeff Lemire"
                            className="w-full rounded-xl border border-white/12 bg-[#0a0d12] px-3.5 py-2 text-sm text-white outline-none focus:border-amber-400/50"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-xs font-medium text-slate-400">
                            Artista(s)
                          </label>
                          <input
                            type="text"
                            value={artistsInput}
                            onChange={(e) => setArtistsInput(e.target.value)}
                            placeholder="Ex: Steve McNiven, Andrea Sorrentino"
                            className="w-full rounded-xl border border-white/12 bg-[#0a0d12] px-3.5 py-2 text-sm text-white outline-none focus:border-amber-400/50"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="mb-1 block text-xs font-medium text-slate-400">
                          Sinopse
                        </label>
                        <textarea
                          rows={3}
                          value={description}
                          onChange={(e) => setDescription(e.target.value)}
                          placeholder="Resumo da história..."
                          className="w-full rounded-xl border border-white/12 bg-[#0a0d12] px-3.5 py-2 text-xs leading-relaxed text-white outline-none focus:border-amber-400/50"
                        />
                      </div>
                    </div>

                    <div className="flex flex-col items-center">
                      <span className="mb-1.5 text-[11px] font-medium text-slate-400">
                        Prévia da capa vertical
                      </span>
                      {coverUrl && isSafeHttpUrl(coverUrl) ? (
                        <img
                          src={coverUrl}
                          alt={title || 'Capa da HQ'}
                          className="aspect-[2/3] w-32 rounded-xl border border-white/10 object-cover shadow-lg"
                        />
                      ) : (
                        <div className="flex aspect-[2/3] w-32 items-center justify-center rounded-xl border border-dashed border-white/15 bg-[#0a0d12] text-center text-[11px] text-slate-500">
                          Sem capa
                        </div>
                      )}
                      <input
                        type="url"
                        value={coverUrl}
                        onChange={(e) => setCoverUrl(e.target.value)}
                        placeholder="URL da capa"
                        className="mt-2 w-full rounded-lg border border-white/10 bg-[#0a0d12] px-2 py-1 text-[10px] text-slate-300 outline-none"
                      />
                    </div>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-5">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-400">Status</label>
                      <select
                        value={status}
                        onChange={(e) => setStatus(e.target.value as ComicStatus)}
                        className="w-full rounded-xl border border-white/12 bg-[#0a0d12] px-2.5 py-2 text-xs text-white"
                      >
                        {(Object.keys(STATUS_LABELS) as ComicStatus[]).map((s) => (
                          <option key={s} value={s}>
                            {STATUS_LABELS[s]}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-400">Publicação</label>
                      <select
                        value={pubStatus}
                        onChange={(e) => setPubStatus(e.target.value as ComicPublicationStatus)}
                        className="w-full rounded-xl border border-white/12 bg-[#0a0d12] px-2.5 py-2 text-xs text-white"
                      >
                        {(Object.keys(PUB_STATUS_LABELS) as ComicPublicationStatus[]).map((s) => (
                          <option key={s} value={s}>
                            {PUB_STATUS_LABELS[s]}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-400">Ed. lidas</label>
                      <input
                        type="number"
                        min={0}
                        value={issuesRead}
                        onChange={(e) => setIssuesRead(e.target.value)}
                        className="w-full rounded-xl border border-white/12 bg-[#0a0d12] px-3 py-2 text-sm text-white"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-400">Total de ed.</label>
                      <input
                        type="number"
                        min={1}
                        value={totalIssues}
                        onChange={(e) => setTotalIssues(e.target.value)}
                        placeholder="Ex: 50"
                        className="w-full rounded-xl border border-white/12 bg-[#0a0d12] px-3 py-2 text-sm text-white"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-400">Nota (0–100)</label>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={rating}
                        onChange={(e) => setRating(e.target.value)}
                        placeholder="Opcional"
                        className="w-full rounded-xl border border-white/12 bg-[#0a0d12] px-3 py-2 text-sm text-white"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-400">
                      Observações pessoais (opcional)
                    </label>
                    <textarea
                      rows={2}
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="Notas sobre edição brasileira, ordem de leitura, etc."
                      className="w-full rounded-xl border border-white/12 bg-[#0a0d12] px-3.5 py-2 text-sm text-white outline-none"
                    />
                  </div>
                </form>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-white/10 bg-[#0b0e14] px-6 py-4">
              <button
                type="button"
                onClick={() => setAddOpen(false)}
                className="rounded-xl border border-white/12 bg-white/5 px-4 py-2 text-sm text-slate-200 hover:bg-white/10"
              >
                Cancelar
              </button>
              <button
                type="submit"
                form="atlas-comic-save-form"
                disabled={!showFormFields || saving || !title.trim()}
                className="rounded-xl bg-[#eab56b] px-5 py-2 text-sm font-bold text-[#140e06] transition hover:brightness-105 disabled:opacity-40"
              >
                {saving ? 'Salvando...' : 'Salvar HQ'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
