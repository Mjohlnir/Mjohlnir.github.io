export interface PlexSession {
  serverUrl: string;
  machineIdentifier: string;
  serverName: string;
  username: string;
  accessToken: string;
}

export interface PlexLibraryView {
  id: string;
  name: string;
  collectionType?: string | null;
}

export interface PlexItem {
  ratingKey: string;
  title?: string | null;
  type: 'episode' | 'movie' | string;
  grandparentTitle?: string | null;
  grandparentRatingKey?: string | null;
  parentRatingKey?: string | null;
  parentIndex?: number | null;
  index?: number | null;
  year?: number | null;
  duration?: number | null;
  summary?: string | null;
  rating?: number | null;
  audienceRating?: number | null;
  contentRating?: string | null;
  viewCount?: number | null;
  lastViewedAt?: number | string | null;
  Genre?: Array<{ tag?: string | null }> | null;
  _libraryName?: string | null;
  _collectionType?: string | null;
  _machineIdentifier?: string | null;
}

const SESSION_STORAGE_KEY = 'atlas-plex-session-v1';
const CLIENT_PRODUCT = 'Manga Atlas';
const CLIENT_DEVICE = 'Web Browser';
const CLIENT_IDENTIFIER = 'atlas-web-plex-01';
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

export function normalizePlexServerUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(withProto);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return withProto.replace(/\/+$/, '');
  } catch {
    return '';
  }
}

export interface ParsedPlexXmlUrl {
  serverUrl: string;
  token: string;
  isPlexWebPortal?: boolean;
}

/**
 * Extrai automaticamente a URL base do servidor (ex.: https://xxxx.plex.direct:32400)
 * e o X-Plex-Token a partir do link completo copiado da aba "Ver XML" no Plex Web.
 */
