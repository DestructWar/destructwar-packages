# @destructwar/terminal

Menus, questions, tables, progress and live views for command line programs. No dependencies.

- Black background, white text, yellow warnings, red errors, green success
- Plain text without escape codes when the output is a file, a log or automation
- Answers can come from a file or a pipe
- Correct columns for Arabic marks, wide letters and emoji
- Text from outside cannot control the terminal

## Install

```bash
npm install @destructwar/terminal
```

## Use

```js
import { Terminal } from '@destructwar/terminal';

const terminal = new Terminal();
const project = await terminal.select('Project', [{ label: 'Website', value: 'web' }, { label: 'Bot', value: 'bot', hint: 'Discord' }]);
const spinner = terminal.spinner('Checking files');
await new Promise((resolve) => { setTimeout(resolve, 500); });
spinner.succeed('All files are ready');

const progress = terminal.progress({ total: 20, label: 'Copying', unit: 'files' });
for (let file = 0; file < 20; file += 1) progress.advance();
progress.finish();

terminal.table([{ name: project, size: 1200 }], ['name', { key: 'size', align: 'right' }]);
terminal.warn('One file is large.');
terminal.close();
```

More: [API](docs/api.md), [security](SECURITY.md).

## Known limitations

- Images are not shown. Most terminals cannot display them.
- The order of Arabic and Latin text in one line is up to the terminal. Many consoles do not turn Arabic around correctly.
- On Windows, the old console window gets ASCII characters. Windows Terminal gets all of them.
- Tested with a simulated terminal. The look in each terminal program can differ.

## License

[MIT](LICENSE).
