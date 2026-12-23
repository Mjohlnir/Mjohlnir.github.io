export interface JellyfinSession {
  serverUrl: string;
  userId: string;
  username: string;
  accessToken: string;
}

export interface JellyfinLibraryView {
  id: string;
  name: string;
  collectionType?: string | null;
}

export interface JellyfinItem {
  Id: string;
  Name?: string | null;
  Type: 'Episode' | 'Movie' | string;
  SeriesName?: string | null;
  SeriesId?: string | null;
  ParentIndexNumber?: number | null;
  IndexNumber?: number | null;
  ProductionYear?: number | null;
  RunTimeTicks?: number | null;
  Genres?: string[] | null;
  Overview?: string | null;
  CommunityRating?: number | null;
  OfficialRating?: string | null;
  _libraryName?: string | null;
  _collectionType?: string | null;
  UserData?: {
    Played?: boolean;
    LastPlayedDate?: string | null;
    PlayCount?: number | null;
    PlaybackPositionTicks?: number | null;
  } | null;
}

const SESSION_STORAGE_KEY = 'atlas-jellyfin-session-v1';
const CLIENT_NAME = 'Manga Atlas';
const DEVICE_NAME = 'Web Browser';
const DEVICE_ID = 'atlas-web-01';
const CLIENT_VERSION = '1.0.0';

