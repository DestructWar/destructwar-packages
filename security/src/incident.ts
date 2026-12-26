export type IncidentMode = 'normal' | 'lockdown';
export interface IncidentOptions {
  /** Refusals within the window that start a lockdown. */
  threshold: number;
  windowMs: number;
  /** How long an automatic lockdown lasts. Without it, only `end` stops the lockdown. */
  durationMs?: number;
  /** Refusal codes that count. Defaults to those that suggest an attack rather than a mistake. */
  codes?: readonly string[];
  onChange?: (mode: IncidentMode, reason: string) => void;
  now?: () => number;
}

const SUSPICIOUS = ['ADDRESS_BLOCKED', 'PATH_BLOCKED', 'PROGRAM_BLOCKED', 'ARGUMENT_BLOCKED', 'UNKNOWN_ACTION', 'ZIP_OVERLAP', 'ZIP_LINK'];

/** Counts suspicious refusals and switches to lockdown when there are too many. */
export class IncidentMonitor {
  private times: number[] = [];
  private lockdown: { until: number } | undefined;
  private readonly now: () => number;

  constructor(private readonly options: IncidentOptions) {
    if (!(options.threshold > 0) || !(options.windowMs > 0)) throw new RangeError('threshold and windowMs must be greater than 0.');
    this.now = options.now ?? (() => performance.now());
  }

  get mode(): IncidentMode {
    if (this.lockdown && this.now() >= this.lockdown.until) this.end('duration passed');
    return this.lockdown ? 'lockdown' : 'normal';
  }

  report(code: string): void {
    if (!(this.options.codes ?? SUSPICIOUS).includes(code) || this.mode === 'lockdown') return;
    const now = this.now();
    this.times = this.times.filter((time) => time > now - this.options.windowMs);
    this.times.push(now);
    if (this.times.length >= this.options.threshold) this.start('too many suspicious requests', this.options.durationMs);
  }

  start(reason: string, durationMs?: number): void {
    this.lockdown = { until: durationMs === undefined ? Infinity : this.now() + durationMs };
    this.times = [];
    this.options.onChange?.('lockdown', reason);
  }

  end(reason: string): void {
    if (!this.lockdown) return;
    this.lockdown = undefined;
    this.options.onChange?.('normal', reason);
  }
}
