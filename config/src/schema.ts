import type { ConfigIssue } from './errors.js';
import { ConfigError, ConfigValidationError } from './errors.js';
import { cloneData, isPlainObject, type PlainObject } from './paths.js';

interface Common {
  description?: string;
  /** Environment variable that overrides the file value. Required for secrets. */
  env?: string;
  /** Secrets are read from the environment only and never written to the config file. */
  secret?: boolean;
  optional?: boolean;
}

export interface StringNode extends Common { type: 'string'; default?: string; minLength?: number; maxLength?: number; pattern?: string; enum?: readonly string[] }
export interface NumberNode extends Common { type: 'number'; default?: number; min?: number; max?: number; integer?: boolean }
export interface BooleanNode extends Common { type: 'boolean'; default?: boolean }
export interface ArrayNode<I extends SchemaNode = SchemaNode> extends Common { type: 'array'; items: I; default?: readonly unknown[]; minItems?: number; maxItems?: number }
export interface ObjectNode<P extends Record<string, SchemaNode> = Record<string, SchemaNode>> { type: 'object'; properties: P; description?: string }
export type LeafNode = StringNode | NumberNode | BooleanNode | ArrayNode<any>;
export type SchemaNode = LeafNode | ObjectNode<any>;

type LeafValue<N> =
  N extends { type: 'string'; enum: readonly (infer E)[] } ? E :
  N extends { type: 'string' } ? string :
  N extends { type: 'number' } ? number :
  N extends { type: 'boolean' } ? boolean :
  N extends { type: 'array'; items: infer I } ? Infer<I>[] : never;

/** The value type described by a schema node. */
export type Infer<N> =
  N extends { type: 'object'; properties: infer P } ? { [K in keyof P]: Infer<P[K]> } :
  N extends { optional: true } ? LeafValue<N> | undefined : LeafValue<N>;

/** Schema helpers. The result is plain JSON data, so it can also live in a schema file. */
export const s = {
  string: <const O extends Omit<StringNode, 'type'> = {}>(options?: O) => ({ type: 'string', ...options }) as { type: 'string' } & O,
  number: <const O extends Omit<NumberNode, 'type'> = {}>(options?: O) => ({ type: 'number', ...options }) as { type: 'number' } & O,
  integer: <const O extends Omit<NumberNode, 'type' | 'integer'> = {}>(options?: O) => ({ type: 'number', integer: true, ...options }) as { type: 'number'; integer: true } & O,
  boolean: <const O extends Omit<BooleanNode, 'type'> = {}>(options?: O) => ({ type: 'boolean', ...options }) as { type: 'boolean' } & O,
  array: <I extends SchemaNode, const O extends Omit<ArrayNode, 'type' | 'items'> = {}>(items: I, options?: O) => ({ type: 'array', items, ...options }) as { type: 'array'; items: I } & O,
  object: <P extends Record<string, SchemaNode>>(properties: P, options?: { description?: string }) => ({ type: 'object', properties, ...options }) as ObjectNode<P>,
};

export interface Leaf { path: string; node: LeafNode }

export function listLeaves(schema: ObjectNode, prefix = ''): Leaf[] {
  return Object.entries(schema.properties as Record<string, SchemaNode>).flatMap(([key, node]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    return node.type === 'object' ? listLeaves(node, path) : [{ path, node }];
  });
}

const TYPES = new Set(['string', 'number', 'boolean', 'array', 'object']);

/** Checks the schema itself, so a mistake in it is reported before any user file is touched. */
export function assertSchema(schema: unknown): asserts schema is ObjectNode {
  const issues: ConfigIssue[] = [];
  const envNames = new Map<string, string>();
  const visit = (node: unknown, path: string): void => {
    if (!isPlainObject(node) || !TYPES.has(node.type as string)) {
      issues.push({ path, message: 'schema node needs a type of string, number, boolean, array or object' });
      return;
    }
    if (node.type === 'object') {
      if (!isPlainObject(node.properties)) { issues.push({ path, message: 'object node needs properties' }); return; }
      for (const [key, child] of Object.entries(node.properties)) {
        if (!key || key.includes('.') || key.startsWith('$')) issues.push({ path, message: `property name "${key}" may not be empty, contain a dot or start with $` });
        visit(child, path ? `${path}.${key}` : key);
      }
      return;
    }
    if (node.type === 'array') visit(node.items, `${path}[]`);
    if (node.type === 'string' && node.pattern !== undefined) {
      try { new RegExp(String(node.pattern), 'u'); } catch { issues.push({ path, message: 'pattern is not a valid regular expression' }); }
    }
    if (node.secret && !node.env) issues.push({ path, message: 'a secret needs an env name' });
    if (node.secret && node.default !== undefined) issues.push({ path, message: 'a secret may not have a default' });
    if (typeof node.env === 'string') {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(node.env)) issues.push({ path, message: `"${node.env}" is not a valid environment variable name` });
      const other = envNames.get(node.env);
      if (other) issues.push({ path, message: `env ${node.env} is already used by ${other}` });
      envNames.set(node.env, path);
    }
    if (node.default !== undefined) checkLeaf(node as unknown as LeafNode, node.default, path, issues);
  };
  visit(schema, '');
  if (isPlainObject(schema) && schema.type !== 'object') issues.push({ path: '', message: 'the top level must be an object node' });
  if (issues.length) throw new ConfigError('SCHEMA_INVALID', `Schema is invalid:\n${issues.map((i) => `  - ${i.path || '(root)'}: ${i.message}`).join('\n')}`);
}

