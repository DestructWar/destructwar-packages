import { type Control, type RouteContext, type SettingPage, UserError } from '@destructwar/discord-control';
import type { LogTemplate } from '@destructwar/discord-logs';
import { type ButtonSpec, type CardSpec, LINE, type UiMessage, plain } from '@destructwar/discord-ui';
import { AttachmentBuilder, ChannelType, Events, type Guild, type GuildMember, OverwriteType, PermissionFlagsBits as P, RESTJSONErrorCodes as C, type TextChannel, time } from 'discord.js';
import { type Ticket, TicketStore, type TicketType } from './store.js';
import { createTranscript, readTranscript } from './transcript.js';

export const TICKET_TEMPLATES = {
  ticketOpen: { category: 'tickets', icon: 'ticket-add', title: 'Ticket Opened', action: 'Opened a ticket.' },
  ticketClaim: { category: 'tickets', icon: 'raised-hand', title: 'Ticket Claimed', action: 'Takes care of a ticket.' },
  ticketTransfer: { category: 'tickets', icon: 'ticket-move', title: 'Ticket Transferred', action: 'Takes care of a ticket now.' },
  ticketClose: { category: 'tickets', icon: 'lock', title: 'Ticket Closed', action: 'Closed a ticket.' },
  ticketReopen: { category: 'tickets', icon: 'unlock', title: 'Ticket Reopened', action: 'Opened a ticket again.' },
  ticketDelete: { category: 'tickets', icon: 'trash', title: 'Ticket Deleted', action: 'Deleted a closed ticket.' },
  ticketTranscript: { category: 'tickets', icon: 'transcript', title: 'Transcript Opened', action: 'Read a transcript.' },
} as const satisfies Record<string, LogTemplate>;
export const TICKET_ICONS = ['archive', 'bar-chart', 'channel', 'clock', 'close', 'folder', 'hourglass', 'lock', 'message-lines', 'plus', 'raised-hand', 'role', 'star', 'text-cursor', 'ticket', 'ticket-add', 'ticket-move', 'ticket-settings', 'transcript', 'trash', 'unlock', 'user-add', 'user-remove', 'users'] as const;

const SETTINGS: SettingPage = { id: 'tickets', title: 'Ticket Settings', icon: 'ticket-settings', settings: [
  { key: 'tickets.limit', label: 'Open Tickets per Member', icon: 'users', type: 'integer', default: 1, min: 1, max: 10 },
  { key: 'tickets.panel-text', label: 'Panel Text', icon: 'message-lines', type: 'text', default: 'Do you need help? Open a ticket.', max: 500 },
  { key: 'tickets.welcome', label: 'Welcome Text', icon: 'text-cursor', type: 'text', default: 'Describe your question. Our team will answer here.', max: 1000 },
  { key: 'tickets.inactive-hours', label: 'Close after Inactivity', icon: 'hourglass', type: 'integer', default: 72, min: 0, max: 2160, unit: 'h', description: '0 turns it off' },
  { key: 'tickets.delete-hours', label: 'Delete Closed Tickets after', icon: 'trash', type: 'integer', default: 24, min: 0, max: 2160, unit: 'h', description: '0 keeps them until somebody deletes them' },
  { key: 'tickets.transcripts', label: 'Transcripts', icon: 'transcript', type: 'boolean', default: true },
  { key: 'tickets.retention', label: 'Keep Transcripts for', icon: 'archive', type: 'integer', default: 90, min: 1, max: 730, unit: 'days' },
] };
const MEMBER = [P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.AttachFiles, P.EmbedLinks]; const HOUR = 3_600_000;
const length = (ms: number | null) => { if (ms === null) return undefined; const minutes = Math.round(ms / 60_000); return minutes < 60 ? `${minutes} min` : minutes < 2880 ? `${(minutes / 60).toFixed(1)} h` : `${(minutes / 1440).toFixed(1)} days`; };

