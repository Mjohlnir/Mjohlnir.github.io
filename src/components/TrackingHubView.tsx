import { useMemo, useState } from 'react';
import { AlertTriangle, Check, Clock, PauseCircle, RefreshCw } from 'lucide-react';
import { MediaImage } from '@/src/components/MediaImage';
import { ProgressBar } from '@/src/components/ProgressBar';
import {
  ANIME_STATUS_LABELS,
  classifyMangaOrigin,
  formatIsoDate,
  MANGA_STATUS_LABELS,
  publicationLabel,
  resolveCoverUrl,
  resolveCreators,
  resolveEffectivePublicationStatus,
  resolveMediaTitle,
} from '@/src/lib/mediaHelpers';
import {
  collator,
  computeMangaProgress,
  computeProgress,
  formatNum,
  matchesSearch,
  publishedAnimeCount,
} from '@/src/lib/progress';
import type { ChapterReference, LibraryEntry, ProgressModel } from '@/src/types/atlas';

interface TrackingHubViewProps {
  mangaEntries: LibraryEntry[];
  animeEntries: LibraryEntry[];
  aliases: Record<string, string>;
  chapterRefs: Record<string, number>;
  chapterSources: Record<string, ChapterReference>;
  onRefreshChapterSources: () => Promise<void>;
  onSaveChapterRef: (id: number, count: number | null) => Promise<void>;
  onOpenManga: (id: number) => void;
  onOpenAnimeAniList: (id: number) => void;
}

type HubFilter =
  | 'pending'
  | 'caught_up'
  | 'hiatus'
  | 'stale_or_missing'
  | 'finished_pending'
  | 'animes'
  | 'all';

type HubSort = 'pending_desc' | 'updated' | 'score' | 'progress' | 'confirmed' | 'title';

interface MangaTrackingRow {
  entry: LibraryEntry;
  title: string;
  creatorsSummary: string;
  model: ProgressModel;
  pendingCount: number;
  source?: ChapterReference;
}

