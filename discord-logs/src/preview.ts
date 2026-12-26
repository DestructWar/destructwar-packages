import type { LogEntry } from './engine.js';

interface Identity { setUsername(name: string): this; setMention(id: string): this; setUserId(id: string): this }
interface Embed { setTitle(text: string): this; setIcon(name: string): this; setIdentity(identity: never): this; setAction(text: string): this; setUnconfirmed(): this }
/** The part of `@destructwar/components-v3` that is used here. */
export interface V3Sdk<E extends Embed> { EmbedV3Builder: new () => E; IdentityBuilder: new () => Identity; iconCategories: Readonly<Record<string, readonly string[]>> }

/** V3 has its own icons. */
const ICONS: Record<string, string> = { memberJoin: 'member-join', memberLeave: 'member-leave', memberKick: 'member-leave', memberBan: 'member-ban', memberTimeout: 'member-timeout', messageDelete: 'message-delete', messageBulkDelete: 'message-bulk-delete' };

/** The same log as an experimental Components V3 design, for the V3 playground and renderer only. Discord cannot display it. */
export function previewV3<E extends Embed>(sdk: V3Sdk<E>, { event, template, person, action, unconfirmed }: LogEntry): E {
  const embed = new sdk.EmbedV3Builder().setTitle(template.title);
  const known = Object.values(sdk.iconCategories).flat();
  const icon = [ICONS[event] ?? '', template.icon, template.icon.replace(/-[a-z]+$/, '')].find((name) => known.includes(name));
  if (icon) embed.setIcon(icon);
  if (person) embed.setIdentity(new sdk.IdentityBuilder().setUsername(person.username).setMention(person.id) as never);
  if (action ?? template.action) embed.setAction((action ?? template.action)!);
  return unconfirmed ? embed.setUnconfirmed() : embed;
}
