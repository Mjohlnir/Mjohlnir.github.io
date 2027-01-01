import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BookmarkCheck,
  BookmarkPlus,
  Building2,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  Clock,
  Loader2,
  RefreshCw,
  Search,
} from 'lucide-react';
import { MediaImage } from '@/src/components/MediaImage';
import { fetchSeasonalUpcomingAnime } from '@/src/lib/anilist';
import {
  formatMediaFormatLabel,
  resolveCoverUrl,
  resolveMediaTitle,
  stripHtml,
  translateGenre,
} from '@/src/lib/mediaHelpers';
import {
  ANIME_SEASONS,
  formatCountdownToPremiere,
  formatReleaseDateShort,
  getCurrentAnimeSeason,
  getNextAnimeSeason,
  getPremiereTimestampMs,
  readUpcomingQueue,
  writeUpcomingQueue,
  type AnimeSeason,
  type UpcomingQueueItem,
} from '@/src/lib/upcoming';
import type { AniListMedia, LibraryEntry } from '@/src/types/atlas';

interface UpcomingReleasesViewProps {
  userId?: string | null;
  animeEntries?: LibraryEntry[];
  aliases?: Record<string, string>;
  onOpenAnime: (id: number, discoverMedia?: AniListMedia) => void;
  onOpenStudio?: (studioName: string) => void;
  onNotify?: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

export default function UpcomingReleasesView({
  userId,
  animeEntries = [],
  aliases = {},
  onOpenAnime,
  onOpenStudio,
  onNotify,
}: UpcomingReleasesViewProps) {
  const initialSeason = useMemo(() => getCurrentAnimeSeason(), []);
  const [season, setSeason] = useState<AnimeSeason>(initialSeason.season);
  const [year, setYear] = useState<number>(initialSeason.year);
  const [onlyFuture, setOnlyFuture] = useState<boolean>(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [items, setItems] = useState<AniListMedia[]>([]);
  const [page, setPage] = useState(1);
  const [hasNextPage, setHasNextPage] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [queue, setQueue] = useState<UpcomingQueueItem[]>(() => readUpcomingQueue(userId));
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    setQueue(readUpcomingQueue(userId));
  }, [userId]);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  const loadSeason = useCallback(
    async (targetSeason: AnimeSeason, targetYear: number, targetPage: number, skipCache = false) => {
      setLoading(true);
      setError('');
      try {
        const res = await fetchSeasonalUpcomingAnime(targetSeason, targetYear, {
          page: targetPage,
          perPage: 24,
          onlyFuture,
          skipCache,
        });
        setItems((prev) => (targetPage === 1 ? res.items : [...prev, ...res.items.filter((m) => !prev.some((p) => p.id === m.id))]));
        setHasNextPage(res.hasNextPage);
        setPage(targetPage);
      } catch {
        setError('Não foi possível carregar os lançamentos sazonais agora.');
        if (targetPage === 1) setItems([]);
      } finally {
        setLoading(false);
      }
    },
    [onlyFuture],
  );

  useEffect(() => {
    void loadSeason(season, year, 1, false);
  }, [season, year, onlyFuture, loadSeason]);

