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

function parseCsvMatrix(text: string): string[][] {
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
    } else if (ch === ',') {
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
  return rows;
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

export function parseLetterboxdCsvFiles(
  files: Array<{ name: string; content: string }>,
): LetterboxdImportPreview {
  const byKey = new Map<string, LetterboxdRecord>();
  const warnings: string[] = [];
  const filesProcessed: string[] = [];

  for (const file of files) {
    const matrix = parseCsvMatrix(file.content || '');
    if (matrix.length < 2) {
      warnings.push(`Arquivo "${file.name}" vazio ou sem linhas de dados.`);
      continue;
    }

    const headers = matrix[0].map(normalizeHeader);
    const idxName = headers.indexOf('name');
    const idxYear = headers.indexOf('year');
    const idxDate = headers.indexOf('date');
    const idxWatchedDate = headers.indexOf('watched_date');
    const idxUri = headers.indexOf('letterboxd_uri');
    const idxRating = headers.indexOf('rating');
    const idxRewatch = headers.indexOf('rewatch');
    const idxTags = headers.indexOf('tags');
    const idxReview = headers.indexOf('review');

    if (idxName === -1) {
      warnings.push(`Arquivo "${file.name}" não possui a coluna "Name" esperada do Letterboxd.`);
      continue;
    }

    filesProcessed.push(file.name);
    for (let i = 1; i < matrix.length; i++) {
      const cols = matrix[i];
      const title = String(cols[idxName] || '').trim().slice(0, 220);
      if (!title) continue;

      const yearRaw = idxYear !== -1 ? Number(cols[idxYear]) : NaN;
      const year =
        Number.isInteger(yearRaw) && yearRaw >= 1888 && yearRaw <= 2100 ? yearRaw : null;

      const dateRaw =
        (idxWatchedDate !== -1 && cols[idxWatchedDate]) ||
        (idxDate !== -1 && cols[idxDate]) ||
        '';
      const watchedDate = toIsoDate(dateRaw);

      const ratingRaw = idxRating !== -1 ? Number(String(cols[idxRating] || '').replace(',', '.')) : NaN;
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

      const rawReview = idxReview !== -1 ? String(cols[idxReview] || '').trim() : '';
      const containsSpoilers =
        tags.some((t) => /spoiler/i.test(t)) || /\[spoiler\]/i.test(rawReview);
      const reviewBody = rawReview.slice(0, 4000);
      const letterboxdUri = idxUri !== -1 ? sanitizeLetterboxdUri(cols[idxUri]) : null;
      const kind = inferLetterboxdKind(tags, title);

      const key = `${slugify(title)}:${year ?? 'na'}`;
      const existing = byKey.get(key);
      if (!existing) {
        byKey.set(key, {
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
      } else {
        // Merge richest data across watched.csv, ratings.csv, diary.csv, reviews.csv
        byKey.set(key, {
          ...existing,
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
          letterboxdUri: existing.letterboxdUri || letterboxdUri,
          kind: existing.kind === 'series' || kind === 'series' ? 'series' : 'movie',
        });
      }
    }
  }

  const records = [...byKey.values()].sort((a, b) =>
    String(b.watchedDate || '').localeCompare(String(a.watchedDate || '')),
  );

  return {
    filesProcessed,
    records,
    watchedCount: records.length,
    ratedCount: records.filter((r) => r.score100 !== null).length,
    reviewTextCount: records.filter((r) => r.reviewBody.length > 0).length,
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
