import { time } from 'discord.js';
import { type ButtonSpec, CardBuilder, type CardSpec, LINE, type OptionSpec, type Part, type Tone, cut, plain } from './card.js';

export interface Page<T> { items: T[]; page: number; pages: number; total: number }
/** One page of a list. A page outside the list becomes the nearest one, so old buttons keep working. */
export function paginate<T>(items: readonly T[], page: number, size: number): Page<T> {
  const pages = Math.max(1, Math.ceil(items.length / size));
  const current = Math.min(Math.max(Number.isInteger(page) ? page : 0, 0), pages - 1);
  return { items: items.slice(current * size, (current + 1) * size), page: current, pages, total: items.length };
}

export interface Person { id: string; username: string }
export interface LogSpec {
  icon: string;
  /** Short heading, such as "Member Banned". */
  title: string;
  tone?: Tone;
  /** Label and value. Empty values are left out. */
  fields?: readonly (readonly [label: string, value: string | false | null | undefined])[];
  /** One person with name, silent mention and ID. */
  person?: Person;
  /** Titled lists below the fields, such as the roles that were added. */
  sections?: readonly { title: string; text: string }[];
  text?: string;
  /** Reference shown before the time, such as "Case #00482". */
  reference?: string;
  at?: Date | number;
  /** Shows the icon as an image at the right instead of beside the title. */
  image?: boolean;
  buttons?: readonly ButtonSpec[];
}
export interface HelpCategory { id: string; label: string; icon: string; description?: string; commands: readonly { name: string; description: string }[] }
export interface HelpText { greeting: string; subtitle: string; prefix: string; commands: string; choose: string; empty: string; previous: string; next: string; home: string }
export interface SettingSpec { id: string; label: string; value: string; icon?: string; description?: string }

export class Interface extends CardBuilder {
  heading(icon: string | undefined, title: string, level: 2 | 3 = 3): string { return `${'#'.repeat(level)} ${this.icons.text(icon)}${title}`; }
  fields(entries: NonNullable<LogSpec['fields']>): string { return entries.filter(([, value]) => value).map(([label, value]) => `**${label} :** ${value as string}`).join('\n'); }

  /** Username, mention and ID of one person. The mention does not notify. */
  identity(person: Person, labels: { username?: string; member?: string; id?: string } = {}): string {
    return this.fields([[labels.username ?? 'Username', plain(person.username, 64)], [labels.member ?? 'Member', `<@${person.id}>`], [labels.id ?? 'User ID', `\`${person.id}\``]]);
  }

  /** A compact activity log. */
  log(spec: LogSpec): CardSpec {
    const at = spec.at ?? Date.now();
    const heading = this.heading(spec.image ? undefined : spec.icon, spec.title);
    const body = [spec.person && this.identity(spec.person), spec.fields && this.fields(spec.fields)].filter(Boolean).join('\n');
    return {
      ...(spec.tone && { tone: spec.tone }),
      parts: [
        spec.image ? { text: heading, thumbnail: spec.icon } : heading,
        ...(body ? [LINE, body] as Part[] : []),
        ...(spec.text ? [LINE, cut(spec.text, 1500)] as Part[] : []),
        ...(spec.sections ?? []).flatMap(({ title, text }): Part[] => [LINE, `**${title}**\n${cut(text, 900)}`]),
        LINE, `-# ${spec.reference ? `${spec.reference} · ` : ''}${time(Math.floor(Number(at) / 1000), 'f')}`,
        spec.buttons?.length ? { buttons: spec.buttons } : null,
      ],
    };
  }

  /** A short result: what happened, or what the member can do about a problem. */
  notice(kind: 'success' | 'error' | 'warning' | 'info', text: string, icon?: string): CardSpec {
    const looks = { success: ['check-circle', 'green'], error: ['close-circle', 'red'], warning: ['alert-circle', 'amber'], info: ['info-circle', undefined] } as const;
    const [name, tone] = looks[kind];
    return { ...(tone && { tone }), parts: [`${this.icons.text(icon ?? name)}${text}`] };
  }

  /** Asks before an action that is hard to undo. */
  confirm({ title, text, icon = 'alert-circle', confirm, cancel }: { title: string; text: string; icon?: string; confirm: ButtonSpec; cancel: ButtonSpec }): CardSpec {
    return { tone: 'amber', parts: [this.heading(icon, title), LINE, text, { buttons: [{ style: 'danger', ...confirm }, cancel] }] };
  }

