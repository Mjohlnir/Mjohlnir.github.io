import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import { createRequire } from 'node:module';
import { buildSync } from 'esbuild';

const require = createRequire(import.meta.url);

function loadTsModule(entryRelativePath) {
  const result = buildSync({
    entryPoints: [path.resolve(entryRelativePath)],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'es2022',
    write: false,
    external: ['react', 'react-dom', 'react/jsx-runtime', 'lucide-react', '@supabase/supabase-js'],
    alias: {
      '@': path.resolve('.'),
    },
  });
  const code = result.outputFiles[0].text;
  const mod = { exports: {} };
  const fn = new Function('exports', 'require', 'module', code);
  fn(mod.exports, require, mod);
  return mod.exports;
}

const progress = loadTsModule('src/lib/progress.ts');
const mediaHelpers = loadTsModule('src/lib/mediaHelpers.ts');
const analytics = loadTsModule('src/lib/analytics.ts');
const backup = loadTsModule('src/lib/backup.ts');
const cloud = loadTsModule('src/lib/cloud.ts');
const chapterLookup = loadTsModule('src/lib/chapterLookup.ts');

test('mangá em andamento: separa em dia de concluído e calcula pendências originais e traduzidas', () => {
  const freshDate = new Date().toISOString();
  const res = progress.computeMangaProgress(
    { progress: 120, status: 'CURRENT', media: { id: 1, status: 'RELEASING' } },
    null,
    {
      original_chapters: 125,
      translated_chapters: 122,
      checkedAt: freshDate,
    },
  );
  assert.equal(res.total, 125);
  assert.equal(res.pendingOriginal, 5);
  assert.equal(res.pendingTranslated, 2);
  assert.equal(res.health, 'pending');
  assert.equal(res.staleReference, false);

  const caughtUp = progress.computeMangaProgress(
    { progress: 125, status: 'CURRENT', media: { id: 2, status: 'RELEASING' } },
    null,
    {
      original_chapters: 125,
      translated_chapters: 125,
      checkedAt: freshDate,
    },
  );
  assert.equal(caughtUp.health, 'caught_up');
  assert.equal(caughtUp.caughtUp, true);
  assert.notEqual(caughtUp.health, 'completed');
});

test('referência desatualizada (> 14 dias) é sinalizada em obras em publicação', () => {
  const oldDate = new Date(Date.now() - 20 * 86400000).toISOString();
  const res = progress.computeMangaProgress(
    { progress: 50, status: 'CURRENT', media: { id: 3, status: 'RELEASING' } },
    null,
    {
      original_chapters: 50,
      checkedAt: oldDate,
    },
  );
  assert.equal(res.staleReference, true);
  assert.equal(res.health, 'stale');
});

test('compatibilidade entre chaves numéricas antigas ("0".."8") e nomes das 9 dimensões', () => {
  const legacy = { '0': 9, '1': 8.5, '8': 10 };
  const normalized = mediaHelpers.normalizeCriticalDimensions(legacy);
  assert.equal(normalized['Arte'], 9);
  assert.equal(normalized['História'], 8.5);
  assert.equal(normalized['Apego emocional'], 10);

  const mean = mediaHelpers.getCriticalMean(legacy);
  assert.ok(mean !== null && Math.abs(mean - (9 + 8.5 + 10) / 3) < 0.001);
});

test('resolveCreators separa roteiro/arte e sinaliza ausência de staff', () => {
  const withStaff = mediaHelpers.resolveCreators({
    staff: {
      edges: [
        { role: 'Story', node: { name: { full: 'Eiichiro Oda' } } },
        { role: 'Art', node: { name: { full: 'Boichi' } } },
      ],
    },
  });
  assert.equal(withStaff.hasStaff, true);
  assert.match(withStaff.summary, /Eiichiro Oda/);
  assert.match(withStaff.summary, /Boichi/);

  const missing = mediaHelpers.resolveCreators({});
  assert.equal(missing.hasStaff, false);
});

