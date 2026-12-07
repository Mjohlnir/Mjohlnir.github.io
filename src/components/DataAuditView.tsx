import { useMemo, useState } from 'react';
import { AlertCircle, AlertTriangle, CheckCircle2, Info, RefreshCw } from 'lucide-react';
import type { AuditIssue } from '@/src/types/atlas';

interface DataAuditViewProps {
  issues: AuditIssue[];
  onRefreshMissingStaff: () => Promise<void>;
  onRefreshChapterSources: () => Promise<void>;
  onOpenManga: (id: number) => void;
  onOpenAnimeAniList: (id: number) => void;
  onOpenAnimeSeries: (seriesId: string) => void;
}

export function DataAuditView({
  issues,
  onRefreshMissingStaff,
  onRefreshChapterSources,
  onOpenManga,
  onOpenAnimeAniList,
  onOpenAnimeSeries,
}: DataAuditViewProps) {
  const [severityFilter, setSeverityFilter] = useState<'all' | 'error' | 'warning' | 'info'>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [busy, setBusy] = useState<string | null>(null);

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

  return (
    <div className="space-y-6">
      {/* Header & Safe Repair Actions */}
      <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-white/[0.07] bg-[#111824] p-5">
        <div className="space-y-1">
          <h2 className="font-display text-base font-semibold text-white">
            Integridade dos dados locais e sincronizados
          </h2>
          <p className="text-xs text-[#9eb0c7]">
            Diagnóstico automático sem fabricar dados: verifica capítulos inconsistentes, autoria ausente, notas, datas e vínculos Crunchyroll.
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
