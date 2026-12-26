# API

| Export | Meaning |
| --- | --- |
| `guardEnv(rules, env = process.env)` | Returns typed, read-only values or throws `EnvGuardError` with a `problems` list |
| `scanText(text, file, options)` | Scans one string and returns findings |
| `scanPaths(paths, options)` | Scans files and folders. Skips `node_modules`, `.git` and links |
| `scanStaged(cwd, options)` | Scans the staged version of changed files |
| `installHook(cwd, { append })` | Adds the check to the pre-commit hook. Status is `created`, `appended`, `present` or `blocked` |
| `diagnose(cwd, envFile)` | Checks how `.env` files are set up |
| `createExample(text)` | Removes every value from `.env` text |
| `readEnvEntries(text)` | Lists names, values and line numbers |
| `IgnoreList(text)` | Parsed `.envguardignore` contents |
| `RULES` | Built-in rules. Pass your own list as `options.rules` |

A finding has `file`, `line`, `column`, `rule`, `description`, `preview` and `fingerprint`. It never holds the secret.

Rule options for `guardEnv`: `optional`, `default`, `description`, `minLength` and `pattern` for strings, `min` and `max` for numbers, `values` for enums, `protocols` for URLs.

A custom rule captures the secret in group 1 and needs the `g` flag:

```js
import { RULES, scanText } from '@destructwar/env-guard';

const rules = [...RULES, { id: 'internal', description: 'Internal key', pattern: /\b(dwk_[a-z0-9]{20})\b/g }];
scanText('text to check', 'notes.txt', { rules });
```