test('buildRankedEntries exclui obras planejadas não iniciadas da média de experiências concluídas por padrão', () => {
  const entries = [
    {
      media_type: 'MANGA',
      anilist_id: 10,
      status: 'COMPLETED',
      progress: 100,
      score: 9,
      media: { id: 10, title: { english: 'Obra Concluída' } },
    },
    {
      media_type: 'MANGA',
      anilist_id: 20,
      status: 'PLANNING',
      progress: 0,
      score: 10,
      media: { id: 20, title: { english: 'Obra Planejada' } },
    },
  ];
  const ratings = {};

  const excluded = analytics.buildRankedEntries(entries, ratings, {}, {
    includePlannedInExperience: false,
    scoreSource: 'critical_or_anilist',
  });
  assert.equal(excluded.items.length, 1);
  assert.equal(excluded.excludedPlannedCount, 1);
  assert.equal(excluded.averageExperienceScore, 9);

  const included = analytics.buildRankedEntries(entries, ratings, {}, {
    includePlannedInExperience: true,
    scoreSource: 'critical_or_anilist',
  });
  assert.equal(included.items.length, 2);
  assert.equal(included.averageExperienceScore, 9.5);
});

test('timeline e sequências (streaks) usam apenas eventos datados reais e ignoram datas futuras', () => {
  const now = new Date('2026-06-10T18:00:00');
  const activities = [
    { id: 1, createdAt: Math.floor(new Date('2026-06-08T10:00:00').getTime() / 1000), media: { id: 1, type: 'MANGA', title: { romaji: 'A' } } },
    { id: 2, createdAt: Math.floor(new Date('2026-06-09T14:00:00').getTime() / 1000), media: { id: 1, type: 'MANGA', title: { romaji: 'A' } } },
    { id: 3, createdAt: Math.floor(new Date('2026-06-10T15:00:00').getTime() / 1000), media: { id: 1, type: 'MANGA', title: { romaji: 'A' } } },
    { id: 4, createdAt: Math.floor(new Date('2026-06-15T15:00:00').getTime() / 1000), media: { id: 1, type: 'MANGA', title: { romaji: 'Future' } } },
  ];
  const events = analytics.buildRealTimelineEvents(activities, [], 'anilist');
  const summary = analytics.summarizeTimeline(events, 91, now);
  assert.equal(summary.dated, 3);
  assert.equal(summary.timed, 3);
  assert.equal(summary.longestStreakDays, 3);
  assert.equal(summary.currentStreakDays, 3);
  assert.equal(summary.cells.length, 91);
});

test('explainAffinity gera justificativas humanas e penaliza gêneros de obras abandonadas', () => {
  const library = [
    {
      media_type: 'MANGA',
      anilist_id: 1,
      status: 'COMPLETED',
      progress: 50,
      score: 9.5,
      media: {
        id: 1,
        genres: ['Seinen', 'Drama'],
        tags: [{ name: 'Psychological' }],
        staff: { edges: [{ role: 'Story', node: { name: { full: 'Naoki Urasawa' } } }] },
      },
    },
    {
      media_type: 'MANGA',
      anilist_id: 2,
      status: 'DROPPED',
      progress: 3,
      score: 3,
      media: { id: 2, genres: ['Ecchi'] },
    },
  ];
  const candidateGood = {
    id: 99,
    averageScore: 88,
    genres: ['Seinen', 'Drama'],
    tags: [{ name: 'Psychological' }],
    staff: { edges: [{ role: 'Story', node: { name: { full: 'Naoki Urasawa' } } }] },
  };
  const candidateBad = {
    id: 100,
    averageScore: 60,
    genres: ['Ecchi'],
  };
  const expGood = mediaHelpers.explainAffinity(candidateGood, library);
  const expBad = mediaHelpers.explainAffinity(candidateBad, library);
  assert.ok(expGood.score > expBad.score);
  assert.match(expGood.reason, /Gêneros afinados/);
});

