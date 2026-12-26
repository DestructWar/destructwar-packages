import { UserError } from '@destructwar/discord-control';
import { ConcurrencyLimiter } from '@destructwar/security';
import { type FoundTrack, type Track, normalize } from '../track.js';

export interface Source { readonly name: string; /** True for links this source can resolve. */ accepts?(url: string): boolean; resolve?(url: string): Promise<FoundTrack | undefined>; search(query: string, limit: number): Promise<FoundTrack[]> }
export interface SearchOptions { sources: readonly Source[]; maxDurationMs?: number; ttlMs?: number; onError?: (error: unknown, source: string) => void }

/** Finds a track for what a member wrote. Results are kept for ten minutes. */
export class SearchEngine {
  private readonly cache = new Map<string, { track: Track; expires: number }>(); private readonly running = new Map<string, Promise<Track | undefined>>(); private readonly limiter = new ConcurrencyLimiter(4, 50);
  constructor(private readonly options: SearchOptions) {}
  async find(text: string): Promise<Track | undefined> {
    const query = text.replace(/[\u0000-\u001F\u202A-\u202E\u2066-\u2069]/g, ' ').replace(/^<(https?:\S+)>$/, '$1').trim().slice(0, 300); if (!query) return undefined;
    const link = /^https?:\/\//i.test(query); const key = link ? query : normalize(query); const cached = this.cache.get(key); if (cached && cached.expires > Date.now()) return cached.track;
    // Two members who ask for the same song at once share one search.
    let task = this.running.get(key); if (!task) { task = this.limiter.run(() => (link ? this.link(query) : this.search(query))).finally(() => this.running.delete(key)); this.running.set(key, task); }
    const track = await task; if (track) { this.cache.delete(key); if (this.cache.size >= 500) this.cache.delete(this.cache.keys().next().value!); this.cache.set(key, { track, expires: Date.now() + (this.options.ttlMs ?? 600_000) }); } return track;
  }
  private playable(track: FoundTrack | undefined): track is FoundTrack { return track !== undefined && track.durationMs > 0 && track.durationMs <= (this.options.maxDurationMs ?? 3 * 3_600_000); }
  private strip({ score: _score, ...track }: FoundTrack): Track { return track; }
  private async link(url: string): Promise<Track | undefined> { const source = this.options.sources.find((entry) => entry.resolve && entry.accepts?.(url)); if (!source) throw new UserError('Links from this site are not allowed.'); const track = await source.resolve!(url); return this.playable(track) ? this.strip(track) : undefined; }
  /** Sources are asked in order. A good match ends the search, otherwise the best one wins. */
  private async search(query: string): Promise<Track | undefined> {
    let best: FoundTrack | undefined;
    for (const source of this.options.sources) { try { const found = (await source.search(query, 5)).find((track) => this.playable(track)); if (found && (!best || found.score > best.score)) best = found; if (best && best.score >= 0.85) break; } catch (error) { this.options.onError?.(error, source.name); } }
    return best && this.strip(best);
  }
}
