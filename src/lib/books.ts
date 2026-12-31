export type BookStatus = 'READING' | 'COMPLETED' | 'PLANNING';

export interface BookEntry {
  id: string;
  title: string;
  author: string;
  pages?: number | null;
  pagesRead?: number;
  status: BookStatus;
  rating?: number | null;
  isbn?: string | null;
  dateRead?: string | null;
  tags?: string[];
  notes?: string | null;
  source: 'manual' | 'goodreads' | 'calibre' | 'kindle';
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

export function getBooksStorageKey(userId?: string | null): string {
  return `atlas-books-v1:${userId || 'local'}`;
}

export function getBookTimerStorageKey(userId?: string | null): string {
  return `atlas-books-timer-v1:${userId || 'local'}`;
}

function emptyStore(): BooksStore {
  return { books: [], sessions: [], highlights: [] };
}

export function readBooksStore(userId?: string | null): BooksStore {
  if (typeof window === 'undefined') return emptyStore();
  try {
    const raw = JSON.parse(localStorage.getItem(getBooksStorageKey(userId)) || 'null');
    if (!raw || typeof raw !== 'object') return emptyStore();
    return {
      books: Array.isArray(raw.books) ? raw.books : [],
      sessions: Array.isArray(raw.sessions) ? raw.sessions : [],
      highlights: Array.isArray(raw.highlights) ? raw.highlights : [],
    };
  } catch {
    return emptyStore();
  }
}

export function writeBooksStore(store: BooksStore, userId?: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(getBooksStorageKey(userId), JSON.stringify(store));
  } catch {
    // ignore storage quota errors
  }
}

export function readBookTimer(userId?: string | null): BookTimerState | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = JSON.parse(localStorage.getItem(getBookTimerStorageKey(userId)) || 'null');
    if (!raw || typeof raw !== 'object' || !raw.bookId) return null;
    return {
      bookId: String(raw.bookId),
      bookTitle: String(raw.bookTitle || ''),
      startedAt: typeof raw.startedAt === 'number' ? raw.startedAt : null,
      elapsedBeforeMs: typeof raw.elapsedBeforeMs === 'number' ? Math.max(0, raw.elapsedBeforeMs) : 0,
      running: Boolean(raw.running),
    };
  } catch {
    return null;
  }
}

export function writeBookTimer(timer: BookTimerState | null, userId?: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (!timer) localStorage.removeItem(getBookTimerStorageKey(userId));
    else localStorage.setItem(getBookTimerStorageKey(userId), JSON.stringify(timer));
  } catch {
    // ignore
  }
}

