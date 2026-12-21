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
}

// Placeholder API client ready to connect via Supabase Edge Function proxy (`atlas-sync`)
// once COMICVINE_API_KEY or METRON_API_TOKEN is configured in server secrets.
export async function checkComicsApiStatus(): Promise<ComicsApiStatus> {
  return {
    configured: false,
    provider: null,
    message:
      'Integração de API preparada e aguardando chave no servidor (COMICVINE_API_KEY ou METRON_API_TOKEN).',
  };
}

export async function searchComicsCatalog(_query: string): Promise<{
  configured: boolean;
  results: ComicSearchResult[];
}> {
  return { configured: false, results: [] };
}

export function normalizeComicSearchToEntry(result: ComicSearchResult): ComicEntry {
  return {
    id: `${result.source}:${result.externalId}`,
    title: result.title,
    publisher: result.publisher || 'Editora não informada',
    year: result.year ?? null,
    issuesRead: 0,
    totalIssues: result.totalIssues ?? null,
    status: 'PLANNING',
    rating: null,
    coverUrl: result.coverUrl ?? null,
    writers: [],
    artists: [],
    genres: [],
    description: result.description ?? null,
    externalId: result.externalId,
    source: result.source,
    notes: null,
    updatedAt: new Date().toISOString(),
  };
}
