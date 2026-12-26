import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Info,
  Link2,
  RefreshCw,
  Search,
  Terminal,
  Trash2,
  UserPlus,
} from 'lucide-react';
import {
  createAdminInvite,
  listAdminInvites,
  revokeAdminInvite,
} from '@/src/lib/cloud';
import {
  aggregateWatchGroupMeta,
  analyzeWatchHistoryIntegrity,
  buildActivityDateOverrideKeyForGroup,
  detectBulkWatchedStreamingBatches,
  formatIsoDate,
  formatOverrideDateShort,
  formatWatchProviderLabel,
  getGroupLatestThumbnail,
  isNonWorkNoiseTitle,
  isSafeHttpUrl,
  isUnidentifiedWatchTitle,
  resolvePrimaryStreamingProvider,
} from '@/src/lib/mediaHelpers';
import { runUnifiedTmdbSearchPipeline, TMDB_MATCHER_VERSION } from '@/src/lib/tmdb';
import {
  clearTmdbLogs,
  formatTmdbDiagnosticLine,
  getTmdbLogSnapshot,
  subscribeTmdbLog,
} from '@/src/lib/tmdbLog';
import type {
  ActivityDateOverridesMap,
  AnimeSeriesGroup,
  AnimeSeriesMetadata,
  AtlasInviteRecord,
  AuditIssue,
  TmdbCoverCacheItem,
  TmdbSummaryItem,
} from '@/src/types/atlas';

export function detectMultiStreamingConflict(group: AnimeSeriesGroup): string | null {
  const providers = new Set<string>();
  const years = new Set<number>();
  const kinds = new Set<'movie' | 'series'>();

  for (const r of group.rows || []) {
    const prov = String(r.provider || 'crunchyroll').trim().toLowerCase() || 'crunchyroll';
    providers.add(prov);
    if (r.production_year != null && Number.isInteger(r.production_year)) {
      years.add(Number(r.production_year));
    }
    if (r.media_kind === 'movie' || r.media_kind === 'series') {
      kinds.add(r.media_kind);
    }
  }

  if (providers.size < 2) return null;

  const reasons: string[] = [];
  if (kinds.has('movie') && kinds.has('series')) {
    reasons.push('media_kind conflitante (movie vs. series)');
  }
  if (years.size >= 2) {
    const sorted = [...years].sort((a, b) => a - b);
    const diff = sorted[sorted.length - 1] - sorted[0];
    if (diff >= 2) {
      reasons.push(`anos divergentes (${sorted[0]} vs. ${sorted[sorted.length - 1]})`);
    }
  }

  if (!reasons.length) return null;
  const provList = [...providers].map((p) => formatWatchProviderLabel(p)).join(' + ');
  return `Conflito em ${provList}: ${reasons.join(' · ')}`;
}

type CoverDiagnosisReason =
  | 'erro_busca'
  | 'manual_sem_capa'
  | 'tmdb_sem_poster'
  | 'revisao_candidatos'
  | 'sem_match_atual'
  | 'unmatched_antigo'
  | 'revalidar_versao'
  | 'nunca_buscado'
  | 'titulo_invalido';

const COVER_REASON_META: Record<
  CoverDiagnosisReason,
  { label: string; shortLabel: string; badgeClass: string }
> = {
  erro_busca: {
    label: 'Erro/falha na última busca ou dossiê TMDB',
    shortLabel: 'Erro TMDB',
    badgeClass: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  },
  manual_sem_capa: {
    label: 'Associação manual feita, mas sem pôster no card',
    shortLabel: 'Manual sem capa',
    badgeClass: 'bg-violet-500/15 text-violet-200 border-violet-500/30',
  },
  tmdb_sem_poster: {
    label: 'Obra encontrada no TMDB, mas sem imagem de pôster',
    shortLabel: 'TMDB sem imagem',
    badgeClass: 'bg-amber-500/15 text-amber-200 border-amber-500/30',
  },
  revisao_candidatos: {
    label: `Candidatos encontrados no TMDB aguardando revisão manual (não marcados como unmatched)`,
    shortLabel: 'Candidato p/ revisão',
    badgeClass: 'bg-cyan-500/15 text-cyan-200 border-cyan-500/30',
  },
  sem_match_atual: {
    label: `Buscou em movie/tv/multi na v${TMDB_MATCHER_VERSION} e retornou 0 candidatos`,
    shortLabel: `Sem resultado (v${TMDB_MATCHER_VERSION})`,
    badgeClass: 'bg-rose-500/15 text-rose-200 border-rose-500/30',
  },
  unmatched_antigo: {
    label: `Travado como sem match em versão antiga (< v${TMDB_MATCHER_VERSION})`,
    shortLabel: `Sem match antigo`,
    badgeClass: 'bg-amber-500/15 text-amber-200 border-amber-500/30',
  },
  revalidar_versao: {
    label: `Com capa/ID antigo (< v${TMDB_MATCHER_VERSION}) aguardando revalidação`,
    shortLabel: `Revalidar (< v${TMDB_MATCHER_VERSION})`,
    badgeClass: 'bg-sky-500/15 text-sky-200 border-sky-500/30',
  },
  nunca_buscado: {
    label: 'Ainda não foi consultado no TMDB',
    shortLabel: 'Não buscado',
    badgeClass: 'bg-white/10 text-[#cbd5e1] border-white/15',
  },
  titulo_invalido: {
    label: 'Título genérico ou não identificado para busca automática',
    shortLabel: 'Título inválido',
    badgeClass: 'bg-white/10 text-[#9eb0c7] border-white/10',
  },
};

interface DataAuditViewProps {
  issues: AuditIssue[];
  onRefreshMissingStaff: () => Promise<void>;
  onRefreshChapterSources: () => Promise<void>;
  onReprocessMissingTmdb?: () => Promise<void>;
  onRetestReviewItems?: () => Promise<void>;
  onCancelReprocessTmdb?: () => void;
  onQuickLinkTmdb?: (groupId: string, candidate: TmdbSummaryItem) => Promise<void>;
  movieGroups?: AnimeSeriesGroup[];
  seriesGroups?: AnimeSeriesGroup[];
  animeMetadata?: Record<string, AnimeSeriesMetadata>;
  tmdbCoverCache?: Record<string, TmdbCoverCacheItem>;
  activityDateOverrides?: ActivityDateOverridesMap;
  onOpenManga: (id: number) => void;
  onOpenAnimeAniList: (id: number) => void;
  onOpenAnimeSeries: (seriesId: string) => void;
  adminInvitesEnabled?: boolean;
  initialInvites?: AtlasInviteRecord[];
}

