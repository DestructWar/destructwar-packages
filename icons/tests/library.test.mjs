import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { build } from 'esbuild';
import { toSvg, userAddIcon, packageIcon } from '../dist/esm/index.js';
import { allIcons, getIcon, searchIcons } from '../dist/esm/registry.js';
import { toPng } from '../dist/esm/png.js';
import { Icon } from '../dist/esm/react.js';
import { EmojiMap, emojiName, syncApplicationEmojis } from '../dist/esm/discord.js';
import { decodePng } from './helpers.mjs';

test('renders SVG with safe options', () => {
  const svg = toSvg(userAddIcon, { size: 24, color: '#ff0000', strokeWidth: 10, title: '<b>"x"&' });
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="24" height="24"/);
  assert.match(svg, /stroke="#ff0000" stroke-width="10"/);
  assert.match(svg, /<title>&#60;b&#62;&#34;x&#34;&#38;<\/title>/);
  assert.doesNotMatch(toSvg(userAddIcon), /filter/);
  assert.match(toSvg(userAddIcon, { glow: 2.5 }), /url\(#dw-glow-2_5\)/);
  for (const color of ['red" onload="x', 'url(#a)', '', 'rgb(1,2,3)"', '#12', 'javascript:1']) assert.throws(() => toSvg(userAddIcon, { color }), TypeError, color);
  for (const color of ['#fff', '#ffffff80', 'rgba(1, 2, 3, .5)', 'rgb(1 2 3 / 50%)', 'currentColor']) toSvg(userAddIcon, { color });
  for (const style of [{ size: 0 }, { size: 1e9 }, { size: '9" x="' }, { strokeWidth: NaN }, { glow: 11 }]) assert.throws(() => toSvg(userAddIcon, style), RangeError);
  assert.throws(() => toSvg({ name: 'x', category: 'x', d: 'M0 0"/><script>' }), TypeError);
});

test('renders PNG at the requested size and color', async () => {
  const { width, pixels } = decodePng(await toPng(userAddIcon, { size: 256, color: '#00ff00' }));
  assert.equal(width, 256);
  const solid = pixels.findIndex((value, i) => i % 4 === 3 && value === 255);
  assert.deepEqual([...pixels.subarray(solid - 3, solid + 1)], [0, 255, 0, 255]);
  await assert.rejects(toPng(userAddIcon, { color: 'currentColor' }), TypeError);
});

test('search understands English and Arabic', () => {
  assert.equal(searchIcons('user')[0].name, 'user');
  assert.equal(searchIcons('user add')[0].name, 'user-add');
  assert.equal(searchIcons('حظر')[0].name, 'ban');
  assert.ok(searchIcons('تَذكِرة إضافة').some((icon) => icon.name === 'ticket-add'));
  assert.equal(searchIcons('8d')[0].name, 'sound-orbit');
  assert.ok(searchIcons('settings', { category: 'discord' }).every((icon) => icon.category === 'discord'));
  assert.equal(searchIcons('', { limit: 5 }).length, 5);
  assert.deepEqual(searchIcons('constructor zzz'), []);
  assert.equal(getIcon('package'), packageIcon);
  assert.equal(getIcon('constructor'), undefined);
});

test('React component renders accessible markup', () => {
  const plain = renderToStaticMarkup(createElement(Icon, { icon: userAddIcon, className: 'x', size: 32 }));
  assert.match(plain, /aria-hidden="true"/);
  assert.match(plain, /class="x" width="32" height="32" stroke="currentColor"/);
  assert.match(renderToStaticMarkup(createElement(Icon, { icon: userAddIcon, title: 'Add <user>' })), /role="img".*<title>Add &lt;user&gt;<\/title>/);
});

test('bundlers keep only the icons that are used', async () => {
  const bundle = async (contents) => (await build({ stdin: { contents, resolveDir: path.resolve(import.meta.dirname, '..') }, bundle: true, minify: true, write: false, format: 'esm' })).outputFiles[0].text;
  const one = await bundle("import { userIcon, toSvg } from './dist/esm/index.js'; console.log(toSvg(userIcon))");
  assert.ok(one.length < 3000, `bundle is ${one.length} bytes`);
  assert.ok(!one.includes("'user-add'") && !one.includes('"user-add"'));
});

test('emoji names are valid and unique on Discord', () => {
  const names = allIcons.map(emojiName);
  for (const name of names) assert.match(name, /^\w{2,32}$/);
  assert.equal(new Set(names.map((name) => name.toLowerCase())).size, names.length);
  const long = emojiName({ name: 'a'.repeat(40) });
  assert.match(long, /^a{25}_[0-9a-f]{6}$/);
  assert.notEqual(long, emojiName({ name: 'a'.repeat(41) }));
});

test('emoji map falls back to text and refuses invented IDs', () => {
  const map = new EmojiMap({ 'user-add': '123456789012345678' });
  assert.equal(map.text('user-add'), '<:user_add:123456789012345678>');
  assert.deepEqual(map.component('user-add'), { id: '123456789012345678', name: 'user_add' });
  assert.equal(map.text('missing'), '');
  assert.equal(map.component('missing'), undefined);
  assert.deepEqual(new EmojiMap(JSON.parse(JSON.stringify(map))).toJSON(), map.toJSON());
  assert.throws(() => new EmojiMap({ x: '123' }), TypeError);
});

function fakeDiscord({ items = [], failures = [] } = {}) {
  const requests = [];
  const store = [...items];
  const reply = (status, body) => new Response(JSON.stringify(body), { status });
  const send = async (url, init) => {
    requests.push({ url, ...init });
    const failure = failures.shift();
    if (failure) return reply(...failure);
    if (init.method === 'GET') return reply(200, { items: store });
    const { name, image } = JSON.parse(init.body);
    assert.match(image, /^data:image\/png;base64,iVBOR/);
    const emoji = { id: String(900000000000000000n + BigInt(store.length)), name };
    store.push(emoji);
    return reply(201, emoji);
  };
  return { requests, send };
}
const readPng = () => Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);
const options = { applicationId: '123456789012345678', token: 'test-token', icons: [userAddIcon, packageIcon], readPng, wait: async () => {} };

test('uploads only missing emojis and uses the IDs Discord returns', async () => {
  const api = fakeDiscord({ items: [{ id: '111111111111111111', name: 'package' }, { id: '222222222222222222', name: 'unrelated' }] });
  const first = await syncApplicationEmojis({ ...options, fetch: api.send });
  assert.deepEqual([first.created, first.reused], [['user-add'], ['package']]);
  assert.deepEqual(first.emojis.toJSON(), { 'user-add': '900000000000000002', package: '111111111111111111' });
  const second = await syncApplicationEmojis({ ...options, fetch: api.send });
  assert.deepEqual(second.created, []);
  assert.deepEqual(second.emojis.toJSON(), first.emojis.toJSON());
  assert.ok(api.requests.every((r) => r.url === 'https://discord.com/api/v10/applications/123456789012345678/emojis' && r.redirect === 'error'));
});

test('waits for rate limits, retries outages and reports refusals without the token', async () => {
  const waits = [];
  const api = fakeDiscord({ failures: [[429, { retry_after: 1.5 }], [503, {}]] });
  await syncApplicationEmojis({ ...options, fetch: api.send, wait: async (ms) => { waits.push(ms); } });
  assert.deepEqual(waits, [1550, 2000]);
  await assert.rejects(syncApplicationEmojis({ ...options, fetch: fakeDiscord({ failures: [[401, { message: '401: Unauthorized' }]] }).send }), (e) => { assert.match(e.message, /401: Unauthorized/); assert.ok(!e.message.includes('test-token')); return true; });
});

test('respects the application limit and rejects images that are not PNG', async () => {
  const full = Array.from({ length: 1999 }, (_, i) => ({ id: String(300000000000000000n + BigInt(i)), name: `e${i}` }));
  const api = fakeDiscord({ items: full });
  await assert.rejects(syncApplicationEmojis({ ...options, fetch: api.send }), /only has room for 1/);
  assert.equal(api.requests.length, 1);
  await assert.rejects(syncApplicationEmojis({ ...options, readPng: () => Buffer.from('GIF89a'), fetch: fakeDiscord().send }), /not a PNG/);
});
