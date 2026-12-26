// Runs in a temporary folder and prints the result.
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { openConfig, s } from '@destructwar/config';

const folder = await mkdtemp(path.join(tmpdir(), 'config-example-'));
const config = await openConfig({
  file: path.join(folder, 'config.json'),
  env: { BOT_TOKEN: 'only-an-example' },
  schema: s.object({
    bot: s.object({ token: s.string({ secret: true, env: 'BOT_TOKEN' }), prefix: s.string({ default: '!' }) }),
    port: s.integer({ default: 3000, min: 1, max: 65535 }),
  }),
});
await config.set('bot.prefix', '?');
console.log(config.values.bot.prefix, config.values.port);
console.log(await readFile(config.file, 'utf8'));
await rm(folder, { recursive: true });
