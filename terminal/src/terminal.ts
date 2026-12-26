import { type Interface, createInterface, emitKeypressEvents } from 'node:readline';
import { type Capabilities, type OutputLike, detectCapabilities } from './capabilities.js';
import { clean, graphemes, pad, truncate, width } from './text.js';
import { Painter, type Symbols, type Theme, type Tone, defaultTheme, symbols } from './theme.js';

export type InputLike = NodeJS.ReadableStream & { isTTY?: boolean; setRawMode?(raw: boolean): unknown };
export interface TerminalOptions { input?: InputLike; output?: OutputLike; env?: NodeJS.ProcessEnv; theme?: Partial<Theme>; /** Overrides what was detected. */ capabilities?: Partial<Capabilities> }
export type PromptErrorCode = 'CANCELLED' | 'CLOSED';
/** `CANCELLED`: Ctrl+C or Escape. `CLOSED`: the input ended before an answer, such as in automation. */
export class PromptError extends Error { override readonly name = 'PromptError'; constructor(readonly code: PromptErrorCode, message: string) { super(message); } }

export interface Option<Value> { label: string; value: Value; hint?: string; disabled?: boolean }
export interface Column { key: string; label?: string; align?: 'left' | 'right' | 'center'; tone?: Tone | ((value: unknown) => Tone) }
export interface InputOptions { label: string; hint?: string; default?: string; /** Not shown while typing, and never printed. */ secret?: boolean; /** Returns what is wrong, or nothing. */ validate?(value: string): string | undefined | Promise<string | undefined> }
export type WizardStep = { key: string; when?(answers: Record<string, unknown>): boolean } & (({ type?: 'input' } & InputOptions) | { type: 'confirm'; label: string; default?: boolean } | { type: 'select'; label: string; options: readonly Option<unknown>[]; default?: unknown } | { type: 'multiselect'; label: string; options: readonly Option<unknown>[]; default?: readonly unknown[] });
interface Key { name?: string; sequence: string; ctrl?: boolean; meta?: boolean }
export interface Spinner { update(text: string): void; succeed(text?: string): void; warn(text?: string): void; fail(text?: string): void; stop(): void }
export interface Progress { readonly value: number; advance(by?: number, text?: string): void; set(value: number, text?: string): void; finish(text?: string): void; fail(text?: string): void }
export interface LiveView { refresh(): void; /** Leaves the last picture on the screen. */ stop(): void }

const seconds = (ms: number) => (ms < 60_000 ? `${Math.max(0, Math.round(ms / 1000))} s` : `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s`);

/** One terminal. Text given to its methods is cleaned of control characters, so it may come from anywhere. */
export class Terminal {
  readonly capabilities: Capabilities; readonly paint: Painter; readonly symbols: Symbols;
  private readonly input: InputLike; private readonly output: OutputLike;
  private readonly regions: (() => string[])[] = []; private drawn = 0; private reader: Interface | undefined; private readonly lines: string[] = []; private readonly waiting: ((line: string | undefined) => void)[] = []; private ended = false; private asking = false;
  private readonly restore = () => { if (this.regions.length) this.output.write('\x1b[?25h'); }; private readonly resized = () => { this.draw(); };
  // Ctrl+C ends a program without its exit event. A program with a listener of its own decides for itself.
  private readonly interrupted = () => { this.restore(); if (process.listenerCount('SIGINT') === 1) process.exit(130); };
  constructor({ input = process.stdin, output = process.stdout, env = process.env, theme, capabilities }: TerminalOptions = {}) {
    this.input = input; this.output = output; this.capabilities = { ...detectCapabilities({ output, env }), ...capabilities };
    this.paint = new Painter({ ...defaultTheme, ...theme }, this.capabilities.color); this.symbols = symbols(this.capabilities.unicode);
  }
  get columns(): number { return Math.max(20, this.output.columns ?? 80); }
  private get canAsk(): boolean { return this.capabilities.interactive && this.input.isTTY === true && typeof this.input.setRawMode === 'function'; }

