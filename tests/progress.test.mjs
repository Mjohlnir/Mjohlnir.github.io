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
