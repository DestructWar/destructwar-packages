import { invalid } from './errors.js';

export type Rgb = readonly [number, number, number];
/** `#rgb` or `#rrggbb`. */
export function parseColor(color: string): Rgb { const hex = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color)?.[1]; if (!hex) throw invalid(`"${color}" is not a color. Use a form such as #ffffff.`); const full = hex.length === 3 ? [...hex].map((digit) => digit + digit).join('') : hex; return [0, 2, 4].map((at) => parseInt(full.slice(at, at + 2), 16)) as unknown as Rgb; }
export interface ReplaceColor { from: string; to: string; /** 0 is only this color, 100 is every color. */ tolerance?: number }
export interface RemoveColor { color: string; /** With a tolerance, similar pixels disappear completely and all others stay. Without one, each pixel becomes as transparent as it contains the color, which keeps soft edges. */ tolerance?: number }
export interface Recolor { color: string; /** Keeps light and dark parts. Otherwise the whole shape gets one color. */ shade?: boolean }
export type PixelStep = (data: Uint8Array, start: number, end: number) => void;
const FAR = 3 * 255 ** 2; const limitOf = (tolerance: number) => { if (!(tolerance >= 0 && tolerance <= 100)) throw invalid('The tolerance must be from 0 to 100.'); return (tolerance / 100) ** 2 * FAR; };

export function replaceColor({ from, to, tolerance = 0 }: ReplaceColor): PixelStep {
  const [r, g, b] = parseColor(from); const [nr, ng, nb] = parseColor(to); const limit = limitOf(tolerance);
  return (data, start, end) => { for (let i = start; i < end; i += 4) if ((data[i]! - r) ** 2 + (data[i + 1]! - g) ** 2 + (data[i + 2]! - b) ** 2 <= limit && data[i + 3]) { data[i] = nr; data[i + 1] = ng; data[i + 2] = nb; } };
}
export function removeColor({ color, tolerance }: RemoveColor): PixelStep {
  const rgb = parseColor(color); const [r, g, b] = rgb;
  if (tolerance !== undefined) { const limit = limitOf(tolerance); return (data, start, end) => { for (let i = start; i < end; i += 4) if ((data[i]! - r) ** 2 + (data[i + 1]! - g) ** 2 + (data[i + 2]! - b) ** 2 <= limit) data[i + 3] = 0; }; }
  // The most transparent pixel that gives the same picture again on a background of this color.
  return (data, start, end) => { for (let i = start; i < end; i += 4) { let share = 0; for (let c = 0; c < 3; c += 1) { const difference = data[i + c]! - rgb[c]!; if (difference) share = Math.max(share, difference > 0 ? difference / (255 - rgb[c]!) : -difference / rgb[c]!); } if (share > 0) for (let c = 0; c < 3; c += 1) data[i + c] = Math.min(255, Math.max(0, Math.round((data[i + c]! - rgb[c]!) / share + rgb[c]!))); data[i + 3] = Math.round(data[i + 3]! * share); } };
}
export function recolor({ color, shade = false }: Recolor): PixelStep {
  const [r, g, b] = parseColor(color); if (!shade) return (data, start, end) => { for (let i = start; i < end; i += 4) { data[i] = r; data[i + 1] = g; data[i + 2] = b; } };
  return (data, start, end) => { for (let i = start; i < end; i += 4) { const light = (0.2126 * data[i]! + 0.7152 * data[i + 1]! + 0.0722 * data[i + 2]!) / 255; data[i] = Math.round(r * light); data[i + 1] = Math.round(g * light); data[i + 2] = Math.round(b * light); } };
}
export const hasTransparency = (data: Uint8Array): boolean => { for (let i = 3; i < data.length; i += 4) if (data[i] !== 255) return true; return false; };
/** In parts, so that a large image does not hold up the rest of the program. */
export async function applySteps(data: Uint8Array, steps: readonly PixelStep[]): Promise<void> { for (const step of steps) for (let start = 0; start < data.length; start += 4_000_000) { step(data, start, Math.min(data.length, start + 4_000_000)); await new Promise<void>((resolve) => { setImmediate(resolve); }); } }
