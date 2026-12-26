#!/usr/bin/env node
import path from 'node:path';
import { parseArgs } from 'node:util';
import { Terminal } from '@destructwar/terminal';
import { type BatchResult, FORMATS, type ImageFormat, Images, type ProcessOptions, processBatch } from './index.js';

const HELP = `destructwar-image <command> <files or folders> [options]

  info                 Size, format and metadata of files
  convert              Change files and save them in another folder
  optimize             Make PNG files smaller without changing the picture

  --out <folder>       Where to save. Needed for convert and optimize
  --to <format>        ${FORMATS.join(', ')}
  --width, --height    New size in pixels
  --fit <way>          inside, cover, contain or fill (inside)
  --enlarge            Also make small pictures larger
  --trim               Cut off an empty border
  --replace <a=b>      Change a color, such as #ff0000=#00ff00. Can be repeated
  --remove <color>     Make a color transparent
  --recolor <color>    Give a shape one color. For icons
  --tolerance <0-100>  How similar a color may be, for --replace and --remove
  --background <color> Fill transparent parts
  --quality <1-100>    For jpeg, webp and avif
  --lossless           For webp and avif
  --colors <n>         At most 2, 4, 16 or 256 colors, for png
  --keep-metadata      Keep location, camera and other data
  --allow-svg          Read SVG files. Only for files you trust
  --overwrite          Replace existing files
  --json               Print the results as JSON
`;
const text = { type: 'string' } as const; const flag = { type: 'boolean' } as const;
async function main(): Promise<void> {
  const { values: flags, positionals: [command, ...inputs] } = parseArgs({ allowPositionals: true, options: { out: text, to: text, width: text, height: text, fit: text, enlarge: flag, trim: flag, replace: { type: 'string', multiple: true }, remove: text, recolor: text, tolerance: text, background: text, quality: text, lossless: flag, colors: text, 'keep-metadata': flag, 'allow-svg': flag, overwrite: flag, json: flag, help: { type: 'boolean', short: 'h' } } });
  if (flags.help) { process.stdout.write(HELP); return; } if (!command || !['info', 'convert', 'optimize'].includes(command)) throw new Error('Name a command: info, convert or optimize. More: destructwar-image --help'); if (!inputs.length) throw new Error('Name at least one file.');
  const number = (value: string) => Number(value); const images = new Images({ allowSvg: flags['allow-svg'] ?? false, concurrency: 4 }); const terminal = new Terminal(flags.json ? { output: process.stderr } : {}); const size = (bytes: number) => (bytes < 1024 ? `${bytes} B` : bytes < 1_048_576 ? `${(bytes / 1024).toFixed(1)} kB` : `${(bytes / 1_048_576).toFixed(1)} MB`);
  if (command === 'info') {
    const list = await Promise.all(inputs.map(async (file) => { try { return { file, ...await images.inspect(file) }; } catch (error) { process.exitCode = 1; return { file, error: (error as Error).message }; } })); if (flags.json) { process.stdout.write(`${JSON.stringify(list, null, 2)}\n`); return; }
    for (const entry of list) { terminal.heading(path.basename(entry.file)); if ('error' in entry) { terminal.error(String(entry.error)); continue; } const { metadata } = entry; terminal.fields([['Format', entry.format], ['Size', `${entry.width} x ${entry.height}`], ['File', size(entry.bytes)], ['Transparent', entry.transparent ? 'Yes' : 'No'], ['Frames', entry.frames > 1 ? entry.frames : undefined], ['Metadata', Object.entries({ EXIF: metadata.exif, XMP: metadata.xmp, IPTC: metadata.iptc, 'color profile': metadata.colorProfile }).filter(([, has]) => has).map(([name]) => name).join(', ') || 'None']]); if (metadata.location) terminal.warn('The file contains the place where it was taken.'); } return;
  }
  const { out: folder } = flags; if (!folder) throw new Error('Name a folder with --out.'); const tolerance = flags.tolerance === undefined ? {} : { tolerance: number(flags.tolerance) };
  const options: ProcessOptions = { ...((flags.width || flags.height) && { resize: { ...(flags.width && { width: number(flags.width) }), ...(flags.height && { height: number(flags.height) }), ...(flags.fit && { fit: flags.fit as 'inside' }), enlarge: flags.enlarge ?? false } }), ...(flags.trim && { trim: true }), ...(flags.replace && { replace: flags.replace.map((pair) => { const [from = '', to = ''] = pair.split('='); return { from, to, ...tolerance }; }) }), ...(flags.remove && { remove: { color: flags.remove, ...tolerance } }), ...(flags.recolor && { recolor: { color: flags.recolor } }), ...(flags.background && { background: flags.background }), ...(flags.to && { format: (flags.to === 'jpg' ? 'jpeg' : flags.to) as ImageFormat }), ...(flags.quality && { quality: number(flags.quality) }), ...(flags.lossless && { lossless: true }), ...(flags.colors && { colors: number(flags.colors) as 256 }), ...(flags['keep-metadata'] && { keepMetadata: true }) };
  let count = 0; const spinner = terminal.spinner('Working'); let results: BatchResult[]; try { results = await processBatch(images, { inputs, folder, options, optimize: command === 'optimize', overwrite: flags.overwrite ?? false, onFile: () => { count += 1; spinner.update(`${count} files`); } }); } finally { spinner.stop(); }
  if (flags.json) process.stdout.write(`${JSON.stringify(results, null, 2)}\n`); else { const done = results.flatMap((result) => ('error' in result ? [] : [result])); if (done.length) terminal.table(done.map(({ input, output, before, after }) => ({ file: path.basename(input), saved: path.basename(output), before: size(before), after: size(after) })), ['file', 'saved', { key: 'before', align: 'right' }, { key: 'after', align: 'right' }]); for (const result of results) if ('error' in result) terminal.error(`${path.basename(result.input)}: ${result.error}`); else for (const note of result.notes) terminal.warn(`${path.basename(result.input)}: ${note}`); if (!results.length) terminal.warn('No images were found.'); }
  if (results.some((result) => 'error' in result)) process.exitCode = 1;
}
await main().catch((error: unknown) => { new Terminal({ output: process.stderr }).error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
