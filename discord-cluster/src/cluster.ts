import { type ChildProcess, type ForkOptions, fork } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { fileURLToPath } from 'node:url';
import { RateLimiter } from '@destructwar/security';
import { FATAL_EXIT_CODE, type PlainError, type ToCluster, type ToWorker, type WorkerHealth } from './protocol.js';
import { assertDifferent } from './tokens.js';

export type WorkerStatus = 'stopped' | 'starting' | 'online' | 'stopping' | 'waiting' | 'failed';
export interface RestartPolicy {
  /** `always` also restarts a worker that ended by itself without an error. */
  mode?: 'on-failure' | 'always' | 'never';
  /** A worker that crashes more often within `windowMs` stays off. */
  maxCrashes?: number; windowMs?: number;
  /** Doubles with every crash, up to `maxDelayMs`. */
  baseDelayMs?: number; maxDelayMs?: number;
}
export interface WorkerOptions {
  name: string;
  /** File that calls `runWorker`. */
  file: string | URL;
  token?: string;
  /** Only this worker receives it. It must survive JSON. */
  config?: unknown;
  /** Tasks at the same time. */
  concurrency?: number;
  /** Restarted in an orderly way when three reports in a row are above this. */
  maxMemoryMb?: number;
  /** More environment variables. Others are not passed on, apart from what a program needs to run. */
  env?: Record<string, string>;
  restart?: RestartPolicy;
}
export interface ClusterOptions {
  workers: readonly WorkerOptions[];
  restart?: RestartPolicy;
  heartbeatMs?: number;
  /** A worker is replaced after this many missed reports. */
  missedHeartbeats?: number;
  startTimeoutMs?: number; stopTimeoutMs?: number;
  /** Pause between two starts, so that not all bots connect at once. */
  startGapMs?: number;
  /** Waiting tasks. More are refused. */
  queueLimit?: number;
  /** Rates for the whole cluster. More workers do not raise them. */
  budgets?: Record<string, { limit: number; windowMs: number }>;
  /** Discord blocks an address after 10,000 refused requests in 10 minutes. Tasks stop at this number until the window has passed. */
  invalidRequestLimit?: number;
  spawn?: (file: string, args: string[], options: ForkOptions) => ChildProcess;
}
export interface TaskOptions {
  /** Only this worker. */
  worker?: string;
  /** Tasks with the same key go to the same worker while it is online, such as everything of one server. */
  key?: string;
  /** Counts against this budget. `budgetKey` separates servers or channels. */
  budget?: string; budgetKey?: string;
  timeoutMs?: number; signal?: AbortSignal;
  /** Try again on another worker when the first one ends. Only for tasks that may happen twice. */
  retry?: boolean;
}
export type TaskErrorCode = 'UNKNOWN_WORKER' | 'NO_WORKER' | 'QUEUE_FULL' | 'TIMEOUT' | 'ABORTED' | 'WORKER_LOST' | 'BUDGET' | 'PAUSED' | 'CLOSED' | 'FAILED';
export class TaskError extends Error { override readonly name = 'TaskError'; constructor(readonly code: TaskErrorCode, message: string, readonly retryAfterMs?: number) { super(message); } }
export interface WorkerInfo { name: string; status: WorkerStatus; pid: number | undefined; startedAt: number | undefined; restarts: number; crashes: number; running: number; tasks: readonly string[]; health: WorkerHealth | undefined; lastError: PlainError | undefined }
interface ClusterEvents { status: [name: string, status: WorkerStatus]; health: [name: string, health: WorkerHealth]; message: [name: string, data: unknown]; problem: [name: string, text: string]; paused: [untilMs: number] }

interface Unit { options: WorkerOptions; status: WorkerStatus; child: ChildProcess | undefined; ended: Promise<void>; startedAt: number | undefined; restarts: number; crashes: number[]; tasks: string[]; health: WorkerHealth | undefined; lastBeat: number; heavy: number; lastError: PlainError | undefined; running: Map<number, Job>; timer: NodeJS.Timeout | undefined; killer: NodeJS.Timeout | undefined; again: boolean; crashed: boolean }
interface Job { id: number; task: string; data: unknown; options: TaskOptions; resolve(value: unknown): void; reject(error: Error): void; unit: Unit | undefined }

/** What Node.js and the system need. Everything else, such as other tokens, stays in this process. */
const PASSED_ON = /^(?:PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|TEMP|TMP|TMPDIR|HOME|USERPROFILE|APPDATA|LOCALAPPDATA|LANG|LC_ALL|TZ|NODE_ENV|NODE_EXTRA_CA_CERTS|FORCE_COLOR|NO_COLOR)$/i;
const pause = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });

