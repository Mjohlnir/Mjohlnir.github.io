export type MainSection =
  | 'perfil'
  | 'acompanhamento'
  | 'mangas'
  | 'animes'
  | 'series'
  | 'filmes'
  | 'quadrinhos'
  | 'livros'
  | 'lancamentos'
  | 'criticas'
  | 'ranking'
  | 'estatisticas'
  | 'retrospectiva'
  | 'descobrir'
  | 'importar'
  | 'auditoria'
  | 'usuarios';

export type MangaSubTab = 'biblioteca' | 'estatisticas' | 'descobrir';
export type LayoutMode = 'large' | 'medium' | 'compact' | 'list';
export type MediaType = 'MANGA' | 'ANIME';
export type WatchMediaKind = 'anime' | 'series' | 'movie';
export type AtlasUserRole = 'admin' | 'member';
export type AtlasUserStatus = 'active' | 'suspended';

export interface AtlasUserPermissions {
  canAccessDiscover: boolean;
  canImportExternal: boolean;
  canSyncLists: boolean;
  canManageInvites: boolean;
  canAccessAudit: boolean;
}

export interface AtlasUserImportSummary {
  mangaCount: number;
  animeCount: number;
  watchEventCount: number;
  streamingProviders: string[];
  streamingCounts: Record<string, number>;
  hasAniList: boolean;
  hasStreaming: boolean;
  anilistUsername: string | null;
}

export interface AtlasUserRecord {
  user_id: string;
  email: string;
  display_name: string | null;
  role: AtlasUserRole;
  status: AtlasUserStatus;
  permissions: AtlasUserPermissions;
  isOwner: boolean;
  created_at: string | null;
  updated_at: string | null;
  last_sign_in_at: string | null;
  importSummary?: AtlasUserImportSummary;
}

export interface AtlasAdminUserLibraryResponse {
  user: {
    user_id: string;
    email: string;
    display_name: string | null;
    role: AtlasUserRole;
    status: AtlasUserStatus;
    anilistUsername: string | null;
  };
  summary: AtlasUserImportSummary;
  mangas: LibraryEntry[];
  animes: LibraryEntry[];
  watchEvents: WatchEvent[];
  truncated: {
    library: boolean;
    watchEvents: boolean;
  };
  lastSync: {
    manga: string | null;
    anime: string | null;
  };
  tmdbCoverCache?: Record<string, TmdbCoverCacheItem>;
  animeMetadata?: Record<string, AnimeSeriesMetadata>;
}

export interface AtlasInviteRecord {
  id: string;
  code: string;
  email: string | null;
  note: string | null;
  role: AtlasUserRole;
  status: 'pending' | 'accepted' | 'revoked';
  created_at: string;
  expires_at: string | null;
  accepted_at: string | null;
  accepted_by?: string | null;
  accepted_by_email?: string | null;
  accepted_by_name?: string | null;
}

export interface FuzzyDate {
  year?: number | null;
  month?: number | null;
  day?: number | null;
}

export interface AniListTitle {
  english?: string | null;
  romaji?: string | null;
  native?: string | null;
}

export interface AniListCoverImage {
  extraLarge?: string | null;
  large?: string | null;
  medium?: string | null;
}

export interface AniListTag {
  name: string;
  rank?: number | null;
}

export interface AniListStaffEdge {
  role?: string | null;
  node?: {
    id?: number;
    name?: { full?: string | null };
    image?: { medium?: string | null };
  } | null;
}

export interface AniListCharacterEdge {
  role?: string | null;
  node?: {
    id?: number;
    name?: { full?: string | null };
    image?: { medium?: string | null };
  } | null;
}

export interface AniListRelationEdge {
  relationType?: string | null;
  node?: {
    id: number;
    type?: 'MANGA' | 'ANIME';
    format?: string | null;
    status?: string | null;
    episodes?: number | null;
    chapters?: number | null;
    seasonYear?: number | null;
    averageScore?: number | null;
    startDate?: FuzzyDate | null;
    title?: AniListTitle | null;
    coverImage?: AniListCoverImage | null;
    siteUrl?: string | null;
  } | null;
}

