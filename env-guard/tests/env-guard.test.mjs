import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { guardEnv, EnvGuardError, scanText, scanPaths, scanStaged, installHook, IgnoreList, createExample, readEnvEntries, diagnose } from '../dist/esm/index.js';

// Every sample is generated at run time, so this file never contains anything shaped like a real credential.
const alnum = (n) => { let out = ''; while (out.length < n) out += randomBytes(n).toString('base64').replace(/[^A-Za-z0-9]/g, ''); return out.slice(0, n); };
const digits = (n) => `1${Array.from({ length: n - 1 }, () => Math.floor(Math.random() * 10)).join('')}`;
const discordToken = () => `${Buffer.from(digits(19)).toString('base64url')}.${alnum(6)}.${alnum(38)}`;
const b64 = (v) => Buffer.from(JSON.stringify(v)).toString('base64url');
const samples = {
  'discord-bot-token': discordToken,
  'discord-webhook': () => `https://discord.com/api/webhooks/${digits(19)}/${alnum(68)}`,
  'github-token': () => `ghp_${alnum(36)}`,
  'npm-token': () => `npm_${alnum(36)}`,
  'anthropic-key': () => `sk-ant-api03-${alnum(80)}`,
  'openai-key': () => `sk-proj-${alnum(60)}`,
  'aws-access-key': () => `AKIA${Array.from({ length: 16 }, () => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'[Math.floor(Math.random() * 32)]).join('')}`,
  'google-api-key': () => `AIza${alnum(35)}`,
  'slack-token': () => `xoxb-${digits(12)}-${alnum(24)}`,
  'stripe-key': () => `sk_live_${alnum(24)}`,
  jwt: () => `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: '1234567890' })}.${alnum(43)}`,
  'private-key': () => `-----BEGIN ${'RSA '}PRIVATE KEY-----`,
};

async function folder(t, files = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), 'dw-guard-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const [name, text] of Object.entries(files)) { await mkdir(path.dirname(path.join(dir, name)), { recursive: true }); await writeFile(path.join(dir, name), text); }
  return dir;
}
async function repo(t, files) {
  const dir = await folder(t, files);
  execFileSync('git', ['init', '-q'], { cwd: dir });
  for (const [k, v] of [['user.name', 'Test'], ['user.email', 'test@example.invalid'], ['core.autocrlf', 'false']]) execFileSync('git', ['config', k, v], { cwd: dir });
  return dir;
}

test('detects each supported credential and never prints it', () => {
  for (const [rule, make] of Object.entries(samples)) {
    for (let i = 0; i < 25; i++) {
      const secret = make();
      const found = scanText(`line one\nconst value = "${secret}";`, 'a.js');
      assert.equal(found.length, 1, rule);
      assert.equal(found[0].rule, rule);
      assert.deepEqual([found[0].line, found[0].column], [2, 16]);
      assert.ok(!JSON.stringify(found).includes(secret), `${rule} leaked`);
    }
  }
});

test('finds passwords in URLs and generic assignments', () => {
  assert.equal(scanText(`postgres://admin:${alnum(12)}@db.internal/app`)[0].rule, 'url-credentials');
  assert.equal(scanText(`client_secret: ${alnum(20)}7a`)[0].rule, 'generic-secret');
  assert.equal(scanText(`"apiKey": "${alnum(20)}7a"`)[0].rule, 'generic-secret');
});

test('ignores ordinary code, placeholders and identifiers', () => {
  const clean = [
    'BOT_TOKEN=', 'TOKEN=your-token-goes-here-123', 'token: process.env.BOT_TOKEN_NUMBER_1', 'password = "changeme"', 'const token = tokens.get(interaction.guildId)',
    'secret: "xxxxxxxxxxxxxxxxxxxx"', 'https://discord.com/api/webhooks/{id}/{token}', 'https://user:password@example.com', 'api_key = "${API_KEY_PRODUCTION_1}"',
    '"integrity": "sha512-abcdefghijklmnop"', 'aaaaaaaaaaaaaaaaaaaaaaaa.bbbbbb.ccccccccccccccccccccccccccc', 'sk-learn-is-a-library',
  ];
  for (const line of clean) assert.deepEqual(scanText(line), [], line);
});

test('supports inline ignores, fingerprints and path globs', async (t) => {
  const secret = samples['github-token']();
  assert.equal(scanText(`${secret} // env-guard-ignore`).length, 0);
  const [{ fingerprint }] = scanText(secret);
  assert.equal(scanText(secret, 'x', { ignore: new IgnoreList(`${fingerprint} # test key`) }).length, 0);
  const cwd = await folder(t, { 'a/b/key.txt': secret, 'a/keep.txt': secret, 'fixtures/x.txt': secret, 'node_modules/m/i.js': secret });
  const found = async (rules) => (await scanPaths(['.'], { cwd, ignore: new IgnoreList(rules) })).findings.map((f) => f.file);
  assert.deepEqual(await found(''), ['a/b/key.txt', 'a/keep.txt', 'fixtures/x.txt']);
  assert.deepEqual(await found('fixtures/\nkey.txt'), ['a/keep.txt']);
  assert.deepEqual(await found('a/**/*.txt'), ['fixtures/x.txt']);
});

