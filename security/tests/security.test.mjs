import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { syncBuiltinESMExports } from 'node:module';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { crc32, deflateRawSync } from 'node:zlib';
import { setTimeout as delay } from 'node:timers/promises';
import {
  isPublicAddress, checkUrl, safeFetch, resolveInside, resolveInsideReal, safeFileName, checkFile, detectFileType, inspectZip, runProcess, untrustedArgument,
  RateLimiter, ConcurrencyLimiter, withTimeout, AuditLog, InputGateway, IncidentMonitor, cleanInput, SecurityError, redactSecrets,
} from '../dist/esm/index.js';

const throwsCode = (run, code, label) => assert.throws(run, (e) => { assert.ok(e instanceof SecurityError, `${label}: ${e}`); assert.equal(e.code, code, label); return true; }, label);
const rejectsCode = (promise, code) => assert.rejects(promise, (e) => { assert.equal(e.code, code, String(e)); return true; });
const folder = async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'dw-security-'));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 5 }));
  return dir;
};

test('classifies public and internal addresses', () => {
  for (const ip of ['8.8.8.8', '1.1.1.1', '172.15.0.1', '172.32.0.1', '100.63.0.1', '2606:4700:4700::1111', '2a00:1450:4001:81b::200e']) assert.ok(isPublicAddress(ip), ip);
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255', '198.18.0.1',
    '::', '::1', '::ffff:127.0.0.1', '::ffff:8.8.8.8', '64:ff9b::7f00:1', 'fe80::1', 'fe80::1%eth0', 'fc00::1', 'fd12::1', 'ff02::1', '2002:7f00:1::', '2001::1', '2001:db8::1', 'not-an-ip', '']) assert.ok(!isPublicAddress(ip), ip);
});

test('refuses unsafe URLs, including disguised addresses', () => {
  const cases = {
    URL_PROTOCOL: ['http://example.com', 'file:///etc/passwd', 'javascript:alert(1)', 'ftp://example.com'],
    URL_CREDENTIALS: ['https://user@example.com', 'https://a:b@example.com'],
    URL_PORT: ['https://example.com:8443', 'https://example.com:22'],
    URL_INVALID: ['', 'example.com', 'https://', 'https://exa mple.com', 'https://example.com\\@evil.com', 'https://example.com/\r\nX: y'],
    ADDRESS_BLOCKED: ['https://127.0.0.1', 'https://2130706433', 'https://0x7f000001', 'https://0177.0.0.1', 'https://127.1', 'https://１２７.0.0.1', 'https://[::1]', 'https://[::ffff:127.0.0.1]', 'https://localhost', 'https://localhost.', 'https://a.localhost', 'https://db.internal', 'https://router', 'https://169.254.169.254/latest'],
  };
  for (const [code, urls] of Object.entries(cases)) for (const url of urls) throwsCode(() => checkUrl(url), code, url);
  assert.equal(checkUrl('https://example.com/a?b=c').hostname, 'example.com');
});

test('host allowlists match exactly', () => {
  const policy = { allowHosts: ['youtube.com', '*.youtube.com'] };
  for (const host of ['youtube.com', 'www.youtube.com', 'YOUTUBE.com', 'youtube.com.']) checkUrl(`https://${host}/`, policy);
  for (const host of ['evilyoutube.com', 'youtube.com.evil.com', 'example.com']) throwsCode(() => checkUrl(`https://${host}/`, policy), 'HOST_NOT_ALLOWED', host);
  throwsCode(() => checkUrl('https://youtube.com', { allowHosts: ['*.youtube.com'] }), 'HOST_NOT_ALLOWED');
});

// Sends requests for made-up public addresses to a local server, and records the address each connection was pinned to.
async function fakeInternet(t, handler) {
  const server = http.createServer(handler);
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  const original = http.request;
  const pinned = [];
  http.request = (url, options, callback) => {
    options.lookup(url.hostname, { all: true }, (_error, all) => pinned.push(all.map((a) => a.address).join()));
    const { lookup, agent, ...rest } = options;
    return original({ ...rest, agent: false, host: '127.0.0.1', port: server.address().port, path: url.pathname + url.search, headers: { ...options.headers, host: url.host } }, callback);
  };
  syncBuiltinESMExports();
  t.after(() => { http.request = original; syncBuiltinESMExports(); server.closeAllConnections(); server.close(); });
  return pinned;
}
const web = { protocols: ['http:'], resolver: async (host) => [{ address: host === 'internal.example.com' ? '10.0.0.1' : '93.184.215.14', family: 4 }] };

