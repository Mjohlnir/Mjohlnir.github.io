import type { ActivityItem, AniListMedia, MediaType } from '@/src/types/atlas';

const ANILIST_ENDPOINT = 'https://graphql.anilist.co';

// Fila serializada com espaçamento mínimo e backoff para evitar HTTP 429 no AniList
let queueTail: Promise<unknown> = Promise.resolve();
let lastRequestAt = 0;
const MIN_SPACING_MS = 380;

const responseCache = new Map<string, { expiresAt: number; data: unknown }>();
const CACHE_TTL_MS = 5 * 60 * 1000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function anilistQuery<T = Record<string, unknown>>(
  query: string,
  variables: Record<string, unknown> = {},
  options: { cacheKey?: string; ttlMs?: number; skipCache?: boolean } = {},
): Promise<T> {
  const key = options.cacheKey ?? JSON.stringify({ query, variables });
  if (!options.skipCache) {
    const hit = responseCache.get(key);
    if (hit && hit.expiresAt > Date.now()) {
      return hit.data as T;
    }
  }

  const run = async (): Promise<T> => {
    const wait = Math.max(0, MIN_SPACING_MS - (Date.now() - lastRequestAt));
    if (wait > 0) await sleep(wait);

    for (let attempt = 0; attempt < 3; attempt++) {
      lastRequestAt = Date.now();
      const res = await fetch(ANILIST_ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ query, variables }),
      });

      if (res.status === 429) {
        const retryAfter = Number(res.headers.get('Retry-After')) || 3 * (attempt + 1);
        if (attempt < 2) {
          await sleep(Math.min(retryAfter, 15) * 1000);
          continue;
        }
        throw new Error('Limite temporário do AniList (429). Aguarde alguns instantes e tente novamente.');
      }

      const payload = await res.json().catch(() => null);
      const errors = Array.isArray(payload?.errors)
        ? payload.errors.map((e: { message?: string }) => e.message).filter(Boolean).join('; ')
        : '';

      if (!res.ok || errors) {
        throw new Error(errors || `AniList HTTP ${res.status}`);
      }
      if (!payload?.data) {
        throw new Error('O AniList não retornou dados válidos.');
      }

      responseCache.set(key, {
        expiresAt: Date.now() + (options.ttlMs ?? CACHE_TTL_MS),
        data: payload.data,
      });

      return payload.data as T;
    }

    throw new Error('Não foi possível consultar o AniList.');
  };

  const next = queueTail.then(run, run);
  queueTail = next.catch(() => undefined);
  return next;
}

const MANGA_FIELDS = `
  id type title{romaji english native} synonyms
  coverImage{extraLarge large medium} bannerImage
  description(asHtml:false)
  format status countryOfOrigin
  startDate{year month day} endDate{year month day}
  chapters volumes genres tags{name rank}
  averageScore popularity siteUrl
  staff(perPage:15){edges{role node{id name{full} image{medium}}}}
`;

const ANIME_LIST_FIELDS = `
  id type title{romaji english native} synonyms
  coverImage{extraLarge large medium} bannerImage
  description(asHtml:false)
  format status countryOfOrigin seasonYear
  startDate{year month day} endDate{year month day}
  episodes duration nextAiringEpisode{episode airingAt}
  genres tags{name rank}
  averageScore popularity siteUrl
  studios(isMain:true){nodes{name isAnimationStudio}}
  staff(perPage:10){edges{role node{id name{full}}}}
`;

export interface RawAniListListEntry {
  status: string;
  progress: number;
  progressVolumes?: number;
  repeat?: number;
  score: number;
  updatedAt?: number;
  notes?: string | null;
  startedAt?: { year?: number; month?: number; day?: number } | null;
  completedAt?: { year?: number; month?: number; day?: number } | null;
  media: AniListMedia;
}

export async function fetchAniListCollection(
  username: string,
  mediaType: MediaType,
  onProgress?: (count: number) => void,
): Promise<{ scoreFormat: string | null; entries: RawAniListListEntry[] }> {
  const userRes = await anilistQuery<{
    User?: { id: number; name: string; mediaListOptions?: { scoreFormat?: string } };
  }>(
    `query($name:String){User(name:$name){id name mediaListOptions{scoreFormat}}}`,
    { name: username },
    { skipCache: true },
  );

  if (!userRes.User?.id) {
    throw new Error('Usuário AniList não encontrado.');
  }

  const scoreFormat = userRes.User.mediaListOptions?.scoreFormat || null;
  const fields = mediaType === 'MANGA' ? MANGA_FIELDS : ANIME_LIST_FIELDS;
  const entries: RawAniListListEntry[] = [];

  for (let page = 1; page <= 60; page++) {
    const data = await anilistQuery<{
      Page?: {
        pageInfo?: { hasNextPage?: boolean };
        mediaList?: RawAniListListEntry[];
      };
    }>(
      `query($name:String,$page:Int,$type:MediaType){
        Page(page:$page,perPage:40){
          pageInfo{hasNextPage}
          mediaList(userName:$name,type:$type,sort:UPDATED_TIME_DESC){
            status progress progressVolumes repeat score updatedAt notes
            startedAt{year month day} completedAt{year month day}
            media{${fields}}
          }
        }
      }`,
      { name: username, page, type: mediaType },
      { skipCache: true },
    );

    const batch = data.Page?.mediaList || [];
    entries.push(...batch);
    onProgress?.(entries.length);
    if (!data.Page?.pageInfo?.hasNextPage) break;
  }

  return { scoreFormat, entries };
}