export interface TicketOptions { /** Channel name. `{number}` and `{member}` are replaced. */ channelName?: string; onError?: (error: unknown) => void }

/** Tickets for every server of a bot, on top of `Control`. Create it before login. */
export class Tickets {
  readonly store: TicketStore;
  private readonly timer: NodeJS.Timeout;
  private readonly stop: (() => void)[] = [];
  constructor(private readonly control: Control, private readonly options: TicketOptions = {}) {
    this.store = new TicketStore(control.database); this.store.discardUnfinished();
    control.settings.define(SETTINGS);
    control.panels.pages.push({ id: 'ticket-types', label: 'Ticket Types', icon: 'folder', open: ({ show, interaction }) => show(this.typesCard(interaction.member)) }, { id: 'ticket-stats', label: 'Ticket Statistics', icon: 'bar-chart', open: ({ show, interaction }) => show(this.statisticsCard(interaction.member)) });
    control.router.on('ticket', {}, (context) => this.action(context)).on('ticket-type', { level: 'owner' }, (context) => this.typeAction(context));
    control.commands.add(
      { name: 'ticketpanel', description: 'Sends the panel that opens tickets.', category: 'Tickets', access: { level: 'owner' }, run: async ({ guild, channel }) => { await channel.send(this.panel(guild)); } },
      { name: 'ticketstats', description: 'Shows ticket statistics.', category: 'Tickets', access: { level: 'staff' }, run: ({ member, reply }) => reply(control.ui.message(this.statisticsCard(member, false))) },
    );
    const { client } = control;
    const touched = (message: { channelId: string; author: { bot: boolean } }) => { if (!message.author.bot) this.store.touch(message.channelId); };
    const removed = (channel: { id: string }) => { const ticket = this.store.byChannel(channel.id); if (ticket) this.store.deleted(ticket.id); };
    client.on(Events.MessageCreate, touched); client.on(Events.ChannelDelete, removed);
    this.stop.push(() => { client.off(Events.MessageCreate, touched); client.off(Events.ChannelDelete, removed); });
    this.timer = setInterval(() => { void this.maintain(); }, 5 * 60_000).unref();
  }
  close(): void { clearInterval(this.timer); for (const task of this.stop.splice(0)) task(); }

  private setting<T extends string | number | boolean>(guild: Guild, name: string): T { return this.control.settings.get(guild.id, `tickets.${name}`) as T; }
  private log(guild: Guild, event: keyof typeof TICKET_TEMPLATES, member: GuildMember, ticket: Ticket): void { this.control.log(guild, event, { person: { id: member.id, username: member.user.username }, fields: [['Ticket', `#${ticket.number}`], ['Type', plain(ticket.type_label, 80)]] }); }
  private id(...args: (string | number)[]): string { return this.control.router.id('ticket', undefined, ...args); }
  private typeOf(ticket: Ticket): TicketType | undefined { return ticket.type_id === null ? undefined : this.store.type(ticket.guild_id, ticket.type_id); }
  /** The support role of the ticket type, or general staff. */
  isStaff(member: GuildMember, ticket: Ticket): boolean { const role = this.typeOf(ticket)?.role_id; return this.control.access.allows(member, { level: 'staff' }) || Boolean(role && member.roles.cache.has(role)); }
  private requireStaff(member: GuildMember, ticket: Ticket): void { if (!this.isStaff(member, ticket)) throw new UserError('Only the support team can do this.'); }