test('safeFetch refuses hosts that resolve to internal addresses', async () => {
  await rejectsCode(safeFetch('http://internal.example.com', web), 'ADDRESS_BLOCKED');
  await rejectsCode(safeFetch('http://mixed.example.com', { ...web, resolver: async () => [{ address: '8.8.8.8', family: 4 }, { address: '127.0.0.1', family: 4 }] }), 'ADDRESS_BLOCKED');
  await rejectsCode(safeFetch('http://empty.example.com', { ...web, resolver: async () => [] }), 'DNS_EMPTY');
});

test('safeFetch connects to the address it checked, so DNS rebinding has no effect', async (t) => {
  const pinned = await fakeInternet(t, (_req, res) => res.end('ok'));
  let lookups = 0;
  const response = await safeFetch('http://rebind.example.com/', { ...web, resolver: async () => [{ address: lookups++ ? '127.0.0.1' : '93.184.215.14', family: 4 }] });
  assert.equal(response.body.toString(), 'ok');
  assert.equal(lookups, 1);
  assert.deepEqual(pinned, ['93.184.215.14']);
});

test('safeFetch checks every redirect and drops credentials across sites', async (t) => {
  const seen = [];
  await fakeInternet(t, (req, res) => {
    seen.push([req.headers.host, req.method, req.headers.authorization, req.headers['x-api-key'], req.headers['x-note']]);
    const to = new URL(req.url, 'http://x').searchParams.get('to');
    if (to) res.writeHead(302, { location: to }).end(); else res.end('done');
  });
  const go = (to, extra) => safeFetch(`http://a.example.com/?to=${encodeURIComponent(to)}`, { ...web, headers: { Authorization: 'Bearer x', 'X-Api-Key': 'k', 'X-Note': 'n' }, ...extra });
  assert.equal((await go('http://b.example.com/')).url, 'http://b.example.com/');
  assert.deepEqual(seen, [['a.example.com', 'GET', 'Bearer x', 'k', 'n'], ['b.example.com', 'GET', undefined, undefined, 'n']]);
  await rejectsCode(go('http://internal.example.com/'), 'ADDRESS_BLOCKED');
  await rejectsCode(go('http://127.0.0.1/'), 'ADDRESS_BLOCKED');
  await rejectsCode(go('file:///etc/passwd'), 'URL_PROTOCOL');
  await rejectsCode(go('http://b.example.com/', { allowHosts: ['a.example.com'] }), 'HOST_NOT_ALLOWED');
  await rejectsCode(go('/?to=/%3Fto%3D/', { maxRedirects: 1 }), 'TOO_MANY_REDIRECTS');
  seen.length = 0;
  await go('/', { method: 'POST', body: 'data' });
  assert.deepEqual(seen.map((s) => s[1]), ['POST', 'GET']);
});

test('safeFetch enforces size, type, time and header limits', async (t) => {
  await fakeInternet(t, (req, res) => {
    if (req.url === '/slow') return;
    if (req.url === '/drip') { res.write('a'); return; }
    if (req.url === '/cut') { res.writeHead(200, { 'content-length': 100 }); res.write('a'); setTimeout(() => res.destroy(), 20); return; }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', ...(req.url === '/declared' ? { 'content-length': 5000 } : {}) });
    res.end('x'.repeat(5000));
  });
  const get = (url, extra) => safeFetch(`http://a.example.com${url}`, { ...web, ...extra });
  await rejectsCode(get('/', { maxBytes: 100 }), 'TOO_LARGE');
  await rejectsCode(get('/declared', { maxBytes: 100 }), 'TOO_LARGE');
  await rejectsCode(get('/', { contentTypes: ['application/json', 'image/*'] }), 'CONTENT_TYPE');
  assert.equal((await get('/', { contentTypes: ['text/*'] })).body.length, 5000);
  await rejectsCode(get('/slow', { timeoutMs: 80 }), 'TIMEOUT');
  await rejectsCode(get('/drip', { timeoutMs: 80 }), 'TIMEOUT');
  await rejectsCode(get('/', { timeoutMs: 80, resolver: () => new Promise(() => {}) }), 'TIMEOUT');
  await assert.rejects(get('/cut'));
  await rejectsCode(get('/', { headers: { Host: 'internal' } }), 'HEADER_BLOCKED');
  const controller = new AbortController();
  setTimeout(() => controller.abort(new Error('stopped')), 20);
  await assert.rejects(get('/slow', { signal: controller.signal }));
});

