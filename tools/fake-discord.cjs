'use strict';
// A small Discord server in memory. discord.js itself is real: requests and gateway packets take their usual path.
// It proves the bot's logic and payloads. It does not prove behaviour of the live service.
const { setTimeout: sleep } = require('node:timers/promises');
const { AuditLogEvent, PermissionFlagsBits, PermissionsBitField, SnowflakeUtil } = require('discord.js');
const { validateComponentsV2 } = require('@destructwar/discord-ui');

const V2 = 1 << 15;
let counter = 0;
const snowflake = (age = 0) => String(SnowflakeUtil.generate({ timestamp: Date.now() - age, increment: BigInt(counter++ % 4096), workerId: BigInt(Math.floor(counter / 4096) % 32), processId: 1n }));
const bits = (...names) => PermissionsBitField.resolve(names).toString();
const json = (value) => JSON.parse(JSON.stringify(value));

class FakeDiscord {
  constructor() {
    this.users = new Map(); this.guilds = new Map(); this.channels = new Map(); this.emojis = [];
    this.requests = []; this.responses = []; this.problems = []; this.failures = []; this.pending = 0; this.busy = new Set();
    this.bot = this.user({ username: 'system', bot: true });
    this.applicationId = this.bot.id;
    this.applicationOwner = this.user({ username: 'owner' });
  }
  user({ id = snowflake(400 * 86_400_000), username = `user${this.users.size}`, bot = false, banner = null } = {}) {
    const user = { id, username, discriminator: '0', global_name: null, avatar: null, bot, banner, accent_color: null };
    this.users.set(id, user);
    return user;
  }
  guild({ name = 'Test Server', owner = this.applicationOwner, id = snowflake(300 * 86_400_000) } = {}) {
    const guild = { id, name, owner_id: owner.id, roles: new Map(), channels: new Map(), members: new Map(), bans: new Map(), invites: new Map(), webhooks: new Map(), voice: new Map() };
    this.guilds.set(id, guild);
    guild.roles.set(id, { id, name: '@everyone', color: 0, colors: { primary_color: 0, secondary_color: null, tertiary_color: null }, hoist: false, position: 0, permissions: bits('ViewChannel', 'SendMessages', 'ReadMessageHistory', 'Connect', 'Speak', 'CreateInstantInvite'), managed: false, mentionable: false, flags: 0 });
    this.member(guild, owner);
    return guild;
  }
  role(guild, name, position, ...permissions) {
    const role = { id: snowflake(), name, color: 0, colors: { primary_color: 0, secondary_color: null, tertiary_color: null }, hoist: false, position, permissions: bits(...permissions), managed: false, mentionable: false, flags: 0 };
    guild.roles.set(role.id, role);
    return role;
  }
  channel(guild, name, type = 0, overwrites = [], id = snowflake()) {
    const channel = { id, guild_id: guild.id, name, type, position: guild.channels.size, permission_overwrites: overwrites, parent_id: null, topic: null, nsfw: false, ...(type === 2 && { bitrate: 64_000, user_limit: 0, rtc_region: null }), messages: [] };
    guild.channels.set(channel.id, channel); this.channels.set(channel.id, channel);
    return channel;
  }
  privateChannel(guild, name) { return this.channel(guild, name, 0, [{ id: guild.id, type: 0, allow: '0', deny: bits('ViewChannel') }, { id: this.bot.id, type: 1, allow: bits('ViewChannel', 'SendMessages'), deny: '0' }]); }
  member(guild, user, roles = []) {
    const member = { user, nick: null, avatar: null, roles: roles.map(({ id }) => id), joined_at: new Date(Date.now() - 86_400_000).toISOString(), premium_since: null, deaf: false, mute: false, flags: 0, pending: false, communication_disabled_until: null };
    guild.members.set(user.id, member);
    return member;
  }

