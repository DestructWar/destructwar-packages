import path from 'node:path';
import { type WorkerContext, connectClient, runWorker } from '@destructwar/discord-cluster';
import { UserError } from '@destructwar/discord-control';
import { ActivityType, Client, GatewayIntentBits as I, type Guild, Options, PermissionFlagsBits as P } from 'discord.js';
import { Downloads } from './audio/downloads.js';
import { type ControlAction, type PanelPlace, Player, type PlayerChange, type PlayerOptions, type PlayerState } from './audio/player.js';
import { MusicError, VoiceLink, type VoiceOptions } from './audio/voice.js';
import { YtdlpSource } from './sources/ytdlp.js';
import type { Tools } from './tools.js';
import type { QueuedTrack } from './track.js';

/** Settings of an audio bot. They survive JSON, because they travel to its process. */
export interface NodeConfig { tools: Tools; /** Folder for audio that is being played. Each bot uses a part of its own. */ temporary: string; library?: string | undefined; ytdlpHosts?: readonly string[]; downloadLimitMb?: number; maxPlayers?: number }
export interface Requests {
  snapshot: [undefined, { id: string; username: string; guilds: string[]; players: PlayerState[] }];
  play: [{ guildId: string; channelId: string; track: QueuedTrack; panel: PanelPlace; options: PlayerOptions }, { place: number }];
  control: [{ guildId: string; command: ControlAction; by: string }, null]; configure: [{ guildId: string; options: PlayerOptions }, null]; leave: [{ guildId: string; by: string }, boolean]; restore: [{ state: PlayerState; options: PlayerOptions }, null];
}
export type Method = keyof Requests; export const METHODS: readonly Method[] = ['snapshot', 'play', 'control', 'configure', 'leave', 'restore'];
export interface NodeEvent { guildId: string; state: PlayerState | null; change: PlayerChange }
/** Problems of members travel as data, because only their text and code matter on the other side. */
export type Answer<Value> = { value: Value } | { problem: string; code?: string | undefined };

