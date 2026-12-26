#!/usr/bin/env node
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { diagnose } from './diagnose.js';
import { createExample } from './env-text.js';
import { findGitRoot, installHook, scanStaged } from './git.js';
import { IgnoreList, scanPaths, type Finding, type ScanReport } from './scan.js';

const HELP = `destructwar-env-guard <command> [options]

Commands
  scan [paths...]      Look for secrets in files (default: the current folder)
  scan --staged        Look for secrets in what is about to be committed
  doctor               Check .env, .env.example and .gitignore
  example              Create .env.example from .env without any values
  install-hook         Run "scan --staged" before every commit

Options
  --format <type>      text, json or github (annotations for GitHub Actions)
  --env <file>         Environment file (default: .env)
  --force              With example, replace an existing file
  --append             With install-hook, extend an existing hook
  --help               Show this help

Ignore a line with the comment "env-guard-ignore", or list paths and fingerprints in
.envguardignore. Exit codes: 0 clean, 1 findings, 2 the scan could not run.
Everything runs locally. This tool makes no network requests.
`;

async function main(): Promise<number> {
  const { values: flags, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      staged: { type: 'boolean', default: false },
      format: { type: 'string', default: 'text' },
      env: { type: 'string', default: '.env' },
      force: { type: 'boolean', default: false },
      append: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  const [command, ...rest] = positionals;
  if (flags.help || !command) { process.stdout.write(HELP); return flags.help ? 0 : 2; }
  const cwd = process.cwd();

  switch (command) {
    case 'scan': {
      if (!['text', 'json', 'github'].includes(flags.format)) throw new Error(`Unknown format "${flags.format}".`);
      const ignore = await loadIgnore(flags.staged ? (await findGitRoot(cwd)) ?? cwd : cwd);
      const report = flags.staged ? await scanStaged(cwd, { ignore }) : await scanPaths(rest.length ? rest : ['.'], { cwd, ignore });
      print(report, flags.format);
      return report.findings.length ? 1 : 0;
    }
    case 'doctor': {
      const results = await diagnose(cwd, flags.env);
      for (const { level, message } of results) console.log(`${level.padEnd(8)} ${message}`);
      return results.some((result) => result.level === 'error') ? 1 : 0;
    }
    case 'example': {
      const target = `${flags.env}.example`;
      const text = createExample(await readFile(flags.env, 'utf8'));
      try { await writeFile(target, text, { flag: flags.force ? 'w' : 'wx' }); } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new Error(`${target} already exists. Use --force to replace it.`);
        throw error;
      }
      console.log(`created  ${target}`);
      return 0;
    }
    case 'install-hook': {
      const { file, status } = await installHook(cwd, { append: flags.append });
      if (status === 'blocked') throw new Error('A pre-commit hook already exists. Use --append to extend a shell hook, or add "destructwar-env-guard scan --staged" to it yourself.');
      console.log(`${status.padEnd(8)} ${path.relative(cwd, file).replaceAll('\\', '/')}`);
      return 0;
    }
    default: throw new Error(`Unknown command "${command}". Run with --help.`);
  }
}

async function loadIgnore(folder: string): Promise<IgnoreList> {
  try { return new IgnoreList(await readFile(path.join(folder, '.envguardignore'), 'utf8')); } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return new IgnoreList();
    throw error;
  }
}

function print(report: ScanReport, format: string): void {
  if (format === 'json') { console.log(JSON.stringify(report, null, 2)); return; }
  for (const finding of report.findings) console.log(format === 'github' ? annotation(finding) : `${finding.file}:${finding.line}:${finding.column}  ${finding.description}  ${finding.preview}  ${finding.fingerprint}`);
  for (const { file, reason } of report.skipped) console.log(`skipped  ${file} (${reason})`);
  console.log(`${report.findings.length} secret(s) found in ${report.scanned} file(s).`);
}

function annotation({ file, line, column, description, fingerprint }: Finding): string {
  const escape = (text: string) => text.replace(/[%\r\n:,]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`);
  return `::error file=${escape(file)},line=${line},col=${column}::${escape(description)} (fingerprint ${fingerprint})`;
}

await main().then((code) => { process.exitCode = code; }, (error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 2;
});
