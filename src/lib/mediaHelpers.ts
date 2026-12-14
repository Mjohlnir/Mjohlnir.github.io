import { countUniqueCompletedEpisodes } from '@/src/lib/progress';
import type {
  AniListMedia,
  AnimeSeriesGroup,
  FuzzyDate,
  LibraryEntry,
  WatchEvent,
} from '@/src/types/atlas';

export const STATUS_LABELS: Record<string, string> = {
  CURRENT: 'Em andamento',
  PLANNING: 'Planejado',
  COMPLETED: 'Concluído',
  PAUSED: 'Pausado',
  DROPPED: 'Abandonado',
  REPEATING: 'Revisitando',
};

export const MANGA_STATUS_LABELS: Record<string, string> = {
  CURRENT: 'Lendo',
  PLANNING: 'Planejado',
  COMPLETED: 'Concluído',
  PAUSED: 'Pausado',
  DROPPED: 'Abandonado',
  REPEATING: 'Relendo',
};

export const ANIME_STATUS_LABELS: Record<string, string> = {
  CURRENT: 'Assistindo',
  PLANNING: 'Planejado',
  COMPLETED: 'Concluído',
  PAUSED: 'Pausado',
  DROPPED: 'Abandonado',
  REPEATING: 'Reassistindo',
};

export const PUBLICATION_LABELS: Record<string, string> = {
  RELEASING: 'Publicando',
  FINISHED: 'Completo',
  NOT_YET_RELEASED: 'Não lançado',
  HIATUS: 'Em Hiato',
  CANCELLED: 'Cancelado',
};

export const PUBLICATION_FILTER_OPTIONS = [
  'Publicando',
  'Completo',
  'Em Hiato',
  'Cancelado',
] as const;

export const CRITICAL_DIMENSIONS = [
  'Arte',
  'História',
  'Ritmo',
  'Protagonista',
  'Evolução dos personagens',
  'Personagens secundários',
  'Começo',
  'Final',
  'Apego emocional',
] as const;

export const RELATION_LABELS: Record<string, string> = {
  ADAPTATION: 'Adaptação',
  SOURCE: 'Obra original',
  SEQUEL: 'Continuação',
  PREQUEL: 'Prequela',
  SIDE_STORY: 'História paralela',
  SPIN_OFF: 'Spin-off',
  ALTERNATIVE: 'Versão alternativa',
  CHARACTER: 'Personagens compartilhados',
  SUMMARY: 'Resumo',
  PARENT: 'Obra principal',
  OTHER: 'Outra relação',
  COMPILATION: 'Compilação',
  CONTAINS: 'Contém',
};

export const GENRE_LABELS: Record<string, string> = {
  Action: 'Ação',
  Adventure: 'Aventura',
  Comedy: 'Comédia',
  Drama: 'Drama',
  Ecchi: 'Ecchi',
  Fantasy: 'Fantasia',
  Hentai: 'Hentai',
  Horror: 'Terror',
  'Mahou Shoujo': 'Garota Mágica',
  Mecha: 'Mecha',
  Music: 'Música',
  Mystery: 'Mistério',
  Psychological: 'Psicológico',
  Romance: 'Romance',
  'Sci-Fi': 'Ficção Científica',
  'Slice of Life': 'Cotidiano',
  Sports: 'Esportes',
  Supernatural: 'Sobrenatural',
  Thriller: 'Suspense',
  'Martial Arts': 'Artes Marciais',
  Historical: 'Histórico',
  School: 'Escolar',
  Isekai: 'Isekai',
  Harem: 'Harém',
  'Boys Love': 'Boys Love',
  'Girls Love': 'Girls Love',
  Gourmet: 'Gastronomia',
  'Avant Garde': 'Vanguarda',
  'Award Winning': 'Premiado',
  Suspense: 'Suspense',
};

const GENRE_LABELS_LOWER: Record<string, string> = Object.fromEntries(
  Object.entries(GENRE_LABELS).map(([k, v]) => [k.toLowerCase(), v]),
);

export function translateGenre(genre?: string | null): string {
  if (!genre) return '';
  const trimmed = genre.trim();
  return GENRE_LABELS[trimmed] || GENRE_LABELS_LOWER[trimmed.toLowerCase()] || trimmed;
}