export function getBookTimerElapsedMs(timer: BookTimerState | null, now = Date.now()): number {
  if (!timer) return 0;
  if (timer.running && timer.startedAt) {
    return Math.max(0, timer.elapsedBeforeMs + (now - timer.startedAt));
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

function normKey(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function makeBookId(title: string, author = ''): string {
  return `book:${normKey(title).replace(/\s+/g, '-')}:${normKey(author).replace(/\s+/g, '-').slice(0, 24) || 'anon'}`;
}

export function parseCsvRows(text: string): string[][] {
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
    } else if (ch === ',') {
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
): { format: 'goodreads' | 'calibre' | 'generic'; books: BookEntry[] } {
  const rows = parseCsvRows(csvText);
  if (rows.length < 2) return { format: 'generic', books: [] };

  const headers = rows[0].map((h) => h.toLowerCase().trim());
  const idx = (...candidates: string[]) => {
    for (const c of candidates) {
      const found = headers.indexOf(c.toLowerCase());
      if (found >= 0) return found;
    }
    return -1;
  };

  const isGoodreads = idx('exclusive shelf', 'bookshelves', 'goodreads id', 'book id') >= 0;
  const isCalibre = idx('author_sort', 'title_sort', 'publisher', 'uuid') >= 0 && !isGoodreads;
  const format: 'goodreads' | 'calibre' | 'generic' = isGoodreads
    ? 'goodreads'
    : isCalibre
      ? 'calibre'
      : 'generic';

  const titleCol = idx('title', 'título', 'titulo', 'book');
  const authorCol = idx('author', 'authors', 'autor', 'autores');
  const pagesCol = idx('number of pages', 'pages', 'páginas', 'paginas');
  const ratingCol = idx('my rating', 'rating', 'nota', 'avaliação');
  const shelfCol = idx('exclusive shelf', 'bookshelves', 'status', 'shelf');
  const dateReadCol = idx('date read', 'data de leitura', 'pubdate');
  const isbnCol = idx('isbn13', 'isbn');
  const tagsCol = idx('tags', 'bookshelves', 'gêneros');
  const notesCol = idx('my review', 'comments', 'notas');

  if (titleCol < 0) return { format, books: [] };

  const books: BookEntry[] = [];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    const title = (r[titleCol] || '').trim();
    if (!title) continue;
    const author = authorCol >= 0 ? (r[authorCol] || '').replace(/\s*&\s*/g, ', ').trim() : '';
    const pagesRaw = pagesCol >= 0 ? Number(String(r[pagesCol] || '').replace(/[^\d]/g, '')) : 0;
    const ratingRaw = ratingCol >= 0 ? Number(String(r[ratingCol] || '').replace(',', '.')) : 0;
    const shelfRaw = shelfCol >= 0 ? String(r[shelfCol] || '').toLowerCase() : '';
    const status: BookStatus =
      /currently[- ]reading|lendo|reading/.test(shelfRaw)
        ? 'READING'
        : /to[- ]read|quero ler|planning|want/.test(shelfRaw)
          ? 'PLANNING'
          : /\bread\b|conclu|finished/.test(shelfRaw)
            ? 'COMPLETED'
            : dateReadCol >= 0 && r[dateReadCol]
              ? 'COMPLETED'
              : 'PLANNING';
    const isbn =
      isbnCol >= 0
        ? String(r[isbnCol] || '').replace(/^="|"$|[^0-9Xx]/g, '').trim() || null
        : null;
    const dateRead =
      dateReadCol >= 0 && r[dateReadCol]
        ? String(r[dateReadCol]).replace(/\//g, '-').slice(0, 10)
        : null;
    const tags =
      tagsCol >= 0 && r[tagsCol]
        ? r[tagsCol]
            .split(/[,;]/)
            .map((t) => t.trim())
            .filter(Boolean)
            .slice(0, 8)
        : undefined;
    const notes = notesCol >= 0 && r[notesCol] ? r[notesCol].trim().slice(0, 500) : null;
    const normalizedRating =
      ratingRaw > 0 && Number.isFinite(ratingRaw)
        ? ratingRaw <= 5
          ? ratingRaw * 2
          : Math.min(10, ratingRaw)
        : null;

    books.push({
      id: makeBookId(title, author),
      title,
      author: author || 'Autor desconhecido',
      pages: pagesRaw > 0 ? pagesRaw : null,
      pagesRead: status === 'COMPLETED' && pagesRaw > 0 ? pagesRaw : 0,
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
    const dedup = `${normKey(title)}|${locMatch?.[1] || ''}|${normKey(body).slice(0, 60)}`;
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
      byId.set(item.id, {
        ...prev,
        pages: item.pages ?? prev.pages,
        rating: item.rating ?? prev.rating,
        isbn: item.isbn ?? prev.isbn,
        dateRead: item.dateRead ?? prev.dateRead,
        notes: item.notes ?? prev.notes,
        tags: item.tags?.length ? item.tags : prev.tags,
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
  const seen = new Set(existing.map((h) => `${normKey(h.bookTitle)}|${h.location || ''}|${normKey(h.text).slice(0, 60)}`));
  const next = [...existing];
  let added = 0;
  for (const hl of incoming) {
    const key = `${normKey(hl.bookTitle)}|${hl.location || ''}|${normKey(hl.text).slice(0, 60)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    next.push(hl);
    added++;
  }
  return { highlights: next, added };
}
