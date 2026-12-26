# API

## `IconSet`

- `await IconSet.load(folder)` finds every `name.png`, also in subfolders. A name that exists twice is an error.
- `await icons.sync(client.application.emojis, names?)` uploads what is missing and returns `{ created, reused, failed }`. One failed icon does not stop the others.
- `icons.toJSON()` and `icons.use(ids)` store and restore emoji IDs.
- `icons.text(name)` for text, `icons.component(name)` for buttons and options, `icons.file(name)` for an upload.

## `Interface`

`ui.message(cards, { notify, files })` returns the options for `send`, `reply`, `edit` and `update`. It throws a `RangeError` that names every place Discord would refuse.

A card is `{ tone, parts }`. Tones are `silver`, `red`, `green` and `amber`. Parts:

| Part | Result |
| --- | --- |
| `'text'` | Markdown text |
| `LINE`, `SPACE` | Separator with and without a line |
| `{ text, thumbnail, alt }` | Text with an icon or image at the right |
| `{ text, button }` | Text with a button at the right |
| `{ buttons }` | Buttons, five in a row |
| `{ select }` | Menu with up to 25 options |
| `{ users }`, `{ roles }`, `{ channels }` | Native selectors with `selected`, `min`, `max` |
| `{ images }` | Media gallery |
| `null`, `undefined`, `false` | Nothing, for conditions |

A button is `{ id or url, label, icon, iconOnly, style, disabled }`. Styles are `secondary` (default), `primary`, `success` and `danger`.

These return cards: `log`, `notice`, `confirm`, `helpHome`, `helpCategory`, `settings`, `manage`, `people`, `profile`. These return parts: `heading`, `fields`, `identity`, `pager`.

## Functions

- `plain(text, max)` shows member text exactly as written, without formatting or mentions.
- `cut(text, max)` shortens text.
- `paginate(items, page, size)` returns `{ items, page, pages, total }` and keeps the page inside the list.
- `disableControls(message.components)` disables buttons and menus of an expired message.
- `validateComponentsV2(components)` checks any official payload.
