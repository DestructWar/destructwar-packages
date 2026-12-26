import type { Capabilities } from './capabilities.js';

export type Tone = 'text' | 'muted' | 'accent' | 'success' | 'warning' | 'error';
export type Theme = Record<Tone, string> & { /** `undefined` keeps the background of the terminal. */ background: string | undefined };
/** Black background, white text. Colors only carry a meaning: yellow warns, red is an error, green is success. */
export const defaultTheme: Theme = { background: '#000000', text: '#ffffff', muted: '#9a9a9a', accent: '#ffffff', success: '#3ddc84', warning: '#ffd60a', error: '#ff5449' };

const rgb = (hex: string): [number, number, number] => { if (!/^#[0-9a-f]{6}$/i.test(hex)) throw new Error(`"${hex}" is not a color such as #ffffff.`); return [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)) as [number, number, number]; };
function code(hex: string, level: Capabilities['color'], background: boolean): string {
  const [r, g, b] = rgb(hex); const base = background ? 48 : 38;
  if (level === 3) return `${base};2;${r};${g};${b}`;
  if (level === 2) { const step = (value: number) => Math.round((value / 255) * 5); const gray = Math.max(r, g, b) - Math.min(r, g, b) < 8; return `${base};5;${gray && r > 8 && r < 238 ? 232 + Math.round((r - 8) / 10) : 16 + 36 * step(r) + 6 * step(g) + step(b)}`; }
  // By hue, not by distance: the nearest of 16 colors to a soft green would be cyan, which has another meaning.
  const most = Math.max(r, g, b); const on = (value: number, bit: number) => (value > most * 0.65 ? bit : 0); const hue = most < 50 ? 0 : on(r, 1) + on(g, 2) + on(b, 4);
  const index = hue === 7 && most < 200 ? 8 : most > 230 ? hue + 8 : hue;
  return String((index < 8 ? 30 + index : 82 + index) + (background ? 10 : 0));
}

/** Turns meanings into escape codes, or into nothing when the terminal has no colors. */
export class Painter {
  private readonly codes: Record<Tone, string>; private readonly ground: string;
  constructor(readonly theme: Theme, private readonly level: Capabilities['color']) {
    this.codes = Object.fromEntries((['text', 'muted', 'accent', 'success', 'warning', 'error'] as const).map((tone) => [tone, level ? `\x1b[${code(theme[tone], level, false)}m` : ''])) as Record<Tone, string>;
    this.ground = level && theme.background ? `\x1b[${code(theme.background, level, true)}m` : '';
  }
  tone(tone: Tone, text: string): string { return this.level ? `${this.codes[tone]}${text}${this.codes.text}` : text; }
  bold(text: string): string { return this.level ? `\x1b[1m${text}\x1b[22m` : text; }
  /** A whole line. The background reaches the right edge, without spaces that would be copied. */
  line(text: string): string { return this.level ? `${this.ground}${this.codes.text}${text}${this.ground && '\x1b[K'}\x1b[0m` : text; }
}
export const symbols = (unicode: boolean) => (unicode
  ? { success: '✓', error: '✗', warning: '!', info: '•', pointer: '›', on: '◉', off: '○', bar: '█', rest: '░', line: '─', ellipsis: '…', secret: '•', up: '↑', down: '↓', frames: ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'] }
  : { success: '+', error: 'x', warning: '!', info: '-', pointer: '>', on: '[x]', off: '[ ]', bar: '#', rest: '.', line: '-', ellipsis: '...', secret: '*', up: '^', down: 'v', frames: ['-', '\\', '|', '/'] });
export type Symbols = ReturnType<typeof symbols>;