export function parsePlexXmlUrl(raw: string): ParsedPlexXmlUrl | null {
  const cleaned = String(raw || '').trim().replace(/^["'`]+|["'`]+$/g, '');
  if (!cleaned) return null;
  const withProto = /^https?:\/\//i.test(cleaned) ? cleaned : `https://${cleaned}`;
  try {
    const parsed = new URL(withProto);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    const isPortal = host === 'app.plex.tv' || host === 'plex.tv' || host === 'www.plex.tv';
    let token = '';
    for (const [k, v] of parsed.searchParams.entries()) {
      if (k.toLowerCase() === 'x-plex-token' && v.trim()) {
        token = v.trim();
        break;
      }
    }
    if (!token && parsed.hash.includes('?')) {
      const hashParams = new URLSearchParams(parsed.hash.slice(parsed.hash.indexOf('?') + 1));
      for (const [k, v] of hashParams.entries()) {
        if (k.toLowerCase() === 'x-plex-token' && v.trim()) {
          token = v.trim();
          break;
        }
      }
    }
    return {
      serverUrl: parsed.origin,
      token,
      ...(isPortal ? { isPlexWebPortal: true } : {}),
    };
  } catch {
    return null;
  }
}

export function loadSavedPlexSession(): PlexSession | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = JSON.parse(localStorage.getItem(SESSION_STORAGE_KEY) || 'null');
    if (
      raw &&
      typeof raw.serverUrl === 'string' &&
      typeof raw.accessToken === 'string' &&
      raw.accessToken.trim()
    ) {
      return {
        serverUrl: normalizePlexServerUrl(raw.serverUrl),
        machineIdentifier: typeof raw.machineIdentifier === 'string' ? raw.machineIdentifier : '',
        serverName: typeof raw.serverName === 'string' ? raw.serverName : 'Servidor Plex',
        username: typeof raw.username === 'string' ? raw.username : '',
        accessToken: raw.accessToken,
      };
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

export function savePlexSession(session: PlexSession): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
  } catch {
    // ignore storage errors
  }
}

export function clearPlexSession(): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(SESSION_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export class PlexNetworkError extends Error {
  readonly isCorsOrNetwork = true;
}

function buildPlexHeaders(token: string): Record<string, string> {
  return {
    Accept: 'application/json',
    'X-Plex-Token': token,
    'X-Plex-Product': CLIENT_PRODUCT,
    'X-Plex-Device': CLIENT_DEVICE,
    'X-Plex-Client-Identifier': CLIENT_IDENTIFIER,
    'X-Plex-Version': CLIENT_VERSION,
  };
}

function parseEpochOrDateToIso(raw: number | string | null | undefined): string | null {
  if (raw == null || raw === '') return null;
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    const ms = raw > 1e12 ? raw : raw * 1000;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  const str = String(raw).trim();
  if (!str) return null;
  if (/^\d{9,13}$/.test(str)) {
    const num = Number(str);
    const ms = num > 1e12 ? num : num * 1000;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  const parsed = Date.parse(str);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : str;
}

export async function authenticatePlex(
  serverUrlInput: string,
  tokenInput: string,
): Promise<PlexSession> {
  const serverUrl = normalizePlexServerUrl(serverUrlInput);
  const accessToken = tokenInput.trim();
  if (!serverUrl) throw new Error('Informe uma URL válida do servidor Plex.');
  if (!accessToken) throw new Error('Informe o X-Plex-Token da sua conta Plex.');

  let res: Response;
  try {
    res = await fetch(`${serverUrl}/`, {
      headers: buildPlexHeaders(accessToken),
    });
  } catch {
    throw new PlexNetworkError(
      'Não foi possível conectar direto ao servidor Plex pelo navegador (bloqueio de rede, HTTPS misto ou CORS). Use a importação via arquivo CSV/JSON/XML logo abaixo.',
    );
  }

  if (res.status === 401 || res.status === 403) {
    throw new Error('Token X-Plex-Token inválido ou sem permissão neste servidor.');
  }
  if (!res.ok) {
    throw new Error(`Falha ao conectar ao servidor Plex (HTTP ${res.status}).`);
  }

  const data = (await res.json().catch(() => null)) as {
    MediaContainer?: {
      machineIdentifier?: string;
      friendlyName?: string;
      myPlexUsername?: string;
    };
  } | null;

  const container = data?.MediaContainer;
  const machineIdentifier = String(container?.machineIdentifier || '').trim();
  const serverName = String(container?.friendlyName || 'Servidor Plex').trim();
  let username = String(container?.myPlexUsername || '').trim();

  if (!username) {
    try {
      const userRes = await fetch('https://plex.tv/api/v2/user', {
        headers: buildPlexHeaders(accessToken),
      });
      if (userRes.ok) {
        const userData = (await userRes.json().catch(() => null)) as {
          username?: string;
          title?: string;
        } | null;
        username = String(userData?.username || userData?.title || '').trim();
      }
    } catch {
      // non-fatal display name lookup
    }
  }

  const session: PlexSession = {
    serverUrl,
    machineIdentifier,
    serverName,
    username: username || serverName,
    accessToken,
  };
  savePlexSession(session);
  return session;
}

export async function fetchPlexLibraries(session: PlexSession): Promise<PlexLibraryView[]> {
  let res: Response;
  try {
    res = await fetch(`${session.serverUrl}/library/sections`, {
      headers: buildPlexHeaders(session.accessToken),
    });
  } catch {
    throw new PlexNetworkError(
      'Conexão direta bloqueada pelo navegador (CORS). Use o importador de arquivo abaixo.',
    );
  }

  if (res.status === 401 || res.status === 403) {
    throw new Error('Token Plex expirado ou inválido. Reconecte seu servidor.');
  }
  if (!res.ok) {
    throw new Error(`Erro ao listar bibliotecas do Plex (HTTP ${res.status}).`);
  }

  const payload = (await res.json().catch(() => null)) as {
    MediaContainer?: {
      Directory?: Array<{ key?: string; title?: string; type?: string }>;
    };
  } | null;

  return (payload?.MediaContainer?.Directory || [])
    .filter(
      (d): d is { key: string; title?: string; type?: string } =>
        Boolean(d?.key) && (d?.type === 'movie' || d?.type === 'show'),
    )
    .map((d) => ({
      id: String(d.key),
      name: String(d.title || 'Biblioteca Plex'),
      collectionType: d.type === 'movie' ? 'movies' : 'tvshows',
    }));
}

async function fetchPlayedItemsInLibrary(
  session: PlexSession,
  library: PlexLibraryView,
): Promise<PlexItem[]> {
  // type=1 for Movie, type=4 for Episode in Plex Media Server API
  const plexType = library.collectionType === 'movies' ? '1' : '4';
  const params = new URLSearchParams({
    type: plexType,
    unwatched: '0',
    sort: 'lastViewedAt:asc',
  });

  let res: Response;
  try {
    res = await fetch(
      `${session.serverUrl}/library/sections/${encodeURIComponent(library.id)}/all?${params.toString()}`,
      { headers: buildPlexHeaders(session.accessToken) },
    );
  } catch {
    throw new PlexNetworkError(
      'Conexão direta bloqueada pelo navegador (CORS). Use o importador de arquivo abaixo.',
    );
  }

  if (res.status === 401 || res.status === 403) {
    throw new Error('Token Plex expirado ou inválido. Reconecte seu servidor.');
  }
  if (!res.ok) {
    throw new Error(`Falha ao consultar biblioteca "${library.name}" no Plex (HTTP ${res.status}).`);
  }

  const data = (await res.json().catch(() => null)) as {
    MediaContainer?: { Metadata?: PlexItem[] };
  } | null;
  const list = Array.isArray(data?.MediaContainer?.Metadata) ? data.MediaContainer.Metadata : [];

  return list
    .filter((item) => {
      if (!item?.ratingKey) return false;
      const viewed = Number(item.viewCount || 0) > 0 || Boolean(item.lastViewedAt);
      return viewed;
    })
    .map((item) => ({
      ...item,
      ratingKey: String(item.ratingKey),
      _libraryName: library.name,
      _collectionType: library.collectionType ?? null,
      _machineIdentifier: session.machineIdentifier || null,
    }));
}

export async function fetchPlexPlayedItems(
  session: PlexSession,
  selectedLibIds: string[] = [],
  libraries: PlexLibraryView[] = [],
): Promise<PlexItem[]> {
  const targetLibs =
    selectedLibIds.length > 0
      ? libraries.filter((lib) => selectedLibIds.includes(lib.id))
      : libraries;

  const byKey = new Map<string, PlexItem>();
  for (const lib of targetLibs) {
    const batch = await fetchPlayedItemsInLibrary(session, lib);
    for (const item of batch) {
      byKey.set(String(item.ratingKey), item);
    }
  }
  return [...byKey.values()];
}

export function inferPlexMediaKind(
  item: PlexItem,
  lib?: { name?: string | null; collectionType?: string | null } | null,
): 'anime' | 'series' | 'movie' {
  const libraryName = lib?.name ?? item._libraryName ?? '';
  const collectionType = (lib?.collectionType ?? item._collectionType ?? '').toLowerCase();
  const genres = Array.isArray(item.Genre)
    ? item.Genre.map((g) => String(g?.tag || '').trim()).filter(Boolean)
    : [];

  const isWesternTitle = /^(?:snow white|frozen|cars|toy story|finding nemo|finding dory|the lion king|aladdin|mulan|tangled|moana|encanto|zootopia|inside out|wall[-\s]?e|ratatouille|brave|coco|soul|luca|turning red|elemental|monsters,?\s*inc|the incredibles|big hero 6|wreck-it ralph|beauty and the beast|cinderella|sleeping beauty|the little mermaid|pocahontas|hercules|tarzan|lilo\s*(?:&|and)\s*stitch|peter pan|bambi|dumbo|pinocchio|fantasia|shrek|madagascar|kung fu panda|how to train your dragon|despicable me|minions|ice age)/i.test(
    String(item.title || item.grandparentTitle || '').trim(),
  );
  const hasExplicitAnimeGenre = genres.some((g) => /^anime$/i.test(g));
  const isMixedDesenhosFolder = /desenho|cartoon|disney|pixar|infantil|kids/i.test(libraryName);
  if (!isWesternTitle && /anime|anima[çc][aã]o\s*japonesa/i.test(libraryName) && (!isMixedDesenhosFolder || hasExplicitAnimeGenre)) {
    return 'anime';
  }
  if (!isWesternTitle && hasExplicitAnimeGenre) {
    return 'anime';
  }
  if (item.type === 'movie' || (collectionType === 'movies' && item.type !== 'episode')) {
    return 'movie';
  }
  if (item.type === 'episode' || collectionType === 'tvshows') {
    return 'series';
  }
  return item.grandparentTitle ? 'series' : 'movie';
}

function buildPlexDeepLink(
  serverUrl?: string | null,
  machineIdentifier?: string | null,
  ratingKey?: string | null,
): string | null {
  const key = String(ratingKey || '').trim();
  if (!key || !/^\d+$/.test(key)) return null;
  const metaPath = `/library/metadata/${key}`;
  const machine = String(machineIdentifier || '').trim();
  if (machine && /^[\w-]{6,100}$/.test(machine)) {
    return `https://app.plex.tv/desktop/#!/server/${encodeURIComponent(machine)}/details?key=${encodeURIComponent(metaPath)}`;
  }
  const base = serverUrl ? normalizePlexServerUrl(serverUrl) : '';
  if (base) {
    return `${base}/web/index.html#!/details?key=${encodeURIComponent(metaPath)}`;
  }
  return null;
}

export function mapPlexItemToWatchRow(
  item: PlexItem,
  serverUrl?: string,
  lib?: { name?: string | null; collectionType?: string | null } | null,
  machineIdentifier?: string | null,
): Record<string, unknown> {
  const isEpisode = item.type === 'episode' || Boolean(item.grandparentTitle);
  const lastPlayed = parseEpochOrDateToIso(item.lastViewedAt);
  const durationMs =
    typeof item.duration === 'number' && Number.isFinite(item.duration) && item.duration > 0
      ? Math.round(item.duration)
      : null;

  const machineId = machineIdentifier || item._machineIdentifier || null;
  const mediaKind = inferPlexMediaKind(item, lib);
  const libraryName = (lib?.name ?? item._libraryName ?? null) || null;
  const genres = Array.isArray(item.Genre)
    ? item.Genre.map((g) => String(g?.tag || '').trim()).filter(Boolean)
    : undefined;
  const overview = typeof item.summary === 'string' && item.summary.trim() ? item.summary.trim() : null;
  const rawScore = item.audienceRating ?? item.rating;
  const communityRating =
    typeof rawScore === 'number' && Number.isFinite(rawScore) && rawScore > 0
      ? Math.round(rawScore * 10) / 10
      : null;
  const officialRating =
    typeof item.contentRating === 'string' && item.contentRating.trim()
      ? item.contentRating.trim()
      : null;
  const productionYear =
    typeof item.year === 'number' && Number.isInteger(item.year) ? item.year : null;

  // Never store X-Plex-Token in thumbnail URLs persisted to the cloud database.
  const epUrl = buildPlexDeepLink(serverUrl, machineId, item.ratingKey);
  const seriesUrl = buildPlexDeepLink(
    serverUrl,
    machineId,
    isEpisode ? item.grandparentRatingKey || item.ratingKey : item.ratingKey,
  );

  if (isEpisode) {
    const seriesTitle = (item.grandparentTitle || item.title || 'Série Plex').trim();
    const seriesId = item.grandparentRatingKey
      ? `px-series:${item.grandparentRatingKey}`
      : `px-series:${slugifyIdPart(seriesTitle) || item.ratingKey}`;
    const hasSeasonAndEp = typeof item.parentIndex === 'number' && typeof item.index === 'number';

    return {
      id: `px:${item.ratingKey}`,
      episode_id: `px:${item.ratingKey}`,
      series_id: seriesId,
      series: seriesTitle,
      season: item.parentIndex ?? null,
      episode: item.index ?? null,
      title: (item.title || '').trim(),
      date: lastPlayed,
      duration_ms: durationMs,
      completed: true,
      thumbnail: null,
      provider: 'plex',
      metadata: hasSeasonAndEp,
      media_kind: mediaKind,
      jellyfin_library: libraryName,
      ...(item.parentRatingKey ? { season_id: String(item.parentRatingKey) } : {}),
      ...(seriesUrl ? { series_url: seriesUrl } : {}),
      ...(epUrl ? { episode_url: epUrl } : {}),
      ...(genres?.length ? { genres } : {}),
      ...(overview ? { overview } : {}),
      ...(communityRating !== null ? { community_rating: communityRating } : {}),
      ...(officialRating ? { official_rating: officialRating } : {}),
      ...(productionYear !== null ? { production_year: productionYear } : {}),
    };
  }

  const movieTitle =
    item.year && item.title
      ? `${item.title.trim()} (${item.year})`
      : (item.title || 'Filme Plex').trim();

  return {
    id: `px:${item.ratingKey}`,
    episode_id: `px:${item.ratingKey}`,
    series_id: `px-movie:${item.ratingKey}`,
    series: movieTitle,
    season: 1,
    episode: 1,
    title: 'Filme',
    date: lastPlayed,
    duration_ms: durationMs,
    completed: true,
    thumbnail: null,
    provider: 'plex',
    metadata: true,
    media_kind: mediaKind,
    jellyfin_library: libraryName,
    ...(seriesUrl ? { series_url: seriesUrl } : {}),
    ...(epUrl ? { episode_url: epUrl } : {}),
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

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function parseXmlAttributes(attrText: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([a-zA-Z0-9_:-]+)\s*=\s*"([^"]*)"/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(attrText)) !== null) {
    attrs[match[1]] = decodeXmlEntities(match[2]);
  }
  return attrs;
}

function parsePlexXmlToItems(xmlText: string): PlexItem[] {
  const items: PlexItem[] = [];
  const videoTagRe = /<Video\b([^>]*?)(?:\/>|>([\s\S]*?)<\/Video>)/gi;
  let match: RegExpExecArray | null;
  while ((match = videoTagRe.exec(xmlText)) !== null) {
    const attrs = parseXmlAttributes(match[1]);
    const inner = match[2] || '';
    const ratingKey = attrs.ratingKey || attrs.key?.match(/(\d+)$/)?.[1] || '';
    if (!ratingKey) continue;

    const genres: Array<{ tag: string }> = [];
    const genreRe = /<Genre\b[^>]*\btag="([^"]*)"/gi;
    let gm: RegExpExecArray | null;
    while ((gm = genreRe.exec(inner)) !== null) {
      genres.push({ tag: decodeXmlEntities(gm[1]) });
    }

    const viewCount = attrs.viewCount != null ? Number(attrs.viewCount) : null;
    const lastViewedAt = attrs.lastViewedAt ?? attrs.viewedAt ?? null;
    if (viewCount === 0 && !lastViewedAt) continue;

    items.push({
      ratingKey,
      title: attrs.title || null,
      type: attrs.type || (attrs.grandparentTitle ? 'episode' : 'movie'),
      grandparentTitle: attrs.grandparentTitle || null,
      grandparentRatingKey: attrs.grandparentRatingKey || null,
      parentRatingKey: attrs.parentRatingKey || null,
      parentIndex: attrs.parentIndex != null ? Number(attrs.parentIndex) : null,
      index: attrs.index != null ? Number(attrs.index) : null,
      year: attrs.year != null ? Number(attrs.year) : null,
      duration: attrs.duration != null ? Number(attrs.duration) : null,
      summary: attrs.summary || null,
      rating: attrs.rating != null ? Number(attrs.rating) : null,
      audienceRating: attrs.audienceRating != null ? Number(attrs.audienceRating) : null,
      contentRating: attrs.contentRating || null,
      viewCount,
      lastViewedAt,
      Genre: genres.length ? genres : null,
    });
  }
  return items;
}

