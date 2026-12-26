import { execFile } from 'node:child_process';
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { scanBuffer, type ScanOptions, type ScanReport } from './scan.js';

const run = promisify(execFile);

async function git(cwd: string, args: string[]): Promise<Buffer> {
  const { stdout } = await run('git', args, { cwd, encoding: 'buffer', maxBuffer: 64 * 1024 * 1024, windowsHide: true });
  return stdout;
}

const lines = (output: Buffer) => output.toString('utf8').split('\0').filter(Boolean);

export async function findGitRoot(cwd: string): Promise<string | undefined> {
  try { return path.resolve((await git(cwd, ['rev-parse', '--show-toplevel'])).toString('utf8').trim()); } catch { return undefined; }
}

async function requireRoot(cwd: string): Promise<string> {
  const root = await findGitRoot(cwd);
  if (!root) throw new Error('This folder is not inside a git repository.');
  return root;
}

/** Scans what is about to be committed, which can differ from the files on disk. */
export async function scanStaged(cwd: string, options: ScanOptions = {}): Promise<ScanReport> {
  const root = await requireRoot(cwd);
  const report: ScanReport = { findings: [], scanned: 0, skipped: [] };
  for (const file of lines(await git(root, ['diff', '--cached', '--name-only', '--diff-filter=ACMRT', '-z']))) {
    if (options.ignore?.ignoresPath(file)) continue;
    const [entry] = lines(await git(root, ['ls-files', '--stage', '-z', '--', `:(literal)${file}`]));
    // Submodules (mode 160000) have no file contents.
    if (!entry || entry.startsWith('160000')) continue;
    scanBuffer(await git(root, ['cat-file', 'blob', entry.split(' ')[1]!]), file, options, report);
  }
  return report;
}

export async function isTracked(cwd: string, file: string): Promise<boolean> {
  try { return (await git(cwd, ['ls-files', '-z', '--', `:(literal)${file}`])).length > 0; } catch { return false; }
}

export async function isIgnored(cwd: string, file: string): Promise<boolean> {
  try { await git(cwd, ['check-ignore', '-q', '--no-index', '--', file]); return true; } catch { return false; }
}

const MARKER = '# env-guard pre-commit check';
const COMMAND = 'npx --no-install destructwar-env-guard scan --staged || exit 1';

/** Adds the check to the pre-commit hook. An existing hook is only extended when `append` is set. */
export async function installHook(cwd: string, { append = false } = {}): Promise<{ file: string; status: 'created' | 'appended' | 'present' | 'blocked' }> {
  const root = await requireRoot(cwd);
  const file = path.resolve(root, (await git(root, ['rev-parse', '--git-path', 'hooks/pre-commit'])).toString('utf8').trim());
  let existing: string | undefined;
  try { existing = await readFile(file, 'utf8'); } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  if (existing?.includes(MARKER)) return { file, status: 'present' };
  if (existing !== undefined && (!append || !/^#!.*\b(?:ba|da|z)?sh\b/.test(existing))) return { file, status: 'blocked' };
  const [shebang, ...rest] = (existing ?? '#!/bin/sh\n').split('\n');
  await mkdir(path.dirname(file), { recursive: true });
  // The check goes first so an earlier "exit 0" in an existing hook cannot skip it.
  await writeFile(file, [shebang, MARKER, COMMAND, ...rest].join('\n'));
  await chmod(file, 0o755);
  return { file, status: existing === undefined ? 'created' : 'appended' };
}
