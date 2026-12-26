export interface RedactOptions {
  /** Extra key names to hide, matched without case, spaces, dashes or underscores. */
  keys?: readonly string[];
  /** Extra text patterns to hide anywhere in strings. */
  patterns?: readonly RegExp[];
}

export const REDACTED = '[redacted]';

const KEY = /^(?:.*(?:password|passwd|secret|apikey|privatekey|accesskey|credential|authorization|clientsecret)s?|.*tokens?|cookies?|setcookie|pwd|jwt)$/;
/** Names that end in "token" but hold counts, not credentials. */
const HARMLESS = /^(?:(?:max|min|total|input|output|prompt|completion|used|num|count|cached)(?:\w*)tokens?|tokens)$/;

const PATTERNS: readonly RegExp[] = [
  /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END (?:[A-Z]+ )*PRIVATE KEY(?: BLOCK)?-----|$)/g,
  /(?<![\w-])[\w-]{23,28}\.[\w-]{6}\.[\w-]{27,45}(?![\w-])/g,
  /(?<=discord(?:app)?\.com\/api\/(?:v\d{1,2}\/)?webhooks\/\d{17,20}\/)[\w-]{20,100}/g,
  /(?<!\w)(?:gh[pousr]_[A-Za-z0-9]{36,255}|github_pat_\w{50,255}|npm_[A-Za-z0-9]{36}|xox[abeoprs]-[A-Za-z0-9-]{20,200}|(?:sk|rk)_live_[A-Za-z0-9]{20,200}|AIza[\w-]{35}|(?:AKIA|ASIA)[A-Z2-7]{16})/g,
  /(?<![\w-])sk-[\w-]{24,200}/g,
  /(?<![\w-])eyJ[\w-]{10,4096}\.[\w-]{10,4096}\.[\w-]{10,1024}/g,
  /(?<=\b(?:Bearer|Basic|Bot)\s{1,3})[\w.~+/=-]{16,4096}/gi,
  /(?<=\b[a-z][a-z0-9+.-]{1,20}:\/\/[^\s:/?#@]{0,100}:)[^\s/?#@]{1,200}(?=@)/gi,
];

export class Redactor {
  private readonly keys: ReadonlySet<string>;
  private readonly patterns: readonly RegExp[];

  constructor(options: RedactOptions = {}) {
    this.keys = new Set((options.keys ?? []).map(normalize));
    this.patterns = [...PATTERNS, ...(options.patterns ?? []).map((p) => (p.global ? p : new RegExp(p.source, `${p.flags}g`)))];
  }

  hidesKey(key: string): boolean {
    const name = normalize(key);
    return this.keys.has(name) || (KEY.test(name) && !HARMLESS.test(name));
  }

  text(value: string): string {
    let result = value;
    for (const pattern of this.patterns) result = result.replace(pattern, REDACTED);
    return result;
  }
}

function normalize(key: string): string {
  return key.toLowerCase().replace(/[\s_-]/g, '');
}
