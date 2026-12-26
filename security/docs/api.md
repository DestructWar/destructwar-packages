# API

Every refusal is a `SecurityError`. Its `message` can be shown to users and never repeats the input. Use `code` in programs.

## Network

- `safeFetch(url, policy)` returns `{ url, status, headers, contentType, body }`. Options: `protocols`, `allowHosts`, `ports`, `method`, `headers`, `body`, `maxRedirects` (3), `maxBytes` (5 MiB), `timeoutMs` (15 s), `contentTypes`, `signal`, `resolver`. HTTP error statuses are returned, not thrown.
- `checkUrl(url, policy)` checks a URL without network access. The default allows `https` on port 443.
- `isPublicAddress(ip)` is true only for public internet addresses.

Codes: `URL_INVALID`, `URL_TOO_LONG`, `URL_PROTOCOL`, `URL_CREDENTIALS`, `URL_PORT`, `HOST_NOT_ALLOWED`, `ADDRESS_BLOCKED`, `DNS_EMPTY`, `HEADER_BLOCKED`, `TOO_MANY_REDIRECTS`, `INSECURE_REDIRECT`, `CONTENT_TYPE`, `TOO_LARGE`, `TIMEOUT`, `INCOMPLETE`.

## Files

- `resolveInside(root, path)` joins an untrusted relative path. `resolveInsideReal` also refuses links that leave the root.
- `safeFileName(text)` makes one safe name and keeps letters of any language.
- `checkFile(contents, { allow, maxBytes, name, mime })` compares the real type with the claimed one. `detectFileType(contents)` recognizes png, jpg, gif, webp, wav, ogg, flac, mp3, mp4, webm, pdf, zip and gz.
- `inspectZip(contents, { maxEntries, maxTotalBytes, maxEntryBytes, maxRatio })` lists entries or refuses the archive.

Codes: `PATH_BLOCKED`, `FILE_EMPTY`, `FILE_TYPE`, `FILE_MISMATCH`, `TOO_LARGE`, `ZIP_INVALID`, `ZIP_ENCRYPTED`, `ZIP_LINK`, `ZIP_LIMIT`, `ZIP_OVERLAP`.

## Processes

- `runProcess(file, args, { allow, timeoutMs, maxOutputBytes, cwd, env, input, signal })` returns `{ code, stdout, stderr }`.
- `untrustedArgument(value)` refuses values that look like options.

Codes: `PROGRAM_BLOCKED`, `ARGUMENT_BLOCKED`, `TIMEOUT`, `TOO_LARGE`.

## Limits

- `new RateLimiter({ limit, windowMs, maxKeys }).take(key)` returns `{ allowed, remaining, retryAfterMs }`. Use a long window for a quota.
- `new ConcurrencyLimiter(limit, maxWaiting).run(task)` throws `BUSY` when the waiting list is full.
- `withTimeout(task, ms)` passes an `AbortSignal` to the task.

## Input, audit and incidents

- `new InputGateway(actions, { audit, incidents }).check(action, actor, input)` returns validated fields. Codes: `UNKNOWN_ACTION`, `LOCKDOWN`, `RATE_LIMITED`, `FORBIDDEN`, `INPUT_INVALID`.
- `cleanInput(fields, input)` validates an object alone. Field types: `text`, `integer`, `boolean`, `choice`, `snowflake`.
- `new AuditLog(file, key)` has `write(event)` and `verify()`.
- `new IncidentMonitor({ threshold, windowMs, durationMs, codes, onChange })` has `mode`, `report(code)`, `start(reason)` and `end(reason)`.
- `redactSecrets(text)` hides known credential formats.
