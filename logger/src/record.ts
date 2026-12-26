export const LEVELS = { trace: 10, debug: 20, info: 30, warn: 40, error: 50, fatal: 60 } as const;
export type Level = keyof typeof LEVELS;

export interface LogRecord {
  time: string;
  level: Level;
  logger?: string;
  message: string;
  /** Redacted JSON data from the call, the logger and the active context. */
  data: Record<string, unknown>;
}

export type Formatter = (record: LogRecord) => string;

/** One JSON object per line. Reserved names win over data with the same key. */
export const jsonFormat: Formatter = ({ time, level, logger, message, data }) =>
  JSON.stringify({ time, level, ...(logger ? { logger } : {}), message, ...(Object.keys(data).length ? { data } : {}) });

const COLORS: Record<Level, string> = { trace: '90', debug: '90', info: '37', warn: '33', error: '31', fatal: '1;31' };

/** Readable lines for a terminal. Control characters are escaped so logged text cannot forge lines or colors. */
export function prettyFormat({ color = false }: { color?: boolean } = {}): Formatter {
  const paint = (code: string, text: string) => (color ? `\x1b[${code}m${text}\x1b[0m` : text);
  return ({ time, level, logger, message, data }) => {
    const { error, ...rest } = data;
    const head = `${paint('90', time.slice(11, 23))} ${paint(COLORS[level], level.toUpperCase().padEnd(5))} ${logger ? `${paint('90', `[${plain(logger)}]`)} ` : ''}${plain(message)}`;
    const fields = Object.entries(rest).map(([key, value]) => `${paint('90', `${plain(key)}=`)}${plain(typeof value === 'string' ? value : JSON.stringify(value))}`);
    return [head, ...fields].join(' ') + (error === undefined ? '' : describeError(error, paint));
  };
}

function describeError(error: unknown, paint: (code: string, text: string) => string): string {
  const lines: string[] = [];
  let current = error;
  for (let depth = 0; depth < 10 && current !== undefined; depth++) {
    const { stack, name, message, cause } = (current ?? {}) as Record<string, unknown>;
    const text = typeof stack === 'string' ? stack : message !== undefined ? `${String(name)}: ${String(message)}` : JSON.stringify(current);
    lines.push(...`${depth ? 'Caused by: ' : ''}${text}`.split(/\r?\n/).map((line) => `    ${plain(line)}`));
    current = cause;
  }
  return `\n${paint('90', lines.join('\n'))}`;
}

function plain(text: string): string {
  return text.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, (char) => (char === '\n' ? '\\n' : char === '\t' ? '\\t' : char === '\r' ? '\\r' : `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`));
}
