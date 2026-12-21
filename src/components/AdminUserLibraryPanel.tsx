import { useMemo, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  ExternalLink,
  Film,
  Lock,
  Search,
  Tv,
  UserCheck,
} from 'lucide-react';
import { MediaImage } from '@/src/components/MediaImage';
import { buildSafeAniListProfileUrl } from '@/src/lib/cloud';
import {
  ANIME_STATUS_LABELS,
  MANGA_STATUS_LABELS,
  classifyWatchGroupKind,
  formatWatchProviderLabel,
  groupWatchEventsBySeries,
  resolveCoverUrl,
  resolveMediaTitle,
  resolveWatchGroupTitle,
} from '@/src/lib/mediaHelpers';
import type { AtlasAdminUserLibraryResponse, LibraryEntry } from '@/src/types/atlas';

interface AdminUserLibraryPanelProps {
  data: AtlasAdminUserLibraryResponse | null;
  loading: boolean;
  errorMsg: string;
  targetLabel?: string;
  onBack: () => void;
  onRetry?: () => void;
}

type LibraryTab = 'mangas' | 'animes' | 'streaming';
type StreamKindFilter = 'all' | 'anime' | 'series' | 'movie';

function formatSyncDatePt(iso?: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

function formatScore(score?: number | null): string | null {
  if (typeof score !== 'number' || !Number.isFinite(score) || score <= 0) return null;
  return score % 1 === 0 ? String(score) : score.toFixed(1);
}

function EntryCard({ entry, kind }: { entry: LibraryEntry; kind: 'manga' | 'anime' }) {
  const title = resolveMediaTitle(entry.media);
  const cover = resolveCoverUrl(entry.media);
  const statusMap = kind === 'anime' ? ANIME_STATUS_LABELS : MANGA_STATUS_LABELS;
  const statusLabel = (entry.status && statusMap[entry.status]) || entry.status || 'Sem status';
  const total = kind === 'anime' ? entry.media?.episodes : entry.media?.chapters;
  const unit = kind === 'anime' ? 'ep.' : 'cap.';
  const progressText =
    total && total > 0 ? `${entry.progress || 0}/${total} ${unit}` : `${entry.progress || 0} ${unit}`;
  const score = formatScore(entry.score);
  const anilistUrl =
    entry.anilist_id > 0
      ? `https://anilist.co/${kind === 'anime' ? 'anime' : 'manga'}/${entry.anilist_id}`
      : null;

  return (
    <article className="group flex flex-col overflow-hidden rounded-xl border border-white/[0.07] bg-[#0d1420]">
      <div className="relative aspect-[2/3] w-full overflow-hidden bg-[#090d14]">
        <MediaImage src={cover} alt={title} title={title} kind={kind} />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#090d14]/95 via-[#090d14]/50 to-transparent px-2.5 pb-2 pt-8">
          <span className="inline-block rounded bg-[#111824]/90 px-1.5 py-0.5 text-[10px] font-semibold text-[#d2dceb] ring-1 ring-white/10">
            {statusLabel}
          </span>
        </div>
        {score && (
          <span className="absolute right-2 top-2 rounded bg-[#090d14]/85 px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-[#eab56b] ring-1 ring-[#eab56b]/35">
            {score}
          </span>
        )}
      </div>

      <div className="flex flex-1 flex-col gap-1 p-2.5">
        <h4 className="line-clamp-2 text-xs font-semibold leading-snug text-white">{title}</h4>
        <div className="mt-auto flex items-center justify-between gap-2 pt-1 text-[11px] text-[#8d9fb6]">
          <span className="tabular-nums">{progressText}</span>
          {anilistUrl && (
            <a
              href={anilistUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-0.5 text-[10px] font-medium text-[#70c4ff] hover:underline"
              aria-label={`Abrir ${title} no AniList`}
            >
              AniList
              <ExternalLink className="h-2.5 w-2.5" aria-hidden="true" />
            </a>
          )}
        </div>
      </div>
    </article>
  );
}

export function AdminUserLibraryPanel({
  data,
  loading,
  errorMsg,
  targetLabel,
  onBack,
  onRetry,
}: AdminUserLibraryPanelProps) {
  const [tab, setTab] = useState<LibraryTab>(() => {
    if (data) {
      if (data.mangas.length > 0) return 'mangas';
      if (data.animes.length > 0) return 'animes';
      if (data.watchEvents.length > 0) return 'streaming';
    }
    return 'mangas';
  });
  const [search, setSearch] = useState('');
  const [providerFilter, setProviderFilter] = useState('all');
  const [kindFilter, setKindFilter] = useState<StreamKindFilter>('all');

  const activeTab: LibraryTab = useMemo(() => {
    if (!data) return tab;
    if (tab === 'mangas' && data.mangas.length === 0) {
      if (data.animes.length > 0) return 'animes';
      if (data.watchEvents.length > 0) return 'streaming';
    }
    if (tab === 'animes' && data.animes.length === 0) {
      if (data.mangas.length > 0) return 'mangas';
      if (data.watchEvents.length > 0) return 'streaming';
    }
    if (tab === 'streaming' && data.watchEvents.length === 0) {
      if (data.mangas.length > 0) return 'mangas';
      if (data.animes.length > 0) return 'animes';
    }
    return tab;
  }, [data, tab]);

  const watchGroups = useMemo(() => {
    if (!data?.watchEvents.length) return [];
    const grouped = groupWatchEventsBySeries(data.watchEvents);
    return grouped
      .map((group) => {
        const providers = Array.from(
          new Set(
            group.rows.map((r) => {
              const p = (r.provider || 'crunchyroll').trim().toLowerCase();
              return p === 'hbo' ? 'max' : p;
            }),
          ),
        ).sort((a, b) => a.localeCompare(b));
        const kind = classifyWatchGroupKind(group, data.animes, {}, {}, {});
        const title = resolveWatchGroupTitle(group, undefined, undefined, undefined, {});
        const thumb = group.rows.find((r) => r.thumbnail)?.thumbnail || null;
        return {
          group,
          title,
          providers,
          kind,
          thumb,
        };
      })
      .sort((a, b) => String(b.group.latestDate || '').localeCompare(String(a.group.latestDate || '')));
  }, [data]);

  const streamingProviders = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const item of watchGroups) {
      for (const p of item.providers) {
        counts[p] = (counts[p] || 0) + 1;
      }
    }
    return Object.entries(counts).sort((a, b) => b[1] - a[1]);
  }, [watchGroups]);

  const query = search.trim().toLowerCase();

  const filteredMangas = useMemo(() => {
    const list = data?.mangas || [];
    const sorted = [...list].sort((a, b) =>
      resolveMediaTitle(a.media).localeCompare(resolveMediaTitle(b.media)),
    );
    if (!query) return sorted;
    return sorted.filter((entry) => resolveMediaTitle(entry.media).toLowerCase().includes(query));
  }, [data?.mangas, query]);

  const filteredAnimes = useMemo(() => {
    const list = data?.animes || [];
    const sorted = [...list].sort((a, b) =>
      resolveMediaTitle(a.media).localeCompare(resolveMediaTitle(b.media)),
    );
    if (!query) return sorted;
    return sorted.filter((entry) => resolveMediaTitle(entry.media).toLowerCase().includes(query));
  }, [data?.animes, query]);

  const filteredGroups = useMemo(() => {
    return watchGroups.filter((item) => {
      if (kindFilter !== 'all' && item.kind !== kindFilter) return false;
      if (providerFilter !== 'all' && !item.providers.includes(providerFilter)) return false;
      if (query && !item.title.toLowerCase().includes(query)) return false;
      return true;
    });
  }, [watchGroups, kindFilter, providerFilter, query]);

  const anilistUrl = data ? buildSafeAniListProfileUrl(data.user.anilistUsername) : null;
  const displayName = data?.user.display_name || data?.user.email || targetLabel || 'Usuário';
  const lastMangaSync = formatSyncDatePt(data?.lastSync.manga);
  const lastAnimeSync = formatSyncDatePt(data?.lastSync.anime);

  return (
    <div className="space-y-5">
      {/* Top navigation & read-only banner */}
      <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#43c9bf]/30 bg-[#111824] p-5">
        <div className="flex min-w-0 items-start gap-3">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-white/10 bg-[#0b1019] px-3 text-xs font-semibold text-[#e2e8f0] hover:border-[#eab56b]/50"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Voltar
          </button>

          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="truncate font-display text-base font-semibold text-white">
                Biblioteca de {displayName}
              </h2>
              <span className="inline-flex items-center gap-1 rounded bg-[#43c9bf]/15 px-2 py-0.5 text-[10px] font-semibold text-[#43c9bf] ring-1 ring-[#43c9bf]/30">
                <Lock className="h-3 w-3" aria-hidden="true" />
                Somente leitura
              </span>
            </div>
            {data?.user.email && (
              <p className="mt-0.5 truncate text-xs text-[#9eb0c7]">{data.user.email}</p>
            )}
          </div>
        </div>

        {anilistUrl && data?.user.anilistUsername && (
          <a
            href={anilistUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#3db4f2]/35 bg-[#3db4f2]/10 px-3 py-2 text-xs font-semibold text-[#70c4ff] hover:bg-[#3db4f2]/20"
          >
            <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
            Perfil AniList ({data.user.anilistUsername})
            <ExternalLink className="h-3 w-3" aria-hidden="true" />
          </a>
        )}
      </section>

      {loading && (
        <div className="rounded-2xl border border-white/[0.07] bg-[#111824] p-10 text-center text-xs text-[#9eb0c7]">
          Carregando biblioteca do usuário…
        </div>
      )}

      {!loading && errorMsg && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200"
        >
          <span>{errorMsg}</span>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="rounded-lg border border-rose-400/30 bg-rose-500/20 px-3 py-1 font-semibold text-rose-100 hover:bg-rose-500/30"
            >
              Tentar novamente
            </button>
          )}
        </div>
      )}

      {!loading && !errorMsg && data && (
        <>
          {/* Summary KPIs */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-xl border border-white/10 bg-[#111824] p-4">
              <p className="tabular-nums text-2xl font-bold text-[#eab56b]">
                {data.summary.mangaCount}
              </p>
              <p className="mt-0.5 text-xs text-[#8d9fb6]">
                Mangás (AniList)
                {lastMangaSync ? ` · sinc. ${lastMangaSync}` : ''}
              </p>
            </div>
            <div className="rounded-xl border border-white/10 bg-[#111824] p-4">
              <p className="tabular-nums text-2xl font-bold text-[#70c4ff]">
                {data.summary.animeCount}
              </p>
              <p className="mt-0.5 text-xs text-[#8d9fb6]">
                Animes (AniList)
                {lastAnimeSync ? ` · sinc. ${lastAnimeSync}` : ''}
              </p>
            </div>
            <div className="rounded-xl border border-white/10 bg-[#111824] p-4">
              <p className="tabular-nums text-2xl font-bold text-[#43c9bf]">
                {watchGroups.length}
              </p>
              <p className="mt-0.5 text-xs text-[#8d9fb6]">Títulos de streaming</p>
            </div>
            <div className="rounded-xl border border-white/10 bg-[#111824] p-4">
              <p className="tabular-nums text-2xl font-bold text-white">
                {data.summary.watchEventCount}
              </p>
              <p className="mt-0.5 text-xs text-[#8d9fb6]">Reproduções importadas</p>
            </div>
          </div>

          {(data.truncated.library || data.truncated.watchEvents) && (
            <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
              Exibindo até 5.000 registros por categoria para manter a consulta rápida.
            </p>
          )}

          {/* Tabs + search */}
          <section className="space-y-3 rounded-xl border border-white/[0.07] bg-[#111824] p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setTab('mangas')}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                    activeTab === 'mangas'
                      ? 'border-[#eab56b]/60 bg-[#eab56b]/15 text-[#eab56b]'
                      : 'border-white/10 bg-[#0b1019] text-[#cbd5e1] hover:border-white/25'
                  }`}
                >
                  <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                  Mangás ({data.mangas.length})
                </button>
                <button
                  type="button"
                  onClick={() => setTab('animes')}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                    activeTab === 'animes'
                      ? 'border-[#70c4ff]/60 bg-[#3db4f2]/15 text-[#70c4ff]'
                      : 'border-white/10 bg-[#0b1019] text-[#cbd5e1] hover:border-white/25'
                  }`}
                >
                  <Film className="h-3.5 w-3.5" aria-hidden="true" />
                  Animes AniList ({data.animes.length})
                </button>
                <button
                  type="button"
                  onClick={() => setTab('streaming')}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                    activeTab === 'streaming'
                      ? 'border-[#43c9bf]/60 bg-[#43c9bf]/15 text-[#43c9bf]'
                      : 'border-white/10 bg-[#0b1019] text-[#cbd5e1] hover:border-white/25'
                  }`}
                >
                  <Tv className="h-3.5 w-3.5" aria-hidden="true" />
                  Streamings ({watchGroups.length})
                </button>
              </div>

              <div className="relative min-w-[200px] flex-1 sm:max-w-xs">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748b]"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filtrar títulos desta biblioteca…"
                  className="w-full rounded-lg border border-white/10 bg-[#090d14] py-1.5 pl-9 pr-3 text-xs text-white placeholder:text-[#64748b]"
                />
              </div>
            </div>

            {activeTab === 'streaming' && streamingProviders.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 border-t border-white/[0.06] pt-3">
                <select
                  aria-label="Filtrar por tipo de obra no streaming"
                  value={kindFilter}
                  onChange={(e) => setKindFilter(e.target.value as StreamKindFilter)}
                  className="rounded-lg border border-white/10 bg-[#090d14] px-2.5 py-1 text-xs text-white"
                >
                  <option value="all">Todos os tipos</option>
                  <option value="anime">Animes</option>
                  <option value="series">Séries</option>
                  <option value="movie">Filmes</option>
                </select>

                <button
                  type="button"
                  onClick={() => setProviderFilter('all')}
                  className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition ${
                    providerFilter === 'all'
                      ? 'border-[#43c9bf]/60 bg-[#43c9bf]/15 text-[#43c9bf]'
                      : 'border-white/10 bg-[#090d14] text-[#9eb0c7] hover:border-white/25'
                  }`}
                >
                  Todas as plataformas ({watchGroups.length})
                </button>
                {streamingProviders.map(([prov, count]) => (
                  <button
                    key={prov}
                    type="button"
                    onClick={() => setProviderFilter(prov)}
                    className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition ${
                      providerFilter === prov
                        ? 'border-[#43c9bf]/60 bg-[#43c9bf]/15 text-[#43c9bf]'
                        : 'border-white/10 bg-[#090d14] text-[#9eb0c7] hover:border-white/25'
                    }`}
                  >
                    {formatWatchProviderLabel(prov)} ({count})
                  </button>
                ))}
              </div>
            )}
          </section>

          {/* Content grid */}
          {activeTab === 'mangas' &&
            (filteredMangas.length === 0 ? (
              <div className="rounded-2xl border border-white/[0.07] bg-[#111824] p-10 text-center text-xs text-[#8d9fb6]">
                {data.mangas.length === 0
                  ? 'Este usuário ainda não importou mangás do AniList.'
                  : 'Nenhum mangá encontrado com este filtro.'}
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
                {filteredMangas.map((entry) => (
                  <EntryCard key={`m-${entry.anilist_id}`} entry={entry} kind="manga" />
                ))}
              </div>
            ))}

          {activeTab === 'animes' &&
            (filteredAnimes.length === 0 ? (
              <div className="rounded-2xl border border-white/[0.07] bg-[#111824] p-10 text-center text-xs text-[#8d9fb6]">
                {data.animes.length === 0
                  ? 'Este usuário ainda não importou animes do AniList.'
                  : 'Nenhum anime encontrado com este filtro.'}
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
                {filteredAnimes.map((entry) => (
                  <EntryCard key={`a-${entry.anilist_id}`} entry={entry} kind="anime" />
                ))}
              </div>
            ))}

          {activeTab === 'streaming' &&
            (filteredGroups.length === 0 ? (
              <div className="rounded-2xl border border-white/[0.07] bg-[#111824] p-10 text-center text-xs text-[#8d9fb6]">
                {watchGroups.length === 0
                  ? 'Este usuário ainda não importou histórico de streamings.'
                  : 'Nenhum título encontrado com este filtro.'}
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {filteredGroups.map(({ group, title, providers, kind, thumb }) => {
                  const kindLabel =
                    kind === 'movie' ? 'Filme' : kind === 'series' ? 'Série' : 'Anime';
                  const latest = formatSyncDatePt(group.latestDate);
                  return (
                    <article
                      key={group.id}
                      className="flex items-start gap-3 rounded-xl border border-white/[0.07] bg-[#0d1420] p-3"
                    >
                      <div className="h-20 w-14 shrink-0 overflow-hidden rounded-lg bg-[#090d14]">
                        <MediaImage src={thumb} alt={title} title={title} kind="anime" />
                      </div>
                      <div className="min-w-0 flex-1 space-y-1">
                        <h4 className="line-clamp-2 text-xs font-semibold text-white">{title}</h4>
                        <p className="text-[11px] text-[#8d9fb6]">
                          {kindLabel}
                          {kind !== 'movie' && group.uniqueEpisodeCount > 0
                            ? ` · ${group.uniqueEpisodeCount} ep.`
                            : ''}
                          {latest ? ` · ${latest}` : ''}
                        </p>
                        <div className="flex flex-wrap gap-1 pt-0.5">
                          {providers.map((prov) => (
                            <span
                              key={prov}
                              className="rounded bg-[#192231] px-1.5 py-0.5 text-[10px] font-medium text-[#cbd5e1] ring-1 ring-white/10"
                            >
                              {formatWatchProviderLabel(prov)}
                            </span>
                          ))}
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            ))}
        </>
      )}
    </div>
  );
}
