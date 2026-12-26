import type { LogRecord } from './record.js';
import type { Transport } from './transports.js';

export interface ChannelStats { transport: string; queued: number; written: number; dropped: number; failed: number }

/** Queue for one transport. It never throws into the caller and never grows past its limit. */
export class Channel {
  private queue: LogRecord[] = [];
  private running: Promise<void> | undefined;
  private unreported = 0;
  readonly stats: ChannelStats;

  constructor(
    readonly transport: Transport,
    private readonly limit: number,
    private readonly batch: number,
    private readonly onError: (error: unknown, transport: string) => void,
  ) {
    this.stats = { transport: transport.name, queued: 0, written: 0, dropped: 0, failed: 0 };
  }

  push(record: LogRecord): void {
    if (this.queue.length >= this.limit) {
      this.queue.shift();
      this.stats.dropped++;
      this.unreported++;
    }
    this.queue.push(record);
    this.stats.queued = this.queue.length;
    this.running ??= this.drain();
  }

  private async drain(): Promise<void> {
    // Wait a tick so records logged together are written together.
    await new Promise((resolve) => { setImmediate(resolve); });
    while (this.queue.length) {
      const records = this.queue.splice(0, this.batch);
      this.stats.queued = this.queue.length;
      if (this.unreported) {
        records.unshift({ time: records[0]!.time, level: 'warn', message: `${this.unreported} log record(s) were dropped because the queue was full`, data: {} });
        this.unreported = 0;
      }
      try {
        await this.transport.write(records);
        this.stats.written += records.length;
      } catch (error) {
        this.stats.failed += records.length;
        try { this.onError(error, this.transport.name); } catch { /* A failing error handler must not stop logging. */ }
      }
    }
    this.running = undefined;
  }

  async flush(): Promise<void> {
    while (this.running) await this.running;
  }

  async close(): Promise<void> {
    await this.flush();
    await this.transport.close?.();
  }
}
