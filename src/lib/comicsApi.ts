import type { ComicEntry } from '@/src/types/atlas';

export type ComicsProviderId = 'comicvine' | 'metron';

export interface ComicsProviderInfo {
  id: ComicsProviderId;
  name: string;
  website: string;
  description: string;
  envHint: string;
}

export const COMICS_API_PROVIDERS: ComicsProviderInfo[] = [
  {
    id: 'comicvine',
    name: 'Comic Vine API',
    website: 'https://comicvine.gamespot.com/api/',
    description:
      'Banco de dados abrangente de HQs, volumes, edições, editoras (DC, Marvel, Image, Dark Horse) e roteiristas.',
    envHint: 'COMICVINE_API_KEY',
  },
  {
    id: 'metron',
    name: 'Metron Comic Database',
    website: 'https://metron.cloud/',
    description:
      'Catálogo aberto focado em quadrinhos ocidentais com séries, arcos, capas e créditos estruturados.',
    envHint: 'METRON_API_TOKEN',
  },
];

export interface ComicsApiStatus {
  configured: boolean;
  provider: ComicsProviderId | null;
  message: string;
}

export interface ComicSearchResult {
  externalId: string;
  source: ComicsProviderId;
  title: string;
  publisher: string;
  year: number | null;
  totalIssues: number | null;
  coverUrl: string | null;
  description: string | null;
  siteUrl?: string | null;
}

export interface ComicDetailResult extends ComicSearchResult {
  releaseDate: string | null;
  lastIssueDate?: string | null;
  firstIssue?: { number?: string | null; name?: string | null; coverDate?: string | null; siteUrl?: string | null } | null;
  lastIssue?: { number?: string | null; name?: string | null; coverDate?: string | null; siteUrl?: string | null } | null;
  publicationStatus?: 'RELEASING' | 'FINISHED' | 'HIATUS' | 'CANCELLED' | 'UNKNOWN';
  deck?: string | null;
  writers: string[];
  artists: string[];
  staffCredits?: Array<{ name: string; role: string; roleLabel: string }>;
  characters?: string[];
  concepts?: string[];
  locations?: string[];
}

export function translateComicRole(rawRole: string): string {
  const r = String(rawRole || '').toLowerCase();
  if (r.includes('writer') || r.includes('script') || r.includes('plotter') || r.includes('story')) {
    return 'Roteirista';
  }
  if (r.includes('penciler') || r.includes('penciller')) return 'Desenhista';
  if (r.includes('inker')) return 'Arte-final';
  if (r.includes('colorist') || r.includes('colourist')) return 'Colorista';
  if (r.includes('letterer')) return 'Letrista';
  if (r.includes('cover')) return 'Capa';
  if (r.includes('editor')) return 'Editor';
  if (r.includes('creator')) return 'Criador';
  if (r.includes('artist') || r.includes('illustrator') || r.includes('painter')) return 'Artista';
  return rawRole ? rawRole.charAt(0).toUpperCase() + rawRole.slice(1) : 'Equipe';
}

export function inferComicPublicationStatus(
  lastIssueDate?: string | null,
): 'RELEASING' | 'FINISHED' | 'UNKNOWN' {
  const raw = String(lastIssueDate || '').trim();
  if (!raw) return 'UNKNOWN';
  const parsed = Date.parse(raw);
  if (!Number.isFinite(parsed)) return 'UNKNOWN';
  const daysSinceLast = (Date.now() - parsed) / 86400000;
  if (daysSinceLast > 180) return 'FINISHED';
  return 'RELEASING';
}

export function stripComicHtml(raw: unknown): string | null {
  const input = String(raw || '').trim();
  if (!input) return null;
  const cleaned = input
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
  return cleaned ? cleaned.slice(0, 4000) : null;
}

export function normalizeComicSearchToEntry(
  result: ComicSearchResult | ComicDetailResult,
): ComicEntry {
  const detail = result as Partial<ComicDetailResult>;
  const pubStatus = detail.publicationStatus || inferComicPublicationStatus(detail.lastIssueDate);
  const concepts = Array.isArray(detail.concepts) ? detail.concepts : [];
  return {
    id: `${result.source}:${result.externalId}`,
    title: result.title,
    publisher: result.publisher || 'Independente',
    year: result.year ?? null,
    releaseDate: detail.releaseDate ?? null,
    lastIssueDate: detail.lastIssueDate ?? null,
    firstIssue: detail.firstIssue ?? null,
    lastIssue: detail.lastIssue ?? null,
    issuesRead: 0,
    totalIssues: result.totalIssues ?? null,
    status: 'PLANNING',
    publicationStatus: pubStatus,
    rating: null,
    coverUrl: result.coverUrl ?? null,
    writers: Array.isArray(detail.writers) ? detail.writers : [],
    artists: Array.isArray(detail.artists) ? detail.artists : [],
    staffCredits: Array.isArray(detail.staffCredits) ? detail.staffCredits : [],
    characters: Array.isArray(detail.characters) ? detail.characters : [],
    concepts,
    locations: Array.isArray(detail.locations) ? detail.locations : [],
    genres: concepts.slice(0, 8),
    description: result.description ?? null,
    deck: detail.deck ?? null,
    externalId: result.externalId,
    source: result.source,
    siteUrl: result.siteUrl ?? null,
    notes: null,
    updatedAt: new Date().toISOString(),
  };
}
