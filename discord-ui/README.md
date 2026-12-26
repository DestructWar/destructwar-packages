# @destructwar/discord-ui

Compact monochrome Discord interfaces on official Components V2, for discord.js 14. You describe a card, it returns a message that is ready to send.

- Panels, help menus, settings, confirmations, notices, logs, profiles, people lists and pages
- Your own white PNG icons, uploaded as application emojis through the official API
- Every message is checked against Discord's limits before it is sent
- Mentions are silent by default

## Install

```bash
npm install @destructwar/discord-ui discord.js
```

Node.js 22.12 or newer. Works with `import` and `require`.

## A log

```js
import { IconSet, Interface } from '@destructwar/discord-ui';

const icons = await IconSet.load('assets/icons');
const ui = new Interface(icons);

const message = ui.message(ui.log({
  icon: 'ban',
  title: 'Member Banned',
  tone: 'red',
  fields: [['Member', '<@123456789012345678>'], ['Reason', 'Spam']],
  reference: 'Case #00482',
}));
// await channel.send(message);
```

## Icons

Put PNG files in a folder. The file name is the icon name. After login, upload them once and store the IDs:

```js
// const report = await icons.sync(client.application.emojis);
// save(icons.toJSON()); on the next start: icons.use(saved)
```

Until an icon is uploaded, text appears without it and icon-only buttons show their label.

## Your own card

```js
import { IconSet, Interface, LINE, plain } from '@destructwar/discord-ui';

const ui = new Interface(await IconSet.load('assets/icons'));
const topic = '**anything** a member typed';
const card = {
  parts: [
    '### Ticket',
    LINE,
    plain(topic),
    { buttons: [{ id: 'ticket:close', label: 'Close', icon: 'lock', iconOnly: true }] },
    { roles: { id: 'ticket:role', placeholder: 'Support role' } },
  ],
};
ui.message(card);
```

See the [API](docs/api.md). Experimental [Components V3](https://github.com/DestructWar/discord-components-v3) designs are a separate package. Nothing here uses them.

## License

[MIT](LICENSE). Not affiliated with Discord.
