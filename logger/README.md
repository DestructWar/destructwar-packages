# @destructwar/logger

Structured logging for Node.js that does not block your program and hides secrets by default. No dependencies.

- Six levels, JSON or readable output
- Files with rotation by size and day, and automatic retention
- Secrets hidden by name and by format
- Data attached to a request or command, kept across `await`
- Errors stored with their causes
- A bounded queue for each destination, so a slow or broken one does not affect the rest

## Install

```bash
npm install @destructwar/logger
```

Node.js 22.12 or newer. Works with `import` and `require`.

## Use

```js
import { consoleTransport, createLogger, fileTransport, withContext } from '@destructwar/logger';

const log = createLogger({
  name: 'music',
  level: 'info',
  transports: [consoleTransport(), fileTransport({ file: 'Logs/music.log', maxFiles: 14 })],
});

log.info('Track started', { title: 'Example', seconds: 290 });
log.error('Playback failed', new Error('Voice connection lost'));

const queueLog = log.child({ name: 'queue' }); // music:queue
await withContext({ guild: '123' }, async () => {
  queueLog.info('Track added'); // includes guild
});

await log.close(); // write everything before exiting
```

The console shows readable colored lines in a terminal and JSON everywhere else. `NO_COLOR` is respected.

## Hide more

```js
import { createLogger } from '@destructwar/logger';

const log = createLogger({ redact: { keys: ['recipient'], patterns: [/\bdwk_[a-z0-9]{20}\b/] } });
```

## Shutdown

Records are written in the background. Call `await log.close()` before the process exits, for example in your `SIGINT` handler. The logger installs no process handlers itself.

More: [API](docs/api.md), [architecture](docs/architecture.md), [security](SECURITY.md).

## Known limitations

- Use one process per log file. Rotation is not coordinated between processes.
- When a queue is full, the oldest records are dropped. The next record written says how many.

## License

MIT
