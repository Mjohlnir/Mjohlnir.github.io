import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import { X } from 'lucide-react';
import { AdminUsersView } from '@/src/components/AdminUsersView';
import { AnimeWorkspace } from '@/src/components/AnimeWorkspace';
import { AuthGate, PENDING_INVITE_STORAGE_KEY } from '@/src/components/AuthGate';
import BooksView from '@/src/components/BooksView';
import { BOOKS_UPDATED_EVENT, hydrateBooksStore, readBooksStore, type BookEntry } from '@/src/lib/books';
import { ComicsWorkspace } from '@/src/components/ComicsWorkspace';
import UpcomingReleasesView from '@/src/components/UpcomingReleasesView';
import { DataAuditView } from '@/src/components/DataAuditView';
import { DiscoverView } from '@/src/components/DiscoverView';
import { GlobalSearchBar } from '@/src/components/GlobalSearchBar';
import { GlobalTagResultsView } from '@/src/components/GlobalTagResultsView';
import { ImportView } from '@/src/components/ImportView';
import { MangaWorkspace } from '@/src/components/MangaWorkspace';
import { MediaDossier } from '@/src/components/MediaDossier';
import { MediaModal, type ModalTarget } from '@/src/components/MediaModal';
import PersonDossierModal, { type PersonDossierTarget } from '@/src/components/PersonDossierModal';
import StudioDossierModal, { type StudioDossierTarget } from '@/src/components/StudioDossierModal';
import { ProfileView } from '@/src/components/ProfileView';
import { RatingsRankingView } from '@/src/components/RatingsRankingView';
import { ReviewsHubView } from '@/src/components/ReviewsHubView';
import { SeriesMoviesWorkspace } from '@/src/components/SeriesMoviesWorkspace';
import { ShareProfileModal } from '@/src/components/ShareProfileModal';
import { DesktopContextBar, SidebarNav } from '@/src/components/SidebarNav';
import { StatsActivityView } from '@/src/components/StatsActivityView';
import { TrackingHubView } from '@/src/components/TrackingHubView';
import { WrappedView } from '@/src/components/WrappedView';
import { runAccountDataAudit } from '@/src/lib/analytics';
import {
  ANILIST_DAILY_TTL_MS,
  batchRefreshAnimeAirings,
  compactActivityForStorage,
  extractCachedStaffByMediaId,
  fetchAniListActivity,
  fetchOldestAniListActivityTimestamp,
  isActivityHistoryIncomplete,
  markAniListActivityAttempt,
  mergeAniListActivities,
  readCachedAniListActivities,
  readLastAniListActivityAttempt,
  shouldAutoFetchAniListActivities,
  writeCachedAniListActivities,
} from '@/src/lib/anilist';
import {
  batchImportReviewsCloud,
  clearPreferenceFingerprintCache,
  exportFullAccountBackup,
  fetchAtlasAccessProfile,
  fetchChapterReferencesFromEdge,
  fetchPublicSharedProfile,
  getPreference,
  getPreferencesBatch,
  importAniListFileToCloud,
  importCrunchyrollFileToCloud,
  importCrunchyrollRowsToCloud,
  importJellyfinRowsToCloud,
  importLetterboxdRowsToCloud,
  importPlexRowsToCloud,
  importStreamingRowsToCloud,
  loadActivityDateOverrides,
  loadAllAnimeSeriesMetadata,
  loadComicsLibrary,
  loadCriticalRatings,
  loadLibraryEntries,
  loadSyncedAnimeCoverCache,
  loadSyncedTmdbCoverCache,
  loadWatchEvents,
  redeemAtlasInvite,
  refreshMissingMangaStaffDetailed,
  refreshMissingMangaStaffInCloud,
  removeSingleLibraryEntry,
  removeWatchGroupFromCloud,
  resolveBannerPreference,
  restoreAccountBackup,
  saveActivityDateOverrides,
  saveAnimeSeriesMetadata,
  saveAniListUsername,
  saveBanner,
  saveBatchCriticalRatings,
  saveComicsLibrary,
  saveCriticalRating,
  saveSyncedAnimeCoverCache,
  saveSyncedTmdbCoverCache,
  setPreference,
  syncAniListActivitiesCloudFirst,
  syncAniListToCloud,
  syncMyAnimeListToCloud,
  updateLibraryEntryMediaStaffInCloud,
  uploadBannerFile,
} from '@/src/lib/cloud';
import {
  clearJellyfinSession,
  fetchJellyfinLibraries,
  fetchJellyfinPlayedItems,
  loadSavedJellyfinSession,
  mapJellyfinItemToWatchRow,
} from '@/src/lib/jellyfin';
import {
  convertLetterboxdRecordsToReviews,
  convertLetterboxdRecordsToWatchRows,
  parseLetterboxdCsvFiles,
} from '@/src/lib/letterboxd';
import {
  clearPlexSession,
  fetchPlexLibraries,
  fetchPlexPlayedItems,
  loadSavedPlexSession,
  mapPlexItemToWatchRow,
} from '@/src/lib/plex';
import { enrichMissingMangaChapters, mergeChapterReferences } from '@/src/lib/chapterLookup';
import { buildLocalReviewCatalog } from '@/src/lib/reviewCatalog';
import { normalizeReviewTitleKey } from '@/src/lib/reviews';
import {
  aggregateWatchGroupMeta,
  buildNonAnimeSeriesParentKeys,
  classifyWatchGroupKind,
  consolidateLooseEpisodeWatchGroups,
  getGroupLatestThumbnail,
  groupWatchEventsBySeries,
  isNonWorkNoiseTitle,
  isUnidentifiedWatchTitle,
  mergeAnimeCoverCaches,
  mergeWatchGroupsByResolvedIds,
  normalizeCriticalDimensions,
  readAnimeCoverCache,
  resolveMatchedAnimeEntryForGroup,
  resolveMediaTitle,
  resolveWatchGroupTitle,
  writeAnimeCoverCache,
} from '@/src/lib/mediaHelpers';
import { computeMangaProgress, publishedAnimeCount } from '@/src/lib/progress';
import { getSupabase } from '@/src/lib/supabase';
import {
  buildCandidateSummary,
  buildTmdbCoverCacheItem,
  fetchTmdbDossierCloud,
  mergeTmdbCoverCaches,
  readTmdbCoverCache,
  searchTmdbBestMatchWithFallback,
  TMDB_MATCHER_VERSION,
  writeTmdbCoverCache,
} from '@/src/lib/tmdb';
import {
  appendTmdbLog,
  formatTmdbDiagnosticLine,
  getTmdbLogSnapshot,
  recordTmdbGroupOutcome,
  setTmdbRunStats,
  setTmdbWorkerProgress,
  setTmdbWorkerStatus,
  type TmdbDiagnosticDetail,
} from '@/src/lib/tmdbLog';
import {
  clearAllWorkspaceViewStates,
  clearWorkspaceViewStatesForScope,
  getCurrentWindowScrollY,
  markPendingScrollRestore,
  readWorkspaceViewState,
  saveWorkspaceViewState,
  type ViewStateSection,
} from '@/src/lib/viewState';
import type {
  ActivityDateOverride,
  ActivityDateOverridesMap,
  ActivityItem,
  AniListMedia,
  AnimeCoverCacheItem,
  AnimeSeriesGroup,
  AnimeSeriesMetadata,
  AtlasSharedProfilePayload,
  AtlasUserPermissions,
  AtlasUserRole,
  BannerPreference,
  BannerScope,
  ChapterReference,
  ComicEntry,
  LibraryEntry,
  MainSection,
  ManualWatchEntriesMap,
  ManualWatchEntry,
  MediaType,
  TmdbCoverCacheItem,
  TmdbDossier,
  TmdbMediaType,
  TmdbSummaryItem,
  ToastMessage,
  WatchEvent,
  WatchMediaKind,
} from '@/src/types/atlas';

const CHAPTER_CACHE_KEY = 'atlas-chapter-lookup-v1';
const SIDEBAR_COLLAPSED_KEY = 'atlas-sidebar-collapsed-v1';

interface CloudActivitiesCache {
  username: string;
  fetchedAt: number;
  partial: boolean;
  oldestUserActivityAt?: number;
  windowRepairV2?: boolean;
  activities: ActivityItem[];
}

interface DossierHistoryEntry {
  kind?: 'dossier' | 'studio' | 'person' | 'section';
  target?: ModalTarget | null;
  scrollY: number;
  label: string;
  person?: PersonDossierTarget | null;
  studio?: StudioDossierTarget | null;
  pageStudio?: StudioDossierTarget | null;
  pagePerson?: PersonDossierTarget | null;
  section?: MainSection | null;
}

function isViewStateSection(
  value: MainSection | null | undefined,
): value is 'mangas' | 'animes' | 'series' | 'filmes' {
  return value === 'mangas' || value === 'animes' || value === 'series' || value === 'filmes';
}

function getDossierDisplayLabel(
  target: ModalTarget,
  metaMap: Record<string, AnimeSeriesMetadata>,
  animeCache: Record<string, AnimeCoverCacheItem>,
  aliasesMap: Record<string, string>,
): string {
  if (target.kind === 'crunchyroll') {
    return (
      resolveWatchGroupTitle(
        target.group,
        metaMap[target.group.id],
        null,
        animeCache[target.group.id],
        aliasesMap,
      ) ||
      target.group.title ||
      'obra anterior'
    );
  }
  if (target.kind === 'tmdb') {
    return target.preview?.title || 'obra anterior';
  }
  return resolveMediaTitle(target.entry.media, aliasesMap) || 'obra anterior';
}

const SECTION_META: Record<MainSection, { title: string; subtitle: string }> = {
  perfil: {
    title: 'Meu Perfil',
    subtitle: '',
  },
  acompanhamento: {
    title: 'Central de Acompanhamento',
    subtitle: 'Obras em andamento, capítulos pendentes e controle de fontes',
  },
  mangas: {
    title: 'Mangás',
    subtitle: 'Coleção completa com busca ampla, autoria e modos de visualização',
  },
  animes: {
    title: 'Animes',
    subtitle: 'Coleção AniList, Crunchyroll, Jellyfin e Plex integrados',
  },
  series: {
    title: 'Séries',
    subtitle: 'Séries e minisséries sincronizadas dos seus streamings',
  },
  filmes: {
    title: 'Filmes',
    subtitle: 'Filmes e especiais (não-anime) sincronizados dos seus streamings',
  },
  quadrinhos: {
    title: 'Quadrinhos',
    subtitle: 'Estante de HQs e graphic novels preparada para Comic Vine / Metron',
  },
  livros: {
    title: 'Livros',
    subtitle: 'Estante em grade/lista com capas, timer, notas e importação local',
  },
  lancamentos: {
    title: 'Próximos Lançamentos',
    subtitle: 'Temporadas, contagem regressiva e fila de estreias',
  },
  criticas: {
    title: 'Críticas',
    subtitle: 'Notas e análises da comunidade com comentários e menções @usuario',
  },
  ranking: {
    title: 'Avaliações e Ranking',
    subtitle: 'Notas críticas em 9 dimensões e comparações com o AniList',
  },
  estatisticas: {
    title: 'Atividades e Estatísticas',
    subtitle: 'Mapa de atividade real, sequências e distribuição histórica',
  },
  retrospectiva: {
    title: 'Retrospectiva Atlas',
    subtitle: 'Resumo mês a mês, obras destaque, autores e tempo estimado de leitura',
  },
  descobrir: {
    title: 'Descobrir Obras',
    subtitle: 'Recomendações personalizadas com afinidade explicada',
  },
  importar: {
    title: 'Importar e Backup',
    subtitle: 'Sincronização AniList, Crunchyroll, Jellyfin, Plex e restauração validada',
  },
  auditoria: {
    title: 'Auditoria de Dados',
    subtitle: 'Diagnóstico de consistência de progresso, autoria e metadados',
  },
  usuarios: {
    title: 'Usuários e Permissões',
    subtitle: 'Controle administrativo de perfis, status e acessos individuais',
  },
};

type StableTmdbClassifyCache = Record<
  string,
  {
    id?: number;
    mediaType?: string;
    title?: string | null;
    ptTitle?: string | null;
    originalTitle?: string | null;
    englishTitle?: string | null;
    genres?: string[];
    genreIds?: number[];
    originalLanguage?: string | null;
    originCountries?: string[];
  }
>;

function buildStableAnimeCacheForClassify(
  cache: Record<string, AnimeCoverCacheItem> = {},
): Record<string, AnimeCoverCacheItem> {
  const obj: Record<string, AnimeCoverCacheItem> = {};
  for (const [key, item] of Object.entries(cache)) {
    if (item && !item.unmatched && item.id && item.id > 0) {
      obj[key] = {
        url: null,
        id: item.id,
        ...(item.title ? { title: item.title } : {}),
        ...(item.format ? { format: item.format } : {}),
        ...(typeof item.matcherVersion === 'number' ? { matcherVersion: item.matcherVersion } : {}),
      };
    }
  }
  return obj;
}

function buildStableTmdbCacheForClassify(
  cache: Record<string, TmdbCoverCacheItem> = {},
): StableTmdbClassifyCache {
  const obj: StableTmdbClassifyCache = {};
  for (const [k, v] of Object.entries(cache)) {
    if (!v || v.unmatched) continue;
    const hasId = typeof v.id === 'number' && v.id > 0;
    const hasAnimMeta =
      ((Array.isArray(v.genres) && v.genres.length > 0) ||
        (Array.isArray(v.genreIds) && v.genreIds.length > 0)) &&
      Boolean(v.originalLanguage || (Array.isArray(v.originCountries) && v.originCountries.length));
    if (!hasId && !hasAnimMeta) continue;
    obj[k] = {
      ...(hasId ? { id: v.id } : {}),
      ...(v.mediaType === 'tv' || v.mediaType === 'movie' ? { mediaType: v.mediaType } : {}),
      ...(v.title ? { title: v.title } : {}),
      ...(v.ptTitle ? { ptTitle: v.ptTitle } : {}),
      ...(v.originalTitle ? { originalTitle: v.originalTitle } : {}),
      ...(v.englishTitle ? { englishTitle: v.englishTitle } : {}),
      ...(v.originalLanguage ? { originalLanguage: v.originalLanguage } : {}),
      ...(Array.isArray(v.originCountries) && v.originCountries.length
        ? { originCountries: v.originCountries }
        : {}),
      ...(Array.isArray(v.genres) && v.genres.length ? { genres: v.genres } : {}),
      ...(Array.isArray(v.genreIds) && v.genreIds.length ? { genreIds: v.genreIds } : {}),
    };
  }
  return obj;
}

function buildStableManualTmdbMeta(
  animeMetadata: Record<string, AnimeSeriesMetadata> = {},
): Record<string, { tmdbId?: number; anilistId?: number }> {
  const obj: Record<string, { tmdbId?: number; anilistId?: number }> = {};
  for (const [k, v] of Object.entries(animeMetadata)) {
    if (!v) continue;
    const hasTmdb = typeof v.tmdbId === 'number' && v.tmdbId > 0;
    const hasAniList = typeof v.anilistId === 'number' && v.anilistId > 0;
    if (hasTmdb || hasAniList) {
      obj[k] = {
        ...(hasTmdb ? { tmdbId: v.tmdbId } : {}),
        ...(hasAniList ? { anilistId: v.anilistId } : {}),
      };
    }
  }
  return obj;
}

function classifyCatalogWatchGroups(params: {
  groups: AnimeSeriesGroup[];
  animeEntries: LibraryEntry[];
  animeCoverCache: Record<string, AnimeCoverCacheItem>;
  tmdbCoverCache: StableTmdbClassifyCache;
  manualTmdbMeta: Record<string, { tmdbId?: number; anilistId?: number }>;
  aliases: Record<string, string>;
  categoryOverrides: Record<string, WatchMediaKind>;
}) {
  const mergedById = mergeWatchGroupsByResolvedIds(
    params.groups,
    params.tmdbCoverCache,
    params.animeCoverCache,
    params.manualTmdbMeta,
    params.animeEntries,
    params.aliases,
  );
  const mergedGroups = consolidateLooseEpisodeWatchGroups(
    mergedById,
    params.manualTmdbMeta,
    params.categoryOverrides,
  );
  const seriesParentKeys = buildNonAnimeSeriesParentKeys(
    mergedGroups,
    params.animeEntries,
    params.animeCoverCache,
    params.aliases,
    params.categoryOverrides,
    params.tmdbCoverCache,
    params.manualTmdbMeta,
  );
  const kindById: Record<string, WatchMediaKind> = {};
  const animeOnlyGroups: AnimeSeriesGroup[] = [];
  const seriesGroups: AnimeSeriesGroup[] = [];
  const movieGroups: AnimeSeriesGroup[] = [];

  for (const g of mergedGroups) {
    const kind = classifyWatchGroupKind(
      g,
      params.animeEntries,
      params.animeCoverCache,
      params.aliases,
      params.categoryOverrides,
      params.tmdbCoverCache,
      seriesParentKeys,
      params.manualTmdbMeta,
    );
    kindById[g.id] = kind;
    if (kind === 'series') seriesGroups.push(g);
    else if (kind === 'movie') movieGroups.push(g);
    else animeOnlyGroups.push(g);
  }

  const animeOnlyWatchEvents = animeOnlyGroups.flatMap((g) => g.rows);
  return { kindById, animeOnlyGroups, seriesGroups, movieGroups, animeOnlyWatchEvents, mergedGroups };
}

function countUnifiedAnimes(
  entries: LibraryEntry[],
  groups: AnimeSeriesGroup[],
  animeMetadata: Record<string, AnimeSeriesMetadata>,
  coverCache: Record<string, AnimeCoverCacheItem>,
  aliases: Record<string, string>,
): number {
  let unmatched = 0;
  for (const g of groups) {
    if (
      !resolveMatchedAnimeEntryForGroup(g, entries, aliases, animeMetadata[g.id], coverCache[g.id])
    ) {
      unmatched++;
    }
  }
  return entries.length + unmatched;
}

function readChapterCache(): Record<string, ChapterReference> {
  try {
    const raw = JSON.parse(localStorage.getItem(CHAPTER_CACHE_KEY) || '{}');
    return raw && typeof raw === 'object' ? raw : {};
  } catch {
    return {};
  }
}

function hasValidMediaStaff(media: AniListMedia | undefined): boolean {
  return Boolean(
    media?.staff?.edges?.some((edge) => Boolean(edge.role && edge.node?.name?.full)),
  );
}

function hydrateEntriesWithLocalStaff(
  entries: LibraryEntry[],
  acts: ActivityItem[],
): LibraryEntry[] {
  if (!entries.length) return entries;
  const staffMap = extractCachedStaffByMediaId();
  for (const act of acts) {
    const m = act?.media;
    if (!m?.id || !hasValidMediaStaff(m)) continue;
    const prev = staffMap.get(m.id);
    if (!prev || (m.staff!.edges!.length > (prev.edges?.length || 0))) {
      staffMap.set(m.id, m.staff!);
    }
  }
  if (!staffMap.size) return entries;
  let changed = false;
  const next = entries.map((entry) => {
    if (hasValidMediaStaff(entry.media)) return entry;
    const cachedStaff = staffMap.get(entry.media.id);
    if (!cachedStaff?.edges?.some((edge) => Boolean(edge.role && edge.node?.name?.full))) {
      return entry;
    }
    changed = true;
    return {
      ...entry,
      media: {
        ...entry.media,
        staff: cachedStaff,
      },
    };
  });
  return changed ? next : entries;
}

