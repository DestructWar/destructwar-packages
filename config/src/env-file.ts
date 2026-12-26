import { ConfigError } from './errors.js';

const ASSIGNMENT = /^[ \t]*(?:export[ \t]+)?([A-Za-z_][A-Za-z0-9_.-]*)[ \t]*=[ \t]*/;

interface Entry { name: string; value: string; start: number; end: number }

function scan(text: string): Entry[] {
  const entries: Entry[] = [];
  let offset = 0;
  while (offset < text.length) {
    let lineEnd = text.indexOf('\n', offset);
    if (lineEnd === -1) lineEnd = text.length;
    const line = text.slice(offset, lineEnd);
    const match = ASSIGNMENT.exec(line);
    if (!match) { offset = lineEnd + 1; continue; }
    const valueStart = offset + match[0].length;
    const quote = text[valueStart];
    let value: string;
    let end = lineEnd;
    const closing = quote === '"' || quote === "'" || quote === '`' ? text.indexOf(quote, valueStart + 1) : -1;
    if (closing !== -1) {
      value = text.slice(valueStart + 1, closing);
      if (quote === '"') value = value.replaceAll('\\n', '\n');
      end = text.indexOf('\n', closing);
      if (end === -1) end = text.length;
    } else {
      value = text.slice(valueStart, lineEnd).replace(/#.*$/, '').trim();
    }
    entries.push({ name: match[1]!, value, start: offset, end });
    offset = end + 1;
  }
  return entries;
}

/** Parses .env text with the same quoting rules as Node's --env-file. */
export function parseEnv(text: string): Record<string, string> {
  const values: Record<string, string> = Object.create(null);
  for (const { name, value } of scan(text.replaceAll('\r\n', '\n'))) values[name] = value;
  return values;
}

/** Quotes a value so that this parser, dotenv and Node all read back the same text. */
export function quoteEnvValue(value: string): string {
  if (/[\0\r]/.test(value)) throw new ConfigError('ENV_VALUE', 'An environment value may not contain null or carriage return characters.');
  if (/^[\w.:/@+=,-]*$/.test(value)) return value;
  if (!value.includes("'")) return `'${value}'`;
  if (!value.includes('"') && !value.includes('\\')) return `"${value}"`;
  if (!value.includes('`')) return `\`${value}\``;
  throw new ConfigError('ENV_VALUE', 'This value mixes every quote style and cannot be stored safely in a .env file.');
}

/** Sets variables in .env text and leaves every other line, comment and order untouched. */
export function updateEnv(text: string, changes: Record<string, string>): string {
  let result = text.replaceAll('\r\n', '\n');
  for (const [name, value] of Object.entries(changes)) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new ConfigError('ENV_NAME', `"${name}" is not a valid environment variable name.`);
    const line = `${name}=${quoteEnvValue(value)}`;
    const matches = scan(result).filter((entry) => entry.name === name);
    const last = matches.at(-1);
    if (last) result = result.slice(0, last.start) + line + result.slice(last.end);
    else result += `${result && !result.endsWith('\n') ? '\n' : ''}${line}\n`;
  }
  return text.includes('\r\n') ? result.replaceAll('\n', '\r\n') : result;
}
