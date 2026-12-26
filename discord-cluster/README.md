# @destructwar/discord-cluster

Runs several Discord bots from one main bot. Each one is a process of its own, so a crash stays where it happened.

- Starts, watches, restarts and stops workers
- Replaces a worker that hangs, starts too slowly or uses too much memory
- Gives tasks to the least busy worker, or always to the same one for a server
- Rate budgets for the whole cluster: more workers do not raise them
- Each worker receives only its own token and configuration

## Install

```bash
npm install @destructwar/discord-cluster discord.js
```

## Main bot

```js
import { Cluster, takeTokens } from '@destructwar/discord-cluster';

const tokens = takeTokens({ main: 'MAIN_TOKEN', music: 'MUSIC_TOKEN' });
const cluster = new Cluster({
  workers: [{ name: 'music', file: new URL('music.mjs', import.meta.url), token: tokens.music, maxMemoryMb: 400 }],
  budgets: { announcements: { limit: 5, windowMs: 60_000 } },
});
cluster.on('problem', (name, text) => console.warn(name, text));
await cluster.start();
const result = await cluster.run('servers', undefined, { worker: 'music' });
process.once('SIGINT', () => cluster.stop());
```

## Worker

```js
import { connectClient, runWorker } from '@destructwar/discord-cluster';
import { Client, GatewayIntentBits } from 'discord.js';

runWorker(async (worker) => {
  const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates] });
  worker.handle('servers', () => client.guilds.cache.size);
  await connectClient(worker, client);
});
```

More: [API](docs/api.md), [security](SECURITY.md).

## Rules of Discord

Every worker needs its own bot account. The same token twice is refused. Use several bots because one bot can be in only one voice channel of a server, not to get around rate limits: put shared work into a budget.

## Known limitations

- All processes run on one computer.
- When the main process ends, the workers end too. Start it with a process manager if it must return by itself.
- Tasks are kept in memory. Waiting tasks are lost when the main process ends.
- Tested with real processes and a simulated Discord server, not on live Discord.

## License

[MIT](LICENSE). Not affiliated with Discord.
