import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import vm from 'node:vm';
import { transformSync } from 'esbuild';

const sourceTs = fs.readFileSync('src/lib/progress.ts', 'utf8');
const { code } = transformSync(sourceTs, {
  loader: 'ts',
  format: 'cjs',
  target: 'es2022',
});

const moduleObj = { exports: {} };
vm.runInNewContext(code, {
  exports: moduleObj.exports,
  module: moduleObj,
  Intl,
});

const {
  computeProgress,
  publishedAnimeCount,
  computeMangaProgress,
  computeAnimeWatchProgress,
  matchesSearch,
} = moduleObj.exports;

test('mangá com total desconhecido não inventa percentual', () => {
  assert.equal(
    computeMangaProgress({ progress: 364, status: 'CURRENT', media: { status: 'RELEASING' } }).percent,
    null,
  );
  assert.equal(
    computeMangaProgress({ progress: 773, status: 'CURRENT', media: { status: 'RELEASING', chapters: 900 } }).percent,
    null,
  );
  assert.equal(
    computeMangaProgress({ progress: 116, status: 'COMPLETED', media: { status: 'FINISHED', chapters: 116 } }).percent,
    100,
  );
  assert.equal(
    computeMangaProgress({ progress: 0, status: 'PLANNING', media: { status: 'FINISHED', chapters: 147 } }).percent,
    0,
  );
});

test('referência original ou manual válida calcula percentual corretamente', () => {
  const res = computeMangaProgress(
    { progress: 364, status: 'CURRENT', media: { status: 'RELEASING' } },
    null,
    { original_chapters: 390, translated_chapters: 385 },
  );
  assert.equal(res.total, 390);
  assert.ok(Math.abs(res.percent - (100 * 364) / 390) < 0.001);
});

test('tradução desatualizada abaixo da leitura não preenche barra como 100% nem acusa divergência falsa', () => {
  const res = computeMangaProgress(
    { progress: 96, status: 'CURRENT', media: { status: 'RELEASING' } },
    null,
    { translated_chapters: 3 },
  );
  assert.equal(res.percent, null);
  assert.equal(res.health, 'unconfirmed');
  assert.match(res.note, /abaixo do progresso registrado/);

  const inconsistentClosed = computeMangaProgress(
    { progress: 120, status: 'CURRENT', media: { status: 'FINISHED', chapters: 100 } },
    null,
    undefined,
  );
  assert.equal(inconsistentClosed.health, 'inconsistent');
});

test('anime deduplica reproduções e separa temporadas', () => {
  const ep1 = { id: 'e1', completed: true, season: 1, episode: 1 };
  const rows = [
    ep1,
    { ...ep1, id: 'e2', date: '2026-01-01' },
    { id: 'e3', completed: true, season: 2, episode: 1 },
    { id: 'e4', completed: false, season: 2, episode: 2 },
  ];
  assert.equal(computeAnimeWatchProgress(rows).amount, 2);
  assert.equal(
    computeAnimeWatchProgress(rows, { userStatus: null, confirmed: true, season: 1, episodes: 12 }).percent,
    null,
  );
  assert.equal(
    computeAnimeWatchProgress([ep1], { userStatus: null, confirmed: true, season: 1, episodes: 4 }).percent,
    25,
  );
  assert.equal(computeAnimeWatchProgress(rows, { userStatus: 'COMPLETED' }).percent, 100);
});

test('episódios já exibidos em obra em exibição usam nextAiringEpisode - 1', () => {
  assert.equal(
    publishedAnimeCount({ status: 'RELEASING', episodes: 24, nextAiringEpisode: { episode: 10 } }),
    9,
  );
  assert.equal(publishedAnimeCount({ status: 'RELEASING', episodes: 24 }), null);
  assert.equal(publishedAnimeCount({ status: 'FINISHED', episodes: 24 }), 24);
});

test('busca ignora acentos e caixa', () => {
  assert.ok(matchesSearch('aço guerra', ['A Guerra de Aco']));
  assert.equal(computeProgress(120, 100).percent, 100);
  assert.equal(computeProgress(-5, 10).percent, 0);
});

test('anime multitemporada calcula percentual com seriesEpisodes e usa exibidos em vez de publicação', () => {
  const multiRows = [];
  for (let i = 1; i <= 24; i++) multiRows.push({ id: `s1-${i}`, completed: true, season: 1, episode: i });
  for (let i = 1; i <= 20; i++) multiRows.push({ id: `s2-${i}`, completed: true, season: 2, episode: i });
  for (let i = 1; i <= 20; i++) multiRows.push({ id: `s3-${i}`, completed: true, season: 3, episode: i });

  const withWholeSeries = computeAnimeWatchProgress(multiRows, {
    userStatus: null,
    confirmed: true,
    episodes: 86,
    seriesEpisodes: 86,
  });
  assert.equal(withWholeSeries.amount, 64);
  assert.equal(withWholeSeries.total, 86);
  assert.ok(withWholeSeries.percent > 74 && withWholeSeries.percent < 75);
  assert.equal(withWholeSeries.reference, 'Série completa · AniList');
  assert.doesNotMatch(withWholeSeries.reference || '', /publica/i);

  const singleSeasonOnly = computeAnimeWatchProgress(multiRows, {
    userStatus: null,
    confirmed: true,
    season: 1,
    episodes: 24,
  });
  assert.equal(singleSeasonOnly.percent, null);
  assert.doesNotMatch(singleSeasonOnly.reference || '', /publica/i);
});

test('computeAnimeWatchProgress respeita sourceLabel customizado (TMDB) sem alterar padrão AniList', () => {
  const s1Rows = [1, 2, 3, 4].map((ep) => ({
    id: `m-${ep}`,
    completed: true,
    season: 1,
    episode: ep,
  }));
  const tmdbSeason = computeAnimeWatchProgress(s1Rows, {
    userStatus: null,
    confirmed: true,
    season: 1,
    episodes: 10,
    sourceLabel: 'TMDB',
  });
  assert.equal(tmdbSeason.amount, 4);
  assert.equal(tmdbSeason.total, 10);
  assert.equal(tmdbSeason.percent, 40);
  assert.equal(tmdbSeason.reference, 'Temporada 1 · TMDB');

  const airingSeason = computeAnimeWatchProgress(s1Rows, {
    userStatus: null,
    confirmed: true,
    season: 1,
    episodes: 4,
    sourceLabel: 'exibidos · TMDB',
  });
  assert.equal(airingSeason.reference, 'Temporada 1 · exibidos · TMDB');
  assert.equal(airingSeason.caughtUp, true);

  const defaultAniList = computeAnimeWatchProgress(s1Rows, {
    userStatus: null,
    confirmed: true,
    season: 1,
    episodes: 10,
  });
  assert.equal(defaultAniList.reference, 'Temporada 1 · AniList');
});
