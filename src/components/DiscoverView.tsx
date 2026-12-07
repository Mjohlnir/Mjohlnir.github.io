import { useEffect, useMemo, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { MediaImage } from '@/src/components/MediaImage';
import { fetchDiscoverAnime, fetchDiscoverManga } from '@/src/lib/anilist';
import { explainAffinity, resolveCoverUrl, resolveMediaTitle } from '@/src/lib/mediaHelpers';
import { normalizeSearchText } from '@/src/lib/progress';
import type { AniListMedia, LibraryEntry, MediaType } from '@/src/types/atlas';

interface DiscoverViewProps {
  mangaEntries: LibraryEntry[];
  animeEntries: LibraryEntry[];
  aliases: Record<string, string>;
  onOpenDiscoverMedia: (media: AniListMedia, mediaType: MediaType) => void;
}

export function DiscoverView({
  mangaEntries,
  animeEntries,
  aliases,
  onOpenDiscoverMedia,
}: DiscoverViewProps) {
  const [mediaType, setMediaType] = useState<MediaType>('MANGA');
  const [mangaCandidates, setMangaCandidates] = useState<AniListMedia[]>([]);
  const [animeCandidates, setAnimeCandidates] = useState<AniListMedia[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const referenceEntries = mediaType === 'MANGA' ? mangaEntries : animeEntries;

  const topGenres = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const e of referenceEntries) {
      if (e.status === 'DROPPED' || (e.score > 0 && e.score < 6)) continue;
      if (e.score < 7.5 && e.status !== 'COMPLETED') continue;
      for (const g of e.media.genres || []) {
        counts[g] = (counts[g] || 0) + (e.score >= 8.5 ? 2 : 1);
      }
    }
    return Object.entries(counts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([g]) => g);
  }, [referenceEntries]);

  useEffect(() => {
    const alreadyLoaded =
      mediaType === 'MANGA' ? mangaCandidates.length > 0 : animeCandidates.length > 0;
    if (alreadyLoaded) return;

    let cancelled = false;
    setLoading(true);
    setError('');

    const loader =
      mediaType === 'MANGA'
        ? fetchDiscoverManga(topGenres)
        : fetchDiscoverAnime(topGenres);

    loader
      .then((res) => {
        if (cancelled) return;
        if (mediaType === 'MANGA') setMangaCandidates(res);
        else setAnimeCandidates(res);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Falha ao consultar recomendações no AniList.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [mediaType, topGenres, mangaCandidates.length, animeCandidates.length]);

  const recommendations = useMemo(() => {
    const raw = mediaType === 'MANGA' ? mangaCandidates : animeCandidates;
    const ownedIds = new Set(referenceEntries.map((e) => Number(e.media.id)));
    const ownedTitles = new Set(
      referenceEntries.map((e) => normalizeSearchText(resolveMediaTitle(e.media, aliases))),
    );

    return raw
      .filter(
        (m) =>
          !ownedIds.has(Number(m.id)) &&
          !ownedTitles.has(normalizeSearchText(resolveMediaTitle(m, aliases))),
      )
      .map((media) => ({
        media,
        affinity: explainAffinity(media, referenceEntries),
      }))
      .sort((a, b) => b.affinity.score - a.affinity.score);
  }, [mediaType, mangaCandidates, animeCandidates, referenceEntries, aliases]);

  return (
    <div className="space-y-6">
      <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-white/[0.07] bg-[#111824] p-5">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#eab56b]">
            <Sparkles className="h-4 w-4" aria-hidden="true" />
            <span>DESCOBERTA POR AFINIDADE</span>
          </div>
          <p className="text-xs text-[#9eb0c7]">
            Sugestões calculadas a partir dos seus gêneros, temas e notas positivas (excluindo obras concluídas, abandonadas ou mal avaliadas).
          </p>
          {topGenres.length > 0 && (
            <p className="text-[11px] text-[#7c8da5]">
              Base de preferência detectada: {topGenres.join(' · ')}
            </p>
          )}
        </div>

        <div className="inline-flex rounded-xl border border-white/10 bg-[#0b1019] p-1">
          <button
            type="button"
            onClick={() => setMediaType('MANGA')}
            className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
              mediaType === 'MANGA' ? 'bg-[#eab56b] text-[#140e06]' : 'text-[#9eb0c7] hover:text-white'
            }`}
          >
            Descobrir Mangás
          </button>
          <button
            type="button"
            onClick={() => setMediaType('ANIME')}
            className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
              mediaType === 'ANIME' ? 'bg-[#43c9bf] text-[#081314]' : 'text-[#9eb0c7] hover:text-white'
            }`}
          >
            Descobrir Animes
          </button>
        </div>
      </section>

      {error && (
        <p role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-200">
          {error}
        </p>
      )}

      {loading ? (
        <p className="py-10 text-center text-sm text-[#9eb0c7]">
          Calculando afinidades com base na sua coleção…
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {recommendations.slice(0, 48).map(({ media, affinity }) => {
            const title = resolveMediaTitle(media, aliases);
            return (
              <button
                key={media.id}
                type="button"
                onClick={() => onOpenDiscoverMedia(media, mediaType)}
                className="group flex flex-col overflow-hidden rounded-xl border border-white/[0.07] bg-[#111824] text-left transition hover:border-[#eab56b]/50"
              >
                <div className="aspect-[2/3] w-full overflow-hidden bg-[#0c121c]">
                  <MediaImage
                    src={resolveCoverUrl(media)}
                    alt={title}
                    kind={mediaType === 'ANIME' ? 'anime' : 'manga'}
                    className="transition-transform duration-300 group-hover:scale-[1.03]"
                  />
                </div>
                <div className="flex flex-1 flex-col justify-between gap-2.5 p-4">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="font-semibold text-[#eab56b]">
                        Afinidade {affinity.score.toFixed(1)}
                      </span>
                      <span className="tabular-nums text-[#8d9fb6]">
                        {media.format || mediaType} · {media.averageScore ?? '—'}/100
                      </span>
                    </div>
                    <h3 className="line-clamp-2 font-display text-sm font-semibold text-white">
                      {title}
                    </h3>
                    <p className="line-clamp-2 text-[11px] leading-relaxed text-[#9eb0c7]">
                      {affinity.reason}
                    </p>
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
