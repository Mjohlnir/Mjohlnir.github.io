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
  writers: string[];
  artists: string[];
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
  return cleaned ? cleaned.slice(0, 1200) : null;
}

export function normalizeComicSearchToEntry(
  result: ComicSearchResult | ComicDetailResult,
): ComicEntry {
  const detail = result as Partial<ComicDetailResult>;
  return {
    id: `${result.source}:${result.externalId}`,
    title: result.title,
    publisher: result.publisher || 'Independente',
    year: result.year ?? null,
    issuesRead: 0,
    totalIssues: result.totalIssues ?? null,
    status: 'PLANNING',
    rating: null,
    coverUrl: result.coverUrl ?? null,
    writers: Array.isArray(detail.writers) ? detail.writers : [],
    artists: Array.isArray(detail.artists) ? detail.artists : [],
    genres: [],
    description: result.description ?? null,
    externalId: result.externalId,
    source: result.source,
    notes: null,
    updatedAt: new Date().toISOString(),
  };
}
