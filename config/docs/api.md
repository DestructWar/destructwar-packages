# API

## `openConfig(options)`

Creates a `ConfigStore` and loads it.

| Option | Default | Meaning |
| --- | --- | --- |
| `schema` | required | Object schema made with `s` or written as data |
| `file` | required | `.json` or `.toml` path |
| `envFile` | `.env` beside the config file | Environment file, or `false` for none |
| `env` | `process.env` | Variables that override both files |
| `version` | `1` | Current version, stored as `$version` |
| `migrations` | none | Steps or functions, keyed by the version they upgrade from |
| `backupDir` | `Backups` beside the config file | Backup folder |
| `keepBackups` | `10` | Backups to keep |

## `ConfigStore`

| Member | Meaning |
| --- | --- |
| `values` | Typed, read-only settings |
| `get(path)` | One setting by dotted path |
| `load({ allowMissing })` | Reads the files again. `allowMissing` accepts absent required settings, for setup tools |
| `set(path, value)`, `update(changes)` | Validates everything, then saves. `undefined` returns a setting to its default |
| `check()` | Lists problems without changing anything |
| `init()` | Creates missing files and returns `{ created, kept }` |
| `backup()`, `listBackups()`, `restore(id)` | Manages copies of the config file |

## Schema

`s.string`, `s.number`, `s.integer`, `s.boolean`, `s.array(items)` and `s.object(properties)`.

Every value accepts `description`, `env`, `optional`, `secret` and `default`. Strings add `minLength`, `maxLength`, `pattern` and `enum`; numbers add `min`, `max` and `integer`; lists add `minItems` and `maxItems`. A setting without `default` or `optional` is required. A secret needs `env` and cannot have a default.

`validate(schema, data)` checks a plain object. `toJsonSchema(schema)` exports JSON Schema for editors, without secrets.

## Errors

All errors extend `ConfigError` and have a `code`. `ConfigValidationError` has code `CONFIG_INVALID` and an `issues` list of `{ path, message }`. `ConfigConflictError` has code `CONFIG_CONFLICT`: the file changed on disk, so call `load()` and try again.

## Other exports

`parseEnv`, `updateEnv` and `quoteEnvValue` handle `.env` text. `writeFileAtomic(file, text, mode)` replaces a file safely. `runWizard` and `createPrompter` build custom setup flows. `migrate` runs migrations on plain data.
