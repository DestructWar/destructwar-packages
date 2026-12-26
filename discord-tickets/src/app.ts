import { type StandaloneApp, startApp } from '@destructwar/discord-control';
import { s } from '@destructwar/config';
import { TICKET_ICONS, TICKET_TEMPLATES, Tickets } from './tickets.js';
import { MIGRATIONS } from './store.js';

/** The ticket system as a bot of its own. */
export const app: StandaloneApp = {
  packageName: '@destructwar/discord-tickets', command: 'destructwar-tickets', title: 'Ticket Management', icons: TICKET_ICONS,
  config: { tickets: s.object({ channelName: s.string({ default: 'ticket-{number}', maxLength: 80, description: 'Name of ticket channels, with {number} and {member}' }) }) },
  options: { templates: TICKET_TEMPLATES, logo: 'ticket', categoryIcons: { Tickets: 'ticket' } },
  migrate: (database) => { database.migrate('tickets', MIGRATIONS); },
  setup: (control, { config }) => { const tickets = new Tickets(control, { channelName: (config.tickets as { channelName: string }).channelName, onError: (error) => control.options.onError?.(error, { reference: 'maintenance', source: 'tickets' }) }); return () => tickets.close(); },
};
export const start = (): Promise<void> => startApp(app);
