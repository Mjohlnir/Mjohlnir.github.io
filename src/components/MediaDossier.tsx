import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Calendar, CheckCircle2, ChevronLeft, ChevronRight, ExternalLink, Plus, Search, Trash2 } from 'lucide-react';
import { CommunityReviewsPanel } from '@/src/components/CommunityReviewsPanel';
import { MediaImage } from '@/src/components/MediaImage';
import type { ModalTarget } from '@/src/components/MediaModal';
import PersonDossierModal, { type PersonDossierTarget } from '@/src/components/PersonDossierModal';
import StudioDossierModal, { type StudioDossierTarget } from '@/src/components/StudioDossierModal';
import { ProgressBar } from '@/src/components/ProgressBar';
import {
  buildFranchiseTimeline,
  fetchMainlineSeriesEpisodes,
  fetchRemainingStaffEdges,
  readCachedAnimeExternalMeta,
  searchAnimeOnAniList,
  type FranchiseRelationEntry,
} from '@/src/lib/anilist';
import {
  fetchFranchiseRelationsCloudFirst,
  fetchMediaDossierCloudFirst,
} from '@/src/lib/cloud';
import { loadSavedJellyfinSession, readJellyfinCatalogCache } from '@/src/lib/jellyfin';
import { loadSavedPlexSession } from '@/src/lib/plex';
import {
  aggregateWatchGroupMeta,
  ANIME_MATCHER_VERSION,
  ANIME_STATUS_LABELS,
  buildActivityDateOverrideKeyForAnime,
  buildActivityDateOverrideKeyForGroup,
  buildActivityDateOverrideKeyForManga,
  buildAmbiguousMediaTitleKeys,
  buildAniListAnimeExternalLinks,
  buildAnimeSeasonWatchLinks,
  buildFranchiseStreamingLinksMap,
  buildWatchEpisodeLinks,
  buildWatchGroupExternalLinks,
  classifyMangaOrigin,
  classifyWatchGroupSeasons,
  compareWatchEventsByDayAndEpisode,
  consolidateWatchEpisodeRows,
  CRITICAL_DIMENSIONS,
  countStreamingEpisodesForAniListEntry,
  extractAniListStudioNames,
  extractAnimeSearchQueries,
  findBestAniListCandidate,
  findBestAnimeEntryForSeries,
  findJellyfinCatalogMatch,
  formatCompactWatchProviderLabel,
  formatDisplayJellyfinLibraryName,
  formatFuzzyDate,
  formatIsoDate,
  formatMediaFormatLabel,
  formatOverrideDateShort,
  formatWatchProviderLabel,
  resolvePrimaryStreamingProvider,
  getCriticalMean,
  getGroupLatestThumbnail,
  inferGroupSingleSeason,
  isAnimeByTmdbMetadata,
  isCompatibleCachedAnimeMatch,
  isSafeHttpUrl,
  isUnidentifiedWatchTitle,
  MANGA_STATUS_LABELS,
  normalizeActivityOverrideDate,
  normalizeCriticalDimensions,
  publicationLabel,
  readAnimeCoverCache,
  RELATION_LABELS,
  resolveCoverUrl,
  resolveCreators,
  resolveEffectiveAniListStatus,
  resolveEffectiveAnimeMetadata,
  resolveEffectivePublicationStatus,
  resolveMatchedAnimeEntryForGroup,
  resolveMediaDisplayTitle,
  resolveMediaTitle,
  resolveTrailerEmbedUrl,
  resolveWatchGroupTitle,
  stripHtml,
  translateGenre,
  translateStaffRole,
  translateTag,
  writeAnimeCoverCache,
} from '@/src/lib/mediaHelpers';
import {
  BROAD_CROSS_MEDIA_GENRES,
  buildCandidateSummary,
  buildTmdbCoverCacheItem,
  extractTmdbSearchQueries,
  fetchTmdbDossierCloud,
  findCrossMediaAnimeMangaMatches,
  findCrossMediaTmdbMatches,
  formatTmdbSeasonTitle,
  isRichThematicMatch,
  readTmdbCoverCache,
  resolveEffectiveSeriesMetadata,
  resolvePreferredTmdbTitle,
  resolveTmdbSeasonOverview,
  runUnifiedTmdbSearchPipeline,
  searchTmdbBestMatchWithFallback,
  TMDB_MATCHER_VERSION,
  translateTmdbJob,
  translateTmdbStatus,
  writeTmdbCoverCache,
} from '@/src/lib/tmdb';
import {
  computeAnimeWatchProgress,
  computeMangaProgress,
  computeManualWatchProgress,
  computeProgress,
  countUniqueCompletedEpisodes,
  normalizeSearchText,
  publishedAnimeCount,
} from '@/src/lib/progress';
import type {
  ActivityDateOverride,
  ActivityDateOverridesMap,
  AniListMedia,
  AnimeCoverCacheItem,
  AnimeSeriesGroup,
  AnimeSeriesMetadata,
  AtlasReview,
  AtlasUserRole,
  ChapterReference,
  ComicEntry,
  LibraryEntry,
  ManualWatchEntriesMap,
  ManualWatchEntry,
  ManualWatchOrigin,
  ManualWatchRewatchEntry,
  ReviewCategory,
  TmdbCoverCacheItem,
  TmdbDossier,
  TmdbMediaType,
  TmdbSummaryItem,
  WatchMediaKind,
} from '@/src/types/atlas';

const RELATED_PER_PAGE = 12;
const MANUAL_WATCH_ORIGIN_LABELS: Record<ManualWatchOrigin, string> = {
  streaming: 'Streaming (não importado)',
  bluray: 'Blu-ray',
  tv: 'TV',
  cinema: 'Cinema',
  outro: 'Outro',
};

