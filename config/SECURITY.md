# Security

Report a vulnerability privately through "Report a vulnerability" on the repository's Security tab. Do not open a public issue. Only the latest version receives fixes.

## What this package does

- Refuses settings marked `secret` when they appear in the config file. They are read from, and written to, the environment file only.
- Never includes the value of a setting in an error message.
- Refuses the keys `__proto__`, `constructor` and `prototype` in files, updates and migrations.
- Treats config and schema files as data. It never executes them.
- Creates `.env` with owner-only permissions on Linux and macOS.

## What it does not do

- `.env` is plain text. Anyone who can read the file can read the secrets, including a sync or backup service that copies the folder.
- On Windows, file permissions come from the folder.
- Schema files are trusted. A hostile `pattern` in a schema can be slow to match.
- Only one process should write a config file. Changes by others are detected just before writing, which leaves a very small window.
