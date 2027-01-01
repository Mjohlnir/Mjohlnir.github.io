import { getCriticalMean } from '@/src/lib/mediaHelpers';
import type {
  ActivityItem,
  AnimeSeriesGroup,
  AtlasReview,
  ComicEntry,
  LibraryEntry,
  WatchEvent,
} from '@/src/types/atlas';

export type BadgeTier = 'none' | 'bronze' | 'silver' | 'gold' | 'platinum';

export type BadgeGroup = 'comportamento' | 'midia';

export interface BadgeTierStep {
  tier: Exclude<BadgeTier, 'none'>;
  label: string;
  threshold: number;
  unlocked: boolean;
}

export interface AtlasBadge {
  id: string;
  title: string;
  equipTitle: string;
  group: BadgeGroup;
  description: string;
  unit: string;
  current: number;
  tier: BadgeTier;
  tierLabel: string;
  nextTier: Exclude<BadgeTier, 'none'> | null;
  nextTierLabel: string | null;
  nextThreshold: number;
  progressLabel: string;
  progressPct: number;
  tiers: BadgeTierStep[];
}

export interface AtlasXpBreakdown {
  completionsXp: number;
  consumptionXp: number;
  critiquesXp: number;
  consistencyXp: number;
}

export interface AtlasProgressionStats {
  totalXp: number;
  level: number;
  currentLevelXp: number;
  nextLevelXp: number;
  progressPct: number;
  rankTitle: string;
  breakdown: AtlasXpBreakdown;
  metrics: {
    completedTotal: number;
    completedMangas: number;
    completedAnimes: number;
    completedSeries: number;
    completedMovies: number;
    completedComics: number;
    chaptersRead: number;
    episodesWatched: number;
    animeEpisodesWatched: number;
    seriesEpisodesWatched: number;
    comicIssuesRead: number;
    moviesCount: number;
    seriesCount: number;
    writtenCritiques: number;
    ratingsCount: number;
    activeDays: number;
    longestStreak: number;
    recentSyncBonus: boolean;
  };
  badges: AtlasBadge[];
  unlockedBadgesCount: number;
}

export const BADGE_TIER_LABELS: Record<BadgeTier, string> = {
  none: 'Bloqueada',
  bronze: 'Bronze',
  silver: 'Prata',
  gold: 'Ouro',
  platinum: 'Platina',
};

export const BADGE_TIER_RANK: Record<BadgeTier, number> = {
  none: 0,
  bronze: 1,
  silver: 2,
  gold: 3,
  platinum: 4,
};

export function detectUnlockedBadgeUpgrades(
  badges: AtlasBadge[],
  seenTiers: Record<string, number>,
): { upgrades: AtlasBadge[]; nextSeen: Record<string, number> } {
  const nextSeen: Record<string, number> = { ...seenTiers };
  const upgrades: AtlasBadge[] = [];
  for (const badge of badges) {
    const curRank = BADGE_TIER_RANK[badge.tier];
    const prevRank = Number(seenTiers[badge.id] || 0);
    if (curRank > prevRank) {
      upgrades.push(badge);
      nextSeen[badge.id] = curRank;
    } else if (curRank > 0 && !(badge.id in nextSeen)) {
      nextSeen[badge.id] = curRank;
    }
  }
  return { upgrades, nextSeen };
}

const TIER_ORDER: Array<Exclude<BadgeTier, 'none'>> = ['bronze', 'silver', 'gold', 'platinum'];

export function xpSpanForLevel(level: number): number {
  const safe = Math.max(1, Math.trunc(level));
  return 250 + (safe - 1) * 150;
}

export function resolveRankTitle(level: number): string {
  if (level >= 45) return 'Mestre do Atlas';
  if (level >= 30) return 'Especialista';
  if (level >= 20) return 'Arquivista';
  if (level >= 10) return 'Cronista';
  if (level >= 5) return 'Curador';
  return 'Explorador';
}

function computeLongestDayStreak(dayKeys: string[]): number {
  if (!dayKeys.length) return 0;
  const sorted = [...new Set(dayKeys)]
    .map((k) => {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(k);
      if (!m) return Number.NaN;
      return Math.floor(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86_400_000);
    })
    .filter((n) => Number.isFinite(n))
    .sort((a, b) => a - b);

  if (!sorted.length) return 0;
  let longest = 1;
  let current = 1;
  for (let i = 1; i < sorted.length; i++) {
    const diff = sorted[i] - sorted[i - 1];
    if (diff === 1) {
      current += 1;
      if (current > longest) longest = current;
    } else if (diff > 1) {
      current = 1;
    }
  }
  return longest;
}

