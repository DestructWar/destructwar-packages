import { readFile } from 'node:fs/promises';
import { mannWhitney } from './statistics.js';
import type { BenchmarkReport, BenchmarkResult } from './suite.js';

/** `unclear`: a difference was seen, but the measurements do not prove it. */
export type Verdict = 'faster' | 'slower' | 'same' | 'unclear' | 'new' | 'missing';
export interface Change { name: string; verdict: Verdict; /** 10 means that it takes 10% longer. */ changePercent: number | null; pValue: number | null; before: number | null; after: number | null; /** More memory for each operation. */ allocatedChangeBytes: number | null }
export interface Comparison { type: 'comparison'; thresholdPercent: number; changes: Change[]; regressions: string[]; notes: string[] }

/** Compares with an earlier report. A verdict needs three things: a change above the threshold, a clear test over all samples, and processes that all agree. */
export function compareReports(before: BenchmarkReport, after: BenchmarkReport, { thresholdPercent = 5 }: { thresholdPercent?: number } = {}): Comparison {
  if (!Number.isFinite(thresholdPercent) || thresholdPercent < 0) throw new RangeError('thresholdPercent must be 0 or more.'); const find = (report: BenchmarkReport, name: string) => report.results.find((result) => result.name === name); const notes: string[] = [];
  const changes = [...new Set([...after.results, ...before.results].map(({ name }) => name))].map((name): Change => {
    const [old, current] = [find(before, name), find(after, name)]; const base = { name, before: old?.time.median ?? null, after: current?.time.median ?? null, changePercent: null, pValue: null, allocatedChangeBytes: null }; if (!old || !current) return { ...base, verdict: old ? 'missing' : 'new' };
    const change = (current.time.median / old.time.median - 1) * 100; const pValue = mannWhitney(old.samples, current.samples); return { ...base, changePercent: Math.round(change * 10) / 10, pValue: Number(pValue.toPrecision(3)), allocatedChangeBytes: old.memory && current.memory ? current.memory.allocatedBytes - old.memory.allocatedBytes : null, verdict: judge(old, current, change, pValue, thresholdPercent) };
  });
  if (before.environment.node !== after.environment.node) notes.push(`The baseline was measured with Node.js ${before.environment.node}.`); if (before.environment.platform !== after.environment.platform || before.environment.arch !== after.environment.arch) notes.push('The baseline comes from another kind of computer.');
  const speed = after.referenceMs / before.referenceMs; if (speed > 1.25 || speed < 0.8) notes.push(`The computer itself was ${speed > 1 ? 'slower' : 'faster'} than for the baseline (${Math.round(Math.abs(speed - 1) * 100)}%), so the comparison is not reliable.`); if ([before, after].some(({ results }) => results.some(({ runs }) => runs.length < 2))) notes.push('One side was measured in a single process. Several processes give a safer comparison.');
  return { type: 'comparison', thresholdPercent, changes, regressions: changes.filter(({ verdict }) => verdict === 'slower').map(({ name }) => name), notes };
}
function judge(before: BenchmarkResult, after: BenchmarkResult, change: number, pValue: number, threshold: number): Verdict {
  if (Math.abs(change) <= threshold) return 'same'; const slower = change > 0; const agree = slower ? Math.min(...after.runs) > Math.max(...before.runs) : Math.max(...after.runs) < Math.min(...before.runs); return pValue < 0.01 && agree ? (slower ? 'slower' : 'faster') : 'unclear';
}
export function parseReport(text: string): BenchmarkReport {
  let data: unknown; try { data = JSON.parse(text); } catch { throw new Error('This is not a JSON file.'); } const report = data as BenchmarkReport; const positive = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value > 0; const list = (value: unknown) => Array.isArray(value) && value.length > 0 && value.every(positive);
  if (report?.type !== 'benchmark') throw new Error('This is not a benchmark report.'); if (report.version !== 1) throw new Error('This report comes from another version. Measure the baseline again.');
  if (typeof report.environment?.node !== 'string' || !positive(report.referenceMs) || !Array.isArray(report.results) || !report.results.every((result) => typeof result?.name === 'string' && list(result.samples) && list(result.runs) && positive(result.time?.median))) throw new Error('This benchmark report is damaged.'); return report;
}
export const readReport = async (file: string): Promise<BenchmarkReport> => parseReport(await readFile(file, 'utf8'));
