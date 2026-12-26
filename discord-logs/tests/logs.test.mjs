import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { AuditLogEvent as A, Client } from 'discord.js';
import { IconSet, Interface } from '@destructwar/discord-ui';
import * as v3 from '@destructwar/components-v3';
import fakes from '../../tools/fake-discord.cjs';
import { Attribution, INTENTS, LogEngine, TEMPLATES, logGuildEvents, previewV3 } from '../dist/esm/index.js';

let fake, guild, channel, general, client, ui, sara, moderator, server; const engines = [];
before(async () => {
  fake = new fakes.FakeDiscord(); guild = fake.guild(); fake.member(guild, fake.bot, [fake.role(guild, 'Bot', 50, 'Administrator')]); sara = fake.user({ username: 'sara' }); moderator = fake.user({ username: 'mod' }); fake.member(guild, sara); fake.member(guild, moderator);
  channel = fake.privateChannel(guild, 'logs'); general = fake.channel(guild, 'general'); client = new Client({ intents: [...INTENTS] }); fake.connect(client); await sleep(20); server = client.guilds.cache.first();
  ui = new Interface(await IconSet.load(path.join(import.meta.dirname, '../../icons/assets/png')));
});
beforeEach(() => { channel.messages.length = 0; fake.failures.length = 0; });
after(async () => { for (const engine of engines) await engine.close(); await client.destroy(); assert.deepEqual(fake.problems, []); });
const create = (options = {}) => { const engine = new LogEngine({ ui, channel: () => channel.id, retryMs: 1, ...options }); engines.push(engine); return engine; };
const texts = () => channel.messages.map((message) => fake.text(message)).reverse();
const listen = (t, options = {}, engineOptions = {}) => { const engine = create(engineOptions); t.after(logGuildEvents(client, engine, { attribution: new Attribution({ waitMs: 30 }), onError: (error) => assert.fail(error), ...options })); return async () => { await sleep(120); await engine.flush(); return texts(); }; };

