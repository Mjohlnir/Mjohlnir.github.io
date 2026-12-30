export type StreamingPlatformId = 'netflix' | 'primevideo' | 'disneyplus' | 'max';

export interface StreamingPlatformMeta {
  id: StreamingPlatformId;
  label: string;
  shortLabel: string;
  idPrefix: string;
  seriesPrefix: string;
  moviePrefix: string;
  accentHex: string;
}

export const STREAMING_PLATFORMS: Record<StreamingPlatformId, StreamingPlatformMeta> = {
  netflix: {
    id: 'netflix',
    label: 'Netflix',
    shortLabel: 'Netflix',
    idPrefix: 'nf:',
    seriesPrefix: 'nf-series:',
    moviePrefix: 'nf-movie:',
    accentHex: '#e50914',
  },
  primevideo: {
    id: 'primevideo',
    label: 'Prime Video',
    shortLabel: 'Prime Video',
    idPrefix: 'pv:',
    seriesPrefix: 'pv-series:',
    moviePrefix: 'pv-movie:',
    accentHex: '#00a8e1',
  },
  disneyplus: {
    id: 'disneyplus',
    label: 'Disney+',
    shortLabel: 'Disney+',
    idPrefix: 'dp:',
    seriesPrefix: 'dp-series:',
    moviePrefix: 'dp-movie:',
    accentHex: '#3b82f6',
  },
  max: {
    id: 'max',
    label: 'Max / HBO',
    shortLabel: 'Max',
    idPrefix: 'max:',
    seriesPrefix: 'max-series:',
    moviePrefix: 'max-movie:',
    accentHex: '#8b5cf6',
  },
};

export interface ParsedStreamingRecord {
  platform: StreamingPlatformId;
  seriesTitle: string;
  episodeTitle: string;
  season: number | null;
  episode: number | null;
  date: string | null;
  durationMs: number | null;
  kind: 'series' | 'movie';
  profileName: string | null;
  rawId: string | null;
  hasStructuredEpisode: boolean;
}

export interface StreamingImportPreview {
  detectedPlatform: StreamingPlatformId | 'generic';
  format: 'csv' | 'json';
  fileName: string;
  records: ParsedStreamingRecord[];
  profiles: string[];
  skippedExtrasCount: number;
  skippedInvalidCount: number;
  seriesEpisodeCount: number;
  uniqueSeriesCount: number;
  movieCount: number;
  warnings: string[];
}

export const MAX_STREAMING_IMPORT_BYTES = 35 * 1024 * 1024;
export const MAX_STREAMING_IMPORT_ROWS = 50_000;

function slugifyIdPart(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 72);
}

function cleanText(raw: unknown, maxLen = 220): string {
  if (raw == null) return '';
  return String(raw)
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function normalizeHeader(raw: string): string {
  return raw
    .replace(/^\uFEFF/, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function detectDelimiter(text: string): ',' | ';' | '\t' {
  const firstLine = text.replace(/^\uFEFF/, '').split(/\r?\n/, 1)[0] || '';
  let inQuotes = false;
  let commas = 0;
  let semicolons = 0;
  let tabs = 0;
  for (let i = 0; i < firstLine.length; i++) {
    const ch = firstLine[i];
    if (ch === '"') {
      if (inQuotes && firstLine[i + 1] === '"') {
        i++;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }
    if (inQuotes) continue;
    if (ch === ',') commas++;
    else if (ch === ';') semicolons++;
    else if (ch === '\t') tabs++;
  }
  if (tabs > commas && tabs > semicolons) return '\t';
  if (semicolons > commas) return ';';
  return ',';
}

function parseDelimitedMatrix(text: string, delimiter: string): string[][] {
  const clean = text.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (clean[i + 1] === '\n') i++;
      row.push(field);
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
      field = '';
      if (rows.length > MAX_STREAMING_IMPORT_ROWS + 5) break;
    } else if (ch === '\n') {
      row.push(field);
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
      field = '';
      if (rows.length > MAX_STREAMING_IMPORT_ROWS + 5) break;
    } else {
      field += ch;
    }
  }

  if ((field.length > 0 || row.length > 0) && rows.length <= MAX_STREAMING_IMPORT_ROWS + 5) {
    row.push(field);
    if (row.some((c) => c.trim() !== '')) rows.push(row);
  }
  return rows;
}

export function parseFlexibleDateToIso(
  raw: unknown,
  dateOrderPreference: 'dmy' | 'mdy' = 'dmy',
): string | null {
  if (raw == null || raw === '') return null;

  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const ms = raw > 1e12 ? raw : raw * 1000;
    const d = new Date(ms);
    return Number.isFinite(d.getTime()) && d.getUTCFullYear() >= 1995 && d.getUTCFullYear() <= 2100
      ? d.toISOString()
      : null;
  }

  const s = cleanText(raw, 80);
  if (!s) return null;

  // Numeric timestamp string
  if (/^\d{10,13}$/.test(s)) {
    const num = Number(s);
    const d = new Date(num > 1e12 ? num : num * 1000);
    return Number.isFinite(d.getTime()) ? d.toISOString() : null;
  }

  // ISO-like YYYY-MM-DD or YYYY/MM/DD with optional time
  const isoMatch = s.match(
    /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s](\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?(Z|[+-]\d{2}:?\d{2})?)?$/,
  );
  if (isoMatch) {
    const [, y, m, d, hh = '12', mm = '00', ss = '00', tz] = isoMatch;
    const isoCandidate = tz
      ? `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}T${hh.padStart(2, '0')}:${mm}:${ss}${tz}`
      : `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}T${hh.padStart(2, '0')}:${mm}:${ss}.000Z`;
    const parsed = new Date(isoCandidate);
    if (Number.isFinite(parsed.getTime())) return parsed.toISOString();
  }

  // Slash or dash date DD/MM/YY(YY) or MM/DD/YY(YY)
  const slashMatch = s.match(
    /^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/,
  );
  if (slashMatch) {
    const a = Number(slashMatch[1]);
    const b = Number(slashMatch[2]);
    let year = Number(slashMatch[3]);
    if (year < 100) year += year >= 70 ? 1900 : 2000;
    const hh = Number(slashMatch[4] ?? 12);
    const mm = Number(slashMatch[5] ?? 0);
    const ss = Number(slashMatch[6] ?? 0);

    let day = a;
    let month = b;
    if (a > 12 && b <= 12) {
      day = a;
      month = b;
    } else if (b > 12 && a <= 12) {
      month = a;
      day = b;
    } else if (dateOrderPreference === 'mdy') {
      month = a;
      day = b;
    }

    if (month >= 1 && month <= 12 && day >= 1 && day <= 31 && year >= 1995 && year <= 2100) {
      const parsed = new Date(Date.UTC(year, month - 1, day, hh, mm, ss));
      if (Number.isFinite(parsed.getTime())) return parsed.toISOString();
    }
  }

  // Fallback native parse
  const nativeTs = Date.parse(s);
  if (Number.isFinite(nativeTs)) {
    const d = new Date(nativeTs);
    if (d.getUTCFullYear() >= 1995 && d.getUTCFullYear() <= 2100) {
      return d.toISOString();
    }
  }
  return null;
}

