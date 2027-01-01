import type { MainSection } from '@/src/types/atlas';

export interface SidebarItemPref {
  id: MainSection;
  visible: boolean;
  customLabel?: string;
}

export const DEFAULT_SIDEBAR_ITEM_LABELS: Record<MainSection, string> = {
  perfil: 'Meu perfil',
  acompanhamento: 'Acompanhamento',
  mangas: 'Mangás',
  animes: 'Animes',
  series: 'Séries',
  filmes: 'Filmes',
  quadrinhos: 'Quadrinhos',
  livros: 'Livros',
  criticas: 'Críticas',
  ranking: 'Avaliações e Ranking',
  estatisticas: 'Atividades e Stats',
  retrospectiva: 'Retrospectiva',
  lancamentos: 'Lançamentos',
  descobrir: 'Descobrir obras',
  importar: 'Importar e Backup',
  usuarios: 'Usuários',
  auditoria: 'Auditoria de Dados',
};

export const MODULAR_SIDEBAR_DEFAULT_ORDER: MainSection[] = [
  'perfil',
  'acompanhamento',
  'mangas',
  'animes',
  'series',
  'filmes',
  'quadrinhos',
  'livros',
  'criticas',
  'ranking',
  'estatisticas',
  'retrospectiva',
  'lancamentos',
  'descobrir',
  'importar',
  'usuarios',
  'auditoria',
];

export const SIDEBAR_LAYOUT_UPDATED_EVENT = 'atlas-sidebar-layout-updated';

const VALID_SECTIONS = new Set<string>(MODULAR_SIDEBAR_DEFAULT_ORDER);

export function getSidebarLayoutStorageKey(userId?: string | null): string {
  const safe =
    String(userId || 'local')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '_') || 'local';
  return `atlas-sidebar-layout-v1:${safe}`;
}

export function buildDefaultSidebarLayout(): SidebarItemPref[] {
  return MODULAR_SIDEBAR_DEFAULT_ORDER.map((id) => ({ id, visible: true }));
}

export function sanitizeSidebarLayout(raw: unknown): SidebarItemPref[] {
  if (!Array.isArray(raw)) return buildDefaultSidebarLayout();
  const out: SidebarItemPref[] = [];
  const seen = new Set<MainSection>();

  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Partial<SidebarItemPref>;
    const id = String(obj.id || '');
    if (!VALID_SECTIONS.has(id)) continue;
    const typedId = id as MainSection;
    if (seen.has(typedId)) continue;
    seen.add(typedId);
    const customLabel =
      typeof obj.customLabel === 'string'
        ? obj.customLabel.trim().slice(0, 32) || undefined
        : undefined;
    // Keep 'perfil' always visible so the user can never lock themselves out of Editar perfil
    const visible = typedId === 'perfil' ? true : typeof obj.visible === 'boolean' ? obj.visible : true;
    out.push({
      id: typedId,
      visible,
      ...(customLabel ? { customLabel } : {}),
    });
  }

  for (const id of MODULAR_SIDEBAR_DEFAULT_ORDER) {
    if (!seen.has(id)) {
      out.push({ id, visible: true });
    }
  }
  return out;
}

export function readStoredSidebarLayout(userId?: string | null): SidebarItemPref[] {
  if (typeof window === 'undefined') return buildDefaultSidebarLayout();
  try {
    const raw = window.localStorage.getItem(getSidebarLayoutStorageKey(userId));
    if (!raw) return buildDefaultSidebarLayout();
    return sanitizeSidebarLayout(JSON.parse(raw));
  } catch {
    return buildDefaultSidebarLayout();
  }
}

export function writeStoredSidebarLayout(
  userId: string | null | undefined,
  layout: SidebarItemPref[],
): boolean {
  const sanitized = sanitizeSidebarLayout(layout);
  if (typeof window === 'undefined') return true;
  try {
    window.localStorage.setItem(getSidebarLayoutStorageKey(userId), JSON.stringify(sanitized));
    window.dispatchEvent(
      new CustomEvent(SIDEBAR_LAYOUT_UPDATED_EVENT, { detail: { userId: userId || 'local' } }),
    );
    return true;
  } catch {
    return false;
  }
}

export function resolveSidebarItemLabel(item: SidebarItemPref): string {
  return item.customLabel?.trim() || DEFAULT_SIDEBAR_ITEM_LABELS[item.id];
}

export function moveSidebarItem(
  layout: SidebarItemPref[],
  itemId: MainSection,
  direction: 'up' | 'down',
): SidebarItemPref[] {
  const next = layout.map((x) => ({ ...x }));
  const idx = next.findIndex((x) => x.id === itemId);
  if (idx < 0) return next;
  const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
  if (targetIdx < 0 || targetIdx >= next.length) return next;
  const tmp = next[idx];
  next[idx] = next[targetIdx];
  next[targetIdx] = tmp;
  return next;
}

export function reorderSidebarItem(
  layout: SidebarItemPref[],
  sourceId: MainSection,
  targetId: MainSection,
): SidebarItemPref[] {
  if (sourceId === targetId) return layout;
  const next = layout.map((x) => ({ ...x }));
  const fromIdx = next.findIndex((x) => x.id === sourceId);
  const toIdx = next.findIndex((x) => x.id === targetId);
  if (fromIdx < 0 || toIdx < 0) return next;
  const [moved] = next.splice(fromIdx, 1);
  next.splice(toIdx, 0, moved);
  return next;
}

export function hideSidebarItem(layout: SidebarItemPref[], itemId: MainSection): SidebarItemPref[] {
  if (itemId === 'perfil') return layout;
  return layout.map((item) => (item.id === itemId ? { ...item, visible: false } : { ...item }));
}

export function showSidebarItem(layout: SidebarItemPref[], itemId: MainSection): SidebarItemPref[] {
  return layout.map((item) => (item.id === itemId ? { ...item, visible: true } : { ...item }));
}

export function updateSidebarItemLabel(
  layout: SidebarItemPref[],
  itemId: MainSection,
  customLabel: string,
): SidebarItemPref[] {
  const clean = customLabel.trim().slice(0, 32) || undefined;
  return layout.map((item) => {
    if (item.id !== itemId) return { ...item };
    const next: SidebarItemPref = { id: item.id, visible: item.visible };
    if (clean) next.customLabel = clean;
    return next;
  });
}
