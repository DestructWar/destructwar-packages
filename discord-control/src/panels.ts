import { type CardSpec, type HelpCategory, LINE, type OptionSpec, paginate, plain } from '@destructwar/discord-ui';
import { type GuildMember, type User, time } from 'discord.js';
import type { AccessRule } from './access.js';
import type { Control } from './control.js';
import { UserError } from './errors.js';
import type { RouteContext } from './router.js';
import type { SettingDefinition } from './settings.js';

/** An own entry in the dashboard. */
export interface DashboardPage { id: string; label: string; icon: string; access?: AccessRule; open(context: RouteContext): unknown }

const HELP = { subtitle: 'Choose a category to see its commands.', prefix: 'Prefix', commands: 'Commands', choose: 'Choose a category', empty: 'No commands.', previous: 'Previous', next: 'Next', home: 'Home' };
const stamp = (at: number | null, style: 'f' | 'R' = 'f') => (at ? time(Math.floor(at / 1000), style) : undefined);

/** Help menu, dashboard, settings, owners, diagnostics and profiles. */
export class Panels {
  readonly pages: DashboardPage[] = [];
  constructor(private readonly control: Control) {
    const { router } = control;
    router.on('help', {}, (context) => this.helpAction(context));
    router.on('dashboard', { level: 'owner' }, (context) => this.dashboardAction(context));
  }
  private id(member: GuildMember, ...args: (string | number)[]): string { return this.control.router.id('dashboard', member.id, ...args); }
  private back(member: GuildMember, to = 'home') { return { id: this.id(member, to), label: 'Back', icon: 'chevron-left', iconOnly: true }; }

  /** Only commands this member can use. */
  private categories(member: GuildMember): HelpCategory[] {
    const { access, commands, options } = this.control; const groups = new Map<string, { name: string; description: string }[]>();
    for (const { name, description, category, hidden, access: rule } of commands.commands.values()) if (!hidden && access.allows(member, rule ?? {})) groups.set(category, [...(groups.get(category) ?? []), { name, description }]);
    return [...groups].map(([label, list]) => ({ id: label, label, icon: options.categoryIcons?.[label] ?? 'folder', commands: list }));
  }
  help(member: GuildMember): CardSpec {
    const { control } = this; const categories = this.categories(member);
    return control.ui.helpHome({ categories, prefix: control.prefix(member.guild.id), text: { ...HELP, greeting: `Hey <@${member.id}>`, ...control.options.helpText }, logo: control.options.logo ?? 'home', id: control.router.id('help', member.id, 'category') });
  }
  private async helpAction({ interaction: { member }, args: [action, current, page], values, show }: RouteContext): Promise<void> {
    if (action === 'home') { await show(this.help(member)); return; }
    const { control } = this; const id = (...args: (string | number)[]) => control.router.id('help', member.id, ...args); const categories = this.categories(member); const chosen = current ?? values[0] ?? '';
    if (!categories.some((category) => category.id === chosen)) throw new UserError('This category does not exist.');
    await show(control.ui.helpCategory({ categories, current: chosen, page: Number(page ?? 0), prefix: control.prefix(member.guild.id), text: { ...HELP, greeting: '', ...control.options.helpText }, id: id('category'), pageId: (next) => id('category', chosen, next), homeId: id('home') }));
  }