test('validateAccountBackup rejeita objeto vazio e resume backup válido corretamente', () => {
  const invalid = backup.validateAccountBackup({});
  assert.equal(invalid.valid, false);

  const valid = backup.validateAccountBackup({
    version: 2,
    exportedAt: '2026-06-01T12:00:00Z',
    library_entries: [
      { media_type: 'MANGA', anilist_id: 101, status: 'CURRENT', progress: 12 },
      { media_type: 'ANIME', anilist_id: 202, status: 'COMPLETED', progress: 24 },
    ],
    watch_events: [{ id: 'ep-1', series: 'Frieren', episode: 1, season: 1, completed: true }],
    critical_ratings: [{ media_type: 'MANGA', anilist_id: 101, dimensions: { '0': 9 } }],
    user_preferences: [{ preference_key: 'aliases', value: { '101': 'Meu Título' } }],
  });
  assert.equal(valid.valid, true);
  assert.equal(valid.mangaCount, 1);
  assert.equal(valid.animeCount, 1);
  assert.equal(valid.watchEventCount, 1);
  assert.equal(valid.criticalRatingCount, 1);
  assert.equal(valid.preferenceCount, 1);
});

test('normalizeWatchRecord preserva episode_id, completed e metadados Crunchyroll', () => {
  const rec = cloud.normalizeWatchRecord({
    id: 'evt-1',
    date_played: '2026-05-01T20:00:00Z',
    fully_watched: true,
    panel: {
      id: 'ep-99',
      title: 'The Journey Begins',
      episode_metadata: {
        series_id: 'ser-1',
        series_title: 'Frieren',
        season_number: 1,
        episode_number: 1,
        duration_ms: 1440000,
      },
    },
  });
  assert.equal(rec.id, 'evt-1');
  assert.equal(rec.series_id, 'ser-1');
  assert.equal(rec.series, 'Frieren');
  assert.equal(rec.season, 1);
  assert.equal(rec.episode, 1);
  assert.equal(rec.completed, true);
  assert.equal(rec.metadata, true);
});

