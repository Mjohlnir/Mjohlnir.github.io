import { invokeAtlasSyncEdge } from '@/src/lib/cloud';
import {
  extractLooseEpisodeDashCandidates,
  inferGroupSingleSeason,
  isNonWorkNoiseTitle,
  parseStagedMediaTitle,
  resolveMediaTitle,
  stripMovieEditionNoise,
  translateGenre,
} from '@/src/lib/mediaHelpers';
import { countUniqueCompletedEpisodes, normalizeSearchText } from '@/src/lib/progress';
import type { TmdbDiagnosticDetail, TmdbReviewStatus } from '@/src/lib/tmdbLog';
import type {
  AnimeSeriesGroup,
  AnimeSeriesMetadata,
  ComicEntry,
  LibraryEntry,
  TmdbCoverCacheItem,
  TmdbCoverSeasonSummary,
  TmdbDossier,
  TmdbMediaType,
  TmdbPersonDossier,
  TmdbSummaryItem,
  WatchEvent,
} from '@/src/types/atlas';

export const TMDB_COVER_CACHE_KEY = 'atlas-tmdb-covers-v1';
export const TMDB_DOSSIER_CACHE_KEY = 'atlas-tmdb-dossiers-v6';
export const TMDB_PERSON_CACHE_KEY = 'atlas-tmdb-persons-v1';
export const TMDB_MATCHER_VERSION = 10;
const TMDB_DOSSIER_TTL_MS = 24 * 60 * 60 * 1000;
const TMDB_PERSON_TTL_MS = 24 * 60 * 60 * 1000;

const LATIN_TITLE_RE = /^[\x20-\x7E\u00C0-\u024F\u2010-\u2027]+$/;

export function isBrazilianOrJapaneseOrigin(info?: {
  originalLanguage?: string | null;
  originCountries?: string[];
} | null): boolean {
  if (!info) return false;
  const lang = String(info.originalLanguage || '').trim().toLowerCase();
  if (lang === 'pt' || lang === 'ja') return true;
  const countries = Array.isArray(info.originCountries) ? info.originCountries : [];
  return countries.some((c) => {
    const up = String(c || '').trim().toUpperCase();
    return up === 'BR' || up === 'JP';
  });
}

export function resolvePreferredTmdbTitle(info?: {
  title?: string | null;
  ptTitle?: string | null;
  originalTitle?: string | null;
  englishTitle?: string | null;
  originalLanguage?: string | null;
  originCountries?: string[];
} | null): string {
  if (!info) return '';
  const lang = String(info.originalLanguage || '').trim().toLowerCase();
  const countries = Array.isArray(info.originCountries)
    ? info.originCountries.map((c) => String(c || '').trim().toUpperCase())
    : [];
  const isBrazilian = lang === 'pt' || countries.includes('BR');
  const title = String(info.title || '').trim();
  const ptTitle = String(info.ptTitle || '').trim();
  const original = String(info.originalTitle || '').trim();
  const english = String(info.englishTitle || '').trim();

  // Obras brasileiras permanecem sempre em português
  if (isBrazilian) {
    return ptTitle || original || title || english;
  }

  // Demais obras permanecem padronizadas em inglês (sinopses em português)
  if (english) {
    return english;
  }
  if (original && (lang === 'en' || LATIN_TITLE_RE.test(original))) {
    return original;
  }
  return title || ptTitle || original;
}

function stripTitleNoise(raw: string): { clean: string; year: number | null } {
  const staged = parseStagedMediaTitle(raw);
  const clean = staged.seriesTitle || stripMovieEditionNoise(String(raw || ''));
  return { clean: clean || String(raw || '').trim(), year: staged.year };
}

function normalizeTmdbComparisonText(raw: string): string {
  return normalizeSearchText(stripTitleNoise(raw).clean.replace(/['’‘`]/g, ''))
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripLeadingTitleArticle(norm: string): string {
  return norm.replace(/^(?:the|a|an|o|os|as)\s+/i, '').trim();
}

function findTopLevelColonIndex(text: string): number {
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '(') depth++;
    else if (ch === ')' && depth > 0) depth--;
    else if (ch === ':' && depth === 0) return i;
  }
  return -1;
}

function splitTopLevelColons(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '(') depth++;
    else if (ch === ')' && depth > 0) depth--;
    else if (ch === ':' && depth === 0) {
      const piece = text.slice(start, i).trim();
      if (piece) parts.push(piece);
      start = i + 1;
    }
  }
  const tail = text.slice(start).trim();
  if (tail) parts.push(tail);
  return parts;
}

const REVIEW_RELEVANCE_STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'into', 'over',
  'los', 'las', 'del', 'con', 'por', 'para', 'una', 'uno', 'que',
  'dos', 'das', 'uma', 'com', 'sem', 'sob', 'aos', 'nas', 'nos',
]);

function filterRelevantReviewCandidates(
  candidates: TmdbSummaryItem[],
  targetTitles: string[],
  options: {
    expectedYear?: number | null;
    expectedType?: TmdbMediaType | null;
    allowExactYearTypeSignal?: boolean;
  } = {},
): TmdbSummaryItem[] {
  if (!candidates.length) return [];
  const normalizedTargets = targetTitles
    .map((raw) => String(raw || '').replace(/\([^()]*:[^()]*\)/g, ' ').trim())
    .map((cleaned) => stripLeadingTitleArticle(normalizeTmdbComparisonText(cleaned)))
    .filter((norm, idx, arr) => norm.length >= 2 && arr.indexOf(norm) === idx);
  if (!normalizedTargets.length) return [];

  return candidates.filter((cand) => {
    // Allow localized cross-language candidates (e.g. PT query returning EN title) when
    // exact release year, mediaType, and poster all match and we are not filtering a loose-episode suffix.
    if (
      options.allowExactYearTypeSignal &&
      options.expectedYear &&
      cand.year === options.expectedYear &&
      options.expectedType &&
      cand.mediaType === options.expectedType &&
      Boolean(cand.posterUrl)
    ) {
      return true;
    }
    const names = [cand.title, cand.ptTitle, cand.originalTitle, cand.englishTitle].filter(
      (n): n is string => Boolean(n && n.trim()),
    );
    if (!names.length) return false;
    for (const target of normalizedTargets) {
      const targetTokens = target
        .split(/\s+/)
        .filter((t) => t.length >= 2 && !REVIEW_RELEVANCE_STOPWORDS.has(t));
      for (const name of names) {
        const candNorm = stripLeadingTitleArticle(normalizeTmdbComparisonText(name));
        if (!candNorm) continue;
        if (candNorm === target) return true;
        if (target.length >= 5 && candNorm.startsWith(`${target} `)) return true;
        if (candNorm.length >= 5 && target.startsWith(`${candNorm} `)) return true;
        if (scoreTitlePairSimilarity(target, name) >= 62) return true;

        const candTokens = candNorm
          .split(/\s+/)
          .filter((t) => t.length >= 2 && !REVIEW_RELEVANCE_STOPWORDS.has(t));
        if (!targetTokens.length || !candTokens.length) continue;
        if (targetTokens.length === 1 && targetTokens[0].length >= 4) {
          if (candTokens.includes(targetTokens[0])) return true;
        } else {
          const candSet = new Set(candTokens);
          const shared = targetTokens.filter((t) => t.length >= 3 && candSet.has(t)).length;
          const minLen = Math.min(targetTokens.length, candTokens.length);
          if (shared >= 2 && minLen > 0 && shared / minLen >= 0.5) return true;
        }
      }
    }
    return false;
  });
}

export function extractTmdbSearchQueries(
  rawTitle: string,
  explicitYear?: number | null,
  originalTitle?: string | null,
): Array<{ query: string; year: number | null }> {
  const staged = parseStagedMediaTitle(rawTitle);
  const { clean, year: parsedYear } = stripTitleNoise(rawTitle);
  const year = explicitYear ?? parsedYear ?? null;
  const out: Array<{ query: string; year: number | null }> = [];
  const push = (q: string, y: number | null) => {
    const trimmed = q.trim();
    if (trimmed.length < 1 || (trimmed.length < 2 && y === null)) return;
    if (!out.some((x) => x.query.toLowerCase() === trimmed.toLowerCase() && x.year === y)) {
      out.push({ query: trimmed, year: y });
    }
  };

  if (staged.hasStrongLooseEpisodeSignal && staged.looseEpisodeShowTitle) {
    push(staged.looseEpisodeShowTitle, year);
  }
  push(clean, year);
  if (originalTitle && originalTitle.trim()) {
    const cleanOrig = stripTitleNoise(originalTitle).clean;
    if (cleanOrig && cleanOrig.toLowerCase() !== clean.toLowerCase()) {
      push(cleanOrig, year);
    }
  }
  // Normalize Unicode dashes ("Operação Sombra – Jack Ryan" -> "Operação Sombra: Jack Ryan" / "Operação Sombra - Jack Ryan")
  if (/\s+[–—]\s+/.test(clean)) {
    const colonDash = clean.replace(/\s+[–—]\s+/g, ': ').replace(/\s+/g, ' ').trim();
    if (colonDash && colonDash !== clean) push(colonDash, year);
    const spaceDash = clean.replace(/\s+[–—]\s+/g, ' ').replace(/\s+/g, ' ').trim();
    if (spaceDash && spaceDash !== clean) push(spaceDash, year);
  }
  // Normalize ASCII hyphen separator ("Missão Impossível - Nação Secreta" -> "Missão Impossível: Nação Secreta")
  if (/\s+-\s+/.test(clean)) {
    const colonHyphen = clean.replace(/\s+-\s+/g, ': ').replace(/\s+/g, ' ').trim();
    if (colonHyphen && colonHyphen !== clean) push(colonHyphen, year);
  }
  // Normalize underscores in stylized titles (e.g. "JUNG_E" -> "JUNG E")
  if (clean.includes('_')) {
    const unUnderscored = clean.replace(/_+/g, ' ').replace(/\s+/g, ' ').trim();
    if (unUnderscored && unUnderscored !== clean) push(unUnderscored, year);
  }
  // Secondary fallback for numbered franchise entries like "Lord of the Rings 2: The Two Towers" -> "Lord of the Rings: The Two Towers"
  const unnumberedColon = clean.replace(/^(.{4,}?)\s+[1-9]\s*:\s+([a-z\p{L}].{3,})$/iu, '$1: $2').trim();
  if (unnumberedColon && unnumberedColon !== clean) {
    push(unnumberedColon, year);
  }
  // Fallback removing trailing "– Parte 1" / "- Part 2" / "– Part I"
  const withoutPart = clean.replace(/\s*[–—:-]\s*(?:parte|part|pt\.?)\s*(?:\d{1,2}|i{1,3}|iv)\s*$/iu, '').trim();
  if (withoutPart && withoutPart !== clean && withoutPart.length >= 3) {
    push(withoutPart, year);
  }
  const splitParts = clean.split(/\s+[–—-]\s+/).map((p) => p.trim()).filter((p) => p.length >= 3);
  if (splitParts.length >= 2) {
    push(splitParts[0], year);
    push(splitParts[1], year);
  }
  // Use top-level colon only so parenthetical citations like "(Ruth 1:16)-Hunters" are never split mid-citation
  const colonIdx = findTopLevelColonIndex(clean);
  if (colonIdx >= 4) {
    const beforeColon = clean.slice(0, colonIdx).trim();
    const afterColon = clean.slice(colonIdx + 1).replace(/\s*[–—:-]\s*(?:parte|part|pt\.?)\s*(?:\d{1,2}|i{1,3}|iv)\s*$/iu, '').trim();
    if (!staged.hasStrongLooseEpisodeSignal) {
      push(beforeColon, year);
    }
    if (afterColon.length >= 4 && !/^\d{1,3}\s*[ªº°]\s*/i.test(afterColon)) {
      push(afterColon, year);
    }
  }
  // Fallback removing trailing sequel number ("Quando a Morte Sussurra 2" -> "Quando a Morte Sussurra")
  const withoutSequelNum = clean.replace(/\s+(?:[2-9]|ii|iii|iv)\s*$/i, '').trim();
  if (withoutSequelNum && withoutSequelNum !== clean && withoutSequelNum.length >= 4 && year !== null) {
    push(withoutSequelNum, year);
  }
  if (year !== null) {
    if (staged.hasStrongLooseEpisodeSignal && staged.looseEpisodeShowTitle) {
      push(staged.looseEpisodeShowTitle, null);
    }
    push(clean, null);
    if (unnumberedColon && unnumberedColon !== clean) {
      push(unnumberedColon, null);
    }
    if (withoutPart && withoutPart !== clean && withoutPart.length >= 3) {
      push(withoutPart, null);
    }
  }
  return out;
}

const COMPOUND_EPISODE_TITLE_HINT_RE =
  /:\s*(?:\d{1,3}\s*[ªº°]\s*(?:noite|dia|parte|cap[ií]tulo|ato|ep\.?|epis[oó]dio|li[cç][aã]o|hist[oó]ria|vol\.?)|ep(?:isode|is[oó]dio|\.)?\s*\d+|temporada\s*\d+|season\s*\d+)|[–—-]\s*(?:parte|part|pt\.?)\s*(?:1|i)\b/iu;

const SEGMENT_EPISODE_OR_SEASON_MARKER_RE =
  /^(?:\d{1,3}\s*[ªº°]\s*(?:noite|dia|parte|cap[ií]tulo|ato|ep\.?|epis[oó]dio|li[cç][aã]o|hist[oó]ria|vol\.?|round|fase|miss[aã]o|caso|turno|night|day|act|chapter|episode|part)|(?:season|temporada|temp\.?|episode|epis[oó]dio|ep\.?|vol\.?|volume|part|parte|book|livro|chapter|cap[ií]tulo|s)\s*\d*)$/i;

