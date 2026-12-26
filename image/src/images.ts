import { open, readFile, stat } from 'node:fs/promises';
import sharp, { type Sharp } from 'sharp';
import { ImageError, type ImageErrorCode, invalid } from './errors.js';
import { FORMATS, type ImageFormat, detectFormat, readExif } from './inspect.js';
import { type Recolor, type RemoveColor, type ReplaceColor, applySteps, hasTransparency, parseColor, recolor, removeColor, replaceColor } from './pixels.js';

export interface ImageLimits { /** 20 MB. */ maxBytes: number; /** 40 million. A small file can hold an enormous picture. */ maxPixels: number; /** 16,384. */ maxSide: number; /** 30,000. */ timeoutMs: number; /** Images at the same time. More wait. */ concurrency: number; /** Waiting images above this are refused with `BUSY`. */ maxWaiting: number }
export interface ImagesOptions extends Partial<ImageLimits> { formats?: readonly ImageFormat[]; /** SVG can point to other files and be slow to draw. Allow it only for your own files. */ allowSvg?: boolean }
export interface ImageInfo { format: ImageFormat | 'svg'; width: number; height: number; bytes: number; /** 1 for a still picture. */ frames: number; transparent: boolean; density: number | null; metadata: { exif: boolean; xmp: boolean; iptc: boolean; colorProfile: boolean; /** Personal information inside of the EXIF data. */ location: boolean; camera: boolean; time: boolean } }
export interface ProcessOptions {
  resize?: { width?: number; height?: number; /** `inside` keeps the whole picture, `cover` cuts, `contain` adds a border, `fill` stretches. */ fit?: 'inside' | 'cover' | 'contain' | 'fill'; /** Without it, small pictures stay small. */ enlarge?: boolean; /** For small pixel art. */ sharpPixels?: boolean };
  /** Cuts off a border of one color or without content. */ trim?: boolean; replace?: ReplaceColor | readonly ReplaceColor[]; remove?: RemoveColor; recolor?: Recolor; /** Fills transparent parts. */ background?: string;
  format?: ImageFormat; /** 1 to 100. */ quality?: number; lossless?: boolean; /** PNG only: at most this many colors. Smaller, but not the same picture. */ colors?: 2 | 4 | 16 | 256; /** Location, camera and other data are removed otherwise. */ keepMetadata?: boolean; signal?: AbortSignal;
}
export interface ProcessedImage { data: Buffer; format: ImageFormat; width: number; height: number; notes: string[] }
export interface OptimizedImage { data: Buffer; before: number; after: number; /** 25 means a quarter smaller. */ savedPercent: number }
export type ImageInput = Uint8Array | string;
const DEFAULTS: ImageLimits = { maxBytes: 20 * 1_048_576, maxPixels: 40_000_000, maxSide: 16_384, timeoutMs: 30_000, concurrency: 2, maxWaiting: 100 };
const TRANSPARENT = { r: 0, g: 0, b: 0, alpha: 0 };

/** Checks and changes images within limits. The limits hold for all calls of one object together. */
export class Images {
  private readonly limits: ImageLimits; private readonly formats: readonly string[]; private active = 0; private readonly waiting: (() => void)[] = [];
  constructor({ formats = FORMATS, allowSvg = false, ...limits }: ImagesOptions = {}) { this.limits = { ...DEFAULTS, ...limits }; for (const [name, value] of Object.entries(this.limits)) if (!Number.isFinite(value) || value < (name === 'maxWaiting' ? 0 : 1)) throw invalid(`${name} must be a positive number.`); this.formats = allowSvg ? [...formats, 'svg'] : formats; }

