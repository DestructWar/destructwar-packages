# @destructwar/icons

Original rounded-outline icons for Discord bots and web interfaces: 677 icons in 16 categories, made of 320 drawings and 357 state variants such as `ticket-lock` and `user-add`.

![All icons](docs/preview.png)

- One stroke width, round caps and joins, pure white by default
- SVG and transparent 128x128 PNG files
- Any size, color and stroke width, with an optional glow
- Bundlers keep only the icons you import
- React component, custom HTML element, and upload to Discord as application emojis
- Search in English and Arabic

## Install

```bash
npm install @destructwar/icons
```

Node.js 22.12 or newer. Works with `import` and `require`. There are no required dependencies.

## JavaScript and TypeScript

```js
import { ticketLockIcon, toSvg } from '@destructwar/icons';

toSvg(ticketLockIcon, { size: 32, color: '#B8B8B8', title: 'Closed ticket' });
```

Export names are the icon name in camel case plus `Icon`. A single category can be imported from `@destructwar/icons/category/music`.

Ready files are in `assets`, for example `@destructwar/icons/assets/png/music/play.png`.

## Search

```js
import { getIcon, searchIcons } from '@destructwar/icons/registry';

searchIcons('تذكرة', { limit: 5 });
getIcon('ticket-lock');
```

The registry contains every icon, so avoid it in browser bundles where size matters.

## React

```jsx
import { userAddIcon } from '@destructwar/icons';
import { Icon } from '@destructwar/icons/react';

<Icon icon={userAddIcon} size={20} title="Add member" />
```

## HTML

```js
import { userAddIcon } from '@destructwar/icons';
import { defineIconElement } from '@destructwar/icons/element';

defineIconElement([userAddIcon]);
```

```html
<dw-icon name="user-add" size="32" label="Add member"></dw-icon>
```

## PNG in other sizes and colors

```bash
npm install @resvg/resvg-js
```

```js
import { playIcon } from '@destructwar/icons';
import { toPng } from '@destructwar/icons/png';

const file = await toPng(playIcon, { size: 512, color: '#FFFFFF' });
```

## Discord

```js
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { playIcon, pauseIcon } from '@destructwar/icons';
import { syncApplicationEmojis } from '@destructwar/icons/discord';

const { resolve } = createRequire(import.meta.url);
const { emojis } = await syncApplicationEmojis({
  applicationId: process.env.CLIENT_ID,
  token: process.env.BOT_TOKEN,
  icons: [playIcon, pauseIcon],
  readPng: ({ category, name }) => readFile(resolve(`@destructwar/icons/assets/png/${category}/${name}.png`)),
});
await writeFile('emojis.json', JSON.stringify(emojis));

emojis.text('play');      // "<:play:...>" for messages
emojis.component('play'); // { id, name } for buttons, or undefined if not uploaded
```

Only missing emojis are uploaded, through the official API. Discord allows 2000 emojis for each application.

More: [API](docs/api.md), [architecture](docs/architecture.md), [security](SECURITY.md).

## Artwork

All icons were drawn for this package on a 128 unit grid. No artwork was copied from another icon set. The rounded-outline style is a common one, and simple symbols such as arrows resemble those in other sets.

## Known limitations

- The set has 677 of a planned 1,000 icons.
- The Discord upload is tested against a simulated API.
- Strokes thinner than 7 units show small dots, as in `dice`, as rings.

## License

MIT, including the artwork.
