import {
  normBookKey,
  parseBookIsbn,
  parseBookYear,
  type BookEnrichmentSource,
  type BookEntry,
} from './books';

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
const MAX_CACHE_ENTRIES = 250;

const inFlightRequests = new Map<string, Promise<BookEnrichedMetadata | null>>();
let enrichmentQueueTail: Promise<void> = Promise.resolve();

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

export function readBookEnrichmentCache(): Record<string, CacheRecord> {
  const storage = getStorage();
  if (!storage) return {};
  try {
    const raw = JSON.parse(storage.getItem(BOOK_ENRICHMENT_CACHE_KEY) || '{}');
    return raw && typeof raw === 'object' ? (raw as Record<string, CacheRecord>) : {};
  } catch {
    return {};
  }
}

export function writeBookEnrichmentCache(cache: Record<string, CacheRecord>): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    const entries = Object.entries(cache);
    const trimmed =
      entries.length > MAX_CACHE_ENTRIES
        ? Object.fromEntries(
            entries
              .sort((a, b) => (b[1]?.expiresAt || 0) - (a[1]?.expiresAt || 0))
              .slice(0, MAX_CACHE_ENTRIES),
          )
        : cache;
    storage.setItem(BOOK_ENRICHMENT_CACHE_KEY, JSON.stringify(trimmed));
  } catch {
    // ignore storage quota errors
  }
}