function downloadJsonFile(filename: string, payload: unknown) {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [authError, setAuthError] = useState('');
  const [user, setUser] = useState<User | null>(null);
  const [userRole, setUserRole] = useState<AtlasUserRole>('member');
  const [userPermissions, setUserPermissions] = useState<AtlasUserPermissions | null>(null);
  const [googleProviderToken, setGoogleProviderToken] = useState<string | null>(null);
  const [loadingAccount, setLoadingAccount] = useState(false);

  const [section, setSection] = useState<MainSection>('perfil');
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [syncing, setSyncing] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  // Profile quick-edit & share modals
  const [profileEditOpen, setProfileEditOpen] = useState(false);
  const [profileLayoutEditToken, setProfileLayoutEditToken] = useState(0);
  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [profileNameDraft, setProfileNameDraft] = useState('');
  const [savingProfileEdit, setSavingProfileEdit] = useState(false);

  // Public shared read-only profile mode (?share=<slug>)
  const [sharedSlug, setSharedSlug] = useState<string | null>(() => {
    try {
      const raw = new URLSearchParams(window.location.search).get('share');
      return raw && raw.trim() ? raw.trim() : null;
    } catch {
      return null;
    }
  });
  const [sharedProfile, setSharedProfile] = useState<AtlasSharedProfilePayload | null>(null);
  const [sharedLoading, setSharedLoading] = useState(false);
  const [sharedError, setSharedError] = useState<string | null>(null);
  const [sharedSection, setSharedSection] = useState<MainSection>('perfil');
  const [sharedDossierTarget, setSharedDossierTarget] = useState<ModalTarget | null>(null);
  const [sharedDossierHistoryStack, setSharedDossierHistoryStack] = useState<DossierHistoryEntry[]>([]);
  const [sharedDossierInitialScrollY, setSharedDossierInitialScrollY] = useState<number | null>(null);
  const [sharedTagFilter, setSharedTagFilter] = useState<string | null>(null);

  // Persistent account state
  const [username, setUsername] = useState('');
  const [mangaEntries, setMangaEntries] = useState<LibraryEntry[]>([]);
  const [animeEntries, setAnimeEntries] = useState<LibraryEntry[]>([]);
  const [animeLastSync, setAnimeLastSync] = useState<string | null>(null);
  const [watchEvents, setWatchEvents] = useState<WatchEvent[]>([]);
  const [comics, setComics] = useState<ComicEntry[]>([]);
  const [aliases, setAliases] = useState<Record<string, string>>({});
  const [chapterRefs, setChapterRefs] = useState<Record<string, number>>({});
  const [chapterSources, setChapterSources] = useState<Record<string, ChapterReference>>(readChapterCache);
  const [mangaRatings, setMangaRatings] = useState<Record<string, Record<string, number>>>({});
  const [animeRatings, setAnimeRatings] = useState<Record<string, Record<string, number>>>({});
  const [animeMetadata, setAnimeMetadata] = useState<Record<string, AnimeSeriesMetadata>>({});
  const [animeCoverCache, setAnimeCoverCache] = useState<Record<string, AnimeCoverCacheItem>>(readAnimeCoverCache);
  const [tmdbCoverCache, setTmdbCoverCache] = useState<Record<string, TmdbCoverCacheItem>>(readTmdbCoverCache);
  const [categoryOverrides, setCategoryOverrides] = useState<Record<string, WatchMediaKind>>({});
  const [activityDateOverrides, setActivityDateOverrides] = useState<ActivityDateOverridesMap>({});
  const [manualWatchEntries, setManualWatchEntries] = useState<ManualWatchEntriesMap>({});
  const [hiddenWatchGroupIds, setHiddenWatchGroupIds] = useState<string[]>([]);
  const [rejectedTmdbSuggestions, setRejectedTmdbSuggestions] = useState<Record<string, string[]>>({});
  const [banners, setBanners] = useState<Record<BannerScope, BannerPreference>>({
    profile: { mode: 'automatic' },
    mangas: { mode: 'automatic' },
    animes: { mode: 'automatic' },
    series: { mode: 'automatic' },
    filmes: { mode: 'automatic' },
    quadrinhos: { mode: 'automatic' },
    livros: { mode: 'automatic' },
  });

  // Feed & Active views
  const [activities, setActivities] = useState<ActivityItem[]>([]);
  const [activityLastSyncedAt, setActivityLastSyncedAt] = useState<number | null>(null);
  const [activityPartial, setActivityPartial] = useState(false);
  const [activityError, setActivityError] = useState('');
  const [activityLoading, setActivityLoading] = useState(false);
  const [syncStatusLabel, setSyncStatusLabel] = useState<string | null>(null);
  const [accountHydratedForUid, setAccountHydratedForUid] = useState('');
  const [modalTarget, setModalTarget] = useState<ModalTarget | null>(null);
  const [dossierTarget, setDossierTarget] = useState<ModalTarget | null>(null);
  const [dossierHistoryStack, setDossierHistoryStack] = useState<DossierHistoryEntry[]>([]);
  const [dossierInitialScrollY, setDossierInitialScrollY] = useState<number | null>(null);
  const [dossierInitialPerson, setDossierInitialPerson] = useState<PersonDossierTarget | null>(null);
  const [dossierInitialStudio, setDossierInitialStudio] = useState<StudioDossierTarget | null>(null);
  const [workspaceStudio, setWorkspaceStudio] = useState<StudioDossierTarget | null>(null);
  const [workspacePerson, setWorkspacePerson] = useState<PersonDossierTarget | null>(null);
  const [pendingComicId, setPendingComicId] = useState<string | null>(null);
  const [pendingBookId, setPendingBookId] = useState<string | null>(null);
  const [ownerBooks, setOwnerBooks] = useState<BookEntry[]>([]);
  const [globalTagFilter, setGlobalTagFilter] = useState<string | null>(null);

  useEffect(() => {
    const activeUid = user?.id;
    if (!activeUid) {
      setOwnerBooks([]);
      return;
    }
    let active = true;
    const syncBooks = () => {
      setOwnerBooks(readBooksStore(activeUid).books);
      void hydrateBooksStore(activeUid).then((hydrated) => {
        if (active) setOwnerBooks(hydrated.books);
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
  }, [user?.id]);

  const toastCounter = useRef(0);
  const loadedUserId = useRef('');
  const pendingPersonForNextBackRef = useRef<PersonDossierTarget | null>(null);
  const pendingStudioForNextBackRef = useRef<StudioDossierTarget | null>(null);
  const dossierOriginSectionRef = useRef<ViewStateSection | null>(null);
  const sharedDossierOriginSectionRef = useRef<ViewStateSection | null>(null);
  const prevSharedSlugRef = useRef<string | null>(null);
  const autoActivityAttemptedKey = useRef('');
  const autoStaffAttemptedKey = useRef('');
  const globalTmdbAttemptedRef = useRef<Set<string>>(new Set());
  const globalTmdbUnavailableRef = useRef(false);
  const mangaEntriesRef = useRef<LibraryEntry[]>([]);
  mangaEntriesRef.current = mangaEntries;
  const animeEntriesRef = useRef<LibraryEntry[]>([]);
  animeEntriesRef.current = animeEntries;
  const activitiesRef = useRef<ActivityItem[]>([]);
  activitiesRef.current = activities;
  const activityPartialRef = useRef(false);
  activityPartialRef.current = activityPartial;
  const oldestExpectedActivityAtRef = useRef<number>(0);
  const chapterLookupAbort = useRef<AbortController | null>(null);
  const chapterSourcesRef = useRef(chapterSources);
  chapterSourcesRef.current = chapterSources;
  const animeCoverCacheRef = useRef(animeCoverCache);
  animeCoverCacheRef.current = animeCoverCache;
  const tmdbCoverCacheRef = useRef(tmdbCoverCache);
  tmdbCoverCacheRef.current = tmdbCoverCache;
  const tmdbAuditCancelRef = useRef(false);
  const watchEventIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    watchEventIdsRef.current = new Set(watchEvents.map((w) => w.id));
  }, [watchEvents]);
  const coverSaveTimerRef = useRef<number | null>(null);
  const tmdbCoverSaveTimerRef = useRef<number | null>(null);
  const coverLocalWriteTimerRef = useRef<number | null>(null);
  const tmdbLocalWriteTimerRef = useRef<number | null>(null);
  const chapterLocalWriteTimerRef = useRef<number | null>(null);

  const scheduleWriteAnimeCoverLocal = useCallback(() => {
    if (coverLocalWriteTimerRef.current) return;
    coverLocalWriteTimerRef.current = window.setTimeout(() => {
      coverLocalWriteTimerRef.current = null;
      writeAnimeCoverCache(animeCoverCacheRef.current);
    }, 600);
  }, []);

  const scheduleWriteTmdbCoverLocal = useCallback(() => {
    if (tmdbLocalWriteTimerRef.current) return;
    tmdbLocalWriteTimerRef.current = window.setTimeout(() => {
      tmdbLocalWriteTimerRef.current = null;
      writeTmdbCoverCache(tmdbCoverCacheRef.current);
    }, 600);
  }, []);

  const scheduleWriteChapterLocal = useCallback(() => {
    if (chapterLocalWriteTimerRef.current) return;
    chapterLocalWriteTimerRef.current = window.setTimeout(() => {
      chapterLocalWriteTimerRef.current = null;
      try {
        localStorage.setItem(CHAPTER_CACHE_KEY, JSON.stringify(chapterSourcesRef.current));
      } catch {
        // ignore storage quota errors
      }
    }, 600);
  }, []);

  const handleUpdateAnimeCoverCache = useCallback(
    (patch: Record<string, AnimeCoverCacheItem>, options?: { flush?: boolean }) => {
      if (!patch || !Object.keys(patch).length) return;
      const prev = animeCoverCacheRef.current;
      const merged = mergeAnimeCoverCaches(prev, patch, { preferPatch: true });
      animeCoverCacheRef.current = merged;
      if (options?.flush) {
        if (coverLocalWriteTimerRef.current) {
          window.clearTimeout(coverLocalWriteTimerRef.current);
          coverLocalWriteTimerRef.current = null;
        }
        writeAnimeCoverCache(merged);
      } else {
        scheduleWriteAnimeCoverLocal();
      }
      setAnimeCoverCache(merged);
      if (user?.id) {
        if (coverSaveTimerRef.current) {
          window.clearTimeout(coverSaveTimerRef.current);
          coverSaveTimerRef.current = null;
        }
        const uid = user.id;
        if (options?.flush) {
          void saveSyncedAnimeCoverCache(uid, animeCoverCacheRef.current).catch(() => {});
        } else {
          coverSaveTimerRef.current = window.setTimeout(() => {
            coverSaveTimerRef.current = null;
            void saveSyncedAnimeCoverCache(uid, animeCoverCacheRef.current).catch(() => {});
          }, 15000);
        }
      }
    },
    [user?.id, scheduleWriteAnimeCoverLocal],
  );

  const handleUpdateTmdbCoverCache = useCallback(
    (patch: Record<string, TmdbCoverCacheItem>, options?: { flush?: boolean }) => {
      if (!patch || !Object.keys(patch).length) return;
      const prev = tmdbCoverCacheRef.current;
      const merged = mergeTmdbCoverCaches(prev, patch, { preferPatch: true });
      tmdbCoverCacheRef.current = merged;
      if (options?.flush) {
        if (tmdbLocalWriteTimerRef.current) {
          window.clearTimeout(tmdbLocalWriteTimerRef.current);
          tmdbLocalWriteTimerRef.current = null;
        }
        writeTmdbCoverCache(merged);
      } else {
        scheduleWriteTmdbCoverLocal();
      }
      setTmdbCoverCache(merged);
      if (user?.id) {
        if (tmdbCoverSaveTimerRef.current) {
          window.clearTimeout(tmdbCoverSaveTimerRef.current);
          tmdbCoverSaveTimerRef.current = null;
        }
        const uid = user.id;
        if (options?.flush) {
          void saveSyncedTmdbCoverCache(uid, tmdbCoverCacheRef.current).catch(() => {});
        } else {
          tmdbCoverSaveTimerRef.current = window.setTimeout(() => {
            tmdbCoverSaveTimerRef.current = null;
            void saveSyncedTmdbCoverCache(uid, tmdbCoverCacheRef.current).catch(() => {});
          }, 15000);
        }
      }
    },
    [user?.id, scheduleWriteTmdbCoverLocal],
  );

  const handleHydrateStaff = useCallback(
    (
      mediaType: 'MANGA' | 'ANIME',
      anilistId: number,
      staff: NonNullable<AniListMedia['staff']>,
    ) => {
      const newCount = staff.edges?.length || 0;
      if (!newCount) return;
      const patchList = (list: LibraryEntry[]) => {
        let changed = false;
        const next = list.map((entry) => {
          if (entry.media.id !== anilistId) return entry;
          const existingCount = entry.media.staff?.edges?.length || 0;
          if (existingCount >= newCount) return entry;
          changed = true;
          return { ...entry, media: { ...entry.media, staff } };
        });
        return changed ? next : list;
      };
      if (mediaType === 'MANGA') {
        const foundEntry = mangaEntriesRef.current.find(
          (entry) => entry.media.id === anilistId,
        );
        const existingCount = foundEntry?.media.staff?.edges?.length || 0;
        if (newCount > existingCount) {
          setMangaEntries(patchList);
          if (foundEntry && user) {
            void updateLibraryEntryMediaStaffInCloud(user.id, foundEntry, staff).catch(
              () => {},
            );
          }
        }
      } else {
        const foundEntry = animeEntriesRef.current.find(
          (entry) => entry.media.id === anilistId,
        );
        const existingCount = foundEntry?.media.staff?.edges?.length || 0;
        if (newCount > existingCount) {
          setAnimeEntries(patchList);
          if (foundEntry && user) {
            void updateLibraryEntryMediaStaffInCloud(user.id, foundEntry, staff).catch(
              () => {},
            );
          }
        }
      }
    },
    [user],
  );

  const pushToast = useCallback((text: string, tone: ToastMessage['tone'] = 'info') => {
    const id = ++toastCounter.current;
    setToasts((prev) => [...prev.slice(-2), { id, text, tone }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 5500);
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(SIDEBAR_COLLAPSED_KEY, sidebarCollapsed ? '1' : '0');
    } catch {
      // ignore
    }
  }, [sidebarCollapsed]);

  const hiddenWatchGroupSet = useMemo(() => new Set(hiddenWatchGroupIds), [hiddenWatchGroupIds]);
  const animeGroups = useMemo(
    () => groupWatchEventsBySeries(watchEvents).filter((g) => !hiddenWatchGroupSet.has(g.id)),
    [watchEvents, hiddenWatchGroupSet],
  );

  const animeMatchedCacheSig = useMemo(() => {
    const entries: string[] = [];
    for (const [key, item] of Object.entries(animeCoverCache)) {
      if (item && !item.unmatched && item.id) {
        entries.push(`${key}\t${item.id}\t${item.format || ''}\t${item.title || ''}`);
      }
    }
    if (!entries.length) return '';
    entries.sort();
    return entries.join('\n');
  }, [animeCoverCache]);

  const stableAnimeCoverCacheForClassify = useMemo(() => {
    const obj: Record<string, AnimeCoverCacheItem> = {};
    if (!animeMatchedCacheSig) return obj;
    for (const line of animeMatchedCacheSig.split('\n')) {
      const [key, idStr, format, ...titleParts] = line.split('\t');
      const id = Number(idStr);
      const title = titleParts.join('\t');
      if (key && id > 0) {
        obj[key] = {
          url: null,
          id,
          ...(format ? { format } : {}),
          ...(title ? { title } : {}),
        };
      }
    }
    return obj;
  }, [animeMatchedCacheSig]);

  const tmdbMatchedCacheSig = useMemo(() => {
    const entries: string[] = [];
    for (const [k, v] of Object.entries(tmdbCoverCache)) {
      if (!v || v.unmatched) continue;
      const hasId = typeof v.id === 'number' && v.id > 0;
      const hasAnimMeta =
        ((Array.isArray(v.genres) && v.genres.length > 0) ||
          (Array.isArray(v.genreIds) && v.genreIds.length > 0)) &&
        Boolean(v.originalLanguage || (Array.isArray(v.originCountries) && v.originCountries.length));
      if (!hasId && !hasAnimMeta) continue;
      const mType = v.mediaType === 'tv' ? 'tv' : v.mediaType === 'movie' ? 'movie' : '';
      const lang = v.originalLanguage || '';
      const countries = (v.originCountries || []).join(',');
      const genres = (v.genres || []).join(',');
      const genreIds = (v.genreIds || []).join(',');
      const tTitle = String(v.title || '').replace(/[\t\n]/g, ' ');
      const tPt = String(v.ptTitle || '').replace(/[\t\n]/g, ' ');
      const tOrig = String(v.originalTitle || '').replace(/[\t\n]/g, ' ');
      const tEng = String(v.englishTitle || '').replace(/[\t\n]/g, ' ');
      entries.push(`${k}\t${mType}\t${hasId ? v.id : 0}\t${lang}\t${countries}\t${genres}\t${genreIds}\t${tTitle}\t${tPt}\t${tOrig}\t${tEng}`);
    }
    entries.sort();
    return entries.join('\n');
  }, [tmdbCoverCache]);

  const stableTmdbCoverCacheForMerge = useMemo(() => {
    const obj: StableTmdbClassifyCache = {};
    if (!tmdbMatchedCacheSig) return obj;
    for (const entry of tmdbMatchedCacheSig.split('\n')) {
      const [key, mediaType, idStr, lang, countriesStr, genresStr, genreIdsStr, tTitle, tPt, tOrig, tEng] = entry.split('\t');
      if (!key) continue;
      const id = Number(idStr);
      const parsedGenreIds = genreIdsStr
        ? genreIdsStr.split(',').map((n) => Number(n)).filter((n) => Number.isFinite(n) && n > 0)
        : [];
      obj[key] = {
        ...(id > 0 ? { id } : {}),
        ...(mediaType ? { mediaType } : {}),
        ...(tTitle ? { title: tTitle } : {}),
        ...(tPt ? { ptTitle: tPt } : {}),
        ...(tOrig ? { originalTitle: tOrig } : {}),
        ...(tEng ? { englishTitle: tEng } : {}),
        ...(lang ? { originalLanguage: lang } : {}),
        ...(countriesStr ? { originCountries: countriesStr.split(',').filter(Boolean) } : {}),
        ...(genresStr ? { genres: genresStr.split(',').filter(Boolean) } : {}),
        ...(parsedGenreIds.length > 0 ? { genreIds: parsedGenreIds } : {}),
      };
    }
    return obj;
  }, [tmdbMatchedCacheSig]);

  const manualTmdbIdsSig = useMemo(() => {
    const entries: string[] = [];
    for (const [k, v] of Object.entries(animeMetadata || {})) {
      if (!v) continue;
      const tmdbId = typeof v.tmdbId === 'number' && v.tmdbId > 0 ? v.tmdbId : 0;
      const anilistId = typeof v.anilistId === 'number' && v.anilistId > 0 ? v.anilistId : 0;
      if (tmdbId > 0 || anilistId > 0) {
        entries.push(`${k}\t${tmdbId}\t${anilistId}`);
      }
    }
    entries.sort();
    return entries.join('\n');
  }, [animeMetadata]);

  const stableManualTmdbMeta = useMemo(() => {
    const obj: Record<string, { tmdbId?: number; anilistId?: number }> = {};
    if (!manualTmdbIdsSig) return obj;
    for (const line of manualTmdbIdsSig.split('\n')) {
      const [key, tmdbStr, aniStr] = line.split('\t');
      if (!key) continue;
      const tmdbId = Number(tmdbStr);
      const anilistId = Number(aniStr);
      if (tmdbId > 0 || anilistId > 0) {
        obj[key] = {
          ...(tmdbId > 0 ? { tmdbId } : {}),
          ...(anilistId > 0 ? { anilistId } : {}),
        };
      }
    }
    return obj;
  }, [manualTmdbIdsSig]);

  const watchGroupClassification = useMemo(
    () =>
      classifyCatalogWatchGroups({
        groups: animeGroups,
        animeEntries,
        animeCoverCache: stableAnimeCoverCacheForClassify,
        tmdbCoverCache: stableTmdbCoverCacheForMerge,
        manualTmdbMeta: stableManualTmdbMeta,
        aliases,
        categoryOverrides,
      }),
    [
      animeGroups,
      animeEntries,
      stableTmdbCoverCacheForMerge,
      stableAnimeCoverCacheForClassify,
      stableManualTmdbMeta,
      aliases,
      categoryOverrides,
    ],
  );

  const animeSeriesEntries = useMemo(
    () => animeEntries.filter((e) => e.media.format !== 'MOVIE'),
    [animeEntries],
  );
  const animeMovieEntries = useMemo(
    () => animeEntries.filter((e) => e.media.format === 'MOVIE'),
    [animeEntries],
  );

  const ownerUnifiedAnimeCount = useMemo(
    () =>
      countUnifiedAnimes(
        animeSeriesEntries,
        watchGroupClassification.animeOnlyGroups,
        animeMetadata,
        animeCoverCache,
        aliases,
      ),
    [animeSeriesEntries, watchGroupClassification.animeOnlyGroups, animeMetadata, animeCoverCache, aliases],
  );

  const providerCounts = useMemo(() => {
    let crunchyroll = 0;
    let jellyfin = 0;
    let plex = 0;
    let netflix = 0;
    let primevideo = 0;
    let disneyplus = 0;
    let max = 0;
    for (const w of watchEvents) {
      const p = w.provider || 'crunchyroll';
      if (p === 'crunchyroll') crunchyroll++;
      else if (p === 'jellyfin') jellyfin++;
      else if (p === 'plex') plex++;
      else if (p === 'netflix') netflix++;
      else if (p === 'primevideo') primevideo++;
      else if (p === 'disneyplus') disneyplus++;
      else if (p === 'max') max++;
    }
    return {
      crunchyroll,
      jellyfin,
      plex,
      streaming: { netflix, primevideo, disneyplus, max },
    };
  }, [watchEvents]);
  const existingCrunchyrollCount = providerCounts.crunchyroll;
  const existingJellyfinCount = providerCounts.jellyfin;
  const existingPlexCount = providerCounts.plex;
  const existingStreamingCounts = providerCounts.streaming;

  const ongoingPendingCount = useMemo(() => {
    let count = 0;
    for (const e of mangaEntries) {
      if (e.status !== 'CURRENT' && e.status !== 'REPEATING') continue;
      const p = computeMangaProgress(e, chapterRefs[String(e.media.id)], chapterSources[String(e.media.id)]);
      if ((p.pendingOriginal ?? 0) > 0 || (p.pendingTranslated ?? 0) > 0) count++;
    }
    return count;
  }, [mangaEntries, chapterRefs, chapterSources]);

  const missingMangaStaffCount = useMemo(
    () => mangaEntries.filter((e) => !hasValidMediaStaff(e.media)).length,
    [mangaEntries],
  );

  // Compute admin audit immediately only on the auditoria tab; otherwise run lazily when idle
  const [deferredAuditIssues, setDeferredAuditIssues] = useState<ReturnType<typeof runAccountDataAudit>>([]);
  const immediateAuditIssues = useMemo(
    () =>
      userRole === 'admin' && section === 'auditoria'
        ? runAccountDataAudit({
            mangaEntries,
            animeEntries,
            animeGroups: watchGroupClassification.animeOnlyGroups,
            animeMetadata,
            animeCoverCache,
            aliases,
            chapterRefs,
            chapterSources,
            mangaRatings,
            animeRatings,
          })
        : null,
    [
      userRole,
      section,
      mangaEntries,
      animeEntries,
      watchGroupClassification.animeOnlyGroups,
      animeMetadata,
      animeCoverCache,
      aliases,
      chapterRefs,
      chapterSources,
      mangaRatings,
      animeRatings,
    ],
  );

  useEffect(() => {
    if (userRole !== 'admin') {
      setDeferredAuditIssues([]);
      return;
    }
    if (section === 'auditoria') {
      if (immediateAuditIssues) setDeferredAuditIssues(immediateAuditIssues);
      return;
    }
    const run = () => {
      setDeferredAuditIssues(
        runAccountDataAudit({
          mangaEntries,
          animeEntries,
          animeGroups: watchGroupClassification.animeOnlyGroups,
          animeMetadata,
          animeCoverCache,
          aliases,
          chapterRefs,
          chapterSources,
          mangaRatings,
          animeRatings,
        }),
      );
    };
    const w = window as unknown as {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof w.requestIdleCallback === 'function') {
      const id = w.requestIdleCallback(run, { timeout: 1500 });
      return () => w.cancelIdleCallback?.(id);
    }
    const timer = window.setTimeout(run, 800);
    return () => window.clearTimeout(timer);
  }, [
    userRole,
    section,
    immediateAuditIssues,
    mangaEntries,
    animeEntries,
    watchGroupClassification.animeOnlyGroups,
    animeMetadata,
    animeCoverCache,
    aliases,
    chapterRefs,
    chapterSources,
    mangaRatings,
    animeRatings,
  ]);

  const auditIssues = immediateAuditIssues ?? deferredAuditIssues;

  const loadAccountData = useCallback(
    async (uid: string) => {
      setLoadingAccount(true);
      try {
        // Phase 1: Critical path — batch lightweight prefs into 1 single roundtrip
        const [lightPrefs, lib, watch, ratings, animeMeta, savedComics, savedDateOverrides] = await Promise.all([
          getPreferencesBatch(uid, [
            'anilist_username',
            'aliases',
            'chapter_refs',
            'media_category_overrides',
            'tmdb_review_rejections',
            'manual_watch_entries',
            'hidden_watch_group_ids',
            'profile_banner',
            'mangas_banner',
            'animes_banner',
            'series_banner',
            'filmes_banner',
          ]).catch(() => ({} as Record<string, unknown>)),
          loadLibraryEntries(uid),
          loadWatchEvents(uid),
          loadCriticalRatings(uid),
          loadAllAnimeSeriesMetadata(uid),
          loadComicsLibrary(uid).catch(() => [] as ComicEntry[]),
          loadActivityDateOverrides(uid).catch(() => ({} as ActivityDateOverridesMap)),
        ]);

        const rawSavedName = lightPrefs.anilist_username as string | { name?: string } | undefined;
        const savedName =
          typeof rawSavedName === 'string'
            ? rawSavedName.trim()
            : typeof rawSavedName?.name === 'string'
              ? rawSavedName.name.trim()
              : '';
        const savedAliases = (lightPrefs.aliases as Record<string, string>) || {};
        const savedChapterRefs = (lightPrefs.chapter_refs as Record<string, number>) || {};
        const savedCategoryOverrides =
          (lightPrefs.media_category_overrides as Record<string, WatchMediaKind>) || {};
        const rawRejectedTmdb = lightPrefs.tmdb_review_rejections;
        const savedRejectedTmdb: Record<string, string[]> = {};
        if (rawRejectedTmdb && typeof rawRejectedTmdb === 'object' && !Array.isArray(rawRejectedTmdb)) {
          for (const [k, v] of Object.entries(rawRejectedTmdb as Record<string, unknown>)) {
            if (Array.isArray(v)) {
              const cleaned = v.filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
              if (cleaned.length > 0) savedRejectedTmdb[k] = [...new Set(cleaned)].slice(0, 30);
            }
          }
        }

        const rawManualWatch = lightPrefs.manual_watch_entries;
        const savedManualWatch: ManualWatchEntriesMap =
          rawManualWatch && typeof rawManualWatch === 'object' && !Array.isArray(rawManualWatch)
            ? (rawManualWatch as ManualWatchEntriesMap)
            : {};

        const rawBanners: Record<BannerScope, BannerPreference> = {
          profile: (lightPrefs.profile_banner as BannerPreference) || { mode: 'automatic' },
          mangas: (lightPrefs.mangas_banner as BannerPreference) || { mode: 'automatic' },
          animes: (lightPrefs.animes_banner as BannerPreference) || { mode: 'automatic' },
          series: (lightPrefs.series_banner as BannerPreference) || { mode: 'automatic' },
          filmes: (lightPrefs.filmes_banner as BannerPreference) || { mode: 'automatic' },
          quadrinhos: (lightPrefs.quadrinhos_banner as BannerPreference) || { mode: 'automatic' },
          livros: (lightPrefs.livros_banner as BannerPreference) || { mode: 'automatic' },
        };

        // Hydrate activities immediately from localStorage cache so Profile/Stats render right away
        const localActCache = savedName ? readCachedAniListActivities(savedName) : null;
        const localActivities = localActCache?.activities || [];
        if (savedName) {
          if (localActCache?.oldestUserActivityAt && localActCache.oldestUserActivityAt > 0) {
            oldestExpectedActivityAtRef.current = localActCache.oldestUserActivityAt;
          }
          setActivities(localActivities);
          setActivityLastSyncedAt(localActCache?.fetchedAt || null);
          setActivityPartial(
            isActivityHistoryIncomplete(
              localActivities,
              localActCache?.oldestUserActivityAt || 0,
              Boolean(localActCache?.partial),
            ),
          );
        } else {
          setActivities([]);
          setActivityLastSyncedAt(null);
          setActivityPartial(false);
        }

        const hydratedMangas = hydrateEntriesWithLocalStaff(lib.mangas, localActivities);
        setUsername(savedName);
        setMangaEntries(hydratedMangas);
        setAnimeEntries(lib.animes);
        setAnimeLastSync(lib.animeLastSync);
        setWatchEvents(watch);
        watchEventIdsRef.current = new Set(watch.map((w) => w.id));
        setAliases(savedAliases);
        setChapterRefs(savedChapterRefs);
        setCategoryOverrides(savedCategoryOverrides);
        setMangaRatings(ratings.manga);
        setAnimeRatings(ratings.anime);
        setAnimeMetadata(animeMeta);
        setComics(savedComics);
        setActivityDateOverrides(savedDateOverrides);
        const rawHiddenGroups = lightPrefs.hidden_watch_group_ids;
        const savedHiddenGroups: string[] = Array.isArray(rawHiddenGroups)
          ? [...new Set(rawHiddenGroups.filter((x): x is string => typeof x === 'string' && x.trim().length > 0))]
          : [];
        setManualWatchEntries(savedManualWatch);
        setHiddenWatchGroupIds(savedHiddenGroups);
        setRejectedTmdbSuggestions(savedRejectedTmdb);
        setBanners(rawBanners);

        if (!lib.mangas.length && !lib.animes.length && !watch.length) {
          setSection('importar');
        }

        // Unlock the UI immediately after critical data arrives
        setAccountHydratedForUid(uid);
        setLoadingAccount(false);

        // Phase 2: Non-blocking background sync of heavy caches, signed banner URLs & lookups
        const hasUploadBanner = (Object.keys(rawBanners) as BannerScope[]).some(
          (k) => rawBanners[k]?.mode === 'upload' && rawBanners[k]?.path,
        );
        if (hasUploadBanner) {
          void Promise.all(
            (Object.keys(rawBanners) as BannerScope[]).map(async (scope) => [
              scope,
              await resolveBannerPreference(rawBanners[scope]),
            ] as const),
          )
            .then((resolved) => {
              if (loadedUserId.current !== uid) return;
              setBanners((prev) => ({
                ...prev,
                ...Object.fromEntries(resolved),
              }));
            })
            .catch(() => {});
        }

        let pendingCloudSaveTimer: number | null = null;
        const scheduleCloudChapterSave = () => {
          if (pendingCloudSaveTimer) return;
          pendingCloudSaveTimer = window.setTimeout(() => {
            pendingCloudSaveTimer = null;
            void setPreference(uid, 'chapter_sources_cache', chapterSourcesRef.current).catch(
              () => {},
            );
          }, 4000);
        };

        const applyChapterPatch = (patch: Record<string, ChapterReference>, persistCloud = false) => {
          if (!Object.keys(patch).length) return;
          const nextLocal = mergeChapterReferences(chapterSourcesRef.current, patch);
          chapterSourcesRef.current = nextLocal;
          scheduleWriteChapterLocal();
          setChapterSources(nextLocal);
          if (persistCloud) scheduleCloudChapterSave();
        };

        // Load heavy caches in parallel without blocking initial render
        void Promise.all([
          loadSyncedAnimeCoverCache(uid).catch(() => ({} as Record<string, AnimeCoverCacheItem>)),
          loadSyncedTmdbCoverCache(uid).catch(() => ({} as Record<string, TmdbCoverCacheItem>)),
          getPreference<Record<string, ChapterReference>>(uid, 'chapter_sources_cache', {}).catch(
            () => ({} as Record<string, ChapterReference>),
          ),
          savedName
            ? getPreference<CloudActivitiesCache | null>(
                uid,
                'anilist_activities_cache',
                null,
              ).catch(() => null)
            : Promise.resolve(null),
        ])
          .then(([savedCoverCache, savedTmdbCoverCache, savedChapterSources, savedActivitiesCache]) => {
            if (loadedUserId.current !== uid) return;

            const mergedCovers = mergeAnimeCoverCaches(
              animeCoverCacheRef.current,
              savedCoverCache,
            );
            const prevCoverCount = Object.keys(animeCoverCacheRef.current).length;
            const mergedCoverCount = Object.keys(mergedCovers).length;
            if (mergedCoverCount !== prevCoverCount || Object.keys(savedCoverCache).length > 0) {
              animeCoverCacheRef.current = mergedCovers;
              scheduleWriteAnimeCoverLocal();
              setAnimeCoverCache(mergedCovers);
            }
            const computeAnimeCacheQuality = (map: Record<string, AnimeCoverCacheItem>) => {
              let score = 0;
              for (const v of Object.values(map)) {
                if (!v || v.unmatched) continue;
                if (v.id && v.id > 0) score += 2;
                if (v.url) score += 1;
                if (v.seriesEpisodes && v.seriesEpisodes > 0) score += 3;
                if (v.episodes && v.episodes > 0) score += 1;
              }
              return score;
            };
            const mergedCoverQuality = computeAnimeCacheQuality(mergedCovers);
            const savedCoverQuality = computeAnimeCacheQuality(savedCoverCache);
            if (
              mergedCoverCount > Object.keys(savedCoverCache).length ||
              mergedCoverQuality > savedCoverQuality
            ) {
              void saveSyncedAnimeCoverCache(uid, mergedCovers).catch(() => {});
            }

            const mergedTmdbCovers = mergeTmdbCoverCaches(
              tmdbCoverCacheRef.current,
              savedTmdbCoverCache,
            );
            const prevTmdbCount = Object.keys(tmdbCoverCacheRef.current).length;
            const mergedTmdbCount = Object.keys(mergedTmdbCovers).length;
            if (mergedTmdbCount !== prevTmdbCount || Object.keys(savedTmdbCoverCache).length > 0) {
              tmdbCoverCacheRef.current = mergedTmdbCovers;
              scheduleWriteTmdbCoverLocal();
              setTmdbCoverCache(mergedTmdbCovers);
            }
            const isPersistableTmdb = (v?: TmdbCoverCacheItem) =>
              Boolean(v && !v.unmatched && (Boolean(v.id && v.id > 0) || Boolean(v.url)));
            const computeTmdbCacheQuality = (map: Record<string, TmdbCoverCacheItem>) => {
              let score = 0;
              for (const v of Object.values(map)) {
                if (!isPersistableTmdb(v)) continue;
                if (v.id && v.id > 0) score += 2;
                if (v.url) score += 1;
                if (Array.isArray(v.genres) && v.genres.length > 0) score += 1;
                if (v.originalLanguage) score += 1;
                if (Array.isArray(v.originCountries) && v.originCountries.length > 0) score += 1;
              }
              return score;
            };
            const savedPersistableTmdbCount = Object.values(savedTmdbCoverCache).filter(
              isPersistableTmdb,
            ).length;
            const mergedPersistableTmdbCount = Object.values(mergedTmdbCovers).filter(
              isPersistableTmdb,
            ).length;
            if (
              mergedPersistableTmdbCount > savedPersistableTmdbCount ||
              computeTmdbCacheQuality(mergedTmdbCovers) > computeTmdbCacheQuality(savedTmdbCoverCache)
            ) {
              void saveSyncedTmdbCoverCache(uid, mergedTmdbCovers).catch(() => {});
            }

            if (savedChapterSources && Object.keys(savedChapterSources).length > 0) {
              applyChapterPatch(savedChapterSources, false);
            }

            if (savedName) {
              const cloudMatchesUser = Boolean(
                savedActivitiesCache &&
                  Array.isArray(savedActivitiesCache.activities) &&
                  savedActivitiesCache.username?.trim().toLowerCase() ===
                    savedName.trim().toLowerCase(),
              );
              if (cloudMatchesUser) {
                const cloudActs = savedActivitiesCache!.activities;
                const cloudNewer =
                  cloudActs.length > localActivities.length ||
                  Number(savedActivitiesCache?.fetchedAt || 0) > (localActCache?.fetchedAt || 0);
                if (cloudNewer) {
                  const mergedActivities = mergeAniListActivities(localActivities, cloudActs);
                  const cachedFetchedAt = Math.max(
                    localActCache?.fetchedAt || 0,
                    Number(savedActivitiesCache?.fetchedAt || 0),
                  );
                  const knownOldestAt = Math.max(
                    localActCache?.oldestUserActivityAt || 0,
                    Number(savedActivitiesCache?.oldestUserActivityAt || 0),
                  );
                  if (knownOldestAt > 0) {
                    oldestExpectedActivityAtRef.current = knownOldestAt;
                  }
                  const localComplete = Boolean(
                    localActCache && !localActCache.partial && localActCache.activities.length > 0,
                  );
                  const cloudComplete = Boolean(
                    !savedActivitiesCache?.partial && cloudActs.length > 0,
                  );
                  const isPartial = isActivityHistoryIncomplete(
                    mergedActivities,
                    knownOldestAt,
                    mergedActivities.length > 0 && !localComplete && !cloudComplete,
                  );
                  setActivities(mergedActivities);
                  setActivityLastSyncedAt(cachedFetchedAt || null);
                  setActivityPartial(isPartial);
                  setMangaEntries((prev) => hydrateEntriesWithLocalStaff(prev, mergedActivities));
                  writeCachedAniListActivities(savedName, {
                    activities: mergedActivities,
                    fetchedAt: cachedFetchedAt || Date.now(),
                    partial: isPartial,
                    oldestUserActivityAt: knownOldestAt || undefined,
                  });
                }
              }

              if (!oldestExpectedActivityAtRef.current) {
                void fetchOldestAniListActivityTimestamp(savedName)
                  .then((oldestTs) => {
                    if (!oldestTs || loadedUserId.current !== uid) return;
                    oldestExpectedActivityAtRef.current = oldestTs;
                    const currentActs = activitiesRef.current;
                    if (isActivityHistoryIncomplete(currentActs, oldestTs, false)) {
                      setActivityPartial(true);
                      writeCachedAniListActivities(savedName, {
                        activities: currentActs,
                        fetchedAt: Date.now(),
                        partial: true,
                        oldestUserActivityAt: oldestTs,
                      });
                    }
                  })
                  .catch(() => {});
              }
            }
          })
          .catch(() => {});

        chapterLookupAbort.current?.abort();
        const controller = new AbortController();
        chapterLookupAbort.current = controller;

        void fetchChapterReferencesFromEdge()
          .then((res) => {
            applyChapterPatch(res.references, false);
            return res.pending;
          })
          .catch(() => lib.mangas.length)
          .then((remainingPending) => {
            if (controller.signal.aborted || remainingPending === 0) return;
            return enrichMissingMangaChapters(
              lib.mangas,
              chapterSourcesRef.current,
              savedChapterRefs,
              savedAliases,
              (patch) => applyChapterPatch(patch, true),
              { maxItems: 120, signal: controller.signal },
            ).then((res) => {
              if (pendingCloudSaveTimer) {
                window.clearTimeout(pendingCloudSaveTimer);
                pendingCloudSaveTimer = null;
              }
              if (res.updated > 0 && !controller.signal.aborted) {
                void setPreference(uid, 'chapter_sources_cache', chapterSourcesRef.current).catch(
                  () => {},
                );
              }
            });
          })
          .catch(() => {});

        const linkedIds = Object.values(animeMeta)
          .filter((v) => v?.confirmed && Number.isSafeInteger(v.anilistId))
          .map((v) => v.anilistId!);
        if (linkedIds.length) {
          void batchRefreshAnimeAirings([...new Set(linkedIds)])
            .then((mediaMap) => {
              setAnimeMetadata((prev) => {
                let changed = false;
                const next = { ...prev };
                for (const [seriesId, meta] of Object.entries(prev)) {
                  if (!meta.confirmed || !meta.anilistId) continue;
                  const published = publishedAnimeCount(mediaMap.get(meta.anilistId));
                  if (published !== null && published !== meta.episodes) {
                    next[seriesId] = { ...meta, episodes: published };
                    changed = true;
                  }
                }
                return changed ? next : prev;
              });
            })
            .catch(() => {});
        }
      } catch (err) {
        pushToast(
          `Falha ao carregar a conta: ${err instanceof Error ? err.message : 'erro inesperado'}`,
          'error',
        );
        setAccountHydratedForUid(uid);
        setLoadingAccount(false);
      }
    },
    [pushToast, scheduleWriteAnimeCoverLocal, scheduleWriteTmdbCoverLocal, scheduleWriteChapterLocal],
  );

  // Auth lifecycle + role & invite redemption
  useEffect(() => {
    const db = getSupabase();
    const params = new URLSearchParams(window.location.search);
    const errParam = params.get('error_description') || params.get('error');
    const inviteParam = params.get('invite')?.trim().toUpperCase() || '';
    if (/^[A-Z0-9-]{6,32}$/.test(inviteParam)) {
      try {
        sessionStorage.setItem(PENDING_INVITE_STORAGE_KEY, inviteParam);
      } catch {
        // ignore
      }
    }
    if (errParam) {
      const friendly =
        /access_denied|not completed the google verification|fase de testes/i.test(errParam)
          ? 'Acesso bloqueado pelo Google OAuth (Erro 403: access_denied). O app ainda está em modo "Em teste" no Google Cloud Console — adicione este e-mail em Usuários de teste ou publique o app em Público-alvo.'
          : errParam;
      setAuthError(friendly);
      window.history.replaceState({}, '', window.location.pathname);
    }

    const syncRoleAndInvite = async (sessionUser: User | null) => {
      if (!sessionUser) {
        setUserRole('member');
        setUserPermissions(null);
        return;
      }
      try {
        const pendingCode = sessionStorage.getItem(PENDING_INVITE_STORAGE_KEY) || '';
        if (pendingCode) {
          const redeemRes = await redeemAtlasInvite(pendingCode);
          if (redeemRes.ok) {
            sessionStorage.removeItem(PENDING_INVITE_STORAGE_KEY);
          }
        }
      } catch {
        // ignore invite check failures
      }
      const access = await fetchAtlasAccessProfile(sessionUser.email).catch(() => ({
        role:
          (sessionUser.email || '').trim().toLowerCase() === 'rodrigotomasi.sl@gmail.com'
            ? ('admin' as const)
            : ('member' as const),
        status: 'active' as const,
        permissions: null,
        tablesReady: false,
      }));
      setUserRole(access.role);
      setUserPermissions(access.permissions);
      if (access.role === 'admin' && typeof window !== 'undefined') {
        const urlParams = new URLSearchParams(window.location.search);
        const viewUser = urlParams.get('viewUser')?.trim() || '';
        const sectionParam = urlParams.get('section')?.trim() || '';
        if (/^[0-9a-f-]{36}$/i.test(viewUser) || sectionParam === 'usuarios') {
          setSection('usuarios');
        }
      }
    };

    db.auth
      .getSession()
      .then(({ data, error }) => {
        if (error) {
          setAuthError(error.message);
        } else {
          const sessionUser = data.session?.user ?? null;
          setUser(sessionUser);
          setGoogleProviderToken(data.session?.provider_token ?? null);
          if (sessionUser && loadedUserId.current !== sessionUser.id) {
            loadedUserId.current = sessionUser.id;
            void syncRoleAndInvite(sessionUser);
            void loadAccountData(sessionUser.id);
          }
        }
      })
      .finally(() => setAuthReady(true));

    const { data: subscription } = db.auth.onAuthStateChange((event, session) => {
      const nextUser = session?.user ?? null;
      setUser(nextUser);
      if (session?.provider_token) {
        setGoogleProviderToken(session.provider_token);
      }
      if (event === 'SIGNED_OUT' || !nextUser) {
        loadedUserId.current = '';
        autoActivityAttemptedKey.current = '';
        autoStaffAttemptedKey.current = '';
        globalTmdbAttemptedRef.current.clear();
        globalTmdbUnavailableRef.current = false;
        dossierOriginSectionRef.current = null;
        clearAllWorkspaceViewStates();
        setDossierTarget(null);
        setDossierHistoryStack([]);
        setDossierInitialScrollY(null);
        setGoogleProviderToken(null);
        setUserRole('member');
        setUserPermissions(null);
        setAccountHydratedForUid('');
        setMangaEntries([]);
        setAnimeEntries([]);
        setWatchEvents([]);
        setCategoryOverrides({});
        setActivityDateOverrides({});
        setManualWatchEntries({});
        setRejectedTmdbSuggestions({});
        clearPreferenceFingerprintCache();
        setActivities([]);
        setActivityLastSyncedAt(null);
        setActivityPartial(false);
        setActivityError('');
        return;
      }
      if (loadedUserId.current !== nextUser.id) {
        if (loadedUserId.current) {
          dossierOriginSectionRef.current = null;
          clearAllWorkspaceViewStates();
          setDossierTarget(null);
          setDossierHistoryStack([]);
          setDossierInitialScrollY(null);
        }
        loadedUserId.current = nextUser.id;
        void syncRoleAndInvite(nextUser);
        void loadAccountData(nextUser.id);
      }
    });

    return () => {
      subscription.subscription.unsubscribe();
    };
  }, [loadAccountData]);

  useEffect(() => {
    const prevSlug = prevSharedSlugRef.current;
    if (prevSlug && prevSlug !== sharedSlug) {
      clearWorkspaceViewStatesForScope(`shared:${prevSlug}`);
    }
    prevSharedSlugRef.current = sharedSlug;
    sharedDossierOriginSectionRef.current = null;
    setSharedDossierHistoryStack([]);
    setSharedDossierInitialScrollY(null);
    if (!sharedSlug) return;
    let active = true;
    setSharedLoading(true);
    setSharedError(null);
    setSharedDossierTarget(null);
    setSharedTagFilter(null);
    fetchPublicSharedProfile(sharedSlug)
      .then((payload) => {
        if (!active) return;
        setSharedProfile(payload);
        const firstAllowed = (payload.share.sections?.[0] || 'perfil') as MainSection;
        setSharedSection(firstAllowed);
      })
      .catch((err) => {
        if (!active) return;
        setSharedProfile(null);
        setSharedError(
          err instanceof Error
            ? err.message
            : 'Perfil compartilhado não encontrado ou desativado.',
        );
      })
      .finally(() => {
        if (active) setSharedLoading(false);
      });
    return () => {
      active = false;
    };
  }, [sharedSlug]);

  useEffect(() => {
    if ((section === 'auditoria' || section === 'usuarios') && userRole !== 'admin') {
      setSection('perfil');
    }
    if (
      section === 'descobrir' &&
      userRole !== 'admin' &&
      userPermissions &&
      !userPermissions.canAccessDiscover
    ) {
      setSection('perfil');
    }
  }, [section, userRole, userPermissions]);

  // Load AniList reading & anime activity feed when username is present (backend-first, cached 1x/day auto)
  const refreshActivity = useCallback(
    async (force = false, explicitUsername?: string) => {
      const activeName = (explicitUsername ?? username).trim();
      if (!activeName) {
        setActivityError(
          'Configure seu usuário AniList em Importar ou Editar perfil para visualizar o feed.',
        );
        return;
      }

      const localCache = readCachedAniListActivities(activeName);
      const switchingUsername =
        Boolean(explicitUsername) &&
        explicitUsername!.trim().toLowerCase() !== username.trim().toLowerCase();
      const existingList = switchingUsername
        ? localCache?.activities || []
        : mergeAniListActivities(activitiesRef.current, localCache?.activities || []);

      const knownOldestAt =
        oldestExpectedActivityAtRef.current || localCache?.oldestUserActivityAt || 0;
      const missingOlderHistory =
        knownOldestAt > 0 && isActivityHistoryIncomplete(existingList, knownOldestAt, false);

      if (!force && !missingOlderHistory) {
        const cacheForCheck =
          localCache ??
          (existingList.length > 0
            ? {
                activities: existingList,
                fetchedAt: activityLastSyncedAt || 0,
                partial: activityPartialRef.current,
                oldestUserActivityAt: knownOldestAt || undefined,
              }
            : null);
        if (
          !shouldAutoFetchAniListActivities(
            cacheForCheck,
            readLastAniListActivityAttempt(activeName),
            Date.now(),
            { checkWindowRepairV2: true },
          )
        ) {
          if (existingList.length > 0 && activitiesRef.current.length === 0) {
            setActivities(existingList);
          }
          return;
        }
      }

      markAniListActivityAttempt(activeName);
      setActivityLoading(true);
      setActivityError('');
      try {
        // 1) Try Supabase Edge Function (server-side, avoids browser rate limits)
        const edgeRes = await syncAniListActivitiesCloudFirst(activeName, {
          force,
          maxPages: force ? 28 : 22,
        });

        let finalMerged: ActivityItem[];
        let finalPartial: boolean;
        let finalFetchedAt: number;
        let finalOldestExpected = knownOldestAt;
        let finalWindowRepaired = Boolean(localCache?.windowRepairV2);
        let rateLimited = false;
        let errorMessage = '';

        if (edgeRes.supported) {
          finalMerged = mergeAniListActivities(existingList, edgeRes.activities);
          finalPartial = edgeRes.partial;
          finalFetchedAt = edgeRes.fetchedAt;
          finalWindowRepaired = Boolean(edgeRes.windowRepairV2);
          // If Edge finished 1 batch and still has older pre-2022 years on force refresh, pull 1 more batch cleanly
          if (force && finalPartial) {
            const nextEdge = await syncAniListActivitiesCloudFirst(activeName, {
              force: true,
              maxPages: 34,
            });
            if (nextEdge.supported) {
              finalMerged = mergeAniListActivities(finalMerged, nextEdge.activities);
              finalPartial = nextEdge.partial;
              finalFetchedAt = nextEdge.fetchedAt;
              finalWindowRepaired = Boolean(nextEdge.windowRepairV2 || finalWindowRepaired);
            }
          }
        } else {
          // 2) Graceful browser fallback with 2250ms spacing & full pre-2022 cursor backfill
          const res = await fetchAniListActivity(activeName, undefined, {
            skipCache: force,
            existingActivities: existingList,
            incremental: existingList.length > 0,
            existingPartial: activityPartialRef.current || missingOlderHistory,
            backfillOlder: force || activityPartialRef.current || missingOlderHistory,
            oldestExpectedAt: knownOldestAt || undefined,
            windowRepaired: Boolean(localCache?.windowRepairV2),
            maxPages: force ? 45 : localCache?.windowRepairV2 ? 22 : 40,
          });
          finalMerged = mergeAniListActivities(existingList, res.activities);
          finalPartial = res.partial;
          finalFetchedAt = res.fetchedAt;
          finalOldestExpected = res.oldestUserActivityAt || finalOldestExpected;
          finalWindowRepaired = Boolean(res.windowRepairV2);
          rateLimited = Boolean(res.rateLimited);
          errorMessage = res.errorMessage || '';
        }

        if (finalOldestExpected > 0) {
          oldestExpectedActivityAtRef.current = finalOldestExpected;
        }

        setActivities(finalMerged);
        setActivityLastSyncedAt(finalFetchedAt);
        setActivityPartial(finalPartial);
        setMangaEntries((prev) => hydrateEntriesWithLocalStaff(prev, finalMerged));

        writeCachedAniListActivities(activeName, {
          activities: finalMerged,
          fetchedAt: finalFetchedAt,
          partial: finalPartial,
          windowRepairV2: finalWindowRepaired,
          oldestUserActivityAt: finalOldestExpected || undefined,
        });

        if (user?.id && !edgeRes.supported) {
          void setPreference(user.id, 'anilist_activities_cache', {
            username: activeName,
            fetchedAt: finalFetchedAt,
            partial: finalPartial,
            windowRepairV2: finalWindowRepaired,
            oldestUserActivityAt: finalOldestExpected || undefined,
            activities: finalMerged.slice(0, 15000).map(compactActivityForStorage),
          }).catch(() => {});
        }

        if (rateLimited && errorMessage) {
          setActivityError(errorMessage);
          if (force) pushToast(errorMessage, 'error');
        } else if (force) {
          const oldestYear = finalMerged.reduce(
            (min, item) =>
              item.createdAt > 0
                ? Math.min(min, new Date(item.createdAt * 1000).getFullYear())
                : min,
            Number.POSITIVE_INFINITY,
          );
          const yearNote = Number.isFinite(oldestYear) ? ` (histórico desde ${oldestYear})` : '';
          if (finalMerged.length > existingList.length) {
            pushToast(
              finalPartial
                ? `Histórico atualizado${yearNote}. Clique novamente para buscar anos ainda mais antigos.`
                : `Histórico completo sincronizado${yearNote}.`,
              'success',
            );
          } else if (!finalPartial) {
            pushToast(`Histórico completo já está sincronizado${yearNote}.`, 'success');
          }
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Feed indisponível.';
        setActivityError(msg);
        if (force) pushToast(msg, 'error');
        if (existingList.length > 0 && activitiesRef.current.length === 0) {
          setActivities(existingList);
        }
      } finally {
        setActivityLoading(false);
      }
    },
    [username, activityLastSyncedAt, user?.id, pushToast],
  );

  useEffect(() => {
    if (
      !user ||
      loadingAccount ||
      accountHydratedForUid !== user.id ||
      !username ||
      activityLoading
    ) {
      return;
    }
    const attemptKey = `${user.id}:${username.trim().toLowerCase()}`;
    if (autoActivityAttemptedKey.current === attemptKey) return;
    autoActivityAttemptedKey.current = attemptKey;
    void refreshActivity(false);
  }, [user, loadingAccount, accountHydratedForUid, username, activityLoading, refreshActivity]);

  // Daily background backfill for manga entries missing author/artist metadata (Edge-first, only sets cooldown when complete)
  useEffect(() => {
    if (
      !user ||
      loadingAccount ||
      accountHydratedForUid !== user.id ||
      activityLoading ||
      missingMangaStaffCount === 0
    ) {
      return;
    }
    const attemptKey = user.id;
    if (autoStaffAttemptedKey.current === attemptKey) return;

    const storageKey = `atlas-manga-staff-auto-v2:${user.id}`;
    try {
      const lastCompleted = Number(localStorage.getItem(storageKey) || 0);
      if (Number.isFinite(lastCompleted) && Date.now() - lastCompleted < ANILIST_DAILY_TTL_MS) {
        return;
      }
    } catch {
      // ignore storage errors
    }

    autoStaffAttemptedKey.current = attemptKey;
    let cancelled = false;
    void refreshMissingMangaStaffDetailed(user.id, mangaEntriesRef.current, undefined, {
      maxItems: 175,
    })
      .then(async (res) => {
        if (cancelled) return;
        if (res.remaining === 0 || (!res.rateLimited && res.updated === 0)) {
          try {
            localStorage.setItem(storageKey, String(Date.now()));
          } catch {
            // ignore
          }
        }
        if (res.updated > 0) {
          const lib = await loadLibraryEntries(user.id);
          if (!cancelled) {
            setMangaEntries(hydrateEntriesWithLocalStaff(lib.mangas, activitiesRef.current));
          }
        }
      })
      .catch(() => {
        // Allow retry on next load instead of locking out for 24h
      });

    return () => {
      cancelled = true;
    };
  }, [user, loadingAccount, accountHydratedForUid, activityLoading, missingMangaStaffCount]);

  // Lightweight global TMDb enrichment so uncached watch groups (e.g., Prime/Netflix/Jellyfin animes)
  // are classified consistently across Perfil/Animes/Séries before opening individual tabs.
  useEffect(() => {
    if (
      !user ||
      loadingAccount ||
      accountHydratedForUid !== user.id ||
      watchEvents.length === 0 ||
      globalTmdbUnavailableRef.current
    ) {
      return;
    }

    const candidates: Array<{ group: AnimeSeriesGroup; expectedType: 'tv' | 'movie' }> = [];
    const seen = new Set<string>();
    const enqueue = (list: AnimeSeriesGroup[], expectedType: 'tv' | 'movie') => {
      for (const g of list) {
        if (!g?.id || seen.has(g.id)) continue;
        seen.add(g.id);
        if (globalTmdbAttemptedRef.current.has(g.id)) continue;
        if (categoryOverrides[g.id] === 'anime') continue;
        const cached = tmdbCoverCacheRef.current[g.id];
        const cachedVer = cached?.matcherVersion ?? 1;
        const hasClassifyMeta = Boolean(
          cached &&
            !cached.unmatched &&
            ((Array.isArray(cached.genres) && cached.genres.length > 0) ||
              (Array.isArray(cached.genreIds) && cached.genreIds.length > 0)) &&
            (cached.originalLanguage ||
              (Array.isArray(cached.originCountries) && cached.originCountries.length > 0)),
        );
        if (cached && cachedVer >= TMDB_MATCHER_VERSION && (hasClassifyMeta || cached.unmatched || cached.reviewStatus)) {
          continue;
        }
        const manualTmdbId = animeMetadata[g.id]?.tmdbId;
        if ((isUnidentifiedWatchTitle(g.title) || isNonWorkNoiseTitle(g.title)) && !manualTmdbId && !cached?.id) {
          continue;
        }
        candidates.push({ group: g, expectedType });
      }
    };

    enqueue(watchGroupClassification.seriesGroups, 'tv');
    enqueue(watchGroupClassification.movieGroups, 'movie');

    if (candidates.length === 0) return;
    candidates.sort((a, b) => (b.group.latestDate || '').localeCompare(a.group.latestDate || ''));
    const batch = candidates.slice(0, 10);
    for (const item of batch) {
      globalTmdbAttemptedRef.current.add(item.group.id);
    }

    let cancelled = false;
    void (async () => {
      const patch: Record<string, TmdbCoverCacheItem> = {};
      for (const { group, expectedType } of batch) {
        if (cancelled || globalTmdbUnavailableRef.current) break;
        const cached = tmdbCoverCacheRef.current[group.id];
        const manualTmdbId = animeMetadata[group.id]?.tmdbId;
        const yearMatch = (group.latestDate || '').match(/\b(19|20)\d{2}\b/);
        const year = yearMatch ? Number(yearMatch[0]) : null;
        try {
          let targetId = manualTmdbId || (cached && !cached.unmatched && cached.id ? cached.id : 0);
          let resolvedType: 'tv' | 'movie' =
            cached?.mediaType === 'movie' || cached?.mediaType === 'tv' ? cached.mediaType : expectedType;
          if (!targetId) {
            const res = await searchTmdbBestMatchWithFallback({
              title: group.title,
              year,
              expectedType,
              originalTitle: cached?.originalTitle ?? null,
              originalLanguage: cached?.originalLanguage ?? null,
            });
            if (!res.configured) {
              globalTmdbUnavailableRef.current = true;
              break;
            }
            if (!res.match) continue;
            targetId = res.match.id;
            resolvedType = res.match.mediaType;
          }
          const dossierRes = await fetchTmdbDossierCloud(targetId, resolvedType);
          if (!dossierRes.configured) {
            globalTmdbUnavailableRef.current = true;
            break;
          }
          if (dossierRes.dossier) {
            patch[group.id] = buildTmdbCoverCacheItem(dossierRes.dossier);
          }
        } catch {
          // Non-blocking background enrichment
        }
      }
      if (!cancelled && Object.keys(patch).length > 0) {
        handleUpdateTmdbCoverCache(patch);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    user,
    loadingAccount,
    accountHydratedForUid,
    watchEvents.length,
    watchGroupClassification.seriesGroups,
    watchGroupClassification.movieGroups,
    animeMetadata,
    categoryOverrides,
    handleUpdateTmdbCoverCache,
  ]);

  async function handleSyncAniList(targetUsername?: string, mediaType: MediaType = 'MANGA') {
    if (!user) return;
    const nameToUse = (targetUsername ?? username).trim();
    if (!nameToUse) {
      setSection('importar');
      pushToast('Configure seu usuário AniList uma única vez em Importar.', 'info');
      return;
    }
    setSyncing(true);
    try {
      const { synced, removed, merged } = await syncAniListToCloud(user.id, nameToUse, mediaType, (msg) =>
        pushToast(msg, 'info'),
      );
      setUsername(nameToUse);
      const lib = await loadLibraryEntries(user.id);
      setMangaEntries(hydrateEntriesWithLocalStaff(lib.mangas, activitiesRef.current));
      setAnimeEntries(lib.animes);
      setAnimeLastSync(lib.animeLastSync);
      const label = mediaType === 'MANGA' ? 'mangás' : 'animes';
      const notes: string[] = [];
      if (merged && merged > 0) notes.push(`${merged} mesclado${merged > 1 ? 's' : ''}`);
      if (removed > 0) notes.push(`${removed} removido${removed > 1 ? 's' : ''} da lista`);
      const extraNote = notes.length ? ` (${notes.join(' · ')})` : '';
      pushToast(`${synced} ${label} sincronizados com sucesso${extraNote}.`, 'success');

      if (mediaType === 'MANGA') {
        chapterLookupAbort.current?.abort();
        const controller = new AbortController();
        chapterLookupAbort.current = controller;
        void enrichMissingMangaChapters(
          lib.mangas,
          chapterSourcesRef.current,
          chapterRefs,
          aliases,
          (patch) => {
            if (!Object.keys(patch).length) return;
            const nextLocal = mergeChapterReferences(chapterSourcesRef.current, patch);
            chapterSourcesRef.current = nextLocal;
            setChapterSources((prev) => {
              const merged = mergeChapterReferences(prev, patch);
              try {
                localStorage.setItem(CHAPTER_CACHE_KEY, JSON.stringify(merged));
              } catch {
                // ignore
              }
              return merged;
            });
          },
          { maxItems: 400, signal: controller.signal },
        )
          .then((res) => {
            if (res.updated > 0 && !controller.signal.aborted) {
              void setPreference(user.id, 'chapter_sources_cache', chapterSourcesRef.current).catch(
                () => {},
              );
            }
          })
          .catch(() => {});
      }

      // Atualiza o feed "Últimas leituras no AniList" após sincronizar
      void refreshActivity(true, nameToUse);
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : 'Não foi possível sincronizar o AniList.',
        'error',
      );
    } finally {
      setSyncing(false);
    }
  }

  async function handleFullSync() {
    if (!user || syncing) return;
    const nameToUse = username.trim();
    const jellySession = loadSavedJellyfinSession();
    const plexSession = loadSavedPlexSession();

    if (!nameToUse && !jellySession && !plexSession) {
      setSection('importar');
      pushToast('Configure seu usuário AniList ou conecte Jellyfin/Plex em Importar.', 'info');
      return;
    }

    setSyncing(true);
    setSyncStatusLabel('Iniciando…');
    const summary: string[] = [];
    const warnings: string[] = [];
    let refreshedMangas: LibraryEntry[] | null = null;

    try {
      // 1) AniList Mangás + Animes
      if (nameToUse) {
        setSyncStatusLabel('Mangás…');
        try {
          const mangaRes = await syncAniListToCloud(user.id, nameToUse, 'MANGA');
          summary.push(`${mangaRes.synced} mangás`);
        } catch (err) {
          warnings.push(
            `Mangás: ${err instanceof Error ? err.message : 'falha ao sincronizar'}`,
          );
        }

        setSyncStatusLabel('Animes…');
        try {
          const animeRes = await syncAniListToCloud(user.id, nameToUse, 'ANIME');
          summary.push(`${animeRes.synced} animes`);
        } catch (err) {
          warnings.push(
            `Animes: ${err instanceof Error ? err.message : 'falha ao sincronizar'}`,
          );
        }

        try {
          const lib = await loadLibraryEntries(user.id);
          refreshedMangas = lib.mangas;
          setMangaEntries(hydrateEntriesWithLocalStaff(lib.mangas, activitiesRef.current));
          setAnimeEntries(lib.animes);
          setAnimeLastSync(lib.animeLastSync);
        } catch (err) {
          warnings.push(
            `Biblioteca: ${err instanceof Error ? err.message : 'falha ao recarregar'}`,
          );
        }
      }

      // 2) Jellyfin (todas as categorias) se houver sessão conectada
      if (jellySession) {
        setSyncStatusLabel('Jellyfin…');
        try {
          const libs = await fetchJellyfinLibraries(jellySession).catch(() => []);
          const items = await fetchJellyfinPlayedItems(jellySession, [], libs);
          if (items.length > 0) {
            const rows = items.map((item) => mapJellyfinItemToWatchRow(item, jellySession.serverUrl));
            const saved = await importJellyfinRowsToCloud(user.id, rows);
            summary.push(`Jellyfin (${saved} itens)`);
          } else {
            summary.push('Jellyfin (sem novidades)');
          }
        } catch (err) {
          if (err instanceof Error && /expirada/i.test(err.message)) {
            clearJellyfinSession();
          }
          warnings.push(
            `Jellyfin: ${err instanceof Error ? err.message : 'não foi possível consultar'}`,
          );
        }
      }

      // 3) Plex (todas as categorias) se houver sessão conectada
      if (plexSession) {
        setSyncStatusLabel('Plex…');
        try {
          const libs = await fetchPlexLibraries(plexSession).catch(() => []);
          const items = await fetchPlexPlayedItems(plexSession, [], libs);
          if (items.length > 0) {
            const rows = items.map((item) => mapPlexItemToWatchRow(item, plexSession.serverUrl));
            const saved = await importPlexRowsToCloud(user.id, rows);
            summary.push(`Plex (${saved} itens)`);
          } else {
            summary.push('Plex (sem novidades)');
          }
        } catch (err) {
          if (err instanceof Error && /expirad|401|token/i.test(err.message)) {
            clearPlexSession();
          }
          warnings.push(
            `Plex: ${err instanceof Error ? err.message : 'não foi possível consultar'}`,
          );
        }
      }

      // Always reload watch events so Jellyfin/Plex/multi-tab imports appear immediately
      try {
        const watch = await loadWatchEvents(user.id);
        watchEventIdsRef.current = new Set(watch.map((w) => w.id));
        setWatchEvents(watch);
      } catch (err) {
        if (jellySession || plexSession) {
          warnings.push(
            `Histórico: ${err instanceof Error ? err.message : 'falha ao recarregar'}`,
          );
        }
      }

      // 4) Feed "Últimas leituras no AniList" + capítulos publicados em segundo plano
      if (nameToUse) {
        setSyncStatusLabel('Feed…');
        await refreshActivity(true, nameToUse).catch(() => {});
        summary.push('feed atualizado');
      }

      if (refreshedMangas && refreshedMangas.length > 0) {
        chapterLookupAbort.current?.abort();
        const controller = new AbortController();
        chapterLookupAbort.current = controller;
        void enrichMissingMangaChapters(
          refreshedMangas,
          chapterSourcesRef.current,
          chapterRefs,
          aliases,
          (patch) => {
            if (!Object.keys(patch).length) return;
            const nextLocal = mergeChapterReferences(chapterSourcesRef.current, patch);
            chapterSourcesRef.current = nextLocal;
            setChapterSources((prev) => {
              const merged = mergeChapterReferences(prev, patch);
              try {
                localStorage.setItem(CHAPTER_CACHE_KEY, JSON.stringify(merged));
              } catch {
                // ignore
              }
              return merged;
            });
          },
          { maxItems: 400, signal: controller.signal },
        )
          .then((res) => {
            if (res.updated > 0 && !controller.signal.aborted) {
              void setPreference(user.id, 'chapter_sources_cache', chapterSourcesRef.current).catch(
                () => {},
              );
            }
          })
          .catch(() => {});
      }

      if (summary.length && !warnings.length) {
        pushToast(`Sincronização concluída: ${summary.join(' · ')}.`, 'success');
      } else if (summary.length && warnings.length) {
        pushToast(
          `Sincronizado: ${summary.join(' · ')}. Avisos: ${warnings.join(' | ')}`,
          'info',
        );
      } else {
        pushToast(warnings.join(' | ') || 'Não foi possível concluir a sincronização.', 'error');
      }
    } finally {
      setSyncing(false);
      setSyncStatusLabel(null);
    }
  }

  async function handleRefreshChapters() {
    chapterLookupAbort.current?.abort();
    const controller = new AbortController();
    chapterLookupAbort.current = controller;

    let checked = 0;
    let pendingFromEdge = mangaEntries.length;
    try {
      const res = await fetchChapterReferencesFromEdge();
      if (Object.keys(res.references).length) {
        const nextLocal = mergeChapterReferences(chapterSourcesRef.current, res.references);
        chapterSourcesRef.current = nextLocal;
        setChapterSources((prev) => {
          const merged = mergeChapterReferences(prev, res.references);
          try {
            localStorage.setItem(CHAPTER_CACHE_KEY, JSON.stringify(merged));
          } catch {
            // ignore
          }
          return merged;
        });
      }
      checked += res.checked;
      pendingFromEdge = res.pending;
    } catch {
      // Fall back to browser catalog lookup if Edge Function is not deployed yet
    }

    let saveTimer: number | null = null;
    const applyPatch = (patch: Record<string, ChapterReference>, persistCloud = false) => {
      if (!Object.keys(patch).length) return;
      const nextLocal = mergeChapterReferences(chapterSourcesRef.current, patch);
      chapterSourcesRef.current = nextLocal;
      setChapterSources((prev) => {
        const merged = mergeChapterReferences(prev, patch);
        try {
          localStorage.setItem(CHAPTER_CACHE_KEY, JSON.stringify(merged));
        } catch {
          // ignore
        }
        return merged;
      });
      if (persistCloud && user && !saveTimer) {
        saveTimer = window.setTimeout(() => {
          saveTimer = null;
          void setPreference(user.id, 'chapter_sources_cache', chapterSourcesRef.current).catch(
            () => {},
          );
        }, 3500);
      }
    };

    let mb: { checked: number; updated: number; networkBlocked?: boolean } = {
      checked: 0,
      updated: 0,
      networkBlocked: false,
    };
    if (pendingFromEdge > 0 || checked === 0) {
      mb = await enrichMissingMangaChapters(
        mangaEntries,
        chapterSourcesRef.current,
        chapterRefs,
        aliases,
        (patch) => applyPatch(patch, true),
        { forceRefresh: true, maxItems: 200, signal: controller.signal },
      );
      if (saveTimer) {
        window.clearTimeout(saveTimer);
        saveTimer = null;
      }
      checked += mb.updated;

      if (user && mb.updated > 0 && !controller.signal.aborted) {
        void setPreference(user.id, 'chapter_sources_cache', chapterSourcesRef.current).catch(
          () => {},
        );
      }
    }

    if (mb.networkBlocked && checked === 0) {
      pushToast(
        'As fontes externas de capítulos não responderam no navegador. Recarregue a página após atualizar o site e tente novamente.',
        'error',
      );
      return;
    }

    pushToast(
      checked > 0
        ? `${checked} referências de capítulos atualizadas.`
        : 'Referências de capítulos verificadas.',
      'success',
    );
  }

  async function handleRefreshMissingStaff() {
    if (!user) return;
    try {
      const updated = await refreshMissingMangaStaffInCloud(user.id, mangaEntries, (msg) =>
        pushToast(msg, 'info'),
      );
      if (updated > 0) {
        const lib = await loadLibraryEntries(user.id);
        setMangaEntries(hydrateEntriesWithLocalStaff(lib.mangas, activitiesRef.current));
        pushToast(`Autoria e metadados atualizados em ${updated} mangás.`, 'success');
      } else {
        pushToast('Todos os mangás sincronizados já possuem autoria registrada.', 'info');
      }
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : 'Não foi possível consultar autoria no AniList.',
        'error',
      );
    }
  }

  function handleCancelTmdbReprocess() {
    tmdbAuditCancelRef.current = true;
    appendTmdbLog('Auditoria: cancelamento solicitado — finalizando item atual e salvando progresso…');
  }

  async function handleReprocessMissingTmdb(options?: {
    scope?: 'missing' | 'review_and_unmatched';
  }) {
    if (!user) return;
    const scope = options?.scope ?? 'missing';
    tmdbAuditCancelRef.current = false;
    const runStartedAt = Date.now();
    setTmdbWorkerStatus('running', 'audit');
    setTmdbWorkerProgress(
      scope === 'review_and_unmatched' ? 'levantando revisão/sem resultado…' : 'levantando faltantes…',
    );
    setTmdbRunStats({
      total: 0,
      processed: 0,
      resolved: 0,
      skipped: 0,
      failed: 0,
      currentLabel:
        scope === 'review_and_unmatched'
          ? 'Selecionando apenas itens em revisão ou sem resultado…'
          : 'Identificando apenas obras realmente sem capa…',
      active: true,
      startedAt: runStartedAt,
    });

    interface AuditTmdbTask {
      ownerUserId: string;
      ownerLabel: string;
      isSelf: boolean;
      group: AnimeSeriesGroup;
      mediaType: 'movie' | 'tv';
      savedMeta?: AnimeSeriesMetadata;
      cached?: TmdbCoverCacheItem;
    }

    const tasks: AuditTmdbTask[] = [];
    let ignoredWithCover = 0;
    let ignoredAlreadyChecked = 0;

    const enqueueLibrary = (
      ownerUserId: string,
      ownerLabel: string,
      isSelf: boolean,
      movieGroups: AnimeSeriesGroup[],
      seriesGroups: AnimeSeriesGroup[],
      metaMap: Record<string, AnimeSeriesMetadata>,
      cacheMap: Record<string, TmdbCoverCacheItem>,
    ) => {
      const targets: Array<{ group: AnimeSeriesGroup; mediaType: 'movie' | 'tv' }> = [
        ...movieGroups.map((group) => ({ group, mediaType: 'movie' as const })),
        ...seriesGroups.map((group) => ({ group, mediaType: 'tv' as const })),
      ];
      for (const { group, mediaType } of targets) {
        const savedMeta = metaMap[group.id];
        const cached = cacheMap[group.id];
        const manualId = savedMeta?.tmdbId;
        const hasPoster = Boolean(cached && !cached.unmatched && cached.url && /^https?:\/\//i.test(cached.url));
        const hasThumb = Boolean(getGroupLatestThumbnail(group.rows));
        const hasAnyCover = hasPoster || hasThumb;
        const cachedVer = cached?.matcherVersion ?? 1;
        const titleUnchanged = Boolean(
          !cached?.lastQueryRaw ||
            cached.lastQueryRaw.trim().toLowerCase() === group.title.trim().toLowerCase(),
        );
        const alreadyConfirmedNoPoster = Boolean(
          cached &&
            cachedVer >= TMDB_MATCHER_VERSION &&
            cached.id &&
            !cached.url &&
            titleUnchanged &&
            (!manualId || cached.id === manualId),
        );
        const needsManualFix = Boolean(
          manualId && !alreadyConfirmedNoPoster && (!hasPoster || cached?.id !== manualId),
        );

        if (scope === 'review_and_unmatched') {
          // Targeted retest: ONLY items currently in candidate_found / ambiguous_review / unmatched.
          // Never touch manual links, valid covers, posterless v10 items, or non-work noise.
          if (manualId || hasAnyCover || alreadyConfirmedNoPoster) {
            if (hasAnyCover) ignoredWithCover++;
            else ignoredAlreadyChecked++;
            continue;
          }
          if (isUnidentifiedWatchTitle(group.title) || isNonWorkNoiseTitle(group.title)) {
            ignoredAlreadyChecked++;
            continue;
          }
          const isReviewOrUnmatched = Boolean(
            cached &&
              (cached.unmatched ||
                cached.reviewStatus === 'candidate_found' ||
                cached.reviewStatus === 'ambiguous_review'),
          );
          if (!isReviewOrUnmatched) {
            ignoredAlreadyChecked++;
            continue;
          }
          tasks.push({ ownerUserId, ownerLabel, isSelf, group, mediaType, savedMeta, cached });
          continue;
        }

        if (needsManualFix) {
          tasks.push({ ownerUserId, ownerLabel, isSelf, group, mediaType, savedMeta, cached });
          continue;
        }
        // NEVER reprocess items that already have a valid cover (TMDB poster or Jellyfin/Plex thumbnail)
        if (hasAnyCover) {
          ignoredWithCover++;
          continue;
        }
        // Skip unidentified or non-work noise titles without manual link
        if (isUnidentifiedWatchTitle(group.title) || isNonWorkNoiseTitle(group.title)) {
          ignoredAlreadyChecked++;
          continue;
        }
        // Skip items already confirmed unmatched, awaiting candidate review, or posterless at the current matcher version
        const alreadyConfirmedMissing = Boolean(
          alreadyConfirmedNoPoster ||
            (cached &&
              cachedVer >= TMDB_MATCHER_VERSION &&
              (cached.unmatched ||
                cached.reviewStatus === 'candidate_found' ||
                cached.reviewStatus === 'ambiguous_review')),
        );
        if (alreadyConfirmedMissing) {
          ignoredAlreadyChecked++;
          continue;
        }
        tasks.push({ ownerUserId, ownerLabel, isSelf, group, mediaType, savedMeta, cached });
      }
    };

    const selfLabel = username?.trim() || 'Sua biblioteca';
    enqueueLibrary(
      user.id,
      selfLabel,
      true,
      watchGroupClassification.movieGroups,
      watchGroupClassification.seriesGroups,
      animeMetadata,
      tmdbCoverCacheRef.current,
    );

    try {
      // Strict profile isolation: audit and batch TMDB lookup ALWAYS operate exclusively on user.id.
      if (!tasks.length) {
        const finishedAt = Date.now();
        setTmdbRunStats({
          total: 0,
          processed: 0,
          resolved: 0,
          skipped: 0,
          failed: 0,
          autoPendingCount: 0,
          exceptionsCount: 0,
          noPosterCount: 0,
          currentLabel: `Nenhuma capa pendente (${ignoredWithCover} já com capa ignoradas).`,
          active: false,
          startedAt: runStartedAt,
          finishedAt,
        });
        appendTmdbLog(
          `Auditoria: nenhuma capa pendente (${ignoredWithCover} já com capa ignoradas, ${ignoredAlreadyChecked} já confirmadas sem match na v${TMDB_MATCHER_VERSION}).`,
        );
        pushToast('Nenhuma obra sem capa pendente para buscar.', 'success');
        return;
      }

      const workStartedAt = Date.now();
      const runMatchCache = new Map<string, TmdbCoverCacheItem>();
      const inFlightMatchMap = new Map<
        string,
        Promise<{
          item?: TmdbCoverCacheItem;
          error?: string;
          unavailable?: boolean;
          diagnostic?: TmdbDiagnosticDetail;
        }>
      >();
      let resolved = 0;
      let skipped = 0;
      let autoPendingCount = 0;
      let exceptionsCount = 0;
      let noPosterCount = 0;
      let failed = 0;
      let processed = 0;
      let serverUnavailable = false;
      let nextIndex = 0;
      const TMDB_AUDIT_CONCURRENCY = 5;

      appendTmdbLog(
        `Auditoria: iniciando busca SOMENTE de ${tasks.length} obra(s) sem capa (${ignoredWithCover} já com capa ignoradas, ${ignoredAlreadyChecked} já verificadas na v${TMDB_MATCHER_VERSION}) · ${TMDB_AUDIT_CONCURRENCY} workers em paralelo`,
      );
      setTmdbRunStats({
        total: tasks.length,
        processed: 0,
        resolved: 0,
        skipped: 0,
        failed: 0,
        autoPendingCount: 0,
        exceptionsCount: 0,
        noPosterCount: 0,
        currentLabel: `${tasks[0].ownerLabel} · ${tasks[0].group.title}`,
        active: true,
        startedAt: workStartedAt,
      });

      const queuePatch = (task: AuditTmdbTask, item: TmdbCoverCacheItem) => {
        if (!task.isSelf || task.ownerUserId !== user.id) return;
        handleUpdateTmdbCoverCache({ [task.group.id]: item });
      };

      const fetchSingleDedup = (
        task: AuditTmdbTask,
        targetIdInit: number | undefined,
        resolvedTypeInit: 'movie' | 'tv',
        year: number | null,
      ): Promise<{
        item?: TmdbCoverCacheItem;
        error?: string;
        unavailable?: boolean;
        diagnostic?: TmdbDiagnosticDetail;
      }> =>
        (async () => {
          let targetId = targetIdInit;
          let resolvedType = resolvedTypeInit;
          let lastDiag: TmdbDiagnosticDetail | undefined;
          if (!targetId) {
            const res = await searchTmdbBestMatchWithFallback({
              title: task.group.title,
              year,
              expectedType: task.mediaType,
              originalTitle: task.cached?.originalTitle ?? null,
              originalLanguage: task.cached?.originalLanguage ?? null,
              onTrace: (msg) => appendTmdbLog(`  ${msg}`),
            });
            lastDiag = res.diagnostic;
            if (!res.configured) {
              return { unavailable: true, diagnostic: res.diagnostic };
            }
            if (res.searchFailed) {
              return {
                error: `${res.diagnostic.http_status_or_error || res.error || 'falha transitória na busca TMDB'} (${formatTmdbDiagnosticLine(res.diagnostic)})`,
                diagnostic: res.diagnostic,
              };
            }
            if (!res.match) {
              const itemReviewStatus: 'candidate_found' | 'ambiguous_review' | 'unmatched' =
                res.reviewStatus === 'candidate_found' || res.reviewStatus === 'ambiguous_review'
                  ? res.reviewStatus
                  : 'unmatched';
              const isReviewState = itemReviewStatus !== 'unmatched';
              return {
                diagnostic: res.diagnostic,
                item: {
                  url: task.cached?.url ?? null,
                  unmatched: !isReviewState,
                  reviewStatus: itemReviewStatus,
                  candidatesCount: res.diagnostic.candidates_count,
                  candidateSummary: buildCandidateSummary(res.candidates),
                  lastQueryRaw: res.diagnostic.query_raw,
                  lastQueryCleaned: res.diagnostic.query_cleaned,
                  endpointsTried: res.diagnostic.endpoints_tried,
                  lastError: res.diagnostic.http_status_or_error,
                  matcherVersion: TMDB_MATCHER_VERSION,
                },
              };
            }
            targetId = res.match.id;
            resolvedType = res.match.mediaType;
          }

          const dossierRes = await fetchTmdbDossierCloud(targetId, resolvedType);
          if (!dossierRes.configured) {
            return { unavailable: true, diagnostic: lastDiag };
          }
          if (dossierRes.error) {
            return { error: `Erro no dossiê #${targetId}: ${dossierRes.error}`, diagnostic: lastDiag };
          }
          if (dossierRes.dossier) {
            const built = buildTmdbCoverCacheItem(dossierRes.dossier);
            return {
              item: built.url ? built : { ...built, lastQueryRaw: task.group.title },
              diagnostic: lastDiag,
            };
          }
          return { error: `Dossiê #${targetId} retornou vazio`, diagnostic: lastDiag };
        })();

      const runWorker = async () => {
        while (true) {
          if (tmdbAuditCancelRef.current || serverUnavailable) return;
          const idx = nextIndex++;
          if (idx >= tasks.length) return;

          const task = tasks[idx];
          const { group, mediaType, savedMeta, cached } = task;
          const label = `${task.ownerLabel} · ${group.title}`;
          const manualId = savedMeta?.tmdbId;
          const targetId = manualId ?? (!cached?.unmatched ? cached?.id : undefined);
          const resolvedType: 'movie' | 'tv' =
            manualId && savedMeta?.tmdbMediaType
              ? savedMeta.tmdbMediaType
              : cached?.mediaType === 'tv'
                ? 'tv'
                : cached?.mediaType === 'movie'
                  ? 'movie'
                  : mediaType;

          const baseMeta = aggregateWatchGroupMeta(group);
          const dedupKey = targetId
            ? `id:${resolvedType}:${targetId}`
            : `q:${mediaType}:${group.title.trim().toLowerCase()}:${baseMeta.year ?? ''}`;

          const cachedInRun = runMatchCache.get(dedupKey);
          if (cachedInRun) {
            queuePatch(task, cachedInRun);
            if (cachedInRun.url) {
              resolved++;
              if (task.isSelf) {
                recordTmdbGroupOutcome(group.id, 'saved', `Capa reaproveitada (#${cachedInRun.id} ${cachedInRun.title})`);
              }
            } else {
              skipped++;
              const isException =
                cachedInRun.reviewStatus === 'ambiguous_review' ||
                cachedInRun.reviewStatus === 'candidate_found';
              if (isException) exceptionsCount++;
              else if (cachedInRun.unmatched) autoPendingCount++;
              else noPosterCount++;
              if (task.isSelf) {
                const cachedDiag: TmdbDiagnosticDetail | undefined =
                  cachedInRun.lastQueryRaw || cachedInRun.endpointsTried
                    ? {
                        query_raw: cachedInRun.lastQueryRaw || group.title,
                        query_cleaned: cachedInRun.lastQueryCleaned || group.title,
                        endpoints_tried: cachedInRun.endpointsTried || [],
                        candidates_count: cachedInRun.candidatesCount ?? 0,
                        http_status_or_error: cachedInRun.lastError ?? null,
                        review_status:
                          cachedInRun.reviewStatus ||
                          (cachedInRun.unmatched ? 'unmatched' : 'matched'),
                      }
                    : undefined;
                const outcomeStatus =
                  cachedInRun.reviewStatus === 'ambiguous_review'
                    ? 'ambiguous_review'
                    : cachedInRun.reviewStatus === 'candidate_found'
                      ? 'candidate_found'
                      : cachedInRun.unmatched
                        ? 'unmatched'
                        : 'saved';
                const outcomeDetail =
                  outcomeStatus === 'ambiguous_review'
                    ? `Revisão ambígua (${cachedInRun.candidatesCount ?? 0} candidatos)${cachedInRun.candidateSummary ? `: ${cachedInRun.candidateSummary}` : ''}`
                    : outcomeStatus === 'candidate_found'
                      ? `Candidato encontrado para revisão${cachedInRun.candidateSummary ? `: ${cachedInRun.candidateSummary}` : ''}`
                      : cachedInRun.unmatched
                        ? `Sem resultados após movie/tv/multi${cachedDiag ? ` · ${formatTmdbDiagnosticLine(cachedDiag)}` : ''}`
                        : `TMDB retornou #${cachedInRun.id} (${cachedInRun.title}) sem imagem de pôster`;
                recordTmdbGroupOutcome(group.id, outcomeStatus, outcomeDetail, cachedDiag);
              }
            }
          } else {
            let pending = inFlightMatchMap.get(dedupKey);
            if (!pending) {
              appendTmdbLog(`→ [${idx + 1}/${tasks.length}] ${label} (${resolvedType})`);
              pending = fetchSingleDedup(task, targetId, resolvedType, baseMeta.year ?? null);
              inFlightMatchMap.set(dedupKey, pending);
            }
            try {
              const result = await pending;
              if (inFlightMatchMap.get(dedupKey) === pending) {
                inFlightMatchMap.delete(dedupKey);
              }
              if (result.unavailable) {
                serverUnavailable = true;
                setTmdbWorkerStatus('unavailable');
                if (task.isSelf) {
                  recordTmdbGroupOutcome(group.id, 'unavailable', 'TMDB não configurado no servidor');
                }
                appendTmdbLog('  TMDB NÃO CONFIGURADO no servidor — interrompido.');
                pushToast('TMDB não configurado no servidor.', 'error');
                return;
              }
              if (result.error) {
                failed++;
                if (task.isSelf) recordTmdbGroupOutcome(group.id, 'error', result.error, result.diagnostic);
                appendTmdbLog(`  ERRO: ${result.error}`);
              } else if (result.item) {
                runMatchCache.set(dedupKey, result.item);
                if (result.item.id && result.item.mediaType) {
                  runMatchCache.set(`id:${result.item.mediaType}:${result.item.id}`, result.item);
                }
                queuePatch(task, result.item);
                if (result.item.url) {
                  resolved++;
                  if (task.isSelf) {
                    recordTmdbGroupOutcome(
                      group.id,
                      'saved',
                      `Capa salva (#${result.item.id} ${result.item.title})`,
                      result.diagnostic,
                    );
                  }
                  appendTmdbLog(`  SALVO #${result.item.id} [${result.item.mediaType}] "${result.item.title}" capa=OK`);
                } else {
                  skipped++;
                  const outcomeStatus =
                    result.item.reviewStatus === 'ambiguous_review'
                      ? 'ambiguous_review'
                      : result.item.reviewStatus === 'candidate_found'
                        ? 'candidate_found'
                        : result.item.unmatched
                          ? 'unmatched'
                          : 'saved';
                  if (outcomeStatus === 'ambiguous_review' || outcomeStatus === 'candidate_found') {
                    exceptionsCount++;
                  } else if (result.item.unmatched) {
                    autoPendingCount++;
                  } else {
                    noPosterCount++;
                  }
                  const diagSuffix = result.diagnostic
                    ? ` · ${formatTmdbDiagnosticLine(result.diagnostic)}`
                    : '';
                  const outcomeDetail =
                    outcomeStatus === 'ambiguous_review'
                      ? `Revisão ambígua (${result.item.candidatesCount ?? 0} candidatos)${result.item.candidateSummary ? `: ${result.item.candidateSummary}` : ''}${diagSuffix}`
                      : outcomeStatus === 'candidate_found'
                        ? `Candidato encontrado para revisão${result.item.candidateSummary ? `: ${result.item.candidateSummary}` : ''}${diagSuffix}`
                        : result.item.unmatched
                          ? `Sem resultados após movie/tv/multi${diagSuffix}`
                          : `TMDB retornou #${result.item.id} (${result.item.title}) sem imagem de pôster`;
                  if (task.isSelf) {
                    recordTmdbGroupOutcome(group.id, outcomeStatus, outcomeDetail, result.diagnostic);
                  }
                  appendTmdbLog(`  [${outcomeStatus}] ${outcomeDetail}`);
                }
              }
            } catch (err) {
              inFlightMatchMap.delete(dedupKey);
              failed++;
              const msg = err instanceof Error ? err.message : String(err);
              if (task.isSelf) recordTmdbGroupOutcome(group.id, 'error', msg);
              appendTmdbLog(`  EXCEÇÃO: ${msg}`);
            }
          }

          processed++;
          setTmdbWorkerProgress(`${processed}/${tasks.length}`);
          setTmdbRunStats({
            total: tasks.length,
            processed,
            resolved,
            skipped,
            failed,
            autoPendingCount,
            exceptionsCount,
            noPosterCount,
            currentLabel: label,
            active: true,
            startedAt: workStartedAt,
          });
        }
      };

      const workerCount = Math.min(TMDB_AUDIT_CONCURRENCY, tasks.length);
      await Promise.all(Array.from({ length: workerCount }, () => runWorker()));

      if (serverUnavailable) return;

      const wasCancelled = tmdbAuditCancelRef.current;
      const finishedAt = Date.now();
      const remainingCount = Math.max(0, tasks.length - processed);
      setTmdbRunStats({
        total: tasks.length,
        processed,
        resolved,
        skipped,
        failed,
        autoPendingCount: autoPendingCount + remainingCount,
        exceptionsCount,
        noPosterCount,
        currentLabel: wasCancelled
          ? `Interrompido (${remainingCount} restante(s)).`
          : 'Concluído.',
        active: false,
        cancelled: wasCancelled,
        startedAt: workStartedAt,
        finishedAt,
      });
      appendTmdbLog(
        `Auditoria ${wasCancelled ? 'interrompida' : 'concluída'}: ${resolved} resolvida(s), ${autoPendingCount + remainingCount} auto-pendente(s), ${exceptionsCount} exceção(ões) humana(s), ${noPosterCount} sem imagem (paus.), ${failed} erro(s).`,
      );
      pushToast(
        wasCancelled
          ? `Reprocessamento pausado: ${resolved} resolvida(s), ${remainingCount} restante(s).`
          : `Auditoria concluída: ${resolved} resolvida(s), ${exceptionsCount} exceção(ões), ${failed} erro(s).`,
        failed > 0 ? 'info' : 'success',
      );
    } finally {
      tmdbAuditCancelRef.current = false;
      const snap = getTmdbLogSnapshot();
      if (snap.runStats?.active) {
        setTmdbRunStats({ ...snap.runStats, active: false, finishedAt: Date.now() });
      }
      if (snap.status !== 'unavailable') {
        setTmdbWorkerStatus('idle', 'audit');
      }
    }
  }

  async function handleQuickLinkTmdb(
    groupId: string,
    candidate: TmdbSummaryItem,
    preloadedDossier?: TmdbDossier | null,
  ) {
    if (!user) return;
    const curMeta = animeMetadata[groupId] || { userStatus: null };
    const saved = await saveAnimeSeriesMetadata(user.id, groupId, {
      ...curMeta,
      tmdbId: candidate.id,
      tmdbMediaType: candidate.mediaType,
    });
    setAnimeMetadata((prev) => ({ ...prev, [groupId]: saved }));

    const matchedPreloaded =
      preloadedDossier &&
      preloadedDossier.id === candidate.id &&
      preloadedDossier.mediaType === candidate.mediaType
        ? preloadedDossier
        : null;
    const dossier =
      matchedPreloaded ||
      (await fetchTmdbDossierCloud(candidate.id, candidate.mediaType)).dossier;

    if (dossier) {
      const built = buildTmdbCoverCacheItem(dossier);
      const groupObj =
        watchGroupClassification.movieGroups.find((g) => g.id === groupId) ||
        watchGroupClassification.seriesGroups.find((g) => g.id === groupId);
      const nextItem =
        built.url || !groupObj ? built : { ...built, lastQueryRaw: groupObj.title };
      handleUpdateTmdbCoverCache({ [groupId]: nextItem });
      recordTmdbGroupOutcome(
        groupId,
        'saved',
        nextItem.url
          ? `Vínculo manual salvo (#${nextItem.id} ${nextItem.title})`
          : `Vínculo manual salvo (#${nextItem.id} ${nextItem.title}) sem imagem de pôster`,
      );
    } else {
      handleUpdateTmdbCoverCache({
        [groupId]: {
          id: candidate.id,
          mediaType: candidate.mediaType,
          url: candidate.posterUrl ?? null,
          title: candidate.title,
          ptTitle: candidate.ptTitle ?? null,
          originalTitle: candidate.originalTitle ?? null,
          englishTitle: candidate.englishTitle ?? null,
          originalLanguage: candidate.originalLanguage ?? null,
          year: candidate.year ?? null,
          matcherVersion: TMDB_MATCHER_VERSION,
        },
      });
      recordTmdbGroupOutcome(
        groupId,
        'saved',
        candidate.posterUrl
          ? `Vínculo manual salvo (#${candidate.id} ${candidate.title})`
          : `Vínculo manual salvo (#${candidate.id} ${candidate.title}) sem imagem de pôster`,
      );
    }

    const existingRejects = rejectedTmdbSuggestions[groupId];
    if (existingRejects?.length) {
      const candKey = `${candidate.mediaType}:${candidate.id}`;
      const remaining = existingRejects.filter((k) => k !== candKey && k !== '*');
      const nextRejects = { ...rejectedTmdbSuggestions };
      if (remaining.length > 0) nextRejects[groupId] = remaining;
      else delete nextRejects[groupId];
      setRejectedTmdbSuggestions(nextRejects);
      void setPreference(user.id, 'tmdb_review_rejections', nextRejects).catch(() => {});
    }

    pushToast(`Vinculado manualmente ao TMDB: ${candidate.title}.`, 'success');
  }

  async function handleRejectTmdbSuggestion(groupId: string, candidateKey?: string) {
    if (!user) return;
    const keyToStore = String(candidateKey || '*').trim() || '*';
    const current = rejectedTmdbSuggestions[groupId] || [];
    if (current.includes(keyToStore)) {
      pushToast('Sugestão já marcada como rejeitada.', 'info');
      return;
    }
    const nextList = [...new Set([...current, keyToStore])].slice(0, 30);
    const nextMap = { ...rejectedTmdbSuggestions, [groupId]: nextList };
    setRejectedTmdbSuggestions(nextMap);
    await setPreference(user.id, 'tmdb_review_rejections', nextMap);
    pushToast('Sugestão TMDB rejeitada.', 'info');
  }

  async function handleSaveChapterRef(id: number, count: number | null) {
    if (!user) return;
    const next = { ...chapterRefs };
    if (count) next[String(id)] = count;
    else delete next[String(id)];
    await setPreference(user.id, 'chapter_refs', next);
    setChapterRefs(next);
    pushToast('Referência de capítulos salva.', 'success');
  }

  async function handleImportRatingsFile(file: File) {
    if (!user) return;
    try {
      const parsed = JSON.parse(await file.text());
      const rawMangaMap = parsed.manga || parsed.ratings || parsed;
      const rawAnimeMap = parsed.anime || {};
      let total = 0;
      if (rawMangaMap && typeof rawMangaMap === 'object' && !Array.isArray(rawMangaMap)) {
        const normalizedMap: Record<string, Record<string, number>> = {};
        for (const [k, v] of Object.entries(rawMangaMap)) {
          if (v && typeof v === 'object') {
            normalizedMap[k] = normalizeCriticalDimensions(v as Record<string, unknown>);
          }
        }
        total += await saveBatchCriticalRatings(user.id, 'MANGA', normalizedMap);
        setMangaRatings((prev) => ({ ...prev, ...normalizedMap }));
      }
      if (rawAnimeMap && typeof rawAnimeMap === 'object' && !Array.isArray(rawAnimeMap)) {
        const normalizedMap: Record<string, Record<string, number>> = {};
        for (const [k, v] of Object.entries(rawAnimeMap)) {
          if (v && typeof v === 'object') {
            normalizedMap[k] = normalizeCriticalDimensions(v as Record<string, unknown>);
          }
        }
        total += await saveBatchCriticalRatings(user.id, 'ANIME', normalizedMap);
        setAnimeRatings((prev) => ({ ...prev, ...normalizedMap }));
      }
      pushToast(`${total} avaliações importadas.`, 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Arquivo inválido.', 'error');
    }
  }

  function handleExportRatings() {
    downloadJsonFile('manga-atlas-avaliacoes.json', {
      version: 2,
      exportedAt: new Date().toISOString(),
      manga: mangaRatings,
      anime: animeRatings,
    });
    pushToast('Avaliações exportadas.', 'success');
  }

  const mainViewStateScope = user?.id ? `main:${user.id}` : undefined;
  const sharedViewStateScope = sharedSlug ? `shared:${sharedSlug}` : undefined;

  function pushCurrentOriginToStack(
    rememberedPerson?: PersonDossierTarget | null,
    rememberedStudio?: StudioDossierTarget | null,
  ) {
    const currentScrollY = getCurrentWindowScrollY();
    if (workspaceStudio) {
      setDossierHistoryStack((prev) => [
        ...prev,
        {
          kind: 'studio',
          pageStudio: workspaceStudio,
          scrollY: currentScrollY,
          label: workspaceStudio.name,
          section,
        },
      ]);
      return true;
    }
    if (workspacePerson) {
      setDossierHistoryStack((prev) => [
        ...prev,
        {
          kind: 'person',
          pagePerson: workspacePerson,
          scrollY: currentScrollY,
          label: workspacePerson.name,
          section,
        },
      ]);
      return true;
    }
    if (dossierTarget) {
      const currentLabel = getDossierDisplayLabel(
        dossierTarget,
        animeMetadata,
        animeCoverCache,
        aliases,
      );
      setDossierHistoryStack((prev) => [
        ...prev,
        {
          kind: 'dossier',
          target: dossierTarget,
          scrollY: currentScrollY,
          label: currentLabel,
          section,
          ...(rememberedPerson ? { person: rememberedPerson } : {}),
          ...(rememberedStudio ? { studio: rememberedStudio } : {}),
        },
      ]);
      return true;
    }
    return false;
  }

  function openWorkspaceStudio(studio: StudioDossierTarget) {
    const pushed = pushCurrentOriginToStack(
      pendingPersonForNextBackRef.current,
      pendingStudioForNextBackRef.current,
    );
    pendingPersonForNextBackRef.current = null;
    pendingStudioForNextBackRef.current = null;
    if (!pushed) {
      const currentScrollY = getCurrentWindowScrollY();
      if (isViewStateSection(section) && mainViewStateScope) {
        saveWorkspaceViewState(mainViewStateScope, section, {
          scrollY: currentScrollY,
          originContext: section,
        });
      }
      setDossierHistoryStack((prev) => [
        ...prev,
        {
          kind: 'section',
          section,
          scrollY: currentScrollY,
          label: SECTION_META[section]?.title || 'biblioteca',
        },
      ]);
      dossierOriginSectionRef.current = isViewStateSection(section) ? section : null;
    }
    setDossierTarget(null);
    setWorkspacePerson(null);
    setGlobalTagFilter(null);
    setWorkspaceStudio(studio);
  }

  function openWorkspacePerson(person: PersonDossierTarget) {
    const pushed = pushCurrentOriginToStack(
      pendingPersonForNextBackRef.current,
      pendingStudioForNextBackRef.current,
    );
    pendingPersonForNextBackRef.current = null;
    pendingStudioForNextBackRef.current = null;
    if (!pushed) {
      const currentScrollY = getCurrentWindowScrollY();
      if (isViewStateSection(section) && mainViewStateScope) {
        saveWorkspaceViewState(mainViewStateScope, section, {
          scrollY: currentScrollY,
          originContext: section,
        });
      }
      setDossierHistoryStack((prev) => [
        ...prev,
        {
          kind: 'section',
          section,
          scrollY: currentScrollY,
          label: SECTION_META[section]?.title || 'biblioteca',
        },
      ]);
      dossierOriginSectionRef.current = isViewStateSection(section) ? section : null;
    }
    setDossierTarget(null);
    setWorkspaceStudio(null);
    setGlobalTagFilter(null);
    setWorkspacePerson(person);
  }

  function navigateToDossier(nextTarget: ModalTarget) {
    const rememberedPerson = pendingPersonForNextBackRef.current;
    const rememberedStudio = pendingStudioForNextBackRef.current;
    pendingPersonForNextBackRef.current = null;
    pendingStudioForNextBackRef.current = null;
    if (!dossierTarget && !workspaceStudio && !workspacePerson) {
      if (isViewStateSection(section) && mainViewStateScope) {
        const currentScrollY = getCurrentWindowScrollY();
        saveWorkspaceViewState(mainViewStateScope, section, {
          scrollY: currentScrollY,
          originContext: section,
        });
        dossierOriginSectionRef.current = section;
      } else {
        dossierOriginSectionRef.current = null;
      }
      setDossierInitialScrollY(null);
      setDossierInitialPerson(null);
      setDossierInitialStudio(null);
    } else {
      pushCurrentOriginToStack(rememberedPerson, rememberedStudio);
      setDossierInitialScrollY(null);
      setDossierInitialPerson(null);
      setDossierInitialStudio(null);
    }
    setWorkspaceStudio(null);
    setWorkspacePerson(null);
    setDossierTarget(nextTarget);
  }

  function restoreHistoryEntry(previous: DossierHistoryEntry) {
    setDossierInitialPerson(null);
    setDossierInitialStudio(null);
    setDossierInitialScrollY(null);
    if (previous.kind === 'studio' && previous.pageStudio) {
      setDossierTarget(null);
      setWorkspacePerson(null);
      setWorkspaceStudio(previous.pageStudio);
      return;
    }
    if (previous.kind === 'person' && previous.pagePerson) {
      setDossierTarget(null);
      setWorkspaceStudio(null);
      setWorkspacePerson(previous.pagePerson);
      return;
    }
    if (previous.target) {
      setWorkspaceStudio(null);
      setWorkspacePerson(null);
      setDossierInitialScrollY(previous.scrollY);
      setDossierInitialPerson(previous.person ?? null);
      setDossierInitialStudio(previous.studio ?? null);
      setDossierTarget(previous.target);
      return;
    }
    setWorkspaceStudio(null);
    setWorkspacePerson(null);
    setDossierTarget(null);
    if (previous.section) {
      setSection(previous.section);
      if (isViewStateSection(previous.section) && mainViewStateScope) {
        markPendingScrollRestore(mainViewStateScope, previous.section, previous.scrollY ?? 0);
      }
    }
  }

  function handleBackFromWorkspacePage() {
    if (dossierHistoryStack.length > 0) {
      const previous = dossierHistoryStack[dossierHistoryStack.length - 1];
      setDossierHistoryStack((prev) => prev.slice(0, -1));
      restoreHistoryEntry(previous);
      return;
    }
    setWorkspaceStudio(null);
    setWorkspacePerson(null);
    const origin = dossierOriginSectionRef.current;
    dossierOriginSectionRef.current = null;
    if (origin && mainViewStateScope) {
      const saved = readWorkspaceViewState(mainViewStateScope, origin);
      markPendingScrollRestore(mainViewStateScope, origin, saved?.scrollY ?? 0);
    }
  }

  function handleBackFromDossier() {
    if (dossierHistoryStack.length > 0) {
      const previous = dossierHistoryStack[dossierHistoryStack.length - 1];
      setDossierHistoryStack((prev) => prev.slice(0, -1));
      restoreHistoryEntry(previous);
      return;
    }
    setDossierInitialScrollY(null);
    setDossierInitialPerson(null);
    setDossierInitialStudio(null);
    setDossierTarget(null);
    const origin = dossierOriginSectionRef.current;
    dossierOriginSectionRef.current = null;
    if (origin && mainViewStateScope) {
      const saved = readWorkspaceViewState(mainViewStateScope, origin);
      markPendingScrollRestore(mainViewStateScope, origin, saved?.scrollY ?? 0);
    }
  }

  function clearMainDossierStack() {
    dossierOriginSectionRef.current = null;
    pendingPersonForNextBackRef.current = null;
    pendingStudioForNextBackRef.current = null;
    setDossierHistoryStack([]);
    setDossierInitialScrollY(null);
    setDossierInitialPerson(null);
    setDossierInitialStudio(null);
    setWorkspaceStudio(null);
    setWorkspacePerson(null);
  }

  function openComicDossier(comicId: string) {
    clearMainDossierStack();
    setDossierTarget(null);
    setGlobalTagFilter(null);
    setPendingComicId(comicId);
    setSection('quadrinhos');
  }

  function openBookDossier(bookId: string) {
    clearMainDossierStack();
    setDossierTarget(null);
    setGlobalTagFilter(null);
    setPendingBookId(bookId);
    setSection('livros');
  }

  function openMangaDossier(id: number, discoverMedia?: AniListMedia) {
    const existing = mangaEntries.find((e) => e.media.id === id);
    if (existing) {
      navigateToDossier({ kind: 'anilist', mediaType: 'MANGA', entry: existing });
    } else if (discoverMedia) {
      navigateToDossier({
        kind: 'anilist',
        mediaType: 'MANGA',
        entry: {
          media_type: 'MANGA',
          anilist_id: discoverMedia.id,
          media: discoverMedia,
          status: 'DISCOVER',
          progress: 0,
          score: 0,
        },
      });
    }
  }

  function openAnimeAniListDossier(id: number, discoverMedia?: AniListMedia) {
    const existing = animeEntries.find((e) => e.media.id === id);
    if (existing) {
      navigateToDossier({ kind: 'anilist', mediaType: 'ANIME', entry: existing });
    } else if (discoverMedia) {
      navigateToDossier({
        kind: 'anilist',
        mediaType: 'ANIME',
        entry: {
          media_type: 'ANIME',
          anilist_id: discoverMedia.id,
          media: discoverMedia,
          status: 'DISCOVER',
          progress: 0,
          score: 0,
        },
      });
    }
  }

  function openAnimeSeriesDossier(seriesId: string) {
    const group = animeGroups.find((g) => g.id === seriesId);
    if (group) {
      navigateToDossier({ kind: 'crunchyroll', group });
    }
  }

  function openTmdbDossier(
    tmdbId: number,
    mediaType: TmdbMediaType,
    preview?: TmdbSummaryItem,
  ) {
    const existingGroup = animeGroups.find((g) => {
      const kind = watchGroupClassification.kindById[g.id];
      if (kind !== 'series' && kind !== 'movie') return false;
      const expectedKind: WatchMediaKind = mediaType === 'movie' ? 'movie' : 'series';
      const meta = animeMetadata[g.id];
      const cached = tmdbCoverCache[g.id];
      if (meta?.tmdbId === tmdbId) {
        const metaType: TmdbMediaType | null =
          meta.tmdbMediaType === 'movie' || meta.tmdbMediaType === 'tv'
            ? meta.tmdbMediaType
            : cached?.mediaType === 'movie' || cached?.mediaType === 'tv'
              ? cached.mediaType
              : kind === 'movie'
                ? 'movie'
                : kind === 'series'
                  ? 'tv'
                  : null;
        return metaType === mediaType;
      }
      if (!cached?.unmatched && cached?.id === tmdbId) {
        const cachedType: TmdbMediaType | null =
          cached.mediaType === 'movie' || cached.mediaType === 'tv'
            ? cached.mediaType
            : kind === 'movie'
              ? 'movie'
              : kind === 'series'
                ? 'tv'
                : null;
        return cachedType === mediaType && kind === expectedKind;
      }
      return false;
    });
    if (existingGroup) {
      navigateToDossier({ kind: 'crunchyroll', group: existingGroup });
      return;
    }
    navigateToDossier({ kind: 'tmdb', mediaType, tmdbId, preview });
  }

  async function handleReclassifyWatchGroup(groupId: string, nextKind: WatchMediaKind | null) {
    if (!user) return;
    const next = { ...categoryOverrides };
    if (nextKind) next[groupId] = nextKind;
    else delete next[groupId];
    await setPreference(user.id, 'media_category_overrides', next);
    setCategoryOverrides(next);
    const label = nextKind === 'anime' ? 'Animes' : nextKind === 'series' ? 'Séries' : 'Filmes';
    pushToast(`Movido para ${label}.`, 'success');
  }

  async function handleSaveActivityDateOverride(
    itemKey: string,
    override: ActivityDateOverride | null,
  ) {
    if (!user || !itemKey) return;
    const next: ActivityDateOverridesMap = { ...activityDateOverrides };
    if (!override || override.mode === 'auto') {
      delete next[itemKey];
    } else {
      next[itemKey] = override;
    }
    const saved = await saveActivityDateOverrides(user.id, next);
    setActivityDateOverrides(saved);
  }

  async function handleSaveManualWatchEntry(entry: ManualWatchEntry | null, key: string) {
    if (!user || !key) return;
    const next: ManualWatchEntriesMap = { ...manualWatchEntries };
    if (!entry) {
      delete next[key];
    } else {
      next[key] = entry;
    }
    await setPreference(user.id, 'manual_watch_entries', next);
    setManualWatchEntries(next);
    pushToast(entry ? 'Registro manual salvo.' : 'Registro manual removido.', 'success');
  }

  async function handleDeleteFromAtlas(target: ModalTarget) {
    if (!user || userRole !== 'admin') {
      throw new Error('Apenas administradores podem excluir entradas do Atlas.');
    }
    if (target.kind === 'anilist') {
      await removeSingleLibraryEntry(user.id, target.mediaType, target.entry.media.id);
      const lib = await loadLibraryEntries(user.id);
      setMangaEntries(lib.mangas);
      setAnimeEntries(lib.animes);
      const manualKey = `anilist:${target.mediaType}:${target.entry.media.id}`;
      if (manualWatchEntries[manualKey]) {
        const nextManual = { ...manualWatchEntries };
        delete nextManual[manualKey];
        await setPreference(user.id, 'manual_watch_entries', nextManual);
        setManualWatchEntries(nextManual);
      }
      clearMainDossierStack();
      setDossierTarget(null);
      pushToast('Entrada excluída do Atlas.', 'success');
      return;
    }

    if (target.kind === 'crunchyroll') {
      const groupId = target.group.id;
      await removeWatchGroupFromCloud(user.id, groupId);
      setHiddenWatchGroupIds((prev) => (prev.includes(groupId) ? prev : [...prev, groupId]));
      setWatchEvents((prev) => prev.filter((ev) => ev.series_id !== groupId));
      const nextAnimeCache = { ...animeCoverCacheRef.current };
      if (groupId in nextAnimeCache) {
        delete nextAnimeCache[groupId];
        animeCoverCacheRef.current = nextAnimeCache;
        writeAnimeCoverCache(nextAnimeCache);
        setAnimeCoverCache(nextAnimeCache);
        void saveSyncedAnimeCoverCache(user.id, nextAnimeCache).catch(() => {});
      }
      const nextTmdbCache = { ...tmdbCoverCacheRef.current };
      if (groupId in nextTmdbCache) {
        delete nextTmdbCache[groupId];
        tmdbCoverCacheRef.current = nextTmdbCache;
        writeTmdbCoverCache(nextTmdbCache);
        setTmdbCoverCache(nextTmdbCache);
        void saveSyncedTmdbCoverCache(user.id, nextTmdbCache).catch(() => {});
      }
      const manualKey = `group:${groupId}`;
      if (manualWatchEntries[manualKey]) {
        const nextManual = { ...manualWatchEntries };
        delete nextManual[manualKey];
        await setPreference(user.id, 'manual_watch_entries', nextManual);
        setManualWatchEntries(nextManual);
      }
      clearMainDossierStack();
      setDossierTarget(null);
      pushToast('Entrada excluída do Atlas.', 'success');
      return;
    }

    if (target.kind === 'tmdb') {
      const manualKey = `tmdb:${target.mediaType}:${target.tmdbId}`;
      if (manualWatchEntries[manualKey]) {
        const nextManual = { ...manualWatchEntries };
        delete nextManual[manualKey];
        await setPreference(user.id, 'manual_watch_entries', nextManual);
        setManualWatchEntries(nextManual);
      }
      const matchingGroupIds = Object.entries(tmdbCoverCacheRef.current)
        .filter(([, item]) => item?.id === target.tmdbId && (!item.mediaType || item.mediaType === target.mediaType))
        .map(([gid]) => gid);
      for (const gid of matchingGroupIds) {
        await removeWatchGroupFromCloud(user.id, gid);
      }
      if (matchingGroupIds.length > 0) {
        const removedSet = new Set(matchingGroupIds);
        setHiddenWatchGroupIds((prev) => [...new Set([...prev, ...matchingGroupIds])]);
        setWatchEvents((prev) => prev.filter((ev) => !ev.series_id || !removedSet.has(ev.series_id)));
        const nextTmdbCache = { ...tmdbCoverCacheRef.current };
        let changedTmdb = false;
        for (const gid of matchingGroupIds) {
          if (gid in nextTmdbCache) {
            delete nextTmdbCache[gid];
            changedTmdb = true;
          }
        }
        if (changedTmdb) {
          tmdbCoverCacheRef.current = nextTmdbCache;
          writeTmdbCoverCache(nextTmdbCache);
          setTmdbCoverCache(nextTmdbCache);
          void saveSyncedTmdbCoverCache(user.id, nextTmdbCache).catch(() => {});
        }
        const nextAnimeCache = { ...animeCoverCacheRef.current };
        let changedAnime = false;
        for (const gid of matchingGroupIds) {
          if (gid in nextAnimeCache) {
            delete nextAnimeCache[gid];
            changedAnime = true;
          }
        }
        if (changedAnime) {
          animeCoverCacheRef.current = nextAnimeCache;
          writeAnimeCoverCache(nextAnimeCache);
          setAnimeCoverCache(nextAnimeCache);
          void saveSyncedAnimeCoverCache(user.id, nextAnimeCache).catch(() => {});
        }
      }
      clearMainDossierStack();
      setDossierTarget(null);
      pushToast('Entrada excluída do Atlas.', 'success');
    }
  }

  async function handleSaveAlias(id: number, alias: string) {
    if (!user) return;
    const next = { ...aliases };
    if (alias) next[String(id)] = alias;
    else delete next[String(id)];
    await setPreference(user.id, 'aliases', next);
    setAliases(next);
    const linkedEntry = animeEntriesRef.current.find((entry) => entry.media.id === id);
    const fallbackTitle = linkedEntry ? resolveMediaTitle(linkedEntry.media, next) : '';
    const nextTitle = alias || fallbackTitle;
    if (nextTitle) {
      const cachePatch: Record<string, AnimeCoverCacheItem> = {};
      for (const [gid, item] of Object.entries(animeCoverCacheRef.current)) {
        if (!item || item.unmatched) continue;
        const metaId = animeMetadata[gid]?.anilistId;
        if (item.id === id || metaId === id) {
          cachePatch[gid] = { ...item, title: nextTitle };
        }
      }
      if (Object.keys(cachePatch).length > 0) {
        handleUpdateAnimeCoverCache(cachePatch, { flush: true });
      }
    }
    pushToast('Título preferido atualizado.', 'success');
  }

  const sharedWatchGroups = useMemo(
    () => (sharedProfile ? groupWatchEventsBySeries(sharedProfile.watchEvents || []) : []),
    [sharedProfile],
  );

  const sharedClassification = useMemo(() => {
    if (!sharedProfile) {
      return {
        kindById: {} as Record<string, WatchMediaKind>,
        animeOnlyGroups: [] as AnimeSeriesGroup[],
        seriesGroups: [] as AnimeSeriesGroup[],
        movieGroups: [] as AnimeSeriesGroup[],
        animeOnlyWatchEvents: [] as WatchEvent[],
        mergedGroups: [] as AnimeSeriesGroup[],
      };
    }
    return classifyCatalogWatchGroups({
      groups: sharedWatchGroups,
      animeEntries: sharedProfile.animes || [],
      animeCoverCache: buildStableAnimeCacheForClassify(sharedProfile.animeCoverCache || {}),
      tmdbCoverCache: buildStableTmdbCacheForClassify(sharedProfile.tmdbCoverCache || {}),
      manualTmdbMeta: buildStableManualTmdbMeta(sharedProfile.animeMetadata || {}),
      aliases: sharedProfile.aliases || {},
      categoryOverrides: sharedProfile.categoryOverrides || {},
    });
  }, [sharedProfile, sharedWatchGroups]);

  const sharedUnifiedAnimeCount = useMemo(() => {
    if (!sharedProfile) return 0;
    return countUnifiedAnimes(
      (sharedProfile.animes || []).filter((e) => e.media.format !== 'MOVIE'),
      sharedClassification.animeOnlyGroups,
      sharedProfile.animeMetadata || {},
      sharedProfile.animeCoverCache || {},
      sharedProfile.aliases || {},
    );
  }, [sharedProfile, sharedClassification.animeOnlyGroups]);

  const exitSharedMode = () => {
    if (sharedSlug) {
      clearWorkspaceViewStatesForScope(`shared:${sharedSlug}`);
    }
    sharedDossierOriginSectionRef.current = null;
    setSharedDossierHistoryStack([]);
    setSharedDossierInitialScrollY(null);
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete('share');
      window.history.replaceState({}, '', url.pathname + url.search + url.hash);
    } catch {
      // ignore
    }
    setSharedSlug(null);
    setSharedProfile(null);
    setSharedError(null);
    setSharedDossierTarget(null);
    setSharedTagFilter(null);
  };

  if (sharedSlug) {
    if (sharedLoading) {
      return (
        <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-[#090d14] text-[#eab56b]">
          <div className="h-10 w-10 animate-spin rounded-full border-2 border-[#253145] border-t-[#eab56b]" />
          <p className="text-sm font-medium text-[#cbd5e1]">Carregando perfil compartilhado…</p>
        </div>
      );
    }
    if (sharedError || !sharedProfile) {
      return (
        <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-[#090d14] px-4 text-center">
          <h1 className="font-display text-2xl font-bold text-white">Perfil indisponível</h1>
          <p className="max-w-md text-sm text-[#9eb0c7]">
            {sharedError || 'Este link de compartilhamento não existe ou foi desativado pelo dono.'}
          </p>
          <button
            type="button"
            onClick={exitSharedMode}
            className="rounded-xl bg-[#eab56b] px-5 py-2.5 text-sm font-bold text-[#140e06]"
          >
            Voltar para o Atlas
          </button>
        </div>
      );
    }

    const allowedSections = (sharedProfile.share.sections || ['perfil']) as MainSection[];
    const effectiveSection = allowedSections.includes(sharedSection)
      ? sharedSection
      : allowedSections[0] || 'perfil';
    const spMangas = sharedProfile.mangas || [];
    const spAnimes = sharedProfile.animes || [];
    const spAliases = sharedProfile.aliases || {};
    const spMeta = sharedProfile.animeMetadata || {};
    const spAnimeCache = sharedProfile.animeCoverCache || {};
    const spTmdbCache = sharedProfile.tmdbCoverCache || {};
    const spComics = sharedProfile.comics || [];
    const spReviews = sharedProfile.reviews || [];
    const spOwnerName = sharedProfile.owner.displayName || 'Usuário Atlas';

    const navigateToSharedDossier = (nextTarget: ModalTarget) => {
      if (!sharedDossierTarget) {
        if (isViewStateSection(effectiveSection) && sharedViewStateScope) {
          const currentScrollY = getCurrentWindowScrollY();
          saveWorkspaceViewState(sharedViewStateScope, effectiveSection, {
            scrollY: currentScrollY,
            originContext: effectiveSection,
          });
          sharedDossierOriginSectionRef.current = effectiveSection;
        } else {
          sharedDossierOriginSectionRef.current = null;
        }
        setSharedDossierInitialScrollY(null);
      } else {
        const currentLabel = getDossierDisplayLabel(
          sharedDossierTarget,
          spMeta,
          spAnimeCache,
          spAliases,
        );
        const currentScrollY = getCurrentWindowScrollY();
        setSharedDossierHistoryStack((prev) => [
          ...prev,
          { target: sharedDossierTarget, scrollY: currentScrollY, label: currentLabel },
        ]);
        setSharedDossierInitialScrollY(null);
      }
      setSharedDossierTarget(nextTarget);
    };
    const handleBackFromSharedDossier = () => {
      if (sharedDossierHistoryStack.length > 0) {
        const previous = sharedDossierHistoryStack[sharedDossierHistoryStack.length - 1];
        setSharedDossierHistoryStack((prev) => prev.slice(0, -1));
        setSharedDossierInitialScrollY(previous.scrollY);
        setSharedDossierTarget(previous.target ?? null);
        return;
      }
      setSharedDossierInitialScrollY(null);
      setSharedDossierTarget(null);
      const origin = sharedDossierOriginSectionRef.current;
      sharedDossierOriginSectionRef.current = null;
      if (origin && sharedViewStateScope) {
        const saved = readWorkspaceViewState(sharedViewStateScope, origin);
        markPendingScrollRestore(sharedViewStateScope, origin, saved?.scrollY ?? 0);
      }
    };
    const sharedBackLabel =
      sharedDossierHistoryStack.length > 0
        ? `Voltar para ${sharedDossierHistoryStack[sharedDossierHistoryStack.length - 1].label}`
        : 'Voltar para a biblioteca';

    const openSharedManga = (id: number, discoverMedia?: AniListMedia) => {
      const existing = spMangas.find((e) => e.media.id === id);
      if (existing) navigateToSharedDossier({ kind: 'anilist', mediaType: 'MANGA', entry: existing });
      else if (discoverMedia) {
        navigateToSharedDossier({
          kind: 'anilist',
          mediaType: 'MANGA',
          entry: { media_type: 'MANGA', anilist_id: discoverMedia.id, media: discoverMedia, status: 'DISCOVER', progress: 0, score: 0 },
        });
      }
    };
    const openSharedAnimeAniList = (id: number, discoverMedia?: AniListMedia) => {
      const existing = spAnimes.find((e) => e.media.id === id);
      if (existing) navigateToSharedDossier({ kind: 'anilist', mediaType: 'ANIME', entry: existing });
      else if (discoverMedia) {
        navigateToSharedDossier({
          kind: 'anilist',
          mediaType: 'ANIME',
          entry: { media_type: 'ANIME', anilist_id: discoverMedia.id, media: discoverMedia, status: 'DISCOVER', progress: 0, score: 0 },
        });
      }
    };
    const spDateOverrides = sharedProfile.activityDateOverrides || {};
    const allMergedShared = sharedClassification.mergedGroups;
    const openSharedWatchGroup = (seriesId: string) => {
      const group =
        allMergedShared.find((g) => g.id === seriesId) ||
        sharedWatchGroups.find((g) => g.id === seriesId);
      if (group) navigateToSharedDossier({ kind: 'crunchyroll', group });
    };
    const openSharedTmdb = (tmdbId: number, mediaType: TmdbMediaType, preview?: TmdbSummaryItem) => {
      const matchTmdb = (g: AnimeSeriesGroup) => {
        const meta = spMeta[g.id];
        const cached = spTmdbCache[g.id];
        const kind = sharedClassification.kindById[g.id];
        const inferredFromKind: TmdbMediaType | null =
          kind === 'movie' ? 'movie' : kind === 'series' ? 'tv' : null;
        if (meta?.tmdbId === tmdbId) {
          const metaType: TmdbMediaType | null =
            meta.tmdbMediaType === 'movie' || meta.tmdbMediaType === 'tv'
              ? meta.tmdbMediaType
              : cached?.mediaType === 'movie' || cached?.mediaType === 'tv'
                ? cached.mediaType
                : inferredFromKind;
          return metaType === mediaType;
        }
        if (!cached?.unmatched && cached?.id === tmdbId) {
          const cachedType: TmdbMediaType | null =
            cached.mediaType === 'movie' || cached.mediaType === 'tv'
              ? cached.mediaType
              : inferredFromKind;
          return cachedType === mediaType;
        }
        return false;
      };
      const group = allMergedShared.find(matchTmdb) || sharedWatchGroups.find(matchTmdb);
      if (group) navigateToSharedDossier({ kind: 'crunchyroll', group });
      else navigateToSharedDossier({ kind: 'tmdb', mediaType, tmdbId, preview });
    };

    const spMetaTitle = sharedDossierTarget
      ? {
          title: 'Dossiê da Obra',
          subtitle:
            sharedDossierTarget.kind === 'crunchyroll'
              ? resolveWatchGroupTitle(
                  sharedDossierTarget.group,
                  spMeta[sharedDossierTarget.group.id],
                  null,
                  spAnimeCache[sharedDossierTarget.group.id],
                  spAliases,
                )
              : sharedDossierTarget.kind === 'tmdb'
                ? sharedDossierTarget.preview?.title || 'Detalhes completos'
                : resolveMediaTitle(sharedDossierTarget.entry.media, spAliases) || 'Detalhes completos',
        }
      : SECTION_META[effectiveSection];

    const noopAsync = async () => {};

    return (
      <div className="flex min-h-screen flex-col bg-[#090d14] text-[#eef2f7]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-emerald-400/25 bg-[#0c1a18] px-4 py-2 text-xs text-emerald-100">
          <span>
            Visualizando biblioteca compartilhada de <strong>{spOwnerName}</strong> · Somente leitura (filtros, links e dossiês ativos)
          </span>
          <button
            type="button"
            onClick={exitSharedMode}
            className="rounded-lg border border-emerald-400/35 bg-emerald-500/15 px-3 py-1 font-semibold text-emerald-100 hover:bg-emerald-500/25"
          >
            {user ? 'Voltar para minha conta' : 'Entrar no Atlas'}
          </button>
        </div>

        <div className="flex flex-1 flex-col lg:flex-row">
          <SidebarNav
            section={effectiveSection}
            onSelectSection={(next) => {
              sharedDossierOriginSectionRef.current = null;
              setSharedDossierHistoryStack([]);
              setSharedDossierInitialScrollY(null);
              setSharedDossierTarget(null);
              setSharedTagFilter(null);
              setSharedSection(next);
            }}
            collapsed={sidebarCollapsed}
            onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
            userEmail="Visualização somente leitura"
            username={spOwnerName}
            userRole={sharedProfile.owner.role}
            syncing={false}
            onSyncAniList={() => {}}
            onEditProfile={() => {}}
            onSignOut={() => {}}
            readOnly
            allowedSections={allowedSections}
            counts={{
              mangas: spMangas.length,
              animes: sharedUnifiedAnimeCount,
              series: sharedClassification.seriesGroups.length,
              filmes: sharedClassification.movieGroups.length,
              quadrinhos: spComics.length,
              criticas: spReviews.length,
              ongoingPending: 0,
              auditIssues: 0,
            }}
            contextualTitle={spMetaTitle.title}
            contextualSubtitle={spMetaTitle.subtitle}
            mobileSearchSlot={
              <GlobalSearchBar
                compact
                mangaEntries={spMangas}
                animeEntries={spAnimes}
                comicsEntries={spComics}
                animeGroups={sharedClassification.animeOnlyGroups}
                seriesGroups={sharedClassification.seriesGroups}
                movieGroups={sharedClassification.movieGroups}
                animeMetadata={spMeta}
                animeCoverCache={spAnimeCache}
                tmdbCoverCache={spTmdbCache}
                aliases={spAliases}
                onOpenManga={(id) => openSharedManga(id)}
                onOpenAnimeAniList={(id) => openSharedAnimeAniList(id)}
                onOpenAnimeSeries={(id) => openSharedWatchGroup(id)}
                onOpenComic={(cid) => {
                  setSharedDossierTarget(null);
                  setPendingComicId(cid);
                  setSection('quadrinhos');
                }}
              />
            }
          />

          <div className="flex min-w-0 flex-1 flex-col">
            <DesktopContextBar
              title={spMetaTitle.title}
              subtitle={spMetaTitle.subtitle}
              syncing={false}
              onSyncAniList={() => {}}
              onEditProfile={() => {}}
              readOnly
              searchSlot={
                <GlobalSearchBar
                  mangaEntries={spMangas}
                  animeEntries={spAnimes}
                  comicsEntries={spComics}
                  animeGroups={sharedClassification.animeOnlyGroups}
                  seriesGroups={sharedClassification.seriesGroups}
                  movieGroups={sharedClassification.movieGroups}
                  animeMetadata={spMeta}
                  animeCoverCache={spAnimeCache}
                  tmdbCoverCache={spTmdbCache}
                  aliases={spAliases}
                  onOpenManga={(id) => openSharedManga(id)}
                  onOpenAnimeAniList={(id) => openSharedAnimeAniList(id)}
                  onOpenAnimeSeries={(id) => openSharedWatchGroup(id)}
                  onOpenComic={(cid) => {
                    setSharedDossierTarget(null);
                    setPendingComicId(cid);
                    setSection('quadrinhos');
                  }}
                />
              }
            />

            <main
              className={
                !sharedDossierTarget && !sharedTagFilter && effectiveSection === 'perfil'
                  ? 'w-full flex-1'
                  : 'mx-auto w-full max-w-[1440px] flex-1 px-4 py-7 sm:px-6 lg:px-8'
              }
            >
              {sharedDossierTarget ? (
                <MediaDossier
                  target={sharedDossierTarget}
                  watchGroupKind={
                    sharedDossierTarget.kind === 'crunchyroll'
                      ? sharedClassification.kindById[sharedDossierTarget.group.id]
                      : undefined
                  }
                  allMangaEntries={spMangas}
                  allAnimeEntries={spAnimes}
                  comicsEntries={sharedProfile.comics || []}
                  animeGroups={sharedClassification.animeOnlyGroups}
                  allWatchGroups={[
                    ...sharedClassification.animeOnlyGroups,
                    ...sharedClassification.seriesGroups,
                    ...sharedClassification.movieGroups,
                  ]}
                  seriesGroups={sharedClassification.seriesGroups}
                  movieGroups={sharedClassification.movieGroups}
                  aliases={spAliases}
                  chapterRefs={sharedProfile.chapterRefs || {}}
                  chapterSources={sharedProfile.chapterSources || {}}
                  animeMetadata={spMeta}
                  animeCoverCache={spAnimeCache}
                  tmdbCoverCache={spTmdbCache}
                  mangaRatings={sharedProfile.mangaRatings || {}}
                  animeRatings={sharedProfile.animeRatings || {}}
                  onBack={handleBackFromSharedDossier}
                  backLabel={sharedBackLabel}
                  initialScrollY={sharedDossierInitialScrollY}
                  onEditModal={() => {}}
                  onSaveCrunchyMetadata={noopAsync}
                  onOpenManga={(id, dm) => openSharedManga(id, dm)}
                  onOpenAnimeAniList={(id, dm) => openSharedAnimeAniList(id, dm)}
                  onOpenAnimeSeries={openSharedWatchGroup}
                  onOpenTmdb={openSharedTmdb}
                  onOpenComic={(cid) => {
                    setSharedDossierTarget(null);
                    setPendingComicId(cid);
                    setSection('quadrinhos');
                  }}
                  onSelectTag={(tag) => {
                    sharedDossierOriginSectionRef.current = null;
                    setSharedDossierHistoryStack([]);
                    setSharedDossierInitialScrollY(null);
                    setSharedDossierTarget(null);
                    setSharedTagFilter(tag);
                  }}
                  readOnly
                  preloadedReviews={spReviews}
                />
              ) : sharedTagFilter ? (
                <GlobalTagResultsView
                  tagName={sharedTagFilter}
                  mangaEntries={spMangas}
                  animeEntries={spAnimes}
                  animeGroups={sharedClassification.animeOnlyGroups}
                  seriesGroups={sharedClassification.seriesGroups}
                  movieGroups={sharedClassification.movieGroups}
                  animeMetadata={spMeta}
                  animeCoverCache={spAnimeCache}
                  tmdbCoverCache={spTmdbCache}
                  aliases={spAliases}
                  onClear={() => setSharedTagFilter(null)}
                  onOpenManga={(id, dm) => openSharedManga(id, dm)}
                  onOpenAnimeAniList={(id, dm) => openSharedAnimeAniList(id, dm)}
                  onOpenAnimeSeries={openSharedWatchGroup}
                />
              ) : effectiveSection === 'perfil' ? (
                <ProfileView
                  username={sharedProfile.owner.anilistUsername || spOwnerName}
                  currentUserId={sharedProfile.owner.userId}
                  userRole={sharedProfile.owner.role}
                  readOnly
                  mangaEntries={spMangas}
                  animeEntries={spAnimes}
                  seriesGroups={sharedClassification.seriesGroups}
                  movieGroups={sharedClassification.movieGroups}
                  comicsEntries={sharedProfile.comics || []}
                  watchEvents={sharedClassification.animeOnlyWatchEvents}
                  animeGroups={sharedClassification.animeOnlyGroups}
                  animeMetadata={spMeta}
                  animeCoverCache={spAnimeCache}
                  tmdbCoverCache={spTmdbCache}
                  aliases={spAliases}
                  chapterRefs={sharedProfile.chapterRefs || {}}
                  chapterSources={sharedProfile.chapterSources || {}}
                  mangaRatings={sharedProfile.mangaRatings || {}}
                  animeRatings={sharedProfile.animeRatings || {}}
                  userReviews={spReviews}
                  activities={sharedProfile.activities || []}
                  activityError=""
                  activityLoading={false}
                  animeLastSync={sharedProfile.lastSync?.anime || null}
                  onRefreshActivity={() => {}}
                  onRefreshChapterSources={noopAsync}
                  bannerPref={sharedProfile.banners?.profile || { mode: 'automatic' }}
                  onSaveBanner={noopAsync}
                  onUploadBanner={noopAsync}
                  onOpenManga={(id, dm) => openSharedManga(id, dm)}
                  onOpenAnimeSeries={openSharedWatchGroup}
                  onOpenAnimeAniList={(id, dm) => openSharedAnimeAniList(id, dm)}
                  onOpenTmdb={(id, mt) => openSharedTmdb(id, mt)}
                  onOpenComic={(id) => {
                    setSharedDossierTarget(null);
                    setPendingComicId(id);
                    setSharedSection('quadrinhos');
                  }}
                  onNavigateSection={(next) => {
                    if (allowedSections.includes(next)) {
                      setSharedTagFilter(null);
                      setSharedSection(next);
                    }
                  }}
                />
              ) : effectiveSection === 'acompanhamento' ? (
                <TrackingHubView
                  mangaEntries={spMangas}
                  animeEntries={spAnimes}
                  animeGroups={sharedClassification.animeOnlyGroups}
                  animeMetadata={spMeta}
                  animeCoverCache={spAnimeCache}
                  aliases={spAliases}
                  chapterRefs={sharedProfile.chapterRefs || {}}
                  chapterSources={sharedProfile.chapterSources || {}}
                  onRefreshChapterSources={noopAsync}
                  onSaveChapterRef={noopAsync}
                  onOpenManga={(id) => openSharedManga(id)}
                  onOpenAnimeAniList={(id) => openSharedAnimeAniList(id)}
                  onOpenAnimeSeries={openSharedWatchGroup}
                />
              ) : effectiveSection === 'mangas' ? (
                <MangaWorkspace
                  viewStateScope={sharedViewStateScope}
                  entries={spMangas}
                  aliases={spAliases}
                  chapterRefs={sharedProfile.chapterRefs || {}}
                  chapterSources={sharedProfile.chapterSources || {}}
                  bannerPref={sharedProfile.banners?.mangas || { mode: 'automatic' }}
                  missingStaffCount={0}
                  onSaveBanner={noopAsync}
                  onUploadBanner={noopAsync}
                  onRefreshChapterSources={noopAsync}
                  onOpenManga={(id) => openSharedManga(id)}
                  activityDateOverrides={spDateOverrides}
                  mangaRatings={sharedProfile.mangaRatings || {}}
                />
              ) : effectiveSection === 'animes' ? (
                <AnimeWorkspace
                  viewStateScope={sharedViewStateScope}
                  animeEntries={spAnimes.filter((e) => e.media.format !== 'MOVIE')}
                  animeLastSync={sharedProfile.lastSync?.anime || null}
                  watchEvents={sharedClassification.animeOnlyWatchEvents}
                  animeGroups={sharedClassification.animeOnlyGroups}
                  animeMetadata={spMeta}
                  animeCoverCache={spAnimeCache}
                  aliases={spAliases}
                  readOnly
                  activities={sharedProfile.activities || []}
                  activityDateOverrides={spDateOverrides}
                  animeRatings={sharedProfile.animeRatings || {}}
                  bannerPref={sharedProfile.banners?.animes || { mode: 'automatic' }}
                  onSaveBanner={noopAsync}
                  onUploadBanner={noopAsync}
                  onOpenAnimeSeries={openSharedWatchGroup}
                  onOpenAnimeAniList={(id) => openSharedAnimeAniList(id)}
                />
              ) : effectiveSection === 'series' ? (
                <SeriesMoviesWorkspace
                  key="series"
                  viewStateScope={sharedViewStateScope}
                  mode="series"
                  groups={sharedClassification.seriesGroups}
                  animeMetadata={spMeta}
                  tmdbCoverCache={spTmdbCache}
                  activityDateOverrides={spDateOverrides}
                  userReviews={spReviews}
                  readOnly
                  bannerPref={sharedProfile.banners?.series || { mode: 'automatic' }}
                  onSaveBanner={noopAsync}
                  onUploadBanner={noopAsync}
                  onOpenGroup={openSharedWatchGroup}
                />
              ) : effectiveSection === 'filmes' ? (
                <SeriesMoviesWorkspace
                  key="movie"
                  viewStateScope={sharedViewStateScope}
                  mode="movie"
                  groups={sharedClassification.movieGroups}
                  animeMovieEntries={spAnimes.filter((e) => e.media.format === 'MOVIE')}
                  aliases={spAliases}
                  onOpenAnimeAniList={(id) => openSharedAnimeAniList(id)}
                  animeMetadata={spMeta}
                  tmdbCoverCache={spTmdbCache}
                  activityDateOverrides={spDateOverrides}
                  userReviews={spReviews}
                  readOnly
                  bannerPref={sharedProfile.banners?.filmes || { mode: 'automatic' }}
                  onSaveBanner={noopAsync}
                  onUploadBanner={noopAsync}
                  onOpenGroup={openSharedWatchGroup}
                />
              ) : effectiveSection === 'quadrinhos' ? (
                <ComicsWorkspace
                  viewStateScope={sharedViewStateScope}
                  comics={spComics}
                  allAnimeEntries={spAnimes}
                  allMangaEntries={spMangas}
                  seriesGroups={sharedClassification.seriesGroups}
                  movieGroups={sharedClassification.movieGroups}
                  tmdbCoverCache={spTmdbCache}
                  aliases={spAliases}
                  onOpenAnimeAniList={(id) => openSharedAnimeAniList(id)}
                  onOpenManga={(id) => openSharedManga(id)}
                  onOpenTmdb={openSharedTmdb}
                  initialSelectedComicId={pendingComicId}
                  onConsumeInitialComic={() => setPendingComicId(null)}
                  readOnly
                  preloadedReviews={spReviews}
                />
              ) : effectiveSection === 'criticas' ? (
                <ReviewsHubView
                  readOnly
                  preloadedReviews={spReviews}
                  ownerDisplayName={spOwnerName}
                  mangaEntries={spMangas}
                  animeEntries={spAnimes}
                  animeGroups={sharedClassification.animeOnlyGroups}
                  seriesGroups={sharedClassification.seriesGroups}
                  movieGroups={sharedClassification.movieGroups}
                  comics={spComics}
                  animeMetadata={spMeta}
                  animeCoverCache={spAnimeCache}
                  tmdbCoverCache={spTmdbCache}
                  aliases={spAliases}
                  onOpenCatalogItem={(item) => {
                    if (item.category === 'manga' && item.anilistId) {
                      openSharedManga(item.anilistId);
                    } else if (item.category === 'anime' && item.anilistId) {
                      openSharedAnimeAniList(item.anilistId);
                    } else if (item.groupId) {
                      const allG = [
                        ...sharedClassification.animeOnlyGroups,
                        ...sharedClassification.seriesGroups,
                        ...sharedClassification.movieGroups,
                      ];
                      const found = allG.find((g) => g.id === item.groupId);
                      if (found) openSharedWatchGroup(found.id);
                    } else if (item.category === 'comic') {
                      setSharedSection('quadrinhos');
                    }
                  }}
                />
              ) : effectiveSection === 'ranking' ? (
                <RatingsRankingView
                  mangaEntries={spMangas}
                  animeEntries={spAnimes}
                  mangaRatings={sharedProfile.mangaRatings || {}}
                  animeRatings={sharedProfile.animeRatings || {}}
                  aliases={spAliases}
                  onOpenManga={(id) => openSharedManga(id)}
                  onOpenAnimeAniList={(id) => openSharedAnimeAniList(id)}
                  onExportRatings={() => {}}
                  onImportRatings={noopAsync}
                />
              ) : effectiveSection === 'estatisticas' ? (
                <StatsActivityView
                  mangaEntries={spMangas}
                  animeEntries={spAnimes}
                  watchEvents={sharedClassification.animeOnlyWatchEvents}
                  animeGroups={sharedClassification.animeOnlyGroups}
                  animeMetadata={spMeta}
                  animeCoverCache={spAnimeCache}
                  mangaRatings={sharedProfile.mangaRatings || {}}
                  animeRatings={sharedProfile.animeRatings || {}}
                  activities={sharedProfile.activities || []}
                  activityLoading={false}
                  activityError=""
                  aliases={spAliases}
                  onRefreshActivity={() => {}}
                  onOpenWrapped={() => allowedSections.includes('retrospectiva') && setSharedSection('retrospectiva')}
                  onOpenManga={(id) => openSharedManga(id)}
                  onOpenAnimeAniList={(id) => openSharedAnimeAniList(id)}
                  onOpenAnimeSeries={openSharedWatchGroup}
                />
              ) : (
                <WrappedView
                  username={sharedProfile.owner.anilistUsername || spOwnerName}
                  activities={sharedProfile.activities || []}
                  activityLoading={false}
                  activityError=""
                  activityLastSyncedAt={sharedProfile.activityLastSyncedAt ?? null}
                  activityPartial={false}
                  mangaEntries={spMangas}
                  animeEntries={spAnimes}
                  watchEvents={sharedClassification.animeOnlyWatchEvents}
                  animeMetadata={spMeta}
                  animeCoverCache={spAnimeCache}
                  mangaRatings={sharedProfile.mangaRatings || {}}
                  animeRatings={sharedProfile.animeRatings || {}}
                  aliases={spAliases}
                  onRefreshActivity={() => {}}
                  onOpenManga={(id) => openSharedManga(id)}
                  onOpenAnimeAniList={(id) => openSharedAnimeAniList(id)}
                  onOpenAnimeSeries={openSharedWatchGroup}
                />
              )}
            </main>
          </div>
        </div>
      </div>
    );
  }

  if (!authReady || loadingAccount) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-[#090d14] text-[#eab56b]">
        <div className="h-10 w-10 animate-spin rounded-full border-2 border-[#253145] border-t-[#eab56b]" />
        <p className="text-sm font-medium text-[#cbd5e1]">Carregando Atlas…</p>
      </div>
    );
  }

  if (!user) {
    return <AuthGate initialError={authError} />;
  }

  const activeMeta = workspaceStudio
    ? {
        title: workspaceStudio.name,
        subtitle: 'Estúdio / Produtora · página dedicada',
      }
    : workspacePerson
      ? {
          title: workspacePerson.name,
          subtitle: workspacePerson.role || 'Ficha de pessoa · página dedicada',
        }
      : dossierTarget
        ? {
            title: 'Dossiê da Obra',
            subtitle:
              dossierTarget.kind === 'crunchyroll'
                ? resolveWatchGroupTitle(
                    dossierTarget.group,
                    animeMetadata[dossierTarget.group.id],
                    null,
                    animeCoverCache[dossierTarget.group.id],
                    aliases,
                  )
                : dossierTarget.kind === 'tmdb'
                  ? dossierTarget.preview?.title || 'Detalhes completos (TMDB)'
                  : resolveMediaTitle(dossierTarget.entry.media, aliases) || 'Detalhes completos',
          }
        : SECTION_META[section];

  const mainBackLabel =
    dossierHistoryStack.length > 0
      ? `Voltar para ${dossierHistoryStack[dossierHistoryStack.length - 1].label}`
      : 'Voltar para a biblioteca';

  return (
    <div className="flex min-h-screen flex-col bg-[#090d14] text-[#eef2f7] lg:flex-row">
      <SidebarNav
        section={section}
        onSelectSection={(next) => {
          clearMainDossierStack();
          setDossierTarget(null);
          setGlobalTagFilter(null);
          setWorkspaceStudio(null);
          setWorkspacePerson(null);
          setSection(next);
        }}
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
        userId={user.id}
        userEmail={user.email || 'Conta autenticada'}
        username={username}
        userRole={userRole}
        syncing={syncing}
        syncStatusLabel={syncStatusLabel}
        onSyncAniList={() => void handleFullSync()}
        onEditProfile={() => {
          setProfileNameDraft(username);
          setProfileEditOpen(true);
        }}
        onShareProfile={() => setShareModalOpen(true)}
        onSignOut={async () => {
          await getSupabase().auth.signOut();
        }}
        counts={{
          mangas: mangaEntries.length,
          animes: ownerUnifiedAnimeCount,
          series: watchGroupClassification.seriesGroups.length,
          filmes: watchGroupClassification.movieGroups.length,
          quadrinhos: comics.length,
          livros: ownerBooks.length,
          ongoingPending: ongoingPendingCount,
          auditIssues: auditIssues.length,
        }}
        contextualTitle={activeMeta.title}
        contextualSubtitle={activeMeta.subtitle}
        mobileSearchSlot={
          <GlobalSearchBar
            compact
            mangaEntries={mangaEntries}
            animeEntries={animeEntries}
            comicsEntries={comics}
            animeGroups={watchGroupClassification.animeOnlyGroups}
            seriesGroups={watchGroupClassification.seriesGroups}
            movieGroups={watchGroupClassification.movieGroups}
            animeMetadata={animeMetadata}
            animeCoverCache={animeCoverCache}
            tmdbCoverCache={tmdbCoverCache}
            aliases={aliases}
            manualWatchEntries={manualWatchEntries}
            onOpenManga={(id) => openMangaDossier(id)}
            onOpenAnimeAniList={(id) => openAnimeAniListDossier(id)}
            onOpenAnimeSeries={(id) => openAnimeSeriesDossier(id)}
            onOpenTmdb={openTmdbDossier}
            onOpenComic={openComicDossier}
            onOpenStudio={openWorkspaceStudio}
            onOpenPerson={openWorkspacePerson}
          />
        }
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <DesktopContextBar
          title={activeMeta.title}
          subtitle={activeMeta.subtitle}
          syncing={syncing}
          syncStatusLabel={syncStatusLabel}
          onSyncAniList={() => void handleFullSync()}
          onEditProfile={() => {
            setProfileNameDraft(username);
            setProfileEditOpen(true);
          }}
          onShareProfile={() => setShareModalOpen(true)}
          searchSlot={
            <GlobalSearchBar
              mangaEntries={mangaEntries}
              animeEntries={animeEntries}
              comicsEntries={comics}
              animeGroups={watchGroupClassification.animeOnlyGroups}
              seriesGroups={watchGroupClassification.seriesGroups}
              movieGroups={watchGroupClassification.movieGroups}
              animeMetadata={animeMetadata}
              animeCoverCache={animeCoverCache}
              tmdbCoverCache={tmdbCoverCache}
              aliases={aliases}
              manualWatchEntries={manualWatchEntries}
              onOpenManga={(id) => openMangaDossier(id)}
              onOpenAnimeAniList={(id) => openAnimeAniListDossier(id)}
              onOpenAnimeSeries={(id) => openAnimeSeriesDossier(id)}
              onOpenTmdb={openTmdbDossier}
              onOpenComic={openComicDossier}
              onOpenStudio={openWorkspaceStudio}
              onOpenPerson={openWorkspacePerson}
            />
          }
        />

        <main
          className={
            !dossierTarget && !globalTagFilter && !workspaceStudio && !workspacePerson && section === 'perfil'
              ? 'w-full flex-1'
              : 'mx-auto w-full max-w-[1440px] flex-1 px-4 py-7 sm:px-6 lg:px-8'
          }
        >
          {workspaceStudio ? (
            <StudioDossierModal
              variant="page"
              studio={workspaceStudio}
              backLabel={mainBackLabel}
              onClose={handleBackFromWorkspacePage}
              animeEntries={animeEntries}
              comicsEntries={comics}
              animeGroups={watchGroupClassification.animeOnlyGroups}
              seriesGroups={watchGroupClassification.seriesGroups}
              movieGroups={watchGroupClassification.movieGroups}
              animeMetadata={animeMetadata}
              animeCoverCache={animeCoverCache}
              tmdbCoverCache={tmdbCoverCache}
              aliases={aliases}
              animeRatings={animeRatings}
              onOpenAnimeAniList={(id, _fromStudio, discoverMedia) => {
                openAnimeAniListDossier(id, discoverMedia);
              }}
              onOpenAnimeSeries={(seriesId) => {
                openAnimeSeriesDossier(seriesId);
              }}
              onOpenTmdb={(id, mt) => {
                openTmdbDossier(id, mt);
              }}
              onOpenComic={(comicId) => {
                pushCurrentOriginToStack();
                setWorkspaceStudio(null);
                setWorkspacePerson(null);
                setDossierTarget(null);
                setGlobalTagFilter(null);
                setPendingComicId(comicId);
                setSection('quadrinhos');
              }}
            />
          ) : workspacePerson ? (
            <PersonDossierModal
              variant="page"
              person={workspacePerson}
              backLabel={mainBackLabel}
              onClose={handleBackFromWorkspacePage}
              animeEntries={animeEntries}
              mangaEntries={mangaEntries}
              comicsEntries={comics}
              manualWatchEntries={manualWatchEntries}
              aliases={aliases}
              onOpenTmdb={(id, mt) => {
                openTmdbDossier(id, mt);
              }}
              onOpenMediaById={(id, type) => {
                if (type === 'ANIME') openAnimeAniListDossier(id);
                else openMangaDossier(id);
              }}
            />
          ) : dossierTarget ? (
            <MediaDossier
              target={dossierTarget}
              watchGroupKind={
                dossierTarget.kind === 'crunchyroll'
                  ? watchGroupClassification.kindById[dossierTarget.group.id]
                  : undefined
              }
              allMangaEntries={mangaEntries}
              allAnimeEntries={animeEntries}
              comicsEntries={comics}
              animeGroups={watchGroupClassification.animeOnlyGroups}
              allWatchGroups={[
                ...watchGroupClassification.animeOnlyGroups,
                ...watchGroupClassification.seriesGroups,
                ...watchGroupClassification.movieGroups,
              ]}
              seriesGroups={watchGroupClassification.seriesGroups}
              movieGroups={watchGroupClassification.movieGroups}
              aliases={aliases}
              chapterRefs={chapterRefs}
              chapterSources={chapterSources}
              animeMetadata={animeMetadata}
              animeCoverCache={animeCoverCache}
              tmdbCoverCache={tmdbCoverCache}
              mangaRatings={mangaRatings}
              animeRatings={animeRatings}
              onBack={handleBackFromDossier}
              backLabel={mainBackLabel}
              initialScrollY={dossierInitialScrollY}
              onEditModal={(target) => setModalTarget(target)}
              onSaveCrunchyMetadata={async (seriesId, patch) => {
                const saved = await saveAnimeSeriesMetadata(user.id, seriesId, patch);
                setAnimeMetadata((prev) => ({ ...prev, [seriesId]: saved }));
              }}
              onReclassifyWatchGroup={handleReclassifyWatchGroup}
              activityDateOverrides={activityDateOverrides}
              onSaveActivityDateOverride={handleSaveActivityDateOverride}
              manualWatchEntries={manualWatchEntries}
              onSaveManualWatchEntry={handleSaveManualWatchEntry}
              onUpdateAnimeCoverCache={handleUpdateAnimeCoverCache}
              onUpdateTmdbCoverCache={handleUpdateTmdbCoverCache}
              onSaveChapterRef={handleSaveChapterRef}
              onRemoveFromLibrary={async (mediaType, anilistId) => {
                await removeSingleLibraryEntry(user.id, mediaType, anilistId);
                const lib = await loadLibraryEntries(user.id);
                setMangaEntries(lib.mangas);
                setAnimeEntries(lib.animes);
                clearMainDossierStack();
                setDossierTarget(null);
                pushToast('Obra removida da biblioteca local.', 'success');
              }}
              onDeleteFromAtlas={userRole === 'admin' ? handleDeleteFromAtlas : undefined}
              onOpenManga={(id, discoverMedia) => openMangaDossier(id, discoverMedia)}
              onOpenAnimeAniList={(id, discoverMedia) => openAnimeAniListDossier(id, discoverMedia)}
              onOpenAnimeSeries={openAnimeSeriesDossier}
              onOpenTmdb={openTmdbDossier}
              onOpenComic={openComicDossier}
              initialPerson={dossierInitialPerson}
              onRememberPerson={(person) => {
                pendingPersonForNextBackRef.current = person;
              }}
              initialStudio={dossierInitialStudio}
              onRememberStudio={(studio) => {
                pendingStudioForNextBackRef.current = studio;
              }}
              onSelectTag={(tag) => {
                clearMainDossierStack();
                setDossierTarget(null);
                setGlobalTagFilter(tag);
              }}
              onHydrateStaff={handleHydrateStaff}
              onSaveRating={async (mediaType, id, dimensions) => {
                await saveCriticalRating(user.id, mediaType, id, dimensions);
                if (mediaType === 'ANIME') {
                  setAnimeRatings((prev) => ({ ...prev, [String(id)]: dimensions }));
                } else {
                  setMangaRatings((prev) => ({ ...prev, [String(id)]: dimensions }));
                }
                pushToast('Avaliação crítica salva.', 'success');
              }}
              onSaveAlias={handleSaveAlias}
              currentUserId={user.id}
              currentUserRole={userRole}
              onNotify={pushToast}
            />
          ) : globalTagFilter ? (
            <GlobalTagResultsView
              tagName={globalTagFilter}
              mangaEntries={mangaEntries}
              animeEntries={animeEntries}
              animeGroups={watchGroupClassification.animeOnlyGroups}
              seriesGroups={watchGroupClassification.seriesGroups}
              movieGroups={watchGroupClassification.movieGroups}
              animeMetadata={animeMetadata}
              animeCoverCache={animeCoverCache}
              tmdbCoverCache={tmdbCoverCache}
              aliases={aliases}
              onClear={() => setGlobalTagFilter(null)}
              onOpenManga={(id, discoverMedia) => openMangaDossier(id, discoverMedia)}
              onOpenAnimeAniList={(id, discoverMedia) => openAnimeAniListDossier(id, discoverMedia)}
              onOpenAnimeSeries={openAnimeSeriesDossier}
            />
          ) : section === 'perfil' ? (
            <ProfileView
              username={username}
              currentUserId={user.id}
              userRole={userRole}
              mangaEntries={mangaEntries}
              animeEntries={animeEntries}
              seriesGroups={watchGroupClassification.seriesGroups}
              movieGroups={watchGroupClassification.movieGroups}
              comicsEntries={comics}
              watchEvents={watchGroupClassification.animeOnlyWatchEvents}
              animeGroups={watchGroupClassification.animeOnlyGroups}
              animeMetadata={animeMetadata}
              animeCoverCache={animeCoverCache}
              tmdbCoverCache={tmdbCoverCache}
              onUpdateAnimeCoverCache={handleUpdateAnimeCoverCache}
              onUpdateTmdbCoverCache={handleUpdateTmdbCoverCache}
              aliases={aliases}
              chapterRefs={chapterRefs}
              chapterSources={chapterSources}
              mangaRatings={mangaRatings}
              animeRatings={animeRatings}
              activities={activities}
              activityError={activityError}
              activityLoading={activityLoading}
              animeLastSync={animeLastSync}
              syncing={syncing}
              syncStatusLabel={syncStatusLabel || undefined}
              onSyncAll={() => void handleFullSync()}
              onRefreshActivity={() => void refreshActivity(true)}
              onRefreshChapterSources={handleRefreshChapters}
              onRefreshMissingStaff={handleRefreshMissingStaff}
              bannerPref={banners.profile}
              onSaveBanner={async (pref) => {
                const updated = await saveBanner(user.id, 'profile', pref);
                setBanners((prev) => ({ ...prev, profile: updated }));
              }}
              onUploadBanner={async (file) => {
                const updated = await uploadBannerFile(user.id, 'profile', file);
                setBanners((prev) => ({ ...prev, profile: updated }));
              }}
              onOpenManga={(id, discoverMedia) => openMangaDossier(id, discoverMedia)}
              onOpenAnimeSeries={openAnimeSeriesDossier}
              onOpenAnimeAniList={(id, discoverMedia) => openAnimeAniListDossier(id, discoverMedia)}
              onOpenTmdb={(id, mt) => openTmdbDossier(id, mt)}
              onOpenComic={(id) => openComicDossier(id)}
              booksEntries={ownerBooks}
              onOpenBook={(id) => openBookDossier(id)}
              onNavigateSection={(next) => {
                setGlobalTagFilter(null);
                setSection(next);
              }}
              manualWatchEntries={manualWatchEntries}
              layoutEditToken={profileLayoutEditToken}
            />
          ) : section === 'acompanhamento' ? (
            <TrackingHubView
              mangaEntries={mangaEntries}
              animeEntries={animeEntries}
              animeGroups={watchGroupClassification.animeOnlyGroups}
              animeMetadata={animeMetadata}
              animeCoverCache={animeCoverCache}
              onUpdateAnimeCoverCache={handleUpdateAnimeCoverCache}
              aliases={aliases}
              chapterRefs={chapterRefs}
              chapterSources={chapterSources}
              onRefreshChapterSources={handleRefreshChapters}
              onSaveChapterRef={handleSaveChapterRef}
              onOpenManga={(id) => openMangaDossier(id)}
              onOpenAnimeAniList={(id) => openAnimeAniListDossier(id)}
              onOpenAnimeSeries={openAnimeSeriesDossier}
              activities={activities}
            />
          ) : section === 'mangas' ? (
            <MangaWorkspace
              viewStateScope={mainViewStateScope}
              entries={mangaEntries}
              aliases={aliases}
              chapterRefs={chapterRefs}
              chapterSources={chapterSources}
              bannerPref={banners.mangas}
              missingStaffCount={missingMangaStaffCount}
              onSaveBanner={async (pref) => {
                const updated = await saveBanner(user.id, 'mangas', pref);
                setBanners((prev) => ({ ...prev, mangas: updated }));
              }}
              onUploadBanner={async (file) => {
                const updated = await uploadBannerFile(user.id, 'mangas', file);
                setBanners((prev) => ({ ...prev, mangas: updated }));
              }}
              onRefreshChapterSources={handleRefreshChapters}
              onRefreshMissingStaff={handleRefreshMissingStaff}
              onOpenManga={(id) => openMangaDossier(id)}
              activities={activities}
              activityDateOverrides={activityDateOverrides}
              mangaRatings={mangaRatings}
            />
          ) : section === 'animes' ? (
            <AnimeWorkspace
              viewStateScope={mainViewStateScope}
              animeEntries={animeSeriesEntries}
              animeLastSync={animeLastSync}
              watchEvents={watchGroupClassification.animeOnlyWatchEvents}
              animeGroups={watchGroupClassification.animeOnlyGroups}
              animeMetadata={animeMetadata}
              animeCoverCache={animeCoverCache}
              onUpdateAnimeCoverCache={handleUpdateAnimeCoverCache}
              aliases={aliases}
              bannerPref={banners.animes}
              onSaveBanner={async (pref) => {
                const updated = await saveBanner(user.id, 'animes', pref);
                setBanners((prev) => ({ ...prev, animes: updated }));
              }}
              onUploadBanner={async (file) => {
                const updated = await uploadBannerFile(user.id, 'animes', file);
                setBanners((prev) => ({ ...prev, animes: updated }));
              }}
              onOpenAnimeSeries={openAnimeSeriesDossier}
              onOpenAnimeAniList={(id) => openAnimeAniListDossier(id)}
              onOpenStudio={openWorkspaceStudio}
              activities={activities}
              activityDateOverrides={activityDateOverrides}
              manualWatchEntries={manualWatchEntries}
              animeRatings={animeRatings}
            />
          ) : section === 'series' ? (
            <SeriesMoviesWorkspace
              key="series"
              viewStateScope={mainViewStateScope}
              mode="series"
              groups={watchGroupClassification.seriesGroups}
              animeMetadata={animeMetadata}
              tmdbCoverCache={tmdbCoverCache}
              activityDateOverrides={activityDateOverrides}
              onUpdateTmdbCoverCache={handleUpdateTmdbCoverCache}
              bannerPref={banners.series}
              onSaveBanner={async (pref) => {
                const updated = await saveBanner(user.id, 'series', pref);
                setBanners((prev) => ({ ...prev, series: updated }));
              }}
              onUploadBanner={async (file) => {
                const updated = await uploadBannerFile(user.id, 'series', file);
                setBanners((prev) => ({ ...prev, series: updated }));
              }}
              onOpenGroup={openAnimeSeriesDossier}
              onOpenStudio={openWorkspaceStudio}
            />
          ) : section === 'filmes' ? (
            <SeriesMoviesWorkspace
              key="movie"
              viewStateScope={mainViewStateScope}
              mode="movie"
              groups={watchGroupClassification.movieGroups}
              animeMovieEntries={animeMovieEntries}
              aliases={aliases}
              onOpenAnimeAniList={(id) => openAnimeAniListDossier(id)}
              animeMetadata={animeMetadata}
              tmdbCoverCache={tmdbCoverCache}
              activityDateOverrides={activityDateOverrides}
              onUpdateTmdbCoverCache={handleUpdateTmdbCoverCache}
              bannerPref={banners.filmes}
              onSaveBanner={async (pref) => {
                const updated = await saveBanner(user.id, 'filmes', pref);
                setBanners((prev) => ({ ...prev, filmes: updated }));
              }}
              onUploadBanner={async (file) => {
                const updated = await uploadBannerFile(user.id, 'filmes', file);
                setBanners((prev) => ({ ...prev, filmes: updated }));
              }}
              onOpenGroup={openAnimeSeriesDossier}
              onOpenStudio={openWorkspaceStudio}
            />
          ) : section === 'quadrinhos' ? (
            <ComicsWorkspace
              viewStateScope={mainViewStateScope}
              comics={comics}
              allAnimeEntries={animeEntries}
              allMangaEntries={mangaEntries}
              seriesGroups={watchGroupClassification.seriesGroups}
              movieGroups={watchGroupClassification.movieGroups}
              tmdbCoverCache={tmdbCoverCache}
              aliases={aliases}
              onOpenAnimeAniList={(id) => openAnimeAniListDossier(id)}
              onOpenManga={(id) => openMangaDossier(id)}
              onOpenTmdb={openTmdbDossier}
              onOpenStudio={openWorkspaceStudio}
              initialSelectedComicId={pendingComicId}
              onConsumeInitialComic={() => setPendingComicId(null)}
              currentUserId={user.id}
              currentUserRole={userRole}
              onSaveComics={async (next) => {
                setComics(next);
                await saveComicsLibrary(user.id, next);
              }}
              bannerPref={banners.quadrinhos}
              onSaveBanner={async (pref) => {
                const updated = await saveBanner(user.id, 'quadrinhos', pref);
                setBanners((prev) => ({ ...prev, quadrinhos: updated }));
              }}
              onUploadBanner={async (file) => {
                const updated = await uploadBannerFile(user.id, 'quadrinhos', file);
                setBanners((prev) => ({ ...prev, quadrinhos: updated }));
              }}
              onNotify={pushToast}
            />
          ) : section === 'livros' ? (
            <BooksView
              userId={user.id}
              initialBookId={pendingBookId}
              onConsumeInitialBookId={() => setPendingBookId(null)}
              bannerPref={banners.livros}
              onSaveBanner={async (pref) => {
                const updated = await saveBanner(user.id, 'livros', pref);
                setBanners((prev) => ({ ...prev, livros: updated }));
              }}
              onUploadBanner={async (file) => {
                const updated = await uploadBannerFile(user.id, 'livros', file);
                setBanners((prev) => ({ ...prev, livros: updated }));
              }}
              collectionContext={{
                mangaEntries,
                animeEntries,
                seriesGroups: watchGroupClassification.seriesGroups,
                movieGroups: watchGroupClassification.movieGroups,
                comicsEntries: comics,
                animeMetadata,
                animeCoverCache,
                tmdbCoverCache,
                aliases,
              }}
              onOpenManga={(id, discoverMedia) => openMangaDossier(id, discoverMedia)}
              onOpenAnimeAniList={(id, discoverMedia) => openAnimeAniListDossier(id, discoverMedia)}
              onOpenAnimeSeries={openAnimeSeriesDossier}
              onOpenTmdb={(id, mt) => openTmdbDossier(id, mt)}
              onOpenComic={(id) => openComicDossier(id)}
              onOpenReviews={() => setSection('criticas')}
              onNavigateToImport={() => setSection('importar')}
              onNotify={pushToast}
            />
          ) : section === 'lancamentos' ? (
            <UpcomingReleasesView
              userId={user.id}
              animeEntries={animeEntries}
              aliases={aliases}
              onOpenAnime={(id, discoverMedia) => openAnimeAniListDossier(id, discoverMedia)}
              onOpenStudio={(studioName) =>
                openWorkspaceStudio({ name: studioName, source: 'anilist' })
              }
              onNotify={pushToast}
            />
          ) : section === 'criticas' ? (
            <ReviewsHubView
              currentUserId={user.id}
              currentUserRole={userRole}
              mangaEntries={mangaEntries}
              animeEntries={animeEntries}
              animeGroups={watchGroupClassification.animeOnlyGroups}
              seriesGroups={watchGroupClassification.seriesGroups}
              movieGroups={watchGroupClassification.movieGroups}
              comics={comics}
              animeMetadata={animeMetadata}
              animeCoverCache={animeCoverCache}
              tmdbCoverCache={tmdbCoverCache}
              aliases={aliases}
              mangaRatings={mangaRatings}
              animeRatings={animeRatings}
              onSaveDimensions={async (mediaType, id, dimensions) => {
                await saveCriticalRating(user.id, mediaType, id, dimensions);
                if (mediaType === 'ANIME') {
                  setAnimeRatings((prev) => ({ ...prev, [String(id)]: dimensions }));
                } else {
                  setMangaRatings((prev) => ({ ...prev, [String(id)]: dimensions }));
                }
                pushToast('Avaliação crítica salva.', 'success');
              }}
              onOpenCatalogItem={(item) => {
                if (item.category === 'manga' && item.anilistId) {
                  const entry = mangaEntries.find((e) => e.anilist_id === item.anilistId);
                  if (entry) {
                    navigateToDossier({ kind: 'anilist', mediaType: 'MANGA', entry });
                  }
                } else if (item.category === 'anime' && item.anilistId) {
                  const entry = animeEntries.find((e) => e.anilist_id === item.anilistId);
                  if (entry) {
                    navigateToDossier({ kind: 'anilist', mediaType: 'ANIME', entry });
                  }
                } else if (item.groupId) {
                  const allGroups = [
                    ...watchGroupClassification.animeOnlyGroups,
                    ...watchGroupClassification.seriesGroups,
                    ...watchGroupClassification.movieGroups,
                  ];
                  const found = allGroups.find((g) => g.id === item.groupId);
                  if (found) {
                    navigateToDossier({ kind: 'crunchyroll', group: found });
                  }
                } else if (item.category === 'comic') {
                  setSection('quadrinhos');
                }
              }}
              onNotify={pushToast}
            />
          ) : section === 'ranking' ? (
            <RatingsRankingView
              mangaEntries={mangaEntries}
              animeEntries={animeEntries}
              mangaRatings={mangaRatings}
              animeRatings={animeRatings}
              aliases={aliases}
              onOpenManga={(id) => openMangaDossier(id)}
              onOpenAnimeAniList={(id) => openAnimeAniListDossier(id)}
              onExportRatings={handleExportRatings}
              onImportRatings={handleImportRatingsFile}
            />
          ) : section === 'estatisticas' ? (
            <StatsActivityView
              mangaEntries={mangaEntries}
              animeEntries={animeEntries}
              watchEvents={watchGroupClassification.animeOnlyWatchEvents}
              animeGroups={watchGroupClassification.animeOnlyGroups}
              animeMetadata={animeMetadata}
              animeCoverCache={animeCoverCache}
              mangaRatings={mangaRatings}
              animeRatings={animeRatings}
              activities={activities}
              activityLoading={activityLoading}
              activityError={activityError}
              aliases={aliases}
              onRefreshActivity={() => void refreshActivity(true)}
              onOpenWrapped={() => setSection('retrospectiva')}
              onOpenManga={(id) => openMangaDossier(id)}
              onOpenAnimeAniList={(id) => openAnimeAniListDossier(id)}
              onOpenAnimeSeries={openAnimeSeriesDossier}
            />
          ) : section === 'retrospectiva' ? (
            <WrappedView
              username={username}
              activities={activities}
              activityLoading={activityLoading}
              activityError={activityError}
              activityLastSyncedAt={activityLastSyncedAt}
              activityPartial={activityPartial}
              mangaEntries={mangaEntries}
              animeEntries={animeEntries}
              watchEvents={watchGroupClassification.animeOnlyWatchEvents}
              animeMetadata={animeMetadata}
              animeCoverCache={animeCoverCache}
              onUpdateAnimeCoverCache={handleUpdateAnimeCoverCache}
              mangaRatings={mangaRatings}
              animeRatings={animeRatings}
              aliases={aliases}
              onRefreshActivity={() => void refreshActivity(true)}
              onOpenManga={(id) => openMangaDossier(id)}
              onOpenAnimeAniList={(id) => openAnimeAniListDossier(id)}
              onOpenAnimeSeries={openAnimeSeriesDossier}
            />
          ) : section === 'descobrir' ? (
            <DiscoverView
              mangaEntries={mangaEntries}
              animeEntries={animeEntries}
              comicsEntries={comics}
              seriesGroups={watchGroupClassification.seriesGroups}
              movieGroups={watchGroupClassification.movieGroups}
              tmdbCoverCache={tmdbCoverCache}
              aliases={aliases}
              onOpenDiscoverMedia={(media, mediaType) => {
                if (mediaType === 'ANIME') openAnimeAniListDossier(media.id, media);
                else openMangaDossier(media.id, media);
              }}
              onOpenTmdb={openTmdbDossier}
              onOpenComic={openComicDossier}
            />
          ) : section === 'usuarios' && userRole === 'admin' ? (
            <AdminUsersView onNotify={pushToast} />
          ) : section === 'auditoria' && userRole === 'admin' ? (
            <DataAuditView
              issues={auditIssues}
              onRefreshMissingStaff={handleRefreshMissingStaff}
              onRefreshChapterSources={handleRefreshChapters}
              onReprocessMissingTmdb={() => handleReprocessMissingTmdb({ scope: 'missing' })}
              onRetestReviewItems={() => handleReprocessMissingTmdb({ scope: 'review_and_unmatched' })}
              onCancelReprocessTmdb={handleCancelTmdbReprocess}
              onQuickLinkTmdb={handleQuickLinkTmdb}
              onRejectTmdbSuggestion={handleRejectTmdbSuggestion}
              rejectedTmdbSuggestions={rejectedTmdbSuggestions}
              movieGroups={watchGroupClassification.movieGroups}
              seriesGroups={watchGroupClassification.seriesGroups}
              animeGroups={watchGroupClassification.animeOnlyGroups}
              mangaEntries={mangaEntries}
              animeEntries={animeEntries}
              animeCoverCache={animeCoverCache}
              aliases={aliases}
              animeMetadata={animeMetadata}
              tmdbCoverCache={tmdbCoverCache}
              activityDateOverrides={activityDateOverrides}
              onOpenManga={(id) => openMangaDossier(id)}
              onOpenAnimeAniList={(id) => openAnimeAniListDossier(id)}
              onOpenAnimeSeries={openAnimeSeriesDossier}
            />
          ) : (
            <ImportView
              userId={user.id}
              savedUsername={username}
              googleEmail={user.email ?? ''}
              googleProviderToken={googleProviderToken}
              existingCrunchyrollCount={existingCrunchyrollCount}
              existingJellyfinCount={existingJellyfinCount}
              existingPlexCount={existingPlexCount}
              existingBooksCount={ownerBooks.length}
              existingStreamingCounts={existingStreamingCounts}
              onOpenBooks={() => setSection('livros')}
              onSyncAniList={async (name, mediaType) => {
                await handleSyncAniList(name, mediaType);
              }}
              onSyncMyAnimeList={async (malName, mediaType) => {
                const { synced, unmatched, merged } = await syncMyAnimeListToCloud(
                  malName,
                  mediaType,
                  (msg) => pushToast(msg, 'info'),
                );
                const lib = await loadLibraryEntries(user.id);
                setMangaEntries(hydrateEntriesWithLocalStaff(lib.mangas, activitiesRef.current));
                setAnimeEntries(lib.animes);
                setAnimeLastSync(lib.animeLastSync);
                const label = mediaType === 'MANGA' ? 'mangás' : 'animes';
                const notes: string[] = [];
                if (merged && merged > 0) notes.push(`${merged} mesclado${merged > 1 ? 's' : ''}`);
                if (unmatched && unmatched > 0) {
                  notes.push(`${unmatched} sem correspondência no catálogo`);
                }
                const extraNote = notes.length ? ` (${notes.join(' · ')})` : '';
                pushToast(
                  `${synced} ${label} sincronizados do MyAnimeList${extraNote}.`,
                  'success',
                );
              }}
              onImportAniListFile={async (file) => {
                const count = await importAniListFileToCloud(user.id, file, (msg) =>
                  pushToast(msg, 'info'),
                );
                const lib = await loadLibraryEntries(user.id);
                setMangaEntries(hydrateEntriesWithLocalStaff(lib.mangas, activitiesRef.current));
                setAnimeEntries(lib.animes);
                pushToast(`${count} registros importados do arquivo AniList.`, 'success');
              }}
              onImportCrunchyrollFile={async (file) => {
                const prevIds = new Set(watchEventIdsRef.current);
                const count = await importCrunchyrollFileToCloud(user.id, file, (msg) =>
                  pushToast(msg, 'info'),
                );
                const watch = await loadWatchEvents(user.id);
                watchEventIdsRef.current = new Set(watch.map((w) => w.id));
                setWatchEvents(watch);
                const newlyAdded = watch.filter((w) => !prevIds.has(w.id)).length;
                const alreadySaved = Math.max(0, count - newlyAdded);
                pushToast(
                  newlyAdded === 0
                    ? `Nenhuma novidade: todas as ${count} reproduções já estavam salvas.`
                    : alreadySaved > 0
                      ? `${count} reproduções processadas (${newlyAdded} novas, ${alreadySaved} já salvas).`
                      : `${count} reproduções Crunchyroll importadas.`,
                  'success',
                );
              }}
              onImportCrunchyrollRows={async (rows) => {
                const prevIds = new Set(watchEventIdsRef.current);
                const count = await importCrunchyrollRowsToCloud(user.id, rows);
                const watch = await loadWatchEvents(user.id);
                watchEventIdsRef.current = new Set(watch.map((w) => w.id));
                setWatchEvents(watch);
                const newlyAdded = watch.filter((w) => !prevIds.has(w.id)).length;
                const alreadySaved = Math.max(0, count - newlyAdded);
                pushToast(
                  newlyAdded === 0
                    ? `Lote de ${count} reproduções já estava salvo no Atlas.`
                    : alreadySaved > 0
                      ? `${count} reproduções sincronizadas (${newlyAdded} novas, ${alreadySaved} já salvas).`
                      : `${count} novas reproduções sincronizadas via Itamae.`,
                  'success',
                );
                return count;
              }}
              onImportJellyfinRows={async (rows) => {
                const prevIds = new Set(watchEventIdsRef.current);
                const count = await importJellyfinRowsToCloud(user.id, rows);
                const watch = await loadWatchEvents(user.id);
                watchEventIdsRef.current = new Set(watch.map((w) => w.id));
                setWatchEvents(watch);
                const newlyAdded = watch.filter((w) => !prevIds.has(w.id)).length;
                const alreadySaved = Math.max(0, count - newlyAdded);
                pushToast(
                  newlyAdded === 0
                    ? `Todas as ${count} reproduções do Jellyfin já estavam salvas.`
                    : alreadySaved > 0
                      ? `${count} reproduções Jellyfin (${newlyAdded} novas, ${alreadySaved} já salvas).`
                      : `${count} novas reproduções do Jellyfin sincronizadas.`,
                  'success',
                );
                return count;
              }}
              onImportPlexRows={async (rows) => {
                const prevIds = new Set(watchEventIdsRef.current);
                const count = await importPlexRowsToCloud(user.id, rows);
                const watch = await loadWatchEvents(user.id);
                watchEventIdsRef.current = new Set(watch.map((w) => w.id));
                setWatchEvents(watch);
                const newlyAdded = watch.filter((w) => !prevIds.has(w.id)).length;
                const alreadySaved = Math.max(0, count - newlyAdded);
                pushToast(
                  newlyAdded === 0
                    ? `Todas as ${count} reproduções do Plex já estavam salvas.`
                    : alreadySaved > 0
                      ? `${count} reproduções Plex (${newlyAdded} novas, ${alreadySaved} já salvas).`
                      : `${count} novas reproduções do Plex sincronizadas.`,
                  'success',
                );
                return count;
              }}
              onImportStreamingRows={async (platform, rows) => {
                const prevIds = new Set(watchEventIdsRef.current);
                const count = await importStreamingRowsToCloud(user.id, platform, rows);
                const watch = await loadWatchEvents(user.id);
                watchEventIdsRef.current = new Set(watch.map((w) => w.id));
                setWatchEvents(watch);
                const newlyAdded = watch.filter((w) => !prevIds.has(w.id)).length;
                const alreadySaved = Math.max(0, count - newlyAdded);
                const label =
                  platform === 'netflix'
                    ? 'Netflix'
                    : platform === 'primevideo'
                      ? 'Prime Video'
                      : platform === 'disneyplus'
                        ? 'Disney+'
                        : 'Max';
                pushToast(
                  newlyAdded === 0
                    ? `Todas as ${count} reproduções da ${label} já estavam salvas.`
                    : alreadySaved > 0
                      ? `${count} reproduções da ${label} (${newlyAdded} novas, ${alreadySaved} já salvas).`
                      : `${count} novas reproduções da ${label} importadas.`,
                  'success',
                );
                return count;
              }}
              onImportLetterboxdFiles={async (files) => {
                const preview = parseLetterboxdCsvFiles(files);
                const watchRows = convertLetterboxdRecordsToWatchRows(preview.records);
                const reviewDrafts = convertLetterboxdRecordsToReviews(preview.records);
                let watchedSaved = 0;
                if (watchRows.length > 0) {
                  watchedSaved = await importLetterboxdRowsToCloud(user.id, watchRows);
                  const watch = await loadWatchEvents(user.id);
                  watchEventIdsRef.current = new Set(watch.map((w) => w.id));
                  setWatchEvents(watch);
                }
                let reviewsSaved = 0;
                if (reviewDrafts.length > 0) {
                  const catalog = buildLocalReviewCatalog({
                    mangaEntries,
                    animeEntries,
                    animeGroups: watchGroupClassification.animeOnlyGroups,
                    seriesGroups: watchGroupClassification.seriesGroups,
                    movieGroups: watchGroupClassification.movieGroups,
                    comics,
                    animeMetadata,
                    animeCoverCache,
                    tmdbCoverCache,
                    aliases,
                  });
                  const byTitle = new Map<string, typeof catalog>();
                  const addToIndex = (norm: string, item: (typeof catalog)[number]) => {
                    if (norm.length < 3) return;
                    const existing = byTitle.get(norm);
                    if (existing) {
                      if (!existing.includes(item)) existing.push(item);
                    } else {
                      byTitle.set(norm, [item]);
                    }
                  };
                  for (const item of catalog) {
                    if (item.category !== 'movie' && item.category !== 'anime' && item.category !== 'series') continue;
                    addToIndex(normalizeReviewTitleKey(item.title), item);
                    for (const alt of item.alternateTitles) {
                      addToIndex(normalizeReviewTitleKey(alt), item);
                    }
                  }
                  const enrichedDrafts = reviewDrafts.map((draft) => {
                    const norm = normalizeReviewTitleKey(draft.mediaTitle);
                    const candidates = (norm.length >= 3 ? byTitle.get(norm) : undefined) || [];
                    const compatible = candidates.filter((item) => {
                      const catMatch =
                        item.category === draft.category ||
                        (draft.category === 'movie' && item.category === 'anime');
                      if (!catMatch) return false;
                      if (
                        draft.mediaYear != null &&
                        item.year != null &&
                        Number.isInteger(draft.mediaYear) &&
                        Number.isInteger(item.year)
                      ) {
                        return Math.abs(draft.mediaYear - item.year) <= 2;
                      }
                      return true;
                    });
                    const best = compatible.find((c) => Boolean(c.coverUrl)) || compatible[0];
                    if (!best) return draft;
                    return {
                      ...draft,
                      mediaCoverUrl: best.coverUrl || null,
                    };
                  });
                  reviewsSaved = await batchImportReviewsCloud(enrichedDrafts);
                }
                pushToast(
                  `Letterboxd migrado: ${watchedSaved} títulos e ${reviewsSaved} notas/críticas.`,
                  'success',
                );
                return { watched: watchedSaved, reviews: reviewsSaved };
              }}
              onExportFullBackup={async () => {
                const data = await exportFullAccountBackup(user.id);
                downloadJsonFile('manga-atlas-backup-completo.json', data);
                pushToast('Backup completo baixado.', 'success');
              }}
              onGetFullBackupData={async () => exportFullAccountBackup(user.id)}
              onRestoreBackup={async (preview) => {
                const res = await restoreAccountBackup(user.id, preview, (msg) =>
                  pushToast(msg, 'info'),
                );
                await loadAccountData(user.id);
                pushToast('Backup restaurado com sucesso.', 'success');
                return res;
              }}
            />
          )}
        </main>
      </div>

      {/* Share Profile Modal */}
      <ShareProfileModal
        open={shareModalOpen}
        onClose={() => setShareModalOpen(false)}
        defaultDisplayName={username || user.email?.split('@')[0] || 'meu-atlas'}
        onNotify={pushToast}
      />

      {/* Edit Profile Modal */}
      {profileEditOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Editar perfil"
          onClick={() => setProfileEditOpen(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md space-y-4 rounded-2xl border border-white/15 bg-[#101622] p-6 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-white">Editar perfil</h2>
              <button
                type="button"
                aria-label="Fechar"
                onClick={() => setProfileEditOpen(false)}
                className="rounded-lg p-1.5 text-[#9eb0c7] hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="space-y-1">
              <p className="text-[11px] text-[#8d9fb6]">Conta autenticada</p>
              <p className="text-xs font-medium text-white">{user.email}</p>
            </div>

            <label className="block text-xs font-semibold text-[#cbd5e1]">
              Usuário público do AniList
              <input
                type="text"
                value={profileNameDraft}
                onChange={(e) => setProfileNameDraft(e.target.value)}
                placeholder="ex.: Mjohlnir"
                className="mt-1.5 w-full rounded-xl border border-white/15 bg-[#090d14] px-3 py-2 text-sm text-white outline-none focus:border-[#eab56b]"
              />
            </label>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              <button
                type="button"
                data-testid="edit-profile-layout-button"
                onClick={() => {
                  setProfileEditOpen(false);
                  clearMainDossierStack();
                  setDossierTarget(null);
                  setSection('perfil');
                  setProfileLayoutEditToken((n) => n + 1);
                }}
                className="rounded-lg border border-[#eab56b]/40 bg-[#eab56b]/15 px-3 py-2 text-xs font-semibold text-[#f4cb8d] hover:bg-[#eab56b]/25"
              >
                Editar layout do Perfil
              </button>

              <button
                type="button"
                disabled={savingProfileEdit || !profileNameDraft.trim()}
                onClick={async () => {
                  setSavingProfileEdit(true);
                  try {
                    const saved = await saveAniListUsername(user.id, profileNameDraft);
                    setUsername(saved);
                    setProfileEditOpen(false);
                    pushToast(`Usuário AniList salvo: ${saved}.`, 'success');
                    void refreshActivity(false, saved);
                  } catch (err) {
                    pushToast(
                      err instanceof Error ? err.message : 'Nome de usuário inválido.',
                      'error',
                    );
                  } finally {
                    setSavingProfileEdit(false);
                  }
                }}
                className="rounded-xl bg-[#eab56b] px-4 py-2 text-xs font-bold text-[#140e06] disabled:opacity-50"
              >
                {savingProfileEdit ? 'Salvando…' : 'Salvar perfil'}
              </button>
            </div>
          </div>
        </div>
      )}

      <MediaModal
        target={modalTarget}
        watchGroupKind={
          modalTarget?.kind === 'crunchyroll'
            ? watchGroupClassification.kindById[modalTarget.group.id]
            : undefined
        }
        aliases={aliases}
        ratings={
          modalTarget?.kind === 'anilist' && modalTarget.mediaType === 'ANIME'
            ? animeRatings
            : mangaRatings
        }
        chapterRefs={chapterRefs}
        chapterSources={chapterSources}
        animeMetadata={animeMetadata}
        tmdbCoverCache={tmdbCoverCache}
        onClose={() => setModalTarget(null)}
        onSaveAlias={handleSaveAlias}
        onSaveRating={async (mediaType, id, dimensions) => {
          await saveCriticalRating(user.id, mediaType, id, dimensions);
          if (mediaType === 'ANIME') {
            setAnimeRatings((prev) => ({ ...prev, [String(id)]: dimensions }));
          } else {
            setMangaRatings((prev) => ({ ...prev, [String(id)]: dimensions }));
          }
          pushToast('Avaliação crítica salva.', 'success');
        }}
        onSaveChapterRef={handleSaveChapterRef}
        onRefreshChapters={handleRefreshChapters}
        onToggleCrunchyCompleted={async (group: AnimeSeriesGroup) => {
          const cur = animeMetadata[group.id] || { userStatus: null };
          const nextStatus = cur.userStatus === 'COMPLETED' ? null : 'COMPLETED';
          const saved = await saveAnimeSeriesMetadata(user.id, group.id, {
            ...cur,
            userStatus: nextStatus,
          });
          setAnimeMetadata((prev) => ({ ...prev, [group.id]: saved }));
          pushToast(
            nextStatus === 'COMPLETED'
              ? 'Série marcada como concluída.'
              : 'Marcação de conclusão removida.',
            'success',
          );
        }}
        onOpenDossier={(t) => {
          setModalTarget(null);
          navigateToDossier(t);
        }}
      />

      {/* Live toast stack */}
      <div
        aria-live="polite"
        className="pointer-events-none fixed bottom-5 right-5 z-50 flex max-w-sm flex-col gap-2"
      >
        {toasts.map((t) => (
          <div
            key={t.id}
            role="status"
            className={`pointer-events-auto rounded-xl border px-4 py-3 text-xs font-medium shadow-xl backdrop-blur ${
              t.tone === 'error'
                ? 'border-rose-500/40 bg-[#2a1217]/95 text-rose-100'
                : t.tone === 'success'
                  ? 'border-emerald-500/40 bg-[#102923]/95 text-emerald-100'
                  : 'border-[#eab56b]/35 bg-[#161c28]/95 text-[#f1f5f9]'
            }`}
          >
            {t.text}
          </div>
        ))}
      </div>
    </div>
  );
}
