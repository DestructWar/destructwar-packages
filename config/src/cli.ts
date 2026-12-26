#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { ConfigError } from './errors.js';
import { writeFileAtomic } from './files.js';
import type { Migrations } from './migrations.js';
import { cloneData, isPlainObject } from './paths.js';
import { assertSchema, listLeaves, parseText, toJsonSchema, type ObjectNode } from './schema.js';
import { ConfigStore } from './store.js';
import { createPrompter, runWizard } from './wizard.js';

const HELP = `destructwar-config <command> [options]

Commands
  init                 Create the config, .env and .env.example files that are missing
  setup [--all]        Answer questions for missing settings (--all asks about every setting)
  doctor               Check the schema, config file and environment
  get <setting>        Print a setting (secrets are masked)
  set <setting=value>  Save one or more settings
  migrate              Upgrade an older config file, after backing it up
  backup               Save a copy of the config file
  backups              List saved copies
  restore <id>         Restore a saved copy, after backing up the current file
  json-schema          Write a JSON Schema for editor completion

Options
  --schema <file>      Schema file (default: config.schema.json)
  --config <file>      Config file, .json or .toml (default: config.json)
  --env <file>         Environment file (default: .env)
  --all                With setup, ask about every setting
  --help               Show this help
`;

async function main(): Promise<number> {
  const { values: flags, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      schema: { type: 'string', default: 'config.schema.json' },
      config: { type: 'string', default: 'config.json' },
      env: { type: 'string', default: '.env' },
      all: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  const [command, ...rest] = positionals;
  if (flags.help || !command) { process.stdout.write(HELP); return command || flags.help ? 0 : 1; }

  const { schema, version, migrations } = await readSchemaFile(flags.schema);
  const store = new ConfigStore({ schema, file: flags.config, envFile: flags.env, version, migrations });
  const show = (file: string) => path.relative(process.cwd(), file) || file;

  switch (command) {
    case 'init': {
      const { created, kept } = await store.init();
      for (const file of created) console.log(`created  ${show(file)}`);
      for (const file of kept) console.log(`kept     ${show(file)} (already exists)`);
      console.log('Add .env to .gitignore if it is not there yet, then run "destructwar-config setup".');
      return 0;
    }
    case 'setup': {
      await store.init();
      await store.load({ allowMissing: true });
      const prompter = createPrompter();
      try {
        const answers = await runWizard({ schema, prompter, current: (setting) => store.get(setting), all: flags.all });
        if (!Object.keys(answers).length) { console.log('Nothing to change.'); return 0; }
        await store.update(answers);
        console.log(`Saved ${Object.keys(answers).length} setting(s).`);
      } finally { prompter.close(); }
      return 0;
    }
    case 'doctor': {
      const issues = await store.check();
      for (const issue of issues) console.log(`problem  ${issue.path || '(file)'}: ${issue.message}`);
      if (!issues.length) console.log('Configuration is valid.');
      return issues.length ? 1 : 0;
    }
    case 'get': {
      const setting = requireArgument(rest[0], 'get <setting>');
      await store.load();
      const hidden = new Set(listLeaves(schema).filter(({ node }) => node.secret).map((leaf) => leaf.path));
      const value = store.get(setting);
      if (value === undefined) throw new ConfigError('UNKNOWN_SETTING', `"${setting}" has no value.`);
      const mask = (item: unknown, at: string): unknown => hidden.has(at) ? (item ? '********' : item)
        : isPlainObject(item) ? Object.fromEntries(Object.entries(item).map(([key, child]) => [key, mask(child, `${at}.${key}`)])) : item;
      const shown = mask(value, setting);
      console.log(typeof shown === 'string' ? shown : JSON.stringify(shown, null, 2));
      return 0;
    }
    case 'set': {
      requireArgument(rest[0], 'set <setting=value>');
      const leaves = new Map(listLeaves(schema).map((leaf) => [leaf.path, leaf.node]));
      const changes = Object.fromEntries(rest.map((pair) => {
        const split = pair.indexOf('=');
        const setting = split === -1 ? pair : pair.slice(0, split);
        const node = leaves.get(setting);
        if (split === -1 || !node) throw new ConfigError('UNKNOWN_SETTING', split === -1 ? `Write "${pair}=value".` : `"${setting}" is not a setting.`);
        return [setting, parseText(node, pair.slice(split + 1))];
      }));
      await store.load({ allowMissing: true });
      await store.update(changes);
      console.log(`Saved ${Object.keys(changes).length} setting(s).`);
      return 0;
    }
    case 'migrate': {
      await store.load();
      console.log(`Config file is at version ${store.version}.`);
      return 0;
    }
    case 'backup': console.log((await store.backup()).id); return 0;
    case 'backups': {
      const backups = await store.listBackups();
      console.log(backups.length ? backups.map((b) => `${b.id}  ${b.createdAt.toISOString()}`).join('\n') : 'No backups yet.');
      return 0;
    }
    case 'restore': {
      const id = requireArgument(rest[0], 'restore <id>');
      await store.restore(id);
      console.log(`Restored ${id}.`);
      return 0;
    }
    case 'json-schema': {
      const target = path.resolve(rest[0] ?? 'config.editor.schema.json');
      await writeFileAtomic(target, `${JSON.stringify(toJsonSchema(schema), null, 2)}\n`);
      console.log(`created  ${show(target)}`);
      return 0;
    }
    default:
      throw new ConfigError('UNKNOWN_COMMAND', `Unknown command "${command}". Run with --help.`);
  }
}

function requireArgument(value: string | undefined, usage: string): string {
  if (!value) throw new ConfigError('USAGE', `Usage: destructwar-config ${usage}`);
  return value;
}

async function readSchemaFile(file: string): Promise<{ schema: ObjectNode; version: number; migrations: Migrations }> {
  let raw: unknown;
  try { raw = cloneData(JSON.parse(await readFile(file, 'utf8'))); } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new ConfigError('NO_SCHEMA', `Schema file ${file} was not found. Create it or pass --schema.`);
    throw new ConfigError('PARSE_FAILED', `Schema file ${file} is not valid JSON.`, { cause: error });
  }
  if (!isPlainObject(raw)) throw new ConfigError('SCHEMA_INVALID', 'The schema file must contain an object.');
  const schema = { type: 'object', properties: raw.properties };
  assertSchema(schema);
  return { schema, version: (raw.version as number | undefined) ?? 1, migrations: (raw.migrations as Migrations | undefined) ?? {} };
}

await main().then((code) => { process.exitCode = code; }, (error: unknown) => {
  console.error(error instanceof ConfigError || (error as { code?: string })?.code?.startsWith('ERR_PARSE_ARGS') ? (error as Error).message : error);
  process.exitCode = 1;
});