  /** The message members use to open a ticket. */
  panel(guild: Guild): UiMessage {
    const types = this.store.types(guild.id); if (!types.length) throw new UserError('Add a ticket type in the dashboard first.');
    const control = types.length === 1 ? { buttons: [{ id: this.id('open', types[0]!.id), label: types[0]!.label, icon: 'ticket' }] } : { select: { id: this.id('open'), placeholder: 'Open a ticket', options: types.map(({ id, label, description }) => ({ value: String(id), label, ...(description && { description }), icon: 'ticket' })) } };
    return this.control.ui.message({ parts: [plain(this.setting(guild, 'panel-text'), 500), control] });
  }
  /** The message inside a ticket. */
  private card(ticket: Ticket): CardSpec {
    const { ui } = this.control; const guild = this.control.client.guilds.cache.get(ticket.guild_id)!; const button = (action: string, label: string, icon: string, extra: Partial<ButtonSpec> = {}): ButtonSpec => ({ id: this.id(action, ticket.id), label, icon, iconOnly: true, ...extra });
    const facts = ui.fields([['Member', `<@${ticket.owner_id}>`], ['Assigned To', ticket.claimed_by ? `<@${ticket.claimed_by}>` : 'Nobody yet'], ['Rating', ticket.rating === null ? undefined : `${ticket.rating} of 5`]]);
    if (ticket.state === 'open') return { parts: [ui.heading('ticket', `${plain(ticket.type_label, 80)} #${ticket.number}`), LINE, plain(this.setting(guild, 'welcome'), 1000), LINE, facts, { buttons: [button('claim', 'Claim', 'raised-hand', { disabled: ticket.claimed_by !== null }), button('members', 'Members', 'users'), button('transfer', 'Transfer', 'ticket-move'), button('close', 'Close', 'lock')] }] };
    return { parts: [ui.heading('lock', `${plain(ticket.type_label, 80)} #${ticket.number}`), LINE, `Closed ${time(Math.floor((ticket.closed_at ?? 0) / 1000), 'R')}.`, facts, ticket.rating === null && { select: { id: this.id('rate', ticket.id), placeholder: 'Rate the support', options: [5, 4, 3, 2, 1].map((value) => ({ value: String(value), label: `${value} of 5`, icon: 'star' })) } }, { buttons: [button('reopen', 'Reopen', 'unlock'), button('transcript', 'Transcript', 'transcript'), button('delete', 'Delete', 'trash')] }] };
  }
  private async refresh(ticket: Ticket): Promise<void> {
    const channel = this.channel(ticket); if (!channel || !ticket.message_id) return;
    await channel.messages.edit(ticket.message_id, this.control.ui.message(this.card(this.store.get(ticket.id, ticket.guild_id)!)) as never).catch((error: { code?: unknown }) => { if (error.code !== C.UnknownMessage) throw error; });
  }
  private channel(ticket: Ticket): TextChannel | undefined { const channel = this.control.client.guilds.cache.get(ticket.guild_id)?.channels.cache.get(ticket.channel_id ?? ''); return channel?.type === ChannelType.GuildText ? channel : undefined; }

