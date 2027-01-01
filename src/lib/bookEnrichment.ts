import {
  decodeEscapedText,
  normalizeAuthorName,
  normBookKey,
  parseBookIsbn,
  parseBookYear,
  sanitizeBookPages,
  type BookEnrichmentSource,
  type BookEntry,
} from './books';
import {
  getMemoryEnrichmentEntry,
  hasIndexedDB,
  idbHydrateAllEnrichment,
  idbReadEnrichmentEntry,
  idbWriteEnrichmentEntry,
  setMemoryEnrichmentEntry,
} from './booksIdb';

export interface BookEnrichedMetadata {
  title?: string;
  author?: string;
  illustrator?: string | null;
  coverUrl?: string | null;
  synopsis?: string | null;
  isbn?: string | null;
  year?: number | null;
  pages?: number | null;
  publisher?: string | null;
  language?: string | null;
  tags?: string[];
  googleBooksId?: string | null;
  openLibraryKey?: string | null;
  sources: BookEnrichmentSource[];
  fetchedAt: number;
}

interface CacheRecord {
  data: BookEnrichedMetadata | null;
  expiresAt: number;
}

export const BOOK_ENRICHMENT_CACHE_KEY = 'atlas-book-enrichment-cache-v1';
const CACHE_HIT_TTL_MS = 14 * 24 * 60 * 60 * 1000;
const CACHE_MISS_TTL_MS = 24 * 60 * 60 * 1000;

const inFlightRequests = new Map<string, Promise<BookEnrichedMetadata | null>>();
let enrichmentQueueTail: Promise<void> = Promise.resolve();
let legacyMigrated = false;

export function getGoogleBooksApiKey(): string {
  try {
    const env = (import.meta as { env?: Record<string, string | undefined> }).env;
    const key = env?.VITE_GOOGLE_BOOKS_API_KEY;
    return typeof key === 'string' ? key.trim() : '';
  } catch {
    return '';
  }
}

function getStorage(): Storage | null {
  try {
    if (typeof localStorage !== 'undefined') return localStorage;
    if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
  } catch {
    return null;
  }
  return null;
}

export function buildBookEnrichmentCacheKey(input: {
  title: string;
  author?: string | null;
  isbn?: string | null;
}): string {
  const isbn = parseBookIsbn(input.isbn);
  if (isbn) return `isbn:${isbn}`;
  const t = normBookKey(input.title || '');
  const a = normBookKey(
    input.author && input.author !== 'Autor desconhecido' ? input.author : '',
  );
  return `ta:${t}|${a}`;
}

/**
 * Migrates any legacy localStorage enrichment cache into IndexedDB and deletes the
 * bulky localStorage entry so user quota stays free.
 */
export async function hydrateBookEnrichmentCache(): Promise<void> {
  if (!hasIndexedDB()) return;
  await idbHydrateAllEnrichment();
  if (legacyMigrated) return;
  legacyMigrated = true;
  const storage = getStorage();
  if (!storage) return;
  try {
    const rawText = storage.getItem(BOOK_ENRICHMENT_CACHE_KEY);
    if (!rawText) return;
    const raw = JSON.parse(rawText) as Record<string, CacheRecord>;
    if (raw && typeof raw === 'object') {
      const now = Date.now();
      for (const [key, rec] of Object.entries(raw)) {
        if (rec && typeof rec === 'object' && rec.expiresAt > now) {
          await idbWriteEnrichmentEntry({ key, data: rec.data ?? null, expiresAt: rec.expiresAt });
        }
      }
    }
    storage.removeItem(BOOK_ENRICHMENT_CACHE_KEY);
  } catch {
    try {
      storage.removeItem(BOOK_ENRICHMENT_CACHE_KEY);
    } catch {
      // ignore
    }
  }
}

export function readBookEnrichmentCache(): Record<string, CacheRecord> {
  return {};
}

export function writeBookEnrichmentCache(cache: Record<string, CacheRecord>): void {
  for (const [key, rec] of Object.entries(cache)) {
    if (!rec) continue;
    setMemoryEnrichmentEntry({ key, data: rec.data ?? null, expiresAt: rec.expiresAt });
    if (hasIndexedDB()) {
      void idbWriteEnrichmentEntry({ key, data: rec.data ?? null, expiresAt: rec.expiresAt });
    }
  }
}