function stripHtmlTags(raw?: string | null): string {
  if (!raw) return '';
  return raw
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function normalizeCoverUrl(url?: string | null): string | null {
  if (!url) return null;
  const clean = url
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

export async function fetchGoogleBooksMetadata(
  input: { title: string; author?: string | null; isbn?: string | null },
  fetchImpl: typeof fetch = fetch,
): Promise<BookEnrichedMetadata | null> {
  const isbn = parseBookIsbn(input.isbn);
  const cleanTitle = input.title.trim();
  const cleanAuthor =
    input.author && input.author !== 'Autor desconhecido' ? input.author.trim() : '';

  const q = isbn
    ? `isbn:${isbn}`
    : cleanAuthor
      ? `intitle:${cleanTitle} inauthor:${cleanAuthor}`
      : `intitle:${cleanTitle}`;
  if (!q) return null;

  const params = new URLSearchParams({
    q,
    maxResults: '5',
    printType: 'books',
  });
  const apiKey = getGoogleBooksApiKey();
  if (apiKey) params.set('key', apiKey);

  try {
    const res = await fetchImpl(`https://www.googleapis.com/books/v1/volumes?${params.toString()}`);
    if (!res.ok) return null;
    const json = (await res.json()) as {
      items?: Array<{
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
      }>;
    };
    const items = Array.isArray(json?.items) ? json.items : [];
    if (!items.length) return null;

    const ranked = items
      .map((item) => {
        const vi = item.volumeInfo || {};
        const fullTitle = vi.title || '';
        const authors = Array.isArray(vi.authors) ? vi.authors : [];
        let s = isbn ? 120 : scoreTitleMatch(cleanTitle, fullTitle, cleanAuthor, authors);
        if (vi.imageLinks?.thumbnail || vi.imageLinks?.large || vi.imageLinks?.medium) s += 12;
        if (vi.description) s += 8;
        if (vi.pageCount && vi.pageCount > 0) s += 4;
        return { item, score: s };
      })
      .sort((a, b) => b.score - a.score);

    const best = ranked[0]?.item;
    if (!best?.volumeInfo || (!isbn && ranked[0].score < 25)) return null;

    const vi = best.volumeInfo;
    const ids = Array.isArray(vi.industryIdentifiers) ? vi.industryIdentifiers : [];
    const isbn13 = ids.find((i) => i.type === 'ISBN_13')?.identifier;
    const isbn10 = ids.find((i) => i.type === 'ISBN_10')?.identifier;
    const synopsis = stripHtmlTags(vi.description);
    const imgLinks = vi.imageLinks || {};
    const coverUrl = normalizeCoverUrl(
      imgLinks.large || imgLinks.medium || imgLinks.thumbnail || imgLinks.smallThumbnail || imgLinks.extraLarge,
    );
    const authors = Array.isArray(vi.authors) ? vi.authors.filter(Boolean) : [];
    const illustrator = extractIllustratorHint(synopsis);

    return {
      ...(vi.title ? { title: vi.title.trim() } : {}),
      ...(authors.length ? { author: authors.join(', ') } : {}),
      ...(illustrator ? { illustrator } : {}),
      ...(coverUrl ? { coverUrl } : {}),
      ...(synopsis ? { synopsis: synopsis.slice(0, 2000) } : {}),
      ...(parseBookIsbn(isbn13 || isbn10) ? { isbn: parseBookIsbn(isbn13 || isbn10) } : {}),
      ...(parseBookYear(vi.publishedDate) ? { year: parseBookYear(vi.publishedDate) } : {}),
      ...(vi.pageCount && vi.pageCount > 0 ? { pages: Math.trunc(vi.pageCount) } : {}),
      ...(vi.publisher ? { publisher: vi.publisher.trim() } : {}),
      ...(vi.language ? { language: vi.language.trim().toLowerCase() } : {}),
      ...(Array.isArray(vi.categories) && vi.categories.length
        ? { tags: vi.categories.map((c) => c.trim()).filter(Boolean).slice(0, 6) }
        : {}),
      ...(best.id ? { googleBooksId: best.id } : {}),
      sources: ['google-books'],
      fetchedAt: Date.now(),
    };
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
  const cleanTitle = input.title.trim();
  const cleanAuthor =
    input.author && input.author !== 'Autor desconhecido' ? input.author.trim() : '';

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
        if (doc.cover_i) s += 12;
        if (doc.number_of_pages_median) s += 4;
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

    return {
      ...(best.title ? { title: best.title.trim() } : {}),
      ...(Array.isArray(best.author_name) && best.author_name.length
        ? { author: best.author_name.slice(0, 4).join(', ') }
        : {}),
      ...(illustrator ? { illustrator } : {}),
      ...(coverUrl ? { coverUrl } : {}),
      ...(synopsis ? { synopsis } : {}),
      ...(foundIsbn ? { isbn: foundIsbn } : {}),
      ...(best.first_publish_year ? { year: Math.trunc(best.first_publish_year) } : {}),
      ...(best.number_of_pages_median && best.number_of_pages_median > 0
        ? { pages: Math.trunc(best.number_of_pages_median) }
        : {}),
      ...(Array.isArray(best.publisher) && best.publisher[0]
        ? { publisher: best.publisher[0].trim() }
        : {}),
      ...(Array.isArray(best.language) && best.language[0]
        ? { language: best.language[0].trim().toLowerCase() }
        : {}),
      ...(Array.isArray(best.subject) && best.subject.length
        ? { tags: best.subject.map((s) => s.trim()).filter(Boolean).slice(0, 6) }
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
  return {
    title: primary.title || fallback.title,
    author: primary.author || fallback.author,
    illustrator: primary.illustrator || fallback.illustrator || null,
    coverUrl: primary.coverUrl || fallback.coverUrl || null,
    synopsis: primary.synopsis || fallback.synopsis || null,
    isbn: primary.isbn || fallback.isbn || null,
    year: primary.year ?? fallback.year ?? null,
    pages: primary.pages ?? fallback.pages ?? null,
    publisher: primary.publisher || fallback.publisher || null,
    language: primary.language || fallback.language || null,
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
  const authorIsUnknown = !book.author || book.author === 'Autor desconhecido';
  return {
    ...book,
    author: authorIsUnknown && meta.author ? meta.author : book.author,
    illustrator: book.illustrator || meta.illustrator || undefined,
    coverUrl: book.coverUrl || meta.coverUrl || undefined,
    synopsis: book.synopsis || meta.synopsis || undefined,
    isbn: book.isbn || meta.isbn || null,
    year: book.year ?? meta.year ?? undefined,
    pages: book.pages ?? meta.pages ?? null,
    publisher: book.publisher || meta.publisher || undefined,
    language: book.language || meta.language || undefined,
    ...(mergedTags.length ? { tags: mergedTags } : {}),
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

  if (!options.force) {
    const cache = readBookEnrichmentCache();
    const cached = cache[cacheKey];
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
        const cache = readBookEnrichmentCache();
        cache[cacheKey] = {
          data: merged,
          expiresAt: Date.now() + (merged ? CACHE_HIT_TTL_MS : CACHE_MISS_TTL_MS),
        };
        writeBookEnrichmentCache(cache);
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
    onComplete?: (enrichedCount: number) => void;
  } = {},
): void {
  const delayMs = options.delayMs ?? 260;
  const targets = books
    .filter(
      (b) =>
        !b.coverUrl ||
        !b.synopsis ||
        !b.isbn ||
        !b.year ||
        !b.pages ||
        b.author === 'Autor desconhecido',
    )
    .slice(0, options.maxItems ?? 30);

  if (!targets.length) {
    options.onComplete?.(0);
    return;
  }

  enrichmentQueueTail = enrichmentQueueTail
    .then(async () => {
      let enrichedCount = 0;
      for (let i = 0; i < targets.length; i++) {
        const book = targets[i];
        const meta = await enrichBookMetadata(book, { delayMs: 120 });
        if (meta) {
          onBookEnriched(book.id, meta);
          enrichedCount++;
        }
        options.onProgress?.(i + 1, targets.length);
        if (i < targets.length - 1 && delayMs > 0) {
          await delay(delayMs);
        }
      }
      options.onComplete?.(enrichedCount);
    })
    .catch(() => {
      options.onComplete?.(0);
    });
}
