import path from 'node:path';
import { Cluster, type ClusterOptions, TaskError } from '@destructwar/discord-cluster';
import { type Control, type RouteContext, type SettingPage, UserError } from '@destructwar/discord-control';
import type { LogTemplate } from '@destructwar/discord-logs';
import { type CardSpec, LINE, disableControls, plain } from '@destructwar/discord-ui';
import { ChannelType, Events, type Guild, type GuildMember, MessageFlags, PermissionFlagsBits as P } from 'discord.js';
import { FILTERS } from './audio/filters.js';
import type { ControlAction, PanelPlace, PlayerChange, PlayerOptions, PlayerState } from './audio/player.js';
import { type Answer, type Method, METHODS, MusicNode, type NodeConfig, type NodeEvent, type Requests } from './node.js';
import { ownFile } from './location.js';
import { ArchiveSource } from './sources/archive.js';
import { LIBRARY_MIGRATIONS, LibrarySource } from './sources/library.js';
import { SearchEngine, type Source } from './sources/search.js';
import { YtdlpSource } from './sources/ytdlp.js';
import { type Tools, findTools } from './tools.js';
import { type Track, formatTime } from './track.js';
import type { VoiceOptions } from './audio/voice.js';

export const MUSIC_TEMPLATES = {
  musicStart: { category: 'music', icon: 'play', title: 'Song Started', action: 'Requested this song.' }, musicStop: { category: 'music', icon: 'stop', title: 'Music Stopped', action: 'Stopped the music.', tone: 'red' }, musicSkip: { category: 'music', icon: 'skip', title: 'Song Skipped', action: 'Skipped this song.' },
  musicError: { category: 'music', icon: 'music-note-alert', title: 'Song Failed', action: 'This song could not be played.', tone: 'red' }, musicRestart: { category: 'music', icon: 'restart', title: 'Music Bot Restarted', action: 'Restarted a music bot.' },
} as const satisfies Record<string, LogTemplate>;
export const MUSIC_ICONS = [...new Set(['bot', 'bot-cancel', 'headphones', 'infinity', 'music-note', 'music-note-alert', 'music-note-cancel', 'music-note-search', 'pause', 'play', 'queue', 'repeat', 'repeat-one', 'restart', 'shuffle', 'skip', 'stop', 'trash', 'voice-channel', 'volume-down', 'volume-up', 'clock', 'users', 'channel', ...Object.values(FILTERS).map(({ icon }) => icon)])];
export const MIGRATIONS = ['CREATE TABLE music_players (bot TEXT NOT NULL, guild_id TEXT NOT NULL, state TEXT NOT NULL, saved_at INTEGER NOT NULL, PRIMARY KEY (bot, guild_id)) WITHOUT ROWID'];
const SETTINGS: SettingPage = { id: 'music', title: 'Music Settings', icon: 'music-note', settings: [
  { key: 'music.volume', label: 'Volume at the Start', icon: 'volume-up', type: 'integer', default: 70, min: 1, max: 100, unit: '%' }, { key: 'music.max-volume', label: 'Maximum Volume', icon: 'loudspeaker', type: 'integer', default: 100, min: 10, max: 150, unit: '%' }, { key: 'music.queue', label: 'Songs in the Queue', icon: 'queue', type: 'integer', default: 50, min: 1, max: 500 },
  { key: 'music.leave', label: 'Leave when Unused', icon: 'clock', type: 'integer', default: 5, min: 0, max: 1440, unit: 'min', description: '0 stays in the channel' },
  { key: 'music.control', label: 'Who Controls the Music', icon: 'users', type: 'choice', default: 'channel', options: [{ value: 'channel', label: 'Everybody in the voice channel' }, { value: 'requester', label: 'The member who asked, and staff' }] },
  { key: 'music.channels', label: 'Text Channels', icon: 'channel', type: 'channels', max: 25, channels: [ChannelType.GuildText, ChannelType.GuildVoice], description: 'None: every channel' },
] };
const LOOPS = { off: ['repeat', 'Loop: Off'], song: ['repeat-one', 'Loop: Song'], queue: ['infinity', 'Loop: Queue'] } as const; const RESTORE_MS = 10 * 60_000; const NEEDED = [P.ViewChannel, P.Connect, P.Speak];

