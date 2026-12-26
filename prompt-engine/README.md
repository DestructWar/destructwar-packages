# @destructwar/prompt-engine

Prompts as checked, versioned templates, for any AI provider.

- A missing or unknown variable is an error, not a silent hole
- Published versions cannot change, and every prompt has a fingerprint for your logs
- Output schemas, with a check of the answer
- Token budgets that tell you what was left out
- Compares two prompts by measuring them

## Install

```bash
npm install @destructwar/prompt-engine
```

## Use

```js
import { PromptLibrary, parseOutput } from '@destructwar/prompt-engine';

const library = new PromptLibrary();
library.add({
  name: 'summary', version: '1.0.0', system: 'You write short summaries in {{language}}.',
  messages: [{ role: 'user', content: 'Summarize this message:\n{{message | data}}' }],
  output: { type: 'object', required: ['text'], properties: { text: { type: 'string', maxLength: 200 } } },
});
const prompt = library.get('summary').render({ language: 'Arabic', message: 'Text from a user' });
// Send prompt.system, prompt.messages and prompt.output to your provider, then:
const result = parseOutput('{"text":"..."}', prompt.output);
```

More: [API](docs/api.md).

## Known limitations

- `| data` marks text from outside, which makes injected instructions less likely to work, not impossible. Never give a model rights that a stranger's text must not have.
- `roughTokens` is a guess. Give `count` a real counter when it matters.
- The package never says that a prompt is better. `comparePrompts` measures it with your questions.

## License

[MIT](LICENSE)
