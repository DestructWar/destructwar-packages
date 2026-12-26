import * as http from 'node:http';
import * as https from 'node:https';
import type { TLSSocket } from 'node:tls';
import { NetworkError, checkNumber, checkUrl } from './errors.js';

/** Milliseconds from the start. A step that did not happen is `null`, such as TLS without https. */
export interface HttpStep { url: string; status: number; dnsMs: number | null; connectMs: number | null; tlsMs: number | null; firstByteMs: number; totalMs: number; bytes: number; httpVersion: string; tls: { protocol: string | null; issuer: string | null; validTo: string | null; daysLeft: number | null } | null }
export interface HttpReport { type: 'http'; url: string; startedAt: string; ok: boolean; steps: HttpStep[]; totalMs: number; notes: string[] }
const AGENT = 'destructwar-network'; const round = (value: number) => Math.round(value * 100) / 100;

function request(url: URL, { method, timeoutMs, maxBytes }: { method: 'GET' | 'HEAD'; timeoutMs: number; maxBytes: number }): Promise<{ step: HttpStep; location: string | undefined; cut: boolean }> {
  return new Promise((resolve, reject) => {
    const start = performance.now(); const passed = () => round(performance.now() - start); let dnsMs: number | null = null; let connectMs: number | null = null; let tlsMs: number | null = null; let tls: HttpStep['tls'] = null; let bytes = 0;
    // `agent: false` opens a new connection, so that every part is measured.
    const outgoing = (url.protocol === 'https:' ? https : http).request(url, { method, agent: false, headers: { 'user-agent': AGENT, accept: '*/*', 'accept-encoding': 'identity' } }, (response) => {
      const firstByteMs = passed(); const finish = (cut: boolean) => { clearTimeout(timer); resolve({ step: { url: url.href, status: response.statusCode ?? 0, dnsMs, connectMs, tlsMs, firstByteMs, totalMs: passed(), bytes, httpVersion: response.httpVersion, tls }, location: response.headers.location, cut }); };
      response.on('data', (chunk: Buffer) => { bytes += chunk.length; if (bytes >= maxBytes) { response.destroy(); finish(true); } }); response.on('end', () => finish(false)); response.on('error', fail);
    });
    const fail = (error: Error & { code?: string }) => { clearTimeout(timer); reject(error instanceof NetworkError ? error : new NetworkError(error.code === 'ENOTFOUND' ? 'NOT_FOUND' : 'FAILED', explain(error, url))); }; const timer = setTimeout(() => outgoing.destroy(new NetworkError('TIMEOUT', `${url.host} did not answer in ${timeoutMs} ms.`)), timeoutMs);
    outgoing.on('error', fail);
    outgoing.on('socket', (socket) => { socket.once('lookup', () => { dnsMs = passed(); }); socket.once('connect', () => { connectMs = passed(); }); socket.once('secureConnect', () => { tlsMs = passed(); const secure = socket as TLSSocket; const certificate = secure.getPeerCertificate(); const ends = certificate.valid_to ? Date.parse(certificate.valid_to) : NaN; tls = { protocol: secure.getProtocol(), issuer: [certificate.issuer?.O].flat()[0] ?? null, validTo: Number.isNaN(ends) ? null : new Date(ends).toISOString(), daysLeft: Number.isNaN(ends) ? null : Math.floor((ends - Date.now()) / 86_400_000) }; }); });
    outgoing.end();
  });
}
function explain({ code, message }: Error & { code?: string }, { host }: URL): string {
  if (code === 'ENOTFOUND') return `The name "${host}" could not be found.`; if (code === 'ECONNREFUSED') return `${host} refused the connection.`; if (code === 'CERT_HAS_EXPIRED') return `The certificate of ${host} has expired.`;
  if (code && /CERT|SELF_SIGNED|ALTNAME|ISSUER/.test(code)) return `The certificate of ${host} is not trusted (${code}).`; return `The connection to ${host} failed${code ? ` (${code})` : `: ${message}`}.`;
}
/** Opens an address once and measures each part. Redirects are followed up to `maxRedirects`. Certificates are always checked. */
export async function testHttp(address: string | URL, { method = 'GET', timeoutMs = 10_000, maxRedirects = 5, maxBytes = 1_048_576 }: { method?: 'GET' | 'HEAD'; timeoutMs?: number; maxRedirects?: number; maxBytes?: number } = {}): Promise<HttpReport> {
  let url = checkUrl(address); const first = url.href; checkNumber('timeoutMs', timeoutMs, 100, 120_000); checkNumber('maxRedirects', maxRedirects, 0, 20); checkNumber('maxBytes', maxBytes, 1, 100 * 1_048_576); const startedAt = new Date().toISOString(); const steps: HttpStep[] = []; const notes: string[] = [];
  for (;;) {
    const { step, location, cut } = await request(url, { method, timeoutMs, maxBytes }); steps.push(step); if (cut) notes.push(`Reading stopped at ${maxBytes} bytes.`); if (!(step.status >= 300 && step.status < 400 && location)) break; if (steps.length > maxRedirects) { notes.push(`Stopped after ${maxRedirects} redirects.`); break; }
    const next = checkUrl(new URL(location, url)); if (url.protocol === 'https:' && next.protocol === 'http:') notes.push('A redirect leads from https to http.'); url = next;
  }
  const days = steps.at(-1)!.tls?.daysLeft; if (typeof days === 'number' && days < 21) notes.push(`The certificate ends in ${days} days.`); const { status } = steps.at(-1)!; return { type: 'http', url: first, startedAt, ok: status >= 200 && status < 300, steps, totalMs: round(steps.reduce((sum, { totalMs }) => sum + totalMs, 0)), notes };
}

