/** Exit code of a worker that a restart cannot help, such as one with a wrong token. */
export const FATAL_EXIT_CODE = 78;
/** Throw this in a worker when a restart cannot help. */
export class FatalError extends Error { override readonly name = 'FatalError'; }

export interface WorkerHealth {
  rssBytes: number; heapBytes: number;
  /** Share of one processor core since the last report, 0 to 1 or more. */
  cpu: number;
  /** The longest wait of the event loop since the last report. */
  loopDelayMs: number;
  /** Answers with status 401, 403 or 429 since the last report. */
  invalidRequests: number;
  /** Own values, such as the number of servers. */
  extra: Record<string, number>;
}
export interface PlainError { name: string; message: string }

export type ToWorker =
  | { type: 'start'; name: string; token: string | undefined; config: unknown; heartbeatMs: number }
  | { type: 'task'; id: number; task: string; data: unknown }
  | { type: 'cancel'; id: number }
  | { type: 'message'; data: unknown }
  | { type: 'stop' };
export type ToCluster =
  | { type: 'hello' }
  | { type: 'ready'; tasks: string[] }
  | { type: 'health'; health: WorkerHealth }
  | { type: 'result'; id: number; value: unknown }
  | { type: 'failure'; id: number; error: PlainError }
  | { type: 'message'; data: unknown }
  | { type: 'fatal'; error: PlainError };

export const plainError = (error: unknown): PlainError => (error instanceof Error ? { name: error.name, message: error.message } : { name: 'Error', message: String(error) });
