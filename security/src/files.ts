import { SecurityError } from './errors.js';

export interface FileType { extension: string; mime: string }

const ascii = (buffer: Uint8Array, start: number, length: number) => Buffer.from(buffer.buffer, buffer.byteOffset, buffer.byteLength).toString('latin1', start, start + length);
const starts = (buffer: Uint8Array, ...bytes: number[]) => bytes.every((byte, index) => buffer[index] === byte);

const TYPES: readonly (FileType & { aliases?: readonly string[]; test: (b: Uint8Array) => boolean })[] = [
  { extension: 'png', mime: 'image/png', test: (b) => starts(b, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a) },
  { extension: 'jpg', aliases: ['jpeg'], mime: 'image/jpeg', test: (b) => starts(b, 0xff, 0xd8, 0xff) },
  { extension: 'gif', mime: 'image/gif', test: (b) => /^GIF8[79]a$/.test(ascii(b, 0, 6)) },
  { extension: 'webp', mime: 'image/webp', test: (b) => ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP' },
  { extension: 'wav', mime: 'audio/wav', test: (b) => ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WAVE' },
  { extension: 'ogg', aliases: ['oga', 'opus'], mime: 'audio/ogg', test: (b) => ascii(b, 0, 4) === 'OggS' },
  { extension: 'flac', mime: 'audio/flac', test: (b) => ascii(b, 0, 4) === 'fLaC' },
  { extension: 'mp3', mime: 'audio/mpeg', test: (b) => ascii(b, 0, 3) === 'ID3' || (b[0] === 0xff && (b[1]! & 0xe6) === 0xe2 && (b[2]! & 0xf0) !== 0xf0) },
  { extension: 'mp4', aliases: ['m4a'], mime: 'video/mp4', test: (b) => ascii(b, 4, 4) === 'ftyp' },
  { extension: 'webm', aliases: ['mkv'], mime: 'video/webm', test: (b) => starts(b, 0x1a, 0x45, 0xdf, 0xa3) },
  { extension: 'pdf', mime: 'application/pdf', test: (b) => ascii(b, 0, 5) === '%PDF-' },
  { extension: 'zip', mime: 'application/zip', test: (b) => starts(b, 0x50, 0x4b, 0x03, 0x04) || starts(b, 0x50, 0x4b, 0x05, 0x06) },
  { extension: 'gz', aliases: ['tgz'], mime: 'application/gzip', test: (b) => starts(b, 0x1f, 0x8b, 0x08) },
];

export interface FilePolicy {
  /** Allowed extensions, for example `['png', 'jpg']`. */
  allow: readonly string[];
  maxBytes: number;
  /** The name and media type sent by the uploader. They must agree with the contents when given. */
  name?: string;
  mime?: string;
}

/** Detects a file's type from its first bytes. */
export function detectFileType(contents: Uint8Array): FileType | undefined {
  const found = TYPES.find((type) => type.test(contents));
  return found && { extension: found.extension, mime: found.mime };
}

/** Checks size, real type, and that the claimed name and media type match. This identifies a format; it does not scan for malware. */
export function checkFile(contents: Uint8Array, policy: FilePolicy): FileType {
  if (!contents.length) throw new SecurityError('FILE_EMPTY', 'The file is empty.');
  if (contents.length > policy.maxBytes) throw new SecurityError('TOO_LARGE', 'The file is too large.');
  const type = TYPES.find((candidate) => candidate.test(contents));
  if (!type || !policy.allow.includes(type.extension)) throw new SecurityError('FILE_TYPE', 'This file type is not allowed.');
  if (policy.name !== undefined) {
    const extension = /\.([^.]+)$/.exec(policy.name)?.[1]?.toLowerCase();
    if (!extension || ![type.extension, ...(type.aliases ?? [])].includes(extension)) throw new SecurityError('FILE_MISMATCH', 'The file name does not match its contents.');
  }
  if (policy.mime !== undefined && policy.mime.split(';')[0]!.trim().toLowerCase() !== type.mime) throw new SecurityError('FILE_MISMATCH', 'The file type does not match its contents.');
  return { extension: type.extension, mime: type.mime };
}
