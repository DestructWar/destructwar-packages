#!/usr/bin/env node
import { fork } from 'node:child_process';
import { access, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { Terminal } from '@destructwar/terminal';
import { type BenchmarkReport, type RunOptions, compareReports, mergeReports, printReport, readReport } from './index.js';

const HELP = `destructwar-benchmark <file> [options]

The file exports a Suite, as default or with the name "suite".

  --runs <n>           Processes to measure in, one after another (3)
  --compare <file>     Compare with a saved report
  --threshold <n>      Percent of change that counts (5)
  --save <file>        Save the report. An existing file is not replaced
  --update <file>      Save the report and replace an existing one
  --json               Print the report as JSON

Exit code: 0, 1 for an error, 2 when something became slower.
`;
type Message = { report: BenchmarkReport } | { problem: string } | { progress: Parameters<NonNullable<RunOptions['onProgress']>>[0] };
const exists = (file: string) => access(file).then(() => true, () => false);

/** In its own process: loads the file and measures once. */
async function measure(file: string): Promise<void> {
  const send = (message: Message) => new Promise<void>((resolve) => { process.send!(message, () => resolve()); }); let last = 0;
  try {
    const loaded = await import(pathToFileURL(file).href) as Record<string, unknown>; const suite = [loaded.default, loaded.suite].find((value) => typeof (value as { run?: unknown } | undefined)?.run === 'function') as { run(options: RunOptions): Promise<BenchmarkReport> } | undefined; if (!suite) throw new Error('The file does not export a Suite.');
    await send({ report: await suite.run({ onProgress: (progress) => { if (Date.now() - last > 200) { last = Date.now(); void send({ progress }); } } }) });
  } catch (error) { await send({ problem: error instanceof Error ? error.message : String(error) }); }
  process.disconnect(); process.exit(0);
}
function measureInProcess(file: string, onProgress: (text: string) => void): Promise<BenchmarkReport> {
  return new Promise((resolve, reject) => {
    // What the measured file prints goes to the error output, so that --json stays readable.
    const child = fork(fileURLToPath(import.meta.url), [file], { env: { ...process.env, DESTRUCTWAR_BENCHMARK_CHILD: '1' }, execArgv: ['--expose-gc'], stdio: ['ignore', 2, 2, 'ipc'] }); let result: BenchmarkReport | undefined; let problem: string | undefined;
    child.on('message', (message: Message) => { if ('report' in message) result = message.report; else if ('problem' in message) problem = message.problem; else onProgress(`${message.progress.name} ${message.progress.stage === 'measure' ? `${Math.round(message.progress.share * 100)}%` : message.progress.stage}`); });
    child.on('error', reject); child.on('exit', (code, signal) => { if (result) resolve(result); else reject(new Error(problem ?? `The process ended before the result (${signal ?? code}).`)); });
  });
}
async function main(): Promise<void> {
  const { values: flags, positionals } = parseArgs({ allowPositionals: true, options: { runs: { type: 'string', default: '3' }, compare: { type: 'string' }, threshold: { type: 'string', default: '5' }, save: { type: 'string' }, update: { type: 'string' }, json: { type: 'boolean' }, help: { type: 'boolean', short: 'h' } } }); if (flags.help) { process.stdout.write(HELP); return; }
  if (positionals.length !== 1) throw new Error('Name one file with benchmarks. More: destructwar-benchmark --help'); const file = path.resolve(positionals[0]!); const runs = Number(flags.runs); const thresholdPercent = Number(flags.threshold); if (!Number.isInteger(runs) || runs < 1 || runs > 50) throw new Error('--runs must be from 1 to 50.'); if (!(thresholdPercent >= 0)) throw new Error('--threshold must be 0 or more.');
  // Checked before measuring, because measuring takes long.
  if (!await exists(file)) throw new Error(`The file ${positionals[0]} does not exist.`); if (flags.save && await exists(flags.save)) throw new Error(`${flags.save} exists already. Use --update to replace it.`); const before = flags.compare ? await readReport(flags.compare) : undefined;
  const terminal = new Terminal(flags.json ? { output: process.stderr } : {}); const spinner = terminal.spinner('Starting'); const reports: BenchmarkReport[] = []; try { for (let run = 1; run <= runs; run += 1) reports.push(await measureInProcess(file, (text) => spinner.update(`Process ${run} of ${runs}: ${text}`))); } finally { spinner.stop(); }
  const report = mergeReports(reports); const comparison = before && compareReports(before, report, { thresholdPercent }); const target = flags.save ?? flags.update; if (target) { const text = `${JSON.stringify(report)}\n`; if (flags.save) await writeFile(target, text, { flag: 'wx' }); else { await writeFile(`${target}.new`, text); await rename(`${target}.new`, target); } }
  if (flags.json) process.stdout.write(`${JSON.stringify(comparison ? { report, comparison } : report, null, 2)}\n`); else printReport(terminal, report, comparison); if (target) terminal.success(`Saved ${target}`); if (comparison?.regressions.length) process.exitCode = 2; if (report.failures.length || !report.results.length) process.exitCode = 1;
}
if (process.env.DESTRUCTWAR_BENCHMARK_CHILD && process.send) await measure(process.argv[2]!);
else await main().catch((error: unknown) => { new Terminal({ output: process.stderr }).error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
