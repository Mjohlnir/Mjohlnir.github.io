import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Info,
  RefreshCw,
  Trash2,
  UserPlus,
} from 'lucide-react';
import {
  createAdminInvite,
  listAdminInvites,
  revokeAdminInvite,
} from '@/src/lib/cloud';
import { formatIsoDate } from '@/src/lib/mediaHelpers';
import type { AtlasInviteRecord, AuditIssue } from '@/src/types/atlas';

interface DataAuditViewProps {
  issues: AuditIssue[];
  onRefreshMissingStaff: () => Promise<void>;
  onRefreshChapterSources: () => Promise<void>;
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
  onOpenManga,
  onOpenAnimeAniList,
  onOpenAnimeSeries,
  adminInvitesEnabled = true,
  initialInvites,
}: DataAuditViewProps) {
  const [severityFilter, setSeverityFilter] = useState<'all' | 'error' | 'warning' | 'info'>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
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
