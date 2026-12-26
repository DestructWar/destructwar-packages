# API

| Import | Contents |
| --- | --- |
| `@destructwar/icons` | Every icon as a named export, and `toSvg` |
| `@destructwar/icons/category/<name>` | Icons of one category |
| `@destructwar/icons/registry` | `allIcons`, `categories`, `getIcon`, `searchIcons` |
| `@destructwar/icons/png` | `toPng` (needs `@resvg/resvg-js`) |
| `@destructwar/icons/react` | `Icon` (needs `react`) |
| `@destructwar/icons/element` | `defineIconElement` |
| `@destructwar/icons/discord` | `syncApplicationEmojis`, `EmojiMap`, `emojiName` |
| `@destructwar/icons/assets/...` | `svg/<category>/<icon>.svg` and `png/<category>/<icon>.png` |

An icon is `{ name, category, d }`, where `d` is SVG path data for a 128 x 128 canvas.

## Style

| Option | Default | Range |
| --- | --- | --- |
| `size` | 128 | 1 to 4096 |
| `color` | `#FFFFFF` | hex, `rgb()`, `rgba()`, a color name or `currentColor` |
| `strokeWidth` | 8 | 1 to 16 |
| `glow` | 0 | 0 to 10 |
| `title` | none | Accessible name. Without it the icon is hidden from screen readers |

Invalid values throw. The React component and the HTML element default to 24 pixels and `currentColor`.

## Discord

`syncApplicationEmojis({ applicationId, token, icons, readPng, onProgress })` returns `{ emojis, created, reused }`. It waits when Discord asks it to, and retries server errors.

`new EmojiMap(json)` loads a saved map. `text(name)` returns an empty string, and `component(name)` returns `undefined`, for an icon that is not uploaded, so interfaces fall back to text.

## Categories

people, moderation, security, tickets, messages, music, discord, interface, arrows, server, files, development, data, time, media, objects.