  // Lines that can change. They stay below everything that is printed.
  private erase(): string { const text = this.drawn ? `\x1b[${this.drawn}A\r\x1b[J` : ''; this.drawn = 0; return text; }
  private picture(): string {
    const all = this.regions.flatMap((region) => region()); const rows = Math.max(3, (this.output.rows ?? 24) - 1); const lines = all.length > rows ? all.slice(-rows) : all; this.drawn = lines.length;
    // One line stays one line. A wrapped one would break the count of lines to go back. One free column, because some consoles wrap early.
    return lines.map((line) => `${this.paint.line(truncate(line, this.columns - 1, this.symbols.ellipsis))}\n`).join('');
  }
  private draw(): void { if (this.regions.length) this.output.write(this.erase() + this.picture()); }
  private addRegion(region: () => string[]): () => void {
    if (!this.regions.length) { this.output.write('\x1b[?25l'); process.once('exit', this.restore); process.on('SIGINT', this.interrupted); this.output.on?.('resize', this.resized); }
    this.regions.push(region); this.draw(); let open = true;
    return () => { if (!open) return; open = false; const erased = this.erase(); this.regions.splice(this.regions.indexOf(region), 1); this.output.write(erased + this.picture()); if (!this.regions.length) { this.output.write('\x1b[?25h'); process.off('exit', this.restore); process.off('SIGINT', this.interrupted); this.output.off?.('resize', this.resized); } };
  }
  private emit(lines: readonly string[]): void { const text = lines.map((line) => `${this.paint.line(line)}\n`).join(''); this.output.write(this.regions.length ? this.erase() + text + this.picture() : text); }

  print(text = ''): void { this.emit(clean(text).split('\n')); }
  heading(text: string): void { const title = clean(text).replaceAll('\n', ' '); this.emit([this.paint.bold(title), this.paint.tone('muted', this.symbols.line.repeat(Math.min(width(title), this.columns - 1)))]); }
  private mark(tone: Tone, symbol: string, word: string, text: string): void { const [first = '', ...rest] = clean(text).split('\n'); this.emit([`${this.paint.tone(tone, symbol)} ${this.capabilities.color ? '' : word}${tone === 'text' ? first : this.paint.tone(tone, first)}`, ...rest.map((line) => `  ${line}`)]); }
  // Without colors, a word says what the color would.
  info(text: string): void { this.mark('text', this.symbols.info, '', text); }
  success(text: string): void { this.mark('success', this.symbols.success, 'OK: ', text); }
  warn(text: string): void { this.mark('warning', this.symbols.warning, 'Warning: ', text); }
  error(text: string): void { this.mark('error', this.symbols.error, 'Error: ', text); }
  fields(entries: readonly (readonly [string, unknown])[]): void { this.emit(this.fieldLines(entries)); }
  /** The same as `fields`, as lines for a live view. */
  fieldLines(entries: readonly (readonly [string, unknown])[]): string[] { const shown = entries.filter(([, value]) => value !== undefined && value !== null).map(([label, value]) => [clean(label), clean(value).replaceAll('\n', ' ')] as const); const size = Math.max(0, ...shown.map(([label]) => width(label))); return shown.map(([label, value]) => `${this.paint.tone('muted', pad(label, size))}  ${value}`); }
  table(rows: readonly Record<string, unknown>[], columns?: readonly (string | Column)[]): void { this.emit(this.tableLines(rows, columns)); }
  /** The same as `table`, as lines for a live view. Wide columns shrink until the table fits. */
  tableLines(rows: readonly Record<string, unknown>[], columns: readonly (string | Column)[] = Object.keys(rows[0] ?? {})): string[] {
    const list = columns.map((column): Column => (typeof column === 'string' ? { key: column } : column)); if (!list.length) return [];
    const cell = (value: unknown) => (value === undefined || value === null ? '' : clean(value).replaceAll('\n', ' ')); const texts = rows.map((row) => list.map(({ key }) => cell(row[key]))); const heads = list.map(({ key, label }) => clean(label ?? key));
    const sizes = list.map((_, at) => Math.max(width(heads[at]!), ...texts.map((row) => width(row[at]!)))); let over = sizes.reduce((sum, size) => sum + size + 2, -2) - (this.columns - 1);
    while (over > 0) { const widest = sizes.indexOf(Math.max(...sizes)); if (sizes[widest]! <= 4) break; const next = Math.max(4, ...sizes.filter((_, at) => at !== widest)); const cut = Math.max(1, Math.min(over, sizes[widest]! - next)); sizes[widest]! -= cut; over -= cut; }
    const fit = (text: string, at: number) => pad(truncate(text, sizes[at]!, this.symbols.ellipsis), sizes[at]!, list[at]!.align ?? 'left');
    return [heads.map((head, at) => this.paint.tone('muted', fit(head, at))).join('  ').trimEnd(), this.paint.tone('muted', this.symbols.line.repeat(Math.max(0, Math.min(this.columns - 1, sizes.reduce((sum, size) => sum + size + 2, -2))))),
      ...texts.map((row, index) => row.map((text, at) => { const { tone, key } = list[at]!; const chosen = typeof tone === 'function' ? tone(rows[index]![key]) : tone; return chosen ? this.paint.tone(chosen, fit(text, at)) : fit(text, at); }).join('  ').trimEnd())];
  }

