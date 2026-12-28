export const VIEW_STATE_PREFIX = 'atlas-view-state-v1:';

export type ViewStateSection =
  | 'mangas'
  | 'animes'
  | 'series'
  | 'filmes'
  | 'quadrinhos'
  | 'perfil'
  | 'tag';

export interface WorkspaceViewState {
  scrollY: number;
  savedAt: number;
  filters: Record<string, string | boolean>;
  visibleLimit: number;
  expandedSeries: string | null;
  showMoreFilters: boolean;
  originContext?: string | null;
}

const memoryStore = new Map<string, WorkspaceViewState>();
const pendingRestoreScopes = new Map<string, number>();

function buildStorageKey(scope: string, section: ViewStateSection): string {
  return `${VIEW_STATE_PREFIX}${scope}:${section}`;
}

function getSessionStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      return window.sessionStorage;
    }
    if (typeof sessionStorage !== 'undefined') {
      return sessionStorage;
    }
  } catch {
    // Private browsing or blocked storage
  }
  return null;
}

function clampScrollY(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.round(n);
}

function clampVisibleLimit(value: unknown, fallback = 48): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 12) return fallback;
  return Math.min(5000, Math.round(n));
}

function sanitizeFilters(raw: unknown): Record<string, string | boolean> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, string | boolean> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === 'string' || typeof v === 'boolean') {
      out[k] = v;
    }
  }
  return out;
}

export function getCurrentWindowScrollY(): number {
  try {
    if (typeof window === 'undefined') return 0;
    return clampScrollY(window.scrollY ?? window.pageYOffset ?? 0);
  } catch {
    return 0;
  }
}

export function saveWorkspaceViewState(
  scope: string | null | undefined,
  section: ViewStateSection,
  partial: Partial<WorkspaceViewState>,
): void {
  const cleanScope = String(scope || '').trim();
  if (!cleanScope) return;
  const key = buildStorageKey(cleanScope, section);
  const existing = memoryStore.get(key) ?? readWorkspaceViewState(cleanScope, section);

  const next: WorkspaceViewState = {
    scrollY: partial.scrollY !== undefined ? clampScrollY(partial.scrollY) : (existing?.scrollY ?? 0),
    savedAt: Date.now(),
    filters: partial.filters !== undefined ? sanitizeFilters(partial.filters) : (existing?.filters ?? {}),
    visibleLimit:
      partial.visibleLimit !== undefined
        ? clampVisibleLimit(partial.visibleLimit)
        : (existing?.visibleLimit ?? 48),
    expandedSeries:
      partial.expandedSeries !== undefined ? partial.expandedSeries : (existing?.expandedSeries ?? null),
    showMoreFilters:
      partial.showMoreFilters !== undefined
        ? Boolean(partial.showMoreFilters)
        : (existing?.showMoreFilters ?? false),
    originContext:
      partial.originContext !== undefined ? partial.originContext : (existing?.originContext ?? null),
  };

  memoryStore.set(key, next);
  const storage = getSessionStorage();
  if (storage) {
    try {
      storage.setItem(key, JSON.stringify(next));
    } catch {
      // Ignore quota or privacy errors — memoryStore remains active
    }
  }
}

export function readWorkspaceViewState(
  scope: string | null | undefined,
  section: ViewStateSection,
): WorkspaceViewState | null {
  const cleanScope = String(scope || '').trim();
  if (!cleanScope) return null;
  const key = buildStorageKey(cleanScope, section);
  const mem = memoryStore.get(key);
  if (mem) return mem;

  const storage = getSessionStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<WorkspaceViewState>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const sanitized: WorkspaceViewState = {
      scrollY: clampScrollY(parsed.scrollY),
      savedAt: Number.isFinite(Number(parsed.savedAt)) ? Number(parsed.savedAt) : Date.now(),
      filters: sanitizeFilters(parsed.filters),
      visibleLimit: clampVisibleLimit(parsed.visibleLimit),
      expandedSeries: typeof parsed.expandedSeries === 'string' ? parsed.expandedSeries : null,
      showMoreFilters: Boolean(parsed.showMoreFilters),
      originContext: typeof parsed.originContext === 'string' ? parsed.originContext : null,
    };
    memoryStore.set(key, sanitized);
    return sanitized;
  } catch {
    return null;
  }
}

