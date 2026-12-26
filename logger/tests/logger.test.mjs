import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { Writable } from 'node:stream';
import { createLogger, withContext, consoleTransport, fileTransport, memoryTransport, prettyFormat, Redactor } from '../dist/esm/index.js';

const alnum = (n) => randomBytes(n).toString('hex').slice(0, n);
const folder = async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'dw-logger-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
};
const capture = async (use, options = {}) => {
  const memory = memoryTransport();
  const logger = createLogger({ level: 'trace', transports: [memory], ...options });
  await use(logger);
  await logger.close();
  return memory.records;
};

test('filters by logger level and transport level', async () => {
  const all = memoryTransport();
  const errors = memoryTransport({ level: 'error' });
  const logger = createLogger({ level: 'debug', transports: [all, errors] });
  for (const level of ['trace', 'debug', 'info', 'warn', 'error', 'fatal']) logger[level](level);
  logger.level = 'fatal';
  logger.error('hidden');
  await logger.flush();
  assert.deepEqual(all.records.map((r) => r.message), ['debug', 'info', 'warn', 'error', 'fatal']);
  assert.deepEqual(errors.records.map((r) => r.message), ['error', 'fatal']);
  assert.throws(() => { logger.level = 'loud'; }, RangeError);
});

test('combines async context, logger context and call data', async () => {
  const records = await capture(async (root) => {
    const log = root.child({ name: 'music', context: { guild: 'g1' } }).child({ name: 'queue' });
    await Promise.all(['a', 'b'].map((id) => withContext({ request: id }, async () => {
      await delay(id === 'a' ? 10 : 1);
      withContext({ step: 2 }, () => log.info('played', { guild: 'g2' }));
    })));
    log.info('outside');
  }, { name: 'app' });
  assert.deepEqual(records.map((r) => r.data).sort((x, y) => String(x.request).localeCompare(String(y.request))), [{ request: 'a', step: 2, guild: 'g2' }, { request: 'b', step: 2, guild: 'g2' }, { guild: 'g1' }]);
  assert.equal(records[0].logger, 'app:music:queue');
});

test('hides secrets by key name, in text, in errors and in keys', async () => {
  const secret = `ghp_${alnum(36)}`;
  const discord = `${Buffer.from('123456789012345678').toString('base64url')}.${alnum(6)}.${alnum(38)}`;
  const [record] = await capture((log) => log.error(`using ${secret}`, {
    password: 'p1', headers: { Authorization: 'Bearer p2-abcdefghijklmnop', 'Set-Cookie': 'p3' }, API_KEY: 'p4', list: [{ botToken: 'p5' }], text: `Bot ${discord}`,
    url: new URL('https://user:p6-word@example.com/x'), map: new Map([['clientSecret', 'p7']]), [secret]: 1, // env-guard-ignore: made-up value
    failure: new Error(`bad ${secret}`, { cause: Object.assign(new Error('inner'), { token: 'p8', note: secret }) }),
    maxTokens: 5, input_tokens: 9, tokenizer: 'ok', custom_field: 'p9',
  }), { redact: { keys: ['customField'] } });
  const text = JSON.stringify(record);
  for (const hidden of [secret, discord, 'p1', 'p2-', 'p3', 'p4', 'p5', 'p6-', 'p7', 'p8', 'p9']) assert.ok(!text.includes(hidden), `${hidden.slice(0, 4)} leaked`);
  assert.equal(record.data.maxTokens, 5);
  assert.equal(record.data.input_tokens, 9);
  assert.equal(record.data.tokenizer, 'ok');
});

test('serializes difficult values without throwing', async () => {
  const cyclic = { name: 'x' };
  cyclic.self = cyclic;
  const shared = { ok: 1 };
  const deep = {};
  let node = deep;
  for (let i = 0; i < 50; i++) node = node.next = {};
  const [a, b, c] = await capture((log) => {
    log.info('a', { cyclic, both: [shared, shared], big: 10n, nan: NaN, date: new Date(0), bad: new Date(NaN), fn: () => 1, buffer: Buffer.alloc(9), deep, undef: undefined, many: Array(150).fill(1), get boom() { throw new Error('no'); } });
    log.info('b', new Proxy({}, { ownKeys() { throw new Error('trap'); } }));
    log.info('c', JSON.parse('{"__proto__":{"polluted":1}}'));
  });
  assert.equal(a.data.cyclic.self, '[circular]');
  assert.deepEqual(a.data.both, [{ ok: 1 }, { ok: 1 }]);
  assert.deepEqual([a.data.big, a.data.nan, a.data.date, a.data.bad, a.data.buffer], ['10', 'NaN', '1970-01-01T00:00:00.000Z', 'Invalid Date', '[binary 9 bytes]']);
  assert.equal(a.data.many.length, 101);
  assert.match(JSON.stringify(a.data.deep), /\[object\]/);
  assert.ok(b.data.note);
  assert.equal({}.polluted, undefined);
  assert.ok(c);
});

test('a getter that throws loses only that call\'s unreadable data', async () => {
  const [record] = await capture((log) => log.info('x', { nested: { ok: 1, get bad() { throw new Error('no'); } } }));
  assert.deepEqual(record.data.nested, { ok: 1, bad: '[unreadable]' });
});

