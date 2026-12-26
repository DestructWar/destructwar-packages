import type { ChannelType } from 'discord.js';
import type { Database } from './database.js';
import { UserError } from './errors.js';

interface Base { key: string; label: string; icon: string; description?: string }
/** One setting of a server. The panel, the checks and the storage all follow this definition. */
export type SettingDefinition = Base & (
  | { type: 'boolean'; default: boolean }
  | { type: 'text'; default: string; max?: number; pattern?: RegExp; hint?: string }
  | { type: 'integer'; default: number; min: number; max: number; unit?: string }
  | { type: 'choice'; default: string; options: readonly { value: string; label: string; icon?: string }[] }
  | { type: 'channel'; default?: null; channels?: readonly ChannelType[] }
  | { type: 'role'; default?: null }
  | { type: 'channels'; default?: readonly string[]; max?: number; channels?: readonly ChannelType[] }
  | { type: 'roles'; default?: readonly string[]; max?: number }
);
export interface SettingPage { id: string; title: string; icon: string; settings: readonly SettingDefinition[] }
export type SettingValue = boolean | string | number | null | readonly string[];
export interface SettingChange { guildId: string; key: string; label: string; userId: string; value: SettingValue }

const ID = /^\d{17,20}$/;
/** The value to store, or an error for the member. */
function check(definition: SettingDefinition, input: unknown): SettingValue {
  switch (definition.type) {
    case 'boolean': return input === true || input === 'true';
    case 'text': { const text = String(input).trim(); if (text.length > (definition.max ?? 100) || (definition.pattern && !definition.pattern.test(text))) throw new UserError(definition.hint ?? `Enter up to ${definition.max ?? 100} characters.`); return text; }
    case 'integer': { const number = /^-?\d{1,12}$/.test(String(input).trim()) ? Number(input) : NaN; if (!(number >= definition.min && number <= definition.max)) throw new UserError(`Enter a number from ${definition.min} to ${definition.max}.`); return number; }
    case 'choice': if (!definition.options.some(({ value }) => value === input)) throw new UserError('This choice does not exist.'); return String(input);
    case 'channel': case 'role': { const [id] = Array.isArray(input) ? input : [input]; if (id === null || id === undefined || id === '') return null; if (!ID.test(String(id))) throw new UserError('This selection is not valid.'); return String(id); }
    case 'channels': case 'roles': if (!Array.isArray(input) || input.length > (definition.max ?? 10) || !input.every((id) => ID.test(String(id)))) throw new UserError('This selection is not valid.'); return [...new Set(input.map(String))];
  }
}

/** Settings of every server, checked before they are stored and kept in memory while they are used. */
export class Settings {
  readonly pages: SettingPage[] = [];
  private readonly definitions = new Map<string, SettingDefinition>();
  private readonly cache = new Map<string, Map<string, SettingValue>>();
  private readonly listeners: ((change: SettingChange) => void)[] = [];
  constructor(private readonly db: Database) {
    db.migrate('control.settings', ['CREATE TABLE settings (guild_id TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, updated_by TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (guild_id, key)) WITHOUT ROWID']);
  }
  /** Adds a page to the panel. A page with a known ID gets the settings at its end. */
  define(page: SettingPage): this {
    for (const definition of page.settings) { if (this.definitions.has(definition.key)) throw new Error(`The setting "${definition.key}" exists twice.`); this.definitions.set(definition.key, definition); }
    const known = this.pages.find(({ id }) => id === page.id);
    if (known) known.settings = [...known.settings, ...page.settings]; else this.pages.push({ ...page });
    return this;
  }
  definition(key: string): SettingDefinition { const definition = this.definitions.get(key); if (!definition) throw new UserError('This setting does not exist.'); return definition; }
  get<T extends SettingValue = SettingValue>(guildId: string, key: string): T {
    const definition = this.definitions.get(key);
    if (!definition) throw new Error(`Unknown setting "${key}".`);
    const list = definition.type === 'channels' || definition.type === 'roles';
    return (this.stored(guildId).get(key) ?? definition.default ?? (list ? [] : null)) as T;
  }
  set(guildId: string, key: string, input: unknown, userId: string): SettingValue {
    const definition = this.definition(key); const value = check(definition, input);
    this.db.run('INSERT OR REPLACE INTO settings VALUES (?, ?, ?, ?, ?)', guildId, key, JSON.stringify(value), userId, Date.now());
    this.stored(guildId).set(key, value);
    for (const listener of this.listeners) listener({ guildId, key, label: definition.label, userId, value });
    return value;
  }
  onChange(listener: (change: SettingChange) => void): void { this.listeners.push(listener); }
  private stored(guildId: string): Map<string, SettingValue> {
    let values = this.cache.get(guildId);
    if (values) this.cache.delete(guildId);
    else {
      values = new Map(this.db.all<{ key: string; value: string }>('SELECT key, value FROM settings WHERE guild_id = ?', guildId).map(({ key, value }) => [key, JSON.parse(value) as SettingValue]));
      if (this.cache.size >= 1000) this.cache.delete(this.cache.keys().next().value!);
    }
    this.cache.set(guildId, values);
    return values;
  }
  /** The value as Discord markdown. */
  describe(guildId: string, key: string): string {
    const definition = this.definition(key); const value = this.get(guildId, key);
    const list = (prefix: string) => { const ids = [value].flat().filter(Boolean) as string[]; return ids.length ? `${ids.slice(0, 5).map((id) => `<${prefix}${id}>`).join(' ')}${ids.length > 5 ? ` +${ids.length - 5}` : ''}` : 'None'; };
    switch (definition.type) {
      case 'boolean': return value ? 'On' : 'Off';
      case 'choice': return definition.options.find((option) => option.value === value)?.label ?? String(value);
      case 'channel': case 'channels': return list('#');
      case 'role': case 'roles': return list('@&');
      case 'integer': return `${value}${definition.unit ? ` ${definition.unit}` : ''}`;
      case 'text': return value ? `\`${String(value).replaceAll('`', "'")}\`` : 'None';
    }
  }
}
