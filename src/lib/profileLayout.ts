export type ProfileSectionId =
  | 'top5'
  | 'recent-mangas'
  | 'recent-animes'
  | 'recent-series'
  | 'recent-movies'
  | 'recent-books'
  | 'genres'
  | 'status'
  | 'formats'
  | 'activity-charts'
  | 'longest-reads'
  | 'score-histogram';

export interface ProfileSectionConfig {
  id: ProfileSectionId;
  visible: boolean;
  customTitle?: string;
  limit?: number;
}

export interface ProfileSectionMeta {
  id: ProfileSectionId;
  defaultTitle: string;
  description: string;
  column: 'full' | 'left' | 'center' | 'right';
  defaultLimit?: number;
  minLimit?: number;
  maxLimit?: number;
}

export const PROFILE_SECTION_META: Record<ProfileSectionId, ProfileSectionMeta> = {
  top5: {
    id: 'top5',
    defaultTitle: 'Favoritos · Top 5',
    description: 'Destaques opcionais de até 5 obras em cada mídia.',
    column: 'full',
  },
  'recent-mangas': {
    id: 'recent-mangas',
    defaultTitle: 'Mangás recentes',
    description: 'Últimas leituras e atualizações de mangás no AniList.',
    column: 'center',
    defaultLimit: 8,
    minLimit: 3,
    maxLimit: 18,
  },
  'recent-animes': {
    id: 'recent-animes',
    defaultTitle: 'Animes recentes',
    description: 'Últimos episódios assistidos e coleção de animes.',
    column: 'center',
    defaultLimit: 6,
    minLimit: 2,
    maxLimit: 12,
  },
  'recent-series': {
    id: 'recent-series',
    defaultTitle: 'Séries recentes',
    description: 'Séries assistidas mais recentemente.',
    column: 'center',
    defaultLimit: 6,
    minLimit: 2,
    maxLimit: 12,
  },
  'recent-movies': {
    id: 'recent-movies',
    defaultTitle: 'Filmes recentes',
    description: 'Filmes assistidos mais recentemente.',
    column: 'center',
    defaultLimit: 6,
    minLimit: 2,
    maxLimit: 12,
  },
  'recent-books': {
    id: 'recent-books',
    defaultTitle: 'Livros recentes',
    description: 'Últimos livros lidos ou atualizados na sua estante.',
    column: 'center',
    defaultLimit: 6,
    minLimit: 2,
    maxLimit: 12,
  },
  genres: {
    id: 'genres',
    defaultTitle: 'Gêneros favoritos',
    description: 'Distribuição dos gêneros mais frequentes na seleção.',
    column: 'left',
    defaultLimit: 8,
    minLimit: 3,
    maxLimit: 15,
  },
  status: {
    id: 'status',
    defaultTitle: 'Distribuição por status',
    description: 'Quantidade de obras por status atual.',
    column: 'left',
  },
  formats: {
    id: 'formats',
    defaultTitle: 'Formatos na seleção',
    description: 'Contagem por formato (TV, OVA, Mangá, One-shot, etc.).',
    column: 'left',
  },
  'activity-charts': {
    id: 'activity-charts',
    defaultTitle: 'Mapa de atividade',
    description: 'Ritmo de leitura e reprodução ao longo do tempo.',
    column: 'right',
  },
  'longest-reads': {
    id: 'longest-reads',
    defaultTitle: 'Leituras mais longas',
    description: 'Obras em andamento ou concluídas com maior duração.',
    column: 'right',
    defaultLimit: 5,
    minLimit: 3,
    maxLimit: 10,
  },
  'score-histogram': {
    id: 'score-histogram',
    defaultTitle: 'Notas pessoais',
    description: 'Histograma das suas notas na coleção ativa.',
    column: 'right',
  },
};

export const DEFAULT_PROFILE_LAYOUT: ProfileSectionConfig[] = [
  { id: 'top5', visible: true },
  { id: 'genres', visible: true, limit: 8 },
  { id: 'status', visible: true },
  { id: 'formats', visible: true },
  { id: 'recent-mangas', visible: true, limit: 8 },
  { id: 'recent-animes', visible: true, limit: 6 },
  { id: 'recent-series', visible: true, limit: 6 },
  { id: 'recent-movies', visible: true, limit: 6 },
  { id: 'recent-books', visible: true, limit: 6 },
  { id: 'activity-charts', visible: true },
  { id: 'longest-reads', visible: true, limit: 5 },
  { id: 'score-histogram', visible: true },
];

const VALID_IDS = new Set<string>(Object.keys(PROFILE_SECTION_META));

export function getProfileLayoutStorageKey(profileStorageKey: string): string {
  const safe = String(profileStorageKey || 'default').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_') || 'default';
  return `atlas-profile-layout:${safe}`;
}

