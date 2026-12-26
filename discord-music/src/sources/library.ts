import { mkdirSync } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import type { Database } from '@destructwar/discord-control';
import { runProcess } from '@destructwar/security';
import { type FoundTrack, matchScore, normalize } from '../track.js';
import type { Source } from './search.js';

export const LIBRARY_MIGRATIONS = ['CREATE TABLE music_library (path TEXT PRIMARY KEY, modified_at INTEGER NOT NULL, size INTEGER NOT NULL, title TEXT NOT NULL, artist TEXT, duration_ms INTEGER NOT NULL) WITHOUT ROWID'];
interface Row { path: string; modified_at: number; size: number; title: string; artist: string | null; duration_ms: number }

/** The owner's own audio files. Titles come from tags or file names. */
export class LibrarySource implements Source {
  readonly name = 'library'; private scannedAt = 0; private scanning: Promise<void> | undefined; private index: { row: Row; text: string }[] | undefined;
  constructor(private readonly options: { folder: string; database: Database; ffprobe: string | undefined; maxTracks?: number }) { options.database.migrate('music.library', LIBRARY_MIGRATIONS); mkdirSync(options.folder, { recursive: true }); }
  private async probe(file: string): Promise<{ title: string; artist: string | null; durationMs: number }> {
    const program = this.options.ffprobe!; const { stdout } = await runProcess(program, ['-v', 'error', '-protocol_whitelist', 'file', '-show_entries', 'format=duration:format_tags=title,artist', '-of', 'json', `file:${file}`], { allow: [program], timeoutMs: 15_000, maxOutputBytes: 262_144, env: {} });
    const { format } = JSON.parse(stdout.toString('utf8')) as { format: { duration?: string; tags?: Record<string, string> } }; const tags = Object.fromEntries(Object.entries(format.tags ?? {}).map(([key, value]) => [key.toLowerCase(), value]));
    return { title: (tags.title || path.basename(file, path.extname(file))).slice(0, 200), artist: tags.artist?.slice(0, 200) ?? null, durationMs: Math.round(Number(format.duration) * 1000) || 0 };
  }
  /** Reads new and changed files, at most once a minute. A search during the first reading waits for it. */
  async scan(force = false): Promise<void> { if (this.scanning) return this.scanning; if (!force && Date.now() - this.scannedAt < 60_000) return undefined; this.scannedAt = Date.now(); this.scanning = this.read().finally(() => { this.scanning = undefined; }); return this.scanning; }
  private async read(): Promise<void> {
    const { folder, database: db, ffprobe, maxTracks = 20_000 } = this.options; if (!ffprobe) return; const known = new Map(db.all<Row>('SELECT * FROM music_library').map((row) => [row.path, row])); const found = new Set<string>();
    for (const entry of await readdir(folder, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile() || !/\.(?:mp3|m4a|aac|flac|ogg|opus|wav|webm)$/i.test(entry.name) || found.size >= maxTracks) continue; const file = path.join(entry.parentPath, entry.name); const name = path.relative(folder, file).replaceAll('\\', '/'); const { mtimeMs, size } = await stat(file); const before = known.get(name);
      if (before?.modified_at !== Math.round(mtimeMs) || before.size !== size) { const info = await this.probe(file).catch(() => undefined); if (!info?.durationMs) continue; db.run('INSERT OR REPLACE INTO music_library VALUES (?, ?, ?, ?, ?, ?)', name, Math.round(mtimeMs), size, info.title, info.artist, info.durationMs); } found.add(name);
    }
    for (const name of known.keys()) if (!found.has(name)) db.run('DELETE FROM music_library WHERE path = ?', name); this.index = undefined;
  }
  async search(query: string, limit: number): Promise<FoundTrack[]> {
    await this.scan(); this.index ??= this.options.database.all<Row>('SELECT * FROM music_library').map((row) => ({ row, text: normalize(`${row.title} ${row.artist ?? ''} ${row.path}`) }));
    return this.index.map(({ row, text }) => ({ row, score: matchScore(query, text) })).filter(({ score }) => score >= 0.6).sort((a, b) => b.score - a.score || a.row.title.length - b.row.title.length).slice(0, limit).map(({ row, score }) => ({ id: `library:${row.path}`, title: row.title, artist: row.artist, url: null, durationMs: row.duration_ms, source: { type: 'library', path: row.path }, score }));
  }
}
