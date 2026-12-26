import { fork } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { appendFile, copyFile, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { type ConfigIssue, ConfigStore, ConfigValidationError, createPrompter, runWizard, type ObjectNode, s, type SchemaNode } from '@destructwar/config';
import { IconSet, Interface } from '@destructwar/discord-ui';
import { consoleTransport, createLogger, fileTransport } from '@destructwar/logger';
import { Client, DiscordjsErrorCodes, Events, GatewayIntentBits, type ClientOptions } from 'discord.js';
import { Control, type ControlOptions } from './control.js';
import { Backups, Database } from './database.js';

const RESTART = 75; const FATAL = 78; const CHILD = 'DESTRUCTWAR_CHILD';
/** Folders that a cloud service copies while the bot writes. That damages databases and spreads tokens. */
const SYNCED = /[\\/](?:OneDrive[^\\/]*|Dropbox|Google ?Drive|iCloudDrive|Mobile Documents)(?:[\\/]|$)/i;

/** Icons the framework itself uses. */
export const CONTROL_ICONS = ['alert-circle', 'check-circle', 'chevron-left', 'chevron-right', 'close-circle', 'crown', 'crown-add', 'crown-remove', 'eraser', 'folder', 'gauge', 'home', 'info-circle', 'message-lines', 'refresh', 'restart', 'settings', 'shield-check', 'text-cursor'] as const;

/** A bot that starts from a generated folder, without code of its own. */
export interface StandaloneApp {
  /** Package name, used in the generated `index.js`. */
  packageName: string;
  /** Command name, used in messages. */
  command: string;
  title: string;
  icons?: readonly string[];
  intents?: ClientOptions['intents'];
  /** More sections for `config.json`. */
  config?: Record<string, SchemaNode>;
  options?: Partial<Omit<ControlOptions, 'client' | 'ui' | 'database'>>;
  /** Adds the features of the bot, before login. Return a function that ends them. */
  setup?(control: Control, context: { config: Readonly<Record<string, unknown>>; folder: string }): (() => unknown) | void;
  /** Creates tables. Also used by `migrate`, without a connection to Discord. */
  migrate?(database: Database): void;
}

function schemaOf(app: StandaloneApp): ObjectNode {
  return s.object({
    bot: s.object({
      token: s.string({ secret: true, env: 'DISCORD_TOKEN', description: 'Bot token from the Discord developer portal' }),
      clientId: s.string({ default: '', pattern: '^(\\d{17,20})?$', description: 'Application ID, to refuse the token of another bot (optional)' }),
      prefix: s.string({ default: '!', minLength: 1, maxLength: 5, description: 'Prefix of commands' }),
      owners: s.array(s.string({ pattern: '^\\d{17,20}$' }), { default: [], description: 'User IDs of owners. The first is the main owner. Empty: the owner of the application' }),
    }),
    database: s.object({ folder: s.string({ default: 'Database', description: 'Folder of the database. Must not be synchronized by a cloud service' }) }),
    ...app.config,
  }) as unknown as ObjectNode;
}
function store(app: StandaloneApp, root: string): ConfigStore<ObjectNode> { return new ConfigStore({ schema: schemaOf(app), file: path.join(root, 'config.json'), envFile: path.join(root, '.env'), backupDir: path.join(root, 'Backups') }); }
type Values = { bot: { token: string; clientId: string; prefix: string; owners: string[] }; database: { folder: string } } & Record<string, unknown>;
const paths = (values: Values, root: string) => { const folder = path.resolve(root, values.database.folder); return { folder, file: path.join(folder, 'bot.sqlite'), backups: new Backups(path.join(folder, 'bot.sqlite'), path.join(folder, 'Backups')) }; };

/** Loads the configuration and runs the bot in this process until it stops. Returns the exit code. */
async function run(app: StandaloneApp, root: string): Promise<number> {
  const config = store(app, root); await config.load();
  const values = config.values as unknown as Values; const { folder, file, backups } = paths(values, root);
  if (SYNCED.test(folder)) throw new Error('The database folder is synchronized by a cloud service, which can damage it. Set "database.folder" in config.json to a folder outside of it.');
  const log = createLogger({ name: app.command, transports: [consoleTransport(), fileTransport({ file: path.join(root, 'Logs', 'bot.log') })] });
  const restored = backups.applyRestore(); if (restored) log.info('A backup was restored', { name: restored });
  const database = new Database(file); let end: (() => unknown) | void = undefined; let control: Control | undefined;
  const client = new Client({ intents: app.intents ?? [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent], allowedMentions: { parse: [], repliedUser: false } });
  client.on(Events.Error, (error) => log.warn('Client error', { error }));
  const stopped = new Promise<number>((resolve) => {
    for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => resolve(0));
    process.once('message', () => resolve(0)); process.once('disconnect', () => resolve(0));
    process.once('uncaughtException', (error) => { log.fatal('Uncaught exception', { error }); resolve(1); });
    process.on('unhandledRejection', (error) => log.error('Unhandled rejection', { error }));
    void (async () => {
      const icons = await IconSet.load(path.join(root, 'Icons')); const known = path.join(folder, 'icons.json');
      if (existsSync(known)) icons.use(JSON.parse(await readFile(known, 'utf8')) as Record<string, string>);
      control = new Control({ client, ui: new Interface(icons), database, prefix: values.bot.prefix, owners: values.bot.owners, title: app.title, ...app.options, onError: (error, details) => log.error('An operation failed', { ...details, error }) });
      control.on('restart', () => { setTimeout(() => resolve(RESTART), 500); });
      app.migrate?.(database); end = app.setup?.(control, { config: values, folder });
      const ready = once(client, Events.ClientReady); await client.login(values.bot.token); await ready;
      if (values.bot.clientId && client.application?.id !== values.bot.clientId) throw Object.assign(new Error('The token belongs to another application than bot.clientId.'), { fatal: true });
      log.info('Ready', { servers: client.guilds.cache.size });
      // Uploading takes a while on the first start. Labels are shown until then.
      const report = await icons.sync(client.application!.emojis); await writeFile(known, JSON.stringify(icons)); if (report.failed.length) log.warn('Some icons could not be uploaded', { failed: report.failed });
    })().catch((error: Error & { code?: unknown; fatal?: boolean }) => { log.fatal('Startup failed', { error }); resolve(error.code === DiscordjsErrorCodes.TokenInvalid || error.fatal || /disallowed intents/i.test(error.message) ? FATAL : 1); });
  });
  const code = await stopped;
  await (end as (() => unknown) | undefined)?.(); await control?.close(); await client.destroy(); database.close(); await log.close();
  return code;
}

