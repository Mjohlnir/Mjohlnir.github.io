import {
  BadgeCheck,
  BookOpen,
  CheckCircle2,
  Clapperboard,
  Film,
  Flame,
  Layers,
  PenTool,
  Sparkles,
  Tv,
  Video,
  Award,
} from 'lucide-react';
import type { BadgeTier } from '@/src/lib/progression';

export const BADGE_TIER_META: Record<
  BadgeTier,
  {
    card: string;
    pill: string;
    bar: string;
    titleText: string;
    titleChip: string;
    ring: string;
    emblemBg: string;
    iconColor: string;
    glow?: string;
    shimmer?: boolean;
  }
> = {
  none: {
    card: 'border-white/[0.08] bg-[#0b1019]/75 hover:border-white/20',
    pill: 'border-white/10 bg-white/[0.04] text-[#7c8da5]',
    bar: 'bg-[#46566d]',
    titleText: 'text-[#8d9fb6]',
    titleChip: 'border-white/10 bg-white/[0.04] text-[#8d9fb6]',
    ring: 'border-white/10',
    emblemBg: 'bg-gradient-to-br from-[#1b2433] via-[#121926] to-[#0b1019]',
    iconColor: 'text-[#64748b]',
  },
  bronze: {
    card: 'border-[#c87d3b]/40 bg-gradient-to-br from-[#1b130e] via-[#14100d] to-[#0e0c0b] hover:border-[#d99252]/70',
    pill: 'border-[#c87d3b]/55 bg-[#c87d3b]/15 text-[#efb279]',
    bar: 'bg-gradient-to-r from-[#8f4f1d] via-[#cd7f32] to-[#e6a468]',
    titleText: 'text-[#efb279]',
    titleChip: 'border-[#c87d3b]/50 bg-gradient-to-r from-[#3a2212]/90 to-[#25170e]/90 text-[#f3be8b]',
    ring: 'border-[#d68c45]/60',
    emblemBg: 'bg-gradient-to-br from-[#e2a162] via-[#b86d29] to-[#6a3610]',
    iconColor: 'text-[#fff4e8]',
    glow: 'shadow-[0_0_18px_-4px_rgba(205,127,50,0.45)]',
  },
  silver: {
    card: 'border-slate-300/40 bg-gradient-to-br from-[#19212e] via-[#121823] to-[#0d121a] hover:border-slate-200/70',
    pill: 'border-slate-200/50 bg-slate-300/15 text-slate-100',
    bar: 'bg-gradient-to-r from-[#7d8fa6] via-[#cbd5e1] to-[#f1f5f9]',
    titleText: 'text-slate-100',
    titleChip: 'border-slate-300/45 bg-gradient-to-r from-[#2c384a]/90 to-[#1a222f]/90 text-slate-100',
    ring: 'border-slate-200/65',
    emblemBg: 'bg-gradient-to-br from-[#f1f5f9] via-[#aeb9c9] to-[#566376]',
    iconColor: 'text-[#0f172a]',
    glow: 'shadow-[0_0_18px_-4px_rgba(203,213,225,0.4)]',
  },
  gold: {
    card: 'border-[#eab56b]/55 bg-gradient-to-br from-[#231b0d] via-[#17130d] to-[#0e0c0a] hover:border-[#f8d08e]/85',
    pill: 'border-[#f0be73]/65 bg-[#eab56b]/20 text-[#fde0a6]',
    bar: 'bg-gradient-to-r from-[#b87b1e] via-[#eab56b] to-[#fde0a6]',
    titleText: 'text-[#fde0a6]',
    titleChip: 'border-[#eab56b]/60 bg-gradient-to-r from-[#3f2e12]/90 to-[#241b0c]/90 text-[#fde6b8]',
    ring: 'border-[#f6cf8a]/75',
    emblemBg: 'bg-gradient-to-br from-[#fff0b8] via-[#eab54b] to-[#9b6511]',
    iconColor: 'text-[#2b1a04]',
    glow: 'shadow-[0_0_22px_-3px_rgba(234,181,107,0.55)]',
  },
  platinum: {
    card: 'border-cyan-300/60 bg-gradient-to-br from-[#0e2230] via-[#0c1925] to-[#09121a] hover:border-cyan-200/90',
    pill: 'border-cyan-200/65 bg-cyan-300/20 text-cyan-100',
    bar: 'bg-gradient-to-r from-sky-400 via-cyan-200 to-indigo-200',
    titleText: 'text-cyan-100',
    titleChip:
      'atlas-platinum-shimmer border-cyan-200/65 bg-gradient-to-r from-[#0e3144]/95 via-[#133d57]/95 to-[#172f52]/95 text-cyan-50 shadow-[0_0_16px_-4px_rgba(103,232,249,0.55)]',
    ring: 'border-cyan-100/80',
    emblemBg: 'bg-gradient-to-br from-[#e0f2fe] via-[#67e8f9] to-[#2563eb]',
    iconColor: 'text-[#082032]',
    glow: 'shadow-[0_0_26px_-2px_rgba(103,232,249,0.62)]',
    shimmer: true,
  },
};