export interface AniListMedia {
  id: number;
  type?: 'MANGA' | 'ANIME';
  title?: AniListTitle | null;
  synonyms?: string[] | null;
  coverImage?: AniListCoverImage | null;
  bannerImage?: string | null;
  description?: string | null;
  format?: string | null;
  status?: string | null;
  countryOfOrigin?: string | null;
  startDate?: FuzzyDate | null;
  endDate?: FuzzyDate | null;
  chapters?: number | null;
  volumes?: number | null;
  episodes?: number | null;
  duration?: number | null;
  seasonYear?: number | null;
  nextAiringEpisode?: { episode?: number | null; airingAt?: number | null } | null;
  genres?: string[] | null;
  tags?: AniListTag[] | null;
  averageScore?: number | null;
  popularity?: number | null;
  siteUrl?: string | null;
  externalLinks?: Array<{
    url?: string | null;
    site?: string | null;
    type?: string | null;
  }> | null;
  studios?: { nodes?: Array<{ name: string; isAnimationStudio?: boolean }> } | null;
  staff?: {
    pageInfo?: { hasNextPage?: boolean; total?: number } | null;
    edges?: AniListStaffEdge[];
  } | null;
  characters?: { edges?: AniListCharacterEdge[] } | null;
  relations?: { edges?: AniListRelationEdge[] } | null;
  recommendations?: {
    nodes?: Array<{
      rating?: number | null;
      mediaRecommendation?: AniListMedia | null;
    }>;
  } | null;
  stats?: {
    scoreDistribution?: Array<{ score: number; amount: number }>;
    statusDistribution?: Array<{ status: string; amount: number }>;
  } | null;
  trailer?: {
    id?: string | null;
    site?: string | null;
    thumbnail?: string | null;
  } | null;
}

export interface LibraryEntry {
  media_type: MediaType;
  anilist_id: number;
  status: string | null;
  progress: number;
  progressVolumes?: number;
  score: number;
  updatedAt?: number | null;
  notes?: string | null;
  startedAt?: FuzzyDate | null;
  completedAt?: FuzzyDate | null;
  media: AniListMedia;
}

export interface WatchEvent {
  id: string;
  episode_id: string | number | null;
  series_total_episodes: number | null;
  series_id: string | null;
  series: string;
  season: number | null;
  episode: number | null;
  title: string;
  date: string | null;
  playhead: number | null;
  duration_ms: number | null;
  completed: boolean;
  thumbnail: string | null;
  metadata: boolean;
  provider?: string;
  media_kind?: WatchMediaKind;
  jellyfin_library?: string | null;
  genres?: string[];
  overview?: string | null;
  community_rating?: number | null;
  official_rating?: string | null;
  production_year?: number | null;
  season_id?: string | null;
  series_url?: string | null;
  episode_url?: string | null;
}

export type TmdbMediaType = 'movie' | 'tv';

export interface TmdbSummaryItem {
  id: number;
  mediaType: TmdbMediaType;
  title: string;
  ptTitle?: string | null;
  originalTitle?: string | null;
  englishTitle?: string | null;
  originalLanguage?: string | null;
  originCountries?: string[];
  overview?: string | null;
  posterUrl?: string | null;
  backdropUrl?: string | null;
  releaseDate?: string | null;
  year?: number | null;
  voteAverage?: number | null;
  voteCount?: number | null;
  popularity?: number | null;
  genreIds?: number[];
}

export interface TmdbCastMember {
  id: number;
  name: string;
  character?: string | null;
  profileUrl?: string | null;
  episodeCount?: number | null;
  order?: number;
}

export interface TmdbCrewMember {
  id: number;
  name: string;
  job?: string | null;
  department?: string | null;
  profileUrl?: string | null;
}

export interface TmdbSeasonInfo {
  id: number;
  seasonNumber: number;
  name: string;
  episodeCount: number;
  airDate?: string | null;
  posterUrl?: string | null;
  overview?: string | null;
}

export interface TmdbCollectionInfo {
  id: number;
  name: string;
  overview?: string | null;
  posterUrl?: string | null;
  backdropUrl?: string | null;
  parts: TmdbSummaryItem[];
}

