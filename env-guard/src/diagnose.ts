import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { readEnvEntries } from './env-text.js';
import { findGitRoot, isIgnored, isTracked } from './git.js';
import { scanText } from './scan.js';

export interface Diagnosis { level: 'error' | 'warning' | 'ok'; message: string }

async function read(file: string): Promise<string | undefined> {
  try { return await readFile(file, 'utf8'); } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

/** Checks how .env files are set up in a project. Messages contain names and line numbers, never values. */
export async function diagnose(cwd: string, envFile = '.env'): Promise<Diagnosis[]> {
  const results: Diagnosis[] = [];
  const add = (level: Diagnosis['level'], message: string) => results.push({ level, message });
  const example = `${envFile}.example`;
  const [text, exampleText] = await Promise.all([read(path.join(cwd, envFile)), read(path.join(cwd, example))]);

  if (await findGitRoot(cwd)) {
    if (await isTracked(cwd, envFile)) add('error', `${envFile} is tracked by git. Run "git rm --cached ${envFile}" and replace every secret it contains.`);
    else if (await isIgnored(cwd, envFile)) add('ok', `${envFile} is ignored by git.`);
    else add('error', `${envFile} is not covered by .gitignore.`);
  } else add('warning', 'Not a git repository, so ignore rules were not checked.');

  if (text === undefined) add('warning', `${envFile} does not exist.`);
  else {
    const entries = readEnvEntries(text);
    const names = new Set<string>();
    for (const { name, value, line } of entries) {
      if (names.has(name)) add('warning', `${name} is defined more than once (line ${line}). The last value wins.`);
      names.add(name);
      if (!value) add('warning', `${name} is empty (line ${line}).`);
    }
    if (process.platform !== 'win32' && (await stat(path.join(cwd, envFile))).mode & 0o077) add('warning', `${envFile} can be read by other users. Run "chmod 600 ${envFile}".`);
    if (exampleText !== undefined) {
      const documented = new Set(readEnvEntries(exampleText).map((entry) => entry.name));
      for (const name of documented) if (!names.has(name)) add('error', `${name} is listed in ${example} but missing from ${envFile}.`);
      for (const name of names) if (!documented.has(name)) add('warning', `${name} is not documented in ${example}.`);
    }
  }
  if (exampleText === undefined) add('warning', `${example} does not exist. Run "destructwar-env-guard example".`);
  else for (const finding of scanText(exampleText, example)) add('error', `${example} line ${finding.line} contains a real secret (${finding.description}).`);
  return results;
}
