# Architecture

```
logger.ts      public API, levels, context
serialize.ts   turns any value into redacted JSON data
redact.ts      secret names and formats
channel.ts     one bounded queue per transport
transports.ts  console, file and memory destinations
record.ts      record type and output formats
```

- **Data is copied and redacted when you log it**, before it enters any queue. Later changes to your objects do not alter the record, and no transport ever receives a secret that was recognized.
- **Each transport has its own queue.** A failure is counted and reported, and the other transports continue.
- **A record is never split across files.** The file transport checks the size before each line.
