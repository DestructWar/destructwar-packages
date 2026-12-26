# @destructwar/discord-music

Music for Discord. Start it as a bot without writing code, or add it to your discord.js 14 bot.

- One main bot with buttons, and as many music bots as you have voice channels
- Each music bot is a process of its own. After a crash, the song continues at its place
- Queue, volume, loop, shuffle and eight filters
- Your own audio files, free recordings on archive.org, and sites you allow through yt-dlp
- Recovers lost voice connections, and leaves when nobody listens
- Official Components V2 and white icons

## Start a bot

You need [FFmpeg](https://ffmpeg.org).

```bash
npm install @destructwar/discord-music discord.js
npx destructwar-music init     # creates missing files, never replaces one
npx destructwar-music setup    # asks for the tokens without showing them
npm start
```

Then join a voice channel and write `!play` with the name of a song. Put your own files into `Database/Music/Library`.

The main bot needs the Message Content intent. Every music bot needs View Channel, Connect and Speak. Without music bots, the main bot plays by itself, in one voice channel of each server.

Also: `doctor`, `set name=value`, `backup`, `backups`, `restore <name>` and `migrate`.

## Add it to your bot

```js
import { Control, Database } from '@destructwar/discord-control';
import { MUSIC_TEMPLATES, Music } from '@destructwar/discord-music';
import { IconSet, Interface } from '@destructwar/discord-ui';
import { Client, GatewayIntentBits as Intents } from 'discord.js';

const client = new Client({ intents: [Intents.Guilds, Intents.GuildMessages, Intents.MessageContent, Intents.GuildVoiceStates] });
const control = new Control({ client, ui: new Interface(await IconSet.load('Icons')), database: new Database('Database/bot.sqlite'), templates: MUSIC_TEMPLATES });
const music = new Music(control, { folder: 'Database/Music', tokens: (process.env.MUSIC_TOKENS ?? '').split(',').filter(Boolean) });
client.once('clientReady', () => music.start());
// await client.login(process.env.DISCORD_TOKEN);
```

More: [API](docs/api.md), [security](SECURITY.md).

## Sources and rights

archive.org is searched only for items with a Creative Commons or public domain license. yt-dlp is off until you name sites. Name only sites whose terms, or whose rights holders, allow you to stream from them. Protected (DRM) media is refused, and no accounts or cookies are used.

## Known limitations

- Live streams and playlists are not supported.
- Tested with real FFmpeg audio and real processes, on a simulated Discord server and voice connection. Not tested on live Discord, and not with a real site through yt-dlp.

## License

[MIT](LICENSE). Not affiliated with Discord. FFmpeg and yt-dlp have licenses of their own and are not included.