test('paths cannot leave their root on any platform', async (t) => {
  const root = await folder(t);
  assert.equal(resolveInside(root, 'a/ملف.txt'), path.join(root, 'a', 'ملف.txt'));
  for (const bad of ['', '..', '../x', 'a/../../x', 'a\\..\\..\\x', '/etc/passwd', '\\\\server\\share', 'C:\\x', 'C:x', 'a//b', './a', 'a\0.txt', 'NUL', 'con.txt', 'a/COM1', 'file.txt:stream', 'a.', 'a ', 'x'.repeat(2000)]) throwsCode(() => resolveInside(root, bad), 'PATH_BLOCKED', JSON.stringify(bad));
  const outside = await folder(t);
  await mkdir(path.join(root, 'real'));
  await symlink(outside, path.join(root, 'link'), 'junction');
  await symlink(path.join(root, 'real'), path.join(root, 'inner'), 'junction');
  await rejectsCode(resolveInsideReal(root, 'link/new.txt'), 'PATH_BLOCKED');
  assert.equal(await resolveInsideReal(root, 'inner/new/deep.txt'), path.join(root, 'inner', 'new', 'deep.txt'));
});

test('file names become safe and stay readable', () => {
  assert.equal(safeFileName('../../etc/passwd'), '_.._etc_passwd');
  assert.equal(safeFileName('تقرير 1.pdf'), 'تقرير 1.pdf');
  assert.equal(safeFileName('CON.txt'), '_CON.txt');
  for (const empty of ['', '...', '///', '\u202e']) assert.equal(safeFileName(empty), 'file');
  assert.ok(Buffer.byteLength(safeFileName('😀'.repeat(300))) <= 200);
  for (const name of ['a\u202egnp.exe', 'x:y|z', '..', 'aux', 'a'.repeat(500)]) resolveInside('/r', safeFileName(name));
});

test('identifies files by contents, not by name', () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
  assert.deepEqual(checkFile(png, { allow: ['png'], maxBytes: 100, name: 'a.PNG', mime: 'image/png; x=1' }), { extension: 'png', mime: 'image/png' });
  throwsCode(() => checkFile(Buffer.from('<script>'), { allow: ['png'], maxBytes: 100, name: 'a.png' }), 'FILE_TYPE');
  throwsCode(() => checkFile(png, { allow: ['png'], maxBytes: 100, name: 'a.jpg' }), 'FILE_MISMATCH');
  throwsCode(() => checkFile(png, { allow: ['png'], maxBytes: 100, mime: 'text/html' }), 'FILE_MISMATCH');
  throwsCode(() => checkFile(png, { allow: ['png'], maxBytes: 5 }), 'TOO_LARGE');
  throwsCode(() => checkFile(Buffer.alloc(0), { allow: ['png'], maxBytes: 5 }), 'FILE_EMPTY');
  assert.equal(detectFileType(Buffer.from('RIFF\0\0\0\0WEBP')).extension, 'webp');
  assert.equal(detectFileType(Buffer.from([0xff, 0xfb, 0x90])).extension, 'mp3');
  assert.equal(detectFileType(Buffer.from([0xff, 0xd8, 0xff, 0xe0])).extension, 'jpg');
});