export function TrackingHubView({
  mangaEntries,
  animeEntries,
  aliases,
  chapterRefs,
  chapterSources,
  onRefreshChapterSources,
  onSaveChapterRef,
  onOpenManga,
  onOpenAnimeAniList,
}: TrackingHubViewProps) {
  const [filter, setFilter] = useState<HubFilter>('pending');
  const [sortBy, setSortBy] = useState<HubSort>('pending_desc');
  const [query, setQuery] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [manualInput, setManualInput] = useState('');

  const mangaRows = useMemo<MangaTrackingRow[]>(() => {
    return mangaEntries
      .filter((e) => e.status === 'CURRENT' || e.status === 'REPEATING' || e.status === 'PAUSED')
      .map((entry) => {
        const id = String(entry.media.id);
        const source = chapterSources[id];
        const model = computeMangaProgress(entry, chapterRefs[id], source);
        const pendingCount =
          model.total !== null && model.amount !== null
            ? Math.max(0, model.total - model.amount)
            : 0;
        return {
          entry,
          title: resolveMediaTitle(entry.media, aliases),
          creatorsSummary: resolveCreators(entry.media).summary,
          model,
          pendingCount,
          source,
        };
      });
  }, [mangaEntries, aliases, chapterRefs, chapterSources]);

  const animeTrackingRows = useMemo(() => {
    return animeEntries
      .filter((e) => e.status === 'CURRENT' || e.status === 'REPEATING' || e.media.status === 'RELEASING')
      .map((entry) => {
        const pub = publishedAnimeCount(entry.media);
        const model = computeProgress(entry.progress, pub, entry.status === 'COMPLETED');
        const pending =
          pub !== null ? Math.max(0, pub - (entry.progress || 0)) : 0;
        return {
          entry,
          title: resolveMediaTitle(entry.media, aliases),
          model,
          pending,
        };
      })
      .filter((row) =>
        matchesSearch(query, [row.title, row.entry.media.title?.romaji, ...(row.entry.media.genres || [])]),
      )
      .sort((a, b) => b.pending - a.pending || (b.entry.updatedAt || 0) - (a.entry.updatedAt || 0));
  }, [animeEntries, aliases, query]);

  const stats = useMemo(() => {
    let withPending = 0;
    let totalPendingChapters = 0;
    let caughtUp = 0;
    let hiatusOrPaused = 0;
    let staleOrUnconfirmed = 0;
    let finishedPending = 0;

    for (const row of mangaRows) {
      const effectivePub = resolveEffectivePublicationStatus(row.entry.media, row.source);
      if (row.pendingCount > 0) {
        withPending++;
        totalPendingChapters += row.pendingCount;
      }
      if (row.model.caughtUp) caughtUp++;
      if (effectivePub === 'HIATUS' || row.entry.status === 'PAUSED') hiatusOrPaused++;
      if (row.model.staleReference || row.model.total === null || row.model.health === 'inconsistent') {
        staleOrUnconfirmed++;
      }
      if (effectivePub === 'FINISHED' && row.pendingCount > 0) {
        finishedPending++;
      }
    }

    return {
      totalTracked: mangaRows.length,
      withPending,
      totalPendingChapters,
      caughtUp,
      hiatusOrPaused,
      staleOrUnconfirmed,
      finishedPending,
    };
  }, [mangaRows]);

  const filteredMangaRows = useMemo(() => {
    const out = mangaRows.filter((row) => {
      const effectivePub = resolveEffectivePublicationStatus(row.entry.media, row.source);
      if (
        !matchesSearch(query, [
          row.title,
          row.entry.media.title?.romaji,
          row.creatorsSummary,
          ...(row.entry.media.genres || []),
        ])
      ) {
        return false;
      }
      if (filter === 'pending') return row.pendingCount > 0;
      if (filter === 'caught_up') return row.model.caughtUp;
      if (filter === 'hiatus') return effectivePub === 'HIATUS' || row.entry.status === 'PAUSED';
      if (filter === 'stale_or_missing') {
        return row.model.staleReference || row.model.total === null || row.model.health === 'inconsistent';
      }
      if (filter === 'finished_pending') {
        return effectivePub === 'FINISHED' && row.pendingCount > 0;
      }
      return true;
    });

    out.sort((a, b) => {
      if (sortBy === 'pending_desc') {
        return b.pendingCount - a.pendingCount || (b.entry.score || 0) - (a.entry.score || 0);
      }
      if (sortBy === 'updated') {
        return (b.entry.updatedAt || 0) - (a.entry.updatedAt || 0);
      }
      if (sortBy === 'score') {
        return (b.entry.score || 0) - (a.entry.score || 0);
      }
      if (sortBy === 'progress') {
        return (b.entry.progress || 0) - (a.entry.progress || 0);
      }
      if (sortBy === 'confirmed') {
        return (b.model.total || 0) - (a.model.total || 0);
      }
      return collator.compare(a.title, b.title);
    });

    return out;
  }, [mangaRows, query, filter, sortBy]);

  return (
    <div className="space-y-6">
      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <div className="rounded-xl border border-white/[0.07] bg-[#111824] p-4">
          <p className="tabular-nums text-2xl font-bold text-white">{stats.totalTracked}</p>
          <p className="mt-0.5 text-xs text-[#8d9fb6]">Em acompanhamento</p>
        </div>
        <div className="rounded-xl border border-white/[0.07] bg-[#111824] p-4">
          <p className="tabular-nums text-2xl font-bold text-[#eab56b]">{stats.withPending}</p>
          <p className="mt-0.5 text-xs text-[#8d9fb6]">Com capítulos pendentes</p>
        </div>
        <div className="rounded-xl border border-white/[0.07] bg-[#111824] p-4">
          <p className="tabular-nums text-2xl font-bold text-[#eab56b]">
            {stats.totalPendingChapters.toLocaleString('pt-BR')}
          </p>
          <p className="mt-0.5 text-xs text-[#8d9fb6]">Capítulos acumulados</p>
        </div>
        <div className="rounded-xl border border-white/[0.07] bg-[#111824] p-4">
          <p className="tabular-nums text-2xl font-bold text-[#43c9bf]">{stats.caughtUp}</p>
          <p className="mt-0.5 text-xs text-[#8d9fb6]">Em dia (não concluídas)</p>
        </div>
        <div className="rounded-xl border border-white/[0.07] bg-[#111824] p-4">
          <p className="tabular-nums text-2xl font-bold text-slate-300">{stats.hiatusOrPaused}</p>
          <p className="mt-0.5 text-xs text-[#8d9fb6]">Em hiato / pausadas</p>
        </div>
        <div className="rounded-xl border border-white/[0.07] bg-[#111824] p-4">
          <p className="tabular-nums text-2xl font-bold text-amber-300">{stats.staleOrUnconfirmed}</p>
          <p className="mt-0.5 text-xs text-[#8d9fb6]">Ref. ausente/antiga</p>
        </div>
      </div>

      {/* Controls */}
      <section className="space-y-4 rounded-2xl border border-white/[0.07] bg-[#111824] p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ['pending', `Pendências (${stats.withPending})`],
                ['caught_up', `Em dia (${stats.caughtUp})`],
                ['finished_pending', `Finalizadas pendentes (${stats.finishedPending})`],
                ['hiatus', `Hiato/Pausadas (${stats.hiatusOrPaused})`],
                ['stale_or_missing', `Sem ref. / desatualizada (${stats.staleOrUnconfirmed})`],
                ['all', `Todos mangás (${stats.totalTracked})`],
                ['animes', `Animes em exibição (${animeTrackingRows.length})`],
              ] as Array<[HubFilter, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setFilter(id)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  filter === id
                    ? 'bg-[#eab56b] text-[#140e06]'
                    : 'border border-white/10 bg-[#0b1019] text-[#9eb0c7] hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <button
            type="button"
            disabled={refreshing}
            onClick={async () => {
              setRefreshing(true);
              try {
                await onRefreshChapterSources();
              } finally {
                setRefreshing(false);
              }
            }}
            className="inline-flex items-center gap-2 rounded-lg border border-[#eab56b]/40 bg-[#eab56b]/15 px-3.5 py-2 text-xs font-semibold text-[#eab56b] transition hover:bg-[#eab56b]/25 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} aria-hidden="true" />
            {refreshing ? 'Verificando referências…' : 'Verificar lançamentos'}
          </button>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filtrar por título, autor ou gênero…"
            className="rounded-lg border border-white/10 bg-[#090d14] px-3.5 py-2 text-xs text-white placeholder-[#687991] outline-none focus:border-[#eab56b] sm:col-span-2"
          />

          <select
            aria-label="Ordenar acompanhamento"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as HubSort)}
            disabled={filter === 'animes'}
            className="rounded-lg border border-white/10 bg-[#090d14] px-3 py-2 text-xs text-white disabled:opacity-40"
          >
            <option value="pending_desc">Mais capítulos pendentes</option>
            <option value="updated">Atualização recente</option>
            <option value="score">Maior nota pessoal</option>
            <option value="confirmed">Maior total confirmado</option>
            <option value="progress">Mais capítulos lidos</option>
            <option value="title">Ordem alfabética</option>
          </select>
        </div>
      </section>

      {/* Tracking List */}
      {filter === 'animes' ? (
        <div className="space-y-3">
          {animeTrackingRows.length === 0 ? (
            <div className="rounded-2xl border border-white/[0.07] bg-[#111824] p-10 text-center text-sm text-[#8d9fb6]">
              Nenhum anime em andamento ou em exibição na coleção AniList.
            </div>
          ) : (
            animeTrackingRows.map(({ entry, title, model, pending }) => (
              <div
                key={entry.anilist_id}
                className="flex flex-col gap-4 rounded-xl border border-white/[0.07] bg-[#111824] p-4 sm:flex-row sm:items-center"
              >
                <button
                  type="button"
                  onClick={() => onOpenAnimeAniList(entry.anilist_id)}
                  className="flex min-w-0 flex-1 items-center gap-4 text-left"
                >
                  <div className="h-20 w-14 shrink-0 overflow-hidden rounded-lg border border-white/10">
                    <MediaImage src={resolveCoverUrl(entry.media)} alt={title} kind="anime" />
                  </div>
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <h3 className="truncate font-display text-sm font-semibold text-white">{title}</h3>
                      <span className="tabular-nums text-xs font-semibold text-[#43c9bf]">
                        {pending > 0
                          ? `${pending} ep. disponíveis`
                          : model.caughtUp
                            ? 'Em dia'
                            : 'Acompanhando'}
                      </span>
                    </div>
                    <p className="text-xs text-[#8d9fb6]">
                      {ANIME_STATUS_LABELS[entry.status || ''] || entry.status} ·{' '}
                      {publicationLabel(entry.media.status)}
                      {entry.media.nextAiringEpisode?.episode
                        ? ` · Próx. ep. ${entry.media.nextAiringEpisode.episode}`
                        : ''}
                    </p>
                    <ProgressBar model={model} unit="episódios" entryStatus={entry.status} />
                  </div>
                </button>
              </div>
            ))
          )}
        </div>
      ) : filteredMangaRows.length === 0 ? (
        <div className="rounded-2xl border border-white/[0.07] bg-[#111824] p-10 text-center text-sm text-[#8d9fb6]">
          Nenhuma obra encontrada neste recorte de acompanhamento.
        </div>
      ) : (
        <div className="space-y-3">
          {filteredMangaRows.map(({ entry, title, creatorsSummary, model, pendingCount, source }) => {
            const id = entry.media.id;
            const isEditing = editingId === id;
            const effectivePub = resolveEffectivePublicationStatus(entry.media, source);
            const badgeText =
              model.health === 'inconsistent'
                ? 'Divergência de referência'
                : pendingCount > 0
                  ? `${formatNum(pendingCount)} cap. pendentes`
                  : model.health === 'hiatus'
                    ? model.caughtUp
                      ? 'Em Hiato · Em dia'
                      : 'Em Hiato'
                    : model.caughtUp
                      ? 'Em dia · aguardando lançamento'
                      : model.note?.includes('abaixo do progresso registrado')
                        ? 'Ref. externa desatualizada'
                        : 'Sem total confirmado';

            return (
              <div
                key={id}
                className="flex flex-col gap-4 rounded-xl border border-white/[0.07] bg-[#111824] p-4"
              >
                <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
                  <button
                    type="button"
                    onClick={() => onOpenManga(id)}
                    className="flex min-w-0 flex-1 items-start gap-4 text-left focus-visible:outline-2 focus-visible:outline-[#eab56b]"
                  >
                    <div className="h-24 w-16 shrink-0 overflow-hidden rounded-lg border border-white/10 bg-[#0b1019]">
                      <MediaImage src={resolveCoverUrl(entry.media)} alt={title} />
                    </div>
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <h3 className="truncate font-display text-sm font-semibold text-white sm:text-base">
                          {title}
                        </h3>
                        <span
                          className={`inline-flex items-center gap-1 text-xs font-semibold ${
                            model.health === 'inconsistent'
                              ? 'text-rose-300'
                              : pendingCount > 0
                                ? 'text-[#eab56b]'
                                : model.health === 'hiatus'
                                  ? 'text-sky-300'
                                  : model.caughtUp
                                    ? 'text-[#43c9bf]'
                                    : 'text-amber-300'
                          }`}
                        >
                          {model.health === 'inconsistent' && <AlertTriangle className="h-3.5 w-3.5" />}
                          {model.caughtUp && model.health !== 'hiatus' && <Check className="h-3.5 w-3.5" />}
                          {model.health === 'hiatus' && <Clock className="h-3.5 w-3.5" />}
                          {pendingCount > 0 && <PauseCircle className="h-3.5 w-3.5" />}
                          {badgeText}
                        </span>
                      </div>

                      <p className="truncate text-xs text-[#8d9fb6]">
                        {classifyMangaOrigin(entry.media)} ·{' '}
                        {MANGA_STATUS_LABELS[entry.status || ''] || entry.status} ·{' '}
                        {publicationLabel(effectivePub)} · {creatorsSummary}
                      </p>

                      <ProgressBar
                        model={model}
                        unit="capítulos lidos"
                        entryStatus={entry.status}
                        publicationStatus={effectivePub}
                      />

                      <p className="tabular-nums text-[11px] text-[#7c8da5]">
                        {source?.checkedAt
                          ? `Última verificação: ${formatIsoDate(source.checkedAt)}`
                          : 'Sem verificação automática recente'}
                        {chapterRefs[String(id)] ? ` · Ref. manual: ${chapterRefs[String(id)]}` : ''}
                        {entry.score > 0 ? ` · Minha nota: ★ ${entry.score.toFixed(1)}` : ''}
                      </p>
                    </div>
                  </button>

                  <div className="flex shrink-0 items-center gap-2 self-end sm:self-center">
                    <button
                      type="button"
                      onClick={() => {
                        if (isEditing) {
                          setEditingId(null);
                        } else {
                          setEditingId(id);
                          setManualInput(
                            chapterRefs[String(id)]
                              ? String(chapterRefs[String(id)])
                              : model.total
                                ? String(model.total)
                                : '',
                          );
                        }
                      }}
                      className="rounded-lg border border-white/10 bg-[#0b1019] px-3 py-1.5 text-xs font-medium text-[#cbd5e1] transition hover:border-[#eab56b]/50 hover:text-white"
                    >
                      {isEditing ? 'Fechar' : 'Ajustar referência'}
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenManga(id)}
                      className="rounded-lg bg-[#172235] px-3 py-1.5 text-xs font-semibold text-[#eab56b] transition hover:bg-[#1e2c44]"
                    >
                      Abrir ficha
                    </button>
                  </div>
                </div>

                {isEditing && (
                  <div className="flex flex-wrap items-end gap-2 rounded-lg border border-white/[0.06] bg-[#0b1019] p-3">
                    <label className="flex-1 text-xs text-[#cbd5e1]">
                      Último capítulo publicado (referência manual para esta obra)
                      <input
                        type="number"
                        min={1}
                        max={99999}
                        value={manualInput}
                        onChange={(e) => setManualInput(e.target.value)}
                        className="tabular-nums mt-1 w-full rounded-lg border border-white/10 bg-[#090d14] px-3 py-1.5 text-xs text-white"
                      />
                    </label>
                    <button
                      type="button"
                      onClick={async () => {
                        const n = Number(manualInput);
                        await onSaveChapterRef(id, Number.isInteger(n) && n > 0 ? n : null);
                        setEditingId(null);
                      }}
                      className="rounded-lg bg-[#eab56b] px-3.5 py-1.5 text-xs font-bold text-[#140e06]"
                    >
                      Salvar
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