test('scans UTF-16 files, skips binaries and reports oversized files', async (t) => {
  const secret = samples['npm-token']();
  const cwd = await folder(t, { 'utf16.txt': Buffer.from(`\ufeffkey ${secret}`, 'utf16le'), 'image.bin': Buffer.concat([Buffer.from([0, 1, 2]), Buffer.from(secret)]), 'big.txt': `${secret}\n${'a'.repeat(5000)}` });
  const report = await scanPaths(['.'], { cwd, maxFileBytes: 4000 });
  assert.deepEqual(report.findings.map((f) => f.file), ['utf16.txt']);
  assert.deepEqual(report.skipped, [{ file: 'big.txt', reason: 'too large' }]);
});

test('stays fast on hostile single-line input and finds secrets across chunk edges', () => {
  const started = performance.now();
  for (const unit of ['a', 'token=', 'eyJ', 'x://a:', '-----BEGIN ', 'secret_', 'sk-']) scanText(unit.repeat(Math.ceil(1_000_000 / unit.length)));
  assert.ok(performance.now() - started < 20_000);
  const secret = samples['github-token']();
  for (const at of [7600, 7700, 8150, 8191, 16000]) {
    const found = scanText(`${' '.repeat(at)}${secret} tail${' '.repeat(9000)}`);
    assert.deepEqual(found.map((f) => f.column), [at + 1]);
  }
});

test('guardEnv returns typed values and applies defaults', () => {
  const env = guardEnv({
    TOKEN: { type: 'discord-token', secret: true }, PORT: { type: 'port', default: 3000 }, DEBUG: { type: 'boolean' }, MODE: { type: 'enum', values: ['dev', 'live'] },
    OWNER: { type: 'snowflake' }, SITE: { type: 'url' }, NOTE: { optional: true },
  }, { TOKEN: discordToken(), DEBUG: 'yes', MODE: 'dev', OWNER: digits(18), SITE: 'https://example.com', NOTE: '' });
  assert.equal(env.PORT, 3000);
  assert.equal(env.DEBUG, true);
  assert.equal(env.NOTE, undefined);
  assert.throws(() => { env.PORT = 1; }, TypeError);
});