function parseDurationMs(raw: unknown): number | null {
  if (raw == null || raw === '') return null;
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    if (raw > 36_000_000) return Math.round(raw); // already ms
    if (raw > 600) return Math.round(raw * 1000); // seconds
    return Math.round(raw * 60_000); // minutes
  }
  const s = cleanText(raw, 40);
  if (!s) return null;

  const hms = s.match(/^(\d{1,2}):(\d{2}):(\d{2})$/);
  if (hms) {
    const totalSec = Number(hms[1]) * 3600 + Number(hms[2]) * 60 + Number(hms[3]);
    return totalSec > 0 ? totalSec * 1000 : null;
  }
  const ms = s.match(/^(\d{1,3}):(\d{2})$/);
  if (ms) {
    const totalSec = Number(ms[1]) * 60 + Number(ms[2]);
    return totalSec > 0 ? totalSec * 1000 : null;
  }
  const minMatch = s.match(/^(\d+(?:\.\d+)?)\s*(?:min|m|mins|minutes|minutos)$/i);
  if (minMatch) return Math.round(Number(minMatch[1]) * 60_000);

  const secMatch = s.match(/^(\d+(?:\.\d+)?)\s*(?:s|sec|secs|seconds|segundos)$/i);
  if (secMatch) return Math.round(Number(secMatch[1]) * 1000);

  const numeric = Number(s.replace(',', '.'));
  if (Number.isFinite(numeric) && numeric > 0) {
    if (numeric > 36_000_000) return Math.round(numeric);
    if (numeric > 600) return Math.round(numeric * 1000);
    return Math.round(numeric * 60_000);
  }
  return null;
}

function parsePositiveInt(raw: unknown): number | null {
  if (raw == null || raw === '') return null;
  const s = String(raw).trim();
  const match = s.match(/\d+/);
  if (!match) return null;
  const n = Number(match[0]);
  return Number.isInteger(n) && n >= 0 && n <= 10_000 ? n : null;
}

function detectPlatformFromContext(
  fileName: string,
  headers: string[],
  sampleValues: string,
): StreamingPlatformId | 'generic' {
  const f = normalizeHeader(fileName);
  const hSet = new Set(headers);
  const sLower = sampleValues.toLowerCase();

  // Filename signals (strongest)
  if (/netflix|viewing_?activity|netflixviewinghistory/.test(f)) return 'netflix';
  if (/prime_?video|amazon|digital_?video|primevideo/.test(f)) return 'primevideo';
  if (/disney|dplus|disneyplus/.test(f)) return 'disneyplus';
  if (/\b(max|hbo|hbomax|warner)\b|hbo_?max|max_?history/.test(f)) return 'max';

  // Header signatures
  if (
    hSet.has('supplemental_video_type') ||
    (hSet.has('profile_name') && hSet.has('start_time') && hSet.has('bookmark')) ||
    (hSet.has('title') && hSet.has('date') && hSet.size <= 3 && !hSet.has('type') && !hSet.has('season'))
  ) {
    if (hSet.has('supplemental_video_type') || hSet.has('latest_bookmark')) {
      return 'netflix';
    }
    if (/(season|temporada|volume|minisserie|limited series|parte \d)/i.test(sampleValues)) {
      return 'netflix';
    }
  }

  if (
    hSet.has('asin') ||
    hSet.has('marketplace') ||
    hSet.has('playback_date') ||
    hSet.has('content_asin') ||
    (hSet.has('video_type') && hSet.has('title')) ||
    /prime\s*video|amazon/.test(sLower)
  ) {
    return 'primevideo';
  }

  if (
    hSet.has('disney_profile') ||
    hSet.has('program_type') ||
    hSet.has('product_type') ||
    /disney\+|disneyplus|disney plus/.test(sLower)
  ) {
    return 'disneyplus';
  }

  if (
    hSet.has('hbo_id') ||
    hSet.has('max_id') ||
    hSet.has('brand_name') ||
    /\b(hbo|hbo max)\b/.test(sLower)
  ) {
    return 'max';
  }

  // Exact two-column NetflixViewingHistory.csv (`Title,Date` or `Título,Data`)
  if (
    hSet.size === 2 &&
    (hSet.has('title') || hSet.has('titulo')) &&
    (hSet.has('date') || hSet.has('data'))
  ) {
    return 'netflix';
  }

  return 'generic';
}

const TITLE_EXTRA_OR_TRAILER_RE =
  /^(?:(?:official\s+)?(?:trailer|teaser|preview|recap|promo|sneak\s+peek|featurette|bonus(?:\s+clip|\s+content|\s+feature)?|clip|behind\s+the\s+scenes)\s+(?:of\b|for\b|[-–—:])|(?:ep(?:isode|\.)?\s*\d+\s+)?(?:preview|trailer|teaser|recap)\s*[-–—:])|\b(?:mini[\s-]?anime|web[\s-]?shorts?|bonus[\s-]?shorts?|promotional[\s-]?shorts?)\b|(?:[-–—:(]\s*(?:shorts?|mini[\s-]?animes?|curtas?|chibi|puchi|petit)\s*\)?\s*$)/i;

function isExtraOrTrailer(supplemental: string, contentType: string, rawTitle = ''): boolean {
  const s = supplemental.trim().toUpperCase();
  if (s && s !== 'NONE' && s !== 'EPISODE' && s !== 'MOVIE' && s !== 'FILM') {
    if (/TRAILER|TEASER|HOOK|RECAP|PREVIEW|PROMO|BONUS|CLIP|EXTRA|FEATURETTE|INTRO|SHORTS?|MINI[\s_-]?ANIME|CURTAS?/.test(s)) {
      return true;
    }
  }
  const c = contentType.trim().toLowerCase();
  if (/^(trailer|teaser|promo|preview|clip|extra|bonus|featurette|recap|hook|short|shorts|mini-anime|mini anime|curta|curtas)$/.test(c)) {
    return true;
  }
  const t = rawTitle.trim();
  if (t && TITLE_EXTRA_OR_TRAILER_RE.test(t)) {
    return true;
  }
  return false;
}

const SEASON_PART_RE =
  /^(?:season|temporada|s|temp\.?|series|vol\.?|volume|part|parte|book|livro|chapter|capitulo|capítulo|limited series|minissérie|minisserie|collection|coleção|colecao)\s*(\d+)?$/i;

const EPISODE_PREFIX_RE =
  /^(?:episode|episodio|episódio|ep\.?|chapter|capitulo|capítulo|part|parte)\s*(\d+)(?:\s*[-:.]\s*(.+))?$/i;

const ORDINAL_EPISODE_PREFIX_RE =
  /^(\d{1,3})\s*[ªº°]\s*(?:noite|dia|parte|cap[ií]tulo|ato|ep\.?|epis[oó]dio|li[cç][aã]o|hist[oó]ria|vol\.?|round|fase|miss[aã]o|caso|turno|sess[aã]o|carta|p[aá]gina|festa|etapa|prova|rodada|batalha|n[ií]vel|level|night|day|act|chapter|episode|part)(?:\s*[-:–—.]\s*(.+))?$/i;

