import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  Check,
  Copy,
  Crown,
  ExternalLink,
  Library,
  RefreshCw,
  Search,
  Shield,
  Trash2,
  Tv,
  UserCheck,
  UserPlus,
  Users,
  UserX,
} from 'lucide-react';
import { AdminUserLibraryPanel } from '@/src/components/AdminUserLibraryPanel';
import {
  buildSafeAniListProfileUrl,
  createAdminInvite,
  DEFAULT_ADMIN_PERMISSIONS,
  fetchAdminUserLibrary,
  listAdminInvites,
  listAdminUsers,
  revokeAdminInvite,
  updateAdminUser,
} from '@/src/lib/cloud';
import { formatIsoDate, formatWatchProviderLabel } from '@/src/lib/mediaHelpers';
import type {
  AtlasAdminUserLibraryResponse,
  AtlasInviteRecord,
  AtlasUserPermissions,
  AtlasUserRecord,
  AtlasUserRole,
  AtlasUserStatus,
} from '@/src/types/atlas';

type UserFilter = 'all' | 'admin' | 'member' | 'suspended' | 'imported' | 'anilist' | 'streaming' | 'empty';

interface AdminUsersViewProps {
  initialUsers?: AtlasUserRecord[];
  initialInvites?: AtlasInviteRecord[];
  initialLibraryData?: AtlasAdminUserLibraryResponse | null;
  initialViewingUserId?: string | null;
  onNotify?: (text: string, tone?: 'info' | 'error' | 'success') => void;
}

const PERMISSION_LABELS: Array<{
  key: keyof AtlasUserPermissions;
  label: string;
  hint: string;
}> = [
  {
    key: 'canAccessDiscover',
    label: 'Descobrir Obras',
    hint: 'Acesso às recomendações personalizadas',
  },
  {
    key: 'canImportExternal',
    label: 'Importar & Backup',
    hint: 'Acesso à importação, backup e restauração',
  },
  {
    key: 'canSyncLists',
    label: 'Sincronizar AniList / MAL',
    hint: 'Sincronização direta com serviços externos',
  },
  {
    key: 'canManageInvites',
    label: 'Gerar Convites',
    hint: 'Criar e revogar convites para novos usuários',
  },
  {
    key: 'canAccessAudit',
    label: 'Auditoria de Dados',
    hint: 'Visualizar painel técnico de integridade',
  },
];