function slugifyIdPart(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

export function normalizeJellyfinServerUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

export function loadSavedJellyfinSession(): JellyfinSession | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = JSON.parse(localStorage.getItem(SESSION_STORAGE_KEY) || 'null');
    if (
      raw &&
      typeof raw.serverUrl === 'string' &&
      typeof raw.userId === 'string' &&
      typeof raw.accessToken === 'string'
    ) {
      return raw as JellyfinSession;
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

export function saveJellyfinSession(session: JellyfinSession): void {
  if (typeof localStorage === 'undefined') return;
  try {
    // Store only token & server metadata — never store user passwords
    localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
  } catch {
    // ignore storage errors
  }
}

export function clearJellyfinSession(): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(SESSION_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export class JellyfinNetworkError extends Error {
  readonly isCorsOrNetwork = true;
}

function buildAuthHeader(token?: string): string {
  const base = `MediaBrowser Client="${CLIENT_NAME}", Device="${DEVICE_NAME}", DeviceId="${DEVICE_ID}", Version="${CLIENT_VERSION}"`;
  return token ? `${base}, Token="${token}"` : base;
}

export async function authenticateJellyfin(
  serverUrlInput: string,
  username: string,
  password: string,
): Promise<JellyfinSession> {
  const serverUrl = normalizeJellyfinServerUrl(serverUrlInput);
  if (!serverUrl) throw new Error('Informe a URL do servidor Jellyfin.');
  if (!username.trim()) throw new Error('Informe o usuário do Jellyfin.');

  let res: Response;
  try {
    res = await fetch(`${serverUrl}/Users/AuthenticateByName`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: buildAuthHeader(),
      },
      body: JSON.stringify({
        Username: username.trim(),
        Pw: password,
      }),
    });
  } catch {
    throw new JellyfinNetworkError(
      'Não foi possível conectar direto ao servidor Jellyfin pelo navegador (bloqueio de rede ou CORS). Use a importação via CSV do script Jelly.sh abaixo.',
    );
  }

  if (res.status === 401 || res.status === 403) {
    throw new Error('Usuário ou senha do Jellyfin inválidos.');
  }
  if (!res.ok) {
    throw new Error(`Falha ao autenticar no Jellyfin (HTTP ${res.status}).`);
  }

  const data = (await res.json().catch(() => null)) as {
    AccessToken?: string;
    User?: { Id?: string; Name?: string };
  } | null;

  const accessToken = data?.AccessToken;
  const userId = data?.User?.Id;
  if (!accessToken || !userId) {
    throw new Error('Resposta de autenticação do Jellyfin incompleta.');
  }

  const session: JellyfinSession = {
    serverUrl,
    userId,
    username: data?.User?.Name || username.trim(),
    accessToken,
  };
  saveJellyfinSession(session);
  return session;
}

export async function fetchJellyfinLibraries(
  session: JellyfinSession,
): Promise<JellyfinLibraryView[]> {
  let res: Response;
  try {
    res = await fetch(`${session.serverUrl}/Users/${encodeURIComponent(session.userId)}/Views`, {
      headers: {
        Authorization: buildAuthHeader(session.accessToken),
      },
    });
  } catch {
    throw new JellyfinNetworkError(
      'Conexão direta bloqueada pelo navegador (CORS). Use o importador de CSV abaixo.',
    );
  }

  if (res.status === 401) {
    throw new Error('Sessão Jellyfin expirada. Entre novamente com sua senha.');
  }
  if (!res.ok) {
    throw new Error(`Erro ao listar bibliotecas do Jellyfin (HTTP ${res.status}).`);
  }

  const payload = (await res.json().catch(() => null)) as {
    Items?: Array<{ Id?: string; Name?: string; CollectionType?: string | null }>;
  } | null;

  return (payload?.Items || [])
    .filter((v): v is { Id: string; Name?: string; CollectionType?: string | null } => Boolean(v?.Id))
    .map((v) => ({
      id: v.Id,
      name: v.Name || 'Biblioteca',
      collectionType: v.CollectionType ?? null,
    }));
}

async function fetchItemsByFilterSingleScope(
  session: JellyfinSession,
  filterName: 'IsPlayed' | 'IsResumable',
  parentId?: string,
): Promise<JellyfinItem[]> {
  const params = new URLSearchParams({
    userId: session.userId,
    Recursive: 'true',
    Filters: filterName,
    SortBy: 'DatePlayed',
    SortOrder: 'Ascending',
    IncludeItemTypes: 'Movie,Episode',
    Fields: 'UserData,Genres,Overview,CommunityRating,OfficialRating',
  });
  if (parentId) {
    params.set('parentId', parentId);
  }

  let res: Response;
  try {
    res = await fetch(`${session.serverUrl}/Items?${params.toString()}`, {
      headers: {
        Authorization: buildAuthHeader(session.accessToken),
      },
    });
  } catch {
    throw new JellyfinNetworkError(
      'Conexão direta bloqueada pelo navegador (CORS). Use o importador de CSV abaixo.',
    );
  }

  if (res.status === 401) {
    throw new Error('Sessão Jellyfin expirada. Reconecte sua conta para renovar o token.');
  }
  if (!res.ok) {
    throw new Error(`Falha ao consultar histórico do Jellyfin (HTTP ${res.status}).`);
  }

  const data = (await res.json().catch(() => null)) as { Items?: JellyfinItem[] } | null;
  return Array.isArray(data?.Items) ? data.Items : [];
}

async function fetchPlayedItemsSingleScope(
  session: JellyfinSession,
  parentId?: string,
): Promise<JellyfinItem[]> {
  // Busca itens já concluídos (IsPlayed) E itens em andamento ("Continuar assistindo" / IsResumable)
  const [played, resumable] = await Promise.all([
    fetchItemsByFilterSingleScope(session, 'IsPlayed', parentId),
    fetchItemsByFilterSingleScope(session, 'IsResumable', parentId).catch(() => [] as JellyfinItem[]),
  ]);
  const merged = new Map<string, JellyfinItem>();
  for (const item of resumable) {
    if (item?.Id) merged.set(item.Id, item);
  }
  for (const item of played) {
    if (item?.Id) merged.set(item.Id, item);
  }
  return [...merged.values()];
}

export async function fetchJellyfinPlayedItems(
  session: JellyfinSession,
  parentIds: string[] = [],
  libraries: JellyfinLibraryView[] = [],
): Promise<JellyfinItem[]> {
  const libById = new Map(libraries.map((lib) => [lib.id, lib]));
  const eligibleLibs = libraries.filter(
    (lib) => !lib.collectionType || ['movies', 'tvshows', 'mixed', 'homevideos'].includes(lib.collectionType.toLowerCase()),
  );
  const scopes: Array<string | undefined> =
    parentIds.length > 0
      ? parentIds
      : eligibleLibs.length > 0
        ? eligibleLibs.map((lib) => lib.id)
        : [undefined];

  const byId = new Map<string, JellyfinItem>();

  for (const pid of scopes) {
    const batch = await fetchPlayedItemsSingleScope(session, pid);
    const lib = pid ? libById.get(pid) : undefined;
    for (const item of batch) {
      if (!item?.Id) continue;
      const tagged: JellyfinItem = lib
        ? { ...item, _libraryName: lib.name, _collectionType: lib.collectionType ?? null }
        : item;
      byId.set(item.Id, tagged);
    }
  }

  return [...byId.values()];
}

export interface JellyfinCatalogItem {
  id: string;
  name: string;
  type: 'Movie' | 'Series';
  year: number | null;
}

const CATALOG_STORAGE_KEY = 'atlas-jellyfin-catalog-v1';
const CATALOG_TTL_MS = 12 * 60 * 60 * 1000;

interface StoredJellyfinCatalog {
  serverUrl: string;
  updatedAt: number;
  items: JellyfinCatalogItem[];
}

export function buildJellyfinDirectItemUrl(serverUrl: string, itemId: string): string | null {
  const base = normalizeJellyfinServerUrl(serverUrl);
  const cleanId = String(itemId || '').trim();
  if (!base || !cleanId) return null;
  return `${base}/web/#/details?id=${encodeURIComponent(cleanId)}`;
}

export function readJellyfinCatalogCache(serverUrl?: string | null): {
  items: JellyfinCatalogItem[];
  fresh: boolean;
} {
  if (typeof localStorage === 'undefined') return { items: [], fresh: false };
  const expectedBase = serverUrl ? normalizeJellyfinServerUrl(serverUrl) : '';
  try {
    const raw = JSON.parse(localStorage.getItem(CATALOG_STORAGE_KEY) || 'null') as StoredJellyfinCatalog | null;
    if (!raw || !Array.isArray(raw.items)) return { items: [], fresh: false };
    if (expectedBase && normalizeJellyfinServerUrl(raw.serverUrl || '') !== expectedBase) {
      return { items: [], fresh: false };
    }
    const fresh = Date.now() - Number(raw.updatedAt || 0) < CATALOG_TTL_MS && raw.items.length > 0;
    return { items: raw.items, fresh };
  } catch {
    return { items: [], fresh: false };
  }
}

export function writeJellyfinCatalogCache(serverUrl: string, items: JellyfinCatalogItem[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const payload: StoredJellyfinCatalog = {
      serverUrl: normalizeJellyfinServerUrl(serverUrl),
      updatedAt: Date.now(),
      items,
    };
    localStorage.setItem(CATALOG_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // ignore storage quota errors
  }
}

export async function fetchJellyfinCatalog(
  session: JellyfinSession,
): Promise<JellyfinCatalogItem[]> {
  const params = new URLSearchParams({
    userId: session.userId,
    Recursive: 'true',
    IncludeItemTypes: 'Movie,Series',
    Fields: 'ProductionYear',
  });

  let res: Response;
  try {
    res = await fetch(`${session.serverUrl}/Items?${params.toString()}`, {
      headers: {
        Authorization: buildAuthHeader(session.accessToken),
      },
    });
  } catch {
    throw new JellyfinNetworkError(
      'Conexão direta bloqueada pelo navegador (CORS).',
    );
  }

  if (res.status === 401) {
    throw new Error('Sessão Jellyfin expirada.');
  }
  if (!res.ok) {
    throw new Error(`Falha ao listar catálogo do Jellyfin (HTTP ${res.status}).`);
  }

  const data = (await res.json().catch(() => null)) as {
    Items?: Array<{ Id?: string; Name?: string | null; Type?: string; ProductionYear?: number | null }>;
  } | null;

  const items: JellyfinCatalogItem[] = [];
  for (const raw of data?.Items || []) {
    if (!raw?.Id || !raw?.Name) continue;
    const type = raw.Type === 'Series' ? 'Series' : raw.Type === 'Movie' ? 'Movie' : null;
    if (!type) continue;
    const year =
      typeof raw.ProductionYear === 'number' && Number.isInteger(raw.ProductionYear)
        ? raw.ProductionYear
        : null;
    items.push({
      id: raw.Id,
      name: raw.Name.trim(),
      type,
      year,
    });
  }

  writeJellyfinCatalogCache(session.serverUrl, items);
  return items;
}

export function inferJellyfinMediaKind(
  item: JellyfinItem,
  lib?: { name?: string | null; collectionType?: string | null } | null,
): 'anime' | 'series' | 'movie' {
  const libraryName = lib?.name ?? item._libraryName ?? '';
  const collectionType = (lib?.collectionType ?? item._collectionType ?? '').toLowerCase();
  const genres = Array.isArray(item.Genres) ? item.Genres : [];

  const isWesternTitle = /^(?:snow white|frozen|cars|toy story|finding nemo|finding dory|the lion king|aladdin|mulan|tangled|moana|encanto|zootopia|inside out|wall[-\s]?e|ratatouille|brave|coco|soul|luca|turning red|elemental|monsters,?\s*inc|the incredibles|big hero 6|wreck-it ralph|beauty and the beast|cinderella|sleeping beauty|the little mermaid|pocahontas|hercules|tarzan|lilo\s*(?:&|and)\s*stitch|peter pan|bambi|dumbo|pinocchio|fantasia|shrek|madagascar|kung fu panda|how to train your dragon|despicable me|minions|ice age)/i.test(
    String(item.Name || item.SeriesName || '').trim(),
  );
  const hasExplicitAnimeGenre = genres.some((g) => /^anime$/i.test(String(g).trim()));
  const isMixedDesenhosFolder = /desenho|cartoon|disney|pixar|infantil|kids/i.test(libraryName);
  if (!isWesternTitle && /anime|anima[çc][aã]o\s*japonesa/i.test(libraryName) && (!isMixedDesenhosFolder || hasExplicitAnimeGenre)) {
    return 'anime';
  }
  if (!isWesternTitle && hasExplicitAnimeGenre) {
    return 'anime';
  }
  if (item.Type === 'Movie' || (collectionType === 'movies' && item.Type !== 'Episode')) {
    return 'movie';
  }
  if (item.Type === 'Episode' || collectionType === 'tvshows') {
    return 'series';
  }
  return item.SeriesName ? 'series' : 'movie';
}

export function mapJellyfinItemToWatchRow(
  item: JellyfinItem,
  serverUrl?: string,
  lib?: { name?: string | null; collectionType?: string | null } | null,
): Record<string, unknown> {
  const isEpisode = item.Type === 'Episode';
  const playheadTicks = item.UserData?.PlaybackPositionTicks;
  const playheadMs =
    typeof playheadTicks === 'number' && Number.isFinite(playheadTicks) && playheadTicks > 0
      ? Math.round(playheadTicks / 10000)
      : null;
  const isPlayed =
    item.UserData?.Played === true ||
    (item.UserData?.Played !== false && playheadMs === null);
  const lastPlayed = item.UserData?.LastPlayedDate || (!isPlayed ? new Date().toISOString() : null);
  const durationMs =
    typeof item.RunTimeTicks === 'number' && Number.isFinite(item.RunTimeTicks) && item.RunTimeTicks > 0
      ? Math.round(item.RunTimeTicks / 10000)
      : null;

  const baseUrl = serverUrl ? normalizeJellyfinServerUrl(serverUrl) : '';
  const thumbTargetId = isEpisode && item.SeriesId ? item.SeriesId : item.Id;
  const thumbnail = baseUrl && thumbTargetId ? `${baseUrl}/Items/${thumbTargetId}/Images/Primary?maxWidth=400` : null;

  const mediaKind = inferJellyfinMediaKind(item, lib);
  const libraryName = (lib?.name ?? item._libraryName ?? null) || null;
  const genres = Array.isArray(item.Genres)
    ? item.Genres.map((g) => String(g || '').trim()).filter(Boolean)
    : undefined;
  const overview = typeof item.Overview === 'string' && item.Overview.trim() ? item.Overview.trim() : null;
  const communityRating =
    typeof item.CommunityRating === 'number' && Number.isFinite(item.CommunityRating)
      ? Math.round(item.CommunityRating * 10) / 10
      : null;
  const officialRating =
    typeof item.OfficialRating === 'string' && item.OfficialRating.trim()
      ? item.OfficialRating.trim()
      : null;
  const productionYear =
    typeof item.ProductionYear === 'number' && Number.isInteger(item.ProductionYear)
      ? item.ProductionYear
      : null;

  if (isEpisode) {
    const seriesTitle = (item.SeriesName || item.Name || 'Série Jellyfin').trim();
    const seriesId = item.SeriesId
      ? `jf-series:${item.SeriesId}`
      : `jf-series:${slugifyIdPart(seriesTitle) || item.Id}`;

    const hasSeasonAndEp =
      typeof item.ParentIndexNumber === 'number' && typeof item.IndexNumber === 'number';

    return {
      id: `jf:${item.Id}`,
      episode_id: `jf:${item.Id}`,
      series_id: seriesId,
      series: seriesTitle,
      season: item.ParentIndexNumber ?? null,
      episode: item.IndexNumber ?? null,
      title: (item.Name || '').trim(),
      date: lastPlayed,
      duration_ms: durationMs,
      ...(playheadMs !== null ? { playhead_ms: playheadMs } : {}),
      completed: isPlayed,
      thumbnail,
      provider: 'jellyfin',
      metadata: hasSeasonAndEp,
      media_kind: mediaKind,
      jellyfin_library: libraryName,
      ...(genres?.length ? { genres } : {}),
      ...(overview ? { overview } : {}),
      ...(communityRating !== null ? { community_rating: communityRating } : {}),
      ...(officialRating ? { official_rating: officialRating } : {}),
      ...(productionYear !== null ? { production_year: productionYear } : {}),
    };
  }

  const movieTitle =
    item.ProductionYear && item.Name
      ? `${item.Name.trim()} (${item.ProductionYear})`
      : (item.Name || 'Filme Jellyfin').trim();

  return {
    id: `jf:${item.Id}`,
    episode_id: `jf:${item.Id}`,
    series_id: `jf-movie:${item.Id}`,
    series: movieTitle,
    season: 1,
    episode: 1,
    title: 'Filme',
    date: lastPlayed,
    duration_ms: durationMs,
    ...(playheadMs !== null ? { playhead_ms: playheadMs } : {}),
    completed: isPlayed,
    thumbnail,
    provider: 'jellyfin',
    metadata: true,
    media_kind: mediaKind,
    jellyfin_library: libraryName,
    ...(genres?.length ? { genres } : {}),
    ...(overview ? { overview } : {}),
    ...(communityRating !== null ? { community_rating: communityRating } : {}),
    ...(officialRating ? { official_rating: officialRating } : {}),
    ...(productionYear !== null ? { production_year: productionYear } : {}),
  };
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
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((cell) => cell.trim() !== ''));
}

export function parseJellyfinCsvToWatchRows(csvText: string): Record<string, unknown>[] {
  const matrix = parseCsvMatrix(csvText);
  if (!matrix.length) {
    throw new Error('O arquivo CSV está vazio.');
  }

  let startIndex = 0;
  const firstRowLower = matrix[0].map((c) => c.trim().toLowerCase());
  if (firstRowLower[0] === 'serie' && (firstRowLower[1] === 'episodio' || firstRowLower[1] === 'episódio')) {
    startIndex = 1;
  }

  const out: Record<string, unknown>[] = [];
  for (let idx = startIndex; idx < matrix.length; idx++) {
    const cols = matrix[idx];
    if (cols.length < 2) continue;

    const seriesRaw = (cols[0] || '').trim();
    const epRaw = (cols[1] || '').trim();
    const dateRaw = (cols[2] || '').trim() || null;

    if (!seriesRaw && !epRaw) continue;

    const seriesSlug = slugifyIdPart(seriesRaw || `item-${idx}`);
    const match = epRaw.match(/^S(\d+)E(\d+)(?:\s*-\s*(.+))?$/i);

    if (match) {
      const season = Number(match[1]);
      const episode = Number(match[2]);
      const title = (match[3] || '').trim();
      const eventId = `jf-csv:${seriesSlug}:s${season}e${episode}`;

      out.push({
        id: eventId,
        episode_id: eventId,
        series_id: `jf-csv-series:${seriesSlug}`,
        series: seriesRaw || 'Série Jellyfin',
        season,
        episode,
        title,
        date: dateRaw,
        completed: true,
        provider: 'jellyfin',
        metadata: true,
      });
    } else {
      const isMovie = epRaw.toLowerCase() === 'filme' || epRaw.toLowerCase() === 'movie';
      const epSlug = slugifyIdPart(epRaw || 'filme');
      const eventId = `jf-csv:${seriesSlug}:${isMovie ? 'movie' : epSlug}`;

      out.push({
        id: eventId,
        episode_id: eventId,
        series_id: isMovie ? `jf-csv-movie:${seriesSlug}` : `jf-csv-series:${seriesSlug}`,
        series: seriesRaw || epRaw || 'Título Jellyfin',
        season: 1,
        episode: 1,
        title: isMovie ? 'Filme' : epRaw,
        date: dateRaw,
        completed: true,
        provider: 'jellyfin',
        metadata: true,
      });
    }
  }

  if (!out.length) {
    throw new Error('Nenhum episódio ou filme válido encontrado no CSV do Jellyfin.');
  }

  return out;
}
