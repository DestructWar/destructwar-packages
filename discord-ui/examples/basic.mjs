// Prints the official payload of a settings panel. Nothing is sent to Discord.
import { fileURLToPath } from 'node:url';
import { IconSet, Interface } from '@destructwar/discord-ui';

const icons = await IconSet.load(process.argv[2] ?? fileURLToPath(new URL('.', import.meta.url)));
const ui = new Interface(icons);
const card = ui.settings({
  title: 'Ticket Settings', icon: 'ticket', id: 'settings:tickets', placeholder: 'Change a setting',
  settings: [{ id: 'role', label: 'Support role', value: '<@&123456789012345678>' }, { id: 'limit', label: 'Tickets per member', value: '1' }],
});
console.log(JSON.stringify(ui.message(card).components, null, 2));
