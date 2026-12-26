import { safeFetch } from '@destructwar/security';
import { type FoundTrack, type TrackSource, matchScore } from '../track.js';
import type { Source } from './search.js';

const HOSTS = ['archive.org', '*.archive.org'];
const seconds = (length: unknown): number => { const text = String(length ?? ''); return /^\d+(?:\.\d+)?$/.test(text) ? Number(text) : /^\d+(?::\d{1,2}){1,2}$/.test(text) ? text.split(':').reduce((sum, part) => sum * 60 + Number(part), 0) : 0; };
interface Item { identifier: string; title: string; creator: string | undefined }

/** Recordings on archive.org. Only items with a Creative Commons or public domain license are searched. */
export class ArchiveSource implements Source {
  readonly name = 'archive';
  constructor(private readonly fetch: typeof safeFetch = safeFetch) {}
  private async json<T>(url: string): Promise<T> { return JSON.parse((await this.fetch(url, { allowHosts: HOSTS, contentTypes: ['application/json'], maxBytes: 8 * 1024 * 1024, timeoutMs: 12_000 })).body.toString('utf8')) as T; }
  async search(query: string, limit: number): Promise<FoundTrack[]> {
    // Lower case, because AND, OR and NOT are operators.
    const words = query.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean).slice(0, 12).join(' '); if (!words) return [];
    const parameters = new URLSearchParams({ q: `(title:(${words}) OR (${words})) AND mediatype:(audio) AND licenseurl:(*creativecommons* OR *publicdomain*)`, rows: '5', output: 'json' }); for (const field of ['identifier', 'title', 'creator']) parameters.append('fl[]', field);
    const { response } = await this.json<{ response: { docs: { identifier: string; title?: string | string[]; creator?: string | string[] }[] } }>(`https://archive.org/advancedsearch.php?${parameters}`);
    const items = response.docs.filter(({ identifier }) => /^[\w.-]+$/.test(identifier)).map((item): Item => ({ identifier: item.identifier, title: String([item.title].flat()[0] ?? ''), creator: [item.creator].flat()[0] }));
    // An item is often an album, so the best track is chosen from its files.
    const lists = await Promise.all(items.slice(0, 3).map((item) => this.tracks(item, query).catch(() => []))); return lists.flat().filter(({ score }) => score >= 0.6).sort((a, b) => b.score - a.score).slice(0, limit);
  }
  private async tracks(item: Item, query: string): Promise<FoundTrack[]> {
    const { files = [] } = await this.json<{ files?: { name: string; title?: string; artist?: string; length?: string; private?: string }[] }>(`https://archive.org/metadata/${encodeURIComponent(item.identifier)}`);
    return files.filter((file) => /\.(?:mp3|ogg)$/i.test(file.name) && seconds(file.length) > 0 && !file.private).map((file) => {
      const title = String(file.title || file.name.replace(/^.*\//, '').replace(/\.[^.]+$/, '')).slice(0, 200); const artist = String(file.artist ?? item.creator ?? '').slice(0, 200) || null;
      return { id: `archive:${item.identifier}/${file.name}`, title, artist, url: `https://archive.org/details/${encodeURIComponent(item.identifier)}`, durationMs: Math.round(seconds(file.length) * 1000), source: { type: 'archive', item: item.identifier, file: file.name }, score: matchScore(query, `${title} ${artist ?? ''}`) * 0.7 + matchScore(query, `${title} ${item.title}`) * 0.3 };
    });
  }
}
export const archiveAddress = ({ item, file }: Extract<TrackSource, { type: 'archive' }>): { url: string; allowHosts: readonly string[] } => ({ url: `https://archive.org/download/${encodeURIComponent(item)}/${file.split('/').map(encodeURIComponent).join('/')}`, allowHosts: HOSTS });
