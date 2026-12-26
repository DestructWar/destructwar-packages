import path from 'node:path';
import { s } from '@destructwar/config';
import { type StandaloneApp, startApp } from '@destructwar/discord-control';
import { GatewayIntentBits as I } from 'discord.js';
import { LIBRARY_MIGRATIONS, MIGRATIONS, MUSIC_ICONS, MUSIC_TEMPLATES, Music } from './music.js';

const host = s.string({ pattern: '^[a-z0-9-]+(\\.[a-z0-9-]+)+$' });
interface MusicConfig { tokens?: string; folder: string; library: boolean; archive: boolean; ytdlpHosts: string[]; ytdlpSearch: string; memoryMb: number }
/** The music system as a bot of its own. */
export const app: StandaloneApp = {
  packageName: '@destructwar/discord-music', command: 'destructwar-music', title: 'Music Management', icons: MUSIC_ICONS, intents: [I.Guilds, I.GuildMessages, I.MessageContent, I.GuildVoiceStates],
  config: { music: s.object({
    tokens: s.string({ secret: true, env: 'MUSIC_TOKENS', optional: true, description: 'Tokens of extra music bots, separated by commas. Empty: the main bot plays by itself' }),
    folder: s.string({ default: 'Music', description: 'Folder for audio, inside the database folder. Your own files belong in its folder "Library"' }), library: s.boolean({ default: true, description: 'Search your own audio files' }), archive: s.boolean({ default: true, description: 'Search free recordings on archive.org' }),
    ytdlpHosts: s.array(host, { default: [], description: 'Other sites through yt-dlp. Only sites that allow you to stream from them' }), ytdlpSearch: s.string({ default: '', pattern: '^[a-z]*$', maxLength: 16, description: 'yt-dlp search prefix. Empty: links only' }), memoryMb: s.integer({ default: 400, min: 100, max: 4000, description: 'Memory limit of one music bot in MB' }),
  }) },
  options: { templates: MUSIC_TEMPLATES, logo: 'music-note', categoryIcons: { Music: 'music-note' } },
  migrate: (database) => { database.migrate('music', MIGRATIONS).migrate('music.library', LIBRARY_MIGRATIONS); },
  setup: (control, { config, folder }) => {
    const { tokens = '', folder: own, library, archive, ytdlpHosts, ytdlpSearch, memoryMb } = config.music as MusicConfig; const report = (error: unknown, source: string) => control.options.onError?.(error, { reference: 'music', source });
    const list = tokens.split(',').map((token) => token.trim()).filter(Boolean); if (list.includes((config.bot as { token: string }).token)) throw Object.assign(new Error('MUSIC_TOKENS contains the token of the main bot. Every music bot needs a bot account of its own.'), { fatal: true });
    const music = new Music(control, { folder: path.resolve(folder, own), tokens: list, sources: { library, archive, ...(ytdlpHosts.length && { ytdlp: { hosts: ytdlpHosts, search: ytdlpSearch } }) }, maxMemoryMb: memoryMb, onError: report });
    control.client.once('clientReady', () => { music.start().catch((error: unknown) => report(error, 'start')); }); if (!music.tools.ffmpeg) console.warn('FFmpeg was not found. Install it, or the bot cannot play.'); return () => music.close();
  },
};
export const start = (): Promise<void> => startApp(app);
