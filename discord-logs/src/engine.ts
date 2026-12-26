import { setTimeout as sleep } from 'node:timers/promises';
import { type CardSpec, type Interface, LINE, type Person, cut, plain } from '@destructwar/discord-ui';
import { redactSecrets } from '@destructwar/security';
import { type Guild, PermissionFlagsBits, type SendableChannels, time } from 'discord.js';
import { type LogTemplate, TEMPLATES } from './templates.js';

export interface LogDetails {
  /** The one person this log is about. */
  person?: Person | undefined;
  /** Replaces the action of the template. */
  action?: string | undefined;
  /** Label and value, for facts such as a channel. Values are Discord markdown, so pass text from members through `plain`. */
  fields?: readonly (readonly [label: string, value: string | false | null | undefined])[];
  /** Text a member wrote, shown exactly as written. */
  text?: string | undefined;
  at?: number;
  /** The same key is logged once within `repeatMs`. */
  key?: string;
  /** Discord did not say clearly who acted. The log says so instead of naming somebody. */
  unconfirmed?: boolean;
}
export interface LogEntry extends LogDetails { event: string; template: LogTemplate; at: number }

export interface LogEngineOptions<T extends Record<string, LogTemplate>> {
  ui: Interface;
  /** Channel ID for a category in a server, or nothing to skip the log. Read for every log, so changes apply at once. */
  channel: (guildId: string, category: string) => string | null | undefined;
  templates?: T;
  /** `identity`: one card for each event. `timeline`: events that happen close together share one card. */
  design?: 'identity' | 'timeline';
  timestamps?: boolean;
  /** Texts for another language. */
  labels?: Partial<typeof LABELS>;
  /** Logs waiting for one channel. When it is full, the oldest is dropped. */
  queueLimit?: number;
  repeatMs?: number;
  /** How long a timeline collects events. */
  collectMs?: number;
  retryMs?: number;
  onError?: (error: unknown, entry: LogEntry) => void;
}
const LABELS = { username: 'Username', member: 'Member', id: 'User ID', unconfirmed: 'Discord did not confirm who did this.', timeline: 'Activity' };
const REQUIRED = PermissionFlagsBits.ViewChannel | PermissionFlagsBits.SendMessages;
interface Queue { entries: LogEntry[]; running?: Promise<void> }

/** Sends compact activity logs in order, with one queue for each channel. A log never delays or breaks what it describes. */
export class LogEngine<T extends Record<string, LogTemplate> = typeof TEMPLATES> {
  readonly templates: T;
  /** Logs that were not delivered since the start. */
  dropped = 0;
  private readonly options: Required<Omit<LogEngineOptions<T>, 'templates' | 'labels' | 'onError'>> & Pick<LogEngineOptions<T>, 'onError'>;
  private readonly labels: typeof LABELS;
  private readonly queues = new Map<string, Queue>();
  private readonly recent = new Map<string, number>();
  private closing = false;

  constructor({ templates, labels, ...options }: LogEngineOptions<T>) {
    this.templates = templates ?? (TEMPLATES as unknown as T);
    this.labels = { ...LABELS, ...labels };
    this.options = { design: 'identity', timestamps: true, queueLimit: 100, repeatMs: 10_000, collectMs: 2000, retryMs: 1000, ...options };
  }

  /** The channel for a category, when it exists and the bot may write there. */
  destination(guild: Guild, category: string): SendableChannels | undefined {
    const channel = guild.channels.cache.get(this.options.channel(guild.id, category) ?? '');
    const me = guild.members.me;
    return channel?.isSendable() && me && channel.permissionsFor(me).has(REQUIRED) ? channel : undefined;
  }

