import { type StandaloneApp, start as run } from './standalone.js';

/** The framework as a bot of its own: help, dashboard, settings, owners and logs. */
export const app: StandaloneApp = { packageName: '@destructwar/discord-control', command: 'destructwar-control', title: 'Management' };
export const start = (): Promise<void> => run(app);
