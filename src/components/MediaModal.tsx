import { useEffect, useMemo, useState } from 'react';
import { ExternalLink, X } from 'lucide-react';
import { MediaImage } from '@/src/components/MediaImage';
import { ProgressBar } from '@/src/components/ProgressBar';
import { readCachedAnimeExternalMeta } from '@/src/lib/anilist';
import { loadSavedJellyfinSession, readJellyfinCatalogCache } from '@/src/lib/jellyfin';
import { loadSavedPlexSession } from '@/src/lib/plex';
import {
  ANIME_STATUS_LABELS,
  buildAniListAnimeExternalLinks,
  buildAnimeSeasonWatchLinks,
  buildWatchEpisodeLinks,
  buildWatchGroupExternalLinks,
  compareWatchEventsByDayAndEpisode,
  computeMean,
  CRITICAL_DIMENSIONS,
  findJellyfinCatalogMatch,
  formatIsoDate,
  formatWatchProviderLabel,
  MANGA_STATUS_LABELS,
  normalizeCriticalDimensions,
  publicationLabel,
  resolveCoverUrl,
  resolveCreators,
  resolveEffectivePublicationStatus,
  resolveMediaTitle,
  resolveWatchGroupTitle,
} from '@/src/lib/mediaHelpers';
import { computeAnimeWatchProgress, computeMangaProgress, computeProgress, publishedAnimeCount } from '@/src/lib/progress';
import { readCachedTmdbDossier, resolveEffectiveSeriesMetadata } from '@/src/lib/tmdb';
import type {
  AnimeSeriesGroup,
  AnimeSeriesMetadata,
  ChapterReference,
  LibraryEntry,
  MediaType,
  TmdbCoverCacheItem,
  TmdbMediaType,
  TmdbSummaryItem,
  WatchMediaKind,
} from '@/src/types/atlas';

export type ModalTarget =
  | { kind: 'anilist'; mediaType: MediaType; entry: LibraryEntry }
  | { kind: 'crunchyroll'; group: AnimeSeriesGroup }
  | { kind: 'tmdb'; mediaType: TmdbMediaType; tmdbId: number; preview?: TmdbSummaryItem };

interface MediaModalProps {
  target: ModalTarget | null;
  watchGroupKind?: WatchMediaKind;
  aliases: Record<string, string>;
  ratings: Record<string, Record<string, number>>;
  chapterRefs: Record<string, number>;
  chapterSources: Record<string, ChapterReference>;
  animeMetadata: Record<string, AnimeSeriesMetadata>;
  tmdbCoverCache?: Record<string, TmdbCoverCacheItem>;
  onClose: () => void;
  onSaveAlias: (id: number, alias: string) => Promise<void>;
  onSaveRating: (mediaType: MediaType, id: number, dimensions: Record<string, number>) => Promise<void>;
  onSaveChapterRef: (id: number, count: number | null) => Promise<void>;
  onRefreshChapters: () => Promise<void>;
  onToggleCrunchyCompleted: (group: AnimeSeriesGroup) => Promise<void>;
  onOpenDossier: (target: ModalTarget) => void;
}

