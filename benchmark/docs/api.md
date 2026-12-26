# API

## `new Suite(options)`

| Option | Default | Meaning |
| --- | --- | --- |
| `warmupMs` | 250 | Time before measuring, for each benchmark |
| `timeMs` | 750 | Measuring time for each benchmark |
| `minSamples` | 30 | Continue until there are this many |
| `maxMs` | 10,000 | Stop here, even with fewer samples |
| `memory` | true | Measure memory too |

### `add(name, run, options)`

`run` may return a promise. Options: `setup` (its result is given to `run`), `teardown`, and `amount: { value, unit }` for the throughput. With the unit `bytes`, the throughput is shown as kB or MB.

### `run({ signal, onProgress })`

Returns a `BenchmarkReport`. A benchmark that throws is listed in `failures`, and the others continue.

| Part of a result | Meaning |
| --- | --- |
| `samples` | Nanoseconds for one operation, in the order of measuring |
| `iterations` | Operations in one sample |
| `runs` | Median of each process |
| `time` | `median`, `low`, `high`, `mean`, `min`, `p95`, `max`, `deviation` |
| `opsPerSecond`, `throughput` | From the median |
| `memory` | `allocatedBytes` and `retainedBytes` for one operation |
| `notes` | What makes this result less reliable |

The report contains the Node.js version and the kind of system, but no name or model of the computer.

## `compareReports(before, after, { thresholdPercent: 5 })`

Returns `changes`, `regressions` and `notes`. The verdict `slower` or `faster` needs a change above the threshold, p < 0.01 in a Mann-Whitney U test, and every process on the same side. Otherwise it is `same` or `unclear`. `new` and `missing` exist on one side only.

## Other functions

`mergeReports(reports)` joins several processes. `readReport(file)` and `parseReport(text)` check a saved report. `printReport(terminal, report, comparison)` prints with `@destructwar/terminal`. `summarizeTimes`, `mannWhitney`, `formatTime`, `formatBytes` and `formatNumber` work on your own numbers.

## Command

`destructwar-benchmark <file>` with `--runs`, `--compare`, `--threshold`, `--save`, `--update` and `--json`. The exit code is 0, 1 for an error, and 2 when something became slower.
