# Security

Report a vulnerability privately through "Report a vulnerability" on the repository's Security tab. Do not open a public issue. Only the latest version receives fixes.

## What this package does

- Checks member, access level, panel age and request rate on every press, not only when a panel opens. A removed owner loses access at once.
- Asks before a removal or restart, with a button that works once for one member.
- Shows members a reference instead of the details of an unexpected error.
- Keeps the token in `.env` only. `init` adds `.env` to `.gitignore`. `setup` does not show it.
- Refuses to keep the database in a folder that a cloud service synchronizes.
- Runs nothing during `npm install`.

## What it does not do

- Settings and owners are stored without encryption.
- It does not check whether the log channel is private.
