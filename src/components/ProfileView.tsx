import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Award,
  BookOpen,
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  Clapperboard,
  Crown,
  Film,
  GripVertical,
  Layers,
  LayoutList,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Trophy,
  Tv,
  Upload,
  X,
} from 'lucide-react';
import { ActivityCharts, ScoreHistogram } from '@/src/components/ActivityCharts';
import {
  BADGE_TIER_META,
  BadgeEmblem,
  EquippedTitlePill,
} from '@/src/components/BadgeEmblem';
import { BannerHeader, type BannerOption } from '@/src/components/BannerHeader';
import { MediaImage } from '@/src/components/MediaImage';
import { ProgressBar } from '@/src/components/ProgressBar';
import {
  collapseConsecutiveActivities,
  dedupeEmptyListActivities,
  formatActivityActionText,
} from '@/src/lib/analytics';
import {
  batchLookupAnimeCovers,
  fetchBatchMainCharacters,
  readCachedDossierCharacters,
} from '@/src/lib/anilist';
import {
  buildAvatarCandidates,
  isSafeAvatarSrc,
  type CachedCharacterPortrait,
} from '@/src/lib/avatarCatalog';
import {
  BOOK_STATUS_LABELS,
  BOOKS_UPDATED_EVENT,
  hydrateBooksStore,
  readBooksStore,
  type BookEntry,
} from '@/src/lib/books';
import {
  addProfileSection,
  getProfileLayoutStorageKey,
  hideProfileSection,
  moveProfileSection,
  PROFILE_SECTION_META,
  readStoredProfileLayout,
  reorderProfileSection,
  resolveSectionTitle,
  updateProfileSectionConfig,
  writeStoredProfileLayout,
  type ProfileSectionConfig,
  type ProfileSectionId,
} from '@/src/lib/profileLayout';
import {
  DEFAULT_SIDEBAR_ITEM_LABELS,
  hideSidebarItem,
  moveSidebarItem,
  readStoredSidebarLayout,
  reorderSidebarItem,
  resolveSidebarItemLabel,
  showSidebarItem,
  updateSidebarItemLabel,
  writeStoredSidebarLayout,
  type SidebarItemPref,
} from '@/src/lib/sidebarLayout';
import {
  ANIME_MATCHER_VERSION,
  ANIME_STATUS_LABELS,
  computeMean,
  extractGroupMaxEpisodeHint,
  extractGroupYearHint,
  findBestAniListCandidate,
  formatFuzzyDate,
  formatIsoDate,
  formatMediaFormatLabel,
  fuzzyToDate,
  getCriticalMean,
  getGroupLatestThumbnail,
  inferGroupSingleSeason,
  isKnownWesternAnimationTitle,
  isSafeHttpUrl,
  isUnidentifiedWatchTitle,
  MANGA_STATUS_LABELS,
  normalizeKnownTitleVariant,
  readAnimeCoverCache,
  resolveCoverUrl,
  resolveEffectiveAnimeMetadata,
  resolveMatchedAnimeEntryForGroup,
  resolveMediaTitle,
  resolveWatchGroupTitle,
  translateGenre,
  writeAnimeCoverCache,
} from '@/src/lib/mediaHelpers';
import {
  computeAnimeWatchProgress,
  expandSearchQueryVariants,
  haystackMatchesTokens,
  normalizeSearchStylizedText,
  normalizeSearchText,
  tokenizeSearchWords,
} from '@/src/lib/progress';
import {
  BADGE_TIER_RANK,
  computeAtlasProgression,
  detectUnlockedBadgeUpgrades,
  type AtlasBadge,
} from '@/src/lib/progression';
import { fetchTmdbDossierCloud, resolvePreferredTmdbTitle } from '@/src/lib/tmdb';
import type {
  ActivityItem,
  AniListMedia,
  AnimeCoverCacheItem,
  AnimeSeriesGroup,
  AnimeSeriesMetadata,
  AtlasReview,
  AtlasUserRole,
  BannerPreference,
  ChapterReference,
  ComicEntry,
  LibraryEntry,
  MainSection,
  ManualWatchEntriesMap,
  TmdbCoverCacheItem,
  TmdbMediaType,
  WatchEvent,
} from '@/src/types/atlas';

type NavShortcutSection =
  | 'mangas'
  | 'animes'
  | 'series'
  | 'filmes'
  | 'quadrinhos'
  | 'livros'
  | 'acompanhamento'
  | 'retrospectiva';

type Top5MediaTab = 'mangas' | 'animes' | 'series' | 'filmes' | 'quadrinhos' | 'livros';

type Top5Map = Record<Top5MediaTab, string[]>;

const EMPTY_TOP5: Top5Map = {
  mangas: [],
  animes: [],
  series: [],
  filmes: [],
  quadrinhos: [],
  livros: [],
};

const TOP5_TABS: Array<{ key: Top5MediaTab; label: string; accent: string }> = [
  { key: 'mangas', label: 'Mangás', accent: 'text-[#eab56b]' },
  { key: 'animes', label: 'Animes', accent: 'text-[#43c9bf]' },
  { key: 'series', label: 'Séries', accent: 'text-violet-300' },
  { key: 'filmes', label: 'Filmes', accent: 'text-sky-300' },
  { key: 'quadrinhos', label: 'Quadrinhos', accent: 'text-emerald-300' },
  { key: 'livros', label: 'Livros', accent: 'text-amber-300' },
];

interface ProfileViewProps {
  username: string;
  currentUserId?: string | null;
  userRole?: AtlasUserRole;
  mangaEntries: LibraryEntry[];
  animeEntries: LibraryEntry[];
  seriesGroups?: AnimeSeriesGroup[];
  movieGroups?: AnimeSeriesGroup[];
  comicsEntries?: ComicEntry[];
  booksEntries?: BookEntry[];
  watchEvents: WatchEvent[];
  animeGroups: AnimeSeriesGroup[];
  animeMetadata: Record<string, AnimeSeriesMetadata>;
  animeCoverCache?: Record<string, AnimeCoverCacheItem>;
  tmdbCoverCache?: Record<string, TmdbCoverCacheItem>;
  manualWatchEntries?: ManualWatchEntriesMap;
  onUpdateAnimeCoverCache?: (patch: Record<string, AnimeCoverCacheItem>) => void;
  onUpdateTmdbCoverCache?: (patch: Record<string, TmdbCoverCacheItem>) => void;
  aliases: Record<string, string>;
  mangaRatings?: Record<string, Record<string, number>>;
  animeRatings?: Record<string, Record<string, number>>;
  userReviews?: AtlasReview[];
  chapterRefs?: Record<string, number>;
  chapterSources?: Record<string, ChapterReference>;
  activities: ActivityItem[];
  activityError: string;
  activityLoading: boolean;
  animeLastSync: string | null;
  syncing?: boolean;
  syncStatusLabel?: string;
  onSyncAll?: () => void;
  onRefreshActivity: () => void;
  onRefreshChapterSources?: () => Promise<void>;
  onRefreshMissingStaff?: () => Promise<void>;
  bannerPref: BannerPreference;
  onSaveBanner: (pref: BannerPreference) => Promise<void>;
  onUploadBanner: (file: File) => Promise<void>;
  onOpenManga: (id: number, discoverMedia?: AniListMedia) => void;
  onOpenAnimeSeries: (seriesId: string) => void;
  onOpenAnimeAniList: (id: number, discoverMedia?: AniListMedia) => void;
  onOpenTmdb?: (tmdbId: number, mediaType: TmdbMediaType) => void;
  onOpenComic?: (comicId: string) => void;
  onOpenBook?: (bookId: string) => void;
  onNavigateSection?: (section: NavShortcutSection) => void;
  layoutEditToken?: number;
  readOnly?: boolean;
}

