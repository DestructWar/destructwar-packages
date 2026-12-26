import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseEnv as nodeParseEnv } from 'node:util';
import { PassThrough } from 'node:stream';
import {
  openConfig, ConfigStore, ConfigConflictError, ConfigValidationError, s, validate, migrate,
  parseEnv, updateEnv, toJsonSchema, assertSchema, createPrompter, runWizard, writeFileAtomic,
} from '../dist/esm/index.js';

const schema = s.object({
  bot: s.object({
    token: s.string({ secret: true, env: 'BOT_TOKEN', minLength: 5, description: 'Bot token' }),
    prefix: s.string({ default: '!', maxLength: 3 }),
    owners: s.array(s.string({ pattern: '^\\d{17,20}$' }), { default: [] }),
  }),
  port: s.integer({ default: 3000, min: 1, max: 65535, env: 'PORT' }),
  theme: s.string({ enum: ['mono', 'color'], default: 'mono' }),
  note: s.string({ optional: true }),
});

async function sandbox(t, files = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), 'dw-config-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const [name, text] of Object.entries(files)) await writeFile(path.join(dir, name), text);
  return { dir, at: (name) => path.join(dir, name), read: (name) => readFile(path.join(dir, name), 'utf8') };
}
const rejects = (promise, code, pattern = /./) => assert.rejects(promise, (e) => { assert.equal(e.code, code); assert.match(e.message, pattern); return true; });

test('merges defaults, file, .env and environment in that order', async (t) => {
  const box = await sandbox(t, { 'config.json': '{"bot":{"prefix":"?"},"port":1000}', '.env': 'BOT_TOKEN=from-file\nPORT=2000\n' });
  const a = await openConfig({ schema, file: box.at('config.json'), env: {} });
  assert.deepEqual({ ...a.values.bot }, { token: 'from-file', prefix: '?', owners: [] });
  assert.equal(a.values.port, 2000);
  assert.equal(a.values.theme, 'mono');
  const b = await openConfig({ schema, file: box.at('config.json'), env: { PORT: '3001' } });
  assert.equal(b.values.port, 3001);
  assert.throws(() => { b.values.bot.owners.push('x'); }, TypeError);
});

test('reports every problem at once and suggests the intended key', async (t) => {
  const box = await sandbox(t, { 'config.json': '{"bot":{"prefx":"?","owners":["abc"]},"port":0,"theme":"red"}' });
  await assert.rejects(openConfig({ schema, file: box.at('config.json'), env: {} }), (error) => {
    assert.ok(error instanceof ConfigValidationError);
    assert.deepEqual(error.issues.map((i) => i.path).sort(), ['bot.owners[0]', 'bot.prefx', 'port', 'theme']);
    assert.match(error.message, /did you mean "prefix"/);
    return true;
  });
});

test('requires missing settings and names the variable to set', async (t) => {
  const box = await sandbox(t);
  await rejects(openConfig({ schema, file: box.at('config.json'), env: {} }), 'CONFIG_INVALID', /bot\.token: is required \(set BOT_TOKEN\)/);
});

test('refuses a secret in the config file and does not print it', async (t) => {
  const box = await sandbox(t, { 'config.json': '{"bot":{"token":"super-secret-value"}}' });
  await assert.rejects(openConfig({ schema, file: box.at('config.json'), env: {} }), (error) => {
    assert.match(error.message, /must not be stored/);
    assert.doesNotMatch(error.message, /super-secret-value/);
    return true;
  });
});

test('writes secrets to .env and other settings to the config file', async (t) => {
  const box = await sandbox(t, { '.env': '# keep me\nBOT_TOKEN=first-token\nOTHER=1\n' });
  const store = await openConfig({ schema, file: box.at('config.json'), env: {} });
  await store.update({ 'bot.token': "it's a #secret", 'bot.prefix': '$' });
  assert.equal(store.values.bot.token, "it's a #secret");
  assert.equal(await box.read('.env'), '# keep me\nBOT_TOKEN="it\'s a #secret"\nOTHER=1\n');
  const file = await box.read('config.json');
  assert.doesNotMatch(file, /secret/);
  assert.deepEqual(JSON.parse(file), { $version: 1, bot: { prefix: '$' } });
});

test('does not copy environment overrides or defaults into the file', async (t) => {
  const box = await sandbox(t, { 'config.json': '{"theme":"color"}' });
  const store = await openConfig({ schema, file: box.at('config.json'), env: { BOT_TOKEN: 'abcdef', PORT: '9999' } });
  await store.set('note', 'hi');
  assert.deepEqual(JSON.parse(await box.read('config.json')), { $version: 1, theme: 'color', note: 'hi' });
  await store.set('note', undefined);
  assert.equal(store.values.note, undefined);
});

