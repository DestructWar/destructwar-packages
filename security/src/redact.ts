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

/** Replaces known credential formats in text. A secret in an unknown format is not recognized. */
export function redactSecrets(text: string): string {
  let result = text;
  for (const pattern of PATTERNS) result = result.replace(pattern, '[redacted]');
  return result;
}
