import { randomBytes } from 'node:crypto';
import { type CardSpec, type Interface, disableControls } from '@destructwar/discord-ui';
import { RateLimiter } from '@destructwar/security';
import { type ButtonInteraction, type AnySelectMenuInteraction, type Interaction, LabelBuilder, type Message, MessageFlags, ModalBuilder, type ModalSubmitInteraction, RESTJSONErrorCodes as C, TextInputBuilder, TextInputStyle } from 'discord.js';
import type { Access, AccessRule } from './access.js';
import { UserError } from './errors.js';

export type ControlInteraction = ButtonInteraction<'cached'> | AnySelectMenuInteraction<'cached'> | ModalSubmitInteraction<'cached'>;
export interface RouteContext {
  interaction: ControlInteraction;
  args: string[];
  /** What was chosen in a menu. */
  values: string[];
  /** Text of a form field. */
  field(name?: string): string;
  /** Replaces the message the control belongs to. */
  show(card: CardSpec): Promise<void>;
  /** Shows a card only to this member. Inside a private message, it replaces that message. */
  secret(card: CardSpec): Promise<void>;
  /** Opens a form with one text field. */
  ask(id: string, title: string, label: string, options?: FormOptions): Promise<void>;
}
export interface FormOptions { value?: string; description?: string; max?: number; min?: number; long?: boolean; optional?: boolean }
export type RouteHandler = (context: RouteContext) => unknown;
export interface RouterOptions {
  ui: Interface; access: Access;
  /** How long the controls of a member's panel work. Controls for everybody have no limit. */
  panelMs?: number;
  limit?: { limit: number; windowMs: number };
  onError?: (error: unknown, details: { reference: string; source: string }) => void;
}

export function parseId(id: string): { route: string; userId: string | undefined; issuedAt: number; args: string[] } | undefined {
  const [route, userId = '', issued = '', ...args] = id.split('|');
  if (!route || !(userId === '*' || /^\d{17,20}$/.test(userId)) || !/^[0-9a-z]{5,8}$/.test(issued)) return undefined;
  return { route, userId: userId === '*' ? undefined : userId, issuedAt: Number.parseInt(issued, 36) * 1000, args };
}

/** The one entrance for buttons, menus and forms. It checks the member, the age of the panel, the access and the rate before a handler runs. */
export class Router {
  private readonly routes = new Map<string, { rule: AccessRule; run: RouteHandler }>();
  private readonly tokens = new Map<string, { userId: string; expires: number; run: RouteHandler }>();
  private readonly panels = new Map<string, { message: Message; expires: number }>();
  private readonly seen = new Set<string>();
  readonly limiter: RateLimiter;
  private readonly panelMs: number;
  private timer: NodeJS.Timeout | undefined;
  constructor(private readonly options: RouterOptions) {
    this.panelMs = options.panelMs ?? 10 * 60_000;
    this.limiter = new RateLimiter(options.limit ?? { limit: 12, windowMs: 10_000 });
    this.on('confirm', {}, async (context) => {
      const entry = this.tokens.get(context.args[0] ?? '');
      if (!entry || entry.userId !== context.interaction.user.id || entry.expires < Date.now()) throw new UserError('This confirmation has expired. Try again.');
      this.tokens.delete(context.args[0]!);
      await entry.run(context);
    });
  }
  /** The rule is checked on every press, not only when a panel is opened. */
  on(route: string, rule: AccessRule, run: RouteHandler): this {
    if (!/^[a-z][a-z0-9-]*$/.test(route)) throw new Error(`"${route}" is not a valid route name.`);
    if (this.routes.has(route)) throw new Error(`The route "${route}" exists twice.`);
    this.routes.set(route, { rule, run });
    return this;
  }
  /** Custom ID for a control. Without a member, everybody can use it. */
  id(route: string, userId: string | undefined, ...args: (string | number)[]): string {
    const id = [route, userId ?? '*', Math.floor(Date.now() / 1000).toString(36), ...args].join('|');
    if (id.length > 100) throw new RangeError(`The custom ID "${route}" is longer than 100 characters.`);
    return id;
  }
  /** A card that asks before `run`. Its button works once, for this member, for one minute. */
  confirm(userId: string, { title, text, label, icon, cancel }: { title: string; text: string; label: string; icon?: string; cancel: string }, run: RouteHandler): CardSpec {
    for (const [token, { expires }] of this.tokens) if (expires < Date.now() || this.tokens.size >= 1000) this.tokens.delete(token);
    const token = randomBytes(12).toString('base64url');
    this.tokens.set(token, { userId, run, expires: Date.now() + 60_000 });
    return this.options.ui.confirm({ title, text, ...(icon && { icon }), confirm: { id: this.id('confirm', userId, token), label }, cancel: { id: cancel, label: 'Cancel' } });
  }

