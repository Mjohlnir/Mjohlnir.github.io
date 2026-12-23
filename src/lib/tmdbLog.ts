export type TmdbWorkerStatus = 'idle' | 'running' | 'unavailable';

export interface TmdbGroupOutcome {
  status: 'saved' | 'unmatched' | 'error' | 'unavailable';
  detail: string;
  at: number;
}

export interface TmdbLogSnapshot {
  lines: string[];
  status: TmdbWorkerStatus;
  outcomes: Record<string, TmdbGroupOutcome>;
}

const MAX_TMDB_LOG_LINES = 300;
let logLines: string[] = [];
let workerStatus: TmdbWorkerStatus = 'idle';
let groupOutcomes: Record<string, TmdbGroupOutcome> = {};
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // ignore listener errors
    }
  }
}

export function appendTmdbLog(line: string): void {
  const ts = new Date().toLocaleTimeString('pt-BR', { hour12: false });
  const entry = `[${ts}] ${line}`;
  try {
    console.info('[Atlas TMDB]', entry);
  } catch {
    // ignore console errors
  }
  logLines = [...logLines.slice(-(MAX_TMDB_LOG_LINES - 1)), entry];
  emit();
}

export function recordTmdbGroupOutcome(
  groupId: string,
  status: TmdbGroupOutcome['status'],
  detail: string,
): void {
  groupOutcomes = {
    ...groupOutcomes,
    [groupId]: { status, detail, at: Date.now() },
  };
  emit();
}

export function setTmdbWorkerStatus(next: TmdbWorkerStatus): void {
  if (workerStatus === next) return;
  workerStatus = next;
  emit();
}

export function clearTmdbLogs(): void {
  logLines = [];
  groupOutcomes = {};
  emit();
}

export function getTmdbLogSnapshot(): TmdbLogSnapshot {
  return { lines: logLines, status: workerStatus, outcomes: groupOutcomes };
}

export function subscribeTmdbLog(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
