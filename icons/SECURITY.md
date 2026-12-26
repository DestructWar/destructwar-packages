# Security

Report a vulnerability privately through "Report a vulnerability" on the repository's Security tab. Do not open a public issue. Only the latest version receives fixes.

## What this package does

- Validates colors, sizes and path data, and escapes titles, so `toSvg` output is safe to insert in HTML.
- Sends the bot token only to `https://discord.com`, refuses redirects, and leaves the token out of error messages.
- Refuses malformed emoji IDs, and uses only the IDs Discord returns.

## What it does not do

- It does not store the emoji map or the token for you. The map is not secret. The token is.