test('every template has an existing icon', () => { for (const [name, { icon }] of Object.entries(TEMPLATES)) assert.ok(ui.icons.has(icon), `${name}: ${icon}`); });
test('one card shows one person, the action and the time, and notifies nobody', async () => {
  const engine = create(); assert.equal(engine.send(server, 'memberBan', { person: { id: sara.id, username: 'sa*ra' }, at: 1_700_000_000_000 }), true); await engine.flush();
  assert.equal(texts()[0], `### Member Banned\n**Username :** sa\\*ra\n**Member :** <@${sara.id}>\n**User ID :** \`${sara.id}\`\nWas banned.\n-# <t:1700000000:f>`); assert.deepEqual(channel.messages[0].allowed_mentions, { parse: [] });
});
test('order, queue limit, repeats, and secrets inside text', async () => {
  const engine = create({ queueLimit: 3 }); for (let index = 0; index < 5; index += 1) engine.send(server, 'nickname', { action: `n${index}` }); await engine.flush(); assert.deepEqual(texts().map((text) => /n(\d)/.exec(text)[1]), ['2', '3', '4']); assert.equal(engine.dropped, 2);
  assert.equal(engine.send(server, 'nickname', { key: 'a' }), true); assert.equal(engine.send(server, 'nickname', { key: 'a' }), false); assert.equal(engine.send(server, 'memberBan', { key: 'a' }), true); await engine.flush(); channel.messages.length = 0;
  const token = `ghp_${'a1B2'.repeat(9)}`; engine.send(server, 'messageDelete', { text: `# title @everyone ${token}` }); await engine.flush(); assert.match(texts()[0], /\\# title/); assert.ok(!texts()[0].includes(token));
});
test('temporary errors are repeated, permanent ones reported', async () => {
  const errors = []; const engine = create({ onError: (error, entry) => errors.push([error.status, entry.event]) }); fake.fail('POST', /messages$/, { status: 502, times: 2 }); engine.send(server, 'memberJoin', {}); await engine.flush(); assert.equal(texts().length, 1); fake.fail('POST', /messages$/, { status: 403, code: 50013, times: 1 }); engine.send(server, 'memberJoin', {}); await engine.flush(); assert.deepEqual(errors, [[403, 'memberJoin']]); assert.equal(engine.dropped, 1);
});
test('no channel, no permission, unknown event, closed engine', async () => {
  assert.equal(create({ channel: () => null }).send(server, 'memberJoin'), false); assert.equal(create({ channel: () => '123456789012345678' }).send(server, 'memberJoin'), false); assert.throws(() => create().send(server, 'nothing'), /no log template/); const engine = create(); await engine.close(); assert.equal(engine.send(server, 'memberJoin'), false);
  const custom = create({ templates: { sale: { icon: 'coins', title: 'Sale', category: 'shop' } }, channel: (_, category) => (category === 'shop' ? channel.id : null) }); custom.send(server, 'sale', { fields: [['Amount', '5']] }); await custom.flush(); assert.match(texts()[0], /Sale\n\*\*Amount :\*\* 5/);
});
test('timeline puts events of one moment in one message', async () => {
  const engine = create({ design: 'timeline', collectMs: 20 }); for (const event of ['memberJoin', 'rolesChanged', 'memberLeave']) engine.send(server, event, { person: { id: sara.id, username: 'sara' } }); await engine.flush(); assert.equal(channel.messages.length, 1); assert.match(texts()[0], /### Activity\n<t:\d+:T> \*\*Member Joined\*\*\n-# <@\d+> `\d+` · Joined the server\.\n[\s\S]*Roles Changed[\s\S]*Member Left/);
});
test('audit entries: the person who was banned, the person who created a channel', async (t) => {
  const done = listen(t); fake.audit(guild, A.MemberBanAdd, moderator.id, sara.id, { reason: 'Spam' }); fake.audit(guild, A.ChannelCreate, moderator.id, general.id, { changes: [{ key: 'name', new_value: 'news' }] }); fake.audit(guild, A.MemberRoleUpdate, moderator.id, sara.id, { changes: [{ key: '$add', new_value: [{ id: '1', name: 'x' }] }] });
  const logs = (await done()).join('\n---\n'); assert.match(logs, new RegExp(`Member Banned\n\\*\\*Username :\\*\\* sara[\\s\\S]*Was banned\\.\n\\*\\*Reason :\\*\\* Spam`)); assert.match(logs, /Channel Created\n\*\*Username :\*\* mod[\s\S]*news/); assert.match(logs, /Roles Changed[\s\S]*Added :\*\* <@&1>/); for (const text of logs.split('---')) assert.equal(new Set([...text.matchAll(/<@(\d+)>/g)].map(([, id]) => id)).size, 1, 'one person in each log');
});
test('deleted messages: a moderator only when entries and events match one to one', async (t) => {
  const done = listen(t); const remove = async (...messages) => { for (const message of messages) fake.dispatch('MESSAGE_DELETE', { id: message.id, channel_id: general.id, guild_id: guild.id }); }; const write = async (count) => { const list = []; for (let index = 0; index < count; index += 1) { await fake.say(general, sara, `text ${index}`); list.push(general.messages[0]); } return list; }; const entry = () => fake.audit(guild, A.MessageDelete, moderator.id, sara.id, { options: { channel_id: general.id, count: '1' } });
  await remove(...await write(1)); entry(); assert.match((await done())[0], /Username :\*\* mod[\s\S]*Deleted a message of a member\./); channel.messages.length = 0; await sleep(100);
  await remove(...await write(1)); let [log] = await done(); assert.match(log, /Username :\*\* sara[\s\S]*A message of this member was deleted[\s\S]*did not confirm/); assert.ok(!log.includes('text 0'), 'no content by default'); channel.messages.length = 0; await sleep(100);
  // One entry for two deletions: one of them could be from the author.
  await remove(...await write(2)); entry(); const both = await done(); assert.equal(both.length, 2); for (log of both) { assert.match(log, /did not confirm/); assert.ok(!log.includes(moderator.id)); }
});
test('edits with content when wanted, voice, ignore, and stop', async (t) => {
  const engine = create(); const stop = logGuildEvents(client, engine, { content: true, ignore: ({ userId }) => userId === moderator.id, attribution: new Attribution({ waitMs: 5 }) }); const voice = fake.channel(guild, 'Voice', 2); fake.dispatch('CHANNEL_CREATE', fake.channelData(voice));
  await fake.say(general, sara, 'before'); const [message] = general.messages; fake.dispatch('MESSAGE_UPDATE', { ...message, content: 'after', guild_id: guild.id, member: guild.members.get(sara.id) }); fake.voice(guild, sara, voice.id); fake.voice(guild, moderator, voice.id); fake.voice(guild, sara, null); await sleep(30); await engine.flush(); const logs = texts(); assert.deepEqual(logs.map((text) => text.split('\n')[0].slice(4)), ['Message Edited', 'Voice Joined', 'Voice Left']); assert.match(logs[0], /before\n↓\nafter/); stop(); fake.voice(guild, sara, voice.id); await sleep(10); await engine.flush(); assert.equal(texts().length, 3); fake.voice(guild, sara, null);
});
test('the V3 preview is a valid V3 document', () => {
  const embed = previewV3(v3, { event: 'memberJoin', template: TEMPLATES.memberJoin, person: { id: sara.id, username: 'sara' }, at: 0, unconfirmed: true }); const text = JSON.stringify(embed.toJSON()); assert.match(text, /Member Joined/); assert.match(text, /Joined the server/); assert.ok(v3.toComponentsV2(embed).payload.components.length);
});
