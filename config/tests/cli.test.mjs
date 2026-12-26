import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const cli = path.resolve(import.meta.dirname, '../dist/esm/cli.js');
const schemaFile = JSON.stringify({
  version: 1,
  properties: {
    bot: { type: 'object', properties: { token: { type: 'string', secret: true, env: 'DW_TEST_TOKEN', description: 'Token' }, prefix: { type: 'string', default: '!' } } },
    name: { type: 'string' },
  },
});

async function project(t) {
  const cwd = await mkdtemp(path.join(tmpdir(), 'dw-config-cli-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  await writeFile(path.join(cwd, 'config.schema.json'), schemaFile);
  const run = (args, input) => new Promise((resolve) => {
    const child = execFile(process.execPath, [cli, ...args], { cwd }, (error, stdout, stderr) => resolve({ code: error?.code ?? 0, stdout, stderr }));
    child.stdin.end(input ?? '');
  });
  return { cwd, run, read: (name) => readFile(path.join(cwd, name), 'utf8') };
}

test('init, setup, doctor, get, set, backup and restore work end to end', async (t) => {
  const { run, read } = await project(t);
  assert.match((await run(['init'])).stdout, /created {2}config\.json/);
  const before = await run(['doctor']);
  assert.equal(before.code, 1);
  assert.match(before.stdout, /bot\.token: is required \(set DW_TEST_TOKEN\)/);

  const setup = await run(['setup'], 'token-value\nZajel\n');
  assert.equal(setup.code, 0, setup.stderr);
  assert.doesNotMatch(setup.stdout, /token-value/);
  assert.match(await read('.env'), /^DW_TEST_TOKEN=token-value$/m);
  assert.equal(JSON.parse(await read('config.json')).name, 'Zajel');
  assert.equal((await run(['doctor'])).code, 0);

  assert.equal((await run(['get', 'bot.token'])).stdout.trim(), '********');
  assert.doesNotMatch((await run(['get', 'bot'])).stdout, /token-value/);
  const id = (await run(['backup'])).stdout.trim();
  assert.equal((await run(['set', 'bot.prefix=?', 'name=a=b'])).code, 0);
  assert.equal((await run(['get', 'name'])).stdout.trim(), 'a=b');
  assert.equal((await run(['restore', id])).code, 0);
  assert.equal((await run(['get', 'bot.prefix'])).stdout.trim(), '!');
  assert.equal((await run(['json-schema'])).code, 0);
});

test('bad usage exits with 1 and a readable message', async (t) => {
  const { run } = await project(t);
  for (const args of [['nope'], ['set', 'name'], ['set', 'x=1'], ['restore'], ['restore', '..'], ['--schema', 'missing.json', 'doctor'], ['--wrong']]) {
    const { code, stderr } = await run(args);
    assert.equal(code, 1, args.join(' '));
    assert.doesNotMatch(stderr, /\n\s+at /, `stack trace shown for ${args.join(' ')}`);
  }
});
