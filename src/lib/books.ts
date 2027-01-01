import {
  buildBookStoragePointer,
  getMemoryBooksStore,
  hasIndexedDB,
  idbReadBooksStore,
  idbWriteBooksStore,
  setMemoryBooksStore,
  writeBookStoragePointer,
} from './booksIdb';

export type BookStatus = 'READING' | 'COMPLETED' | 'PLANNING' | 'DROPPED';
export type BookSource = 'manual' | 'goodreads' | 'calibre' | 'kindle' | 'skoob' | 'livrim';
export type BookEnrichmentSource = 'google-books' | 'open-library';
export type BookViewMode = 'grid' | 'list';

export const BOOK_STATUS_LABELS: Record<BookStatus, string> = {
  READING: 'Lendo',
  COMPLETED: 'Concluído',
  PLANNING: 'Planejado',
  DROPPED: 'Abandonado',
};

export const BOOK_STATUS_BADGE_CLASSES: Record<BookStatus, string> = {
  READING: 'border-sky-400/40 bg-sky-500/20 text-sky-100',
  COMPLETED: 'border-emerald-400/40 bg-emerald-500/20 text-emerald-100',
  PLANNING: 'border-amber-400/40 bg-amber-500/20 text-amber-100',
  DROPPED: 'border-rose-400/40 bg-rose-500/20 text-rose-100',
};

export interface BookEntry {
  id: string;
  title: string;
  author: string;
  illustrator?: string | null;
  coverUrl?: string | null;
  synopsis?: string | null;
  year?: number | null;
  publisher?: string | null;
  language?: string | null;
  pages?: number | null;
  pagesRead?: number;
  status: BookStatus;
  rating?: number | null;
  isbn?: string | null;
  dateRead?: string | null;
  series?: string | null;
  tags?: string[];
  notes?: string | null;
  googleBooksId?: string | null;
  openLibraryKey?: string | null;
  enrichedAt?: number | null;
  enrichedSources?: BookEnrichmentSource[];
  source: BookSource;
  createdAt: number;
  updatedAt: number;
}

export interface BookReadingSession {
  id: string;
  bookId: string;
  bookTitle: string;
  minutes: number;
  pagesRead: number;
  date: string; // YYYY-MM-DD
  note?: string;
  origin: 'timer' | 'manual';
  createdAt: number;
}

export interface BookHighlight {
  id: string;
  bookTitle: string;
  author: string;
  type: 'highlight' | 'note' | 'bookmark';
  location?: string | null;
  page?: string | null;
  addedAt?: string | null;
  text: string;
}

export interface BookTimerState {
  bookId: string;
  bookTitle: string;
  startedAt: number | null;
  elapsedBeforeMs: number;
  running: boolean;
}

export interface BooksStore {
  books: BookEntry[];
  sessions: BookReadingSession[];
  highlights: BookHighlight[];
}

export interface BookUiPrefs {
  viewMode: BookViewMode;
}

export const BOOKS_UPDATED_EVENT = 'atlas-books-updated';

export function getBooksStorageKey(userId?: string | null): string {
  return `atlas-books-v1:${userId || 'local'}`;
}

export function getBookTimerStorageKey(userId?: string | null): string {
  return `atlas-books-timer-v1:${userId || 'local'}`;
}

export function getBookPrefsStorageKey(userId?: string | null): string {
  return `atlas-books-prefs-v1:${userId || 'local'}`;
}

function emptyStore(): BooksStore {
  return { books: [], sessions: [], highlights: [] };
}

function emitBooksUpdated(userId?: string | null): void {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return;
  try {
    window.dispatchEvent(
      new CustomEvent(BOOKS_UPDATED_EVENT, {
        detail: { userId: userId || 'local' },
      }),
    );
  } catch {
    // ignore in minimal environments
  }
}

/**
 * Decodes escaped sequences commonly found in Skoob/Goodreads/Calibre exports:
 * unicode escapes (\u0026 -> &, \u00e9 -> é), JSON slash/newline escapes, and HTML entities.
 */
