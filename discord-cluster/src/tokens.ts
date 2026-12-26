import { FatalError } from './protocol.js';

/**
 * Takes tokens out of the environment, so that no other code or process finds them there.
 * Errors name the variable, never its value.
 */
export function takeTokens<Name extends string>(variables: Record<Name, string>, env: NodeJS.ProcessEnv = process.env): Record<Name, string> {
  const entries = Object.entries<string>(variables).map(([name, variable]) => { const token = env[variable]?.trim() ?? ''; delete env[variable]; return { name, variable, token }; });
  const missing = entries.filter(({ token }) => !token); if (missing.length) throw new FatalError(`Missing: ${missing.map(({ variable }) => variable).join(', ')}.`);
  assertDifferent(entries.map(({ variable, token }) => ({ name: variable, token })));
  return Object.fromEntries(entries.map(({ name, token }) => [name, token])) as Record<Name, string>;
}
/** One token in two processes would answer everything twice and share one rate limit without knowing it. */
export function assertDifferent(tokens: readonly { name: string; token: string | undefined }[]): void {
  const seen = new Map<string, string>();
  for (const { name, token } of tokens) { if (!token) continue; const other = seen.get(token); if (other) throw new FatalError(`${other} and ${name} have the same token. Every worker needs a bot account of its own.`); seen.set(token, name); }
}
