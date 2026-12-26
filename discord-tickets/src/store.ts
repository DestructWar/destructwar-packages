import type { Database } from '@destructwar/discord-control';

/** Tables of the ticket system. A released step never changes; new ones are added at the end. */
export const MIGRATIONS = [`
CREATE TABLE ticket_types (
  id INTEGER PRIMARY KEY, guild_id TEXT NOT NULL, label TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', category_id TEXT, role_id TEXT, position INTEGER NOT NULL, UNIQUE (guild_id, label)
);
CREATE TABLE tickets (
  id INTEGER PRIMARY KEY, guild_id TEXT NOT NULL, number INTEGER NOT NULL, type_id INTEGER, type_label TEXT NOT NULL, owner_id TEXT NOT NULL, channel_id TEXT UNIQUE, message_id TEXT,
  state TEXT NOT NULL CHECK (state IN ('creating', 'open', 'closed', 'deleted')), claimed_by TEXT, opened_at INTEGER NOT NULL, claimed_at INTEGER, closed_at INTEGER, closed_by TEXT, active_at INTEGER NOT NULL, warned_at INTEGER,
  rating INTEGER CHECK (rating BETWEEN 1 AND 5), UNIQUE (guild_id, number)
);
CREATE INDEX tickets_owner ON tickets (guild_id, owner_id, state);
CREATE INDEX tickets_state ON tickets (state, active_at);
CREATE TABLE transcripts (ticket_id INTEGER PRIMARY KEY REFERENCES tickets (id) ON DELETE CASCADE, html BLOB NOT NULL, messages INTEGER NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL);
CREATE INDEX transcripts_expiry ON transcripts (expires_at);
`];

export interface TicketType { id: number; guild_id: string; label: string; description: string; category_id: string | null; role_id: string | null; position: number }
export interface Ticket {
  id: number; guild_id: string; number: number; type_id: number | null; type_label: string; owner_id: string; channel_id: string | null; message_id: string | null; state: 'creating' | 'open' | 'closed' | 'deleted';
  claimed_by: string | null; opened_at: number; claimed_at: number | null; closed_at: number | null; closed_by: string | null; active_at: number; warned_at: number | null; rating: number | null;
}
export interface TicketStatistics { opened: number; open: number; closed: number; averageRating: number | null; ratings: number; averageClaimMs: number | null; averageDurationMs: number | null; staff: { userId: string; tickets: number; rating: number | null }[] }

export class TicketStore {
  constructor(private readonly db: Database) { db.migrate('tickets', MIGRATIONS); }

  types(guildId: string): TicketType[] { return this.db.all('SELECT * FROM ticket_types WHERE guild_id = ? ORDER BY position, id', guildId); }
  type(guildId: string, id: number): TicketType | undefined { return this.db.get('SELECT * FROM ticket_types WHERE guild_id = ? AND id = ?', guildId, id); }
  /** Undefined when the name is taken or the server has 25 types, the limit of a Discord menu. */
  addType(guildId: string, label: string): number | undefined {
    return this.db.transaction(() => { const count = this.types(guildId).length; if (count >= 25) return undefined; const { changes, lastInsertRowid } = this.db.run('INSERT OR IGNORE INTO ticket_types (guild_id, label, position) VALUES (?, ?, ?)', guildId, label, count); return changes ? Number(lastInsertRowid) : undefined; });
  }
  changeType(guildId: string, id: number, column: 'description' | 'category_id' | 'role_id', value: string | null): void { this.db.run({ description: 'UPDATE ticket_types SET description = ? WHERE guild_id = ? AND id = ?', category_id: 'UPDATE ticket_types SET category_id = ? WHERE guild_id = ? AND id = ?', role_id: 'UPDATE ticket_types SET role_id = ? WHERE guild_id = ? AND id = ?' }[column], value, guildId, id); }
  removeType(guildId: string, id: number): void { this.db.run('DELETE FROM ticket_types WHERE guild_id = ? AND id = ?', guildId, id); }

