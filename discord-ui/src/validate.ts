/**
 * Official Components V2 message components and their documented limits.
 * Source: https://docs.discord.com/developers/components/reference, checked on 2026-12-26.
 */
export interface OfficialComponent { type: number; id?: number; [field: string]: unknown }

export const ComponentType = {
  ActionRow: 1, Button: 2, StringSelect: 3, UserSelect: 5, RoleSelect: 6, MentionableSelect: 7, ChannelSelect: 8, Section: 9, TextDisplay: 10,
  Thumbnail: 11, MediaGallery: 12, File: 13, Separator: 14, Container: 17, Collapsible: 24, OverflowMenu: 25, MenuActionItem: 26,
} as const;
export const OFFICIAL_LIMITS = { components: 40, text: 4000 } as const;
export const IS_COMPONENTS_V2 = 1 << 15;

export interface Issue { path: string; message: string }
interface Walk { issues: Issue[]; components: number; text: number; customIds: Set<string>; ids: Set<number> }
type Rule = (value: unknown, path: string, walk: Walk) => void;
type Spec = Record<string, Rule | [required: Rule]>;

const T = ComponentType;
const selects = [T.StringSelect, T.UserSelect, T.RoleSelect, T.MentionableSelect, T.ChannelSelect];
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const rule = (test: (value: unknown) => boolean, message: string): Rule => (value, path, walk) => { if (!test(value)) walk.issues.push({ path, message }); };
const text = (min: number, max: number) => rule((v) => typeof v === 'string' && v.length >= min && v.length <= max, `must be text of ${min} to ${max} characters`);
const integer = (min: number, max: number) => rule((v) => Number.isInteger(v) && (v as number) >= min && (v as number) <= max, `must be a whole number from ${min} to ${max}`);
const boolean = rule((v) => typeof v === 'boolean', 'must be true or false');
const snowflake = rule((v) => typeof v === 'string' && /^\d{17,20}$/.test(v), 'must be a Discord ID');
const url = (protocols: string[], max = 2048) => rule((v) => typeof v === 'string' && v.length <= max && URL.canParse(v) && protocols.includes(new URL(v).protocol), `must be a ${protocols.join(', ')} URL of at most ${max} characters`);
const anything: Rule = () => {};
/** Values Discord adds to received messages. They stay flat, so their size and depth are limited. */
const simple = rule((v) => v === null || ['boolean', 'number'].includes(typeof v) || (typeof v === 'string' && v.length <= 2048), 'must be a simple value');
const orNull = (inner: Rule): Rule => (value, path, walk) => { if (value !== null) inner(value, path, walk); };
const customId: Rule = (value, path, walk) => {
  text(1, 100)(value, path, walk);
  if (typeof value !== 'string') return;
  if (walk.customIds.has(value)) walk.issues.push({ path, message: 'must be unique in the message' });
  walk.customIds.add(value);
};
const list = (min: number, max: number, item: Rule): Rule => (value, path, walk) => {
  if (!Array.isArray(value) || value.length < min || value.length > max) walk.issues.push({ path, message: `must be a list of ${min} to ${max} entries` });
  else value.forEach((entry, i) => item(entry, `${path}[${i}]`, walk));
};
const object = (spec: Spec): Rule => (value, path, walk) => {
  if (!isObject(value)) { walk.issues.push({ path, message: 'must be an object' }); return; }
  for (const key of Object.keys(value)) if (!Object.hasOwn(spec, key)) walk.issues.push({ path, message: `has the unknown field "${key.slice(0, 40)}"` });
  for (const [key, entry] of Object.entries(spec)) {
    const required = Array.isArray(entry);
    if (value[key] !== undefined) (required ? entry[0] : entry)(value[key], `${path}.${key}`, walk);
    else if (required) walk.issues.push({ path: `${path}.${key}`, message: 'is required' });
  }
};
const component = (...types: number[]): Rule => (value, path, walk) => {
  if (!isObject(value) || !types.includes(value.type as number)) { walk.issues.push({ path, message: `must be a component of type ${types.join(', ')}` }); return; }
  walk.components += 1;
  object(specs[value.type as number]!)(value, path, walk);
  checks[value.type as number]?.(value, path, walk);
};

