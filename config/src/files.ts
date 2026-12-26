import { randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, mkdir, open, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { ConfigError } from './errors.js';

const RETRYABLE = new Set(['EPERM', 'EACCES', 'EBUSY']);

/**
 * Replaces a file so readers see the old or the new contents, never a partial write.
 * Renames are retried because Windows scanners and sync clients briefly lock files.
 */
export async function writeFileAtomic(file: string, contents: string, mode?: number): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = path.join(path.dirname(file), `.${path.basename(file)}.${randomBytes(6).toString('hex')}.tmp`);
  try {
    const handle = await open(temporary, 'wx', mode ?? 0o644);
    try {
      await handle.writeFile(contents, 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    for (let attempt = 0; ; attempt++) {
      try { await rename(temporary, file); return; } catch (error) {
        if (attempt >= 7 || !RETRYABLE.has((error as NodeJS.ErrnoException).code ?? '')) throw error;
        await delay(10 * 2 ** attempt);
      }
    }
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

export async function readIfExists(file: string): Promise<string | undefined> {
  try { return await readFile(file, 'utf8'); } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

/** Creates a file only when nothing is there. Returns false when it already existed. */
export async function createFile(file: string, contents: string, mode?: number): Promise<boolean> {
  await mkdir(path.dirname(file), { recursive: true });
  try { await writeFile(file, contents, { flag: 'wx', mode: mode ?? 0o644 }); return true; } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false;
    throw error;
  }
}

export interface Backup { id: string; file: string; createdAt: Date }

const BACKUP_ID = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(\d{3})Z-[0-9a-f]{4}$/;

export class BackupFolder {
  constructor(readonly directory: string, private readonly source: string, private readonly keep: number) {}

  private fileFor(id: string): string {
    if (!BACKUP_ID.test(id)) throw new ConfigError('BAD_BACKUP_ID', `"${id}" is not a backup id.`);
    const { name, ext } = path.parse(this.source);
    return path.join(this.directory, `${name}.${id}${ext}`);
  }

  async create(): Promise<Backup> {
    const id = `${new Date().toISOString().replace(/[-:.]/g, '')}-${randomBytes(2).toString('hex')}`;
    const file = this.fileFor(id);
    await mkdir(this.directory, { recursive: true });
    await copyFile(this.source, file, constants.COPYFILE_EXCL);
    for (const old of (await this.list()).slice(this.keep)) await rm(old.file, { force: true });
    return { id, file, createdAt: parseId(id) };
  }

  /** Newest first. Files that do not match this package's own naming are ignored. */
  async list(): Promise<Backup[]> {
    const { name, ext } = path.parse(this.source);
    let names: string[];
    try { names = await readdir(this.directory); } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
    return names
      .filter((entry) => entry.startsWith(`${name}.`) && entry.endsWith(ext))
      .map((entry) => entry.slice(name.length + 1, entry.length - ext.length))
      .filter((id) => BACKUP_ID.test(id))
      .sort((a, b) => (a < b ? 1 : -1))
      .map((id) => ({ id, file: this.fileFor(id), createdAt: parseId(id) }));
  }

  async read(id: string): Promise<string> {
    const text = await readIfExists(this.fileFor(id));
    if (text === undefined) throw new ConfigError('NO_BACKUP', `Backup ${id} does not exist.`);
    return text;
  }
}

function parseId(id: string): Date {
  const [, y, mo, d, h, mi, sec, ms] = BACKUP_ID.exec(id)!;
  return new Date(`${y}-${mo}-${d}T${h}:${mi}:${sec}.${ms}Z`);
}