export interface MusicOptions {
  /** Folder outside of synchronized places. It holds `Library` and audio that is being played. */
  folder: string;
  /** One token for each music bot. None: the main bot plays by itself, in one voice channel of each server. */
  tokens?: readonly string[];
  sources?: { library?: boolean; archive?: boolean; ytdlp?: { hosts: readonly string[]; search?: string } };
  tools?: Partial<Record<keyof Tools, string>>; maxMemoryMb?: number; downloadLimitMb?: number;
  /** Replaces the built-in sources. */
  customSources?: readonly Source[];
  workerFile?: string; cluster?: Partial<Omit<ClusterOptions, 'workers'>>; voice?: VoiceOptions; onError?: (error: unknown, source: string) => void;
}
interface Bot { name: string; id: string | undefined; online: boolean; recovered: boolean; guilds: Set<string>; players: Map<string, PlayerState>; reserved: Map<string, { channelId: string; users: number }>; request<M extends Method>(method: M, data: Requests[M][0]): Promise<Answer<Requests[M][1]>> }
class Refused extends UserError { constructor(message: string, readonly code: string | undefined) { super(message); } }

/** The song name, linked to its page when it has one. */
export function songLink(track: Track, max = 120): string { const title = plain(track.title, max).replace(/\s+/g, ' ').replace(/[[\]]/g, '\\$&'); return track.url ? `[${title}](${new URL(track.url).href.replace(/\(/g, '%28').replace(/\)/g, '%29')})` : `**${title}**`; }

/** Music for every server of a bot, on top of `Control`. Create it before login and call `start` after it. */
export class Music {
  readonly search: SearchEngine; readonly cluster: Cluster | undefined; readonly tools: Tools; private readonly bots: Bot[] = []; private readonly panels = new Map<string, { shown: string; next: (() => CardSpec) | undefined; running: Promise<void> | undefined }>(); private local: MusicNode | undefined; private closed = false; private readonly nodeConfig: NodeConfig;
  constructor(private readonly control: Control, private readonly options: MusicOptions) {
    const { folder, tokens = [], sources = {}, tools, cluster, maxMemoryMb = 400, onError } = options; const library = sources.library === false ? undefined : path.resolve(folder, 'Library'); this.tools = findTools(tools);
    this.nodeConfig = { tools: this.tools, temporary: path.resolve(folder, 'Temporary'), library, ytdlpHosts: sources.ytdlp?.hosts ?? [], ...(options.downloadLimitMb && { downloadLimitMb: options.downloadLimitMb }) };
    control.database.migrate('music', MIGRATIONS); control.settings.define(SETTINGS);
    const builtIn = (): Source[] => [...(library ? [new LibrarySource({ folder: library, database: control.database, ffprobe: this.tools.ffprobe })] : []), ...(sources.ytdlp?.hosts.length && this.tools.ytdlp ? [new YtdlpSource({ program: this.tools.ytdlp, ...sources.ytdlp })] : []), ...(sources.archive === false ? [] : [new ArchiveSource()])];
    this.search = new SearchEngine({ sources: options.customSources ?? builtIn(), ...(onError && { onError }) });
    if (tokens.length) {
      const names = tokens.map((_, at) => `music-${at + 1}`); const runner = this.cluster = new Cluster({ startGapMs: 2000, ...cluster, workers: tokens.map((token, at) => ({ name: names[at]!, token, file: options.workerFile ?? ownFile('worker.js'), config: this.nodeConfig, maxMemoryMb, concurrency: 50 })) });
      for (const name of names) this.bots.push(this.bot(name, (method, data) => runner.run(method, data, { worker: name, timeoutMs: 45_000 })));
      runner.on('message', (name, event) => this.received(this.byName(name), event as NodeEvent)); runner.on('problem', (name, text) => onError?.(new Error(text), name));
      runner.on('status', (name, status) => { const bot = this.byName(name); bot.online = status === 'online'; if (bot.online) void this.recover(bot); else { bot.recovered = false; bot.players.clear(); if (status === 'failed') this.forget(bot); } });
    } else this.bots.push(this.bot('main', (method, data) => { if (!this.local) throw new UserError('The music is still starting.'); return this.local.request(method, data as never); }));
    this.commands(); control.router.on('player', {}, (context) => this.press(context)).on('queue', {}, (context) => this.queueAction(context)).on('music-bots', { level: 'owner' }, (context) => this.botsAction(context));
    control.panels.pages.push({ id: 'music-bots', label: 'Music Bots', icon: 'headphones', open: ({ show, interaction }) => show(this.botsCard(interaction.member)) });
    control.settings.onChange(({ guildId, key }) => { if (key.startsWith('music.')) for (const bot of this.bots) if (bot.players.has(guildId)) void this.ask(bot, 'configure', { guildId, options: this.playerOptions(guildId) }).catch((error: unknown) => onError?.(error, bot.name)); });
  }
  private bot(name: string, request: (method: Method, data: unknown) => Promise<unknown>): Bot { return { name, id: undefined, online: false, recovered: false, guilds: new Set(), players: new Map(), reserved: new Map(), request: request as Bot['request'] }; }
  private byName(name: string): Bot { return this.bots.find((bot) => bot.name === name)!; }
  /** Starts the music bots. Resolves when each one is online or has failed. */
  async start(): Promise<void> {
    if (this.cluster) { await this.cluster.start(); return; }
    const { client } = this.control; if (!client.isReady()) await new Promise<void>((resolve) => { client.once(Events.ClientReady, () => resolve()); }); if (this.closed) return; const [bot] = this.bots;
    this.local = new MusicNode(client, 'main', this.nodeConfig, (event) => this.received(bot!, event), { ...(this.options.voice && { voice: this.options.voice }), onError: (error) => this.options.onError?.(error, 'main') }); bot!.online = true; await this.recover(bot!);
  }
  async close(): Promise<void> { this.closed = true; this.local?.close(); await this.cluster?.stop(); await this.flush(); }
  async flush(): Promise<void> { await Promise.all([...this.panels.values()].map(({ running }) => running)); }

