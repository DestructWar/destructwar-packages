import { execFile, spawn } from 'node:child_process';
import path from 'node:path';
import { SecurityError } from './errors.js';

export interface ProcessPolicy {
  /** Absolute paths of programs that may run. */
  allow: readonly string[];
  /** Defaults to 30 seconds. */
  timeoutMs?: number;
  /** Limit for stdout and stderr together. Defaults to 10 MiB. */
  maxOutputBytes?: number;
  cwd?: string;
  /** The child sees only these variables, plus the few the operating system needs. */
  env?: Record<string, string>;
  input?: string | Uint8Array;
  signal?: AbortSignal;
}

export interface ProcessResult { code: number; stdout: Buffer; stderr: Buffer }

/** Marks a value that came from outside. It is refused if a program could read it as an option. */
export function untrustedArgument(value: string): string {
  if (/^[-/@]/.test(value)) throw new SecurityError('ARGUMENT_BLOCKED', 'This value could be read as an option.');
  return value;
}

/** Runs an allowed program directly, never through a shell, with time and output limits. */
export function runProcess(file: string, args: readonly string[], policy: ProcessPolicy): Promise<ProcessResult> {
  const { timeoutMs = 30_000, maxOutputBytes = 10 * 1024 * 1024 } = policy;
  const same = (a: string, b: string) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);
  if (!path.isAbsolute(file) || !policy.allow.some((allowed) => path.isAbsolute(allowed) && same(path.normalize(allowed), path.normalize(file)))) {
    return Promise.reject(new SecurityError('PROGRAM_BLOCKED', 'This program is not on the allowlist.'));
  }
  // Windows runs batch files through cmd.exe, which would interpret the arguments again.
  if (/\.(?:bat|cmd)[ .]*$/i.test(file)) return Promise.reject(new SecurityError('PROGRAM_BLOCKED', 'Batch files are not allowed.'));
  if (args.some((arg) => typeof arg !== 'string' || arg.includes('\0')) || args.reduce((sum, arg) => sum + arg.length, 0) > 30_000) {
    return Promise.reject(new SecurityError('ARGUMENT_BLOCKED', 'The arguments are not valid.'));
  }
  const base = Object.fromEntries(['SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'TMPDIR'].flatMap((name) => (process.env[name] ? [[name, process.env[name]]] : [])));

  return new Promise((resolve, reject) => {
    const child = spawn(file, args, {
      shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: { ...base, ...policy.env },
      // On Unix a new process group lets the whole tree be stopped together.
      detached: process.platform !== 'win32', ...(policy.cwd ? { cwd: policy.cwd } : {}),
    });
    const output: Record<'stdout' | 'stderr', Buffer[]> = { stdout: [], stderr: [] };
    let size = 0;
    let failure: unknown;
    const stop = (error: unknown) => { if (failure === undefined) { failure = error; killTree(child.pid, () => child.kill('SIGKILL')); } };
    const timer = setTimeout(() => stop(new SecurityError('TIMEOUT', 'The program took too long.')), timeoutMs);
    const onAbort = () => stop(policy.signal!.reason);
    if (policy.signal?.aborted) onAbort();
    policy.signal?.addEventListener('abort', onAbort, { once: true });
    for (const name of ['stdout', 'stderr'] as const) {
      child[name].on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > maxOutputBytes) stop(new SecurityError('TOO_LARGE', 'The program produced too much output.'));
        else output[name].push(chunk);
      });
    }
    child.stdin.on('error', () => { /* The program may exit without reading its input. */ });
    child.stdin.end(policy.input);
    const finish = () => { clearTimeout(timer); policy.signal?.removeEventListener('abort', onAbort); };
    child.on('error', (error) => { finish(); reject(failure ?? error); });
    child.on('close', (code) => {
      finish();
      if (failure !== undefined) reject(failure);
      else resolve({ code: code ?? -1, stdout: Buffer.concat(output.stdout), stderr: Buffer.concat(output.stderr) });
    });
  });
}

function killTree(pid: number | undefined, fallback: () => void): void {
  if (pid === undefined) return fallback();
  if (process.platform === 'win32') {
    execFile(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe'), ['/pid', String(pid), '/t', '/f'], { windowsHide: true }, (error) => { if (error) fallback(); });
  } else {
    try { process.kill(-pid, 'SIGKILL'); } catch { fallback(); }
  }
}
