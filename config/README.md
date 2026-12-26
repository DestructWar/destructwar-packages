# @destructwar/config

Typed configuration files for Node.js. Settings live in a JSON or TOML file, secrets live in `.env`, and both are checked against one schema before your program starts.

- Schema validation that reports every problem at once, with inferred TypeScript types
- Defaults, `.env` and environment variables merged in a fixed order
- Secrets kept out of the config file
- Versioned migrations with an automatic backup
- Atomic writes, backups, and detection of edits made by someone else
- A setup wizard and a command line tool

## Install

```bash
npm install @destructwar/config
```

Node.js 22.12 or newer. Works with `import` and `require`.

## Use it in code

```js
import { openConfig, s } from '@destructwar/config';

const config = await openConfig({
  file: 'config.json',
  schema: s.object({
    bot: s.object({
      token: s.string({ secret: true, env: 'BOT_TOKEN', description: 'Bot token' }),
      prefix: s.string({ default: '!', maxLength: 3 }),
      owners: s.array(s.string({ pattern: '^\\d{17,20}$' }), { default: [] }),
    }),
    port: s.integer({ default: 3000, min: 1, max: 65535, env: 'PORT' }),
  }),
});

config.values.bot.prefix; // string, "!"
await config.set('bot.prefix', '?'); // checked, then written to config.json
```

Values are merged in this order, and later sources win: schema default, config file, `.env`, `process.env`. An empty variable counts as not set. `values` is read-only; use `set` or `update` to change it.

## Use it from the terminal

Write a `config.schema.json`:

```json
{
  "version": 1,
  "properties": {
    "bot": {
      "type": "object",
      "properties": {
        "token": { "type": "string", "secret": true, "env": "BOT_TOKEN", "description": "Bot token" },
        "prefix": { "type": "string", "default": "!" }
      }
    }
  }
}
```

```bash
npx destructwar-config init      # creates config.json, .env and .env.example
npx destructwar-config setup     # asks for what is missing; secrets are not shown
npx destructwar-config doctor    # exits with 1 if something is wrong
```

Other commands: `get`, `set`, `migrate`, `backup`, `backups`, `restore`, `json-schema`. Run `npx destructwar-config --help` for details. Existing files are never replaced by `init`. For automation, use `set bot.prefix=?` or environment variables instead of `setup`.

## Migrations

```js
await openConfig({
  schema, file: 'config.json', version: 3,
  migrations: {
    1: { rename: { commandPrefix: 'bot.prefix' }, remove: ['legacy'] },
    2: (data) => { data.port ??= 3000; },
  },
});
```

Each key is the version it upgrades from. The old file is copied to `Backups` first, and nothing is written if the result is invalid. The object form also works in a schema file.

More: [API](docs/api.md), [architecture](docs/architecture.md), [security](SECURITY.md).

## Known limitations

- Comments in TOML files are lost when a setting is saved.
- Lists of objects can be validated but not edited in the wizard.
- `.env` is not included in backups.

## License

MIT. Uses [smol-toml](https://github.com/squirrelchat/smol-toml) (BSD-3-Clause).