test('an invalid update writes nothing', async (t) => {
  const original = '{"theme":"color"}';
  const box = await sandbox(t, { 'config.json': original, '.env': 'BOT_TOKEN=abcdef\n' });
  const store = await openConfig({ schema, file: box.at('config.json'), env: {} });
  await rejects(store.update({ 'bot.token': 'new-token', port: 99999 }), 'CONFIG_INVALID');
  await rejects(store.set('nope', 1), 'UNKNOWN_SETTING');
  await rejects(store.set('bot.token', 'abc'), 'CONFIG_INVALID');
  assert.equal(await box.read('config.json'), original);
  assert.equal(await box.read('.env'), 'BOT_TOKEN=abcdef\n');
  assert.equal(store.values.port, 3000);
});

test('detects edits made by someone else instead of overwriting them', async (t) => {
  const box = await sandbox(t, { 'config.json': '{}' });
  const store = await openConfig({ schema, file: box.at('config.json'), env: { BOT_TOKEN: 'abcdef' } });
  await writeFile(box.at('config.json'), '{"theme":"color"}');
  await assert.rejects(store.set('port', 1), ConfigConflictError);
  await store.load();
  await store.set('port', 1);
  assert.deepEqual(JSON.parse(await box.read('config.json')), { $version: 1, theme: 'color', port: 1 });
});

test('parallel updates are all saved', async (t) => {
  const box = await sandbox(t);
  const store = await openConfig({ schema, file: box.at('config.json'), env: { BOT_TOKEN: 'abcdef' } });
  await Promise.all([store.set('port', 1), store.set('theme', 'color'), store.set('note', 'x'), store.set('bot.prefix', '#')]);
  assert.deepEqual(JSON.parse(await box.read('config.json')), { $version: 1, port: 1, theme: 'color', note: 'x', bot: { prefix: '#' } });
  assert.deepEqual(await readdir(box.dir), ['config.json']);
});

test('reads and writes TOML', async (t) => {
  const box = await sandbox(t, { 'config.toml': 'port = 80\n[bot]\nprefix = "~"\nowners = ["12345678901234567"]\n' });
  const options = { schema, file: box.at('config.toml'), env: { BOT_TOKEN: 'abcdef' } };
  const store = await openConfig(options);
  assert.equal(store.values.port, 80);
  await store.set('theme', 'color');
  const again = await openConfig(options);
  assert.deepEqual(JSON.parse(JSON.stringify(again.values)), JSON.parse(JSON.stringify(store.values)));
  assert.equal(again.values.bot.prefix, '~');
});

test('migrates an old file after backing it up', async (t) => {
  const old = '{"commandPrefix":"?","junk":1}';
  const box = await sandbox(t, { 'config.json': old });
  const store = await openConfig({
    schema, file: box.at('config.json'), env: { BOT_TOKEN: 'abcdef' }, version: 3,
    migrations: { 1: { rename: { commandPrefix: 'bot.prefix' }, remove: ['junk'] }, 2: (data) => { data.port = 81; } },
  });
  assert.equal(store.values.bot.prefix, '?');
  assert.deepEqual(JSON.parse(await box.read('config.json')), { $version: 3, bot: { prefix: '?' }, port: 81 });
  const [backup] = await store.listBackups();
  assert.equal(await readFile(backup.file, 'utf8'), old);
});

test('refuses missing migrations and files from a newer version', async (t) => {
  const box = await sandbox(t, { 'config.json': '{}', 'new.json': '{"$version":9}' });
  const env = { BOT_TOKEN: 'abcdef' };
  await rejects(openConfig({ schema, file: box.at('config.json'), env, version: 2 }), 'NO_MIGRATION');
  await rejects(openConfig({ schema, file: box.at('new.json'), env, version: 2 }), 'NEWER_VERSION');
  assert.equal(await box.read('config.json'), '{}');
  await rejects(migrate({ a: 1, b: 2 }, 1, 2, { 1: { rename: { a: 'b' } } }), 'MIGRATION_CONFLICT');
});

test('backs up, limits the number kept, and restores', async (t) => {
  const box = await sandbox(t, { 'config.json': '{"port":10}' });
  const store = await openConfig({ schema, file: box.at('config.json'), env: { BOT_TOKEN: 'abcdef' }, keepBackups: 3 });
  const first = await store.backup();
  await store.set('port', 20);
  await store.restore(first.id);
  assert.equal(store.values.port, 10);
  await writeFile(path.join(box.dir, 'Backups', 'config.notes.json'), 'mine');
  for (let i = 0; i < 5; i++) await store.backup();
  assert.equal((await store.listBackups()).length, 3);
  assert.equal(await readFile(path.join(box.dir, 'Backups', 'config.notes.json'), 'utf8'), 'mine');
  await rejects(store.restore('../../config'), 'BAD_BACKUP_ID');
});

test('init never changes files that already exist', async (t) => {
  const box = await sandbox(t, { '.env': 'BOT_TOKEN=mine\n' });
  const result = await new ConfigStore({ schema, file: box.at('config.json'), env: {} }).init();
  assert.deepEqual(result.kept, [box.at('.env')]);
  assert.equal(await box.read('.env'), 'BOT_TOKEN=mine\n');
  assert.match(await box.read('.env.example'), /^BOT_TOKEN=$/m);
  assert.deepEqual(JSON.parse(await box.read('config.json')), { $version: 1, bot: { prefix: '!', owners: [] }, port: 3000, theme: 'mono' });
});