  private setting<T extends string | number | readonly string[]>(guildId: string, name: string): T { return this.control.settings.get(guildId, `music.${name}`) as T; }
  private playerOptions(guildId: string): PlayerOptions { return { defaultVolume: this.setting(guildId, 'volume'), maxVolume: this.setting(guildId, 'max-volume'), maxQueue: this.setting(guildId, 'queue'), idleMs: this.setting<number>(guildId, 'leave') * 60_000 }; }
  private async ask<M extends Method>(bot: Bot, method: M, data: Requests[M][0]): Promise<Requests[M][1]> { const answer = await bot.request(method, data); if ('problem' in answer) throw new Refused(answer.problem, answer.code); return answer.value; }
  /** The player in the voice channel of a member. */
  private playerOf(member: GuildMember): { bot: Bot; state: PlayerState } | undefined { const { channelId } = member.voice; for (const bot of this.bots) { const state = bot.players.get(member.guild.id); if (channelId && state?.channelId === channelId) return { bot, state }; } return undefined; }
  /** The bot that is in the channel, or the least busy free one. The choice stays reserved until `release`, so two requests at once cannot take one bot for two channels. */
  private choose(guild: Guild, channelId: string, tried: ReadonlySet<Bot>): Bot | undefined {
    const usable = this.bots.filter((bot) => bot.online && bot.guilds.has(guild.id) && !tried.has(bot)); const inside = usable.find((bot) => (bot.reserved.get(guild.id)?.channelId ?? bot.players.get(guild.id)?.channelId) === channelId); const channel = guild.channels.cache.get(channelId); const load = (bot: Bot) => [...bot.players.values()].filter(({ current }) => current).length;
    const may = (bot: Bot) => { const member = guild.members.cache.get(bot.id ?? ''); return !member || !channel || channel.permissionsFor(member).has(NEEDED); };
    const bot = inside ?? usable.filter((entry) => !entry.reserved.has(guild.id) && !entry.players.get(guild.id)?.current && may(entry)).sort((a, b) => Number(a.players.has(guild.id)) - Number(b.players.has(guild.id)) || load(a) - load(b))[0];
    if (bot) { const entry = bot.reserved.get(guild.id); bot.reserved.set(guild.id, { channelId, users: (entry?.users ?? 0) + 1 }); } return bot;
  }
  private release(bot: Bot, guildId: string): void { const entry = bot.reserved.get(guildId); if (entry && (entry.users -= 1) <= 0) bot.reserved.delete(guildId); }

