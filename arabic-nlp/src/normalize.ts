export interface NormalizeOptions {
  /** Removes tashkeel. */ diacritics?: boolean; /** Removes ـ. */ tatweel?: boolean; /** أ إ آ ٱ become ا. */ alef?: boolean; /** ى becomes ي. */ yaa?: boolean; /** ة becomes ه. */ taaMarbuta?: boolean; /** ؤ becomes و and ئ becomes ي. */ hamza?: boolean;
  /** Arabic and Persian digits become 0-9. */ digits?: boolean; /** ؟ ، ؛ become ? , ; */ punctuation?: boolean; /** Persian ک and ی, which look the same, become ك and ي. */ similar?: boolean; /** Three or more equal letters become one: حلوووو becomes حلو. */ repeats?: boolean; /** Removes characters nobody sees, such as direction marks. */ invisible?: boolean;
}
type Rule = readonly [keyof NormalizeOptions, RegExp, string | ((match: string) => string)];
export const DIACRITICS = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06DC\u06DF-\u06E8\u06EA-\u06ED]/gu;
const map = (pairs: Record<string, string>) => (match: string) => pairs[match] ?? match;
const RULES: readonly Rule[] = [
  ['invisible', /[\u00AD\u061C\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/gu, ''], ['diacritics', DIACRITICS, ''], ['tatweel', /\u0640/gu, ''], ['similar', /[کیھہے]/gu, map({ ک: 'ك', ی: 'ي', ھ: 'ه', ہ: 'ه', ے: 'ي' })],
  ['alef', /[أإآٱ]/gu, 'ا'], ['hamza', /[ؤئ]/gu, map({ ؤ: 'و', ئ: 'ي' })], ['yaa', /ى/gu, 'ي'], ['taaMarbuta', /ة/gu, 'ه'], ['digits', /[٠-٩۰-۹]/gu, (digit) => String(digit.charCodeAt(0) & 15)], ['punctuation', /[؟،؛٪٫٬]/gu, map({ '؟': '?', '،': ',', '؛': ';', '٪': '%', '٫': '.', '٬': ',' })], ['repeats', /([\u0621-\u064A])\1{2,}/gu, (match) => match[0]!],
];
/** Letters in old presentation forms (ﻣﺮﺣﺒﺎ, ﷲ) always become normal letters. */
const compose = (text: string) => text.replace(/[\uFB50-\uFDFF\uFE70-\uFEFC]+/gu, (part) => part.normalize('NFKC')).normalize('NFC');
const SAFE: NormalizeOptions = { tatweel: true, similar: true, invisible: true };
export const SEARCH: NormalizeOptions = { diacritics: true, tatweel: true, alef: true, yaa: true, taaMarbuta: true, hamza: true, digits: true, punctuation: true, similar: true, repeats: true, invisible: true };
/** Without options, only changes that a reader does not see: old letter forms, tatweel, invisible characters and look-alike letters. */
export function normalize(text: string, options: NormalizeOptions = {}): string { const chosen = { ...SAFE, ...options }; let result = compose(text); for (const [name, pattern, replacement] of RULES) if (chosen[name]) result = result.replace(pattern, replacement as string); return result; }
/** For comparing and searching. Different spellings become equal, so do not show the result to people. */
export const normalizeForSearch = (text: string): string => normalize(text, SEARCH).toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
export const removeDiacritics = (text: string): string => text.normalize('NFC').replace(DIACRITICS, '');
