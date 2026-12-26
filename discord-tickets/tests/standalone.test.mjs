import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Database } from '@destructwar/discord-control';
import { TICKET_ICONS, TicketStore } from '../dist/esm/index.js';

const cli = path.join(import.meta.dirname, '../dist/esm/cli.js');
const run = (cwd, args, env = {}) => new Promise((resolve) => { const { DISCORD_TOKEN: _, ...rest } = process.env; execFile(process.execPath, [cli, ...args], { cwd, env: { ...rest, ...env }, timeout: 30_000 }, (error, stdout, stderr) => resolve({ code: error ? error.code : 0, out: `${stdout}${stderr}` })); });
const folder = async (t) => { const dir = await mkdtemp(path.join(os.tmpdir(), 'tickets-')); t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })); return dir; };

test('the standalone bot is created, checked, started and saved', async (t) => {
  const dir = await folder(t); const { code, out } = await run(dir, ['init']); assert.equal(code, 0, out); const icons = await readdir(path.join(dir, 'Icons')); for (const icon of TICKET_ICONS) assert.ok(icons.includes(`${icon}.png`), icon); assert.match(await readFile(path.join(dir, 'index.js'), 'utf8'), /@destructwar\/discord-tickets/); assert.equal(JSON.parse(await readFile(path.join(dir, 'config.json'), 'utf8')).tickets.channelName, 'ticket-{number}');
  assert.equal((await run(dir, ['set', 'tickets.channelName=help-{member}'])).code, 0); assert.equal((await run(dir, ['start'], { DISCORD_TOKEN: 'invalid' })).code, 78); assert.match((await run(dir, ['doctor'], { DISCORD_TOKEN: 'x' })).out, /Everything is ready/); const saved = await run(dir, ['backup']); assert.equal(saved.code, 0, saved.out); assert.ok(existsSync(path.join(dir, 'Database', 'bot.sqlite')));
});
test('tickets survive a restart, and an interrupted opening does not', async (t) => {
  const file = path.join(await folder(t), 'a.sqlite'); let database = new Database(file); let store = new TicketStore(database); const type = store.type('1', store.addType('1', 'Support')); const kept = store.reserve(type, '2', 5); store.opened(kept.id, '10', '11'); store.reserve(type, '2', 5); database.close();
  database = new Database(file); store = new TicketStore(database); assert.equal(store.discardUnfinished(), 1); assert.deepEqual(store.openOf('1', '2').map(({ number }) => number), [1]); assert.equal(store.get(kept.id, 'another server'), undefined); database.close();
});
test('at most 25 types, the limit of a menu', () => { const database = new Database(':memory:'); const store = new TicketStore(database); for (let index = 0; index < 25; index += 1) assert.ok(store.addType('1', `Type ${index}`)); assert.equal(store.addType('1', 'One more'), undefined); assert.ok(store.addType('2', 'Type 0')); database.close(); });
