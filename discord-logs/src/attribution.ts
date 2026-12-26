import { setTimeout as sleep } from 'node:timers/promises';
import { AuditLogEvent, type GuildAuditLogsEntry } from 'discord.js';

interface Seen { key: string; executorId: string | null; at: number }
export interface AttributionOptions {
  /** How long to wait for Discord's audit log, before and after an event. */
  waitMs?: number;
  now?: () => number;
}

/**
 * Finds out who caused an event that arrives without a name, such as a deleted message.
 *
 * Discord announces these audit log entries separately from the event. An answer is given only when entries and events
 * match one to one. In every other case the answer is `undefined`, never a guess.
 */
export class Attribution {
  private readonly entries: Seen[] = [];
  private readonly requests: { key: string; at: number }[] = [];
  private readonly waitMs: number;
  private readonly now: () => number;
  constructor({ waitMs = 1500, now = Date.now }: AttributionOptions = {}) { this.waitMs = waitMs; this.now = now; }

  static key(guildId: string, action: AuditLogEvent, targetId: string | null, channelId?: string): string { return [guildId, action, targetId, channelId ?? ''].join(':'); }

  /** Call this for every `guildAuditLogEntryCreate`. */
  record(guildId: string, entry: GuildAuditLogsEntry): void {
    const extra = entry.extra as { channel?: { id: string } } | null;
    this.forget();
    this.entries.push({ key: Attribution.key(guildId, entry.action, entry.targetId, extra?.channel?.id), executorId: entry.executorId, at: this.now() });
  }

  /** The ID of the member who acted, or `undefined` when Discord does not say so clearly. */
  async find(key: string): Promise<string | undefined> {
    const request = { key, at: this.now() };
    this.requests.push(request);
    // Twice, so every event that could belong to the same entry is known as well.
    await sleep(this.waitMs * 2);
    const near = <T extends { key: string; at: number }>(list: readonly T[]) => list.filter((item) => item.key === key && Math.abs(item.at - request.at) <= this.waitMs);
    const entries = near(this.entries);
    if (entries.length !== near(this.requests).length) return undefined;
    const names = new Set(entries.map(({ executorId }) => executorId));
    return names.size === 1 ? [...names][0] ?? undefined : undefined;
  }

  private forget(): void {
    const oldest = this.now() - this.waitMs * 4;
    for (const list of [this.entries, this.requests]) { const keep = list.findIndex(({ at }) => at >= oldest); list.splice(0, keep === -1 ? list.length : keep); }
  }
}
