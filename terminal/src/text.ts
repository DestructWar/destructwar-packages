const ESCAPES = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[PX^_][^\x1b]*\x1b\\|[ -/]*[0-~])|\x9b[0-?]*[ -/]*[@-~]/g;
const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
export const graphemes = (text: string): string[] => Array.from(segmenter.segment(text), ({ segment }) => segment);

export const stripAnsi = (text: string): string => text.replace(ESCAPES, '');
/** For text from outside. Without this, a file name or an answer of a server could move the cursor, change the title or hide lines. */
export const clean = (text: unknown): string => stripAnsi(String(text)).replace(/\t/g, '  ').replace(/\r\n?/g, '\n').replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, '');

const isWide = (code: number): boolean => code >= 0x1100 && (code <= 0x115f || (code >= 0x2e80 && code <= 0xa4cf && code !== 0x303f) || (code >= 0xac00 && code <= 0xd7a3) || (code >= 0xf900 && code <= 0xfaff) || (code >= 0xfe30 && code <= 0xfe6f) || (code >= 0xff00 && code <= 0xff60) || (code >= 0xffe0 && code <= 0xffe6) || (code >= 0x20000 && code <= 0x3fffd));
const graphemeWidth = (part: string): number => (/^[\p{M}\p{Cf}\p{Cc}]+$/u.test(part) ? 0 : /\p{Emoji_Presentation}|\ufe0f/u.test(part) || isWide(part.codePointAt(0)!) ? 2 : 1);
/** Columns a text needs. Colors and marks above letters need none. */
export function width(text: string): number { const plain = stripAnsi(text); return /^[\x20-\x7e]*$/.test(plain) ? plain.length : graphemes(plain).reduce((sum, part) => sum + graphemeWidth(part), 0); }

/** Cuts a text to a number of columns. Colors stay complete. */
export function truncate(text: string, columns: number, ellipsis = '…'): string {
  if (width(text) <= columns) return text;
  const limit = columns - width(ellipsis); if (limit < 0) return ''; let used = 0; let result = ''; let full = false;
  for (const part of text.split(/(\x1b\[[0-9;]*m)/)) {
    if (part.startsWith('\x1b[')) { result += part; continue; }
    if (full) continue;
    for (const one of graphemes(part)) { const size = graphemeWidth(one); if (used + size > limit) { result += ellipsis; full = true; break; } used += size; result += one; }
  }
  return result;
}
export function pad(text: string, columns: number, align: 'left' | 'right' | 'center' = 'left'): string { const free = Math.max(0, columns - width(text)); const before = align === 'right' ? free : align === 'center' ? Math.floor(free / 2) : 0; return ' '.repeat(before) + text + ' '.repeat(free - before); }
