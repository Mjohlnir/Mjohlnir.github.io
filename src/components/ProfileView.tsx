import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Award,
  BookOpen,
  Camera,
  Check,
  Clapperboard,
  Film,
  Layers,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Trophy,
  Tv,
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
import { batchLookupAnimeCovers } from '@/src/lib/anilist';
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
  readAnimeCoverCache,
  resolveCoverUrl,
  resolveEffectiveAnimeMetadata,
  resolveMatchedAnimeEntryForGroup,
  resolveMediaTitle,
  resolveWatchGroupTitle,
  translateGenre,
  writeAnimeCoverCache,
} from '@/src/lib/mediaHelpers';
import { computeAnimeWatchProgress } from '@/src/lib/progress';
import {
  BADGE_TIER_RANK,
  computeAtlasProgression,
  detectUnlockedBadgeUpgrades,
  type AtlasBadge,
} from '@/src/lib/progression';
import { resolvePreferredTmdbTitle } from '@/src/lib/tmdb';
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
  | 'acompanhamento'
  | 'retrospectiva';

type Top5MediaTab = 'mangas' | 'animes' | 'series' | 'filmes' | 'quadrinhos';

type Top5Map = Record<Top5MediaTab, string[]>;

const EMPTY_TOP5: Top5Map = {
  mangas: [],
  animes: [],
  series: [],
  filmes: [],
  quadrinhos: [],
};

const TOP5_TABS: Array<{ key: Top5MediaTab; label: string; accent: string }> = [
  { key: 'mangas', label: 'Mangás', accent: 'text-[#eab56b]' },
  { key: 'animes', label: 'Animes', accent: 'text-[#43c9bf]' },
  { key: 'series', label: 'Séries', accent: 'text-violet-300' },
  { key: 'filmes', label: 'Filmes', accent: 'text-sky-300' },
  { key: 'quadrinhos', label: 'Quadrinhos', accent: 'text-emerald-300' },
];

function isSafeAvatarSrc(url?: string | null): boolean {
  const clean = String(url || '').trim();
  if (!clean) return false;
  if (/^data:image\/(?:png|jpeg|jpg|webp|gif);base64,/i.test(clean)) return true;
  return isSafeHttpUrl(clean);
}

