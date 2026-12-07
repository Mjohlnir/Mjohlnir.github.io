import { useMemo, useRef, useState } from 'react';
import { buildRealTimelineEvents, summarizeTimeline } from '@/src/lib/analytics';
import type { ActivityItem, WatchEvent } from '@/src/types/atlas';

const WEEKDAY_NAMES = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const CALENDAR_DATE = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'long' });

const HEAT_CLASSES = [
  'bg-[#1e2d3d] border-[#31465c]',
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
  const [activeIndex, setActiveIndex] = useState(90);
  const gridRef = useRef<HTMLDivElement>(null);

  const summary = useMemo(() => {
    const events = buildRealTimelineEvents(activities, watchEvents, source);
    return summarizeTimeline(events, 91);
  }, [activities, watchEvents, source]);

  const peakWeek = Math.max(1, ...summary.weekdays);
  const totalWeek = summary.weekdays.reduce((a, b) => a + b, 0);
  const peakHour = Math.max(1, ...summary.hours);

  const sourceLabel =
    source === 'anilist'
      ? 'Feed AniList (datas reais)'
      : source === 'crunchyroll'
        ? 'Reproduções Crunchyroll (datas reais)'
        : 'AniList + Crunchyroll (eventos datados reais)';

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
          <h3 className="font-display text-base font-semibold text-white">Mapa de calor (91 dias)</h3>
          <p className="tabular-nums text-[11px] text-[#8d9fb6]">
            {summary.totalInWindow.toLocaleString('pt-BR')} eventos nos últimos 91 dias · {sourceLabel}
          </p>
        </div>

        <select
          aria-label="Fonte dos eventos do mapa de calor"
          value={source}
          onChange={(e) => setSource(e.target.value as 'anilist' | 'crunchyroll' | 'all')}
          className="rounded-lg border border-white/10 bg-[#090d14] px-2.5 py-1.5 text-[11px] text-[#e2e8f0]"
        >
          <option value="all">AniList + Crunchyroll</option>
          <option value="anilist">Somente AniList</option>
          <option value="crunchyroll">Somente Crunchyroll</option>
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
          Nenhum evento com data real disponível para a fonte selecionada. Atualizações em lote da biblioteca não são convertidas em datas de leitura.
        </p>
      ) : (
        <>
          <div
            ref={gridRef}
            role="group"
            aria-label="Mapa de calor de atividades nos últimos 91 dias"
            className="grid grid-flow-col grid-cols-13 grid-rows-7 gap-1"
          >
            {summary.cells.map((cell, idx) => {
              const title = `${CALENDAR_DATE.format(cell.date)} · ${cell.count} ${
                cell.count === 1 ? 'evento' : 'eventos'
              }`;
              return (
                <button
                  key={cell.key}
                  type="button"
                  data-heat-cell
                  tabIndex={idx === activeIndex ? 0 : -1}
                  title={title}
                  aria-label={title}
                  onClick={() => handleCellSelect(idx)}
                  onKeyDown={(e) => handleKeyDown(e, idx)}
                  className={`aspect-square w-full min-w-0 rounded-[3px] border transition focus-visible:outline-2 focus-visible:outline-[#eab56b] ${
                    HEAT_CLASSES[cell.level]
                  }`}
                />
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#8d9fb6]">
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
            <h4 className="text-xs font-semibold text-[#cbd5e1]">Horário das atividades</h4>
            {summary.timed > 0 ? (
              <div className="mt-2 grid grid-cols-24 items-end gap-0.5">
                {summary.hours.map((n, h) => (
                  <div
                    key={h}
                    title={`${String(h).padStart(2, '0')}h–${String(h + 1).padStart(2, '0')}h · ${n} eventos`}
                    className="flex flex-col items-center gap-1"
                  >
                    <div className="flex h-12 w-full items-end overflow-hidden rounded-[2px] bg-[#182233]">
                      <div
                        className="w-full bg-gradient-to-t from-[#187d82] to-[#49dfc7]"
                        style={{ height: `${n > 0 ? Math.max(10, (100 * n) / peakHour) : 0}%` }}
                      />
                    </div>
                    <span className="tabular-nums text-[9px] text-[#7c8da5]">
                      {h % 4 === 0 ? `${String(h).padStart(2, '0')}h` : ''}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="mt-1.5 text-[11px] text-[#8d9fb6]">
                Os eventos desta fonte informam apenas a data, sem horário exato.
              </p>
            )}
            <p className="mt-2 text-[10px] leading-relaxed text-[#7c8da5]">
              {summary.dated.toLocaleString('pt-BR')} eventos datados no fuso local · cada evento pode representar vários capítulos ou uma reprodução, não horas efetivas de consumo.
            </p>
          </div>
        </>
      )}
    </div>
  );
}

export function ScoreHistogram({
  scores,
  title = 'Notas pessoais',
  accent = 'gold',
}: {
  scores: number[];
  title?: string;
  accent?: 'gold' | 'cyan';
}) {
  const counts = Array.from({ length: 10 }, (_, idx) => {
    const grade = idx + 1;
    return scores.filter((s) => Number.isFinite(s) && s > 0 && Math.ceil(s) === grade).length;
  });
  const peak = Math.max(1, ...counts);
  const total = counts.reduce((a, b) => a + b, 0);

  return (
    <div>
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="font-display text-base font-semibold text-white">{title}</h3>
        <span className="tabular-nums text-[11px] text-[#8d9fb6]">
          {total} {total === 1 ? 'avaliada' : 'avaliadas'}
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
                <span className="tabular-nums text-[9px] text-[#7c8da5]">{count || ''}</span>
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
      <p className="mt-2.5 text-[11px] text-[#7c8da5]">Escala 1–10 (agrupado pelo teto da nota).</p>
    </div>
  );
}
