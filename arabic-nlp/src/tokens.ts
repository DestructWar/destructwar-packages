export type TokenKind = 'arabic' | 'word' | 'number' | 'link' | 'mention' | 'hashtag' | 'emoji' | 'punctuation';
/** `start` and `end` are places in the original text. */
export interface Token { text: string; kind: TokenKind; start: number; end: number }
const PATTERN = /(?<link>(?:https?:\/\/|www\.)[^\s<>"'«»،؛]*[^\s<>"'«»،؛.,!?؟)\]])|(?<mention>@[\p{L}\p{N}_]+)|(?<hashtag>#[\p{L}\p{M}\p{N}_]+)|(?<number>\p{Nd}+(?:[.,:/٫٬]\p{Nd}+)*%?٪?)|(?<arabic>[\u0610-\u061A\u0620-\u065F\u066E-\u06D3\u06D5-\u06DC\u06DF-\u06E8\u06EA-\u06EF\u06FA-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFC]+(?:\u200C[\u0620-\u06D3]+)*)|(?<word>[\p{L}\p{M}]+(?:['’-][\p{L}\p{M}]+)*)|(?<emoji>\p{Regional_Indicator}{2}|\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?(?:\u200D\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?)*)|(?<punctuation>[^\s\p{Cf}])/gu;
export function tokenize(text: string): Token[] { return [...text.matchAll(PATTERN)].map((match) => ({ text: match[0], kind: Object.entries(match.groups!).find(([, value]) => value !== undefined)![0] as TokenKind, start: match.index, end: match.index + match[0].length })); }
export const words = (text: string): string[] => tokenize(text).filter(({ kind }) => kind === 'arabic' || kind === 'word').map(({ text: word }) => word);
const SHORT = /(?:^|[\s(])(?:د|أ|م|ص|ت|هـ|ق|Dr|Mr|Mrs|e\.g|i\.e)\.$/u;
/** Splits at . ! ? ؟ … and line ends. Dots in numbers, links and short forms such as "د." do not end a sentence. */
export function sentences(text: string): string[] {
  const result: string[] = []; let start = 0; const take = (end: number) => { const part = text.slice(start, end).trim(); if (part) result.push(part); start = end; };
  for (const { 0: mark, index } of text.matchAll(/[.!?؟…]+["'»”)\]]*(?=\s|$)|\n+/gu)) { const end = index + mark.length; if (mark === '.' && SHORT.test(text.slice(Math.max(start, end - 8), end))) continue; take(end); } take(text.length); return result;
}
export interface CharacterReport { letters: number; arabicLetters: number; latinLetters: number; diacritics: number; digits: number; tatweel: number; invisible: number; presentationForms: number; /** Share of Arabic among all letters, from 0 to 1. */ arabicShare: number; direction: 'rtl' | 'ltr' | 'neutral'; frequency: Record<string, number> }
export function analyzeCharacters(text: string): CharacterReport {
  const count = (pattern: RegExp) => text.match(pattern)?.length ?? 0; const letters = count(/\p{L}/gu) - count(/ـ/gu); const arabicLetters = count(/(?=\p{L})(?!ـ)\p{Script=Arabic}/gu); const frequency: Record<string, number> = {}; for (const [letter] of text.matchAll(/[\u0621-\u063A\u0641-\u064A]/gu)) frequency[letter] = (frequency[letter] ?? 0) + 1; const first = /\p{L}/u.exec(text)?.[0];
  return { letters, arabicLetters, latinLetters: count(/\p{Script=Latin}/gu), diacritics: count(/[\u064B-\u065F\u0670]/gu), digits: count(/\p{Nd}/gu), tatweel: count(/ـ/gu), invisible: count(/[\u061C\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/gu), presentationForms: count(/[\uFB50-\uFDFF\uFE70-\uFEFC]/gu), arabicShare: letters ? Math.round((arabicLetters / letters) * 1000) / 1000 : 0, direction: !first ? 'neutral' : /[\p{Script=Arabic}\p{Script=Hebrew}]/u.test(first) ? 'rtl' : 'ltr', frequency };
}
