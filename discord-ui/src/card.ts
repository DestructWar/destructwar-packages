import {
  ActionRowBuilder, type AttachmentBuilder, ButtonBuilder, ButtonStyle, ChannelSelectMenuBuilder, type ChannelType, ContainerBuilder, MediaGalleryBuilder, MessageFlags,
  RoleSelectMenuBuilder, SectionBuilder, SeparatorBuilder, SeparatorSpacingSize, StringSelectMenuBuilder, TextDisplayBuilder, ThumbnailBuilder, UserSelectMenuBuilder, escapeMarkdown,
} from 'discord.js';
import type { IconSet } from './icons.js';
import { validateComponentsV2 } from './validate.js';

/** Restrained accents. Most cards use none. */
export const TONES = { silver: 0xb8b8b8, red: 0x9b4a4a, green: 0x5c8a6b, amber: 0xb08d4a } as const;
export type Tone = keyof typeof TONES;

export interface ButtonSpec {
  /** Custom ID. Leave it out for a link. */
  id?: string;
  url?: string;
  label: string;
  icon?: string;
  /** Shows only the icon. The label is used until the icon is uploaded. */
  iconOnly?: boolean;
  style?: 'primary' | 'secondary' | 'success' | 'danger';
  disabled?: boolean;
}
export interface OptionSpec { value: string; label: string; description?: string; icon?: string; selected?: boolean }
interface MenuSpec { id: string; placeholder?: string; min?: number; max?: number; disabled?: boolean }
export interface SelectSpec extends MenuSpec { options: readonly OptionSpec[] }
export interface PickSpec extends MenuSpec { selected?: readonly string[] }
export interface ChannelPickSpec extends PickSpec { types?: readonly ChannelType[] }

/** A line across the card. */
export const LINE = Symbol('line');
/** Empty space between parts. */
export const SPACE = Symbol('space');
export type Part =
  | string | typeof LINE | typeof SPACE | false | null | undefined
  /** Text with an image or button at the right. `thumbnail` is an icon name or an address. */
  | { text: string; thumbnail: string; alt?: string }
  | { text: string; button: ButtonSpec }
  | { buttons: readonly (ButtonSpec | false | undefined)[] }
  | { select: SelectSpec } | { users: PickSpec } | { roles: PickSpec } | { channels: ChannelPickSpec }
  | { images: readonly { url: string; alt?: string }[] };
export interface CardSpec { tone?: Tone; parts: readonly Part[] }

/** What `send`, `reply`, `edit` and `update` accept. */
export interface UiMessage {
  components: ContainerBuilder[];
  flags: MessageFlags.IsComponentsV2;
  /** Mentions are shown but notify nobody, unless `notify` lists them. */
  allowedMentions: { parse: []; users?: string[]; roles?: string[] };
  files: AttachmentBuilder[];
  /** Removes files of the previous version when a message is edited. */
  attachments: [];
}
export interface MessageOptions { notify?: { users?: string[]; roles?: string[] }; files?: AttachmentBuilder[] }

const styles = { primary: ButtonStyle.Primary, secondary: ButtonStyle.Secondary, success: ButtonStyle.Success, danger: ButtonStyle.Danger } as const;