  spinner(text: string): Spinner {
    let label = clean(text); if (!this.capabilities.interactive) this.info(label); const start = Date.now(); let open = true;
    const remove = this.capabilities.interactive ? this.addRegion(() => [`${this.symbols.frames[Math.floor((Date.now() - start) / 80) % this.symbols.frames.length]} ${label}`]) : () => {}; const timer = this.capabilities.interactive ? setInterval(() => this.draw(), 80).unref() : undefined;
    const end = (report?: (text: string) => void) => (last = label) => { if (!open) return; open = false; clearInterval(timer); remove(); report?.call(this, last); };
    return { update: (next) => { label = clean(next); }, succeed: end(this.success), warn: end(this.warn), fail: end(this.error), stop: end() };
  }
  /** Shows the share, the speed so far and the time that is left at this speed. */
  progress({ total, label = '', unit = '' }: { total: number; label?: string; unit?: string }): Progress {
    if (!(total > 0)) throw new RangeError('The total must be above 0.'); let value = 0; let text = clean(label); const start = Date.now(); let open = true; let announced = 0;
    const render = () => { const share = value / total; const size = Math.max(10, Math.min(30, Math.floor(this.columns / 4))); const full = Math.floor(share * size); const passed = Date.now() - start; return [`${text ? `${text} ` : ''}${this.symbols.bar.repeat(full)}${this.paint.tone('muted', this.symbols.rest.repeat(size - full))} ${String(Math.floor(share * 100)).padStart(3)}% ${this.paint.tone('muted', `${value}/${total}${unit && ` ${clean(unit)}`}${value > 0 && value < total && passed > 1000 ? `, about ${seconds((passed / value) * (total - value))} left` : ''}`)}`]; };
    const remove = this.capabilities.interactive ? this.addRegion(render) : () => {}; const timer = this.capabilities.interactive ? setInterval(() => this.draw(), 100).unref() : undefined;
    const set = (next: number, label?: string) => { if (!open) return; if (!Number.isFinite(next)) throw new RangeError('The value must be a number.'); value = Math.min(total, Math.max(0, next)); if (label !== undefined) text = clean(label); const quarter = Math.floor((value / total) * 4); if (!this.capabilities.interactive && quarter > announced && quarter < 4) { announced = quarter; this.info(`${text ? `${text}: ` : ''}${quarter * 25}%`); } };
    const end = (report: (text: string) => void) => (last?: string) => { if (!open) return; open = false; clearInterval(timer); remove(); report.call(this, last ?? `${text ? `${text}: ` : ''}${value} of ${total}${unit && ` ${unit}`} in ${seconds(Date.now() - start)}`); };
    return { get value() { return value; }, advance: (by = 1, label) => set(value + by, label), set, finish: end(this.success), fail: end(this.error) };
  }
  /** Redraws the lines again and again, such as for statistics. Lines may use `paint`. Clean what comes from outside with `clean`. */
  live(render: () => readonly string[], { intervalMs = 1000 }: { intervalMs?: number } = {}): LiveView {
    let open = true; let lines: readonly string[] = []; const remove = this.capabilities.interactive ? this.addRegion(() => [...(lines = render())]) : () => {}; const timer = this.capabilities.interactive ? setInterval(() => this.draw(), intervalMs) : undefined;
    return { refresh: () => { if (open) this.draw(); }, stop: () => { if (!open) return; open = false; clearInterval(timer); if (!this.capabilities.interactive) lines = render(); remove(); this.emit(lines); } };
  }