  const queueIds = useMemo(() => new Set(queue.map((q) => q.anilistId)), [queue]);
  const ownedIds = useMemo(() => new Set(animeEntries.map((e) => e.anilist_id)), [animeEntries]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return items;
    return items.filter((m) => {
      const title = resolveMediaTitle(m, aliases).toLowerCase();
      const studio = (m.studios?.nodes || []).map((s) => s.name.toLowerCase()).join(' ');
      const genres = (m.genres || []).map((g) => translateGenre(g).toLowerCase()).join(' ');
      return title.includes(q) || studio.includes(q) || genres.includes(q);
    });
  }, [items, searchQuery, aliases]);

  const toggleQueue = (media: AniListMedia) => {
    const title = resolveMediaTitle(media, aliases);
    const exists = queueIds.has(media.id);
    const next = exists
      ? queue.filter((q) => q.anilistId !== media.id)
      : [
          {
            anilistId: media.id,
            title,
            coverUrl: resolveCoverUrl(media),
            season,
            seasonYear: year,
            startDateMs: getPremiereTimestampMs(media),
            studio: media.studios?.nodes?.[0]?.name || null,
            addedAt: Date.now(),
          },
          ...queue,
        ];
    setQueue(next);
    writeUpcomingQueue(userId, next);
    onNotify?.(
      exists ? `Removido da fila: ${title}.` : `Adicionado à fila: ${title}.`,
      exists ? 'info' : 'success',
    );
  };

  const handleJumpNextSeason = () => {
    const next = getNextAnimeSeason(season, year);
    setSeason(next.season);
    setYear(next.year);
  };

  return (
    <div className="space-y-5" data-section="upcoming-releases">
      {/* Season / Year Filter Bar */}
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/[0.08] bg-[#111824] p-4">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap gap-1 rounded-xl border border-white/[0.08] bg-[#0b1019] p-1">
            {ANIME_SEASONS.map((s) => {
              const active = season === s.key;
              return (
                <button
                  key={s.key}
                  type="button"
                  onClick={() => setSeason(s.key)}
                  className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
                    active ? 'bg-[#eab56b] text-[#0b1019]' : 'text-[#9eb0c7] hover:text-white'
                  }`}
                >
                  {s.label}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-1 rounded-xl border border-white/[0.08] bg-[#0b1019] px-1.5 py-1">
            <button
              type="button"
              aria-label="Ano anterior"
              onClick={() => setYear((y) => y - 1)}
              className="rounded-md p-1 text-[#9eb0c7] hover:bg-white/10 hover:text-white"
            >
              <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <span className="min-w-[3.2rem] text-center text-xs font-bold tabular-nums text-white">
              {year}
            </span>
            <button
              type="button"
              aria-label="Próximo ano"
              onClick={() => setYear((y) => y + 1)}
              className="rounded-md p-1 text-[#9eb0c7] hover:bg-white/10 hover:text-white"
            >
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          <button
            type="button"
            onClick={handleJumpNextSeason}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/12 bg-[#0b1019] px-3 py-1.5 text-xs font-medium text-[#cbd5e1] transition hover:border-[#eab56b]/60 hover:text-[#eab56b]"
          >
            <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
            Próxima temporada
          </button>

          <button
            type="button"
            aria-pressed={onlyFuture}
            onClick={() => setOnlyFuture((v) => !v)}
            className={`rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
              onlyFuture
                ? 'border-[#43c9bf]/50 bg-[#43c9bf]/15 text-[#43c9bf]'
                : 'border-white/12 bg-[#0b1019] text-[#9eb0c7] hover:text-white'
            }`}
          >
            {onlyFuture ? 'Só futuros' : 'Toda a temporada'}
          </button>
        </div>

        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          <div className="relative min-w-0 flex-1 sm:w-48 sm:flex-none">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#8d9fb6]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filtrar título ou estúdio..."
              className="w-full rounded-lg border border-white/12 bg-[#0b1019] py-2 pl-8 pr-2.5 text-xs text-white outline-none placeholder:text-[#6f8096] focus:border-white/30 sm:py-1.5"
            />
          </div>
          {queue.length > 0 && (
            <span className="rounded-lg border border-emerald-400/35 bg-emerald-500/10 px-2.5 py-1.5 text-xs font-semibold tabular-nums text-emerald-200">
              Fila: {queue.length}
            </span>
          )}
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadSeason(season, year, 1, true)}
            aria-label="Recarregar lançamentos"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-white/12 bg-[#0b1019] text-xs font-medium text-[#cbd5e1] transition hover:border-white/30 disabled:opacity-50 sm:h-8 sm:w-8"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          </button>
        </div>
      </section>

      {/* Queue Strip (when user has queued upcoming shows) */}
      {queue.length > 0 && (
        <section
          data-section="upcoming-queue"
          className="rounded-2xl border border-emerald-400/20 bg-[#0f1722] p-4"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-emerald-200">
              <BookmarkCheck className="h-3.5 w-3.5" aria-hidden="true" />
              Na minha fila ({queue.length})
            </h2>
          </div>
          <div className="mt-3 flex gap-2.5 overflow-x-auto pb-1">
            {queue.slice(0, 12).map((item) => {
              const cd = formatCountdownToPremiere(item.startDateMs ?? null, nowMs);
              return (
                <button
                  key={item.anilistId}
                  type="button"
                  onClick={() => onOpenAnime(item.anilistId)}
                  className="flex w-52 shrink-0 items-center gap-2.5 rounded-xl border border-white/10 bg-[#0b1019] p-2 text-left transition hover:border-emerald-400/50"
                >
                  <div className="aspect-[2/3] w-9 shrink-0 overflow-hidden rounded-md bg-[#090d14]">
                    <MediaImage src={item.coverUrl || ''} alt={item.title} title={item.title} kind="anime" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[11px] font-semibold text-white">{item.title}</p>
                    <p className="truncate text-[10px] text-[#eab56b]">{cd.label}</p>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Results Grid */}
      {loading && items.length === 0 ? (
        <div className="flex items-center justify-center gap-2 rounded-2xl border border-white/[0.08] bg-[#111824] py-16 text-xs text-[#9eb0c7]">
          <Loader2 className="h-4 w-4 animate-spin text-[#eab56b]" aria-hidden="true" />
          Carregando lançamentos da temporada...
        </div>
      ) : error ? (
        <div className="rounded-2xl border border-rose-400/30 bg-rose-500/10 p-6 text-center text-xs text-rose-100">
          {error}
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-white/12 bg-[#111824] p-10 text-center text-xs text-[#8d9fb6]">
          Nenhum resultado encontrado.
        </div>
      ) : (
        <>
          <div
            data-section="upcoming-grid"
            className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3"
          >
            {filteredItems.map((media) => {
              const title = resolveMediaTitle(media, aliases);
              const cover = resolveCoverUrl(media);
              const studio = media.studios?.nodes?.[0]?.name || '';
              const synopsis = stripHtml(media.description || '');
              const premiereMs = getPremiereTimestampMs(media);
              const countdown = formatCountdownToPremiere(premiereMs, nowMs, media.status);
              const releaseDate = formatReleaseDateShort(media);
              const inQueue = queueIds.has(media.id);
              const inCollection = ownedIds.has(media.id);

              return (
                <article
                  key={media.id}
                  data-upcoming-card={media.id}
                  className="flex gap-3.5 overflow-hidden rounded-2xl border border-white/[0.08] bg-[#111824] p-3.5 transition hover:border-[#eab56b]/45"
                >
                  <button
                    type="button"
                    onClick={() => onOpenAnime(media.id, media)}
                    className="aspect-[2/3] w-24 shrink-0 overflow-hidden rounded-xl border border-white/10 bg-[#090d14] sm:w-28"
                    aria-label={`Abrir dossiê de ${title}`}
                  >
                    <MediaImage src={cover} alt={title} title={title} kind="anime" />
                  </button>

                  <div className="flex min-w-0 flex-1 flex-col gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${
                            countdown.tone === 'soon'
                              ? 'border-[#eab56b]/55 bg-[#eab56b]/20 text-[#f6cc86]'
                              : countdown.tone === 'upcoming'
                                ? 'border-sky-400/40 bg-sky-500/15 text-sky-200'
                                : countdown.tone === 'airing'
                                  ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200'
                                  : 'border-white/12 bg-white/[0.05] text-[#9eb0c7]'
                          }`}
                        >
                          <Clock className="h-2.5 w-2.5" aria-hidden="true" />
                          {countdown.label}
                        </span>
                        {media.format && (
                          <span className="rounded border border-white/10 bg-[#0b1019] px-1.5 py-0.5 text-[10px] text-[#9eb0c7]">
                            {formatMediaFormatLabel(media.format)}
                          </span>
                        )}
                        <span className="text-[10px] text-[#7c8da5]">{releaseDate}</span>
                      </div>

                      <button
                        type="button"
                        onClick={() => onOpenAnime(media.id, media)}
                        className="mt-1.5 block text-left"
                      >
                        <h3 className="line-clamp-2 text-sm font-semibold leading-snug text-white hover:text-[#eab56b]">
                          {title}
                        </h3>
                      </button>

                      {studio && (
                        <div className="mt-1 flex items-center gap-1 text-[11px] text-[#9eb0c7]">
                          <Building2 className="h-3 w-3 shrink-0 text-[#43c9bf]" aria-hidden="true" />
                          {onOpenStudio ? (
                            <button
                              type="button"
                              onClick={() => onOpenStudio(studio)}
                              className="truncate hover:text-[#43c9bf] hover:underline"
                            >
                              {studio}
                            </button>
                          ) : (
                            <span className="truncate">{studio}</span>
                          )}
                        </div>
                      )}
                    </div>

                    <p className="line-clamp-3 text-xs leading-relaxed text-[#9eb0c7]">
                      {synopsis || 'Sinopse ainda não divulgada.'}
                    </p>

                    {media.genres && media.genres.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {media.genres.slice(0, 3).map((g) => (
                          <span
                            key={g}
                            className="rounded border border-white/[0.08] bg-[#0b1019] px-1.5 py-0.5 text-[10px] text-[#8d9fb6]"
                          >
                            {translateGenre(g)}
                          </span>
                        ))}
                      </div>
                    )}

                    <div className="mt-auto flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => toggleQueue(media)}
                        className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition ${
                          inQueue || inCollection
                            ? 'border-emerald-400/45 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25'
                            : 'border-[#eab56b]/55 bg-[#eab56b]/15 text-[#eab56b] hover:bg-[#eab56b]/25'
                        }`}
                      >
                        {inQueue || inCollection ? (
                          <>
                            <BookmarkCheck className="h-3.5 w-3.5" aria-hidden="true" />
                            {inCollection ? 'Na coleção' : 'Na fila'}
                          </>
                        ) : (
                          <>
                            <BookmarkPlus className="h-3.5 w-3.5" aria-hidden="true" />
                            Adicionar à fila
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenAnime(media.id, media)}
                        className="rounded-lg border border-white/12 bg-[#0b1019] px-2.5 py-1.5 text-[11px] font-medium text-[#cbd5e1] transition hover:border-white/30 hover:text-white"
                      >
                        Dossiê
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>

          {hasNextPage && (
            <div className="flex justify-center pt-2">
              <button
                type="button"
                disabled={loading}
                onClick={() => void loadSeason(season, year, page + 1, false)}
                className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-[#111824] px-5 py-2 text-xs font-semibold text-white transition hover:border-[#eab56b]/60 disabled:opacity-50"
              >
                {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                Carregar mais
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
