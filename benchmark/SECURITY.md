# Security

Report a vulnerability privately through "Report a vulnerability" on the repository's Security tab. Do not open a public issue. Only the latest version receives fixes.

## What this package does

- Runs the benchmark file you name, with your rights, like `node file.mjs`. Run only files you trust.
- Reads baselines as data. A damaged or foreign file is refused, and nothing in it is executed.
- Never replaces a file with `--save`. `--update` replaces it in one step.
- Leaves the name, the user and the model of the computer out of reports.
- Uses no network.

## Note

Measuring memory switches on the function `gc` of the engine for the current process. Turn it off with `memory: false`.