function formatDateTimePt(iso?: string | null): string {
  if (!iso) return 'Nunca acessou';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getDraftKey(u: AtlasUserRecord): string {
  return u.user_id || u.email;
}

const UUID_RE = /^[0-9a-f-]{36}$/i;

function readViewUserParam(): string | null {
  if (typeof window === 'undefined') return null;
  const raw = new URLSearchParams(window.location.search).get('viewUser')?.trim() || '';
  return UUID_RE.test(raw) ? raw : null;
}

function writeViewUserParam(userId: string | null) {
  if (typeof window === 'undefined') return;
  const url = new URL(window.location.href);
  if (userId && UUID_RE.test(userId)) {
    url.searchParams.set('section', 'usuarios');
    url.searchParams.set('viewUser', userId);
  } else {
    url.searchParams.delete('viewUser');
  }
  window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
}

const ADMIN_SESSION_CACHE_TTL_MS = 15 * 60_000;
let sessionUsersSnapshot: {
  fetchedAt: number;
  users: AtlasUserRecord[];
  tablesReady: boolean;
  migrationReady: boolean;
} | null = null;
let sessionInvitesSnapshot: {
  fetchedAt: number;
  invites: AtlasInviteRecord[];
  tablesReady: boolean;
} | null = null;

function buildDraftsMap(usersList: AtlasUserRecord[]) {
  return Object.fromEntries(
    usersList.map((u) => [
      getDraftKey(u),
      { role: u.role, status: u.status, permissions: { ...u.permissions } },
    ]),
  );
}

export function AdminUsersView({
  initialUsers,
  initialInvites,
  initialLibraryData = null,
  initialViewingUserId = null,
  onNotify,
}: AdminUsersViewProps) {
  const cachedUsers =
    !initialUsers &&
    sessionUsersSnapshot &&
    Date.now() - sessionUsersSnapshot.fetchedAt < ADMIN_SESSION_CACHE_TTL_MS
      ? sessionUsersSnapshot
      : null;
  const cachedInvites =
    !initialInvites &&
    sessionInvitesSnapshot &&
    Date.now() - sessionInvitesSnapshot.fetchedAt < ADMIN_SESSION_CACHE_TTL_MS
      ? sessionInvitesSnapshot
      : null;

  const [invites, setInvites] = useState<AtlasInviteRecord[]>(
    initialInvites || cachedInvites?.invites || [],
  );
  const [invitesReady, setInvitesReady] = useState(cachedInvites ? cachedInvites.tablesReady : true);
  const [loadingInvites, setLoadingInvites] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteNote, setInviteNote] = useState('');
  const [inviteDays, setInviteDays] = useState(7);
  const [inviteBusy, setInviteBusy] = useState(false);
  const [inviteStatus, setInviteStatus] = useState('');
  const [inviteError, setInviteError] = useState('');
  const [copiedCode, setCopiedCode] = useState('');
  const [users, setUsers] = useState<AtlasUserRecord[]>(initialUsers || cachedUsers?.users || []);
  const [drafts, setDrafts] = useState<
    Record<string, { role: AtlasUserRole; status: AtlasUserStatus; permissions: AtlasUserPermissions }>
  >(() => buildDraftsMap(initialUsers || cachedUsers?.users || []));
  const [loading, setLoading] = useState(!initialUsers && !cachedUsers);
  const [tablesReady, setTablesReady] = useState(cachedUsers ? cachedUsers.tablesReady : true);
  const [migrationReady, setMigrationReady] = useState(cachedUsers ? cachedUsers.migrationReady : true);
  const [errorMsg, setErrorMsg] = useState('');
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<UserFilter>('all');
  const [savingId, setSavingId] = useState<string | null>(null);
  const [savedId, setSavedId] = useState<string | null>(null);

  const [viewingUserId, setViewingUserId] = useState<string | null>(
    initialViewingUserId && UUID_RE.test(initialViewingUserId)
      ? initialViewingUserId
      : initialLibraryData?.user.user_id || null,
  );
  const [libraryData, setLibraryData] = useState<AtlasAdminUserLibraryResponse | null>(
    initialLibraryData,
  );
  const [libraryLoading, setLibraryLoading] = useState(false);
  const [libraryError, setLibraryError] = useState('');

  const openUserLibrary = useCallback(async (userId: string) => {
    const cleanId = userId.trim();
    if (!UUID_RE.test(cleanId)) return;
    setViewingUserId(cleanId);
    setLibraryData(null);
    setLibraryError('');
    setLibraryLoading(true);
    writeViewUserParam(cleanId);
    try {
      const data = await fetchAdminUserLibrary(cleanId);
      setLibraryData(data);
    } catch (err) {
      setLibraryError(
        err instanceof Error ? err.message : 'Não foi possível carregar a biblioteca deste usuário.',
      );
    } finally {
      setLibraryLoading(false);
    }
  }, []);

  const closeUserLibrary = useCallback(() => {
    setViewingUserId(null);
    setLibraryData(null);
    setLibraryError('');
    setLibraryLoading(false);
    writeViewUserParam(null);
  }, []);

  const loadUsers = useCallback(async (force = false) => {
    if (
      !force &&
      sessionUsersSnapshot &&
      Date.now() - sessionUsersSnapshot.fetchedAt < ADMIN_SESSION_CACHE_TTL_MS
    ) {
      setTablesReady(sessionUsersSnapshot.tablesReady);
      setMigrationReady(sessionUsersSnapshot.migrationReady);
      setUsers(sessionUsersSnapshot.users);
      setDrafts(buildDraftsMap(sessionUsersSnapshot.users));
      setLoading(false);
      return;
    }
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await listAdminUsers({ force });
      sessionUsersSnapshot = {
        fetchedAt: Date.now(),
        users: res.users,
        tablesReady: res.tablesReady,
        migrationReady: res.migrationReady,
      };
      setTablesReady(res.tablesReady);
      setMigrationReady(res.migrationReady);
      setUsers(res.users);
      setDrafts(buildDraftsMap(res.users));
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Não foi possível carregar a lista de usuários.',
      );
    } finally {
      setLoading(false);
    }
  }, []);

  const loadInvites = useCallback(async (force = false) => {
    if (
      !force &&
      sessionInvitesSnapshot &&
      Date.now() - sessionInvitesSnapshot.fetchedAt < ADMIN_SESSION_CACHE_TTL_MS
    ) {
      setInvitesReady(sessionInvitesSnapshot.tablesReady);
      setInvites(sessionInvitesSnapshot.invites);
      return;
    }
    setLoadingInvites(true);
    try {
      const res = await listAdminInvites();
      sessionInvitesSnapshot = {
        fetchedAt: Date.now(),
        invites: res.invites,
        tablesReady: res.tablesReady,
      };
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
  }, []);

  useEffect(() => {
    if (initialInvites) return;
    void loadInvites(false);
  }, [initialInvites, loadInvites]);

  async function handleCreateInvite(e: React.FormEvent) {
    e.preventDefault();
    setInviteBusy(true);
    setInviteStatus('');
    setInviteError('');
    try {
      const created = await createAdminInvite({
        email: inviteEmail,
        note: inviteNote,
        expiresDays: inviteDays,
      });
      setInvites((prev) => {
        const next = [created, ...prev];
        sessionInvitesSnapshot = { fetchedAt: Date.now(), invites: next, tablesReady: true };
        return next;
      });
      setInvitesReady(true);
      setInviteEmail('');
      setInviteNote('');
      setInviteStatus(`Convite ${created.code} gerado.`);
    } catch (err) {
      setInviteError(err instanceof Error ? err.message : 'Falha ao gerar convite.');
    } finally {
      setInviteBusy(false);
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

  useEffect(() => {
    if (initialUsers) return;
    void loadUsers(false);
  }, [initialUsers, loadUsers]);

  useEffect(() => {
    if (initialLibraryData || initialViewingUserId) return;
    const fromUrl = readViewUserParam();
    if (fromUrl) {
      void openUserLibrary(fromUrl);
    }
  }, [initialLibraryData, initialViewingUserId, openUserLibrary]);

  const hasImportSummaries = useMemo(
    () => users.length === 0 || users.some((u) => Boolean(u.importSummary)),
    [users],
  );

  const counts = useMemo(
    () => ({
      total: users.length,
      admins: users.filter((u) => u.role === 'admin').length,
      members: users.filter((u) => u.role === 'member').length,
      suspended: users.filter((u) => u.status === 'suspended').length,
      imported: users.filter(
        (u) => Boolean(u.importSummary?.hasAniList || u.importSummary?.hasStreaming),
      ).length,
      anilist: users.filter((u) => Boolean(u.importSummary?.hasAniList)).length,
      streaming: users.filter((u) => Boolean(u.importSummary?.hasStreaming)).length,
      empty: users.filter(
        (u) => u.importSummary && !u.importSummary.hasAniList && !u.importSummary.hasStreaming,
      ).length,
    }),
    [users],
  );

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter((u) => {
      if (filter === 'admin' && u.role !== 'admin') return false;
      if (filter === 'member' && u.role !== 'member') return false;
      if (filter === 'suspended' && u.status !== 'suspended') return false;
      if (filter === 'imported' && !(u.importSummary?.hasAniList || u.importSummary?.hasStreaming)) {
        return false;
      }
      if (filter === 'anilist' && !u.importSummary?.hasAniList) return false;
      if (filter === 'streaming' && !u.importSummary?.hasStreaming) return false;
      if (
        filter === 'empty' &&
        (!u.importSummary || u.importSummary.hasAniList || u.importSummary.hasStreaming)
      ) {
        return false;
      }
      if (!q) return true;
      return (
        u.email.toLowerCase().includes(q) ||
        (u.display_name || '').toLowerCase().includes(q) ||
        (u.importSummary?.anilistUsername || '').toLowerCase().includes(q)
      );
    });
  }, [users, search, filter]);

  function updateDraft(
    user: AtlasUserRecord,
    patch: Partial<{ role: AtlasUserRole; status: AtlasUserStatus; permissions: AtlasUserPermissions }>,
  ) {
    const key = getDraftKey(user);
    setDrafts((prev) => {
      const cur = prev[key] || {
        role: user.role,
        status: user.status,
        permissions: { ...user.permissions },
      };
      const nextRole = patch.role ?? cur.role;
      const nextPermissions =
        patch.permissions ??
        (patch.role === 'admin' ? { ...DEFAULT_ADMIN_PERMISSIONS } : cur.permissions);
      return {
        ...prev,
        [key]: {
          role: nextRole,
          status: patch.status ?? cur.status,
          permissions: nextPermissions,
        },
      };
    });
  }

  function hasChanges(user: AtlasUserRecord): boolean {
    const d = drafts[getDraftKey(user)];
    if (!d) return false;
    if (d.role !== user.role || d.status !== user.status) return true;
    return PERMISSION_LABELS.some(
      (p) => Boolean(d.permissions[p.key]) !== Boolean(user.permissions[p.key]),
    );
  }

  async function handleSaveUser(user: AtlasUserRecord) {
    const d = drafts[getDraftKey(user)];
    if (!d) return;
    setSavingId(user.user_id);
    setErrorMsg('');
    try {
      const updated = await updateAdminUser({
        userId: user.user_id,
        role: d.role,
        status: d.status,
        permissions: d.permissions,
      });
      setUsers((prev) => {
        const next = prev.map((row) =>
          row.user_id === user.user_id
            ? { ...row, ...updated, last_sign_in_at: row.last_sign_in_at }
            : row,
        );
        if (sessionUsersSnapshot) {
          sessionUsersSnapshot = { ...sessionUsersSnapshot, users: next, fetchedAt: Date.now() };
        }
        return next;
      });
      setDrafts((prev) => ({
        ...prev,
        [getDraftKey(user)]: {
          role: updated.role,
          status: updated.status,
          permissions: { ...updated.permissions },
        },
      }));
      setSavedId(user.user_id);
      window.setTimeout(() => setSavedId((cur) => (cur === user.user_id ? null : cur)), 2500);
      onNotify?.(`Permissões atualizadas para ${updated.email}.`, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Falha ao salvar alterações.';
      setErrorMsg(msg);
      onNotify?.(msg, 'error');
    } finally {
      setSavingId(null);
    }
  }

  if (viewingUserId) {
    const matchedUser = users.find((u) => u.user_id === viewingUserId);
    return (
      <AdminUserLibraryPanel
        data={libraryData}
        loading={libraryLoading}
        errorMsg={libraryError}
        targetLabel={matchedUser?.display_name || matchedUser?.email}
        onBack={closeUserLibrary}
        onRetry={() => void openUserLibrary(viewingUserId)}
      />
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#eab56b]/25 bg-[#111824] p-5">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#eab56b]/35 bg-[#192231] text-[#eab56b]">
            <Users className="h-5 w-5" aria-hidden="true" />
          </span>
          <div>
            <h2 className="font-display text-base font-semibold text-white">
              Gestão de usuários e permissões
            </h2>
            <p className="mt-0.5 text-xs text-[#9eb0c7]">
              Área restrita ao administrador para acompanhar importações, acessar bibliotecas e gerenciar permissões.
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={loading}
          onClick={() => void loadUsers(true)}
          className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-[#0b1019] px-3.5 py-2 text-xs font-semibold text-[#e2e8f0] hover:border-[#eab56b]/50 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          {loading ? 'Atualizando…' : 'Atualizar lista'}
        </button>
      </section>

      {!tablesReady && (
        <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
          As tabelas de perfis e convites ainda não estão aplicadas no Supabase.
        </p>
      )}

      {tablesReady && !migrationReady && (
        <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
          Para salvar status e permissões individuais, aplique a migração SQL{' '}
          <code className="font-mono text-amber-100">20261219120000_admin_user_permissions.sql</code>{' '}
          no Supabase e atualize a função <code className="font-mono text-amber-100">atlas-sync</code>.
        </p>
      )}

      {tablesReady && migrationReady && !loading && users.length > 0 && !hasImportSummaries && (
        <p className="rounded-xl border border-sky-500/30 bg-sky-500/10 px-4 py-3 text-xs text-sky-200">
          Para exibir o status de importação (AniList e streamings) e abrir a biblioteca de cada usuário, faça o deploy da função{' '}
          <code className="font-mono text-sky-100">atlas-sync</code> atualizada no Supabase.
        </p>
      )}

      {errorMsg && (
        <p
          role="alert"
          className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200"
        >
          {errorMsg}
        </p>
      )}

      {/* Admin Invite Management Panel */}
      <section
        className="space-y-4 rounded-2xl border border-[#eab56b]/25 bg-[#111824] p-5"
        data-section="admin-invites"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <UserPlus className="h-4 w-4 text-[#eab56b]" aria-hidden="true" />
            <h2 className="font-display text-base font-semibold text-white">
              Convites de usuários
            </h2>
          </div>
          <button
            type="button"
            disabled={loadingInvites}
            onClick={() => void loadInvites(true)}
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
            disabled={inviteBusy || !invitesReady}
            className="rounded-lg bg-[#eab56b] px-4 py-2 text-xs font-bold text-[#140e06] transition hover:brightness-105 disabled:opacity-50"
          >
            {inviteBusy ? 'Gerando…' : 'Gerar convite'}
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
                      {inv.status === 'accepted'
                        ? [
                            inv.note,
                            (() => {
                              const name = (inv.accepted_by_name || '').trim();
                              const email = (inv.accepted_by_email || inv.email || '').trim();
                              const who =
                                name && email && name !== email
                                  ? `${name} (${email})`
                                  : name || email || 'Usuário identificado';
                              const when = inv.accepted_at ? ` em ${formatIsoDate(inv.accepted_at)}` : '';
                              return `Aceito por ${who}${when}`;
                            })(),
                          ]
                            .filter(Boolean)
                            .join(' · ')
                        : [
                            inv.note,
                            inv.expires_at ? `Expira em ${formatIsoDate(inv.expires_at)}` : '',
                          ]
                            .filter(Boolean)
                            .join(' · ')}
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
                            setInvites((prev) => {
                              const next = prev.map((row) =>
                                row.id === inv.id ? { ...row, status: 'revoked' as const } : row,
                              );
                              if (sessionInvitesSnapshot) {
                                sessionInvitesSnapshot = {
                                  ...sessionInvitesSnapshot,
                                  invites: next,
                                  fetchedAt: Date.now(),
                                };
                              }
                              return next;
                            });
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

      {/* KPIs */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <div className="rounded-xl border border-white/10 bg-[#111824] p-4">
          <p className="tabular-nums text-2xl font-bold text-white">{counts.total}</p>
          <p className="mt-0.5 text-xs text-[#8d9fb6]">Total de usuários</p>
        </div>
        <div className="rounded-xl border border-[#eab56b]/30 bg-[#111824] p-4">
          <p className="tabular-nums text-2xl font-bold text-[#eab56b]">{counts.admins}</p>
          <p className="mt-0.5 text-xs text-[#8d9fb6]">Administradores</p>
        </div>
        <div className="rounded-xl border border-white/10 bg-[#111824] p-4">
          <p className="tabular-nums text-2xl font-bold text-white">{counts.members}</p>
          <p className="mt-0.5 text-xs text-[#8d9fb6]">Usuários comuns</p>
        </div>
        <div className="rounded-xl border border-emerald-500/25 bg-[#111824] p-4">
          <p className="tabular-nums text-2xl font-bold text-emerald-300">
            {hasImportSummaries ? counts.imported : '—'}
          </p>
          <p className="mt-0.5 text-xs text-[#8d9fb6]">Com biblioteca</p>
        </div>
        <div className="rounded-xl border border-[#3db4f2]/30 bg-[#111824] p-4">
          <p className="tabular-nums text-2xl font-bold text-[#70c4ff]">
            {hasImportSummaries ? counts.anilist : '—'}
          </p>
          <p className="mt-0.5 text-xs text-[#8d9fb6]">Com AniList</p>
        </div>
        <div className="rounded-xl border border-[#43c9bf]/30 bg-[#111824] p-4">
          <p className="tabular-nums text-2xl font-bold text-[#43c9bf]">
            {hasImportSummaries ? counts.streaming : '—'}
          </p>
          <p className="mt-0.5 text-xs text-[#8d9fb6]">Com streaming</p>
        </div>
      </div>

      {/* Filters */}
      <section className="flex flex-wrap items-center gap-3 rounded-xl border border-white/[0.07] bg-[#111824] p-4">
        <div className="relative min-w-[220px] flex-1">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748b]"
            aria-hidden="true"
          />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar por nome, e-mail ou usuário AniList…"
            className="w-full rounded-lg border border-white/10 bg-[#090d14] py-2 pl-9 pr-3 text-xs text-white placeholder:text-[#64748b]"
          />
        </div>

        <select
          aria-label="Filtrar usuários"
          value={filter}
          onChange={(e) => setFilter(e.target.value as UserFilter)}
          className="rounded-lg border border-white/10 bg-[#090d14] px-3 py-2 text-xs text-white"
        >
          <option value="all">Todos ({counts.total})</option>
          <option value="imported">Com biblioteca importada ({counts.imported})</option>
          <option value="anilist">Com AniList ({counts.anilist})</option>
          <option value="streaming">Com streaming ({counts.streaming})</option>
          <option value="empty">Sem importações ({counts.empty})</option>
          <option value="admin">Admins ({counts.admins})</option>
          <option value="member">Usuários comuns ({counts.members})</option>
          <option value="suspended">Suspensos ({counts.suspended})</option>
        </select>
      </section>

      {/* Users list */}
      {filteredUsers.length === 0 ? (
        <div className="rounded-2xl border border-white/[0.07] bg-[#111824] p-10 text-center text-xs text-[#8d9fb6]">
          {loading ? 'Carregando usuários…' : 'Nenhum usuário encontrado com este filtro.'}
        </div>
      ) : (
        <div className="space-y-4">
          {filteredUsers.map((u) => {
            const key = getDraftKey(u);
            const draft = drafts[key] || {
              role: u.role,
              status: u.status,
              permissions: { ...u.permissions },
            };
            const dirty = hasChanges(u);
            const isSaving = savingId === u.user_id;
            const justSaved = savedId === u.user_id;

            return (
              <article
                key={key}
                className="space-y-4 rounded-2xl border border-white/[0.07] bg-[#111824] p-5"
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="truncate font-display text-sm font-bold text-white">
                        {u.display_name || u.email}
                      </h3>
                      {u.isOwner ? (
                        <span className="inline-flex items-center gap-1 rounded bg-[#eab56b]/20 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#eab56b] ring-1 ring-[#eab56b]/40">
                          <Crown className="h-3 w-3" aria-hidden="true" />
                          Dono
                        </span>
                      ) : draft.role === 'admin' ? (
                        <span className="inline-flex items-center gap-1 rounded bg-[#eab56b]/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[#eab56b]">
                          <Shield className="h-3 w-3" aria-hidden="true" />
                          Admin
                        </span>
                      ) : (
                        <span className="rounded bg-white/[0.06] px-2 py-0.5 text-[10px] font-semibold text-[#cbd5e1]">
                          Usuário comum
                        </span>
                      )}

                      {draft.status === 'suspended' ? (
                        <span className="inline-flex items-center gap-1 rounded bg-rose-500/15 px-2 py-0.5 text-[10px] font-semibold text-rose-300">
                          <UserX className="h-3 w-3" aria-hidden="true" />
                          Suspenso
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                          <UserCheck className="h-3 w-3" aria-hidden="true" />
                          Ativo
                        </span>
                      )}
                    </div>

                    <p className="truncate text-xs text-[#9eb0c7]">{u.email}</p>
                    <p className="text-[11px] text-[#6d8099]">
                      Cadastro: {formatDateTimePt(u.created_at)} · Último acesso:{' '}
                      {formatDateTimePt(u.last_sign_in_at)}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5">
                    <select
                      aria-label={`Classificação de ${u.email}`}
                      disabled={u.isOwner}
                      value={draft.role}
                      onChange={(e) =>
                        updateDraft(u, { role: e.target.value as AtlasUserRole })
                      }
                      className="rounded-lg border border-white/10 bg-[#090d14] px-3 py-1.5 text-xs text-white disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <option value="member">Usuário comum</option>
                      <option value="admin">Admin</option>
                    </select>

                    <select
                      aria-label={`Status de ${u.email}`}
                      disabled={u.isOwner}
                      value={draft.status}
                      onChange={(e) =>
                        updateDraft(u, { status: e.target.value as AtlasUserStatus })
                      }
                      className="rounded-lg border border-white/10 bg-[#090d14] px-3 py-1.5 text-xs text-white disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <option value="active">Ativo</option>
                      <option value="suspended">Suspenso</option>
                    </select>

                    {!u.isOwner && (
                      <button
                        type="button"
                        disabled={!dirty || isSaving}
                        onClick={() => void handleSaveUser(u)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#eab56b] px-3.5 py-1.5 text-xs font-bold text-[#140e06] transition hover:brightness-105 disabled:opacity-40"
                      >
                        {justSaved ? (
                          <>
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
                            Salvo
                          </>
                        ) : isSaving ? (
                          'Salvando…'
                        ) : (
                          'Salvar'
                        )}
                      </button>
                    )}
                  </div>
                </div>

                {/* Import status & library links */}
                {(() => {
                  const summary = u.importSummary;
                  const anilistUrl = buildSafeAniListProfileUrl(summary?.anilistUsername);
                  const hasAnyImport = Boolean(summary?.hasAniList || summary?.hasStreaming);
                  const canViewLibrary = UUID_RE.test(u.user_id);
                  const libraryHref = canViewLibrary
                    ? `?section=usuarios&viewUser=${encodeURIComponent(u.user_id)}`
                    : null;

                  return (
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.06] bg-[#0b1019] px-3.5 py-3">
                      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2.5 text-xs">
                        {/* AniList status */}
                        <div className="inline-flex flex-wrap items-center gap-1.5">
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#9eb0c7]">
                            <BookOpen className="h-3.5 w-3.5 text-[#70c4ff]" aria-hidden="true" />
                            AniList:
                          </span>
                          {!summary ? (
                            <span className="text-[11px] text-[#64748b]">Indisponível</span>
                          ) : summary.hasAniList ? (
                            <span className="rounded bg-[#3db4f2]/15 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-[#70c4ff] ring-1 ring-[#3db4f2]/30">
                              {summary.mangaCount} mangás · {summary.animeCount} animes
                            </span>
                          ) : (
                            <span className="rounded bg-white/[0.04] px-2 py-0.5 text-[11px] text-[#7c8da5]">
                              Não importado
                            </span>
                          )}
                          {anilistUrl && summary?.anilistUsername && (
                            <a
                              href={anilistUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 rounded border border-[#3db4f2]/30 bg-[#3db4f2]/10 px-2 py-0.5 text-[10px] font-semibold text-[#70c4ff] hover:bg-[#3db4f2]/20"
                            >
                              @{summary.anilistUsername}
                              <ExternalLink className="h-2.5 w-2.5" aria-hidden="true" />
                            </a>
                          )}
                        </div>

                        <span className="hidden h-4 w-px bg-white/10 sm:inline-block" aria-hidden="true" />

                        {/* Streamings status */}
                        <div className="inline-flex flex-wrap items-center gap-1.5">
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#9eb0c7]">
                            <Tv className="h-3.5 w-3.5 text-[#43c9bf]" aria-hidden="true" />
                            Streamings:
                          </span>
                          {!summary ? (
                            <span className="text-[11px] text-[#64748b]">Indisponível</span>
                          ) : summary.hasStreaming ? (
                            summary.streamingProviders.map((prov) => (
                              <span
                                key={prov}
                                className="rounded bg-[#43c9bf]/15 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-[#43c9bf] ring-1 ring-[#43c9bf]/30"
                              >
                                {formatWatchProviderLabel(prov)} ({summary.streamingCounts[prov] || 0})
                              </span>
                            ))
                          ) : (
                            <span className="rounded bg-white/[0.04] px-2 py-0.5 text-[11px] text-[#7c8da5]">
                              Não importado
                            </span>
                          )}
                        </div>
                      </div>

                      {libraryHref && (
                        <a
                          href={libraryHref}
                          onClick={(e) => {
                            if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) {
                              return;
                            }
                            e.preventDefault();
                            void openUserLibrary(u.user_id);
                          }}
                          className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                            hasAnyImport
                              ? 'border-[#43c9bf]/45 bg-[#43c9bf]/15 text-[#43c9bf] hover:bg-[#43c9bf]/25'
                              : 'border-white/10 bg-[#111824] text-[#9eb0c7] hover:border-white/25 hover:text-white'
                          }`}
                        >
                          <Library className="h-3.5 w-3.5" aria-hidden="true" />
                          Ver biblioteca
                        </a>
                      )}
                    </div>
                  );
                })()}

                {/* Granular permissions */}
                <div className="grid grid-cols-1 gap-2.5 border-t border-white/[0.06] pt-4 sm:grid-cols-2 lg:grid-cols-3">
                  {PERMISSION_LABELS.map((perm) => {
                    const checked =
                      u.isOwner || draft.role === 'admin'
                        ? true
                        : Boolean(draft.permissions[perm.key]);
                    const locked = u.isOwner || draft.role === 'admin';
                    return (
                      <label
                        key={perm.key}
                        className={`flex items-start gap-2.5 rounded-xl border px-3 py-2.5 text-xs transition ${
                          checked
                            ? 'border-[#43c9bf]/30 bg-[#0d1921]'
                            : 'border-white/[0.06] bg-[#0b1019]'
                        } ${locked ? 'cursor-default opacity-80' : 'cursor-pointer hover:border-white/20'}`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={locked}
                          onChange={(e) =>
                            updateDraft(u, {
                              permissions: {
                                ...draft.permissions,
                                [perm.key]: e.target.checked,
                              },
                            })
                          }
                          className="mt-0.5 h-3.5 w-3.5 accent-[#eab56b]"
                        />
                        <span className="min-w-0">
                          <span className="block font-semibold text-white">{perm.label}</span>
                          <span className="block text-[11px] text-[#7c8da5]">{perm.hint}</span>
                        </span>
                      </label>
                    );
                  })}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
