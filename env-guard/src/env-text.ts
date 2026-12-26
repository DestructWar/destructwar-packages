import { scanText } from './scan.js';

export interface EnvEntry { name: string; value: string; line: number }

const ASSIGNMENT = /^[ \t]*(?:export[ \t]+)?([A-Za-z_][A-Za-z0-9_.-]*)[ \t]*=[ \t]*/;

interface Span extends EnvEntry { start: number; end: number }

function* spans(text: string): Generator<Span | { comment: string }> {
  let offset = 0;
  let line = 1;
  while (offset < text.length) {
    let end = text.indexOf('\n', offset);
    if (end === -1) end = text.length;
    const current = text.slice(offset, end);
    const match = ASSIGNMENT.exec(current);
    if (!match) {
      yield { comment: current };
    } else {
      const start = offset + match[0].length;
      const quote = text[start] ?? '';
      const closing = quote && `"'\``.includes(quote) ? text.indexOf(quote, start + 1) : -1;
      let value: string;
      if (closing === -1) value = text.slice(start, end).replace(/#.*$/, '').trim();
      else {
        value = text.slice(start + 1, closing);
        end = text.indexOf('\n', closing);
        if (end === -1) end = text.length;
      }
      yield { name: match[1]!, value, line, start: offset, end };
    }
    line += text.slice(offset, end).split('\n').length;
    offset = end + 1;
  }
}

export function readEnvEntries(text: string): EnvEntry[] {
  return [...spans(text.replaceAll('\r\n', '\n'))].flatMap((item) => ('name' in item ? [{ name: item.name, value: item.value, line: item.line }] : []));
}

/**
 * Builds .env.example text: names and comments stay, every value is removed.
 * Commented-out assignments lose their value too, and comments that contain a secret are dropped.
 */
export function createExample(text: string): string {
  const lines: string[] = [];
  const seen = new Set<string>();
  for (const item of spans(text.replaceAll('\r\n', '\n'))) {
    if ('name' in item) {
      if (!seen.has(item.name)) lines.push(`${item.name}=`);
      seen.add(item.name);
      continue;
    }
    const comment = item.comment.trimEnd();
    if (!comment.trim()) lines.push('');
    // Anything that is neither a comment nor an assignment may be part of a broken value, so it is left out.
    if (!comment.trimStart().startsWith('#')) continue;
    const disabled = /^\s*#+\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(comment);
    if (disabled) lines.push(`# ${disabled[1]}=`);
    else if (!scanText(comment).length) lines.push(comment);
  }
  return `${lines.join('\n').replace(/\n{3,}/g, '\n\n').trim()}\n`;
}