export function markPendingScrollRestore(
  scope: string | null | undefined,
  section: ViewStateSection,
  scrollY: number,
): void {
  const cleanScope = String(scope || '').trim();
  if (!cleanScope) return;
  const key = buildStorageKey(cleanScope, section);
  pendingRestoreScopes.set(key, clampScrollY(scrollY));
}

export function consumePendingScrollRestore(
  scope: string | null | undefined,
  section: ViewStateSection,
): number | null {
  const cleanScope = String(scope || '').trim();
  if (!cleanScope) return null;
  const key = buildStorageKey(cleanScope, section);
  if (!pendingRestoreScopes.has(key)) return null;
  const target = pendingRestoreScopes.get(key) ?? 0;
  pendingRestoreScopes.delete(key);
  return target;
}

export function clearWorkspaceViewStatesForScope(scope: string | null | undefined): void {
  const cleanScope = String(scope || '').trim();
  if (!cleanScope) return;
  const prefix = `${VIEW_STATE_PREFIX}${cleanScope}:`;

  for (const key of [...memoryStore.keys()]) {
    if (key.startsWith(prefix)) memoryStore.delete(key);
  }
  for (const key of [...pendingRestoreScopes.keys()]) {
    if (key.startsWith(prefix)) pendingRestoreScopes.delete(key);
  }

  const storage = getSessionStorage();
  if (storage) {
    try {
      const keysToDelete: string[] = [];
      for (let i = 0; i < storage.length; i++) {
        const k = storage.key(i);
        if (k && k.startsWith(prefix)) keysToDelete.push(k);
      }
      for (const k of keysToDelete) {
        storage.removeItem(k);
      }
    } catch {
      // Ignore storage errors
    }
  }
}

export function clearAllWorkspaceViewStates(): void {
  memoryStore.clear();
  pendingRestoreScopes.clear();
  const storage = getSessionStorage();
  if (storage) {
    try {
      const keysToDelete: string[] = [];
      for (let i = 0; i < storage.length; i++) {
        const k = storage.key(i);
        if (k && k.startsWith(VIEW_STATE_PREFIX)) keysToDelete.push(k);
      }
      for (const k of keysToDelete) {
        storage.removeItem(k);
      }
    } catch {
      // Ignore storage errors
    }
  }
}

/**
 * Restores window scroll position without smooth animation flickering, using at most
 * 2 requestAnimationFrame passes and canceling immediately on user wheel/touch interaction.
 */
export function scheduleWindowScrollRestore(targetY: number): () => void {
  if (typeof window === 'undefined' || typeof window.scrollTo !== 'function') {
    return () => {};
  }
  const safeTop = clampScrollY(targetY);
  let cancelled = false;
  let rafId1: number | null = null;
  let rafId2: number | null = null;

  const cancel = () => {
    cancelled = true;
    if (rafId1 !== null && typeof window.cancelAnimationFrame === 'function') {
      window.cancelAnimationFrame(rafId1);
    }
    if (rafId2 !== null && typeof window.cancelAnimationFrame === 'function') {
      window.cancelAnimationFrame(rafId2);
    }
    window.removeEventListener('wheel', cancel);
    window.removeEventListener('touchstart', cancel);
  };

  const applyScroll = () => {
    if (cancelled) return;
    try {
      window.scrollTo({ top: safeTop, behavior: 'instant' as ScrollBehavior });
    } catch {
      window.scrollTo(0, safeTop);
    }
  };

  window.addEventListener('wheel', cancel, { passive: true, once: true });
  window.addEventListener('touchstart', cancel, { passive: true, once: true });

  applyScroll();

  if (typeof window.requestAnimationFrame === 'function') {
    rafId1 = window.requestAnimationFrame(() => {
      if (cancelled) return;
      applyScroll();
      if (safeTop > 0 && Math.abs((window.scrollY ?? 0) - safeTop) > 4) {
        rafId2 = window.requestAnimationFrame(() => {
          applyScroll();
          cancel();
        });
      } else {
        cancel();
      }
    });
  } else {
    cancel();
  }

  return cancel;
}