function describe(value: unknown): string {
  if (value === null) return 'null';
  return Array.isArray(value) ? 'array' : typeof value;
}

function checkLeaf(node: LeafNode, value: unknown, path: string, issues: ConfigIssue[]): void {
  const fail = (message: string) => { issues.push({ path, message }); };
  switch (node.type) {
    case 'string':
      if (typeof value !== 'string') return fail(`expected a string, received ${describe(value)}`);
      if (node.enum && !node.enum.includes(value)) fail(`must be one of: ${node.enum.join(', ')}`);
      if (node.minLength !== undefined && value.length < node.minLength) fail(`must be at least ${node.minLength} characters`);
      if (node.maxLength !== undefined && value.length > node.maxLength) fail(`must be at most ${node.maxLength} characters`);
      if (node.pattern !== undefined && !new RegExp(node.pattern, 'u').test(value)) fail('has an invalid format');
      return;
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value)) return fail(`expected a number, received ${describe(value)}`);
      if (node.integer && !Number.isInteger(value)) fail('must be a whole number');
      if (node.min !== undefined && value < node.min) fail(`must be ${node.min} or more`);
      if (node.max !== undefined && value > node.max) fail(`must be ${node.max} or less`);
      return;
    case 'boolean':
      if (typeof value !== 'boolean') fail(`expected true or false, received ${describe(value)}`);
      return;
    case 'array': {
      if (!Array.isArray(value)) return fail(`expected a list, received ${describe(value)}`);
      if (node.minItems !== undefined && value.length < node.minItems) fail(`needs at least ${node.minItems} entries`);
      if (node.maxItems !== undefined && value.length > node.maxItems) fail(`allows at most ${node.maxItems} entries`);
      value.forEach((item, index) => {
        const itemPath = `${path}[${index}]`;
        const items = node.items as SchemaNode;
        if (items.type === 'object') checkObject(items, item, itemPath, issues, { requireAll: true, allowSecrets: true });
        else checkLeaf(items, item, itemPath, issues);
      });
    }
  }
}

function closest(key: string, options: string[]): string | undefined {
  const distance = (a: string, b: string): number => {
    let row = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const next = [i];
      for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1]! + 1, row[j]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      row = next;
    }
    return row[b.length]!;
  };
  return options.map((option) => [distance(key.toLowerCase(), option.toLowerCase()), option] as const)
    .filter(([d]) => d <= 2).sort((a, b) => a[0] - b[0])[0]?.[1];
}

interface CheckOptions { requireAll: boolean; allowSecrets: boolean }

function checkObject(schema: ObjectNode, value: unknown, path: string, issues: ConfigIssue[], options: CheckOptions): void {
  if (!isPlainObject(value)) { issues.push({ path, message: `expected an object, received ${describe(value)}` }); return; }
  const properties = schema.properties as Record<string, SchemaNode>;
  const at = (key: string) => (path ? `${path}.${key}` : key);
  for (const key of Object.keys(value)) {
    if (Object.hasOwn(properties, key)) continue;
    const hint = closest(key, Object.keys(properties));
    issues.push({ path: at(key), message: `unknown setting${hint ? `, did you mean "${hint}"?` : ''}` });
  }
  for (const [key, node] of Object.entries(properties)) {
    const item = Object.hasOwn(value, key) ? value[key] : undefined;
    if (node.type === 'object') {
      if (item !== undefined || options.requireAll) checkObject(node, item ?? {}, at(key), issues, options);
      continue;
    }
    if (item === undefined) {
      if (options.requireAll && !node.optional) issues.push({ path: at(key), message: node.env ? `is required (set ${node.env})` : 'is required' });
      continue;
    }
    if (node.secret && !options.allowSecrets) {
      issues.push({ path: at(key), message: `is a secret and must not be stored in the config file. Move it to ${node.env} in your .env file` });
      continue;
    }
    checkLeaf(node, item, at(key), issues);
  }
}

