import { REDACTED, type Redactor } from './redact.js';

export interface SerializeLimits { depth: number; entries: number; text: number }
export const DEFAULT_LIMITS: SerializeLimits = { depth: 6, entries: 100, text: 16_384 };

/** Turns any value into redacted JSON data. Handles cycles, errors, getters that throw and oversized input. */
export function toPlain(value: unknown, redactor: Redactor, limits: SerializeLimits = DEFAULT_LIMITS): unknown {
  const ancestors = new Set<object>();
  const visit = (item: unknown, depth: number): unknown => {
    switch (typeof item) {
      case 'string': return clip(redactor.text(item), limits.text);
      case 'number': return Number.isFinite(item) ? item : String(item);
      case 'bigint': return item.toString();
      case 'symbol': return item.toString();
      case 'function': return `[function ${item.name || 'anonymous'}]`;
      case 'object': break;
      default: return item;
    }
    if (item === null) return null;
    if (ancestors.has(item)) return '[circular]';
    if (depth > limits.depth) return Array.isArray(item) ? `[list of ${item.length}]` : '[object]';
    ancestors.add(item);
    try { return object(item, depth); } finally { ancestors.delete(item); }
  };

  const object = (item: object, depth: number): unknown => {
    if (item instanceof Date) return Number.isNaN(item.getTime()) ? 'Invalid Date' : item.toISOString();
    if (item instanceof RegExp || item instanceof URL) return redactor.text(String(item));
    if (ArrayBuffer.isView(item) || item instanceof ArrayBuffer) return `[binary ${item.byteLength} bytes]`;
    if (item instanceof Error) return error(item, depth);
    if (item instanceof Set) return list([...item], depth);
    if (Array.isArray(item)) return list(item, depth);
    return record(item instanceof Map ? [...item].map(([key, child]) => [String(key), () => child]) : Object.keys(item).map((key) => [key, () => (item as Record<string, unknown>)[key]]), depth);
  };

  const list = (items: readonly unknown[], depth: number): unknown[] => {
    const shown = items.slice(0, limits.entries).map((child) => visit(child, depth + 1) ?? null);
    return items.length > limits.entries ? [...shown, `[${items.length - limits.entries} more]`] : shown;
  };

  const record = (entries: [string, () => unknown][], depth: number): Record<string, unknown> => {
    const result: Record<string, unknown> = {};
    for (const [key, read] of entries.slice(0, limits.entries)) {
      let child: unknown;
      try { child = redactor.hidesKey(key) ? REDACTED : visit(read(), depth + 1); } catch { child = '[unreadable]'; }
      Object.defineProperty(result, redactor.text(key), { value: child, enumerable: true, configurable: true, writable: true });
    }
    if (entries.length > limits.entries) result['...'] = `${entries.length - limits.entries} more`;
    return result;
  };

  const error = (item: Error, depth: number): Record<string, unknown> => ({
    name: item.name,
    message: clip(redactor.text(String(item.message)), limits.text),
    ...record(Object.keys(item).filter((key) => !['name', 'message', 'stack', 'cause', 'errors'].includes(key)).map((key) => [key, () => (item as unknown as Record<string, unknown>)[key]]), depth),
    ...(item.stack ? { stack: clip(redactor.text(item.stack), limits.text) } : {}),
    ...(item.cause !== undefined ? { cause: visit(item.cause, depth + 1) } : {}),
    ...(item instanceof AggregateError ? { errors: list(item.errors, depth) } : {}),
  });

  return visit(value, 0);
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}… [${text.length - max} more characters]` : text;
}