  /** False for an event that Discord delivered twice. */
  first(id: string): boolean {
    if (this.seen.has(id)) return false;
    this.seen.add(id);
    if (this.seen.size > 5000) this.seen.delete(this.seen.values().next().value!);
    return true;
  }
  /** Switches the controls of a panel off when nobody has used it for a while. */
  track(message: Message): void {
    this.panels.delete(message.id);
    if (this.panels.size >= 1000) this.panels.delete(this.panels.keys().next().value!);
    this.panels.set(message.id, { message, expires: Date.now() + this.panelMs });
    this.timer ??= setInterval(() => { void this.sweep(); }, 30_000).unref();
  }
  async sweep(now = Date.now()): Promise<void> {
    for (const [id, { message, expires }] of this.panels) {
      if (expires > now) break;
      this.panels.delete(id);
      await message.edit({ components: disableControls(message.components) as never, flags: MessageFlags.IsComponentsV2 }).catch(() => {});
    }
  }
  close(): void { clearInterval(this.timer); this.panels.clear(); this.tokens.clear(); }

  async handle(interaction: Interaction): Promise<void> {
    if (!(interaction.isMessageComponent() || interaction.isModalSubmit())) return;
    const id = parseId(interaction.customId); const route = id && this.routes.get(id.route);
    // Controls of other parts of the bot.
    if (!id || !route || !this.first(interaction.id)) return;
    const { ui, access } = this.options;
    try {
      if (!interaction.inCachedGuild()) throw new UserError('Use this in a server.');
      if (id.userId && id.userId !== interaction.user.id) throw new UserError('This panel belongs to another member.');
      const { allowed, retryAfterMs } = this.limiter.take(interaction.user.id);
      if (!allowed) throw new UserError(`Too many attempts. Wait ${Math.ceil(retryAfterMs / 1000)} seconds.`);
      if (id.userId && Date.now() - id.issuedAt > this.panelMs) {
        if (interaction.isModalSubmit()) throw new UserError('This panel has expired.');
        await interaction.update({ components: disableControls(interaction.message.components) as never, flags: MessageFlags.IsComponentsV2 });
        return;
      }
      access.require(interaction.member, route.rule);
      await route.run(this.context(interaction as ControlInteraction, id.args));
      const { message } = interaction;
      if (id.userId && message && !message.flags.has(MessageFlags.Ephemeral)) this.track(message);
    } catch (error) {
      const text = this.explain(error, id.route); if (!text) return;
      const message = { ...ui.message(ui.notice('error', text)), flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral } as const;
      await (interaction.deferred || interaction.replied ? interaction.followUp(message) : interaction.reply(message)).catch(() => {});
    }
  }
  /** Text for the member, or nothing when the message is gone. Unexpected errors go to `onError` under a reference. */
  explain(error: unknown, source: string): string | undefined {
    if (error instanceof UserError) return error.message;
    const { code } = error as { code?: unknown };
    if (code === C.UnknownMessage || code === C.UnknownInteraction) return undefined;
    if (code === C.MissingPermissions || code === C.MissingAccess) return 'Discord refused this: the bot is missing a permission here.';
    const reference = randomBytes(4).toString('hex');
    this.options.onError?.(error, { reference, source });
    return `Something went wrong. Reference: \`${reference}\``;
  }

  private context(interaction: ControlInteraction, args: string[]): RouteContext {
    const { ui } = this.options;
    const show = async (card: CardSpec) => {
      const message = ui.message(card);
      if (interaction.deferred || interaction.replied) await interaction.editReply(message);
      else if (interaction.isModalSubmit() && !interaction.isFromMessage()) await interaction.reply({ ...message, flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral });
      else await (interaction as ButtonInteraction).update(message);
    };
    return {
      interaction, args, values: interaction.isAnySelectMenu() ? [...interaction.values] : [], show,
      field: (name = 'value') => (interaction.isModalSubmit() ? interaction.fields.getTextInputValue(name).trim() : ''),
      secret: async (card) => {
        if (interaction.message?.flags.has(MessageFlags.Ephemeral) || interaction.deferred) { await show(card); return; }
        await interaction.reply({ ...ui.message(card), flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral });
      },
      ask: async (id, title, label, options = {}) => {
        if (interaction.isModalSubmit()) throw new Error('A form cannot open another form.');
        await interaction.showModal(form(id, title, label, options));
      },
    };
  }
}

/** A form with one text field called `value`. */
export function form(id: string, title: string, label: string, { value, description, max = 100, min, long = false, optional = false }: FormOptions = {}): ModalBuilder {
  const input = new TextInputBuilder().setCustomId('value').setStyle(long ? TextInputStyle.Paragraph : TextInputStyle.Short).setRequired(!optional).setMaxLength(max);
  if (value) input.setValue(value.slice(0, max));
  if (min) input.setMinLength(min);
  const field = new LabelBuilder().setLabel(label.slice(0, 45)).setTextInputComponent(input);
  if (description) field.setDescription(description.slice(0, 100));
  return new ModalBuilder().setCustomId(id).setTitle(title.slice(0, 45)).addLabelComponents(field);
}
