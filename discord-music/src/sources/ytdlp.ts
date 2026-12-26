import { checkUrl, runProcess, untrustedArgument } from '@destructwar/security';
import { childEnvironment } from '../tools.js';
import type { FoundTrack } from '../track.js';
import type { Source } from './search.js';

const COMMON = ['--ignore-config', '--no-plugin-dirs', '--no-cache-dir', '--no-warnings', '--no-playlist', '--ies', 'default,-generic', '--socket-timeout', '10', '--retries', '2', '--format', 'bestaudio[protocol=https]/best[protocol=https]', '--dump-single-json'];
interface Info { webpage_url?: string; url?: string; title?: string; artist?: string; uploader?: string; duration?: number; is_live?: boolean; has_drm?: boolean; entries?: Info[]; requested_downloads?: { url?: string }[] }

/** Sites the owner allowed, read by yt-dlp. It only reports where the audio is; the download passes the checks of this package. No cookies or accounts are used, and protected (DRM) media is refused. */
export class YtdlpSource implements Source {
  readonly name = 'ytdlp'; private readonly hosts: readonly string[]; private readonly prefix: string;
  constructor(private readonly options: { program: string; hosts: readonly string[]; /** yt-dlp prefix for searches by name. Empty: links only. */ search?: string; run?: typeof runProcess }) { this.hosts = options.hosts.flatMap((host) => [host, `*.${host}`]); this.prefix = /^[a-z]{2,16}$/.test(options.search ?? '') ? options.search! : ''; }
  accepts(text: string): boolean { try { checkUrl(text, { allowHosts: this.hosts }); return true; } catch { return false; } }
  private async extract(target: string): Promise<Info> {
    const { program, run = runProcess } = this.options; const { code, stdout } = await run(program, [...COMMON, '--', target], { allow: [program], timeoutMs: 25_000, maxOutputBytes: 16 * 1024 * 1024, env: childEnvironment() });
    if (code !== 0) throw new Error(`yt-dlp ended with code ${code}.`); return JSON.parse(stdout.toString('utf8')) as Info;
  }
  private track(info: Info): FoundTrack | undefined {
    const page = info.webpage_url ?? info.url; if (!page || info.is_live || info.has_drm || !info.duration || !this.accepts(page)) return undefined;
    return { id: `ytdlp:${page}`, title: String(info.title ?? 'Unknown').slice(0, 200), artist: info.artist ?? info.uploader ?? null, url: page, durationMs: Math.round(info.duration * 1000), source: { type: 'ytdlp', page }, score: 0.9 };
  }
  async resolve(url: string): Promise<FoundTrack | undefined> { return this.track(await this.extract(checkUrl(url, { allowHosts: this.hosts }).href)); }
  async search(query: string, limit: number): Promise<FoundTrack[]> { if (!this.prefix) return []; const { entries = [] } = await this.extract(`${this.prefix}${limit}:${untrustedArgument(query.replace(/^[-/@]+/, ''))}`); return entries.flatMap((entry) => this.track(entry) ?? []); }
  /** The address of the audio. It expires, so it is asked for right before the download. */
  async address(page: string): Promise<{ url: string }> {
    const info = await this.extract(checkUrl(page, { allowHosts: this.hosts }).href); if (info.has_drm) throw new Error('This media is protected.'); const media = info.requested_downloads?.[0]?.url ?? info.url; if (!media) throw new Error('No audio address.');
    // The audio is usually on another host of the same service. Every public address is allowed, internal ones never are.
    return { url: checkUrl(media).href };
  }
}