export interface TmdbDossier {
  id: number;
  mediaType: TmdbMediaType;
  title: string;
  ptTitle?: string | null;
  originalTitle?: string | null;
  englishTitle?: string | null;
  tagline?: string | null;
  overview?: string | null;
  posterUrl?: string | null;
  backdropUrl?: string | null;
  status?: string | null;
  releaseDate?: string | null;
  lastAirDate?: string | null;
  year?: number | null;
  runtimeMinutes?: number | null;
  numberOfSeasons?: number | null;
  numberOfEpisodes?: number | null;
  lastAiredSeason?: number | null;
  lastAiredEpisode?: number | null;
  nextAiredSeason?: number | null;
  nextAiredEpisode?: number | null;
  voteAverage?: number | null;
  voteCount?: number | null;
  contentRating?: string | null;
  genres: string[];
  networks?: string[];
  studios?: string[];
  originCountries?: string[];
  originalLanguage?: string | null;
  imdbId?: string | null;
  tmdbUrl: string;
  trailerUrl?: string | null;
  trailerName?: string | null;
  cast: TmdbCastMember[];
  crew: TmdbCrewMember[];
  seasons?: TmdbSeasonInfo[];
  collection?: TmdbCollectionInfo | null;
  recommendations: TmdbSummaryItem[];
  similar: TmdbSummaryItem[];
}

export interface TmdbCoverSeasonSummary {
  seasonNumber: number;
  episodeCount: number;
  airDate?: string | null;
  name?: string;
}

export interface TmdbCoverCacheItem {
  id?: number;
  mediaType?: TmdbMediaType;
  url: string | null;
  backdropUrl?: string | null;
  title?: string;
  ptTitle?: string | null;
  originalTitle?: string | null;
  englishTitle?: string | null;
  originalLanguage?: string | null;
  originCountries?: string[];
  overview?: string | null;
  genres?: string[];
  genreIds?: number[];
  networks?: string[];
  studios?: string[];
  voteAverage?: number | null;
  voteCount?: number | null;
  year?: number | null;
  imdbId?: string | null;
  status?: string | null;
  lastAirDate?: string | null;
  numberOfSeasons?: number | null;
  numberOfEpisodes?: number | null;
  seasons?: TmdbCoverSeasonSummary[];
  lastAiredSeason?: number | null;
  lastAiredEpisode?: number | null;
  nextAiredSeason?: number | null;
  nextAiredEpisode?: number | null;
  unmatched?: boolean;
  reviewStatus?: 'matched' | 'candidate_found' | 'ambiguous_review' | 'unmatched';
  candidatesCount?: number;
  candidateSummary?: string;
  lastQueryRaw?: string;
  lastQueryCleaned?: string;
  endpointsTried?: string[];
  lastError?: string | null;
  collectionName?: string;
  matcherVersion?: number;
}

export interface AnimeSeriesMetadata {
  userStatus: 'COMPLETED' | null;
  confirmed?: boolean;
  season?: number;
  episodes?: number;
  seriesEpisodes?: number;
  customTitle?: string | null;
  anilistId?: number;
  tmdbId?: number;
  tmdbMediaType?: TmdbMediaType;
  sourceLabel?: string;
}

export type ActivityDateOverrideMode = 'auto' | 'manual' | 'past';

export interface ActivityDateOverride {
  mode: ActivityDateOverrideMode;
  /** Data ISO YYYY-MM-DD (ou YYYY-MM normalizado para o dia 01) quando mode === 'manual'. */
  date?: string | null;
  updatedAt?: number;
}

export type ActivityDateOverridesMap = Record<string, ActivityDateOverride>;

export interface AnimeSeriesGroup {
  id: string;
  title: string;
  rows: WatchEvent[];
  completeCount: number;
  uniqueEpisodeCount: number;
  years: Set<string>;
  latestDate: string;
}

export type TrackingHealth =
  | 'completed'
  | 'caught_up'
  | 'pending'
  | 'hiatus'
  | 'stale'
  | 'unconfirmed'
  | 'inconsistent';

export interface ProgressModel {
  amount: number | null;
  total: number | null;
  complete: boolean;
  caughtUp: boolean;
  percent: number | null;
  reference?: string | null;
  note?: string | null;
  unidentified?: boolean;
  originalChapters?: number | null;
  translatedChapters?: number | null;
  pendingOriginal?: number | null;
  pendingTranslated?: number | null;
  staleReference?: boolean;
  health?: TrackingHealth;
}

