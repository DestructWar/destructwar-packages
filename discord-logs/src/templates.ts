import type { Tone } from '@destructwar/discord-ui';

export interface LogTemplate {
  /** Name of an icon in the icon set. */
  icon: string;
  title: string;
  /** What the person did or what happened to them, in a few words. */
  action?: string;
  tone?: Tone;
  /** Decides the channel. */
  category: string;
}
const make = (category: string, icon: string, title: string, action: string, tone?: Tone): LogTemplate => ({ category, icon, title, action, ...(tone && { tone }) });

/** Built-in events. Pass your own to `LogEngine` to change or add some. */
export const TEMPLATES = {
  memberJoin: make('members', 'user-add', 'Member Joined', 'Joined the server.', 'green'),
  memberLeave: make('members', 'user-remove', 'Member Left', 'Left the server.'),
  memberKick: make('moderation', 'boot', 'Member Kicked', 'Was removed from the server.', 'red'),
  memberBan: make('moderation', 'ban', 'Member Banned', 'Was banned.', 'red'),
  memberUnban: make('moderation', 'user-check', 'Member Unbanned', 'The ban was lifted.', 'green'),
  memberTimeout: make('moderation', 'timer', 'Member Timed Out', 'Cannot speak for a while.', 'amber'),
  memberTimeoutEnd: make('moderation', 'user-clock', 'Timeout Ended', 'Can speak again.', 'green'),
  nickname: make('members', 'user-edit', 'Nickname Changed', 'Has a new nickname.'),
  rolesChanged: make('roles', 'role', 'Roles Changed', 'Has different roles.'),
  messageDelete: make('messages', 'message-remove', 'Message Deleted', 'A message was deleted.'),
  messageEdit: make('messages', 'message-edit', 'Message Edited', 'Edited a message.'),
  messageBulkDelete: make('messages', 'message-remove', 'Messages Deleted', 'Several messages were deleted.', 'amber'),
  voiceJoin: make('voice', 'voice-channel-check', 'Voice Joined', 'Joined a voice channel.'),
  voiceLeave: make('voice', 'voice-channel-remove', 'Voice Left', 'Left a voice channel.'),
  voiceMove: make('voice', 'voice-channel-move', 'Voice Moved', 'Changed the voice channel.'),
  channelCreate: make('server', 'channel-add', 'Channel Created', 'Created a channel.', 'green'),
  channelDelete: make('server', 'channel-remove', 'Channel Deleted', 'Deleted a channel.', 'red'),
  channelUpdate: make('server', 'channel-settings', 'Channel Changed', 'Changed a channel.'),
  roleCreate: make('server', 'role-add', 'Role Created', 'Created a role.', 'green'),
  roleDelete: make('server', 'role-remove', 'Role Deleted', 'Deleted a role.', 'red'),
  roleUpdate: make('server', 'role-settings', 'Role Changed', 'Changed a role.'),
} as const satisfies Record<string, LogTemplate>;
export type BuiltInEvent = keyof typeof TEMPLATES;