  /** Gives the real client an in-memory network and gateway. */
  connect(client) {
    this.client = client;
    client.rest.options.makeRequest = (url, init) => this.request(url, init);
    // discord.js waits after 50 requests in a second. Tests send more, and nothing here has a limit.
    client.rest.options.globalRequestsPerSecond = Infinity; client.rest.globalRemaining = Infinity;
    client.rest.setToken('test-token'); client.token = 'test-token';
    this.shard = { id: 0, ping: 10, status: 0, send() {}, checkReady() {} };
    client.ws.shards.set(0, this.shard);
    client.ws.destroy = () => {};
    client.ws.broadcast = () => {};
    this.dispatch('READY', { user: this.bot, guilds: [], application: { id: this.applicationId, flags: 0 }, session_id: 'x', resume_gateway_url: 'wss://localhost' });
    client.ws.status = 0;
    for (const guild of this.guilds.values()) this.dispatch('GUILD_CREATE', this.guildData(guild));
  }
  guildData(guild) {
    return { id: guild.id, name: guild.name, icon: null, owner_id: guild.owner_id, afk_timeout: 0, verification_level: 0, default_message_notifications: 0, explicit_content_filter: 0, features: [], mfa_level: 0, system_channel_id: null, system_channel_flags: 0, rules_channel_id: null, premium_tier: 0, preferred_locale: 'en-US', nsfw_level: 0, member_count: guild.members.size, large: false, joined_at: new Date().toISOString(),
      roles: [...guild.roles.values()], channels: [...guild.channels.values()].map((channel) => this.channelData(channel)), members: [...guild.members.values()], voice_states: [...guild.voice].map(([id, channelId]) => this.voiceState(guild, id, channelId)), presences: [], threads: [], stage_instances: [], guild_scheduled_events: [], emojis: [], stickers: [], soundboard_sounds: [] };
  }
  channelData({ messages, ...channel }) { return channel; }
  dispatch(t, d) { this.client.ws.handlePacket({ op: 0, t, s: 1, d: json(d) }, this.shard); }
  audit(guild, action, executorId, targetId, { changes = [], options, reason } = {}) {
    this.dispatch('GUILD_AUDIT_LOG_ENTRY_CREATE', { id: snowflake(), guild_id: guild.id, user_id: executorId, target_id: targetId, action_type: action, changes, ...(options && { options }), ...(reason && { reason }) });
  }

  /** Makes matching requests fail. `times` limits how often. */
  fail(method, pattern, { status = 500, code = 0, times = Infinity } = {}) { this.failures.push({ method, pattern, status, code, times }); }
  async request(url, init) {
    const { pathname, searchParams } = new URL(url); const path = decodeURIComponent(pathname.replace(/^\/api\/v\d+/, '')); const { method } = init;
    this.pending += 1;
    try {
      await sleep(0);
      let body; const files = [];
      if (init.body instanceof FormData) { for (const [key, value] of init.body) if (key === 'payload_json') body = JSON.parse(value); else files.push({ key, name: value.name, data: Buffer.from(await value.arrayBuffer()) }); } else if (init.body) body = JSON.parse(init.body);
      this.requests.push({ method, path, body, files, reason: init.headers['X-Audit-Log-Reason'] && decodeURIComponent(init.headers['X-Audit-Log-Reason']) });
      const failure = this.failures.find((entry) => entry.method === method && entry.pattern.test(path) && entry.times > 0);
      if (failure) { failure.times -= 1; return Response.json({ message: 'Failed on purpose', code: failure.code }, { status: failure.status }); }
      const result = this.route(method, path, body, files, searchParams);
      if (result === undefined) throw new Error(`No fake route for ${method} ${path}`);
      if (result?.httpStatus) return Response.json({ message: result.message ?? 'Unknown', code: result.code }, { status: result.httpStatus });
      return result === null ? new Response(null, { status: 204 }) : Response.json(result);
    } finally { this.pending -= 1; }
  }
  check(payload, where) {
    if (payload.embeds?.length) this.problems.push(`${where}: legacy embed`);
    if (!payload.components) return;
    if (!(payload.flags & V2)) this.problems.push(`${where}: the V2 flag is missing`);
    if (payload.content) this.problems.push(`${where}: content beside V2 components`);
    const { issues } = validateComponentsV2(payload.components);
    for (const issue of issues) this.problems.push(`${where}: ${issue.path} ${issue.message}`);
  }
  store(channelId, payload, files, author = this.bot) {
    const channel = this.channels.get(channelId);
    const message = { id: snowflake(), channel_id: channelId, author, content: payload.content ?? '', timestamp: new Date().toISOString(), edited_timestamp: null, tts: false, mention_everyone: false, mentions: [], mention_roles: [], attachments: [], embeds: [], pinned: false, type: 0, flags: payload.flags ?? 0, components: payload.components ?? [], allowed_mentions: payload.allowed_mentions, files };
    channel?.messages.unshift(message);
    return message;
  }