export async function fetchAniListActivity(
  username: string,
  mediaType?: MediaType,
  options: { daysBack?: number; maxPages?: number; skipCache?: boolean } = {},
): Promise<{ activities: ActivityItem[]; partial: boolean }> {
  const u = await anilistQuery<{ User?: { id: number } }>(
    `query($name:String){User(name:$name){id name}}`,
    { name: username },
    { ttlMs: 10 * 60 * 1000 },
  );

  const uid = u.User?.id;
  if (!uid) throw new Error('Usuário AniList não encontrado.');

  const daysBack = options.daysBack ?? 3650;
  const maxPages = options.maxPages ?? 32;
  const cutoff = Math.floor((Date.now() - daysBack * 86400000) / 1000);
  const found = new Map<number, ActivityItem>();
  let complete = false;

  for (let page = 1; page <= maxPages; page++) {
    const d = await anilistQuery<{
      Page?: {
        pageInfo?: { hasNextPage?: boolean };
        activities?: Array<ActivityItem | null>;
      };
    }>(
      `query($id:Int,$page:Int,$type:ActivityType){
        Page(page:$page,perPage:50){
          pageInfo{hasNextPage}
          activities(userId:$id,type:$type,sort:ID_DESC){
            ... on ListActivity{
              id createdAt status progress
              media{
                id type countryOfOrigin format duration chapters episodes genres
                title{romaji english native}
                coverImage{extraLarge large medium}
                staff(perPage:6){edges{role node{id name{full}}}}
              }
            }
          }
        }
      }`,
      {
        id: uid,
        page,
        type: mediaType === 'MANGA' ? 'MANGA_LIST' : mediaType === 'ANIME' ? 'ANIME_LIST' : 'MEDIA_LIST',
      },
      { ttlMs: 5 * 60 * 1000, skipCache: options.skipCache },
    );

    const raw = d.Page?.activities || [];
    for (const item of raw) {
      if (item && item.id && item.media && (!mediaType || item.media.type === mediaType)) {
        found.set(item.id, item);
      }
    }
    if (!d.Page?.pageInfo?.hasNextPage || raw.some((item) => item?.createdAt && item.createdAt < cutoff)) {
      complete = true;
      break;
    }
  }

  return {
    activities: [...found.values()].sort((a, b) => b.createdAt - a.createdAt),
    partial: !complete,
  };
}

export async function fetchMediaDossierDetails(id: number, type: MediaType): Promise<AniListMedia | null> {
  const data = await anilistQuery<{ Media?: AniListMedia }>(
    `query($id:Int,$type:MediaType){
      Media(id:$id,type:$type){
        id type format status episodes duration chapters volumes seasonYear averageScore popularity siteUrl bannerImage countryOfOrigin
        startDate{year month day} endDate{year month day}
        title{english romaji native}
        synonyms
        coverImage{extraLarge large medium}
        description(asHtml:false)
        genres tags{name rank}
        studios(isMain:true){nodes{name isAnimationStudio}}
        relations{edges{relationType node{id type format title{english romaji native} coverImage{medium large} siteUrl}}}
        staff(perPage:18){edges{role node{id name{full} image{medium}}}}
        characters(perPage:12,sort:[ROLE,FAVOURITES_DESC]){edges{role node{id name{full} image{medium}}}}
        recommendations(perPage:16,sort:[RATING_DESC]){nodes{rating mediaRecommendation{id type format title{english romaji native} coverImage{medium large} averageScore siteUrl}}}
        stats{scoreDistribution{score amount} statusDistribution{status amount}}
        trailer{id site thumbnail}
      }
    }`,
    { id, type },
    { ttlMs: 15 * 60 * 1000 },
  );
  return data.Media ?? null;
}

export async function fetchDiscoverManga(genres: string[]): Promise<AniListMedia[]> {
  const all: AniListMedia[] = [];
  for (let page = 1; page <= 2; page++) {
    const data = await anilistQuery<{ Page?: { media?: AniListMedia[] } }>(
      `query($page:Int,$genres:[String]){
        Page(page:$page,perPage:50){
          media(type:MANGA,sort:[SCORE_DESC,POPULARITY_DESC],genre_in:$genres,isAdult:false){
            id type title{romaji english native} synonyms
            coverImage{extraLarge large medium}
            description(asHtml:false)
            format status countryOfOrigin startDate{year month day}
            chapters genres tags{name rank} averageScore popularity siteUrl
            staff(perPage:6){edges{role node{name{full}}}}
          }
        }
      }`,
      { page, genres: genres.length ? genres : null },
      { ttlMs: 10 * 60 * 1000 },
    );
    all.push(...(data.Page?.media || []));
  }
  return all;
}

