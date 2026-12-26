import { spawn } from 'node:child_process';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export interface CodeCheck { args: readonly unknown[]; expected: unknown }
export interface CodeResult { passed: number; total: number; problem?: string }
/** The code between the first ``` marks, or the whole answer. */
export const extractCode = (answer: string): string => (/```[\w+-]*\r?\n([\s\S]*?)```/.exec(answer)?.[1] ?? answer).trim();
/** Newer versions of Node.js know the option only without `experimental`. */
const PERMISSION = process.allowedNodeEnvironmentFlags.has('--permission') ? '--permission' : '--experimental-permission';
const HARNESS = `import { isDeepStrictEqual } from 'node:util'; const write = process.stdout.write.bind(process.stdout); let text = ''; for await (const part of process.stdin) text += part; const { name, checks, mark } = JSON.parse(text);
console.log = console.info = console.warn = console.error = () => {}; let passed = 0; let problem; try { const loaded = await import('./answer.mjs'); const run = loaded[name] ?? loaded.default; if (typeof run !== 'function') throw new Error('The function ' + name + ' does not exist.'); for (const { args, expected } of checks) { try { const value = await run(...args); if (isDeepStrictEqual(JSON.parse(JSON.stringify(value ?? null)), expected)) passed += 1; } catch (error) { problem ??= String(error?.message ?? error); } } } catch (error) { problem = String(error?.message ?? error); } write(mark + JSON.stringify({ passed, problem }), () => process.exit(0));`;
/**
 * Runs JavaScript that a model wrote, in a process of its own: without your environment, without access to files outside of its folder, without other programs, and with limits for time and memory.
 * This is not a sandbox. The code can still use the network and the processor. Run unknown models in a container.
 */
export async function runCode(answer: string, { name, checks, timeoutMs = 5000, memoryMb = 128 }: { name: string; checks: readonly CodeCheck[]; timeoutMs?: number; memoryMb?: number }): Promise<CodeResult> {
  const total = checks.length; const folder = await mkdtemp(path.join(await realpath(os.tmpdir()), 'eval-')); const code = extractCode(answer); const mark = `${Math.random()}:`;
  try {
    // Models often write the function without an export.
    await writeFile(path.join(folder, 'answer.mjs'), /(?:^|[;}\n])\s*export\b/.test(code) ? code : `${code}\nexport { ${/^[\w$]+$/.test(name) ? name : 'missing'} };`); await writeFile(path.join(folder, 'run.mjs'), HARNESS);
    return await new Promise((resolve) => {
      const child = spawn(process.execPath, [PERMISSION, '--no-warnings', `--allow-fs-read=${path.join(folder, '*')}`, `--max-old-space-size=${memoryMb}`, 'run.mjs'], { cwd: folder, env: process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot } : {}, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true }); let out = ''; let late = false; const timer = setTimeout(() => { late = true; child.kill('SIGKILL'); }, timeoutMs);
      child.stdout.on('data', (part: Buffer) => { if (out.length < 1_000_000) out += part; }); child.stdin.on('error', () => undefined); child.on('error', (error) => { clearTimeout(timer); resolve({ passed: 0, total, problem: error.message }); });
      child.on('close', () => { clearTimeout(timer); if (late) { resolve({ passed: 0, total, problem: 'The code took too long.' }); return; } const at = out.lastIndexOf(mark); if (at < 0) { resolve({ passed: 0, total, problem: 'The code ended the process.' }); return; } const { passed, problem } = JSON.parse(out.slice(at + mark.length)) as { passed: number; problem?: string }; resolve({ passed, total, ...(problem && { problem }) }); }); child.stdin.end(JSON.stringify({ name, checks, mark }));
    });
  } finally { await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); }
}