test('guardEnv reports all problems without revealing values', () => {
  const bad = 'hunter2-value';
  assert.throws(() => guardEnv({ A: {}, B: { type: 'port' }, C: { type: 'url' }, D: { type: 'discord-token' }, E: { type: 'integer', max: 5 }, F: { type: 'enum', values: ['x'] }, G: { pattern: /^\d+$/g }, H: { type: 'port' } },
    { B: bad, C: 'ftp://hunter2-value', D: bad, E: '6', F: bad, G: bad, H: '70000' }), (error) => {
    assert.ok(error instanceof EnvGuardError);
    assert.deepEqual(error.problems.map((p) => p.name), ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']);
    assert.doesNotMatch(error.message, /hunter2/);
    return true;
  });
});

test('createExample removes every value, including in comments and multi-line values', () => {
  const secret = samples['github-token']();
  const text = `# Bot settings\nTOKEN=${secret}\n# OLD_TOKEN=${secret}\n# rotate ${secret}\nexport NAME="Zajel" # label\nKEY="-----BEGIN\nabc123\n-----END"\nstray ${secret}\nTOKEN=again\n`;
  assert.equal(createExample(text), '# Bot settings\nTOKEN=\n# OLD_TOKEN=\nNAME=\nKEY=\n');
  assert.deepEqual(readEnvEntries('A=1\nB="x\ny"\nC=3').map((e) => [e.name, e.line]), [['A', 1], ['B', 2], ['C', 4]]);
});

test('scanStaged checks the staged version, not the working copy', async (t) => {
  const secret = samples['github-token']();
  const cwd = await repo(t, { 'ملف.txt': secret, '[a]b.txt': secret, 'clean.txt': 'hello' });
  execFileSync('git', ['add', '-A'], { cwd });
  await writeFile(path.join(cwd, 'ملف.txt'), 'removed on disk only');
  await writeFile(path.join(cwd, 'unstaged.txt'), secret);
  const report = await scanStaged(cwd);
  assert.deepEqual(report.findings.map((f) => f.file).sort(), ['[a]b.txt', 'ملف.txt']);
  assert.equal(report.scanned, 3);
});

test('the installed hook blocks a commit that contains a secret', async (t) => {
  const cwd = await repo(t, { 'app.js': `const key = "${samples['npm-token']()}";` });
  assert.equal((await installHook(cwd)).status, 'created');
  assert.equal((await installHook(cwd)).status, 'present');
  // Stand in for an installed copy so the hook resolves this build through npx --no-install.
  // Paths go through the environment because .cmd files cannot hold non-ASCII text reliably.
  const env = { ...process.env, DW_NODE: process.execPath, DW_CLI: path.resolve(import.meta.dirname, '../dist/esm/cli.js') };
  const bin = path.join(cwd, 'node_modules', '.bin');
  await mkdir(bin, { recursive: true });
  await writeFile(path.join(bin, 'destructwar-env-guard'), '#!/bin/sh\nexec "$DW_NODE" "$DW_CLI" "$@"\n');
  await writeFile(path.join(bin, 'destructwar-env-guard.cmd'), '@"%DW_NODE%" "%DW_CLI%" %*\r\n');
  await chmod(path.join(bin, 'destructwar-env-guard'), 0o755);
  await writeFile(path.join(cwd, 'package.json'), '{"name":"x","version":"1.0.0"}');
  const commit = () => new Promise((resolve) => execFile('git', ['commit', '-qm', 'x'], { cwd, env }, (error, stdout, stderr) => resolve({ code: error?.code ?? 0, out: stdout + stderr })));
  execFileSync('git', ['add', 'app.js', 'package.json'], { cwd });
  const blocked = await commit();
  assert.equal(blocked.code, 1, blocked.out);
  assert.match(blocked.out, /app\.js:1:14 {2}npm access token/);
  await writeFile(path.join(cwd, 'app.js'), 'const key = process.env.KEY;');
  execFileSync('git', ['add', 'app.js'], { cwd });
  const allowed = await commit();
  assert.equal(allowed.code, 0, allowed.out);
});

test('installHook leaves an existing hook alone unless asked to extend it', async (t) => {
  const cwd = await repo(t, {});
  const hook = path.join(cwd, '.git', 'hooks', 'pre-commit');
  await mkdir(path.dirname(hook), { recursive: true });
  await writeFile(hook, '#!/bin/sh\necho mine\nexit 0\n');
  assert.equal((await installHook(cwd)).status, 'blocked');
  assert.equal(await readFile(hook, 'utf8'), '#!/bin/sh\necho mine\nexit 0\n');
  assert.equal((await installHook(cwd, { append: true })).status, 'appended');
  assert.match(await readFile(hook, 'utf8'), /^#!\/bin\/sh\n# env-guard[^\n]*\nnpx [^\n]*\necho mine\nexit 0\n$/);
});

test('diagnose finds tracked files, missing names and leaked examples', async (t) => {
  const secret = samples['github-token']();
  const cwd = await repo(t, { '.env': `A=${secret}\nA=2\nB=\n`, '.env.example': `A=${secret}\nC=\n` });
  const messages = async () => (await diagnose(cwd)).filter((d) => d.level === 'error').map((d) => d.message);
  assert.ok((await messages()).some((m) => /not covered by \.gitignore/.test(m)));
  execFileSync('git', ['add', '-f', '.env'], { cwd });
  await writeFile(path.join(cwd, '.gitignore'), '.env\n');
  const all = await messages();
  assert.ok(all.some((m) => /tracked by git/.test(m)));
  assert.ok(all.some((m) => /^C is listed/.test(m)));
  assert.ok(all.some((m) => /line 1 contains a real secret/.test(m)));
  assert.ok(!all.join().includes(secret));
});

test('CLI exit codes and formats', async (t) => {
  const secret = samples['github-token']();
  const cwd = await folder(t, { 'a.txt': secret, 'clean/b.txt': 'ok', '.env': 'X=1\n' });
  const cli = path.resolve(import.meta.dirname, '../dist/esm/cli.js');
  const run = (...args) => new Promise((resolve) => execFile(process.execPath, [cli, ...args], { cwd }, (error, stdout, stderr) => resolve({ code: error?.code ?? 0, stdout, stderr })));
  const [dirty, clean, json, github, badFormat, noRepo, example, again] = [
    ...await Promise.all([run('scan'), run('scan', 'clean'), run('scan', '--format', 'json'), run('scan', '--format', 'github'), run('scan', '--format', 'xml'), run('scan', '--staged')]),
    await run('example'), await run('example'),
  ];
  assert.deepEqual([dirty.code, clean.code, json.code, badFormat.code, noRepo.code, example.code, again.code], [1, 0, 1, 2, 2, 0, 2]);
  assert.equal(JSON.parse(json.stdout).findings[0].file, 'a.txt');
  assert.match(github.stdout, /^::error file=a\.txt,line=1,col=1::GitHub token/);
  for (const result of [dirty, json, github]) assert.ok(!result.stdout.includes(secret));
});

test('the package contains no network code', async () => {
  const dir = path.resolve(import.meta.dirname, '../dist/esm');
  for (const file of (await readdir(dir)).filter((f) => f.endsWith('.js'))) {
    assert.doesNotMatch(await readFile(path.join(dir, file), 'utf8'), /from '(?:node:)?(?:https?|net|tls|dgram|dns|http2)'|\bfetch\(|WebSocket/, file);
  }
});
