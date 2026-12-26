# Architecture

```
schema.ts      schema data, validation, text conversion, JSON Schema export
format.ts      JSON and TOML reading and writing
env-file.ts    .env parsing and edits that keep comments and order
files.ts       atomic writes, creation without overwriting, backups
migrations.ts  version upgrades
store.ts       merging, saving, conflict detection; the only stateful part
wizard.ts      prompts
cli.ts         command line tool; uses only the modules above
```

- **The file contents and the merged values are kept apart.** Saving writes only what the file held plus the change, so defaults and environment overrides never leak into it.
- **Validation happens before writing.** The full result is checked first, and an invalid change writes nothing. The two files are replaced one after the other, not in one transaction.
- **Writes go to a temporary file, then a rename.** Renames are retried briefly because Windows scanners and sync clients lock files.
- **Operations on one store run one at a time**, so parallel `set` calls are all saved.