export function decodeEscapedText(value: unknown): string {
  if (value === null || value === undefined) return '';
  let text = String(value);
  if (!text) return '';

  // Decode \uXXXX escapes (handles single- and double-escaped sequences like \\u0026)
  if (text.includes('\\u') || text.includes('\\/') || text.includes('\\"') || text.includes("\\'")) {
    text = text
      .replace(/\\\\u([0-9a-fA-F]{4})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
      .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
      .replace(/\\\//g, '/')
      .replace(/\\"/g, '"')
      .replace(/\\'/g, "'")
      .replace(/\\r\\n|\\n/g, '\n')
      .replace(/\\t/g, ' ');
  }

  // Decode HTML entities (handles double-encoded &amp;amp; as well)
  if (text.includes('&')) {
    for (let pass = 0; pass < 2; pass++) {
      const prev = text;
      text = text
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&quot;/gi, '"')
        .replace(/&apos;|&#0*39;|&#x0*27;/gi, "'")
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&#(\d+);/g, (_, num: string) => {
          const code = Number(num);
          return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : _;
        })
        .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => {
          const code = parseInt(hex, 16);
          return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : _;
        });
      if (text === prev) break;
    }
  }

  return text;
}

const AUTHOR_LOWER_PARTICLES = new Set([
  'de',
  'da',
  'do',
  'das',
  'dos',
  'e',
  'of',
  'the',
  'van',
  'von',
  'di',
  'del',
  'la',
  'le',
]);

function normalizeSingleAuthorToken(token: string, isFirstWord: boolean): string {
  const clean = token.trim();
  if (!clean) return '';
  const wrapped = clean.match(/^([([{"“']+)(.+?)([)\]}"”']+)$/);
  if (wrapped) {
    return `${wrapped[1]}${normalizeSingleAuthorToken(wrapped[2], true)}${wrapped[3]}`;
  }
  const leading = clean.match(/^([([{"“']+)(.+)$/);
  if (leading) {
    return `${leading[1]}${normalizeSingleAuthorToken(leading[2], true)}`;
  }
  const trailing = clean.match(/^(.+?)([)\]}"”']+)$/);
  if (trailing) {
    return `${normalizeSingleAuthorToken(trailing[1], isFirstWord)}${trailing[2]}`;
  }
  // Preserve dotted initials / acronyms like "J.", "R.R.", "H.P."
  if (/^(?:[A-Za-zÀ-Ý]\.)+$/.test(clean)) {
    return clean.toUpperCase();
  }
  // Preserve short uppercase acronyms (e.g. "II", "III", "JR", "SR" -> normalize Jr./Sr.)
  const lower = clean.toLowerCase();
  if (!isFirstWord && AUTHOR_LOWER_PARTICLES.has(lower)) {
    return lower;
  }
  // Handle hyphenated and apostrophe names: "jean-paul", "o'brien"
  return clean
    .split('-')
    .map((hyphenPart) =>
      hyphenPart
        .split(/(['’])/)
        .map((seg, i) => {
          if (seg === "'" || seg === '’') return seg;
          if (!seg) return '';
          // Keep initials with period uppercase
          if (/^[A-Za-zÀ-Ý]\.$/.test(seg)) return seg.toUpperCase();
          if (i === 0 && seg.length === 1 && hyphenPart.includes("'")) return seg.toUpperCase();
          const lowSeg = seg.toLowerCase();
          return lowSeg.charAt(0).toUpperCase() + lowSeg.slice(1);
        })
        .join(''),
    )
    .join('-');
}

/**
 * Normalizes author names canonically (e.g., "Stephen king" -> "Stephen King"),
 * preserving coauthors, lowercase Portuguese/European particles, and initials/acronyms.
 */
export function normalizeAuthorName(raw: unknown): string {
  const cleaned = cleanTextField(raw);
  if (!cleaned) return '';
  if (/^autor desconhecido$/i.test(cleaned)) return 'Autor desconhecido';

  // Split coauthors separated by comma, semicolon, or " & " / " e " (when not initials)
  const parts = cleaned
    .split(/\s*(?:;|,|&)\s*/)
    .map((part) => part.trim())
    .filter(Boolean);

  const normalizedParts = parts.map((author) => {
    const words = author.split(/\s+/).filter(Boolean);
    return words.map((w, idx) => normalizeSingleAuthorToken(w, idx === 0)).join(' ');
  });

  return normalizedParts.join(', ');
}

const MAX_REASONABLE_BOOK_PAGES = 2500;

/**
 * Sanitizes book page counts and rejects ~10x outliers (e.g., 3200 instead of 320,
 * or values concatenated across editions). Never sums multiple editions.
 */
export function sanitizeBookPages(
  rawPages: unknown,
  referencePages?: number | null,
): number | null {
  const num =
    typeof rawPages === 'number'
      ? rawPages
      : Number(String(rawPages ?? '').replace(/[^\d]/g, ''));
  if (!Number.isFinite(num) || num <= 0) return null;
  let pages = Math.trunc(num);

  // Guard against extreme concatenated/corrupted values (e.g., "320320" or "4000")
  if (pages > MAX_REASONABLE_BOOK_PAGES) {
    // Check if dividing by 10 brings it into a realistic range when we have a reference
    if (referencePages && referencePages >= 30 && referencePages <= MAX_REASONABLE_BOOK_PAGES) {
      const ratio = pages / referencePages;
      if (ratio >= 8 && ratio <= 12) {
        return Math.trunc(referencePages);
      }
      return Math.trunc(referencePages);
    }
    return null;
  }

  // If we already have a sensible reference edition count, reject ~10x outliers
  if (
    referencePages &&
    Number.isFinite(referencePages) &&
    referencePages >= 30 &&
    referencePages <= MAX_REASONABLE_BOOK_PAGES
  ) {
    const ref = Math.trunc(referencePages);
    const ratio = pages / ref;
    if (ratio >= 7.5 || ratio <= 1 / 7.5) {
      return ref;
    }
  }

  return pages;
}

function cleanTextField(value: unknown): string {
  return decodeEscapedText(value).replace(/\s+/g, ' ').trim();
}

function sanitizeBookEntry(raw: unknown): BookEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const title = cleanTextField(obj.title);
  if (!title) return null;
  const author = normalizeAuthorName(obj.author) || 'Autor desconhecido';
  const id = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : makeBookId(title, author);
  const status: BookStatus =
    obj.status === 'READING' ||
    obj.status === 'COMPLETED' ||
    obj.status === 'PLANNING' ||
    obj.status === 'DROPPED'
      ? obj.status
      : 'PLANNING';
  const source: BookSource =
    obj.source === 'manual' ||
    obj.source === 'goodreads' ||
    obj.source === 'calibre' ||
    obj.source === 'kindle' ||
    obj.source === 'skoob' ||
    obj.source === 'livrim'
      ? obj.source
      : 'manual';
  const now = Date.now();
  const createdAt = typeof obj.createdAt === 'number' && Number.isFinite(obj.createdAt) ? obj.createdAt : now;
  const updatedAt = typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt) ? obj.updatedAt : createdAt;
  const pages = sanitizeBookPages(obj.pages);
  const rawPagesRead =
    typeof obj.pagesRead === 'number' && Number.isFinite(obj.pagesRead) && obj.pagesRead >= 0
      ? Math.trunc(obj.pagesRead)
      : 0;
  const pagesRead = pages !== null ? Math.min(rawPagesRead, pages) : rawPagesRead;
  const rating = typeof obj.rating === 'number' && Number.isFinite(obj.rating) && obj.rating > 0
    ? Math.min(10, Math.max(0, Number(obj.rating.toFixed(1))))
    : null;
  const year = typeof obj.year === 'number' && Number.isFinite(obj.year) && obj.year >= 1000 && obj.year <= 2100
    ? Math.trunc(obj.year)
    : null;
  const enrichedSources = Array.isArray(obj.enrichedSources)
    ? obj.enrichedSources.filter(
        (s): s is BookEnrichmentSource => s === 'google-books' || s === 'open-library',
      )
    : undefined;
  const tags = Array.isArray(obj.tags)
    ? obj.tags
        .map((t) => cleanTextField(t))
        .filter(Boolean)
    : undefined;
  const illustrator = normalizeAuthorName(obj.illustrator);
  const publisher = cleanTextField(obj.publisher);
  const series = cleanTextField(obj.series);
  const synopsis = typeof obj.synopsis === 'string' ? decodeEscapedText(obj.synopsis).trim() : '';
  const notes = typeof obj.notes === 'string' ? decodeEscapedText(obj.notes) : null;

  return {
    id,
    title,
    author,
    ...(illustrator ? { illustrator } : {}),
    ...(typeof obj.coverUrl === 'string' && obj.coverUrl.trim()
      ? { coverUrl: obj.coverUrl.trim() }
      : {}),
    ...(synopsis ? { synopsis } : {}),
    ...(year ? { year } : {}),
    ...(publisher ? { publisher } : {}),
    ...(typeof obj.language === 'string' && obj.language.trim()
      ? { language: obj.language.trim() }
      : {}),
    pages,
    pagesRead,
    status,
    rating,
    isbn: typeof obj.isbn === 'string' && obj.isbn.trim() ? obj.isbn.trim() : null,
    dateRead: typeof obj.dateRead === 'string' && obj.dateRead.trim() ? obj.dateRead.trim() : null,
    ...(series ? { series } : {}),
    ...(tags?.length ? { tags } : {}),
    notes,
    ...(typeof obj.googleBooksId === 'string' && obj.googleBooksId.trim()
      ? { googleBooksId: obj.googleBooksId.trim() }
      : {}),
    ...(typeof obj.openLibraryKey === 'string' && obj.openLibraryKey.trim()
      ? { openLibraryKey: obj.openLibraryKey.trim() }
      : {}),
    ...(typeof obj.enrichedAt === 'number' && Number.isFinite(obj.enrichedAt)
      ? { enrichedAt: obj.enrichedAt }
      : {}),
    ...(enrichedSources?.length ? { enrichedSources } : {}),
    source,
    createdAt,
    updatedAt,
  };
}

function sanitizeStore(raw: unknown): BooksStore {
  if (!raw || typeof raw !== 'object') return emptyStore();
  const obj = raw as Record<string, unknown>;
  const books = Array.isArray(obj.books)
    ? (obj.books as unknown[]).map(sanitizeBookEntry).filter((b): b is BookEntry => Boolean(b))
    : [];
  const sessions = Array.isArray(obj.sessions)
    ? obj.sessions.filter(
        (s: unknown): s is BookReadingSession =>
          Boolean(
            s &&
              typeof s === 'object' &&
              typeof (s as BookReadingSession).id === 'string' &&
              typeof (s as BookReadingSession).bookId === 'string',
          ),
      )
    : [];
  const highlights = Array.isArray(obj.highlights)
    ? obj.highlights
        .filter(
          (h: unknown): h is BookHighlight =>
            Boolean(h && typeof h === 'object' && typeof (h as BookHighlight).bookTitle === 'string'),
        )
        .map((h) => ({
          ...h,
          bookTitle: cleanTextField(h.bookTitle),
          author: cleanTextField(h.author) || 'Autor desconhecido',
          text: decodeEscapedText(h.text).trim(),
        }))
    : [];
  return { books: dedupeBooks(books), sessions, highlights };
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

function readLegacyLocalBooksStore(userId?: string | null): BooksStore | null {
  const storage = getStorage();
  if (!storage) return null;
  try {
    const rawText = storage.getItem(getBooksStorageKey(userId));
    if (!rawText) return null;
    return sanitizeStore(JSON.parse(rawText));
  } catch {
    return null;
  }
}

export function readBooksStore(userId?: string | null): BooksStore {
  const mem = getMemoryBooksStore(userId);
  if (mem) return mem;
  const legacy = readLegacyLocalBooksStore(userId);
  if (legacy) {
    setMemoryBooksStore(userId, legacy);
    return legacy;
  }
  return emptyStore();
}

/**
 * Hydrates the full Books store from IndexedDB and transparently migrates any legacy
 * localStorage payload (clearing the bulky legacy key after IDB persistence succeeds).
 */
export async function hydrateBooksStore(userId?: string | null): Promise<BooksStore> {
  const fromIdb = await idbReadBooksStore(userId);
  if (fromIdb) {
    const sanitized = sanitizeStore(fromIdb);
    setMemoryBooksStore(userId, sanitized);
    writeBookStoragePointer(userId, buildBookStoragePointer(sanitized, 'idb'));
    // Free bulky legacy key once IDB holds the canonical copy
    if (hasIndexedDB()) {
      try {
        const storage = getStorage();
        if (storage?.getItem(getBooksStorageKey(userId))) {
          storage.removeItem(getBooksStorageKey(userId));
        }
      } catch {
        // ignore
      }
    }
    return sanitized;
  }

  const legacy = readLegacyLocalBooksStore(userId);
  if (legacy && (legacy.books.length || legacy.sessions.length || legacy.highlights.length)) {
    setMemoryBooksStore(userId, legacy);
    if (hasIndexedDB()) {
      const ok = await idbWriteBooksStore(userId, legacy);
      if (ok) {
        try {
          getStorage()?.removeItem(getBooksStorageKey(userId));
        } catch {
          // ignore
        }
      }
    }
    return legacy;
  }

  return getMemoryBooksStore(userId) || emptyStore();
}

/**
 * Writes the Books store to IndexedDB when available (keeping only a tiny pointer in localStorage).
 * Falls back to localStorage when IndexedDB is unavailable (e.g., Node test runner).
 */
export function writeBooksStore(store: BooksStore, userId?: string | null): boolean {
  setMemoryBooksStore(userId, store);

  if (hasIndexedDB()) {
    writeBookStoragePointer(userId, buildBookStoragePointer(store, 'idb'));
    void idbWriteBooksStore(userId, store).then((ok) => {
      if (ok) {
        try {
          getStorage()?.removeItem(getBooksStorageKey(userId));
        } catch {
          // ignore
        }
      }
    });
    emitBooksUpdated(userId);
    return true;
  }

  const storage = getStorage();
  if (!storage) return false;
  try {
    storage.setItem(getBooksStorageKey(userId), JSON.stringify(store));
    writeBookStoragePointer(userId, buildBookStoragePointer(store, 'local'));
    emitBooksUpdated(userId);
    return true;
  } catch {
    return false;
  }
}

export async function persistBooksStoreAsync(
  store: BooksStore,
  userId?: string | null,
): Promise<boolean> {
  setMemoryBooksStore(userId, store);
  if (hasIndexedDB()) {
    const ok = await idbWriteBooksStore(userId, store);
    if (ok) {
      try {
        getStorage()?.removeItem(getBooksStorageKey(userId));
      } catch {
        // ignore
      }
      emitBooksUpdated(userId);
      return true;
    }
  }
  return writeBooksStore(store, userId);
}

export function readBookPrefs(userId?: string | null): BookUiPrefs {
  const storage = getStorage();
  if (!storage) return { viewMode: 'grid' };
  try {
    const raw = JSON.parse(storage.getItem(getBookPrefsStorageKey(userId)) || '{}');
    return {
      viewMode: raw?.viewMode === 'list' ? 'list' : 'grid',
    };
  } catch {
    return { viewMode: 'grid' };
  }
}

export function writeBookPrefs(prefs: BookUiPrefs, userId?: string | null): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(getBookPrefsStorageKey(userId), JSON.stringify(prefs));
  } catch {
    // ignore
  }
}

export function readBookTimer(userId?: string | null): BookTimerState | null {
  const storage = getStorage();
  if (!storage) return null;
  try {
    const rawText = storage.getItem(getBookTimerStorageKey(userId));
    if (!rawText) return null;
    const raw = JSON.parse(rawText);
    if (!raw || typeof raw !== 'object' || !raw.bookId) return null;
    const running = Boolean(raw.running);
    const startedAt =
      typeof raw.startedAt === 'number' && Number.isFinite(raw.startedAt) && raw.startedAt > 0
        ? raw.startedAt
        : null;
    const elapsedBeforeMs =
      typeof raw.elapsedBeforeMs === 'number' && Number.isFinite(raw.elapsedBeforeMs)
        ? Math.max(0, raw.elapsedBeforeMs)
        : 0;
    return {
      bookId: String(raw.bookId),
      bookTitle: String(raw.bookTitle || ''),
      startedAt: running ? startedAt : null,
      elapsedBeforeMs,
      running: running && Boolean(startedAt),
    };
  } catch {
    return null;
  }
}

export function writeBookTimer(timer: BookTimerState | null, userId?: string | null): boolean {
  const storage = getStorage();
  if (!storage) return false;
  try {
    if (!timer) storage.removeItem(getBookTimerStorageKey(userId));
    else storage.setItem(getBookTimerStorageKey(userId), JSON.stringify(timer));
    emitBooksUpdated(userId);
    return true;
  } catch {
    return false;
  }
}

export function getBookTimerElapsedMs(timer: BookTimerState | null, now = Date.now()): number {
  if (!timer) return 0;
  if (timer.running && timer.startedAt) {
    return Math.max(0, timer.elapsedBeforeMs + Math.max(0, now - timer.startedAt));
  }
  return Math.max(0, timer.elapsedBeforeMs);
}

export function startBookTimer(bookId: string, bookTitle: string, now = Date.now()): BookTimerState {
  return {
    bookId,
    bookTitle,
    startedAt: now,
    elapsedBeforeMs: 0,
    running: true,
  };
}

export function pauseBookTimer(timer: BookTimerState, now = Date.now()): BookTimerState {
  if (!timer.running) return timer;
  return {
    ...timer,
    startedAt: null,
    elapsedBeforeMs: getBookTimerElapsedMs(timer, now),
    running: false,
  };
}

export function resumeBookTimer(timer: BookTimerState, now = Date.now()): BookTimerState {
  if (timer.running) return timer;
  return {
    ...timer,
    startedAt: now,
    running: true,
  };
}

export function buildSessionFromTimer(
  timer: BookTimerState,
  pagesRead = 0,
  note = '',
  now = Date.now(),
): BookReadingSession {
  const elapsedMs = getBookTimerElapsedMs(timer, now);
  const minutes = Math.max(1, Math.round(elapsedMs / 60000));
  return {
    id: `sess:timer:${now}:${Math.random().toString(36).slice(2, 7)}`,
    bookId: timer.bookId,
    bookTitle: timer.bookTitle,
    minutes,
    pagesRead: Math.max(0, Math.trunc(pagesRead || 0)),
    date: new Date(now).toISOString().slice(0, 10),
    ...(note.trim() ? { note: note.trim() } : {}),
    origin: 'timer',
    createdAt: now,
  };
}

export function normBookKey(s: string): string {
  return decodeEscapedText(s)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function makeBookId(title: string, author = ''): string {
  return `book:${normBookKey(title).replace(/\s+/g, '-')}:${normBookKey(author).replace(/\s+/g, '-').slice(0, 24) || 'anon'}`;
}

export function matchBookStatusToken(rawToken: string): BookStatus | null {
  const clean = decodeEscapedText(rawToken)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[_/]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return null;

  // Explicit dropped / abandoned
  if (
    /\b(?:abandon\w*|dropped|desist\w*|largu\w*|parado|dnf|did not finish|nao terminei|pausad\w*)\b/.test(
      clean,
    )
  ) {
    return 'DROPPED';
  }
  // Explicit currently reading (must run before generic "read")
  if (
    /\b(?:currently[- ]?reading|lendo|reading|em andamento|in progress|lendo agora|reading now)\b/.test(
      clean,
    )
  ) {
    return 'READING';
  }
  // Explicit want / to-read / unread (must run before generic "read"/"lido")
  if (
    /\b(?:to[- ]?read|unread|nao lido|nao-lido|quero ler|planejad\w*|planning|want to read|want|vou ler|desejad\w*|wishlist|tbr|para ler)\b/.test(
      clean,
    )
  ) {
    return 'PLANNING';
  }
  // Explicit completed / read
  if (
    /^(?:read|lido|lidos|concluido|concluida|completed|finished|finalizado|finalizada|relido|re-read|reread|sim|true)$/.test(
      clean,
    ) ||
    /\b(?:read|lido|lidos|conclu\w*|finished|completed|finaliz\w*|relido|re-?read)\b/.test(clean)
  ) {
    return 'COMPLETED';
  }
  return null;
}

export function normalizeBookStatus(rawStatus: unknown, fallbackDateRead?: string | null): BookStatus {
  const rawStr = decodeEscapedText(rawStatus).trim();
  if (rawStr) {
    // Handle multi-shelf values like "favorites, read" or "sci-fi; currently-reading"
    const parts = rawStr.split(/[,;|]+/).map((p) => p.trim()).filter(Boolean);
    const matchedStatuses: BookStatus[] = [];
    for (const part of parts) {
      const st = matchBookStatusToken(part);
      if (st) matchedStatuses.push(st);
    }
    if (matchedStatuses.includes('DROPPED')) return 'DROPPED';
    if (matchedStatuses.includes('READING')) return 'READING';
    if (matchedStatuses.includes('COMPLETED')) return 'COMPLETED';
    if (matchedStatuses.includes('PLANNING')) return 'PLANNING';

    // Single string fallback check
    const wholeMatch = matchBookStatusToken(rawStr);
    if (wholeMatch) return wholeMatch;
  }
  if (fallbackDateRead && String(fallbackDateRead).trim()) return 'COMPLETED';
  return 'PLANNING';
}

export function normalizeBookRating(rawRating: unknown): number | null {
  const num = Number(String(rawRating ?? '').replace(',', '.').replace(/[^\d.-]/g, ''));
  if (!Number.isFinite(num) || num <= 0) return null;
  const scaled = num <= 5 ? num * 2 : Math.min(10, num);
  return Number(scaled.toFixed(1));
}

export function parseBookYear(rawYear: unknown): number | null {
  const m = String(rawYear ?? '').match(/\b(1[0-9]{3}|20[0-9]{2}|2100)\b/);
  return m ? Number(m[1]) : null;
}

export function parseBookIsbn(rawIsbn: unknown): string | null {
  const clean = String(rawIsbn ?? '')
    .replace(/^="|"$|[^0-9Xx]/g, '')
    .trim();
  if (clean.length === 10 || clean.length === 13) return clean;
  return null;
}

function mergeTwoBooks(prev: BookEntry, item: BookEntry): BookEntry {
  const mergedSources = Array.from(
    new Set([...(prev.enrichedSources || []), ...(item.enrichedSources || [])]),
  );
  const safePrevPages = sanitizeBookPages(prev.pages);
  const safeItemPages = sanitizeBookPages(item.pages, safePrevPages);
  // Pick a single valid edition page count (never sum pages across editions)
  const mergedPages = safePrevPages ?? safeItemPages ?? null;
  const safePagesRead = Math.max(prev.pagesRead || 0, item.pagesRead || 0);
  const mergedPagesRead =
    mergedPages !== null ? Math.min(safePagesRead, mergedPages) : safePagesRead;
  const normPrevAuthor = normalizeAuthorName(prev.author) || 'Autor desconhecido';
  const normItemAuthor = normalizeAuthorName(item.author);

  return {
    ...prev,
    title: cleanTextField(prev.title || item.title),
    author:
      normPrevAuthor === 'Autor desconhecido' && normItemAuthor && normItemAuthor !== 'Autor desconhecido'
        ? normItemAuthor
        : normPrevAuthor,
    illustrator: normalizeAuthorName(prev.illustrator || item.illustrator) || undefined,
    coverUrl: prev.coverUrl || item.coverUrl || undefined,
    synopsis: prev.synopsis || item.synopsis || undefined,
    year: prev.year ?? item.year ?? undefined,
    publisher: cleanTextField(prev.publisher || item.publisher) || undefined,
    language: prev.language || item.language || undefined,
    pages: mergedPages,
    pagesRead: mergedPagesRead,
    rating: prev.rating ?? item.rating,
    isbn: item.isbn ?? prev.isbn,
    dateRead: item.dateRead ?? prev.dateRead,
    series: cleanTextField(prev.series || item.series) || undefined,
    // Always preserve user's manual notes when already present
    notes: prev.notes?.trim() ? prev.notes : item.notes ?? prev.notes,
    tags: item.tags?.length
      ? Array.from(new Set([...(prev.tags || []), ...item.tags])).slice(0, 12)
      : prev.tags,
    googleBooksId: prev.googleBooksId || item.googleBooksId || undefined,
    openLibraryKey: prev.openLibraryKey || item.openLibraryKey || undefined,
    enrichedAt: item.enrichedAt ?? prev.enrichedAt,
    ...(mergedSources.length ? { enrichedSources: mergedSources } : {}),
    updatedAt: Math.max(prev.updatedAt, item.updatedAt),
  };
}

/**
 * Deduplicates books by normalized ISBN (when valid) or canonical ID (title + author)
 * BEFORE persisting or firing enrichment API calls.
 */
export function dedupeBooks(books: BookEntry[]): BookEntry[] {
  const result: BookEntry[] = [];
  const byId = new Map<string, number>();
  const byIsbn = new Map<string, number>();

  for (const item of books) {
    const normIsbn = parseBookIsbn(item.isbn);
    const hitIdx =
      (normIsbn && byIsbn.has(normIsbn) ? byIsbn.get(normIsbn) : undefined) ??
      (byId.has(item.id) ? byId.get(item.id) : undefined);

    if (hitIdx !== undefined) {
      const merged = mergeTwoBooks(result[hitIdx], item);
      result[hitIdx] = merged;
      byId.set(merged.id, hitIdx);
      const mergedIsbn = parseBookIsbn(merged.isbn);
      if (mergedIsbn) byIsbn.set(mergedIsbn, hitIdx);
    } else {
      const idx = result.length;
      result.push(item);
      byId.set(item.id, idx);
      if (normIsbn) byIsbn.set(normIsbn, idx);
    }
  }

  return result;
}

function detectCsvDelimiter(text: string): ',' | ';' {
  const clean = text.replace(/^\uFEFF/, '');
  const firstLine = clean.split(/\r?\n/)[0] || '';
  let inQuotes = false;
  let commas = 0;
  let semis = 0;
  for (let i = 0; i < firstLine.length; i++) {
    const ch = firstLine[i];
    if (ch === '"') inQuotes = !inQuotes;
    else if (!inQuotes && ch === ',') commas++;
    else if (!inQuotes && ch === ';') semis++;
  }
  return semis > commas ? ';' : ',';
}

export function parseCsvRows(text: string, delimiter?: ',' | ';'): string[][] {
  const sep = delimiter || detectCsvDelimiter(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  const clean = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    const next = clean[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === sep) {
      row.push(field.trim());
      field = '';
    } else if (ch === '\n' || (ch === '\r' && next === '\n')) {
      row.push(field.trim());
      if (row.some((cell) => cell.length > 0)) rows.push(row);
      row = [];
      field = '';
      if (ch === '\r') i++;
    } else if (ch === '\r') {
      row.push(field.trim());
      if (row.some((cell) => cell.length > 0)) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    if (row.some((cell) => cell.length > 0)) rows.push(row);
  }
  return rows;
}

export function parseCalibreOrGoodreadsCsv(
  csvText: string,
  now = Date.now(),
): { format: 'goodreads' | 'calibre' | 'skoob' | 'livrim' | 'generic'; books: BookEntry[] } {
  const rows = parseCsvRows(csvText);
  if (rows.length < 2) return { format: 'generic', books: [] };

  const headers = rows[0].map((h) =>
    cleanTextField(h)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase(),
  );
  const idx = (...candidates: string[]) => {
    for (const c of candidates) {
      const key = c
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();
      const found = headers.indexOf(key);
      if (found >= 0) return found;
    }
    return -1;
  };
  const allIdxs = (...candidates: string[]) => {
    const out: number[] = [];
    for (const c of candidates) {
      const key = c
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();
      const found = headers.indexOf(key);
      if (found >= 0 && !out.includes(found)) out.push(found);
    }
    return out;
  };

  const isLivrim = idx('status atlas', 'status_atlas', 'livrim id', 'livrim_id') >= 0;
  const isGoodreads = idx('exclusive shelf', 'goodreads id', 'book id') >= 0 && !isLivrim;
  const isCalibre = idx('author_sort', 'title_sort', 'uuid') >= 0 && !isGoodreads && !isLivrim;
  const isSkoob =
    !isGoodreads &&
    !isCalibre &&
    !isLivrim &&
    (idx('estante', 'skoob_id', 'skoob id', 'data_leitura', 'meu status', 'resenha') >= 0 ||
      (idx('titulo', 'title') >= 0 && idx('autor', 'author') >= 0 && idx('nota', 'rating') >= 0));
  const format: 'goodreads' | 'calibre' | 'skoob' | 'livrim' | 'generic' = isLivrim
    ? 'livrim'
    : isGoodreads
      ? 'goodreads'
      : isCalibre
        ? 'calibre'
        : isSkoob
          ? 'skoob'
          : 'generic';

  const titleCol = idx('title', 'titulo', 'nome', 'book', 'livro');
  const authorCol = idx('author', 'authors', 'autor', 'autores', 'escritor');
  const illustratorCol = idx('illustrator', 'ilustrador', 'artista', 'artist');
  const seriesCol = idx('series', 'serie', 'colecao', 'collection');
  const pagesCol = idx('number of pages', 'pages', 'paginas', 'num_pages', 'total_paginas');
  const pagesReadCol = idx('pages_read', 'paginas_lidas', 'progresso');
  const ratingCol = idx('my rating', 'rating', 'nota', 'avaliacao', 'my_rating');
  // Priority list of status/shelf columns (row-level fallback ensures non-empty match)
  const statusCols = allIdxs(
    'status atlas',
    'status_atlas',
    'exclusive shelf',
    'status',
    'meu status',
    'estante',
    'shelf',
    'shelves',
    'bookshelves',
    'lido',
  );
  const dateReadCol = idx('date read', 'data de leitura', 'data_leitura', 'finished_at');
  const yearCol = idx('year', 'ano', 'year published', 'original publication year', 'pubdate');
  const isbn13Col = idx('isbn13', 'isbn_13');
  const isbn10Col = idx('isbn', 'isbn10', 'isbn_10');
  const coverCol = idx('cover', 'coverurl', 'cover_url', 'capa', 'image', 'imagem');
  const synopsisCol = idx('synopsis', 'sinopse', 'description', 'descricao');
  const publisherCol = idx('publisher', 'editora');
  const tagsCol = idx('tags', 'generos', 'genero', 'categorias', 'bookshelves', 'shelves');
  const notesCol = idx('my review', 'comments', 'notas', 'resenha', 'review', 'notes');

  if (titleCol < 0) return { format, books: [] };

  const books: BookEntry[] = [];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    const title = cleanTextField(r[titleCol]);
    if (!title) continue;
    const author = authorCol >= 0 ? normalizeAuthorName(r[authorCol]) : '';
    const illustrator = illustratorCol >= 0 ? normalizeAuthorName(r[illustratorCol]) || null : null;
    const series = seriesCol >= 0 ? cleanTextField(r[seriesCol]) || null : null;
    const pagesSanitized = pagesCol >= 0 ? sanitizeBookPages(r[pagesCol]) : null;
    const pagesReadRaw = pagesReadCol >= 0 ? Number(String(r[pagesReadCol] || '').replace(/[^\d]/g, '')) : 0;
    const dateRead =
      dateReadCol >= 0 && r[dateReadCol]
        ? String(r[dateReadCol]).replace(/\//g, '-').slice(0, 10)
        : null;

    // Resolve status deterministically across prioritized columns (never silently drop valid shelves)
    let resolvedStatus: BookStatus | null = null;
    for (const col of statusCols) {
      const cell = r[col];
      if (!cell || !cell.trim()) continue;
      const parts = decodeEscapedText(cell).split(/[,;|]+/).map((p) => p.trim()).filter(Boolean);
      const hits = parts.map(matchBookStatusToken).filter((x): x is BookStatus => x !== null);
      if (hits.includes('DROPPED')) {
        resolvedStatus = 'DROPPED';
        break;
      }
      if (hits.includes('READING')) {
        resolvedStatus = 'READING';
        break;
      }
      if (hits.includes('COMPLETED')) {
        resolvedStatus = 'COMPLETED';
        break;
      }
      if (hits.includes('PLANNING')) {
        resolvedStatus = 'PLANNING';
        break;
      }
    }
    const status = resolvedStatus ?? normalizeBookStatus('', dateRead);

    // Prefer ISBN-13 when valid, falling back to ISBN-10 (common in Goodreads CSV where ISBN13 may be blank)
    const isbn =
      (isbn13Col >= 0 ? parseBookIsbn(r[isbn13Col]) : null) ||
      (isbn10Col >= 0 ? parseBookIsbn(r[isbn10Col]) : null);
    const year = yearCol >= 0 ? parseBookYear(r[yearCol]) : null;
    const coverRaw = coverCol >= 0 ? decodeEscapedText(r[coverCol]).trim() : '';
    const coverUrl = /^https?:\/\//i.test(coverRaw)
      ? coverRaw.replace(/^http:\/\//i, 'https://')
      : null;
    const synopsis = synopsisCol >= 0 && r[synopsisCol]
      ? decodeEscapedText(r[synopsisCol]).trim().slice(0, 2000)
      : null;
    const publisher = publisherCol >= 0 && r[publisherCol] ? cleanTextField(r[publisherCol]) : null;
    const tags =
      tagsCol >= 0 && r[tagsCol]
        ? decodeEscapedText(r[tagsCol])
            .split(/[,;]/)
            .map((t) => cleanTextField(t))
            .filter(Boolean)
            .slice(0, 8)
        : undefined;
    const notes = notesCol >= 0 && r[notesCol]
      ? decodeEscapedText(r[notesCol]).trim().slice(0, 1000)
      : null;
    const normalizedRating = ratingCol >= 0 ? normalizeBookRating(r[ratingCol]) : null;

    books.push({
      id: makeBookId(title, author),
      title,
      author: author || 'Autor desconhecido',
      ...(illustrator ? { illustrator } : {}),
      ...(series ? { series } : {}),
      ...(coverUrl ? { coverUrl } : {}),
      ...(synopsis ? { synopsis } : {}),
      ...(year ? { year } : {}),
      ...(publisher ? { publisher } : {}),
      pages: pagesSanitized,
      pagesRead:
        status === 'COMPLETED' && pagesSanitized
          ? pagesSanitized
          : pagesReadRaw > 0
            ? pagesSanitized
              ? Math.min(pagesReadRaw, pagesSanitized)
              : pagesReadRaw
            : 0,
      status,
      rating: normalizedRating,
      isbn,
      dateRead,
      ...(tags?.length ? { tags } : {}),
      notes,
      source: format === 'generic' ? 'manual' : format,
      createdAt: now,
      updatedAt: now,
    });
  }
  return { format, books: dedupeBooks(books) };
}

export function parseSkoobJson(
  jsonText: string,
  now = Date.now(),
): { format: 'skoob'; books: BookEntry[] } {
  const clean = jsonText.replace(/^\uFEFF/, '').trim();
  if (!clean) return { format: 'skoob', books: [] };
  let parsed: unknown;
  try {
    parsed = JSON.parse(clean);
  } catch {
    return { format: 'skoob', books: [] };
  }

  const list: unknown[] = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object'
      ? Array.isArray((parsed as Record<string, unknown>).books)
        ? ((parsed as Record<string, unknown>).books as unknown[])
        : Array.isArray((parsed as Record<string, unknown>).livros)
          ? ((parsed as Record<string, unknown>).livros as unknown[])
          : Array.isArray((parsed as Record<string, unknown>).data)
            ? ((parsed as Record<string, unknown>).data as unknown[])
            : Array.isArray((parsed as Record<string, unknown>).items)
              ? ((parsed as Record<string, unknown>).items as unknown[])
              : [parsed]
      : [];

  const pickString = (obj: Record<string, unknown>, keys: string[]): string => {
    for (const k of keys) {
      const val = obj[k];
      if (typeof val === 'string' && val.trim()) return decodeEscapedText(val).trim();
      if (Array.isArray(val) && val.length > 0) {
        const joined = val
          .map((x) => (typeof x === 'string' ? cleanTextField(x) : ''))
          .filter(Boolean)
          .join(', ');
        if (joined) return joined;
      }
    }
    return '';
  };

  const books: BookEntry[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const title = cleanTextField(pickString(obj, ['title', 'titulo', 'título', 'nome', 'livro', 'name']));
    if (!title) continue;
    const author =
      normalizeAuthorName(pickString(obj, ['author', 'authors', 'autor', 'autores', 'escritor'])) ||
      'Autor desconhecido';
    const illustrator =
      normalizeAuthorName(pickString(obj, ['illustrator', 'ilustrador', 'artist', 'artista'])) || null;
    const coverRaw = pickString(obj, ['coverUrl', 'cover_url', 'cover', 'capa', 'capa_grande', 'capa_media', 'image']);
    const coverUrl = /^https?:\/\//i.test(coverRaw) ? coverRaw.replace(/^http:\/\//i, 'https://') : null;
    const synopsis = pickString(obj, ['synopsis', 'sinopse', 'description', 'descricao', 'descrição']) || null;
    const publisher = cleanTextField(pickString(obj, ['publisher', 'editora'])) || null;
    const series = cleanTextField(pickString(obj, ['series', 'serie', 'série', 'colecao', 'coleção', 'collection'])) || null;
    const isbn = parseBookIsbn(obj.isbn13 ?? obj.isbn_13 ?? obj.isbn ?? obj.isbn10);
    const year = parseBookYear(obj.year ?? obj.ano ?? obj.pubdate ?? obj.publishedDate);
    const pages = sanitizeBookPages(obj.pages ?? obj.paginas ?? obj['páginas'] ?? obj.num_pages);
    const dateReadRaw = pickString(obj, ['dateRead', 'date_read', 'data_leitura', 'dataLeitura', 'finishedAt']);
    const dateRead = dateReadRaw ? dateReadRaw.replace(/\//g, '-').slice(0, 10) : null;
    const statusRaw =
      obj['Status Atlas'] ??
      obj.statusAtlas ??
      obj.status_atlas ??
      obj['Exclusive Shelf'] ??
      obj.exclusiveShelf ??
      obj.exclusive_shelf ??
      obj.status ??
      obj.meuStatus ??
      obj.meu_status ??
      obj.estante ??
      obj.shelf ??
      obj.Shelves ??
      obj.shelves ??
      obj.Bookshelves ??
      obj.bookshelves ??
      obj.lido;
    const status = normalizeBookStatus(statusRaw, dateRead);
    const rating = normalizeBookRating(obj.rating ?? obj.nota ?? obj.avaliacao ?? obj['avaliação'] ?? obj.my_rating);
    const notes = pickString(obj, ['notes', 'notas', 'resenha', 'review', 'my_review']) || null;
    const tagsRaw = obj.tags ?? obj.genres ?? obj.generos ?? obj['gêneros'];
    const tags = Array.isArray(tagsRaw)
      ? tagsRaw.map((t) => cleanTextField(t)).filter(Boolean).slice(0, 8)
      : typeof tagsRaw === 'string' && tagsRaw.trim()
        ? decodeEscapedText(tagsRaw).split(/[,;]/).map((t) => cleanTextField(t)).filter(Boolean).slice(0, 8)
        : undefined;

    books.push({
      id: makeBookId(title, author),
      title,
      author,
      ...(illustrator ? { illustrator } : {}),
      ...(series ? { series } : {}),
      ...(coverUrl ? { coverUrl } : {}),
      ...(synopsis ? { synopsis: synopsis.slice(0, 2000) } : {}),
      ...(year ? { year } : {}),
      ...(publisher ? { publisher } : {}),
      pages,
      pagesRead: status === 'COMPLETED' && pages ? pages : 0,
      status,
      rating,
      isbn,
      dateRead,
      ...(tags?.length ? { tags } : {}),
      notes,
      source: 'skoob',
      createdAt: now,
      updatedAt: now,
    });
  }

  return { format: 'skoob', books: dedupeBooks(books) };
}

export function parseKindleClippings(
  text: string,
  now = Date.now(),
): { highlights: BookHighlight[]; books: BookEntry[] } {
  const blocks = text
    .replace(/^\uFEFF/, '')
    .split(/={5,}/)
    .map((b) => b.trim())
    .filter(Boolean);

  const highlights: BookHighlight[] = [];
  const booksMap = new Map<string, BookEntry>();
  const seenHighlightKeys = new Set<string>();

  for (const block of blocks) {
    const lines = block
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
    if (lines.length < 2) continue;

    const header = cleanTextField(lines[0]);
    const metaLine = lines[1];
    const body = decodeEscapedText(lines.slice(2).join(' ')).trim();
    const authorMatch = header.match(/^(.*?)\s*\(([^()]+)\)\s*$/);
    const title = cleanTextField(authorMatch ? authorMatch[1] : header);
    const author = normalizeAuthorName(authorMatch ? authorMatch[2] : 'Autor desconhecido') || 'Autor desconhecido';
    if (!title) continue;

    const type: BookHighlight['type'] = /note|nota/i.test(metaLine)
      ? 'note'
      : /bookmark|marcador/i.test(metaLine)
        ? 'bookmark'
        : 'highlight';
    const pageMatch = metaLine.match(/(?:page|página|pagina)\s+([\d-]+)/i);
    const locMatch = metaLine.match(/(?:location|posição|posicao|pos\.?)\s+([\d-]+)/i);
    const dateMatch = metaLine.match(/(?:Added on|Adicionado em)\s+(.+)$/i);

    const bookId = makeBookId(title, author);
    if (!booksMap.has(bookId)) {
      booksMap.set(bookId, {
        id: bookId,
        title,
        author,
        status: 'READING',
        source: 'kindle',
        createdAt: now,
        updatedAt: now,
      });
    }

    if (type !== 'bookmark' && !body) continue;
    const dedup = `${normBookKey(title)}|${locMatch?.[1] || ''}|${normBookKey(body).slice(0, 60)}`;
    if (seenHighlightKeys.has(dedup)) continue;
    seenHighlightKeys.add(dedup);

    highlights.push({
      id: `hl:${dedup.replace(/[^a-z0-9|]/g, '').slice(0, 48)}:${highlights.length}`,
      bookTitle: title,
      author,
      type,
      page: pageMatch?.[1] ?? null,
      location: locMatch?.[1] ?? null,
      addedAt: dateMatch?.[1]?.trim() ?? null,
      text: body || '[Marcador]',
    });
  }

  return { highlights, books: dedupeBooks([...booksMap.values()]) };
}

export function mergeImportedBooks(existing: BookEntry[], incoming: BookEntry[]): {
  books: BookEntry[];
  added: number;
  updated: number;
} {
  const result = dedupeBooks(existing);
  const byId = new Map<string, number>();
  const byIsbn = new Map<string, number>();
  result.forEach((b, i) => {
    byId.set(b.id, i);
    const isbn = parseBookIsbn(b.isbn);
    if (isbn) byIsbn.set(isbn, i);
  });

  let added = 0;
  let updated = 0;
  for (const item of dedupeBooks(incoming)) {
    const isbn = parseBookIsbn(item.isbn);
    const prevIdx =
      (isbn && byIsbn.has(isbn) ? byIsbn.get(isbn) : undefined) ??
      (byId.has(item.id) ? byId.get(item.id) : undefined);

    if (prevIdx === undefined) {
      const idx = result.length;
      result.push(item);
      byId.set(item.id, idx);
      if (isbn) byIsbn.set(isbn, idx);
      added++;
    } else {
      const merged = mergeTwoBooks(result[prevIdx], item);
      result[prevIdx] = merged;
      byId.set(merged.id, prevIdx);
      const mergedIsbn = parseBookIsbn(merged.isbn);
      if (mergedIsbn) byIsbn.set(mergedIsbn, prevIdx);
      updated++;
    }
  }
  return { books: result, added, updated };
}

export function mergeImportedHighlights(
  existing: BookHighlight[],
  incoming: BookHighlight[],
): { highlights: BookHighlight[]; added: number } {
  const seen = new Set(
    existing.map((h) => `${normBookKey(h.bookTitle)}|${h.location || ''}|${normBookKey(h.text).slice(0, 60)}`),
  );
  const next = [...existing];
  let added = 0;
  for (const hl of incoming) {
    const key = `${normBookKey(hl.bookTitle)}|${hl.location || ''}|${normBookKey(hl.text).slice(0, 60)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    next.push(hl);
    added++;
  }
  return { highlights: next, added };
}

export function extractBookFranchiseRoot(title: string): string {
  return decodeEscapedText(title)
    .replace(/\s*\([^)]*\)\s*/g, ' ')
    .split(/\s*[:—–-]\s*/)[0]
    .replace(/\b(?:vol(?:ume)?|livro|book|parte|part|tomo)\s*\d+\b/gi, '')
    .replace(/\b(?:i{1,3}|iv|v|vi{0,3}|ix|x)\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}
