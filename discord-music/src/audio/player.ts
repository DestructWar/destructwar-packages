import { type ChildProcess, spawn } from 'node:child_process';
import os from 'node:os';
import type { Readable } from 'node:stream';
import { UserError } from '@destructwar/discord-control';
import { AudioPlayerStatus, type AudioPlayer, type AudioResource, StreamType, createAudioPlayer, createAudioResource } from '@discordjs/voice';
import { childEnvironment } from '../tools.js';
import type { QueuedTrack } from '../track.js';
import { keepClock } from './clock.js';
import type { AudioFile, Downloads } from './downloads.js';
import { FILTERS, type FilterName, ffmpegArguments, isFilter } from './filters.js';
import { OpusStream } from './opus.js';
import type { VoiceLink } from './voice.js';

export type Loop = 'off' | 'song' | 'queue'; const LOOPS: readonly Loop[] = ['off', 'song', 'queue'];
export interface PlayerOptions { defaultVolume: number; maxVolume: number; maxQueue: number; /** Leaves after this time without music or listeners. 0 stays. */ idleMs: number }
export interface PanelPlace { channelId: string; messageId: string }
/** Everything that is needed to draw a player, or to continue it in another process. */
export interface PlayerState { guildId: string; channelId: string | undefined; panel: PanelPlace | undefined; current: QueuedTrack | undefined; queue: QueuedTrack[]; positionMs: number; at: number; paused: boolean; volume: number; filter: FilterName; loop: Loop }
export type ChangeType = 'connected' | 'moved' | 'queued' | 'started' | 'finished' | 'skipped' | 'stopped' | 'idle' | 'paused' | 'resumed' | 'volume' | 'loop' | 'filter' | 'pending' | 'shuffled' | 'removed' | 'error' | 'disconnected' | 'checkpoint' | 'unchanged';
export interface PlayerChange { type: ChangeType; by?: string | undefined; track?: QueuedTrack; place?: number; reason?: 'request' | 'idle' | 'lost' | undefined; panel?: PanelPlace | undefined; quiet?: boolean }
export type ControlAction = { action: 'pause' | 'loop' | 'skip' | 'stop' | 'shuffle' } | { action: 'volume'; step: number } | { action: 'filter'; filter: string } | { action: 'remove'; index: number; id: string };

interface Decoder { child: ChildProcess; output: Readable; stderr: string; piped: boolean; code: number | null; error: Error | undefined; ready: Promise<void>; stop(): void }
/** One FFmpeg process that turns audio into PCM. `ready` resolves with the first sound. */
export function decode({ program, audio, filter, positionMs, folder, stallMs }: { program: string; audio: AudioFile; filter: FilterName; positionMs: number; folder: string; stallMs: number }): Decoder {
  // A file that is still loading is read through the standard input.
  const piped = !audio.done; const child = spawn(program, ffmpegArguments({ file: piped ? undefined : audio.file, filter, positionMs }), { cwd: folder, shell: false, windowsHide: true, env: childEnvironment(), stdio: [piped ? 'pipe' : 'ignore', 'pipe', 'pipe'] });
  const output = child.stdout!; const source = piped ? audio.stream() : undefined; const decoder: Decoder = { child, output, stderr: '', piped, code: null, error: undefined, ready: Promise.resolve(), stop() { source?.destroy(); output.destroy(); child.kill('SIGKILL'); } };
  if (source) { source.on('error', (error) => { decoder.error = error; child.stdin!.end(); }); child.stdin!.on('error', () => {}); source.pipe(child.stdin!); child.once('exit', () => source.destroy()); }
  child.stderr!.setEncoding('utf8').on('data', (text: string) => { if (decoder.stderr.length < 2000) decoder.stderr += text; }); output.on('error', () => {});
  // The process that sends the sound must never wait for the one that prepares it.
  if (child.pid) try { os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* It ended already. */ }
  const exited = new Promise<void>((resolve) => { child.once('close', (code) => { decoder.code = code; resolve(); }); child.once('error', (error) => { decoder.error = error; resolve(); }); });
  decoder.ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => { decoder.stop(); reject(new Error('The audio did not start in time.')); }, stallMs); const fail = (text: string) => { clearTimeout(timer); reject(new Error(text)); };
    output.once('readable', () => { if (output.readableLength) { clearTimeout(timer); resolve(); } else fail(`FFmpeg produced no audio: ${decoder.stderr.trim() || decoder.error?.message || 'the file is empty'}`); }); void exited.then(() => fail(`FFmpeg ended: ${decoder.stderr.trim() || decoder.error?.message || `code ${decoder.code}`}`));
  });
  decoder.ready.catch(() => {}); return decoder;
}