function stripHtmlTags(raw?: string | null): string {
  if (!raw) return '';
  return decodeEscapedText(
    raw
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/p>/gi, '\n')
      .replace(/<[^>]+>/g, ''),
  )
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function normalizeCoverUrl(url?: string | null): string | null {
  if (!url) return null;
  const clean = decodeEscapedText(url)
    .replace(/^http:\/\//i, 'https://')
    .replace(/&edge=curl/gi, '')
    .trim();
  return /^https:\/\//i.test(clean) ? clean : null;
}

function extractIllustratorHint(text?: string | null): string | null {
  if (!text) return null;
  const patterns = [
    /(?:ilustrad[oa]\s+por|ilustra[cç][oõ]es\s+(?:de|por)|illustrated\s+by|illustrations\s+by)\s+([A-ZÀ-Ý][\wÀ-ÿ.'’ -]{2,48}?)(?:[.,;\n]|$)/i,
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m?.[1]) return m[1].trim();
  }
  return null;
}

function scoreTitleMatch(queryTitle: string, candidateTitle: string, queryAuthor: string, candidateAuthors: string[]): number {
  const qt = normBookKey(queryTitle);
  const ct = normBookKey(candidateTitle);
  if (!qt || !ct) return 0;
  let score = 0;
  if (ct === qt) score += 100;
  else if (ct.startsWith(qt) || qt.startsWith(ct)) score += 65;
  else if (ct.includes(qt)) score += 45;
  else {
    const qTokens = qt.split(' ').filter((w) => w.length > 2);
    const hits = qTokens.filter((w) => ct.includes(w)).length;
    if (qTokens.length > 0) score += Math.round((hits / qTokens.length) * 40);
  }

  const qa = normBookKey(queryAuthor && queryAuthor !== 'Autor desconhecido' ? queryAuthor : '');
  if (qa && candidateAuthors.length > 0) {
    const joined = normBookKey(candidateAuthors.join(' '));
    const lastToken = qa.split(' ').pop() || '';
    if (joined.includes(qa)) score += 50;
    else if (lastToken.length > 2 && joined.includes(lastToken)) score += 30;
  }
  return score;
}

function isPortugueseLanguage(lang?: string | null): boolean {
  const clean = String(lang || '').trim().toLowerCase();
  return clean === 'pt' || clean.startsWith('pt-') || clean === 'por' || clean === 'portuguese';
}

export async function fetchGoogleBooksMetadata(
  input: { title: string; author?: string | null; isbn?: string | null },
  fetchImpl: typeof fetch = fetch,
): Promise<BookEnrichedMetadata | null> {
  const isbn = parseBookIsbn(input.isbn);
  const cleanTitle = decodeEscapedText(input.title).trim();
  const cleanAuthor =
    input.author && input.author !== 'Autor desconhecido'
      ? normalizeAuthorName(input.author)
      : '';

  const q = isbn
    ? `isbn:${isbn}`
    : cleanAuthor
      ? `intitle:${cleanTitle} inauthor:${cleanAuthor}`
      : `intitle:${cleanTitle}`;
  if (!q) return null;

  const apiKey = getGoogleBooksApiKey();

  type GbItem = {
    id?: string;
    volumeInfo?: {
      title?: string;
      subtitle?: string;
      authors?: string[];
      publisher?: string;
      publishedDate?: string;
      description?: string;
      pageCount?: number;
      categories?: string[];
      language?: string;
      imageLinks?: {
        extraLarge?: string;
        large?: string;
        medium?: string;
        thumbnail?: string;
        smallThumbnail?: string;
      };
      industryIdentifiers?: Array<{ type?: string; identifier?: string }>;
    };
  };

  const queryOnce = async (preferPt: boolean): Promise<GbItem[]> => {
    const params = new URLSearchParams({
      q,
      maxResults: '8',
      printType: 'books',
    });
    if (preferPt && !isbn) params.set('langRestrict', 'pt');
    if (apiKey) params.set('key', apiKey);
    try {
      const res = await fetchImpl(`https://www.googleapis.com/books/v1/volumes?${params.toString()}`);
      if (!res.ok) return [];
      const json = (await res.json()) as { items?: GbItem[] };
      return Array.isArray(json?.items) ? json.items : [];
    } catch {
      return [];
    }
  };

  const mapItem = (best: GbItem): BookEnrichedMetadata => {
    const vi = best.volumeInfo || {};
    const ids = Array.isArray(vi.industryIdentifiers) ? vi.industryIdentifiers : [];
    const isbn13 = ids.find((i) => i.type === 'ISBN_13')?.identifier;
    const isbn10 = ids.find((i) => i.type === 'ISBN_10')?.identifier;
    const synopsis = stripHtmlTags(vi.description);
    const imgLinks = vi.imageLinks || {};
    const coverUrl = normalizeCoverUrl(
      imgLinks.large || imgLinks.medium || imgLinks.thumbnail || imgLinks.smallThumbnail || imgLinks.extraLarge,
    );
    const authors = Array.isArray(vi.authors)
      ? vi.authors.map((a) => normalizeAuthorName(a)).filter(Boolean)
      : [];
    const illustrator = extractIllustratorHint(synopsis);
    const pages = sanitizeBookPages(vi.pageCount);

    return {
      ...(vi.title ? { title: decodeEscapedText(vi.title).trim() } : {}),
      ...(authors.length ? { author: authors.join(', ') } : {}),
      ...(illustrator ? { illustrator: normalizeAuthorName(illustrator) } : {}),
      ...(coverUrl ? { coverUrl } : {}),
      ...(synopsis ? { synopsis: synopsis.slice(0, 2000) } : {}),
      ...(parseBookIsbn(isbn13 || isbn10) ? { isbn: parseBookIsbn(isbn13 || isbn10) } : {}),
      ...(parseBookYear(vi.publishedDate) ? { year: parseBookYear(vi.publishedDate) } : {}),
      ...(pages ? { pages } : {}),
      ...(vi.publisher ? { publisher: decodeEscapedText(vi.publisher).trim() } : {}),
      ...(vi.language ? { language: vi.language.trim().toLowerCase() } : {}),
      ...(Array.isArray(vi.categories) && vi.categories.length
        ? { tags: vi.categories.map((c) => decodeEscapedText(c).trim()).filter(Boolean).slice(0, 6) }
        : {}),
      ...(best.id ? { googleBooksId: best.id } : {}),
      sources: ['google-books'],
      fetchedAt: Date.now(),
    };
  };

  const rankItems = (items: GbItem[]) =>
    items
      .map((item) => {
        const vi = item.volumeInfo || {};
        const fullTitle = vi.title || '';
        const authors = Array.isArray(vi.authors) ? vi.authors : [];
        let s = isbn ? 120 : scoreTitleMatch(cleanTitle, fullTitle, cleanAuthor, authors);
        if (isPortugueseLanguage(vi.language)) s += 45;
        if (vi.imageLinks?.thumbnail || vi.imageLinks?.large || vi.imageLinks?.medium) s += 16;
        if (vi.description) s += 8;
        if (sanitizeBookPages(vi.pageCount)) s += 4;
        return { item, score: s };
      })
      .sort((a, b) => b.score - a.score);

  try {
    // 1) Prefer Portuguese / PT-BR editions first when searching by title/author
    const ptItems = await queryOnce(true);
    const rankedPt = rankItems(ptItems);
    const bestPt =
      rankedPt[0]?.item && (isbn || rankedPt[0].score >= 25) ? mapItem(rankedPt[0].item) : null;

    if (bestPt?.coverUrl && bestPt.synopsis && bestPt.pages) {
      return bestPt;
    }

    // 2) Fallback to unrestricted search if PT-BR returned no result or lacked cover/metadata
    if (isbn) {
      return bestPt;
    }
    const allItems = await queryOnce(false);
    const rankedAll = rankItems(allItems);
    const bestAll =
      rankedAll[0]?.item && rankedAll[0].score >= 25 ? mapItem(rankedAll[0].item) : null;

    if (bestPt && bestAll) {
      // Keep PT-BR metadata/cover first, complement missing fields from global result
      return mergeEnrichmentMetadata(bestPt, bestAll);
    }
    return bestPt || bestAll;
  } catch {
    return null;
  }
}

export async function fetchOpenLibraryMetadata(
  input: { title: string; author?: string | null; isbn?: string | null },
  fetchImpl: typeof fetch = fetch,
  options: { fetchWorkDescription?: boolean } = {},
): Promise<BookEnrichedMetadata | null> {
  const isbn = parseBookIsbn(input.isbn);
  const cleanTitle = decodeEscapedText(input.title).trim();
  const cleanAuthor =
    input.author && input.author !== 'Autor desconhecido'
      ? decodeEscapedText(input.author).trim()
      : '';

  const params = new URLSearchParams({ limit: '5' });
  if (isbn) {
    params.set('isbn', isbn);
  } else {
    params.set('title', cleanTitle);
    if (cleanAuthor) params.set('author', cleanAuthor);
  }

  try {
    const res = await fetchImpl(`https://openlibrary.org/search.json?${params.toString()}`);
    if (!res.ok) return null;
    const json = (await res.json()) as {
      docs?: Array<{
        key?: string;
        title?: string;
        author_name?: string[];
        first_publish_year?: number;
        number_of_pages_median?: number;
        isbn?: string[];
        publisher?: string[];
        language?: string[];
        subject?: string[];
        cover_i?: number;
        contributor?: string[];
      }>;
    };
    const docs = Array.isArray(json?.docs) ? json.docs : [];
    if (!docs.length) return null;

    const ranked = docs
      .map((doc) => {
        const authors = Array.isArray(doc.author_name) ? doc.author_name : [];
        let s = isbn ? 120 : scoreTitleMatch(cleanTitle, doc.title || '', cleanAuthor, authors);
        const langs = Array.isArray(doc.language) ? doc.language : [];
        if (langs.some((l) => isPortugueseLanguage(l))) s += 40;
        if (doc.cover_i) s += 16;
        if (sanitizeBookPages(doc.number_of_pages_median)) s += 4;
        if (doc.first_publish_year) s += 4;
        return { doc, score: s };
      })
      .sort((a, b) => b.score - a.score);

    const best = ranked[0]?.doc;
    if (!best || (!isbn && ranked[0].score < 25)) return null;

    const foundIsbn = Array.isArray(best.isbn)
      ? best.isbn.map(parseBookIsbn).find((x): x is string => Boolean(x)) || null
      : null;
    const coverUrl = best.cover_i
      ? `https://covers.openlibrary.org/b/id/${best.cover_i}-L.jpg`
      : foundIsbn
        ? `https://covers.openlibrary.org/b/isbn/${foundIsbn}-L.jpg`
        : null;

    let synopsis: string | null = null;
    if (options.fetchWorkDescription && best.key && /^\/works\/OL\d+W$/i.test(best.key)) {
      try {
        const workRes = await fetchImpl(`https://openlibrary.org${best.key}.json`);
        if (workRes.ok) {
          const workJson = (await workRes.json()) as {
            description?: string | { value?: string };
          };
          const descRaw =
            typeof workJson?.description === 'string'
              ? workJson.description
              : workJson?.description?.value || '';
          const cleaned = stripHtmlTags(descRaw);
          if (cleaned) synopsis = cleaned.slice(0, 2000);
        }
      } catch {
        // optional work description fallback
      }
    }

    const contributorList = Array.isArray(best.contributor) ? best.contributor : [];
    const illustratorFromContrib = contributorList.find((c) => /illus|artist|desenh/i.test(c)) || null;
    const illustrator = illustratorFromContrib || extractIllustratorHint(synopsis);
    const olPages = sanitizeBookPages(best.number_of_pages_median);
    const langs = Array.isArray(best.language) ? best.language.map((l) => l.trim().toLowerCase()) : [];
    const preferredLang = langs.find((l) => isPortugueseLanguage(l)) || langs[0];

    return {
      ...(best.title ? { title: decodeEscapedText(best.title).trim() } : {}),
      ...(Array.isArray(best.author_name) && best.author_name.length
        ? { author: best.author_name.slice(0, 4).map((a) => normalizeAuthorName(a)).join(', ') }
        : {}),
      ...(illustrator ? { illustrator: normalizeAuthorName(illustrator) } : {}),
      ...(coverUrl ? { coverUrl } : {}),
      ...(synopsis ? { synopsis } : {}),
      ...(foundIsbn ? { isbn: foundIsbn } : {}),
      ...(best.first_publish_year ? { year: Math.trunc(best.first_publish_year) } : {}),
      ...(olPages ? { pages: olPages } : {}),
      ...(Array.isArray(best.publisher) && best.publisher[0]
        ? { publisher: decodeEscapedText(best.publisher[0]).trim() }
        : {}),
      ...(preferredLang ? { language: preferredLang } : {}),
      ...(Array.isArray(best.subject) && best.subject.length
        ? { tags: best.subject.map((s) => decodeEscapedText(s).trim()).filter(Boolean).slice(0, 6) }
        : {}),
      ...(best.key ? { openLibraryKey: best.key } : {}),
      sources: ['open-library'],
      fetchedAt: Date.now(),
    };
  } catch {
    return null;
  }
}

export function mergeEnrichmentMetadata(
  primary: BookEnrichedMetadata | null,
  fallback: BookEnrichedMetadata | null,
): BookEnrichedMetadata | null {
  if (!primary && !fallback) return null;
  if (!primary) return fallback;
  if (!fallback) return primary;

  const sources = Array.from(new Set([...primary.sources, ...fallback.sources]));
  const mergedTags = Array.from(new Set([...(primary.tags || []), ...(fallback.tags || [])])).slice(0, 8);
  const primaryIsPt = isPortugueseLanguage(primary.language);
  const fallbackIsPt = isPortugueseLanguage(fallback.language);
  const preferredCover =
    fallbackIsPt && !primaryIsPt && fallback.coverUrl
      ? fallback.coverUrl
      : primary.coverUrl || fallback.coverUrl || null;
  const preferredSynopsis =
    fallbackIsPt && !primaryIsPt && fallback.synopsis
      ? fallback.synopsis
      : primary.synopsis || fallback.synopsis || null;
  const primaryPages = sanitizeBookPages(primary.pages);
  const fallbackPages = sanitizeBookPages(fallback.pages, primaryPages);

  return {
    title: primary.title || fallback.title,
    author: normalizeAuthorName(primary.author || fallback.author) || undefined,
    illustrator: normalizeAuthorName(primary.illustrator || fallback.illustrator) || null,
    coverUrl: preferredCover,
    synopsis: preferredSynopsis,
    isbn: primary.isbn || fallback.isbn || null,
    year: primary.year ?? fallback.year ?? null,
    pages: primaryPages ?? fallbackPages ?? null,
    publisher: primary.publisher || fallback.publisher || null,
    language: (fallbackIsPt && !primaryIsPt ? fallback.language : primary.language) || fallback.language || null,
    ...(mergedTags.length ? { tags: mergedTags } : {}),
    googleBooksId: primary.googleBooksId || fallback.googleBooksId || null,
    openLibraryKey: primary.openLibraryKey || fallback.openLibraryKey || null,
    sources,
    fetchedAt: Math.max(primary.fetchedAt, fallback.fetchedAt),
  };
}

export function applyEnrichedMetadataToBook(
  book: BookEntry,
  meta: BookEnrichedMetadata | null,
  now = Date.now(),
): BookEntry {
  if (!meta) return book;
  const mergedSources = Array.from(new Set([...(book.enrichedSources || []), ...meta.sources]));
  const mergedTags = Array.from(new Set([...(book.tags || []), ...(meta.tags || [])])).slice(0, 10);
  const currentAuthor = normalizeAuthorName(book.author);
  const authorIsUnknown = !currentAuthor || currentAuthor === 'Autor desconhecido';
  const safeCurrentPages = sanitizeBookPages(book.pages);
  const safeMetaPages = sanitizeBookPages(meta.pages, safeCurrentPages);
  const mergedPages = safeCurrentPages ?? safeMetaPages ?? null;
  const metaIsPt = isPortugueseLanguage(meta.language);
  const bookIsPt = isPortugueseLanguage(book.language);
  const coverUrl =
    !book.coverUrl || (metaIsPt && !bookIsPt && meta.coverUrl)
      ? meta.coverUrl || book.coverUrl
      : book.coverUrl;

  return {
    ...book,
    title: decodeEscapedText(book.title).trim() || book.title,
    author: authorIsUnknown && meta.author ? normalizeAuthorName(meta.author) : currentAuthor || book.author,
    illustrator: normalizeAuthorName(book.illustrator || meta.illustrator) || undefined,
    coverUrl: coverUrl || undefined,
    synopsis: book.synopsis || meta.synopsis || undefined,
    isbn: book.isbn || meta.isbn || null,
    year: book.year ?? meta.year ?? undefined,
    pages: mergedPages,
    publisher: book.publisher || meta.publisher || undefined,
    language: book.language || meta.language || undefined,
    ...(mergedTags.length ? { tags: mergedTags } : {}),
    // Never overwrite user's manual notes during enrichment
    notes: book.notes,
    googleBooksId: book.googleBooksId || meta.googleBooksId || undefined,
    openLibraryKey: book.openLibraryKey || meta.openLibraryKey || undefined,
    enrichedAt: now,
    enrichedSources: mergedSources,
    updatedAt: Math.max(book.updatedAt, now),
  };
}

function delay(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function enrichBookMetadata(
  book: Pick<BookEntry, 'title' | 'author' | 'isbn' | 'coverUrl' | 'synopsis' | 'year' | 'pages' | 'illustrator'>,
  options: {
    force?: boolean;
    fetchImpl?: typeof fetch;
    delayMs?: number;
  } = {},
): Promise<BookEnrichedMetadata | null> {
  const fetchImpl = options.fetchImpl || fetch;
  const cacheKey = buildBookEnrichmentCacheKey(book);
  const now = Date.now();

  if (!options.force && !options.fetchImpl) {
    const cached = hasIndexedDB()
      ? await idbReadEnrichmentEntry<BookEnrichedMetadata>(cacheKey)
      : getMemoryEnrichmentEntry<BookEnrichedMetadata>(cacheKey);
    if (cached && cached.expiresAt > now) {
      return cached.data;
    }
  }

  const inflightKey = `${cacheKey}:${options.force ? 'force' : 'cached'}`;
  const existingPromise = inFlightRequests.get(inflightKey);
  if (existingPromise) return existingPromise;

  const task = (async () => {
    try {
      const google = await fetchGoogleBooksMetadata(book, fetchImpl);
      const needsFallback =
        !google ||
        !google.coverUrl ||
        !google.synopsis ||
        !google.isbn ||
        !google.year ||
        !google.pages ||
        !google.illustrator ||
        !google.author;

      let openLib: BookEnrichedMetadata | null = null;
      if (needsFallback) {
        if (options.delayMs) await delay(Math.min(180, options.delayMs));
        openLib = await fetchOpenLibraryMetadata(book, fetchImpl, {
          fetchWorkDescription: !google?.synopsis,
        });
      }

      const merged = mergeEnrichmentMetadata(google, openLib);
      if (!options.fetchImpl) {
        const entry = {
          key: cacheKey,
          data: merged,
          expiresAt: Date.now() + (merged ? CACHE_HIT_TTL_MS : CACHE_MISS_TTL_MS),
        };
        setMemoryEnrichmentEntry(entry);
        if (hasIndexedDB()) {
          await idbWriteEnrichmentEntry(entry);
        }
      }
      return merged;
    } finally {
      inFlightRequests.delete(inflightKey);
    }
  })();

  inFlightRequests.set(inflightKey, task);
  return task;
}

export function enqueueBookEnrichmentBatch(
  books: BookEntry[],
  onBookEnriched: (bookId: string, meta: BookEnrichedMetadata) => void,
  options: {
    delayMs?: number;
    maxItems?: number;
    onProgress?: (done: number, total: number) => void;
    onComplete?: (enrichedCount: number, failedCount: number) => void;
    onErrorOnce?: (message: string) => void;
  } = {},
): void {
  const delayMs = options.delayMs ?? 260;
  const now = Date.now();
  // Deduplicate by enrichment cache key (ISBN or title+author) and skip recently enriched items to avoid loops
  const seenKeys = new Set<string>();
  const targets: BookEntry[] = [];
  for (const b of books) {
    if (b.enrichedAt && now - b.enrichedAt < CACHE_HIT_TTL_MS && b.coverUrl) continue;
    const needsEnrich =
      !b.coverUrl ||
      !b.synopsis ||
      !b.isbn ||
      !b.year ||
      !b.pages ||
      b.author === 'Autor desconhecido';
    if (!needsEnrich) continue;
    const key = buildBookEnrichmentCacheKey(b);
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    targets.push(b);
    if (targets.length >= (options.maxItems ?? 30)) break;
  }

  if (!targets.length) {
    options.onComplete?.(0, 0);
    return;
  }

  enrichmentQueueTail = enrichmentQueueTail
    .then(async () => {
      let enrichedCount = 0;
      let failedCount = 0;
      let errorNotified = false;
      for (let i = 0; i < targets.length; i++) {
        const book = targets[i];
        try {
          const meta = await enrichBookMetadata(book, { delayMs: 120 });
          if (meta) {
            onBookEnriched(book.id, meta);
            enrichedCount++;
          }
        } catch {
          failedCount++;
          if (!errorNotified) {
            errorNotified = true;
            options.onErrorOnce?.('Alguns livros não puderam ser enriquecidos agora. Os dados locais foram preservados.');
          }
        }
        options.onProgress?.(i + 1, targets.length);
        if (i < targets.length - 1 && delayMs > 0) {
          await delay(delayMs);
        }
      }
      options.onComplete?.(enrichedCount, failedCount);
    })
    .catch(() => {
      options.onComplete?.(0, 1);
    });
}
