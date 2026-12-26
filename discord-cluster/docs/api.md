# API

## `new Cluster(options)`

| Option | Default | Meaning |
| --- | --- | --- |
| `workers` | required | See below |
| `restart` | on failure, up to 5 crashes in 10 minutes | `{ mode, maxCrashes, windowMs, baseDelayMs, maxDelayMs }`. The pause doubles with every crash. |
| `heartbeatMs`, `missedHeartbeats` | 5000, 3 | A worker that misses this many reports is replaced |
| `startTimeoutMs`, `stopTimeoutMs` | 60000, 10000 | Then the process is ended |
| `startGapMs` | 1000 | Pause between two starts |
| `queueLimit` | 1000 | Waiting tasks |
| `budgets` | none | `{ name: { limit, windowMs } }` for the whole cluster |
| `invalidRequestLimit` | 5000 | Tasks pause when Discord refused this many requests in 10 minutes. Discord blocks an address at 10,000. |

A worker is `{ name, file, token, config, concurrency, maxMemoryMb, env, restart }`. `concurrency` is 10 by default.

| Member | Meaning |
| --- | --- |
| `start()`, `stop()` | All workers. `start` resolves when each one is online or has failed. |
| `restart(name)`, `stopWorker(name)` | One worker |
| `run(task, data, options)` | Gives work to a worker and resolves with its answer |
| `send(name, data)`, `broadcast(data)` | Messages without an answer |
| `list()` | Status, crashes, running tasks and health of each worker |

Events: `status`, `health`, `message`, `problem` and `paused`.

## Tasks

| Option | Meaning |
| --- | --- |
| `worker` | Only this one |
| `key` | Same key, same worker while it is online |
| `budget`, `budgetKey` | Counts against a budget, separately for each key |
| `timeoutMs`, `signal` | 30 seconds by default. The worker's signal ends too. |
| `retry` | Repeat on another worker when the first one ends. Only for tasks that may happen twice. |

A `TaskError` has a `code`: `UNKNOWN_WORKER`, `NO_WORKER`, `QUEUE_FULL`, `TIMEOUT`, `ABORTED`, `WORKER_LOST`, `BUDGET`, `PAUSED`, `CLOSED` or `FAILED`. `BUDGET` and `PAUSED` have `retryAfterMs`.

## `runWorker(setup)`

`setup` receives `{ name, token, config, handle, send, onMessage, onStop, report, countInvalidRequest, stop }`. The worker is online when `setup` has finished.

Throw a `FatalError` when a restart cannot help. The worker then stays off.

`connectClient(worker, client, { applicationId })` logs in, reports servers and latency, counts refused requests and closes the client with the worker.

## `takeTokens({ name: 'VARIABLE' })`

Returns the tokens and removes them from `process.env`. Missing and repeated tokens are errors, which name the variable only.
