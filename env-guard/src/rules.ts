export interface SecretRule {
  id: string;
  description: string;
  pattern: RegExp;
  /** Extra check that removes look-alikes. Receives the captured secret. */
  accept?: (secret: string) => boolean;
}

export function entropy(text: string): number {
  const counts = new Map<string, number>();
  for (const char of text) counts.set(char, (counts.get(char) ?? 0) + 1);
  let bits = 0;
  for (const count of counts.values()) bits -= (count / text.length) * Math.log2(count / text.length);
  return bits;
}

const PLACEHOLDER = /^(?:x+|\*+|\.+|-+|0+|changeme|change[-_]me|example|placeholder|todo|none|null|undefined|true|false|test|secret|password|token)$|your[-_ ]?|<[^>]*>|\$\{|\{\{|process\.env|example|placeholder|redacted|dummy|x{6,}|\*{4,}/i;

function looksReal(secret: string): boolean {
  return !PLACEHOLDER.test(secret);
}

function isDiscordToken(secret: string): boolean {
  // The first part of a bot token is the bot's numeric id in base64.
  return /^\d{17,20}$/.test(Buffer.from(secret.split('.')[0]!, 'base64url').toString('latin1'));
}

function isJwt(secret: string): boolean {
  try { return typeof JSON.parse(Buffer.from(secret.split('.')[0]!, 'base64url').toString('utf8')).alg === 'string'; } catch { return false; }
}

/** Each pattern captures the secret in group 1. Specific rules come first; the generic rule only reports what they miss. */
export const RULES: readonly SecretRule[] = [
  { id: 'private-key', description: 'Private key', pattern: /(-----BEGIN (?:[A-Z]+ )*PRIVATE KEY(?: BLOCK)?-----)/g },
  { id: 'discord-bot-token', description: 'Discord bot token', pattern: /(?<![\w-])([\w-]{23,28}\.[\w-]{6}\.[\w-]{27,45})(?![\w-])/g, accept: isDiscordToken },
  { id: 'discord-webhook', description: 'Discord webhook URL', pattern: /(https:\/\/(?:\w+\.)?discord(?:app)?\.com\/api\/(?:v\d+\/)?webhooks\/\d{17,20}\/[\w-]{60,80})/g },
  { id: 'github-token', description: 'GitHub token', pattern: /(?<!\w)(gh[pousr]_[A-Za-z0-9]{36,255}|github_pat_[A-Za-z0-9_]{50,255})(?!\w)/g },
  { id: 'npm-token', description: 'npm access token', pattern: /(?<!\w)(npm_[A-Za-z0-9]{36})(?!\w)/g },
  { id: 'anthropic-key', description: 'Anthropic API key', pattern: /(?<!\w)(sk-ant-[\w-]{24,200})/g },
  { id: 'openai-key', description: 'OpenAI API key', pattern: /(?<![\w-])(sk-(?!ant-)(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{32,200})/g, accept: (v) => entropy(v) > 3.5 },
  { id: 'aws-access-key', description: 'AWS access key ID', pattern: /(?<![A-Z0-9])((?:AKIA|ASIA)[A-Z2-7]{16})(?![A-Z0-9])/g },
  { id: 'google-api-key', description: 'Google API key', pattern: /(?<!\w)(AIza[\w-]{35})(?![\w-])/g },
  { id: 'slack-token', description: 'Slack token', pattern: /(?<!\w)(xox[abeoprs]-[A-Za-z0-9-]{20,200})/g },
  { id: 'stripe-key', description: 'Stripe live key', pattern: /(?<!\w)((?:sk|rk)_live_[A-Za-z0-9]{20,200})/g },
  { id: 'jwt', description: 'JSON Web Token', pattern: /(?<![\w-])(eyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{16,})/g, accept: isJwt },
  { id: 'url-credentials', description: 'Password inside a URL', pattern: /[a-z][a-z0-9+.-]{1,20}:\/\/[^\s:/?#@'"`]{1,100}:([^\s/?#@'"`]{4,200})@/gi, accept: looksReal },
  {
    id: 'generic-secret',
    description: 'High-entropy value assigned to a secret-looking name',
    pattern: /(?:token|secret|passw(?:or)?d|api[-_]?key|private[-_]?key|access[-_]?key|credential)[\w-]{0,30}["']?\s{0,5}(?:=|:|=>)\s{0,5}["'`]?([A-Za-z0-9+/_=.~!@#$%^&*-]{16,200})/gi,
    accept: (v) => looksReal(v) && entropy(v) >= 3.5 && /\d/.test(v) && /[A-Za-z]/.test(v) && !/^[a-z]+(?:[A-Z][a-z]+)*\d?[.(]/.test(v),
  },
];
