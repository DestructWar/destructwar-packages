import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import dgram from 'node:dgram';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { diagnoseDns, jitter, listInterfaces, lossEstimate, measureLatency, measureSpeed, monitorStability, summarize, testHttp, toCsv, toJson } from '../dist/esm/index.js';

// Every target is a server on this computer. No test uses the internet.
const closing = []; const dir = mkdtempSync(path.join(os.tmpdir(), 'network-')); after(async () => { for (const close of closing) close(); rmSync(dir, { recursive: true, force: true }); });
const listen = (server) => new Promise((resolve) => { server.listen(0, '127.0.0.1', () => { closing.push(() => { server.close(); server.closeAllConnections?.(); }); resolve(server.address().port); }); });
const web = async (handler) => `http://127.0.0.1:${await listen(http.createServer(handler))}`;
const cli = (args, cwd = dir) => new Promise((resolve) => { execFile(process.execPath, [path.join(import.meta.dirname, '../dist/esm/cli.js'), ...args], { cwd, timeout: 20_000 }, (error, stdout, stderr) => resolve({ code: error ? error.code : 0, out: stdout, err: stderr })); });

describe('statistics', () => {
  test('known values', () => {
    assert.deepEqual(summarize([4, 1, 3, 2]), { count: 4, min: 1, mean: 2.5, median: 2.5, p95: 3.85, max: 4, deviation: 1.291 }); assert.equal(summarize([]), null); assert.equal(summarize([5]).deviation, 0);
    assert.equal(jitter([10, 14, 12]), 3); assert.equal(jitter([10, null, 20, 21]), 1, 'pairs with a lost answer are left out'); assert.equal(jitter([1]), null);
    // Wilson score interval, published example: 5 of 10 gives 23.7 % to 76.3 %.
    assert.deepEqual(lossEstimate(5, 10), { percent: 50, low: 23.7, high: 76.3 }); assert.deepEqual([lossEstimate(0, 10).low, lossEstimate(0, 10).high > 20, lossEstimate(3, 3).high, lossEstimate(0, 0)], [0, true, 100, null]);
  });
});
describe('network', { concurrency: 6 }, () => {
  test('latency: open port, closed port, no answer', async () => {
    let connections = 0; let received = 0; const port = await listen(net.createServer((socket) => { connections += 1; socket.on('data', () => { received += 1; }); socket.on('error', () => {}); })); const seen = []; const start = performance.now(); const report = await measureLatency('127.0.0.1', { port, count: 4, intervalMs: 200, onSample: (sample) => seen.push(sample) });
    assert.ok(performance.now() - start >= 580, 'keeps the pause between attempts'); await sleep(100); assert.ok(connections <= 4 && connections >= 3, `one connection for each attempt (macOS can leave out one that closed at once): ${connections}`); assert.deepEqual([received, seen.length, report.latency.count, report.loss.percent, report.dnsMs], [0, 4, 4, 0, null]); assert.ok(report.latency.median > 0 && report.latency.median < 500); assert.equal(typeof report.jitterMs, 'number');
    const probe = net.createServer(); const closed = await listen(probe); await new Promise((resolve) => { probe.close(resolve); }); const refused = await measureLatency('127.0.0.1', { port: closed, count: 1, timeoutMs: 5000 }); assert.equal(refused.samples[0].state, 'refused'); assert.ok(refused.latency);
  });
  test('limits: no scans, no floods, no wrong input', async () => {
    for (const host of ['10.0.0.0/24', '10.0.0.*', '10.0.0.1-20', 'a.com,b.com', 'https://a.com', 'a b', '', '-x']) await assert.rejects(measureLatency(host, { count: 1 }), { code: 'INVALID_TARGET' }, host);
    await assert.rejects(measureLatency('localhost', { intervalMs: 10 }), { code: 'LIMIT' }); await assert.rejects(measureLatency('localhost', { count: 1e6 }), { code: 'LIMIT' }); await assert.rejects(measureLatency('localhost', { port: NaN }), { code: 'LIMIT' }); await assert.rejects(monitorStability('localhost', { durationMs: 1e4, intervalMs: 100 }), { code: 'LIMIT' }); await assert.rejects(measureLatency('name.invalid', { count: 1 }), { code: 'NOT_FOUND' });
    await assert.rejects(testHttp('ftp://example.com'), { code: 'INVALID_TARGET' }); await assert.rejects(testHttp('http://user:secret@127.0.0.1/'), (error) => error.code === 'INVALID_TARGET' && !error.message.includes('secret'));
  });
  test('an aborted measurement keeps what it has', async () => { const port = await listen(net.createServer((socket) => socket.on('error', () => {}))); const controller = new AbortController(); let seen = 0; const report = await measureLatency('127.0.0.1', { port, count: 100, intervalMs: 200, signal: controller.signal, onSample: () => { seen += 1; if (seen === 3) setTimeout(() => controller.abort(), 20); } }); assert.equal(report.samples.length, 3); });
  test('monitor: a host that always answers has no outage', async () => {
    let sockets = 0; const server = net.createServer((socket) => { sockets += 1; socket.on('error', () => {}); }); const port = await listen(server); const report = await monitorStability('127.0.0.1', { port, durationMs: 2300, intervalMs: 1000 }); assert.deepEqual([report.type, report.outages.length, report.availablePercent, report.samples.length, sockets], ['stability', 0, 100, 3, 3]); assert.ok(report.durationMs >= 2200 && report.durationMs < 4000);
  });
  test('dns: records, missing names, servers that disagree, silence', async () => {
    const dns = async (answer) => { const socket = dgram.createSocket('udp4'); socket.on('message', (query, from) => { const reply = answer(query); if (reply) socket.send(reply, from.port, from.address); }); await new Promise((resolve) => { socket.bind(0, '127.0.0.1', resolve); }); closing.push(() => socket.close()); return `127.0.0.1:${socket.address().port}`; };
    // Header flags, then the question again, then one record that points back to the name.
    const reply = (query, code, type, data) => { const end = query.indexOf(0, 12) + 5; const head = Buffer.from(query.subarray(0, 12)); head.writeUInt16BE(0x8180 | code, 2); head.writeUInt16BE(data ? 1 : 0, 6); head.writeUInt16BE(0, 8); head.writeUInt16BE(0, 10); const record = data ? Buffer.concat([Buffer.from([0xc0, 0x0c, 0, type, 0, 1, 0, 0, 0, 60, 0, data.length]), data]) : Buffer.alloc(0); return Buffer.concat([head, query.subarray(12, end), record]); }; const typeOf = (query) => query.readUInt16BE(query.indexOf(0, 12) + 1);
    const one = await dns((query) => (typeOf(query) === 1 ? reply(query, 0, 1, Buffer.from([192, 0, 2, 1])) : typeOf(query) === 16 ? reply(query, 0, 16, Buffer.from('\u0005=1+1x')) : reply(query, 0))); const two = await dns((query) => reply(query, 0, 1, Buffer.from([192, 0, 2, 2]))); const missing = await dns((query) => reply(query, 3)); const silent = await dns(() => undefined);
    const report = await diagnoseDns('example.test', { servers: [one, two], records: ['A'] }); assert.deepEqual(report.answers.map(({ state, values }) => [state, values]), [['found', ['192.0.2.1']], ['found', ['192.0.2.2']]]); assert.match(report.notes[0], /different A records/);
    const more = await diagnoseDns('example.test', { servers: [one], records: ['AAAA', 'TXT'] }); assert.deepEqual(more.answers.map(({ state }) => state), ['none', 'found']); assert.match(toCsv(more), /,'=1\+1x\r\n$/, 'a text from outside cannot become a formula'); assert.equal((await diagnoseDns('example.test', { servers: [missing] })).notes[0], 'No server knows this name.'); assert.equal((await diagnoseDns('example.test', { servers: [silent], records: ['A'], timeoutMs: 300 })).answers[0].state, 'timeout');
    await assert.rejects(diagnoseDns('example.test', { servers: ['dns.example'] }), { code: 'INVALID_TARGET' }); await assert.rejects(diagnoseDns('192.0.2.1'), { code: 'INVALID_TARGET' });
  });
  test('http: parts, redirects, limits, failures', async () => {
    const base = await web((request, response) => { if (request.url === '/go') { response.writeHead(302, { location: '/slow' }).end(); } else if (request.url === '/loop') response.writeHead(302, { location: '/loop' }).end(); else if (request.url === '/slow') setTimeout(() => response.end('hello'), 150); else if (request.url === '/big') response.end(Buffer.alloc(300_000)); else if (request.url === '/never') { /* no answer */ } else response.writeHead(404).end(); });
    const report = await testHttp(`${base}/go`); assert.deepEqual(report.steps.map(({ status, bytes }) => [status, bytes]), [[302, 0], [200, 5]]); const [, step] = report.steps; assert.ok(step.connectMs <= step.firstByteMs && step.firstByteMs >= 140 && step.firstByteMs <= step.totalMs); assert.equal(step.tlsMs, null); assert.equal(report.ok, true); const loop = await testHttp(`${base}/loop`, { maxRedirects: 2 }); assert.deepEqual([loop.steps.length, loop.ok, loop.notes[0]], [3, false, 'Stopped after 2 redirects.']); assert.match((await testHttp(`${base}/big`, { maxBytes: 100_000 })).notes[0], /stopped at 100000/); assert.equal((await testHttp(`${base}/x`)).ok, false); await assert.rejects(testHttp(`${base}/never`, { timeoutMs: 200 }), { code: 'TIMEOUT' });
  });
  test('https: a certificate nobody trusts is refused', async (t) => { try { execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', path.join(dir, 'k.pem'), '-out', path.join(dir, 'c.pem'), '-days', '2', '-subj', '/CN=localhost'], { stdio: 'ignore', env: { ...process.env, MSYS_NO_PATHCONV: '1' } }); } catch { t.skip('openssl is not installed'); return; } const port = await listen(https.createServer({ key: readFileSync(path.join(dir, 'k.pem')), cert: readFileSync(path.join(dir, 'c.pem')) }, (_request, response) => response.end('x'))); await assert.rejects(testHttp(`https://127.0.0.1:${port}/`), (error) => error.code === 'FAILED' && /not trusted/.test(error.message)); });
  test('speed: close to a known rate, limits, upload, too little data', async () => {
    let uploaded = 0; const base = await web((request, response) => { if (request.method === 'POST') { request.on('data', (chunk) => { uploaded += chunk.length; }); request.on('end', () => response.end()); return; } if (request.url === '/small') { response.end('x'); return; } if (request.url === '/moved') { response.writeHead(301, { location: '/' }).end(); return; } const timer = setInterval(() => response.write(Buffer.alloc(50_000)), 50); request.on('close', () => clearInterval(timer)); response.on('close', () => clearInterval(timer)); });
    // 50 kB each 50 ms is 8 Mbit/s. Timers of a busy computer run late, so the result may be lower.
    const down = await measureSpeed(`${base}/`, { maxMs: 2500 }); assert.ok(down.megabitsPerSecond > 3 && down.megabitsPerSecond < 9, `${down.megabitsPerSecond}`); assert.deepEqual(down.notes, []); const up = await measureSpeed(`${base}/`, { direction: 'upload', maxBytes: 3_000_000 }); assert.equal(uploaded, 3_000_000); assert.equal(up.bytes, 3_000_000); assert.ok(up.megabitsPerSecond > 0); const small = await measureSpeed(`${base}/small`); assert.deepEqual([small.megabitsPerSecond, small.notes[0]], [null, 'Too little data for a result.']); await assert.rejects(measureSpeed(`${base}/moved`), /redirects to/);
  });
  test('interfaces: addresses are hidden by default', () => { const source = () => ({ Ethernet: [{ address: '192.168.4.27', family: 'IPv4', internal: false, cidr: '192.168.4.27/24', mac: 'aa:bb:cc:dd:ee:ff' }, { address: 'fe80::1234', family: 'IPv6', internal: false, cidr: 'fe80::1234/64', mac: 'aa:bb:cc:dd:ee:ff' }], Loopback: [{ address: '127.0.0.1', family: 'IPv4', internal: true, cidr: '127.0.0.1/8', mac: '00:00:00:00:00:00' }] }); const report = listInterfaces({ source }); assert.doesNotMatch(toJson(report), /168|1234|aa:bb/); assert.deepEqual(report.interfaces.map(({ kind, prefix }) => [kind, prefix]), [['private', 24], ['link-local', 64], ['loopback', 8]]); assert.equal(listInterfaces({ source, showAddresses: true }).interfaces[0].address, '192.168.4.27'); assert.equal(report.notes[0], 'There is no IPv6 connection.'); });
  test('command: table, JSON, CSV, file, errors', async () => {
    const port = await listen(net.createServer((socket) => socket.on('error', () => {}))); const ping = ['ping', '127.0.0.1', '--port', String(port), '--count', '2', '--interval', '200']; const [table, json, csv, none, wrong, help] = await Promise.all([cli(ping), cli([...ping, '--json']), cli([...ping, '--csv', '--out', 'a.csv']), cli([]), cli(['ping', '10.0.0.0/8']), cli(['--help'])]);
    assert.match(table.out, /Median[\s\S]*ms[\s\S]*Lost/); assert.equal(JSON.parse(json.out).samples.length, 2); assert.match(csv.out, /^at,host,port,state,ms\r\n/); assert.equal(readFileSync(path.join(dir, 'a.csv'), 'utf8'), csv.out); assert.equal(none.code, 1); assert.equal(wrong.code, 1); assert.match(wrong.out + wrong.err, /without a path or range/); assert.equal(help.code, 0); assert.match(help.out, /destructwar-network/); const again = await cli([...ping, '--csv', '--out', 'a.csv']); assert.equal(again.code, 1); assert.match(again.err, /exists already/);
  });
});
describe('outage', () => { test('lost attempts in a row become one outage with an end', async () => {
  // `connect` is replaced for this test, because a silent host cannot be made safely on every computer.
  const original = net.Socket.prototype.connect; let attempt = 0; const port = await listen(net.createServer((socket) => socket.on('error', () => {}))); net.Socket.prototype.connect = function connect(...args) { attempt += 1; if (attempt === 2 || attempt === 3) { return this; } return original.apply(this, args); };
  const events = []; try { const report = await monitorStability('127.0.0.1', { port, durationMs: 3500, intervalMs: 1000, timeoutMs: 100, onOutage: (outage) => events.push(outage) }); assert.deepEqual([report.outages.length, report.outages[0].lost, report.outages[0].from, report.outages[0].to, report.availablePercent], [1, 2, report.samples[1].at, report.samples[3].at, 50]); assert.deepEqual(events.map(({ to }) => to === null), [true, false]); assert.equal(report.loss.percent, 50); } finally { net.Socket.prototype.connect = original; } await sleep(1);
}); });
