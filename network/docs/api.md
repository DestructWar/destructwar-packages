# API

Every function returns a plain object with `type` and `startedAt`. Wrong input throws a `NetworkError` with `code`: `INVALID_TARGET`, `LIMIT`, `NOT_FOUND`, `TIMEOUT` or `FAILED`.

| Function | Options and defaults |
| --- | --- |
| `measureLatency(host, options)` | `port` 443, `count` 10, `intervalMs` 1000 (at least 200), `timeoutMs` 3000, `family` 0, 4 or 6, `signal`, `onSample` |
| `monitorStability(host, options)` | `durationMs` required, `intervalMs` 5000 (at least 1000), `outageAfter` 2 lost attempts, `port`, `timeoutMs`, `signal`, `onSample`, `onOutage` |
| `diagnoseDns(name, options)` | `servers` (up to 5 addresses, default: the system), `records` A and AAAA, `timeoutMs` 3000 |
| `testHttp(url, options)` | `method` GET, `timeoutMs` 10,000 for each request, `maxRedirects` 5, `maxBytes` 1 MiB |
| `measureSpeed(url, options)` | `direction` download, `maxBytes` 25 MB, `maxMs` 10,000, `timeoutMs` 10,000 |
| `listInterfaces(options)` | `showAddresses` false |
| `toJson(report)`, `toCsv(report)` | |

## Samples

A sample is `open`, `refused`, `timeout` or `unreachable`. With `refused` nothing listens on the port, but the host answered, so the time counts. An aborted `signal` ends a measurement early and returns what was measured.

## Numbers

- `latency`: `min`, `mean`, `median`, `p95`, `max` and the standard deviation `deviation`, in milliseconds.
- `jitterMs`: mean difference between one answer and the next.
- `loss`: `percent`, with `low` and `high` as a 95% Wilson interval. Zero lost of ten still allows up to 27.8%.
- `megabitsPerSecond`: without the first second, in which a connection still speeds up. `null` below 100 kB.

`summarize`, `jitter` and `lossEstimate` are exported for your own numbers.

## Command

`ping`, `monitor`, `dns`, `http`, `speed` and `interfaces`. `--json` and `--csv` print data on the standard output and everything else on the error output. The exit code is 0, 1 for an error, and 2 when the host did not answer or the page failed.
