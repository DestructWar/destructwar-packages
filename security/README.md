# @destructwar/security

Guards for the places where outside input meets your Node.js program: URLs, files, paths, archives, processes and commands. No dependencies.

Each guard does one job, refuses by default, and throws a `SecurityError` with a `code`. Read [SECURITY.md](SECURITY.md) for what each one does not cover.

## Install

```bash
npm install @destructwar/security
```

Node.js 22.12 or newer. Works with `import` and `require`.

## Fetch a URL from a user

```js
import { safeFetch } from '@destructwar/security';

const { body, contentType } = await safeFetch('https://example.com/', {
  allowHosts: ['example.com', '*.example.com'],
  contentTypes: ['text/html', 'image/*'],
  maxBytes: 2_000_000,
  timeoutMs: 10_000,
});
```

Private and reserved addresses are refused, also after a redirect. The connection goes to the exact address that was checked, so a changed DNS answer has no effect.

## Run a program

```js
import { runProcess, untrustedArgument } from '@destructwar/security';

const program = process.execPath; // an absolute path you trust
const { code, stdout } = await runProcess(program, ['--eval', 'console.log("ok")'], {
  allow: [program],
  timeoutMs: 20_000,
});
untrustedArgument('song name'); // throws for values such as "--exec=..."
```

There is no shell, the child sees only the variables you pass, and the whole process tree is stopped at the limit.

## Check every command in one place

```js
import { AuditLog, IncidentMonitor, InputGateway, RateLimiter } from '@destructwar/security';

const gateway = new InputGateway({
  rename: {
    requires: ['manage'],
    limiter: new RateLimiter({ limit: 5, windowMs: 60_000 }),
    fields: { name: { type: 'text', max: 32 } },
  },
}, {
  audit: new AuditLog('Logs/audit.jsonl'),
  incidents: new IncidentMonitor({ threshold: 20, windowMs: 60_000, durationMs: 300_000 }),
});

const { name } = await gateway.check('rename', { id: '1', permissions: ['manage'] }, { name: 'New name' });
```

Administrators pass through the same limits and validation as everyone else.

## Also included

`checkUrl`, `resolveInside`, `resolveInsideReal`, `safeFileName`, `checkFile`, `detectFileType`, `inspectZip`, `ConcurrencyLimiter`, `withTimeout`, `redactSecrets`, `cleanInput` and `isPublicAddress`. See the [API](docs/api.md) and [architecture](docs/architecture.md).

## License

MIT
