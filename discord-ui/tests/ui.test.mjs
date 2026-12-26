import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { ContainerBuilder, MessageFlags, MessagePayload } from 'discord.js';
import { IconSet, Interface, LINE, SPACE, cut, disableControls, emojiName, paginate, plain, validateComponentsV2 } from '../dist/esm/index.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const ID = '123456789012345678';
let folder, icons, ui;
before(async () => {
  folder = await mkdtemp(path.join(os.tmpdir(), 'ui-'));
  await mkdir(path.join(folder, 'a'));
  for (const name of ['ban', 'home', 'chevron-left', 'chevron-right']) await writeFile(path.join(folder, 'a', `${name}.png`), PNG);
  icons = await IconSet.load(folder);
  ui = new Interface(icons);
});
after(() => rm(folder, { recursive: true, force: true }));
const json = (message) => message.components.map((component) => component.toJSON());
const all = (value, out = []) => { if (Array.isArray(value)) value.forEach((entry) => all(entry, out)); else if (value && typeof value === 'object') { if (value.type) out.push(value); Object.values(value).forEach((entry) => all(entry, out)); } return out; };

test('a message uses the V2 flag, real containers and silent mentions', () => {
  const message = ui.message({ tone: 'red', parts: ['Hello <@123456789012345678>', LINE, SPACE, null, false] });
  assert.equal(message.flags, MessageFlags.IsComponentsV2);
  assert.ok(message.components[0] instanceof ContainerBuilder);
  assert.deepEqual(message.allowedMentions, { parse: [] });
  assert.deepEqual(json(message)[0].components.map((part) => part.type), [10, 14, 14]);
  assert.deepEqual(ui.message({ parts: ['x'] }, { notify: { users: [ID] } }).allowedMentions, { parse: [], users: [ID] });
});

test('discord.js accepts the message, with its uploads', async () => {
  const message = ui.message({ parts: [{ text: 'Card', thumbnail: 'ban' }, { text: 'Again', thumbnail: 'ban' }] });
  const channel = { client: { options: {} }, isTextBased: () => true };
  const payload = await MessagePayload.create(channel, message).resolveBody().resolveFiles();
  assert.equal(payload.body.flags, 32768);
  assert.deepEqual(payload.files.map((file) => file.name), ['ban.png']);
  assert.equal(json(message)[0].components[0].accessory.media.url, 'attachment://ban.png');
});

test('icon-only buttons keep a visible label until the icon exists', async () => {
  const button = { id: 'x', label: 'Home', icon: 'home', iconOnly: true };
  assert.equal(ui.button(button).toJSON().label, 'Home');
  const ready = new Interface((await IconSet.load(folder)).use({ home: ID }));
  const { label, emoji } = ready.button(button).toJSON();
  assert.equal(label, undefined);
  assert.deepEqual(emoji, { id: ID, name: 'home' });
  assert.equal(ready.icons.text('home'), `<:home:${ID}> `);
  assert.equal(ready.icons.text('ban'), '');
});

test('sync uploads only missing icons, replaces deleted ones and reports failures', async () => {
  const set = (await IconSet.load(folder)).use({ ban: '999999999999999999', broken: 'not-an-id' });
  const stored = new Map([['1', { id: ID, name: 'home' }]]);
  let next = 0;
  const store = { fetch: async () => stored, create: async ({ name, attachment }) => { if (name === 'chevron_right') throw new Error('refused'); assert.ok(attachment.equals(PNG)); const emoji = { id: `22345678901234567${next++}`, name }; stored.set(emoji.id, emoji); return emoji; } };
  const report = await set.sync(store);
  assert.deepEqual([report.reused, report.created, report.failed], [['home'], ['ban', 'chevron-left'], [{ name: 'chevron-right', error: 'refused' }]]);
  assert.notEqual(set.toJSON().ban, '999999999999999999');
  assert.deepEqual((await set.sync(store)).created, []);
  assert.equal(emojiName('a-very-long-icon-name-that-does-not-fit'), 'a_very_long_icon_name_that_does_');
});

test('icon names that exist twice are refused, and unknown icons are named', async () => {
  await mkdir(path.join(folder, 'b')); await writeFile(path.join(folder, 'b', 'ban.png'), PNG);
  await assert.rejects(IconSet.load(folder), /"ban" exists twice/);
  await rm(path.join(folder, 'b'), { recursive: true });
  assert.throws(() => icons.file('nothing'), /no icon named "nothing"/);
});