  dashboard(member: GuildMember): CardSpec {
    const { settings, ui, options, access } = this.control;
    const entries: OptionSpec[] = [
      ...settings.pages.map(({ id, title, icon }) => ({ value: `settings:${id}`, label: title, icon })),
      ...this.pages.filter((page) => access.allows(member, page.access ?? { level: 'owner' })).map(({ id, label, icon }) => ({ value: `page:${id}`, label, icon })),
      { value: 'owners', label: 'Owners', icon: 'crown' }, { value: 'diagnostics', label: 'Diagnostics', icon: 'gauge' }, { value: 'restart', label: 'Restart', icon: 'restart' },
    ];
    return ui.manage({ title: options.title ?? 'Management', icon: options.logo ?? 'settings', greeting: `Hey <@${member.id}>\nChoose what you want.`, id: this.id(member, 'open'), placeholder: 'Choose', options: entries.slice(0, 25) });
  }
  settingsPage(member: GuildMember, pageId: string): CardSpec {
    const { settings, ui } = this.control; const page = settings.pages.find(({ id }) => id === pageId);
    if (!page) throw new UserError('This page does not exist.');
    return ui.settings({ title: page.title, icon: page.icon, id: this.id(member, 'edit', page.id), placeholder: 'Choose a setting', settings: page.settings.map(({ key, label, icon, description }) => ({ id: key, label, icon, value: settings.describe(member.guild.id, key), ...(description && { description }) })), buttons: [this.back(member)] });
  }
  private editor(member: GuildMember, pageId: string, definition: SettingDefinition): CardSpec {
    const { settings, ui } = this.control; const { key, icon, label, description } = definition; const { guild } = member; const id = this.id(member, 'set', pageId, key); const current = [settings.get(guild.id, key)].flat().filter(Boolean) as string[];
    const single = definition.type === 'channel' || definition.type === 'role'; const range = single ? {} : { min: 0, max: ('max' in definition ? definition.max : undefined) ?? 10 };
    const picker = definition.type === 'choice' ? { select: { id, placeholder: 'Choose', options: definition.options.map((option) => ({ ...option, selected: current.includes(option.value) })) } }
      : definition.type === 'channel' || definition.type === 'channels' ? { channels: { id, placeholder: 'Choose a channel', ...(definition.channels && { types: definition.channels }), selected: current.filter((channel) => guild.channels.cache.has(channel)), ...range } }
        : { roles: { id, placeholder: 'Choose a role', selected: current.filter((role) => guild.roles.cache.has(role)), ...range } };
    return { parts: [ui.heading(icon, label), description && `-# ${description}`, `**Current :** ${settings.describe(guild.id, key)}`, LINE, picker, { buttons: [this.back(member, `settings:${pageId}`), single && current.length > 0 && { id: this.id(member, 'clear', pageId, key), label: 'Clear', icon: 'eraser', iconOnly: true }] }] };
  }

  private async people(ids: readonly string[]): Promise<User[]> { return (await Promise.all(ids.map((id) => this.control.client.users.fetch(id).catch(() => undefined)))).filter((user): user is User => user !== undefined); }
  async owners(member: GuildMember, page = 0): Promise<CardSpec> {
    const { access, ui } = this.control; const all = access.owners(); const shown = paginate(all, page, 10); const main = member.id === access.mainOwnerId; const removable = await this.people(all.filter((id) => !access.isFixed(id)).slice(0, 25));
    return { parts: [ui.heading('crown', `Owners (${all.length})`), LINE, shown.items.map((id) => `<@${id}> · ${id === access.mainOwnerId ? 'Main Owner' : 'Owner'}`).join('\n'), LINE,
      main && { users: { id: this.id(member, 'owner-add'), placeholder: 'Add an owner' } }, main && removable.length > 0 && { select: { id: this.id(member, 'owner-remove'), placeholder: 'Remove an owner', options: removable.map(({ id, username }) => ({ value: id, label: username, description: id, icon: 'crown-remove' })) } },
      { buttons: [this.back(member), ...ui.pager(shown, (next) => this.id(member, 'owners', next))] }] };
  }
  /** Facts about the running process. Nothing about the computer. */
  diagnostics(member: GuildMember): CardSpec {
    const { client, commands, logs, startedAt, ui } = this.control; const channel = logs?.destination(member.guild, 'control');
    return { parts: [ui.heading('gauge', 'Diagnostics'), LINE, ui.fields([['Running Since', stamp(startedAt)], ['Discord Latency', client.ws.ping >= 0 ? `${Math.round(client.ws.ping)} ms` : 'Not measured yet'], ['Memory', `${Math.round(process.memoryUsage().rss / 1048576)} MB`], ['Servers', String(client.guilds.cache.size)], ['Commands', String(commands.commands.size)], ['Icons', `${Object.keys(ui.icons.toJSON()).length} of ${ui.icons.names.length} uploaded`], ['Log Channel', channel ? `<#${channel.id}>` : 'Not set, or not writable']]), { buttons: [this.back(member), { id: this.id(member, 'diagnostics'), label: 'Refresh', icon: 'refresh', iconOnly: true }] }] };
  }