test('renderização SSR das novas views principais ocorre sem exceções', async () => {
  const React = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { SidebarNav, DesktopContextBar } = loadTsModule('src/components/SidebarNav.tsx');
  const { ActivityCharts, ScoreHistogram } = loadTsModule('src/components/ActivityCharts.tsx');
  const { ProgressBar } = loadTsModule('src/components/ProgressBar.tsx');
  const { TrackingHubView } = loadTsModule('src/components/TrackingHubView.tsx');
  const { RatingsRankingView } = loadTsModule('src/components/RatingsRankingView.tsx');
  const { StatsActivityView } = loadTsModule('src/components/StatsActivityView.tsx');
  const { WrappedView } = loadTsModule('src/components/WrappedView.tsx');
  const { DataAuditView } = loadTsModule('src/components/DataAuditView.tsx');
  const { ImportView } = loadTsModule('src/components/ImportView.tsx');
  const { AuthGate } = loadTsModule('src/components/AuthGate.tsx');
  const { MangaWorkspace } = loadTsModule('src/components/MangaWorkspace.tsx');
  const { AnimeWorkspace } = loadTsModule('src/components/AnimeWorkspace.tsx');
  const { ProfileView } = loadTsModule('src/components/ProfileView.tsx');
  const { DiscoverView, buildDiscoverSignature } = loadTsModule('src/components/DiscoverView.tsx');

  const sampleManga = {
    media_type: 'MANGA',
    anilist_id: 1,
    status: 'CURRENT',
    progress: 10,
    score: 8.5,
    media: {
      id: 1,
      type: 'MANGA',
      status: 'RELEASING',
      title: { english: 'Sample Manga' },
      genres: ['Action'],
      staff: { edges: [{ role: 'Story', node: { name: { full: 'Author X' } } }] },
    },
  };

  const sampleActivities = [
    {
      id: 11,
      status: 'read chapter',
      progress: '1 - 5',
      createdAt: Math.floor(new Date('2026-03-10T21:15:00').getTime() / 1000),
      media: {
        id: 1,
        type: 'MANGA',
        countryOfOrigin: 'KR',
        title: { english: 'Sample Manga' },
        genres: ['Action'],
        staff: { edges: [{ role: 'Story', node: { name: { full: 'Author X' } } }] },
      },
    },
  ];

  const html = renderToStaticMarkup(
    React.createElement(
      'div',
      null,
      React.createElement(SidebarNav, {
        section: 'perfil',
        onSelectSection: () => {},
        collapsed: false,
        onToggleCollapse: () => {},
        userEmail: 'test@example.com',
        username: 'tester',
        syncing: false,
        onSyncAniList: () => {},
        onEditProfile: () => {},
        onSignOut: () => {},
        counts: { mangas: 1, animes: 0, ongoingPending: 1, auditIssues: 0 },
        contextualTitle: 'Meu Perfil',
      }),
      React.createElement(DesktopContextBar, {
        title: 'Meu Perfil',
        syncing: false,
        onSyncAniList: () => {},
        onEditProfile: () => {},
      }),
      React.createElement(ActivityCharts, {
        activities: sampleActivities,
        watchEvents: [],
      }),
      React.createElement(ScoreHistogram, {
        scores: [8.5, 9],
        totalCount: 389,
      }),
      React.createElement(ProgressBar, {
        model: progress.computeMangaProgress(
          { progress: 10, status: 'CURRENT', media: { id: 1, status: 'RELEASING' } },
          null,
          undefined,
        ),
        unit: 'caps.',
        entryStatus: 'CURRENT',
      }),
      React.createElement(ProgressBar, {
        model: progress.computeMangaProgress(
          { progress: 0, status: 'PLANNING', media: { id: 2, status: 'FINISHED', chapters: 50 } },
          null,
          undefined,
        ),
        unit: 'caps.',
        entryStatus: 'PLANNING',
      }),
      React.createElement(ProgressBar, {
        model: progress.computeMangaProgress(
          { progress: 50, status: 'COMPLETED', media: { id: 3, status: 'FINISHED', chapters: 50 } },
          null,
          undefined,
        ),
        unit: 'caps.',
        entryStatus: 'COMPLETED',
      }),
      React.createElement(TrackingHubView, {
        mangaEntries: [sampleManga],
        animeEntries: [],
        aliases: {},
        chapterRefs: {},
        chapterSources: {},
        onRefreshChapterSources: async () => {},
        onSaveChapterRef: async () => {},
        onOpenManga: () => {},
        onOpenAnimeAniList: () => {},
      }),
      React.createElement(RatingsRankingView, {
        mangaEntries: [sampleManga],
        animeEntries: [],
        mangaRatings: { '1': { '0': 9, '1': 8 } },
        animeRatings: {},
        aliases: {},
        onOpenManga: () => {},
        onOpenAnimeAniList: () => {},
        onExportRatings: () => {},
        onImportRatings: async () => {},
      }),
      React.createElement(StatsActivityView, {
        mangaEntries: [sampleManga],
        animeEntries: [],
        watchEvents: [],
        animeGroups: [],
        activities: sampleActivities,
        activityLoading: false,
        activityError: '',
        aliases: {},
        onRefreshActivity: () => {},
        onOpenWrapped: () => {},
        onOpenManga: () => {},
        onOpenAnimeAniList: () => {},
        onOpenAnimeSeries: () => {},
      }),
      React.createElement(WrappedView, {
        username: 'tester',
        activities: sampleActivities,
        activityLoading: false,
        activityError: '',
        mangaEntries: [sampleManga],
        animeEntries: [],
        watchEvents: [],
        mangaRatings: { '1': { '0': 9, '1': 8 } },
        animeRatings: {},
        aliases: {},
        onRefreshActivity: () => {},
        onOpenManga: () => {},
        onOpenAnimeAniList: () => {},
        onOpenAnimeSeries: () => {},
      }),
      React.createElement(DataAuditView, {
        issues: [],
        onRefreshMissingStaff: async () => {},
        onRefreshChapterSources: async () => {},
        onOpenManga: () => {},
        onOpenAnimeAniList: () => {},
        onOpenAnimeSeries: () => {},
      }),
      React.createElement(ImportView, {
        savedUsername: 'tester',
        onSyncAniList: async () => {},
        onImportAniListFile: async () => {},
        onImportCrunchyrollFile: async () => {},
        onImportCrunchyrollRows: async () => 0,
        onExportFullBackup: async () => {},
        onRestoreBackup: async () => ({ library: 0, watch: 0, ratings: 0, preferences: 0 }),
      }),
      React.createElement(AuthGate, {}),
      React.createElement(SidebarNav, {
        section: 'perfil',
        onSelectSection: () => {},
        collapsed: true,
        onToggleCollapse: () => {},
        userEmail: 'test@example.com',
        username: 'tester',
        syncing: false,
        onSyncAniList: () => {},
        onEditProfile: () => {},
        onSignOut: () => {},
        counts: { mangas: 1, animes: 0, ongoingPending: 1, auditIssues: 0 },
        contextualTitle: 'Meu Perfil',
      }),
      React.createElement(MangaWorkspace, {
        entries: [sampleManga],
        aliases: {},
        chapterRefs: {},
        chapterSources: {},
        bannerPref: { mode: 'automatic' },
        onSaveBanner: async () => {},
        onUploadBanner: async () => {},
        onRefreshChapterSources: async () => {},
        onOpenManga: () => {},
      }),
      React.createElement(AnimeWorkspace, {
        animeEntries: [],
        animeLastSync: null,
        watchEvents: [],
        animeGroups: [],
        animeMetadata: {},
        aliases: {},
        bannerPref: { mode: 'automatic' },
        onSaveBanner: async () => {},
        onUploadBanner: async () => {},
        onOpenAnimeSeries: () => {},
        onOpenAnimeAniList: () => {},
      }),
      React.createElement(DiscoverView, {
        mangaEntries: [sampleManga],
        animeEntries: [],
        aliases: {},
        onOpenDiscoverMedia: () => {},
      }),
      React.createElement(ProfileView, {
        username: 'tester',
        mangaEntries: [sampleManga],
        animeEntries: [],
        watchEvents: [],
        animeGroups: [],
        animeMetadata: {},
        aliases: {},
        chapterRefs: {},
        chapterSources: {
          '1': {
            chapter: 128,
            original_chapters: 128,
            translated_chapters: null,
            publication_status: 'HIATUS',
          },
        },
        activities: sampleActivities,
        activityError: '',
        activityLoading: false,
        animeLastSync: null,
        onRefreshActivity: () => {},
        onRefreshChapterSources: async () => {},
        onRefreshMissingStaff: async () => {},
        bannerPref: { mode: 'automatic' },
        onSaveBanner: async () => {},
        onUploadBanner: async () => {},
        onOpenManga: () => {},
        onOpenAnimeSeries: () => {},
        onOpenAnimeAniList: () => {},
      }),
    ),
  );

  assert.match(html, /Central de Acompanhamento|Acompanhamento/);
  assert.match(html, /Sincronizar Crunchyroll automaticamente/);
  assert.match(html, /2 de 389 avaliadas/);
  assert.match(html, /data-progress-tone="ongoing"/);
  assert.match(html, /data-progress-tone="planned"/);
  assert.match(html, /data-progress-tone="completed"/);
  assert.match(html, /Retrospectiva Atlas/);
  assert.doesNotMatch(html, /BIBLIOTECA PRIVADA/);
  assert.doesNotMatch(html, /Autenticação via Google OAuth no Supabase/);
  assert.match(html, /flex-col items-center gap-2\.5/);
  assert.match(html, /Grade média/);
  assert.match(html, /24h/);
  assert.match(html, />Dom</);
  assert.match(html, /Publicando/);
  assert.match(html, /Completo/);
  assert.match(html, /Em Hiato/);
  assert.match(html, /Cancelado/);
  assert.match(html, /data-publication-hiatus="true"/);
  assert.doesNotMatch(html, /total em aberto/);
  // Unknown total ongoing bar should NOT fill width:100%
  assert.match(html, /data-progress-state="unknown"[^>]*>.*?style="width:38%"/s);

  const sig1 = buildDiscoverSignature('MANGA', [sampleManga], ['Action']);
  const sig2 = buildDiscoverSignature('MANGA', [sampleManga], ['Action']);
  assert.equal(sig1, sig2);
  const sig3 = buildDiscoverSignature('MANGA', [{ ...sampleManga, progress: 11 }], ['Action']);
  assert.notEqual(sig1, sig3);
});

