import { createHash } from 'node:crypto';
import { normalizeForSearch } from '@destructwar/arabic-nlp';
import type { Scoring } from './scoring.js';

/** Who says that the expected answer is right. `model` means that nobody checked it. */
export type Reference = 'human' | 'computed' | 'published' | 'model';
export interface EvalCase { id: string; input: string; expected: unknown; reference: Reference; scoring?: Scoring; tags?: readonly string[] }
export interface Dataset { name: string; version: string; cases: readonly EvalCase[]; /** Changes with every change of the content. */ fingerprint: string }
export class EvalError extends Error { override readonly name = 'EvalError'; }
const stable = (value: unknown): string => (Array.isArray(value) ? `[${value.map(stable).join()}]` : value && typeof value === 'object' ? `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stable((value as Record<string, unknown>)[key])}`).join()}}` : JSON.stringify(value) ?? 'null');

/** Checks a dataset. Answers that came from a model are refused, unless you allow them. They then never count as proof of quality. */
export function defineDataset({ name, version, cases, allowModelReferences = false }: { name: string; version: string; cases: readonly EvalCase[]; allowModelReferences?: boolean }): Dataset {
  if (!name || !version) throw new EvalError('A dataset needs a name and a version.'); if (!cases.length) throw new EvalError('A dataset needs cases.'); const ids = new Set<string>(); const inputs = new Map<string, string>();
  for (const entry of cases) { const { id, input, expected, reference } = entry; if (typeof id !== 'string' || !id || typeof input !== 'string' || !input.trim()) throw new EvalError('Every case needs an id and an input.'); if (ids.has(id)) throw new EvalError(`The id "${id}" exists twice.`); ids.add(id); if (expected === undefined) throw new EvalError(`The case "${id}" has no expected answer.`); if (!['human', 'computed', 'published', 'model'].includes(reference)) throw new EvalError(`The case "${id}" must say where its answer comes from.`); if (reference === 'model' && !allowModelReferences) throw new EvalError(`The answer of "${id}" comes from a model. Let a person check it, or set allowModelReferences.`); const other = inputs.get(input.trim()); if (other) throw new EvalError(`The cases "${other}" and "${id}" ask the same.`); inputs.set(input.trim(), id); }
  return { name, version, cases, fingerprint: createHash('sha256').update(stable(cases)).digest('hex').slice(0, 16) };
}
/** One JSON object in each line. */
export const parseJsonl = (text: string): EvalCase[] => text.split('\n').flatMap((line, at) => { if (!line.trim()) return []; try { return [JSON.parse(line) as EvalCase]; } catch { throw new EvalError(`Line ${at + 1} is not JSON.`); } });

export interface Contamination { id: string; /** Which text contains the case. */ source: string; /** Share of its word groups found there, from 0 to 1. */ overlap: number; exact: boolean }
/** Finds cases whose input appears in other texts, such as prompts, examples or training data. A model that has seen a question is not tested by it. It cannot see what a model was trained on by others. */
export function findContamination(dataset: Dataset, texts: Readonly<Record<string, string>>, { threshold = 0.6, size = 5 }: { threshold?: number; size?: number } = {}): Contamination[] {
  const groups = (words: readonly string[], length: number) => { const set = new Set<string>(); for (let i = 0; i + length <= words.length; i += 1) set.add(words.slice(i, i + length).join(' ')); return set; }; const sources = Object.entries(texts).map(([source, text]) => { const plain = normalizeForSearch(text); return { source, plain: ` ${plain} `, words: plain.split(' '), cache: new Map<number, Set<string>>() }; }); const result: Contamination[] = [];
  for (const { id, input } of dataset.cases) { const plain = normalizeForSearch(input); if (!plain) continue; const words = plain.split(' '); const length = Math.min(size, words.length); const own = groups(words, length); for (const { source, plain: text, words: list, cache } of sources) { let found = cache.get(length); if (!found) cache.set(length, found = groups(list, length)); const overlap = Math.round(([...own].filter((group) => found.has(group)).length / own.size) * 1000) / 1000; const exact = text.includes(` ${plain} `); if (exact || overlap >= threshold) result.push({ id, source, overlap, exact }); } } return result;
}