  // Questions.
  private readLine(): Promise<string> {
    if (!this.reader) { this.reader = createInterface({ input: this.input, terminal: false }); this.reader.on('line', (line) => { const next = this.waiting.shift(); if (next) next(line); else this.lines.push(line); }); this.reader.on('close', () => { this.ended = true; for (const next of this.waiting.splice(0)) next(undefined); }); }
    return new Promise((resolve, reject) => { const take = (line: string | undefined) => { if (line === undefined) reject(new PromptError('CLOSED', 'The input ended before every question was answered.')); else resolve(line); }; if (this.lines.length) take(this.lines.shift()); else if (this.ended) take(undefined); else this.waiting.push(take); });
  }
  /** Reads keys until `onKey` calls `done`. The terminal is always set back. */
  private keys<Result>(render: () => string[], onKey: (key: Key, done: (result: Result) => void) => void): Promise<Result> {
    return new Promise<Result>((resolve, reject) => {
      const { input } = this; const close = this.addRegion(render); let open = true;
      const finish = () => { if (!open) return; open = false; input.off('keypress', listen); input.off('end', closed); input.setRawMode!(false); input.pause(); close(); };
      const done = (result: Result) => { finish(); resolve(result); }; const closed = () => { finish(); reject(new PromptError('CLOSED', 'The input ended before every question was answered.')); };
      const listen = (_text: string | undefined, key: Key) => { if (!open) return; if ((key.ctrl && key.name === 'c') || key.name === 'escape') { finish(); reject(new PromptError('CANCELLED', 'Cancelled.')); return; } onKey(key, done); if (open) this.draw(); };
      emitKeypressEvents(input); input.setRawMode!(true); input.on('keypress', listen); input.once('end', closed); input.resume();
    });
  }
  private async question<Result>(task: () => Promise<Result>): Promise<Result> { if (this.asking) throw new Error('Another question is still open.'); this.asking = true; try { return await task(); } finally { this.asking = false; } }
  private answered(label: string, answer: string): void { this.emit([`${this.paint.tone('success', this.symbols.success)} ${label}  ${this.paint.tone('muted', answer)}`]); }