export function ProfileView({
  username,
  currentUserId = null,
  userRole = 'member',
  mangaEntries,
  animeEntries,
  seriesGroups = [],
  movieGroups = [],
  comicsEntries = [],
  booksEntries: booksEntriesProp,
  watchEvents,
  animeGroups,
  animeMetadata,
  animeCoverCache: syncedCoverCache,
  tmdbCoverCache = {},
  manualWatchEntries = {},
  onUpdateAnimeCoverCache,
  onUpdateTmdbCoverCache,
  aliases,
  mangaRatings = {},
  animeRatings = {},
  userReviews = [],
  activities,
  activityError,
  activityLoading,
  animeLastSync,
  syncing = false,
  syncStatusLabel,
  onSyncAll,
  onRefreshActivity,
  bannerPref,
  onSaveBanner,
  onUploadBanner,
  onOpenManga,
  onOpenAnimeSeries,
  onOpenAnimeAniList,
  onOpenTmdb,
  onOpenComic,
  onOpenBook,
  onNavigateSection,
  layoutEditToken = 0,
  readOnly = false,
}: ProfileViewProps) {
  const [scopeMode, setScopeMode] = useState<'manga' | 'anime' | 'consolidado'>('manga');
  const [localCoverCache, setLocalCoverCache] = useState<Record<string, AnimeCoverCacheItem>>(() =>
    readOnly ? {} : readAnimeCoverCache(),
  );
  const coverCache = syncedCoverCache ?? (readOnly ? {} : localCoverCache);
  const recentBatchLookupSigRef = useRef('');
  const recentSeriesEpisodesSigRef = useRef('');

  const [localBooksStore, setLocalBooksStore] = useState<BookEntry[]>(() =>
    readOnly || booksEntriesProp !== undefined ? [] : readBooksStore(currentUserId).books,
  );
  useEffect(() => {
    if (readOnly || booksEntriesProp !== undefined) return;
    let active = true;
    const syncBooks = () => {
      setLocalBooksStore(readBooksStore(currentUserId).books);
      void hydrateBooksStore(currentUserId).then((hydrated) => {
        if (active) setLocalBooksStore(hydrated.books);
      });
    };
    syncBooks();
    window.addEventListener(BOOKS_UPDATED_EVENT, syncBooks);
    window.addEventListener('storage', syncBooks);
    return () => {
      active = false;
      window.removeEventListener(BOOKS_UPDATED_EVENT, syncBooks);
      window.removeEventListener('storage', syncBooks);
    };
  }, [readOnly, booksEntriesProp, currentUserId]);
  const effectiveBooksEntries = booksEntriesProp ?? localBooksStore;

  const profileStorageKey = useMemo(
    () => (username || 'default').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_') || 'default',
    [username],
  );
  const avatarStorageKey = `atlas-profile-avatar:${profileStorageKey}`;
  const top5StorageKey = `atlas-profile-top5:${profileStorageKey}`;
  const layoutStorageKey = getProfileLayoutStorageKey(profileStorageKey);

  const [profileLayout, setProfileLayout] = useState<ProfileSectionConfig[]>(() =>
    readOnly ? readStoredProfileLayout('__readonly__') : readStoredProfileLayout(layoutStorageKey),
  );
  const [editingLayout, setEditingLayout] = useState(false);
  const [layoutSnapshot, setLayoutSnapshot] = useState<ProfileSectionConfig[] | null>(null);
  const [draggingSectionId, setDraggingSectionId] = useState<ProfileSectionId | null>(null);
  const draggingSectionIdRef = useRef<ProfileSectionId | null>(null);
  const [dragOverSectionId, setDragOverSectionId] = useState<ProfileSectionId | null>(null);
  const [addSectionAnchorId, setAddSectionAnchorId] = useState<ProfileSectionId | null | undefined>(
    undefined,
  );
  const [editingSectionConfigId, setEditingSectionConfigId] = useState<ProfileSectionId | null>(null);
  const [sectionTitleDraft, setSectionTitleDraft] = useState('');
  const [sectionLimitDraft, setSectionLimitDraft] = useState('');
  const lastLayoutEditTokenRef = useRef(0);
  const profileLayoutRef = useRef(profileLayout);
  profileLayoutRef.current = profileLayout;

  // Modular sidebar menu editor state (only persisted for current userId)
  const [sidebarMenuModalOpen, setSidebarMenuModalOpen] = useState(false);
  const [sidebarDraft, setSidebarDraft] = useState<SidebarItemPref[]>(() =>
    readOnly ? [] : readStoredSidebarLayout(currentUserId),
  );
  const [draggingMenuId, setDraggingMenuId] = useState<MainSection | null>(null);
  const [editingMenuLabelId, setEditingMenuLabelId] = useState<MainSection | null>(null);
  const [menuLabelDraft, setMenuLabelDraft] = useState('');

  useEffect(() => {
    if (readOnly || layoutEditToken <= 0 || layoutEditToken === lastLayoutEditTokenRef.current) return;
    lastLayoutEditTokenRef.current = layoutEditToken;
    setLayoutSnapshot(profileLayoutRef.current.map((item) => ({ ...item })));
    setSidebarDraft(readStoredSidebarLayout(currentUserId));
    setEditingLayout(true);
  }, [readOnly, layoutEditToken, currentUserId]);

  const [avatarUrl, setAvatarUrl] = useState<string>(() => {
    if (readOnly || typeof window === 'undefined') return '';
    try {
      const saved = window.localStorage.getItem(`atlas-profile-avatar:${(username || 'default').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_') || 'default'}`) || '';
      return isSafeAvatarSrc(saved) ? saved : '';
    } catch {
      return '';
    }
  });
  const [editingAvatar, setEditingAvatar] = useState(false);
  const [avatarTab, setAvatarTab] = useState<'portraits' | 'covers'>('portraits');
  const [avatarDraftSelection, setAvatarDraftSelection] = useState('');
  const [avatarDraftLabel, setAvatarDraftLabel] = useState('');
  const [avatarDraftUrl, setAvatarDraftUrl] = useState('');
  const [avatarPendingFileName, setAvatarPendingFileName] = useState('');
  const [avatarQuery, setAvatarQuery] = useState('');
  const [avatarNotice, setAvatarNotice] = useState('');
  const [avatarError, setAvatarError] = useState('');
  const [avatarFetchingPortraits, setAvatarFetchingPortraits] = useState(false);
  const [fetchedPortraits, setFetchedPortraits] = useState<CachedCharacterPortrait[]>([]);
  const avatarPortraitsFetchSigRef = useRef('');
  const avatarFileInputRef = useRef<HTMLInputElement | null>(null);

  const [top5Tab, setTop5Tab] = useState<Top5MediaTab>('mangas');
  const [editingTop5, setEditingTop5] = useState(false);
  const [top5Query, setTop5Query] = useState('');
  const [top5Map, setTop5Map] = useState<Top5Map>(() => {
    if (readOnly || typeof window === 'undefined') return EMPTY_TOP5;
    try {
      const raw = window.localStorage.getItem(`atlas-profile-top5:${(username || 'default').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_') || 'default'}`);
      if (!raw) return EMPTY_TOP5;
      const parsed = JSON.parse(raw) as Partial<Top5Map>;
      return {
        mangas: Array.isArray(parsed.mangas) ? parsed.mangas.map(String).slice(0, 5) : [],
        animes: Array.isArray(parsed.animes) ? parsed.animes.map(String).slice(0, 5) : [],
        series: Array.isArray(parsed.series) ? parsed.series.map(String).slice(0, 5) : [],
        filmes: Array.isArray(parsed.filmes) ? parsed.filmes.map(String).slice(0, 5) : [],
        quadrinhos: Array.isArray(parsed.quadrinhos) ? parsed.quadrinhos.map(String).slice(0, 5) : [],
        livros: Array.isArray(parsed.livros) ? parsed.livros.map(String).slice(0, 5) : [],
      };
    } catch {
      return EMPTY_TOP5;
    }
  });

  useEffect(() => {
    if (readOnly || typeof window === 'undefined') return;
    try {
      if (avatarUrl) window.localStorage.setItem(avatarStorageKey, avatarUrl);
      else window.localStorage.removeItem(avatarStorageKey);
    } catch {
      // ignore storage quota errors
    }
  }, [readOnly, avatarStorageKey, avatarUrl]);

  function updateTop5(updater: (prev: Top5Map) => Top5Map) {
    setTop5Map((prev) => {
      const next = updater(prev);
      if (!readOnly && typeof window !== 'undefined') {
        try {
          window.localStorage.setItem(top5StorageKey, JSON.stringify(next));
        } catch {
          // ignore storage quota errors
        }
      }
      return next;
    });
  }

  useEffect(() => {
    if (readOnly || typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(top5StorageKey, JSON.stringify(top5Map));
    } catch {
      // ignore storage quota errors
    }
  }, [readOnly, top5StorageKey, top5Map]);

  const [selectedBadge, setSelectedBadge] = useState<AtlasBadge | null>(null);
  const equippedTitleStorageKey = `atlas-profile-equipped-title:${profileStorageKey}`;
  const seenBadgesStorageKey = `atlas-profile-seen-badges:${profileStorageKey}`;

  const [equippedTitleBadgeId, setEquippedTitleBadgeId] = useState<string>(() => {
    if (typeof window === 'undefined') return '';
    try {
      return window.localStorage.getItem(`atlas-profile-equipped-title:${(username || 'default').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_') || 'default'}`) || '';
    } catch {
      return '';
    }
  });
  const [unlockToast, setUnlockToast] = useState<AtlasBadge | null>(null);
  const [unlockToastQueue, setUnlockToastQueue] = useState<AtlasBadge[]>([]);

  useEffect(() => {
    if (readOnly || typeof window === 'undefined') return;
    try {
      if (equippedTitleBadgeId) {
        window.localStorage.setItem(equippedTitleStorageKey, equippedTitleBadgeId);
      } else {
        window.localStorage.removeItem(equippedTitleStorageKey);
      }
    } catch {
      // ignore storage quota errors
    }
  }, [readOnly, equippedTitleStorageKey, equippedTitleBadgeId]);

  const [titlesModalOpen, setTitlesModalOpen] = useState(false);

  useEffect(() => {
    if (
      !selectedBadge &&
      !titlesModalOpen &&
      !editingAvatar &&
      addSectionAnchorId === undefined &&
      !editingSectionConfigId
    ) {
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (selectedBadge) setSelectedBadge(null);
        else if (titlesModalOpen) setTitlesModalOpen(false);
        else if (editingAvatar) setEditingAvatar(false);
        else if (editingSectionConfigId) setEditingSectionConfigId(null);
        else if (addSectionAnchorId !== undefined) setAddSectionAnchorId(undefined);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedBadge, titlesModalOpen, editingAvatar, addSectionAnchorId, editingSectionConfigId]);

  const progression = useMemo(
    () =>
      computeAtlasProgression({
        mangaEntries,
        animeEntries,
        seriesGroups,
        movieGroups,
        comicsEntries,
        watchEvents,
        activities,
        mangaRatings,
        animeRatings,
        userReviews,
        currentUserId,
        currentUsername: username,
        animeLastSync,
      }),
    [
      mangaEntries,
      animeEntries,
      seriesGroups,
      movieGroups,
      comicsEntries,
      watchEvents,
      activities,
      mangaRatings,
      animeRatings,
      userReviews,
      currentUserId,
      username,
      animeLastSync,
    ],
  );

  const unlockedBadges = useMemo(
    () => progression.badges.filter((b) => b.tier !== 'none'),
    [progression.badges],
  );

  const equippedBadge = useMemo(
    () =>
      equippedTitleBadgeId
        ? unlockedBadges.find((b) => b.id === equippedTitleBadgeId) || null
        : null,
    [equippedTitleBadgeId, unlockedBadges],
  );

  // Detect newly unlocked badge tiers once per upgrade (silent seed on first run)
  useEffect(() => {
    if (readOnly || typeof window === 'undefined') return;
    if (progression.totalXp <= 0) return;
    try {
      const raw = window.localStorage.getItem(seenBadgesStorageKey);
      if (!raw) {
        const initialSeen: Record<string, number> = {};
        for (const badge of progression.badges) {
          if (badge.tier !== 'none') initialSeen[badge.id] = BADGE_TIER_RANK[badge.tier];
        }
        window.localStorage.setItem(seenBadgesStorageKey, JSON.stringify(initialSeen));
        return;
      }
      const parsed = JSON.parse(raw) as Record<string, number>;
      const { upgrades, nextSeen } = detectUnlockedBadgeUpgrades(
        progression.badges,
        parsed && typeof parsed === 'object' ? parsed : {},
      );
      if (upgrades.length > 0) {
        window.localStorage.setItem(seenBadgesStorageKey, JSON.stringify(nextSeen));
        setUnlockToastQueue((prev) => {
          const existingKeys = new Set(prev.map((x) => `${x.id}:${x.tier}`));
          const additions = upgrades.filter((u) => !existingKeys.has(`${u.id}:${u.tier}`));
          return additions.length > 0 ? [...prev, ...additions] : prev;
        });
      }
    } catch {
      // ignore storage errors
    }
  }, [readOnly, seenBadgesStorageKey, progression.badges, progression.totalXp]);

  useEffect(() => {
    if (unlockToast || unlockToastQueue.length === 0) return;
    const [next, ...rest] = unlockToastQueue;
    setUnlockToast(next);
    setUnlockToastQueue(rest);
  }, [unlockToast, unlockToastQueue]);

  useEffect(() => {
    if (!unlockToast) return;
    const timer = window.setTimeout(() => setUnlockToast(null), 7000);
    return () => window.clearTimeout(timer);
  }, [unlockToast]);

  const behaviorBadges = useMemo(
    () => progression.badges.filter((b) => b.group === 'comportamento'),
    [progression.badges],
  );
  const mediaBadges = useMemo(
    () => progression.badges.filter((b) => b.group === 'midia'),
    [progression.badges],
  );

  const activeCollection = useMemo(() => {
    if (scopeMode === 'manga') return mangaEntries;
    if (scopeMode === 'anime') return animeEntries;
    return [...mangaEntries, ...animeEntries];
  }, [scopeMode, mangaEntries, animeEntries]);

  const personalScoresList = useMemo(() => {
    const scores: number[] = [];
    for (const e of activeCollection) {
      const ratingsMap = e.media_type === 'ANIME' ? animeRatings : mangaRatings;
      const crit = getCriticalMean(ratingsMap[String(e.anilist_id)]);
      const effective = crit ?? (e.score > 0 ? e.score : null);
      if (effective !== null && effective > 0) scores.push(effective);
    }
    return scores;
  }, [activeCollection, mangaRatings, animeRatings]);

  const averagePersonalScore = personalScoresList.length
    ? computeMean(personalScoresList)
    : null;

  const getEffectiveActivityTs = useMemo(() => {
    const entryMap = new Map<string, LibraryEntry>();
    for (const e of mangaEntries) entryMap.set(`MANGA:${e.media.id}`, e);
    for (const e of animeEntries) entryMap.set(`ANIME:${e.media.id}`, e);
    return (a: ActivityItem): number => {
      const matched = entryMap.get(`${a.media.type}:${a.media.id}`);
      const completed = fuzzyToDate(matched?.completedAt);
      if (completed && Number.isFinite(completed.getTime()) && /conclu/i.test(activityActionText(a))) {
        return Math.floor(completed.getTime() / 1000);
      }
      return a.createdAt || 0;
    };
  }, [mangaEntries, animeEntries]);

  const sortedActivities = useMemo(
    () => [...activities].sort((a, b) => getEffectiveActivityTs(b) - getEffectiveActivityTs(a)),
    [activities, getEffectiveActivityTs],
  );

  const cleanedSortedActivities = useMemo(
    () =>
      dedupeEmptyListActivities(sortedActivities, (item) => {
        const ts = getEffectiveActivityTs(item);
        if (!Number.isFinite(ts) || ts <= 0) return '';
        const d = new Date(ts * 1000);
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      }),
    [sortedActivities, getEffectiveActivityTs],
  );

  const readingFeedActivities = useMemo(
    () =>
      cleanedSortedActivities.filter(
        (a) => !/\bplans?\b/i.test(String(a?.status || '')),
      ),
    [cleanedSortedActivities],
  );

  const collapsedFeedActivities = useMemo(
    () => collapseConsecutiveActivities(readingFeedActivities).slice(0, 10),
    [readingFeedActivities],
  );

  const entryMediaById = useMemo(() => {
    const map = new Map<number, LibraryEntry['media']>();
    for (const e of mangaEntries) map.set(e.media.id, e.media);
    for (const e of animeEntries) map.set(e.media.id, e.media);
    return map;
  }, [mangaEntries, animeEntries]);

  const enrichActivityMedia = (media: ActivityItem['media']): ActivityItem['media'] => {
    const lib = entryMediaById.get(media.id);
    if (!lib) return media;
    const mergedSynonyms = [
      ...new Set([...(lib.synonyms || []), ...(media.synonyms || [])].filter(Boolean)),
    ];
    return {
      ...media,
      ...lib,
      title: {
        romaji: lib.title?.romaji || media.title?.romaji || null,
        english: lib.title?.english || media.title?.english || null,
        native: lib.title?.native || media.title?.native || null,
      },
      synonyms: mergedSynonyms.length ? mergedSynonyms : undefined,
      countryOfOrigin: lib.countryOfOrigin || media.countryOfOrigin,
    };
  };

  const totalChaptersRead = useMemo(
    () => mangaEntries.reduce((acc, e) => acc + Math.max(0, e.progress || 0), 0),
    [mangaEntries],
  );
  const totalVolumesRead = useMemo(
    () => mangaEntries.reduce((acc, e) => acc + Math.max(0, e.progressVolumes || 0), 0),
    [mangaEntries],
  );

  const watchStats = useMemo(() => {
    let completed = 0;
    let totalDurationMs = 0;
    let timedCount = 0;
    for (const w of watchEvents) {
      if (w.completed) completed++;
      if (w.duration_ms && w.duration_ms > 0 && w.completed) {
        totalDurationMs += w.duration_ms;
        timedCount++;
      }
    }
    return {
      completed,
      hoursConfirmed: totalDurationMs > 0 ? totalDurationMs / 3600000 : null,
      timedCount,
    };
  }, [watchEvents]);

  const bannerOptions: BannerOption[] = useMemo(
    () =>
      [...mangaEntries, ...animeEntries]
        .slice()
        .sort(
          (a, b) =>
            (b.score || 0) - (a.score || 0) ||
            (b.media.averageScore || 0) - (a.media.averageScore || 0),
        )
        .slice(0, 40)
        .map((e) => ({
          id: String(e.media.id),
          title: resolveMediaTitle(e.media, aliases),
          image: e.media.bannerImage || resolveCoverUrl(e.media),
          score: e.score || 0,
        })),
    [mangaEntries, animeEntries, aliases],
  );

  const topGenres = useMemo(() => {
    const map: Record<string, { count: number; scores: number[] }> = {};
    for (const e of activeCollection) {
      for (const g of e.media.genres || []) {
        const slot = (map[g] ??= { count: 0, scores: [] });
        slot.count++;
        if (e.score > 0) slot.scores.push(e.score);
      }
    }
    return Object.entries(map)
      .sort((a, b) => b[1].count - a[1].count)
      .slice(0, 8);
  }, [activeCollection]);

  const maxGenreCount = Math.max(1, ...topGenres.map(([, v]) => v.count));

  const statusCounts = useMemo(() => {
    const labels = scopeMode === 'anime' ? ANIME_STATUS_LABELS : MANGA_STATUS_LABELS;
    return Object.entries(labels)
      .map(([key, label]) => ({
        label,
        count: activeCollection.filter((e) => e.status === key).length,
      }))
      .filter((x) => x.count > 0);
  }, [activeCollection, scopeMode]);

  const formatCounts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const e of activeCollection) {
      const f = e.media.format || 'Não informado';
      map[f] = (map[f] || 0) + 1;
    }
    return Object.entries(map)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6);
  }, [activeCollection]);

  const longestActiveReads = useMemo(() => {
    const now = Date.now();
    return mangaEntries
      .filter((e) => e.status === 'CURRENT' && fuzzyToDate(e.startedAt))
      .map((e) => {
        const start = fuzzyToDate(e.startedAt)!;
        const days = Math.max(1, Math.round((now - start.getTime()) / 86400000));
        return { entry: e, days };
      })
      .sort((a, b) => b.days - a.days)
      .slice(0, 5);
  }, [mangaEntries]);

  const recentAnimes = useMemo(() => {
    const groupMap = new Map<string, AnimeSeriesGroup>();
    const groupByRowId = new Map<string, AnimeSeriesGroup>();
    for (const g of animeGroups) {
      groupMap.set(g.id, g);
      for (const r of g.rows) {
        if (r?.id) groupByRowId.set(r.id, g);
      }
    }
    const seenWorkIds = new Set<string>();
    const result: Array<{ row: WatchEvent; group: AnimeSeriesGroup | undefined; workId: string }> = [];
    const sorted = watchEvents
      .filter((row) => !isKnownWesternAnimationTitle(row.series || row.title))
      .slice()
      .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
    for (const row of sorted) {
      const group = groupByRowId.get(row.id) || groupMap.get(row.series_id || `sem-id-${row.id}`);
      const workId = group?.id || row.series_id || `sem-id-${row.id}`;
      if (seenWorkIds.has(workId)) continue;
      seenWorkIds.add(workId);
      result.push({ row, group, workId });
      if (result.length >= 6) break;
    }
    return result;
  }, [watchEvents, animeGroups]);

  const recentAnimeMatches = useMemo(() => {
    const out = new Map<string, LibraryEntry | null>();
    for (const { row, group, workId } of recentAnimes) {
      const seriesId = workId;
      if (out.has(seriesId)) continue;
      const rows = group?.rows || [row];
      const savedMeta = animeMetadata[seriesId];
      const candidateGroup: AnimeSeriesGroup = group || {
        id: seriesId,
        title: row.series || '',
        rows,
        latestDate: row.date || '',
        completeCount: row.completed ? 1 : 0,
        uniqueEpisodeCount: row.episode != null ? 1 : 0,
        years: new Set(row.date ? [row.date.slice(0, 4)] : []),
      };
      out.set(
        seriesId,
        resolveMatchedAnimeEntryForGroup(
          candidateGroup,
          animeEntries,
          aliases,
          savedMeta,
          coverCache[seriesId],
        ),
      );
    }
    return out;
  }, [recentAnimes, animeEntries, animeMetadata, aliases, coverCache]);

  useEffect(() => {
    if (readOnly || !recentAnimes.length) return;
    const missingBySeries = new Map<
      string,
      { seriesId: string; title: string; season: number | null }
    >();
    for (const { row, group, workId } of recentAnimes) {
      const seriesId = workId;
      if (missingBySeries.has(seriesId)) continue;
      if (recentAnimeMatches.get(seriesId)) continue;
      if (coverCache[seriesId]) continue;
      const saved = animeMetadata[seriesId];
      if (saved?.confirmed && saved.episodes && saved.episodes > 0) continue;
      const title = (saved?.customTitle?.trim() || row.series || group?.title || '').trim();
      if (!title || isUnidentifiedWatchTitle(title)) continue;
      missingBySeries.set(seriesId, {
        seriesId,
        title,
        season: inferGroupSingleSeason(group?.rows || [row]),
      });
    }
    if (!missingBySeries.size) return;
    const missingList = [...missingBySeries.values()];
    const sig = missingList.map((m) => `${m.seriesId}:${m.title}`).join('|');
    if (recentBatchLookupSigRef.current === sig) return;
    recentBatchLookupSigRef.current = sig;

    let cancelled = false;
    const uniqueTitles = [...new Set(missingList.map((m) => m.title))];
    batchLookupAnimeCovers(uniqueTitles)
      .then((res) => {
        if (cancelled) return;
        const patch: Record<string, AnimeCoverCacheItem> = {};
        for (const item of missingList) {
          const candidates = res[item.title] || [];
          const grp = animeGroups.find((g) => g.id === item.seriesId);
          const match = findBestAniListCandidate(
            item.title,
            candidates,
            aliases,
            item.season,
            grp ? extractGroupYearHint(grp, item.title) : null,
            grp ? extractGroupMaxEpisodeHint(grp.rows) : null,
          );
          if (match) {
            patch[item.seriesId] = {
              url: match.coverImage?.extraLarge || match.coverImage?.large || null,
              bannerImage: match.bannerImage || undefined,
              id: match.id,
              title: resolveMediaTitle(match, aliases),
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
            };
          } else {
            patch[item.seriesId] = {
              url: null,
              averageScore: null,
              unmatched: true,
              matcherVersion: ANIME_MATCHER_VERSION,
            };
          }
        }
        if (onUpdateAnimeCoverCache) {
          onUpdateAnimeCoverCache(patch);
        } else if (!readOnly) {
          setLocalCoverCache((prev) => {
            const next = { ...prev, ...patch };
            writeAnimeCoverCache(next);
            return next;
          });
        }
      })
      .catch(() => {
        // fallback gracefully to local metadata/thumbnails
      });

    return () => {
      cancelled = true;
    };
  }, [readOnly, recentAnimes, recentAnimeMatches, coverCache, animeMetadata, aliases, onUpdateAnimeCoverCache]);

  const top5PoolByTab = useMemo(() => {
    type Candidate = {
      id: string;
      title: string;
      baseTitle: string;
      year: number | null;
      format: string;
      popularity: number;
      score: number;
      coverUrl: string;
      searchText: string;
      altTitlesText: string;
      collectionText: string;
      kind: 'manga' | 'anime';
      open: () => void;
    };
    const stripSub = (s: string) =>
      normalizeKnownTitleVariant(s)
        .replace(/\s*\((?:19|20)\d{2}\)\s*$/g, '')
        .replace(/\s*(?:season|temporada|part|parte)\s+\d+.*$/i, '')
        .replace(/\s*[:\-–—].*$/, '')
        .trim()
        .toLowerCase();
    const withHomonymYears = (list: Candidate[]): Candidate[] => {
      const yearsByKey = new Map<string, Set<number>>();
      for (const item of list) {
        const key = item.title.trim().toLowerCase().replace(/\s*\((?:19|20)\d{2}\)\s*$/, '');
        if (!yearsByKey.has(key)) yearsByKey.set(key, new Set());
        if (item.year) yearsByKey.get(key)!.add(item.year);
      }
      return list.map((item) => {
        const key = item.title.trim().toLowerCase().replace(/\s*\((?:19|20)\d{2}\)\s*$/, '');
        const years = yearsByKey.get(key);
        if (years && years.size >= 2 && item.year && !/\((?:19|20)\d{2}\)/.test(item.title)) {
          return { ...item, title: `${item.title} (${item.year})` };
        }
        return item;
      });
    };

    const mangas: Candidate[] = withHomonymYears(
      mangaEntries.map((e) => {
        const t = normalizeKnownTitleVariant(resolveMediaTitle(e.media, aliases));
        const altParts = [
          t,
          e.media.title?.english,
          e.media.title?.romaji,
          e.media.title?.native,
          ...(e.media.synonyms || []),
          aliases[String(e.media.id)],
        ].filter(Boolean);
        return {
          id: `manga:${e.anilist_id}`,
          title: t,
          baseTitle: stripSub(t),
          year: e.media.seasonYear || e.media.startDate?.year || null,
          format: String(e.media.format || 'MANGA').toUpperCase(),
          popularity: e.media.popularity || 0,
          score: typeof e.score === 'number' ? e.score : 0,
          coverUrl: resolveCoverUrl(e.media),
          searchText: normalizeSearchStylizedText(altParts.join(' ')),
          altTitlesText: normalizeSearchStylizedText(altParts.join(' ')),
          collectionText: '',
          kind: 'manga',
          open: () => onOpenManga(e.media.id, e.media),
        };
      }),
    );

    const animesRaw: Candidate[] = animeEntries.map((e) => {
      const t = normalizeKnownTitleVariant(resolveMediaTitle(e.media, aliases));
      const altParts = [
        t,
        e.media.title?.english,
        e.media.title?.romaji,
        e.media.title?.native,
        ...(e.media.synonyms || []),
        aliases[String(e.media.id)],
      ].filter(Boolean);
      return {
        id: `anime:${e.anilist_id}`,
        title: t,
        baseTitle: stripSub(t),
        year: e.media.seasonYear || e.media.startDate?.year || null,
        format: String(e.media.format || 'TV').toUpperCase(),
        popularity: e.media.popularity || 0,
        score: typeof e.score === 'number' ? e.score : 0,
        coverUrl: resolveCoverUrl(e.media),
        searchText: normalizeSearchStylizedText(altParts.join(' ')),
        altTitlesText: normalizeSearchStylizedText(altParts.join(' ')),
        collectionText: '',
        kind: 'anime',
        open: () => onOpenAnimeAniList(e.media.id, e.media),
      };
    });
    const seenAnimeIds = new Set(animeEntries.map((e) => e.anilist_id));
    for (const g of animeGroups) {
      const saved = animeMetadata[g.id];
      const cached = coverCache[g.id];
      if (saved?.anilistId && seenAnimeIds.has(saved.anilistId)) continue;
      if (cached?.id && seenAnimeIds.has(cached.id)) continue;
      const title = normalizeKnownTitleVariant(resolveWatchGroupTitle(g, saved, null, cached, aliases));
      if (isUnidentifiedWatchTitle(title)) continue;
      const altParts = [title, g.title, saved?.customTitle, cached?.title].filter(Boolean);
      animesRaw.push({
        id: `watch:${g.id}`,
        title,
        baseTitle: stripSub(title),
        year: extractGroupYearHint(g) || null,
        format: String(cached?.format || 'TV').toUpperCase(),
        popularity: cached?.popularity || 0,
        score: 0,
        coverUrl: (cached?.url && isSafeHttpUrl(cached.url) ? cached.url : '') || getGroupLatestThumbnail(g.rows) || '',
        searchText: normalizeSearchStylizedText(altParts.join(' ')),
        altTitlesText: normalizeSearchStylizedText(altParts.join(' ')),
        collectionText: '',
        kind: 'anime',
        open: () => onOpenAnimeSeries(g.id),
      });
    }

    const seriesRaw: Candidate[] = seriesGroups.map((g) => {
      const cached = tmdbCoverCache[g.id];
      const saved = animeMetadata[g.id];
      const title = normalizeKnownTitleVariant(
        saved?.customTitle?.trim() || resolvePreferredTmdbTitle(cached) || g.title,
      );
      const altParts = [
        title,
        g.title,
        saved?.customTitle,
        cached?.title,
        cached?.ptTitle,
        cached?.originalTitle,
        cached?.englishTitle,
        cached?.collectionName,
      ].filter(Boolean);
      return {
        id: `series:${g.id}`,
        title,
        baseTitle: stripSub(title),
        year: cached?.year || extractGroupYearHint(g) || null,
        format: 'TV',
        popularity: 0,
        score: cached?.voteAverage || 0,
        coverUrl: (cached?.url && isSafeHttpUrl(cached.url) ? cached.url : '') || getGroupLatestThumbnail(g.rows) || '',
        searchText: normalizeSearchStylizedText(altParts.join(' ')),
        altTitlesText: normalizeSearchStylizedText(altParts.join(' ')),
        collectionText: normalizeSearchText(cached?.collectionName || ''),
        kind: 'anime',
        open: () => {
          const tid = saved?.tmdbId || (!cached?.unmatched ? cached?.id : 0);
          if (onOpenTmdb && tid) onOpenTmdb(tid, 'tv');
          else onOpenAnimeSeries(g.id);
        },
      };
    });

    const filmesRaw: Candidate[] = movieGroups.map((g) => {
      const cached = tmdbCoverCache[g.id];
      const saved = animeMetadata[g.id];
      const title = normalizeKnownTitleVariant(
        saved?.customTitle?.trim() || resolvePreferredTmdbTitle(cached) || g.title,
      );
      const altParts = [
        title,
        g.title,
        saved?.customTitle,
        cached?.title,
        cached?.ptTitle,
        cached?.originalTitle,
        cached?.englishTitle,
        cached?.collectionName,
      ].filter(Boolean);
      return {
        id: `movie:${g.id}`,
        title,
        baseTitle: stripSub(title),
        year: cached?.year || extractGroupYearHint(g) || null,
        format: 'MOVIE',
        popularity: 0,
        score: cached?.voteAverage || 0,
        coverUrl: (cached?.url && isSafeHttpUrl(cached.url) ? cached.url : '') || getGroupLatestThumbnail(g.rows) || '',
        searchText: normalizeSearchStylizedText(altParts.join(' ')),
        altTitlesText: normalizeSearchStylizedText(altParts.join(' ')),
        collectionText: normalizeSearchText(cached?.collectionName || ''),
        kind: 'anime',
        open: () => {
          const tid = saved?.tmdbId || (!cached?.unmatched ? cached?.id : 0);
          if (onOpenTmdb && tid) onOpenTmdb(tid, 'movie');
          else onOpenAnimeSeries(g.id);
        },
      };
    });

    // Include manual/non-imported streaming entries (e.g., The Wire, Breaking Bad) in Top 5 selector
    const seenSeriesKeys = new Set(seriesRaw.map((x) => x.baseTitle));
    const seenMovieKeys = new Set(filmesRaw.map((x) => normalizeSearchText(x.title)));
    const seenManualTmdb = new Set<string>();
    for (const [mKey, mVal] of Object.entries(manualWatchEntries || {})) {
      if (!mVal || !mVal.title?.trim()) continue;
      const cleanTitle = normalizeKnownTitleVariant(mVal.title.trim());
      const base = stripSub(cleanTitle);
      const tmdbId = Number(mVal.tmdbId || 0);
      const cached =
        tmdbId > 0
          ? Object.values(tmdbCoverCache).find((c) => c && !c.unmatched && c.id === tmdbId)
          : undefined;
      const altParts = [
        cleanTitle,
        mVal.title,
        cached?.title,
        cached?.ptTitle,
        cached?.originalTitle,
        cached?.englishTitle,
        cached?.collectionName,
      ].filter(Boolean);
      const searchText = normalizeSearchStylizedText(altParts.join(' '));
      const collectionText = normalizeSearchText(cached?.collectionName || '');
      if (mVal.mediaType === 'movie') {
        const dedup = tmdbId > 0 ? `movie:${tmdbId}` : `movie:${normalizeSearchText(cleanTitle)}`;
        if (seenManualTmdb.has(dedup) || seenMovieKeys.has(normalizeSearchText(cleanTitle))) continue;
        seenManualTmdb.add(dedup);
        filmesRaw.push({
          id: `manual:${mKey}`,
          title: cleanTitle,
          baseTitle: base,
          year: cached?.year || (mVal.watchedDate ? Number(mVal.watchedDate.slice(0, 4)) || null : null),
          format: 'MOVIE',
          popularity: 0,
          score: cached?.voteAverage || 0,
          coverUrl:
            (mVal.posterUrl && isSafeHttpUrl(mVal.posterUrl) ? mVal.posterUrl : '') ||
            (cached?.url && isSafeHttpUrl(cached.url) ? cached.url : ''),
          searchText,
          altTitlesText: searchText,
          collectionText,
          kind: 'anime',
          open: () => {
            if (onOpenTmdb && tmdbId > 0) onOpenTmdb(tmdbId, 'movie');
          },
        });
      } else if (mVal.mediaType === 'tv' || mKey.startsWith('tmdb:tv:')) {
        const dedup = tmdbId > 0 ? `tv:${tmdbId}` : `tv:${base}`;
        if (seenManualTmdb.has(dedup) || seenSeriesKeys.has(base)) continue;
        seenManualTmdb.add(dedup);
        seriesRaw.push({
          id: `manual:${mKey}`,
          title: cleanTitle,
          baseTitle: base,
          year: cached?.year || (mVal.watchedDate ? Number(mVal.watchedDate.slice(0, 4)) || null : null),
          format: 'TV',
          popularity: 0,
          score: cached?.voteAverage || 0,
          coverUrl:
            (mVal.posterUrl && isSafeHttpUrl(mVal.posterUrl) ? mVal.posterUrl : '') ||
            (cached?.url && isSafeHttpUrl(cached.url) ? cached.url : ''),
          searchText,
          altTitlesText: searchText,
          collectionText,
          kind: 'anime',
          open: () => {
            if (onOpenTmdb && tmdbId > 0) onOpenTmdb(tmdbId, 'tv');
          },
        });
      }
    }

    const quadrinhos: Candidate[] = comicsEntries.map((c) => {
      const sText = normalizeSearchStylizedText(c.title);
      return {
        id: `comic:${c.id}`,
        title: c.title,
        baseTitle: stripSub(c.title),
        year: null,
        format: 'COMIC',
        popularity: 0,
        score: 0,
        coverUrl: c.coverUrl && isSafeHttpUrl(c.coverUrl) ? c.coverUrl : '',
        searchText: sText,
        altTitlesText: sText,
        collectionText: '',
        kind: 'manga',
        open: () => onOpenComic?.(c.id),
      };
    });

    const livros: Candidate[] = effectiveBooksEntries.map((b) => {
      const sText = normalizeSearchStylizedText(
        [b.title, b.author, b.illustrator, b.isbn, ...(b.tags || [])].filter(Boolean).join(' '),
      );
      return {
        id: `book:${b.id}`,
        title: b.title,
        baseTitle: stripSub(b.title),
        year: b.year ?? null,
        format: 'BOOK',
        popularity: b.pages || 0,
        score: b.rating || 0,
        coverUrl: b.coverUrl && isSafeHttpUrl(b.coverUrl) ? b.coverUrl : '',
        searchText: sText,
        altTitlesText: sText,
        collectionText: '',
        kind: 'manga',
        open: () => onOpenBook?.(b.id),
      };
    });

    return {
      mangas,
      animes: withHomonymYears(animesRaw),
      series: withHomonymYears(seriesRaw),
      filmes: withHomonymYears(filmesRaw),
      quadrinhos,
      livros,
    };
  }, [
    mangaEntries,
    animeEntries,
    animeGroups,
    seriesGroups,
    movieGroups,
    comicsEntries,
    effectiveBooksEntries,
    manualWatchEntries,
    animeMetadata,
    coverCache,
    tmdbCoverCache,
    aliases,
    onOpenManga,
    onOpenAnimeAniList,
    onOpenAnimeSeries,
    onOpenTmdb,
    onOpenComic,
    onOpenBook,
  ]);

  const activeTop5Pool = top5PoolByTab[top5Tab];
  const activeTop5ById = useMemo(() => {
    const map = new Map<string, (typeof activeTop5Pool)[number]>();
    for (const item of activeTop5Pool) map.set(item.id, item);
    return map;
  }, [activeTop5Pool]);
  const activeTop5Ids = top5Map[top5Tab] || [];
  const activeTop5Selected = activeTop5Ids
    .map((id) => activeTop5ById.get(id))
    .filter((x): x is NonNullable<typeof x> => Boolean(x));
  const top5Suggestions = useMemo(() => {
    const q = top5Query.trim();
    const queryVariants = q ? expandSearchQueryVariants(q) : [];
    const formatPriority = (fmt: string) => {
      if (fmt === 'TV' || fmt === 'MANGA' || fmt === 'COMIC') return 0;
      if (fmt === 'MOVIE' || fmt === 'ONE_SHOT') return 1;
      if (fmt === 'ONA') return 2;
      if (fmt === 'OVA' || fmt === 'SPECIAL') return 3;
      return 2;
    };
    const scored = activeTop5Pool
      .filter((item) => !activeTop5Ids.includes(item.id))
      .map((item) => {
        if (!queryVariants.length) return { item, matchScore: 0 };
        const hayWords = tokenizeSearchWords(item.searchText);
        const hayPhrase = hayWords.join(' ');
        const titleWords = tokenizeSearchWords(normalizeSearchStylizedText(item.title));
        const titlePhrase = titleWords.join(' ');
        const colWords = item.collectionText ? tokenizeSearchWords(item.collectionText) : [];
        const colPhrase = colWords.join(' ');
        let best = -1;
        for (const variant of queryVariants) {
          const res = haystackMatchesTokens(hayWords, hayPhrase, variant.tokens, variant.phrase);
          if (!res.matched) continue;
          let s = variant.isAlias ? 20 : 25;
          if (titlePhrase === variant.phrase) s = 120;
          else if (titlePhrase.startsWith(variant.phrase)) s = 100;
          else if (` ${titlePhrase} `.includes(` ${variant.phrase} `)) s = 90;
          else if (colPhrase && ` ${colPhrase} `.includes(` ${variant.phrase} `)) s = 85;
          else if (res.exactPhrase) s = 60;
          else if (res.allWordStarts) s = 45;
          if (variant.isFranchiseRoot && (s >= 80 || (colPhrase && /lord of the rings|senhor dos aneis/.test(colPhrase)))) {
            s += 30;
          }
          if (s > best) best = s;
        }
        return { item, matchScore: best };
      })
      .filter((x) => !queryVariants.length || x.matchScore >= 0)
      .sort((a, b) => {
        if (queryVariants.length && b.matchScore !== a.matchScore) return b.matchScore - a.matchScore;
        const fp = formatPriority(a.item.format) - formatPriority(b.item.format);
        if (fp !== 0) return fp;
        if (b.item.score !== a.item.score) return b.item.score - a.item.score;
        if (b.item.popularity !== a.item.popularity) return b.item.popularity - a.item.popularity;
        if (a.item.year && b.item.year && a.item.year !== b.item.year) return a.item.year - b.item.year;
        return a.item.title.localeCompare(b.item.title, 'pt-BR');
      })
      .map((x) => x.item);

    // When not actively searching, group anime/manga/series seasons under 1 main entry per franchise root,
    // while keeping all distinct movie entries/sequels available on the 'filmes' tab.
    if (!q && top5Tab !== 'filmes') {
      const deduped: typeof scored = [];
      const seenRoots = new Set<string>();
      for (const item of scored) {
        const isHomonymWithYear = /\((?:19|20)\d{2}\)$/.test(item.title);
        const rootKey = isHomonymWithYear ? item.title.toLowerCase() : item.baseTitle || item.title.toLowerCase();
        if (seenRoots.has(rootKey)) continue;
        seenRoots.add(rootKey);
        deduped.push(item);
        if (deduped.length >= 12) break;
      }
      return deduped;
    }
    return scored.slice(0, queryVariants.length ? 20 : 12);
  }, [activeTop5Pool, activeTop5Ids, top5Query, top5Tab]);
  const hasAnyTop5 = Object.values(top5Map).some((list) => list.length > 0);

  const initials = (username || 'U').trim().slice(0, 2).toUpperCase();
  const safeAvatar = isSafeAvatarSrc(avatarUrl) ? avatarUrl : '';

  const cachedDossierPortraits = useMemo<CachedCharacterPortrait[]>(() => {
    if (readOnly || typeof window === 'undefined') return [];
    const base = readCachedDossierCharacters();
    if (fetchedPortraits.length === 0) return base;
    return [...fetchedPortraits, ...base];
  }, [readOnly, fetchedPortraits]);

  const avatarCandidates = useMemo(() => {
    const mediaItems = [...mangaEntries, ...animeEntries].map((e) => ({
      id: e.media.id,
      type: (e.media_type === 'ANIME' ? 'ANIME' : 'MANGA') as 'ANIME' | 'MANGA',
      title: resolveMediaTitle(e.media, aliases),
      coverUrl: resolveCoverUrl(e.media),
      score: typeof e.score === 'number' && e.score > 0 ? e.score : null,
      status: e.status,
      characters: e.media.characters as {
        edges?: Array<{
          role?: string | null;
          node?: {
            id?: number;
            name?: { full?: string | null } | null;
            image?: { large?: string | null; medium?: string | null } | null;
          } | null;
        } | null> | null;
        nodes?: Array<{
          id?: number;
          name?: { full?: string | null } | null;
          image?: { large?: string | null; medium?: string | null } | null;
        } | null> | null;
      } | null,
    }));

    const groups = [
      ...seriesGroups.map((g) => {
        const cached = tmdbCoverCache[g.id] || coverCache[g.id];
        return {
          id: g.id,
          title: resolveWatchGroupTitle(g, animeMetadata[g.id], null, coverCache[g.id], aliases),
          coverUrl: (cached?.url && isSafeHttpUrl(cached.url) ? cached.url : '') || getGroupLatestThumbnail(g.rows),
          kind: 'series' as const,
        };
      }),
      ...movieGroups.map((g) => {
        const cached = tmdbCoverCache[g.id] || coverCache[g.id];
        return {
          id: g.id,
          title: resolveWatchGroupTitle(g, animeMetadata[g.id], null, coverCache[g.id], aliases),
          coverUrl: (cached?.url && isSafeHttpUrl(cached.url) ? cached.url : '') || getGroupLatestThumbnail(g.rows),
          kind: 'movie' as const,
        };
      }),
    ];

    const comics = comicsEntries.map((c) => ({
      id: c.id,
      title: c.title,
      coverUrl: c.coverUrl,
    }));

    return buildAvatarCandidates({
      mediaItems,
      cachedPortraits: cachedDossierPortraits,
      groups,
      comics,
    });
  }, [
    mangaEntries,
    animeEntries,
    seriesGroups,
    movieGroups,
    comicsEntries,
    tmdbCoverCache,
    coverCache,
    animeMetadata,
    aliases,
    cachedDossierPortraits,
  ]);

  const portraitAvatarCandidates = useMemo(
    () => avatarCandidates.filter((item) => item.category === 'protagonist' || item.category === 'supporting'),
    [avatarCandidates],
  );

  const coverAvatarCandidates = useMemo(
    () => avatarCandidates.filter((item) => item.category === 'cover' && !item.isTextLogoCover),
    [avatarCandidates],
  );

  const filteredAvatarCandidates = useMemo(() => {
    const q = avatarQuery.trim().toLowerCase();
    const pool = avatarTab === 'portraits' ? portraitAvatarCandidates : coverAvatarCandidates;
    return pool
      .filter((item) => (!q ? true : item.searchText.includes(q)))
      .slice(0, 48);
  }, [avatarTab, portraitAvatarCandidates, coverAvatarCandidates, avatarQuery]);

  // Ao abrir o seletor, busca retratos reais de protagonistas (em 1 única query AniList com cache de 7 dias)
  useEffect(() => {
    if (readOnly || !editingAvatar) return;
    const cachedKeys = new Set(
      cachedDossierPortraits.map((p) => `${p.mediaType}:${p.mediaId}`),
    );
    const rankedMissing = [...mangaEntries, ...animeEntries]
      .filter((e) => e.media?.id && (e.media_type === 'ANIME' || e.media_type === 'MANGA'))
      .filter((e) => !cachedKeys.has(`${e.media_type}:${e.media.id}`))
      .sort((a, b) => {
        const sa = (typeof a.score === 'number' ? a.score : 0) + (a.status === 'COMPLETED' ? 2 : 0);
        const sb = (typeof b.score === 'number' ? b.score : 0) + (b.status === 'COMPLETED' ? 2 : 0);
        if (sb !== sa) return sb - sa;
        return (b.media.popularity || 0) - (a.media.popularity || 0);
      })
      .slice(0, 12)
      .map((e) => ({
        id: e.media.id,
        type: (e.media_type === 'ANIME' ? 'ANIME' : 'MANGA') as 'ANIME' | 'MANGA',
      }));

    if (rankedMissing.length === 0) return;
    const sig = rankedMissing.map((x) => `${x.type[0]}${x.id}`).sort().join('-');
    if (avatarPortraitsFetchSigRef.current === sig) return;
    avatarPortraitsFetchSigRef.current = sig;

    let cancelled = false;
    setAvatarFetchingPortraits(true);
    fetchBatchMainCharacters(rankedMissing)
      .then((rows) => {
        if (!cancelled && rows.length > 0) {
          setFetchedPortraits((prev) => {
            const seen = new Set(prev.map((p) => `${p.mediaType}:${p.mediaId}:${p.id}`));
            const merged = [...prev];
            for (const row of rows) {
              const k = `${row.mediaType}:${row.mediaId}:${row.id}`;
              if (!seen.has(k)) {
                seen.add(k);
                merged.push(row);
              }
            }
            return merged;
          });
        }
      })
      .catch(() => {
        // Silencioso: mantém retratos em cache e capas seguras disponíveis
      })
      .finally(() => {
        if (!cancelled) setAvatarFetchingPortraits(false);
      });

    return () => {
      cancelled = true;
    };
  }, [readOnly, editingAvatar, mangaEntries, animeEntries, cachedDossierPortraits]);

  function openAvatarPicker() {
    setAvatarDraftSelection(safeAvatar);
    setAvatarDraftLabel(safeAvatar ? 'Foto atual' : '');
    setAvatarDraftUrl(safeAvatar && !safeAvatar.startsWith('data:') ? safeAvatar : '');
    setAvatarPendingFileName('');
    setAvatarQuery('');
    setAvatarNotice('');
    setAvatarError('');
    setAvatarTab(portraitAvatarCandidates.length > 0 ? 'portraits' : 'covers');
    setEditingAvatar(true);
  }

  function persistAvatarValue(nextValue: string): boolean {
    if (readOnly || typeof window === 'undefined') return true;
    try {
      if (nextValue) window.localStorage.setItem(avatarStorageKey, nextValue);
      else window.localStorage.removeItem(avatarStorageKey);
      return true;
    } catch {
      return false;
    }
  }

  function handleSaveAvatar() {
    const manualUrl = avatarDraftUrl.trim();
    const resolved = avatarDraftSelection.trim() || manualUrl;
    if (manualUrl && !avatarDraftSelection.startsWith('data:') && manualUrl !== avatarDraftSelection) {
      if (!isSafeAvatarSrc(manualUrl)) {
        setAvatarError('Informe uma URL http(s) válida antes de salvar.');
        return;
      }
      if (!persistAvatarValue(manualUrl)) {
        setAvatarError('Não foi possível salvar: espaço de armazenamento local excedido.');
        return;
      }
      setAvatarUrl(manualUrl);
      setAvatarError('');
      setAvatarNotice('Foto salva.');
      setEditingAvatar(false);
      return;
    }

    if (resolved && !isSafeAvatarSrc(resolved)) {
      setAvatarError('Imagem ou URL inválida. Use PNG, JPG, WebP, GIF ou um link https://.');
      return;
    }
    if (!persistAvatarValue(resolved)) {
      setAvatarError('Imagem muito grande para salvar localmente. Tente um arquivo menor.');
      return;
    }
    setAvatarUrl(resolved);
    setAvatarError('');
    setAvatarNotice(resolved ? 'Foto salva.' : 'Foto removida.');
    setEditingAvatar(false);
  }

  function handleRemoveAvatarDraft() {
    setAvatarDraftSelection('');
    setAvatarDraftLabel('');
    setAvatarDraftUrl('');
    setAvatarPendingFileName('');
    setAvatarError('');
    if (avatarFileInputRef.current) avatarFileInputRef.current.value = '';
  }

  const avatarHasUnsavedChange =
    avatarDraftSelection !== safeAvatar ||
    (Boolean(avatarDraftUrl.trim()) &&
      avatarDraftUrl.trim() !== safeAvatar &&
      !avatarDraftSelection.startsWith('data:'));
  const avatarPreviewSrc = isSafeAvatarSrc(avatarDraftSelection)
    ? avatarDraftSelection
    : isSafeAvatarSrc(avatarDraftUrl.trim())
      ? avatarDraftUrl.trim()
      : '';

  const recentSeries = useMemo(() => {
    return seriesGroups
      .map((group) => {
        const latestRow = group.rows
          .slice()
          .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))[0];
        return {
          group,
          latestRow,
          latestDate: String(latestRow?.date || group.latestDate || ''),
        };
      })
      .filter((item) => Boolean(item.group.title || item.latestRow?.series))
      .sort((a, b) => b.latestDate.localeCompare(a.latestDate))
      .slice(0, 6);
  }, [seriesGroups]);

  const recentMovies = useMemo(() => {
    return movieGroups
      .map((group) => {
        const latestRow = group.rows
          .slice()
          .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))[0];
        return {
          group,
          latestRow,
          latestDate: String(latestRow?.date || group.latestDate || ''),
        };
      })
      .filter((item) => Boolean(item.group.title || item.latestRow?.series))
      .sort((a, b) => b.latestDate.localeCompare(a.latestDate))
      .slice(0, 6);
  }, [movieGroups]);

  const recentBooks = useMemo(() => {
    return effectiveBooksEntries
      .slice()
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
      .slice(0, 12);
  }, [effectiveBooksEntries]);

  useEffect(() => {
    if (readOnly || !recentSeries.length || !onUpdateTmdbCoverCache) return;
    const missing: Array<{ groupId: string; tmdbId: number; cachedTmdb?: TmdbCoverCacheItem }> = [];
    for (const { group } of recentSeries) {
      const cachedTmdb = tmdbCoverCache[group.id];
      const seriesMeta = animeMetadata[group.id];
      if (typeof cachedTmdb?.numberOfEpisodes === 'number' && cachedTmdb.numberOfEpisodes > 0) {
        continue;
      }
      if (typeof seriesMeta?.episodes === 'number' && seriesMeta.episodes > 0) continue;
      if (typeof seriesMeta?.seriesEpisodes === 'number' && seriesMeta.seriesEpisodes > 0) {
        continue;
      }
      const tmdbId = Number(seriesMeta?.tmdbId || cachedTmdb?.id || 0) || 0;
      if (!tmdbId) continue;
      missing.push({ groupId: group.id, tmdbId, cachedTmdb });
    }

    if (!missing.length) return;
    const sig = missing.map((m) => `${m.groupId}:${m.tmdbId}`).join('|');
    if (recentSeriesEpisodesSigRef.current === sig) return;
    recentSeriesEpisodesSigRef.current = sig;

    let cancelled = false;
    Promise.all(
      missing.slice(0, 6).map(async (item) => {
        try {
          const res = await fetchTmdbDossierCloud(item.tmdbId, 'tv');
          const total = res.dossier?.numberOfEpisodes;
          if (typeof total === 'number' && total > 0) {
            return {
              groupId: item.groupId,
              patch: {
                ...(item.cachedTmdb || {
                  id: item.tmdbId,
                  mediaType: 'tv' as const,
                  url: res.dossier?.posterUrl || null,
                  title: res.dossier?.title || '',
                }),
                numberOfEpisodes: total,
              } satisfies TmdbCoverCacheItem,
            };
          }
        } catch {
          // ignore network errors silently
        }
        return null;
      }),
    ).then((results) => {
      if (cancelled) return;
      const patch: Record<string, TmdbCoverCacheItem> = {};
      for (const r of results) {
        if (r) patch[r.groupId] = r.patch;
      }
      if (Object.keys(patch).length > 0) {
        onUpdateTmdbCoverCache(patch);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [readOnly, recentSeries, tmdbCoverCache, animeMetadata, onUpdateTmdbCoverCache]);

  const recentFeaturedCovers = useMemo(() => {
    type FeaturedCoverItem = {
      key: string;
      kindLabel: string;
      accentClass: string;
      title: string;
      coverUrl: string;
      mediaKind: 'manga' | 'anime';
      sortTs: number;
      onOpen: () => void;
    };
    const items: FeaturedCoverItem[] = [];
    const recentMangaSorted = mangaEntries
      .slice()
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
      .slice(0, 3);
    for (const e of recentMangaSorted) {
      const mTitle = resolveMediaTitle(e.media, aliases);
      items.push({
        key: `manga:${e.anilist_id}`,
        kindLabel: 'Mangá',
        accentClass: 'text-[#eab56b] border-[#eab56b]/35 bg-[#120e07]/90',
        title: mTitle,
        coverUrl: resolveCoverUrl(e.media) || '',
        mediaKind: 'manga',
        sortTs: (e.updatedAt || 0) * 1000,
        onOpen: () => onOpenManga(e.anilist_id),
      });
    }
    for (const { row, group, workId } of recentAnimes.slice(0, 3)) {
      const matched = recentAnimeMatches.get(workId) ?? null;
      const cached = coverCache[workId];
      const aTitle = resolveWatchGroupTitle(
        group || { id: workId, title: row.series || '' },
        animeMetadata[workId],
        matched?.media,
        cached,
        aliases,
      );
      const art =
        resolveCoverUrl(matched?.media) ||
        (cached?.url && isSafeHttpUrl(cached.url) ? cached.url : '') ||
        (isSafeHttpUrl(row.thumbnail) ? row.thumbnail! : '') ||
        getGroupLatestThumbnail(group?.rows || [row]);
      items.push({
        key: `anime:${workId}`,
        kindLabel: 'Anime',
        accentClass: 'text-[#43c9bf] border-[#43c9bf]/35 bg-[#071413]/90',
        title: aTitle,
        coverUrl: art,
        mediaKind: 'anime',
        sortTs: Date.parse(String(row.date || '')) || 0,
        onOpen: () => onOpenAnimeSeries(workId),
      });
    }
    for (const { group, latestRow, latestDate } of recentSeries.slice(0, 2)) {
      const cachedTmdb = tmdbCoverCache[group.id];
      const sTitle = resolveWatchGroupTitle(
        group,
        animeMetadata[group.id],
        null,
        coverCache[group.id],
        aliases,
      );
      const cachedArt = cachedTmdb?.url || coverCache[group.id]?.url;
      const art =
        (cachedArt && isSafeHttpUrl(cachedArt) ? cachedArt : '') ||
        (latestRow?.thumbnail && isSafeHttpUrl(latestRow.thumbnail) ? latestRow.thumbnail : '') ||
        getGroupLatestThumbnail(group.rows);
      items.push({
        key: `series:${group.id}`,
        kindLabel: 'Série',
        accentClass: 'text-violet-300 border-violet-400/35 bg-[#120d1d]/90',
        title: sTitle,
        coverUrl: art,
        mediaKind: 'anime',
        sortTs: Date.parse(latestDate || '') || 0,
        onOpen: () => openWatchGroupOrTmdb(group, 'tv'),
      });
    }
    for (const { group, latestRow, latestDate } of recentMovies.slice(0, 2)) {
      const mvTitle = resolveWatchGroupTitle(
        group,
        animeMetadata[group.id],
        null,
        coverCache[group.id],
        aliases,
      );
      const cachedArt = tmdbCoverCache[group.id]?.url || coverCache[group.id]?.url;
      const art =
        (cachedArt && isSafeHttpUrl(cachedArt) ? cachedArt : '') ||
        (latestRow?.thumbnail && isSafeHttpUrl(latestRow.thumbnail) ? latestRow.thumbnail : '') ||
        getGroupLatestThumbnail(group.rows);
      items.push({
        key: `movie:${group.id}`,
        kindLabel: 'Filme',
        accentClass: 'text-sky-300 border-sky-400/35 bg-[#07121c]/90',
        title: mvTitle,
        coverUrl: art,
        mediaKind: 'anime',
        sortTs: Date.parse(latestDate || '') || 0,
        onOpen: () => openWatchGroupOrTmdb(group, 'movie'),
      });
    }
    for (const book of recentBooks.slice(0, 3)) {
      items.push({
        key: `book:${book.id}`,
        kindLabel: 'Livro',
        accentClass: 'text-amber-300 border-amber-400/35 bg-[#1a1308]/90',
        title: book.title,
        coverUrl: book.coverUrl && isSafeHttpUrl(book.coverUrl) ? book.coverUrl : '',
        mediaKind: 'manga',
        sortTs: book.updatedAt || 0,
        onOpen: () => onOpenBook?.(book.id),
      });
    }
    return items.sort((a, b) => b.sortTs - a.sortTs).slice(0, 10);
  }, [
    mangaEntries,
    recentAnimes,
    recentAnimeMatches,
    recentSeries,
    recentMovies,
    recentBooks,
    aliases,
    coverCache,
    animeMetadata,
    tmdbCoverCache,
    onOpenManga,
    onOpenAnimeSeries,
    onOpenBook,
  ]);

  function openWatchGroupOrTmdb(group: AnimeSeriesGroup, fallbackType: TmdbMediaType) {
    const saved = animeMetadata[group.id];
    const cachedTmdb = tmdbCoverCache[group.id];
    const tmdbId =
      Number(saved?.tmdbId || (cachedTmdb && 'tmdbId' in cachedTmdb ? (cachedTmdb as { tmdbId?: number }).tmdbId : 0)) || 0;
    if (onOpenTmdb && tmdbId > 0) {
      onOpenTmdb(tmdbId, fallbackType);
      return;
    }
    onOpenAnimeSeries(group.id);
  }

  function activityActionText(a: ActivityItem): string {
    return formatActivityActionText(a);
  }

  const visibleLayoutSections = useMemo(
    () => profileLayout.filter((item) => item.visible),
    [profileLayout],
  );
  const hiddenLayoutSections = useMemo(
    () => profileLayout.filter((item) => !item.visible),
    [profileLayout],
  );

  function saveLayoutAndExit() {
    if (!readOnly) writeStoredProfileLayout(layoutStorageKey, profileLayout);
    setLayoutSnapshot(null);
    setAddSectionAnchorId(undefined);
    setEditingSectionConfigId(null);
    draggingSectionIdRef.current = null;
    setDraggingSectionId(null);
    setDragOverSectionId(null);
    setEditingLayout(false);
  }

  function discardLayoutAndExit() {
    if (layoutSnapshot) {
      setProfileLayout(layoutSnapshot.map((item) => ({ ...item })));
    }
    setLayoutSnapshot(null);
    setAddSectionAnchorId(undefined);
    setEditingSectionConfigId(null);
    draggingSectionIdRef.current = null;
    setDraggingSectionId(null);
    setDragOverSectionId(null);
    setEditingLayout(false);
  }

  function openSectionConfigEditor(section: ProfileSectionConfig) {
    if (section.id === 'top5') {
      setEditingTop5(true);
      return;
    }
    setEditingSectionConfigId(section.id);
    setSectionTitleDraft(section.customTitle || '');
    setSectionLimitDraft(
      section.limit !== undefined
        ? String(section.limit)
        : PROFILE_SECTION_META[section.id].defaultLimit !== undefined
          ? String(PROFILE_SECTION_META[section.id].defaultLimit)
          : '',
    );
  }

  function renderAddSectionDivider(afterId: ProfileSectionId | null, keySuffix: string) {
    if (readOnly || !editingLayout) return null;
    return (
      <div
        key={`add-div-${keySuffix}`}
        className="flex items-center justify-center py-1"
      >
        <button
          type="button"
          data-testid={`add-section-after-${afterId ?? 'start'}`}
          onClick={() => setAddSectionAnchorId(afterId)}
          className="inline-flex items-center gap-1.5 rounded-xl border border-dashed border-white/20 bg-[#0b111b]/90 px-3.5 py-1.5 text-xs font-medium text-[#cbd5e1] transition hover:border-[#eab56b]/70 hover:text-[#f4cb8d]"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          Adicionar seção
          {hiddenLayoutSections.length > 0 ? ` · ${hiddenLayoutSections.length}` : ''}
        </button>
      </div>
    );
  }

  return (
    <div>
      <BannerHeader
        scope="profile"
        tall
        fullBleed
        compactEditButton
        readOnly={readOnly}
        eyebrow={userRole === 'admin' ? 'PERFIL · ADMIN' : 'PERFIL'}
        title={username || 'Minha Biblioteca'}
        titleBadge={
          equippedBadge ? (
            <EquippedTitlePill
              badgeId={equippedBadge.id}
              title={equippedBadge.equipTitle}
              tier={equippedBadge.tier}
              tierLabel={equippedBadge.tierLabel}
              onClick={() => setTitlesModalOpen(true)}
            />
          ) : (
            <button
              type="button"
              data-testid="profile-equipped-title"
              onClick={() => setTitlesModalOpen(true)}
              aria-label={`${progression.rankTitle} — abrir títulos e insígnias`}
              title="Abrir títulos e insígnias"
              className="inline-flex items-center gap-1.5 rounded-full border border-[#eab56b]/40 bg-[#0d1420]/75 px-3 py-1 text-xs font-semibold text-[#f4cb8d] backdrop-blur transition hover:border-[#eab56b] hover:bg-[#191611]"
            >
              <Trophy className="h-3.5 w-3.5 shrink-0 text-[#eab56b]" aria-hidden="true" />
              <span>{progression.rankTitle}</span>
            </button>
          )
        }
        preference={bannerPref}
        options={bannerOptions}
        onSavePreference={onSaveBanner}
        onUploadFile={onUploadBanner}
        avatar={
          <div className="relative">
            <div className="flex h-20 w-20 items-center justify-center overflow-hidden rounded-full border-2 border-[#eab56b]/70 bg-[#0d1420] shadow-xl sm:h-24 sm:w-24">
              {safeAvatar ? (
                <img
                  src={safeAvatar}
                  alt={username || 'Foto de perfil'}
                  className="h-full w-full object-cover object-top"
                />
              ) : (
                <span className="font-display text-2xl font-bold text-[#eab56b] sm:text-3xl">
                  {initials}
                </span>
              )}
            </div>
            {!readOnly && (
              <button
                type="button"
                aria-label="Editar foto de perfil"
                title="Foto de perfil"
                onClick={openAvatarPicker}
                className="absolute bottom-0 right-0 flex h-8 w-8 items-center justify-center rounded-full border border-white/20 bg-[#111824] text-[#eab56b] shadow transition hover:border-[#eab56b] sm:h-7 sm:w-7"
              >
                <Camera className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        }
      />


      <div className="mx-auto w-full max-w-[1440px] space-y-6 px-3.5 py-5 sm:space-y-8 sm:px-6 sm:py-7 lg:px-8">
      {/* Clean Stats Row + Compact Level/XP Card */}
      <section
        data-section="profile-stats"
        className="grid grid-cols-1 gap-3 min-[400px]:grid-cols-2 lg:grid-cols-4"
      >
        <div className="rounded-2xl border border-white/[0.07] bg-[#111824] px-4 py-3.5">
          <p className="text-[11px] font-medium text-[#8d9fb6]">Capítulos lidos</p>
          <p className="mt-1 tabular-nums text-2xl font-bold text-[#eab56b]">
            {totalChaptersRead.toLocaleString('pt-BR')}
          </p>
          {totalVolumesRead > 0 && (
            <p className="mt-0.5 tabular-nums text-[10px] text-[#7c8da5]">
              {totalVolumesRead.toLocaleString('pt-BR')} volumes
            </p>
          )}
        </div>

        <div className="rounded-2xl border border-white/[0.07] bg-[#111824] px-4 py-3.5">
          <p className="text-[11px] font-medium text-[#8d9fb6]">Horas confirmadas</p>
          <p className="mt-1 tabular-nums text-2xl font-bold text-[#43c9bf]">
            {watchStats.hoursConfirmed !== null
              ? `${watchStats.hoursConfirmed.toFixed(0)}h`
              : '—'}
          </p>
        </div>

        <div className="rounded-2xl border border-white/[0.07] bg-[#111824] px-4 py-3.5">
          <p className="text-[11px] font-medium text-[#8d9fb6]">Obras concluídas</p>
          <p className="mt-1 tabular-nums text-2xl font-bold text-emerald-300">
            {progression.metrics.completedTotal.toLocaleString('pt-BR')}
          </p>
        </div>

        <div
          data-section="profile-xp"
          className="flex flex-col justify-between rounded-2xl border border-[#eab56b]/25 bg-gradient-to-br from-[#191611] via-[#111824] to-[#0f1622] px-4 py-3.5"
        >
          <div className="flex items-center justify-between gap-2">
            <p className="flex items-center gap-1.5 text-[11px] font-semibold text-[#eab56b]">
              <Trophy className="h-3.5 w-3.5" aria-hidden="true" />
              Nível {progression.level}
            </p>
            <span className="truncate text-[10px] font-medium text-[#cbd5e1]">
              {progression.rankTitle}
            </span>
          </div>
          <div className="mt-2 space-y-1.5">
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
              <div
                className="h-full rounded-full bg-gradient-to-r from-[#eab56b] to-[#f4cb8d] transition-all duration-500"
                style={{ width: `${progression.progressPct}%` }}
              />
            </div>
            <div className="flex items-center justify-between gap-1 text-[10px] text-[#9eb0c7]">
              <span className="tabular-nums">
                {progression.currentLevelXp.toLocaleString('pt-BR')}/
                {progression.nextLevelXp.toLocaleString('pt-BR')} XP
              </span>
              <span className="tabular-nums text-[#7c8da5]">
                {progression.progressPct}%
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* Modular Profile Sections (ordered & configurable inside Editar perfil) */}
      {(() => {
        const renderSectionBody = (cfg: ProfileSectionConfig) => {
          const title = resolveSectionTitle(cfg);
          const limit = cfg.limit ?? PROFILE_SECTION_META[cfg.id].defaultLimit;

          switch (cfg.id) {
            case 'top5': {
              if (readOnly && !hasAnyTop5) return null;
              return (
                <section
                  data-section="profile-top5"
                  className="rounded-2xl border border-white/[0.07] bg-[#111824] p-5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h2 className="font-display text-base font-semibold text-white">{title}</h2>
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="flex flex-wrap gap-1 rounded-xl border border-white/[0.08] bg-[#0b1019] p-1">
                        {TOP5_TABS.map((t) => {
                          const count = (top5Map[t.key] || []).length;
                          const active = top5Tab === t.key;
                          return (
                            <button
                              key={t.key}
                              type="button"
                              onClick={() => {
                                setTop5Tab(t.key);
                                setTop5Query('');
                              }}
                              className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                                active ? 'bg-[#eab56b] text-[#140e06]' : 'text-[#9eb0c7] hover:text-white'
                              }`}
                            >
                              {t.label}
                              {count > 0 ? ` (${count})` : ''}
                            </button>
                          );
                        })}
                      </div>
                      {!readOnly && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingTop5((v) => !v);
                            setTop5Query('');
                          }}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#0b1019] px-3 py-1.5 text-xs font-semibold text-[#e2e8f0] transition hover:border-[#eab56b]/50"
                        >
                          {editingTop5 ? (
                            <>
                              <X className="h-3.5 w-3.5" aria-hidden="true" />
                              Concluir
                            </>
                          ) : (
                            <>
                              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                              Editar Top 5
                            </>
                          )}
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="mt-6 grid grid-cols-2 gap-3 pt-2 sm:grid-cols-3 lg:grid-cols-5">
                    {Array.from({ length: 5 }).map((_, idx) => {
                      const item = activeTop5Selected[idx];
                      const isFirst = idx === 0;
                      if (!item) {
                        return (
                          <div
                            key={`empty-${top5Tab}-${idx}`}
                            className={`relative flex aspect-[2/3] flex-col items-center justify-center rounded-xl border border-dashed px-3 text-center ${
                              isFirst
                                ? 'border-[#eab56b]/45 bg-[#191611]/55'
                                : 'border-white/15 bg-[#0b1019]/70'
                            }`}
                          >
                            {isFirst && (
                              <span
                                aria-hidden="true"
                                className="absolute -top-3.5 left-1/2 flex h-7 w-7 -translate-x-1/2 items-center justify-center rounded-full border border-[#eab56b]/55 bg-[#191611] text-[#eab56b] shadow-md"
                              >
                                <Crown className="h-3.5 w-3.5" aria-hidden="true" />
                              </span>
                            )}
                            <span className={`tabular-nums text-xs font-semibold ${isFirst ? 'text-[#eab56b]' : 'text-[#6d7f98]'}`}>
                              #{idx + 1}
                            </span>
                            <span className="mt-1 text-[11px] text-[#6d7f98]">
                              {readOnly ? 'Sem destaque' : 'Vaga opcional'}
                            </span>
                          </div>
                        );
                      }
                      return (
                        <div
                          key={item.id}
                          data-top5-slot={idx + 1}
                          className={`group relative flex flex-col rounded-xl border bg-[#0b1019] ${
                            isFirst
                              ? 'border-[#eab56b]/65 ring-1 ring-[#eab56b]/30 shadow-[0_0_24px_rgba(234,181,107,0.14)]'
                              : 'border-white/[0.08]'
                          }`}
                        >
                          {isFirst && (
                            <span
                              aria-label="Destaque número 1"
                              title="#1 Favorito"
                              className="absolute -top-3.5 left-1/2 z-10 flex h-7 w-7 -translate-x-1/2 items-center justify-center rounded-full border border-[#eab56b]/70 bg-[#1a140c] text-[#eab56b] shadow-lg shadow-[#eab56b]/20"
                            >
                              <Crown className="h-3.5 w-3.5" aria-hidden="true" />
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={item.open}
                            className="flex flex-1 flex-col overflow-hidden rounded-xl text-left"
                          >
                            <div className="relative aspect-[2/3] w-full overflow-hidden">
                              <MediaImage
                                src={item.coverUrl}
                                alt={item.title}
                                title={item.title}
                                kind={item.kind}
                                className="transition-transform duration-300 group-hover:scale-[1.03]"
                              />
                              <span
                                className={`tabular-nums absolute left-2 top-2 rounded px-2 py-0.5 text-[11px] font-bold ring-1 ${
                                  isFirst
                                    ? 'bg-[#eab56b] text-[#140e06] ring-[#f4cb8d]/60'
                                    : 'bg-[#090d14]/90 text-[#eab56b] ring-white/15'
                                }`}
                              >
                                #{idx + 1}
                              </span>
                            </div>
                            <p className="line-clamp-2 p-2.5 text-xs font-semibold text-white group-hover:text-[#eab56b]">
                              {item.title}
                            </p>
                          </button>
                          {!readOnly && editingTop5 && (
                            <div className="flex items-center justify-between gap-1 rounded-b-xl border-t border-white/[0.06] bg-[#111824] px-2 py-1.5">
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  disabled={idx === 0}
                                  aria-label="Mover para cima"
                                  onClick={() =>
                                    updateTop5((prev) => {
                                      const next = [...prev[top5Tab]];
                                      if (idx <= 0) return prev;
                                      [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
                                      return { ...prev, [top5Tab]: next };
                                    })
                                  }
                                  className="rounded p-1 text-[#9eb0c7] hover:text-white disabled:opacity-30"
                                >
                                  <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                                </button>
                                <button
                                  type="button"
                                  disabled={idx >= activeTop5Selected.length - 1}
                                  aria-label="Mover para baixo"
                                  onClick={() =>
                                    updateTop5((prev) => {
                                      const next = [...prev[top5Tab]];
                                      if (idx >= next.length - 1) return prev;
                                      [next[idx + 1], next[idx]] = [next[idx], next[idx + 1]];
                                      return { ...prev, [top5Tab]: next };
                                    })
                                  }
                                  className="rounded p-1 text-[#9eb0c7] hover:text-white disabled:opacity-30"
                                >
                                  <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                                </button>
                              </div>
                              <button
                                type="button"
                                aria-label="Remover do Top 5"
                                onClick={() =>
                                  updateTop5((prev) => ({
                                    ...prev,
                                    [top5Tab]: prev[top5Tab].filter((id) => id !== item.id),
                                  }))
                                }
                                className="rounded p-1 text-rose-300 hover:bg-rose-500/15"
                              >
                                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {!readOnly && editingTop5 && (
                    <div className="mt-4 space-y-2.5 border-t border-white/[0.06] pt-4">
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="search"
                          value={top5Query}
                          onChange={(e) => setTop5Query(e.target.value)}
                          placeholder={`Buscar em ${TOP5_TABS.find((t) => t.key === top5Tab)?.label || 'biblioteca'} para adicionar…`}
                          className="w-full min-w-0 flex-1 rounded-lg border border-white/15 bg-[#0b1019] px-3 py-2 text-xs text-white placeholder:text-[#6d7f98] sm:min-w-[220px]"
                        />
                        <span className="tabular-nums text-[11px] text-[#8d9fb6]">
                          {activeTop5Selected.length}/5 selecionados
                        </span>
                      </div>
                      {activeTop5Selected.length >= 5 ? (
                        <p className="text-[11px] text-[#8d9fb6]">
                          Limite de 5 obras atingido. Remova um item para adicionar outro.
                        </p>
                      ) : top5Suggestions.length > 0 ? (
                        <div className="flex flex-wrap gap-2">
                          {top5Suggestions.map((cand) => (
                            <button
                              key={cand.id}
                              type="button"
                              onClick={() =>
                                updateTop5((prev) => {
                                  if (prev[top5Tab].length >= 5 || prev[top5Tab].includes(cand.id)) {
                                    return prev;
                                  }
                                  return { ...prev, [top5Tab]: [...prev[top5Tab], cand.id] };
                                })
                              }
                              className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-white/10 bg-[#0b1019] px-2.5 py-1.5 text-[11px] text-[#d7e0ec] transition hover:border-[#eab56b]/50 hover:text-white"
                            >
                              <Plus className="h-3 w-3 shrink-0 text-[#eab56b]" aria-hidden="true" />
                              <span className="truncate">{cand.title}</span>
                            </button>
                          ))}
                        </div>
                      ) : (
                        <p className="text-[11px] text-[#6d7f98]">
                          Nenhuma obra disponível para adicionar com esse filtro.
                        </p>
                      )}
                    </div>
                  )}
                </section>
              );
            }

            case 'recent-mangas': {
              const items = collapsedFeedActivities.slice(0, limit ?? 8);
              const fallbackMangas = mangaEntries.slice(0, limit ?? 6);
              return (
                <section
                  data-section="profile-recent-mangas"
                  className="rounded-2xl border border-white/[0.07] bg-[#111824] px-4 py-3.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="font-display text-sm font-semibold text-white">{title}</h2>
                    <div className="flex items-center gap-2">
                      {onNavigateSection && (
                        <button
                          type="button"
                          onClick={() => onNavigateSection('mangas')}
                          className="text-[11px] font-medium text-[#eab56b] hover:underline"
                        >
                          Ver todos →
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={readOnly || activityLoading}
                        onClick={readOnly ? undefined : onRefreshActivity}
                        title={
                          readOnly
                            ? 'Modo somente leitura'
                            : 'Atualizar atividades do AniList'
                        }
                        aria-label={
                          readOnly
                            ? 'Feed em modo somente leitura'
                            : 'Atualizar feed de atividades do AniList'
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#172030] px-2.5 py-1 text-[11px] font-medium text-[#d7e0ec] transition hover:border-[#eab56b]/50 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <RefreshCw
                          className={`h-3 w-3 ${!readOnly && activityLoading ? 'animate-spin' : ''}`}
                          aria-hidden="true"
                        />
                        {readOnly ? 'Somente leitura' : 'Atualizar'}
                      </button>
                    </div>
                  </div>

                  {activityError ? (
                    <p className="mt-2.5 text-xs text-[#9eb0c7]">{activityError}</p>
                  ) : items.length ? (
                    <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {items.map((a) => {
                        const richMedia = enrichActivityMedia(a.media);
                        const actTitle = resolveMediaTitle(richMedia, aliases);
                        const matchedEntry =
                          a.media.type === 'ANIME'
                            ? animeEntries.find((e) => e.media.id === a.media.id)
                            : mangaEntries.find((e) => e.media.id === a.media.id);
                        const actYear = new Date(a.createdAt * 1000).getFullYear();
                        const completedYear = matchedEntry?.completedAt?.year;
                        const showCompletedYear =
                          Boolean(completedYear) &&
                          completedYear !== actYear &&
                          /conclu/i.test(activityActionText(a));
                        return (
                          <button
                            key={a.id}
                            type="button"
                            onClick={() =>
                              a.media.type === 'ANIME'
                                ? onOpenAnimeAniList(a.media.id, richMedia)
                                : onOpenManga(a.media.id, richMedia)
                            }
                            className="group flex items-center gap-2.5 rounded-xl border border-white/[0.06] bg-[#0c121c] p-2 text-left transition hover:border-[#eab56b]/45 focus-visible:outline-2 focus-visible:outline-[#eab56b]"
                          >
                            <div className="aspect-[2/3] w-10 shrink-0 overflow-hidden rounded-md border border-white/10 bg-[#090d14]">
                              <MediaImage
                                src={resolveCoverUrl(richMedia)}
                                alt={actTitle}
                                title={actTitle}
                                kind={a.media.type === 'ANIME' ? 'anime' : 'manga'}
                              />
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-xs font-semibold text-[#eef2f7] group-hover:text-[#eab56b]">
                                {actTitle}
                              </p>
                              <p className="truncate text-[11px] text-[#9eb0c7]">
                                {activityActionText(a)}
                              </p>
                              <p className="tabular-nums text-[10px] text-[#7c8da5]">
                                {showCompletedYear
                                  ? `Concl. ${completedYear}`
                                  : new Date(a.createdAt * 1000).toLocaleDateString('pt-BR')}
                              </p>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  ) : fallbackMangas.length > 0 ? (
                    <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {fallbackMangas.map((e) => {
                        const mTitle = resolveMediaTitle(e.media, aliases);
                        return (
                          <button
                            key={e.anilist_id}
                            type="button"
                            onClick={() => onOpenManga(e.anilist_id)}
                            className="group flex items-center gap-2.5 rounded-xl border border-white/[0.06] bg-[#0c121c] p-2 text-left transition hover:border-[#eab56b]/45"
                          >
                            <div className="aspect-[2/3] w-10 shrink-0 overflow-hidden rounded-md border border-white/10 bg-[#090d14]">
                              <MediaImage
                                src={resolveCoverUrl(e.media)}
                                alt={mTitle}
                                title={mTitle}
                                kind="manga"
                              />
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-xs font-semibold text-white group-hover:text-[#eab56b]">
                                {mTitle}
                              </p>
                              <p className="tabular-nums text-[10px] text-[#7c8da5]">
                                {e.progress ? `Cap. ${e.progress}` : 'Na biblioteca'}
                              </p>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="mt-2.5 text-xs text-[#8d9fb6]">
                      {activityLoading
                        ? 'Consultando atividades do AniList…'
                        : 'Nenhuma atividade recente encontrada.'}
                    </p>
                  )}
                </section>
              );
            }

            case 'recent-animes': {
              const rowsToShow = recentAnimes.slice(0, limit ?? 6);
              if (rowsToShow.length === 0 && animeEntries.length === 0) return null;
              return (
                <section
                  data-section="profile-recent-animes"
                  className="rounded-2xl border border-white/[0.07] bg-[#111824] p-5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="font-display text-base font-semibold text-white">{title}</h2>
                    {onNavigateSection && (
                      <button
                        type="button"
                        onClick={() => onNavigateSection('animes')}
                        className="text-xs font-medium text-[#43c9bf] hover:underline"
                      >
                        Ver todos →
                      </button>
                    )}
                  </div>

                  {rowsToShow.length > 0 ? (
                    <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      {rowsToShow.map(({ row, group, workId }) => {
                        const seriesId = workId;
                        const rows = group?.rows || [row];
                        const matchedEntry = recentAnimeMatches.get(seriesId) ?? null;
                        const cachedCover = coverCache[seriesId];
                        const effectiveMeta = resolveEffectiveAnimeMetadata(
                          rows,
                          animeMetadata[seriesId],
                          matchedEntry?.media,
                          cachedCover,
                        );
                        const model = computeAnimeWatchProgress(rows, effectiveMeta);
                        const seriesTitle = resolveWatchGroupTitle(
                          group || { id: seriesId, title: row.series || '' },
                          animeMetadata[seriesId],
                          matchedEntry?.media,
                          cachedCover,
                          aliases,
                        );
                        const cardArt =
                          resolveCoverUrl(matchedEntry?.media) ||
                          (cachedCover?.url && isSafeHttpUrl(cachedCover.url) ? cachedCover.url : '') ||
                          (isSafeHttpUrl(row.thumbnail) ? row.thumbnail! : '') ||
                          getGroupLatestThumbnail(rows);
                        return (
                          <button
                            key={row.id}
                            type="button"
                            onClick={() => onOpenAnimeSeries(seriesId)}
                            className="flex items-center gap-3.5 rounded-xl border border-white/[0.08] bg-[#0c121c] p-3.5 text-left transition hover:border-[#43c9bf]/50"
                          >
                            <div className="aspect-[2/3] w-14 shrink-0 overflow-hidden rounded-lg border border-white/10 bg-[#090d14]">
                              <MediaImage
                                src={cardArt}
                                alt={seriesTitle}
                                title={seriesTitle}
                                kind="anime"
                              />
                            </div>
                            <div className="min-w-0 flex-1 space-y-2">
                              <div>
                                <p className="truncate text-sm font-semibold text-white">
                                  {seriesTitle}
                                </p>
                                <p className="mt-0.5 truncate text-xs text-[#8d9fb6]">
                                  {formatIsoDate(row.date)} ·{' '}
                                  {row.episode != null
                                    ? `Ep. ${row.episode}`
                                    : 'Episódio não informado'}{' '}
                                  · {row.completed ? 'Concluída' : 'Parcial'}
                                </p>
                              </div>
                              <ProgressBar model={model} unit="episódios assistidos" compact />
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                      {animeEntries.slice(0, limit ?? 6).map((e) => (
                        <button
                          key={e.anilist_id}
                          type="button"
                          onClick={() => onOpenAnimeAniList(e.anilist_id)}
                          className="group text-left"
                        >
                          <div className="aspect-[2/3] overflow-hidden rounded-xl border border-white/10">
                            <MediaImage
                              src={resolveCoverUrl(e.media)}
                              alt={resolveMediaTitle(e.media, aliases)}
                              kind="anime"
                            />
                          </div>
                          <p className="mt-1.5 truncate text-xs font-medium text-white group-hover:text-[#43c9bf]">
                            {resolveMediaTitle(e.media, aliases)}
                          </p>
                        </button>
                      ))}
                    </div>
                  )}
                </section>
              );
            }

            case 'recent-series': {
              const items = recentSeries.slice(0, limit ?? 6);
              if (items.length === 0) return null;
              return (
                <section
                  data-section="profile-recent-series"
                  className="rounded-2xl border border-white/[0.07] bg-[#111824] p-5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="font-display text-base font-semibold text-white">{title}</h2>
                    {onNavigateSection && (
                      <button
                        type="button"
                        onClick={() => onNavigateSection('series')}
                        className="text-xs font-medium text-violet-300 hover:underline"
                      >
                        Ver todas →
                      </button>
                    )}
                  </div>
                  <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    {items.map(({ group, latestRow, latestDate }) => {
                      const cachedTmdb = tmdbCoverCache[group.id];
                      const seriesMeta = animeMetadata[group.id];
                      const seriesTitle = resolveWatchGroupTitle(
                        group,
                        seriesMeta,
                        null,
                        coverCache[group.id],
                        aliases,
                      );
                      const cachedArt = cachedTmdb?.url || coverCache[group.id]?.url;
                      const cardArt =
                        (cachedArt && isSafeHttpUrl(cachedArt) ? cachedArt : '') ||
                        (latestRow?.thumbnail && isSafeHttpUrl(latestRow.thumbnail) ? latestRow.thumbnail : '') ||
                        getGroupLatestThumbnail(group.rows);
                      const rowTotalMax = group.rows.reduce((max, r) => {
                        const n = Number(r.series_total_episodes);
                        return Number.isFinite(n) && n > max ? Math.trunc(n) : max;
                      }, 0);
                      const tmdbIdForGroup = Number(seriesMeta?.tmdbId || cachedTmdb?.id || 0) || 0;
                      const manualForGroup =
                        manualWatchEntries[`group:${group.id}`] ||
                        (tmdbIdForGroup > 0
                          ? manualWatchEntries[`tmdb:tv:${tmdbIdForGroup}`]
                          : undefined);
                      const seriesTotal =
                        (typeof manualForGroup?.totalEpisodes === 'number' && manualForGroup.totalEpisodes > 0
                          ? manualForGroup.totalEpisodes
                          : undefined) ??
                        (typeof cachedTmdb?.numberOfEpisodes === 'number' && cachedTmdb.numberOfEpisodes > 0
                          ? cachedTmdb.numberOfEpisodes
                          : undefined) ??
                        (typeof seriesMeta?.episodes === 'number' && seriesMeta.episodes > 0
                          ? seriesMeta.episodes
                          : undefined) ??
                        (typeof seriesMeta?.seriesEpisodes === 'number' && seriesMeta.seriesEpisodes > 0
                          ? seriesMeta.seriesEpisodes
                          : undefined) ??
                        (rowTotalMax > 0 ? rowTotalMax : undefined);
                      const seriesProgressModel = computeAnimeWatchProgress(
                        group.rows,
                        seriesTotal
                          ? { ...(seriesMeta || { userStatus: null }), episodes: seriesTotal }
                          : seriesMeta,
                      );
                      return (
                        <button
                          key={group.id}
                          type="button"
                          onClick={() => openWatchGroupOrTmdb(group, 'tv')}
                          className="flex items-center gap-3.5 rounded-xl border border-white/[0.08] bg-[#0c121c] p-3.5 text-left transition hover:border-violet-400/50"
                        >
                          <div className="aspect-[2/3] w-14 shrink-0 overflow-hidden rounded-lg border border-white/10 bg-[#090d14]">
                            <MediaImage
                              src={cardArt}
                              alt={seriesTitle}
                              title={seriesTitle}
                              kind="anime"
                            />
                          </div>
                          <div className="min-w-0 flex-1 space-y-2">
                            <div>
                              <p className="truncate text-sm font-semibold text-white">{seriesTitle}</p>
                              <p className="mt-0.5 truncate text-xs text-[#8d9fb6]">
                                {latestDate ? formatIsoDate(latestDate) : 'Sem data'} ·{' '}
                                {latestRow?.episode != null
                                  ? seriesTotal
                                    ? `Ep. ${latestRow.episode}/${seriesTotal}`
                                    : `Ep. ${latestRow.episode}`
                                  : seriesTotal
                                    ? `${seriesTotal} ep.`
                                    : 'Episódio não informado'}{' '}
                                · {latestRow?.completed ? 'Concluída' : 'Parcial'}
                              </p>
                            </div>
                            <ProgressBar model={seriesProgressModel} unit="episódios assistidos" compact />
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </section>
              );
            }

            case 'recent-movies': {
              const items = recentMovies.slice(0, limit ?? 6);
              if (items.length === 0) return null;
              return (
                <section
                  data-section="profile-recent-movies"
                  className="rounded-2xl border border-white/[0.07] bg-[#111824] p-5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="font-display text-base font-semibold text-white">{title}</h2>
                    {onNavigateSection && (
                      <button
                        type="button"
                        onClick={() => onNavigateSection('filmes')}
                        className="text-xs font-medium text-sky-300 hover:underline"
                      >
                        Ver todos →
                      </button>
                    )}
                  </div>
                  <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    {items.map(({ group, latestRow, latestDate }) => {
                      const movieTitle = resolveWatchGroupTitle(
                        group,
                        animeMetadata[group.id],
                        null,
                        coverCache[group.id],
                        aliases,
                      );
                      const cachedArt = tmdbCoverCache[group.id]?.url || coverCache[group.id]?.url;
                      const cardArt =
                        (cachedArt && isSafeHttpUrl(cachedArt) ? cachedArt : '') ||
                        (latestRow?.thumbnail && isSafeHttpUrl(latestRow.thumbnail) ? latestRow.thumbnail : '') ||
                        getGroupLatestThumbnail(group.rows);
                      return (
                        <button
                          key={group.id}
                          type="button"
                          onClick={() => openWatchGroupOrTmdb(group, 'movie')}
                          className="flex items-center gap-3.5 rounded-xl border border-white/[0.08] bg-[#0c121c] p-3.5 text-left transition hover:border-sky-400/50"
                        >
                          <div className="aspect-[2/3] w-14 shrink-0 overflow-hidden rounded-lg border border-white/10 bg-[#090d14]">
                            <MediaImage
                              src={cardArt}
                              alt={movieTitle}
                              title={movieTitle}
                              kind="anime"
                            />
                          </div>
                          <div className="min-w-0 flex-1 space-y-1">
                            <p className="truncate text-sm font-semibold text-white">{movieTitle}</p>
                            <p className="truncate text-xs text-[#8d9fb6]">
                              {latestDate ? formatIsoDate(latestDate) : 'Sem data'}
                            </p>
                            <p className="text-[11px] text-sky-300/90">
                              {group.completeCount > 0 || latestRow?.completed ? 'Concluído' : 'Registrado'}
                            </p>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </section>
              );
            }

            case 'recent-books': {
              const items = recentBooks.slice(0, limit ?? 6);
              if (items.length === 0) return null;
              return (
                <section
                  data-section="profile-recent-books"
                  className="rounded-2xl border border-white/[0.07] bg-[#111824] p-5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="font-display text-base font-semibold text-white">{title}</h2>
                    {onNavigateSection && (
                      <button
                        type="button"
                        onClick={() => onNavigateSection('livros')}
                        className="text-xs font-medium text-amber-300 hover:underline"
                      >
                        Ver todos →
                      </button>
                    )}
                  </div>
                  <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    {items.map((book) => {
                      const cardArt = book.coverUrl && isSafeHttpUrl(book.coverUrl) ? book.coverUrl : '';
                      const statusLabel = BOOK_STATUS_LABELS[book.status];
                      return (
                        <button
                          key={book.id}
                          type="button"
                          onClick={() => onOpenBook?.(book.id)}
                          className="flex items-center gap-3.5 rounded-xl border border-white/[0.08] bg-[#0c121c] p-3.5 text-left transition hover:border-amber-400/50"
                        >
                          <div className="aspect-[2/3] w-14 shrink-0 overflow-hidden rounded-lg border border-white/10 bg-[#090d14]">
                            <MediaImage
                              src={cardArt}
                              alt={book.title}
                              title={book.title}
                              kind="manga"
                            />
                          </div>
                          <div className="min-w-0 flex-1 space-y-1">
                            <p className="truncate text-sm font-semibold text-white">{book.title}</p>
                            <p className="truncate text-xs text-[#8d9fb6]">
                              {book.author}
                              {book.year ? ` · ${book.year}` : ''}
                            </p>
                            <p className="text-[11px] text-amber-300/90">
                              {statusLabel}
                              {book.pages ? ` · ${book.pagesRead || 0}/${book.pages} pág.` : ''}
                            </p>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </section>
              );
            }

            case 'genres': {
              const items = topGenres.slice(0, limit ?? 8);
              return (
                <section className="rounded-2xl border border-white/[0.07] bg-[#111824] p-4">
                  <h2 className="font-display text-sm font-semibold text-white">{title}</h2>
                  <div className="mt-3 space-y-2.5">
                    {items.length ? (
                      items.map(([genre, info]) => (
                        <div key={genre} className="space-y-1">
                          <div className="flex items-center justify-between text-xs">
                            <span className="truncate font-medium text-[#e2e8f0]">{translateGenre(genre)}</span>
                            <span className="shrink-0 tabular-nums text-[#9eb0c7]">
                              {info.count} · ★{' '}
                              {info.scores.length ? computeMean(info.scores).toFixed(1) : '—'}
                            </span>
                          </div>
                          <div className="h-1.5 overflow-hidden rounded-full bg-[#1e293b]">
                            <div
                              className="h-full rounded-full bg-[#eab56b]"
                              style={{ width: `${(info.count / maxGenreCount) * 100}%` }}
                            />
                          </div>
                        </div>
                      ))
                    ) : (
                      <p className="text-xs text-[#7c8da5]">
                        Sincronize o AniList para ver seus gêneros.
                      </p>
                    )}
                  </div>
                </section>
              );
            }

            case 'status':
              return (
                <section className="rounded-2xl border border-white/[0.07] bg-[#111824] p-4">
                  <h2 className="font-display text-sm font-semibold text-white">{title}</h2>
                  <div className="mt-3 space-y-2.5">
                    {statusCounts.length ? (
                      statusCounts.map((item) => (
                        <div key={item.label} className="space-y-1">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-medium text-[#e2e8f0]">{item.label}</span>
                            <span className="tabular-nums text-[#9eb0c7]">{item.count}</span>
                          </div>
                          <div className="h-1.5 overflow-hidden rounded-full bg-[#1e293b]">
                            <div
                              className="h-full rounded-full bg-[#43c9bf]"
                              style={{
                                width: `${activeCollection.length ? (item.count / activeCollection.length) * 100 : 0}%`,
                              }}
                            />
                          </div>
                        </div>
                      ))
                    ) : (
                      <p className="text-xs text-[#7c8da5]">Nenhuma obra carregada.</p>
                    )}
                  </div>
                </section>
              );

            case 'formats':
              return (
                <section className="rounded-2xl border border-white/[0.07] bg-[#111824] p-4">
                  <h2 className="font-display text-sm font-semibold text-white">{title}</h2>
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    {formatCounts.length ? (
                      formatCounts.map(([fmt, count]) => (
                        <div
                          key={fmt}
                          className="flex items-center justify-between gap-1 rounded-lg border border-white/[0.06] bg-[#0b1019] px-2.5 py-1.5 text-xs"
                        >
                          <span className="truncate text-[#cbd5e1]">{formatMediaFormatLabel(fmt)}</span>
                          <span className="shrink-0 tabular-nums font-semibold text-[#eab56b]">{count}</span>
                        </div>
                      ))
                    ) : (
                      <p className="col-span-2 text-xs text-[#7c8da5]">Sem formatos registrados.</p>
                    )}
                  </div>
                </section>
              );

            case 'activity-charts':
              return (
                <section className="rounded-2xl border border-white/[0.07] bg-[#111824] p-4">
                  <h2 className="mb-3 font-display text-sm font-semibold text-white">{title}</h2>
                  <ActivityCharts
                    activities={activities}
                    watchEvents={watchEvents}
                    activityLoading={activityLoading}
                    activityError={activityError}
                    compact
                  />
                </section>
              );

            case 'longest-reads': {
              const items = longestActiveReads.slice(0, limit ?? 5);
              return (
                <section className="rounded-2xl border border-white/[0.07] bg-[#111824] p-4">
                  <h2 className="font-display text-sm font-semibold text-white">{title}</h2>
                  <div className="mt-3 space-y-2">
                    {items.length ? (
                      items.map(({ entry, days }) => {
                        const name = resolveMediaTitle(entry.media, aliases);
                        return (
                          <button
                            key={entry.media.id}
                            type="button"
                            onClick={() => onOpenManga(entry.media.id)}
                            className="flex w-full items-center gap-3 rounded-lg border border-white/[0.06] bg-[#0b1019] p-2 text-left transition hover:border-[#eab56b]/40"
                          >
                            <div className="h-11 w-8 shrink-0 overflow-hidden rounded bg-[#0c121c]">
                              <MediaImage src={resolveCoverUrl(entry.media)} alt={name} />
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-xs font-semibold text-white">{name}</p>
                              <p className="tabular-nums text-[11px] text-[#9eb0c7]">
                                {days.toLocaleString('pt-BR')} dias · desde{' '}
                                {formatFuzzyDate(entry.startedAt)}
                              </p>
                            </div>
                          </button>
                        );
                      })
                    ) : (
                      <p className="text-xs text-[#7c8da5]">Datas de início não disponíveis.</p>
                    )}
                  </div>
                </section>
              );
            }

            case 'score-histogram':
              return (
                <section className="rounded-2xl border border-white/[0.07] bg-[#111824] p-5">
                  <ScoreHistogram
                    scores={personalScoresList}
                    totalCount={activeCollection.length}
                    title={title}
                    accent={scopeMode === 'anime' ? 'cyan' : 'gold'}
                  />
                </section>
              );
          }
        };

        const rendered = visibleLayoutSections
          .map((cfg) => ({ cfg, node: renderSectionBody(cfg) }))
          .filter((entry) => entry.node !== null);

        const fullZone = rendered.filter((e) => PROFILE_SECTION_META[e.cfg.id].column === 'full');
        const leftZone = rendered.filter((e) => PROFILE_SECTION_META[e.cfg.id].column === 'left');
        const centerZone = rendered.filter((e) => PROFILE_SECTION_META[e.cfg.id].column === 'center');
        const rightZone = rendered.filter((e) => PROFILE_SECTION_META[e.cfg.id].column === 'right');

        const renderSectionCard = (
          { cfg, node }: { cfg: ProfileSectionConfig; node: React.ReactNode },
          zoneItems: Array<{ cfg: ProfileSectionConfig; node: React.ReactNode }>,
          idxInZone: number,
        ) => {
          const isDragging = draggingSectionId === cfg.id;
          const isDragOver = dragOverSectionId === cfg.id && draggingSectionId !== cfg.id;
          const moveInZone = (dir: 'up' | 'down') => {
            const targetIdx = dir === 'up' ? idxInZone - 1 : idxInZone + 1;
            const neighbor = zoneItems[targetIdx];
            if (neighbor) {
              setProfileLayout((prev) => reorderProfileSection(prev, cfg.id, neighbor.cfg.id));
            } else {
              setProfileLayout((prev) => moveProfileSection(prev, cfg.id, dir));
            }
          };

          return (
            <div key={cfg.id} className="space-y-4">
              <div
                data-section-frame={cfg.id}
                draggable={!readOnly && editingLayout}
                onDragStart={(e) => {
                  if (!editingLayout) return;
                  const target = e.target as HTMLElement | null;
                  if (target && target.closest('input, textarea, select')) {
                    e.preventDefault();
                    return;
                  }
                  draggingSectionIdRef.current = cfg.id;
                  setDraggingSectionId(cfg.id);
                  e.dataTransfer.effectAllowed = 'move';
                  e.dataTransfer.setData('text/plain', cfg.id);
                }}
                onDragOver={(e) => {
                  const activeSrc = draggingSectionIdRef.current || draggingSectionId;
                  if (!editingLayout || !activeSrc) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                  if (dragOverSectionId !== cfg.id) setDragOverSectionId(cfg.id);
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                    if (dragOverSectionId === cfg.id) setDragOverSectionId(null);
                  }
                }}
                onDrop={(e) => {
                  if (!editingLayout) return;
                  e.preventDefault();
                  const src =
                    (e.dataTransfer.getData('text/plain') as ProfileSectionId) ||
                    draggingSectionIdRef.current ||
                    draggingSectionId;
                  if (src && src !== cfg.id) {
                    setProfileLayout((prev) => reorderProfileSection(prev, src, cfg.id));
                  }
                  draggingSectionIdRef.current = null;
                  setDraggingSectionId(null);
                  setDragOverSectionId(null);
                }}
                onDragEnd={() => {
                  draggingSectionIdRef.current = null;
                  setDraggingSectionId(null);
                  setDragOverSectionId(null);
                }}
                className={`relative rounded-2xl transition ${
                  !readOnly && editingLayout
                    ? isDragOver
                      ? 'ring-2 ring-[#eab56b] shadow-[0_0_0_4px_rgba(234,181,107,0.16)]'
                      : isDragging
                        ? 'opacity-50 ring-1 ring-[#eab56b]/60'
                        : 'ring-1 ring-[#eab56b]/30'
                    : ''
                }`}
              >
                {node}

                {!readOnly && editingLayout && (
                  <div
                    data-testid={`section-controls-${cfg.id}`}
                    className="absolute right-2 top-2 z-20 flex flex-row gap-1 rounded-xl border border-white/15 bg-[#0b1019]/95 p-1 shadow-xl backdrop-blur sm:-right-3 sm:top-3 sm:flex-col"
                  >
                    <div
                      role="button"
                      tabIndex={0}
                      draggable
                      aria-label={`Arrastar ${resolveSectionTitle(cfg)}`}
                      title="Arrastar para reordenar (ou use as setas)"
                      onDragStart={(e) => {
                        e.stopPropagation();
                        draggingSectionIdRef.current = cfg.id;
                        setDraggingSectionId(cfg.id);
                        e.dataTransfer.effectAllowed = 'move';
                        e.dataTransfer.setData('text/plain', cfg.id);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'ArrowUp') {
                          e.preventDefault();
                          moveInZone('up');
                        } else if (e.key === 'ArrowDown') {
                          e.preventDefault();
                          moveInZone('down');
                        }
                      }}
                      className="cursor-grab rounded-lg p-1.5 text-[#9eb0c7] hover:bg-white/10 hover:text-white active:cursor-grabbing focus-visible:outline-2 focus-visible:outline-[#eab56b]"
                    >
                      <GripVertical className="h-3.5 w-3.5" aria-hidden="true" />
                    </div>
                    <button
                      type="button"
                      disabled={idxInZone === 0}
                      aria-label={`Subir ${resolveSectionTitle(cfg)}`}
                      title="Subir seção"
                      onClick={() => moveInZone('up')}
                      className="rounded-lg p-1.5 text-[#9eb0c7] hover:bg-white/10 hover:text-white disabled:opacity-30"
                    >
                      <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      disabled={idxInZone === zoneItems.length - 1}
                      aria-label={`Descer ${resolveSectionTitle(cfg)}`}
                      title="Descer seção"
                      onClick={() => moveInZone('down')}
                      className="rounded-lg p-1.5 text-[#9eb0c7] hover:bg-white/10 hover:text-white disabled:opacity-30"
                    >
                      <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Editar ${resolveSectionTitle(cfg)}`}
                      title="Editar conteúdo da seção"
                      onClick={() => openSectionConfigEditor(cfg)}
                      className="rounded-lg p-1.5 text-[#f4cb8d] hover:bg-[#eab56b]/15"
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Remover ${resolveSectionTitle(cfg)}`}
                      title="Remover seção"
                      onClick={() =>
                        setProfileLayout((prev) => hideProfileSection(prev, cfg.id))
                      }
                      className="rounded-lg p-1.5 text-rose-300 hover:bg-rose-500/15"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                )}
              </div>

              {renderAddSectionDivider(cfg.id, cfg.id)}
            </div>
          );
        };

        return (
          <div className="space-y-6">
            {/* Scope Toggle + Quick Library Shortcuts */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex max-w-full flex-wrap rounded-xl border border-white/[0.08] bg-[#111824] p-1">
                {(
                  [
                    ['manga', `Mangás (${mangaEntries.length})`],
                    ['anime', `Animes AniList (${animeEntries.length})`],
                    ['consolidado', `Consolidado (${mangaEntries.length + animeEntries.length})`],
                  ] as const
                ).map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setScopeMode(mode)}
                    className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                      scopeMode === mode
                        ? 'bg-[#eab56b] text-[#140e06]'
                        : 'text-[#9eb0c7] hover:text-white'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-3">
                {onNavigateSection && (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onNavigateSection('mangas')}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#111824] px-3 py-1.5 text-xs font-medium text-[#eab56b] transition hover:border-[#eab56b]/40"
                    >
                      <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                      Estante de Mangás
                      <ArrowRight className="h-3 w-3" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onNavigateSection('animes')}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#111824] px-3 py-1.5 text-xs font-medium text-[#43c9bf] transition hover:border-[#43c9bf]/40"
                    >
                      <Film className="h-3.5 w-3.5" aria-hidden="true" />
                      Catálogo de Animes
                      <ArrowRight className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </div>
                )}
                {animeLastSync && (
                  <p className="tabular-nums text-xs text-[#7c8da5]">
                    Última sincronização registrada: {new Date(animeLastSync).toLocaleString('pt-BR')}
                  </p>
                )}
              </div>
            </div>

            {renderAddSectionDivider(null, 'start')}

            {/* Full-width top zone (Favoritos · Top 5) */}
            {fullZone.length > 0 && (
              <div data-column="full" className="space-y-4">
                {fullZone.map((item, idx) => renderSectionCard(item, fullZone, idx))}
              </div>
            )}

            {/* Featured Recent Covers strip above Activity (all 5 media including Books) */}
            {recentFeaturedCovers.length > 0 && (
              <section
                data-section="profile-recent-covers"
                className="rounded-2xl border border-white/[0.07] bg-[#111824] p-4 sm:p-5"
              >
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-display text-sm font-semibold text-white">
                    Capas recentes em destaque
                  </h2>
                  <span className="font-mono text-[10px] uppercase tracking-[0.1em] text-[#7c8da5]">
                    Mangás · Animes · Séries · Filmes · Livros
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-5 lg:grid-cols-10">
                  {recentFeaturedCovers.map((card) => (
                    <button
                      key={card.key}
                      type="button"
                      onClick={card.onOpen}
                      className="group text-left transition hover:-translate-y-0.5"
                    >
                      <div className="relative aspect-[2/3] w-full overflow-hidden rounded-lg border border-white/10 bg-[#090d14]">
                        <MediaImage
                          src={card.coverUrl}
                          alt={card.title}
                          title={card.title}
                          kind={card.mediaKind}
                        />
                        <span
                          className={`absolute left-1 top-1 rounded border px-1 py-0.5 font-mono text-[8px] font-semibold uppercase tracking-[0.04em] ${card.accentClass}`}
                        >
                          {card.kindLabel}
                        </span>
                      </div>
                      <p className="mt-1 truncate text-[11px] font-medium text-[#d7e0ec] group-hover:text-white">
                        {card.title}
                      </p>
                    </button>
                  ))}
                </div>
              </section>
            )}

            {/* Restored 3-column grid: Left (stats), Center (recent feeds), Right (compact heatmap + insights) */}
            {(leftZone.length > 0 || centerZone.length > 0 || rightZone.length > 0) && (
              <div
                data-section="profile-3col-grid"
                className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[260px_minmax(0,1fr)_310px] xl:grid-cols-[280px_minmax(0,1fr)_350px]"
              >
                <div data-column="left" className="min-w-0 space-y-5">
                  {leftZone.map((item, idx) => renderSectionCard(item, leftZone, idx))}
                </div>
                <div data-column="center" className="min-w-0 space-y-5">
                  {centerZone.map((item, idx) => renderSectionCard(item, centerZone, idx))}
                </div>
                <div data-column="right" className="min-w-0 space-y-5">
                  {rightZone.map((item, idx) => renderSectionCard(item, rightZone, idx))}
                </div>
              </div>
            )}

            {!readOnly && editingLayout && rendered.length === 0 && (
              <div className="rounded-2xl border border-dashed border-white/20 bg-[#0b111b] px-6 py-10 text-center">
                <p className="text-sm text-[#cbd5e1]">Todas as seções foram removidas.</p>
                <button
                  type="button"
                  onClick={() => setAddSectionAnchorId(null)}
                  className="mt-3 inline-flex items-center gap-1.5 rounded-xl bg-[#eab56b] px-4 py-2 text-xs font-bold text-[#140e06]"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  Adicionar seção
                </button>
              </div>
            )}
          </div>
        );
      })()}
      </div>

      {/* Floating Bottom Bar (only in Editar perfil modular layout mode) */}
      {!readOnly && editingLayout && (
        <div
          data-testid="profile-layout-toolbar"
          className="fixed bottom-4 left-1/2 z-40 flex max-w-[calc(100vw-1.5rem)] -translate-x-1/2 flex-wrap items-center justify-center gap-2 rounded-2xl border border-white/15 bg-[#0f1623]/95 px-3 py-2.5 shadow-2xl backdrop-blur sm:bottom-5 sm:flex-nowrap"
        >
          <button
            type="button"
            data-testid="profile-menu-editor-trigger"
            onClick={() => {
              setSidebarDraft(readStoredSidebarLayout(currentUserId));
              setEditingMenuLabelId(null);
              setSidebarMenuModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.04] px-3.5 py-2 text-xs font-semibold text-[#cbd5e1] transition hover:border-[#eab56b]/50 hover:text-white"
          >
            <LayoutList className="h-3.5 w-3.5 text-[#43c9bf]" aria-hidden="true" />
            Menu lateral
          </button>
          <button
            type="button"
            onClick={() => setTitlesModalOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.04] px-3.5 py-2 text-xs font-semibold text-[#e8e2f7] transition hover:border-[#eab56b]/50 hover:text-[#f4cb8d]"
          >
            <Award className="h-3.5 w-3.5" aria-hidden="true" />
            Insígnias
          </button>
          <button
            type="button"
            onClick={discardLayoutAndExit}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 px-3.5 py-2 text-xs font-semibold text-[#cbd5e1] transition hover:bg-white/[0.06] hover:text-white"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
            Descartar
          </button>
          <button
            type="button"
            data-testid="profile-layout-save-button"
            onClick={saveLayoutAndExit}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#eab56b] px-4 py-2 text-xs font-bold text-[#140e06] shadow-lg shadow-[#eab56b]/20 transition hover:brightness-105"
          >
            <Check className="h-3.5 w-3.5" aria-hidden="true" />
            Concluído
          </button>
        </div>
      )}

      {/* Modular Sidebar Menu Editor Modal (only visible inside Editar perfil, scoped per user) */}
      {!readOnly && editingLayout && sidebarMenuModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Personalizar menu lateral"
          data-modal="edit-sidebar-menu"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          onClick={() => setSidebarMenuModalOpen(false)}
        >
          <div
            className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-white/15 bg-[#0f1623] p-4 shadow-2xl sm:p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] pb-3">
              <div>
                <h3 className="font-display text-base font-bold text-white">Menu lateral</h3>
                <p className="text-[11px] text-[#8d9fb6]">
                  Reordene, renomeie ou oculte abas apenas para sua conta.
                </p>
              </div>
              <button
                type="button"
                aria-label="Fechar editor de menu"
                onClick={() => setSidebarMenuModalOpen(false)}
                className="rounded-lg p-1 text-[#8d9fb6] hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="mt-4 max-h-80 space-y-1.5 overflow-y-auto pr-1">
              {sidebarDraft.filter((item) => item.visible).map((item, idx, visibleList) => {
                const isEditing = editingMenuLabelId === item.id;
                return (
                  <div
                    key={item.id}
                    draggable
                    onDragStart={(e) => {
                      setDraggingMenuId(item.id);
                      e.dataTransfer.effectAllowed = 'move';
                      e.dataTransfer.setData('text/plain', item.id);
                    }}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      e.preventDefault();
                      const src = (e.dataTransfer.getData('text/plain') || draggingMenuId) as MainSection | null;
                      if (src && src !== item.id) {
                        setSidebarDraft((prev) => reorderSidebarItem(prev, src, item.id));
                      }
                      setDraggingMenuId(null);
                    }}
                    onDragEnd={() => setDraggingMenuId(null)}
                    className={`flex items-center gap-2 rounded-xl border border-white/10 bg-[#0b1019] px-3 py-2 ${
                      draggingMenuId === item.id ? 'opacity-50' : ''
                    }`}
                  >
                    <GripVertical className="h-3.5 w-3.5 shrink-0 cursor-grab text-[#6d8099]" aria-hidden="true" />
                    {isEditing ? (
                      <input
                        type="text"
                        value={menuLabelDraft}
                        autoFocus
                        onChange={(e) => setMenuLabelDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            setSidebarDraft((prev) => updateSidebarItemLabel(prev, item.id, menuLabelDraft));
                            setEditingMenuLabelId(null);
                          } else if (e.key === 'Escape') {
                            setEditingMenuLabelId(null);
                          }
                        }}
                        className="min-w-0 flex-1 rounded-md border border-[#eab56b]/50 bg-[#090d14] px-2 py-1 text-xs text-white focus:outline-none"
                      />
                    ) : (
                      <span className="min-w-0 flex-1 truncate text-xs font-medium text-white">
                        {resolveSidebarItemLabel(item)}
                      </span>
                    )}
                    <button
                      type="button"
                      disabled={idx === 0}
                      aria-label={`Subir aba ${resolveSidebarItemLabel(item)}`}
                      onClick={() => setSidebarDraft((prev) => moveSidebarItem(prev, item.id, 'up'))}
                      className="rounded p-1 text-[#9eb0c7] hover:bg-white/10 hover:text-white disabled:opacity-25"
                    >
                      <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === visibleList.length - 1}
                      aria-label={`Descer aba ${resolveSidebarItemLabel(item)}`}
                      onClick={() => setSidebarDraft((prev) => moveSidebarItem(prev, item.id, 'down'))}
                      className="rounded p-1 text-[#9eb0c7] hover:bg-white/10 hover:text-white disabled:opacity-25"
                    >
                      <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Renomear aba ${resolveSidebarItemLabel(item)}`}
                      onClick={() => {
                        if (isEditing) {
                          setSidebarDraft((prev) => updateSidebarItemLabel(prev, item.id, menuLabelDraft));
                          setEditingMenuLabelId(null);
                        } else {
                          setMenuLabelDraft(item.customLabel || DEFAULT_SIDEBAR_ITEM_LABELS[item.id]);
                          setEditingMenuLabelId(item.id);
                        }
                      }}
                      className="rounded p-1 text-[#f4cb8d] hover:bg-[#eab56b]/15"
                    >
                      {isEditing ? <Check className="h-3.5 w-3.5" /> : <Pencil className="h-3.5 w-3.5" />}
                    </button>
                    {item.id !== 'perfil' && (
                      <button
                        type="button"
                        aria-label={`Ocultar aba ${resolveSidebarItemLabel(item)}`}
                        onClick={() => setSidebarDraft((prev) => hideSidebarItem(prev, item.id))}
                        className="rounded p-1 text-rose-300 hover:bg-rose-500/15"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                );
              })}

              {sidebarDraft.some((item) => !item.visible) && (
                <div className="mt-3 border-t border-white/[0.08] pt-3">
                  <p className="mb-2 text-[11px] font-semibold text-[#8d9fb6]">Abas ocultas</p>
                  <div className="flex flex-wrap gap-1.5">
                    {sidebarDraft.filter((item) => !item.visible).map((item) => (
                      <button
                        key={`hidden-${item.id}`}
                        type="button"
                        onClick={() => setSidebarDraft((prev) => showSidebarItem(prev, item.id))}
                        className="inline-flex items-center gap-1 rounded-lg border border-dashed border-white/20 bg-[#0b1019] px-2.5 py-1 text-xs text-[#cbd5e1] transition hover:border-[#eab56b]/60 hover:text-[#f4cb8d]"
                      >
                        <Plus className="h-3 w-3" aria-hidden="true" />
                        {resolveSidebarItemLabel(item)}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="mt-4 flex justify-end gap-2 border-t border-white/[0.08] pt-3">
              <button
                type="button"
                onClick={() => setSidebarMenuModalOpen(false)}
                className="rounded-xl border border-white/15 px-3.5 py-2 text-xs font-semibold text-[#cbd5e1] hover:bg-white/[0.06]"
              >
                Cancelar
              </button>
              <button
                type="button"
                data-testid="sidebar-menu-save-button"
                onClick={() => {
                  writeStoredSidebarLayout(currentUserId, sidebarDraft);
                  setSidebarMenuModalOpen(false);
                }}
                className="rounded-xl bg-[#eab56b] px-4 py-2 text-xs font-bold text-[#140e06]"
              >
                Salvar menu
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add Section Picker Modal */}
      {!readOnly && editingLayout && addSectionAnchorId !== undefined && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Adicionar seção ao Perfil"
          data-modal="add-profile-section"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onClick={() => setAddSectionAnchorId(undefined)}
        >
          <div
            className="w-full max-w-lg rounded-2xl border border-white/15 bg-[#0f1623] p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] pb-3">
              <h3 className="font-display text-base font-bold text-white">Adicionar seção</h3>
              <button
                type="button"
                aria-label="Fechar seletor de seções"
                onClick={() => setAddSectionAnchorId(undefined)}
                className="rounded-lg p-1 text-[#8d9fb6] hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <div className="mt-4 max-h-80 space-y-2 overflow-y-auto pr-1">
              {profileLayout.map((sec) => {
                const meta = PROFILE_SECTION_META[sec.id];
                return (
                  <button
                    key={`picker-${sec.id}`}
                    type="button"
                    onClick={() => {
                      setProfileLayout((prev) =>
                        addProfileSection(prev, sec.id, addSectionAnchorId ?? null),
                      );
                      setAddSectionAnchorId(undefined);
                    }}
                    className="flex w-full items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#0b1019] px-3.5 py-2.5 text-left transition hover:border-[#eab56b]/60"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-white">
                        {resolveSectionTitle(sec)}
                      </p>
                      <p className="truncate text-[11px] text-[#8d9fb6]">{meta.description}</p>
                    </div>
                    <span className="shrink-0 rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[10px] font-semibold text-[#eab56b]">
                      {sec.visible ? 'Mover aqui' : 'Adicionar'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Section Content Editor Modal */}
      {!readOnly && editingLayout && editingSectionConfigId && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Configurar seção"
          data-modal="edit-profile-section"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onClick={() => setEditingSectionConfigId(null)}
        >
          <div
            className="w-full max-w-md space-y-4 rounded-2xl border border-white/15 bg-[#0f1623] p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display text-base font-bold text-white">
                Editar seção · {PROFILE_SECTION_META[editingSectionConfigId].defaultTitle}
              </h3>
              <button
                type="button"
                aria-label="Fechar editor da seção"
                onClick={() => setEditingSectionConfigId(null)}
                className="rounded-lg p-1 text-[#8d9fb6] hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <label className="block text-xs font-semibold text-[#cbd5e1]">
              Título personalizado
              <input
                type="text"
                value={sectionTitleDraft}
                onChange={(e) => setSectionTitleDraft(e.target.value)}
                placeholder={PROFILE_SECTION_META[editingSectionConfigId].defaultTitle}
                className="mt-1.5 w-full rounded-xl border border-white/15 bg-[#090d14] px-3 py-2 text-sm text-white placeholder:text-[#6d7f98] focus:border-[#eab56b]/60 focus:outline-none"
              />
            </label>
            {PROFILE_SECTION_META[editingSectionConfigId].defaultLimit !== undefined && (
              <label className="block text-xs font-semibold text-[#cbd5e1]">
                Quantidade de itens ({PROFILE_SECTION_META[editingSectionConfigId].minLimit}–{PROFILE_SECTION_META[editingSectionConfigId].maxLimit})
                <input
                  type="number"
                  min={PROFILE_SECTION_META[editingSectionConfigId].minLimit}
                  max={PROFILE_SECTION_META[editingSectionConfigId].maxLimit}
                  value={sectionLimitDraft}
                  onChange={(e) => setSectionLimitDraft(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-white/15 bg-[#090d14] px-3 py-2 text-sm text-white focus:border-[#eab56b]/60 focus:outline-none"
                />
              </label>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingSectionConfigId(null)}
                className="rounded-xl border border-white/15 px-3.5 py-2 text-xs font-semibold text-[#cbd5e1] hover:bg-white/[0.06]"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => {
                  const limitNum = sectionLimitDraft ? Number(sectionLimitDraft) : undefined;
                  setProfileLayout((prev) =>
                    updateProfileSectionConfig(prev, editingSectionConfigId, {
                      customTitle: sectionTitleDraft,
                      ...(limitNum !== undefined ? { limit: limitNum } : {}),
                    }),
                  );
                  setEditingSectionConfigId(null);
                }}
                className="rounded-xl bg-[#eab56b] px-4 py-2 text-xs font-bold text-[#140e06]"
              >
                Aplicar
              </button>
            </div>
          </div>
        </div>
      )}

      {titlesModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="titles-modal-title"
          data-modal="titles-and-badges"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onClick={() => setTitlesModalOpen(false)}
        >
          <div
            className="flex max-h-[86vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-white/15 bg-[#0f1622] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] px-5 py-4">
              <div className="flex items-center gap-2.5">
                <Trophy className="h-5 w-5 text-[#eab56b]" aria-hidden="true" />
                <h3 id="titles-modal-title" className="font-display text-base font-bold text-white">
                  Títulos e Insígnias
                </h3>
                <span className="tabular-nums rounded-lg border border-white/10 bg-[#0b1019] px-2.5 py-1 text-[11px] font-semibold text-[#eab56b]">
                  {progression.unlockedBadgesCount}/{progression.badges.length} desbloqueadas
                </span>
              </div>
              <div className="flex items-center gap-2">
                {!readOnly && equippedBadge && (
                  <button
                    type="button"
                    onClick={() => setEquippedTitleBadgeId('')}
                    className="rounded-lg border border-white/15 bg-white/[0.05] px-2.5 py-1 text-[11px] font-semibold text-[#dce5f1] hover:bg-white/10"
                  >
                    Remover título
                  </button>
                )}
                <button
                  type="button"
                  aria-label="Fechar títulos e insígnias"
                  onClick={() => setTitlesModalOpen(false)}
                  className="rounded-lg p-1 text-[#8d9fb6] hover:bg-white/[0.06] hover:text-white"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>

            <div className="space-y-5 overflow-y-auto p-5">
              {(
                [
                  ['Comportamento', behaviorBadges],
                  ['Marcos por mídia', mediaBadges],
                ] as const
              ).map(([groupLabel, items]) => (
                <div key={`modal-group-${groupLabel}`} className="space-y-2.5">
                  <h4 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#7f92ab]">
                    {groupLabel}
                  </h4>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {items.map((badge) => {
                      const st = BADGE_TIER_META[badge.tier];
                      const isEquipped = equippedBadge?.id === badge.id;
                      const unlocked = badge.tier !== 'none';
                      return (
                        <div
                          key={`modal-${badge.id}`}
                          className={`flex flex-col justify-between gap-3 rounded-xl border p-3.5 transition ${st.card} ${
                            isEquipped ? 'ring-1 ring-[#eab56b]/70' : ''
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setTitlesModalOpen(false);
                              setSelectedBadge(badge);
                            }}
                            className="flex w-full flex-col text-left"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <BadgeEmblem badgeId={badge.id} tier={badge.tier} size="md" />
                              <span
                                className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-semibold ${st.pill}`}
                              >
                                {badge.tierLabel}
                              </span>
                            </div>
                            <p className="mt-2.5 text-xs font-bold text-white">{badge.title}</p>
                            <p className={`truncate text-[11px] font-medium ${st.titleText}`}>
                              {badge.equipTitle}
                            </p>
                            <div className="mt-2.5 space-y-1">
                              <div className="flex items-center justify-between gap-2 text-[10px]">
                                <span className="text-[#8d9fb6]">
                                  {badge.nextTierLabel ? `Próx: ${badge.nextTierLabel}` : 'Tier máximo'}
                                </span>
                                <span className="tabular-nums font-semibold text-[#e2e8f0]">
                                  {badge.progressLabel}
                                </span>
                              </div>
                              <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
                                <div
                                  className={`h-full rounded-full transition-all duration-500 ${st.bar}`}
                                  style={{ width: `${badge.progressPct}%` }}
                                />
                              </div>
                            </div>
                            <div
                              data-testid="badge-tier-ladder"
                              className="mt-2.5 grid grid-cols-4 gap-1"
                            >
                              {badge.tiers.map((step) => {
                                const isNext = badge.nextTier === step.tier;
                                return (
                                  <span
                                    key={`${badge.id}-${step.tier}`}
                                    className={`truncate rounded border px-1 py-0.5 text-center text-[9px] font-semibold tabular-nums ${
                                      step.unlocked
                                        ? BADGE_TIER_META[step.tier].pill
                                        : isNext
                                          ? 'border-[#eab56b]/45 bg-[#eab56b]/10 text-[#f4cb8d]'
                                          : 'border-white/[0.07] bg-white/[0.02] text-[#64748b]'
                                    }`}
                                    title={`${step.label}: ${step.threshold}`}
                                  >
                                    {step.unlocked ? '✓ ' : ''}
                                    {step.threshold}
                                  </span>
                                );
                              })}
                            </div>
                          </button>
                          {!readOnly && unlocked && (
                            <button
                              type="button"
                              onClick={() => setEquippedTitleBadgeId(isEquipped ? '' : badge.id)}
                              className={`w-full rounded-lg px-2.5 py-1.5 text-[10px] font-bold transition ${
                                isEquipped
                                  ? 'border border-white/15 bg-white/[0.08] text-white hover:bg-white/15'
                                  : 'bg-[#eab56b] text-[#140e06] hover:brightness-105'
                              }`}
                            >
                              {isEquipped ? 'Equipado' : 'Equipar título'}
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {selectedBadge && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="badge-detail-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onClick={() => setSelectedBadge(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-white/15 bg-[#0f1622] p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3.5">
                <BadgeEmblem badgeId={selectedBadge.id} tier={selectedBadge.tier} size="lg" />
                <div>
                  <h3 id="badge-detail-title" className="font-display text-base font-bold text-white">
                    {selectedBadge.title}
                  </h3>
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    <span
                      className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold ${BADGE_TIER_META[selectedBadge.tier].pill}`}
                    >
                      {selectedBadge.tierLabel}
                    </span>
                    <span className="tabular-nums text-[11px] text-[#9eb0c7]">
                      {selectedBadge.current.toLocaleString('pt-BR')} {selectedBadge.unit}
                    </span>
                  </div>
                </div>
              </div>
              <button
                type="button"
                aria-label="Fechar detalhes da insígnia"
                onClick={() => setSelectedBadge(null)}
                className="rounded-lg p-1 text-[#8d9fb6] hover:bg-white/[0.06] hover:text-white"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <p className="mt-3 text-xs leading-relaxed text-[#b4c3d6]">
              {selectedBadge.description}
            </p>

            {!readOnly && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-[#0b1019] px-3 py-2.5">
                <div className="min-w-0">
                  <p className="text-[10px] uppercase tracking-wider text-[#7f92ab]">
                    Título desbloqueável
                  </p>
                  <p className={`truncate text-xs font-semibold ${BADGE_TIER_META[selectedBadge.tier].titleText}`}>
                    {selectedBadge.equipTitle}
                  </p>
                </div>
                {selectedBadge.tier !== 'none' ? (
                  equippedBadge?.id === selectedBadge.id ? (
                    <button
                      type="button"
                      onClick={() => setEquippedTitleBadgeId('')}
                      className="rounded-lg border border-white/15 bg-white/[0.06] px-3 py-1.5 text-[11px] font-semibold text-[#e2e8f0] hover:bg-white/10"
                    >
                      Remover título
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setEquippedTitleBadgeId(selectedBadge.id)}
                      className="rounded-lg bg-[#eab56b] px-3 py-1.5 text-[11px] font-bold text-[#140e06] transition hover:brightness-105"
                    >
                      Equipar título
                    </button>
                  )
                ) : (
                  <span className="text-[11px] text-[#6d7f98]">Conquiste Bronze</span>
                )}
              </div>
            )}

            <div className="mt-4 space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[#8d9fb6]">
                  {selectedBadge.nextTierLabel
                    ? `Progresso até ${selectedBadge.nextTierLabel}`
                    : 'Nível máximo alcançado'}
                </span>
                <span className="tabular-nums font-semibold text-white">
                  {selectedBadge.progressLabel}
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-white/[0.08]">
                <div
                  className={`h-full rounded-full ${BADGE_TIER_META[selectedBadge.tier].bar}`}
                  style={{ width: `${selectedBadge.progressPct}%` }}
                />
              </div>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-2">
              {selectedBadge.tiers.map((step) => (
                <div
                  key={step.tier}
                  className={`flex items-center justify-between rounded-lg border px-3 py-2 text-xs ${
                    step.unlocked
                      ? BADGE_TIER_META[step.tier].card
                      : 'border-white/[0.06] bg-[#0b1019]/60 text-[#6d7f98]'
                  }`}
                >
                  <span className="flex items-center gap-1.5 font-semibold">
                    {step.unlocked ? (
                      <Check className="h-3.5 w-3.5 text-emerald-300" aria-hidden="true" />
                    ) : null}
                    {step.label}
                  </span>
                  <span className="tabular-nums text-[11px]">
                    {step.threshold.toLocaleString('pt-BR')}
                  </span>
                </div>
              ))}
            </div>

            <div className="mt-5 border-t border-white/[0.08] pt-4">
              <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#7f92ab]">
                Decomposição de XP · Nível {progression.level}
              </p>
              <div className="mt-2 grid grid-cols-2 gap-2 text-xs">
                <div className="rounded-lg border border-white/[0.06] bg-[#0b1019] px-3 py-2">
                  <p className="text-[10px] text-[#7f92ab]">Conclusões</p>
                  <p className="tabular-nums font-semibold text-white">
                    {progression.breakdown.completionsXp.toLocaleString('pt-BR')} XP
                  </p>
                </div>
                <div className="rounded-lg border border-white/[0.06] bg-[#0b1019] px-3 py-2">
                  <p className="text-[10px] text-[#7f92ab]">Consumo</p>
                  <p className="tabular-nums font-semibold text-white">
                    {progression.breakdown.consumptionXp.toLocaleString('pt-BR')} XP
                  </p>
                </div>
                <div className="rounded-lg border border-white/[0.06] bg-[#0b1019] px-3 py-2">
                  <p className="text-[10px] text-[#7f92ab]">Críticas e notas</p>
                  <p className="tabular-nums font-semibold text-white">
                    {progression.breakdown.critiquesXp.toLocaleString('pt-BR')} XP
                  </p>
                </div>
                <div className="rounded-lg border border-white/[0.06] bg-[#0b1019] px-3 py-2">
                  <p className="text-[10px] text-[#7f92ab]">Constância</p>
                  <p className="tabular-nums font-semibold text-white">
                    {progression.breakdown.consistencyXp.toLocaleString('pt-BR')} XP
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {!readOnly && editingAvatar && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 backdrop-blur-sm sm:p-5"
          role="dialog"
          aria-modal="true"
          aria-label="Foto de perfil"
          data-modal="avatar-picker"
          onClick={() => setEditingAvatar(false)}
        >
          <div
            className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-white/15 bg-[#0f1623] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header + Preview */}
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.08] px-5 py-4 sm:px-6">
              <div className="flex min-w-0 items-center gap-4">
                <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-full border-2 border-[#eab56b]/70 bg-[#090d14] shadow-lg sm:h-[72px] sm:w-[72px]">
                  {avatarPreviewSrc ? (
                    <img
                      src={avatarPreviewSrc}
                      alt="Prévia da foto de perfil"
                      className="h-full w-full object-cover object-top"
                    />
                  ) : (
                    <span className="font-display text-xl font-bold text-[#eab56b]">{initials}</span>
                  )}
                </div>
                <div className="min-w-0">
                  <h2 className="font-display text-lg font-bold text-white sm:text-xl">
                    Foto de perfil
                  </h2>
                  <p className="mt-0.5 truncate text-xs text-[#9eb0c7]">
                    {avatarDraftLabel
                      ? `Selecionado: ${avatarDraftLabel}`
                      : avatarPendingFileName
                        ? `Arquivo: ${avatarPendingFileName}`
                        : avatarPreviewSrc
                          ? 'Prévia pronta para salvar'
                          : 'Escolha um protagonista, envie uma imagem ou cole um link'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Fechar seletor de foto de perfil"
                onClick={() => setEditingAvatar(false)}
                className="rounded-lg p-2 text-[#8d9fb6] transition hover:bg-white/[0.06] hover:text-white"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            {/* Search + Category Tabs */}
            <div className="flex flex-wrap items-center gap-3 border-b border-white/[0.07] px-5 py-3 sm:px-6">
              <div className="relative w-full min-w-0 flex-1 sm:min-w-[220px]">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6d7f98]"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={avatarQuery}
                  onChange={(e) => setAvatarQuery(e.target.value)}
                  placeholder="Buscar protagonista, personagem ou obra…"
                  className="w-full rounded-xl border border-white/15 bg-[#090d14] py-2 pl-9 pr-3 text-sm text-white placeholder:text-[#6d7f98] focus:border-[#eab56b]/60 focus:outline-none"
                />
              </div>
              <div className="inline-flex rounded-xl border border-white/10 bg-[#090d14] p-1">
                <button
                  type="button"
                  data-tab="avatar-portraits"
                  onClick={() => setAvatarTab('portraits')}
                  className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                    avatarTab === 'portraits'
                      ? 'bg-[#eab56b] text-[#140e06]'
                      : 'text-[#9eb0c7] hover:text-white'
                  }`}
                >
                  Protagonistas ({portraitAvatarCandidates.length})
                </button>
                <button
                  type="button"
                  data-tab="avatar-covers"
                  onClick={() => setAvatarTab('covers')}
                  className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                    avatarTab === 'covers'
                      ? 'bg-[#eab56b] text-[#140e06]'
                      : 'text-[#9eb0c7] hover:text-white'
                  }`}
                >
                  Capas ({coverAvatarCandidates.length})
                </button>
              </div>
            </div>

            {/* Candidate Grid */}
            <div className="flex-1 overflow-y-auto px-5 py-4 sm:px-6">
              {avatarFetchingPortraits && avatarTab === 'portraits' && (
                <p className="mb-3 text-xs text-[#8d9fb6]">
                  Buscando retratos de protagonistas…
                </p>
              )}

              {filteredAvatarCandidates.length > 0 ? (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
                  {filteredAvatarCandidates.map((cand) => {
                    const selected = avatarDraftSelection === cand.url;
                    return (
                      <button
                        key={cand.id}
                        type="button"
                        onClick={() => {
                          setAvatarDraftSelection(cand.url);
                          setAvatarDraftLabel(`${cand.title} · ${cand.subtitle}`);
                          setAvatarDraftUrl('');
                          setAvatarPendingFileName('');
                          setAvatarError('');
                        }}
                        className={`relative flex flex-col items-center rounded-2xl border p-3 text-center transition ${
                          selected
                            ? 'border-[#eab56b] bg-[#eab56b]/15 shadow-lg shadow-[#eab56b]/10'
                            : 'border-white/10 bg-[#0b111b] hover:border-white/30 hover:bg-[#111a28]'
                        }`}
                      >
                        {selected && (
                          <span className="absolute right-2.5 top-2.5 flex h-5 w-5 items-center justify-center rounded-full bg-[#eab56b] text-[#140e06]">
                            <Check className="h-3 w-3" aria-hidden="true" />
                          </span>
                        )}
                        <div className="h-24 w-24 overflow-hidden rounded-full border border-white/15 bg-[#111824] shadow-md">
                          <img
                            src={cand.url}
                            alt={cand.title}
                            className="h-full w-full object-cover object-top"
                            loading="lazy"
                          />
                        </div>
                        <span className="mt-2.5 line-clamp-2 w-full text-xs font-semibold leading-snug text-white">
                          {cand.title}
                        </span>
                        <span className="mt-0.5 line-clamp-1 w-full text-[11px] text-[#8d9fb6]">
                          {cand.subtitle}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-white/15 bg-[#0b111b] px-6 py-10 text-center">
                  <p className="text-sm font-medium text-[#cbd5e1]">
                    {avatarTab === 'portraits'
                      ? avatarQuery.trim()
                        ? 'Nenhum personagem encontrado para essa busca.'
                        : avatarFetchingPortraits
                          ? 'Carregando retratos protagonistas da sua biblioteca…'
                          : 'Nenhum retrato protagonista em cache ainda.'
                      : 'Nenhuma capa encontrada para esse filtro.'}
                  </p>
                  {avatarTab === 'portraits' && !avatarFetchingPortraits && coverAvatarCandidates.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setAvatarTab('covers')}
                      className="mt-3 rounded-lg border border-white/15 bg-white/[0.04] px-3.5 py-1.5 text-xs font-semibold text-[#eab56b] hover:border-[#eab56b]/50"
                    >
                      Ver capas disponíveis ({coverAvatarCandidates.length})
                    </button>
                  )}
                </div>
              )}

              {/* Upload & URL Section */}
              <div className="mt-5 grid gap-3 rounded-2xl border border-white/[0.08] bg-[#0b111b] p-4 md:grid-cols-[auto_1fr] md:items-center">
                <div className="flex flex-wrap items-center gap-2.5">
                  <input
                    ref={avatarFileInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/gif"
                    className="sr-only"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      if (file.size > 1_500_000) {
                        setAvatarError('Use uma imagem de até 1,5 MB.');
                        return;
                      }
                      const reader = new FileReader();
                      reader.onload = () => {
                        const res = typeof reader.result === 'string' ? reader.result : '';
                        if (isSafeAvatarSrc(res)) {
                          setAvatarDraftSelection(res);
                          setAvatarDraftLabel(file.name);
                          setAvatarDraftUrl('');
                          setAvatarPendingFileName(file.name);
                          setAvatarError('');
                        } else {
                          setAvatarError('Formato de imagem não suportado.');
                        }
                      };
                      reader.onerror = () => {
                        setAvatarError('Não foi possível ler o arquivo selecionado.');
                      };
                      reader.readAsDataURL(file);
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => avatarFileInputRef.current?.click()}
                    className="inline-flex items-center gap-2 rounded-xl border border-[#eab56b]/40 bg-[#eab56b]/15 px-3.5 py-2 text-xs font-semibold text-[#f4cb8d] transition hover:bg-[#eab56b]/25"
                  >
                    <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                    Enviar arquivo
                  </button>
                  {avatarPendingFileName && (
                    <span className="max-w-[180px] truncate text-xs text-[#cbd5e1]">
                      {avatarPendingFileName}
                    </span>
                  )}
                </div>

                <input
                  type="url"
                  value={avatarDraftUrl}
                  onChange={(e) => {
                    const next = e.target.value;
                    setAvatarDraftUrl(next);
                    setAvatarError('');
                    const trimmed = next.trim();
                    if (!trimmed) {
                      if (!avatarPendingFileName && avatarDraftSelection && !avatarDraftSelection.startsWith('data:')) {
                        setAvatarDraftSelection('');
                        setAvatarDraftLabel('');
                      }
                    } else if (isSafeAvatarSrc(trimmed)) {
                      setAvatarDraftSelection(trimmed);
                      setAvatarDraftLabel('URL personalizada');
                      setAvatarPendingFileName('');
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleSaveAvatar();
                    }
                  }}
                  placeholder="Ou cole uma URL https://… e clique em Salvar"
                  className="min-w-0 w-full rounded-xl border border-white/15 bg-[#090d14] px-3.5 py-2 text-sm text-white placeholder:text-[#6d7f98] focus:border-[#eab56b]/60 focus:outline-none"
                />
              </div>
            </div>

            {/* Sticky Footer */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.08] bg-[#0c121d] px-5 py-3.5 sm:px-6">
              <div className="flex min-w-0 items-center gap-3">
                {(avatarPreviewSrc || safeAvatar) && (
                  <button
                    type="button"
                    onClick={handleRemoveAvatarDraft}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/35 px-3 py-1.5 text-xs font-medium text-rose-200 transition hover:bg-rose-500/15"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Remover foto
                  </button>
                )}
                {avatarError ? (
                  <p className="text-xs font-medium text-rose-300">{avatarError}</p>
                ) : avatarNotice ? (
                  <p className="text-xs text-[#eab56b]">{avatarNotice}</p>
                ) : null}
              </div>

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setEditingAvatar(false)}
                  className="rounded-xl border border-white/15 px-4 py-2 text-xs font-semibold text-[#cbd5e1] transition hover:bg-white/[0.06] hover:text-white"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  data-testid="avatar-save-button"
                  onClick={handleSaveAvatar}
                  className={`rounded-xl px-5 py-2 text-xs font-bold transition ${
                    avatarHasUnsavedChange
                      ? 'bg-[#eab56b] text-[#140e06] shadow-lg shadow-[#eab56b]/20 hover:brightness-105'
                      : 'bg-[#eab56b]/85 text-[#140e06] hover:bg-[#eab56b]'
                  }`}
                >
                  Salvar
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {unlockToast && (
        <div
          role="status"
          aria-live="polite"
          className="pointer-events-none fixed bottom-5 right-5 z-50 flex max-w-sm justify-end"
        >
          <div
            className={`pointer-events-auto atlas-toast-enter flex items-center gap-3.5 rounded-2xl border p-3.5 shadow-2xl backdrop-blur ${BADGE_TIER_META[unlockToast.tier].card} ${BADGE_TIER_META[unlockToast.tier].glow || ''}`}
          >
            <BadgeEmblem badgeId={unlockToast.id} tier={unlockToast.tier} size="md" />
            <div className="min-w-0 flex-1">
              <p className="text-[10px] font-bold uppercase tracking-[0.1em] text-[#eab56b]">
                Nova conquista · {unlockToast.tierLabel}
              </p>
              <p className="truncate text-sm font-bold text-white">{unlockToast.title}</p>
              <p className="truncate text-[11px] text-[#b4c3d6]">
                Título liberado:{' '}
                <span className={`font-semibold ${BADGE_TIER_META[unlockToast.tier].titleText}`}>
                  {unlockToast.equipTitle}
                </span>
              </p>
              <div className="mt-2 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setEquippedTitleBadgeId(unlockToast.id);
                    setUnlockToast(null);
                  }}
                  className="rounded-md bg-[#eab56b] px-2.5 py-1 text-[10px] font-bold text-[#140e06] hover:brightness-105"
                >
                  Equipar título
                </button>
                <button
                  type="button"
                  onClick={() => setUnlockToast(null)}
                  className="text-[10px] font-medium text-[#9eb0c7] hover:text-white"
                >
                  Dispensar
                </button>
              </div>
            </div>
            <button
              type="button"
              aria-label="Fechar notificação de conquista"
              onClick={() => setUnlockToast(null)}
              className="self-start rounded-lg p-1 text-[#8d9fb6] hover:bg-white/[0.06] hover:text-white"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
