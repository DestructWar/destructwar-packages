import { EventEmitter } from 'node:events';
import { LogEngine, type LogDetails, type LogTemplate } from '@destructwar/discord-logs';
import type { HelpText, Interface } from '@destructwar/discord-ui';
import { ChannelType, type Client, Events, type Guild, type Message, Team } from 'discord.js';
import { Access, STAFF_SETTING } from './access.js';
import { type Command, type CommandOverrides, CommandRegistry, splitArguments } from './commands.js';
import type { Database } from './database.js';
import { UserError } from './errors.js';
import { Panels } from './panels.js';
import { Router, type RouterOptions } from './router.js';
import { Settings } from './settings.js';

/** Logs of the framework itself. */
export const CONTROL_TEMPLATES = {
  settingChange: { category: 'control', icon: 'settings', title: 'Settings Updated', action: 'Changed a setting.' },
  ownerAdd: { category: 'control', icon: 'crown-add', title: 'Owner Added', action: 'Is an owner of this bot now.' },
  ownerRemove: { category: 'control', icon: 'crown-remove', title: 'Owner Removed', action: 'Is no longer an owner of this bot.', tone: 'red' },
} as const satisfies Record<string, LogTemplate>;

export interface ControlOptions extends Pick<RouterOptions, 'panelMs' | 'limit'> {
  client: Client; ui: Interface; database: Database;
  prefix?: string;
  /** User IDs from the configuration. The first is the main owner. Empty: the owner of the application. */
  owners?: readonly string[];
  overrides?: CommandOverrides;
  /** More log templates. A category without its own channel uses the general log channel. */
  templates?: Record<string, LogTemplate>;
  title?: string;
  /** Icon in the help menu and the dashboard. */
  logo?: string;
  categoryIcons?: Record<string, string>;
  helpText?: Partial<HelpText>;
  /** Adds `help`, `dashboard`, `profile` and `server`. On by default. */
  builtInCommands?: boolean;
  onError?: (error: unknown, details: { reference: string; source: string }) => void;
}
interface ControlEvents { restart: [{ guildId: string; userId: string }] }

/** Connects commands, controls, settings, owners and logs of one bot. Create it before login. */
export class Control extends EventEmitter<ControlEvents> {
  readonly client: Client; readonly ui: Interface; readonly database: Database;
  readonly settings: Settings; readonly access: Access; readonly router: Router; readonly commands: CommandRegistry; readonly panels: Panels; readonly logs: LogEngine<Record<string, LogTemplate>>;
  readonly startedAt = Date.now();
  private readonly cooldowns = new Map<string, number>();
  private readonly listeners2: [string, (...args: never[]) => void][] = [];

  constructor(readonly options: ControlOptions) {
    super();
    const { client, ui, database, onError } = options;
    this.client = client; this.ui = ui; this.database = database;
    this.settings = new Settings(database).define({ id: 'general', title: 'General Settings', icon: 'settings', settings: [
      { key: 'prefix', label: 'Prefix', icon: 'text-cursor', type: 'text', default: options.prefix ?? '!', max: 5, pattern: /^\S+$/, hint: '1 to 5 characters without spaces.' },
      { key: STAFF_SETTING, label: 'Staff Roles', icon: 'shield-check', type: 'roles', max: 10 },
      { key: 'logs.channel', label: 'Log Channel', icon: 'message-lines', type: 'channel', channels: [ChannelType.GuildText] },
    ] });
    this.access = new Access(database, this.settings, options.owners);
    this.router = new Router({ ui, access: this.access, ...(options.panelMs && { panelMs: options.panelMs }), ...(options.limit && { limit: options.limit }), ...(onError && { onError }) });
    this.logs = new LogEngine({ ui, templates: { ...CONTROL_TEMPLATES, ...options.templates }, channel: (guildId) => this.settings.get<string | null>(guildId, 'logs.channel'), onError: (error) => onError?.(error, { reference: 'log', source: 'logs' }) });
    this.commands = new CommandRegistry(options.overrides);
    this.panels = new Panels(this);
    if (options.builtInCommands ?? true) this.commands.add(...this.builtIn());
    this.settings.onChange(({ guildId, label, userId }) => { const guild = client.guilds.cache.get(guildId); const user = client.users.cache.get(userId); if (guild) this.log(guild, 'settingChange', { person: { id: userId, username: user?.username ?? userId }, fields: [['Setting', label]] }); });
    this.listen(Events.MessageCreate, (message) => { void this.message(message as Message); });
    this.listen(Events.InteractionCreate, (interaction) => { void this.router.handle(interaction as never); });
    this.listen(Events.ClientReady, () => { void this.findOwner(); });
  }
  private listen(event: string, listener: (argument: unknown) => void): void { this.client.on(event as never, listener as never); this.listeners2.push([event, listener as never]); }
  private async findOwner(): Promise<void> {
    if (this.access.mainOwnerId) return;
    try { const { owner } = await this.client.application!.fetch(); this.access.mainOwnerId = (owner instanceof Team ? owner.ownerId : owner?.id) ?? ''; } catch (error) { this.options.onError?.(error, { reference: 'owner', source: 'start' }); }
  }

