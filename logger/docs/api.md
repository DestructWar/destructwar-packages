# API

## `createLogger(options)`

| Option | Default | Meaning |
| --- | --- | --- |
| `name` | none | Shown on every record |
| `level` | `info` | Lowest level recorded: `trace`, `debug`, `info`, `warn`, `error`, `fatal` |
| `transports` | console | Destinations |
| `redact` | built-in rules | Extra `keys` and `patterns` to hide |
| `context` | none | Data added to every record |
| `limits` | depth 6, 100 entries, 16,384 characters | Limits for logged data |
| `queueLimit` | 10,000 | Records held for each transport |
| `onTransportError` | note on stderr | Called with the error and the transport name |

## Logger

`trace`, `debug`, `info`, `warn`, `error` and `fatal` take a message and optional data. An `Error` passed as data is stored under `error`. Logging never throws.

`child({ name, context })` shares transports and level. `level` can be changed at any time. `isEnabled(level)` avoids expensive work. `flush()` waits for written records. `close()` flushes and closes. `stats()` returns queued, written, dropped and failed counts.

`withContext(data, task)` adds data to every record logged inside `task`.

## Transports

- `consoleTransport({ level, format, stream })`: `format` is `pretty`, `json` or a function.
- `fileTransport({ file, level, format, maxBytes, daily, maxFiles, maxAgeDays })`: defaults are 10 MiB, daily, 14 files. Only files named by this transport are deleted.
- `memoryTransport({ level, limit })`: keeps the newest records in `records`.

A custom transport is an object with a `name`, a `write(records)` function and an optional `close()`:

```js
import { createLogger } from '@destructwar/logger';

const seen = [];
const log = createLogger({ transports: [{ name: 'custom', level: 'error', write: async (records) => { seen.push(...records); } }] });
```