export function resolveMediaTitle(
  media?: Partial<AniListMedia> | null,
  aliases: Record<string, string> = {},
): string {
  if (!media) return 'Sem título';
  const manual = media.id != null ? aliases[String(media.id)] : undefined;
  if (manual) return manual;
  if (media.title?.english) return media.title.english;
  if (media.countryOfOrigin && ['KR', 'CN', 'TW'].includes(media.countryOfOrigin)) {
    const western = (media.synonyms || [])
      .filter((x) => /^[\x20-\x7e\u00c0-\u024f]+$/.test(x) && x.length > 3)
      .find((x) => /\s/.test(x) && !/^(the|a)\s?\d+$/i.test(x));
    if (western) return western;
  }
  return media.title?.romaji || media.title?.native || 'Sem título';
}

export function translateStaffRole(role?: string | null): string {
  const raw = String(role || '').trim();
  if (!raw) return '';
  if (/^story\s*&\s*art$/i.test(raw)) return 'História e Arte';
  if (/^original\s*story$/i.test(raw)) return 'História original';
  if (/^original\s*creator$/i.test(raw)) return 'Criador original';
  if (/^story$/i.test(raw)) return 'História';
  if (/^art$/i.test(raw)) return 'Arte';
  if (/^illustrator$/i.test(raw)) return 'Ilustração';
  if (/^author$/i.test(raw)) return 'Autor';
  if (/^writer$/i.test(raw)) return 'Roteiro';
  if (/^assistant$/i.test(raw)) return 'Assistente';
  if (/^editing$/i.test(raw)) return 'Edição';
  if (/^director$/i.test(raw)) return 'Direção';
  return raw
    .replace(/^Story Assistance/i, 'Assistência de história')
    .replace(/^Translator/i, 'Tradutor')
    .replace(/^Lettering/i, 'Letrista')
    .replace(/^Editing/i, 'Edição')
    .replace(/^Assistant/i, 'Assistente');
}

export function resolveCreators(media?: Partial<AniListMedia> | null): {
  summary: string;
  names: string[];
  hasStaff: boolean;
} {
  const edges = (media?.staff?.edges || []).filter((e) => e?.node?.name?.full);
  if (!edges.length) {
    const studios = (media?.studios?.nodes || []).map((s) => s.name).filter(Boolean);
    if (studios.length) {
      return {
        summary: studios.slice(0, 2).join(', '),
        names: studios,
        hasStaff: true,
      };
    }
    return { summary: 'Autoria não informada no AniList', names: [], hasStaff: false };
  }

  const allNames = [...new Set(edges.map((e) => e.node?.name?.full?.trim() || '').filter(Boolean))];
  const isAssist = (role: string) => /assist/i.test(role);

  const storyAndArtEdges = edges.filter(
    (e) => /story\s*&\s*art/i.test(e.role || '') && !isAssist(e.role || ''),
  );
  const directStoryEdges = edges.filter(
    (e) =>
      /\b(story|author|writer)\b/i.test(e.role || '') &&
      !/original/i.test(e.role || '') &&
      !isAssist(e.role || ''),
  );
  const originalStoryEdges = edges.filter(
    (e) => /original\s*(story|creator|work)/i.test(e.role || '') && !isAssist(e.role || ''),
  );
  const storyEdges = directStoryEdges.length ? directStoryEdges : originalStoryEdges;
  const artEdges = edges.filter(
    (e) => /\b(art|illustrator)\b/i.test(e.role || '') && !isAssist(e.role || ''),
  );
  const directorEdges = edges.filter(
    (e) => /\bdirector\b/i.test(e.role || '') && !isAssist(e.role || ''),
  );

  const parts: string[] = [];
  const usedNames = new Set<string>();
  const addPart = (name: string | null | undefined, label?: string) => {
    const clean = name?.trim();
    if (!clean) return;
    const text = label ? `${clean} (${label})` : clean;
    if (!parts.includes(text)) {
      parts.push(text);
    }
    usedNames.add(clean);
  };

  for (const edge of storyAndArtEdges.slice(0, 2)) {
    addPart(edge.node?.name?.full, 'História e Arte');
  }

  if (storyEdges.length && artEdges.length) {
    const primaryStory = storyEdges[0];
    const primaryArt =
      artEdges.find((a) => a.node?.name?.full?.trim() !== primaryStory.node?.name?.full?.trim()) ||
      artEdges[0];
    if (
      primaryStory.node?.name?.full?.trim() &&
      primaryStory.node.name.full.trim() === primaryArt.node?.name?.full?.trim()
    ) {
      addPart(primaryStory.node.name.full, 'História e Arte');
    } else {
      addPart(primaryStory.node?.name?.full, 'História');
      addPart(primaryArt.node?.name?.full, 'Arte');
    }
  } else if (storyEdges.length) {
    for (const edge of storyEdges.slice(0, 2)) {
      addPart(edge.node?.name?.full, 'História');
    }
  } else if (artEdges.length) {
    for (const edge of artEdges.slice(0, 2)) {
      addPart(edge.node?.name?.full, 'Arte');
    }
  } else if (directorEdges.length) {
    for (const edge of directorEdges.slice(0, 2)) {
      addPart(edge.node?.name?.full, 'Direção');
    }
  }

  if (!parts.length) {
    for (const edge of edges.slice(0, 2)) {
      const full = edge.node?.name?.full?.trim();
      const role = translateStaffRole(edge.role);
      addPart(full, role || undefined);
    }
  }

  return {
    summary: parts.join(' · ') || 'Autoria não informada no AniList',
    names: allNames,
    hasStaff: allNames.length > 0,
  };
}

