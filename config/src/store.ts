import path from 'node:path';
import { ConfigConflictError, ConfigError, ConfigValidationError } from './errors.js';
import { parseEnv, updateEnv } from './env-file.js';
import { BackupFolder, createFile, readIfExists, writeFileAtomic, type Backup } from './files.js';
import { formatOf, parseDocument, stringifyDocument, type Format } from './format.js';
import { migrate, type Migrations } from './migrations.js';
import { cloneData, deletePath, getPath, setPath, type PlainObject } from './paths.js';
import {
  assertSchema, checkFileData, checkSetting, checkValues, listLeaves, parseText, withDefaults,
  type Infer, type LeafNode, type ObjectNode,
} from './schema.js';

export interface ConfigOptions<S extends ObjectNode> {
  schema: S;
  /** Path of the .json or .toml file. */
  file: string;
  /** Path of the .env file, or false to use only `env`. Defaults to `.env` beside the config file. */
  envFile?: string | false;
  /** Environment that overrides both files. Defaults to process.env. */
  env?: Record<string, string | undefined>;
  /** Current schema version. Defaults to 1. */
  version?: number;
  migrations?: Migrations;
  /** Defaults to a `Backups` folder beside the config file. */
  backupDir?: string;
  /** How many backups to keep. Defaults to 10. */
  keepBackups?: number;
}

type DeepReadonly<T> = T extends readonly (infer I)[] ? readonly DeepReadonly<I>[] : T extends object ? { readonly [K in keyof T]: DeepReadonly<T[K]> } : T;

const META = ['$schema', '$version'] as const;

interface Document { text: string | undefined; meta: PlainObject; data: PlainObject; version: number }

export class ConfigStore<S extends ObjectNode> {
  readonly file: string;
  readonly envFile: string | undefined;
  readonly version: number;
  private readonly schema: S;
  private readonly format: Format;
  private readonly env: Record<string, string | undefined>;
  private readonly migrations: Migrations;
  private readonly backups: BackupFolder;
  private readonly leaves: Map<string, LeafNode>;
  private document: Document = { text: undefined, meta: {}, data: {}, version: 1 };
  private envText = '';
  private current: PlainObject = {};
  private allowMissing = false;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(options: ConfigOptions<S>) {
    assertSchema(options.schema);
    this.schema = options.schema;
    this.file = path.resolve(options.file);
    this.format = formatOf(this.file);
    this.envFile = options.envFile === false ? undefined : path.resolve(options.envFile ?? path.join(path.dirname(this.file), '.env'));
    this.env = options.env ?? process.env;
    this.version = options.version ?? 1;
    if (!Number.isInteger(this.version) || this.version < 1) throw new ConfigError('BAD_VERSION', 'version must be a whole number of 1 or more.');
    this.migrations = options.migrations ?? {};
    const keep = options.keepBackups ?? 10;
    if (!Number.isInteger(keep) || keep < 1) throw new ConfigError('BAD_OPTION', 'keepBackups must be a whole number of 1 or more.');
    this.backups = new BackupFolder(path.resolve(options.backupDir ?? path.join(path.dirname(this.file), 'Backups')), this.file, keep);
    this.leaves = new Map(listLeaves(this.schema).map(({ path: key, node }) => [key, node]));
  }

  /** Validated settings after defaults, the config file, the .env file and the environment are merged. */
  get values(): DeepReadonly<Infer<S>> {
    return this.current as DeepReadonly<Infer<S>>;
  }

  get(setting: string): unknown {
    return getPath(this.current, setting);
  }

  /**
   * Reads both files, migrates an older config file (after backing it up) and validates the result.
   * With `allowMissing`, required settings may still be absent. Setup tools use this to fill them in.
   */
  load(options: { allowMissing?: boolean } = {}): Promise<this> {
    return this.exclusive(async () => {
      this.allowMissing = options.allowMissing ?? this.allowMissing;
      let document = await this.readDocument();
      if (document.version > this.version) {
        throw new ConfigError('NEWER_VERSION', `${path.basename(this.file)} uses version ${document.version}, but this program only supports version ${this.version}.`);
      }
      if (document.text !== undefined && document.version < this.version) {
        const data = await migrate(document.data, document.version, this.version, this.migrations);
        const issues = checkFileData(this.schema, data);
        if (issues.length) throw new ConfigValidationError(issues);
        await this.backups.create();
        document = await this.writeDocument(document, data);
      }
      const envText = this.envFile ? (await readIfExists(this.envFile)) ?? '' : '';
      const current = this.merge(document.data, envText);
      this.document = document;
      this.envText = envText;
      this.current = current;
      return this;
    });
  }