  ask(options: InputOptions): Promise<string> {
    return this.question(async () => {
      const { secret = false, validate } = options; const label = clean(options.label); const fallback = options.default === undefined ? undefined : clean(options.default); const hint = [options.hint && clean(options.hint), fallback && !secret && `Enter for ${fallback}`].filter(Boolean).join('. ');
      let problem: string | undefined; let typed: string[] = [];
      for (;;) {
        let value: string;
        if (this.canAsk) {
          let at = typed.length;
          value = await this.keys<string>(() => { const shown = secret ? typed.map(() => this.symbols.secret) : typed; const cursor = `\x1b[7m${shown[at] ?? ' '}\x1b[27m`; return [`${this.paint.bold(label)}${hint ? `  ${this.paint.tone('muted', hint)}` : ''}`, `${this.symbols.pointer} ${this.window(shown, at)[0]}${this.capabilities.color ? cursor : shown[at] ?? '_'}${this.window(shown, at)[1]}`, ...(problem ? [this.paint.tone('error', problem)] : [])]; }, (key, done) => {
            const { name, ctrl, meta, sequence } = key;
            if (name === 'return' || name === 'enter') { done(typed.join('')); return; }
            if (name === 'backspace') { if (at) typed.splice(--at, 1); } else if (name === 'delete') typed.splice(at, 1); else if (name === 'left') at = Math.max(0, at - 1); else if (name === 'right') at = Math.min(typed.length, at + 1); else if (name === 'home' || (ctrl && name === 'a')) at = 0; else if (name === 'end' || (ctrl && name === 'e')) at = typed.length; else if (ctrl && name === 'u') { typed.splice(0, at); at = 0; } else if (!ctrl && !meta) { const added = graphemes(clean(sequence).replaceAll('\n', '')); typed.splice(at, 0, ...added); at += added.length; }
            // A letter and its mark can arrive one after another.
            const before = graphemes(typed.slice(0, at).join('')).length; typed = graphemes(typed.join('')); at = Math.min(before, typed.length);
          });
        } else {
          this.emit([`${label}${hint ? ` (${hint})` : ''}:`]);
          // Typed on a real keyboard, a secret would stay visible.
          value = secret && this.input.isTTY && this.input.setRawMode ? await this.hiddenLine() : clean(await this.readLine());
        }
        if (value === '' && fallback !== undefined) value = fallback;
        problem = (await validate?.(value)) ?? undefined; if (problem !== undefined) { problem = clean(problem).replaceAll('\n', ' '); if (!this.canAsk) this.error(problem); continue; }
        if (this.canAsk) this.answered(label, secret ? 'hidden' : value); return value;
      }
    });
  }
  /** The part of a long answer around the cursor. */
  private window(shown: string[], at: number): [string, string] { const room = this.columns - 6; let before = shown.slice(0, at).join(''); let after = shown.slice(at + 1).join(''); while (width(before) > room) before = graphemes(before).slice(1).join(''); after = truncate(after, Math.max(0, room - width(before)), ''); return [before, after]; }
  private hiddenLine(): Promise<string> {
    return new Promise((resolve, reject) => {
      const { input } = this; let text = ''; const finish = () => { input.off('data', read); input.off('end', closed); input.setRawMode!(false); input.pause(); }; const closed = () => { finish(); reject(new PromptError('CLOSED', 'The input ended before every question was answered.')); };
      const read = (chunk: Buffer | string) => { for (const letter of String(chunk)) { if (letter === '\r' || letter === '\n') { finish(); resolve(clean(text)); return; } if (letter === '\x03') { finish(); reject(new PromptError('CANCELLED', 'Cancelled.')); return; } if (letter === '\x7f' || letter === '\b') text = graphemes(text).slice(0, -1).join(''); else text += letter; } };
      input.setRawMode!(true); input.on('data', read); input.once('end', closed); input.resume();
    });
  }
  confirm(label: string, { default: fallback = false }: { default?: boolean } = {}): Promise<boolean> {
    return this.question(async () => {
      const text = clean(label); const hint = fallback ? 'Y/n' : 'y/N'; const parse = (answer: string) => (/^(?:y|yes|نعم)$/i.test(answer) ? true : /^(?:n|no|لا)$/i.test(answer) ? false : answer === '' ? fallback : undefined);
      if (this.canAsk) { const answer = await this.keys<boolean>(() => [`${this.paint.bold(text)}  ${this.paint.tone('muted', hint)}`], ({ name, sequence }, done) => { const value = name === 'return' || name === 'enter' ? fallback : parse(sequence || '?'); if (value !== undefined) done(value); }); this.answered(text, answer ? 'Yes' : 'No'); return answer; }
      for (;;) { this.emit([`${text} (${hint}):`]); const value = parse((await this.readLine()).trim()); if (value !== undefined) return value; this.error('Answer yes or no.'); }
    });
  }
  async select<Value>(label: string, options: readonly Option<Value>[], { default: fallback }: { default?: Value } = {}): Promise<Value> { return (await this.choose(label, options, fallback === undefined ? [] : [fallback], false))[0]!; }
  multiselect<Value>(label: string, options: readonly Option<Value>[], { default: chosen = [] }: { default?: readonly Value[] } = {}): Promise<Value[]> { return this.choose(label, options, chosen, true); }
  private choose<Value>(title: string, options: readonly Option<Value>[], initial: readonly Value[], many: boolean): Promise<Value[]> {
    return this.question(async () => {
      const usable = options.flatMap(({ disabled }, at) => (disabled ? [] : [at])); if (!usable.length) throw new Error('There is nothing to choose.');
      const label = clean(title); const names = options.map((option) => clean(option.label).replaceAll('\n', ' ')); const picked = new Set(usable.filter((at) => initial.includes(options[at]!.value))); const values = (list: Iterable<number>) => [...list].sort((a, b) => a - b).map((at) => options[at]!.value);
      if (!this.canAsk) {
        this.emit([`${label}:`, ...names.map((name, at) => `  ${at + 1}. ${name}${options[at]!.hint ? ` - ${clean(options[at]!.hint)}` : ''}${options[at]!.disabled ? ' (not available)' : picked.has(at) ? ' (default)' : ''}`)]);
        for (;;) {
          this.emit([many ? 'Numbers, separated by commas:' : 'Number:']); const line = (await this.readLine()).trim(); if (line === '' && (picked.size || many)) return values(picked);
          const numbers = line.split(/[\s,،]+/).filter(Boolean).map((part) => (/^\d+$/.test(part) ? Number(part) - 1 : -1)); if ((many || numbers.length === 1) && numbers.length && numbers.every((at) => usable.includes(at))) return values(new Set(numbers)); this.error('This choice does not exist.');
        }
      }
      let at = usable.indexOf([...picked][0] ?? usable[0]!);
      const chosen = await this.keys<number[]>(() => {
        const room = Math.max(3, Math.min(12, (this.output.rows ?? 24) - 5)); const current = usable[at]!; const from = Math.max(0, Math.min(current - Math.floor(room / 2), options.length - room)); const shown = names.slice(from, from + room);
        return [`${this.paint.bold(label)}  ${this.paint.tone('muted', many ? 'Space to mark, Enter to continue' : 'Enter to choose')}`, ...shown.map((name, offset) => { const index = from + offset; const { hint, disabled } = options[index]!; const text = `${index === current ? this.symbols.pointer : ' '} ${many ? `${picked.has(index) ? this.symbols.on : this.symbols.off} ` : ''}${name}`; return `${disabled ? this.paint.tone('muted', `${text} (not available)`) : index === current ? this.paint.bold(text) : text}${hint ? `  ${this.paint.tone('muted', clean(hint))}` : ''}`; }), ...(options.length > room ? [this.paint.tone('muted', `${from > 0 ? this.symbols.up : ' '}${from + room < options.length ? this.symbols.down : ' '} ${current + 1} of ${options.length}`)] : [])];
      }, ({ name, sequence }, done) => {
        if (name === 'up' || name === 'k') at = (at - 1 + usable.length) % usable.length; else if (name === 'down' || name === 'j') at = (at + 1) % usable.length; else if (name === 'home') at = 0; else if (name === 'end') at = usable.length - 1; else if (name === 'pagedown') at = Math.min(usable.length - 1, at + 10); else if (name === 'pageup') at = Math.max(0, at - 10); else if (/^[1-9]$/.test(sequence) && usable.includes(Number(sequence) - 1)) at = usable.indexOf(Number(sequence) - 1);
        else if (many && name === 'space') { const index = usable[at]!; if (!picked.delete(index)) picked.add(index); } else if (name === 'return' || name === 'enter') done(many ? [...picked] : [usable[at]!]);
      });
      this.answered(label, chosen.sort((a, b) => a - b).map((index) => names[index]).join(', ') || 'None'); return values(chosen);
    });
  }
  /** Several questions. `when` decides with the earlier answers whether a question is asked. */
  async wizard(steps: readonly WizardStep[]): Promise<Record<string, unknown>> {
    const answers: Record<string, unknown> = {};
    for (const step of steps) { if (step.when && !step.when(answers)) continue; answers[step.key] = step.type === 'confirm' ? await this.confirm(step.label, { default: step.default ?? false }) : step.type === 'select' ? await this.select(step.label, step.options, { default: step.default }) : step.type === 'multiselect' ? await this.multiselect(step.label, step.options, { default: step.default ?? [] }) : await this.ask(step); }
    return answers;
  }
  /** Lets the program end: stops reading and shows the cursor. */
  close(): void { this.reader?.close(); this.input.pause(); this.restore(); }
}