export function normalizeCriticalDimensions(
  raw: Record<string, unknown> | null | undefined,
): Record<string, number> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw)) {
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0 || n > 10 || String(v).trim() === '') continue;
    if (/^[0-8]$/.test(k)) {
      const name = CRITICAL_DIMENSIONS[Number(k)];
      if (name) out[name] = n;
    } else if ((CRITICAL_DIMENSIONS as readonly string[]).includes(k)) {
      out[k] = n;
    }
  }
  return out;
}

export function getCriticalMean(
  raw: Record<string, unknown> | null | undefined,
): number | null {
  const norm = normalizeCriticalDimensions(raw);
  const vals = Object.values(norm);
  return vals.length ? computeMean(vals) : null;
}

export function resolveCoverUrl(media?: Partial<AniListMedia> | null): string {
  const raw =
    media?.coverImage?.extraLarge || media?.coverImage?.large || media?.coverImage?.medium || '';
  return isSafeHttpUrl(raw) ? raw : '';
}

export function isSafeHttpUrl(url?: string | null): boolean {
  if (!url || typeof url !== 'string') return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function classifyMangaOrigin(media?: Partial<AniListMedia> | null): string {
  if (!media) return 'Outro';
  if (media.countryOfOrigin === 'KR') return 'Manhwa / webtoon';
  if (media.countryOfOrigin === 'CN' || media.countryOfOrigin === 'TW') return 'Manhua';
  if (media.countryOfOrigin === 'JP') return 'Mangá';
  return media.format || 'Outro';
}

export function publicationLabel(status?: string | null): string {
  if (!status) return 'Não informado';
  return PUBLICATION_LABELS[status] || status;
}

export function resolveEffectivePublicationStatus(
  media?: Partial<AniListMedia> | null,
  source?: { publication_status?: string | null } | null,
): string | null {
  const aniStatus = media?.status ?? null;
  const extStatus = source?.publication_status ?? null;
  if (!aniStatus) return extStatus;
  if (aniStatus === 'FINISHED' || aniStatus === 'CANCELLED') {
    return aniStatus;
  }
  if (aniStatus === 'RELEASING' && extStatus) {
    return extStatus;
  }
  return extStatus || aniStatus;
}

export function fuzzyToDate(d?: FuzzyDate | null): Date | null {
  if (!d?.year) return null;
  return new Date(d.year, (d.month || 1) - 1, d.day || 1);
}

export function formatFuzzyDate(d?: FuzzyDate | null): string {
  if (!d?.year) return '—';
  return `${String(d.day || 1).padStart(2, '0')}/${String(d.month || 1).padStart(2, '0')}/${d.year}`;
}

export function formatIsoDate(iso?: string | null): string {
  if (!iso) return '—';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '—';
  return new Date(ts).toLocaleDateString('pt-BR', { timeZone: 'UTC' });
}

export function stripHtml(raw?: string | null): string {
  return String(raw || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function computeMean(values: number[]): number {
  if (!values.length) return 0;
  return values.reduce((acc, v) => acc + v, 0) / values.length;
}

export function computeAffinity(media: AniListMedia, entries: LibraryEntry[]): number {
  return explainAffinity(media, entries).score;
}

export function explainAffinity(
  media: AniListMedia,
  entries: LibraryEntry[],
): {
  score: number;
  matchedGenres: string[];
  matchedTags: string[];
  reason: string;
} {
  const genreScores: Record<string, number[]> = {};
  const tagScores: Record<string, number[]> = {};

  for (const e of entries) {
    // Use well-rated or completed entries; avoid letting dropped/low-rated works pull up suggestions
    if (e.status === 'DROPPED' || (e.score > 0 && e.score < 5)) continue;
    const effectiveScore = e.score > 0 ? e.score : e.status === 'COMPLETED' ? 7.5 : 0;
    if (effectiveScore <= 0) continue;

    for (const g of e.media.genres || []) {
      (genreScores[g] ??= []).push(effectiveScore);
    }
    for (const t of (e.media.tags || []).slice(0, 6)) {
      if ((t.rank ?? 0) >= 60) {
        (tagScores[t.name] ??= []).push(effectiveScore);
      }
    }
  }

  const matchedGenres = (media.genres || []).filter((g) => genreScores[g]?.length);
  const matchedTags = (media.tags || [])
    .filter((t) => (t.rank ?? 0) >= 60 && tagScores[t.name]?.length)
    .map((t) => t.name)
    .slice(0, 3);

  const genreVals = matchedGenres.map((g) => computeMean(genreScores[g]));
  const tagVals = matchedTags.map((t) => computeMean(tagScores[t]));
  const combinedPersonal = [...genreVals, ...tagVals];

  const personal = combinedPersonal.length ? computeMean(combinedPersonal) : 5;
  const pub = (media.averageScore || 0) / 10;
  const pop = Math.min(10, Math.log10(Math.max(1, media.popularity || 1)) * 2);
  const score = 0.52 * personal + 0.38 * pub + 0.1 * pop;

  const reasons: string[] = [];
  if (matchedGenres.length) {
    reasons.push(`Gêneros afinados: ${matchedGenres.slice(0, 3).map(translateGenre).join(', ')}`);
  }
  if (matchedTags.length) {
    reasons.push(`Temas: ${matchedTags.slice(0, 2).join(', ')}`);
  }
  if (media.averageScore) {
    reasons.push(`Comunidade ${media.averageScore}/100`);
  }

  return {
    score,
    matchedGenres,
    matchedTags,
    reason: reasons.join(' · ') || 'Baseado no perfil geral da coleção',
  };
}

export function groupWatchEventsBySeries(events: WatchEvent[]): AnimeSeriesGroup[] {
  const map = new Map<string, AnimeSeriesGroup>();
  for (const r of events) {
    const key = r.series_id || `sem-id-${r.id}`;
    let group = map.get(key);
    if (!group) {
      group = {
        id: key,
        title: r.series || 'Título não identificado',
        rows: [],
        completeCount: 0,
        uniqueEpisodeCount: 0,
        years: new Set<string>(),
        latestDate: '',
      };
      map.set(key, group);
    }
    group.rows.push(r);
    if (r.completed) group.completeCount++;
    if (r.date) {
      group.years.add(r.date.slice(0, 4));
      if (r.date > group.latestDate) group.latestDate = r.date;
    }
  }
  for (const group of map.values()) {
    group.uniqueEpisodeCount = countUniqueCompletedEpisodes(group.rows).count;
  }
  return [...map.values()];
}

export function computeWatchStatus(r: WatchEvent): {
  complete: boolean;
  pct: number | null;
  label: string | null;
} {
  if (r.completed) {
    return { complete: true, pct: 100, label: 'Assistido' };
  }
  const duration = Number(r.duration_ms) / 1000;
  const head = Number(r.playhead);
  if (
    !Number.isFinite(duration) ||
    duration <= 0 ||
    r.duration_ms == null ||
    !Number.isFinite(head) ||
    r.playhead == null
  ) {
    return { complete: false, pct: null, label: null };
  }
  const pct = Math.max(0, Math.min(100, (head / duration) * 100));
  const remaining = Math.max(0, Math.ceil((duration - Math.max(0, head)) / 60));
  return {
    complete: false,
    pct,
    label: remaining > 0 ? `${remaining} min restantes` : 'Quase concluído',
  };
}

export function currentAnimeSeason(): { year: number; season: 'WINTER' | 'SPRING' | 'SUMMER' | 'FALL'; label: string } {
  const now = new Date();
  const m = now.getMonth() + 1;
  const year = now.getFullYear();
  if (m <= 3) return { year, season: 'WINTER', label: 'Inverno' };
  if (m <= 6) return { year, season: 'SPRING', label: 'Primavera' };
  if (m <= 9) return { year, season: 'SUMMER', label: 'Verão' };
  return { year, season: 'FALL', label: 'Outono' };
}
