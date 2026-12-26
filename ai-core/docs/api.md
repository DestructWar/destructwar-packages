# API

`new AI({ provider, maxTokens, timeoutMs, retries, retryDelayMs, onUsage })`. Defaults: 16,000 tokens, 10 minutes, 2 repetitions.

- `generate(request)` returns the whole answer.
- `stream(request)` gives the text in pieces, and then `result()`.
- `usage` counts everything this object used.

A request has `messages`, and optionally `system`, `output` (JSON Schema), `model`, `maxTokens`, `timeoutMs` and `signal`. The result has `text`, `data`, `stop` (`end` or `length`), `usage`, `model`, `provider` and `ms`. A prompt from `@destructwar/prompt-engine` can be used as a request.

## Providers

- `anthropic({ client, model, effort, fallbacks })`
- `compatible({ baseUrl, model, name, apiKey, allowInsecure, fetch })`
- Your own: an object with `name`, `model` and `stream(call)`, which yields `{ type: 'text', text }` and one `{ type: 'end', stop, usage, model }`.

## Errors

`AiError` has a `code`: `AUTH`, `RATE_LIMIT`, `INVALID_REQUEST`, `NOT_FOUND`, `OVERLOADED`, `CONNECTION`, `TIMEOUT`, `CANCELLED`, `REFUSED`, `INCOMPLETE`, `BAD_OUTPUT` or `PROVIDER`. `retryable` says whether trying again can help. Text that already arrived is in `details.text`. Requests are repeated only before the first text.
