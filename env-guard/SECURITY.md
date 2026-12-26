# Security

Report a vulnerability privately through "Report a vulnerability" on the repository's Security tab. Do not open a public issue. Only the latest version receives fixes.

## What this package does

- Runs locally. It contains no network code, and a test enforces this.
- Prints at most the first four characters of a secret, plus its length and a one-way fingerprint.
- Runs only `git`, without a shell, with file names passed as literal paths.

## What it does not do

- Pattern matching cannot find every secret. A password in ordinary words, a split or encoded secret, and an unknown key format are missed.
- It scans the files or staged changes you name, not old commits. A secret that was ever committed must be replaced.
- Binary files are skipped. Files over 2 MiB are reported as skipped.
- A pre-commit hook can be bypassed with `git commit --no-verify`, so run the scan in CI as well.