  route(method, path, body, files, query) {
    const is = (verb, pattern) => (method === verb ? pattern.exec(path)?.slice(1) : undefined);
    let m;
    if (is('GET', /^\/applications\/@me$/)) return { id: this.applicationId, name: 'system', icon: null, description: '', bot_public: false, bot_require_code_grant: false, verify_key: '', flags: 0, owner: this.applicationOwner };
    if (is('GET', /^\/applications\/\d+\/emojis$/)) return { items: this.emojis };
    if (is('POST', /^\/applications\/\d+\/emojis$/)) { const emoji = { id: snowflake(), name: body.name, animated: false, roles: [], require_colons: true, managed: false, available: true, user: this.bot }; this.emojis.push(emoji); return emoji; }
    if ((m = is('GET', /^\/users\/(\d+)$/))) return this.users.get(m[0]) ?? { httpStatus: 404, code: 10013 };
    if (is('POST', /^\/users\/@me\/channels$/)) { const channel = { id: snowflake(), type: 1, recipients: [this.users.get(body.recipient_id)], last_message_id: null, messages: [] }; this.channels.set(channel.id, channel); return this.channelData(channel); }

    if ((m = is('POST', /^\/channels\/(\d+)\/messages$/))) { this.check(body, `message in ${this.channels.get(m[0])?.name}`); return this.store(m[0], body, files); }
    if ((m = is('GET', /^\/channels\/(\d+)\/messages$/))) { const { messages } = this.channels.get(m[0]); const before = query.get('before'); return messages.filter((message) => !before || BigInt(message.id) < BigInt(before)).slice(0, Number(query.get('limit') ?? 50)); }
    if ((m = is('GET', /^\/channels\/(\d+)\/messages\/(\d+)$/))) return this.channels.get(m[0]).messages.find(({ id }) => id === m[1]) ?? { httpStatus: 404, code: 10008 };
    if ((m = is('PATCH', /^\/channels\/(\d+)\/messages\/(\d+)$/))) { this.check(body, 'edited message'); const message = this.channels.get(m[0]).messages.find(({ id }) => id === m[1]); if (!message) return { httpStatus: 404, code: 10008 }; return Object.assign(message, body); }
    if ((m = is('POST', /^\/channels\/(\d+)\/messages\/bulk-delete$/))) { const channel = this.channels.get(m[0]); channel.messages = channel.messages.filter(({ id }) => !body.messages.includes(id)); this.dispatch('MESSAGE_DELETE_BULK', { ids: body.messages, channel_id: channel.id, guild_id: channel.guild_id }); return null; }
    if ((m = is('DELETE', /^\/channels\/(\d+)\/messages\/(\d+)$/))) { const channel = this.channels.get(m[0]); if (!channel?.messages.some(({ id }) => id === m[1])) return { httpStatus: 404, code: 10008 }; channel.messages = channel.messages.filter(({ id }) => id !== m[1]); this.dispatch('MESSAGE_DELETE', { id: m[1], channel_id: channel.id, guild_id: channel.guild_id }); return null; }
    if ((m = is('PUT', /^\/channels\/(\d+)\/permissions\/(\d+)$/))) { const channel = this.channels.get(m[0]); channel.permission_overwrites = [...channel.permission_overwrites.filter(({ id }) => id !== m[1]), { id: m[1], type: body.type, allow: String(body.allow ?? 0), deny: String(body.deny ?? 0) }]; this.dispatch('CHANNEL_UPDATE', this.channelData(channel)); return null; }
    if ((m = is('DELETE', /^\/channels\/(\d+)\/permissions\/(\d+)$/))) { const channel = this.channels.get(m[0]); channel.permission_overwrites = channel.permission_overwrites.filter(({ id }) => id !== m[1]); this.dispatch('CHANNEL_UPDATE', this.channelData(channel)); return null; }
    if ((m = is('POST', /^\/channels\/(\d+)\/invites$/))) return { code: 'testcode', channel: { id: m[0], name: 'x', type: 0 }, uses: 0, max_age: body.max_age, max_uses: 0, temporary: false, created_at: new Date().toISOString() };
    if ((m = is('DELETE', /^\/channels\/(\d+)$/))) { const channel = this.channels.get(m[0]); if (!channel) return { httpStatus: 404, code: 10003 }; this.channels.delete(m[0]); this.guilds.get(channel.guild_id).channels.delete(m[0]); this.dispatch('CHANNEL_DELETE', this.channelData(channel)); return this.channelData(channel); }
    if ((m = is('POST', /^\/guilds\/(\d+)\/channels$/))) { const channel = this.channel(this.guilds.get(m[0]), body.name, body.type, (body.permission_overwrites ?? []).map((entry) => ({ ...entry, allow: String(entry.allow ?? 0), deny: String(entry.deny ?? 0) }))); channel.parent_id = body.parent_id ?? null; this.dispatch('CHANNEL_CREATE', this.channelData(channel)); return this.channelData(channel); }

    if ((m = is('GET', /^\/guilds\/(\d+)\/invites$/))) return [...this.guilds.get(m[0]).invites.values()].map((invite) => ({ ...invite, max_age: 0, max_uses: 0, temporary: false, created_at: new Date().toISOString(), guild: { id: m[0], name: 'x' }, channel: { id: '1', name: 'x', type: 0 } }));
    if ((m = is('GET', /^\/guilds\/(\d+)\/bans$/))) { const after = query.get('after'); return [...this.guilds.get(m[0]).bans.values()].filter(({ user }) => !after || BigInt(user.id) > BigInt(after)).slice(0, Number(query.get('limit') ?? 1000)); }
    if ((m = is('PUT', /^\/guilds\/(\d+)\/bans\/(\d+)$/))) { const guild = this.guilds.get(m[0]); guild.bans.set(m[1], { user: this.users.get(m[1]) ?? this.user({ id: m[1] }), reason: null }); this.leave(guild, m[1]); return null; }
    if ((m = is('DELETE', /^\/guilds\/(\d+)\/bans\/(\d+)$/))) return this.guilds.get(m[0]).bans.delete(m[1]) ? null : { httpStatus: 404, code: 10026 };
    if ((m = is('GET', /^\/guilds\/(\d+)\/members\/(\d+)$/))) return this.guilds.get(m[0]).members.get(m[1]) ?? { httpStatus: 404, code: this.users.has(m[1]) ? 10007 : 10013 };
    if ((m = is('PATCH', /^\/guilds\/(\d+)\/members\/(\d+)$/))) {
      const guild = this.guilds.get(m[0]); const member = guild.members.get(m[1]); if (!member) return { httpStatus: 404, code: 10007 };
      const { channel_id: channelId, ...changes } = body;
      if (('mute' in changes || channelId !== undefined) && !guild.voice.has(m[1])) return { httpStatus: 400, code: 40032 };
      if (changes.roles) changes.roles = changes.roles.filter((id) => id !== guild.id);
      Object.assign(member, changes);
      this.dispatch('GUILD_MEMBER_UPDATE', { ...member, guild_id: guild.id });
      if (channelId !== undefined || 'mute' in changes) this.voice(guild, member.user, channelId ?? guild.voice.get(m[1]));
      return member;
    }
    if ((m = is('DELETE', /^\/guilds\/(\d+)\/members\/(\d+)$/))) { const guild = this.guilds.get(m[0]); if (!guild.members.has(m[1])) return { httpStatus: 404, code: 10007 }; this.leave(guild, m[1]); return null; }
    if ((m = is('PUT', /^\/guilds\/(\d+)\/members\/(\d+)\/roles\/(\d+)$/))) { const guild = this.guilds.get(m[0]); const member = guild.members.get(m[1]); member.roles = [...new Set([...member.roles, m[2]])]; this.dispatch('GUILD_MEMBER_UPDATE', { ...member, guild_id: guild.id }); return null; }
    if ((m = is('DELETE', /^\/guilds\/(\d+)\/members\/(\d+)\/roles\/(\d+)$/))) { const guild = this.guilds.get(m[0]); const member = guild.members.get(m[1]); member.roles = member.roles.filter((id) => id !== m[2]); this.dispatch('GUILD_MEMBER_UPDATE', { ...member, guild_id: guild.id }); return null; }
    if ((m = is('POST', /^\/guilds\/(\d+)\/roles$/))) { const guild = this.guilds.get(m[0]); const role = this.role(guild, body.name, 1); role.permissions = String(body.permissions ?? 0); this.dispatch('GUILD_ROLE_CREATE', { guild_id: guild.id, role }); return role; }
    if ((m = is('PATCH', /^\/guilds\/(\d+)\/roles\/(\d+)$/))) { const role = this.guilds.get(m[0]).roles.get(m[1]); Object.assign(role, body, body.permissions !== undefined && { permissions: String(body.permissions) }); this.dispatch('GUILD_ROLE_UPDATE', { guild_id: m[0], role }); return role; }
    if ((m = is('DELETE', /^\/guilds\/(\d+)\/roles\/(\d+)$/))) { this.guilds.get(m[0]).roles.delete(m[1]); this.dispatch('GUILD_ROLE_DELETE', { guild_id: m[0], role_id: m[1] }); return null; }
    if (is('DELETE', /^\/webhooks\/(\d+)$/)) return null;

    if ((m = is('POST', /^\/interactions\/(\d+)\/[^/]+\/callback$/))) { if (body.data?.components && body.type !== 9) this.check(body.data, 'interaction answer'); const interaction = this.interactions.get(m[0]); interaction.answers.push({ type: body.type, ...body.data, files }); if (body.type === 4) interaction.reply = Object.assign(this.store('0', body.data, files), { channel_id: interaction.message.channel_id }); if (body.type === 7 && interaction.message) Object.assign(interaction.message, body.data, { flags: (body.data.flags ?? 0) | (interaction.message.flags & 64) }); return null; }
    if ((m = is('PATCH', /^\/webhooks\/\d+\/([^/]+)\/messages\/@original$/))) { this.check(body, 'edited answer'); const interaction = this.interactions.get(m[0].slice(6)); interaction.answers.push({ type: 'edit', ...body, files }); const own = [4, 5].includes(interaction.answers[0].type); if (interaction.message && !own) Object.assign(interaction.message, body, { flags: (body.flags ?? 0) | (interaction.message.flags & 64) }); return own || !interaction.message ? this.store('0', body, files) : interaction.message; }
    if ((m = is('DELETE', /^\/webhooks\/\d+\/([^/]+)\/messages\/@original$/))) { const { message } = this.interactions.get(m[0].slice(6)); const channel = this.channels.get(message.channel_id); if (channel) channel.messages = channel.messages.filter(({ id }) => id !== message.id); return null; }
    if ((m = is('POST', /^\/webhooks\/\d+\/([^/]+)$/))) { this.check(body, 'follow-up'); this.interactions.get(m[0].slice(6)).answers.push({ type: 'follow-up', ...body, files }); return this.store('0', body, files); }
    return undefined;
  }
  leave(guild, userId) { const member = guild.members.get(userId); if (!member) return; guild.members.delete(userId); guild.voice.delete(userId); this.dispatch('GUILD_MEMBER_REMOVE', { guild_id: guild.id, user: member.user }); }
  join(guild, user, roles = []) { const member = this.member(guild, user, roles); member.joined_at = new Date().toISOString(); this.dispatch('GUILD_MEMBER_ADD', { ...member, guild_id: guild.id }); return member; }
  voiceState(guild, userId, channelId) { const member = guild.members.get(userId); return { guild_id: guild.id, channel_id: channelId ?? null, user_id: userId, member, session_id: 's', deaf: false, mute: member.mute, self_deaf: false, self_mute: false, self_video: false, suppress: false, request_to_speak_timestamp: null }; }
  /** Everybody who is signed in hears about it: the main bot and the music bots. */
  voice(guild, user, channelId) { if (channelId) guild.voice.set(user.id, channelId); else guild.voice.delete(user.id); for (const fake of this.peers) fake.dispatch('VOICE_STATE_UPDATE', this.voiceState(guild, user.id, channelId)); }
  peers = [this];
  /** Another bot in the same servers. */
  peer(bot) { const fake = new FakeDiscord(); Object.assign(fake, { users: this.users, guilds: this.guilds, channels: this.channels, bot, applicationId: bot.id, applicationOwner: this.applicationOwner, problems: this.problems, peers: this.peers }); this.peers.push(fake); return fake; }

