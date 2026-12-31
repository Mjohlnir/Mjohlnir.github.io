export type BookStatus = 'READING' | 'COMPLETED' | 'PLANNING';
export type BookSource = 'manual' | 'goodreads' | 'calibre' | 'kindle' | 'skoob';
export type BookEnrichmentSource = 'google-books' | 'open-library';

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

export const BOOKS_UPDATED_EVENT = 'atlas-books-updated';

export function getBooksStorageKey(userId?: string | null): string {
  return `atlas-books-v1:${userId || 'local'}`;
}

export function getBookTimerStorageKey(userId?: string | null): string {
  return `atlas-books-timer-v1:${userId || 'local'}`;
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

function sanitizeBookEntry(raw: unknown): BookEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const title = typeof obj.title === 'string' ? obj.title.trim() : '';
  if (!title) return null;
  const author = typeof obj.author === 'string' && obj.author.trim()
    ? obj.author.trim()
    : 'Autor desconhecido';
  const id = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : makeBookId(title, author);
  const status: BookStatus =
    obj.status === 'READING' || obj.status === 'COMPLETED' || obj.status === 'PLANNING'
      ? obj.status
      : 'PLANNING';
  const source: BookSource =
    obj.source === 'manual' ||
    obj.source === 'goodreads' ||
    obj.source === 'calibre' ||
    obj.source === 'kindle' ||
    obj.source === 'skoob'
      ? obj.source
      : 'manual';
  const now = Date.now();
  const createdAt = typeof obj.createdAt === 'number' && Number.isFinite(obj.createdAt) ? obj.createdAt : now;
  const updatedAt = typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt) ? obj.updatedAt : createdAt;
  const pages = typeof obj.pages === 'number' && Number.isFinite(obj.pages) && obj.pages > 0
    ? Math.trunc(obj.pages)
    : null;
  const pagesRead = typeof obj.pagesRead === 'number' && Number.isFinite(obj.pagesRead) && obj.pagesRead >= 0
    ? Math.trunc(obj.pagesRead)
    : 0;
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
    ? obj.tags.filter((t): t is string => typeof t === 'string' && t.trim().length > 0).map((t) => t.trim())
    : undefined;

  return {
    id,
    title,
    author,
    ...(typeof obj.illustrator === 'string' && obj.illustrator.trim()
      ? { illustrator: obj.illustrator.trim() }
      : {}),
    ...(typeof obj.coverUrl === 'string' && obj.coverUrl.trim()
      ? { coverUrl: obj.coverUrl.trim() }
      : {}),
    ...(typeof obj.synopsis === 'string' && obj.synopsis.trim()
      ? { synopsis: obj.synopsis.trim() }
      : {}),
    ...(year ? { year } : {}),
    ...(typeof obj.publisher === 'string' && obj.publisher.trim()
      ? { publisher: obj.publisher.trim() }
      : {}),
    ...(typeof obj.language === 'string' && obj.language.trim()
      ? { language: obj.language.trim() }
      : {}),
    pages,
    pagesRead,
    status,
    rating,
    isbn: typeof obj.isbn === 'string' && obj.isbn.trim() ? obj.isbn.trim() : null,
    dateRead: typeof obj.dateRead === 'string' && obj.dateRead.trim() ? obj.dateRead.trim() : null,
    ...(tags?.length ? { tags } : {}),
    notes: typeof obj.notes === 'string' ? obj.notes : null,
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

function getStorage(): Storage | null {
  try {
    if (typeof localStorage !== 'undefined') return localStorage;
    if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
  } catch {
    return null;
  }
  return null;
}

export function readBooksStore(userId?: string | null): BooksStore {
  const storage = getStorage();
  if (!storage) return emptyStore();
  try {
    const rawText = storage.getItem(getBooksStorageKey(userId));
    if (!rawText) return emptyStore();
    const raw = JSON.parse(rawText);
    if (!raw || typeof raw !== 'object') return emptyStore();
    const books = Array.isArray(raw.books)
      ? (raw.books as unknown[]).map(sanitizeBookEntry).filter((b): b is BookEntry => Boolean(b))
      : [];
    const sessions = Array.isArray(raw.sessions)
      ? raw.sessions.filter(
          (s: unknown): s is BookReadingSession =>
            Boolean(s && typeof s === 'object' && typeof (s as BookReadingSession).id === 'string' && typeof (s as BookReadingSession).bookId === 'string'),
        )
      : [];
    const highlights = Array.isArray(raw.highlights)
      ? raw.highlights.filter(
          (h: unknown): h is BookHighlight =>
            Boolean(h && typeof h === 'object' && typeof (h as BookHighlight).bookTitle === 'string'),
        )
      : [];
    return { books, sessions, highlights };
  } catch {
    return emptyStore();
  }
}

export function writeBooksStore(store: BooksStore, userId?: string | null): boolean {
  const storage = getStorage();
  if (!storage) return false;
  try {
    storage.setItem(getBooksStorageKey(userId), JSON.stringify(store));
    emitBooksUpdated(userId);
    return true;
  } catch {
    return false;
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
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function makeBookId(title: string, author = ''): string {
  return `book:${normBookKey(title).replace(/\s+/g, '-')}:${normBookKey(author).replace(/\s+/g, '-').slice(0, 24) || 'anon'}`;
}

export function normalizeBookStatus(rawStatus: unknown, fallbackDateRead?: string | null): BookStatus {
  const shelfRaw = String(rawStatus || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
  if (/currently[- _]?reading|\blendo\b|\breading\b|em andamento/.test(shelfRaw)) return 'READING';
  if (/to[- _]?read|quero ler|planning|want|vou ler|desejado|favorit/.test(shelfRaw) && !/\blido\b/.test(shelfRaw)) {
    return 'PLANNING';
  }
  if (/\bread\b|\blido\b|conclu|finished|completed|finaliz/.test(shelfRaw)) return 'COMPLETED';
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
): { format: 'goodreads' | 'calibre' | 'skoob' | 'generic'; books: BookEntry[] } {
  const rows = parseCsvRows(csvText);
  if (rows.length < 2) return { format: 'generic', books: [] };

  const headers = rows[0].map((h) =>
    h
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim(),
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

  const isGoodreads = idx('exclusive shelf', 'goodreads id', 'book id') >= 0;
  const isCalibre = idx('author_sort', 'title_sort', 'uuid') >= 0 && !isGoodreads;
  const isSkoob =
    !isGoodreads &&
    !isCalibre &&
    (idx('estante', 'skoob_id', 'skoob id', 'data_leitura', 'meu status', 'resenha') >= 0 ||
      (idx('titulo', 'title') >= 0 && idx('autor', 'author') >= 0 && idx('nota', 'rating') >= 0));
  const format: 'goodreads' | 'calibre' | 'skoob' | 'generic' = isGoodreads
    ? 'goodreads'
    : isCalibre
      ? 'calibre'
      : isSkoob
        ? 'skoob'
        : 'generic';

  const titleCol = idx('title', 'titulo', 'nome', 'book', 'livro');
  const authorCol = idx('author', 'authors', 'autor', 'autores', 'escritor');
  const illustratorCol = idx('illustrator', 'ilustrador', 'artista', 'artist');
  const pagesCol = idx('number of pages', 'pages', 'paginas', 'num_pages', 'total_paginas');
  const pagesReadCol = idx('pages_read', 'paginas_lidas', 'progresso');
  const ratingCol = idx('my rating', 'rating', 'nota', 'avaliacao', 'my_rating');
  const shelfCol = idx('exclusive shelf', 'bookshelves', 'status', 'shelf', 'estante', 'meu status', 'lido');
  const dateReadCol = idx('date read', 'data de leitura', 'data_leitura', 'finished_at');
  const yearCol = idx('year', 'ano', 'year published', 'original publication year', 'pubdate');
  const isbnCol = idx('isbn13', 'isbn_13', 'isbn', 'isbn10');
  const coverCol = idx('cover', 'coverurl', 'cover_url', 'capa', 'image', 'imagem');
  const synopsisCol = idx('synopsis', 'sinopse', 'description', 'descricao');
  const publisherCol = idx('publisher', 'editora');
  const tagsCol = idx('tags', 'bookshelves', 'generos', 'genero', 'categorias');
  const notesCol = idx('my review', 'comments', 'notas', 'resenha', 'review', 'notes');

  if (titleCol < 0) return { format, books: [] };

  const books: BookEntry[] = [];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    const title = (r[titleCol] || '').trim();
    if (!title) continue;
    const author = authorCol >= 0 ? (r[authorCol] || '').replace(/\s*&\s*/g, ', ').trim() : '';
    const illustrator = illustratorCol >= 0 ? (r[illustratorCol] || '').trim() || null : null;
    const pagesRaw = pagesCol >= 0 ? Number(String(r[pagesCol] || '').replace(/[^\d]/g, '')) : 0;
    const pagesReadRaw = pagesReadCol >= 0 ? Number(String(r[pagesReadCol] || '').replace(/[^\d]/g, '')) : 0;
    const dateRead =
      dateReadCol >= 0 && r[dateReadCol]
        ? String(r[dateReadCol]).replace(/\//g, '-').slice(0, 10)
        : null;
    const status = normalizeBookStatus(shelfCol >= 0 ? r[shelfCol] : '', dateRead);
    const isbn = isbnCol >= 0 ? parseBookIsbn(r[isbnCol]) : null;
    const year = yearCol >= 0 ? parseBookYear(r[yearCol]) : null;
    const coverUrl = coverCol >= 0 && /^https?:\/\//i.test(r[coverCol] || '')
      ? (r[coverCol] || '').replace(/^http:\/\//i, 'https://').trim()
      : null;
    const synopsis = synopsisCol >= 0 && r[synopsisCol] ? r[synopsisCol].trim().slice(0, 2000) : null;
    const publisher = publisherCol >= 0 && r[publisherCol] ? r[publisherCol].trim() : null;
    const tags =
      tagsCol >= 0 && r[tagsCol]
        ? r[tagsCol]
            .split(/[,;]/)
            .map((t) => t.trim())
            .filter(Boolean)
            .slice(0, 8)
        : undefined;
    const notes = notesCol >= 0 && r[notesCol] ? r[notesCol].trim().slice(0, 1000) : null;
    const normalizedRating = ratingCol >= 0 ? normalizeBookRating(r[ratingCol]) : null;

    books.push({
      id: makeBookId(title, author),
      title,
      author: author || 'Autor desconhecido',
      ...(illustrator ? { illustrator } : {}),
      ...(coverUrl ? { coverUrl } : {}),
      ...(synopsis ? { synopsis } : {}),
      ...(year ? { year } : {}),
      ...(publisher ? { publisher } : {}),
      pages: pagesRaw > 0 ? pagesRaw : null,
      pagesRead:
        status === 'COMPLETED' && pagesRaw > 0
          ? pagesRaw
          : pagesReadRaw > 0
            ? pagesReadRaw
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
  return { format, books };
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
      if (typeof val === 'string' && val.trim()) return val.trim();
      if (Array.isArray(val) && val.length > 0) {
        const joined = val.map((x) => (typeof x === 'string' ? x.trim() : '')).filter(Boolean).join(', ');
        if (joined) return joined;
      }
    }
    return '';
  };

  const books: BookEntry[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const title = pickString(obj, ['title', 'titulo', 'título', 'nome', 'livro', 'name']);
    if (!title) continue;
    const author = pickString(obj, ['author', 'authors', 'autor', 'autores', 'escritor']) || 'Autor desconhecido';
    const illustrator = pickString(obj, ['illustrator', 'ilustrador', 'artist', 'artista']) || null;
    const coverRaw = pickString(obj, ['coverUrl', 'cover_url', 'cover', 'capa', 'capa_grande', 'capa_media', 'image']);
    const coverUrl = /^https?:\/\//i.test(coverRaw) ? coverRaw.replace(/^http:\/\//i, 'https://') : null;
    const synopsis = pickString(obj, ['synopsis', 'sinopse', 'description', 'descricao', 'descrição']) || null;
    const publisher = pickString(obj, ['publisher', 'editora']) || null;
    const isbn = parseBookIsbn(obj.isbn13 ?? obj.isbn_13 ?? obj.isbn ?? obj.isbn10);
    const year = parseBookYear(obj.year ?? obj.ano ?? obj.pubdate ?? obj.publishedDate);
    const pagesRaw = Number(String(obj.pages ?? obj.paginas ?? obj['páginas'] ?? obj.num_pages ?? '').replace(/[^\d]/g, ''));
    const pages = pagesRaw > 0 && Number.isFinite(pagesRaw) ? pagesRaw : null;
    const dateReadRaw = pickString(obj, ['dateRead', 'date_read', 'data_leitura', 'dataLeitura', 'finishedAt']);
    const dateRead = dateReadRaw ? dateReadRaw.replace(/\//g, '-').slice(0, 10) : null;
    const statusRaw = obj.status ?? obj.estante ?? obj.shelf ?? obj.lido ?? obj.exclusive_shelf;
    const status = normalizeBookStatus(statusRaw, dateRead);
    const rating = normalizeBookRating(obj.rating ?? obj.nota ?? obj.avaliacao ?? obj['avaliação'] ?? obj.my_rating);
    const notes = pickString(obj, ['notes', 'notas', 'resenha', 'review', 'my_review']) || null;
    const tagsRaw = obj.tags ?? obj.genres ?? obj.generos ?? obj['gêneros'];
    const tags = Array.isArray(tagsRaw)
      ? tagsRaw.map((t) => String(t || '').trim()).filter(Boolean).slice(0, 8)
      : typeof tagsRaw === 'string' && tagsRaw.trim()
        ? tagsRaw.split(/[,;]/).map((t) => t.trim()).filter(Boolean).slice(0, 8)
        : undefined;

    books.push({
      id: makeBookId(title, author),
      title,
      author,
      ...(illustrator ? { illustrator } : {}),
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

  return { format: 'skoob', books };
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

    const header = lines[0];
    const metaLine = lines[1];
    const body = lines.slice(2).join(' ').trim();
    const authorMatch = header.match(/^(.*?)\s*\(([^()]+)\)\s*$/);
    const title = (authorMatch ? authorMatch[1] : header).trim();
    const author = (authorMatch ? authorMatch[2] : 'Autor desconhecido').trim();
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

  return { highlights, books: [...booksMap.values()] };
}

export function mergeImportedBooks(existing: BookEntry[], incoming: BookEntry[]): {
  books: BookEntry[];
  added: number;
  updated: number;
} {
  const byId = new Map(existing.map((b) => [b.id, b]));
  let added = 0;
  let updated = 0;
  for (const item of incoming) {
    const prev = byId.get(item.id);
    if (!prev) {
      byId.set(item.id, item);
      added++;
    } else {
      const mergedSources = Array.from(
        new Set([...(prev.enrichedSources || []), ...(item.enrichedSources || [])]),
      );
      byId.set(item.id, {
        ...prev,
        author:
          prev.author === 'Autor desconhecido' && item.author && item.author !== 'Autor desconhecido'
            ? item.author
            : prev.author,
        illustrator: prev.illustrator || item.illustrator || undefined,
        coverUrl: prev.coverUrl || item.coverUrl || undefined,
        synopsis: prev.synopsis || item.synopsis || undefined,
        year: prev.year ?? item.year ?? undefined,
        publisher: prev.publisher || item.publisher || undefined,
        language: prev.language || item.language || undefined,
        pages: item.pages ?? prev.pages,
        pagesRead: Math.max(prev.pagesRead || 0, item.pagesRead || 0),
        rating: prev.rating ?? item.rating,
        isbn: item.isbn ?? prev.isbn,
        dateRead: item.dateRead ?? prev.dateRead,
        notes: prev.notes?.trim() ? prev.notes : item.notes ?? prev.notes,
        tags: item.tags?.length ? Array.from(new Set([...(prev.tags || []), ...item.tags])).slice(0, 12) : prev.tags,
        googleBooksId: prev.googleBooksId || item.googleBooksId || undefined,
        openLibraryKey: prev.openLibraryKey || item.openLibraryKey || undefined,
        enrichedAt: item.enrichedAt ?? prev.enrichedAt,
        ...(mergedSources.length ? { enrichedSources: mergedSources } : {}),
        updatedAt: Math.max(prev.updatedAt, item.updatedAt),
      });
      updated++;
    }
  }
  return { books: [...byId.values()], added, updated };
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
  return title
    .replace(/\s*\([^)]*\)\s*/g, ' ')
    .split(/\s*[:—–-]\s*/)[0]
    .replace(/\b(?:vol(?:ume)?|livro|book|parte|part|tomo)\s*\d+\b/gi, '')
    .replace(/\b(?:i{1,3}|iv|v|vi{0,3}|ix|x)\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}