/** Shortens text to a number of characters without splitting a surrogate pair. */
export function cut(text: string, max: number): string {
  if (text.length <= max) return text;
  const end = /[\uD800-\uDBFF]/.test(text[max - 2] ?? '') ? max - 2 : max - 1;
  return `${text.slice(0, end)}…`;
}
/** Shows text from members exactly as written: no markdown, headings, lists, links or mentions. */
export function plain(text: string, max = 1000): string {
  return escapeMarkdown(cut(text.replace(/[\u0000-\u0008\u000B-\u001F\u007F\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, ''), max), { heading: true, bulletedList: true, numberedList: true, maskedLink: true })
    .replace(/<(?=[@#:/at])/g, '\\<').replace(/^(\s*)(>|-#)/gm, '$1\\$2').replace(/(https?):\/\//g, '$1\\://');
}

/** Builds cards from short descriptions, with icons from one `IconSet`. */
export class CardBuilder {
  constructor(readonly icons: IconSet) {}

  button(spec: ButtonSpec): ButtonBuilder {
    const button = new ButtonBuilder().setDisabled(spec.disabled ?? false);
    const emoji = this.icons.component(spec.icon);
    if (emoji) button.setEmoji(emoji);
    if (!spec.iconOnly || !emoji) button.setLabel(cut(spec.label, 80));
    return spec.url ? button.setStyle(ButtonStyle.Link).setURL(spec.url) : button.setStyle(styles[spec.style ?? 'secondary']).setCustomId(spec.id ?? '');
  }

  private menu<T extends StringSelectMenuBuilder | UserSelectMenuBuilder | RoleSelectMenuBuilder | ChannelSelectMenuBuilder>(menu: T, spec: MenuSpec): ActionRowBuilder<T> {
    menu.setCustomId(spec.id).setMinValues(spec.min ?? 1).setMaxValues(spec.max ?? 1).setDisabled(spec.disabled ?? false);
    if (spec.placeholder) menu.setPlaceholder(cut(spec.placeholder, 150));
    return new ActionRowBuilder<T>().addComponents(menu);
  }

  card({ tone, parts }: CardSpec, files: AttachmentBuilder[] = []): ContainerBuilder {
    const card = new ContainerBuilder();
    if (tone) card.setAccentColor(TONES[tone]);
    const display = (text: string) => new TextDisplayBuilder().setContent(text);
    for (const part of parts) {
      if (!part) continue;
      if (typeof part === 'string') card.addTextDisplayComponents(display(part));
      else if (typeof part === 'symbol') card.addSeparatorComponents(new SeparatorBuilder().setDivider(part === LINE).setSpacing(SeparatorSpacingSize.Small));
      else if ('thumbnail' in part) {
        const address = /^(?:https:|attachment:)/.test(part.thumbnail);
        if (!address && !files.some((file) => file.name === `${part.thumbnail}.png`)) files.push(this.icons.file(part.thumbnail));
        const thumbnail = new ThumbnailBuilder().setURL(address ? part.thumbnail : `attachment://${part.thumbnail}.png`);
        if (part.alt) thumbnail.setDescription(cut(part.alt, 1024));
        card.addSectionComponents(new SectionBuilder().addTextDisplayComponents(display(part.text)).setThumbnailAccessory(thumbnail));
      } else if ('button' in part) card.addSectionComponents(new SectionBuilder().addTextDisplayComponents(display(part.text)).setButtonAccessory(this.button(part.button)));
      else if ('buttons' in part) {
        const buttons = part.buttons.filter((spec) => !!spec).map((spec) => this.button(spec));
        for (let i = 0; i < buttons.length; i += 5) card.addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(buttons.slice(i, i + 5)));
      } else if ('select' in part) {
        if (part.select.options.length > 25) throw new RangeError(`The menu "${part.select.id}" has ${part.select.options.length} options. Discord allows 25, so split it into pages.`);
        const menu = new StringSelectMenuBuilder().addOptions(part.select.options.map((option) => {
          const emoji = this.icons.component(option.icon);
          return { value: option.value, label: cut(option.label, 100), ...(option.description && { description: cut(option.description, 100) }), ...(emoji && { emoji }), default: option.selected ?? false };
        }));
        card.addActionRowComponents(this.menu(menu, { ...part.select, max: Math.min(part.select.max ?? 1, part.select.options.length) }));
      } else if ('users' in part) card.addActionRowComponents(this.menu(new UserSelectMenuBuilder().setDefaultUsers([...(part.users.selected ?? [])]), part.users));
      else if ('roles' in part) card.addActionRowComponents(this.menu(new RoleSelectMenuBuilder().setDefaultRoles([...(part.roles.selected ?? [])]), part.roles));
      else if ('channels' in part) {
        const menu = new ChannelSelectMenuBuilder().setDefaultChannels([...(part.channels.selected ?? [])]);
        if (part.channels.types) menu.setChannelTypes(part.channels.types as never);
        card.addActionRowComponents(this.menu(menu, part.channels));
      } else card.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(part.images.map(({ url, alt }) => ({ media: { url }, ...(alt && { description: cut(alt, 1024) }) }))));
    }
    return card;
  }

  /** A complete message. Throws when Discord would refuse it, with the place of every problem. */
  message(cards: CardSpec | readonly CardSpec[], { notify, files = [] }: MessageOptions = {}): UiMessage {
    const uploads = [...files];
    const components = [cards].flat().map((spec) => this.card(spec as CardSpec, uploads));
    const { issues } = validateComponentsV2(components.map((component) => component.toJSON()));
    if (issues.length) throw new RangeError(`Discord would refuse this message: ${issues.slice(0, 5).map(({ path, message }) => `${path} ${message}`).join('; ')}`);
    return {
      components, flags: MessageFlags.IsComponentsV2, files: uploads, attachments: [],
      allowedMentions: { parse: [], ...(notify?.users && { users: notify.users }), ...(notify?.roles && { roles: notify.roles }) },
    };
  }
}

/** The components of a message with every button and menu disabled, for controls that expired. Links stay usable. */
export function disableControls(components: readonly { toJSON(): unknown }[]): unknown[] {
  const visit = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(visit);
    if (typeof value !== 'object' || value === null) return value;
    const node = Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, ['components', 'accessory'].includes(key) ? visit(entry) : entry]));
    return node.custom_id !== undefined && [2, 3, 5, 6, 7, 8].includes(node.type as number) ? { ...node, disabled: true } : node;
  };
  return components.map((component) => visit(component.toJSON()));
}
