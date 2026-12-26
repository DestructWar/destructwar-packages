import { createHash } from 'node:crypto';
import { type Dataset, type EvalComparison, type EvalOptions, type EvalReport, compareEvaluations, evaluate } from '@destructwar/ai-eval';
import { type JsonSchema, checkSchema, describeOutput } from './schema.js';
import { PromptError, Template, type Values } from './template.js';

export interface PromptMessage { role: 'user' | 'assistant'; content: string }
/** Plain data for any provider. */
export interface RenderedPrompt { system: string; messages: PromptMessage[]; output: JsonSchema | null; /** Name, version and fingerprint, for logs and reports. */ source: string }
export interface PromptDefinition { name: string; /** Such as 1.2.0. */ version: string; system?: string; messages: readonly PromptMessage[]; output?: JsonSchema; parts?: Readonly<Record<string, string>>; note?: string }
export class Prompt {
  readonly fingerprint: string; readonly variables: readonly string[]; private readonly system: Template; private readonly messages: readonly { role: PromptMessage['role']; template: Template }[];
  constructor(readonly definition: PromptDefinition) {
    const { name, version, system = '', messages, output, parts = {} } = definition; if (!/^[a-z][\w-]*$/i.test(name)) throw new PromptError('A name has letters, digits, - and _.'); if (!/^\d+\.\d+\.\d+$/.test(version)) throw new PromptError('A version looks like 1.0.0.'); if (messages.at(-1)?.role !== 'user') throw new PromptError('The last message must come from the user.'); if (output) checkSchema(output);
    const partials = Object.fromEntries(Object.entries(parts).map(([part, source]) => [part, new Template(source)])); this.system = new Template(system, partials); this.messages = messages.map(({ role, content }) => ({ role, template: new Template(content, partials) })); this.variables = [...new Set([this.system, ...this.messages.map(({ template }) => template)].flatMap(({ variables }) => variables))].sort(); this.fingerprint = createHash('sha256').update(JSON.stringify([system, messages.map(({ role, content }) => [role, content]), output ?? null, Object.entries(parts).sort(([a], [b]) => (a < b ? -1 : 1))])).digest('hex').slice(0, 12);
  }
  /** `outputInText` also describes the schema in words, for models without support for schemas. */
  render(values: Values = {}, { outputInText = false }: { outputInText?: boolean } = {}): RenderedPrompt {
    const unknown = Object.keys(values).filter((name) => !this.variables.includes(name)); if (unknown.length) throw new PromptError(`Unknown variables: ${unknown.join(', ')}.`); const write = (template: Template) => template.render(Object.fromEntries(template.variables.filter((name) => Object.hasOwn(values, name)).map((name) => [name, values[name]]))); const { name, version, output } = this.definition; const system = write(this.system);
    return { system: output && outputInText ? [system, describeOutput(output)].filter(Boolean).join('\n\n') : system, messages: this.messages.map(({ role, template }) => ({ role, content: write(template) })), output: output ?? null, source: `${name}@${version}#${this.fingerprint}` };
  }
}
/** Keeps every version of your prompts. A published version cannot change. */
export class PromptLibrary {
  private readonly prompts = new Map<string, Prompt[]>();
  add(definition: PromptDefinition): Prompt { const prompt = new Prompt(structuredClone(definition)); const list = this.prompts.get(definition.name) ?? []; const same = list.find((entry) => entry.definition.version === definition.version); if (same) { if (same.fingerprint === prompt.fingerprint) return same; throw new PromptError(`${definition.name}@${definition.version} exists with other content. Use a new version.`); } list.push(prompt); list.sort((a, b) => a.definition.version.localeCompare(b.definition.version, 'en', { numeric: true })); this.prompts.set(definition.name, list); return prompt; }
  /** The newest version, or the one you name. */
  get(name: string, version?: string): Prompt { const list = this.prompts.get(name); const found = version ? list?.find(({ definition }) => definition.version === version) : list?.at(-1); if (!found) throw new PromptError(`The prompt ${name}${version ? `@${version}` : ''} does not exist.`); return found; }
  versions(name: string): string[] { return (this.prompts.get(name) ?? []).map(({ definition }) => definition.version); }
  toJSON(): PromptDefinition[] { return [...this.prompts.values()].flat().map(({ definition }) => definition); }
  static from(definitions: readonly PromptDefinition[]): PromptLibrary { const library = new PromptLibrary(); for (const definition of definitions) library.add(definition); return library; }
}

export type CountTokens = (text: string) => number;
/** A rough guess: letters outside of ASCII count more. Real counts depend on the model, so leave room or give the counter of your provider. */
export const roughTokens: CountTokens = (text) => { let ascii = 0; let other = 0; for (const letter of text) if (letter.charCodeAt(0) < 128) ascii += 1; else other += 1; return Math.ceil(ascii / 3.5 + other / 1.5); };
export interface BudgetPart { name: string; text: string; /** Parts with a low number leave first. Without a number a part always stays. */ priority?: number; /** Shorten from this side before it is left out. */ shorten?: 'start' | 'end' }
export interface BudgetResult { parts: { name: string; text: string; tokens: number }[]; tokens: number; removed: string[]; shortened: string[] }
/** Fits parts into a limit. What was removed or shortened is always listed. */
export function fitBudget(parts: readonly BudgetPart[], { limit, count = roughTokens }: { limit: number; count?: CountTokens }): BudgetResult {
  if (!(limit > 0)) throw new PromptError('The limit must be above 0.'); const kept = parts.map((part) => ({ ...part, tokens: count(part.text) })); const removed: string[] = []; const shortened: string[] = []; const total = () => kept.reduce((sum, { tokens }) => sum + tokens, 0); const order = kept.filter(({ priority }) => priority !== undefined).sort((a, b) => a.priority! - b.priority!);
  for (const part of order) { const over = total() - limit; if (over <= 0) break; const room = part.tokens - over; if (part.shorten && room > 0) { const letters = [...part.text]; const cut = (size: number) => (part.shorten === 'end' ? letters.slice(0, size) : letters.slice(letters.length - size)).join(''); let [low, high] = [0, letters.length]; while (low < high) { const middle = Math.ceil((low + high) / 2); if (count(cut(middle)) <= room) low = middle; else high = middle - 1; } if (low > 0) { part.text = cut(low); part.tokens = count(part.text); shortened.push(part.name); continue; } } removed.push(part.name); kept.splice(kept.indexOf(part), 1); }
  if (total() > limit) throw new PromptError(`The parts that must stay need ${total()} tokens, and the limit is ${limit}.`); return { parts: kept.map(({ name, text, tokens }) => ({ name, text, tokens })), tokens: total(), removed, shortened };
}
/** Measures two prompts with the same questions. The question goes into the variable `variable`. Only this shows whether a change helped. */
export async function comparePrompts(before: Prompt, after: Prompt, dataset: Dataset, ask: (prompt: RenderedPrompt, options: { signal: AbortSignal }) => Promise<string>, { variable = 'input', values = {}, ...options }: Omit<EvalOptions, 'name'> & { variable?: string; values?: Values } = {}): Promise<{ before: EvalReport; after: EvalReport; comparison: EvalComparison }> {
  const run = (prompt: Prompt) => evaluate(dataset, (input, { signal }) => ask(prompt.render({ ...values, [variable]: input }), { signal }), { ...options, name: `${prompt.definition.name}@${prompt.definition.version}` }); const first = await run(before); const second = await run(after); return { before: first, after: second, comparison: compareEvaluations(first, second) };
}