/** Plays in all servers of one bot. It reports everything and draws nothing. */
export class MusicNode {
  private readonly players = new Map<string, Player>(); private readonly opening = new Map<string, Promise<Player>>(); private readonly downloads: Downloads; private readonly timer: NodeJS.Timeout; private readonly watch: (before: { guild: Guild }) => void;
  constructor(private readonly client: Client, name: string, private readonly config: NodeConfig, private readonly emit: (event: NodeEvent) => void, private readonly extra: { voice?: VoiceOptions; onError?: (error: unknown) => void; downloads?: Downloads } = {}) {
    const { tools, temporary, library, ytdlpHosts = [], downloadLimitMb = 200 } = config; if (!/^[\w-]+$/.test(name)) throw new Error('The name of a music bot may contain letters, numbers, - and _.');
    this.downloads = extra.downloads ?? new Downloads({ folder: path.join(temporary, name), library, limitBytes: downloadLimitMb * 1024 * 1024, ytdlp: tools.ytdlp && ytdlpHosts.length ? new YtdlpSource({ program: tools.ytdlp, hosts: ytdlpHosts }) : undefined });
    this.watch = ({ guild }) => this.audience(guild); client.on('voiceStateUpdate', this.watch);
    // Lets another process continue at the right place if this one ends without warning.
    this.timer = setInterval(() => { for (const player of this.players.values()) if (player.current && !player.paused) this.report(player, { type: 'checkpoint' }); }, 20_000).unref();
  }
  private report(player: Player, change: PlayerChange): void { const state = player.state(); this.emit({ guildId: state.guildId, state, change }); }
  async request<M extends Method>(method: M, data: Requests[M][0]): Promise<Answer<Requests[M][1]>> {
    try { return { value: await (this[method] as (data: unknown) => Requests[M][1])(data) }; } catch (error) { if (error instanceof UserError) return { problem: error.message, code: (error as MusicError).code }; throw error; }
  }
  snapshot(): Requests['snapshot'][1] { const { user, guilds } = this.client; return { id: user!.id, username: user!.username, guilds: [...guilds.cache.keys()], players: [...this.players.values()].filter(({ closed }) => !closed).map((player) => player.state()) }; }
  private async player(guildId: string, channelId: string, options: PlayerOptions): Promise<Player> {
    // Two requests at once share one connection attempt.
    await this.opening.get(guildId)?.catch(() => {}); const task = this.open(guildId, channelId, options); this.opening.set(guildId, task); try { return await task; } finally { if (this.opening.get(guildId) === task) this.opening.delete(guildId); }
  }
  private async open(guildId: string, channelId: string, options: PlayerOptions): Promise<Player> {
    const { ffmpeg } = this.config.tools; if (!ffmpeg) throw new UserError('Playback is not available: FFmpeg is missing where this bot runs.');
    const guild = this.client.guilds.cache.get(guildId); const channel = guild?.channels.cache.get(channelId); const known = this.players.get(guildId); const existing = known?.closed ? undefined : known; if (!guild || !channel?.isVoiceBased()) throw new MusicError('I cannot see this voice channel.', 'NO_ACCESS');
    const inside = existing?.voice.channelId === channelId; if (existing && !inside && existing.current) throw new MusicError('This bot is playing in another channel.', 'BUSY');
    const permissions = channel.permissionsFor(guild.members.me!); if (!permissions.has([P.ViewChannel, P.Connect, P.Speak])) throw new MusicError('This bot may not join or speak in the channel.', 'NO_ACCESS'); if (!inside && channel.userLimit && channel.members.size >= channel.userLimit && !permissions.has(P.MoveMembers)) throw new MusicError('The voice channel is full.', 'NO_ACCESS');
    if (existing) { existing.configure(options); if (!inside) { await existing.voice.open(channelId); existing.changed('connected'); } this.audience(guild); return existing; }
    if (this.players.size >= (this.config.maxPlayers ?? 25)) throw new MusicError('This bot plays in too many servers right now.', 'BUSY');
    const voice = new VoiceLink(guild, this.extra.voice); const player: Player = new Player({ guildId, voice, downloads: this.downloads, ffmpeg, options, onError: this.extra.onError, notify: (state, change) => { if (!state && this.players.get(guildId) === player) this.players.delete(guildId); this.emit({ guildId, state, change }); } }); this.players.set(guildId, player);
    try { await voice.open(channelId); } catch (error) { player.closed = true; player.clear(); this.players.delete(guildId); throw error; }
    player.changed('connected'); this.audience(guild); return player;
  }
  private audience(guild: Guild): void { const player = this.players.get(guild.id); if (player && !player.closed) player.audience([...guild.voiceStates.cache.values()].filter((state) => state.channelId === player.voice.channelId && !state.member?.user.bot && state.id !== this.client.user!.id).length); }
  async play({ guildId, channelId, track, panel, options }: Requests['play'][0]): Promise<{ place: number }> { return { place: (await this.player(guildId, channelId, options)).add(track, panel) }; }
  control({ guildId, command, by }: Requests['control'][0]): null { const player = this.players.get(guildId); if (!player) throw new UserError('Nothing is playing.'); player.control(command, by); return null; }
  configure({ guildId, options }: Requests['configure'][0]): null { this.players.get(guildId)?.configure(options); return null; }
  leave({ guildId, by }: Requests['leave'][0]): boolean { const player = this.players.get(guildId); player?.leave('request', by); return player !== undefined; }
  async restore({ state, options }: Requests['restore'][0]): Promise<null> { if (!this.players.has(state.guildId) && state.channelId) (await this.player(state.guildId, state.channelId, options)).restore(state); return null; }
  /** Reports each player once more, so that it can continue after a restart, then ends everything. */
  close(): void { clearInterval(this.timer); this.client.off('voiceStateUpdate', this.watch); for (const player of this.players.values()) { if (player.current) this.report(player, { type: 'checkpoint' }); player.closed = true; player.notify = () => {}; player.clear(); player.voice.close(); } this.players.clear(); this.downloads.close(); }
}

/** A music bot needs to know servers and voice channels, and nothing about messages. */
export const createNodeClient = (): Client => new Client({ intents: [I.Guilds, I.GuildVoiceStates], allowedMentions: { parse: [] }, makeCache: Options.cacheWithLimits({ ...Options.DefaultMakeCacheSettings, MessageManager: 0, PresenceManager: 0, GuildEmojiManager: 0, GuildStickerManager: 0, ReactionManager: 0, ThreadMemberManager: 0, GuildInviteManager: 0 }) });
/** The file of a worker process calls only this. */
export function startMusicWorker(): void {
  runWorker<NodeConfig>(async (worker: WorkerContext<NodeConfig>) => {
    const client = createNodeClient(); await connectClient(worker, client); const node = new MusicNode(client, worker.name, worker.config, (event) => worker.send(event), { onError: (error) => console.error(`${worker.name}: ${(error as Error).message}`) });
    worker.onStop(() => node.close()); worker.report('players', () => node.snapshot().players.length); for (const method of METHODS) worker.handle(method, (data) => node.request(method, data)); client.user!.setActivity('Music', { type: ActivityType.Listening });
  });
}