/** Starts each bot in a process of its own, watches it, restarts it and gives it work. */
export class Cluster extends EventEmitter<ClusterEvents> {
  private readonly units = new Map<string, Unit>(); private readonly queue: Job[] = []; private readonly sticky = new Map<string, string>(); private readonly budgets = new Map<string, RateLimiter>();
  private readonly heartbeatMs: number; private readonly invalid: { at: number; count: number }[] = [];
  private nextId = 1; private watcher: NodeJS.Timeout | undefined; private closing = false; private pausedUntil = 0;
  constructor(private readonly options: ClusterOptions) {
    super(); this.heartbeatMs = options.heartbeatMs ?? 5000;
    assertDifferent(options.workers.map(({ name, token }) => ({ name, token })));
    for (const worker of options.workers) { if (this.units.has(worker.name)) throw new Error(`The worker "${worker.name}" exists twice.`); this.units.set(worker.name, { options: worker, status: 'stopped', child: undefined, ended: Promise.resolve(), startedAt: undefined, restarts: 0, crashes: [], tasks: [], health: undefined, lastBeat: 0, heavy: 0, lastError: undefined, running: new Map(), timer: undefined, killer: undefined, again: false, crashed: false }); }
    for (const [name, rule] of Object.entries(options.budgets ?? {})) this.budgets.set(name, new RateLimiter(rule));
  }

  /** Starts every worker and resolves when each one is online or has failed. */
  async start(): Promise<WorkerInfo[]> {
    this.closing = false; this.watcher ??= setInterval(() => this.watch(), this.heartbeatMs);
    const started: Promise<void>[] = [];
    for (const unit of this.units.values()) { if (unit.child || this.closing) continue; if (started.length) await pause(this.options.startGapMs ?? 1000); this.launch(unit); started.push(this.settled(unit)); }
    await Promise.all(started); return this.list();
  }
  private settled(unit: Unit): Promise<void> { return new Promise((resolve) => { const done = () => ['online', 'failed', 'stopped'].includes(unit.status); if (done()) { resolve(); return; } const listener = (name: string) => { if (name === unit.options.name && done()) { this.off('status', listener); resolve(); } }; this.on('status', listener); }); }
  list(): WorkerInfo[] { return [...this.units.values()].map((unit) => ({ name: unit.options.name, status: unit.status, pid: unit.child?.pid, startedAt: unit.startedAt, restarts: unit.restarts, crashes: unit.crashes.length, running: unit.running.size, tasks: unit.tasks, health: unit.health, lastError: unit.lastError })); }
  get waiting(): number { return this.queue.length; }
  private unit(name: string): Unit { const unit = this.units.get(name); if (!unit) throw new TaskError('UNKNOWN_WORKER', `There is no worker "${name}".`); return unit; }
  private setStatus(unit: Unit, status: WorkerStatus): void { if (unit.status === status) return; unit.status = status; this.emit('status', unit.options.name, status); }
  private post(unit: Unit, message: ToWorker): void { if (unit.child?.connected) unit.child.send(message, () => {}); }

