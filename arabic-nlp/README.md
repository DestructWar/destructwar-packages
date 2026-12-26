# @destructwar/arabic-nlp

Tools for Arabic text in JavaScript. No dependencies.

- Normalization for reading, and a stronger one for searching
- Diacritics, tatweel, old letter forms, Arabic and Persian digits, invisible characters
- Words, numbers, links, emoji and sentences, with their place in the text
- Similarity, and search that ignores spelling differences
- An estimate of the dialect that shows its evidence and can say "unknown"

## Install

```bash
npm install @destructwar/arabic-nlp
```

## Use

```js
import { estimateDialect, findText, normalizeForSearch, sentences, similarity, tokenize } from '@destructwar/arabic-nlp';

normalizeForSearch('إلى المَدرسةِ');            // 'الي المدرسه'
similarity('أحمد', 'احمد');                      // 1
findText('ذهبتُ إلى المَدرسةِ', 'مدرسة');         // [{ start, end }] in the original text
sentences('زرت د. سالم. كيف حالك؟');             // two sentences
tokenize('السعر ١٢٫٥ ريال');                     // words and numbers
estimateDialect('وش تسوي اليوم؟');               // { dialect, confidence, scores, evidence }
```

All functions: [API](docs/api.md).

## How good is the dialect estimate?

Measured with `npm test` on 80 test sentences that are not in the word lists:

| | Sentences | Answered | Right, of the answered |
| --- | --- | --- | --- |
| All six groups | 80 | 58 | 57 |
| Saudi sentences | 30 | 17 | 16 |

Read these numbers with care. The sentences are short and typical, one author wrote both them and the word lists, and no linguist reviewed them. Real messages are mixed and harder, so expect less. The estimate separates broad groups only: it does not tell Najdi from Hijazi, or Saudi from Kuwaiti. Never use it to decide something about a person.

## Known limitations

- No stemming, grammar or word meaning.
- `findText` accepts prefixes such as و and ال, but not other forms of a word.

## License

[MIT](LICENSE)