export async function fetchDiscoverAnime(genres: string[]): Promise<AniListMedia[]> {
  const data = await anilistQuery<{ Page?: { media?: AniListMedia[] } }>(
    `query($genres:[String]){
      Page(page:1,perPage:40){
        media(type:ANIME,sort:[SCORE_DESC,POPULARITY_DESC],genre_in:$genres,isAdult:false){
          id type title{romaji english native} synonyms
          coverImage{extraLarge large medium} bannerImage
          description(asHtml:false)
          format status countryOfOrigin seasonYear
          episodes genres tags{name rank} averageScore popularity siteUrl
          studios(isMain:true){nodes{name}}
        }
      }
    }`,
    { genres: genres.length ? genres : null },
    { ttlMs: 15 * 60 * 1000 },
  );
  return data.Page?.media || [];
}

export async function fetchTopAnime(): Promise<AniListMedia[]> {
  const data = await anilistQuery<{ Page?: { media?: AniListMedia[] } }>(
    `query{
      Page(page:1,perPage:18){
        media(type:ANIME,sort:SCORE_DESC,isAdult:false){
          id type title{english romaji} coverImage{large} bannerImage averageScore siteUrl format seasonYear genres
        }
      }
    }`,
    {},
    { ttlMs: 30 * 60 * 1000 },
  );
  return data.Page?.media || [];
}

export async function fetchSeasonAnime(year: number, season: string): Promise<AniListMedia[]> {
  const data = await anilistQuery<{ Page?: { media?: AniListMedia[] } }>(
    `query($year:Int,$season:MediaSeason){
      Page(page:1,perPage:18){
        media(type:ANIME,seasonYear:$year,season:$season,sort:POPULARITY_DESC,isAdult:false){
          id type title{romaji english} coverImage{large} averageScore episodes format siteUrl genres
        }
      }
    }`,
    { year, season },
    { ttlMs: 30 * 60 * 1000 },
  );
  return data.Page?.media || [];
}

export async function searchAnimeOnAniList(search: string): Promise<AniListMedia[]> {
  const data = await anilistQuery<{ Page?: { media?: AniListMedia[] } }>(
    `query($search:String){
      Page(perPage:8){
        media(search:$search,type:ANIME){
          id type title{english romaji native} coverImage{large medium} seasonYear format episodes status nextAiringEpisode{episode}
        }
      }
    }`,
    { search },
    { ttlMs: 10 * 60 * 1000 },
  );
  return data.Page?.media || [];
}

export async function batchLookupAnimeCovers(
  titles: string[],
): Promise<Record<string, AniListMedia[]>> {
  if (!titles.length) return {};
  const q = `query { ${titles
    .map(
      (t, idx) =>
        `a${idx}: Page(perPage:5){media(search:${JSON.stringify(t)},type:ANIME){id title{english romaji native} synonyms coverImage{large} siteUrl averageScore bannerImage genres format seasonYear status episodes popularity}}`,
    )
    .join(' ')} }`;

  const data = await anilistQuery<Record<string, { media?: AniListMedia[] }>>(q, {}, { ttlMs: 20 * 60 * 1000 });
  const out: Record<string, AniListMedia[]> = {};
  titles.forEach((t, idx) => {
    out[t] = data[`a${idx}`]?.media || [];
  });
  return out;
}

export async function batchRefreshAnimeAirings(ids: number[]): Promise<Map<number, AniListMedia>> {
  const result = new Map<number, AniListMedia>();
  for (let i = 0; i < ids.length; i += 25) {
    const slice = ids.slice(i, i + 25);
    const data = await anilistQuery<{ Page?: { media?: AniListMedia[] } }>(
      `query($ids:[Int]){
        Page(perPage:25){
          media(id_in:$ids,type:ANIME){
            id status episodes nextAiringEpisode{episode airingAt}
          }
        }
      }`,
      { ids: slice },
      { ttlMs: 10 * 60 * 1000 },
    );
    for (const m of data.Page?.media || []) {
      result.set(m.id, m);
    }
  }
  return result;
}

export async function batchRefreshMangaMetadata(ids: number[]): Promise<Map<number, AniListMedia>> {
  const result = new Map<number, AniListMedia>();
  for (let i = 0; i < ids.length; i += 25) {
    const slice = ids.slice(i, i + 25);
    const data = await anilistQuery<{ Page?: { media?: AniListMedia[] } }>(
      `query($ids:[Int]){
        Page(perPage:25){
          media(id_in:$ids,type:MANGA){
            ${MANGA_FIELDS}
          }
        }
      }`,
      { ids: slice },
      { skipCache: true },
    );
    for (const m of data.Page?.media || []) {
      result.set(m.id, m);
    }
  }
  return result;
}