function makeZip(files, { patch } = {}) {
  const parts = [];
  const directory = [];
  let offset = 0;
  for (const { name, data = '', store, mode = 0, flags = 0, claim } of files) {
    const raw = Buffer.from(data);
    const packed = store ? raw : deflateRawSync(raw);
    const label = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(flags, 6); local.writeUInt16LE(store ? 0 : 8, 8); local.writeUInt32LE(crc32(raw), 14);
    local.writeUInt32LE(packed.length, 18); local.writeUInt32LE(raw.length, 22); local.writeUInt16LE(label.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(flags, 8); central.writeUInt16LE(store ? 0 : 8, 10); central.writeUInt32LE(crc32(raw), 16);
    central.writeUInt32LE(packed.length, 20); central.writeUInt32LE(claim ?? raw.length, 24); central.writeUInt16LE(label.length, 28); central.writeUInt32LE((mode << 16) >>> 0, 38); central.writeUInt32LE(offset, 42);
    parts.push(local, label, packed);
    directory.push(central, label);
    offset += 30 + label.length + packed.length;
  }
  const dir = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(offset, 16);
  const zip = Buffer.concat([...parts, dir, end]);
  patch?.(zip, offset);
  return zip;
}

test('archives are inspected before extraction', () => {
  assert.deepEqual(inspectZip(makeZip([{ name: 'a/' , store: true }, { name: 'a/ملف.txt', data: 'hello' }])).map((e) => [e.name, e.bytes, e.directory]), [['a/', 0, true], ['a/ملف.txt', 5, false]]);
  assert.deepEqual(inspectZip(makeZip([])), []);
  for (const name of ['../x', '/etc/x', 'a\\..\\x', 'C:/x', 'a/../../x', 'nul']) throwsCode(() => inspectZip(makeZip([{ name }])), 'PATH_BLOCKED', name);
  throwsCode(() => inspectZip(makeZip([{ name: 'l', data: '/etc', mode: 0xa1ff }])), 'ZIP_LINK');
  throwsCode(() => inspectZip(makeZip([{ name: 'e', flags: 1 }])), 'ZIP_ENCRYPTED');
  throwsCode(() => inspectZip(makeZip([{ name: 'A' }, { name: 'a' }])), 'ZIP_INVALID');
  throwsCode(() => inspectZip(makeZip([{ name: 'bomb', data: Buffer.alloc(5_000_000) }])), 'ZIP_LIMIT');
  throwsCode(() => inspectZip(makeZip([{ name: 'a', data: 'x', claim: 2e9 }])), 'ZIP_LIMIT');
  throwsCode(() => inspectZip(makeZip(Array.from({ length: 5 }, (_, i) => ({ name: `f${i}` }))), { maxEntries: 4 }), 'ZIP_LIMIT');
  throwsCode(() => inspectZip(Buffer.from('PK nonsense')), 'ZIP_INVALID');
});

test('overlapping entries (zip bombs) and random damage are refused', () => {
  // One stored entry whose data contains a second complete local entry.
  const inner = makeZip([{ name: 'b', data: 'x', store: true }]).subarray(0, 32);
  const zip = makeZip([{ name: 'a', data: inner, store: true }, { name: 'b', data: 'x', store: true }], { patch: (z, dir) => z.writeUInt32LE(31, dir + 47 + 42) });
  throwsCode(() => inspectZip(zip), 'ZIP_OVERLAP');
  const good = makeZip([{ name: 'a.txt', data: 'hello world' }, { name: 'b.txt', data: 'again' }]);
  for (let i = 0; i < 5000; i++) {
    const damaged = Buffer.from(good);
    for (let j = 0; j < 3; j++) damaged[Math.floor(Math.random() * damaged.length)] = Math.floor(Math.random() * 256);
    try { inspectZip(damaged.subarray(0, i % 7 ? undefined : Math.floor(Math.random() * good.length))); } catch (error) { assert.ok(error instanceof SecurityError, error.stack); }
  }
});

test('runs allowed programs without a shell and passes arguments unchanged', async () => {
  const node = process.execPath;
  const nasty = ['a b', '"; echo hi', '$(whoami)', '`id`', '%PATH%', '& calc', '^', 'عربي', ''];
  const { stdout, code } = await runProcess(node, ['-e', 'process.stdout.write(JSON.stringify([process.argv.slice(1), Object.keys(process.env)]))', '--', ...nasty], { allow: [node], env: { ONLY: '1' } });
  const [argv, env] = JSON.parse(stdout.toString());
  assert.equal(code, 0);
  assert.deepEqual(argv, nasty);
  assert.ok(env.includes('ONLY') && !env.some((name) => /^(?:path|userprofile|home|username)$/i.test(name) && process.platform !== 'win32'));
  assert.equal((await runProcess(node, ['-e', 'process.stdin.pipe(process.stdout)'], { allow: [node], input: 'in' })).stdout.toString(), 'in');
  assert.equal((await runProcess(node, ['-e', 'process.exit(3)'], { allow: [node] })).code, 3);
});

test('refuses other programs, batch files and option-like values', async () => {
  const node = process.execPath;
  await rejectsCode(runProcess('node', [], { allow: ['node'] }), 'PROGRAM_BLOCKED');
  await rejectsCode(runProcess(path.join(path.dirname(node), 'other'), [], { allow: [node] }), 'PROGRAM_BLOCKED');
  const batch = path.resolve('x.CMD');
  await rejectsCode(runProcess(batch, [], { allow: [batch] }), 'PROGRAM_BLOCKED');
  await rejectsCode(runProcess(node, ['a\0b'], { allow: [node] }), 'ARGUMENT_BLOCKED');
  for (const value of ['-rf', '--exec=x', '/c', '@file']) throwsCode(() => untrustedArgument(value), 'ARGUMENT_BLOCKED', value);
  assert.equal(untrustedArgument('song name'), 'song name');
});

test('stops programs that run too long or print too much, with their children', async () => {
  const node = process.execPath;
  await rejectsCode(runProcess(node, ['-e', 'for(;;) process.stdout.write("x".repeat(9999))'], { allow: [node], maxOutputBytes: 50_000 }), 'TOO_LARGE');
  const dir = await mkdtemp(path.join(tmpdir(), 'dw-proc-'));
  const file = path.join(dir, 'pid');
  const script = `const c=require('child_process').spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'inherit'});require('fs').writeFileSync(${JSON.stringify(file)},String(c.pid));setInterval(()=>{},1000)`;
  await rejectsCode(runProcess(node, ['-e', script], { allow: [node], timeoutMs: 1500 }), 'TIMEOUT');
  const pid = Number(await readFile(file, 'utf8'));
  await delay(200);
  assert.throws(() => process.kill(pid, 0), 'grandchild is still running');
  await rm(dir, { recursive: true, force: true });
});

test('rate limiter slides, bounds memory and reports the wait', () => {
  let now = 0;
  const limiter = new RateLimiter({ limit: 2, windowMs: 100, maxKeys: 2, now: () => now });
  assert.deepEqual([limiter.take('a').allowed, (now = 60, limiter.take('a').allowed)], [true, true]);
  assert.deepEqual(limiter.take('a'), { allowed: false, remaining: 0, retryAfterMs: 40 });
  now = 100;
  assert.equal(limiter.take('a').allowed, true);
  assert.equal(limiter.take('a').retryAfterMs, 60);
  limiter.take('b');
  assert.equal(limiter.take('c').allowed, false);
  now = 250;
  assert.equal(limiter.take('c').allowed, true);
  assert.equal(limiter.size, 1);
  assert.throws(() => new RateLimiter({ limit: 0, windowMs: 1 }), RangeError);
});

test('concurrency limiter never exceeds its limit and survives failures', async () => {
  const limiter = new ConcurrencyLimiter(3, 20);
  let active = 0;
  let peak = 0;
  const results = await Promise.allSettled(Array.from({ length: 20 }, (_, i) => limiter.run(async () => {
    peak = Math.max(peak, ++active);
    await delay(3);
    active--;
    if (i % 4 === 0) throw new Error('x');
    return i;
  })));
  assert.equal(peak, 3);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 15);
  const small = new ConcurrencyLimiter(1, 0);
  const first = small.run(() => delay(10));
  await rejectsCode(small.run(() => 1), 'BUSY');
  await first;
  assert.equal(await small.run(() => 1), 1);
  let aborted = false;
  await rejectsCode(withTimeout((signal) => new Promise(() => { signal.addEventListener('abort', () => { aborted = true; }); }), 10), 'TIMEOUT');
  assert.ok(aborted);
});