  private launch(unit: Unit): void {
    clearTimeout(unit.timer); const { name, file, token, config, env } = unit.options;
    const child = (this.options.spawn ?? fork)(file instanceof URL ? fileURLToPath(file) : file, [], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'], env: { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => PASSED_ON.test(key))), ...env } });
    Object.assign(unit, { child, startedAt: Date.now(), lastBeat: Date.now(), tasks: [], health: undefined, heavy: 0, again: false, crashed: false }); this.setStatus(unit, 'starting');
    let finished = false;
    unit.ended = new Promise((resolve) => {
      const end = (code: number | null) => { if (finished) return; finished = true; this.ended(unit, code); resolve(); };
      child.once('exit', end); child.once('error', (error) => { unit.lastError = { name: error.name, message: error.message }; if (child.pid === undefined) end(1); });
    });
    child.on('message', (message: ToCluster) => { if (unit.child === child) this.receive(unit, message); });
    // The private channel, because arguments and variables of a process are visible to other programs.
    this.post(unit, { type: 'start', name, token, config, heartbeatMs: this.heartbeatMs });
    unit.timer = setTimeout(() => { if (unit.status === 'starting') this.replace(unit, 'It did not start in time.'); }, this.options.startTimeoutMs ?? 60_000);
  }
  private receive(unit: Unit, message: ToCluster): void {
    unit.lastBeat = Date.now(); const { name, maxMemoryMb } = unit.options;
    switch (message.type) {
      case 'ready': clearTimeout(unit.timer); unit.tasks = message.tasks; if (unit.status === 'starting') this.setStatus(unit, 'online'); this.pump(); return;
      case 'health':
        unit.health = message.health; this.emit('health', name, message.health); this.countInvalid(message.health.invalidRequests);
        unit.heavy = maxMemoryMb && message.health.rssBytes > maxMemoryMb * 1048576 ? unit.heavy + 1 : 0;
        if (unit.heavy >= 3 && unit.status === 'online') { this.emit('problem', name, `It used more than ${maxMemoryMb} MB and is restarted.`); void this.restart(name); }
        return;
      case 'result': case 'failure': { const job = unit.running.get(message.id); if (!job) return; unit.running.delete(message.id); if (message.type === 'result') job.resolve(message.value); else job.reject(new TaskError('FAILED', message.error.message)); this.pump(); return; }
      case 'message': this.emit('message', name, message.data); return;
      case 'fatal': unit.lastError = message.error; return;
      default:
    }
  }
  private watch(): void {
    const limit = this.heartbeatMs * (this.options.missedHeartbeats ?? 3);
    for (const unit of this.units.values()) if (unit.status === 'online' && Date.now() - unit.lastBeat > limit) this.replace(unit, 'It did not answer any more.');
    this.pump();
  }
  /** For a worker that hangs and cannot end by itself. */
  private replace(unit: Unit, reason: string): void { this.emit('problem', unit.options.name, reason); unit.lastError = { name: 'Error', message: reason }; unit.crashed = true; unit.child?.kill('SIGKILL'); }

  private ended(unit: Unit, code: number | null): void {
    clearTimeout(unit.timer); clearTimeout(unit.killer); unit.child = undefined; const asked = unit.status === 'stopping';
    const lost = [...unit.running.values()]; unit.running.clear();
    for (const [key, name] of this.sticky) if (name === unit.options.name) this.sticky.delete(key);
    for (const job of lost) if (job.options.retry && !job.options.worker && !this.closing) { job.unit = undefined; this.queue.unshift(job); } else job.reject(new TaskError('WORKER_LOST', `The worker "${unit.options.name}" ended before the task was done.`));
    const { mode = 'on-failure', maxCrashes = 5, windowMs = 600_000, baseDelayMs = 1000, maxDelayMs = 60_000 } = { ...this.options.restart, ...unit.options.restart };
    if (asked && !unit.crashed) { this.setStatus(unit, 'stopped'); if (unit.again && !this.closing) { unit.restarts += 1; this.launch(unit); } return; }
    const failed = code !== 0 || unit.crashed; const now = Date.now();
    if (failed) unit.crashes = [...unit.crashes.filter((at) => now - at < windowMs), now];
    if (this.closing) { this.setStatus(unit, 'stopped'); return; }
    if (code === FATAL_EXIT_CODE || (failed && (mode === 'never' || unit.crashes.length > maxCrashes))) { this.emit('problem', unit.options.name, code === FATAL_EXIT_CODE ? 'It stays off, because a restart cannot help.' : mode === 'never' ? 'It crashed and stays off.' : `It stays off after ${unit.crashes.length} crashes.`); this.setStatus(unit, 'failed'); this.pump(); return; }
    if (!failed && mode !== 'always') { this.setStatus(unit, 'stopped'); this.pump(); return; }
    this.setStatus(unit, 'waiting');
    unit.timer = setTimeout(() => { unit.restarts += 1; this.launch(unit); }, Math.min(maxDelayMs, baseDelayMs * 2 ** Math.max(0, unit.crashes.length - 1)));
  }

  /** Lets the worker finish what `onStop` contains, then ends it. */
  async stopWorker(name: string): Promise<void> {
    const unit = this.unit(name); unit.again = false; if (!unit.child) { clearTimeout(unit.timer); this.setStatus(unit, 'stopped'); return; }
    if (unit.status !== 'stopping') { this.setStatus(unit, 'stopping'); this.post(unit, { type: 'stop' }); const { child } = unit; unit.killer = setTimeout(() => { this.emit('problem', name, 'It did not stop in time and was ended.'); child.kill('SIGKILL'); }, this.options.stopTimeoutMs ?? 10_000); }
    await unit.ended;
  }
  /** Also starts a worker that is off, and forgets its crashes. */
  async restart(name: string): Promise<void> {
    const unit = this.unit(name); unit.crashes = []; if (this.closing) throw new TaskError('CLOSED', 'The cluster is stopping.');
    if (unit.child) { const stopped = this.stopWorker(name); unit.again = true; await stopped; } else { unit.restarts += 1; this.launch(unit); }
    await this.settled(unit);
  }
  /** Stops all workers together. Waiting tasks are refused. */
  async stop(): Promise<void> {
    this.closing = true; clearInterval(this.watcher); this.watcher = undefined;
    for (const job of this.queue.splice(0)) job.reject(new TaskError('CLOSED', 'The cluster is stopping.'));
    await Promise.all([...this.units.keys()].map((name) => this.stopWorker(name)));
  }

  send(name: string, data: unknown): void { this.post(this.unit(name), { type: 'message', data }); }
  broadcast(data: unknown): void { for (const unit of this.units.values()) this.post(unit, { type: 'message', data }); }

  private countInvalid(count: number): void {
    const now = Date.now(); if (count) this.invalid.push({ at: now, count }); while (this.invalid[0] && now - this.invalid[0].at > 600_000) this.invalid.shift();
    const total = this.invalid.reduce((sum, entry) => sum + entry.count, 0);
    if (total >= (this.options.invalidRequestLimit ?? 5000) && this.pausedUntil < now) { this.pausedUntil = this.invalid[0]!.at + 600_000; this.emit('paused', this.pausedUntil); }
  }
  /** Gives a task to the least busy worker that can do it. */
  run<Result = unknown>(task: string, data?: unknown, options: TaskOptions = {}): Promise<Result> {
    return new Promise<Result>((resolve, reject) => {
      if (this.closing) throw new TaskError('CLOSED', 'The cluster is stopping.');
      if (options.signal?.aborted) throw new TaskError('ABORTED', 'The task was cancelled.');
      if (options.worker) this.unit(options.worker);
      const wait = this.pausedUntil - Date.now(); if (wait > 0) throw new TaskError('PAUSED', 'Discord refused too many requests. Tasks are paused.', wait);
      if (this.queue.length >= (this.options.queueLimit ?? 1000)) throw new TaskError('QUEUE_FULL', 'Too many tasks are waiting.');
      if (options.budget) { const budget = this.budgets.get(options.budget); if (!budget) throw new Error(`There is no budget "${options.budget}".`); const { allowed, retryAfterMs } = budget.take(options.budgetKey ?? ''); if (!allowed) throw new TaskError('BUDGET', `The budget "${options.budget}" is used up.`, retryAfterMs); }
      const finish = () => { clearTimeout(timer); options.signal?.removeEventListener('abort', abort); };
      const job: Job = { id: this.nextId++, task, data, options, unit: undefined, resolve: (value) => { finish(); resolve(value as Result); }, reject: (error) => { finish(); reject(error); } };
      const cancel = (error: TaskError) => { const at = this.queue.indexOf(job); if (at !== -1) this.queue.splice(at, 1); if (job.unit) { this.post(job.unit, { type: 'cancel', id: job.id }); job.unit.running.delete(job.id); } job.reject(error); this.pump(); };
      const abort = () => cancel(new TaskError('ABORTED', 'The task was cancelled.'));
      const timer = setTimeout(() => cancel(new TaskError('TIMEOUT', `The task "${task}" took too long.`)), options.timeoutMs ?? 30_000);
      options.signal?.addEventListener('abort', abort, { once: true });
      this.queue.push(job); this.pump();
    });
  }
  private pump(): void {
    for (let index = 0; index < this.queue.length;) {
      const job = this.queue[index]!; const { worker, key } = job.options; const capable = [...this.units.values()].filter((unit) => (!worker || unit.options.name === worker) && (unit.status !== 'online' || unit.tasks.includes(job.task)));
      // A worker that is starting may be able to do it. When no such worker is left, waiting would be useless.
      if (!capable.some(({ status }) => status !== 'failed' && status !== 'stopped')) { this.queue.splice(index, 1); job.reject(new TaskError('NO_WORKER', `No worker can do "${job.task}".`)); continue; }
      const online = capable.filter((unit) => unit.status === 'online'); const chosen = key === undefined ? undefined : this.sticky.get(key); const preferred = online.find((unit) => unit.options.name === chosen); const free = (preferred ? [preferred] : online).filter((unit) => unit.running.size < (unit.options.concurrency ?? 10)).sort((a, b) => a.running.size - b.running.size)[0];
      if (!free) { index += 1; continue; }
      this.queue.splice(index, 1); if (key !== undefined) { this.sticky.delete(key); this.sticky.set(key, free.options.name); if (this.sticky.size > 10_000) this.sticky.delete(this.sticky.keys().next().value!); }
      job.unit = free; free.running.set(job.id, job); this.post(free, { type: 'task', id: job.id, task: job.task, data: job.data });
    }
  }
}