export interface ChapterReference {
  chapter: number | null;
  original_chapters: number | null;
  translated_chapters: number | null;
  original_source?: string | null;
  translation_source?: string | null;
  translation_url?: string | null;
  publication_status?: string | null;
  source?: string | null;
  confidence?: string | null;
  checkedAt?: string | null;
  mangabaka_id?: number | null;
  errors?: string[];
}

export interface BannerPreference {
  mode: 'automatic' | 'library' | 'upload';
  id?: string;
  path?: string;
  position?: number;
  url?: string;
}

export type BannerScope =
  | 'profile'
  | 'mangas'
  | 'animes'
  | 'series'
  | 'filmes'
  | 'quadrinhos'
  | 'livros';

export interface ActivityItem {
  id: number;
  createdAt: number;
  status?: string | null;
  progress?: string | number | null;
  media: AniListMedia;
}

export interface AnimeCoverCacheItem {
  url: string | null;
  title?: string;
  bannerImage?: string;
  id?: number;
  averageScore?: number | null;
  genres?: string[];
  studios?: string[];
  format?: string;
  seasonYear?: number;
  status?: string;
  episodes?: number | null;
  seriesEpisodes?: number | null;
  nextAiringEpisode?: { episode?: number | null; airingAt?: number | null } | null;
  popularity?: number;
  siteUrl?: string;
  unmatched?: boolean;
  matcherVersion?: number;
}

export interface ToastMessage {
  id: number;
  text: string;
  tone: 'info' | 'error' | 'success';
}

export interface DatedTimelineEvent {
  date: Date;
  hasTime: boolean;
  source: 'anilist_manga' | 'anilist_anime' | 'crunchyroll' | 'library_date';
  label?: string;
}

export interface AuditIssue {
  id: string;
  severity: 'error' | 'warning' | 'info';
  category: 'progress' | 'metadata' | 'chapters' | 'ratings' | 'dates' | 'crunchyroll';
  title: string;
  detail: string;
  mediaType?: MediaType;
  anilistId?: number;
  seriesId?: string;
}

export interface BackupPreview {
  valid: boolean;
  version: number | string;
  exportedAt: string | null;
  mangaCount: number;
  animeCount: number;
  watchEventCount: number;
  criticalRatingCount: number;
  preferenceCount: number;
  warnings: string[];
  raw: Record<string, unknown>;
}

export type ShareableSection =
  | 'perfil'
  | 'acompanhamento'
  | 'mangas'
  | 'animes'
  | 'series'
  | 'filmes'
  | 'quadrinhos'
  | 'criticas'
  | 'ranking'
  | 'estatisticas'
  | 'retrospectiva';

export interface AtlasShareProfileSettings {
  enabled: boolean;
  slug: string;
  sections: ShareableSection[];
  updatedAt: string | null;
}

export interface AtlasSharedProfilePayload {
  owner: {
    userId: string;
    displayName: string;
    role: AtlasUserRole;
    anilistUsername: string | null;
  };
  share: AtlasShareProfileSettings;
  mangas: LibraryEntry[];
  animes: LibraryEntry[];
  watchEvents: WatchEvent[];
  animeMetadata: Record<string, AnimeSeriesMetadata>;
  animeCoverCache: Record<string, AnimeCoverCacheItem>;
  tmdbCoverCache: Record<string, TmdbCoverCacheItem>;
  categoryOverrides?: Record<string, WatchMediaKind>;
  activityDateOverrides?: ActivityDateOverridesMap;
  mangaRatings: Record<string, Record<string, number>>;
  animeRatings: Record<string, Record<string, number>>;
  aliases: Record<string, string>;
  chapterRefs: Record<string, number>;
  chapterSources: Record<string, ChapterReference>;
  banners: Partial<Record<BannerScope, BannerPreference>>;
  comics: ComicEntry[];
  reviews: AtlasReview[];
  activities?: ActivityItem[];
  activityLastSyncedAt?: number | null;
  lastSync: {
    manga: string | null;
    anime: string | null;
  };
}

export type ReviewCategory = 'anime' | 'manga' | 'series' | 'movie' | 'comic';

export interface AtlasCommunityMember {
  userId: string;
  displayName: string;
  handle: string;
  role: AtlasUserRole;
}

export interface AtlasReviewComment {
  id: string;
  authorUserId: string;
  authorName: string;
  authorRole: AtlasUserRole;
  body: string;
  containsSpoilers: boolean;
  createdAt: string;
  mentions: string[];
}