test('audit log detects edits, removal and reordering, and continues after a restart', async (t) => {
  const file = path.join(await folder(t), 'logs', 'audit.jsonl');
  const secret = `ghp_${'a1B2'.repeat(9)}`;
  const first = new AuditLog(file, 'key');
  await Promise.all([1, 2, 3].map((n) => first.write({ action: `a${n}`, actor: 'x', allowed: true, reason: `used ${secret}` })));
  await new AuditLog(file, 'key').write({ action: 'a4', allowed: false });
  const text = await readFile(file, 'utf8');
  assert.ok(!text.includes(secret));
  assert.deepEqual(await new AuditLog(file, 'key').verify(), { valid: true, records: 4 });
  assert.equal((await new AuditLog(file, 'other').verify()).valid, false);
  const lines = text.trim().split('\n');
  const check = async (changed) => { await writeFile(file, `${changed.join('\n')}\n`); return new AuditLog(file, 'key').verify(); };
  assert.equal((await check(lines.map((l) => l.replace('"a2"', '"zz"')))).brokenAt, 2);
  assert.equal((await check([lines[0], lines[2], lines[3]])).brokenAt, 2);
  assert.equal((await check([lines[1], lines[0], lines[2]])).brokenAt, 1);
  assert.equal((await check([...lines, 'garbage'])).brokenAt, 5);
});