  async open(member: GuildMember, typeId: number): Promise<TextChannel> {
    const { guild } = member; const type = this.store.type(guild.id, typeId); if (!type) throw new UserError('This ticket type no longer exists.');
    const me = guild.members.me!; if (!me.permissions.has([P.ManageChannels, P.ManageRoles])) throw new UserError('The bot needs the permissions Manage Channels and Manage Roles.');
    const roles = [...new Set([type.role_id, ...this.control.settings.get<readonly string[]>(guild.id, 'staff.roles')])].filter((id): id is string => id !== null && guild.roles.cache.has(id));
    const ticket = this.store.reserve(type, member.id, this.setting(guild, 'limit')); if (!ticket) throw new UserError('You already have an open ticket.');
    let channel: TextChannel | undefined; const name = (this.options.channelName ?? 'ticket-{number}').replaceAll('{number}', String(ticket.number).padStart(4, '0')).replaceAll('{member}', member.user.username).toLowerCase().replace(/[^\p{L}\p{N}_-]+/gu, '-').slice(0, 90);
    try {
      const parent = guild.channels.cache.get(type.category_id ?? '');
      channel = await guild.channels.create({ name, type: ChannelType.GuildText, reason: `Ticket #${ticket.number}`, ...(parent?.type === ChannelType.GuildCategory && { parent: parent.id }), permissionOverwrites: [
        { id: guild.id, type: OverwriteType.Role, deny: [P.ViewChannel] }, { id: member.id, type: OverwriteType.Member, allow: MEMBER }, { id: me.id, type: OverwriteType.Member, allow: [...MEMBER, P.ManageChannels] }, ...roles.map((id) => ({ id, type: OverwriteType.Role, allow: MEMBER })),
      ] });
      const message = await channel.send(this.control.ui.message(this.card({ ...ticket, state: 'open' }))); this.store.opened(ticket.id, channel.id, message.id);
      // One separate mention, so the card itself never notifies.
      await channel.send(this.control.ui.message({ parts: [[`<@${member.id}>`, ...(type.role_id && roles.includes(type.role_id) ? [`<@&${type.role_id}>`] : [])].join(' ')] }, { notify: { users: [member.id], roles: type.role_id && roles.includes(type.role_id) ? [type.role_id] : [] } }));
    } catch (error) {
      if (this.store.get(ticket.id, guild.id)?.state === 'creating') { this.store.discard(ticket.id); await channel?.delete('The ticket could not be prepared').catch(() => {}); }
      if ((error as { code?: unknown }).code === C.MaximumNumberOfGuildChannelsReached) throw new UserError('This server has no place for another channel.');
      throw error;
    }
    this.log(guild, 'ticketOpen', member, ticket); return channel;
  }
  private find(member: GuildMember, id: string | undefined, channelId: string | null): Ticket { const ticket = this.store.get(Number(id), member.guild.id); if (!ticket || ticket.state === 'deleted' || ticket.channel_id !== channelId) throw new UserError('This ticket no longer exists.'); return ticket; }

  /** Saves the transcript, then locks the channel for its member. Without a transcript nothing is closed. */
  async closeTicket(ticket: Ticket, by: { id: string; username: string }): Promise<void> {
    const guild = this.control.client.guilds.cache.get(ticket.guild_id)!; const channel = this.channel(ticket);
    if (channel && this.setting<boolean>(guild, 'transcripts')) { const { html, messages } = await createTranscript(channel, `${guild.name} · ${ticket.type_label} #${ticket.number}`); this.store.saveTranscript(ticket.id, html, messages, Date.now() + this.setting<number>(guild, 'retention') * 24 * HOUR); }
    if (!this.store.close(ticket.id, by.id)) throw new UserError('This ticket is closed already.');
    if (channel) await this.allowWriting(channel, false);
    this.control.log(guild, 'ticketClose', { person: by, fields: [['Ticket', `#${ticket.number}`], ['Type', plain(ticket.type_label, 80)], ['Duration', length(Date.now() - ticket.opened_at)]] }); await this.refresh(ticket);
  }
  private async allowWriting(channel: TextChannel, allowed: boolean): Promise<void> {
    // A copy, because every change replaces the entries of the cache. Reading the cache itself would never end.
    const members = [...channel.permissionOverwrites.cache.values()].filter(({ id, type }) => type === OverwriteType.Member && id !== this.control.client.user!.id);
    for (const { id } of members) await channel.permissionOverwrites.edit(id, { SendMessages: allowed }, { type: OverwriteType.Member });
  }
  private async remove(ticket: Ticket): Promise<void> { const channel = this.channel(ticket); await channel?.delete(`Ticket #${ticket.number} deleted`); this.store.deleted(ticket.id); }

