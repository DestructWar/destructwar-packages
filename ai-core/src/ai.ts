import { setTimeout as sleep } from 'node:timers/promises';
import { type JsonSchema, parseOutput } from '@destructwar/prompt-engine';
import { AiError, type AiRequest, type AiResult, type Provider, type ProviderCall, type Usage } from './types.js';

export interface AiOptions { provider: Provider; maxTokens?: number; /** For one whole request, with its repetitions. */ timeoutMs?: number; /** Only before the first text arrived. Providers with their own repetitions ignore it. */ retries?: number; retryDelayMs?: number; onUsage?: (entry: { provider: string; model: string; usage: Usage; ms: number }) => void }
/** One answer that arrives in pieces: loop over it for the text, or wait for `result`. */
export interface AiStream extends AsyncIterable<string> { result(): Promise<AiResult> }
export class AI {
  /** Everything this object used so far. */ readonly usage: Usage & { requests: number } = { requests: 0, inputTokens: 0, outputTokens: 0, cachedTokens: 0 }; private readonly options: Required<Omit<AiOptions, 'onUsage'>> & Pick<AiOptions, 'onUsage'>;
  constructor(options: AiOptions) { this.options = { maxTokens: 16_000, timeoutMs: 600_000, retries: 2, retryDelayMs: 500, ...options }; }
  generate(request: AiRequest): Promise<AiResult> { return this.stream(request).result(); }
  stream(request: AiRequest): AiStream {
    let result: AiResult | undefined; let started = false; const run = (): AsyncGenerator<string> => { if (started) throw new AiError('INVALID_REQUEST', 'This answer was read already.'); started = true; return this.run(request, (value) => { result = value; }); }; let iterator: AsyncGenerator<string> | undefined;
    return { [Symbol.asyncIterator]: () => (iterator = run()), result: async () => { if (!started) iterator = run(); if (!result) for await (const _ of iterator!) void _; if (!result) throw new AiError('CANCELLED', 'The answer was not read to its end.'); return result; } };
  }
  private async *run({ system = '', messages, output = null, model, maxTokens = this.options.maxTokens, timeoutMs = this.options.timeoutMs, signal }: AiRequest, done: (result: AiResult) => void): AsyncGenerator<string> {
    const { provider, retries, retryDelayMs, onUsage } = this.options; if (messages.at(-1)?.role !== 'user') throw new AiError('INVALID_REQUEST', 'The last message must come from the user.'); if (!Number.isInteger(maxTokens) || maxTokens < 1) throw new AiError('INVALID_REQUEST', 'maxTokens must be a whole number above 0.');
    const limit = AbortSignal.timeout(timeoutMs); const both = signal ? AbortSignal.any([signal, limit]) : limit; const start = performance.now(); const call: ProviderCall = { system, messages, output, maxTokens, model: model ?? provider.model, signal: both }; let text = '';
    for (let attempt = 0; ; attempt += 1) try {
      both.throwIfAborted(); let ended = false; for await (const event of provider.stream(call)) {
        both.throwIfAborted(); if (event.type === 'text') { text += event.text; yield event.text; continue; } ended = true; const { usage, stop, model: answered } = event; const ms = Math.round(performance.now() - start); this.usage.requests += 1; if (usage) { this.usage.inputTokens += usage.inputTokens; this.usage.outputTokens += usage.outputTokens; this.usage.cachedTokens += usage.cachedTokens; onUsage?.({ provider: provider.name, model: answered, usage, ms }); }
        if (stop === 'refused') throw new AiError('REFUSED', 'The model declined to answer.', { text }); if (stop === 'bad-output') throw new AiError('BAD_OUTPUT', 'The answer does not fit the schema.', { text }); let data: unknown = null; if (output) { if (stop === 'length') throw new AiError('INCOMPLETE', 'The answer was cut off. Raise maxTokens.', { text }); const parsed = parseOutput(text, output as JsonSchema); if (!parsed.ok) throw new AiError('BAD_OUTPUT', `The answer does not fit the schema. ${parsed.problems[0]}`, { text }); data = parsed.value; } done({ text, data, stop, usage, model: answered, provider: provider.name, ms });
      } if (!ended) throw new AiError('CONNECTION', 'The answer had no end.'); return;
    } catch (error) {
      if (signal?.aborted) throw new AiError('CANCELLED', 'The request was cancelled.', { text }); if (limit.aborted) throw new AiError('TIMEOUT', `There was no complete answer in ${timeoutMs} ms.`, { text }); const known = error instanceof AiError ? error : new AiError('PROVIDER', error instanceof Error ? error.message : String(error));
      // After the first text a repetition would show it twice.
      if (!known.retryable || provider.retries || text || attempt >= retries) throw known; await sleep(known.details.retryAfterMs ?? retryDelayMs * 2 ** attempt * (0.75 + Math.random() / 2), undefined, { signal: both }).catch(() => undefined);
    }
  }
}
