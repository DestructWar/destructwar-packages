import { AsyncLocalStorage } from 'node:async_hooks';
import { Channel, type ChannelStats } from './channel.js';
import { LEVELS, type Level, type LogRecord } from './record.js';
import { Redactor, type RedactOptions } from './redact.js';
import { DEFAULT_LIMITS, toPlain, type SerializeLimits } from './serialize.js';
import { consoleTransport, type Transport } from './transports.js';

export interface LoggerOptions {
  name?: string;
  /** Lowest level to record. Defaults to "info". */
  level?: Level;
  transports?: readonly Transport[];
  redact?: RedactOptions;
  /** Data added to every record. */
  context?: Record<string, unknown>;
  limits?: Partial<SerializeLimits>;
  /** Records each transport may hold before the oldest are dropped. Defaults to 10,000. */
  queueLimit?: number;
  /** Called when a transport fails. Defaults to a short note on stderr. */
  onTransportError?: (error: unknown, transport: string) => void;
}

interface Shared { level: Level; channels: Channel[]; redactor: Redactor; limits: SerializeLimits; closed: boolean }

const storage = new AsyncLocalStorage<Record<string, unknown>>();

/** Adds data to every record logged inside `task`, including after awaits. */
export function withContext<T>(context: Record<string, unknown>, task: () => T): T {
  return storage.run({ ...storage.getStore(), ...context }, task);
}

export class Logger {
  private constructor(private readonly shared: Shared, private readonly name: string | undefined, private readonly context: Record<string, unknown>) {}

  static create(options: LoggerOptions = {}): Logger {
    const limit = options.queueLimit ?? 10_000;
    if (!Number.isInteger(limit) || limit < 1) throw new RangeError('queueLimit must be a whole number of 1 or more.');
    const redactor = new Redactor(options.redact);
    const onError = options.onTransportError ?? ((error, transport) => {
      process.stderr.write(`logger: the ${transport} transport failed: ${redactor.text(error instanceof Error ? error.message : String(error))}\n`);
    });
    const shared: Shared = {
      level: checkLevel(options.level ?? 'info'),
      channels: (options.transports ?? [consoleTransport()]).map((transport) => new Channel(transport, limit, 500, onError)),
      redactor,
      limits: { ...DEFAULT_LIMITS, ...options.limits },
      closed: false,
    };
    return new Logger(shared, options.name, options.context ?? {});
  }

  get level(): Level { return this.shared.level; }
  /** Changes the level for this logger and every logger created from it. */
  set level(level: Level) { this.shared.level = checkLevel(level); }

  isEnabled(level: Level): boolean { return !this.shared.closed && LEVELS[level] >= LEVELS[this.shared.level]; }

  /** Creates a logger that shares transports and adds a name segment or data. */
  child(options: { name?: string; context?: Record<string, unknown> }): Logger {
    const name = [this.name, options.name].filter(Boolean).join(':') || undefined;
    return new Logger(this.shared, name, { ...this.context, ...options.context });
  }

  trace(message: string, data?: unknown): void { this.log('trace', message, data); }
  debug(message: string, data?: unknown): void { this.log('debug', message, data); }
  info(message: string, data?: unknown): void { this.log('info', message, data); }
  warn(message: string, data?: unknown): void { this.log('warn', message, data); }
  error(message: string, data?: unknown): void { this.log('error', message, data); }
  fatal(message: string, data?: unknown): void { this.log('fatal', message, data); }

  /** Logs a record. An Error passed as data is stored under `error`. Logging never throws. */
  log(level: Level, message: string, data?: unknown): void {
    if (!this.isEnabled(level)) return;
    const channels = this.shared.channels.filter(({ transport }) => !transport.level || LEVELS[level] >= LEVELS[transport.level]);
    if (!channels.length) return;
    const { redactor, limits } = this.shared;
    let plain: Record<string, unknown>;
    try {
      const own = data === undefined ? {} : data instanceof Error ? { error: data } : typeof data === 'object' && data !== null && !Array.isArray(data) ? data : { value: data };
      // Copied now, so later changes to the caller's objects do not alter the record.
      plain = toPlain(combine(storage.getStore(), this.context, own as Record<string, unknown>), redactor, limits) as Record<string, unknown>;
    } catch {
      plain = { note: 'The data for this record could not be read.' };
    }
    const record: LogRecord = { time: new Date().toISOString(), level, ...(this.name ? { logger: this.name } : {}), message: toPlain(String(message), redactor, limits) as string, data: plain };
    for (const channel of channels) channel.push(record);
  }

  /** Resolves when everything logged so far has been handed to every transport. */
  async flush(): Promise<void> {
    await Promise.all(this.shared.channels.map((channel) => channel.flush()));
  }

  /** Flushes, then closes the transports. Later calls are ignored. Call this before exiting. */
  async close(): Promise<void> {
    if (this.shared.closed) return;
    this.shared.closed = true;
    await Promise.all(this.shared.channels.map((channel) => channel.close()));
  }

  stats(): ChannelStats[] { return this.shared.channels.map(({ stats }) => ({ ...stats })); }
}

/** Merges sources without reading their values, so one throwing getter cannot discard the rest. */
function combine(...sources: (Record<string, unknown> | undefined)[]): object {
  const target = {};
  for (const source of sources) {
    for (const key of Object.keys(source ?? {})) Object.defineProperty(target, key, { get: () => source![key], enumerable: true, configurable: true });
  }
  return target;
}

function checkLevel(level: Level): Level {
  if (!Object.hasOwn(LEVELS, level)) throw new RangeError(`Unknown log level "${level}". Use one of: ${Object.keys(LEVELS).join(', ')}.`);
  return level;
}

export const createLogger = (options?: LoggerOptions): Logger => Logger.create(options);
