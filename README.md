# DestructWar packages

Nineteen TypeScript packages for Node.js 22.12 and later: tools for Discord bots, developers, and Arabic and AI software. Each one works on its own, with types, ESM and CommonJS.

They are not on npm yet. To try them, clone this repository:

```bash
npm ci --ignore-scripts
npm run build
npm test
```

## Foundations

| Package | Purpose |
| --- | --- |
| [config](config) | Typed configuration files with schema validation, migrations, atomic writes, backups and secret separation. |
| [env-guard](env-guard) | Environment variable validation and offline secret scanning with git and CI integration. |
| [logger](logger) | Structured asynchronous logging with redaction, rotation and retention. |
| [security](security) | Secure-by-default input, network, file and process guards for Node.js. |
| [icons](icons) | Original rounded-outline icons as tree-shakeable data, SVG and PNG, with Discord emoji mapping. |
| [terminal](terminal) | Menus, prompts, tables, progress and live views for command line programs, with a plain text fallback. |

## Discord

| Package | Purpose |
| --- | --- |
| [discord-ui](discord-ui) | Monochrome Discord interfaces on official Components V2: panels, menus, logs, pagination and custom icons. |
| [discord-logs](discord-logs) | Compact Discord activity logs on official Components V2, with reliable attribution from the audit log. |
| [discord-control](discord-control) | Management framework for discord.js bots: commands, routing, help, settings panels, owners, storage and a standalone mode. |
| [discord-tickets](discord-tickets) | Ticket system for discord.js 14: types, claims, transcripts, ratings, statistics and a standalone bot. |
| [discord-music](discord-music) | Music for Discord bots: several audio bots in processes of their own, queue, filters, voice recovery and a standalone bot. |
| [discord-cluster](discord-cluster) | Runs several Discord bots as separate processes: health checks, restarts, task distribution and shared rate budgets. |

## Tools

| Package | Purpose |
| --- | --- |
| [network](network) | Network diagnostics: latency, jitter, loss, DNS, HTTP timing, stability and speed, as a library and a command. |
| [benchmark](benchmark) | Measures time, memory and throughput of JavaScript, compares with a baseline and finds regressions. |
| [image](image) | Resize, convert, optimize and recolor images safely, one by one or in batches. |

## Language and AI

| Package | Purpose |
| --- | --- |
| [arabic-nlp](arabic-nlp) | Arabic text: normalization, diacritics, tokens, sentences, similarity, search and a dialect estimate with measured accuracy. |
| [ai-eval](ai-eval) | Evaluate AI models with checked datasets, fair scoring, uncertainty and regression tests. |
| [prompt-engine](prompt-engine) | Prompt templates with checked variables, versions, composition, output schemas and token budgets. |
| [ai-core](ai-core) | One interface for AI models: Claude, local models and compatible servers, with streaming, retries and usage. |

Related: [Components V3](https://github.com/DestructWar/discord-components-v3), an experimental proposal for Discord messages.

## State

Version 0.1.0. Interfaces can still change. The Discord packages were tested on a simulated Discord server, not on a live one. Each README lists what was not tested.

## Checks

`npm run verify` packs every package, installs it in a clean project, and checks imports, types, examples, commands, secrets and known vulnerabilities.

## License

[MIT](LICENSE). Not affiliated with Discord, Anthropic or npm.