/** Starts the bot and keeps it running: again after a crash or a restart from the dashboard, not after a wrong token. */
export async function start(app: StandaloneApp, { root = process.cwd() }: { root?: string } = {}): Promise<void> {
  if (process.env[CHILD]) { process.exit(await run(app, root).catch((error: Error) => { console.error(explain(error)); return FATAL; })); }
  let stopping = false; let crashes: number[] = [];
  for (;;) {
    const child = fork(process.argv[1]!, process.argv.slice(2), { env: { ...process.env, [CHILD]: '1' }, cwd: root });
    const stop = () => { stopping = true; if (child.connected) child.send('stop'); setTimeout(() => child.kill('SIGKILL'), 10_000).unref(); };
    process.on('SIGINT', stop); process.on('SIGTERM', stop);
    const [code] = await once(child, 'exit') as [number | null];
    process.off('SIGINT', stop); process.off('SIGTERM', stop);
    if (stopping || code === 0) return;
    if (code === FATAL) { process.exitCode = FATAL; return; }
    if (code === RESTART) continue;
    crashes = [...crashes.filter((at) => Date.now() - at < 600_000), Date.now()];
    if (crashes.length >= 5) { console.error('Stopped after 5 crashes in 10 minutes. Read Logs/bot.log.'); process.exitCode = 1; return; }
    await new Promise((resolve) => { setTimeout(resolve, 1000 * 2 ** crashes.length); });
  }
}

