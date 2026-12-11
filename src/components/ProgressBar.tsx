import { AlertTriangle, Bookmark, CheckCircle2, Clock } from 'lucide-react';
import { formatNum } from '@/src/lib/progress';
import type { ProgressModel } from '@/src/types/atlas';

interface ProgressBarProps {
  model: ProgressModel;
  unit: string;
  statusLabel?: string;
  entryStatus?: string | null;
  compact?: boolean;
}

export function ProgressBar({
  model,
  unit,
  statusLabel,
  entryStatus,
  compact = false,
}: ProgressBarProps) {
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

  const isCompleted = complete || entryStatus === 'COMPLETED';
  const isPlanned = !isCompleted && entryStatus === 'PLANNING';
  const isDropped = !isCompleted && entryStatus === 'DROPPED';
  const known = percent !== null;

  const absolute =
    amount === null
      ? 'Progresso não informado'
      : `${formatNum(amount)}${total !== null ? `/${formatNum(total)}` : ''} ${unit}`;

  const derivedStateLabel =
    statusLabel ||
    (isCompleted
      ? 'Concluído'
      : isPlanned
        ? 'Planejado'
        : isDropped
          ? 'Abandonado'
          : health === 'hiatus'
            ? 'Hiato'
            : caughtUp
              ? 'Em dia (em andamento)'
              : '');

  const showInconsistentAlert =
    health === 'inconsistent' && !isCompleted && !isPlanned;

  const isOutdatedExternalNote =
    Boolean(note) &&
    health !== 'inconsistent' &&
    !isCompleted &&
    !isPlanned &&
    String(note).includes('abaixo do progresso registrado');

  const displayNote = isOutdatedExternalNote
    ? 'Ref. automática desatualizada (ajuste manual opcional)'
    : note;

  const parts = [
    derivedStateLabel,
    absolute,
    isCompleted
      ? '100%'
      : isPlanned
        ? known && amount && amount > 0
          ? `${formatNum(percent)}%`
          : total !== null
            ? 'na fila de leitura'
            : 'aguardando início'
        : known
          ? `${formatNum(percent)}%`
          : 'em andamento · total em aberto',
    !compact ? reference : null,
    !compact && !isPlanned ? displayNote : null,
    unidentified ? 'há conclusões sem identificação' : null,
  ].filter(Boolean);

  const caption = parts.join(' · ');

  let barFillClass = 'bg-[#eab56b]';
  let barWidthPct = 100;
  let trackClass = 'bg-[#202b3d]';

  if (isCompleted) {
    barFillClass = 'bg-emerald-400';
    barWidthPct = 100;
    trackClass = 'bg-[#142a22]';
  } else if (isPlanned) {
    trackClass = 'bg-[#152238]';
    if (known && amount !== null && amount > 0 && percent > 0) {
      barFillClass = 'bg-gradient-to-r from-[#38bdf8] to-[#818cf8]';
      barWidthPct = Math.max(10, Math.min(100, percent));
    } else {
      barFillClass = 'bg-gradient-to-r from-[#38bdf8]/75 via-[#60a5fa]/70 to-[#818cf8]/75';
      barWidthPct = 100;
    }
  } else if (isDropped) {
    trackClass = 'bg-[#261a24]';
    if (known) {
      barFillClass = 'bg-rose-400/75';
      barWidthPct = amount && amount > 0 ? Math.max(6, Math.min(100, percent)) : 100;
    } else {
      barFillClass = 'bg-gradient-to-r from-rose-400/65 to-rose-400/20';
      barWidthPct = 100;
    }
  } else if (known) {
    barFillClass = caughtUp ? 'bg-[#43c9bf]' : 'bg-[#eab56b]';
    if (amount !== null && amount > 0) {
      barWidthPct = Math.max(6, Math.min(100, percent));
    } else {
      barFillClass = 'bg-[#eab56b]/35';
      barWidthPct = 100;
    }
  } else if (amount !== null && amount > 0) {
    // Ongoing work without confirmed total: crisp warm amber fill
    barFillClass = 'bg-gradient-to-r from-[#eab56b] via-[#eab56b] to-[#d97706]/80';
    barWidthPct = 100;
  } else {
    barFillClass = 'bg-[#eab56b]/35';
    barWidthPct = 100;
  }

  const hasDualChapters =
    !compact &&
    originalChapters != null &&
    translatedChapters != null &&
    originalChapters !== translatedChapters;

  return (
    <div
      className="space-y-1.5"
      data-progress-state={known ? 'known' : 'unknown'}
      data-progress-tone={
        isCompleted ? 'completed' : isPlanned ? 'planned' : isDropped ? 'dropped' : 'ongoing'
      }
    >
      <div
        role="progressbar"
        aria-label={caption}
        aria-valuemin={known ? 0 : undefined}
        aria-valuemax={known ? 100 : undefined}
        aria-valuenow={known ? Math.round(percent * 100) / 100 : undefined}
        className={`relative h-1.5 w-full overflow-hidden rounded-full ${trackClass}`}
      >
        <div
          className={`h-full rounded-full transition-all duration-300 ${barFillClass}`}
          style={{ width: `${barWidthPct}%` }}
        />
      </div>

      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] leading-snug text-[#9eb0c7]">
        {isCompleted && <CheckCircle2 className="h-3 w-3 shrink-0 text-emerald-400" aria-hidden="true" />}
        {isPlanned && <Bookmark className="h-3 w-3 shrink-0 text-sky-400" aria-hidden="true" />}
        {showInconsistentAlert && (
          <AlertTriangle className="h-3 w-3 shrink-0 text-rose-400" aria-hidden="true" />
        )}
        {caughtUp && !isCompleted && !isPlanned && !staleReference && !showInconsistentAlert && (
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
