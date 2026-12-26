import type { GuildMember, PermissionResolvable } from 'discord.js';
import type { Database } from './database.js';
import { UserError } from './errors.js';
import type { Settings } from './settings.js';

/** `everyone`, members with a staff role, owners of the bot, or its main owner. Each level includes the next ones. */
export type AccessLevel = 'everyone' | 'staff' | 'owner' | 'main';
export interface AccessRule { level?: AccessLevel; /** Discord permissions that also open this. */ permissions?: PermissionResolvable }

const MESSAGES = { staff: 'Only staff can do this.', owner: 'Only the owners of this bot can do this.', main: 'Only the main owner can do this.' } as const;
export const STAFF_SETTING = 'staff.roles';

/** Decides who may do what. Nothing is cached, so a removed owner or role loses access at once. */
export class Access {
  /** The account that can add and remove owners. */
  mainOwnerId = '';
  constructor(private readonly db: Database, private readonly settings: Settings, private readonly configured: readonly string[] = []) {
    db.migrate('control.owners', ['CREATE TABLE owners (user_id TEXT PRIMARY KEY, added_by TEXT NOT NULL, added_at INTEGER NOT NULL) WITHOUT ROWID']);
    this.mainOwnerId = configured[0] ?? '';
  }
  owners(): string[] { return [...new Set([this.mainOwnerId, ...this.configured, ...this.db.all<{ user_id: string }>('SELECT user_id FROM owners ORDER BY added_at').map((row) => row.user_id)])].filter(Boolean); }
  /** Owners from the configuration cannot be removed on Discord. */
  isFixed(userId: string): boolean { return userId === this.mainOwnerId || this.configured.includes(userId); }
  isOwner(userId: string): boolean { return userId !== '' && (this.isFixed(userId) || this.db.get('SELECT 1 FROM owners WHERE user_id = ?', userId) !== undefined); }
  allows(member: GuildMember, { level = 'everyone', permissions }: AccessRule): boolean {
    if (level === 'everyone' || member.id === this.mainOwnerId) return true;
    if (permissions !== undefined && member.permissions.has(permissions)) return true;
    if (level === 'main') return false;
    return this.isOwner(member.id) || (level === 'staff' && this.settings.get<readonly string[]>(member.guild.id, STAFF_SETTING).some((id) => member.roles.cache.has(id)));
  }
  require(member: GuildMember, rule: AccessRule): void { if (!this.allows(member, rule)) throw new UserError(MESSAGES[rule.level as keyof typeof MESSAGES] ?? 'You cannot do this.'); }
  add(userId: string, addedBy: string): boolean { return !this.isOwner(userId) && this.db.run('INSERT OR IGNORE INTO owners VALUES (?, ?, ?)', userId, addedBy, Date.now()).changes === 1; }
  remove(userId: string): boolean { return this.db.run('DELETE FROM owners WHERE user_id = ?', userId).changes === 1; }
}
