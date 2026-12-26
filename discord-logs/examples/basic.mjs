// Draws a log without connecting to Discord.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { IconSet, Interface } from '@destructwar/discord-ui';
import { LogEngine, TEMPLATES } from '@destructwar/discord-logs';

const icons = path.dirname(fileURLToPath(import.meta.resolve('@destructwar/icons/assets/png/people/user.png')));
const engine = new LogEngine({ ui: new Interface(await IconSet.load(icons)), channel: () => undefined });
const card = engine.card({ event: 'memberJoin', template: TEMPLATES.memberJoin, at: Date.now(), person: { id: '123456789012345678', username: 'nova' } });
console.log(card.parts.filter((part) => typeof part === 'string').join('\n'));