const emoji = object({ id: orNull(snowflake), name: orNull(text(1, 100)), animated: boolean });
const mediaFields: Spec = { ...Object.fromEntries(['proxy_url', 'height', 'width', 'placeholder', 'placeholder_version', 'content_type', 'flags', 'attachment_id'].map((key) => [key, simple])), content_scan_metadata: orNull(object({ flags: simple, version: simple })) };
const media = object({ ...mediaFields, url: [url(['http:', 'https:', 'attachment:'])] });
const base: Spec = { type: anything, id: (value, path, walk) => {
  integer(0, 2 ** 31 - 1)(value, path, walk);
  if (value !== 0 && walk.ids.has(value as number)) walk.issues.push({ path, message: 'must be unique in the message' });
  walk.ids.add(value as number);
} };
const select: Spec = { ...base, custom_id: [customId], placeholder: text(0, 150), min_values: integer(0, 25), max_values: integer(1, 25), disabled: boolean };
const entitySelect: Spec = { ...select, default_values: list(0, 25, object({ id: [snowflake], type: [rule((v) => ['user', 'role', 'channel'].includes(v as string), 'must be user, role or channel')] })) };
const blocks = [T.ActionRow, T.Section, T.TextDisplay, T.MediaGallery, T.File, T.Separator];

const specs: Record<number, Spec> = {
  [T.ActionRow]: { ...base, components: [list(1, 5, component(T.Button, T.OverflowMenu, ...selects))] },
  [T.Button]: { ...base, style: [integer(1, 6)], label: text(0, 80), emoji, custom_id: customId, sku_id: snowflake, url: url(['http:', 'https:', 'discord:'], 512), disabled: boolean },
  [T.StringSelect]: { ...select, options: [list(1, 25, object({ label: [text(1, 100)], value: [text(1, 100)], description: text(0, 100), emoji, default: boolean }))] },
  [T.UserSelect]: entitySelect, [T.RoleSelect]: entitySelect, [T.MentionableSelect]: entitySelect,
  [T.ChannelSelect]: { ...entitySelect, channel_types: list(0, 25, integer(0, 100)) },
  [T.Section]: { ...base, components: [list(1, 3, component(T.TextDisplay))], accessory: [component(T.Button, T.Thumbnail, T.OverflowMenu)] },
  [T.TextDisplay]: { ...base, content: [text(1, 4000)] },
  [T.Thumbnail]: { ...base, media: [media], description: orNull(text(0, 1024)), spoiler: boolean, size: integer(0, 4) },
  [T.MediaGallery]: { ...base, items: [list(1, 10, object({ media: [media], description: orNull(text(0, 1024)), spoiler: boolean }))] },
  [T.File]: { ...base, file: [object({ ...mediaFields, url: [url(['attachment:'])] })], spoiler: boolean, name: simple, size: simple },
  [T.Separator]: { ...base, divider: boolean, spacing: integer(1, 2) },
  [T.Container]: { ...base, components: [list(1, OFFICIAL_LIMITS.components, component(...blocks, T.Collapsible))], accent_color: orNull(integer(0, 0xffffff)), spoiler: boolean },
  [T.Collapsible]: { ...base, items: [list(1, 10, object({ label: [text(1, 100)], description: text(1, 100), expanded: boolean, components: [list(1, OFFICIAL_LIMITS.components, component(...blocks))] }))] },
  [T.OverflowMenu]: { ...base, groups: [list(1, 8, object({ label: text(1, 80), components: [list(1, 8, component(T.MenuActionItem))] }))] },
  [T.MenuActionItem]: { ...base, custom_id: customId, label: [text(1, 80)], style: integer(1, 3), description: text(1, 100), url: url(['http:', 'https:', 'discord:'], 512), emoji, disabled: boolean },
};

