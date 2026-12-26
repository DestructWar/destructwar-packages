import { fileURLToPath } from 'node:url';

/** Folder of this file. The package exists as import and require, and `import.meta` or `__dirname` exist only in one of them. */
export function ownFile(name: string): string {
  const before = Error.prepareStackTrace; let file: string | null | undefined;
  try { Error.prepareStackTrace = (_error, sites) => { file = sites[0]?.getFileName(); return ''; }; void new Error().stack; } finally { Error.prepareStackTrace = before; }
  if (!file) throw new Error('The file of the music worker was not found. Set the option workerFile.');
  return (file.startsWith('file:') ? fileURLToPath(file) : file).replace(/[^\\/]+$/, name);
}
