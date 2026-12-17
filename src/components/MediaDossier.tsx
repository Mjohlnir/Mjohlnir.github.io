import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ExternalLink, Search } from 'lucide-react';
import { MediaImage } from '@/src/components/MediaImage';
import type { ModalTarget } from '@/src/components/MediaModal';
import { ProgressBar } from '@/src/components/ProgressBar';
import {
  buildFranchiseTimeline,
  fetchRemainingStaffEdges,
  searchAnimeOnAniList,
  type FranchiseRelationEntry,
} from '@/src/lib/anilist';
import {
  fetchFranchiseRelationsCloudFirst,
  fetchMediaDossierCloudFirst,
} from '@/src/lib/cloud';
import {
  aggregateWatchGroupMeta,
  ANIME_MATCHER_VERSION,
  ANIME_STATUS_LABELS,
  classifyMangaOrigin,
  CRITICAL_DIMENSIONS,
  extractAnimeSearchQueries,
  findBestAniListCandidate,
  findBestAnimeEntryForSeries,
  formatFuzzyDate,
  formatIsoDate,
  getCriticalMean,
  getGroupLatestThumbnail,
  inferGroupSingleSeason,
  isSafeHttpUrl,
  MANGA_STATUS_LABELS,
  normalizeCriticalDimensions,
  publicationLabel,
  readAnimeCoverCache,
  RELATION_LABELS,
  resolveCoverUrl,
  resolveCreators,
  resolveEffectiveAnimeMetadata,
  resolveEffectivePublicationStatus,
  resolveMediaTitle,
  stripHtml,
  translateGenre,
  translateStaffRole,
  writeAnimeCoverCache,
} from '@/src/lib/mediaHelpers';
import {
  computeAnimeWatchProgress,
  computeMangaProgress,
  computeProgress,
  publishedAnimeCount,
} from '@/src/lib/progress';
import type {
  AniListMedia,
  AnimeCoverCacheItem,
  AnimeSeriesMetadata,
  ChapterReference,
  LibraryEntry,
  WatchMediaKind,
} from '@/src/types/atlas';

const FRANCHISE_FORMAT_LABELS: Record<string, string> = {
  TV: 'Série TV',
  TV_SHORT: 'TV Curta',
  MOVIE: 'Filme',
  OVA: 'OVA',
  ONA: 'ONA',
  SPECIAL: 'Especial',
  MUSIC: 'Música',
  MANGA: 'Mangá',
  NOVEL: 'Light Novel',
  ONE_SHOT: 'One-shot',
};

interface MediaDossierProps {
  target: ModalTarget;
  watchGroupKind?: WatchMediaKind;
  allMangaEntries: LibraryEntry[];
  allAnimeEntries: LibraryEntry[];
  aliases: Record<string, string>;
  chapterRefs: Record<string, number>;
  chapterSources: Record<string, ChapterReference>;
  animeMetadata: Record<string, AnimeSeriesMetadata>;
  animeCoverCache?: Record<string, AnimeCoverCacheItem>;
  mangaRatings: Record<string, Record<string, number>>;
  animeRatings: Record<string, Record<string, number>>;
  onBack: () => void;
  onEditModal: (target: ModalTarget) => void;
  onSaveCrunchyMetadata: (seriesId: string, patch: AnimeSeriesMetadata) => Promise<void>;
  onReclassifyWatchGroup?: (groupId: string, nextKind: WatchMediaKind | null) => Promise<void>;
  onUpdateAnimeCoverCache?: (patch: Record<string, AnimeCoverCacheItem>) => void;
  onSaveChapterRef?: (id: number, count: number | null) => Promise<void>;
  onRemoveFromLibrary?: (mediaType: 'MANGA' | 'ANIME', anilistId: number) => Promise<void>;
  onOpenManga: (id: number, discoverMedia?: AniListMedia) => void;
  onOpenAnimeAniList: (id: number, discoverMedia?: AniListMedia) => void;
  onHydrateStaff?: (
    mediaType: 'MANGA' | 'ANIME',
    anilistId: number,
    staff: NonNullable<AniListMedia['staff']>,
  ) => void;
}

