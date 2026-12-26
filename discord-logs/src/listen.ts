import { type Person, plain } from '@destructwar/discord-ui';
import { AuditLogEvent as A, type Client, type ClientEvents, Events, GatewayIntentBits, type Guild, type GuildAuditLogsEntry } from 'discord.js';
import { Attribution } from './attribution.js';
import type { LogEngine } from './engine.js';

export interface ListenOptions {
  /** Shows deleted and edited text. Off by default, because it stores private messages in another place. Needs the Message Content intent. */
  content?: boolean;
  /** Skips an event, for example in a private channel. */
  ignore?: (event: { guildId: string; channelId?: string; userId?: string }) => boolean;
  attribution?: Attribution;
  onError?: (error: unknown) => void;
}
/** Intents the client needs for every built-in log. */
export const INTENTS = [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers, GatewayIntentBits.GuildModeration, GatewayIntentBits.GuildMessages, GatewayIntentBits.GuildVoiceStates] as const;

const person = (user: { id: string; username?: string | null } | null | undefined): Person | undefined => (user ? { id: user.id, username: user.username ?? user.id } : undefined);

/**
 * Logs what happens in the servers of a bot. Actions of moderators come from the audit log, so they are certain.
 * Returns a function that stops listening.
 */
export function logGuildEvents(client: Client, engine: LogEngine, { content = false, ignore = () => false, attribution = new Attribution(), onError = () => {} }: ListenOptions = {}): () => void {
  const stop: (() => void)[] = [];
  const on = <E extends keyof ClientEvents>(event: E, listener: (...args: ClientEvents[E]) => unknown): void => {
    const safe = async (...args: ClientEvents[E]) => { try { await listener(...args); } catch (error) { onError(error); } };
    client.on(event, safe);
    stop.push(() => { client.off(event, safe); });
  };
  const isLogChannel = (guild: Guild, channelId: string) => Object.values(engine.templates).some(({ category }) => engine.destination(guild, category)?.id === channelId);
  const user = async (id: string | null | undefined) => (id ? person(await client.users.fetch(id).catch(() => ({ id }))) : undefined);

  const audited = async (entry: GuildAuditLogsEntry, guild: Guild): Promise<void> => {
    const change = (key: string) => entry.changes.find((item) => item.key === key) as { old?: unknown; new?: unknown } | undefined;
    const target = () => user(entry.targetId); const key = entry.id; const fields: [string, string | undefined][] = [['Reason', entry.reason ? plain(entry.reason, 300) : undefined]];
    if (entry.targetId && ignore({ guildId: guild.id, userId: entry.targetId })) return;
    /** Changes of the server show who made them. */
    const actor = async (event: Parameters<typeof engine.send>[1], name: string) => { const by = await user(entry.executorId); engine.send(guild, event, { key, person: by, unconfirmed: !by, fields: [['Name', name], ...fields] }); };
    const named = () => { const name = change('name'); return plain(String(name?.new ?? name?.old ?? (entry.target as { name?: string } | null)?.name ?? entry.targetId), 100); };
    switch (entry.action) {
      case A.MemberKick: engine.send(guild, 'memberKick', { key, person: await target(), fields }); break;
      case A.MemberBanAdd: engine.send(guild, 'memberBan', { key, person: await target(), fields }); break;
      case A.MemberBanRemove: engine.send(guild, 'memberUnban', { key, person: await target(), fields }); break;
      case A.MemberUpdate: {
        const timeout = change('communication_disabled_until'); const nick = change('nick');
        if (timeout) { const until = timeout.new ? Date.parse(String(timeout.new)) : 0; const active = until > Date.now(); engine.send(guild, active ? 'memberTimeout' : 'memberTimeoutEnd', { key, person: await target(), fields: [['Until', active ? `<t:${Math.floor(until / 1000)}:f>` : undefined], ...fields] }); }
        if (nick) engine.send(guild, 'nickname', { key, person: await target(), fields: [['Before', nick.old ? plain(String(nick.old), 32) : undefined], ['After', nick.new ? plain(String(nick.new), 32) : undefined]] });
        break;
      }
      case A.MemberRoleUpdate: { const list = (name: string) => ((change(name)?.new ?? []) as { id: string }[]).map(({ id }) => `<@&${id}>`).join(' '); engine.send(guild, 'rolesChanged', { key, person: await target(), fields: [['Added', list('$add')], ['Removed', list('$remove')]] }); break; }
      case A.ChannelCreate: await actor('channelCreate', named()); break;
      case A.ChannelDelete: await actor('channelDelete', named()); break;
      case A.ChannelUpdate: await actor('channelUpdate', `<#${entry.targetId}>`); break;
      case A.RoleCreate: await actor('roleCreate', named()); break;
      case A.RoleDelete: await actor('roleDelete', named()); break;
      case A.RoleUpdate: await actor('roleUpdate', `<@&${entry.targetId}>`); break;
      default:
    }
  };
  on(Events.GuildAuditLogEntryCreate, async (entry, guild) => { attribution.record(guild.id, entry); await audited(entry, guild); });

  on(Events.GuildMemberAdd, (member) => { if (!ignore({ guildId: member.guild.id, userId: member.id })) engine.send(member.guild, 'memberJoin', { person: person(member.user), fields: [['Account Created', `<t:${Math.floor(member.user.createdTimestamp / 1000)}:R>`]] }); });
  on(Events.GuildMemberRemove, (member) => { if (!ignore({ guildId: member.guild.id, userId: member.id })) engine.send(member.guild, 'memberLeave', { person: person(member.user) }); });

  on(Events.MessageDelete, async (message) => {
    const { guild, author, channelId } = message;
    if (!guild || author?.bot || isLogChannel(guild, channelId) || ignore({ guildId: guild.id, channelId, ...(author && { userId: author.id }) })) return;
    const by = author ? await user(await attribution.find(Attribution.key(guild.id, A.MessageDelete, author.id, channelId))) : undefined;
    // The author may have deleted it, or a moderator. Discord names only moderators, and not every time.
    engine.send(guild, 'messageDelete', { key: message.id, person: by ?? person(author), action: by ? 'Deleted a message of a member.' : author ? 'A message of this member was deleted.' : undefined, unconfirmed: !by, fields: [['Channel', `<#${channelId}>`]], text: content ? message.content ?? undefined : undefined });
  });
  on(Events.MessageBulkDelete, async (messages, channel) => {
    if (isLogChannel(channel.guild, channel.id) || ignore({ guildId: channel.guild.id, channelId: channel.id })) return;
    const by = await user(await attribution.find(Attribution.key(channel.guild.id, A.MessageBulkDelete, channel.id)));
    engine.send(channel.guild, 'messageBulkDelete', { person: by, unconfirmed: !by, fields: [['Channel', `<#${channel.id}>`], ['Messages', String(messages.size)]] });
  });
  on(Events.MessageUpdate, (before, after) => {
    const { guild, author } = after;
    if (!guild || !author || author.bot || before.partial || before.content === after.content || isLogChannel(guild, after.channelId) || ignore({ guildId: guild.id, channelId: after.channelId, userId: author.id })) return;
    engine.send(guild, 'messageEdit', { person: person(author), fields: [['Channel', `<#${after.channelId}>`], ['Message', `[Open](${after.url})`]], text: content ? `${before.content}\n↓\n${after.content ?? ''}` : undefined });
  });
  on(Events.VoiceStateUpdate, (before, after) => {
    const from = before.channelId; const to = after.channelId; const member = after.member ?? before.member;
    if (from === to || !member || member.user.bot || ignore({ guildId: after.guild.id, userId: member.id, channelId: (to ?? from)! })) return;
    engine.send(after.guild, !from ? 'voiceJoin' : !to ? 'voiceLeave' : 'voiceMove', { person: person(member.user), fields: [['From', from && to ? `<#${from}>` : undefined], [from && to ? 'To' : 'Channel', `<#${to ?? from}>`]] });
  });
  return () => { for (const task of stop.splice(0)) task(); };
}