test('records error causes and aggregate errors', async () => {
  const [record] = await capture((log) => log.error('failed', new AggregateError([new TypeError('one')], 'many', { cause: new Error('root') })));
  assert.equal(record.data.error.message, 'many');
  assert.equal(record.data.error.cause.message, 'root');
  assert.equal(record.data.error.errors[0].name, 'TypeError');
});

test('copies data at call time', async () => {
  const state = { count: 1 };
  const [record] = await capture((log) => { log.info('x', state); state.count = 2; });
  assert.equal(record.data.count, 1);
});

test('text cannot forge log lines or terminal colors', () => {
  const line = prettyFormat()({ time: new Date(0).toISOString(), level: 'info', message: 'hi\n00:00 ERROR forged \x1b[31m', data: { note: 'a\r\nb', error: { name: 'E', message: 'x\u001b[2J' } } });
  assert.equal(line.split('\n').length, 2);
  assert.ok(!line.includes('\x1b') && !line.includes('\r'));
});

test('console uses JSON when the output is not a terminal', async () => {
  let output = '';
  const stream = new Writable({ write(chunk, _e, done) { output += chunk; done(); } });
  const logger = createLogger({ transports: [consoleTransport({ stream })] });
  logger.info('hello', { a: 1 });
  await logger.close();
  assert.deepEqual({ ...JSON.parse(output), time: 0 }, { time: 0, level: 'info', message: 'hello', data: { a: 1 } });
});

test('a full queue drops the oldest records and says how many', async () => {
  const seen = [];
  const slow = { name: 'slow', async write(records) { await delay(5); seen.push(...records); } };
  const logger = createLogger({ transports: [slow], queueLimit: 10 });
  for (let i = 0; i < 25; i++) logger.info(String(i));
  await logger.close();
  assert.match(seen[0].message, /^15 log record/);
  assert.deepEqual(seen.slice(1).map((r) => r.message), Array.from({ length: 10 }, (_, i) => String(i + 15)));
  assert.equal(logger.stats()[0].dropped, 15);
});

test('a failing transport does not affect others or the caller', async () => {
  const errors = [];
  const good = memoryTransport();
  let calls = 0;
  const flaky = { name: 'flaky', write() { if (calls++ === 0) throw new Error('disk full'); } };
  const logger = createLogger({ transports: [flaky, good], onTransportError: (e, name) => { errors.push([name, e.message]); throw new Error('handler'); } });
  logger.info('1');
  await logger.flush();
  logger.info('2');
  await logger.close();
  logger.info('after close');
  assert.deepEqual(errors, [['flaky', 'disk full']]);
  assert.equal(good.records.length, 2);
  assert.deepEqual(logger.stats().map((s) => [s.written, s.failed]), [[1, 1], [2, 0]]);
});

test('file rotation loses nothing and keeps files within the size limit', async (t) => {
  const dir = await folder(t);
  const logger = createLogger({ transports: [fileTransport({ file: path.join(dir, 'app.log'), maxBytes: 2000, maxFiles: 1000 })] });
  for (let i = 0; i < 300; i++) { logger.info(`m${i}`, { عربي: 'نص' }); if (i % 50 === 0) await logger.flush(); }
  await logger.close();
  const files = await readdir(dir);
  assert.ok(files.length > 10);
  const messages = [];
  for (const file of files) {
    const text = await readFile(path.join(dir, file), 'utf8');
    assert.ok(Buffer.byteLength(text) <= 2000, file);
    messages.push(...text.trim().split('\n').map((line) => JSON.parse(line).message));
  }
  assert.deepEqual(messages.sort(), Array.from({ length: 300 }, (_, i) => `m${i}`).sort());
});

test('retention removes only this transport\'s own old files', async (t) => {
  const dir = await folder(t);
  await writeFile(path.join(dir, 'app.notes.log'), 'mine');
  await writeFile(path.join(dir, 'app.20200101T000000000Z.log'), 'old');
  await utimes(path.join(dir, 'app.20200101T000000000Z.log'), new Date(0), new Date(0));
  const logger = createLogger({ transports: [fileTransport({ file: path.join(dir, 'app.log'), maxBytes: 150, maxFiles: 3, maxAgeDays: 1 })] });
  for (let i = 0; i < 20; i++) logger.info('message number', { i });
  await logger.close();
  const files = await readdir(dir);
  assert.ok(files.includes('app.notes.log'));
  assert.ok(!files.includes('app.20200101T000000000Z.log'));
  assert.equal(files.length, 5);
});

test('starts a new file when the existing one is from an earlier day, and appends otherwise', async (t) => {
  const dir = await folder(t);
  const file = path.join(dir, 'app.log');
  const write = async (message) => { const logger = createLogger({ transports: [fileTransport({ file })] }); logger.info(message); await logger.close(); };
  await write('one');
  await write('two');
  assert.equal((await readFile(file, 'utf8')).trim().split('\n').length, 2);
  await utimes(file, new Date(0), new Date(0));
  await write('three');
  assert.equal((await readdir(dir)).length, 2);
  assert.equal(JSON.parse(await readFile(file, 'utf8')).message, 'three');
});

test('redaction stays fast on hostile input', () => {
  const redactor = new Redactor();
  const started = performance.now();
  for (const unit of ['a', 'eyJ', '-----BEGIN ', 'a.b', 'x://', 'Bearer ', 'discord.com/api/webhooks/']) redactor.text(unit.repeat(Math.ceil(200_000 / unit.length)));
  assert.ok(performance.now() - started < 10_000, `took ${performance.now() - started}ms`);
});
