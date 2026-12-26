export type AiErrorCode = 'AUTH' | 'RATE_LIMIT' | 'INVALID_REQUEST' | 'NOT_FOUND' | 'OVERLOADED' | 'CONNECTION' | 'TIMEOUT' | 'CANCELLED' | 'REFUSED' | 'INCOMPLETE' | 'BAD_OUTPUT' | 'PROVIDER';
export class AiError extends Error { override readonly name = 'AiError'; constructor(readonly code: AiErrorCode, message: string, readonly details: { status?: number; retryAfterMs?: number; text?: string } = {}) { super(message); } get retryable(): boolean { return ['RATE_LIMIT', 'OVERLOADED', 'CONNECTION'].includes(this.code); } }
export interface AiMessage { role: 'user' | 'assistant'; content: string }
export interface AiRequest { system?: string; messages: readonly AiMessage[]; /** JSON Schema of the answer. */ output?: object | null; maxTokens?: number; model?: string; signal?: AbortSignal; timeoutMs?: number }
export interface Usage { inputTokens: number; outputTokens: number; cachedTokens: number }
export interface AiResult { text: string; /** The checked answer when `output` was set. */ data: unknown; stop: 'end' | 'length'; usage: Usage | null; model: string; provider: string; ms: number }
export type ProviderEvent = { type: 'text'; text: string } | { type: 'end'; stop: 'end' | 'length' | 'refused' | 'bad-output'; usage: Usage | null; model: string };
export interface ProviderCall { system: string; messages: readonly AiMessage[]; output: object | null; maxTokens: number; model: string; signal: AbortSignal }
/** Write one of these to add a provider. It must throw `AiError`. */
export interface Provider { readonly name: string; readonly model: string; /** True when the provider repeats failed requests itself. */ readonly retries?: boolean; stream(call: ProviderCall): AsyncIterable<ProviderEvent> }