const ENGLISH_ORDINAL_EPISODE_RE =
  /^(\d{1,3})(?:st|nd|rd|th)\s+(?:night|day|act|chapter|episode|part|lesson|case|mission|round|hour)(?:\s*[-:–—.]\s*(.+))?$/i;

function matchAnyEpisodePrefix(segment: string): { episode: number; title: string } | null {
  const m = segment.match(EPISODE_PREFIX_RE);
  if (m) {
    const ep = Number(m[1]);
    if (Number.isInteger(ep) && ep >= 1 && ep <= 2000) {
      return { episode: ep, title: cleanText(m[2] || '') };
    }
  }
  const ord = segment.match(ORDINAL_EPISODE_PREFIX_RE) || segment.match(ENGLISH_ORDINAL_EPISODE_RE);
  if (ord) {
    const ep = Number(ord[1]);
    if (Number.isInteger(ep) && ep >= 1 && ep <= 2000) {
      return { episode: ep, title: cleanText(ord[2] || '') };
    }
  }
  return null;
}

const SXXEXX_RE = /\bS(\d{1,2})\s*E(\d{1,3})\b(?:\s*[-:.]\s*(.+))?/i;

const SEQUEL_MOVIE_SUFFIX_RE =
  /^(?:part|parte|vol\.?|volume|chapter|cap[ií]tulo|book|livro|act|ato|film|filme|movie|episode\s+[ivx]+|epis[oó]dio\s+[ivx]+)\b|^(?:ii|iii|iv|v|vi|\d+)$|^(?:reloaded|revolutions|resurrections|returns|forever|begins|rises|strikes back|revenge|redemption|origins|endgame|infinity war)$/i;

const FRANCHISE_MOVIE_PREFIX_RE =
  /^(?:the\s+)?(?:lord of the rings|senhor dos an[eé]is|hobbit|harry potter|fantastic beasts|animais fant[aá]sticos|star wars|guerra nas estrelas|indiana jones|pirates of the caribbean|piratas do caribe|avengers|vingadores|captain america|capit[aã]o am[eé]rica|iron man|homem de ferro|thor|guardians of the galaxy|guardi[oõ]es da gal[aá]xia|spider[\s-]?man|homem[\s-]?aranha|batman|dark knight|cavaleiro das trevas|justice league|liga da justi[cç]a|x[\s-]?men|deadpool|john wick|matrix|mission[\s:]*impossible|miss[aã]o[\s:]*imposs[ií]vel|fast(?:\s*&|\s+and)?\s*furious|velozes e furiosos|jurassic\s+(?:park|world)|terminator|exterminador do futuro|alien|predator|predador|back to the future|de volta para o futuro|godfather|poderoso chef[aã]o|toy story|shrek|kung fu panda|how to train your dragon|como treinar o seu drag[aã]o|despicable me|meu malvado favorito|ice age|era do gelo|madagascar|dune|duna|mad max|james bond|007|hunger games|jogos vorazes|twilight|crep[uú]sculo|conjuring|invoca[cç][aã]o do mal|insidious|sobrenatural|saw|jogos mortais|scream|p[aâ]nico|rocky|creed|rambo|die hard|duro de matar|planet of the apes|planeta dos macacos|transformers|ghostbusters|ca[cç]a[\s-]?fantasmas|men in black|homens de preto|bourne|taken|busca implac[aá]vel|kill bill|chronicles of narnia|cr[oô]nicas de n[aá]rnia|maze runner|divergent|divergente|sonic the hedgehog|super mario|frozen|cars|carros|finding nemo|procurando nemo|monsters,?\s*inc\.?|monstros s\.?a\.?|incredibles|incr[ií]veis)(?:\s+\d+)?$/i;

const MOVIE_EDITION_NOISE_RE =
  /(?:extended\s+(?:edition|cut|version)|theatrical\s+(?:edition|cut|version)|director'?s\s+cut|special\s+edition|ultimate\s+(?:edition|cut)|collector'?s\s+edition|anniversary\s+edition|unrated|vers[aã]o\s+estendida|edi[cç][aã]o\s+estendida|4k\s+uhd)/i;