test('collapseConsecutiveActivities colapsa repetições consecutivas da mesma obra mantendo retornos intercalados', () => {
  const input = [
    { id: 1, createdAt: 500, media: { id: 100, type: 'MANGA', title: { english: 'Obra A' } } },
    { id: 2, createdAt: 400, media: { id: 100, type: 'MANGA', title: { english: 'Obra A' } } },
    { id: 3, createdAt: 300, media: { id: 200, type: 'MANGA', title: { english: 'Obra B' } } },
    { id: 4, createdAt: 200, media: { id: 300, type: 'MANGA', title: { english: 'Obra C' } } },
    { id: 5, createdAt: 100, media: { id: 300, type: 'MANGA', title: { english: 'Obra C' } } },
    { id: 6, createdAt: 50, media: { id: 100, type: 'MANGA', title: { english: 'Obra A' } } },
  ];
  const collapsed = analytics.collapseConsecutiveActivities(input);
  assert.deepEqual(
    collapsed.map((x) => x.id),
    [1, 3, 4, 6],
  );
});

test('buildAtlasWrapped calcula estatísticas mês a mês, obra #1, autor favorito e tempo estimado de leitura', () => {
  const mangaEntries = [
    {
      media_type: 'MANGA',
      anilist_id: 10,
      status: 'CURRENT',
      progress: 125,
      score: 9,
      media: {
        id: 10,
        type: 'MANGA',
        countryOfOrigin: 'KR',
        title: { english: 'Myst, Might, Mayhem' },
        genres: ['Action', 'Fantasy'],
        staff: { edges: [{ role: 'Story', node: { name: { full: 'Han-Jung-Wol-Ya' } } }] },
      },
    },
    {
      media_type: 'MANGA',
      anilist_id: 20,
      status: 'COMPLETED',
      progress: 12,
      score: 8,
      media: {
        id: 20,
        type: 'MANGA',
        countryOfOrigin: 'JP',
        title: { english: 'Short Manga' },
        genres: ['Drama'],
        staff: { edges: [{ role: 'Story', node: { name: { full: 'Autor B' } } }] },
      },
    },
  ];
  const activities = [
    {
      id: 1,
      status: 'read chapter',
      progress: '100',
      createdAt: Math.floor(new Date('2026-02-10T22:00:00').getTime() / 1000),
      media: mangaEntries[0].media,
    },
    {
      id: 2,
      status: 'read chapter',
      progress: '101 - 110',
      createdAt: Math.floor(new Date('2026-02-11T22:10:00').getTime() / 1000),
      media: mangaEntries[0].media,
    },
    {
      id: 3,
      status: 'read chapter',
      progress: '111 - 125',
      createdAt: Math.floor(new Date('2026-04-05T20:00:00').getTime() / 1000),
      media: mangaEntries[0].media,
    },
    {
      id: 4,
      status: 'read chapter',
      progress: '1 - 5',
      createdAt: Math.floor(new Date('2026-04-06T20:30:00').getTime() / 1000),
      media: mangaEntries[1].media,
    },
  ];

  const report = analytics.buildAtlasWrapped({
    activities,
    mangaEntries,
    animeEntries: [],
    watchEvents: [
      {
        id: 'w1',
        episode_id: 'e1',
        series_id: 's1',
        series: 'Frieren',
        episode: 1,
        season: 1,
        completed: true,
        duration_ms: 1440000,
        date: '2026-04-07T19:00:00',
      },
    ],
    mangaRatings: { '10': { '0': 9.5 } },
    animeRatings: {},
    aliases: {},
    year: 2026,
    pace: 'standard',
    now: new Date('2026-12-01T12:00:00'),
  });

  // 1 (chap 100) + 10 (101-110) + 15 (111-125) + 5 (1-5) = 31 chapters
  assert.equal(report.totalChaptersRead, 31);
  // 26 KR * 5 min + 5 JP * 6 min = 160 min
  assert.equal(report.estimatedReadingMinutes, 160);
  assert.equal(report.months.length, 12);
  assert.equal(report.peakMonth?.key, '2026-04');
  assert.equal(report.peakMonth?.chapters, 20);
  assert.equal(report.topMangas[0].mediaId, 10);
  assert.equal(report.topMangas[0].chaptersRead, 26);
  assert.equal(report.topAuthors[0].name, 'Han-Jung-Wol-Ya');
  assert.equal(report.totalAnimeEpisodesWatched, 1);
  assert.equal(report.totalAnimeWatchMinutes, 24);
});