export function renderBadgeIcon(badgeId: string, className: string) {
  switch (badgeId) {
    case 'critico':
      return <PenTool className={className} aria-hidden="true" />;
    case 'mestre-sequencia':
      return <Flame className={className} aria-hidden="true" />;
    case 'completista':
      return <CheckCircle2 className={className} aria-hidden="true" />;
    case 'cinefilo':
      return <Film className={className} aria-hidden="true" />;
    case 'maratonista':
    case 'maratonista-animes':
      return <Tv className={className} aria-hidden="true" />;
    case 'maratonista-series':
      return <Clapperboard className={className} aria-hidden="true" />;
    case 'midia-mangas':
      return <BookOpen className={className} aria-hidden="true" />;
    case 'midia-animes':
      return <Sparkles className={className} aria-hidden="true" />;
    case 'midia-series':
      return <Clapperboard className={className} aria-hidden="true" />;
    case 'midia-filmes':
      return <Video className={className} aria-hidden="true" />;
    case 'midia-quadrinhos':
      return <Layers className={className} aria-hidden="true" />;
    default:
      return <Award className={className} aria-hidden="true" />;
  }
}

interface BadgeEmblemProps {
  badgeId: string;
  tier: BadgeTier;
  size?: 'sm' | 'md' | 'lg';
}

export function BadgeEmblem({ badgeId, tier, size = 'md' }: BadgeEmblemProps) {
  const meta = BADGE_TIER_META[tier];
  const dims =
    size === 'lg'
      ? { box: 'h-14 w-14 rounded-2xl', inner: 'h-12 w-12 rounded-xl', icon: 'h-6 w-6', seal: 'h-5 w-5 -right-1.5 -bottom-1.5', sealIcon: 'h-3.5 w-3.5' }
      : size === 'sm'
        ? { box: 'h-8 w-8 rounded-lg', inner: 'h-7 w-7 rounded-md', icon: 'h-3.5 w-3.5', seal: 'h-3.5 w-3.5 -right-1 -bottom-1', sealIcon: 'h-2.5 w-2.5' }
        : { box: 'h-11 w-11 rounded-xl', inner: 'h-9 w-9 rounded-lg', icon: 'h-4 w-4', seal: 'h-4 w-4 -right-1 -bottom-1', sealIcon: 'h-3 w-3' };

  return (
    <div
      className={`relative inline-flex shrink-0 items-center justify-center border ${dims.box} ${meta.ring} ${meta.glow || ''} ${
        meta.shimmer ? 'atlas-platinum-shimmer' : ''
      } ${meta.emblemBg}`}
    >
      <div
        className={`flex items-center justify-center border border-white/25 bg-black/10 ${dims.inner}`}
      >
        {renderBadgeIcon(badgeId, `${dims.icon} ${meta.iconColor}`)}
      </div>
      {tier === 'platinum' && (
        <span
          aria-label="Selo Platina"
          className={`absolute flex items-center justify-center rounded-full border border-cyan-100 bg-[#0b2a3c] text-cyan-200 shadow-md ${dims.seal}`}
        >
          <BadgeCheck className={dims.sealIcon} aria-hidden="true" />
        </span>
      )}
    </div>
  );
}

interface EquippedTitlePillProps {
  badgeId: string;
  title: string;
  tier: BadgeTier;
  tierLabel: string;
}

export function EquippedTitlePill({ badgeId, title, tier, tierLabel }: EquippedTitlePillProps) {
  const meta = BADGE_TIER_META[tier];
  return (
    <span
      data-testid="profile-equipped-title"
      title={`Título equipado · ${tierLabel}`}
      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold backdrop-blur ${meta.titleChip}`}
    >
      {renderBadgeIcon(badgeId, 'h-3.5 w-3.5 shrink-0')}
      <span>{title}</span>
      {tier === 'platinum' && (
        <BadgeCheck className="h-3.5 w-3.5 shrink-0 text-cyan-200" aria-hidden="true" />
      )}
      <span className="rounded bg-black/25 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider opacity-90">
        {tierLabel}
      </span>
    </span>
  );
}
