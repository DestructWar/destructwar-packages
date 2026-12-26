// Works in a terminal and in a log file.
import { Terminal } from '@destructwar/terminal';

const terminal = new Terminal();
terminal.heading('Packages');
terminal.table([{ name: 'terminal', state: 'ready', files: 12 }, { name: 'network', state: 'planned', files: 0 }], ['name', { key: 'state', tone: (value) => (value === 'ready' ? 'success' : 'warning') }, { key: 'files', align: 'right' }]);
const progress = terminal.progress({ total: 40, label: 'Checking' });
for (let step = 0; step < 40; step += 1) { await new Promise((resolve) => { setTimeout(resolve, 10); }); progress.advance(); }
progress.finish();
terminal.warn('One package is not ready.');
terminal.close();