test('computeStaleLibraryIds identifica apenas obras removidas do AniList', () => {
  const stale = cloud.computeStaleLibraryIds([10, 20, 30, 40], [10, 30, 50]);
  assert.deepEqual(stale, [20, 40]);
});

test('publication labels e chapterLookup preservam Em Hiato e totais de capítulos sem sobrescrever com nulos', () => {
  assert.equal(mediaHelpers.publicationLabel('RELEASING'), 'Publicando');
  assert.equal(mediaHelpers.publicationLabel('FINISHED'), 'Completo');
  assert.equal(mediaHelpers.publicationLabel('HIATUS'), 'Em Hiato');
  assert.equal(mediaHelpers.publicationLabel('CANCELLED'), 'Cancelado');

  assert.equal(chapterLookup.mapMangaBakaStatus('hiatus'), 'HIATUS');
  assert.equal(chapterLookup.mapMangaBakaStatus('releasing'), 'RELEASING');
  assert.equal(chapterLookup.mapMangaBakaStatus('completed'), 'FINISHED');
  assert.equal(chapterLookup.mapMangaBakaStatus('cancelled'), 'CANCELLED');
  assert.equal(chapterLookup.parsePublishedChapterNumber('128'), 128);
  assert.equal(chapterLookup.parsePublishedChapterNumber(null), null);

  // Ignora novels quando houver adaptação em quadrinhos com anilist.id correspondente
  const picked = chapterLookup.pickBestMangaBakaSeries(
    [
      { id: 1, type: 'novel', status: 'completed', total_chapters: '829', source: { anilist: { id: null } } },
      { id: 2, type: 'manhwa', status: 'releasing', total_chapters: '103', source: { anilist: { id: 183376 } } },
    ],
    183376,
    ['Surviving as a Genius on Borrowed Time'],
  );
  assert.equal(picked?.id, 2);
  assert.equal(picked?.total_chapters, '103');

  // Vagabond: AniList RELEASING + MangaBaka HIATUS -> saúde 'hiatus' e status efetivo 'HIATUS'
  const effective = mediaHelpers.resolveEffectivePublicationStatus(
    { status: 'RELEASING' },
    { publication_status: 'HIATUS' },
  );
  assert.equal(effective, 'HIATUS');

  const vagabondModel = progress.computeMangaProgress(
    { progress: 327, status: 'CURRENT', media: { id: 30656, status: 'RELEASING' } },
    null,
    {
      chapter: 327,
      original_chapters: 327,
      publication_status: 'HIATUS',
      checkedAt: new Date(Date.now() - 30 * 86400000).toISOString(),
    },
  );
  assert.equal(vagabondModel.health, 'hiatus');
  assert.equal(vagabondModel.staleReference, false);
  assert.equal(vagabondModel.caughtUp, true);

  // Merge não sobrescreve capítulos descobertos com referência nula da edge function
  const merged = chapterLookup.mergeChapterReferences(
    {
      '175946': {
        chapter: 128,
        original_chapters: 128,
        translated_chapters: null,
        publication_status: 'RELEASING',
        source: 'MangaBaka',
      },
    },
    {
      '175946': {
        chapter: null,
        original_chapters: null,
        translated_chapters: null,
        source: 'Publicação original não confirmada',
      },
    },
  );
  assert.equal(merged['175946'].original_chapters, 128);
  assert.equal(merged['175946'].chapter, 128);
  assert.equal(merged['175946'].publication_status, 'RELEASING');
});



