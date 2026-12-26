import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { type TimeSummary, medianOf, summarizeTimes } from './statistics.js';

export interface BenchmarkOptions<Context = unknown> {
  /** Runs once, outside of the measurement. Its result is given to the function. */
  setup?: () => Context | Promise<Context>; teardown?: (context: Context) => unknown;
  /** What one operation handles, for the throughput. Example: `{ value: 1024, unit: 'bytes' }`. */
  amount?: { value: number; unit: string };
}
export interface SuiteOptions { /** Time before measuring, for each benchmark, while the engine optimizes. */ warmupMs?: number; /** Measuring time for each benchmark. */ timeMs?: number; minSamples?: number; /** The most time for each benchmark, even with few samples. */ maxMs?: number; memory?: boolean }
export interface MemoryResult { /** Memory requested by one operation. */ allocatedBytes: number; /** Memory still in use after a clean-up. Growth here can be a leak. */ retainedBytes: number }
export interface BenchmarkResult { name: string; /** Nanoseconds for one operation, in order. */ samples: number[]; /** Operations in one sample. */ iterations: number; /** Median of each process. */ runs: number[]; time: TimeSummary; opsPerSecond: number; throughput: { perSecond: number; unit: string } | null; memory: MemoryResult | null; notes: string[] }
export interface BenchmarkFailure { name: string; error: string }
export interface BenchmarkReport { type: 'benchmark'; version: 1; startedAt: string; environment: { node: string; platform: string; arch: string }; /** Time of a fixed piece of work. A baseline with a very different one comes from another computer or a busy moment. */ referenceMs: number; /** Cost of calling an empty function. It is part of every result. */ overheadNs: number; results: BenchmarkResult[]; failures: BenchmarkFailure[] }
export interface RunOptions { signal?: AbortSignal; onProgress?: (state: { name: string; stage: 'warmup' | 'measure' | 'memory'; share: number }) => void }

interface Entry { name: string; run: (context: unknown) => unknown; options: BenchmarkOptions<never> }
interface Active extends Entry { context: unknown; isAsync: boolean; iterations: number; samples: number[]; spent: number; memory: MemoryResult | null }
const now = () => performance.now();
// Results go here, so that the engine cannot leave out work whose result nobody reads.
let sink: unknown; export const lastResult = (): unknown => sink;
function timeSync(run: (context: unknown) => unknown, context: unknown, iterations: number): number { const start = now(); for (let i = 0; i < iterations; i += 1) sink = run(context); return now() - start; }
async function timeAsync(run: (context: unknown) => unknown, context: unknown, iterations: number): Promise<number> { const start = now(); for (let i = 0; i < iterations; i += 1) sink = await run(context); return now() - start; }
const time = (entry: Pick<Active, 'run' | 'context' | 'isAsync'>, iterations: number) => (entry.isAsync ? timeAsync(entry.run, entry.context, iterations) : timeSync(entry.run, entry.context, iterations));
const isPromise = (value: unknown) => typeof (value as { then?: unknown } | null | undefined)?.then === 'function';

let collect: (() => void) | undefined;
/** The clean-up of the engine is needed to measure memory. It is switched on only when memory is measured. */
function collector(): () => void { if (!collect) { const own = (globalThis as { gc?: () => void }).gc; if (own) collect = () => own(); else { setFlagsFromString('--expose-gc'); collect = runInNewContext('gc') as () => void; } } return collect; }
const used = () => { const { heapUsed, external } = process.memoryUsage(); return heapUsed + external; };
async function measureMemory(entry: Active): Promise<MemoryResult> {
  const collectNow = collector(); const allocated: number[] = []; const retained: number[] = []; let count = 8;
  // The memory of buffers is given back shortly after a clean-up, not during it.
  const gc = async () => { let last = Infinity; for (let i = 0; i < 10; i += 1) { collectNow(); await new Promise<void>((resolve) => { setImmediate(resolve); }); const size = used(); if (i > 0 && last - size < 1000) return; last = size; } };
  // Few enough operations that no clean-up happens in between, enough to stand out from the noise.
  for (;;) { await gc(); const before = used(); await time(entry, count); const size = used() - before; if (size > 200_000 || count >= 65_536) break; count *= 2; }
  for (let i = 0; i < 7; i += 1) { await gc(); const before = used(); if (entry.isAsync) await timeAsync(entry.run, entry.context, count); else timeSync(entry.run, entry.context, count); const after = used(); sink = undefined; await gc(); allocated.push((after - before) / count); retained.push((used() - before) / count); }
  const amount = (values: readonly number[]) => { const value = medianOf(values); return value < 1 ? 0 : Math.round(value); }; return { allocatedBytes: amount(allocated), retainedBytes: amount(retained) };
}
function reference(): number { const times: number[] = []; for (let round = 0; round < 9; round += 1) { const start = now(); let value = round; for (let i = 0; i < 2_000_000; i += 1) value = (value * 31 + i) | 0; sink = value; times.push(now() - start); } return Number(medianOf(times).toPrecision(4)); }

