# Security

Report a vulnerability privately through "Report a vulnerability" on the repository's Security tab. Do not open a public issue. Only the latest version receives fixes.

## What this package does

- Sends each token over the private channel between two processes. Arguments and environment variables would be visible to other programs.
- Passes only the variables a program needs to run, not other tokens of the main process.
- Names the variable, not the value, when a token is wrong, missing or repeated.
- Counts budgets and refused requests for the whole cluster, so that more bots do not mean more requests.
- Leaves no process behind when the main process ends.

## What it does not do

- Workers run with the rights of your user account. A worker is not a sandbox: do not run code you do not trust in one.
- It cannot see requests that a worker sends outside of tasks. discord.js follows the limits of Discord for those.