  // What members do.
  interactions = new Map();
  async say(channel, user, content, { attachments = [], reference, id = snowflake() } = {}) {
    const guild = this.guilds.get(channel.guild_id); const message = { ...this.store(channel.id, { content }, [], user), id, attachments, ...(reference && { type: 19, message_reference: { message_id: reference.id, channel_id: channel.id, guild_id: guild.id } }) };
    channel.messages[0] = message;
    const { user: _, ...member } = guild.members.get(user.id);
    this.dispatch('MESSAGE_CREATE', { ...message, guild_id: guild.id, member });
    await this.settle();
    return channel.messages.find((entry) => entry.author.id === this.bot.id && BigInt(entry.id) > BigInt(id));
  }
  async interact(user, message, data, type = 3) {
    const id = snowflake(); const channel = this.channels.get(message.channel_id); const guild = this.guilds.get(channel.guild_id);
    const member = guild?.members.get(user.id);
    const permissions = this.client.guilds.cache.get(guild?.id)?.members.cache.get(user.id)?.permissions.bitfield.toString() ?? '0';
    const record = { id, message, answers: [], ephemeral: Boolean(message.flags & 64) };
    this.interactions.set(id, record);
    const { allowed_mentions: _a, files: _f, ...plainMessage } = message;
    this.dispatch('INTERACTION_CREATE', { id, application_id: this.applicationId, type, token: `token-${id}`, version: 1, ...(guild ? { guild_id: guild.id, member: { ...member, permissions }, guild_locale: 'en-US', context: 0 } : { user, context: 1 }), channel_id: channel.id, channel: this.channelData(channel), message: plainMessage, locale: 'ar', entitlements: [], authorizing_integration_owners: {}, attachment_size_limit: 10_000_000, data });
    await this.settle();
    record.answer = record.answers.at(-1);
    return record;
  }
  controls(message) { const found = []; const visit = (node) => { if (Array.isArray(node)) node.forEach(visit); else if (node && typeof node === 'object') { if (node.custom_id) found.push(node); visit(node.components); visit(node.accessory); } }; visit(message.components); return found; }
  /** Finds a control by a part of its ID. */
  control(message, part) { const control = this.controls(message).find((entry) => entry.custom_id.includes(part)); if (!control) throw new Error(`No control "${part}" in ${JSON.stringify(this.controls(message).map((entry) => entry.custom_id))}`); return control; }
  click(user, message, part) { return this.interact(user, message, { custom_id: this.control(message, part).custom_id, component_type: 2 }); }
  select(user, message, part, ...values) {
    const control = this.control(message, part); const guild = this.guilds.get(this.channels.get(message.channel_id).guild_id); const resolved = {};
    if (control.type === 5) resolved.users = Object.fromEntries(values.map((id) => [id, this.users.get(id)]));
    if (control.type === 6) resolved.roles = Object.fromEntries(values.map((id) => [id, guild.roles.get(id)]));
    if (control.type === 8) resolved.channels = Object.fromEntries(values.map((id) => [id, { ...this.channelData(guild.channels.get(id)), permissions: '0' }]));
    return this.interact(user, message, { custom_id: control.custom_id, component_type: control.type, values, ...(control.type !== 3 && { resolved }) });
  }
  submit(user, message, modal, values) { return this.interact(user, message, { custom_id: modal.custom_id, components: Object.entries(values).map(([id, value], index) => ({ type: 18, id: index + 1, component: { type: 4, id: index + 10, custom_id: id, value: String(value) } })) }, 5); }