export function parsePlexFileToWatchRows(
  text: string,
  serverUrl?: string,
  machineIdentifier?: string,
): Record<string, unknown>[] {
  const clean = text.replace(/^\uFEFF/, '').trim();
  if (!clean) {
    throw new Error('O arquivo do Plex está vazio.');
  }

  // 1) JSON export (Plex API MediaContainer.Metadata or plain array)
  if (clean.startsWith('{') || clean.startsWith('[')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(clean);
    } catch {
      throw new Error('Arquivo JSON do Plex inválido.');
    }
    const rawItems = Array.isArray(parsed)
      ? parsed
      : Array.isArray((parsed as { MediaContainer?: { Metadata?: unknown[] } })?.MediaContainer?.Metadata)
        ? (parsed as { MediaContainer: { Metadata: unknown[] } }).MediaContainer.Metadata
        : Array.isArray((parsed as { response?: { data?: { data?: unknown[] } } })?.response?.data?.data)
          ? (parsed as { response: { data: { data: unknown[] } } }).response.data.data
          : [];

    const out: Record<string, unknown>[] = [];
    for (let i = 0; i < rawItems.length; i++) {
      const r = rawItems[i] as Record<string, unknown>;
      if (!r || typeof r !== 'object') continue;
      const ratingKey = String(r.ratingKey || r.rating_key || r.id || `json-${i}`);
      const typeRaw = String(r.type || r.media_type || (r.grandparentTitle || r.grandparent_title ? 'episode' : 'movie')).toLowerCase();
      const item: PlexItem = {
        ratingKey,
        title: (r.title as string) || null,
        type: typeRaw.includes('episode') || typeRaw.includes('show') ? 'episode' : 'movie',
        grandparentTitle: (r.grandparentTitle || r.grandparent_title || r.series || null) as string | null,
        grandparentRatingKey: (r.grandparentRatingKey || r.grandparent_rating_key || null) as string | null,
        parentRatingKey: (r.parentRatingKey || r.parent_rating_key || null) as string | null,
        parentIndex:
          r.parentIndex != null
            ? Number(r.parentIndex)
            : r.parent_media_index != null
              ? Number(r.parent_media_index)
              : r.season != null
                ? Number(r.season)
                : null,
        index:
          r.index != null
            ? Number(r.index)
            : r.media_index != null
              ? Number(r.media_index)
              : r.episode != null
                ? Number(r.episode)
                : null,
        year: r.year != null ? Number(r.year) : null,
        duration: r.duration != null ? Number(r.duration) : null,
        summary: (r.summary as string) || null,
        rating: r.rating != null ? Number(r.rating) : null,
        audienceRating: r.audienceRating != null ? Number(r.audienceRating) : null,
        contentRating: (r.contentRating as string) || null,
        viewCount: r.viewCount != null ? Number(r.viewCount) : 1,
        lastViewedAt: (r.lastViewedAt || r.viewedAt || r.date || r.stopped || null) as number | string | null,
        Genre: Array.isArray(r.Genre) ? (r.Genre as Array<{ tag?: string | null }>) : null,
      };
      out.push(mapPlexItemToWatchRow(item, serverUrl, null, machineIdentifier));
    }

    if (!out.length) {
      throw new Error('Nenhum episódio ou filme assistido encontrado no JSON do Plex.');
    }
    return out;
  }

  // 2) XML export (saved directly from Plex "View XML")
  if (clean.startsWith('<')) {
    const items = parsePlexXmlToItems(clean);
    if (!items.length) {
      throw new Error('Nenhum episódio ou filme assistido encontrado no XML do Plex.');
    }
    return items.map((item) => mapPlexItemToWatchRow(item, serverUrl, null, machineIdentifier));
  }

  // 3) CSV export (Tautulli / Plex CSV or simple Serie,Episodio,Data)
  const matrix = parseCsvMatrix(clean);
  if (!matrix.length) {
    throw new Error('O arquivo CSV do Plex está vazio.');
  }

  const headerLower = matrix[0].map((c) => c.trim().toLowerCase());
  const isTautulliLike =
    headerLower.includes('grandparent_title') ||
    headerLower.includes('full_title') ||
    headerLower.includes('media_type') ||
    headerLower.includes('last_viewed_at') ||
    headerLower.includes('rating_key');

  const out: Record<string, unknown>[] = [];

  if (isTautulliLike) {
    const col = (name: string) => headerLower.indexOf(name);
    const idxTitle = col('title') !== -1 ? col('title') : col('full_title');
    const idxSeries = col('grandparent_title');
    const idxSeason = col('parent_media_index') !== -1 ? col('parent_media_index') : col('season');
    const idxEp = col('media_index') !== -1 ? col('media_index') : col('episode');
    const idxDate =
      col('last_viewed_at') !== -1
        ? col('last_viewed_at')
        : col('date') !== -1
          ? col('date')
          : col('stopped');
    const idxType = col('media_type') !== -1 ? col('media_type') : col('type');
    const idxYear = col('year');
    const idxKey = col('rating_key');
    const idxDuration = col('duration');

    for (let i = 1; i < matrix.length; i++) {
      const cols = matrix[i];
      const rawTitle = idxTitle !== -1 ? (cols[idxTitle] || '').trim() : '';
      const rawSeries = idxSeries !== -1 ? (cols[idxSeries] || '').trim() : '';
      const rawType = idxType !== -1 ? (cols[idxType] || '').trim().toLowerCase() : '';
      const rawDate = idxDate !== -1 ? (cols[idxDate] || '').trim() : '';
      const rawYearStr = idxYear !== -1 ? (cols[idxYear] || '').trim() : '';
      const rawYear = rawYearStr !== '' ? Number(rawYearStr) : NaN;
      const rawSeasonStr = idxSeason !== -1 ? (cols[idxSeason] || '').trim() : '';
      const rawSeason = rawSeasonStr !== '' ? Number(rawSeasonStr) : NaN;
      const rawEpStr = idxEp !== -1 ? (cols[idxEp] || '').trim() : '';
      const rawEp = rawEpStr !== '' ? Number(rawEpStr) : NaN;
      const rawKey = idxKey !== -1 ? (cols[idxKey] || '').trim() : '';
      const rawDurationStr = idxDuration !== -1 ? (cols[idxDuration] || '').trim() : '';
      const rawDuration = rawDurationStr !== '' ? Number(rawDurationStr) : NaN;

      if (!rawTitle && !rawSeries) continue;

      const isEpisode =
        rawType !== 'movie' &&
        rawType !== 'filme' &&
        (rawType === 'episode' ||
          rawType === 'show' ||
          Boolean(rawSeries) ||
          (Number.isFinite(rawSeason) && Number.isFinite(rawEp)));

      if (isEpisode) {
        const seriesName = rawSeries || rawTitle || 'Série Plex';
        const seriesSlug = slugifyIdPart(seriesName);
        const season = Number.isFinite(rawSeason) ? rawSeason : null;
        const episode = Number.isFinite(rawEp) ? rawEp : null;
        const id = rawKey
          ? `px:${rawKey}`
          : `px-csv:${seriesSlug}:${season != null && episode != null ? `s${season}e${episode}` : slugifyIdPart(rawTitle || String(i))}`;

        out.push({
          id,
          episode_id: id,
          series_id: `px-csv-series:${seriesSlug}`,
          series: seriesName,
          season,
          episode,
          title: rawSeries ? rawTitle : '',
          date: parseEpochOrDateToIso(rawDate),
          duration_ms: Number.isFinite(rawDuration) && rawDuration > 0 ? Math.round(rawDuration) : null,
          completed: true,
          provider: 'plex',
          metadata: season !== null && episode !== null,
          media_kind: 'series',
          ...(Number.isInteger(rawYear) && rawYear > 1800 ? { production_year: rawYear } : {}),
        });
      } else {
        const movieSlug = slugifyIdPart(rawTitle);
        const id = rawKey ? `px:${rawKey}` : `px-csv:${movieSlug}:movie`;
        const movieName =
          Number.isInteger(rawYear) && rawYear > 1800 && !rawTitle.includes(String(rawYear))
            ? `${rawTitle} (${rawYear})`
            : rawTitle;
        out.push({
          id,
          episode_id: id,
          series_id: `px-csv-movie:${movieSlug}`,
          series: movieName,
          season: 1,
          episode: 1,
          title: 'Filme',
          date: parseEpochOrDateToIso(rawDate),
          duration_ms: Number.isFinite(rawDuration) && rawDuration > 0 ? Math.round(rawDuration) : null,
          completed: true,
          provider: 'plex',
          metadata: true,
          media_kind: 'movie',
          ...(Number.isInteger(rawYear) && rawYear > 1800 ? { production_year: rawYear } : {}),
        });
      }
    }
  } else {
    let startIndex = 0;
    if (
      headerLower[0] === 'serie' &&
      (headerLower[1] === 'episodio' || headerLower[1] === 'episódio')
    ) {
      startIndex = 1;
    }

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
        const eventId = `px-csv:${seriesSlug}:s${season}e${episode}`;

        out.push({
          id: eventId,
          episode_id: eventId,
          series_id: `px-csv-series:${seriesSlug}`,
          series: seriesRaw || 'Série Plex',
          season,
          episode,
          title,
          date: parseEpochOrDateToIso(dateRaw),
          completed: true,
          provider: 'plex',
          metadata: true,
        });
      } else {
        const isMovie = epRaw.toLowerCase() === 'filme' || epRaw.toLowerCase() === 'movie';
        const epSlug = slugifyIdPart(epRaw || 'filme');
        const eventId = `px-csv:${seriesSlug}:${isMovie ? 'movie' : epSlug}`;

        out.push({
          id: eventId,
          episode_id: eventId,
          series_id: isMovie ? `px-csv-movie:${seriesSlug}` : `px-csv-series:${seriesSlug}`,
          series: seriesRaw || epRaw || 'Título Plex',
          season: 1,
          episode: 1,
          title: isMovie ? 'Filme' : epRaw,
          date: parseEpochOrDateToIso(dateRaw),
          completed: true,
          provider: 'plex',
          metadata: true,
        });
      }
    }
  }

  if (!out.length) {
    throw new Error('Nenhum episódio ou filme válido encontrado no arquivo CSV do Plex.');
  }

  return out;
}
