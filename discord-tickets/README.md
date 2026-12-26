# @destructwar/discord-tickets

A ticket system for Discord. Start it as a bot without writing code, or add it to your discord.js 14 bot.

- Ticket types, each with its own support role and category
- Claim, transfer, add and remove members, close, reopen and delete
- Transcripts as one HTML file, readable only by the member and the support team
- Ratings and statistics for the team
- Inactive tickets get a warning before they close
- Many servers in one SQLite database, with backups
- Official Components V2 and white icons

## Start a bot

```bash
npm install @destructwar/discord-tickets discord.js
npx destructwar-tickets init     # creates missing files, never replaces one
npx destructwar-tickets setup    # asks for the token without showing it
npm start
```

The bot needs the Message Content intent and the permissions Manage Channels and Manage Roles. Then, on your server:

1. Write `!dashboard` and open **Ticket Types** to add a type.
2. Choose staff roles and a log channel in **General Settings**.
3. Write `!ticketpanel` in the channel where members open tickets.

Also: `doctor`, `set name=value`, `backup`, `backups`, `restore <name>` and `migrate`.

## Add it to your bot

```js
import { Control, Database } from '@destructwar/discord-control';
import { TICKET_TEMPLATES, Tickets } from '@destructwar/discord-tickets';
import { IconSet, Interface } from '@destructwar/discord-ui';
import { Client, GatewayIntentBits as Intents } from 'discord.js';

const client = new Client({ intents: [Intents.Guilds, Intents.GuildMessages, Intents.MessageContent] });
const control = new Control({ client, ui: new Interface(await IconSet.load('Icons')), database: new Database('Database/bot.sqlite'), templates: TICKET_TEMPLATES });
const tickets = new Tickets(control);
// await client.login(process.env.DISCORD_TOKEN);
```

More: [API](docs/api.md), [security](SECURITY.md).

## Known limitations

- A transcript holds up to 5,000 messages. Attachments are links to Discord, which expire. The files are not saved.
- A server can have 25 ticket types, the limit of a Discord menu.
- Tested with the real discord.js library on a simulated server, not on live Discord.

## License

[MIT](LICENSE). Not affiliated with Discord.