  /** Warns and closes inactive tickets, deletes old closed ones and expired transcripts. Runs every five minutes. */
  async maintain(now = Date.now()): Promise<void> {
    this.store.removeExpired();
    for (const guild of this.control.client.guilds.cache.values()) for (const ticket of this.store.living(guild.id)) {
      try {
        if (!this.channel(ticket)) { this.store.deleted(ticket.id); continue; }
        const inactive = this.setting<number>(guild, 'inactive-hours') * HOUR; const keep = this.setting<number>(guild, 'delete-hours') * HOUR;
        if (ticket.state === 'closed') { if (keep && now - ticket.closed_at! > keep) await this.remove(ticket); continue; }
        if (!inactive || now - ticket.active_at < inactive * 0.75) continue;
        if (now - ticket.active_at >= inactive && ticket.warned_at !== null) { const me = this.control.client.user!; await this.closeTicket(ticket, { id: me.id, username: me.username }); } else if (ticket.warned_at === null) {
          this.store.warned(ticket.id); await this.channel(ticket)!.send(this.control.ui.message({ tone: 'amber', parts: [`<@${ticket.owner_id}>, this ticket is closed ${time(Math.floor(Math.max(ticket.active_at + inactive, now + HOUR / 12) / 1000), 'R')} if nobody writes.`] }, { notify: { users: [ticket.owner_id] } }));
        }
      } catch (error) { this.options.onError?.(error); }
    }
  }

  private async action({ interaction, args: [action, id], values, show, secret }: RouteContext): Promise<void> {
    const { member, guild, channelId } = interaction; const { ui, router } = this.control; const done = (text: string) => secret(ui.notice('success', text));
    if (action === 'open') {
      if (!interaction.isMessageComponent()) return; await interaction.deferReply({ flags: 64 }); const channel = await this.open(member, Number(id ?? values[0])); await interaction.editReply(ui.message(ui.notice('success', `Your ticket: <#${channel.id}>`, 'ticket'))); return;
    }
    if (action === 'transcript') {
      const ticket = this.store.get(Number(id), guild.id); if (!ticket) throw new UserError('This ticket no longer exists.'); if (ticket.owner_id !== member.id) this.requireStaff(member, ticket);
      const saved = this.store.transcript(ticket.id); if (!saved) throw new UserError('There is no transcript, or it has expired.'); this.log(guild, 'ticketTranscript', member, ticket);
      await interaction.reply({ files: [new AttachmentBuilder(readTranscript(saved.html), { name: `ticket-${ticket.number}.html` })], flags: 64 }); return;
    }
    const ticket = this.find(member, id, channelId); const isOwner = ticket.owner_id === member.id; const needOpen = () => { if (ticket.state !== 'open') throw new UserError('This ticket is closed.'); };
    switch (action) {
      case 'claim': this.requireStaff(member, ticket); needOpen(); if (!this.store.claim(ticket.id, member.id)) throw new UserError(`<@${ticket.claimed_by}> takes care of this ticket already.`); await show(this.card(this.store.get(ticket.id, guild.id)!)); this.log(guild, 'ticketClaim', member, ticket); return;
      case 'transfer': {
        this.requireStaff(member, ticket); needOpen(); const [target] = values; if (!target) { await secret({ parts: [ui.heading('ticket-move', 'Transfer Ticket'), { users: { id: this.id('transfer', ticket.id), placeholder: 'Choose a member of the team' } }] }); return; }
        const next = await guild.members.fetch(target).catch(() => undefined); if (!next || next.user.bot || !this.isStaff(next, ticket)) throw new UserError('This member is not in the support team.'); if (!this.store.transfer(ticket.id, next.id)) throw new UserError('This member takes care of the ticket already.');
        await done(`<@${next.id}> takes care of this ticket now.`); await this.refresh(ticket); this.log(guild, 'ticketTransfer', next, ticket); return;
      }
      case 'members': this.requireStaff(member, ticket); needOpen(); { const invited = [...this.channel(ticket)!.permissionOverwrites.cache.values()].filter((entry) => entry.type === OverwriteType.Member && ![ticket.owner_id, this.control.client.user!.id].includes(entry.id)); await secret({ parts: [ui.heading('users', 'Members'), invited.map((entry) => `<@${entry.id}>`).join(' ') || 'Nobody was added.', { users: { id: this.id('add', ticket.id), placeholder: 'Add a member' } }, invited.length > 0 && { users: { id: this.id('remove', ticket.id), placeholder: 'Remove a member' } }] }); } return;
      case 'add': case 'remove': {
        this.requireStaff(member, ticket); needOpen(); const target = await guild.members.fetch(values[0] ?? '').catch(() => undefined); const channel = this.channel(ticket)!; if (!target || target.user.bot) throw new UserError('This member cannot be added.'); if (target.id === ticket.owner_id) throw new UserError('The ticket belongs to this member.');
        if (action === 'add') await channel.permissionOverwrites.edit(target.id, { ViewChannel: true, SendMessages: true, ReadMessageHistory: true }, { type: OverwriteType.Member }); else { if (!channel.permissionOverwrites.cache.has(target.id)) throw new UserError('This member was not added.'); await channel.permissionOverwrites.delete(target.id); }
        await done(`<@${target.id}> ${action === 'add' ? 'can see this ticket now' : 'was removed from this ticket'}.`); return;
      }
      case 'close': if (!isOwner) this.requireStaff(member, ticket); needOpen(); await secret(router.confirm(member.id, { title: 'Close Ticket', text: `Ticket #${ticket.number} is locked and its transcript is saved. The team can reopen it.`, label: 'Close', icon: 'lock', cancel: this.id('cancel', ticket.id) }, async (context) => { const current = this.find(context.interaction.member, String(ticket.id), context.interaction.channelId); await context.show(ui.notice('info', 'Closing the ticket.', 'lock')); await this.closeTicket(current, { id: member.id, username: member.user.username }); await context.show(ui.notice('success', 'The ticket is closed.', 'lock')); })); return;
      case 'cancel': await show({ parts: ['Nothing was changed.'] }); return;
      case 'rate': { if (!isOwner) throw new UserError('Only the member who opened the ticket can rate it.'); const rating = Number(values[0]); if (![1, 2, 3, 4, 5].includes(rating) || !this.store.rate(ticket.id, rating)) throw new UserError('This ticket was rated already.'); await show(this.card(this.store.get(ticket.id, guild.id)!)); return; }
      case 'reopen': {
        this.requireStaff(member, ticket); if (!this.store.reopen(ticket.id)) throw new UserError('This ticket is open already.');
        await this.allowWriting(this.channel(ticket)!, true); await show(this.card(this.store.get(ticket.id, guild.id)!)); this.log(guild, 'ticketReopen', member, ticket); return;
      }
      case 'delete': this.requireStaff(member, ticket); if (ticket.state !== 'closed') throw new UserError('Close this ticket first.'); await secret(router.confirm(member.id, { title: 'Delete Ticket', text: `The channel of ticket #${ticket.number} is deleted for good. ${this.store.transcript(ticket.id) ? 'The transcript stays.' : 'There is no transcript.'}`, label: 'Delete', icon: 'trash', cancel: this.id('cancel', ticket.id) }, async (context) => { this.requireStaff(context.interaction.member, ticket); await context.show(ui.notice('info', 'Deleting the ticket.', 'trash')); await this.remove(ticket); this.log(guild, 'ticketDelete', member, ticket); })); return;
      default: throw new UserError('This control is no longer valid.');
    }
  }

