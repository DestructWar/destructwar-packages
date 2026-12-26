import { mkdir, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ImageError, invalid } from './errors.js';
import { type Images, type ProcessOptions, writeNew } from './images.js';

export interface BatchOptions { /** Files and folders. Folders are read without their subfolders. */ inputs: readonly string[]; folder: string; options?: ProcessOptions; /** Only makes PNG files smaller, without a change to the picture. */ optimize?: boolean; overwrite?: boolean; signal?: AbortSignal; onFile?: (result: BatchResult) => void }
export type BatchResult = { input: string; output: string; before: number; after: number; notes: string[] } | { input: string; error: string };
const ENDINGS = /\.(?:png|jpe?g|webp|avif|gif|svg)$/i;
/** Handles many files. A file that fails is reported, and the others continue. Originals are never changed, unless you name their folder and allow to overwrite. */
export async function processBatch(images: Images, { inputs, folder, options = {}, optimize = false, overwrite = false, signal, onFile }: BatchOptions): Promise<BatchResult[]> {
  const files: string[] = []; for (const input of inputs) { const found = await stat(input).catch(() => undefined); if (!found) throw invalid(`${input} does not exist.`); if (found.isDirectory()) files.push(...(await readdir(input, { withFileTypes: true })).filter((entry) => entry.isFile() && ENDINGS.test(entry.name)).map(({ name }) => path.join(input, name)).sort()); else files.push(input); }
  await mkdir(folder, { recursive: true }); const taken = new Map<string, string>(); const results: BatchResult[] = new Array(files.length) as BatchResult[]; let next = 0;
  const one = async (input: string): Promise<BatchResult> => {
    try {
      const { size } = await stat(input); const ready = optimize ? { ...await images.optimizePng(input), format: 'png', notes: [] } : await images.process(input, { ...options, ...(signal && { signal }) }); const name = `${path.basename(input).replace(/\.[^.]+$/, '')}.${ready.format === 'jpeg' ? 'jpg' : ready.format}`; const output = path.join(folder, name); const key = path.resolve(output).toLowerCase();
      const other = taken.get(key); if (other) throw new ImageError('EXISTS', `${path.basename(other)} already became ${name}.`); taken.set(key, input);
      if (overwrite) { const temporary = `${output}.${process.pid}.new`; try { await writeFile(temporary, ready.data); await rename(temporary, output); } catch (error) { await rm(temporary, { force: true }); throw error; } } else await writeNew(output, ready.data); return { input, output, before: size, after: ready.data.length, notes: ready.notes };
    } catch (error) { signal?.throwIfAborted(); return { input, error: (error as Error).message }; }
  };
  await Promise.all(Array.from({ length: Math.min(4, files.length) }, async () => { while (next < files.length) { signal?.throwIfAborted(); const at = next; next += 1; const result = await one(files[at]!); results[at] = result; onFile?.(result); } })); return results;
}
