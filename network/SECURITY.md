# Security

Report a vulnerability privately through "Report a vulnerability" on the repository's Security tab. Do not open a public issue. Only the latest version receives fixes.

## What this package does

- Contacts only the host you name, and the addresses it redirects to in `testHttp`.
- Limits the rate, the number of attempts, the time and the amount of data.
- Always checks certificates.
- Hides the addresses of your computer in reports, and never includes hardware addresses.
- Keeps text from outside from becoming a formula in a CSV file.
- Never replaces a file with `--out`.

## What it does not do

- It does not keep a user of your service away from internal hosts. Do not pass a target from strangers to it. `safeFetch` in `@destructwar/security` checks addresses for that.
- Reports contain the names of the hosts you measured.
