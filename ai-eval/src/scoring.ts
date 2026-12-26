import { isDeepStrictEqual } from 'node:util';
import { normalize, normalizeForSearch, words } from '@destructwar/arabic-nlp';
import { type CodeCheck, runCode } from './code.js';

export interface Score { /** From 0 to 1. */ score: number; detail?: string }
export type Scoring =
  | { type: 'exact'; /** `arabic` ignores spelling differences, diacritics, digits and punctuation. */ match?: 'strict' | 'trim' | 'arabic' }
  | { type: 'contains' } | { type: 'choice' } | { type: 'number'; tolerance?: number } | { type: 'words' }
  | { type: 'json'; /** Only these fields. */ fields?: readonly string[] } | { type: 'code'; name: string } | { type: 'custom'; name: string };
export type CustomScorer = (answer: string, expected: unknown, input: string) => Score | Promise<Score>;
export interface ScoringContext { input: string; allowCode: boolean; custom: Readonly<Record<string, CustomScorer>> }
/** Finds the JSON in an answer, also inside of ``` marks or text. */
export function extractJson(answer: string): unknown { for (const text of [answer, /```(?:json)?\s*([\s\S]*?)```/.exec(answer)?.[1], /[{[][\s\S]*[}\]]/.exec(answer)?.[0]]) if (text !== undefined) try { return JSON.parse(text) as unknown; } catch { /* The next form. */ } return undefined; }
const yes = (right: boolean, detail?: string): Score => ({ score: Number(right), ...(!right && detail && { detail }) }); const list = (expected: unknown): string[] => (Array.isArray(expected) ? expected : [expected]).map(String);

/** The expected answer may be a list where several are right. */
export async function scoreAnswer(answer: string, expected: unknown, scoring: Scoring, { input, allowCode, custom }: ScoringContext): Promise<Score> {
  switch (scoring.type) {
    case 'exact': { const form = { strict: (text: string) => text, trim: (text: string) => text.trim(), arabic: normalizeForSearch }[scoring.match ?? 'trim']; return yes(list(expected).some((right) => form(right) === form(answer))); }
    case 'contains': { const text = ` ${normalizeForSearch(answer)} `; return yes(list(expected).some((right) => text.includes(` ${normalizeForSearch(right)} `))); }
    case 'choice': { const plain = normalize(answer, { diacritics: true }).trim(); const found = /^[(["'*]*([A-Za-z\u0621-\u064A])[)\]."'*:،]*(?:\s|$)/u.exec(plain)?.[1] ?? /(?:answer|الجواب|الإجابة|الاجابة)\s*(?:is|هو|هي)?\s*[:：]?\s*[(["'*]*([A-Za-z\u0621-\u064A])(?![\p{L}])/iu.exec(plain)?.[1]; return yes(found !== undefined && list(expected).some((right) => normalizeForSearch(right) === normalizeForSearch(found)), found ? `Chose ${found}.` : 'No choice was found.'); }
    case 'number': { const numbers = normalize(answer, { digits: true, punctuation: true }).replace(/(\d),(?=\d{3}(?!\d))/g, '$1').match(/-?\d+(?:\.\d+)?/g); const last = numbers ? Number(numbers.at(-1)) : NaN; return yes(Number.isFinite(last) && Math.abs(last - Number(expected)) <= (scoring.tolerance ?? 1e-9), `Found ${last}.`); }
    case 'words': { const [left, right] = [answer, String(expected)].map((text) => words(normalizeForSearch(text))) as [string[], string[]]; const pool = [...right]; let shared = 0; for (const word of left) { const at = pool.indexOf(word); if (at >= 0) { pool.splice(at, 1); shared += 1; } } return { score: left.length + right.length ? Math.round(((2 * shared) / (left.length + right.length)) * 1000) / 1000 : 0 }; }
    case 'json': { const value = extractJson(answer); if (value === undefined) return { score: 0, detail: 'The answer is not JSON.' }; const fields = scoring.fields; if (!fields) return yes(isDeepStrictEqual(value, expected)); const read = (source: unknown, field: string) => (source as Record<string, unknown> | null)?.[field]; const wrong = fields.filter((field) => !isDeepStrictEqual(read(value, field), read(expected, field))); return { score: (fields.length - wrong.length) / fields.length, ...(wrong.length && { detail: `Wrong: ${wrong.join(', ')}` }) }; }
    case 'code': { if (!allowCode) throw new Error('Set allowCode to run code that a model wrote.'); const { passed, total, problem } = await runCode(answer, { name: scoring.name, checks: expected as CodeCheck[] }); return { score: Number(passed === total), detail: `${passed} of ${total} checks passed.${problem ? ` ${problem}` : ''}` }; }
    case 'custom': { const scorer = custom[scoring.name]; if (!scorer) throw new Error(`The scorer "${scoring.name}" does not exist.`); const result = await scorer(answer, expected, input); if (!(result.score >= 0 && result.score <= 1)) throw new Error('A score must be from 0 to 1.'); return result; }
  }
}
