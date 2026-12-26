import { SecurityError } from './errors.js';

export interface LimitResult { allowed: boolean; remaining: number; retryAfterMs: number }
export interface RateLimitOptions {
  /** Actions allowed in each window. */
  limit: number;
  windowMs: number;
  /** Keys tracked at once. When full, new keys are refused until old ones expire. Defaults to 100,000. */
  maxKeys?: number;
  now?: () => number;
}

/** Sliding-window limiter. Memory is bounded by `limit * maxKeys` timestamps. */
export class RateLimiter {
  private readonly hits = new Map<string, number[]>();
  private readonly now: () => number;
  private readonly maxKeys: number;

  constructor(private readonly options: RateLimitOptions) {
    positive(options.limit, 'limit');
    positive(options.windowMs, 'windowMs');
    this.maxKeys = positive(options.maxKeys ?? 100_000, 'maxKeys');
    // performance.now() does not jump when the system clock changes.
    this.now = options.now ?? (() => performance.now());
  }

  /** Records one action for a key, or reports how long to wait. Refused attempts are not counted. */
  take(key: string): LimitResult {
    const { limit, windowMs } = this.options;
    const now = this.now();
    let times = this.hits.get(key);
    if (!times) {
      if (this.hits.size >= this.maxKeys) this.prune(now);
      if (this.hits.size >= this.maxKeys) return { allowed: false, remaining: 0, retryAfterMs: windowMs };
      times = [];
    }
    while (times.length && times[0]! <= now - windowMs) times.shift();
    if (times.length >= limit) return { allowed: false, remaining: 0, retryAfterMs: Math.ceil(times[0]! + windowMs - now) };
    times.push(now);
    this.hits.set(key, times);
    return { allowed: true, remaining: limit - times.length, retryAfterMs: 0 };
  }

  reset(key: string): void { this.hits.delete(key); }
  get size(): number { return this.hits.size; }

  private prune(now: number): void {
    for (const [key, times] of this.hits) if ((times.at(-1) ?? 0) <= now - this.options.windowMs) this.hits.delete(key);
  }
}

/** Runs a bounded number of tasks at once and holds a bounded number waiting. */
export class ConcurrencyLimiter {
  private active = 0;
  private readonly waiting: (() => void)[] = [];

  constructor(private readonly limit: number, private readonly maxWaiting = 100) {
    positive(limit, 'limit');
    if (!Number.isInteger(maxWaiting) || maxWaiting < 0) throw new RangeError('maxWaiting must be 0 or more.');
  }

  async run<T>(task: () => Promise<T> | T): Promise<T> {
    if (this.active >= this.limit) {
      if (this.waiting.length >= this.maxWaiting) throw new SecurityError('BUSY', 'Too many operations are waiting.');
      // The finishing task hands its slot over directly, so `active` stays unchanged.
      await new Promise<void>((resolve) => { this.waiting.push(resolve); });
    } else this.active++;
    try { return await task(); } finally {
      const next = this.waiting.shift();
      if (next) next(); else this.active--;
    }
  }

  get pending(): number { return this.waiting.length; }
}

/** Rejects after a time limit and aborts the signal given to the task, which must honor it to stop working. */
export async function withTimeout<T>(task: (signal: AbortSignal) => Promise<T>, ms: number): Promise<T> {
  positive(ms, 'ms');
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      task(controller.signal),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          const error = new SecurityError('TIMEOUT', 'The operation took too long.');
          controller.abort(error);
          reject(error);
        }, ms);
      }),
    ]);
  } finally { clearTimeout(timer); }
}

function positive(value: number, name: string): number {
  if (!Number.isFinite(value) || value <= 0) throw new RangeError(`${name} must be greater than 0.`);
  return value;
}