export interface AtlasReview {
  id: string;
  mediaKey: string;
  category: ReviewCategory;
  mediaTitle: string;
  mediaCoverUrl?: string | null;
  mediaYear?: number | null;
  authorUserId: string;
  authorName: string;
  authorRole: AtlasUserRole;
  score: number;
  title: string;
  body: string;
  ratingOnly: boolean;
  containsSpoilers: boolean;
  source: 'atlas' | 'letterboxd';
  sourceUrl?: string | null;
  createdAt: string;
  updatedAt: string;
  likes: string[];
  dislikes: string[];
  comments: AtlasReviewComment[];
}

export type ComicStatus = 'CURRENT' | 'COMPLETED' | 'PLANNING' | 'PAUSED' | 'DROPPED';

export type ComicPublicationStatus = 'RELEASING' | 'FINISHED' | 'HIATUS' | 'CANCELLED' | 'UNKNOWN';

export interface ComicStaffCredit {
  name: string;
  role: string;
  roleLabel: string;
}

export interface ComicIssueMilestone {
  number?: string | null;
  name?: string | null;
  coverDate?: string | null;
  siteUrl?: string | null;
}

export interface ComicEntry {
  id: string;
  title: string;
  publisher: string;
  year: number | null;
  releaseDate?: string | null;
  lastIssueDate?: string | null;
  firstIssue?: ComicIssueMilestone | null;
  lastIssue?: ComicIssueMilestone | null;
  issuesRead: number;
  totalIssues: number | null;
  status: ComicStatus;
  publicationStatus?: ComicPublicationStatus | null;
  rating: number | null;
  coverUrl: string | null;
  writers: string[];
  artists: string[];
  staffCredits?: ComicStaffCredit[];
  characters?: string[];
  concepts?: string[];
  locations?: string[];
  genres: string[];
  description: string | null;
  deck?: string | null;
  externalId: string | null;
  source: 'manual' | 'comicvine' | 'metron';
  siteUrl?: string | null;
  trailerUrl?: string | null;
  notes: string | null;
  updatedAt: string;
}

export type ManualWatchOrigin = 'streaming' | 'bluray' | 'tv' | 'cinema' | 'outro';

export interface ManualWatchRewatchEntry {
  watchedDate: string;
  origin: ManualWatchOrigin;
  note?: string;
}

export interface ManualWatchEntry {
  key: string;
  mediaType: TmdbMediaType;
  tmdbId: number;
  title: string;
  year?: number | null;
  posterUrl?: string | null;
  watchedDate: string;
  origin: ManualWatchOrigin;
  status?: 'CURRENT' | 'COMPLETED';
  season?: number | null;
  episodesWatched?: number | null;
  totalEpisodes?: number | null;
  rewatches?: ManualWatchRewatchEntry[];
  updatedAt?: number;
}

export type ManualWatchEntriesMap = Record<string, ManualWatchEntry>;

export interface TmdbPersonCreditItem {
  id: number;
  mediaType: TmdbMediaType;
  title: string;
  originalTitle?: string | null;
  year: number | null;
  releaseDate: string | null;
  posterUrl: string | null;
  voteAverage: number | null;
  role?: string | null;
  department?: 'acting' | 'crew';
  episodeCount?: number | null;
}

export interface TmdbPersonDossier {
  id: number;
  name: string;
  biography: string | null;
  profileUrl: string | null;
  birthday: string | null;
  deathday: string | null;
  placeOfBirth: string | null;
  knownForDepartment: string | null;
  imdbId: string | null;
  tmdbUrl: string;
  castCredits: TmdbPersonCreditItem[];
  crewCredits: TmdbPersonCreditItem[];
}

export interface AniListStaffCreditItem {
  id: number;
  type: MediaType;
  title: string;
  year: number | null;
  format: string | null;
  coverUrl: string | null;
  averageScore: number | null;
  staffRole: string | null;
  siteUrl: string | null;
}

export interface AniListStaffDossier {
  id: number;
  name: string;
  nativeName: string | null;
  description: string | null;
  imageUrl: string | null;
  siteUrl: string | null;
  primaryOccupations: string[];
  homeTown: string | null;
  credits: AniListStaffCreditItem[];
}