  /** Queues a log. Returns false when there is no channel for it or it was logged already. */
  send(guild: Guild, event: keyof T & string, details: LogDetails = {}): boolean {
    const template = this.templates[event];
    if (!template) throw new RangeError(`There is no log template "${event}".`);
    const channel = this.closing ? undefined : this.destination(guild, template.category);
    if (!channel || (details.key !== undefined && this.repeated(`${guild.id}:${event}:${details.key}`))) return false;
    let queue = this.queues.get(channel.id);
    if (!queue) this.queues.set(channel.id, queue = { entries: [] });
    if (queue.entries.length >= this.options.queueLimit) { queue.entries.shift(); this.dropped += 1; }
    queue.entries.push({ ...details, event, template, at: details.at ?? Date.now() });
    queue.running ??= this.drain(channel, queue);
    return true;
  }
  private repeated(key: string): boolean {
    const now = Date.now();
    for (const [old, at] of this.recent) { if (now - at < this.options.repeatMs && this.recent.size < 5000) break; this.recent.delete(old); }
    if (this.recent.has(key)) return true;
    this.recent.set(key, now);
    return false;
  }

  private async drain(channel: SendableChannels, queue: Queue): Promise<void> {
    const timeline = this.options.design === 'timeline';
    // Also lets events of the same moment arrive before the first card is drawn.
    await sleep(timeline && !this.closing ? this.options.collectMs : 0);
    while (queue.entries.length) {
      const entries = queue.entries.splice(0, timeline ? 10 : 1);
      try { await this.deliver(channel, entries); } catch (error) { this.dropped += entries.length; for (const entry of entries) this.options.onError?.(error, entry); }
    }
    this.queues.delete(channel.id);
  }
  /** discord.js waits for rate limits itself. Only temporary server errors are tried again. */
  private async deliver(channel: SendableChannels, entries: readonly LogEntry[]): Promise<void> {
    const message = this.options.ui.message(this.options.design === 'timeline' ? this.timeline(entries) : this.card(entries[0]!));
    for (let attempt = 1; ; attempt += 1) {
      try { await channel.send(message); return; } catch (error) {
        if (attempt === 3 || !((error as { status?: number }).status! >= 500)) throw error;
        await sleep(this.options.retryMs * 2 ** (attempt - 1));
      }
    }
  }

  private action(entry: LogEntry): string { return entry.action ?? entry.template.action ?? ''; }
  private text(entry: LogEntry, max: number): string | undefined { return entry.text ? plain(redactSecrets(cut(entry.text, max * 2)), max) : undefined; }

  /** One event: who, what happened, and when. */
  card(entry: LogEntry): CardSpec {
    const { ui, timestamps } = this.options; const { template, person } = entry; const text = this.text(entry, 900);
    const facts = [this.action(entry), entry.fields && ui.fields(entry.fields), entry.unconfirmed && `-# ${this.labels.unconfirmed}`].filter(Boolean).join('\n');
    return {
      ...(template.tone && { tone: template.tone }),
      parts: [ui.heading(template.icon, template.title), LINE, person && ui.identity(person, this.labels), facts, text && LINE, text, timestamps && LINE, timestamps && `-# ${time(Math.floor(entry.at / 1000), 'f')}`],
    };
  }
  /** Several events, oldest first, one line each. */
  timeline(entries: readonly LogEntry[]): CardSpec {
    const { icons } = this.options.ui;
    const line = (entry: LogEntry) => `${this.options.timestamps ? `${time(Math.floor(entry.at / 1000), 'T')} ` : ''}${icons.text(entry.template.icon)}**${entry.template.title}**\n-# ${[entry.person && `<@${entry.person.id}> \`${entry.person.id}\``, this.action(entry), entry.unconfirmed && this.labels.unconfirmed].filter(Boolean).join(' · ')}`;
    return { parts: [`### ${this.labels.timeline}`, LINE, cut(entries.map(line).join('\n'), 3800)] };
  }

  /** Waits until every queued log was sent or given up. */
  async flush(): Promise<void> { while (this.queues.size) await Promise.all([...this.queues.values()].map(({ running }) => running)); }
  /** Sends what is waiting and refuses new logs. */
  async close(): Promise<void> { this.closing = true; await this.flush(); }
}
