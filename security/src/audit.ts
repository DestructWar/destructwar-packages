import { createHash, createHmac } from 'node:crypto';
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { redactSecrets } from './redact.js';

export interface AuditEvent { action: string; actor?: string; target?: string; allowed: boolean; reason?: string; details?: Record<string, string | number | boolean> }
export interface AuditRecord extends AuditEvent { sequence: number; time: string; previous: string; hash: string }

const START = '0'.repeat(64);

/**
 * Append-only audit file in which every record includes the hash of the one before it.
 * Editing, removing or reordering records is detected. With `key`, someone who can edit the file but does
 * not have the key cannot rebuild the chain. Removing the newest records is only detectable by comparing
 * with a sequence number stored elsewhere. Use one process per file.
 */
export class AuditLog {
  private state: { sequence: number; hash: string } | undefined;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly file: string, private readonly key?: string) {}

  write(event: AuditEvent): Promise<AuditRecord> {
    const run = this.queue.then(async () => {
      this.state ??= await this.resume();
      const clean = JSON.parse(JSON.stringify(event), (_name, value: unknown) => (typeof value === 'string' ? redactSecrets(value).slice(0, 1000) : value)) as AuditEvent;
      const body = { sequence: this.state.sequence + 1, time: new Date().toISOString(), ...clean, previous: this.state.hash };
      const record: AuditRecord = { ...body, hash: this.digest(JSON.stringify(body)) };
      await appendFile(this.file, `${JSON.stringify(record)}\n`, { mode: 0o600 });
      this.state = { sequence: record.sequence, hash: record.hash };
      return record;
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** Checks the whole chain. `brokenAt` is the first line that does not match. */
  async verify(): Promise<{ valid: boolean; records: number; brokenAt?: number }> {
    await this.queue;
    let previous = START;
    let sequence = 0;
    for (const line of await this.lines()) {
      try {
        const { hash, ...body } = JSON.parse(line) as AuditRecord;
        if (body.sequence !== sequence + 1 || body.previous !== previous || hash !== this.digest(JSON.stringify(body))) return { valid: false, records: sequence, brokenAt: sequence + 1 };
        previous = hash;
        sequence++;
      } catch { return { valid: false, records: sequence, brokenAt: sequence + 1 }; }
    }
    return { valid: true, records: sequence };
  }

  private digest(text: string): string {
    return (this.key ? createHmac('sha256', this.key) : createHash('sha256')).update(text).digest('hex');
  }

  private async lines(): Promise<string[]> {
    try { return (await readFile(this.file, 'utf8')).split('\n').filter(Boolean); } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
  }

  private async resume(): Promise<{ sequence: number; hash: string }> {
    await mkdir(path.dirname(path.resolve(this.file)), { recursive: true });
    const last = (await this.lines()).at(-1);
    if (!last) return { sequence: 0, hash: START };
    const { sequence, hash } = JSON.parse(last) as AuditRecord;
    return { sequence, hash };
  }
}
