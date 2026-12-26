// Compiled against the installed packages to check their published types.
import { openConfig, s, type Infer } from '@destructwar/config';
import { guardEnv, scanText, type Finding } from '@destructwar/env-guard';
import { createLogger, type Transport } from '@destructwar/logger';
import { InputGateway, RateLimiter, cleanInput, safeFetch } from '@destructwar/security';
import { toSvg, userIcon, type Icon } from '@destructwar/icons';
import { playIcon } from '@destructwar/icons/category/music';
import { EmojiMap } from '@destructwar/icons/discord';
import { searchIcons } from '@destructwar/icons/registry';
import { toPng } from '@destructwar/icons/png';
import { Icon as ReactIcon } from '@destructwar/icons/react';
import { defineIconElement } from '@destructwar/icons/element';
import { type CardSpec, IconSet, Interface, LINE } from '@destructwar/discord-ui';
import type { Client, TextChannel } from 'discord.js';

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
const same = <_T extends true>(): void => {};

const schema = s.object({ name: s.string(), size: s.integer({ default: 1 }), mode: s.string({ enum: ['a', 'b'] }), note: s.string({ optional: true }), list: s.array(s.object({ id: s.string() })) });
same<Equal<Infer<typeof schema>['size'], number>>();
same<Equal<Infer<typeof schema>['mode'], 'a' | 'b'>>();
same<Equal<Infer<typeof schema>['note'], string | undefined>>();
same<Equal<Infer<typeof schema>['list'][number]['id'], string>>();
export async function settings(): Promise<string> {
  const config = await openConfig({ schema, file: 'x.json' });
  // @ts-expect-error settings are read-only
  config.values.name = 'x';
  return config.values.name;
}

export const env = () => guardEnv({ PORT: { type: 'port', default: 1 }, DEBUG: { type: 'boolean' }, MODE: { type: 'enum', values: ['x', 'y'] }, NOTE: { optional: true } });
same<Equal<ReturnType<typeof env>['PORT'], number>>();
same<Equal<ReturnType<typeof env>['MODE'], 'x' | 'y'>>();
same<Equal<ReturnType<typeof env>['NOTE'], string | undefined>>();
export const findings: Finding[] = scanText('');

const transport: Transport = { name: 'x', write: () => {} };
createLogger({ transports: [transport] }).info('x', { a: 1 });
// @ts-expect-error unknown level
createLogger({ level: 'loud' });

const gateway = new InputGateway({ rename: { requires: [], limiter: new RateLimiter({ limit: 1, windowMs: 1 }), fields: { name: { type: 'text', max: 5 }, size: { type: 'integer', min: 1, max: 2, optional: true } } } });
export async function rename(): Promise<void> {
  const input = await gateway.check('rename', { id: '1' }, {});
  const name: string = input.name;
  const size: number | undefined = input.size;
  void [name, size, (await safeFetch('https://example.com')).body.length];
}
export const cleaned: { on: boolean } = cleanInput({ on: { type: 'boolean' } }, { on: true });

const icon: Icon = userIcon;
export const output: string = toSvg(icon) + toSvg(playIcon) + new EmojiMap({}).text('x') + searchIcons('x').length;
export const png: Promise<Buffer> = toPng(icon);
export const element = ReactIcon({ icon, size: 1, onClick: () => {} });
export const define = () => defineIconElement([icon]);

export async function panel(client: Client<true>, channel: TextChannel): Promise<void> {
  const icons = await IconSet.load('icons');
  await icons.sync(client.application.emojis);
  const card: CardSpec = { tone: 'silver', parts: ['x', LINE, { buttons: [{ id: 'a', label: 'A' }] }] };
  const ui = new Interface(icons);
  const sent = await channel.send(ui.message(card));
  await sent.edit(ui.message(ui.notice('success', 'Saved.')));
  // @ts-expect-error unknown tone
  ui.message({ tone: 'pink', parts: [] });
}