test('text from members cannot format, mention or link', () => {
  const samples = ['**x**', '# x', '-# x', '> x', '<@1>', '@everyone', '[a](https://b.c)', 'https://b.c', '`x`', '||x||', '- x', '1. x', '<t:1:R>', '</a:1>', 'a\u202Eb', '    > x', '~~x~~'];
  for (const sample of samples) {
    const safe = plain(sample);
    assert.ok(!/(^|[^\\])(\*\*|`|\|\||~~)/.test(safe), safe);
    assert.ok(!/^\s*(#|-#|>|-|1\.) /m.test(safe), safe);
    assert.ok(!/(^|[^\\])<[@#:/t]/.test(safe) && !/https?:\/\//.test(safe) && !/(^|[^\\])\[[^\]]*\]\(/.test(safe) && !/\u202E/.test(safe), safe);
  }
  assert.equal(plain('مرحبا بك'), 'مرحبا بك');
  assert.equal(cut('ab😀cd', 4), 'ab…');
  assert.equal(cut('short', 10), 'short');
});

test('a payload Discord would refuse throws with its place', () => {
  assert.throws(() => ui.message({ parts: ['x'.repeat(2500), 'x'.repeat(2500)] }), /Discord would refuse this message: .*4,?000/);
  assert.throws(() => ui.message({ parts: [{ buttons: [{ id: 'same', label: 'a' }, { id: 'same', label: 'b' }] }] }), /custom_id/);
  assert.throws(() => ui.message({ parts: [{ select: { id: 'm', options: Array.from({ length: 26 }, (_, i) => ({ value: `${i}`, label: `${i}` })) } }] }), /has 26 options/);
  assert.throws(() => ui.message({ parts: Array(41).fill('x') }), /40/);
});

test('native selectors keep their current values', () => {
  const [card] = json(ui.message({ parts: [{ users: { id: 'u' } }, { roles: { id: 'r', selected: [ID], min: 0, max: 5 } }, { channels: { id: 'c', types: [0], selected: [ID] } }] }));
  const [users, roles, channels] = card.components.map((row) => row.components[0]);
  assert.deepEqual([users.type, roles.type, channels.type], [5, 6, 8]);
  assert.deepEqual(roles.default_values, [{ id: ID, type: 'role' }]);
  assert.deepEqual([roles.min_values, roles.max_values, channels.channel_types], [0, 5, [0]]);
});

test('pages stay inside the list and one page has no buttons', () => {
  const items = Array.from({ length: 21 }, (_, i) => i);
  assert.deepEqual(paginate(items, 99, 10), { items: [20], page: 2, pages: 3, total: 21 });
  assert.equal(paginate(items, Number.NaN, 10).page, 0);
  assert.equal(paginate([], 0, 10).pages, 1);
  assert.deepEqual(ui.pager({ page: 0, pages: 1 }, String), []);
  const [previous, here, next] = ui.pager({ page: 0, pages: 3 }, (page) => `p:${page}`);
  assert.deepEqual([previous.disabled, here.label, next.id, next.disabled], [true, '1 / 3', 'p:1', false]);
});

const text = { greeting: 'Hey <@1>', subtitle: 'Choose what you want.', prefix: 'Prefix', commands: 'Commands', choose: 'Choose', empty: 'Nothing', previous: 'Previous', next: 'Next', home: 'Home' };
const categories = [{ id: 'one', label: 'One', icon: 'ban', commands: Array.from({ length: 9 }, (_, i) => ({ name: `c${i}`, description: 'Does it' })) }, { id: 'two', label: 'Two', icon: 'home', commands: [{ name: 'c0', description: 'Same' }] }];
test('help counts each command once, pages a category and marks the current one', () => {
  const home = json(ui.message(ui.helpHome({ categories, prefix: '-', text, id: 'help' })))[0];
  assert.match(all(home).map((part) => part.content ?? '').join('\n'), /\*\*Commands :\*\* 9/);
  const page = json(ui.message(ui.helpCategory({ categories, current: 'one', page: 1, prefix: '-', text, id: 'help', pageId: (n) => `help:one:${n}`, homeId: 'help:home' })))[0];
  assert.match(all(page).map((part) => part.content ?? '').join('\n'), /`-c8`/);
  assert.equal(all(page).find((part) => part.type === 3).options[0].default, true);
  assert.throws(() => ui.helpCategory({ categories, current: 'three', page: 0, prefix: '-', text, id: 'h', pageId: String, homeId: 'x' }), /Unknown help category/);
});

test('every template is a valid official payload', () => {
  const person = { id: ID, username: 'nova_*' };
  const specs = {
    log: ui.log({ icon: 'ban', title: 'Member Banned', tone: 'red', person, fields: [['السبب', 'Reason'], ['Hidden', null]], sections: [{ title: 'Added', text: '<@&1>' }], reference: 'Case #00482', at: 1_700_000_000_000 }),
    imageLog: ui.log({ icon: 'ban', title: 'Song Played', image: true, text: 'x' }),
    notice: ui.notice('error', 'No results found.'),
    confirm: ui.confirm({ title: 'Delete?', text: 'This cannot be undone.', confirm: { id: 'y', label: 'Delete' }, cancel: { id: 'n', label: 'Cancel' } }),
    settings: ui.settings({ title: 'Tickets', icon: 'home', settings: [{ id: 'a', label: 'Role', value: '<@&1>' }], id: 's', placeholder: 'Change' }),
    manage: ui.manage({ title: 'Music Management', icon: 'home', greeting: 'Hey', status: '10 Online', options: [{ value: 'a', label: 'A' }], id: 'm', placeholder: 'Choose' }),
    people: ui.people({ title: 'Owners', icon: 'home', people: [{ ...person, note: 'Main owner' }], empty: 'None', buttons: [{ id: 'add', label: 'Add' }] }),
    profile: ui.profile({ name: 'Nova', username: 'nova', avatar: 'https://cdn.discordapp.com/a.png', banner: 'https://cdn.discordapp.com/b.png', fields: [['ID', ID]] }),
  };
  for (const [name, spec] of Object.entries(specs)) assert.deepEqual(validateComponentsV2(json(ui.message(spec))).issues, [], name);
  const log = all(json(ui.message(specs.log))).map((part) => part.content ?? '').join('\n');
  assert.match(log, /nova\\_\\\*/); assert.match(log, /Case #00482 · <t:1700000000:f>/); assert.doesNotMatch(log, /Hidden/);
});

test('expired controls are disabled while links keep working', () => {
  const message = ui.message({ parts: [{ text: 't', button: { id: 'a', label: 'a' } }, { buttons: [{ url: 'https://example.com', label: 'Open' }] }, { users: { id: 'u' } }] });
  const disabled = disableControls(message.components);
  const parts = all(disabled);
  assert.equal(parts.filter((part) => part.custom_id).every((part) => part.disabled), true);
  assert.equal(parts.find((part) => part.url === 'https://example.com').disabled, false);
  assert.deepEqual(validateComponentsV2(disabled).issues, []);
});
