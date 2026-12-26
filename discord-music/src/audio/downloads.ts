import { createHash } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import { mkdirSync, rmSync } from 'node:fs';
import { open, rm } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { resolveInsideReal, safeFetch } from '@destructwar/security';
import { archiveAddress } from '../sources/archive.js';
import type { YtdlpSource } from '../sources/ytdlp.js';
import type { Track } from '../track.js';

const FIRST = 256 * 1024; const CHUNK = 4 * 1024 * 1024;

/** One audio file that may still be growing. Playback starts from the first part, long before the download has finished. */
export class AudioFile extends EventEmitter<{ change: [] }> {
  file = ''; users = 0; size = 0; done = false; temporary = false; error: Error | undefined; complete: Promise<void> = Promise.resolve(); readonly controller = new AbortController(); start!: () => void; fail!: (error: Error) => void;
  readonly started = new Promise<void>((resolve, reject) => { this.start = resolve; this.fail = reject; });
  constructor() { super(); this.setMaxListeners(0); this.started.catch(() => {}); }
  /** The bytes from the beginning. Waits for parts that have not arrived yet. */
  stream(): Readable {
    const read = async function* read(audio: AudioFile) {
      const handle = await open(audio.file, 'r');
      try {
        for (let position = 0; ;) {
          if (position < audio.size) { const { bytesRead, buffer } = await handle.read(Buffer.allocUnsafe(Math.min(65_536, audio.size - position)), 0, undefined, position); position += bytesRead; yield buffer.subarray(0, bytesRead); } else if (audio.error) throw audio.error; else if (audio.done) return; else await once(audio, 'change', { signal: audio.controller.signal });
        }
      } finally { await handle.close(); }
    };
    return Readable.from(read(this), { objectMode: false });
  }
}
export interface DownloadOptions { /** Folder for this bot alone. It is emptied. */ folder: string; library?: string | undefined; limitBytes?: number; ytdlp?: YtdlpSource | undefined; fetch?: typeof safeFetch }

/** Audio files of one bot. They exist only while a player needs them. */
export class Downloads {
  readonly folder: string; private readonly entries = new Map<string, AudioFile>(); private number = 0; private readonly fetch: typeof safeFetch; private readonly limitBytes: number;
  constructor(private readonly options: DownloadOptions) { this.folder = path.resolve(options.folder); this.fetch = options.fetch ?? safeFetch; this.limitBytes = options.limitBytes ?? 200 * 1024 * 1024; rmSync(this.folder, { recursive: true, force: true, maxRetries: 5 }); mkdirSync(this.folder, { recursive: true, mode: 0o700 }); }
  /** Call `release` once for each `acquire`. Players that want the same track share one download. */
  acquire(track: Track): AudioFile {
    let audio = this.entries.get(track.id);
    if (!audio) {
      const created = audio = new AudioFile(); this.entries.set(track.id, created);
      created.complete = this.prepare(track, created).then(() => { created.done = true; created.start(); created.emit('change'); }, (error: Error) => { if (this.entries.get(track.id) === created) this.entries.delete(track.id); created.error = error; created.fail(error); created.emit('change'); throw error; }); created.complete.catch(() => {});
    }
    audio.users += 1; return audio;
  }
  release(track: Track, audio: AudioFile): void {
    if ((audio.users -= 1) > 0) return; if (this.entries.get(track.id) === audio) this.entries.delete(track.id); audio.controller.abort();
    if (audio.temporary) void audio.complete.catch(() => {}).then(() => rm(audio.file, { force: true, maxRetries: 10, retryDelay: 200 })).catch(() => {});
  }
  private async prepare({ id, source }: Track, audio: AudioFile): Promise<void> {
    if (source.type === 'library') { if (!this.options.library) throw new Error('The library is turned off.'); audio.file = await resolveInsideReal(this.options.library, source.path); return; }
    const address = source.type === 'archive' ? archiveAddress(source) : this.options.ytdlp && await this.options.ytdlp.address(source.page); if (!address) throw new Error('This source is turned off.');
    audio.temporary = true; audio.file = path.join(this.folder, `${createHash('sha256').update(id).digest('hex').slice(0, 24)}-${this.number += 1}.audio`); await this.download(address, audio);
  }
  /** Loads the file in parts, so memory does not depend on its size. Every part passes the network checks again. */
  private async download({ url, allowHosts }: { url: string; allowHosts?: readonly string[] }, audio: AudioFile): Promise<void> {
    const handle = await open(audio.file, 'wx', 0o600);
    try {
      for (let total = Infinity; audio.size < total;) {
        const wanted = audio.size ? CHUNK : FIRST; const { status, headers, body, url: final } = await this.fetch(url, { ...(allowHosts && { allowHosts }), headers: { range: `bytes=${audio.size}-${audio.size + wanted - 1}` }, maxBytes: CHUNK * 2, timeoutMs: 45_000, signal: audio.controller.signal });
        if (status === 416 && audio.size) break;
        // A server that ignores ranges sends the whole file. That only works for small files.
        if (status !== 206 && !(status === 200 && audio.size === 0)) throw new Error(`The audio server answered ${status}.`);
        const announced = /\/(\d+)$/.exec(String(headers['content-range'] ?? ''))?.[1]; total = status === 200 ? body.length : announced ? Number(announced) : body.length < wanted ? audio.size + body.length : Infinity;
        if (!body.length) throw new Error('The audio server sent nothing.'); if (audio.size + body.length > this.limitBytes || (Number.isFinite(total) && total > this.limitBytes)) throw new Error('The audio file is too large.');
        await handle.write(body, 0, body.length, audio.size); audio.size += body.length; url = final; audio.start(); audio.emit('change');
      }
    } finally { await handle.close(); }
  }
  close(): void { for (const { controller } of this.entries.values()) controller.abort(); this.entries.clear(); try { rmSync(this.folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* A file is still in use. The next start removes it. */ } }
}
