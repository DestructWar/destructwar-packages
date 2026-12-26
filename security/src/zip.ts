import { SecurityError } from './errors.js';
import { resolveInside } from './paths.js';

export interface ZipLimits {
  maxEntries?: number;
  /** Total size after extraction. Defaults to 100 MiB. */
  maxTotalBytes?: number;
  maxEntryBytes?: number;
  /** Highest allowed ratio of extracted to compressed size, for entries over 1 MiB. Defaults to 100. */
  maxRatio?: number;
}

export interface ZipEntry { name: string; compressedBytes: number; bytes: number; directory: boolean }

/**
 * Inspects a ZIP file's directory before extraction. Refuses unsafe paths, links, encryption, overlapping
 * entries, ZIP64 and oversized contents. Sizes are the archive's own claims, so the extractor must also
 * stop at `bytes` for each entry.
 */
export function inspectZip(contents: Uint8Array, limits: ZipLimits = {}): ZipEntry[] {
  const { maxEntries = 1000, maxTotalBytes = 100 * 1024 * 1024, maxEntryBytes = maxTotalBytes, maxRatio = 100 } = limits;
  const zip = Buffer.from(contents.buffer, contents.byteOffset, contents.byteLength);
  const refuse = (code: string, message: string): never => { throw new SecurityError(code, message); };
  const broken = () => refuse('ZIP_INVALID', 'The archive is damaged or not supported.');

  const end = zip.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1'));
  if (end < 0 || end + 22 > zip.length || end + 22 + zip.readUInt16LE(end + 20) !== zip.length) broken();
  const count = zip.readUInt16LE(end + 10);
  const directorySize = zip.readUInt32LE(end + 12);
  const directoryStart = zip.readUInt32LE(end + 16);
  if (zip.readUInt16LE(end + 4) || zip.readUInt16LE(end + 6) || zip.readUInt16LE(end + 8) !== count || count === 0xffff || directoryStart + directorySize !== end) broken();
  if (count > maxEntries) refuse('ZIP_LIMIT', 'The archive contains too many files.');

  const entries: ZipEntry[] = [];
  const ranges: [number, number][] = [];
  const names = new Set<string>();
  let total = 0;
  let at = directoryStart;
  for (let i = 0; i < count; i++) {
    if (at + 46 > end || zip.readUInt32LE(at) !== 0x02014b50) broken();
    const flags = zip.readUInt16LE(at + 8);
    const method = zip.readUInt16LE(at + 10);
    const compressedBytes = zip.readUInt32LE(at + 20);
    const bytes = zip.readUInt32LE(at + 24);
    const nameLength = zip.readUInt16LE(at + 28);
    const mode = zip.readUInt32LE(at + 38) >>> 16;
    const local = zip.readUInt32LE(at + 42);
    const rawName = zip.subarray(at + 46, at + 46 + nameLength);
    at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
    if (at > end) broken();
    if (compressedBytes === 0xffffffff || bytes === 0xffffffff || local === 0xffffffff) broken();
    if (flags & 0x2041) refuse('ZIP_ENCRYPTED', 'Encrypted archives are not allowed.');
    if (method !== 0 && method !== 8) broken();
    if (method === 0 && compressedBytes !== bytes) broken();
    // Upper mode bits 0xA000 mark a symbolic link.
    if ((mode & 0xf000) !== 0 && (mode & 0xf000) !== 0x8000 && (mode & 0xf000) !== 0x4000) refuse('ZIP_LINK', 'The archive contains links or special files.');

    const name = rawName.toString('utf8');
    const directory = name.endsWith('/');
    if (name.includes('\\') || name.includes('\ufffd')) refuse('PATH_BLOCKED', 'The archive contains an unsafe path.');
    resolveInside('/archive', directory ? name.slice(0, -1) : name);
    const key = name.normalize('NFC').toLowerCase();
    if (names.has(key)) refuse('ZIP_INVALID', 'The archive contains the same path twice.');
    names.add(key);

    if (local + 30 > directoryStart || zip.readUInt32LE(local) !== 0x04034b50) broken();
    const localName = zip.readUInt16LE(local + 26);
    const dataStart = local + 30 + localName + zip.readUInt16LE(local + 28);
    if (dataStart + compressedBytes > directoryStart || !zip.subarray(local + 30, local + 30 + localName).equals(rawName)) broken();
    ranges.push([local, dataStart + compressedBytes]);

    total += bytes;
    if (bytes > maxEntryBytes || total > maxTotalBytes) refuse('ZIP_LIMIT', 'The archive is too large when extracted.');
    if (bytes > 1024 * 1024 && bytes / Math.max(compressedBytes, 1) > maxRatio) refuse('ZIP_LIMIT', 'The archive is compressed suspiciously well.');
    entries.push({ name, compressedBytes, bytes, directory });
  }
  if (at !== end) broken();
  ranges.sort((a, b) => a[0] - b[0]);
  if (ranges.some(([start], index) => index > 0 && start < ranges[index - 1]![1])) refuse('ZIP_OVERLAP', 'The archive contains overlapping files.');
  return entries;
}
