import { normalizeForSearch } from './normalize.js';
import { tokenize } from './tokens.js';

/** Fewest letters to insert, delete or change. Stops above `limit` and returns `limit + 1`. */
export function editDistance(a: string, b: string, limit = Infinity): number {
  const [left, right] = [[...a], [...b]]; if (Math.abs(left.length - right.length) > limit) return limit + 1; let row = Array.from({ length: right.length + 1 }, (_, i) => i);
  for (let i = 1; i <= left.length; i += 1) { const next = [i]; let best = i; for (let j = 1; j <= right.length; j += 1) { const value = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + Number(left[i - 1] !== right[j - 1])); next.push(value); best = Math.min(best, value); } if (best > limit) return limit + 1; row = next; } return row.at(-1)!;
}
const grams = (text: string) => { const counts = new Map<string, number>(); const padded = [...`  ${text} `]; for (let i = 0; i < padded.length - 2; i += 1) { const gram = padded.slice(i, i + 3).join(''); counts.set(gram, (counts.get(gram) ?? 0) + 1); } return counts; };
/** From 0 to 1, after both texts are normalized. `letters` suits names and typing errors, `words` suits sentences in another order. */
export function similarity(a: string, b: string, { by = 'letters' }: { by?: 'letters' | 'words' | 'trigrams' } = {}): number {
  const [left, right] = [normalizeForSearch(a), normalizeForSearch(b)]; if (left === right) return 1; if (!left || !right) return 0; let value: number;
  if (by === 'letters') value = 1 - editDistance(left, right) / Math.max([...left].length, [...right].length); else if (by === 'words') { const [x, y] = [new Set(left.split(' ')), new Set(right.split(' '))]; const shared = [...x].filter((word) => y.has(word)).length; value = shared / (x.size + y.size - shared); } else { const [x, y] = [grams(left), grams(right)]; let shared = 0; for (const [gram, count] of x) shared += Math.min(count, y.get(gram) ?? 0); const sum = (map: Map<string, number>) => [...map.values()].reduce((total, count) => total + count, 0); value = (2 * shared) / (sum(x) + sum(y)); } return Math.round(value * 1000) / 1000;
}
/** Finds words whatever their spelling. `start` and `end` are places in the original text, for highlighting. */
export function findText(text: string, query: string): { start: number; end: number }[] {
  const tokens = tokenize(text).filter(({ kind }) => kind !== 'punctuation' && kind !== 'emoji').map((token) => ({ ...token, plain: normalizeForSearch(token.text) })).filter(({ plain }) => plain); const wanted = normalizeForSearch(query).split(' ').filter(Boolean); if (!wanted.length) return []; const result: { start: number; end: number }[] = [];
  const same = (plain: string, word: string) => plain === word || (plain.endsWith(word) && /^(?:و|ف)?(?:ال|بال|كال|لل|ب|ل)?$/u.test(plain.slice(0, plain.length - word.length)) && [...word].length >= 3);
  for (let i = 0; i + wanted.length <= tokens.length; i += 1) if (wanted.every((word, at) => same(tokens[i + at]!.plain, word))) { result.push({ start: tokens[i]!.start, end: tokens[i + wanted.length - 1]!.end }); i += wanted.length - 1; } return result;
}
