import React, { useEffect, useMemo, useState } from 'react';
import {
  BookMarked,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Grid,
  List,
  Loader2,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { ComicEntry, ComicStatus } from '@/src/types/atlas';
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

const STATUS_LABELS: Record<ComicStatus, string> = {
  CURRENT: 'Lendo',
  COMPLETED: 'Concluído',
  PLANNING: 'Planejado',
  PAUSED: 'Em pausa',
  DROPPED: 'Abandonado',
};

interface ComicsWorkspaceProps {
  comics: ComicEntry[];
  readOnly?: boolean;
  onSaveComics?: (next: ComicEntry[]) => Promise<void> | void;
  onNotify?: (text: string, tone?: 'info' | 'error' | 'success') => void;
}

export const ComicsWorkspace: React.FC<ComicsWorkspaceProps> = ({
  comics,
  readOnly = false,
  onSaveComics,
  onNotify,
}) => {
  const [apiStatus, setApiStatus] = useState<{
    configured: boolean;
    provider: 'comicvine' | 'metron' | null;
    runtime?: 'supabase' | 'dev-preview' | null;
  }>({ configured: false, provider: null, runtime: null });
  const [statusFilter, setStatusFilter] = useState<ComicStatus | 'ALL'>('ALL');
  const [publisherFilter, setPublisherFilter] = useState('ALL');
  const [query, setQuery] = useState('');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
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
  } | null>(null);
  const [manualOpen, setManualOpen] = useState(false);

  // Form fields
  const [title, setTitle] = useState('');
  const [publisher, setPublisher] = useState('');
  const [releaseDate, setReleaseDate] = useState('');
  const [year, setYear] = useState('');
  const [writersInput, setWritersInput] = useState('');
  const [artistsInput, setArtistsInput] = useState('');
  const [totalIssues, setTotalIssues] = useState('');
  const [issuesRead, setIssuesRead] = useState('0');
  const [status, setStatus] = useState<ComicStatus>('PLANNING');
  const [coverUrl, setCoverUrl] = useState('');
  const [description, setDescription] = useState('');
  const [rating, setRating] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (readOnly) return;
    checkComicsApiStatusCloud()
      .then(setApiStatus)
      .catch(() => setApiStatus({ configured: false, provider: null, runtime: null }));
  }, [readOnly]);

  const publishers = useMemo(
    () =>
      [...new Set(comics.map((c) => c.publisher).filter(Boolean))].sort((a, b) =>
        a.localeCompare(b),
      ),
    [comics],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return comics.filter((c) => {
      if (statusFilter !== 'ALL' && c.status !== statusFilter) return false;
      if (publisherFilter !== 'ALL' && c.publisher !== publisherFilter) return false;
      if (!q) return true;
      return (
        c.title.toLowerCase().includes(q) ||
        c.publisher.toLowerCase().includes(q) ||
        c.writers.some((w) => w.toLowerCase().includes(q)) ||
        c.artists.some((a) => a.toLowerCase().includes(q))
      );
    });
  }, [comics, statusFilter, publisherFilter, query]);

  const existingExternalIds = useMemo(
    () => new Set(comics.map((c) => (c.externalId ? `${c.source}:${c.externalId}` : ''))),
    [comics],
  );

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
    // Pre-fill immediately with search hit
    setTitle(result.title);
    setPublisher(result.publisher || 'Independente');
    setYear(result.year ? String(result.year) : '');
    setReleaseDate(result.year ? String(result.year) : '');
    setTotalIssues(result.totalIssues ? String(result.totalIssues) : '');
    setCoverUrl(result.coverUrl || '');
    setDescription(stripComicHtml(result.description) || '');
    setWritersInput('');
    setArtistsInput('');
    setSelectedExternal({
      externalId: result.externalId,
      source: result.source,
      title: result.title,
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
      }
    } catch {
      // Search hit fields already populated cleanly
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
        issuesRead: 0,
        totalIssues: src.totalIssues ?? null,
        status: 'PLANNING',
        rating: null,
        coverUrl: src.coverUrl && isSafeHttpUrl(src.coverUrl) ? src.coverUrl : null,
        writers: detail?.writers || [],
        artists: detail?.artists || [],
        genres: [],
        description: stripComicHtml(src.description),
        externalId: src.externalId,
        source: src.source,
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
        issuesRead: parsedRead,
        totalIssues: totalIssues.trim() && parsedTotal > 0 ? Math.round(parsedTotal) : null,
        status,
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

  const handleDelete = async (id: string) => {
    if (readOnly || !onSaveComics) return;
    await onSaveComics(comics.filter((c) => c.id !== id));
    onNotify?.('HQ removida da estante.', 'info');
  };

  const handleIncrement = async (entry: ComicEntry) => {
    if (readOnly || !onSaveComics) return;
    const nextRead = entry.totalIssues
      ? Math.min(entry.totalIssues, entry.issuesRead + 1)
      : entry.issuesRead + 1;
    const nextStatus: ComicStatus =
      entry.totalIssues && nextRead >= entry.totalIssues ? 'COMPLETED' : entry.status;
    await onSaveComics(
      comics.map((c) =>
        c.id === entry.id
          ? { ...c, issuesRead: nextRead, status: nextStatus, updatedAt: new Date().toISOString() }
          : c,
      ),
    );
  };

  const showFormFields = Boolean(selectedExternal || manualOpen);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.18em] text-amber-300/90">
            <BookMarked className="h-4 w-4" />
            Coleção · Quadrinhos
          </div>
          <h2 className="mt-1 text-2xl font-bold text-white">Estante de Quadrinhos</h2>
          <p className="mt-1 text-sm text-slate-400">
            Clique em <strong>Adicionar HQ</strong> para pesquisar no Comic Vine e preencher capa, editora, roteiristas, artistas, data e sinopse automaticamente.
          </p>
        </div>

        {!readOnly && (
          <button
            type="button"
            onClick={openAddModal}
            className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-semibold text-[#140e06] transition hover:bg-amber-400"
          >
            <Plus className="h-4 w-4" />
            Adicionar HQ
          </button>
        )}
      </div>

      {!readOnly && (
        <div
          className={`rounded-2xl border p-4 ${
            apiStatus.configured
              ? 'border-emerald-400/25 bg-emerald-500/8'
              : 'border-amber-400/20 bg-[#12151e]'
          }`}
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="text-sm font-semibold text-white">
                {apiStatus.configured
                  ? apiStatus.runtime === 'dev-preview'
                    ? 'Comic Vine conectado nesta prévia do AI Studio'
                    : `API conectada: ${apiStatus.provider === 'metron' ? 'Metron' : 'Comic Vine'}`
                  : 'Comic Vine ainda não conectado neste ambiente de produção'}
              </div>
              <p className="mt-1 text-xs leading-relaxed text-slate-300">
                {apiStatus.configured && apiStatus.runtime === 'dev-preview' ? (
                  <>
                    A busca já funciona aqui na prévia usando sua chave local. Para funcionar também em <strong>mjohlnir.github.io</strong>, adicione <code>COMICVINE_API_KEY</code> nos <strong>Secrets</strong> da Edge Function <code>atlas-sync</code> no Supabase e republique a função.
                  </>
                ) : apiStatus.configured ? (
                  <>
                    Busca automática ativa via servidor seguro. Use o botão <strong>Adicionar HQ</strong> para pesquisar e importar volumes diretamente.
                  </>
                ) : (
                  <>
                    Se você já salvou <code>COMICVINE_API_KEY</code> no AI Studio, isso vale apenas para a prévia daqui — o site publicado precisa da mesma chave nos <strong>Secrets do Supabase</strong> (Edge Function <code>atlas-sync</code>) e do redeploy.
                  </>
                )}
              </p>
            </div>
          </div>
          {!apiStatus.configured && (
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
          )}
        </div>
      )}

      <div className="flex flex-col gap-3 rounded-2xl border border-white/10 bg-[#0f131b] p-4 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filtrar HQs já adicionadas à sua estante..."
            className="w-full rounded-xl border border-white/10 bg-[#0a0d12] py-2 pl-9 pr-3 text-sm text-white outline-none placeholder:text-slate-500 focus:border-amber-400/50"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as ComicStatus | 'ALL')}
          className="rounded-xl border border-white/10 bg-[#0a0d12] px-3 py-2 text-sm text-slate-200"
        >
          <option value="ALL">Todos os status</option>
          {(Object.keys(STATUS_LABELS) as ComicStatus[]).map((s) => (
            <option key={s} value={s}>
              {STATUS_LABELS[s]}
            </option>
          ))}
        </select>
        {publishers.length > 0 && (
          <select
            value={publisherFilter}
            onChange={(e) => setPublisherFilter(e.target.value)}
            className="rounded-xl border border-white/10 bg-[#0a0d12] px-3 py-2 text-sm text-slate-200"
          >
            <option value="ALL">Todas as editoras</option>
            {publishers.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        )}
        <div className="flex items-center gap-1 rounded-xl border border-white/10 bg-[#0a0d12] p-1">
          <button
            type="button"
            onClick={() => setViewMode('grid')}
            className={`rounded-lg p-1.5 ${viewMode === 'grid' ? 'bg-white/15 text-white' : 'text-slate-400'}`}
            aria-label="Visualização em grade"
          >
            <Grid className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setViewMode('list')}
            className={`rounded-lg p-1.5 ${viewMode === 'list' ? 'bg-white/15 text-white' : 'text-slate-400'}`}
            aria-label="Visualização em lista"
          >
            <List className="h-4 w-4" />
          </button>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-white/12 bg-[#0d1118] p-10 text-center">
          <p className="text-sm font-medium text-slate-200">
            Nenhum quadrinho cadastrado ainda.
          </p>
          <p className="mt-1 text-xs text-slate-400">
            {readOnly
              ? 'Este perfil ainda não adicionou HQs.'
              : 'Clique em "Adicionar HQ" para buscar no catálogo Comic Vine ou cadastrar manualmente.'}
          </p>
          {!readOnly && (
            <button
              type="button"
              onClick={() => {
                openAddModal();
                if (query.trim()) {
                  setCvQuery(query.trim());
                }
              }}
              className="mt-4 inline-flex items-center gap-2 rounded-xl bg-amber-500 px-4 py-2 text-xs font-semibold text-[#140e06] transition hover:bg-amber-400"
            >
              <Search className="h-3.5 w-3.5" />
              {query.trim() ? `Buscar "${query.trim()}" no Comic Vine` : 'Buscar HQ no Comic Vine'}
            </button>
          )}
        </div>
      ) : viewMode === 'grid' ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {filtered.map((comic) => (
            <article
              key={comic.id}
              className="flex h-full flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#10141c]"
            >
              <div className="relative aspect-[2/3] w-full overflow-hidden bg-[#0a0d12]">
                {comic.coverUrl && isSafeHttpUrl(comic.coverUrl) ? (
                  <img
                    src={comic.coverUrl}
                    alt={comic.title}
                    className="h-full w-full object-cover"
                    loading="lazy"
                  />
                ) : (
                  <div className="flex h-full w-full flex-col items-center justify-center gap-2 p-4 text-center">
                    <BookMarked className="h-8 w-8 text-slate-600" />
                    <span className="text-xs font-medium text-slate-400">{comic.publisher}</span>
                  </div>
                )}
                {comic.rating !== null && (
                  <span className="absolute right-2 top-2 rounded-lg bg-emerald-500 px-2 py-0.5 text-xs font-bold text-white shadow">
                    {comic.rating}
                  </span>
                )}
              </div>
              <div className="flex flex-1 flex-col p-3.5">
                <h3 className="line-clamp-2 text-sm font-semibold text-white">{comic.title}</h3>
                <div className="mt-1 text-xs text-slate-400">
                  {comic.publisher}
                  {comic.year ? ` · ${comic.year}` : ''}
                </div>
                {comic.writers.length > 0 && (
                  <div className="mt-1 line-clamp-1 text-[11px] text-slate-500">
                    {comic.writers.join(', ')}
                  </div>
                )}
                <div className="mt-auto pt-3">
                  <div className="flex items-center justify-between text-xs text-slate-300">
                    <span>{STATUS_LABELS[comic.status]}</span>
                    <span>
                      {comic.issuesRead}
                      {comic.totalIssues ? ` / ${comic.totalIssues}` : ''} ed.
                    </span>
                  </div>
                  {!readOnly && (
                    <div className="mt-2.5 flex items-center gap-2 border-t border-white/8 pt-2.5">
                      <button
                        type="button"
                        onClick={() => handleIncrement(comic)}
                        className="flex-1 rounded-lg border border-white/12 bg-white/5 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-white/10"
                      >
                        +1 edição
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(comic.id)}
                        className="rounded-lg border border-white/10 p-1.5 text-slate-400 hover:border-rose-500/30 hover:bg-rose-500/15 hover:text-rose-300"
                        aria-label="Remover HQ"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </article>
          ))}
        </div>
      ) : (
        <div className="divide-y divide-white/8 rounded-2xl border border-white/10 bg-[#10141c]">
          {filtered.map((comic) => (
            <div key={comic.id} className="flex flex-wrap items-center justify-between gap-4 p-4">
              <div className="flex items-center gap-3">
                {comic.coverUrl && isSafeHttpUrl(comic.coverUrl) && (
                  <img
                    src={comic.coverUrl}
                    alt={comic.title}
                    className="h-14 w-10 rounded-md border border-white/10 object-cover"
                    loading="lazy"
                  />
                )}
                <div>
                  <div className="text-sm font-semibold text-white">{comic.title}</div>
                  <div className="text-xs text-slate-400">
                    {comic.publisher}
                    {comic.year ? ` · ${comic.year}` : ''} · {STATUS_LABELS[comic.status]}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-3 text-xs text-slate-300">
                <span>
                  {comic.issuesRead}
                  {comic.totalIssues ? ` / ${comic.totalIssues}` : ''} ed.
                </span>
                {comic.rating !== null && (
                  <span className="rounded bg-emerald-500 px-2 py-0.5 font-bold text-white">
                    {comic.rating}
                  </span>
                )}
                {!readOnly && (
                  <>
                    <button
                      type="button"
                      onClick={() => handleIncrement(comic)}
                      className="rounded-lg border border-white/12 bg-white/5 px-2.5 py-1 text-white hover:bg-white/10"
                    >
                      +1
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(comic.id)}
                      className="rounded-lg p-1 text-slate-400 hover:bg-rose-500/15 hover:text-rose-300"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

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

                  <div className="grid gap-3 sm:grid-cols-4">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-400">Status</label>
                      <select
                        value={status}
                        onChange={(e) => setStatus(e.target.value as ComicStatus)}
                        className="w-full rounded-xl border border-white/12 bg-[#0a0d12] px-3 py-2 text-sm text-white"
                      >
                        {(Object.keys(STATUS_LABELS) as ComicStatus[]).map((s) => (
                          <option key={s} value={s}>
                            {STATUS_LABELS[s]}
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
                className="rounded-xl bg-amber-500 px-5 py-2 text-sm font-semibold text-[#140e06] transition hover:bg-amber-400 disabled:opacity-40"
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