interface ProfileViewProps {
  username: string;
  currentUserId?: string | null;
  userRole?: AtlasUserRole;
  mangaEntries: LibraryEntry[];
  animeEntries: LibraryEntry[];
  seriesGroups?: AnimeSeriesGroup[];
  movieGroups?: AnimeSeriesGroup[];
  comicsEntries?: ComicEntry[];
  watchEvents: WatchEvent[];
  animeGroups: AnimeSeriesGroup[];
  animeMetadata: Record<string, AnimeSeriesMetadata>;
  animeCoverCache?: Record<string, AnimeCoverCacheItem>;
  tmdbCoverCache?: Record<string, TmdbCoverCacheItem>;
  onUpdateAnimeCoverCache?: (patch: Record<string, AnimeCoverCacheItem>) => void;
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
  onNavigateSection?: (section: NavShortcutSection) => void;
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
  watchEvents,
  animeGroups,
  animeMetadata,
  animeCoverCache: syncedCoverCache,
  tmdbCoverCache = {},
  onUpdateAnimeCoverCache,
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
  onNavigateSection,
  readOnly = false,
}: ProfileViewProps) {
  const [scopeMode, setScopeMode] = useState<'manga' | 'anime' | 'consolidado'>('manga');
  const [localCoverCache, setLocalCoverCache] = useState<Record<string, AnimeCoverCacheItem>>(() =>
    readOnly ? {} : readAnimeCoverCache(),
  );
  const coverCache = syncedCoverCache ?? (readOnly ? {} : localCoverCache);
  const recentBatchLookupSigRef = useRef('');

  const profileStorageKey = useMemo(
    () => (username || 'default').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_') || 'default',
    [username],
  );
  const avatarStorageKey = `atlas-profile-avatar:${profileStorageKey}`;
  const top5StorageKey = `atlas-profile-top5:${profileStorageKey}`;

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
  const [avatarDraftUrl, setAvatarDraftUrl] = useState('');
  const [avatarQuery, setAvatarQuery] = useState('');
  const [avatarNotice, setAvatarNotice] = useState('');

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

  useEffect(() => {
    if (!selectedBadge) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelectedBadge(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedBadge]);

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
      coverUrl: string;
      kind: 'manga' | 'anime';
      open: () => void;
    };
    const mangas: Candidate[] = mangaEntries.map((e) => ({
      id: `manga:${e.anilist_id}`,
      title: resolveMediaTitle(e.media, aliases),
      coverUrl: resolveCoverUrl(e.media),
      kind: 'manga',
      open: () => onOpenManga(e.media.id, e.media),
    }));
    const animes: Candidate[] = animeEntries.map((e) => ({
      id: `anime:${e.anilist_id}`,
      title: resolveMediaTitle(e.media, aliases),
      coverUrl: resolveCoverUrl(e.media),
      kind: 'anime',
      open: () => onOpenAnimeAniList(e.media.id, e.media),
    }));
    const seenAnimeIds = new Set(animeEntries.map((e) => e.anilist_id));
    for (const g of animeGroups) {
      const saved = animeMetadata[g.id];
      const cached = coverCache[g.id];
      if (saved?.anilistId && seenAnimeIds.has(saved.anilistId)) continue;
      if (cached?.id && seenAnimeIds.has(cached.id)) continue;
      const title = resolveWatchGroupTitle(g, saved, null, cached, aliases);
      if (isUnidentifiedWatchTitle(title)) continue;
      animes.push({
        id: `watch:${g.id}`,
        title,
        coverUrl: (cached?.url && isSafeHttpUrl(cached.url) ? cached.url : '') || getGroupLatestThumbnail(g.rows) || '',
        kind: 'anime',
        open: () => onOpenAnimeSeries(g.id),
      });
    }
    const series: Candidate[] = seriesGroups.map((g) => {
      const cached = tmdbCoverCache[g.id];
      const saved = animeMetadata[g.id];
      const title = saved?.customTitle?.trim() || resolvePreferredTmdbTitle(cached) || g.title;
      return {
        id: `series:${g.id}`,
        title,
        coverUrl: (cached?.url && isSafeHttpUrl(cached.url) ? cached.url : '') || getGroupLatestThumbnail(g.rows) || '',
        kind: 'anime',
        open: () => {
          const tid = saved?.tmdbId || (!cached?.unmatched ? cached?.id : 0);
          if (onOpenTmdb && tid) onOpenTmdb(tid, 'tv');
          else onOpenAnimeSeries(g.id);
        },
      };
    });
    const filmes: Candidate[] = movieGroups.map((g) => {
      const cached = tmdbCoverCache[g.id];
      const saved = animeMetadata[g.id];
      const title = saved?.customTitle?.trim() || resolvePreferredTmdbTitle(cached) || g.title;
      return {
        id: `movie:${g.id}`,
        title,
        coverUrl: (cached?.url && isSafeHttpUrl(cached.url) ? cached.url : '') || getGroupLatestThumbnail(g.rows) || '',
        kind: 'anime',
        open: () => {
          const tid = saved?.tmdbId || (!cached?.unmatched ? cached?.id : 0);
          if (onOpenTmdb && tid) onOpenTmdb(tid, 'movie');
          else onOpenAnimeSeries(g.id);
        },
      };
    });
    const quadrinhos: Candidate[] = comicsEntries.map((c) => ({
      id: `comic:${c.id}`,
      title: c.title,
      coverUrl: c.coverUrl && isSafeHttpUrl(c.coverUrl) ? c.coverUrl : '',
      kind: 'manga',
      open: () => onOpenComic?.(c.id),
    }));
    return { mangas, animes, series, filmes, quadrinhos };
  }, [
    mangaEntries,
    animeEntries,
    animeGroups,
    seriesGroups,
    movieGroups,
    comicsEntries,
    animeMetadata,
    coverCache,
    tmdbCoverCache,
    aliases,
    onOpenManga,
    onOpenAnimeAniList,
    onOpenAnimeSeries,
    onOpenTmdb,
    onOpenComic,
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
    const q = top5Query.trim().toLowerCase();
    return activeTop5Pool
      .filter((item) => !activeTop5Ids.includes(item.id))
      .filter((item) => (!q ? true : item.title.toLowerCase().includes(q)))
      .slice(0, 12);
  }, [activeTop5Pool, activeTop5Ids, top5Query]);
  const hasAnyTop5 = Object.values(top5Map).some((list) => list.length > 0);

  const initials = (username || 'U').trim().slice(0, 2).toUpperCase();
  const safeAvatar = isSafeAvatarSrc(avatarUrl) ? avatarUrl : '';

  const avatarCandidates = useMemo(() => {
    const out: Array<{ id: string; title: string; subtitle: string; url: string; kind: 'manga' | 'anime' | 'series' | 'movie' | 'comic' }> = [];
    const seenUrls = new Set<string>();
    const push = (
      id: string,
      title: string,
      subtitle: string,
      rawUrl: string | null | undefined,
      kind: 'manga' | 'anime' | 'series' | 'movie' | 'comic',
    ) => {
      const clean = String(rawUrl || '').trim();
      if (!isSafeHttpUrl(clean) || seenUrls.has(clean)) return;
      seenUrls.add(clean);
      out.push({ id, title: title.trim() || 'Obra', subtitle, url: clean, kind });
    };

    // Prioritize cached characters when present on AniList media objects
    for (const e of [...animeEntries, ...mangaEntries]) {
      const mediaTitle = resolveMediaTitle(e.media, aliases);
      const chars = (e.media as unknown as { characters?: { nodes?: Array<{ id?: number; name?: { full?: string }; image?: { large?: string; medium?: string } }> } })?.characters?.nodes || [];
      for (const ch of chars) {
        const img = ch?.image?.large || ch?.image?.medium;
        const chName = ch?.name?.full;
        if (img && chName) {
          push(`char-${e.media.id}-${ch.id || chName}`, chName, mediaTitle, img, e.media_type === 'ANIME' ? 'anime' : 'manga');
        }
      }
    }

    for (const e of mangaEntries) {
      push(`m-${e.media.id}`, resolveMediaTitle(e.media, aliases), 'Mangá', resolveCoverUrl(e.media), 'manga');
    }
    for (const e of animeEntries) {
      push(`a-${e.media.id}`, resolveMediaTitle(e.media, aliases), 'Anime', resolveCoverUrl(e.media), 'anime');
    }
    for (const g of seriesGroups) {
      const cached = tmdbCoverCache[g.id] || coverCache[g.id];
      const t = resolveWatchGroupTitle(g, animeMetadata[g.id], null, coverCache[g.id], aliases);
      push(
        `s-${g.id}`,
        t,
        'Série',
        (cached?.url && isSafeHttpUrl(cached.url) ? cached.url : '') || getGroupLatestThumbnail(g.rows),
        'series',
      );
    }
    for (const g of movieGroups) {
      const cached = tmdbCoverCache[g.id] || coverCache[g.id];
      const t = resolveWatchGroupTitle(g, animeMetadata[g.id], null, coverCache[g.id], aliases);
      push(
        `mv-${g.id}`,
        t,
        'Filme',
        (cached?.url && isSafeHttpUrl(cached.url) ? cached.url : '') || getGroupLatestThumbnail(g.rows),
        'movie',
      );
    }
    for (const c of comicsEntries) {
      push(`c-${c.id}`, c.title, 'Quadrinho', c.coverUrl, 'comic');
    }
    return out;
  }, [mangaEntries, animeEntries, seriesGroups, movieGroups, comicsEntries, tmdbCoverCache, coverCache, animeMetadata, aliases]);

  const filteredAvatarCandidates = useMemo(() => {
    const q = avatarQuery.trim().toLowerCase();
    return avatarCandidates
      .filter((item) => (!q ? true : item.title.toLowerCase().includes(q) || item.subtitle.toLowerCase().includes(q)))
      .slice(0, 18);
  }, [avatarCandidates, avatarQuery]);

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

  return (
    <div className="space-y-8">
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
            />
          ) : undefined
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
                  className="h-full w-full object-cover"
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
                onClick={() => {
                  setAvatarDraftUrl(safeAvatar && !safeAvatar.startsWith('data:') ? safeAvatar : '');
                  setAvatarQuery('');
                  setAvatarNotice('');
                  setEditingAvatar((v) => !v);
                }}
                className="absolute bottom-0 right-0 flex h-7 w-7 items-center justify-center rounded-full border border-white/20 bg-[#111824] text-[#eab56b] shadow transition hover:border-[#eab56b]"
              >
                <Camera className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        }
      >
        {!readOnly && editingAvatar && (
          <div className="max-w-lg space-y-3 rounded-xl border border-white/10 bg-[#0d1420]/95 p-4 backdrop-blur">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-white">Foto de perfil</p>
              <button
                type="button"
                onClick={() => setEditingAvatar(false)}
                className="text-[#8d9fb6] hover:text-white"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            {avatarCandidates.length > 0 && (
              <div className="space-y-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6d7f98]" aria-hidden="true" />
                  <input
                    type="search"
                    value={avatarQuery}
                    onChange={(e) => setAvatarQuery(e.target.value)}
                    placeholder="Buscar personagem ou obra vista…"
                    className="w-full rounded-lg border border-white/15 bg-[#090d14] py-1.5 pl-8 pr-3 text-xs text-white placeholder:text-[#6d7f98]"
                  />
                </div>
                <div className="grid max-h-44 grid-cols-3 gap-2 overflow-y-auto pr-1 sm:grid-cols-6">
                  {filteredAvatarCandidates.map((cand) => {
                    const selected = safeAvatar === cand.url;
                    return (
                      <button
                        key={cand.id}
                        type="button"
                        title={`${cand.title} · ${cand.subtitle}`}
                        onClick={() => {
                          setAvatarUrl(cand.url);
                          setAvatarNotice(`Foto definida: ${cand.title}.`);
                        }}
                        className={`group flex flex-col items-center rounded-lg border p-1 text-center transition ${
                          selected
                            ? 'border-[#eab56b] bg-[#eab56b]/15'
                            : 'border-white/10 bg-[#090d14] hover:border-white/30'
                        }`}
                      >
                        <div className="h-11 w-11 overflow-hidden rounded-full border border-white/10 bg-[#111824]">
                          <img
                            src={cand.url}
                            alt={cand.title}
                            className="h-full w-full object-cover"
                            loading="lazy"
                          />
                        </div>
                        <span className="mt-1 line-clamp-1 w-full text-[9px] font-medium text-[#cbd5e1] group-hover:text-white">
                          {cand.title}
                        </span>
                      </button>
                    );
                  })}
                </div>
                {filteredAvatarCandidates.length === 0 && (
                  <p className="text-[11px] text-[#6d7f98]">Nenhuma obra encontrada para esse filtro.</p>
                )}
              </div>
            )}

            <div className="space-y-2 border-t border-white/[0.08] pt-3">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-[#7f92ab]">
                Ou envie uma imagem / link
              </p>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  if (file.size > 1_500_000) {
                    setAvatarNotice('Use uma imagem de até 1,5 MB.');
                    return;
                  }
                  const reader = new FileReader();
                  reader.onload = () => {
                    const res = typeof reader.result === 'string' ? reader.result : '';
                    if (isSafeAvatarSrc(res)) {
                      setAvatarUrl(res);
                      setAvatarNotice('Foto atualizada.');
                    }
                  };
                  reader.readAsDataURL(file);
                }}
                className="block w-full text-xs text-[#cbd5e1] file:mr-3 file:rounded-md file:border-0 file:bg-[#eab56b] file:px-3 file:py-1.5 file:text-xs font-bold file:text-[#140e06]"
              />
              <div className="flex gap-2">
                <input
                  type="url"
                  value={avatarDraftUrl}
                  onChange={(e) => setAvatarDraftUrl(e.target.value)}
                  placeholder="Ou cole uma URL https://…"
                  className="min-w-0 flex-1 rounded-lg border border-white/15 bg-[#090d14] px-3 py-1.5 text-xs text-white placeholder:text-[#6d7f98]"
                />
                <button
                  type="button"
                  onClick={() => {
                    const trimmed = avatarDraftUrl.trim();
                    if (!trimmed || !isSafeAvatarSrc(trimmed)) {
                      setAvatarNotice('Informe uma URL http(s) válida.');
                      return;
                    }
                    setAvatarUrl(trimmed);
                    setAvatarNotice('Foto atualizada.');
                  }}
                  className="rounded-lg border border-[#eab56b]/40 bg-[#eab56b]/15 px-3 py-1.5 text-xs font-semibold text-[#eab56b] hover:bg-[#eab56b]/25"
                >
                  Usar
                </button>
                {safeAvatar && (
                  <button
                    type="button"
                    onClick={() => {
                      setAvatarUrl('');
                      setAvatarDraftUrl('');
                      setAvatarNotice('Foto removida.');
                    }}
                    className="rounded-lg border border-rose-500/35 px-2.5 py-1.5 text-xs text-rose-200 hover:bg-rose-500/15"
                  >
                    Remover
                  </button>
                )}
              </div>
            </div>
            {avatarNotice && <p className="text-[11px] text-[#eab56b]">{avatarNotice}</p>}
          </div>
        )}
      </BannerHeader>

      {/* Clean Stats Row + Compact Level/XP Card */}
      <section
        data-section="profile-stats"
        className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5"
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
          <p className="text-[11px] font-medium text-[#8d9fb6]">Média pessoal</p>
          <p className="mt-1 tabular-nums text-2xl font-bold text-white">
            {averagePersonalScore === null ? '—' : averagePersonalScore.toFixed(2)}
          </p>
          <p className="mt-0.5 tabular-nums text-[10px] text-[#7c8da5]">
            {personalScoresList.length} avaliadas
          </p>
        </div>

        <div className="rounded-2xl border border-white/[0.07] bg-[#111824] px-4 py-3.5">
          <p className="text-[11px] font-medium text-[#8d9fb6]">Horas confirmadas</p>
          <p className="mt-1 tabular-nums text-2xl font-bold text-[#43c9bf]">
            {watchStats.hoursConfirmed !== null
              ? `${watchStats.hoursConfirmed.toFixed(0)}h`
              : '—'}
          </p>
          <p className="mt-0.5 tabular-nums text-[10px] text-[#7c8da5]">
            {watchStats.timedCount > 0
              ? `${watchStats.timedCount} com duração`
              : `${watchEvents.length.toLocaleString('pt-BR')} registros`}
          </p>
        </div>

        <div className="rounded-2xl border border-white/[0.07] bg-[#111824] px-4 py-3.5">
          <p className="text-[11px] font-medium text-[#8d9fb6]">Obras concluídas</p>
          <p className="mt-1 tabular-nums text-2xl font-bold text-emerald-300">
            {progression.metrics.completedTotal.toLocaleString('pt-BR')}
          </p>
          <p className="mt-0.5 tabular-nums text-[10px] text-[#7c8da5]">
            {progression.unlockedBadgesCount}/{progression.badges.length} insígnias
          </p>
        </div>

        <div
          data-section="profile-xp"
          className="col-span-2 flex flex-col justify-between rounded-2xl border border-[#eab56b]/25 bg-gradient-to-br from-[#191611] via-[#111824] to-[#0f1622] px-4 py-3.5 sm:col-span-1"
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

      {/* Editable Optional Top 5 per media */}
      {(!readOnly || hasAnyTop5) && (
        <section
          data-section="profile-top5"
          className="rounded-2xl border border-white/[0.07] bg-[#111824] p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-semibold text-white">
                Favoritos · Top 5
              </h2>
              <p className="text-xs text-[#8d9fb6]">
                Seleção opcional com até 5 destaques em cada mídia.
              </p>
            </div>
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

          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {Array.from({ length: 5 }).map((_, idx) => {
              const item = activeTop5Selected[idx];
              if (!item) {
                return (
                  <div
                    key={`empty-${top5Tab}-${idx}`}
                    className="flex aspect-[2/3] flex-col items-center justify-center rounded-xl border border-dashed border-white/15 bg-[#0b1019]/70 px-3 text-center"
                  >
                    <span className="tabular-nums text-xs font-semibold text-[#6d7f98]">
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
                  className="group relative flex flex-col overflow-hidden rounded-xl border border-white/[0.08] bg-[#0b1019]"
                >
                  <button
                    type="button"
                    onClick={item.open}
                    className="flex flex-1 flex-col text-left"
                  >
                    <div className="relative aspect-[2/3] w-full overflow-hidden">
                      <MediaImage
                        src={item.coverUrl}
                        alt={item.title}
                        title={item.title}
                        kind={item.kind}
                        className="transition-transform duration-300 group-hover:scale-[1.03]"
                      />
                      <span className="tabular-nums absolute left-2 top-2 rounded bg-[#090d14]/90 px-2 py-0.5 text-[11px] font-bold text-[#eab56b] ring-1 ring-white/15">
                        #{idx + 1}
                      </span>
                    </div>
                    <p className="line-clamp-2 p-2.5 text-xs font-semibold text-white group-hover:text-[#eab56b]">
                      {item.title}
                    </p>
                  </button>
                  {!readOnly && editingTop5 && (
                    <div className="flex items-center justify-between gap-1 border-t border-white/[0.06] bg-[#111824] px-2 py-1.5">
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={idx === 0}
                          aria-label="Mover para cima"
                          onClick={() =>
                            setTop5Map((prev) => {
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
                            setTop5Map((prev) => {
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
                          setTop5Map((prev) => ({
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
                  className="min-w-[220px] flex-1 rounded-lg border border-white/15 bg-[#0b1019] px-3 py-2 text-xs text-white placeholder:text-[#6d7f98]"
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
                        setTop5Map((prev) => {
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
      )}

      {/* Tiered Badges (Bronze, Prata, Ouro, Platina) */}
      <section
        data-section="profile-badges"
        className="rounded-2xl border border-white/[0.07] bg-[#111824] p-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-white">Insígnias</h2>
            <p className="text-xs text-[#8d9fb6]">
              Progresso real em Bronze, Prata, Ouro e Platina · clique em uma insígnia para equipar o título ou ver os marcos.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {!readOnly && unlockedBadges.length > 0 && (
              <label className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-[#0b1019] px-2.5 py-1 text-[11px] text-[#9eb0c7]">
                <span className="shrink-0 font-medium">Título:</span>
                <select
                  aria-label="Escolher título equipado do Perfil"
                  value={equippedBadge?.id || ''}
                  onChange={(e) => setEquippedTitleBadgeId(e.target.value)}
                  className="bg-transparent text-xs font-semibold text-white outline-none"
                >
                  <option value="" className="bg-[#0b1019] text-[#9eb0c7]">
                    Nenhum
                  </option>
                  {unlockedBadges.map((b) => (
                    <option key={b.id} value={b.id} className="bg-[#0b1019] text-white">
                      {b.equipTitle} ({b.tierLabel})
                    </option>
                  ))}
                </select>
              </label>
            )}
            <span className="tabular-nums rounded-lg border border-white/10 bg-[#0b1019] px-3 py-1.5 text-xs font-semibold text-[#eab56b]">
              {progression.unlockedBadgesCount}/{progression.badges.length} desbloqueadas
            </span>
          </div>
        </div>

        {(
          [
            ['Comportamento', behaviorBadges],
            ['Marcos por mídia', mediaBadges],
          ] as const
        ).map(([groupLabel, items]) => (
          <div key={groupLabel} className="mt-4 space-y-2.5">
            <h3 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#7f92ab]">
              {groupLabel}
            </h3>
            <div
              className={`grid grid-cols-1 gap-3 sm:grid-cols-2 ${
                items.length === 6 ? 'lg:grid-cols-3' : 'lg:grid-cols-5'
              }`}
            >
              {items.map((badge) => {
                const st = BADGE_TIER_META[badge.tier];
                const isEquipped = equippedBadge?.id === badge.id;
                return (
                  <button
                    key={badge.id}
                    type="button"
                    onClick={() => setSelectedBadge(badge)}
                    className={`group flex flex-col justify-between rounded-xl border p-3.5 text-left transition ${st.card} ${
                      isEquipped ? 'ring-1 ring-[#eab56b]/70' : ''
                    }`}
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <BadgeEmblem badgeId={badge.id} tier={badge.tier} size="md" />
                        <span
                          className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold ${st.pill}`}
                        >
                          {badge.tierLabel}
                        </span>
                      </div>
                      <p className="mt-3 text-xs font-semibold text-white group-hover:text-[#eab56b]">
                        {badge.title}
                      </p>
                      <p className={`mt-0.5 truncate text-[10px] font-medium ${st.titleText}`}>
                        {isEquipped ? '✓ Título equipado' : badge.equipTitle}
                      </p>
                    </div>
                    <div className="mt-3 space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-[11px]">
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
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </section>

      {/* Scope Toggle + Quick Library Shortcuts */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-xl border border-white/[0.08] bg-[#111824] p-1">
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

      {/* 3-column Identity & Recent Activity Overview */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left sidebar: Genres + Status distribution + Formats */}
        <aside className="space-y-6 lg:col-span-3">
          <section className="rounded-2xl border border-white/[0.07] bg-[#111824] p-5">
            <h2 className="font-display text-base font-semibold text-white">Gêneros favoritos</h2>
            <div className="mt-4 space-y-3">
              {topGenres.length ? (
                topGenres.map(([genre, info]) => (
                  <div key={genre} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-[#e2e8f0]">{translateGenre(genre)}</span>
                      <span className="tabular-nums text-[#9eb0c7]">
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

          <section className="rounded-2xl border border-white/[0.07] bg-[#111824] p-5">
            <h2 className="font-display text-base font-semibold text-white">
              Distribuição por status
            </h2>
            <div className="mt-4 space-y-3">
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

          <section className="rounded-2xl border border-white/[0.07] bg-[#111824] p-5">
            <h2 className="font-display text-base font-semibold text-white">Formatos na seleção</h2>
            <div className="mt-3 space-y-2.5">
              {formatCounts.length ? (
                formatCounts.map(([fmt, count]) => (
                  <div key={fmt} className="flex items-center justify-between text-xs">
                    <span className="text-[#cbd5e1]">{formatMediaFormatLabel(fmt)}</span>
                    <span className="tabular-nums font-semibold text-[#eab56b]">{count}</span>
                  </div>
                ))
              ) : (
                <p className="text-xs text-[#7c8da5]">Sem formatos registrados.</p>
              )}
            </div>
          </section>
        </aside>

        {/* Center column: Recent AniList feed + Recent Anime watches */}
        <div className="space-y-6 lg:col-span-6">
          <section className="rounded-2xl border border-white/[0.07] bg-[#111824] p-5">
            <div className="flex items-center justify-between gap-3">
              <h2 className="font-display text-base font-semibold text-white">
                Últimas leituras no AniList
              </h2>
              <button
                type="button"
                disabled={readOnly || activityLoading}
                onClick={readOnly ? undefined : onRefreshActivity}
                title={
                  readOnly
                    ? 'Modo somente leitura: apenas o dono pode atualizar o feed'
                    : 'Atualizar atividades do AniList'
                }
                aria-label={
                  readOnly
                    ? 'Feed em modo somente leitura'
                    : 'Atualizar feed de atividades do AniList'
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#172030] px-3 py-1.5 text-xs font-medium text-[#d7e0ec] transition hover:border-[#eab56b]/50 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3 w-3 ${!readOnly && activityLoading ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                {readOnly ? 'Somente leitura' : 'Atualizar feed'}
              </button>
            </div>

            {activityError ? (
              <p className="mt-3 text-xs text-[#9eb0c7]">{activityError}</p>
            ) : collapsedFeedActivities.length ? (
              <>
                <div className="mt-4 flex gap-3 overflow-x-auto pb-2">
                  {collapsedFeedActivities.map((a) => {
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
                        className="group w-28 shrink-0 text-left focus-visible:outline-2 focus-visible:outline-[#eab56b]"
                      >
                        <div className="aspect-[2/3] overflow-hidden rounded-lg border border-white/10 bg-[#0c121c]">
                          <MediaImage
                            src={resolveCoverUrl(richMedia)}
                            alt={actTitle}
                            title={actTitle}
                            kind={a.media.type === 'ANIME' ? 'anime' : 'manga'}
                          />
                        </div>
                        <p className="mt-2 truncate text-xs font-semibold text-[#eef2f7] group-hover:text-[#eab56b]">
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
                      </button>
                    );
                  })}
                </div>

                <div className="mt-4 border-t border-white/[0.06] pt-4">
                  <h3 className="text-xs font-semibold text-[#cbd5e1]">
                    Histórico recente do AniList
                  </h3>
                  <div className="mt-2.5 max-h-64 divide-y divide-white/[0.05] overflow-y-auto">
                    {readingFeedActivities.slice(0, 15).map((a) => {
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
                          key={`hist-${a.id}`}
                          type="button"
                          onClick={() =>
                            a.media.type === 'ANIME'
                              ? onOpenAnimeAniList(a.media.id, richMedia)
                              : onOpenManga(a.media.id, richMedia)
                          }
                          className="flex w-full items-center gap-3 py-2 text-left transition hover:bg-white/[0.03]"
                        >
                          <div className="h-10 w-7 shrink-0 overflow-hidden rounded bg-[#0c121c]">
                            <MediaImage
                              src={resolveCoverUrl(richMedia)}
                              alt={actTitle}
                              kind={a.media.type === 'ANIME' ? 'anime' : 'manga'}
                            />
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-xs font-semibold text-white">{actTitle}</p>
                            <p className="truncate text-[11px] text-[#8d9fb6]">
                              {activityActionText(a)}
                            </p>
                          </div>
                          <time className="tabular-nums shrink-0 text-[11px] text-[#7c8da5]">
                            {showCompletedYear
                              ? `Concl. ${completedYear} · reg. ${new Date(a.createdAt * 1000).toLocaleDateString('pt-BR')}`
                              : new Date(a.createdAt * 1000).toLocaleDateString('pt-BR')}
                          </time>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </>
            ) : (
              <p className="mt-3 text-xs text-[#8d9fb6]">
                {activityLoading
                  ? 'Consultando atividades do AniList…'
                  : 'Nenhuma atividade recente encontrada.'}
              </p>
            )}
          </section>

          {(recentAnimes.length > 0 || animeEntries.length > 0) && (
            <section className="rounded-2xl border border-white/[0.07] bg-[#111824] p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-display text-base font-semibold text-white">
                  Reproduções recentes de animes
                </h2>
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

              {recentAnimes.length > 0 ? (
                <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {recentAnimes.map(({ row, group, workId }) => {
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
                <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
                  {animeEntries.slice(0, 6).map((e) => (
                    <button
                      key={e.anilist_id}
                      type="button"
                      onClick={() => onOpenAnimeAniList(e.anilist_id)}
                      className="text-left"
                    >
                      <div className="aspect-[2/3] overflow-hidden rounded-lg border border-white/10">
                        <MediaImage
                          src={resolveCoverUrl(e.media)}
                          alt={resolveMediaTitle(e.media, aliases)}
                          kind="anime"
                        />
                      </div>
                      <p className="mt-1.5 truncate text-xs font-medium text-white">
                        {resolveMediaTitle(e.media, aliases)}
                      </p>
                    </button>
                  ))}
                </div>
              )}
            </section>
          )}

          {recentSeries.length > 0 && (
            <section
              data-section="profile-recent-series"
              className="rounded-2xl border border-white/[0.07] bg-[#111824] p-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-display text-base font-semibold text-white">
                  Séries assistidas recentemente
                </h2>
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
              <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                {recentSeries.map(({ group, latestRow, latestDate }) => {
                  const seriesTitle = resolveWatchGroupTitle(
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
                      <div className="min-w-0 flex-1 space-y-1">
                        <p className="truncate text-sm font-semibold text-white">{seriesTitle}</p>
                        <p className="truncate text-xs text-[#8d9fb6]">
                          {latestDate ? formatIsoDate(latestDate) : 'Sem data'}
                          {latestRow?.episode != null ? ` · Ep. ${latestRow.episode}` : ''}
                        </p>
                        <p className="tabular-nums text-[11px] text-violet-300/90">
                          {group.completeCount || group.rows.length} reg.
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {recentMovies.length > 0 && (
            <section
              data-section="profile-recent-movies"
              className="rounded-2xl border border-white/[0.07] bg-[#111824] p-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-display text-base font-semibold text-white">
                  Filmes assistidos recentemente
                </h2>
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
              <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                {recentMovies.map(({ group, latestRow, latestDate }) => {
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
          )}
        </div>

        {/* Right sidebar: Heatmap + Weekday/Hour charts + Longest reads + Score distribution */}
        <aside className="space-y-6 lg:col-span-3">
          <section className="rounded-2xl border border-white/[0.07] bg-[#111824] p-5">
            <ActivityCharts
              activities={activities}
              watchEvents={watchEvents}
              activityLoading={activityLoading}
              activityError={activityError}
              compact
            />
          </section>

          <section className="rounded-2xl border border-white/[0.07] bg-[#111824] p-5">
            <h2 className="font-display text-base font-semibold text-white">Leituras mais longas</h2>
            <div className="mt-3 space-y-2.5">
              {longestActiveReads.length ? (
                longestActiveReads.map(({ entry, days }) => {
                  const name = resolveMediaTitle(entry.media, aliases);
                  return (
                    <button
                      key={entry.media.id}
                      type="button"
                      onClick={() => onOpenManga(entry.media.id)}
                      className="flex w-full items-center gap-3 rounded-lg p-1.5 text-left transition hover:bg-white/[0.04]"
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

          <section className="rounded-2xl border border-white/[0.07] bg-[#111824] p-5">
            <ScoreHistogram
              scores={personalScoresList}
              totalCount={activeCollection.length}
              title="Notas pessoais"
              accent={scopeMode === 'anime' ? 'cyan' : 'gold'}
            />
          </section>
        </aside>
      </div>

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
