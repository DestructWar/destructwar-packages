/** Where the audio of a track is. Only this package creates these, never a member. */
export type TrackSource = { type: 'library'; path: string } | { type: 'archive'; item: string; file: string } | { type: 'ytdlp'; page: string };
export interface Track { id: string; title: string; artist: string | null; /** Page for people. */ url: string | null; durationMs: number; source: TrackSource }
export interface FoundTrack extends Track { /** 0 to 1: how well it fits the search. */ score: number }
export interface QueuedTrack extends Track { requestedBy: string }

/** One form for letters people write in several ways, without marks and punctuation. */
export function normalize(text: string): string {
  return text.normalize('NFKD').toLocaleLowerCase('en').replace(/[\u064B-\u065F\u0670\u0640\u0300-\u036F]/g, '').replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}
/** 0 to 1: how much of the query is in the text. Whole words count more than parts. */
export function matchScore(query: string, text: string): number {
  const words = normalize(query).split(' ').filter(Boolean); if (!words.length) return 0; const target = normalize(text); const parts = new Set(target.split(' '));
  return words.reduce((sum, word) => sum + (parts.has(word) ? 1 : word.length > 2 && target.includes(word) ? 0.6 : 0), 0) / words.length;
}
export function formatTime(ms: number): string { const total = Math.max(0, Math.round(ms / 1000)); const two = (value: number) => String(value).padStart(2, '0'); const hours = Math.floor(total / 3600); return `${hours ? `${hours}:` : ''}${two(Math.floor(total / 60) % 60)}:${two(total % 60)}`; }