function isKnownFranchisePrefix(prefix: string): boolean {
  const clean = prefix
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’‘`]/g, '')
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(?:the|a|an|o|os|as|le|la|les|el|los|las)\s+/i, '');
  return clean.length >= 3 && FRANCHISE_MOVIE_PREFIX_RE.test(clean);
}

function collapseDuplicatedColonParts(parts: string[]): string[] {
  const out: string[] = [];
  for (const part of parts) {
    const prev = out[out.length - 1];
    if (prev && prev.toLowerCase() === part.toLowerCase()) continue;
    out.push(part);
  }
  return out;
}

const ORDINAL_SEASON_WORDS: Record<string, number> = {
  first: 1,
  second: 2,
  third: 3,
  fourth: 4,
  fifth: 5,
  sixth: 6,
  seventh: 7,
  eighth: 8,
  ninth: 9,
  tenth: 10,
  eleventh: 11,
  twelfth: 12,
  thirteenth: 13,
  fourteenth: 14,
  fifteenth: 15,
  sixteenth: 16,
  seventeenth: 17,
  eighteenth: 18,
  nineteenth: 19,
  twentieth: 20,
};

function parseImportOrdinalSeason(raw: string): number | null {
  const lower = raw.trim().toLowerCase();
  if (lower in ORDINAL_SEASON_WORDS) return ORDINAL_SEASON_WORDS[lower];
  const numeric = lower.replace(/(?:st|nd|rd|th)$/, '');
  const n = Number(numeric);
  return Number.isInteger(n) && n >= 1 && n <= 60 ? n : null;
}

const PRIME_COMPLETE_ORDINAL_SEASON_RE =
  /^(.{2,}?)\s*[-–—]\s*(.{2,}?)(?::\s*|\s+)(?:the\s+)?(?:complete\s+)?(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|thirteenth|fourteenth|fifteenth|sixteenth|seventeenth|eighteenth|nineteenth|twentieth|\d{1,2}(?:st|nd|rd|th)?)\s+season(?:\s*[-–—:]\s*(.+))?$/i;

const SHOW_COMPLETE_ORDINAL_SEASON_RE =
  /^(.{2,}?)(?::\s*|\s+)(?:the\s+)?complete\s+(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|thirteenth|fourteenth|fifteenth|sixteenth|seventeenth|eighteenth|nineteenth|twentieth|\d{1,2}(?:st|nd|rd|th)?)\s+season(?:\s*[-–—:]\s*(.+))?$/i;

const SHOW_DASH_SEASON_RE =
  /^(.{2,}?)\s*[-–—]+\s*(?:season|temporada|temp\.?)\s*(\d{1,2})(?:\s*[-–—:]\s*(.+))?$/i;

const PRIME_SPACED_EPISODE_SEASON_RE =
  /^(.+?)\s+[-–—]\s+(.+?)\s+(?:season|temporada)\s*(\d{1,2})(?:\s*[-–—:]\s*(.+))?$/i;

const PRIME_EPISODE_SEASON_RE =
  /^(.+?)\s*[-–—]\s*([^-–—:]+?)\s+(?:season|temporada)\s*(\d{1,2})(?:\s*[-–—:]\s*(.+))?$/i;

const SHOW_PLAIN_SEASON_RE =
  /^(.{2,}?)\s+(?:season|temporada)\s*(\d{1,2})(?:\s*[-–—:]\s*(.+))?$/i;

const EP_DASH_SHOW_RE =
  /^(?:ep(?:isode|is[oó]dio|\.)?)\s*(\d{1,3})\s*[-–—:]\s*(.{2,})$/i;

function splitNetflixCompoundTitle(rawTitle: string): {
  seriesTitle: string;
  season: number | null;
  episode: number | null;
  episodeTitle: string;
  hasSeasonMarker: boolean;
  twoPartPrefix: string | null;
} {
  const title = cleanText(rawTitle, 260);
  if (!title) {
    return {
      seriesTitle: '',
      season: null,
      episode: null,
      episodeTitle: '',
      hasSeasonMarker: false,
      twoPartPrefix: null,
    };
  }

  // Handle "Ep4 – The Rings of Power" / "Episode 2 - Show"
  const epDash = title.match(EP_DASH_SHOW_RE);
  if (epDash) {
    const epNum = Number(epDash[1]);
    const showPart = cleanText(epDash[2], 180);
    if (showPart.length >= 2 && Number.isInteger(epNum) && epNum >= 1 && epNum <= 2000) {
      return {
        seriesTitle: showPart,
        season: 1,
        episode: epNum,
        episodeTitle: `Episódio ${epNum}`,
        hasSeasonMarker: true,
        twoPartPrefix: null,
      };
    }
  }

  // Handle Prime Video "<Episode>-<Show>: The Complete Second Season"
  const completeOrdEp = title.match(PRIME_COMPLETE_ORDINAL_SEASON_RE);
  if (completeOrdEp) {
    const epPart = cleanText(completeOrdEp[1], 180);
    const showPart = cleanText(completeOrdEp[2], 180);
    const seasonNum = parseImportOrdinalSeason(completeOrdEp[3]);
    if (showPart.length >= 2 && epPart.length >= 2 && seasonNum !== null) {
      return {
        seriesTitle: showPart,
        season: seasonNum,
        episode: null,
        episodeTitle: cleanText(completeOrdEp[4] || epPart),
        hasSeasonMarker: true,
        twoPartPrefix: null,
      };
    }
  }

  const showCompleteOrd = title.match(SHOW_COMPLETE_ORDINAL_SEASON_RE);
  if (showCompleteOrd) {
    const showPart = cleanText(showCompleteOrd[1], 180);
    const seasonNum = parseImportOrdinalSeason(showCompleteOrd[2]);
    if (showPart.length >= 2 && seasonNum !== null) {
      return {
        seriesTitle: showPart,
        season: seasonNum,
        episode: null,
        episodeTitle: cleanText(showCompleteOrd[3] || 'Episódio'),
        hasSeasonMarker: true,
        twoPartPrefix: null,
      };
    }
  }

  // Handle "<Show> - Season <N> (- Episode)"
  const dashSeason = title.match(SHOW_DASH_SEASON_RE);
  if (dashSeason) {
    const showPart = cleanText(dashSeason[1], 180);
    const seasonNum = Number(dashSeason[2]);
    if (showPart.length >= 2 && Number.isInteger(seasonNum) && seasonNum >= 1 && seasonNum <= 60) {
      return {
        seriesTitle: showPart,
        season: seasonNum,
        episode: null,
        episodeTitle: cleanText(dashSeason[3] || 'Episódio'),
        hasSeasonMarker: true,
        twoPartPrefix: null,
      };
    }
  }

  // Handle "<Episode> - <Show-With-Hyphens> Season <N>"
  const spacedPv = title.match(PRIME_SPACED_EPISODE_SEASON_RE);
  if (spacedPv) {
    const epPart = cleanText(spacedPv[1], 180);
    const showPart = cleanText(spacedPv[2], 180);
    const seasonNum = Number(spacedPv[3]);
    if (showPart.length >= 2 && epPart.length >= 2 && Number.isInteger(seasonNum) && seasonNum >= 1 && seasonNum <= 60) {
      const isReverse = /^(?:complete|full|all)/i.test(showPart);
      return {
        seriesTitle: isReverse ? epPart : showPart,
        season: seasonNum,
        episode: null,
        episodeTitle: cleanText(spacedPv[4] || (isReverse ? 'Episódio' : epPart)),
        hasSeasonMarker: true,
        twoPartPrefix: null,
      };
    }
  }

  // Handle Prime Video episode strings like "The Fellowship of the Baby-My Wife and Kids Season 5"
  const pvEp = title.match(PRIME_EPISODE_SEASON_RE);
  if (pvEp) {
    const epPart = cleanText(pvEp[1], 180);
    const showPart = cleanText(pvEp[2], 180);
    const seasonNum = Number(pvEp[3]);
    if (showPart.length >= 2 && epPart.length >= 2 && Number.isInteger(seasonNum) && seasonNum >= 1 && seasonNum <= 60) {
      // If left side actually ends with nothing episode-like and matches "<Show> - Season <N>"
      if (/^(?:complete|full|all)/i.test(showPart)) {
        return {
          seriesTitle: epPart,
          season: seasonNum,
          episode: null,
          episodeTitle: cleanText(pvEp[4] || 'Episódio'),
          hasSeasonMarker: true,
          twoPartPrefix: null,
        };
      }
      return {
        seriesTitle: showPart,
        season: seasonNum,
        episode: null,
        episodeTitle: cleanText(pvEp[4] || epPart),
        hasSeasonMarker: true,
        twoPartPrefix: null,
      };
    }
  }

  // Handle "<Show> Season <N>" without dash separator
  const plainSeason = title.match(SHOW_PLAIN_SEASON_RE);
  if (plainSeason) {
    const showPart = cleanText(plainSeason[1], 180);
    const seasonNum = Number(plainSeason[2]);
    if (showPart.length >= 2 && Number.isInteger(seasonNum) && seasonNum >= 1 && seasonNum <= 60) {
      return {
        seriesTitle: showPart,
        season: seasonNum,
        episode: null,
        episodeTitle: cleanText(plainSeason[3] || 'Episódio'),
        hasSeasonMarker: true,
        twoPartPrefix: null,
      };
    }
  }

  // Handle explicit S01E02 anywhere in title
  const sxex = title.match(SXXEXX_RE);
  if (sxex && sxex.index !== undefined && sxex.index > 0) {
    const show = title.slice(0, sxex.index).replace(/[:\-–\s]+$/, '').trim();
    if (show) {
      return {
        seriesTitle: show,
        season: Number(sxex[1]),
        episode: Number(sxex[2]),
        episodeTitle: cleanText(sxex[3] || ''),
        hasSeasonMarker: true,
        twoPartPrefix: null,
      };
    }
  }

  const parts = collapseDuplicatedColonParts(
    title.split(/:\s+/).map((p) => p.trim()).filter(Boolean),
  );
  const normalizedJoined = parts.join(': ');

  if (parts.length >= 4) {
    // Handle live-action/subtitle + season marker: "ONE PIECE: A Série: Temporada 1: O amanhecer"
    const seasonInThird = parts[2].match(SEASON_PART_RE);
    const embeddedInThird = parts[2].match(/(?:season|temporada|temp\.?)\s*(\d+)/i);
    if (seasonInThird || embeddedInThird) {
      const seasonNum = seasonInThird?.[1]
        ? Number(seasonInThird[1])
        : embeddedInThird?.[1]
          ? Number(embeddedInThird[1])
          : 1;
      const epRaw = parts.slice(3).join(': ');
      const epMatch = epRaw.match(EPISODE_PREFIX_RE);
      return {
        seriesTitle: `${parts[0]}: ${parts[1]}`,
        season: seasonNum,
        episode: epMatch ? Number(epMatch[1]) : null,
        episodeTitle: epMatch ? cleanText(epMatch[2] || epRaw) : epRaw,
        hasSeasonMarker: true,
        twoPartPrefix: null,
      };
    }
  }

  if (parts.length >= 3) {
    const maybeSeason = parts[1];
    const seasonMatch = maybeSeason.match(SEASON_PART_RE);
    if (seasonMatch) {
      const seasonNum = seasonMatch[1] ? Number(seasonMatch[1]) : 1;
      const epRaw = parts.slice(2).join(': ');
      const epMatch = epRaw.match(EPISODE_PREFIX_RE);
      return {
        seriesTitle: parts[0],
        season: seasonNum,
        episode: epMatch ? Number(epMatch[1]) : null,
        episodeTitle: epMatch ? cleanText(epMatch[2] || epRaw) : epRaw,
        hasSeasonMarker: true,
        twoPartPrefix: null,
      };
    }
    // Handle "Dungeon Meshi: Episódio 1: Caldeirada/Torta" and "Canções da Noite: 1ª noite: o primeiro voo"
    const secondEpMatch = matchAnyEpisodePrefix(maybeSeason);
    if (secondEpMatch) {
      const epRest = parts.slice(2).join(': ');
      return {
        seriesTitle: parts[0],
        season: 1,
        episode: secondEpMatch.episode,
        episodeTitle: cleanText(secondEpMatch.title || epRest || maybeSeason),
        hasSeasonMarker: true,
        twoPartPrefix: null,
      };
    }
    // Check if the third part itself starts with "Episode N" or ordinal marker
    const thirdEpMatch = matchAnyEpisodePrefix(parts[2]);
    if (thirdEpMatch) {
      return {
        seriesTitle: parts[0],
        season: 1,
        episode: thirdEpMatch.episode,
        episodeTitle: cleanText(thirdEpMatch.title || parts[2]),
        hasSeasonMarker: true,
        twoPartPrefix: null,
      };
    }
    // Check if second part contains "Season N" or "Temporada N" embedded
    const embeddedSeason = maybeSeason.match(/(?:season|temporada|temp\.?)\s*(\d+)/i);
    if (embeddedSeason) {
      const epRaw = parts.slice(2).join(': ');
      const epMatch = epRaw.match(EPISODE_PREFIX_RE);
      return {
        seriesTitle: parts[0],
        season: Number(embeddedSeason[1]),
        episode: epMatch ? Number(epMatch[1]) : null,
        episodeTitle: epMatch ? cleanText(epMatch[2] || epRaw) : epRaw,
        hasSeasonMarker: true,
        twoPartPrefix: null,
      };
    }
    // Candidate multi-part prefix for repeated episode promotion (e.g. "Cyberpunk: Mercenários: <ep>", "Mushi-Shi: Next Passage: <ep>")
    const candidatePrefix = parts.slice(0, -1).join(': ');
    const lastPart = parts[parts.length - 1];
    return {
      seriesTitle: normalizedJoined,
      season: null,
      episode: null,
      episodeTitle: 'Filme',
      hasSeasonMarker: false,
      twoPartPrefix:
        SEQUEL_MOVIE_SUFFIX_RE.test(lastPart) ||
        MOVIE_EDITION_NOISE_RE.test(normalizedJoined) ||
        isKnownFranchisePrefix(parts[0]) ||
        isKnownFranchisePrefix(candidatePrefix)
          ? null
          : candidatePrefix,
    };
  }

  if (parts.length === 2) {
    const secondEpMatch = matchAnyEpisodePrefix(parts[1]);
    if (secondEpMatch) {
      return {
        seriesTitle: parts[0],
        season: 1,
        episode: secondEpMatch.episode,
        episodeTitle: cleanText(secondEpMatch.title || parts[1]),
        hasSeasonMarker: true,
        twoPartPrefix: null,
      };
    }
    // Could be either a movie with subtitle ("Dune: Part Two") or a single-season show ("Black Mirror: Nosedive")
    return {
      seriesTitle: normalizedJoined,
      season: null,
      episode: null,
      episodeTitle: 'Filme',
      hasSeasonMarker: false,
      twoPartPrefix:
        SEQUEL_MOVIE_SUFFIX_RE.test(parts[1]) ||
        MOVIE_EDITION_NOISE_RE.test(normalizedJoined) ||
        isKnownFranchisePrefix(parts[0])
          ? null
          : parts[0],
    };
  }

  return {
    seriesTitle: normalizedJoined || title,
    season: null,
    episode: null,
    episodeTitle: 'Filme',
    hasSeasonMarker: false,
    twoPartPrefix: null,
  };
}

function getField(row: Record<string, unknown>, keys: string[]): unknown {
  for (const key of keys) {
    if (key in row && row[key] !== undefined && row[key] !== null && String(row[key]).trim() !== '') {
      return row[key];
    }
  }
  return undefined;
}

function extractNormalizedObjectsFromJson(parsed: unknown): Record<string, unknown>[] {
  const candidates: unknown[] = [];
  if (Array.isArray(parsed)) {
    candidates.push(...parsed);
  } else if (parsed && typeof parsed === 'object') {
    const root = parsed as Record<string, unknown>;
    const arrayKeys = [
      'viewingActivity',
      'viewing_activity',
      'viewingHistory',
      'viewing_history',
      'watchHistory',
      'watch_history',
      'playEvents',
      'play_events',
      'history',
      'items',
      'entries',
      'records',
      'events',
      'data',
      'videos',
      'movies',
      'series',
    ];
    let found = false;
    for (const k of arrayKeys) {
      if (Array.isArray(root[k])) {
        candidates.push(...(root[k] as unknown[]));
        found = true;
        break;
      }
    }
    if (!found && root.data && typeof root.data === 'object') {
      const nested = root.data as Record<string, unknown>;
      for (const k of arrayKeys) {
        if (Array.isArray(nested[k])) {
          candidates.push(...(nested[k] as unknown[]));
          break;
        }
      }
    }
  }

  const out: Record<string, unknown>[] = [];
  for (const entry of candidates.slice(0, MAX_STREAMING_IMPORT_ROWS)) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const norm: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(entry as Record<string, unknown>)) {
      norm[normalizeHeader(k)] = v;
    }
    out.push(norm);
  }
  return out;
}

function inferDateOrder(rows: Record<string, unknown>[]): 'dmy' | 'mdy' {
  let dmyVotes = 0;
  let mdyVotes = 0;
  for (const r of rows.slice(0, 200)) {
    const raw = getField(r, [
      'date',
      'data',
      'start_time',
      'watched_at',
      'played_at',
      'playback_date',
      'date_watched',
      'last_watched',
      'timestamp',
      'viewed_at',
      'watch_date',
    ]);
    if (typeof raw !== 'string') continue;
    const m = raw.trim().match(/^(\d{1,2})[/-](\d{1,2})[/-]\d{2,4}/);
    if (!m) continue;
    const a = Number(m[1]);
    const b = Number(m[2]);
    if (a > 12 && b <= 12) dmyVotes++;
    else if (b > 12 && a <= 12) mdyVotes++;
  }
  return mdyVotes > dmyVotes ? 'mdy' : 'dmy';
}

function mapRawStreamingRow(
  row: Record<string, unknown>,
  platform: StreamingPlatformId,
  dateOrder: 'dmy' | 'mdy',
): { record: ParsedStreamingRecord; twoPartPrefix: string | null } | 'extra' | 'invalid' {
  const supplemental = cleanText(
    getField(row, ['supplemental_video_type', 'supplemental_type', 'video_subtype']),
    60,
  );
  const contentType = cleanText(
    getField(row, [
      'content_type',
      'program_type',
      'asset_type',
      'product_type',
      'video_type',
      'media_type',
      'entity_type',
      'type',
      'tipo',
      'categoria',
      'category',
      'kind',
    ]),
    60,
  );

  const rawTitle = cleanText(
    getField(row, ['title', 'titulo', 'name', 'nome', 'content_title', 'video_title', 'item_title']),
    260,
  );
  if (isExtraOrTrailer(supplemental, contentType, rawTitle)) {
    return 'extra';
  }
  const explicitSeries = cleanText(
    getField(row, [
      'series',
      'serie',
      'series_title',
      'series_name',
      'show',
      'show_name',
      'show_title',
      'program_title',
      'program_name',
      'franchise',
    ]),
    220,
  );
  const explicitEpisodeTitle = cleanText(
    getField(row, ['episode_title', 'episode_name', 'nome_episodio', 'ep_title', 'sub_title', 'subtitle']),
    220,
  );
  const rawEpisodeField = getField(row, ['episode', 'episodio', 'episode_number', 'ep', 'ep_number', 'numero_episodio']);
  const rawSeasonField = getField(row, ['season', 'temporada', 'season_number', 'season_no', 'temp']);
  const rawDate = getField(row, [
    'start_time',
    'playback_start_datetime',
    'playback_start_time',
    'viewing_date',
    'data_visualizacao',
    'watch_datetime',
    'start_date',
    'play_date',
    'stream_date',
    'first_played_at',
    'date',
    'data',
    'watched_at',
    'played_at',
    'playback_date',
    'date_watched',
    'last_watched',
    'viewed_at',
    'watch_date',
    'timestamp',
    'datetime',
    'created_at',
    'event_time',
  ]);
  const rawDuration = getField(row, [
    'duration',
    'duracao',
    'duration_ms',
    'watch_duration',
    'runtime',
    'length',
    'playback_duration',
  ]);
  const profileName =
    cleanText(
      getField(row, ['profile_name', 'profile', 'perfil', 'viewer_profile', 'account_profile']),
      80,
    ) || null;
  const rawId =
    cleanText(
      getField(row, ['id', 'content_id', 'asin', 'video_id', 'asset_id', 'media_id', 'imdb_id', 'tmdb_id']),
      80,
    ) || null;

  if (!rawTitle && !explicitSeries) {
    return 'invalid';
  }

  const parsedDate = parseFlexibleDateToIso(rawDate, dateOrder);
  const durationMs = parseDurationMs(rawDuration);

  // Explicit series/season/episode metadata takes priority
  const seasonFromCol = parsePositiveInt(rawSeasonField);
  let episodeFromCol = parsePositiveInt(rawEpisodeField);
  let epTitle = explicitEpisodeTitle;

  if (typeof rawEpisodeField === 'string' && rawEpisodeField.trim()) {
    const epStr = cleanText(rawEpisodeField, 180);
    const sx = epStr.match(SXXEXX_RE);
    if (sx) {
      episodeFromCol = Number(sx[2]);
      if (!epTitle && sx[3]) epTitle = cleanText(sx[3]);
    } else if (!episodeFromCol) {
      const m = epStr.match(EPISODE_PREFIX_RE);
      if (m) {
        episodeFromCol = Number(m[1]);
        if (!epTitle && m[2]) epTitle = cleanText(m[2]);
      } else if (!epTitle && !/^(filme|movie|film)$/i.test(epStr)) {
        epTitle = epStr;
      }
    }
  }

  const lowerType = contentType.toLowerCase();
  const explicitlyMovie =
    /^(movie|film|filme|feature|feature_film|feature film|longa)$/.test(lowerType) ||
    (typeof rawEpisodeField === 'string' && /^(movie|film|filme)$/i.test(rawEpisodeField.trim()));
  const explicitlySeries =
    /^(episode|series|show|tv|tv_show|tv show|tv_series|tv series|serie|série|episodio|episódio|season|miniseries|minisserie)$/.test(
      lowerType,
    );

  // Parse compound title even when explicitSeries is present so rows like
  // explicitSeries="Fringe", rawTitle="Fringe - Season 5" extract season=5 instead of falling back to movie/S1E1.
  const parsedCompound = rawTitle ? splitNetflixCompoundTitle(rawTitle) : null;
  const compound = !explicitSeries
    ? parsedCompound || {
        seriesTitle: '',
        season: null,
        episode: null,
        episodeTitle: '',
        hasSeasonMarker: false,
        twoPartPrefix: null,
      }
    : {
        seriesTitle: explicitSeries,
        season: seasonFromCol ?? (parsedCompound?.hasSeasonMarker ? parsedCompound.season : null),
        episode: episodeFromCol ?? (parsedCompound?.hasSeasonMarker ? parsedCompound.episode : null),
        episodeTitle:
          epTitle ||
          (parsedCompound?.hasSeasonMarker ? parsedCompound.episodeTitle : '') ||
          (rawTitle && rawTitle !== explicitSeries ? rawTitle : ''),
        hasSeasonMarker: Boolean(
          seasonFromCol != null ||
            episodeFromCol != null ||
            epTitle ||
            parsedCompound?.hasSeasonMarker,
        ),
        twoPartPrefix: null,
      };

  const finalSeason = seasonFromCol ?? compound.season;
  const finalEpisode = episodeFromCol ?? compound.episode;
  const finalSeriesTitle = (explicitSeries || compound.seriesTitle || rawTitle).trim();
  const hasEpisodeSignals =
    explicitlySeries ||
    compound.hasSeasonMarker ||
    finalSeason != null ||
    finalEpisode != null ||
    Boolean(explicitSeries && (explicitEpisodeTitle || (rawTitle && rawTitle !== explicitSeries)));

  const isMovie = explicitlyMovie || !hasEpisodeSignals;
  const finalEpTitle = isMovie
    ? 'Filme'
    : cleanText(epTitle || compound.episodeTitle || (explicitSeries && rawTitle !== explicitSeries ? rawTitle : '') || 'Episódio');

  return {
    record: {
      platform,
      seriesTitle: finalSeriesTitle,
      episodeTitle: finalEpTitle,
      season: isMovie ? 1 : finalSeason,
      episode: isMovie ? 1 : finalEpisode,
      date: parsedDate,
      durationMs,
      kind: isMovie ? 'movie' : 'series',
      profileName,
      rawId,
      hasStructuredEpisode: !isMovie && finalSeason != null && finalEpisode != null,
    },
    twoPartPrefix: isMovie && !explicitlyMovie ? compound.twoPartPrefix : null,
  };
}

export function parseStreamingHistoryFile(
  fileName: string,
  content: string,
  forcedPlatform?: StreamingPlatformId,
): StreamingImportPreview {
  const trimmed = content.trim();
  if (!trimmed) {
    throw new Error('O arquivo selecionado está vazio.');
  }

  const isJson =
    /\.json$/i.test(fileName) || trimmed.startsWith('[') || trimmed.startsWith('{');

  let rawObjects: Record<string, unknown>[] = [];
  let headers: string[] = [];

  if (isJson) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new Error('O arquivo JSON não pôde ser interpretado. Verifique se o conteúdo está válido.');
    }
    rawObjects = extractNormalizedObjectsFromJson(parsed);
    if (!rawObjects.length) {
      throw new Error('Nenhum registro de histórico reconhecível foi encontrado neste JSON.');
    }
    const headerSet = new Set<string>();
    for (const obj of rawObjects.slice(0, 50)) {
      for (const k of Object.keys(obj)) headerSet.add(k);
    }
    headers = [...headerSet];
  } else {
    const delimiter = detectDelimiter(trimmed);
    const matrix = parseDelimitedMatrix(trimmed, delimiter);
    if (matrix.length < 2) {
      throw new Error('O arquivo CSV precisa ter cabeçalho e ao menos uma linha de histórico.');
    }
    headers = matrix[0].map((c) => normalizeHeader(c));
    const hasRecognizableCol = headers.some((h) =>
      /(title|titulo|name|nome|series|serie|show|episode|episodio)/.test(h),
    );
    if (!hasRecognizableCol) {
      throw new Error(
        'Não encontramos colunas reconhecíveis (como Title/Título, Series/Série ou Episode/Episódio) no cabeçalho do CSV.',
      );
    }
    for (let i = 1; i < matrix.length && rawObjects.length < MAX_STREAMING_IMPORT_ROWS; i++) {
      const cols = matrix[i];
      const obj: Record<string, unknown> = {};
      for (let c = 0; c < headers.length; c++) {
        if (headers[c]) obj[headers[c]] = cols[c] ?? '';
      }
      rawObjects.push(obj);
    }
  }

  const sampleTitles = rawObjects
    .slice(0, 60)
    .map((o) =>
      String(
        getField(o, ['title', 'titulo', 'series', 'show_name', 'platform', 'service', 'brand']) || '',
      ),
    )
    .join(' ');

  const detectedPlatform =
    forcedPlatform || detectPlatformFromContext(fileName, headers, sampleTitles);
  const effectivePlatform: StreamingPlatformId =
    detectedPlatform === 'generic' ? 'netflix' : detectedPlatform;

  const dateOrder = inferDateOrder(rawObjects);
  const mappedEntries: Array<{ record: ParsedStreamingRecord; twoPartPrefix: string | null }> = [];
  let skippedExtrasCount = 0;
  let skippedInvalidCount = 0;

  for (const row of rawObjects) {
    const result = mapRawStreamingRow(row, effectivePlatform, dateOrder);
    if (result === 'extra') {
      skippedExtrasCount++;
    } else if (result === 'invalid') {
      skippedInvalidCount++;
    } else {
      mappedEntries.push(result);
    }
  }

  if (!mappedEntries.length) {
    throw new Error('Nenhum filme ou episódio válido foi encontrado após filtrar trailers e linhas vazias.');
  }

  // Promote repeated multi-part "Show: Episode Title" or "Show: Subtitle: Episode Title" entries
  // AND repeated Prime Video "<EpisodeName>-<ShowName>" entries (e.g., "Bad Day at Black Rock-Supernatural")
  const prefixCounts = new Map<string, Set<string>>();
  const primeSuffixCounts = new Map<string, Set<string>>();
  const primeBadTails = new Set([
    'man', 'men', 'boy', 'boys', 'girl', 'girls', 'war', 'day', 'out', 'off', 'up', 'in',
    'chi', 'ass', 'fi', 'ray', 'dl', 'hd', '4k', 'br', 'pt', 'us', 'uk', 'tv', 'air',
    'part', 'vol', 'cut', 'edition', 'version',
  ]);
  const primeBadPrefixes = new Set([
    'spider', 'x', 'iron', 'ant', 'bat', 'super', 'kick', 'sci', 'blu', 'web', 'step',
    'ex', 'co', 're', 'pre', 'non', 'sub', 'anti', 'semi', 'self', 'shang', 'pac', 'bi',
  ]);
  const extractPrimeDashCandidates = (raw: string) => {
    const out: Array<{ ep: string; show: string }> = [];
    const dashRe = /[-–—]/g;
    let m: RegExpExecArray | null;
    while ((m = dashRe.exec(raw)) !== null) {
      const left = raw.slice(0, m.index).trim();
      const right = raw.slice(m.index + 1).trim();
      if (left.length < 3 || right.length < 4) continue;
      if (primeBadPrefixes.has(left.toLowerCase()) || primeBadTails.has(right.toLowerCase())) continue;
      if (SEQUEL_MOVIE_SUFFIX_RE.test(right)) continue;
      const showClean = right.replace(/\s*\(\d{4}\)\s*$/, '').trim();
      if (showClean.length < 4 || primeBadTails.has(showClean.toLowerCase())) continue;
      out.push({ ep: left, show: showClean });
    }
    return out;
  };

  for (const entry of mappedEntries) {
    if (entry.twoPartPrefix) {
      const key = entry.twoPartPrefix.toLowerCase();
      const set = prefixCounts.get(key) || new Set<string>();
      set.add(entry.record.seriesTitle.toLowerCase());
      prefixCounts.set(key, set);
    }
    if (
      effectivePlatform === 'primevideo' &&
      entry.record.kind === 'movie' &&
      /[-–—]/.test(entry.record.seriesTitle)
    ) {
      const fullLower = entry.record.seriesTitle.toLowerCase();
      for (const c of extractPrimeDashCandidates(entry.record.seriesTitle)) {
        const set = primeSuffixCounts.get(c.show.toLowerCase()) || new Set<string>();
        set.add(fullLower);
        primeSuffixCounts.set(c.show.toLowerCase(), set);
      }
    }
  }

  const records = mappedEntries.map(({ record, twoPartPrefix }) => {
    if (
      effectivePlatform === 'primevideo' &&
      record.kind === 'movie' &&
      /[-–—]/.test(record.seriesTitle)
    ) {
      const matched = extractPrimeDashCandidates(record.seriesTitle)
        .filter((c) => (primeSuffixCounts.get(c.show.toLowerCase())?.size ?? 0) >= 2)
        .sort((a, b) => b.show.length - a.show.length)[0];
      if (matched) {
        return {
          ...record,
          seriesTitle: matched.show,
          episodeTitle: matched.ep || 'Episódio',
          season: 1,
          episode: null,
          kind: 'series' as const,
          hasStructuredEpisode: false,
        };
      }
    }
    if (twoPartPrefix) {
      const variants = prefixCounts.get(twoPartPrefix.toLowerCase());
      if (variants && variants.size >= 2) {
        const suffix = record.seriesTitle.slice(twoPartPrefix.length).replace(/^:\s*/, '').trim();
        return {
          ...record,
          seriesTitle: twoPartPrefix,
          episodeTitle: suffix || 'Episódio',
          season: 1,
          episode: null,
          kind: 'series' as const,
          hasStructuredEpisode: false,
        };
      }
    }
    return record;
  });

  const profileSet = new Set<string>();
  const uniqueSeries = new Set<string>();
  let seriesEpisodeCount = 0;
  let movieCount = 0;

  for (const r of records) {
    if (r.profileName) profileSet.add(r.profileName);
    if (r.kind === 'movie') {
      movieCount++;
    } else {
      seriesEpisodeCount++;
      uniqueSeries.add(r.seriesTitle.toLowerCase());
    }
  }

  const warnings: string[] = [];
  if (rawObjects.length >= MAX_STREAMING_IMPORT_ROWS) {
    warnings.push(`Apenas os primeiros ${MAX_STREAMING_IMPORT_ROWS.toLocaleString('pt-BR')} registros foram carregados.`);
  }
  if (detectedPlatform === 'generic' && !forcedPlatform) {
    warnings.push('Plataforma não identificada automaticamente pelo cabeçalho — confirme abaixo antes de importar.');
  }

  return {
    detectedPlatform,
    format: isJson ? 'json' : 'csv',
    fileName,
    records,
    profiles: [...profileSet].sort((a, b) => a.localeCompare(b, 'pt-BR')),
    skippedExtrasCount,
    skippedInvalidCount,
    seriesEpisodeCount,
    uniqueSeriesCount: uniqueSeries.size,
    movieCount,
    warnings,
  };
}

export function convertStreamingRecordsToWatchRows(
  records: ParsedStreamingRecord[],
  platform: StreamingPlatformId,
  selectedProfiles: string[] | null = null,
): Record<string, unknown>[] {
  const meta = STREAMING_PLATFORMS[platform];
  const profileFilter =
    selectedProfiles && selectedProfiles.length > 0 ? new Set(selectedProfiles) : null;

  const filtered = profileFilter
    ? records.filter((r) => !r.profileName || profileFilter.has(r.profileName))
    : records;

  // Deduplicate deterministic IDs within the batch while keeping chronological stability.
  // Append an ordinal suffix ONLY when multiple distinct records collide on a generic
  // fallback episode slug (e.g. "episodio", "ep", "temporada-1") on the same day,
  // preserving deterministic IDs for all SxxExx and unique-title episodes.
  const GENERIC_EP_SLUG_RE =
    /^(?:ep|episodio|episode|temporada-\d+|season-\d+|temp-\d+|parte-\d+|part-\d+|vol-\d+)$/i;
  const byId = new Map<string, Record<string, unknown>>();
  const genericCollisionCounts = new Map<string, number>();

  for (const r of filtered) {
    const seriesSlug = slugifyIdPart(r.seriesTitle) || 'titulo';
    const isMovie = r.kind === 'movie';
    const dayKey = r.date ? r.date.slice(0, 10) : 'nodate';

    let eventId: string;
    let isGenericFallbackKey = false;
    if (isMovie) {
      eventId = r.rawId
        ? `${meta.idPrefix}movie:${slugifyIdPart(r.rawId) || seriesSlug}`
        : `${meta.idPrefix}movie:${seriesSlug}`;
    } else if (r.season != null && r.episode != null) {
      eventId = `${meta.idPrefix}${seriesSlug}:s${r.season}e${r.episode}`;
    } else {
      const epSlug = slugifyIdPart(r.episodeTitle) || 'ep';
      if (r.rawId) {
        eventId = `${meta.idPrefix}${seriesSlug}:${slugifyIdPart(r.rawId) || epSlug}`;
      } else {
        eventId = `${meta.idPrefix}${seriesSlug}:${epSlug}:${dayKey}`;
        isGenericFallbackKey = GENERIC_EP_SLUG_RE.test(epSlug);
      }
    }

    if (isGenericFallbackKey) {
      const prevCount = genericCollisionCounts.get(eventId) ?? 0;
      const nextCount = prevCount + 1;
      genericCollisionCounts.set(eventId, nextCount);
      if (nextCount >= 2) {
        eventId = `${eventId}:${nextCount}`;
      }
    }

    const row: Record<string, unknown> = {
      id: eventId,
      episode_id: eventId,
      series_id: isMovie ? `${meta.moviePrefix}${seriesSlug}` : `${meta.seriesPrefix}${seriesSlug}`,
      series: r.seriesTitle,
      season: isMovie ? 1 : r.season,
      episode: isMovie ? 1 : r.episode,
      title: isMovie ? 'Filme' : r.episodeTitle,
      date: r.date,
      duration_ms: r.durationMs,
      completed: true,
      provider: platform,
      metadata: isMovie || r.hasStructuredEpisode,
      media_kind: isMovie ? 'movie' : 'series',
      jellyfin_library: meta.label,
    };

    const existing = byId.get(eventId);
    if (!existing) {
      byId.set(eventId, row);
    } else {
      // Prefer newer watch date and preserve duration when available
      const prevTs = typeof existing.date === 'string' ? Date.parse(existing.date) : 0;
      const nextTs = r.date ? Date.parse(r.date) : 0;
      byId.set(eventId, {
        ...existing,
        ...(nextTs >= prevTs && r.date ? { date: r.date } : {}),
        ...(existing.duration_ms == null && r.durationMs != null ? { duration_ms: r.durationMs } : {}),
      });
    }
  }

  return [...byId.values()];
}
