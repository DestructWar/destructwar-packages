import { ConfigError } from './errors.js';
import { cloneData, deletePath, getPath, isPlainObject, setPath, type PlainObject } from './paths.js';

/** A migration described as data, usable from a schema file. Steps run in the order rename, remove, set. */
export interface MigrationSteps {
  rename?: Record<string, string>;
  remove?: readonly string[];
  /** Only fills values that are missing. */
  set?: Record<string, unknown>;
}

export type Migration = MigrationSteps | ((data: PlainObject) => PlainObject | void | Promise<PlainObject | void>);

/** Keyed by the version each migration upgrades from: `{ 1: ... }` upgrades version 1 to 2. */
export type Migrations = Record<number, Migration>;

export async function migrate(data: PlainObject, from: number, to: number, migrations: Migrations): Promise<PlainObject> {
  let current = cloneData(data);
  for (let version = from; version < to; version++) {
    const migration = migrations[version];
    if (!migration) throw new ConfigError('NO_MIGRATION', `There is no migration from version ${version} to ${version + 1}.`);
    if (typeof migration === 'function') {
      const result = (await migration(current)) ?? current;
      if (!isPlainObject(result)) throw new ConfigError('BAD_MIGRATION', `The migration from version ${version} did not return an object.`);
      current = cloneData(result);
    } else {
      applySteps(current, migration);
    }
  }
  return current;
}

function applySteps(data: PlainObject, steps: MigrationSteps): void {
  for (const [from, to] of Object.entries(steps.rename ?? {})) {
    const value = getPath(data, from);
    if (value === undefined) continue;
    if (getPath(data, to) !== undefined) throw new ConfigError('MIGRATION_CONFLICT', `Cannot rename "${from}" to "${to}": both exist.`);
    deletePath(data, from);
    setPath(data, to, value);
  }
  for (const path of steps.remove ?? []) deletePath(data, path);
  for (const [path, value] of Object.entries(steps.set ?? {})) {
    if (getPath(data, path) === undefined) setPath(data, path, cloneData(value));
  }
}