  /** Reads size and metadata without drawing the picture. */
  async inspect(input: ImageInput): Promise<ImageInfo> { return this.turn(async () => (await this.load(input)).info); }
  async process(input: ImageInput, options: ProcessOptions = {}): Promise<ProcessedImage> {
    const { resize, trim, replace, remove, recolor: paint, background, quality, colors, lossless = false, keepMetadata = false, signal } = options; this.check(options); const steps = [...(replace ? [replace].flat().map(replaceColor) : []), ...(remove ? [removeColor(remove)] : []), ...(paint ? [recolor(paint)] : [])]; const fill = background === undefined ? undefined : parseColor(background);
    return this.turn(async () => {
      signal?.throwIfAborted(); const { data, info } = await this.load(input); const format = options.format ?? (info.format === 'svg' ? 'png' : info.format); const notes = info.frames > 1 ? [`Only the first of ${info.frames} frames is kept.`] : []; let image = this.open(data).autoOrient(); if (keepMetadata) image = image.keepExif().keepXmp();
      if (trim) image = image.trim(); if (resize) { const { width, height, fit = 'inside', enlarge = false, sharpPixels = false } = resize; image = image.resize({ ...(width && { width }), ...(height && { height }), fit, withoutEnlargement: !enlarge, background: TRANSPARENT, ...(sharpPixels && { kernel: 'nearest' as const }) }); }
      if (steps.length) {
        const raw = await this.guard(image.toColourspace('srgb').ensureAlpha().raw({ depth: 'uchar' }).toBuffer({ resolveWithObject: true })); signal?.throwIfAborted(); if (paint && !paint.shade && !remove && !hasTransparency(raw.data)) throw invalid('This image has no transparent parts, so one color would fill all of it. Remove the background color first.');
        await applySteps(raw.data, steps); const { width, height } = raw.info; let next = this.timed(sharp(raw.data, { raw: { width, height, channels: 4 }, limitInputPixels: false })); if (keepMetadata) { if (info.metadata.exif || info.metadata.xmp) notes.push('Metadata is not kept when colors change.'); } if (fill) next = next.flatten({ background: { r: fill[0], g: fill[1], b: fill[2] } }); image = next;
      } else if (fill) image = image.flatten({ background: { r: fill[0], g: fill[1], b: fill[2] } });
      // JPEG has no transparency, and would show black instead.
      if (format === 'jpeg' && !fill) image = image.flatten({ background: '#ffffff' });
      const encoded = format === 'png' ? image.png({ compressionLevel: 9, effort: 10, palette: false, ...(colors && { palette: true, colours: colors, ...(quality && { quality }) }) }) : format === 'jpeg' ? image.jpeg({ quality: quality ?? 82, mozjpeg: true }) : format === 'webp' ? image.webp(lossless ? { lossless, exact: false } : { quality: quality ?? 82, smartSubsample: true }) : format === 'avif' ? image.avif(lossless ? { lossless } : { quality: quality ?? 55 }) : image.gif();
      const { data: result, info: { width, height } } = await this.guard(encoded.toBuffer({ resolveWithObject: true })); signal?.throwIfAborted(); return { data: result, format, width, height, notes };
    });
  }
  /** Makes a PNG smaller without changing a single visible pixel, and checks that. Never returns a larger file. Metadata is removed. PNG files with 16 bits for each color are returned as they are. */
  async optimizePng(input: ImageInput): Promise<OptimizedImage> {
    return this.turn(async () => {
      const { data, info } = await this.load(input); if (info.format !== 'png') throw new ImageError('NOT_ALLOWED', 'Only PNG images can be optimized without loss.'); const { depth } = await sharp(data, { limitInputPixels: false }).metadata(); let best: Buffer = Buffer.from(data);
      if (depth !== 'ushort') {
        const { data: visible, info: { width, height } } = await this.pixels(this.open(data).autoOrient()); const opaque = !hasTransparency(visible); const seen = new Set<number>(); for (let i = 0; i < visible.length && seen.size <= 256; i += 4) seen.add(visible.readUInt32LE(i));
        const source = () => { const image = this.timed(sharp(visible, { raw: { width, height, channels: 4 }, limitInputPixels: false })); return opaque ? image.removeAlpha() : image; };
        for (const attempt of [source().png({ compressionLevel: 9, adaptiveFiltering: false }), source().png({ compressionLevel: 9, adaptiveFiltering: true }), ...(seen.size <= 256 ? [source().png({ palette: true, colours: Math.max(2, seen.size), quality: 100, dither: 0, compressionLevel: 9, effort: 10 })] : [])]) { const { data: result } = await this.guard(attempt.toBuffer({ resolveWithObject: true })); if (result.length < best.length && (await this.pixels(sharp(result))).data.equals(visible)) best = result; }
      }
      return { data: best, before: data.length, after: best.length, savedPercent: Math.round((1 - best.length / data.length) * 1000) / 10 };
    });
  }

