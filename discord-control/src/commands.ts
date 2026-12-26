import type { UiMessage } from '@destructwar/discord-ui';
import type { Guild, GuildMember, Message, SendableChannels } from 'discord.js';
import type { AccessRule } from './access.js';

export interface CommandContext {
  member: GuildMember; guild: Guild; channel: SendableChannels; message: Message<true>;
  /** Words after the command. Quotation marks keep words together. */
  args: string[];
  /** Everything after the command, unchanged. */
  text: string;
  /** Sends an answer. Its panel is switched off when nobody uses it for a while. */
  reply(message: UiMessage): Promise<Message<true>>;
}
export interface Command {
  name: string;
  aliases?: readonly string[];
  description: string;
  /** Group in the help menu. */
  category: string;
  access?: AccessRule;
  /** Milliseconds between two uses by one member. */
  cooldownMs?: number;
  /** Not shown in the help menu. */
  hidden?: boolean;
  run(context: CommandContext): unknown;
}
/** Changes from a configuration file: other names, or a command that is turned off. */
export type CommandOverrides = Record<string, { aliases?: readonly string[]; enabled?: boolean }>;

export function splitArguments(text: string): string[] { return [...text.matchAll(/"([^"]*)"|(\S+)/g)].map(([, quoted, word]) => quoted ?? word!); }

export class CommandRegistry {
  readonly commands = new Map<string, Command>();
  private readonly names = new Map<string, Command>();
  constructor(private readonly overrides: CommandOverrides = {}) {}
  add(...commands: readonly Command[]): this {
    for (const command of commands) {
      const { enabled = true, aliases = command.aliases ?? [] } = this.overrides[command.name] ?? {};
      if (!enabled) continue;
      for (const name of [command.name, ...aliases]) {
        const key = name.toLowerCase();
        if (!key || /\s/.test(key)) throw new Error(`"${name}" cannot be a command name.`);
        if (this.names.has(key)) throw new Error(`The command name "${name}" exists twice.`);
        this.names.set(key, command);
      }
      this.commands.set(command.name, { ...command, aliases });
    }
    return this;
  }
  /** The command a message asks for. */
  parse(content: string, prefix: string): { command: Command; text: string } | undefined {
    if (!prefix || !content.startsWith(prefix)) return undefined;
    const [, name = '', text = ''] = /^(\S*)\s*([\s\S]*)$/.exec(content.slice(prefix.length)) ?? [];
    const command = this.names.get(name.toLowerCase());
    return command && { command, text: text.trim() };
  }
}
