import { createHash } from 'node:crypto';
import type { Icon } from './icon.js';

const API = 'https://discord.com/api/v10';
const SNOWFLAKE = /^\d{17,20}$/;
/** Limits from Discord's documentation: 2000 emojis per application and 256 KiB per image. */
const MAX_EMOJIS = 2000;
const MAX_BYTES = 256 * 1024;

/** The emoji name used on Discord, for example `user_add`. Long names are shortened with a stable suffix. */
export function emojiName(icon: Pick<Icon, 'name'>): string {
  const name = icon.name.replace(/[^A-Za-z0-9_]/g, '_');
  if (name.length > 32) return `${name.slice(0, 25)}_${createHash('sha256').update(icon.name).digest('hex').slice(0, 6)}`;
  return name.length < 2 ? `${name}_icon` : name;
}

/** Verified emoji IDs by icon name. Missing icons give a text-only fallback instead of a broken emoji. */
export class EmojiMap {
  private readonly ids: ReadonlyMap<string, string>;

  /** Accepts the object produced by `toJSON`. Invalid IDs are refused. */
  constructor(ids: Record<string, string>) {
    for (const [name, id] of Object.entries(ids)) if (!SNOWFLAKE.test(id)) throw new TypeError(`The emoji ID for "${name}" is not valid.`);
    this.ids = new Map(Object.entries(ids));
  }

  get size(): number { return this.ids.size; }
  has(name: string): boolean { return this.ids.has(name); }
  /** Text for message content, or an empty string when the emoji is not registered. */
  text(name: string): string { const id = this.ids.get(name); return id ? `<:${emojiName({ name })}:${id}>` : ''; }
  /** Value for a button or select option, or undefined when the emoji is not registered. */
  component(name: string): { id: string; name: string } | undefined { const id = this.ids.get(name); return id ? { id, name: emojiName({ name }) } : undefined; }
  toJSON(): Record<string, string> { return Object.fromEntries(this.ids); }
}

export interface SyncOptions {
  applicationId: string;
  /** Bot token of the same application. It is sent only to discord.com. */
  token: string;
  icons: readonly Icon[];
  /** Returns the PNG for an icon, such as a file from `assets/png` or the result of `toPng`. */
  readPng: (icon: Icon) => Promise<Uint8Array> | Uint8Array;
  onProgress?: (done: number, total: number, icon: Icon) => void;
  fetch?: typeof fetch;
  /** Waits between retries. Replace it in tests. */
  wait?: (ms: number) => Promise<void>;
}

export interface SyncResult { emojis: EmojiMap; created: string[]; reused: string[] }

/**
 * Uploads missing icons as application emojis through the official API and returns the IDs Discord assigned.
 * Existing emojis with the same name are reused, so running it again uploads nothing.
 */
export async function syncApplicationEmojis(options: SyncOptions): Promise<SyncResult> {
  const { applicationId, icons, readPng, onProgress } = options;
  if (!SNOWFLAKE.test(applicationId)) throw new TypeError('applicationId is not a valid Discord ID.');
  const wanted = new Map<string, Icon>();
  for (const icon of icons) {
    const name = emojiName(icon);
    if (wanted.has(name) && wanted.get(name)!.name !== icon.name) throw new Error(`"${icon.name}" and "${wanted.get(name)!.name}" have the same emoji name.`);
    wanted.set(name, icon);
  }
  const listed = await call(options, 'GET') as { items?: { id: string; name: string }[] };
  if (!Array.isArray(listed.items)) throw new Error('Discord returned an unexpected emoji list.');
  const existing = new Map(listed.items.map((emoji) => [emoji.name, emoji.id]));
  const missing = [...wanted.keys()].filter((name) => !existing.has(name));
  if (existing.size + missing.length > MAX_EMOJIS) throw new Error(`This needs ${missing.length} new emojis, but the application only has room for ${MAX_EMOJIS - existing.size}.`);

  const ids: Record<string, string> = {};
  const created: string[] = [];
  const reused: string[] = [];
  let done = 0;
  for (const [name, icon] of wanted) {
    let id = existing.get(name);
    if (id) reused.push(icon.name);
    else {
      const png = Buffer.from(await readPng(icon));
      if (png.length > MAX_BYTES || !png.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) throw new Error(`The image for "${icon.name}" is not a PNG of 256 KiB or less.`);
      const emoji = await call(options, 'POST', { name, image: `data:image/png;base64,${png.toString('base64')}` }) as { id: string };
      id = emoji.id;
      created.push(icon.name);
    }
    ids[icon.name] = id;
    onProgress?.(++done, wanted.size, icon);
  }
  return { emojis: new EmojiMap(ids), created, reused };
}

async function call({ applicationId, token, fetch: send = fetch, wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); }) }: SyncOptions, method: 'GET' | 'POST', body?: object): Promise<unknown> {
  for (let attempt = 1; ; attempt++) {
    const response = await send(`${API}/applications/${applicationId}/emojis`, {
      method, redirect: 'error', signal: AbortSignal.timeout(30_000),
      headers: { authorization: `Bot ${token}`, 'user-agent': 'DiscordBot (@destructwar/icons, 0.1.0)', ...(body ? { 'content-type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (response.ok) return response.json();
    const details = await response.json().catch(() => ({})) as { message?: string; retry_after?: number };
    if (attempt < 5 && (response.status === 429 || response.status >= 500)) {
      await wait(response.status === 429 ? Math.ceil((details.retry_after ?? Number(response.headers.get('retry-after') ?? 1)) * 1000) + 50 : 500 * 2 ** attempt);
      continue;
    }
    throw new Error(`Discord refused the request (${response.status}${details.message ? `: ${details.message}` : ''}).`);
  }
}
