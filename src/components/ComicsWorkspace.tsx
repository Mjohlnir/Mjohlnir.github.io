import React, { useEffect, useMemo, useState } from 'react';
import {
  BookMarked,
  ExternalLink,
  Grid,
  List,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { ComicEntry, ComicStatus } from '@/src/types/atlas';
import { COMICS_API_PROVIDERS } from '@/src/lib/comicsApi';
import { checkComicsApiStatusCloud } from '@/src/lib/cloud';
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
  }>({ configured: false, provider: null });
  const [statusFilter, setStatusFilter] = useState<ComicStatus | 'ALL'>('ALL');
  const [publisherFilter, setPublisherFilter] = useState('ALL');
  const [query, setQuery] = useState('');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [addOpen, setAddOpen] = useState(false);

  const [title, setTitle] = useState('');
  const [publisher, setPublisher] = useState('');
  const [year, setYear] = useState('');
  const [totalIssues, setTotalIssues] = useState('');
  const [issuesRead, setIssuesRead] = useState('0');
  const [status, setStatus] = useState<ComicStatus>('CURRENT');
  const [coverUrl, setCoverUrl] = useState('');
  const [rating, setRating] = useState('');
  const [notes, setNotes] = useState('');

  useEffect(() => {
    if (readOnly) return;
    checkComicsApiStatusCloud()
      .then(setApiStatus)
      .catch(() => setApiStatus({ configured: false, provider: null }));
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
        c.writers.some((w) => w.toLowerCase().includes(q))
      );
    });
  }, [comics, statusFilter, publisherFilter, query]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnly || !title.trim() || !onSaveComics) return;
    const safeCover = coverUrl.trim() && isSafeHttpUrl(coverUrl.trim()) ? coverUrl.trim() : null;
    const parsedYear = Number(year);
    const parsedTotal = Number(totalIssues);
    const parsedRead = Math.max(0, Number(issuesRead) || 0);
    const parsedRating = Number(rating);

    const entry: ComicEntry = {
      id: `manual:${Date.now()}`,
      title: title.trim(),
      publisher: publisher.trim() || 'Independente',
      year: year.trim() && Number.isInteger(parsedYear) ? parsedYear : null,
      issuesRead: parsedRead,
      totalIssues: totalIssues.trim() && parsedTotal > 0 ? Math.round(parsedTotal) : null,
      status,
      rating:
        rating.trim() && Number.isFinite(parsedRating)
          ? Math.max(0, Math.min(100, Math.round(parsedRating)))
          : null,
      coverUrl: safeCover,
      writers: [],
      artists: [],
      genres: [],
      description: null,
      externalId: null,
      source: 'manual',
      notes: notes.trim() || null,
      updatedAt: new Date().toISOString(),
    };

    const next = [entry, ...comics];
    await onSaveComics(next);
    setAddOpen(false);
    setTitle('');
    setPublisher('');
    setYear('');
    setTotalIssues('');
    setIssuesRead('0');
    setCoverUrl('');
    setRating('');
    setNotes('');
    onNotify?.('HQ adicionada à estante!', 'success');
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
            Estrutura pronta para importação automática via Comic Vine ou Metron assim que a chave de API for ativada no servidor.
          </p>
        </div>

        {!readOnly && (
          <button
            type="button"
            onClick={() => setAddOpen(true)}
            className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-semibold text-[#140e06] transition hover:bg-amber-400"
          >
            <Plus className="h-4 w-4" />
            Adicionar HQ
          </button>
        )}
      </div>

      {!readOnly && (
        <div className="rounded-2xl border border-amber-400/20 bg-[#12151e] p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="text-sm font-semibold text-white">
                {apiStatus.configured
                  ? `API conectada: ${apiStatus.provider === 'metron' ? 'Metron' : 'Comic Vine'}`
                  : 'Aguardando chave de API externa para importação automática'}
              </div>
              <p className="mt-1 text-xs text-slate-400">
                Recomendamos <strong>Comic Vine</strong> ou <strong>Metron</strong> (equivalentes ao AniList e TMDB para HQs ocidentais). A chave fica protegida apenas nas variáveis secretas do servidor.
              </p>
            </div>
          </div>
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

      <div className="flex flex-col gap-3 rounded-2xl border border-white/10 bg-[#0f131b] p-4 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar título, editora ou roteirista..."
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
              : 'Você já pode adicionar HQs manualmente enquanto preparamos a importação via API.'}
          </p>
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
              <div>
                <div className="text-sm font-semibold text-white">{comic.title}</div>
                <div className="text-xs text-slate-400">
                  {comic.publisher}
                  {comic.year ? ` · ${comic.year}` : ''} · {STATUS_LABELS[comic.status]}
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
          aria-label="Adicionar quadrinho"
        >
          <form
            onSubmit={handleAdd}
            className="w-full max-w-lg overflow-hidden rounded-2xl border border-white/12 bg-[#0d1016] shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-white/10 px-6 py-4">
              <h3 className="text-base font-bold text-white">Adicionar HQ</h3>
              <button
                type="button"
                onClick={() => setAddOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-white/10 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="space-y-3 px-6 py-5">
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Título da HQ / Graphic Novel"
                className="w-full rounded-xl border border-white/12 bg-[#0a0d12] px-3.5 py-2.5 text-sm text-white outline-none focus:border-amber-400/50"
              />
              <div className="grid gap-3 sm:grid-cols-2">
                <input
                  type="text"
                  value={publisher}
                  onChange={(e) => setPublisher(e.target.value)}
                  placeholder="Editora (DC, Marvel, Image...)"
                  className="rounded-xl border border-white/12 bg-[#0a0d12] px-3.5 py-2.5 text-sm text-white outline-none focus:border-amber-400/50"
                />
                <input
                  type="number"
                  value={year}
                  onChange={(e) => setYear(e.target.value)}
                  placeholder="Ano"
                  className="rounded-xl border border-white/12 bg-[#0a0d12] px-3.5 py-2.5 text-sm text-white outline-none focus:border-amber-400/50"
                />
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <select
                  value={status}
                  onChange={(e) => setStatus(e.target.value as ComicStatus)}
                  className="rounded-xl border border-white/12 bg-[#0a0d12] px-3 py-2.5 text-sm text-white"
                >
                  {(Object.keys(STATUS_LABELS) as ComicStatus[]).map((s) => (
                    <option key={s} value={s}>
                      {STATUS_LABELS[s]}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  min={0}
                  value={issuesRead}
                  onChange={(e) => setIssuesRead(e.target.value)}
                  placeholder="Lidas"
                  className="rounded-xl border border-white/12 bg-[#0a0d12] px-3 py-2.5 text-sm text-white"
                />
                <input
                  type="number"
                  min={1}
                  value={totalIssues}
                  onChange={(e) => setTotalIssues(e.target.value)}
                  placeholder="Total ed."
                  className="rounded-xl border border-white/12 bg-[#0a0d12] px-3 py-2.5 text-sm text-white"
                />
              </div>
              <div className="grid gap-3 sm:grid-cols-[1fr_110px]">
                <input
                  type="url"
                  value={coverUrl}
                  onChange={(e) => setCoverUrl(e.target.value)}
                  placeholder="URL da capa (opcional)"
                  className="rounded-xl border border-white/12 bg-[#0a0d12] px-3.5 py-2.5 text-sm text-white"
                />
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={rating}
                  onChange={(e) => setRating(e.target.value)}
                  placeholder="Nota 0-100"
                  className="rounded-xl border border-white/12 bg-[#0a0d12] px-3 py-2.5 text-sm text-white"
                />
              </div>
              <textarea
                rows={3}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Observações (opcional)"
                className="w-full rounded-xl border border-white/12 bg-[#0a0d12] px-3.5 py-2.5 text-sm text-white"
              />
            </div>
            <div className="flex items-center justify-end gap-2 border-t border-white/10 bg-[#0b0e14] px-6 py-4">
              <button
                type="button"
                onClick={() => setAddOpen(false)}
                className="rounded-xl border border-white/12 bg-white/5 px-4 py-2 text-sm text-slate-200"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="rounded-xl bg-amber-500 px-5 py-2 text-sm font-semibold text-[#140e06] hover:bg-amber-400"
              >
                Salvar HQ
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