export interface SpeedReport { type: 'speed'; direction: 'download' | 'upload'; url: string; startedAt: string; bytes: number; durationMs: number; /** Without the first second, in which a connection still speeds up. `null` when there was too little data. */ megabitsPerSecond: number | null; notes: string[] }
/** Loads from, or sends to, an address you may use for this. There is no default server. It ends at `maxBytes` or `maxMs`, whichever comes first. */
export function measureSpeed(address: string | URL, { direction = 'download', maxBytes = 25_000_000, maxMs = 10_000, timeoutMs = 10_000 }: { direction?: 'download' | 'upload'; maxBytes?: number; maxMs?: number; timeoutMs?: number } = {}): Promise<SpeedReport> {
  const url = checkUrl(address); checkNumber('maxBytes', maxBytes, 1000, 1_000_000_000); checkNumber('maxMs', maxMs, 500, 60_000); checkNumber('timeoutMs', timeoutMs, 100, 120_000); const startedAt = new Date().toISOString();
  return new Promise((resolve, reject) => {
    const upload = direction === 'upload'; let bytes = 0; let start = 0; let warm: { at: number; bytes: number } | undefined; let over = false; const waiting = setTimeout(() => outgoing.destroy(new NetworkError('TIMEOUT', `${url.host} did not answer in ${timeoutMs} ms.`)), timeoutMs);
    const count = (size: number) => { const now = performance.now(); bytes += size; if (!warm && now - start >= 1000) warm = { at: now, bytes }; };
    const finish = (early = false) => { if (over) return; over = true; clearTimeout(waiting); clearTimeout(limit); const end = performance.now(); outgoing.destroy(); const useful = warm && end - warm.at >= 500; const from = useful ? warm! : { at: start, bytes: 0 }; const ms = end - from.at; const notes = useful ? [] : ['The data was too small to leave out the start, so the real speed can be higher.']; resolve({ type: 'speed', direction, url: url.href, startedAt, bytes, durationMs: Math.round(end - start), megabitsPerSecond: bytes >= 100_000 && ms > 0 ? Math.round((((bytes - from.bytes) * 8) / (ms * 1000)) * 100) / 100 : null, notes: [...(early ? ['The connection was lost before the end.'] : []), ...(bytes < 100_000 ? ['Too little data for a result.'] : notes)] }); };
    const begin = () => { clearTimeout(waiting); start = performance.now(); limit = setTimeout(() => finish(), maxMs); }; let limit: NodeJS.Timeout | undefined;
    const outgoing = (url.protocol === 'https:' ? https : http).request(url, { method: upload ? 'POST' : 'GET', agent: false, headers: { 'user-agent': AGENT, 'accept-encoding': 'identity', ...(upload && { 'content-type': 'application/octet-stream', 'content-length': String(maxBytes) }) } }, (response) => {
      const status = response.statusCode ?? 0; if (status >= 300) { over = true; clearTimeout(waiting); clearTimeout(limit); outgoing.destroy(); reject(new NetworkError('FAILED', `${url.host} answered ${status}.${status < 400 ? ' Use the address it redirects to.' : ''}`)); return; }
      if (upload) { response.resume(); response.on('end', () => finish()); return; } begin(); response.on('data', (chunk: Buffer) => { count(chunk.length); if (bytes >= maxBytes) finish(); }); response.on('end', () => finish()); response.on('error', () => finish(true));
    });
    outgoing.on('error', (error: Error & { code?: string }) => { if (over) return; over = true; clearTimeout(waiting); clearTimeout(limit); reject(error instanceof NetworkError ? error : new NetworkError('FAILED', explain(error, url))); });
    if (upload) {
      const chunk = Buffer.alloc(65_536, 'destructwar'); let sent = 0; const write = () => { if (over) return; while (sent < maxBytes) { const part = chunk.subarray(0, Math.min(chunk.length, maxBytes - sent)); sent += part.length; const free = outgoing.write(part, () => count(part.length)); if (!free) { outgoing.once('drain', write); return; } } outgoing.end(); };
      outgoing.once('socket', (socket) => { socket.once(url.protocol === 'https:' ? 'secureConnect' : 'connect', () => { begin(); write(); }); });
    } else outgoing.end();
  });
}
