import type {
  AniListMedia,
  AnimeSeriesMetadata,
  ChapterReference,
  LibraryEntry,
  ManualWatchEntry,
  ProgressModel,
  TrackingHealth,
  WatchEvent,
} from '@/src/types/atlas';

const ptFormatter = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 });
export const collator = new Intl.Collator('pt-BR', { sensitivity: 'base', numeric: true });

export function formatNum(value: number): string {
  return ptFormatter.format(value);
}

export function normalizeSearchText(value: unknown): string {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase('pt-BR')
    .replace(/\s+/g, ' ')
    .trim();
}

export function tokenizeSearchWords(text: string): string[] {
  return normalizeSearchText(text)
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

const STYLIZED_CHAR_MAP: Record<string, string> = {
  '0': 'o',
  '1': 'i',
  '3': 'e',
  '4': 'a',
  '5': 's',
  '7': 't',
  '8': 'b',
  '@': 'a',
  '$': 's',
};

const STYLIZED_TOKEN_ALIASES: Record<string, string> = {
  se7en: 'seven',
  s7ven: 'seven',
  f0ur: 'four',
};

/**
 * Produces normalized stylized variants for mixed alphanumeric tokens (e.g., "Se7en" -> "seven")
 * without mutating pure numeric tokens such as "007", "1999", or "2011".
 */
export function normalizeSearchStylizedText(value: unknown): string {
  const base = normalizeSearchText(value);
  if (!base) return '';
  const words = base
    .replace(/[^\p{L}\p{N}@$]+/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const extras: string[] = [];
  for (const w of words) {
    if (STYLIZED_TOKEN_ALIASES[w]) {
      extras.push(STYLIZED_TOKEN_ALIASES[w]);
      continue;
    }
    const hasLetter = /\p{L}/u.test(w);
    const hasDigitOrSymbol = /[0-9@$]/.test(w);
    if (hasLetter && hasDigitOrSymbol) {
      const folded = w
        .split('')
        .map((ch) => STYLIZED_CHAR_MAP[ch] ?? ch)
        .join('');
      if (folded !== w) extras.push(folded);
      if (w.includes('7')) {
        const vFolded = w
          .split('')
          .map((ch) => (ch === '7' ? 'v' : STYLIZED_CHAR_MAP[ch] ?? ch))
          .join('');
        if (vFolded !== w && vFolded !== folded) extras.push(vFolded);
      }
    }
  }
  return extras.length ? `${words.join(' ')} ${[...new Set(extras)].join(' ')}` : words.join(' ');
}

export const BILINGUAL_FRANCHISE_ALIASES: Array<[string, string[]]> = [
  ['lord of the rings', ['senhor dos aneis', 'sociedade do anel', 'duas torres', 'retorno do rei', 'fellowship of the ring', 'two towers', 'return of the king']],
  ['senhor dos aneis', ['lord of the rings', 'fellowship of the ring', 'two towers', 'return of the king', 'sociedade do anel', 'duas torres', 'retorno do rei']],
  ['senhor dos', ['senhor dos aneis', 'lord of the rings']],
  ['senhor', ['senhor dos aneis', 'lord of the rings']],
  ['aneis', ['senhor dos aneis', 'lord of the rings']],
  ['fellowship', ['sociedade do anel', 'lord of the rings']],
  ['sociedade do anel', ['fellowship of the ring', 'lord of the rings']],
  ['duas torres', ['two towers', 'lord of the rings']],
  ['retorno do rei', ['return of the king', 'lord of the rings']],
  ['silence of the lambs', ['silencio dos inocentes']],
  ['silencio dos inocentes', ['silence of the lambs']],
  ['seven', ['se7en', 'sete crimes capitais']],
  ['se7en', ['seven', 'sete crimes capitais']],
  ['star wars', ['guerra nas estrelas']],
  ['guerra nas estrelas', ['star wars']],
  ['dark knight', ['cavaleiro das trevas', 'batman']],
  ['cavaleiro das trevas', ['dark knight', 'batman']],
  ['avengers', ['vingadores']],
  ['vingadores', ['avengers']],
  ['godfather', ['poderoso chefao']],
  ['poderoso chefao', ['godfather']],
  ['back to the future', ['de volta para o futuro']],
  ['de volta para o futuro', ['back to the future']],
  ['terminator', ['exterminador do futuro']],
  ['exterminador do futuro', ['terminator']],
  ['spider man', ['homem aranha']],
  ['homem aranha', ['spider man']],
  ['housemaid', ['empregada']],
  ['empregada', ['housemaid']],
  ['big short', ['grande aposta']],
  ['grande aposta', ['big short']],
  ['pirates of the caribbean', ['piratas do caribe']],
  ['piratas do caribe', ['pirates of the caribbean']],
  ['hunger games', ['jogos vorazes']],
  ['jogos vorazes', ['hunger games']],
  ['planet of the apes', ['planeta dos macacos']],
  ['planeta dos macacos', ['planet of the apes']],
  ['fight club', ['clube da luta']],
  ['clube da luta', ['fight club']],
  ['inception', ['a origem']],
  ['a origem', ['inception']],
  ['interstellar', ['interestelar']],
  ['interestelar', ['interstellar']],
  ['city of god', ['cidade de deus']],
  ['cidade de deus', ['city of god']],
  ['goodfellas', ['os bons companheiros']],
  ['os bons companheiros', ['goodfellas']],
  ['shawshank redemption', ['um sonho de liberdade']],
  ['um sonho de liberdade', ['shawshank redemption']],
  ['schindler s list', ['a lista de schindler']],
  ['a lista de schindler', ['schindler s list']],
  ['saving private ryan', ['o resgate do soldado ryan']],
  ['o resgate do soldado ryan', ['saving private ryan']],
  ['no country for old men', ['onde os fracos nao tem vez']],
  ['onde os fracos nao tem vez', ['no country for old men']],
  ['there will be blood', ['sangue negro']],
  ['sangue negro', ['there will be blood']],
  ['the departed', ['os infiltrados']],
  ['os infiltrados', ['the departed']],
  ['shutter island', ['ilha do medo']],
  ['ilha do medo', ['shutter island']],
  ['parasite', ['parasita']],
  ['parasita', ['parasite']],
  ['the shining', ['o iluminado']],
  ['o iluminado', ['the shining']],
  ['braveheart', ['coracao valente']],
  ['coracao valente', ['braveheart']],
  ['gladiator', ['gladiador']],
  ['gladiador', ['gladiator']],
  ['good will hunting', ['genio indomavel']],
  ['genio indomavel', ['good will hunting']],
  ['green mile', ['a espera de um milagre']],
  ['a espera de um milagre', ['green mile']],
  ['pulp fiction', ['tempo de violencia']],
  ['tempo de violencia', ['pulp fiction']],
  ['the sopranos', ['familia soprano']],
  ['familia soprano', ['the sopranos']],
  ['the wire', ['a escuta']],
  ['a escuta', ['the wire']],
  ['breaking bad', ['a quimica do mal']],
  ['a quimica do mal', ['breaking bad']],
];

export function expandSearchQueryVariants(
  rawQuery: string,
): Array<{ tokens: string[]; phrase: string; isAlias: boolean; isFranchiseRoot: boolean }> {
  const baseTokens = tokenizeSearchWords(rawQuery);
  if (!baseTokens.length) return [];
  const joined = baseTokens.join(' ');
  const variants: Array<{ tokens: string[]; phrase: string; isAlias: boolean; isFranchiseRoot: boolean }> = [
    { tokens: baseTokens, phrase: joined, isAlias: false, isFranchiseRoot: false },
  ];
  const seen = new Set<string>([joined]);

  const stylized = normalizeSearchStylizedText(rawQuery);
  for (const candPhrase of stylized ? [stylized] : []) {
    const sTokens = tokenizeSearchWords(candPhrase);
    const tail = sTokens.slice(baseTokens.length);
    for (const extra of tail) {
      if (!seen.has(extra)) {
        seen.add(extra);
        variants.push({ tokens: [extra], phrase: extra, isAlias: true, isFranchiseRoot: false });
      }
    }
  }

  for (const [needle, alts] of BILINGUAL_FRANCHISE_ALIASES) {
    const exactOrWordHit =
      joined === needle ||
      joined.startsWith(`${needle} `) ||
      joined.endsWith(` ${needle}`) ||
      joined.includes(` ${needle} `);
    if (!exactOrWordHit) continue;
    for (const alt of alts) {
      const nextPhrase = joined === needle ? alt : joined.replace(needle, alt);
      const nextTokens = tokenizeSearchWords(nextPhrase);
      const norm = nextTokens.join(' ');
      if (!norm || seen.has(norm)) continue;
      seen.add(norm);
      variants.push({
        tokens: nextTokens,
        phrase: norm,
        isAlias: true,
        isFranchiseRoot:
          needle === 'senhor dos aneis' ||
          needle === 'senhor dos' ||
          needle === 'senhor' ||
          needle === 'lord of the rings',
      });
    }
  }
  return variants;
}

export function haystackMatchesTokens(
  words: string[],
  phraseHaystack: string,
  tokens: string[],
  phrase: string,
): { matched: boolean; exactPhrase: boolean; allWordStarts: boolean } {
  if (!tokens.length) return { matched: false, exactPhrase: false, allWordStarts: false };
  const exactPhrase = phrase.length >= 2 && ` ${phraseHaystack} `.includes(` ${phrase} `);
  const allWordStarts = tokens.every((tok) =>
    words.some((w) => w === tok || (tok.length >= 3 && w.startsWith(tok))),
  );
  if (exactPhrase || allWordStarts) {
    return { matched: true, exactPhrase, allWordStarts };
  }
  const fallback = tokens.length === 1 && tokens[0].length >= 5 && phraseHaystack.includes(tokens[0]);
  return { matched: fallback, exactPhrase: false, allWordStarts: false };
}

export function matchesSearch(query: unknown, candidates: unknown[]): boolean {
  const needle = normalizeSearchText(query);
  if (!needle) return true;
  const tokens = tokenizeSearchWords(needle);
  if (!tokens.length) return true;

  const normalizedCandidates = candidates.map(normalizeSearchText).filter(Boolean);
  if (!normalizedCandidates.length) return false;

  const wordSet = new Set<string>();
  const joinedHaystackParts: string[] = [];
  for (const c of normalizedCandidates) {
    const words = tokenizeSearchWords(c);
    if (!words.length) continue;
    for (const w of words) wordSet.add(w);
    joinedHaystackParts.push(words.join(' '));
  }
  const normalizedHaystack = joinedHaystackParts.join(' | ');
  const phraseQuery = tokens.join(' ');
  if (phraseQuery.length >= 2 && normalizedHaystack.includes(phraseQuery)) {
    return true;
  }

  return tokens.every((token) => {
    if (token.length <= 3) {
      return wordSet.has(token);
    }
    return normalizedHaystack.includes(token);
  });
}

function toFiniteNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function toPositiveNumber(value: unknown): number | null {
  const n = toFiniteNumber(value);
  return n !== null && n > 0 ? n : null;
}

export function isStaleChapterReference(
  source?: Partial<ChapterReference> | null,
  mediaStatus?: string | null,
  nowMs = Date.now(),
): boolean {
  if (mediaStatus !== 'RELEASING') return false;
  if (!source?.checkedAt) return true;
  const ts = Date.parse(source.checkedAt);
  if (!Number.isFinite(ts)) return true;
  const ageDays = (nowMs - ts) / 86400000;
  return ageDays > 14;
}

export function computeProgress(
  current: unknown,
  total: unknown,
  complete = false,
): ProgressModel {
  const n = toFiniteNumber(current);
  const denominator = toPositiveNumber(total);
  const amount = n === null ? null : Math.max(0, n);
  const caughtUp =
    !complete && denominator !== null && amount !== null && amount >= denominator;
  const percent = complete
    ? 100
    : amount === null || denominator === null
      ? null
      : Math.min(100, 100 * (amount / denominator));

  return {
    amount,
    total: denominator,
    complete,
    caughtUp,
    percent,
  };
}

export function publishedAnimeCount(media?: Partial<AniListMedia> | null): number | null {
  if (!media) return null;
  if (media.status === 'FINISHED') return toPositiveNumber(media.episodes);
  if (media.status !== 'RELEASING') return null;
  const next = toPositiveNumber(media.nextAiringEpisode?.episode);
  return next !== null && next > 1 ? next - 1 : null;
}

export function computeMangaProgress(
  entry: Partial<LibraryEntry>,
  manualTotal?: number | null,
  source?: Partial<ChapterReference> | null,
  nowMs = Date.now(),
): ProgressModel {
  const media = entry.media ?? ({} as AniListMedia);
  const original = toPositiveNumber(source?.original_chapters);
  const translated = toPositiveNumber(source?.translated_chapters);
  const manual = toPositiveNumber(manualTotal);
  const finishedChapters = media.status === 'FINISHED' ? toPositiveNumber(media.chapters) : null;

  const candidates: Array<[number | null, string]> = [
    [finishedChapters, 'Total da obra · AniList'],
    [original, source?.original_source ? `Original · ${source.original_source}` : 'Capítulos publicados · original'],
    [manual, 'Capítulos publicados · referência pessoal'],
    [
      toPositiveNumber(source?.chapter),
      source?.source ? `Referência publicada · ${source.source}` : 'Referência publicada',
    ],
    [
      translated,
      source?.translation_source
        ? `Tradução · ${source.translation_source}`
        : 'Capítulos publicados · tradução',
    ],
  ];

  const read = toFiniteNumber(entry.progress);
  const complete = entry.status === 'COMPLETED';
  const effectivePubStatus =
    media.status === 'FINISHED' || media.status === 'CANCELLED'
      ? media.status
      : source?.publication_status || media.status || null;
  const isPublishedClosed = effectivePubStatus === 'FINISHED';
  const known = candidates.filter((pair): pair is [number, string] => pair[0] !== null);
  const selected = known.find(
    ([count]) => complete || read === null || count >= read,
  );
  const closedRef =
    !selected && isPublishedClosed && finishedChapters !== null
      ? ([finishedChapters, 'Total da obra · AniList'] as [number, string])
      : undefined;
  const manualRefBelow =
    !selected && !closedRef && manual !== null
      ? ([manual, 'Capítulos publicados · referência pessoal'] as [number, string])
      : undefined;
  const outdatedAuto = !selected && !closedRef && !manualRefBelow ? known[0] : undefined;
  const fallbackRef = closedRef ?? manualRefBelow ?? outdatedAuto;
  const note = fallbackRef
    ? `${fallbackRef[1]}: ${formatNum(fallbackRef[0])} · abaixo do progresso registrado`
    : null;

  const effectiveTotal = complete
    ? selected?.[0] ?? (read !== null && read > 0 ? read : known[0]?.[0] ?? null)
    : selected?.[0] ?? null;

  const base = computeProgress(entry.progress, effectiveTotal, complete);
  const staleReference = isStaleChapterReference(source, effectivePubStatus, nowMs);

  const pendingOriginal =
    original !== null && read !== null ? Math.max(0, original - read) : null;
  const pendingTranslated =
    translated !== null && read !== null ? Math.max(0, translated - read) : null;

  let health: TrackingHealth = 'unconfirmed';
  if (complete) {
    health = 'completed';
  } else if (closedRef || manualRefBelow || (base.total !== null && read !== null && read > base.total)) {
    health = 'inconsistent';
  } else if (effectivePubStatus === 'HIATUS') {
    health = 'hiatus';
  } else if (base.total === null) {
    health = 'unconfirmed';
  } else if (staleReference && base.caughtUp) {
    health = 'stale';
  } else if (base.caughtUp) {
    health = 'caught_up';
  } else {
    health = 'pending';
  }

  return {
    ...base,
    reference: selected?.[1] ?? null,
    note,
    originalChapters: original ?? finishedChapters,
    translatedChapters: translated,
    pendingOriginal,
    pendingTranslated,
    staleReference,
    health,
  };
}

const GENERIC_EPISODE_TITLE_RE =
  /^(?:(?:epis[oó]dio|episode|ep|cap|cap[ií]tulo|parte|part)\s*\d+(?:\s*[-:]\s*\d+)?|s\d+\s*e\d+|\d+|sem\s+(?:t[ií]tulo|metadados))$/i;

const EXPLICIT_OVA_RECAP_MOVIE_RE =
  /\b(?:ova|oad|oav|recap|resumo|compilation|theatrical)\b|\bthe\s+movie\b|\bmovie\s*[:\-–—#]?\s*\d+\b|^\s*movie\s*[:\-–—]|\bfilme\s*(?:\d+|[:\-–—]|$)/i;

const EXPLICIT_STANDALONE_SPECIAL_RE =
  /^\s*(?:special|especial)\s*(?:\d+|[:\-–—].*)?$|\b(?:tv|ova|web)\s+special\b/i;

function normalizeTitleForComparison(raw?: string | null): string {
  return String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeCanonicalEpisodeTitle(raw?: string | null): string | null {
  const norm = normalizeTitleForComparison(raw);
  if (!norm || norm.length < 5) return null;
  if (GENERIC_EPISODE_TITLE_RE.test(norm)) return null;
  return norm;
}

export function isStrongMovieOrSpecialWatchRow(
  row: WatchEvent,
  context?: {
    groupTitle?: string | null;
    seasonUniqueEpisodes?: Map<number, number>;
  },
): boolean {
  if (!row) return false;
  if (row.media_kind === 'movie') return true;
  const season = toFiniteNumber(row.season);
  if (season !== null && season === 0) return true;

  const rawTitle = String(row.title ?? '').trim();
  const normTitle = normalizeTitleForComparison(rawTitle);
  const isGenericEpTitle = !normTitle || GENERIC_EPISODE_TITLE_RE.test(normTitle);

  if (!isGenericEpTitle && rawTitle) {
    if (EXPLICIT_OVA_RECAP_MOVIE_RE.test(rawTitle)) return true;
    if (EXPLICIT_STANDALONE_SPECIAL_RE.test(rawTitle)) return true;
  }

  // Feature-length playback (>= 55 min) without a generic episode label indicates a movie/special,
  // EXCEPT for structured series/miniseries episodes (e.g. Chernobyl 58–72 min) with season > 0 and episode > 0.
  const episodeNum = toFiniteNumber(row.episode);
  const isStructuredSeriesEpisode =
    season !== null &&
    season > 0 &&
    episodeNum !== null &&
    episodeNum > 0;
  const durationMs = toFiniteNumber(row.duration_ms);
  if (
    !isStructuredSeriesEpisode &&
    durationMs !== null &&
    durationMs >= 55 * 60 * 1000 &&
    !isGenericEpTitle
  ) {
    return true;
  }

  // Standalone single-episode high season (e.g., Crunchyroll mapping a movie to S7 E1)
  // whose title starts with the series base title and carries a feature subtitle.
  if (
    season !== null &&
    season > 1 &&
    !isGenericEpTitle &&
    context?.seasonUniqueEpisodes &&
    (context.seasonUniqueEpisodes.get(season) ?? 0) === 1
  ) {
    const baseCandidates = [context.groupTitle, row.series]
      .map((s) => normalizeTitleForComparison(s))
      .filter((s) => s.length >= 3);
    for (const base of baseCandidates) {
      if (normTitle.startsWith(`${base} `) && normTitle.length > base.length + 3) {
        const suffix = normTitle.slice(base.length + 1).trim();
        if (!/^(?:season|temporada|part|parte|cour|s\d+|ep\s*\d+|episodio\s*\d+)/i.test(suffix)) {
          return true;
        }
      }
    }
  }

  return false;
}

export function buildSeasonUniqueEpisodeCounts(rows: WatchEvent[]): Map<number, number> {
  const bySeason = new Map<number, Set<string>>();
  for (const row of rows) {
    const season = toFiniteNumber(row.season);
    if (season === null || season < 0) continue;
    const ep = toFiniteNumber(row.episode);
    const key = ep !== null && ep >= 0 ? `ep:${ep}` : `id:${String(row.episode_id ?? row.id ?? '')}`;
    const set = bySeason.get(season) ?? new Set<string>();
    set.add(key);
    bySeason.set(season, set);
  }
  const counts = new Map<number, number>();
  for (const [season, set] of bySeason.entries()) {
    counts.set(season, set.size);
  }
  return counts;
}

export function normalizeProviderKey(provider?: string | null): string {
  const p = String(provider ?? '').trim().toLowerCase();
  return p || 'crunchyroll';
}

export function countUniqueCompletedEpisodes(
  rows: WatchEvent[],
  options?: { excludeMoviesAndSpecials?: boolean; groupTitle?: string | null },
): {
  count: number;
  unidentified: boolean;
} {
  const seasonUniqueEpisodes = buildSeasonUniqueEpisodeCounts(rows);
  const ctx = { groupTitle: options?.groupTitle, seasonUniqueEpisodes };
  const candidateRows = options?.excludeMoviesAndSpecials
    ? rows.filter((r) => !isStrongMovieOrSpecialWatchRow(r, ctx))
    : rows;
  // If every single row in a group is classified as movie/special (e.g., an OVA-only group),
  // fall back to counting all completed rows so progress does not drop to zero.
  const effectiveRows = candidateRows.length > 0 ? candidateRows : rows;

  const completedRows = effectiveRows.filter((r) => r.completed === true);
  if (completedRows.length === 0) {
    return { count: 0, unidentified: false };
  }

  // Union-find / cluster slots for canonical cross-provider deduplication:
  // - Same (season, episode) across any rows => same canonical episode.
  // - Same non-generic normalized episode title across DIFFERENT providers => same canonical episode.
  const slots: Array<{
    providers: Set<string>;
    seasonEpKeys: Set<string>;
    titles: Set<string>;
    ids: Set<string>;
  }> = [];
  let unidentified = false;

  for (const row of completedRows) {
    const provider = normalizeProviderKey(row.provider);
    const season = toFiniteNumber(row.season);
    const episode = toFiniteNumber(row.episode);
    const seasonEpKey =
      season !== null && season >= 0 && episode !== null && episode >= 0
        ? `number:${season}:${episode}`
        : null;
    const normTitle = normalizeCanonicalEpisodeTitle(row.title);
    const rawId = row.episode_id ?? row.id;
    const idKey = rawId !== null && rawId !== undefined && rawId !== '' ? `id:${String(rawId)}` : null;

    if (!seasonEpKey && !idKey) {
      unidentified = true;
      continue;
    }

    let matchedSlot =
      (seasonEpKey ? slots.find((s) => s.seasonEpKeys.has(seasonEpKey)) : undefined) ||
      (normTitle
        ? slots.find((s) => s.titles.has(normTitle) && !s.providers.has(provider))
        : undefined) ||
      (!seasonEpKey && idKey ? slots.find((s) => s.ids.has(idKey)) : undefined);

    if (!matchedSlot) {
      matchedSlot = {
        providers: new Set<string>(),
        seasonEpKeys: new Set<string>(),
        titles: new Set<string>(),
        ids: new Set<string>(),
      };
      slots.push(matchedSlot);
    }

    matchedSlot.providers.add(provider);
    if (seasonEpKey) matchedSlot.seasonEpKeys.add(seasonEpKey);
    if (normTitle) matchedSlot.titles.add(normTitle);
    if (idKey) matchedSlot.ids.add(idKey);
  }

  return { count: slots.length, unidentified };
}

export function computeManualWatchProgress(
  entry?: Partial<ManualWatchEntry> | null,
  fallbackTotalEpisodes?: number | null,
): ProgressModel | null {
  if (!entry) return null;
  const watched = toFiniteNumber(entry.episodesWatched);
  const manualTotal = toPositiveNumber(entry.totalEpisodes);
  const effectiveTotal = manualTotal ?? toPositiveNumber(fallbackTotalEpisodes);
  const isCompleted =
    entry.status === 'COMPLETED' ||
    (entry.status !== 'CURRENT' &&
      (watched === null ||
        (effectiveTotal !== null && watched >= effectiveTotal)));

  if (entry.mediaType === 'movie') {
    return computeProgress(1, 1, isCompleted);
  }

  const effectiveAmount =
    watched !== null ? Math.max(0, watched) : isCompleted && effectiveTotal !== null ? effectiveTotal : null;
  const base = computeProgress(effectiveAmount, effectiveTotal, isCompleted);
  let health: TrackingHealth = 'unconfirmed';
  if (isCompleted) health = 'completed';
  else if (base.total === null) health = 'unconfirmed';
  else if (base.caughtUp) health = 'caught_up';
  else health = 'pending';

  const seasonLabel =
    entry.season != null && Number.isFinite(Number(entry.season)) && Number(entry.season) >= 0
      ? `Temporada ${Math.trunc(Number(entry.season))}`
      : 'Série completa';

  return {
    ...base,
    health,
    reference: `Registro manual · ${seasonLabel}`,
  };
}

export function computeAnimeWatchProgress(
  rows: WatchEvent[],
  metadata?: AnimeSeriesMetadata | null,
  options?: { groupTitle?: string | null; manualEntry?: Partial<ManualWatchEntry> | null },
): ProgressModel {
  const seasonUniqueEpisodes = buildSeasonUniqueEpisodeCounts(rows);
  const ctx = { groupTitle: options?.groupTitle, seasonUniqueEpisodes };
  const tvRows = rows.filter((row) => !isStrongMovieOrSpecialWatchRow(row, ctx));
  const hasTvRows = tvRows.length > 0;
  const scopedRows = hasTvRows ? tvRows : rows;

  const { count, unidentified } = countUniqueCompletedEpisodes(rows, {
    excludeMoviesAndSpecials: hasTvRows,
    groupTitle: options?.groupTitle,
  });
  const seasons = new Set(
    scopedRows
      .map((row) => toFiniteNumber(row.season))
      .filter((s): s is number => s !== null && s >= 0),
  );

  const reported = [
    ...new Set(
      scopedRows
        .map((row) => toPositiveNumber(row.series_total_episodes))
        .filter((value): value is number => value !== null),
    ),
  ];

  const hasScope =
    metadata?.confirmed === true &&
    seasons.size === 1 &&
    metadata.season !== undefined &&
    seasons.has(metadata.season);

  const wholeSeriesConfirmedTotal =
    metadata?.confirmed === true && metadata.season === undefined
      ? toPositiveNumber(metadata.episodes)
      : null;
  const seriesWideEpisodes = toPositiveNumber(metadata?.seriesEpisodes);

  const confirmedMetadataTotal = hasScope
    ? toPositiveNumber(metadata?.episodes)
    : seasons.size > 1 && seriesWideEpisodes !== null
      ? seriesWideEpisodes
      : wholeSeriesConfirmedTotal ?? seriesWideEpisodes;
  const singleReported = reported.length === 1 ? reported[0] : null;
  const manualEntry = options?.manualEntry;
  const manualWatched = toFiniteNumber(manualEntry?.episodesWatched);
  const manualTotal = toPositiveNumber(manualEntry?.totalEpisodes);
  const total = confirmedMetadataTotal ?? singleReported ?? manualTotal;

  const effectiveCount =
    manualWatched !== null ? Math.max(count, Math.max(0, manualWatched)) : count;
  const effectiveUnidentified = unidentified && manualWatched === null;

  const complete =
    metadata?.userStatus === 'COMPLETED' || manualEntry?.status === 'COMPLETED';
  const base = computeProgress(effectiveCount, effectiveUnidentified ? null : total, complete);

  let health: TrackingHealth = 'unconfirmed';
  if (complete) health = 'completed';
  else if (base.total === null) health = 'unconfirmed';
  else if (base.caughtUp) health = 'caught_up';
  else health = 'pending';

  const sourceName = metadata?.sourceLabel?.trim() || 'AniList';
  const usedManualOverride = manualWatched !== null && manualWatched > count;

  return {
    ...base,
    unidentified: effectiveUnidentified,
    health,
    reference: usedManualOverride
      ? `Registro manual · ${sourceName}`
      : hasScope
        ? `Temporada ${metadata?.season} · ${sourceName}`
        : wholeSeriesConfirmedTotal || seriesWideEpisodes
          ? `Série completa · ${sourceName}`
          : total
            ? 'Episódios exibidos na série'
            : null,
  };
}