export function extractSplitSeriesPrefixes(rawTitle: string): string[] {
  const { clean } = stripTitleNoise(rawTitle);
  const out: string[] = [];
  const push = (val: string) => {
    const trimmed = val.replace(/[:\-–—\s]+$/, '').trim();
    if (trimmed.length < 3) return;
    if (!out.some((x) => x.toLowerCase() === trimmed.toLowerCase())) {
      out.push(trimmed);
    }
  };

  // Multi-colon titles (e.g. "Junji Ito: Histórias Macabras do Japão: Os estranhos irmãos Hikizuri"):
  // try MOST specific real prefix first ("Junji Ito: Histórias Macabras do Japão"), skipping
  // episode/season marker segments like "1ª noite" or "Temporada 1".
  const colonParts = clean.split(/:\s*/).map((p) => p.trim()).filter(Boolean);
  if (colonParts.length >= 2) {
    for (let len = colonParts.length - 1; len >= 1; len--) {
      if (SEGMENT_EPISODE_OR_SEASON_MARKER_RE.test(colonParts[len - 1])) continue;
      const joined = colonParts.slice(0, len).join(': ').trim();
      if (joined.length >= 3) push(joined);
    }
    if (!out.length && colonParts[0].length >= 3) {
      push(colonParts[0]);
    }
  }

  const dashMatch = clean.match(/^(.{4,}?)\s+[–—]\s+(.+)$/);
  if (dashMatch) {
    push(dashMatch[1]);
  }
  return out;
}

export function extractSplitSeriesPrefix(rawTitle: string): string | null {
  return extractSplitSeriesPrefixes(rawTitle)[0] ?? null;
}

export function looksLikeCompoundEpisodeTitle(rawTitle: string): boolean {
  const { clean } = stripTitleNoise(rawTitle);
  if (COMPOUND_EPISODE_TITLE_HINT_RE.test(clean)) return true;
  const colonParts = clean.split(/:\s*/).map((p) => p.trim()).filter(Boolean);
  if (colonParts.length >= 3 && colonParts[0].length >= 3 && colonParts[colonParts.length - 1].length >= 3) {
    return true;
  }
  return false;
}

function scoreTitlePairSimilarity(queryTitle: string, candidateTitle: string): number {
  const qNorm = stripLeadingTitleArticle(normalizeTmdbComparisonText(queryTitle));
  const cNorm = stripLeadingTitleArticle(normalizeTmdbComparisonText(candidateTitle));
  if (!qNorm || !cNorm) return 0;
  if (qNorm === cNorm) return 100;
  if (qNorm.length >= 5 && cNorm.startsWith(`${qNorm} `)) return 88;
  if (cNorm.length >= 5 && qNorm.startsWith(`${cNorm} `)) return 84;
  const qTokens = qNorm.split(/\s+/).filter((t) => t.length >= 2);
  const cTokens = cNorm.split(/\s+/).filter((t) => t.length >= 2);
  if (!qTokens.length || !cTokens.length) return 0;
  const cSet = new Set(cTokens);
  const qSet = new Set(qTokens);
  const shared = qTokens.filter((t) => cSet.has(t)).length;
  const denom = Math.max(qSet.size, cSet.size);
  const maxRatio = shared / denom;
  const queryCoverage = shared / qSet.size;
  if (qSet.size >= 3 && queryCoverage >= 0.8 && maxRatio >= 0.65) {
    return Math.round(70 + maxRatio * 24);
  }
  if (qSet.size >= 2 && maxRatio >= 0.68) {
    return Math.round(64 + maxRatio * 26);
  }
  return 0;
}

export function findBestTmdbCandidate(
  title: string,
  expectedYear: number | null | undefined,
  expectedType: TmdbMediaType | null,
  candidates: TmdbSummaryItem[],
  options: { originalTitle?: string | null; hasEpisodeSignal?: boolean } = {},
): TmdbSummaryItem | null {
  if (!candidates.length) return null;
  const staged = parseStagedMediaTitle(title);
  const effectiveType: TmdbMediaType | null =
    options.hasEpisodeSignal || staged.isEpisodeLike ? 'tv' : expectedType;
  const searchTitle = staged.seriesTitle || title;
  const queries = extractTmdbSearchQueries(searchTitle, expectedYear ?? staged.year);
  const baseQuery = queries[0]?.query || searchTitle;
  const baseNorm = normalizeTmdbComparisonText(baseQuery);
  const baseNoArticle = stripLeadingTitleArticle(baseNorm);
  const baseVariants = [baseNorm, baseNoArticle].filter((v, idx, arr) => v && arr.indexOf(v) === idx);
  if (options.originalTitle && options.originalTitle.trim()) {
    const origNorm = normalizeTmdbComparisonText(options.originalTitle);
    const origNoArt = stripLeadingTitleArticle(origNorm);
    if (origNorm && !baseVariants.includes(origNorm)) baseVariants.push(origNorm);
    if (origNoArt && !baseVariants.includes(origNoArt)) baseVariants.push(origNoArt);
  }
  const targetYear = expectedYear ?? queries[0]?.year ?? null;
  const baseTokens = (baseNoArticle || baseNorm).split(/\s+/).filter((t) => t.length >= 2);

  let best: TmdbSummaryItem | null = null;
  let bestScore = 0;

  for (const cand of candidates) {
    const rawTitles = [cand.title, cand.ptTitle, cand.originalTitle, cand.englishTitle].filter(
      (t): t is string => Boolean(t),
    );
    const candVariants: string[] = [];
    for (const rt of rawTitles) {
      const n = normalizeTmdbComparisonText(rt);
      if (n && !candVariants.includes(n)) candVariants.push(n);
      const na = stripLeadingTitleArticle(n);
      if (na && !candVariants.includes(na)) candVariants.push(na);
    }
    if (!candVariants.length) continue;

    let score = 0;
    const exactYearMatch = Boolean(targetYear && cand.year && targetYear === cand.year);
    for (const bv of baseVariants) {
      const bvToks = bv.split(/\s+/).filter((t) => t.length >= 2);
      for (const ct of candVariants) {
        const ctToks = ct.split(/\s+/).filter((t) => t.length >= 2);
        if (ct === bv) {
          score = Math.max(score, 100);
        } else if (bv.length >= 5 && ct.startsWith(`${bv} `)) {
          // Candidate has a subtitle after the exact query (e.g. "Matrix" vs "Matrix Reloaded"):
          // only boost strongly when query has >= 2 words or year matches, so exact matches always win.
          if (bvToks.length >= 2 || exactYearMatch) {
            score = Math.max(score, 80);
          } else {
            score = Math.max(score, 62);
          }
        } else if (ct.length >= 5 && bv.startsWith(`${ct} `)) {
          // Query has a subtitle that candidate lacks (e.g. "Resident Evil – Condenação" vs "Resident Evil" 2026):
          // NEVER let a short 1-2 word franchise name swallow a subtitled movie unless the year matches!
          const coverage = bvToks.length > 0 ? ctToks.length / bvToks.length : 0;
          if (exactYearMatch || (ctToks.length >= 4 && coverage >= 0.55) || coverage >= 0.8) {
            score = Math.max(score, 82);
          }
        } else if (baseTokens.length >= 2) {
          const candTokens = new Set(ctToks);
          const shared = baseTokens.filter((t) => candTokens.has(t)).length;
          const ratio = shared / Math.max(baseTokens.length, candTokens.size);
          if (ratio >= 0.72) {
            score = Math.max(score, Math.round(64 + ratio * 25));
          }
        }
      }
    }

    if (score <= 0) continue;

    if (effectiveType && cand.mediaType === effectiveType) {
      score += 10;
    } else if (effectiveType && cand.mediaType !== effectiveType) {
      score -= 18;
    }

    if (targetYear && cand.year) {
      const diff = Math.abs(targetYear - cand.year);
      if (diff === 0) score += 18;
      else if (diff === 1) score += 8;
      else if (diff >= 3) score -= 18;
    }

    if (cand.posterUrl) score += 6;
    // Scale vote bonus logarithmically so famous homonyms (e.g. "Arrival" 2016 / "Shooter" 2007)
    // always beat obscure documentaries or low-vote releases with the exact same title.
    const vc = cand.voteCount ?? 0;
    if (vc > 0) {
      score += Math.min(22, Math.round(Math.log10(vc + 1) * 5));
    }
    if (!cand.posterUrl && vc < 5) {
      // Strongly penalize unreleased/stub placeholder entries without poster or votes (e.g. planned live-action Naruto #1210043)
      // so an exact-title + matching-type stub (100+10-40=70) falls below the 75 threshold, while exact-year matches (+18) still pass.
      score -= 40;
    }
    if ((cand.popularity ?? 0) >= 15) score += 3;

    if (score > bestScore) {
      bestScore = score;
      best = cand;
    }
  }

  return bestScore >= 75 ? best : null;
}

const TMDB_STATUS_LABELS: Record<string, string> = {
  Released: 'Lançado',
  'Returning Series': 'Em exibição / Renovada',
  Ended: 'Finalizada',
  Canceled: 'Cancelada',
  'In Production': 'Em produção',
  'Post Production': 'Pós-produção',
  Planned: 'Planejado',
  Pilot: 'Piloto',
};

export function translateTmdbStatus(status?: string | null): string {
  if (!status) return 'Não informado';
  return TMDB_STATUS_LABELS[status] || status;
}

const TMDB_JOB_LABELS: Record<string, string> = {
  Director: 'Direção',
  Creator: 'Criação',
  Showrunner: 'Showrunner',
  'Series Director': 'Direção da série',
  Screenplay: 'Roteiro',
  Writer: 'Roteiro',
  Story: 'História',
  Novel: 'Obra original',
  Characters: 'Criação de personagens',
  'Executive Producer': 'Produção executiva',
  Producer: 'Produção',
  'Director of Photography': 'Direção de fotografia',
  Cinematography: 'Fotografia',
  'Original Music Composer': 'Trilha sonora original',
  Music: 'Música',
  Editor: 'Montagem / Edição',
  'Production Design': 'Direção de arte',
  'Art Direction': 'Direção de arte',
  'Costume Design': 'Figurino',
  Casting: 'Elenco',
};

export function translateTmdbJob(job?: string | null): string {
  const raw = String(job || '').trim();
  if (!raw) return 'Equipe técnica';
  return raw
    .split(/\s*·\s*/)
    .map((part) => TMDB_JOB_LABELS[part.trim()] || part.trim())
    .join(' · ');
}

const TMDB_TO_ANILIST_GENRES: Array<[RegExp, string[]]> = [
  [/a[cç][aã]o|action/i, ['Action']],
  [/aventura|adventure/i, ['Adventure']],
  [/fantasia|fantasy/i, ['Fantasy']],
  [/fic[cç][aã]o\s+cient[ií]fica|sci-fi|science\s+fiction/i, ['Sci-Fi']],
  [/drama/i, ['Drama']],
  [/mist[eé]rio|mystery/i, ['Mystery']],
  [/terror|horror/i, ['Horror']],
  [/com[eé]dia|comedy/i, ['Comedy']],
  [/romance/i, ['Romance']],
  [/suspense|thriller|crime/i, ['Thriller', 'Psychological', 'Mystery']],
  [/anima[cç][aã]o|animation/i, ['Fantasy', 'Adventure']],
  [/guerra|war/i, ['Action', 'Drama']],
  [/hist[oó]ri/i, ['Drama']],
  [/fam[ií]lia|family/i, ['Comedy', 'Slice of Life']],
  [/m[uú]sic/i, ['Music']],
];

function mapTmdbGenresToAniList(tmdbGenres: string[]): string[] {
  const set = new Set<string>();
  for (const g of tmdbGenres) {
    for (const [re, mapped] of TMDB_TO_ANILIST_GENRES) {
      if (re.test(g)) {
        for (const m of mapped) set.add(m);
      }
    }
  }
  return [...set];
}

export interface CrossMediaLibraryMatch {
  entry?: LibraryEntry;
  comic?: ComicEntry;
  tmdbGroup?: AnimeSeriesGroup;
  tmdbCache?: TmdbCoverCacheItem;
  mediaType: 'ANIME' | 'MANGA' | 'COMIC' | 'SERIES' | 'MOVIE';
  title: string;
  matchedGenres: string[];
  reason: string;
  score: number;
}

