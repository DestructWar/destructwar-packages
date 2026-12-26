import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import SQLite from 'better-sqlite3';
import { UserError } from './errors.js';

type Value = string | number | bigint | Buffer | null;
const NAME = /^backup-\d{8}-\d{6}(?:-[a-z0-9]+)?\.sqlite$/;
const stamp = () => new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);

/** A SQLite file in WAL mode. Several modules can keep their tables in it, each with its own numbered migrations. */
export class Database {
  readonly connection: SQLite.Database;
  private readonly statements = new Map<string, SQLite.Statement>();
  constructor(readonly file: string) {
    if (file !== ':memory:') mkdirSync(path.dirname(file), { recursive: true });
    this.connection = new SQLite(file);
    try {
      for (const setting of ['journal_mode = WAL', 'synchronous = NORMAL', 'foreign_keys = ON', 'busy_timeout = 5000']) this.connection.pragma(setting);
      this.connection.exec('CREATE TABLE IF NOT EXISTS migrations (module TEXT PRIMARY KEY, version INTEGER NOT NULL) WITHOUT ROWID');
    } catch (error) { this.connection.close(); throw error; }
  }
  /** Runs the SQL a module has not run yet. A released step must never change; add a new one instead. */
  migrate(module: string, steps: readonly string[]): this {
    const version = this.get<{ version: number }>('SELECT version FROM migrations WHERE module = ?', module)?.version ?? 0;
    if (version > steps.length) throw new Error(`The database was used by a newer version of ${module}. Update the package or restore an older backup.`);
    steps.slice(version).forEach((sql, index) => this.transaction(() => { this.connection.exec(sql); this.run('INSERT OR REPLACE INTO migrations VALUES (?, ?)', module, version + index + 1); }));
    return this;
  }
  /** Prepared once for each query. Write queries as constants and pass values separately. */
  private prepare(sql: string): SQLite.Statement { let statement = this.statements.get(sql); if (!statement) this.statements.set(sql, statement = this.connection.prepare(sql)); return statement; }
  get<T>(sql: string, ...values: Value[]): T | undefined { return this.prepare(sql).get(...values) as T | undefined; }
  all<T>(sql: string, ...values: Value[]): T[] { return this.prepare(sql).all(...values) as T[]; }
  run(sql: string, ...values: Value[]): SQLite.RunResult { return this.prepare(sql).run(...values); }
  /** Everything happens, or nothing. */
  transaction<T>(task: () => T): T { return this.connection.inTransaction ? task() : this.connection.transaction(task).immediate(); }
  close(): void { this.statements.clear(); if (this.connection.open) this.connection.close(); }
}

function inspect(file: string): void {
  const connection = new SQLite(file, { readonly: true, fileMustExist: true });
  try {
    if (connection.pragma('quick_check', { simple: true }) !== 'ok') throw new Error('The backup is damaged.');
    if (!connection.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'migrations'").get()) throw new Error('The file is not a backup of this bot.');
  } finally { connection.close(); }
}

/** Copies of a database. A restore is prepared at any time and happens at the next start, before the database opens. */
export class Backups {
  private readonly folder: string;
  constructor(readonly file: string, folder: string, private readonly keep = 10) { this.folder = path.resolve(folder); }
  list(): { name: string; bytes: number; createdAt: number }[] {
    if (!existsSync(this.folder)) return [];
    return readdirSync(this.folder).filter((name) => NAME.test(name)).sort().reverse().map((name) => { const { size, mtimeMs } = statSync(path.join(this.folder, name)); return { name, bytes: size, createdAt: mtimeMs }; });
  }
  /** Works while the bot runs. The copy is checked before it counts. */
  async create(): Promise<string> {
    if (!existsSync(this.file)) throw new UserError('There is no database yet.');
    mkdirSync(this.folder, { recursive: true });
    const name = `backup-${stamp()}.sqlite`; const target = path.join(this.folder, name);
    const connection = new SQLite(this.file, { fileMustExist: true });
    try { await connection.backup(target); } finally { connection.close(); }
    try { inspect(target); } catch (error) { rmSync(target, { force: true }); throw error; }
    for (const old of this.list().slice(this.keep)) rmSync(path.join(this.folder, old.name), { force: true });
    return name;
  }
  prepareRestore(name: string): void {
    if (!NAME.test(name) || !existsSync(path.join(this.folder, name))) throw new UserError('This backup does not exist.');
    inspect(path.join(this.folder, name));
    writeFileSync(path.join(this.folder, 'restore.txt'), name);
  }
  /** Call this before opening the database. The replaced data stays as one more backup. */
  applyRestore(): string | undefined {
    const marker = path.join(this.folder, 'restore.txt');
    if (!existsSync(marker)) return undefined;
    const name = readFileSync(marker, 'utf8').trim();
    // Removed first, so a damaged request cannot block every start.
    rmSync(marker);
    if (!NAME.test(name)) throw new Error('The prepared restore is not valid.');
    const source = path.join(this.folder, name); inspect(source);
    copyFileSync(source, `${this.file}.incoming`);
    if (existsSync(this.file)) renameSync(this.file, path.join(this.folder, `backup-${stamp()}-replaced.sqlite`));
    for (const suffix of ['-wal', '-shm']) rmSync(`${this.file}${suffix}`, { force: true });
    renameSync(`${this.file}.incoming`, this.file);
    return name;
  }
}
