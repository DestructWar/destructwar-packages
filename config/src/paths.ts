import { ConfigError } from './errors.js';

export type PlainObject = Record<string, unknown>;

const FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype']);

export function isPlainObject(value: unknown): value is PlainObject {
  if (value === null || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function assertSafeKey(key: string): void {
  if (FORBIDDEN.has(key)) throw new ConfigError('UNSAFE_KEY', `The key "${key}" is not allowed.`);
}

/** Deep-copies plain data and rejects keys that could reach an object prototype. */
export function cloneData<T>(value: T): T {
  if (Array.isArray(value)) return value.map((item) => cloneData(item)) as T;
  if (!isPlainObject(value)) return value;
  const copy: PlainObject = {};
  for (const [key, item] of Object.entries(value)) {
    assertSafeKey(key);
    copy[key] = cloneData(item);
  }
  return copy as T;
}

export function splitPath(path: string): string[] {
  const parts = path.split('.');
  for (const part of parts) {
    if (!part) throw new ConfigError('BAD_PATH', `"${path}" is not a valid setting path.`);
    assertSafeKey(part);
  }
  return parts;
}

export function getPath(data: unknown, path: string): unknown {
  let current = data;
  for (const part of splitPath(path)) {
    if (!isPlainObject(current) || !Object.hasOwn(current, part)) return undefined;
    current = current[part];
  }
  return current;
}

export function setPath(data: PlainObject, path: string, value: unknown): void {
  const parts = splitPath(path);
  const last = parts.pop()!;
  let current = data;
  for (const part of parts) {
    const next = Object.hasOwn(current, part) ? current[part] : undefined;
    if (next === undefined) {
      const created: PlainObject = {};
      current[part] = created;
      current = created;
    } else if (isPlainObject(next)) {
      current = next;
    } else {
      throw new ConfigError('BAD_PATH', `Cannot set "${path}": "${part}" is not an object.`);
    }
  }
  current[last] = value;
}

export function deletePath(data: PlainObject, path: string): boolean {
  const parts = splitPath(path);
  const last = parts.pop()!;
  const parent = parts.length ? getPath(data, parts.join('.')) : data;
  if (!isPlainObject(parent) || !Object.hasOwn(parent, last)) return false;
  delete parent[last];
  return true;
}