const THEMATIC_KEYWORD_RULES: Array<{ label: string; re: RegExp }> = [
  { label: 'Culinária', re: /\b(?:culin[aá]ri|gastron|cooking|chef|kitchen|cozinha|restaurante|restaurant|food|comida|ramen|bakery|padaria)\b/i },
  { label: 'Medicina', re: /\b(?:medic|cirurg|surgery|surgeon|hospital|doctor|m[eé]dic|clinic|paciente|patient|enferm|nurse)\b/i },
  { label: 'Música', re: /\b(?:m[uú]sic|music|banda|band|orchestra|orquestra|jazz|rock|idol|piano|guitar|cantor|singer)\b/i },
  { label: 'Esportes', re: /\b(?:esport|sport|futebol|soccer|football|basket|basquet|baseball|beisebol|boxe|boxing|tennis|t[eê]nis|volleyball|v[oô]lei|racing|corrida|atlet)\b/i },
  { label: 'Espionagem', re: /\b(?:espion|spy|spies|secret agent|agente secreto|espi[aã]o?|miss[aã]o secreta|cold war|guerra fria|intelligence agency|cia|mi6|kgb|mossad)\b/i },
  { label: 'Máfia / Crime organizado', re: /\b(?:m[aá]fia|mafia|yakuza|cartel|mobster|gangster|sindicate|sindicato do crime|fam[ií]lia criminosa|organized crime|crime organizado|tr[ií]ade|triad)\b/i },
  { label: 'Cyberpunk', re: /\b(?:cyberpunk|cyber\s*punk|megacorpora|netrunner|implante cibern|neon dystop|high tech low life|transhuman|androide?|android|replicante?|replicant)\b/i },
  { label: 'Investigação criminal', re: /\b(?:detetives?|detectives?|investig[a-zçãõ]*|forenses?|pol[ií]cia[a-z]*|serial killer|homic[ií]dios?|assassinatos?|murders?|per[ií]cia|cold case)\b/i },
  { label: 'Política', re: /\b(?:pol[ií]tic|politic|empire|imp[eé]rio|throne|trono|governo|government|conspira[cç]|senado|senate|diplom|golpe de estado|coup|monarqu|reino|kingdom)\b/i },
  { label: 'Espaço', re: /\b(?:espa[cç]o|space|astronaut|galaxy|gal[aá]xia|alien|planet|planeta|starship|nave espacial|orbital|col[oô]nia espacial)\b/i },
  { label: 'Tecnologia / IA', re: /\b(?:hacker|intelig[eê]ncia artificial|artificial intelligence|robot|rob[oô]|virtual reality|realidade virtual|simulac|singularity|algoritm)\b/i },
  { label: 'Viagem no tempo', re: /\b(?:time travel|viagem no tempo|time loop|loop temporal|timeloop|linha temporal|timeline|paradoxo temporal)\b/i },
  { label: 'Distopia', re: /\b(?:distop|dystop|totalit[aá]ri|vigil[aâ]ncia em massa|surveillance|authoritarian|regime opress|censura|big brother)\b/i },
  { label: 'Pós-apocalipse', re: /\b(?:p[oó]s-?apocal|post-?apocal|wasteland|apocalipse|apocalypse|fim do mundo|end of the world|extin[cç][aã]o|pandemic|pandemia)\b/i },
  { label: 'Sobrevivência', re: /\b(?:sobreviv[eê]ncia|survival|battle royale|death game|jogo mortal|ilha deserta|stranded)\b/i },
  { label: 'Roubo / Heist', re: /\b(?:heist|assalto|roubo|golpista|con artist|vigari[cs]t|ladra[oõ]|thief|burglar|cofre|vault)\b/i },
  { label: 'Assassinos', re: /\b(?:hitman|assassino de aluguel|contract killer|bounty hunter|ca[cç]ador de recompensa|mercen[aá]ri|mercenary)\b/i },
  { label: 'Samurai / Feudal', re: /\b(?:samurai|ronin|shogun|katana|ninja|shinobi|feudal|edo period|per[ií]odo edo)\b/i },
  { label: 'Mecha', re: /\b(?:mecha|rob[oô] gigante|giant robot|piloto de rob|mobile suit|gundam|evangelion)\b/i },
  { label: 'Artes marciais', re: /\b(?:artes marciais|martial arts|kung fu|karate|dojo|torneio de luta|fighter|lutador)\b/i },
  { label: 'Militar / Guerra', re: /\b(?:militar|military|soldado|soldier|trincheira|trench|batalh|battlefield|ex[eé]rcito|army|guerra mundial|world war|sniper)\b/i },
  { label: 'Jornalismo', re: /\b(?:jornal|journalis|reporter|rep[oó]rter|newsroom|imprensa|press)\b/i },
  { label: 'Direito', re: /\b(?:advogad|lawyer|attorney|courtroom|tribunal|legal drama|promotor|prosecutor|julgamento)\b/i },
  { label: 'Economia / Finanças', re: /\b(?:finan[cç]|finance|wall street|stock market|bolsa de valores|broker|crise econ|bankrupt|banco central|apostas|gambling)\b/i },
  { label: 'Vampiros', re: /\b(?:vampir|dracula|sangue imortal|immortal blood)\b/i },
  { label: 'Zumbis', re: /\b(?:zombie|zumbi|mortos-vivos|undead|infectad[oa]s?)\b/i },
];

export function extractThematicKeywords(parts: Array<string | null | undefined>): string[] {
  const haystack = parts.filter(Boolean).join(' ');
  if (!haystack) return [];
  const found: string[] = [];
  for (const rule of THEMATIC_KEYWORD_RULES) {
    if (rule.re.test(haystack)) found.push(rule.label);
  }
  return found;
}

export function formatTmdbSeasonTitle(season: {
  seasonNumber: number;
  name?: string | null;
}): string {
  const num = Number(season.seasonNumber);
  const raw = String(season.name || '').trim();
  if (!Number.isFinite(num) || num <= 0) {
    if (!raw || /^(?:specials?|especiais?)$/i.test(raw)) return 'Especiais';
    if (/^(?:specials?|especiais?)\b/i.test(raw)) return raw;
    return `Especiais · ${raw}`;
  }
  if (!raw || /^(?:temporada|season)\s*\d+$/i.test(raw)) {
    return `Temporada ${num}`;
  }
  if (new RegExp(`^temporada\\s*0*${num}\\b`, 'i').test(raw)) {
    return raw;
  }
  const enMatch = raw.match(new RegExp(`^season\\s*0*${num}\\b(.*)$`, 'i'));
  if (enMatch) {
    return `Temporada ${num}${enMatch[1] || ''}`;
  }
  return `Temporada ${num} · ${raw}`;
}

export function resolveTmdbSeasonOverview(
  season: {
    seasonNumber: number;
    overview?: string | null;
    overviewEn?: string | null;
    englishOverview?: string | null;
  },
  dossier?: {
    overview?: string | null;
    seasons?: Array<{ seasonNumber: number }>;
  } | null,
): { text: string; isEnglishFallback: boolean; isSeriesFallback: boolean } {
  const ptOrPrimary = String(season.overview || '').trim();
  if (ptOrPrimary) {
    return { text: ptOrPrimary, isEnglishFallback: false, isSeriesFallback: false };
  }
  const enFallback = String(season.overviewEn || season.englishOverview || '').trim();
  if (enFallback) {
    return { text: enFallback, isEnglishFallback: true, isSeriesFallback: false };
  }
  const regularSeasons = (dossier?.seasons || []).filter((s) => Number(s.seasonNumber) > 0);
  const totalSeasons = (dossier?.seasons || []).length;
  const seriesOverview = String(dossier?.overview || '').trim();
  if (seriesOverview && (totalSeasons === 1 || (regularSeasons.length === 1 && season.seasonNumber > 0))) {
    return { text: seriesOverview, isEnglishFallback: false, isSeriesFallback: true };
  }
  return { text: '', isEnglishFallback: false, isSeriesFallback: false };
}

const GENERIC_THEMATIC_GENRES = new Set([
  'Drama',
  'Comedy',
  'Action',
  'Adventure',
  'Slice of Life',
]);

// Broad cross-media genres (Drama/Fantasy/Sci-Fi etc.) generate heavy noise when matched alone
// without specific sub-genres or thematic tags/keywords.
export const BROAD_CROSS_MEDIA_GENRES = new Set([
  'Drama',
  'Comedy',
  'Action',
  'Adventure',
  'Slice of Life',
  'Fantasy',
  'Sci-Fi',
  'Science Fiction',
  'Fantasia',
  'Ficção científica',
]);

export function isRichThematicMatch(
  matchedGenres: string[],
  targetGenres: string[],
  titleAffinity = 0,
): boolean {
  if (titleAffinity > 0) return true;
  if (matchedGenres.length === 0) return false;
  const specificMatches = matchedGenres.filter((g) => !GENERIC_THEMATIC_GENRES.has(g));
  if (matchedGenres.length >= 2) {
    // Reject pairs composed purely of generic Comedy+Drama when the target has richer themes
    const targetHasSpecific = targetGenres.some((g) => !GENERIC_THEMATIC_GENRES.has(g));
    if (targetHasSpecific && specificMatches.length === 0 && matchedGenres.length <= 2) {
      return false;
    }
    return true;
  }
  return specificMatches.length > 0;
}

export function findCrossMediaAnimeMangaMatches({
  genres,
  title,
  overview,
  keywords,
  animeEntries,
  mangaEntries,
  comicsEntries = [],
  aliases = {},
  limit = 12,
}: {
  genres: string[];
  title?: string;
  overview?: string | null;
  keywords?: string[];
  animeEntries: LibraryEntry[];
  mangaEntries: LibraryEntry[];
  comicsEntries?: ComicEntry[];
  aliases?: Record<string, string>;
  limit?: number;
}): CrossMediaLibraryMatch[] {
  const targetGenres = mapTmdbGenresToAniList(genres);
  const rawGenreTerms = genres.map((g) => normalizeSearchText(g)).filter(Boolean);
  const targetKeywords = extractThematicKeywords([
    title,
    overview,
    ...(keywords || []),
  ]);
  if (!targetGenres.length && !rawGenreTerms.length && !targetKeywords.length) return [];

  const titleNorm = normalizeSearchText(stripTitleNoise(title || '').clean);
  const combined: LibraryEntry[] = [...animeEntries, ...mangaEntries];
  const results: CrossMediaLibraryMatch[] = [];
  const seenIds = new Set<string>();

  for (const entry of combined) {
    if (!entry?.media?.id) continue;
    const key = `${entry.media_type}:${entry.media.id}`;
    if (seenIds.has(key)) continue;
    seenIds.add(key);

    const entryGenres = entry.media.genres || [];
    const entryTags = (entry.media.tags || [])
      .filter((t) => (t.rank ?? 60) >= 45)
      .map((t) => t.name);
    const matchedGenres = targetGenres.filter((g) => entryGenres.includes(g));
    const entryKeywords = extractThematicKeywords([
      entry.media.title?.english,
      entry.media.title?.romaji,
      entry.media.description,
      ...entryTags,
    ]);
    const matchedKeywords = targetKeywords.filter((k) => entryKeywords.includes(k));
    const entryTitle = resolveMediaTitle(entry.media, aliases);
    const entryNorm = normalizeSearchText(entryTitle);
    const titleAffinity =
      titleNorm.length >= 5 && (entryNorm.includes(titleNorm) || titleNorm.includes(entryNorm))
        ? 40
        : 0;
    if (
      matchedKeywords.length === 0 &&
      !isRichThematicMatch(matchedGenres, targetGenres, titleAffinity)
    ) {
      continue;
    }

    const specificCount = matchedGenres.filter((g) => !BROAD_CROSS_MEDIA_GENRES.has(g)).length;
    if (
      matchedKeywords.length === 0 &&
      titleAffinity === 0 &&
      (specificCount === 0 || matchedGenres.length < 2)
    ) {
      continue;
    }
    if (
      targetKeywords.length > 0 &&
      matchedKeywords.length === 0 &&
      titleAffinity === 0 &&
      specificCount < 2
    ) {
      continue;
    }
    const userScore = entry.score > 0 ? entry.score : 0;
    const commScore = (entry.media.averageScore || 0) / 10;
    const rank =
      matchedKeywords.length * 140 +
      specificCount * 24 +
      (matchedGenres.length - specificCount) * 4 +
      titleAffinity +
      userScore * 1.5 +
      commScore * 0.8 +
      (entry.status === 'COMPLETED' ? 3 : 0) -
      (targetKeywords.length > 0 && matchedKeywords.length === 0 && titleAffinity === 0 ? 40 : 0);

    const orderedMatched = [...matchedGenres].sort(
      (a, b) =>
        Number(!BROAD_CROSS_MEDIA_GENRES.has(b)) - Number(!BROAD_CROSS_MEDIA_GENRES.has(a)),
    );
    const translated = [
      ...matchedKeywords,
      ...orderedMatched.map(translateGenre).filter((g) => !matchedKeywords.includes(g)),
    ].slice(0, 3);
    results.push({
      entry,
      mediaType: entry.media_type === 'ANIME' ? 'ANIME' : 'MANGA',
      title: entryTitle,
      matchedGenres: orderedMatched,
      reason:
        matchedKeywords.length > 0
          ? `Tema específico: ${translated.join(', ')}`
          : titleAffinity > 0 && matchedGenres.length === 0
            ? 'Título / franquia semelhante'
            : orderedMatched.length === 1
              ? `Tema semelhante: ${translated[0]}`
              : `${orderedMatched.length} temas em comum: ${translated.join(', ')}`,
      score: rank,
    });
  }

  for (const comic of comicsEntries) {
    if (!comic?.id || !comic.title) continue;
    const key = `COMIC:${comic.id}`;
    if (seenIds.has(key)) continue;
    seenIds.add(key);

    const comicGenresRaw = Array.isArray(comic.genres) ? comic.genres : [];
    const comicConcepts = Array.isArray(comic.concepts) ? comic.concepts : [];
    const allComicTerms = [...comicGenresRaw, ...comicConcepts];
    const mappedComicGenres = mapTmdbGenresToAniList(allComicTerms);
    const matchedGenres = targetGenres.filter((g) => mappedComicGenres.includes(g));
    const comicKeywords = extractThematicKeywords([
      comic.title,
      comic.description,
      comic.deck,
      ...comicConcepts,
    ]);
    const matchedKeywords = targetKeywords.filter((k) => comicKeywords.includes(k));
    const comicNorm = normalizeSearchText(comic.title);
    const titleAffinity =
      titleNorm.length >= 5 && (comicNorm.includes(titleNorm) || titleNorm.includes(comicNorm))
        ? 40
        : 0;
    if (
      matchedKeywords.length === 0 &&
      !isRichThematicMatch(matchedGenres, targetGenres, titleAffinity)
    ) {
      continue;
    }

    const specificCount = matchedGenres.filter((g) => !BROAD_CROSS_MEDIA_GENRES.has(g)).length;
    const targetHasSpecificOrKw =
      targetKeywords.length > 0 ||
      targetGenres.some((g) => !BROAD_CROSS_MEDIA_GENRES.has(g));
    if (
      matchedKeywords.length === 0 &&
      titleAffinity === 0 &&
      specificCount === 0 &&
      targetHasSpecificOrKw
    ) {
      continue;
    }
    if (
      targetKeywords.length > 0 &&
      matchedKeywords.length === 0 &&
      titleAffinity === 0 &&
      specificCount < 2
    ) {
      continue;
    }
    const userScore = comic.rating && comic.rating > 0 ? comic.rating : 0;
    const rank =
      matchedKeywords.length * 140 +
      specificCount * 24 +
      (matchedGenres.length - specificCount) * 4 +
      titleAffinity +
      userScore * 1.4 +
      (comic.status === 'COMPLETED' ? 3 : 0) -
      (targetKeywords.length > 0 && matchedKeywords.length === 0 && titleAffinity === 0 ? 40 : 0);
    const orderedMatched = [...matchedGenres].sort(
      (a, b) =>
        Number(!BROAD_CROSS_MEDIA_GENRES.has(b)) - Number(!BROAD_CROSS_MEDIA_GENRES.has(a)),
    );
    const translated = [
      ...matchedKeywords,
      ...orderedMatched.map(translateGenre).filter((g) => !matchedKeywords.includes(g)),
    ].slice(0, 3);
    results.push({
      comic,
      mediaType: 'COMIC',
      title: comic.title,
      matchedGenres: orderedMatched,
      reason:
        matchedKeywords.length > 0
          ? `Quadrinho · Tema: ${translated.join(', ')}`
          : titleAffinity > 0 && matchedGenres.length === 0
            ? 'Título / franquia semelhante'
            : orderedMatched.length === 1
              ? `Quadrinho · Tema semelhante: ${translated[0]}`
              : `Quadrinho · ${orderedMatched.length} temas em comum: ${translated.join(', ')}`,
      score: rank,
    });
  }

  const effectiveLimit = Number.isFinite(limit) && limit > 0 ? Math.trunc(limit) : 12;
  const keywordBacked = results.filter(
    (r) =>
      r.reason.includes('Tema específico:') ||
      r.reason.includes('Tema:') ||
      r.reason.includes('Título / franquia'),
  );
  const pool = keywordBacked.length >= Math.min(3, effectiveLimit) ? keywordBacked : results;
  return pool.sort((a, b) => b.score - a.score).slice(0, effectiveLimit);
}