const FRANCHISE_FORMAT_LABELS: Record<string, string> = {
  TV: 'Anime',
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

function formatTmdbRuntime(minutes?: number | null): string {
  if (!minutes || !Number.isFinite(minutes) || minutes <= 0) return '';
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  if (h === 0) return `${m} min`;
  return m > 0 ? `${h}h ${String(m).padStart(2, '0')}min` : `${h}h`;
}

interface MediaDossierProps {
  target: ModalTarget;
  watchGroupKind?: WatchMediaKind;
  allMangaEntries: LibraryEntry[];
  allAnimeEntries: LibraryEntry[];
  comicsEntries?: ComicEntry[];
  animeGroups?: AnimeSeriesGroup[];
  allWatchGroups?: AnimeSeriesGroup[];
  seriesGroups?: AnimeSeriesGroup[];
  movieGroups?: AnimeSeriesGroup[];
  aliases: Record<string, string>;
  chapterRefs: Record<string, number>;
  chapterSources: Record<string, ChapterReference>;
  animeMetadata: Record<string, AnimeSeriesMetadata>;
  animeCoverCache?: Record<string, AnimeCoverCacheItem>;
  tmdbCoverCache?: Record<string, TmdbCoverCacheItem>;
  initialTmdbDossier?: TmdbDossier | null;
  mangaRatings: Record<string, Record<string, number>>;
  animeRatings: Record<string, Record<string, number>>;
  onBack: () => void;
  backLabel?: string;
  initialScrollY?: number | null;
  onEditModal: (target: ModalTarget) => void;
  onSaveCrunchyMetadata: (seriesId: string, patch: AnimeSeriesMetadata) => Promise<void>;
  onReclassifyWatchGroup?: (groupId: string, nextKind: WatchMediaKind | null) => Promise<void>;
  onUpdateAnimeCoverCache?: (
    patch: Record<string, AnimeCoverCacheItem>,
    options?: { flush?: boolean },
  ) => void;
  onUpdateTmdbCoverCache?: (
    patch: Record<string, TmdbCoverCacheItem>,
    options?: { flush?: boolean },
  ) => void;
  onSaveChapterRef?: (id: number, count: number | null) => Promise<void>;
  onRemoveFromLibrary?: (mediaType: 'MANGA' | 'ANIME', anilistId: number) => Promise<void>;
  onDeleteFromAtlas?: (target: ModalTarget) => Promise<void>;
  onOpenManga: (id: number, discoverMedia?: AniListMedia) => void;
  onOpenAnimeAniList: (id: number, discoverMedia?: AniListMedia) => void;
  onOpenAnimeSeries?: (seriesId: string) => void;
  onOpenTmdb?: (tmdbId: number, mediaType: TmdbMediaType, preview?: TmdbSummaryItem) => void;
  onOpenComic?: (comicId: string) => void;
  initialPerson?: PersonDossierTarget | null;
  onRememberPerson?: (person: PersonDossierTarget) => void;
  initialStudio?: StudioDossierTarget | null;
  onRememberStudio?: (studio: StudioDossierTarget) => void;
  onSelectTag?: (tagName: string) => void;
  onHydrateStaff?: (
    mediaType: 'MANGA' | 'ANIME',
    anilistId: number,
    staff: NonNullable<AniListMedia['staff']>,
  ) => void;
  onSaveRating?: (
    mediaType: 'MANGA' | 'ANIME',
    anilistId: number,
    dimensions: Record<string, number>,
  ) => Promise<void>;
  onSaveAlias?: (anilistId: number, alias: string) => Promise<void>;
  activityDateOverrides?: ActivityDateOverridesMap;
  onSaveActivityDateOverride?: (
    itemKey: string,
    override: ActivityDateOverride | null,
  ) => Promise<void>;
  manualWatchEntries?: ManualWatchEntriesMap;
  onSaveManualWatchEntry?: (entry: ManualWatchEntry | null, key: string) => Promise<void>;
  currentUserId?: string;
  currentUserRole?: AtlasUserRole;
  readOnly?: boolean;
  preloadedReviews?: AtlasReview[];
  onNotify?: (text: string, tone?: 'info' | 'error' | 'success') => void;
}

export function MediaDossier({
  target,
  watchGroupKind,
  allMangaEntries,
  allAnimeEntries,
  comicsEntries = [],
  animeGroups = [],
  allWatchGroups,
  seriesGroups = [],
  movieGroups = [],
  aliases,
  chapterRefs,
  chapterSources,
  animeMetadata,
  animeCoverCache,
  tmdbCoverCache,
  initialTmdbDossier = null,
  mangaRatings,
  animeRatings,
  onBack,
  backLabel,
  initialScrollY = null,
  onEditModal,
  onSaveCrunchyMetadata,
  onReclassifyWatchGroup,
  onUpdateAnimeCoverCache,
  onUpdateTmdbCoverCache,
  onSaveChapterRef,
  onRemoveFromLibrary,
  onDeleteFromAtlas,
  onOpenManga,
  onOpenAnimeAniList,
  onOpenAnimeSeries,
  onOpenTmdb,
  onOpenComic,
  initialPerson = null,
  onRememberPerson,
  initialStudio = null,
  onRememberStudio,
  onSelectTag,
  onHydrateStaff,
  onSaveRating,
  onSaveAlias,
  activityDateOverrides = {},
  onSaveActivityDateOverride,
  manualWatchEntries = {},
  onSaveManualWatchEntry,
  currentUserId,
  currentUserRole,
  readOnly = false,
  preloadedReviews,
  onNotify,
}: MediaDossierProps) {
  const [openReviewSignal, setOpenReviewSignal] = useState(0);
  const [relatedPage, setRelatedPage] = useState(0);
  const [crossMediaPage, setCrossMediaPage] = useState(0);
  const [aniRecsPage, setAniRecsPage] = useState(0);
  const [expandedSeasonKeys, setExpandedSeasonKeys] = useState<Record<string, boolean>>({});
  const [activePerson, setActivePerson] = useState<PersonDossierTarget | null>(initialPerson);
  const [activeStudio, setActiveStudio] = useState<StudioDossierTarget | null>(initialStudio);
  const [manualWatchOpen, setManualWatchOpen] = useState(false);
  const [manualWatchOrigin, setManualWatchOrigin] = useState<ManualWatchOrigin>('streaming');
  const [manualWatchDate, setManualWatchDate] = useState('');
  const [manualWatchStatus, setManualWatchStatus] = useState<'CURRENT' | 'COMPLETED'>('COMPLETED');
  const [manualWatchSeason, setManualWatchSeason] = useState<string>('');
  const [manualWatchEpisodes, setManualWatchEpisodes] = useState<string>('');
  const [manualWatchTotal, setManualWatchTotal] = useState<string>('');
  const [manualWatchError, setManualWatchError] = useState('');
  const [savingManualWatch, setSavingManualWatch] = useState(false);
  const [rewatchOpen, setRewatchOpen] = useState(false);
  const [rewatchOrigin, setRewatchOrigin] = useState<ManualWatchOrigin>('streaming');
  const [rewatchDate, setRewatchDate] = useState('');
  const [rewatchNote, setRewatchNote] = useState('');
  const manualDatePickerRef = useRef<HTMLInputElement | null>(null);
  const rewatchDatePickerRef = useRef<HTMLInputElement | null>(null);
  const overrideDatePickerRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setActivePerson(initialPerson ?? null);
  }, [initialPerson]);
  useEffect(() => {
    setActiveStudio(initialStudio ?? null);
  }, [initialStudio]);
  const [details, setDetails] = useState<AniListMedia | null>(null);
  const [hop2Media, setHop2Media] = useState<AniListMedia[]>([]);
  const [tmdbDossier, setTmdbDossier] = useState<TmdbDossier | null>(initialTmdbDossier);
  const [tmdbCandidates, setTmdbCandidates] = useState<TmdbSummaryItem[]>([]);
  const [tmdbQueryInput, setTmdbQueryInput] = useState('');
  const [tmdbSearchOpen, setTmdbSearchOpen] = useState(false);
  const [searchingTmdb, setSearchingTmdb] = useState(false);
  const [tmdbNotConfigured, setTmdbNotConfigured] = useState(false);
  const [autoMatchedTmdb, setAutoMatchedTmdb] = useState<TmdbSummaryItem | null>(null);

  const [loading, setLoading] = useState(false);
  const [loadingMoreStaff, setLoadingMoreStaff] = useState(false);
  const [error, setError] = useState('');
  const [showAllTags, setShowAllTags] = useState(false);

  // Crunchyroll AniList matching
  const [candidates, setCandidates] = useState<AniListMedia[]>([]);
  const [searchingMatch, setSearchingMatch] = useState(false);
  const [aniListSearchOpen, setAniListSearchOpen] = useState(() => {
    if (target.kind !== 'crunchyroll') return false;
    const isSeriesOrMovie =
      watchGroupKind === 'series' ||
      watchGroupKind === 'movie' ||
      (!watchGroupKind &&
        target.group.rows.some((r) => r.media_kind === 'series' || r.media_kind === 'movie'));
    if (isSeriesOrMovie) return false;
    const meta = animeMetadata[target.group.id];
    const cached = animeCoverCache?.[target.group.id];
    const hasResolvedName = Boolean(
      meta?.customTitle?.trim() || (cached?.title && !isUnidentifiedWatchTitle(cached.title)),
    );
    return isUnidentifiedWatchTitle(target.group.title) && !hasResolvedName && !meta?.anilistId;
  });
  const [aniListQueryInput, setAniListQueryInput] = useState('');
  const [customTitleInput, setCustomTitleInput] = useState('');
  const [savingCustomTitle, setSavingCustomTitle] = useState(false);
  const [confirmSeason, setConfirmSeason] = useState('1');
  const [statusMsg, setStatusMsg] = useState('');
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [confirmDeleteAtlasOpen, setConfirmDeleteAtlasOpen] = useState(false);
  const [deletingFromAtlas, setDeletingFromAtlas] = useState(false);
  const [deleteAtlasError, setDeleteAtlasError] = useState('');
  const [editingChapterRef, setEditingChapterRef] = useState(false);
  const [chapterRefDraft, setChapterRefDraft] = useState('');

  const [autoMatchedMedia, setAutoMatchedMedia] = useState<AniListMedia | null>(null);

  const jellyfinServerUrl = useMemo(() => loadSavedJellyfinSession()?.serverUrl || null, []);
  const plexServerUrl = useMemo(() => loadSavedPlexSession()?.serverUrl || null, []);
  const jellyfinCatalog = useMemo(
    () => readJellyfinCatalogCache(jellyfinServerUrl).items,
    [jellyfinServerUrl],
  );

  const targetIdentity =
    target.kind === 'anilist'
      ? `anilist:${target.mediaType}:${target.entry.media.id}`
      : target.kind === 'tmdb'
        ? `tmdb:${target.mediaType}:${target.tmdbId}`
        : `cr:${target.group.id}`;

  const activityOverrideKey =
    target.kind === 'anilist'
      ? target.mediaType === 'MANGA'
        ? buildActivityDateOverrideKeyForManga(target.entry.media.id)
        : buildActivityDateOverrideKeyForAnime(target.entry.media.id)
      : target.kind === 'crunchyroll'
        ? buildActivityDateOverrideKeyForGroup(target.group.id)
        : null;
  const currentActivityOverride = activityOverrideKey
    ? activityDateOverrides[activityOverrideKey]
    : undefined;
  const [manualDateDraft, setManualDateDraft] = useState(
    () => currentActivityOverride?.date || new Date().toISOString().slice(0, 10),
  );
  const [manualDateEditorOpen, setManualDateEditorOpen] = useState(false);
  const [savingActivityOverride, setSavingActivityOverride] = useState(false);
  const [historyViewMode, setHistoryViewMode] = useState<'season' | 'chronological'>('season');
  const [historyProviderFilter, setHistoryProviderFilter] = useState<string>('all');

  useEffect(() => {
    setManualDateDraft(currentActivityOverride?.date || new Date().toISOString().slice(0, 10));
    setManualDateEditorOpen(false);
  }, [targetIdentity, currentActivityOverride?.date]);

  useEffect(() => {
    setHistoryViewMode('season');
    setHistoryProviderFilter('all');
  }, [targetIdentity]);

  const onHydrateStaffRef = useRef(onHydrateStaff);
  onHydrateStaffRef.current = onHydrateStaff;
  const onUpdateAnimeCoverCacheRef = useRef(onUpdateAnimeCoverCache);
  onUpdateAnimeCoverCacheRef.current = onUpdateAnimeCoverCache;
  const onUpdateTmdbCoverCacheRef = useRef(onUpdateTmdbCoverCache);
  onUpdateTmdbCoverCacheRef.current = onUpdateTmdbCoverCache;
  const existingEntryStaffCountRef = useRef(0);
  existingEntryStaffCountRef.current =
    target.kind === 'anilist' ? target.entry.media.staff?.edges?.length || 0 : 0;
  const hydratedStaffCountsRef = useRef<Map<string, number>>(new Map());
  const autoSearchAttemptedRef = useRef<Set<string>>(new Set());
  const tmdbAutoSearchAttemptedRef = useRef<Set<string>>(new Set());
  const seriesTotalAttemptedRef = useRef<Set<string>>(new Set());

  const coverCache = useMemo(() => {
    void targetIdentity;
    return animeCoverCache ?? (readOnly ? {} : readAnimeCoverCache());
  }, [animeCoverCache, targetIdentity, readOnly]);

  const localTmdbCache = useMemo(() => {
    void targetIdentity;
    return tmdbCoverCache ?? (readOnly ? {} : readTmdbCoverCache());
  }, [tmdbCoverCache, targetIdentity, readOnly]);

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

  const savedWatchCustomTitle =
    target.kind === 'crunchyroll' ? animeMetadata[target.group.id]?.customTitle?.trim() || '' : '';
  const initialWatchTitle =
    target.kind === 'crunchyroll' ? savedWatchCustomTitle || target.group.title : '';

  const watchedSeasonSummary = useMemo(() => {
    if (target.kind !== 'crunchyroll') return { realSeasons: [] as number[], specialCount: 0 };
    return classifyWatchGroupSeasons(target.group.rows, initialWatchTitle);
  }, [target, initialWatchTitle]);
  const watchedSeasons = watchedSeasonSummary.realSeasons;
  const specialRowsCount = watchedSeasonSummary.specialCount;

  const matchedLocalEntry = useMemo(() => {
    if (target.kind !== 'crunchyroll' || isNonAnimeWatch) return null;
    if (isUnidentifiedWatchTitle(initialWatchTitle)) return null;
    return findBestAnimeEntryForSeries(initialWatchTitle, allAnimeEntries, aliases, singleSeason);
  }, [target, isNonAnimeWatch, initialWatchTitle, allAnimeEntries, aliases, singleSeason]);

  const cachedCrunchyCover =
    target.kind === 'crunchyroll' && !isNonAnimeWatch ? coverCache[target.group.id] : undefined;

  const resolvedCrunchyAniListId =
    target.kind === 'crunchyroll' && !isNonAnimeWatch
      ? animeMetadata[target.group.id]?.anilistId ??
        matchedLocalEntry?.anilist_id ??
        (!cachedCrunchyCover?.unmatched &&
        isCompatibleCachedAnimeMatch(initialWatchTitle, cachedCrunchyCover?.title, aliases)
          ? cachedCrunchyCover?.id
          : undefined) ??
        autoMatchedMedia?.id
      : undefined;

  const hasManualAniListLink =
    target.kind === 'crunchyroll' && Boolean(animeMetadata[target.group.id]?.anilistId);
  const rawTmdbCacheEntry =
    target.kind === 'crunchyroll' ? localTmdbCache[target.group.id] : undefined;
  const hasManualTmdbLink =
    target.kind === 'crunchyroll' && Boolean(animeMetadata[target.group.id]?.tmdbId);
  const hasLinkedTmdb =
    target.kind === 'crunchyroll' &&
    Boolean(
      hasManualTmdbLink ||
        (rawTmdbCacheEntry &&
          !rawTmdbCacheEntry.unmatched &&
          typeof rawTmdbCacheEntry.id === 'number' &&
          rawTmdbCacheEntry.id > 0),
    );
  const useTmdbFallbackForAnime =
    target.kind === 'crunchyroll' &&
    !isNonAnimeWatch &&
    !hasManualAniListLink &&
    (hasManualTmdbLink || (!resolvedCrunchyAniListId && hasLinkedTmdb));
  const isTmdbMode = target.kind === 'tmdb' || isNonAnimeWatch || useTmdbFallbackForAnime;

  const expectedTmdbType: TmdbMediaType | null =
    target.kind === 'tmdb'
      ? target.mediaType
      : isTmdbMode && target.kind === 'crunchyroll'
        ? animeMetadata[target.group.id]?.tmdbMediaType ||
          (!rawTmdbCacheEntry?.unmatched ? rawTmdbCacheEntry?.mediaType : undefined) ||
          (effectiveWatchKind === 'movie' ||
          target.group.rows.some((r) => r.media_kind === 'movie')
            ? 'movie'
            : 'tv')
        : null;

  const cachedTmdbCover =
    target.kind === 'crunchyroll' && isTmdbMode ? rawTmdbCacheEntry : undefined;

  const resolvedTmdbId: number | undefined =
    target.kind === 'tmdb'
      ? target.tmdbId
      : target.kind === 'crunchyroll' && isTmdbMode
        ? animeMetadata[target.group.id]?.tmdbId ??
          (!cachedTmdbCover?.unmatched ? cachedTmdbCover?.id : undefined) ??
          autoMatchedTmdb?.id
        : undefined;

  // Single source of truth for media type across eyebrow, editorial metadata grid, and seasons block
  const loadedTmdbType: TmdbMediaType | null =
    tmdbDossier && resolvedTmdbId && tmdbDossier.id === resolvedTmdbId
      ? tmdbDossier.mediaType
      : tmdbDossier?.mediaType ?? null;

  const resolvedTmdbType: TmdbMediaType =
    loadedTmdbType ||
    (target.kind === 'tmdb'
      ? target.mediaType
      : (target.kind === 'crunchyroll' && animeMetadata[target.group.id]?.tmdbMediaType) ||
        (!cachedTmdbCover?.unmatched ? cachedTmdbCover?.mediaType : undefined) ||
        autoMatchedTmdb?.mediaType ||
        expectedTmdbType ||
        'movie');

  const isWatchMovie =
    target.kind === 'crunchyroll' &&
    (isTmdbMode
      ? resolvedTmdbType === 'movie'
      : cachedCrunchyCover?.format === 'MOVIE' ||
        matchedLocalEntry?.media?.format === 'MOVIE' ||
        (!watchedSeasons.length && target.group.rows.some((r) => r.media_kind === 'movie')));

  const isTmdbAnimeSeries = Boolean(
    isTmdbMode &&
      resolvedTmdbType === 'tv' &&
      (useTmdbFallbackForAnime ||
        effectiveWatchKind === 'anime' ||
        isAnimeByTmdbMetadata(tmdbDossier ?? cachedTmdbCover)),
  );

  useEffect(() => {
    if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
      const targetTop =
        typeof initialScrollY === 'number' && Number.isFinite(initialScrollY) && initialScrollY > 0
          ? Math.round(initialScrollY)
          : 0;
      try {
        window.scrollTo({ top: targetTop, behavior: 'instant' as ScrollBehavior });
      } catch {
        window.scrollTo(0, targetTop);
      }
    }
    setDetails(null);
    setHop2Media([]);
    setTmdbDossier(initialTmdbDossier ?? null);
    setTmdbCandidates([]);
    setTmdbSearchOpen(false);
    setTmdbNotConfigured(false);
    setAutoMatchedTmdb(null);
    setTmdbQueryInput(
      target.kind === 'crunchyroll' && !isUnidentifiedWatchTitle(initialWatchTitle)
        ? extractTmdbSearchQueries(initialWatchTitle)[0]?.query || initialWatchTitle
        : target.kind === 'tmdb'
          ? target.preview?.title || ''
          : '',
    );
    setAniListSearchOpen(
      target.kind === 'crunchyroll' &&
        !isNonAnimeWatch &&
        isUnidentifiedWatchTitle(initialWatchTitle) &&
        !resolvedCrunchyAniListId,
    );
    setAniListQueryInput(
      target.kind === 'crunchyroll' && !isUnidentifiedWatchTitle(initialWatchTitle)
        ? extractAnimeSearchQueries(initialWatchTitle)[0] || initialWatchTitle
        : '',
    );
    setCustomTitleInput(
      target.kind === 'crunchyroll'
        ? savedWatchCustomTitle ||
            (!isUnidentifiedWatchTitle(target.group.title) ? target.group.title : '')
        : '',
    );
    setError('');
    setCandidates([]);
    setStatusMsg('');
    setLoadingMoreStaff(false);
    setAutoMatchedMedia(null);
    setConfirmSeason(
      target.kind === 'crunchyroll' ? String(inferGroupSingleSeason(target.group.rows) ?? 1) : '1',
    );
    setRelatedPage(0);
    setCrossMediaPage(0);
    setActivePerson(null);
    setActiveStudio(null);
    setManualWatchOpen(false);
    setConfirmDeleteAtlasOpen(false);
    setDeleteAtlasError('');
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

    if (isTmdbMode) {
      const saveTmdbCoverPatch = (groupId: string, patchItem: TmdbCoverCacheItem) => {
        if (readOnly) return;
        if (onUpdateTmdbCoverCacheRef.current) {
          onUpdateTmdbCoverCacheRef.current({ [groupId]: patchItem });
        } else {
          const cur = readTmdbCoverCache();
          cur[groupId] = patchItem;
          writeTmdbCoverCache(cur);
        }
      };

      if (resolvedTmdbId) {
        if (initialTmdbDossier && initialTmdbDossier.id === resolvedTmdbId) {
          setLoading(false);
          return () => {
            cancelled = true;
          };
        }
        setLoading(true);
        const needsEnglishArtworkRefresh = Boolean(
          cachedTmdbCover &&
            !cachedTmdbCover.unmatched &&
            (cachedTmdbCover.matcherVersion ?? 1) < TMDB_MATCHER_VERSION,
        );
        const dossierTimeout = new Promise<never>((_, reject) =>
          window.setTimeout(() => reject(new Error('Tempo limite ao consultar o TMDB.')), 15_000),
        );
        Promise.race([
          fetchTmdbDossierCloud(resolvedTmdbId, resolvedTmdbType, {
            skipCache: needsEnglishArtworkRefresh,
          }),
          dossierTimeout,
        ])
          .then((res) => {
            if (cancelled) return;
            if (!res.configured) {
              setTmdbNotConfigured(true);
              return;
            }
            if (res.error) {
              setError(res.error);
              return;
            }
            if (res.dossier) {
              setTmdbDossier(res.dossier);
              if (target.kind === 'crunchyroll') {
                saveTmdbCoverPatch(target.group.id, buildTmdbCoverCacheItem(res.dossier));
              }
            }
          })
          .catch((err) => {
            if (!cancelled) setError(err instanceof Error ? err.message : 'Falha ao consultar TMDB.');
          })
          .finally(() => {
            if (!cancelled) setLoading(false);
          });
        return () => {
          cancelled = true;
        };
      }

      if (
        target.kind === 'crunchyroll' &&
        !isUnidentifiedWatchTitle(initialWatchTitle) &&
        !tmdbAutoSearchAttemptedRef.current.has(targetIdentity) &&
        !(cachedTmdbCover?.unmatched && (cachedTmdbCover.matcherVersion ?? 1) >= TMDB_MATCHER_VERSION)
      ) {
        tmdbAutoSearchAttemptedRef.current.add(targetIdentity);
        setLoading(true);
        const searchTimeout = new Promise<never>((_, reject) =>
          window.setTimeout(() => reject(new Error('Tempo limite ao buscar no TMDB.')), 15_000),
        );
        Promise.race([
          searchTmdbBestMatchWithFallback({
            title: initialWatchTitle,
            year: watchMeta?.year ?? null,
            expectedType: expectedTmdbType,
            originalTitle: cachedTmdbCover?.originalTitle ?? null,
            originalLanguage: cachedTmdbCover?.originalLanguage ?? null,
          }),
          searchTimeout,
        ])
          .then((res) => {
            if (cancelled) return;
            if (!res.configured) {
              setTmdbNotConfigured(true);
              setLoading(false);
              return;
            }
            if (res.match) {
              setAutoMatchedTmdb(res.match);
            } else {
              if (res.searchFailed) {
                setError(res.error || 'Falha temporária ao buscar esta obra no TMDB.');
              } else if (!readOnly) {
                const itemReviewStatus: 'candidate_found' | 'ambiguous_review' | 'unmatched' =
                  res.reviewStatus === 'candidate_found' || res.reviewStatus === 'ambiguous_review'
                    ? res.reviewStatus
                    : 'unmatched';
                const isReviewState = itemReviewStatus !== 'unmatched';
                saveTmdbCoverPatch(target.group.id, {
                  url: null,
                  unmatched: !isReviewState,
                  reviewStatus: itemReviewStatus,
                  candidatesCount: res.diagnostic.candidates_count,
                  candidateSummary: buildCandidateSummary(res.candidates),
                  lastQueryRaw: res.diagnostic.query_raw,
                  lastQueryCleaned: res.diagnostic.query_cleaned,
                  endpointsTried: res.diagnostic.endpoints_tried,
                  lastError: res.diagnostic.http_status_or_error,
                  matcherVersion: TMDB_MATCHER_VERSION,
                });
              }
              setLoading(false);
            }
          })
          .catch((err) => {
            if (!cancelled) {
              setError(err instanceof Error ? err.message : 'Tempo limite ao buscar no TMDB.');
              setLoading(false);
            }
          });
      }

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
            // Propagate resolved canonical cover/title/episodes back to AnimeWorkspace cache so card stays synced
            if (!readOnly && target.kind === 'crunchyroll' && !isTmdbMode) {
              const existingCache = animeCoverCache?.[target.group.id];
              const resolvedTitle = resolveMediaTitle(res, aliases);
              const nextUrl =
                res.coverImage?.extraLarge || res.coverImage?.large || existingCache?.url || null;
              const nextStudios = extractAniListStudioNames(res, 6);
              const hasNewStudios =
                nextStudios.length > 0 &&
                (!existingCache?.studios || existingCache.studios.length === 0);
              const needsPatch =
                !existingCache ||
                existingCache.unmatched ||
                existingCache.id !== res.id ||
                (!existingCache.url && Boolean(nextUrl)) ||
                (existingCache.episodes == null && res.episodes != null) ||
                hasNewStudios ||
                !existingCache.title ||
                (resolvedTitle && existingCache.title !== resolvedTitle) ||
                (existingCache.matcherVersion ?? 1) < ANIME_MATCHER_VERSION;
              if (needsPatch) {
                const syncPatch: AnimeCoverCacheItem = {
                  ...existingCache,
                  url: nextUrl,
                  bannerImage: res.bannerImage || existingCache?.bannerImage,
                  id: res.id,
                  title: resolvedTitle || existingCache?.title,
                  averageScore: res.averageScore ?? existingCache?.averageScore ?? null,
                  genres: res.genres || existingCache?.genres,
                  ...(nextStudios.length > 0
                    ? { studios: nextStudios }
                    : existingCache?.studios?.length
                      ? { studios: existingCache.studios }
                      : {}),
                  format: res.format || existingCache?.format,
                  seasonYear: res.seasonYear || existingCache?.seasonYear,
                  status: res.status || existingCache?.status,
                  episodes: res.episodes ?? existingCache?.episodes ?? null,
                  nextAiringEpisode: res.nextAiringEpisode ?? existingCache?.nextAiringEpisode ?? null,
                  popularity: res.popularity || existingCache?.popularity,
                  siteUrl: res.siteUrl || existingCache?.siteUrl,
                  unmatched: false,
                  matcherVersion: ANIME_MATCHER_VERSION,
                };
                if (onUpdateAnimeCoverCacheRef.current) {
                  onUpdateAnimeCoverCacheRef.current({ [target.group.id]: syncPatch });
                } else {
                  const curCache = readAnimeCoverCache();
                  curCache[target.group.id] = syncPatch;
                  writeAnimeCoverCache(curCache);
                }
              }
            }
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

    if (
      !isUnidentifiedWatchTitle(initialWatchTitle) &&
      !autoSearchAttemptedRef.current.has(targetIdentity) &&
      !cachedCrunchyCover?.unmatched
    ) {
      autoSearchAttemptedRef.current.add(targetIdentity);
      const searchTerm = extractAnimeSearchQueries(initialWatchTitle)[0] || initialWatchTitle;
      if (searchTerm.trim().length >= 2) {
        setLoading(true);
        searchAnimeOnAniList(searchTerm)
          .then((res) => {
            if (cancelled) return;
            const match = findBestAniListCandidate(
              initialWatchTitle,
              res,
              aliases,
              singleSeason,
            );
            const patchItem: AnimeCoverCacheItem = match
              ? {
                  url: match.coverImage?.extraLarge || match.coverImage?.large || null,
                  bannerImage: match.bannerImage || undefined,
                  id: match.id,
                  title: resolveMediaTitle(match, aliases),
                  averageScore: match.averageScore ?? null,
                  genres: match.genres || undefined,
                  studios: (() => {
                    const st = extractAniListStudioNames(match, 6);
                    return st.length > 0 ? st : undefined;
                  })(),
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

            if (!readOnly && onUpdateAnimeCoverCacheRef.current) {
              onUpdateAnimeCoverCacheRef.current({ [target.group.id]: patchItem });
            } else if (!readOnly) {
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
    // Depend only on scalar target identity and resolved media ID to prevent re-render loops
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetIdentity, resolvedCrunchyAniListId, resolvedTmdbId, resolvedTmdbType, isTmdbMode]);

  // Fetch whole-series episode total across AniList sequels/prequels for multi-season Crunchyroll series
  useEffect(() => {
    if (
      target.kind !== 'crunchyroll' ||
      isTmdbMode ||
      !resolvedCrunchyAniListId ||
      watchedSeasons.length <= 1
    ) {
      return;
    }
    if (
      (animeMetadata[target.group.id]?.seriesEpisodes ?? 0) > 0 ||
      (cachedCrunchyCover?.seriesEpisodes ?? 0) > 0 ||
      seriesTotalAttemptedRef.current.has(targetIdentity)
    ) {
      return;
    }
    seriesTotalAttemptedRef.current.add(targetIdentity);
    let cancelled = false;
    fetchMainlineSeriesEpisodes(resolvedCrunchyAniListId)
      .then((total) => {
        if (cancelled || !total || total <= 0) return;
        const base: AnimeCoverCacheItem = cachedCrunchyCover || {
          url: null,
          id: resolvedCrunchyAniListId,
          matcherVersion: ANIME_MATCHER_VERSION,
        };
        const patchItem: AnimeCoverCacheItem = { ...base, id: resolvedCrunchyAniListId, seriesEpisodes: total };
        if (!readOnly && onUpdateAnimeCoverCacheRef.current) {
          onUpdateAnimeCoverCacheRef.current({ [target.group.id]: patchItem });
        } else if (!readOnly) {
          const cur = readAnimeCoverCache();
          cur[target.group.id] = patchItem;
          writeAnimeCoverCache(cur);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [
    target,
    targetIdentity,
    isTmdbMode,
    resolvedCrunchyAniListId,
    watchedSeasons.length,
    animeMetadata,
    cachedCrunchyCover,
  ]);

  const similarLocal = useMemo(() => {
    if (target.kind !== 'anilist') return [];
    const baseGenres = target.entry.media.genres || [];
    const baseTagSet = new Set(
      (details?.tags || target.entry.media.tags || [])
        .filter((t) => (t.rank ?? 60) >= 50)
        .map((t) => String(t.name || '').toLowerCase())
        .filter(Boolean),
    );
    const pool = target.mediaType === 'MANGA' ? allMangaEntries : allAnimeEntries;
    const scored = pool
      .filter((e) => e.media.id !== target.entry.media.id)
      .map((e) => {
        const matchedGenres = (e.media.genres || []).filter((g) => baseGenres.includes(g));
        const matchedTagCount = (e.media.tags || []).filter(
          (t) => (t.rank ?? 60) >= 45 && baseTagSet.has(String(t.name || '').toLowerCase()),
        ).length;
        const common = matchedGenres.length;
        const specificBonus = matchedGenres.filter(
          (g) => !BROAD_CROSS_MEDIA_GENRES.has(g),
        ).length;
        const hasBroadOnly =
          matchedTagCount === 0 &&
          specificBonus === 0 &&
          (baseTagSet.size > 0 || baseGenres.some((g) => !BROAD_CROSS_MEDIA_GENRES.has(g)));
        const isRich =
          matchedTagCount > 0 ||
          (!hasBroadOnly && isRichThematicMatch(matchedGenres, baseGenres, 0));
        return {
          entry: e,
          common: matchedTagCount > 0 ? matchedTagCount + specificBonus : common,
          matchedTagCount,
          isRich,
          rank:
            matchedTagCount * 85 +
            specificBonus * 18 +
            (common - specificBonus) * 2 +
            (e.media.averageScore || 0) * 0.15,
        };
      })
      .filter((x) => x.isRich);
    const hasEnoughTagMatches =
      baseTagSet.size >= 3 && scored.filter((x) => x.matchedTagCount > 0).length >= 4;
    return (hasEnoughTagMatches ? scored.filter((x) => x.matchedTagCount > 0) : scored)
      .sort((a, b) => b.rank - a.rank)
      .slice(0, 36);
  }, [target, details, allMangaEntries, allAnimeEntries]);

  async function handleSearchMatch(queryTitle: string) {
    const clean = queryTitle.trim();
    setAniListSearchOpen(true);
    if (clean.length < 2) {
      setCandidates([]);
      return;
    }
    setSearchingMatch(true);
    setError('');
    try {
      const res = await searchAnimeOnAniList(clean);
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
      const effectiveMedia = full || m;
      const candTitle = resolveMediaTitle(effectiveMedia, aliases);
      const curMeta = animeMetadata[target.group.id];
      const switchedAniListId = Boolean(curMeta?.anilistId && curMeta.anilistId !== effectiveMedia.id);
      const prevCachedTitle = animeCoverCache?.[target.group.id]?.title || '';
      const resolvedCustomTitle =
        isUnidentifiedWatchTitle(target.group.title) ||
        (switchedAniListId && (!curMeta?.customTitle || curMeta.customTitle === prevCachedTitle))
          ? candTitle
          : curMeta?.customTitle;

      const isMultiSeason = watchedSeasons.length > 1;
      const seriesEps = isMultiSeason ? await fetchMainlineSeriesEpisodes(m.id) : null;
      const published = publishedAnimeCount(effectiveMedia);
      const totalEps = seriesEps && seriesEps > 0 ? seriesEps : published;
      const seasonNum = Number(confirmSeason) || 1;
      const nextStudios = extractAniListStudioNames(effectiveMedia, 6);

      const coverPatch: AnimeCoverCacheItem = {
        url: effectiveMedia.coverImage?.extraLarge || effectiveMedia.coverImage?.large || null,
        bannerImage: effectiveMedia.bannerImage || undefined,
        id: effectiveMedia.id,
        title: candTitle,
        averageScore: effectiveMedia.averageScore ?? null,
        genres: effectiveMedia.genres || undefined,
        ...(nextStudios.length > 0 ? { studios: nextStudios } : {}),
        format: effectiveMedia.format || undefined,
        seasonYear: effectiveMedia.seasonYear || undefined,
        status: effectiveMedia.status || undefined,
        episodes: effectiveMedia.episodes ?? null,
        nextAiringEpisode: effectiveMedia.nextAiringEpisode ?? null,
        seriesEpisodes: seriesEps ?? undefined,
        popularity: effectiveMedia.popularity || undefined,
        siteUrl: effectiveMedia.siteUrl || undefined,
        unmatched: false,
        matcherVersion: ANIME_MATCHER_VERSION,
      };
      if (!readOnly && onUpdateAnimeCoverCacheRef.current) {
        onUpdateAnimeCoverCacheRef.current({ [target.group.id]: coverPatch }, { flush: true });
      } else if (!readOnly) {
        const cur = readAnimeCoverCache();
        cur[target.group.id] = coverPatch;
        writeAnimeCoverCache(cur);
      }

      if (resolvedCustomTitle) setCustomTitleInput(resolvedCustomTitle);

      if (totalEps && totalEps > 0) {
        await onSaveCrunchyMetadata(target.group.id, {
          userStatus: curMeta?.userStatus ?? null,
          confirmed: true,
          ...(isMultiSeason ? {} : { season: seasonNum }),
          episodes: totalEps,
          seriesEpisodes: seriesEps ?? curMeta?.seriesEpisodes ?? undefined,
          anilistId: m.id,
          customTitle: resolvedCustomTitle ?? null,
        });
        setStatusMsg(
          isMultiSeason
            ? `Associado à franquia (${totalEps} episódios exibidos nas temporadas principais).`
            : `Associado à temporada ${seasonNum} (${totalEps} episódios no AniList).`,
        );
      } else {
        await onSaveCrunchyMetadata(target.group.id, {
          userStatus: curMeta?.userStatus ?? null,
          anilistId: m.id,
          customTitle: resolvedCustomTitle ?? null,
        });
        setStatusMsg('Vínculo salvo (total de episódios ainda não confirmado no AniList).');
      }
      setAniListSearchOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao carregar detalhes.');
    } finally {
      setLoading(false);
    }
  }

  async function handleSaveCustomTitle() {
    if (target.kind !== 'crunchyroll') return;
    setSavingCustomTitle(true);
    try {
      const curMeta = animeMetadata[target.group.id] || { userStatus: null };
      const cleaned = customTitleInput.trim();
      await onSaveCrunchyMetadata(target.group.id, {
        ...curMeta,
        customTitle: cleaned || null,
      });

      if (!readOnly && isTmdbMode) {
        const existingTmdb = tmdbCoverCache?.[target.group.id];
        if (existingTmdb && !existingTmdb.unmatched) {
          const fallbackTitle = tmdbDossier
            ? resolvePreferredTmdbTitle(tmdbDossier) || tmdbDossier.title
            : existingTmdb.ptTitle || existingTmdb.originalTitle || existingTmdb.englishTitle || target.group.title;
          const nextTmdb: TmdbCoverCacheItem = {
            ...existingTmdb,
            title: cleaned || fallbackTitle,
          };
          if (onUpdateTmdbCoverCacheRef.current) {
            onUpdateTmdbCoverCacheRef.current({ [target.group.id]: nextTmdb }, { flush: true });
          } else if (!readOnly) {
            const cur = readTmdbCoverCache();
            cur[target.group.id] = nextTmdb;
            writeTmdbCoverCache(cur);
          }
        }
      } else if (!readOnly) {
        const existingAnime = animeCoverCache?.[target.group.id];
        if (existingAnime && !existingAnime.unmatched) {
          const fallbackTitle = primaryMedia
            ? resolveMediaTitle(primaryMedia, aliases)
            : target.group.title;
          const nextAnime: AnimeCoverCacheItem = {
            ...existingAnime,
            title: cleaned || fallbackTitle,
          };
          if (onUpdateAnimeCoverCacheRef.current) {
            onUpdateAnimeCoverCacheRef.current({ [target.group.id]: nextAnime }, { flush: true });
          } else if (!readOnly) {
            const cur = readAnimeCoverCache();
            cur[target.group.id] = nextAnime;
            writeAnimeCoverCache(cur);
          }
        }
      }

      setStatusMsg(cleaned ? `Título salvo: ${cleaned}.` : 'Título personalizado removido.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar título.');
    } finally {
      setSavingCustomTitle(false);
    }
  }

  async function handleSearchTmdbMatch(queryTitle: string) {
    const clean = queryTitle.trim();
    if (clean.length < 2) return;
    setSearchingTmdb(true);
    setTmdbSearchOpen(true);
    setError('');
    try {
      const res = await runUnifiedTmdbSearchPipeline({
        title: clean,
        year: watchMeta?.year ?? null,
        expectedType: expectedTmdbType,
        originalTitle: cachedTmdbCover?.originalTitle ?? null,
        originalLanguage: cachedTmdbCover?.originalLanguage ?? null,
        mode: 'manual',
      });
      if (!res.configured) {
        setTmdbNotConfigured(true);
        setTmdbCandidates([]);
      } else if (res.searchFailed && res.candidates.length === 0) {
        setError(res.diagnostic.http_status_or_error || res.error || 'Erro ao buscar no TMDB.');
      } else {
        setTmdbCandidates(res.candidates);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao buscar no TMDB.');
    } finally {
      setSearchingTmdb(false);
    }
  }

  async function handleLinkTmdbCandidate(item: TmdbSummaryItem) {
    if (target.kind !== 'crunchyroll') return;
    setLoading(true);
    setTmdbSearchOpen(false);
    setError('');
    try {
      const curMeta = animeMetadata[target.group.id] || { userStatus: null };
      const immediateTitle = resolvePreferredTmdbTitle(item) || item.title;
      const immediatePatch: TmdbCoverCacheItem = {
        id: item.id,
        mediaType: item.mediaType,
        url: item.posterUrl || null,
        backdropUrl: item.backdropUrl || null,
        title: immediateTitle,
        ptTitle: item.ptTitle ?? null,
        originalTitle: item.originalTitle ?? null,
        englishTitle: item.englishTitle ?? null,
        originalLanguage: item.originalLanguage ?? null,
        originCountries: item.originCountries ?? [],
        overview: item.overview ? item.overview.trim().slice(0, 240) : null,
        voteAverage: item.voteAverage ?? null,
        year: item.year ?? null,
        unmatched: false,
        reviewStatus: 'matched',
        matcherVersion: TMDB_MATCHER_VERSION,
      };
      if (!readOnly && onUpdateTmdbCoverCacheRef.current) {
        onUpdateTmdbCoverCacheRef.current({ [target.group.id]: immediatePatch }, { flush: true });
      } else if (!readOnly) {
        const cur = readTmdbCoverCache();
        cur[target.group.id] = immediatePatch;
        writeTmdbCoverCache(cur);
      }

      const switchedTmdbId = Boolean(curMeta.tmdbId && curMeta.tmdbId !== item.id);
      const prevTmdbTitle = tmdbCoverCache?.[target.group.id]?.title || '';
      const nextCustomTitle =
        switchedTmdbId && (!curMeta.customTitle || curMeta.customTitle === prevTmdbTitle)
          ? null
          : curMeta.customTitle ?? null;

      await onSaveCrunchyMetadata(target.group.id, {
        ...curMeta,
        tmdbId: item.id,
        tmdbMediaType: item.mediaType,
        customTitle: nextCustomTitle,
      });
      if (switchedTmdbId && nextCustomTitle === null) {
        setCustomTitleInput('');
      }

      const res = await fetchTmdbDossierCloud(item.id, item.mediaType);
      const dossier = res.dossier;
      if (dossier) {
        setTmdbDossier(dossier);
        const patchItem = buildTmdbCoverCacheItem(dossier);
        if (!readOnly && onUpdateTmdbCoverCacheRef.current) {
          onUpdateTmdbCoverCacheRef.current({ [target.group.id]: patchItem }, { flush: true });
        } else if (!readOnly) {
          const cur = readTmdbCoverCache();
          cur[target.group.id] = patchItem;
          writeTmdbCoverCache(cur);
        }
      }
      setStatusMsg(`Associado no TMDB: ${immediateTitle}${item.year ? ` (${item.year})` : ''}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao carregar dossiê TMDB.');
    } finally {
      setLoading(false);
    }
  }

  const watchMeta = useMemo(
    () => (target.kind === 'crunchyroll' ? aggregateWatchGroupMeta(target.group) : null),
    [target],
  );

  const crunchyBaseMedia: AniListMedia | null =
    target.kind === 'crunchyroll' && !isTmdbMode
      ? matchedLocalEntry?.media ?? autoMatchedMedia ?? null
      : null;

  const primaryMedia: AniListMedia | null =
    target.kind === 'anilist'
      ? details
        ? (() => {
            const base = target.entry.media;
            const mergedSynonyms = [
              ...new Set([...(base.synonyms || []), ...(details.synonyms || [])].filter(Boolean)),
            ];
            return {
              ...base,
              ...details,
              title: {
                romaji: details.title?.romaji || base.title?.romaji || null,
                english: details.title?.english || base.title?.english || null,
                native: details.title?.native || base.title?.native || null,
              },
              synonyms: mergedSynonyms.length ? mergedSynonyms : undefined,
              countryOfOrigin: details.countryOfOrigin || base.countryOfOrigin || null,
            };
          })()
        : target.entry.media
      : isTmdbMode
        ? null
        : details
          ? crunchyBaseMedia
            ? { ...crunchyBaseMedia, ...details }
            : details
          : crunchyBaseMedia;

  const tmdbPreview = target.kind === 'tmdb' ? target.preview : undefined;
  const preferredTmdbDossierTitle = resolvePreferredTmdbTitle(
    tmdbDossier ||
      tmdbPreview ||
      (cachedTmdbCover && !cachedTmdbCover.unmatched ? cachedTmdbCover : null),
  );
  const ambiguousAnimeTitleKeys = useMemo(
    () => buildAmbiguousMediaTitleKeys(allAnimeEntries, aliases),
    [allAnimeEntries, aliases],
  );
  const pageTitle =
    target.kind === 'anilist'
      ? resolveMediaDisplayTitle(primaryMedia, aliases, ambiguousAnimeTitleKeys)
      : target.kind === 'tmdb'
        ? preferredTmdbDossierTitle || tmdbDossier?.title || tmdbPreview?.title || 'Obra TMDB'
        : isTmdbMode
          ? preferredTmdbDossierTitle ||
            resolveWatchGroupTitle(
              target.group,
              animeMetadata[target.group.id],
              null,
              null,
              aliases,
              ambiguousAnimeTitleKeys,
            )
          : resolveWatchGroupTitle(
              target.group,
              animeMetadata[target.group.id],
              primaryMedia,
              cachedCrunchyCover,
              aliases,
              ambiguousAnimeTitleKeys,
            );

  const synopsis =
    isTmdbMode
      ? tmdbDossier?.overview || cachedTmdbCover?.overview || tmdbPreview?.overview || watchMeta?.overview || ''
      : stripHtml(primaryMedia?.description).slice(0, 2400) || (watchMeta?.overview || '');

  const trailer = details?.trailer || primaryMedia?.trailer;
  const fallbackAniListTrailerUrl =
    trailer?.site === 'youtube' && /^[a-zA-Z0-9_-]+$/.test(trailer.id || '')
      ? `https://www.youtube.com/watch?v=${trailer.id}`
      : trailer?.site === 'dailymotion' && /^[a-zA-Z0-9_-]+$/.test(trailer.id || '')
        ? `https://www.dailymotion.com/video/${trailer.id}`
        : null;
  const trailerUrl = isTmdbMode
    ? (isSafeHttpUrl(tmdbDossier?.trailerUrl) ? tmdbDossier!.trailerUrl! : null) ||
      fallbackAniListTrailerUrl
    : fallbackAniListTrailerUrl;
  const trailerEmbedUrl = resolveTrailerEmbedUrl(
    isTmdbMode && isSafeHttpUrl(tmdbDossier?.trailerUrl) ? null : trailer,
    trailerUrl,
  );

  const scoreDist =
    details?.stats?.scoreDistribution || primaryMedia?.stats?.scoreDistribution || [];
  const maxDist = Math.max(1, ...scoreDist.map((d) => d.amount));

  const altTitles = isTmdbMode
    ? [
        tmdbDossier?.originalTitle || tmdbPreview?.originalTitle || cachedTmdbCover?.originalTitle,
      ]
        .filter((t): t is string => Boolean(t && t.trim() && t.trim().toLowerCase() !== pageTitle.trim().toLowerCase()))
        .filter((t, i, arr) => arr.indexOf(t) === i)
    : [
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
  const heroCoverUrl = isTmdbMode
    ? (isSafeHttpUrl(tmdbDossier?.posterUrl) ? tmdbDossier!.posterUrl! : '') ||
      (isSafeHttpUrl(tmdbPreview?.posterUrl) ? tmdbPreview!.posterUrl! : '') ||
      (isSafeHttpUrl(cachedTmdbCover?.url) ? cachedTmdbCover!.url! : '') ||
      groupFallbackArt
    : resolveCoverUrl(primaryMedia) ||
      (target.kind === 'crunchyroll'
        ? (cachedCrunchyCover?.url && isSafeHttpUrl(cachedCrunchyCover.url)
            ? cachedCrunchyCover.url
            : '') || groupFallbackArt
        : '');

  const safeBanner = isTmdbMode
    ? (isSafeHttpUrl(tmdbDossier?.backdropUrl) ? tmdbDossier!.backdropUrl! : '') ||
      (isSafeHttpUrl(tmdbPreview?.backdropUrl) ? tmdbPreview!.backdropUrl! : '') ||
      (isSafeHttpUrl(cachedTmdbCover?.backdropUrl) ? cachedTmdbCover!.backdropUrl! : '') ||
      (isSafeHttpUrl(groupFallbackArt) ? groupFallbackArt : '')
    : isSafeHttpUrl(primaryMedia?.bannerImage)
      ? primaryMedia!.bannerImage!
      : target.kind === 'crunchyroll' && isSafeHttpUrl(cachedCrunchyCover?.bannerImage)
        ? cachedCrunchyCover!.bannerImage!
        : isSafeHttpUrl(groupFallbackArt)
          ? groupFallbackArt
          : '';

  const matchedAnimeWatchGroups = useMemo(() => {
    if (target.kind !== 'anilist' || target.mediaType !== 'ANIME') return [];
    return animeGroups.filter(
      (g) =>
        resolveMatchedAnimeEntryForGroup(
          g,
          [target.entry],
          aliases,
          animeMetadata[g.id],
          coverCache[g.id],
        )?.anilist_id === target.entry.anilist_id,
    );
  }, [target, animeGroups, animeMetadata, coverCache, aliases]);

  const matchedAnimeWatchRows = useMemo(() => {
    if (target.kind !== 'anilist' || target.mediaType !== 'ANIME') return [];
    return countStreamingEpisodesForAniListEntry({
      entry: target.entry,
      groups: matchedAnimeWatchGroups,
      groupTitle: matchedAnimeWatchGroups[0]?.title || null,
    }).rows;
  }, [target, matchedAnimeWatchGroups]);

  const cachedAnimeExternalMeta = useMemo(() => {
    void targetIdentity;
    return readCachedAnimeExternalMeta();
  }, [targetIdentity]);

  const directAnimeLinksById = useMemo(() => {
    const map = new Map<number, ReturnType<typeof buildAniListAnimeExternalLinks>>();
    if (target.kind !== 'anilist' || target.mediaType !== 'ANIME') return map;
    for (const e of allAnimeEntries) {
      const m = e.media;
      const eTitle = resolveMediaTitle(m, aliases);
      const eGroups = animeGroups.filter((g) => {
        const gMeta = animeMetadata[g.id];
        const gCached = coverCache[g.id];
        if (gMeta?.anilistId === e.anilist_id) return true;
        if (gCached && !gCached.unmatched && gCached.id === e.anilist_id) return true;
        return false;
      });
      const jfMatch = findJellyfinCatalogMatch(
        [eTitle, m.title?.english, m.title?.romaji, ...(m.synonyms || [])],
        m.seasonYear || m.startDate?.year || null,
        jellyfinCatalog,
        String(m.format || '').toUpperCase() === 'MOVIE' ? 'Movie' : 'Series',
      );
      const extLinks = m.externalLinks?.length
        ? m.externalLinks
        : cachedAnimeExternalMeta[e.anilist_id]?.externalLinks;
      const links = buildAniListAnimeExternalLinks({
        title: eTitle,
        matchedGroups: eGroups,
        externalLinks: extLinks,
        jellyfinServerUrl,
        jellyfinCatalogMatch: jfMatch,
        plexServerUrl,
      });
      if (links.length) map.set(e.anilist_id, links);
    }
    return map;
  }, [
    target,
    allAnimeEntries,
    aliases,
    animeGroups,
    animeMetadata,
    coverCache,
    jellyfinCatalog,
    cachedAnimeExternalMeta,
    jellyfinServerUrl,
    plexServerUrl,
  ]);

  const inheritedAnimeLinksById = useMemo(
    () =>
      buildFranchiseStreamingLinksMap({
        animeEntries: allAnimeEntries,
        directLinksByAniListId: directAnimeLinksById,
        externalMetaById: cachedAnimeExternalMeta,
        aliases,
      }),
    [allAnimeEntries, directAnimeLinksById, cachedAnimeExternalMeta, aliases],
  );

  const heroWatchLinks = useMemo(() => {
    if (target.kind === 'crunchyroll') {
      return buildWatchGroupExternalLinks({
        group: target.group,
        resolvedTitle: pageTitle,
        jellyfinServerUrl,
        plexServerUrl,
        includeLetterboxd: true,
        excludeDefaultCrunchyroll: isTmdbMode,
      });
    }
    if (target.kind === 'anilist' && target.mediaType === 'ANIME') {
      const m = target.entry.media;
      const jfMatch = findJellyfinCatalogMatch(
        [pageTitle, m.title?.english, m.title?.romaji, ...(m.synonyms || [])],
        m.seasonYear || m.startDate?.year || null,
        jellyfinCatalog,
        String(m.format || '').toUpperCase() === 'MOVIE' ? 'Movie' : 'Series',
      );
      const extLinks =
        details?.externalLinks?.length
          ? details.externalLinks
          : m.externalLinks?.length
            ? m.externalLinks
            : cachedAnimeExternalMeta[target.entry.anilist_id]?.externalLinks;
      return buildAniListAnimeExternalLinks({
        title: pageTitle,
        matchedGroups: matchedAnimeWatchGroups,
        externalLinks: extLinks,
        jellyfinServerUrl,
        jellyfinCatalogMatch: jfMatch,
        plexServerUrl,
        inheritedLinks: inheritedAnimeLinksById.get(target.entry.anilist_id) || [],
      });
    }
    return [];
  }, [
    target,
    pageTitle,
    jellyfinServerUrl,
    plexServerUrl,
    jellyfinCatalog,
    details?.externalLinks,
    cachedAnimeExternalMeta,
    matchedAnimeWatchGroups,
    inheritedAnimeLinksById,
  ]);

  const seasonWatchLinks = useMemo(() => {
    if (target.kind === 'crunchyroll' && !isNonAnimeWatch && !isWatchMovie) {
      return buildAnimeSeasonWatchLinks({
        group: target.group,
        resolvedTitle: pageTitle,
        jellyfinServerUrl,
        plexServerUrl,
      });
    }
    return [];
  }, [target, isNonAnimeWatch, isWatchMovie, pageTitle, jellyfinServerUrl, plexServerUrl]);

  const franchiseRoot = details || (primaryMedia?.relations?.edges?.length ? primaryMedia : null);
  const franchiseTimeline = useMemo(() => {
    if (!franchiseRoot) return { animeEntries: [] as FranchiseRelationEntry[], sourceEntries: [] as FranchiseRelationEntry[] };
    return buildFranchiseTimeline(franchiseRoot, hop2Media);
  }, [franchiseRoot, hop2Media]);

  const mergedRelatedTmdb = useMemo(() => {
    if (!tmdbDossier) return [];
    const seen = new Set<string>();
    const out: TmdbSummaryItem[] = [];
    for (const item of [...(tmdbDossier.recommendations || []), ...(tmdbDossier.similar || [])]) {
      const k = `${item.mediaType}:${item.id}`;
      if (item.id === tmdbDossier.id || seen.has(k)) continue;
      seen.add(k);
      out.push(item);
      if (out.length >= 40) break;
    }
    return out;
  }, [tmdbDossier]);

  const crossMediaAnimeManga = useMemo(() => {
    if (!isTmdbMode) return [];
    const genres = tmdbDossier?.genres?.length
      ? tmdbDossier.genres
      : watchMeta?.genres?.length
        ? watchMeta.genres
        : rawTmdbCacheEntry?.genres || [];
    const keywords = [
      tmdbDossier?.originalTitle,
      tmdbDossier?.englishTitle,
      tmdbDossier?.collection?.name,
      ...(tmdbDossier?.studios || []),
      ...(tmdbDossier?.networks || []),
      rawTmdbCacheEntry?.originalTitle,
      rawTmdbCacheEntry?.englishTitle,
      rawTmdbCacheEntry?.collectionName,
      ...(rawTmdbCacheEntry?.studios || []),
      ...(rawTmdbCacheEntry?.networks || []),
    ].filter((x): x is string => Boolean(x && x.trim()));
    const combinedOverview = [
      tmdbDossier?.overview,
      tmdbDossier?.tagline,
      rawTmdbCacheEntry?.overview,
      watchMeta?.overview,
      ...(tmdbDossier?.seasons || []).map((s) => s.overview),
    ]
      .filter((x): x is string => Boolean(x && x.trim()))
      .join(' ');
    return findCrossMediaAnimeMangaMatches({
      genres,
      title: pageTitle,
      overview: combinedOverview || null,
      keywords,
      animeEntries: allAnimeEntries,
      mangaEntries: allMangaEntries,
      comicsEntries,
      aliases,
      limit: 36,
    });
  }, [
    isTmdbMode,
    tmdbDossier,
    watchMeta,
    rawTmdbCacheEntry,
    pageTitle,
    allAnimeEntries,
    allMangaEntries,
    comicsEntries,
    aliases,
  ]);

  const crossMediaForAniList = useMemo(() => {
    if (isTmdbMode) return [];
    const baseEntry = target.kind === 'anilist' ? target.entry.media : primaryMedia;
    const sourceMedia = details || baseEntry;
    if (!sourceMedia) return [];
    const baseGenres = [
      ...new Set([...(details?.genres || []), ...(baseEntry?.genres || [])]),
    ];
    const baseTags = [
      ...new Set([
        ...(details?.tags || []).map((t) => t.name),
        ...(baseEntry?.tags || []).map((t) => t.name),
      ]),
    ];
    const overview = details?.description || baseEntry?.description || null;
    const tmdbHits = findCrossMediaTmdbMatches({
      genres: baseGenres,
      title: pageTitle,
      overview,
      keywords: baseTags,
      seriesGroups,
      movieGroups,
      tmdbCoverCache,
      limit: 18,
    });
    const comicHits = findCrossMediaAnimeMangaMatches({
      genres: baseGenres,
      title: pageTitle,
      overview,
      keywords: baseTags,
      animeEntries: [],
      mangaEntries: [],
      comicsEntries,
      aliases,
      limit: 12,
    });
    return [...tmdbHits, ...comicHits].sort((a, b) => b.score - a.score).slice(0, 24);
  }, [isTmdbMode, target, details, primaryMedia, pageTitle, seriesGroups, movieGroups, tmdbCoverCache, comicsEntries, aliases]);

  const tmdbWatchGroupsByKey = useMemo(() => {
    const map = new Map<
      string,
      {
        title: string;
        ptTitle?: string | null;
        originalTitle?: string | null;
        englishTitle?: string | null;
        completed: boolean;
        inProgress?: boolean;
        posterUrl?: string | null;
        year?: number | null;
      }
    >();
    const sourceGroups = allWatchGroups && allWatchGroups.length > 0 ? allWatchGroups : animeGroups;
    for (const g of sourceGroups) {
      const meta = animeMetadata[g.id];
      const cached = tmdbCoverCache?.[g.id];
      const tid = meta?.tmdbId && meta.tmdbId > 0 ? meta.tmdbId : !cached?.unmatched ? cached?.id : 0;
      const mType: TmdbMediaType =
        meta?.tmdbMediaType === 'movie' || meta?.tmdbMediaType === 'tv'
          ? meta.tmdbMediaType
          : cached?.mediaType === 'movie' || cached?.mediaType === 'tv'
            ? cached.mediaType
            : g.rows.some((r) => r.media_kind === 'movie')
              ? 'movie'
              : 'tv';
      const isMovie = mType === 'movie';
      const totalEps =
        (meta?.seriesEpisodes ?? meta?.episodes ?? cached?.numberOfEpisodes ?? 0) > 0
          ? Number(meta?.seriesEpisodes ?? meta?.episodes ?? cached?.numberOfEpisodes ?? 0)
          : 0;
      const uniqueWatched = isMovie
        ? g.completeCount > 0 || g.rows.length > 0
          ? 1
          : 0
        : countUniqueCompletedEpisodes(g.rows, {
            excludeMoviesAndSpecials: true,
            groupTitle: cached?.title || g.title,
          }).count;
      const isCompleted =
        meta?.userStatus === 'COMPLETED' ||
        (isMovie
          ? g.completeCount > 0 || g.rows.length > 0
          : totalEps > 0
            ? uniqueWatched >= totalEps
            : g.rows.length > 0 && g.rows.every((r) => r.completed === true));
      const inProgress = !isCompleted && (uniqueWatched > 0 || g.rows.length > 0);
      const rawTitle = meta?.customTitle?.trim() || cached?.title || g.title || '';
      const normTitle = normalizeSearchText(rawTitle);
      const mapKey =
        tid && tid > 0
          ? `${mType}:${tid}`
          : normTitle.length >= 3
            ? `unmatched-title:${normTitle}`
            : '';
      if (!mapKey) continue;
      const existing = map.get(mapKey);
      map.set(mapKey, {
        title: rawTitle || existing?.title || '',
        ptTitle: cached?.ptTitle ?? existing?.ptTitle ?? null,
        originalTitle: cached?.originalTitle ?? existing?.originalTitle ?? null,
        englishTitle: cached?.englishTitle ?? existing?.englishTitle ?? null,
        completed: Boolean(existing?.completed || isCompleted),
        inProgress: Boolean(existing?.inProgress || inProgress),
        posterUrl: cached?.url ?? existing?.posterUrl ?? null,
        year: cached?.year ?? existing?.year ?? null,
      });
    }
    return map;
  }, [allWatchGroups, animeGroups, animeMetadata, tmdbCoverCache]);

  const linkedAnimeStreamingWatched = useMemo(() => {
    if (target.kind !== 'anilist' || target.mediaType !== 'ANIME') return 0;
    return countStreamingEpisodesForAniListEntry({
      entry: target.entry,
      groups: matchedAnimeWatchGroups,
      groupTitle: matchedAnimeWatchGroups[0]?.title || null,
    }).count;
  }, [target, matchedAnimeWatchGroups]);

  const currentManualWatchKey =
    target.kind === 'tmdb'
      ? `tmdb:${target.mediaType}:${target.tmdbId}`
      : target.kind === 'crunchyroll' && isTmdbMode && tmdbDossier?.id
        ? `tmdb:${tmdbDossier.mediaType}:${tmdbDossier.id}`
        : target.kind === 'anilist'
          ? `anilist:${target.mediaType}:${target.entry.media.id}`
          : null;
  const currentManualWatch = currentManualWatchKey
    ? manualWatchEntries[currentManualWatchKey] ?? null
    : null;

  const tmdbHeadlineCrew = useMemo(() => {
    if (!tmdbDossier?.crew?.length) return '';
    return tmdbDossier.crew
      .slice(0, 3)
      .map((c) => `${c.name} (${translateTmdbJob(c.job)})`)
      .join(' · ');
  }, [tmdbDossier]);

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-[#111824] px-3.5 py-2 text-xs font-semibold text-[#e2e8f0] transition hover:border-[#eab56b]/50"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          {backLabel || 'Voltar para a biblioteca'}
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
          <div className="flex flex-col gap-3">
            <div className="aspect-[2/3] w-44 overflow-hidden rounded-xl border border-white/15 bg-[#0b1019] shadow-xl lg:w-full">
              <MediaImage
                src={heroCoverUrl}
                alt={pageTitle}
                title={pageTitle}
                kind={target.kind === 'anilist' && target.mediaType === 'MANGA' ? 'manga' : 'anime'}
              />
            </div>

            {primaryMedia?.tags?.length ? (
              <div className="space-y-2" aria-label="Tags da obra">
                <div className="flex flex-wrap gap-2">
                  {(showAllTags ? primaryMedia.tags.slice(0, 18) : primaryMedia.tags.slice(0, 10)).map((t) => (
                    <button
                      key={t.name}
                      type="button"
                      onClick={() => onSelectTag?.(t.name)}
                      title={`Ver todas as obras com a tag ${translateTag(t.name)}`}
                      className="rounded-md border border-white/10 bg-[#0b1019]/90 px-2.5 py-1 text-xs font-medium leading-tight text-[#d7e0ec] transition hover:border-[#eab56b]/60 hover:bg-[#eab56b]/10 hover:text-[#eab56b] focus-visible:outline-2 focus-visible:outline-[#eab56b]"
                    >
                      {translateTag(t.name)}
                      {t.rank != null ? ` (${t.rank}%)` : ''}
                    </button>
                  ))}
                  {primaryMedia.tags.length > 10 && (
                    <button
                      type="button"
                      onClick={() => setShowAllTags((v) => !v)}
                      className="rounded-md border border-[#eab56b]/35 bg-[#eab56b]/10 px-2.5 py-1 text-xs font-semibold leading-tight text-[#eab56b] transition hover:bg-[#eab56b]/20"
                    >
                      {showAllTags
                        ? 'Menos'
                        : `+${Math.min(primaryMedia.tags.length, 18) - 10}`}
                    </button>
                  )}
                </div>
              </div>
            ) : null}
          </div>

          <div className="min-w-0 space-y-4">
            <div>
              <p
                className={`text-xs font-medium ${
                  isTmdbMode ? 'text-violet-300' : 'text-[#eab56b]'
                }`}
              >
                {target.kind === 'tmdb'
                  ? `${target.mediaType === 'movie' ? 'FILME' : 'SÉRIE'} · TMDB · DESCOBRIR`
                  : target.kind === 'crunchyroll'
                    ? (() => {
                        const kindLabel =
                          isWatchMovie
                            ? 'FILME'
                            : isTmdbAnimeSeries
                              ? 'ANIME'
                              : isTmdbMode
                                ? 'SÉRIE'
                                : 'ANIME';
                        const primaryProvider = resolvePrimaryStreamingProvider(target.group.rows);
                        return primaryProvider
                          ? `${kindLabel} · ${formatWatchProviderLabel(primaryProvider).toUpperCase()}`
                          : kindLabel;
                      })()
                    : `${formatMediaFormatLabel(primaryMedia?.format || target.mediaType).toUpperCase()} · ${(() => {
                        const overrideStatus = currentManualWatch?.status;
                        const effectiveCode = overrideStatus || target.entry.status || '';
                        return (
                          (target.mediaType === 'MANGA'
                            ? MANGA_STATUS_LABELS[effectiveCode]
                            : ANIME_STATUS_LABELS[effectiveCode]) || effectiveCode
                        );
                      })()}`}
              </p>
              <h1 className="mt-1 font-display text-2xl font-bold tracking-tight text-white sm:text-4xl">
                {pageTitle}
              </h1>
              {tmdbDossier?.tagline && (
                <p className="mt-1 text-xs italic text-violet-200/80">
                  “{tmdbDossier.tagline}”
                </p>
              )}
              {altTitles.length > 0 && (
                <p className="mt-1 text-xs text-[#8d9fb6]">
                  {isTmdbMode ? 'Título original' : 'Títulos alternativos'}: {altTitles.join(' · ')}
                </p>
              )}
              {isTmdbMode && (tmdbHeadlineCrew || loading) ? (
                <p className="mt-1 text-xs font-medium text-[#cbd5e1]">
                  {tmdbHeadlineCrew || 'Consultando elenco, equipe e universo no TMDB…'}
                </p>
              ) : null}
              {primaryMedia && (() => {
                const creators = resolveCreators(primaryMedia);
                return (
                  <p className="mt-1 text-xs font-medium text-[#cbd5e1]">
                    {!creators.hasStaff && loading
                      ? target.kind === 'crunchyroll' || (target.kind === 'anilist' && target.mediaType === 'ANIME')
                        ? 'Consultando estúdio e equipe no AniList…'
                        : 'Consultando autor e artista no AniList…'
                      : creators.summary}
                  </p>
                );
              })()}
            </div>

            {tmdbDossier?.genres?.length ? (
              <p className="text-xs font-medium text-[#a8b8cd]">
                {tmdbDossier.genres.join(' · ')}
              </p>
            ) : primaryMedia?.genres?.length ? (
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
                (isTmdbMode
                  ? 'Sinopse não disponível para esta obra.'
                  : 'Sinopse ainda não carregada.')}
            </p>

            {/* Editorial Metadata Grid */}
            {isTmdbMode && tmdbDossier ? (
              <div className="grid grid-cols-2 gap-3 rounded-xl border border-white/[0.07] bg-[#0b1019]/80 p-3.5 text-xs sm:grid-cols-4">
                <div>
                  <span className="block text-[10px] text-[#7c8da5]">Situação</span>
                  <strong className="text-white">{translateTmdbStatus(tmdbDossier.status)}</strong>
                </div>
                <div>
                  <span className="block text-[10px] text-[#7c8da5]">Formato / Duração</span>
                  <strong className="tabular-nums text-white">
                    {tmdbDossier.mediaType === 'movie'
                      ? `Filme${formatTmdbRuntime(tmdbDossier.runtimeMinutes) ? ` · ${formatTmdbRuntime(tmdbDossier.runtimeMinutes)}` : ''}`
                      : `${isTmdbAnimeSeries ? 'Anime' : 'Série'}${tmdbDossier.numberOfSeasons ? ` · ${tmdbDossier.numberOfSeasons} temp.` : ''}${
                          tmdbDossier.numberOfEpisodes ? ` · ${tmdbDossier.numberOfEpisodes} ep.` : ''
                        }`}
                  </strong>
                </div>
                <div>
                  <span className="block text-[10px] text-[#7c8da5]">Lançamento</span>
                  <strong className="tabular-nums text-white">
                    {tmdbDossier.releaseDate ? formatIsoDate(tmdbDossier.releaseDate) : tmdbDossier.year || '—'}
                    {tmdbDossier.mediaType === 'tv' && tmdbDossier.lastAirDate
                      ? ` → ${formatIsoDate(tmdbDossier.lastAirDate)}`
                      : ''}
                  </strong>
                </div>
                <div>
                  <span className="block text-[10px] text-[#7c8da5]">Nota TMDB</span>
                  <strong className="tabular-nums text-[#eab56b]">
                    {tmdbDossier.voteAverage != null ? `★ ${tmdbDossier.voteAverage.toFixed(1)} / 10` : '—'}
                    {tmdbDossier.voteCount
                      ? ` · ${tmdbDossier.voteCount.toLocaleString('pt-BR')} votos`
                      : ''}
                  </strong>
                </div>
                <div>
                  <span className="block text-[10px] text-[#7c8da5]">Classificação / Origem</span>
                  <strong className="text-white">
                    {[
                      tmdbDossier.contentRating || watchMeta?.officialRating || null,
                      tmdbDossier.originCountries?.slice(0, 2).join(', ') || null,
                      tmdbDossier.originalLanguage ? tmdbDossier.originalLanguage.toUpperCase() : null,
                    ]
                      .filter(Boolean)
                      .join(' · ') || '—'}
                  </strong>
                </div>
                <div>
                  <span className="block text-[10px] text-[#7c8da5]">Estúdios / Emissora</span>
                  {(() => {
                    const items: Array<{ name: string; kind: 'network' | 'production' }> = [
                      ...(tmdbDossier.networks || []).map((name) => ({ name, kind: 'network' as const })),
                      ...(tmdbDossier.studios || [])
                        .filter((s) => !(tmdbDossier.networks || []).includes(s))
                        .map((name) => ({ name, kind: 'production' as const })),
                    ].slice(0, 3);
                    if (!items.length) return <strong className="text-white">—</strong>;
                    return (
                      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-semibold text-white">
                        {items.map((st, idx) => (
                          <span key={`${st.kind}:${st.name}`} className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                setActivePerson(null);
                                setActiveStudio({ name: st.name, kind: st.kind, source: 'tmdb' });
                              }}
                              className="text-left underline decoration-white/25 underline-offset-2 transition hover:text-violet-300 hover:decoration-violet-300"
                            >
                              {st.name}
                            </button>
                            {idx < items.length - 1 && <span className="text-[#7c8da5]">·</span>}
                          </span>
                        ))}
                      </div>
                    );
                  })()}
                </div>
                <div>
                  <span className="block text-[10px] text-[#7c8da5]">Referências externas</span>
                  <div className="flex flex-wrap items-center gap-2 font-semibold">
                    {isSafeHttpUrl(tmdbDossier.tmdbUrl) && (
                      <a
                        href={tmdbDossier.tmdbUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-violet-300 hover:underline"
                      >
                        TMDB
                      </a>
                    )}
                    {tmdbDossier.imdbId && /^tt\d+$/.test(tmdbDossier.imdbId) && (
                      <a
                        href={`https://www.imdb.com/title/${tmdbDossier.imdbId}/`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[#eab56b] hover:underline"
                      >
                        IMDb
                      </a>
                    )}
                  </div>
                </div>
                <div>
                  <span className="block text-[10px] text-[#7c8da5]">Origem no Atlas</span>
                  <strong className="text-white">
                    {watchMeta?.libraryName
                      ? `Jellyfin · ${formatDisplayJellyfinLibraryName(watchMeta.libraryName) || 'Catálogo'}`
                      : 'Descoberta TMDB'}
                  </strong>
                </div>
              </div>
            ) : primaryMedia ? (
              <div className="grid grid-cols-2 gap-3 rounded-xl border border-white/[0.07] bg-[#0b1019]/80 p-3.5 text-xs sm:grid-cols-4">
                <div>
                  <span className="block text-[10px] text-[#7c8da5]">Situação editorial</span>
                  <strong className="text-white">{publicationLabel(effectivePubStatus)}</strong>
                </div>
                <div>
                  <span className="block text-[10px] text-[#7c8da5]">Origem / Formato</span>
                  <strong className="tabular-nums text-white">
                    {target.kind === 'anilist' && target.mediaType === 'MANGA'
                      ? `${classifyMangaOrigin(primaryMedia)}${
                          primaryMedia.chapters ? ` · ${primaryMedia.chapters} cap.` : ''
                        }`
                      : (() => {
                          const fmt = primaryMedia.format
                            ? formatMediaFormatLabel(primaryMedia.format)
                            : 'Anime';
                          const totalEps =
                            (target.kind === 'crunchyroll'
                              ? animeMetadata[target.group.id]?.seriesEpisodes ??
                                cachedCrunchyCover?.seriesEpisodes
                              : null) ??
                            primaryMedia.episodes ??
                            publishedAnimeCount(primaryMedia);
                          return totalEps && totalEps > 0 ? `${fmt} · ${totalEps} ep.` : fmt;
                        })()}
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
                          : (() => {
                              const stNames = extractAniListStudioNames(primaryMedia, 2);
                              return (
                                <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                                  <span>{primaryMedia.duration ? `${primaryMedia.duration} min` : '—'}</span>
                                  {stNames.length > 0 && <span className="text-[#7c8da5]">·</span>}
                                  {stNames.length > 0 ? (
                                    stNames.map((name, idx) => (
                                      <span key={name} className="inline-flex items-center gap-1">
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setActivePerson(null);
                                            setActiveStudio({ name, kind: 'studio', source: 'anilist' });
                                          }}
                                          className="underline decoration-white/25 underline-offset-2 transition hover:text-[#43c9bf] hover:decoration-[#43c9bf]"
                                        >
                                          {name}
                                        </button>
                                        {idx < stNames.length - 1 && <span className="text-[#7c8da5]">,</span>}
                                      </span>
                                    ))
                                  ) : (
                                    <span>· —</span>
                                  )}
                                </span>
                              );
                            })()}
                      </strong>
                    </div>
                  </>
                )}
                {target.kind === 'crunchyroll' && !isTmdbMode && (() => {
                  const stNames = extractAniListStudioNames(primaryMedia, 2);
                  const fallbackNames = stNames.length > 0 ? stNames : (cachedCrunchyCover?.studios || []).slice(0, 2);
                  if (!fallbackNames.length) return null;
                  return (
                    <div className="col-span-2 sm:col-span-4">
                      <span className="block text-[10px] text-[#7c8da5]">Estúdio</span>
                      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-semibold text-white">
                        {fallbackNames.map((name, idx) => (
                          <span key={name} className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                setActivePerson(null);
                                setActiveStudio({ name, kind: 'studio', source: 'anilist' });
                              }}
                              className="underline decoration-white/25 underline-offset-2 transition hover:text-[#43c9bf] hover:decoration-[#43c9bf]"
                            >
                              {name}
                            </button>
                            {idx < fallbackNames.length - 1 && <span className="text-[#7c8da5]">·</span>}
                          </span>
                        ))}
                      </div>
                    </div>
                  );
                })()}
              </div>
            ) : target.kind === 'crunchyroll' && watchMeta ? (
              <div className="grid grid-cols-2 gap-3 rounded-xl border border-white/[0.07] bg-[#0b1019]/80 p-3.5 text-xs sm:grid-cols-4">
                <div>
                  <span className="block text-[10px] text-[#7c8da5]">Formato / Biblioteca</span>
                  <strong className="text-white">
                    {isWatchMovie
                      ? 'Filme'
                      : effectiveWatchKind === 'series'
                        ? 'Série'
                        : 'Anime'}
                    {(() => {
                      const primaryProvider = resolvePrimaryStreamingProvider(target.group.rows);
                      return primaryProvider ? ` · ${formatWatchProviderLabel(primaryProvider)}` : '';
                    })()}
                    {(() => {
                      if (isWatchMovie) return '';
                      const meta = isTmdbMode
                        ? resolveEffectiveSeriesMetadata(
                            target.group.rows,
                            animeMetadata[target.group.id],
                            tmdbDossier,
                            cachedTmdbCover,
                          )
                        : resolveEffectiveAnimeMetadata(
                            target.group.rows,
                            animeMetadata[target.group.id],
                            primaryMedia,
                            cachedCrunchyCover,
                          );
                      const total = meta?.seriesEpisodes ?? meta?.episodes ?? null;
                      return total && total > 0 ? ` · ${total} ep.` : '';
                    })()}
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
                  <span className="block text-[10px] text-[#7c8da5]">
                    {watchMeta.providers.includes('jellyfin')
                      ? 'Avaliação Jellyfin'
                      : watchMeta.providers.includes('plex')
                        ? 'Avaliação Plex'
                        : isTmdbMode
                          ? 'Nota TMDB'
                          : 'Nota comunidade AniList'}
                  </span>
                  <strong className="tabular-nums text-[#eab56b]">
                    {watchMeta.providers.includes('jellyfin') || watchMeta.providers.includes('plex')
                      ? watchMeta.communityRating != null
                        ? `★ ${watchMeta.communityRating.toFixed(1)} / 10`
                        : tmdbDossier?.voteAverage
                          ? `★ ${tmdbDossier.voteAverage.toFixed(1)} / 10`
                          : '—'
                      : isTmdbMode
                        ? tmdbDossier?.voteAverage
                          ? `★ ${tmdbDossier.voteAverage.toFixed(1)} / 10`
                          : '—'
                        : cachedCrunchyCover?.averageScore != null
                          ? `${cachedCrunchyCover.averageScore}/100`
                          : '—'}
                  </strong>
                </div>
                <div>
                  <span className="block text-[10px] text-[#7c8da5]">
                    {isWatchMovie ? 'Duração / Exibido em' : 'Duração acumulada'}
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
              {target.kind === 'tmdb' || (target.kind === 'crunchyroll' && isTmdbMode && tmdbDossier?.id) ? (
                <div className="space-y-2">
                  {target.kind === 'crunchyroll' && (
                    isWatchMovie ? (
                      <p className="tabular-nums text-xs text-[#cbd5e1]">
                        {target.group.completeCount > 0 ? 'Assistido' : 'Reprodução parcial'}
                        {target.group.latestDate
                          ? ` em ${formatIsoDate(target.group.latestDate)}`
                          : ' · sem data no histórico'}
                      </p>
                    ) : (
                      <ProgressBar
                        model={computeAnimeWatchProgress(
                          target.group.rows,
                          resolveEffectiveSeriesMetadata(
                            target.group.rows,
                            animeMetadata[target.group.id],
                            tmdbDossier,
                            cachedTmdbCover,
                          ),
                          { groupTitle: pageTitle, manualEntry: currentManualWatch },
                        )}
                        unit="episódios assistidos"
                      />
                    )
                  )}
                  {currentManualWatch && (() => {
                    const effectiveMediaType: TmdbMediaType =
                      target.kind === 'tmdb' ? target.mediaType : tmdbDossier?.mediaType || 'tv';
                    const manualProg = computeManualWatchProgress(
                      currentManualWatch,
                      tmdbDossier?.numberOfEpisodes ?? null,
                    );
                    const isPartial = currentManualWatch.status === 'CURRENT';
                    const rewatches = Array.isArray(currentManualWatch.rewatches)
                      ? currentManualWatch.rewatches
                      : [];
                    return (
                      <div className="space-y-2">
                        {!manualWatchOpen && (
                          <div className="inline-flex flex-wrap items-center gap-2 rounded-lg border border-emerald-400/35 bg-emerald-500/10 px-3 py-1.5 text-xs text-emerald-200">
                            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>
                              {isPartial ? 'Em andamento' : 'Assistido'} (
                              {MANUAL_WATCH_ORIGIN_LABELS[currentManualWatch.origin] || 'Manual'})
                              {currentManualWatch.watchedDate
                                ? ` em ${formatIsoDate(currentManualWatch.watchedDate)}`
                                : ''}
                              {currentManualWatch.season != null
                                ? ` · T${currentManualWatch.season}`
                                : ''}
                            </span>
                          </div>
                        )}
                        {rewatches.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#cbd5e1]">
                            {rewatches.map((rw, idx) => (
                              <span
                                key={`${rw.watchedDate}-${rw.origin}-${idx}`}
                                className="inline-flex items-center gap-1.5 rounded-md border border-white/10 bg-[#0b1019] px-2 py-0.5"
                              >
                                <span>
                                  Reassistido ({MANUAL_WATCH_ORIGIN_LABELS[rw.origin] || rw.origin})
                                  {rw.watchedDate ? ` em ${formatIsoDate(rw.watchedDate)}` : ''}
                                  {rw.note ? ` · ${rw.note}` : ''}
                                </span>
                                {!readOnly && onSaveManualWatchEntry && currentManualWatchKey && (
                                  <button
                                    type="button"
                                    aria-label="Remover reassistência"
                                    onClick={async () => {
                                      const nextRewatches = rewatches.filter((_, i) => i !== idx);
                                      await onSaveManualWatchEntry(
                                        {
                                          ...currentManualWatch,
                                          rewatches: nextRewatches,
                                          updatedAt: Date.now(),
                                        },
                                        currentManualWatchKey,
                                      );
                                    }}
                                    className="text-rose-300 hover:text-rose-200"
                                  >
                                    <Trash2 className="h-3 w-3" aria-hidden="true" />
                                  </button>
                                )}
                              </span>
                            ))}
                          </div>
                        )}
                        {target.kind === 'tmdb' &&
                          effectiveMediaType === 'tv' &&
                          manualProg &&
                          (currentManualWatch.episodesWatched != null ||
                            currentManualWatch.totalEpisodes != null) && (
                            <ProgressBar model={manualProg} unit="episódios assistidos" />
                          )}
                      </div>
                    );
                  })()}
                  {!readOnly && onSaveManualWatchEntry && currentManualWatchKey && (
                    <div className="space-y-2">
                      {!manualWatchOpen ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setManualWatchError('');
                              if (currentManualWatch) {
                                setManualWatchOrigin(currentManualWatch.origin);
                                setManualWatchDate(
                                  currentManualWatch.watchedDate
                                    ? formatOverrideDateShort(currentManualWatch.watchedDate)
                                    : '',
                                );
                                setManualWatchStatus(currentManualWatch.status ?? 'COMPLETED');
                                setManualWatchSeason(
                                  currentManualWatch.season != null
                                    ? String(currentManualWatch.season)
                                    : '',
                                );
                                setManualWatchEpisodes(
                                  currentManualWatch.episodesWatched != null
                                    ? String(currentManualWatch.episodesWatched)
                                    : '',
                                );
                                setManualWatchTotal(
                                  currentManualWatch.totalEpisodes != null
                                    ? String(currentManualWatch.totalEpisodes)
                                    : tmdbDossier?.numberOfEpisodes
                                      ? String(tmdbDossier.numberOfEpisodes)
                                      : '',
                                );
                              } else {
                                setManualWatchOrigin('streaming');
                                // Do NOT prefill release date by default (only suggested when origin === 'cinema')
                                setManualWatchDate('');
                                setManualWatchStatus('COMPLETED');
                                setManualWatchSeason('');
                                setManualWatchEpisodes('');
                                setManualWatchTotal(
                                  tmdbDossier?.numberOfEpisodes
                                    ? String(tmdbDossier.numberOfEpisodes)
                                    : '',
                                );
                              }
                              setManualWatchOpen(true);
                            }}
                            className="inline-flex items-center gap-2 rounded-lg border border-violet-400/40 bg-violet-500/15 px-3 py-1.5 text-xs font-semibold text-violet-100 transition hover:bg-violet-500/25"
                          >
                            {currentManualWatch
                              ? 'Editar data / origem'
                              : target.kind === 'crunchyroll'
                                ? 'Adicionar data / origem'
                                : 'Marcar como assistido (manual)'}
                          </button>

                          {currentManualWatch && (
                            <button
                              type="button"
                              onClick={() => {
                                setManualWatchError('');
                                setRewatchOrigin('streaming');
                                setRewatchDate('');
                                setRewatchNote('');
                                setRewatchOpen((v) => !v);
                              }}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#0b1019] px-3 py-1.5 text-xs font-semibold text-[#cbd5e1] transition hover:border-[#43c9bf]/50 hover:text-white"
                            >
                              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                              Registrar reassistência
                            </button>
                          )}
                        </div>
                      ) : (
                        <div className="space-y-2.5 rounded-xl border border-white/10 bg-[#0b1019] p-3 text-xs">
                          <div className="flex flex-wrap items-end gap-2">
                            <label className="space-y-1">
                              <span className="block text-[10px] text-[#8d9fb6]">Origem</span>
                              <select
                                value={manualWatchOrigin}
                                onChange={(e) => {
                                  const nextOrigin = e.target.value as ManualWatchOrigin;
                                  setManualWatchOrigin(nextOrigin);
                                  // Suggest TMDb release date ONLY when selecting Cinema and the input is empty
                                  if (
                                    nextOrigin === 'cinema' &&
                                    !manualWatchDate.trim() &&
                                    tmdbDossier?.releaseDate
                                  ) {
                                    setManualWatchDate(
                                      formatOverrideDateShort(tmdbDossier.releaseDate) ||
                                        tmdbDossier.releaseDate.slice(0, 10),
                                    );
                                  }
                                }}
                                className="rounded-md border border-white/15 bg-[#111824] px-2 py-1 text-xs text-white"
                              >
                                <option value="streaming">Streaming (não importado)</option>
                                <option value="bluray">Blu-ray</option>
                                <option value="tv">TV</option>
                                <option value="cinema">Cinema</option>
                                <option value="outro">Outro</option>
                              </select>
                            </label>
                            <label className="space-y-1">
                              <span className="block text-[10px] text-[#8d9fb6]">Status</span>
                              <select
                                value={manualWatchStatus}
                                onChange={(e) =>
                                  setManualWatchStatus(e.target.value as 'CURRENT' | 'COMPLETED')
                                }
                                className="rounded-md border border-white/15 bg-[#111824] px-2 py-1 text-xs text-white"
                              >
                                <option value="COMPLETED">Concluído</option>
                                <option value="CURRENT">Em andamento</option>
                              </select>
                            </label>
                            <div className="space-y-1">
                              <span className="block text-[10px] text-[#8d9fb6]">
                                Data (DD/MM/AAAA, AAAA-MM-DD ou AAAA-MM)
                              </span>
                              <div className="relative flex items-center gap-1">
                                <input
                                  type="text"
                                  inputMode="numeric"
                                  placeholder="Ex.: 20/12/2026"
                                  value={manualWatchDate}
                                  onChange={(e) => {
                                    setManualWatchDate(e.target.value);
                                    setManualWatchError('');
                                  }}
                                  className="w-36 rounded-md border border-white/15 bg-[#111824] px-2 py-1 text-xs text-white"
                                />
                                <button
                                  type="button"
                                  aria-label="Abrir calendário"
                                  onClick={() => {
                                    const el = manualDatePickerRef.current;
                                    if (!el) return;
                                    if (typeof el.showPicker === 'function') el.showPicker();
                                    else el.click();
                                  }}
                                  className="flex h-7 w-7 items-center justify-center rounded-md border border-white/15 bg-[#111824] text-[#9eb0c7] hover:text-white"
                                >
                                  <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
                                </button>
                                <input
                                  ref={manualDatePickerRef}
                                  type="date"
                                  tabIndex={-1}
                                  aria-hidden="true"
                                  onChange={(e) => {
                                    if (e.target.value) {
                                      setManualWatchDate(formatOverrideDateShort(e.target.value) || e.target.value);
                                      setManualWatchError('');
                                    }
                                  }}
                                  className="sr-only"
                                />
                              </div>
                            </div>
                          </div>
                          {manualWatchOrigin === 'cinema' && tmdbDossier?.releaseDate && (
                            <p className="text-[11px] text-[#8d9fb6]">
                              Sugestão de estreia (Cinema): {formatOverrideDateShort(tmdbDossier.releaseDate)} — você pode editar livremente.
                            </p>
                          )}
                          {manualWatchError && (
                            <p className="text-[11px] text-rose-300">{manualWatchError}</p>
                          )}

                          {(target.kind === 'tmdb' ? target.mediaType : tmdbDossier?.mediaType) === 'tv' && (
                            <div className="flex flex-wrap items-end gap-2">
                              <label className="space-y-1">
                                <span className="block text-[10px] text-[#8d9fb6]">Temporada</span>
                                <input
                                  type="number"
                                  min={0}
                                  max={99}
                                  placeholder="Ex.: 3"
                                  value={manualWatchSeason}
                                  onChange={(e) => setManualWatchSeason(e.target.value)}
                                  className="w-20 rounded-md border border-white/15 bg-[#111824] px-2 py-1 text-xs text-white tabular-nums"
                                />
                              </label>
                              <label className="space-y-1">
                                <span className="block text-[10px] text-[#8d9fb6]">Ep. assistidos</span>
                                <input
                                  type="number"
                                  min={0}
                                  max={9999}
                                  placeholder="Ex.: 30"
                                  value={manualWatchEpisodes}
                                  onChange={(e) => setManualWatchEpisodes(e.target.value)}
                                  className="w-24 rounded-md border border-white/15 bg-[#111824] px-2 py-1 text-xs text-white tabular-nums"
                                />
                              </label>
                              <label className="space-y-1">
                                <span className="block text-[10px] text-[#8d9fb6]">Total de ep.</span>
                                <input
                                  type="number"
                                  min={1}
                                  max={9999}
                                  placeholder={tmdbDossier?.numberOfEpisodes ? String(tmdbDossier.numberOfEpisodes) : 'Ex.: 46'}
                                  value={manualWatchTotal}
                                  onChange={(e) => setManualWatchTotal(e.target.value)}
                                  className="w-24 rounded-md border border-white/15 bg-[#111824] px-2 py-1 text-xs text-white tabular-nums"
                                />
                              </label>
                            </div>
                          )}

                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              disabled={savingManualWatch}
                              onClick={async () => {
                                const trimmedDate = manualWatchDate.trim();
                                const normalizedDate = trimmedDate
                                  ? normalizeActivityOverrideDate(trimmedDate)
                                  : new Date().toISOString().slice(0, 10);
                                if (trimmedDate && !normalizedDate) {
                                  setManualWatchError(
                                    'Informe uma data válida (DD/MM/AAAA, AAAA-MM-DD ou AAAA-MM).',
                                  );
                                  return;
                                }
                                setSavingManualWatch(true);
                                try {
                                  const effectiveMt: TmdbMediaType =
                                    target.kind === 'tmdb'
                                      ? target.mediaType
                                      : tmdbDossier?.mediaType || 'movie';
                                  const effectiveId =
                                    target.kind === 'tmdb' ? target.tmdbId : tmdbDossier!.id;
                                  const seasonNum =
                                    manualWatchSeason.trim() !== '' && Number.isFinite(Number(manualWatchSeason))
                                      ? Math.max(0, Math.trunc(Number(manualWatchSeason)))
                                      : null;
                                  const epWatchedNum =
                                    manualWatchEpisodes.trim() !== '' && Number.isFinite(Number(manualWatchEpisodes))
                                      ? Math.max(0, Math.trunc(Number(manualWatchEpisodes)))
                                      : null;
                                  const totalEpNum =
                                    manualWatchTotal.trim() !== '' && Number.isFinite(Number(manualWatchTotal)) && Number(manualWatchTotal) > 0
                                      ? Math.trunc(Number(manualWatchTotal))
                                      : null;
                                  await onSaveManualWatchEntry(
                                    {
                                      key: currentManualWatchKey,
                                      mediaType: effectiveMt,
                                      tmdbId: effectiveId,
                                      title: pageTitle,
                                      year:
                                        tmdbDossier?.year ??
                                        (target.kind === 'tmdb' ? target.preview?.year : null) ??
                                        null,
                                      posterUrl:
                                        tmdbDossier?.posterUrl ??
                                        (target.kind === 'tmdb' ? target.preview?.posterUrl : null) ??
                                        null,
                                      watchedDate: normalizedDate!,
                                      origin: manualWatchOrigin,
                                      status: manualWatchStatus,
                                      ...(seasonNum != null ? { season: seasonNum } : {}),
                                      ...(epWatchedNum != null ? { episodesWatched: epWatchedNum } : {}),
                                      ...(totalEpNum != null ? { totalEpisodes: totalEpNum } : {}),
                                      ...(currentManualWatch?.rewatches?.length
                                        ? { rewatches: currentManualWatch.rewatches }
                                        : {}),
                                      updatedAt: Date.now(),
                                    },
                                    currentManualWatchKey,
                                  );
                                  setManualWatchOpen(false);
                                } finally {
                                  setSavingManualWatch(false);
                                }
                              }}
                              className="rounded-md bg-violet-500 px-3 py-1 font-semibold text-white hover:bg-violet-400 disabled:opacity-50"
                            >
                              {savingManualWatch ? 'Salvando…' : 'Salvar'}
                            </button>
                            {currentManualWatch && (
                              <button
                                type="button"
                                disabled={savingManualWatch}
                                onClick={async () => {
                                  setSavingManualWatch(true);
                                  try {
                                    await onSaveManualWatchEntry(null, currentManualWatchKey);
                                    setManualWatchOpen(false);
                                  } finally {
                                    setSavingManualWatch(false);
                                  }
                                }}
                                className="rounded-md border border-rose-400/35 px-2.5 py-1 text-rose-200 hover:bg-rose-500/15 disabled:opacity-50"
                              >
                                Remover
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setManualWatchOpen(false)}
                              className="rounded-md border border-white/10 px-2.5 py-1 text-[#9eb0c7] hover:text-white"
                            >
                              Cancelar
                            </button>
                          </div>
                        </div>
                      )}

                      {rewatchOpen && currentManualWatch && (
                        <div className="space-y-2 rounded-xl border border-[#43c9bf]/30 bg-[#0b1019] p-3 text-xs">
                          <p className="text-[11px] font-semibold text-[#43c9bf]">
                            Nova reassistência (mantém a exibição anterior)
                          </p>
                          <div className="flex flex-wrap items-end gap-2">
                            <label className="space-y-1">
                              <span className="block text-[10px] text-[#8d9fb6]">Origem</span>
                              <select
                                value={rewatchOrigin}
                                onChange={(e) => {
                                  const nextOrigin = e.target.value as ManualWatchOrigin;
                                  setRewatchOrigin(nextOrigin);
                                  if (
                                    nextOrigin === 'cinema' &&
                                    !rewatchDate.trim() &&
                                    tmdbDossier?.releaseDate
                                  ) {
                                    setRewatchDate(
                                      formatOverrideDateShort(tmdbDossier.releaseDate) ||
                                        tmdbDossier.releaseDate.slice(0, 10),
                                    );
                                  }
                                }}
                                className="rounded-md border border-white/15 bg-[#111824] px-2 py-1 text-xs text-white"
                              >
                                <option value="streaming">Streaming (não importado)</option>
                                <option value="bluray">Blu-ray</option>
                                <option value="tv">TV</option>
                                <option value="cinema">Cinema</option>
                                <option value="outro">Outro</option>
                              </select>
                            </label>
                            <div className="space-y-1">
                              <span className="block text-[10px] text-[#8d9fb6]">Data</span>
                              <div className="flex items-center gap-1">
                                <input
                                  type="text"
                                  inputMode="numeric"
                                  placeholder="DD/MM/AAAA"
                                  value={rewatchDate}
                                  onChange={(e) => {
                                    setRewatchDate(e.target.value);
                                    setManualWatchError('');
                                  }}
                                  className="w-32 rounded-md border border-white/15 bg-[#111824] px-2 py-1 text-xs text-white"
                                />
                                <button
                                  type="button"
                                  aria-label="Abrir calendário"
                                  onClick={() => {
                                    const el = rewatchDatePickerRef.current;
                                    if (!el) return;
                                    if (typeof el.showPicker === 'function') el.showPicker();
                                    else el.click();
                                  }}
                                  className="flex h-7 w-7 items-center justify-center rounded-md border border-white/15 bg-[#111824] text-[#9eb0c7] hover:text-white"
                                >
                                  <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
                                </button>
                                <input
                                  ref={rewatchDatePickerRef}
                                  type="date"
                                  tabIndex={-1}
                                  aria-hidden="true"
                                  onChange={(e) => {
                                    if (e.target.value) {
                                      setRewatchDate(formatOverrideDateShort(e.target.value) || e.target.value);
                                      setManualWatchError('');
                                    }
                                  }}
                                  className="sr-only"
                                />
                              </div>
                            </div>
                            <label className="min-w-[140px] flex-1 space-y-1">
                              <span className="block text-[10px] text-[#8d9fb6]">Nota (opcional)</span>
                              <input
                                type="text"
                                placeholder="Ex.: IMAX, com amigos"
                                value={rewatchNote}
                                onChange={(e) => setRewatchNote(e.target.value)}
                                className="w-full rounded-md border border-white/15 bg-[#111824] px-2 py-1 text-xs text-white"
                              />
                            </label>
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              disabled={savingManualWatch}
                              onClick={async () => {
                                const normalized = normalizeActivityOverrideDate(rewatchDate);
                                if (!normalized) {
                                  setManualWatchError(
                                    'Informe uma data válida para a reassistência (DD/MM/AAAA, AAAA-MM-DD ou AAAA-MM).',
                                  );
                                  return;
                                }
                                setSavingManualWatch(true);
                                try {
                                  const nextItem: ManualWatchRewatchEntry = {
                                    watchedDate: normalized,
                                    origin: rewatchOrigin,
                                    ...(rewatchNote.trim() ? { note: rewatchNote.trim() } : {}),
                                  };
                                  const nextRewatches = [
                                    ...(currentManualWatch.rewatches || []),
                                    nextItem,
                                  ];
                                  await onSaveManualWatchEntry(
                                    {
                                      ...currentManualWatch,
                                      rewatches: nextRewatches,
                                      updatedAt: Date.now(),
                                    },
                                    currentManualWatchKey,
                                  );
                                  setRewatchOpen(false);
                                  setRewatchDate('');
                                  setRewatchNote('');
                                } finally {
                                  setSavingManualWatch(false);
                                }
                              }}
                              className="rounded-md bg-[#43c9bf] px-3 py-1 font-semibold text-[#081314] hover:brightness-105 disabled:opacity-50"
                            >
                              Adicionar
                            </button>
                            <button
                              type="button"
                              onClick={() => setRewatchOpen(false)}
                              className="rounded-md border border-white/10 px-2.5 py-1 text-[#9eb0c7] hover:text-white"
                            >
                              Cancelar
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ) : target.kind === 'crunchyroll' ? (
                isWatchMovie ? (
                  <p className="tabular-nums text-xs text-[#cbd5e1]">
                    {target.group.completeCount > 0 ? 'Assistido' : 'Reprodução parcial'}
                    {target.group.latestDate ? ` em ${formatIsoDate(target.group.latestDate)}` : ''}
                  </p>
                ) : (
                  <ProgressBar
                    model={computeAnimeWatchProgress(
                      target.group.rows,
                      resolveEffectiveAnimeMetadata(
                        target.group.rows,
                        animeMetadata[target.group.id],
                        primaryMedia,
                        cachedCrunchyCover,
                      ),
                      { groupTitle: pageTitle, manualEntry: currentManualWatch },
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
                  {!readOnly && onSaveChapterRef && (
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
              ) : (() => {
                const effectiveProgress = Math.max(
                  target.entry.progress || 0,
                  linkedAnimeStreamingWatched,
                  currentManualWatch?.episodesWatched ?? 0,
                );
                const pubTotal =
                  currentManualWatch?.totalEpisodes && currentManualWatch.totalEpisodes > 0
                    ? currentManualWatch.totalEpisodes
                    : publishedAnimeCount(primaryMedia);
                const effectiveStatus = currentManualWatch?.status
                  ? currentManualWatch.status
                  : resolveEffectiveAniListStatus({
                      entryStatus: target.entry.status,
                      entryProgress: target.entry.progress,
                      effectiveProgress,
                      pubTotal,
                      mediaStatus: primaryMedia?.status,
                    });
                return (
                  <div className="space-y-2.5">
                    <ProgressBar
                      model={computeProgress(
                        effectiveProgress,
                        pubTotal,
                        effectiveStatus === 'COMPLETED',
                      )}
                      unit="episódios assistidos"
                      entryStatus={effectiveStatus}
                      publicationStatus={primaryMedia?.status}
                    />
                    {!readOnly && onSaveManualWatchEntry && currentManualWatchKey && (
                      <div className="space-y-2" data-section="anilist-manual-override">
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setManualWatchOpen((v) => !v);
                              setManualWatchError('');
                              setManualWatchStatus(currentManualWatch?.status || (effectiveStatus === 'COMPLETED' ? 'COMPLETED' : 'CURRENT'));
                              setManualWatchDate(currentManualWatch?.watchedDate || '');
                              setManualWatchOrigin(currentManualWatch?.origin || 'streaming');
                              setManualWatchEpisodes(
                                currentManualWatch?.episodesWatched != null
                                  ? String(currentManualWatch.episodesWatched)
                                  : effectiveProgress > 0
                                    ? String(effectiveProgress)
                                    : '',
                              );
                              setManualWatchTotal(
                                currentManualWatch?.totalEpisodes != null
                                  ? String(currentManualWatch.totalEpisodes)
                                  : pubTotal
                                    ? String(pubTotal)
                                    : '',
                              );
                            }}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#0b1019] px-3 py-1.5 text-[11px] font-semibold text-[#d7e0ec] transition hover:border-[#43c9bf]/50 hover:text-white"
                          >
                            {currentManualWatch
                              ? 'Editar status/progresso manual'
                              : 'Ajustar status/progresso local'}
                          </button>
                          {currentManualWatch && (
                            <span className="text-[11px] text-emerald-300">
                              Override local: {ANIME_STATUS_LABELS[currentManualWatch.status || ''] || currentManualWatch.status}
                              {currentManualWatch.episodesWatched != null
                                ? ` · ${currentManualWatch.episodesWatched}${pubTotal ? `/${pubTotal}` : ''} ep.`
                                : ''}
                              {currentManualWatch.watchedDate
                                ? ` · ${formatIsoDate(currentManualWatch.watchedDate)}`
                                : ''}
                            </span>
                          )}
                        </div>
                        {manualWatchOpen && (
                          <div className="space-y-2 rounded-xl border border-white/10 bg-[#0b1019] p-3 text-xs">
                            <div className="flex flex-wrap items-end gap-2">
                              <label className="space-y-1">
                                <span className="block text-[10px] text-[#8d9fb6]">Status local</span>
                                <select
                                  value={manualWatchStatus}
                                  onChange={(e) => setManualWatchStatus(e.target.value as 'CURRENT' | 'COMPLETED')}
                                  className="rounded-md border border-white/15 bg-[#111824] px-2 py-1 text-xs text-white"
                                >
                                  <option value="CURRENT">Em andamento</option>
                                  <option value="COMPLETED">Concluído</option>
                                </select>
                              </label>
                              <label className="space-y-1">
                                <span className="block text-[10px] text-[#8d9fb6]">Ep. assistidos</span>
                                <input
                                  type="number"
                                  min={0}
                                  max={9999}
                                  value={manualWatchEpisodes}
                                  onChange={(e) => setManualWatchEpisodes(e.target.value)}
                                  placeholder="Ex.: 6"
                                  className="w-24 rounded-md border border-white/15 bg-[#111824] px-2 py-1 text-xs text-white tabular-nums"
                                />
                              </label>
                              <label className="space-y-1">
                                <span className="block text-[10px] text-[#8d9fb6]">Total</span>
                                <input
                                  type="number"
                                  min={1}
                                  max={9999}
                                  value={manualWatchTotal}
                                  onChange={(e) => setManualWatchTotal(e.target.value)}
                                  placeholder={pubTotal ? String(pubTotal) : '12'}
                                  className="w-20 rounded-md border border-white/15 bg-[#111824] px-2 py-1 text-xs text-white tabular-nums"
                                />
                              </label>
                              <label className="space-y-1">
                                <span className="block text-[10px] text-[#8d9fb6]">Data manual</span>
                                <input
                                  type="text"
                                  value={manualWatchDate}
                                  onChange={(e) => setManualWatchDate(e.target.value)}
                                  placeholder="DD/MM/AAAA"
                                  className="w-28 rounded-md border border-white/15 bg-[#111824] px-2 py-1 text-xs text-white tabular-nums"
                                />
                              </label>
                            </div>
                            {manualWatchError && (
                              <p className="text-[11px] text-rose-300">{manualWatchError}</p>
                            )}
                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                disabled={savingManualWatch}
                                onClick={async () => {
                                  const trimmedDate = manualWatchDate.trim();
                                  const normalizedDate = trimmedDate
                                    ? normalizeActivityOverrideDate(trimmedDate)
                                    : new Date().toISOString().slice(0, 10);
                                  if (trimmedDate && !normalizedDate) {
                                    setManualWatchError('Informe uma data válida (DD/MM/AAAA ou AAAA-MM-DD).');
                                    return;
                                  }
                                  setSavingManualWatch(true);
                                  setManualWatchError('');
                                  try {
                                    const epNum =
                                      manualWatchEpisodes.trim() !== '' && Number.isFinite(Number(manualWatchEpisodes))
                                        ? Math.max(0, Math.trunc(Number(manualWatchEpisodes)))
                                        : null;
                                    const totNum =
                                      manualWatchTotal.trim() !== '' && Number.isFinite(Number(manualWatchTotal)) && Number(manualWatchTotal) > 0
                                        ? Math.trunc(Number(manualWatchTotal))
                                        : null;
                                    const finalEp =
                                      manualWatchStatus === 'COMPLETED' && epNum == null && (totNum || pubTotal)
                                        ? (totNum || pubTotal)
                                        : epNum;
                                    await onSaveManualWatchEntry(
                                      {
                                        key: currentManualWatchKey,
                                        mediaType: 'tv',
                                        tmdbId: 0,
                                        title: pageTitle,
                                        year: primaryMedia?.seasonYear || primaryMedia?.startDate?.year || null,
                                        posterUrl: heroCoverUrl || null,
                                        watchedDate: normalizedDate!,
                                        origin: manualWatchOrigin,
                                        status: manualWatchStatus,
                                        ...(finalEp != null ? { episodesWatched: finalEp } : {}),
                                        ...(totNum != null ? { totalEpisodes: totNum } : {}),
                                        updatedAt: Date.now(),
                                      },
                                      currentManualWatchKey,
                                    );
                                    setManualWatchOpen(false);
                                  } finally {
                                    setSavingManualWatch(false);
                                  }
                                }}
                                className="rounded-md bg-[#43c9bf] px-3 py-1 font-semibold text-[#061018] hover:bg-[#5ce0d6] disabled:opacity-50"
                              >
                                {savingManualWatch ? 'Salvando…' : 'Salvar'}
                              </button>
                              {currentManualWatch && (
                                <button
                                  type="button"
                                  disabled={savingManualWatch}
                                  onClick={async () => {
                                    setSavingManualWatch(true);
                                    try {
                                      await onSaveManualWatchEntry(null, currentManualWatchKey);
                                      setManualWatchOpen(false);
                                    } finally {
                                      setSavingManualWatch(false);
                                    }
                                  }}
                                  className="rounded-md border border-rose-400/35 px-3 py-1 text-rose-200 hover:bg-rose-500/10"
                                >
                                  Remover override
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => setManualWatchOpen(false)}
                                className="rounded-md border border-white/15 px-3 py-1 text-[#cbd5e1] hover:border-white/30"
                              >
                                Cancelar
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>

            {target.kind === 'crunchyroll' && !isTmdbMode && !primaryMedia?.id && (
              <p className="inline-flex flex-wrap items-center gap-1.5 rounded-lg border border-violet-400/25 bg-violet-500/10 px-3 py-1.5 text-[11px] text-violet-200">
                Registrado via{' '}
                <strong>
                  {[...new Set(target.group.rows.map((r) => formatWatchProviderLabel(r.provider)))].join(
                    ' & ',
                  )}
                </strong>{' '}
                — ainda não encontrado na sua lista do AniList.
              </p>
            )}

            <div className="flex flex-wrap items-center gap-3 pt-2">
              {heroWatchLinks.map((wLink) => {
                const btnClass =
                  wLink.provider === 'crunchyroll'
                    ? 'bg-[#f47521] text-[#1a0b02]'
                    : wLink.provider === 'netflix'
                      ? 'bg-[#e50914] text-white'
                      : wLink.provider === 'primevideo'
                        ? 'bg-sky-400 text-[#041626]'
                        : wLink.provider === 'disneyplus'
                          ? 'bg-indigo-400 text-[#0d0c28]'
                          : wLink.provider === 'max'
                            ? 'bg-purple-400 text-[#190a2b]'
                            : wLink.provider === 'letterboxd'
                              ? 'bg-[#00e054] text-[#052010]'
                              : 'bg-violet-400 text-[#120b24]';
                return (
                  <a
                    key={`${wLink.provider}:${wLink.url}`}
                    href={wLink.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-bold transition hover:brightness-105 ${btnClass}`}
                  >
                    {wLink.label} <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  </a>
                );
              })}

              {!readOnly && target.kind === 'anilist' && (
                <button
                  type="button"
                  onClick={() => {
                    if (currentUserId) {
                      setOpenReviewSignal((n) => n + 1);
                    } else {
                      onEditModal(target);
                    }
                  }}
                  className="rounded-lg bg-[#eab56b] px-4 py-2 text-xs font-bold text-[#140e06] transition hover:brightness-105"
                >
                  Editar avaliação crítica e título
                </button>
              )}

              {!readOnly && target.kind === 'crunchyroll' && !isNonAnimeWatch && (
                <button
                  type="button"
                  disabled={searchingMatch}
                  onClick={() => {
                    if (aniListSearchOpen) {
                      setAniListSearchOpen(false);
                    } else {
                      setAniListSearchOpen(true);
                      const initialQ =
                        aniListQueryInput.trim() ||
                        (!isUnidentifiedWatchTitle(initialWatchTitle)
                          ? extractAnimeSearchQueries(initialWatchTitle)[0] || initialWatchTitle
                          : '');
                      if (initialQ) {
                        setAniListQueryInput(initialQ);
                        void handleSearchMatch(initialQ);
                      }
                    }
                  }}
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

              {!readOnly && target.kind === 'crunchyroll' && isTmdbMode && (
                <button
                  type="button"
                  disabled={searchingTmdb}
                  onClick={() => {
                    if (tmdbSearchOpen) {
                      setTmdbSearchOpen(false);
                    } else {
                      const initialQ =
                        tmdbQueryInput.trim() ||
                        extractTmdbSearchQueries(target.group.title)[0]?.query ||
                        target.group.title;
                      setTmdbQueryInput(initialQ);
                      void handleSearchTmdbMatch(initialQ);
                    }
                  }}
                  className="inline-flex items-center gap-2 rounded-lg bg-violet-400 px-4 py-2 text-xs font-bold text-[#120b24] transition hover:brightness-105"
                >
                  <Search className="h-3.5 w-3.5" aria-hidden="true" />
                  {searchingTmdb
                    ? 'Buscando no TMDB…'
                    : tmdbDossier?.id
                      ? 'Alterar correspondência no TMDB'
                      : 'Associar obra no TMDB'}
                </button>
              )}

              {!readOnly && target.kind === 'crunchyroll' && onReclassifyWatchGroup && (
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

              {!readOnly && activityOverrideKey && onSaveActivityDateOverride && (
                <div
                  role="group"
                  aria-label="Data de exibição nos recentes"
                  className="inline-flex flex-wrap items-center gap-1 rounded-lg border border-white/10 bg-[#0b1019] p-1"
                >
                  <span className="px-2 text-[10px] font-semibold uppercase tracking-wider text-[#7c8da5]">
                    Data:
                  </span>
                  <button
                    type="button"
                    disabled={savingActivityOverride}
                    aria-pressed={!currentActivityOverride || currentActivityOverride.mode === 'auto'}
                    onClick={async () => {
                      if (!currentActivityOverride || currentActivityOverride.mode === 'auto') {
                        setManualDateEditorOpen(false);
                        return;
                      }
                      setSavingActivityOverride(true);
                      try {
                        await onSaveActivityDateOverride(activityOverrideKey, null);
                        setManualDateEditorOpen(false);
                        setStatusMsg('Data automática restaurada.');
                      } finally {
                        setSavingActivityOverride(false);
                      }
                    }}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition disabled:opacity-50 ${
                      !currentActivityOverride || currentActivityOverride.mode === 'auto'
                        ? 'bg-white/15 text-white'
                        : 'text-[#9eb0c7] hover:bg-white/[0.06] hover:text-white'
                    }`}
                  >
                    Automática
                  </button>
                  <button
                    type="button"
                    disabled={savingActivityOverride}
                    aria-pressed={currentActivityOverride?.mode === 'manual' || manualDateEditorOpen}
                    onClick={() => setManualDateEditorOpen((prev) => !prev)}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition disabled:opacity-50 ${
                      currentActivityOverride?.mode === 'manual'
                        ? 'bg-emerald-500/25 text-emerald-200'
                        : 'text-[#9eb0c7] hover:bg-white/[0.06] hover:text-white'
                    }`}
                  >
                    {currentActivityOverride?.mode === 'manual' && currentActivityOverride.date
                      ? `Manual (${formatOverrideDateShort(currentActivityOverride.date)})`
                      : 'Data manual'}
                  </button>
                  <button
                    type="button"
                    disabled={savingActivityOverride}
                    aria-pressed={currentActivityOverride?.mode === 'past'}
                    onClick={async () => {
                      setSavingActivityOverride(true);
                      try {
                        await onSaveActivityDateOverride(activityOverrideKey, {
                          mode: 'past',
                          updatedAt: Date.now(),
                        });
                        setManualDateEditorOpen(false);
                        setStatusMsg('Marcado como assistido/lido no passado (fora dos recentes).');
                      } finally {
                        setSavingActivityOverride(false);
                      }
                    }}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition disabled:opacity-50 ${
                      currentActivityOverride?.mode === 'past'
                        ? 'bg-amber-500/25 text-amber-200'
                        : 'text-[#9eb0c7] hover:bg-white/[0.06] hover:text-white'
                    }`}
                  >
                    No passado
                  </button>
                  {manualDateEditorOpen && (
                    <form
                      className="flex items-center gap-1 pl-1"
                      onSubmit={async (e) => {
                        e.preventDefault();
                        const normalized = normalizeActivityOverrideDate(manualDateDraft);
                        if (!normalized) {
                          setStatusMsg('Informe uma data válida (AAAA-MM-DD ou AAAA-MM).');
                          return;
                        }
                        setSavingActivityOverride(true);
                        try {
                          await onSaveActivityDateOverride(activityOverrideKey, {
                            mode: 'manual',
                            date: normalized,
                            updatedAt: Date.now(),
                          });
                          setManualDateEditorOpen(false);
                          setStatusMsg(`Data manual salva: ${formatOverrideDateShort(normalized)}.`);
                        } finally {
                          setSavingActivityOverride(false);
                        }
                      }}
                    >
                      <div className="flex items-center gap-1">
                        <input
                          type="text"
                          inputMode="numeric"
                          placeholder="DD/MM/AAAA"
                          value={manualDateDraft}
                          onChange={(e) => setManualDateDraft(e.target.value)}
                          aria-label="Definir data manual"
                          className="w-28 rounded border border-white/15 bg-[#111824] px-2 py-0.5 text-[11px] text-white outline-none focus:border-violet-400"
                        />
                        <button
                          type="button"
                          aria-label="Abrir calendário"
                          onClick={() => {
                            const el = overrideDatePickerRef.current;
                            if (!el) return;
                            if (typeof el.showPicker === 'function') el.showPicker();
                            else el.click();
                          }}
                          className="flex h-5 w-5 items-center justify-center rounded border border-white/15 bg-[#111824] text-[#9eb0c7] hover:text-white"
                        >
                          <Calendar className="h-3 w-3" aria-hidden="true" />
                        </button>
                        <input
                          ref={overrideDatePickerRef}
                          type="date"
                          tabIndex={-1}
                          aria-hidden="true"
                          onChange={(e) => {
                            if (e.target.value) {
                              setManualDateDraft(formatOverrideDateShort(e.target.value) || e.target.value);
                            }
                          }}
                          className="sr-only"
                        />
                      </div>
                      <button
                        type="submit"
                        disabled={savingActivityOverride}
                        className="rounded bg-violet-400 px-2 py-0.5 text-[11px] font-bold text-[#120b24] hover:brightness-105 disabled:opacity-50"
                      >
                        Salvar
                      </button>
                    </form>
                  )}
                </div>
              )}

              {isTmdbMode && tmdbDossier && (
                <>
                  {isSafeHttpUrl(tmdbDossier.tmdbUrl) && (
                    <a
                      href={tmdbDossier.tmdbUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-4 py-2 text-xs font-medium text-[#d7e0ec] hover:border-white/30"
                    >
                      Ver no TMDB <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                  )}
                  {tmdbDossier.imdbId && /^tt\d+$/.test(tmdbDossier.imdbId) && (
                    <a
                      href={`https://www.imdb.com/title/${tmdbDossier.imdbId}/`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#eab56b]/35 px-4 py-2 text-xs font-medium text-[#eab56b] hover:bg-[#eab56b]/10"
                    >
                      Ver no IMDb <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                  )}
                  {trailerUrl && (
                    <a
                      href={trailerUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-violet-400/35 bg-violet-400/10 px-4 py-2 text-xs font-semibold text-violet-200 hover:bg-violet-400/20"
                    >
                      Trailer oficial <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                  )}
                </>
              )}

              {primaryMedia?.id && !isTmdbMode && (
                <a
                  href={
                    isSafeHttpUrl(primaryMedia.siteUrl)
                      ? primaryMedia.siteUrl!
                      : `https://anilist.co/${
                          target.kind === 'crunchyroll' ||
                          (target.kind === 'anilist' && target.mediaType === 'ANIME')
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

              {!readOnly &&
                target.kind === 'anilist' &&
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

              {!readOnly && currentUserRole === 'admin' && onDeleteFromAtlas && (
                <button
                  type="button"
                  onClick={() => {
                    setDeleteAtlasError('');
                    setConfirmDeleteAtlasOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/20"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Excluir do Atlas
                </button>
              )}
            </div>

            {seasonWatchLinks.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 border-t border-white/[0.06] pt-3">
                <span className="text-[11px] font-semibold text-[#8d9fb6]">
                  Assistir temporada:
                </span>
                {seasonWatchLinks.map((sw) => (
                  <div
                    key={`swg-${sw.key}`}
                    data-season-group={sw.key}
                    className={`inline-flex flex-wrap items-center gap-1 rounded-lg border px-2 py-1 ${
                      sw.isSpecial
                        ? 'border-amber-400/25 bg-amber-500/[0.06]'
                        : 'border-white/10 bg-white/[0.03]'
                    }`}
                  >
                    <span
                      className={`pr-1 text-[11px] font-bold ${
                        sw.isSpecial ? 'text-amber-200' : 'text-white'
                      }`}
                    >
                      {sw.label}
                    </span>
                    {sw.links.map((l) => (
                      <a
                        key={`s-${sw.key}-${l.provider}-${l.url}`}
                        href={l.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={l.label}
                        className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold transition ${
                          l.provider === 'crunchyroll'
                            ? 'border border-[#f47521]/40 bg-[#f47521]/10 text-[#ffb074] hover:bg-[#f47521]/20'
                            : l.provider === 'plex'
                              ? 'border border-[#e5a00d]/40 bg-[#e5a00d]/10 text-[#f7c95c] hover:bg-[#e5a00d]/20'
                              : 'border border-violet-400/40 bg-violet-400/10 text-violet-200 hover:bg-violet-400/20'
                        }`}
                      >
                        {l.shortLabel || formatCompactWatchProviderLabel(l.provider)}{' '}
                        <ExternalLink className="h-2.5 w-2.5" aria-hidden="true" />
                      </a>
                    ))}
                  </div>
                ))}
              </div>
            )}

            {statusMsg && (
              <p role="status" className="text-xs text-[#43c9bf]">
                {statusMsg}
              </p>
            )}
          </div>
        </div>
      </section>

      {isTmdbMode && tmdbNotConfigured && (
        <section className="rounded-2xl border border-violet-400/35 bg-[#121629] p-5 text-xs text-[#cbd5e1]">
          <p className="font-semibold text-violet-200">
            Token TMDB ainda não configurado no servidor
          </p>
          <p className="mt-1 text-[#9eb0c7]">
            Para exibir elenco, equipe técnica, franquia e recomendações do TMDB nas abas Séries e Filmes, adicione o segredo{' '}
            <code className="rounded bg-white/10 px-1.5 py-0.5 text-white">TMDB_READ_TOKEN</code> nos segredos do GitHub Actions ou diretamente nas Edge Functions do Supabase e faça o deploy de{' '}
            <code className="rounded bg-white/10 px-1.5 py-0.5 text-white">atlas-sync</code>.
          </p>
        </section>
      )}

      {/* Manual TMDB Search & Link Picker */}
      {target.kind === 'crunchyroll' && isTmdbMode && tmdbSearchOpen && (
        <section className="space-y-4 rounded-2xl border border-violet-400/35 bg-[#111824] p-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div className="flex-1">
              <h2 className="font-display text-base font-semibold text-white">
                Buscar correspondência no TMDB
              </h2>
              <p className="text-xs text-[#8d9fb6]">
                Escolha o filme ou série correto para carregar elenco, equipe, franquia e recomendações.
              </p>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleSearchTmdbMatch(tmdbQueryInput);
              }}
              className="flex flex-wrap items-center gap-2"
            >
              <input
                type="text"
                value={tmdbQueryInput}
                onChange={(e) => setTmdbQueryInput(e.target.value)}
                placeholder="Título no TMDB…"
                className="w-60 rounded-lg border border-white/15 bg-[#090d14] px-3 py-1.5 text-xs text-white"
              />
              <button
                type="submit"
                disabled={searchingTmdb}
                className="rounded-lg bg-violet-400 px-3.5 py-1.5 text-xs font-bold text-[#120b24] disabled:opacity-50"
              >
                {searchingTmdb ? 'Buscando…' : 'Buscar'}
              </button>
            </form>
          </div>

          {tmdbCandidates.length > 0 ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 md:grid-cols-6">
              {tmdbCandidates.map((cand) => (
                <button
                  key={`${cand.mediaType}:${cand.id}`}
                  type="button"
                  onClick={() => void handleLinkTmdbCandidate(cand)}
                  className="flex flex-col overflow-hidden rounded-xl border border-white/10 bg-[#0b1019] text-left transition hover:border-violet-400"
                >
                  <div className="aspect-[2/3] w-full">
                    <MediaImage src={cand.posterUrl} alt={cand.title} kind="anime" />
                  </div>
                  <div className="p-2.5">
                    <p className="text-[10px] font-semibold text-violet-300">
                      {cand.mediaType === 'movie' ? 'FILME' : 'SÉRIE'}
                      {cand.year ? ` · ${cand.year}` : ''}
                    </p>
                    <p className="mt-0.5 line-clamp-2 text-xs font-semibold text-white">
                      {cand.title}
                    </p>
                  </div>
                </button>
              ))}
            </div>
          ) : !searchingTmdb ? (
            <p className="text-xs text-[#7c8da5]">
              Nenhum resultado encontrado para esta busca. Tente usar o título original em inglês.
            </p>
          ) : null}
        </section>
      )}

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

      {/* Crunchyroll AniList Match Picker & Custom Title */}
      {target.kind === 'crunchyroll' &&
        !isNonAnimeWatch &&
        (aniListSearchOpen || candidates.length > 0) && (
          <section className="space-y-4 rounded-2xl border border-[#43c9bf]/30 bg-[#111824] p-6">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
              <div className="flex-1">
                <h2 className="font-display text-base font-semibold text-white">
                  Associar obra no AniList ou ajustar título
                </h2>
                <p className="text-xs text-[#8d9fb6]">
                  Busque pelo nome da obra (ex.: Link Click) ou defina um nome exibido manualmente.
                </p>
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleSearchMatch(aniListQueryInput);
                }}
                className="flex flex-wrap items-center gap-2"
              >
                <input
                  type="text"
                  value={aniListQueryInput}
                  onChange={(e) => setAniListQueryInput(e.target.value)}
                  placeholder="Título no AniList (ex.: Link Click)…"
                  className="w-60 rounded-lg border border-white/15 bg-[#090d14] px-3 py-1.5 text-xs text-white"
                />
                <button
                  type="submit"
                  disabled={searchingMatch}
                  className="rounded-lg bg-[#43c9bf] px-3.5 py-1.5 text-xs font-bold text-[#081314] disabled:opacity-50"
                >
                  {searchingMatch ? 'Buscando…' : 'Buscar'}
                </button>
              </form>
            </div>

            <div className="flex flex-wrap items-end justify-between gap-3 rounded-xl border border-white/[0.06] bg-[#0b1019] p-3.5">
              <div className="flex flex-1 flex-wrap items-end gap-2">
                <label className="min-w-[200px] flex-1 text-xs text-[#cbd5e1]">
                  Nome exibido no Atlas
                  <input
                    type="text"
                    value={customTitleInput}
                    onChange={(e) => setCustomTitleInput(e.target.value)}
                    placeholder="Ex.: Link Click"
                    className="mt-1 w-full rounded-lg border border-white/15 bg-[#090d14] px-3 py-1.5 text-xs text-white"
                  />
                </label>
                <button
                  type="button"
                  disabled={savingCustomTitle}
                  onClick={() => void handleSaveCustomTitle()}
                  className="rounded-lg border border-white/15 bg-[#172030] px-3 py-1.5 text-xs font-semibold text-white hover:border-[#43c9bf] disabled:opacity-50"
                >
                  {savingCustomTitle ? 'Salvando…' : 'Salvar título'}
                </button>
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

            {candidates.length > 0 ? (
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
            ) : !searchingMatch && aniListQueryInput.trim().length >= 2 ? (
              <p className="text-xs text-[#7c8da5]">
                Nenhum resultado encontrado para esta busca. Tente usar o título original em romaji ou inglês.
              </p>
            ) : null}
          </section>
        )}

      {loading && (
        <p className="text-sm text-[#9eb0c7]">
          {isTmdbMode
            ? 'Carregando elenco, equipe, universo e recomendações no TMDB…'
            : 'Carregando universo, equipe e notas da comunidade…'}
        </p>
      )}
      {error && <p className="text-sm text-rose-300">{error}</p>}

      {/* Watch History immediately below Synopsis / Pickers */}
      {(() => {
        const manualHistoryRows: Array<{
          id: string;
          date: string;
          label: string;
          status: string;
          isCompleted: boolean;
        }> = [];
        if (currentManualWatch) {
          const originLabel =
            MANUAL_WATCH_ORIGIN_LABELS[currentManualWatch.origin] ||
            currentManualWatch.origin ||
            'Manual';
          const isPartial = currentManualWatch.status === 'CURRENT';
          const seasonSuffix =
            currentManualWatch.season != null ? ` · T${currentManualWatch.season}` : '';
          const epSuffix =
            currentManualWatch.episodesWatched != null
              ? currentManualWatch.totalEpisodes
                ? ` · ${currentManualWatch.episodesWatched}/${currentManualWatch.totalEpisodes} ep.`
                : ` · ${currentManualWatch.episodesWatched} ep.`
              : '';
          manualHistoryRows.push({
            id: `manual-primary:${currentManualWatch.key}`,
            date: currentManualWatch.watchedDate || '',
            label: `Exibição manual (${originLabel})${seasonSuffix}${epSuffix}`,
            status: isPartial ? 'Em andamento' : 'Concluída',
            isCompleted: !isPartial,
          });
          const rewatches = Array.isArray(currentManualWatch.rewatches)
            ? currentManualWatch.rewatches
            : [];
          rewatches.forEach((rw, idx) => {
            const rwOriginLabel = MANUAL_WATCH_ORIGIN_LABELS[rw.origin] || rw.origin || 'Manual';
            manualHistoryRows.push({
              id: `manual-rewatch:${currentManualWatch.key}:${idx}`,
              date: rw.watchedDate || '',
              label: `Reassistência (${rwOriginLabel})${rw.note ? ` · ${rw.note}` : ''}`,
              status: 'Concluída',
              isCompleted: true,
            });
          });
          manualHistoryRows.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
        }

        const isCrMovie = target.kind === 'crunchyroll' && isWatchMovie;
        const isCrHistory = target.kind === 'crunchyroll';
        const isTmdbManualHistory = target.kind === 'tmdb' && manualHistoryRows.length > 0;
        const isAniListHistory =
          target.kind === 'anilist' && target.mediaType === 'ANIME' && matchedAnimeWatchRows.length > 0;
        if (!isCrHistory && !isAniListHistory && !isTmdbManualHistory) return null;

        const rawRows = isCrHistory ? target.group.rows : matchedAnimeWatchRows;
        if (isCrMovie || isTmdbManualHistory) {
          return (
            <section
              data-section="watch-history"
              className="rounded-2xl border border-white/[0.07] bg-[#111824] p-6"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="font-display text-lg font-semibold text-white">Registro de exibição</h2>
                {heroWatchLinks.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2">
                    {heroWatchLinks.map((wl) => (
                      <a
                        key={`hist-${wl.provider}-${wl.url}`}
                        href={wl.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-semibold transition ${
                          wl.provider === 'crunchyroll'
                            ? 'border-[#f47521]/40 bg-[#f47521]/10 text-[#ffb074] hover:bg-[#f47521]/20'
                            : wl.provider === 'plex'
                              ? 'border-[#e5a00d]/40 bg-[#e5a00d]/10 text-[#f7c95c] hover:bg-[#e5a00d]/20'
                              : wl.provider === 'letterboxd'
                                ? 'border-[#00e054]/40 bg-[#00e054]/10 text-[#72f5a1] hover:bg-[#00e054]/20'
                                : 'border-violet-400/40 bg-violet-400/10 text-violet-200 hover:bg-violet-400/20'
                        }`}
                      >
                        {wl.label} <ExternalLink className="h-3 w-3" aria-hidden="true" />
                      </a>
                    ))}
                  </div>
                )}
              </div>
              <div className="mt-4 max-h-96 divide-y divide-white/[0.06] overflow-y-auto pr-1">
                {manualHistoryRows.map((mr) => (
                  <div
                    key={mr.id}
                    data-history-source="manual"
                    className="grid grid-cols-[100px_1fr_auto] items-center gap-4 py-2.5 text-xs"
                  >
                    <span className="tabular-nums text-[#8d9fb6]">
                      {mr.date ? formatIsoDate(mr.date) : 'Sem data'}
                    </span>
                    <span className="min-w-0 text-white">{mr.label}</span>
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <span className={mr.isCompleted ? 'text-emerald-400' : 'text-amber-300'}>
                        {mr.status}
                      </span>
                    </div>
                  </div>
                ))}
                {isCrMovie &&
                  rawRows
                    .slice()
                    .sort(compareWatchEventsByDayAndEpisode)
                    .map((r) => {
                      const epLinks = buildWatchEpisodeLinks(r, pageTitle, jellyfinServerUrl, plexServerUrl);
                      return (
                        <div
                          key={r.id}
                          className="grid grid-cols-[100px_1fr_auto] items-center gap-4 py-2.5 text-xs"
                        >
                          <span className="tabular-nums text-[#8d9fb6]">{formatIsoDate(r.date)}</span>
                          <span className="min-w-0 text-white">
                            {(() => {
                              const cleanedLib = formatDisplayJellyfinLibraryName(
                                watchMeta?.libraryName,
                                { omitGeneric: true },
                              );
                              return cleanedLib
                                ? `Exibição completa (${cleanedLib})`
                                : 'Exibição completa';
                            })()}
                          </span>
                          <div className="flex flex-wrap items-center justify-end gap-2">
                            {epLinks.map((lnk) => (
                              <a
                                key={`${r.id}-${lnk.provider}`}
                                href={lnk.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-semibold transition ${
                                  lnk.provider === 'crunchyroll'
                                    ? 'border-[#f47521]/40 bg-[#f47521]/10 text-[#ffb074] hover:bg-[#f47521]/20'
                                    : 'border-violet-400/40 bg-violet-400/10 text-violet-200 hover:bg-violet-400/20'
                                }`}
                              >
                                {lnk.label} <ExternalLink className="h-3 w-3" aria-hidden="true" />
                              </a>
                            ))}
                            <span className={r.completed ? 'text-emerald-400' : 'text-[#9eb0c7]'}>
                              {r.completed ? 'Concluída' : 'Não concluída'}
                            </span>
                          </div>
                        </div>
                      );
                    })}
              </div>
            </section>
          );
        }

        const consolidatedAll = consolidateWatchEpisodeRows(rawRows, pageTitle);
        const availableProviders = [
          ...new Set(consolidatedAll.flatMap((entry) => entry.providers)),
        ];
        const filteredEntries =
          historyProviderFilter !== 'all' && availableProviders.includes(historyProviderFilter)
            ? consolidatedAll.filter((entry) => entry.providers.includes(historyProviderFilter))
            : consolidatedAll;

        const renderEntryRow = (entry: (typeof consolidatedAll)[number]) => {
          const epLinksDedup = new Map<string, ReturnType<typeof buildWatchEpisodeLinks>[number]>();
          for (const sourceRow of entry.rows) {
            if (
              historyProviderFilter !== 'all' &&
              availableProviders.includes(historyProviderFilter) &&
              String(sourceRow.provider || 'crunchyroll').toLowerCase() !== historyProviderFilter
            ) {
              continue;
            }
            for (const lnk of buildWatchEpisodeLinks(sourceRow, pageTitle, jellyfinServerUrl, plexServerUrl)) {
              const dedupKey = `${lnk.provider}:${lnk.url}`;
              if (!epLinksDedup.has(dedupKey)) {
                epLinksDedup.set(dedupKey, lnk);
              }
            }
          }
          const epLinks = [...epLinksDedup.values()];
          const useCompactLinkLabels = epLinks.length > 1;
          const labelPrefix =
            entry.bucket === 'special'
              ? 'Filme / Especial'
              : entry.metadata
                ? entry.displayEpisode != null
                  ? `Temporada ${entry.displaySeason ?? '?'} · Episódio ${entry.displayEpisode}`
                  : entry.title
                    ? entry.displaySeason != null
                      ? `Temporada ${entry.displaySeason}`
                      : 'Episódio'
                    : `Temporada ${entry.displaySeason ?? '?'} · Sem numeração`
                : 'Sem metadados';

          return (
            <div
              key={entry.key}
              className="grid grid-cols-[100px_1fr_auto] items-center gap-4 py-2.5 text-xs"
            >
              <span className="tabular-nums text-[#8d9fb6]">{formatIsoDate(entry.date)}</span>
              <span className="min-w-0 text-white">
                <span className={entry.bucket === 'special' ? 'font-semibold text-amber-200' : ''}>
                  {labelPrefix}
                </span>
                {entry.title ? ` — ${entry.title}` : ''}
              </span>
              <div className="flex flex-wrap items-center justify-end gap-2">
                {epLinks.map((lnk) => (
                  <a
                    key={`${entry.key}-${lnk.provider}-${lnk.url}`}
                    href={lnk.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={lnk.label}
                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-semibold transition ${
                      lnk.provider === 'crunchyroll'
                        ? 'border-[#f47521]/40 bg-[#f47521]/10 text-[#ffb074] hover:bg-[#f47521]/20'
                        : lnk.provider === 'plex'
                          ? 'border-[#e5a00d]/40 bg-[#e5a00d]/10 text-[#f7c95c] hover:bg-[#e5a00d]/20'
                          : 'border-violet-400/40 bg-violet-400/10 text-violet-200 hover:bg-violet-400/20'
                    }`}
                  >
                    {useCompactLinkLabels ? formatCompactWatchProviderLabel(lnk.provider) : lnk.label}{' '}
                    <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  </a>
                ))}
                <span className={entry.completed ? 'text-emerald-400' : 'text-[#9eb0c7]'}>
                  {entry.completed ? 'Concluída' : 'Não concluída'}
                </span>
              </div>
            </div>
          );
        };

        const groupedBySeason = (() => {
          const tvBuckets = new Map<number, typeof filteredEntries>();
          const specialBucket: typeof filteredEntries = [];
          const unknownBucket: typeof filteredEntries = [];
          for (const entry of filteredEntries) {
            if (entry.bucket === 'special') {
              specialBucket.push(entry);
            } else if (entry.displaySeason !== null && entry.displaySeason >= 0) {
              const arr = tvBuckets.get(entry.displaySeason) ?? [];
              arr.push(entry);
              tvBuckets.set(entry.displaySeason, arr);
            } else {
              unknownBucket.push(entry);
            }
          }
          const sections: Array<{ key: string; label: string; isSpecial: boolean; items: typeof filteredEntries }> = [];
          for (const s of [...tvBuckets.keys()].sort((a, b) => a - b)) {
            const items = (tvBuckets.get(s) || []).slice().sort((a, b) => {
              const ea = a.displayEpisode ?? Number.MAX_SAFE_INTEGER;
              const eb = b.displayEpisode ?? Number.MAX_SAFE_INTEGER;
              if (ea !== eb) return ea - eb;
              return compareWatchEventsByDayAndEpisode(a.primaryRow, b.primaryRow);
            });
            sections.push({ key: `season-${s}`, label: `T${s}`, isSpecial: false, items });
          }
          if (specialBucket.length > 0) {
            const items = specialBucket
              .slice()
              .sort((a, b) => compareWatchEventsByDayAndEpisode(a.primaryRow, b.primaryRow));
            sections.push({
              key: 'season-specials',
              label: 'Filmes / Especiais',
              isSpecial: true,
              items,
            });
          }
          if (unknownBucket.length > 0) {
            const items = unknownBucket
              .slice()
              .sort((a, b) => compareWatchEventsByDayAndEpisode(a.primaryRow, b.primaryRow));
            sections.push({ key: 'season-unknown', label: 'Sem temporada', isSpecial: false, items });
          }
          return sections;
        })();

        const chronologicalEntries = filteredEntries
          .slice()
          .sort((a, b) => compareWatchEventsByDayAndEpisode(a.primaryRow, b.primaryRow));

        return (
          <section className="rounded-2xl border border-white/[0.07] bg-[#111824] p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3">
                <h2 className="font-display text-lg font-semibold text-white">
                  {isCrHistory
                    ? isWatchMovie ? 'Registro de exibição' : 'Histórico de episódios'
                    : `Histórico de episódios assistidos (${consolidatedAll.length})`}
                </h2>
                <div
                  role="tablist"
                  aria-label="Visualização do histórico de episódios"
                  className="inline-flex rounded-lg border border-white/10 bg-white/[0.03] p-0.5 text-[11px]"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={historyViewMode === 'season'}
                    onClick={() => setHistoryViewMode('season')}
                    className={`rounded-md px-2.5 py-1 font-semibold transition ${
                      historyViewMode === 'season'
                        ? 'bg-[#eab56b]/20 text-[#f6cf93]'
                        : 'text-[#9eb0c7] hover:text-white'
                    }`}
                  >
                    Por temporada
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={historyViewMode === 'chronological'}
                    onClick={() => setHistoryViewMode('chronological')}
                    className={`rounded-md px-2.5 py-1 font-semibold transition ${
                      historyViewMode === 'chronological'
                        ? 'bg-[#eab56b]/20 text-[#f6cf93]'
                        : 'text-[#9eb0c7] hover:text-white'
                    }`}
                  >
                    Cronológico
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {availableProviders.length >= 2 && (
                  <div
                    className="flex flex-wrap items-center gap-1"
                    aria-label="Filtrar histórico por fonte"
                  >
                    <button
                      type="button"
                      onClick={() => setHistoryProviderFilter('all')}
                      className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold transition ${
                        historyProviderFilter === 'all'
                          ? 'border-white/30 bg-white/15 text-white'
                          : 'border-white/10 text-[#9eb0c7] hover:text-white'
                      }`}
                    >
                      Todas
                    </button>
                    {availableProviders.map((prov) => (
                      <button
                        key={`hf-${prov}`}
                        type="button"
                        onClick={() => setHistoryProviderFilter(prov)}
                        className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold transition ${
                          historyProviderFilter === prov
                            ? 'border-[#eab56b]/40 bg-[#eab56b]/15 text-[#f6cf93]'
                            : 'border-white/10 text-[#9eb0c7] hover:text-white'
                        }`}
                      >
                        {formatCompactWatchProviderLabel(prov)}
                      </button>
                    ))}
                  </div>
                )}

                {isCrHistory && heroWatchLinks.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2">
                    {heroWatchLinks.map((wl) => (
                      <a
                        key={`hist-${wl.provider}-${wl.url}`}
                        href={wl.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-semibold transition ${
                          wl.provider === 'crunchyroll'
                            ? 'border-[#f47521]/40 bg-[#f47521]/10 text-[#ffb074] hover:bg-[#f47521]/20'
                            : wl.provider === 'plex'
                              ? 'border-[#e5a00d]/40 bg-[#e5a00d]/10 text-[#f7c95c] hover:bg-[#e5a00d]/20'
                              : wl.provider === 'letterboxd'
                                ? 'border-[#00e054]/40 bg-[#00e054]/10 text-[#72f5a1] hover:bg-[#00e054]/20'
                                : 'border-violet-400/40 bg-violet-400/10 text-violet-200 hover:bg-violet-400/20'
                        }`}
                      >
                        {wl.label} <ExternalLink className="h-3 w-3" aria-hidden="true" />
                      </a>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="mt-4 max-h-96 overflow-y-auto pr-1">
              {historyViewMode === 'season' ? (
                <div className="space-y-4">
                  {groupedBySeason.map((group) => (
                    <div key={group.key}>
                      <div className="mb-1 flex items-center justify-between border-b border-white/[0.08] pb-1">
                        <span
                          className={`text-xs font-bold ${
                            group.isSpecial ? 'text-amber-200' : 'text-[#eab56b]'
                          }`}
                        >
                          {group.label}
                        </span>
                        <span className="tabular-nums text-[10px] text-[#8d9fb6]">
                          {group.items.length}{' '}
                          {group.isSpecial
                            ? group.items.length === 1
                              ? 'item'
                              : 'itens'
                            : group.items.length === 1
                              ? 'episódio'
                              : 'episódios'}
                        </span>
                      </div>
                      <div className="divide-y divide-white/[0.06]">
                        {group.items.map(renderEntryRow)}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="divide-y divide-white/[0.06]">
                  {chronologicalEntries.map(renderEntryRow)}
                </div>
              )}
            </div>
          </section>
        );
      })()}

      {/* Full TMDB Dossier Sections (Movies & Series) — Ordered: Temporadas -> Universo -> Equipe -> Elenco */}
      {isTmdbMode && tmdbDossier && (
        <div className="space-y-8">
          {/* Seasons Breakdown (TV Series) */}
          {tmdbDossier.mediaType === 'tv' && (tmdbDossier.seasons || []).length > 0 && (
            <section className="rounded-2xl border border-white/[0.07] bg-[#111824] p-6">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="font-display text-lg font-semibold text-white">
                  Temporadas ({tmdbDossier.seasons!.length})
                </h2>
                {tmdbDossier.numberOfEpisodes ? (
                  <span className="tabular-nums text-xs text-[#8d9fb6]">
                    {tmdbDossier.numberOfEpisodes} episódios no total
                  </span>
                ) : null}
              </div>

              <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {tmdbDossier.seasons!.map((season) => (
                  <div
                    key={season.id || season.seasonNumber}
                    className="flex gap-3 rounded-xl border border-white/[0.07] bg-[#0b1019] p-3"
                  >
                    <div className="aspect-[2/3] w-16 shrink-0 overflow-hidden rounded-lg bg-[#111824]">
                      <MediaImage src={season.posterUrl || tmdbDossier.posterUrl} alt={season.name} kind="anime" />
                    </div>
                    <div className="min-w-0 flex-1 space-y-1">
                      <p className="truncate text-xs font-semibold text-white">
                        {formatTmdbSeasonTitle(season)}
                      </p>
                      <p className="tabular-nums text-[11px] text-violet-300">
                        {season.episodeCount} episódios
                        {season.airDate ? ` · ${season.airDate.slice(0, 4)}` : ''}
                      </p>
                      {(() => {
                        const sKey = String(season.id || season.seasonNumber);
                        const resolvedOverview = resolveTmdbSeasonOverview(season, tmdbDossier);
                        const fullOverview = resolvedOverview.text;
                        if (!fullOverview) {
                          return (
                            <p className="text-[11px] italic text-[#6d7f98]">
                              Sinopse desta temporada não informada pelo TMDB. Sem resumo disponível em pt-BR ou en-US.
                            </p>
                          );
                        }
                        const isExpanded = Boolean(expandedSeasonKeys[sKey]);
                        const canExpand = fullOverview.length > 140;
                        return (
                          <div className="space-y-1">
                            <p
                              className={`text-[11px] leading-relaxed text-[#8d9fb6] ${
                                isExpanded
                                  ? 'max-h-48 overflow-y-auto pr-1'
                                  : 'line-clamp-3'
                              }`}
                            >
                              {resolvedOverview.isEnglishFallback ? (
                                <span className="mr-1 rounded bg-white/[0.06] px-1 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-[#9eb0c7]">
                                  en-US
                                </span>
                              ) : null}
                              {fullOverview}
                            </p>
                            {canExpand && (
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedSeasonKeys((prev) => ({
                                    ...prev,
                                    [sKey]: !prev[sKey],
                                  }))
                                }
                                className="text-[11px] font-medium text-violet-300 hover:underline"
                              >
                                {isExpanded ? 'Mostrar menos' : 'Ler sinopse completa'}
                              </button>
                            )}
                          </div>
                        );
                      })()}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Universe / Franchise Collection (Movies) */}
          {tmdbDossier.collection && tmdbDossier.collection.parts.length > 0 && (
            <section className="rounded-2xl border border-white/[0.07] bg-[#111824] p-6">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div>
                  <h2 className="font-display text-lg font-semibold text-white">
                    Universo / Coleção: {tmdbDossier.collection.name}
                  </h2>
                  {tmdbDossier.collection.overview && (
                    <p className="mt-1 max-w-3xl text-xs text-[#9eb0c7]">
                      {tmdbDossier.collection.overview}
                    </p>
                  )}
                </div>
                <span className="tabular-nums text-xs text-[#8d9fb6]">
                  {tmdbDossier.collection.parts.length} obras na coleção
                </span>
              </div>

              <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4 md:grid-cols-6">
                {tmdbDossier.collection.parts.map((part) => {
                  const isCurrent = part.id === tmdbDossier.id;
                  return (
                    <div
                      key={`${part.mediaType}:${part.id}`}
                      className={`flex flex-col overflow-hidden rounded-xl border bg-[#0b1019] transition ${
                        isCurrent
                          ? 'border-violet-400/70'
                          : 'border-white/[0.08] hover:border-violet-400/45'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => onOpenTmdb?.(part.id, part.mediaType, part)}
                        className="flex flex-1 flex-col text-left"
                      >
                        <div className="relative aspect-[2/3] w-full overflow-hidden">
                          <MediaImage src={part.posterUrl} alt={part.title} kind="anime" />
                          {isCurrent && (
                            <span className="absolute right-2 top-2 rounded bg-violet-400 px-1.5 py-0.5 text-[10px] font-bold text-[#120b24]">
                              Atual
                            </span>
                          )}
                        </div>
                        <div className="flex flex-1 flex-col justify-between gap-1.5 p-2.5">
                          <p className="line-clamp-2 text-xs font-semibold text-white">
                            {part.title}
                          </p>
                          <p className="tabular-nums text-[11px] text-[#8d9fb6]">
                            {[part.year || '—', part.voteAverage != null ? `★ ${part.voteAverage.toFixed(1)}` : '']
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                        </div>
                      </button>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Equipe (before Elenco) & Elenco — clickable to open PersonDossierModal */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <section className="rounded-2xl border border-white/[0.07] bg-[#111824] p-6" data-section="equipe">
              <h2 className="font-display text-lg font-semibold text-white">
                Equipe técnica e criação ({tmdbDossier.crew.length})
              </h2>
              <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                {tmdbDossier.crew.map((member, idx) => (
                  <button
                    key={`${member.id}-${idx}`}
                    type="button"
                    onClick={() =>
                      setActivePerson({
                        kind: 'tmdb',
                        id: member.id,
                        name: member.name,
                        role: translateTmdbJob(member.job),
                        photoUrl: member.profileUrl,
                      })
                    }
                    className="flex items-center gap-3 rounded-xl border border-white/[0.06] bg-[#0b1019] p-2.5 text-left transition hover:border-violet-400/45 hover:bg-[#101827]"
                  >
                    <div className="h-12 w-10 shrink-0 overflow-hidden rounded-md">
                      <MediaImage src={member.profileUrl} alt={member.name} title={member.name} />
                    </div>
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-white">{member.name}</p>
                      <p className="truncate text-[11px] text-[#8d9fb6]">
                        {translateTmdbJob(member.job)}
                      </p>
                    </div>
                  </button>
                ))}
                {!tmdbDossier.crew.length && (
                  <p className="col-span-full text-xs text-[#7c8da5]">
                    Nenhuma equipe técnica informada pelo TMDB.
                  </p>
                )}
              </div>
            </section>

            <section className="rounded-2xl border border-white/[0.07] bg-[#111824] p-6" data-section="elenco">
              <h2 className="font-display text-lg font-semibold text-white">
                Elenco principal ({tmdbDossier.cast.length})
              </h2>
              <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                {tmdbDossier.cast.map((actor) => (
                  <button
                    key={actor.id}
                    type="button"
                    onClick={() =>
                      setActivePerson({
                        kind: 'tmdb',
                        id: actor.id,
                        name: actor.name,
                        role: actor.character || 'Elenco',
                        photoUrl: actor.profileUrl,
                      })
                    }
                    className="flex items-center gap-3 rounded-xl border border-white/[0.06] bg-[#0b1019] p-2.5 text-left transition hover:border-violet-400/45 hover:bg-[#101827]"
                  >
                    <div className="h-12 w-10 shrink-0 overflow-hidden rounded-md">
                      <MediaImage src={actor.profileUrl} alt={actor.name} title={actor.name} />
                    </div>
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-white">{actor.name}</p>
                      <p className="truncate text-[11px] text-[#8d9fb6]">
                        {actor.character || 'Elenco'}
                        {actor.episodeCount ? ` · ${actor.episodeCount} ep.` : ''}
                      </p>
                    </div>
                  </button>
                ))}
                {!tmdbDossier.cast.length && (
                  <p className="col-span-full text-xs text-[#7c8da5]">
                    Nenhum integrante de elenco informado pelo TMDB.
                  </p>
                )}
              </div>
            </section>
          </div>
        </div>
      )}

      {!isTmdbMode && franchiseRoot && (
        <div className="space-y-6">
          {/* Unified Franchise Timeline: Seasons, Movies, OVAs, ONAs, Spin-offs */}
          <section className="rounded-2xl border border-white/[0.07] bg-[#111824] p-6">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div>
                <h2 className="font-display text-lg font-semibold text-white">
                  Universo da Franquia: Temporadas, Filmes, OVAs, ONAs e Spin-offs
                </h2>
                {target.kind === 'crunchyroll' && (watchedSeasons.length > 1 || specialRowsCount > 0) && (
                  <p className="mt-1 text-xs text-[#9eb0c7]">
                    Série unificada no Atlas (
                    {watchedSeasons.length > 0
                      ? `${watchedSeasons.length} ${watchedSeasons.length === 1 ? 'temporada' : 'temporadas'} no histórico: ${watchedSeasons.map((s) => `T${s}`).join(', ')}`
                      : '0 temporadas de TV'}
                    {specialRowsCount > 0
                      ? ` + ${specialRowsCount} ${specialRowsCount === 1 ? 'filme/especial' : 'filmes/especiais'}`
                      : ''}
                    ). Clique em qualquer entrada abaixo para abrir o dossiê completo.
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
                    node.format === 'TV'
                      ? 'Anime'
                      : FRANCHISE_FORMAT_LABELS[node.format || ''] || node.format || 'Anime';
                  const relationLabel =
                    RELATION_LABELS[item.relationType] || item.relationType;
                  const epText = node.episodes ? `${node.episodes} ep.` : '';
                  const safeAniListUrl = isSafeHttpUrl(node.siteUrl)
                    ? node.siteUrl!
                    : `https://anilist.co/anime/${node.id}`;
                  const itemTitle = resolveMediaTitle(node, aliases);
                  const matchedNodeGroups = animeGroups.filter((g) => {
                    const gMeta = animeMetadata[g.id];
                    const gCached = coverCache[g.id];
                    if (gMeta?.anilistId === node.id) return true;
                    if (gCached && !gCached.unmatched && gCached.id === node.id) return true;
                    return false;
                  });
                  const fullNode = node as Partial<AniListMedia>;
                  const nodeJfMatch = findJellyfinCatalogMatch(
                    [itemTitle, node.title?.english, node.title?.romaji, ...(fullNode.synonyms || [])],
                    node.seasonYear || node.startDate?.year || null,
                    jellyfinCatalog,
                    String(node.format || '').toUpperCase() === 'MOVIE' ? 'Movie' : 'Series',
                  );
                  const nodeExtLinks = fullNode.externalLinks?.length
                    ? fullNode.externalLinks
                    : cachedAnimeExternalMeta[node.id]?.externalLinks;
                  const watchItemLinks = buildAniListAnimeExternalLinks({
                    title: itemTitle,
                    matchedGroups: matchedNodeGroups,
                    externalLinks: nodeExtLinks,
                    jellyfinServerUrl,
                    jellyfinCatalogMatch: nodeJfMatch,
                    plexServerUrl,
                    inheritedLinks: inheritedAnimeLinksById.get(node.id) || [],
                  });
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
                            alt={itemTitle}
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
                              {itemTitle}
                            </p>
                          </div>
                          <p className="tabular-nums text-[11px] text-[#8d9fb6]">
                            {[year || '—', epText, node.averageScore != null ? `${node.averageScore}/100` : '']
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                        </div>
                      </button>
                      <div className="flex flex-wrap items-center justify-between gap-1.5 border-t border-white/[0.06] px-2.5 py-1.5">
                        <button
                          type="button"
                          onClick={() => onOpenAnimeAniList(node.id, node as AniListMedia)}
                          className="text-[11px] font-semibold text-[#eab56b] hover:underline"
                        >
                          Dossiê
                        </button>
                        <div className="flex items-center gap-2">
                          {watchItemLinks.map((wl) => (
                            <a
                              key={`${wl.provider}-${node.id}`}
                              href={wl.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              title={wl.label}
                              className={`text-[10px] font-semibold hover:underline ${
                                wl.provider === 'crunchyroll'
                                  ? 'text-[#ffb074]'
                                  : wl.provider === 'plex'
                                    ? 'text-[#f0b429]'
                                    : 'text-violet-300'
                              }`}
                            >
                              {wl.provider === 'crunchyroll'
                                ? 'CR'
                                : wl.provider === 'plex'
                                  ? 'PX'
                                  : 'JF'}
                            </a>
                          ))}
                          <a
                            href={safeAniListUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label={`Abrir ${itemTitle} no AniList`}
                            className="text-[#7c8da5] hover:text-white"
                          >
                            <ExternalLink className="h-3 w-3" aria-hidden="true" />
                          </a>
                        </div>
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

      {!isTmdbMode && details && (
        <div className="space-y-8">
          {/* Equipe (before Elenco / Personagens) — Staff clickable to open PersonDossierModal */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <section className="rounded-2xl border border-white/[0.07] bg-[#111824] p-6" data-section="equipe">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="font-display text-lg font-semibold text-white">
                  Staff completo ({(details.staff?.edges || primaryMedia?.staff?.edges || []).length})
                </h2>
                {loadingMoreStaff && (
                  <span className="text-[11px] text-[#8d9fb6]">Carregando restante do staff…</span>
                )}
              </div>
              <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                {(details.staff?.edges || primaryMedia?.staff?.edges || []).map((s, idx) => {
                  const staffId = s.node?.id;
                  return typeof staffId === 'number' && staffId > 0 ? (
                    <button
                      key={`${staffId}-${s.role ?? ''}-${idx}`}
                      type="button"
                      onClick={() =>
                        setActivePerson({
                          kind: 'anilist',
                          id: staffId,
                          name: s.node?.name?.full || 'Staff',
                          role: translateStaffRole(s.role),
                          photoUrl: s.node?.image?.medium || null,
                        })
                      }
                      className="flex items-center gap-3 rounded-xl border border-white/[0.06] bg-[#0b1019] p-2.5 text-left transition hover:border-[#eab56b]/45 hover:bg-[#101827]"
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
                    </button>
                  ) : (
                    <div
                      key={`staff-${idx}`}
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
                  );
                })}
                {!(details.staff?.edges || primaryMedia?.staff?.edges || []).length && (
                  <p className="col-span-full text-xs text-[#7c8da5]">
                    Nenhum membro de staff informado pelo AniList.
                  </p>
                )}
              </div>
            </section>

            <section className="rounded-2xl border border-white/[0.07] bg-[#111824] p-6" data-section="elenco">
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
          </div>

          {/* Community Score Distribution */}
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
        </div>
      )}

      {/* Community Reviews & Comments (Cobra Critic style) */}
      {(() => {
        const reviewCategory: ReviewCategory =
          target.kind === 'anilist'
            ? target.mediaType === 'MANGA'
              ? 'manga'
              : 'anime'
            : target.kind === 'tmdb'
              ? target.mediaType === 'tv'
                ? 'series'
                : 'movie'
              : effectiveWatchKind === 'series'
                ? 'series'
                : isWatchMovie
                  ? 'movie'
                  : 'anime';
        const reviewMediaKey =
          target.kind === 'anilist'
            ? `${reviewCategory}:al:${target.entry.media.id}`
            : target.kind === 'tmdb'
              ? `${reviewCategory}:tmdb:${target.tmdbId}`
              : primaryMedia?.id
                ? `anime:al:${primaryMedia.id}`
                : tmdbDossier?.id
                  ? `${reviewCategory}:tmdb:${tmdbDossier.id}`
                  : `${reviewCategory}:watch:${target.group.id}`;
        const reviewYear =
          target.kind === 'anilist'
            ? target.entry.media.startDate?.year ?? null
            : target.kind === 'tmdb'
              ? tmdbDossier?.year ?? (Number((tmdbDossier?.releaseDate || '').slice(0, 4)) || null)
              : primaryMedia?.startDate?.year ??
                tmdbDossier?.year ??
                (Number((tmdbDossier?.releaseDate || '').slice(0, 4)) || null) ??
                cachedTmdbCover?.year ??
                watchMeta?.year ??
                null;
        const reviewCoverUrl = isTmdbMode
          ? tmdbDossier?.posterUrl || cachedTmdbCover?.url || null
          : resolveCoverUrl(primaryMedia) || null;
        const anilistTargetId =
          target.kind === 'anilist'
            ? target.entry.media.id
            : primaryMedia?.id || null;
        const anilistTargetType: 'MANGA' | 'ANIME' | null =
          target.kind === 'anilist'
            ? target.mediaType
            : primaryMedia?.id && !isTmdbMode
              ? 'ANIME'
              : null;
        const initialDims =
          anilistTargetId && anilistTargetType === 'MANGA'
            ? mangaRatings[String(anilistTargetId)] || null
            : anilistTargetId && anilistTargetType === 'ANIME'
              ? animeRatings[String(anilistTargetId)] || null
              : null;
        const studioLabel = isTmdbMode
          ? null
          : primaryMedia?.studios?.nodes?.[0]?.name || null;
        const cleanBriefSynopsis = synopsis
          ? String(synopsis)
              .replace(/<br\s*\/?>/gi, ' ')
              .replace(/<[^>]+>/g, ' ')
              .replace(/\s{2,}/g, ' ')
              .trim()
              .slice(0, 420)
          : null;
        const reviewMatchTitles = [
          pageTitle,
          target.kind === 'crunchyroll' ? target.group.title : null,
          ...(target.kind === 'crunchyroll' ? target.group.rows.map((r) => r.series) : []),
          tmdbDossier?.title,
          tmdbDossier?.originalTitle,
          tmdbDossier?.englishTitle,
          cachedTmdbCover?.title,
          cachedTmdbCover?.originalTitle,
          cachedTmdbCover?.englishTitle,
          primaryMedia?.title?.english,
          primaryMedia?.title?.romaji,
          primaryMedia?.title?.native,
          primaryMedia?.id ? aliases[String(primaryMedia.id)] : null,
          ...(primaryMedia?.synonyms || []),
        ].filter((t): t is string => Boolean(t && String(t).trim()));
        return (
          <CommunityReviewsPanel
            mediaKey={reviewMediaKey}
            category={reviewCategory}
            mediaTitle={pageTitle}
            mediaCoverUrl={reviewCoverUrl}
            mediaYear={reviewYear}
            matchTitles={reviewMatchTitles}
            mediaPreview={{
              coverUrl: reviewCoverUrl,
              year: reviewYear,
              creator: studioLabel,
              subtitle: isTmdbMode ? (reviewCategory === 'movie' ? 'Filme' : 'Série') : primaryMedia?.format || null,
              synopsis: cleanBriefSynopsis,
            }}
            initialDimensions={initialDims}
            onSaveDimensions={
              anilistTargetId && anilistTargetType && onSaveRating
                ? (dims) => onSaveRating(anilistTargetType, anilistTargetId, dims)
                : undefined
            }
            allowPreferredTitleEdit={Boolean(target.kind === 'anilist' && onSaveAlias)}
            initialPreferredTitle={
              target.kind === 'anilist' ? aliases[String(target.entry.media.id)] || '' : ''
            }
            onSavePreferredTitle={
              target.kind === 'anilist' && onSaveAlias
                ? (next) => onSaveAlias(target.entry.media.id, next)
                : undefined
            }
            openEditorSignal={openReviewSignal}
            currentUserId={currentUserId}
            currentUserRole={currentUserRole}
            readOnly={readOnly}
            preloadedReviews={preloadedReviews}
            onNotify={onNotify}
          />
        );
      })()}

      {/* Dedicated Referências section */}
      {(() => {
        const refLinks: Array<{ label: string; url: string; accent?: string }> = [];
        const seenUrls = new Set<string>();
        const pushRef = (label: string, url?: string | null, accent?: string) => {
          if (!url || !isSafeHttpUrl(url) || seenUrls.has(url)) return;
          seenUrls.add(url);
          refLinks.push({ label, url, accent });
        };

        if (isTmdbMode && tmdbDossier) {
          pushRef('TMDB', tmdbDossier.tmdbUrl, 'text-violet-300 border-violet-400/35');
          if (tmdbDossier.imdbId && /^tt\d+$/.test(tmdbDossier.imdbId)) {
            pushRef(
              'IMDb',
              `https://www.imdb.com/title/${tmdbDossier.imdbId}/`,
              'text-[#eab56b] border-[#eab56b]/35',
            );
          }
        }
        if (primaryMedia?.id) {
          pushRef(
            'AniList',
            isSafeHttpUrl(details?.siteUrl || primaryMedia.siteUrl)
              ? details?.siteUrl || primaryMedia.siteUrl
              : `https://anilist.co/${primaryMedia.type === 'ANIME' ? 'anime' : 'manga'}/${primaryMedia.id}`,
            'text-[#43c9bf] border-[#43c9bf]/35',
          );
        }
        for (const wl of heroWatchLinks) {
          pushRef(wl.label, wl.url, 'text-[#cbd5e1] border-white/15');
        }
        for (const ext of (details?.externalLinks || primaryMedia?.externalLinks || []).slice(0, 8)) {
          if (ext?.url && ext?.site) {
            pushRef(ext.site, ext.url, 'text-[#cbd5e1] border-white/15');
          }
        }

        if (!refLinks.length) return null;
        return (
          <section className="rounded-2xl border border-white/[0.07] bg-[#111824] p-6" data-section="referencias">
            <h2 className="font-display text-lg font-semibold text-white">Referências</h2>
            <div className="mt-3 flex flex-wrap gap-2">
              {refLinks.map((ref) => (
                <a
                  key={`${ref.label}-${ref.url}`}
                  href={ref.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`inline-flex items-center gap-1.5 rounded-lg border bg-[#0b1019] px-3 py-1.5 text-xs font-semibold transition hover:bg-white/[0.06] ${
                    ref.accent || 'border-white/15 text-[#cbd5e1]'
                  }`}
                >
                  {ref.label} <ExternalLink className="h-3 w-3" aria-hidden="true" />
                </a>
              ))}
            </div>
          </section>
        );
      })()}

      {/* Related Movies & Series (TMDB) — paginated <> beyond 12 */}
      {isTmdbMode && mergedRelatedTmdb.length > 0 && (() => {
        const totalPages = Math.max(1, Math.ceil(mergedRelatedTmdb.length / RELATED_PER_PAGE));
        const safePage = Math.min(relatedPage, totalPages - 1);
        const visibleItems = mergedRelatedTmdb.slice(
          safePage * RELATED_PER_PAGE,
          (safePage + 1) * RELATED_PER_PAGE,
        );
        return (
          <section className="rounded-2xl border border-white/[0.07] bg-[#111824] p-6" data-section="relacionados-tmdb">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-lg font-semibold text-white">
                Filmes e séries relacionados ({mergedRelatedTmdb.length})
              </h2>
              {totalPages > 1 && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={safePage === 0}
                    onClick={() => setRelatedPage((p) => Math.max(0, p - 1))}
                    aria-label="Página anterior de relacionados"
                    className="flex h-7 w-7 items-center justify-center rounded-md border border-white/15 text-white transition hover:border-violet-400/50 disabled:cursor-not-allowed disabled:opacity-35"
                  >
                    <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                  </button>
                  <span className="tabular-nums text-[11px] text-[#9eb0c7]">
                    {safePage + 1}/{totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={safePage >= totalPages - 1}
                    onClick={() => setRelatedPage((p) => Math.min(totalPages - 1, p + 1))}
                    aria-label="Próxima página de relacionados"
                    className="flex h-7 w-7 items-center justify-center rounded-md border border-white/15 text-white transition hover:border-violet-400/50 disabled:cursor-not-allowed disabled:opacity-35"
                  >
                    <ChevronRight className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              )}
            </div>
            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4 md:grid-cols-6">
              {visibleItems.map((rel) => (
                <div
                  key={`${rel.mediaType}:${rel.id}`}
                  className="flex flex-col overflow-hidden rounded-xl border border-white/[0.08] bg-[#0b1019] transition hover:border-violet-400/50"
                >
                  <button
                    type="button"
                    onClick={() => onOpenTmdb?.(rel.id, rel.mediaType, rel)}
                    className="flex flex-1 flex-col text-left"
                  >
                    <div className="relative aspect-[2/3] w-full overflow-hidden">
                      <MediaImage src={rel.posterUrl} alt={rel.title} kind="anime" />
                      <span className="absolute left-2 top-2 rounded bg-[#0b1019]/90 px-1.5 py-0.5 text-[10px] font-semibold text-violet-300 ring-1 ring-white/10">
                        {rel.mediaType === 'movie' ? 'Filme' : 'Série'}
                      </span>
                    </div>
                    <div className="flex flex-1 flex-col justify-between gap-1.5 p-2.5">
                      <p className="line-clamp-2 text-xs font-semibold text-white">{rel.title}</p>
                      <p className="tabular-nums text-[11px] text-[#8d9fb6]">
                        {[rel.year || '—', rel.voteAverage != null ? `★ ${rel.voteAverage.toFixed(1)}` : '']
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    </div>
                  </button>
                  <div className="flex items-center justify-between border-t border-white/[0.06] px-2.5 py-1.5">
                    <button
                      type="button"
                      onClick={() => onOpenTmdb?.(rel.id, rel.mediaType, rel)}
                      className="text-[11px] font-semibold text-violet-300 hover:underline"
                    >
                      Abrir dossiê
                    </button>
                    <a
                      href={`https://www.themoviedb.org/${rel.mediaType}/${rel.id}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`Abrir ${rel.title} no TMDB`}
                      className="text-[#7c8da5] hover:text-white"
                    >
                      <ExternalLink className="h-3 w-3" aria-hidden="true" />
                    </a>
                  </div>
                </div>
              ))}
            </div>
          </section>
        );
      })()}

      {/* Cross-Media Recommendations: Animes, Mangás & Quadrinhos — paginated <> beyond 12 */}
      {isTmdbMode && crossMediaAnimeManga.length > 0 && (() => {
        const totalPages = Math.max(1, Math.ceil(crossMediaAnimeManga.length / RELATED_PER_PAGE));
        const safePage = Math.min(crossMediaPage, totalPages - 1);
        const visibleMatches = crossMediaAnimeManga.slice(
          safePage * RELATED_PER_PAGE,
          (safePage + 1) * RELATED_PER_PAGE,
        );
        return (
          <section className="rounded-2xl border border-white/[0.07] bg-[#111824] p-6" data-section="temas-semelhantes">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-lg font-semibold text-white">
                  Animes e mangás com temas semelhantes na sua coleção
                </h2>
                <p className="mt-1 text-xs text-[#8d9fb6]">
                  Conexões temáticas cruzadas entre esta obra e sua biblioteca (inclui quadrinhos).
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span className="tabular-nums text-xs text-[#8d9fb6]">
                  {crossMediaAnimeManga.length} correspondências
                </span>
                {totalPages > 1 && (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={safePage === 0}
                      onClick={() => setCrossMediaPage((p) => Math.max(0, p - 1))}
                      aria-label="Página anterior de temas semelhantes"
                      className="flex h-7 w-7 items-center justify-center rounded-md border border-white/15 text-white transition hover:border-[#eab56b]/50 disabled:cursor-not-allowed disabled:opacity-35"
                    >
                      <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <span className="tabular-nums text-[11px] text-[#9eb0c7]">
                      {safePage + 1}/{totalPages}
                    </span>
                    <button
                      type="button"
                      disabled={safePage >= totalPages - 1}
                      onClick={() => setCrossMediaPage((p) => Math.min(totalPages - 1, p + 1))}
                      aria-label="Próxima página de temas semelhantes"
                      className="flex h-7 w-7 items-center justify-center rounded-md border border-white/15 text-white transition hover:border-[#eab56b]/50 disabled:cursor-not-allowed disabled:opacity-35"
                    >
                      <ChevronRight className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                )}
              </div>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4 md:grid-cols-6">
              {visibleMatches.map((match) => {
                if (match.mediaType === 'COMIC' && match.comic) {
                  const comicId = match.comic.id;
                  return onOpenComic ? (
                    <button
                      key={`COMIC:${comicId}`}
                      type="button"
                      onClick={() => onOpenComic(comicId)}
                      className="flex flex-col overflow-hidden rounded-xl border border-white/[0.08] bg-[#0b1019] text-left transition hover:border-amber-400/60"
                    >
                      <div className="relative aspect-[2/3] w-full overflow-hidden">
                        <MediaImage src={match.comic.coverUrl} alt={match.title} kind="manga" />
                        <span className="absolute left-2 top-2 rounded bg-[#0b1019]/90 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300 ring-1 ring-white/10">
                          Quadrinho
                        </span>
                      </div>
                      <div className="flex flex-1 flex-col justify-between gap-1.5 p-2.5">
                        <p className="line-clamp-2 text-xs font-semibold text-white">{match.title}</p>
                        <p className="line-clamp-2 text-[11px] text-[#8d9fb6]">{match.reason}</p>
                      </div>
                    </button>
                  ) : (
                    <div
                      key={`COMIC:${comicId}`}
                      className="flex flex-col overflow-hidden rounded-xl border border-white/[0.08] bg-[#0b1019] text-left"
                    >
                      <div className="relative aspect-[2/3] w-full overflow-hidden">
                        <MediaImage src={match.comic.coverUrl} alt={match.title} kind="manga" />
                        <span className="absolute left-2 top-2 rounded bg-[#0b1019]/90 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300 ring-1 ring-white/10">
                          Quadrinho
                        </span>
                      </div>
                      <div className="flex flex-1 flex-col justify-between gap-1.5 p-2.5">
                        <p className="line-clamp-2 text-xs font-semibold text-white">{match.title}</p>
                        <p className="line-clamp-2 text-[11px] text-[#8d9fb6]">{match.reason}</p>
                      </div>
                    </div>
                  );
                }
                if (!match.entry) return null;
                const entryId = match.entry.media.id;
                return (
                  <button
                    key={`${match.mediaType}:${entryId}`}
                    type="button"
                    onClick={() =>
                      match.mediaType === 'ANIME'
                        ? onOpenAnimeAniList(entryId)
                        : onOpenManga(entryId)
                    }
                    className="flex flex-col overflow-hidden rounded-xl border border-white/[0.08] bg-[#0b1019] text-left transition hover:border-[#eab56b]/50"
                  >
                    <div className="relative aspect-[2/3] w-full overflow-hidden">
                      <MediaImage
                        src={resolveCoverUrl(match.entry.media)}
                        alt={match.title}
                        kind={match.mediaType === 'ANIME' ? 'anime' : 'manga'}
                      />
                      <span
                        className={`absolute left-2 top-2 rounded bg-[#0b1019]/90 px-1.5 py-0.5 text-[10px] font-semibold ring-1 ring-white/10 ${
                          match.mediaType === 'ANIME' ? 'text-[#43c9bf]' : 'text-[#eab56b]'
                        }`}
                      >
                        {match.mediaType === 'ANIME' ? 'Anime' : 'Mangá'}
                      </span>
                    </div>
                    <div className="flex flex-1 flex-col justify-between gap-1.5 p-2.5">
                      <p className="line-clamp-2 text-xs font-semibold text-white">{match.title}</p>
                      <p className="line-clamp-2 text-[11px] text-[#8d9fb6]">{match.reason}</p>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        );
      })()}

      {/* Unified Discovery Trail (AniList community recs + similar library works + cross-media parity) */}
      {!isTmdbMode && (details || similarLocal.length > 0 || crossMediaForAniList.length > 0) && (() => {
        type UnifiedRecCard = {
          key: string;
          title: string;
          coverUrl: string;
          kind: 'anime' | 'manga';
          badge: string;
          badgeClass: string;
          subtitle: string;
          cta: string;
          externalHref?: string;
          onOpen?: () => void;
        };
        const cards: UnifiedRecCard[] = [];
        const seenKeys = new Set<string>();

        const allRecs = (details?.recommendations?.nodes || []).filter((n) => n.mediaRecommendation);
        for (const rec of allRecs) {
          const node = rec.mediaRecommendation!;
          const k = `anilist:${node.type}:${node.id}`;
          if (seenKeys.has(k)) continue;
          seenKeys.add(k);
          const inManga = node.type === 'MANGA' && allMangaEntries.some((x) => x.media.id === node.id);
          const inAnime = node.type === 'ANIME' && allAnimeEntries.some((x) => x.media.id === node.id);
          const externalHref = isSafeHttpUrl(node.siteUrl)
            ? node.siteUrl!
            : `https://anilist.co/${node.type === 'ANIME' ? 'anime' : 'manga'}/${node.id}`;
          cards.push({
            key: k,
            title: resolveMediaTitle(node, aliases),
            coverUrl: resolveCoverUrl(node),
            kind: node.type === 'ANIME' ? 'anime' : 'manga',
            badge: node.type === 'ANIME' ? 'Anime' : 'Mangá',
            badgeClass: node.type === 'ANIME' ? 'text-[#43c9bf]' : 'text-[#eab56b]',
            subtitle: rec.rating != null ? `Votos: ${rec.rating}` : 'Recomendado',
            cta: inManga || inAnime ? 'Na coleção' : 'Abrir dossiê',
            externalHref,
            onOpen: () =>
              node.type === 'MANGA'
                ? onOpenManga(node.id, inManga ? undefined : node)
                : onOpenAnimeAniList(node.id, inAnime ? undefined : node),
          });
        }

        for (const { entry, common } of similarLocal) {
          const k = `anilist:${entry.media_type}:${entry.media.id}`;
          if (seenKeys.has(k)) continue;
          seenKeys.add(k);
          cards.push({
            key: k,
            title: resolveMediaTitle(entry.media, aliases),
            coverUrl: resolveCoverUrl(entry.media),
            kind: entry.media_type === 'ANIME' ? 'anime' : 'manga',
            badge: entry.media_type === 'ANIME' ? 'Anime' : 'Mangá',
            badgeClass: entry.media_type === 'ANIME' ? 'text-[#43c9bf]' : 'text-[#eab56b]',
            subtitle: common === 1 ? '1 tema em comum' : `${common} temas em comum`,
            cta: 'Na biblioteca',
            onOpen: () =>
              entry.media_type === 'ANIME'
                ? onOpenAnimeAniList(entry.media.id)
                : onOpenManga(entry.media.id),
          });
        }

        const totalPages = Math.max(1, Math.ceil(cards.length / RELATED_PER_PAGE));
        const safePage = Math.min(aniRecsPage, totalPages - 1);
        const visibleCards = cards.slice(
          safePage * RELATED_PER_PAGE,
          (safePage + 1) * RELATED_PER_PAGE,
        );
        const showMainRecs = cards.length > 0 || (Boolean(details) && crossMediaForAniList.length === 0);
        if (!showMainRecs) return null;
        return (
          <section className="rounded-2xl border border-white/[0.07] bg-[#111824] p-6" data-section="recomendacoes-descoberta">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-lg font-semibold text-white">
                Recomendações e semelhantes{cards.length > 0 ? ` (${cards.length})` : ''}
              </h2>
              {totalPages > 1 && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={safePage === 0}
                    onClick={() => setAniRecsPage((p) => Math.max(0, p - 1))}
                    aria-label="Página anterior de recomendações"
                    className="flex h-7 w-7 items-center justify-center rounded-md border border-white/15 text-white transition hover:border-[#43c9bf]/50 disabled:cursor-not-allowed disabled:opacity-35"
                  >
                    <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                  </button>
                  <span className="tabular-nums text-[11px] text-[#9eb0c7]">
                    {safePage + 1}/{totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={safePage >= totalPages - 1}
                    onClick={() => setAniRecsPage((p) => Math.min(totalPages - 1, p + 1))}
                    aria-label="Próxima página de recomendações"
                    className="flex h-7 w-7 items-center justify-center rounded-md border border-white/15 text-white transition hover:border-[#43c9bf]/50 disabled:cursor-not-allowed disabled:opacity-35"
                  >
                    <ChevronRight className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              )}
            </div>
            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4 md:grid-cols-6">
              {visibleCards.map((card) => (
                <div
                  key={card.key}
                  className="flex flex-col overflow-hidden rounded-xl border border-white/[0.08] bg-[#0b1019] transition hover:border-[#43c9bf]/50"
                >
                  <button
                    type="button"
                    disabled={!card.onOpen}
                    onClick={card.onOpen}
                    className="flex flex-1 flex-col text-left disabled:cursor-default"
                  >
                    <div className="relative aspect-[2/3] w-full overflow-hidden">
                      <MediaImage src={card.coverUrl} alt={card.title} kind={card.kind} />
                      <span
                        className={`absolute left-2 top-2 rounded bg-[#0b1019]/90 px-1.5 py-0.5 text-[10px] font-semibold ring-1 ring-white/10 ${card.badgeClass}`}
                      >
                        {card.badge}
                      </span>
                    </div>
                    <div className="flex flex-1 flex-col justify-between gap-1.5 p-2.5">
                      <p className="line-clamp-2 text-xs font-semibold text-white">{card.title}</p>
                      <p className="line-clamp-2 text-[11px] text-[#8d9fb6]">{card.subtitle}</p>
                    </div>
                  </button>
                  <div className="flex items-center justify-between border-t border-white/[0.06] px-2.5 py-1.5">
                    <button
                      type="button"
                      disabled={!card.onOpen}
                      onClick={card.onOpen}
                      className="text-[11px] font-semibold text-[#43c9bf] hover:underline disabled:text-[#7c8da5]"
                    >
                      {card.cta}
                    </button>
                    {card.externalHref && (
                      <a
                        href={card.externalHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={`Abrir ${card.title} no AniList`}
                        className="text-[#7c8da5] hover:text-white"
                      >
                        <ExternalLink className="h-3 w-3" aria-hidden="true" />
                      </a>
                    )}
                  </div>
                </div>
              ))}
              {!cards.length && (
                <p className="col-span-full text-xs text-[#7c8da5]">
                  Nenhuma recomendação ou obra semelhante encontrada ainda.
                </p>
              )}
            </div>
          </section>
        );
      })()}

      {/* Dedicated Cross-Media Recommendations for Animes and Mangás (parity with TMDb Series/Movies) */}
      {!isTmdbMode && crossMediaForAniList.length > 0 && (() => {
        const totalPages = Math.max(1, Math.ceil(crossMediaForAniList.length / RELATED_PER_PAGE));
        const safePage = Math.min(crossMediaPage, totalPages - 1);
        const visibleMatches = crossMediaForAniList.slice(
          safePage * RELATED_PER_PAGE,
          (safePage + 1) * RELATED_PER_PAGE,
        );
        return (
          <section className="rounded-2xl border border-white/[0.07] bg-[#111824] p-6" data-section="temas-semelhantes">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-lg font-semibold text-white">
                  Séries, filmes e quadrinhos com temas semelhantes na sua coleção
                </h2>
                <p className="mt-1 text-xs text-[#8d9fb6]">
                  Conexões temáticas cruzadas entre esta obra e sua biblioteca.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span className="tabular-nums text-xs text-[#8d9fb6]">
                  {crossMediaForAniList.length} correspondências
                </span>
                {totalPages > 1 && (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={safePage === 0}
                      onClick={() => setCrossMediaPage((p) => Math.max(0, p - 1))}
                      aria-label="Página anterior de temas semelhantes"
                      className="flex h-7 w-7 items-center justify-center rounded-md border border-white/15 text-white transition hover:border-[#eab56b]/50 disabled:cursor-not-allowed disabled:opacity-35"
                    >
                      <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <span className="tabular-nums text-[11px] text-[#9eb0c7]">
                      {safePage + 1}/{totalPages}
                    </span>
                    <button
                      type="button"
                      disabled={safePage >= totalPages - 1}
                      onClick={() => setCrossMediaPage((p) => Math.min(totalPages - 1, p + 1))}
                      aria-label="Próxima página de temas semelhantes"
                      className="flex h-7 w-7 items-center justify-center rounded-md border border-white/15 text-white transition hover:border-[#eab56b]/50 disabled:cursor-not-allowed disabled:opacity-35"
                    >
                      <ChevronRight className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                )}
              </div>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4 md:grid-cols-6">
              {visibleMatches.map((match) => {
                if (match.mediaType === 'COMIC' && match.comic) {
                  const comicId = match.comic.id;
                  return (
                    <button
                      key={`COMIC:${comicId}`}
                      type="button"
                      disabled={!onOpenComic}
                      onClick={() => onOpenComic?.(comicId)}
                      className="flex flex-col overflow-hidden rounded-xl border border-white/[0.08] bg-[#0b1019] text-left transition hover:border-amber-400/60 disabled:cursor-default"
                    >
                      <div className="relative aspect-[2/3] w-full overflow-hidden">
                        <MediaImage src={match.comic.coverUrl} alt={match.title} kind="manga" />
                        <span className="absolute left-2 top-2 rounded bg-[#0b1019]/90 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300 ring-1 ring-white/10">
                          Quadrinho
                        </span>
                      </div>
                      <div className="flex flex-1 flex-col justify-between gap-1.5 p-2.5">
                        <p className="line-clamp-2 text-xs font-semibold text-white">{match.title}</p>
                        <p className="line-clamp-2 text-[11px] text-[#8d9fb6]">{match.reason}</p>
                      </div>
                    </button>
                  );
                }
                if (match.tmdbCache?.id && (match.mediaType === 'SERIES' || match.mediaType === 'MOVIE')) {
                  const mt: TmdbMediaType = match.mediaType === 'MOVIE' ? 'movie' : 'tv';
                  const tid = match.tmdbCache.id;
                  const tCache = match.tmdbCache;
                  return (
                    <button
                      key={`tmdb:${mt}:${tid}`}
                      type="button"
                      disabled={!onOpenTmdb}
                      onClick={() =>
                        onOpenTmdb?.(tid, mt, {
                          id: tid,
                          mediaType: mt,
                          title: match.title,
                          originalTitle: tCache.originalTitle ?? null,
                          year: tCache.year ?? null,
                          posterUrl: tCache.url ?? null,
                          backdropUrl: tCache.backdropUrl ?? null,
                          overview: null,
                          voteAverage: tCache.voteAverage ?? null,
                        })
                      }
                      className="flex flex-col overflow-hidden rounded-xl border border-white/[0.08] bg-[#0b1019] text-left transition hover:border-violet-400/60 disabled:cursor-default"
                    >
                      <div className="relative aspect-[2/3] w-full overflow-hidden">
                        <MediaImage src={tCache.url || ''} alt={match.title} kind="anime" />
                        <span
                          className={`absolute left-2 top-2 rounded bg-[#0b1019]/90 px-1.5 py-0.5 text-[10px] font-semibold ring-1 ring-white/10 ${
                            mt === 'movie' ? 'text-sky-300' : 'text-violet-300'
                          }`}
                        >
                          {mt === 'movie' ? 'Filme' : 'Série'}
                        </span>
                      </div>
                      <div className="flex flex-1 flex-col justify-between gap-1.5 p-2.5">
                        <p className="line-clamp-2 text-xs font-semibold text-white">{match.title}</p>
                        <p className="line-clamp-2 text-[11px] text-[#8d9fb6]">{match.reason}</p>
                      </div>
                    </button>
                  );
                }
                return null;
              })}
            </div>
          </section>
        );
      })()}

      {/* Embedded Trailer moved to the very last section */}
      {(trailerEmbedUrl || trailerUrl) && (
        <section className="rounded-2xl border border-white/[0.07] bg-[#111824] p-6" data-section="trailer">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-lg font-semibold text-white">Trailer oficial</h2>
            {trailerUrl && (
              <a
                href={trailerUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#eab56b] hover:underline"
              >
                Abrir vídeo externo <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </a>
            )}
          </div>

          {trailerEmbedUrl ? (
            <div className="mt-4 overflow-hidden rounded-xl border border-white/10 bg-[#070a10]">
              <div className="aspect-video w-full">
                <iframe
                  src={trailerEmbedUrl}
                  title={`Trailer de ${pageTitle}`}
                  className="h-full w-full"
                  loading="lazy"
                  referrerPolicy="strict-origin-when-cross-origin"
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                  allowFullScreen
                />
              </div>
            </div>
          ) : trailerUrl ? (
            <a
              href={trailerUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-4 inline-flex items-center gap-2 rounded-xl border border-[#eab56b]/30 bg-[#0b1019] px-4 py-3 text-xs font-semibold text-[#eab56b] hover:bg-[#eab56b]/10"
            >
              Assistir trailer oficial <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          ) : null}
        </section>
      )}

      <PersonDossierModal
        person={activePerson}
        onClose={() => setActivePerson(null)}
        animeEntries={allAnimeEntries}
        mangaEntries={allMangaEntries}
        comicsEntries={comicsEntries}
        manualWatchEntries={manualWatchEntries}
        tmdbWatchGroupsByKey={tmdbWatchGroupsByKey}
        aliases={aliases}
        onOpenTmdb={
          onOpenTmdb
            ? (id, mt, fromPerson) => {
                if (fromPerson) onRememberPerson?.(fromPerson);
                onOpenTmdb(id, mt);
              }
            : undefined
        }
        onOpenMediaById={(id, type, fromPerson) => {
          if (fromPerson) onRememberPerson?.(fromPerson);
          if (type === 'ANIME') onOpenAnimeAniList(id);
          else onOpenManga(id);
        }}
      />

      <StudioDossierModal
        studio={activeStudio}
        onClose={() => setActiveStudio(null)}
        animeEntries={allAnimeEntries}
        comicsEntries={comicsEntries}
        animeGroups={animeGroups}
        seriesGroups={seriesGroups}
        movieGroups={movieGroups}
        animeMetadata={animeMetadata}
        animeCoverCache={animeCoverCache}
        tmdbCoverCache={tmdbCoverCache}
        aliases={aliases}
        animeRatings={animeRatings}
        onOpenAnimeAniList={(id, fromStudio) => {
          if (fromStudio) onRememberStudio?.(fromStudio);
          onOpenAnimeAniList(id);
        }}
        onOpenAnimeSeries={
          onOpenAnimeSeries
            ? (seriesId, fromStudio) => {
                if (fromStudio) onRememberStudio?.(fromStudio);
                onOpenAnimeSeries(seriesId);
              }
            : undefined
        }
        onOpenTmdb={
          onOpenTmdb
            ? (id, mt, fromStudio) => {
                if (fromStudio) onRememberStudio?.(fromStudio);
                onOpenTmdb(id, mt);
              }
            : undefined
        }
        onOpenComic={
          onOpenComic
            ? (comicId, fromStudio) => {
                if (fromStudio) onRememberStudio?.(fromStudio);
                onOpenComic(comicId);
              }
            : undefined
        }
      />

      {!readOnly && currentUserRole === 'admin' && onDeleteFromAtlas && confirmDeleteAtlasOpen && (
        <div
          className="fixed inset-0 z-[98] flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label="Confirmar exclusão do Atlas"
          data-modal="confirm-delete-atlas"
          onClick={() => {
            if (!deletingFromAtlas) setConfirmDeleteAtlasOpen(false);
          }}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-rose-500/35 bg-[#111824] p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="font-display text-lg font-bold text-white">Excluir do Atlas</h3>
            <p className="mt-3 text-sm leading-relaxed text-[#d7e0ec]">
              Tem certeza que deseja excluir essa entrada do Atlas? Ela não irá mais aparecer tanto
              na busca quanto na sua biblioteca.
            </p>
            {deleteAtlasError && (
              <p className="mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                {deleteAtlasError}
              </p>
            )}
            <div className="mt-5 flex items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={deletingFromAtlas}
                onClick={() => setConfirmDeleteAtlasOpen(false)}
                className="rounded-lg border border-white/15 px-4 py-2 text-xs font-medium text-[#d7e0ec] transition hover:border-white/30 disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={deletingFromAtlas}
                onClick={async () => {
                  setDeletingFromAtlas(true);
                  setDeleteAtlasError('');
                  try {
                    await onDeleteFromAtlas(target);
                    setConfirmDeleteAtlasOpen(false);
                  } catch (err) {
                    setDeleteAtlasError(
                      err instanceof Error ? err.message : 'Não foi possível excluir esta entrada.',
                    );
                  } finally {
                    setDeletingFromAtlas(false);
                  }
                }}
                className="rounded-lg bg-rose-600 px-4 py-2 text-xs font-bold text-white transition hover:bg-rose-500 disabled:opacity-50"
              >
                {deletingFromAtlas ? 'Excluindo…' : 'Excluir do Atlas'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
