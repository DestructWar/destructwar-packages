# API

## `new Terminal(options)`

`input`, `output`, `env`, `theme` and `capabilities` are optional. `capabilities` overrides what was detected: `{ interactive, color, unicode }`.

## Output

| Method | Shows |
| --- | --- |
| `print(text)`, `heading(text)` | Text |
| `info`, `success`, `warn`, `error` | A line with a symbol, and with a word when there are no colors |
| `fields([[label, value]])` | Labels and values. `undefined` is left out. |
| `table(rows, columns)` | A column is a key or `{ key, label, align, tone }`. Wide columns shrink to fit. |

## Work that takes time

- `spinner(text)`: `update`, `succeed`, `warn`, `fail`, `stop`
- `progress({ total, label, unit })`: `advance(by)`, `set(value)`, `finish`, `fail`
- `live(render, { intervalMs })`: `refresh`, `stop`

Several can run together, and other output appears above them. In plain output, progress writes a line at each quarter and `live` writes its last state.

```js
import { Terminal } from '@destructwar/terminal';

const terminal = new Terminal();
const view = terminal.live(() => terminal.fieldLines([['Memory', `${Math.round(process.memoryUsage().rss / 1048576)} MB`]]));
setTimeout(() => view.stop(), 3000);
```

`fieldLines` and `tableLines` return lines for a live view.

## Questions

| Method | Result |
| --- | --- |
| `ask({ label, hint, default, secret, validate })` | Text. `validate` returns what is wrong. |
| `confirm(label, { default })` | `true` or `false` |
| `select(label, options, { default })` | One value |
| `multiselect(label, options, { default })` | A list of values |
| `wizard(steps)` | An object with all answers. `when(answers)` skips a question. |

An option is `{ label, value, hint, disabled }`. Without a terminal, questions read one line each, and choices are numbers.

Ctrl+C and Escape reject with a `PromptError` with code `CANCELLED`. Input that ends early has code `CLOSED`.

Call `close()` after the last question, so the program can end.

## Theme

`theme` changes `background`, `text`, `muted`, `accent`, `success`, `warning` and `error`, each a color such as `#ffffff`. `background: undefined` keeps the background of the terminal.

## Text

`width(text)`, `truncate(text, columns)`, `pad(text, columns, align)`, `stripAnsi(text)` and `clean(text)`. `clean` removes everything that could control a terminal.

## Variables

`NO_COLOR` turns colors off. `FORCE_COLOR` with 0 to 3 sets the color depth. `CI` and `TERM=dumb` turn redrawing off.
