import Anthropic from '@anthropic-ai/sdk';
import { AiError, type Provider, type ProviderCall, type ProviderEvent } from './types.js';

export interface AnthropicOptions { /** Your own client. Without it, the SDK finds credentials in the environment. */ client?: Anthropic; model?: string; effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max'; /** Lets another Claude model answer when the first one declines. On by default for models that support it. Turn it off on cloud platforms. */ fallbacks?: boolean }
const FALLBACK = /^claude-(?:fable-5-[12]|opus-5(?:-[56])?|sonnet-5-[56])$/;
/** Claude through the official SDK, which also repeats failed requests. */
export function anthropic({ client = new Anthropic(), model: standard = 'claude-opus-5-6', effort, fallbacks = true }: AnthropicOptions = {}): Provider {
  return { name: 'anthropic', model: standard, retries: true, async *stream({ system, messages, output, maxTokens, model, signal }: ProviderCall): AsyncGenerator<ProviderEvent> {
    try {
      const config = { ...(effort && { effort }), ...(output && { format: { type: 'json_schema' as const, schema: output as Record<string, unknown> } }) }; const params = { model, max_tokens: maxTokens, messages: messages.map(({ role, content }) => ({ role, content })), ...(system && { system }), ...(Object.keys(config).length && { output_config: config }) };
      const stream = fallbacks && FALLBACK.test(model) ? client.beta.messages.stream({ ...params, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' }, { signal }) : client.messages.stream(params, { signal });
      for await (const event of stream) if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') yield { type: 'text', text: event.delta.text };
      const { stop_reason: reason, usage, model: answered } = await stream.finalMessage(); const cached = usage.cache_read_input_tokens ?? 0; yield { type: 'end', stop: reason === 'refusal' ? 'refused' : (reason as string) === 'schema_enforcement_failed' ? 'bad-output' : reason === 'max_tokens' || (reason as string) === 'model_context_window_exceeded' ? 'length' : 'end', usage: { inputTokens: usage.input_tokens + cached + (usage.cache_creation_input_tokens ?? 0), outputTokens: usage.output_tokens, cachedTokens: cached }, model: answered };
    } catch (error) { throw convert(error); }
  } };
}
function convert(error: unknown): Error {
  if (error instanceof AiError) return error; if (error instanceof Anthropic.APIUserAbortError) return new AiError('CANCELLED', 'The request was cancelled.'); if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) return new AiError('AUTH', 'Claude refused the credentials.', { status: error.status }); if (error instanceof Anthropic.NotFoundError) return new AiError('NOT_FOUND', 'This model does not exist or is not available to you.', { status: 404 }); if (error instanceof Anthropic.RateLimitError) return new AiError('RATE_LIMIT', 'Too many requests to Claude.', { status: 429 }); if (error instanceof Anthropic.BadRequestError) return new AiError('INVALID_REQUEST', `Claude refused the request: ${error.message}`, { status: 400 }); if (error instanceof Anthropic.APIConnectionError) return new AiError('CONNECTION', 'Claude could not be reached.');
  if (error instanceof Anthropic.APIError) { const type = (error as { type?: unknown }).type; const status = error.status as number | undefined; return new AiError(type === 'overloaded_error' || status === 529 ? 'OVERLOADED' : 'PROVIDER', 'Claude had an error.', { ...(status && { status }) }); } return new AiError('PROVIDER', error instanceof Error ? error.message : String(error));
}
