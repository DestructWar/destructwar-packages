import { createHash } from 'node:crypto';
import { lstat, readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { RULES, type SecretRule } from './rules.js';

export interface Finding {
  file: string;
  line: number;
  column: number;
  rule: string;
  description: string;
  /** Safe to print: a short prefix and the length. */
  preview: string;
  /** Identifies this secret in an ignore file without revealing it. */
  fingerprint: string;
}

export interface ScanOptions {
  rules?: readonly SecretRule[];
  ignore?: IgnoreList;
  /** Files larger than this are reported as skipped. Defaults to 2 MiB. */
  maxFileBytes?: number;
}

export interface ScanReport { findings: Finding[]; scanned: number; skipped: { file: string; reason: string }[] }

const INLINE_IGNORE = /env-guard-ignore/;
const SKIPPED_FOLDERS = new Set(['node_modules', '.git']);

export function maskSecret(secret: string): string {
  const shown = secret.length >= 20 ? 4 : 0;
  return `${secret.slice(0, shown)}${'*'.repeat(8)} (${secret.length} characters)`;
}

export function fingerprint(secret: string): string {
  return createHash('sha256').update(`env-guard\0${secret}`).digest('hex').slice(0, 24);
}

/** Paths and fingerprints that should not be reported. */
export class IgnoreList {
  private readonly paths: RegExp[] = [];
  private readonly fingerprints = new Set<string>();

  constructor(text = '') {
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.replace(/(?:^|\s)#.*$/, '').trim();
      if (!line) continue;
      if (/^[0-9a-f]{24}$/.test(line)) this.fingerprints.add(line);
      else this.paths.push(globToRegExp(line));
    }
  }

  ignoresPath(file: string): boolean {
    const normal = file.replaceAll('\\', '/');
    return this.paths.some((pattern) => pattern.test(normal));
  }

  ignoresFingerprint(value: string): boolean {
    return this.fingerprints.has(value);
  }
}

/** Supports `*`, `**`, `?`, a trailing slash for folders, and names without a slash at any depth. */
export function globToRegExp(glob: string): RegExp {
  let pattern = glob.replaceAll('\\', '/').replace(/^\.?\//, '');
  const anchored = pattern.replace(/\/$/, '').includes('/') || /^\.?\//.test(glob);
  if (pattern.endsWith('/')) pattern += '**';
  const body = pattern.replace(/\*\*\/|\*\*|\*|\?|[.+^${}()|[\]\\]/g, (token) => ({ '**/': '(?:[^/]+/)*', '**': '.*', '*': '[^/]*', '?': '[^/]' })[token] ?? `\\${token}`);
  return new RegExp(`^${anchored ? '' : '(?:.*/)?'}${body}$`);
}

export function scanText(text: string, file = '(text)', options: ScanOptions = {}): Finding[] {
  const { rules = RULES, ignore } = options;
  const findings: Finding[] = [];
  const lines = text.split('\n');
  for (const [index, line] of lines.entries()) {
    if (INLINE_IGNORE.test(line)) continue;
    const taken: [number, number][] = [];
    for (const rule of rules) {
      for (const { start, secret } of matches(rule, line)) {
        const end = start + secret.length;
        if (taken.some(([from, to]) => start < to && end > from)) continue;
        taken.push([start, end]);
        const id = fingerprint(secret);
        if (ignore?.ignoresFingerprint(id)) continue;
        findings.push({ file, line: index + 1, column: start + 1, rule: rule.id, description: rule.description, preview: rule.id === 'private-key' ? 'private key block' : maskSecret(secret), fingerprint: id });
      }
    }
  }
  return findings;
}

/** Very long lines (minified files) are scanned in overlapping pieces to keep matching time bounded. */
function* matches(rule: SecretRule, line: string): Generator<{ start: number; secret: string }> {
  const size = 8192;
  const overlap = 512;
  let reported = -1;
  for (let offset = 0; offset === 0 || offset < line.length; offset += size - overlap) {
    const piece = line.slice(offset, offset + size);
    for (const match of piece.matchAll(rule.pattern)) {
      const secret = match[1]!;
      const start = offset + match.index + match[0].lastIndexOf(secret);
      if (start <= reported || (rule.accept && !rule.accept(secret))) continue;
      reported = start;
      yield { start, secret };
    }
    if (offset + size >= line.length) break;
  }
}

export function decodeText(buffer: Buffer): string | undefined {
  if (buffer[0] === 0xff && buffer[1] === 0xfe) return buffer.toString('utf16le');
  return buffer.subarray(0, 8000).includes(0) ? undefined : buffer.toString('utf8');
}

export function scanBuffer(buffer: Buffer, file: string, options: ScanOptions, report: ScanReport): void {
  if (buffer.length > (options.maxFileBytes ?? 2 * 1024 * 1024)) { report.skipped.push({ file, reason: 'too large' }); return; }
  const text = decodeText(buffer);
  if (text === undefined) return;
  report.scanned++;
  report.findings.push(...scanText(text, file, options));
}

/** Scans files and folders. Symbolic links, node_modules and .git are not followed. */
export async function scanPaths(targets: readonly string[], options: ScanOptions & { cwd?: string } = {}): Promise<ScanReport> {
  const cwd = path.resolve(options.cwd ?? '.');
  const report: ScanReport = { findings: [], scanned: 0, skipped: [] };
  const seen = new Set<string>();
  const visit = async (absolute: string): Promise<void> => {
    if (seen.has(absolute)) return;
    seen.add(absolute);
    const name = (path.relative(cwd, absolute) || '.').replaceAll('\\', '/');
    if (options.ignore?.ignoresPath(name)) return;
    const info = await lstat(absolute);
    if (info.isDirectory()) {
      for (const entry of (await readdir(absolute)).sort()) if (!SKIPPED_FOLDERS.has(entry)) await visit(path.join(absolute, entry));
    } else if (info.isFile()) {
      if (info.size > (options.maxFileBytes ?? 2 * 1024 * 1024)) report.skipped.push({ file: name, reason: 'too large' });
      else {
        try { scanBuffer(await readFile(absolute), name, options, report); } catch (error) {
          report.skipped.push({ file: name, reason: (error as NodeJS.ErrnoException).code ?? 'unreadable' });
        }
      }
    }
  };
  for (const target of targets) await visit(path.resolve(cwd, target));
  return report;
}
