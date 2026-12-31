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
  Medal,
  Trophy,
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
    card: 'border-[#d6cfe8]/45 bg-gradient-to-br from-[#1b1826] via-[#13111c] to-[#0c0b12] hover:border-[#ece8f8]/75',
    pill: 'border-[#d8d1eb]/50 bg-[#2a243b]/85 text-[#f0ecfb]',
    bar: 'bg-gradient-to-r from-[#7667a3] via-[#cfc8e3] to-[#f7f5fc]',
    titleText: 'text-[#e8e2f7]',
    titleChip:
      'atlas-platinum-shimmer border-[#dcd5ee]/60 bg-gradient-to-r from-[#221e2f]/95 via-[#2e2840]/95 to-[#1b1826]/95 text-[#f4f1fc] shadow-[0_0_16px_-4px_rgba(214,207,232,0.44)]',
    ring: 'border-[#e6e0f5]/75',
    emblemBg: 'bg-gradient-to-br from-[#f5f3fb] via-[#b8b0cc] to-[#4a4263]',
    iconColor: 'text-[#181326]',
    glow: 'shadow-[0_0_24px_-4px_rgba(205,196,232,0.5)]',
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

export function renderTierEmblem(
  tier: BadgeTier,
  badgeId: string,
  className: string,
) {
  switch (tier) {
    case 'bronze':
      return <Medal className={className} strokeWidth={2} aria-hidden="true" />;
    case 'silver':
      return <Medal className={className} strokeWidth={2.25} aria-hidden="true" />;
    case 'gold':
      return <Trophy className={className} strokeWidth={2.15} aria-hidden="true" />;
    case 'platinum':
      return <Trophy className={className} strokeWidth={2.3} aria-hidden="true" />;
    default:
      return renderBadgeIcon(badgeId, className);
  }
}

export function BadgeEmblem({ badgeId, tier, size = 'md' }: BadgeEmblemProps) {
  const meta = BADGE_TIER_META[tier];
  const dims =
    size === 'lg'
      ? { box: 'h-14 w-14 rounded-2xl', inner: 'h-12 w-12 rounded-xl', icon: 'h-7 w-7', seal: 'h-5 w-5 -right-1.5 -bottom-1.5', sealIcon: 'h-3.5 w-3.5', accent: 'h-3.5 w-3.5 -left-1 -top-1' }
      : size === 'sm'
        ? { box: 'h-8 w-8 rounded-lg', inner: 'h-7 w-7 rounded-md', icon: 'h-4 w-4', seal: 'h-3.5 w-3.5 -right-1 -bottom-1', sealIcon: 'h-2.5 w-2.5', accent: 'h-2.5 w-2.5 -left-0.5 -top-0.5' }
        : { box: 'h-11 w-11 rounded-xl', inner: 'h-9 w-9 rounded-lg', icon: 'h-5 w-5', seal: 'h-4 w-4 -right-1 -bottom-1', sealIcon: 'h-3 w-3', accent: 'h-3 w-3 -left-1 -top-1' };

  return (
    <div
      data-tier-emblem={tier}
      className={`relative inline-flex shrink-0 items-center justify-center border ${dims.box} ${meta.ring} ${meta.glow || ''} ${
        meta.shimmer ? 'atlas-platinum-shimmer' : ''
      } ${meta.emblemBg}`}
    >
      <div
        className={`flex items-center justify-center ${
          tier === 'silver'
            ? 'border-2 border-white/45 bg-black/15 ring-1 ring-inset ring-slate-100/35'
            : tier === 'gold'
              ? 'border border-[#fff4cc]/60 bg-black/10 ring-1 ring-inset ring-[#fde68a]/40'
              : tier === 'platinum'
                ? 'border border-[#f5f3ff]/70 bg-[#151120]/25 ring-1 ring-inset ring-white/40'
                : 'border border-white/25 bg-black/10'
        } ${dims.inner}`}
      >
        {renderTierEmblem(tier, badgeId, `${dims.icon} ${meta.iconColor}`)}
      </div>

      {tier === 'silver' && (
        <span
          aria-label="Medalha Prata detalhada"
          className={`pointer-events-none absolute rounded-full border border-slate-100/80 bg-[#1e293b] text-slate-100 shadow ${dims.seal} flex items-center justify-center`}
        >
          <Sparkles className={dims.sealIcon} aria-hidden="true" />
        </span>
      )}

      {tier === 'gold' && (
        <span
          aria-label="Troféu Ouro"
          className={`pointer-events-none absolute rounded-full border border-[#fef08a] bg-[#452c08] text-[#fde047] shadow ${dims.accent} flex items-center justify-center`}
        >
          <Sparkles className={dims.sealIcon} aria-hidden="true" />
        </span>
      )}

      {tier === 'platinum' && (
        <span
          aria-label="Selo Platina"
          className={`absolute flex items-center justify-center rounded-full border border-[#e6e0f5] bg-[#1b1726] text-[#f0ecfb] shadow-md ${dims.seal}`}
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
  onClick?: () => void;
  ariaLabel?: string;
}

export function EquippedTitlePill({
  badgeId,
  title,
  tier,
  tierLabel,
  onClick,
  ariaLabel,
}: EquippedTitlePillProps) {
  const meta = BADGE_TIER_META[tier];
  const baseClass = `inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold backdrop-blur transition ${meta.titleChip}`;
  const content = (
    <>
      {renderTierEmblem(tier, badgeId, 'h-3.5 w-3.5 shrink-0')}
      <span>{title}</span>
      {tier === 'platinum' && (
        <BadgeCheck className="h-3.5 w-3.5 shrink-0 text-[#e8e2f7]" aria-hidden="true" />
      )}
      <span className="rounded bg-black/25 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider opacity-90">
        {tierLabel}
      </span>
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        data-testid="profile-equipped-title"
        aria-label={ariaLabel || `${title} (${tierLabel}) — abrir títulos e insígnias`}
        title="Clique para trocar o título ou ver insígnias"
        className={`${baseClass} hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#eab56b]`}
      >
        {content}
      </button>
    );
  }

  return (
    <span
      data-testid="profile-equipped-title"
      title={`Título equipado · ${tierLabel}`}
      className={baseClass}
    >
      {content}
    </span>
  );
}
