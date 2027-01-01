import { isSafeHttpUrl } from '@/src/lib/mediaHelpers';

function normalizeAvatarKey(raw: string): string {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export type AvatarCandidateKind = 'manga' | 'anime' | 'series' | 'movie' | 'comic';
export type AvatarCandidateCategory = 'protagonist' | 'supporting' | 'cover';

export interface CachedCharacterPortrait {
  id: number | string;
  name: string;
  imageUrl: string;
  role: 'MAIN' | 'SUPPORTING' | 'BACKGROUND' | string;
  mediaId: number;
  mediaType: 'ANIME' | 'MANGA';
  mediaTitle?: string;
}

export interface AvatarCandidate {
  id: string;
  title: string;
  subtitle: string;
  url: string;
  kind: AvatarCandidateKind;
  category: AvatarCandidateCategory;
  isProtagonist: boolean;
  isTextLogoCover: boolean;
  searchText: string;
  priority: number;
}

export interface AvatarCandidateMediaRef {
  id: number;
  type: 'ANIME' | 'MANGA';
  title: string;
  coverUrl?: string | null;
  score?: number | null;
  status?: string | null;
  characters?: {
    edges?: Array<{
      role?: string | null;
      node?: {
        id?: number;
        name?: { full?: string | null } | null;
        image?: { large?: string | null; medium?: string | null } | null;
      } | null;
    } | null> | null;
    nodes?: Array<{
      id?: number;
      name?: { full?: string | null } | null;
      image?: { large?: string | null; medium?: string | null } | null;
    } | null> | null;
  } | null;
}

export interface AvatarCandidateGroupRef {
  id: string;
  title: string;
  coverUrl?: string | null;
  kind: 'series' | 'movie';
}

export interface AvatarCandidateComicRef {
  id: string;
  title: string;
  coverUrl?: string | null;
}

interface CuratedProtagonistHint {
  workLabel: string;
  protagonists: string[];
  avoidCoverInAvatarPicker?: boolean;
}

/**
 * Curadoria local leve para priorizar retratos protagonistas e impedir que capas
 * textuais/simbólicas sem personagem isolado poluam o seletor de foto de perfil.
 */
const CURATED_PROTAGONIST_HINTS: Record<string, CuratedProtagonistHint> = {
  monster: {
    workLabel: 'Monster',
    protagonists: ['Kenzo Tenma', 'Johann Liebert', 'Nina Fortner', 'Wolfgang Grimmer'],
    avoidCoverInAvatarPicker: true,
  },
  '20th century boys': {
    workLabel: '20th Century Boys',
    protagonists: ['Kenji Endo', 'Kanna Endo', 'Otcho', 'Friend'],
    avoidCoverInAvatarPicker: true,
  },
  '21st century boys': {
    workLabel: '21st Century Boys',
    protagonists: ['Kenji Endo', 'Kanna Endo'],
    avoidCoverInAvatarPicker: true,
  },
  'billy bat': {
    workLabel: 'Billy Bat',
    protagonists: ['Kevin Yamagata'],
    avoidCoverInAvatarPicker: true,
  },
  pluto: {
    workLabel: 'Pluto',
    protagonists: ['Gesicht', 'Atom', 'North No. 2'],
    avoidCoverInAvatarPicker: true,
  },
  'oyasumi punpun': {
    workLabel: 'Oyasumi Punpun',
    protagonists: ['Punpun Onodera', 'Aiko Tanaka'],
    avoidCoverInAvatarPicker: true,
  },
  'goodnight punpun': {
    workLabel: 'Oyasumi Punpun',
    protagonists: ['Punpun Onodera', 'Aiko Tanaka'],
    avoidCoverInAvatarPicker: true,
  },
  berserk: {
    workLabel: 'Berserk',
    protagonists: ['Guts', 'Griffith', 'Casca'],
  },
  vagabond: {
    workLabel: 'Vagabond',
    protagonists: ['Miyamoto Musashi', 'Sasaki Kojirou', 'Takuan Soho'],
  },
  'vinland saga': {
    workLabel: 'Vinland Saga',
    protagonists: ['Thorfinn', 'Askeladd', 'Canute'],
  },
  'hunter x hunter': {
    workLabel: 'Hunter x Hunter',
    protagonists: ['Gon Freecss', 'Killua Zoldyck', 'Kurapika', 'Leorio Paradinight', 'Hisoka Morow'],
  },
  'one piece': {
    workLabel: 'One Piece',
    protagonists: ['Monkey D. Luffy', 'Roronoa Zoro', 'Sanji', 'Nami', 'Nico Robin'],
  },
  naruto: {
    workLabel: 'Naruto',
    protagonists: [
      'Naruto Uzumaki',
      'Sasuke Uchiha',
      'Sakura Haruno',
      'Shikamaru Nara',
      'Kakashi Hatake',
      'Itachi Uchiha',
      'Gaara',
      'Jiraiya',
      'Minato Namikaze',
      'Hinata Hyuga',
    ],
  },
  'naruto shippuden': {
    workLabel: 'Naruto Shippuden',
    protagonists: [
      'Naruto Uzumaki',
      'Sasuke Uchiha',
      'Sakura Haruno',
      'Shikamaru Nara',
      'Kakashi Hatake',
      'Itachi Uchiha',
      'Madara Uchiha',
      'Pain',
      'Gaara',
    ],
  },
  bleach: {
    workLabel: 'Bleach',
    protagonists: ['Ichigo Kurosaki', 'Rukia Kuchiki', 'Sosuke Aizen'],
  },
  'death note': {
    workLabel: 'Death Note',
    protagonists: ['Light Yagami', 'L Lawliet', 'Ryuk'],
  },
  'fullmetal alchemist': {
    workLabel: 'Fullmetal Alchemist',
    protagonists: ['Edward Elric', 'Alphonse Elric', 'Roy Mustang'],
  },
  'dragon ball': {
    workLabel: 'Dragon Ball',
    protagonists: ['Son Goku', 'Vegeta', 'Son Gohan', 'Piccolo'],
  },
  'hajime no ippo': {
    workLabel: 'Hajime no Ippo',
    protagonists: ['Ippo Makunouchi', 'Mamoru Takamura', 'Ichiro Miyata'],
  },
  'rurouni kenshin': {
    workLabel: 'Rurouni Kenshin',
    protagonists: ['Kenshin Himura', 'Sanosuke Sagara'],
  },
  'slam dunk': {
    workLabel: 'Slam Dunk',
    protagonists: ['Hanamichi Sakuragi', 'Kaede Rukawa', 'Hisashi Mitsui'],
  },
  'cowboy bebop': {
    workLabel: 'Cowboy Bebop',
    protagonists: ['Spike Spiegel', 'Faye Valentine', 'Jet Black'],
  },
  'shingeki no kyojin': {
    workLabel: 'Attack on Titan',
    protagonists: ['Eren Yeager', 'Levi', 'Mikasa Ackerman'],
  },
  'attack on titan': {
    workLabel: 'Attack on Titan',
    protagonists: ['Eren Yeager', 'Levi', 'Mikasa Ackerman'],
  },
  'chainsaw man': {
    workLabel: 'Chainsaw Man',
    protagonists: ['Denji', 'Power', 'Makima', 'Aki Hayakawa'],
  },
  'jujutsu kaisen': {
    workLabel: 'Jujutsu Kaisen',
    protagonists: ['Yuji Itadori', 'Satoru Gojo', 'Megumi Fushiguro'],
  },
  'sousou no frieren': {
    workLabel: 'Frieren',
    protagonists: ['Frieren', 'Fern', 'Stark', 'Himmel'],
  },
  frieren: {
    workLabel: 'Frieren',
    protagonists: ['Frieren', 'Fern', 'Stark', 'Himmel'],
  },
  'steins gate': {
    workLabel: 'Steins;Gate',
    protagonists: ['Rintaro Okabe', 'Kurisu Makise'],
  },
  'code geass': {
    workLabel: 'Code Geass',
    protagonists: ['Lelouch Lamperouge', 'C.C.'],
  },
  'neon genesis evangelion': {
    workLabel: 'Evangelion',
    protagonists: ['Shinji Ikari', 'Asuka Langley Soryu', 'Rei Ayanami'],
  },
  kingdom: {
    workLabel: 'Kingdom',
    protagonists: ['Shin', 'Ei Sei', 'Ou Ki'],
  },
  gintama: {
    workLabel: 'Gintama',
    protagonists: ['Gintoki Sakata', 'Kagura', 'Shinpachi Shimura'],
  },
  akira: {
    workLabel: 'Akira',
    protagonists: ['Shotaro Kaneda', 'Tetsuo Shima'],
  },
  'mob psycho 100': {
    workLabel: 'Mob Psycho 100',
    protagonists: ['Shigeo Kageyama', 'Arataka Reigen'],
  },
  'one punch man': {
    workLabel: 'One Punch Man',
    protagonists: ['Saitama', 'Genos'],
  },
  '007': {
    workLabel: '007 · James Bond',
    protagonists: ['James Bond', '007', 'Sean Connery', 'Daniel Craig'],
  },
  'james bond': {
    workLabel: 'James Bond',
    protagonists: ['James Bond', '007', 'Vesper Lynd', 'M'],
  },
  'casino royale': {
    workLabel: '007: Casino Royale',
    protagonists: ['James Bond', 'Vesper Lynd', 'Le Chiffre'],
  },
  skyfall: {
    workLabel: '007: Skyfall',
    protagonists: ['James Bond', 'Raoul Silva', 'M'],
  },
  goldeneye: {
    workLabel: '007: GoldenEye',
    protagonists: ['James Bond', 'Alec Trevelyan'],
  },
  spectre: {
    workLabel: '007: Spectre',
    protagonists: ['James Bond', 'Blofeld'],
  },
  'no time to die': {
    workLabel: '007: Sem Tempo para Morrer',
    protagonists: ['James Bond', 'Madeleine Swann'],
  },
  'lord of the rings': {
    workLabel: 'O Senhor dos Anéis',
    protagonists: ['Frodo Baggins', 'Aragorn', 'Gandalf', 'Legolas', 'Gimli', 'Samwise Gamgee', 'Gollum', 'Boromir'],
  },
  'the lord of the rings': {
    workLabel: 'O Senhor dos Anéis',
    protagonists: ['Frodo Baggins', 'Aragorn', 'Gandalf', 'Legolas', 'Gimli', 'Samwise Gamgee', 'Gollum', 'Boromir'],
  },
  'o senhor dos aneis': {
    workLabel: 'O Senhor dos Anéis',
    protagonists: ['Frodo Baggins', 'Aragorn', 'Gandalf', 'Legolas', 'Gimli', 'Samwise Gamgee', 'Gollum', 'Boromir'],
  },
  'senhor dos aneis': {
    workLabel: 'O Senhor dos Anéis',
    protagonists: ['Frodo Baggins', 'Aragorn', 'Gandalf', 'Legolas', 'Gimli', 'Samwise Gamgee', 'Gollum', 'Boromir'],
  },
  'breaking bad': {
    workLabel: 'Breaking Bad',
    protagonists: ['Walter White', 'Jesse Pinkman', 'Saul Goodman', 'Gus Fring', 'Mike Ehrmantraut'],
  },
  'better call saul': {
    workLabel: 'Better Call Saul',
    protagonists: ['Jimmy McGill', 'Saul Goodman', 'Kim Wexler', 'Mike Ehrmantraut'],
  },
  'the wire': {
    workLabel: 'The Wire',
    protagonists: ['Jimmy McNulty', 'Omar Little', 'Stringer Bell', 'Bunk Moreland', 'Lester Freamon'],
  },
  'the sopranos': {
    workLabel: 'The Sopranos',
    protagonists: ['Tony Soprano', 'James Gandolfini', 'Christopher Moltisanti', 'Paulie Walnuts', 'Silvio Dante'],
  },
  sopranos: {
    workLabel: 'The Sopranos',
    protagonists: ['Tony Soprano', 'James Gandolfini', 'Christopher Moltisanti'],
  },
  'game of thrones': {
    workLabel: 'Game of Thrones',
    protagonists: ['Jon Snow', 'Daenerys Targaryen', 'Tyrion Lannister', 'Arya Stark', 'Ned Stark'],
  },
  'star wars': {
    workLabel: 'Star Wars',
    protagonists: ['Luke Skywalker', 'Darth Vader', 'Han Solo', 'Princess Leia', 'Obi-Wan Kenobi', 'Yoda'],
  },
  'blade runner': {
    workLabel: 'Blade Runner',
    protagonists: ['Rick Deckard', 'Officer K', 'Roy Batty', 'Ryan Gosling', 'Harrison Ford'],
  },
  drive: {
    workLabel: 'Drive',
    protagonists: ['Driver', 'Ryan Gosling', 'Irene'],
  },
  'the matrix': {
    workLabel: 'Matrix',
    protagonists: ['Neo', 'Trinity', 'Morpheus', 'Agent Smith'],
  },
  matrix: {
    workLabel: 'Matrix',
    protagonists: ['Neo', 'Trinity', 'Morpheus', 'Agent Smith'],
  },
  'the godfather': {
    workLabel: 'O Poderoso Chefão',
    protagonists: ['Vito Corleone', 'Michael Corleone'],
  },
  'o poderoso chefao': {
    workLabel: 'O Poderoso Chefão',
    protagonists: ['Vito Corleone', 'Michael Corleone'],
  },
  'the dark knight': {
    workLabel: 'Batman: O Cavaleiro das Trevas',
    protagonists: ['Batman', 'Bruce Wayne', 'Joker', 'Harvey Dent'],
  },
  batman: {
    workLabel: 'Batman',
    protagonists: ['Batman', 'Bruce Wayne', 'Joker'],
  },
  'indiana jones': {
    workLabel: 'Indiana Jones',
    protagonists: ['Indiana Jones', 'Harrison Ford'],
  },
  'harry potter': {
    workLabel: 'Harry Potter',
    protagonists: ['Harry Potter', 'Hermione Granger', 'Ron Weasley', 'Albus Dumbledore', 'Severus Snape'],
  },
  'pulp fiction': {
    workLabel: 'Pulp Fiction',
    protagonists: ['Vincent Vega', 'Jules Winnfield', 'Mia Wallace'],
  },
  'fight club': {
    workLabel: 'Clube da Luta',
    protagonists: ['Tyler Durden', 'Narrator'],
  },
  'taxi driver': {
    workLabel: 'Taxi Driver',
    protagonists: ['Travis Bickle'],
  },
  'peaky blinders': {
    workLabel: 'Peaky Blinders',
    protagonists: ['Thomas Shelby', 'Arthur Shelby'],
  },
  sherlock: {
    workLabel: 'Sherlock',
    protagonists: ['Sherlock Holmes', 'John Watson'],
  },
  succession: {
    workLabel: 'Succession',
    protagonists: ['Logan Roy', 'Kendall Roy', 'Roman Roy', 'Shiv Roy'],
  },
  'the last of us': {
    workLabel: 'The Last of Us',
    protagonists: ['Joel Miller', 'Ellie'],
  },
  'stranger things': {
    workLabel: 'Stranger Things',
    protagonists: ['Eleven', 'Jim Hopper', 'Dustin Henderson'],
  },
  dune: {
    workLabel: 'Duna',
    protagonists: ['Paul Atreides', 'Chani', 'Duncan Idaho'],
  },
  interstellar: {
    workLabel: 'Interestelar',
    protagonists: ['Cooper', 'Murph', 'Brand'],
  },
  chernobyl: {
    workLabel: 'Chernobyl',
    protagonists: ['Valery Legasov', 'Boris Shcherbina', 'Ulana Khomyuk'],
  },
  'twin peaks': {
    workLabel: 'Twin Peaks',
    protagonists: ['Dale Cooper', 'Laura Palmer'],
  },
};

const TEXT_LOGO_COVER_KEYS = Object.entries(CURATED_PROTAGONIST_HINTS)
  .filter(([, hint]) => hint.avoidCoverInAvatarPicker)
  .map(([key]) => key);

export function isSafeAvatarSrc(url?: string | null): boolean {
  const clean = String(url || '').trim();
  if (!clean) return false;
  if (/^data:image\/(?:png|jpeg|jpg|webp|gif);base64,/i.test(clean)) return true;
  return isSafeHttpUrl(clean);
}

/**
 * Resume e limpa títulos exibidos no seletor de avatar, evitando sufixos
 * redundantes/confusos como "007 série", "(TV)", "Temporada 1", etc.
 */
export function formatAvatarShortLabel(rawTitle?: string | null): string {
  let clean = String(rawTitle || '').replace(/\s+/g, ' ').trim();
  if (!clean) return 'Obra';

  clean = clean
    // remove tags entre parênteses/colchetes de tipo ou formato
    .replace(/\s*[\[(](?:tv|ova|ona|special|movie|filme|s[eé]rie|series|manga|mang[aá]|anime|hq|dublado|legendado|remaster(?:ed)?|part(?:e)?\s*\d+)[\])]/gi, '')
    // remove sufixos de temporada/parte no fim
    .replace(/\s*[:\-–—·]\s*(?:season|temporada|temp\.?|parte|part|cour|s\d+|t\d+)\s*\d*\s*$/gi, '')
    .replace(/\s+(?:season|temporada)\s+\d+(?:st|nd|rd|th)?\s*$/gi, '')
    // remove rótulos soltos de mídia colados ao nome (ex.: "007 série" -> "007")
    .replace(/\s+(?:s[eé]rie|series|filme|movie|mang[aá]|anime|cole[cç][aã]o|collection)\s*$/gi, '')
    .replace(/^[\s\-–—·:]+|[\s\-–—·:]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  // remove duplicidade imediata tipo "007 - 007"
  const parts = clean.split(/\s*[:\-–—·]\s*/);
  if (parts.length === 2 && normalizeAvatarKey(parts[0]) === normalizeAvatarKey(parts[1])) {
    clean = parts[0].trim();
  }

  return clean || String(rawTitle || '').trim() || 'Obra';
}

function findCuratedHint(rawTitle: string): CuratedProtagonistHint | null {
  const norm = normalizeAvatarKey(formatAvatarShortLabel(rawTitle));
  if (!norm) return null;
  if (CURATED_PROTAGONIST_HINTS[norm]) return CURATED_PROTAGONIST_HINTS[norm];
  for (const [key, hint] of Object.entries(CURATED_PROTAGONIST_HINTS)) {
    if (norm === key || norm.startsWith(`${key} `) || norm.includes(`${key} `) || norm.includes(key)) {
      return hint;
    }
  }
  return null;
}

export function getCuratedAvatarProtagonistNames(): string[] {
  const set = new Set<string>();
  for (const hint of Object.values(CURATED_PROTAGONIST_HINTS)) {
    for (const p of hint.protagonists) set.add(p);
  }
  return [...set];
}

export function shouldSkipCoverInProtagonistPicker(rawTitle?: string | null): boolean {
  const norm = normalizeAvatarKey(formatAvatarShortLabel(rawTitle));
  if (!norm) return false;
  return TEXT_LOGO_COVER_KEYS.some(
    (key) => norm === key || norm.startsWith(`${key} `) || norm.startsWith(`${key}:`),
  );
}

function getKindLabel(kind: AvatarCandidateKind): string {
  switch (kind) {
    case 'manga':
      return 'Mangá';
    case 'anime':
      return 'Anime';
    case 'series':
      return 'Série';
    case 'movie':
      return 'Filme';
    case 'comic':
      return 'HQ';
  }
}

function getCharacterBoost(name: string, role: string, mediaTitle: string, mediaScore?: number | null): number {
  let score = role === 'MAIN' ? 100 : role === 'SUPPORTING' ? 40 : 10;
  const hint = findCuratedHint(mediaTitle);
  if (hint) {
    const normChar = normalizeAvatarKey(name);
    const idx = hint.protagonists.findIndex((p) => {
      const np = normalizeAvatarKey(p);
      return normChar === np || normChar.includes(np) || np.includes(normChar);
    });
    if (idx === 0) score += 60;
    else if (idx > 0) score += Math.max(20, 48 - idx * 8);
    else score += 15;
  }
  if (typeof mediaScore === 'number' && mediaScore > 0) {
    score += Math.min(25, Math.round(mediaScore * 2.2));
  }
  return score;
}

export function buildAvatarCandidates(input: {
  mediaItems: AvatarCandidateMediaRef[];
  cachedPortraits?: CachedCharacterPortrait[];
  groups?: AvatarCandidateGroupRef[];
  comics?: AvatarCandidateComicRef[];
}): AvatarCandidate[] {
  const out: AvatarCandidate[] = [];
  const seenUrls = new Set<string>();
  const mediaMetaByKey = new Map<string, AvatarCandidateMediaRef>();

  for (const m of input.mediaItems) {
    mediaMetaByKey.set(`${m.type}:${m.id}`, m);
  }

  const push = (cand: AvatarCandidate) => {
    const clean = String(cand.url || '').trim();
    if (!isSafeHttpUrl(clean) || seenUrls.has(clean)) return;
    seenUrls.add(clean);
    out.push({ ...cand, url: clean });
  };

  const characterCandidates: AvatarCandidate[] = [];

  const registerCharacter = (
    id: string,
    charName: string,
    imageUrl: string | null | undefined,
    role: string,
    mediaTitle: string,
    mediaType: 'ANIME' | 'MANGA',
    mediaScore?: number | null,
  ) => {
    const cleanUrl = String(imageUrl || '').trim();
    const cleanName = String(charName || '').replace(/\s+/g, ' ').trim();
    if (!cleanName || !isSafeHttpUrl(cleanUrl)) return;
    const shortWork = formatAvatarShortLabel(mediaTitle);
    const upperRole = String(role || '').toUpperCase();
    const isMain = upperRole === 'MAIN';
    const hint = findCuratedHint(shortWork);
    const subtitle = hint?.workLabel || shortWork;
    const priority = getCharacterBoost(cleanName, upperRole, shortWork, mediaScore);
    characterCandidates.push({
      id,
      title: cleanName,
      subtitle,
      url: cleanUrl,
      kind: mediaType === 'ANIME' ? 'anime' : 'manga',
      category: isMain ? 'protagonist' : 'supporting',
      isProtagonist: isMain,
      isTextLogoCover: false,
      searchText: `${cleanName} ${subtitle} ${mediaTitle} ${getKindLabel(mediaType === 'ANIME' ? 'anime' : 'manga')}`.toLowerCase(),
      priority,
    });
  };

  // 1. Retratos em cache (dossier:v2:* ou avatar-portraits:v1:*)
  for (const p of input.cachedPortraits || []) {
    const ref = mediaMetaByKey.get(`${p.mediaType}:${p.mediaId}`);
    const workTitle = ref?.title || p.mediaTitle || 'Obra';
    registerCharacter(
      `cached-char-${p.mediaType}-${p.mediaId}-${p.id}`,
      p.name,
      p.imageUrl,
      p.role,
      workTitle,
      p.mediaType,
      ref?.score,
    );
  }

  // 2. Personagens anexados diretamente aos objetos AniList (edges + fallback legado nodes)
  for (const m of input.mediaItems) {
    const edges = m.characters?.edges || [];
    for (const edge of edges) {
      const node = edge?.node;
      if (!node?.name?.full) continue;
      registerCharacter(
        `edge-char-${m.type}-${m.id}-${node.id || node.name.full}`,
        node.name.full,
        node.image?.large || node.image?.medium,
        String(edge?.role || 'SUPPORTING'),
        m.title,
        m.type,
        m.score,
      );
    }
    const nodes = m.characters?.nodes || [];
    for (const node of nodes) {
      if (!node?.name?.full) continue;
      registerCharacter(
        `node-char-${m.type}-${m.id}-${node.id || node.name.full}`,
        node.name.full,
        node.image?.large || node.image?.medium,
        'MAIN',
        m.title,
        m.type,
        m.score,
      );
    }
  }

  // Ordenar retratos: protagonistas primeiro, curados com prioridade mais alta
  characterCandidates.sort((a, b) => {
    if (a.category !== b.category) {
      return a.category === 'protagonist' ? -1 : 1;
    }
    if (b.priority !== a.priority) return b.priority - a.priority;
    return a.title.localeCompare(b.title, 'pt-BR');
  });

  for (const ch of characterCandidates) {
    push(ch);
  }

  // 3. Capas do acervo (secundárias — marcando capas textuais/logo como Monster / 20th Century Boys)
  const coverCandidates: AvatarCandidate[] = [];

  for (const m of input.mediaItems) {
    const shortTitle = formatAvatarShortLabel(m.title);
    const kind: AvatarCandidateKind = m.type === 'ANIME' ? 'anime' : 'manga';
    const isLogoCover = shouldSkipCoverInProtagonistPicker(m.title);
    const hint = findCuratedHint(shortTitle);
    const scoreBoost = typeof m.score === 'number' && m.score > 0 ? Math.round(m.score * 2) : 0;
    coverCandidates.push({
      id: `cover-${m.type}-${m.id}`,
      title: shortTitle,
      subtitle: getKindLabel(kind),
      url: String(m.coverUrl || '').trim(),
      kind,
      category: 'cover',
      isProtagonist: false,
      isTextLogoCover: isLogoCover,
      searchText: `${shortTitle} ${m.title} ${getKindLabel(kind)} ${(hint?.protagonists || []).join(' ')}`.toLowerCase(),
      priority: scoreBoost + (hint ? 10 : 0) - (isLogoCover ? 100 : 0),
    });
  }

  for (const g of input.groups || []) {
    const shortTitle = formatAvatarShortLabel(g.title);
    const kindLabel = getKindLabel(g.kind);
    const isLogoCover = shouldSkipCoverInProtagonistPicker(g.title);
    const hint = findCuratedHint(shortTitle);
    coverCandidates.push({
      id: `cover-${g.kind}-${g.id}`,
      title: shortTitle,
      subtitle: kindLabel,
      url: String(g.coverUrl || '').trim(),
      kind: g.kind,
      category: 'cover',
      isProtagonist: false,
      isTextLogoCover: isLogoCover,
      searchText: `${shortTitle} ${g.title} ${kindLabel} ${(hint?.protagonists || []).join(' ')}`.toLowerCase(),
      priority: (hint ? 8 : 0) - (isLogoCover ? 100 : 0),
    });
  }

  for (const c of input.comics || []) {
    const shortTitle = formatAvatarShortLabel(c.title);
    const isLogoCover = shouldSkipCoverInProtagonistPicker(c.title);
    coverCandidates.push({
      id: `cover-comic-${c.id}`,
      title: shortTitle,
      subtitle: 'HQ',
      url: String(c.coverUrl || '').trim(),
      kind: 'comic',
      category: 'cover',
      isProtagonist: false,
      isTextLogoCover: isLogoCover,
      searchText: `${shortTitle} ${c.title} hq quadrinho`.toLowerCase(),
      priority: isLogoCover ? -100 : 0,
    });
  }

  coverCandidates.sort((a, b) => {
    if (a.isTextLogoCover !== b.isTextLogoCover) return a.isTextLogoCover ? 1 : -1;
    if (b.priority !== a.priority) return b.priority - a.priority;
    return a.title.localeCompare(b.title, 'pt-BR');
  });

  for (const cv of coverCandidates) {
    push(cv);
  }

  return out;
}
