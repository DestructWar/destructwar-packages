export interface Filter { label: string; icon: string; /** How fast the source passes, so the position stays right. */ speed: number; chain: readonly string[] }
const LIMIT = 'alimiter=limit=0.95:level=false';
export const FILTERS = {
  none: { label: 'None', icon: 'filter', speed: 1, chain: [] },
  '8d': { label: '8D', icon: 'sound-orbit', speed: 1, chain: ['apulsator=mode=sine:hz=0.125:amount=1'] },
  nightcore: { label: 'Nightcore', icon: 'moon', speed: 1.25, chain: ['asetrate=60000', 'aresample=48000'] },
  bassboost: { label: 'Bass Boost', icon: 'loudspeaker', speed: 1, chain: ['volume=0.6', 'bass=g=12:f=100:w=0.6', LIMIT] },
  vaporwave: { label: 'Vaporwave', icon: 'retro-sun', speed: 0.8, chain: ['asetrate=38400', 'aresample=48000'] },
  slow: { label: 'Slow', icon: 'slow-motion', speed: 0.85, chain: ['atempo=0.85'] },
  karaoke: { label: 'Karaoke', icon: 'microphone-off', speed: 1, chain: ['pan=stereo|c0=c0-c1|c1=c1-c0', LIMIT] },
  treble: { label: 'Treble', icon: 'treble-clef', speed: 1, chain: ['volume=0.7', 'treble=g=10:f=4000', LIMIT] },
  soft: { label: 'Soft', icon: 'leaf', speed: 1, chain: ['lowpass=f=3500', 'volume=0.85'] },
} as const satisfies Record<string, Filter>;
export type FilterName = keyof typeof FILTERS;
export const isFilter = (name: unknown): name is FilterName => typeof name === 'string' && Object.hasOwn(FILTERS, name);

/** Arguments that turn audio into 48 kHz stereo PCM. Without `file`, the audio arrives on the standard input and a position is reached by decoding. */
export function ffmpegArguments({ file, filter = 'none', positionMs = 0 }: { file?: string | undefined; filter?: FilterName; positionMs?: number } = {}): string[] {
  const start = (positionMs / 1000).toFixed(3);
  return ['-hide_banner', '-nostdin', '-loglevel', 'error', '-threads', '1', '-protocol_whitelist', 'file,pipe', ...(file && positionMs > 0 ? ['-ss', start] : []), '-i', file ? `file:${file}` : 'pipe:0', '-map', '0:a:0', '-vn', '-sn', '-dn',
    '-af', [...(!file && positionMs > 0 ? [`atrim=start=${start}`, 'asetpts=PTS-STARTPTS'] : []), 'aresample=48000', 'aformat=channel_layouts=stereo', ...FILTERS[filter].chain].join(','), '-f', 's16le', '-ar', '48000', '-ac', '2', 'pipe:1'];
}