test('gateway applies the same checks to everyone', async (t) => {
  const audit = new AuditLog(path.join(await folder(t), 'audit.jsonl'));
  let now = 0;
  const incidents = new IncidentMonitor({ threshold: 3, windowMs: 1000, durationMs: 500, now: () => now });
  const gateway = new InputGateway({
    rename: { requires: ['manage'], limiter: new RateLimiter({ limit: 3, windowMs: 1000, now: () => now }), fields: { name: { type: 'text', max: 10 }, size: { type: 'integer', min: 1, max: 5, optional: true } } },
    status: { requires: [], fields: {}, allowDuringLockdown: true },
  }, { audit, incidents });
  const admin = { id: '1', permissions: ['manage'] };
  assert.deepEqual(await gateway.check('rename', admin, { name: '  زاجل\u202e  ' }), { name: 'زاجل' });
  await rejectsCode(gateway.check('rename', { id: '2' }, { name: 'x' }), 'FORBIDDEN');
  await rejectsCode(gateway.check('rename', admin, { name: 'x', extra: 1 }), 'INPUT_INVALID');
  await rejectsCode(gateway.check('rename', admin, { name: 'x', size: '3' }), 'INPUT_INVALID');
  await rejectsCode(gateway.check('rename', admin, { name: 'x' }), 'RATE_LIMITED');
  for (const action of ['nope', 'constructor', '__proto__']) await rejectsCode(gateway.check(action, admin, {}), 'UNKNOWN_ACTION');
  assert.equal(incidents.mode, 'lockdown');
  await rejectsCode(gateway.check('rename', admin, { name: 'x' }), 'LOCKDOWN');
  await gateway.check('status', admin, {});
  now = 2000;
  await gateway.check('rename', admin, { name: 'x' });
  assert.deepEqual(await audit.verify(), { valid: true, records: 11 });
});

test('input cleaning handles limits, control characters and prototype keys', () => {
  const fields = { note: { type: 'text', max: 5, multiline: true }, kind: { type: 'choice', values: ['a'], optional: true }, user: { type: 'snowflake', optional: true } };
  assert.deepEqual(cleanInput(fields, { note: 'a\r\nb\u0000' }), { note: 'a\nb' });
  assert.deepEqual(cleanInput(fields, { note: '😀😀😀😀😀' }), { note: '😀😀😀😀😀' });
  for (const bad of [null, [], 'x', {}, { note: '' }, { note: '\u200e'.repeat(6) }, { note: 'abcdef' }, { note: 5 }, { note: 'a', kind: 'b' }, { note: 'a', user: '123' }, JSON.parse('{"note":"a","__proto__":{"x":1}}')]) throwsCode(() => cleanInput(fields, bad), 'INPUT_INVALID', JSON.stringify(bad));
  assert.equal(redactSecrets('https://a:hunter22@x.com'), 'https://a:[redacted]@x.com'); // env-guard-ignore: made-up value
});
