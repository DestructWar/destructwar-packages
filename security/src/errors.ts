/** Raised when a guard refuses something. `message` is safe to show; it never repeats the rejected input. */
export class SecurityError extends Error {
  readonly code: string;
  constructor(code: string, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'SecurityError';
    this.code = code;
  }
}