  /** Saves one setting. Secrets go to the .env file, everything else to the config file. */
  async set(setting: string, value: unknown): Promise<void> {
    await this.update({ [setting]: value });
  }

  /**
   * Saves several settings together. Nothing is written unless the complete result is valid.
   * Pass `undefined` to return a setting to its default.
   */
  update(changes: Record<string, unknown>): Promise<void> {
    return this.exclusive(async () => {
      const data = cloneData(this.document.data);
      const secrets: Record<string, string> = {};
      for (const [setting, value] of Object.entries(changes)) {
        const node = this.leaves.get(setting);
        if (!node) throw new ConfigError('UNKNOWN_SETTING', `"${setting}" is not a setting.`);
        if (node.secret) {
          const text = value === undefined ? '' : typeof value === 'string' ? value : JSON.stringify(value);
          if (value !== undefined) {
            const issues = checkSetting(node, parseText(node, text), setting);
            if (issues.length) throw new ConfigValidationError(issues);
          }
          secrets[node.env!] = text;
        } else if (value === undefined) {
          deletePath(data, setting);
        } else {
          setPath(data, setting, cloneData(value));
        }
      }
      const issues = checkFileData(this.schema, data);
      if (issues.length) throw new ConfigValidationError(issues);
      const hasSecrets = Object.keys(secrets).length > 0;
      if (hasSecrets && !this.envFile) throw new ConfigError('NO_ENV_FILE', 'Secrets cannot be saved because envFile is disabled.');
      const envText = hasSecrets ? updateEnv(this.envText, secrets) : this.envText;
      const current = this.merge(data, envText);

      await this.assertUnchanged();
      if (hasSecrets) await writeFileAtomic(this.envFile!, envText, 0o600);
      this.envText = envText;
      if (Object.keys(changes).length > Object.keys(secrets).length) this.document = await this.writeDocument(this.document, data);
      this.current = current;
    });
  }

  /** Checks both files without changing anything. Returns an empty list when the configuration is usable. */
  async check(): Promise<{ path: string; message: string }[]> {
    try {
      const document = await this.readDocument();
      if (document.version !== this.version) return [{ path: '$version', message: `file is version ${document.version}, expected ${this.version}` }];
      this.merge(document.data, this.envFile ? (await readIfExists(this.envFile)) ?? '' : '');
      return [];
    } catch (error) {
      if (error instanceof ConfigValidationError) return [...error.issues];
      if (error instanceof ConfigError) return [{ path: '', message: error.message }];
      throw error;
    }
  }

  backup(): Promise<Backup> {
    return this.exclusive(async () => {
      if (await readIfExists(this.file) === undefined) throw new ConfigError('NO_FILE', 'There is no config file to back up.');
      return this.backups.create();
    });
  }

  listBackups(): Promise<Backup[]> {
    return this.backups.list();
  }

  /** Restores a backup. The current file is backed up first, and an invalid backup is refused. */
  async restore(id: string): Promise<void> {
    await this.exclusive(async () => {
      const text = await this.backups.read(id);
      const restored = this.split(parseDocument(text, this.format, this.file), text);
      if (restored.version > this.version) throw new ConfigError('NEWER_VERSION', `Backup ${id} was made by a newer version.`);
      const data = restored.version < this.version ? await migrate(restored.data, restored.version, this.version, this.migrations) : restored.data;
      const issues = checkFileData(this.schema, data);
      if (issues.length) throw new ConfigValidationError(issues);
      if (await readIfExists(this.file) !== undefined) await this.backups.create();
      await writeFileAtomic(this.file, text);
    });
    await this.load();
  }

