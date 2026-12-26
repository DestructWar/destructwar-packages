export interface Capabilities {
  /** Somebody watches, and lines can be redrawn. */
  interactive: boolean;
  /** 0: none, 1: 16 colors, 2: 256 colors, 3: all colors. */
  color: 0 | 1 | 2 | 3;
  /** Lines, arrows and other characters outside ASCII can be shown. */
  unicode: boolean;
}
export interface OutputLike { write(text: string): unknown; isTTY?: boolean; columns?: number; rows?: number; on?(event: 'resize', listener: () => void): unknown; off?(event: 'resize', listener: () => void): unknown }

/** Looks at the output and the usual environment variables, such as NO_COLOR and FORCE_COLOR. */
export function detectCapabilities({ output = process.stdout, env = process.env, platform = process.platform }: { output?: OutputLike; env?: NodeJS.ProcessEnv; platform?: NodeJS.Platform } = {}): Capabilities {
  const tty = output.isTTY === true; const dumb = env.TERM === 'dumb'; const modern = Boolean(env.WT_SESSION ?? env.ConEmuANSI) || ['vscode', 'WezTerm', 'iTerm.app', 'ghostty', 'mintty'].includes(env.TERM_PROGRAM ?? '');
  const forced = env.FORCE_COLOR; let color: Capabilities['color'];
  // An empty NO_COLOR means "not set", as its specification says.
  if (env.NO_COLOR) color = 0;
  else if (forced !== undefined) color = forced === '0' || forced === 'false' ? 0 : forced === '2' ? 2 : forced === '3' ? 3 : 1;
  else if (!tty || dumb) color = 0;
  // Every supported version of the Windows console shows all colors.
  else if (platform === 'win32' || modern || /truecolor|24bit/i.test(env.COLORTERM ?? '')) color = 3;
  else color = /256/.test(env.TERM ?? '') ? 2 : 1;
  const locale = env.LC_ALL || env.LC_CTYPE || env.LANG || '';
  const unicode = !dumb && (platform === 'win32' ? modern || /^xterm/.test(env.TERM ?? '') : platform === 'darwin' || /utf-?8/i.test(locale));
  return { interactive: tty && !dumb && !env.CI, color, unicode };
}
