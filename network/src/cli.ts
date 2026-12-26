#!/usr/bin/env node
import { writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { Terminal } from '@destructwar/terminal';
import { NetworkError, RECORD_TYPES, type RecordType, type Report, type Sample, diagnoseDns, listInterfaces, measureLatency, measureSpeed, monitorStability, testHttp, toCsv, toJson } from './index.js';

const HELP = `destructwar-network <command> [options]

  ping <host>          Latency, jitter and loss of TCP connections
  monitor <host>       Watch a host and list outages
  dns <name>           Records of a name, and how fast they arrive
  http <address>       Time of each part of a web request
  speed <address>      Speed of a download, or of an upload with --upload
  interfaces           Network connections of this computer

  --port <n>           Port for ping and monitor (443)
  --count <n>          Attempts for ping (10)
  --interval <ms>      Pause between attempts (1000, or 5000 for monitor)
  --minutes <n>        Length of monitor (10)
  --server <address>   DNS server. Repeat it to compare several
  --record <type>      DNS record: ${RECORD_TYPES.join(', ')}. Can be repeated
  --max-mb <n>         Most data for speed (25)
  --show-addresses     With interfaces, show full addresses
  --json, --csv        Print the report as data
  --out <file>         Save the report. An existing file is not replaced

Test only hosts you own or may test. Ctrl+C ends early and shows the result so far.
`;
const { values: flags, positionals: [command, target, ...rest] } = (() => { try { return parseArgs({ allowPositionals: true, options: { port: { type: 'string' }, count: { type: 'string' }, interval: { type: 'string' }, minutes: { type: 'string' }, server: { type: 'string', multiple: true }, record: { type: 'string', multiple: true }, 'max-mb': { type: 'string' }, upload: { type: 'boolean' }, 'show-addresses': { type: 'boolean' }, json: { type: 'boolean' }, csv: { type: 'boolean' }, out: { type: 'string' }, help: { type: 'boolean', short: 'h' } } }); } catch (error) { console.error((error as Error).message); process.exit(1); } })();
const data = flags.json || flags.csv; const terminal = new Terminal(data ? { output: process.stderr } : {}); const number = (text: string | undefined) => (text === undefined ? undefined : /^\d+(?:\.\d+)?$/.test(text) ? Number(text) : NaN); const some = <Key extends string>(key: Key, value: number | undefined) => (value === undefined ? {} : { [key]: value } as Record<Key, number>); const ms = (value: number | null | undefined) => (typeof value === 'number' ? `${value.toFixed(value < 10 ? 2 : 1)} ms` : undefined);

async function run(name: string, host: string): Promise<Report> {
  const controller = new AbortController(); const stop = () => controller.abort(); const { signal } = controller;
  const attempts = async (task: (onSample: (sample: Sample) => void) => Promise<Report>, label: string) => { process.once('SIGINT', stop); let last: Sample | undefined; let count = 0; let lost = 0; const view = terminal.live(() => [`${label}  ${count} attempts, ${lost} lost${last?.ms ? `, last ${ms(last.ms)}` : ''}`], { intervalMs: 500 }); try { return await task((sample) => { last = sample; count += 1; if (sample.ms === null) lost += 1; view.refresh(); }); } finally { view.stop(); process.off('SIGINT', stop); } };
  switch (name) {
    case 'ping': return attempts((onSample) => measureLatency(host, { ...some('port', number(flags.port)), ...some('count', number(flags.count)), ...some('intervalMs', number(flags.interval)), signal, onSample }), host);
    case 'monitor': return attempts((onSample) => monitorStability(host, { durationMs: (number(flags.minutes) ?? 10) * 60_000, ...some('port', number(flags.port)), ...some('intervalMs', number(flags.interval)), signal, onSample, onOutage: ({ from, to }) => { if (to) terminal.success(`Back at ${to}`); else terminal.warn(`No answer since ${from}`); } }), host);
    case 'dns': return diagnoseDns(host, { ...(flags.server && { servers: flags.server }), ...(flags.record && { records: flags.record.map((record) => record.toUpperCase() as RecordType) }) });
    case 'http': return testHttp(host); case 'speed': { const spinner = terminal.spinner('Measuring'); try { return await measureSpeed(host, { direction: flags.upload ? 'upload' : 'download', ...some('maxBytes', flags['max-mb'] === undefined ? undefined : number(flags['max-mb'])! * 1_000_000) }); } finally { spinner.stop(); } }
    case 'interfaces': return listInterfaces({ showAddresses: flags['show-addresses'] ?? false }); default: throw new NetworkError('INVALID_TARGET', `Unknown command "${name}".`);
  }
}
function show(report: Report): void {
  switch (report.type) {
    case 'latency': case 'stability': {
      const { latency, loss, jitterMs, dnsMs } = report; terminal.heading(`${report.host}, port ${report.port}`);
      terminal.fields([['Attempts', report.samples.length], ['Median', ms(latency?.median)], ['Fastest', ms(latency?.min)], ['Slowest', ms(latency?.max)], ['95% below', ms(latency?.p95)], ['Jitter', ms(jitterMs)], ['Lost', loss && `${loss.percent}% (between ${loss.low}% and ${loss.high}% is likely)`], ['Name lookup', ms(dnsMs)], ...(report.type === 'stability' ? [['Available', report.availablePercent === null ? undefined : `${report.availablePercent}%`], ['Outages', report.outages.length]] as const : [])]);
      if (report.type === 'stability' && report.outages.length) terminal.table(report.outages.map(({ from, to, lost }) => ({ from, to: to ?? 'still', lost }))); if (report.samples.some(({ state }) => state === 'refused')) terminal.info('Nothing listens on this port, but the host answered, so its times count.'); return;
    }
    case 'dns': terminal.table(report.answers.map(({ server, record, state, ms: time, values }) => ({ server, record, state, time: ms(time), values: values.join(', ') })), ['server', 'record', { key: 'state', tone: (state) => (state === 'found' ? 'success' : state === 'none' ? 'muted' : 'error') }, { key: 'time', align: 'right' }, 'values']); break;
    case 'http': terminal.table(report.steps.map(({ url, status, dnsMs, connectMs, tlsMs, firstByteMs, totalMs }) => ({ status, dns: ms(dnsMs), connected: ms(connectMs), encrypted: ms(tlsMs), 'first byte': ms(firstByteMs), total: ms(totalMs), url })), [{ key: 'status', tone: (status) => (Number(status) >= 400 ? 'error' : 'success') }, 'dns', 'connected', 'encrypted', 'first byte', 'total', 'url']); { const { tls } = report.steps.at(-1)!; if (tls) terminal.fields([['Encryption', tls.protocol], ['Certificate', tls.daysLeft === null ? undefined : `${tls.daysLeft} days left, from ${tls.issuer ?? 'an unknown issuer'}`]]); } break;
    case 'speed': terminal.fields([['Speed', report.megabitsPerSecond === null ? 'No result' : `${report.megabitsPerSecond} Mbit/s`], ['Data', `${(report.bytes / 1_000_000).toFixed(1)} MB`], ['Time', `${(report.durationMs / 1000).toFixed(1)} s`]]); break;
    case 'interfaces': terminal.table(report.interfaces.map((entry) => ({ ...entry })), ['name', 'family', 'kind', 'address']); break;
  }
  for (const note of report.notes) terminal.warn(note);
}
if (flags.help || !command) { process.stdout.write(HELP); process.exitCode = flags.help ? 0 : 1; } else {
  try {
    if (rest.length || (!target && command !== 'interfaces')) throw new NetworkError('INVALID_TARGET', 'Name exactly one target.'); const report = await run(command, target ?? ''); const text = flags.csv ? toCsv(report) : toJson(report); if (data) process.stdout.write(text); else show(report);
    if (flags.out) { await writeFile(flags.out, text, { flag: 'wx' }).catch((error: NodeJS.ErrnoException) => { throw new NetworkError('FAILED', error.code === 'EEXIST' ? 'The file exists already. Choose another name.' : `The file could not be saved (${error.code}).`); }); terminal.success(`Saved ${flags.out}`); }
    if ((report.type === 'latency' && !report.latency) || (report.type === 'http' && !report.ok)) process.exitCode = 2;
  } catch (error) { terminal.error(error instanceof NetworkError ? error.message : String(error)); process.exitCode = 1; }
}
