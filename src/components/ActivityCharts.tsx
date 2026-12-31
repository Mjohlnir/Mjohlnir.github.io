import { useMemo, useRef, useState } from 'react';
import { buildRealTimelineEvents, summarizeTimeline } from '@/src/lib/analytics';
import type { ActivityItem, WatchEvent } from '@/src/types/atlas';

const WEEKDAY_NAMES = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const CALENDAR_DATE = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'long' });
const SHORT_DATE = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
const SHORT_MONTH = new Intl.DateTimeFormat('pt-BR', { month: 'short' });

const HEAT_CLASSES = [
  'bg-[#162130] border-[#2e4259]',
  'bg-[#1f5155] border-[#2e6c70]',
  'bg-[#1e7670] border-[#2b968e]',
  'bg-[#259b8a] border-[#3bc0ac]',
  'bg-[#43d9c3] border-[#77efe0]',
] as const;

interface ActivityChartsProps {
  activities: ActivityItem[];
  watchEvents: WatchEvent[];
  activityLoading?: boolean;
  activityError?: string;
  compact?: boolean;
}

export function ActivityCharts({
  activities,
  watchEvents,
  activityLoading = false,
  activityError = '',
  compact = false,
}: ActivityChartsProps) {
  const [source, setSource] = useState<'anilist' | 'crunchyroll' | 'all'>('all');
  const [selectedDayText, setSelectedDayText] = useState('Selecione um dia no mapa para ver os eventos.');
  const [selectedHourText, setSelectedHourText] = useState('');
  const [activeIndex, setActiveIndex] = useState(90);
  const gridRef = useRef<HTMLDivElement>(null);

  const summary = useMemo(() => {
    const events = buildRealTimelineEvents(activities, watchEvents, source);
    return summarizeTimeline(events, 91);
  }, [activities, watchEvents, source]);

  const leadingEmpty = useMemo(() => {
    if (!summary.cells.length) return 0;
    return summary.cells[0].date.getDay();
  }, [summary.cells]);

  const weekCols = useMemo(() => {
    if (!summary.cells.length) return 13;
    return Math.ceil((leadingEmpty + summary.cells.length) / 7);
  }, [leadingEmpty, summary.cells.length]);

  const gridColsClass = weekCols >= 14 ? 'grid-cols-14' : 'grid-cols-13';

  const monthColumns = useMemo(() => {
    const cols: string[] = [];
    let lastMonth = -1;
    let lastLabeledCol = -99;
    for (let col = 0; col < weekCols; col++) {
      let repCell = null;
      for (let row = 0; row < 7; row++) {
        const idx = col * 7 + row - leadingEmpty;
        if (idx >= 0 && idx < summary.cells.length) {
          const c = summary.cells[idx];
          if (!repCell || c.date.getDate() === 1) {
            repCell = c;
            if (c.date.getDate() === 1) break;
          }
        }
      }
      if (!repCell) {
        cols.push('');
        continue;
      }
      const m = repCell.date.getMonth();
      if (m !== lastMonth && col - lastLabeledCol >= 2) {
        const raw = SHORT_MONTH.format(repCell.date).replace('.', '');
        cols.push(raw.charAt(0).toUpperCase() + raw.slice(1));
        lastLabeledCol = col;
      } else {
        cols.push('');
      }
      lastMonth = m;
    }
    return cols;
  }, [leadingEmpty, summary.cells, weekCols]);

  const rangeText = useMemo(() => {
    if (!summary.cells.length) return '';
    return `${SHORT_DATE.format(summary.cells[0].date)} a ${SHORT_DATE.format(summary.cells[summary.cells.length - 1].date)}`;
  }, [summary.cells]);

  const peakWeek = Math.max(1, ...summary.weekdays);
  const totalWeek = summary.weekdays.reduce((a, b) => a + b, 0);
  const peakHour = Math.max(1, ...summary.hours);

  const sourceLabel =
    source === 'anilist'
      ? 'Feed AniList'
      : source === 'crunchyroll'
        ? 'Crunchyroll / Jellyfin'
        : 'AniList + Crunchyroll / Jellyfin';

  function handleCellSelect(idx: number) {
    const cell = summary.cells[idx];
    if (!cell) return;
    setActiveIndex(idx);
    const label = `${CALENDAR_DATE.format(cell.date)} · ${cell.count.toLocaleString('pt-BR')} ${
      cell.count === 1 ? 'evento' : 'eventos'
    }`;
    setSelectedDayText(label);
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLButtonElement>, idx: number) {
    const end = summary.cells.length - 1;
    const moves: Record<string, number> = {
      ArrowLeft: idx - 7,
      ArrowRight: idx + 7,
      ArrowUp: idx - 1,
      ArrowDown: idx + 1,
      Home: 0,
      End: end,
    };
    if (!(e.key in moves)) return;
    e.preventDefault();
    const target = Math.min(end, Math.max(0, moves[e.key]));
    handleCellSelect(target);
    const buttons = gridRef.current?.querySelectorAll<HTMLButtonElement>('button[data-heat-cell]');
    buttons?.[target]?.focus();
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="font-display text-base font-semibold text-white">
            Mapa de calor · últimos 91 dias
          </h3>
          <p className="tabular-nums text-[11px] text-[#8d9fb6]">
            {summary.activeDaysInWindow.toLocaleString('pt-BR')} de {summary.cells.length} dias com atividade ·{' '}
            {summary.totalInWindow.toLocaleString('pt-BR')} eventos
            {rangeText ? ` · ${rangeText}` : ''} · {sourceLabel}
          </p>
        </div>

        <select
          aria-label="Fonte dos eventos do mapa de calor"
          value={source}
          onChange={(e) => setSource(e.target.value as 'anilist' | 'crunchyroll' | 'all')}
          className="rounded-lg border border-white/10 bg-[#090d14] px-2.5 py-1.5 text-[11px] text-[#e2e8f0]"
        >
          <option value="all">AniList + Streaming</option>
          <option value="anilist">Somente AniList</option>
          <option value="crunchyroll">Crunchyroll / Jellyfin</option>
        </select>
      </div>

      {activityError && source !== 'crunchyroll' && (
        <p role="status" className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
          Feed AniList: {activityError}
        </p>
      )}

      {activityLoading && summary.dated === 0 ? (
        <p role="status" className="text-xs text-[#8d9fb6]">
          Carregando eventos datados…
        </p>
      ) : summary.dated === 0 ? (
        <p className="rounded-lg border border-white/[0.06] bg-[#0b1019] p-4 text-xs text-[#8d9fb6]">
          Nenhum evento datado disponível para a fonte selecionada.
        </p>
      ) : (
        <>
          <div className={`space-y-1.5 ${compact ? 'max-w-[320px]' : ''}`}>
            {/* Month column headers aligned with real calendar week columns */}
            <div className="grid grid-cols-[26px_minmax(0,1fr)] items-center gap-x-2" aria-hidden="true">
              <span />
              <div className={`grid gap-1 ${gridColsClass}`}>
                {monthColumns.map((label, colIdx) => (
                  <span
                    key={colIdx}
                    className="overflow-visible whitespace-nowrap text-[10px] leading-none font-medium text-[#8d9fb6]"
                  >
                    {label}
                  </span>
                ))}
              </div>
            </div>

            {/* Weekday labels + aligned calendar grid */}
            <div className="grid grid-cols-[26px_minmax(0,1fr)] gap-x-2">
              <div className="grid grid-rows-7 gap-1" aria-hidden="true">
                {WEEKDAY_NAMES.map((dayName) => (
                  <span
                    key={dayName}
                    className="flex items-center text-[9px] leading-none font-medium text-[#7c8da5]"
                  >
                    {dayName}
                  </span>
                ))}
              </div>

              <div
                ref={gridRef}
                role="group"
                aria-label="Mapa de calor de atividades nos últimos 91 dias"
                className={`grid grid-flow-col grid-rows-7 gap-1 ${gridColsClass}`}
              >
                {Array.from({ length: leadingEmpty }, (_, padIdx) => (
                  <span key={`pad-${padIdx}`} aria-hidden="true" className="aspect-square w-full min-w-0" />
                ))}
                {summary.cells.map((cell, idx) => {
                  const title = `${CALENDAR_DATE.format(cell.date)} · ${cell.count} ${
                    cell.count === 1 ? 'evento' : 'eventos'
                  }`;
                  const isSelected = idx === activeIndex;
                  return (
                    <button
                      key={cell.key}
                      type="button"
                      data-heat-cell
                      tabIndex={isSelected ? 0 : -1}
                      title={title}
                      aria-label={title}
                      onClick={() => handleCellSelect(idx)}
                      onKeyDown={(e) => handleKeyDown(e, idx)}
                      className={`aspect-square w-full min-w-0 rounded-[3px] border transition focus-visible:outline-2 focus-visible:outline-[#eab56b] ${
                        HEAT_CLASSES[cell.level]
                      } ${isSelected ? 'ring-1 ring-[#eab56b]' : ''}`}
                    />
                  );
                })}
              </div>
            </div>
          </div>

          <div className={`flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#8d9fb6] ${compact ? 'max-w-[320px]' : ''}`}>
            <p role="status" className="tabular-nums min-h-[1.25rem] text-[#cbd5e1]">
              {selectedDayText}
            </p>
            <div className="flex items-center gap-1" aria-hidden="true">
              <span>Menos</span>
              {HEAT_CLASSES.map((cls, lvl) => (
                <span key={lvl} className={`inline-block h-2.5 w-2.5 rounded-[2px] border ${cls}`} />
              ))}
              <span>Mais</span>
            </div>
          </div>

          {/* Weekday Bars */}
          <div className="pt-1">
            <h4 className="text-xs font-semibold text-[#cbd5e1]">Atividades por dia da semana</h4>
            <div className="mt-2.5 grid grid-cols-7 items-end gap-1.5">
              {summary.weekdays.map((n, i) => {
                const pct = totalWeek ? ((100 * n) / totalWeek).toFixed(1).replace('.', ',') : '0';
                const heightPct = (100 * n) / peakWeek;
                return (
                  <div
                    key={WEEKDAY_NAMES[i]}
                    title={`${WEEKDAY_NAMES[i]}: ${n} eventos (${pct}%)`}
                    className="flex flex-col items-center gap-1 text-center"
                  >
                    <span className="tabular-nums text-[10px] text-[#9eb0c7]">{pct}%</span>
                    <div className={`flex w-full items-end overflow-hidden rounded bg-[#182233] ${compact ? 'h-14' : 'h-16'}`}>
                      <div
                        className="w-full rounded-sm bg-gradient-to-t from-[#187d82] to-[#49dfc7]"
                        style={{ height: `${n > 0 ? Math.max(8, heightPct) : 0}%` }}
                      />
                    </div>
                    <span className="text-[10px] font-medium text-[#cbd5e1]">{WEEKDAY_NAMES[i]}</span>
                    <span className="tabular-nums text-[9px] text-[#7c8da5]">{n}</span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Hourly Bars */}
          <div className="pt-1">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h4 className="text-xs font-semibold text-[#cbd5e1]">Horário das atividades</h4>
              {selectedHourText && (
                <span className="tabular-nums text-[11px] font-medium text-[#49dfc7]">
                  {selectedHourText}
                </span>
              )}
            </div>
            {summary.timed > 0 ? (
              <div className="mt-2.5 space-y-1.5">
                <div className="grid h-14 grid-cols-24 items-stretch gap-1">
                  {summary.hours.map((n, h) => {
                    const hourLabel = `${String(h).padStart(2, '0')}h–${String(h + 1).padStart(2, '0')}h · ${n.toLocaleString('pt-BR')} ${n === 1 ? 'evento' : 'eventos'}`;
                    return (
                      <button
                        key={h}
                        type="button"
                        title={hourLabel}
                        aria-label={hourLabel}
                        onClick={() => setSelectedHourText(hourLabel)}
                        onMouseEnter={() => setSelectedHourText(hourLabel)}
                        className="flex h-full w-full items-end overflow-hidden rounded-[2px] bg-[#182233] p-0 focus-visible:outline-2 focus-visible:outline-[#eab56b]"
                      >
                        <span
                          className="block w-full rounded-t-[2px] bg-gradient-to-t from-[#187d82] to-[#49dfc7]"
                          style={{ height: `${n > 0 ? Math.max(10, (100 * n) / peakHour) : 0}%` }}
                        />
                      </button>
                    );
                  })}
                </div>
                <div
                  aria-hidden="true"
                  className="tabular-nums grid grid-cols-6 text-[10px] leading-none text-[#7c8da5]"
                >
                  <span>00h</span>
                  <span>04h</span>
                  <span>08h</span>
                  <span>12h</span>
                  <span>16h</span>
                  <div className="flex items-center justify-between">
                    <span>20h</span>
                    <span>24h</span>
                  </div>
                </div>
              </div>
            ) : (
              <p className="mt-1.5 text-[11px] text-[#8d9fb6]">
                Os eventos desta fonte informam apenas a data, sem horário exato.
              </p>
            )}
            <p className="mt-2 tabular-nums text-[10px] leading-relaxed text-[#7c8da5]">
              {summary.dated.toLocaleString('pt-BR')} eventos datados
            </p>
          </div>
        </>
      )}
    </div>
  );
}

export function ScoreHistogram({
  scores,
  totalCount,
  title = 'Notas pessoais',
  accent = 'gold',
}: {
  scores: number[];
  totalCount?: number;
  title?: string;
  accent?: 'gold' | 'cyan';
}) {
  const counts = Array.from({ length: 10 }, (_, idx) => {
    const grade = idx + 1;
    return scores.filter((s) => Number.isFinite(s) && s > 0 && Math.ceil(s) === grade).length;
  });
  const peak = Math.max(1, ...counts);
  const total = counts.reduce((a, b) => a + b, 0);
  const libraryTotal = typeof totalCount === 'number' && totalCount >= total ? totalCount : total;
  const unratedCount = Math.max(0, libraryTotal - total);

  return (
    <div>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-display text-base font-semibold text-white">{title}</h3>
        <span className="tabular-nums text-[11px] text-[#8d9fb6]">
          {totalCount !== undefined && totalCount > 0
            ? `${total} de ${libraryTotal} avaliadas`
            : `${total} ${total === 1 ? 'avaliada' : 'avaliadas'}`}
        </span>
      </div>

      {total === 0 ? (
        <p className="mt-3 text-xs text-[#7c8da5]">Nenhuma obra avaliada nesta seleção.</p>
      ) : (
        <div className="mt-4 grid grid-cols-10 items-end gap-1.5">
          {counts.map((count, idx) => {
            const grade = idx + 1;
            return (
              <div
                key={grade}
                title={`Nota ${grade}: ${count} obras`}
                className="flex flex-col items-center gap-1"
              >
                <span className="tabular-nums min-h-[14px] text-[9px] leading-[14px] text-[#7c8da5]">
                  {count > 0 ? count : '\u00A0'}
                </span>
                <div className="flex h-20 w-full items-end overflow-hidden rounded bg-[#182233] p-0.5">
                  <div
                    className={`w-full rounded-sm ${
                      accent === 'cyan'
                        ? 'bg-gradient-to-t from-[#187d82] to-[#49dfc7]'
                        : 'bg-gradient-to-t from-[#ad7224] to-[#eab56b]'
                    }`}
                    style={{ height: `${count > 0 ? Math.max(10, (count / peak) * 100) : 0}%` }}
                  />
                </div>
                <span className="tabular-nums text-[10px] text-[#cbd5e1]">{grade}</span>
              </div>
            );
          })}
        </div>
      )}
      {unratedCount > 0 && (
        <p className="mt-2.5 text-[11px] text-[#7c8da5]">
          {unratedCount.toLocaleString('pt-BR')} sem nota.
        </p>
      )}
    </div>
  );
}
