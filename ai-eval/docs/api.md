# API

`defineDataset({ name, version, cases, allowModelReferences })` checks the cases and adds a `fingerprint`. A case has `id`, `input`, `expected`, `reference` (`human`, `computed`, `published` or `model`), and optionally `scoring` and `tags`. `parseJsonl(text)` reads one case from each line.

`evaluate(dataset, model, options)` returns a report. The model gets `(input, { signal, id, attempt })` and never the expected answer.

| Option | Default | Meaning |
| --- | --- | --- |
| `name` | required | Name of the model in the report |
| `scoring` | `exact` | For cases without their own |
| `attempts` | 1 | Ask each question several times |
| `passScore` | 1 | A case is right from this mean score |
| `concurrency`, `timeoutMs` | 4, 120,000 | |
| `allowCode` | false | Needed for `code` scoring |
| `custom`, `signal`, `onResult` | | |

| Scoring | Right when |
| --- | --- |
| `exact` | The text is equal. `match`: `strict`, `trim` or `arabic` |
| `contains` | The words appear |
| `choice` | The chosen letter is right |
| `number` | The last number is within `tolerance` |
| `words` | Share of equal words |
| `json` | Equal JSON, or the share of equal `fields` |
| `code` | The function `name` passes all `{ args, expected }` checks |
| `custom` | Your function in `custom` returns `{ score }` |

`compareEvaluations(before, after)` uses McNemar's exact test and returns `better`, `worse` or `unclear`. `findContamination(dataset, { name: text })` lists questions found in other texts. `rateOf`, `mcnemar`, `scoreAnswer`, `extractJson` and `runCode` can be used alone.
