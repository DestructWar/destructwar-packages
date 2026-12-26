import { monitorEventLoopDelay } from 'node:perf_hooks';
import type { Client } from 'discord.js';
import { FATAL_EXIT_CODE, FatalError, type ToCluster, type ToWorker, plainError } from './protocol.js';

export type TaskHandler = (data: never, context: { signal: AbortSignal }) => unknown;
export interface WorkerContext<Config = unknown> {
  name: string;
  /** Token of this worker. No other process receives it. */
  token: string | undefined;
  config: Config;
  /** Answers a kind of task. The signal ends when nobody waits for the result any more. */
  handle(task: string, handler: TaskHandler): void;
  send(data: unknown): void;
  onMessage(listener: (data: unknown) => void): void;
  /** Runs before the process ends, last added first. */
  onStop(task: () => unknown): void;
  /** Adds an own value to the health report. */
  report(name: string, value: () => number): void;
  /** Counts a refused Discord request. `connectClient` does this by itself. */
  countInvalidRequest(): void;
  stop(): void;
}

/** Call this once in the file of a worker. The worker counts as ready when `setup` has finished. */
export function runWorker<Config = unknown>(setup: (context: WorkerContext<Config>) => unknown): void {
  if (!process.send) throw new Error('This file is a worker. Start it through a Cluster.');
  const send = (message: ToCluster) => { if (process.connected) process.send!(message, () => {}); };
  const handlers = new Map<string, TaskHandler>(); const running = new Map<number, AbortController>(); const listeners: ((data: unknown) => void)[] = []; const endings: (() => unknown)[] = []; const values = new Map<string, () => number>();
  let invalidRequests = 0; let stopping = false; let beat: NodeJS.Timeout | undefined;
  const stop = async (code = 0) => {
    if (stopping) return; stopping = true; clearInterval(beat);
    for (const controller of running.values()) controller.abort(new Error('The worker is stopping.'));
    for (const task of endings.reverse()) { try { await task(); } catch (error) { console.error(error); } }
    process.exit(code);
  };
  const fail = (error: unknown, fatal: boolean) => { console.error(error); send({ type: 'fatal', error: plainError(error) }); void stop(fatal ? FATAL_EXIT_CODE : 1); };
  // Without its cluster nobody could stop this process.
  process.once('disconnect', () => { void stop(); });
  // Ctrl+C reaches every process of a terminal. The cluster decides about the order.
  process.on('SIGINT', () => {}); process.on('SIGTERM', () => { void stop(); });
  process.on('uncaughtException', (error) => fail(error, error instanceof FatalError)); process.on('unhandledRejection', (error) => fail(error, error instanceof FatalError));

  const start = async (message: Extract<ToWorker, { type: 'start' }>) => {
    const delay = monitorEventLoopDelay({ resolution: 20 }); delay.enable(); let cpu = process.cpuUsage(); let since = performance.now();
    beat = setInterval(() => {
      const used = process.cpuUsage(cpu); const now = performance.now(); const { rss, heapUsed } = process.memoryUsage();
      send({ type: 'health', health: { rssBytes: rss, heapBytes: heapUsed, cpu: (used.user + used.system) / 1000 / (now - since), loopDelayMs: Math.max(0, delay.max / 1e6 - 20), invalidRequests, extra: Object.fromEntries([...values].map(([name, value]) => [name, value()])) } });
      cpu = process.cpuUsage(); since = now; delay.reset(); invalidRequests = 0;
    }, message.heartbeatMs);
    const context: WorkerContext<Config> = {
      name: message.name, token: message.token, config: message.config as Config,
      handle(task, handler) { if (handlers.has(task)) throw new Error(`The task "${task}" has two handlers.`); handlers.set(task, handler); },
      send: (data) => send({ type: 'message', data }), onMessage: (listener) => { listeners.push(listener); }, onStop: (task) => { endings.push(task); }, report: (name, value) => { values.set(name, value); }, countInvalidRequest: () => { invalidRequests += 1; }, stop: () => { void stop(); },
    };
    await setup(context); send({ type: 'ready', tasks: [...handlers.keys()] });
  };
  const work = async ({ id, task, data }: Extract<ToWorker, { type: 'task' }>) => {
    const controller = new AbortController(); running.set(id, controller);
    try { const handler = handlers.get(task); if (!handler) throw new Error(`Unknown task "${task}".`); const value = await handler(data as never, { signal: controller.signal }); send({ type: 'result', id, value }); } catch (error) { /* The end of the worker is not a failure of the task. The cluster decides about it. */ if (!stopping) send({ type: 'failure', id, error: plainError(error) }); } finally { running.delete(id); }
  };
  process.on('message', (message: ToWorker) => {
    if (stopping) return;
    switch (message.type) {
      case 'start': start(message).catch((error: unknown) => fail(error, error instanceof FatalError)); return;
      case 'task': void work(message); return;
      case 'cancel': running.get(message.id)?.abort(new Error('Nobody waits for this task any more.')); return;
      case 'message': for (const listener of listeners) listener(message.data); return;
      case 'stop': void stop(); return;
    }
  });
  send({ type: 'hello' });
}

/** Logs a discord.js client in with the token of this worker, reports its state and ends it with the worker. */
export async function connectClient(worker: WorkerContext, client: Client, { applicationId }: { applicationId?: string } = {}): Promise<void> {
  worker.onStop(() => client.destroy()); worker.report('servers', () => client.guilds.cache.size); worker.report('pingMs', () => client.ws.ping);
  client.rest.on('response', (_request, { status }) => { if (status === 401 || status === 403 || status === 429) worker.countInvalidRequest(); });
  if (!worker.token) throw new FatalError(`The worker "${worker.name}" has no token.`);
  const ready = new Promise<void>((resolve) => { client.once('clientReady', () => resolve()); });
  try { await client.login(worker.token); } catch (error) { if ((error as { code?: unknown }).code === 'TokenInvalid' || /disallowed intents/i.test((error as Error).message)) throw new FatalError(`${worker.name}: ${(error as Error).message}`, { cause: error }); throw error; }
  await ready;
  if (applicationId && client.application?.id !== applicationId) throw new FatalError(`The token of "${worker.name}" belongs to another application.`);
}
