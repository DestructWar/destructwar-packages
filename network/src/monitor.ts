import { setTimeout as sleep } from 'node:timers/promises';
import { checkHost, checkNumber } from './errors.js';
import { type LatencyReport, type Sample, latencyReport, probe, resolveHost } from './latency.js';

export interface Outage { from: string; to: string | null; lost: number }
export interface StabilityReport extends Omit<LatencyReport, 'type'> { type: 'stability'; durationMs: number; outages: Outage[]; /** Share of attempts with an answer. */ availablePercent: number | null; /** Older samples are left out of `samples` above 100,000. */ dropped: number }
export interface MonitorOptions { port?: number; durationMs: number; /** 1000 or more. */ intervalMs?: number; timeoutMs?: number; /** Lost attempts in a row that count as an outage. */ outageAfter?: number; signal?: AbortSignal; onSample?: (sample: Sample) => void; onOutage?: (outage: Outage) => void }

/** Watches one host for a while and lists every outage. */
export async function monitorStability(target: string, { port = 443, durationMs, intervalMs = 5000, timeoutMs = 3000, outageAfter = 2, signal, onSample, onOutage }: MonitorOptions): Promise<StabilityReport> {
  const host = checkHost(target); checkNumber('port', port, 1, 65_535); checkNumber('intervalMs', intervalMs, 1000, 3_600_000); checkNumber('durationMs', durationMs, 1000, 31 * 86_400_000); checkNumber('timeoutMs', timeoutMs, 50, 60_000); checkNumber('outageAfter', outageAfter, 1, 100);
  const startedAt = new Date().toISOString(); const begin = performance.now(); const first = await resolveHost(host); let { address } = first; const samples: Sample[] = []; const outages: Outage[] = []; let lost: Sample[] = []; let open: Outage | undefined; let dropped = 0; let total = 0; let answered = 0;
  try {
    while (performance.now() - begin < durationMs) {
      const start = performance.now(); const sample = await probe(address, port, timeoutMs, signal); samples.push(sample); if (samples.length > 100_000) { samples.shift(); dropped += 1; } total += 1; onSample?.(sample);
      if (sample.ms === null) {
        lost.push(sample); if (open) open.lost += 1; else if (lost.length >= outageAfter) { open = { from: lost[0]!.at, to: null, lost: lost.length }; outages.push(open); onOutage?.({ ...open }); }
        // The host may have moved to another address.
        address = await resolveHost(host).then((found) => found.address, () => address);
      } else { answered += 1; if (open) { open.to = sample.at; onOutage?.({ ...open }); open = undefined; } lost = []; }
      // Timers can end slightly early, so the end is decided here and not by the clock after the pause.
      const now = performance.now(); const last = begin + durationMs - now; const next = Math.max(0, intervalMs - (now - start)); const done = next >= last - 1;
      const pause = done ? last : next; if (pause > 0) await sleep(pause, undefined, { ...(signal && { signal }) }); if (done) break;
    }
  } catch (error) { if (!signal?.aborted) throw error; }
  return { ...latencyReport(host, port, startedAt, first.dnsMs, samples), type: 'stability', durationMs: Math.round(performance.now() - begin), outages, availablePercent: total ? Math.round((answered / total) * 1000) / 10 : null, dropped };
}
