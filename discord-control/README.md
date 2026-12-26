# @destructwar/discord-control

A management framework for discord.js 14 bots: commands, buttons, settings, owners, logs and storage that already work together. Use it in your code, or start it as a bot without writing any.

- Commands with aliases, cooldowns and access rules, changeable from the configuration
- One router for buttons, menus and forms. It checks member, access, age and rate on every press
- Settings with a definition, and the panel, checks and SQLite storage that follow from it
- Help menu that shows only what a member can use
- Owners, diagnostics, restart, profile and server cards
- Interfaces on official Components V2

## Start a bot without code

```bash
npm install @destructwar/discord-control discord.js
npx destructwar-control init     # creates missing files, never replaces one
npx destructwar-control setup    # asks for the token without showing it
npm start
```

Then write `!help` or `!dashboard`. The bot needs the Message Content intent, which you turn on in the Discord developer portal.

Also: `doctor`, `set name=value`, `backup`, `backups`, `restore <name>` and `migrate`.

## Use it in your bot

```js
import { IconSet, Interface } from '@destructwar/discord-ui';
import { Control, Database } from '@destructwar/discord-control';
import { Client, GatewayIntentBits as Intents } from 'discord.js';

const client = new Client({ intents: [Intents.Guilds, Intents.GuildMessages, Intents.MessageContent] });
const control = new Control({ client, ui: new Interface(await IconSet.load('Icons')), database: new Database('Database/bot.sqlite') });

control.settings.define({
  id: 'welcome', title: 'Welcome Settings', icon: 'user-add',
  settings: [{ key: 'welcome.on', label: 'Enabled', icon: 'power', type: 'boolean', default: false }],
});
control.commands.add({
  name: 'ping', description: 'Shows the latency.', category: 'General', cooldownMs: 3000,
  run: ({ reply }) => reply(control.ui.message({ parts: [`${client.ws.ping} ms`] })),
});
// await client.login(process.env.DISCORD_TOKEN);
```

`npx destructwar-control init` also creates the folder `Icons`.

More: [API](docs/api.md), [security](SECURITY.md).

## Known limitations

- Commands are messages with a prefix. Slash commands are not included.
- One process for each database. Sharding across processes is not supported.
- Tested with the real discord.js library on a simulated server, not on live Discord.

## License

[MIT](LICENSE). Not affiliated with Discord.