/** A list of benchmarks that are measured in turns, so that a slow moment of the computer touches all of them. */
export class Suite {
  private readonly entries: Entry[] = []; private readonly options: Required<SuiteOptions>;
  constructor(options: SuiteOptions = {}) { this.options = { warmupMs: 250, timeMs: 750, minSamples: 30, maxMs: 10_000, memory: true, ...options }; const { warmupMs, timeMs, minSamples, maxMs } = this.options; for (const [name, value, min] of [['warmupMs', warmupMs, 0], ['timeMs', timeMs, 1], ['minSamples', minSamples, 1], ['maxMs', maxMs, 1]] as const) if (!Number.isFinite(value) || value < min) throw new RangeError(`${name} must be at least ${min}.`); }
  get names(): string[] { return this.entries.map(({ name }) => name); }
  add<Context = undefined>(name: string, run: (context: Context) => unknown, options: BenchmarkOptions<Context> = {}): this {
    if (!name.trim()) throw new TypeError('A benchmark needs a name.'); if (this.names.includes(name)) throw new Error(`The benchmark "${name}" exists already.`); if (typeof run !== 'function') throw new TypeError('A benchmark needs a function.'); if (options.amount && !(options.amount.value > 0)) throw new RangeError('The amount must be above 0.');
    this.entries.push({ name, run: run as Entry['run'], options: options as unknown as BenchmarkOptions<never> }); return this;
  }
  async run({ signal, onProgress }: RunOptions = {}): Promise<BenchmarkReport> {
    const startedAt = new Date().toISOString(); const { warmupMs, timeMs, minSamples, maxMs, memory } = this.options; const failures: BenchmarkFailure[] = []; const active: Active[] = []; const done: BenchmarkResult[] = []; const referenceMs = reference(); const sampleMs = Math.min(20, Math.max(0.5, timeMs / 50));
    const guard = async (entry: Entry, work: () => Promise<void>): Promise<boolean> => { signal?.throwIfAborted(); try { await work(); return true; } catch (error) { failures.push({ name: entry.name, error: error instanceof Error ? error.message : String(error) }); return false; } };
    const empty = { run: () => undefined, context: undefined, isAsync: false };
    try {
      for (const entry of this.entries) {
        const item: Active = { ...entry, context: undefined, isAsync: false, iterations: 1, samples: [], spent: 0, memory: null }; onProgress?.({ name: entry.name, stage: 'warmup', share: 0 });
        const ok = await guard(entry, async () => {
          item.context = await entry.options.setup?.(); active.push(item); const first = entry.run(item.context); item.isAsync = isPromise(first); sink = await first; const start = now(); let count = 1; let spent = 0; let fastest = Infinity;
          do { spent = await time(item, count); fastest = Math.min(fastest, spent / count); if (spent < sampleMs) count *= 2; } while (now() - start < warmupMs || (spent < sampleMs && count < 2 ** 30));
          item.iterations = Math.max(1, Math.ceil(sampleMs / Math.max(fastest, 1e-7)));
        }); if (!ok && active.includes(item)) await this.end(item, active);
      }
      let count = 1024; while (timeSync(empty.run, undefined, count) < 1 && count < 2 ** 30) count *= 2; const overheads: number[] = []; for (let i = 0; i < 15; i += 1) overheads.push((timeSync(empty.run, undefined, count) / count) * 1e6); const overheadNs = Number(medianOf(overheads).toPrecision(3));
      const open = new Set(active); let round = 0;
      while (open.size) {
        const order = [...open]; order.push(...order.splice(0, round % order.length)); round += 1;
        for (const item of order) {
          const ok = await guard(item, async () => { const spent = await time(item, item.iterations); item.samples.push((spent / item.iterations) * 1e6); item.spent += spent; }); if (!ok) { open.delete(item); await this.end(item, active); continue; }
          if ((item.spent >= timeMs && item.samples.length >= minSamples) || item.spent >= maxMs) open.delete(item); onProgress?.({ name: item.name, stage: 'measure', share: Math.min(1, Math.max(item.spent / maxMs, Math.min(item.spent / timeMs, item.samples.length / minSamples))) });
        }
        // Timers and signals get their turn.
        await new Promise<void>((resolve) => { setImmediate(resolve); });
      }
      for (const item of [...active]) {
        if (memory) { onProgress?.({ name: item.name, stage: 'memory', share: 0 }); const ok = await guard(item, async () => { item.memory = await measureMemory(item); }); if (!ok) { await this.end(item, active); continue; } }
        done.push(buildResult({ name: item.name, samples: item.samples.map((value) => Number(value.toPrecision(6))), iterations: item.iterations, amount: item.options.amount, memory: item.memory, minSamples, overheadNs }));
      }
      for (const item of [...active]) await guard(item, () => this.end(item, active));
      return { type: 'benchmark', version: 1, startedAt, environment: { node: process.version, platform: process.platform, arch: process.arch }, referenceMs, overheadNs, results: done, failures };
    } finally { for (const item of [...active]) await this.end(item, active).catch(() => undefined); }
  }
  private async end(item: Active, active: Active[]): Promise<void> { active.splice(active.indexOf(item), 1); await item.options.teardown?.(item.context as never); }
}
function buildResult({ name, samples, iterations, amount, memory, minSamples, overheadNs }: { name: string; samples: number[]; iterations: number; amount: { value: number; unit: string } | undefined; memory: MemoryResult | null; minSamples: number; overheadNs: number }): BenchmarkResult {
  const summary = summarizeTimes(samples); const opsPerSecond = Number((1e9 / summary.median).toPrecision(6)); const notes: string[] = [];
  if (samples.length < minSamples) notes.push(`Only ${samples.length} samples fit into the time limit.`); if ((summary.high - summary.low) / summary.median > 0.1) notes.push('The times vary a lot. Close other programs or measure longer.'); if (summary.median < overheadNs * 5) notes.push('This is close to the cost of a function call. Do more work in one operation.');
  return { name, samples, iterations, runs: [summary.median], time: summary, opsPerSecond, throughput: amount ? { perSecond: Number((opsPerSecond * amount.value).toPrecision(6)), unit: amount.unit } : null, memory, notes };
}
/** Joins reports of the same benchmarks from several processes. */
export function mergeReports(reports: readonly BenchmarkReport[]): BenchmarkReport {
  const [first] = reports; if (!first) throw new RangeError('There is no report.'); const names = [...new Set(reports.flatMap(({ results }) => results.map(({ name }) => name)))]; const failures = [...new Map(reports.flatMap((report) => report.failures.map((failure) => [failure.name, failure] as const))).values()];
  const results = names.filter((name) => !failures.some((failure) => failure.name === name)).map((name): BenchmarkResult => {
    const parts = reports.flatMap(({ results: list }) => list.filter((result) => result.name === name)); const samples = parts.flatMap((part) => part.samples); const summary = summarizeTimes(samples); const runs = parts.map(({ time: { median } }) => median); const opsPerSecond = Number((1e9 / summary.median).toPrecision(6)); const { throughput, iterations } = parts[0]!; const memories = parts.flatMap(({ memory }) => memory ?? []); const notes = [...new Set(parts.flatMap((part) => part.notes))]; if (Math.max(...runs) / Math.min(...runs) > 1.1) notes.push('The processes differ by more than 10%.');
    return { name, samples, iterations, runs, time: summary, opsPerSecond, throughput: throughput && { unit: throughput.unit, perSecond: Number(((throughput.perSecond / parts[0]!.opsPerSecond) * opsPerSecond).toPrecision(6)) }, memory: memories.length ? { allocatedBytes: Math.round(medianOf(memories.map(({ allocatedBytes }) => allocatedBytes))), retainedBytes: Math.round(medianOf(memories.map(({ retainedBytes }) => retainedBytes))) } : null, notes };
  });
  return { ...first, referenceMs: medianOf(reports.map(({ referenceMs }) => referenceMs)), overheadNs: medianOf(reports.map(({ overheadNs }) => overheadNs)), results, failures };
}