  /** Creates the config, .env and .env.example files that are missing. Existing files are never changed. */
  async init(): Promise<{ created: string[]; kept: string[] }> {
    const defaults = withoutSecretsAndEmpty(this.schema, withDefaults(this.schema, {}) as PlainObject);
    const envLines = [...this.leaves].filter(([, node]) => node.env).flatMap(([setting, node]) => [
      `# ${(node.description ?? setting).replaceAll(/[\r\n]+/g, ' ')}${node.secret ? ' (secret)' : ''}`,
      `${node.secret ? '' : '# '}${node.env}=`,
    ]);
    const files: [string, string, number?][] = [[this.file, stringifyDocument({ $version: this.version, ...defaults }, this.format)]];
    if (envLines.length && this.envFile) {
      const text = `${envLines.join('\n')}\n`;
      files.push([this.envFile, text, 0o600], [`${this.envFile}.example`, text]);
    }
    const created: string[] = [];
    const kept: string[] = [];
    for (const [file, text, mode] of files) (await createFile(file, text, mode) ? created : kept).push(file);
    return { created, kept };
  }

  private merge(data: PlainObject, envText: string): PlainObject {
    const fileIssues = checkFileData(this.schema, data);
    if (fileIssues.length) throw new ConfigValidationError(fileIssues);
    const merged = withDefaults(this.schema, cloneData(data)) as PlainObject;
    const fromFile = parseEnv(envText);
    for (const [setting, node] of this.leaves) {
      if (!node.env) continue;
      // An empty variable means "not set", which is how generated .env files start out.
      const text = this.env[node.env] || fromFile[node.env];
      if (text) setPath(merged, setting, parseText(node, text));
    }
    const issues = checkValues(this.schema, merged, !this.allowMissing);
    if (issues.length) throw new ConfigValidationError(issues);
    return deepFreeze(merged);
  }

  private split(raw: PlainObject, text: string | undefined): Document {
    const version = raw.$version ?? 1;
    if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) throw new ConfigError('BAD_VERSION', '$version must be a whole number of 1 or more.');
    const meta = Object.fromEntries(META.filter((key) => key in raw).map((key) => [key, raw[key]]));
    const data = Object.fromEntries(Object.entries(raw).filter(([key]) => !(META as readonly string[]).includes(key)));
    return { text, meta, data, version };
  }

  private async readDocument(): Promise<Document> {
    const text = await readIfExists(this.file);
    if (text === undefined) return { text, meta: {}, data: {}, version: this.version };
    return this.split(parseDocument(text, this.format, this.file), text);
  }

  private async writeDocument(previous: Document, data: PlainObject): Promise<Document> {
    const meta = { ...previous.meta, $version: this.version };
    const text = stringifyDocument({ ...meta, ...data }, this.format);
    await writeFileAtomic(this.file, text);
    return { text, meta, data, version: this.version };
  }

  private async assertUnchanged(): Promise<void> {
    if (await readIfExists(this.file) !== this.document.text) throw new ConfigConflictError(path.basename(this.file));
    if (this.envFile && ((await readIfExists(this.envFile)) ?? '') !== this.envText) throw new ConfigConflictError(path.basename(this.envFile));
  }

  private exclusive<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task);
    this.queue = run.catch(() => undefined);
    return run;
  }
}

function withoutSecretsAndEmpty(schema: ObjectNode, data: PlainObject): PlainObject {
  const result: PlainObject = {};
  for (const [key, node] of Object.entries(schema.properties as Record<string, ObjectNode | LeafNode>)) {
    if (node.type === 'object') {
      const child = withoutSecretsAndEmpty(node, data[key] as PlainObject);
      if (Object.keys(child).length) result[key] = child;
    } else if (!node.secret && data[key] !== undefined) result[key] = data[key];
  }
  return result;
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    for (const item of Object.values(value)) deepFreeze(item);
    Object.freeze(value);
  }
  return value;
}

/** Creates a store and loads it. */
export async function openConfig<const S extends ObjectNode>(options: ConfigOptions<S>): Promise<ConfigStore<S>> {
  return new ConfigStore(options).load();
}
