export const FORMATS = ['png', 'jpeg', 'webp', 'avif', 'gif'] as const; export type ImageFormat = (typeof FORMATS)[number];
/** The real format, from the first bytes. A file name says nothing about the content. SVG is recognized only to be refused, unless it is allowed. */
export function detectFormat(data: Uint8Array): ImageFormat | 'svg' | undefined {
  const bytes = Buffer.from(data.buffer, data.byteOffset, Math.min(data.byteLength, 1024)); const at = (start: number, text: string) => bytes.toString('latin1', start, start + text.length) === text;
  if (at(0, '\x89PNG\r\n\x1a\n')) return 'png'; if (at(0, '\xff\xd8\xff')) return 'jpeg'; if (at(0, 'RIFF') && at(8, 'WEBP')) return 'webp'; if (at(0, 'GIF87a') || at(0, 'GIF89a')) return 'gif'; if (at(4, 'ftyp') && /avi[fs]/.test(bytes.toString('latin1', 8, Math.min(bytes.length, Math.max(16, Math.min(bytes.readUInt32BE(0), 64)))))) return 'avif';
  return /^\uFEFF?\s*(?:<\?xml[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*|<!DOCTYPE[^>]*>\s*)*<svg[\s>]/i.test(bytes.toString('utf8')) ? 'svg' : undefined;
}
/** What the EXIF data tells about the person who took the picture. */
export function readExif(exif: Uint8Array | undefined): { location: boolean; camera: boolean; time: boolean } {
  const found = { location: false, camera: false, time: false }; if (!exif) return found; let data = Buffer.from(exif.buffer, exif.byteOffset, exif.byteLength); if (data.toString('latin1', 0, 6) === 'Exif\0\0') data = data.subarray(6); if (data.length < 8) return found; const little = data.toString('latin1', 0, 2) === 'II';
  const short = (at: number) => (little ? data.readUInt16LE(at) : data.readUInt16BE(at)); const long = (at: number) => (little ? data.readUInt32LE(at) : data.readUInt32BE(at)); const start = long(4); if (start + 2 > data.length) return found; const count = short(start);
  for (let i = 0; i < count && start + 14 + i * 12 <= data.length; i += 1) { const tag = short(start + 2 + i * 12); if (tag === 0x8825) found.location = true; else if (tag === 0x010f || tag === 0x0110) found.camera = true; else if (tag === 0x0132 || tag === 0x8769) found.time = true; } return found;
}
