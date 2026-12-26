import type { Terminal } from '@destructwar/terminal';
import type { Comparison } from './compare.js';
import type { BenchmarkReport } from './suite.js';

const short = (value: number) => (value >= 100 ? value.toFixed(0) : value >= 10 ? value.toFixed(1) : value.toFixed(2));
const scale = (value: number, steps: readonly (readonly [number, string])[]) => { const [size, unit] = steps.find(([limit]) => value >= limit) ?? steps.at(-1)!; return `${short(value / size)} ${unit}`; };
export const formatTime = (nanoseconds: number): string => scale(nanoseconds, [[1e9, 's'], [1e6, 'ms'], [1e3, 'µs'], [1, 'ns']]);
export const formatBytes = (bytes: number): string => (bytes === 0 ? '0 B' : scale(bytes, [[1_048_576, 'MB'], [1024, 'kB'], [1, 'B']]));
export const formatNumber = (value: number): string => (value >= 1000 ? Math.round(value).toLocaleString('en-US') : short(value));

/** Prints a report, and the comparison when there is one. */
export function printReport(terminal: Terminal, report: BenchmarkReport, comparison?: Comparison): void {
  const fastest = Math.min(...report.results.map(({ time }) => time.median)); const memory = report.results.some((result) => result.memory); const throughput = report.results.some((result) => result.throughput);
  terminal.table(report.results.map((result) => ({ name: result.name, time: formatTime(result.time.median), range: `${formatTime(result.time.low)} - ${formatTime(result.time.high)}`, 'per second': formatNumber(result.opsPerSecond), throughput: result.throughput && (result.throughput.unit === 'bytes' ? `${formatBytes(result.throughput.perSecond)}/s` : `${formatNumber(result.throughput.perSecond)} ${result.throughput.unit}/s`), memory: result.memory && formatBytes(result.memory.allocatedBytes), factor: `${short(result.time.median / fastest)}x` })),
    ['name', { key: 'time', align: 'right' }, { key: 'range', label: '95% range', align: 'right' }, { key: 'per second', align: 'right' }, ...(throughput ? [{ key: 'throughput', align: 'right' } as const] : []), ...(memory ? [{ key: 'memory', align: 'right' } as const] : []), ...(report.results.length > 1 ? [{ key: 'factor', align: 'right' } as const] : [])]);
  for (const { name, notes, memory: used } of report.results) { for (const note of notes) terminal.warn(`${name}: ${note}`); if (used && used.retainedBytes >= 16) terminal.warn(`${name}: keeps ${formatBytes(used.retainedBytes)} after each operation.`); } for (const { name, error } of report.failures) terminal.error(`${name}: ${error}`);
  if (!comparison) return; terminal.print(); terminal.table(comparison.changes.map(({ name, verdict, changePercent, before, after }) => ({ name, before: before && formatTime(before), now: after && formatTime(after), change: changePercent === null ? null : `${changePercent > 0 ? '+' : ''}${changePercent}%`, verdict })), ['name', { key: 'before', align: 'right' }, { key: 'now', align: 'right' }, { key: 'change', align: 'right' }, { key: 'verdict', tone: (verdict) => (verdict === 'slower' ? 'error' : verdict === 'faster' ? 'success' : 'muted') }]); for (const note of comparison.notes) terminal.warn(note);
}
