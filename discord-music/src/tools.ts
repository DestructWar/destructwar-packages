import { accessSync, constants, statSync } from 'node:fs';
import path from 'node:path';

export interface Tools { ffmpeg: string | undefined; ffprobe: string | undefined; ytdlp: string | undefined }
/** Full path of a program from a setting or PATH. Programs always start by full path, never by name. */
export function locate(name: string, override?: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  const usable = (file: string) => { try { accessSync(file, constants.X_OK); return statSync(file).isFile(); } catch { return false; } };
  if (override) { if (!path.isAbsolute(override) || !usable(override)) throw new Error(`The path for ${name} is not a program.`); return override; }
  for (const folder of (env.PATH ?? env.Path ?? '').split(path.delimiter)) { const file = path.join(folder, process.platform === 'win32' ? `${name}.exe` : name); if (path.isAbsolute(folder) && usable(file)) return file; }
  return undefined;
}
export const findTools = (paths: Partial<Record<keyof Tools, string>> = {}): Tools => ({ ffmpeg: locate('ffmpeg', paths.ffmpeg), ffprobe: locate('ffprobe', paths.ffprobe), ytdlp: locate('yt-dlp', paths.ytdlp) });
/** Child programs see nothing of this process, apart from what Windows needs to start them. */
export const childEnvironment = (): Record<string, string> => (process.platform === 'win32' ? { SYSTEMROOT: process.env.SYSTEMROOT ?? '' } : {});