  prefix(guildId: string): string { return this.settings.get<string>(guildId, 'prefix'); }
  log(guild: Guild, event: string, details: LogDetails = {}): boolean { return this.logs.send(guild, event, details); }
  private builtIn(): Command[] {
    const reply = (build: (context: Parameters<Command['run']>[0]) => Parameters<Interface['message']>[0]): Command['run'] => (context) => context.reply(this.ui.message(build(context)));
    const target = ({ message, member }: Parameters<Command['run']>[0]) => message.mentions.members.first() ?? member;
    return [
      { name: 'help', description: 'Shows the commands you can use.', category: 'General', run: reply(({ member }) => this.panels.help(member)) },
      { name: 'dashboard', description: 'Opens the management of this bot.', category: 'Management', access: { level: 'owner' }, run: reply(({ member }) => this.panels.dashboard(member)) },
      { name: 'profile', description: 'Shows a member.', category: 'General', run: reply((context) => this.panels.profile(target(context))) },
      { name: 'server', description: 'Shows this server.', category: 'General', run: reply(({ member }) => this.panels.server(member)) },
    ];
  }

  /** Runs the command in a message, if there is one. */
  async message(message: Message): Promise<void> {
    if (!message.inGuild() || !message.member || message.author.bot || message.webhookId || message.system || !message.content) return;
    const { guild, member, channel } = message; const found = this.commands.parse(message.content, this.prefix(guild.id));
    if (!found || !this.router.first(message.id) || !this.router.limiter.take(member.id).allowed) return;
    const { command, text } = found; const reply = async (answer: Parameters<Message['edit']>[0] | object) => { const sent = await channel.send(answer as never); this.router.track(sent); return sent as Message<true>; };
    try {
      this.access.require(member, command.access ?? {});
      const key = `${command.name}:${member.id}`; const wait = (this.cooldowns.get(key) ?? 0) - Date.now();
      if (wait > 0) throw new UserError(`Wait ${Math.ceil(wait / 1000)} seconds.`);
      if (command.cooldownMs) { for (const [old, until] of this.cooldowns) if (until < Date.now() || this.cooldowns.size >= 10_000) this.cooldowns.delete(old); this.cooldowns.set(key, Date.now() + command.cooldownMs); }
      await command.run({ member, guild, channel, message, text, args: splitArguments(text), reply });
    } catch (error) {
      const answer = this.router.explain(error, command.name);
      if (answer) await channel.send(this.ui.message(this.ui.notice('error', answer))).catch(() => {});
    }
  }
  /** Stops listening and sends waiting logs. The database and the client stay open. */
  async close(): Promise<void> { for (const [event, listener] of this.listeners2.splice(0)) this.client.off(event as never, listener as never); this.router.close(); await this.logs.close(); }
}