function toDayKeyFromDateLike(raw?: string | null): string {
  if (!raw) return '';
  const d = new Date(raw);
  if (!Number.isFinite(d.getTime())) return '';
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(
    d.getUTCDate(),
  ).padStart(2, '0')}`;
}

function buildTieredBadge(params: {
  id: string;
  title: string;
  equipTitle: string;
  group: BadgeGroup;
  description: string;
  unit: string;
  current: number;
  thresholds: [number, number, number, number];
}): AtlasBadge {
  const current = Math.max(0, Math.floor(params.current));
  const tiers: BadgeTierStep[] = TIER_ORDER.map((tier, idx) => ({
    tier,
    label: BADGE_TIER_LABELS[tier],
    threshold: params.thresholds[idx],
    unlocked: current >= params.thresholds[idx],
  }));

  let tier: BadgeTier = 'none';
  let nextTierIdx = 0;
  for (let i = 0; i < tiers.length; i++) {
    if (tiers[i].unlocked) {
      tier = tiers[i].tier;
      nextTierIdx = i + 1;
    }
  }

  const hasNext = nextTierIdx < tiers.length;
  const nextStep = hasNext ? tiers[nextTierIdx] : null;
  const targetThreshold = nextStep ? nextStep.threshold : tiers[tiers.length - 1].threshold;
  const progressPct = targetThreshold > 0 ? Math.min(100, Math.round((current / targetThreshold) * 100)) : 100;

  return {
    id: params.id,
    title: params.title,
    equipTitle: params.equipTitle,
    group: params.group,
    description: params.description,
    unit: params.unit,
    current,
    tier,
    tierLabel: BADGE_TIER_LABELS[tier],
    nextTier: nextStep ? nextStep.tier : null,
    nextTierLabel: nextStep ? nextStep.label : null,
    nextThreshold: targetThreshold,
    progressLabel: nextStep ? `${current}/${nextStep.threshold}` : `${current}/${targetThreshold} · Máx.`,
    progressPct,
    tiers,
  };
}

export function computeAtlasProgression(input: {
  mangaEntries: LibraryEntry[];
  animeEntries: LibraryEntry[];
  seriesGroups?: AnimeSeriesGroup[];
  movieGroups?: AnimeSeriesGroup[];
  comicsEntries?: ComicEntry[];
  watchEvents?: WatchEvent[];
  activities?: ActivityItem[];
  mangaRatings?: Record<string, Record<string, number>>;
  animeRatings?: Record<string, Record<string, number>>;
  userReviews?: AtlasReview[];
  currentUserId?: string | null;
  currentUsername?: string | null;
  animeLastSync?: string | null;
  nowMs?: number;
}): AtlasProgressionStats {
  const seriesGroups = input.seriesGroups || [];
  const movieGroups = input.movieGroups || [];
  const comicsEntries = input.comicsEntries || [];
  const watchEvents = input.watchEvents || [];
  const activities = input.activities || [];
  const mangaRatings = input.mangaRatings || {};
  const animeRatings = input.animeRatings || {};
  const userReviews = input.userReviews || [];
  const targetUserId = String(input.currentUserId || '').trim();
  const targetUsername = String(input.currentUsername || '').trim().toLowerCase();

  const ownReviews = userReviews.filter((r) => {
    const revUid = String(r.authorUserId || '').trim();
    const revName = String(r.authorName || '').trim().toLowerCase();
    if (targetUserId) {
      return revUid.length > 0 && revUid === targetUserId;
    }
    if (targetUsername) {
      return !revUid && revName.length > 0 && revName === targetUsername;
    }
    // Never count site-wide reviews from unidentified authors
    return false;
  });

  // Deduplicate per-media sources at calculation origin so repeated imports/aliases never double-count milestones
  const dedupeByKey = <T,>(items: T[], getKey: (item: T) => string): T[] => {
    const map = new Map<string, T>();
    for (const item of items) {
      const k = getKey(item);
      if (!k || map.has(k)) continue;
      map.set(k, item);
    }
    return [...map.values()];
  };

  const uniqueMangas = dedupeByKey(input.mangaEntries, (e) => String(e.media?.id || e.anilist_id || ''));
  const uniqueAnimes = dedupeByKey(input.animeEntries, (e) => String(e.media?.id || e.anilist_id || ''));
  const uniqueSeries = dedupeByKey(seriesGroups, (g) => String(g.id || g.title || '').trim().toLowerCase());
  const uniqueMovies = dedupeByKey(movieGroups, (g) => String(g.id || g.title || '').trim().toLowerCase());
  const uniqueComics = dedupeByKey(comicsEntries, (c) => String(c.id || c.title || '').trim().toLowerCase());

  const completedMangas = uniqueMangas.filter((e) => e.status === 'COMPLETED').length;
  const completedAnimes = uniqueAnimes.filter((e) => e.status === 'COMPLETED').length;
  const completedSeries = uniqueSeries.filter(
    (g) => g.rows.length > 0 && g.rows.every((r) => r.completed),
  ).length;
  const completedMovies = uniqueMovies.filter(
    (g) => g.completeCount > 0 || g.rows.some((r) => r.completed),
  ).length;
  const completedComics = uniqueComics.filter((c) => c.status === 'COMPLETED').length;
  const completedTotal =
    completedMangas + completedAnimes + completedSeries + completedMovies + completedComics;

  const chaptersRead = uniqueMangas.reduce((acc, e) => acc + Math.max(0, e.progress || 0), 0);
  const anilistAnimeEps = uniqueAnimes.reduce(
    (acc, e) => acc + Math.max(0, e.progress || 0),
    0,
  );
  const seriesEpsWatched = uniqueSeries.reduce(
    (acc, g) => acc + Math.max(0, g.completeCount || g.uniqueEpisodeCount || g.rows.length || 0),
    0,
  );
  const animeStreamEps = watchEvents.filter((w) => w.completed).length;
  const animeEpisodesWatched = Math.max(anilistAnimeEps, animeStreamEps);
  const seriesEpisodesWatched = seriesEpsWatched;
  const episodesWatched = animeEpisodesWatched + seriesEpisodesWatched;
  const comicIssuesRead = uniqueComics.reduce(
    (acc, c) => acc + Math.max(0, Number(c.issuesRead) || 0),
    0,
  );

  // Written critiques & ratings strictly scoped to the current user (zero extra reads)
  const writtenReviewsCount = ownReviews.filter(
    (r) => !r.ratingOnly && String(r.body || '').trim().length > 0,
  ).length;
  const comicNotesCount = comicsEntries.filter(
    (c) => String(c.notes || '').trim().length > 0,
  ).length;
  const writtenCritiques = writtenReviewsCount + comicNotesCount;

  let criticalRatingsCount = 0;
  for (const val of Object.values(mangaRatings)) {
    if (getCriticalMean(val) !== null) criticalRatingsCount += 1;
  }
  for (const val of Object.values(animeRatings)) {
    if (getCriticalMean(val) !== null) criticalRatingsCount += 1;
  }
  const anilistScoreCount =
    input.mangaEntries.filter((e) => e.score > 0).length +
    input.animeEntries.filter((e) => e.score > 0).length;
  const comicScoreCount = comicsEntries.filter((c) => Number(c.rating) > 0).length;
  const ratingsCount = Math.max(criticalRatingsCount, anilistScoreCount) + comicScoreCount;
  const criticScoreTotal = writtenCritiques + ratingsCount;

  // Consistency / activity days & sync streak
  const dayKeysSet = new Set<string>();
  for (const a of activities) {
    const ts = Number(a?.createdAt);
    if (!Number.isFinite(ts) || ts <= 0) continue;
    const d = new Date(ts * 1000);
    dayKeysSet.add(
      `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(
        d.getUTCDate(),
      ).padStart(2, '0')}`,
    );
  }
  for (const w of watchEvents) {
    const key = toDayKeyFromDateLike(w.date);
    if (key) dayKeysSet.add(key);
  }
  for (const g of seriesGroups) {
    for (const r of g.rows) {
      const key = toDayKeyFromDateLike(r.date);
      if (key) dayKeysSet.add(key);
    }
  }
  for (const g of movieGroups) {
    for (const r of g.rows) {
      const key = toDayKeyFromDateLike(r.date);
      if (key) dayKeysSet.add(key);
    }
  }
  const syncDayKey = toDayKeyFromDateLike(input.animeLastSync);
  if (syncDayKey) dayKeysSet.add(syncDayKey);

  const activeDays = dayKeysSet.size;
  const longestStreak = computeLongestDayStreak([...dayKeysSet]);
  const now = input.nowMs ?? Date.now();
  const syncTs = input.animeLastSync ? Date.parse(input.animeLastSync) : Number.NaN;
  const recentSyncBonus = Number.isFinite(syncTs) && now - syncTs <= 7 * 86_400_000 && now >= syncTs;

  const completionsXp =
    completedMangas * 60 +
    completedAnimes * 60 +
    completedSeries * 75 +
    completedMovies * 45 +
    completedComics * 55;
  const consumptionXp =
    chaptersRead * 2 + episodesWatched * 3 + comicIssuesRead * 4;
  const critiquesXp = writtenCritiques * 50 + ratingsCount * 15;
  const consistencyXp =
    activeDays * 8 + Math.min(longestStreak, 60) * 25 + (recentSyncBonus ? 40 : 0);

  const totalXp = completionsXp + consumptionXp + critiquesXp + consistencyXp;

  let level = 1;
  let remaining = totalXp;
  let nextLevelXp = xpSpanForLevel(level);
  while (remaining >= nextLevelXp && level < 999) {
    remaining -= nextLevelXp;
    level += 1;
    nextLevelXp = xpSpanForLevel(level);
  }
  const currentLevelXp = remaining;
  const progressPct =
    nextLevelXp > 0 ? Math.min(100, Math.round((currentLevelXp / nextLevelXp) * 100)) : 100;

  const badges: AtlasBadge[] = [
    buildTieredBadge({
      id: 'critico',
      title: 'Crítico',
      equipTitle: 'Crítico',
      group: 'comportamento',
      description: 'Críticas escritas, notas e avaliações registradas nas suas mídias.',
      unit: 'avaliações',
      current: criticScoreTotal,
      thresholds: [5, 15, 40, 100],
    }),
    buildTieredBadge({
      id: 'mestre-sequencia',
      title: 'Mestre da Sequência',
      equipTitle: 'Mestre da Sequência',
      group: 'comportamento',
      description: 'Maior sequência de dias consecutivos com leitura, reprodução ou sincronização.',
      unit: 'dias seguidos',
      current: longestStreak,
      thresholds: [3, 7, 14, 30],
    }),
    buildTieredBadge({
      id: 'completista',
      title: 'Completista',
      equipTitle: 'Completista',
      group: 'comportamento',
      description: 'Total único de obras concluídas somando Mangás, Animes, Séries, Filmes e Quadrinhos.',
      unit: 'obras concluídas',
      current: completedTotal,
      thresholds: [15, 60, 180, 400],
    }),
    buildTieredBadge({
      id: 'cinefilo',
      title: 'Cinéfilo',
      equipTitle: 'Cinéfilo',
      group: 'comportamento',
      description: 'Filmes assistidos e registrados no seu histórico.',
      unit: 'filmes assistidos',
      current: completedMovies,
      thresholds: [10, 35, 80, 160],
    }),
    buildTieredBadge({
      id: 'midia-mangas',
      title: 'Mangás',
      equipTitle: 'Leitor de Mangás',
      group: 'midia',
      description: 'Marco de mangás únicos catalogados na sua biblioteca (Platina: 400+).',
      unit: 'mangás',
      current: uniqueMangas.length,
      thresholds: [40, 120, 250, 400],
    }),
    buildTieredBadge({
      id: 'midia-animes',
      title: 'Animes',
      equipTitle: 'Colecionador de Animes',
      group: 'midia',
      description: 'Marco de animes únicos na sua coleção, sem somar séries (Platina: 600+).',
      unit: 'animes',
      current: uniqueAnimes.length,
      thresholds: [60, 180, 360, 600],
    }),
    buildTieredBadge({
      id: 'midia-series',
      title: 'Séries',
      equipTitle: 'Especialista em Séries',
      group: 'midia',
      description: 'Marco de séries únicas acompanhadas no Atlas (Platina: 450+).',
      unit: 'séries',
      current: uniqueSeries.length,
      thresholds: [45, 130, 270, 450],
    }),
    buildTieredBadge({
      id: 'midia-filmes',
      title: 'Filmes',
      equipTitle: 'Amante de Cinema',
      group: 'midia',
      description: 'Marco de filmes únicos catalogados na sua biblioteca (Platina: 1000+).',
      unit: 'filmes',
      current: uniqueMovies.length,
      thresholds: [100, 300, 650, 1000],
    }),
    buildTieredBadge({
      id: 'midia-quadrinhos',
      title: 'Quadrinhos',
      equipTitle: 'Guardião de Quadrinhos',
      group: 'midia',
      description: 'Marco de edições lidas em Quadrinhos.',
      unit: 'edições',
      current: comicIssuesRead,
      thresholds: [10, 50, 150, 400],
    }),
  ];

  return {
    totalXp,
    level,
    currentLevelXp,
    nextLevelXp,
    progressPct,
    rankTitle: resolveRankTitle(level),
    breakdown: {
      completionsXp,
      consumptionXp,
      critiquesXp,
      consistencyXp,
    },
    metrics: {
      completedTotal,
      completedMangas,
      completedAnimes,
      completedSeries,
      completedMovies,
      completedComics,
      chaptersRead,
      episodesWatched,
      animeEpisodesWatched,
      seriesEpisodesWatched,
      comicIssuesRead,
      moviesCount: uniqueMovies.length,
      seriesCount: uniqueSeries.length,
      writtenCritiques,
      ratingsCount,
      activeDays,
      longestStreak,
      recentSyncBonus,
    },
    badges,
    unlockedBadgesCount: badges.filter((b) => b.tier !== 'none').length,
  };
}
