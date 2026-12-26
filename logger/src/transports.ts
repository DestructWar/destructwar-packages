import { open, mkdir, readdir, rename, rm, stat, type FileHandle } from 'node:fs/promises';
import path from 'node:path';
import { jsonFormat, prettyFormat, type Formatter, type Level, type LogRecord } from './record.js';

/** Receives batches in order. The next batch is sent only after `write` settles. */
export interface Transport {
  name: string;
  /** Lowest level this transport receives. Defaults to the logger's level. */
  level?: Level;
  write(records: readonly LogRecord[]): void | Promise<void>;
  close?(): void | Promise<void>;
}

export interface ConsoleOptions { level?: Level; format?: 'pretty' | 'json' | Formatter; stream?: NodeJS.WritableStream & { isTTY?: boolean } }

/** Writes to stdout. Uses readable colored lines in a terminal and JSON everywhere else. */
export function consoleTransport({ level, format, stream = process.stdout }: ConsoleOptions = {}): Transport {
  const color = stream.isTTY === true && !process.env.NO_COLOR && process.env.TERM !== 'dumb';
  const chosen = format ?? (stream.isTTY ? 'pretty' : 'json');
  const render = typeof chosen === 'function' ? chosen : chosen === 'json' ? jsonFormat : prettyFormat({ color });
  return {
    name: 'console',
    ...(level ? { level } : {}),
    write: (records) => new Promise((resolve, reject) => {
      stream.write(`${records.map(render).join('\n')}\n`, (error) => (error ? reject(error) : resolve()));
    }),
  };
}

export interface FileOptions {
  file: string;
  level?: Level;
  format?: Formatter;
  /** Start a new file before this size is exceeded. Defaults to 10 MiB. */
  maxBytes?: number;
  /** Start a new file each UTC day. Defaults to true. */
  daily?: boolean;
  /** Rotated files to keep. Defaults to 14. */
  maxFiles?: number;
  /** Delete rotated files older than this many days. */
  maxAgeDays?: number;
}

const DAY = 86_400_000;

/** Appends to a file with rotation and retention. Use one process per file. */
export function fileTransport(options: FileOptions): Transport {
  const { level, format = jsonFormat, maxBytes = 10 * 1024 * 1024, daily = true, maxFiles = 14, maxAgeDays } = options;
  for (const [name, value] of Object.entries({ maxBytes, maxFiles, maxAgeDays })) {
    if (value !== undefined && !(Number.isFinite(value) && value > 0)) throw new RangeError(`${name} must be greater than 0.`);
  }
  const file = path.resolve(options.file);
  const { dir, name, ext } = path.parse(file);
  let handle: FileHandle | undefined;
  let size = 0;
  let day = '';

  const start = async () => {
    await mkdir(dir, { recursive: true });
    handle = await open(file, 'a', 0o600);
    const info = await handle.stat();
    size = info.size;
    day = (size ? info.mtime : new Date()).toISOString().slice(0, 10);
  };
  const rotated = async (): Promise<string[]> => (await readdir(dir))
    .filter((entry) => entry.startsWith(`${name}.`) && entry.endsWith(ext) && /^\d{8}T\d{9}Z(?:-\d+)?$/.test(entry.slice(name.length + 1, entry.length - ext.length)))
    .sort().reverse().map((entry) => path.join(dir, entry));
  const exists = (target: string) => stat(target).then(() => true, () => false);
  const rotate = async () => {
    await handle?.close();
    handle = undefined;
    const base = path.join(dir, `${name}.${new Date().toISOString().replace(/[-:.]/g, '')}`);
    let target = `${base}${ext}`;
    for (let n = 1; await exists(target); n++) target = `${base}-${n}${ext}`;
    await rename(file, target);
    for (const [index, old] of (await rotated()).entries()) {
      const expired = maxAgeDays !== undefined && Date.now() - (await stat(old)).mtimeMs > maxAgeDays * DAY;
      if (index >= maxFiles || expired) await rm(old, { force: true });
    }
    await start();
  };

  return {
    name: 'file',
    ...(level ? { level } : {}),
    async write(records) {
      if (!handle) await start();
      let chunk = '';
      let chunkBytes = 0;
      const append = async () => {
        if (!chunk) return;
        await handle!.appendFile(chunk);
        size += chunkBytes;
        chunk = '';
        chunkBytes = 0;
      };
      for (const record of records) {
        const line = `${format(record)}\n`;
        const bytes = Buffer.byteLength(line);
        const today = record.time.slice(0, 10);
        if (size + chunkBytes > 0 && (size + chunkBytes + bytes > maxBytes || (daily && today !== day))) {
          await append();
          await rotate();
        }
        day = today;
        chunk += line;
        chunkBytes += bytes;
      }
      await append();
    },
    async close() {
      await handle?.sync();
      await handle?.close();
      handle = undefined;
    },
  };
}

/** Keeps the newest records in memory, for tests and diagnostics screens. */
export function memoryTransport({ level, limit = 1000 }: { level?: Level; limit?: number } = {}): Transport & { records: LogRecord[] } {
  const records: LogRecord[] = [];
  return {
    name: 'memory',
    ...(level ? { level } : {}),
    records,
    write(batch) {
      records.push(...batch);
      if (records.length > limit) records.splice(0, records.length - limit);
    },
  };
}
