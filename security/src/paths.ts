import { realpath } from 'node:fs/promises';
import path from 'node:path';
import { SecurityError } from './errors.js';

const DEVICE = /^(?:con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)/i;

/** Joins an untrusted relative path to a root. Rules are the same on every platform, so results do not depend on the host. */
export function resolveInside(root: string, untrusted: string): string {
  const refuse = (): never => { throw new SecurityError('PATH_BLOCKED', 'This path is not allowed.'); };
  if (!untrusted || untrusted.length > 1024 || /[\u0000-\u001f<>:"|?*]/.test(untrusted)) refuse();
  const parts = untrusted.split(/[\\/]/);
  // Leading slashes give an empty first part, which also covers absolute and UNC paths.
  if (parts.some((part) => part === '' || part === '.' || part === '..' || /[ .]$/.test(part) || DEVICE.test(part))) refuse();
  const base = path.resolve(root);
  const target = path.join(base, ...parts);
  if (!target.startsWith(base.endsWith(path.sep) ? base : base + path.sep)) refuse();
  return target;
}

/**
 * Like `resolveInside`, and also refuses symbolic links that lead outside the root.
 * The folder must not be writable by untrusted users, since a link could be swapped in after the check.
 */
export async function resolveInsideReal(root: string, untrusted: string): Promise<string> {
  const target = resolveInside(root, untrusted);
  const base = await realpath(root);
  let existing = target;
  for (;;) {
    try {
      const real = await realpath(existing);
      const relative = path.relative(base, real);
      if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) throw new SecurityError('PATH_BLOCKED', 'This path is not allowed.');
      return target;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      existing = path.dirname(existing);
    }
  }
}

/** Turns untrusted text into a single safe file name. Arabic and other letters are kept. */
export function safeFileName(untrusted: string, fallback = 'file'): string {
  let name = untrusted.normalize('NFC').replace(/[\p{C}<>:"/\\|?*]/gu, '_').replace(/^[ .]+|[ .]+$/g, '');
  while (Buffer.byteLength(name) > 200) name = Array.from(name).slice(0, -1).join('');
  name = name.replace(/[ .]+$/, '');
  if (!name || /^_+$/.test(name)) return fallback;
  return DEVICE.test(name) ? `_${name}` : name;
}
