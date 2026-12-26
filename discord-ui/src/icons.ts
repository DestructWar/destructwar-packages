import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { AttachmentBuilder } from 'discord.js';

export interface IconEmoji { id: string; name: string }
/** The part of `client.application.emojis` that is used here. */
export interface EmojiStore {
  fetch(): Promise<{ values(): Iterable<{ id: string; name: string | null }> }>;
  create(options: { name: string; attachment: Buffer }): Promise<{ id: string; name: string | null }>;
}
export interface SyncReport { created: string[]; reused: string[]; failed: { name: string; error: string }[] }

const MAX_EMOJIS = 2000;
const MAX_BYTES = 256 * 1024;
export const emojiName = (icon: string): string => icon.replaceAll('-', '_').slice(0, 32);

/** White PNG icons from a folder, and the application emojis Discord assigned to them. */
export class IconSet {
  private readonly files = new Map<string, string>();
  private readonly emojis = new Map<string, IconEmoji>();

  /** Finds every `name.png` in a folder and its subfolders. Names must be unique. */
  static async load(folder: string): Promise<IconSet> {
    const set = new IconSet();
    for (const entry of await readdir(folder, { recursive: true, withFileTypes: true })) {
      const match = entry.isFile() && /^([a-z0-9]+(?:-[a-z0-9]+)*)\.png$/.exec(entry.name);
      if (!match) continue;
      if (set.files.has(match[1]!)) throw new Error(`The icon "${match[1]}" exists twice.`);
      set.files.set(match[1]!, path.join(entry.parentPath, entry.name));
    }
    return set;
  }

  get names(): string[] { return [...this.files.keys()].sort(); }
  has(name: string): boolean { return this.files.has(name); }

  /** Uses emoji IDs stored after an earlier `sync`. Entries that are not Discord IDs are ignored. */
  use(ids: Readonly<Record<string, string>>): this {
    for (const [name, id] of Object.entries(ids)) if (/^\d{17,20}$/.test(id)) this.emojis.set(name, { id, name: emojiName(name) });
    return this;
  }
  /** Emoji IDs by icon name, to store. */
  toJSON(): Record<string, string> { return Object.fromEntries([...this.emojis].map(([name, { id }]) => [name, id])); }

  /** Uploads icons that are missing on Discord, one after another. Emojis with the same name are reused, so a second run uploads nothing. */
  async sync(store: EmojiStore, names: readonly string[] = this.names): Promise<SyncReport> {
    const report: SyncReport = { created: [], reused: [], failed: [] };
    const existing = new Map([...(await store.fetch()).values()].map((emoji) => [emoji.name, emoji.id]));
    // IDs from an earlier run may belong to emojis that were deleted since.
    this.emojis.clear();
    let total = existing.size;
    for (const name of names) {
      const known = existing.get(emojiName(name));
      if (known) { this.emojis.set(name, { id: known, name: emojiName(name) }); report.reused.push(name); continue; }
      try {
        if (total >= MAX_EMOJIS) throw new Error(`The application already has ${MAX_EMOJIS} emojis.`);
        const attachment = await readFile(this.path(name));
        if (attachment.length > MAX_BYTES) throw new Error('The file is larger than 256 KB.');
        const { id } = await store.create({ name: emojiName(name), attachment });
        this.emojis.set(name, { id, name: emojiName(name) });
        total += 1;
        report.created.push(name);
      } catch (error) { report.failed.push({ name, error: error instanceof Error ? error.message : String(error) }); }
    }
    return report;
  }

  private path(name: string): string {
    const file = this.files.get(name);
    if (!file) throw new Error(`There is no icon named "${name}".`);
    return file;
  }
  /** Emoji for a button or option, or `undefined` before it was uploaded. */
  component(name: string | undefined): IconEmoji | undefined { return name === undefined ? undefined : this.emojis.get(name); }
  /** Emoji for text, followed by a space, or nothing before it was uploaded. */
  text(name: string | undefined): string { const emoji = this.component(name); return emoji ? `<:${emoji.name}:${emoji.id}> ` : ''; }
  /** The icon as an upload, for a thumbnail with the address `attachment://name.png`. */
  file(name: string): AttachmentBuilder { return new AttachmentBuilder(this.path(name), { name: `${name}.png` }); }
}