export function findCrossMediaTmdbMatches({
  genres,
  title,
  overview,
  keywords,
  seriesGroups = [],
  movieGroups = [],
  tmdbCoverCache = {},
  excludeGroupId,
  limit = 12,
}: {
  genres: string[];
  title?: string;
  overview?: string | null;
  keywords?: string[];
  seriesGroups?: AnimeSeriesGroup[];
  movieGroups?: AnimeSeriesGroup[];
  tmdbCoverCache?: Record<string, TmdbCoverCacheItem>;
  excludeGroupId?: string | null;
  limit?: number;
}): CrossMediaLibraryMatch[] {
  const targetGenres = mapTmdbGenresToAniList(genres);
  const targetKeywords = extractThematicKeywords([
    title,
    overview,
    ...(keywords || []),
  ]);
  if (!targetGenres.length && !targetKeywords.length) return [];

  const titleNorm = normalizeSearchText(stripTitleNoise(title || '').clean);
  const candidates: Array<{ group: AnimeSeriesGroup; mediaType: 'SERIES' | 'MOVIE' }> = [
    ...seriesGroups.map((g) => ({ group: g, mediaType: 'SERIES' as const })),
    ...movieGroups.map((g) => ({ group: g, mediaType: 'MOVIE' as const })),
  ];
  const results: CrossMediaLibraryMatch[] = [];
  const seen = new Set<string>();

  for (const { group, mediaType } of candidates) {
    if (!group?.id || group.id === excludeGroupId) continue;
    const cached = tmdbCoverCache[group.id];
    if (!cached || cached.unmatched) continue;
    const dedupKey = `${cached.mediaType || mediaType}:${cached.id || group.id}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    const candidateGenres = mapTmdbGenresToAniList(cached.genres || []);
    const matchedGenres = targetGenres.filter((g) => candidateGenres.includes(g));
    const candidateKeywords = extractThematicKeywords([
      cached.title,
      cached.ptTitle,
      cached.originalTitle,
      cached.englishTitle,
      cached.collectionName,
      cached.overview,
    ]);
    const matchedKeywords = targetKeywords.filter((k) => candidateKeywords.includes(k));
    const displayTitle = resolvePreferredTmdbTitle(cached) || group.title;
    const candNorm = normalizeSearchText(displayTitle);
    const titleAffinity =
      titleNorm.length >= 5 && (candNorm.includes(titleNorm) || titleNorm.includes(candNorm))
        ? 40
        : 0;
    if (
      matchedKeywords.length === 0 &&
      !isRichThematicMatch(matchedGenres, targetGenres, titleAffinity)
    ) {
      continue;
    }

    const specificCount = matchedGenres.filter((g) => !BROAD_CROSS_MEDIA_GENRES.has(g)).length;
    if (
      matchedKeywords.length === 0 &&
      titleAffinity === 0 &&
      (specificCount === 0 || matchedGenres.length < 2)
    ) {
      continue;
    }
    if (
      targetKeywords.length > 0 &&
      matchedKeywords.length === 0 &&
      titleAffinity === 0 &&
      specificCount < 2
    ) {
      continue;
    }
    const rank =
      matchedKeywords.length * 140 +
      specificCount * 24 +
      (matchedGenres.length - specificCount) * 4 +
      titleAffinity +
      (cached.voteAverage || 0) * 1.1 -
      (targetKeywords.length > 0 && matchedKeywords.length === 0 && titleAffinity === 0 ? 40 : 0);

    const orderedMatched = [...matchedGenres].sort(
      (a, b) =>
        Number(!BROAD_CROSS_MEDIA_GENRES.has(b)) - Number(!BROAD_CROSS_MEDIA_GENRES.has(a)),
    );
    const kindLabel = mediaType === 'MOVIE' ? 'Filme' : 'Série';
    const translated = [
      ...matchedKeywords,
      ...orderedMatched.map(translateGenre).filter((g) => !matchedKeywords.includes(g)),
    ].slice(0, 3);
    results.push({
      tmdbGroup: group,
      tmdbCache: cached,
      mediaType,
      title: displayTitle,
      matchedGenres: orderedMatched,
      reason:
        matchedKeywords.length > 0
          ? `${kindLabel} · Tema: ${translated.join(', ')}`
          : titleAffinity > 0 && matchedGenres.length === 0
            ? `${kindLabel} · Título / franquia semelhante`
            : `${kindLabel} · ${translated.join(', ')}`,
      score: rank,
    });
  }

  const effectiveLimit = Number.isFinite(limit) && limit > 0 ? Math.trunc(limit) : 12;
  const keywordBacked = results.filter(
    (r) => r.reason.includes('Tema:') || r.reason.includes('Tema específico:') || r.reason.includes('Título / franquia'),
  );
  const pool = keywordBacked.length >= Math.min(3, effectiveLimit) ? keywordBacked : results;
  return pool.sort((a, b) => b.score - a.score).slice(0, effectiveLimit);
}

export function readTmdbCoverCache(): Record<string, TmdbCoverCacheItem> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = JSON.parse(localStorage.getItem(TMDB_COVER_CACHE_KEY) || '{}');
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const out: Record<string, TmdbCoverCacheItem> = {};
    for (const [k, v] of Object.entries(raw as Record<string, TmdbCoverCacheItem>)) {
      if (!v || typeof v !== 'object') continue;
      if (v.unmatched && (v.matcherVersion ?? 1) < TMDB_MATCHER_VERSION) continue;
      out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

export function compactTmdbCoverCacheItem(
  item: TmdbCoverCacheItem,
  options: { maxOverviewLen?: number; dropOverview?: boolean; dropBackdrop?: boolean } = {},
): TmdbCoverCacheItem {
  const { maxOverviewLen = 220, dropOverview = false, dropBackdrop = false } = options;
  const overview =
    !dropOverview && typeof item.overview === 'string' && item.overview.trim()
      ? item.overview.trim().slice(0, maxOverviewLen)
      : undefined;
  const out: TmdbCoverCacheItem = {
    ...(item.id !== undefined ? { id: item.id } : {}),
    ...(item.mediaType ? { mediaType: item.mediaType } : {}),
    url: item.url ?? null,
    ...(!dropBackdrop && item.backdropUrl ? { backdropUrl: item.backdropUrl } : {}),
    ...(item.title ? { title: item.title } : {}),
    ...(item.ptTitle ? { ptTitle: item.ptTitle } : {}),
    ...(item.originalTitle ? { originalTitle: item.originalTitle } : {}),
    ...(item.englishTitle ? { englishTitle: item.englishTitle } : {}),
    ...(item.originalLanguage ? { originalLanguage: item.originalLanguage } : {}),
    ...(Array.isArray(item.originCountries) && item.originCountries.length > 0
      ? { originCountries: item.originCountries }
      : {}),
    ...(overview ? { overview } : {}),
    ...(Array.isArray(item.genres) && item.genres.length > 0 ? { genres: item.genres } : {}),
    ...(Array.isArray(item.genreIds) && item.genreIds.length > 0
      ? { genreIds: item.genreIds.filter((n) => typeof n === 'number' && Number.isFinite(n) && n > 0) }
      : {}),
    ...(Array.isArray(item.networks) && item.networks.length > 0
      ? {
          networks: [...new Set(item.networks.map((n) => String(n || '').trim()).filter(Boolean))].slice(0, 6),
        }
      : {}),
    ...(Array.isArray(item.studios) && item.studios.length > 0
      ? {
          studios: [...new Set(item.studios.map((s) => String(s || '').trim()).filter(Boolean))].slice(0, 6),
        }
      : {}),
    ...(typeof item.voteAverage === 'number' ? { voteAverage: item.voteAverage } : {}),
    ...(typeof item.voteCount === 'number' && Number.isFinite(item.voteCount) && item.voteCount >= 0
      ? { voteCount: Math.trunc(item.voteCount) }
      : {}),
    ...(typeof item.year === 'number' ? { year: item.year } : {}),
    ...(item.imdbId ? { imdbId: item.imdbId } : {}),
    ...(item.status ? { status: item.status } : {}),
    ...(item.lastAirDate ? { lastAirDate: item.lastAirDate } : {}),
    ...(typeof item.numberOfSeasons === 'number' ? { numberOfSeasons: item.numberOfSeasons } : {}),
    ...(typeof item.numberOfEpisodes === 'number' ? { numberOfEpisodes: item.numberOfEpisodes } : {}),
    ...(item.mediaType === 'tv' && Array.isArray(item.seasons) && item.seasons.length > 0
      ? { seasons: item.seasons }
      : {}),
    ...(typeof item.lastAiredSeason === 'number' ? { lastAiredSeason: item.lastAiredSeason } : {}),
    ...(typeof item.lastAiredEpisode === 'number' ? { lastAiredEpisode: item.lastAiredEpisode } : {}),
    ...(typeof item.nextAiredSeason === 'number' ? { nextAiredSeason: item.nextAiredSeason } : {}),
    ...(typeof item.nextAiredEpisode === 'number' ? { nextAiredEpisode: item.nextAiredEpisode } : {}),
    ...(item.unmatched ? { unmatched: true } : {}),
    ...(item.reviewStatus ? { reviewStatus: item.reviewStatus } : {}),
    ...(typeof item.candidatesCount === 'number' ? { candidatesCount: item.candidatesCount } : {}),
    ...(item.candidateSummary ? { candidateSummary: item.candidateSummary.slice(0, 140) } : {}),
    ...(item.lastQueryRaw ? { lastQueryRaw: item.lastQueryRaw.slice(0, 120) } : {}),
    ...(item.lastQueryCleaned ? { lastQueryCleaned: item.lastQueryCleaned.slice(0, 120) } : {}),
    ...(Array.isArray(item.endpointsTried) && item.endpointsTried.length > 0
      ? { endpointsTried: item.endpointsTried.slice(0, 12) }
      : {}),
    ...(item.lastError !== undefined ? { lastError: item.lastError ? String(item.lastError).slice(0, 160) : null } : {}),
    ...(typeof item.collectionName === 'string' && item.collectionName.trim()
      ? { collectionName: item.collectionName.trim().slice(0, 120) }
      : {}),
    ...(typeof item.matcherVersion === 'number' ? { matcherVersion: item.matcherVersion } : {}),
  };
  return out;
}

export function writeTmdbCoverCache(cache: Record<string, TmdbCoverCacheItem>): void {
  if (typeof window === 'undefined') return;
  const entries = Object.entries(cache || {});
  try {
    const compact: Record<string, TmdbCoverCacheItem> = {};
    for (const [k, v] of entries) {
      if (!v || typeof v !== 'object') continue;
      compact[k] = compactTmdbCoverCacheItem(v, { maxOverviewLen: 220 });
    }
    localStorage.setItem(TMDB_COVER_CACHE_KEY, JSON.stringify(compact));
  } catch {
    // Quota fallback: keep ALL matched entries without heavy text/backdrop so covers are never dropped
    try {
      const lean: Record<string, TmdbCoverCacheItem> = {};
      for (const [k, v] of entries) {
        if (!v || typeof v !== 'object' || v.unmatched) continue;
        if (!v.id && !v.url) continue;
        const leanItem = compactTmdbCoverCacheItem(v, { dropOverview: true, dropBackdrop: true });
        delete leanItem.endpointsTried;
        delete leanItem.lastQueryRaw;
        delete leanItem.lastQueryCleaned;
        delete leanItem.candidateSummary;
        delete leanItem.lastError;
        lean[k] = leanItem;
      }
      localStorage.setItem(TMDB_COVER_CACHE_KEY, JSON.stringify(lean));
    } catch {
      // ignore storage quota errors
    }
  }
}

export function buildTmdbCoverCacheItem(dossier: TmdbDossier): TmdbCoverCacheItem {
  const seasons: TmdbCoverSeasonSummary[] | undefined =
    dossier.mediaType === 'tv' && Array.isArray(dossier.seasons) && dossier.seasons.length > 0
      ? dossier.seasons.map((s) => ({
          seasonNumber: s.seasonNumber,
          episodeCount: s.episodeCount,
          airDate: s.airDate ?? null,
          name: s.name,
        }))
      : undefined;

  const networks = Array.isArray(dossier.networks)
    ? [...new Set(dossier.networks.map((n) => String(n || '').trim()).filter(Boolean))].slice(0, 6)
    : [];
  const studios = Array.isArray(dossier.studios)
    ? [...new Set(dossier.studios.map((s) => String(s || '').trim()).filter(Boolean))].slice(0, 6)
    : [];

  return {
    id: dossier.id,
    mediaType: dossier.mediaType,
    url: dossier.posterUrl || null,
    backdropUrl: dossier.backdropUrl || null,
    title: resolvePreferredTmdbTitle(dossier) || dossier.title,
    ptTitle: dossier.ptTitle ?? null,
    originalTitle: dossier.originalTitle ?? null,
    englishTitle: dossier.englishTitle ?? null,
    originalLanguage: dossier.originalLanguage ?? null,
    originCountries: dossier.originCountries ?? [],
    overview: dossier.overview ? dossier.overview.trim().slice(0, 240) : null,
    genres: dossier.genres,
    ...(networks.length > 0 ? { networks } : {}),
    ...(studios.length > 0 ? { studios } : {}),
    voteAverage: dossier.voteAverage ?? null,
    voteCount: dossier.voteCount ?? null,
    year: dossier.year ?? null,
    imdbId: dossier.imdbId ?? null,
    status: dossier.status ?? null,
    lastAirDate: dossier.lastAirDate ?? null,
    numberOfSeasons: dossier.numberOfSeasons ?? null,
    numberOfEpisodes: dossier.numberOfEpisodes ?? null,
    ...(seasons ? { seasons } : {}),
    lastAiredSeason: dossier.lastAiredSeason ?? null,
    lastAiredEpisode: dossier.lastAiredEpisode ?? null,
    nextAiredSeason: dossier.nextAiredSeason ?? null,
    nextAiredEpisode: dossier.nextAiredEpisode ?? null,
    ...(dossier.collection?.name ? { collectionName: dossier.collection.name.trim().slice(0, 120) } : {}),
    matcherVersion: TMDB_MATCHER_VERSION,
  };
}

export function hasTmdbSeriesEpisodeMeta(item?: TmdbCoverCacheItem | null): boolean {
  if (!item || item.unmatched) return false;
  if (item.mediaType === 'movie') return true;
  if (Array.isArray(item.seasons) && item.seasons.length > 0) return true;
  if (typeof item.numberOfEpisodes === 'number' && item.numberOfEpisodes > 0 && item.numberOfSeasons === 1) {
    return true;
  }
  return false;
}

function parseIsoDateMs(dateStr?: string | null): number | null {
  if (!dateStr || typeof dateStr !== 'string') return null;
  const ts = Date.parse(dateStr.includes('T') ? dateStr : `${dateStr}T00:00:00Z`);
  return Number.isFinite(ts) ? ts : null;
}

export function resolveEffectiveSeriesMetadata(
  rows: WatchEvent[],
  savedMeta?: AnimeSeriesMetadata | null,
  tmdbDossier?: TmdbDossier | null,
  tmdbCached?: TmdbCoverCacheItem | null,
  nowMs = Date.now(),
): AnimeSeriesMetadata | undefined {
  if (savedMeta?.confirmed && savedMeta.episodes && savedMeta.episodes > 0) {
    return savedMeta;
  }

  const hasDossier = Boolean(tmdbDossier && tmdbDossier.mediaType === 'tv');
  const hasCached = Boolean(tmdbCached && !tmdbCached.unmatched && tmdbCached.mediaType !== 'movie');
  if (!hasDossier && !hasCached) {
    return savedMeta ?? undefined;
  }

  const tmdbId = hasDossier ? tmdbDossier!.id : tmdbCached?.id ?? savedMeta?.tmdbId;
  const status = (hasDossier ? tmdbDossier!.status : tmdbCached?.status) ?? null;
  const numberOfSeasons =
    (hasDossier ? tmdbDossier!.numberOfSeasons : tmdbCached?.numberOfSeasons) ?? null;
  const numberOfEpisodes =
    (hasDossier ? tmdbDossier!.numberOfEpisodes : tmdbCached?.numberOfEpisodes) ?? null;
  const seasons: TmdbCoverSeasonSummary[] =
    hasDossier && Array.isArray(tmdbDossier!.seasons) && tmdbDossier!.seasons.length > 0
      ? tmdbDossier!.seasons
      : Array.isArray(tmdbCached?.seasons)
        ? tmdbCached!.seasons
        : [];
  const nextAiredSeason =
    (hasDossier ? tmdbDossier!.nextAiredSeason : tmdbCached?.nextAiredSeason) ?? null;
  const nextAiredEpisode =
    (hasDossier ? tmdbDossier!.nextAiredEpisode : tmdbCached?.nextAiredEpisode) ?? null;
  const lastAiredSeason =
    (hasDossier ? tmdbDossier!.lastAiredSeason : tmdbCached?.lastAiredSeason) ?? null;
  const lastAiredEpisode =
    (hasDossier ? tmdbDossier!.lastAiredEpisode : tmdbCached?.lastAiredEpisode) ?? null;
  const lastAirDate = (hasDossier ? tmdbDossier!.lastAirDate : tmdbCached?.lastAirDate) ?? null;

  const watchedCount = countUniqueCompletedEpisodes(rows, {
    excludeMoviesAndSpecials: true,
    groupTitle: tmdbDossier?.title || tmdbCached?.title || savedMeta?.customTitle || rows[0]?.series || null,
  }).count;
  const singleSeason = inferGroupSingleSeason(rows);

  if (singleSeason !== null) {
    const matchedSeason = seasons.find(
      (s) => s.seasonNumber === singleSeason && Number(s.episodeCount) > 0,
    );

    if (
      nextAiredSeason === singleSeason &&
      typeof nextAiredEpisode === 'number' &&
      nextAiredEpisode > 1
    ) {
      const airedSoFar = nextAiredEpisode - 1;
      if (airedSoFar >= watchedCount || status === 'Ended' || status === 'Canceled') {
        return {
          userStatus: savedMeta?.userStatus ?? null,
          confirmed: true,
          season: singleSeason,
          episodes: airedSoFar,
          tmdbId,
          tmdbMediaType: 'tv',
          customTitle: savedMeta?.customTitle ?? null,
          sourceLabel: 'exibidos · TMDB',
        };
      }
    }

    if (matchedSeason && matchedSeason.episodeCount > 0) {
      const airMs = parseIsoDateMs(matchedSeason.airDate);
      const isFutureUnreleased = airMs !== null && airMs > nowMs + 86400000;
      const isConfirmedEnded =
        status === 'Ended' ||
        status === 'Canceled' ||
        (lastAiredSeason !== null && lastAiredSeason > singleSeason) ||
        (lastAiredSeason === singleSeason &&
          lastAiredEpisode !== null &&
          lastAiredEpisode >= matchedSeason.episodeCount);
      if (
        (!isFutureUnreleased || watchedCount > 0) &&
        (matchedSeason.episodeCount >= watchedCount || isConfirmedEnded)
      ) {
        return {
          userStatus: savedMeta?.userStatus ?? null,
          confirmed: true,
          season: singleSeason,
          episodes: matchedSeason.episodeCount,
          seriesEpisodes:
            typeof numberOfEpisodes === 'number' && numberOfEpisodes > 0
              ? numberOfEpisodes
              : undefined,
          tmdbId,
          tmdbMediaType: 'tv',
          customTitle: savedMeta?.customTitle ?? null,
          sourceLabel: 'TMDB',
        };
      }
    }

    // Fallback when TMDB has only 1 season (seasons array missing from older cache)
    if (
      singleSeason === 1 &&
      numberOfSeasons === 1 &&
      typeof numberOfEpisodes === 'number' &&
      numberOfEpisodes > 0 &&
      numberOfEpisodes >= watchedCount
    ) {
      return {
        userStatus: savedMeta?.userStatus ?? null,
        confirmed: true,
        season: 1,
        episodes: numberOfEpisodes,
        seriesEpisodes: numberOfEpisodes,
        tmdbId,
        tmdbMediaType: 'tv',
        customTitle: savedMeta?.customTitle ?? null,
        sourceLabel: 'TMDB',
      };
    }

    return savedMeta ?? undefined;
  }

  // Multi-season or mixed rows: resolve total aired episodes across regular seasons
  const watchedSeasons = new Set<number>(
    rows
      .map((r) => (r.season != null && Number.isFinite(Number(r.season)) ? Number(r.season) : null))
      .filter((s): s is number => s !== null && s >= 0),
  );
  const includesSpecials = watchedSeasons.has(0);

  const regularSeasons = seasons.filter((s) => s.seasonNumber > 0 && s.episodeCount > 0);
  let airedTotal: number | null = null;
  let hasActiveAiring = false;

  if (regularSeasons.length > 0) {
    let sum = 0;
    for (const s of regularSeasons) {
      const airMs = parseIsoDateMs(s.airDate);
      if (nextAiredSeason !== null && nextAiredEpisode !== null && nextAiredEpisode > 1) {
        if (s.seasonNumber < nextAiredSeason) {
          sum += s.episodeCount;
        } else if (s.seasonNumber === nextAiredSeason) {
          sum += nextAiredEpisode - 1;
          hasActiveAiring = true;
        }
      } else if (airMs === null || airMs <= nowMs + 86400000) {
        sum += s.episodeCount;
      }
    }
    if (sum > 0) {
      airedTotal = sum;
    }
    if (includesSpecials && airedTotal !== null && airedTotal < watchedCount) {
      const specials = seasons.find((s) => s.seasonNumber === 0 && s.episodeCount > 0);
      if (specials) airedTotal += specials.episodeCount;
    }
  }

  const lastAirMs = parseIsoDateMs(lastAirDate);
  const fallbackSeriesTotal =
    typeof numberOfEpisodes === 'number' &&
    numberOfEpisodes > 0 &&
    (status === 'Ended' || status === 'Canceled' || (lastAirMs !== null && lastAirMs <= nowMs + 86400000))
      ? numberOfEpisodes
      : null;

  const resolvedTotal =
    airedTotal !== null && airedTotal >= watchedCount
      ? airedTotal
      : fallbackSeriesTotal !== null && fallbackSeriesTotal >= watchedCount
        ? fallbackSeriesTotal
        : null;

  if (resolvedTotal !== null && resolvedTotal > 0) {
    return {
      userStatus: savedMeta?.userStatus ?? null,
      confirmed: true,
      episodes: resolvedTotal,
      seriesEpisodes: resolvedTotal,
      tmdbId,
      tmdbMediaType: 'tv',
      customTitle: savedMeta?.customTitle ?? null,
      sourceLabel: hasActiveAiring ? 'exibidos · TMDB' : 'TMDB',
    };
  }

  return savedMeta ?? undefined;
}

export function mergeTmdbCoverCaches(
  local: Record<string, TmdbCoverCacheItem>,
  remote: Record<string, TmdbCoverCacheItem>,
  options: { preferPatch?: boolean } = {},
): Record<string, TmdbCoverCacheItem> {
  const merged: Record<string, TmdbCoverCacheItem> = {};
  const keys = new Set([...Object.keys(local || {}), ...Object.keys(remote || {})]);
  for (const key of keys) {
    const a = local?.[key];
    const b = remote?.[key];
    if (!a && !b) continue;
    if (!a) {
      merged[key] = b!;
      continue;
    }
    if (!b) {
      merged[key] = a;
      continue;
    }
    const aMatched = !a.unmatched && Boolean(a.id || a.url);
    const bMatched = !b.unmatched && Boolean(b.id || b.url);
    if (options.preferPatch && bMatched) {
      const sameId = !a.id || !b.id || a.id === b.id;
      merged[key] = {
        ...b,
        ptTitle: b.ptTitle ?? (sameId ? a.ptTitle : undefined),
        originalTitle: b.originalTitle ?? (sameId ? a.originalTitle : undefined),
        englishTitle: b.englishTitle ?? (sameId ? a.englishTitle : undefined),
        originalLanguage: b.originalLanguage ?? (sameId ? a.originalLanguage : undefined),
        originCountries:
          Array.isArray(b.originCountries) && b.originCountries.length > 0
            ? b.originCountries
            : sameId
              ? a.originCountries
              : undefined,
        genreIds:
          Array.isArray(b.genreIds) && b.genreIds.length > 0
            ? b.genreIds
            : sameId
              ? a.genreIds
              : undefined,
        voteCount:
          typeof b.voteCount === 'number' && Number.isFinite(b.voteCount)
            ? b.voteCount
            : sameId
              ? a.voteCount
              : undefined,
        networks:
          Array.isArray(b.networks) && b.networks.length > 0
            ? b.networks
            : sameId
              ? a.networks
              : undefined,
        studios:
          Array.isArray(b.studios) && b.studios.length > 0
            ? b.studios
            : sameId
              ? a.studios
              : undefined,
        seasons:
          Array.isArray(b.seasons) && b.seasons.length > 0
            ? b.seasons
            : sameId
              ? a.seasons
              : undefined,
      };
      continue;
    }
    if (aMatched && !bMatched) {
      merged[key] = a;
    } else if (bMatched && !aMatched) {
      merged[key] = b;
    } else {
      const aVer = a.matcherVersion ?? 1;
      const bVer = b.matcherVersion ?? 1;
      const aHasUrl = Boolean(a.url && /^https?:\/\//i.test(a.url));
      const bHasUrl = Boolean(b.url && /^https?:\/\//i.test(b.url));
      const reviewRank = (x: TmdbCoverCacheItem): number => {
        if (x.reviewStatus === 'matched') return 4;
        if (x.reviewStatus === 'ambiguous_review') return 3;
        if (x.reviewStatus === 'candidate_found') return 2;
        if (x.unmatched || x.reviewStatus === 'unmatched') return 1;
        return 0;
      };
      const preferB =
        bVer > aVer ||
        (bVer === aVer &&
          ((bHasUrl && !aHasUrl) ||
            (options.preferPatch && bMatched) ||
            (!aHasUrl && !bHasUrl && reviewRank(b) > reviewRank(a))));
      const primary = preferB ? b : a;
      const secondary = preferB ? a : b;
      const sameId = !primary.id || !secondary.id || primary.id === secondary.id;
      const keep = sameId ? secondary : undefined;
      merged[key] = {
        ...keep,
        ...primary,
        url: primary.url ?? keep?.url ?? null,
        ptTitle: primary.ptTitle ?? keep?.ptTitle,
        originalTitle: primary.originalTitle ?? keep?.originalTitle,
        englishTitle: primary.englishTitle ?? keep?.englishTitle,
        originalLanguage: primary.originalLanguage ?? keep?.originalLanguage,
        originCountries:
          Array.isArray(primary.originCountries) && primary.originCountries.length > 0
            ? primary.originCountries
            : keep?.originCountries,
        networks:
          Array.isArray(primary.networks) && primary.networks.length > 0
            ? primary.networks
            : keep?.networks,
        studios:
          Array.isArray(primary.studios) && primary.studios.length > 0
            ? primary.studios
            : keep?.studios,
        seasons:
          Array.isArray(primary.seasons) && primary.seasons.length > 0
            ? primary.seasons
            : keep?.seasons,
        numberOfEpisodes: primary.numberOfEpisodes ?? keep?.numberOfEpisodes,
        numberOfSeasons: primary.numberOfSeasons ?? keep?.numberOfSeasons,
        status: primary.status ?? keep?.status,
        lastAirDate: primary.lastAirDate ?? keep?.lastAirDate,
        lastAiredSeason: primary.lastAiredSeason ?? keep?.lastAiredSeason,
        lastAiredEpisode: primary.lastAiredEpisode ?? secondary.lastAiredEpisode,
        nextAiredSeason: primary.nextAiredSeason ?? secondary.nextAiredSeason,
        nextAiredEpisode: primary.nextAiredEpisode ?? secondary.nextAiredEpisode,
      };
    }
  }
  return merged;
}

let tmdbDossierCacheRaw: string | null = null;
let tmdbDossierCacheParsed: Record<string, { fetchedAt: number; dossier: TmdbDossier }> | null =
  null;

function getParsedTmdbDossierStore(): Record<
  string,
  { fetchedAt: number; dossier: TmdbDossier }
> {
  if (typeof window === 'undefined') return {};
  try {
    const rawStr = localStorage.getItem(TMDB_DOSSIER_CACHE_KEY) || '';
    if (tmdbDossierCacheParsed && tmdbDossierCacheRaw === rawStr) {
      return tmdbDossierCacheParsed;
    }
    const parsed = rawStr
      ? (JSON.parse(rawStr) as Record<string, { fetchedAt: number; dossier: TmdbDossier }>)
      : {};
    const safe = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    tmdbDossierCacheRaw = rawStr;
    tmdbDossierCacheParsed = safe;
    return safe;
  } catch {
    return {};
  }
}

const tmdbDossierMemoryCache = new Map<string, { fetchedAt: number; dossier: TmdbDossier }>();

export function readCachedTmdbDossier(mediaType: TmdbMediaType, tmdbId: number): TmdbDossier | null {
  const key = `${mediaType}:${tmdbId}`;
  const mem = tmdbDossierMemoryCache.get(key);
  if (mem?.dossier && mem.fetchedAt && Date.now() - mem.fetchedAt <= TMDB_DOSSIER_TTL_MS) {
    return mem.dossier;
  }
  if (typeof window === 'undefined') return null;
  try {
    const store = getParsedTmdbDossierStore();
    const entry = store?.[key];
    if (!entry?.dossier || !entry.fetchedAt) return null;
    if (Date.now() - entry.fetchedAt > TMDB_DOSSIER_TTL_MS) return null;
    tmdbDossierMemoryCache.set(key, entry);
    return entry.dossier;
  } catch {
    return null;
  }
}

function writeCachedTmdbDossier(dossier: TmdbDossier): void {
  const key = `${dossier.mediaType}:${dossier.id}`;
  const record = { fetchedAt: Date.now(), dossier };
  tmdbDossierMemoryCache.set(key, record);
  if (tmdbDossierMemoryCache.size > 200) {
    const oldestKey = tmdbDossierMemoryCache.keys().next().value;
    if (oldestKey) tmdbDossierMemoryCache.delete(oldestKey);
  }
  if (typeof window === 'undefined') return;
  try {
    const raw = getParsedTmdbDossierStore();
    const entries = Object.entries(raw && typeof raw === 'object' ? raw : {})
      .filter(([, v]) => v?.fetchedAt && Date.now() - v.fetchedAt <= TMDB_DOSSIER_TTL_MS)
      .slice(-80);
    const next = Object.fromEntries(entries);
    next[key] = record;
    const serialized = JSON.stringify(next);
    tmdbDossierCacheRaw = serialized;
    tmdbDossierCacheParsed = next;
    localStorage.setItem(TMDB_DOSSIER_CACHE_KEY, serialized);
  } catch {
    // ignore storage quota errors — memory cache still keeps dossiers instant for this session
  }
}

export async function searchTmdbCloud(
  query: string,
  mediaType: TmdbMediaType | 'multi' = 'multi',
  year?: number | null,
): Promise<{
  configured: boolean;
  results: TmdbSummaryItem[];
  httpStatus?: number;
  error?: string;
}> {
  const res = await invokeAtlasSyncEdge<{
    ok?: boolean;
    configured?: boolean;
    code?: string;
    results?: TmdbSummaryItem[];
    error?: string;
  }>('tmdb_search', {
    query,
    mediaType,
    year: year ?? undefined,
  });

  if (!res.supported) {
    return {
      configured: true,
      results: [],
      ...(typeof res.status === 'number' ? { httpStatus: res.status } : {}),
      error: res.error || (res.status ? `HTTP ${res.status}` : 'Serviço TMDB indisponível no servidor.'),
    };
  }
  if (res.data.configured === false || res.data.code === 'TMDB_NOT_CONFIGURED') {
    return { configured: false, results: [], error: res.data.error };
  }
  if (res.data.ok === false && res.data.error) {
    return {
      configured: true,
      results: [],
      error: res.data.error,
    };
  }
  return {
    configured: true,
    results: Array.isArray(res.data.results) ? res.data.results : [],
    ...(res.data.error ? { error: res.data.error } : {}),
  };
}

export async function fetchTmdbDossierCloud(
  tmdbId: number,
  mediaType: TmdbMediaType,
  options: { skipCache?: boolean } = {},
): Promise<{
  configured: boolean;
  dossier: TmdbDossier | null;
  error?: string;
}> {
  if (!options.skipCache) {
    const cached = readCachedTmdbDossier(mediaType, tmdbId);
    if (cached) return { configured: true, dossier: cached };
  }

  const res = await invokeAtlasSyncEdge<{
    ok?: boolean;
    configured?: boolean;
    code?: string;
    dossier?: TmdbDossier | null;
    error?: string;
  }>('tmdb_dossier', {
    tmdbId,
    mediaType,
  });

  if (!res.supported) {
    return {
      configured: true,
      dossier: null,
      error: res.error || 'Serviço TMDB indisponível no servidor.',
    };
  }
  if (res.data.configured === false || res.data.code === 'TMDB_NOT_CONFIGURED') {
    return { configured: false, dossier: null, error: res.data.error };
  }
  if (res.data.ok === false && res.data.error) {
    return {
      configured: true,
      dossier: null,
      error: res.data.error,
    };
  }
  if (res.data.dossier) {
    writeCachedTmdbDossier(res.data.dossier);
  }
  return {
    configured: true,
    dossier: res.data.dossier ?? null,
    ...(res.data.error ? { error: res.data.error } : {}),
  };
}

const tmdbPersonMemoryCache = new Map<string, { fetchedAt: number; person: TmdbPersonDossier }>();

function getParsedTmdbPersonStore(): Record<
  string,
  { fetchedAt: number; person: TmdbPersonDossier }
> {
  if (typeof window === 'undefined') return {};
  try {
    const rawStr = localStorage.getItem(TMDB_PERSON_CACHE_KEY) || '';
    if (!rawStr) return {};
    const parsed = JSON.parse(rawStr) as Record<string, { fetchedAt: number; person: TmdbPersonDossier }>;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export interface CachedTmdbPersonIndexEntry {
  id: number;
  name: string;
  role: string;
  photoUrl: string | null;
  count: number;
  workTitles?: string[];
  roles?: string[];
}

/**
 * Indexes cast, crew, and person profiles across memory caches AND localStorage
 * dossier/person caches so GlobalSearchBar matches actors/directors organically
 * with normalized tokens/prefixes and zero manual name exception lists.
 */
export function readCachedTmdbPeopleIndex(): CachedTmdbPersonIndexEntry[] {
  const agg = new Map<
    number,
    {
      id: number;
      name: string;
      role: string;
      photoUrl: string | null;
      count: number;
      worksSet: Set<string>;
      rolesSet: Set<string>;
    }
  >();
  const add = (
    id: number,
    name: string,
    role: string,
    photoUrl?: string | null,
    workTitle?: string | null,
  ) => {
    const cleanName = (name || '').trim();
    if (!Number.isFinite(id) || id <= 0 || !cleanName) return;
    const cleanRole = (role || '').trim();
    const cleanWork = (workTitle || '').trim();
    const prev = agg.get(id);
    if (prev) {
      prev.count += 1;
      if (!prev.photoUrl && photoUrl) prev.photoUrl = photoUrl;
      if (cleanRole) prev.rolesSet.add(cleanRole);
      if (cleanWork) prev.worksSet.add(cleanWork);
      return;
    }
    const worksSet = new Set<string>();
    const rolesSet = new Set<string>();
    if (cleanWork) worksSet.add(cleanWork);
    if (cleanRole) rolesSet.add(cleanRole);
    agg.set(id, {
      id: Math.trunc(id),
      name: cleanName,
      role: cleanRole || 'Elenco / Equipe',
      photoUrl: photoUrl || null,
      count: 1,
      worksSet,
      rolesSet,
    });
  };

  const scanPerson = (p?: TmdbPersonDossier | null) => {
    if (!p?.id || !p?.name) return;
    add(p.id, p.name, p.knownForDepartment || 'Elenco / Equipe', p.profileUrl || null);
    for (const c of [...(p.castCredits || []), ...(p.crewCredits || [])]) {
      const creditWork = c.title || c.originalTitle || '';
      if (creditWork) add(p.id, p.name, c.role || p.knownForDepartment || 'Elenco', p.profileUrl || null, creditWork);
    }
  };

  const scanDossier = (d?: TmdbDossier | null) => {
    if (!d) return;
    const workTitle = d.ptTitle || d.title || d.englishTitle || d.originalTitle || '';
    for (const c of d.cast || []) {
      if (c?.id && c?.name) {
        add(c.id, c.name, c.character ? `Atuação (${c.character})` : 'Atuação', c.profileUrl || null, workTitle);
      }
    }
    for (const c of d.crew || []) {
      if (c?.id && c?.name) {
        add(c.id, c.name, c.job || c.department || 'Equipe', c.profileUrl || null, workTitle);
      }
    }
  };

  // 1) In-memory caches (covers active session even if localStorage quota is tight)
  for (const entry of tmdbPersonMemoryCache.values()) {
    scanPerson(entry?.person);
  }
  for (const entry of tmdbDossierMemoryCache.values()) {
    scanDossier(entry?.dossier);
  }

  // 2) Persistent localStorage caches
  if (typeof window !== 'undefined') {
    try {
      const personStore = getParsedTmdbPersonStore();
      for (const entry of Object.values(personStore || {})) {
        scanPerson(entry?.person);
      }
    } catch {
      // ignore
    }
    try {
      const rawDossiers = JSON.parse(localStorage.getItem(TMDB_DOSSIER_CACHE_KEY) || '{}') as Record<
        string,
        { dossier?: TmdbDossier }
      >;
      for (const entry of Object.values(rawDossiers || {})) {
        scanDossier(entry?.dossier);
      }
    } catch {
      // ignore
    }
  }

  return [...agg.values()].map((item) => ({
    id: item.id,
    name: item.name,
    role: item.role,
    photoUrl: item.photoUrl,
    count: Math.max(item.count, item.worksSet.size || 1),
    workTitles: [...item.worksSet].slice(0, 12),
    roles: [...item.rolesSet].slice(0, 8),
  }));
}

export function readCachedTmdbPerson(personId: number): TmdbPersonDossier | null {
  const key = String(Math.trunc(personId));
  const mem = tmdbPersonMemoryCache.get(key);
  if (mem?.person && mem.fetchedAt && Date.now() - mem.fetchedAt <= TMDB_PERSON_TTL_MS) {
    return mem.person;
  }
  if (typeof window === 'undefined') return null;
  try {
    const store = getParsedTmdbPersonStore();
    const entry = store?.[key];
    if (!entry?.person || !entry.fetchedAt) return null;
    if (Date.now() - entry.fetchedAt > TMDB_PERSON_TTL_MS) return null;
    tmdbPersonMemoryCache.set(key, entry);
    return entry.person;
  } catch {
    return null;
  }
}

function writeCachedTmdbPerson(person: TmdbPersonDossier): void {
  const key = String(Math.trunc(person.id));
  const record = { fetchedAt: Date.now(), person };
  tmdbPersonMemoryCache.set(key, record);
  if (tmdbPersonMemoryCache.size > 100) {
    const oldestKey = tmdbPersonMemoryCache.keys().next().value;
    if (oldestKey) tmdbPersonMemoryCache.delete(oldestKey);
  }
  if (typeof window === 'undefined') return;
  try {
    const raw = getParsedTmdbPersonStore();
    const entries = Object.entries(raw)
      .filter(([, v]) => v?.fetchedAt && Date.now() - v.fetchedAt <= TMDB_PERSON_TTL_MS)
      .slice(-40);
    const next = Object.fromEntries(entries);
    next[key] = record;
    localStorage.setItem(TMDB_PERSON_CACHE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
}

export async function fetchTmdbPersonCloud(
  personId: number,
  options: { skipCache?: boolean } = {},
): Promise<{
  configured: boolean;
  person: TmdbPersonDossier | null;
  error?: string;
}> {
  const cleanId = Math.trunc(personId);
  if (!Number.isFinite(cleanId) || cleanId <= 0) {
    return { configured: true, person: null, error: 'ID de pessoa inválido.' };
  }
  if (!options.skipCache) {
    const cached = readCachedTmdbPerson(cleanId);
    if (cached) return { configured: true, person: cached };
  }

  const res = await invokeAtlasSyncEdge<{
    ok?: boolean;
    configured?: boolean;
    code?: string;
    person?: TmdbPersonDossier | null;
    error?: string;
  }>('tmdb_person', { personId: cleanId });

  if (!res.supported) {
    return {
      configured: true,
      person: null,
      error: res.error || 'Ficha de pessoa indisponível no servidor.',
    };
  }
  if (res.data.configured === false || res.data.code === 'TMDB_NOT_CONFIGURED') {
    return { configured: false, person: null, error: res.data.error };
  }
  if (res.data.ok === false && res.data.error) {
    return { configured: true, person: null, error: res.data.error };
  }
  if (res.data.person) {
    writeCachedTmdbPerson(res.data.person);
  }
  return {
    configured: true,
    person: res.data.person ?? null,
    ...(res.data.error ? { error: res.data.error } : {}),
  };
}

function getBestCandidateTitleSimilarity(queryTitle: string, cand: TmdbSummaryItem): number {
  const names = [cand.title, cand.ptTitle, cand.originalTitle, cand.englishTitle].filter(
    (t): t is string => Boolean(t),
  );
  let best = 0;
  for (const name of names) {
    best = Math.max(best, scoreTitlePairSimilarity(queryTitle, name));
  }
  return best;
}

function findStrongMatchForQuery(
  queryTitle: string,
  expectedYear: number | null | undefined,
  expectedType: TmdbMediaType | null,
  candidates: TmdbSummaryItem[],
): TmdbSummaryItem | null {
  const strict = findBestTmdbCandidate(queryTitle, expectedYear, expectedType, candidates);
  if (strict) return strict;
  // Also handle strong token-overlap matches (e.g. "Junji Ito: Histórias Macabras do Japão"
  // vs "Junji Ito Maniac: Histórias Macabras do Japão")
  let best: TmdbSummaryItem | null = null;
  let bestScore = 0;
  for (const cand of candidates) {
    let sim = getBestCandidateTitleSimilarity(queryTitle, cand);
    if (sim < 72) continue;
    if (expectedType && cand.mediaType === expectedType) sim += 8;
    else if (expectedType && cand.mediaType !== expectedType) sim -= 14;
    if (expectedYear && cand.year) {
      const diff = Math.abs(expectedYear - cand.year);
      if (diff === 0) sim += 14;
      else if (diff === 1) sim += 6;
      else if (diff >= 3) sim -= 14;
    }
    if (cand.posterUrl) sim += 4;
    if (sim > bestScore) {
      bestScore = sim;
      best = cand;
    }
  }
  return bestScore >= 78 ? best : null;
}

export interface TmdbSearchPipelineResult {
  configured: boolean;
  match: TmdbSummaryItem | null;
  candidates: TmdbSummaryItem[];
  reviewStatus: TmdbReviewStatus;
  diagnostic: TmdbDiagnosticDetail;
  searchFailed: boolean;
  error?: string;
}

function mergeCandidateIntoPool(
  pool: Map<string, TmdbSummaryItem>,
  cand: TmdbSummaryItem,
): void {
  if (!cand || !cand.id || (cand.mediaType !== 'movie' && cand.mediaType !== 'tv')) return;
  const key = `${cand.mediaType}:${cand.id}`;
  const prev = pool.get(key);
  if (!prev) {
    pool.set(key, cand);
    return;
  }
  pool.set(key, {
    ...prev,
    ...cand,
    posterUrl: cand.posterUrl || prev.posterUrl,
    backdropUrl: cand.backdropUrl || prev.backdropUrl,
    ptTitle: cand.ptTitle || prev.ptTitle,
    englishTitle: cand.englishTitle || prev.englishTitle,
    originalTitle: cand.originalTitle || prev.originalTitle,
    originalLanguage: cand.originalLanguage || prev.originalLanguage,
    overview: cand.overview || prev.overview,
    voteCount: Math.max(cand.voteCount ?? 0, prev.voteCount ?? 0) || cand.voteCount || prev.voteCount,
  });
}

function formatSearchErrorDetail(res: { httpStatus?: number; error?: string }): string {
  if (typeof res.httpStatus === 'number' && res.error) {
    return res.error.includes(String(res.httpStatus))
      ? res.error
      : `HTTP ${res.httpStatus}: ${res.error}`;
  }
  if (typeof res.httpStatus === 'number') return `HTTP ${res.httpStatus}`;
  return res.error || 'falha transitória na busca TMDB';
}

export function buildCandidateSummary(candidates: TmdbSummaryItem[]): string | undefined {
  const top = candidates[0];
  if (!top) return undefined;
  const yearPart = top.year ? ` (${top.year})` : '';
  const extra = candidates.length > 1 ? ` +${candidates.length - 1}` : '';
  return `${top.title}${yearPart} [${top.mediaType} #${top.id}]${extra}`.slice(0, 140);
}

/**
 * Single unified TMDB search pipeline shared by BOTH automatic reprocessing/enrichment
 * and the manual "Associar correspondência no TMDb" modal.
 *
 * Stages:
 * 1) Staged title parsing (strips release/codec/source/file audio-sub noise & separates SxxExx / Tx Ex).
 * 2) Direct search (pt-BR + en-US via atlas-sync) on cleaned title variants.
 * 3) Exhaustive endpoint fallback ensuring movie, tv, and multi are all covered.
 * 4) 3rd-attempt original-title / original-language fallback (e.g. Thai/Korean/Japanese works)
 *    when Portuguese and English queries fail to produce a match.
 * 5) Compound series prefix & long subtitle fallbacks + unified pool selection (parity with manual modal).
 */
export async function runUnifiedTmdbSearchPipeline(options: {
  title: string;
  year?: number | null;
  expectedType: TmdbMediaType | null;
  originalTitle?: string | null;
  originalLanguage?: string | null;
  mode?: 'auto' | 'manual';
  searchFn?: typeof searchTmdbCloud;
  onTrace?: (msg: string) => void;
}): Promise<TmdbSearchPipelineResult> {
  const searchFn = options.searchFn || searchTmdbCloud;
  const mode = options.mode ?? 'auto';
  const queryRaw = String(options.title || '').trim();
  const staged = parseStagedMediaTitle(queryRaw);
  const searchTitle = staged.seriesTitle || queryRaw;
  const effectiveYear = options.year ?? staged.year ?? null;
  const effectiveExpectedType: TmdbMediaType | null =
    staged.isEpisodeLike ? 'tv' : options.expectedType;
  const explicitOriginalTitle = options.originalTitle ? String(options.originalTitle).trim() : '';
  const explicitOriginalLang = options.originalLanguage ? String(options.originalLanguage).trim().toLowerCase() : '';

  const trace = (msg: string) => {
    try {
      options.onTrace?.(msg);
    } catch {
      // ignore trace errors
    }
  };
  if (staged.isEpisodeLike || staged.hadReleaseNoise) {
    trace(
      `etapa 1 parser: "${queryRaw}" → "${searchTitle}"` +
        `${staged.season !== null && staged.episode !== null ? ` [T${staged.season}E${staged.episode}]` : ''}` +
        `${effectiveExpectedType ? ` tipo=${effectiveExpectedType}` : ''}` +
        `${effectiveYear ? ` ano=${effectiveYear}` : ''}`,
    );
  }
  const queries = extractTmdbSearchQueries(searchTitle, effectiveYear);
  const first = queries[0];
  const queryCleaned = first?.query || '';
  const endpointsTried: string[] = [];
  const calledEndpointSet = new Set<string>();
  const candidatePool = new Map<string, TmdbSummaryItem>();
  let searchFailed = false;
  let lastError: string | undefined;

  const buildResult = (
    reviewStatus: TmdbReviewStatus,
    match: TmdbSummaryItem | null,
    configured: boolean,
    overrideCandidates?: TmdbSummaryItem[],
  ): TmdbSearchPipelineResult => {
    const candidates = overrideCandidates ?? [...candidatePool.values()];
    const diagnostic: TmdbDiagnosticDetail = {
      query_raw: queryRaw,
      query_cleaned: queryCleaned,
      endpoints_tried: endpointsTried,
      candidates_count: candidates.length,
      http_status_or_error: lastError ?? null,
      review_status: reviewStatus,
    };
    return {
      configured,
      match,
      candidates,
      reviewStatus,
      diagnostic,
      searchFailed: reviewStatus === 'error' || (searchFailed && candidates.length === 0),
      ...(lastError ? { error: lastError } : {}),
    };
  };

  if (mode === 'auto' && isNonWorkNoiseTitle(queryRaw)) {
    trace('ignorado (ruído genérico/não-obra)');
    return buildResult('unmatched', null, true, []);
  }

  if (!first || first.query.length < 1 || (first.query.length < 2 && first.year === null)) {
    trace('pulado (título curto demais)');
    return buildResult('unmatched', null, true);
  }

  const runEndpoint = async (
    q: string,
    mediaType: TmdbMediaType | 'multi',
    year: number | null,
    stageLabel = 'pt-BR+en-US',
  ): Promise<{
    configured: boolean;
    error?: string;
    results: TmdbSummaryItem[];
    skippedDup?: boolean;
  }> => {
    const dedupKey = `${mediaType}|${q.toLowerCase()}|${year ?? 'any'}`;
    if (calledEndpointSet.has(dedupKey)) {
      return { configured: true, results: [], skippedDup: true };
    }
    calledEndpointSet.add(dedupKey);
    const label = `${mediaType}(${stageLabel}):${q}${year ? `@${year}` : ''}`;
    endpointsTried.push(label);

    const searchRes = await searchFn(q, mediaType, year);
    if (!searchRes.configured) {
      trace('TMDB_NOT_CONFIGURED no servidor');
      lastError = searchRes.error || 'TMDB_NOT_CONFIGURED';
      return { configured: false, error: lastError, results: [] };
    }
    if (searchRes.error) {
      const errDetail = formatSearchErrorDetail(searchRes);
      trace(`erro "${q}" [${mediaType}]: ${errDetail}`);
      searchFailed = true;
      lastError = errDetail;
      return { configured: true, error: errDetail, results: [] };
    }
    for (const r of searchRes.results) {
      mergeCandidateIntoPool(candidatePool, r);
    }
    const sample = searchRes.results
      .slice(0, 3)
      .map((r) => `${r.title}${r.year ? ` (${r.year})` : ''}[${r.mediaType},v=${r.voteCount ?? 0}]`)
      .join(' | ');
    trace(
      `busca "${q}" [${mediaType}, ${stageLabel}, ano=${year ?? 'any'}] → ${searchRes.results.length} resultado(s)${sample ? `: ${sample}` : ''}`,
    );
    return { configured: true, results: searchRes.results };
  };

  // 0) Loose "<EpisodeTitle>-<ShowName>" with strong signal: prioritize TV lookup on the show name
  // to the right of the hyphen before searching the full literal episode string.
  const looseShowTitle =
    staged.hasStrongLooseEpisodeSignal && staged.looseEpisodeShowTitle
      ? staged.looseEpisodeShowTitle.trim()
      : null;
  const looseEpisodeMatchOpts = {
    originalTitle: explicitOriginalTitle || null,
    hasEpisodeSignal: true,
  };
  if (looseShowTitle) {
    trace(`etapa 1b episódio solto: priorizando tv="${looseShowTitle}" (de "${queryRaw}")`);
    const looseAttempts: Array<number | null> = effectiveYear !== null ? [effectiveYear, null] : [null];
    for (const yAttempt of looseAttempts) {
      const looseStep = await runEndpoint(looseShowTitle, 'tv', yAttempt);
      if (!looseStep.configured) {
        return buildResult('error', null, false);
      }
      if (looseStep.error && /\b429\b/.test(looseStep.error)) break;
      if (mode === 'auto' && looseStep.results.length > 0) {
        const looseBest = findBestTmdbCandidate(
          looseShowTitle,
          yAttempt,
          'tv',
          looseStep.results,
          looseEpisodeMatchOpts,
        );
        if (looseBest) {
          trace(
            `MATCH episódio-série [tv] → ${looseBest.title} (${looseBest.year ?? '?'}) [tv #${looseBest.id}, capa=${looseBest.posterUrl ? 'sim' : 'NÃO'}]`,
          );
          return buildResult('matched', looseBest, true);
        }
      }
    }
  }

  // 1) Direct search using effectiveExpectedType (tv when episode signal detected) or 'multi'
  const firstNorm = normalizeTmdbComparisonText(first.query);
  const primaryEndpoint: TmdbMediaType | 'multi' =
    mode === 'manual' ? 'multi' : looseShowTitle ? 'tv' : effectiveExpectedType || 'multi';
  const matchOpts = {
    originalTitle: explicitOriginalTitle || null,
    hasEpisodeSignal: staged.isEpisodeLike || Boolean(looseShowTitle),
  };

  for (const q of queries.slice(0, 4)) {
    const step = await runEndpoint(q.query, primaryEndpoint, q.year);
    if (!step.configured) {
      return buildResult('error', null, false);
    }
    if (step.error && /\b429\b/.test(step.error)) {
      break;
    }
    if (mode === 'auto' && step.results.length > 0) {
      const best = findBestTmdbCandidate(
        searchTitle,
        q.year,
        effectiveExpectedType,
        step.results,
        matchOpts,
      );
      if (best) {
        trace(
          `MATCH direto → ${best.title} (${best.year ?? '?'}) [${best.mediaType} #${best.id}, votos=${best.voteCount ?? 0}, capa=${best.posterUrl ? 'sim' : 'NÃO'}]`,
        );
        return buildResult('matched', best, true);
      }
      const qNorm = normalizeTmdbComparisonText(q.query);
      if (q.query !== first.query && qNorm && qNorm === firstNorm) {
        const altMatch = findStrongMatchForQuery(q.query, q.year, effectiveExpectedType, step.results);
        if (altMatch && getBestCandidateTitleSimilarity(q.query, altMatch) >= 88) {
          trace(
            `MATCH normalizado → ${altMatch.title} (${altMatch.year ?? '?'}) [${altMatch.mediaType} #${altMatch.id}, capa=${altMatch.posterUrl ? 'sim' : 'NÃO'}]`,
          );
          return buildResult('matched', altMatch, true);
        }
      }
    }
  }

  // 2) Exhaustive endpoint fallback: ALWAYS ensure movie, tv, and multi are all tried
  // before classifying a title as unmatched (also ensures manual modal gets full coverage).
  const isRateLimited = Boolean(lastError && /\b429\b/.test(lastError));
  const allEndpointTypes: Array<TmdbMediaType | 'multi'> = ['movie', 'tv', 'multi'];
  const remainingEndpoints = allEndpointTypes.filter((ep) => ep !== primaryEndpoint);
  if (!isRateLimited && (mode === 'auto' || candidatePool.size === 0)) {
    for (const ep of remainingEndpoints) {
      const step = await runEndpoint(first.query, ep, first.year);
      if (!step.configured) {
        return buildResult('error', null, false);
      }
      if (step.error) {
        if (/\b429\b/.test(step.error)) break;
        continue;
      }
      if (mode === 'auto' && step.results.length > 0) {
        const strict = findBestTmdbCandidate(
          searchTitle,
          first.year,
          effectiveExpectedType,
          step.results,
          matchOpts,
        );
        if (strict) {
          trace(
            `MATCH [${ep}] → ${strict.title} (${strict.year ?? '?'}) [${strict.mediaType} #${strict.id}, capa=${strict.posterUrl ? 'sim' : 'NÃO'}]`,
          );
          return buildResult('matched', strict, true);
        }
      }
    }
  }

  // 3) 3rd-attempt original-title / original-language fallback (e.g. Thai/Korean/Japanese titles
  // when Portuguese and English queries fail to match). Preserves originalLanguage/originalTitle.
  const originalCandidates: Array<{ title: string; lang: string }> = [];
  const pushOrig = (t: string | null | undefined, lang: string | null | undefined) => {
    const cleanOrig = t ? stripTitleNoise(t).clean.trim() : '';
    if (!cleanOrig || cleanOrig.length < 2) return;
    const normOrig = normalizeTmdbComparisonText(cleanOrig);
    if (normOrig && normOrig === firstNorm) return;
    if (originalCandidates.some((x) => x.title.toLowerCase() === cleanOrig.toLowerCase())) return;
    originalCandidates.push({
      title: cleanOrig,
      lang: String(lang || 'orig').trim().toLowerCase() || 'orig',
    });
  };
  if (explicitOriginalTitle) {
    pushOrig(explicitOriginalTitle, explicitOriginalLang || 'orig');
  }
  for (const cand of candidatePool.values()) {
    const lang = String(cand.originalLanguage || '').trim().toLowerCase();
    if (lang && lang !== 'pt' && lang !== 'en' && cand.originalTitle) {
      pushOrig(cand.originalTitle, lang);
      if (originalCandidates.length >= 2) break;
    }
  }
  const canTryOriginal = !Boolean(lastError && /\b429\b/.test(lastError));
  if (canTryOriginal && originalCandidates.length > 0 && (mode === 'auto' || candidatePool.size === 0)) {
    for (const orig of originalCandidates.slice(0, 2)) {
      const origEndpoint: TmdbMediaType | 'multi' =
        mode === 'manual' ? 'multi' : effectiveExpectedType || 'multi';
      const origStep = await runEndpoint(
        orig.title,
        origEndpoint,
        effectiveYear,
        `orig:${orig.lang}`,
      );
      if (!origStep.configured) {
        return buildResult('error', null, false);
      }
      if (origStep.error && /\b429\b/.test(origStep.error)) break;
      if (mode === 'auto' && origStep.results.length > 0) {
        const bestOrig = findBestTmdbCandidate(
          orig.title,
          effectiveYear,
          effectiveExpectedType,
          origStep.results,
          { originalTitle: orig.title, hasEpisodeSignal: staged.isEpisodeLike },
        );
        if (bestOrig) {
          trace(
            `MATCH idioma original (${orig.lang}) → ${bestOrig.title} (${bestOrig.year ?? '?'}) [${bestOrig.mediaType} #${bestOrig.id}, capa=${bestOrig.posterUrl ? 'sim' : 'NÃO'}]`,
          );
          return buildResult('matched', bestOrig, true);
        }
      }
      if (origEndpoint !== 'multi') {
        const multiOrigStep = await runEndpoint(
          orig.title,
          'multi',
          effectiveYear,
          `orig:${orig.lang}`,
        );
        if (!multiOrigStep.configured) {
          return buildResult('error', null, false);
        }
        if (multiOrigStep.error && /\b429\b/.test(multiOrigStep.error)) break;
        if (mode === 'auto' && multiOrigStep.results.length > 0) {
          const bestMultiOrig = findBestTmdbCandidate(
            orig.title,
            effectiveYear,
            effectiveExpectedType,
            multiOrigStep.results,
            { originalTitle: orig.title, hasEpisodeSignal: staged.isEpisodeLike },
          );
          if (bestMultiOrig) {
            trace(
              `MATCH idioma original [multi/${orig.lang}] → ${bestMultiOrig.title} (${bestMultiOrig.year ?? '?'}) [${bestMultiOrig.mediaType} #${bestMultiOrig.id}, capa=${bestMultiOrig.posterUrl ? 'sim' : 'NÃO'}]`,
            );
            return buildResult('matched', bestMultiOrig, true);
          }
        }
      }
    }
  }

  // 4) Compound Netflix/streaming/loose-episode prefix fallback on 'multi'
  const isEpisodeLike = staged.isEpisodeLike || looksLikeCompoundEpisodeTitle(queryRaw);
  const prefixes = extractSplitSeriesPrefixes(searchTitle);
  const shouldTryCrossType =
    prefixes.length > 0 &&
    (searchTitle.includes(':') || /\s+[–—-]\s+/.test(searchTitle) || isEpisodeLike);

  if (
    !Boolean(lastError && /\b429\b/.test(lastError)) &&
    shouldTryCrossType &&
    (mode === 'auto' || candidatePool.size === 0)
  ) {
    for (const prefix of prefixes.slice(0, 3)) {
      const targetCrossType: TmdbMediaType | null =
        effectiveExpectedType === 'movie' ? 'tv' : isEpisodeLike ? 'tv' : null;
      const prefixStep = await runEndpoint(prefix, 'multi', effectiveYear);
      if (!prefixStep.configured) {
        return buildResult('error', null, false);
      }
      if (prefixStep.error) {
        if (/\b429\b/.test(prefixStep.error)) break;
        continue;
      }
      const filteredResults = targetCrossType
        ? prefixStep.results.filter((r) => r.mediaType === targetCrossType)
        : prefixStep.results;
      if (mode === 'auto' && filteredResults.length > 0) {
        const bestCross = findStrongMatchForQuery(
          prefix,
          effectiveYear,
          targetCrossType,
          filteredResults,
        );
        if (bestCross) {
          const sim = getBestCandidateTitleSimilarity(prefix, bestCross);
          const prefixWords = normalizeTmdbComparisonText(prefix)
            .split(/\s+/)
            .filter((t) => t.length >= 2);
          const isStrongMultiWordPrefix = prefixWords.length >= 2 && sim >= 74;
          const isExactMatch = sim >= 98;
          if (
            isExactMatch ||
            (isEpisodeLike && (sim >= 70 || isStrongMultiWordPrefix)) ||
            isStrongMultiWordPrefix
          ) {
            trace(
              `MATCH prefixo → ${bestCross.title} (${bestCross.year ?? '?'}) [${bestCross.mediaType} #${bestCross.id}, sim=${sim}, capa=${bestCross.posterUrl ? 'sim' : 'NÃO'}]`,
            );
            return buildResult('matched', bestCross, true);
          }
        }
      }
    }
  }

  // 5) Unique long subtitle fallback on 'multi' (top-level colons only, ignoring "(Ruth 1:16)")
  const colonParts = splitTopLevelColons(searchTitle);
  if (
    !looseShowTitle &&
    !Boolean(lastError && /\b429\b/.test(lastError)) &&
    colonParts.length >= 2 &&
    (mode === 'auto' || candidatePool.size === 0)
  ) {
    const subtitle = colonParts[colonParts.length - 1]
      .replace(/\s*[–—:-]\s*(?:parte|part|pt\.?)\s*(?:\d{1,2}|i{1,3}|iv)\s*$/iu, '')
      .trim();
    const subWords = normalizeTmdbComparisonText(subtitle).split(/\s+/).filter((t) => t.length >= 2);
    if (
      subtitle.length >= 12 &&
      subWords.length >= 3 &&
      !/^\d{1,3}\s*[ªº°]\s*/i.test(subtitle) &&
      !/^(?:a\s+hist[oó]ria\s+nunca\s+contada|the\s+untold\s+story|o\s+filme|the\s+movie)$/i.test(subtitle)
    ) {
      const subStep = await runEndpoint(subtitle, 'multi', effectiveYear);
      if (!subStep.configured) {
        return buildResult('error', null, false);
      }
      if (!subStep.error && mode === 'auto') {
        const bestSub = findStrongMatchForQuery(subtitle, effectiveYear, null, subStep.results);
        if (bestSub && getBestCandidateTitleSimilarity(subtitle, bestSub) >= 85) {
          trace(
            `MATCH subtítulo → ${bestSub.title} (${bestSub.year ?? '?'}) [${bestSub.mediaType} #${bestSub.id}, capa=${bestSub.posterUrl ? 'sim' : 'NÃO'}]`,
          );
          return buildResult('matched', bestSub, true);
        }
      }
    }
  }

  // 5b) Ambiguous hyphen fallback: only when no strong loose-episode signal existed
  // and full-title search failed, gently probe TV on right-hand side as a secondary hint.
  if (
    !looseShowTitle &&
    mode === 'auto' &&
    !Boolean(lastError && /\b429\b/.test(lastError)) &&
    /[-–—]/.test(searchTitle)
  ) {
    const ambigLoose = extractLooseEpisodeDashCandidates(searchTitle).find((c) => c.tightHyphen && c.showTitle.length >= 5);
    if (ambigLoose) {
      const ambigStep = await runEndpoint(ambigLoose.showTitle, 'tv', effectiveYear);
      if (!ambigStep.configured) {
        return buildResult('error', null, false);
      }
      if (!ambigStep.error && ambigStep.results.length > 0) {
        const ambigBest = findBestTmdbCandidate(
          ambigLoose.showTitle,
          effectiveYear,
          'tv',
          ambigStep.results,
          { hasEpisodeSignal: true },
        );
        if (ambigBest && getBestCandidateTitleSimilarity(ambigLoose.showTitle, ambigBest) >= 92) {
          trace(
            `MATCH fallback episódio [tv] → ${ambigBest.title} (${ambigBest.year ?? '?'}) [tv #${ambigBest.id}]`,
          );
          return buildResult('matched', ambigBest, true);
        }
      }
    }
  }

  // 6) Final unified-pool check for parity between auto/batch and manual modal candidates
  const pooledCandidates = [...candidatePool.values()];
  if (mode === 'auto' && pooledCandidates.length > 0) {
    const pooledMatch = findBestTmdbCandidate(
      looseShowTitle || searchTitle,
      effectiveYear,
      looseShowTitle ? 'tv' : effectiveExpectedType,
      pooledCandidates,
      matchOpts,
    );
    if (pooledMatch) {
      trace(
        `MATCH pool unificado → ${pooledMatch.title} (${pooledMatch.year ?? '?'}) [${pooledMatch.mediaType} #${pooledMatch.id}, capa=${pooledMatch.posterUrl ? 'sim' : 'NÃO'}]`,
      );
      return buildResult('matched', pooledMatch, true);
    }
  }

  // Minimum relevance gate before surfacing candidate_found / ambiguous_review in auto mode
  // so garbage hits (e.g. "(Ruth 1:16)-Hunters" -> "One More Step West Is The Sea: ruth weiss")
  // never pollute the human review queue.
  const relevanceTargets = looseShowTitle
    ? [looseShowTitle, explicitOriginalTitle].filter(Boolean)
    : [searchTitle, explicitOriginalTitle].filter(Boolean);
  const finalCandidates =
    mode === 'auto'
      ? filterRelevantReviewCandidates(pooledCandidates, relevanceTargets, {
          expectedYear: effectiveYear,
          expectedType: effectiveExpectedType,
          allowExactYearTypeSignal: !looseShowTitle,
        })
      : pooledCandidates;

  if (mode === 'auto' && pooledCandidates.length > 0 && finalCandidates.length === 0) {
    if (searchFailed) {
      trace(`ERRO na busca TMDB: ${lastError || 'desconhecido'}`);
      return buildResult('error', null, true, []);
    }
    trace(
      `DESCARTADOS ${pooledCandidates.length} candidato(s) sem relevância mínima para "${looseShowTitle || searchTitle}"`,
    );
    return buildResult('unmatched', null, true, []);
  }

  const totalCandidates = finalCandidates.length;
  if (totalCandidates >= 2) {
    trace(`REVISÃO AMBÍGUA (${totalCandidates} candidato(s) relevantes no pool unificado — não salvo como unmatched)`);
    return buildResult('ambiguous_review', null, true, finalCandidates);
  }
  if (totalCandidates === 1) {
    trace('CANDIDATO ENCONTRADO (1 resultado relevante abaixo do corte automático — não salvo como unmatched)');
    return buildResult('candidate_found', null, true, finalCandidates);
  }
  if (searchFailed) {
    trace(`ERRO na busca TMDB: ${lastError || 'desconhecido'}`);
    return buildResult('error', null, true, []);
  }
  trace(`SEM RESULTADOS após movie/tv/multi (query_cleaned="${queryCleaned}")`);
  return buildResult('unmatched', null, true, []);
}

export async function searchTmdbBestMatchWithFallback(options: {
  title: string;
  year?: number | null;
  expectedType: TmdbMediaType | null;
  originalTitle?: string | null;
  originalLanguage?: string | null;
  searchFn?: typeof searchTmdbCloud;
  onTrace?: (msg: string) => void;
}): Promise<TmdbSearchPipelineResult> {
  return runUnifiedTmdbSearchPipeline({ ...options, mode: 'auto' });
}