export function DataAuditView({
  issues,
  onRefreshMissingStaff,
  onRefreshChapterSources,
  onReprocessMissingTmdb,
  onRetestReviewItems,
  onCancelReprocessTmdb,
  onQuickLinkTmdb,
  movieGroups = [],
  seriesGroups = [],
  animeMetadata = {},
  tmdbCoverCache = {},
  activityDateOverrides = {},
  onOpenManga,
  onOpenAnimeAniList,
  onOpenAnimeSeries,
  adminInvitesEnabled = true,
  initialInvites,
}: DataAuditViewProps) {
  const [severityFilter, setSeverityFilter] = useState<'all' | 'error' | 'warning' | 'info'>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [coverReasonFilter, setCoverReasonFilter] = useState<'all' | CoverDiagnosisReason>('all');
  const [busy, setBusy] = useState<string | null>(null);

  const [invites, setInvites] = useState<AtlasInviteRecord[]>(initialInvites || []);
  const [invitesReady, setInvitesReady] = useState(true);
  const [loadingInvites, setLoadingInvites] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteNote, setInviteNote] = useState('');
  const [inviteDays, setInviteDays] = useState(7);
  const [inviteStatus, setInviteStatus] = useState('');
  const [inviteError, setInviteError] = useState('');
  const [copiedCode, setCopiedCode] = useState('');
  const [tmdbSnap, setTmdbSnap] = useState(() => getTmdbLogSnapshot());
  const [copiedTmdbLog, setCopiedTmdbLog] = useState(false);
  const [timerNowMs, setTimerNowMs] = useState(() => Date.now());
  const [activeQuickLinkId, setActiveQuickLinkId] = useState<string | null>(null);
  const [quickLinkQuery, setQuickLinkQuery] = useState('');
  const [quickLinkCandidates, setQuickLinkCandidates] = useState<TmdbSummaryItem[]>([]);
  const [quickLinkLoading, setQuickLinkLoading] = useState(false);
  const [quickLinkError, setQuickLinkError] = useState('');
  const [quickLinkSavingId, setQuickLinkSavingId] = useState<number | null>(null);
  const [showAllBulkBatches, setShowAllBulkBatches] = useState(false);

  useEffect(() => {
    setTmdbSnap(getTmdbLogSnapshot());
    return subscribeTmdbLog(() => setTmdbSnap(getTmdbLogSnapshot()));
  }, []);

  const isTmdbRunActive = Boolean(tmdbSnap.runStats?.active);
  useEffect(() => {
    if (!isTmdbRunActive) return;
    setTimerNowMs(Date.now());
    const id = window.setInterval(() => setTimerNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [isTmdbRunActive]);

  const formatTimerDuration = (ms: number): string => {
    const totalSec = Math.max(0, Math.round(ms / 1000));
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}s`;
    if (m > 0) return `${m}m ${String(s).padStart(2, '0')}s`;
    return `${s}s`;
  };

  const loadInvites = useCallback(async () => {
    if (!adminInvitesEnabled) return;
    setLoadingInvites(true);
    try {
      const res = await listAdminInvites();
      setInvitesReady(res.tablesReady);
      setInvites(res.invites);
      setInviteError('');
    } catch (err) {
      setInviteError(
        err instanceof Error ? err.message : 'Não foi possível carregar convites.',
      );
    } finally {
      setLoadingInvites(false);
    }
  }, [adminInvitesEnabled]);

  useEffect(() => {
    void loadInvites();
  }, [loadInvites]);

  async function handleCreateInvite(e: React.FormEvent) {
    e.preventDefault();
    setBusy('invite');
    setInviteStatus('');
    setInviteError('');
    try {
      const created = await createAdminInvite({
        email: inviteEmail,
        note: inviteNote,
        expiresDays: inviteDays,
      });
      setInvites((prev) => [created, ...prev]);
      setInvitesReady(true);
      setInviteEmail('');
      setInviteNote('');
      setInviteStatus(`Convite ${created.code} gerado.`);
    } catch (err) {
      setInviteError(err instanceof Error ? err.message : 'Falha ao gerar convite.');
    } finally {
      setBusy(null);
    }
  }

  async function handleCopyInviteLink(code: string) {
    const baseUrl =
      typeof window !== 'undefined' && window.location.origin
        ? `${window.location.origin}${window.location.pathname}`
        : 'https://mjohlnir.github.io/';
    const link = `${baseUrl}?invite=${encodeURIComponent(code)}`;
    try {
      await navigator.clipboard.writeText(link);
      setCopiedCode(code);
      window.setTimeout(() => setCopiedCode((cur) => (cur === code ? '' : cur)), 2500);
    } catch {
      setInviteStatus(`Link do convite: ${link}`);
    }
  }

  const counts = useMemo(
    () => ({
      error: issues.filter((i) => i.severity === 'error').length,
      warning: issues.filter((i) => i.severity === 'warning').length,
      info: issues.filter((i) => i.severity === 'info').length,
    }),
    [issues],
  );

  const filtered = useMemo(
    () =>
      issues.filter(
        (i) =>
          (severityFilter === 'all' || i.severity === severityFilter) &&
          (categoryFilter === 'all' || i.category === categoryFilter),
      ),
    [issues, severityFilter, categoryFilter],
  );

  const coverDiagnosis = useMemo(() => {
    const allGroups: Array<{ group: AnimeSeriesGroup; kind: 'Filme' | 'Série' }> = [
      ...movieGroups.map((group) => ({ group, kind: 'Filme' as const })),
      ...seriesGroups.map((group) => ({ group, kind: 'Série' as const })),
    ];
    let withCover = 0;
    let missingCover = 0;
    const reasonCounts: Record<CoverDiagnosisReason, number> = {
      erro_busca: 0,
      manual_sem_capa: 0,
      tmdb_sem_poster: 0,
      revisao_candidatos: 0,
      sem_match_atual: 0,
      unmatched_antigo: 0,
      revalidar_versao: 0,
      nunca_buscado: 0,
      titulo_invalido: 0,
    };
    const items: Array<{
      id: string;
      title: string;
      kind: 'Filme' | 'Série';
      provider: string;
      reason: CoverDiagnosisReason;
      detail: string;
    }> = [];

    for (const { group, kind } of allGroups) {
      const savedMeta = animeMetadata[group.id];
      const cached = tmdbCoverCache[group.id];
      const outcome = tmdbSnap.outcomes[group.id];
      const hasTmdbPoster = Boolean(cached && !cached.unmatched && isSafeHttpUrl(cached.url));
      const hasThumb = Boolean(getGroupLatestThumbnail(group.rows));
      const hasAnyCover = hasTmdbPoster || hasThumb;
      const manualId = savedMeta?.tmdbId;
      const provider = formatWatchProviderLabel(resolvePrimaryStreamingProvider(group.rows));

      let reason: CoverDiagnosisReason | null = null;
      let detail = '';

      if (hasAnyCover) {
        withCover++;
        if (!manualId && cached && !cached.unmatched && cached.id && (cached.matcherVersion ?? 1) < TMDB_MATCHER_VERSION) {
          reason = 'revalidar_versao';
          detail = `Match atual salvo na v${cached.matcherVersion ?? 1} (#${cached.id} ${cached.title || ''})`;
        }
      } else {
        missingCover++;
        const cachedDiagLine =
          outcome?.diagnostic
            ? formatTmdbDiagnosticLine(outcome.diagnostic)
            : cached?.lastQueryRaw || (Array.isArray(cached?.endpointsTried) && cached.endpointsTried.length > 0)
              ? formatTmdbDiagnosticLine({
                  query_raw: cached.lastQueryRaw || group.title,
                  query_cleaned: cached.lastQueryCleaned || group.title,
                  endpoints_tried: cached.endpointsTried || [],
                  candidates_count: cached.candidatesCount ?? 0,
                  http_status_or_error: cached.lastError ?? null,
                  review_status:
                    cached.reviewStatus || (cached.unmatched ? 'unmatched' : 'matched'),
                })
              : '';
        if (
          outcome &&
          (outcome.status === 'error' || outcome.status === 'unavailable') &&
          !outcome.detail.includes('sem imagem de pôster')
        ) {
          reason = 'erro_busca';
          detail = cachedDiagLine && !outcome.detail.includes('query_raw=')
            ? `${outcome.detail} · ${cachedDiagLine}`
            : outcome.detail;
        } else if (manualId) {
          reason = 'manual_sem_capa';
          detail = `TMDB #${manualId} vinculado manualmente, mas o card está sem imagem`;
        } else if ((isUnidentifiedWatchTitle(group.title) || isNonWorkNoiseTitle(group.title)) && !cached?.id) {
          reason = 'titulo_invalido';
          detail = isNonWorkNoiseTitle(group.title)
            ? 'Ruído genérico ou transmissão não-obra (ignorado na revisão)'
            : 'Título não identificado na importação';
        } else if (cached && !cached.unmatched && cached.id && !isSafeHttpUrl(cached.url)) {
          reason = 'tmdb_sem_poster';
          detail = `TMDB #${cached.id} (${cached.title || group.title}) sem URL de pôster`;
        } else if (
          cached?.reviewStatus === 'candidate_found' ||
          cached?.reviewStatus === 'ambiguous_review' ||
          outcome?.status === 'candidate_found' ||
          outcome?.status === 'ambiguous_review'
        ) {
          reason = 'revisao_candidatos';
          const statusTag =
            cached?.reviewStatus === 'ambiguous_review' || outcome?.status === 'ambiguous_review'
              ? 'ambiguous_review'
              : 'candidate_found';
          const summaryPart = cached?.candidateSummary ? ` · ${cached.candidateSummary}` : '';
          detail = outcome?.detail || `${statusTag} (${cached?.candidatesCount ?? 0} candidato(s))${summaryPart}${cachedDiagLine ? ` · ${cachedDiagLine}` : ''}`;
        } else if (cached?.unmatched && (cached.matcherVersion ?? 1) >= TMDB_MATCHER_VERSION) {
          reason = 'sem_match_atual';
          detail =
            outcome?.detail ||
            (cachedDiagLine
              ? `0 candidatos após movie/tv/multi · ${cachedDiagLine}`
              : `0 candidatos retornados na busca v${TMDB_MATCHER_VERSION}`);
        } else if (cached?.unmatched && (cached.matcherVersion ?? 1) < TMDB_MATCHER_VERSION) {
          reason = 'unmatched_antigo';
          detail = `Salvo como sem match na v${cached.matcherVersion ?? 1} — pronto para reprocessar`;
        } else {
          reason = 'nunca_buscado';
          detail = outcome?.detail || 'Aguardando fila automática ou reprocessamento';
        }
      }

      if (reason) {
        reasonCounts[reason]++;
        items.push({ id: group.id, title: group.title, kind, provider, reason, detail });
      }
    }

    const reasonOrder: CoverDiagnosisReason[] = [
      'erro_busca',
      'manual_sem_capa',
      'tmdb_sem_poster',
      'revisao_candidatos',
      'sem_match_atual',
      'unmatched_antigo',
      'nunca_buscado',
      'revalidar_versao',
      'titulo_invalido',
    ];
    items.sort((a, b) => reasonOrder.indexOf(a.reason) - reasonOrder.indexOf(b.reason) || a.title.localeCompare(b.title, 'pt-BR'));

    return {
      total: allGroups.length,
      withCover,
      missingCover,
      outdatedCount: reasonCounts.revalidar_versao,
      reasonCounts,
      reasonOrder,
      items,
    };
  }, [movieGroups, seriesGroups, animeMetadata, tmdbCoverCache, tmdbSnap.outcomes]);

  const historyIntegrity = useMemo(
    () =>
      analyzeWatchHistoryIntegrity([...movieGroups, ...seriesGroups], {
        seriesGroups,
        tmdbCoverCache,
      }),
    [movieGroups, seriesGroups, tmdbCoverCache],
  );

  const bulkWatchedBatches = useMemo(
    () =>
      detectBulkWatchedStreamingBatches([...seriesGroups, ...movieGroups], {
        minBatchSize: 3,
        overrides: activityDateOverrides,
      }),
    [seriesGroups, movieGroups, activityDateOverrides],
  );

  const exceptionQueue = useMemo(() => {
    const allGroups: Array<{ group: AnimeSeriesGroup; kind: 'Filme' | 'Série'; expectedType: 'movie' | 'tv' }> = [
      ...movieGroups.map((group) => ({ group, kind: 'Filme' as const, expectedType: 'movie' as const })),
      ...seriesGroups.map((group) => ({ group, kind: 'Série' as const, expectedType: 'tv' as const })),
    ];
    const out: Array<{
      id: string;
      group: AnimeSeriesGroup;
      title: string;
      kind: 'Filme' | 'Série';
      expectedType: 'movie' | 'tv';
      provider: string;
      tag: 'Ambíguo' | 'Candidato' | 'Conflito streaming';
      badgeClass: string;
      detail: string;
    }> = [];

    for (const { group, kind, expectedType } of allGroups) {
      const savedMeta = animeMetadata[group.id];
      if (savedMeta?.tmdbId) continue; // Preserva 100% dos vínculos manuais já feitos
      if (isNonWorkNoiseTitle(group.title)) continue; // Ignora ruído genérico/esportes/jornais

      const cached = tmdbCoverCache[group.id];
      const outcome = tmdbSnap.outcomes[group.id];
      const provider = formatWatchProviderLabel(resolvePrimaryStreamingProvider(group.rows));
      const conflictMsg = detectMultiStreamingConflict(group);
      const isAmbiguous =
        cached?.reviewStatus === 'ambiguous_review' || outcome?.status === 'ambiguous_review';
      const isCandidate =
        cached?.reviewStatus === 'candidate_found' || outcome?.status === 'candidate_found';
      const hasTmdbPoster = Boolean(cached && !cached.unmatched && isSafeHttpUrl(cached.url));
      const hasThumb = Boolean(getGroupLatestThumbnail(group.rows));
      const hasAnyCover = hasTmdbPoster || hasThumb;

      if (conflictMsg) {
        out.push({
          id: group.id,
          group,
          title: group.title,
          kind,
          expectedType,
          provider,
          tag: 'Conflito streaming',
          badgeClass: 'bg-rose-500/15 text-rose-200 border-rose-500/35',
          detail: conflictMsg,
        });
      } else if (!hasAnyCover && (isAmbiguous || isCandidate)) {
        out.push({
          id: group.id,
          group,
          title: group.title,
          kind,
          expectedType,
          provider,
          tag: isAmbiguous ? 'Ambíguo' : 'Candidato',
          badgeClass: 'bg-cyan-500/15 text-cyan-200 border-cyan-500/35',
          detail:
            outcome?.detail ||
            `${cached?.candidatesCount ?? 0} candidato(s) no TMDB aguardando escolha${cached?.candidateSummary ? `: ${cached.candidateSummary}` : ''}`,
        });
      }
    }

    return out.sort((a, b) => a.title.localeCompare(b.title, 'pt-BR'));
  }, [movieGroups, seriesGroups, animeMetadata, tmdbCoverCache, tmdbSnap.outcomes]);

  const retestReviewCount = useMemo(() => {
    const allGroups = [...movieGroups, ...seriesGroups];
    let count = 0;
    for (const group of allGroups) {
      const savedMeta = animeMetadata[group.id];
      if (savedMeta?.tmdbId) continue;
      if (isUnidentifiedWatchTitle(group.title) || isNonWorkNoiseTitle(group.title)) continue;
      const cached = tmdbCoverCache[group.id];
      const hasPoster = Boolean(cached && !cached.unmatched && isSafeHttpUrl(cached.url));
      const hasThumb = Boolean(getGroupLatestThumbnail(group.rows));
      if (hasPoster || hasThumb) continue;
      const cachedVer = cached?.matcherVersion ?? 1;
      const titleUnchanged = Boolean(
        !cached?.lastQueryRaw ||
          cached.lastQueryRaw.trim().toLowerCase() === group.title.trim().toLowerCase(),
      );
      const alreadyConfirmedNoPoster = Boolean(
        cached && cachedVer >= TMDB_MATCHER_VERSION && cached.id && !cached.url && titleUnchanged,
      );
      if (alreadyConfirmedNoPoster) continue;
      if (
        cached &&
        (cached.unmatched ||
          cached.reviewStatus === 'candidate_found' ||
          cached.reviewStatus === 'ambiguous_review')
      ) {
        count++;
      }
    }
    return count;
  }, [movieGroups, seriesGroups, animeMetadata, tmdbCoverCache]);

  async function runQuickLinkSearch(
    group: AnimeSeriesGroup,
    expectedType: 'movie' | 'tv',
    queryText: string,
  ) {
    const clean = queryText.trim();
    if (clean.length < 2) return;
    setQuickLinkLoading(true);
    setQuickLinkError('');
    try {
      const baseMeta = aggregateWatchGroupMeta(group);
      const cached = tmdbCoverCache[group.id];
      const res = await runUnifiedTmdbSearchPipeline({
        title: clean,
        year: baseMeta.year ?? null,
        expectedType,
        originalTitle: cached?.originalTitle ?? null,
        originalLanguage: cached?.originalLanguage ?? null,
        mode: 'manual',
      });
      if (!res.configured) {
        setQuickLinkCandidates([]);
        setQuickLinkError('TMDB não configurado no servidor.');
      } else if (res.searchFailed && res.candidates.length === 0) {
        setQuickLinkCandidates([]);
        setQuickLinkError(res.diagnostic.http_status_or_error || res.error || 'Erro ao buscar no TMDB.');
      } else {
        setQuickLinkCandidates(res.candidates.slice(0, 6));
        if (res.candidates.length === 0) {
          setQuickLinkError('Nenhum candidato encontrado para este título.');
        }
      }
    } catch (err) {
      setQuickLinkError(err instanceof Error ? err.message : 'Falha ao buscar no TMDB.');
    } finally {
      setQuickLinkLoading(false);
    }
  }

  const filteredCoverItems = useMemo(
    () =>
      coverReasonFilter === 'all'
        ? coverDiagnosis.items
        : coverDiagnosis.items.filter((i) => i.reason === coverReasonFilter),
    [coverDiagnosis.items, coverReasonFilter],
  );

  function buildFullDiagnosticExport(): string {
    const header = [
      `=== AUTODIAGNÓSTICO DE CAPAS TMDB (v${TMDB_MATCHER_VERSION}) ===`,
      `Total (Filmes + Séries): ${coverDiagnosis.total}`,
      `Com capa: ${coverDiagnosis.withCover}`,
      `Sem capa: ${coverDiagnosis.missingCover}`,
      `Aguardando revalidação (< v${TMDB_MATCHER_VERSION}): ${coverDiagnosis.outdatedCount}`,
      '',
      '--- Motivos ---',
      ...coverDiagnosis.reasonOrder
        .filter((r) => coverDiagnosis.reasonCounts[r] > 0)
        .map((r) => `- ${COVER_REASON_META[r].shortLabel}: ${coverDiagnosis.reasonCounts[r]}`),
      '',
      '--- Obras com pendência (até 80) ---',
      ...coverDiagnosis.items
        .slice(0, 80)
        .map((i) => `[${i.kind} · ${i.provider}] ${i.title} → ${COVER_REASON_META[i.reason].shortLabel} (${i.detail})`),
      '',
      '--- Log TMDB ao vivo ---',
      ...(tmdbSnap.lines.length > 0 ? tmdbSnap.lines : ['(sem eventos registrados nesta sessão)']),
    ];
    return header.join('\n');
  }

  return (
    <div className="space-y-6">
      {/* Header & Safe Repair Actions */}
      <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-white/[0.07] bg-[#111824] p-5">
        <div className="space-y-1">
          <h2 className="font-display text-base font-semibold text-white">
            Integridade dos dados sincronizados
          </h2>
          <p className="text-xs text-[#9eb0c7]">
            Capítulos, autoria, notas, datas e vínculos de reprodução.
          </p>
        </div>

        <div className="flex flex-wrap gap-2.5">
          <button
            type="button"
            disabled={busy !== null}
            onClick={async () => {
              setBusy('staff');
              try {
                await onRefreshMissingStaff();
              } finally {
                setBusy(null);
              }
            }}
            className="inline-flex items-center gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3.5 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-500/20 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${busy === 'staff' ? 'animate-spin' : ''}`} />
            Atualizar autoria ausente
          </button>

          <button
            type="button"
            disabled={busy !== null}
            onClick={async () => {
              setBusy('chapters');
              try {
                await onRefreshChapterSources();
              } finally {
                setBusy(null);
              }
            }}
            className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-[#0b1019] px-3.5 py-2 text-xs font-semibold text-[#e2e8f0] hover:border-[#eab56b]/50 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${busy === 'chapters' ? 'animate-spin' : ''}`} />
            Reverificar capítulos
          </button>
        </div>
      </section>

      {/* Centralized TMDB Self-Diagnosis, Missing Cover Breakdown & Live Log */}
      <section className="space-y-4 rounded-2xl border border-violet-400/25 bg-[#111824] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <Terminal className="h-4 w-4 text-violet-300" aria-hidden="true" />
              <h2 className="font-display text-base font-semibold text-white">
                Autodiagnóstico e Log TMDB (v{TMDB_MATCHER_VERSION})
              </h2>
              <span
                className={`rounded px-2 py-0.5 text-[10px] font-semibold ${
                  tmdbSnap.status === 'running'
                    ? 'bg-violet-400/20 text-violet-200'
                    : tmdbSnap.status === 'unavailable'
                      ? 'bg-rose-500/20 text-rose-200'
                      : 'bg-white/10 text-[#cbd5e1]'
                }`}
              >
                {tmdbSnap.status === 'running'
                  ? `buscando capas…${tmdbSnap.progressLabel ? ` (${tmdbSnap.progressLabel})` : ''}`
                  : tmdbSnap.status === 'unavailable'
                    ? 'TMDB indisponível no servidor'
                    : 'ocioso'}
              </span>
            </div>
            <p className="text-xs text-[#9eb0c7]">
              Mostra quantas capas realmente faltam em Filmes e Séries, o motivo de cada uma e reprocessa apenas as pendentes (ignorando tudo que já possui capa).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onReprocessMissingTmdb && (
              <button
                type="button"
                disabled={busy !== null || tmdbSnap.status === 'running'}
                onClick={async () => {
                  setBusy('tmdb');
                  try {
                    await onReprocessMissingTmdb();
                  } finally {
                    setBusy(null);
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-violet-400/40 bg-violet-400/15 px-3 py-1.5 text-xs font-semibold text-violet-200 hover:bg-violet-400/25 disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${busy === 'tmdb' || tmdbSnap.status === 'running' ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>Reprocessar somente faltantes</span>
              </button>
            )}
            {onRetestReviewItems && (
              <button
                type="button"
                disabled={busy !== null || tmdbSnap.status === 'running' || retestReviewCount === 0}
                onClick={async () => {
                  setBusy('tmdb-retest');
                  try {
                    await onRetestReviewItems();
                  } finally {
                    setBusy(null);
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-400/40 bg-cyan-400/15 px-3 py-1.5 text-xs font-semibold text-cyan-200 hover:bg-cyan-400/25 disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${busy === 'tmdb-retest' ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>Retestar revisão / sem resultado ({retestReviewCount})</span>
              </button>
            )}
            {onCancelReprocessTmdb && tmdbSnap.runStats?.active && (
              <button
                type="button"
                onClick={() => onCancelReprocessTmdb()}
                className="rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 py-1.5 text-xs font-semibold text-rose-200 hover:bg-rose-500/25"
              >
                Parar
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                try {
                  void navigator.clipboard.writeText(buildFullDiagnosticExport());
                  setCopiedTmdbLog(true);
                  window.setTimeout(() => setCopiedTmdbLog(false), 1800);
                } catch {
                  // ignore clipboard errors
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#0b1019] px-3 py-1.5 text-xs font-semibold text-[#cbd5e1] hover:border-white/25"
            >
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{copiedTmdbLog ? 'Copiado!' : 'Copiar diagnóstico'}</span>
            </button>
            <button
              type="button"
              onClick={() => clearTmdbLogs()}
              className="rounded-lg border border-white/10 bg-[#0b1019] px-3 py-1.5 text-xs font-semibold text-[#9eb0c7] hover:text-white"
            >
              Limpar log
            </button>
          </div>
        </div>

        {/* Live Reprocessing Progress Bar, Timers & Counters */}
        {tmdbSnap.runStats && (() => {
          const stats = tmdbSnap.runStats;
          const remaining = Math.max(0, stats.total - stats.processed);
          const startedAt = stats.startedAt ?? 0;
          const endRef = stats.active ? timerNowMs : (stats.finishedAt ?? timerNowMs);
          const elapsedMs = startedAt > 0 ? Math.max(0, endRef - startedAt) : 0;
          const etaMs =
            stats.active && startedAt > 0 && stats.processed >= 3 && remaining > 0
              ? Math.round((elapsedMs / stats.processed) * remaining)
              : null;
          return (
            <div className="space-y-2.5 rounded-xl border border-violet-400/30 bg-[#0b1019] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-white">
                  {stats.active
                    ? 'Reprocessando faltantes ao vivo…'
                    : stats.cancelled
                      ? 'Reprocessamento interrompido'
                      : 'Último reprocessamento concluído'}
                </span>
                <span className="tabular-nums text-[#cbd5e1]">
                  {stats.total > 0
                    ? `${stats.processed} / ${stats.total} (${Math.round(
                        (stats.processed / stats.total) * 100,
                      )}%)`
                    : 'Preparando…'}
                </span>
              </div>
              {stats.total > 0 && (
                <div className="h-2 overflow-hidden rounded-full bg-white/10">
                  <div
                    className="h-full rounded-full bg-violet-400 transition-all duration-300"
                    style={{
                      width: `${Math.min(
                        100,
                        Math.round((stats.processed / stats.total) * 100),
                      )}%`,
                    }}
                  />
                </div>
              )}
              <div className="grid grid-cols-2 gap-2 text-[11px] sm:grid-cols-7">
                <div className="rounded-lg border border-emerald-500/20 bg-emerald-500/10 px-2.5 py-1.5">
                  <span className="text-emerald-200/80">Resolvidas auto: </span>
                  <strong className="tabular-nums text-emerald-300">{stats.resolved}</strong>
                </div>
                <div className="rounded-lg border border-sky-500/20 bg-sky-500/10 px-2.5 py-1.5">
                  <span className="text-sky-200/80">Auto-pendentes: </span>
                  <strong className="tabular-nums text-sky-200">
                    {stats.autoPendingCount ?? 0}
                  </strong>
                </div>
                <div className="rounded-lg border border-cyan-500/20 bg-cyan-500/10 px-2.5 py-1.5">
                  <span className="text-cyan-200/80">Exceções humanas: </span>
                  <strong className="tabular-nums text-cyan-200">
                    {stats.exceptionsCount ?? exceptionQueue.length}
                  </strong>
                </div>
                <div className="rounded-lg border border-amber-500/20 bg-amber-500/10 px-2.5 py-1.5">
                  <span className="text-amber-200/80">Sem imagem: </span>
                  <strong className="tabular-nums text-amber-300">
                    {stats.noPosterCount ?? 0}
                  </strong>
                </div>
                <div className="rounded-lg border border-rose-500/20 bg-rose-500/10 px-2.5 py-1.5">
                  <span className="text-rose-200/80">Erros: </span>
                  <strong className="tabular-nums text-rose-300">{stats.failed}</strong>
                </div>
                <div className="rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1.5">
                  <span className="text-[#9eb0c7]">Faltam: </span>
                  <strong className="tabular-nums text-white">{remaining}</strong>
                </div>
                <div className="rounded-lg border border-violet-400/25 bg-violet-500/10 px-2.5 py-1.5">
                  <span className="text-violet-200/80">Tempo: </span>
                  <strong className="tabular-nums text-violet-200">
                    {startedAt > 0 ? formatTimerDuration(elapsedMs) : '0s'}
                    {stats.active && etaMs !== null ? ` (~${formatTimerDuration(etaMs)})` : ''}
                  </strong>
                </div>
              </div>
              {stats.currentLabel && (
                <p className="truncate text-[11px] text-[#9eb0c7]">
                  <span className="text-[#7c8da5]">Agora: </span>
                  {stats.currentLabel}
                </p>
              )}
            </div>
          );
        })()}

        {/* Cover Diagnosis KPIs */}
        {coverDiagnosis.total > 0 && (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-xl border border-white/[0.07] bg-[#0b1019] p-3.5">
              <p className="tabular-nums text-xl font-bold text-white">{coverDiagnosis.total}</p>
              <p className="mt-0.5 text-[11px] text-[#8d9fb6]">Filmes e séries no total</p>
            </div>
            <div className="rounded-xl border border-emerald-500/25 bg-[#0b1019] p-3.5">
              <p className="tabular-nums text-xl font-bold text-emerald-300">{coverDiagnosis.withCover}</p>
              <p className="mt-0.5 text-[11px] text-[#8d9fb6]">Com capa carregada</p>
            </div>
            <div className="rounded-xl border border-rose-500/25 bg-[#0b1019] p-3.5">
              <p className="tabular-nums text-xl font-bold text-rose-300">{coverDiagnosis.missingCover}</p>
              <p className="mt-0.5 text-[11px] text-[#8d9fb6]">Sem capa agora</p>
            </div>
            <div className="rounded-xl border border-sky-500/25 bg-[#0b1019] p-3.5">
              <p className="tabular-nums text-xl font-bold text-sky-300">{coverDiagnosis.outdatedCount}</p>
              <p className="mt-0.5 text-[11px] text-[#8d9fb6]">Para revalidar (&lt; v{TMDB_MATCHER_VERSION})</p>
            </div>
          </div>
        )}

        {/* Short Human Exceptions Queue (conflicts & ambiguous/candidate items only) */}
        <div className="space-y-2.5 rounded-xl border border-cyan-400/25 bg-[#0b1019] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="space-y-0.5">
              <h3 className="text-xs font-semibold text-white">
                Fila de exceções curtas ({exceptionQueue.length})
              </h3>
              <p className="text-[11px] text-[#8d9fb6]">
                Apenas conflitos reais de múltiplos streamings ou itens ambíguos que exigem decisão manual.
              </p>
            </div>
          </div>

          {exceptionQueue.length === 0 ? (
            <p className="text-[11px] text-emerald-300/90">
              Nenhuma exceção humana pendente agora.
            </p>
          ) : (
            <div className="max-h-80 divide-y divide-white/[0.06] overflow-y-auto rounded-lg border border-white/[0.06] bg-[#070b11]">
              {exceptionQueue.map((exc) => {
                const isOpen = activeQuickLinkId === exc.id;
                return (
                  <div key={exc.id} className="space-y-2 px-3.5 py-2.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2.5">
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="truncate font-semibold text-white">{exc.title}</span>
                          <span className="text-[10px] font-medium text-[#7c8da5]">
                            {exc.kind} · {exc.provider}
                          </span>
                          <span
                            className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${exc.badgeClass}`}
                          >
                            {exc.tag}
                          </span>
                        </div>
                        <p className="text-[11px] text-[#8d9fb6]">{exc.detail}</p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {onQuickLinkTmdb && (
                          <button
                            type="button"
                            onClick={() => {
                              if (isOpen) {
                                setActiveQuickLinkId(null);
                                return;
                              }
                              setActiveQuickLinkId(exc.id);
                              setQuickLinkQuery(exc.title);
                              setQuickLinkCandidates([]);
                              setQuickLinkError('');
                              void runQuickLinkSearch(exc.group, exc.expectedType, exc.title);
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-violet-400/40 bg-violet-400/15 px-2.5 py-1 text-[11px] font-semibold text-violet-200 hover:bg-violet-400/25"
                          >
                            <Link2 className="h-3 w-3" aria-hidden="true" />
                            <span>{isOpen ? 'Fechar' : 'Vincular TMDB'}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onOpenAnimeSeries(exc.id)}
                          className="rounded-lg border border-white/10 bg-[#111824] px-2.5 py-1 text-[11px] font-medium text-[#e2e8f0] hover:border-violet-400/50"
                        >
                          Inspecionar
                        </button>
                      </div>
                    </div>

                    {isOpen && onQuickLinkTmdb && (
                      <div className="space-y-2 rounded-lg border border-white/10 bg-[#0b1019] p-2.5">
                        <form
                          className="flex flex-wrap gap-2"
                          onSubmit={(e) => {
                            e.preventDefault();
                            void runQuickLinkSearch(exc.group, exc.expectedType, quickLinkQuery);
                          }}
                        >
                          <input
                            type="text"
                            value={quickLinkQuery}
                            onChange={(e) => setQuickLinkQuery(e.target.value)}
                            placeholder="Buscar título no TMDB…"
                            className="min-w-0 flex-1 rounded-md border border-white/10 bg-[#070b11] px-2.5 py-1 text-[11px] text-white"
                          />
                          <button
                            type="submit"
                            disabled={quickLinkLoading}
                            className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-[#111824] px-2.5 py-1 text-[11px] font-semibold text-[#e2e8f0] hover:border-violet-400/50 disabled:opacity-50"
                          >
                            <Search className="h-3 w-3" aria-hidden="true" />
                            <span>{quickLinkLoading ? 'Buscando…' : 'Buscar'}</span>
                          </button>
                        </form>
                        {quickLinkError && (
                          <p className="text-[11px] text-amber-200">{quickLinkError}</p>
                        )}
                        {quickLinkCandidates.length > 0 && (
                          <div className="divide-y divide-white/[0.06] rounded-md border border-white/[0.06]">
                            {quickLinkCandidates.map((cand) => (
                              <div
                                key={`${cand.mediaType}:${cand.id}`}
                                className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-[11px]"
                              >
                                <div className="min-w-0 flex-1 truncate">
                                  <span className="font-semibold text-white">{cand.title}</span>
                                  {cand.year ? <span className="text-[#8d9fb6]"> ({cand.year})</span> : null}
                                  <span className="ml-1.5 text-[10px] text-[#7c8da5]">
                                    [{cand.mediaType} #{cand.id}]
                                  </span>
                                </div>
                                <button
                                  type="button"
                                  disabled={quickLinkSavingId !== null}
                                  onClick={async () => {
                                    setQuickLinkSavingId(cand.id);
                                    try {
                                      await onQuickLinkTmdb(exc.id, cand);
                                      setActiveQuickLinkId(null);
                                      setQuickLinkCandidates([]);
                                    } finally {
                                      setQuickLinkSavingId(null);
                                    }
                                  }}
                                  className="shrink-0 rounded-md bg-violet-400 px-2 py-0.5 text-[10px] font-bold text-[#120b24] hover:brightness-105 disabled:opacity-50"
                                >
                                  {quickLinkSavingId === cand.id ? 'Salvando…' : 'Vincular'}
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Reason Breakdown Chips */}
        {coverDiagnosis.items.length > 0 && (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setCoverReasonFilter('all')}
                className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition ${
                  coverReasonFilter === 'all'
                    ? 'border-violet-400/60 bg-violet-400/20 text-violet-100'
                    : 'border-white/10 bg-[#0b1019] text-[#9eb0c7] hover:text-white'
                }`}
              >
                Todos ({coverDiagnosis.items.length})
              </button>
              {coverDiagnosis.reasonOrder
                .filter((r) => coverDiagnosis.reasonCounts[r] > 0)
                .map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setCoverReasonFilter(r)}
                    className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition ${
                      coverReasonFilter === r
                        ? 'border-violet-400/60 bg-violet-400/20 text-violet-100'
                        : 'border-white/10 bg-[#0b1019] text-[#9eb0c7] hover:text-white'
                    }`}
                  >
                    {COVER_REASON_META[r].shortLabel} ({coverDiagnosis.reasonCounts[r]})
                  </button>
                ))}
            </div>

            <div className="max-h-72 divide-y divide-white/[0.06] overflow-y-auto rounded-xl border border-white/[0.06] bg-[#0b1019]">
              {filteredCoverItems.slice(0, 120).map((item) => (
                <div
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate font-semibold text-white">{item.title}</span>
                      <span className="text-[10px] font-medium text-[#7c8da5]">
                        {item.kind} · {item.provider}
                      </span>
                      <span
                        className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${COVER_REASON_META[item.reason].badgeClass}`}
                      >
                        {COVER_REASON_META[item.reason].shortLabel}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#8d9fb6]">{item.detail}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onOpenAnimeSeries(item.id)}
                    className="shrink-0 rounded-lg border border-white/10 bg-[#111824] px-2.5 py-1 text-[11px] font-medium text-[#e2e8f0] hover:border-violet-400/50"
                  >
                    Inspecionar
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        <pre className="max-h-64 overflow-auto rounded-xl border border-white/[0.06] bg-[#070b11] p-3.5 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-[#cbd5e1]">
          {tmdbSnap.lines.length > 0
            ? tmdbSnap.lines.join('\n')
            : 'Nenhuma busca registrada ainda nesta sessão. Abra Filmes/Séries ou clique em "Reprocessar faltantes" para executar a verificação agora.'}
        </pre>
      </section>

      {/* Compact Episode History Integrity Block */}
      <section className="space-y-4 rounded-2xl border border-white/[0.07] bg-[#111824] p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-0.5">
            <h2 className="font-display text-base font-semibold text-white">
              Integridade do histórico de episódios
            </h2>
            <p className="text-xs text-[#9eb0c7]">
              Verifica lacunas intermediárias na mesma temporada e divergências entre data de ordenação e última data registrada.
            </p>
          </div>
          <span className="tabular-nums text-[11px] font-medium text-[#7c8da5]">
            {historyIntegrity.totalGroups} grupos verificados
          </span>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="space-y-2.5 rounded-xl border border-white/[0.06] bg-[#0b1019] p-4">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-white">Grupos com lacunas de episódios</p>
              <span className="tabular-nums rounded bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-200">
                {historyIntegrity.gapGroupsCount} grupo(s) · {historyIntegrity.totalMissingEpisodes} ep. faltante(s)
              </span>
            </div>
            {historyIntegrity.gapSamples.length === 0 ? (
              <p className="text-[11px] text-[#7c8da5]">Nenhuma lacuna intermediária detectada.</p>
            ) : (
              <div className="divide-y divide-white/[0.06]">
                {historyIntegrity.gapSamples.map((sample) => (
                  <div key={sample.id} className="flex items-center justify-between gap-2 py-2 text-xs">
                    <div className="min-w-0">
                      <p className="truncate font-medium text-white">{sample.title}</p>
                      <p className="truncate text-[10px] text-[#8d9fb6]">
                        {sample.missingCount} faltante(s) · {sample.ranges.join(', ')}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onOpenAnimeSeries(sample.id)}
                      className="shrink-0 rounded-lg border border-white/10 bg-[#111824] px-2.5 py-1 text-[11px] font-medium text-[#e2e8f0] hover:border-violet-400/50"
                    >
                      Inspecionar
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="space-y-2.5 rounded-xl border border-white/[0.06] bg-[#0b1019] p-4">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-white">Divergência sortDate vs. última data</p>
              <span className="tabular-nums rounded bg-rose-500/15 px-2 py-0.5 text-[11px] font-semibold text-rose-200">
                {historyIntegrity.sortDivergenceCount} grupo(s)
              </span>
            </div>
            {historyIntegrity.sortDivergenceSamples.length === 0 ? (
              <p className="text-[11px] text-[#7c8da5]">Datas de ordenação alinhadas ao histórico.</p>
            ) : (
              <div className="divide-y divide-white/[0.06]">
                {historyIntegrity.sortDivergenceSamples.map((sample) => (
                  <div key={sample.id} className="flex items-center justify-between gap-2 py-2 text-xs">
                    <div className="min-w-0">
                      <p className="truncate font-medium text-white">{sample.title}</p>
                      <p className="tabular-nums truncate text-[10px] text-[#8d9fb6]">
                        sort: {sample.sortDay} · histórico: {sample.latestRowDay}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onOpenAnimeSeries(sample.id)}
                      className="shrink-0 rounded-lg border border-white/10 bg-[#111824] px-2.5 py-1 text-[11px] font-medium text-[#e2e8f0] hover:border-violet-400/50"
                    >
                      Inspecionar
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="space-y-2.5 rounded-xl border border-white/[0.06] bg-[#0b1019] p-4">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-white">Episódios soltos em Séries</p>
              <span className="tabular-nums rounded bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-200">
                {historyIntegrity.looseEpisodeCardsCount} card(s)
              </span>
            </div>
            {historyIntegrity.looseEpisodeSamples.length === 0 ? (
              <p className="text-[11px] text-[#7c8da5]">Nenhum episódio solto exibido como card.</p>
            ) : (
              <div className="divide-y divide-white/[0.06]">
                {historyIntegrity.looseEpisodeSamples.map((sample) => (
                  <div key={sample.id} className="flex items-center justify-between gap-2 py-2 text-xs">
                    <div className="min-w-0">
                      <p className="truncate font-medium text-white">{sample.title}</p>
                      <p className="truncate text-[10px] text-[#8d9fb6]">
                        série sugerida: {sample.showTitle}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onOpenAnimeSeries(sample.id)}
                      className="shrink-0 rounded-lg border border-white/10 bg-[#111824] px-2.5 py-1 text-[11px] font-medium text-[#e2e8f0] hover:border-violet-400/50"
                    >
                      Inspecionar
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="space-y-2.5 rounded-xl border border-white/[0.06] bg-[#0b1019] p-4">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-white">Filmes (TMDB movie) em Séries</p>
              <span className="tabular-nums rounded bg-rose-500/15 px-2 py-0.5 text-[11px] font-semibold text-rose-200">
                {historyIntegrity.moviesInSeriesCount} grupo(s)
              </span>
            </div>
            {historyIntegrity.moviesInSeriesSamples.length === 0 ? (
              <p className="text-[11px] text-[#7c8da5]">Nenhum filme com media_type movie em Séries.</p>
            ) : (
              <div className="divide-y divide-white/[0.06]">
                {historyIntegrity.moviesInSeriesSamples.map((sample) => (
                  <div key={sample.id} className="flex items-center justify-between gap-2 py-2 text-xs">
                    <div className="min-w-0">
                      <p className="truncate font-medium text-white">{sample.title}</p>
                      <p className="tabular-nums truncate text-[10px] text-[#8d9fb6]">
                        {sample.tmdbId ? `TMDB movie #${sample.tmdbId}` : 'TMDB movie'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onOpenAnimeSeries(sample.id)}
                      className="shrink-0 rounded-lg border border-white/10 bg-[#111824] px-2.5 py-1 text-[11px] font-medium text-[#e2e8f0] hover:border-violet-400/50"
                    >
                      Inspecionar
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Compact Jellyfin Bulk-Watched Suspected Batches Block */}
      <section className="space-y-3 rounded-2xl border border-amber-400/20 bg-[#111824] p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-0.5">
            <h2 className="font-display text-base font-semibold text-white">
              Marcação em lote suspeita (Jellyfin)
            </h2>
            <p className="text-xs text-[#9eb0c7]">
              3 ou mais registros na mesma obra e dia sem playhead positivo. Itens não confirmados perdem peso em &ldquo;Assistidos recentemente&rdquo; sem apagar eventos originais.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="tabular-nums rounded border border-amber-400/30 bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-200">
              {bulkWatchedBatches.count} obra(s) · {bulkWatchedBatches.jellyfinCount} Jellyfin
            </span>
          </div>
        </div>

        {bulkWatchedBatches.items.length === 0 ? (
          <p className="rounded-xl border border-white/[0.06] bg-[#0b1019] px-4 py-3 text-[11px] text-[#7c8da5]">
            Nenhuma marcação em lote suspeita detectada no catálogo.
          </p>
        ) : (
          <div className="overflow-hidden rounded-xl border border-white/[0.06] bg-[#0b1019]">
            <div className="divide-y divide-white/[0.06]">
              {(showAllBulkBatches
                ? bulkWatchedBatches.items
                : bulkWatchedBatches.items.slice(0, 10)
              ).map((item) => {
                const override =
                  activityDateOverrides[buildActivityDateOverrideKeyForGroup(item.groupId)];
                const overrideLabel =
                  override?.mode === 'past'
                    ? 'No passado'
                    : override?.mode === 'manual' && override.date
                      ? `Manual: ${formatOverrideDateShort(override.date)}`
                      : '';
                return (
                  <div
                    key={item.groupId}
                    className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="truncate font-medium text-white">{item.title}</p>
                        <span
                          className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${
                            item.isJellyfin
                              ? 'border-violet-400/30 bg-violet-500/15 text-violet-200'
                              : 'border-white/10 bg-white/[0.04] text-[#9eb0c7]'
                          }`}
                        >
                          {formatWatchProviderLabel(item.provider)}
                        </span>
                        {overrideLabel && (
                          <span className="rounded border border-emerald-400/30 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-medium text-emerald-200">
                            {overrideLabel}
                          </span>
                        )}
                      </div>
                      <p className="tabular-nums mt-0.5 text-[11px] text-[#8d9fb6]">
                        Lote em {formatIsoDate(item.batchDate)} · {item.itemCount} item(ns) no mesmo dia
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onOpenAnimeSeries(item.groupId)}
                      className="shrink-0 rounded-lg border border-white/10 bg-[#111824] px-2.5 py-1 text-[11px] font-medium text-[#e2e8f0] hover:border-violet-400/50"
                    >
                      Inspecionar
                    </button>
                  </div>
                );
              })}
            </div>
            {bulkWatchedBatches.items.length > 10 && (
              <div className="border-t border-white/[0.06] px-4 py-2 text-right">
                <button
                  type="button"
                  onClick={() => setShowAllBulkBatches((prev) => !prev)}
                  className="text-[11px] font-medium text-violet-300 hover:text-violet-200"
                >
                  {showAllBulkBatches
                    ? 'Mostrar menos'
                    : `Ver todas (${bulkWatchedBatches.items.length})`}
                </button>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Admin Invite Management Panel */}
      {adminInvitesEnabled && (
        <section className="space-y-4 rounded-2xl border border-[#eab56b]/25 bg-[#111824] p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <UserPlus className="h-4 w-4 text-[#eab56b]" aria-hidden="true" />
              <h2 className="font-display text-base font-semibold text-white">
                Convites de usuários (Admin)
              </h2>
            </div>
            <button
              type="button"
              disabled={loadingInvites}
              onClick={() => void loadInvites()}
              className="rounded-lg border border-white/10 bg-[#0b1019] px-2.5 py-1 text-[11px] font-medium text-[#cbd5e1] hover:text-white disabled:opacity-50"
            >
              {loadingInvites ? 'Atualizando…' : 'Atualizar lista'}
            </button>
          </div>

          {!invitesReady && (
            <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
              Aplique a migração SQL de perfis e convites no Supabase para habilitar convites persistentes.
            </p>
          )}

          <form onSubmit={handleCreateInvite} className="grid grid-cols-1 gap-3 sm:grid-cols-4">
            <input
              type="email"
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
              placeholder="E-mail do convidado (opcional)"
              className="rounded-lg border border-white/10 bg-[#090d14] px-3 py-2 text-xs text-white placeholder:text-[#64748b]"
            />
            <input
              type="text"
              value={inviteNote}
              onChange={(e) => setInviteNote(e.target.value)}
              placeholder="Observação (ex.: Convidado FDS)"
              maxLength={120}
              className="rounded-lg border border-white/10 bg-[#090d14] px-3 py-2 text-xs text-white placeholder:text-[#64748b]"
            />
            <select
              aria-label="Validade do convite"
              value={inviteDays}
              onChange={(e) => setInviteDays(Number(e.target.value))}
              className="rounded-lg border border-white/10 bg-[#090d14] px-3 py-2 text-xs text-white"
            >
              <option value={3}>Válido por 3 dias</option>
              <option value={7}>Válido por 7 dias</option>
              <option value={14}>Válido por 14 dias</option>
              <option value={30}>Válido por 30 dias</option>
            </select>
            <button
              type="submit"
              disabled={busy !== null || !invitesReady}
              className="rounded-lg bg-[#eab56b] px-4 py-2 text-xs font-bold text-[#140e06] transition hover:brightness-105 disabled:opacity-50"
            >
              {busy === 'invite' ? 'Gerando…' : 'Gerar convite'}
            </button>
          </form>

          {inviteError && (
            <p
              role="alert"
              className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200"
            >
              {inviteError}
            </p>
          )}

          {inviteStatus && (
            <p role="status" className="text-xs text-[#43c9bf]">
              {inviteStatus}
            </p>
          )}

          {invites.length > 0 && (
            <div className="divide-y divide-white/[0.06] overflow-hidden rounded-xl border border-white/[0.06] bg-[#0b1019]">
              {invites.map((inv) => {
                const statusLabel =
                  inv.status === 'accepted'
                    ? 'Aceito'
                    : inv.status === 'revoked'
                      ? 'Revogado'
                      : 'Pendente';
                return (
                  <div
                    key={inv.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs"
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <code className="font-mono font-semibold text-white">{inv.code}</code>
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                            inv.status === 'accepted'
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : inv.status === 'revoked'
                                ? 'bg-rose-500/15 text-rose-300'
                                : 'bg-amber-500/15 text-amber-200'
                          }`}
                        >
                          {statusLabel}
                        </span>
                        {inv.email && <span className="text-[#9eb0c7]">{inv.email}</span>}
                      </div>
                      <p className="text-[11px] text-[#7c8da5]">
                        {(() => {
                          if (inv.status === 'accepted') {
                            const name = (inv.accepted_by_name || '').trim();
                            const mail = (inv.accepted_by_email || inv.email || '').trim();
                            const who =
                              name && mail && name.toLowerCase() !== mail.toLowerCase()
                                ? `${name} (${mail})`
                                : name || mail || 'Usuário identificado';
                            const whenDate = inv.accepted_at ? new Date(inv.accepted_at) : null;
                            const whenStr =
                              whenDate && !Number.isNaN(whenDate.getTime())
                                ? whenDate.toLocaleString('pt-BR', {
                                    day: '2-digit',
                                    month: '2-digit',
                                    year: 'numeric',
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  })
                                : '';
                            return [
                              inv.note,
                              whenStr ? `Aceito por ${who} em ${whenStr}` : `Aceito por ${who}`,
                            ]
                              .filter(Boolean)
                              .join(' · ');
                          }
                          return [
                            inv.note,
                            inv.expires_at ? `Expira em ${formatIsoDate(inv.expires_at)}` : '',
                          ]
                            .filter(Boolean)
                            .join(' · ');
                        })()}
                      </p>
                    </div>

                    {inv.status === 'pending' && (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void handleCopyInviteLink(inv.code)}
                          className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-[#111824] px-2.5 py-1 text-[11px] font-medium text-[#cbd5e1] hover:border-[#43c9bf]/50 hover:text-white"
                        >
                          {copiedCode === inv.code ? (
                            <>
                              <Check className="h-3 w-3 text-emerald-400" aria-hidden="true" />
                              Copiado
                            </>
                          ) : (
                            <>
                              <Copy className="h-3 w-3" aria-hidden="true" />
                              Copiar link
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          aria-label={`Revogar convite ${inv.code}`}
                          onClick={async () => {
                            try {
                              await revokeAdminInvite(inv.id);
                              setInvites((prev) =>
                                prev.map((row) =>
                                  row.id === inv.id ? { ...row, status: 'revoked' } : row,
                                ),
                              );
                            } catch (err) {
                              setInviteStatus(
                                err instanceof Error ? err.message : 'Erro ao revogar.',
                              );
                            }
                          }}
                          className="rounded-md border border-white/10 bg-[#111824] p-1 text-rose-300 hover:border-rose-500/40"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Severity Cards */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-rose-500/25 bg-[#111824] p-4">
          <p className="tabular-nums text-2xl font-bold text-rose-300">{counts.error}</p>
          <p className="mt-0.5 text-xs text-[#8d9fb6]">Divergências críticas</p>
        </div>
        <div className="rounded-xl border border-amber-500/25 bg-[#111824] p-4">
          <p className="tabular-nums text-2xl font-bold text-amber-300">{counts.warning}</p>
          <p className="mt-0.5 text-xs text-[#8d9fb6]">Avisos de metadados / datas</p>
        </div>
        <div className="rounded-xl border border-white/10 bg-[#111824] p-4">
          <p className="tabular-nums text-2xl font-bold text-[#43c9bf]">{counts.info}</p>
          <p className="mt-0.5 text-xs text-[#8d9fb6]">Pendências informativas</p>
        </div>
      </div>

      {/* Filters */}
      <section className="flex flex-wrap items-center gap-3 rounded-xl border border-white/[0.07] bg-[#111824] p-4">
        <select
          aria-label="Filtrar por severidade"
          value={severityFilter}
          onChange={(e) => setSeverityFilter(e.target.value as 'all' | 'error' | 'warning' | 'info')}
          className="rounded-lg border border-white/10 bg-[#090d14] px-3 py-2 text-xs text-white"
        >
          <option value="all">Todas as severidades ({issues.length})</option>
          <option value="error">Somente erros ({counts.error})</option>
          <option value="warning">Somente avisos ({counts.warning})</option>
          <option value="info">Informativos ({counts.info})</option>
        </select>

        <select
          aria-label="Filtrar por categoria"
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="rounded-lg border border-white/10 bg-[#090d14] px-3 py-2 text-xs text-white"
        >
          <option value="all">Todas as categorias</option>
          <option value="progress">Progresso inconsistente</option>
          <option value="chapters">Referências de capítulos</option>
          <option value="metadata">Capas e autoria</option>
          <option value="crunchyroll">Histórico Crunchyroll</option>
          <option value="ratings">Avaliações e escalas</option>
          <option value="dates">Datas</option>
        </select>
      </section>

      {/* Issues List */}
      {filtered.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-2xl border border-white/[0.07] bg-[#111824] p-12 text-center">
          <CheckCircle2 className="h-8 w-8 text-emerald-400" aria-hidden="true" />
          <h3 className="font-display text-base font-semibold text-white">
            Nenhuma ocorrência encontrada neste filtro
          </h3>
        </div>
      ) : (
        <div className="divide-y divide-white/[0.06] overflow-hidden rounded-2xl border border-white/[0.07] bg-[#111824]">
          {filtered.slice(0, 120).map((issue) => (
            <div
              key={issue.id}
              className="flex flex-wrap items-center justify-between gap-4 px-5 py-3.5"
            >
              <div className="flex min-w-0 flex-1 items-start gap-3">
                {issue.severity === 'error' ? (
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />
                ) : issue.severity === 'warning' ? (
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
                ) : (
                  <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#43c9bf]" aria-hidden="true" />
                )}
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-white">{issue.title}</p>
                  <p className="mt-0.5 text-[11px] text-[#8d9fb6]">{issue.detail}</p>
                </div>
              </div>

              {(issue.anilistId || issue.seriesId) && (
                <button
                  type="button"
                  onClick={() => {
                    if (issue.seriesId) onOpenAnimeSeries(issue.seriesId);
                    else if (issue.mediaType === 'ANIME' && issue.anilistId) {
                      onOpenAnimeAniList(issue.anilistId);
                    } else if (issue.anilistId) {
                      onOpenManga(issue.anilistId);
                    }
                  }}
                  className="shrink-0 rounded-lg border border-white/10 bg-[#0b1019] px-3 py-1.5 text-xs font-medium text-[#e2e8f0] hover:border-[#eab56b]/50"
                >
                  Inspecionar
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