/** Validates file contents: values may be missing, but secrets are rejected. */
export function checkFileData(schema: ObjectNode, data: unknown): ConfigIssue[] {
  const issues: ConfigIssue[] = [];
  checkObject(schema, data, '', issues, { requireAll: false, allowSecrets: false });
  return issues;
}

/** Validates the final merged values. With `requireAll`, everything that is not optional must be present. */
export function checkValues(schema: ObjectNode, data: unknown, requireAll = true): ConfigIssue[] {
  const issues: ConfigIssue[] = [];
  checkObject(schema, data, '', issues, { requireAll, allowSecrets: true });
  return issues;
}

/** Validates a value against a schema and returns a typed copy. */
export function validate<S extends ObjectNode>(schema: S, data: unknown): Infer<S> {
  assertSchema(schema);
  const values = withDefaults(schema, cloneData(data));
  const issues = checkValues(schema, values);
  if (issues.length) throw new ConfigValidationError(issues);
  return values as Infer<S>;
}

export function checkSetting(node: LeafNode, value: unknown, path: string): ConfigIssue[] {
  const issues: ConfigIssue[] = [];
  checkLeaf(node, value, path, issues);
  return issues;
}

export function withDefaults(schema: ObjectNode, data: unknown): unknown {
  if (!isPlainObject(data)) return data;
  const result: PlainObject = { ...data };
  for (const [key, node] of Object.entries(schema.properties as Record<string, SchemaNode>)) {
    const present = Object.hasOwn(result, key) && result[key] !== undefined;
    if (node.type === 'object') result[key] = withDefaults(node, present ? result[key] : {});
    else if (!present && node.default !== undefined) result[key] = cloneData(node.default);
  }
  return result;
}

/** Converts text from the environment or a prompt to the type a setting expects. */
export function parseText(node: LeafNode, text: string): unknown {
  switch (node.type) {
    case 'string': return text;
    case 'number': return text.trim() !== '' && Number.isFinite(Number(text)) ? Number(text) : text;
    case 'boolean': {
      const word = text.trim().toLowerCase();
      if (['true', '1', 'yes', 'on'].includes(word)) return true;
      if (['false', '0', 'no', 'off'].includes(word)) return false;
      return text;
    }
    case 'array': {
      const items = node.items as SchemaNode;
      if (text.trim().startsWith('[')) {
        try { return cloneData(JSON.parse(text)); } catch { return text; }
      }
      if (items.type === 'object') return text;
      return text.split(',').map((part) => part.trim()).filter(Boolean).map((part) => parseText(items, part));
    }
  }
}

/** Exports a standard JSON Schema for editor completion. Secrets are left out because they never belong in the file. */
export function toJsonSchema(schema: ObjectNode, title = 'Configuration'): PlainObject {
  const convert = (node: SchemaNode): PlainObject => {
    const base = node.description ? { description: node.description } : {};
    switch (node.type) {
      case 'object': {
        const entries = Object.entries(node.properties as Record<string, SchemaNode>).filter(([, child]) => child.type === 'object' || !child.secret);
        return { ...base, type: 'object', additionalProperties: false, properties: Object.fromEntries(entries.map(([key, child]) => [key, convert(child)])) };
      }
      case 'array': return clean({ ...base, type: 'array', items: convert(node.items), default: node.default, minItems: node.minItems, maxItems: node.maxItems });
      case 'string': return clean({ ...base, type: 'string', default: node.default, enum: node.enum, pattern: node.pattern, minLength: node.minLength, maxLength: node.maxLength });
      case 'number': return clean({ ...base, type: node.integer ? 'integer' : 'number', default: node.default, minimum: node.min, maximum: node.max });
      case 'boolean': return clean({ ...base, type: 'boolean', default: node.default });
    }
  };
  const root = convert(schema);
  root.properties = { $schema: { type: 'string' }, $version: { type: 'integer', minimum: 1 }, ...(root.properties as PlainObject) };
  return { $schema: 'https://json-schema.org/draft/2020-12/schema', title, ...root };
}

function clean(value: PlainObject): PlainObject {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined));
}
