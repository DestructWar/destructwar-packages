// Two real worker processes share tasks. No connection to Discord.
import { writeFile, rm } from 'node:fs/promises';
import { Cluster } from '@destructwar/discord-cluster';

const file = new URL('example-worker.mjs', import.meta.url);
await writeFile(file, "import { runWorker } from '@destructwar/discord-cluster';\nrunWorker(({ handle, name }) => handle('square', async (value) => { await new Promise((resolve) => { setTimeout(resolve, 50); }); return `${value} squared is ${value * value} (${name})`; }));\n");
const cluster = new Cluster({ workers: [{ name: 'first', file }, { name: 'second', file }], startGapMs: 0 });
try { await cluster.start(); console.log((await Promise.all([2, 3, 4].map((value) => cluster.run('square', value)))).join('\n')); } finally { await cluster.stop(); await rm(file); }
