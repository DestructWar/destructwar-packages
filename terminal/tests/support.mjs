import { PassThrough } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import { Terminal, clean, width } from '../dist/esm/index.js';

/** A small screen that understands the codes this package writes. Anything unknown is an error. */
export class Screen {
  constructor(columns = 60, rows = 20) { this.columns = columns; this.rows = rows; this.isTTY = true; this.lines = ['']; this.y = 0; this.x = 0; this.cursor = true; this.raw = ''; }
  write(text) {
    this.raw += text;
    for (const [part] of text.matchAll(/\x1b\[[?0-9;]*[A-Za-z]|\n|\r|[^\x1b\n\r]+|\x1b/g)) {
      if (part === '\n') { this.y += 1; this.x = 0; this.lines[this.y] ??= ''; } else if (part === '\r') this.x = 0;
      else if (/^\x1b\[\d+A$/.test(part)) { const up = Number(part.slice(2, -1)); if (up > this.y || up >= this.rows) throw new Error('The cursor would leave the screen'); this.y -= up; } else if (part === '\x1b[J') { this.lines.length = this.y + 1; this.lines[this.y] = ''; } else if (part === '\x1b[?25l') this.cursor = false; else if (part === '\x1b[?25h') this.cursor = true; else if (part === '\x1b[K' || /^\x1b\[[0-9;]*m$/.test(part)) continue; else if (part.startsWith('\x1b')) throw new Error(`Unknown code ${JSON.stringify(part)}`);
      else { this.lines[this.y] += part; if (width(this.lines[this.y]) > this.columns) this.overflow = this.lines[this.y]; }
    }
    return true;
  }
  get text() { return this.lines.join('\n').trimEnd(); }
}
export function setup({ columns, rows, interactive = true, capabilities } = {}) {
  const input = new PassThrough(); const output = new Screen(columns, rows); input.raw = false; output.isTTY = interactive;
  if (interactive) { input.isTTY = true; input.setRawMode = (raw) => { input.raw = raw; }; }
  const terminal = new Terminal({ input, output, env: { LANG: 'en_US.UTF-8' }, capabilities: { unicode: true, ...capabilities } });
  const keys = { up: '\x1b[A', down: '\x1b[B', left: '\x1b[D', right: '\x1b[C', enter: '\r', back: '\x7f', space: ' ', cancel: '\x03', end: '\x1b[F', home: '\x1b[H' };
  const press = async (...list) => { for (const key of list) { await sleep(2); input.write(keys[key] ?? key); } await sleep(5); };
  return { terminal, input, output, press };
}
export { clean };
