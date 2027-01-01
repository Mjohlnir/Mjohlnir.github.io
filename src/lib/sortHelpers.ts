import { collator } from '@/src/lib/progress';

export type CanonicalSortKey =
  | 'recent'
  | 'personal'
  | 'public'
  | 'popular'
  | 'count'
  | 'year'
  | 'alpha';

export const CANONICAL_SORT_KEYS: readonly CanonicalSortKey[] = [
  'recent',
  'personal',
  'public',
  'popular',
  'count',
  'year',
  'alpha',
] as const;

const LEGACY_SORT_MAP: Record<string, CanonicalSortKey> = {
  score: 'personal',
  rating: 'public',
  progress: 'count',
  progress_desc: 'count',
  title: 'alpha',
  updated: 'recent',
  year_desc: 'year',
  rating_desc: 'personal',
};

/**
 * Normalizes canonical and legacy sort keys (from sessionStorage / viewState)
 * into the unified CanonicalSortKey set without resetting user sessions.
 */
export function normalizeSortKey(
  raw: unknown,
  fallback: CanonicalSortKey = 'recent',
  allowed?: readonly CanonicalSortKey[],
): CanonicalSortKey {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  const mapped: CanonicalSortKey | undefined = (
    CANONICAL_SORT_KEYS as readonly string[]
  ).includes(trimmed)
    ? (trimmed as CanonicalSortKey)
    : LEGACY_SORT_MAP[trimmed];
  if (!mapped) return fallback;
  if (allowed && !allowed.includes(mapped)) return fallback;
  return mapped;
}

/**
 * Compares optional positive numbers in descending order so valid/rated values (> 0)
 * ALWAYS appear before missing/unrated values (null, undefined, NaN, <= 0), with a
 * deterministic Portuguese collator tie-break on display titles.
 */
export function compareOptionalNumberDesc(
  a: number | null | undefined,
  b: number | null | undefined,
  titleA = '',
  titleB = '',
): number {
  const validA = typeof a === 'number' && Number.isFinite(a) && a > 0;
  const validB = typeof b === 'number' && Number.isFinite(b) && b > 0;
  if (validA !== validB) return validA ? -1 : 1;
  if (validA && validB && b! !== a!) return b! - a!;
  return titleA || titleB ? collator.compare(titleA, titleB) : 0;
}

/**
 * Computes the catalog prior mean (C) across entries with valid positive ratings.
 */
export function computeBayesianPriorMean(
  ratings: Array<number | null | undefined>,
  fallbackMean = 6.8,
): number {
  let sum = 0;
  let count = 0;
  for (const r of ratings) {
    if (typeof r === 'number' && Number.isFinite(r) && r > 0) {
      sum += r;
      count++;
    }
  }
  return count > 0 ? sum / count : fallbackMean;
}

/**
 * IMDb Top 250 Bayesian weighted rating:
 *   WR = (v / (v + m)) * R + (m / (v + m)) * C
 * Safe fallback: when catalogHasVotes is false (no item has cached voteCount yet),
 * returns raw rating R so legacy caches still sort meaningfully.
 */
export function computeWeightedRating(
  rating: number | null | undefined,
  voteCount: number | null | undefined,
  priorMean: number,
  minVotes = 1000,
  catalogHasVotes = true,
): number | null {
  if (typeof rating !== 'number' || !Number.isFinite(rating) || rating <= 0) {
    return null;
  }
  if (!catalogHasVotes) return rating;
  const v =
    typeof voteCount === 'number' && Number.isFinite(voteCount) && voteCount > 0
      ? voteCount
      : 0;
  const m = Math.max(1, minVotes);
  return (v / (v + m)) * rating + (m / (v + m)) * priorMean;
}

/**
 * Deterministic comparator for Bayesian-ranked movie/series lists.
 * Prioritizes valid weighted scores descending, breaks ties by voteCount descending,
 * then by canonical Portuguese title ascending.
 */
export function compareBayesianDesc(
  scoreA: number | null | undefined,
  votesA: number | null | undefined,
  scoreB: number | null | undefined,
  votesB: number | null | undefined,
  titleA = '',
  titleB = '',
  minVotes = 0,
): number {
  const validA = typeof scoreA === 'number' && Number.isFinite(scoreA) && scoreA > 0;
  const validB = typeof scoreB === 'number' && Number.isFinite(scoreB) && scoreB > 0;
  if (validA !== validB) return validA ? -1 : 1;
  if (validA && validB) {
    const vA = typeof votesA === 'number' && Number.isFinite(votesA) && votesA > 0 ? votesA : 0;
    const vB = typeof votesB === 'number' && Number.isFinite(votesB) && votesB > 0 ? votesB : 0;
    const meetsA = minVotes <= 0 || vA >= minVotes;
    const meetsB = minVotes <= 0 || vB >= minVotes;
    if (meetsA !== meetsB && (vA > 0 || vB > 0)) {
      return meetsA ? -1 : 1;
    }
    const diff = scoreB! - scoreA!;
    if (Math.abs(diff) > 1e-6) return diff;
    if (vB !== vA) return vB - vA;
  }
  return titleA || titleB ? collator.compare(titleA, titleB) : 0;
}

export const SORT_OPTION_LABELS = {
  manga: {
    recent: 'Lidos recentemente',
    personal: 'Minha maior nota (Atlas)',
    public: 'Melhor nota (AniList)',
    popular: 'Mais populares',
    count: 'Mais capítulos lidos',
    year: 'Ano mais recente',
    alpha: 'Nome (A–Z)',
  },
  anime: {
    recent: 'Assistidos recentemente',
    personal: 'Minha maior nota (Atlas)',
    public: 'Melhor nota (AniList)',
    popular: 'Mais populares',
    count: 'Mais episódios',
    year: 'Ano mais recente',
    alpha: 'Nome (A–Z)',
  },
  series: {
    recent: 'Assistidos recentemente',
    personal: 'Minha maior nota (Atlas)',
    public: 'Melhor nota (TMDb)',
    popular: 'Mais populares',
    count: 'Mais episódios',
    year: 'Ano mais recente',
    alpha: 'Nome (A–Z)',
  },
  movie: {
    recent: 'Assistidos recentemente',
    personal: 'Minha maior nota (Atlas)',
    public: 'Melhor nota (TMDb)',
    popular: 'Mais populares',
    count: 'Maior duração',
    year: 'Ano mais recente',
    alpha: 'Nome (A–Z)',
  },
  comics: {
    recent: 'Lidos recentemente',
    personal: 'Minha maior nota (Atlas)',
    count: 'Mais edições lidas',
    year: 'Ano mais recente',
    alpha: 'Nome (A–Z)',
  },
} as const;
