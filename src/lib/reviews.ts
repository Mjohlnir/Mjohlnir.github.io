import type { AtlasReview, ReviewCategory, ShareableSection } from '@/src/types/atlas';

export const SHAREABLE_SECTIONS: Array<{
  id: ShareableSection;
  label: string;
  description: string;
}> = [
  { id: 'perfil', label: 'Meu perfil', description: 'Resumo geral, estatísticas rápidas e recentes' },
  { id: 'acompanhamento', label: 'Acompanhamento', description: 'Obras em andamento e pendências' },
  { id: 'mangas', label: 'Mangás', description: 'Biblioteca completa com filtros e dossiês' },
  { id: 'animes', label: 'Animes', description: 'Lista AniList e históricos de streaming' },
  { id: 'series', label: 'Séries', description: 'Catálogo de séries com filtros e capas' },
  { id: 'filmes', label: 'Filmes', description: 'Catálogo de filmes com filtros e capas' },
  { id: 'quadrinhos', label: 'Quadrinhos', description: 'Estante de HQs e graphic novels' },
  { id: 'criticas', label: 'Críticas', description: 'Notas e análises publicadas pelo usuário' },
  { id: 'ranking', label: 'Avaliações e Ranking', description: 'Ranking crítico e notas por critério' },
  { id: 'estatisticas', label: 'Atividades e Stats', description: 'Gráficos e histórico de consumo' },
  { id: 'retrospectiva', label: 'Retrospectiva', description: 'Resumo anual consolidado' },
];

export const DEFAULT_SHARED_SECTIONS: ShareableSection[] = [
  'perfil',
  'mangas',
  'animes',
  'series',
  'filmes',
  'criticas',
  'ranking',
];

export const REVIEW_CATEGORY_LABELS: Record<ReviewCategory, string> = {
  anime: 'Anime',
  manga: 'Mangá',
  series: 'Série',
  movie: 'Filme',
  comic: 'Quadrinho',
};

export interface ScoreBandMeta {
  label: string;
  shortLabel: string;
  badgeBg: string;
  badgeText: string;
  textClass: string;
  barClass: string;
  hexColor: string;
}

export function getScoreBandMeta(score: number): ScoreBandMeta {
  const s = Math.max(0, Math.min(100, Math.round(score)));
  if (s >= 90) {
    return {
      label: 'Aclamação Universal',
      shortLabel: 'Aclamação',
      badgeBg: 'bg-emerald-500',
      badgeText: 'text-white',
      textClass: 'text-emerald-400',
      barClass: 'bg-emerald-500',
      hexColor: '#10b981',
    };
  }
  if (s >= 75) {
    return {
      label: 'Favorável',
      shortLabel: 'Favorável',
      badgeBg: 'bg-emerald-500/90',
      badgeText: 'text-white',
      textClass: 'text-emerald-400',
      barClass: 'bg-emerald-500',
      hexColor: '#10b981',
    };
  }
  if (s >= 50) {
    return {
      label: 'Misto',
      shortLabel: 'Misto',
      badgeBg: 'bg-amber-500',
      badgeText: 'text-[#140e06]',
      textClass: 'text-amber-300',
      barClass: 'bg-amber-400',
      hexColor: '#f59e0b',
    };
  }
  return {
    label: 'Desfavorável',
    shortLabel: 'Desfavorável',
    badgeBg: 'bg-rose-500',
    badgeText: 'text-white',
    textClass: 'text-rose-400',
    barClass: 'bg-rose-500',
    hexColor: '#f43f5e',
  };
}

export function getScoreSliderTrackBackground(score: number): string {
  const s = Math.max(0, Math.min(100, Math.round(Number(score) || 0)));
  const band = getScoreBandMeta(s);
  return `linear-gradient(to right, ${band.hexColor} 0%, ${band.hexColor} ${s}%, rgba(255, 255, 255, 0.14) ${s}%, rgba(255, 255, 255, 0.14) 100%)`;
}

export interface ReviewAggregateSummary {
  count: number;
  mean: number | null;
  positive: number;
  mixed: number;
  negative: number;
  min: number | null;
  max: number | null;
}

