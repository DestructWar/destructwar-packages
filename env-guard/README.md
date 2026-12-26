# @destructwar/env-guard

Checks environment variables at startup and finds secrets before they are committed. Everything runs on your machine; the package makes no network requests and has no dependencies.

## Install

```bash
npm install @destructwar/env-guard
```

Node.js 22.12 or newer. Works with `import` and `require`.

## Check variables at startup

```js
import { guardEnv } from '@destructwar/env-guard';

const env = guardEnv({
  BOT_TOKEN: { type: 'discord-token', secret: true, description: 'Token from the Discord developer portal' },
  OWNER_ID: { type: 'snowflake' },
  PORT: { type: 'port', default: 3000 },
  MODE: { type: 'enum', values: ['development', 'production'], default: 'development' },
});

env.PORT; // number
```

If anything is wrong, one `EnvGuardError` lists every problem by name. Values are never shown.

Types: `string` (default), `integer`, `port`, `boolean`, `url`, `enum`, `snowflake` and `discord-token`.

## Find secrets

```bash
npx destructwar-env-guard scan              # files in this folder
npx destructwar-env-guard scan --staged     # what is about to be committed
npx destructwar-env-guard install-hook      # run the staged scan before every commit
npx destructwar-env-guard doctor            # check .env, .env.example and .gitignore
npx destructwar-env-guard example           # write .env.example without values
```

It recognizes private keys, Discord bot tokens and webhooks, GitHub, npm, Anthropic, OpenAI, AWS, Google, Slack and Stripe keys, JSON Web Tokens, passwords in URLs, and random-looking values assigned to names such as `secret` or `api_key`.

Exit codes: `0` clean, `1` secrets found, `2` the scan could not run.

In GitHub Actions, `--format github` marks the exact lines:

```yaml
- run: npx destructwar-env-guard scan --format github
```

## Ignore a false alarm

Add the comment `env-guard-ignore` to the line, or create `.envguardignore`:

```
# paths
tests/fixtures/
*.snap
# a fingerprint printed by the scan
0123456789abcdef01234567
```

More: [API](docs/api.md), [architecture](docs/architecture.md), [security](SECURITY.md).

## Known limitations

- Pattern matching misses secrets in unknown formats. Treat a clean result as helpful, not as proof.
- Git history is not scanned.

## License

MIT