export interface PlayerSetup { guildId: string; voice: VoiceLink; downloads: Downloads; ffmpeg: string; options: PlayerOptions; notify(state: PlayerState | null, change: PlayerChange): void; onError?: ((error: unknown) => void) | undefined; stallMs?: number }
/** Queue and playback of one bot in one server. Everything that starts audio carries a run number, so a slow start that a skip or stop overtook has no effect. */
export class Player {
  queue: QueuedTrack[] = []; current: QueuedTrack | undefined; volume: number; filter: FilterName = 'none'; loop: Loop = 'off'; paused = false; closed = false; options: PlayerOptions; notify: PlayerSetup['notify'];
  private run = 0; private base = 0; private listeners = 0; private failures = 0; private playing: FilterName | undefined; private panel: PanelPlace | undefined; private decoder: Decoder | undefined; private pending: Decoder | undefined; private stream: OpusStream | undefined; private resource: AudioResource | undefined; private timer: NodeJS.Timeout | undefined; private releaseClock: (() => void) | undefined;
  private readonly held = new Map<QueuedTrack, AudioFile>(); private readonly audio: AudioPlayer; readonly voice: VoiceLink;
  constructor(private readonly setup: PlayerSetup) {
    this.options = setup.options; this.notify = setup.notify; this.voice = setup.voice; this.volume = Math.min(this.options.defaultVolume, this.options.maxVolume); this.audio = createAudioPlayer({ behaviors: { maxMissedFrames: 500 } });
    this.audio.on(AudioPlayerStatus.Idle, (before) => { if ('resource' in before && before.resource === this.resource) this.ended(); });
    // A pause is refused while audio is being prepared, so it is applied as soon as the sound starts.
    this.audio.on(AudioPlayerStatus.Playing, () => { if (this.paused) this.audio.pause(true); }); this.audio.on('error', (error) => setup.onError?.(error));
    this.voice.attach(this.audio); this.voice.on('moved', () => this.changed('moved')); this.voice.on('lost', () => { const { panel } = this; this.closed = true; this.clear(); this.notify(null, { type: 'disconnected', reason: 'lost', panel }); });
  }
  /** Place in the song, in milliseconds of the original. */
  get position(): number { return this.current ? Math.min(this.current.durationMs, Math.round(this.base + (this.resource?.playbackDuration ?? 0) * FILTERS[this.playing ?? this.filter].speed)) : 0; }
  state(): PlayerState { return { guildId: this.setup.guildId, channelId: this.voice.channelId, panel: this.panel, current: this.current, queue: this.queue, positionMs: this.position, at: Date.now(), paused: this.paused, volume: this.volume, filter: this.filter, loop: this.loop }; }
  changed(type: ChangeType, details: Omit<PlayerChange, 'type'> = {}): void { this.notify(this.state(), { type, ...details }); this.schedule(); }
  private hold(item: QueuedTrack): AudioFile { let audio = this.held.get(item); if (!audio) this.held.set(item, audio = this.setup.downloads.acquire(item)); return audio; }
  private drop(item: QueuedTrack): void { const audio = this.held.get(item); if (audio) { this.held.delete(item); this.setup.downloads.release(item, audio); } }

