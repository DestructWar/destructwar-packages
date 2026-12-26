import { EventEmitter } from 'node:events';
import { UserError } from '@destructwar/discord-control';
import { type AudioPlayer, type VoiceConnection, VoiceConnectionStatus as S, entersState, joinVoiceChannel } from '@discordjs/voice';
import type { Guild } from 'discord.js';

const wait = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });
export interface VoiceOptions { join?: typeof joinVoiceChannel; readyMs?: number; retryMs?: number; attempts?: number }
export class MusicError extends UserError { constructor(message: string, readonly code: 'NO_ACCESS' | 'BUSY' | 'NO_CONNECTION') { super(message); } }

/** The voice connection of one bot in one server. It repairs short interruptions itself. `lost` means that it is gone for good. */
export class VoiceLink extends EventEmitter<{ moved: [channelId: string]; lost: [] }> {
  private connection: VoiceConnection | undefined; private player: AudioPlayer | undefined; private repairing = false;
  private readonly join: typeof joinVoiceChannel; private readonly readyMs: number; private readonly retryMs: number; private readonly attempts: number;
  constructor(private readonly guild: Guild, { join = joinVoiceChannel, readyMs = 20_000, retryMs = 2000, attempts = 5 }: VoiceOptions = {}) { super(); this.join = join; this.readyMs = readyMs; this.retryMs = retryMs; this.attempts = attempts; }
  get ready(): boolean { return this.connection?.state.status === S.Ready; }
  get channelId(): string | undefined { return this.connection?.joinConfig.channelId ?? undefined; }

  /** Joins a channel or moves to it, and resolves when audio can be sent. */
  async open(channelId: string): Promise<void> {
    if (this.ready && this.channelId === channelId) return;
    const connection = this.join({ guildId: this.guild.id, channelId, adapterCreator: this.guild.voiceAdapterCreator, selfDeaf: true });
    if (connection !== this.connection) { this.connection = connection; this.watch(connection); if (this.player) connection.subscribe(this.player); }
    try { await entersState(connection, S.Ready, this.readyMs); } catch { this.close(); throw new MusicError('I could not connect to the voice channel.', 'NO_CONNECTION'); }
  }
  attach(player: AudioPlayer): void { this.player = player; this.connection?.subscribe(player); }
  private watch(connection: VoiceConnection): void {
    let { channelId } = connection.joinConfig; connection.on('error', () => {});
    connection.on('stateChange', (_before, after) => {
      if (after.status === S.Destroyed) { if (this.connection === connection) this.lose(); return; }
      if (after.status === S.Disconnected) this.repair(connection).catch(() => this.lose());
      const now = connection.joinConfig.channelId; if (after.status === S.Ready && now && now !== channelId) { channelId = now; this.emit('moved', now); }
    });
  }
  private async repair(connection: VoiceConnection): Promise<void> {
    if (this.repairing) return; this.repairing = true;
    try {
      // After a move or a new voice server, Discord reconnects by itself within seconds.
      try { await Promise.race([entersState(connection, S.Signalling, 5000), entersState(connection, S.Connecting, 5000)]); await entersState(connection, S.Ready, this.readyMs); return; } catch { /* It needs help. */ }
      for (let attempt = 0; this.connection === connection && connection.state.status !== S.Destroyed; attempt += 1) {
        if (attempt >= this.attempts || !this.channelId) { this.lose(); return; }
        await wait(this.retryMs * 2 ** attempt); if (this.connection !== connection) return;
        connection.rejoin(); if (await entersState(connection, S.Ready, this.readyMs).then(() => true, () => false)) return;
      }
    } finally { this.repairing = false; }
  }
  private lose(): void { if (this.connection) { this.close(); this.emit('lost'); } }
  close(): void { const { connection } = this; this.connection = undefined; if (connection && connection.state.status !== S.Destroyed) connection.destroy(); }
}
