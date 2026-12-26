import path from 'node:path';
import { parse as parseToml, stringify as stringifyToml } from 'smol-toml';
import { ConfigError } from './errors.js';
import { cloneData, isPlainObject, type PlainObject } from './paths.js';

export type Format = 'json' | 'toml';

export function formatOf(file: string): Format {
  const extension = path.extname(file).toLowerCase();
  if (extension === '.json') return 'json';
  if (extension === '.toml') return 'toml';
  throw new ConfigError('BAD_FORMAT', `Unsupported config extension "${extension}". Use .json or .toml.`);
}

export function parseDocument(text: string, format: Format, file: string): PlainObject {
  let data: unknown;
  try {
    data = format === 'json' ? JSON.parse(text.replace(/^\uFEFF/, '')) : parseToml(text);
  } catch (error) {
    throw new ConfigError('PARSE_FAILED', `${path.basename(file)} is not valid ${format.toUpperCase()}.`, { cause: error });
  }
  // JSON.parse keeps "__proto__" as an own key; cloneData rejects it.
  const plain = cloneData(data);
  if (!isPlainObject(plain)) throw new ConfigError('PARSE_FAILED', `${path.basename(file)} must contain an object.`);
  return plain;
}

export function stringifyDocument(data: PlainObject, format: Format): string {
  if (format === 'json') return `${JSON.stringify(data, null, 2)}\n`;
  const text = stringifyToml(data);
  return text.endsWith('\n') ? text : `${text}\n`;
}
