import { useEffect, useState, type ReactNode } from 'react';
import {
  Activity,
  Award,
  BookMarked,
  BookOpen,
  CalendarClock,
  CalendarRange,
  Clapperboard,
  Compass,
  DatabaseBackup,
  Film,
  Library,
  LogOut,
  Menu,
  MessageSquareQuote,
  PanelLeftClose,
  PanelLeftOpen,
  Radar,
  RefreshCw,
  Share2,
  ShieldAlert,
  Tv,
  User,
  UserCog,
  Users,
  X,
} from 'lucide-react';
import type { AtlasUserRole, MainSection } from '@/src/types/atlas';
import {
  readStoredSidebarLayout,
  resolveSidebarItemLabel,
  SIDEBAR_LAYOUT_UPDATED_EVENT,
  type SidebarItemPref,
} from '@/src/lib/sidebarLayout';

interface SidebarNavProps {
  section: MainSection;
  onSelectSection: (section: MainSection) => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
  userId?: string;
  userEmail: string;
  username: string;
  userRole?: AtlasUserRole;
  syncing: boolean;
  syncStatusLabel?: string | null;
  onSyncAniList: () => void;
  onEditProfile: () => void;
  onShareProfile?: () => void;
  onSignOut: () => void;
  readOnly?: boolean;
  allowedSections?: MainSection[];
  counts: {
    mangas: number;
    animes: number;
    series?: number;
    filmes?: number;
    quadrinhos?: number;
    livros?: number;
    criticas?: number;
    ongoingPending: number;
    auditIssues: number;
  };
  contextualTitle: string;
  contextualSubtitle?: string;
  mobileSearchSlot?: ReactNode;
}

interface NavGroup {
  heading: string;
  items: Array<{
    id: MainSection;
    label: string;
    icon: typeof User;
    badge?: number;
    badgeTone?: 'amber' | 'cyan' | 'violet' | 'neutral';
  }>;
}

