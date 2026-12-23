import type { AtlasReview, ReviewCategory } from '@/src/types/atlas';

export interface LetterboxdRecord {
  title: string;
  year: number | null;
  watchedDate: string | null;
  ratingHalfStars: number | null;
  score100: number | null;
  reviewTitle: string;
  reviewBody: string;
  containsSpoilers: boolean;
  rewatch: boolean;
  tags: string[];
  letterboxdUri: string | null;
  kind: 'movie' | 'series';
  sourceFile: string;
}

export interface LetterboxdImportPreview {
  filesProcessed: string[];
  records: LetterboxdRecord[];
  watchedCount: number;
  ratedCount: number;
  reviewTextCount: number;
  seriesCount: number;
  movieCount: number;
  warnings: string[];
}

function slugify(raw: string): string {
  return String(raw || '')
    .replace(/['’‘]/g, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 72);
}

function normalizeHeader(raw: string): string {
  return String(raw || '')
    .replace(/^\uFEFF/, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function sanitizeLetterboxdUri(raw: unknown): string | null {
  const s = String(raw || '').trim();
  if (!s) return null;
  try {
    const parsed = new URL(s);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    const host = parsed.hostname.toLowerCase();
    if (host === 'letterboxd.com' || host.endsWith('.letterboxd.com') || host === 'boxd.it') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function detectCsvDelimiter(text: string): ',' | ';' | '\t' {
  const firstLine = text.replace(/^\uFEFF/, '').split(/\r?\n/, 1)[0] || '';
  let inQuotes = false;
  let commas = 0;
  let semicolons = 0;
  let tabs = 0;
  for (let i = 0; i < firstLine.length; i++) {
    const ch = firstLine[i];
    if (ch === '"') {
      if (inQuotes && firstLine[i + 1] === '"') i++;
      else inQuotes = !inQuotes;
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

function findHeaderIndex(headers: string[], candidates: string[]): number {
  for (const name of candidates) {
    const idx = headers.indexOf(name);
    if (idx !== -1) return idx;
  }
  return -1;
}

function cleanReviewText(raw: string): string {
  return String(raw || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>\s*<p[^>]*>/gi, '\n\n')
    .replace(/<\/?(?:p|div)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, 4000);
}

function parseCsvMatrix(text: string): { rows: string[][]; recoveredUnclosedQuote: boolean } {
  const clean = text.replace(/^\uFEFF/, '');
  const delimiter = detectCsvDelimiter(clean);

  const parseStrict = (input: string): { rows: string[][]; unclosedQuote: boolean } => {
    const rows: string[][] = [];
    let row: string[] = [];
    let field = '';
    let inQuotes = false;

    for (let i = 0; i < input.length; i++) {
      const ch = input[i];
      if (inQuotes) {
        if (ch === '"') {
          if (input[i + 1] === '"') {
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
        if (input[i + 1] === '\n') i++;
        row.push(field);
        if (row.some((c) => c.trim() !== '')) rows.push(row);
        row = [];
        field = '';
      } else if (ch === '\n') {
        row.push(field);
        if (row.some((c) => c.trim() !== '')) rows.push(row);
        row = [];
        field = '';
      } else {
        field += ch;
      }
    }
    if (field.length > 0 || row.length > 0) {
      row.push(field);
      if (row.some((c) => c.trim() !== '')) rows.push(row);
    }
    return { rows, unclosedQuote: inQuotes };
  };

  const strict = parseStrict(clean);
  if (!strict.unclosedQuote) {
    return { rows: strict.rows, recoveredUnclosedQuote: false };
  }

  // Fallback recovery when a stray unescaped double quote traps strict RFC-4180 parsing.
  // Flush the broken quote whenever a newline starts a new ISO-dated Letterboxd record.
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  const isoRowStartRe = /^"?\d{4}-\d{2}-\d{2}"?\s*[,;\t]/;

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
        continue;
      }
      if ((ch === '\n' || ch === '\r') && isoRowStartRe.test(clean.slice(i + (ch === '\r' && clean[i + 1] === '\n' ? 2 : 1), i + 18))) {
        if (ch === '\r' && clean[i + 1] === '\n') i++;
        inQuotes = false;
        row.push(field);
        if (row.some((c) => c.trim() !== '')) rows.push(row);
        row = [];
        field = '';
        continue;
      }
      field += ch;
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
    } else if (ch === '\n') {
      row.push(field);
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.some((c) => c.trim() !== '')) rows.push(row);
  }
  return { rows, recoveredUnclosedQuote: true };
}

function toIsoDate(raw: unknown): string | null {
  const s = String(raw || '').trim();
  if (!s) return null;
  const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (iso) {
    const d = new Date(Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]), 12, 0, 0));
    if (Number.isFinite(d.getTime())) return d.toISOString();
  }
  const d = new Date(s);
  return Number.isFinite(d.getTime()) ? d.toISOString() : null;
}

export function inferLetterboxdKind(tags: string[], title: string): 'movie' | 'series' {
  const lowerTags = tags.map((t) => t.toLowerCase());
  if (
    lowerTags.some((t) =>
      /\b(tv|series|serie|séries|miniseries|mini-series|limited series|season|temporada)\b/.test(t),
    )
  ) {
    return 'series';
  }
  if (/\b(miniseries|limited series|season\s+\d+|temporada\s+\d+)\b/i.test(title)) {
    return 'series';
  }
  return 'movie';
}

function isIgnoredLetterboxdAuxFile(fileName: string, headers: string[]): boolean {
  const n = String(fileName || '').replace(/\\/g, '/').toLowerCase();
  if (
    /(?:^|\/)(?:watchlist|profile|comments)(?:\.csv)?$/.test(n) ||
    /(?:^|\/)(?:likes|lists|deleted|orphaned)\//.test(n) ||
    /\b(?:watchlist|profile)\b/.test(n)
  ) {
    return true;
  }
  const hSet = new Set(headers);
  // Skip curated list CSVs (`Position,Name,Year,URL,Description`) and profile/comments metadata files
  if (hSet.has('position') && (hSet.has('description') || hSet.has('url')) && !hSet.has('rating') && !hSet.has('review')) {
    return true;
  }
  if (hSet.has('date_joined') || hSet.has('favorite_films')) {
    return true;
  }
  if ((hSet.has('comment') || hSet.has('comments')) && hSet.has('content') && !hSet.has('name')) {
    return true;
  }
  return false;
}

export function parseLetterboxdCsvFiles(
  files: Array<{ name: string; content: string }>,
): LetterboxdImportPreview {
  const byKey = new Map<string, LetterboxdRecord>();
  const keyByUri = new Map<string, string>();
  const keyBySlug = new Map<string, string>();
  const warnings: string[] = [];
  const filesProcessed: string[] = [];
  let sawReviewColumn = false;
  let skippedAuxCount = 0;

  // Sort so files with reviews/diary/ratings merge deterministically
  const orderedFiles = [...files].sort((a, b) => {
    const rank = (name: string) => {
      const n = name.toLowerCase();
      if (n.includes('watched')) return 0;
      if (n.includes('rating')) return 1;
      if (n.includes('diary')) return 2;
      if (n.includes('review')) return 3;
      return 4;
    };
    return rank(a.name) - rank(b.name);
  });

  for (const file of orderedFiles) {
    const rawName = String(file.name || '').replace(/\\/g, '/').toLowerCase();
    if (
      /(?:^|\/)(?:watchlist|profile|comments)(?:\.csv)?$/.test(rawName) ||
      /(?:^|\/)(?:likes|lists|deleted|orphaned)\//.test(rawName) ||
      /\b(?:watchlist|profile)\b/.test(rawName)
    ) {
      skippedAuxCount++;
      continue;
    }

    const rawContent = file.content || '';
    const { rows: matrix, recoveredUnclosedQuote } = parseCsvMatrix(rawContent);
    if (recoveredUnclosedQuote) {
      warnings.push(
        `Arquivo "${file.name}" continha aspas sem fechamento; aplicamos recuperação automática das linhas.`,
      );
    }
    if (matrix.length === 0) {
      warnings.push(`Arquivo "${file.name}" está totalmente vazio (0 bytes ou apenas espaços).`);
      continue;
    }

    const headers = matrix[0].map(normalizeHeader);
    if (isIgnoredLetterboxdAuxFile(file.name, headers)) {
      skippedAuxCount++;
      continue;
    }

    const idxName = findHeaderIndex(headers, ['name', 'title', 'titulo', 'film', 'filme']);
    const idxYear = findHeaderIndex(headers, ['year', 'ano', 'release_year']);
    const idxDate = findHeaderIndex(headers, ['date', 'data', 'review_date', 'rated_date']);
    const idxWatchedDate = findHeaderIndex(headers, ['watched_date', 'watch_date', 'data_assistido']);
    const idxUri = findHeaderIndex(headers, ['letterboxd_uri', 'uri', 'url', 'link']);
    const idxRating = findHeaderIndex(headers, ['rating', 'nota', 'score']);
    const idxRewatch = findHeaderIndex(headers, ['rewatch', 'revisto']);
    const idxTags = findHeaderIndex(headers, ['tags', 'tag']);
    const idxReview = findHeaderIndex(headers, [
      'review',
      'review_text',
      'reviews',
      'comment',
      'comments',
      'body',
      'text',
      'critica',
      'resenha',
      'analise',
    ]);

    if (idxReview !== -1) sawReviewColumn = true;

    if (matrix.length < 2) {
      if (idxReview !== -1) {
        warnings.push(
          `Arquivo "${file.name}" contém apenas o cabeçalho (0 críticas escritas dentro do arquivo exportado pelo Letterboxd).`,
        );
      } else {
        warnings.push(`Arquivo "${file.name}" vazio ou sem linhas de dados.`);
      }
      continue;
    }

    if (idxName === -1) {
      warnings.push(`Arquivo "${file.name}" não possui a coluna "Name" esperada do Letterboxd.`);
      continue;
    }
    if (idxReview !== -1) sawReviewColumn = true;

    filesProcessed.push(file.name);
    for (let i = 1; i < matrix.length; i++) {
      const cols = matrix[i];
      const title = String(cols[idxName] || '').trim().slice(0, 220);
      if (!title) continue;

      const yearParsed = idxYear !== -1 ? Number(String(cols[idxYear] || '').trim()) : NaN;
      const yearNum = Number.isFinite(yearParsed) ? Math.trunc(yearParsed) : NaN;
      const year =
        Number.isInteger(yearNum) && yearNum >= 1888 && yearNum <= 2100 ? yearNum : null;

      const dateRaw =
        (idxWatchedDate !== -1 && cols[idxWatchedDate]) ||
        (idxDate !== -1 && cols[idxDate]) ||
        '';
      const watchedDate = toIsoDate(dateRaw);

      const ratingRaw =
        idxRating !== -1 ? Number(String(cols[idxRating] || '').replace(',', '.').trim()) : NaN;
      const ratingHalfStars =
        Number.isFinite(ratingRaw) && ratingRaw >= 0.5 && ratingRaw <= 5
          ? Math.round(ratingRaw * 2) / 2
          : null;
      const score100 = ratingHalfStars !== null ? Math.round(ratingHalfStars * 20) : null;

      const rewatch =
        idxRewatch !== -1 && /^(yes|true|1|sim)$/i.test(String(cols[idxRewatch] || '').trim());

      const rawTags = idxTags !== -1 ? String(cols[idxTags] || '') : '';
      const tags = rawTags
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean)
        .slice(0, 20);

      const reviewBody = idxReview !== -1 ? cleanReviewText(cols[idxReview] || '') : '';
      const containsSpoilers =
        tags.some((t) => /spoiler/i.test(t)) || /\[spoiler\]/i.test(reviewBody);
      const letterboxdUri = idxUri !== -1 ? sanitizeLetterboxdUri(cols[idxUri]) : null;
      const kind = inferLetterboxdKind(tags, title);

      const titleSlug = slugify(title);
      const exactKey = `${titleSlug}:${year ?? 'na'}`;
      const uriMatchKey = letterboxdUri ? keyByUri.get(letterboxdUri.toLowerCase()) : undefined;
      const slugFallbackKey = keyBySlug.get(titleSlug);
      let resolvedKey = exactKey;
      if (byKey.has(exactKey)) {
        resolvedKey = exactKey;
      } else if (uriMatchKey && byKey.has(uriMatchKey)) {
        resolvedKey = uriMatchKey;
      } else if (slugFallbackKey && byKey.has(slugFallbackKey)) {
        const cand = byKey.get(slugFallbackKey)!;
        if (cand.year === null || year === null || Math.abs(cand.year - year) <= 1) {
          resolvedKey = slugFallbackKey;
        }
      }

      const existing = byKey.get(resolvedKey);
      if (!existing) {
        byKey.set(resolvedKey, {
          title,
          year,
          watchedDate,
          ratingHalfStars,
          score100,
          reviewTitle: '',
          reviewBody,
          containsSpoilers,
          rewatch,
          tags,
          letterboxdUri,
          kind,
          sourceFile: file.name,
        });
        if (letterboxdUri) keyByUri.set(letterboxdUri.toLowerCase(), resolvedKey);
        if (titleSlug) keyBySlug.set(titleSlug, resolvedKey);
      } else {
        // Merge richest data across watched.csv, ratings.csv, diary.csv, reviews.csv
        const mergedUri =
          // Prefer review/film specific URI over generic short link if existing lacks one
          (existing.reviewBody && existing.letterboxdUri) || !letterboxdUri
            ? existing.letterboxdUri || letterboxdUri
            : reviewBody.length > existing.reviewBody.length
              ? letterboxdUri
              : existing.letterboxdUri;
        byKey.set(resolvedKey, {
          ...existing,
          year: existing.year ?? year,
          watchedDate:
            watchedDate && (!existing.watchedDate || watchedDate > existing.watchedDate)
              ? watchedDate
              : existing.watchedDate,
          ratingHalfStars: ratingHalfStars ?? existing.ratingHalfStars,
          score100: score100 ?? existing.score100,
          reviewBody: reviewBody.length > existing.reviewBody.length ? reviewBody : existing.reviewBody,
          containsSpoilers: existing.containsSpoilers || containsSpoilers,
          rewatch: existing.rewatch || rewatch,
          tags: [...new Set([...existing.tags, ...tags])].slice(0, 20),
          letterboxdUri: mergedUri,
          kind: existing.kind === 'series' || kind === 'series' ? 'series' : 'movie',
          sourceFile: reviewBody.length > existing.reviewBody.length ? file.name : existing.sourceFile,
        });
        if (mergedUri) keyByUri.set(mergedUri.toLowerCase(), resolvedKey);
        if (titleSlug && !keyBySlug.has(titleSlug)) keyBySlug.set(titleSlug, resolvedKey);
      }
    }
  }

  const records = [...byKey.values()].sort((a, b) =>
    String(b.watchedDate || '').localeCompare(String(a.watchedDate || '')),
  );
  const reviewTextCount = records.filter((r) => r.reviewBody.length > 0).length;

  if (filesProcessed.length > 0 && !sawReviewColumn) {
    warnings.push(
      'Nenhum arquivo com a coluna "Review" foi encontrado. Para importar os textos das críticas, inclua também o arquivo reviews.csv do pacote exportado pelo Letterboxd.',
    );
  } else if (filesProcessed.length === 0 && skippedAuxCount > 0) {
    warnings.push(
      'Apenas arquivos auxiliares (watchlist, profile, comments, lists ou likes) foram enviados; inclua watched.csv, ratings.csv, diary.csv ou reviews.csv para migrar filmes e críticas.',
    );
  }

  return {
    filesProcessed,
    records,
    watchedCount: records.length,
    ratedCount: records.filter((r) => r.score100 !== null).length,
    reviewTextCount,
    seriesCount: records.filter((r) => r.kind === 'series').length,
    movieCount: records.filter((r) => r.kind === 'movie').length,
    warnings,
  };
}

export function buildLetterboxdMediaKey(record: Pick<LetterboxdRecord, 'title' | 'year' | 'kind'>): string {
  const base = slugify(record.title) || 'obra';
  const y = record.year ? `-${record.year}` : '';
  return `${record.kind}:lb:${base}${y}`;
}

export function convertLetterboxdRecordsToWatchRows(
  records: LetterboxdRecord[],
): Array<Record<string, unknown>> {
  return records.map((r) => {
    const slug = `${slugify(r.title) || 'obra'}${r.year ? `-${r.year}` : ''}`;
    const seriesId = r.kind === 'series' ? `lb-series:${slug}` : `lb-movie:${slug}`;
    const titleLabel = r.year ? `${r.title} (${r.year})` : r.title;
    const eventId = `lb:${slug}`;
    return {
      id: eventId,
      episode_id: eventId,
      series_id: seriesId,
      series: titleLabel,
      season: 1,
      episode: 1,
      title: r.kind === 'series' ? 'Série' : 'Filme',
      date: r.watchedDate,
      completed: true,
      provider: 'letterboxd',
      metadata: true,
      media_kind: r.kind,
      production_year: r.year,
      community_rating: r.ratingHalfStars !== null ? r.ratingHalfStars * 2 : null,
      ...(r.letterboxdUri ? { series_url: r.letterboxdUri } : {}),
      ...(r.reviewBody ? { overview: r.reviewBody.slice(0, 600) } : {}),
    };
  });
}

export function convertLetterboxdRecordsToReviews(
  records: LetterboxdRecord[],
): Array<{
  mediaKey: string;
  category: ReviewCategory;
  mediaTitle: string;
  mediaYear: number | null;
  score: number;
  title: string;
  body: string;
  ratingOnly: boolean;
  containsSpoilers: boolean;
  source: 'letterboxd';
  sourceUrl: string | null;
  createdAt: string | null;
}> {
  const out: Array<{
    mediaKey: string;
    category: ReviewCategory;
    mediaTitle: string;
    mediaYear: number | null;
    score: number;
    title: string;
    body: string;
    ratingOnly: boolean;
    containsSpoilers: boolean;
    source: 'letterboxd';
    sourceUrl: string | null;
    createdAt: string | null;
  }> = [];

  for (const r of records) {
    if (r.score100 === null && !r.reviewBody) continue;
    const hasText = r.reviewBody.trim().length > 0;
    out.push({
      mediaKey: buildLetterboxdMediaKey(r),
      category: r.kind,
      mediaTitle: r.title,
      mediaYear: r.year,
      score: r.score100 ?? 70,
      title: r.reviewTitle || '',
      body: hasText ? r.reviewBody : '',
      ratingOnly: !hasText,
      containsSpoilers: r.containsSpoilers,
      source: 'letterboxd',
      sourceUrl: r.letterboxdUri,
      createdAt: r.watchedDate,
    });
  }
  return out;
}

export type LetterboxdReviewDraft = Omit<
  AtlasReview,
  'id' | 'authorUserId' | 'authorName' | 'authorRole' | 'likes' | 'dislikes' | 'comments' | 'updatedAt'
>;
