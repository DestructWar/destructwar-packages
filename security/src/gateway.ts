import { SecurityError } from './errors.js';
import type { AuditLog } from './audit.js';
import type { IncidentMonitor } from './incident.js';
import type { RateLimiter } from './limits.js';

export type FieldRule =
  | { type: 'text'; min?: number; max: number; pattern?: RegExp; multiline?: boolean; optional?: boolean }
  | { type: 'integer'; min: number; max: number; optional?: boolean }
  | { type: 'boolean'; optional?: boolean }
  | { type: 'choice'; values: readonly string[]; optional?: boolean }
  | { type: 'snowflake'; optional?: boolean };

type FieldValue<R> = R extends { type: 'integer' } ? number : R extends { type: 'boolean' } ? boolean : R extends { type: 'choice'; values: readonly (infer V)[] } ? V : string;
export type CleanInput<F> = { [K in keyof F]: F[K] extends { optional: true } ? FieldValue<F[K]> | undefined : FieldValue<F[K]> };

export interface Actor {
  id: string;
  /** Permission names granted to this actor. Resolve these again for every call. */
  permissions?: readonly string[];
}

export interface ActionRule<F extends Record<string, FieldRule>> {
  fields: F;
  /** Permissions the actor needs. An empty list means the action is open to everyone, and must be written explicitly. */
  requires: readonly string[];
  limiter?: RateLimiter;
  /** Keep this action available during a lockdown. */
  allowDuringLockdown?: boolean;
}

/**
 * Single entrance for untrusted input. Unregistered actions are refused, and every actor, including
 * administrators, goes through the same limits, permission checks and field validation.
 */
export class InputGateway<const A extends Record<string, ActionRule<Record<string, FieldRule>>>> {
  constructor(private readonly actions: A, private readonly options: { audit?: AuditLog; incidents?: IncidentMonitor } = {}) {}

  async check<K extends keyof A & string>(action: K, actor: Actor, input: unknown): Promise<CleanInput<A[K]['fields']>> {
    try {
      const values = this.evaluate(action, actor, input);
      await this.options.audit?.write({ action, actor: actor.id, allowed: true });
      return values as CleanInput<A[K]['fields']>;
    } catch (error) {
      if (error instanceof SecurityError) {
        this.options.incidents?.report(error.code);
        await this.options.audit?.write({ action: Object.hasOwn(this.actions, action) ? action : '(unknown)', actor: actor.id, allowed: false, reason: error.code });
      }
      throw error;
    }
  }

  private evaluate(action: string, actor: Actor, input: unknown): Record<string, unknown> {
    const rule = Object.hasOwn(this.actions, action) ? this.actions[action] : undefined;
    if (!rule) throw new SecurityError('UNKNOWN_ACTION', 'This action does not exist.');
    if (this.options.incidents?.mode === 'lockdown' && !rule.allowDuringLockdown) throw new SecurityError('LOCKDOWN', 'This action is paused during a security incident.');
    const limit = rule.limiter?.take(actor.id);
    if (limit && !limit.allowed) throw new SecurityError('RATE_LIMITED', `Too many requests. Try again in ${Math.ceil(limit.retryAfterMs / 1000)} seconds.`);
    if (!rule.requires.every((permission) => actor.permissions?.includes(permission))) throw new SecurityError('FORBIDDEN', 'You do not have permission for this action.');
    return cleanInput(rule.fields, input);
  }
}

/** Validates an object field by field. Unknown fields are refused. */
export function cleanInput<const F extends Record<string, FieldRule>>(fields: F, input: unknown): CleanInput<F> {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) throw new SecurityError('INPUT_INVALID', 'The input is not an object.');
  const source = input as Record<string, unknown>;
  if (Object.keys(source).some((key) => !Object.hasOwn(fields, key))) throw new SecurityError('INPUT_INVALID', 'The input contains an unknown field.');
  const result: Record<string, unknown> = {};
  for (const [name, rule] of Object.entries(fields)) {
    const value = Object.hasOwn(source, name) ? source[name] : undefined;
    if (value === undefined) {
      if (!rule.optional) throw new SecurityError('INPUT_INVALID', `The field "${name}" is required.`);
      continue;
    }
    result[name] = cleanField(name, rule, value);
  }
  return result as CleanInput<F>;
}

function cleanField(name: string, rule: FieldRule, value: unknown): unknown {
  const refuse = (): never => { throw new SecurityError('INPUT_INVALID', `The field "${name}" is not valid.`); };
  switch (rule.type) {
    case 'text': {
      if (typeof value !== 'string' || value.length > rule.max * 4) return refuse();
      // Joiners used by Arabic and Persian text stay. Control and direction-override characters go.
      const text = value.normalize('NFC').replaceAll('\r\n', '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\ufeff]/g, '').replace(rule.multiline ? /(?!)/ : /[\n\t\u2028\u2029]+/g, ' ').trim();
      const length = Array.from(text).length;
      if (length < (rule.min ?? 1) || length > rule.max || (rule.pattern && text.search(rule.pattern) === -1)) return refuse();
      return text;
    }
    case 'integer': return typeof value === 'number' && Number.isSafeInteger(value) && value >= rule.min && value <= rule.max ? value : refuse();
    case 'boolean': return typeof value === 'boolean' ? value : refuse();
    case 'choice': return typeof value === 'string' && rule.values.includes(value) ? value : refuse();
    case 'snowflake': return typeof value === 'string' && /^\d{17,20}$/.test(value) ? value : refuse();
  }
}