  /** Plays a track now or puts it at the end of the queue. Returns its place, 0 for now. */
  add(item: QueuedTrack, panel?: PanelPlace): number {
    if (this.current) { if (this.queue.length >= this.options.maxQueue) throw new UserError('The queue is full.'); this.queue.push(item); this.prefetch(); this.changed('queued', { track: item, by: item.requestedBy, place: this.queue.length }); return this.queue.length; }
    this.panel = panel; this.paused = false; void this.start(item, 0, 'started'); return 0;
  }
  /** Starts audio at a position. The sound before keeps playing until the new one is ready. */
  private async start(item: QueuedTrack, positionMs: number, type: 'started' | 'filter', details: Omit<PlayerChange, 'type'> = {}): Promise<void> {
    this.releaseClock ??= keepClock(); if (type === 'started') { this.stopSound(); this.base = positionMs; } const run = this.run += 1; const previous = this.decoder; this.current = item; this.schedule(); const { ffmpeg, downloads, stallMs = 30_000 } = this.setup;
    try {
      const audio = this.hold(item); await audio.started; if (run !== this.run) return;
      const open = () => { this.pending?.stop(); return this.pending = decode({ program: ffmpeg, audio, filter: this.filter, positionMs, folder: downloads.folder, stallMs }); }; let decoder = open();
      // Some formats keep their index at the end and cannot be read while they load.
      try { await decoder.ready; } catch (error) { if (!decoder.piped || run !== this.run) throw error; await audio.complete; if (run !== this.run) return; decoder = open(); await decoder.ready; }
      if (run !== this.run) { decoder.stop(); return; }
      this.pending = undefined; this.decoder = decoder; this.playing = this.filter; this.base = positionMs; this.stream = new OpusStream(decoder.output, this.volume); this.resource = createAudioResource(this.stream, { inputType: StreamType.Opus }); this.audio.play(this.resource);
      if (previous && previous !== decoder) previous.stop(); this.prefetch(); this.changed(type, { track: item, ...details });
    } catch (error) { if (run !== this.run) return; this.setup.onError?.(error); this.failed(item); }
  }
  private failed(item: QueuedTrack): void {
    this.failures += 1; this.stopSound(); this.drop(item); this.current = undefined; this.notify(this.state(), { type: 'error', track: item, by: item.requestedBy });
    // Several failures in a row mean that the source is down, not that each song is broken.
    if (this.failures >= 3) { for (const entry of this.queue.splice(0)) this.drop(entry); this.failures = 0; } this.advance();
  }
  private ended(): void {
    const { current: item, decoder } = this; if (!item || !decoder) return;
    // A download or decoder that broke off is a failure, also when a part of the song was heard.
    if (decoder.error || (item.durationMs - this.position > 5000 && (decoder.code || decoder.child.exitCode === null))) { this.failed(item); return; } this.failures = 0; this.notify(this.state(), { type: 'finished', track: item }); this.next(false);
  }
  private next(skipped: boolean): void { const item = this.current!; if (this.loop === 'song' && !skipped) { void this.start(item, 0, 'started', { quiet: true }); return; } if (this.loop === 'queue') this.queue.push(item); else this.drop(item); this.current = undefined; this.stopSound(); this.advance(); }
  private advance(): void { const item = this.queue.shift(); this.paused = false; if (item) void this.start(item, 0, 'started'); else { this.run += 1; this.base = 0; this.changed('idle'); this.panel = undefined; } }
  private prefetch(): void { if (this.current && this.queue[0] && this.resource) this.hold(this.queue[0]); }
  private stopSound(): void { this.run += 1; this.pending?.stop(); this.decoder?.stop(); this.pending = this.decoder = undefined; this.resource = undefined; this.stream = undefined; this.audio.stop(true); }
  clear(): void { for (const item of this.held.keys()) this.drop(item); this.queue = []; this.current = undefined; this.stopSound(); this.base = 0; clearTimeout(this.timer); this.timer = undefined; this.releaseClock?.(); this.releaseClock = undefined; }