export function SidebarNav({
  section,
  onSelectSection,
  collapsed,
  onToggleCollapse,
  userId,
  userEmail,
  username,
  userRole = 'member',
  syncing,
  syncStatusLabel,
  onSyncAniList,
  onEditProfile,
  onShareProfile,
  onSignOut,
  readOnly = false,
  allowedSections,
  counts,
  contextualTitle,
  contextualSubtitle,
  mobileSearchSlot,
}: SidebarNavProps) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [sidebarPrefs, setSidebarPrefs] = useState<SidebarItemPref[]>(() =>
    readOnly ? [] : readStoredSidebarLayout(userId),
  );

  useEffect(() => {
    if (readOnly) return;
    setSidebarPrefs(readStoredSidebarLayout(userId));
    const onUpdate = () => setSidebarPrefs(readStoredSidebarLayout(userId));
    window.addEventListener(SIDEBAR_LAYOUT_UPDATED_EVENT, onUpdate);
    return () => window.removeEventListener(SIDEBAR_LAYOUT_UPDATED_EVENT, onUpdate);
  }, [readOnly, userId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const rawGroups: NavGroup[] = [
    {
      heading: 'Coleção',
      items: [
        { id: 'perfil', label: 'Meu perfil', icon: User },
        {
          id: 'acompanhamento',
          label: 'Acompanhamento',
          icon: Radar,
          badge: counts.ongoingPending > 0 ? counts.ongoingPending : undefined,
          badgeTone: 'amber',
        },
        {
          id: 'mangas',
          label: 'Mangás',
          icon: BookOpen,
          badge: counts.mangas > 0 ? counts.mangas : undefined,
          badgeTone: 'neutral',
        },
        {
          id: 'animes',
          label: 'Animes',
          icon: Film,
          badge: counts.animes > 0 ? counts.animes : undefined,
          badgeTone: 'cyan',
        },
        {
          id: 'series',
          label: 'Séries',
          icon: Tv,
          badge: counts.series && counts.series > 0 ? counts.series : undefined,
          badgeTone: 'violet',
        },
        {
          id: 'filmes',
          label: 'Filmes',
          icon: Clapperboard,
          badge: counts.filmes && counts.filmes > 0 ? counts.filmes : undefined,
          badgeTone: 'violet',
        },
        {
          id: 'quadrinhos',
          label: 'Quadrinhos',
          icon: Library,
          badge: counts.quadrinhos && counts.quadrinhos > 0 ? counts.quadrinhos : undefined,
          badgeTone: 'amber',
        },
        {
          id: 'livros',
          label: 'Livros',
          icon: BookMarked,
          badge: counts.livros && counts.livros > 0 ? counts.livros : undefined,
          badgeTone: 'amber',
        },
      ],
    },
    {
      heading: 'Análise & Crítica',
      items: [
        {
          id: 'criticas',
          label: 'Críticas',
          icon: MessageSquareQuote,
          badge: counts.criticas && counts.criticas > 0 ? counts.criticas : undefined,
          badgeTone: 'amber',
        },
        { id: 'ranking', label: 'Avaliações e Ranking', icon: Award },
        { id: 'estatisticas', label: 'Atividades e Stats', icon: Activity },
        { id: 'retrospectiva', label: 'Retrospectiva', icon: CalendarRange },
        { id: 'lancamentos', label: 'Lançamentos', icon: CalendarClock },
        ...(!readOnly ? [{ id: 'descobrir' as const, label: 'Descobrir obras', icon: Compass }] : []),
      ],
    },
    ...(!readOnly
      ? [
          {
            heading: 'Gerenciamento',
            items: [
              { id: 'importar' as const, label: 'Importar e Backup', icon: DatabaseBackup },
              ...(userRole === 'admin'
                ? [
                    {
                      id: 'usuarios' as const,
                      label: 'Usuários',
                      icon: Users,
                    },
                    {
                      id: 'auditoria' as const,
                      label: 'Auditoria de Dados',
                      icon: ShieldAlert,
                      badge: counts.auditIssues > 0 ? counts.auditIssues : undefined,
                      badgeTone: 'amber' as const,
                    },
                  ]
                : []),
            ],
          },
        ]
      : []),
  ];

  const allowedSet = allowedSections ? new Set<MainSection>(allowedSections) : null;
  const baseGroups = rawGroups
    .map((group) => ({
      ...group,
      items: allowedSet ? group.items.filter((item) => allowedSet.has(item.id)) : group.items,
    }))
    .filter((group) => group.items.length > 0);

  // Apply per-user modular layout (order, visibility, custom labels) only for the signed-in owner
  const groups = (() => {
    if (readOnly || sidebarPrefs.length === 0) return baseGroups;
    const prefById = new Map<MainSection, SidebarItemPref>(sidebarPrefs.map((p) => [p.id, p]));
    const orderById = new Map<MainSection, number>(sidebarPrefs.map((p, idx) => [p.id, idx]));
    const itemMap = new Map<MainSection, NavGroup['items'][number]>();
    for (const g of baseGroups) {
      for (const item of g.items) {
        const pref = prefById.get(item.id);
        if (pref && !pref.visible && item.id !== 'perfil') continue;
        itemMap.set(item.id, {
          ...item,
          label: pref ? resolveSidebarItemLabel(pref) : item.label,
        });
      }
    }

    const mappedGroups = baseGroups
      .map((g) => ({
        ...g,
        items: g.items
          .map((item) => itemMap.get(item.id))
          .filter((x): x is NavGroup['items'][number] => Boolean(x))
          .sort((a, b) => (orderById.get(a.id) ?? 999) - (orderById.get(b.id) ?? 999)),
      }))
      .filter((g) => g.items.length > 0);
    return mappedGroups;
  })();

  const handleSelect = (id: MainSection) => {
    onSelectSection(id);
    setMobileOpen(false);
  };

  const renderSidebarBody = (isMobile = false) => {
    const isCollapsed = !isMobile && collapsed;
    return (
      <div className="flex h-full flex-col bg-[#0c121c] text-[#eef2f7]">
        {/* Brand Top */}
        <div
          className={`flex border-b border-white/[0.07] ${
            isCollapsed
              ? 'flex-col items-center gap-2.5 px-2 py-3.5'
              : 'items-center justify-between gap-2 px-3.5 py-4'
          }`}
        >
          <button
            type="button"
            title={isCollapsed ? 'Atlas — Início' : undefined}
            aria-label={isCollapsed ? 'Atlas — Ir para Meu perfil' : undefined}
            onClick={() => handleSelect('perfil')}
            className={`flex min-w-0 items-center text-left focus-visible:outline-2 focus-visible:outline-[#eab56b] ${
              isCollapsed ? 'justify-center' : 'gap-2.5'
            }`}
          >
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#eab56b]/35 bg-[#151e2e] text-[#eab56b]">
              <BookMarked className="h-4 w-4" aria-hidden="true" />
            </span>
            {!isCollapsed && (
              <span className="truncate font-display text-base font-bold tracking-tight text-[#eab56b]">
                Atlas
              </span>
            )}
          </button>

          {isMobile ? (
            <button
              type="button"
              aria-label="Fechar menu"
              onClick={() => setMobileOpen(false)}
              className="rounded-lg border border-white/10 p-1.5 text-[#9eb0c7] hover:text-white"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : (
            <button
              type="button"
              aria-label={isCollapsed ? 'Expandir menu lateral' : 'Recolher menu lateral'}
              title={isCollapsed ? 'Expandir menu' : 'Recolher menu'}
              onClick={onToggleCollapse}
              className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-transparent text-[#8d9fb6] transition hover:border-white/10 hover:bg-white/[0.05] hover:text-white lg:inline-flex"
            >
              {isCollapsed ? (
                <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
              ) : (
                <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          )}
        </div>

        {/* Navigation Groups */}
        <nav
          aria-label="Navegação principal"
          className="flex-1 space-y-5 overflow-y-auto px-2.5 py-4"
        >
          {groups.map((group) => (
            <div key={group.heading} className="space-y-1">
              {!isCollapsed && (
                <p className="px-2.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-[#6d8099]">
                  {group.heading}
                </p>
              )}
              <div className="space-y-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active = section === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      aria-current={active ? 'page' : undefined}
                      title={isCollapsed ? item.label : undefined}
                      onClick={() => handleSelect(item.id)}
                      className={`group relative flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left text-[13px] font-medium transition focus-visible:outline-2 focus-visible:outline-[#eab56b] ${
                        isCollapsed ? 'justify-center' : ''
                      } ${
                        active
                          ? 'bg-[#162133] text-white'
                          : 'text-[#9cb0c9] hover:bg-white/[0.04] hover:text-white'
                      }`}
                    >
                      {active && (
                        <span
                          aria-hidden="true"
                          className="absolute inset-y-1.5 left-0 w-[3px] rounded-r bg-[#eab56b]"
                        />
                      )}
                      <Icon
                        className={`h-4 w-4 shrink-0 ${
                          active ? 'text-[#eab56b]' : 'text-[#7e92ad] group-hover:text-[#cbd5e1]'
                        }`}
                        aria-hidden="true"
                      />
                      {!isCollapsed && (
                        <>
                          <span className="min-w-0 flex-1 truncate">{item.label}</span>
                          {item.badge !== undefined && (
                            <span
                              className={`tabular-nums text-[11px] font-semibold ${
                                item.badgeTone === 'amber'
                                  ? 'text-[#eab56b]'
                                  : item.badgeTone === 'cyan'
                                    ? 'text-[#43c9bf]'
                                    : item.badgeTone === 'violet'
                                      ? 'text-violet-300'
                                      : 'text-[#7e92ad]'
                              }`}
                            >
                              {item.badge}
                            </span>
                          )}
                        </>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        {/* User Footer */}
        <div className="border-t border-white/[0.07] p-3">
          {!isCollapsed ? (
            <div className="space-y-2.5">
              <div className="flex items-center gap-2.5 px-1">
                <span
                  aria-hidden="true"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[#43c9bf]/40 bg-[#142230] font-display text-xs font-bold text-[#43c9bf]"
                >
                  {(username || userEmail || 'A').charAt(0).toUpperCase()}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <p className="truncate text-xs font-semibold text-white">
                      {username || 'Leitor Atlas'}
                    </p>
                    {userRole === 'admin' && (
                      <span className="shrink-0 rounded bg-[#eab56b]/20 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#eab56b] ring-1 ring-[#eab56b]/40">
                        Admin
                      </span>
                    )}
                  </div>
                  <p className="truncate text-[11px] text-[#7e92ad]">{userEmail}</p>
                </div>
              </div>

              {!readOnly && (
                <button
                  type="button"
                  onClick={onSignOut}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium text-rose-300 transition hover:bg-rose-500/10"
                >
                  <LogOut className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Sair da conta</span>
                </button>
              )}
            </div>
          ) : !readOnly ? (
            <button
              type="button"
              title="Sair da conta"
              aria-label="Sair da conta"
              onClick={onSignOut}
              className="mx-auto flex h-9 w-9 items-center justify-center rounded-lg text-rose-300 transition hover:bg-rose-500/10"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : (
            <span
              title="Visualização somente leitura"
              className="mx-auto flex h-9 w-9 items-center justify-center rounded-full border border-[#43c9bf]/40 bg-[#142230] font-display text-xs font-bold text-[#43c9bf]"
            >
              {(username || userEmail || 'A').charAt(0).toUpperCase()}
            </span>
          )}
        </div>
      </div>
    );
  };

  return (
    <>
      {/* Desktop Fixed Left Sidebar */}
      <aside
        aria-label="Menu lateral"
        className={`hidden shrink-0 border-r border-white/[0.07] lg:sticky lg:top-0 lg:block lg:h-screen transition-[width] duration-200 ${
          collapsed ? 'w-[68px]' : 'w-[248px]'
        }`}
      >
        {renderSidebarBody(false)}
      </aside>

      {/* Mobile Drawer Overlay */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-50 flex lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Menu de navegação"
        >
          <div
            className="fixed inset-0 bg-black/75 backdrop-blur-xs"
            onClick={() => setMobileOpen(false)}
          />
          <div className="relative z-10 w-[268px] max-w-[85vw] border-r border-white/10 shadow-2xl">
            {renderSidebarBody(true)}
          </div>
        </div>
      )}

      {/* Mobile/Desktop Slim Contextual Header rendered inside main shell by parent */}
      <header className="sticky top-0 z-30 border-b border-white/[0.07] bg-[#090d14]/92 backdrop-blur-md lg:hidden">
        <div className="flex items-center justify-between gap-3 px-4 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              aria-label="Abrir menu lateral"
              onClick={() => setMobileOpen(true)}
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-[#111824] text-[#cbd5e1]"
            >
              <Menu className="h-4 w-4" aria-hidden="true" />
            </button>
            <div className="min-w-0">
              <p className="truncate font-display text-sm font-bold text-white">
                {contextualTitle}
              </p>
              {contextualSubtitle && (
                <p className="truncate text-[11px] text-[#8d9fb6]">{contextualSubtitle}</p>
              )}
            </div>
          </div>

          {!readOnly && (
            <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
              <button
                type="button"
                disabled={syncing}
                onClick={onSyncAniList}
                aria-label="Sincronizar tudo (AniList, feed, Jellyfin e Plex)"
                title="Sincroniza mangás, animes, feed de atividades e bibliotecas conectadas (Jellyfin e Plex)"
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#eab56b] px-2.5 text-xs font-bold text-[#140e06] disabled:opacity-60 min-[400px]:px-3"
              >
                <RefreshCw className={`h-3.5 w-3.5 shrink-0 ${syncing ? 'animate-spin' : ''}`} aria-hidden="true" />
                <span className="hidden min-[400px]:inline">{syncing ? (syncStatusLabel || 'Sync…') : 'Sincronizar'}</span>
              </button>
              {onShareProfile && (
                <button
                  type="button"
                  onClick={onShareProfile}
                  aria-label="Compartilhar perfil"
                  className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-white/10 bg-[#111824] text-[#eab56b]"
                >
                  <Share2 className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
              <button
                type="button"
                onClick={onEditProfile}
                aria-label="Editar perfil"
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-white/10 bg-[#111824] text-[#cbd5e1]"
              >
                <UserCog className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          )}
        </div>
        {mobileSearchSlot && (
          <div className="border-t border-white/[0.06] px-4 py-2.5">{mobileSearchSlot}</div>
        )}
      </header>
    </>
  );
}

export function DesktopContextBar({
  title,
  subtitle,
  syncing,
  syncStatusLabel,
  onSyncAniList,
  onEditProfile,
  onShareProfile,
  readOnly = false,
  searchSlot,
}: {
  title: string;
  subtitle?: string;
  syncing: boolean;
  syncStatusLabel?: string | null;
  onSyncAniList: () => void;
  onEditProfile: () => void;
  onShareProfile?: () => void;
  readOnly?: boolean;
  searchSlot?: ReactNode;
}) {
  return (
    <header className="sticky top-0 z-30 hidden border-b border-white/[0.07] bg-[#090d14]/90 px-6 py-3.5 backdrop-blur-md lg:block">
      <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-5">
        <div className="min-w-0 shrink-0 max-w-[320px]">
          <h1 className="truncate font-display text-lg font-bold tracking-tight text-white">
            {title}
          </h1>
          {subtitle && <p className="truncate text-xs text-[#8d9fb6]">{subtitle}</p>}
        </div>

        {searchSlot && (
          <div className="flex min-w-0 flex-1 justify-center px-2">{searchSlot}</div>
        )}

        {!readOnly && (
          <div className="flex shrink-0 items-center gap-2.5">
            <button
              type="button"
              disabled={syncing}
              onClick={onSyncAniList}
              title="Sincroniza mangás, animes, feed de atividades e bibliotecas conectadas (Jellyfin e Plex)"
              className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg bg-[#eab56b] px-3.5 py-2 text-xs font-bold text-[#140e06] transition hover:brightness-105 disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>{syncing ? (syncStatusLabel || 'Sincronizando…') : 'Sincronizar'}</span>
            </button>

            {onShareProfile && (
              <button
                type="button"
                onClick={onShareProfile}
                className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg border border-white/10 bg-[#121925] px-3.5 py-2 text-xs font-semibold text-[#e2e8f0] transition hover:border-[#eab56b]/50 hover:text-white"
              >
                <Share2 className="h-3.5 w-3.5 text-[#43c9bf]" aria-hidden="true" />
                <span>Compartilhar</span>
              </button>
            )}

            <button
              type="button"
              onClick={onEditProfile}
              className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg border border-white/10 bg-[#121925] px-3.5 py-2 text-xs font-semibold text-[#e2e8f0] transition hover:border-[#eab56b]/50 hover:text-white"
            >
              <UserCog className="h-3.5 w-3.5 text-[#eab56b]" aria-hidden="true" />
              <span>Editar perfil</span>
            </button>
          </div>
        )}
      </div>
    </header>
  );
}