export function sanitizeProfileLayout(raw: unknown): ProfileSectionConfig[] {
  const fallback = DEFAULT_PROFILE_LAYOUT.map((item) => ({ ...item }));
  if (!Array.isArray(raw)) return fallback;

  const out: ProfileSectionConfig[] = [];
  const seen = new Set<ProfileSectionId>();

  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Partial<ProfileSectionConfig>;
    const id = String(obj.id || '');
    if (!VALID_IDS.has(id)) continue;
    const typedId = id as ProfileSectionId;
    if (seen.has(typedId)) continue;
    seen.add(typedId);

    const meta = PROFILE_SECTION_META[typedId];
    const customTitle =
      typeof obj.customTitle === 'string' ? obj.customTitle.trim().slice(0, 60) : undefined;
    let limit: number | undefined;
    if (meta.defaultLimit !== undefined) {
      const n = Number(obj.limit);
      const min = meta.minLimit ?? 1;
      const max = meta.maxLimit ?? 24;
      limit = Number.isFinite(n)
        ? Math.min(max, Math.max(min, Math.round(n)))
        : meta.defaultLimit;
    }

    out.push({
      id: typedId,
      visible: typeof obj.visible === 'boolean' ? obj.visible : true,
      ...(customTitle ? { customTitle } : {}),
      ...(limit !== undefined ? { limit } : {}),
    });
  }

  for (const def of DEFAULT_PROFILE_LAYOUT) {
    if (!seen.has(def.id)) {
      out.push({ ...def });
    }
  }

  return out;
}

export function resolveSectionTitle(config: ProfileSectionConfig): string {
  return config.customTitle?.trim() || PROFILE_SECTION_META[config.id].defaultTitle;
}

export function moveProfileSection(
  layout: ProfileSectionConfig[],
  sectionId: ProfileSectionId,
  direction: 'up' | 'down',
): ProfileSectionConfig[] {
  const next = layout.map((x) => ({ ...x }));
  const idx = next.findIndex((x) => x.id === sectionId);
  if (idx < 0) return next;
  const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
  if (targetIdx < 0 || targetIdx >= next.length) return next;
  const temp = next[idx];
  next[idx] = next[targetIdx];
  next[targetIdx] = temp;
  return next;
}

export function reorderProfileSection(
  layout: ProfileSectionConfig[],
  sourceId: ProfileSectionId,
  targetId: ProfileSectionId,
): ProfileSectionConfig[] {
  if (sourceId === targetId) return layout;
  const next = layout.map((x) => ({ ...x }));
  const fromIdx = next.findIndex((x) => x.id === sourceId);
  const toIdx = next.findIndex((x) => x.id === targetId);
  if (fromIdx < 0 || toIdx < 0) return next;
  const [moved] = next.splice(fromIdx, 1);
  next.splice(toIdx, 0, moved);
  return next;
}

export function hideProfileSection(
  layout: ProfileSectionConfig[],
  sectionId: ProfileSectionId,
): ProfileSectionConfig[] {
  return layout.map((item) =>
    item.id === sectionId ? { ...item, visible: false } : { ...item },
  );
}

export function addProfileSection(
  layout: ProfileSectionConfig[],
  sectionId: ProfileSectionId,
  insertAfterId?: ProfileSectionId | null,
): ProfileSectionConfig[] {
  const next = layout.map((item) => ({ ...item }));
  const existingIdx = next.findIndex((item) => item.id === sectionId);
  if (existingIdx < 0) return next;
  const [item] = next.splice(existingIdx, 1);
  item.visible = true;

  if (!insertAfterId) {
    next.push(item);
    return next;
  }
  const anchorIdx = next.findIndex((x) => x.id === insertAfterId);
  if (anchorIdx < 0) {
    next.unshift(item);
  } else {
    next.splice(anchorIdx + 1, 0, item);
  }
  return next;
}

export function updateProfileSectionConfig(
  layout: ProfileSectionConfig[],
  sectionId: ProfileSectionId,
  patch: { customTitle?: string; limit?: number },
): ProfileSectionConfig[] {
  const meta = PROFILE_SECTION_META[sectionId];
  return layout.map((item) => {
    if (item.id !== sectionId) return { ...item };
    const nextTitle =
      patch.customTitle !== undefined
        ? patch.customTitle.trim().slice(0, 60) || undefined
        : item.customTitle;
    let nextLimit = item.limit;
    if (patch.limit !== undefined && meta.defaultLimit !== undefined) {
      const min = meta.minLimit ?? 1;
      const max = meta.maxLimit ?? 24;
      const n = Number(patch.limit);
      nextLimit = Number.isFinite(n)
        ? Math.min(max, Math.max(min, Math.round(n)))
        : meta.defaultLimit;
    }
    return {
      ...item,
      ...(nextTitle ? { customTitle: nextTitle } : { customTitle: undefined }),
      ...(nextLimit !== undefined ? { limit: nextLimit } : {}),
    };
  });
}

export function readStoredProfileLayout(storageKey: string): ProfileSectionConfig[] {
  if (typeof window === 'undefined') return DEFAULT_PROFILE_LAYOUT.map((x) => ({ ...x }));
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return DEFAULT_PROFILE_LAYOUT.map((x) => ({ ...x }));
    return sanitizeProfileLayout(JSON.parse(raw));
  } catch {
    return DEFAULT_PROFILE_LAYOUT.map((x) => ({ ...x }));
  }
}

export function writeStoredProfileLayout(
  storageKey: string,
  layout: ProfileSectionConfig[],
): boolean {
  if (typeof window === 'undefined') return true;
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(sanitizeProfileLayout(layout)));
    return true;
  } catch {
    return false;
  }
}
