# API

## Normalization

`normalize(text, options)` changes only what a reader does not see: old letter forms, tatweel, invisible characters and look-alike Persian letters. Each of these can be turned off, and more can be turned on:

| Option | Default | Effect |
| --- | --- | --- |
| `tatweel`, `similar`, `invisible` | on | See above |
| `diacritics` | off | Removes tashkeel |
| `alef`, `yaa`, `taaMarbuta`, `hamza` | off | أ to ا, ى to ي, ة to ه, ؤ and ئ to و and ي |
| `digits`, `punctuation` | off | ١ to 1, ؟ to ? |
| `repeats` | off | Three or more equal letters become one |

`normalizeForSearch(text)` turns on everything, removes punctuation and makes Latin letters small. `removeDiacritics(text)` removes only tashkeel.

## Parts of a text

- `tokenize(text)` returns `{ text, kind, start, end }`. The kinds are `arabic`, `word`, `number`, `link`, `mention`, `hashtag`, `emoji` and `punctuation`.
- `words(text)` returns the words only.
- `sentences(text)` returns sentences.
- `analyzeCharacters(text)` counts letters, digits, diacritics and invisible characters, and gives the direction.

## Comparing

- `similarity(a, b, { by })` returns 0 to 1. `by` is `letters`, `words` or `trigrams`.
- `editDistance(a, b, limit)` counts changed letters.
- `findText(text, query)` returns places in the original text.

## Dialect

`estimateDialect(text)` returns `dialect` (`standard`, `gulf`, `egyptian`, `levantine`, `maghrebi`, `iraqi` or `unknown`), `confidence` (`none`, `low` or `medium`), `scores` and `evidence`. The confidence is not a probability.

`DIALECT_CASES` and `SAUDI_CASES` are the test sentences.