  /** All pixels as RGBA. Color values under full transparency are invisible, so they become 0. */
  private async pixels(image: Sharp): Promise<{ data: Buffer; info: { width: number; height: number } }> { const raw = await this.guard(image.toColourspace('srgb').ensureAlpha().raw({ depth: 'uchar' }).toBuffer({ resolveWithObject: true })); for (let i = 0; i < raw.data.length; i += 4) if (!raw.data[i + 3]) raw.data.fill(0, i, i + 4); return raw; }
  private check({ resize, format, quality, colors, lossless }: ProcessOptions): void {
    const { maxSide, maxPixels } = this.limits; const side = (name: string, value: number | undefined) => { if (value !== undefined && (!Number.isInteger(value) || value < 1 || value > maxSide)) throw invalid(`${name} must be a whole number from 1 to ${maxSide}.`); };
    if (resize) { if (resize.fit !== undefined && !['inside', 'cover', 'contain', 'fill'].includes(resize.fit)) throw invalid('The fit must be inside, cover, contain or fill.'); side('width', resize.width); side('height', resize.height); if (!resize.width && !resize.height) throw invalid('Resizing needs a width or a height.'); if ((resize.width ?? 1) * (resize.height ?? 1) > maxPixels) throw invalid('The new size is above the limit.'); }
    if (format !== undefined && !FORMATS.includes(format)) throw invalid(`The format must be one of ${FORMATS.join(', ')}.`); if (quality !== undefined && !(quality >= 1 && quality <= 100)) throw invalid('The quality must be from 1 to 100.'); if (colors !== undefined && ![2, 4, 16, 256].includes(colors)) throw invalid('The number of colors must be 2, 4, 16 or 256.'); if (colors !== undefined && format && format !== 'png') throw invalid('Fewer colors are for png only.'); if (lossless && format && !['webp', 'avif', 'png'].includes(format)) throw invalid(`${format} cannot be saved without loss.`);
  }
  private async load(input: ImageInput): Promise<{ data: Uint8Array; info: ImageInfo }> {
    const { maxBytes, maxPixels, maxSide } = this.limits; const large = () => new ImageError('TOO_LARGE', `The file is larger than ${Math.round(maxBytes / 1_048_576 * 10) / 10} MB.`); let data: Uint8Array;
    if (typeof input === 'string') { const { size } = await stat(input); if (size > maxBytes) throw large(); data = await readFile(input); } else if (input instanceof Uint8Array) data = input; else throw invalid('An image is a file name or its bytes.'); if (data.length > maxBytes) throw large();
    const format = detectFormat(data); if (!format) throw new ImageError('NOT_AN_IMAGE', 'This is not a known image.'); if (!this.formats.includes(format)) throw new ImageError('NOT_ALLOWED', `${format.toUpperCase()} images are not allowed here.`);
    const meta = await this.guard(sharp(data, { limitInputPixels: false, failOn: 'error' }).metadata()); const { width, height, pages = 1, hasAlpha, density, exif, xmp, iptc, icc } = meta; if (!width || !height) throw new ImageError('DAMAGED', 'This image is damaged.');
    if (width > maxSide || height > maxSide || width * height * (format === 'gif' || format === 'webp' ? 1 : pages) > maxPixels) throw new ImageError('TOO_LARGE', `The picture has ${width} x ${height} pixels, which is above the limit.`);
    let personal = { location: false, camera: false, time: false }; try { personal = readExif(exif); } catch { /* Damaged EXIF data tells nothing. */ } return { data, info: { format, width, height, bytes: data.length, frames: pages, transparent: hasAlpha, density: density ?? null, metadata: { exif: Boolean(exif), xmp: Boolean(xmp), iptc: Boolean(iptc), colorProfile: Boolean(icc), ...personal } } };
  }
  private open(data: Uint8Array): Sharp { return this.timed(sharp(data, { limitInputPixels: this.limits.maxPixels, failOn: 'error' })); }
  private timed(image: Sharp): Sharp { return image.timeout({ seconds: Math.max(1, Math.ceil(this.limits.timeoutMs / 1000)) }); }
  private async guard<Value>(work: Promise<Value>): Promise<Value> { try { return await work; } catch (error) { const text = (error as Error).message; const code: ImageErrorCode = /timeout/i.test(text) ? 'TIMEOUT' : /pixel limit/i.test(text) ? 'TOO_LARGE' : 'DAMAGED'; throw new ImageError(code, { TIMEOUT: 'The image took too long.', TOO_LARGE: 'The picture is above the size limit.', DAMAGED: 'This image is damaged or cannot be read.' }[code], { cause: error }); } }
  private async turn<Value>(work: () => Promise<Value>): Promise<Value> {
    if (this.active >= this.limits.concurrency) { if (this.waiting.length >= this.limits.maxWaiting) throw new ImageError('BUSY', 'Too many images are waiting.'); await new Promise<void>((resolve) => { this.waiting.push(resolve); }); } else this.active += 1;
    try { return await work(); } finally { const next = this.waiting.shift(); if (next) next(); else this.active -= 1; }
  }
}
/** Writes a file that does not exist yet. */
export async function writeNew(file: string, data: Uint8Array): Promise<void> { const handle = await open(file, 'wx').catch((error: NodeJS.ErrnoException) => { throw error.code === 'EEXIST' ? new ImageError('EXISTS', `${file} exists already.`) : error; }); try { await handle.writeFile(data); } finally { await handle.close(); } }