  private note(text: string, icon: string, tone?: 'red' | 'amber'): CardSpec { return { ...(tone && { tone }), parts: [{ text: `### ${text}`, thumbnail: icon, alt: text }] }; }
  private commands(): void {
    const { ui } = this.control; const allowed = (guildId: string, channelId: string) => { const channels = this.setting<readonly string[]>(guildId, 'channels'); if (channels.length && !channels.includes(channelId)) throw new UserError(`Use ${channels.slice(0, 5).map((id) => `<#${id}>`).join(' ')} for music.`); };
    this.control.commands.add(
      { name: 'play', aliases: ['p'], description: 'Plays a song, or adds it to the queue.', category: 'Music', cooldownMs: 2000, run: async ({ member, guild, channel, text }) => {
        allowed(guild.id, channel.id); if (!text) throw new UserError('Write the name of a song after the command.'); if (!member.voice.channelId) throw new UserError('Join a voice channel first.');
        const message = await channel.send(ui.message(this.note('Searching for Song...', 'music-note-search'))); const show = async (card: CardSpec) => { await message.edit(ui.message(card) as never); }; let track: Track | undefined;
        try { track = await this.search.find(text); } catch (error) { await show(this.note(error instanceof UserError ? error.message : 'The search did not work. Try again later.', 'music-note-alert', 'red')); if (!(error instanceof UserError)) this.options.onError?.(error, 'search'); return; }
        if (!track) await show(this.note('No results found.', 'music-note-cancel', 'amber')); else await this.play(member, track, { channelId: message.channelId, messageId: message.id }, show);
      } },
      { name: 'queue', aliases: ['q'], description: 'Shows the queue.', category: 'Music', run: ({ member, guild, channel, reply }) => { allowed(guild.id, channel.id); return reply(ui.message(this.queueCard(member))); } },
      { name: 'leave', description: 'Stops the music and leaves the voice channel.', category: 'Music', run: async ({ member, guild, reply }) => { const player = this.playerOf(member); if (!player) throw new UserError('No music bot is in your voice channel.'); if (player.state.current) this.requireControl(member, player.state); await this.ask(player.bot, 'leave', { guildId: guild.id, by: member.id }); await reply(ui.message(ui.notice('success', 'I left the voice channel.'))); } },
    );
  }
  private async play(member: GuildMember, track: Track, panel: PanelPlace, show: (card: CardSpec) => Promise<void>): Promise<void> {
    const { guild } = member; const { channelId } = member.voice; if (!channelId) { await show(this.note('Join a voice channel first.', 'voice-channel', 'amber')); return; } const item = { ...track, requestedBy: member.id }; const tried = new Set<Bot>(); let problem: string | undefined;
    // A music bot may have joined this server a moment ago.
    if (!this.bots.some((bot) => bot.online && bot.guilds.has(guild.id) && !bot.players.get(guild.id)?.current)) await this.refresh().catch((error: unknown) => this.options.onError?.(error, 'refresh'));
    for (let bot = this.choose(guild, channelId, tried); bot && tried.size < 4; bot = this.choose(guild, channelId, tried)) {
      try { const { place } = await this.ask(bot, 'play', { guildId: guild.id, channelId, track: item, panel, options: this.playerOptions(guild.id) }); if (place > 0) await show({ parts: [{ text: `### Added to Queue\n${songLink(track)}\n**Song Duration**\n${formatTime(track.durationMs)}\n**Position** ${place}`, thumbnail: 'queue', alt: 'Queue' }] }); return; } catch (error) {
        tried.add(bot); if (!(error instanceof UserError)) this.options.onError?.(error, bot.name);
        // Another bot may be able to help, except when the request itself was refused.
        if (error instanceof Refused) { problem = error.message; if (!error.code) break; }
      } finally { this.release(bot, guild.id); }
    }
    await show(this.note(problem ?? 'No music bots available.', problem ? 'music-note-alert' : 'bot-cancel', problem ? 'red' : 'amber'));
  }

  private requireControl(member: GuildMember, state: PlayerState): void {
    if (this.control.access.allows(member, { level: 'staff' })) return; if (member.voice.channelId !== state.channelId) throw new UserError(`Join <#${state.channelId}> to control the music.`);
    if (this.setting(member.guild.id, 'control') === 'requester' && state.current?.requestedBy !== member.id) throw new UserError('Only the member who asked for this song, or staff, can do this.');
  }
  private playing(bot: Bot, state: PlayerState, closed = false): CardSpec {
    const { current, paused, volume, filter, loop, queue, guildId } = state; const track = current!; const { router } = this.control; const [loopIcon, loopLabel] = LOOPS[loop]; const button = (action: string, icon: string, label: string, disabled = false) => ({ id: router.id('player', undefined, action, bot.name), icon, label, iconOnly: true, disabled: closed || disabled });
    return { parts: [{ text: `### Playing Song\n${songLink(track)}\n**Song Duration**\n${formatTime(track.durationMs)}\n**Requested by** <@${track.requestedBy}>`, thumbnail: 'music-note', alt: 'Music' }, `-# ${closed ? 'Ended' : [paused && 'Paused', `Volume ${volume}%`, filter !== 'none' && FILTERS[filter].label, loop !== 'off' && loopLabel, queue.length > 0 && `${queue.length} in queue`].filter(Boolean).join(' · ')}`,
      { buttons: [button('loop', loopIcon, loopLabel), button('down', 'volume-down', 'Volume Down', volume <= 0), paused ? button('pause', 'play', 'Resume') : button('pause', 'pause', 'Pause'), button('up', 'volume-up', 'Volume Up', volume >= this.setting<number>(guildId, 'max-volume')), button('skip', 'skip', 'Skip')] },
      { select: { id: router.id('player', undefined, 'filter', bot.name), placeholder: 'Filters', disabled: closed, options: Object.entries(FILTERS).map(([value, { label, icon }]) => ({ value, label, icon, selected: value === filter })) } }, { buttons: [button('shuffle', 'shuffle', 'Shuffle', queue.length < 2), { ...button('stop', 'stop', 'Stop'), style: 'danger' }] }] };
  }
  private async press({ interaction, args: [action, name], values }: RouteContext): Promise<void> {
    const { member, guild, message } = interaction; const bot = this.bots.find((entry) => entry.name === name); const state = bot?.players.get(guild.id); if (!interaction.isMessageComponent() || !message) return;
    if (!bot || !state?.current || state.panel?.messageId !== message.id) { await interaction.update({ components: disableControls(message.components) as never, flags: MessageFlags.IsComponentsV2 }); return; }
    this.requireControl(member, state); const command: ControlAction | undefined = action === 'down' || action === 'up' ? { action: 'volume', step: action === 'up' ? 10 : -10 } : action === 'filter' ? { action, filter: values[0] ?? '' } : action === 'pause' || action === 'loop' || action === 'skip' || action === 'stop' || action === 'shuffle' ? { action } : undefined;
    if (!command) throw new UserError('This control does not exist.'); await interaction.deferUpdate(); await this.command(bot, guild.id, command, member.id);
  }
  private async command(bot: Bot, guildId: string, command: ControlAction, by: string): Promise<void> { try { await this.ask(bot, 'control', { guildId, command, by }); } catch (error) { if (error instanceof TaskError) throw new UserError('The music bot does not answer right now. Try again in a moment.'); throw error; } }

  private queueCard(member: GuildMember): CardSpec {
    const { ui, router } = this.control; const player = this.playerOf(member); if (!player?.state.current) return this.note('Nothing is playing in your voice channel.', 'queue', 'amber'); const { bot, state: { current, queue } } = player; const total = queue.reduce((sum, { durationMs }) => sum + durationMs, 0);
    return { parts: [ui.heading('queue', `Queue (${queue.length})`), LINE, `**Now** ${songLink(current!, 80)}`, queue.slice(0, 10).map((track, at) => `**${at + 1}.** ${songLink(track, 60)} \`${formatTime(track.durationMs)}\``).join('\n'), queue.length > 0 && `-# ${queue.length > 10 ? `${queue.length - 10} more · ` : ''}${formatTime(total)} in total`, queue.length > 0 && { select: { id: router.id('queue', member.id, 'remove', bot.name), placeholder: 'Remove a song', options: queue.slice(0, 25).map((track, at) => ({ value: String(at), label: `${at + 1}. ${track.title}`.slice(0, 100), icon: 'trash' })) } }] };
  }
  private async queueAction({ interaction: { member, guild }, values, show }: RouteContext): Promise<void> {
    const player = this.playerOf(member); if (!player?.state.current) { await show(this.queueCard(member)); return; } const at = Number(values[0]); const track = player.state.queue[at]; if (!track) throw new UserError('The queue has changed. Open it again.'); if (track.requestedBy !== member.id) this.requireControl(member, player.state);
    await this.command(player.bot, guild.id, { action: 'remove', index: at, id: track.id }, member.id); await show(this.queueCard(member));
  }
  private botsCard(member: GuildMember): CardSpec {
    const { ui, router } = this.control; const info = this.cluster?.list();
    const lines = this.bots.map((bot) => { const worker = info?.find(({ name }) => name === bot.name); const state = bot.players.get(member.guild.id); return `**${bot.id ? `<@${bot.id}>` : bot.name}** · ${bot.online ? 'Online' : worker?.status === 'failed' ? 'Failed' : 'Offline'}\n-# ${bot.guilds.has(member.guild.id) ? state?.channelId ? `In <#${state.channelId}>` : 'Free' : 'Not on this server'} · ${bot.players.size} players${worker?.health ? ` · ${Math.round(worker.health.rssBytes / 1048576)} MB` : ''}${worker?.restarts ? ` · ${worker.restarts} restarts` : ''}`; });
    return { parts: [ui.heading('headphones', `Music Bots (${this.bots.length})`), LINE, lines.join('\n'), !this.tools.ffmpeg && 'FFmpeg is missing. Install it to play music.', LINE, this.cluster && { select: { id: router.id('music-bots', member.id, 'restart'), placeholder: 'Restart a music bot', options: this.bots.slice(0, 25).map(({ name }) => ({ value: name, label: name, icon: 'restart' })) } }, { buttons: [{ id: router.id('dashboard', member.id, 'home'), label: 'Back', icon: 'chevron-left', iconOnly: true }, { id: router.id('music-bots', member.id, 'list'), label: 'Refresh', icon: 'refresh', iconOnly: true }] }] };
  }
  private async botsAction({ interaction, args: [action], values, show }: RouteContext): Promise<void> {
    const { member, guild } = interaction; const bot = this.bots.find(({ name }) => name === values[0]); if (action === 'restart' && this.cluster && bot) { if (interaction.isMessageComponent()) await interaction.deferUpdate(); await this.cluster.restart(bot.name); this.control.log(guild, 'musicRestart', { person: { id: member.id, username: member.user.username }, fields: [['Bot', bot.id ? `<@${bot.id}>` : bot.name]] }); } await show(this.botsCard(member));
  }

  // What really happened. Panels, logs and stored players follow these events only.
  private received(bot: Bot, { guildId, state, change }: NodeEvent): void {
    const before = bot.players.get(guildId); if (state) bot.players.set(guildId, state); else bot.players.delete(guildId); const { database } = this.control;
    if (state?.current) database.run('INSERT OR REPLACE INTO music_players VALUES (?, ?, ?, ?)', bot.name, guildId, JSON.stringify(state), Date.now()); else database.run('DELETE FROM music_players WHERE bot = ? AND guild_id = ?', bot.name, guildId);
    const { type } = change; if (type === 'checkpoint') return; const panel = state?.panel ?? change.panel ?? before?.panel;
    if (type === 'error') { if (panel) this.draw(panel, () => this.note('Unable to play this song.', 'music-note-alert', 'red')); } else if (type === 'idle' || type === 'stopped' || type === 'disconnected') { if (panel && before?.current) { const last = { ...before, queue: [] }; this.draw(panel, () => this.playing(bot, last, true)); } } else if (panel && state?.current && !['connected', 'finished', 'skipped'].includes(type)) this.draw(panel, () => this.playing(bot, state));
    this.log(guildId, change);
  }
  private log(guildId: string, { type, track, by, quiet }: PlayerChange): void {
    const guild = this.control.client.guilds.cache.get(guildId); const event = ({ started: 'musicStart', skipped: 'musicSkip', stopped: 'musicStop', error: 'musicError' } as const)[type as 'started']; if (!guild || !event || quiet || !track) return;
    const id = by ?? track.requestedBy; const user = this.control.client.users.cache.get(id); this.control.log(guild, event, { person: { id, username: user?.username ?? id }, fields: [['Song', songLink(track, 80)], ['Duration', formatTime(track.durationMs)]] });
  }
  /** While one edit is on its way only the newest state waits, so quick changes need few requests. */
  private draw(panel: PanelPlace, build: () => CardSpec): void {
    const entry = this.panels.get(panel.messageId) ?? { shown: '', next: undefined, running: undefined }; if (this.panels.size >= 500 && !this.panels.has(panel.messageId)) this.panels.delete(this.panels.keys().next().value!); this.panels.set(panel.messageId, entry); entry.next = build;
    entry.running ??= (async () => {
      await null;
      while (entry.next) {
        const message = this.control.ui.message(entry.next()); entry.next = undefined; const text = JSON.stringify(message.components); if (text === entry.shown) continue; entry.shown = text; const channel = this.control.client.channels.cache.get(panel.channelId);
        try { if (channel?.isTextBased()) await channel.messages.edit(panel.messageId, message as never); } catch (error) { if ((error as { code?: unknown }).code !== 10008) this.options.onError?.(error, 'panel'); }
      }
      entry.running = undefined;
    })();
  }
  private stored(bot: Bot): PlayerState[] { return this.control.database.all<{ state: string }>('SELECT state FROM music_players WHERE bot = ? AND saved_at > ?', bot.name, Date.now() - RESTORE_MS).map(({ state }) => JSON.parse(state) as PlayerState); }
  private forget(bot: Bot): void { for (const state of this.stored(bot)) if (state.panel) this.draw(state.panel, () => this.playing(bot, { ...state, queue: [] }, true)); this.control.database.run('DELETE FROM music_players WHERE bot = ?', bot.name); }
  /** After a start: learns who the bot is, and lets it continue what a restart or crash interrupted. */
  private async recover(bot: Bot): Promise<void> {
    if (bot.recovered || this.closed) return; bot.recovered = true;
    try {
      const { id, guilds, players } = await this.ask(bot, 'snapshot', undefined); bot.id = id; bot.guilds = new Set(guilds); for (const state of players) bot.players.set(state.guildId, state); const waiting = this.stored(bot); this.control.database.run('DELETE FROM music_players WHERE bot = ? AND saved_at <= ?', bot.name, Date.now() - RESTORE_MS);
      for (const state of waiting) { if (bot.players.has(state.guildId) || !bot.guilds.has(state.guildId)) continue; try { await this.ask(bot, 'restore', { state, options: this.playerOptions(state.guildId) }); } catch (error) { this.options.onError?.(error, bot.name); this.control.database.run('DELETE FROM music_players WHERE bot = ? AND guild_id = ?', bot.name, state.guildId); if (state.panel) this.draw(state.panel, () => this.playing(bot, { ...state, queue: [] }, true)); } }
    } catch (error) { bot.recovered = false; this.options.onError?.(error, bot.name); }
  }
  /** Servers can be added while a music bot runs. */
  async refresh(): Promise<void> { await Promise.all(this.bots.filter(({ online }) => online).map(async (bot) => { const { id, guilds } = await this.ask(bot, 'snapshot', undefined); bot.id = id; bot.guilds = new Set(guilds); })); }
}
export { LIBRARY_MIGRATIONS, METHODS };