  control(command: ControlAction, by?: string): void {
    const { current: track, resource } = this; if (!track) throw new UserError('Nothing is playing.');
    switch (command.action) {
      case 'pause': this.paused = !this.paused; if (this.paused) this.audio.pause(true); else this.audio.unpause(); this.changed(this.paused ? 'paused' : 'resumed', { track, by }); return;
      case 'volume': { const volume = Math.min(this.options.maxVolume, Math.max(0, this.volume + command.step)); if (volume === this.volume) throw new UserError(command.step > 0 ? `The maximum volume is ${this.options.maxVolume}%.` : 'The sound is off already.'); this.volume = volume; this.stream?.setVolume(volume); this.changed('volume', { by }); return; }
      case 'loop': this.loop = LOOPS[(LOOPS.indexOf(this.loop) + 1) % LOOPS.length]!; this.changed('loop', { by }); return;
      case 'shuffle': { if (this.queue.length < 2) throw new UserError('There is nothing to shuffle.'); const first = this.queue[0]!; for (let i = this.queue.length - 1; i > 0; i -= 1) { const j = Math.floor(Math.random() * (i + 1)); [this.queue[i], this.queue[j]] = [this.queue[j]!, this.queue[i]!]; } if (this.queue[0] !== first) this.drop(first); this.prefetch(); this.changed('shuffled', { by }); return; }
      // The ID makes sure that a list from a minute ago does not remove another song.
      case 'remove': { const item = this.queue[command.index]; if (item?.id !== command.id) throw new UserError('The queue has changed. Open it again.'); this.queue.splice(command.index, 1); this.drop(item); this.prefetch(); this.changed('removed', { track: item, by }); return; }
      case 'filter': { if (!isFilter(command.filter)) throw new UserError('This filter does not exist.'); if (command.filter === this.filter) { this.changed('unchanged'); return; } const { position } = this; this.filter = command.filter; this.changed('pending'); /* While the song still loads, the running start is repeated. */ void this.start(track, resource ? position : this.base, resource ? 'filter' : 'started', { by }); return; }
      case 'skip': this.notify(this.state(), { type: 'skipped', track, by }); this.next(true); return;
      case 'stop': this.clear(); this.paused = false; this.loop = 'off'; this.changed('stopped', { track, by }); this.panel = undefined; return;
      default: throw new UserError('This control does not exist.');
    }
  }
  configure(options: PlayerOptions): void { this.options = options; if (this.volume > options.maxVolume) { this.volume = options.maxVolume; this.stream?.setVolume(this.volume); if (this.current) this.changed('unchanged'); } clearTimeout(this.timer); this.timer = undefined; this.schedule(); }
  /** Continues where the last known state ended. */
  restore({ current, queue, positionMs, paused, volume, filter, loop, panel }: PlayerState): void {
    this.queue = queue; this.volume = Math.min(volume, this.options.maxVolume); this.filter = isFilter(filter) ? filter : 'none'; this.loop = LOOPS.includes(loop) ? loop : 'off'; this.paused = paused; this.panel = panel;
    if (current) void this.start(current, Math.min(positionMs, Math.max(0, current.durationMs - 1000)), 'started', { quiet: true }); else this.advance();
  }
  /** Number of people who can hear the bot. */
  audience(count: number): void { this.listeners = count; this.schedule(); }
  private schedule(): void {
    if (this.closed || !this.options.idleMs || (this.current && this.listeners > 0)) { clearTimeout(this.timer); this.timer = undefined; return; }
    this.timer ??= setTimeout(() => { this.timer = undefined; this.leave('idle'); }, this.options.idleMs).unref();
  }
  leave(reason: 'request' | 'idle', by?: string): void { if (this.closed) return; this.closed = true; const { panel } = this; this.clear(); this.voice.close(); this.notify(null, { type: 'disconnected', reason, by, panel }); }
}
