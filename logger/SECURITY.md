# Security

Report a vulnerability privately through "Report a vulnerability" on the repository's Security tab. Do not open a public issue. Only the latest version receives fixes.

## What this package does

- Hides values under names such as `password`, `token`, `authorization` and `cookie`, at any depth.
- Hides known credential formats inside messages, errors and other text.
- Escapes control characters in readable output, so logged text cannot forge lines or change terminal colors.
- Limits depth, entries, text length and queue size.
- Creates log files with owner-only permissions on Linux and macOS.

## What it does not do

- A secret in an unknown format, under an ordinary name, is not recognized. Add names with `redact.keys` and formats with `redact.patterns`.
- Personal information such as names and email addresses is not removed.
- Records still in memory are lost if the process is killed. Call `close()` before exiting.