export function summarizeReviews(reviews: AtlasReview[]): ReviewAggregateSummary {
  if (!reviews.length) {
    return { count: 0, mean: null, positive: 0, mixed: 0, negative: 0, min: null, max: null };
  }
  let sum = 0;
  let positive = 0;
  let mixed = 0;
  let negative = 0;
  let min = 100;
  let max = 0;
  for (const r of reviews) {
    const s = Math.max(0, Math.min(100, Math.round(Number(r.score) || 0)));
    sum += s;
    if (s >= 75) positive++;
    else if (s >= 50) mixed++;
    else negative++;
    if (s < min) min = s;
    if (s > max) max = s;
  }
  return {
    count: reviews.length,
    mean: Math.round(sum / reviews.length),
    positive,
    mixed,
    negative,
    min,
    max,
  };
}

export function extractMentionHandles(text: string): string[] {
  const handles = new Set<string>();
  const re = /(?:^|\s)@([a-zA-Z0-9._-]{2,32})/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    handles.add(match[1].toLowerCase());
    if (handles.size >= 10) break;
  }
  return [...handles];
}

export function tokenizeCommentWithMentions(
  text: string,
): Array<{ type: 'text' | 'mention'; value: string }> {
  const out: Array<{ type: 'text' | 'mention'; value: string }> = [];
  const re = /(@[a-zA-Z0-9._-]{2,32})/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    if (match.index > lastIndex) {
      out.push({ type: 'text', value: text.slice(lastIndex, match.index) });
    }
    out.push({ type: 'mention', value: match[1] });
    lastIndex = match.index + match[1].length;
  }
  if (lastIndex < text.length) {
    out.push({ type: 'text', value: text.slice(lastIndex) });
  }
  return out;
}

export function normalizeShareSlug(raw: string): string {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

export function sanitizeHandle(raw: string): string {
  const base = String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '')
    .slice(0, 28);
  return base || 'membro';
}

const REVIEW_EDITION_NOISE_RE =
  /(?:\s*[-–—:,]\s*|\s+\(|\s+)(?:extended\s+(?:edition|cut|version)|theatrical\s+(?:edition|cut|version)|director'?s\s+cut|special\s+edition|ultimate\s+(?:edition|cut)|collector'?s\s+edition|anniversary\s+edition|complete\s+edition|unrated(?:\s+edition|\s+cut)?|uncut|remastered|restored|final\s+cut|redux|imax(?:\s+edition)?|4k|uhd|hdr\d*\+?|dublado|legendado|vers[aã]o\s+estendida|edi[cç][aã]o\s+estendida|vers[aã]o\s+do\s+diretor)(?:\))?\s*$/gi;

export function normalizeReviewTitleKey(raw: string): string {
  let text = String(raw || '').replace(/\s+/g, ' ').trim();
  text = text.replace(/\s*\(\d{4}\)\s*$/, '').trim();
  for (let i = 0; i < 3; i++) {
    const next = text.replace(REVIEW_EDITION_NOISE_RE, '').trim();
    if (next === text) break;
    text = next;
  }
  text = text.replace(/[\s\-–—:,]+$/, '').trim();
  text = text.replace(/^(.{4,}?)\s+1\s*[:\-–—]\s+(.+)$/, '$1: $2').trim();
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’‘]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\bzero\b/g, '0')
    .replace(/^(?:the|a|an|o|os|as)\s+/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function doesReviewMatchMedia(
  review: Pick<AtlasReview, 'mediaKey' | 'category' | 'mediaTitle' | 'mediaYear'>,
  target: {
    mediaKey?: string | null;
    category: ReviewCategory;
    title: string;
    altTitles?: Array<string | null | undefined>;
    year?: number | null;
  },
): boolean {
  if (target.mediaKey && review.mediaKey === target.mediaKey) return true;
  const isMovieAnimePair =
    (review.category === 'movie' && target.category === 'anime') ||
    (review.category === 'anime' && target.category === 'movie');
  if (review.category !== target.category && !isMovieAnimePair) return false;
  const revKey = normalizeReviewTitleKey(review.mediaTitle);
  if (!revKey || revKey.length < 3) return false;

  const candidates = [target.title, ...(target.altTitles || [])]
    .filter((t): t is string => Boolean(t && String(t).trim()))
    .map((t) => normalizeReviewTitleKey(t))
    .filter((k) => k.length >= 3);

  if (!candidates.includes(revKey)) return false;

  if (
    review.mediaYear != null &&
    target.year != null &&
    Number.isInteger(review.mediaYear) &&
    Number.isInteger(target.year)
  ) {
    return Math.abs(review.mediaYear - target.year) <= 2;
  }
  return true;
}
