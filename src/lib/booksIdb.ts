import type { BooksStore } from './books';

const DB_NAME = 'atlas-books-db';
const DB_VERSION = 1;
const STORE_BOOKS = 'stores';
const STORE_ENRICHMENT = 'enrichment_cache';

export interface BookStoragePointer {
  storage: 'idb' | 'local';
  count: number;
  completedCount: number;
  totalMinutes: number;
  updatedAt: number;
}

export interface EnrichmentCacheEntry<T = unknown> {
  key: string;
  data: T | null;
  expiresAt: number;
}

const memoryStores = new Map<string, BooksStore>();
const memoryEnrichment = new Map<string, EnrichmentCacheEntry>();

let dbPromise: Promise<IDBDatabase | null> | null = null;

export function hasIndexedDB(): boolean {
  try {
    return typeof indexedDB !== 'undefined' && indexedDB !== null;
  } catch {
    return false;
  }
}

function openBooksDb(): Promise<IDBDatabase | null> {
  if (!hasIndexedDB()) return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_BOOKS)) {
          db.createObjectStore(STORE_BOOKS);
        }
        if (!db.objectStoreNames.contains(STORE_ENRICHMENT)) {
          db.createObjectStore(STORE_ENRICHMENT, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onclose = () => {
          dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        dbPromise = null;
        resolve(null);
      };
      req.onblocked = () => {
        dbPromise = null;
        resolve(null);
      };
    } catch {
      dbPromise = null;
      resolve(null);
    }
  });
  return dbPromise;
}

export function getBookStoragePointerKey(userId?: string | null): string {
  return `atlas-books-meta-v1:${userId || 'local'}`;
}

export function buildBookStoragePointer(store: BooksStore, storage: 'idb' | 'local'): BookStoragePointer {
  return {
    storage,
    count: store.books.length,
    completedCount: store.books.filter((b) => b.status === 'COMPLETED').length,
    totalMinutes: store.sessions.reduce((acc, s) => acc + (s.minutes || 0), 0),
    updatedAt: Date.now(),
  };
}

export function writeBookStoragePointer(userId: string | null | undefined, pointer: BookStoragePointer): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(getBookStoragePointerKey(userId), JSON.stringify(pointer));
    }
  } catch {
    // ignore pointer write errors
  }
}

export function getMemoryBooksStore(userId?: string | null): BooksStore | null {
  return memoryStores.get(userId || 'local') || null;
}

export function setMemoryBooksStore(userId: string | null | undefined, store: BooksStore): void {
  memoryStores.set(userId || 'local', store);
}

export function clearMemoryBooksCache(): void {
  memoryStores.clear();
  memoryEnrichment.clear();
}

export async function idbReadBooksStore(userId?: string | null): Promise<BooksStore | null> {
  const key = userId || 'local';
  const db = await openBooksDb();
  if (!db) return memoryStores.get(key) || null;
  return new Promise<BooksStore | null>((resolve) => {
    try {
      const tx = db.transaction(STORE_BOOKS, 'readonly');
      const store = tx.objectStore(STORE_BOOKS);
      const req = store.get(key);
      req.onsuccess = () => {
        const val = req.result as BooksStore | undefined;
        if (val && typeof val === 'object' && Array.isArray(val.books)) {
          memoryStores.set(key, val);
          resolve(val);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function idbWriteBooksStore(userId: string | null | undefined, value: BooksStore): Promise<boolean> {
  const key = userId || 'local';
  memoryStores.set(key, value);
  const db = await openBooksDb();
  if (!db) {
    return false;
  }
  return new Promise<boolean>((resolve) => {
    try {
      const tx = db.transaction(STORE_BOOKS, 'readwrite');
      const store = tx.objectStore(STORE_BOOKS);
      store.put(value, key);
      tx.oncomplete = () => {
        writeBookStoragePointer(userId, buildBookStoragePointer(value, 'idb'));
        resolve(true);
      };
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export function getMemoryEnrichmentEntry<T = unknown>(key: string): EnrichmentCacheEntry<T> | null {
  const item = memoryEnrichment.get(key);
  return item ? (item as EnrichmentCacheEntry<T>) : null;
}

export function setMemoryEnrichmentEntry<T = unknown>(entry: EnrichmentCacheEntry<T>): void {
  memoryEnrichment.set(entry.key, entry);
}

export async function idbReadEnrichmentEntry<T = unknown>(key: string): Promise<EnrichmentCacheEntry<T> | null> {
  const mem = getMemoryEnrichmentEntry<T>(key);
  if (mem) return mem;
  const db = await openBooksDb();
  if (!db) return null;
  return new Promise<EnrichmentCacheEntry<T> | null>((resolve) => {
    try {
      const tx = db.transaction(STORE_ENRICHMENT, 'readonly');
      const store = tx.objectStore(STORE_ENRICHMENT);
      const req = store.get(key);
      req.onsuccess = () => {
        const res = req.result as EnrichmentCacheEntry<T> | undefined;
        if (res && typeof res === 'object') {
          memoryEnrichment.set(key, res);
          resolve(res);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function idbWriteEnrichmentEntry<T = unknown>(
  entry: EnrichmentCacheEntry<T>,
): Promise<boolean> {
  memoryEnrichment.set(entry.key, entry);
  const db = await openBooksDb();
  if (!db) return false;
  return new Promise<boolean>((resolve) => {
    try {
      const tx = db.transaction(STORE_ENRICHMENT, 'readwrite');
      tx.objectStore(STORE_ENRICHMENT).put(entry);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export async function idbHydrateAllEnrichment(): Promise<Record<string, EnrichmentCacheEntry>> {
  const out: Record<string, EnrichmentCacheEntry> = {};
  for (const [k, v] of memoryEnrichment.entries()) out[k] = v;
  const db = await openBooksDb();
  if (!db) return out;
  return new Promise<Record<string, EnrichmentCacheEntry>>((resolve) => {
    try {
      const tx = db.transaction(STORE_ENRICHMENT, 'readonly');
      const req = tx.objectStore(STORE_ENRICHMENT).getAll();
      req.onsuccess = () => {
        const rows = Array.isArray(req.result) ? (req.result as EnrichmentCacheEntry[]) : [];
        for (const row of rows) {
          if (row && typeof row.key === 'string') {
            memoryEnrichment.set(row.key, row);
            out[row.key] = row;
          }
        }
        resolve(out);
      };
      req.onerror = () => resolve(out);
    } catch {
      resolve(out);
    }
  });
}

export async function idbDeleteEnrichmentEntry(key: string): Promise<boolean> {
  memoryEnrichment.delete(key);
  const db = await openBooksDb();
  if (!db) return true;
  return new Promise<boolean>((resolve) => {
    try {
      const tx = db.transaction(STORE_ENRICHMENT, 'readwrite');
      tx.objectStore(STORE_ENRICHMENT).delete(key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export async function idbClearEnrichmentCache(): Promise<boolean> {
  memoryEnrichment.clear();
  const db = await openBooksDb();
  if (!db) return true;
  return new Promise<boolean>((resolve) => {
    try {
      const tx = db.transaction(STORE_ENRICHMENT, 'readwrite');
      tx.objectStore(STORE_ENRICHMENT).clear();
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

