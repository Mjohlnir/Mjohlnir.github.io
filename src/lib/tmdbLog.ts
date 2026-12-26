export type TmdbWorkerStatus = 'idle' | 'running' | 'unavailable';

export type TmdbReviewStatus =
  | 'matched'
  | 'candidate_found'
  | 'ambiguous_review'
  | 'unmatched'
  | 'error';

export interface TmdbDiagnosticDetail {
  query_raw: string;
  query_cleaned: string;
  endpoints_tried: string[];
  candidates_count: number;
  http_status_or_error: string | null;
  review_status: TmdbReviewStatus;
}

export interface TmdbGroupOutcome {
  status: 'saved' | 'candidate_found' | 'ambiguous_review' | 'unmatched' | 'error' | 'unavailable';
  detail: string;
  diagnostic?: TmdbDiagnosticDetail;
  at: number;
}

export function formatTmdbDiagnosticLine(diag: TmdbDiagnosticDetail): string {
  const endpoints = diag.endpoints_tried.length > 0 ? diag.endpoints_tried.join(',') : 'nenhum';
  const errPart = diag.http_status_or_error ?? 'none';
  return `query_raw="${diag.query_raw}" | query_cleaned="${diag.query_cleaned}" | endpoints_tried=[${endpoints}] | candidates_count=${diag.candidates_count} | http_status_or_error=${errPart}`;
}

export interface TmdbRunStats {
  total: number;
  processed: number;
  resolved: number;
  skipped: number;
  failed: number;
  autoPendingCount?: number;
  exceptionsCount?: number;
  noPosterCount?: number;
  currentLabel: string | null;
  active: boolean;
  cancelled?: boolean;
  startedAt?: number;
  finishedAt?: number;
}

export interface TmdbLogSnapshot {
  lines: string[];
  status: TmdbWorkerStatus;
  progressLabel: string | null;
  runStats: TmdbRunStats | null;
  outcomes: Record<string, TmdbGroupOutcome>;
}

const MAX_TMDB_LOG_LINES = 300;
let logLines: string[] = [];
let workerStatus: TmdbWorkerStatus = 'idle';
let activeWorkerOwner: string | null = null;
let workerProgressLabel: string | null = null;
let workerRunStats: TmdbRunStats | null = null;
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
  diagnostic?: TmdbDiagnosticDetail,
): void {
  groupOutcomes = {
    ...groupOutcomes,
    [groupId]: {
      status,
      detail,
      ...(diagnostic ? { diagnostic } : {}),
      at: Date.now(),
    },
  };
  emit();
}

export function setTmdbWorkerStatus(next: TmdbWorkerStatus, owner?: string): void {
  if (next === 'running') {
    activeWorkerOwner = owner ?? 'default';
  } else if (next === 'idle') {
    if (owner && activeWorkerOwner && owner !== activeWorkerOwner) {
      return;
    }
    activeWorkerOwner = null;
    workerProgressLabel = null;
  } else if (next === 'unavailable') {
    activeWorkerOwner = null;
    workerProgressLabel = null;
  }
  if (workerStatus === next && next !== 'running') return;
  workerStatus = next;
  emit();
}

export function setTmdbWorkerProgress(label: string | null): void {
  if (workerProgressLabel === label) return;
  workerProgressLabel = label;
  emit();
}

export function setTmdbRunStats(next: TmdbRunStats | null): void {
  workerRunStats = next;
  emit();
}

export function clearTmdbLogs(): void {
  logLines = [];
  groupOutcomes = {};
  if (!workerRunStats?.active) {
    workerRunStats = null;
  }
  emit();
}

export function getTmdbLogSnapshot(): TmdbLogSnapshot {
  return {
    lines: logLines,
    status: workerStatus,
    progressLabel: workerProgressLabel,
    runStats: workerRunStats,
    outcomes: groupOutcomes,
  };
}

export function subscribeTmdbLog(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