  statisticsCard(member: GuildMember, back = true): CardSpec {
    const { ui, router } = this.control; const all = this.store.statistics(member.guild.id); const month = this.store.statistics(member.guild.id, Date.now() - 30 * 24 * HOUR);
    return { parts: [ui.heading('bar-chart', 'Ticket Statistics'), LINE, ui.fields([['Open', String(all.open)], ['Last 30 Days', String(month.opened)], ['All Time', String(all.opened)], ['Rating', all.averageRating === null ? 'None yet' : `${all.averageRating.toFixed(1)} of 5 (${all.ratings})`], ['Claimed after', length(all.averageClaimMs)], ['Closed after', length(all.averageDurationMs)]]), all.staff.length > 0 && LINE, all.staff.map(({ userId, tickets, rating }, index) => `**${index + 1}.** <@${userId}> · ${tickets}${rating === null ? '' : ` · ${rating.toFixed(1)} of 5`}`).join('\n'), back && { buttons: [{ id: router.id('dashboard', member.id, 'home'), label: 'Back', icon: 'chevron-left', iconOnly: true }] }] };
  }
  typesCard(member: GuildMember): CardSpec {
    const { ui, router } = this.control; const id = (...args: (string | number)[]) => router.id('ticket-type', member.id, ...args); const types = this.store.types(member.guild.id);
    return { parts: [ui.heading('folder', `Ticket Types (${types.length})`), LINE, types.map((type) => `**${plain(type.label, 80)}**\n-# ${type.role_id ? `<@&${type.role_id}>` : 'Staff roles'} · ${type.category_id ? `<#${type.category_id}>` : 'No category'}`).join('\n') || 'Add the first type, such as Support.', LINE, types.length > 0 && { select: { id: id('open'), placeholder: 'Change a type', options: types.map((type) => ({ value: String(type.id), label: type.label, icon: 'ticket' })) } }, { buttons: [{ id: router.id('dashboard', member.id, 'home'), label: 'Back', icon: 'chevron-left', iconOnly: true }, { id: id('add'), label: 'Add Type', icon: 'plus' }] }] };
  }
  private typeCard(member: GuildMember, type: TicketType): CardSpec {
    const { ui, router } = this.control; const { guild } = member; const id = (...args: (string | number)[]) => router.id('ticket-type', member.id, ...args);
    return { parts: [ui.heading('ticket', plain(type.label, 80)), plain(type.description || 'No description.', 100), LINE, { roles: { id: id('role', type.id), placeholder: 'Support role', min: 0, selected: type.role_id && guild.roles.cache.has(type.role_id) ? [type.role_id] : [] } }, { channels: { id: id('category', type.id), placeholder: 'Category for its channels', min: 0, types: [ChannelType.GuildCategory], selected: type.category_id && guild.channels.cache.has(type.category_id) ? [type.category_id] : [] } }, { buttons: [{ id: id('list'), label: 'Back', icon: 'chevron-left', iconOnly: true }, { id: id('describe', type.id), label: 'Description', icon: 'text-cursor' }, { id: id('remove', type.id), label: 'Remove', icon: 'trash' }] }] };
  }
  private async typeAction({ interaction, args: [action, id], values, show, ask, field }: RouteContext): Promise<void> {
    const { member, guild } = interaction; const { router } = this.control; const route = (...args: (string | number)[]) => router.id('ticket-type', member.id, ...args);
    if (action === 'list') { await show(this.typesCard(member)); return; }
    if (action === 'add') { if (!interaction.isModalSubmit()) { await ask(route('add'), 'Add Ticket Type', 'Name', { max: 80 }); return; } const created = field() && this.store.addType(guild.id, field()); if (!created) throw new UserError('This name is taken, or there are 25 types already.'); await show(this.typeCard(member, this.store.type(guild.id, created)!)); return; }
    const type = this.store.type(guild.id, Number(id ?? values[0])); if (!type) throw new UserError('This ticket type no longer exists.');
    switch (action) {
      case 'open': break;
      case 'role': this.store.changeType(guild.id, type.id, 'role_id', values[0] ?? null); break;
      case 'category': this.store.changeType(guild.id, type.id, 'category_id', values[0] ?? null); break;
      case 'describe': if (!interaction.isModalSubmit()) { await ask(route('describe', type.id), 'Description', 'Shown in the menu', { value: type.description, max: 100, optional: true }); return; } this.store.changeType(guild.id, type.id, 'description', field()); break;
      case 'remove': await show(router.confirm(member.id, { title: 'Remove Ticket Type', text: `Members cannot open "${plain(type.label, 80)}" tickets any more. Existing tickets stay.`, label: 'Remove', icon: 'trash', cancel: route('list') }, async (context) => { this.store.removeType(guild.id, type.id); await context.show(this.typesCard(member)); })); return;
      default: throw new UserError('This control is no longer valid.');
    }
    await show(this.typeCard(member, this.store.type(guild.id, type.id)!));
  }
}
