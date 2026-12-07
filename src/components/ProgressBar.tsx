import { AlertTriangle, CheckCircle2, Clock } from 'lucide-react';
import { formatNum } from '@/src/lib/progress';
import type { ProgressModel } from '@/src/types/atlas';

interface ProgressBarProps {
  model: ProgressModel;
  unit: string;
  statusLabel?: string;
  compact?: boolean;
}

export function ProgressBar({ model, unit, statusLabel, compact = false }: ProgressBarProps) {
  const {
    amount,
    total,
    complete,
    caughtUp,
    percent,
    unidentified,
    reference,
    note,
    originalChapters,
    translatedChapters,
    pendingOriginal,
    pendingTranslated,
    staleReference,
    health,
  } = model;
  const known = percent !== null;

  const absolute =
    amount === null
      ? 'Progresso não informado'
      : `${formatNum(amount)}${total !== null ? `/${formatNum(total)}` : ''} ${unit}`;

  const derivedStateLabel =
    statusLabel ||
    (complete
      ? 'Concluído'
      : health === 'hiatus'
        ? 'Hiato'
        : health === 'inconsistent'
          ? 'Progresso acima da referência'
          : caughtUp
            ? 'Em dia (em andamento)'
            : '');

  const parts = [
    derivedStateLabel,
    absolute,
    known ? `${formatNum(percent)}%` : 'total não confirmado',
    !compact ? reference : null,
    !compact ? note : null,
    unidentified ? 'há conclusões sem identificação' : null,
  ].filter(Boolean);

  const caption = parts.join(' · ');

  const barColor = complete
    ? 'bg-emerald-400'
    : health === 'inconsistent'
      ? 'bg-rose-400'
      : caughtUp
        ? 'bg-[#43c9bf]'
        : 'bg-[#eab56b]';

  const hasDualChapters =
    !compact &&
    originalChapters != null &&
    translatedChapters != null &&
    originalChapters !== translatedChapters;

  return (
    <div className="space-y-1.5" data-progress-state={known ? 'known' : 'unknown'}>
      <div
        role="progressbar"
        aria-label={caption}
        aria-valuemin={known ? 0 : undefined}
        aria-valuemax={known ? 100 : undefined}
        aria-valuenow={known ? Math.round(percent * 100) / 100 : undefined}
        className={`relative h-1.5 w-full overflow-hidden rounded-full ${
          known
            ? 'bg-[#202b3d]'
            : 'border border-dashed border-[#364762] bg-[#131b29]'
        }`}
      >
        {known ? (
          <div
            className={`h-full rounded-full transition-all duration-300 ${barColor}`}
            style={{ width: `${Math.max(0, Math.min(100, percent))}%` }}
          />
        ) : (
          <div className="h-full w-1/3 rounded-full bg-[#4a5c78]/45" />
        )}
      </div>

      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] leading-snug text-[#9eb0c7]">
        {complete && <CheckCircle2 className="h-3 w-3 shrink-0 text-emerald-400" aria-hidden="true" />}
        {(health === 'inconsistent' || staleReference) && !complete && (
          <AlertTriangle
            className={`h-3 w-3 shrink-0 ${
              health === 'inconsistent' ? 'text-rose-400' : 'text-amber-400'
            }`}
            aria-hidden="true"
          />
        )}
        {caughtUp && !complete && !staleReference && (
          <Clock className="h-3 w-3 shrink-0 text-[#43c9bf]" aria-hidden="true" />
        )}
        <span className="tabular-nums">{caption}</span>
      </div>

      {hasDualChapters && (
        <p className="tabular-nums text-[10px] text-[#7c8da5]">
          Original: {formatNum(originalChapters!)}
          {pendingOriginal != null && pendingOriginal > 0 ? ` (${formatNum(pendingOriginal)} pend.)` : ''}
          {' · '}Tradução: {formatNum(translatedChapters!)}
          {pendingTranslated != null && pendingTranslated > 0 ? ` (${formatNum(pendingTranslated)} pend.)` : ''}
        </p>
      )}
    </div>
  );
}
