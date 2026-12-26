# @destructwar/ai-core

One interface for AI models: Claude, and local or other servers with the `/chat/completions` interface, such as Ollama, LM Studio, llama.cpp and vLLM.

- Streaming, time limits and cancelling
- Structured answers, checked against your schema
- The same errors for every provider
- Counts what you used
- Sends nothing anywhere until you name a provider

## Install

```bash
npm install @destructwar/ai-core
```

## Use

```js
import { AI, anthropic, compatible } from '@destructwar/ai-core';

const local = new AI({ provider: compatible({ baseUrl: 'http://127.0.0.1:11434/v1', model: 'your-model' }) });
const claude = () => new AI({ provider: anthropic({ model: 'claude-opus-5-6' }) });

async function answer(ai, question) {
  const stream = ai.stream({ messages: [{ role: 'user', content: question }] });
  for await (const text of stream) process.stdout.write(text);
  return (await stream.result()).usage;
}
```

For Claude, the official SDK finds your credentials: `ant auth login`, or `ANTHROPIC_API_KEY` ([more](https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart)). Requests cost money. Claude Opus 5.6 needs 30-day data retention. When a Claude model declines, another Claude model may answer. `fallbacks: false` turns this off, and cloud platforms need that.

More: [API](docs/api.md).

## Known limitations

- Text only: no images, tools or agents. Use the SDK of the provider for those.
- Tested with local servers that speak the formats of the providers, not with real accounts or models.
- Not every local server supports schemas. The answer is checked in any case.

## License

[MIT](LICENSE)
