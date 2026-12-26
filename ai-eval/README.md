# @destructwar/ai-eval

Tests AI models with your own questions, and says how sure the result is. Works with any model: you give a function that turns a question into an answer.

- Refuses answers that came from a model as proof, unless you allow them, and then says so
- Scoring for exact text, choices, numbers, JSON, Arabic text, program code and your own rules
- 95% ranges, and a fair comparison of two models on the same questions
- Finds questions that already appear in your prompts or training texts

## Install

```bash
npm install @destructwar/ai-eval
```

## Use

```js
import { compareEvaluations, defineDataset, evaluate } from '@destructwar/ai-eval';

const dataset = defineDataset({ name: 'capitals', version: '1', cases: [
  { id: 'sa', input: 'ما عاصمة السعودية؟ كلمة واحدة.', expected: 'الرياض', reference: 'human', tags: ['arabic'] },
] });
const model = async (input) => 'الرياض'; // ask your model here
const report = await evaluate(dataset, model, { name: 'my-model', scoring: { type: 'exact', match: 'arabic' } });
console.log(report.accuracy, report.notes);
console.log(compareEvaluations(report, report).verdict);
```

More: [API](docs/api.md).

## Known limitations

- It cannot know whether a model saw your questions in its training. It only checks texts you have.
- `code` scoring runs JavaScript only, and is not a sandbox. Read [SECURITY.md](SECURITY.md).
- There is no scoring by another model. Add one with `custom`, and check it against people first.

## License

[MIT](LICENSE)
