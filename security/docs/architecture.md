# Architecture

```
address.ts, url.ts, fetch.ts   network
paths.ts, files.ts, zip.ts     files
process.ts                     programs
limits.ts                      rates, concurrency and time
gateway.ts                     permission, rate and field checks for commands
audit.ts, incident.ts          records and lockdown
redact.ts, errors.ts           shared
```

- **Addresses are allowed, not blocked.** For IPv6, only public unicast space passes, so ranges that wrap an internal IPv4 address fail without needing a rule each.
- **Name resolution happens once.** `safeFetch` checks the answers and hands those same addresses to the socket.
- **Path rules are the same on every system.** A path that is unsafe on Windows is refused on Linux too, so results do not depend on where the code runs.
- **The gateway checks in a fixed order:** known action, lockdown, rate, permission, fields. Every result is recorded.