  /** Waits until handlers, requests and log queues have finished. */
  async settle() {
    for (let quiet = 0; quiet < 3;) {
      await Promise.allSettled([...this.busy]);
      await this.app?.logs?.flush(); await this.app?.music?.flush();
      await sleep(1);
      quiet = this.pending || this.busy.size ? 0 : quiet + 1;
    }
  }
  /** Follows the handlers of the bot, so `settle` can wait for them. */
  follow(app) {
    this.app = app;
    for (const [object, name] of [[app.router, 'message'], [app.router, 'interaction']]) {
      const original = object[name].bind(object);
      object[name] = (...args) => { const task = Promise.resolve(original(...args)); this.busy.add(task); task.catch(() => {}).finally(() => this.busy.delete(task)); return task; };
    }
  }
  text(message) { const texts = []; const visit = (node) => { if (Array.isArray(node)) node.forEach(visit); else if (node && typeof node === 'object') { if (typeof node.content === 'string' && node.type === 10) texts.push(node.content); visit(node.components); } }; visit(message?.components); return texts.join('\n'); }
  done(method, pattern) { return this.requests.filter((request) => request.method === method && pattern.test(request.path)); }
}
module.exports = { AuditLogEvent, FakeDiscord, P: PermissionFlagsBits, bits, snowflake };
