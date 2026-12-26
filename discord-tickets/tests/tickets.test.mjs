import assert from 'node:assert/strict';
import path from 'node:path';
import { after, afterEach, before, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { Client, GatewayIntentBits as I, PermissionFlagsBits as P } from 'discord.js';
import { Control, Database } from '@destructwar/discord-control';
import { IconSet, Interface } from '@destructwar/discord-ui';
import fakes from '../../tools/fake-discord.cjs';
import { TICKET_ICONS, TICKET_TEMPLATES, Tickets, readTranscript } from '../dist/esm/index.js';

const HOUR = 3_600_000; const errors = [];
let fake, guild, control, tickets, client, general, logs, owner, support, second, stranger, supportRole, category, panel, typeId;
const settle = async () => { for (let quiet = 0; quiet < 5;) { await sleep(3); await control.logs.flush(); quiet = fake.pending ? 0 : quiet + 1; } };
const text = (message) => fake.text(message);
const person = (name, roles = []) => { const user = fake.user({ username: name }); fake.join(guild, user, roles); return user; };
const open = async (name) => { const user = person(name); const pressed = await fake.click(user, panel, '|open'); if (!tickets.store.openOf(guild.id, user.id).length) throw new Error(`not opened: ${pressed.answer && text(pressed.answer)} ${errors.map((error) => error.stack)}`); const [ticket] = tickets.store.openOf(guild.id, user.id); const channel = fake.channels.get(ticket.channel_id); return { user, ticket, channel, get message() { return channel.messages.find(({ id }) => id === ticket.message_id); }, get now() { return tickets.store.get(ticket.id, guild.id); } }; };
/** Presses a control in a private answer. */
const within = (user, channel, { answer }, part, ...values) => { const message = { ...answer, id: '1', channel_id: channel.id, flags: 64 | (1 << 15) }; return values.length ? fake.select(user, message, part, ...values) : fake.click(user, message, part); };
const allows = (channel, id, flag) => { const entry = channel.permission_overwrites.find((overwrite) => overwrite.id === id); return entry && Boolean(BigInt(entry.allow) & flag) && !(BigInt(entry.deny) & flag); };
const titles = () => logs.messages.map((message) => text(message).split('\n')[0]);

before(async () => {
  fake = new fakes.FakeDiscord(); fake.settle = settle; guild = fake.guild(); fake.member(guild, fake.bot, [fake.role(guild, 'Bot', 50, 'Administrator')]); supportRole = fake.role(guild, 'Support', 10);
  owner = fake.applicationOwner; support = fake.user({ username: 'support' }); second = fake.user({ username: 'second' }); stranger = fake.user({ username: 'stranger' }); fake.member(guild, support, [supportRole]); fake.member(guild, second, [supportRole]); fake.member(guild, stranger);
  general = fake.channel(guild, 'general'); logs = fake.privateChannel(guild, 'logs'); category = fake.channel(guild, 'Tickets', 4);
  client = new Client({ intents: [I.Guilds, I.GuildMessages, I.MessageContent] });
  control = new Control({ client, ui: new Interface(await IconSet.load(path.join(import.meta.dirname, '../../icons/assets/png'))), database: new Database(':memory:'), owners: [owner.id], templates: TICKET_TEMPLATES, limit: { limit: 900, windowMs: 1000 }, onError: (error) => errors.push(error) });
  tickets = new Tickets(control, { onError: (error) => errors.push(error) }); fake.connect(client); await sleep(20); control.settings.set(guild.id, 'logs.channel', logs.id, owner.id); await settle();
});
after(async () => { tickets.close(); await control.close(); control.database.close(); await client.destroy(); });
afterEach(() => { assert.deepEqual(fake.problems, []); assert.deepEqual(errors.splice(0), []); fake.failures.length = 0; });

test('types are managed in the dashboard, and the panel follows them', async () => {
  assert.match(text(await fake.say(general, owner, '!ticketpanel')), /Add a ticket type/); assert.match(text(await fake.say(general, stranger, '!ticketpanel')), /Only the owners/);
  const board = await fake.say(general, owner, '!dashboard'); await fake.select(owner, board, '|open', 'page:ticket-types'); const { answer: modal } = await fake.click(owner, board, '|add'); await fake.submit(owner, board, modal, { value: 'Support' });
  await fake.select(owner, board, '|role', supportRole.id); await fake.select(owner, board, '|category', category.id); [{ id: typeId }] = tickets.store.types(guild.id); assert.deepEqual([tickets.store.type(guild.id, typeId).role_id, tickets.store.type(guild.id, typeId).category_id], [supportRole.id, category.id]);
  assert.match(text((await fake.submit(owner, board, modal, { value: 'Support' })).answer), /name is taken/); await fake.say(general, owner, '!ticketpanel'); panel = general.messages.find((message) => /Do you need help/.test(text(message))); assert.equal(fake.controls(panel)[0].type, 2);
  await fake.submit(owner, board, modal, { value: 'Billing' }); await fake.say(general, owner, '!ticketpanel'); const menu = general.messages.find((message) => /Do you need help/.test(text(message))); assert.deepEqual(fake.controls(menu)[0].options.map(({ label }) => label), ['Support', 'Billing']);
  await fake.click(owner, board, '|remove'); assert.equal(tickets.store.types(guild.id).length, 2); await fake.click(owner, board, 'confirm'); assert.deepEqual(tickets.store.types(guild.id).map(({ label }) => label), ['Support']);
});
test('a ticket channel is private, mentions only its people, and respects the limit', async () => {
  const { user, channel, message } = await open('first'); assert.equal(channel.name, 'ticket-0001'); assert.equal(channel.parent_id, category.id); assert.ok(BigInt(channel.permission_overwrites.find(({ id }) => id === guild.id).deny) & P.ViewChannel); assert.ok(allows(channel, user.id, P.SendMessages) && allows(channel, supportRole.id, P.SendMessages));
  assert.match(text(message), /Support #1[\s\S]*Assigned To :\*\* Nobody yet/); assert.deepEqual(message.allowed_mentions?.users ?? [], []); assert.deepEqual(channel.messages[0].allowed_mentions, { parse: [], users: [user.id], roles: [supportRole.id] }); assert.match(text((await fake.click(user, panel, '|open')).answer), /already have an open ticket/);
  const fast = person('fast'); await Promise.all([fake.click(fast, panel, '|open'), fake.click(fast, panel, '|open')]); assert.equal(tickets.store.openOf(guild.id, fast.id).length, 1); assert.match(titles().join(), /Ticket Opened/);
});
test('when the channel cannot be created or prepared, nothing is left behind', async () => {
  const user = person('unlucky'); fake.fail('POST', /\/guilds\/\d+\/channels$/, { status: 400, code: 30013, times: 1 }); assert.match(text((await fake.click(user, panel, '|open')).answer), /no place for another channel/); assert.equal(tickets.store.openOf(guild.id, user.id).length, 0);
  const before = guild.channels.size; fake.fail('POST', /\/channels\/\d+\/messages$/, { status: 403, code: 50013, times: 1 }); assert.match(text((await fake.click(user, panel, '|open')).answer), /missing a permission/); assert.equal(guild.channels.size, before); await fake.click(user, panel, '|open'); assert.equal(tickets.store.openOf(guild.id, user.id).length, 1);
});
test('two supporters claim together: one wins. Transfer only inside the team', async () => {
  const t = await open('claims'); assert.match(text((await fake.click(t.user, t.message, '|claim')).answer), /Only the support team/); const id = fake.control(t.message, '|claim').custom_id; const press = (who) => fake.interact(who, t.message, { custom_id: id, component_type: 2 });
  const answers = (await Promise.all([press(support), press(second)])).map(({ answer }) => text(answer)); assert.equal(answers.filter((entry) => /already/.test(entry)).length, 1); const winner = t.now.claimed_by; assert.match(text(t.message), new RegExp(`Assigned To :\\*\\* <@${winner}>`)); assert.equal(fake.control(t.message, '|claim').disabled, true);
  const asked = await fake.click(support, t.message, '|transfer'); assert.match(text((await within(support, t.channel, asked, '|transfer', stranger.id)).answer), /not in the support team/); const next = winner === support.id ? second : support; await within(support, t.channel, asked, '|transfer', next.id); assert.equal(t.now.claimed_by, next.id); assert.match(text(t.message), new RegExp(`<@${next.id}>`));
});
test('members are added and removed by the team only', async () => {
  const t = await open('sharing'); assert.match(text((await fake.click(t.user, t.message, '|members')).answer), /Only the support team/); const menu = await fake.click(support, t.message, '|members'); await within(support, t.channel, menu, '|add', stranger.id); assert.ok(allows(t.channel, stranger.id, P.ViewChannel)); const again = await fake.click(support, t.message, '|members'); assert.match(text(again.answer), new RegExp(`<@${stranger.id}>`)); await within(support, t.channel, again, '|remove', stranger.id); assert.equal(t.channel.permission_overwrites.some(({ id }) => id === stranger.id), false); assert.match(text((await within(support, t.channel, again, '|remove', t.user.id)).answer), /belongs to this member/);
});
test('closing: asks, saves the transcript, locks, rates once, reopens, deletes', async () => {
  const t = await open('closing'); await fake.click(support, t.message, '|claim'); fake.store(t.channel.id, { content: '<script>alert(1)</script> مرحبا' }, [], t.user); assert.match(text((await fake.click(stranger, t.message, '|close')).answer), /Only the support team/);
  const ask = await fake.click(t.user, t.message, '|close'); assert.equal(t.now.state, 'open'); await within(t.user, t.channel, ask, 'confirm'); assert.equal(t.now.state, 'closed'); assert.equal(allows(t.channel, t.user.id, P.SendMessages), false); assert.match(text(t.message), /Closed <t:/);
  const html = readTranscript(tickets.store.transcript(t.ticket.id).html).toString(); assert.match(html, /&#60;script&#62;alert\(1\)&#60;\/script&#62; مرحبا/); assert.doesNotMatch(html, /<script/); assert.match(html, /default-src 'none'/);
  assert.match(text((await fake.click(stranger, t.message, '|transcript')).answer), /Only the support team/); const file = await fake.click(t.user, t.message, '|transcript'); assert.match(file.answer.files[0].name, /^ticket-\d+\.html$/); assert.ok(file.answer.data?.flags ?? file.answer.flags & 64);
  assert.match(text((await fake.select(support, t.message, '|rate', '5')).answer), /Only the member who opened/); const rate = fake.control(t.message, '|rate').custom_id; await fake.select(t.user, t.message, '|rate', '4'); assert.equal(t.now.rating, 4); assert.match(text((await fake.interact(t.user, t.message, { custom_id: rate, component_type: 3, values: ['1'] })).answer), /rated already/);
  assert.match(text((await fake.click(t.user, t.message, '|reopen')).answer), /Only the support team/); await fake.click(support, t.message, '|reopen'); assert.equal(t.now.state, 'open'); assert.ok(allows(t.channel, t.user.id, P.SendMessages)); await within(support, t.channel, await fake.click(support, t.message, '|close'), 'confirm'); const remove = await fake.click(support, t.message, '|delete'); assert.ok(fake.channels.has(t.channel.id)); await within(support, t.channel, remove, 'confirm'); assert.equal(fake.channels.has(t.channel.id), false); assert.equal(t.now.state, 'deleted'); assert.ok(tickets.store.transcript(t.ticket.id)); const seen = titles().join(); for (const title of ['Claimed', 'Closed', 'Reopened', 'Deleted', 'Transcript Opened']) assert.match(seen, new RegExp(title));
});
test('without a transcript nothing is closed', async () => { const t = await open('failing'); fake.fail('GET', new RegExp(`/channels/${t.channel.id}/messages$`), { status: 403, code: 50001 }); const { answer } = await within(t.user, t.channel, await fake.click(t.user, t.message, '|close'), 'confirm'); assert.match(text(answer), /missing a permission/); assert.equal(t.now.state, 'open'); assert.ok(allows(t.channel, t.user.id, P.SendMessages)); });
test('inactive tickets: one warning, activity resets it, then closed and deleted', async () => {
  const t = await open('silent'); const now = Date.now(); const count = () => t.channel.messages.filter((message) => /if nobody writes/.test(text(message))).length; await tickets.maintain(now + 50 * HOUR); assert.equal(count(), 0); await tickets.maintain(now + 55 * HOUR); await tickets.maintain(now + 56 * HOUR); assert.equal(count(), 1); await fake.say(t.channel, t.user, 'still here'); assert.equal(t.now.warned_at, null);
  await tickets.maintain(now + 80 * HOUR); assert.equal(t.now.state, 'open', 'never closed without a warning'); await tickets.maintain(now + 81 * HOUR); assert.equal(t.now.state, 'closed'); await tickets.maintain(Date.now() + 25 * HOUR); assert.equal(t.now.state, 'deleted'); assert.equal(fake.channels.has(t.channel.id), false);
});
test('a channel deleted by hand frees the member, and expired transcripts disappear', async () => { const t = await open('manual'); const channel = client.channels.cache.get(t.channel.id); await channel.delete(); await settle(); assert.equal(t.now.state, 'deleted'); await fake.click(t.user, panel, '|open'); assert.equal(tickets.store.openOf(guild.id, t.user.id).length, 1); control.database.run('UPDATE transcripts SET expires_at = 1'); assert.ok(tickets.store.removeExpired() >= 1); });
test('statistics count what happened', async () => { const stats = tickets.store.statistics(guild.id); assert.equal(stats.averageRating, 4); assert.equal(stats.ratings, 1); assert.equal(stats.opened, stats.open + stats.closed); assert.ok(stats.staff.length >= 1 && stats.averageClaimMs >= 0); const card = await fake.say(general, support, '!ticketstats'); assert.match(text(card), /Only staff/); assert.match(text(await fake.say(general, owner, '!ticketstats')), /Rating :\*\* 4\.0 of 5 \(1\)/); });
test('every icon exists', () => { for (const icon of TICKET_ICONS) assert.ok(control.ui.icons.has(icon), icon); });
