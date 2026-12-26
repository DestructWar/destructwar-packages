# @destructwar/discord-logs

Compact activity logs for discord.js 14. Each log shows one person, what happened and when. If Discord does not say who acted, the log says so instead of guessing.

- 21 built-in events, or your own
- Moderator actions taken from the audit log
- One queue for each channel, with a limit, repeats after server errors and protection against double logs
- Mentions that notify nobody, and hidden tokens in logged text
- Two designs: one card for each event, or a timeline that collects events of the same moment

## Install

```bash
npm install @destructwar/discord-logs discord.js
```

Node.js 22.12 or newer. Works with `import` and `require`.

## Log everything in a server

```js
import { IconSet, Interface } from '@destructwar/discord-ui';
import { INTENTS, LogEngine, logGuildEvents } from '@destructwar/discord-logs';
import { Client } from 'discord.js';

const client = new Client({ intents: [...INTENTS] });
const logs = new LogEngine({
  ui: new Interface(await IconSet.load('assets/icons')),
  channel: (guildId, category) => '123456789012345678', // from your settings
});
logGuildEvents(client, logs);
// await client.login(process.env.DISCORD_TOKEN);
```

`GuildMembers` is a privileged intent. Turn it on in the Discord developer portal. The icons are the PNG files of `@destructwar/icons`; each template names the one it needs.

## Log your own events

```js
import { IconSet, Interface, plain } from '@destructwar/discord-ui';
import { LogEngine, TEMPLATES } from '@destructwar/discord-logs';

const logs = new LogEngine({
  ui: new Interface(await IconSet.load('assets/icons')),
  channel: () => '123456789012345678',
  templates: { ...TEMPLATES, sale: { category: 'shop', icon: 'coins', title: 'Item Sold', action: 'Bought an item.' } },
});
const sold = (guild, user, item) => logs.send(guild, 'sale', { person: user, fields: [['Item', plain(item)]] });
```

More: [API](docs/api.md), [security](SECURITY.md).

## Known limitations

- Discord does not announce every deletion by a moderator. Those logs say that nobody was confirmed.
- Tested with the real discord.js library on a simulated server, not on live Discord.

## License

[MIT](LICENSE). Not affiliated with Discord.