  private async dashboardAction(context: RouteContext): Promise<void> {
    const { control } = this; const { access, settings, router } = control; const { interaction, args, values, show, ask, field } = context; const { member, guild } = interaction;
    const [action = '', ...rest] = (args[0] === 'open' ? values[0] ?? '' : args.join('|')).split('|'); const [name, sub] = action.split(':');
    switch (name) {
      case 'home': await show(this.dashboard(member)); return;
      case 'settings': await show(this.settingsPage(member, sub ?? '')); return;
      case 'page': { const page = this.pages.find(({ id }) => id === sub); if (!page) throw new UserError('This page does not exist.'); access.require(member, page.access ?? { level: 'owner' }); await page.open(context); return; }
      case 'edit': {
        const definition = settings.definition(values[0] ?? ''); const pageId = rest[0]!; const value = settings.get(guild.id, definition.key);
        if (definition.type === 'boolean') { settings.set(guild.id, definition.key, !value, member.id); await show(this.settingsPage(member, pageId)); } else if (definition.type === 'text' || definition.type === 'integer') await ask(this.id(member, 'set', pageId, definition.key), definition.label, definition.label, { value: String(value), max: definition.type === 'text' ? definition.max ?? 100 : 13, description: definition.type === 'integer' ? `${definition.min} to ${definition.max}` : definition.hint ?? definition.description ?? '', optional: definition.type === 'text', long: definition.type === 'text' && (definition.max ?? 100) > 200 });
        else await show(this.editor(member, pageId, definition));
        return;
      }
      case 'set': case 'clear': { const [pageId = '', key = ''] = rest; const { type } = settings.definition(key); settings.set(guild.id, key, name === 'clear' ? null : interaction.isModalSubmit() ? field() : type === 'choice' ? values[0] : values, member.id); await show(this.settingsPage(member, pageId)); return; }
      case 'owners': await show(await this.owners(member, Number(rest[0] ?? 0))); return;
      case 'owner-add': {
        access.require(member, { level: 'main' }); const [user] = await this.people(values);
        if (!user) throw new UserError('This account does not exist.'); if (user.bot) throw new UserError('A bot cannot be an owner.'); if (!access.add(user.id, member.id)) throw new UserError('This member is an owner already.');
        control.log(guild, 'ownerAdd', { person: { id: user.id, username: user.username } }); await show(await this.owners(member)); return;
      }
      case 'owner-remove': {
        access.require(member, { level: 'main' }); const [userId = ''] = values; if (access.isFixed(userId) || !access.isOwner(userId)) throw new UserError('This owner cannot be removed here.');
        await show(router.confirm(member.id, { title: 'Remove Owner', text: `<@${userId}> will lose access to this bot.`, label: 'Remove', icon: 'crown-remove', cancel: this.id(member, 'owners') }, async (confirmed) => {
          access.require(confirmed.interaction.member, { level: 'main' }); if (!access.remove(userId)) throw new UserError('This owner was removed already.');
          const [user] = await this.people([userId]); control.log(guild, 'ownerRemove', { person: { id: userId, username: user?.username ?? userId } }); await confirmed.show(await this.owners(member));
        })); return;
      }
      case 'diagnostics': await show(this.diagnostics(member)); return;
      case 'restart':
        await show(router.confirm(member.id, { title: 'Restart', text: 'Commands and buttons pause for a few seconds.', label: 'Restart', icon: 'restart', cancel: this.id(member, 'home') }, async (confirmed) => {
          access.require(confirmed.interaction.member, { level: 'owner' }); await confirmed.show(control.ui.notice('info', 'Restarting. This takes a few seconds.', 'restart')); control.emit('restart', { guildId: guild.id, userId: member.id });
        })); return;
      default: throw new UserError('This control is no longer valid.');
    }
  }

  /** A member as Discord shows them to bots: names, dates and roles. */
  profile(member: GuildMember): CardSpec {
    const { ui } = this.control; const roles = [...member.roles.cache.values()].filter((role) => role.id !== member.guild.id).sort((a, b) => b.position - a.position);
    return { parts: [{ text: `### ${plain(member.displayName, 64)}\n${ui.identity({ id: member.id, username: member.user.username })}`, thumbnail: member.displayAvatarURL({ extension: 'png', size: 256 }), alt: 'Avatar' }, LINE, ui.fields([['Account Created', stamp(member.user.createdTimestamp)], ['Joined', stamp(member.joinedTimestamp)], ['Boosting Since', stamp(member.premiumSinceTimestamp)], [`Roles (${roles.length})`, roles.slice(0, 15).map(({ id }) => `<@&${id}>`).join(' ')]])] };
  }
  server({ guild }: GuildMember): CardSpec {
    const { ui } = this.control; const icon = guild.iconURL({ extension: 'png', size: 256 }); const heading = `### ${plain(guild.name, 100)}`;
    return { parts: [icon ? { text: heading, thumbnail: icon, alt: 'Server icon' } : heading, LINE, ui.fields([['Members', guild.memberCount.toLocaleString('en')], ['Owner', `<@${guild.ownerId}>`], ['Created', stamp(guild.createdTimestamp)], ['Channels', String(guild.channels.cache.size)], ['Roles', String(guild.roles.cache.size - 1)], ['Boosts', guild.premiumSubscriptionCount ? String(guild.premiumSubscriptionCount) : undefined], ['Server ID', `\`${guild.id}\``]])] };
  }
}
