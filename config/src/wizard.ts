import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { ConfigError } from './errors.js';
import { checkSetting, listLeaves, parseText, type LeafNode, type ObjectNode } from './schema.js';

export interface Prompter {
  ask(question: string, options: { secret: boolean }): Promise<string>;
  tell(message: string): void;
  close(): void;
}

/** Terminal prompts. Typed secrets are not echoed. */
export function createPrompter(input: NodeJS.ReadableStream = process.stdin, output: NodeJS.WritableStream = process.stdout): Prompter {
  let muted = false;
  const screen = new Writable({
    write(chunk, _encoding, done) {
      if (!muted) output.write(chunk);
      done();
    },
  });
  const lines = createInterface({ input, output: screen, terminal: (input as NodeJS.ReadStream).isTTY === true });
  const buffered: string[] = [];
  let waiting: { resolve: (line: string) => void; reject: (error: Error) => void } | undefined;
  let closed = false;
  lines.on('line', (line) => {
    if (waiting) { waiting.resolve(line); waiting = undefined; } else buffered.push(line);
  });
  lines.on('close', () => {
    closed = true;
    waiting?.reject(new ConfigError('CANCELLED', 'Setup was cancelled. Nothing was saved.'));
  });
  return {
    async ask(question, { secret }) {
      output.write(question);
      muted = secret;
      try {
        const line = buffered.shift();
        if (line !== undefined) return line;
        if (closed) throw new ConfigError('CANCELLED', 'Setup was cancelled. Nothing was saved.');
        return await new Promise<string>((resolve, reject) => { waiting = { resolve, reject }; });
      } finally {
        muted = false;
        if (secret) output.write('\n');
      }
    },
    tell(message) { output.write(`${message}\n`); },
    close() { lines.close(); },
  };
}

export interface WizardOptions {
  schema: ObjectNode;
  prompter: Prompter;
  /** Current values, offered as defaults. Secrets are only reported as set or not set. */
  current: (setting: string) => unknown;
  /** Ask about every setting instead of only the ones that are required and missing. */
  all?: boolean;
}

/** Asks for settings and returns the answers without saving them. */
export async function runWizard({ schema, prompter, current, all = false }: WizardOptions): Promise<Record<string, unknown>> {
  const answers: Record<string, unknown> = {};
  for (const { path, node } of listLeaves(schema)) {
    const existing = current(path);
    if (!all && (existing !== undefined || node.optional)) continue;
    if (node.type === 'array' && node.items.type === 'object') {
      if (existing === undefined) prompter.tell(`${path} is a list of objects. Edit it in the config file.`);
      continue;
    }
    for (;;) {
      const text = await prompter.ask(questionFor(path, node, existing), { secret: node.secret === true });
      if (text === '') {
        if (existing !== undefined || node.optional) break;
        prompter.tell('  This setting is required.');
        continue;
      }
      const value = parseText(node, node.secret ? text.trim() : text);
      const issues = checkSetting(node, value, path);
      if (!issues.length) { answers[path] = value; break; }
      for (const issue of issues) prompter.tell(`  ${issue.message}`);
    }
  }
  return answers;
}

function questionFor(path: string, node: LeafNode, existing: unknown): string {
  const label = node.description ? `${node.description} (${path})` : path;
  const choices = node.type === 'string' && node.enum ? ` {${node.enum.join('|')}}` : node.type === 'boolean' ? ' {yes|no}' : node.type === 'array' ? ' {comma separated}' : '';
  const hint = existing === undefined ? '' : node.secret ? ' [already set]' : ` [${Array.isArray(existing) ? existing.join(',') : String(existing)}]`;
  return `${label}${choices}${hint}: `;
}
