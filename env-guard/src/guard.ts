interface Base { description?: string; optional?: boolean; secret?: boolean }
export type EnvRule =
  | (Base & { type?: 'string'; default?: string; minLength?: number; pattern?: RegExp })
  | (Base & { type: 'integer' | 'port'; default?: number; min?: number; max?: number })
  | (Base & { type: 'boolean'; default?: boolean })
  | (Base & { type: 'url'; default?: string; protocols?: readonly string[] })
  | (Base & { type: 'enum'; values: readonly string[]; default?: string })
  | (Base & { type: 'snowflake' | 'discord-token'; default?: string });

type Value<R> = R extends { type: 'integer' | 'port' } ? number : R extends { type: 'boolean' } ? boolean : R extends { type: 'enum'; values: readonly (infer V)[] } ? V : string;
export type GuardedEnv<R> = { readonly [K in keyof R]: R[K] extends { default: {} } ? Value<R[K]> : R[K] extends { optional: true } ? Value<R[K]> | undefined : Value<R[K]> };

export interface EnvProblem { name: string; message: string }

/** Lists every problem by variable name. Values are never included. */
export class EnvGuardError extends Error {
  readonly problems: readonly EnvProblem[];
  constructor(problems: readonly EnvProblem[]) {
    super(`Environment is not ready:\n${problems.map((p) => `  - ${p.name}: ${p.message}`).join('\n')}`);
    this.name = 'EnvGuardError';
    this.problems = problems;
  }
}

/** Validates variables once at startup and returns typed, read-only values. Empty strings count as missing. */
export function guardEnv<const R extends Record<string, EnvRule>>(rules: R, env: Record<string, string | undefined> = process.env): GuardedEnv<R> {
  const problems: EnvProblem[] = [];
  const values: Record<string, unknown> = {};
  for (const [name, rule] of Object.entries(rules) as [string, EnvRule][]) {
    const text = env[name]?.trim();
    if (!text) {
      if (rule.default !== undefined) values[name] = rule.default;
      else if (!rule.optional) problems.push({ name, message: `is missing${rule.description ? ` (${rule.description})` : ''}` });
      continue;
    }
    const result = parse(rule, text);
    if ('problem' in result) problems.push({ name, message: result.problem });
    else values[name] = result.value;
  }
  if (problems.length) throw new EnvGuardError(problems);
  return Object.freeze(values) as GuardedEnv<R>;
}

function parse(rule: EnvRule, text: string): { value: unknown } | { problem: string } {
  switch (rule.type) {
    case 'integer':
    case 'port': {
      const [low, high] = rule.type === 'port' ? [1, 65535] : [-Infinity, Infinity];
      const min = rule.min ?? low;
      const max = rule.max ?? high;
      const value = Number(text);
      if (!/^-?\d+$/.test(text) || !Number.isSafeInteger(value)) return { problem: 'must be a whole number' };
      return value < min || value > max ? { problem: `must be between ${min} and ${max}` } : { value };
    }
    case 'boolean': {
      const word = text.toLowerCase();
      if (['true', '1', 'yes', 'on'].includes(word)) return { value: true };
      if (['false', '0', 'no', 'off'].includes(word)) return { value: false };
      return { problem: 'must be true or false' };
    }
    case 'url': {
      const protocols = rule.protocols ?? ['https:', 'http:'];
      const url = URL.canParse(text) ? new URL(text) : undefined;
      return url && protocols.includes(url.protocol) ? { value: text } : { problem: `must be a URL starting with ${protocols.join(' or ')}` };
    }
    case 'enum': return rule.values.includes(text) ? { value: text } : { problem: `must be one of: ${rule.values.join(', ')}` };
    case 'snowflake': return /^\d{17,20}$/.test(text) ? { value: text } : { problem: 'must be a Discord ID (17 to 20 digits)' };
    case 'discord-token': {
      const id = Buffer.from(text.split('.')[0]!, 'base64url').toString('latin1');
      return /^[\w-]{23,28}\.[\w-]{6}\.[\w-]{27,45}$/.test(text) && /^\d{17,20}$/.test(id) ? { value: text } : { problem: 'is not in the format of a Discord bot token' };
    }
    default:
      if (rule.minLength !== undefined && text.length < rule.minLength) return { problem: `must be at least ${rule.minLength} characters` };
      return rule.pattern && !new RegExp(rule.pattern.source, rule.pattern.flags.replace(/[gy]/g, '')).test(text) ? { problem: 'has an invalid format' } : { value: text };
  }
}