export function MediaDossier({
  target,
  watchGroupKind,
  allMangaEntries,
  allAnimeEntries,
  aliases,
  chapterRefs,
  chapterSources,
  animeMetadata,
  animeCoverCache,
  mangaRatings,
  animeRatings,
  onBack,
  onEditModal,
  onSaveCrunchyMetadata,
  onReclassifyWatchGroup,
  onUpdateAnimeCoverCache,
  onSaveChapterRef,
  onRemoveFromLibrary,
  onOpenManga,
  onOpenAnimeAniList,
  onHydrateStaff,
}: MediaDossierProps) {
  const [details, setDetails] = useState<AniListMedia | null>(null);
  const [hop2Media, setHop2Media] = useState<AniListMedia[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadingMoreStaff, setLoadingMoreStaff] = useState(false);
  const [error, setError] = useState('');

  // Crunchyroll AniList matching
  const [candidates, setCandidates] = useState<AniListMedia[]>([]);
  const [searchingMatch, setSearchingMatch] = useState(false);
  const [confirmSeason, setConfirmSeason] = useState('1');
  const [statusMsg, setStatusMsg] = useState('');
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [editingChapterRef, setEditingChapterRef] = useState(false);
  const [chapterRefDraft, setChapterRefDraft] = useState('');

  const [autoMatchedMedia, setAutoMatchedMedia] = useState<AniListMedia | null>(null);

  const targetIdentity =
    target.kind === 'anilist'
      ? `anilist:${target.mediaType}:${target.entry.media.id}`
      : `cr:${target.group.id}`;

  const onHydrateStaffRef = useRef(onHydrateStaff);
  onHydrateStaffRef.current = onHydrateStaff;
  const onUpdateAnimeCoverCacheRef = useRef(onUpdateAnimeCoverCache);
  onUpdateAnimeCoverCacheRef.current = onUpdateAnimeCoverCache;
  const existingEntryStaffCountRef = useRef(0);
  existingEntryStaffCountRef.current =
    target.kind === 'anilist' ? target.entry.media.staff?.edges?.length || 0 : 0;
  const hydratedStaffCountsRef = useRef<Map<string, number>>(new Map());
  const autoSearchAttemptedRef = useRef<Set<string>>(new Set());

  const coverCache = useMemo(() => {
    void targetIdentity;
    return animeCoverCache ?? readAnimeCoverCache();
  }, [animeCoverCache, targetIdentity]);

  const effectiveWatchKind: WatchMediaKind | null =
    target.kind === 'crunchyroll'
      ? watchGroupKind ??
        (target.group.rows.some((r) => r.media_kind === 'movie')
          ? 'movie'
          : target.group.rows.some((r) => r.media_kind === 'series')
            ? 'series'
            : 'anime')
      : null;
  const isNonAnimeWatch = effectiveWatchKind === 'series' || effectiveWatchKind === 'movie';

  const singleSeason =
    target.kind === 'crunchyroll' ? inferGroupSingleSeason(target.group.rows) : null;

  const matchedLocalEntry = useMemo(() => {
    if (target.kind !== 'crunchyroll' || isNonAnimeWatch) return null;
    return findBestAnimeEntryForSeries(target.group.title, allAnimeEntries, aliases, singleSeason);
  }, [target, isNonAnimeWatch, allAnimeEntries, aliases, singleSeason]);

  const cachedCrunchyCover =
    target.kind === 'crunchyroll' && !isNonAnimeWatch ? coverCache[target.group.id] : undefined;

  const resolvedCrunchyAniListId =
    target.kind === 'crunchyroll' && !isNonAnimeWatch
      ? animeMetadata[target.group.id]?.anilistId ??
        matchedLocalEntry?.anilist_id ??
        (!cachedCrunchyCover?.unmatched ? cachedCrunchyCover?.id : undefined) ??
        autoMatchedMedia?.id
      : undefined;

  useEffect(() => {
    if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
      window.scrollTo(0, 0);
    }
    setDetails(null);
    setHop2Media([]);
    setError('');
    setCandidates([]);
    setStatusMsg('');
    setLoadingMoreStaff(false);
    setAutoMatchedMedia(null);
    setConfirmSeason(
      target.kind === 'crunchyroll' ? String(inferGroupSingleSeason(target.group.rows) ?? 1) : '1',
    );
    // Only reset scroll & view state when switching to a different media dossier
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetIdentity]);

  useEffect(() => {
    let cancelled = false;

    const notifyStaff = (
      mediaType: 'MANGA' | 'ANIME',
      mediaId: number,
      staff: NonNullable<AniListMedia['staff']>,
      skipEntryCountCheck = false,
    ) => {
      const count = staff.edges?.length || 0;
      if (!count) return;
      const key = `${mediaType}:${mediaId}`;
      const sent = hydratedStaffCountsRef.current.get(key) || 0;
      const minExisting = skipEntryCountCheck ? 0 : existingEntryStaffCountRef.current;
      if (count <= sent || count <= minExisting) return;
      hydratedStaffCountsRef.current.set(key, count);
      onHydrateStaffRef.current?.(mediaType, mediaId, staff);
    };

    const loadFullStaff = async (res: AniListMedia, mediaType: 'MANGA' | 'ANIME') => {
      if (res.staff?.edges?.length) {
        notifyStaff(mediaType, res.id, res.staff);
      }
      if (res.staff?.pageInfo?.hasNextPage) {
        setLoadingMoreStaff(true);
        try {
          const extra = await fetchRemainingStaffEdges(res.id, mediaType, 2);
          if (cancelled || !extra.length) return;
          const mergedEdges = [...(res.staff?.edges || []), ...extra];
          const mergedStaff = {
            pageInfo: { ...res.staff?.pageInfo, hasNextPage: false },
            edges: mergedEdges,
          };
          setDetails((prev) => (prev && prev.id === res.id ? { ...prev, staff: mergedStaff } : prev));
          notifyStaff(mediaType, res.id, mergedStaff, true);
        } catch {
          // keep initial page of staff if extra pages hit rate limit
        } finally {
          if (!cancelled) setLoadingMoreStaff(false);
        }
      }
    };

    const loadHop2Franchise = (res: AniListMedia) => {
      const hop1Ids = (res.relations?.edges || [])
        .map((e) => e?.node)
        .filter((n): n is NonNullable<typeof n> =>
          Boolean(n?.id && n.id !== res.id && n.type === 'ANIME'),
        )
        .map((n) => n.id)
        .slice(0, 12);
      if (!hop1Ids.length) return;
      fetchFranchiseRelationsCloudFirst(hop1Ids)
        .then((extra) => {
          if (!cancelled && Array.isArray(extra)) {
            setHop2Media(extra);
          }
        })
        .catch(() => {
          // Keep Hop-1 relations if Hop-2 batch lookup fails
        });
    };

    if (target.kind === 'anilist') {
      const targetId = target.entry.media.id;
      const mediaType = target.mediaType;
      setLoading(true);
      fetchMediaDossierCloudFirst(targetId, mediaType)
        .then((res) => {
          if (cancelled) return;
          setDetails(res);
          if (res) {
            void loadFullStaff(res, mediaType);
            loadHop2Franchise(res);
          }
        })
        .catch((err) => {
          if (!cancelled) setError(err instanceof Error ? err.message : 'Falha ao consultar AniList.');
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
      return () => {
        cancelled = true;
      };
    }

    if (isNonAnimeWatch) {
      setLoading(false);
      return () => {
        cancelled = true;
      };
    }

    if (resolvedCrunchyAniListId) {
      setLoading(true);
      fetchMediaDossierCloudFirst(resolvedCrunchyAniListId, 'ANIME')
        .then((res) => {
          if (cancelled) return;
          setDetails(res);
          if (res) {
            void loadFullStaff(res, 'ANIME');
            loadHop2Franchise(res);
          }
        })
        .catch((err) => {
          if (!cancelled) setError(err instanceof Error ? err.message : 'Falha ao consultar AniList.');
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
      return () => {
        cancelled = true;
      };
    }

    if (!autoSearchAttemptedRef.current.has(targetIdentity) && !cachedCrunchyCover?.unmatched) {
      autoSearchAttemptedRef.current.add(targetIdentity);
      const searchTerm = extractAnimeSearchQueries(target.group.title)[0] || target.group.title;
      if (searchTerm.trim().length >= 2) {
        setLoading(true);
        searchAnimeOnAniList(searchTerm)
          .then((res) => {
            if (cancelled) return;
            const match = findBestAniListCandidate(
              target.group.title,
              res,
              aliases,
              singleSeason,
            );
            const patchItem: AnimeCoverCacheItem = match
              ? {
                  url: match.coverImage?.extraLarge || match.coverImage?.large || null,
                  bannerImage: match.bannerImage || undefined,
                  id: match.id,
                  averageScore: match.averageScore ?? null,
                  genres: match.genres || undefined,
                  format: match.format || undefined,
                  seasonYear: match.seasonYear || undefined,
                  status: match.status || undefined,
                  episodes: match.episodes ?? null,
                  nextAiringEpisode: match.nextAiringEpisode ?? null,
                  popularity: match.popularity || undefined,
                  siteUrl: match.siteUrl || undefined,
                  matcherVersion: ANIME_MATCHER_VERSION,
                }
              : {
                  url: null,
                  averageScore: null,
                  unmatched: true,
                  matcherVersion: ANIME_MATCHER_VERSION,
                };

            if (match) {
              setAutoMatchedMedia(match);
            } else {
              setLoading(false);
            }

            if (onUpdateAnimeCoverCacheRef.current) {
              onUpdateAnimeCoverCacheRef.current({ [target.group.id]: patchItem });
            } else {
              const currentCache = readAnimeCoverCache();
              currentCache[target.group.id] = patchItem;
              writeAnimeCoverCache(currentCache);
            }
          })
          .catch(() => {
            if (!cancelled) setLoading(false);
          });
      }
    }

    return () => {
      cancelled = true;
    };
    // Depend only on scalar target identity and resolved AniList ID to prevent re-render loops
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetIdentity, resolvedCrunchyAniListId, isNonAnimeWatch]);

  const similarLocal = useMemo(() => {
    if (target.kind !== 'anilist') return [];
    const baseGenres = target.entry.media.genres || [];
    const pool = target.mediaType === 'MANGA' ? allMangaEntries : allAnimeEntries;
    return pool
      .filter((e) => e.media.id !== target.entry.media.id)
      .map((e) => {
        const common = (e.media.genres || []).filter((g) => baseGenres.includes(g)).length;
        return { entry: e, common, rank: common * 15 + (e.media.averageScore || 0) * 0.15 };
      })
      .filter((x) => x.common >= 1)
      .sort((a, b) => b.rank - a.rank)
      .slice(0, 12);
  }, [target, allMangaEntries, allAnimeEntries]);

  async function handleSearchMatch(queryTitle: string) {
    setSearchingMatch(true);
    setError('');
    try {
      const res = await searchAnimeOnAniList(queryTitle);
      setCandidates(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao buscar no AniList.');
    } finally {
      setSearchingMatch(false);
    }
  }

  async function handleLinkCandidate(m: AniListMedia) {
    if (target.kind !== 'crunchyroll') return;
    setLoading(true);
    try {
      const full = await fetchMediaDossierCloudFirst(m.id, 'ANIME');
      if (full) setDetails(full);
      const published = publishedAnimeCount(full || m);
      const seasonNum = Number(confirmSeason) || 1;
      if (published && published > 0) {
        await onSaveCrunchyMetadata(target.group.id, {
          userStatus: animeMetadata[target.group.id]?.userStatus ?? null,
          confirmed: true,
          season: seasonNum,
          episodes: published,
          anilistId: m.id,
        });
        setStatusMsg(`Associado à temporada ${seasonNum} (${published} episódios no AniList).`);
      } else {
        await onSaveCrunchyMetadata(target.group.id, {
          userStatus: animeMetadata[target.group.id]?.userStatus ?? null,
          anilistId: m.id,
        });
        setStatusMsg('Vínculo salvo (total de episódios ainda não confirmado no AniList).');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao carregar detalhes.');
    } finally {
      setLoading(false);
    }
  }

  const watchMeta = useMemo(
    () => (target.kind === 'crunchyroll' ? aggregateWatchGroupMeta(target.group) : null),
    [target],
  );

  const crunchyBaseMedia: AniListMedia | null =
    target.kind === 'crunchyroll' && !isNonAnimeWatch
      ? matchedLocalEntry?.media ?? autoMatchedMedia ?? null
      : null;

  const primaryMedia: AniListMedia | null =
    target.kind === 'anilist'
      ? details
        ? { ...target.entry.media, ...details }
        : target.entry.media
      : isNonAnimeWatch
        ? null
        : details
          ? crunchyBaseMedia
            ? { ...crunchyBaseMedia, ...details }
            : details
          : crunchyBaseMedia;

  const pageTitle =
    target.kind === 'anilist'
      ? resolveMediaTitle(primaryMedia, aliases)
      : target.group.title;

  const synopsis =
    stripHtml(primaryMedia?.description).slice(0, 2400) || (watchMeta?.overview || '');
  const trailer = details?.trailer;
  const trailerUrl =
    trailer?.site === 'youtube' && /^[a-zA-Z0-9_-]+$/.test(trailer.id || '')
      ? `https://www.youtube.com/watch?v=${trailer.id}`
      : trailer?.site === 'dailymotion' && /^[a-zA-Z0-9_-]+$/.test(trailer.id || '')
        ? `https://www.dailymotion.com/video/${trailer.id}`
        : null;

  const scoreDist = details?.stats?.scoreDistribution || [];
  const maxDist = Math.max(1, ...scoreDist.map((d) => d.amount));

  const altTitles = [
    primaryMedia?.title?.english,
    primaryMedia?.title?.romaji,
    primaryMedia?.title?.native,
    ...(primaryMedia?.synonyms || []),
  ]
    .filter((t): t is string => Boolean(t && t !== pageTitle))
    .filter((t, i, arr) => arr.indexOf(t) === i)
    .slice(0, 5);

  const personalRatingsMap =
    target.kind === 'anilist'
      ? target.mediaType === 'ANIME'
        ? animeRatings[String(target.entry.anilist_id)]
        : mangaRatings[String(target.entry.anilist_id)]
      : undefined;
  const normalizedDims = normalizeCriticalDimensions(personalRatingsMap);
  const criticalAvg = getCriticalMean(personalRatingsMap);

  const chapterRefSource =
    target.kind === 'anilist' && target.mediaType === 'MANGA'
      ? chapterSources[String(target.entry.media.id)]
      : undefined;
  const effectivePubStatus =
    target.kind === 'anilist' && target.mediaType === 'MANGA'
      ? resolveEffectivePublicationStatus(primaryMedia, chapterRefSource)
      : primaryMedia?.status ?? null;

  const groupFallbackArt =
    target.kind === 'crunchyroll' ? getGroupLatestThumbnail(target.group.rows) : '';
  const heroCoverUrl =
    resolveCoverUrl(primaryMedia) ||
    (target.kind === 'crunchyroll'
      ? (cachedCrunchyCover?.url && isSafeHttpUrl(cachedCrunchyCover.url)
          ? cachedCrunchyCover.url
          : '') || groupFallbackArt
      : '');
  const safeBanner = isSafeHttpUrl(primaryMedia?.bannerImage)
    ? primaryMedia!.bannerImage!
    : target.kind === 'crunchyroll' && isSafeHttpUrl(cachedCrunchyCover?.bannerImage)
      ? cachedCrunchyCover!.bannerImage!
      : isSafeHttpUrl(groupFallbackArt)
        ? groupFallbackArt
        : '';

  const watchedSeasons = useMemo(() => {
    if (target.kind !== 'crunchyroll') return [];
    return [
      ...new Set(
        target.group.rows
          .map((r) =>
            r.season != null && Number.isFinite(Number(r.season)) ? Number(r.season) : null,
          )
          .filter((s): s is number => s !== null && s >= 0),
      ),
    ].sort((a, b) => a - b);
  }, [target]);

  const franchiseRoot = details || (primaryMedia?.relations?.edges?.length ? primaryMedia : null);
  const franchiseTimeline = useMemo(() => {
    if (!franchiseRoot) return { animeEntries: [] as FranchiseRelationEntry[], sourceEntries: [] as FranchiseRelationEntry[] };
    return buildFranchiseTimeline(franchiseRoot, hop2Media);
  }, [franchiseRoot, hop2Media]);

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-[#111824] px-3.5 py-2 text-xs font-semibold text-[#e2e8f0] transition hover:border-[#eab56b]/50"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Voltar para a biblioteca
        </button>

        <span className="text-xs font-semibold tracking-[0.18em] text-[#eab56b]">
          DOSSIÊ COMPLETO
        </span>
      </div>

      {/* Hero header with optional banner */}
      <section className="relative overflow-hidden rounded-2xl border border-white/[0.08] bg-[#111824]">
        {safeBanner && (
          <>
            <div
              aria-hidden="true"
              className="absolute inset-x-0 top-0 h-52 bg-cover bg-center opacity-40"
              style={{ backgroundImage: `url(${JSON.stringify(safeBanner)})` }}
            />
            <div
              aria-hidden="true"
              className="absolute inset-x-0 top-0 h-52 bg-gradient-to-b from-[#111824]/30 via-[#111824]/80 to-[#111824]"
            />
          </>
        )}

        <div className="relative z-10 grid grid-cols-1 gap-6 p-6 sm:p-8 lg:grid-cols-[220px_1fr]">
          <div className="aspect-[2/3] w-44 overflow-hidden rounded-xl border border-white/15 bg-[#0b1019] shadow-xl lg:w-full">
            <MediaImage
              src={heroCoverUrl}
              alt={pageTitle}
              title={pageTitle}
              kind={target.kind === 'crunchyroll' || target.mediaType === 'ANIME' ? 'anime' : 'manga'}
            />
          </div>

          <div className="min-w-0 space-y-4">
            <div>
              <p
                className={`text-xs font-medium ${
                  isNonAnimeWatch ? 'text-violet-300' : 'text-[#eab56b]'
                }`}
              >
                {target.kind === 'crunchyroll'
                  ? effectiveWatchKind === 'movie'
                    ? `FILME · ${(watchMeta?.libraryName || 'JELLYFIN').toUpperCase()}`
                    : effectiveWatchKind === 'series'
                      ? `SÉRIE · ${(watchMeta?.libraryName || 'JELLYFIN').toUpperCase()}`
                      : target.group.rows.some((r) => r.provider === 'jellyfin') &&
                          target.group.rows.some((r) => r.provider !== 'jellyfin')
                        ? 'ANIME · CRUNCHYROLL & JELLYFIN'
                        : target.group.rows.some((r) => r.provider === 'jellyfin')
                          ? 'ANIME · JELLYFIN'
                          : 'ANIME · CRUNCHYROLL'
                  : `${primaryMedia?.format || target.mediaType} · ${
                      (target.mediaType === 'MANGA'
                        ? MANGA_STATUS_LABELS[target.entry.status || '']
                        : ANIME_STATUS_LABELS[target.entry.status || '']) || target.entry.status
                    }`}
              </p>
              <h1 className="mt-1 font-display text-2xl font-bold tracking-tight text-white sm:text-4xl">
                {pageTitle}
              </h1>
              {altTitles.length > 0 && (
                <p className="mt-1 text-xs text-[#8d9fb6]">
                  Títulos alternativos: {altTitles.join(' · ')}
                </p>
              )}
              {primaryMedia && (() => {
                const creators = resolveCreators(primaryMedia);
                return (
                  <p className="mt-1 text-xs font-medium text-[#cbd5e1]">
                    {!creators.hasStaff && loading
                      ? target.kind === 'crunchyroll' || target.mediaType === 'ANIME'
                        ? 'Consultando estúdio e equipe no AniList…'
                        : 'Consultando autor e artista no AniList…'
                      : creators.summary}
                  </p>
                );
              })()}
            </div>

            {primaryMedia?.genres?.length ? (
              <p className="text-xs font-medium text-[#a8b8cd]">
                {primaryMedia.genres.map(translateGenre).join(' · ')}
              </p>
            ) : watchMeta?.genres.length ? (
              <p className="text-xs font-medium text-[#a8b8cd]">
                {watchMeta.genres.map(translateGenre).join(' · ')}
              </p>
            ) : null}

            <p className="max-w-3xl text-sm leading-relaxed text-[#cbd5e1]">
              {synopsis ||
                (isNonAnimeWatch
                  ? 'Sinopse não informada pelo servidor Jellyfin.'
                  : 'Sinopse ainda não carregada.')}
            </p>

            {/* Editorial Metadata Grid */}
            {primaryMedia ? (
              <div className="grid grid-cols-2 gap-3 rounded-xl border border-white/[0.07] bg-[#0b1019]/80 p-3.5 text-xs sm:grid-cols-4">
                <div>
                  <span className="block text-[10px] text-[#7c8da5]">Situação editorial</span>
                  <strong className="text-white">{publicationLabel(effectivePubStatus)}</strong>
                </div>
                <div>
                  <span className="block text-[10px] text-[#7c8da5]">Origem / Formato</span>
                  <strong className="text-white">
                    {target.kind === 'anilist' && target.mediaType === 'MANGA'
                      ? classifyMangaOrigin(primaryMedia)
                      : primaryMedia.format || 'Anime'}
                  </strong>
                </div>
                <div>
                  <span className="block text-[10px] text-[#7c8da5]">Lançamento</span>
                  <strong className="tabular-nums text-white">
                    {formatFuzzyDate(primaryMedia.startDate)}
                    {primaryMedia.endDate?.year ? ` → ${formatFuzzyDate(primaryMedia.endDate)}` : ''}
                  </strong>
                </div>
                <div>
                  <span className="block text-[10px] text-[#7c8da5]">Nota comunidade / Pop.</span>
                  <strong className="tabular-nums text-[#eab56b]">
                    {primaryMedia.averageScore != null ? `${primaryMedia.averageScore}/100` : '—'}
                    {primaryMedia.popularity ? ` · #${primaryMedia.popularity.toLocaleString('pt-BR')}` : ''}
                  </strong>
                </div>
                {target.kind === 'anilist' && (
                  <>
                    <div>
                      <span className="block text-[10px] text-[#7c8da5]">Nota AniList pessoal</span>
                      <strong className="tabular-nums text-white">
                        {target.entry.score > 0 ? `${target.entry.score.toFixed(1)} / 10` : '—'}
                      </strong>
                    </div>
                    <div>
                      <span className="block text-[10px] text-[#7c8da5]">Crítica Atlas (9 dim.)</span>
                      <strong className="tabular-nums text-[#43c9bf]">
                        {criticalAvg !== null ? `${criticalAvg.toFixed(2)} / 10` : 'Não avaliada'}
                      </strong>
                    </div>
                    <div>
                      <span className="block text-[10px] text-[#7c8da5]">Início / Conclusão pessoal</span>
                      <strong className="tabular-nums text-white">
                        {formatFuzzyDate(target.entry.startedAt)} → {formatFuzzyDate(target.entry.completedAt)}
                      </strong>
                    </div>
                    <div>
                      <span className="block text-[10px] text-[#7c8da5]">
                        {target.mediaType === 'MANGA' ? 'Volumes' : 'Duração / Estúdio'}
                      </span>
                      <strong className="tabular-nums text-white">
                        {target.mediaType === 'MANGA'
                          ? `${target.entry.progressVolumes || 0} / ${primaryMedia.volumes ?? '?'}`
                          : `${primaryMedia.duration ? `${primaryMedia.duration} min` : '—'} · ${
                              (primaryMedia.studios?.nodes || []).map((s) => s.name).slice(0, 2).join(', ') || '—'
                            }`}
                      </strong>
                    </div>
                  </>
                )}
              </div>
            ) : target.kind === 'crunchyroll' && watchMeta ? (
              <div className="grid grid-cols-2 gap-3 rounded-xl border border-white/[0.07] bg-[#0b1019]/80 p-3.5 text-xs sm:grid-cols-4">
                <div>
                  <span className="block text-[10px] text-[#7c8da5]">Formato / Biblioteca</span>
                  <strong className="text-white">
                    {effectiveWatchKind === 'movie'
                      ? 'Filme'
                      : effectiveWatchKind === 'series'
                        ? 'Série'
                        : 'Anime'}{' '}
                    · {watchMeta.libraryName || 'Jellyfin'}
                  </strong>
                </div>
                <div>
                  <span className="block text-[10px] text-[#7c8da5]">Ano / Classificação</span>
                  <strong className="tabular-nums text-white">
                    {watchMeta.year || '—'}
                    {watchMeta.officialRating ? ` · ${watchMeta.officialRating}` : ''}
                  </strong>
                </div>
                <div>
                  <span className="block text-[10px] text-[#7c8da5]">Avaliação Jellyfin</span>
                  <strong className="tabular-nums text-[#eab56b]">
                    {watchMeta.communityRating != null
                      ? `★ ${watchMeta.communityRating.toFixed(1)} / 10`
                      : '—'}
                  </strong>
                </div>
                <div>
                  <span className="block text-[10px] text-[#7c8da5]">
                    {effectiveWatchKind === 'movie' ? 'Duração / Exibido em' : 'Duração acumulada'}
                  </span>
                  <strong className="tabular-nums text-white">
                    {watchMeta.totalDurationMs > 0
                      ? `${Math.floor(watchMeta.totalDurationMs / 3600000)}h ${String(
                          Math.round((watchMeta.totalDurationMs % 3600000) / 60000),
                        ).padStart(2, '0')}min`
                      : target.group.latestDate
                        ? formatIsoDate(target.group.latestDate)
                        : '—'}
                  </strong>
                </div>
              </div>
            ) : null}

            <div className="max-w-xl space-y-2">
              {target.kind === 'crunchyroll' ? (
                effectiveWatchKind === 'movie' ? (
                  <p className="tabular-nums text-xs text-[#cbd5e1]">
                    {target.group.completeCount > 0 ? 'Assistido' : 'Reprodução parcial'}
                    {target.group.latestDate ? ` em ${formatIsoDate(target.group.latestDate)}` : ''}
                  </p>
                ) : (
                  <ProgressBar
                    model={computeAnimeWatchProgress(
                      target.group.rows,
                      isNonAnimeWatch
                        ? animeMetadata[target.group.id]
                        : resolveEffectiveAnimeMetadata(
                            target.group.rows,
                            animeMetadata[target.group.id],
                            primaryMedia,
                            cachedCrunchyCover,
                          ),
                    )}
                    unit="episódios assistidos"
                  />
                )
              ) : target.mediaType === 'MANGA' ? (
                <>
                  <ProgressBar
                    model={computeMangaProgress(
                      target.entry,
                      chapterRefs[String(target.entry.media.id)],
                      chapterSources[String(target.entry.media.id)],
                    )}
                    unit="capítulos lidos"
                    entryStatus={target.entry.status}
                    publicationStatus={effectivePubStatus}
                  />
                  {chapterRefSource && (
                    <p className="tabular-nums text-[11px] text-[#8d9fb6]">
                      Original: {chapterRefSource.original_chapters ?? '—'} ({chapterRefSource.original_source || 'sem fonte'}) ·{' '}
                      Tradução: {chapterRefSource.translated_chapters ?? '—'} ({chapterRefSource.translation_source || 'sem fonte'}) ·{' '}
                      Verificado em {formatIsoDate(chapterRefSource.checkedAt)}
                    </p>
                  )}
                  {onSaveChapterRef && (
                    <div className="pt-1">
                      {editingChapterRef ? (
                        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-white/10 bg-[#0b1019] p-2.5">
                          <label className="flex items-center gap-2 text-[11px] text-[#cbd5e1]">
                            Total de capítulos publicados:
                            <input
                              type="number"
                              min={1}
                              max={99999}
                              value={chapterRefDraft}
                              onChange={(e) => setChapterRefDraft(e.target.value)}
                              className="tabular-nums w-24 rounded border border-white/15 bg-[#090d14] px-2 py-1 text-xs text-white"
                            />
                          </label>
                          <button
                            type="button"
                            onClick={async () => {
                              const parsed = Number(chapterRefDraft);
                              await onSaveChapterRef(
                                target.entry.media.id,
                                Number.isInteger(parsed) && parsed > 0 ? parsed : null,
                              );
                              setEditingChapterRef(false);
                            }}
                            className="rounded bg-[#eab56b] px-2.5 py-1 text-[11px] font-bold text-[#140e06]"
                          >
                            Salvar ref.
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingChapterRef(false)}
                            className="text-[11px] text-[#9eb0c7] hover:text-white"
                          >
                            Cancelar
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            const currentManual = chapterRefs[String(target.entry.media.id)];
                            setChapterRefDraft(
                              currentManual
                                ? String(currentManual)
                                : String(
                                    chapterRefSource?.original_chapters ||
                                      target.entry.progress ||
                                      '',
                                  ),
                            );
                            setEditingChapterRef(true);
                          }}
                          className="text-[11px] font-medium text-[#eab56b] hover:underline"
                        >
                          {chapterRefs[String(target.entry.media.id)]
                            ? `Referência manual: ${chapterRefs[String(target.entry.media.id)]} cap. (editar)`
                            : 'Ajustar referência manual de capítulos'}
                        </button>
                      )}
                    </div>
                  )}
                </>
              ) : (
                <ProgressBar
                  model={computeProgress(
                    target.entry.progress,
                    publishedAnimeCount(primaryMedia),
                    target.entry.status === 'COMPLETED',
                  )}
                  unit="episódios assistidos"
                  entryStatus={target.entry.status}
                />
              )}
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-2">
              {target.kind === 'anilist' && (
                <button
                  type="button"
                  onClick={() => onEditModal(target)}
                  className="rounded-lg bg-[#eab56b] px-4 py-2 text-xs font-bold text-[#140e06] transition hover:brightness-105"
                >
                  Editar avaliação crítica e título
                </button>
              )}

              {target.kind === 'crunchyroll' && !isNonAnimeWatch && (
                <button
                  type="button"
                  disabled={searchingMatch}
                  onClick={() =>
                    handleSearchMatch(
                      extractAnimeSearchQueries(target.group.title)[0] || target.group.title,
                    )
                  }
                  className="inline-flex items-center gap-2 rounded-lg bg-[#43c9bf] px-4 py-2 text-xs font-bold text-[#081314] transition hover:brightness-105"
                >
                  <Search className="h-3.5 w-3.5" aria-hidden="true" />
                  {searchingMatch
                    ? 'Buscando no AniList…'
                    : primaryMedia?.id
                      ? 'Alterar correspondência no AniList'
                      : 'Associar obra no AniList'}
                </button>
              )}

              {target.kind === 'crunchyroll' && onReclassifyWatchGroup && (
                <div
                  role="group"
                  aria-label="Categoria no Atlas"
                  className="inline-flex flex-wrap items-center gap-1 rounded-lg border border-white/10 bg-[#0b1019] p-1"
                >
                  <span className="px-2 text-[10px] font-semibold uppercase tracking-wider text-[#7c8da5]">
                    Seção:
                  </span>
                  {(
                    [
                      ['anime', 'Animes'],
                      ['series', 'Séries'],
                      ['movie', 'Filmes'],
                    ] as const
                  ).map(([kindKey, label]) => {
                    const active = effectiveWatchKind === kindKey;
                    return (
                      <button
                        key={kindKey}
                        type="button"
                        aria-pressed={active}
                        onClick={async () => {
                          if (active) return;
                          await onReclassifyWatchGroup(target.group.id, kindKey);
                          setStatusMsg(`Movido para ${label}.`);
                        }}
                        className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition ${
                          active
                            ? kindKey === 'anime'
                              ? 'bg-[#43c9bf] text-[#081314]'
                              : 'bg-violet-400 text-[#120b24]'
                            : 'text-[#9eb0c7] hover:bg-white/[0.06] hover:text-white'
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              )}

              {primaryMedia?.id && !isNonAnimeWatch && (
                <a
                  href={
                    isSafeHttpUrl(primaryMedia.siteUrl)
                      ? primaryMedia.siteUrl!
                      : `https://anilist.co/${
                          target.kind === 'crunchyroll' || target.mediaType === 'ANIME'
                            ? 'anime'
                            : 'manga'
                        }/${primaryMedia.id}`
                  }
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-4 py-2 text-xs font-medium text-[#d7e0ec] hover:border-white/30"
                >
                  Ver no AniList <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
              )}

              {target.kind === 'anilist' &&
                target.entry.status !== 'DISCOVER' &&
                onRemoveFromLibrary &&
                (confirmRemove ? (
                  <div className="inline-flex items-center gap-2 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-1.5">
                    <span className="text-xs text-rose-200">Remover da lista local?</span>
                    <button
                      type="button"
                      disabled={removing}
                      onClick={async () => {
                        setRemoving(true);
                        try {
                          await onRemoveFromLibrary(target.mediaType, target.entry.media.id);
                        } finally {
                          setRemoving(false);
                          setConfirmRemove(false);
                        }
                      }}
                      className="rounded bg-rose-500 px-2.5 py-1 text-[11px] font-bold text-white disabled:opacity-50"
                    >
                      {removing ? 'Removendo…' : 'Confirmar'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmRemove(false)}
                      className="text-[11px] text-[#cbd5e1] hover:text-white"
                    >
                      Cancelar
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmRemove(true)}
                    className="rounded-lg border border-white/10 px-3 py-2 text-xs text-[#9eb0c7] transition hover:border-rose-500/40 hover:text-rose-200"
                  >
                    Remover da lista
                  </button>
                ))}
            </div>

            {statusMsg && (
              <p role="status" className="text-xs text-[#43c9bf]">
                {statusMsg}
              </p>
            )}
          </div>
        </div>
      </section>

      {/* Personal 9-dimension Breakdown if rated */}
      {Object.keys(normalizedDims).length > 0 && (
        <section className="rounded-2xl border border-white/[0.07] bg-[#111824] p-6">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="font-display text-lg font-semibold text-white">
              Avaliação crítica pessoal (9 dimensões)
            </h2>
            <span className="tabular-nums text-sm font-bold text-[#eab56b]">
              Média {criticalAvg?.toFixed(2)} / 10
            </span>
          </div>
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
            {CRITICAL_DIMENSIONS.map((dim) => {
              const val = normalizedDims[dim];
              return (
                <div key={dim} className="rounded-xl border border-white/[0.06] bg-[#0b1019] p-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-[#cbd5e1]">{dim}</span>
                    <strong className="tabular-nums text-[#eab56b]">
                      {val !== undefined ? val.toFixed(1) : '—'}
                    </strong>
                  </div>
                  <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[#182233]">
                    <div
                      className="h-full rounded-full bg-[#eab56b]"
                      style={{ width: `${val !== undefined ? (val / 10) * 100 : 0}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Crunchyroll AniList Match Picker */}
      {target.kind === 'crunchyroll' && !isNonAnimeWatch && candidates.length > 0 && (
        <section className="space-y-4 rounded-2xl border border-[#43c9bf]/30 bg-[#111824] p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-semibold text-white">
                Selecione a correspondência no AniList
              </h2>
              <p className="text-xs text-[#8d9fb6]">
                Confirme a temporada correspondente para calcular o percentual exato de episódios.
              </p>
            </div>
            <label className="flex items-center gap-2 text-xs text-[#cbd5e1]">
              Temporada no Crunchyroll:
              <input
                type="number"
                min={0}
                max={50}
                value={confirmSeason}
                onChange={(e) => setConfirmSeason(e.target.value)}
                className="tabular-nums w-16 rounded-lg border border-white/15 bg-[#090d14] px-2 py-1 text-xs text-white"
              />
            </label>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 md:grid-cols-6">
            {candidates.map((cand) => (
              <button
                key={cand.id}
                type="button"
                onClick={() => handleLinkCandidate(cand)}
                className="flex flex-col overflow-hidden rounded-xl border border-white/10 bg-[#0b1019] text-left transition hover:border-[#43c9bf]"
              >
                <div className="aspect-[2/3] w-full">
                  <MediaImage src={resolveCoverUrl(cand)} alt={resolveMediaTitle(cand)} kind="anime" />
                </div>
                <div className="p-2.5">
                  <p className="line-clamp-2 text-xs font-semibold text-white">
                    {resolveMediaTitle(cand)}
                  </p>
                  <p className="mt-1 text-[11px] text-[#8d9fb6]">
                    {cand.seasonYear || '—'} · {cand.format || 'Anime'}
                  </p>
                </div>
              </button>
            ))}
          </div>
        </section>
      )}

      {loading && <p className="text-sm text-[#9eb0c7]">Carregando universo, equipe e notas da comunidade…</p>}
      {error && <p className="text-sm text-rose-300">{error}</p>}

      {!isNonAnimeWatch && franchiseRoot && (
        <div className="space-y-6">
          {/* Unified Franchise Timeline: Seasons, Movies, OVAs, ONAs, Spin-offs */}
          <section className="rounded-2xl border border-white/[0.07] bg-[#111824] p-6">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div>
                <h2 className="font-display text-lg font-semibold text-white">
                  Universo da Franquia: Temporadas, Filmes, OVAs, ONAs e Spin-offs
                </h2>
                {target.kind === 'crunchyroll' && watchedSeasons.length > 1 && (
                  <p className="mt-1 text-xs text-[#9eb0c7]">
                    Série unificada no Atlas ({watchedSeasons.length} temporadas no histórico:{' '}
                    {watchedSeasons.map((s) => `T${s}`).join(', ')}). Clique em qualquer entrada abaixo para abrir o dossiê completo.
                  </p>
                )}
              </div>
              {franchiseTimeline.animeEntries.length > 0 && (
                <span className="tabular-nums text-xs text-[#8d9fb6]">
                  {franchiseTimeline.animeEntries.length} obras relacionadas
                </span>
              )}
            </div>

            {franchiseTimeline.animeEntries.length > 0 ? (
              <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4 md:grid-cols-6">
                {franchiseTimeline.animeEntries.map((item) => {
                  const node = item.media;
                  const inAnime = allAnimeEntries.some((x) => x.media.id === node.id);
                  const year = node.seasonYear || node.startDate?.year;
                  const formatLabel =
                    FRANCHISE_FORMAT_LABELS[node.format || ''] || node.format || 'Anime';
                  const relationLabel =
                    RELATION_LABELS[item.relationType] || item.relationType;
                  const epText = node.episodes ? `${node.episodes} ep.` : '';
                  const safeAniListUrl = isSafeHttpUrl(node.siteUrl)
                    ? node.siteUrl!
                    : `https://anilist.co/anime/${node.id}`;
                  return (
                    <div
                      key={node.id}
                      className="flex flex-col overflow-hidden rounded-xl border border-white/[0.08] bg-[#0b1019] transition hover:border-[#eab56b]/45"
                    >
                      <button
                        type="button"
                        onClick={() => onOpenAnimeAniList(node.id, node as AniListMedia)}
                        className="flex flex-1 flex-col text-left"
                      >
                        <div className="relative aspect-[2/3] w-full overflow-hidden">
                          <MediaImage
                            src={resolveCoverUrl(node)}
                            alt={resolveMediaTitle(node, aliases)}
                            kind="anime"
                          />
                          <span className="absolute left-2 top-2 rounded bg-[#0b1019]/90 px-1.5 py-0.5 text-[10px] font-semibold text-[#eab56b] ring-1 ring-white/10">
                            {formatLabel}
                          </span>
                          {inAnime && (
                            <span className="absolute right-2 top-2 rounded bg-[#43c9bf]/90 px-1.5 py-0.5 text-[10px] font-bold text-[#081314]">
                              Na coleção
                            </span>
                          )}
                        </div>
                        <div className="flex flex-1 flex-col justify-between gap-1.5 p-2.5">
                          <div>
                            <p className="text-[10px] font-medium text-[#eab56b]">{relationLabel}</p>
                            <p className="mt-0.5 line-clamp-2 text-xs font-semibold text-white">
                              {resolveMediaTitle(node, aliases)}
                            </p>
                          </div>
                          <p className="tabular-nums text-[11px] text-[#8d9fb6]">
                            {[year || '—', epText, node.averageScore != null ? `${node.averageScore}/100` : '']
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                        </div>
                      </button>
                      <div className="flex items-center justify-between border-t border-white/[0.06] px-2.5 py-1.5">
                        <button
                          type="button"
                          onClick={() => onOpenAnimeAniList(node.id, node as AniListMedia)}
                          className="text-[11px] font-semibold text-[#eab56b] hover:underline"
                        >
                          Abrir dossiê
                        </button>
                        <a
                          href={safeAniListUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`Abrir ${resolveMediaTitle(node, aliases)} no AniList`}
                          className="text-[#7c8da5] hover:text-white"
                        >
                          <ExternalLink className="h-3 w-3" aria-hidden="true" />
                        </a>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="mt-3 text-xs text-[#7c8da5]">
                Nenhuma temporada, filme, OVA, ONA ou spin-off adicional informado pelo AniList.
              </p>
            )}
          </section>

          {/* Source Material & Manga / Light Novel Adaptations */}
          {franchiseTimeline.sourceEntries.length > 0 && (
            <section className="rounded-2xl border border-white/[0.07] bg-[#111824] p-6">
              <h2 className="font-display text-lg font-semibold text-white">
                Obra Original e Adaptações (Mangá / Light Novel)
              </h2>
              <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4 md:grid-cols-6">
                {franchiseTimeline.sourceEntries.map((item) => {
                  const node = item.media;
                  const inManga = allMangaEntries.some((x) => x.media.id === node.id);
                  const year = node.seasonYear || node.startDate?.year;
                  const formatLabel =
                    FRANCHISE_FORMAT_LABELS[node.format || ''] || node.format || 'Mangá';
                  const relationLabel =
                    RELATION_LABELS[item.relationType] || item.relationType;
                  const chapText = node.chapters ? `${node.chapters} cap.` : '';
                  const safeAniListUrl = isSafeHttpUrl(node.siteUrl)
                    ? node.siteUrl!
                    : `https://anilist.co/manga/${node.id}`;
                  return (
                    <div
                      key={node.id}
                      className="flex flex-col overflow-hidden rounded-xl border border-white/[0.08] bg-[#0b1019] transition hover:border-[#43c9bf]/45"
                    >
                      <button
                        type="button"
                        onClick={() => onOpenManga(node.id, node as AniListMedia)}
                        className="flex flex-1 flex-col text-left"
                      >
                        <div className="relative aspect-[2/3] w-full overflow-hidden">
                          <MediaImage
                            src={resolveCoverUrl(node)}
                            alt={resolveMediaTitle(node, aliases)}
                            kind="manga"
                          />
                          <span className="absolute left-2 top-2 rounded bg-[#0b1019]/90 px-1.5 py-0.5 text-[10px] font-semibold text-[#43c9bf] ring-1 ring-white/10">
                            {formatLabel}
                          </span>
                          {inManga && (
                            <span className="absolute right-2 top-2 rounded bg-[#43c9bf]/90 px-1.5 py-0.5 text-[10px] font-bold text-[#081314]">
                              Na sua coleção
                            </span>
                          )}
                        </div>
                        <div className="flex flex-1 flex-col justify-between gap-1.5 p-2.5">
                          <div>
                            <p className="text-[10px] font-medium text-[#43c9bf]">{relationLabel}</p>
                            <p className="mt-0.5 line-clamp-2 text-xs font-semibold text-white">
                              {resolveMediaTitle(node, aliases)}
                            </p>
                          </div>
                          <p className="tabular-nums text-[11px] text-[#8d9fb6]">
                            {[year || '—', chapText, node.averageScore != null ? `${node.averageScore}/100` : '']
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                        </div>
                      </button>
                      <div className="flex items-center justify-between border-t border-white/[0.06] px-2.5 py-1.5">
                        <button
                          type="button"
                          onClick={() => onOpenManga(node.id, node as AniListMedia)}
                          className="text-[11px] font-semibold text-[#43c9bf] hover:underline"
                        >
                          Abrir dossiê
                        </button>
                        <a
                          href={safeAniListUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`Abrir ${resolveMediaTitle(node, aliases)} no AniList`}
                          className="text-[#7c8da5] hover:text-white"
                        >
                          <ExternalLink className="h-3 w-3" aria-hidden="true" />
                        </a>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      )}

      {!isNonAnimeWatch && details && (
        <div className="space-y-8">

          {/* Community Recommendations from AniList (separated from Official Relations) */}
          <section className="rounded-2xl border border-white/[0.07] bg-[#111824] p-6">
            <h2 className="font-display text-lg font-semibold text-white">
              Recomendações da comunidade AniList
            </h2>
            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4 md:grid-cols-6">
              {(details.recommendations?.nodes || [])
                .filter((n) => n.mediaRecommendation)
                .slice(0, 12)
                .map((rec, idx) => {
                  const node = rec.mediaRecommendation!;
                  const inManga = node.type === 'MANGA' && allMangaEntries.some((x) => x.media.id === node.id);
                  const inAnime = node.type === 'ANIME' && allAnimeEntries.some((x) => x.media.id === node.id);
                  return (
                    <div
                      key={`${node.id}-${idx}`}
                      className="flex flex-col overflow-hidden rounded-xl border border-white/[0.08] bg-[#0b1019]"
                    >
                      <a
                        href={
                          isSafeHttpUrl(node.siteUrl)
                            ? node.siteUrl!
                            : `https://anilist.co/${node.type === 'ANIME' ? 'anime' : 'manga'}/${node.id}`
                        }
                        target="_blank"
                        rel="noopener noreferrer"
                        className="aspect-[2/3] w-full overflow-hidden"
                      >
                        <MediaImage
                          src={resolveCoverUrl(node)}
                          alt={resolveMediaTitle(node, aliases)}
                          kind={node.type === 'ANIME' ? 'anime' : 'manga'}
                        />
                      </a>
                      <div className="flex flex-1 flex-col justify-between gap-2 p-2.5">
                        <div>
                          <p className="tabular-nums text-[10px] font-medium text-[#43c9bf]">
                            {rec.rating != null ? `Votos: ${rec.rating}` : 'Recomendado'}
                          </p>
                          <p className="mt-0.5 line-clamp-2 text-xs font-semibold text-white">
                            {resolveMediaTitle(node, aliases)}
                          </p>
                        </div>
                        {(inManga || inAnime) && (
                          <button
                            type="button"
                            onClick={() =>
                              inManga ? onOpenManga(node.id) : onOpenAnimeAniList(node.id)
                            }
                            className="rounded border border-[#43c9bf]/40 px-2 py-1 text-[11px] font-medium text-[#43c9bf] hover:bg-[#43c9bf]/10"
                          >
                            Ver no Atlas
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              {!(details.recommendations?.nodes || []).filter((n) => n.mediaRecommendation).length && (
                <p className="col-span-full text-xs text-[#7c8da5]">
                  Nenhuma recomendação da comunidade retornada pelo AniList.
                </p>
              )}
            </div>
          </section>

          {/* Characters & Staff */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <section className="rounded-2xl border border-white/[0.07] bg-[#111824] p-6">
              <h2 className="font-display text-lg font-semibold text-white">Personagens</h2>
              <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                {(details.characters?.edges || []).slice(0, 12).map((c, idx) => (
                  <div
                    key={idx}
                    className="flex items-center gap-3 rounded-xl border border-white/[0.06] bg-[#0b1019] p-2.5"
                  >
                    <div className="h-12 w-10 shrink-0 overflow-hidden rounded-md">
                      <MediaImage
                        src={c.node?.image?.medium}
                        alt={c.node?.name?.full || 'Personagem'}
                      />
                    </div>
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-white">
                        {c.node?.name?.full || '—'}
                      </p>
                      <p className="truncate text-[11px] text-[#8d9fb6]">{c.role || ''}</p>
                    </div>
                  </div>
                ))}
              </div>
            </section>

            <section className="rounded-2xl border border-white/[0.07] bg-[#111824] p-6">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="font-display text-lg font-semibold text-white">
                  Staff completo ({(details.staff?.edges || primaryMedia?.staff?.edges || []).length})
                </h2>
                {loadingMoreStaff && (
                  <span className="text-[11px] text-[#8d9fb6]">Carregando restante do staff…</span>
                )}
              </div>
              <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                {(details.staff?.edges || primaryMedia?.staff?.edges || []).map((s, idx) => (
                  <div
                    key={`${s.node?.id ?? idx}-${s.role ?? ''}-${idx}`}
                    className="flex items-center gap-3 rounded-xl border border-white/[0.06] bg-[#0b1019] p-2.5"
                  >
                    <div className="h-12 w-10 shrink-0 overflow-hidden rounded-md">
                      <MediaImage src={s.node?.image?.medium} alt={s.node?.name?.full || 'Equipe'} />
                    </div>
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-white">
                        {s.node?.name?.full || '—'}
                      </p>
                      <p className="truncate text-[11px] text-[#8d9fb6]">
                        {translateStaffRole(s.role)}
                      </p>
                    </div>
                  </div>
                ))}
                {!(details.staff?.edges || primaryMedia?.staff?.edges || []).length && (
                  <p className="col-span-full text-xs text-[#7c8da5]">
                    Nenhum membro de staff informado pelo AniList.
                  </p>
                )}
              </div>
            </section>
          </div>

          {/* Community Score Distribution + Trailer */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <section className="rounded-2xl border border-white/[0.07] bg-[#111824] p-6">
              <h2 className="font-display text-lg font-semibold text-white">
                Notas da comunidade AniList
              </h2>
              <div className="mt-4 space-y-2">
                {scoreDist.length ? (
                  scoreDist.map((d) => (
                    <div key={d.score} className="grid grid-cols-[36px_1fr_64px] items-center gap-3 text-xs">
                      <span className="tabular-nums font-medium text-[#cbd5e1]">{d.score}</span>
                      <div className="h-2 overflow-hidden rounded-full bg-[#1a2436]">
                        <div
                          className="h-full rounded-full bg-[#eab56b]"
                          style={{ width: `${(d.amount / maxDist) * 100}%` }}
                        />
                      </div>
                      <span className="tabular-nums text-right text-[#8d9fb6]">
                        {d.amount.toLocaleString('pt-BR')}
                      </span>
                    </div>
                  ))
                ) : (
                  <p className="text-xs text-[#7c8da5]">Distribuição indisponível.</p>
                )}
              </div>
            </section>

            <section className="rounded-2xl border border-white/[0.07] bg-[#111824] p-6">
              <h2 className="font-display text-lg font-semibold text-white">Trailer e Tags</h2>
              {trailerUrl ? (
                <a
                  href={trailerUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-4 inline-flex items-center gap-2 rounded-xl border border-[#eab56b]/30 bg-[#0b1019] px-4 py-3 text-xs font-semibold text-[#eab56b] hover:bg-[#eab56b]/10"
                >
                  Assistir trailer oficial <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
              ) : (
                <p className="mt-3 text-xs text-[#7c8da5]">Nenhum trailer informado pelo AniList.</p>
              )}

              {primaryMedia?.tags?.length ? (
                <div className="mt-4 flex flex-wrap gap-2">
                  {primaryMedia.tags.slice(0, 12).map((t) => (
                    <span
                      key={t.name}
                      className="rounded border border-white/10 bg-[#0b1019] px-2.5 py-1 text-[11px] text-[#cbd5e1]"
                    >
                      {t.name}
                      {t.rank != null ? ` (${t.rank}%)` : ''}
                    </span>
                  ))}
                </div>
              ) : null}
            </section>
          </div>
        </div>
      )}

      {/* Crunchyroll / Jellyfin Watch History in Dossier */}
      {target.kind === 'crunchyroll' && (
        <section className="rounded-2xl border border-white/[0.07] bg-[#111824] p-6">
          <h2 className="font-display text-lg font-semibold text-white">
            {effectiveWatchKind === 'movie' ? 'Registro de exibição' : 'Histórico de episódios'}
          </h2>
          <div className="mt-4 divide-y divide-white/[0.06]">
            {target.group.rows
              .slice()
              .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))
              .map((r) => (
                <div key={r.id} className="grid grid-cols-[100px_1fr_auto] gap-4 py-2.5 text-xs">
                  <span className="tabular-nums text-[#8d9fb6]">{formatIsoDate(r.date)}</span>
                  <span className="text-white">
                    {effectiveWatchKind === 'movie'
                      ? watchMeta?.libraryName
                        ? `Exibição completa (${watchMeta.libraryName})`
                        : 'Exibição completa'
                      : `${r.metadata ? `Temporada ${r.season ?? '?'} · Episódio ${r.episode ?? '?'}` : 'Sem metadados'}${
                          r.title ? ` — ${r.title}` : ''
                        }`}
                  </span>
                  <span className={r.completed ? 'text-emerald-400' : 'text-[#9eb0c7]'}>
                    {r.completed ? 'Concluída' : 'Não concluída'}
                  </span>
                </div>
              ))}
          </div>
        </section>
      )}

      {/* Local Similar Works */}
      {similarLocal.length > 0 && (
        <section className="rounded-2xl border border-white/[0.07] bg-[#111824] p-6">
          <h2 className="font-display text-lg font-semibold text-white">
            Semelhantes na sua biblioteca
          </h2>
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4 md:grid-cols-6">
            {similarLocal.map(({ entry, common }) => (
              <button
                key={entry.media.id}
                type="button"
                onClick={() =>
                  entry.media_type === 'ANIME'
                    ? onOpenAnimeAniList(entry.media.id)
                    : onOpenManga(entry.media.id)
                }
                className="flex flex-col overflow-hidden rounded-xl border border-white/[0.07] bg-[#0b1019] text-left transition hover:border-[#eab56b]/50"
              >
                <div className="aspect-[2/3] w-full">
                  <MediaImage
                    src={resolveCoverUrl(entry.media)}
                    alt={resolveMediaTitle(entry.media, aliases)}
                    kind={entry.media_type === 'ANIME' ? 'anime' : 'manga'}
                  />
                </div>
                <div className="p-2.5">
                  <p className="line-clamp-2 text-xs font-semibold text-white">
                    {resolveMediaTitle(entry.media, aliases)}
                  </p>
                  <p className="mt-1 text-[11px] text-[#8d9fb6]">{common} gêneros em comum</p>
                </div>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
