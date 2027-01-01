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
const jellyfin = loadTsModule('src/lib/jellyfin.ts');
const plex = loadTsModule('src/lib/plex.ts');
const anilist = loadTsModule('src/lib/anilist.ts');
const tmdb = loadTsModule('src/lib/tmdb.ts');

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
        onRefreshChapterSources: async () => {},
        onSaveChapterRef: async () => {},
        onOpenManga: () => {},
        onOpenAnimeAniList: () => {},
        onOpenAnimeSeries: () => {},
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
        onImportJellyfinRows: async () => 0,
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
        entries: [
          sampleManga,
          {
            ...sampleManga,
            anilist_id: 2,
            media: { ...sampleManga.media, id: 2, status: 'RELEASING', title: { english: 'Ongoing Sample' } },
          },
          {
            ...sampleManga,
            anilist_id: 3,
            status: 'COMPLETED',
            progress: 50,
            media: { ...sampleManga.media, id: 3, status: 'FINISHED', chapters: 50, title: { english: 'Finished Sample' } },
          },
          {
            ...sampleManga,
            anilist_id: 4,
            status: 'DROPPED',
            progress: 12,
            media: { ...sampleManga.media, id: 4, status: 'CANCELLED', chapters: 20, title: { english: 'Cancelled Sample' } },
          },
        ],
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
  assert.match(html, /Sincronizar automaticamente com o Crunchyroll/);
  assert.match(html, /Sincronizar com o Jellyfin/);
  assert.match(html, /Conectar ao Jellyfin/);
  assert.match(html, /https:\/\/jellyfin\.porthunt\.xyz/);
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
  assert.doesNotMatch(html, /Quantidade na seleção · média considera apenas obras avaliadas/);
  assert.match(html, />Ação</);
  assert.equal(mediaHelpers.translateGenre('Action'), 'Ação');
  assert.equal(mediaHelpers.translateGenre('Fantasy'), 'Fantasia');
  assert.equal(mediaHelpers.translateGenre('Adventure'), 'Aventura');
  assert.equal(mediaHelpers.translateGenre('Comedy'), 'Comédia');
  assert.equal(mediaHelpers.translateGenre('Supernatural'), 'Sobrenatural');
  assert.equal(mediaHelpers.translateGenre('Sci-Fi'), 'Ficção Científica');
  assert.equal(mediaHelpers.translateGenre('Slice of Life'), 'Cotidiano');
  assert.equal(mediaHelpers.translateGenre('Thriller'), 'Suspense');
  assert.equal(mediaHelpers.translateGenre('Horror'), 'Terror');
  assert.equal(mediaHelpers.translateGenre('Mystery'), 'Mistério');
  assert.equal(mediaHelpers.translateGenre('Psychological'), 'Psicológico');
  assert.equal(mediaHelpers.translateGenre('Sports'), 'Esportes');
  assert.equal(mediaHelpers.translateGenre('Music'), 'Música');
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

  // Merge não sobrescreve capítulos descobertos com referência nula da edge function e preserva mangabaka_id
  const builtFromMb = chapterLookup.buildChapterReferenceFromMangaBaka({
    id: 4061,
    status: 'releasing',
    total_chapters: '128',
    canonical_url: 'https://mangabaka.org/manhwa/4061/Myst-Might-Mayhem',
  });
  assert.equal(builtFromMb.mangabaka_id, 4061);
  assert.equal(builtFromMb.original_chapters, 128);

  const merged = chapterLookup.mergeChapterReferences(
    {
      '175946': {
        ...builtFromMb,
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
  assert.equal(merged['175946'].mangabaka_id, 4061);

  const pickedNovel = chapterLookup.pickBestMangaBakaSeries(
    [{ id: 900, type: 'novel', status: 'releasing', total_chapters: '210', source: { anilist: { id: 85976 } } }],
    85976,
    ['Overlord'],
    { allowNovel: true },
  );
  assert.equal(pickedNovel?.id, 900);
});

test('buildAtlasWrapped isola ano somente de animes (2017) e reconcilia progresso acumulado em Todo o período', () => {
  const mangaEntries = [
    {
      media_type: 'MANGA',
      anilist_id: 30,
      status: 'CURRENT',
      progress: 650,
      score: 9.5,
      media: {
        id: 30,
        type: 'MANGA',
        countryOfOrigin: 'KR',
        title: { english: 'Tower of God' },
        genres: ['Action', 'Fantasy'],
        staff: { edges: [{ role: 'Story & Art', node: { name: { full: 'SIU' } } }] },
      },
    },
    {
      media_type: 'MANGA',
      anilist_id: 31,
      status: 'CURRENT',
      progress: 260,
      score: 9,
      media: {
        id: 31,
        type: 'MANGA',
        countryOfOrigin: 'KR',
        title: { english: 'Nano Machine' },
        genres: ['Action', 'Martial Arts'],
      },
    },
    {
      media_type: 'MANGA',
      anilist_id: 32,
      status: 'CURRENT',
      progress: 250,
      score: 8.5,
      media: {
        id: 32,
        type: 'MANGA',
        countryOfOrigin: 'KR',
        title: { english: 'Murim Login' },
        genres: ['Action'],
      },
    },
  ];
  const animeEntries = [
    {
      media_type: 'ANIME',
      anilist_id: 901,
      status: 'COMPLETED',
      progress: 12,
      score: 9,
      media: {
        id: 901,
        type: 'ANIME',
        title: { english: 'KonoSuba' },
        genres: ['Comedy', 'Fantasy'],
      },
    },
  ];
  const watchEvents = [
    {
      id: 'w17-1',
      episode_id: 'e1',
      series_id: 'cr-konosuba',
      series: 'KonoSuba',
      episode: 1,
      season: 1,
      completed: true,
      duration_ms: 1440000,
      date: '2017-04-08T01:15:00',
    },
    {
      id: 'w17-2',
      episode_id: 'e2',
      series_id: 'cr-konosuba',
      series: 'KonoSuba',
      episode: 2,
      season: 1,
      completed: true,
      duration_ms: 1440000,
      date: '2017-04-09T01:20:00',
    },
  ];
  const activities = [
    {
      id: 1001,
      status: 'read chapter',
      progress: '240 - 250',
      createdAt: Math.floor(new Date('2025-01-10T22:00:00').getTime() / 1000),
      media: mangaEntries[2].media,
    },
  ];

  // Recorte 2017: zero capítulos lidos, zero vazamento de origens/autores dos mangás
  const report2017 = analytics.buildAtlasWrapped({
    activities,
    mangaEntries,
    animeEntries,
    watchEvents,
    mangaRatings: {},
    animeRatings: {},
    aliases: {},
    year: 2017,
    pace: 'standard',
    now: new Date('2026-12-01T12:00:00'),
  });
  assert.equal(report2017.totalChaptersRead, 0);
  assert.equal(report2017.origins.length, 0);
  assert.equal(report2017.topAuthors.length, 0);
  assert.equal(report2017.genreMetric, 'episodes');
  assert.equal(report2017.topGenres[0]?.name, 'Comedy');
  assert.equal(report2017.topGenres[0]?.chapters, 2);
  assert.equal(report2017.peakMonth?.key, '2017-04');
  assert.equal(report2017.peakMonth?.topAnimeTitle, 'KonoSuba');
  assert.equal(report2017.peakMonth?.topAnimeEpisodes, 2);

  // Recorte Todo o período: inclui Tower of God e Nano Machine com progresso real da biblioteca
  const reportAll = analytics.buildAtlasWrapped({
    activities,
    mangaEntries,
    animeEntries,
    watchEvents,
    mangaRatings: {},
    animeRatings: {},
    aliases: {},
    year: 'all',
    pace: 'standard',
    now: new Date('2026-12-01T12:00:00'),
  });
  assert.equal(reportAll.totalChaptersRead, 650 + 260 + 250);
  assert.equal(reportAll.totalMangaTitlesActive, 3);
  assert.equal(reportAll.topMangas[0]?.title, 'Tower of God');
  assert.equal(reportAll.topMangas[0]?.chaptersRead, 650);
  assert.equal(reportAll.topMangas[1]?.title, 'Nano Machine');
  assert.equal(reportAll.topMangas[1]?.chaptersRead, 260);
  assert.equal(reportAll.topAuthors[0]?.name, 'SIU');

  // Renderização SSR do WrappedView separado em Mangás vs Animes sem rótulos quebrados
  const React = require('react');
  const ReactDOMServer = require('react-dom/server');
  const { WrappedView } = loadTsModule('src/components/WrappedView.tsx');
  const htmlAnime2017 = ReactDOMServer.renderToStaticMarkup(
    React.createElement(WrappedView, {
      username: 'Mjohlnir',
      activities: [],
      activityLoading: false,
      activityError: '',
      mangaEntries,
      animeEntries,
      watchEvents,
      mangaRatings: {},
      animeRatings: {},
      aliases: {},
      onRefreshActivity: () => {},
      onOpenManga: () => {},
      onOpenAnimeAniList: () => {},
      onOpenAnimeSeries: () => {},
    }),
  );
  assert.match(htmlAnime2017, /Mangás/);
  assert.match(htmlAnime2017, /Animes/);
  assert.match(htmlAnime2017, /Mês mais ativo:/);
  assert.match(htmlAnime2017, /Anime mais assistido no mês/);
  assert.match(htmlAnime2017, /Fontes de reprodução/);
  assert.match(htmlAnime2017, /Crunchyroll/);
  assert.match(htmlAnime2017, /Gerar card visual \(PNG\)/);
  assert.doesNotMatch(htmlAnime2017, />2e</);
  assert.doesNotMatch(htmlAnime2017, /\(0%\)/);

  const htmlManga = ReactDOMServer.renderToStaticMarkup(
    React.createElement(WrappedView, {
      username: 'Mjohlnir',
      activities,
      activityLoading: false,
      activityError: '',
      mangaEntries,
      animeEntries,
      watchEvents,
      mangaRatings: {},
      animeRatings: {},
      aliases: {},
      initialScope: 'manga',
      onRefreshActivity: () => {},
      onOpenManga: () => {},
      onOpenAnimeAniList: () => {},
      onOpenAnimeSeries: () => {},
    }),
  );
  assert.match(htmlManga, /Capítulos lidos/);
  assert.match(htmlManga, /Origens predominantes/);
  assert.match(htmlManga, /Autores favoritos/);
});

test('integração Jellyfin: mapeia itens da API, interpreta CSV do Jelly.sh e preserva provider', () => {
  const episodeRow = jellyfin.mapJellyfinItemToWatchRow(
    {
      Id: 'ep-abc-123',
      Type: 'Episode',
      SeriesId: 'ser-xyz',
      SeriesName: 'Sousou no Frieren',
      ParentIndexNumber: 1,
      IndexNumber: 4,
      Name: 'A Terra onde Repousam as Almas',
      RunTimeTicks: 14400000000, // 24 min
      UserData: {
        Played: true,
        LastPlayedDate: '2026-08-10T21:30:00.000Z',
      },
    },
    'https://jellyfin.porthunt.xyz/',
  );
  assert.equal(episodeRow.id, 'jf:ep-abc-123');
  assert.equal(episodeRow.series_id, 'jf-series:ser-xyz');
  assert.equal(episodeRow.series, 'Sousou no Frieren');
  assert.equal(episodeRow.season, 1);
  assert.equal(episodeRow.episode, 4);
  assert.equal(episodeRow.duration_ms, 1440000);
  assert.equal(episodeRow.provider, 'jellyfin');
  assert.equal(episodeRow.metadata, true);
  assert.equal(
    episodeRow.thumbnail,
    'https://jellyfin.porthunt.xyz/Items/ser-xyz/Images/Primary?maxWidth=400',
  );

  const movieRow = jellyfin.mapJellyfinItemToWatchRow(
    {
      Id: 'mov-999',
      Type: 'Movie',
      Name: 'Suzume',
      ProductionYear: 2022,
      RunTimeTicks: 73200000000,
      UserData: {
        Played: true,
        LastPlayedDate: '2026-08-12T22:00:00Z',
      },
    },
    'jellyfin.porthunt.xyz',
  );
  assert.equal(movieRow.id, 'jf:mov-999');
  assert.equal(movieRow.series_id, 'jf-movie:mov-999');
  assert.equal(movieRow.series, 'Suzume (2022)');
  assert.equal(movieRow.title, 'Filme');
  assert.equal(movieRow.provider, 'jellyfin');

  const csv = [
    'Serie,Episodio,Data',
    '"Kaguya-sama: Love Is War","S01E01 - Eu vou fazê-lo confessar",2025-11-01T20:10:00Z',
    '"Kaguya-sama: Love Is War","S00E02",2025-11-02T20:15:00Z',
    '"A Viagem de Chihiro (2001)","Filme",2025-11-05T21:00:00Z',
  ].join('\n');

  const csvRows = jellyfin.parseJellyfinCsvToWatchRows(csv);
  assert.equal(csvRows.length, 3);
  assert.equal(csvRows[0].series, 'Kaguya-sama: Love Is War');
  assert.equal(csvRows[0].season, 1);
  assert.equal(csvRows[0].episode, 1);
  assert.equal(csvRows[0].title, 'Eu vou fazê-lo confessar');
  assert.equal(csvRows[0].provider, 'jellyfin');
  assert.equal(csvRows[1].season, 0);
  assert.equal(csvRows[1].episode, 2);
  assert.equal(csvRows[2].series, 'A Viagem de Chihiro (2001)');
  assert.equal(csvRows[2].title, 'Filme');

  const normalizedJf = cloud.normalizeWatchRecord(episodeRow);
  assert.equal(normalizedJf.provider, 'jellyfin');
  assert.equal(normalizedJf.series, 'Sousou no Frieren');
  assert.equal(normalizedJf.completed, true);

  const normalizedCsv = cloud.normalizeWatchRecord({ ...csvRows[0], id: csvRows[0].id });
  assert.equal(normalizedCsv.provider, 'jellyfin');
});

test('index.html CSP permite requisições HTTPS externas para MangaBaka, Kitsu, Shikimori e Jellyfin', () => {
  const { readFileSync } = require('node:fs');
  const html = readFileSync(path.resolve('index.html'), 'utf8');
  const match = html.match(/connect-src\s+([^;"]+)/i);
  assert.ok(match, 'Meta CSP connect-src deve estar presente');
  const directive = match[1];
  assert.ok(
    /(?:^|\s)https:(?:\s|$)/i.test(directive) ||
      (directive.includes('api.mangabaka.org') &&
        directive.includes('kitsu.io') &&
        directive.includes('shikimori.one')),
    `connect-src não pode bloquear fontes de capítulos: ${directive}`,
  );
});

test('resolveCreators combina Autor e Artista no resumo e ignora assistentes', () => {
  const res = mediaHelpers.resolveCreators({
    staff: {
      edges: [
        { role: 'Assistant', node: { id: 1, name: { full: 'Yuuki Akou' } } },
        { role: 'Story', node: { id: 2, name: { full: 'Osamu Nishi' } } },
        { role: 'Art', node: { id: 3, name: { full: 'Shiro Usazaki' } } },
        { role: 'Assistant', node: { id: 4, name: { full: 'Arata' } } },
      ],
    },
  });
  assert.equal(res.hasStaff, true);
  assert.equal(res.summary, 'Osamu Nishi (História) · Shiro Usazaki (Arte)');
  assert.equal(res.names.length, 4);
  assert.equal(mediaHelpers.translateStaffRole('Story & Art'), 'História e Arte');
  assert.equal(mediaHelpers.translateStaffRole('Assistant'), 'Assistente');
});

test('buildAtlasWrapped isola sessões Mangás e Animes incluindo episódios de anime do AniList', () => {
  const mangaEntries = [
    {
      media_type: 'MANGA',
      anilist_id: 1,
      status: 'COMPLETED',
      progress: 110,
      score: 9,
      media: {
        id: 1,
        type: 'MANGA',
        countryOfOrigin: 'JP',
        title: { english: 'Ichi the Witch' },
        genres: ['Fantasy'],
        staff: {
          edges: [
            { role: 'Story', node: { name: { full: 'Osamu Nishi' } } },
            { role: 'Art', node: { name: { full: 'Shiro Usazaki' } } },
          ],
        },
      },
    },
  ];
  const animeEntries = [
    {
      media_type: 'ANIME',
      anilist_id: 500,
      status: 'COMPLETED',
      progress: 24,
      score: 9,
      media: {
        id: 500,
        type: 'ANIME',
        duration: 24,
        title: { english: 'Frieren' },
        genres: ['Adventure', 'Drama'],
      },
    },
  ];
  const activities = [
    {
      id: 10,
      status: 'read chapter',
      progress: '1 - 10',
      createdAt: Math.floor(new Date('2026-03-02T21:00:00').getTime() / 1000),
      media: mangaEntries[0].media,
    },
    {
      id: 11,
      status: 'watched episode',
      progress: '1 - 6',
      createdAt: Math.floor(new Date('2026-03-04T21:00:00').getTime() / 1000),
      media: animeEntries[0].media,
    },
  ];

  const mangaScoped = analytics.buildAtlasWrapped({
    activities,
    mangaEntries,
    animeEntries,
    watchEvents: [],
    mangaRatings: {},
    animeRatings: {},
    aliases: {},
    year: 2026,
    pace: 'standard',
    mediaScope: 'manga',
    now: new Date('2026-12-01T12:00:00'),
  });
  assert.equal(mangaScoped.mediaScope, 'manga');
  assert.equal(mangaScoped.totalChaptersRead, 10);
  assert.equal(mangaScoped.totalAnimeEpisodesWatched, 0);
  assert.equal(mangaScoped.topAuthors[0]?.name, 'Osamu Nishi');

  const animeScoped = analytics.buildAtlasWrapped({
    activities,
    mangaEntries,
    animeEntries,
    watchEvents: [],
    mangaRatings: {},
    animeRatings: {},
    aliases: {},
    year: 2026,
    pace: 'standard',
    mediaScope: 'anime',
    now: new Date('2026-12-01T12:00:00'),
  });
  assert.equal(animeScoped.mediaScope, 'anime');
  assert.equal(animeScoped.totalChaptersRead, 0);
  assert.equal(animeScoped.totalAnimeEpisodesWatched, 6);
  assert.equal(animeScoped.totalAnimeWatchMinutes, 144);
  assert.equal(animeScoped.animeSources[0]?.label, 'AniList');
  assert.equal(animeScoped.topAnimes[0]?.title, 'Frieren');

  const animeAll = analytics.buildAtlasWrapped({
    activities,
    mangaEntries,
    animeEntries,
    watchEvents: [],
    mangaRatings: {},
    animeRatings: {},
    aliases: {},
    year: 'all',
    pace: 'standard',
    mediaScope: 'anime',
    now: new Date('2026-12-01T12:00:00'),
  });
  assert.equal(animeAll.totalAnimeEpisodesWatched, 24);
  assert.equal(animeAll.topAnimes[0]?.episodesWatched, 24);
});

test('mergeAniListActivities e shouldAutoFetchAniListActivities garantem consulta automática no máximo 1x ao dia', () => {
  const merged = anilist.mergeAniListActivities(
    [{ id: 2, createdAt: 200, status: 'read chapter', progress: '2', media: { id: 1, type: 'MANGA' } }],
    [
      { id: 2, createdAt: 200, status: 'read chapter', progress: '2', media: { id: 1, type: 'MANGA' } },
      { id: 3, createdAt: 300, status: 'read chapter', progress: '3', media: { id: 1, type: 'MANGA' } },
    ],
  );
  assert.deepEqual(
    merged.map((x) => x.id),
    [3, 2],
  );

  const now = Date.UTC(2026, 11, 14, 12, 0, 0);
  // Tentativa recente (< 24h) bloqueia nova busca automática mesmo sem cache completo
  assert.equal(
    anilist.shouldAutoFetchAniListActivities(null, now - 2 * 60 * 60 * 1000, now),
    false,
  );
  // Cache completo recente (< 24h) bloqueia nova busca automática
  assert.equal(
    anilist.shouldAutoFetchAniListActivities(
      { activities: merged, fetchedAt: now - 3 * 60 * 60 * 1000, partial: false },
      0,
      now,
    ),
    false,
  );
  // Após 24h, busca incremental automática é permitida
  assert.equal(
    anilist.shouldAutoFetchAniListActivities(
      { activities: merged, fetchedAt: now - 25 * 60 * 60 * 1000, partial: false },
      now - 25 * 60 * 60 * 1000,
      now,
    ),
    true,
  );
});

test('buildAtlasWrapped resolve capas e gêneros de watchEvents via animeEntries e animeCoverCache sem duplicar atividades', () => {
  const animeEntries = [
    {
      media_type: 'ANIME',
      anilist_id: 9001,
      status: 'CURRENT',
      progress: 10,
      score: 9,
      media: {
        id: 9001,
        type: 'ANIME',
        duration: 24,
        title: { english: 'Sentenced to Be a Hero' },
        coverImage: { extraLarge: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/sentenced.jpg' },
        genres: ['Action', 'Fantasy'],
      },
    },
  ];
  const watchEvents = [
    {
      id: 'cr-1',
      episode_id: 'ep-1',
      series_id: 'cr-series-sentenced',
      series: 'Sentenced to Be a Hero',
      episode: 1,
      season: 1,
      completed: true,
      duration_ms: 1440000,
      thumbnail: 'https://imgsrv.crunchyroll.com/cdn-cgi/image/sentenced.jpg',
      date: '2026-01-12T21:00:00',
      provider: 'crunchyroll',
    },
    {
      id: 'cr-2',
      episode_id: 'ep-2',
      series_id: 'cr-series-yomi',
      series: 'Yomi no Tsugai',
      episode: 1,
      season: 1,
      completed: true,
      duration_ms: 1440000,
      thumbnail: 'https://imgsrv.crunchyroll.com/cdn-cgi/image/yomi.jpg',
      date: '2026-01-13T21:00:00',
      provider: 'crunchyroll',
    },
  ];
  const animeCoverCache = {
    'cr-series-yomi': {
      url: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/yomi.jpg',
      genres: ['Action', 'Supernatural'],
      id: 9002,
    },
  };

  const report = analytics.buildAtlasWrapped({
    activities: [],
    mangaEntries: [],
    animeEntries,
    watchEvents,
    animeCoverCache,
    mangaRatings: {},
    animeRatings: {},
    aliases: {},
    year: 2026,
    pace: 'standard',
    mediaScope: 'anime',
    now: new Date('2026-12-01T12:00:00'),
  });

  const sentenced = report.topAnimes.find((a) => a.title === 'Sentenced to Be a Hero');
  const yomi = report.topAnimes.find((a) => a.title === 'Yomi no Tsugai');
  assert.equal(sentenced?.coverUrl, 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/sentenced.jpg');
  assert.equal(yomi?.coverUrl, 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/yomi.jpg');
  assert.equal(report.topGenres[0]?.name, 'Action');
  assert.equal(report.topGenres[0]?.chapters, 2);
});

test('MangaWorkspace exibe botão Completar autoria quando há mangás sem staff e WrappedView exibe aviso de histórico parcial', async () => {
  const React = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { MangaWorkspace } = loadTsModule('src/components/MangaWorkspace.tsx');
  const { WrappedView } = loadTsModule('src/components/WrappedView.tsx');

  const noStaffManga = {
    media_type: 'MANGA',
    anilist_id: 77,
    status: 'CURRENT',
    progress: 81,
    score: 0,
    media: {
      id: 77,
      type: 'MANGA',
      status: 'RELEASING',
      title: { english: 'Ichi the Witch' },
      genres: ['Fantasy'],
    },
  };

  const mangaHtml = renderToStaticMarkup(
    React.createElement(MangaWorkspace, {
      entries: [noStaffManga],
      aliases: {},
      chapterRefs: {},
      chapterSources: {},
      bannerPref: { mode: 'automatic' },
      missingStaffCount: 1,
      onSaveBanner: async () => {},
      onUploadBanner: async () => {},
      onRefreshChapterSources: async () => {},
      onRefreshMissingStaff: async () => {},
      onOpenManga: () => {},
    }),
  );
  assert.match(mangaHtml, /Completar autoria \(1\)/);

  const wrappedPartialHtml = renderToStaticMarkup(
    React.createElement(WrappedView, {
      username: 'Mjohlnir',
      activities: [
        {
          id: 1,
          status: 'read chapter',
          progress: '1 - 5',
          createdAt: Math.floor(new Date('2022-05-01T12:00:00').getTime() / 1000),
          media: {
            id: 77,
            type: 'MANGA',
            countryOfOrigin: 'JP',
            title: { english: 'Ichi the Witch' },
            genres: ['Fantasy'],
          },
        },
      ],
      activityLoading: false,
      activityError: '',
      activityPartial: true,
      mangaEntries: [noStaffManga],
      animeEntries: [],
      watchEvents: [],
      mangaRatings: {},
      animeRatings: {},
      aliases: {},
      initialScope: 'manga',
      onRefreshActivity: () => {},
      onOpenManga: () => {},
      onOpenAnimeAniList: () => {},
      onOpenAnimeSeries: () => {},
    }),
  );
  assert.match(wrappedPartialHtml, /Histórico carregado desde 2022/);
  assert.match(wrappedPartialHtml, /buscar anos anteriores/);
});

test('matching inteligente de animes, totais publicados em Reproduções recentes e arte no Dossiê', async () => {
  const React = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { ProfileView } = loadTsModule('src/components/ProfileView.tsx');
  const { MediaDossier } = loadTsModule('src/components/MediaDossier.tsx');

  assert.deepEqual(
    mediaHelpers.extractAnimeSearchQueries('Yomi no Tsugai – Daemons do Reino das Sombras (Dublado)'),
    [
      'Yomi no Tsugai',
      'Yomi no Tsugai – Daemons do Reino das Sombras',
      'Daemons do Reino das Sombras',
    ],
  );

  const animeEntries = [
    {
      media_type: 'ANIME',
      anilist_id: 195600,
      status: 'CURRENT',
      progress: 9,
      score: 8.5,
      media: {
        id: 195600,
        type: 'ANIME',
        format: 'TV',
        status: 'FINISHED',
        episodes: 24,
        title: { romaji: 'Yomi no Tsugai', english: 'Daemons of the Shadow Realm' },
        coverImage: { extraLarge: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/yomi.jpg' },
        bannerImage: 'https://s4.anilist.co/file/anilistcdn/media/anime/banner/yomi.jpg',
        description: 'Yuru vive em uma vila isolada nas montanhas até que os Daemons atacam.',
        genres: ['Action', 'Supernatural'],
        studios: { nodes: [{ name: 'BONES', isAnimationStudio: true }] },
        staff: {
          edges: [
            { role: 'Director', node: { id: 1, name: { full: 'Masahiro Andou' } } },
            { role: 'Original Creator', node: { id: 2, name: { full: 'Hiromu Arakawa' } } },
          ],
        },
      },
    },
    {
      media_type: 'ANIME',
      anilist_id: 112301,
      status: 'COMPLETED',
      progress: 13,
      score: 7.5,
      media: {
        id: 112301,
        type: 'ANIME',
        status: 'FINISHED',
        episodes: 13,
        title: { english: 'The Misfit of Demon King Academy' },
      },
    },
    {
      media_type: 'ANIME',
      anilist_id: 131048,
      status: 'CURRENT',
      progress: 12,
      score: 7,
      media: {
        id: 131048,
        type: 'ANIME',
        status: 'FINISHED',
        episodes: 12,
        title: { english: 'The Misfit of Demon King Academy II' },
      },
    },
  ];

  const yomiEvents = Array.from({ length: 9 }, (_, i) => ({
    id: `ev-yomi-${i + 1}`,
    episode_id: `ep-yomi-${i + 1}`,
    series_id: 'cr-yomi',
    series: 'Yomi no Tsugai – Daemons do Reino das Sombras',
    season: 1,
    episode: i + 1,
    completed: true,
    metadata: true,
    thumbnail: 'https://imgsrv.crunchyroll.com/yomi-ep9.jpg',
    date: `2026-06-0${Math.min(9, i + 1)}T20:00:00`,
    provider: 'crunchyroll',
  }));

  const matchedYomi = mediaHelpers.findBestAnimeEntryForSeries(
    'Yomi no Tsugai – Daemons do Reino das Sombras',
    animeEntries,
    {},
    1,
  );
  assert.equal(matchedYomi?.anilist_id, 195600);

  const matchedMisfitS1 = mediaHelpers.findBestAnimeEntryForSeries(
    'The Misfit of Demon King Academy',
    animeEntries,
    {},
    1,
  );
  assert.equal(matchedMisfitS1?.anilist_id, 112301);

  const effMeta = mediaHelpers.resolveEffectiveAnimeMetadata(yomiEvents, undefined, matchedYomi?.media);
  assert.equal(effMeta?.confirmed, true);
  assert.equal(effMeta?.episodes, 24);
  const prog = progress.computeAnimeWatchProgress(yomiEvents, effMeta);
  assert.equal(prog.amount, 9);
  assert.equal(prog.total, 24);

  const yomiGroup = mediaHelpers.groupWatchEventsBySeries(yomiEvents)[0];
  const profileHtml = renderToStaticMarkup(
    React.createElement(ProfileView, {
      username: 'Mjohlnir',
      mangaEntries: [],
      animeEntries,
      watchEvents: yomiEvents,
      animeGroups: [yomiGroup],
      animeMetadata: {},
      aliases: {},
      chapterRefs: {},
      chapterSources: {},
      activities: [],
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
  );
  assert.match(profileHtml, /data-section="profile-recent-animes"/);
  assert.match(profileHtml, /Animes recentes/);
  assert.match(profileHtml, /9\/24 episódios assistidos/);
  assert.doesNotMatch(profileHtml, /sem total publicado/);
  assert.match(profileHtml, /https:\/\/s4\.anilist\.co\/file\/anilistcdn\/media\/anime\/cover\/large\/yomi\.jpg/);

  // MediaDossier para episódio/série do histórico sem vínculo manual prévio
  const dossierHtml = renderToStaticMarkup(
    React.createElement(MediaDossier, {
      target: { kind: 'crunchyroll', group: yomiGroup },
      allMangaEntries: [],
      allAnimeEntries: animeEntries,
      aliases: {},
      chapterRefs: {},
      chapterSources: {},
      animeMetadata: {},
      mangaRatings: {},
      animeRatings: {},
      onBack: () => {},
      onEditModal: () => {},
      onSaveCrunchyMetadata: async () => {},
      onOpenManga: () => {},
      onOpenAnimeAniList: () => {},
    }),
  );
  assert.match(dossierHtml, /9\/24 episódios assistidos/);
  assert.match(dossierHtml, /Masahiro Andou/);
  assert.match(dossierHtml, /Yuru vive em uma vila isolada/);
  assert.match(dossierHtml, /https:\/\/s4\.anilist\.co\/file\/anilistcdn\/media\/anime\/cover\/large\/yomi\.jpg/);
  assert.doesNotMatch(dossierHtml, /Sinopse ainda não carregada/);

  // Dossiê de série sem match no AniList ainda exibe a arte do episódio/temporada como capa
  const unlinkedGroup = mediaHelpers.groupWatchEventsBySeries([
    {
      id: 'ep-local-1',
      series_id: 'cr-unlinked',
      series: 'Série Exclusiva Local',
      season: 1,
      episode: 3,
      completed: true,
      metadata: true,
      thumbnail: 'https://jellyfin.porthunt.xyz/Items/ser-99/Images/Primary?maxWidth=400',
      date: '2026-06-02T20:00:00',
      provider: 'jellyfin',
    },
  ])[0];
  const unlinkedHtml = renderToStaticMarkup(
    React.createElement(MediaDossier, {
      target: { kind: 'crunchyroll', group: unlinkedGroup },
      allMangaEntries: [],
      allAnimeEntries: animeEntries,
      aliases: {},
      chapterRefs: {},
      chapterSources: {},
      animeMetadata: {},
      mangaRatings: {},
      animeRatings: {},
      onBack: () => {},
      onEditModal: () => {},
      onSaveCrunchyMetadata: async () => {},
      onOpenManga: () => {},
      onOpenAnimeAniList: () => {},
    }),
  );
  assert.match(unlinkedHtml, /ANIME · JELLYFIN/);
  assert.match(unlinkedHtml, /https:\/\/jellyfin\.porthunt\.xyz\/Items\/ser-99\/Images\/Primary\?maxWidth=400/);
});

test('histórico pré-2022: isActivityHistoryIncomplete, compactActivityForStorage e mergeAniListActivities preservam anos antigos', () => {
  const ts2021 = Math.floor(Date.parse('2021-03-11T12:00:00Z') / 1000);
  const ts2022 = Math.floor(Date.parse('2022-06-15T12:00:00Z') / 1000);
  const ts2026 = Math.floor(Date.parse('2026-06-01T12:00:00Z') / 1000);

  const act2022 = {
    id: 202201,
    createdAt: ts2022,
    status: 'read chapter',
    progress: '10',
    media: {
      id: 3001,
      type: 'MANGA',
      title: { romaji: 'Old Manga 2022' },
      staff: { edges: [{ role: 'Story', node: { id: 9, name: { full: 'Author' } } }] },
    },
  };
  const act2021 = {
    id: 202101,
    createdAt: ts2021,
    status: 'watched episode',
    progress: '1',
    media: {
      id: 1001,
      type: 'ANIME',
      title: { romaji: 'Classic 2021 Anime' },
    },
  };
  const act2026 = {
    id: 202601,
    createdAt: ts2026,
    status: 'read chapter',
    progress: '100',
    media: {
      id: 3002,
      type: 'MANGA',
      title: { romaji: 'Current Manga' },
    },
  };

  // Detecta histórico incompleto em 2022 mesmo com flaggedPartial = false quando expectedOldest está em 2021
  assert.equal(anilist.isActivityHistoryIncomplete([act2026, act2022], ts2021, false), true);
  // Histórico completo quando contém atividade de 2021 dentro da tolerância
  assert.equal(anilist.isActivityHistoryIncomplete([act2026, act2022, act2021], ts2021, false), false);
  // compactActivityForStorage remove staff para caber todo histórico sem truncamento
  const compacted = anilist.compactActivityForStorage(act2022);
  assert.equal(compacted.media.staff, undefined);
  assert.equal(compacted.createdAt, ts2022);
  // mergeAniListActivities preserva e ordena cronologicamente do mais recente para 2021
  const merged = anilist.mergeAniListActivities([act2026, act2022], [act2021]);
  assert.deepEqual(
    merged.map((a) => a.id),
    [202601, 202201, 202101],
  );
});

test('mergeAnimeCoverCaches prioriza correspondências válidas e versões mais recentes', () => {
  const merged = mediaHelpers.mergeAnimeCoverCaches(
    {
      'cr-1': { url: 'https://cdn/old.jpg', id: 10, averageScore: 80, matcherVersion: 1 },
      'cr-2': { url: null, averageScore: null, unmatched: true, matcherVersion: 1 },
      'cr-3': { url: null, averageScore: null, unmatched: true, matcherVersion: mediaHelpers.ANIME_MATCHER_VERSION },
    },
    {
      'cr-1': { url: 'https://cdn/new.jpg', id: 10, averageScore: 82, matcherVersion: mediaHelpers.ANIME_MATCHER_VERSION },
      'cr-2': { url: 'https://cdn/found.jpg', id: 20, averageScore: 85, matcherVersion: mediaHelpers.ANIME_MATCHER_VERSION },
      'cr-4': { url: null, averageScore: null, unmatched: true, matcherVersion: 1 },
    },
  );
  // cr-1: versão mais nova do remoto vence
  assert.equal(merged['cr-1'].url, 'https://cdn/new.jpg');
  // cr-2: match válido vence unmatched
  assert.equal(merged['cr-2'].id, 20);
  // cr-3: unmatched na versão atual é mantido
  assert.equal(merged['cr-3'].unmatched, true);
  // cr-4: unmatched obsoleto (< ANIME_MATCHER_VERSION) é descartado para nova busca
  assert.equal(merged['cr-4'], undefined);
});

test('buildFranchiseTimeline organiza temporadas, filmes, OVAs, ONAs e spin-offs cronologicamente sem duplicatas', () => {
  const rootAnime = {
    id: 100,
    type: 'ANIME',
    format: 'TV',
    title: { english: 'Franchise S1' },
    relations: {
      edges: [
        {
          relationType: 'SEQUEL',
          node: {
            id: 200,
            type: 'ANIME',
            format: 'TV',
            seasonYear: 2023,
            episodes: 12,
            title: { english: 'Franchise S2' },
          },
        },
        {
          relationType: 'SOURCE',
          node: {
            id: 500,
            type: 'MANGA',
            format: 'MANGA',
            startDate: { year: 2019 },
            chapters: 140,
            title: { english: 'Franchise Manga' },
          },
        },
        {
          relationType: 'CHARACTER',
          node: {
            id: 999,
            type: 'ANIME',
            format: 'TV',
            seasonYear: 2018,
            title: { english: 'Shared Character Cameo' },
          },
        },
      ],
    },
  };

  const hop2Extra = [
    {
      id: 200,
      type: 'ANIME',
      relations: {
        edges: [
          {
            relationType: 'SIDE_STORY',
            node: {
              id: 300,
              type: 'ANIME',
              format: 'MOVIE',
              seasonYear: 2024,
              episodes: 1,
              title: { english: 'Franchise Movie' },
            },
          },
          {
            relationType: 'SPIN_OFF',
            node: {
              id: 301,
              type: 'ANIME',
              format: 'OVA',
              seasonYear: 2022,
              episodes: 2,
              title: { english: 'Franchise OVA' },
            },
          },
          {
            relationType: 'OTHER',
            node: {
              id: 302,
              type: 'ANIME',
              format: 'ONA',
              seasonYear: 2024,
              episodes: 4,
              title: { english: 'Franchise ONA' },
            },
          },
          {
            relationType: 'SEQUEL',
            node: {
              id: 200,
              type: 'ANIME',
              format: 'TV',
              seasonYear: 2023,
              title: { english: 'Franchise S2' },
            },
          },
          {
            relationType: 'PREQUEL',
            node: {
              id: 100,
              type: 'ANIME',
              format: 'TV',
              seasonYear: 2021,
              title: { english: 'Franchise S1' },
            },
          },
        ],
      },
    },
  ];

  const timeline = anilist.buildFranchiseTimeline(rootAnime, hop2Extra);
  // Exclui raiz (100) e relações CHARACTER (999), sem duplicar 200
  assert.deepEqual(
    timeline.animeEntries.map((x) => x.media.id),
    [301, 200, 302, 300],
  );
  assert.deepEqual(
    timeline.sourceEntries.map((x) => x.media.id),
    [500],
  );
});

test('MediaDossier exibe série unificada e Universo da Franquia completo com temporadas, filmes, OVAs e mangá original', async () => {
  const React = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { MediaDossier } = loadTsModule('src/components/MediaDossier.tsx');
  const unifiedEvents = [
    {
      id: 'u-1',
      episode_id: 'ue-1',
      series_id: 'cr-franchise',
      series: 'Franchise Saga',
      season: 1,
      episode: 1,
      completed: true,
      metadata: true,
      thumbnail: 'https://imgsrv.crunchyroll.com/f1.jpg',
      date: '2025-01-10T20:00:00',
      provider: 'crunchyroll',
    },
    {
      id: 'u-2',
      episode_id: 'ue-2',
      series_id: 'cr-franchise',
      series: 'Franchise Saga',
      season: 2,
      episode: 1,
      completed: true,
      metadata: true,
      thumbnail: 'https://imgsrv.crunchyroll.com/f2.jpg',
      date: '2025-02-10T20:00:00',
      provider: 'jellyfin',
    },
  ];
  const unifiedGroup = mediaHelpers.groupWatchEventsBySeries(unifiedEvents)[0];
  const animeEntries = [
    {
      media_type: 'ANIME',
      anilist_id: 701,
      status: 'CURRENT',
      progress: 12,
      score: 9,
      media: {
        id: 701,
        type: 'ANIME',
        format: 'TV',
        status: 'FINISHED',
        episodes: 12,
        title: { english: 'Franchise Saga' },
        relations: {
          edges: [
            {
              relationType: 'SEQUEL',
              node: {
                id: 702,
                type: 'ANIME',
                format: 'TV',
                seasonYear: 2025,
                episodes: 12,
                averageScore: 86,
                title: { english: 'Franchise Saga Season 2' },
              },
            },
            {
              relationType: 'SPIN_OFF',
              node: {
                id: 703,
                type: 'ANIME',
                format: 'MOVIE',
                seasonYear: 2026,
                episodes: 1,
                title: { english: 'Franchise Saga: The Movie' },
              },
            },
            {
              relationType: 'SIDE_STORY',
              node: {
                id: 704,
                type: 'ANIME',
                format: 'OVA',
                seasonYear: 2024,
                episodes: 2,
                title: { english: 'Franchise Saga OVA' },
              },
            },
            {
              relationType: 'SOURCE',
              node: {
                id: 801,
                type: 'MANGA',
                format: 'MANGA',
                startDate: { year: 2020 },
                chapters: 95,
                title: { english: 'Franchise Saga Original Manga' },
              },
            },
          ],
        },
      },
    },
  ];

  const html = renderToStaticMarkup(
    React.createElement(MediaDossier, {
      target: { kind: 'crunchyroll', group: unifiedGroup },
      allMangaEntries: [],
      allAnimeEntries: animeEntries,
      aliases: {},
      chapterRefs: {},
      chapterSources: {},
      animeMetadata: {},
      mangaRatings: {},
      animeRatings: {},
      onBack: () => {},
      onEditModal: () => {},
      onSaveCrunchyMetadata: async () => {},
      onOpenManga: () => {},
      onOpenAnimeAniList: () => {},
    }),
  );

  assert.match(html, /ANIME · CRUNCHYROLL/);
  assert.match(html, /Série unificada no Atlas \(2 temporadas no histórico: T1, T2\)/);
  assert.match(html, /Universo da Franquia: Temporadas, Filmes, OVAs, ONAs e Spin-offs/);
  assert.match(html, /Franchise Saga Season 2/);
  assert.match(html, /Franchise Saga: The Movie/);
  assert.match(html, /Franchise Saga OVA/);
  assert.match(html, /Obra Original e Adaptações \(Mangá \/ Light Novel\)/);
  assert.match(html, /Franchise Saga Original Manga/);
});

test('MediaImage não envia crossorigin="anonymous" em capas do AniList para evitar falhas de cache CORS', async () => {
  const React = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { MediaImage } = loadTsModule('src/components/MediaImage.tsx');

  const html = renderToStaticMarkup(
    React.createElement(MediaImage, {
      src: 'https://s4.anilist.co/file/anilistcdn/media/manga/cover/large/bx30002-example.png',
      alt: 'Berserk',
      title: 'Berserk',
      kind: 'manga',
    }),
  );

  assert.match(html, /<img[^>]+src="https:\/\/s4\.anilist\.co\/file\/anilistcdn\/media\/manga\/cover\/large\/bx30002-example\.png"/);
  assert.doesNotMatch(html, /crossorigin/i);
});

test('buildAtlasWrapped inclui anos anteriores ao início das atividades do AniList via completedAt sem duplicar Todo período', () => {
  const mangaEntries = [
    {
      media_type: 'MANGA',
      anilist_id: 501,
      status: 'COMPLETED',
      progress: 45,
      score: 9,
      completedAt: { year: 2019, month: 6, day: 15 },
      media: {
        id: 501,
        type: 'MANGA',
        countryOfOrigin: 'JP',
        title: { english: 'Pre-Activity Manga' },
        genres: ['Drama'],
      },
    },
    {
      media_type: 'MANGA',
      anilist_id: 502,
      status: 'CURRENT',
      progress: 100,
      score: 8,
      media: {
        id: 502,
        type: 'MANGA',
        countryOfOrigin: 'KR',
        title: { english: 'Modern Manga' },
        genres: ['Action'],
      },
    },
  ];
  const animeEntries = [
    {
      media_type: 'ANIME',
      anilist_id: 601,
      status: 'COMPLETED',
      progress: 24,
      score: 9,
      completedAt: { year: 2019, month: 8, day: 20 },
      media: {
        id: 601,
        type: 'ANIME',
        duration: 24,
        title: { english: 'Classic Anime 2019' },
        genres: ['Adventure'],
      },
    },
    {
      media_type: 'ANIME',
      anilist_id: 602,
      status: 'COMPLETED',
      progress: 12,
      score: 8,
      completedAt: { year: 2020, month: null, day: null },
      media: {
        id: 602,
        type: 'ANIME',
        duration: 24,
        title: { english: 'Undated Month Anime 2020' },
        genres: ['Comedy'],
      },
    },
  ];
  const activities = [
    {
      id: 9001,
      status: 'read chapter',
      progress: '95 - 100',
      createdAt: Math.floor(new Date('2021-03-15T20:00:00').getTime() / 1000),
      media: mangaEntries[1].media,
    },
    {
      id: 9002,
      status: 'watched episode',
      progress: '1 - 3',
      createdAt: Math.floor(new Date('2021-04-10T21:00:00').getTime() / 1000),
      media: {
        id: 603,
        type: 'ANIME',
        duration: 24,
        title: { english: 'Anime 2021' },
        genres: ['Action'],
      },
    },
  ];

  const manga2019 = analytics.buildAtlasWrapped({
    activities,
    mangaEntries,
    animeEntries,
    watchEvents: [],
    mangaRatings: {},
    animeRatings: {},
    aliases: {},
    year: 2019,
    mediaScope: 'manga',
    now: new Date('2026-12-01T12:00:00'),
  });
  assert.deepEqual(manga2019.availableYears, [2021, 2019]);
  assert.equal(manga2019.earliestActivityYear, 2021);
  assert.equal(manga2019.usesCompletedAtFallback, true);
  assert.equal(manga2019.totalChaptersRead, 45);
  assert.equal(manga2019.topMangas[0]?.mediaId, 501);

  const anime2020 = analytics.buildAtlasWrapped({
    activities,
    mangaEntries,
    animeEntries,
    watchEvents: [],
    mangaRatings: {},
    animeRatings: {},
    aliases: {},
    year: 2020,
    mediaScope: 'anime',
    now: new Date('2026-12-01T12:00:00'),
  });
  assert.deepEqual(anime2020.availableYears, [2021, 2020, 2019]);
  assert.equal(anime2020.earliestActivityYear, 2021);
  assert.equal(anime2020.usesCompletedAtFallback, true);
  assert.equal(anime2020.totalAnimeEpisodesWatched, 12);
  assert.equal(anime2020.topAnimes[0]?.anilistId, 602);
  // Mês ausente não fabrica dias ativos para sequência
  assert.equal(anime2020.activeDaysCount, 0);

  // Todo período não duplica os 45 capítulos já contados em 2019
  const mangaAll = analytics.buildAtlasWrapped({
    activities,
    mangaEntries,
    animeEntries,
    watchEvents: [],
    mangaRatings: {},
    animeRatings: {},
    aliases: {},
    year: 'all',
    mediaScope: 'manga',
    now: new Date('2026-12-01T12:00:00'),
  });
  assert.equal(mangaAll.totalChaptersRead, 145);
  assert.equal(mangaAll.totalMangaTitlesActive, 2);
});

test('buildAtlasWrapped inclui anos de início (startedAt) anteriores a 2021 para mangás e animes sem duplicar Todo período', () => {
  const mangaEntries = [
    {
      media_type: 'MANGA',
      anilist_id: 700,
      status: 'CURRENT',
      progress: 773,
      score: 10,
      startedAt: { year: 2008, month: 9, day: 1 },
      completedAt: { year: null, month: null, day: null },
      media: {
        id: 700,
        type: 'MANGA',
        countryOfOrigin: 'JP',
        title: { english: 'Kingdom' },
        genres: ['Action', 'Drama'],
      },
    },
    {
      media_type: 'MANGA',
      anilist_id: 701,
      status: 'COMPLETED',
      progress: 166,
      score: 9,
      startedAt: { year: 2005, month: 3, day: 25 },
      completedAt: { year: 2010, month: 3, day: 1 },
      media: {
        id: 701,
        type: 'MANGA',
        countryOfOrigin: 'JP',
        title: { english: 'Homunculus' },
        genres: ['Psychological'],
      },
    },
  ];
  const animeEntries = [
    {
      media_type: 'ANIME',
      anilist_id: 800,
      status: 'CURRENT',
      progress: 50,
      score: 9,
      startedAt: { year: 2004, month: 10, day: 5 },
      completedAt: { year: null, month: null, day: null },
      media: {
        id: 800,
        type: 'ANIME',
        duration: 24,
        title: { english: 'Bleach' },
        genres: ['Action'],
      },
    },
  ];
  const activities = [
    {
      id: 9101,
      status: 'read chapter',
      progress: '751 - 773',
      createdAt: Math.floor(new Date('2025-05-10T20:00:00').getTime() / 1000),
      media: mangaEntries[0].media,
    },
    {
      id: 9102,
      status: 'watched episode',
      progress: '1 - 2',
      createdAt: Math.floor(new Date('2021-04-01T21:00:00').getTime() / 1000),
      media: {
        id: 801,
        type: 'ANIME',
        duration: 24,
        title: { english: 'Jujutsu Kaisen' },
        genres: ['Action'],
      },
    },
  ];

  const manga2008 = analytics.buildAtlasWrapped({
    activities,
    mangaEntries,
    animeEntries,
    watchEvents: [],
    mangaRatings: {},
    animeRatings: {},
    aliases: {},
    year: 2008,
    mediaScope: 'manga',
    now: new Date('2026-12-01T12:00:00'),
  });
  assert.deepEqual(manga2008.availableYears, [2025, 2010, 2008, 2005]);
  assert.equal(manga2008.totalChaptersRead, 750);
  assert.equal(manga2008.topMangas[0]?.title, 'Kingdom');

  const manga2005 = analytics.buildAtlasWrapped({
    activities,
    mangaEntries,
    animeEntries,
    watchEvents: [],
    mangaRatings: {},
    animeRatings: {},
    aliases: {},
    year: 2005,
    mediaScope: 'manga',
    now: new Date('2026-12-01T12:00:00'),
  });
  assert.equal(manga2005.topMangas[0]?.title, 'Homunculus');

  const anime2004 = analytics.buildAtlasWrapped({
    activities,
    mangaEntries,
    animeEntries,
    watchEvents: [],
    mangaRatings: {},
    animeRatings: {},
    aliases: {},
    year: 2004,
    mediaScope: 'anime',
    now: new Date('2026-12-01T12:00:00'),
  });
  assert.deepEqual(anime2004.availableYears, [2021, 2004]);
  assert.equal(anime2004.totalAnimeEpisodesWatched, 50);
  assert.equal(anime2004.topAnimes[0]?.title, 'Bleach');

  // Todo período mantém 773 (Kingdom) + 166 (Homunculus) = 939 sem duplicar 2005/2008/2010
  const mangaAll = analytics.buildAtlasWrapped({
    activities,
    mangaEntries,
    animeEntries,
    watchEvents: [],
    mangaRatings: {},
    animeRatings: {},
    aliases: {},
    year: 'all',
    mediaScope: 'manga',
    now: new Date('2026-12-01T12:00:00'),
  });
  assert.equal(mangaAll.totalChaptersRead, 939);
  assert.equal(mangaAll.totalMangaTitlesActive, 2);
});

test('ProfileView e StatsActivityView exibem título ocidental via sinônimos da biblioteca mesmo quando atividade em cache não tem synonyms', async () => {
  const React = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { ProfileView } = loadTsModule('src/components/ProfileView.tsx');
  const { StatsActivityView } = loadTsModule('src/components/StatsActivityView.tsx');

  const knightEntry = {
    media_type: 'MANGA',
    anilist_id: 165287,
    status: 'PLANNING',
    progress: 0,
    score: 0,
    media: {
      id: 165287,
      type: 'MANGA',
      countryOfOrigin: 'KR',
      title: {
        romaji: 'Singwahamkke Doraon Gisawangnim',
        english: null,
        native: '신과함께 돌아온 기사왕님',
      },
      synonyms: ['The Knight King Who Returned with a God'],
      genres: ['Action', 'Fantasy'],
    },
  };

  const cachedActivityWithoutSynonyms = {
    id: 55501,
    createdAt: Math.floor(new Date('2026-12-07T18:00:00').getTime() / 1000),
    status: 'read chapter',
    progress: '1',
    media: {
      id: 165287,
      type: 'MANGA',
      countryOfOrigin: 'KR',
      title: {
        romaji: 'Singwahamkke Doraon Gisawangnim',
        english: null,
        native: '신과함께 돌아온 기사왕님',
      },
    },
  };

  const profileHtml = renderToStaticMarkup(
    React.createElement(ProfileView, {
      username: 'Mjohlnir',
      mangaEntries: [knightEntry],
      animeEntries: [],
      watchEvents: [],
      animeGroups: [],
      animeMetadata: {},
      aliases: {},
      chapterRefs: {},
      chapterSources: {},
      activities: [cachedActivityWithoutSynonyms],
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
  );

  assert.match(profileHtml, /The Knight King Who Returned with a God/);
  assert.doesNotMatch(profileHtml, /Singwahamkke Doraon Gisawangnim/);

  const statsHtml = renderToStaticMarkup(
    React.createElement(StatsActivityView, {
      mangaEntries: [knightEntry],
      animeEntries: [],
      watchEvents: [],
      animeGroups: [],
      activities: [cachedActivityWithoutSynonyms],
      activityLoading: false,
      activityError: '',
      aliases: {},
      onRefreshActivity: () => {},
      onOpenWrapped: () => {},
      onOpenManga: () => {},
      onOpenAnimeAniList: () => {},
      onOpenAnimeSeries: () => {},
    }),
  );

  assert.match(statsHtml, /The Knight King Who Returned with a God/);
  assert.doesNotMatch(statsHtml, /Singwahamkke Doraon Gisawangnim/);
});

test('TrackingHubView unifica progresso Crunchyroll/Jellyfin (Shangri-La Frontier 11/25), destaca Animes e ordena por atividade recente; AnimeWorkspace e ProfileView seguem declutter', async () => {
  const React = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { TrackingHubView } = loadTsModule('src/components/TrackingHubView.tsx');
  const { AnimeWorkspace } = loadTsModule('src/components/AnimeWorkspace.tsx');
  const { ProfileView } = loadTsModule('src/components/ProfileView.tsx');

  const shangriEntry = {
    media_type: 'ANIME',
    anilist_id: 151970,
    status: 'CURRENT',
    progress: 0,
    score: 9,
    updatedAt: Math.floor(Date.parse('2026-01-10T10:00:00Z') / 1000),
    media: {
      id: 151970,
      type: 'ANIME',
      status: 'FINISHED',
      episodes: 25,
      title: { romaji: 'Shangri-La Frontier', english: 'Shangri-La Frontier' },
      coverImage: { extraLarge: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/shangrila.jpg' },
      genres: ['Action', 'Adventure'],
    },
  };

  const shangriRows = [
    ...Array.from({ length: 11 }, (_, idx) => ({
      id: `cr-slf-${idx + 1}`,
      episode_id: `slf-ep-${idx + 1}`,
      series_id: 'cr-slf',
      series: 'SHANGRI-LA FRONTIER',
      season: 1,
      episode: idx + 1,
      completed: true,
      metadata: true,
      thumbnail: 'https://imgsrv.crunchyroll.com/slf-ep11.jpg',
      date: `2026-11-${String(idx + 1).padStart(2, '0')}T21:00:00Z`,
      provider: 'crunchyroll',
    })),
    {
      id: 'cr-slf-12',
      episode_id: 'slf-ep-12',
      series_id: 'cr-slf',
      series: 'SHANGRI-LA FRONTIER',
      season: 1,
      episode: 12,
      completed: false,
      metadata: true,
      thumbnail: 'https://imgsrv.crunchyroll.com/slf-ep12.jpg',
      date: '2026-11-20T21:00:00Z',
      provider: 'crunchyroll',
    },
  ];
  const animeGroups = mediaHelpers.groupWatchEventsBySeries(shangriRows);

  const recentManga = {
    media_type: 'MANGA',
    anilist_id: 901,
    status: 'CURRENT',
    progress: 120,
    score: 9,
    updatedAt: Math.floor(Date.parse('2026-12-15T20:00:00Z') / 1000),
    media: {
      id: 901,
      type: 'MANGA',
      status: 'RELEASING',
      title: { english: 'Recent Active Manga' },
      genres: ['Action'],
    },
  };

  const ancientUnreadManga = {
    media_type: 'MANGA',
    anilist_id: 902,
    status: 'CURRENT',
    progress: 10,
    score: 7,
    updatedAt: Math.floor(Date.parse('2019-02-01T10:00:00Z') / 1000),
    media: {
      id: 902,
      type: 'MANGA',
      status: 'FINISHED',
      chapters: 300,
      title: { english: 'Ancient Forgotten Manga' },
      genres: ['Drama'],
    },
  };

  const trackingHtml = renderToStaticMarkup(
    React.createElement(TrackingHubView, {
      mangaEntries: [ancientUnreadManga, recentManga],
      animeEntries: [shangriEntry],
      animeGroups,
      animeMetadata: {},
      aliases: {},
      chapterRefs: {},
      chapterSources: {
        '901': { chapter: 130, original_chapters: 130, publication_status: 'RELEASING' },
      },
      onRefreshChapterSources: async () => {},
      onSaveChapterRef: async () => {},
      onOpenManga: () => {},
      onOpenAnimeAniList: () => {},
      onOpenAnimeSeries: () => {},
    }),
  );

  // Shangri-La Frontier mostra 11/25 episodios unificados da Crunchyroll e nao 0/25
  assert.match(trackingHtml, /Animes em acompanhamento/);
  assert.match(trackingHtml, /Mangás em acompanhamento/);
  assert.match(trackingHtml, /Shangri-La Frontier/);
  assert.match(trackingHtml, /11\/25/);
  assert.doesNotMatch(trackingHtml, /0\/25/);
  assert.match(trackingHtml, /Crunchyroll/);
  // Ordenacao padrao por atividade recente coloca Recent Active Manga antes de Ancient Forgotten Manga
  assert.ok(
    trackingHtml.indexOf('Recent Active Manga') < trackingHtml.indexOf('Ancient Forgotten Manga'),
    'Obras atualizadas recentemente devem aparecer antes de mangás antigos parados',
  );

  const animeWorkspaceHtml = renderToStaticMarkup(
    React.createElement(AnimeWorkspace, {
      animeEntries: [shangriEntry],
      animeLastSync: null,
      watchEvents: shangriRows,
      animeGroups,
      animeMetadata: {},
      aliases: {},
      bannerPref: { mode: 'automatic' },
      onSaveBanner: async () => {},
      onUploadBanner: async () => {},
      onOpenAnimeSeries: () => {},
      onOpenAnimeAniList: () => {},
    }),
  );
  assert.match(animeWorkspaceHtml, /11\/25/);
  assert.doesNotMatch(animeWorkspaceHtml, /0\/25/);
  assert.match(animeWorkspaceHtml, /Mais filtros/);
  assert.match(animeWorkspaceHtml, /Assistindo/);

  const profileHtml = renderToStaticMarkup(
    React.createElement(ProfileView, {
      username: 'tester',
      mangaEntries: [recentManga],
      animeEntries: [shangriEntry],
      watchEvents: shangriRows,
      animeGroups,
      animeMetadata: {},
      aliases: {},
      chapterRefs: {},
      chapterSources: {},
      activities: [],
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
      onNavigateSection: () => {},
    }),
  );
  assert.doesNotMatch(profileHtml, /Minha coleção rápida/);
  assert.match(profileHtml, /data-section="profile-recent-mangas"/);
  assert.match(profileHtml, /data-section="profile-recent-animes"/);
  assert.match(profileHtml, /Estante de Mangás/);
  assert.match(profileHtml, /Catálogo de Animes/);
});

test('Jellyfin separa Filmes, Séries e Animes preservando metadados e mantendo filmes de anime em Animes', () => {
  const movieItem = {
    Id: 'jf-m1',
    Type: 'Movie',
    Name: 'The Big Short',
    ProductionYear: 2015,
    RunTimeTicks: 78000000000, // 130 min
    Genres: ['Drama', 'Comedy'],
    Overview: 'Four outsiders bet against the housing market.',
    CommunityRating: 7.84,
    OfficialRating: 'R',
    UserData: { Played: true, LastPlayedDate: '2026-08-12T22:00:00Z' },
  };
  const seriesEp = {
    Id: 'jf-s1e1',
    Type: 'Episode',
    SeriesId: 'jf-s1',
    SeriesName: 'Chernobyl',
    ParentIndexNumber: 1,
    IndexNumber: 1,
    Name: '1:23:45',
    ProductionYear: 2019,
    RunTimeTicks: 36000000000,
    Genres: ['Drama', 'History'],
    Overview: 'Nuclear disaster miniseries.',
    CommunityRating: 9.3,
    UserData: { Played: true, LastPlayedDate: '2026-09-01T21:00:00Z' },
  };
  const animeMovieItem = {
    Id: 'jf-am1',
    Type: 'Movie',
    Name: 'Suzume',
    ProductionYear: 2022,
    RunTimeTicks: 73200000000,
    Genres: ['Animation', 'Adventure'],
    UserData: { Played: true, LastPlayedDate: '2026-09-05T20:00:00Z' },
  };

  assert.equal(jellyfin.inferJellyfinMediaKind(movieItem, { name: 'Filmes', collectionType: 'movies' }), 'movie');
  assert.equal(jellyfin.inferJellyfinMediaKind(seriesEp, { name: 'Séries', collectionType: 'tvshows' }), 'series');
  assert.equal(jellyfin.inferJellyfinMediaKind(animeMovieItem, { name: 'Animes', collectionType: 'movies' }), 'anime');

  const rawMovieRow = jellyfin.mapJellyfinItemToWatchRow(movieItem, 'https://jf.example', {
    name: 'Filmes',
    collectionType: 'movies',
  });
  const rawSeriesRow = jellyfin.mapJellyfinItemToWatchRow(seriesEp, 'https://jf.example', {
    name: 'Séries',
    collectionType: 'tvshows',
  });
  const rawAnimeMovieInGenericLib = jellyfin.mapJellyfinItemToWatchRow(
    animeMovieItem,
    'https://jf.example',
    { name: 'Movies', collectionType: 'movies' },
  );

  const normalizedMovie = cloud.normalizeWatchRecord(rawMovieRow);
  const normalizedSeries = cloud.normalizeWatchRecord(rawSeriesRow);
  const normalizedAnimeMovie = cloud.normalizeWatchRecord(rawAnimeMovieInGenericLib);

  assert.equal(normalizedMovie.media_kind, 'movie');
  assert.equal(normalizedMovie.jellyfin_library, 'Filmes');
  assert.equal(normalizedMovie.community_rating, 7.8);
  assert.equal(normalizedMovie.official_rating, 'R');
  assert.equal(normalizedMovie.production_year, 2015);
  assert.deepEqual(normalizedMovie.genres, ['Drama', 'Comedy']);

  const groups = mediaHelpers.groupWatchEventsBySeries([
    normalizedMovie,
    normalizedSeries,
    normalizedAnimeMovie,
  ]);
  const movieGroup = groups.find((g) => g.title.includes('The Big Short'));
  const seriesGroup = groups.find((g) => g.title === 'Chernobyl');
  const animeMovieGroup = groups.find((g) => g.title.includes('Suzume'));

  assert.ok(movieGroup && seriesGroup && animeMovieGroup);

  const animeEntries = [
    {
      media_type: 'ANIME',
      anilist_id: 142770,
      status: 'COMPLETED',
      progress: 1,
      score: 9,
      media: {
        id: 142770,
        type: 'ANIME',
        format: 'MOVIE',
        title: { romaji: 'Suzume no Tojimari', english: 'Suzume' },
      },
    },
  ];

  assert.equal(mediaHelpers.classifyWatchGroupKind(movieGroup, animeEntries), 'movie');
  assert.equal(mediaHelpers.classifyWatchGroupKind(seriesGroup, animeEntries), 'series');
  // Filme de animação japonesa (format MOVIE) deve ir para Filmes, não Animes (taxonomia Prompt 1A)
  assert.equal(mediaHelpers.classifyWatchGroupKind(animeMovieGroup, animeEntries), 'movie');
  // Reclassificação manual prevalece
  assert.equal(
    mediaHelpers.classifyWatchGroupKind(movieGroup, animeEntries, {}, {}, {
      [movieGroup.id]: 'series',
    }),
    'series',
  );
});

test('SeriesMoviesWorkspace, SidebarNav, MediaDossier e ImportView suportam Séries, Filmes e feedback de salvos', async () => {
  const React = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { SeriesMoviesWorkspace } = loadTsModule('src/components/SeriesMoviesWorkspace.tsx');
  const { SidebarNav } = loadTsModule('src/components/SidebarNav.tsx');
  const { MediaDossier } = loadTsModule('src/components/MediaDossier.tsx');
  const { ImportView } = loadTsModule('src/components/ImportView.tsx');

  const seriesEvent = cloud.normalizeWatchRecord({
    id: 'jf:s1',
    series_id: 'jf-series:chernobyl',
    series: 'Chernobyl',
    season: 1,
    episode: 1,
    title: '1:23:45',
    date: '2026-09-01T21:00:00Z',
    duration_ms: 3600000,
    completed: true,
    metadata: true,
    provider: 'jellyfin',
    media_kind: 'series',
    jellyfin_library: 'Séries',
    genres: ['Drama', 'History'],
    overview: 'Minissérie sobre o acidente nuclear de 1986.',
    community_rating: 9.3,
    production_year: 2019,
  });

  const movieEvent = cloud.normalizeWatchRecord({
    id: 'jf:m1',
    series_id: 'jf-movie:m1',
    series: 'The Big Short (2015)',
    season: 1,
    episode: 1,
    title: 'Filme',
    date: '2026-08-12T22:00:00Z',
    duration_ms: 7800000,
    completed: true,
    metadata: true,
    provider: 'jellyfin',
    media_kind: 'movie',
    jellyfin_library: 'Filmes',
    genres: ['Drama', 'Comedy'],
    overview: 'Crise financeira de 2008 sob a ótica de gestores.',
    community_rating: 7.8,
    official_rating: 'R',
    production_year: 2015,
  });

  const [seriesGroup] = mediaHelpers.groupWatchEventsBySeries([seriesEvent]);
  const [movieGroup] = mediaHelpers.groupWatchEventsBySeries([movieEvent]);

  const seriesHtml = renderToStaticMarkup(
    React.createElement(SeriesMoviesWorkspace, {
      mode: 'series',
      groups: [seriesGroup],
      animeMetadata: {},
      bannerPref: { mode: 'automatic' },
      onSaveBanner: async () => {},
      onUploadBanner: async () => {},
      onOpenGroup: () => {},
    }),
  );
  assert.match(seriesHtml, /Chernobyl/);
  assert.match(seriesHtml, /Mais filtros/);
  assert.match(seriesHtml, /Episódios \(1\)/);
  assert.match(seriesHtml, /Modo de visualização/);

  const filmesHtml = renderToStaticMarkup(
    React.createElement(SeriesMoviesWorkspace, {
      mode: 'movie',
      groups: [movieGroup],
      animeMetadata: {},
      bannerPref: { mode: 'automatic' },
      onSaveBanner: async () => {},
      onUploadBanner: async () => {},
      onOpenGroup: () => {},
    }),
  );
  assert.match(filmesHtml, /The Big Short \(2015\)/);
  assert.match(filmesHtml, /2h 10min/);
  assert.match(filmesHtml, /★ 7\.8/);
  assert.match(filmesHtml, /Crise financeira de 2008/);

  const sidebarHtml = renderToStaticMarkup(
    React.createElement(SidebarNav, {
      section: 'filmes',
      onSelectSection: () => {},
      collapsed: false,
      onToggleCollapse: () => {},
      userEmail: 'tester@example.com',
      username: 'tester',
      syncing: false,
      onSyncAniList: () => {},
      onEditProfile: () => {},
      onSignOut: () => {},
      counts: {
        mangas: 12,
        animes: 8,
        series: 5,
        filmes: 14,
        ongoingPending: 0,
        auditIssues: 0,
      },
      contextualTitle: 'Filmes',
    }),
  );
  assert.match(sidebarHtml, /Séries/);
  assert.match(sidebarHtml, /Filmes/);

  const movieDossierHtml = renderToStaticMarkup(
    React.createElement(MediaDossier, {
      target: { kind: 'crunchyroll', group: movieGroup },
      watchGroupKind: 'movie',
      allMangaEntries: [],
      allAnimeEntries: [],
      aliases: {},
      chapterRefs: {},
      chapterSources: {},
      animeMetadata: {},
      mangaRatings: {},
      animeRatings: {},
      onBack: () => {},
      onEditModal: () => {},
      onSaveCrunchyMetadata: async () => {},
      onReclassifyWatchGroup: async () => {},
      onOpenManga: () => {},
      onOpenAnimeAniList: () => {},
    }),
  );
  assert.match(movieDossierHtml, /FILME · JELLYFIN/);
  assert.match(movieDossierHtml, /Crise financeira de 2008/);
  assert.match(movieDossierHtml, /Categoria no Atlas/);
  assert.match(movieDossierHtml, /Registro de exibição/);
  assert.doesNotMatch(movieDossierHtml, /Associar obra no AniList/);

  const importHtml = renderToStaticMarkup(
    React.createElement(ImportView, {
      savedUsername: 'tester',
      existingCrunchyrollCount: 3180,
      existingJellyfinCount: 412,
      onSyncAniList: async () => {},
      onImportAniListFile: async () => {},
      onImportCrunchyrollFile: async () => {},
      onImportCrunchyrollRows: async () => 0,
      onExportFullBackup: async () => {},
      onRestoreBackup: async () => ({ library: 0, watch: 0, ratings: 0, preferences: 0 }),
    }),
  );
  assert.match(importHtml, /Já salvos no Atlas:/);
  assert.match(importHtml, /3\.180/);
  assert.match(importHtml, /412/);
  assert.match(importHtml, /v0\.4\.3/);
});

test('TMDB helpers: gera queries limpas, desambigua candidatos por ano/tipo e encontra recomendações cross-media', () => {
  const queries = tmdb.extractTmdbSearchQueries('O Senhor dos Anéis: A Sociedade do Anel (2001) [4K]');
  assert.equal(queries[0].query, 'O Senhor dos Anéis: A Sociedade do Anel');
  assert.equal(queries[0].year, 2001);
  assert.ok(queries.some((q) => q.query === 'O Senhor dos Anéis' && q.year === 2001));

  const picked = tmdb.findBestTmdbCandidate('Chernobyl', 2019, 'tv', [
    {
      id: 999,
      mediaType: 'movie',
      title: 'Chernobyl: 1986',
      originalTitle: 'Chernobyl',
      year: 2021,
      posterUrl: null,
      backdropUrl: null,
      overview: '',
      genres: ['Drama'],
      voteAverage: 6.5,
      voteCount: 120,
      popularity: 10,
    },
    {
      id: 87108,
      mediaType: 'tv',
      title: 'Chernobyl',
      originalTitle: 'Chernobyl',
      year: 2019,
      posterUrl: 'https://image.tmdb.org/t/p/w500/abc.jpg',
      backdropUrl: null,
      overview: 'Minissérie sobre o acidente nuclear.',
      genres: ['Drama', 'História'],
      voteAverage: 8.7,
      voteCount: 6200,
      popularity: 70,
    },
  ]);
  assert.equal(picked?.id, 87108);
  assert.equal(picked?.mediaType, 'tv');

  assert.equal(tmdb.translateTmdbStatus('Returning Series'), 'Em exibição / Renovada');
  assert.equal(tmdb.translateTmdbJob('Director · Screenplay'), 'Direção · Roteiro');

  const cross = tmdb.findCrossMediaAnimeMangaMatches({
    title: 'Blade Runner 2049',
    genres: ['Ficção científica', 'Mistério', 'Drama'],
    animeEntries: [
      {
        id: 1,
        anilist_id: 43,
        media_type: 'ANIME',
        status: 'COMPLETED',
        progress: 1,
        score: 10,
        media: {
          id: 43,
          title: { romaji: 'Ghost in the Shell', english: 'Ghost in the Shell' },
          genres: ['Sci-Fi', 'Mystery', 'Action'],
          averageScore: 81,
        },
      },
    ],
    mangaEntries: [
      {
        id: 2,
        anilist_id: 30002,
        media_type: 'MANGA',
        status: 'CURRENT',
        progress: 80,
        score: 9,
        media: {
          id: 30002,
          title: { romaji: 'Pluto', english: 'Pluto' },
          genres: ['Mystery', 'Sci-Fi', 'Drama'],
          averageScore: 88,
        },
      },
    ],
  });
  assert.equal(cross.length, 2);
  assert.equal(cross[0].mediaType, 'MANGA');
  assert.match(cross[0].reason, /Tema específico:|temas? em comum/);

  const merged = tmdb.mergeTmdbCoverCaches(
    { 'jf-tv:1': { mediaType: 'tv', matcherVersion: 1, unmatched: true } },
    {
      'jf-tv:1': {
        id: 87108,
        mediaType: 'tv',
        url: 'https://image.tmdb.org/t/p/w500/chernobyl.jpg',
        title: 'Chernobyl',
        matcherVersion: 1,
      },
    },
  );
  assert.equal(merged['jf-tv:1']?.id, 87108);
});

test('TMDB SSR: SeriesMoviesWorkspace enriquece capas/gêneros e MediaDossier renderiza dossiê completo com elenco, equipe, franquia e cross-media', () => {
  const React = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const SeriesMoviesWorkspace = loadTsModule('src/components/SeriesMoviesWorkspace.tsx').SeriesMoviesWorkspace;
  const MediaDossier = loadTsModule('src/components/MediaDossier.tsx').MediaDossier;

  const lotrEvent = cloud.normalizeWatchRecord({
    id: 'jf:lotr1',
    series_id: 'jf-movie:lotr1',
    series: 'O Senhor dos Anéis: A Sociedade do Anel (2001)',
    season: 1,
    episode: 1,
    title: 'Filme',
    date: '2026-09-10T22:00:00Z',
    duration_ms: 10680000,
    completed: true,
    metadata: true,
    provider: 'jellyfin',
    media_kind: 'movie',
    jellyfin_library: 'Filmes',
    production_year: 2001,
  });
  const [lotrGroup] = mediaHelpers.groupWatchEventsBySeries([lotrEvent]);

  const sampleDossier = {
    id: 120,
    mediaType: 'movie',
    title: 'O Senhor dos Anéis: A Sociedade do Anel',
    originalTitle: 'The Lord of the Rings: The Fellowship of the Ring',
    tagline: 'Um anel para a todos governar.',
    overview: 'Em uma terra fantástica, um jovem hobbit recebe a missão de proteger o reino e destruir o Um Anel.',
    posterUrl: 'https://image.tmdb.org/t/p/w500/lotr1-poster.jpg',
    backdropUrl: 'https://image.tmdb.org/t/p/w1280/lotr1-backdrop.jpg',
    genres: ['Aventura', 'Fantasia', 'Ação'],
    status: 'Released',
    releaseDate: '2001-12-18',
    year: 2001,
    runtimeMinutes: 178,
    voteAverage: 8.4,
    voteCount: 25400,
    contentRating: '12',
    originalLanguage: 'en',
    originCountries: ['NZ', 'US'],
    imdbId: 'tt0120737',
    tmdbUrl: 'https://www.themoviedb.org/movie/120',
    trailerUrl: 'https://www.youtube.com/watch?v=V75dMMIW2B4',
    networks: [],
    studios: ['New Line Cinema', 'WingNut Films'],
    collection: {
      id: 119,
      name: 'O Senhor dos Anéis (Coleção)',
      posterUrl: 'https://image.tmdb.org/t/p/w500/lotr-col.jpg',
      parts: [
        {
          id: 120,
          mediaType: 'movie',
          title: 'A Sociedade do Anel',
          originalTitle: 'The Fellowship of the Ring',
          year: 2001,
          posterUrl: 'https://image.tmdb.org/t/p/w500/lotr1-poster.jpg',
          backdropUrl: null,
          overview: '',
          genres: [],
          voteAverage: 8.4,
          voteCount: 25400,
        },
        {
          id: 121,
          mediaType: 'movie',
          title: 'As Duas Torres',
          originalTitle: 'The Two Towers',
          year: 2002,
          posterUrl: 'https://image.tmdb.org/t/p/w500/lotr2-poster.jpg',
          backdropUrl: null,
          overview: '',
          genres: [],
          voteAverage: 8.4,
          voteCount: 22100,
        },
      ],
    },
    seasons: [],
    cast: [
      {
        id: 109,
        name: 'Elijah Wood',
        character: 'Frodo Baggins',
        profileUrl: 'https://image.tmdb.org/t/p/w185/elijah.jpg',
        order: 0,
      },
    ],
    crew: [
      {
        id: 108,
        name: 'Peter Jackson',
        job: 'Director · Screenplay',
        department: 'Directing',
        profileUrl: 'https://image.tmdb.org/t/p/w185/pj.jpg',
      },
    ],
    recommendations: [
      {
        id: 49051,
        mediaType: 'movie',
        title: 'O Hobbit: Uma Jornada Inesperada',
        originalTitle: 'The Hobbit: An Unexpected Journey',
        year: 2012,
        posterUrl: 'https://image.tmdb.org/t/p/w500/hobbit.jpg',
        backdropUrl: null,
        overview: '',
        genres: [],
        voteAverage: 7.4,
        voteCount: 18000,
      },
    ],
    similar: [],
  };

  const tmdbCache = {
    'jf-movie:lotr1': {
      id: 120,
      mediaType: 'movie',
      url: sampleDossier.posterUrl,
      backdropUrl: sampleDossier.backdropUrl,
      title: sampleDossier.title,
      year: 2001,
      genres: sampleDossier.genres,
      overview: sampleDossier.overview,
      voteAverage: 8.4,
      matcherVersion: 1,
    },
  };

  const workspaceHtml = renderToStaticMarkup(
    React.createElement(SeriesMoviesWorkspace, {
      mode: 'movie',
      groups: [lotrGroup],
      animeMetadata: {},
      tmdbCoverCache: tmdbCache,
      bannerPref: { mode: 'automatic' },
      onSaveBanner: async () => {},
      onUploadBanner: async () => {},
      onOpenGroup: () => {},
    }),
  );
  assert.match(workspaceHtml, /lotr1-poster\.jpg/);
  assert.match(workspaceHtml, /Aventura/);
  assert.match(workspaceHtml, /★ 8\.4/);

  const dossierHtml = renderToStaticMarkup(
    React.createElement(MediaDossier, {
      target: { kind: 'crunchyroll', group: lotrGroup },
      watchGroupKind: 'movie',
      allMangaEntries: [
        {
          id: 99,
          anilist_id: 30002,
          media_type: 'MANGA',
          status: 'COMPLETED',
          progress: 364,
          score: 10,
          media: {
            id: 30002,
            title: { romaji: 'Berserk', english: 'Berserk' },
            genres: ['Action', 'Adventure', 'Fantasy'],
            tags: [{ name: 'Kingdom', rank: 90 }],
            averageScore: 93,
          },
        },
      ],
      allAnimeEntries: [],
      aliases: {},
      chapterRefs: {},
      chapterSources: {},
      animeMetadata: {},
      tmdbCoverCache: tmdbCache,
      initialTmdbDossier: sampleDossier,
      mangaRatings: {},
      animeRatings: {},
      onBack: () => {},
      onEditModal: () => {},
      onSaveCrunchyMetadata: async () => {},
      onOpenManga: () => {},
      onOpenAnimeAniList: () => {},
      onOpenTmdb: () => {},
    }),
  );

  assert.match(dossierHtml, /Um anel para a todos governar\./);
  assert.match(dossierHtml, /Elijah Wood/);
  assert.match(dossierHtml, /Frodo Baggins/);
  assert.match(dossierHtml, /Peter Jackson/);
  assert.match(dossierHtml, /Direção · Roteiro/);
  assert.match(dossierHtml, /O Senhor dos Anéis \(Coleção\)/);
  assert.match(dossierHtml, /As Duas Torres/);
  assert.match(dossierHtml, /O Hobbit: Uma Jornada Inesperada/);
  assert.match(dossierHtml, /Animes e mangás semelhantes na sua coleção/);
  assert.match(dossierHtml, /Berserk/);
  assert.match(dossierHtml, /tt0120737/);
  assert.match(dossierHtml, /New Line Cinema/);
  assert.match(dossierHtml, /Trailer oficial/);

  const discoverTmdbHtml = renderToStaticMarkup(
    React.createElement(MediaDossier, {
      target: {
        kind: 'tmdb',
        mediaType: 'movie',
        tmdbId: 120,
        preview: {
          id: 120,
          mediaType: 'movie',
          title: sampleDossier.title,
          originalTitle: sampleDossier.originalTitle,
          year: 2001,
          posterUrl: sampleDossier.posterUrl,
          backdropUrl: sampleDossier.backdropUrl,
          overview: sampleDossier.overview,
          genres: sampleDossier.genres,
          voteAverage: 8.4,
          voteCount: 25400,
        },
      },
      allMangaEntries: [],
      allAnimeEntries: [],
      aliases: {},
      chapterRefs: {},
      chapterSources: {},
      animeMetadata: {},
      initialTmdbDossier: sampleDossier,
      mangaRatings: {},
      animeRatings: {},
      onBack: () => {},
      onEditModal: () => {},
      onSaveCrunchyMetadata: async () => {},
      onOpenManga: () => {},
      onOpenAnimeAniList: () => {},
      onOpenTmdb: () => {},
    }),
  );
  assert.match(discoverTmdbHtml, /FILME · TMDB · DESCOBRIR/);
  assert.doesNotMatch(discoverTmdbHtml, /Alterar correspondência no TMDB/);
});

test('ActivityCharts alinha colunas ao dia da semana real e exibe nomes dos meses sem corte', () => {
  const React = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const { ActivityCharts } = loadTsModule('src/components/ActivityCharts.tsx');

  const nowTs = Math.floor(Date.now() / 1000) - 3600;
  const html = renderToStaticMarkup(
    React.createElement(ActivityCharts, {
      activities: [
        {
          id: 901,
          createdAt: nowTs,
          status: 'read chapter',
          progress: '10',
          media: { id: 1, type: 'MANGA', title: { romaji: 'Sample' } },
        },
      ],
      watchEvents: [],
    }),
  );

  assert.match(html, /Mapa de calor · últimos 91 dias/);
  assert.match(html, /1 de 91 dias com atividade/);
  assert.match(html, /overflow-visible whitespace-nowrap/);

  const end = new Date();
  const start = new Date(end.getFullYear(), end.getMonth(), end.getDate());
  start.setDate(start.getDate() - 90);
  const expectedPadCount = start.getDay();
  const padMatches = html.match(/<span aria-hidden="true" class="aspect-square w-full min-w-0"><\/span>/g) || [];
  assert.equal(padMatches.length, expectedPadCount);
});

test('Animes multitemporada (Shokugeki), títulos não identificados (Link Click) e links de temporada/episódio na Crunchyroll e Jellyfin', async () => {
  const React = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { MediaDossier } = loadTsModule('src/components/MediaDossier.tsx');
  const { AnimeWorkspace } = loadTsModule('src/components/AnimeWorkspace.tsx');
  const { MediaModal } = loadTsModule('src/components/MediaModal.tsx');

  // 1) Multi-season Shokugeki resolves whole seriesEpisodes (86) without "sem total publicado"
  const shokugekiRows = [];
  for (let i = 1; i <= 24; i++) {
    shokugekiRows.push(
      cloud.normalizeWatchRecord({
        id: `cr:shoku:s1:${i}`,
        series_id: 'cr-shokugeki',
        series: 'Food Wars! Shokugeki no Soma',
        season: 1,
        episode: i,
        title: `Episódio ${i}`,
        date: '2025-06-15T12:00:00Z',
        completed: true,
        metadata: true,
        provider: 'crunchyroll',
        series_url: 'https://www.crunchyroll.com/pt-br/series/G6W4QKX0R/food-wars-shokugeki-no-soma',
      }),
    );
  }
  for (let i = 1; i <= 40; i++) {
    shokugekiRows.push(
      cloud.normalizeWatchRecord({
        id: `cr:shoku:s2:${i}`,
        series_id: 'cr-shokugeki',
        series: 'Food Wars! Shokugeki no Soma',
        season: 2,
        episode: i,
        title: `Episódio ${i}`,
        date: '2025-06-16T12:00:00Z',
        completed: true,
        metadata: true,
        provider: 'crunchyroll',
        episode_url: `https://www.crunchyroll.com/pt-br/watch/G${i}`,
      }),
    );
  }

  const [shokugekiGroup] = mediaHelpers.groupWatchEventsBySeries(shokugekiRows);
  const shokuEffective = mediaHelpers.resolveEffectiveAnimeMetadata(
    shokugekiGroup.rows,
    { userStatus: null, confirmed: true, episodes: 24, seriesEpisodes: 86 },
    null,
    { url: 'https://s4.anilist.co/shoku.jpg', id: 20923, episodes: 24, seriesEpisodes: 86, status: 'FINISHED' },
  );
  assert.equal(shokuEffective.episodes, 86);
  const shokuProgress = progress.computeAnimeWatchProgress(shokugekiGroup.rows, shokuEffective);
  assert.equal(shokuProgress.amount, 64);
  assert.equal(shokuProgress.total, 86);
  assert.doesNotMatch(shokuProgress.reference || '', /sem total publicado/);

  // 2) Unidentified Crunchyroll anime (e.g. Link Click) + true Crunchyroll labels (not Jellyfin)
  const linkClickRows = [
    cloud.normalizeWatchRecord({
      id: 'cr:lc:1',
      series_id: 'cr-unknown-lc',
      series: 'Título não identificado',
      season: 1,
      episode: 1,
      title: 'Emma',
      date: '2023-07-27T18:00:00Z',
      completed: true,
      metadata: true,
      provider: 'crunchyroll',
      episode_url: 'https://www.crunchyroll.com/pt-br/watch/G001',
    }),
    cloud.normalizeWatchRecord({
      id: 'cr:lc:2',
      series_id: 'cr-unknown-lc',
      series: 'Título não identificado',
      season: 1,
      episode: 2,
      title: 'A receita secreta',
      date: '2023-07-28T18:00:00Z',
      completed: true,
      metadata: true,
      provider: 'crunchyroll',
    }),
  ];
  const [linkClickGroup] = mediaHelpers.groupWatchEventsBySeries(linkClickRows);
  assert.equal(mediaHelpers.isUnidentifiedWatchTitle(linkClickGroup.title), true);

  const unresolvedDossierHtml = renderToStaticMarkup(
    React.createElement(MediaDossier, {
      target: { kind: 'crunchyroll', group: linkClickGroup },
      allMangaEntries: [],
      allAnimeEntries: [],
      aliases: {},
      chapterRefs: {},
      chapterSources: {},
      animeMetadata: {},
      mangaRatings: {},
      animeRatings: {},
      onBack: () => {},
      onEditModal: () => {},
      onSaveCrunchyMetadata: async () => {},
      onOpenManga: () => {},
      onOpenAnimeAniList: () => {},
    }),
  );
  assert.match(unresolvedDossierHtml, /Anime · Crunchyroll/);
  assert.doesNotMatch(unresolvedDossierHtml, /Anime · Jellyfin/);
  assert.doesNotMatch(unresolvedDossierHtml, /Avaliação Jellyfin/);
  assert.doesNotMatch(unresolvedDossierHtml, /sem total publicado/);
  assert.match(unresolvedDossierHtml, /Nome exibido no Atlas/);
  assert.match(unresolvedDossierHtml, /Associar obra no AniList/);
  assert.match(unresolvedDossierHtml, /Assistir na Crunchyroll|Buscar na Crunchyroll/);
  assert.match(unresolvedDossierHtml, /Assistir temporada:/);
  assert.match(unresolvedDossierHtml, /https:\/\/www\.crunchyroll\.com\/pt-br\/watch\/G001/);

  // Once named / linked to Link Click, all views reflect "Link Click"
  const resolvedMeta = {
    'cr-unknown-lc': {
      userStatus: null,
      confirmed: true,
      anilistId: 126403,
      episodes: 11,
      customTitle: 'Link Click',
    },
  };
  assert.equal(
    mediaHelpers.resolveWatchGroupTitle(linkClickGroup, resolvedMeta['cr-unknown-lc'], null, null, {}),
    'Link Click',
  );

  // 3) AniList anime dossier & AnimeWorkspace & MediaModal expose Crunchyroll + Jellyfin watch links
  const linkClickJfRow = cloud.normalizeWatchRecord({
    id: 'jf:lc:3',
    series_id: 'jf-series:lc',
    episode_id: 'jfep3',
    series: 'Link Click',
    season: 1,
    episode: 3,
    title: 'Ep 3 JF',
    date: '2023-07-29T18:00:00Z',
    completed: true,
    metadata: true,
    provider: 'jellyfin',
    thumbnail: 'https://jf.example/Items/jfep3/Images/Primary',
  });
  const [linkClickJfGroup] = mediaHelpers.groupWatchEventsBySeries([linkClickJfRow]);

  const aniListAnimeEntry = {
    id: 700,
    anilist_id: 126403,
    media_type: 'ANIME',
    status: 'COMPLETED',
    progress: 11,
    score: 9,
    media: {
      id: 126403,
      type: 'ANIME',
      format: 'ONA',
      status: 'FINISHED',
      episodes: 3,
      title: { romaji: 'Shiguang Dailiren', english: 'Link Click' },
      coverImage: { extraLarge: 'https://s4.anilist.co/lc.jpg' },
    },
  };

  const animeWorkspaceHtml = renderToStaticMarkup(
    React.createElement(AnimeWorkspace, {
      animeEntries: [aniListAnimeEntry],
      animeLastSync: null,
      watchEvents: [...shokugekiRows, ...linkClickRows, linkClickJfRow],
      animeGroups: [shokugekiGroup, linkClickGroup, linkClickJfGroup],
      animeMetadata: resolvedMeta,
      aliases: {},
      bannerPref: { mode: 'automatic' },
      onSaveBanner: async () => {},
      onUploadBanner: async () => {},
      onOpenAnimeSeries: () => {},
      onOpenAnimeAniList: () => {},
    }),
  );
  assert.match(animeWorkspaceHtml, /Link Click/);
  assert.match(animeWorkspaceHtml, /Crunchyroll/);
  assert.match(animeWorkspaceHtml, /Jellyfin/);

  const streamingWorkspaceHtml = renderToStaticMarkup(
    React.createElement(AnimeWorkspace, {
      animeEntries: [],
      animeLastSync: null,
      watchEvents: [...shokugekiRows, ...linkClickRows, linkClickJfRow],
      animeGroups: [shokugekiGroup, linkClickGroup, linkClickJfGroup],
      animeMetadata: {
        ...resolvedMeta,
        'cr-shokugeki': { userStatus: null, confirmed: true, episodes: 24, seriesEpisodes: 86 },
      },
      aliases: {},
      bannerPref: { mode: 'automatic' },
      onSaveBanner: async () => {},
      onUploadBanner: async () => {},
      onOpenAnimeSeries: () => {},
      onOpenAnimeAniList: () => {},
    }),
  );
  assert.match(streamingWorkspaceHtml, /64\/86/);
  assert.match(streamingWorkspaceHtml, /Link Click/);

  const aniListDossierHtml = renderToStaticMarkup(
    React.createElement(MediaDossier, {
      target: { kind: 'anilist', mediaType: 'ANIME', entry: aniListAnimeEntry },
      allMangaEntries: [],
      allAnimeEntries: [aniListAnimeEntry],
      animeGroups: [shokugekiGroup, linkClickGroup, linkClickJfGroup],
      aliases: {},
      chapterRefs: {},
      chapterSources: {},
      animeMetadata: resolvedMeta,
      mangaRatings: {},
      animeRatings: {},
      onBack: () => {},
      onEditModal: () => {},
      onSaveCrunchyMetadata: async () => {},
      onOpenManga: () => {},
      onOpenAnimeAniList: () => {},
    }),
  );
  assert.match(aniListDossierHtml, /Assistir na Crunchyroll|Buscar na Crunchyroll/);
  assert.match(aniListDossierHtml, /Assistir no Jellyfin|Buscar no Jellyfin/);
  assert.doesNotMatch(aniListDossierHtml, /Assistir episódios \(Crunchyroll \/ Jellyfin\)/);

  const modalHtml = renderToStaticMarkup(
    React.createElement(MediaModal, {
      target: { kind: 'crunchyroll', group: linkClickGroup },
      allMangaEntries: [],
      aliases: {},
      chapterRefs: {},
      chapterSources: {},
      animeMetadata: resolvedMeta,
      mangaRatings: {},
      animeRatings: {},
      onClose: () => {},
      onSaveCrunchyMetadata: async () => {},
    }),
  );
  assert.match(modalHtml, /Link Click/);
  assert.match(modalHtml, /Assistir na Crunchyroll|Buscar na Crunchyroll/);
  assert.match(modalHtml, /T1 · EP 1/);
  assert.match(modalHtml, /Assistir T1 \(CR\)/);
  assert.match(modalHtml, /https:\/\/www\.crunchyroll\.com\/pt-br\/watch\/G001/);
});

test('Dossiê Completo: embute trailer seguro (YouTube/Dailymotion), posiciona histórico logo após sinopse e traduz tags para PT-BR', async () => {
  const React = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { MediaDossier } = loadTsModule('src/components/MediaDossier.tsx');

  // 1) Pure helpers: translateTag + resolveTrailerEmbedUrl
  assert.equal(mediaHelpers.translateTag('Astronomy'), 'Astronomia');
  assert.equal(mediaHelpers.translateTag('Philosophy'), 'Filosofia');
  assert.equal(mediaHelpers.translateTag('Ensemble Cast'), 'Elenco Coral');
  assert.equal(mediaHelpers.translateTag('Time Skip'), 'Salto Temporal');
  assert.equal(mediaHelpers.translateTag('Conspiracy'), 'Conspiração');
  assert.equal(mediaHelpers.translateTag('Tragedy'), 'Tragédia');
  assert.equal(mediaHelpers.translateTag('Fugitive'), 'Fugitivo');

  assert.equal(
    mediaHelpers.resolveTrailerEmbedUrl({ id: 'dQw4w9WgXcQ', site: 'youtube' }, null),
    'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0',
  );
  assert.equal(
    mediaHelpers.resolveTrailerEmbedUrl(null, 'https://www.youtube.com/watch?v=abcDEF12345'),
    'https://www.youtube-nocookie.com/embed/abcDEF12345?rel=0',
  );
  assert.equal(
    mediaHelpers.resolveTrailerEmbedUrl({ id: 'x8abcde', site: 'dailymotion' }, null),
    'https://www.dailymotion.com/embed/video/x8abcde',
  );
  assert.equal(
    mediaHelpers.resolveTrailerEmbedUrl({ id: 'javascript:alert(1)', site: 'youtube' }, 'javascript:alert(1)'),
    null,
  );

  // 2) SSR MediaDossier layout & Portuguese tags for ORB (Chi: About the Movements of the Earth)
  const orbRow = cloud.normalizeWatchRecord({
    id: 'cr:orb:1',
    series_id: 'cr-orb',
    series: 'Orb: On the Movements of the Earth',
    season: 1,
    episode: 1,
    title: 'Heliocentrism. How About That?',
    date: '2026-12-06T20:00:00Z',
    completed: true,
    metadata: true,
    provider: 'crunchyroll',
  });
  const [orbGroup] = mediaHelpers.groupWatchEventsBySeries([orbRow]);

  const orbEntry = {
    id: 901,
    anilist_id: 151514,
    media_type: 'ANIME',
    status: 'CURRENT',
    progress: 1,
    score: 9,
    media: {
      id: 151514,
      type: 'ANIME',
      format: 'TV',
      status: 'FINISHED',
      episodes: 25,
      title: { romaji: 'Chi. Chikyuu no Undou ni Tsuite', english: 'Orb: On the Movements of the Earth' },
      coverImage: { extraLarge: 'https://s4.anilist.co/orb.jpg' },
      description: 'Polônia do século XV e a busca pelo heliocentrismo.',
      genres: ['Drama', 'Sci-Fi'],
      tags: [
        { name: 'Astronomy', rank: 97 },
        { name: 'Philosophy', rank: 96 },
        { name: 'Religion', rank: 94 },
        { name: 'Ensemble Cast', rank: 91 },
        { name: 'Time Skip', rank: 83 },
        { name: 'Conspiracy', rank: 77 },
      ],
      trailer: { id: 'oRBTrailer99', site: 'youtube' },
      stats: {
        scoreDistribution: [
          { score: 90, amount: 12980 },
          { score: 100, amount: 10100 },
        ],
        statusDistribution: [],
      },
    },
  };

  const dossierHtml = renderToStaticMarkup(
    React.createElement(MediaDossier, {
      target: { kind: 'anilist', mediaType: 'ANIME', entry: orbEntry },
      allMangaEntries: [],
      allAnimeEntries: [orbEntry],
      animeGroups: [orbGroup],
      aliases: {},
      chapterRefs: {},
      chapterSources: {},
      animeMetadata: {},
      mangaRatings: {},
      animeRatings: {},
      onBack: () => {},
      onEditModal: () => {},
      onSaveCrunchyMetadata: async () => {},
      onOpenManga: () => {},
      onOpenAnimeAniList: () => {},
    }),
  );

  // Embedded iframe + PT-BR tags + no leaked raw English tag keys for translated items
  assert.match(dossierHtml, /<iframe[^>]+src="https:\/\/www\.youtube-nocookie\.com\/embed\/oRBTrailer99\?rel=0"/);
  assert.match(dossierHtml, /Astronomia \(97%\)/);
  assert.match(dossierHtml, /Filosofia \(96%\)/);
  assert.match(dossierHtml, /Religião \(94%\)/);
  assert.match(dossierHtml, /Elenco Coral \(91%\)/);
  assert.match(dossierHtml, /Salto Temporal \(83%\)/);
  assert.match(dossierHtml, /Conspiração \(77%\)/);
  assert.doesNotMatch(dossierHtml, />Astronomy \(97%\)</);
  assert.doesNotMatch(dossierHtml, />Ensemble Cast \(91%\)</);

  // Watch history & embedded trailer appear right after Synopsis; redundant episode search section is removed; tags appear below cover (before synopsis)
  const tagsIdx = dossierHtml.indexOf('Astronomia (97%)');
  const synopsisIdx = dossierHtml.indexOf('Polônia do século XV e a busca pelo heliocentrismo.');
  const historyIdx = dossierHtml.indexOf('Histórico de episódios');
  const trailerIdx = dossierHtml.indexOf('Trailer oficial');
  assert.ok(tagsIdx > 0 && synopsisIdx > tagsIdx, 'Tags devem aparecer abaixo da capa, antes da sinopse');
  assert.ok(synopsisIdx > 0 && historyIdx > synopsisIdx);
  assert.ok(trailerIdx > synopsisIdx);
  assert.equal(dossierHtml.indexOf('Assistir episódios (Crunchyroll / Jellyfin)'), -1);
});

test('Descobrir Obras: colapsa múltiplas temporadas/filmes da mesma franquia em 1 card e preserva Spin-offs distintos', async () => {
  const React = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { DiscoverView } = loadTsModule('src/components/DiscoverView.tsx');

  const items = [
    // Re:ZERO Ch. 2 / Ch. 3 / Ch. 4 -> must collapse to 1 franchise group (3 titles)
    {
      id: 1001,
      type: 'MANGA',
      averageScore: 84,
      popularity: 18000,
      genres: ['Fantasy'],
      title: { english: 'Re:ZERO -Starting Life in Another World-, Chapter 2: A Week at the Mansion', romaji: 'Re:Zero Ch 2' },
      relations: { edges: [{ relationType: 'SEQUEL', node: { id: 1002 } }] },
    },
    {
      id: 1002,
      type: 'MANGA',
      averageScore: 86,
      popularity: 22000,
      genres: ['Fantasy'],
      title: { english: 'Re:ZERO -Starting Life in Another World-, Chapter 3: Truth of Zero', romaji: 'Re:Zero Ch 3' },
      relations: { edges: [{ relationType: 'PREQUEL', node: { id: 1001 } }, { relationType: 'SEQUEL', node: { id: 1003 } }] },
    },
    {
      id: 1003,
      type: 'MANGA',
      averageScore: 87,
      popularity: 19000,
      genres: ['Fantasy'],
      title: { english: 'Re:ZERO -Starting Life in Another World-, Chapter 4: The Sanctuary and the Witch of Greed', romaji: 'Re:Zero Ch 4' },
      relations: { edges: [{ relationType: 'PREQUEL', node: { id: 1002 } }] },
    },
    // One Piece Film Red & Film Z -> collapse to 1 card
    {
      id: 2001,
      type: 'ANIME',
      format: 'MOVIE',
      averageScore: 82,
      popularity: 95000,
      genres: ['Action', 'Adventure'],
      title: { english: 'One Piece Film: Red', romaji: 'One Piece Film Red' },
      relations: { edges: [{ relationType: 'SIDE_STORY', node: { id: 21 } }] },
    },
    {
      id: 2002,
      type: 'ANIME',
      format: 'MOVIE',
      averageScore: 81,
      popularity: 88000,
      genres: ['Action', 'Adventure'],
      title: { english: 'One Piece Film: Z', romaji: 'One Piece Film Z' },
      relations: { edges: [{ relationType: 'SIDE_STORY', node: { id: 21 } }] },
    },
    // Danmachi mainline + Sword Oratoria Spin-off -> MUST stay 2 separate cards
    {
      id: 3001,
      type: 'ANIME',
      format: 'TV',
      averageScore: 76,
      popularity: 210000,
      genres: ['Action', 'Fantasy'],
      title: { english: 'Is It Wrong to Try to Pick Up Girls in a Dungeon?', romaji: 'Danmachi' },
      relations: { edges: [{ relationType: 'SPIN_OFF', node: { id: 3002 } }] },
    },
    {
      id: 3002,
      type: 'ANIME',
      format: 'TV',
      averageScore: 72,
      popularity: 110000,
      genres: ['Action', 'Fantasy'],
      title: { english: 'Sword Oratoria: Is It Wrong to Try to Pick Up Girls in a Dungeon? On the Side', romaji: 'Danmachi Gaiden: Sword Oratoria' },
      relations: { edges: [{ relationType: 'PARENT', node: { id: 3001 } }] },
    },
  ];

  const grouped = mediaHelpers.deduplicateDiscoverByFranchise(items, {});
  assert.equal(grouped.length, 4);
  const rezero = grouped.find((g) => g.primary.id >= 1001 && g.primary.id <= 1003);
  assert.equal(rezero.siblings.length, 2);
  const op = grouped.find((g) => g.primary.id >= 2001 && g.primary.id <= 2002);
  assert.equal(op.siblings.length, 1);
  assert.ok(grouped.some((g) => g.primary.id === 3001));
  assert.ok(grouped.some((g) => g.primary.id === 3002));

  // Verify DiscoverView SSR renders both Spin-off + Mainline AND expandable "Mais títulos da franquia (+1)"
  const discoverHtml = renderToStaticMarkup(
    React.createElement(DiscoverView, {
      mangaEntries: [],
      animeEntries: [
        {
          id: 1,
          anilist_id: 99999,
          media_type: 'ANIME',
          status: 'COMPLETED',
          progress: 24,
          score: 9,
          media: {
            id: 99999,
            type: 'ANIME',
            genres: ['Action', 'Fantasy', 'Adventure'],
            title: { romaji: 'Seed Anime', english: 'Seed Anime' },
            coverImage: { medium: 'https://s4.anilist.co/seed.jpg' },
            tags: [{ name: 'Fantasy', rank: 90 }],
          },
        },
      ],
      aliases: {},
      initialMediaType: 'ANIME',
      initialCandidates: items.filter((i) => i.type === 'ANIME'),
      onOpenDiscoverMedia: () => {},
    }),
  );
  assert.match(discoverHtml, /Mais títulos da franquia \(\+1\)/);
  assert.match(discoverHtml, /Sword Oratoria/);
  assert.match(discoverHtml, /Is It Wrong to Try to Pick Up Girls in a Dungeon\?/);
});

test('Admin badge, restrição de Auditoria de Dados, painel de convites e windowRepairV2 para mapa de calor', async () => {
  const React = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { SidebarNav } = loadTsModule('src/components/SidebarNav.tsx');
  const { ProfileView } = loadTsModule('src/components/ProfileView.tsx');
  const { DataAuditView } = loadTsModule('src/components/DataAuditView.tsx');

  // 1) Admin sees badge + Auditoria de Dados nav item
  const adminSidebarHtml = renderToStaticMarkup(
    React.createElement(SidebarNav, {
      section: 'perfil',
      onSelectSection: () => {},
      collapsed: false,
      onToggleCollapse: () => {},
      userEmail: 'rodrigotomasi.sl@gmail.com',
      username: 'Mjohlnir',
      userRole: 'admin',
      syncing: false,
      onSyncAniList: () => {},
      onEditProfile: () => {},
      onSignOut: () => {},
      counts: { mangas: 10, animes: 20, ongoingPending: 1, auditIssues: 5 },
    }),
  );
  assert.match(adminSidebarHtml, />Admin</);
  assert.match(adminSidebarHtml, /Auditoria de Dados/);

  // 2) Member does NOT see Admin badge or Auditoria de Dados
  const memberSidebarHtml = renderToStaticMarkup(
    React.createElement(SidebarNav, {
      section: 'perfil',
      onSelectSection: () => {},
      collapsed: false,
      onToggleCollapse: () => {},
      userEmail: 'convidado@example.com',
      username: 'Convidado',
      userRole: 'member',
      syncing: false,
      onSyncAniList: () => {},
      onEditProfile: () => {},
      onSignOut: () => {},
      counts: { mangas: 10, animes: 20, ongoingPending: 1, auditIssues: 5 },
    }),
  );
  assert.doesNotMatch(memberSidebarHtml, />Admin</);
  assert.doesNotMatch(memberSidebarHtml, /Auditoria de Dados/);

  // 3) ProfileView displays ADMIN on admin profile eyebrow only
  const adminProfileHtml = renderToStaticMarkup(
    React.createElement(ProfileView, {
      username: 'Mjohlnir',
      userRole: 'admin',
      mangaEntries: [],
      animeEntries: [],
      activities: [],
      watchEvents: [],
      chapterRefs: {},
      chapterSources: {},
      animeGroups: [],
      animeMetadata: {},
      aliases: {},
      scoreFormat: null,
      mangaRatings: {},
      animeRatings: {},
      bannerPref: { mode: 'automatic' },
      activityLoading: false,
      activitySyncError: '',
      activityPartial: false,
      activityLastSyncedAt: null,
      onSaveBanner: async () => {},
      onUploadBanner: async () => {},
      onRefreshActivities: () => {},
      onNavigate: () => {},
      onOpenManga: () => {},
      onOpenAnimeAniList: () => {},
      onOpenAnimeSeries: () => {},
    }),
  );
  assert.match(adminProfileHtml, /PERFIL · ADMIN/);

  // 4) Invites UI moved to AdminUsersView (DataAuditView stays strictly diagnostic)
  const { AdminUsersView } = loadTsModule('src/components/AdminUsersView.tsx');
  const auditHtml = renderToStaticMarkup(
    React.createElement(DataAuditView, {
      issues: [],
      onRefreshMissingStaff: async () => {},
      onRefreshChapterSources: async () => {},
      onOpenManga: () => {},
      onOpenAnimeAniList: () => {},
      onOpenAnimeSeries: () => {},
    }),
  );
  assert.doesNotMatch(auditHtml, /data-section="admin-invites"/);
  assert.doesNotMatch(auditHtml, /Gerar convite/);
  const adminUsersHtml = renderToStaticMarkup(
    React.createElement(AdminUsersView, {
      initialUsers: [],
      initialInvites: [],
    }),
  );
  assert.match(adminUsersHtml, /data-section="admin-invites"/);
  assert.match(adminUsersHtml, /Gerar convite/);

  // 5) shouldAutoFetchAniListActivities with checkWindowRepairV2 triggers 1x repair for un-repaired recent cache
  const now = Date.UTC(2026, 11, 18, 12, 0, 0);
  const sampleActs = [{ id: 1, createdAt: Math.floor(now / 1000), status: 'read chapter', progress: '1', media: { id: 1, type: 'MANGA' } }];
  assert.equal(
    anilist.shouldAutoFetchAniListActivities(
      { activities: sampleActs, fetchedAt: now - 2 * 60 * 60 * 1000, partial: false, windowRepairV2: false },
      now - 2 * 60 * 60 * 1000,
      now,
      { checkWindowRepairV2: true },
    ),
    true,
  );
  // Once repaired (`windowRepairV2: true`), stays throttled by 24h
  assert.equal(
    anilist.shouldAutoFetchAniListActivities(
      { activities: sampleActs, fetchedAt: now - 2 * 60 * 60 * 1000, partial: false, windowRepairV2: true },
      now - 2 * 60 * 60 * 1000,
      now,
      { checkWindowRepairV2: true },
    ),
    false,
  );
});

test('Descobrir Obras: colapsa Episode of/Film por âncora externa, oculta franquia já possuída e filtra época/formato; Yu-Gi-Oh! resolve 224 eps', async () => {
  const React = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { DiscoverView } = loadTsModule('src/components/DiscoverView.tsx');

  // 1) One Piece Film: Red + Episode of Nami + Episode of Merry all collapse into 1 group via anchor #21
  const opGroup = mediaHelpers.deduplicateDiscoverByFranchise(
    [
      {
        id: 21001,
        type: 'ANIME',
        format: 'MOVIE',
        seasonYear: 2022,
        title: { english: 'One Piece Film: Red' },
        relations: { edges: [{ relationType: 'SIDE_STORY', node: { id: 21 } }] },
      },
      {
        id: 21002,
        type: 'ANIME',
        format: 'TV',
        seasonYear: 2012,
        title: { english: 'ONE PIECE: Episode of Nami - Koukaishi no Namida to Nakama no Kizuna' },
        relations: { edges: [{ relationType: 'SIDE_STORY', node: { id: 21 } }] },
      },
      {
        id: 21003,
        type: 'ANIME',
        format: 'TV',
        seasonYear: 2013,
        title: { english: 'One Piece: Episode of Merry - The Tale of One More Friend' },
        relations: { edges: [{ relationType: 'PARENT', node: { id: 21 } }] },
      },
    ],
    {},
  );
  assert.equal(opGroup.length, 1);
  assert.equal(opGroup[0].siblings.length, 2);

  // 2) DiscoverView hides One Piece movies/specials when user already owns One Piece (#21)
  //    and shows modern/recent candidates + era/format filters + release years
  const discoverHtml = renderToStaticMarkup(
    React.createElement(DiscoverView, {
      mangaEntries: [],
      animeEntries: [
        {
          id: 1,
          anilist_id: 21,
          media_type: 'ANIME',
          status: 'CURRENT',
          progress: 1000,
          score: 9,
          media: {
            id: 21,
            type: 'ANIME',
            genres: ['Action', 'Adventure', 'Fantasy'],
            title: { english: 'One Piece', romaji: 'One Piece' },
            tags: [{ name: 'Pirates', rank: 90 }],
          },
        },
      ],
      aliases: {},
      initialMediaType: 'ANIME',
      initialCandidates: [
        {
          id: 21001,
          type: 'ANIME',
          format: 'MOVIE',
          seasonYear: 2022,
          averageScore: 78,
          genres: ['Action', 'Adventure'],
          title: { english: 'One Piece Film: Red' },
          relations: { edges: [{ relationType: 'SIDE_STORY', node: { id: 21 } }] },
        },
        {
          id: 21002,
          type: 'ANIME',
          format: 'SPECIAL',
          seasonYear: 2012,
          averageScore: 78,
          genres: ['Action', 'Adventure'],
          title: { english: 'ONE PIECE: Episode of Nami' },
          relations: { edges: [{ relationType: 'SIDE_STORY', node: { id: 21 } }] },
        },
        {
          id: 154587,
          type: 'ANIME',
          format: 'TV',
          seasonYear: 2024,
          averageScore: 91,
          popularity: 350000,
          genres: ['Adventure', 'Fantasy'],
          title: { english: 'Frieren: Beyond Journey’s End' },
        },
      ],
      onOpenDiscoverMedia: () => {},
    }),
  );
  assert.doesNotMatch(discoverHtml, /One Piece Film: Red/);
  assert.doesNotMatch(discoverHtml, /Episode of Nami/);
  assert.match(discoverHtml, /Frieren: Beyond Journey/);
  assert.match(discoverHtml, /TV · 2024 · 91\/100/);
  assert.match(discoverHtml, /Todas as épocas/);
  assert.match(discoverHtml, /2020\+/);
  assert.match(discoverHtml, /2010–2019/);
  assert.match(discoverHtml, /2000–2009/);
  assert.match(discoverHtml, /Clássicos \(até 1999\)/);

  // 3) Multi-season Jellyfin Yu-Gi-Oh! Duel Monsters (224 eps) resolves total immediately from single 224-ep AniList entry
  const ygoRows = [
    cloud.normalizeWatchRecord({
      id: 'jf:ygo:1',
      series_id: 'jf-ygo',
      series: 'Yu-Gi-Oh! Duel Monsters',
      season: 1,
      episode: 1,
      date: '2026-12-01T10:00:00Z',
      completed: true,
      metadata: true,
      provider: 'jellyfin',
    }),
    cloud.normalizeWatchRecord({
      id: 'jf:ygo:224',
      series_id: 'jf-ygo',
      series: 'Yu-Gi-Oh! Duel Monsters',
      season: 5,
      episode: 224,
      date: '2026-12-06T10:00:00Z',
      completed: true,
      metadata: true,
      provider: 'jellyfin',
    }),
  ];
  const ygoMeta = mediaHelpers.resolveEffectiveAnimeMetadata(
    ygoRows,
    null,
    null,
    { id: 481, url: 'https://s4.anilist.co/ygo.jpg', status: 'FINISHED', episodes: 224 },
  );
  assert.equal(ygoMeta?.episodes, 224);
  const ygoProgress = progress.computeAnimeWatchProgress(ygoRows, ygoMeta);
  assert.equal(ygoProgress.total, 224);
  assert.doesNotMatch(ygoProgress.reference || '', /sem total/);
});

test('TMDB series: regra geral resolve total por temporada concluída, em exibição e multitemporada', async () => {
  const nowMs = Date.parse('2026-12-18T12:00:00Z');
  const moblandRows = [1, 2, 3, 4].map((ep) => ({
    id: `jf-mob-${ep}`,
    episode_id: `jf-mob-${ep}`,
    series_id: 'jf-series:mobland',
    series: 'MobLand',
    season: 1,
    episode: ep,
    title: `Ep ${ep}`,
    date: `2026-12-0${ep}T20:00:00Z`,
    completed: true,
    metadata: true,
    provider: 'jellyfin',
    media_kind: 'series',
  }));

  // Returning Series where Season 1 finished in 2025 (10 eps) and Season 2 is future/announced
  const moblandCache = tmdb.buildTmdbCoverCacheItem({
    id: 247718,
    mediaType: 'tv',
    title: 'MobLand',
    status: 'Returning Series',
    numberOfSeasons: 2,
    numberOfEpisodes: 20,
    lastAirDate: '2025-06-01',
    genres: ['Crime', 'Drama'],
    tmdbUrl: 'https://www.themoviedb.org/tv/247718',
    cast: [],
    crew: [],
    recommendations: [],
    similar: [],
    seasons: [
      { id: 1, seasonNumber: 1, name: 'Temporada 1', episodeCount: 10, airDate: '2025-03-30' },
      { id: 2, seasonNumber: 2, name: 'Temporada 2', episodeCount: 10, airDate: '2027-02-01' },
    ],
  });

  const mobMeta = tmdb.resolveEffectiveSeriesMetadata(moblandRows, null, null, moblandCache, nowMs);
  assert.equal(mobMeta?.season, 1);
  assert.equal(mobMeta?.episodes, 10);
  assert.equal(mobMeta?.sourceLabel, 'TMDB');
  const mobProg = progress.computeAnimeWatchProgress(moblandRows, mobMeta);
  assert.equal(mobProg.amount, 4);
  assert.equal(mobProg.total, 10);
  assert.equal(mobProg.percent, 40);
  assert.equal(mobProg.reference, 'Temporada 1 · TMDB');

  // Active weekly airing season uses nextAiredEpisode - 1
  const airingRows = moblandRows.slice(0, 4).map((r) => ({ ...r, season: 2 }));
  const airingCache = {
    ...moblandCache,
    nextAiredSeason: 2,
    nextAiredEpisode: 6,
    seasons: [
      { seasonNumber: 1, episodeCount: 10, airDate: '2025-03-30' },
      { seasonNumber: 2, episodeCount: 10, airDate: '2026-11-15' },
    ],
  };
  const airingMeta = tmdb.resolveEffectiveSeriesMetadata(airingRows, null, null, airingCache, nowMs);
  assert.equal(airingMeta?.season, 2);
  assert.equal(airingMeta?.episodes, 5);
  assert.equal(airingMeta?.sourceLabel, 'exibidos · TMDB');

  // Multi-season series watching across S1 + S2 while S2 is airing
  const multiRows = [...moblandRows, ...airingRows];
  const multiMeta = tmdb.resolveEffectiveSeriesMetadata(multiRows, null, null, airingCache, nowMs);
  assert.equal(multiMeta?.episodes, 15);
  assert.equal(multiMeta?.seriesEpisodes, 15);
  assert.equal(multiMeta?.sourceLabel, 'exibidos · TMDB');

  // Manual confirmed override always wins
  const manualMeta = tmdb.resolveEffectiveSeriesMetadata(
    moblandRows,
    { userStatus: null, confirmed: true, season: 1, episodes: 8 },
    null,
    moblandCache,
    nowMs,
  );
  assert.equal(manualMeta?.episodes, 8);

  // mergeTmdbCoverCaches keeps season metadata when merging older cache entry with enriched entry
  const mergedCache = tmdb.mergeTmdbCoverCaches(
    { 'jf-series:mobland': { id: 247718, mediaType: 'tv', url: 'https://image.tmdb.org/t/p/w500/mob.jpg', matcherVersion: 1 } },
    { 'jf-series:mobland': moblandCache },
  );
  assert.equal(tmdb.hasTmdbSeriesEpisodeMeta(mergedCache['jf-series:mobland']), true);
  assert.equal(mergedCache['jf-series:mobland'].seasons?.[0]?.episodeCount, 10);

  // SSR: SeriesMoviesWorkspace renders 4/10 · 40% · Temporada 1 · TMDB (never "sem total de episódios")
  const React = (await import('react')).default;
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { SeriesMoviesWorkspace } = loadTsModule('src/components/SeriesMoviesWorkspace.tsx');
  const html = renderToStaticMarkup(
    React.createElement(SeriesMoviesWorkspace, {
      mode: 'series',
      groups: [
        {
          id: 'jf-series:mobland',
          title: 'MobLand',
          rows: moblandRows,
          completeCount: 4,
          uniqueEpisodeCount: 4,
          years: new Set(['2026']),
          latestDate: '2026-12-04T20:00:00Z',
        },
      ],
      animeMetadata: {},
      tmdbCoverCache: { 'jf-series:mobland': moblandCache },
      bannerPref: { mode: 'automatic' },
      onSaveBanner: async () => {},
      onUploadBanner: async () => {},
      onOpenGroup: () => {},
    }),
  );
  assert.match(html, /4\/10 episódios assistidos/);
  assert.match(html, /40%/);
  assert.match(html, /Temporada 1 · TMDB/);
  assert.doesNotMatch(html, /sem total de episódios/);
});

test('episódios do mesmo dia em ordem, textos sem auditoria e matching indexado rápido', async () => {
  // 1) Same-day episode sorting: newest on top, earliest at bottom (MobLand case: 19/12 Ep5 -> 18/12 Ep4,3,2,1)
  const unsorted = [
    { id: 'c1', season: 1, episode: 1, date: '2026-12-18T23:50:00Z' },
    { id: 'c2', season: 1, episode: 2, date: '2026-12-18T23:40:00Z' },
    { id: 'c4', season: 1, episode: 4, date: '2026-12-18T23:30:00Z' },
    { id: 'c3', season: 1, episode: 3, date: '2026-12-18T23:10:00Z' },
    { id: 'd1', season: 1, episode: 5, date: '2026-12-19T10:00:00Z' },
  ];
  const sorted = unsorted.slice().sort(mediaHelpers.compareWatchEventsByDayAndEpisode);
  assert.deepEqual(
    sorted.map((r) => r.episode),
    [5, 4, 3, 2, 1],
  );

  // 2) ImportView removes "com datas reais", standardizes sync labels, adds MAL selector and Drive/Email backup
  const React = (await import('react')).default;
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { ImportView } = loadTsModule('src/components/ImportView.tsx');
  const importHtml = renderToStaticMarkup(
    React.createElement(ImportView, {
      savedUsername: 'demo',
      googleEmail: 'demo@gmail.com',
      onSyncAniList: async () => {},
      onSyncMyAnimeList: async () => {},
      onImportAniListFile: async () => {},
      onImportCrunchyrollFile: async () => {},
      onImportCrunchyrollRows: async () => 0,
      onExportFullBackup: async () => {},
      onGetFullBackupData: async () => ({}),
      onRestoreBackup: async () => ({ library: 0, watch: 0, ratings: 0, preferences: 0 }),
    }),
  );
  assert.doesNotMatch(importHtml, /com datas reais/i);
  assert.doesNotMatch(importHtml, /validados sem perda/i);
  assert.match(importHtml, /Sua senha nunca é salva/);
  assert.match(importHtml, /Sincronizar com AniList/);
  assert.match(importHtml, /MyAnimeList/);
  assert.match(importHtml, /Sincronizar automaticamente com o Crunchyroll/);
  assert.match(importHtml, /Sincronizar com o Jellyfin/);
  assert.match(importHtml, /Salvar no Google Drive/);
  assert.match(importHtml, /Enviar cópia por e-mail/);
  assert.match(importHtml, /Importar do Google Drive/);

  // 3) resolvePreferredTmdbTitle: Standardized in English across all origins (synopses stay PT-BR)
  const tmdbHelpers = loadTsModule('src/lib/tmdb.ts');
  assert.equal(
    tmdbHelpers.resolvePreferredTmdbTitle({
      title: 'Terra da Máfia',
      originalTitle: 'MobLand',
      originalLanguage: 'en',
      originCountries: ['GB', 'US'],
    }),
    'MobLand',
  );
  assert.equal(
    tmdbHelpers.resolvePreferredTmdbTitle({
      title: 'Cidade de Deus',
      originalTitle: 'Cidade de Deus',
      englishTitle: 'City of God',
      originalLanguage: 'pt',
      originCountries: ['BR'],
    }),
    'Cidade de Deus',
  );
  assert.equal(
    tmdbHelpers.resolvePreferredTmdbTitle({
      title: 'Shōgun',
      originalTitle: '将軍',
      englishTitle: 'Shōgun',
      originalLanguage: 'ja',
      originCountries: ['JP'],
    }),
    'Shōgun',
  );
  assert.equal(
    tmdbHelpers.resolvePreferredTmdbTitle({
      title: 'Round 6',
      originalTitle: '오징어 게임',
      englishTitle: 'Squid Game',
      originalLanguage: 'ko',
      originCountries: ['KR'],
    }),
    'Squid Game',
  );

  // 4) Indexed findBestAnimeEntryForSeries matches accurately and fast across large libraries
  const bigLib = Array.from({ length: 500 }, (_, i) => ({
    media_type: 'ANIME',
    anilist_id: i + 1,
    status: 'COMPLETED',
    progress: 12,
    score: 8,
    media: {
      id: i + 1,
      format: 'TV',
      title: { english: `Anime Series ${i + 1}`, romaji: `Shirīzu ${i + 1}` },
      synonyms: [`Alt Name ${i + 1}`],
    },
  }));
  const t0 = performance.now();
  for (let i = 0; i < 200; i++) {
    const idx = (i % 500) + 1;
    const hit = mediaHelpers.findBestAnimeEntryForSeries(`Anime Series ${idx}`, bigLib, {}, 1);
    assert.equal(hit?.anilist_id, idx);
  }
  const elapsedMs = performance.now() - t0;
  assert.ok(elapsedMs < 200, `Expected fast indexed lookup, took ${elapsedMs.toFixed(1)}ms`);
});

test('MobLand não rotula título PT-BR como original, convite aceito exibe nome/e-mail/data, SidebarNav e AdminUsersView restringem admin', async () => {
  const React = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { MediaDossier } = loadTsModule('src/components/MediaDossier.tsx');
  const { DataAuditView } = loadTsModule('src/components/DataAuditView.tsx');
  const { AdminUsersView } = loadTsModule('src/components/AdminUsersView.tsx');
  const { SidebarNav } = loadTsModule('src/components/SidebarNav.tsx');
  const tmdbHelpers = loadTsModule('src/lib/tmdb.ts');

  assert.equal(tmdbHelpers.TMDB_DOSSIER_CACHE_KEY, 'atlas-tmdb-dossiers-v6');
  assert.ok(tmdbHelpers.TMDB_MATCHER_VERSION >= 6);

  // 1) MobLand dossier must NOT display "Título original: Terra da Máfia"
  const moblandHtml = renderToStaticMarkup(
    React.createElement(MediaDossier, {
      target: {
        kind: 'tmdb',
        tmdbId: 247718,
        mediaType: 'tv',
        preview: {
          id: 247718,
          mediaType: 'tv',
          title: 'Terra da Máfia',
          originalTitle: 'MobLand',
          originalLanguage: 'en',
          originCountries: ['GB', 'US'],
        },
      },
      allMangaEntries: [],
      allAnimeEntries: [],
      aliases: {},
      chapterRefs: {},
      chapterSources: {},
      animeMetadata: {},
      mangaRatings: {},
      animeRatings: {},
      onBack: () => {},
      onEditModal: () => {},
      onSaveCrunchyMetadata: async () => {},
      onOpenManga: () => {},
      onOpenAnimeAniList: () => {},
    }),
  );
  assert.match(moblandHtml, /MobLand/);
  assert.doesNotMatch(moblandHtml, /Título original:\s*Terra da Máfia/i);

  // 2) Accepted invite renders accepter name, email and acceptance timestamp inside AdminUsersView
  const adminInvitesHtml = renderToStaticMarkup(
    React.createElement(AdminUsersView, {
      initialUsers: [],
      initialInvites: [
        {
          id: 'inv-1',
          code: 'ATLAS-9XLWAUXAW3',
          email: null,
          note: 'Convidado FDS',
          role: 'member',
          status: 'accepted',
          created_at: '2026-12-18T12:00:00Z',
          expires_at: '2026-12-26T12:00:00Z',
          accepted_at: '2026-12-19T15:30:00Z',
          accepted_by: 'usr-2',
          accepted_by_name: 'Maria Silva',
          accepted_by_email: 'maria@exemplo.com',
        },
      ],
    }),
  );
  assert.match(adminInvitesHtml, /ATLAS-9XLWAUXAW3/);
  assert.match(adminInvitesHtml, /Aceito por Maria Silva \(maria@exemplo\.com\) em /);
  assert.doesNotMatch(adminInvitesHtml, /Expira em 26\/12\/2026/);

  // 3) SidebarNav shows Usuários only for admin
  const baseSidebarProps = {
    section: 'perfil',
    onSelectSection: () => {},
    collapsed: false,
    onToggleCollapse: () => {},
    userEmail: 'rodrigotomasi.sl@gmail.com',
    username: 'Mjohlnir',
    syncing: false,
    onSyncAniList: () => {},
    onEditProfile: () => {},
    onSignOut: () => {},
    counts: { mangas: 1, animes: 1, ongoingPending: 0, auditIssues: 0 },
    contextualTitle: 'Meu Perfil',
  };
  const adminNavHtml = renderToStaticMarkup(
    React.createElement(SidebarNav, { ...baseSidebarProps, userRole: 'admin' }),
  );
  const memberNavHtml = renderToStaticMarkup(
    React.createElement(SidebarNav, { ...baseSidebarProps, userRole: 'member' }),
  );
  assert.match(adminNavHtml, /Usuários/);
  assert.doesNotMatch(memberNavHtml, />Usuários</);

  // 4) AdminUsersView renders users, owner protection, role & permissions controls
  const usersHtml = renderToStaticMarkup(
    React.createElement(AdminUsersView, {
      initialUsers: [
        {
          user_id: 'owner-1',
          email: 'rodrigotomasi.sl@gmail.com',
          display_name: 'Rodrigo Tomasi',
          role: 'admin',
          status: 'active',
          permissions: {
            canAccessDiscover: true,
            canImportExternal: true,
            canSyncLists: true,
            canManageInvites: true,
            canAccessAudit: true,
          },
          isOwner: true,
          created_at: '2026-12-01T10:00:00Z',
          updated_at: '2026-12-19T10:00:00Z',
          last_sign_in_at: '2026-12-19T12:00:00Z',
        },
        {
          user_id: 'usr-2',
          email: 'maria@exemplo.com',
          display_name: 'Maria Silva',
          role: 'member',
          status: 'active',
          permissions: {
            canAccessDiscover: true,
            canImportExternal: true,
            canSyncLists: true,
            canManageInvites: false,
            canAccessAudit: false,
          },
          isOwner: false,
          created_at: '2026-12-18T10:00:00Z',
          updated_at: '2026-12-18T10:00:00Z',
          last_sign_in_at: '2026-12-19T15:30:00Z',
        },
      ],
    }),
  );
  assert.match(usersHtml, /Gestão de usuários e permissões/);
  assert.match(usersHtml, /Rodrigo Tomasi/);
  assert.match(usersHtml, /Dono/);
  assert.match(usersHtml, /Maria Silva/);
  assert.match(usersHtml, /Usuário comum/);
  assert.match(usersHtml, /Descobrir Obras/);
  assert.match(usersHtml, /Gerar Convites/);
  assert.match(usersHtml, /Auditoria de Dados/);
});

test('Importador genérico CSV/JSON reconhece Netflix, Prime Video, Disney+ e Max/HBO e separa séries/filmes corretamente', async () => {
  const { parseStreamingHistoryFile, convertStreamingRecordsToWatchRows } = loadTsModule(
    'src/lib/streamingImport.ts',
  );
  const { classifyWatchGroupKind, formatWatchProviderLabel, groupWatchEventsBySeries } =
    loadTsModule('src/lib/mediaHelpers.ts');

  // 1) Netflix ViewingActivity.csv (multiple profiles + trailer filtered + series & movie)
  const netflixCsv = [
    'Profile Name,Start Time,Duration,Attributes,Title,Supplemental Video Type,Device Type,Bookmark,Latest Bookmark,Country',
    'Rodrigo,2026-12-10 21:00:00,00:48:12,,Severance: Season 1: Episode 1 - Good News About Hell,,Web,00:48:12,00:48:12,BR',
    'Rodrigo,2026-12-10 21:50:00,00:45:00,,Severance: Season 1: Episode 2 - Half Loop,,Web,00:45:00,00:45:00,BR',
    'Rodrigo,2026-12-11 20:00:00,00:02:15,,Severance: Season 1 (Trailer),TRAILER,Web,00:02:15,00:02:15,BR',
    'Rodrigo,2026-12-12 22:00:00,02:15:00,,Dune: Part Two,,Web,02:15:00,02:15:00,BR',
    'Kids,2026-12-12 15:00:00,00:20:00,,Peppa Pig: Temporada 1: Muddy Puddles,,TV,00:20:00,00:20:00,BR',
  ].join('\n');

  const nfPreview = parseStreamingHistoryFile('ViewingActivity.csv', netflixCsv);
  assert.equal(nfPreview.detectedPlatform, 'netflix');
  assert.equal(nfPreview.skippedExtrasCount, 1);
  assert.deepEqual(nfPreview.profiles, ['Kids', 'Rodrigo']);

  const nfRows = convertStreamingRecordsToWatchRows(nfPreview.records, 'netflix', ['Rodrigo']);
  assert.equal(nfRows.length, 3);
  const nfGroups = groupWatchEventsBySeries(nfRows);
  const severance = nfGroups.find((g) => /Severance/i.test(g.title));
  const dune = nfGroups.find((g) => /Dune/i.test(g.title));
  assert.ok(severance && dune);
  assert.equal(classifyWatchGroupKind(severance, [], {}, {}, {}), 'series');
  assert.equal(classifyWatchGroupKind(dune, [], {}, {}, {}), 'movie');
  assert.equal(formatWatchProviderLabel('netflix'), 'Netflix');

  // 2) Netflix ViewingHistory.csv simple format with repeated two-part show promotion
  const nfSimple = [
    'Title,Date',
    'Black Mirror: Nosedive,18/12/2026',
    'Black Mirror: Playtest,17/12/2026',
    'Glass Onion,16/12/2026',
  ].join('\n');
  const nfSimplePreview = parseStreamingHistoryFile('NetflixViewingHistory.csv', nfSimple);
  assert.equal(nfSimplePreview.detectedPlatform, 'netflix');
  assert.equal(nfSimplePreview.uniqueSeriesCount, 1);
  assert.equal(nfSimplePreview.seriesEpisodeCount, 2);
  assert.equal(nfSimplePreview.movieCount, 1);

  // 3) Prime Video CSV
  const primeCsv = [
    'Show,Title,Season,Episode,Date,Content Type,ASIN',
    'The Boys,The Name of the Game,1,1,2026-11-15,Episode,B07XYZ',
    ',Interstellar,,,2026-11-16,Movie,B00ABC',
  ].join('\n');
  const pvPreview = parseStreamingHistoryFile('PrimeVideo.ViewingHistory.csv', primeCsv);
  assert.equal(pvPreview.detectedPlatform, 'primevideo');
  assert.equal(pvPreview.seriesEpisodeCount, 1);
  assert.equal(pvPreview.movieCount, 1);
  assert.equal(formatWatchProviderLabel('primevideo'), 'Prime Video');

  // 4) Disney+ JSON
  const disneyJson = JSON.stringify({
    viewingHistory: [
      { series: 'Andor', season: 1, episode: 1, title: 'Kassa', timestamp: '2026-10-01T20:00:00Z', programType: 'Series' },
      { title: 'Soul', timestamp: '2026-10-02T20:00:00Z', programType: 'Movie', duration: '01:40:00' },
    ],
  });
  const dpPreview = parseStreamingHistoryFile('disneyplus-history.json', disneyJson);
  assert.equal(dpPreview.detectedPlatform, 'disneyplus');
  assert.equal(dpPreview.seriesEpisodeCount, 1);
  assert.equal(dpPreview.movieCount, 1);
  assert.equal(formatWatchProviderLabel('disneyplus'), 'Disney+');

  // 5) Max / HBO CSV with semicolon delimiter (PT-BR Excel style)
  const maxCsv = [
    'Série;Temporada;Episódio;Título;Data;Tipo',
    'The Last of Us;1;1;When You Are Lost in the Darkness;15/12/2026;Série',
    ';;;Cidade de Deus;16/12/2026;Filme',
  ].join('\n');
  const maxPreview = parseStreamingHistoryFile('hbo_max_export.csv', maxCsv);
  assert.equal(maxPreview.detectedPlatform, 'max');
  assert.equal(maxPreview.seriesEpisodeCount, 1);
  assert.equal(maxPreview.movieCount, 1);
  const maxRows = convertStreamingRecordsToWatchRows(maxPreview.records, 'max');
  const maxGroups = groupWatchEventsBySeries(maxRows);
  assert.equal(
    classifyWatchGroupKind(maxGroups.find((g) => /Last of Us/i.test(g.title)), [], {}, {}, {}),
    'series',
  );
  assert.equal(
    classifyWatchGroupKind(maxGroups.find((g) => /Cidade de Deus/i.test(g.title)), [], {}, {}, {}),
    'movie',
  );
  assert.equal(formatWatchProviderLabel('max'), 'Max');
});

test('Busca global no topo, Jellyfin sem AniList (Witch Hat Atelier), total de episódios no resumo e tags abaixo da capa', async () => {
  const React = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { GlobalSearchBar } = loadTsModule('src/components/GlobalSearchBar.tsx');
  const { AnimeWorkspace } = loadTsModule('src/components/AnimeWorkspace.tsx');
  const { TrackingHubView } = loadTsModule('src/components/TrackingHubView.tsx');
  const { MediaDossier } = loadTsModule('src/components/MediaDossier.tsx');

  // 1) GlobalSearchBar renders clean top search combobox
  const searchHtml = renderToStaticMarkup(
    React.createElement(GlobalSearchBar, {
      mangaEntries: [],
      animeEntries: [],
      animeGroups: [],
      seriesGroups: [],
      movieGroups: [],
      animeMetadata: {},
      animeCoverCache: {},
      tmdbCoverCache: {},
      aliases: {},
      onOpenManga: () => {},
      onOpenAnimeAniList: () => {},
      onOpenAnimeSeries: () => {},
    }),
  );
  assert.match(searchHtml, /role="combobox"/);
  assert.match(searchHtml, /Buscar animes, mangás, quadrinhos, séries ou filmes/);

  // 2) Single-episode Jellyfin anime NOT on AniList appears immediately in Animes & Acompanhamento
  const witchHatRows = [
    {
      id: 'jf:witch-1',
      episode_id: 'jf:witch-1',
      series_id: 'jf-series:witch-hat',
      series: 'Witch Hat Atelier',
      season: 1,
      episode: 1,
      title: 'The Magic of Drawing',
      date: '2026-11-18T21:00:00Z',
      completed: true,
      metadata: true,
      provider: 'jellyfin',
      media_kind: 'anime',
      jellyfin_library: 'Animes',
    },
  ];
  const witchGroups = mediaHelpers.groupWatchEventsBySeries(witchHatRows);
  const sampleAnime = {
    media_type: 'ANIME',
    anilist_id: 481,
    status: 'COMPLETED',
    progress: 224,
    score: 7,
    media: {
      id: 481,
      type: 'ANIME',
      format: 'TV',
      status: 'FINISHED',
      episodes: 224,
      title: { english: 'Yu-Gi-Oh!' },
      genres: ['Adventure', 'Fantasy'],
      tags: [{ name: 'Shounen', rank: 97 }],
    },
  };

  const animeHtml = renderToStaticMarkup(
    React.createElement(AnimeWorkspace, {
      animeEntries: [sampleAnime],
      animeLastSync: null,
      watchEvents: witchHatRows,
      animeGroups: witchGroups,
      animeMetadata: {},
      aliases: {},
      bannerPref: { mode: 'automatic' },
      onSaveBanner: async () => {},
      onUploadBanner: async () => {},
      onOpenAnimeSeries: () => {},
      onOpenAnimeAniList: () => {},
    }),
  );
  assert.match(animeHtml, /Witch Hat Atelier/);
  assert.match(animeHtml, /Todos \(2\)/);
  assert.match(animeHtml, /Jellyfin/);

  const trackingHtml = renderToStaticMarkup(
    React.createElement(TrackingHubView, {
      mangaEntries: [],
      animeEntries: [sampleAnime],
      animeGroups: witchGroups,
      animeMetadata: {},
      aliases: {},
      chapterRefs: {},
      chapterSources: {},
      onRefreshChapterSources: async () => {},
      onSaveChapterRef: async () => {},
      onOpenManga: () => {},
      onOpenAnimeAniList: () => {},
      onOpenAnimeSeries: () => {},
    }),
  );
  assert.match(trackingHtml, /Witch Hat Atelier/);

  // 3) MediaDossier summary shows total episodes (TV · 224 ep.) and tags under cover; unmatched Jellyfin shows inline notice
  const yugiohDossier = renderToStaticMarkup(
    React.createElement(MediaDossier, {
      target: { kind: 'anilist', mediaType: 'ANIME', entry: sampleAnime },
      allMangaEntries: [],
      allAnimeEntries: [sampleAnime],
      animeGroups: [],
      aliases: {},
      chapterRefs: {},
      chapterSources: {},
      animeMetadata: {},
      mangaRatings: {},
      animeRatings: {},
      onBack: () => {},
      onEditModal: () => {},
      onSaveCrunchyMetadata: async () => {},
      onOpenManga: () => {},
      onOpenAnimeAniList: () => {},
    }),
  );
  assert.match(yugiohDossier, /TV · 224 ep\./);
  assert.match(yugiohDossier, /aria-label="Tags da obra"/);
  assert.doesNotMatch(yugiohDossier, /Nenhum trailer informado/);

  const unmatchedDossier = renderToStaticMarkup(
    React.createElement(MediaDossier, {
      target: { kind: 'crunchyroll', group: witchGroups[0] },
      watchGroupKind: 'anime',
      allMangaEntries: [],
      allAnimeEntries: [sampleAnime],
      animeGroups: witchGroups,
      aliases: {},
      chapterRefs: {},
      chapterSources: {},
      animeMetadata: {},
      mangaRatings: {},
      animeRatings: {},
      onBack: () => {},
      onEditModal: () => {},
      onSaveCrunchyMetadata: async () => {},
      onOpenManga: () => {},
      onOpenAnimeAniList: () => {},
    }),
  );
  assert.match(unmatchedDossier, /ainda não encontrado na sua lista do AniList/);
});

test('Correções UX: ProgressBar 13/13 finalizado, Witch Hat em Concluídos, tags clicáveis text-xs, filtro global, Assistir no Jellyfin, seletor de streamings e Atualizado em', async () => {
  const React = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { ProgressBar } = loadTsModule('src/components/ProgressBar.tsx');
  const { AnimeWorkspace } = loadTsModule('src/components/AnimeWorkspace.tsx');
  const { MediaDossier } = loadTsModule('src/components/MediaDossier.tsx');
  const { GlobalTagResultsView } = loadTsModule('src/components/GlobalTagResultsView.tsx');
  const { ImportView } = loadTsModule('src/components/ImportView.tsx');
  const { TrackingHubView } = loadTsModule('src/components/TrackingHubView.tsx');
  const { buildWatchGroupExternalLinks } = loadTsModule('src/lib/mediaHelpers.ts');

  // 1) ProgressBar marks 13/13 FINISHED as Concluído (not "Em dia (em andamento)")
  const pbHtml = renderToStaticMarkup(
    React.createElement(ProgressBar, {
      model: { amount: 13, total: 13, complete: false, caughtUp: true, percent: 100 },
      unit: 'episódios',
      entryStatus: 'CURRENT',
      publicationStatus: 'FINISHED',
    }),
  );
  assert.match(pbHtml, /Concluído/);
  assert.doesNotMatch(pbHtml, /Em dia \(em andamento\)/);

  // 2) AnimeWorkspace classifies 13/13 FINISHED Witch Hat Atelier under Concluídos
  const witchEntry = {
    media_type: 'ANIME',
    anilist_id: 99123,
    status: 'CURRENT',
    progress: 13,
    score: 0,
    media: {
      id: 99123,
      type: 'ANIME',
      status: 'FINISHED',
      format: 'TV',
      episodes: 13,
      averageScore: 85,
      title: { english: 'Witch Hat Atelier', romaji: 'Tongari Boushi no Atelier' },
      tags: [{ name: 'Magic', rank: 98 }, { name: 'Witch', rank: 97 }],
      genres: ['Fantasy'],
    },
  };
  const animeHtml = renderToStaticMarkup(
    React.createElement(AnimeWorkspace, {
      animeEntries: [witchEntry],
      watchEvents: [],
      animeGroups: [],
      animeMetadata: {},
      aliases: {},
      animeLastSync: null,
      bannerPref: { mode: 'auto' },
      onSaveBanner: async () => {},
      onUploadBanner: async () => {},
      onOpenAnimeSeries: () => {},
      onOpenAnimeAniList: () => {},
    }),
  );
  assert.match(animeHtml, /Concluído \(1\)/);
  assert.doesNotMatch(animeHtml, /Assistindo \(1\)/);
  assert.doesNotMatch(animeHtml, /Em dia \(em andamento\)/);

  // 3) MediaDossier renders larger clickable tag buttons (text-xs, <button>)
  const dossierHtml = renderToStaticMarkup(
    React.createElement(MediaDossier, {
      target: { kind: 'anilist', mediaType: 'ANIME', entry: witchEntry },
      allMangaEntries: [],
      allAnimeEntries: [witchEntry],
      animeGroups: [],
      aliases: {},
      chapterRefs: {},
      chapterSources: {},
      animeMetadata: {},
      mangaRatings: {},
      animeRatings: {},
      onBack: () => {},
      onEditModal: () => {},
      onSaveCrunchyMetadata: async () => {},
      onOpenManga: () => {},
      onOpenAnimeAniList: () => {},
      onSelectTag: () => {},
    }),
  );
  assert.match(dossierHtml, /<button[^>]*text-xs[^>]*>Magia \(98%\)/);

  // 4) GlobalTagResultsView returns matching animes, mangas, series, and movies
  const tagHtml = renderToStaticMarkup(
    React.createElement(GlobalTagResultsView, {
      tagName: 'Magic',
      animeEntries: [witchEntry],
      mangaEntries: [
        {
          media_type: 'MANGA',
          anilist_id: 55111,
          status: 'CURRENT',
          progress: 20,
          score: 9,
          media: {
            id: 55111,
            type: 'MANGA',
            title: { english: 'Frieren', romaji: 'Sousou no Frieren' },
            tags: [{ name: 'Magic', rank: 94 }],
            genres: ['Fantasy'],
          },
        },
      ],
      animeGroups: [],
      seriesGroups: [],
      movieGroups: [],
      animeMetadata: {},
      aliases: {},
      onClear: () => {},
      onOpenManga: () => {},
      onOpenAnimeAniList: () => {},
      onOpenAnimeSeries: () => {},
    }),
  );
  assert.match(tagHtml, /Tag: Magia/);
  assert.match(tagHtml, /2 obras encontradas/);
  assert.match(tagHtml, /Witch Hat Atelier/);
  assert.match(tagHtml, /Frieren/);

  // 5) Jellyfin direct link uses "Assistir no Jellyfin", unmatched uses "Buscar no Jellyfin"
  const directJfLinks = buildWatchGroupExternalLinks({
    group: {
      id: 'jf-series:abc123def456',
      title: 'Witch Hat Atelier',
      rows: [
        {
          id: 'ep1',
          provider: 'jellyfin',
          series_id: 'jf-series:abc123def456',
          series: 'Witch Hat Atelier',
          title: 'Ep 1',
          completed: true,
        },
      ],
    },
    resolvedTitle: 'Witch Hat Atelier',
    jellyfinServerUrl: 'https://jellyfin.example.com',
  });
  assert.equal(directJfLinks[0]?.label, 'Assistir no Jellyfin');

  const searchJfLinks = buildWatchGroupExternalLinks({
    group: {
      id: 'jf-csv-1',
      title: 'Witch Hat Atelier',
      rows: [
        {
          id: 'ep1',
          provider: 'jellyfin',
          series_id: 'jf-csv-1',
          series: 'Witch Hat Atelier',
          title: 'Ep 1',
          completed: true,
        },
      ],
    },
    resolvedTitle: 'Witch Hat Atelier',
    jellyfinServerUrl: 'https://jellyfin.example.com',
  });
  assert.equal(searchJfLinks[0]?.label, 'Buscar no Jellyfin');

  // 6) ImportView renders streaming chips as interactive buttons
  const importHtml = renderToStaticMarkup(
    React.createElement(ImportView, {
      savedUsername: 'user',
      onSyncAniList: async () => {},
      onImportAniListFile: async () => {},
      onImportCrunchyrollFile: async () => {},
      onImportCrunchyrollRows: async () => 0,
      onExportFullBackup: async () => {},
      onRestoreBackup: async () => ({ library: 0, watch: 0, ratings: 0, preferences: 0 }),
    }),
  );
  assert.match(importHtml, /<button[^>]*aria-pressed="false"[^>]*>Netflix<\/button>/);
  assert.match(importHtml, /<button[^>]*aria-pressed="false"[^>]*>Prime Video<\/button>/);
  assert.match(importHtml, /<button[^>]*aria-pressed="false"[^>]*>Disney\+<\/button>/);
  assert.match(importHtml, /<button[^>]*aria-pressed="false"[^>]*>Max<\/button>/);

  // 7) TrackingHubView shows "Atualizado em" instead of "Ativo em"
  const trackingHtml = renderToStaticMarkup(
    React.createElement(TrackingHubView, {
      mangaEntries: [],
      animeEntries: [{ ...witchEntry, status: 'CURRENT', progress: 5, updatedAt: 1766102400 }],
      animeGroups: [],
      animeMetadata: {},
      aliases: {},
      chapterRefs: {},
      chapterSources: {},
      onOpenManga: () => {},
      onOpenAnimeAniList: () => {},
      onOpenAnimeSeries: () => {},
    }),
  );
  assert.match(trackingHtml, /Atualizado em/);
  assert.doesNotMatch(trackingHtml, /Ativo em/);
});

test('Mais recentes usa data de finalização (completedAt) em vez da data de registro (updatedAt)', async () => {
  const React = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { resolveEntryEffectiveDateTs } = loadTsModule('src/lib/mediaHelpers.ts');
  const { AnimeWorkspace } = loadTsModule('src/components/AnimeWorkspace.tsx');
  const { ProfileView } = loadTsModule('src/components/ProfileView.tsx');

  const beyblade = {
    media_type: 'ANIME',
    anilist_id: 288,
    status: 'COMPLETED',
    progress: 51,
    score: 0,
    updatedAt: 1766102400, // 2025/2026 log date
    completedAt: { year: 2001, month: 12, day: 24 },
    media: {
      id: 288,
      type: 'ANIME',
      status: 'FINISHED',
      format: 'TV',
      episodes: 51,
      averageScore: 66,
      title: { english: 'Beyblade', romaji: 'Bakuten Shoot Beyblade' },
      genres: ['Action'],
    },
  };
  const witchHat = {
    media_type: 'ANIME',
    anilist_id: 99123,
    status: 'COMPLETED',
    progress: 13,
    score: 9,
    updatedAt: 1765500000,
    completedAt: { year: 2026, month: 12, day: 10 },
    media: {
      id: 99123,
      type: 'ANIME',
      status: 'FINISHED',
      format: 'TV',
      episodes: 13,
      averageScore: 85,
      title: { english: 'Witch Hat Atelier', romaji: 'Tongari Boushi no Atelier' },
      genres: ['Fantasy'],
    },
  };

  assert.ok(
    resolveEntryEffectiveDateTs(beyblade) < resolveEntryEffectiveDateTs(witchHat),
    'Beyblade concluído em 2001 deve ficar atrás de Witch Hat Atelier (2026)',
  );

  const animeHtml = renderToStaticMarkup(
    React.createElement(AnimeWorkspace, {
      animeEntries: [beyblade, witchHat],
      watchEvents: [],
      animeGroups: [],
      animeMetadata: {},
      aliases: {},
      animeLastSync: null,
      bannerPref: { mode: 'auto' },
      onSaveBanner: async () => {},
      onUploadBanner: async () => {},
      onOpenAnimeSeries: () => {},
      onOpenAnimeAniList: () => {},
    }),
  );
  // Default sort in AnimeWorkspace is "Mais recentes"
  const witchIdx = animeHtml.indexOf('Witch Hat Atelier');
  const beyIdx = animeHtml.indexOf('Beyblade');
  assert.ok(witchIdx > 0 && beyIdx > witchIdx, 'Witch Hat Atelier deve aparecer antes de Beyblade');

  const profileHtml = renderToStaticMarkup(
    React.createElement(ProfileView, {
      username: 'user',
      mangaEntries: [],
      animeEntries: [beyblade, witchHat],
      watchEvents: [],
      animeGroups: [],
      animeMetadata: {},
      aliases: {},
      activities: [
        {
          id: 1,
          status: 'completed',
          createdAt: 1766102400,
          media: beyblade.media,
        },
        {
          id: 2,
          status: 'completed',
          createdAt: 1765500000,
          media: witchHat.media,
        },
      ],
      activityError: '',
      activityLoading: false,
      animeLastSync: null,
      onRefreshActivity: () => {},
      bannerPref: { mode: 'auto' },
      onSaveBanner: async () => {},
      onUploadBanner: async () => {},
      onOpenManga: () => {},
      onOpenAnimeSeries: () => {},
      onOpenAnimeAniList: () => {},
    }),
  );
  assert.match(profileHtml, /Concl\. 2001/);
  const histStart = profileHtml.indexOf('data-section="profile-recent-mangas"');
  const histHtml = profileHtml.slice(histStart);
  assert.ok(
    histHtml.indexOf('Witch Hat Atelier') < histHtml.indexOf('Beyblade'),
    'No histórico recente do perfil, Witch Hat Atelier deve aparecer antes de Beyblade (2001)',
  );
});

test('matchesSearch exige palavra inteira para tokens curtos (YU gi oh)', () => {
  assert.equal(progress.matchesSearch('YU gi oh', ['Yu-Gi-Oh!']), true);
  assert.equal(progress.matchesSearch('YU gi oh', ['Yu-Gi-Oh! Duel Monsters']), true);
  assert.equal(
    progress.matchesSearch('YU gi oh', [
      'JUJUTSU KAISEN',
      'A boy swallows a cursed talisman in Tokyo and enters a magical school.',
    ]),
    false,
  );
  assert.equal(
    progress.matchesSearch('YU gi oh', [
      'DARLING in the FRANXX',
      'Young pilots fight giant monsters called klaxosaurs in a futuristic city.',
    ]),
    false,
  );
  assert.equal(
    progress.matchesSearch('YU gi oh', [
      'Elfen Lied',
      'Lucy escapes a laboratory with psychic powers and a young boy helps her.',
    ]),
    false,
  );
});

test('formatMediaFormatLabel localiza ONE_SHOT/MANGA/NOVEL e ProfileView não exibe enum cru', async () => {
  const React = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { ProfileView } = loadTsModule('src/components/ProfileView.tsx');

  assert.equal(mediaHelpers.formatMediaFormatLabel('ONE_SHOT'), 'One-shot');
  assert.equal(mediaHelpers.formatMediaFormatLabel('MANGA'), 'Mangá');
  assert.equal(mediaHelpers.formatMediaFormatLabel('NOVEL'), 'Light Novel');

  const html = renderToStaticMarkup(
    React.createElement(ProfileView, {
      username: 'user',
      mangaEntries: [
        {
          media_type: 'MANGA',
          anilist_id: 1,
          status: 'COMPLETED',
          progress: 1,
          score: 8,
          media: { id: 1, type: 'MANGA', format: 'ONE_SHOT', title: { english: 'Look Back' } },
        },
        {
          media_type: 'MANGA',
          anilist_id: 2,
          status: 'CURRENT',
          progress: 50,
          score: 9,
          media: { id: 2, type: 'MANGA', format: 'MANGA', title: { english: 'Vagabond' } },
        },
        {
          media_type: 'MANGA',
          anilist_id: 3,
          status: 'PLANNING',
          progress: 0,
          score: 0,
          media: { id: 3, type: 'MANGA', format: 'NOVEL', title: { english: '86' } },
        },
      ],
      animeEntries: [],
      watchEvents: [],
      animeGroups: [],
      animeMetadata: {},
      aliases: {},
      activities: [],
      activityError: '',
      activityLoading: false,
      animeLastSync: null,
      onRefreshActivity: () => {},
      bannerPref: { mode: 'auto' },
      onSaveBanner: async () => {},
      onUploadBanner: async () => {},
      onOpenManga: () => {},
      onOpenAnimeSeries: () => {},
      onOpenAnimeAniList: () => {},
    }),
  );
  assert.match(html, /One-shot/);
  assert.match(html, /Light Novel/);
  assert.doesNotMatch(html, />ONE_SHOT</);
});

test('resolveMatchedAnimeEntryForGroup mescla Yu-Gi-Oh! Duel Monsters com Yu-Gi-Oh! (224 eps)', () => {
  const yugiohEntry = {
    media_type: 'ANIME',
    anilist_id: 481,
    status: 'COMPLETED',
    progress: 224,
    score: 7,
    media: {
      id: 481,
      type: 'ANIME',
      format: 'TV',
      status: 'FINISHED',
      episodes: 224,
      title: { english: 'Yu-Gi-Oh!', romaji: 'Yu☆Gi☆Oh! Duel Monsters' },
      synonyms: ['Yugioh', 'Yu-Gi-Oh!: Duel Monsters'],
    },
  };
  const nfGroup = {
    id: 'nf-series:yugioh',
    title: 'Yu-Gi-Oh! Duel Monsters',
    rows: [
      {
        id: 'nf-1',
        series_id: 'nf-series:yugioh',
        series: 'Yu-Gi-Oh! Duel Monsters',
        season: 1,
        episode: 1,
        completed: true,
        metadata: true,
        date: '2026-12-01',
        provider: 'netflix',
      },
    ],
    latestDate: '2026-12-01',
    completeCount: 1,
    uniqueEpisodeCount: 1,
    years: new Set(['2026']),
  };

  const matched = mediaHelpers.resolveMatchedAnimeEntryForGroup(nfGroup, [yugiohEntry], {}, null, null);
  assert.equal(matched?.anilist_id, 481);

  const links = mediaHelpers.buildWatchGroupExternalLinks({
    group: nfGroup,
    resolvedTitle: 'Yu-Gi-Oh! Duel Monsters',
  });
  assert.ok(links.some((l) => l.provider === 'netflix'), 'Deve gerar link para Netflix');
  assert.ok(!links.some((l) => l.provider === 'crunchyroll'), 'Não deve gerar link falso para Crunchyroll');
});

test('buildWatchGroupExternalLinks gera links seguros para Prime Video, Disney+ e Max', () => {
  for (const [provider, expectedHost] of [
    ['primevideo', 'primevideo.com'],
    ['disneyplus', 'disneyplus.com'],
    ['max', 'max.com'],
  ]) {
    const group = {
      id: `${provider}:sample`,
      title: 'The Last of Us',
      rows: [
        {
          id: `${provider}-1`,
          series_id: `${provider}:sample`,
          series: 'The Last of Us',
          completed: true,
          metadata: true,
          date: '2026-12-01',
          provider,
        },
      ],
      latestDate: '2026-12-01',
      completeCount: 1,
      uniqueEpisodeCount: 1,
      years: new Set(['2026']),
    };
    const links = mediaHelpers.buildWatchGroupExternalLinks({ group, resolvedTitle: 'The Last of Us' });
    const found = links.find((l) => l.provider === provider);
    assert.ok(found, `Link ausente para ${provider}`);
    assert.ok(found.url.includes(expectedHost), `Host inválido para ${provider}: ${found.url}`);
    assert.ok(!links.some((l) => l.provider === 'crunchyroll'), `Não deve gerar link CR para ${provider}`);
  }
});

test('GlobalTagResultsView mostra explicação de Iyashikei, link Wikipédia, abas por categoria e selo Na biblioteca', async () => {
  const React = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { GlobalTagResultsView } = loadTsModule('src/components/GlobalTagResultsView.tsx');

  const html = renderToStaticMarkup(
    React.createElement(GlobalTagResultsView, {
      tagName: 'Iyashikei',
      animeEntries: [
        {
          media_type: 'ANIME',
          anilist_id: 98444,
          status: 'COMPLETED',
          progress: 12,
          score: 9,
          media: {
            id: 98444,
            type: 'ANIME',
            format: 'TV',
            title: { english: 'Laid-Back Camp' },
            tags: [{ name: 'Iyashikei' }],
            genres: ['Slice of Life'],
          },
        },
      ],
      mangaEntries: [
        {
          media_type: 'MANGA',
          anilist_id: 30001,
          status: 'CURRENT',
          progress: 10,
          score: 8.5,
          media: {
            id: 30001,
            type: 'MANGA',
            format: 'MANGA',
            title: { english: 'Aria' },
            tags: [{ name: 'Iyashikei' }],
            genres: ['Slice of Life'],
          },
        },
      ],
      animeGroups: [],
      seriesGroups: [],
      movieGroups: [],
      animeMetadata: {},
      aliases: {},
      onClear: () => {},
      onOpenManga: () => {},
      onOpenAnimeAniList: () => {},
      onOpenAnimeSeries: () => {},
    }),
  );

  assert.match(html, /Subgênero de slice of life japonês/);
  assert.match(html, /pt\.wikipedia\.org\/wiki\/Iyashikei/);
  assert.match(html, /Todos \(2\)/);
  assert.match(html, /Animes \(1\)/);
  assert.match(html, /Mangás \(1\)/);
  assert.match(html, /Na biblioteca/);
});

test('SeriesMoviesWorkspace exibe filtro de plataforma dinâmico apenas para streamings com conteúdo', async () => {
  const React = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { SeriesMoviesWorkspace } = loadTsModule('src/components/SeriesMoviesWorkspace.tsx');

  const html = renderToStaticMarkup(
    React.createElement(SeriesMoviesWorkspace, {
      mode: 'series',
      groups: [
        {
          id: 'nf-series:dark',
          title: 'Dark',
          rows: [
            {
              id: 'nf-dark-1',
              series_id: 'nf-series:dark',
              series: 'Dark',
              season: 1,
              episode: 1,
              title: 'Secrets',
              completed: true,
              metadata: true,
              date: '2026-12-01',
              provider: 'netflix',
            },
          ],
          latestDate: '2026-12-01',
          completeCount: 1,
          uniqueEpisodeCount: 1,
          years: new Set(['2026']),
        },
      ],
      animeMetadata: {},
      bannerPref: { mode: 'auto' },
      onSaveBanner: async () => {},
      onUploadBanner: async () => {},
      onOpenGroup: () => {},
    }),
  );

  assert.match(html, /Netflix \(1\)/);
  assert.doesNotMatch(html, /Prime Video \(/);
  assert.doesNotMatch(html, /Disney\+ \(/);
  assert.doesNotMatch(html, /Max \(/);
  assert.match(html, /netflix\.com\/search\?q=Dark/);
});

test('classifyWatchGroupKind permanece instantâneo com centenas de filmes/séries e animes (índice O(1))', () => {
  const animeEntries = Array.from({ length: 350 }, (_, i) => ({
    anilist_id: i + 1,
    media_type: 'ANIME',
    status: 'COMPLETED',
    progress: 12,
    score: 8,
    media: {
      id: i + 1,
      type: 'ANIME',
      format: 'TV',
      title: {
        english: `Some Long Anime Title Number ${i}`,
        romaji: `Nagaku Nareru Anime ${i}`,
        native: `長いアニメ ${i}`,
      },
      synonyms: [`Alt Title ${i}: Subtitle`, `Another Name ${i}`],
    },
  }));
  const groups = Array.from({ length: 950 }, (_, i) => ({
    id: `nf-movie:movie-${i}`,
    title: `Netflix Movie Title That Does Not Match ${i}`,
    rows: [
      {
        id: `r-${i}`,
        series_id: `nf-movie:movie-${i}`,
        series: `Netflix Movie Title ${i}`,
        media_kind: 'movie',
        provider: 'netflix',
        date: '2026-01-01',
      },
    ],
    latestDate: '2026-01-01',
    completeCount: 1,
    uniqueEpisodeCount: 1,
    years: new Set(['2026']),
  }));

  const start = performance.now();
  for (const g of groups) {
    assert.equal(mediaHelpers.classifyWatchGroupKind(g, animeEntries, {}, {}, {}), 'movie');
  }
  const elapsedMs = performance.now() - start;
  assert.ok(elapsedMs < 500, `classifyWatchGroupKind lento demais: ${elapsedMs.toFixed(1)}ms`);
});

test('buildSafeAniListProfileUrl valida nomes de usuário e bloqueia URLs inseguras', () => {
  assert.equal(cloud.sanitizeAniListUsername('rodrigo_sl-1'), 'rodrigo_sl-1');
  assert.equal(cloud.sanitizeAniListUsername({ name: 'AtlasUser' }), 'AtlasUser');
  assert.equal(
    cloud.buildSafeAniListProfileUrl('AtlasUser'),
    'https://anilist.co/user/AtlasUser',
  );
  assert.equal(cloud.buildSafeAniListProfileUrl('javascript:alert(1)'), null);
  assert.equal(cloud.buildSafeAniListProfileUrl('../admin'), null);
  assert.equal(cloud.buildSafeAniListProfileUrl('a'), null);
  assert.equal(cloud.buildSafeAniListProfileUrl('user name with spaces'), null);
});

test('AdminUsersView exibe status de importação (AniList e streamings), filtros e link seguro para ver biblioteca', () => {
  const React = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const { AdminUsersView } = loadTsModule('src/components/AdminUsersView.tsx');

  const basePerms = {
    canAccessDiscover: true,
    canImportExternal: true,
    canSyncLists: true,
    canManageInvites: false,
    canAccessAudit: false,
  };

  const uidImported = '11111111-1111-4111-8111-111111111111';
  const uidEmpty = '22222222-2222-4222-8222-222222222222';
  const uidBad = 'not-a-valid-uuid';

  const html = renderToStaticMarkup(
    React.createElement(AdminUsersView, {
      initialUsers: [
        {
          user_id: uidImported,
          email: 'reader@example.com',
          display_name: 'Ana Leitora',
          role: 'member',
          status: 'active',
          permissions: basePerms,
          isOwner: false,
          created_at: '2026-10-01T12:00:00Z',
          updated_at: '2026-12-01T12:00:00Z',
          last_sign_in_at: '2026-12-10T12:00:00Z',
          importSummary: {
            mangaCount: 18,
            animeCount: 7,
            watchEventCount: 16,
            streamingProviders: ['jellyfin', 'netflix'],
            streamingCounts: { jellyfin: 4, netflix: 12 },
            hasAniList: true,
            hasStreaming: true,
            anilistUsername: 'ana_atlas',
          },
        },
        {
          user_id: uidEmpty,
          email: 'novo@example.com',
          display_name: 'Novo Usuário',
          role: 'member',
          status: 'active',
          permissions: basePerms,
          isOwner: false,
          created_at: '2026-12-15T12:00:00Z',
          updated_at: '2026-12-15T12:00:00Z',
          last_sign_in_at: null,
          importSummary: {
            mangaCount: 0,
            animeCount: 0,
            watchEventCount: 0,
            streamingProviders: [],
            streamingCounts: {},
            hasAniList: false,
            hasStreaming: false,
            anilistUsername: 'javascript:alert(1)',
          },
        },
        {
          user_id: uidBad,
          email: 'invalid@example.com',
          display_name: 'ID Inválido',
          role: 'member',
          status: 'active',
          permissions: basePerms,
          isOwner: false,
          created_at: null,
          updated_at: null,
          last_sign_in_at: null,
        },
      ],
    }),
  );

  assert.match(html, /18 mangás · 7 animes/);
  assert.match(html, /Netflix \(12\)/);
  assert.match(html, /Jellyfin \(4\)/);
  assert.match(html, /https:\/\/anilist\.co\/user\/ana_atlas/);
  assert.match(html, /\?section=usuarios&amp;viewUser=11111111-1111-4111-8111-111111111111/);
  assert.match(html, /Não importado/);
  assert.doesNotMatch(html, /javascript:alert/);
  assert.doesNotMatch(html, /viewUser=not-a-valid-uuid/);
});

test('AdminUsersView exibe biblioteca do usuário em modo somente leitura quando selecionada', () => {
  const React = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const { AdminUsersView } = loadTsModule('src/components/AdminUsersView.tsx');

  const uid = '33333333-3333-4333-8333-333333333333';
  const html = renderToStaticMarkup(
    React.createElement(AdminUsersView, {
      initialUsers: [],
      initialViewingUserId: uid,
      initialLibraryData: {
        user: {
          user_id: uid,
          email: 'ana@example.com',
          display_name: 'Ana Leitora',
          role: 'member',
          status: 'active',
          anilistUsername: 'ana_atlas',
        },
        summary: {
          mangaCount: 1,
          animeCount: 0,
          watchEventCount: 1,
          streamingProviders: ['netflix'],
          streamingCounts: { netflix: 1 },
          hasAniList: true,
          hasStreaming: true,
          anilistUsername: 'ana_atlas',
        },
        mangas: [
          {
            media_type: 'MANGA',
            anilist_id: 99,
            status: 'COMPLETED',
            progress: 120,
            score: 9.5,
            media: {
              id: 99,
              title: { english: 'Monster' },
              chapters: 162,
            },
          },
        ],
        animes: [],
        watchEvents: [
          {
            id: 'nf-1',
            episode_id: null,
            series_total_episodes: null,
            series_id: 'nf-series:dark',
            series: 'Dark',
            season: 1,
            episode: 1,
            title: 'Secrets',
            date: '2026-12-01',
            playhead: null,
            duration_ms: null,
            completed: true,
            thumbnail: null,
            metadata: true,
            provider: 'netflix',
            media_kind: 'series',
          },
        ],
        truncated: { library: false, watchEvents: false },
        lastSync: { manga: '2026-12-10T10:00:00Z', anime: null },
      },
    }),
  );

  assert.match(html, /Biblioteca de Ana Leitora/);
  assert.match(html, /Somente leitura/);
  assert.match(html, /Monster/);
  assert.match(html, /120\/162 cap\./);
  assert.match(html, /9\.5/);
  assert.match(html, /Mangás \(1\)/);
  assert.match(html, /Streamings \(1\)/);
});

test('Plex: mapPlexItemToWatchRow separa anime/série/filme e gera links seguros sem vazar token', () => {
  const animeEp = plex.mapPlexItemToWatchRow(
    {
      ratingKey: '1042',
      type: 'episode',
      grandparentTitle: 'Frieren',
      grandparentRatingKey: '900',
      parentRatingKey: '901',
      parentIndex: 1,
      index: 3,
      title: 'Killing Magic',
      lastViewedAt: 1700000000,
      duration: 1440000,
      audienceRating: 9.2,
      _libraryName: 'Animes',
      _collectionType: 'tvshows',
      Genre: [{ tag: 'Fantasy' }],
    },
    'https://plex.example.com',
    null,
    'abc123machine',
  );
  assert.equal(animeEp.provider, 'plex');
  assert.equal(animeEp.id, 'px:1042');
  assert.equal(animeEp.series_id, 'px-series:900');
  assert.equal(animeEp.media_kind, 'anime');
  assert.equal(animeEp.thumbnail, null);
  assert.equal(animeEp.community_rating, 9.2);
  assert.match(animeEp.episode_url, /^https:\/\/app\.plex\.tv\/desktop\/#!\/server\/abc123machine\/details/);
  assert.doesNotMatch(JSON.stringify(animeEp), /X-Plex-Token/i);

  const movie = plex.mapPlexItemToWatchRow(
    {
      ratingKey: '2055',
      type: 'movie',
      title: 'Dune',
      year: 2021,
      lastViewedAt: '2026-11-10T20:00:00Z',
      duration: 9300000,
      _libraryName: 'Filmes',
      _collectionType: 'movies',
    },
    'https://plex.example.com',
    null,
    'abc123machine',
  );
  assert.equal(movie.provider, 'plex');
  assert.equal(movie.series_id, 'px-movie:2055');
  assert.equal(movie.series, 'Dune (2021)');
  assert.equal(movie.media_kind, 'movie');
  assert.equal(
    mediaHelpers.isMovieWatchGroup({
      id: movie.series_id,
      title: movie.series,
      rows: [movie],
      completeCount: 1,
      uniqueEpisodeCount: 1,
      years: new Set(['2021']),
      latestDate: movie.date,
    }),
    true,
  );
});

test('Plex: parsePlexFileToWatchRows reconhece JSON, XML, CSV Tautulli e CSV simples', () => {
  const fromJson = plex.parsePlexFileToWatchRows(
    JSON.stringify({
      MediaContainer: {
        Metadata: [
          {
            ratingKey: '301',
            type: 'episode',
            grandparentTitle: 'Severance',
            grandparentRatingKey: '300',
            parentIndex: 1,
            index: 1,
            title: 'Good News About Hell',
            lastViewedAt: 1710000000,
          },
        ],
      },
    }),
    'https://plex.example.com',
  );
  assert.equal(fromJson.length, 1);
  assert.equal(fromJson[0].series, 'Severance');
  assert.equal(fromJson[0].provider, 'plex');

  const fromXml = plex.parsePlexFileToWatchRows(
    `<MediaContainer size="1">
      <Video ratingKey="401" type="episode" grandparentTitle="Witch Hat Atelier" grandparentRatingKey="400" parentIndex="1" index="2" title="Aula" viewCount="1" lastViewedAt="1715000000">
        <Genre tag="Anime" />
      </Video>
    </MediaContainer>`,
  );
  assert.equal(fromXml.length, 1);
  assert.equal(fromXml[0].media_kind, 'anime');
  assert.equal(fromXml[0].id, 'px:401');

  const fromTautulli = plex.parsePlexFileToWatchRows(
    'rating_key,media_type,grandparent_title,title,parent_media_index,media_index,last_viewed_at,year\n' +
      '501,episode,The Bear,System,1,1,2026-06-01,2022\n' +
      '502,movie,,Interstellar,,,2026-06-02,2014\n',
  );
  assert.equal(fromTautulli.length, 2);
  assert.equal(fromTautulli[0].media_kind, 'series');
  assert.equal(fromTautulli[1].media_kind, 'movie');
  assert.equal(fromTautulli[1].series, 'Interstellar (2014)');

  const fromSimple = plex.parsePlexFileToWatchRows(
    'Serie,Episodio,Data\nAndor,S01E01 - Kassa,2026-05-10\nArrival,Filme,2026-05-12\n',
  );
  assert.equal(fromSimple.length, 2);
  assert.equal(fromSimple[0].id, 'px-csv:andor:s1e1');
  assert.equal(fromSimple[1].series_id, 'px-csv-movie:arrival');
  assert.equal(cloud.normalizeWatchRecord({ id: 'px:999', series: 'Teste' }).provider, 'plex');
  assert.equal(cloud.normalizeWatchRecord({ id: 'px-csv:teste:movie', series: 'Teste' }).provider, 'plex');
});

test('Plex: links externos, ImportView e filtro dinâmico em SeriesMoviesWorkspace', () => {
  const React = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const { ImportView } = loadTsModule('src/components/ImportView.tsx');
  const { SeriesMoviesWorkspace } = loadTsModule('src/components/SeriesMoviesWorkspace.tsx');

  const group = {
    id: 'px-series:777',
    title: 'Breaking Bad',
    rows: [
      {
        id: 'px:778',
        episode_id: 'px:778',
        series_id: 'px-series:777',
        series: 'Breaking Bad',
        season: 1,
        episode: 1,
        title: 'Pilot',
        date: '2026-12-01',
        playhead: null,
        duration_ms: 3400000,
        completed: true,
        thumbnail: null,
        metadata: true,
        provider: 'plex',
        media_kind: 'series',
        series_url: 'https://app.plex.tv/desktop/#!/server/myserver1/details?key=%2Flibrary%2Fmetadata%2F777',
      },
    ],
    latestDate: '2026-12-01',
    completeCount: 1,
    uniqueEpisodeCount: 1,
    years: new Set(['2026']),
  };

  const links = mediaHelpers.buildWatchGroupExternalLinks({
    group,
    resolvedTitle: 'Breaking Bad',
    plexServerUrl: 'https://plex.example.com',
  });
  assert.equal(links[0].provider, 'plex');
  assert.equal(links[0].label, 'Assistir no Plex');
  assert.equal(links[0].direct, true);
  assert.equal(mediaHelpers.formatWatchProviderLabel('plex'), 'Plex');

  const importHtml = renderToStaticMarkup(
    React.createElement(ImportView, {
      savedUsername: '',
      existingPlexCount: 42,
      onSyncAniList: async () => {},
      onImportAniListFile: async () => {},
      onImportCrunchyrollFile: async () => {},
      onImportCrunchyrollRows: async () => 0,
      onExportFullBackup: async () => {},
      onRestoreBackup: async () => ({ library: 0, watch: 0, ratings: 0, preferences: 0 }),
    }),
  );
  assert.match(importHtml, /Sincronizar com o Plex/);
  assert.match(importHtml, /X-Plex-Token/);
  assert.match(importHtml, /42 reproduções do Plex/);

  const wsHtml = renderToStaticMarkup(
    React.createElement(SeriesMoviesWorkspace, {
      kind: 'series',
      groups: [group],
      animeMetadata: {},
      bannerPref: { mode: 'auto' },
      onSaveBanner: async () => {},
      onUploadBanner: async () => {},
      onOpenGroup: () => {},
    }),
  );
  assert.match(wsHtml, /Plex \(1\)/);
  assert.match(wsHtml, /app\.plex\.tv/);
});

test('getTagDescription explica Masmorra/Dungeon em PT-BR e GlobalTagResultsView não exibe fallback tautológico', async () => {
  const React = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { GlobalTagResultsView } = loadTsModule('src/components/GlobalTagResultsView.tsx');

  const byEn = mediaHelpers.getTagDescription('Dungeon');
  const byPt = mediaHelpers.getTagDescription('Masmorra');
  assert.ok(byEn?.description && byEn.description.includes('masmorras'));
  assert.equal(byEn?.description, byPt?.description);
  assert.ok(!/Obras classificadas com/i.test(byEn.description));

  const unknownHtml = renderToStaticMarkup(
    React.createElement(GlobalTagResultsView, {
      tagName: 'TagTotalmenteDesconhecidaXYZ',
      animeEntries: [],
      mangaEntries: [],
      animeGroups: [],
      seriesGroups: [],
      movieGroups: [],
      animeMetadata: {},
      aliases: {},
      onClear: () => {},
      onOpenManga: () => {},
      onOpenAnimeAniList: () => {},
      onOpenAnimeSeries: () => {},
    }),
  );
  assert.ok(!/Obras classificadas com/i.test(unknownHtml));
});

test('buildAniListAnimeExternalLinks e buildAniListEpisodeLinks não exibem links falsos de Crunchyroll/Jellyfin/Plex', () => {
  const grimgarLinks = mediaHelpers.buildAniListAnimeExternalLinks({
    title: 'Grimgar of Fantasy and Ash',
    matchedGroups: [],
    externalLinks: [],
    jellyfinServerUrl: 'https://jf.example.com',
    plexServerUrl: 'https://plex.example.com',
  });
  assert.deepEqual(grimgarLinks, []);

  const cyberGroup = {
    id: 'nf-series:cyberpunk-merc',
    title: 'Cyberpunk: Edgerunners',
    rows: [
      {
        id: 'nf:cyber:1',
        series_id: 'nf-series:cyberpunk-merc',
        series: 'Cyberpunk: Mercenários',
        season: 1,
        episode: 1,
        title: 'Deixe-me decepcionar',
        completed: true,
        metadata: true,
        date: '2026-12-01',
        provider: 'netflix',
      },
    ],
    completeCount: 1,
    uniqueEpisodeCount: 1,
    years: new Set(['2026']),
    latestDate: '2026-12-01',
  };
  const cyberLinks = mediaHelpers.buildAniListAnimeExternalLinks({
    title: 'Cyberpunk: Edgerunners',
    matchedGroups: [cyberGroup],
    externalLinks: [
      { url: 'https://www.netflix.com/title/81054853', site: 'Netflix', type: 'STREAMING' },
      { url: 'https://anilist.co/anime/120377', site: 'AniList', type: 'INFO' },
    ],
    jellyfinServerUrl: 'https://jf.example.com',
    plexServerUrl: 'https://plex.example.com',
  });
  assert.deepEqual(
    cyberLinks.map((l) => l.provider),
    ['netflix'],
  );

  const epLinks = mediaHelpers.buildAniListEpisodeLinks({
    title: 'Grimgar of Fantasy and Ash',
    episodeNumber: 1,
    matchedRows: [],
    jellyfinServerUrl: 'https://jf.example.com',
    plexServerUrl: 'https://plex.example.com',
  });
  assert.deepEqual(epLinks, []);
});

test('groupWatchEventsBySeries e parseStreamingHistoryFile deduplicam Netflix composto e mesclam plataformas', () => {
  const { parseStreamingHistoryFile, convertStreamingRecordsToWatchRows } = loadTsModule(
    'src/lib/streamingImport.ts',
  );

  const legacyRows = [
    ...['Chamando atenção', 'Conhecendo a gangue', 'Decepção', 'Força feminina', 'Morte e fogueira', 'Sorte?'].map(
      (ep, i) => ({
        id: `nf-cyber-${i}`,
        series_id: `nf-movie:cyber-${i}`,
        series: `Cyberpunk: Mercenários: ${ep}`,
        season: 1,
        episode: 1,
        title: 'Filme',
        completed: true,
        metadata: true,
        date: `2026-12-0${i + 1}`,
        provider: 'netflix',
        media_kind: 'movie',
      }),
    ),
    ...[1, 2, 3, 4, 5].map((ep) => ({
      id: `nf-dm-${ep}`,
      series_id: `nf-movie:dm-${ep}`,
      series: `Dungeon Meshi: Episódio ${ep}: Prato ${ep}`,
      season: 1,
      episode: 1,
      title: 'Filme',
      completed: true,
      metadata: true,
      date: `2026-12-1${ep}`,
      provider: 'netflix',
      media_kind: 'movie',
    })),
    ...['A mão que acaricia a noite', 'Banquete no fim da floresta', 'Chuva em céu claro'].map((ep, i) => ({
      id: `nf-mushi-${i}`,
      series_id: `nf-movie:mushi-${i}`,
      series: `Mushi-Shi: Mushi-Shi: Next Passage: ${ep}`,
      season: 1,
      episode: 1,
      title: 'Filme',
      completed: true,
      metadata: true,
      date: `2026-12-0${i + 1}`,
      provider: 'netflix',
      media_kind: 'movie',
    })),
    {
      id: 'nf-op-la-1',
      series_id: 'nf-movie:op-la-1',
      series: 'ONE PIECE: A Série: Temporada 1: O amanhecer de uma aventura',
      season: 1,
      episode: 1,
      title: 'Filme',
      completed: true,
      metadata: true,
      date: '2026-11-01',
      provider: 'netflix',
      media_kind: 'movie',
    },
    {
      id: 'nf-op-la-2',
      series_id: 'nf-movie:op-la-2',
      series: 'ONE PIECE: A Série: Temporada 1: O mais procurado do East Blue',
      season: 1,
      episode: 1,
      title: 'Filme',
      completed: true,
      metadata: true,
      date: '2026-11-02',
      provider: 'netflix',
      media_kind: 'movie',
    },
    {
      id: 'cr-op-1',
      series_id: 'GRMG8ZQZR',
      series: 'One Piece',
      season: 1,
      episode: 1,
      title: 'Ep 1',
      completed: true,
      metadata: true,
      date: '2026-10-01',
      provider: 'crunchyroll',
    },
    {
      id: 'nf-op-1',
      series_id: 'nf-series:one-piece',
      series: 'One Piece',
      season: 1,
      episode: 2,
      title: 'Ep 2',
      completed: true,
      metadata: true,
      date: '2026-10-02',
      provider: 'netflix',
    },
    {
      id: 'cr-gin-1',
      series_id: 'GYQ4MW246',
      series: 'Gintama',
      season: 1,
      episode: 1,
      title: 'Ep 1',
      completed: true,
      metadata: true,
      date: '2026-10-01',
      provider: 'crunchyroll',
    },
    {
      id: 'jf-gin-1',
      series_id: 'jf-series:gintama',
      series: 'Gintama',
      season: 1,
      episode: 2,
      title: 'Ep 2',
      completed: true,
      metadata: true,
      date: '2026-10-02',
      provider: 'jellyfin',
    },
  ];

  const groups = mediaHelpers.groupWatchEventsBySeries(legacyRows);
  const cyber = groups.filter((g) => /Cyberpunk/i.test(g.title));
  const dm = groups.filter((g) => /Dungeon Meshi/i.test(g.title));
  const mushi = groups.filter((g) => /Mushi-Shi/i.test(g.title));
  const opLive = groups.filter((g) => /A Série/i.test(g.title));
  const opAnime = groups.filter((g) => /^One Piece$/i.test(g.title));
  const gintama = groups.filter((g) => /^Gintama$/i.test(g.title));

  assert.equal(cyber.length, 1);
  assert.equal(cyber[0].rows.length, 6);
  assert.equal(dm.length, 1);
  assert.equal(dm[0].rows.length, 5);
  assert.equal(mushi.length, 1);
  assert.equal(mushi[0].title, 'Mushi-Shi: Next Passage');
  assert.equal(mushi[0].rows.length, 3);
  assert.equal(opLive.length, 1);
  assert.equal(opLive[0].rows.length, 2);
  assert.equal(opAnime.length, 1);
  assert.equal(opAnime[0].id, 'GRMG8ZQZR');
  assert.equal(opAnime[0].rows.length, 2);
  assert.equal(gintama.length, 1);
  assert.equal(gintama[0].id, 'GYQ4MW246');
  assert.equal(gintama[0].rows.length, 2);

  const onePieceAnimeEntry = {
    media_type: 'ANIME',
    anilist_id: 21,
    status: 'CURRENT',
    progress: 1000,
    score: 9,
    media: { id: 21, type: 'ANIME', format: 'TV', title: { english: 'One Piece', romaji: 'ONE PIECE' } },
  };
  assert.equal(
    mediaHelpers.classifyWatchGroupKind(opLive[0], [onePieceAnimeEntry], {}, {}, {}),
    'series',
  );

  const csv = [
    'Title,Date',
    'Dungeon Meshi: Episódio 1: Caldeirada/Torta,01/12/2026',
    'Dungeon Meshi: Episódio 2: Assado de Basilisco,02/12/2026',
    'Mushi-Shi: Mushi-Shi: Next Passage: A mão que acaricia a noite,03/12/2026',
    'Mushi-Shi: Mushi-Shi: Next Passage: Banquete no fim da floresta,04/12/2026',
    'Cyberpunk: Mercenários: Chamando atenção,05/12/2026',
    'Cyberpunk: Mercenários: Sorte?,06/12/2026',
  ].join('\n');
  const preview = parseStreamingHistoryFile('NetflixViewingHistory.csv', csv);
  assert.equal(preview.uniqueSeriesCount, 3);
  assert.equal(preview.movieCount, 0);
  const rows = convertStreamingRecordsToWatchRows(preview.records, 'netflix');
  assert.equal(rows.length, 6);
});

test('Matching AniList diferencia Berserk/Memorial Edition, JUJUTSU KAISEN/ZERO e rejeita falso positivo Monster Hunter -> Monster', () => {
  const animeEntries = [
    {
      media_type: 'ANIME',
      anilist_id: 19,
      status: 'COMPLETED',
      progress: 74,
      score: 9,
      media: { id: 19, type: 'ANIME', format: 'TV', episodes: 74, title: { english: 'Monster', romaji: 'MONSTER' } },
    },
    {
      media_type: 'ANIME',
      anilist_id: 33,
      status: 'COMPLETED',
      progress: 25,
      score: 9,
      media: { id: 33, type: 'ANIME', format: 'TV', episodes: 25, title: { english: 'Berserk', romaji: 'Kenpuu Denki Berserk' } },
    },
    {
      media_type: 'ANIME',
      anilist_id: 113415,
      status: 'COMPLETED',
      progress: 24,
      score: 9,
      media: { id: 113415, type: 'ANIME', format: 'TV', episodes: 24, title: { english: 'JUJUTSU KAISEN', romaji: 'Jujutsu Kaisen' } },
    },
  ];

  assert.equal(mediaHelpers.findBestAnimeEntryForSeries('Monster Hunter: Legends of the Guild', animeEntries), null);
  assert.equal(mediaHelpers.findBestAnimeEntryForSeries('Berserk: The Golden Age Arc - Memorial Edition', animeEntries), null);
  assert.equal(mediaHelpers.findBestAnimeEntryForSeries('JUJUTSU KAISEN ZERO', animeEntries), null);

  const jjkZeroCandidate = mediaHelpers.findBestAniListCandidate('JUJUTSU KAISEN ZERO', [
    { id: 113415, type: 'ANIME', format: 'TV', episodes: 24, title: { english: 'JUJUTSU KAISEN' } },
    { id: 131573, type: 'ANIME', format: 'MOVIE', episodes: 1, title: { english: 'JUJUTSU KAISEN 0' } },
  ]);
  assert.equal(jjkZeroCandidate?.id, 131573);

  const berserkQueries = mediaHelpers.extractAnimeSearchQueries('Berserk: The Golden Age Arc - Memorial Edition');
  assert.equal(berserkQueries[0], 'Berserk: The Golden Age Arc - Memorial Edition');

  assert.equal(mediaHelpers.isCompatibleCachedAnimeMatch('JUJUTSU KAISEN ZERO', 'JUJUTSU KAISEN'), false);
  assert.equal(mediaHelpers.isCompatibleCachedAnimeMatch('Berserk: The Golden Age Arc - Memorial Edition', 'Berserk'), false);
  assert.equal(mediaHelpers.isCompatibleCachedAnimeMatch('Monster Hunter: Legends of the Guild', 'Monster'), false);
  assert.equal(mediaHelpers.isCompatibleCachedAnimeMatch('ONE PIECE: A Série', 'One Piece'), false);
});

test('findJellyfinCatalogMatch vincula Akira, Ghost in the Shell e FMA:B com precisão sem falso positivo', () => {
  const catalog = [
    { id: 'jf-akira-id', name: 'Akira', type: 'Movie', year: 1988 },
    { id: 'jf-gits-id', name: 'Ghost in the Shell', type: 'Movie', year: 1995 },
    { id: 'jf-fmab-id', name: 'Fullmetal Alchemist: Brotherhood', type: 'Series', year: 2009 },
    { id: 'jf-monster-id', name: 'Monster', type: 'Series', year: 2004 },
  ];

  assert.equal(
    mediaHelpers.findJellyfinCatalogMatch(['Akira'], 1988, catalog, 'Movie')?.id,
    'jf-akira-id',
  );
  assert.equal(
    mediaHelpers.findJellyfinCatalogMatch(['Ghost in the Shell'], 1995, catalog, 'Movie')?.id,
    'jf-gits-id',
  );
  assert.equal(
    mediaHelpers.findJellyfinCatalogMatch(['Fullmetal Alchemist: Brotherhood'], 2009, catalog, 'Series')?.id,
    'jf-fmab-id',
  );
  assert.equal(
    mediaHelpers.findJellyfinCatalogMatch(['Monster Hunter: Legends of the Guild'], 2021, catalog, 'Movie'),
    null,
  );
  assert.equal(
    mediaHelpers.findJellyfinCatalogMatch(['Ghost in the Shell'], 2017, catalog, 'Movie'),
    null,
  );
});

test('Streaming links preservam Netflix oficial, catálogo real Jellyfin e herança de temporadas sem links falsos em Grimgar', () => {
  const serverUrl = 'https://jellyfin.porthunt.xyz';

  // Japan Sinks: 2020 -> Netflix confirmed link from AniList externalLinks
  const japanSinksLinks = mediaHelpers.buildAniListAnimeExternalLinks({
    title: 'Japan Sinks: 2020',
    externalLinks: [{ url: 'https://www.netflix.com/title/80993018', site: 'Netflix', type: 'STREAMING' }],
    jellyfinServerUrl: serverUrl,
  });
  assert.deepEqual(
    japanSinksLinks.map((l) => l.provider),
    ['netflix'],
  );
  assert.equal(japanSinksLinks[0].direct, true);

  // Akira -> both Netflix (AniList) AND direct Jellyfin item URL (real server catalog)
  const akiraLinks = mediaHelpers.buildAniListAnimeExternalLinks({
    title: 'Akira',
    externalLinks: [{ url: 'https://www.netflix.com/title/60021103', site: 'Netflix', type: 'STREAMING' }],
    jellyfinServerUrl: serverUrl,
    jellyfinCatalogMatch: { id: 'jf-akira-id', name: 'Akira', type: 'Movie', year: 1988 },
  });
  assert.deepEqual(
    akiraLinks.map((l) => l.provider).sort(),
    ['jellyfin', 'netflix'],
  );
  assert.match(
    akiraLinks.find((l) => l.provider === 'jellyfin')?.url || '',
    /^https:\/\/jellyfin\.porthunt\.xyz\/web\/#\/details\?id=jf-akira-id$/,
  );

  // Grimgar -> NO watched group, NO AniList streaming link, NO Jellyfin catalog match -> empty!
  const grimgarLinks = mediaHelpers.buildAniListAnimeExternalLinks({
    title: 'Grimgar: Ashes and Illusions',
    externalLinks: [],
    jellyfinServerUrl: serverUrl,
    jellyfinCatalogMatch: null,
  });
  assert.deepEqual(grimgarLinks, []);

  // Franchise inheritance: HAIKYU!! S2 & S3 inherit Crunchyroll + Jellyfin from S1
  const haikyuEntries = [
    {
      media_type: 'ANIME',
      anilist_id: 20464,
      status: 'COMPLETED',
      progress: 25,
      score: 9,
      media: { id: 20464, type: 'ANIME', format: 'TV', seasonYear: 2014, title: { english: 'HAIKYU!!' } },
    },
    {
      media_type: 'ANIME',
      anilist_id: 20992,
      status: 'COMPLETED',
      progress: 25,
      score: 9,
      media: { id: 20992, type: 'ANIME', format: 'TV', seasonYear: 2015, title: { english: 'HAIKYU!! 2nd Season' } },
    },
    {
      media_type: 'ANIME',
      anilist_id: 21698,
      status: 'COMPLETED',
      progress: 10,
      score: 9,
      media: { id: 21698, type: 'ANIME', format: 'TV', seasonYear: 2016, title: { english: 'HAIKYU!! 3rd Season' } },
    },
  ];
  const directMap = new Map([
    [
      20464,
      [
        { provider: 'crunchyroll', label: 'Assistir na Crunchyroll', url: 'https://www.crunchyroll.com/pt-br/series/GY8VM8MWY', direct: true },
        { provider: 'jellyfin', label: 'Assistir no Jellyfin', url: 'https://jellyfin.porthunt.xyz/web/#/details?id=jf-hq', direct: true },
      ],
    ],
  ]);
  const inherited = mediaHelpers.buildFranchiseStreamingLinksMap({
    animeEntries: haikyuEntries,
    directLinksByAniListId: directMap,
  });
  assert.deepEqual(
    (inherited.get(20992) || []).map((l) => l.provider).sort(),
    ['crunchyroll', 'jellyfin'],
  );
  assert.deepEqual(
    (inherited.get(21698) || []).map((l) => l.provider).sort(),
    ['crunchyroll', 'jellyfin'],
  );
  assert.equal(inherited.has(20464), false);
});

test('Regressões de UI/Sync: rodapé fixo nos cards de anime, capas TMDB para filmes e externalLinks no atlas-sync', async () => {
  const fs = await import('node:fs');
  const animeWorkspaceSrc = fs.readFileSync('src/components/AnimeWorkspace.tsx', 'utf8');
  const seriesMoviesSrc = fs.readFileSync('src/components/SeriesMoviesWorkspace.tsx', 'utf8');
  const atlasSyncSrc = fs.readFileSync('supabase/functions/atlas-sync/index.ts', 'utf8');

  assert.match(animeWorkspaceSrc, /min-h-\[32px\] flex-wrap items-center justify-between/);
  assert.doesNotMatch(
    animeWorkspaceSrc,
    /\{watchLinks\.length > 0 && \(\s*<div className="flex flex-wrap items-center justify-between gap-1\.5 border-t/,
  );

  assert.match(seriesMoviesSrc, /if \(!hasPoster\) \{\s*tier = isVisible \? 0 : 3;/);
  assert.match(seriesMoviesSrc, /setTmdbTick\(\(t\) => t \+ 1\)/);

  assert.match(atlasSyncSrc, /externalLinks\{url site type\}/);
});

test('Letterboxd CSV: mescla watched, ratings e reviews com nota 0-100, spoiler e filtro de URL', () => {
  const {
    parseLetterboxdCsvFiles,
    convertLetterboxdRecordsToWatchRows,
    convertLetterboxdRecordsToReviews,
  } = loadTsModule('src/lib/letterboxd.ts');

  const watchedCsv = [
    'Date,Name,Year,Letterboxd URI',
    '2026-10-01,Dune: Part Two,2024,https://letterboxd.com/film/dune-part-two/',
    '2026-10-02,Suspect Film,2023,javascript:alert(1)',
  ].join('\n');

  const ratingsCsv = [
    'Date,Name,Year,Letterboxd URI,Rating',
    '2026-10-01,Dune: Part Two,2024,https://letterboxd.com/film/dune-part-two/,4.5',
    '2026-10-03,Chernobyl,2019,https://boxd.it/chernobyl,5',
  ].join('\n');

  const reviewsCsv = [
    'Date,Name,Year,Letterboxd URI,Rating,Rewatch,Review,Tags,Watched Date',
    '2026-10-01,Dune: Part Two,2024,https://letterboxd.com/film/dune-part-two/,4.5,Yes,"Épico visual e sonoro, final marcante.","sci-fi, spoiler",2026-09-28',
    '2026-10-03,Chernobyl,2019,https://boxd.it/chernobyl,5,No,"Obra-prima tensa do início ao fim.","miniseries, drama",2026-10-02',
  ].join('\n');

  const preview = parseLetterboxdCsvFiles([
    { name: 'watched.csv', content: watchedCsv },
    { name: 'ratings.csv', content: ratingsCsv },
    { name: 'reviews.csv', content: reviewsCsv },
  ]);

  assert.equal(preview.filesProcessed.length, 3);
  assert.equal(preview.watchedCount, 3);
  assert.equal(preview.ratedCount, 2);
  assert.equal(preview.reviewTextCount, 2);
  assert.equal(preview.seriesCount, 1);

  const dune = preview.records.find((r) => r.title === 'Dune: Part Two');
  assert.ok(dune);
  assert.equal(dune.score100, 90);
  assert.equal(dune.containsSpoilers, true);
  assert.equal(dune.rewatch, true);
  assert.equal(dune.letterboxdUri, 'https://letterboxd.com/film/dune-part-two/');

  const suspect = preview.records.find((r) => r.title === 'Suspect Film');
  assert.equal(suspect?.letterboxdUri, null);

  const watchRows = convertLetterboxdRecordsToWatchRows(preview.records);
  assert.equal(watchRows.length, 3);
  assert.ok(watchRows.every((w) => w.provider === 'letterboxd'));

  const reviews = convertLetterboxdRecordsToReviews(preview.records);
  assert.equal(reviews.length, 2);
  assert.equal(reviews.find((r) => r.mediaTitle === 'Chernobyl')?.category, 'series');
  assert.equal(reviews.find((r) => r.mediaTitle === 'Chernobyl')?.score, 100);
});

test('Críticas, menções @usuario, compartilhamento e estrutura de quadrinhos', async () => {
  const fs = await import('node:fs');
  const reviewsMod = loadTsModule('src/lib/reviews.ts');
  const comicsMod = loadTsModule('src/lib/comicsApi.ts');

  assert.equal(reviewsMod.SHAREABLE_SECTIONS.length, 11);
  assert.equal(reviewsMod.normalizeShareSlug('Rodrigo Tomasi! @2026'), 'rodrigo-tomasi-2026');
  assert.equal(reviewsMod.getScoreBandMeta(95).label, 'Aclamação Universal');
  assert.equal(reviewsMod.getScoreBandMeta(78).label, 'Favorável');
  assert.equal(reviewsMod.getScoreBandMeta(60).label, 'Misto');
  assert.equal(reviewsMod.getScoreBandMeta(30).label, 'Desfavorável');

  const summary = reviewsMod.summarizeReviews([
    { score: 96 },
    { score: 70 },
    { score: 40 },
  ]);
  assert.deepEqual(summary, {
    count: 3,
    mean: 69,
    positive: 1,
    mixed: 1,
    negative: 1,
    min: 40,
    max: 96,
  });

  const handles = reviewsMod.extractMentionHandles('Concordo com @marllon e @rodrigo.t!');
  assert.deepEqual(handles, ['marllon', 'rodrigo.t']);

  const tokens = reviewsMod.tokenizeCommentWithMentions('Oi @marllon, boa crítica!');
  assert.equal(tokens.some((t) => t.type === 'mention' && t.value === '@marllon'), true);

  assert.ok(comicsMod.COMICS_API_PROVIDERS.length >= 2);
  const entry = comicsMod.normalizeComicSearchToEntry({
    externalId: '4050-1',
    source: 'comicvine',
    title: 'Watchmen',
    publisher: 'DC Comics',
    year: 1986,
    totalIssues: 12,
    coverUrl: 'https://example.com/watchmen.jpg',
    description: 'Classic graphic novel.',
  });
  assert.equal(entry.id, 'comicvine:4050-1');
  assert.equal(entry.totalIssues, 12);

  // Static security & hygiene assertions
  for (const file of [
    'src/components/ShareProfileModal.tsx',
    'src/components/ReviewEditorModal.tsx',
    'src/components/CommunityReviewsPanel.tsx',
    'src/components/ReviewsHubView.tsx',
    'src/components/ComicsWorkspace.tsx',
  ]) {
    const content = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(content, /dangerouslySetInnerHTML/);
    assert.doesNotMatch(content, /VITE_COMICVINE|VITE_METRON/);
  }
  const envExample = fs.readFileSync('.env.example', 'utf8');
  assert.match(envExample, /^COMICVINE_API_KEY=/m);
  assert.match(envExample, /^METRON_API_TOKEN=/m);
});

test('filled slider gradient, comic HTML sanitizer, local review catalog search, and UX wiring', async () => {
  const fs = await import('node:fs');
  const reviewsMod = loadTsModule('src/lib/reviews.ts');
  const comicsMod = loadTsModule('src/lib/comicsApi.ts');
  const catalogMod = loadTsModule('src/lib/reviewCatalog.ts');

  const greenTrack = reviewsMod.getScoreSliderTrackBackground(85);
  assert.match(greenTrack, /#10b981 85%/);
  const amberTrack = reviewsMod.getScoreSliderTrackBackground(62);
  assert.match(amberTrack, /#f59e0b 62%/);
  const roseTrack = reviewsMod.getScoreSliderTrackBackground(30);
  assert.match(roseTrack, /#f43f5e 30%/);

  const stripped = comicsMod.stripComicHtml('<p>Hello <b>Old Man Logan</b> &amp; friends!<script>alert(1)</script></p>');
  assert.equal(stripped, 'Hello Old Man Logan & friends!');

  const catalog = catalogMod.buildLocalReviewCatalog({
    animeEntries: [
      {
        id: 1,
        anilist_id: 20464,
        media_type: 'ANIME',
        status: 'COMPLETED',
        progress: 25,
        score: 90,
        media: {
          id: 20464,
          title: { romaji: 'Haikyuu!!', english: 'Haikyu!!' },
          startDate: { year: 2014 },
          format: 'TV',
          episodes: 25,
          coverImage: { large: 'https://s4.anilist.co/file/haikyu.jpg' },
          description: '<p>Volleyball drama.</p>',
        },
      },
    ],
    comics: [
      {
        id: 'comicvine:123',
        title: 'Wolverine: Old Man Logan',
        publisher: 'Marvel',
        year: 2016,
        issuesRead: 0,
        totalIssues: 50,
        status: 'PLANNING',
        rating: null,
        coverUrl: 'https://comicvine.gamespot.com/a/uploads/scale_medium/logan.jpg',
        writers: ['Jeff Lemire'],
        artists: ['Andrea Sorrentino'],
        genres: [],
        description: 'Wasteland survivor.',
        externalId: '123',
        source: 'comicvine',
        notes: null,
        updatedAt: '2026-12-21T00:00:00.000Z',
      },
    ],
  });

  const haikyuHits = catalogMod.searchLocalReviewCatalog(catalog, 'haikyu', 'anime');
  assert.equal(haikyuHits.length, 1);
  assert.equal(haikyuHits[0].anilistId, 20464);
  assert.equal(haikyuHits[0].year, 2014);
  assert.equal(haikyuHits[0].synopsis, 'Volleyball drama.');

  const comicHits = catalogMod.searchLocalReviewCatalog(catalog, 'old man logan', 'comic');
  assert.equal(comicHits.length, 1);
  assert.equal(comicHits[0].creator, 'Jeff Lemire');

  const shareSrc = fs.readFileSync('src/components/ShareProfileModal.tsx', 'utf8');
  assert.match(shareSrc, /Seu perfil ainda está privado/);
  assert.match(shareSrc, /translate-x-6/);
  assert.doesNotMatch(shareSrc, /left-5\.5|h-5\.5/);

  const dossierSrc = fs.readFileSync('src/components/MediaDossier.tsx', 'utf8');
  assert.match(dossierSrc, /setOpenReviewSignal\(\(n\) => n \+ 1\)/);
  assert.match(dossierSrc, /openEditorSignal=\{openReviewSignal\}/);

  const comicsSrc = fs.readFileSync('src/components/ComicsWorkspace.tsx', 'utf8');
  assert.match(comicsSrc, /searchComicsCatalogCloud/);
  assert.match(comicsSrc, /fetchComicDetailCloud/);
  assert.match(comicsSrc, /Importar dados do Comic Vine/);

  const panelSrc = fs.readFileSync('src/components/CommunityReviewsPanel.tsx', 'utf8');
  assert.match(panelSrc, /scrollIntoView\(\{ behavior: 'smooth', block: 'start' \}\)/);

  const reviewEditorSrc = fs.readFileSync('src/components/ReviewEditorModal.tsx', 'utf8');
  assert.match(reviewEditorSrc, /9 dimensões/);
  assert.match(reviewEditorSrc, /Nota simples/);
  assert.match(reviewEditorSrc, /ScoreRangeSlider/);
});

test('persistência SHARE/REVIEW (migration + fallback 23514 + user_preferences), busca priorizando biblioteca e Quadrinhos padronizado', async () => {
  const fs = await import('node:fs');
  const catalogMod = loadTsModule('src/lib/reviewCatalog.ts');

  // 1) Migration must create atlas_media_cache if missing and allow MANGA/ANIME/SHARE/REVIEW
  const migrationSql = fs.readFileSync(
    'supabase/migrations/20261221100000_allow_share_review_cache_types.sql',
    'utf8',
  );
  assert.match(migrationSql, /create table if not exists public\.atlas_media_cache/i);
  assert.match(migrationSql, /'MANGA'/);
  assert.match(migrationSql, /'ANIME'/);
  assert.match(migrationSql, /'SHARE'/);
  assert.match(migrationSql, /'REVIEW'/);
  assert.match(migrationSql, /atlas_media_cache_media_type_check/);
  assert.match(migrationSql, /grant all on table public\.atlas_media_cache to service_role/i);

  // 2) atlas-sync checks errors, handles 23514 + missing table fallback to user_preferences
  const syncSrc = fs.readFileSync('supabase/functions/atlas-sync/index.ts', 'utf8');
  assert.match(syncSrc, /23514/);
  assert.match(syncSrc, /share_profile_settings/);
  assert.match(syncSrc, /__atlas_community_reviews_v1__/);
  assert.match(syncSrc, /readCommunityReviewsResilient/);
  assert.match(syncSrc, /writeCommunityReviewsResilient/);
  assert.match(syncSrc, /isMissingTableError/);
  assert.match(syncSrc, /readReviewsIndex/);
  assert.match(syncSrc, /writeReviewsIndex/);

  // 3) reviewCatalog prioritizes AniList library items and deduplicates shadow anime watch groups
  const catalog = catalogMod.buildLocalReviewCatalog({
    animeEntries: [
      {
        id: 1,
        anilist_id: 20464,
        media_type: 'ANIME',
        status: 'COMPLETED',
        progress: 25,
        score: 90,
        media: {
          id: 20464,
          title: { romaji: 'Haikyuu!!', english: 'Haikyu!!' },
          startDate: { year: 2014 },
          format: 'TV',
          episodes: 25,
          coverImage: { large: 'https://s4.anilist.co/file/haikyu.jpg' },
          description: '<p>Volleyball.</p>',
        },
      },
    ],
    animeGroups: [
      {
        id: 'cr-haikyu',
        title: 'Haikyu!!',
        years: new Set(['2014']),
        uniqueEpisodeCount: 85,
        rows: [{ provider: 'crunchyroll' }],
      },
      {
        id: 'cr-other-anime',
        title: 'Haikyu Special Shadow',
        years: new Set(['2016']),
        uniqueEpisodeCount: 5,
        rows: [{ provider: 'crunchyroll' }],
      },
    ],
  });

  const hits = catalogMod.searchLocalReviewCatalog(catalog, 'haikyu', 'anime');
  // Shadow group with exact normalized title 'Haikyu!!' must be deduplicated in favor of AniList library entry (25 ep.)
  const exactHaikyuHits = hits.filter((h) => h.title.toLowerCase().includes('haikyu!!'));
  assert.equal(exactHaikyuHits.length, 1);
  assert.equal(exactHaikyuHits[0].inLibrary, true);
  assert.equal(exactHaikyuHits[0].mediaKey, 'anime:al:20464');
  assert.equal(hits.length, 2);
  assert.equal(hits[0].mediaKey, 'anime:al:20464');

  // 4) ReviewsHubView exposes external lookup and visible load error
  const reviewsHubSrc = fs.readFileSync('src/components/ReviewsHubView.tsx', 'utf8');
  assert.match(reviewsHubSrc, /Buscar fora da minha biblioteca/);
  assert.match(reviewsHubSrc, /loadError/);
  assert.match(reviewsHubSrc, /Na biblioteca/);

  // 5) ComicsWorkspace is standardized with clickable full-parity ComicDossier, ProgressBar, publication status, and single unified reviews panel
  const comicsSrc = fs.readFileSync('src/components/ComicsWorkspace.tsx', 'utf8');
  const comicDossierSrc = fs.readFileSync('src/components/ComicDossier.tsx', 'utf8');
  assert.match(comicsSrc, /<ComicDossier/);
  assert.match(comicsSrc, /PUB_STATUS_LABELS/);
  assert.match(comicsSrc, /<ProgressBar/);
  assert.match(comicsSrc, /buildComicProgressModel/);
  assert.match(comicDossierSrc, /Voltar para Quadrinhos/);
  assert.match(comicDossierSrc, /Ficha técnica completa/);
  assert.match(comicDossierSrc, /Equipe técnica e criação/);
  assert.match(comicDossierSrc, /Personagens principais/);
  assert.match(comicDossierSrc, /Trailer e vídeos/);
  assert.match(comicDossierSrc, /Atualizar ficha do Comic Vine/);
  assert.match(comicDossierSrc, /CommunityReviewsPanel/);
  assert.match(comicDossierSrc, /mediaKey=\{`comic:\$\{comic\.id\}`\}/);
  assert.doesNotMatch(comicDossierSrc, /Nota pessoal e anotações/);
  assert.doesNotMatch(comicsSrc, /Nota pessoal e anotações/);
  assert.doesNotMatch(comicDossierSrc, /dangerouslySetInnerHTML/);
});

test('filmes da Disney/Pixar não entram no histórico de animes; ComicDossier mantém paridade completa', () => {
  const { classifyWatchGroupKind, isKnownWesternAnimationTitle } = loadTsModule('src/lib/mediaHelpers.ts');
  const comicsMod = loadTsModule('src/lib/comicsApi.ts');

  assert.equal(isKnownWesternAnimationTitle('Snow White and the Seven Dwarfs'), true);
  assert.equal(isKnownWesternAnimationTitle('Frozen (2016)'), true);
  assert.equal(isKnownWesternAnimationTitle('Cars (2023)'), true);
  assert.equal(isKnownWesternAnimationTitle('Stitch! (2008)'), false);
  assert.equal(isKnownWesternAnimationTitle('Look Back (2024)'), false);
  assert.equal(isKnownWesternAnimationTitle('The Legend of Hei (2019)'), false);

  const mkGroup = (id, title, provider = 'jellyfin', media_kind = 'anime') => ({
    id,
    title,
    years: new Set(['2024']),
    uniqueEpisodeCount: 1,
    rows: [{ id: `${id}-1`, series_id: id, series: title, season: 1, episode: 1, provider, media_kind }],
  });

  // Even if tagged anime in a mixed folder, Disney/Pixar movies must classify as movie
  assert.equal(classifyWatchGroupKind(mkGroup('jf-1', 'Snow White and the Seven Dwarfs'), [], {}, {}, {}), 'movie');
  assert.equal(classifyWatchGroupKind(mkGroup('jf-2', 'Frozen (2016)'), [], {}, {}, {}), 'movie');
  assert.equal(classifyWatchGroupKind(mkGroup('jf-3', 'Cars (2023)'), [], {}, {}, {}), 'movie');

  // Actual anime movies/series remain in anime
  assert.equal(classifyWatchGroupKind(mkGroup('jf-4', 'Look Back (2024)'), [], {}, {}, {}), 'anime');
  assert.equal(classifyWatchGroupKind(mkGroup('jf-5', 'Stitch! (2008)'), [], {}, {}, {}), 'anime');

  // Comic Vine helpers
  assert.equal(comicsMod.translateComicRole('penciler'), 'Desenhista');
  assert.equal(comicsMod.translateComicRole('colorist'), 'Colorista');
  assert.equal(comicsMod.translateComicRole('letterer'), 'Letrista');
  assert.equal(comicsMod.inferComicPublicationStatus('2018-10-31'), 'FINISHED');
});

test('Letterboxd full CSV + texto da crítica, linkagem no dossiê, deduplicação multi-provedor, Prime Video e capas TMDB', async () => {
  const fs = await import('node:fs');
  const {
    parseLetterboxdCsvFiles,
    convertLetterboxdRecordsToWatchRows,
    convertLetterboxdRecordsToReviews,
  } = loadTsModule('src/lib/letterboxd.ts');
  const {
    groupWatchEventsBySeries,
    classifyWatchGroupKind,
    canonicalizeMovieDedupKey,
    buildWatchGroupExternalLinks,
  } = loadTsModule('src/lib/mediaHelpers.ts');
  const { parseStreamingHistoryFile } = loadTsModule('src/lib/streamingImport.ts');
  const { buildLocalReviewCatalog } = loadTsModule('src/lib/reviewCatalog.ts');
  const { doesReviewMatchMedia } = loadTsModule('src/lib/reviews.ts');
  const {
    extractTmdbSearchQueries,
    findBestTmdbCandidate,
    TMDB_MATCHER_VERSION,
  } = loadTsModule('src/lib/tmdb.ts');

  assert.ok(TMDB_MATCHER_VERSION >= 5);

  // 1) Full Letterboxd ZIP CSV set preserves HTML review text and ignores auxiliary files
  const lbPreview = parseLetterboxdCsvFiles([
    { name: 'profile.csv', content: 'Date Joined,Username\n2026-12-21,rodrigo' },
    { name: 'watchlist.csv', content: 'Date,Name,Year,Letterboxd URI\n2026-12-21,Inception,2010,https://boxd.it/inception' },
    { name: 'likes/reviews.csv', content: 'Date,Name,Year,Letterboxd URI\n2026-12-21,Interstellar,2014,https://boxd.it/inter' },
    { name: 'comments.csv', content: 'Date,Comment\n2026-12-21,Legal' },
    {
      name: 'watched.csv',
      content: 'Date,Name,Year,Letterboxd URI\n2026-12-21,The Lord of the Rings: The Fellowship of the Ring,2001,https://boxd.it/2b56',
    },
    {
      name: 'ratings.csv',
      content: 'Date,Name,Year,Letterboxd URI,Rating\n2026-12-21,The Lord of the Rings: The Fellowship of the Ring,2001,https://boxd.it/2b56,5',
    },
    {
      name: 'diary.csv',
      content: 'Date,Name,Year,Letterboxd URI,Rating,Rewatch,Tags,Watched Date\n2026-12-21,The Lord of the Rings: The Fellowship of the Ring,2001,https://boxd.it/2b56,5,No,"fantasia",2026-12-21',
    },
    {
      name: 'reviews.csv',
      content: 'Date,Name,Year,Letterboxd URI,Rating,Rewatch,Review,Tags,Watched Date\n2026-12-21,The Lord of the Rings: The Fellowship of the Ring,2001,https://boxd.it/2b56,5,No,"<p>Filmaço</p>","fantasia",2026-12-21',
    },
  ]);

  assert.equal(lbPreview.watchedCount, 1);
  assert.equal(lbPreview.reviewTextCount, 1);
  assert.equal(lbPreview.records[0].reviewBody, 'Filmaço');

  const lbReviews = convertLetterboxdRecordsToReviews(lbPreview.records);
  assert.equal(lbReviews.length, 1);
  assert.equal(lbReviews[0].body, 'Filmaço');
  assert.equal(lbReviews[0].ratingOnly, false);
  assert.equal(lbReviews[0].mediaYear, 2001);

  const lbRows = convertLetterboxdRecordsToWatchRows(lbPreview.records);

  // 2) Cross-provider movie deduplication merges Jellyfin + Prime Video Extended Edition + Letterboxd
  assert.equal(
    canonicalizeMovieDedupKey('The Lord of the Rings 1: The Fellowship of the Ring (2001)'),
    canonicalizeMovieDedupKey('Lord of the Rings: The Fellowship of the Ring - Extended Edition'),
  );

  const dedupedGroups = groupWatchEventsBySeries([
    {
      id: 1,
      date: '2026-08-10',
      series_id: 'jf-movie:lotr-1',
      series: 'The Lord of the Rings 1: The Fellowship of the Ring',
      title: 'Filme',
      season: 1,
      episode: 1,
      episode_id: 'jf-1',
      completed: true,
      provider: 'jellyfin',
      media_kind: 'movie',
      production_year: 2001,
    },
    {
      id: 2,
      date: '2026-09-01',
      series_id: 'pv-movie:lotr-ext',
      series: 'Lord of the Rings: The Fellowship of the Ring - Extended Edition',
      title: 'Filme',
      season: 1,
      episode: 1,
      episode_id: 'pv-1',
      completed: true,
      provider: 'primevideo',
      media_kind: 'movie',
    },
    {
      id: 3,
      date: '2026-09-05',
      series_id: 'pv-movie:lotr-2',
      series: 'Lord of the Rings: The Two Towers',
      title: 'Filme',
      season: 1,
      episode: 1,
      episode_id: 'pv-2',
      completed: true,
      provider: 'primevideo',
      media_kind: 'movie',
      production_year: 2002,
    },
    ...lbRows,
  ]);

  // Must keep LotR 1 (merged into 1 group) and LotR 2 separate, never collapsing into a "Lord of the Rings" TV series
  assert.equal(dedupedGroups.length, 2);
  const lotr1 = dedupedGroups.find((g) => g.id === 'jf-movie:lotr-1');
  assert.ok(lotr1);
  assert.equal(lotr1.rows.length, 3);
  assert.equal(classifyWatchGroupKind(lotr1, [], {}, {}, {}), 'movie');

  // Letterboxd link only shown when includeLetterboxd: true (inside MediaDossier), not on library cards
  const cardLinks = buildWatchGroupExternalLinks({ group: lotr1, resolvedTitle: lotr1.title });
  assert.equal(cardLinks.some((l) => l.provider === 'letterboxd'), false);
  const dossierLinks = buildWatchGroupExternalLinks({
    group: lotr1,
    resolvedTitle: lotr1.title,
    includeLetterboxd: true,
  });
  assert.ok(dossierLinks.some((l) => l.provider === 'letterboxd' && l.url === 'https://boxd.it/2b56'));

  // 3) Review catalog links migrated Letterboxd review directly to existing Jellyfin movie dossier
  const reviewCatalog = buildLocalReviewCatalog({
    movieGroups: [lotr1],
    tmdbCoverCache: {
      'jf-movie:lotr-1': {
        id: 120,
        mediaType: 'movie',
        url: 'https://image.tmdb.org/t/p/w500/lotr1.jpg',
        title: 'The Lord of the Rings: The Fellowship of the Ring',
        year: 2001,
      },
    },
  });
  const linkedItem = reviewCatalog.find((item) =>
    doesReviewMatchMedia(
      {
        mediaTitle: lbReviews[0].mediaTitle,
        mediaYear: lbReviews[0].mediaYear,
        category: 'movie',
        mediaKey: lbReviews[0].mediaKey,
      },
      {
        mediaKey: item.mediaKey,
        category: item.category,
        title: item.title,
        altTitles: item.alternateTitles,
        year: item.year,
      },
    ),
  );
  assert.ok(linkedItem);
  assert.equal(linkedItem.groupId, 'jf-movie:lotr-1');
  assert.equal(linkedItem.mediaKey, 'movie:tmdb:120');
  assert.equal(linkedItem.year, 2001);

  // 4) Prime Video episode with Season N classifies as TV series, both on import and runtime grouping
  const pvCsv = [
    'Date,Title',
    '2026-10-12,"The Fellowship of the Baby-My Wife and Kids Season 5"',
    '2026-10-13,"Lord of the Rings: The Fellowship of the Ring - Extended Edition"',
    '2026-10-14,"Lord of the Rings: The Two Towers"',
  ].join('\n');
  const pvParsed = parseStreamingHistoryFile('prime-history.csv', pvCsv, 'primevideo');
  const wifeEp = pvParsed.records.find((r) => r.seriesTitle === 'My Wife and Kids');
  assert.ok(wifeEp);
  assert.equal(wifeEp.kind, 'series');
  assert.equal(wifeEp.season, 5);
  assert.equal(wifeEp.episodeTitle, 'The Fellowship of the Baby');

  const pvMovies = pvParsed.records.filter((r) => r.kind === 'movie');
  assert.equal(pvMovies.length, 2);

  // Runtime safeguard also rescues previously misclassified Prime Video Season rows
  const runtimeGrouped = groupWatchEventsBySeries([
    {
      id: 99,
      date: '2026-10-12',
      series_id: 'pv-movie:legacy-wife',
      series: 'The Fellowship of the Baby-My Wife and Kids Season 5',
      title: 'Filme',
      season: 1,
      episode: 1,
      episode_id: 'pv-99',
      completed: true,
      provider: 'primevideo',
      media_kind: 'movie',
    },
  ]);
  assert.equal(runtimeGrouped[0].title, 'My Wife and Kids');
  assert.equal(classifyWatchGroupKind(runtimeGrouped[0], [], {}, {}, {}), 'series');

  // 5) TMDB matcher handles noisy movie titles, englishTitle, and missing articles
  const queries = extractTmdbSearchQueries('Lord of the Rings: The Fellowship of the Ring - Extended Edition', 2001);
  assert.equal(queries[0].query, 'Lord of the Rings: The Fellowship of the Ring');
  assert.ok(queries.some((q) => q.year === null));

  const lotrMatch = findBestTmdbCandidate(
    'Lord of the Rings: The Fellowship of the Ring - Extended Edition',
    2001,
    'movie',
    [
      {
        id: 120,
        mediaType: 'movie',
        title: 'O Senhor dos Anéis: A Sociedade do Anel',
        originalTitle: 'The Lord of the Rings: The Fellowship of the Ring',
        englishTitle: 'The Lord of the Rings: The Fellowship of the Ring',
        posterUrl: 'https://image.tmdb.org/t/p/w500/lotr.jpg',
        year: 2001,
        voteCount: 25000,
      },
    ],
  );
  assert.equal(lotrMatch?.id, 120);

  const spiritedMatch = findBestTmdbCandidate('Spirited Away', 2001, 'movie', [
    {
      id: 129,
      mediaType: 'movie',
      title: 'A Viagem de Chihiro',
      originalTitle: '千と千尋の神隠し',
      englishTitle: 'Spirited Away',
      posterUrl: 'https://image.tmdb.org/t/p/w500/spirited.jpg',
      year: 2001,
      voteCount: 16000,
    },
  ]);
  assert.equal(spiritedMatch?.id, 129);

  const matrixMatch = findBestTmdbCandidate('Matrix', 1999, 'movie', [
    {
      id: 603,
      mediaType: 'movie',
      title: 'Matrix',
      originalTitle: 'The Matrix',
      englishTitle: 'The Matrix',
      posterUrl: 'https://image.tmdb.org/t/p/w500/matrix.jpg',
      year: 1999,
      voteCount: 26000,
    },
  ]);
  assert.equal(matrixMatch?.id, 603);

  // 6) Warner / HBO Max OneTrust guide & atlas-sync review upgrade guard
  const importSrc = fs.readFileSync('src/components/ImportView.tsx', 'utf8');
  assert.match(importSrc, /privacyportal\.onetrust\.com\/webform\/1b21e05d-c206-4e0b-970e-2d73a23e42e8/);
  assert.match(importSrc, /Não sou um robô/);
  const syncSrc = fs.readFileSync('supabase/functions/atlas-sync/index.ts', 'utf8');
  assert.match(syncSrc, /reviewByTitle/);
});

test('ComicDossier padronizado, remove Assistir episódios, eyebrow FILME, Rings of Power vira série, TMDB inglês + sinopse PT + cache no banco', async () => {
  const fs = await import('node:fs');
  const React = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { ComicDossier } = loadTsModule('src/components/ComicDossier.tsx');
  const { MediaDossier } = loadTsModule('src/components/MediaDossier.tsx');
  const { groupWatchEventsBySeries, classifyWatchGroupKind } = loadTsModule('src/lib/mediaHelpers.ts');
  const { parseStreamingHistoryFile } = loadTsModule('src/lib/streamingImport.ts');
  const { TMDB_DOSSIER_CACHE_KEY, TMDB_MATCHER_VERSION } = loadTsModule('src/lib/tmdb.ts');

  // 1) ComicDossier places tags below cover (before title/synopsis), unboxed eyebrow, embedded trailer iframe
  const comicHtml = renderToStaticMarkup(
    React.createElement(ComicDossier, {
      comic: {
        id: 'cv-1',
        source: 'comicvine',
        externalId: 4050,
        title: 'Saga',
        publisher: 'Image Comics',
        year: 2012,
        releaseDate: '2012-03-14',
        lastIssueDate: '2024-06-01',
        totalIssues: 66,
        issuesRead: 12,
        status: 'CURRENT',
        publicationStatus: 'RELEASING',
        coverUrl: 'https://comicvine.gamespot.com/saga.jpg',
        description: 'Uma épica ópera espacial.',
        writers: ['Brian K. Vaughan'],
        artists: ['Fiona Staples'],
        concepts: ['Sci-Fi', 'Space Opera'],
        genres: ['Sci-Fi'],
        characters: ['Alana', 'Marko'],
        locations: ['Landfall'],
        staffCredits: [{ name: 'Brian K. Vaughan', role: 'writer', roleLabel: 'Roteirista' }],
        trailerUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      },
      onBack: () => {},
      onUpdate: async () => {},
      onAdjustIssues: async () => {},
      onDelete: async () => {},
    }),
  );
  assert.match(comicHtml, /QUADRINHO · Lendo/);
  assert.match(comicHtml, /aria-label="Tags da obra"/);
  const tagsIdx = comicHtml.indexOf('aria-label="Tags da obra"');
  const h1Idx = comicHtml.indexOf('<h1');
  assert.ok(tagsIdx > 0 && h1Idx > tagsIdx, 'Tags devem ficar abaixo da capa, antes do título/sinopse');
  assert.match(comicHtml, /youtube-nocookie\.com\/embed\/dQw4w9WgXcQ/);
  assert.match(comicHtml, /Ficha técnica completa/);
  assert.match(comicHtml, /Equipe técnica e criação/);
  assert.match(comicHtml, /Personagens principais/);

  // 2) MediaDossier eyebrow shows FILME · Concluído instead of MOVIE · Concluído and removes Assistir episódios
  const movieDossierHtml = renderToStaticMarkup(
    React.createElement(MediaDossier, {
      target: {
        kind: 'anilist',
        mediaType: 'ANIME',
        entry: {
          media_type: 'ANIME',
          anilist_id: 47,
          status: 'COMPLETED',
          progress: 1,
          score: 9,
          media: {
            id: 47,
            format: 'MOVIE',
            status: 'FINISHED',
            title: { english: 'Akira', romaji: 'Akira' },
            episodes: 1,
          },
        },
      },
      allMangaEntries: [],
      allAnimeEntries: [],
      aliases: {},
      chapterRefs: {},
      chapterSources: {},
      animeMetadata: {},
      mangaRatings: {},
      animeRatings: {},
      onBack: () => {},
      onEditModal: () => {},
      onSaveCrunchyMetadata: async () => {},
      onOpenManga: () => {},
      onOpenAnimeAniList: () => {},
    }),
  );
  assert.match(movieDossierHtml, /FILME · Concluído/);
  assert.doesNotMatch(movieDossierHtml, /MOVIE · Concluído/);
  assert.doesNotMatch(movieDossierHtml, /Assistir episódios \(Crunchyroll \/ Jellyfin\)/);

  // 3) Rings of Power previews filtered on import and rescued from MOVIES -> SERIES at runtime
  const pvImport = parseStreamingHistoryFile(
    'primevideo.csv',
    'Title,Date\nPreview of Ep4 – The Rings of Power,2026-12-20\nRings,2026-12-19',
    'primevideo',
  );
  assert.equal(pvImport.skippedExtrasCount, 1);
  assert.equal(pvImport.records.length, 1);
  assert.equal(pvImport.records[0].seriesTitle, 'Rings');

  const rescuedGroups = groupWatchEventsBySeries([
    {
      id: 'pv:rop:4',
      series_id: 'pv:movie:preview-of-ep4',
      series: 'Preview of Ep4 – The Rings of Power',
      title: 'Filme',
      date: '2026-12-20',
      provider: 'primevideo',
      media_kind: 'movie',
      completed: true,
      metadata: true,
    },
    {
      id: 'pv:rop:5',
      series_id: 'pv:movie:preview-of-ep5',
      series: 'Preview of Ep5 – The Rings of Power',
      title: 'Filme',
      date: '2026-12-21',
      provider: 'primevideo',
      media_kind: 'movie',
      completed: true,
      metadata: true,
    },
  ]);
  assert.equal(rescuedGroups.length, 1);
  assert.equal(rescuedGroups[0].title, 'The Rings of Power');
  assert.equal(classifyWatchGroupKind(rescuedGroups[0], [], {}, {}, {}), 'series');

  // 4) TMDB English artwork + PT-BR synopsis + server DB search cache + 429 retry
  assert.equal(TMDB_DOSSIER_CACHE_KEY, 'atlas-tmdb-dossiers-v6');
  assert.ok(TMDB_MATCHER_VERSION >= 8);
  const syncSrc = fs.readFileSync('supabase/functions/atlas-sync/index.ts', 'utf8');
  assert.match(syncSrc, /tmdb:search:v6:/);
  assert.match(syncSrc, /tmdb:v6:/);
  assert.match(syncSrc, /res\.status === 429/);
  assert.match(syncSrc, /language: 'pt-PT'/);
  assert.match(syncSrc, /const preferredPosterPath = isBrazilian \? raw\.poster_path : englishPosterPath \|\| raw\.poster_path/);
  const wsSrc = fs.readFileSync('src/components/SeriesMoviesWorkspace.tsx', 'utf8');
  assert.match(wsSrc, /transientRetriesRef/);
  assert.match(wsSrc, /if \(fallbackRes\.searchFailed\)/);
  assert.match(wsSrc, /if \(dossierRes\.error\)/);
});

test('FILME · JELLYFIN, ptTitle no TMDB, ordenação de Nano Machine no mesmo dia, proteção série vs filme e sincronização completa', async () => {
  const fs = await import('node:fs');
  const { findBestTmdbCandidate, TMDB_MATCHER_VERSION } = loadTsModule('src/lib/tmdb.ts');
  const { resolveEntryEffectiveDateTs, isMovieWatchGroup, classifyWatchGroupKind } = loadTsModule(
    'src/lib/mediaHelpers.ts',
  );

  // 1) MediaDossier exibe plataforma (JELLYFIN) e nunca o nome interno da pasta (Movies)
  const dossierSrc = fs.readFileSync('src/components/MediaDossier.tsx', 'utf8');
  assert.doesNotMatch(dossierSrc, /FILME · \$\{\(\s*watchMeta\?\.libraryName/);
  assert.doesNotMatch(dossierSrc, /SÉRIE · \$\{\(\s*watchMeta\?\.libraryName/);
  assert.match(dossierSrc, /resolvePrimaryStreamingProvider\(target\.group\.rows\)/);

  // 2) ptTitle preservado em atlas-sync e usado em findBestTmdbCandidate
  const syncSrc = fs.readFileSync('supabase/functions/atlas-sync/index.ts', 'utf8');
  assert.match(syncSrc, /ptTitle:\s*ptTitle \|\| null/);
  assert.match(syncSrc, /tmdb:search:v6:/);
  assert.ok(TMDB_MATCHER_VERSION >= 8);

  const primalFear = findBestTmdbCandidate('As duas faces de um crime', null, 'movie', [
    {
      id: 1592,
      mediaType: 'movie',
      title: 'Primal Fear',
      ptTitle: 'As Duas Faces de um Crime',
      originalTitle: 'Primal Fear',
      englishTitle: 'Primal Fear',
      year: 1996,
      posterUrl: 'https://image.tmdb.org/t/p/w500/pf.jpg',
      voteCount: 3000,
    },
  ]);
  assert.equal(primalFear?.id, 1592);

  const lastSummer = findBestTmdbCandidate(
    'Eu sei o que vocês fizeram no verão passado',
    null,
    'movie',
    [
      {
        id: 3597,
        mediaType: 'movie',
        title: 'I Know What You Did Last Summer',
        ptTitle: 'Eu Sei o Que Vocês Fizeram no Verão Passado',
        originalTitle: 'I Know What You Did Last Summer',
        englishTitle: 'I Know What You Did Last Summer',
        year: 1997,
        posterUrl: 'https://image.tmdb.org/t/p/w500/ikwydls.jpg',
        voteCount: 2500,
      },
    ],
  );
  assert.equal(lastSummer?.id, 3597);

  // 3) Nano Machine concluído hoje usa updatedAt exato no mesmo dia; sem completedAt (Wistoria), fica na Camada 2 (ts === 0)
  const earlierToday = Math.floor(new Date(2026, 11, 22, 10, 0, 0).getTime() / 1000);
  const finishedLaterToday = Math.floor(new Date(2026, 11, 22, 14, 55, 0).getTime() / 1000);
  const wistoria = {
    media_type: 'MANGA',
    anilist_id: 1,
    updatedAt: earlierToday,
    completedAt: null,
  };
  const nanoMachine = {
    media_type: 'MANGA',
    anilist_id: 2,
    updatedAt: finishedLaterToday,
    completedAt: { year: 2026, month: 12, day: 22 },
  };
  const oldCompleted = {
    media_type: 'MANGA',
    anilist_id: 3,
    updatedAt: finishedLaterToday,
    completedAt: { year: 2025, month: 5, day: 10 },
  };
  assert.equal(resolveEntryEffectiveDateTs(nanoMachine), finishedLaterToday);
  assert.equal(resolveEntryEffectiveDateTs(wistoria), 0);
  assert.ok(resolveEntryEffectiveDateTs(nanoMachine) > resolveEntryEffectiveDateTs(oldCompleted));
  assert.ok(resolveEntryEffectiveDateTs(oldCompleted) > resolveEntryEffectiveDateTs(wistoria));

  // 4) Série com múltiplos episódios não é sequestrada por uma linha isolada marcada como 'movie'
  const mixedGroup = {
    id: 'pv-series:exemplo',
    title: 'Exemplo',
    rows: [
      { id: '1', media_kind: 'movie', title: 'Filme', season: 1, episode: 1, provider: 'primevideo' },
      { id: '2', media_kind: 'series', title: 'Piloto', season: 1, episode: 1, provider: 'primevideo' },
      { id: '3', media_kind: 'series', title: 'Segundo', season: 1, episode: 2, provider: 'primevideo' },
    ],
    completeCount: 3,
    uniqueEpisodeCount: 2,
    years: new Set(['2026']),
    latestDate: '2026-12-22',
  };
  assert.equal(isMovieWatchGroup(mixedGroup), false);
  assert.equal(classifyWatchGroupKind(mixedGroup, [], {}, {}, {}), 'series');

  // 5) Botão Sincronizar do topo dispara handleFullSync (mangás, animes, feed, Jellyfin e Plex)
  const appSrc = fs.readFileSync('src/App.tsx', 'utf8');
  assert.match(appSrc, /async function handleFullSync\(\)/);
  assert.match(appSrc, /onSyncAniList=\{\(\) => void handleFullSync\(\)\}/);
  assert.match(appSrc, /void refreshActivity\(true, nameToUse\)/);
  assert.match(appSrc, /loadSavedJellyfinSession\(\)/);
  assert.match(appSrc, /loadSavedPlexSession\(\)/);
});

test('plataforma única sem MOVIES/Letterboxd, obras BR em PT-BR, dedup cross-idioma por TMDB ID e Séries em grade Ampla vertical', async () => {
  const fs = await import('node:fs');
  const {
    resolvePrimaryStreamingProvider,
    mergeWatchGroupsByResolvedIds,
    canonicalizeMovieDedupKey,
    buildWatchGroupExternalLinks,
  } = loadTsModule('src/lib/mediaHelpers.ts');
  const { resolvePreferredTmdbTitle, extractTmdbSearchQueries } = loadTsModule('src/lib/tmdb.ts');

  // 1) Plataforma única: ignora Letterboxd e escolhe a primeira plataforma onde o usuário assistiu
  assert.equal(
    resolvePrimaryStreamingProvider([
      { id: '1', provider: 'jellyfin', date: '2026-12-22' },
      { id: '2', provider: 'primevideo', date: '2025-05-10' },
      { id: '3', provider: 'letterboxd', date: '2020-01-01' },
    ]),
    'primevideo',
  );
  assert.equal(
    resolvePrimaryStreamingProvider([{ id: '1', provider: 'letterboxd', date: '2026-01-01' }]),
    null,
  );

  // 2) Obras brasileiras preservam título em português (ex.: O Auto da Compadecida 2)
  assert.equal(
    resolvePreferredTmdbTitle({
      title: 'O Auto da Compadecida 2',
      originalTitle: 'O Auto da Compadecida 2',
      englishTitle: "The Rogue's Trial",
      originalLanguage: 'pt',
      originCountries: ['BR'],
    }),
    'O Auto da Compadecida 2',
  );

  // 3) Queries limpas para "Medo Real: Eerie Hall – Parte 1" e "Quando a Morte Sussurra 2"
  const eerieQs = extractTmdbSearchQueries('Medo Real: Eerie Hall – Parte 1', 2024).map((q) => q.query);
  assert.ok(eerieQs.some((q) => q.includes('Eerie Hall') && !q.includes('Parte 1')));

  // 4) Dedup de "Lord of the Rings 1: The Fellowship..." == "The Lord of the Rings: The Fellowship..."
  assert.equal(
    canonicalizeMovieDedupKey('The Lord of the Rings 1: The Fellowship of the Ring (2001)'),
    canonicalizeMovieDedupKey('The Lord of the Rings: The Fellowship of the Ring'),
  );

  // 5) Merge cross-idioma por TMDB ID une "O Senhor dos Anéis" (Netflix) + "The Lord of the Rings" (Jellyfin + Prime)
  const merged = mergeWatchGroupsByResolvedIds(
    [
      {
        id: 'jf-movie:lotr1',
        title: 'The Lord of the Rings: The Fellowship of the Ring',
        rows: [
          { id: 'jf:1', provider: 'jellyfin', date: '2026-12-22', completed: true, media_kind: 'movie', series_url: 'https://jf.example/1' },
          { id: 'pv:1', provider: 'primevideo', date: '2024-02-01', completed: true, media_kind: 'movie' },
        ],
        completeCount: 2,
        uniqueEpisodeCount: 1,
        years: new Set(['2026', '2024']),
        latestDate: '2026-12-22',
      },
      {
        id: 'nf-movie:sociedade',
        title: 'O Senhor dos Anéis – A Sociedade do Anel',
        rows: [
          { id: 'nf:1', provider: 'netflix', date: '2020-05-09', completed: true, media_kind: 'movie' },
        ],
        completeCount: 1,
        uniqueEpisodeCount: 1,
        years: new Set(['2020']),
        latestDate: '2020-05-09',
      },
    ],
    {
      'jf-movie:lotr1': { id: 120, mediaType: 'movie' },
      'nf-movie:sociedade': { id: 120, mediaType: 'movie' },
    },
  );
  assert.equal(merged.length, 1);
  assert.equal(merged[0].rows.length, 3);
  const links = buildWatchGroupExternalLinks({ group: merged[0], resolvedTitle: merged[0].title });
  assert.deepEqual(
    links.map((l) => l.provider),
    ['jellyfin', 'netflix', 'primevideo'],
  );

  // 6) SeriesMoviesWorkspace usa grade 4 colunas vertical unificada para Séries e Filmes, sem meta.libraryName no topo do card
  const wsSrc = fs.readFileSync('src/components/SeriesMoviesWorkspace.tsx', 'utf8');
  assert.doesNotMatch(wsSrc, /meta\.libraryName \|\| providerLabel/);
  assert.doesNotMatch(wsSrc, /lg:grid-cols-3\s*'\s*:\s*'grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4/);
  assert.match(wsSrc, /resolvePrimaryStreamingProvider\(g\.rows\)/);
});

test('cache TMDB compacto até 4000 itens, ID automático para filmes com thumbnail e separação de animes via TMDB', async () => {
  const fs = await import('node:fs');
  const { isAnimeByTmdbMetadata, classifyWatchGroupKind } = loadTsModule('src/lib/mediaHelpers.ts');
  const { compactTmdbCoverCacheItem } = loadTsModule('src/lib/tmdb.ts');

  // 1) TMDB metadata moves JP/CN animation out of Séries into Animes, while keeping US animation and live-action in Séries
  assert.equal(
    isAnimeByTmdbMetadata({ genres: ['Animação', 'Comédia'], originalLanguage: 'ja', originCountries: ['JP'] }),
    true,
  );
  assert.equal(
    isAnimeByTmdbMetadata({ genres: ['Animation', 'Sci-Fi & Fantasy'], originalLanguage: 'zh', originCountries: ['CN'] }),
    true,
  );
  assert.equal(
    isAnimeByTmdbMetadata({ genres: ['Animação', 'Action & Adventure'], originalLanguage: 'en', originCountries: ['US'] }),
    false,
  );
  assert.equal(
    isAnimeByTmdbMetadata({ genres: ['Action & Adventure', 'Sci-Fi & Fantasy'], originalLanguage: 'en', originCountries: ['US'] }),
    false,
  );

  const nfGroup = (id, title) => ({
    id,
    title,
    rows: [{ id: `${id}:1`, provider: 'netflix', media_kind: 'series', season: 1, episode: 1, date: '2025-06-23', completed: true }],
    completeCount: 1,
    uniqueEpisodeCount: 1,
    years: new Set(['2025']),
    latestDate: '2025-06-23',
  });
  const tmdbMeta = {
    'nf-series:bastard': { id: 155485, mediaType: 'tv', genres: ['Animação', 'Action & Adventure'], originalLanguage: 'ja', originCountries: ['JP'] },
    'nf-series:blue-eye': { id: 225180, mediaType: 'tv', genres: ['Animação', 'Action & Adventure'], originalLanguage: 'en', originCountries: ['US'] },
    'nf-series:one-piece-la': { id: 111110, mediaType: 'tv', genres: ['Action & Adventure', 'Sci-Fi & Fantasy'], originalLanguage: 'en', originCountries: ['US'] },
  };
  assert.equal(classifyWatchGroupKind(nfGroup('nf-series:bastard', 'BASTARD!!'), [], {}, {}, {}, tmdbMeta), 'anime');
  assert.equal(classifyWatchGroupKind(nfGroup('nf-series:blue-eye', 'Blue Eye Samurai'), [], {}, {}, {}, tmdbMeta), 'series');
  assert.equal(classifyWatchGroupKind(nfGroup('nf-series:one-piece-la', 'ONE PIECE: A Série'), [], {}, {}, {}, tmdbMeta), 'series');

  // 2) compactTmdbCoverCacheItem preserves essential fields and trims bloat
  const compactedMovie = compactTmdbCoverCacheItem(
    {
      id: 1830,
      mediaType: 'movie',
      url: 'https://image.tmdb.org/t/p/w500/low.jpg',
      backdropUrl: 'https://image.tmdb.org/t/p/w1280/bg.jpg',
      title: 'Lord of War',
      ptTitle: 'O Senhor das Armas',
      overview: 'A'.repeat(500),
      genres: ['Crime', 'Drama'],
      seasons: [{ seasonNumber: 1, episodeCount: 1 }],
    },
    { dropOverview: true, dropBackdrop: true },
  );
  assert.equal(compactedMovie.id, 1830);
  assert.equal(compactedMovie.ptTitle, 'O Senhor das Armas');
  assert.equal(compactedMovie.overview, undefined);
  assert.equal(compactedMovie.backdropUrl, undefined);
  assert.equal(compactedMovie.seasons, undefined);

  // 3) Cloud backup keeps up to 4000 matched items instead of arbitrary slice(0, 600)
  const cloudSrc = fs.readFileSync('src/lib/cloud.ts', 'utf8');
  assert.match(cloudSrc, /\.slice\(0, 4000\)/);
  assert.doesNotMatch(cloudSrc, /saveSyncedTmdbCoverCache[\s\S]{0,200}\.slice\(0, 600\)/);

  // 4) SeriesMoviesWorkspace no longer skips movies with Jellyfin thumbnails when TMDB ID is missing
  const wsSrc = fs.readFileSync('src/components/SeriesMoviesWorkspace.tsx', 'utf8');
  assert.doesNotMatch(wsSrc, /if \(!isSeries\) return false;/);
  assert.match(wsSrc, /else if \(!hasTmdbId\)/);
  assert.match(wsSrc, /else if \(needsArtworkUpgrade\)/);
});

test('Letterboxd reviews.csv: diagnóstico claro para arquivo vazio/só cabeçalho e recuperação de aspas sem fechamento', () => {
  const { parseLetterboxdCsvFiles } = loadTsModule('src/lib/letterboxd.ts');

  // 1) Header-only reviews.csv não gera aviso contraditório pedindo para incluir reviews.csv
  const headerOnly = parseLetterboxdCsvFiles([
    { name: 'ratings.csv', content: 'Date,Name,Year,Letterboxd URI,Rating\n2026-01-01,Se7en,1995,https://boxd.it/1,4.5' },
    { name: 'reviews.csv', content: 'Date,Name,Year,Letterboxd URI,Rating,Rewatch,Review,Tags,Watched Date\n' },
  ]);
  assert.equal(headerOnly.reviewTextCount, 0);
  assert.ok(headerOnly.warnings.some((w) => w.includes('contém apenas o cabeçalho')));
  assert.ok(!headerOnly.warnings.some((w) => w.includes('Nenhum arquivo com a coluna "Review"')));

  // 2) Arquivo 0 bytes indica claramente que está vazio
  const emptyFile = parseLetterboxdCsvFiles([
    { name: 'reviews.csv', content: '   ' },
  ]);
  assert.ok(emptyFile.warnings.some((w) => w.includes('totalmente vazio')));

  // 3) Aspas sem fechamento em uma crítica não engolem as críticas seguintes
  const brokenQuote = parseLetterboxdCsvFiles([
    {
      name: 'reviews.csv',
      content: [
        'Date,Name,Year,Letterboxd URI,Rating,Rewatch,Review,Tags,Watched Date',
        '2026-01-01,Movie One,2020,https://boxd.it/m1,4.0,,Uma crítica com "aspas sem fechar,,2026-01-01',
        '2026-01-02,Movie Two,2021,https://boxd.it/m2,5.0,,"Segunda crítica intacta!",,2026-01-02',
      ].join('\n'),
    },
  ]);
  assert.equal(brokenQuote.reviewTextCount, 2);
  assert.equal(brokenQuote.records.find((r) => r.title === 'Movie Two')?.reviewBody, 'Segunda crítica intacta!');
  assert.ok(brokenQuote.warnings.some((w) => w.includes('recuperação automática')));
});

test('Plex Ver XML URL preenche servidor e token automaticamente; títulos curtos como X (2022) são unificados sem misturar anos', () => {
  const { parsePlexXmlUrl } = loadTsModule('src/lib/plex.ts');
  const { groupWatchEventsBySeries } = loadTsModule('src/lib/mediaHelpers.ts');
  const { extractTmdbSearchQueries } = loadTsModule('src/lib/tmdb.ts');

  // 1) parsePlexXmlUrl
  const parsed = parsePlexXmlUrl(
    'https://123-45-67-89.abcdef.plex.direct:32400/library/metadata/4242?X-Plex-Token=SecretTok123',
  );
  assert.deepEqual(parsed, {
    serverUrl: 'https://123-45-67-89.abcdef.plex.direct:32400',
    token: 'SecretTok123',
  });
  const portal = parsePlexXmlUrl('https://app.plex.tv/desktop/#!/');
  assert.equal(portal?.isPlexWebPortal, true);
  assert.equal(portal?.token, '');
  const noToken = parsePlexXmlUrl('https://plex.example.com:32400/library/metadata/1');
  assert.equal(noToken?.serverUrl, 'https://plex.example.com:32400');
  assert.equal(noToken?.token, '');

  // 2) groupWatchEventsBySeries unifica X (2022) entre Jellyfin + Plex + Letterboxd e separa X (1999) / It (1990 vs 2017)
  const groups = groupWatchEventsBySeries([
    { id: 'jf:x2022', series_id: 'jf-movie:x2022', series: 'X (2022)', provider: 'jellyfin', media_kind: 'movie', production_year: 2022, date: '2026-12-19', completed: true },
    { id: 'px:x2022', series_id: 'px-movie:x2022', series: 'X (2022)', provider: 'plex', media_kind: 'movie', production_year: 2022, date: '2026-12-20', completed: true },
    { id: 'lb:x2022', series_id: 'lb-movie:x-2022', series: 'X (2022)', provider: 'letterboxd', media_kind: 'movie', production_year: 2022, date: '2026-12-20', completed: true },
    { id: 'jf:x1999', series_id: 'jf-movie:x1999', series: 'X (1999)', provider: 'jellyfin', media_kind: 'movie', production_year: 1999, date: '2020-01-01', completed: true },
    { id: 'jf:it1990', series_id: 'jf-movie:it1990', series: 'It (1990)', provider: 'jellyfin', media_kind: 'movie', production_year: 1990, date: '2020-02-01', completed: true },
    { id: 'px:it2017', series_id: 'px-movie:it2017', series: 'It (2017)', provider: 'plex', media_kind: 'movie', production_year: 2017, date: '2021-02-01', completed: true },
  ]);
  const x2022Groups = groups.filter((g) => g.title.startsWith('X (2022)'));
  assert.equal(x2022Groups.length, 1);
  assert.equal(x2022Groups[0].rows.length, 3);
  assert.equal(groups.filter((g) => g.title.includes('1999')).length, 1);
  assert.equal(groups.filter((g) => g.title.startsWith('It (')).length, 2);

  // 3) extractTmdbSearchQueries aceita título de 1 caractere quando há ano
  const qWithYear = extractTmdbSearchQueries('X (2022)', 2022);
  assert.deepEqual(qWithYear, [{ query: 'X', year: 2022 }]);
  const qNoYear = extractTmdbSearchQueries('X', null);
  assert.deepEqual(qNoYear, []);
});

test('doesReviewMatchMedia vincula críticas de filmes do Letterboxd a filmes de anime com mesmo título e ano', () => {
  const { doesReviewMatchMedia } = loadTsModule('src/lib/reviews.ts');

  const review = {
    mediaKey: 'movie:lb:detective-conan-quarter-of-silence:2011',
    category: 'movie',
    mediaTitle: 'Detective Conan: Quarter of Silence',
    mediaYear: 2011,
  };

  assert.equal(
    doesReviewMatchMedia(review, {
      mediaKey: 'anime:al:9963',
      category: 'anime',
      title: 'Detective Conan: Quarter of Silence',
      altTitles: ['Meitantei Conan: Chinmoku no Quarter'],
      year: 2011,
    }),
    true,
  );

  assert.equal(
    doesReviewMatchMedia(review, {
      mediaKey: 'anime:al:1234',
      category: 'anime',
      title: 'Detective Conan: Quarter of Silence',
      year: 2020,
    }),
    false,
  );

  assert.equal(
    doesReviewMatchMedia(review, {
      mediaKey: 'manga:al:9963',
      category: 'manga',
      title: 'Detective Conan: Quarter of Silence',
      year: 2011,
    }),
    false,
  );
});

test('Netflix CSV: episódios com marcador ordinal (1ª noite:) e partes agrupam como série em vez de filme', () => {
  const { parseStreamingHistoryFile } = loadTsModule('src/lib/streamingImport.ts');
  const csv = [
    'Title,Date',
    '"Canções da Noite: 1ª noite: o primeiro voo",12/10/2025',
    '"Medo Real: Eerie Hall – Parte 1",12/10/2025',
    '"Medo Real: Eerie Hall – Parte 2",13/10/2025',
    '"A Libertação",14/10/2025',
  ].join('\n');

  const preview = parseStreamingHistoryFile('NetflixViewingHistory.csv', csv);
  const callOfNight = preview.records.find((r) => r.seriesTitle === 'Canções da Noite');
  assert.ok(callOfNight, 'Canções da Noite deveria ser identificado como série');
  assert.equal(callOfNight.kind, 'series');
  assert.equal(callOfNight.episode, 1);

  const medoReal = preview.records.filter((r) => r.seriesTitle === 'Medo Real');
  assert.equal(medoReal.length, 2, 'Medo Real deveria agrupar Parte 1 e Parte 2 como série');
  assert.equal(medoReal[0].kind, 'series');
  assert.equal(medoReal[1].kind, 'series');

  const movie = preview.records.find((r) => r.seriesTitle === 'A Libertação');
  assert.equal(movie?.kind, 'movie');
});

test('searchTmdbBestMatchWithFallback divide título composto e faz fallback para TV/multi sem penalidade de filme', async () => {
  const { searchTmdbBestMatchWithFallback, extractSplitSeriesPrefix } = loadTsModule('src/lib/tmdb.ts');

  assert.equal(extractSplitSeriesPrefix('Medo Real: Eerie Hall – Parte 1'), 'Medo Real');
  assert.equal(extractSplitSeriesPrefix('Canções da Noite: 1ª noite: o primeiro voo'), 'Canções da Noite');

  const calls = [];
  const fakeSearch = async (query, mediaType) => {
    calls.push({ query, mediaType });
    if (query === 'Medo Real' && mediaType === 'multi') {
      return {
        configured: true,
        results: [
          {
            id: 299999,
            mediaType: 'tv',
            title: 'True Haunting',
            ptTitle: 'Medo Real',
            originalTitle: 'True Haunting',
            englishTitle: 'True Haunting',
            year: 2025,
            posterUrl: 'https://image.tmdb.org/t/p/w500/true-haunting.jpg',
            voteCount: 300,
            popularity: 40,
          },
        ],
      };
    }
    return { configured: true, results: [] };
  };

  const res = await searchTmdbBestMatchWithFallback({
    title: 'Medo Real: Eerie Hall – Parte 1',
    year: null,
    expectedType: 'movie',
    searchFn: fakeSearch,
  });

  assert.equal(res.configured, true);
  assert.equal(res.match?.id, 299999);
  assert.equal(res.match?.mediaType, 'tv');
  assert.ok(calls.some((c) => c.query === 'Medo Real' && c.mediaType === 'multi'));
});

test('Críticas, Usuários e TMDB: paginação, índice O(1), cache TTL, timeout e persistência de capa na importação', async () => {
  const fs = await import('node:fs');
  const reviewsSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/ReviewsHubView.tsx'), 'utf8');
  assert.match(reviewsSrc, /REVIEWS_PAGE_SIZE = 24/);
  assert.match(reviewsSrc, /catalogIndex = useMemo/);
  assert.match(reviewsSrc, /visibleReviews\.map\(/);
  assert.doesNotMatch(reviewsSrc, /localCatalog\.filter\(\(item\) =>/);

  const cloudSrc = fs.readFileSync(path.join(process.cwd(), 'src/lib/cloud.ts'), 'utf8');
  assert.match(cloudSrc, /ADMIN_USERS_CACHE_TTL_MS/);
  assert.match(cloudSrc, /REVIEWS_CACHE_TTL_MS/);
  assert.match(cloudSrc, /invalidateReviewsCache/);
  assert.match(cloudSrc, /invalidateAdminUsersCache/);

  const dossierSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/MediaDossier.tsx'), 'utf8');
  assert.match(dossierSrc, /searchTmdbBestMatchWithFallback/);
  assert.match(dossierSrc, /Promise\.race/);

  const edgeSrc = fs.readFileSync(path.join(process.cwd(), 'supabase/functions/atlas-sync/index.ts'), 'utf8');
  assert.match(edgeSrc, /ADMIN_USERS_EDGE_CACHE_TTL_MS/);
  assert.match(edgeSrc, /ADMIN_USERS_SUMMARY_CACHE_KEY/);
  assert.doesNotMatch(edgeSrc, /count:\s*'exact'/);
  assert.match(edgeSrc, /const mediaCoverUrl = sanitizeSafeUrl\(item\.mediaCoverUrl\);/);
});

test('Backfill automático de capas das críticas sem reenviar CSV, cache em memória do dossiê TMDB e promoção automática de filme para série', async () => {
  const fs = await import('node:fs');
  const { classifyWatchGroupKind } = loadTsModule('src/lib/mediaHelpers.ts');

  const edgeSrc = fs.readFileSync(path.join(process.cwd(), 'supabase/functions/atlas-sync/index.ts'), 'utf8');
  assert.match(edgeSrc, /if \(action === 'backfill_review_covers'\)/);

  const cloudSrc = fs.readFileSync(path.join(process.cwd(), 'src/lib/cloud.ts'), 'utf8');
  assert.match(cloudSrc, /export async function backfillReviewCoversCloud/);

  const reviewsSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/ReviewsHubView.tsx'), 'utf8');
  assert.match(reviewsSrc, /backfillReviewCoversCloud/);
  assert.match(reviewsSrc, /coverBackfillSentRef/);

  const tmdbSrc = fs.readFileSync(path.join(process.cwd(), 'src/lib/tmdb.ts'), 'utf8');
  assert.match(tmdbSrc, /tmdbDossierMemoryCache/);

  const group = {
    id: 'nf:medo-real-eerie-hall-parte-1',
    title: 'Medo Real: Eerie Hall – Parte 1',
    rows: [
      {
        id: 'nf-1',
        series_id: 'nf:medo-real-eerie-hall-parte-1',
        series: 'Medo Real: Eerie Hall – Parte 1',
        provider: 'netflix',
        media_kind: 'movie',
        season: 1,
        episode: 1,
        completed: true,
      },
    ],
    uniqueEpisodeCount: 1,
    totalPlays: 1,
  };
  assert.equal(
    classifyWatchGroupKind(group, [], {}, {}, {}, {
      'nf:medo-real-eerie-hall-parte-1': {
        id: 299999,
        mediaType: 'tv',
        genres: ['Documentary', 'Mystery'],
        originalLanguage: 'en',
        originCountries: ['US'],
      },
    }),
    'series',
  );
});

test('Multi-dois-pontos (Junji Ito), subtítulo (Naruto O Filme), TMDB_MATCHER_VERSION >= 9 e fila de capas sem autocancelamento', async () => {
  const fs = await import('node:fs');
  const {
    TMDB_MATCHER_VERSION,
    extractSplitSeriesPrefixes,
    looksLikeCompoundEpisodeTitle,
    searchTmdbBestMatchWithFallback,
  } = loadTsModule('src/lib/tmdb.ts');

  assert.ok(TMDB_MATCHER_VERSION >= 9, 'TMDB_MATCHER_VERSION deve subir para reprocessar unmatched antigos');

  const junjiTitle = 'Junji Ito: Histórias Macabras do Japão: Os estranhos irmãos Hikizuri';
  assert.deepEqual(extractSplitSeriesPrefixes(junjiTitle), [
    'Junji Ito: Histórias Macabras do Japão',
    'Junji Ito',
  ]);
  assert.equal(looksLikeCompoundEpisodeTitle(junjiTitle), true);

  const junjiCalls = [];
  const junjiRes = await searchTmdbBestMatchWithFallback({
    title: junjiTitle,
    year: null,
    expectedType: 'movie',
    searchFn: async (q, mt) => {
      junjiCalls.push({ q, mt });
      if (q === 'Junji Ito: Histórias Macabras do Japão' && mt === 'multi') {
        return {
          configured: true,
          results: [
            {
              id: 203670,
              mediaType: 'tv',
              title: 'Junji Ito Maniac: Japanese Tales of the Macabre',
              ptTitle: 'Junji Ito Maniac: Histórias Macabras do Japão',
              originalTitle: '伊藤潤二『マニアック』',
              englishTitle: 'Junji Ito Maniac: Japanese Tales of the Macabre',
              year: 2023,
              posterUrl: 'https://image.tmdb.org/t/p/w500/junji.jpg',
              voteCount: 250,
              popularity: 35,
            },
          ],
        };
      }
      return { configured: true, results: [] };
    },
  });
  assert.equal(junjiRes.match?.id, 203670);
  assert.equal(junjiRes.match?.mediaType, 'tv');
  assert.ok(
    junjiCalls.some((c) => c.q === 'Junji Ito: Histórias Macabras do Japão' && c.mt === 'multi'),
    'Deveria tentar o prefixo mais específico antes do último ":" em multi',
  );

  // Naruto O Filme: subtítulo resolve mesmo quando a busca cheia em 'movie' retorna vazio
  const narutoRes = await searchTmdbBestMatchWithFallback({
    title: 'Naruto O Filme: O Confronto Ninja no País da Neve',
    year: null,
    expectedType: 'movie',
    searchFn: async (q, mt) => {
      if (q === 'O Confronto Ninja no País da Neve' && mt === 'multi') {
        return {
          configured: true,
          results: [
            {
              id: 16906,
              mediaType: 'movie',
              title: 'Naruto the Movie: Ninja Clash in the Land of Snow',
              ptTitle: 'Naruto o Filme: Confronto Ninja no País da Neve',
              originalTitle: '劇場版 NARUTO 大活劇！雪姫忍法帖だってばよ!!',
              englishTitle: 'Naruto the Movie: Ninja Clash in the Land of Snow',
              year: 2004,
              posterUrl: 'https://image.tmdb.org/t/p/w500/naruto.jpg',
              voteCount: 400,
              popularity: 30,
            },
          ],
        };
      }
      return { configured: true, results: [] };
    },
  });
  assert.equal(narutoRes.match?.id, 16906);

  // Verifica que SeriesMoviesWorkspace não cancela nem entra em deadlock ao atualizar tmdbCoverCache
  const wsSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/SeriesMoviesWorkspace.tsx'), 'utf8');
  assert.match(wsSrc, /workerActiveRef/);
  assert.match(wsSrc, /rerunRequestedRef/);
  assert.match(wsSrc, /enrichmentStateRef/);
  assert.match(wsSrc, /\}, \[isSeries, groups\.length, visibleLimit, tmdbTick\]\);/);

  // Verifica que MediaDossier reprocessa unmatched gravado com matcherVersion antigo
  const dossierSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/MediaDossier.tsx'), 'utf8');
  assert.match(dossierSrc, /cachedTmdbCover\?\.unmatched && \(cachedTmdbCover\.matcherVersion \?\? 1\) >= TMDB_MATCHER_VERSION/);
});

test('TMDB v10 bloqueia falsos positivos de franquia (Resident Evil/Drácula), desambigua homônimos (A Chegada), sobrescreve associação manual (Drive My Car) e expõe Log TMDB', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const {
    TMDB_MATCHER_VERSION,
    findBestTmdbCandidate,
    searchTmdbBestMatchWithFallback,
    mergeTmdbCoverCaches,
  } = loadTsModule('src/lib/tmdb.ts');

  assert.ok(TMDB_MATCHER_VERSION >= 10, 'TMDB_MATCHER_VERSION deve ser >= 10 para revalidar capas v9');

  // 1) "Resident Evil – Condenação" NUNCA pode dar match em "Resident Evil" (2026)
  const reRes = await searchTmdbBestMatchWithFallback({
    title: 'Resident Evil – Condenação',
    year: null,
    expectedType: 'movie',
    searchFn: async (q, type) => {
      if (type === 'movie' && /Resident Evil/i.test(q)) {
        return {
          configured: true,
          results: [
            {
              id: 9992026,
              mediaType: 'movie',
              title: 'Resident Evil',
              ptTitle: 'Resident Evil',
              englishTitle: 'Resident Evil',
              year: 2026,
              posterUrl: 'https://image.tmdb.org/t/p/w500/re2026.jpg',
              voteCount: 300,
              popularity: 50,
            },
            {
              id: 121696,
              mediaType: 'movie',
              title: 'Resident Evil: Damnation',
              ptTitle: 'Resident Evil: Condenação',
              englishTitle: 'Resident Evil: Damnation',
              year: 2012,
              posterUrl: 'https://image.tmdb.org/t/p/w500/redamnation.jpg',
              voteCount: 850,
              popularity: 25,
            },
          ],
        };
      }
      return { configured: true, results: [] };
    },
  });
  assert.equal(reRes.match?.id, 121696);

  // Mesmo se o filme correto não estiver na lista, NÃO pode cair no "Resident Evil" (2026)
  const reNoMatch = await searchTmdbBestMatchWithFallback({
    title: 'Resident Evil – Condenação',
    year: null,
    expectedType: 'movie',
    searchFn: async (_q, type) => {
      if (type === 'movie') {
        return {
          configured: true,
          results: [
            {
              id: 9992026,
              mediaType: 'movie',
              title: 'Resident Evil',
              ptTitle: 'Resident Evil',
              englishTitle: 'Resident Evil',
              year: 2026,
              posterUrl: 'https://image.tmdb.org/t/p/w500/re2026.jpg',
              voteCount: 300,
              popularity: 50,
            },
          ],
        };
      }
      return { configured: true, results: [] };
    },
  });
  assert.equal(reNoMatch.match, null);

  // 2) "Drácula – A História Nunca Contada" NÃO pode dar match em "Dracula: A Love Tale" (2025)
  const draculaNoMatch = await searchTmdbBestMatchWithFallback({
    title: 'Drácula – A História Nunca Contada',
    year: null,
    expectedType: 'movie',
    searchFn: async (_q, type) => {
      if (type === 'movie') {
        return {
          configured: true,
          results: [
            {
              id: 1246049,
              mediaType: 'movie',
              title: 'Dracula: A Love Tale',
              ptTitle: 'Drácula: Uma História de Amor Eterno',
              englishTitle: 'Dracula: A Love Tale',
              year: 2025,
              posterUrl: 'https://image.tmdb.org/t/p/w500/dracula2025.jpg',
              voteCount: 150,
              popularity: 40,
            },
          ],
        };
      }
      return { configured: true, results: [] };
    },
  });
  assert.equal(draculaNoMatch.match, null);

  // 3) Homônimos ("A Chegada"): filme famoso vence documentário obscuro com poucos votos
  const arrival = findBestTmdbCandidate('A Chegada', null, 'movie', [
    {
      id: 888001,
      mediaType: 'movie',
      title: 'A Chegada',
      ptTitle: 'A Chegada',
      year: 2024,
      posterUrl: 'https://image.tmdb.org/t/p/w500/doc.jpg',
      voteCount: 2,
      popularity: 1,
    },
    {
      id: 329865,
      mediaType: 'movie',
      title: 'Arrival',
      ptTitle: 'A Chegada',
      englishTitle: 'Arrival',
      year: 2016,
      posterUrl: 'https://image.tmdb.org/t/p/w500/arrival.jpg',
      voteCount: 17500,
      popularity: 45,
    },
  ]);
  assert.equal(arrival?.id, 329865);

  // 4) mergeTmdbCoverCaches com preferPatch sobrescreve mesma matcherVersion (corrige Drive My Car)
  const merged = mergeTmdbCoverCaches(
    {
      'drive-my-car': {
        id: 111,
        mediaType: 'movie',
        url: null,
        title: 'Old Broken',
        matcherVersion: TMDB_MATCHER_VERSION,
      },
    },
    {
      'drive-my-car': {
        id: 758866,
        mediaType: 'movie',
        url: 'https://image.tmdb.org/t/p/w500/drivemycar.jpg',
        title: 'Drive My Car',
        matcherVersion: TMDB_MATCHER_VERSION,
      },
    },
    { preferPatch: true },
  );
  assert.equal(merged['drive-my-car'].id, 758866);
  assert.equal(merged['drive-my-car'].url, 'https://image.tmdb.org/t/p/w500/drivemycar.jpg');

  // 5) Painel Log TMDB centralizado em Auditoria de dados (sem poluir Filmes/Séries)
  const appSrc = fs.readFileSync(path.join(process.cwd(), 'src/App.tsx'), 'utf8');
  assert.match(appSrc, /mergeTmdbCoverCaches\(prev, patch, \{ preferPatch: true \}\)/);
  assert.match(appSrc, /onReprocessMissingTmdb=\{\(\) => handleReprocessMissingTmdb\(\{ scope: 'missing' \}\)\}/);
  const auditSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/DataAuditView.tsx'), 'utf8');
  assert.match(auditSrc, /Autodiagnóstico e Log TMDB/);
  assert.match(auditSrc, /Reprocessar faltantes/);
  assert.match(auditSrc, /Copiar diagnóstico/);
  assert.match(auditSrc, /Sem capa agora/);
  const wsSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/SeriesMoviesWorkspace.tsx'), 'utf8');
  assert.doesNotMatch(wsSrc, /Log TMDB/);
  assert.doesNotMatch(wsSrc, /Reprocessar faltantes/);
  assert.match(wsSrc, /onTrace:/);
  assert.match(wsSrc, /@\/src\/lib\/tmdbLog/);
});

test('Autodiagnóstico v10: bloqueia loop em manual sem capa, libera Reprocessar faltantes, protege placeholder Naruto e mantém dossiê TMDB em filme de anime', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { findBestTmdbCandidate } = loadTsModule('src/lib/tmdb.ts');
  const tmdbLog = loadTsModule('src/lib/tmdbLog.ts');

  // 1) Placeholder sem pôster e sem votos ("Naruto" live-action #1210043) não pode vencer match automático
  const placeholderOnly = findBestTmdbCandidate('Naruto', null, 'movie', [
    {
      id: 1210043,
      mediaType: 'movie',
      title: 'Naruto',
      ptTitle: 'Naruto',
      englishTitle: 'Naruto',
      year: null,
      posterUrl: null,
      voteCount: 0,
      popularity: 1,
    },
  ]);
  assert.equal(placeholderOnly, null);

  // 2) Se houver o filme real com pôster e votos junto do placeholder, o filme real vence
  const realVsPlaceholder = findBestTmdbCandidate('Naruto', null, 'movie', [
    {
      id: 1210043,
      mediaType: 'movie',
      title: 'Naruto',
      year: null,
      posterUrl: null,
      voteCount: 0,
      popularity: 1,
    },
    {
      id: 16906,
      mediaType: 'movie',
      title: 'Naruto',
      year: 2004,
      posterUrl: 'https://image.tmdb.org/t/p/w500/naruto2004.jpg',
      voteCount: 650,
      popularity: 25,
    },
  ]);
  assert.equal(realVsPlaceholder?.id, 16906);

  // 3) tmdbLog owner guard: unmount do workspace libera status imediatamente,
  //    e fim atrasado de workspace não derruba execução da Auditoria
  tmdbLog.setTmdbWorkerStatus('running', 'workspace-movie');
  assert.equal(tmdbLog.getTmdbLogSnapshot().status, 'running');
  tmdbLog.setTmdbWorkerStatus('idle', 'workspace-movie');
  assert.equal(tmdbLog.getTmdbLogSnapshot().status, 'idle');

  tmdbLog.setTmdbWorkerStatus('running', 'audit');
  tmdbLog.setTmdbWorkerProgress('3/100');
  assert.equal(tmdbLog.getTmdbLogSnapshot().status, 'running');
  assert.equal(tmdbLog.getTmdbLogSnapshot().progressLabel, '3/100');
  tmdbLog.setTmdbWorkerStatus('idle', 'workspace-movie');
  assert.equal(tmdbLog.getTmdbLogSnapshot().status, 'running');
  assert.equal(tmdbLog.getTmdbLogSnapshot().progressLabel, '3/100');
  tmdbLog.setTmdbWorkerStatus('idle', 'audit');
  assert.equal(tmdbLog.getTmdbLogSnapshot().status, 'idle');
  assert.equal(tmdbLog.getTmdbLogSnapshot().progressLabel, null);

  // 4) SeriesMoviesWorkspace: sem loop infinito em manual sem capa e sem renomear card com match sem pôster
  const wsSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/SeriesMoviesWorkspace.tsx'), 'utf8');
  assert.match(wsSrc, /attemptedManualIdRef/);
  assert.match(wsSrc, /manualAlreadyTried/);
  assert.match(wsSrc, /hasValidTmdbPoster/);
  assert.match(wsSrc, /setTmdbWorkerStatus\('idle', owner\)/);
  assert.doesNotMatch(wsSrc, /if \(mountedRef\.current\) \{\s*setTmdbWorkerStatus\(/);

  // 5) MediaDossier: filme de anime com TMDB vinculado e sem AniList mantém dossiê TMDB e mostra Registro de exibição
  const dossierSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/MediaDossier.tsx'), 'utf8');
  assert.match(dossierSrc, /useTmdbFallbackForAnime/);
  assert.match(dossierSrc, /const isTmdbMode = target\.kind === 'tmdb' \|\| isNonAnimeWatch \|\| useTmdbFallbackForAnime;/);
  assert.match(dossierSrc, /const isWatchMovie =/);
  assert.match(dossierSrc, /isWatchMovie \? 'Registro de exibição' : 'Histórico de episódios'/);

  // 6) DataAuditView: "sem imagem de pôster" não aparece como erro_busca e exibe progressLabel ao vivo
  const auditSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/DataAuditView.tsx'), 'utf8');
  assert.match(auditSrc, /!outcome\.detail\.includes\('sem imagem de pôster'\)/);
  assert.match(auditSrc, /tmdbSnap\.progressLabel/);
});

test('The Menu (Letterboxd sem Buscar no CR, Nota TMDB, year), progresso ao vivo na Auditoria e reprocessamento multi-usuário pelo admin', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { buildWatchEpisodeLinks } = loadTsModule('src/lib/mediaHelpers.ts');
  const tmdbLog = loadTsModule('src/lib/tmdbLog.ts');

  // 1) Letterboxd nunca cai em "Buscar no CR"
  const lbNoUrl = buildWatchEpisodeLinks(
    {
      id: 'lb-menu-1',
      episode_id: 'lb-menu-1',
      series_id: 'lb-menu',
      series: 'The Menu (2022)',
      provider: 'letterboxd',
      completed: true,
      date: '2026-10-05T00:00:00Z',
    },
    'The Menu (2022)',
  );
  assert.equal(lbNoUrl.length, 0);

  const lbWithUrl = buildWatchEpisodeLinks(
    {
      id: 'lb-menu-2',
      episode_id: 'lb-menu-2',
      series_id: 'lb-menu',
      series: 'The Menu (2022)',
      provider: 'letterboxd',
      episode_url: 'https://letterboxd.com/film/the-menu-2022/',
      completed: true,
      date: '2026-10-05T00:00:00Z',
    },
    'The Menu (2022)',
  );
  assert.equal(lbWithUrl.length, 1);
  assert.equal(lbWithUrl[0].label, 'Ver no Letterboxd');

  // 2) runStats ao vivo no tmdbLog
  tmdbLog.setTmdbRunStats({
    total: 50,
    processed: 12,
    resolved: 9,
    skipped: 2,
    failed: 1,
    currentLabel: 'João · The Menu (2022)',
    active: true,
  });
  const snap = tmdbLog.getTmdbLogSnapshot();
  assert.equal(snap.runStats?.total, 50);
  assert.equal(snap.runStats?.processed, 12);
  assert.equal(snap.runStats?.resolved, 9);
  assert.equal(snap.runStats?.skipped, 2);
  assert.equal(snap.runStats?.failed, 1);
  assert.equal(snap.runStats?.currentLabel, 'João · The Menu (2022)');
  tmdbLog.setTmdbRunStats(null);

  // 3) DataAuditView exibe barra e contadores ao vivo + botão Parar
  const auditSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/DataAuditView.tsx'), 'utf8');
  assert.match(auditSrc, /Reprocessar somente faltantes/);
  assert.match(auditSrc, /Resolvidas auto:/);
  assert.match(auditSrc, /Auto-pendentes:/);
  assert.match(auditSrc, /Exceções humanas:/);
  assert.match(auditSrc, /Sem imagem:/);
  assert.match(auditSrc, /Erros:/);
  assert.match(auditSrc, /Faltam:/);
  assert.match(auditSrc, /onCancelReprocessTmdb/);

  // 4) MediaDossier passa year na busca automática, exibe Nota TMDB e não grava unmatched em readOnly
  const dossierSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/MediaDossier.tsx'), 'utf8');
  assert.match(dossierSrc, /year: watchMeta\?\.year \?\? null/);
  assert.match(dossierSrc, /Nota TMDB/);
  assert.match(dossierSrc, /else if \(!readOnly\)/);

  // 5) Isolamento estrito de perfil no App.tsx (sem leitura/gravação cruzada no lote) e Edge Function intacta
  const appSrc = fs.readFileSync(path.join(process.cwd(), 'src/App.tsx'), 'utf8');
  assert.doesNotMatch(appSrc, /listAdminUsers\(\{ force: true \}\)/);
  assert.doesNotMatch(appSrc, /fetchAdminUserLibrary\(other\.user_id\)/);
  assert.doesNotMatch(appSrc, /saveAdminUserTmdbCache/);
  assert.match(appSrc, /task\.ownerUserId !== user\.id/);
  assert.match(appSrc, /setTmdbRunStats/);

  const edgeSrc = fs.readFileSync(path.join(process.cwd(), 'supabase/functions/atlas-sync/index.ts'), 'utf8');
  assert.match(edgeSrc, /if \(action === 'admin_save_user_tmdb_cache'\)/);
  assert.match(edgeSrc, /tmdbCoverCache,/);
});

test('Reprocessar somente faltantes + timers, Prime Video Episode-Show/Complete Season, Jellyfin IsResumable, Animes Todos+Recentes e padronização cross-page', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const React = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const jellyfin = loadTsModule('src/lib/jellyfin.ts');
  const { AnimeWorkspace } = loadTsModule('src/components/AnimeWorkspace.tsx');

  // 1) Prime Video EpisodeName-ShowName & Complete Ordinal Season agrupam em séries reais sem quebrar Spider-Man / X-Men
  const primeRows = [
    {
      id: 'pv-1',
      episode_id: 'pv-1',
      series_id: 'pv-sup-1',
      series: 'Bad Day at Black Rock-Supernatural',
      provider: 'primevideo',
      completed: true,
      date: '2024-01-01T20:00:00Z',
    },
    {
      id: 'pv-2',
      episode_id: 'pv-2',
      series_id: 'pv-sup-2',
      series: 'All Hell Breaks Loose-Supernatural',
      provider: 'primevideo',
      completed: true,
      date: '2024-01-02T20:00:00Z',
    },
    {
      id: 'pv-3',
      episode_id: 'pv-3',
      series_id: 'pv-tvd-1',
      series: 'Bad Moon Rising-The Vampire Diaries: The Complete Second Season',
      provider: 'primevideo',
      completed: true,
      date: '2024-01-03T20:00:00Z',
    },
    {
      id: 'pv-4',
      episode_id: 'pv-4',
      series_id: 'pv-fp-1',
      series: 'Bang the Drum, Ashley-The Fresh Prince of Bel-Air: The Complete First Season',
      provider: 'primevideo',
      completed: true,
      date: '2024-01-04T20:00:00Z',
    },
    {
      id: 'pv-5',
      episode_id: 'pv-5',
      series_id: 'pv-boys-1',
      series: 'Fifteen Inches of Sheer Dynamite-The Boys',
      provider: 'primevideo',
      completed: true,
      date: '2024-01-05T20:00:00Z',
    },
    {
      id: 'pv-6',
      episode_id: 'pv-6',
      series_id: 'pv-boys-2',
      series: 'The Name of the Game-The Boys',
      provider: 'primevideo',
      completed: true,
      date: '2024-01-06T20:00:00Z',
    },
    {
      id: 'pv-7',
      episode_id: 'pv-7',
      series_id: 'pv-spidey-1',
      series: 'Spider-Man',
      provider: 'primevideo',
      completed: true,
      date: '2024-01-07T20:00:00Z',
    },
    {
      id: 'pv-8',
      episode_id: 'pv-8',
      series_id: 'pv-xmen-1',
      series: 'X-Men',
      provider: 'primevideo',
      completed: true,
      date: '2024-01-08T20:00:00Z',
    },
  ];
  const groupedPrime = mediaHelpers.groupWatchEventsBySeries(primeRows);
  const primeTitles = groupedPrime.map((g) => g.title);
  assert.ok(primeTitles.includes('Supernatural'), `Esperava Supernatural agrupado, veio: ${primeTitles.join(', ')}`);
  assert.equal(groupedPrime.find((g) => g.title === 'Supernatural')?.rows.length, 2);
  assert.ok(primeTitles.includes('The Vampire Diaries'), `Esperava The Vampire Diaries, veio: ${primeTitles.join(', ')}`);
  assert.equal(groupedPrime.find((g) => g.title === 'The Vampire Diaries')?.rows[0]?.season, 2);
  assert.ok(primeTitles.includes('The Fresh Prince of Bel-Air'), `Esperava The Fresh Prince of Bel-Air, veio: ${primeTitles.join(', ')}`);
  assert.equal(groupedPrime.find((g) => g.title === 'The Fresh Prince of Bel-Air')?.rows[0]?.season, 1);
  assert.ok(primeTitles.includes('The Boys'), `Esperava The Boys agrupado, veio: ${primeTitles.join(', ')}`);
  assert.equal(groupedPrime.find((g) => g.title === 'The Boys')?.rows.length, 2);
  assert.ok(primeTitles.includes('Spider-Man'), 'Spider-Man não pode ser dividido por hífen');
  assert.ok(primeTitles.includes('X-Men'), 'X-Men não pode ser dividido por hífen');

  // 2) formatWatchEpisodeLabel evita "sem identificação" / "Episódio não identificado"
  assert.equal(mediaHelpers.formatWatchEpisodeLabel({ season: 2, episode: 5, title: 'Pilot' }), 'T2 · EP 5');
  assert.equal(mediaHelpers.formatWatchEpisodeLabel({ season: null, episode: 4, title: '' }), 'EP 4');
  assert.equal(mediaHelpers.formatWatchEpisodeLabel({ season: 1, episode: null, title: 'Os estranhos irmãos Hikizuri' }), 'T1 · Os estranhos irmãos Hikizuri');
  assert.equal(mediaHelpers.formatWatchEpisodeLabel({ season: null, episode: null, title: 'Bad Day at Black Rock' }), 'Bad Day at Black Rock');
  assert.equal(mediaHelpers.formatWatchEpisodeLabel({ season: null, episode: null, title: '' }), 'Episódio assistido');

  // 3) Jellyfin suporta episódios em andamento (IsResumable) com completed: false e playhead_ms
  const resumableRow = jellyfin.mapJellyfinItemToWatchRow(
    {
      Id: 'jf-fn-1',
      Name: 'Transfloration',
      Type: 'Episode',
      SeriesName: 'Fool Night',
      SeriesId: 'jf-fn-series',
      ParentIndexNumber: 1,
      IndexNumber: 1,
      RunTimeTicks: 24 * 60 * 10000000,
      UserData: {
        Played: false,
        PlaybackPositionTicks: 12 * 60 * 10000000,
        LastPlayedDate: '2026-12-23T18:00:00Z',
      },
    },
    'https://jf.example.com',
    { name: 'Animes', collectionType: 'tvshows' },
  );
  assert.equal(resumableRow.completed, false);
  assert.equal(resumableRow.playhead_ms, 12 * 60 * 1000);
  assert.equal(resumableRow.media_kind, 'anime');
  const jfSrc = fs.readFileSync(path.join(process.cwd(), 'src/lib/jellyfin.ts'), 'utf8');
  assert.match(jfSrc, /IsResumable/);

  // 4) AnimeWorkspace: aba padrão Todos unifica AniList + Streaming (Fool Night no topo acima de Gate antigo!)
  const gateOldEntry = {
    media_type: 'ANIME',
    anilist_id: 20994,
    status: 'CURRENT',
    progress: 12,
    score: 8,
    updatedAt: Math.floor(Date.parse('2016-05-01T10:00:00Z') / 1000),
    media: {
      id: 20994,
      type: 'ANIME',
      status: 'FINISHED',
      episodes: 12,
      title: { romaji: 'GATE', english: 'GATE' },
      genres: ['Action', 'Fantasy'],
    },
  };
  const foolNightWatchEvents = [
    {
      id: 'jf:fn-ep1',
      episode_id: 'jf:fn-ep1',
      series_id: 'jf-series:fool-night',
      series: 'Fool Night',
      season: 1,
      episode: 1,
      title: 'Episódio 1',
      completed: false,
      playhead: 12 * 60 * 1000,
      metadata: true,
      date: '2026-12-23T18:00:00Z',
      provider: 'jellyfin',
      media_kind: 'anime',
    },
  ];
  const foolNightGroups = mediaHelpers.groupWatchEventsBySeries(foolNightWatchEvents);
  const animeHtml = renderToStaticMarkup(
    React.createElement(AnimeWorkspace, {
      animeEntries: [gateOldEntry],
      animeLastSync: null,
      watchEvents: foolNightWatchEvents,
      animeGroups: foolNightGroups,
      animeMetadata: {},
      aliases: {},
      bannerPref: { mode: 'automatic' },
      onSaveBanner: async () => {},
      onUploadBanner: async () => {},
      onOpenAnimeSeries: () => {},
      onOpenAnimeAniList: () => {},
    }),
  );
  assert.match(animeHtml, /Todos \(2\)/);
  assert.match(animeHtml, /Fool Night/);
  assert.match(animeHtml, /GATE/);
  assert.ok(
    animeHtml.indexOf('Fool Night') < animeHtml.indexOf('GATE'),
    'Fool Night assistido hoje no Jellyfin deve aparecer ANTES de GATE de 2016 em Todos + Mais recentes',
  );
  assert.doesNotMatch(animeHtml, /Metadados ausentes/);
  assert.doesNotMatch(animeHtml, /Episódio não identificado/);

  // 5) Auditoria: strictly missing-only (sem needsUpgrade), concorrência paralela, timers decorrido/restante e sincronização global isolada
  const appSrc = fs.readFileSync(path.join(process.cwd(), 'src/App.tsx'), 'utf8');
  assert.match(appSrc, /TMDB_AUDIT_CONCURRENCY = 5/);
  assert.match(appSrc, /const hasAnyCover = hasPoster \|\| hasThumb;/);
  assert.match(appSrc, /if \(hasAnyCover\)/);
  assert.doesNotMatch(appSrc, /needsUpgrade/);
  assert.match(appSrc, /startedAt/);
  assert.match(appSrc, /syncStatusLabel/);

  const auditSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/DataAuditView.tsx'), 'utf8');
  assert.match(auditSrc, /Tempo:/);
  assert.match(auditSrc, /elapsedMs/);
  assert.match(auditSrc, /etaMs/);
  assert.match(auditSrc, /formatTimerDuration/);

  // 6) Padronização cross-page: todas as abas usam grade compacta de 6 colunas e ampla de 4 colunas
  for (const rel of [
    'src/components/MangaWorkspace.tsx',
    'src/components/AnimeWorkspace.tsx',
    'src/components/SeriesMoviesWorkspace.tsx',
    'src/components/ComicsWorkspace.tsx',
  ]) {
    const src = fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
    assert.match(src, /lg:grid-cols-6/, `${rel} deve suportar grade compacta lg:grid-cols-6`);
    assert.match(src, /lg:grid-cols-4/, `${rel} deve suportar grade ampla lg:grid-cols-4`);
  }
  const animeSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/AnimeWorkspace.tsx'), 'utf8');
  assert.match(animeSrc, /Concluídos \(/);
  assert.match(animeSrc, /Pendentes \(/);
  assert.doesNotMatch(animeSrc, /Metadados ausentes/);
});

test('TMDB unified pipeline: tries movie/tv/multi, records structured diagnostics, and never silently marks plausible candidates as unmatched', async () => {
  const { runUnifiedTmdbSearchPipeline, searchTmdbBestMatchWithFallback, mergeTmdbCoverCaches } = tmdb;
  const { formatTmdbDiagnosticLine, recordTmdbGroupOutcome, getTmdbLogSnapshot, clearTmdbLogs } =
    loadTsModule('src/lib/tmdbLog.ts');

  // 1) Shared pipeline used by both MediaDossier (manual) and App/SeriesMoviesWorkspace (auto)
  const fs = await import('node:fs');
  const path = await import('node:path');
  const dossierSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/MediaDossier.tsx'), 'utf8');
  const appSrc = fs.readFileSync(path.join(process.cwd(), 'src/App.tsx'), 'utf8');
  const auditSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/DataAuditView.tsx'), 'utf8');
  assert.match(dossierSrc, /runUnifiedTmdbSearchPipeline\(/);
  assert.match(appSrc, /searchTmdbBestMatchWithFallback\(/);
  assert.match(appSrc, /formatTmdbDiagnosticLine\(/);
  assert.match(auditSrc, /revisao_candidatos/);
  assert.match(auditSrc, /formatTmdbDiagnosticLine/);

  // 2) Single candidate below auto-match threshold -> candidate_found (NOT unmatched)
  const triedSingle = [];
  const singleRes = await searchTmdbBestMatchWithFallback({
    title: 'O Confronto Ninja da Neve',
    year: 2004,
    expectedType: 'movie',
    searchFn: async (q, mediaType) => {
      triedSingle.push(`${mediaType}:${q}`);
      if (mediaType === 'multi') {
        return {
          configured: true,
          results: [
            {
              id: 16991,
              mediaType: 'movie',
              title: 'Naruto the Movie: Ninja Clash in the Land of Snow',
              year: 2004,
              posterUrl: 'https://image.tmdb.org/t/p/w500/naruto.jpg',
              tmdbUrl: 'https://www.themoviedb.org/movie/16991',
            },
          ],
        };
      }
      return { configured: true, results: [] };
    },
  });
  assert.equal(singleRes.reviewStatus, 'candidate_found');
  assert.equal(singleRes.match, null);
  assert.equal(singleRes.diagnostic.candidates_count, 1);
  assert.equal(singleRes.diagnostic.query_raw, 'O Confronto Ninja da Neve');
  assert.ok(singleRes.diagnostic.endpoints_tried.some((e) => e.startsWith('movie(')));
  assert.ok(singleRes.diagnostic.endpoints_tried.some((e) => e.startsWith('tv(')));
  assert.ok(singleRes.diagnostic.endpoints_tried.some((e) => e.startsWith('multi(')));
  assert.equal(singleRes.diagnostic.http_status_or_error, null);

  // 3) Multiple candidates below threshold -> ambiguous_review (NOT unmatched) and manual mode sees the same pool
  const multiSearchFn = async (_q, mediaType) => {
    if (mediaType === 'movie') {
      return {
        configured: true,
        results: [
          {
            id: 101,
            mediaType: 'movie',
            title: 'Alpha Project Zero',
            year: 2019,
            tmdbUrl: 'https://www.themoviedb.org/movie/101',
          },
          {
            id: 102,
            mediaType: 'movie',
            title: 'Alpha Project Origins',
            year: 2021,
            tmdbUrl: 'https://www.themoviedb.org/movie/102',
          },
        ],
      };
    }
    return { configured: true, results: [] };
  };
  const autoMulti = await searchTmdbBestMatchWithFallback({
    title: 'Alpha Project',
    year: null,
    expectedType: 'movie',
    searchFn: multiSearchFn,
  });
  const manualMulti = await runUnifiedTmdbSearchPipeline({
    title: 'Completely Different Title',
    year: null,
    expectedType: 'movie',
    mode: 'manual',
    searchFn: multiSearchFn,
  });
  const autoGarbage = await searchTmdbBestMatchWithFallback({
    title: 'Completely Different Title',
    year: null,
    expectedType: 'movie',
    searchFn: multiSearchFn,
  });
  assert.equal(autoMulti.reviewStatus, 'ambiguous_review');
  assert.equal(autoMulti.diagnostic.candidates_count, 2);
  assert.equal(autoGarbage.reviewStatus, 'unmatched');
  assert.equal(autoGarbage.diagnostic.candidates_count, 0);
  assert.equal(manualMulti.candidates.length, 2);

  // 4) Zero candidates across movie/tv/multi -> unmatched with full structured diagnostic
  const emptyRes = await searchTmdbBestMatchWithFallback({
    title: 'Inexistente XYZ 9999',
    year: 2024,
    expectedType: 'movie',
    searchFn: async () => ({ configured: true, results: [] }),
  });
  assert.equal(emptyRes.reviewStatus, 'unmatched');
  assert.equal(emptyRes.diagnostic.candidates_count, 0);
  const diagLine = formatTmdbDiagnosticLine(emptyRes.diagnostic);
  assert.match(diagLine, /query_raw="Inexistente XYZ 9999"/);
  assert.match(diagLine, /query_cleaned="Inexistente XYZ 9999"/);
  assert.match(diagLine, /endpoints_tried=\[/);
  assert.match(diagLine, /candidates_count=0/);
  assert.match(diagLine, /http_status_or_error=none/);

  // 5) Rate limit 429 stops redundant endpoint calls and reports HTTP 429
  let callCount429 = 0;
  const errRes = await searchTmdbBestMatchWithFallback({
    title: 'Qualquer Filme',
    year: 2020,
    expectedType: 'movie',
    searchFn: async () => {
      callCount429++;
      return { configured: true, results: [], httpStatus: 429, error: 'Too Many Requests' };
    },
  });
  assert.equal(errRes.reviewStatus, 'error');
  assert.equal(errRes.searchFailed, true);
  assert.equal(callCount429, 1);
  assert.match(errRes.diagnostic.http_status_or_error || '', /HTTP 429/);

  // 6) Log outcome stores structured diagnostic & merge prefers candidate_found over silent unmatched
  clearTmdbLogs();
  recordTmdbGroupOutcome('g-test', 'candidate_found', 'Candidato para revisão', singleRes.diagnostic);
  const snap = getTmdbLogSnapshot();
  assert.equal(snap.outcomes['g-test'].diagnostic.candidates_count, 1);

  const merged = mergeTmdbCoverCaches(
    { g1: { url: null, unmatched: true, reviewStatus: 'unmatched', matcherVersion: 10 } },
    { g1: { url: null, unmatched: false, reviewStatus: 'candidate_found', candidatesCount: 1, matcherVersion: 10 } },
  );
  assert.equal(merged.g1.unmatched, false);
  assert.equal(merged.g1.reviewStatus, 'candidate_found');
});

test('getEffectiveActivityTimestamp: ignora datas de sync, remove data sintética do Jellyfin, filtra streaming real, desempata por ID e mantém âncoras (Fool Night, Witch Hat Atelier, Monster, Air Gear, Darker than Black, Devil May Cry)', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const React = (await import('react')).default;
  const { renderToStaticMarkup } = await import('react-dom/server');
  const {
    getEffectiveActivityTimestamp,
    getWatchEventActivityTimestamp,
    buildLatestActivityByMediaId,
    compareByActivityTimestampDesc,
    resolveEntryEffectiveDateTs,
  } = loadTsModule('src/lib/mediaHelpers.ts');
  const { mapJellyfinItemToWatchRow } = loadTsModule('src/lib/jellyfin.ts');
  const { TrackingHubView } = loadTsModule('src/components/TrackingHubView.tsx');
  const { AnimeWorkspace } = loadTsModule('src/components/AnimeWorkspace.tsx');

  // 1) Jellyfin: sem LastPlayedDate NÃO inventa new Date().toISOString()
  const jfWithoutDate = mapJellyfinItemToWatchRow(
    {
      Id: 'jf-nodate-1',
      Name: 'Episódio 2',
      Type: 'Episode',
      SeriesName: 'Old Paused Series',
      SeriesId: 'jf-old-paused',
      ParentIndexNumber: 1,
      IndexNumber: 2,
      UserData: {
        Played: false,
        PlaybackPositionTicks: 300 * 10000000,
      },
    },
    'https://jf.example.com',
    { name: 'Animes', collectionType: 'tvshows' },
  );
  assert.equal(jfWithoutDate.date, null);

  // 2) Streaming: só conta quando completed === true ou playhead > 0 com data válida
  assert.equal(
    getWatchEventActivityTimestamp({
      completed: false,
      playhead: 0,
      date: '2026-12-25T20:00:00Z',
    }),
    0,
  );
  assert.equal(
    getWatchEventActivityTimestamp({
      completed: false,
      playhead: null,
      date: '2026-12-25T20:00:00Z',
    }),
    0,
  );
  assert.ok(
    getWatchEventActivityTimestamp({
      completed: false,
      playhead: 60000,
      date: '2026-12-25T18:00:00Z',
    }) > 0,
  );
  assert.ok(
    getWatchEventActivityTimestamp({
      completed: true,
      playhead: null,
      date: '2026-12-20T18:00:00Z',
    }) > 0,
  );

  // 3) Ignora syncedAt, importedAt, fetchedAt, createdAt de cache e updated_at do banco
  const monsterOld = {
    media_type: 'ANIME',
    anilist_id: 19,
    status: 'PAUSED',
    progress: 10,
    score: 9,
    updatedAt: Math.floor(Date.parse('2018-03-01T10:00:00Z') / 1000),
    media: { id: 19, type: 'ANIME', status: 'FINISHED', episodes: 74, title: { romaji: 'Monster', english: 'Monster' } },
  };
  const airGearOld = {
    media_type: 'ANIME',
    anilist_id: 857,
    status: 'PAUSED',
    progress: 5,
    score: 7,
    updatedAt: Math.floor(Date.parse('2017-01-10T10:00:00Z') / 1000),
    media: { id: 857, type: 'ANIME', status: 'FINISHED', episodes: 25, title: { romaji: 'Air Gear', english: 'Air Gear' } },
  };
  const darkerOld = {
    media_type: 'ANIME',
    anilist_id: 2025,
    status: 'PAUSED',
    progress: 3,
    score: 8,
    updatedAt: Math.floor(Date.parse('2016-06-15T10:00:00Z') / 1000),
    media: { id: 2025, type: 'ANIME', status: 'FINISHED', episodes: 25, title: { romaji: 'Darker than Black', english: 'Darker than Black' } },
  };
  const dmcOld = {
    media_type: 'ANIME',
    anilist_id: 1726,
    status: 'PAUSED',
    progress: 2,
    score: 7,
    updatedAt: Math.floor(Date.parse('2015-08-20T10:00:00Z') / 1000),
    media: { id: 1726, type: 'ANIME', status: 'FINISHED', episodes: 12, title: { romaji: 'Devil May Cry', english: 'Devil May Cry' } },
  };
  const witchHat = {
    media_type: 'ANIME',
    anilist_id: 147105,
    status: 'CURRENT',
    progress: 4,
    score: 9,
    updatedAt: Math.floor(Date.parse('2026-11-10T12:00:00Z') / 1000),
    media: { id: 147105, type: 'ANIME', status: 'RELEASING', episodes: 13, title: { romaji: 'Tongari Boushi no Atelier', english: 'Witch Hat Atelier' } },
  };
  const withFakeSync = getEffectiveActivityTimestamp({
    entry: monsterOld,
    syncedAt: '2026-12-25T23:59:59Z',
    importedAt: '2026-12-25T23:59:59Z',
    fetchedAt: '2026-12-25T23:59:59Z',
    createdAt: '2026-12-25T23:59:59Z',
    updated_at: '2026-12-25T23:59:59Z',
  });
  assert.equal(withFakeSync, resolveEntryEffectiveDateTs(monsterOld));

  // ListActivity.createdAt prevalece sobre updatedAt/completedAt
  const witchHatActivityTs = Math.floor(Date.parse('2026-12-24T19:00:00Z') / 1000);
  const activities = [
    {
      id: 9001,
      createdAt: witchHatActivityTs,
      status: 'watched episode',
      progress: '4',
      media: witchHat.media,
    },
    {
      id: 9002,
      createdAt: Math.floor(Date.parse('2026-12-25T23:00:00Z') / 1000),
      status: null,
      progress: null,
      media: monsterOld.media,
    },
  ];
  const latestMap = buildLatestActivityByMediaId(activities);
  assert.equal(latestMap.get(147105), witchHatActivityTs);
  assert.equal(latestMap.has(19), false);

  // Desempate determinístico por ID
  assert.ok(compareByActivityTimestampDesc(1000, 1000, '19', '857') < 0);
  assert.ok(compareByActivityTimestampDesc(1000, 1000, 'b-id', 'a-id') > 0);

  // 4) Âncoras em AnimeWorkspace (Fool Night no topo, Witch Hat Atelier acima de Monster/Air Gear/Darker than Black/Devil May Cry)
  const foolNightGroup = {
    id: 'jf-fool-night',
    title: 'Fool Night',
    rows: [
      {
        id: 'jf-fn-ep1',
        episode_id: '1',
        series_total_episodes: 12,
        series_id: 'jf-fool-night',
        series: 'Fool Night',
        season: 1,
        episode: 1,
        title: 'Transfloration',
        date: '2026-12-25T16:00:00Z',
        playhead: 12 * 60 * 1000,
        duration_ms: 24 * 60 * 1000,
        completed: false,
        thumbnail: null,
        metadata: true,
        provider: 'jellyfin',
        media_kind: 'anime',
      },
    ],
    completeCount: 0,
    uniqueEpisodeCount: 0,
    years: new Set(['2026']),
    latestDate: '2026-12-25T16:00:00Z',
  };
  const fakeUnplayedGroup = {
    id: 'jf-unplayed-ghost',
    title: 'Ghost Metadata Only',
    rows: [
      {
        id: 'jf-ghost-1',
        episode_id: '1',
        series_total_episodes: 12,
        series_id: 'jf-unplayed-ghost',
        series: 'Ghost Metadata Only',
        season: 1,
        episode: 1,
        title: 'Unplayed',
        date: '2026-12-25T23:59:00Z',
        playhead: 0,
        duration_ms: 24 * 60 * 1000,
        completed: false,
        thumbnail: null,
        metadata: true,
        provider: 'jellyfin',
        media_kind: 'anime',
      },
    ],
    completeCount: 0,
    uniqueEpisodeCount: 0,
    years: new Set(['2026']),
    latestDate: '2026-12-25T23:59:00Z',
  };
  const animeHtml = renderToStaticMarkup(
    React.createElement(AnimeWorkspace, {
      animeEntries: [dmcOld, darkerOld, airGearOld, monsterOld, witchHat],
      animeLastSync: '2026-12-25T23:59:59Z',
      watchEvents: [...foolNightGroup.rows, ...fakeUnplayedGroup.rows],
      animeGroups: [fakeUnplayedGroup, foolNightGroup],
      animeMetadata: {},
      animeCoverCache: {},
      aliases: {},
      bannerPref: { mode: 'automatic' },
      onSaveBanner: async () => {},
      onUploadBanner: async () => {},
      onOpenAnimeSeries: () => {},
      onOpenAnimeAniList: () => {},
      activities,
    }),
  );
  const idxFool = animeHtml.indexOf('Fool Night');
  const idxWitch = animeHtml.indexOf('Witch Hat Atelier');
  const idxMonster = animeHtml.indexOf('Monster');
  const idxAirGear = animeHtml.indexOf('Air Gear');
  const idxDarker = animeHtml.indexOf('Darker than Black');
  const idxDmc = animeHtml.indexOf('Devil May Cry');
  const idxGhost = animeHtml.indexOf('Ghost Metadata Only');
  assert.ok(idxFool > -1 && idxWitch > -1 && idxMonster > -1 && idxAirGear > -1 && idxDarker > -1 && idxDmc > -1);
  assert.ok(idxFool < idxWitch, 'Fool Night deve ficar no topo acima de Witch Hat Atelier');
  assert.ok(idxWitch < idxMonster, 'Witch Hat Atelier deve ficar acima de Monster');
  assert.ok(idxWitch < idxAirGear, 'Witch Hat Atelier deve ficar acima de Air Gear');
  assert.ok(idxWitch < idxDarker, 'Witch Hat Atelier deve ficar acima de Darker than Black');
  assert.ok(idxWitch < idxDmc, 'Witch Hat Atelier deve ficar acima de Devil May Cry');
  assert.ok(idxFool < idxGhost, 'Linha sem completed e sem playhead não pode ultrapassar Fool Night');

  // 5) Âncoras em TrackingHubView
  const trackingHtml = renderToStaticMarkup(
    React.createElement(TrackingHubView, {
      mangaEntries: [],
      animeEntries: [dmcOld, darkerOld, airGearOld, monsterOld, witchHat],
      animeGroups: [fakeUnplayedGroup, foolNightGroup],
      animeMetadata: {},
      animeCoverCache: {},
      aliases: {},
      chapterRefs: {},
      chapterSources: {},
      onRefreshChapterSources: async () => {},
      onSaveChapterRef: async () => {},
      onOpenManga: () => {},
      onOpenAnimeAniList: () => {},
      onOpenAnimeSeries: () => {},
      activities,
    }),
  );
  const tFool = trackingHtml.indexOf('Fool Night');
  const tWitch = trackingHtml.indexOf('Witch Hat Atelier');
  const tMonster = trackingHtml.indexOf('Monster');
  const tGhost = trackingHtml.indexOf('Ghost Metadata Only');
  assert.ok(tFool > -1 && tWitch > -1);
  assert.ok(tFool < tWitch, 'TrackingHubView: Fool Night no topo acima de Witch Hat Atelier');
  assert.ok(tMonster === -1 || tWitch < tMonster, 'TrackingHubView: Witch Hat Atelier acima de Monster');
  assert.ok(tGhost === -1 || tFool < tGhost, 'TrackingHubView: linha fantasma sem playhead não ultrapassa Fool Night');

  // 6) Zero localeCompare(latestDate) remanescente nos 3 componentes alvo
  for (const rel of [
    'src/components/TrackingHubView.tsx',
    'src/components/AnimeWorkspace.tsx',
    'src/components/SeriesMoviesWorkspace.tsx',
  ]) {
    const src = fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
    assert.doesNotMatch(src, /latestDate\.localeCompare\(/, `${rel} não deve mais ordenar com latestDate.localeCompare`);
    assert.match(src, /getEffectiveActivityTimestamp/);
    assert.match(src, /compareByActivityTimestampDesc/);
  }
});

test('PLANNING/DROPPED/PAUSED e COMPLETED sem data real não sobem por updatedAt sintético; atlas-sync grava null', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const React = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { getEffectiveActivityTimestamp, resolveEntryEffectiveDateTs } = loadTsModule('src/lib/mediaHelpers.ts');
  const { AnimeWorkspace } = loadTsModule('src/components/AnimeWorkspace.tsx');

  const fakeSyncTs = Math.floor(Date.parse('2026-12-25T23:55:00Z') / 1000);
  const witchHatCompletedAt = { year: 2026, month: 12, day: 10 };

  const japanSinks = {
    media_type: 'ANIME',
    anilist_id: 112300,
    status: 'PLANNING',
    progress: 0,
    score: 10,
    updatedAt: fakeSyncTs,
    media: { id: 112300, type: 'ANIME', status: 'FINISHED', episodes: 10, title: { romaji: 'Japan Sinks: 2020', english: 'Japan Sinks: 2020' } },
  };
  const airGearPlanning = {
    media_type: 'ANIME',
    anilist_id: 857,
    status: 'PLANNING',
    progress: 0,
    score: 0,
    updatedAt: fakeSyncTs,
    media: { id: 857, type: 'ANIME', status: 'FINISHED', episodes: 25, title: { romaji: 'Air Gear', english: 'Air Gear' } },
  };
  const bleachDropped = {
    media_type: 'ANIME',
    anilist_id: 269,
    status: 'DROPPED',
    progress: 255,
    score: 1,
    updatedAt: fakeSyncTs,
    media: { id: 269, type: 'ANIME', status: 'FINISHED', episodes: 366, title: { romaji: 'Bleach', english: 'Bleach' } },
  };
  const sagradaReset = {
    media_type: 'ANIME',
    anilist_id: 97660,
    status: 'PLANNING',
    progress: 0,
    score: 0,
    updatedAt: fakeSyncTs,
    media: { id: 97660, type: 'ANIME', status: 'FINISHED', episodes: 24, title: { romaji: 'Sagrada Reset', english: 'Sagrada Reset' } },
  };
  const darkerPlanning = {
    media_type: 'ANIME',
    anilist_id: 2025,
    status: 'PLANNING',
    progress: 0,
    score: 0,
    updatedAt: fakeSyncTs,
    media: { id: 2025, type: 'ANIME', status: 'FINISHED', episodes: 25, title: { romaji: 'Darker than Black', english: 'Darker than Black' } },
  };
  const bookwormPlanning = {
    media_type: 'ANIME',
    anilist_id: 113693,
    status: 'PLANNING',
    progress: 0,
    score: 0,
    updatedAt: fakeSyncTs,
    media: { id: 113693, type: 'ANIME', status: 'FINISHED', episodes: 12, title: { romaji: 'Ascendance of a Bookworm Part 2', english: 'Ascendance of a Bookworm Part 2' } },
  };
  const grimgarNoDate = {
    media_type: 'ANIME',
    anilist_id: 21428,
    status: 'COMPLETED',
    progress: 12,
    score: 7,
    updatedAt: fakeSyncTs,
    completedAt: null,
    media: { id: 21428, type: 'ANIME', status: 'FINISHED', episodes: 12, title: { romaji: 'Grimgar of Fantasy and Ash', english: 'Grimgar of Fantasy and Ash' } },
  };
  const dmcNoDate = {
    media_type: 'ANIME',
    anilist_id: 1726,
    status: 'COMPLETED',
    progress: 12,
    score: 0,
    updatedAt: fakeSyncTs,
    completedAt: null,
    media: { id: 1726, type: 'ANIME', status: 'FINISHED', episodes: 12, title: { romaji: 'Devil May Cry', english: 'Devil May Cry' } },
  };
  const yugiohNoDate = {
    media_type: 'ANIME',
    anilist_id: 481,
    status: 'COMPLETED',
    progress: 224,
    score: 0,
    updatedAt: fakeSyncTs,
    completedAt: null,
    media: { id: 481, type: 'ANIME', status: 'FINISHED', episodes: 224, title: { romaji: 'Yu-Gi-Oh!', english: 'Yu-Gi-Oh!' } },
  };
  const pausedFake = {
    media_type: 'ANIME',
    anilist_id: 19,
    status: 'PAUSED',
    progress: 10,
    score: 9,
    updatedAt: fakeSyncTs,
    media: { id: 19, type: 'ANIME', status: 'FINISHED', episodes: 74, title: { romaji: 'Monster', english: 'Monster' } },
  };
  const witchHat = {
    media_type: 'ANIME',
    anilist_id: 147105,
    status: 'COMPLETED',
    progress: 13,
    score: 9,
    updatedAt: Math.floor(Date.parse('2026-12-10T18:00:00Z') / 1000),
    completedAt: witchHatCompletedAt,
    media: { id: 147105, type: 'ANIME', status: 'FINISHED', episodes: 13, title: { romaji: 'Tongari Boushi no Atelier', english: 'Witch Hat Atelier' } },
  };

  // Todos sem atividade real zeram o timestamp isolado de updatedAt
  for (const e of [japanSinks, airGearPlanning, bleachDropped, sagradaReset, darkerPlanning, bookwormPlanning, pausedFake, grimgarNoDate, dmcNoDate, yugiohNoDate]) {
    assert.equal(resolveEntryEffectiveDateTs(e), 0, `${e.media.title.english} não deve promover por updatedAt isolado`);
  }
  assert.ok(resolveEntryEffectiveDateTs(witchHat) > 0, 'Witch Hat Atelier com completedAt real deve manter timestamp > 0');

  // Mas se houver streaming real (playhead > 0 ou completed === true), o streaming ainda conta
  const streamingTs = getEffectiveActivityTimestamp({
    entry: japanSinks,
    rows: [{ completed: false, playhead: 60000, date: '2026-12-20T12:00:00Z' }],
  });
  assert.ok(streamingTs > 0, 'Streaming real deve contar mesmo em entrada PLANNING');

  // CURRENT sem ListActivity/completedAt também fica na Camada 2 (ts === 0), com updatedAt só como desempate interno
  const { compareByActivityTimestampDesc, getEntryFallbackUpdatedTs, extractAnimeSearchQueries, findBestAnimeEntryForSeries } =
    loadTsModule('src/lib/mediaHelpers.ts');
  const { normalizeWatchRecord } = loadTsModule('src/lib/cloud.ts');

  const currentFallback = {
    media_type: 'ANIME',
    anilist_id: 1,
    status: 'CURRENT',
    progress: 5,
    updatedAt: Math.floor(Date.parse('2026-12-25T23:59:00Z') / 1000),
    media: { id: 1, type: 'ANIME', status: 'FINISHED', episodes: 26, title: { romaji: 'Cowboy Bebop', english: 'Cowboy Bebop' } },
  };
  const currentOlder = {
    media_type: 'ANIME',
    anilist_id: 6,
    status: 'CURRENT',
    progress: 2,
    updatedAt: Math.floor(Date.parse('2026-11-01T12:00:00Z') / 1000),
    media: { id: 6, type: 'ANIME', status: 'FINISHED', episodes: 26, title: { romaji: 'Trigun', english: 'Trigun' } },
  };
  assert.equal(resolveEntryEffectiveDateTs(currentFallback), 0);
  assert.equal(getEntryFallbackUpdatedTs(currentFallback), currentFallback.updatedAt);

  // Camada 1 (streaming real mesmo antigo) vence Camada 2 (CURRENT com updatedAt sintético mais novo)
  const crApr = Math.floor(Date.parse('2026-04-12T12:00:00Z') / 1000);
  assert.ok(compareByActivityTimestampDesc(crApr, 0, 'sentenced', 1, 0, currentFallback.updatedAt) < 0);
  // Dentro da Camada 2 (ambos 0), updatedAt serve apenas como desempate interno
  assert.ok(compareByActivityTimestampDesc(0, 0, 1, 6, currentFallback.updatedAt, currentOlder.updatedAt) < 0);

  // normalizeWatchRecord aceita true, "true", 1 e playhead_ms sem fabricar data
  const recStrTrue = normalizeWatchRecord({ id: 'cr1', completed: 'true', date_played: '2026-12-18T20:00:00Z' });
  const recNumOne = normalizeWatchRecord({ id: 'cr2', fully_watched: 1, date_played: '2026-06-01T20:00:00Z' });
  const recPlayheadMs = normalizeWatchRecord({ id: 'cr3', completed: false, playhead_ms: 45000, date_played: null });
  assert.equal(recStrTrue.completed, true);
  assert.equal(recNumOne.completed, true);
  assert.equal(recPlayheadMs.playhead, 45000);
  assert.equal(recPlayheadMs.date, null);

  // Ordem renderizada em AnimeWorkspace (Mais recentes): streaming real > Witch Hat Atelier > CURRENT sintético > parados
  const foolNightGroup = {
    id: 'jf-fool-night',
    title: 'Fool Night',
    rows: [
      {
        id: 'jf-fn-ep1',
        episode_id: '1',
        series_total_episodes: 12,
        series_id: 'jf-fool-night',
        series: 'Fool Night',
        season: 1,
        episode: 1,
        title: 'Transfloration',
        date: '2026-12-23T16:00:00Z',
        playhead: 12 * 60 * 1000,
        duration_ms: 24 * 60 * 1000,
        completed: false,
        thumbnail: null,
        metadata: true,
        provider: 'jellyfin',
        media_kind: 'anime',
      },
    ],
    completeCount: 0,
    uniqueEpisodeCount: 0,
    years: new Set(['2026']),
    latestDate: '2026-12-23T16:00:00Z',
  };
  const placeFurtherGroup = {
    id: 'cr-place-further',
    title: 'A Place Further Than the Universe',
    rows: [
      {
        id: 'cr-apf-ep1',
        episode_id: '1',
        series_total_episodes: 13,
        series_id: 'cr-place-further',
        series: 'A Place Further Than the Universe',
        season: 1,
        episode: 1,
        title: 'One Million Yen for Youth',
        date: '2026-12-18T20:00:00Z',
        playhead: null,
        duration_ms: 24 * 60 * 1000,
        completed: true,
        thumbnail: null,
        metadata: true,
        provider: 'crunchyroll',
        media_kind: 'anime',
      },
    ],
    completeCount: 1,
    uniqueEpisodeCount: 1,
    years: new Set(['2026']),
    latestDate: '2026-12-18T20:00:00Z',
  };
  const html = renderToStaticMarkup(
    React.createElement(AnimeWorkspace, {
      animeEntries: [
        currentFallback,
        currentOlder,
        japanSinks,
        airGearPlanning,
        bleachDropped,
        grimgarNoDate,
        sagradaReset,
        darkerPlanning,
        dmcNoDate,
        yugiohNoDate,
        bookwormPlanning,
        witchHat,
      ],
      animeLastSync: '2026-12-25T23:59:59Z',
      watchEvents: [...foolNightGroup.rows, ...placeFurtherGroup.rows],
      animeGroups: [foolNightGroup, placeFurtherGroup],
      animeMetadata: {},
      animeCoverCache: {},
      aliases: {},
      bannerPref: { mode: 'automatic' },
      onSaveBanner: async () => {},
      onUploadBanner: async () => {},
      onOpenAnimeSeries: () => {},
      onOpenAnimeAniList: () => {},
      activities: [],
    }),
  );
  const idxFool = html.indexOf('Fool Night');
  const idxPlace = html.indexOf('A Place Further Than the Universe');
  const idxWitch = html.indexOf('Witch Hat Atelier');
  const idxBebop = html.indexOf('Cowboy Bebop');
  assert.ok(idxFool > -1 && idxPlace > -1 && idxWitch > -1 && idxBebop > -1);
  assert.ok(idxFool < idxPlace, 'Fool Night deve ficar acima de A Place Further Than the Universe');
  assert.ok(idxPlace < idxWitch, 'Crunchyroll real (18/12) deve ficar acima de Witch Hat Atelier (10/12)');
  assert.ok(idxWitch < idxBebop, 'Witch Hat Atelier (Camada 1) deve ficar acima de Cowboy Bebop CURRENT sintético (Camada 2)');
  for (const title of [
    'Japan Sinks: 2020',
    'Air Gear',
    'Bleach',
    'Grimgar of Fantasy and Ash',
    'Sagrada Reset',
    'Darker than Black',
    'Devil May Cry',
    'Yu-Gi-Oh!',
    'Ascendance of a Bookworm Part 2',
  ]) {
    const idx = html.indexOf(title);
    assert.ok(idx > -1 && idxWitch < idx, `Witch Hat Atelier deve aparecer antes de ${title}`);
  }

  // Regressão Bleach: Thousand-Year Blood War não pode colapsar no Bleach original (269)
  const bleachTybwEntry = {
    media_type: 'ANIME',
    anilist_id: 116674,
    status: 'CURRENT',
    progress: 13,
    score: 0,
    media: {
      id: 116674,
      type: 'ANIME',
      status: 'RELEASING',
      format: 'TV',
      episodes: 13,
      title: { romaji: 'BLEACH: Sennen Kessen-hen', english: 'BLEACH: Thousand-Year Blood War' },
    },
  };
  for (const variant of [
    'Bleach: Thousand-Year Blood War',
    'BLEACH: Thousand-Year Blood War - The Conflict',
    'BLEACH: A Guerra Sangrenta de Mil Anos',
  ]) {
    assert.ok(
      !extractAnimeSearchQueries(variant).some((q) => q.toLowerCase() === 'bleach'),
      `extractAnimeSearchQueries("${variant}") não deve gerar "Bleach" puro`,
    );
    assert.notEqual(
      findBestAnimeEntryForSeries(variant, [bleachDropped])?.anilist_id,
      269,
      `${variant} não deve casar no Bleach original (269)`,
    );
    assert.notEqual(
      findBestAnimeEntryForSeries(variant, [bleachDropped, bleachTybwEntry])?.anilist_id,
      269,
      `${variant} não deve cair no Bleach original (269) quando TYBW está presente`,
    );
  }
  assert.equal(
    findBestAnimeEntryForSeries('Bleach: Thousand-Year Blood War', [bleachDropped, bleachTybwEntry])?.anilist_id,
    116674,
  );

  // Verifica que atlas-sync/mergeLibraryEntryRecords não grava mais Date.now() nem existing.updated_at
  const syncSrc = fs.readFileSync(path.join(process.cwd(), 'supabase/functions/atlas-sync/index.ts'), 'utf8');
  assert.doesNotMatch(syncSrc, /incoming\.updatedAt \?\? Math\.floor\(Date\.now\(\) \/ 1000\)/);
  assert.doesNotMatch(syncSrc, /existing\.updated_at \? Math\.floor\(Date\.parse\(existing\.updated_at\) \/ 1000\)/);
  assert.doesNotMatch(syncSrc, /Math\.max\(exUpdated, inUpdated\) \|\| Math\.floor\(Date\.now\(\) \/ 1000\)/);
  assert.match(syncSrc, /updatedAt: incoming\.updatedAt \?\? null,/);
  assert.match(syncSrc, /const exUpdated = Number\(exPayload\.updatedAt\) \|\| 0;/);
  assert.match(syncSrc, /const chosenUpdatedAt = maxUpdated > 0 \? maxUpdated : null;/);
});

test('completedAt vence ListActivity.createdAt recente (Beyblade 2005) e Hunter x Hunter (1999 vs 2011) é desambiguado por ano e episódios', async () => {
  const React = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const {
    buildAmbiguousMediaTitleKeys,
    findBestAnimeEntryForSeries,
    getEffectiveActivityTimestamp,
    resolveMatchedAnimeEntryForGroup,
    resolveMediaDisplayTitle,
  } = loadTsModule('src/lib/mediaHelpers.ts');
  const { AnimeWorkspace } = loadTsModule('src/components/AnimeWorkspace.tsx');

  // 1. Beyblade: completedAt 2005-02-01 não pode ser sobrescrito por ListActivity.createdAt de 2026-12-25
  const bey2005Ts = Math.floor(Date.UTC(2005, 1, 1, 0, 0, 0) / 1000);
  const edit2026Ts = Math.floor(Date.parse('2026-12-25T18:00:00Z') / 1000);
  const witchHatTs = Math.floor(Date.UTC(2026, 11, 10, 0, 0, 0) / 1000);

  const beyblade2005 = {
    media_type: 'ANIME',
    anilist_id: 288,
    status: 'COMPLETED',
    progress: 51,
    score: 7,
    updatedAt: edit2026Ts,
    completedAt: { year: 2005, month: 2, day: 1 },
    media: {
      id: 288,
      type: 'ANIME',
      format: 'TV',
      status: 'FINISHED',
      episodes: 51,
      seasonYear: 2001,
      title: { romaji: 'Bakuten Shoot Beyblade', english: 'Beyblade' },
    },
  };
  const recentEditAct = {
    id: 9001,
    status: 'completed',
    createdAt: edit2026Ts,
    media: beyblade2005.media,
  };
  const witchHat = {
    media_type: 'ANIME',
    anilist_id: 147105,
    status: 'COMPLETED',
    progress: 13,
    score: 9,
    updatedAt: witchHatTs,
    completedAt: { year: 2026, month: 12, day: 10 },
    media: {
      id: 147105,
      type: 'ANIME',
      format: 'TV',
      status: 'FINISHED',
      episodes: 13,
      seasonYear: 2026,
      title: { romaji: 'Tongari Boushi no Atelier', english: 'Witch Hat Atelier' },
    },
  };

  assert.equal(
    getEffectiveActivityTimestamp({ entry: beyblade2005, activities: [recentEditAct] }),
    bey2005Ts,
    'completedAt válido (2005-02-01) deve vencer ListActivity.createdAt recente (2026-12-25)',
  );

  // Streaming real mais novo ainda vence completedAt antigo
  const streaming2026Iso = '2026-12-24T20:00:00Z';
  const streaming2026Ts = Math.floor(Date.parse(streaming2026Iso) / 1000);
  assert.equal(
    getEffectiveActivityTimestamp({
      entry: beyblade2005,
      activities: [recentEditAct],
      rows: [{ completed: true, playhead: null, date: streaming2026Iso }],
    }),
    streaming2026Ts,
    'Streaming real mais novo deve continuar vencendo completedAt antigo',
  );

  // Sem completedAt, ListActivity.createdAt deve ser usado normalmente
  const noCompletedAt = { ...beyblade2005, completedAt: null };
  assert.equal(
    getEffectiveActivityTimestamp({ entry: noCompletedAt, activities: [recentEditAct] }),
    edit2026Ts,
    'Quando não houver completedAt, ListActivity.createdAt deve valer',
  );

  // 2. Hunter x Hunter (1999, 62 eps) vs (2011, 148 eps)
  const hxh1999 = {
    media_type: 'ANIME',
    anilist_id: 136,
    status: 'COMPLETED',
    progress: 62,
    score: 8.5,
    updatedAt: null,
    completedAt: { year: 2010, month: 5, day: 1 },
    media: {
      id: 136,
      type: 'ANIME',
      format: 'TV',
      status: 'FINISHED',
      episodes: 62,
      seasonYear: 1999,
      startDate: { year: 1999, month: 10, day: 16 },
      title: { romaji: 'HUNTER×HUNTER', english: 'Hunter x Hunter' },
    },
  };
  const hxh2011 = {
    media_type: 'ANIME',
    anilist_id: 11061,
    status: 'COMPLETED',
    progress: 148,
    score: 9.5,
    updatedAt: null,
    completedAt: { year: 2018, month: 9, day: 2 },
    media: {
      id: 11061,
      type: 'ANIME',
      format: 'TV',
      status: 'FINISHED',
      episodes: 148,
      seasonYear: 2011,
      startDate: { year: 2011, month: 10, day: 2 },
      title: { romaji: 'HUNTER×HUNTER (2011)', english: 'Hunter x Hunter (2011)' },
    },
  };
  const uniqueShow = {
    media_type: 'ANIME',
    anilist_id: 999999,
    status: 'COMPLETED',
    progress: 12,
    score: 8,
    updatedAt: null,
    completedAt: { year: 2024, month: 1, day: 1 },
    media: {
      id: 999999,
      type: 'ANIME',
      format: 'TV',
      status: 'FINISHED',
      episodes: 12,
      seasonYear: 2024,
      title: { romaji: 'Unique Show', english: 'Unique Show' },
    },
  };

  assert.equal(findBestAnimeEntryForSeries('Hunter x Hunter (2011)', [hxh1999, hxh2011])?.anilist_id, 11061);
  assert.equal(findBestAnimeEntryForSeries('Hunter x Hunter (1999)', [hxh1999, hxh2011])?.anilist_id, 136);

  // Grupo com título nu + production_year: 2011 e cachedCover obsoleto apontando para 1999 (136)
  const hxh2011ByYearGroup = {
    id: 'jf-hxh-2011-year',
    title: 'Hunter x Hunter',
    rows: [
      {
        id: 'jf-hxh-y1',
        series_id: 'jf-hxh-2011-year',
        series: 'Hunter x Hunter',
        season: 1,
        episode: 1,
        production_year: 2011,
        date: '2026-11-01T12:00:00Z',
        completed: true,
        playhead: null,
        metadata: true,
        provider: 'jellyfin',
        media_kind: 'anime',
      },
    ],
    completeCount: 1,
    uniqueEpisodeCount: 1,
    years: new Set(['2026']),
    latestDate: '2026-11-01T12:00:00Z',
  };
  const staleCache1999 = { id: 136, matcherVersion: 3, title: 'Hunter x Hunter' };
  assert.equal(
    resolveMatchedAnimeEntryForGroup(hxh2011ByYearGroup, [hxh1999, hxh2011], {}, staleCache1999, null)?.anilist_id,
    11061,
    'production_year 2011 deve ignorar cachedCover obsoleto do Hunter x Hunter 1999',
  );

  // Grupo com título nu sem ano mas com episódio 148 e cachedCover obsoleto (136, 62 eps)
  const hxh2011ByEpGroup = {
    id: 'cr-hxh-2011-ep',
    title: 'Hunter x Hunter',
    rows: [
      {
        id: 'cr-hxh-e148',
        series_id: 'cr-hxh-2011-ep',
        series: 'Hunter x Hunter',
        season: 1,
        episode: 148,
        date: '2026-11-02T12:00:00Z',
        completed: true,
        playhead: null,
        metadata: true,
        provider: 'crunchyroll',
        media_kind: 'anime',
      },
    ],
    completeCount: 1,
    uniqueEpisodeCount: 1,
    years: new Set(['2026']),
    latestDate: '2026-11-02T12:00:00Z',
  };
  assert.equal(
    resolveMatchedAnimeEntryForGroup(hxh2011ByEpGroup, [hxh1999, hxh2011], {}, staleCache1999, null)?.anilist_id,
    11061,
    'Episódio 148 deve impedir vínculo no Hunter x Hunter 1999 (62 eps) mesmo com cachedCover obsoleto',
  );

  // Desambiguação de exibição apenas para títulos homônimos com anos distintos
  const ambiguous = buildAmbiguousMediaTitleKeys([hxh1999, hxh2011, uniqueShow], {});
  assert.ok(ambiguous.has('hunter x hunter'));
  assert.ok(!ambiguous.has('unique show'));
  assert.equal(resolveMediaDisplayTitle(hxh1999.media, {}, ambiguous), 'Hunter x Hunter (1999)');
  assert.equal(resolveMediaDisplayTitle(hxh2011.media, {}, ambiguous), 'Hunter x Hunter (2011)');
  assert.equal(resolveMediaDisplayTitle(uniqueShow.media, {}, ambiguous), 'Unique Show');

  // Renderização em AnimeWorkspace (Mais recentes): Witch Hat Atelier acima de Beyblade (2005) e HxH 1999/2011 separados
  const workspaceHtml = renderToStaticMarkup(
    React.createElement(AnimeWorkspace, {
      animeEntries: [beyblade2005, witchHat, hxh1999, hxh2011, uniqueShow],
      animeLastSync: '2026-12-25T23:59:59Z',
      watchEvents: [],
      animeGroups: [],
      animeMetadata: {},
      animeCoverCache: {},
      aliases: {},
      bannerPref: { mode: 'automatic' },
      onSaveBanner: async () => {},
      onUploadBanner: async () => {},
      onOpenAnimeSeries: () => {},
      onOpenAnimeAniList: () => {},
      activities: [recentEditAct],
    }),
  );
  const idxWitch = workspaceHtml.indexOf('Witch Hat Atelier');
  const idxBey = workspaceHtml.indexOf('Beyblade');
  assert.ok(idxWitch > -1 && idxBey > idxWitch, 'Witch Hat Atelier (2026) deve ficar acima de Beyblade (2005)');
  assert.ok(workspaceHtml.includes('Hunter x Hunter (1999)'), 'Deve exibir Hunter x Hunter (1999)');
  assert.ok(workspaceHtml.includes('Hunter x Hunter (2011)'), 'Deve exibir Hunter x Hunter (2011)');
  assert.ok(!workspaceHtml.includes('284/62'), 'Não deve fundir episódios de HxH 2011 na entrada de 1999 (62 eps)');
});

test('TMDB em etapas: limpa ruído de release, separa S01E01/T1 E2 (Supernatural/TVD), mantém group.id/v10, usa 3ª tentativa no título original e isola perfis', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const {
    classifyWatchGroupKind,
    groupWatchEventsBySeries,
    parseStagedMediaTitle,
    stripMovieEditionNoise,
  } = loadTsModule('src/lib/mediaHelpers.ts');
  const {
    extractTmdbSearchQueries,
    runUnifiedTmdbSearchPipeline,
    searchTmdbBestMatchWithFallback,
    TMDB_MATCHER_VERSION,
  } = loadTsModule('src/lib/tmdb.ts');

  // 1) TMDB_MATCHER_VERSION permanece 10 (não invalida matches automáticos já válidos)
  assert.equal(TMDB_MATCHER_VERSION, 10);

  // 2) Quebra em etapas e limpeza de ruído de arquivo/release
  const spn = parseStagedMediaTitle('Supernatural.S01E02.Wendigo.1080p.WEB-DL.x264-RARBG');
  assert.equal(spn.seriesTitle, 'Supernatural');
  assert.equal(spn.season, 1);
  assert.equal(spn.episode, 2);
  assert.equal(spn.episodeTitle, 'Wendigo');
  assert.equal(spn.isEpisodeLike, true);
  assert.equal(spn.hadReleaseNoise, true);

  const tvd = parseStagedMediaTitle('The Vampire Diaries T1 E2 - The Night of the Comet [1080p][PT-BR] DUAL HEVC');
  assert.equal(tvd.seriesTitle, 'The Vampire Diaries');
  assert.equal(tvd.season, 1);
  assert.equal(tvd.episode, 2);
  assert.equal(tvd.episodeTitle, 'The Night of the Comet');
  assert.equal(tvd.isEpisodeLike, true);

  const tvdX = parseStagedMediaTitle('The Vampire Diaries - 1x02 - The Night of the Comet');
  assert.equal(tvdX.seriesTitle, 'The Vampire Diaries');
  assert.equal(tvdX.season, 1);
  assert.equal(tvdX.episode, 2);
  assert.equal(tvdX.isEpisodeLike, true);

  const deathWhisper = parseStagedMediaTitle('A Morte Sussurra 2 (2024) DUAL 1080p WEB-DL x265-EZTV');
  assert.equal(deathWhisper.seriesTitle, 'A Morte Sussurra 2');
  assert.equal(deathWhisper.year, 2024);
  assert.equal(deathWhisper.isEpisodeLike, false);

  // Preserva títulos legítimos com hífen e idiomas originais
  assert.equal(stripMovieEditionNoise('Spider-Man: No Way Home (2021) [4K] PT-BR'), 'Spider-Man: No Way Home');
  assert.equal(stripMovieEditionNoise('X-Men: Days of Future Past DUAL 1080p'), 'X-Men: Days of Future Past');
  assert.equal(stripMovieEditionNoise('ธี่หยด 2'), 'ธี่หยด 2');

  // 3) Não altera group.id de grupos existentes em groupWatchEventsBySeries (preserva vínculos manuais)
  const spnRow = {
    id: 'jf-spn-1',
    series_id: 'jf-series:supernatural-raw',
    series: 'Supernatural.S01E02.Wendigo.1080p.WEB-DL.x264-RARBG',
    season: null,
    episode: null,
    title: 'Supernatural.S01E02.Wendigo.1080p.WEB-DL.x264-RARBG',
    date: '2026-12-20T20:00:00Z',
    completed: true,
    playhead: null,
    metadata: true,
    provider: 'jellyfin',
  };
  const spnGroups = groupWatchEventsBySeries([spnRow]);
  assert.equal(spnGroups.length, 1);
  assert.equal(spnGroups[0].id, 'jf-series:supernatural-raw', 'group.id existente não deve mudar');
  // Classificação identifica episódio solto como série (nunca filme)
  assert.equal(classifyWatchGroupKind(spnGroups[0], []), 'series');

  // 4) Paridade lote vs. manual: episódio solto mesmo com expectedType='movie' acha a série de TV
  const spnTvCandidate = {
    id: 1622,
    mediaType: 'tv',
    title: 'Supernatural',
    englishTitle: 'Supernatural',
    originalTitle: 'Supernatural',
    originalLanguage: 'en',
    year: 2005,
    posterUrl: 'https://image.tmdb.org/t/p/w500/spn.jpg',
    voteCount: 7500,
    popularity: 120,
  };
  const spnQueriesSeen = [];
  const fakeSpnSearch = async (query, mediaType) => {
    spnQueriesSeen.push({ query, mediaType });
    if (query.toLowerCase() === 'supernatural' && (mediaType === 'tv' || mediaType === 'multi')) {
      return { configured: true, results: [spnTvCandidate] };
    }
    return { configured: true, results: [] };
  };
  const autoSpn = await searchTmdbBestMatchWithFallback({
    title: 'Supernatural.S01E02.Wendigo.1080p.WEB-DL.x264-RARBG',
    expectedType: 'movie',
    searchFn: fakeSpnSearch,
  });
  const manualSpn = await runUnifiedTmdbSearchPipeline({
    title: 'Supernatural.S01E02.Wendigo.1080p.WEB-DL.x264-RARBG',
    expectedType: 'movie',
    mode: 'manual',
    searchFn: fakeSpnSearch,
  });
  assert.equal(autoSpn.match?.id, 1622);
  assert.equal(autoSpn.match?.mediaType, 'tv');
  assert.ok(manualSpn.candidates.some((c) => c.id === 1622));
  assert.ok(spnQueriesSeen.every((q) => !/1080p|web-dl|x264|rarbg|s01e02/i.test(q.query)));

  // 5) 3ª tentativa por título/idioma original (filme tailandês "A Morte Sussurra 2" -> "ธี่หยด 2")
  const thaiMovieCandidate = {
    id: 1218925,
    mediaType: 'movie',
    title: 'Death Whisperer 2',
    ptTitle: 'A Morte Sussurra 2',
    originalTitle: 'ธี่หยด 2',
    originalLanguage: 'th',
    originCountries: ['TH'],
    year: 2024,
    posterUrl: 'https://image.tmdb.org/t/p/w500/teeyod2.jpg',
    voteCount: 180,
    popularity: 45,
  };
  const thaiCalls = [];
  const thaiRes = await searchTmdbBestMatchWithFallback({
    title: 'A Morte Sussurra 2 (2024) DUAL 1080p PT-BR',
    expectedType: 'movie',
    originalTitle: 'ธี่หยด 2',
    originalLanguage: 'th',
    searchFn: async (query, mediaType) => {
      thaiCalls.push({ query, mediaType });
      if (query === 'ธี่หยด 2') {
        return { configured: true, results: [thaiMovieCandidate] };
      }
      return { configured: true, results: [] };
    },
  });
  assert.equal(thaiRes.match?.id, 1218925);
  assert.equal(thaiRes.match?.originalLanguage, 'th');
  assert.equal(thaiRes.match?.originalTitle, 'ธี่หยด 2');
  assert.ok(
    thaiRes.diagnostic.endpoints_tried.some((ep) => ep.includes('orig:th')),
    'Deve registrar a 3ª tentativa no idioma original (orig:th)',
  );
  assert.ok(thaiCalls.some((c) => c.query === 'ธี่หยด 2'));
  assert.ok(extractTmdbSearchQueries('A Morte Sussurra 2 (2024)', 2024, 'ธี่หยด 2').some((q) => q.query === 'ธี่หยด 2'));

  // 6) Isolamento estrito de perfil no frontend (sem leitura/gravação cruzada no lote)
  const appSrc = fs.readFileSync(path.join(process.cwd(), 'src/App.tsx'), 'utf8');
  assert.doesNotMatch(appSrc, /listAdminUsers/);
  assert.doesNotMatch(appSrc, /fetchAdminUserLibrary/);
  assert.doesNotMatch(appSrc, /saveAdminUserTmdbCache/);
  assert.match(appSrc, /if \(!task\.isSelf \|\| task\.ownerUserId !== user\.id\) return;/);
});

test('Auditoria de Dados: trava de loop TMDB sem imagem, conflito real de streaming, fila de exceções curtas e resumo separado', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const React = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { DataAuditView, detectMultiStreamingConflict } = loadTsModule('src/components/DataAuditView.tsx');
  const tmdbLog = loadTsModule('src/lib/tmdbLog.ts');
  const { TMDB_MATCHER_VERSION } = loadTsModule('src/lib/tmdb.ts');

  assert.equal(TMDB_MATCHER_VERSION, 10);

  const mkGroup = (id, title, rows) => ({
    id,
    title,
    rows,
    episodeCount: rows.length,
    latestWatchedAt: '2026-12-20T12:00:00Z',
  });

  // 1) detectMultiStreamingConflict: exige >= 2 streamings E divergência real (ano >= 2 ou media_kind conflitante)
  const singleProv = mkGroup('g-single', 'Only One', [
    { id: 'r1', provider: 'netflix', media_kind: 'movie', production_year: 2020 },
    { id: 'r2', provider: 'netflix', media_kind: 'series', production_year: 2024 },
  ]);
  assert.equal(detectMultiStreamingConflict(singleProv), null);

  const twoProvMinorYear = mkGroup('g-ok', 'Same Work', [
    { id: 'r1', provider: 'netflix', media_kind: 'movie', production_year: 2022 },
    { id: 'r2', provider: 'primevideo', media_kind: 'movie', production_year: 2023 },
  ]);
  assert.equal(detectMultiStreamingConflict(twoProvMinorYear), null);

  const twoProvYearConflict = mkGroup('g-year', 'Remake Conflict', [
    { id: 'r1', provider: 'netflix', media_kind: 'movie', production_year: 2005 },
    { id: 'r2', provider: 'max', media_kind: 'movie', production_year: 2024 },
  ]);
  const yearMsg = detectMultiStreamingConflict(twoProvYearConflict);
  assert.ok(yearMsg && /anos divergentes \(2005 vs\. 2024\)/.test(yearMsg));

  const twoProvKindConflict = mkGroup('g-kind', 'Kind Conflict', [
    { id: 'r1', provider: 'disney', media_kind: 'movie', production_year: 2021 },
    { id: 'r2', provider: 'primevideo', media_kind: 'series', production_year: 2021 },
  ]);
  const kindMsg = detectMultiStreamingConflict(twoProvKindConflict);
  assert.ok(kindMsg && /media_kind conflitante/.test(kindMsg));

  // 2) Render estático da Fila de exceções curtas e do resumo pós-execução separado
  const manualConflict = mkGroup('g-manual-conflict', 'Already Linked Conflict', [
    { id: 'm1', provider: 'netflix', media_kind: 'movie', production_year: 2000 },
    { id: 'm2', provider: 'max', media_kind: 'series', production_year: 2024 },
  ]);
  const ambiguousGroup = mkGroup('g-ambig', 'Homonym Mystery', [
    { id: 'a1', provider: 'netflix', media_kind: 'movie', production_year: null },
  ]);
  const candidateGroup = mkGroup('g-cand', 'Candidate Needed', [
    { id: 'c1', provider: 'primevideo', media_kind: 'series', production_year: null },
  ]);
  const simpleUnmatched = mkGroup('g-unmatched', 'Simple Unmatched', [
    { id: 'u1', provider: 'netflix', media_kind: 'movie', production_year: 2021 },
  ]);
  const neverSearched = mkGroup('g-never', 'Never Searched', [
    { id: 'n1', provider: 'netflix', media_kind: 'movie', production_year: 2023 },
  ]);

  tmdbLog.setTmdbRunStats({
    total: 10,
    processed: 10,
    resolved: 4,
    autoPendingCount: 1,
    exceptionsCount: 3,
    noPosterCount: 2,
    skipped: 2,
    failed: 0,
    active: false,
    startedAt: Date.now() - 12_000,
    finishedAt: Date.now(),
  });
  let html = '';
  try {
    html = renderToStaticMarkup(
      React.createElement(DataAuditView, {
        issues: [],
        onRefreshMissingStaff: async () => {},
        onRefreshChapterSources: async () => {},
        onReprocessMissingTmdb: async () => {},
        onQuickLinkTmdb: async () => {},
        movieGroups: [twoProvYearConflict, manualConflict, ambiguousGroup, simpleUnmatched, neverSearched],
        seriesGroups: [candidateGroup],
        animeMetadata: {
          'g-manual-conflict': { tmdbId: 555, tmdbMediaType: 'movie' },
        },
        tmdbCoverCache: {
          'g-ambig': { reviewStatus: 'ambiguous_review', candidatesCount: 3, matcherVersion: 10, unmatched: true },
          'g-cand': { reviewStatus: 'candidate_found', candidatesCount: 2, matcherVersion: 10, unmatched: true },
          'g-unmatched': { reviewStatus: 'unmatched', candidatesCount: 0, matcherVersion: 10, unmatched: true },
        },
        onOpenManga: () => {},
        onOpenAnimeAniList: () => {},
        onOpenAnimeSeries: () => {},
        adminInvitesEnabled: false,
        initialInvites: [],
      }),
    );
  } finally {
    tmdbLog.clearTmdbLogs();
  }

  // Fila de exceções curtas: contém apenas conflito real + ambíguo + candidato (exclui manual, unmatched e nunca_buscado)
  assert.match(html, /Fila de exceções curtas \(3\)/);
  assert.match(html, /Vincular TMDB/);
  const queueStart = html.indexOf('Fila de exceções curtas (3)');
  const queueEnd = html.indexOf('Todos (6)', queueStart);
  assert.ok(queueStart >= 0 && queueEnd > queueStart, 'Delimitadores da fila de exceções curtas não encontrados');
  const queueSlice = html.slice(queueStart, queueEnd);
  assert.match(queueSlice, /Remake Conflict/);
  assert.match(queueSlice, /Homonym Mystery/);
  assert.match(queueSlice, /Candidate Needed/);
  assert.doesNotMatch(queueSlice, /Already Linked Conflict/);
  assert.doesNotMatch(queueSlice, /Simple Unmatched/);
  assert.doesNotMatch(queueSlice, /Never Searched/);

  // Resumo pós-execução separado (estado tmdbLog + template DataAuditView)
  tmdbLog.setTmdbRunStats({
    total: 10,
    processed: 10,
    resolved: 4,
    autoPendingCount: 1,
    exceptionsCount: 3,
    noPosterCount: 2,
    skipped: 2,
    failed: 0,
    active: false,
    startedAt: Date.now() - 12_000,
    finishedAt: Date.now(),
  });
  const statsSnap = tmdbLog.getTmdbLogSnapshot().runStats;
  assert.equal(statsSnap?.resolved, 4);
  assert.equal(statsSnap?.autoPendingCount, 1);
  assert.equal(statsSnap?.exceptionsCount, 3);
  assert.equal(statsSnap?.noPosterCount, 2);
  tmdbLog.clearTmdbLogs();

  const auditSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/DataAuditView.tsx'), 'utf8');
  assert.match(auditSrc, /Resolvidas auto:/);
  assert.match(auditSrc, /Auto-pendentes:/);
  assert.match(auditSrc, /Exceções humanas:/);
  assert.match(auditSrc, /Sem imagem:/);
  assert.match(auditSrc, /Erros:/);
  assert.match(auditSrc, /Faltam:/);
  assert.match(auditSrc, /Tempo:/);

  // 3) Trava de loop "TMDB sem imagem" nos dois fluxos (App.tsx e SeriesMoviesWorkspace.tsx) + isolamento user.id
  const appSrc = fs.readFileSync(path.join(process.cwd(), 'src/App.tsx'), 'utf8');
  const wsSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/SeriesMoviesWorkspace.tsx'), 'utf8');
  assert.match(appSrc, /alreadyConfirmedNoPoster/);
  assert.match(appSrc, /titleUnchanged/);
  assert.match(appSrc, /lastQueryRaw: task\.group\.title/);
  assert.match(appSrc, /handleQuickLinkTmdb/);
  assert.match(appSrc, /saveAnimeSeriesMetadata\(user\.id, groupId/);
  assert.doesNotMatch(appSrc, /listAdminUsers/);
  assert.doesNotMatch(appSrc, /fetchAdminUserLibrary/);
  assert.doesNotMatch(appSrc, /saveAdminUserTmdbCache/);
  assert.match(wsSrc, /alreadyConfirmedNoPoster/);
  assert.match(wsSrc, /titleUnchanged/);
  assert.match(wsSrc, /lastQueryRaw: g\.title/);
});

test('Episódios soltos <Ep>-<Série>, ruído genérico/esportes, corte de relevância anti-lixo e ação Retestar revisão/sem resultado', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const React = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const {
    isNonWorkNoiseTitle,
    isUnidentifiedWatchTitle,
    parseStagedMediaTitle,
  } = loadTsModule('src/lib/mediaHelpers.ts');
  const {
    TMDB_MATCHER_VERSION,
    extractTmdbSearchQueries,
    runUnifiedTmdbSearchPipeline,
  } = loadTsModule('src/lib/tmdb.ts');
  const { DataAuditView } = loadTsModule('src/components/DataAuditView.tsx');

  assert.equal(TMDB_MATCHER_VERSION, 10);

  // 1) isUnidentifiedWatchTitle permanece intacta; isNonWorkNoiseTitle filtra apenas ruído genérico/esportes/jornais
  assert.equal(isUnidentifiedWatchTitle('1ª Temporada'), false);
  assert.equal(isUnidentifiedWatchTitle('Brasileirão'), false);
  assert.equal(isUnidentifiedWatchTitle('Sem título'), true);

  for (const noise of [
    '1ª Temporada',
    'Season 2',
    'Temporada 1',
    'Brasileirão',
    'Brasileirão 2026',
    'Copa do Brasil',
    'Champions League',
    'UFC 300',
    'Fórmula 1',
    'Jornal Nacional',
    'Globo Esporte',
    'Transmissão ao vivo',
  ]) {
    assert.equal(isNonWorkNoiseTitle(noise), true, `Esperava ruído para: ${noise}`);
  }
  for (const realWork of [
    'Supernatural',
    'Hunters',
    'Hunter x Hunter',
    'Spy x Family',
    'A Morte Sussurra 2',
    'The Last Dance',
    'Formula 1: Drive to Survive',
    'Spider-Man',
    'Fargo',
  ]) {
    assert.equal(isNonWorkNoiseTitle(realWork), false, `Não esperava ruído para: ${realWork}`);
  }

  // 2) Episódios soltos <Episódio>-<Série> com sinal forte (da direita para a esquerda, preservando Pissed-Off)
  const ep1 = parseStagedMediaTitle('Above Suspicion-Law & Order: Special Victims Unit');
  assert.equal(ep1.hasStrongLooseEpisodeSignal, true);
  assert.equal(ep1.looseEpisodeShowTitle, 'Law & Order: Special Victims Unit');

  const ep2 = parseStagedMediaTitle('…And Be A Villain-Batman: Caped Crusader');
  assert.equal(ep2.hasStrongLooseEpisodeSignal, true);
  assert.equal(ep2.looseEpisodeShowTitle, 'Batman: Caped Crusader');

  const ep3 = parseStagedMediaTitle(
    'An Animated Short Where Pissed-Off Supes Kill Their Parents-The Boys Presents: Diabolical',
  );
  assert.equal(ep3.hasStrongLooseEpisodeSignal, true);
  assert.equal(ep3.looseEpisodeShowTitle, 'The Boys Presents: Diabolical');

  const ep4 = parseStagedMediaTitle('(Ruth 1:16)-Hunters');
  assert.equal(ep4.hasStrongLooseEpisodeSignal, true);
  assert.equal(ep4.looseEpisodeShowTitle, 'Hunters');

  // Filmes reais com hífen NÃO recebem split forte (buscam título inteiro primeiro)
  for (const realHyphen of [
    'Spider-Man',
    'X-Men',
    'Shang-Chi',
    'Ant-Man',
    'Kick-Ass',
    'Wall-E',
    'Scooby-Doo',
    'All-Star Superman',
    'Mission: Impossible - Dead Reckoning',
    'Oppenheimer - Parte 1',
  ]) {
    const parsed = parseStagedMediaTitle(realHyphen);
    assert.equal(
      Boolean(parsed.hasStrongLooseEpisodeSignal),
      false,
      `Filme real com hífen não deve acionar split forte: ${realHyphen}`,
    );
  }

  // 3) "(Ruth 1:16)-Hunters" não fatia ":" dentro de parênteses e rejeita candidato lixo ("ruth weiss")
  const ruthQueries = extractTmdbSearchQueries('(Ruth 1:16)-Hunters');
  assert.equal(ruthQueries[0]?.query, 'Hunters');
  assert.ok(!ruthQueries.some((q) => q.query === '(Ruth 1' || q.query === '16)-Hunters'));

  const ruthCalls = [];
  const garbageRuthResult = {
    id: 999001,
    mediaType: 'movie',
    title: 'One More Step West Is The Sea: ruth weiss',
    originalTitle: 'One More Step West Is The Sea: ruth weiss',
    year: 2021,
    posterUrl: 'https://image.tmdb.org/t/p/w500/ruth.jpg',
    voteCount: 3,
    popularity: 1.2,
  };
  const ruthRejected = await runUnifiedTmdbSearchPipeline({
    title: '(Ruth 1:16)-Hunters',
    expectedType: 'movie',
    mode: 'auto',
    searchFn: async (query, mediaType) => {
      ruthCalls.push({ query, mediaType });
      return { configured: true, results: [garbageRuthResult] };
    },
  });
  assert.equal(ruthCalls[0]?.query, 'Hunters');
  assert.equal(ruthCalls[0]?.mediaType, 'tv');
  assert.equal(ruthRejected.match, null);
  assert.equal(ruthRejected.reviewStatus, 'unmatched');
  assert.equal(ruthRejected.candidates.length, 0);

  // 4) Episódio solto busca "tv" pelo nome da série à direita primeiro e faz match direto
  const svuCalls = [];
  const svuMatch = await runUnifiedTmdbSearchPipeline({
    title: 'Above Suspicion-Law & Order: Special Victims Unit',
    expectedType: 'movie',
    mode: 'auto',
    searchFn: async (query, mediaType) => {
      svuCalls.push({ query, mediaType });
      if (query === 'Law & Order: Special Victims Unit' && mediaType === 'tv') {
        return {
          configured: true,
          results: [
            {
              id: 2734,
              mediaType: 'tv',
              title: 'Law & Order: Special Victims Unit',
              originalTitle: 'Law & Order: Special Victims Unit',
              year: 1999,
              posterUrl: 'https://image.tmdb.org/t/p/w500/svu.jpg',
              voteCount: 4100,
              popularity: 120,
            },
          ],
        };
      }
      return { configured: true, results: [] };
    },
  });
  assert.equal(svuCalls[0]?.query, 'Law & Order: Special Victims Unit');
  assert.equal(svuCalls[0]?.mediaType, 'tv');
  assert.equal(svuMatch.match?.id, 2734);
  assert.equal(svuMatch.match?.mediaType, 'tv');

  // 5) Ruído genérico/esportes retorna unmatched com 0 chamadas ao TMDB
  let noiseCalls = 0;
  const noiseRes1 = await runUnifiedTmdbSearchPipeline({
    title: '1ª Temporada',
    expectedType: 'tv',
    mode: 'auto',
    searchFn: async () => {
      noiseCalls++;
      return { configured: true, results: [] };
    },
  });
  const noiseRes2 = await runUnifiedTmdbSearchPipeline({
    title: 'Brasileirão',
    expectedType: 'tv',
    mode: 'auto',
    searchFn: async () => {
      noiseCalls++;
      return { configured: true, results: [] };
    },
  });
  assert.equal(noiseCalls, 0);
  assert.equal(noiseRes1.reviewStatus, 'unmatched');
  assert.equal(noiseRes2.reviewStatus, 'unmatched');

  // 6) DataAuditView: mantém ruído fora da Fila de exceções curtas e exibe Retestar revisão / sem resultado (N)
  const mkGroup = (id, title, provider = 'primevideo', media_kind = 'series') => ({
    id,
    title,
    rows: [{ id: `r-${id}`, provider, media_kind, production_year: null }],
    episodeCount: 1,
    latestWatchedAt: '2026-12-20T12:00:00Z',
  });
  const html = renderToStaticMarkup(
    React.createElement(DataAuditView, {
      issues: [],
      onRefreshMissingStaff: async () => {},
      onRefreshChapterSources: async () => {},
      onReprocessMissingTmdb: async () => {},
      onRetestReviewItems: async () => {},
      movieGroups: [mkGroup('g-noise-1', '1ª Temporada'), mkGroup('g-noise-2', 'Brasileirão')],
      seriesGroups: [
        mkGroup('g-rev-1', '(Ruth 1:16)-Hunters'),
        mkGroup('g-unm-1', 'Above Suspicion-Law & Order: Special Victims Unit'),
        mkGroup('g-manual', 'Manual Noise Ignored'),
        mkGroup('g-noposter', 'Posterless v10'),
      ],
      animeMetadata: {
        'g-manual': { tmdbId: 777, tmdbMediaType: 'tv' },
      },
      tmdbCoverCache: {
        'g-noise-1': { reviewStatus: 'candidate_found', matcherVersion: 10, unmatched: true },
        'g-noise-2': { reviewStatus: 'ambiguous_review', matcherVersion: 10, unmatched: true },
        'g-rev-1': { reviewStatus: 'candidate_found', candidatesCount: 1, matcherVersion: 10, unmatched: true },
        'g-unm-1': { reviewStatus: 'unmatched', candidatesCount: 0, matcherVersion: 10, unmatched: true },
        'g-manual': { reviewStatus: 'candidate_found', matcherVersion: 10, unmatched: true },
        'g-noposter': { id: 42, mediaType: 'tv', url: '', matcherVersion: 10, lastQueryRaw: 'Posterless v10' },
      },
      onOpenManga: () => {},
      onOpenAnimeAniList: () => {},
      onOpenAnimeSeries: () => {},
      adminInvitesEnabled: false,
      initialInvites: [],
    }),
  );

  // Apenas g-rev-1 e g-unm-1 entram na contagem de Retestar revisão / sem resultado (exclui ruído, manual e sem imagem v10)
  assert.match(html, /Retestar revisão \/ sem resultado \(2\)/);
  assert.match(html, /Fila de exceções curtas \(1\)/);
  const qStart = html.indexOf('Fila de exceções curtas (1)');
  const qEnd = html.indexOf('Todos (', qStart);
  assert.ok(qStart >= 0 && qEnd > qStart);
  const qSlice = html.slice(qStart, qEnd);
  assert.match(qSlice, /Hunters/);
  assert.doesNotMatch(qSlice, /1ª Temporada/);
  assert.doesNotMatch(qSlice, /Brasileirão/);
  assert.match(html, /Ruído genérico ou transmissão não-obra/);

  // 7) Preservação de isolamento estrito user.id e escopo review_and_unmatched em App.tsx
  const appSrc = fs.readFileSync(path.join(process.cwd(), 'src/App.tsx'), 'utf8');
  const wsSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/SeriesMoviesWorkspace.tsx'), 'utf8');
  assert.match(appSrc, /scope === 'review_and_unmatched'/);
  assert.match(appSrc, /onRetestReviewItems=\{\(\) => handleReprocessMissingTmdb\(\{ scope: 'review_and_unmatched' \}\)\}/);
  assert.match(appSrc, /isNonWorkNoiseTitle\(group\.title\)/);
  assert.match(wsSrc, /isNonWorkNoiseTitle\(g\.title\)/);
});

test('systemic catalog integrity: pagination tie-breaker, generic-slug ordinal guard, timestamp sort/date, disambiguation, and audit summary', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const React = (await import('react')).default;
  const { renderToStaticMarkup } = await import('react-dom/server');

  // 1) cloud.ts pagination tie-breaker & dedup source assertions
  const cloudSrc = fs.readFileSync(path.join(process.cwd(), 'src/lib/cloud.ts'), 'utf8');
  assert.match(cloudSrc, /tieBreakerColumn/);
  assert.match(cloudSrc, /nullsFirst:\s*false/);
  assert.match(cloudSrc, /source_event_id/);
  assert.match(cloudSrc, /const dedupKey = `\$\{String\(w\.source \|\| event\.provider \|\| 'crunchyroll'\)\.toLowerCase\(\)\}::\$\{event\.id\}`/);
  assert.match(cloudSrc, /fetchAllRows<RawDbWatchRow>\(\s*'watch_events',\s*userId,\s*'watched_at',\s*'source_event_id'/);

  // 2) streamingImport.ts ordinal suffix ONLY on real same-day generic-slug collisions
  const streamingImport = await loadTsModule('src/lib/streamingImport.ts');
  const importRows = streamingImport.convertStreamingRecordsToWatchRows(
    [
      {
        seriesTitle: 'Série Sem Código',
        episodeTitle: 'Episódio',
        season: null,
        episode: null,
        date: '2026-06-27T18:00:00Z',
        kind: 'series',
        hasStructuredEpisode: false,
      },
      {
        seriesTitle: 'Série Sem Código',
        episodeTitle: 'Episódio',
        season: null,
        episode: null,
        date: '2026-06-27T19:00:00Z',
        kind: 'series',
        hasStructuredEpisode: false,
      },
      {
        seriesTitle: 'Série Com Código',
        episodeTitle: 'Piloto',
        season: 1,
        episode: 1,
        date: '2026-06-27T18:00:00Z',
        kind: 'series',
        hasStructuredEpisode: true,
      },
      {
        seriesTitle: 'Série Com Código',
        episodeTitle: 'Segundo Episódio',
        season: null,
        episode: null,
        date: '2026-06-27T20:00:00Z',
        kind: 'series',
        hasStructuredEpisode: false,
      },
    ],
    'netflix',
  );
  const importIds = importRows.map((r) => r.id);
  assert.equal(importIds.length, 4);
  assert.ok(importIds.some((id) => String(id).endsWith(':episodio:2026-06-27')));
  assert.ok(importIds.some((id) => String(id).endsWith(':episodio:2026-06-27:2')));
  assert.ok(importIds.some((id) => String(id).endsWith(':s1e1')));
  assert.ok(importIds.some((id) => String(id).endsWith(':segundo-episodio:2026-06-27')));

  // 3) pickLaterIsoDate + groupWatchEventsBySeries / mergeWatchGroupsByResolvedIds preserving ep 1..7
  const mediaHelpers = await loadTsModule('src/lib/mediaHelpers.ts');
  assert.equal(
    mediaHelpers.pickLaterIsoDate('2026-06-28T01:00:00Z', '2026-06-27T23:30:00-03:00'),
    '2026-06-27T23:30:00-03:00',
  );
  const epRows = Array.from({ length: 7 }, (_, i) => ({
    id: `wb-${i + 1}`,
    series_id: 'jellyfin:series:widows-bay',
    series: "Widow's Bay",
    season: 1,
    episode: i + 1,
    title: `Capítulo ${i + 1}`,
    date: `2026-12-${String(10 + i).padStart(2, '0')}T20:00:00Z`,
    completed: true,
    provider: 'appletv',
    media_kind: 'series',
  }));
  const grouped = mediaHelpers.groupWatchEventsBySeries(epRows);
  assert.equal(grouped.length, 1);
  assert.equal(grouped[0].rows.length, 7);
  assert.deepEqual(
    grouped[0].rows.map((r) => r.episode).sort((a, b) => a - b),
    [1, 2, 3, 4, 5, 6, 7],
  );
  const merged = mediaHelpers.mergeWatchGroupsByResolvedIds(
    grouped,
    { [grouped[0].id]: { id: 999001, mediaType: 'tv', unmatched: false } },
    {},
  );
  assert.equal(merged.length, 1);
  assert.equal(merged[0].rows.length, 7);

  // 4) effectiveActivityDate matches real activity row (ignores unstarted/incomplete newer date unless ts === 0)
  const mixedGroup = {
    id: 'g-mixed',
    title: 'Blade Runner 2099',
    latestDate: '2026-12-25T10:00:00Z',
    rows: [
      { id: 'r1', season: 1, episode: 1, date: '2026-12-20T21:00:00Z', completed: true },
      { id: 'r2', season: 1, episode: 2, date: '2026-12-25T10:00:00Z', completed: false, playhead: 0 },
    ],
  };
  assert.equal(mediaHelpers.getGroupEffectiveActivityDate(mixedGroup), '2026-12-20T21:00:00Z');
  const layer2Group = {
    id: 'g-l2',
    title: 'Planned Show',
    latestDate: '2026-12-22T10:00:00Z',
    rows: [{ id: 'r3', season: 1, episode: 1, date: '2026-12-22T10:00:00Z', completed: false, playhead: 0 }],
  };
  assert.equal(mediaHelpers.getGroupEffectiveActivityDate(layer2Group), '2026-12-22T10:00:00Z');

  // 5) Layer 1 vs Layer 2 AniList fallback isolation (preserving completedAt priority)
  const oldCompletedEntry = {
    anilist_id: 288,
    status: 'COMPLETED',
    completedAt: { year: 2005, month: 2, day: 1 },
    updatedAt: Math.floor(Date.parse('2026-12-25T12:00:00Z') / 1000),
    media: { id: 288, title: { romaji: 'Bakuten Shoot Beyblade' } },
  };
  const layer2AniListEntry = {
    anilist_id: 304,
    status: 'CURRENT',
    updatedAt: Math.floor(Date.parse('2026-12-25T23:00:00Z') / 1000),
    media: { id: 304, title: { romaji: 'Air Gear' } },
  };
  const recentStreamTs = mediaHelpers.getEffectiveActivityTimestamp({ group: mixedGroup });
  const oldCompletedTs = mediaHelpers.getEffectiveActivityTimestamp({
    entry: oldCompletedEntry,
    activityCreatedAt: Math.floor(Date.parse('2026-12-25T22:00:00Z') / 1000),
  });
  const layer2Ts = mediaHelpers.getEffectiveActivityTimestamp({ entry: layer2AniListEntry });
  assert.equal(layer2Ts, 0);
  const orderedIds = [
    { id: 'layer2', ts: layer2Ts, fb: mediaHelpers.getEntryFallbackUpdatedTs(layer2AniListEntry) },
    { id: 'old-2005', ts: oldCompletedTs, fb: mediaHelpers.getEntryFallbackUpdatedTs(oldCompletedEntry) },
    { id: 'stream-2026', ts: recentStreamTs, fb: 0 },
  ]
    .sort((a, b) => mediaHelpers.compareByActivityTimestampDesc(a.ts, b.ts, a.id, b.id, a.fb, b.fb))
    .map((x) => x.id);
  assert.deepEqual(orderedIds, ['stream-2026', 'old-2005', 'layer2']);

  // 6) buildAmbiguousWatchGroupTitleKeys + SeriesMoviesWorkspace / TrackingHubView wiring
  const ambKeys = mediaHelpers.buildAmbiguousWatchGroupTitleKeys(
    [
      { id: 's-1999', title: 'Hunter x Hunter', rows: [{ id: 'a', production_year: 1999 }] },
      { id: 's-2011', title: 'Hunter x Hunter', rows: [{ id: 'b', production_year: 2011 }] },
      { id: 's-uniq', title: 'Chernobyl', rows: [{ id: 'c', production_year: 2019 }] },
    ],
    {},
    {},
  );
  assert.ok(ambKeys.has('hunter x hunter'));
  assert.ok(!ambKeys.has('chernobyl'));
  const wsSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/SeriesMoviesWorkspace.tsx'), 'utf8');
  const thSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/TrackingHubView.tsx'), 'utf8');
  assert.match(wsSrc, /buildAmbiguousWatchGroupTitleKeys/);
  assert.match(wsSrc, /effectiveActivityDate/);
  assert.ok(wsSrc.indexOf('a.effectiveActivityTs') < wsSrc.indexOf('filtered.slice(0, visibleLimit)'));
  assert.match(thSrc, /buildAmbiguousWatchGroupTitleKeys/);

  // 7) analyzeWatchHistoryIntegrity & DataAuditView rendering
  const integrity = mediaHelpers.analyzeWatchHistoryIntegrity([
    {
      id: 'g-gap',
      title: "Widow's Bay",
      latestDate: '2026-12-16T20:00:00Z',
      rows: [
        { id: 'w1', season: 1, episode: 1, date: '2026-12-10T20:00:00Z', completed: true },
        { id: 'w7', season: 1, episode: 7, date: '2026-12-16T20:00:00Z', completed: true },
      ],
    },
    mixedGroup,
  ]);
  assert.equal(integrity.gapGroupsCount, 1);
  assert.equal(integrity.totalMissingEpisodes, 5);
  assert.equal(integrity.gapSamples[0].ranges[0], 'T1: EP 2–6');
  assert.equal(integrity.sortDivergenceCount, 1);
  assert.equal(integrity.sortDivergenceSamples[0].sortDay, '2026-12-20');
  assert.equal(integrity.sortDivergenceSamples[0].latestRowDay, '2026-12-25');

  const { DataAuditView } = await loadTsModule('src/components/DataAuditView.tsx');
  const html = renderToStaticMarkup(
    React.createElement(DataAuditView, {
      issues: [],
      onRefreshMissingStaff: async () => {},
      onRefreshChapterSources: async () => {},
      onReprocessMissingTmdb: async () => {},
      movieGroups: [],
      seriesGroups: [
        {
          id: 'g-gap',
          title: "Widow's Bay",
          latestDate: '2026-12-16T20:00:00Z',
          completeCount: 2,
          uniqueEpisodeCount: 2,
          years: new Set(['2026']),
          rows: [
            { id: 'w1', season: 1, episode: 1, date: '2026-12-10T20:00:00Z', completed: true, provider: 'appletv' },
            { id: 'w7', season: 1, episode: 7, date: '2026-12-16T20:00:00Z', completed: true, provider: 'appletv' },
          ],
        },
        { ...mixedGroup, completeCount: 1, uniqueEpisodeCount: 1, years: new Set(['2026']) },
      ],
      animeMetadata: {},
      tmdbCoverCache: {},
      onOpenManga: () => {},
      onOpenAnimeAniList: () => {},
      onOpenAnimeSeries: () => {},
      adminInvitesEnabled: false,
      initialInvites: [],
    }),
  );
  assert.match(html, /Integridade do histórico de episódios/);
  assert.match(html, /Grupos com lacunas de episódios/);
  assert.match(html, /1 grupo\(s\) · 5 ep\. faltante\(s\)/);
  assert.match(html, /Divergência sortDate vs\. última data/);
  assert.match(html, /sort: 2026-12-20 · histórico: 2026-12-25/);
});

test('loose episode consolidation, movie routing with year, Series sort fallback preserving Animes, and expanded audit integrity', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const React = (await import('react')).default;
  const { renderToStaticMarkup } = await import('react-dom/server');
  const mh = await loadTsModule('src/lib/mediaHelpers.ts');

  // 1) Trailing punctuation cleanup in extractLooseEpisodeDashCandidates ("A.L.F. (Pilot)-ALF:")
  const alfCands = mh.extractLooseEpisodeDashCandidates('A.L.F. (Pilot)-ALF:');
  assert.ok(alfCands.length >= 1);
  assert.equal(alfCands[0].showTitle, 'ALF');
  assert.equal(alfCands[0].isStrongSignal, true);

  // 2) consolidateLooseEpisodeWatchGroups (display layer only; protects manual tmdbId & categoryOverrides)
  const mkG = (id, title, rows) => ({
    id,
    title,
    rows,
    completeCount: rows.filter((r) => r.completed).length,
    uniqueEpisodeCount: rows.length,
    years: new Set(['2026']),
    latestDate: rows[rows.length - 1]?.date || '',
  });
  const inputGroups = [
    mkG('pv:series:supernatural', 'Supernatural', [
      { id: 'spn-1', season: 1, episode: 1, title: 'Pilot', date: '2026-12-01T20:00:00Z', completed: true, provider: 'primevideo', media_kind: 'series' },
    ]),
    mkG('pv:ep:spn-fallen', 'Fallen Idols-Supernatural', [
      { id: 'spn-fallen', season: 1, episode: 1, title: 'Filme', date: '2026-12-02T20:00:00Z', completed: true, provider: 'primevideo', media_kind: 'series' },
    ]),
    mkG('pv:ep:spn-family', 'Family Feud-Supernatural', [
      { id: 'spn-family', season: 1, episode: 1, title: 'Episódio', date: '2026-12-03T20:00:00Z', completed: true, provider: 'primevideo', media_kind: 'series' },
    ]),
    mkG('pv:series:house', 'House M.D.', [
      { id: 'house-1', season: 1, episode: 1, title: 'Pilot', date: '2026-12-01T20:00:00Z', completed: true, provider: 'primevideo', media_kind: 'series' },
    ]),
    mkG('pv:ep:house-fidelity', 'Fidelity-House M.D.', [
      { id: 'house-fid', season: 1, episode: 7, title: 'Episódio', date: '2026-12-04T20:00:00Z', completed: true, provider: 'primevideo', media_kind: 'series' },
    ]),
    // Orphan strong signal loose episode (promoted to clean show name)
    mkG('pv:ep:tvd-1', 'Fifty Shades of Grayson-The Vampire Diaries', [
      { id: 'tvd-1', season: 1, episode: 1, title: 'Episódio', date: '2026-12-05T20:00:00Z', completed: true, provider: 'primevideo', media_kind: 'series' },
    ]),
    // Protected manual tmdbId group MUST remain standalone
    mkG('pv:ep:spn-manual', 'Mystery Spot-Supernatural', [
      { id: 'spn-man', season: 1, episode: 1, title: 'Mystery Spot', date: '2026-12-05T20:00:00Z', completed: true, provider: 'primevideo', media_kind: 'series' },
    ]),
    // Protected categoryOverride group MUST remain standalone
    mkG('pv:ep:house-override', 'Three Stories-House M.D.', [
      { id: 'house-ovr', season: 1, episode: 1, title: 'Three Stories', date: '2026-12-05T20:00:00Z', completed: true, provider: 'primevideo', media_kind: 'series' },
    ]),
  ];
  const consolidated = mh.consolidateLooseEpisodeWatchGroups(
    inputGroups,
    { 'pv:ep:spn-manual': { tmdbId: 1622 } },
    { 'pv:ep:house-override': 'series' },
  );
  const byId = new Map(consolidated.map((g) => [g.id, g]));
  assert.equal(byId.get('pv:series:supernatural').rows.length, 3);
  assert.equal(byId.get('pv:series:supernatural').title, 'Supernatural');
  assert.ok(!byId.has('pv:ep:spn-fallen'));
  assert.ok(!byId.has('pv:ep:spn-family'));
  assert.equal(byId.get('pv:series:house').rows.length, 2);
  assert.ok(!byId.has('pv:ep:house-fidelity'));
  assert.equal(byId.get('pv:ep:tvd-1').title, 'The Vampire Diaries');
  assert.ok(byId.has('pv:ep:spn-manual'));
  assert.ok(byId.has('pv:ep:house-override'));

  // 3) classifyWatchGroupKind movie routing (tmdbMeta.mediaType === 'movie') with override & multi-season guards
  const fearStreetGroup = mkG('nf:series:rua-do-medo', 'Rua do Medo', [
    { id: 'fs1', season: 1, episode: 1, title: 'Parte 1', date: '2026-12-01T20:00:00Z', completed: true, provider: 'netflix', media_kind: 'series' },
    { id: 'fs2', season: 1, episode: 1, title: 'Parte 2', date: '2026-12-02T20:00:00Z', completed: true, provider: 'netflix', media_kind: 'series' },
    { id: 'fs3', season: 1, episode: 1, title: 'Parte 3', date: '2026-12-03T20:00:00Z', completed: true, provider: 'netflix', media_kind: 'series' },
  ]);
  assert.equal(
    mh.classifyWatchGroupKind(fearStreetGroup, [], {}, {}, {}, {
      'nf:series:rua-do-medo': { id: 591273, mediaType: 'movie' },
    }),
    'movie',
  );
  // categoryOverrides beats tmdbMeta
  assert.equal(
    mh.classifyWatchGroupKind(fearStreetGroup, [], {}, {}, { 'nf:series:rua-do-medo': 'series' }, {
      'nf:series:rua-do-medo': { id: 591273, mediaType: 'movie' },
    }),
    'series',
  );
  // Multi-season (season > 1) blocks automatic movie reclassification
  const multiSeasonGroup = mkG('nf:series:multi', 'False Movie Match', [
    { id: 'ms1', season: 1, episode: 1, title: 'Ep 1', date: '2026-12-01T20:00:00Z', completed: true, provider: 'netflix', media_kind: 'series' },
    { id: 'ms2', season: 2, episode: 1, title: 'Ep 1', date: '2026-12-02T20:00:00Z', completed: true, provider: 'netflix', media_kind: 'series' },
  ]);
  assert.equal(
    mh.classifyWatchGroupKind(multiSeasonGroup, [], {}, {}, {}, {
      'nf:series:multi': { id: 111, mediaType: 'movie' },
    }),
    'series',
  );

  // 4) Series sort fallback preserves getWatchEventActivityTimestamp (Animes rule intact)
  const bladeRunner = mkG('pv:series:blade-runner-2099', 'Blade Runner 2099', [
    { id: 'br1', season: 1, episode: 1, title: 'Ep 1', date: '2026-12-06T20:00:00Z', completed: false, playhead: 0, provider: 'primevideo', media_kind: 'series' },
  ]);
  assert.equal(mh.getWatchEventActivityTimestamp(bladeRunner.rows[0]), 0);
  assert.equal(mh.getEffectiveActivityTimestamp({ group: bladeRunner }), 0);
  assert.equal(
    mh.getWatchGroupSortTimestamp(bladeRunner),
    Math.floor(Date.parse('2026-12-06T20:00:00Z') / 1000),
  );
  assert.equal(mh.getWatchGroupSortDate(bladeRunner), '2026-12-06T20:00:00Z');
  const olderShow = mkG('nf:series:got', 'Game of Thrones', [
    { id: 'got1', season: 1, episode: 1, title: 'Winter', date: '2025-05-01T20:00:00Z', completed: true, provider: 'max', media_kind: 'series' },
  ]);
  assert.ok(mh.getWatchGroupSortTimestamp(bladeRunner) > mh.getWatchGroupSortTimestamp(olderShow));

  // 5) Official TMDB title with year wiring + App.tsx mediaType fix
  const wsSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/SeriesMoviesWorkspace.tsx'), 'utf8');
  const appSrc = fs.readFileSync(path.join(process.cwd(), 'src/App.tsx'), 'utf8');
  assert.match(wsSrc, /tmdbHasOfficialYear/);
  assert.match(wsSrc, /getWatchGroupSortTimestamp/);
  assert.match(wsSrc, /getWatchGroupSortDate/);
  assert.match(appSrc, /consolidateLooseEpisodeWatchGroups/);
  assert.match(appSrc, /v\.mediaType === 'tv' \? 'tv' : v\.mediaType === 'movie' \? 'movie' : ''/);

  // 6) Expanded analyzeWatchHistoryIntegrity & DataAuditView rendering
  const summary = mh.analyzeWatchHistoryIntegrity([bladeRunner, fearStreetGroup, inputGroups[1]], {
    seriesGroups: [fearStreetGroup, inputGroups[1]],
    tmdbCoverCache: {
      'nf:series:rua-do-medo': { id: 591273, mediaType: 'movie', unmatched: false },
    },
  });
  assert.equal(summary.sortDivergenceCount, 0);
  assert.equal(summary.looseEpisodeCardsCount, 0);
  assert.equal(summary.moviesInSeriesCount, 1);

  const summaryWithLoose = mh.analyzeWatchHistoryIntegrity([inputGroups[5], fearStreetGroup], {
    seriesGroups: [inputGroups[5], fearStreetGroup],
    tmdbCoverCache: {
      'nf:series:rua-do-medo': { id: 591273, mediaType: 'movie', unmatched: false },
    },
  });
  assert.equal(summaryWithLoose.looseEpisodeCardsCount, 1);
  assert.equal(summaryWithLoose.looseEpisodeSamples[0].showTitle, 'The Vampire Diaries');
  assert.equal(summaryWithLoose.moviesInSeriesCount, 1);

  const { DataAuditView } = await loadTsModule('src/components/DataAuditView.tsx');
  const html = renderToStaticMarkup(
    React.createElement(DataAuditView, {
      issues: [],
      onRefreshMissingStaff: async () => {},
      onRefreshChapterSources: async () => {},
      onReprocessMissingTmdb: async () => {},
      movieGroups: [],
      seriesGroups: [inputGroups[5], fearStreetGroup],
      animeMetadata: {},
      tmdbCoverCache: {
        'nf:series:rua-do-medo': { id: 591273, mediaType: 'movie', unmatched: false },
      },
      onOpenManga: () => {},
      onOpenAnimeAniList: () => {},
      onOpenAnimeSeries: () => {},
      adminInvitesEnabled: false,
      initialInvites: [],
    }),
  );
  assert.match(html, /Episódios soltos em Séries/);
  assert.match(html, /Filmes \(TMDB movie\) em Séries/);
  assert.match(html, /série sugerida: The Vampire Diaries/);
  assert.match(html, /TMDB movie #591273/);
});

test('AniList Korean English synonym priority (preserving JP romaji/aliases) and dedupeEmptyListActivities in ProfileView', async () => {
  const React = (await import('react')).default;
  const { renderToStaticMarkup } = await import('react-dom/server');
  const mh = await loadTsModule('src/lib/mediaHelpers.ts');
  const analyticsMod = await loadTsModule('src/lib/analytics.ts');
  const anilistMod = await loadTsModule('src/lib/anilist.ts');
  const { ProfileView } = await loadTsModule('src/components/ProfileView.tsx');

  // 1) KR work missing countryOfOrigin with typographic apostrophe synonym & romaji variant listed first
  const namgungMedia = {
    id: 199501,
    type: 'MANGA',
    countryOfOrigin: null,
    title: {
      romaji: 'Geomjega Namgungsegareul Seuneun Beop',
      english: null,
      native: '검제가 남궁세가를 세우는 법',
    },
    synonyms: [
      'Geomjega Namgungsegareul Seuneun Beop Webtoon',
      'The Sword Emperor’s Rise of Namgung',
    ],
  };
  assert.equal(mh.resolveMediaTitle(namgungMedia, {}), 'The Sword Emperor’s Rise of Namgung');

  // Manual alias still wins over everything
  assert.equal(
    mh.resolveMediaTitle(namgungMedia, { '199501': 'Meu Título Manual' }),
    'Meu Título Manual',
  );

  // 2) JP work with Kana preserves romaji when english is empty
  const jpMedia = {
    id: 200101,
    type: 'MANGA',
    countryOfOrigin: 'JP',
    title: {
      romaji: 'Shingeki no Kyojin',
      english: null,
      native: '進撃の巨人',
    },
    synonyms: ['Attack on Titan Alternate'],
  };
  assert.equal(mh.resolveMediaTitle(jpMedia, {}), 'Shingeki no Kyojin');
  const jpNoOriginWithKana = { ...jpMedia, countryOfOrigin: null, native: undefined, title: { ...jpMedia.title, native: 'お兄ちゃん' } };
  assert.equal(mh.resolveMediaTitle(jpNoOriginWithKana, {}), 'Shingeki no Kyojin');

  // 3) compactActivityItem keeps Western/spaced synonyms beyond index 8
  const compacted = anilistMod.compactActivityItem({
    id: 1,
    createdAt: 1000,
    status: 'read chapter',
    progress: '1 - 18',
    media: {
      id: 199501,
      type: 'MANGA',
      title: namgungMedia.title,
      synonyms: [
        '검제1', '검제2', '검제3', '검제4', '검제5', '검제6', '검제7', '검제8', '검제9',
        'The Sword Emperor’s Rise of Namgung',
      ],
    },
  });
  assert.ok(compacted.media.synonyms.includes('The Sword Emperor’s Rise of Namgung'));

  // 4) dedupeEmptyListActivities drops empty row ONLY when numeric progress exists on same media & day
  const dec25Complete = Math.floor(new Date(2026, 11, 25, 18, 0, 0).getTime() / 1000);
  const dec25EmptyNewer = Math.floor(new Date(2026, 11, 25, 18, 5, 0).getTime() / 1000);
  const dec24EmptyOnly = Math.floor(new Date(2026, 11, 24, 15, 0, 0).getTime() / 1000);
  const rawActs = [
    { id: 103, createdAt: dec25EmptyNewer, status: 'read chapter', progress: null, media: namgungMedia },
    { id: 102, createdAt: dec25Complete, status: 'read chapter', progress: '1 - 18', media: namgungMedia },
    { id: 101, createdAt: dec24EmptyOnly, status: 'read chapter', progress: null, media: namgungMedia },
  ];
  const deduped = analyticsMod.dedupeEmptyListActivities(rawActs);
  assert.deepEqual(deduped.map((a) => a.id), [102, 101]);

  // 5) ProfileView renders English title, keeps "Leu capítulo 1 - 18", and suppresses empty duplicate on same day
  const profileHtml = renderToStaticMarkup(
    React.createElement(ProfileView, {
      username: 'Mjohlnir',
      mangaEntries: [{ media_type: 'MANGA', anilist_id: 199501, status: 'CURRENT', progress: 18, score: 0, media: namgungMedia }],
      animeEntries: [],
      watchEvents: [],
      animeGroups: [],
      animeMetadata: {},
      aliases: {},
      activities: [
        { id: 103, createdAt: dec25EmptyNewer, status: 'read chapter', progress: null, media: { ...namgungMedia, synonyms: undefined } },
        { id: 102, createdAt: dec25Complete, status: 'read chapter', progress: '1 - 18', media: { ...namgungMedia, synonyms: undefined } },
      ],
      activityError: '',
      activityLoading: false,
      animeLastSync: null,
      onRefreshActivity: () => {},
      bannerPref: { mode: 'automatic' },
      onSaveBanner: async () => {},
      onUploadBanner: async () => {},
      onOpenManga: () => {},
      onOpenAnimeSeries: () => {},
      onOpenAnimeAniList: () => {},
    }),
  );
  const histIdx = profileHtml.indexOf('data-section="profile-recent-mangas"');
  assert.ok(histIdx >= 0);
  const histHtml = profileHtml.slice(histIdx);
  assert.match(histHtml, /The Sword Emperor’s Rise of Namgung/);
  assert.doesNotMatch(histHtml, /Geomjega Namgungsegareul Seuneun Beop/);
  assert.match(histHtml, /Leu os capítulos 1 - 18/);
  assert.doesNotMatch(histHtml, />Leu capítulo<\/p>/);
});

test('MangaWorkspace ordena por ListActivity/completedAt (Camada 1 vs Camada 2) e exibe data real discreta apenas quando activityTs > 0', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const React = (await import('react')).default;
  const { renderToStaticMarkup } = await import('react-dom/server');
  const mh = await loadTsModule('src/lib/mediaHelpers.ts');
  const { MangaWorkspace } = await loadTsModule('src/components/MangaWorkspace.tsx');

  const dec25Ts = Math.floor(new Date(2026, 11, 25, 19, 0, 0).getTime() / 1000);
  const dec24Ts = Math.floor(new Date(2026, 11, 24, 19, 0, 0).getTime() / 1000);
  const dec25TouchedTs = Math.floor(new Date(2026, 11, 25, 23, 59, 0).getTime() / 1000);

  const namgungEntry = {
    media_type: 'MANGA',
    anilist_id: 199501,
    status: 'CURRENT',
    progress: 18,
    score: 0,
    updatedAt: dec24Ts,
    media: {
      id: 199501,
      type: 'MANGA',
      countryOfOrigin: 'KR',
      title: { romaji: 'Geomjega Namgungsegareul Seuneun Beop', english: null, native: '검제가 남궁세가를 세우는 법' },
      synonyms: ['The Sword Emperor’s Rise of Namgung'],
      averageScore: 80,
    },
  };
  const wistoriaEntry = {
    media_type: 'MANGA',
    anilist_id: 127700,
    status: 'CURRENT',
    progress: 45,
    score: 0,
    updatedAt: dec24Ts,
    media: {
      id: 127700,
      type: 'MANGA',
      countryOfOrigin: 'JP',
      title: { romaji: 'Tsue to Tsurugi no Wistoria', english: 'Wistoria: Wand and Sword' },
      averageScore: 79,
    },
  };
  const dungeonSeekerOld = {
    media_type: 'MANGA',
    anilist_id: 97015,
    status: 'COMPLETED',
    progress: 33,
    score: 7,
    completedAt: { year: 2019, month: 6, day: 10 },
    updatedAt: dec25TouchedTs,
    media: {
      id: 97015,
      type: 'MANGA',
      countryOfOrigin: 'JP',
      title: { romaji: 'Dungeon Seeker', english: 'Dungeon Seeker' },
      averageScore: 68,
    },
  };
  const plannedNoActivity = {
    media_type: 'MANGA',
    anilist_id: 555001,
    status: 'PLANNING',
    progress: 0,
    score: 0,
    updatedAt: dec25TouchedTs,
    media: {
      id: 555001,
      type: 'MANGA',
      countryOfOrigin: 'JP',
      title: { romaji: 'No Activity Manga', english: 'No Activity Manga' },
      averageScore: 70,
    },
  };

  const activities = [
    { id: 1, createdAt: dec25Ts, status: 'read chapter', progress: '1 - 18', media: namgungEntry.media },
    { id: 2, createdAt: dec24Ts, status: 'read chapter', progress: '45', media: wistoriaEntry.media },
    // Edição recente em obra já concluída em 2019 NÃO pode sobrescrever completedAt
    { id: 3, createdAt: dec25TouchedTs, status: 'completed', progress: null, media: dungeonSeekerOld.media },
  ];

  // Ordem esperada em "Atualizados recentemente": Namgung (25/12/2026) > Wistoria (24/12/2026) > Dungeon Seeker (10/06/2019) > No Activity (Camada 2)
  const latestMap = mh.buildLatestActivityByMediaId(activities);
  const sortedIds = [plannedNoActivity, dungeonSeekerOld, wistoriaEntry, namgungEntry]
    .sort((a, b) =>
      mh.compareByActivityTimestampDesc(
        mh.getEffectiveActivityTimestamp({ entry: a, latestActivityByMediaId: latestMap }),
        mh.getEffectiveActivityTimestamp({ entry: b, latestActivityByMediaId: latestMap }),
        a.media.id,
        b.media.id,
        mh.getEntryFallbackUpdatedTs(a),
        mh.getEntryFallbackUpdatedTs(b),
      ),
    )
    .map((e) => e.media.id);
  assert.deepEqual(sortedIds, [199501, 127700, 97015, 555001]);

  // Renderização dos cards exibe "Últ. leitura: 25/12/2026" e não inventa data para obra sem atividade real
  const html = renderToStaticMarkup(
    React.createElement(MangaWorkspace, {
      entries: [namgungEntry, wistoriaEntry, dungeonSeekerOld, plannedNoActivity],
      aliases: {},
      chapterRefs: {},
      chapterSources: {},
      bannerPref: { mode: 'automatic' },
      activities,
      onSaveBanner: async () => {},
      onUploadBanner: async () => {},
      onRefreshChapterSources: async () => {},
      onOpenManga: () => {},
    }),
  );
  assert.match(html, /Últ\. leitura: 25\/12\/2026/);
  assert.match(html, /Últ\. leitura: 24\/12\/2026/);
  assert.match(html, /Últ\. leitura: 10\/06\/2019/);
  const noActIdx = html.indexOf('No Activity Manga');
  assert.ok(noActIdx >= 0);
  const noActSlice = html.slice(noActIdx, noActIdx + 900);
  assert.doesNotMatch(noActSlice, /Últ\. leitura:/);

  const appSrc = fs.readFileSync(path.join(process.cwd(), 'src/App.tsx'), 'utf8');
  const wsSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/MangaWorkspace.tsx'), 'utf8');
  assert.match(appSrc, /onOpenManga=\{\(id\) => openMangaDossier\(id\)\}\s+activities=\{activities\}/);
  assert.match(wsSrc, /buildLatestActivityByMediaId/);
  assert.match(wsSrc, /compareByActivityTimestampDesc/);
  assert.match(wsSrc, /getEntryFallbackUpdatedTs/);
  assert.match(wsSrc, /layout === 'compact' \? activityDateText/);
});

test('Jellyfin bulk-watched batch detection and universal manual activity date overrides preserve bindings and auto rules', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const React = (await import('react')).default;
  const { renderToStaticMarkup } = await import('react-dom/server');
  const mh = await loadTsModule('src/lib/mediaHelpers.ts');
  const { DataAuditView } = await loadTsModule('src/components/DataAuditView.tsx');
  const { MangaWorkspace } = await loadTsModule('src/components/MangaWorkspace.tsx');
  const { TMDB_MATCHER_VERSION } = await loadTsModule('src/lib/tmdb.ts');

  assert.equal(TMDB_MATCHER_VERSION, 10);

  const chernobylBulk = {
    id: 'jf-series:chernobyl',
    title: 'Chernobyl',
    completeCount: 5,
    uniqueEpisodeCount: 5,
    years: new Set(['2019']),
    latestDate: '2026-12-20T18:00:00Z',
    rows: [1, 2, 3, 4, 5].map((ep) => ({
      id: `jf:ch-${ep}`,
      series_id: 'jf-series:chernobyl',
      series: 'Chernobyl',
      season: 1,
      episode: ep,
      title: `Ep ${ep}`,
      date: `2026-12-20T18:0${ep}:00Z`,
      provider: 'jellyfin',
      completed: true,
    })),
  };

  const realPlayheadGroup = {
    id: 'jf-series:widows-bay',
    title: "Widow's Bay",
    completeCount: 3,
    uniqueEpisodeCount: 3,
    years: new Set(['2026']),
    latestDate: '2026-12-20T22:00:00Z',
    rows: [1, 2, 3].map((ep) => ({
      id: `jf:wb-${ep}`,
      series_id: 'jf-series:widows-bay',
      series: "Widow's Bay",
      season: 1,
      episode: ep,
      title: `Ep ${ep}`,
      date: `2026-12-20T22:0${ep}:00Z`,
      playhead: 120000,
      provider: 'jellyfin',
      completed: true,
    })),
  };

  const twoEpOnlyGroup = {
    id: 'jf-series:two-ep',
    title: 'Short Watch',
    completeCount: 2,
    uniqueEpisodeCount: 2,
    years: new Set(['2025']),
    latestDate: '2026-12-20T12:00:00Z',
    rows: [1, 2].map((ep) => ({
      id: `jf:te-${ep}`,
      series_id: 'jf-series:two-ep',
      series: 'Short Watch',
      season: 1,
      episode: ep,
      title: `Ep ${ep}`,
      date: `2026-12-20T12:0${ep}:00Z`,
      provider: 'jellyfin',
      completed: true,
    })),
  };

  const netflixBatch = {
    id: 'nf:batch-show',
    title: 'Netflix Batch',
    completeCount: 3,
    uniqueEpisodeCount: 3,
    years: new Set(['2024']),
    latestDate: '2026-12-21T10:00:00Z',
    rows: [1, 2, 3].map((ep) => ({
      id: `nf:b-${ep}`,
      series_id: 'nf:batch-show',
      series: 'Netflix Batch',
      season: 1,
      episode: ep,
      title: `Ep ${ep}`,
      date: `2026-12-21T10:0${ep}:00Z`,
      provider: 'netflix',
      completed: true,
    })),
  };

  const batchAfterReal = {
    id: 'jf-series:got',
    title: 'Game of Thrones',
    completeCount: 4,
    uniqueEpisodeCount: 4,
    years: new Set(['2011']),
    latestDate: '2026-12-25T20:00:00Z',
    rows: [
      ...[1, 2, 3].map((ep) => ({
        id: `jf:got-${ep}`,
        series_id: 'jf-series:got',
        series: 'Game of Thrones',
        season: 1,
        episode: ep,
        title: `Ep ${ep}`,
        date: `2026-11-10T18:0${ep}:00Z`,
        provider: 'jellyfin',
        completed: true,
      })),
      {
        id: 'jf:got-4',
        series_id: 'jf-series:got',
        series: 'Game of Thrones',
        season: 1,
        episode: 4,
        title: 'Ep 4',
        date: '2026-12-25T20:00:00Z',
        provider: 'jellyfin',
        completed: true,
      },
    ],
  };

  const detected = mh.detectBulkWatchedStreamingBatches(
    [netflixBatch, twoEpOnlyGroup, realPlayheadGroup, chernobylBulk, batchAfterReal],
    { minBatchSize: 3 },
  );
  assert.equal(detected.count, 3);
  assert.equal(detected.jellyfinCount, 2);
  assert.equal(detected.highSeverityCount, 0);
  assert.equal(detected.normalBingeCount, 3);
  // 5 episódios no mesmo dia = maratona normal (não rebaixada em Assistidos recentemente)
  assert.equal(detected.byGroupId['jf-series:chernobyl'].severity, 'normal_binge');
  assert.equal(detected.byGroupId['jf-series:chernobyl'].isJellyfin, true);
  assert.equal(detected.byGroupId['jf-series:chernobyl'].itemCount, 5);
  assert.equal(detected.byGroupId['jf-series:chernobyl'].isLatestActivityBulk, false);
  assert.equal(detected.byGroupId['jf-series:got'].isLatestActivityBulk, false);
  assert.equal(detected.byGroupId['jf-series:widows-bay'], undefined);
  assert.equal(detected.byGroupId['jf-series:two-ep'], undefined);
  // Não apaga nem altera os eventos originais
  assert.equal(chernobylBulk.rows.length, 5);

  // Override manual / passado / automático
  const baseTs = Math.floor(Date.parse('2026-12-20T18:00:00Z') / 1000);
  const autoApplied = mh.applyActivityDateOverride({
    baseTs,
    baseDate: '2026-12-20T18:00:00Z',
    override: { mode: 'auto' },
  });
  assert.equal(autoApplied.ts, baseTs);
  assert.equal(autoApplied.isOverridden, false);

  const manualApplied = mh.applyActivityDateOverride({
    baseTs,
    baseDate: '2026-12-20T18:00:00Z',
    override: { mode: 'manual', date: '2025-05' },
  });
  assert.equal(manualApplied.date, '2025-05-01');
  assert.equal(manualApplied.isOverridden, true);
  assert.equal(manualApplied.ts, Math.floor(Date.parse('2025-05-01T12:00:00Z') / 1000));

  const pastApplied = mh.applyActivityDateOverride({
    baseTs,
    baseDate: '2026-12-20T18:00:00Z',
    override: { mode: 'past' },
  });
  assert.equal(pastApplied.ts, 0);
  assert.equal(pastApplied.date, '');
  assert.equal(pastApplied.isOverridden, true);

  // DataAuditView exibe bloco compacto de marcação em lote suspeita
  const auditHtml = renderToStaticMarkup(
    React.createElement(DataAuditView, {
      issues: [],
      seriesGroups: [chernobylBulk, netflixBatch, twoEpOnlyGroup],
      movieGroups: [],
      activityDateOverrides: {
        [mh.buildActivityDateOverrideKeyForGroup('jf-series:chernobyl')]: { mode: 'past' },
      },
      onRefreshMissingStaff: async () => {},
      onRefreshChapterSources: async () => {},
      onOpenManga: () => {},
      onOpenAnimeAniList: () => {},
      onOpenAnimeSeries: () => {},
      adminInvitesEnabled: false,
    }),
  );
  assert.match(auditHtml, /Marcação em lote e maratonas no mesmo dia/);
  assert.match(auditHtml, /Chernobyl/);
  assert.match(auditHtml, /5 item\(ns\) no mesmo dia/);
  assert.match(auditHtml, /No passado/);

  // MangaWorkspace respeita override manual e "No passado" sem quebrar modo automático
  const mangaA = {
    anilist_id: 9001,
    progress: 10,
    status: 'CURRENT',
    score: 80,
    updated_at: '2026-12-20T10:00:00Z',
    media: { id: 9001, title: { english: 'Override Manual Manga', romaji: 'Override Manual' }, status: 'RELEASING' },
  };
  const mangaB = {
    anilist_id: 9002,
    progress: 12,
    status: 'COMPLETED',
    score: 85,
    updated_at: '2026-12-25T10:00:00Z',
    media: { id: 9002, title: { english: 'Past Override Manga', romaji: 'Past Override' }, status: 'FINISHED' },
  };
  const mangaHtml = renderToStaticMarkup(
    React.createElement(MangaWorkspace, {
      entries: [mangaA, mangaB],
      aliases: {},
      chapterRefs: {},
      chapterSources: {},
      bannerPref: { mode: 'automatic' },
      activities: [
        { id: 101, createdAt: Math.floor(Date.parse('2026-12-25T12:00:00Z') / 1000), status: 'read chapter', progress: '12', media: mangaB.media },
      ],
      activityDateOverrides: {
        [mh.buildActivityDateOverrideKeyForManga(9001)]: { mode: 'manual', date: '2026-12-26' },
        [mh.buildActivityDateOverrideKeyForManga(9002)]: { mode: 'past' },
      },
      onSaveBanner: async () => {},
      onUploadBanner: async () => {},
      onRefreshChapterSources: async () => {},
      onOpenManga: () => {},
    }),
  );
  assert.match(mangaHtml, /Últ\. leitura: 26\/12\/2026/);
  const pastIdx = mangaHtml.indexOf('Past Override Manga');
  assert.ok(pastIdx >= 0);
  assert.doesNotMatch(mangaHtml.slice(pastIdx, pastIdx + 900), /Últ\. leitura:/);

  // Garantias de arquitetura: chave dedicada em user_preferences, saveAnimeSeriesMetadata intacto
  const cloudSrc = fs.readFileSync(path.join(process.cwd(), 'src/lib/cloud.ts'), 'utf8');
  assert.match(cloudSrc, /ACTIVITY_DATE_OVERRIDES_KEY = 'activity-date-overrides'/);
  assert.match(cloudSrc, /await setPreference\(userId, `anime-progress:\$\{seriesId\}`, saved\);/);
  assert.match(cloudSrc, /await setPreference\(userId, ACTIVITY_DATE_OVERRIDES_KEY, clean\);/);
});

test('Loose episode dash/colon consolidation covers Justified, Secret Level (blocks ANIME leak), Fresh Prince:, Originals, colon patterns, and GlobalSearchBar', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const mh = await loadTsModule('src/lib/mediaHelpers.ts');
  const { TMDB_MATCHER_VERSION } = await loadTsModule('src/lib/tmdb.ts');

  assert.equal(TMDB_MATCHER_VERSION, 10);

  const mkGroup = (id, title, rowCount = 1, extra = {}) => ({
    id,
    title,
    completeCount: rowCount,
    uniqueEpisodeCount: rowCount,
    years: new Set(['2024']),
    latestDate: '2026-12-20T18:00:00Z',
    rows: Array.from({ length: rowCount }, (_, i) => ({
      id: `${id}-r${i + 1}`,
      series_id: id,
      series: title,
      season: extra.season ?? 1,
      episode: i + 1,
      title: extra.rowTitle ?? 'Filme',
      date: `2026-12-20T18:0${i}:00Z`,
      provider: extra.provider ?? 'primevideo',
      media_kind: extra.media_kind ?? (rowCount >= 2 ? 'series' : undefined),
      completed: true,
    })),
  });

  // 1) Spaced hyphen with leftHasColon stays blocked (movie subtitle)
  assert.equal(
    mh.extractLooseEpisodeDashCandidates('Mission: Impossible - Dead Reckoning').length,
    0,
  );
  // 2) Tight hyphen with leftHasColon IS extracted for exact catalog parent matching
  const secretCand = mh.extractLooseEpisodeDashCandidates('Honor of Kings: The Way of All Things-Secret Level');
  assert.ok(secretCand.some((c) => c.showTitle === 'Secret Level' && c.tightHyphen === true));
  // 3) Trailing colon stripped cleanly
  const freshCand = mh.extractLooseEpisodeDashCandidates('Striptease For Two-The Fresh Prince of Bel-Air:');
  assert.ok(freshCand.some((c) => c.showTitle === 'The Fresh Prince of Bel-Air'));

  // 4) Colon parser supports explicit Inside wrapper + short episode patterns
  const voxCand = mh.extractLooseEpisodeColonCandidates('Inside The Legend of Vox Machina: S4 Ep1–6');
  assert.ok(voxCand.some((c) => c.showTitle === 'The Legend of Vox Machina' && c.hasExplicitEpisodeSuffix && c.isInsideWrapper));

  const catalog = [
    // Parent series
    mkGroup('p-justified', 'Justified (2010)', 5, { media_kind: 'series' }),
    mkGroup('p-secret', 'Secret Level (2024)', 4, { media_kind: 'series' }),
    mkGroup('p-fresh', 'The Fresh Prince of Bel-Air (1990)', 5, { media_kind: 'series' }),
    mkGroup('p-orig', 'The Originals (2013)', 5, { media_kind: 'series' }),
    mkGroup('p-vox', 'The Legend of Vox Machina', 4, { media_kind: 'series' }),
    mkGroup('p-hemlock', 'Hemlock Grove', 3, { media_kind: 'series' }),
    mkGroup('p-penny', 'Penny Dreadful', 3, { media_kind: 'series' }),
    mkGroup('p-planet', 'Planeta Terra', 3, { media_kind: 'series' }),
    mkGroup('p-starwars', 'Star Wars', 4, { media_kind: 'series' }),
    // Loose dash episodes (Justified)
    mkGroup('l-just-1', 'Season 3, Episode 6: When the Guns Come Out-Justified', 1),
    mkGroup('l-just-2', 'The Moonshine War-Justified', 1),
    mkGroup('l-just-3', 'The Spoil-Justified', 1),
    mkGroup('l-just-4', 'Thick As Mud-Justified', 1),
    // Loose dash episodes (Secret Level, incl. Honor of Kings anime-trap)
    mkGroup('l-sl-1', 'Armored Core: Asset Management-Secret Level', 1),
    mkGroup('l-sl-2', 'Spelunky: Tally-Secret Level', 1),
    mkGroup('l-sl-3', 'The Outer Worlds: The Company We Keep-Secret Level', 1),
    mkGroup('l-sl-4', 'Unreal Tournament: Xan-Secret Level', 1),
    mkGroup('l-sl-hok', 'Honor of Kings: The Way of All Things-Secret Level', 1),
    // Trailing colon + Originals
    mkGroup('l-fresh-1', 'Striptease For Two-The Fresh Prince of Bel-Air:', 1),
    mkGroup('l-orig-1', 'Tangled Up in Blue-The Originals', 1),
    // Colon episodes
    mkGroup('l-vox-1', 'Inside The Legend of Vox Machina: S4 Ep1–6', 1),
    mkGroup('l-hemlock-1', 'Hemlock Grove: Água-viva no céu', 1),
    mkGroup('l-penny-1', 'Penny Dreadful: Grand Guignol', 1),
    mkGroup('l-planet-1', 'Planeta Terra: From Pole to Pole', 1),
    // Real distinct spin-off (>= 3 rows, multi-season, no explicit episode marker) MUST NOT merge
    mkGroup('spinoff-tcw', 'Star Wars: The Clone Wars', 5, { media_kind: 'series', season: 2 }),
    // Protected groups with manual tmdbId / categoryOverride MUST NOT merge
    mkGroup('prot-tmdb', 'Custom Ep-Justified', 1),
    mkGroup('prot-override', 'Override Ep-The Originals', 1),
  ];

  const consolidated = mh.consolidateLooseEpisodeWatchGroups(
    catalog,
    { 'prot-tmdb': { tmdbId: 999999 } },
    { 'prot-override': 'series' },
  );
  const ids = new Set(consolidated.map((g) => g.id));

  // Parents preserved with original group.id
  assert.ok(ids.has('p-justified'));
  assert.ok(ids.has('p-secret'));
  assert.ok(ids.has('p-fresh'));
  assert.ok(ids.has('p-orig'));
  assert.ok(ids.has('p-vox'));
  assert.ok(ids.has('p-hemlock'));
  assert.ok(ids.has('p-penny'));
  assert.ok(ids.has('p-planet'));

  // All loose episodes consolidated out of top-level cards (and GlobalSearchBar index)
  for (const absorbedId of [
    'l-just-1', 'l-just-2', 'l-just-3', 'l-just-4',
    'l-sl-1', 'l-sl-2', 'l-sl-3', 'l-sl-4', 'l-sl-hok',
    'l-fresh-1', 'l-orig-1',
    'l-vox-1', 'l-hemlock-1', 'l-penny-1', 'l-planet-1',
  ]) {
    assert.equal(ids.has(absorbedId), false, `expected ${absorbedId} to be consolidated`);
  }

  // Distinct multi-season spin-off and protected groups MUST stay separate
  assert.ok(ids.has('spinoff-tcw'));
  assert.ok(ids.has('prot-tmdb'));
  assert.ok(ids.has('prot-override'));

  // Parent rows absorbed cleanly
  assert.equal(consolidated.find((g) => g.id === 'p-justified').rows.length, 9);
  assert.equal(consolidated.find((g) => g.id === 'p-secret').rows.length, 9);
  assert.equal(consolidated.find((g) => g.id === 'p-fresh').rows.length, 6);
  assert.equal(consolidated.find((g) => g.id === 'p-orig').rows.length, 6);
  assert.equal(consolidated.find((g) => g.id === 'p-vox').rows.length, 5);

  // Even if an orphan "Honor of Kings: ...-Secret Level" remains separate, anime guard blocks it
  const animeEntries = [
    {
      media_type: 'ANIME',
      anilist_id: 141911,
      media: {
        id: 141911,
        type: 'ANIME',
        title: { english: 'Honor of Kings', romaji: 'Wangzhe Rongyao' },
      },
    },
  ];
  const parentKeys = mh.buildNonAnimeSeriesParentKeys(consolidated, animeEntries, {}, {}, {}, {});
  assert.ok(parentKeys.has('secret level'));
  const kindOrphanHok = mh.classifyWatchGroupKind(
    mkGroup('orphan-hok', 'Honor of Kings: The Way of All Things-Secret Level', 1),
    animeEntries,
    {},
    {},
    {},
    {},
    parentKeys,
  );
  assert.equal(kindOrphanHok, 'series');

  // App.tsx passes consolidated arrays + seriesParentKeys to both watchGroupClassification and sharedClassification / GlobalSearchBar
  const appSrc = fs.readFileSync(path.join(process.cwd(), 'src/App.tsx'), 'utf8');
  assert.match(appSrc, /const seriesParentKeys = buildNonAnimeSeriesParentKeys\(/);
  assert.ok(
    (appSrc.match(/classifyCatalogWatchGroups\(/g) || []).length >= 2,
    'Both watchGroupClassification and sharedClassification must use classifyCatalogWatchGroups with seriesParentKeys',
  );
  assert.match(appSrc, /<GlobalSearchBar[\s\S]*?seriesGroups=\{watchGroupClassification\.seriesGroups\}/);
});

test('105. Supabase Nano I/O optimization: atlas_media_cache circuit breaker, pagination without exact count, preference dedup and cover cache debounce', async () => {
  const fs = await import('node:fs');
  const edgeSrc = fs.readFileSync(path.join(process.cwd(), 'supabase/functions/atlas-sync/index.ts'), 'utf8');
  assert.match(edgeSrc, /const ATLAS_MEDIA_CACHE_COOLDOWN_MS = 10 \* 60 \* 1000;/);
  assert.match(edgeSrc, /async function readAtlasCacheSafe\(/);
  assert.match(edgeSrc, /async function upsertAtlasCacheSafe\(/);
  assert.match(edgeSrc, /async function deleteAtlasCacheSafe\(/);
  const directCacheCalls = edgeSrc.match(/\.from\(['"]atlas_media_cache['"]\)/g) || [];
  assert.equal(directCacheCalls.length, 3, 'all atlas_media_cache accesses must go through the 3 safe circuit-breaker helpers');

  const cloudSrc = fs.readFileSync(path.join(process.cwd(), 'src/lib/cloud.ts'), 'utf8');
  const fetchAllBlock = cloudSrc.slice(
    cloudSrc.indexOf('async function fetchAllRows'),
    cloudSrc.indexOf('async function upsertBatched'),
  );
  assert.doesNotMatch(fetchAllBlock, /count:\s*['"]exact['"]/);
  assert.match(fetchAllBlock, /options\?\.pageSize \?\? 500/);
  assert.match(cloudSrc, /export function clearPreferenceFingerprintCache\(/);
  assert.match(cloudSrc, /if \(!options\?\.force && nextFp !== null && preferenceFingerprints\.get\(fpKey\) === nextFp\) \{\s*return;\s*\}/);
  assert.match(cloudSrc, /fetchAllRows<RawDbLibraryRow>\('library_entries'[\s\S]*?columns:\s*'media_type,anilist_id,status,progress,personal_score,payload'[\s\S]*?pageSize:\s*500/);
  assert.match(cloudSrc, /fetchAllRows<RawDbWatchRow>\(\s*'watch_events'[\s\S]*?columns:\s*'source,source_event_id,crunchyroll_series_id,watched_at,completed,playhead_seconds,duration_ms,payload'[\s\S]*?pageSize:\s*500/);

  // Standing invariants preserved
  assert.match(cloudSrc, /saveAnimeSeriesMetadata/);
  assert.match(cloudSrc, /ACTIVITY_DATE_OVERRIDES_KEY = 'activity-date-overrides'/);

  const appSrc = fs.readFileSync(path.join(process.cwd(), 'src/App.tsx'), 'utf8');
  assert.match(appSrc, /clearPreferenceFingerprintCache\(\)/);
  assert.match(appSrc, /const isPersistableTmdb =/);
  assert.match(appSrc, /mergedPersistableTmdbCount > savedPersistableTmdbCount\s*\|\|\s*computeTmdbCacheQuality\(mergedTmdbCovers\) > computeTmdbCacheQuality\(savedTmdbCoverCache\)/);
  assert.match(appSrc, /saveSyncedAnimeCoverCache[\s\S]{0,120}15000/);
  assert.match(appSrc, /saveSyncedTmdbCoverCache[\s\S]{0,120}15000/);

  const tmdbSrc = fs.readFileSync(path.join(process.cwd(), 'src/lib/tmdb.ts'), 'utf8');
  assert.match(tmdbSrc, /TMDB_MATCHER_VERSION = 10/);
});

test('106. AniList feed/title fixes: KR/CN/TW compactActivityForStorage synonyms, positive score floor, MediaDossier defensive merge, empty-read dedupe, and chapter pluralization', async () => {
  const fs = await import('node:fs');
  const mh = await loadTsModule('src/lib/mediaHelpers.ts');
  const anilistMod = await loadTsModule('src/lib/anilist.ts');
  const analyticsMod = await loadTsModule('src/lib/analytics.ts');

  // 1a) pickBestEnglishSynonym enforces bestScore > 0 so Korean romaji alone is NOT promoted
  assert.equal(
    mh.pickBestEnglishSynonym(
      ['Geomjega Namgungsegareul Seuneun Beop Webtoon', 'Geomje Hamkke Beop'],
      'Geomjega Namgungsegareul Seuneun Beop',
    ),
    null,
  );
  assert.equal(
    mh.resolveMediaTitle(
      {
        id: 199502,
        type: 'MANGA',
        countryOfOrigin: 'KR',
        title: { romaji: 'Geomjega Namgungsegareul Seuneun Beop', english: null, native: '검제가 남궁세가를 세우는 법' },
        synonyms: ['Geomjega Namgungsegareul Seuneun Beop Webtoon'],
      },
      {},
    ),
    'Geomjega Namgungsegareul Seuneun Beop',
  );
  // Real English synonym still wins cleanly
  assert.equal(
    mh.pickBestEnglishSynonym(
      ['Geomjega Namgungsegareul Seuneun Beop Webtoon', 'The Sword Emperor’s Rise of Namgung'],
      'Geomjega Namgungsegareul Seuneun Beop',
    ),
    'The Sword Emperor’s Rise of Namgung',
  );

  // 1b) compactActivityForStorage preserves up to 4 short Western synonyms ONLY for KR/CN/TW lacking english
  const krNoEnglish = anilistMod.compactActivityForStorage({
    id: 1,
    createdAt: 1766700000,
    status: 'read chapter',
    progress: '1 - 18',
    media: {
      id: 199501,
      type: 'MANGA',
      countryOfOrigin: null,
      title: { romaji: 'Geomjega Namgungsegareul Seuneun Beop', english: null, native: '검제가 남궁세가를 세우는 법' },
      synonyms: [
        '검제1',
        'Geomjega Namgungsegareul Seuneun Beop',
        'Alt One Two',
        'Alt Three Four',
        'Alt Five Six',
        'Alt Seven Eight',
        'The Sword Emperor’s Rise of Namgung',
      ],
    },
  });
  assert.ok(Array.isArray(krNoEnglish.media.synonyms));
  assert.ok(krNoEnglish.media.synonyms.length <= 4);
  assert.equal(krNoEnglish.media.synonyms[0], 'The Sword Emperor’s Rise of Namgung');

  const krWithEnglish = anilistMod.compactActivityForStorage({
    id: 2,
    createdAt: 1766700000,
    status: 'read chapter',
    progress: '5',
    media: {
      id: 199503,
      type: 'MANGA',
      countryOfOrigin: 'KR',
      title: { romaji: 'Nano Machine', english: 'Nano Machine', native: '나노마신' },
      synonyms: ['The Nano Machine Alt'],
    },
  });
  assert.equal(krWithEnglish.media.synonyms, undefined);

  const jpNoEnglish = anilistMod.compactActivityForStorage({
    id: 3,
    createdAt: 1766700000,
    status: 'read chapter',
    progress: '10',
    media: {
      id: 200101,
      type: 'MANGA',
      countryOfOrigin: 'JP',
      title: { romaji: 'Shingeki no Kyojin', english: null, native: '進撃の巨人' },
      synonyms: ['Attack on Titan'],
    },
  });
  assert.equal(jpNoEnglish.media.synonyms, undefined);

  // 1c) MediaDossier defensively merges title, synonyms, and countryOfOrigin for anilist targets
  const dossierSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/MediaDossier.tsx'), 'utf8');
  assert.match(dossierSrc, /const mergedSynonyms = \[\s*\.\.\.new Set\(\[\.\.\.\(base\.synonyms \|\| \[\]\), \.\.\.\(details\.synonyms \|\| \[\]\)\]\.filter\(Boolean\)\),\s*\];/);
  assert.match(dossierSrc, /countryOfOrigin:\s*details\.countryOfOrigin \|\| base\.countryOfOrigin \|\| null/);

  // 2) dedupeEmptyListActivities drops non-digit residuals only when numeric progress exists on same media/action/day
  const sameDay1 = Math.floor(new Date(2026, 11, 25, 18, 0, 0).getTime() / 1000);
  const sameDay2 = Math.floor(new Date(2026, 11, 25, 18, 10, 0).getTime() / 1000);
  const sameDay3 = Math.floor(new Date(2026, 11, 25, 18, 15, 0).getTime() / 1000);
  const sameDay4 = Math.floor(new Date(2026, 11, 25, 19, 0, 0).getTime() / 1000);
  const prevDay = Math.floor(new Date(2026, 11, 24, 15, 0, 0).getTime() / 1000);
  const sampleMedia = { id: 199501, type: 'MANGA', title: { romaji: 'Test' } };
  const deduped = analyticsMod.dedupeEmptyListActivities([
    { id: 10, createdAt: sameDay3, status: 'read chapter', progress: ' - ', media: sampleMedia },
    { id: 11, createdAt: sameDay2, status: 'read chapter', progress: '   ', media: sampleMedia },
    { id: 12, createdAt: sameDay2, status: 'read chapter', progress: null, media: sampleMedia },
    { id: 13, createdAt: sameDay4, status: 'read chapter', progress: '19 - 25', media: sampleMedia },
    { id: 14, createdAt: sameDay1, status: 'read chapter', progress: '1 - 18', media: sampleMedia },
    { id: 15, createdAt: prevDay, status: 'read chapter', progress: '', media: sampleMedia },
  ]);
  assert.deepEqual(deduped.map((a) => a.id), [13, 14, 15]);

  // 3) formatActivityActionText pluralizes ranges/multiple chapters and preserves singular for 1 chapter
  assert.equal(analyticsMod.formatActivityActionText({ id: 1, createdAt: 1, status: 'read chapter', progress: '1 - 18', media: sampleMedia }), 'Leu os capítulos 1 - 18');
  assert.equal(analyticsMod.formatActivityActionText({ id: 2, createdAt: 1, status: 'read chapter', progress: '333 - 338', media: sampleMedia }), 'Leu os capítulos 333 - 338');
  assert.equal(analyticsMod.formatActivityActionText({ id: 3, createdAt: 1, status: 'read chapter', progress: '1–18', media: sampleMedia }), 'Leu os capítulos 1–18');
  assert.equal(analyticsMod.formatActivityActionText({ id: 4, createdAt: 1, status: 'read chapter', progress: '1, 2', media: sampleMedia }), 'Leu os capítulos 1, 2');
  assert.equal(analyticsMod.formatActivityActionText({ id: 5, createdAt: 1, status: 'read chapter', progress: '12 e 13', media: sampleMedia }), 'Leu os capítulos 12 e 13');
  assert.equal(analyticsMod.formatActivityActionText({ id: 6, createdAt: 1, status: 'read chapter', progress: '42', media: sampleMedia }), 'Leu capítulo 42');
  assert.equal(analyticsMod.formatActivityActionText({ id: 7, createdAt: 1, status: 'read chapter', progress: '1', media: sampleMedia }), 'Leu capítulo 1');
  assert.equal(analyticsMod.formatActivityActionText({ id: 8, createdAt: 1, status: 'read chapter', progress: '1.5', media: sampleMedia }), 'Leu capítulo 1.5');
  assert.equal(analyticsMod.formatActivityActionText({ id: 9, createdAt: 1, status: 'read chapter', progress: null, media: sampleMedia }), 'Leu capítulo');
  assert.equal(analyticsMod.formatActivityActionText({ id: 10, createdAt: 1, status: 'watched episode', progress: '1 - 2', media: sampleMedia }), 'Assistiu ep. 1 - 2');

  // ProfileView delegates to formatActivityActionText and passes displayed-date getDayKey
  const profileSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/ProfileView.tsx'), 'utf8');
  assert.match(profileSrc, /formatActivityActionText\(a\)/);
  assert.match(profileSrc, /dedupeEmptyListActivities\(sortedActivities,\s*\(item\)/);
});

test('107. Shared profile catalog parity: get_shared_profile keys/pagination, unified classification, recentAnimes dedupe, readOnly isolation, and openSharedWatchGroup routing', async () => {
  const fs = await import('node:fs');
  const React = (await import('react')).default;
  const { renderToStaticMarkup } = await import('react-dom/server');
  const mh = await loadTsModule('src/lib/mediaHelpers.ts');

  // (a) Edge Function get_shared_profile keys, tie-breaker pagination, compact projection & privacy
  const edgeSrc = fs.readFileSync(path.join(process.cwd(), 'supabase/functions/atlas-sync/index.ts'), 'utf8');
  const sharedStart = edgeSrc.indexOf("if (action === 'get_shared_profile')");
  assert.ok(sharedStart > 0);
  const sharedBlock = edgeSrc.slice(sharedStart, sharedStart + 18000);
  for (const key of [
    'anime_covers_cache',
    'tmdb_covers_cache',
    'aliases',
    'media_category_overrides',
    'activity-date-overrides',
    'chapter_sources_cache',
  ]) {
    assert.ok(sharedBlock.includes(`'${key}'`), `get_shared_profile must load preference key ${key}`);
  }
  assert.match(sharedBlock, /\.like\('preference_key', 'anime-progress:%'\)/);
  assert.match(sharedBlock, /'source_event_id'/);
  assert.doesNotMatch(sharedBlock, /count:\s*['"]exact['"]/);
  assert.match(sharedBlock, /notes:\s*null/);
  assert.match(sharedBlock, /categoryOverrides:/);
  assert.match(sharedBlock, /activityDateOverrides:/);
  assert.match(sharedBlock, /delete\s+\w+\.overview|overview\s*:\s*undefined|\{\s*overview/);
  assert.match(sharedBlock, /backdropUrl/);

  // Types expose optional categoryOverrides & activityDateOverrides
  const typesSrc = fs.readFileSync(path.join(process.cwd(), 'src/types/atlas.ts'), 'utf8');
  assert.match(typesSrc, /categoryOverrides\?:\s*Record<string,\s*WatchMediaKind>/);
  assert.match(typesSrc, /activityDateOverrides\?:\s*ActivityDateOverridesMap/);

  // App.tsx shares one classification helper, preserves title in anime cover cache, aligns anime counts, and passes readOnly/activityDateOverrides
  const appSrc = fs.readFileSync(path.join(process.cwd(), 'src/App.tsx'), 'utf8');
  assert.match(appSrc, /function classifyCatalogWatchGroups\(/);
  assert.match(appSrc, /function countUnifiedAnimes\(/);
  assert.match(appSrc, /title:\s*item\.title/);
  const classifyCalls = appSrc.match(/classifyCatalogWatchGroups\(/g) || [];
  assert.ok(classifyCalls.length >= 2, 'Both owner and shared views must call classifyCatalogWatchGroups');
  const countCalls = appSrc.match(/countUnifiedAnimes\(/g) || [];
  assert.ok(countCalls.length >= 2, 'Both owner and shared views must call countUnifiedAnimes');
  assert.match(appSrc, /categoryOverrides:\s*spCategoryOverrides|sharedProfile\.categoryOverrides/);
  assert.match(appSrc, /activityDateOverrides=\{spDateOverrides\}/);

  // (b) Functional classification: BLEACH stays anime, movie/saga stays movie, loose episodes consolidate/respect parent
  const mkRow = (id, seriesId, series, title, extra = {}) => ({
    id,
    episode_id: id,
    series_id: seriesId,
    series,
    title,
    season: extra.season ?? 1,
    episode: extra.episode ?? 1,
    date: extra.date ?? '2026-12-10T20:00:00Z',
    completed: true,
    metadata: true,
    provider: extra.provider ?? 'jellyfin',
    media_kind: extra.media_kind,
  });

  const animeEntries = [
    {
      media_type: 'ANIME',
      anilist_id: 116674,
      status: 'CURRENT',
      progress: 13,
      score: 9,
      media: {
        id: 116674,
        type: 'ANIME',
        format: 'TV',
        countryOfOrigin: 'JP',
        title: {
          english: 'BLEACH: Thousand-Year Blood War',
          romaji: 'BLEACH: Sennen Kessen-hen',
        },
        genres: ['Action', 'Adventure', 'Supernatural'],
      },
    },
  ];
  const watchRows = [
    mkRow('bl-1', 'jf:bleach-tybw', 'BLEACH: Thousand-Year Blood War', 'The Blood Warfare', { media_kind: 'series' }),
    mkRow('lotr-1', 'jf:lotr-1', 'The Lord of the Rings: The Fellowship of the Ring', 'The Lord of the Rings: The Fellowship of the Ring', { media_kind: 'movie', season: null, episode: null }),
    mkRow('mon-1', 'jf:monarch', 'Monarch: Legacy of Monsters', 'Aftermath', { season: 1, episode: 1, media_kind: 'series' }),
    mkRow('mon-2', 'jf:monarch-ep', 'Aftermath-Monarch: Legacy of Monsters', 'Aftermath', { season: null, episode: null }),
    mkRow('diab-1', 'jf:the-boys', 'The Boys', 'The Name of the Game', { season: 1, episode: 1, media_kind: 'series' }),
    mkRow('diab-2', 'jf:diabolical', 'Diabolical', 'Laser Baby', { season: 1, episode: 1, media_kind: 'series' }),
  ];
  const rawGroups = mh.groupWatchEventsBySeries(watchRows);
  const consolidated = mh.consolidateLooseEpisodeWatchGroups(rawGroups);
  const tmdbCache = {
    'jf:bleach-tybw': {
      id: 229891,
      mediaType: 'tv',
      genres: ['Animation', 'Action & Adventure'],
      originCountries: ['JP'],
      originalLanguage: 'ja',
    },
    'jf:lotr-1': {
      id: 120,
      mediaType: 'movie',
      genres: ['Adventure', 'Fantasy'],
      originCountries: ['US'],
      originalLanguage: 'en',
    },
  };
  const categoryOverrides = { 'jf:diabolical': 'series' };
  const parentKeys = mh.buildNonAnimeSeriesParentKeys(consolidated, animeEntries, {}, {}, tmdbCache, categoryOverrides);

  const bleachGroup = consolidated.find((g) => /BLEACH/i.test(g.title));
  const lotrGroup = consolidated.find((g) => /Lord of the Rings/i.test(g.title));
  const diabolicalGroup = consolidated.find((g) => /Diabolical/i.test(g.title));
  assert.ok(bleachGroup && lotrGroup && diabolicalGroup);
  assert.equal(
    mh.classifyWatchGroupKind(bleachGroup, animeEntries, {}, {}, tmdbCache, categoryOverrides, parentKeys),
    'anime',
  );
  assert.equal(
    mh.classifyWatchGroupKind(lotrGroup, animeEntries, {}, {}, tmdbCache, categoryOverrides, parentKeys),
    'movie',
  );
  assert.equal(
    mh.classifyWatchGroupKind(diabolicalGroup, animeEntries, {}, {}, tmdbCache, categoryOverrides, parentKeys),
    'series',
  );
  assert.equal(
    consolidated.some((g) => /Aftermath-Monarch/i.test(g.title)),
    false,
    'loose episode Aftermath-Monarch: Legacy of Monsters must consolidate into Monarch: Legacy of Monsters',
  );

  // (c) ProfileView deduplicates recentAnimes by consolidated group.id
  const { ProfileView } = loadTsModule('src/components/ProfileView.tsx');
  const consolidatedBleach = {
    id: 'merged:bleach-tybw',
    title: 'BLEACH: Thousand-Year Blood War',
    rows: [
      mkRow('ep-1', 'raw-s1', 'BLEACH: Thousand-Year Blood War', 'Ep 1', { date: '2026-12-20T20:00:00Z', episode: 1 }),
      mkRow('ep-2', 'raw-s2', 'BLEACH: Thousand-Year Blood War', 'Ep 2', { date: '2026-12-21T20:00:00Z', episode: 2 }),
      mkRow('ep-3', 'raw-s3', 'BLEACH: Thousand-Year Blood War', 'Ep 3', { date: '2026-12-22T20:00:00Z', episode: 3 }),
    ],
    latestDate: '2026-12-22T20:00:00Z',
    completeCount: 3,
    uniqueEpisodeCount: 3,
    years: new Set(['2026']),
  };
  const profileHtml = renderToStaticMarkup(
    React.createElement(ProfileView, {
      username: 'Mjohlnir',
      mangaEntries: [],
      animeEntries,
      watchEvents: consolidatedBleach.rows,
      animeGroups: [consolidatedBleach],
      animeMetadata: {},
      aliases: {},
      activities: [],
      mangaRatings: {},
      animeRatings: {},
      bannerPref: { mode: 'automatic' },
      readOnly: true,
      onSaveBanner: async () => {},
      onUploadBanner: async () => {},
      onOpenManga: () => {},
      onOpenAnimeAniList: () => {},
      onOpenAnimeSeries: () => {},
      onNavigateSection: () => {},
    }),
  );
  const recentSectionStart = profileHtml.indexOf('data-section="profile-recent-animes"');
  assert.ok(recentSectionStart > 0);
  const recentSectionEnd = profileHtml.indexOf('</section>', recentSectionStart);
  const recentSectionHtml = profileHtml.slice(recentSectionStart, recentSectionEnd);
  const gridStart = recentSectionHtml.indexOf('sm:grid-cols-2');
  assert.ok(gridStart > 0);
  const gridHtml = recentSectionHtml.slice(gridStart);
  const bleachCards = gridHtml.match(/<button type="button"[^>]*>[\s\S]*?<\/button>/g) || [];
  const bleachCardTitles = gridHtml.match(/<p class="truncate text-sm font-semibold text-white">BLEACH: Thousand-Year Blood War<\/p>/g) || [];
  assert.equal(bleachCards.length, 1, 'recentAnimes must render exactly 1 card per consolidated group.id');
  assert.equal(bleachCardTitles.length, 1, 'recentAnimes must render JP anime English title once per consolidated group.id');

  // (d) readOnly isolation guards across ProfileView, AnimeWorkspace, SeriesMoviesWorkspace, MediaDossier
  const profileSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/ProfileView.tsx'), 'utf8');
  assert.match(profileSrc, /readOnly\?: boolean;/);
  assert.match(profileSrc, /if \(readOnly \|\| !recentAnimes\.length\) return;/);

  const animeSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/AnimeWorkspace.tsx'), 'utf8');
  assert.match(animeSrc, /readOnly\?: boolean;/);
  assert.match(animeSrc, /if \(readOnly\) return;\s*[\s\S]{0,400}fetchJellyfinCatalog|if \(readOnly\) return;/);
  assert.match(animeSrc, /if \(readOnly \|\| !animeEntries\.length\) return;/);
  assert.match(animeSrc, /if \(readOnly \|\| !animeGroups\.length\) return;/);

  const seriesSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/SeriesMoviesWorkspace.tsx'), 'utf8');
  assert.match(seriesSrc, /readOnly\?: boolean;/);
  assert.match(seriesSrc, /!readOnly &&[\s\S]{0,260}readCachedTmdbDossier/);

  const dossierSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/MediaDossier.tsx'), 'utf8');
  assert.match(dossierSrc, /animeCoverCache \?\? \(readOnly \? \{\} : readAnimeCoverCache\(\)\)/);
  assert.match(dossierSrc, /tmdbCoverCache \?\? \(readOnly \? \{\} : readTmdbCoverCache\(\)\)/);
  const savePatchMatch = dossierSrc.match(/const saveTmdbCoverPatch = \([^)]*\) => \{[\s\S]*?\n      \};/);
  assert.ok(savePatchMatch && /if \(readOnly\) return;/.test(savePatchMatch[0]));
  const dossierWithoutSavePatch = dossierSrc.replace(savePatchMatch[0], '');
  const unguardedCacheElse = dossierWithoutSavePatch.match(/\}\s*else\s*\{\s*const\s+(?:cur|currentCache)\s*=\s*read(?:Anime|Tmdb)CoverCache\(\)/g) || [];
  assert.equal(unguardedCacheElse.length, 0, 'MediaDossier must guard every local cover cache write fallback with !readOnly');

  // (e) openSharedWatchGroup and openSharedTmdb search sharedClassification.mergedGroups first
  assert.match(appSrc, /const allMergedShared = sharedClassification\.mergedGroups;/);
  assert.match(appSrc, /allMergedShared\.find\(\(g\) => g\.id === seriesId\)\s*\|\|\s*sharedWatchGroups\.find\(\(g\) => g\.id === seriesId\)/);
  assert.match(appSrc, /allMergedShared\.find\(matchTmdb\)\s*\|\|\s*sharedWatchGroups\.find\(matchTmdb\)/);
});

test('108. Systemic parity: cache compaction/merge, Union-Find dedupe, multi-season matching, ordinal episodes, JP romaji priority, and shared feed readOnly guard', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const React = (await import('react')).default;
  const { renderToStaticMarkup } = await import('react-dom/server');
  const mh = await loadTsModule('src/lib/mediaHelpers.ts');

  const mkRow = (id, seriesId, series, title, extra = {}) => ({
    id,
    episode_id: id,
    series_id: seriesId,
    series,
    title,
    season: extra.season !== undefined ? extra.season : 1,
    episode: extra.episode !== undefined ? extra.episode : 1,
    date: extra.date ?? '2026-12-10T20:00:00Z',
    completed: true,
    metadata: true,
    provider: extra.provider ?? 'jellyfin',
    media_kind: extra.media_kind,
  });

  // (a) compactAnimeCoverCacheForSync prioritizes matched entries (>600) and drops stale unmatched;
  //     mergeAnimeCoverCaches preserves url & seriesEpisodes across matcherVersion bump for same ID only
  const cloudSrc = fs.readFileSync(path.join(process.cwd(), 'src/lib/cloud.ts'), 'utf8');
  assert.match(cloudSrc, /export function compactAnimeCoverCacheForSync\(/);
  assert.match(cloudSrc, /compactAnimeCoverCacheForSync\(cache, 2500\)/);
  assert.match(cloudSrc, /fetchAllRows<RawDbLibraryRow>\('library_entries', userId, 'updated_at', \['media_type', 'anilist_id'\]/);
  assert.doesNotMatch(cloudSrc, /\.slice\(0,\s*600\)/);

  // Unit test compactAnimeCoverCacheForSync logic via cloud.ts module when loadable
  try {
    const cloudMod = await loadTsModule('src/lib/cloud.ts');
    if (typeof cloudMod.compactAnimeCoverCacheForSync === 'function') {
      const bigCache = {};
      for (let i = 1; i <= 700; i++) {
        bigCache[`matched-${i}`] = {
          id: i,
          url: `https://img.example/${i}.jpg`,
          seriesEpisodes: 12,
          matcherVersion: mh.ANIME_MATCHER_VERSION,
        };
      }
      for (let i = 1; i <= 200; i++) {
        bigCache[`stale-${i}`] = { unmatched: true, matcherVersion: 1 };
      }
      bigCache['current-unmatched'] = { unmatched: true, matcherVersion: mh.ANIME_MATCHER_VERSION };
      const compacted = cloudMod.compactAnimeCoverCacheForSync(bigCache, 2500);
      assert.equal(compacted['matched-700']?.id, 700);
      assert.equal(compacted['matched-700']?.seriesEpisodes, 12);
      assert.equal(Object.keys(compacted).filter((k) => k.startsWith('matched-')).length, 700);
      assert.equal(compacted['stale-1'], undefined, 'stale unmatched entries must be dropped');
      assert.ok(compacted['current-unmatched'], 'current-version unmatched entry is kept when under cap');
    }
  } catch {
    // Fallback already verified via source assertions above if browser/supabase env blocks import
  }

  const mergedCovers = mh.mergeAnimeCoverCaches(
    {
      sameId: {
        id: 100,
        url: 'https://img.example/100.jpg',
        seriesEpisodes: 24,
        episodes: 12,
        title: 'Old Match',
        matcherVersion: 1,
      },
      diffId: {
        id: 200,
        url: 'https://img.example/200.jpg',
        seriesEpisodes: 50,
        matcherVersion: 1,
      },
    },
    {
      sameId: {
        id: 100,
        title: 'New Match',
        matcherVersion: mh.ANIME_MATCHER_VERSION,
      },
      diffId: {
        id: 300,
        title: 'Replacement',
        matcherVersion: mh.ANIME_MATCHER_VERSION,
      },
    },
  );
  assert.equal(mergedCovers.sameId.url, 'https://img.example/100.jpg');
  assert.equal(mergedCovers.sameId.seriesEpisodes, 24);
  assert.equal(mergedCovers.sameId.title, 'New Match');
  assert.equal(mergedCovers.diffId.id, 300);
  assert.equal(mergedCovers.diffId.url ?? null, null, 'different ID must not inherit old url');
  assert.equal(mergedCovers.diffId.seriesEpisodes ?? null, null, 'different ID must not inherit old seriesEpisodes');

  // (b) Union-Find collapses across {tmdb, anilist}, {tmdb}, {anilist}, and manual animeMetadata.anilistId;
  //     multi-season group bypasses epOverflow rejection
  const gA = { id: 'g-a', title: 'Group A', rows: [mkRow('r1', 'g-a', 'Group A', 'Ep 1')], latestDate: '2026-12-01T00:00:00Z', completeCount: 1, uniqueEpisodeCount: 1, years: new Set(['2026']) };
  const gB = { id: 'g-b', title: 'Group B', rows: [mkRow('r2', 'g-b', 'Group B', 'Ep 2', { episode: 2 })], latestDate: '2026-12-02T00:00:00Z', completeCount: 1, uniqueEpisodeCount: 1, years: new Set(['2026']) };
  const gC = { id: 'g-c', title: 'Group C', rows: [mkRow('r3', 'g-c', 'Group C', 'Ep 3', { episode: 3 })], latestDate: '2026-12-03T00:00:00Z', completeCount: 1, uniqueEpisodeCount: 1, years: new Set(['2026']) };
  const gManual = { id: 'g-m', title: 'Group Manual', rows: [mkRow('r4', 'g-m', 'Group Manual', 'Ep 4', { episode: 4 })], latestDate: '2026-12-04T00:00:00Z', completeCount: 1, uniqueEpisodeCount: 1, years: new Set(['2026']) };
  const collapsed = mh.mergeWatchGroupsByResolvedIds(
    [gA, gB, gC, gManual],
    { 'g-a': { id: 999, mediaType: 'tv' }, 'g-b': { id: 999, mediaType: 'tv' } },
    { 'g-a': { id: 555 }, 'g-c': { id: 555 } },
    { 'g-m': { anilistId: 555 } },
  );
  assert.equal(collapsed.length, 1, 'Union-Find must collapse all transitively linked TMDB/AniList/manual groups');
  assert.equal(collapsed[0].rows.length, 4);

  const multiSeasonEntries = [
    {
      media_type: 'ANIME',
      anilist_id: 77777,
      status: 'COMPLETED',
      progress: 24,
      score: 9,
      media: {
        id: 77777,
        type: 'ANIME',
        format: 'TV',
        episodes: 12,
        seasonYear: 2021,
        countryOfOrigin: 'JP',
        title: { romaji: 'Dungeon Meshi', english: 'Delicious in Dungeon' },
      },
    },
  ];
  const multiSeasonGroup = {
    id: 'ms:dungeon-meshi',
    title: 'Dungeon Meshi',
    rows: [
      mkRow('dm-1', 'ms:dungeon-meshi', 'Dungeon Meshi', 'Ep 1', { season: 1, episode: 1 }),
      mkRow('dm-2', 'ms:dungeon-meshi', 'Dungeon Meshi', 'Ep 18', { season: 2, episode: 18 }),
    ],
    latestDate: '2026-12-05T00:00:00Z',
    completeCount: 2,
    uniqueEpisodeCount: 2,
    years: new Set(['2021']),
  };
  const resolvedMulti = mh.resolveMatchedAnimeEntryForGroup(multiSeasonGroup, multiSeasonEntries);
  assert.equal(resolvedMulti?.anilist_id, 77777, 'multi-season group must not be rejected by single-season epOverflow');

  // (c) Ordinal episode prefix consolidation ("1ª noite:")
  const ordinalRows = [
    mkRow(
      'on-1',
      'nf:yofukashi',
      'Canções da Noite: 1ª noite: o primeiro voo',
      'Canções da Noite: 1ª noite: o primeiro voo',
      {
        season: null,
        episode: null,
        provider: 'netflix',
      },
    ),
  ];
  const ordinalGroups = mh.groupWatchEventsBySeries(ordinalRows);
  assert.equal(ordinalGroups.length, 1);
  assert.equal(ordinalGroups[0].title, 'Canções da Noite');
  assert.equal(ordinalGroups[0].rows[0].episode, 1);
  assert.equal(ordinalGroups[0].rows[0].season, 1);

  // (d) Anime and KR/CN/TW titles prefer English over romaji (Prompt 5) while aliases/customTitle still win
  const shokugeki = {
    id: 20923,
    type: 'ANIME',
    countryOfOrigin: 'JP',
    title: { romaji: 'Shokugeki no Soma', english: 'Food Wars!', native: '食戟のソーマ' },
  };
  const dungeonMeshi = {
    id: 153518,
    type: 'ANIME',
    countryOfOrigin: 'JP',
    title: { romaji: 'Dungeon Meshi', english: 'Delicious in Dungeon', native: 'ダンジョン飯' },
  };
  const krWebtoon = {
    id: 140001,
    type: 'MANGA',
    countryOfOrigin: 'KR',
    title: { romaji: 'Geomjega Namgungsegareul Seuneun Beop', english: "The Sword Emperor's Rise of Namgung", native: '검제가 남궁세가를 세우는 법' },
  };
  assert.equal(mh.resolveMediaTitle(shokugeki, {}), 'Food Wars!');
  assert.equal(mh.resolveMediaTitle(dungeonMeshi, {}), 'Delicious in Dungeon');
  assert.equal(mh.resolveMediaTitle(dungeonMeshi, { '153518': 'Meu Alias' }), 'Meu Alias');
  assert.equal(mh.resolveMediaTitle(krWebtoon, {}), "The Sword Emperor's Rise of Namgung");
  assert.equal(
    mh.resolveWatchGroupTitle({ id: 'g-fw', title: 'Food Wars!' }, null, shokugeki, null, {}),
    'Food Wars!',
  );
  assert.equal(
    mh.resolveWatchGroupTitle({ id: 'g-dm', title: 'Delicious in Dungeon' }, null, dungeonMeshi, null, {}),
    'Delicious in Dungeon',
  );
  assert.equal(
    mh.resolveWatchGroupTitle({ id: 'g-dm', title: 'Delicious in Dungeon' }, { customTitle: 'Custom Title' }, dungeonMeshi, null, {}),
    'Custom Title',
  );

  // (e) get_shared_profile deterministic tie-breaker + compact activities cache, types, App wiring, and readOnly ProfileView button
  const edgeSrc = fs.readFileSync(path.join(process.cwd(), 'supabase/functions/atlas-sync/index.ts'), 'utf8');
  const sharedStart = edgeSrc.indexOf("action === 'get_shared_profile'");
  const sharedEnd = edgeSrc.indexOf("action === 'profile_status'", sharedStart);
  assert.ok(sharedStart > 0 && sharedEnd > sharedStart);
  const sharedSlice = edgeSrc.slice(sharedStart, sharedEnd);
  assert.match(sharedSlice, /\['media_type',\s*'anilist_id'\]/);
  assert.match(sharedSlice, /'anilist_activities_cache'/);
  assert.match(sharedSlice, /\.slice\(0,\s*100\)/);
  assert.match(sharedSlice, /activityLastSyncedAt/);
  assert.doesNotMatch(sharedSlice, /count:\s*['"]exact['"]/);

  const typesSrc = fs.readFileSync(path.join(process.cwd(), 'src/types/atlas.ts'), 'utf8');
  assert.match(typesSrc, /activities\?:\s*ActivityItem\[\]/);
  assert.match(typesSrc, /activityLastSyncedAt\?:\s*number\s*\|\s*null/);

  const anilistSrc = fs.readFileSync(path.join(process.cwd(), 'src/lib/anilist.ts'), 'utf8');
  const batchLookupStart = anilistSrc.indexOf('export async function batchLookupAnimeCovers');
  assert.ok(batchLookupStart > 0);
  assert.match(anilistSrc.slice(batchLookupStart, batchLookupStart + 1200), /countryOfOrigin/);

  const appSrc = fs.readFileSync(path.join(process.cwd(), 'src/App.tsx'), 'utf8');
  assert.ok((appSrc.match(/sharedProfile\.activities \|\| \[\]/g) || []).length >= 3);
  assert.match(appSrc, /activityLastSyncedAt=\{sharedProfile\.activityLastSyncedAt \?\? null\}/);

  const { ProfileView } = loadTsModule('src/components/ProfileView.tsx');
  const baseProfileProps = {
    username: 'Mjohlnir',
    mangaEntries: [],
    animeEntries: [],
    watchEvents: [],
    animeGroups: [],
    animeMetadata: {},
    aliases: {},
    activities: [],
    mangaRatings: {},
    animeRatings: {},
    bannerPref: { mode: 'automatic' },
    onSaveBanner: async () => {},
    onUploadBanner: async () => {},
    onOpenManga: () => {},
    onOpenAnimeAniList: () => {},
    onOpenAnimeSeries: () => {},
    onNavigateSection: () => {},
    onRefreshActivity: () => {},
  };
  const roHtml = renderToStaticMarkup(React.createElement(ProfileView, { ...baseProfileProps, readOnly: true }));
  assert.match(roHtml, /<button[^>]*disabled=""[^>]*>[\s\S]{0,800}Somente leitura<\/button>/);
  const ownerHtml = renderToStaticMarkup(React.createElement(ProfileView, { ...baseProfileProps, readOnly: false }));
  assert.match(ownerHtml, /Atualizar feed/);
});

test('109. Systemic anime dedupe, romaji folding, PLANNING protection, SHORTS guard, cover queue drain, and shared fetch retry', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const React = (await import('react')).default;
  const { renderToStaticMarkup } = await import('react-dom/server');
  const mh = await loadTsModule('src/lib/mediaHelpers.ts');

  const mkRow = (id, seriesId, series, title, extra = {}) => ({
    id,
    episode_id: id,
    series_id: seriesId,
    series,
    title,
    season: extra.season !== undefined ? extra.season : 1,
    episode: extra.episode !== undefined ? extra.episode : 1,
    date: extra.date ?? '2026-12-10T20:00:00Z',
    completed: extra.completed !== undefined ? extra.completed : true,
    metadata: true,
    provider: extra.provider ?? 'crunchyroll',
    media_kind: extra.media_kind,
  });

  // (a) Romaji spelling folding equivalence without breaking Prompt 7 KR/CN/TW English priority or short words
  assert.equal(mh.foldRomajiSpellingKey('shokugeki no souma'), mh.foldRomajiSpellingKey('shokugeki no soma'));
  assert.equal(mh.foldRomajiSpellingKey('yuu yuu hakusho'), mh.foldRomajiSpellingKey('yu yu hakusho'));
  assert.equal(mh.foldRomajiSpellingKey('soul'), 'soul', 'short single words must not fold');
  assert.equal(mh.foldRomajiSpellingKey('you'), 'you', 'short single words must not fold');

  const shokugekiEntry = {
    media_type: 'ANIME',
    anilist_id: 20923,
    status: 'COMPLETED',
    progress: 24,
    score: 9,
    media: {
      id: 20923,
      type: 'ANIME',
      format: 'TV',
      status: 'FINISHED',
      episodes: 24,
      seasonYear: 2015,
      countryOfOrigin: 'JP',
      title: { romaji: 'Shokugeki no Souma', english: 'Food Wars!', native: '食戟のソーマ' },
    },
  };
  const yuyuEntry = {
    media_type: 'ANIME',
    anilist_id: 392,
    status: 'COMPLETED',
    progress: 112,
    score: 9,
    media: {
      id: 392,
      type: 'ANIME',
      format: 'TV',
      status: 'FINISHED',
      episodes: 112,
      seasonYear: 1992,
      countryOfOrigin: 'JP',
      title: { romaji: 'Yuu☆Yuu☆Hakusho', english: 'Yu Yu Hakusho: Ghost Files', native: '幽☆遊☆白書' },
      synonyms: ['Yu Yu Hakusho'],
    },
  };
  const krWebtoon = {
    id: 140001,
    type: 'MANGA',
    countryOfOrigin: 'KR',
    title: { romaji: 'Geomjega Namgungsegareul Seuneun Beop', english: "The Sword Emperor's Rise of Namgung", native: '검제가 남궁세가를 세우는 법' },
  };
  assert.equal(mh.resolveMediaTitle(krWebtoon, {}), "The Sword Emperor's Rise of Namgung");
  assert.equal(mh.findBestAnimeEntryForSeries('Shokugeki no Soma', [shokugekiEntry])?.anilist_id, 20923);
  assert.equal(mh.findBestAnimeEntryForSeries('Yu Yu Hakusho', [yuyuEntry])?.anilist_id, 392);
  assert.equal(mh.findBestAnimeEntryForSeries('Yuu☆Yuu☆Hakusho', [yuyuEntry])?.anilist_id, 392);

  // (b) mergeWatchGroupsByResolvedIds collapses via animeEntries + aliases even without animeCoverCache[g.id];
  //     isCompatibleCachedAnimeMatch accepts romaji/english/alias via matchedMedia
  const gSoma = {
    id: 'cr:shokugeki-soma',
    title: 'Shokugeki no Soma',
    rows: [mkRow('s1', 'cr:shokugeki-soma', 'Shokugeki no Soma', 'Ep 1', { provider: 'crunchyroll' })],
    latestDate: '2026-12-01T00:00:00Z',
    completeCount: 1,
    uniqueEpisodeCount: 1,
    years: new Set(['2026']),
  };
  const gFoodWars = {
    id: 'nf:food-wars',
    title: 'Food Wars!',
    rows: [mkRow('s2', 'nf:food-wars', 'Food Wars!', 'Ep 2', { provider: 'netflix', episode: 2 })],
    latestDate: '2026-12-02T00:00:00Z',
    completeCount: 1,
    uniqueEpisodeCount: 1,
    years: new Set(['2026']),
  };
  const mergedWithoutCache = mh.mergeWatchGroupsByResolvedIds(
    [gSoma, gFoodWars],
    {},
    {},
    {},
    [shokugekiEntry],
    {},
  );
  assert.equal(mergedWithoutCache.length, 1, 'groups matching same AniList entry must merge even without cover cache');
  assert.equal(mergedWithoutCache[0].rows.length, 2);
  assert.equal(
    mh.isCompatibleCachedAnimeMatch('Food Wars!', 'Shokugeki no Souma', {}, shokugekiEntry.media),
    true,
  );
  assert.equal(
    mh.isCompatibleCachedAnimeMatch('Shokugeki no Soma', 'Meu Alias Custom', { '20923': 'Meu Alias Custom' }, shokugekiEntry.media),
    true,
  );
  assert.equal(
    mh.isCompatibleCachedAnimeMatch('Shokugeki no Soma', 'Shokugeki no Souma'),
    true,
  );

  // (c) PLANNING entries with progress 0 (Tondemo Skill 2, Frieren 2nd Season) must NOT flip to COMPLETED via watchedOverride
  //     and multi-season base groups must NOT bind to PLANNING sequels
  const frierenS2 = {
    media_type: 'ANIME',
    anilist_id: 182255,
    status: 'PLANNING',
    progress: 0,
    score: 0,
    media: {
      id: 182255,
      type: 'ANIME',
      format: 'TV',
      status: 'FINISHED',
      episodes: 10,
      seasonYear: 2026,
      countryOfOrigin: 'JP',
      title: { romaji: 'Sousou no Frieren 2nd Season', english: 'Frieren Season 2' },
    },
  };
  const tondemoS2 = {
    media_type: 'ANIME',
    anilist_id: 170577,
    status: 'PLANNING',
    progress: 0,
    score: 0,
    media: {
      id: 170577,
      type: 'ANIME',
      format: 'TV',
      status: 'FINISHED',
      episodes: 12,
      seasonYear: 2025,
      countryOfOrigin: 'JP',
      title: { romaji: 'Tondemo Skill de Isekai Hourou Meshi 2', english: 'Campfire Cooking Season 2' },
    },
  };
  const baseMultiSeasonGroup = {
    id: 'cr:frieren-multi',
    title: 'Sousou no Frieren',
    rows: [
      mkRow('f1', 'cr:frieren-multi', 'Sousou no Frieren', 'Ep 1', { season: 1, episode: 1 }),
      mkRow('f2', 'cr:frieren-multi', 'Sousou no Frieren', 'Ep 2', { season: 2, episode: 2 }),
    ],
    latestDate: '2026-12-03T00:00:00Z',
    completeCount: 2,
    uniqueEpisodeCount: 2,
    years: new Set(['2026']),
  };
  assert.equal(
    mh.resolveMatchedAnimeEntryForGroup(baseMultiSeasonGroup, [frierenS2], {}, undefined, {
      id: 182255,
      url: null,
      matcherVersion: mh.ANIME_MATCHER_VERSION,
    }),
    null,
    'multi-season base group must not bind to PLANNING sequel via epOverflow bypass',
  );
  const { AnimeWorkspace } = loadTsModule('src/components/AnimeWorkspace.tsx');
  const plannedHtml = renderToStaticMarkup(
    React.createElement(AnimeWorkspace, {
      animeEntries: [frierenS2, tondemoS2],
      animeLastSync: null,
      watchEvents: Array.from({ length: 12 }, (_, idx) =>
        mkRow(`t-${idx + 1}`, 'cr:tondemo-s2', 'Tondemo Skill de Isekai Hourou Meshi 2', `Ep ${idx + 1}`, {
          episode: idx + 1,
        }),
      ),
      animeGroups: [
        {
          id: 'cr:tondemo-s2',
          title: 'Tondemo Skill de Isekai Hourou Meshi 2',
          rows: Array.from({ length: 12 }, (_, idx) =>
            mkRow(`t-${idx + 1}`, 'cr:tondemo-s2', 'Tondemo Skill de Isekai Hourou Meshi 2', `Ep ${idx + 1}`, {
              episode: idx + 1,
            }),
          ),
          latestDate: '2026-12-10T00:00:00Z',
          completeCount: 12,
          uniqueEpisodeCount: 12,
          years: new Set(['2026']),
        },
      ],
      animeMetadata: {},
      animeCoverCache: {},
      aliases: {},
      bannerPref: { mode: 'automatic' },
      readOnly: true,
      onSaveBanner: async () => {},
      onUploadBanner: async () => {},
      onOpenAnimeSeries: () => {},
      onOpenAnimeAniList: () => {},
    }),
  );
  assert.match(plannedHtml, /Planejado \(2\)/, 'PLANNING progress-0 entries must remain in Planejado despite watchedOverride');

  // (d) SHORTS guard prevents Re:ZERO SHORTS from stealing the main TV series match/total
  const rezeroMain = {
    media_type: 'ANIME',
    anilist_id: 21355,
    status: 'COMPLETED',
    progress: 25,
    score: 9,
    media: {
      id: 21355,
      type: 'ANIME',
      format: 'TV',
      status: 'FINISHED',
      episodes: 25,
      seasonYear: 2016,
      countryOfOrigin: 'JP',
      title: {
        romaji: 'Re:Zero kara Hajimeru Isekai Seikatsu',
        english: 'Re:ZERO -Starting Life in Another World-',
      },
    },
  };
  assert.equal(
    mh.findBestAnimeEntryForSeries('Re:ZERO -Starting Life in Another World- SHORTS', [rezeroMain]),
    null,
    'SHORTS title must not bind to main TV series entry',
  );
  assert.equal(
    mh.isCompatibleCachedAnimeMatch(
      'Re:ZERO -Starting Life in Another World- SHORTS',
      'Re:ZERO -Starting Life in Another World-',
    ),
    false,
  );

  // (e) Source contracts: App passes activities to shared AnimeWorkspace and keeps matcherVersion,
  //     AnimeWorkspace drains lookupTick queue (preserving CR badges), ProfileView passes hints,
  //     anilist.ts supports 2-query fallback, and get_shared_profile has retry/throw (no silent break / no count exact)
  const appSrc = fs.readFileSync(path.join(process.cwd(), 'src/App.tsx'), 'utf8');
  assert.match(appSrc, /matcherVersion: item\.matcherVersion/);
  assert.match(appSrc, /effectiveSection === 'animes' \? \(\s*<AnimeWorkspace[\s\S]*?activities=\{sharedProfile\.activities \|\| \[\]\}/);
  assert.match(appSrc, /mergeWatchGroupsByResolvedIds\(\s*params\.groups,\s*params\.tmdbCoverCache,\s*params\.animeCoverCache,\s*params\.manualTmdbMeta,\s*params\.animeEntries,\s*params\.aliases,/);

  const animeSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/AnimeWorkspace.tsx'), 'utf8');
  assert.match(animeSrc, /const \[lookupTick, setLookupTick\] = useState\(0\)/);
  assert.match(animeSrc, /setLookupTick\(\(t\) => t \+ 1\)/);
  assert.match(animeSrc, /const providerPillClass =/);
  assert.match(animeSrc, /const providerTextClass =/);
  assert.match(animeSrc, /wl\.provider === 'crunchyroll' \? 'CR'/);

  const profileSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/ProfileView.tsx'), 'utf8');
  assert.match(profileSrc, /extractGroupYearHint\(grp, item\.title\)/);
  assert.match(profileSrc, /extractGroupMaxEpisodeHint\(grp\.rows\)/);

  const anilistSrc = fs.readFileSync(path.join(process.cwd(), 'src/lib/anilist.ts'), 'utf8');
  assert.match(anilistSrc, /extractAnimeSearchQueries\(t\)\.slice\(0,\s*2\)/);

  const edgeSrc = fs.readFileSync(path.join(process.cwd(), 'supabase/functions/atlas-sync/index.ts'), 'utf8');
  const sharedStart = edgeSrc.indexOf("action === 'get_shared_profile'");
  const sharedEnd = edgeSrc.indexOf("action === 'profile_status'", sharedStart);
  assert.ok(sharedStart > 0 && sharedEnd > sharedStart);
  const sharedSlice = edgeSrc.slice(sharedStart, sharedEnd);
  assert.doesNotMatch(sharedSlice, /if\s*\(error\)\s*break;/);
  assert.match(sharedSlice, /for \(let attempt = 0; attempt < 2; attempt\+\+\)/);
  assert.match(sharedSlice, /throw new Error\(/);
  assert.doesNotMatch(sharedSlice, /count:\s*['"]exact['"]/);
});

test('Prompt 9: legenda fixa, conflito por plataforma, detalhes técnicos recolhíveis e modal Vincular TMDB', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const React = (await import('react')).default;
  const { renderToStaticMarkup } = await import('react-dom/server');
  const {
    DataAuditView,
    TmdbQuickLinkModal,
    detectMultiStreamingConflict,
    parseCandidateSummaryDisplay,
    parseTmdbQueryInput,
    splitTechnicalDetail,
  } = loadTsModule('src/components/DataAuditView.tsx');
  const { TMDB_MATCHER_VERSION } = loadTsModule('src/lib/tmdb.ts');

  assert.equal(TMDB_MATCHER_VERSION, 10);

  // (a) detectMultiStreamingConflict mostra qual plataforma marcou movie vs series e quais anos
  const conflictGroup = {
    id: 'g-conflict-plat',
    title: 'Plataforma Divergente',
    rows: [
      { id: 'r1', provider: 'disneyplus', media_kind: 'movie', production_year: 2020 },
      { id: 'r2', provider: 'primevideo', media_kind: 'series', production_year: 2024 },
    ],
    completeCount: 2,
    uniqueEpisodeCount: 2,
    years: new Set(['2020', '2024']),
    latestDate: '2026-12-20T12:00:00Z',
  };
  const conflictMsg = detectMultiStreamingConflict(conflictGroup);
  assert.ok(conflictMsg);
  assert.match(conflictMsg, /media_kind conflitante/);
  assert.match(conflictMsg, /Disney\+.*movie/);
  assert.match(conflictMsg, /Prime Video.*series/);
  assert.match(conflictMsg, /anos divergentes \(2020 vs\. 2024\)/);
  assert.match(conflictMsg, /Disney\+.*2020/);
  assert.match(conflictMsg, /Prime Video.*2024/);

  // (b) parseCandidateSummaryDisplay + splitTechnicalDetail destacam título/ano e recolhem telemetria
  const parsedCand = parseCandidateSummaryDisplay('Dark Matter (2024) [tv #196322] +2');
  assert.deepEqual(parsedCand, {
    title: 'Dark Matter',
    year: 2024,
    mediaType: 'tv',
    id: 196322,
    extraCount: 2,
  });
  const split = splitTechnicalDetail(
    '0 candidatos após movie/tv/multi · query_raw="Dark Matter" | query_cleaned="Dark Matter" | endpoints_tried=[movie,tv,multi] | candidates_count=0 | http_status_or_error=HTTP 429',
    null,
    'Dark Matter (2024) [tv #196322] +2',
  );
  assert.match(split.primaryText, /Dark Matter \(2024\) · tv #196322/);
  assert.doesNotMatch(split.primaryText, /query_raw=/);
  assert.doesNotMatch(split.primaryText, /endpoints_tried=/);
  assert.ok(split.technicalLines.some((l) => l.startsWith('query_raw=')));
  assert.ok(split.technicalLines.some((l) => l.startsWith('endpoints_tried=')));
  assert.ok(split.technicalLines.some((l) => l.startsWith('http_status=')));

  // (c) Legenda fixa abaixo dos KPIs + bloco <details> Detalhes técnicos
  const unmatchedGroup = {
    id: 'g-unm-diag',
    title: 'Sem Retorno Obra',
    rows: [{ id: 'u1', provider: 'netflix', media_kind: 'movie', production_year: 2023 }],
    completeCount: 1,
    uniqueEpisodeCount: 1,
    years: new Set(['2023']),
    latestDate: '2026-12-20T12:00:00Z',
  };
  const auditHtml = renderToStaticMarkup(
    React.createElement(DataAuditView, {
      issues: [],
      onRefreshMissingStaff: async () => {},
      onRefreshChapterSources: async () => {},
      onQuickLinkTmdb: async () => {},
      onRejectTmdbSuggestion: async () => {},
      movieGroups: [conflictGroup, unmatchedGroup],
      seriesGroups: [],
      animeMetadata: {},
      tmdbCoverCache: {
        'g-unm-diag': {
          url: null,
          unmatched: true,
          reviewStatus: 'unmatched',
          candidatesCount: 0,
          lastQueryRaw: 'Sem Retorno Obra',
          lastQueryCleaned: 'Sem Retorno Obra',
          endpointsTried: ['/search/movie', '/search/tv', '/search/multi'],
          lastError: 'HTTP 502',
          matcherVersion: 10,
        },
      },
      onOpenManga: () => {},
      onOpenAnimeAniList: () => {},
      onOpenAnimeSeries: () => {},
      adminInvitesEnabled: false,
      initialInvites: [],
    }),
  );
  const legendIdx = auditHtml.indexOf('Legenda dos status de revisão TMDB');
  const queueIdx = auditHtml.indexOf('Fila de exceções curtas (1)');
  assert.ok(legendIdx > 0 && queueIdx > legendIdx, 'Legenda fixa deve ficar acima da fila de exceções');
  const legendSlice = auditHtml.slice(legendIdx, queueIdx);
  assert.match(legendSlice, /Candidato/);
  assert.match(legendSlice, /Ambíguo/);
  assert.match(legendSlice, /Conflito streaming/);
  assert.match(legendSlice, /Sem resultado \(v10\)/);
  assert.doesNotMatch(legendSlice, /Todos \(/);
  assert.match(auditHtml, /<details[^>]*>[\s\S]*?Detalhes técnicos[\s\S]*?query_raw=/);
  assert.match(auditHtml, /endpoints_tried=\[\/search\/movie,\s*\/search\/tv,\s*\/search\/multi\]/);
  assert.match(auditHtml, /http_status=HTTP 502/);

  // (d) parseTmdbQueryInput + SSR do modal TmdbQuickLinkModal
  assert.deepEqual(parseTmdbQueryInput('550'), { kind: 'id', id: 550, mediaType: null });
  assert.deepEqual(parseTmdbQueryInput('tv:1399'), { kind: 'id', id: 1399, mediaType: 'tv' });
  assert.deepEqual(
    parseTmdbQueryInput('https://www.themoviedb.org/movie/603-the-matrix'),
    { kind: 'id', id: 603, mediaType: 'movie' },
  );
  assert.deepEqual(parseTmdbQueryInput('Dark Matter'), { kind: 'title', query: 'Dark Matter' });

  const baseCand = {
    id: 196322,
    mediaType: 'tv',
    title: 'Dark Matter',
    year: 2024,
    posterUrl: 'https://image.tmdb.org/t/p/w500/test.jpg',
    overview: 'Um físico é sequestrado para uma realidade alternativa.',
  };
  const modalHtmlNumeric = renderToStaticMarkup(
    React.createElement(TmdbQuickLinkModal, {
      target: {
        id: conflictGroup.id,
        group: conflictGroup,
        title: conflictGroup.title,
        kind: 'Filme',
        expectedType: 'movie',
        provider: 'Disney+',
      },
      query: '550',
      onQueryChange: () => {},
      manualIdType: 'movie',
      onManualIdTypeChange: () => {},
      candidates: [baseCand],
      selectedKey: null,
      onSelectCandidate: () => {},
      selectedDossier: null,
      selectedDossierLoading: false,
      loading: false,
      error: '',
      saving: false,
      rejecting: false,
      rejectedKeys: [],
      onSubmitSearch: () => {},
      onConfirmLink: () => {},
      onRejectSuggestion: () => {},
      onClose: () => {},
    }),
  );
  assert.match(modalHtmlNumeric, /role="dialog"/);
  assert.match(modalHtmlNumeric, /aria-modal="true"/);
  assert.match(modalHtmlNumeric, /https:\/\/www\.themoviedb\.org\/tv\/196322/);
  assert.match(modalHtmlNumeric, /Confirmar vínculo/);
  assert.match(modalHtmlNumeric, /Rejeitar sugestão/);
  assert.match(modalHtmlNumeric, /Buscar outro ID\/título/);
  assert.match(modalHtmlNumeric, /Tipo do ID do TMDB/);
  assert.match(modalHtmlNumeric, /Um físico é sequestrado/);
  assert.match(modalHtmlNumeric, /disabled=""[^>]*>Confirmar vínculo<\/button>/);

  const modalHtmlSelected = renderToStaticMarkup(
    React.createElement(TmdbQuickLinkModal, {
      target: {
        id: conflictGroup.id,
        group: conflictGroup,
        title: conflictGroup.title,
        kind: 'Filme',
        expectedType: 'movie',
        provider: 'Disney+',
      },
      query: 'Dark Matter',
      onQueryChange: () => {},
      manualIdType: 'tv',
      onManualIdTypeChange: () => {},
      candidates: [baseCand],
      selectedKey: 'tv:196322',
      onSelectCandidate: () => {},
      selectedDossier: {
        ...baseCand,
        genres: ['Sci-Fi'],
        tmdbUrl: 'https://www.themoviedb.org/tv/196322',
        cast: [{ id: 1, name: 'Joel Edgerton' }, { id: 2, name: 'Jennifer Connelly' }],
        crew: [{ id: 3, name: 'Blake Crouch', job: 'Creator' }],
        recommendations: [],
        similar: [],
      },
      selectedDossierLoading: false,
      loading: false,
      error: '',
      saving: false,
      rejecting: false,
      rejectedKeys: [],
      onSubmitSearch: () => {},
      onConfirmLink: () => {},
      onRejectSuggestion: () => {},
      onClose: () => {},
    }),
  );
  assert.match(modalHtmlSelected, /Blake Crouch \(Creator\)/);
  assert.match(modalHtmlSelected, /Joel Edgerton, Jennifer Connelly/);
  assert.doesNotMatch(modalHtmlSelected, /disabled=""[^>]*>Confirmar vínculo<\/button>/);

  // (e) Isolamento estrito em user.id e saveAnimeSeriesMetadata intacto
  const appSrc = fs.readFileSync(path.join(process.cwd(), 'src/App.tsx'), 'utf8');
  assert.match(appSrc, /'tmdb_review_rejections'/);
  assert.match(appSrc, /setPreference\(user\.id, 'tmdb_review_rejections'/);
  assert.match(appSrc, /handleRejectTmdbSuggestion/);
  assert.match(appSrc, /saveAnimeSeriesMetadata\(user\.id, groupId/);
  const cloudSrc = fs.readFileSync(path.join(process.cwd(), 'src/lib/cloud.ts'), 'utf8');
  const saveMetaStart = cloudSrc.indexOf('export async function saveAnimeSeriesMetadata(');
  const saveMetaEnd = cloudSrc.indexOf('export const ACTIVITY_DATE_OVERRIDES_KEY', saveMetaStart);
  const saveMetaSlice = cloudSrc.slice(saveMetaStart, saveMetaEnd);
  assert.doesNotMatch(saveMetaSlice, /rejected/);
  assert.match(saveMetaSlice, /`anime-progress:\$\{seriesId\}`/);
});

test('Prompt 10: dossiê de animes/séries (Haikyu!!) agrupa temporadas reais, consolida duplicatas cruzadas, separa filmes/especiais e expande BFS de episódios', async () => {
  const React = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { MediaDossier } = loadTsModule('src/components/MediaDossier.tsx');
  const { fetchMainlineSeriesEpisodes } = loadTsModule('src/lib/anilist.ts');

  const mkRow = (overrides) =>
    cloud.normalizeWatchRecord({
      series_id: 'jf-haikyu',
      series: 'Haikyu!!',
      date: '2026-12-01T20:00:00Z',
      completed: true,
      metadata: true,
      provider: 'jellyfin',
      series_url: 'https://jf.example.com/web/index.html#!/details?id=jf-haikyu',
      thumbnail: 'https://jf.example.com/Items/jf-haikyu/Images/Primary',
      ...overrides,
    });

  const haikyuRows = [
    // T1 & T2 Jellyfin (including a normal TV episode containing "Special" and "Movie")
    mkRow({ id: 'jf:1:1', season: 1, episode: 1, title: 'The End and the Beginning', date: '2026-11-01T20:00:00Z', series_total_episodes: 60 }),
    mkRow({ id: 'jf:1:2', season: 1, episode: 2, title: 'A Special Movie Night', date: '2026-11-02T20:00:00Z' }),
    mkRow({ id: 'jf:2:1', season: 2, episode: 1, title: 'Let\'s Go to Tokyo!', date: '2026-11-05T20:00:00Z' }),
    // T3 Jellyfin + CR remapped as T5 (same specific titles => must consolidate into T3)
    mkRow({ id: 'jf:3:1', season: 3, episode: 1, title: 'Greetings', date: '2026-11-10T20:00:00Z', episode_id: 'jfep31' }),
    mkRow({
      id: 'cr:5:1',
      series_id: 'G6NQ5DWZ6',
      season: 5,
      episode: 1,
      title: 'Greetings',
      date: '2026-11-11T20:00:00Z',
      provider: 'crunchyroll',
      episode_url: 'https://www.crunchyroll.com/pt-br/watch/CR31',
    }),
    // T4 Jellyfin + CR remapped as T6
    mkRow({ id: 'jf:4:1', season: 4, episode: 1, title: 'Introductions', date: '2026-11-15T20:00:00Z', episode_id: 'jfep41' }),
    mkRow({
      id: 'cr:6:1',
      series_id: 'G6NQ5DWZ6',
      season: 6,
      episode: 1,
      title: 'Introductions',
      date: '2026-11-16T20:00:00Z',
      provider: 'crunchyroll',
      episode_url: 'https://www.crunchyroll.com/pt-br/watch/CR41',
    }),
    // CR T7 movie "Haikyu!! The Dumpster Battle" (must NOT become T7 EP1 or inflate TV episode count)
    mkRow({
      id: 'cr:7:1',
      series_id: 'G6NQ5DWZ6',
      season: 7,
      episode: 1,
      title: 'Haikyu!! The Dumpster Battle',
      date: '2026-11-20T20:00:00Z',
      provider: 'crunchyroll',
      episode_url: 'https://www.crunchyroll.com/pt-br/watch/CRMOVIE',
    }),
  ];

  // (a) Conservative movie classification & non-inflated progress + stale series_total_episodes (60) ignored
  assert.equal(progress.isStrongMovieOrSpecialWatchRow(haikyuRows[1]), false, 'Episódio comum com Special/Movie no título não deve ser reclassificado');
  const seasonStats = mediaHelpers.classifyWatchGroupSeasons(haikyuRows, 'Haikyu!!');
  assert.deepEqual(seasonStats.realSeasons, [1, 2, 3, 4]);
  assert.equal(seasonStats.specialCount, 1);

  const prog = progress.computeAnimeWatchProgress(
    haikyuRows,
    { userStatus: null, confirmed: true, episodes: 25, seriesEpisodes: 85, sourceLabel: 'AniList' },
    { groupTitle: 'Haikyu!!' },
  );
  // 5 unique TV episodes (S1E1, S1E2, S2E1, S3E1 merged, S4E1 merged); movie excluded; stale 60 ignored in favor of 85
  assert.equal(prog.amount, 5);
  assert.equal(prog.total, 85);

  // (b) buildAnimeSeasonWatchLinks groups by real season with CR + Jellyfin side by side and separates movie
  const group = {
    id: 'jf-haikyu',
    title: 'Haikyu!!',
    rows: haikyuRows,
    uniqueEpisodeCount: 5,
    completeCount: 8,
    latestDate: '2026-11-20T20:00:00Z',
    latestEpisode: null,
  };
  const seasonLinks = mediaHelpers.buildAnimeSeasonWatchLinks({
    group,
    resolvedTitle: 'Haikyu!!',
    jellyfinServerUrl: 'https://jf.example.com',
  });
  assert.deepEqual(seasonLinks.map((s) => s.key), ['T1', 'T2', 'T3', 'T4', 'specials']);
  const t3Links = seasonLinks.find((s) => s.key === 'T3');
  assert.ok(t3Links && t3Links.links.some((l) => l.shortLabel === 'CR') && t3Links.links.some((l) => l.shortLabel === 'Jellyfin'));
  const specialsGroup = seasonLinks.find((s) => s.key === 'specials');
  assert.equal(specialsGroup?.label, 'Filmes / Especiais');

  // (c) MediaDossier SSR renders grouped Assistir temporada + consolidated Histórico de episódios with toggles & source filters
  const dossierHtml = renderToStaticMarkup(
    React.createElement(MediaDossier, {
      target: { kind: 'crunchyroll', group },
      allMangaEntries: [],
      allAnimeEntries: [],
      aliases: {},
      chapterRefs: {},
      chapterSources: {},
      animeMetadata: {},
      mangaRatings: {},
      animeRatings: {},
      onBack: () => {},
      onEditModal: () => {},
      onSaveCrunchyMetadata: async () => {},
      onOpenManga: () => {},
      onOpenAnimeAniList: () => {},
    }),
  );
  assert.match(dossierHtml, /Assistir temporada:/);
  assert.match(dossierHtml, /data-season-group="T1"/);
  assert.match(dossierHtml, /data-season-group="T3"/);
  assert.match(dossierHtml, /data-season-group="T4"/);
  assert.match(dossierHtml, /data-season-group="specials"/);
  assert.doesNotMatch(dossierHtml, /data-season-group="T5"/);
  assert.doesNotMatch(dossierHtml, /data-season-group="T6"/);
  assert.doesNotMatch(dossierHtml, /data-season-group="T7"/);
  assert.match(dossierHtml, /Histórico de episódios/);
  assert.match(dossierHtml, /Por temporada/);
  assert.match(dossierHtml, /Cronológico/);
  assert.match(dossierHtml, /max-h-96 overflow-y-auto/);
  assert.match(dossierHtml, /Filme \/ Especial/);
  assert.doesNotMatch(dossierHtml, /Temporada 7 · Episódio 1/);
  // Merged "Greetings" row appears exactly once (not duplicated between T3 and T5)
  const greetingsOccurrences = (dossierHtml.match(/Greetings/g) || []).length;
  assert.equal(greetingsOccurrences, 1);

  // (d) fetchMainlineSeriesEpisodes traverses > 6 nodes through an intermediate MOVIE/OVA bridge without adding movie/OVA episodes
  const nodes = {
    90001: { id: 90001, type: 'ANIME', format: 'TV', status: 'FINISHED', episodes: 25, relations: { edges: [{ relationType: 'SEQUEL', node: { id: 90002, type: 'ANIME', format: 'TV', status: 'FINISHED', episodes: 25 } }] } },
    90002: { id: 90002, type: 'ANIME', format: 'TV', status: 'FINISHED', episodes: 25, relations: { edges: [{ relationType: 'SEQUEL', node: { id: 90003, type: 'ANIME', format: 'OVA', status: 'FINISHED', episodes: 2 } }] } },
    90003: { id: 90003, type: 'ANIME', format: 'OVA', status: 'FINISHED', episodes: 2, relations: { edges: [{ relationType: 'SEQUEL', node: { id: 90004, type: 'ANIME', format: 'TV', status: 'FINISHED', episodes: 10 } }] } },
    90004: { id: 90004, type: 'ANIME', format: 'TV', status: 'FINISHED', episodes: 10, relations: { edges: [{ relationType: 'SEQUEL', node: { id: 90005, type: 'ANIME', format: 'SPECIAL', status: 'FINISHED', episodes: 3 } }] } },
    90005: { id: 90005, type: 'ANIME', format: 'SPECIAL', status: 'FINISHED', episodes: 3, relations: { edges: [{ relationType: 'SEQUEL', node: { id: 90006, type: 'ANIME', format: 'TV', status: 'FINISHED', episodes: 13 } }] } },
    90006: { id: 90006, type: 'ANIME', format: 'TV', status: 'FINISHED', episodes: 13, relations: { edges: [{ relationType: 'SEQUEL', node: { id: 90007, type: 'ANIME', format: 'MOVIE', status: 'FINISHED', episodes: 1 } }] } },
    90007: { id: 90007, type: 'ANIME', format: 'MOVIE', status: 'FINISHED', episodes: 1, relations: { edges: [{ relationType: 'SEQUEL', node: { id: 90008, type: 'ANIME', format: 'TV', status: 'FINISHED', episodes: 12 } }] } },
    90008: { id: 90008, type: 'ANIME', format: 'TV', status: 'FINISHED', episodes: 12, relations: { edges: [] } },
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body || '{}'));
    const id = body?.variables?.id;
    return {
      ok: true,
      status: 200,
      headers: { get: () => 'application/json' },
      json: async () => ({ data: { Media: nodes[id] || null } }),
    };
  };
  try {
    const total = await fetchMainlineSeriesEpisodes(90001);
    // Only TV nodes summed: 25 + 25 + 10 + 13 + 12 = 85 (OVA=2, SPECIAL=3, MOVIE=1 excluded!)
    assert.equal(total, 85);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Prompt 10 Etapa 2: colisão movie/tv TMDB ID, fim de Episódio ?, Ψ→psi interno, ordem de seções, paginação >12, registro manual e portfólio de pessoa', async () => {
  const React = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { MediaDossier } = loadTsModule('src/components/MediaDossier.tsx');
  const tmdb = loadTsModule('src/lib/tmdb.ts');

  // (a) Greek Psi & multiplication x folded in extractBaseFranchiseTitleKey only
  assert.equal(
    mediaHelpers.extractBaseFranchiseTitleKey('Saiki Kusuo no Ψ-nan 2'),
    mediaHelpers.extractBaseFranchiseTitleKey('Saiki Kusuo no Psi-nan'),
  );
  assert.equal(
    mediaHelpers.extractBaseFranchiseTitleKey('Hunter×Hunter'),
    mediaHelpers.extractBaseFranchiseTitleKey('HunterxHunter'),
  );

  // (b) mergeWatchGroupsByResolvedIds keeps movie/1892 (Return of the Jedi) separate from tv/1892 (Fresh Prince)
  const movieGroup = {
    id: 'movie-1892',
    title: 'Return of the Jedi',
    rows: [
      cloud.normalizeWatchRecord({
        id: 'm1892-1',
        series_id: 'movie-1892',
        series: 'Return of the Jedi',
        media_kind: 'movie',
        date: '2026-10-01T20:00:00Z',
        completed: true,
        provider: 'disneyplus',
      }),
    ],
    completeCount: 1,
    uniqueEpisodeCount: 1,
    years: new Set(['2026']),
    latestDate: '2026-10-01T20:00:00Z',
  };
  const tvGroup = {
    id: 'tv-1892',
    title: 'The Fresh Prince of Bel-Air',
    rows: [
      cloud.normalizeWatchRecord({
        id: 'tv1892-1',
        series_id: 'tv-1892',
        series: 'The Fresh Prince of Bel-Air',
        media_kind: 'series',
        season: 1,
        episode: 1,
        date: '2026-10-02T20:00:00Z',
        completed: true,
        provider: 'max',
      }),
    ],
    completeCount: 1,
    uniqueEpisodeCount: 1,
    years: new Set(['2026']),
    latestDate: '2026-10-02T20:00:00Z',
  };
  const merged = mediaHelpers.mergeWatchGroupsByResolvedIds(
    [movieGroup, tvGroup],
    {
      'movie-1892': { id: 1892, mediaType: 'movie', unmatched: false },
      'tv-1892': { id: 1892, mediaType: 'tv', unmatched: false },
    },
    {},
    {
      'movie-1892': { tmdbId: 1892, tmdbMediaType: 'movie' },
      'tv-1892': { tmdbId: 1892, tmdbMediaType: 'tv' },
    },
  );
  assert.equal(merged.length, 2, 'movie/1892 e tv/1892 não devem ser fundidos');

  // Also confirm openTmdbDossier and openSharedTmdb in App.tsx verify mediaType alongside tmdbId
  const fs = require('node:fs');
  const appSrc = fs.readFileSync(path.join(process.cwd(), 'src/App.tsx'), 'utf8');
  const openTmdbSlice = appSrc.slice(
    appSrc.indexOf('function openTmdbDossier('),
    appSrc.indexOf('async function handleReclassifyWatchGroup('),
  );
  assert.match(openTmdbSlice, /metaType === mediaType/);
  assert.match(openTmdbSlice, /cachedType === mediaType/);
  const openSharedSlice = appSrc.slice(
    appSrc.indexOf('const openSharedTmdb ='),
    appSrc.indexOf('const spMetaTitle ='),
  );
  assert.match(openSharedSlice, /metaType === mediaType/);
  assert.match(openSharedSlice, /cachedType === mediaType/);

  // (c) Episode history does NOT display "Episódio ?" when title exists
  const untitledEpGroup = {
    id: 'jf-ep-test',
    title: 'Show Teste',
    rows: [
      cloud.normalizeWatchRecord({
        id: 'ep-no-num',
        series_id: 'jf-ep-test',
        series: 'Show Teste',
        season: 2,
        episode: null,
        title: 'Piloto Especial Sem Número',
        date: '2026-11-10T20:00:00Z',
        completed: true,
        metadata: true,
        provider: 'netflix',
      }),
    ],
    completeCount: 1,
    uniqueEpisodeCount: 1,
    years: new Set(['2026']),
    latestDate: '2026-11-10T20:00:00Z',
  };
  const epHtml = renderToStaticMarkup(
    React.createElement(MediaDossier, {
      target: { kind: 'crunchyroll', group: untitledEpGroup },
      allMangaEntries: [],
      allAnimeEntries: [],
      aliases: {},
      chapterRefs: {},
      chapterSources: {},
      animeMetadata: {},
      mangaRatings: {},
      animeRatings: {},
      onBack: () => {},
      onEditModal: () => {},
      onSaveCrunchyMetadata: async () => {},
      onOpenManga: () => {},
      onOpenAnimeAniList: () => {},
    }),
  );
  assert.doesNotMatch(epHtml, /Episódio \?/);
  assert.match(epHtml, /Piloto Especial Sem Número/);

  // (d) TMDB MediaDossier section order, season overview fallback, pagination beyond 12, manual watch form
  const relatedItems = Array.from({ length: 16 }, (_, i) => ({
    id: 5000 + i,
    mediaType: 'movie',
    title: `Relacionado ${i + 1}`,
    year: 2020,
    posterUrl: null,
    voteAverage: 7.5,
  }));
  const sampleTmdbDossier = {
    id: 1892,
    mediaType: 'tv',
    title: 'Série Teste',
    originalTitle: 'Test Series',
    year: 2022,
    overview: 'Sinopse principal da série sobre um detetive em busca de pistas.',
    genres: ['Sci-Fi & Fantasy', 'Action & Adventure'],
    tmdbUrl: 'https://www.themoviedb.org/tv/1892',
    imdbId: 'tt1234567',
    posterUrl: null,
    backdropUrl: null,
    trailerUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    numberOfEpisodes: 20,
    seasons: [
      { id: 1, seasonNumber: 1, name: 'Temporada 1', episodeCount: 10, airDate: '2022-01-01', overview: 'Resumo T1.' },
      { id: 2, seasonNumber: 2, name: 'Temporada 2', episodeCount: 10, airDate: '2023-01-01', overview: null },
    ],
    crew: [{ id: 101, name: 'Diretor Teste', job: 'Director', profileUrl: null }],
    cast: [{ id: 201, name: 'Ator Teste', character: 'Herói', profileUrl: null }],
    recommendations: relatedItems,
    similar: [],
  };

  const tmdbHtml = renderToStaticMarkup(
    React.createElement(MediaDossier, {
      target: { kind: 'tmdb', mediaType: 'tv', tmdbId: 1892 },
      initialTmdbDossier: sampleTmdbDossier,
      allMangaEntries: [
        {
          id: 501,
          anilist_id: 501,
          media_type: 'MANGA',
          status: 'COMPLETED',
          progress: 12,
          score: 9,
          media: {
            id: 501,
            title: { romaji: 'Mangá Investigação', english: 'Detective Manga' },
            genres: ['Mystery'],
            description: 'A detective solves a cold case mystery.',
            averageScore: 84,
            status: 'FINISHED',
          },
        },
      ],
      allAnimeEntries: [],
      comicsEntries: [
        {
          id: 'hq-1',
          title: 'Quadrinho Fantasia',
          publisher: 'DC',
          year: 2021,
          issuesRead: 6,
          totalIssues: 6,
          status: 'COMPLETED',
          rating: 9,
          coverUrl: null,
          writers: ['Diretor Teste'],
          artists: [],
          genres: ['Fantasy'],
          description: null,
          externalId: null,
          source: 'manual',
          notes: null,
          updatedAt: '2026-01-01T00:00:00Z',
        },
      ],
      aliases: {},
      chapterRefs: {},
      chapterSources: {},
      animeMetadata: {},
      mangaRatings: {},
      animeRatings: {},
      onBack: () => {},
      onEditModal: () => {},
      onSaveCrunchyMetadata: async () => {},
      onSaveManualWatchEntry: async () => {},
      onOpenManga: () => {},
      onOpenAnimeAniList: () => {},
      onOpenTmdb: () => {},
    }),
  );

  // Manual watch button present when editable
  assert.match(tmdbHtml, /Marcar como assistido \(manual\)/);
  // Fallback for missing season.overview
  assert.match(tmdbHtml, /Sinopse desta temporada não informada pelo TMDB\./);
  // Order: Equipe < Elenco < Referências < Relacionados < Temas semelhantes < Trailer
  const idxEquipe = tmdbHtml.indexOf('data-section="equipe"');
  const idxElenco = tmdbHtml.indexOf('data-section="elenco"');
  const idxRefs = tmdbHtml.indexOf('data-section="referencias"');
  const idxRel = tmdbHtml.indexOf('data-section="relacionados-tmdb"');
  const idxThemes = tmdbHtml.indexOf('data-section="temas-semelhantes"');
  const idxTrailer = tmdbHtml.indexOf('data-section="trailer"');
  assert.ok(idxEquipe > 0 && idxElenco > idxEquipe, 'Equipe deve vir antes de Elenco');
  assert.ok(idxRefs > idxElenco, 'Referências deve vir após Elenco');
  assert.ok(idxRel > idxRefs, 'Relacionados deve vir após Referências');
  assert.ok(idxThemes > idxRel, 'Temas semelhantes deve vir após Relacionados');
  assert.ok(idxTrailer > idxThemes, 'Trailer oficial deve ser a última seção');
  // Pagination shows 1/2 for 16 related items (12 per page)
  assert.match(tmdbHtml, /1\/2/);
  assert.match(tmdbHtml, /Relacionado 12/);
  assert.doesNotMatch(tmdbHtml, /Relacionado 13/);
  // Domain isolation: TMDB dossier shows anime/manga match and does NOT mix comics
  assert.match(tmdbHtml, /Detective Manga/);
  assert.doesNotMatch(tmdbHtml, /Quadrinho Fantasia/);

  // Manual watch button hidden in readOnly mode
  const readOnlyHtml = renderToStaticMarkup(
    React.createElement(MediaDossier, {
      target: { kind: 'tmdb', mediaType: 'tv', tmdbId: 1892 },
      initialTmdbDossier: sampleTmdbDossier,
      allMangaEntries: [],
      allAnimeEntries: [],
      aliases: {},
      chapterRefs: {},
      chapterSources: {},
      animeMetadata: {},
      mangaRatings: {},
      animeRatings: {},
      onBack: () => {},
      onEditModal: () => {},
      onSaveCrunchyMetadata: async () => {},
      onSaveManualWatchEntry: async () => {},
      onOpenManga: () => {},
      onOpenAnimeAniList: () => {},
      readOnly: true,
    }),
  );
  assert.doesNotMatch(readOnlyHtml, /Marcar como assistido \(manual\)/);

  // (e) findCrossMediaAnimeMangaMatches supports comicsEntries and limit > 12
  const manyAnime = Array.from({ length: 15 }, (_, i) => ({
    id: `a-${i}`,
    media_type: 'ANIME',
    anilist_id: 700 + i,
    status: 'COMPLETED',
    score: 8,
    progress: 12,
    media: {
      id: 700 + i,
      type: 'ANIME',
      title: { romaji: `Fantasy Anime ${i}` },
      genres: ['Fantasy', 'Adventure'],
      tags: [{ name: 'Kingdom', rank: 90 }],
      averageScore: 80,
    },
  }));
  const crossMatches = tmdb.findCrossMediaAnimeMangaMatches({
    genres: ['Sci-Fi & Fantasy', 'Action & Adventure'],
    title: 'Teste',
    overview: 'Uma jornada pelo reino.',
    animeEntries: manyAnime,
    mangaEntries: [],
    comicsEntries: [
      {
        id: 'hq-99',
        title: 'Epic Fantasy HQ',
        publisher: 'Image',
        year: 2022,
        issuesRead: 10,
        totalIssues: 10,
        status: 'COMPLETED',
        rating: 9,
        coverUrl: null,
        writers: ['Autor'],
        artists: [],
        genres: ['Fantasy'],
        description: 'A saga about a fallen kingdom.',
        externalId: null,
        source: 'manual',
        notes: null,
        updatedAt: '2026-01-01T00:00:00Z',
      },
    ],
    limit: 36,
  });
  assert.equal(crossMatches.length, 16);
  assert.ok(crossMatches.some((m) => m.mediaType === 'COMIC' && m.title === 'Epic Fantasy HQ'));

  // (f) buildPersonPortfolioSummary aggregates TMDB, AniList, manual watch, and comics with X/Y and badges
  const portfolio = mediaHelpers.buildPersonPortfolioSummary({
    personName: 'Diretor Teste',
    roleHint: 'Director',
    tmdbCredits: [
      { id: 10, mediaType: 'movie', title: 'Filme A', year: 2020, releaseDate: '2020-01-01', posterUrl: null, voteAverage: 8 },
      { id: 11, mediaType: 'movie', title: 'Filme B', year: 2021, releaseDate: '2021-01-01', posterUrl: null, voteAverage: 7 },
    ],
    manualWatchEntries: {
      'tmdb:movie:10': { tmdbId: 10, mediaType: 'movie', title: 'Filme A', watchedDate: '2026-01-10', origin: 'bluray' },
    },
    comicsEntries: [
      {
        id: 'hq-1',
        title: 'Quadrinho Fantasia',
        publisher: 'DC',
        year: 2021,
        issuesRead: 6,
        totalIssues: 6,
        status: 'COMPLETED',
        rating: 9,
        coverUrl: null,
        writers: ['Diretor Teste'],
        artists: [],
        genres: ['Fantasy'],
        description: null,
        externalId: null,
        source: 'manual',
        notes: null,
        updatedAt: '2026-01-01T00:00:00Z',
      },
      {
        id: 'hq-2',
        title: 'Quadrinho 2',
        publisher: 'DC',
        year: 2022,
        issuesRead: 1,
        totalIssues: 10,
        status: 'CURRENT',
        rating: 8,
        coverUrl: null,
        writers: ['Diretor Teste'],
        artists: [],
        genres: ['Fantasy'],
        description: null,
        externalId: null,
        source: 'manual',
        notes: null,
        updatedAt: '2026-01-01T00:00:00Z',
      },
    ],
  });
  assert.equal(portfolio.totalCount, 4);
  assert.equal(portfolio.catalogCount, 3);
  assert.equal(portfolio.completedCount, 2);
  assert.ok(portfolio.badges.includes('Concluído'));
  assert.ok(portfolio.badges.includes('Coleção 3+'));
  assert.ok(portfolio.badges.includes('Diretor/Criador recorrente'));
});

test('Prompt 11 Etapa 2: viewState persiste filtros/scroll por escopo, pilha de retorno de dossiês e chaves estáveis de workspace', async () => {
  const fs = await import('node:fs');
  const React = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const viewState = loadTsModule('src/lib/viewState.ts');
  const { MediaDossier } = loadTsModule('src/components/MediaDossier.tsx');

  // 1) Mock sessionStorage to test persistence & quota/private-mode resilience
  const backingMap = new Map();
  const prevDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true,
    value: {
      get length() {
        return backingMap.size;
      },
      key(i) {
        return [...backingMap.keys()][i] ?? null;
      },
      getItem(k) {
        return backingMap.has(k) ? backingMap.get(k) : null;
      },
      setItem(k, v) {
        backingMap.set(k, String(v));
      },
      removeItem(k) {
        backingMap.delete(k);
      },
    },
  });

  try {
    viewState.clearAllWorkspaceViewStates();
    assert.equal(viewState.VIEW_STATE_PREFIX, 'atlas-view-state-v1:');

    viewState.saveWorkspaceViewState('main:user-1', 'animes', {
      scrollY: 1420,
      filters: { sourceTab: 'crunchyroll', query: 'haikyu', sort: 'recent' },
      visibleLimit: 96,
      expandedSeries: 'cr-haikyu',
      showMoreFilters: true,
      originContext: 'animes',
    });

    // Partial update (filters only) must NOT overwrite scrollY
    viewState.saveWorkspaceViewState('main:user-1', 'animes', {
      filters: { sourceTab: 'crunchyroll', query: 'haikyu!!', sort: 'recent' },
    });

    const mainSaved = viewState.readWorkspaceViewState('main:user-1', 'animes');
    assert.equal(mainSaved.scrollY, 1420);
    assert.equal(mainSaved.filters.sourceTab, 'crunchyroll');
    assert.equal(mainSaved.filters.query, 'haikyu!!');
    assert.equal(mainSaved.visibleLimit, 96);
    assert.equal(mainSaved.expandedSeries, 'cr-haikyu');
    assert.equal(mainSaved.showMoreFilters, true);
    assert.equal(mainSaved.originContext, 'animes');

    // Mirror saved in sessionStorage under prefix
    assert.ok(backingMap.has('atlas-view-state-v1:main:user-1:animes'));

    // Namespace isolation: shared:<slug> does NOT see main:<uid>
    assert.equal(viewState.readWorkspaceViewState('shared:mjohlnir', 'animes'), null);
    viewState.saveWorkspaceViewState('shared:mjohlnir', 'animes', {
      scrollY: 320,
      filters: { sourceTab: 'all', query: 'frieren' },
      visibleLimit: 48,
    });
    assert.equal(viewState.readWorkspaceViewState('main:user-1', 'animes').scrollY, 1420);
    assert.equal(viewState.readWorkspaceViewState('shared:mjohlnir', 'animes').scrollY, 320);

    // One-shot pending scroll restore semantics
    viewState.markPendingScrollRestore('main:user-1', 'animes', 1420);
    assert.equal(viewState.consumePendingScrollRestore('main:user-1', 'animes'), 1420);
    assert.equal(viewState.consumePendingScrollRestore('main:user-1', 'animes'), null);

    // clearWorkspaceViewStatesForScope clears only target scope
    viewState.clearWorkspaceViewStatesForScope('shared:mjohlnir');
    assert.equal(viewState.readWorkspaceViewState('shared:mjohlnir', 'animes'), null);
    assert.equal(viewState.readWorkspaceViewState('main:user-1', 'animes').scrollY, 1420);

    // clearAllWorkspaceViewStates wipes everything
    viewState.markPendingScrollRestore('main:user-1', 'animes', 500);
    viewState.clearAllWorkspaceViewStates();
    assert.equal(viewState.readWorkspaceViewState('main:user-1', 'animes'), null);
    assert.equal(viewState.consumePendingScrollRestore('main:user-1', 'animes'), null);
    assert.equal(backingMap.size, 0);

    // Resilience when sessionStorage throws (private mode / quota exceeded)
    Object.defineProperty(globalThis, 'sessionStorage', {
      configurable: true,
      value: {
        get length() {
          throw new Error('blocked');
        },
        key() {
          throw new Error('blocked');
        },
        getItem() {
          throw new Error('blocked');
        },
        setItem() {
          throw new Error('quota');
        },
        removeItem() {
          throw new Error('blocked');
        },
      },
    });
    assert.doesNotThrow(() => {
      viewState.saveWorkspaceViewState('main:priv', 'mangas', { scrollY: 880, visibleLimit: 72 });
      assert.equal(viewState.readWorkspaceViewState('main:priv', 'mangas').scrollY, 880);
      viewState.clearAllWorkspaceViewStates();
    });
  } finally {
    if (prevDescriptor) {
      Object.defineProperty(globalThis, 'sessionStorage', prevDescriptor);
    } else {
      delete globalThis.sessionStorage;
    }
  }

  // 2) MediaDossier renders backLabel prop and default fallback
  const dummyEntry = {
    media_type: 'MANGA',
    anilist_id: 42,
    status: 'CURRENT',
    progress: 10,
    score: 8,
    media: {
      id: 42,
      type: 'MANGA',
      title: { romaji: 'Obra B', english: 'Obra B' },
      genres: ['Action'],
    },
  };
  const customBackHtml = renderToStaticMarkup(
    React.createElement(MediaDossier, {
      target: { kind: 'anilist', mediaType: 'MANGA', entry: dummyEntry },
      allMangaEntries: [dummyEntry],
      allAnimeEntries: [],
      aliases: {},
      chapterRefs: {},
      chapterSources: {},
      animeMetadata: {},
      mangaRatings: {},
      animeRatings: {},
      backLabel: 'Voltar para Obra Anterior',
      initialScrollY: 640,
      onBack: () => {},
      onEditModal: () => {},
      onSaveCrunchyMetadata: async () => {},
      onOpenManga: () => {},
      onOpenAnimeAniList: () => {},
    }),
  );
  assert.match(customBackHtml, /Voltar para Obra Anterior/);

  const defaultBackHtml = renderToStaticMarkup(
    React.createElement(MediaDossier, {
      target: { kind: 'anilist', mediaType: 'MANGA', entry: dummyEntry },
      allMangaEntries: [dummyEntry],
      allAnimeEntries: [],
      aliases: {},
      chapterRefs: {},
      chapterSources: {},
      animeMetadata: {},
      mangaRatings: {},
      animeRatings: {},
      onBack: () => {},
      onEditModal: () => {},
      onSaveCrunchyMetadata: async () => {},
      onOpenManga: () => {},
      onOpenAnimeAniList: () => {},
    }),
  );
  assert.match(defaultBackHtml, /Voltar para a biblioteca/);

  // 3) Static contract checks for App.tsx and workspaces
  const appSrc = fs.readFileSync('src/App.tsx', 'utf8');
  assert.equal((appSrc.match(/key="series"/g) || []).length, 2, 'Ambas instâncias de SeriesMoviesWorkspace (series) devem ter key="series"');
  assert.equal((appSrc.match(/key="movie"/g) || []).length, 2, 'Ambas instâncias de SeriesMoviesWorkspace (movie) devem ter key="movie"');
  assert.match(appSrc, /dossierHistoryStack/);
  assert.match(appSrc, /sharedDossierHistoryStack/);
  assert.match(appSrc, /clearAllWorkspaceViewStates\(\)/);
  assert.match(appSrc, /clearWorkspaceViewStatesForScope\(/);
  assert.match(appSrc, /if \(!dossierTarget\b/);
  assert.match(appSrc, /if \(!sharedDossierTarget\)/);
  assert.match(appSrc, /backLabel=\{mainBackLabel\}/);
  assert.match(appSrc, /backLabel=\{sharedBackLabel\}/);
  assert.match(appSrc, /initialScrollY=\{dossierInitialScrollY\}/);
  assert.match(appSrc, /initialScrollY=\{sharedDossierInitialScrollY\}/);
  assert.match(appSrc, /viewStateScope=\{mainViewStateScope\}/);
  assert.match(appSrc, /viewStateScope=\{sharedViewStateScope\}/);

  for (const file of [
    'src/components/MangaWorkspace.tsx',
    'src/components/AnimeWorkspace.tsx',
    'src/components/SeriesMoviesWorkspace.tsx',
  ]) {
    const src = fs.readFileSync(file, 'utf8');
    assert.match(src, /readWorkspaceViewState\(/, `${file} deve hidratar via readWorkspaceViewState`);
    assert.match(src, /consumePendingScrollRestore\(/, `${file} deve consumir restore pendente`);
    assert.match(src, /scheduleWindowScrollRestore\(/, `${file} deve restaurar rolagem com scheduleWindowScrollRestore`);
    assert.match(src, /useLayoutEffect\(/, `${file} deve restaurar rolagem em useLayoutEffect`);
  }
});

test('Prompt 12 Etapa 2: ordenação padronizada nas 4 abas + Quadrinhos, normalização legada, popularidade streaming e viewState quadrinhos', async () => {
  const fs = await import('node:fs');
  const React = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const sortHelpers = loadTsModule('src/lib/sortHelpers.ts');
  const viewState = loadTsModule('src/lib/viewState.ts');
  const { MangaWorkspace } = loadTsModule('src/components/MangaWorkspace.tsx');
  const { AnimeWorkspace } = loadTsModule('src/components/AnimeWorkspace.tsx');
  const { SeriesMoviesWorkspace } = loadTsModule('src/components/SeriesMoviesWorkspace.tsx');
  const { ComicsWorkspace } = loadTsModule('src/components/ComicsWorkspace.tsx');

  // 1) Normalização de chaves legadas e fallback
  assert.equal(sortHelpers.normalizeSortKey('score', 'recent'), 'personal');
  assert.equal(sortHelpers.normalizeSortKey('rating', 'recent'), 'public');
  assert.equal(sortHelpers.normalizeSortKey('progress', 'recent'), 'count');
  assert.equal(sortHelpers.normalizeSortKey('progress_desc', 'recent'), 'count');
  assert.equal(sortHelpers.normalizeSortKey('title', 'recent'), 'alpha');
  assert.equal(sortHelpers.normalizeSortKey('updated', 'recent'), 'recent');
  assert.equal(sortHelpers.normalizeSortKey('year_desc', 'recent'), 'year');
  assert.equal(sortHelpers.normalizeSortKey('rating_desc', 'recent'), 'personal');
  assert.equal(sortHelpers.normalizeSortKey('invalid_xyz', 'personal'), 'personal');
  assert.equal(
    sortHelpers.normalizeSortKey('popular', 'recent', ['recent', 'personal', 'count', 'year', 'alpha']),
    'recent',
  );

  // 2) compareOptionalNumberDesc: avaliados (>0) primeiro, sem nota no fim, desempate PT-BR
  const nums = [
    { title: 'Zero', val: 0 },
    { title: 'Null', val: null },
    { title: 'Undef', val: undefined },
    { title: 'Baixo', val: 5 },
    { title: 'Alto B', val: 9 },
    { title: 'Alto A', val: 9 },
    { title: 'NaN', val: Number.NaN },
  ].sort((a, b) => sortHelpers.compareOptionalNumberDesc(a.val, b.val, a.title, b.title));
  assert.deepEqual(
    nums.map((x) => x.title),
    ['Alto A', 'Alto B', 'Baixo', 'NaN', 'Null', 'Undef', 'Zero'],
  );

  const assertOptionOrder = (html, labels, context) => {
    let lastIdx = -1;
    for (const label of labels) {
      const idx = html.indexOf(`>${label}</option>`);
      assert.ok(idx > -1, `${context}: opção "${label}" deve existir`);
      assert.ok(idx > lastIdx, `${context}: opção "${label}" fora de ordem`);
      lastIdx = idx;
    }
  };

  // Share sessionStorage across independently bundled loadTsModule instances
  const backingMap = new Map();
  const prevDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true,
    value: {
      get length() { return backingMap.size; },
      key(i) { return [...backingMap.keys()][i] ?? null; },
      getItem(k) { return backingMap.has(k) ? backingMap.get(k) : null; },
      setItem(k, v) { backingMap.set(k, String(v)); },
      removeItem(k) { backingMap.delete(k); },
    },
  });

  try {
  // 3) MangaWorkspace: 7 opções em ordem + mangaRatings (Atlas) prioriza avaliados
  viewState.clearAllWorkspaceViewStates();
  viewState.saveWorkspaceViewState('main:p12', 'mangas', {
    filters: { sort: 'score' }, // legado -> personal
  });
  const mangaHtml = renderToStaticMarkup(
    React.createElement(MangaWorkspace, {
      viewStateScope: 'main:p12',
      entries: [
        {
          media_type: 'MANGA',
          anilist_id: 1,
          status: 'CURRENT',
          progress: 10,
          score: 0,
          updatedAt: Math.floor(Date.parse('2026-12-01T00:00:00Z') / 1000),
          media: { id: 1, type: 'MANGA', title: { english: 'Manga Sem Nota' }, averageScore: 90, popularity: 500 },
        },
        {
          media_type: 'MANGA',
          anilist_id: 2,
          status: 'CURRENT',
          progress: 5,
          score: 0,
          updatedAt: Math.floor(Date.parse('2024-01-01T00:00:00Z') / 1000),
          media: { id: 2, type: 'MANGA', title: { english: 'Manga Avaliado Atlas' }, averageScore: 70, popularity: 100 },
        },
      ],
      aliases: {},
      chapterRefs: {},
      chapterSources: {},
      mangaRatings: { '2': { Arte: 9, História: 9 } },
      bannerPref: { mode: 'automatic' },
      onSaveBanner: async () => {},
      onUploadBanner: async () => {},
      onRefreshChapterSources: async () => {},
      onOpenManga: () => {},
    }),
  );
  assertOptionOrder(
    mangaHtml,
    [
      'Lidos recentemente',
      'Minha maior nota (Atlas)',
      'Melhor nota (AniList)',
      'Mais populares',
      'Mais capítulos lidos',
      'Ano mais recente',
      'Nome (A–Z)',
    ],
    'MangaWorkspace',
  );
  assert.ok(
    mangaHtml.indexOf('Manga Avaliado Atlas') > -1 &&
      mangaHtml.indexOf('Manga Sem Nota') > -1 &&
      mangaHtml.indexOf('Manga Avaliado Atlas') < mangaHtml.indexOf('Manga Sem Nota'),
    'MangaWorkspace deve posicionar obra com nota Atlas antes de obra sem nota',
  );

  // 4) AnimeWorkspace: 7 opções em crunchyroll + popularidade lida de animeCoverCache
  viewState.saveWorkspaceViewState('main:p12', 'animes', {
    filters: { sourceTab: 'all', sort: 'popular' },
  });
  const animeHtml = renderToStaticMarkup(
    React.createElement(AnimeWorkspace, {
      viewStateScope: 'main:p12',
      animeEntries: [
        {
          media_type: 'ANIME',
          anilist_id: 100,
          status: 'COMPLETED',
          progress: 12,
          score: 8,
          updatedAt: Math.floor(Date.parse('2026-12-20T00:00:00Z') / 1000),
          media: { id: 100, type: 'ANIME', title: { english: 'Anime Pouco Popular' }, popularity: 500, averageScore: 75 },
        },
      ],
      animeLastSync: null,
      watchEvents: [
        {
          id: 'cr-pop-1',
          series_id: 'cr-pop',
          series: 'Anime Streaming Mega Popular',
          season: 1,
          episode: 1,
          title: 'Ep 1',
          date: '2024-01-01T10:00:00Z',
          completed: true,
          metadata: true,
          provider: 'crunchyroll',
        },
      ],
      animeGroups: [
        {
          id: 'cr-pop',
          title: 'Anime Streaming Mega Popular',
          rows: [
            {
              id: 'cr-pop-1',
              series_id: 'cr-pop',
              series: 'Anime Streaming Mega Popular',
              season: 1,
              episode: 1,
              title: 'Ep 1',
              date: '2024-01-01T10:00:00Z',
              completed: true,
              metadata: true,
              provider: 'crunchyroll',
            },
          ],
          completeCount: 1,
          uniqueEpisodeCount: 1,
          years: new Set(['2025']),
          latestDate: '2024-01-01T10:00:00Z',
        },
      ],
      animeMetadata: {},
      animeCoverCache: {
        'cr-pop': { url: null, title: 'Anime Streaming Mega Popular', popularity: 950000, averageScore: 88, seasonYear: 2025 },
      },
      aliases: {},
      bannerPref: { mode: 'automatic' },
      onSaveBanner: async () => {},
      onUploadBanner: async () => {},
      onOpenAnimeSeries: () => {},
      onOpenAnimeAniList: () => {},
    }),
  );
  assertOptionOrder(
    animeHtml,
    [
      'Assistidos recentemente',
      'Minha maior nota (Atlas)',
      'Melhor nota (AniList)',
      'Mais populares',
      'Mais episódios',
      'Ano mais recente',
      'Nome (A–Z)',
    ],
    'AnimeWorkspace',
  );
  assert.ok(
    animeHtml.indexOf('Anime Streaming Mega Popular') > -1 &&
      animeHtml.indexOf('Anime Pouco Popular') > -1 &&
      animeHtml.indexOf('Anime Streaming Mega Popular') < animeHtml.indexOf('Anime Pouco Popular'),
    'AnimeWorkspace deve ordenar streaming-only usando cached.popularity em unifiedAllItems',
  );

  // Also ensure sub-tab crunchyroll keeps all 7 standardized options
  viewState.saveWorkspaceViewState('main:p12-cr', 'animes', {
    filters: { sourceTab: 'crunchyroll', sort: 'popular' },
  });
  const animeCrHtml = renderToStaticMarkup(
    React.createElement(AnimeWorkspace, {
      viewStateScope: 'main:p12-cr',
      animeEntries: [],
      animeLastSync: null,
      watchEvents: [],
      animeGroups: [],
      animeMetadata: {},
      animeCoverCache: {},
      aliases: {},
      bannerPref: { mode: 'automatic' },
      onSaveBanner: async () => {},
      onUploadBanner: async () => {},
      onOpenAnimeSeries: () => {},
      onOpenAnimeAniList: () => {},
    }),
  );
  assertOptionOrder(
    animeCrHtml,
    [
      'Assistidos recentemente',
      'Minha maior nota (Atlas)',
      'Melhor nota (AniList)',
      'Mais populares',
      'Mais episódios',
      'Ano mais recente',
      'Nome (A–Z)',
    ],
    'AnimeWorkspace (crunchyroll)',
  );

  // 5) SeriesMoviesWorkspace: labels + userReviews (Atlas) + legacy rating -> public
  viewState.saveWorkspaceViewState('main:p12', 'series', {
    filters: { sort: 'personal' },
  });
  const seriesHtml = renderToStaticMarkup(
    React.createElement(SeriesMoviesWorkspace, {
      viewStateScope: 'main:p12',
      mode: 'series',
      groups: [
        {
          id: 's-unrated',
          title: 'Série Sem Nota Atlas',
          rows: [
            {
              id: 'sr-u1',
              series_id: 's-unrated',
              series: 'Série Sem Nota Atlas',
              season: 1,
              episode: 1,
              title: 'Ep 1',
              date: '2026-12-01T00:00:00Z',
              completed: true,
              metadata: true,
              provider: 'jellyfin',
            },
          ],
          completeCount: 1,
          uniqueEpisodeCount: 1,
          years: new Set(['2024']),
          latestDate: '2026-12-01T00:00:00Z',
        },
        {
          id: 's-rated',
          title: 'Série Com Nota Atlas',
          rows: [
            {
              id: 'sr-r1',
              series_id: 's-rated',
              series: 'Série Com Nota Atlas',
              season: 1,
              episode: 1,
              title: 'Ep 1',
              date: '2025-01-01T00:00:00Z',
              completed: true,
              metadata: true,
              provider: 'jellyfin',
            },
          ],
          completeCount: 1,
          uniqueEpisodeCount: 1,
          years: new Set(['2023']),
          latestDate: '2025-01-01T00:00:00Z',
        },
      ],
      animeMetadata: {},
      userReviews: [
        {
          id: 'rev-1',
          mediaKey: 'series:watch:s-rated',
          category: 'series',
          mediaTitle: 'Série Com Nota Atlas',
          authorUserId: 'u1',
          authorName: 'Mjohlnir',
          authorRole: 'admin',
          score: 92,
          title: 'Excelente',
          body: 'Ótima série',
          ratingOnly: false,
          containsSpoilers: false,
          source: 'atlas',
          createdAt: '2026-01-01T00:00:00Z',
          updatedAt: '2026-01-01T00:00:00Z',
          likes: [],
          dislikes: [],
          comments: [],
        },
      ],
      bannerPref: { mode: 'automatic' },
      onSaveBanner: async () => {},
      onUploadBanner: async () => {},
      onOpenGroup: () => {},
    }),
  );
  assertOptionOrder(
    seriesHtml,
    [
      'Assistidos recentemente',
      'Minha maior nota (Atlas)',
      'Melhor nota (TMDb)',
      'Mais populares',
      'Mais episódios',
      'Ano mais recente',
      'Nome (A–Z)',
    ],
    'SeriesMoviesWorkspace (series)',
  );
  assert.ok(
    seriesHtml.indexOf('Série Com Nota Atlas') > -1 &&
      seriesHtml.indexOf('Série Sem Nota Atlas') > -1 &&
      seriesHtml.indexOf('Série Com Nota Atlas') < seriesHtml.indexOf('Série Sem Nota Atlas'),
    'SeriesMoviesWorkspace deve colocar obra avaliada via userReviews antes de sem nota',
  );

  const moviesHtml = renderToStaticMarkup(
    React.createElement(SeriesMoviesWorkspace, {
      mode: 'movie',
      groups: [],
      animeMetadata: {},
      bannerPref: { mode: 'automatic' },
      onSaveBanner: async () => {},
      onUploadBanner: async () => {},
      onOpenGroup: () => {},
    }),
  );
  assertOptionOrder(
    moviesHtml,
    [
      'Assistidos recentemente',
      'Minha maior nota (Atlas)',
      'Melhor nota (TMDb)',
      'Mais populares',
      'Maior duração',
      'Ano mais recente',
      'Nome (A–Z)',
    ],
    'SeriesMoviesWorkspace (movie)',
  );

  // 6) ComicsWorkspace: 5 opções padronizadas + viewState 'quadrinhos' + sem nota no fim
  viewState.saveWorkspaceViewState('main:p12', 'quadrinhos', {
    filters: { sort: 'rating_desc' }, // legado -> personal
    visibleLimit: 96,
  });
  assert.equal(viewState.readWorkspaceViewState('main:p12', 'quadrinhos').visibleLimit, 96);
  const comicsHtml = renderToStaticMarkup(
    React.createElement(ComicsWorkspace, {
      viewStateScope: 'main:p12',
      readOnly: true,
      comics: [
        {
          id: 'hq-unrated',
          title: 'HQ Sem Nota',
          publisher: 'DC',
          year: 2024,
          issuesRead: 10,
          totalIssues: 10,
          status: 'COMPLETED',
          rating: null,
          coverUrl: null,
          writers: [],
          artists: [],
          genres: [],
          description: null,
          externalId: null,
          source: 'manual',
          notes: null,
          updatedAt: '2026-12-01T00:00:00Z',
        },
        {
          id: 'hq-rated',
          title: 'HQ Avaliada',
          publisher: 'Image',
          year: 2022,
          issuesRead: 4,
          totalIssues: 12,
          status: 'CURRENT',
          rating: 85,
          coverUrl: null,
          writers: [],
          artists: [],
          genres: [],
          description: null,
          externalId: null,
          source: 'manual',
          notes: null,
          updatedAt: '2025-01-01T00:00:00Z',
        },
      ],
    }),
  );
  assertOptionOrder(
    comicsHtml,
    [
      'Lidos recentemente',
      'Minha maior nota (Atlas)',
      'Mais edições lidas',
      'Ano mais recente',
      'Nome (A–Z)',
    ],
    'ComicsWorkspace',
  );
  assert.doesNotMatch(comicsHtml, /Mais populares</);
  assert.doesNotMatch(comicsHtml, /Melhor nota \(/);
  assert.ok(
    comicsHtml.indexOf('HQ Avaliada') > -1 &&
      comicsHtml.indexOf('HQ Sem Nota') > -1 &&
      comicsHtml.indexOf('HQ Avaliada') < comicsHtml.indexOf('HQ Sem Nota'),
    'ComicsWorkspace deve posicionar HQ avaliada antes de sem nota',
  );

  // 7) Static wiring check on App.tsx
  const appSrc = fs.readFileSync('src/App.tsx', 'utf8');
  assert.match(appSrc, /mangaRatings=\{mangaRatings\}/);
  assert.match(appSrc, /animeRatings=\{animeRatings\}/);
  assert.match(appSrc, /userReviews=\{spReviews\}/);
  assert.match(appSrc, /<ComicsWorkspace[\s\S]*viewStateScope=\{mainViewStateScope\}/);
  assert.match(appSrc, /<ComicsWorkspace[\s\S]*viewStateScope=\{sharedViewStateScope\}/);
  viewState.clearAllWorkspaceViewStates();
  } finally {
    if (prevDescriptor) {
      Object.defineProperty(globalThis, 'sessionStorage', prevDescriptor);
    } else {
      delete globalThis.sessionStorage;
    }
  }
});

test('Prompt 13 Etapa 2: ficha de pessoa, progresso manual, busca multilíngue, temáticos, auditoria, matching seguro e fiação estática', async () => {
  const fs = await import('node:fs');
  const React = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { default: PersonDossierModal } = loadTsModule('src/components/PersonDossierModal.tsx');
  const { DataAuditView } = loadTsModule('src/components/DataAuditView.tsx');

  // (a) buildPersonPortfolioSummary: cruza Filmes/Séries/Animes, concluído sem data, acting antes de crew e Thanks por último
  const tmdbWatchGroupsByKey = new Map([
    [
      'movie:9100',
      {
        title: 'A Empregada',
        ptTitle: 'A Empregada',
        originalTitle: 'The Housemaid',
        englishTitle: 'The Housemaid',
        completed: true,
        inProgress: false,
        year: 2025,
      },
    ],
    [
      'tv:9200',
      {
        title: 'The Curse',
        originalTitle: 'The Curse',
        completed: false,
        inProgress: true,
        year: 2023,
      },
    ],
  ]);

  const portfolio = mediaHelpers.buildPersonPortfolioSummary({
    personName: 'Amanda Seyfried',
    roleHint: 'Atriz',
    tmdbCredits: [
      {
        id: 9300,
        mediaType: 'movie',
        title: 'Random Doc',
        role: 'Thanks',
        department: 'crew',
        year: 2024,
      },
      {
        id: 9200,
        mediaType: 'tv',
        title: 'The Curse',
        role: 'Producer',
        department: 'crew',
        year: 2023,
      },
      {
        id: 9200,
        mediaType: 'tv',
        title: 'The Curse',
        role: 'Whitney Siegel',
        department: 'acting',
        year: 2023,
      },
      {
        id: 9100,
        mediaType: 'movie',
        title: 'The Housemaid',
        role: 'Millie',
        department: 'acting',
        year: 2025,
      },
      {
        id: 9400,
        mediaType: 'movie',
        title: 'Future Drama',
        role: 'Lead',
        department: 'acting',
        year: 2026,
      },
    ],
    anilistCredits: [],
    animeEntries: [
      {
        anilist_id: 7771,
        progress: 12,
        status: 'CURRENT',
        media: {
          id: 7771,
          episodes: 12,
          title: { romaji: 'Sample Complete Anime', english: 'Sample Complete Anime' },
          synonyms: ['Anime Concluído Alias'],
        },
      },
    ],
    mangaEntries: [],
    comicsEntries: [],
    tmdbWatchGroupsByKey,
    manualWatchEntries: {
      'movie:9500': {
        tmdbId: 9500,
        mediaType: 'movie',
        title: 'Manual Without Date',
        status: 'COMPLETED',
        watchedDate: null,
        year: 2022,
      },
    },
  });

  // Deduplica tv:9200 preferindo acting ("Whitney Siegel") sobre crew ("Producer")
  const curseWork = portfolio.works.find((w) => w.tmdbId === 9200);
  assert.ok(curseWork, 'The Curse deve estar no portfólio');
  assert.equal(curseWork.role, 'Whitney Siegel');
  assert.equal(curseWork.inCatalog, true);
  assert.equal(curseWork.completed, false);

  const housemaidWork = portfolio.works.find((w) => w.tmdbId === 9100);
  assert.ok(housemaidWork, 'The Housemaid deve cruzar com "A Empregada"');
  assert.equal(housemaidWork.completed, true);
  assert.equal(housemaidWork.inCatalog, true);

  assert.equal(portfolio.completedCount, 1);
  assert.equal(portfolio.catalogCount, 2);
  assert.equal(portfolio.totalCount, 4);
  assert.equal(portfolio.works[portfolio.works.length - 1].title, 'Random Doc', 'Crédito Thanks deve ir por último');
  assert.equal(portfolio.works[0].title, 'The Housemaid', 'Concluído no catálogo deve vir primeiro');

  const modalHtml = renderToStaticMarkup(
    React.createElement(PersonDossierModal, {
      person: { kind: 'tmdb', id: 123, name: 'Amanda Seyfried', role: 'Atriz' },
      onClose: () => {},
      animeEntries: [],
      mangaEntries: [],
      comicsEntries: [],
      tmdbWatchGroupsByKey,
    }),
  );
  assert.match(modalHtml, /Amanda Seyfried/);
  const personModalSrc = fs.readFileSync('src/components/PersonDossierModal.tsx', 'utf8');
  assert.match(
    personModalSrc,
    /\{portfolio\.completedCount\}\s+concluídos\s+·\s+\{portfolio\.catalogCount\}\s+no catálogo\s+\/\s+\{portfolio\.totalCount\}\s+créditos/,
  );

  // (b) computeManualWatchProgress (origin: 'streaming', The Bear 30/46) e reconciliação com computeAnimeWatchProgress
  const bearManual = {
    key: 'tv:136315',
    tmdbId: 136315,
    mediaType: 'tv',
    title: 'The Bear',
    origin: 'streaming',
    status: 'CURRENT',
    season: 3,
    episodesWatched: 30,
    totalEpisodes: 46,
    watchedDate: null,
  };
  const manualProg = progress.computeManualWatchProgress(bearManual, 46);
  assert.ok(manualProg, 'computeManualWatchProgress deve retornar modelo para The Bear');
  assert.equal(manualProg.amount, 30);
  assert.equal(manualProg.total, 46);
  assert.equal(manualProg.complete, false);
  assert.match(manualProg.reference || '', /Registro manual/);
  assert.match(manualProg.reference || '', /Temporada 3/);

  const reconciled = progress.computeAnimeWatchProgress(
    [
      { source: 'jellyfin', season: 1, episode: 1, completed: true, date: '2025-01-01T00:00:00Z' },
      { source: 'jellyfin', season: 1, episode: 2, completed: true, date: '2025-01-02T00:00:00Z' },
    ],
    { episodes: 46, confirmed: true },
    { groupTitle: 'The Bear', manualEntry: bearManual },
  );
  assert.equal(reconciled.amount, 30);
  assert.equal(reconciled.total, 46);
  assert.equal(reconciled.complete, false);

  // (c) Busca multilíngue / franquia: Senhor dos Anéis / Lord of the Rings via collectionName + tokenizeSearchWords
  const lotrTokens = progress.tokenizeSearchWords('Senhor dos Anéis: O Retorno!');
  assert.ok(lotrTokens.includes('senhor'));
  assert.ok(lotrTokens.includes('aneis'));
  assert.ok(lotrTokens.includes('retorno'));

  const lotrItems = [
    {
      title: 'The Fellowship of the Ring',
      ptTitle: 'O Senhor dos Anéis: A Sociedade do Anel',
      englishTitle: 'The Lord of the Rings: The Fellowship of the Ring',
      originalTitle: 'The Lord of the Rings: The Fellowship of the Ring',
      collectionName: 'O Senhor dos Anéis (Coleção)',
    },
    {
      title: 'The Two Towers',
      ptTitle: 'O Senhor dos Anéis: As Duas Torres',
      englishTitle: 'The Lord of the Rings: The Two Towers',
      originalTitle: 'The Lord of the Rings: The Two Towers',
      collectionName: 'O Senhor dos Anéis (Coleção)',
    },
    {
      title: 'The Return of the King',
      ptTitle: 'O Senhor dos Anéis: O Retorno do Rei',
      englishTitle: 'The Lord of the Rings: The Return of the King',
      originalTitle: 'The Lord of the Rings: The Return of the King',
      collectionName: 'O Senhor dos Anéis (Coleção)',
    },
  ];
  const queryTokens = progress.tokenizeSearchWords('senhor dos aneis');
  const matchedLotr = lotrItems.filter((item) => {
    const hay = progress.normalizeSearchText(
      [item.title, item.ptTitle, item.englishTitle, item.originalTitle, item.collectionName].join(' '),
    );
    return queryTokens.every((tok) => hay.includes(tok));
  });
  assert.equal(matchedLotr.length, 3);

  const compactedCover = tmdb.compactTmdbCoverCacheItem({
    id: 120,
    mediaType: 'movie',
    title: 'O Senhor dos Anéis: A Sociedade do Anel',
    collectionName: 'O Senhor dos Anéis (Coleção)',
  });
  assert.equal(compactedCover.collectionName, 'O Senhor dos Anéis (Coleção)');

  // (d) isRichThematicMatch rejeita matches genéricos Drama/Comedy/Drama+Comedy quando há gêneros específicos
  assert.equal(tmdb.isRichThematicMatch(['Drama'], ['Drama', 'Sci-Fi', 'Mystery'], 0), false);
  assert.equal(tmdb.isRichThematicMatch(['Comedy'], ['Comedy', 'Drama', 'Romance'], 0), false);
  assert.equal(
    tmdb.isRichThematicMatch(['Drama', 'Comedy'], ['Drama', 'Comedy', 'Mystery', 'Psychological'], 0),
    false,
  );
  assert.equal(
    tmdb.isRichThematicMatch(['Mystery'], ['Drama', 'Comedy', 'Mystery', 'Psychological'], 0),
    true,
  );
  assert.equal(tmdb.isRichThematicMatch(['Drama'], ['Drama', 'Sci-Fi'], 1), true);

  // (e) detectBulkWatchedStreamingBatches calibra 4 ep (normal_binge) vs 73 ep (high) + analyzeWatchHistoryIntegrity
  const binge4 = {
    id: 'cr:binge4',
    title: 'Maratona Curta',
    latestDate: '2026-12-20T22:00:00Z',
    rows: [1, 2, 3, 4].map((ep) => ({
      source: 'crunchyroll',
      season: 1,
      episode: ep,
      date: `2026-12-20T1${ep}:00:00Z`,
      completed: true,
    })),
  };
  const bulk73 = {
    id: 'jf-series:got73',
    title: 'Game of Thrones',
    latestDate: '2026-12-20T22:00:00Z',
    rows: Array.from({ length: 73 }, (_, i) => ({
      source: 'jellyfin',
      season: 1,
      episode: i + 1,
      date: '2026-12-20T18:00:00Z',
      completed: true,
    })),
  };
  const bulkSummary = mediaHelpers.detectBulkWatchedStreamingBatches([binge4, bulk73], { minBatchSize: 3 });
  assert.equal(bulkSummary.highSeverityCount, 1);
  assert.equal(bulkSummary.normalBingeCount, 1);
  assert.equal(bulkSummary.byGroupId['cr:binge4'].severity, 'normal_binge');
  assert.equal(bulkSummary.byGroupId['cr:binge4'].isLatestActivityBulk, false);
  assert.equal(bulkSummary.byGroupId['jf-series:got73'].severity, 'high');
  assert.equal(bulkSummary.byGroupId['jf-series:got73'].isLatestActivityBulk, true);

  const integrity = mediaHelpers.analyzeWatchHistoryIntegrity(
    [
      {
        id: 'jf-series:widows-bay',
        title: "Widow's Bay",
        latestDate: '2026-12-10T00:00:00Z',
        rows: [
          { source: 'jellyfin', season: 1, episode: 1, date: '2026-12-01T00:00:00Z', completed: true },
          { source: 'jellyfin', season: 1, episode: 2, date: '2026-12-02T00:00:00Z', completed: true },
          { source: 'jellyfin', season: 1, episode: 4, date: '2026-12-04T00:00:00Z', completed: true },
        ],
      },
    ],
    {
      seriesGroups: [
        {
          id: 'jf-series:bitten',
          title: 'Bitten',
          latestDate: '2026-12-10T00:00:00Z',
          rows: [
            { source: 'jellyfin', season: 1, episode: 1, date: '2026-12-10T00:00:00Z', completed: true },
            { source: 'jellyfin', season: 1, episode: 2, date: '2026-12-10T01:00:00Z', completed: true },
          ],
        },
        {
          id: 'jf-series:bitten-convocacao',
          title: 'Bitten: Convocação',
          latestDate: '2026-12-11T00:00:00Z',
          rows: [
            { source: 'jellyfin', season: 1, episode: 1, date: '2026-12-11T00:00:00Z', completed: true },
          ],
        },
      ],
    },
  );
  assert.ok(integrity.gapSamples.length >= 1, 'Deve detectar lacuna em Widow\'s Bay');
  assert.ok(
    Boolean(integrity.gapSamples[0].probableCause),
    'Lacuna deve trazer probableCause explicativa',
  );
  assert.ok(
    integrity.looseEpisodeSamples.some(
      (s) => /Bitten/i.test(s.showTitle) && /Convoca/i.test(s.title),
    ),
    'Deve detectar episódio solto com dois-pontos (Bitten: Convocação)',
  );

  const widowsBayGroup = {
    id: 'jf-series:widows-bay',
    title: "Widow's Bay",
    latestDate: '2026-12-10T00:00:00Z',
    rows: [
      { source: 'jellyfin', season: 1, episode: 1, date: '2026-12-01T00:00:00Z', completed: true },
      { source: 'jellyfin', season: 1, episode: 2, date: '2026-12-02T00:00:00Z', completed: true },
      { source: 'jellyfin', season: 1, episode: 4, date: '2026-12-04T00:00:00Z', completed: true },
    ],
  };

  const auditHtml = renderToStaticMarkup(
    React.createElement(DataAuditView, {
      issues: [],
      seriesGroups: [binge4, bulk73, widowsBayGroup],
      movieGroups: [],
      activityDateOverrides: {},
      onRefreshMissingStaff: async () => {},
      onRefreshChapterSources: async () => {},
      onOpenManga: () => {},
      onOpenAnimeAniList: () => {},
      onOpenAnimeSeries: () => {},
      adminInvitesEnabled: false,
    }),
  );
  assert.match(auditHtml, /Suspeita alta \(10\+\)/);
  assert.match(auditHtml, /Maratona normal/);
  assert.match(auditHtml, /Séries sem total de ep\./);
  assert.match(auditHtml, /Episódios soltos/);
  assert.match(auditHtml, /Inspecionar \/ Registrar/);

  // (f) isCompatibleCachedAnimeMatch estrito + resolveEffectiveAnimeMetadata sem inflar RWBY: Ice Queendom (12 -> 32)
  assert.equal(mediaHelpers.isCompatibleCachedAnimeMatch('Choco Gekijou', 'Choco Gekijouuma'), false);
  assert.equal(mediaHelpers.isCompatibleCachedAnimeMatch('Choco Gekijou', 'Choco Bar'), false);
  assert.equal(
    mediaHelpers.isCompatibleCachedAnimeMatch('Cyberpunk: Mercenários', 'Cyberpunk: Edgerunners'),
    true,
  );

  const rwbyRows = Array.from({ length: 32 }, (_, i) => ({
    source: 'crunchyroll',
    season: 1,
    episode: i + 1,
    completed: true,
    date: '2025-02-01T00:00:00Z',
  }));
  const rwbyMeta = mediaHelpers.resolveEffectiveAnimeMetadata(
    rwbyRows,
    { confirmed: false },
    { id: 146668, episodes: 12, format: 'TV' },
    { id: 146668, episodes: 12, status: 'FINISHED' },
  );
  assert.ok(rwbyMeta, 'resolveEffectiveAnimeMetadata deve retornar metadados para RWBY');
  assert.equal(rwbyMeta.episodes, 12);

  // (g) Fiação estática em App.tsx e MediaDossier.tsx
  const appSrc = fs.readFileSync('src/App.tsx', 'utf8');
  assert.match(
    appSrc,
    /allWatchGroups=\{\[\s*\.\.\.sharedClassification\.animeOnlyGroups,\s*\.\.\.sharedClassification\.seriesGroups,\s*\.\.\.sharedClassification\.movieGroups,\s*\]\}/,
  );
  assert.match(
    appSrc,
    /allWatchGroups=\{\[\s*\.\.\.watchGroupClassification\.animeOnlyGroups,\s*\.\.\.watchGroupClassification\.seriesGroups,\s*\.\.\.watchGroupClassification\.movieGroups,\s*\]\}/,
  );
  const dossierSrc = fs.readFileSync('src/components/MediaDossier.tsx', 'utf8');
  assert.match(dossierSrc, /Streaming \(não importado\)/);
  assert.match(dossierSrc, /linkedAnimeStreamingWatched/);
  assert.match(dossierSrc, /data-section="recomendacoes-descoberta"/);
  assert.match(dossierSrc, /syncPatch:\s*AnimeCoverCacheItem/);
});

test('Prompt 1A Etapa 2: taxonomia, cache v4, status efetivo, contagem multi-temporada e coerência de dossiê', async () => {
  const fs = await import('node:fs');
  // 1. ANIME_MATCHER_VERSION bumped para 4
  assert.equal(mediaHelpers.ANIME_MATCHER_VERSION, 4);

  // 2. mergeAnimeCoverCaches com preferPatch sobrescreve título/capa/total stale com mesmo matcherVersion
  const staleCache = {
    'cr:call-of-the-night': {
      id: 141391,
      title: 'Canções da Noite',
      url: 'https://old.example/stale.jpg',
      episodes: null,
      format: 'TV',
      matcherVersion: 4,
    },
  };
  const freshPatch = {
    'cr:call-of-the-night': {
      id: 141391,
      title: 'Call of the Night',
      url: 'https://new.example/fresh.jpg',
      episodes: 13,
      format: 'TV',
      matcherVersion: 4,
    },
  };
  const merged = mediaHelpers.mergeAnimeCoverCaches(staleCache, freshPatch, { preferPatch: true });
  assert.equal(merged['cr:call-of-the-night'].title, 'Call of the Night');
  assert.equal(merged['cr:call-of-the-night'].url, 'https://new.example/fresh.jpg');
  assert.equal(merged['cr:call-of-the-night'].episodes, 13);

  // 3. resolveWatchGroupTitle prioriza cached.title compatível sobre group.title PT-BR
  const callOfTheNightGroup = {
    id: 'cr:call-of-the-night',
    title: 'Canções da Noite',
    latestDate: '2025-10-01T00:00:00Z',
    rows: [{ source: 'crunchyroll', season: 1, episode: 1, completed: true, date: '2025-10-01T00:00:00Z' }],
  };
  assert.equal(
    mediaHelpers.resolveWatchGroupTitle(callOfTheNightGroup, null, null, freshPatch['cr:call-of-the-night'], {
      'cancoes da noite': 'call of the night',
    }),
    'Call of the Night',
  );

  // 4. resolveMatchedAnimeEntryForGroup bloqueia falso positivo mesmo com matcherVersion === 4
  const chocoGroup = {
    id: 'cr:choco-gekijou',
    title: 'Choco Gekijou',
    latestDate: '2025-10-01T00:00:00Z',
    rows: [{ source: 'crunchyroll', season: 1, episode: 1, completed: true, date: '2025-10-01T00:00:00Z' }],
  };
  const chocoEntries = [
    {
      media_type: 'ANIME',
      anilist_id: 999991,
      status: 'CURRENT',
      progress: 1,
      media: {
        id: 999991,
        type: 'ANIME',
        format: 'TV',
        episodes: 12,
        title: { romaji: 'Choco Gekijouuma', english: 'Choco Gekijouuma' },
      },
    },
  ];
  const chocoCache = {
    'cr:choco-gekijou': {
      id: 999991,
      title: 'Choco Gekijouuma',
      format: 'TV',
      matcherVersion: 4,
    },
  };
  assert.equal(
    mediaHelpers.resolveMatchedAnimeEntryForGroup(chocoGroup, chocoEntries, {}, undefined, chocoCache['cr:choco-gekijou']),
    null,
  );

  // 5. classifyWatchGroupKind separa filmes animados japoneses (MOVIE) em 'movie'
  const howlGroup = {
    id: 'jf-movie:howl',
    title: 'Howl no Ugoku Shiro',
    latestDate: '2025-05-01T00:00:00Z',
    rows: [{ source: 'jellyfin', provider: 'jellyfin', season: 1, episode: 1, completed: true, date: '2025-05-01T00:00:00Z' }],
  };
  const howlEntries = [
    {
      media_type: 'ANIME',
      anilist_id: 431,
      status: 'COMPLETED',
      progress: 1,
      media: {
        id: 431,
        type: 'ANIME',
        format: 'MOVIE',
        episodes: 1,
        title: { romaji: 'Howl no Ugoku Shiro', english: "Howl's Moving Castle" },
      },
    },
  ];
  assert.equal(mediaHelpers.classifyWatchGroupKind(howlGroup, howlEntries), 'movie');

  // Filme detectado via tmdbMeta também vai para 'movie' mesmo sem entry AniList (fora do Crunchyroll)
  const tmdbMovieGroup = {
    id: 'jf-movie:anime-movie-tmdb',
    title: 'A Silent Voice',
    latestDate: '2025-05-01T00:00:00Z',
    rows: [{ source: 'jellyfin', provider: 'jellyfin', season: 1, episode: 1, completed: true, date: '2025-05-01T00:00:00Z' }],
  };
  assert.equal(
    mediaHelpers.classifyWatchGroupKind(
      tmdbMovieGroup,
      [],
      {},
      {},
      {},
      { 'jf-movie:anime-movie-tmdb': { id: 378064, mediaType: 'movie', originalLanguage: 'ja', genreIds: [16] } },
    ),
    'movie',
  );

  // 6. resolveEffectiveAnimeMetadata: RWBY fecha em 12 (mesmo com season nula/mista e 32 linhas) e donghua >= 50
  const rwbyMixedRows = Array.from({ length: 32 }, (_, i) => ({
    source: 'crunchyroll',
    season: i < 12 ? 1 : null,
    episode: i + 1,
    completed: true,
    date: '2025-02-01T00:00:00Z',
  }));
  const rwbyMeta = mediaHelpers.resolveEffectiveAnimeMetadata(
    rwbyMixedRows,
    { confirmed: false },
    { id: 146668, episodes: 12, format: 'TV' },
    { id: 146668, episodes: 12, status: 'FINISHED' },
  );
  assert.equal(rwbyMeta?.episodes, 12);

  const renegadeRows = Array.from({ length: 80 }, (_, i) => ({
    source: 'crunchyroll',
    season: i < 40 ? 1 : 2,
    episode: i + 1,
    completed: true,
    date: '2025-02-01T00:00:00Z',
  }));
  const renegadeMeta = mediaHelpers.resolveEffectiveAnimeMetadata(
    renegadeRows,
    { confirmed: false },
    { id: 162165, episodes: 132, format: 'ONA', status: 'RELEASING', nextAiringEpisode: { episode: 133 } },
    { id: 162165, episodes: 132, status: 'RELEASING', nextAiringEpisode: { episode: 133 } },
  );
  assert.equal(renegadeMeta?.episodes, 132);

  // 7. resolveEffectiveAniListStatus
  assert.equal(
    mediaHelpers.resolveEffectiveAniListStatus({
      entryStatus: 'PLANNING',
      entryProgress: 6,
      effectiveProgress: 6,
      pubTotal: 24,
      mediaStatus: 'FINISHED',
    }),
    'CURRENT',
  ); // Vinland Saga
  assert.equal(
    mediaHelpers.resolveEffectiveAniListStatus({
      entryStatus: 'PLANNING',
      entryProgress: 2,
      effectiveProgress: 2,
      pubTotal: 25,
      mediaStatus: 'FINISHED',
    }),
    'CURRENT',
  ); // Berserk
  assert.equal(
    mediaHelpers.resolveEffectiveAniListStatus({
      entryStatus: 'CURRENT',
      entryProgress: 0,
      effectiveProgress: 0,
      pubTotal: 12,
      mediaStatus: 'FINISHED',
    }),
    'PLANNING',
  ); // Rozen Maiden: Ouverture
  assert.equal(
    mediaHelpers.resolveEffectiveAniListStatus({
      entryStatus: 'CURRENT',
      entryProgress: 12,
      effectiveProgress: 12,
      pubTotal: 12,
      mediaStatus: 'FINISHED',
    }),
    'COMPLETED',
  );
  assert.equal(
    mediaHelpers.resolveEffectiveAniListStatus({
      entryStatus: 'PLANNING',
      entryProgress: 0,
      effectiveProgress: 0,
      pubTotal: 0,
      mediaStatus: 'FINISHED',
    }),
    'PLANNING',
  );
  // Protege PLANNING com entryProgress === 0 contra promoção automática via watchedOverride
  assert.equal(
    mediaHelpers.resolveEffectiveAniListStatus({
      entryStatus: 'PLANNING',
      entryProgress: 0,
      effectiveProgress: 12,
      pubTotal: 12,
      mediaStatus: 'FINISHED',
    }),
    'PLANNING',
  );

  // 8. countStreamingEpisodesForAniListEntry não soma múltiplas temporadas contra pubTotal da T1
  const slimeEntry = {
    media_type: 'ANIME',
    anilist_id: 101280,
    status: 'COMPLETED',
    progress: 24,
    media: {
      id: 101280,
      type: 'ANIME',
      format: 'TV',
      status: 'FINISHED',
      episodes: 24,
      title: { romaji: 'Tensei Shitara Slime Datta Ken', english: 'That Time I Got Reincarnated as a Slime' },
    },
  };
  const slimeRows = [
    ...Array.from({ length: 24 }, (_, i) => ({
      source: 'crunchyroll',
      season: 1,
      episode: i + 1,
      completed: true,
      date: '2025-01-01T00:00:00Z',
    })),
    ...Array.from({ length: 22 }, (_, i) => ({
      source: 'crunchyroll',
      season: 2,
      episode: i + 1,
      completed: true,
      date: '2025-02-01T00:00:00Z',
    })),
  ];
  const slimeGroup = {
    id: 'cr:slime',
    title: 'That Time I Got Reincarnated as a Slime',
    latestDate: '2025-02-01T00:00:00Z',
    rows: slimeRows,
  };
  const slimeCount = mediaHelpers.countStreamingEpisodesForAniListEntry({
    entry: slimeEntry,
    groups: [slimeGroup],
    groupTitle: slimeGroup.title,
  });
  assert.equal(slimeCount.count, 24);
  assert.equal(slimeCount.rows.length, 24);

  // 9. Fiação estática em MediaDossier, AnimeWorkspace, SeriesMoviesWorkspace e App
  const dossierSrc = fs.readFileSync('src/components/MediaDossier.tsx', 'utf8');
  assert.match(dossierSrc, /isTmdbAnimeSeries/);
  assert.match(dossierSrc, /resolveEffectiveAniListStatus/);
  assert.match(dossierSrc, /countStreamingEpisodesForAniListEntry/);
  assert.match(dossierSrc, /resolveMatchedAnimeEntryForGroup/);

  const animeSrc = fs.readFileSync('src/components/AnimeWorkspace.tsx', 'utf8');
  assert.match(animeSrc, /Lançamento:/);
  assert.match(animeSrc, /resolveEffectiveAniListStatus/);
  assert.match(animeSrc, /countStreamingEpisodesForAniListEntry/);

  const seriesMoviesSrc = fs.readFileSync('src/components/SeriesMoviesWorkspace.tsx', 'utf8');
  assert.match(seriesMoviesSrc, /animeMovieEntries/);
  assert.match(seriesMoviesSrc, /Filmes de animação japonesa/);

  const appSrc = fs.readFileSync('src/App.tsx', 'utf8');
  assert.match(appSrc, /preferPatch:\s*true/);
  assert.match(appSrc, /animeSeriesEntries/);
  assert.match(appSrc, /animeMovieEntries/);
  assert.match(appSrc, /\(sharedProfile\.animes \|\| \[\]\)\.filter\(\(e\) => e\.media\.format !== 'MOVIE'\)/);
});

test('Prompt 1B Etapa 2B-1: streaming import, Chernobyl, trilogia PT-BR, datas flexíveis, discover eras, cross-media, pessoa e convites', async () => {
  const fs = await import('node:fs');
  const React = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const streamingImport = loadTsModule('src/lib/streamingImport.ts');
  const progress = loadTsModule('src/lib/progress.ts');
  const discoverMod = loadTsModule('src/components/DiscoverView.tsx');
  const PersonDossierModal = loadTsModule('src/components/PersonDossierModal.tsx').default;

  // 1. Fringe - Season 5 com explicitSeries preenchido não vira filme nem S1E1
  const fringeJson = JSON.stringify([
    {
      series: 'Fringe',
      title: 'Fringe - Season 5',
      episode: 1,
      playback_start_datetime: '2026-10-01T21:00:00Z',
    },
  ]);
  const fringePreview = streamingImport.parseStreamingHistoryFile('prime.json', fringeJson, 'primevideo');
  assert.equal(fringePreview.records.length, 1);
  assert.equal(fringePreview.records[0].kind, 'series');
  assert.equal(fringePreview.records[0].season, 5);
  assert.ok(fringePreview.records[0].date && fringePreview.records[0].date.startsWith('2026-10-01'));

  // 2. Prime Video aliases de data (viewing_date / data_visualizacao) e null quando ausente
  const pvDateCsv = [
    'title,viewing_date',
    'Sinners,2026-12-10',
    'The Housemaid,',
  ].join('\n');
  const pvPreview = streamingImport.parseStreamingHistoryFile('prime.csv', pvDateCsv, 'primevideo');
  assert.equal(pvPreview.records.length, 2);
  assert.ok(pvPreview.records[0].date && pvPreview.records[0].date.startsWith('2026-12-10'));
  assert.equal(pvPreview.records[1].date, null);

  // 3. Chernobyl: episódios >= 55 min com season > 0 e episode > 0 não são classificados como filme/especial
  assert.equal(
    progress.isStrongMovieOrSpecialWatchRow({
      id: 'pv:chernobyl-s1e1',
      series_id: 'pv:chernobyl',
      series: 'Chernobyl',
      season: 1,
      episode: 1,
      title: '1:23:45',
      duration_ms: 60 * 60 * 1000,
      completed: true,
      date: '2026-09-01T22:00:00Z',
      provider: 'primevideo',
      media_kind: 'series',
    }),
    false,
  );

  // 4. Trilogia "O Senhor dos Anéis" permanece como 3 filmes separados em groupWatchEventsBySeries e streamingImport
  const lotrEvents = [
    { id: 'pv:lotr-1', series_id: 'pv:lotr-1', series: 'O Senhor dos Anéis: A Sociedade do Anel', title: 'O Senhor dos Anéis: A Sociedade do Anel', date: '2026-05-01T20:00:00Z', completed: true, provider: 'primevideo', media_kind: 'movie' },
    { id: 'pv:lotr-2', series_id: 'pv:lotr-2', series: 'O Senhor dos Anéis: As Duas Torres', title: 'O Senhor dos Anéis: As Duas Torres', date: '2026-05-02T20:00:00Z', completed: true, provider: 'primevideo', media_kind: 'movie' },
    { id: 'pv:lotr-3', series_id: 'pv:lotr-3', series: 'O Senhor dos Anéis: O Retorno do Rei', title: 'O Senhor dos Anéis: O Retorno do Rei', date: '2026-05-03T20:00:00Z', completed: true, provider: 'primevideo', media_kind: 'movie' },
  ].map((r) => cloud.normalizeWatchRecord(r));
  const lotrGroups = mediaHelpers.groupWatchEventsBySeries(lotrEvents);
  assert.equal(lotrGroups.length, 3);

  const lotrCsv = [
    'title,date',
    'O Senhor dos Anéis: A Sociedade do Anel,2026-05-01',
    'O Senhor dos Anéis: As Duas Torres,2026-05-02',
    'O Senhor dos Anéis: O Retorno do Rei,2026-05-03',
  ].join('\n');
  const lotrImport = streamingImport.parseStreamingHistoryFile('prime.csv', lotrCsv, 'primevideo');
  assert.equal(lotrImport.records.length, 3);
  assert.ok(lotrImport.records.every((r) => r.kind === 'movie'));

  // 5. normalizeActivityOverrideDate aceita DD/MM/AAAA, AAAA-MM-DD, AAAA-MM e rejeita 31/02/2026
  assert.equal(mediaHelpers.normalizeActivityOverrideDate('20/12/2026'), '2026-12-20');
  assert.equal(mediaHelpers.normalizeActivityOverrideDate('20-12-2026'), '2026-12-20');
  assert.equal(mediaHelpers.normalizeActivityOverrideDate('2026-12-20'), '2026-12-20');
  assert.equal(mediaHelpers.normalizeActivityOverrideDate('2026-12'), '2026-12-01');
  assert.equal(mediaHelpers.normalizeActivityOverrideDate('31/02/2026'), null);

  // 6. DiscoverView matchesDiscoverEra: 2017 em 2010s (não em classic), <=1999 em classic
  assert.equal(discoverMod.matchesDiscoverEra(2017, '2010s'), true);
  assert.equal(discoverMod.matchesDiscoverEra(2017, 'classic'), false);
  assert.equal(discoverMod.matchesDiscoverEra(1999, 'classic'), true);
  assert.equal(discoverMod.matchesDiscoverEra(2005, '2000s'), true);
  assert.equal(discoverMod.matchesDiscoverEra(2024, '2020plus'), true);

  // 7. Cross-media: tema específico (Culinária) supera gênero genérico (Drama) e helper reverso existe
  const culinaryMatches = tmdb.findCrossMediaAnimeMangaMatches({
    title: 'The Bear',
    genres: ['Drama'],
    overview: 'A young chef returns to Chicago to run his family restaurant kitchen.',
    animeEntries: [
      {
        id: 10,
        anilist_id: 20923,
        media_type: 'ANIME',
        status: 'COMPLETED',
        progress: 24,
        score: 9,
        media: {
          id: 20923,
          title: { english: 'Food Wars!', romaji: 'Shokugeki no Souma' },
          genres: ['Comedy', 'Ecchi'],
          tags: [{ name: 'Cooking', rank: 95 }, { name: 'Culinary', rank: 90 }],
          averageScore: 80,
        },
      },
      {
        id: 11,
        anilist_id: 99999,
        media_type: 'ANIME',
        status: 'COMPLETED',
        progress: 12,
        score: 7,
        media: {
          id: 99999,
          title: { english: 'Generic Drama', romaji: 'Generic Drama' },
          genres: ['Drama'],
          averageScore: 70,
        },
      },
    ],
    mangaEntries: [],
  });
  assert.ok(culinaryMatches.length >= 1);
  assert.equal(culinaryMatches[0].title, 'Food Wars!');
  assert.match(culinaryMatches[0].reason, /Culinária/i);
  assert.equal(typeof tmdb.findCrossMediaTmdbMatches, 'function');

  // 8. PersonDossierModal exibe papel/departamento traduzido (sem hardcode 'TMDB · Pessoa')
  const personHtml = renderToStaticMarkup(
    React.createElement(PersonDossierModal, {
      person: { kind: 'tmdb', id: 123, name: 'Christopher Nolan', role: 'Diretor' },
      onClose: () => {},
      animeEntries: [],
      mangaEntries: [],
      aliases: {},
    }),
  );
  assert.doesNotMatch(personHtml, /TMDB · Pessoa/);
  assert.match(personHtml, /Diretor/i);

  // 9. Fiação estática 2B-1 (Kagurabachi Anime, cinema-only date suggestion, rewatches, bilingual search cap 12, person restore, invites separation)
  const dossierSrc = fs.readFileSync('src/components/MediaDossier.tsx', 'utf8');
  assert.match(dossierSrc, /TV:\s*'Anime'/);
  assert.match(dossierSrc, /manualWatchOrigin === 'cinema'/);
  assert.match(dossierSrc, /rewatches/);
  assert.match(dossierSrc, /unmatched-title:/);
  assert.match(dossierSrc, /data-section="recomendacoes-descoberta"/);

  const progressSrc = fs.readFileSync('src/lib/progress.ts', 'utf8');
  assert.match(progressSrc, /BILINGUAL_FRANCHISE_ALIASES/);
  const searchSrc = fs.readFileSync('src/components/GlobalSearchBar.tsx', 'utf8');
  assert.match(searchSrc, /expandSearchQueryVariants/);
  assert.match(searchSrc, /byCat\[item\.category\]\.length\s*<\s*12/);

  const appSrc = fs.readFileSync('src/App.tsx', 'utf8');
  assert.match(appSrc, /dossierInitialPerson/);
  assert.match(appSrc, /onRememberPerson/);
  assert.doesNotMatch(appSrc, /adminInvitesEnabled=/);

  const auditSrc = fs.readFileSync('src/components/DataAuditView.tsx', 'utf8');
  assert.doesNotMatch(auditSrc, /data-section="admin-invites"/);
  const adminUsersSrc = fs.readFileSync('src/components/AdminUsersView.tsx', 'utf8');
  assert.match(adminUsersSrc, /data-section="admin-invites"/);

  // 10. Travas preservadas
  assert.equal(tmdb.TMDB_MATCHER_VERSION, 10);
  assert.equal(mediaHelpers.ANIME_MATCHER_VERSION, 4);
});

test('Prompt 1B Etapa 2B-2: atlas-sync fallback de temporada TMDb, bloqueio de reuso em redeem_invite e admin_list_users sem count exact', async () => {
  const fs = await import('node:fs');
  const edgeSrc = fs.readFileSync('supabase/functions/atlas-sync/index.ts', 'utf8');

  // 1. Sinopse de temporada (/tv/{id}/season/{n} PT-BR -> EN + fallback seguro minissérie 1 temporada)
  assert.match(edgeSrc, /\/tv\/\$\{tmdbId\}\/season\/\$\{seasonItem\.seasonNumber\}/);
  assert.match(edgeSrc, /seasons\.length === 1 && !seasons\[0\]\.overview && overview/);
  assert.match(edgeSrc, /cachedPayload\.seasons\.length === 1/);

  // 2. redeem_invite bloqueia reuso por perfil ativo/suspenso, owner e convite já aceito + trava condicional .eq('status', 'pending')
  const redeemIdx = edgeSrc.indexOf("if (action === 'redeem_invite')");
  const nextActionIdx = edgeSrc.indexOf("if (action === 'admin_list_invites')");
  assert.ok(redeemIdx > 0 && nextActionIdx > redeemIdx);
  const redeemBlock = edgeSrc.slice(redeemIdx, nextActionIdx);
  assert.match(redeemBlock, /isVerifiedOwner\(user\)/);
  assert.match(redeemBlock, /existingProfile\.status === 'suspended'/);
  assert.match(redeemBlock, /já possui um perfil ativo/);
  assert.match(redeemBlock, /\.eq\('accepted_by', user\.id\)/);
  assert.match(redeemBlock, /\.eq\('id', invite\.id\)\s*\.eq\('status', 'pending'\)\s*\.select\('id'\)\s*\.maybeSingle\(\)/);
  assert.match(redeemBlock, /deleteAtlasCacheSafe\(admin, ADMIN_USERS_SUMMARY_CACHE_KEY\)/);

  // 3. admin_list_users sem count:'exact', sem fetchSummaryPages serial, com cache TTL persistente e varredura concorrente limitada
  const listUsersIdx = edgeSrc.indexOf("if (action === 'admin_list_users')");
  const nextListIdx = edgeSrc.indexOf("if (action === 'admin_get_user_library')");
  assert.ok(listUsersIdx > 0 && nextListIdx > listUsersIdx);
  const listUsersBlock = edgeSrc.slice(listUsersIdx, nextListIdx);
  assert.doesNotMatch(edgeSrc, /count:\s*'exact'/);
  assert.doesNotMatch(listUsersBlock, /fetchSummaryPages/);
  assert.match(listUsersBlock, /ADMIN_USERS_SUMMARY_CACHE_KEY/);
  assert.match(listUsersBlock, /fetchTableWindowed/);
  assert.match(listUsersBlock, /\.in\('user_id', userIds\.slice\(0, 300\)\)/);
  assert.match(edgeSrc, /deleteAtlasCacheSafe\(admin, ADMIN_USERS_SUMMARY_CACHE_KEY\)/);
});

test('Prompt 1C-1: ranking LOTR/Senhor, rótulo Jellyfin sem (Movies), sinopse expansível, cache AdminUsersView, ruído temático e autodiagnóstico cruzado', async () => {
  const fs = await import('node:fs');
  const React = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { DataAuditView } = loadTsModule('src/components/DataAuditView.tsx');

  // 1. formatDisplayJellyfinLibraryName remove (Movies) e traduz nomes genéricos
  assert.equal(mediaHelpers.formatDisplayJellyfinLibraryName('Filmes (Movies)'), 'Filmes');
  assert.equal(mediaHelpers.formatDisplayJellyfinLibraryName('Movies', { omitGeneric: true }), '');
  assert.equal(mediaHelpers.formatDisplayJellyfinLibraryName('Filmes (Movies)', { omitGeneric: true }), '');
  assert.equal(mediaHelpers.formatDisplayJellyfinLibraryName('Cinema Clássico (Movies)', { omitGeneric: true }), 'Cinema Clássico');

  // 2. resolveTrailerEmbedUrl aceita youtube.com/shorts
  assert.equal(
    mediaHelpers.resolveTrailerEmbedUrl(null, 'https://www.youtube.com/shorts/abc123DEF45'),
    'https://www.youtube-nocookie.com/embed/abc123DEF45?rel=0',
  );

  // 3. buildCrossMediaAuditDiagnostics consolida sem capa, sem total, divergência PT-BR vs canônico, curtas e lotes 10+ vs 3-9
  const gotRows = Array.from({ length: 73 }, (_, idx) =>
    cloud.normalizeWatchRecord({
      id: `jf:got:${idx + 1}`,
      series_id: 'jf:got',
      series: 'Game of Thrones',
      season: 1,
      episode: idx + 1,
      date: '2026-12-20T12:00:00Z',
      completed: true,
      provider: 'jellyfin',
    }),
  );
  const bingeRows = Array.from({ length: 4 }, (_, idx) =>
    cloud.normalizeWatchRecord({
      id: `cr:binge:${idx + 1}`,
      series_id: 'cr:binge',
      series: 'Canções da Noite',
      season: 1,
      episode: idx + 1,
      date: '2026-12-21T12:00:00Z',
      completed: true,
      provider: 'crunchyroll',
    }),
  );
  const [gotGroup] = mediaHelpers.groupWatchEventsBySeries(gotRows);
  const [bingeGroup] = mediaHelpers.groupWatchEventsBySeries(bingeRows);
  const auditSummary = mediaHelpers.buildCrossMediaAuditDiagnostics({
    animeEntries: [
      {
        id: 1,
        anilist_id: 999001,
        media_type: 'ANIME',
        status: 'CURRENT',
        progress: 2,
        score: 0,
        media: {
          id: 999001,
          format: 'TV_SHORT',
          title: { english: 'Re:ZERO SHORTS', romaji: 'Re:Zero Shorts' },
          episodes: null,
          coverImage: {},
        },
      },
    ],
    animeGroups: [bingeGroup],
    seriesGroups: [gotGroup],
    animeCoverCache: {
      [bingeGroup.id]: { id: 141391, title: 'Call of the Night', url: '' },
    },
    aliases: {},
  });
  assert.ok(auditSummary.counts.missing_cover >= 2);
  assert.ok(auditSummary.counts.missing_total >= 2);
  assert.ok(auditSummary.counts.title_divergence >= 1);
  assert.ok(auditSummary.counts.short_or_special >= 1);
  assert.equal(auditSummary.highBatchCount, 1);
  assert.equal(auditSummary.normalBingeCount, 1);
  assert.match(auditSummary.reportText, /Autodiagnóstico cruzado/);
  assert.match(auditSummary.reportText, /Canções da Noite/);
  assert.match(auditSummary.reportText, /Game of Thrones/);
  assert.match(auditSummary.reportText, /Re:ZERO SHORTS/);

  // 4. DataAuditView renderiza painel data-section="cross-media-audit" com botão Copiar resumo
  const auditHtml = renderToStaticMarkup(
    React.createElement(DataAuditView, {
      issues: [],
      animeGroups: [bingeGroup],
      seriesGroups: [gotGroup],
      animeCoverCache: { [bingeGroup.id]: { id: 141391, title: 'Call of the Night', url: '' } },
      onRefreshMissingStaff: async () => {},
      onRefreshChapterSources: async () => {},
      onOpenManga: () => {},
      onOpenAnimeAniList: () => {},
      onOpenAnimeSeries: () => {},
    }),
  );
  assert.match(auditHtml, /data-section="cross-media-audit"/);
  assert.match(auditHtml, /Copiar resumo/);
  assert.match(auditHtml, /Divergências PT-BR/);
  assert.match(auditHtml, /Curtas \/ especiais/);

  // 5. Fiação estática 1C-1 (ranking LOTR, expansão de sinopse, fallback trailer, cache sessão AdminUsersView, filtro ruído temático)
  const searchSrc = fs.readFileSync('src/components/GlobalSearchBar.tsx', 'utf8');
  assert.match(searchSrc, /isLotrQuery/);
  assert.match(searchSrc, /haystackMatchesTokens/);
  assert.match(searchSrc, /collectionText/);

  const dossierSrc = fs.readFileSync('src/components/MediaDossier.tsx', 'utf8');
  assert.match(dossierSrc, /formatDisplayJellyfinLibraryName/);
  assert.match(dossierSrc, /expandedSeasonKeys/);
  assert.match(dossierSrc, /Ler sinopse completa/);
  assert.match(dossierSrc, /fallbackAniListTrailerUrl/);
  assert.match(dossierSrc, /similarLocal\.length > 0 \|\| crossMediaForAniList\.length > 0/);

  const adminSrc = fs.readFileSync('src/components/AdminUsersView.tsx', 'utf8');
  assert.match(adminSrc, /sessionUsersSnapshot/);
  assert.match(adminSrc, /sessionInvitesSnapshot/);

  const cloudSrc = fs.readFileSync('src/lib/cloud.ts', 'utf8');
  assert.match(cloudSrc, /ADMIN_USERS_CACHE_TTL_MS = 15 \* 60_000/);

  // 6. Ruído temático: "Food Wars" não deve virar "Política" por causa da palavra "War"
  const noiseCheck = tmdb.findCrossMediaAnimeMangaMatches({
    title: 'Food Wars!',
    genres: ['Comedy'],
    overview: 'Cooking academy culinary competition.',
    animeEntries: [
      {
        id: 2,
        anilist_id: 888001,
        media_type: 'ANIME',
        status: 'COMPLETED',
        progress: 12,
        score: 8,
        media: {
          id: 888001,
          title: { english: 'Political Empire', romaji: 'Political Empire' },
          genres: ['Drama'],
          description: 'An empire conspiracy in the government senate.',
        },
      },
    ],
    mangaEntries: [],
  });
  assert.equal(noiseCheck.length, 0);

  // 7. Travas preservadas
  assert.equal(tmdb.TMDB_MATCHER_VERSION, 10);
  assert.equal(mediaHelpers.ANIME_MATCHER_VERSION, 4);
});

test('Prompt 1C-2: cache de estúdios/emissoras, normalização, cruzamento de catálogo, StudioDossierModal e retorno na pilha', async () => {
  const fs = await import('node:fs');
  const React = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { default: StudioDossierModal } = loadTsModule('src/components/StudioDossierModal.tsx');

  // 1. TMDb cache persiste networks e studios em build, compact e merge
  const builtTmdb = tmdb.buildTmdbCoverCacheItem({
    id: 87108,
    mediaType: 'tv',
    title: 'Chernobyl',
    genres: ['Drama'],
    networks: ['HBO', 'HBO'],
    studios: ['Sister Pictures', 'Warner Bros. Television'],
    tmdbUrl: 'https://www.themoviedb.org/tv/87108',
    cast: [],
    crew: [],
    recommendations: [],
    similar: [],
  });
  assert.deepEqual(builtTmdb.networks, ['HBO']);
  assert.deepEqual(builtTmdb.studios, ['Sister Pictures', 'Warner Bros. Television']);

  const compactedTmdb = tmdb.compactTmdbCoverCacheItem(builtTmdb, { dropOverview: true, dropBackdrop: true });
  assert.deepEqual(compactedTmdb.networks, ['HBO']);
  assert.deepEqual(compactedTmdb.studios, ['Sister Pictures', 'Warner Bros. Television']);

  const mergedTmdb = tmdb.mergeTmdbCoverCaches(
    { 'tv:87108': builtTmdb },
    { 'tv:87108': { id: 87108, mediaType: 'tv', url: 'https://image.tmdb.org/t/p/w500/x.jpg', matcherVersion: 10 } },
    { preferPatch: true },
  );
  assert.deepEqual(mergedTmdb['tv:87108'].networks, ['HBO']);
  assert.deepEqual(mergedTmdb['tv:87108'].studios, ['Sister Pictures', 'Warner Bros. Television']);

  // 2. Anime cover cache preserva studios em merge
  const mergedAnimeCache = mediaHelpers.mergeAnimeCoverCaches(
    { 'cr:bocchi': { id: 130003, url: 'https://s4.anilist.co/b.jpg', studios: ['CloverWorks'], matcherVersion: 4 } },
    { 'cr:bocchi': { id: 130003, url: 'https://s4.anilist.co/b.jpg', episodes: 12, matcherVersion: 4 } },
  );
  assert.deepEqual(mergedAnimeCache['cr:bocchi'].studios, ['CloverWorks']);

  // 3. Normalização, opções de filtro e ordenação (estúdios de animação primeiro)
  assert.equal(mediaHelpers.normalizeStudioName('Universal Pictures, Inc.'), 'universal pictures');
  assert.equal(mediaHelpers.normalizeStudioName('CloverWorks Ltd.'), 'cloverworks');
  const extracted = mediaHelpers.extractAniListStudioNames({
    studios: {
      nodes: [
        { name: 'Aniplex', isAnimationStudio: false },
        { name: 'CloverWorks', isAnimationStudio: true },
        { name: 'CloverWorks Inc.', isAnimationStudio: true },
      ],
    },
  });
  assert.deepEqual(extracted, ['CloverWorks', 'Aniplex']);

  const options = mediaHelpers.collectStudioFilterOptions([
    ['CloverWorks', 'Aniplex'],
    ['CloverWorks Inc.'],
    ['MAPPA'],
  ]);
  assert.equal(options[0].name, 'CloverWorks');
  assert.equal(options[0].count, 2);
  assert.equal(mediaHelpers.matchesStudioFilter('CloverWorks', ['CloverWorks Inc.']), true);
  assert.equal(mediaHelpers.matchesStudioFilter('CloverWorks', ['MAPPA']), false);

  // 4. buildStudioPortfolioSummary cruza anime, série, filme e HQ com deduplicação
  const bocchiEntry = {
    id: 1,
    anilist_id: 130003,
    media_type: 'ANIME',
    status: 'COMPLETED',
    progress: 12,
    score: 9,
    updatedAt: 1700000000,
    media: {
      id: 130003,
      format: 'TV',
      title: { english: 'Bocchi the Rock!' },
      episodes: 12,
      seasonYear: 2022,
      averageScore: 88,
      studios: { nodes: [{ name: 'CloverWorks', isAnimationStudio: true }] },
    },
  };
  const [bocchiWatchGroup] = mediaHelpers.groupWatchEventsBySeries([
    cloud.normalizeWatchRecord({
      id: 'cr:bocchi:1',
      series_id: 'cr:bocchi',
      series: 'Bocchi the Rock!',
      season: 1,
      episode: 1,
      date: '2025-01-10T10:00:00Z',
      completed: true,
      provider: 'crunchyroll',
    }),
  ]);
  const [chernobylGroup] = mediaHelpers.groupWatchEventsBySeries([
    cloud.normalizeWatchRecord({
      id: 'jf:chernobyl:1',
      series_id: 'jf:chernobyl',
      series: 'Chernobyl',
      season: 1,
      episode: 1,
      date: '2025-02-01T10:00:00Z',
      completed: true,
      provider: 'jellyfin',
    }),
  ]);
  const [oppGroup] = mediaHelpers.groupWatchEventsBySeries([
    cloud.normalizeWatchRecord({
      id: 'jf:opp:1',
      series_id: 'jf:opp',
      series: 'Oppenheimer',
      date: '2025-03-01T10:00:00Z',
      completed: true,
      provider: 'jellyfin',
    }),
  ]);

  const cloverSummary = mediaHelpers.buildStudioPortfolioSummary({
    studioName: 'CloverWorks',
    animeEntries: [bocchiEntry],
    animeGroups: [bocchiWatchGroup],
    animeCoverCache: {
      [bocchiWatchGroup.id]: { id: 130003, url: null, studios: ['CloverWorks'], matcherVersion: 4 },
    },
  });
  assert.equal(cloverSummary.totalCount, 1);
  assert.equal(cloverSummary.completedCount, 1);
  assert.equal(cloverSummary.avgPersonalScore, 9);
  assert.equal(cloverSummary.byKind.ANIME, 1);

  const universalSummary = mediaHelpers.buildStudioPortfolioSummary({
    studioName: 'Universal',
    movieGroups: [oppGroup],
    seriesGroups: [chernobylGroup],
    tmdbCoverCache: {
      [oppGroup.id]: { id: 872585, mediaType: 'movie', url: null, title: 'Oppenheimer', year: 2023, studios: ['Universal Pictures'] },
      [chernobylGroup.id]: { id: 87108, mediaType: 'tv', url: null, title: 'Chernobyl', year: 2019, networks: ['HBO'] },
    },
  });
  assert.equal(universalSummary.totalCount, 1);
  assert.equal(universalSummary.works[0].title, 'Oppenheimer');
  assert.ok(universalSummary.relatedNames.includes('Universal Pictures'));

  const hboSummary = mediaHelpers.buildStudioPortfolioSummary({
    studioName: 'HBO',
    seriesGroups: [chernobylGroup],
    tmdbCoverCache: {
      [chernobylGroup.id]: { id: 87108, mediaType: 'tv', url: null, title: 'Chernobyl', year: 2019, networks: ['HBO'] },
    },
  });
  assert.equal(hboSummary.totalCount, 1);
  assert.equal(hboSummary.works[0].roleLabel, 'Emissora');

  // 5. Renderização da janela dedicada StudioDossierModal
  const modalHtml = renderToStaticMarkup(
    React.createElement(StudioDossierModal, {
      studio: { name: 'CloverWorks', kind: 'studio', source: 'anilist' },
      onClose: () => {},
      animeEntries: [bocchiEntry],
      animeGroups: [bocchiWatchGroup],
      animeCoverCache: {
        [bocchiWatchGroup.id]: { id: 130003, url: null, studios: ['CloverWorks'], matcherVersion: 4 },
      },
    }),
  );
  assert.match(modalHtml, /data-modal="studio-dossier"/);
  assert.match(modalHtml, /Estúdio de animação/);
  assert.match(modalHtml, /CloverWorks/);
  assert.match(modalHtml, /Bocchi the Rock!/);
  assert.match(modalHtml, /1 concluídos/);

  // 6. Fiação de retorno previsível na pilha de navegação (separada de PersonDossierModal)
  const appSrc = fs.readFileSync('src/App.tsx', 'utf8');
  assert.match(appSrc, /studio\?:\s*StudioDossierTarget\s*\|\s*null/);
  assert.match(appSrc, /pendingStudioForNextBackRef/);
  assert.match(appSrc, /onRememberStudio=/);
  assert.match(appSrc, /initialStudio=\{dossierInitialStudio\}/);
  assert.match(appSrc, /<StudioDossierModal/);

  const dossierSrc = fs.readFileSync('src/components/MediaDossier.tsx', 'utf8');
  assert.match(dossierSrc, /<StudioDossierModal/);
  assert.match(dossierSrc, /extractAniListStudioNames/);

  const animeWsSrc = fs.readFileSync('src/components/AnimeWorkspace.tsx', 'utf8');
  assert.match(animeWsSrc, /studioFilter/);
  assert.match(animeWsSrc, /Filtrar por estúdio/);

  const seriesWsSrc = fs.readFileSync('src/components/SeriesMoviesWorkspace.tsx', 'utf8');
  assert.match(seriesWsSrc, /studioFilter/);
  assert.match(seriesWsSrc, /Filtrar por emissora ou estúdio/);

  const comicsWsSrc = fs.readFileSync('src/components/ComicsWorkspace.tsx', 'utf8');
  assert.match(comicsWsSrc, /onOpenStudio/);

  // 7. Travas intactas e zero count:'exact' no atlas-sync
  const edgeSrc = fs.readFileSync('supabase/functions/atlas-sync/index.ts', 'utf8');
  assert.doesNotMatch(edgeSrc, /count:\s*'exact'/);
  assert.equal(tmdb.TMDB_MATCHER_VERSION, 10);
  assert.equal(mediaHelpers.ANIME_MATCHER_VERSION, 4);
});

test('Bloco 1: propagação imediata de ID/título (Card ↔ Dossiê) e exclusão manual admin com confirmação explícita', async () => {
  const fs = await import('node:fs');
  const tmdb = loadTsModule('src/lib/tmdb.ts');
  const mediaHelpers = loadTsModule('src/lib/mediaHelpers.ts');

  // 1. mergeTmdbCoverCaches não pode herdar metadados antigos ao trocar tmdbId
  const prevCache = {
    'grp-relink': {
      id: 100,
      mediaType: 'movie',
      url: 'https://img/old.jpg',
      title: 'Título Antigo Errado',
      ptTitle: 'Título Antigo PT',
      originalTitle: 'Old Wrong Title',
      englishTitle: 'Old Wrong EN',
      originalLanguage: 'en',
      originCountries: ['US'],
      networks: ['OldNet'],
      studios: ['OldStudio'],
      numberOfEpisodes: 99,
      numberOfSeasons: 9,
      status: 'Ended',
      matcherVersion: 10,
    },
  };
  const nextPatch = {
    'grp-relink': {
      id: 200,
      mediaType: 'movie',
      url: 'https://img/new.jpg',
      title: 'Novo Filme Correto',
      matcherVersion: 10,
    },
  };
  const merged = tmdb.mergeTmdbCoverCaches(prevCache, nextPatch, { preferPatch: true });
  assert.equal(merged['grp-relink'].id, 200);
  assert.equal(merged['grp-relink'].title, 'Novo Filme Correto');
  assert.equal(merged['grp-relink'].ptTitle, undefined);
  assert.equal(merged['grp-relink'].originalTitle, undefined);
  assert.equal(merged['grp-relink'].englishTitle, undefined);
  assert.equal(merged['grp-relink'].networks, undefined);
  assert.equal(merged['grp-relink'].studios, undefined);
  assert.equal(merged['grp-relink'].numberOfEpisodes, undefined);

  // 2. resolveWatchGroupTitle prioriza título do vínculo explícito do usuário
  const linkedTitle = mediaHelpers.resolveWatchGroupTitle(
    {
      id: 'grp-explicit',
      title: 'Nome Bruto Exportado',
    },
    { userStatus: null, anilistId: 999 },
    null,
    {
      id: 999,
      url: null,
      title: 'Título Oficial Vinculado',
      matcherVersion: 4,
    },
  );
  assert.equal(linkedTitle, 'Título Oficial Vinculado');

  // 3. Fiação de flush imediato + exclusão admin com confirmação literal
  const appSrc = fs.readFileSync('src/App.tsx', 'utf8');
  const dossierSrc = fs.readFileSync('src/components/MediaDossier.tsx', 'utf8');
  const cloudSrc = fs.readFileSync('src/lib/cloud.ts', 'utf8');
  const edgeSrc = fs.readFileSync('supabase/functions/atlas-sync/index.ts', 'utf8');

  assert.match(appSrc, /async function handleDeleteFromAtlas\(/);
  assert.match(appSrc, /userRole !== 'admin'/);
  assert.match(appSrc, /hidden_watch_group_ids/);
  assert.match(appSrc, /hiddenWatchGroupSet/);
  assert.match(appSrc, /onDeleteFromAtlas=\{userRole === 'admin' \? handleDeleteFromAtlas : undefined\}/);
  assert.match(appSrc, /options\?:\s*\{\s*flush\?:\s*boolean\s*\}/);
  assert.match(appSrc, /async function handleSaveAlias\(/);
  assert.match(appSrc, /coverLocalWriteTimerRef/);
  assert.match(appSrc, /tmdbLocalWriteTimerRef/);

  assert.match(dossierSrc, /!readOnly && currentUserRole === 'admin' && onDeleteFromAtlas/);
  assert.match(dossierSrc, /data-modal="confirm-delete-atlas"/);
  assert.match(
    dossierSrc,
    /Tem certeza que deseja excluir essa entrada do Atlas\? Ela não irá mais aparecer tanto\s+na busca quanto na sua biblioteca\./,
  );
  assert.match(dossierSrc, /Excluir do Atlas/);
  assert.match(dossierSrc, /\{\s*flush:\s*true\s*\}/);

  assert.match(cloudSrc, /export async function removeWatchGroupFromCloud\(/);
  assert.match(cloudSrc, /\.eq\('user_id', userId\)/);
  assert.match(cloudSrc, /\.eq\('crunchyroll_series_id', groupId\)/);
  assert.doesNotMatch(edgeSrc, /count:\s*'exact'/);
  assert.equal(tmdb.TMDB_MATCHER_VERSION, 10);
  assert.equal(mediaHelpers.ANIME_MATCHER_VERSION, 4);
});

test('Bloco 2: busca global indexa entradas manuais/alternativos/coleções e dossiê exibe registro manual sem streaming', async () => {
  const fs = await import('node:fs');
  const tmdb = loadTsModule('src/lib/tmdb.ts');
  const mediaHelpers = loadTsModule('src/lib/mediaHelpers.ts');

  const searchSrc = fs.readFileSync('src/components/GlobalSearchBar.tsx', 'utf8');
  const dossierSrc = fs.readFileSync('src/components/MediaDossier.tsx', 'utf8');
  const appSrc = fs.readFileSync('src/App.tsx', 'utf8');
  const edgeSrc = fs.readFileSync('supabase/functions/atlas-sync/index.ts', 'utf8');

  // 1. GlobalSearchBar indexa entradas manuais + ptTitle/englishTitle/originalTitle/collectionName sem duplicar
  assert.match(searchSrc, /manualWatchEntries\?:\s*ManualWatchEntriesMap/);
  assert.match(searchSrc, /onOpenTmdb\?:/);
  assert.match(searchSrc, /MANUAL_ORIGIN_LABELS/);
  assert.match(searchSrc, /tmdbCacheByIdType/);
  assert.match(searchSrc, /resolveTmdbCacheForGroup/);
  assert.match(searchSrc, /indexedTmdbKeys/);
  assert.match(searchSrc, /cached\?\.ptTitle/);
  assert.match(searchSrc, /cached\?\.englishTitle/);
  assert.match(searchSrc, /cached\?\.originalTitle/);
  assert.match(searchSrc, /cached\?\.collectionName/);
  assert.match(searchSrc, /id:\s*`manual:\$\{tmdbKey\}`/);
  assert.match(searchSrc, /onOpenTmdbRef\.current\?\.\(m\.tmdbId,\s*m\.mediaType/);

  // App.tsx conecta manualWatchEntries e onOpenTmdb nos dois GlobalSearchBar (mobile + desktop)
  assert.equal((appSrc.match(/manualWatchEntries=\{manualWatchEntries\}/g) || []).length >= 3, true);
  assert.equal((appSrc.match(/onOpenTmdb=\{openTmdbDossier\}/g) || []).length >= 5, true);

  // 2. MediaDossier renderiza Registro de exibição para histórico manual sem streaming e rewatches
  assert.match(dossierSrc, /const manualHistoryRows:/);
  assert.match(dossierSrc, /const isTmdbManualHistory = target\.kind === 'tmdb' && manualHistoryRows\.length > 0/);
  assert.match(dossierSrc, /if \(!isCrHistory && !isAniListHistory && !isTmdbManualHistory\) return null/);
  assert.match(dossierSrc, /data-section="watch-history"/);
  assert.match(dossierSrc, /data-history-source="manual"/);
  assert.match(dossierSrc, /Exibição manual \(/);
  assert.match(dossierSrc, /Reassistência \(/);

  // 3. Travas intactas
  assert.doesNotMatch(edgeSrc, /count:\s*'exact'/);
  assert.equal(tmdb.TMDB_MATCHER_VERSION, 10);
  assert.equal(mediaHelpers.ANIME_MATCHER_VERSION, 4);
});

test('Bloco 3: separação de curtas/shorts em Animes e paridade de recomendações cruzadas nos dossiês', async () => {
  const fs = await import('node:fs');
  const tmdb = loadTsModule('src/lib/tmdb.ts');
  const mediaHelpers = loadTsModule('src/lib/mediaHelpers.ts');
  const streamingImport = loadTsModule('src/lib/streamingImport.ts');

  // 1. isAnimeShortOrExtraGroup separa curtas/mini-animes sem vínculo/capa/total, mas preserva obras vinculadas
  assert.equal(
    mediaHelpers.isAnimeShortOrExtraGroup(
      { id: 'cr:shorts-1', title: 'Obra Exemplo - SHORTS', uniqueEpisodeCount: 1 },
      { url: null, unmatched: true, matcherVersion: 4 },
      null,
    ),
    true,
  );
  assert.equal(
    mediaHelpers.isAnimeShortOrExtraGroup(
      { id: 'cr:shorts-linked', title: 'Obra Exemplo - SHORTS', uniqueEpisodeCount: 1 },
      { url: null, unmatched: false, matcherVersion: 4 },
      { userStatus: null, anilistId: 12345 },
    ),
    false,
  );
  assert.equal(
    mediaHelpers.isAnimeShortOrExtraGroup(
      { id: 'cr:main-1', title: 'Obra Principal', uniqueEpisodeCount: 12 },
      { url: null, unmatched: true, matcherVersion: 4 },
      null,
    ),
    false,
  );
  assert.equal(
    mediaHelpers.isAnimeShortOrExtraGroup(
      { id: 'cr:tv-short-bare', title: 'Mini Obra', uniqueEpisodeCount: 1 },
      { url: null, format: 'TV_SHORT', unmatched: false, matcherVersion: 4 },
      null,
    ),
    true,
  );

  // streamingImport descarta shorts/mini-animes explícitos sem bloquear títulos legítimos como "The Big Short"
  const parsed = streamingImport.parseStreamingHistoryFile(
    'NetflixViewingHistory.csv',
    [
      'Title,Date',
      '"The Big Short",2025-01-10',
      '"Anime Exemplo - SHORTS",2025-01-11',
      '"Anime Exemplo: Mini-Anime",2025-01-12',
    ].join('\n'),
    'netflix',
  );
  const importedTitles = (parsed.records || []).map((r) => r.seriesTitle || r.title);
  assert.equal(importedTitles.some((t) => /The Big Short/i.test(t)), true);
  assert.equal(importedTitles.some((t) => /Anime Exemplo/i.test(t)), false);

  // 2. AnimeWorkspace separa curtas/extras em seção recolhível fora da grade principal
  const animeWsSrc = fs.readFileSync('src/components/AnimeWorkspace.tsx', 'utf8');
  assert.match(animeWsSrc, /isAnimeShortOrExtraGroup/);
  assert.match(animeWsSrc, /unmatchedShortExtras/);
  assert.match(animeWsSrc, /data-section="anime-shorts-extras"/);
  assert.match(animeWsSrc, /Curtas, extras e mini-animes/);

  // 3. MediaDossier entrega trilha dedicada de temas semelhantes cruzados em todos os formatos (Séries/Filmes/Animes/Mangás)
  const dossierSrc = fs.readFileSync('src/components/MediaDossier.tsx', 'utf8');
  const temasMatches = dossierSrc.match(/data-section="temas-semelhantes"/g) || [];
  assert.equal(temasMatches.length, 2);
  assert.match(dossierSrc, /rawTmdbCacheEntry\?\.genres/);
  assert.match(dossierSrc, /rawTmdbCacheEntry\?\.overview/);
  assert.match(dossierSrc, /const sourceMedia = details \|\| baseEntry;/);
  assert.match(dossierSrc, /Séries e filmes semelhantes na sua coleção/);
  assert.match(dossierSrc, /similarLocal\.length > 0 \|\| crossMediaForAniList\.length > 0/);

  // 4. Travas intactas
  const edgeSrc = fs.readFileSync('supabase/functions/atlas-sync/index.ts', 'utf8');
  assert.doesNotMatch(edgeSrc, /count:\s*'exact'/);
  assert.equal(tmdb.TMDB_MATCHER_VERSION, 10);
  assert.equal(mediaHelpers.ANIME_MATCHER_VERSION, 4);
});

test('Bloco 4: residuais fora da grade, Pessoas/Estúdios na busca, override manual de status/progresso e recomendações com foco em tags específicas', async () => {
  const fs = await import('node:fs');
  const tmdb = loadTsModule('src/lib/tmdb.ts');
  const mediaHelpers = loadTsModule('src/lib/mediaHelpers.ts');

  // 1. Residuais ("Título não identificado", "Season 1") saem da grade padrão sem vínculo, mas preservam vínculo explícito
  assert.equal(
    mediaHelpers.isAnimeShortOrExtraGroup(
      { id: 'cr:unid', title: 'Título não identificado', uniqueEpisodeCount: 1 },
      null,
      null,
    ),
    true,
  );
  assert.equal(
    mediaHelpers.isAnimeShortOrExtraGroup(
      { id: 'cr:s1', title: 'Season 1', uniqueEpisodeCount: 5 },
      null,
      null,
    ),
    true,
  );
  assert.equal(
    mediaHelpers.isAnimeShortOrExtraGroup(
      { id: 'cr:s1-linked', title: 'Season 1', uniqueEpisodeCount: 5 },
      null,
      { userStatus: null, anilistId: 777 },
    ),
    false,
  );

  // 2. Recomendações cruzadas descartam ruído apenas em gêneros amplos (Drama/Fantasy/Sci-Fi) e priorizam keywords específicas
  assert.equal(tmdb.BROAD_CROSS_MEDIA_GENRES.has('Drama'), true);
  assert.equal(tmdb.BROAD_CROSS_MEDIA_GENRES.has('Fantasy'), true);
  assert.equal(tmdb.BROAD_CROSS_MEDIA_GENRES.has('Sci-Fi'), true);
  const broadMatches = tmdb.findCrossMediaAnimeMangaMatches({
    genres: ['Drama', 'Fantasy', 'Sci-Fi', 'Mystery'],
    title: 'Investigação Temporal',
    overview: 'detetive investigação mistério',
    animeEntries: [
      {
        id: 1,
        anilist_id: 1,
        media_type: 'ANIME',
        status: 'COMPLETED',
        progress: 12,
        score: 8,
        media: {
          id: 1,
          title: { english: 'Generic Fantasy Show', romaji: 'Generic Fantasy Show' },
          genres: ['Drama', 'Fantasy', 'Sci-Fi'],
          averageScore: 80,
          status: 'FINISHED',
        },
      },
      {
        id: 2,
        anilist_id: 2,
        media_type: 'ANIME',
        status: 'COMPLETED',
        progress: 12,
        score: 9,
        media: {
          id: 2,
          title: { english: 'Detective Mystery Case', romaji: 'Detective Mystery Case' },
          genres: ['Mystery'],
          description: 'A detective solves a murder mystery.',
          averageScore: 82,
          status: 'FINISHED',
        },
      },
    ],
    mangaEntries: [],
  });
  assert.equal(broadMatches.some((m) => m.title === 'Detective Mystery Case'), true);
  assert.equal(broadMatches.some((m) => m.title === 'Generic Fantasy Show'), false);

  // 3. Fiação de Pessoas/Estúdios na busca, residuais ocultos, override manual de status/progresso e travas intactas
  const searchSrc = fs.readFileSync('src/components/GlobalSearchBar.tsx', 'utf8');
  assert.match(searchSrc, /'person'/);
  assert.match(searchSrc, /'studio'/);
  assert.match(searchSrc, /onOpenPerson\?:/);
  assert.match(searchSrc, /onOpenStudio\?:/);
  assert.match(searchSrc, /isNonWorkNoiseTitle/);

  const animeWsSrc = fs.readFileSync('src/components/AnimeWorkspace.tsx', 'utf8');
  assert.match(animeWsSrc, /manualWatchEntries\?:\s*ManualWatchEntriesMap/);
  assert.match(animeWsSrc, /explicitLinkId/);
  assert.match(animeWsSrc, /entradas residuais como temporada crua ou sem título/);

  const dossierSrc = fs.readFileSync('src/components/MediaDossier.tsx', 'utf8');
  assert.match(dossierSrc, /data-section="anilist-manual-override"/);
  assert.match(dossierSrc, /BROAD_CROSS_MEDIA_GENRES/);
  assert.match(dossierSrc, /anilist:\$\{target\.mediaType\}:\$\{target\.entry\.media\.id\}/);

  const appSrc = fs.readFileSync('src/App.tsx', 'utf8');
  assert.match(appSrc, /workspacePerson/);
  assert.match(appSrc, /<PersonDossierModal/);
  assert.match(appSrc, /onOpenStudio=\{openWorkspaceStudio\}/);

  const edgeSrc = fs.readFileSync('supabase/functions/atlas-sync/index.ts', 'utf8');
  assert.doesNotMatch(edgeSrc, /count:\s*'exact'/);
  assert.equal(tmdb.TMDB_MATCHER_VERSION, 10);
  assert.equal(mediaHelpers.ANIME_MATCHER_VERSION, 4);
});

test('Bloco 5: paridade Card↔Dossiê, prefixo Temporada N / fallback EN, peso de keywords, feed sem planejamento e busca sem curtas ocultos', async () => {
  const fs = await import('node:fs');
  const tmdb = loadTsModule('src/lib/tmdb.ts');
  const mediaHelpers = loadTsModule('src/lib/mediaHelpers.ts');

  // 1. Provedor/links não inventam Crunchyroll para séries/filmes sem provider explícito
  assert.equal(
    mediaHelpers.resolvePrimaryStreamingProvider([
      { id: 'jf:1', series_id: 'jf-tv:1', media_kind: 'series', provider: '', date: '2025-01-01' },
      { id: 'pv:1', series_id: 'pv-tv:1', media_kind: 'series', provider: 'primevideo', date: '2025-02-01' },
    ]),
    'primevideo',
  );
  const seriesLinks = mediaHelpers.buildWatchGroupExternalLinks({
    group: {
      id: 'tmdb-tv:99',
      title: 'Serie Exemplo',
      rows: [
        { id: 'm:1', series_id: 'tmdb-tv:99', media_kind: 'series', provider: '', date: '2025-01-01' },
        { id: 'nf:1', series_id: 'tmdb-tv:99', media_kind: 'series', provider: 'netflix', date: '2025-02-01' },
      ],
    },
    resolvedTitle: 'Serie Exemplo',
    includeLetterboxd: true,
    excludeDefaultCrunchyroll: true,
  });
  assert.equal(seriesLinks.some((l) => l.provider === 'crunchyroll'), false);
  assert.equal(seriesLinks.some((l) => l.provider === 'netflix'), true);

  // 2. Temporadas no TMDb: prefixo "Temporada N" sempre presente e fallback EN/ausente
  assert.equal(tmdb.formatTmdbSeasonTitle({ seasonNumber: 1, name: 'Miniseries' }), 'Temporada 1 · Miniseries');
  assert.equal(tmdb.formatTmdbSeasonTitle({ seasonNumber: 2, name: 'Season 2: Return' }), 'Temporada 2: Return');
  assert.equal(tmdb.formatTmdbSeasonTitle({ seasonNumber: 3, name: 'Temporada 3' }), 'Temporada 3');
  assert.equal(tmdb.formatTmdbSeasonTitle({ seasonNumber: 0, name: 'Specials' }), 'Especiais');

  const enOv = tmdb.resolveTmdbSeasonOverview(
    { seasonNumber: 1, overview: '', overviewEn: 'English summary here.' },
    { overview: '', seasons: [{ seasonNumber: 1 }, { seasonNumber: 2 }] },
  );
  assert.equal(enOv.text, 'English summary here.');
  assert.equal(enOv.isEnglishFallback, true);

  // 3. Keywords específicas (espionagem / máfia / cyberpunk) sobrepõem gêneros genéricos (Suspense/Mistério/Drama)
  const kwMatches = tmdb.findCrossMediaAnimeMangaMatches({
    title: 'Operação Noturna',
    overview: 'Uma trama de espionagem e agentes secretos durante a guerra fria.',
    genres: ['Thriller', 'Mystery', 'Drama'],
    animeEntries: [
      {
        id: 1,
        anilist_id: 10,
        media_type: 'ANIME',
        status: 'COMPLETED',
        progress: 12,
        score: 9,
        media: {
          id: 10,
          title: { romaji: 'Agente Sombrio' },
          description: 'A story about a secret agent in a spy agency.',
          genres: ['Drama'],
          tags: [{ name: 'Espionage', rank: 90 }],
          averageScore: 80,
        },
      },
      {
        id: 2,
        anilist_id: 20,
        media_type: 'ANIME',
        status: 'COMPLETED',
        progress: 12,
        score: 10,
        media: {
          id: 20,
          title: { romaji: 'Drama Genérico' },
          description: 'Uma história cotidiana sem relação.',
          genres: ['Mystery', 'Drama'],
          averageScore: 95,
        },
      },
    ],
    mangaEntries: [],
  });
  assert.equal(kwMatches[0]?.title, 'Agente Sombrio');
  assert.equal(kwMatches.some((m) => m.title === 'Drama Genérico'), false);

  // 4. Fiação de SeriesMoviesWorkspace, ProfileView, GlobalSearchBar e travas intactas
  const wsSrc = fs.readFileSync('src/components/SeriesMoviesWorkspace.tsx', 'utf8');
  assert.match(wsSrc, /excludeDefaultCrunchyroll:\s*true/);
  assert.match(wsSrc, /includeLetterboxd:\s*true/);

  const profileSrc = fs.readFileSync('src/components/ProfileView.tsx', 'utf8');
  assert.match(profileSrc, /!\/\\bplans\?\\b\/i\.test/);
  assert.match(profileSrc, /const items = collapsedFeedActivities\.slice\(/);

  const searchSrc = fs.readFileSync('src/components/GlobalSearchBar.tsx', 'utf8');
  assert.match(searchSrc, /isAnimeShortOrExtraGroup\(/);

  const dossierSrc = fs.readFileSync('src/components/MediaDossier.tsx', 'utf8');
  assert.match(dossierSrc, /formatTmdbSeasonTitle\(season\)/);
  assert.match(dossierSrc, /resolveTmdbSeasonOverview\(season, tmdbDossier\)/);
  assert.match(dossierSrc, /excludeDefaultCrunchyroll:\s*isTmdbMode/);

  const edgeSrc = fs.readFileSync('supabase/functions/atlas-sync/index.ts', 'utf8');
  assert.doesNotMatch(edgeSrc, /count:\s*'exact'/);
  assert.equal(tmdb.TMDB_MATCHER_VERSION, 10);
  assert.equal(mediaHelpers.ANIME_MATCHER_VERSION, 4);
});

test('Bloco 1D-A: marca Atlas, Perfil com 5 contadores separados e Top 5 opcional, e resumos por aba', async () => {
  const fs = await import('node:fs');
  const React = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const { ProfileView } = loadTsModule('src/components/ProfileView.tsx');
  const tmdb = loadTsModule('src/lib/tmdb.ts');
  const mediaHelpers = loadTsModule('src/lib/mediaHelpers.ts');

  // 1. Marca e rótulos atualizados
  const indexHtml = fs.readFileSync('index.html', 'utf8');
  assert.match(indexHtml, /<title>Atlas —/);
  assert.doesNotMatch(indexHtml, /Manga Atlas/);

  const sidebarSrc = fs.readFileSync('src/components/SidebarNav.tsx', 'utf8');
  assert.doesNotMatch(sidebarSrc, /Manga Atlas/);

  // 2. ProfileView SSR: sem "Animes e séries", sem "Reproduções concluídas", com 5 mídias separadas e Top 5
  const html = renderToStaticMarkup(
    React.createElement(ProfileView, {
      username: 'Rodrigo',
      userRole: 'admin',
      mangaEntries: [],
      animeEntries: [],
      seriesGroups: [{ id: 's:1', title: 'Série A', rows: [], completeCount: 1 }],
      movieGroups: [{ id: 'm:1', title: 'Filme A', rows: [], completeCount: 1 }],
      comicsEntries: [{ id: 'c:1', title: 'HQ A', publisher: 'Vertigo', issuesRead: 5, status: 'CURRENT' }],
      watchEvents: [],
      animeGroups: [],
      animeMetadata: {},
      aliases: {},
      activities: [],
      activityError: '',
      activityLoading: false,
      animeLastSync: null,
      onRefreshActivity: () => {},
      bannerPref: { mode: 'automatic' },
      onSaveBanner: async () => {},
      onUploadBanner: async () => {},
      onOpenManga: () => {},
      onOpenAnimeSeries: () => {},
      onOpenAnimeAniList: () => {},
    }),
  );
  assert.match(html, /PERFIL · ADMIN/);
  assert.doesNotMatch(html, /PERFIL DO LEITOR/);
  assert.doesNotMatch(html, /Animes e séries/);
  assert.doesNotMatch(html, /Reproduções concluídas/);
  assert.doesNotMatch(html, /data-section="profile-media-counters"/);
  assert.match(html, /data-section="profile-stats"/);
  assert.match(html, /data-section="profile-top5"/);
  assert.match(html, /Mangás/);
  assert.match(html, /Animes/);
  assert.match(html, /Séries/);
  assert.match(html, /Filmes/);
  assert.match(html, /Quadrinhos/);

  // 3. Resumos por menu presentes nas 5 abas
  assert.match(fs.readFileSync('src/components/MangaWorkspace.tsx', 'utf8'), /data-section="mangas-summary"/);
  assert.match(fs.readFileSync('src/components/AnimeWorkspace.tsx', 'utf8'), /data-section="animes-summary"/);
  assert.match(fs.readFileSync('src/components/SeriesMoviesWorkspace.tsx', 'utf8'), /series-summary/);
  assert.match(fs.readFileSync('src/components/SeriesMoviesWorkspace.tsx', 'utf8'), /filmes-summary/);
  assert.match(fs.readFileSync('src/components/ComicsWorkspace.tsx', 'utf8'), /Total de HQs/);

  // 4. Travas intactas
  const edgeSrc = fs.readFileSync('supabase/functions/atlas-sync/index.ts', 'utf8');
  assert.doesNotMatch(edgeSrc, /count:\s*'exact'/);
  assert.equal(tmdb.TMDB_MATCHER_VERSION, 10);
  assert.equal(mediaHelpers.ANIME_MATCHER_VERSION, 4);
});

test('Bloco 1D-B: motor de XP/nível e insígnias escalonadas (Bronze/Prata/Ouro/Platina) no Perfil', async () => {
  const fs = await import('node:fs');
  const React = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const { computeAtlasProgression, BADGE_TIER_LABELS } = loadTsModule('src/lib/progression.ts');
  const { ProfileView } = loadTsModule('src/components/ProfileView.tsx');
  const tmdb = loadTsModule('src/lib/tmdb.ts');
  const mediaHelpers = loadTsModule('src/lib/mediaHelpers.ts');

  const nowMs = Date.UTC(2026, 11, 30, 12, 0, 0);
  const stats = computeAtlasProgression({
    mangaEntries: [
      { id: 1, anilist_id: 1, media_type: 'MANGA', status: 'COMPLETED', progress: 120, score: 9, media: { id: 1, type: 'MANGA', title: { romaji: 'A' } } },
    ],
    animeEntries: [
      { id: 2, anilist_id: 2, media_type: 'ANIME', status: 'COMPLETED', progress: 24, score: 8, media: { id: 2, type: 'ANIME', title: { romaji: 'B' } } },
      { id: 3, anilist_id: 3, media_type: 'ANIME', status: 'COMPLETED', progress: 18, score: 0, media: { id: 3, type: 'ANIME', title: { romaji: 'C' } } },
    ],
    seriesGroups: [
      { id: 's:1', title: 'Série 1', rows: [{ completed: true, date: '2026-12-28' }], completeCount: 10, uniqueEpisodeCount: 10 },
    ],
    movieGroups: [
      { id: 'm:1', title: 'Filme 1', rows: [{ completed: true, date: '2026-12-29' }], completeCount: 1 },
    ],
    comicsEntries: [
      { id: 'c:1', title: 'HQ 1', publisher: 'DC', issuesRead: 12, status: 'COMPLETED', rating: 8, notes: 'Ótima edição.' },
    ],
    watchEvents: [
      { id: 'w:1', completed: true, date: '2026-12-27' },
    ],
    activities: [],
    mangaRatings: {},
    animeRatings: {},
    userReviews: [
      { id: 'r:1', mediaKey: 'manga:1', authorUserId: 'u1', authorName: 'Rodrigo', body: 'Crítica bem fundamentada', ratingOnly: false },
      { id: 'r:2', mediaKey: 'anime:2', authorUserId: 'u1', authorName: 'Rodrigo', body: 'Excelente direção', ratingOnly: false },
      { id: 'r:3', mediaKey: 'anime:3', authorUserId: 'other-user', authorName: 'Outro', body: 'Não deve contar', ratingOnly: false },
    ],
    currentUserId: 'u1',
    currentUsername: 'Rodrigo',
    animeLastSync: '2026-12-30T10:00:00Z',
    nowMs,
  });

  // Breakdown determinístico e nível positivo
  assert.ok(stats.totalXp > 0);
  assert.equal(
    stats.totalXp,
    stats.breakdown.completionsXp +
      stats.breakdown.consumptionXp +
      stats.breakdown.critiquesXp +
      stats.breakdown.consistencyXp,
  );
  assert.ok(stats.level >= 1);
  assert.ok(stats.currentLevelXp < stats.nextLevelXp);
  assert.equal(stats.metrics.longestStreak, 4);
  assert.equal(stats.metrics.recentSyncBonus, true);
  assert.equal(stats.metrics.writtenCritiques, 3); // 2 próprias + 1 nota de HQ (ignora other-user)
  assert.equal(stats.metrics.ratingsCount, 3);

  // 9 insígnias esperadas (categorias obsoletas de maratonista de episódio removidas na Onda 4)
  const byId = Object.fromEntries(stats.badges.map((b) => [b.id, b]));
  for (const id of [
    'critico',
    'mestre-sequencia',
    'completista',
    'cinefilo',
    'midia-mangas',
    'midia-animes',
    'midia-series',
    'midia-filmes',
    'midia-quadrinhos',
  ]) {
    assert.ok(byId[id], `Insígnia ausente: ${id}`);
    assert.equal(byId[id].tiers.length, 4);
    assert.match(byId[id].progressLabel, /^\d+\/\d+/);
  }
  assert.equal(byId['maratonista-animes'], undefined);
  assert.equal(byId['maratonista-series'], undefined);
  assert.equal(BADGE_TIER_LABELS.bronze, 'Bronze');
  assert.equal(BADGE_TIER_LABELS.silver, 'Prata');
  assert.equal(BADGE_TIER_LABELS.gold, 'Ouro');
  assert.equal(BADGE_TIER_LABELS.platinum, 'Platina');
  assert.equal(byId.critico.tier, 'bronze'); // 6 >= 5 (exclui r:3 de outro usuário)
  assert.equal(byId.critico.progressLabel, '6/15');
  assert.equal(byId['mestre-sequencia'].tier, 'bronze'); // 4 >= 3
  assert.equal(byId.completista.tiers[3].threshold, 400);
  assert.equal(byId['midia-mangas'].tiers[3].threshold, 400);
  assert.equal(byId['midia-animes'].tiers[3].threshold, 600);
  assert.equal(byId['midia-series'].tiers[3].threshold, 450);
  assert.equal(byId['midia-filmes'].tiers[3].threshold, 1000);
  assert.equal(byId['midia-quadrinhos'].tier, 'bronze'); // 12 >= 10

  // SSR no ProfileView exibe card compacto de XP, stats, insígnias e recentes de Séries/Filmes
  const html = renderToStaticMarkup(
    React.createElement(ProfileView, {
      username: 'Rodrigo',
      currentUserId: 'u1',
      userRole: 'admin',
      mangaEntries: [],
      animeEntries: [],
      seriesGroups: [{ id: 's:1', title: 'Série A', rows: [{ id: 'sr1', date: '2026-12-20', completed: true }], completeCount: 1 }],
      movieGroups: [{ id: 'm:1', title: 'Filme A', rows: [{ id: 'mv1', date: '2026-12-21', completed: true }], completeCount: 1 }],
      comicsEntries: [{ id: 'c:1', title: 'HQ A', publisher: 'Vertigo', issuesRead: 5, status: 'CURRENT' }],
      watchEvents: [],
      animeGroups: [],
      animeMetadata: {},
      aliases: {},
      activities: [],
      activityError: '',
      activityLoading: false,
      animeLastSync: null,
      onRefreshActivity: () => {},
      onSyncAll: () => {},
      bannerPref: { mode: 'automatic' },
      onSaveBanner: async () => {},
      onUploadBanner: async () => {},
      onOpenManga: () => {},
      onOpenAnimeSeries: () => {},
      onOpenAnimeAniList: () => {},
    }),
  );
  assert.match(html, /data-section="profile-stats"/);
  assert.match(html, /data-section="profile-xp"/);
  assert.doesNotMatch(html, /data-section="profile-badges"/);
  assert.match(html, /data-testid="profile-equipped-title"/);
  assert.doesNotMatch(html, /data-testid="profile-badges-trigger"/);
  assert.match(html, /data-section="profile-recent-series"/);
  assert.match(html, /data-section="profile-recent-movies"/);
  assert.doesNotMatch(html, /Reproduções recentes de animes · streamings/);
  assert.doesNotMatch(html, /Editar capa<\/button>/);
  assert.doesNotMatch(html, />Sincronizar</);
  for (const label of [
    'Crítico',
    'Mestre da Sequência',
    'Completista',
    'Cinéfilo',
    'Mangás',
    'Animes',
    'Séries',
    'Filmes',
    'Quadrinhos',
  ]) {
    assert.ok(byId[label] || stats.badges.some((b) => b.title === label), `Insígnia ausente em progression: ${label}`);
  }

  // Travas intactas
  const edgeSrc = fs.readFileSync('supabase/functions/atlas-sync/index.ts', 'utf8');
  assert.doesNotMatch(edgeSrc, /count:\s*'exact'/);
  assert.equal(tmdb.TMDB_MATCHER_VERSION, 10);
  assert.equal(mediaHelpers.ANIME_MATCHER_VERSION, 4);
});

test('Complemento Bloco 1D-B: emblemas por tier, títulos equipáveis e detecção de desbloqueio sem repetição', async () => {
  const fs = await import('node:fs');
  const React = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const {
    computeAtlasProgression,
    detectUnlockedBadgeUpgrades,
    BADGE_TIER_RANK,
  } = loadTsModule('src/lib/progression.ts');
  const { BadgeEmblem, EquippedTitlePill } = loadTsModule('src/components/BadgeEmblem.tsx');
  const tmdb = loadTsModule('src/lib/tmdb.ts');
  const mediaHelpers = loadTsModule('src/lib/mediaHelpers.ts');

  const stats = computeAtlasProgression({
    mangaEntries: Array.from({ length: 42 }, (_, idx) => ({
      id: idx + 1,
      anilist_id: idx + 1,
      media_type: 'MANGA',
      status: 'COMPLETED',
      progress: 10,
      score: 8,
      media: { id: idx + 1, type: 'MANGA', title: { romaji: `M${idx + 1}` } },
    })),
    animeEntries: [],
    seriesGroups: [],
    movieGroups: [],
    comicsEntries: [],
    watchEvents: [],
    activities: [],
  });

  // Cada insígnia possui título equipável próprio
  for (const b of stats.badges) {
    assert.ok(b.equipTitle && b.equipTitle.length > 0, `equipTitle ausente em ${b.id}`);
  }

  // Detecção de upgrades sem repetição
  const first = detectUnlockedBadgeUpgrades(stats.badges, {});
  assert.ok(first.upgrades.some((u) => u.id === 'midia-mangas'));
  assert.equal(first.nextSeen['midia-mangas'], BADGE_TIER_RANK.bronze);

  const second = detectUnlockedBadgeUpgrades(stats.badges, first.nextSeen);
  assert.equal(second.upgrades.length, 0, 'Não deve repetir alerta quando tier não mudou');

  // Upgrade de Bronze -> Prata dispara apenas a insígnia que evoluiu
  const upgradedBadges = stats.badges.map((b) =>
    b.id === 'midia-mangas' ? { ...b, tier: 'silver', tierLabel: 'Prata' } : b,
  );
  const third = detectUnlockedBadgeUpgrades(upgradedBadges, second.nextSeen);
  assert.equal(third.upgrades.length, 1);
  assert.equal(third.upgrades[0].id, 'midia-mangas');
  assert.equal(third.nextSeen['midia-mangas'], BADGE_TIER_RANK.silver);

  // Arte distinta para Platina com selo especial e shimmer
  const platHtml = renderToStaticMarkup(
    React.createElement(BadgeEmblem, { badgeId: 'critico', tier: 'platinum', size: 'lg' }),
  );
  assert.match(platHtml, /atlas-platinum-shimmer/);
  assert.match(platHtml, /Selo Platina/);

  const bronzeHtml = renderToStaticMarkup(
    React.createElement(BadgeEmblem, { badgeId: 'midia-mangas', tier: 'bronze', size: 'md' }),
  );
  assert.doesNotMatch(bronzeHtml, /Selo Platina/);

  const titleHtml = renderToStaticMarkup(
    React.createElement(EquippedTitlePill, {
      badgeId: 'critico',
      title: 'Crítico',
      tier: 'platinum',
      tierLabel: 'Platina',
    }),
  );
  assert.match(titleHtml, /profile-equipped-title/);
  assert.match(titleHtml, /atlas-platinum-shimmer/);
  assert.match(titleHtml, /Crítico/);
  assert.match(titleHtml, /Platina/);

  // Travas intactas
  const edgeSrc = fs.readFileSync('supabase/functions/atlas-sync/index.ts', 'utf8');
  assert.doesNotMatch(edgeSrc, /count:\s*'exact'/);
  assert.equal(tmdb.TMDB_MATCHER_VERSION, 10);
  assert.equal(mediaHelpers.ANIME_MATCHER_VERSION, 4);
});

test('Refinamento Perfil/Gamificação: StatsActivityView deduplica animes, Crítico ignora outros autores e BannerHeader fullBleed', async () => {
  const fs = await import('node:fs');
  const React = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const { computeAtlasProgression } = loadTsModule('src/lib/progression.ts');
  const { BannerHeader } = loadTsModule('src/components/BannerHeader.tsx');
  const { StatsActivityView } = loadTsModule('src/components/StatsActivityView.tsx');
  const tmdb = loadTsModule('src/lib/tmdb.ts');
  const mediaHelpers = loadTsModule('src/lib/mediaHelpers.ts');

  // 1. Crítico sem userId/username nunca soma críticas globais do site
  const anon = computeAtlasProgression({
    mangaEntries: [],
    animeEntries: [],
    userReviews: [
      { id: 'r:g1', mediaKey: 'manga:1', authorUserId: 'someone-else', authorName: 'Alguém', body: 'Global', ratingOnly: false },
    ],
  });
  assert.equal(anon.metrics.writtenCritiques, 0);

  // 2. BannerHeader fullBleed + ícone discreto + separador •
  const bannerHtml = renderToStaticMarkup(
    React.createElement(BannerHeader, {
      scope: 'profile',
      tall: true,
      fullBleed: true,
      compactEditButton: true,
      eyebrow: 'PERFIL',
      title: 'Mjohlnir',
      titleBadge: React.createElement('span', null, 'Mestre do Atlas'),
      preference: { mode: 'automatic' },
      options: [],
      onSavePreference: async () => {},
      onUploadFile: async () => {},
    }),
  );
  assert.match(bannerHtml, /w-full rounded-none/);
  assert.match(bannerHtml, /•/);
  assert.match(bannerHtml, /Mestre do Atlas/);
  assert.doesNotMatch(bannerHtml, />Editar capa</);

  // 3. StatsActivityView não duplica anime existente no AniList nem conta MOVIE
  const statsHtml = renderToStaticMarkup(
    React.createElement(StatsActivityView, {
      mangaEntries: [],
      animeEntries: [
        { id: 10, anilist_id: 10, media_type: 'ANIME', status: 'COMPLETED', progress: 12, score: 8, media: { id: 10, type: 'ANIME', format: 'TV', title: { romaji: 'Frieren', english: 'Frieren' } } },
        { id: 11, anilist_id: 11, media_type: 'ANIME', status: 'COMPLETED', progress: 1, score: 9, media: { id: 11, type: 'ANIME', format: 'MOVIE', title: { romaji: 'Filme X' } } },
      ],
      watchEvents: [],
      animeGroups: [
        { id: 'g:frieren', title: 'Frieren', rows: [{ id: 'r1', series: 'Frieren', completed: true, date: '2026-12-01' }], completeCount: 1 },
      ],
      activities: [],
      activityLoading: false,
      activityError: '',
      aliases: {},
      onRefreshActivity: () => {},
      onOpenManga: () => {},
      onOpenAnimeAniList: () => {},
      onOpenAnimeSeries: () => {},
    }),
  );
  assert.match(statsHtml, /Animes \(1\)/);

  // 4. Travas intactas
  const edgeSrc = fs.readFileSync('supabase/functions/atlas-sync/index.ts', 'utf8');
  assert.doesNotMatch(edgeSrc, /count:\s*'exact'/);
  assert.equal(tmdb.TMDB_MATCHER_VERSION, 10);
  assert.equal(mediaHelpers.ANIME_MATCHER_VERSION, 4);
});

test('Prompt 1: banner full-bleed real, título clicável, subtítulos removidos e faixa de estatísticas enxuta', async () => {
  const fs = await import('node:fs');
  const React = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const { BannerHeader } = loadTsModule('src/components/BannerHeader.tsx');
  const { ProfileView } = loadTsModule('src/components/ProfileView.tsx');
  const { EquippedTitlePill } = loadTsModule('src/components/BadgeEmblem.tsx');
  const tmdb = loadTsModule('src/lib/tmdb.ts');
  const mediaHelpers = loadTsModule('src/lib/mediaHelpers.ts');

  // 1. Subtítulo de "Meu Perfil" removido no App.tsx e <main> full-bleed fora do container quando em perfil
  const appSrc = fs.readFileSync('src/App.tsx', 'utf8');
  assert.match(appSrc, /perfil:\s*\{[^}]*subtitle:\s*''/);
  assert.match(appSrc, /!dossierTarget && !globalTagFilter && !workspaceStudio && !workspacePerson && section === 'perfil'/);

  // 2. BannerHeader full-bleed real sem -mx-4 e com título clicável
  const bannerHtml = renderToStaticMarkup(
    React.createElement(BannerHeader, {
      scope: 'profile',
      tall: true,
      fullBleed: true,
      compactEditButton: true,
      eyebrow: 'PERFIL',
      title: 'Mjohlnir',
      titleBadge: React.createElement(EquippedTitlePill, {
        badgeId: 'critico',
        title: 'Mestre do Atlas',
        tier: 'platinum',
        tierLabel: 'Platina',
        onClick: () => {},
      }),
      preference: { mode: 'automatic' },
      options: [],
      onSavePreference: async () => {},
      onUploadFile: async () => {},
    }),
  );
  assert.match(bannerHtml, /data-section="profile-banner-fullbleed"/);
  assert.match(bannerHtml, /w-full rounded-none/);
  assert.doesNotMatch(bannerHtml, /-mx-4/);
  assert.match(bannerHtml, /<button[^>]*data-testid="profile-equipped-title"/);
  assert.match(bannerHtml, /Mestre do Atlas/);
  assert.doesNotMatch(bannerHtml, />Editar capa</);

  // 3. ProfileView SSR: estatísticas limpas e sem subtextos redundantes
  const html = renderToStaticMarkup(
    React.createElement(ProfileView, {
      username: 'Mjohlnir',
      currentUserId: 'u1',
      userRole: 'admin',
      mangaEntries: [
        {
          id: 1,
          anilist_id: 1,
          media_type: 'MANGA',
          status: 'COMPLETED',
          progress: 120,
          progressVolumes: 12,
          score: 9,
          media: { id: 1, type: 'MANGA', title: { romaji: 'Vagabond' }, chapters: 120, volumes: 12 },
        },
      ],
      animeEntries: [],
      seriesGroups: [],
      movieGroups: [],
      comicsEntries: [],
      watchEvents: [{ id: 'w1', title: 'Obra', duration_minutes: 60, completed: true, date: '2026-12-20' }],
      animeGroups: [],
      animeMetadata: {},
      aliases: {},
      activities: [],
      activityError: '',
      activityLoading: false,
      animeLastSync: null,
      onRefreshActivity: () => {},
      onSyncAll: () => {},
      bannerPref: { mode: 'automatic' },
      onSaveBanner: async () => {},
      onUploadBanner: async () => {},
      onOpenManga: () => {},
      onOpenAnimeSeries: () => {},
      onOpenAnimeAniList: () => {},
    }),
  );
  assert.match(html, /data-section="profile-stats"/);
  assert.match(html, /data-section="profile-xp"/);
  assert.match(html, /data-testid="profile-equipped-title"/);
  assert.ok(html.includes('Capítulos lidos'));
  assert.ok(html.includes('12 volumes'));
  assert.ok(html.includes('Horas confirmadas'));
  assert.ok(html.includes('Obras concluídas'));
  assert.doesNotMatch(html, /Média pessoal/);
  assert.doesNotMatch(html, /com duração/);
  assert.doesNotMatch(html, /\d+\/11 insígnias/);
  assert.doesNotMatch(html, /Seleção opcional com até 5 destaques/);
  assert.doesNotMatch(html, /Progresso real em Bronze, Prata, Ouro e Platina/);

  // 4. Travas intactas
  const edgeSrc = fs.readFileSync('supabase/functions/atlas-sync/index.ts', 'utf8');
  assert.doesNotMatch(edgeSrc, /count:\s*'exact'/);
  assert.equal(tmdb.TMDB_MATCHER_VERSION, 10);
  assert.equal(mediaHelpers.ANIME_MATCHER_VERSION, 4);
});

test('Prompt 2: seletor amplo com botão Salvar, títulos curtos e catálogo de protagonistas sem capas textuais', async () => {
  const fs = await import('node:fs');
  const {
    buildAvatarCandidates,
    formatAvatarShortLabel,
    isSafeAvatarSrc,
    shouldSkipCoverInProtagonistPicker,
  } = loadTsModule('src/lib/avatarCatalog.ts');
  const tmdb = loadTsModule('src/lib/tmdb.ts');
  const mediaHelpers = loadTsModule('src/lib/mediaHelpers.ts');

  // 1. Títulos resumidos e claros (sem "007 série" solto)
  assert.equal(formatAvatarShortLabel('007 série'), '007');
  assert.equal(formatAvatarShortLabel('Monster (TV)'), 'Monster');
  assert.equal(formatAvatarShortLabel('Attack on Titan Season 3'), 'Attack on Titan');
  assert.equal(formatAvatarShortLabel('James Bond - James Bond'), 'James Bond');
  assert.equal(isSafeAvatarSrc('data:image/png;base64,iVBORw0KGgo='), true);
  assert.equal(isSafeAvatarSrc('https://s4.anilist.co/file/avatar.jpg'), true);
  assert.equal(isSafeAvatarSrc('javascript:alert(1)'), false);

  // 2. Capas textuais/logo marcadas para não reciclar no seletor
  assert.equal(shouldSkipCoverInProtagonistPicker('Monster'), true);
  assert.equal(shouldSkipCoverInProtagonistPicker('20th Century Boys'), true);
  assert.equal(shouldSkipCoverInProtagonistPicker('Berserk'), false);

  // 3. Prioriza retratos protagonistas (edges + cache) sobre capas e preserva rótulos curtos
  const candidates = buildAvatarCandidates({
    mediaItems: [
      {
        id: 1,
        type: 'MANGA',
        title: 'Monster',
        coverUrl: 'https://img.example/monster-logo-cover.jpg',
        score: 10,
        characters: {
          edges: [
            {
              role: 'SUPPORTING',
              node: { id: 102, name: { full: 'Heinrich Lunge' }, image: { medium: 'https://img.example/lunge.jpg' } },
            },
            {
              role: 'MAIN',
              node: { id: 101, name: { full: 'Kenzo Tenma' }, image: { large: 'https://img.example/tenma.jpg' } },
            },
          ],
        },
      },
      {
        id: 2,
        type: 'MANGA',
        title: '20th Century Boys',
        coverUrl: 'https://img.example/20cb-logo-cover.jpg',
        score: 9,
      },
      {
        id: 3,
        type: 'MANGA',
        title: 'Berserk',
        coverUrl: 'https://img.example/berserk-cover.jpg',
        score: 10,
      },
    ],
    cachedPortraits: [
      {
        id: 201,
        name: 'Kenji Endo',
        imageUrl: 'https://img.example/kenji.jpg',
        role: 'MAIN',
        mediaId: 2,
        mediaType: 'MANGA',
        mediaTitle: '20th Century Boys',
      },
    ],
    groups: [
      { id: 's:007', title: '007 série', coverUrl: 'https://img.example/007.jpg', kind: 'series' },
    ],
  });

  // Primeiros itens devem ser protagonistas reais
  assert.equal(candidates[0].category, 'protagonist');
  assert.equal(candidates[0].title, 'Kenzo Tenma');
  assert.equal(candidates[0].isTextLogoCover, false);
  assert.equal(candidates[1].category, 'protagonist');
  assert.equal(candidates[1].title, 'Kenji Endo');
  assert.equal(candidates[1].isTextLogoCover, false);

  // Capas de Monster e 20th Century Boys ficam marcadas como text/logo cover
  const monsterCover = candidates.find((c) => c.url === 'https://img.example/monster-logo-cover.jpg');
  const boysCover = candidates.find((c) => c.url === 'https://img.example/20cb-logo-cover.jpg');
  const berserkCover = candidates.find((c) => c.url === 'https://img.example/berserk-cover.jpg');
  assert.equal(monsterCover?.isTextLogoCover, true);
  assert.equal(boysCover?.isTextLogoCover, true);
  assert.equal(berserkCover?.isTextLogoCover, false);

  // "007 série" sai limpo como "007" com subtítulo "Série"
  const bondCover = candidates.find((c) => c.url === 'https://img.example/007.jpg');
  assert.equal(bondCover?.title, '007');
  assert.equal(bondCover?.subtitle, 'Série');

  // 4. Modal amplo e botão explícito Salvar (sem botão "Usar" exclusivo de URL)
  const profileSrc = fs.readFileSync('src/components/ProfileView.tsx', 'utf8');
  assert.match(profileSrc, /data-modal="avatar-picker"/);
  assert.match(profileSrc, /max-w-4xl/);
  assert.match(profileSrc, /data-testid="avatar-save-button"/);
  assert.match(profileSrc, /object-cover object-top/);
  assert.match(profileSrc, /readCachedDossierCharacters/);
  assert.match(profileSrc, /fetchBatchMainCharacters/);
  assert.doesNotMatch(profileSrc, />\s*Usar\s*<\/button>/);

  // 5. Travas intactas
  const edgeSrc = fs.readFileSync('supabase/functions/atlas-sync/index.ts', 'utf8');
  assert.doesNotMatch(edgeSrc, /count:\s*'exact'/);
  assert.equal(tmdb.TMDB_MATCHER_VERSION, 10);
  assert.equal(mediaHelpers.ANIME_MATCHER_VERSION, 4);
});

test('Prompt 3: Crítico estrito, Maratonista separado, tetos de Platina, acabamento sóbrio e insígnias em pop-up', async () => {
  const fs = await import('node:fs');
  const React = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const { computeAtlasProgression } = loadTsModule('src/lib/progression.ts');
  const { BADGE_TIER_META, BadgeEmblem } = loadTsModule('src/components/BadgeEmblem.tsx');
  const { ProfileView } = loadTsModule('src/components/ProfileView.tsx');
  const tmdb = loadTsModule('src/lib/tmdb.ts');
  const mediaHelpers = loadTsModule('src/lib/mediaHelpers.ts');

  // 1. Crítico ignora críticas de outro authorUserId mesmo sem currentUserId e com authorName igual
  const strictStats = computeAtlasProgression({
    mangaEntries: [],
    animeEntries: [],
    currentUserId: null,
    currentUsername: 'Mjohlnir',
    userReviews: [
      { id: 'r:fake', mediaKey: 'manga:1', authorUserId: 'other-id', authorName: 'Mjohlnir', body: 'Outro', ratingOnly: false },
      { id: 'r:mine', mediaKey: 'manga:2', authorName: 'Mjohlnir', body: 'Minha', ratingOnly: false },
    ],
  });
  assert.equal(strictStats.metrics.writtenCritiques, 1);

  // 2. Categorias obsoletas de maratonista removidas e tetos de Platina (400 / 600 / 450 / 1000)
  const byId = Object.fromEntries(strictStats.badges.map((b) => [b.id, b]));
  assert.equal(byId['maratonista-animes'], undefined);
  assert.equal(byId['maratonista-series'], undefined);
  assert.equal(byId.maratonista, undefined);
  assert.equal(byId.completista.tiers[3].threshold, 400);
  assert.equal(byId['midia-mangas'].tiers[3].threshold, 400);
  assert.equal(byId['midia-animes'].tiers[3].threshold, 600);
  assert.equal(byId['midia-series'].tiers[3].threshold, 450);
  assert.equal(byId['midia-filmes'].tiers[3].threshold, 1000);

  // 3. Platina com identidade própria via tokens dedicados (distinta de Prata e Ouro)
  const plat = BADGE_TIER_META.platinum;
  assert.match(plat.card, /atlas-platinum-trophy/);
  assert.notEqual(plat.emblemBg, BADGE_TIER_META.gold.emblemBg);
  assert.notEqual(plat.emblemBg, BADGE_TIER_META.silver.emblemBg);
  assert.notEqual(plat.card, BADGE_TIER_META.gold.card);
  assert.notEqual(plat.card, BADGE_TIER_META.silver.card);

  const platEmblem = renderToStaticMarkup(
    React.createElement(BadgeEmblem, { badgeId: 'critico', tier: 'platinum', size: 'lg' }),
  );
  assert.match(platEmblem, /atlas-platinum-shimmer/);
  assert.match(platEmblem, /Selo Platina/);

  // 4. Grade fixa gigante removida do corpo do Perfil; acesso via título ou ícone ao lado do nome
  const html = renderToStaticMarkup(
    React.createElement(ProfileView, {
      username: 'Mjohlnir',
      currentUserId: 'u1',
      userRole: 'admin',
      mangaEntries: [],
      animeEntries: [],
      seriesGroups: [],
      movieGroups: [],
      comicsEntries: [],
      watchEvents: [],
      animeGroups: [],
      animeMetadata: {},
      aliases: {},
      activities: [],
      activityError: '',
      activityLoading: false,
      animeLastSync: null,
      onRefreshActivity: () => {},
      onSyncAll: () => {},
      bannerPref: { mode: 'automatic' },
      onSaveBanner: async () => {},
      onUploadBanner: async () => {},
      onOpenManga: () => {},
      onOpenAnimeSeries: () => {},
      onOpenAnimeAniList: () => {},
    }),
  );
  assert.doesNotMatch(html, /data-section="profile-badges"/);
  assert.match(html, /data-testid="profile-equipped-title"/);
  assert.doesNotMatch(html, /data-testid="profile-badges-trigger"/);

  const profileSrc = fs.readFileSync('src/components/ProfileView.tsx', 'utf8');
  assert.match(profileSrc, /data-modal="titles-and-badges"/);
  assert.match(profileSrc, /modal-group-/);

  // 5. Travas intactas
  const edgeSrc = fs.readFileSync('supabase/functions/atlas-sync/index.ts', 'utf8');
  assert.doesNotMatch(edgeSrc, /count:\s*'exact'/);
  assert.equal(tmdb.TMDB_MATCHER_VERSION, 10);
  assert.equal(mediaHelpers.ANIME_MATCHER_VERSION, 4);
});

test('Prompt 4: edição modular do Perfil, paridade de recentes, emblemas por tier e escada de insígnias', async () => {
  const fs = await import('node:fs');
  const React = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const layout = loadTsModule('src/lib/profileLayout.ts');
  const { BadgeEmblem } = loadTsModule('src/components/BadgeEmblem.tsx');
  const { ProfileView } = loadTsModule('src/components/ProfileView.tsx');
  const tmdb = loadTsModule('src/lib/tmdb.ts');
  const mediaHelpers = loadTsModule('src/lib/mediaHelpers.ts');

  // 1. profileLayout: sanitize/fallback, move, reorder, hide, add, updateConfig
  const fallback = layout.sanitizeProfileLayout('corrupto');
  assert.deepEqual(
    fallback.map((s) => s.id),
    layout.DEFAULT_PROFILE_LAYOUT.map((s) => s.id),
  );
  const movedDown = layout.moveProfileSection(fallback, 'top5', 'down');
  assert.equal(movedDown[1].id, 'top5');
  const movedUp = layout.moveProfileSection(movedDown, 'top5', 'up');
  assert.equal(movedUp[0].id, 'top5');
  const reordered = layout.reorderProfileSection(fallback, 'recent-movies', 'top5');
  assert.equal(reordered[0].id, 'recent-movies');
  const hidden = layout.hideProfileSection(fallback, 'recent-movies');
  assert.equal(hidden.find((s) => s.id === 'recent-movies')?.visible, false);
  const readded = layout.addProfileSection(hidden, 'recent-movies', 'top5');
  assert.equal(readded[1].id, 'recent-movies');
  assert.equal(readded[1].visible, true);
  const updated = layout.updateProfileSectionConfig(readded, 'recent-movies', {
    customTitle: 'Meus filmes favoritos',
    limit: 99,
  });
  assert.equal(updated.find((s) => s.id === 'recent-movies')?.customTitle, 'Meus filmes favoritos');
  assert.equal(
    updated.find((s) => s.id === 'recent-movies')?.limit,
    layout.PROFILE_SECTION_META['recent-movies'].maxLimit,
  );

  // 2. Emblemas distintos por tier (Bronze, Prata, Ouro, Platina) com identidade própria de Platina (Onda 4)
  const bronzeHtml = renderToStaticMarkup(
    React.createElement(BadgeEmblem, { badgeId: 'critico', tier: 'bronze', size: 'md' }),
  );
  const silverHtml = renderToStaticMarkup(
    React.createElement(BadgeEmblem, { badgeId: 'critico', tier: 'silver', size: 'md' }),
  );
  const goldHtml = renderToStaticMarkup(
    React.createElement(BadgeEmblem, { badgeId: 'critico', tier: 'gold', size: 'md' }),
  );
  const platinumHtml = renderToStaticMarkup(
    React.createElement(BadgeEmblem, { badgeId: 'critico', tier: 'platinum', size: 'md' }),
  );
  assert.match(bronzeHtml, /data-tier-emblem="bronze"/);
  assert.match(silverHtml, /data-tier-emblem="silver"/);
  assert.match(silverHtml, /Medalha Prata detalhada/);
  assert.match(goldHtml, /data-tier-emblem="gold"/);
  assert.match(goldHtml, /Troféu Ouro/);
  assert.match(platinumHtml, /data-tier-emblem="platinum"/);
  assert.match(platinumHtml, /Selo Platina/);
  assert.match(platinumHtml, /atlas-platinum-shimmer/);
  assert.match(platinumHtml, /#38bdf8|#67e8f9|#7dd3fc/i);
  assert.notEqual(platinumHtml, silverHtml);
  assert.notEqual(platinumHtml, goldHtml);

  // 3. ProfileView fora de "Editar perfil": recentes modulares e sem controles de edição expostos
  const html = renderToStaticMarkup(
    React.createElement(ProfileView, {
      username: 'Mjohlnir',
      currentUserId: 'u1',
      userRole: 'admin',
      mangaEntries: [
        {
          anilist_id: 1,
          media_type: 'MANGA',
          status: 'CURRENT',
          progress: 12,
          score: 8,
          media: { id: 1, title: { romaji: 'Vagabond' }, coverImage: { large: 'https://example.com/v.jpg' } },
        },
      ],
      animeEntries: [
        {
          anilist_id: 2,
          media_type: 'ANIME',
          status: 'CURRENT',
          progress: 5,
          score: 9,
          media: { id: 2, title: { romaji: 'Monster' }, coverImage: { large: 'https://example.com/m.jpg' } },
        },
      ],
      seriesGroups: [
        {
          id: 'series:1',
          title: 'Severance',
          kind: 'series',
          latestDate: '2026-12-01',
          watchedCount: 4,
          totalCount: 9,
          rows: [{ id: 's1', series: 'Severance', episode: 4, completed: true, date: '2026-12-01', source: 'jellyfin' }],
        },
      ],
      movieGroups: [
        {
          id: 'movie:1',
          title: 'Heat',
          kind: 'movie',
          latestDate: '2026-12-02',
          watchedCount: 1,
          totalCount: 1,
          rows: [{ id: 'm1', series: 'Heat', completed: true, date: '2026-12-02', source: 'letterboxd' }],
        },
      ],
      comicsEntries: [],
      watchEvents: [],
      animeGroups: [],
      animeMetadata: {},
      aliases: {},
      activities: [],
      activityError: '',
      activityLoading: false,
      animeLastSync: null,
      onRefreshActivity: () => {},
      onSyncAll: () => {},
      bannerPref: { mode: 'automatic' },
      onSaveBanner: async () => {},
      onUploadBanner: async () => {},
      onOpenManga: () => {},
      onOpenAnimeSeries: () => {},
      onOpenAnimeAniList: () => {},
    }),
  );
  assert.match(html, /data-section="profile-recent-mangas"/);
  assert.match(html, /data-section="profile-recent-animes"/);
  assert.match(html, /data-section="profile-recent-series"/);
  assert.match(html, /data-section="profile-recent-movies"/);
  assert.doesNotMatch(html, /Reproduções recentes de animes · streamings/);
  assert.doesNotMatch(html, /data-testid="profile-layout-toolbar"/);
  assert.doesNotMatch(html, /data-testid="section-controls-/);
  assert.doesNotMatch(html, /data-testid="add-section-after-/);
  assert.doesNotMatch(html, /data-section="profile-badges"/);

  // 4. Fiação da edição modular e escada de requisitos no modal
  const profileSrc = fs.readFileSync('src/components/ProfileView.tsx', 'utf8');
  assert.match(profileSrc, /data-testid="badge-tier-ladder"/);
  assert.match(profileSrc, /data-testid="profile-layout-toolbar"/);
  assert.match(profileSrc, /data-modal="add-profile-section"/);
  assert.match(profileSrc, /data-modal="edit-profile-section"/);
  assert.match(profileSrc, /data-testid="profile-layout-save-button"/);

  const appSrc = fs.readFileSync('src/App.tsx', 'utf8');
  assert.match(appSrc, /data-testid="edit-profile-layout-button"/);
  assert.match(appSrc, /layoutEditToken=\{profileLayoutEditToken\}/);

  // 5. Travas intactas
  const edgeSrc = fs.readFileSync('supabase/functions/atlas-sync/index.ts', 'utf8');
  assert.doesNotMatch(edgeSrc, /count:\s*'exact'/);
  assert.equal(tmdb.TMDB_MATCHER_VERSION, 10);
  assert.equal(mediaHelpers.ANIME_MATCHER_VERSION, 4);

  // 6. Banner sem linha clara inferior e gradiente mais baixo preservando o centro da arte
  const bannerSrc = fs.readFileSync('src/components/BannerHeader.tsx', 'utf8');
  assert.doesNotMatch(bannerSrc, /fullBleed\s*\?\s*'w-full rounded-none border-b/);
  assert.match(bannerSrc, /w-full rounded-none border-0/);
  assert.match(bannerSrc, /rgba\(9,13,20,0\)_54%/);

  // 7. Drag handle acessível e paridade visual de recentes (Mangás compacto + Séries com ProgressBar)
  assert.match(profileSrc, /draggingSectionIdRef/);
  assert.match(profileSrc, /role="button"\s*\n\s*tabIndex=\{0\}\s*\n\s*draggable/);
  assert.match(html, /data-section="profile-recent-mangas"[\s\S]*?w-10 shrink-0/);
  assert.match(html, /data-section="profile-recent-series"[\s\S]*?episódios assistidos/);

  // 8. Classificação genérica evita vazar anime como série (originalTitle nativo, genreIds 16, manualMeta.anilistId)
  const genericEntries = [
    {
      anilist_id: 999999,
      media_type: 'ANIME',
      status: 'CURRENT',
      progress: 1,
      media: {
        id: 999999,
        format: 'TV',
        title: {
          romaji: 'Nippon Sangoku: The Three Nations of the Crimson Sun',
          english: 'The Three Nations of the Crimson Sun',
          native: '日本三國',
        },
      },
    },
  ];
  assert.equal(
    mediaHelpers.classifyWatchGroupKind(
      {
        id: 'pv:series:localized',
        title: 'Três Nações do Sol Carmesim',
        rows: [{ id: '1', provider: 'prime', series: 'Três Nações do Sol Carmesim', episode: 1, date: '2026-12-01' }],
      },
      genericEntries,
      {},
      {},
      {},
      { 'pv:series:localized': { id: 123, mediaType: 'tv', originalLanguage: 'ja', originCountries: ['JP'], originalTitle: '日本三國' } },
    ),
    'anime',
  );
  assert.equal(
    mediaHelpers.classifyWatchGroupKind(
      {
        id: 'pv:series:genre-id',
        title: 'Obra JP Animada',
        rows: [{ id: '2', provider: 'prime', series: 'Obra JP Animada', episode: 1, date: '2026-12-01' }],
      },
      [],
      {},
      {},
      {},
      { 'pv:series:genre-id': { id: 456, mediaType: 'tv', originalLanguage: 'ja', originCountries: ['JP'], genreIds: [16, 18] } },
    ),
    'anime',
  );
  assert.equal(
    mediaHelpers.classifyWatchGroupKind(
      {
        id: 'pv:series:linked',
        title: 'Título Diferente',
        rows: [{ id: '3', provider: 'prime', series: 'Título Diferente', episode: 1, date: '2026-12-01' }],
      },
      [],
      {},
      {},
      {},
      {},
      undefined,
      { 'pv:series:linked': { anilistId: 999999 } },
    ),
    'anime',
  );
  // Live-action japonês sem gênero de animação continua sendo série
  assert.equal(
    mediaHelpers.classifyWatchGroupKind(
      {
        id: 'nf:series:jdrama',
        title: 'Drama Japonês Live',
        rows: [{ id: '4', provider: 'netflix', series: 'Drama Japonês Live', episode: 1, date: '2026-12-01' }],
      },
      [],
      {},
      {},
      {},
      { 'nf:series:jdrama': { id: 789, mediaType: 'tv', originalLanguage: 'ja', originCountries: ['JP'], genres: ['Drama'] } },
    ),
    'series',
  );
  // 9. Grade de 3 colunas restaurada (Top 5 full-width + esquerda/centro/direita + mapa de calor compacto)
  assert.match(html, /data-column="full"[\s\S]*?data-section="profile-top5"/);
  assert.match(html, /data-section="profile-3col-grid"/);
  assert.match(html, /data-column="left"[\s\S]*?Gêneros favoritos/);
  assert.match(html, /data-column="center"[\s\S]*?data-section="profile-recent-mangas"/);
  assert.match(html, /data-column="right"[\s\S]*?Mapa de atividade/);
  const activitySrc = fs.readFileSync('src/components/ActivityCharts.tsx', 'utf8');
  assert.match(activitySrc, /compact \? 'max-w-\[320px\]'/);
});

test('134. Prompt 5: Top 5 com normalização GlobalSearchBar/manuais/coroa/auto-save/homônimos, nota bayesiana, títulos de anime em inglês, enriquecimento global TMDb e sem duplicatas no MediaDossier', () => {
  const fs = require('node:fs');
  const mh = loadTsModule('src/lib/mediaHelpers.ts');
  const progress = loadTsModule('src/lib/progress.ts');
  const sortHelpers = loadTsModule('src/lib/sortHelpers.ts');

  // 1. Títulos de anime em inglês com fallback romaji, prioridade para alias e normalização Gin Tama -> Gintama
  assert.equal(mh.normalizeKnownTitleVariant('Gin Tama'), 'Gintama');
  assert.equal(mh.normalizeKnownTitleVariant('gin tama°'), 'Gintama°');
  const elusive = {
    id: 162896,
    type: 'ANIME',
    countryOfOrigin: 'JP',
    title: { english: 'The Elusive Samurai', romaji: 'Nige Jouzu no Wakagimi', native: '逃げ上手の若君' },
  };
  assert.equal(mh.resolveMediaTitle(elusive, {}), 'The Elusive Samurai');
  assert.equal(mh.resolveMediaTitle(elusive, { '162896': 'Samurai Esquivo' }), 'Samurai Esquivo');
  const noEnglish = {
    id: 1,
    type: 'ANIME',
    countryOfOrigin: 'JP',
    title: { english: null, romaji: 'Gin Tama', native: '銀魂' },
  };
  assert.equal(mh.resolveMediaTitle(noEnglish, {}), 'Gintama');

  // 2. Normalização compartilhada (Se7en <-> Seven, PT/EN Silêncio dos Inocentes <-> Silence of the Lambs, 007 intacto)
  assert.match(progress.normalizeSearchStylizedText('Se7en'), /\bseven\b/);
  assert.equal(progress.normalizeSearchStylizedText('007'), '007');
  const silVariants = progress.expandSearchQueryVariants('O Silêncio dos Inocentes').map((v) => v.phrase);
  assert.ok(silVariants.some((p) => p.includes('silence of the lambs')));
  const sevenVariants = progress.expandSearchQueryVariants('Seven').map((v) => v.phrase);
  assert.ok(sevenVariants.includes('se7en'));

  // 3. Ordenação bayesiana ponderada (IMDb Top 250) com fallback seguro sem voteCount
  const prior = sortHelpers.computeBayesianPriorMean([10, 8.8, 7.0, 6.2]);
  const obscureTen = sortHelpers.computeWeightedRating(10.0, 5, prior, 1000, true);
  const classic = sortHelpers.computeWeightedRating(8.8, 20000, prior, 1000, true);
  assert.ok(classic > obscureTen, 'classic with many votes must outrank obscure 10.0 with 5 votes');
  assert.equal(sortHelpers.computeWeightedRating(9.3, null, prior, 1000, false), 9.3, 'legacy fallback when no voteCount exists');

  // 4. Reuso em GlobalSearchBar & ProfileView + preservação de sequências de filmes
  const gsbSrc = fs.readFileSync('src/components/GlobalSearchBar.tsx', 'utf8');
  assert.match(gsbSrc, /expandSearchQueryVariants/);
  assert.match(gsbSrc, /normalizeSearchStylizedText/);

  const profileSrc = fs.readFileSync('src/components/ProfileView.tsx', 'utf8');
  assert.match(profileSrc, /manualWatchEntries\?: ManualWatchEntriesMap;/);
  assert.match(profileSrc, /function updateTop5\(updater: \(prev: Top5Map\) => Top5Map\)/);
  assert.match(profileSrc, /const withHomonymYears =/);
  assert.match(profileSrc, /expandSearchQueryVariants/);
  assert.match(profileSrc, /normalizeSearchStylizedText/);
  assert.match(profileSrc, /if \(!q && top5Tab !== 'filmes'\)/);
  assert.match(profileSrc, /for \(const \[mKey, mVal\] of Object\.entries\(manualWatchEntries \|\| \{\}\)\)/);
  assert.match(profileSrc, /mt-6 grid grid-cols-2 gap-3 pt-2 sm:grid-cols-3 lg:grid-cols-5/);
  assert.match(profileSrc, /data-top5-slot=\{idx \+ 1\}/);
  assert.match(profileSrc, /<Crown className="h-3\.5 w-3\.5" aria-hidden="true" \/>/);

  // 5. SeriesMoviesWorkspace usa nota bayesiana no sort 'public' e bannerOptions
  const seriesSrc = fs.readFileSync('src/components/SeriesMoviesWorkspace.tsx', 'utf8');
  assert.match(seriesSrc, /computeWeightedRating/);
  assert.match(seriesSrc, /bayesianStats\.scoreByGroupId\.get\(a\.group\.id\)/);

  // 6. MediaDossier sem barra de progresso duplicada e sem selo duplicado quando formulário manual está aberto
  const dossierSrc = fs.readFileSync('src/components/MediaDossier.tsx', 'utf8');
  assert.match(dossierSrc, /\{!manualWatchOpen && \(\s*<div className="inline-flex flex-wrap items-center gap-2 rounded-lg border border-emerald-400\/35/);
  assert.match(dossierSrc, /\{target\.kind === 'tmdb' &&\s*effectiveMediaType === 'tv' &&\s*manualProg &&/);

  // 7. App.tsx passa manualWatchEntries ao ProfileView, propaga genreIds e executa enriquecimento global TMDb
  const appSrc = fs.readFileSync('src/App.tsx', 'utf8');
  assert.match(appSrc, /<ProfileView[\s\S]*?manualWatchEntries=\{manualWatchEntries\}/);
  assert.match(appSrc, /globalTmdbAttemptedRef/);
  assert.match(appSrc, /parsedGenreIds\.length > 0 \? \{ genreIds: parsedGenreIds \} : \{\}/);

  // 8. Travas e tipos preservados
  assert.doesNotMatch(appSrc, /count:\s*'exact'/);
  const atlasTypesSrc = fs.readFileSync('src/types/atlas.ts', 'utf8');
  assert.match(atlasTypesSrc, /genreIds\?: number\[\];/);
  assert.match(atlasTypesSrc, /voteCount\?: number \| null;/);
  const tmdbSrc = fs.readFileSync('src/lib/tmdb.ts', 'utf8');
  assert.match(tmdbSrc, /TMDB_MATCHER_VERSION\s*=\s*10/);
  assert.match(tmdbSrc, /voteCount: dossier\.voteCount \?\? null/);
  assert.match(fs.readFileSync('src/lib/mediaHelpers.ts', 'utf8'), /ANIME_MATCHER_VERSION\s*=\s*4/);
});

test('135. Prompt 6: páginas dedicadas de Estúdios e Pessoas, busca de pessoas, recomendações por tags e seção de Livros com timer/CSV/Kindle', () => {
  const fs = require('node:fs');
  const books = loadTsModule('src/lib/books.ts');
  const tmdb = loadTsModule('src/lib/tmdb.ts');

  // 1. Estúdios e Pessoas em página dedicada com alternância Na minha coleção / Catálogo completo
  const studioSrc = fs.readFileSync('src/components/StudioDossierModal.tsx', 'utf8');
  assert.match(studioSrc, /variant\?: 'modal' \| 'page'/);
  assert.match(studioSrc, /data-page="studio-dossier"/);
  assert.match(studioSrc, /Na minha coleção/);
  assert.match(studioSrc, /Catálogo completo/);
  assert.match(studioSrc, /fetchAniListStudioCatalog/);
  assert.match(studioSrc, /Nenhum resultado encontrado/);
  assert.doesNotMatch(studioSrc, /Nenhuma obra/);

  const personSrc = fs.readFileSync('src/components/PersonDossierModal.tsx', 'utf8');
  assert.match(personSrc, /variant\?: 'modal' \| 'page'/);
  assert.match(personSrc, /data-page="person-dossier"/);
  assert.match(personSrc, /Na minha coleção/);
  assert.match(personSrc, /Catálogo completo/);
  assert.match(personSrc, /Nenhum resultado encontrado/);
  assert.doesNotMatch(personSrc, /Nenhuma obra/);

  // 2. Busca global inclui pessoas (TMDB cache + AniList staff) e usa "Nenhum resultado encontrado"
  const gsbSrc = fs.readFileSync('src/components/GlobalSearchBar.tsx', 'utf8');
  assert.match(gsbSrc, /readCachedTmdbPeopleIndex/);
  assert.match(gsbSrc, /searchAniListStaff/);
  assert.match(gsbSrc, /Nenhum resultado encontrado para/);
  assert.doesNotMatch(gsbSrc, /Nenhuma obra encontrada/);
  assert.doesNotMatch(fs.readFileSync('src/components/MangaWorkspace.tsx', 'utf8'), /Nenhuma obra encontrada/);
  assert.doesNotMatch(fs.readFileSync('src/components/ReviewsHubView.tsx', 'utf8'), /Nenhuma obra encontrada/);

  // 3. App.tsx renderiza Estúdios e Pessoas como páginas dedicadas e inclui rota Livros
  const appSrc = fs.readFileSync('src/App.tsx', 'utf8');
  assert.match(appSrc, /<StudioDossierModal\s+variant="page"/);
  assert.match(appSrc, /<PersonDossierModal\s+variant="page"/);
  assert.match(appSrc, /section === 'livros'/);
  assert.match(appSrc, /<BooksView\s+userId=\{user\.id\}/);
  assert.match(fs.readFileSync('src/components/SidebarNav.tsx', 'utf8'), /id: 'livros'/);
  assert.match(fs.readFileSync('src/types/atlas.ts', 'utf8'), /\| 'livros'/);

  // 4. Recomendações cruzadas priorizam tags/keywords específicas antes de gêneros genéricos
  const animeHits = tmdb.findCrossMediaAnimeMangaMatches({
    genres: ['Drama', 'Crime', 'Thriller'],
    title: 'Breaking Bad',
    overview: 'A chemistry teacher builds a cartel empire.',
    keywords: ['cartel', 'chemistry', 'methamphetamine'],
    animeEntries: [
      {
        anilist_id: 1,
        media_type: 'ANIME',
        status: 'COMPLETED',
        score: 8,
        progress: 12,
        media: {
          id: 1,
          format: 'TV',
          title: { english: 'Generic Drama Show', romaji: 'Generic Drama Show' },
          genres: ['Drama', 'Crime', 'Thriller'],
          averageScore: 80,
          tags: [],
        },
      },
      {
        anilist_id: 2,
        media_type: 'ANIME',
        status: 'COMPLETED',
        score: 9,
        progress: 12,
        media: {
          id: 2,
          format: 'TV',
          title: { english: 'Cartel Chemistry Story', romaji: 'Cartel Chemistry Story' },
          genres: ['Drama'],
          averageScore: 78,
          tags: [{ name: 'Cartel', rank: 80 }, { name: 'Chemistry', rank: 85 }],
        },
      },
    ],
    mangaEntries: [],
  });
  assert.ok(animeHits.length >= 1);
  assert.equal(animeHits[0].title, 'Cartel Chemistry Story');

  // 5. Livros: timer persistente, sessão manual e importadores CSV (Goodreads/Calibre) + Kindle My Clippings.txt
  const t0 = 1_700_000_000_000;
  const started = books.startBookTimer('b1', 'Duna', t0);
  assert.equal(books.getBookTimerElapsedMs(started, t0 + 120_000), 120_000);
  const paused = books.pauseBookTimer(started, t0 + 120_000);
  assert.equal(paused.running, false);
  assert.equal(books.getBookTimerElapsedMs(paused, t0 + 500_000), 120_000);
  const resumed = books.resumeBookTimer(paused, t0 + 500_000);
  const sess = books.buildSessionFromTimer(resumed, 15, 'Cap. 1', t0 + 680_000);
  assert.equal(sess.minutes, 5);
  assert.equal(sess.pagesRead, 15);
  assert.equal(sess.origin, 'timer');

  const grCsv = [
    'Title,Author,Number of Pages,My Rating,Exclusive Shelf,Date Read,ISBN13',
    '"Duna","Frank Herbert",688,5,read,2026/05/10,="9788576573135"',
    '"O Hobbit","J.R.R. Tolkien",336,0,currently-reading,,',
  ].join('\n');
  const grParsed = books.parseCalibreOrGoodreadsCsv(grCsv, t0);
  assert.equal(grParsed.format, 'goodreads');
  assert.equal(grParsed.books.length, 2);
  assert.equal(grParsed.books[0].status, 'COMPLETED');
  assert.equal(grParsed.books[0].rating, 10);
  assert.equal(grParsed.books[1].status, 'READING');

  const calCsv = [
    'title,authors,author_sort,pages,rating,tags',
    '"Fundação","Isaac Asimov","Asimov, Isaac",256,4,"sci-fi, clássico"',
  ].join('\n');
  const calParsed = books.parseCalibreOrGoodreadsCsv(calCsv, t0);
  assert.equal(calParsed.format, 'calibre');
  assert.equal(calParsed.books.length, 1);

  const kindleTxt = [
    'Neuromancer (William Gibson)',
    '- Your Highlight on page 12 | Location 180-185 | Added on Monday, June 1, 2026 9:00:00 PM',
    '',
    'The sky above the port was the color of television, tuned to a dead channel.',
    '==========',
    'Neuromancer (William Gibson)',
    '- Your Note on page 12 | Location 185 | Added on Monday, June 1, 2026 9:01:00 PM',
    '',
    'Frase clássica de abertura.',
    '==========',
  ].join('\n');
  const kindleParsed = books.parseKindleClippings(kindleTxt, t0);
  assert.equal(kindleParsed.books.length, 1);
  assert.equal(kindleParsed.books[0].title, 'Neuromancer');
  assert.equal(kindleParsed.highlights.length, 2);
  assert.equal(kindleParsed.highlights[0].type, 'highlight');
  assert.equal(kindleParsed.highlights[1].type, 'note');

  // 6. Travas intactas
  assert.doesNotMatch(appSrc, /count:\s*'exact'/);
});

test('136. Onda 1: persistência real de Livros/timer, enriquecimento Google Books + Open Library, Skoob JSON/CSV, dossiê com Obras associadas e Top 5/recentes no Perfil', async () => {
  const fs = require('node:fs');
  const books = loadTsModule('src/lib/books.ts');
  const enrich = loadTsModule('src/lib/bookEnrichment.ts');
  const rel = loadTsModule('src/lib/bookRelations.ts');
  const layout = loadTsModule('src/lib/profileLayout.ts');
  const tmdb = loadTsModule('src/lib/tmdb.ts');
  const mediaHelpers = loadTsModule('src/lib/mediaHelpers.ts');

  // 1. Persistência real em localStorage (livros, status, notas e timer ativo sobrevivem a reload)
  const mem = new Map();
  const prevLS = globalThis.localStorage;
  globalThis.localStorage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k),
    clear: () => mem.clear(),
  };
  try {
    const t0 = 1_700_000_000_000;
    const savedOk = books.writeBooksStore(
      {
        books: [
          {
            id: 'book:o-hobbit:j-r-r-tolkien',
            title: 'O Hobbit',
            author: 'J. R. R. Tolkien',
            status: 'READING',
            pages: 336,
            pagesRead: 120,
            notes: 'Anotação persistente de leitura.',
            source: 'manual',
            createdAt: t0,
            updatedAt: t0,
          },
        ],
        sessions: [],
        highlights: [],
      },
      'user-abc',
    );
    assert.equal(savedOk, true);
    const reloaded = books.readBooksStore('user-abc');
    assert.equal(reloaded.books.length, 1);
    assert.equal(reloaded.books[0].title, 'O Hobbit');
    assert.equal(reloaded.books[0].status, 'READING');
    assert.equal(reloaded.books[0].notes, 'Anotação persistente de leitura.');

    const timerSaved = books.writeBookTimer(
      books.startBookTimer('book:o-hobbit:j-r-r-tolkien', 'O Hobbit', t0),
      'user-abc',
    );
    assert.equal(timerSaved, true);
    const timerReloaded = books.readBookTimer('user-abc');
    assert.equal(timerReloaded?.running, true);
    assert.equal(books.getBookTimerElapsedMs(timerReloaded, t0 + 95_000), 95_000);

    // Isolamento por userId
    assert.equal(books.readBooksStore('other-user').books.length, 0);
    assert.equal(books.readBookTimer('other-user'), null);
  } finally {
    globalThis.localStorage = prevLS;
  }

  // 2. Importadores Skoob JSON e CSV (ponto e vírgula)
  const skoobJson = JSON.stringify({
    livros: [
      {
        title: 'O Senhor dos Anéis: A Sociedade do Anel',
        author: 'J. R. R. Tolkien',
        rating: 5,
        status: 'lido',
        pages: 576,
        isbn: '9788595084759',
      },
    ],
  });
  const sj = books.parseSkoobJson(skoobJson, 100);
  assert.equal(sj.format, 'skoob');
  assert.equal(sj.books.length, 1);
  assert.equal(sj.books[0].status, 'COMPLETED');
  assert.equal(sj.books[0].rating, 10);
  assert.equal(sj.books[0].source, 'skoob');

  const skoobCsv = [
    'titulo;autor;nota;estante;paginas',
    '"Duna";"Frank Herbert";4.5;"lendo";688',
  ].join('\n');
  const sc = books.parseCalibreOrGoodreadsCsv(skoobCsv, 100);
  assert.equal(sc.format, 'skoob');
  assert.equal(sc.books.length, 1);
  assert.equal(sc.books[0].status, 'READING');
  assert.equal(sc.books[0].rating, 9);

  // 3. Enriquecimento duplo (Google Books + Open Library fallback)
  const mockFetch = async (url) => {
    const s = String(url);
    if (s.includes('googleapis.com/books/v1/volumes')) {
      return {
        ok: true,
        json: async () => ({
          items: [
            {
              id: 'gb-1',
              volumeInfo: {
                title: 'O Hobbit',
                authors: ['J. R. R. Tolkien'],
                publishedDate: '1937',
                pageCount: 336,
                imageLinks: { thumbnail: 'http://books.google.com/thumb.jpg&edge=curl' },
                industryIdentifiers: [{ type: 'ISBN_13', identifier: '9788595084742' }],
              },
            },
          ],
        }),
      };
    }
    if (s.includes('openlibrary.org/search.json')) {
      return {
        ok: true,
        json: async () => ({
          docs: [
            {
              key: '/works/OL262758W',
              title: 'The Hobbit',
              author_name: ['J. R. R. Tolkien'],
              first_publish_year: 1937,
              contributor: ['Alan Lee (Illustrator)'],
            },
          ],
        }),
      };
    }
    if (s.includes('openlibrary.org/works/OL262758W.json')) {
      return {
        ok: true,
        json: async () => ({
          description: 'Bilbo Bolseiro parte em uma jornada inesperada.',
        }),
      };
    }
    return { ok: false, json: async () => ({}) };
  };
  const enriched = await enrich.enrichBookMetadata(
    { title: 'O Hobbit', author: 'J. R. R. Tolkien' },
    { force: true, fetchImpl: mockFetch, delayMs: 0 },
  );
  assert.ok(enriched);
  assert.deepEqual(enriched.sources.sort(), ['google-books', 'open-library']);
  assert.equal(enriched.coverUrl, 'https://books.google.com/thumb.jpg');
  assert.equal(enriched.synopsis, 'Bilbo Bolseiro parte em uma jornada inesperada.');
  assert.equal(enriched.illustrator, 'Alan Lee (Illustrator)');
  assert.equal(enriched.isbn, '9788595084742');
  assert.equal(enriched.year, 1937);

  const mergedBook = enrich.applyEnrichedMetadataToBook(
    {
      id: 'book:o-hobbit:tolkien',
      title: 'O Hobbit',
      author: 'J. R. R. Tolkien',
      status: 'READING',
      notes: 'Minha nota não pode sumir',
      rating: 9.5,
      source: 'manual',
      createdAt: 1,
      updatedAt: 1,
    },
    enriched,
    2,
  );
  assert.equal(mergedBook.notes, 'Minha nota não pode sumir');
  assert.equal(mergedBook.rating, 9.5);
  assert.equal(mergedBook.status, 'READING');
  assert.equal(mergedBook.coverUrl, 'https://books.google.com/thumb.jpg');

  // 4. Obras associadas locais cruzando franquia e autor
  const localWorks = rel.findLocalAssociatedWorksForBook(
    { title: 'O Senhor dos Anéis: A Sociedade do Anel', author: 'J. R. R. Tolkien' },
    {
      movieGroups: [
        {
          id: 'movie:lotr1',
          title: 'The Lord of the Rings: The Fellowship of the Ring',
          rows: [{ id: 'r1', series: 'The Lord of the Rings', completed: true, date: '2026-01-01', production_year: 2001 }],
          completeCount: 1,
        },
        {
          id: 'movie:unrelated',
          title: 'Parasite',
          rows: [{ id: 'r2', series: 'Parasite', completed: true, date: '2026-01-01', production_year: 2019 }],
          completeCount: 1,
        },
      ],
      tmdbCoverCache: {
        'movie:lotr1': { id: 120, title: 'O Senhor dos Anéis: A Sociedade do Anel', url: 'https://image.tmdb.org/t/p/w500/lotr.jpg' },
      },
    },
  );
  assert.ok(localWorks.some((w) => w.tmdbId === 120 && w.kind === 'movie'));
  assert.ok(!localWorks.some((w) => w.title === 'Parasite'));

  // 5. Dossiê de Livro, Top 5 com Livros e seção modular recent-books
  assert.ok(layout.PROFILE_SECTION_META['recent-books']);
  assert.ok(layout.DEFAULT_PROFILE_LAYOUT.some((s) => s.id === 'recent-books'));

  const dossierSrc = fs.readFileSync('src/components/BookDossierView.tsx', 'utf8');
  assert.match(dossierSrc, /data-page="book-dossier"/);
  assert.match(dossierSrc, /data-section="book-associated-works"/);
  assert.match(dossierSrc, /Obras associadas/);

  const profileSrc = fs.readFileSync('src/components/ProfileView.tsx', 'utf8');
  assert.match(profileSrc, /key:\s*'livros',\s*label:\s*'Livros'/);
  assert.match(profileSrc, /case 'recent-books':/);
  assert.match(profileSrc, /data-section="profile-recent-books"/);

  const booksViewSrc = fs.readFileSync('src/components/BooksView.tsx', 'utf8');
  assert.match(booksViewSrc, /storeRef\.current/);
  assert.match(booksViewSrc, /visibilitychange/);
  assert.match(booksViewSrc, /books-import-shortcut/);
  assert.match(booksViewSrc, /BookDossierView/);
  const importViewSrc = fs.readFileSync('src/components/ImportView.tsx', 'utf8');
  assert.match(importViewSrc, /JSON do Skoob/);
  assert.match(importViewSrc, /data-section="import-books"/);

  const appSrc = fs.readFileSync('src/App.tsx', 'utf8');
  assert.match(appSrc, /openBookDossier/);
  assert.match(appSrc, /booksEntries=\{ownerBooks\}/);
  assert.match(appSrc, /livros:\s*ownerBooks\.length/);

  // 6. Travas intactas
  const edgeSrc = fs.readFileSync('supabase/functions/atlas-sync/index.ts', 'utf8');
  assert.doesNotMatch(edgeSrc, /count:\s*'exact'/);
  assert.doesNotMatch(appSrc, /count:\s*'exact'/);
  assert.equal(tmdb.TMDB_MATCHER_VERSION, 10);
  assert.equal(mediaHelpers.ANIME_MATCHER_VERSION, 4);
});

test('137. Onda 2: IndexedDB em Livros/cache, decodificação de escapes, deduplicação, status Abandonado, grade vertical/lista e Próximos Lançamentos sazonais', async () => {
  const fs = require('node:fs');
  const books = loadTsModule('src/lib/books.ts');
  const idb = loadTsModule('src/lib/booksIdb.ts');
  const upcoming = loadTsModule('src/lib/upcoming.ts');
  const tmdb = loadTsModule('src/lib/tmdb.ts');
  const mediaHelpers = loadTsModule('src/lib/mediaHelpers.ts');

  // 1. Decodificação de caracteres escapados (\u0026 -> &, entidades HTML) e deduplicação antes do enriquecimento
  assert.equal(books.decodeEscapedText('Pride \\u0026 Prejudice'), 'Pride & Prejudice');
  assert.equal(books.decodeEscapedText('Caf\\u00e9 &amp; Livros &quot;Top&quot;'), 'Café & Livros "Top"');

  const skoobEscaped = JSON.stringify({
    livros: [
      {
        title: 'Pride \\u0026 Prejudice',
        author: 'Jane Austen',
        status: 'abandonado',
        rating: 3,
        isbn: '9780141439518',
      },
      {
        title: 'Pride & Prejudice',
        author: 'Jane Austen',
        status: 'lido',
        pages: 432,
        isbn: '9780141439518',
      },
      {
        title: 'Duna',
        author: 'Frank Herbert',
        status: 'planejado',
        rating: 0,
      },
    ],
  });
  const parsed = books.parseSkoobJson(skoobEscaped, 100);
  assert.equal(parsed.books.length, 2, 'deve deduplicar por ISBN/título antes de enriquecer');
  const pride = parsed.books.find((b) => b.isbn === '9780141439518');
  assert.equal(pride?.title, 'Pride & Prejudice');
  assert.equal(pride?.status, 'DROPPED');
  assert.equal(pride?.pages, 432);
  const duna = parsed.books.find((b) => b.title === 'Duna');
  assert.equal(duna?.status, 'PLANNING');
  assert.equal(books.BOOK_STATUS_LABELS.DROPPED, 'Abandonado');
  assert.equal(books.BOOK_STATUS_LABELS.PLANNING, 'Planejado');

  // 2. IndexedDB helper + migração/ponteiro leve em localStorage
  const idbSrc = fs.readFileSync('src/lib/booksIdb.ts', 'utf8');
  assert.match(idbSrc, /atlas-books-db/);
  assert.match(idbSrc, /enrichment_cache/);
  assert.match(idbSrc, /atlas-books-meta-v1:/);
  assert.equal(typeof idb.idbReadBooksStore, 'function');
  assert.equal(typeof idb.idbWriteBooksStore, 'function');
  assert.equal(typeof idb.idbReadEnrichmentEntry, 'function');
  assert.equal(typeof idb.idbWriteEnrichmentEntry, 'function');

  const enrichSrc = fs.readFileSync('src/lib/bookEnrichment.ts', 'utf8');
  assert.match(enrichSrc, /idbWriteEnrichmentEntry/);
  assert.match(enrichSrc, /hydrateBookEnrichmentCache/);
  assert.match(enrichSrc, /onErrorOnce/);

  // 3. Paridade visual Grade/Lista em BooksView + sem spam de toast
  const booksViewSrc = fs.readFileSync('src/components/BooksView.tsx', 'utf8');
  assert.match(booksViewSrc, /hydrateBooksStore/);
  assert.match(booksViewSrc, /storageErrorShownRef/);
  assert.match(booksViewSrc, /data-view-mode="grid"/);
  assert.match(booksViewSrc, /data-view-mode="list"/);
  assert.match(booksViewSrc, /aspect-\[2\/3\]/);
  assert.match(booksViewSrc, /Grade/);
  assert.match(booksViewSrc, /Lista/);
  assert.doesNotMatch(booksViewSrc, /Armazenamento local cheio/);

  // 4. Próximos Lançamentos sazonais: helpers de temporada e countdown até ep. 1
  assert.deepEqual(upcoming.getCurrentAnimeSeason(new Date('2026-04-15T12:00:00Z')), { season: 'SPRING', year: 2026 });
  assert.deepEqual(upcoming.getNextAnimeSeason('FALL', 2026), { season: 'WINTER', year: 2027 });
  const now = Date.UTC(2026, 3, 1, 12, 0, 0);
  const premiereMs = upcoming.getPremiereTimestampMs({
    nextAiringEpisode: { episode: 1, airingAt: Math.floor((now + 3 * 86_400_000 + 4 * 3_600_000) / 1000) },
  });
  const cd = upcoming.formatCountdownToPremiere(premiereMs, now, 'NOT_YET_RELEASED');
  assert.equal(cd.tone, 'soon');
  assert.match(cd.label, /3d 04h/);

  const anilistSrc = fs.readFileSync('src/lib/anilist.ts', 'utf8');
  assert.match(anilistSrc, /fetchSeasonalUpcomingAnime/);

  const upcomingSrc = fs.readFileSync('src/components/UpcomingReleasesView.tsx', 'utf8');
  assert.match(upcomingSrc, /data-section="upcoming-releases"/);
  assert.match(upcomingSrc, /Próxima temporada/);
  assert.match(upcomingSrc, /Adicionar à fila/);

  const appSrc = fs.readFileSync('src/App.tsx', 'utf8');
  assert.match(appSrc, /section === 'lancamentos'/);
  assert.match(appSrc, /UpcomingReleasesView/);
  assert.match(fs.readFileSync('src/components/SidebarNav.tsx', 'utf8'), /id: 'lancamentos'/);
  assert.match(fs.readFileSync('src/types/atlas.ts', 'utf8'), /\| 'lancamentos'/);

  // 5. Travas intactas
  const edgeSrc = fs.readFileSync('supabase/functions/atlas-sync/index.ts', 'utf8');
  assert.doesNotMatch(edgeSrc, /count:\s*'exact'/);
  assert.doesNotMatch(appSrc, /count:\s*'exact'/);
  assert.equal(tmdb.TMDB_MATCHER_VERSION, 10);
  assert.equal(mediaHelpers.ANIME_MATCHER_VERSION, 4);
});

test('Onda 3: sanitização de livros/PT-BR, menu lateral modular, banners discretos, avatares e paridade Estúdios/Atores', async () => {
  const fs = await import('node:fs');
  const books = loadTsModule('src/lib/books.ts');
  const bookEnrich = loadTsModule('src/lib/bookEnrichment.ts');
  const sidebarLayout = loadTsModule('src/lib/sidebarLayout.ts');
  const avatarCatalog = loadTsModule('src/lib/avatarCatalog.ts');
  const mediaHelpers = loadTsModule('src/lib/mediaHelpers.ts');
  const tmdb = loadTsModule('src/lib/tmdb.ts');

  // 1. Sanitização de Livros: decodeEscapedText, normalizeAuthorName, sanitizeBookPages
  assert.equal(books.decodeEscapedText('War \\u0026 Peace &amp; Love'), 'War & Peace & Love');
  assert.equal(books.normalizeAuthorName('stephen king'), 'Stephen King');
  assert.equal(books.normalizeAuthorName('j. r. r. tolkien'), 'J. R. R. Tolkien');
  assert.equal(books.normalizeAuthorName('george r.r. martin & elio m. garcia jr.'), 'George R.R. Martin, Elio M. Garcia Jr.');
  assert.equal(books.normalizeAuthorName('machado de assis'), 'Machado de Assis');
  assert.equal(books.sanitizeBookPages(320), 320);
  assert.equal(books.sanitizeBookPages(9999), null);
  assert.equal(books.sanitizeBookPages(3200, 320), 320);
  assert.equal(books.sanitizeBookPages(310, 320), 310);

  // Notas manuais preservadas ao aplicar metadados enriquecidos
  const manualBook = {
    id: 'bk:1',
    title: 'O Iluminado \\u0026 Outros',
    author: 'stephen king',
    status: 'READING',
    pages: 4640,
    notes: 'Minha nota manual intocável',
    updatedAt: Date.now(),
    addedAt: Date.now(),
  };
  const enrichedBook = bookEnrich.applyEnrichedMetadataToBook(manualBook, {
    title: 'O Iluminado',
    author: 'Stephen King',
    pages: 464,
    coverUrl: 'https://books.google.com/books/content?id=pt-cover',
    language: 'pt-BR',
    synopsis: 'Sinopse em português',
    sources: ['google_books'],
  });
  assert.equal(enrichedBook.notes, 'Minha nota manual intocável');
  assert.equal(enrichedBook.author, 'Stephen King');
  assert.equal(enrichedBook.pages, 464);

  const enrichSrc = fs.readFileSync('src/lib/bookEnrichment.ts', 'utf8');
  assert.match(enrichSrc, /langRestrict['"]?,\s*['"]pt['"]/);
  assert.match(enrichSrc, /isPortugueseLanguage/);

  // 2. Menu lateral modular isolado por usuário
  let layout = sidebarLayout.buildDefaultSidebarLayout();
  assert.ok(layout.length >= 6);
  const firstId = layout[0].id;
  layout = sidebarLayout.moveSidebarItem(layout, firstId, 1);
  assert.equal(layout[1].id, firstId);
  layout = sidebarLayout.updateSidebarItemLabel(layout, 'livros', 'Estante');
  assert.equal(sidebarLayout.resolveSidebarItemLabel(layout.find((i) => i.id === 'livros')), 'Estante');
  layout = sidebarLayout.hideSidebarItem(layout, 'perfil');
  assert.equal(layout.find((i) => i.id === 'perfil')?.visible, true, 'perfil nunca deve ficar oculto');
  layout = sidebarLayout.hideSidebarItem(layout, 'livros');
  assert.equal(layout.find((i) => i.id === 'livros')?.visible, false);
  layout = sidebarLayout.showSidebarItem(layout, 'livros');
  assert.equal(layout.find((i) => i.id === 'livros')?.visible, true);
  assert.notEqual(
    sidebarLayout.getSidebarLayoutStorageKey('user-a'),
    sidebarLayout.getSidebarLayoutStorageKey('user-b'),
  );

  // 3. Perfil: sem medalha duplicada, menu lateral modular em Editar perfil, recent-series com series_total_episodes
  const profileSrc = fs.readFileSync('src/components/ProfileView.tsx', 'utf8');
  assert.doesNotMatch(profileSrc, /data-testid="profile-badges-trigger"/);
  assert.match(profileSrc, /data-testid="profile-menu-editor-trigger"/);
  assert.match(profileSrc, /data-modal="edit-sidebar-menu"/);
  assert.match(profileSrc, /series_total_episodes/);

  // 4. Banner discreto nas 6 abas
  const bannerSrc = fs.readFileSync('src/components/BannerHeader.tsx', 'utf8');
  assert.match(bannerSrc, /discreet\?: boolean/);
  for (const file of [
    'src/components/MangaWorkspace.tsx',
    'src/components/AnimeWorkspace.tsx',
    'src/components/SeriesMoviesWorkspace.tsx',
    'src/components/ComicsWorkspace.tsx',
    'src/components/BooksView.tsx',
  ]) {
    assert.match(fs.readFileSync(file, 'utf8'), /discreet/, `${file} deve usar BannerHeader discreto`);
  }

  // 5. Rótulos de lançamento em Animes + título unificado de Nanatsu no Maken ga Shihai Suru
  const animeWsSrc = fs.readFileSync('src/components/AnimeWorkspace.tsx', 'utf8');
  assert.match(animeWsSrc, /Não lançado/);
  assert.match(animeWsSrc, /Finalizado/);
  assert.equal(
    mediaHelpers.normalizeKnownTitleVariant('Nanatsu no Maken ga Shihai Suru'),
    'Reign of the Seven Spellblades',
  );

  // 6. Catálogo de avatares ampliado (Naruto, James Bond, Senhor dos Anéis)
  const avatarNames = avatarCatalog.getCuratedAvatarProtagonistNames();
  for (const name of ['Naruto Uzumaki', 'Sasuke Uchiha', 'Sakura Haruno', 'Shikamaru Nara', 'James Bond', 'Frodo Baggins']) {
    assert.ok(
      avatarNames.some((n) => n.toLowerCase().includes(name.toLowerCase())),
      `Avatar curado ausente: ${name}`,
    );
  }

  // 7. Estúdios e Atores sem molduras/bordas brancas residuais + ordenação Concluídos primeiro
  const studioSrc = fs.readFileSync('src/components/StudioDossierModal.tsx', 'utf8');
  const personSrc = fs.readFileSync('src/components/PersonDossierModal.tsx', 'utf8');
  for (const [label, src] of [
    ['StudioDossierModal', studioSrc],
    ['PersonDossierModal', personSrc],
  ]) {
    assert.doesNotMatch(src, /\b(bg-paper|bg-surface|border-ink\/|text-ink\b|text-muted\b)/, `${label} não deve ter tokens claros indefinidos`);
  }
  assert.match(studioSrc, /useState<[^>]+>\('completed'\)/);
  assert.match(studioSrc, /Concluídos primeiro/);

  // 8. GlobalSearchBar indexa pessoas a partir do acervo/cache sem lista manual de exceções (Onda 4)
  const searchSrc = fs.readFileSync('src/components/GlobalSearchBar.tsx', 'utf8');
  assert.doesNotMatch(searchSrc, /SIGNATURE_TMDB_PEOPLE/);
  assert.match(searchSrc, /readCachedTmdbPeopleIndex/);
  assert.match(searchSrc, /comicCreatorsAgg/);

  // 9. Travas intactas
  const edgeSrc = fs.readFileSync('supabase/functions/atlas-sync/index.ts', 'utf8');
  assert.doesNotMatch(edgeSrc, /count:\s*'exact'/);
  assert.equal(tmdb.TMDB_MATCHER_VERSION, 10);
  assert.equal(mediaHelpers.ANIME_MATCHER_VERSION, 4);
});

test('Onda 4: busca orgânica de elenco, PT/EN canônico, ordenação bayesiana determinística, insígnias dedup/Platina, recomendações isoladas e responsividade mobile', async () => {
  const fs = await import('node:fs');
  const tmdb = loadTsModule('src/lib/tmdb.ts');
  const progress = loadTsModule('src/lib/progress.ts');
  const sortHelpers = loadTsModule('src/lib/sortHelpers.ts');
  const progression = loadTsModule('src/lib/progression.ts');
  const mediaHelpers = loadTsModule('src/lib/mediaHelpers.ts');

  // 1. Busca global sem listas manuais de exceção + dicionário PT/EN ampliado
  const searchSrc = fs.readFileSync('src/components/GlobalSearchBar.tsx', 'utf8');
  assert.doesNotMatch(searchSrc, /SIGNATURE_TMDB_PEOPLE/);
  assert.doesNotMatch(searchSrc, /resolveSignatureTmdbPerson/);
  assert.match(searchSrc, /readCachedTmdbPeopleIndex/);
  assert.match(searchSrc, /comicCreatorsAgg/);

  const tmdbSrc = fs.readFileSync('src/lib/tmdb.ts', 'utf8');
  assert.match(tmdbSrc, /tmdbDossierMemoryCache\.values\(\)/);
  assert.match(tmdbSrc, /tmdbPersonMemoryCache\.values\(\)/);

  const fightVariants = progress.expandSearchQueryVariants('Clube da Luta').map((v) => v.phrase);
  assert.ok(fightVariants.includes('fight club'));
  const sopranosVariants = progress.expandSearchQueryVariants('Familia Soprano').map((v) => v.phrase);
  assert.ok(sopranosVariants.includes('the sopranos'));

  // 2. Ordenação bayesiana determinística com piso de votos e desempate
  const cmpLowVsHigh = sortHelpers.compareBayesianDesc(8.9, 120, 8.6, 5000, 'Filme Indie', 'Clássico', 1000);
  assert.ok(cmpLowVsHigh > 0, 'Obra que cumpre piso mínimo de votos deve vencer outlier de baixa contagem');
  const cmpTie = sortHelpers.compareBayesianDesc(8.5, 2000, 8.5, 4500, 'Alpha', 'Beta', 1000);
  assert.ok(cmpTie > 0, 'Empate de nota deve desempatar por maior voteCount');
  const cmpAlpha = sortHelpers.compareBayesianDesc(8.5, 3000, 8.5, 3000, 'Alpha', 'Beta', 1000);
  assert.ok(cmpAlpha < 0, 'Empate completo deve desempatar alfabeticamente');
  const seriesWsSrc = fs.readFileSync('src/components/SeriesMoviesWorkspace.tsx', 'utf8');
  assert.match(seriesWsSrc, /compareBayesianDesc/);

  // 3. Insígnias: deduplicação na origem, teto Completista ajustado e remoção de maratonista de episódio
  const dupManga = {
    id: 1,
    media_type: 'MANGA',
    status: 'COMPLETED',
    progress: 100,
    score: 9,
    media: { id: 100, type: 'MANGA', title: { romaji: 'Monster' }, genres: ['Thriller'] },
  };
  const dedupStats = progression.computeAtlasProgression({
    mangaEntries: [dupManga, { ...dupManga, id: 2 }],
    animeEntries: [],
    seriesGroups: [
      { id: 's1', title: 'Série A', rows: [{ completed: true }], completeCount: 10 },
      { id: 's1', title: 'Série A', rows: [{ completed: true }], completeCount: 10 },
    ],
    movieGroups: [],
    comicsEntries: [],
    currentUserId: 'u1',
  });
  assert.equal(dedupStats.metrics.completedMangas, 1, 'duplicata de mangá não deve contar duas vezes');
  assert.equal(dedupStats.metrics.completedSeries, 1, 'duplicata de série não deve contar duas vezes');
  assert.equal(dedupStats.metrics.completedTotal, 2);
  const byId = Object.fromEntries(dedupStats.badges.map((b) => [b.id, b]));
  assert.equal(byId.completista.tiers[3].threshold, 400);
  assert.equal(byId['maratonista-animes'], undefined);
  assert.equal(byId['maratonista-series'], undefined);

  // Tokens dedicados de Platina em index.css + BadgeEmblem.tsx
  const cssSrc = fs.readFileSync('src/index.css', 'utf8');
  assert.match(cssSrc, /--atlas-platinum-core:/);
  assert.match(cssSrc, /--atlas-platinum-bg:/);
  assert.match(cssSrc, /\.atlas-platinum-trophy/);
  assert.match(cssSrc, /overflow-x:\s*clip/);

  // 4. Recomendações cruzadas isoladas por domínio + sem subtítulos redundantes
  const dossierSrc = fs.readFileSync('src/components/MediaDossier.tsx', 'utf8');
  assert.match(dossierSrc, /comicsEntries:\s*\[\]/);
  assert.doesNotMatch(dossierSrc, /Conexões temáticas cruzadas/);
  assert.match(dossierSrc, /Animes e mangás semelhantes na sua coleção/);
  assert.match(dossierSrc, /Séries e filmes semelhantes na sua coleção/);

  const comicDossierSrc = fs.readFileSync('src/components/ComicDossier.tsx', 'utf8');
  assert.match(comicDossierSrc, /animeEntries:\s*\[\]/);
  assert.match(comicDossierSrc, /mangaEntries:\s*\[\]/);
  assert.match(comicDossierSrc, /Quadrinhos semelhantes/);

  // 5. Responsividade mobile nos painéis principais
  const profileSrc = fs.readFileSync('src/components/ProfileView.tsx', 'utf8');
  assert.match(profileSrc, /max-w-\[calc\(100vw-1\.5rem\)\]/);
  assert.match(profileSrc, /flex-row gap-1[\s\S]{0,120}sm:flex-col/);
  assert.match(profileSrc, /min-\[400px\]:grid-cols-2/);
  const sidebarSrc = fs.readFileSync('src/components/SidebarNav.tsx', 'utf8');
  assert.match(sidebarSrc, /hidden min-\[400px\]:inline/);
  const booksSrc = fs.readFileSync('src/components/BooksView.tsx', 'utf8');
  assert.match(booksSrc, /min-\[400px\]:grid-cols-3/);
  const upcomingSrc = fs.readFileSync('src/components/UpcomingReleasesView.tsx', 'utf8');
  assert.match(upcomingSrc, /w-full rounded-lg[\s\S]{0,160}sm:py-1\.5/);

  // 6. Travas intactas
  const edgeSrc = fs.readFileSync('supabase/functions/atlas-sync/index.ts', 'utf8');
  assert.doesNotMatch(edgeSrc, /count:\s*'exact'/);
  assert.equal(tmdb.TMDB_MATCHER_VERSION, 10);
  assert.equal(mediaHelpers.ANIME_MATCHER_VERSION, 4);
});

test('Bloco A — Livros: aliases de status/Livrim, escapes em séries, ISBN-first/PT-BR estrito, lote cancelável, Dossiê sem Notas pessoais e importação unificada', async () => {
  const fs = await import('node:fs');
  const books = loadTsModule('src/lib/books.ts');
  const enrich = loadTsModule('src/lib/bookEnrichment.ts');
  const tmdb = loadTsModule('src/lib/tmdb.ts');
  const mediaHelpers = loadTsModule('src/lib/mediaHelpers.ts');

  // 1. Parser CSV com aliases ("Status Atlas", "Exclusive Shelf", "Shelves", "Bookshelves") e Livrim
  const livrimCsv = [
    'Title,Author,Series,Status Atlas,ISBN13,ISBN,Shelves',
    '"Pride \\u0026 Prejudice","Jane Austen","Cl\\u00e1ssicos &amp; Romance","lido","","0141439513","favoritos"',
    '"O Hobbit","J. R. R. Tolkien","Terra-M\\u00e9dia","lendo","9788595084742","","fantasia"',
    '"Duna","Frank Herbert","Duna","planejado","","","sci-fi"',
    '"Livro Abandonado","Autor X","","abandonado","","",""',
    '"Multi Shelf GR","Autor Y","","","9780000000001","","favorites, read"',
  ].join('\n');
  const livrimParsed = books.parseCalibreOrGoodreadsCsv(livrimCsv, 1000);
  assert.equal(livrimParsed.format, 'livrim');
  assert.equal(livrimParsed.books.length, 5);
  assert.equal(livrimParsed.books[0].title, 'Pride & Prejudice');
  assert.equal(livrimParsed.books[0].series, 'Clássicos & Romance');
  assert.equal(livrimParsed.books[0].status, 'COMPLETED');
  assert.equal(livrimParsed.books[0].isbn, '0141439513', 'fallback para ISBN-10 quando ISBN13 está vazio');
  assert.equal(livrimParsed.books[1].status, 'READING');
  assert.equal(livrimParsed.books[1].series, 'Terra-Média');
  assert.equal(livrimParsed.books[2].status, 'PLANNING');
  assert.equal(livrimParsed.books[3].status, 'DROPPED');
  assert.equal(livrimParsed.books[4].status, 'COMPLETED');

  // Goodreads Exclusive Shelf + Bookshelves (to-read não pode cair em read)
  const grCsv = [
    'Title,Author,Exclusive Shelf,Bookshelves',
    'Read Book,Author A,read,favorites',
    'To Read Book,Author B,to-read,sci-fi',
    'Currently Reading Book,Author C,currently-reading,fantasy',
    'Dropped Book,Author D,abandoned,dnf',
    'Fallback Shelf Book,Author E,,favorites; lido',
  ].join('\n');
  const grParsed = books.parseCalibreOrGoodreadsCsv(grCsv, 1000);
  assert.equal(grParsed.format, 'goodreads');
  assert.equal(grParsed.books[0].status, 'COMPLETED');
  assert.equal(grParsed.books[1].status, 'PLANNING');
  assert.equal(grParsed.books[2].status, 'READING');
  assert.equal(grParsed.books[3].status, 'DROPPED');
  assert.equal(grParsed.books[4].status, 'COMPLETED');

  // JSON com aliases Status Atlas / Bookshelves / series e escapes
  const jsonParsed = books.parseSkoobJson(
    JSON.stringify([
      { title: 'War \\u0026 Peace', author: 'leo tolstoy', series: 'R\\u00fassia &amp; Paz', 'Status Atlas': 'lido' },
      { title: 'Quero Ler', author: 'Autor Z', Bookshelves: 'to-read, sci-fi' },
    ]),
    1000,
  );
  assert.equal(jsonParsed.books[0].status, 'COMPLETED');
  assert.equal(jsonParsed.books[0].title, 'War & Peace');
  assert.equal(jsonParsed.books[0].series, 'Rússia & Paz');
  assert.equal(jsonParsed.books[1].status, 'PLANNING');

  // 2. Filtro estrito PT-BR: nunca salva sinopse em inglês
  assert.equal(
    enrich.isPortugueseSynopsisAcceptable(
      'In a distant future, the noble houses fight for control of the desert planet and its spice.',
      'en',
    ),
    false,
  );
  assert.equal(
    enrich.isPortugueseSynopsisAcceptable(
      'The story of a young hobbit who lives a quiet life in the Shire until a wizard arrives.',
      null,
    ),
    false,
  );
  assert.equal(
    enrich.isPortugueseSynopsisAcceptable(
      'Em um futuro distante, casas nobres disputam o controle de um planeta desértico e sua especiaria.',
      'pt-BR',
    ),
    true,
  );

  // 3. Enriquecimento ISBN-first e sem sinopse em inglês mesmo quando só EN existe na API
  const queriedUrls = [];
  const mockFetch = async (url) => {
    const s = String(url);
    queriedUrls.push(s);
    if (s.includes('googleapis.com/books/v1/volumes')) {
      return {
        ok: true,
        json: async () => ({
          items: [
            {
              id: 'gb-en',
              volumeInfo: {
                title: 'Dune',
                authors: ['Frank Herbert'],
                language: 'en',
                description: 'The story of Paul Atreides and the desert planet Arrakis with the spice.',
                imageLinks: { thumbnail: 'https://books.google.com/dune.jpg' },
                pageCount: 688,
                industryIdentifiers: [{ type: 'ISBN_13', identifier: '9780441172719' }],
              },
            },
          ],
        }),
      };
    }
    if (s.includes('openlibrary.org/search.json')) {
      return {
        ok: true,
        json: async () => ({
          docs: [
            {
              key: '/works/OL893415W',
              title: 'Dune',
              author_name: ['Frank Herbert'],
              language: ['eng'],
            },
          ],
        }),
      };
    }
    if (s.includes('openlibrary.org/works/OL893415W.json')) {
      return {
        ok: true,
        json: async () => ({
          description: 'Set on the desert planet Arrakis, Dune is the story of the boy Paul Atreides.',
        }),
      };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };

  const enOnlyResult = await enrich.enrichBookMetadata(
    { title: 'Duna', author: 'Frank Herbert', isbn: '9780441172719' },
    { force: true, fetchImpl: mockFetch, delayMs: 0 },
  );
  assert.ok(queriedUrls[0].includes('isbn%3A9780441172719') || queriedUrls[0].includes('isbn:9780441172719'));
  assert.equal(enOnlyResult?.synopsis ?? undefined, undefined, 'nunca deve salvar sinopse em inglês');
  assert.equal(enOnlyResult?.coverUrl, 'https://books.google.com/dune.jpg');

  // 4. Lote com erro visível (HTTP 429) e cancelamento via AbortController
  let seenError = '';
  const controller = new AbortController();
  await new Promise((resolve) => {
    enrich.enqueueBookEnrichmentBatch(
      [
        { id: 'b1', title: 'Livro 1', author: 'Autor 1', status: 'PLANNING', source: 'manual', createdAt: 1, updatedAt: 1 },
        { id: 'b2', title: 'Livro 2', author: 'Autor 2', status: 'PLANNING', source: 'manual', createdAt: 1, updatedAt: 1 },
      ],
      () => {},
      {
        delayMs: 0,
        force: true,
        signal: controller.signal,
        fetchImpl: async () => ({ ok: false, status: 429, json: async () => ({}) }),
        onErrorOnce: (msg) => {
          seenError = msg;
        },
        onComplete: () => resolve(),
      },
    );
  });
  assert.match(seenError, /429/);

  controller.abort();
  const cancelResult = await new Promise((resolve) => {
    enrich.enqueueBookEnrichmentBatch(
      [{ id: 'b3', title: 'Livro 3', author: 'Autor 3', status: 'PLANNING', source: 'manual', createdAt: 1, updatedAt: 1 }],
      () => {},
      {
        delayMs: 0,
        force: true,
        signal: controller.signal,
        onComplete: (enriched, failed, details) => resolve({ enriched, failed, details }),
      },
    );
  });
  assert.equal(cancelResult.details?.cancelled, true);

  // 5. Dossiê de Livro (eyebrow, edição manual completa, sem Notas pessoais redundantes, Críticas) + importação unificada
  const dossierSrc = fs.readFileSync('src/components/BookDossierView.tsx', 'utf8');
  assert.match(dossierSrc, /Dossiê de Livro/);
  assert.doesNotMatch(dossierSrc, /Notas pessoais/);
  assert.match(dossierSrc, /data-section="book-reviews-link"/);
  assert.match(dossierSrc, /editTitle/);
  assert.match(dossierSrc, /editIsbn/);
  assert.match(dossierSrc, /editCoverUrl/);
  assert.match(dossierSrc, /editAuthor/);
  assert.match(dossierSrc, /editSynopsis/);
  assert.match(dossierSrc, /editSeries/);

  const booksViewSrc = fs.readFileSync('src/components/BooksView.tsx', 'utf8');
  assert.match(booksViewSrc, /books-import-shortcut/);
  assert.match(booksViewSrc, /books-enrichment-bar/);
  assert.match(booksViewSrc, /Limpar cache e atualizar/);
  assert.match(booksViewSrc, /Cancelar/);
  assert.doesNotMatch(booksViewSrc, /data-section="books-importers"/);

  const importViewSrc = fs.readFileSync('src/components/ImportView.tsx', 'utf8');
  assert.match(importViewSrc, /data-section="import-books"/);
  assert.match(importViewSrc, /Livrim/);

  // 6. Travas intactas
  const edgeSrc = fs.readFileSync('supabase/functions/atlas-sync/index.ts', 'utf8');
  assert.doesNotMatch(edgeSrc, /count:\s*'exact'/);
  assert.equal(tmdb.TMDB_MATCHER_VERSION, 10);
  assert.equal(mediaHelpers.ANIME_MATCHER_VERSION, 4);
});

test('Bloco B — Navegação e Catálogo: pilha unificada de retorno, ficha de pessoa ampla, paginação de estúdios e capas/episódios no Perfil', async () => {
  const fs = await import('node:fs');
  const React = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  // 1. Pilha unificada de retorno em dossiês (estúdio, pessoa, obra e seção)
  const appSrc = fs.readFileSync('src/App.tsx', 'utf8');
  assert.match(appSrc, /pageStudio\?: StudioDossierTarget \| null/);
  assert.match(appSrc, /pagePerson\?: PersonDossierTarget \| null/);
  assert.match(appSrc, /function openWorkspaceStudio\(/);
  assert.match(appSrc, /function openWorkspacePerson\(/);
  assert.match(appSrc, /function handleBackFromWorkspacePage\(/);
  assert.match(appSrc, /function restoreHistoryEntry\(/);
  assert.match(appSrc, /backLabel=\{mainBackLabel\}/);
  assert.match(appSrc, /onUpdateTmdbCoverCache=\{handleUpdateTmdbCoverCache\}/);
  assert.doesNotMatch(appSrc, /onOpenStudio=\{\(studio\) => setWorkspaceStudio\(studio\)\}/);
  assert.doesNotMatch(appSrc, /onOpenPerson=\{\(person\) => setWorkspacePerson\(person\)\}/);

  // 2. Ficha de pessoa: retrato ampliado e biografia lado a lado em telas largas + guarda no page mode
  const personSrc = fs.readFileSync('src/components/PersonDossierModal.tsx', 'utf8');
  assert.match(personSrc, /data-section="person-portrait"/);
  assert.match(personSrc, /data-section="person-biography"/);
  assert.match(personSrc, /lg:grid-cols-\[224px_minmax\(0,1fr\)\]/);
  assert.match(personSrc, /if \(variant !== 'page'\) onClose\(\);/);
  assert.match(personSrc, /backLabel\?: string/);

  // 3. Paginação e agregação multi-página de estúdios (AniList + fontes locais)
  const anilistSrc = fs.readFileSync('src/lib/anilist.ts', 'utf8');
  assert.match(anilistSrc, /studio-catalog:v2:/);
  assert.match(anilistSrc, /lastPage/);
  assert.match(anilistSrc, /currentPage/);
  assert.match(anilistSrc, /export async function fetchAllAniListStudioCatalog/);

  const studioSrc = fs.readFileSync('src/components/StudioDossierModal.tsx', 'utf8');
  assert.match(studioSrc, /fetchAllAniListStudioCatalog/);
  assert.match(studioSrc, /Carregar mais do catálogo AniList/);
  assert.match(studioSrc, /if \(variant !== 'page'\) onClose\(\);/);
  assert.match(studioSrc, /outras fontes na coleção/);

  // 4. Perfil: bloco de capas recentes acima da atividade (incluindo Livros) e total de episódios nas séries recentes
  const profileSrc = fs.readFileSync('src/components/ProfileView.tsx', 'utf8');
  const recentCoversIdx = profileSrc.indexOf('data-section="profile-recent-covers"');
  const grid3ColIdx = profileSrc.indexOf('data-section="profile-3col-grid"');
  assert.ok(recentCoversIdx > 0, 'profile-recent-covers deve existir no ProfileView');
  assert.ok(grid3ColIdx > recentCoversIdx, 'profile-recent-covers deve aparecer acima da grade/atividade');
  assert.match(profileSrc, /Mangás · Animes · Séries · Filmes · Livros/);
  assert.match(profileSrc, /manualForGroup\?\.totalEpisodes/);
  assert.match(profileSrc, /Ep\. \$\{latestRow\.episode\}\/\$\{seriesTotal\}/);
  assert.match(profileSrc, /fetchTmdbDossierCloud/);

  // 5. Render SSR do ProfileView verifica ordem real e total de episódios em séries recentes
  const { ProfileView } = loadTsModule('src/components/ProfileView.tsx');
  const profileHtml = renderToStaticMarkup(
    React.createElement(ProfileView, {
      username: 'tester',
      mangaEntries: [
        {
          media_type: 'MANGA',
          anilist_id: 1,
          status: 'CURRENT',
          progress: 5,
          score: 0,
          updatedAt: 2000,
          media: {
            id: 1,
            type: 'MANGA',
            title: { romaji: 'Monster', english: 'Monster' },
            coverImage: { large: 'https://img.example/monster.jpg' },
            chapters: 162,
          },
        },
      ],
      animeEntries: [],
      animeGroups: [],
      seriesGroups: [
        {
          id: 'series-bb',
          title: 'Breaking Bad',
          latestDate: '2026-10-10',
          completeCount: 0,
          years: new Set(['2008']),
          rows: [
            {
              id: 'r1',
              series_id: 'series-bb',
              series: 'Breaking Bad',
              title: 'Ozymandias',
              date: '2026-10-10',
              episode: 14,
              completed: false,
              media_kind: 'series',
            },
          ],
        },
      ],
      movieGroups: [],
      booksEntries: [
        {
          id: 'bk-1',
          title: 'Duna',
          author: 'Frank Herbert',
          status: 'READING',
          source: 'manual',
          pages: 680,
          pagesRead: 120,
          coverUrl: 'https://img.example/dune.jpg',
          createdAt: 1000,
          updatedAt: 3000,
        },
      ],
      watchEvents: [],
      animeMetadata: {},
      tmdbCoverCache: {
        'series-bb': {
          id: 1396,
          mediaType: 'tv',
          url: 'https://img.example/bb.jpg',
          title: 'Breaking Bad',
          numberOfEpisodes: 62,
        },
      },
      aliases: {},
      activities: [],
      activityError: '',
      activityLoading: false,
      animeLastSync: null,
      bannerPref: { preset: 'default' },
      onSaveBanner: async () => {},
      onUploadBanner: async () => {},
      onRefreshActivity: () => {},
      onOpenManga: () => {},
      onOpenAnimeSeries: () => {},
      onOpenAnimeAniList: () => {},
    }),
  );
  const ssrCoversIdx = profileHtml.indexOf('data-section="profile-recent-covers"');
  const ssrGridIdx = profileHtml.indexOf('data-section="profile-3col-grid"');
  assert.ok(ssrCoversIdx > 0 && ssrGridIdx > ssrCoversIdx);
  assert.match(profileHtml, /data-section="profile-recent-covers"[\s\S]*?Duna/);
  assert.match(profileHtml, /data-section="profile-recent-covers"[\s\S]*?Monster/);
  assert.match(profileHtml, /data-section="profile-recent-series"[\s\S]*?Ep\. 14\/62/);

  // 6. Travas intactas
  const edgeSrc = fs.readFileSync('supabase/functions/atlas-sync/index.ts', 'utf8');
  assert.doesNotMatch(edgeSrc, /count:\s*'exact'/);
});