  get(id: number, guildId: string): Ticket | undefined { return this.db.get('SELECT * FROM tickets WHERE id = ? AND guild_id = ?', id, guildId); }
  byChannel(channelId: string): Ticket | undefined { return this.db.get('SELECT * FROM tickets WHERE channel_id = ?', channelId); }
  openOf(guildId: string, ownerId: string): Ticket[] { return this.db.all("SELECT * FROM tickets WHERE guild_id = ? AND owner_id = ? AND state = 'open'", guildId, ownerId); }
  /** Takes a number and a place before the channel exists, so two presses cannot pass the limit together. */
  reserve(type: TicketType, ownerId: string, limit: number): Ticket | undefined {
    return this.db.transaction(() => {
      if (this.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM tickets WHERE guild_id = ? AND owner_id = ? AND state IN ('creating', 'open')", type.guild_id, ownerId)!.n >= limit) return undefined;
      const number = (this.db.get<{ n: number | null }>('SELECT MAX(number) AS n FROM tickets WHERE guild_id = ?', type.guild_id)!.n ?? 0) + 1; const now = Date.now();
      const { lastInsertRowid } = this.db.run("INSERT INTO tickets (guild_id, number, type_id, type_label, owner_id, state, opened_at, active_at) VALUES (?, ?, ?, ?, ?, 'creating', ?, ?)", type.guild_id, number, type.id, type.label, ownerId, now, now);
      return this.get(Number(lastInsertRowid), type.guild_id);
    });
  }
  opened(id: number, channelId: string, messageId: string): void { this.db.run("UPDATE tickets SET state = 'open', channel_id = ?, message_id = ? WHERE id = ?", channelId, messageId, id); }
  discard(id: number): void { this.db.run("DELETE FROM tickets WHERE id = ? AND state = 'creating'", id); }
  /** Reservations that a crash interrupted. */
  discardUnfinished(): number { return this.db.run("DELETE FROM tickets WHERE state = 'creating'").changes; }
  claim(id: number, userId: string): boolean { return this.db.run("UPDATE tickets SET claimed_by = ?, claimed_at = ? WHERE id = ? AND state = 'open' AND claimed_by IS NULL", userId, Date.now(), id).changes === 1; }
  transfer(id: number, userId: string): boolean { return this.db.run("UPDATE tickets SET claimed_by = ?, claimed_at = COALESCE(claimed_at, ?) WHERE id = ? AND state = 'open' AND claimed_by IS NOT ?", userId, Date.now(), id, userId).changes === 1; }
  close(id: number, userId: string): boolean { return this.db.run("UPDATE tickets SET state = 'closed', closed_at = ?, closed_by = ? WHERE id = ? AND state = 'open'", Date.now(), userId, id).changes === 1; }
  reopen(id: number): boolean { const now = Date.now(); return this.db.run("UPDATE tickets SET state = 'open', closed_at = NULL, closed_by = NULL, active_at = ?, warned_at = NULL WHERE id = ? AND state = 'closed'", now, id).changes === 1; }
  deleted(id: number): boolean { return this.db.run("UPDATE tickets SET state = 'deleted', closed_at = COALESCE(closed_at, ?), channel_id = NULL WHERE id = ? AND state <> 'deleted'", Date.now(), id).changes === 1; }
  rate(id: number, rating: number): boolean { return this.db.run("UPDATE tickets SET rating = ? WHERE id = ? AND rating IS NULL AND state <> 'open'", rating, id).changes === 1; }
  touch(channelId: string): void { this.db.run("UPDATE tickets SET active_at = ?, warned_at = NULL WHERE channel_id = ? AND state = 'open'", Date.now(), channelId); }
  warned(id: number): void { this.db.run('UPDATE tickets SET warned_at = ? WHERE id = ?', Date.now(), id); }
  /** Open and closed tickets that still have a channel. */
  living(guildId: string): Ticket[] { return this.db.all("SELECT * FROM tickets WHERE guild_id = ? AND state IN ('open', 'closed') ORDER BY number", guildId); }

  saveTranscript(id: number, html: Buffer, messages: number, expiresAt: number): void { this.db.run('INSERT OR REPLACE INTO transcripts VALUES (?, ?, ?, ?, ?)', id, html, messages, Date.now(), expiresAt); }
  transcript(id: number): { html: Buffer; messages: number } | undefined { return this.db.get('SELECT html, messages FROM transcripts WHERE ticket_id = ? AND expires_at > ?', id, Date.now()); }
  removeExpired(): number { return this.db.run('DELETE FROM transcripts WHERE expires_at <= ?', Date.now()).changes; }

  statistics(guildId: string, since = 0): TicketStatistics {
    const row = this.db.get<{ opened: number; open: number | null; closed: number | null; rating: number | null; ratings: number; claim: number | null; duration: number | null }>("SELECT COUNT(*) AS opened, SUM(state = 'open') AS open, SUM(state IN ('closed', 'deleted')) AS closed, AVG(rating) AS rating, COUNT(rating) AS ratings, AVG(claimed_at - opened_at) AS claim, AVG(closed_at - opened_at) AS duration FROM tickets WHERE guild_id = ? AND state <> 'creating' AND opened_at >= ?", guildId, since)!;
    const staff = this.db.all<{ userId: string; tickets: number; rating: number | null }>("SELECT claimed_by AS userId, COUNT(*) AS tickets, AVG(rating) AS rating FROM tickets WHERE guild_id = ? AND claimed_by IS NOT NULL AND opened_at >= ? GROUP BY claimed_by ORDER BY tickets DESC, rating DESC LIMIT 10", guildId, since);
    return { opened: row.opened, open: row.open ?? 0, closed: row.closed ?? 0, averageRating: row.rating, ratings: row.ratings, averageClaimMs: row.claim, averageDurationMs: row.duration, staff };
  }
}
