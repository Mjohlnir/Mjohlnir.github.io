import { useMemo, useRef, useState } from 'react';
import { Download, SlidersHorizontal, Upload } from 'lucide-react';
import { MediaImage } from '@/src/components/MediaImage';
import { buildRankedEntries } from '@/src/lib/analytics';
import {
  ANIME_STATUS_LABELS,
  CRITICAL_DIMENSIONS,
  MANGA_STATUS_LABELS,
  normalizeCriticalDimensions,
  resolveCoverUrl,
  resolveMediaTitle,
  translateGenre,
} from '@/src/lib/mediaHelpers';
import type { LibraryEntry, MediaType } from '@/src/types/atlas';

interface RatingsRankingViewProps {
  mangaEntries: LibraryEntry[];
  animeEntries: LibraryEntry[];
  mangaRatings: Record<string, Record<string, number>>;
  animeRatings: Record<string, Record<string, number>>;
  aliases: Record<string, string>;
  onOpenManga: (id: number) => void;
  onOpenAnimeAniList: (id: number) => void;
  onExportRatings: () => void;
  onImportRatings: (file: File) => Promise<void>;
}

export function RatingsRankingView({
  mangaEntries,
  animeEntries,
  mangaRatings,
  animeRatings,
  aliases,
  onOpenManga,
  onOpenAnimeAniList,
  onExportRatings,
  onImportRatings,
}: RatingsRankingViewProps) {
  const [mediaFilter, setMediaFilter] = useState<'ALL' | MediaType>('ALL');
  const [genreFilter, setGenreFilter] = useState('');
  const [formatFilter, setFormatFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [yearFilter, setYearFilter] = useState('');
  const [dimensionSort, setDimensionSort] = useState<string>('composite');
  const [scoreSource, setScoreSource] = useState<'critical_or_anilist' | 'critical_only' | 'anilist_only'>(
    'critical_or_anilist',
  );
  // By default, exclude planned/unstarted works from completed-experience rankings (Master Section 15)
  const [includePlanned, setIncludePlanned] = useState(false);

  const fileRef = useRef<HTMLInputElement>(null);

  const combinedEntries = useMemo(() => {
    if (mediaFilter === 'MANGA') return mangaEntries;
    if (mediaFilter === 'ANIME') return animeEntries;
    return [...mangaEntries, ...animeEntries];
  }, [mediaFilter, mangaEntries, animeEntries]);

  const combinedRatings = useMemo(() => {
    const merged: Record<string, Record<string, number>> = {};
    if (mediaFilter !== 'ANIME') {
      for (const [id, dims] of Object.entries(mangaRatings)) {
        merged[`MANGA:${id}`] = dims;
      }
    }
    if (mediaFilter !== 'MANGA') {
      for (const [id, dims] of Object.entries(animeRatings)) {
        merged[`ANIME:${id}`] = dims;
      }
    }
    return merged;
  }, [mediaFilter, mangaRatings, animeRatings]);

  const filterChoices = useMemo(() => {
    const genres = [...new Set(combinedEntries.flatMap((e) => e.media.genres || []))].sort();
    const formats = [...new Set(combinedEntries.map((e) => e.media.format || '').filter(Boolean))].sort();
    const statuses = [...new Set(combinedEntries.map((e) => e.status || '').filter(Boolean))].sort();
    const years = [
      ...new Set(
        combinedEntries
          .map((e) => String(e.media.seasonYear || e.media.startDate?.year || ''))
          .filter(Boolean),
      ),
    ].sort((a, b) => b.localeCompare(a));
    return { genres, formats, statuses, years };
  }, [combinedEntries]);

  const filteredEntries = useMemo(
    () =>
      combinedEntries.filter((e) => {
        if (genreFilter && !(e.media.genres || []).includes(genreFilter)) return false;
        if (formatFilter && (e.media.format || '') !== formatFilter) return false;
        if (statusFilter && (e.status || '') !== statusFilter) return false;
        const yr = String(e.media.seasonYear || e.media.startDate?.year || '');
        if (yearFilter && yr !== yearFilter) return false;
        return true;
      }),
    [combinedEntries, genreFilter, formatFilter, statusFilter, yearFilter],
  );

  // Map ratings keyed by anilist_id for the current filtered pool
  const ratingsByAnilistId = useMemo(() => {
    const out: Record<string, Record<string, number>> = {};
    for (const e of filteredEntries) {
      const dims = combinedRatings[`${e.media_type}:${e.anilist_id}`];
      if (dims) out[String(e.anilist_id)] = dims;
    }
    return out;
  }, [filteredEntries, combinedRatings]);

  const ranked = useMemo(() => {
    const base = buildRankedEntries(filteredEntries, ratingsByAnilistId, aliases, {
      includePlannedInExperience: includePlanned,
      scoreSource,
    });

    if (dimensionSort !== 'composite') {
      base.items.sort((a, b) => {
        const aDims = normalizeCriticalDimensions(
          combinedRatings[`${a.mediaType}:${a.entry.anilist_id}`],
        );
        const bDims = normalizeCriticalDimensions(
          combinedRatings[`${b.mediaType}:${b.entry.anilist_id}`],
        );
        return (bDims[dimensionSort] ?? -1) - (aDims[dimensionSort] ?? -1);
      });
    }

    return base;
  }, [filteredEntries, ratingsByAnilistId, aliases, includePlanned, scoreSource, dimensionSort, combinedRatings]);

  const totalCriticalCount =
    Object.keys(mangaRatings).length + Object.keys(animeRatings).length;

  return (
    <div className="space-y-6">
      {/* Summary + Export/Import Header */}
      <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-white/[0.07] bg-[#111824] p-5">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-4">
            <div>
              <p className="tabular-nums text-2xl font-bold text-[#eab56b]">
                {ranked.averageExperienceScore !== null
                  ? ranked.averageExperienceScore.toFixed(2)
                  : '—'}
              </p>
              <p className="text-xs text-[#8d9fb6]">
                Média da seleção ({ranked.items.length} obras)
              </p>
            </div>
            <div className="h-8 w-px bg-white/10" />
            <div>
              <p className="tabular-nums text-2xl font-bold text-white">{totalCriticalCount}</p>
              <p className="text-xs text-[#8d9fb6]">Avaliações críticas (9 dimensões)</p>
            </div>
          </div>
          {ranked.excludedPlannedCount > 0 && !includePlanned && (
            <p className="text-[11px] text-[#9eb0c7]">
              {ranked.excludedPlannedCount} obras planejadas (sem capítulos/episódios lidos) preservam suas notas originais, mas não entram na média de experiência concluída.
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={onExportRatings}
            className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-[#0c121c] px-3.5 py-2 text-xs font-semibold text-[#e2e8f0] hover:border-[#eab56b]/50"
          >
            <Download className="h-3.5 w-3.5 text-[#eab56b]" aria-hidden="true" />
            Exportar avaliações (.json)
          </button>
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-[#0c121c] px-3.5 py-2 text-xs font-semibold text-[#e2e8f0] hover:border-[#43c9bf]/50"
          >
            <Upload className="h-3.5 w-3.5 text-[#43c9bf]" aria-hidden="true" />
            Importar avaliações (.json)
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void onImportRatings(f);
            }}
          />
        </div>
      </section>

      {/* Filters & Planned Control */}
      <section className="space-y-4 rounded-2xl border border-white/[0.07] bg-[#111824] p-4 sm:p-5">
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-6">
          <select
            aria-label="Filtrar por mídia"
            value={mediaFilter}
            onChange={(e) => setMediaFilter(e.target.value as 'ALL' | MediaType)}
            className="rounded-lg border border-white/10 bg-[#090d14] px-3 py-2 text-xs text-white"
          >
            <option value="ALL">Mangás e Animes</option>
            <option value="MANGA">Somente Mangás</option>
            <option value="ANIME">Somente Animes</option>
          </select>

          <select
            aria-label="Filtrar por gênero"
            value={genreFilter}
            onChange={(e) => setGenreFilter(e.target.value)}
            className="rounded-lg border border-white/10 bg-[#090d14] px-3 py-2 text-xs text-white"
          >
            <option value="">Todos os gêneros</option>
            {filterChoices.genres.map((g) => (
              <option key={g} value={g}>
                {translateGenre(g)}
              </option>
            ))}
          </select>

          <select
            aria-label="Filtrar por formato"
            value={formatFilter}
            onChange={(e) => setFormatFilter(e.target.value)}
            className="rounded-lg border border-white/10 bg-[#090d14] px-3 py-2 text-xs text-white"
          >
            <option value="">Todos os formatos</option>
            {filterChoices.formats.map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </select>

          <select
            aria-label="Filtrar por status pessoal"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-lg border border-white/10 bg-[#090d14] px-3 py-2 text-xs text-white"
          >
            <option value="">Todos os status</option>
            {filterChoices.statuses.map((s) => (
              <option key={s} value={s}>
                {MANGA_STATUS_LABELS[s] || ANIME_STATUS_LABELS[s] || s}
              </option>
            ))}
          </select>

          <select
            aria-label="Filtrar por ano"
            value={yearFilter}
            onChange={(e) => setYearFilter(e.target.value)}
            className="rounded-lg border border-white/10 bg-[#090d14] px-3 py-2 text-xs text-white"
          >
            <option value="">Todos os anos</option>
            {filterChoices.years.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>

          <select
            aria-label="Fonte de nota"
            value={scoreSource}
            onChange={(e) =>
              setScoreSource(
                e.target.value as 'critical_or_anilist' | 'critical_only' | 'anilist_only',
              )
            }
            className="rounded-lg border border-white/10 bg-[#090d14] px-3 py-2 text-xs text-white"
          >
            <option value="critical_or_anilist">Crítica Atlas (ou AniList)</option>
            <option value="critical_only">Apenas Crítica Atlas (9 dim.)</option>
            <option value="anilist_only">Apenas Nota AniList</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 border-t border-white/[0.06] pt-3">
          <label className="flex items-center gap-2 text-xs text-[#cbd5e1]">
            <input
              type="checkbox"
              checked={includePlanned}
              onChange={(e) => setIncludePlanned(e.target.checked)}
              className="h-4 w-4 rounded border-white/20 bg-[#090d14] accent-[#eab56b]"
            />
            <span>Incluir obras planejadas (não iniciadas) nas médias e rankings</span>
          </label>

          <div className="flex items-center gap-2">
            <SlidersHorizontal className="h-3.5 w-3.5 text-[#8d9fb6]" aria-hidden="true" />
            <select
              aria-label="Ranqueamento por dimensão"
              value={dimensionSort}
              onChange={(e) => setDimensionSort(e.target.value)}
              className="rounded-lg border border-white/10 bg-[#090d14] px-3 py-1.5 text-xs text-white"
            >
              <option value="composite">Ordenar pela média geral</option>
              {CRITICAL_DIMENSIONS.map((d) => (
                <option key={d} value={d}>
                  Dimensão: {d}
                </option>
              ))}
            </select>
          </div>
        </div>
      </section>

      {/* Ranked Table/List */}
      {ranked.items.length === 0 ? (
        <div className="rounded-2xl border border-white/[0.07] bg-[#111824] p-12 text-center">
          <h3 className="font-display text-lg font-semibold text-white">
            Nenhuma obra avaliada neste filtro
          </h3>
          <p className="mt-2 text-sm text-[#8d9fb6]">
            Abra qualquer obra na biblioteca para registrar sua avaliação crítica em 9 dimensões.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {ranked.items.map((item, idx) => {
            const m = item.entry.media;
            const dims = normalizeCriticalDimensions(
              combinedRatings[`${item.mediaType}:${item.entry.anilist_id}`],
            );
            const dimEntries = CRITICAL_DIMENSIONS.filter((d) => dims[d] !== undefined);

            return (
              <button
                key={`${item.mediaType}-${item.entry.anilist_id}`}
                type="button"
                onClick={() =>
                  item.mediaType === 'ANIME'
                    ? onOpenAnimeAniList(item.entry.anilist_id)
                    : onOpenManga(item.entry.anilist_id)
                }
                className="flex w-full flex-col gap-3 rounded-xl border border-white/[0.07] bg-[#111824] p-4 text-left transition hover:border-[#eab56b]/45 sm:flex-row sm:items-center"
              >
                <div className="flex min-w-0 flex-1 items-center gap-4">
                  <span className="tabular-nums w-8 shrink-0 text-center font-display text-lg font-bold text-[#7c8da5]">
                    #{idx + 1}
                  </span>
                  <div className="h-16 w-11 shrink-0 overflow-hidden rounded-md border border-white/10">
                    <MediaImage
                      src={resolveCoverUrl(m)}
                      alt={item.title}
                      kind={item.mediaType === 'ANIME' ? 'anime' : 'manga'}
                    />
                  </div>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-baseline gap-2">
                      <h3 className="truncate font-display text-sm font-semibold text-white sm:text-base">
                        {item.title}
                      </h3>
                      <span className="text-[11px] font-medium text-[#7c8da5]">
                        {item.mediaType === 'ANIME' ? 'Anime' : 'Mangá'} · {m.format || '—'}
                        {item.isUnstartedPlanned ? ' · Planejado' : ''}
                      </span>
                    </div>

                    {dimEntries.length > 0 && (
                      <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-[#9eb0c7]">
                        {dimEntries.map((d) => (
                          <span key={d} className="tabular-nums">
                            <span className="text-[#7c8da5]">{d}:</span>{' '}
                            <strong className="text-[#e2e8f0]">{dims[d].toFixed(1)}</strong>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-4 border-t border-white/[0.06] pt-2 sm:border-t-0 sm:pt-0">
                  <div className="text-right">
                    <p className="tabular-nums text-base font-bold text-[#eab56b]">
                      {item.criticalMean !== null ? item.criticalMean.toFixed(2) : '—'}
                    </p>
                    <p className="text-[10px] text-[#7c8da5]">Crítica Atlas</p>
                  </div>
                  <div className="text-right">
                    <p className="tabular-nums text-base font-bold text-[#43c9bf]">
                      {item.anilistScore > 0 ? item.anilistScore.toFixed(1) : '—'}
                    </p>
                    <p className="text-[10px] text-[#7c8da5]">Nota AniList</p>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