import { LogEngine, type LogTemplate } from '@destructwar/discord-logs';
import { type Command, Control, Database, type SettingDefinition, UserError } from '@destructwar/discord-control';
import { type TicketStatistics, TicketStore, Tickets } from '@destructwar/discord-tickets';
const templates = { join: { category: 'members', icon: 'user', title: 'Joined', action: 'Joined.' } } as const satisfies Record<string, LogTemplate>;
export const logEngine = (ui: Interface) => new LogEngine({ ui, templates, channel: () => null });
// @ts-expect-error unknown template
export const wrongLog = (engine: ReturnType<typeof logEngine>, channel: TextChannel) => engine.send(channel.guild, 'leave');
// @ts-expect-error a number needs limits
export const wrongSetting: SettingDefinition = { key: 'a', label: 'A', icon: 'user', type: 'integer', default: 1 };
export const command: Command = { name: 'x', description: 'x', category: 'x', run: ({ args }) => { if (!args[0]) throw new UserError('Write a word.'); } };
export const bot = (client: Client, ui: Interface) => { const control = new Control({ client, ui, database: new Database(':memory:') }); control.commands.add(command); return new Tickets(control); };
export const ticketStatistics = (store: TicketStore): TicketStatistics => store.statistics('1');

import { Cluster, type WorkerContext, runWorker, takeTokens } from '@destructwar/discord-cluster';
export const music = (): string => takeTokens({ music: 'MUSIC_TOKEN' }).music;
export const clusterResult = (cluster: Cluster): Promise<number> => cluster.run<number>('count', { a: 1 }, { key: 'x' });
export const clusterWorker = () => runWorker<{ volume: number }>((worker: WorkerContext<{ volume: number }>) => worker.handle('volume', () => worker.config.volume));

import { type Capabilities, Terminal, type WizardStep } from '@destructwar/terminal';
export const chosen = (terminal: Terminal): Promise<'a' | 'b'> => terminal.select<'a' | 'b'>('Pick', [{ label: 'A', value: 'a' }, { label: 'B', value: 'b' }]);
export const steps: WizardStep[] = [{ key: 'a', label: 'A' }, { key: 'b', type: 'confirm', label: 'B' }];
export const level = ({ color }: Capabilities): number => color;

import { type FoundTrack, Music, type Source } from '@destructwar/discord-music';
export const ownSource: Source = { name: 'x', search: async (): Promise<FoundTrack[]> => [] };
export const addMusic = (control: Control) => new Music(control, { folder: 'x', customSources: [ownSource] });

import { type LatencyReport, type Report, measureLatency, toCsv } from '@destructwar/network';
export const latency: Promise<LatencyReport> = measureLatency('example.com', { count: 1 });
export const exported = (report: Report): string => toCsv(report);

import { type BenchmarkReport, type Comparison, Suite, compareReports } from '@destructwar/benchmark';
export const measured: Promise<BenchmarkReport> = new Suite({ timeMs: 1 }).add('x', (value) => value + 1, { setup: () => 1 }).run();
export const compared = (a: BenchmarkReport, b: BenchmarkReport): Comparison => compareReports(a, b);

import { Images, type ProcessedImage } from '@destructwar/image';
export const small = (data: Uint8Array): Promise<ProcessedImage> => new Images({ maxBytes: 1000 }).process(data, { resize: { width: 10 }, format: 'webp' });

import { type DialectEstimate, estimateDialect } from '@destructwar/arabic-nlp';
import { type EvalReport, defineDataset, evaluate } from '@destructwar/ai-eval';
import { Prompt } from '@destructwar/prompt-engine';
import { AI, type AiResult, type Provider } from '@destructwar/ai-core';
export const dialect: DialectEstimate = estimateDialect('x');
export const evaluated: Promise<EvalReport> = evaluate(defineDataset({ name: 'x', version: '1', cases: [{ id: 'a', input: 'q', expected: 'a', reference: 'human' }] }), async (input) => input, { name: 'x' });
export const answered = (provider: Provider, prompt: Prompt): Promise<AiResult> => new AI({ provider }).generate(prompt.render({}));
