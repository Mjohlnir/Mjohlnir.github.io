import type { AniListMedia } from '@/src/types/atlas';

export type AnimeSeason = 'WINTER' | 'SPRING' | 'SUMMER' | 'FALL';

export const ANIME_SEASONS: Array<{ key: AnimeSeason; label: string; months: string }> = [
  { key: 'WINTER', label: 'Inverno', months: 'Jan–Mar' },
  { key: 'SPRING', label: 'Primavera', months: 'Abr–Jun' },
  { key: 'SUMMER', label: 'Verão', months: 'Jul–Set' },
  { key: 'FALL', label: 'Outono', months: 'Out–Dez' },
];

export interface UpcomingQueueItem {
  anilistId: number;
  title: string;
  coverUrl?: string | null;
  season?: AnimeSeason | null;
  seasonYear?: number | null;
  startDateMs?: number | null;
  studio?: string | null;
  addedAt: number;
}

export function getCurrentAnimeSeason(now = new Date()): { season: AnimeSeason; year: number } {
  const month = now.getMonth() + 1; // 1..12
  const year = now.getFullYear();
  if (month <= 3) return { season: 'WINTER', year };
  if (month <= 6) return { season: 'SPRING', year };
  if (month <= 9) return { season: 'SUMMER', year };
  return { season: 'FALL', year };
}

export function getNextAnimeSeason(season: AnimeSeason, year: number): { season: AnimeSeason; year: number } {
  if (season === 'WINTER') return { season: 'SPRING', year };
  if (season === 'SPRING') return { season: 'SUMMER', year };
  if (season === 'SUMMER') return { season: 'FALL', year };
  return { season: 'WINTER', year: year + 1 };
}

export function getPremiereTimestampMs(media: Pick<AniListMedia, 'nextAiringEpisode' | 'startDate'>): number | null {
  if (
    media.nextAiringEpisode &&
    media.nextAiringEpisode.episode === 1 &&
    typeof media.nextAiringEpisode.airingAt === 'number' &&
    media.nextAiringEpisode.airingAt > 0
  ) {
    return media.nextAiringEpisode.airingAt * 1000;
  }
  const sd = media.startDate;
  if (sd?.year && sd.year >= 1990) {
    const month = sd.month && sd.month >= 1 && sd.month <= 12 ? sd.month : 1;
    const day = sd.day && sd.day >= 1 && sd.day <= 31 ? sd.day : 1;
    return Date.UTC(sd.year, month - 1, day, 0, 0, 0);
  }
  return null;
}

export function formatReleaseDateShort(media: Pick<AniListMedia, 'startDate' | 'nextAiringEpisode'>): string {
  const sd = media.startDate;
  if (sd?.year) {
    if (sd.month && sd.day) {
      return `${String(sd.day).padStart(2, '0')}/${String(sd.month).padStart(2, '0')}/${sd.year}`;
    }
    if (sd.month) {
      const months = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
      return `${months[sd.month - 1] || sd.month}/${sd.year}`;
    }
    return String(sd.year);
  }
  if (media.nextAiringEpisode?.airingAt) {
    const d = new Date(media.nextAiringEpisode.airingAt * 1000);
    return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
  }
  return 'Data a confirmar';
}

export function formatCountdownToPremiere(
  targetMs: number | null,
  nowMs = Date.now(),
  status?: string | null,
): { label: string; tone: 'soon' | 'upcoming' | 'airing' | 'tba' } {
  if (!targetMs || !Number.isFinite(targetMs)) {
    if (status === 'RELEASING') return { label: 'Em exibição', tone: 'airing' };
    if (status === 'FINISHED') return { label: 'Lançado', tone: 'airing' };
    return { label: 'A confirmar', tone: 'tba' };
  }
  const diff = targetMs - nowMs;
  if (diff <= 0) {
    if (status === 'RELEASING') return { label: 'No ar', tone: 'airing' };
    if (status === 'FINISHED') return { label: 'Lançado', tone: 'airing' };
    return { label: 'Estreia hoje', tone: 'soon' };
  }
  const totalMinutes = Math.floor(diff / 60000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;
  if (days >= 1) {
    return {
      label: `Em ${days}d ${String(hours).padStart(2, '0')}h`,
      tone: days <= 7 ? 'soon' : 'upcoming',
    };
  }
  if (hours >= 1) {
    return {
      label: `Em ${hours}h ${String(minutes).padStart(2, '0')}m`,
      tone: 'soon',
    };
  }
  return {
    label: `Em ${Math.max(1, minutes)}m`,
    tone: 'soon',
  };
}

export function getUpcomingQueueStorageKey(userId?: string | null): string {
  return `atlas-upcoming-queue-v1:${userId || 'local'}`;
}

export function readUpcomingQueue(userId?: string | null): UpcomingQueueItem[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = JSON.parse(localStorage.getItem(getUpcomingQueueStorageKey(userId)) || '[]');
    if (!Array.isArray(raw)) return [];
    return raw.filter(
      (item): item is UpcomingQueueItem =>
        Boolean(item && typeof item === 'object' && typeof item.anilistId === 'number'),
    );
  } catch {
    return [];
  }
}

export function writeUpcomingQueue(userId: string | null | undefined, items: UpcomingQueueItem[]): boolean {
  try {
    if (typeof localStorage === 'undefined') return false;
    localStorage.setItem(getUpcomingQueueStorageKey(userId), JSON.stringify(items.slice(0, 200)));
    return true;
  } catch {
    return false;
  }
}
