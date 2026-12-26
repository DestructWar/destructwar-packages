export interface ConfigIssue {
  /** Dotted path of the setting, or an empty string for the document itself. */
  path: string;
  message: string;
}

export class ConfigError extends Error {
  readonly code: string;
  constructor(code: string, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = new.target.name;
    this.code = code;
  }
}

export class ConfigValidationError extends ConfigError {
  readonly issues: readonly ConfigIssue[];
  constructor(issues: readonly ConfigIssue[]) {
    super('CONFIG_INVALID', `Configuration is invalid:\n${issues.map((i) => `  - ${i.path || '(root)'}: ${i.message}`).join('\n')}`);
    this.issues = issues;
  }
}

/** The file changed on disk after it was loaded, so writing would lose someone else's edit. */
export class ConfigConflictError extends ConfigError {
  constructor(file: string) {
    super('CONFIG_CONFLICT', `${file} changed on disk since it was loaded. Reload before saving.`);
  }
}