export function MediaModal({
  target,
  watchGroupKind,
  aliases,
  ratings,
  chapterRefs,
  chapterSources,
  animeMetadata,
  tmdbCoverCache,
  onClose,
  onSaveAlias,
  onSaveRating,
  onSaveChapterRef,
  onRefreshChapters,
  onToggleCrunchyCompleted,
  onOpenDossier,
}: MediaModalProps) {
  const [aliasInput, setAliasInput] = useState('');
  const [dimValues, setDimValues] = useState<Record<string, string>>({});
  const [chapterInput, setChapterInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const jellyfinServerUrl = useMemo(() => loadSavedJellyfinSession()?.serverUrl || null, []);
  const plexServerUrl = useMemo(() => loadSavedPlexSession()?.serverUrl || null, []);

  useEffect(() => {
    setFeedback('');
    if (!target) return;

    if (target.kind === 'anilist') {
      const id = String(target.entry.media.id);
      setAliasInput(aliases[id] || '');
      const existing = normalizeCriticalDimensions(ratings[id]);
      const mapped: Record<string, string> = {};
      for (const dim of CRITICAL_DIMENSIONS) {
        mapped[dim] = existing[dim] !== undefined ? String(existing[dim]) : '';
      }
      setDimValues(mapped);
      setChapterInput(chapterRefs[id] ? String(chapterRefs[id]) : '');
    }
  }, [target, aliases, ratings, chapterRefs]);

  useEffect(() => {
    if (!target) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [target, onClose]);

  if (!target || target.kind === 'tmdb') return null;

  if (target.kind === 'crunchyroll') {
    const { group } = target;
    const meta = animeMetadata[group.id];
    const resolvedTitle = resolveWatchGroupTitle(group, meta, null, null, aliases);
    const isCompleted = meta?.userStatus === 'COMPLETED';
    const effectiveKind: WatchMediaKind =
      watchGroupKind ??
      (group.rows.some((r) => r.media_kind === 'movie')
        ? 'movie'
        : group.rows.some((r) => r.media_kind === 'series')
          ? 'series'
          : 'anime');
    const isNonAnime = effectiveKind === 'series' || effectiveKind === 'movie';
    const tmdbCached = effectiveKind === 'series' ? tmdbCoverCache?.[group.id] : undefined;
    const tmdbId = meta?.tmdbId ?? (!tmdbCached?.unmatched ? tmdbCached?.id : undefined);
    const localDossier =
      effectiveKind === 'series' && tmdbId ? readCachedTmdbDossier('tv', tmdbId) : null;
    const effectiveMeta =
      effectiveKind === 'series'
        ? resolveEffectiveSeriesMetadata(group.rows, meta, localDossier, tmdbCached)
        : meta;
    const model = computeAnimeWatchProgress(group.rows, effectiveMeta);
    const uniqueProviderLabels = [
      ...new Set(group.rows.map((r) => formatWatchProviderLabel(r.provider))),
    ];
    const providerLabelText = uniqueProviderLabels.join(' & ').toUpperCase();
    const headerEyebrow =
      effectiveKind === 'movie'
        ? `FILME · ${providerLabelText}`
        : effectiveKind === 'series'
          ? `SÉRIE · ${providerLabelText}`
          : `ANIME · ${providerLabelText}`;
    const watchExternalLinks = buildWatchGroupExternalLinks({
      group,
      resolvedTitle,
      jellyfinServerUrl,
      plexServerUrl,
    });
    const seasonWatchLinks = !isNonAnime
      ? buildAnimeSeasonWatchLinks({
          group,
          resolvedTitle,
          jellyfinServerUrl,
          plexServerUrl,
        })
      : [];

    return (
      <div
        role="dialog"
        aria-modal="true"
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
      >
        <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-white/10 bg-[#111824] p-6 shadow-2xl">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p
                className={`text-xs font-semibold tracking-wider ${
                  isNonAnime ? 'text-violet-300' : 'text-[#43c9bf]'
                }`}
              >
                {headerEyebrow}
              </p>
              <h2 className="mt-1 font-display text-2xl font-bold text-white">{resolvedTitle}</h2>
            </div>
            <button
              type="button"
              aria-label="Fechar"
              onClick={onClose}
              className="rounded-lg border border-white/10 p-2 text-[#9eb0c7] hover:text-white"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <div className="mt-4 space-y-3">
            {effectiveKind !== 'movie' && (
              <ProgressBar model={model} unit="episódios assistidos" />
            )}
            <p className="tabular-nums text-xs text-[#9eb0c7]">
              {group.rows.length} {effectiveKind === 'movie' ? 'exibições' : 'reproduções'} ·{' '}
              {group.completeCount} marcadas como concluídas
            </p>
          </div>

          <div className="mt-5 flex flex-wrap gap-3">
            {watchExternalLinks.map((wl) => (
              <a
                key={`modal-watch-${wl.provider}-${wl.url}`}
                href={wl.url}
                target="_blank"
                rel="noopener noreferrer"
                className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-bold transition hover:brightness-105 ${
                  wl.provider === 'crunchyroll'
                    ? 'bg-[#f47521] text-[#1a0b02]'
                    : wl.provider === 'plex'
                      ? 'bg-[#e5a00d] text-[#1a1202]'
                      : 'bg-violet-400 text-[#120b24]'
                }`}
              >
                {wl.label} <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </a>
            ))}
            <button
              type="button"
              onClick={() => onOpenDossier(target)}
              className={`rounded-lg px-4 py-2 text-xs font-bold transition hover:brightness-105 ${
                isNonAnime
                  ? 'bg-violet-400 text-[#120b24]'
                  : 'bg-[#43c9bf] text-[#081314]'
              }`}
            >
              {isNonAnime ? 'Abrir dossiê completo' : 'Abrir dossiê completo e associar AniList'}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await onToggleCrunchyCompleted(group);
                } finally {
                  setBusy(false);
                }
              }}
              className="rounded-lg border border-white/15 bg-[#172030] px-4 py-2 text-xs font-semibold text-white transition hover:border-[#43c9bf]"
            >
              {isCompleted
                ? 'Desmarcar conclusão'
                : effectiveKind === 'movie'
                  ? 'Marcar filme como assistido'
                  : 'Marcar série como concluída'}
            </button>
          </div>

          {seasonWatchLinks.length > 0 && (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-semibold text-[#8d9fb6]">Temporadas:</span>
              {seasonWatchLinks.map((sw) =>
                sw.links.map((l) => (
                  <a
                    key={`ms-${sw.season}-${l.provider}`}
                    href={l.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-semibold ${
                      l.provider === 'crunchyroll'
                        ? 'border-[#f47521]/40 bg-[#f47521]/10 text-[#ffb074] hover:bg-[#f47521]/20'
                        : 'border-violet-400/40 bg-violet-400/10 text-violet-200 hover:bg-violet-400/20'
                    }`}
                  >
                    {l.label} <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  </a>
                )),
              )}
            </div>
          )}

          <h3 className="mt-6 text-sm font-semibold text-white">Reproduções registradas</h3>
          <div className="mt-2 max-h-64 divide-y divide-white/[0.06] overflow-y-auto rounded-xl border border-white/[0.07] bg-[#0b1019] px-3">
            {group.rows
              .slice()
              .sort(compareWatchEventsByDayAndEpisode)
              .map((r) => {
                const epLinks = buildWatchEpisodeLinks(r, resolvedTitle, jellyfinServerUrl, plexServerUrl);
                return (
                  <div
                    key={r.id}
                    className="grid grid-cols-[90px_1fr_auto] items-center gap-3 py-2.5 text-xs"
                  >
                    <span className="tabular-nums text-[#8d9fb6]">{formatIsoDate(r.date)}</span>
                    <span className="min-w-0">
                      <strong className="font-medium text-white">
                        {r.metadata ? `T${r.season ?? '?'} · EP ${r.episode ?? '?'}` : 'Sem metadados'}
                      </strong>
                      {r.title && <span className="block truncate text-[#9eb0c7]">{r.title}</span>}
                    </span>
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      {epLinks.map((lnk) => (
                        <a
                          key={`${r.id}-${lnk.provider}`}
                          href={lnk.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[10px] font-semibold ${
                            lnk.provider === 'crunchyroll'
                              ? 'border-[#f47521]/40 bg-[#f47521]/10 text-[#ffb074] hover:bg-[#f47521]/20'
                              : 'border-violet-400/40 bg-violet-400/10 text-violet-200 hover:bg-violet-400/20'
                          }`}
                        >
                          {lnk.label} <ExternalLink className="h-2.5 w-2.5" aria-hidden="true" />
                        </a>
                      ))}
                      <span className={r.completed ? 'text-emerald-400' : 'text-[#9eb0c7]'}>
                        {r.completed ? 'Concluída' : 'Parcial'}
                      </span>
                    </div>
                  </div>
                );
              })}
          </div>
        </div>
      </div>
    );
  }

  // AniList Entry Modal (Manga or Anime)
  const { entry, mediaType } = target;
  const m = entry.media;
  const title = resolveMediaTitle(m, aliases);
  const progressModel =
    mediaType === 'MANGA'
      ? computeMangaProgress(entry, chapterRefs[String(m.id)], chapterSources[String(m.id)])
      : computeProgress(entry.progress, publishedAnimeCount(m), entry.status === 'COMPLETED');

  const numericDimValues = Object.values(dimValues)
    .map((v) => (v === '' ? NaN : Number(v)))
    .filter((n) => Number.isFinite(n) && n >= 0 && n <= 10);
  const criticalAvg = numericDimValues.length ? computeMean(numericDimValues) : null;

  const statusText =
    mediaType === 'MANGA'
      ? MANGA_STATUS_LABELS[entry.status || ''] || entry.status
      : ANIME_STATUS_LABELS[entry.status || ''] || entry.status;

  async function handleSaveRatings() {
    setBusy(true);
    setFeedback('');
    try {
      const parsed: Record<string, number> = {};
      for (const dim of CRITICAL_DIMENSIONS) {
        const raw = dimValues[dim];
        if (raw !== undefined && raw !== '') {
          const n = Number(raw);
          if (Number.isFinite(n) && n >= 0 && n <= 10) parsed[dim] = n;
        }
      }
      await onSaveRating(mediaType, m.id, parsed);
      setFeedback('Avaliação crítica salva na conta.');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Erro ao salvar avaliação.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
    >
      <div className="max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-white/10 bg-[#111824] p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <div className="flex min-w-0 gap-4">
            <div className="h-32 w-22 shrink-0 overflow-hidden rounded-xl border border-white/10 bg-[#0b1019]">
              <MediaImage
                src={resolveCoverUrl(m)}
                alt={title}
                title={title}
                kind={mediaType === 'ANIME' ? 'anime' : 'manga'}
              />
            </div>
            <div className="min-w-0 space-y-1.5">
              <p className="text-xs font-semibold tracking-wider text-[#eab56b]">
                {m.format || mediaType} · {statusText || 'Biblioteca'} ·{' '}
                {publicationLabel(
                  mediaType === 'MANGA'
                    ? resolveEffectivePublicationStatus(m, chapterSources[String(m.id)])
                    : m.status,
                )}
              </p>
              <h2 className="font-display text-xl font-bold text-white sm:text-2xl">{title}</h2>
              {m.title?.romaji && m.title.romaji !== title && (
                <p className="truncate text-xs text-[#8d9fb6]">{m.title.romaji}</p>
              )}
              <p className="text-xs text-[#9eb0c7]">
                Minha nota: <strong className="text-[#eab56b]">{entry.score > 0 ? entry.score.toFixed(1) : '—'}</strong> ·
                AniList: <strong className="text-white">{m.averageScore ?? '—'}/100</strong>
              </p>
              <p className="truncate text-[11px] text-[#8d9fb6]">
                {resolveCreators(m).summary}
              </p>
            </div>
          </div>

          <button
            type="button"
            aria-label="Fechar modal"
            onClick={onClose}
            className="rounded-lg border border-white/10 p-2 text-[#9eb0c7] hover:text-white"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="mt-5">
          <ProgressBar
            model={progressModel}
            unit={mediaType === 'MANGA' ? 'capítulos lidos' : 'episódios assistidos'}
            entryStatus={entry.status}
            publicationStatus={
              mediaType === 'MANGA'
                ? resolveEffectivePublicationStatus(m, chapterSources[String(m.id)])
                : m.status
            }
          />
        </div>

        {/* Title alias */}
        <div className="mt-5 flex flex-col gap-2 rounded-xl border border-white/[0.07] bg-[#0c121c] p-4 sm:flex-row sm:items-end">
          <div className="flex-1">
            <label className="block text-xs font-semibold text-[#cbd5e1]">
              Título preferido (mantido após sincronizações)
            </label>
            <input
              type="text"
              value={aliasInput}
              onChange={(e) => setAliasInput(e.target.value)}
              placeholder={title}
              className="mt-1.5 w-full rounded-lg border border-white/10 bg-[#090d14] px-3 py-2 text-xs text-white"
            />
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onSaveAlias(m.id, aliasInput.trim());
                setFeedback('Título preferido salvo.');
              } finally {
                setBusy(false);
              }
            }}
            className="rounded-lg border border-white/15 bg-[#172030] px-4 py-2 text-xs font-semibold text-white hover:border-[#eab56b]"
          >
            Salvar título
          </button>
        </div>

        {/* Manga chapter reference override */}
        {mediaType === 'MANGA' && (
          <div className="mt-4 flex flex-col gap-2 rounded-xl border border-white/[0.07] bg-[#0c121c] p-4 sm:flex-row sm:items-end">
            <div className="flex-1">
              <label className="block text-xs font-semibold text-[#cbd5e1]">
                Referência manual de capítulos publicados
              </label>
              <input
                type="number"
                min={1}
                max={99999}
                value={chapterInput}
                onChange={(e) => setChapterInput(e.target.value)}
                placeholder="Ex.: 390"
                className="mt-1.5 w-full rounded-lg border border-white/10 bg-[#090d14] px-3 py-2 text-xs text-white"
              />
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  const n = Number(chapterInput);
                  await onSaveChapterRef(m.id, Number.isInteger(n) && n > 0 ? n : null);
                  setFeedback('Referência de capítulos atualizada.');
                } finally {
                  setBusy(false);
                }
              }}
              className="rounded-lg border border-white/15 bg-[#172030] px-4 py-2 text-xs font-semibold text-white hover:border-[#eab56b]"
            >
              Salvar referência
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await onRefreshChapters();
                  setFeedback('Fontes consultadas.');
                } finally {
                  setBusy(false);
                }
              }}
              className="rounded-lg border border-white/15 bg-[#172030] px-4 py-2 text-xs font-semibold text-[#eab56b] hover:border-[#eab56b]"
            >
              Verificar fontes
            </button>
          </div>
        )}

        {/* 9-dimension critical evaluation (for BOTH Manga and Anime) */}
        <div className="mt-5 rounded-xl border border-white/[0.07] bg-[#0c121c] p-4">
          <div className="flex items-baseline justify-between gap-2">
            <h3 className="font-display text-sm font-semibold text-white">
              Avaliação crítica em 9 dimensões
            </h3>
            <span className="tabular-nums text-xs font-semibold text-[#eab56b]">
              {criticalAvg !== null ? `Média ${criticalAvg.toFixed(1)} / 10` : 'Sem notas'}
            </span>
          </div>

          <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            {CRITICAL_DIMENSIONS.map((dim) => (
              <label key={dim} className="block text-xs text-[#cbd5e1]">
                <span className="block truncate">{dim}</span>
                <input
                  type="number"
                  min={0}
                  max={10}
                  step={0.5}
                  placeholder="0 a 10"
                  value={dimValues[dim] ?? ''}
                  onChange={(e) =>
                    setDimValues((prev) => ({ ...prev, [dim]: e.target.value }))
                  }
                  className="tabular-nums mt-1 w-full rounded-lg border border-white/10 bg-[#090d14] px-2.5 py-1.5 text-xs text-white"
                />
              </label>
            ))}
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={busy}
              onClick={handleSaveRatings}
              className="rounded-lg bg-[#eab56b] px-4 py-2 text-xs font-bold text-[#140e06] transition hover:brightness-105 disabled:opacity-50"
            >
              Salvar avaliação
            </button>
            <button
              type="button"
              onClick={() => onOpenDossier(target)}
              className="rounded-lg bg-[#1d6f6a] px-4 py-2 text-xs font-semibold text-white transition hover:brightness-110"
            >
              Explorar dossiê completo ↗
            </button>
            {mediaType === 'ANIME' &&
              buildAniListAnimeExternalLinks({
                title,
                externalLinks: m.externalLinks?.length
                  ? m.externalLinks
                  : readCachedAnimeExternalMeta()[m.id]?.externalLinks,
                jellyfinServerUrl,
                jellyfinCatalogMatch: findJellyfinCatalogMatch(
                  [title, m.title?.english, m.title?.romaji, ...(m.synonyms || [])],
                  m.seasonYear || m.startDate?.year || null,
                  readJellyfinCatalogCache(jellyfinServerUrl).items,
                  String(m.format || '').toUpperCase() === 'MOVIE' ? 'Movie' : 'Series',
                ),
                plexServerUrl,
              }).map((wl) => (
                <a
                  key={`modal-al-${wl.provider}`}
                  href={wl.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-bold transition hover:brightness-105 ${
                    wl.provider === 'crunchyroll'
                      ? 'bg-[#f47521] text-[#1a0b02]'
                      : wl.provider === 'plex'
                        ? 'bg-[#e5a00d] text-[#1a1202]'
                        : wl.provider === 'netflix'
                          ? 'bg-[#e50914] text-white'
                          : wl.provider === 'primevideo'
                            ? 'bg-[#00a8e1] text-[#02121a]'
                            : wl.provider === 'disneyplus'
                              ? 'bg-[#1f4ed8] text-white'
                              : wl.provider === 'max'
                                ? 'bg-[#6d28d9] text-white'
                                : 'bg-violet-400 text-[#120b24]'
                  }`}
                >
                  {wl.label} <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
              ))}
            <a
              href={`https://anilist.co/${mediaType === 'ANIME' ? 'anime' : 'manga'}/${m.id}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-xs font-medium text-[#9eb0c7] hover:text-white"
            >
              Ver no AniList <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>
          </div>

          {feedback && (
            <p role="status" className="mt-3 text-xs text-[#eab56b]">
              {feedback}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
