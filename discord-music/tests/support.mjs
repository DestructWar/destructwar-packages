import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { findTools } from '../dist/esm/index.js';

export const { ffmpeg, ffprobe } = findTools(); export const skip = ffmpeg && ffprobe ? false : 'FFmpeg is not installed';
export const until = async (check, ms = 8000) => { const end = Date.now() + ms; for (;;) { const value = await check(); if (value) return value; if (Date.now() > end) throw new Error(`Waited too long for ${check}`); await sleep(10); } };
export const sine = (hz, volume = 0.3) => `${volume}*sin(2*PI*${hz}*t)`;
/** A folder with recordings made by FFmpeg: sine waves whose frequency tells what is playing. */
export function recordings() {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'music-')); mkdirSync(path.join(folder, 'Library')); const tone = (name, seconds, left, ...options) => { if (!skip) execFileSync(ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', `aevalsrc=${left}|${left}:s=48000:d=${seconds}`, ...options, path.join(folder, 'Library', name)]); };
  return { folder, tone, remove: () => rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) };
}
export { sleep };