const explain = (error: Error): string => (error instanceof ConfigValidationError ? `${(error.issues as ConfigIssue[]).map(({ path: at, message }) => `${at || 'config.json'}: ${message}`).join('\n')}\nRun "setup" to answer the missing questions.` : error.message);

/** Creates what is missing. Existing files stay as they are. */
async function init(app: StandaloneApp, root: string, iconSource: string): Promise<void> {
  const report = (state: string, name: string) => console.log(`${state.padEnd(9)}${name}`);
  const config = store(app, root); const { created, kept } = await config.init();
  for (const file of created) report('created', path.relative(root, file)); for (const file of kept) report('kept', path.relative(root, file));
  const file = async (name: string, text: string) => { try { await writeFile(path.join(root, name), text, { flag: 'wx' }); report('created', name); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; report('kept', name); } };
  await file('index.js', `import('${app.packageName}').then(({ start }) => start());\n`);
  const ignored = ['node_modules/', '.env', 'Database/', 'Logs/', 'Backups/']; const ignore = path.join(root, '.gitignore');
  if (existsSync(ignore)) { const lines = (await readFile(ignore, 'utf8')).split(/\r?\n/).map((line) => line.trim().replace(/^\//, '')); const missing = ignored.filter((line) => !lines.includes(line) && !lines.includes(line.replace(/\/$/, ''))); if (missing.length) { await appendFile(ignore, `\n${missing.join('\n')}\n`); report('added to', `.gitignore: ${missing.join(' ')}`); } else report('kept', '.gitignore'); } else await file('.gitignore', `${ignored.join('\n')}\n`);
  const manifest = path.join(root, 'package.json');
  if (!existsSync(manifest)) await file('package.json', `${JSON.stringify({ name: 'discord-bot', version: '1.0.0', private: true, main: 'index.js', scripts: { start: 'node index.js' } }, null, 2)}\n`);
  else { const data = JSON.parse(await readFile(manifest, 'utf8')) as { scripts?: Record<string, string> }; if (data.scripts?.start) report('kept', 'package.json'); else { data.scripts = { ...data.scripts, start: 'node index.js' }; await writeFile(manifest, `${JSON.stringify(data, null, 2)}\n`); report('added to', 'package.json: the script "start"'); } }
  await mkdir(path.join(root, 'Icons'), { recursive: true }); const wanted = new Set<string>([...CONTROL_ICONS, ...(app.icons ?? [])]); let copied = 0;
  for (const entry of await readdir(iconSource, { recursive: true, withFileTypes: true })) {
    const target = path.join(root, 'Icons', entry.name); const name = entry.name.replace(/\.png$/, '');
    if (entry.isFile() && wanted.delete(name) && !existsSync(target)) { await copyFile(path.join(entry.parentPath, entry.name), target); copied += 1; }
  }
  if (wanted.size) throw new Error(`Icons are missing: ${[...wanted].join(', ')}`);
  report(copied ? 'created' : 'kept', `Icons${copied ? ` (${copied} files)` : ''}`);
  console.log(`\nNext: npx ${app.command} setup`);
}

/** Problems that would stop the bot, found without connecting to Discord. */
async function doctor(app: StandaloneApp, root: string): Promise<string[]> {
  const config = store(app, root); const problems = (await config.check()).map(({ path: at, message }: ConfigIssue) => `${at || 'config.json'}: ${message}`);
  if (!existsSync(path.join(root, 'Icons'))) problems.push('Icons: the folder is missing. Run "init".');
  if (!problems.length) {
    await config.load(); const { file, folder } = paths(config.values as unknown as Values, root);
    if (SYNCED.test(folder)) problems.push('database.folder: this folder is synchronized by a cloud service. Choose another one.');
    else if (existsSync(file)) { const database = new Database(file); try { if (database.connection.pragma('quick_check', { simple: true }) !== 'ok') problems.push('Database: the file is damaged. Restore a backup.'); app.migrate?.(database); } catch (error) { problems.push(`Database: ${(error as Error).message}`); } finally { database.close(); } }
  }
  return problems;
}

/** The commands `init`, `setup`, `doctor`, `start`, `backup`, `backups`, `restore`, `migrate` and `set`. Returns the exit code. */
export async function runCli(app: StandaloneApp, iconSource: string, argv = process.argv.slice(2), root = process.cwd()): Promise<number> {
  const [command, ...rest] = argv; const load = async () => { const config = store(app, root); await config.load({ allowMissing: true }); return paths(config.values as unknown as Values, root); };
  const help = `${app.command} <command>

  init              Create the files that are missing
  setup [--all]     Answer the necessary questions. Secrets are not shown
  set name=value    Change settings without questions, for automation
  doctor            Check configuration, icons and database
  start             Start the bot
  backup            Copy the database, also while the bot runs
  backups           List copies
  restore <name>    Restore a copy at the next start
  migrate           Bring the database to the version of this package
`;
  try {
    switch (command) {
      case 'init': await init(app, root, iconSource); return 0;
      case 'setup': case 'set': {
        const config = store(app, root); if (!existsSync(path.join(root, 'config.json'))) await init(app, root, iconSource); await config.load({ allowMissing: true }); let answers: Record<string, unknown>;
        if (command === 'set') { if (!rest.length) throw new Error('Write settings as name=value.'); answers = Object.fromEntries(rest.map((pair) => { const at = pair.indexOf('='); if (at < 1) throw new Error(`Write "${pair}=value".`); const text = pair.slice(at + 1); const current = config.get(pair.slice(0, at)); return [pair.slice(0, at), Array.isArray(current) ? text.split(',').map((item) => item.trim()).filter(Boolean) : typeof current === 'number' ? Number(text) : typeof current === 'boolean' ? text === 'true' : text]; })); } else { const prompter = createPrompter(); try { answers = await runWizard({ schema: schemaOf(app), prompter, current: (setting) => config.get(setting), all: rest.includes('--all') }); } finally { prompter.close(); } }
        if (Object.keys(answers).length) await config.update(answers as never); console.log(Object.keys(answers).length ? `Saved ${Object.keys(answers).length} setting(s).` : 'Nothing to change.'); return 0;
      }
      case 'doctor': { const problems = await doctor(app, root); console.log(problems.length ? problems.map((text) => `problem  ${text}`).join('\n') : 'Everything is ready.'); return problems.length ? 1 : 0; }
      case 'start': await start(app, { root }); return Number(process.exitCode ?? 0);
      case 'backup': console.log(`Created ${await (await load()).backups.create()}`); return 0;
      case 'backups': console.log((await load()).backups.list().map(({ name, bytes }) => `${name}  ${Math.ceil(bytes / 1024)} KB`).join('\n') || 'There are no backups.'); return 0;
      case 'restore': (await load()).backups.prepareRestore(rest[0] ?? ''); console.log('Ready. Restart the bot to restore this copy. The current data stays as another copy.'); return 0;
      case 'migrate': { const { file, backups } = await load(); if (!existsSync(file)) { console.log('There is no database yet.'); return 0; } const name = await backups.create(); const database = new Database(file); try { app.migrate?.(database); } finally { database.close(); } console.log(`The database is up to date. A copy was created before: ${name}`); return 0; }
      default: console.log(help); return command && command !== '--help' ? 1 : 0;
    }
  } catch (error) { console.error(explain(error as Error)); return 1; }
}
