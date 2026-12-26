# API

## Templates

`new Template(source, parts)` with `variables` and `render(values)`.

| Tag | Meaning |
| --- | --- |
| `{{name}}`, `{{user.name}}` | Inserts a value. Objects become JSON, `null` becomes nothing |
| `{{name \| data}}` | Inserts text from outside between marks |
| `{{#if x}}…{{/if}}`, `{{#unless x}}…{{/unless}}` | Shows a part. An empty list counts as no |
| `{{#each list}}…{{/each}}` | Repeats, with `item` and `index` from 1 |
| `{{> part}}` | Inserts another template |

## Prompts

- `new Prompt({ name, version, system, messages, output, parts, note })`, with `variables`, `fingerprint` and `render(values, { outputInText })`.
- `PromptLibrary`: `add`, `get(name, version)`, `versions(name)`, `toJSON()` and `PromptLibrary.from(list)`.

## Output

`parseOutput(answer, schema)` returns `{ ok, value }` or `{ ok, problems }`. `validateValue`, `checkSchema` and `describeOutput` are its parts. Supported: `type`, `properties`, `required`, `additionalProperties`, `items`, `enum`, and limits for numbers, lengths and entries. Anything else is refused.

## Budget

`fitBudget(parts, { limit, count })`. A part has `name`, `text`, `priority` (low leaves first, none always stays) and `shorten` (`start` or `end`). The result lists `removed` and `shortened`.

## Measuring

`comparePrompts(before, after, dataset, ask, options)` uses `@destructwar/ai-eval` and returns both reports and the comparison.