type Check = (value: Record<string, unknown>, path: string, walk: Walk) => void;
const selectCheck: Check = (value, path, walk) => {
  const [min, max] = [value.min_values ?? 1, value.max_values ?? 1] as number[];
  if (min! > max!) walk.issues.push({ path: `${path}.min_values`, message: 'must not be above max_values' });
  const options = Array.isArray(value.options) ? value.options.filter(isObject) : [];
  if (new Set(options.map((option) => option.value)).size !== options.length) walk.issues.push({ path: `${path}.options`, message: 'must have unique values' });
  const chosen = options.filter((option) => option.default).length || (Array.isArray(value.default_values) ? value.default_values.length : 0);
  if (chosen > max!) walk.issues.push({ path, message: 'selects more defaults than max_values allows' });
};
const actionCheck = (link: number): Check => (value, path, walk) => {
  if (value.style === link ? !value.url || value.custom_id !== undefined : value.url !== undefined) walk.issues.push({ path, message: 'needs url for the link style, and url only there' });
};
const checks: Record<number, Check> = {
  ...Object.fromEntries(selects.map((type) => [type, selectCheck])),
  [T.ActionRow]: (value, path, walk) => {
    const types = Array.isArray(value.components) ? value.components.map((child) => (child as OfficialComponent)?.type) : [];
    if (types.length > 1 && types.some((type) => (selects as number[]).includes(type))) walk.issues.push({ path, message: 'holds either buttons and menus, or one select' });
  },
  [T.Button]: (value, path, walk) => {
    actionCheck(5)(value, path, walk);
    if (value.style === 6) {
      if (!value.sku_id || value.custom_id || value.label || value.emoji) walk.issues.push({ path, message: 'of the premium style needs only sku_id' });
    } else {
      if (value.style !== 5 && value.custom_id === undefined) walk.issues.push({ path: `${path}.custom_id`, message: 'is required' });
      if (!value.label && !value.emoji) walk.issues.push({ path, message: 'needs a label or an emoji' });
    }
  },
  [T.TextDisplay]: (value, _path, walk) => { if (typeof value.content === 'string') walk.text += value.content.length; },
  [T.OverflowMenu]: (value, path, walk) => {
    const items = Array.isArray(value.groups) ? value.groups.flatMap((group) => (group as { components?: unknown[] })?.components ?? []) : [];
    if (items.length > 8) walk.issues.push({ path, message: 'holds at most 8 items across all groups' });
  },
  [T.MenuActionItem]: (value, path, walk) => {
    actionCheck(3)(value, path, walk);
    if (value.style !== 3 && value.custom_id === undefined) walk.issues.push({ path: `${path}.custom_id`, message: 'is required' });
  },
};

export interface OfficialValidation { valid: boolean; issues: Issue[]; components: number; text: number; customIds: string[] }

/** Checks a Components V2 message against the documented structure and limits. */
export function validateComponentsV2(components: unknown): OfficialValidation {
  const walk: Walk = { issues: [], components: 0, text: 0, customIds: new Set(), ids: new Set() };
  list(1, OFFICIAL_LIMITS.components, component(...blocks, T.Container, T.Collapsible))(components, 'components', walk);
  if (walk.components > OFFICIAL_LIMITS.components) walk.issues.push({ path: 'components', message: `holds ${walk.components} components, above the limit of ${OFFICIAL_LIMITS.components}` });
  if (walk.text > OFFICIAL_LIMITS.text) walk.issues.push({ path: 'components', message: `holds ${walk.text} characters of text, above the limit of ${OFFICIAL_LIMITS.text}` });
  return { valid: walk.issues.length === 0, issues: walk.issues, components: walk.components, text: walk.text, customIds: [...walk.customIds] };
}
