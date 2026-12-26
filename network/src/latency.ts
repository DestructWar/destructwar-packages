import { lookup } from 'node:dns/promises';
import { connect, isIP } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { NetworkError, checkHost, checkNumber } from './errors.js';
import { type Summary, jitter, lossEstimate, summarize } from './statistics.js';

/** `refused`: the host answered that nothing listens there. That is an answer, so its time counts. */
export type SampleState = 'open' | 'refused' | 'timeout' | 'unreachable';
export interface Sample { at: string; state: SampleState; ms: number | null }
export interface LatencyOptions { port?: number; /** 1 to 1000. */ count?: number; /** 200 or more, so that the target is not flooded. */ intervalMs?: number; timeoutMs?: number; family?: 0 | 4 | 6; signal?: AbortSignal; onSample?: (sample: Sample) => void }
export interface LatencyReport { type: 'latency'; host: string; port: number; startedAt: string; method: 'tcp-connect'; dnsMs: number | null; samples: Sample[]; latency: Summary | null; jitterMs: number | null; loss: { percent: number; low: number; high: number } | null }

export async function resolveHost(host: string, family: 0 | 4 | 6 = 0): Promise<{ address: string; dnsMs: number | null }> {
  if (isIP(host)) return { address: host, dnsMs: null }; const start = performance.now();
  try { const { address } = await lookup(host, { family }); return { address, dnsMs: Math.round((performance.now() - start) * 100) / 100 }; } catch { throw new NetworkError('NOT_FOUND', `The name "${host}" could not be found.`); }
}
/** Time of one TCP connection. It is closed at once, and nothing is sent. */
export function probe(address: string, port: number, timeoutMs: number, signal?: AbortSignal): Promise<Sample> {
  return new Promise((resolve, reject) => {
    const at = new Date().toISOString(); const start = performance.now(); const socket = connect({ host: address, port, noDelay: true });
    const stop = () => { socket.destroy(); reject(signal!.reason as Error); }; const end = (state: SampleState, answered: boolean) => { clearTimeout(timer); signal?.removeEventListener('abort', stop); const ms = performance.now() - start; socket.destroy(); resolve({ at, state, ms: answered ? Math.round(ms * 1000) / 1000 : null }); };
    const timer = setTimeout(() => end('timeout', false), timeoutMs); if (signal?.aborted) { clearTimeout(timer); stop(); return; } signal?.addEventListener('abort', stop, { once: true });
    socket.once('connect', () => end('open', true)); socket.once('error', (error: NodeJS.ErrnoException) => (error.code === 'ECONNREFUSED' || error.code === 'ECONNRESET' ? end('refused', true) : end(error.code === 'ETIMEDOUT' ? 'timeout' : 'unreachable', false)));
  });
}
export const latencyReport = (host: string, port: number, startedAt: string, dnsMs: number | null, samples: Sample[]): LatencyReport => ({ type: 'latency', host, port, startedAt, method: 'tcp-connect', dnsMs, samples, latency: summarize(samples.flatMap(({ ms }) => ms ?? [])), jitterMs: jitter(samples.map(({ ms }) => ms)), loss: lossEstimate(samples.filter(({ ms }) => ms === null).length, samples.length) });

/** Measures how long one host takes to answer, one attempt after another. An aborted signal ends it early with what was measured. */
export async function measureLatency(target: string, { port = 443, count = 10, intervalMs = 1000, timeoutMs = 3000, family = 0, signal, onSample }: LatencyOptions = {}): Promise<LatencyReport> {
  const host = checkHost(target); checkNumber('port', port, 1, 65_535); checkNumber('count', count, 1, 1000); checkNumber('intervalMs', intervalMs, 200, 3_600_000); checkNumber('timeoutMs', timeoutMs, 50, 60_000);
  const startedAt = new Date().toISOString(); const { address, dnsMs } = await resolveHost(host, family); const samples: Sample[] = [];
  try { for (let i = 0; i < count; i += 1) { const start = performance.now(); const sample = await probe(address, port, timeoutMs, signal); samples.push(sample); onSample?.(sample); if (i < count - 1) await sleep(Math.max(0, intervalMs - (performance.now() - start)), undefined, { ...(signal && { signal }) }); } } catch (error) { if (!signal?.aborted) throw error; }
  return latencyReport(host, port, startedAt, dnsMs, samples);
}