test('rejects prototype pollution in files, updates and migrations', async (t) => {
  const box = await sandbox(t, { 'config.json': '{"__proto__":{"polluted":true}}', 'b.json': '{"bot":{"constructor":{"prototype":{"polluted":true}}}}', 'c.toml': '[__proto__]\npolluted = true\n' });
  const env = { BOT_TOKEN: 'abcdef' };
  for (const file of ['config.json', 'b.json']) await rejects(openConfig({ schema, file: box.at(file), env }), 'UNSAFE_KEY');
  await assert.rejects(openConfig({ schema, file: box.at('c.toml'), env }));
  await rejects(migrate({}, 1, 2, { 1: { set: { '__proto__.polluted': true } } }), 'UNSAFE_KEY');
  assert.equal({}.polluted, undefined);
});

test('reports broken schemas', () => {
  assert.throws(() => assertSchema(s.object({ a: s.string({ secret: true }) })), /needs an env name/);
  assert.throws(() => assertSchema(s.object({ a: s.string({ env: 'X' }), b: s.string({ env: 'X' }) })), /already used by a/);
  assert.throws(() => assertSchema(s.object({ a: s.number({ default: 'x' }) })), /expected a number/);
  assert.throws(() => assertSchema({ type: 'object', properties: { a: { type: 'date' } } }), /needs a type/);
});

test('validates lists of objects', () => {
  const list = s.object({ panels: s.array(s.object({ id: s.string(), size: s.integer({ optional: true }) }), { maxItems: 2 }) });
  assert.deepEqual(validate(list, { panels: [{ id: 'a' }] }), { panels: [{ id: 'a' }] });
  assert.throws(() => validate(list, { panels: [{ size: 1.5 }, { id: 'b', x: 1 }, { id: 'c' }] }), (e) => {
    assert.deepEqual(e.issues.map((i) => i.path), ['panels', 'panels[0].id', 'panels[0].size', 'panels[1].x']);
    return true;
  });
});

test('.env values survive a round trip and Node reads the same text', () => {
  const samples = ['plain', '', 'two words', '#hash', "it's", 'say "hi"', 'a\\nb', 'line1\nline2', "both ' and \"", 'x=y=z', '$HOME', ' padded ', 'عربي'];
  let text = '# header\r\nFIRST=1\r\n';
  samples.forEach((value, i) => { text = updateEnv(text, { [`V${i}`]: value }); });
  assert.ok(text.startsWith('# header\r\nFIRST=1\r\n'));
  const mine = parseEnv(text);
  const node = nodeParseEnv(text.replaceAll('\r\n', '\n'));
  samples.forEach((value, i) => { assert.equal(mine[`V${i}`], value); assert.equal(node[`V${i}`], value); });
  assert.throws(() => updateEnv('', { A: `'"\`` }), /every quote style/);
  assert.throws(() => updateEnv('', { 'A\nB': 'x' }), /not a valid/);
});

test('a value cannot inject another variable', () => {
  const text = updateEnv('', { NAME: 'x\nADMIN=true' });
  assert.deepEqual({ ...parseEnv(text) }, { NAME: 'x\nADMIN=true' });
  assert.deepEqual({ ...nodeParseEnv(text) }, { NAME: 'x\nADMIN=true' });
});

test('atomic write replaces the file, keeps permissions tight and leaves no temporary files', async (t) => {
  const box = await sandbox(t, { a: 'old' });
  await writeFileAtomic(box.at('a'), 'new', 0o600);
  assert.equal(await box.read('a'), 'new');
  if (process.platform !== 'win32') assert.equal((await stat(box.at('a'))).mode & 0o777, 0o600);
  assert.deepEqual(await readdir(box.dir), ['a']);
});

test('JSON Schema export omits secrets', () => {
  const json = toJsonSchema(schema);
  assert.equal(json.properties.bot.properties.token, undefined);
  assert.deepEqual(json.properties.port, { type: 'integer', default: 3000, minimum: 1, maximum: 65535 });
  assert.equal(json.additionalProperties, false);
});

test('wizard asks only for what is missing, repeats bad answers and hides secrets', async () => {
  const input = new PassThrough();
  const output = new PassThrough();
  const prompter = createPrompter(input, output);
  input.write('abc\n\nlong-enough\n');
  const answers = await runWizard({ schema, prompter, current: (key) => (key === 'bot.token' ? undefined : 'set') });
  prompter.close();
  assert.deepEqual(answers, { 'bot.token': 'long-enough' });
  const screen = output.read().toString();
  assert.match(screen, /Bot token/);
  assert.match(screen, /at least 5 characters/);
  assert.doesNotMatch(screen, /long-enough/);
});

test('wizard stops cleanly when input ends', async () => {
  const input = new PassThrough();
  const prompter = createPrompter(input, new PassThrough());
  input.end();
  await rejects(runWizard({ schema, prompter, current: () => undefined }), 'CANCELLED');
});