  /** Previous and next buttons around the page number, or nothing for a single page. `id` receives the page to open. */
  pager({ page, pages }: Pick<Page<unknown>, 'page' | 'pages'>, id: (page: number) => string, labels: { previous: string; next: string } = { previous: 'Previous', next: 'Next' }): ButtonSpec[] {
    if (pages <= 1) return [];
    return [
      { id: id(page - 1), label: labels.previous, icon: 'chevron-left', iconOnly: true, disabled: page === 0 },
      { id: `${id(page)}:here`, label: `${page + 1} / ${pages}`, disabled: true },
      { id: id(page + 1), label: labels.next, icon: 'chevron-right', iconOnly: true, disabled: page >= pages - 1 },
    ];
  }

  /** The first page of a help menu. Counts come from the categories, so they are always current. */
  helpHome({ categories, prefix, text, logo, id }: { categories: readonly HelpCategory[]; prefix: string; text: HelpText; logo?: string; id: string }): CardSpec {
    const intro = `### ${text.greeting}\n${text.subtitle}`;
    const count = new Set(categories.flatMap((category) => category.commands.map((command) => command.name))).size;
    return { parts: [logo ? { text: intro, thumbnail: logo } : intro, LINE, `**${text.prefix} :** \`${prefix}\`\n**${text.commands} :** ${count}`, LINE, this.helpSelect(categories, text, id)] };
  }
  private helpSelect(categories: readonly HelpCategory[], text: HelpText, id: string, current?: string): Part {
    return { select: { id, placeholder: text.choose, options: categories.map((category) => ({ value: category.id, label: category.label, icon: category.icon, ...(category.description && { description: category.description }), selected: category.id === current })) } };
  }
  /** One category of a help menu. */
  helpCategory({ categories, current, page, size = 8, prefix, text, id, pageId, homeId }: { categories: readonly HelpCategory[]; current: string; page: number; size?: number; prefix: string; text: HelpText; id: string; pageId: (page: number) => string; homeId: string }): CardSpec {
    const category = categories.find((entry) => entry.id === current);
    if (!category) throw new RangeError('Unknown help category.');
    const shown = paginate(category.commands, page, size);
    return { parts: [
      this.heading(category.icon, category.label), LINE,
      shown.items.map((command) => `**\`${prefix}${command.name}\`**\n${command.description}`).join('\n') || text.empty,
      LINE, this.helpSelect(categories, text, id, current),
      { buttons: [...this.pager(shown, pageId, text), { id: homeId, label: text.home, icon: 'home', iconOnly: true }] },
    ] };
  }

  /** Current settings with a menu to change one of them. */
  settings({ title, icon, settings, id, placeholder, buttons }: { title: string; icon: string; settings: readonly SettingSpec[]; id: string; placeholder: string; buttons?: readonly ButtonSpec[] }): CardSpec {
    return { parts: [
      this.heading(icon, title), LINE, settings.map((setting) => `**${setting.label} :** ${setting.value}`).join('\n'), LINE,
      { select: { id, placeholder, options: settings.map((setting): OptionSpec => ({ value: setting.id, label: setting.label, ...(setting.icon && { icon: setting.icon }), ...(setting.description && { description: setting.description }) })) } },
      buttons?.length ? { buttons } : null,
    ] };
  }

  /** A greeting with a menu of things to manage. */
  manage({ title, icon, greeting, status, options, id, placeholder }: { title: string; icon: string; greeting: string; status?: string; options: readonly OptionSpec[]; id: string; placeholder: string }): CardSpec {
    return { parts: [{ text: `### ${title}\n${greeting}`, thumbnail: icon }, LINE, ...(status ? [status, LINE] as Part[] : []), { select: { id, placeholder, options } }] };
  }

  /** People with an optional note each, such as the owners of a bot. */
  people({ title, icon, people, empty, buttons }: { title: string; icon: string; people: readonly (Person & { note?: string })[]; empty: string; buttons?: readonly ButtonSpec[] }): CardSpec {
    return { parts: [
      this.heading(icon, title), LINE,
      people.map((person) => `<@${person.id}> ${plain(person.username, 64)}${person.note ? `\n-# ${person.note}` : ''}`).join('\n') || empty,
      buttons?.length ? { buttons } : null,
    ] };
  }

  /** Real account data with the member's own name as the heading. */
  profile({ name, username, avatar, fields, banner, buttons }: { name: string; username: string; avatar: string; fields: NonNullable<LogSpec['fields']>; banner?: string; buttons?: readonly ButtonSpec[] }): CardSpec {
    return { parts: [
      { text: `### ${plain(name, 64)}\n@${plain(username, 64)}`, thumbnail: avatar, alt: cut(`${name} avatar`, 100) }, LINE, this.fields(fields),
      banner && { images: [{ url: banner, alt: cut(`${name} banner`, 100) }] }, buttons?.length ? { buttons } : null,
    ] };
  }
}
