# API

## `new Control(options)`

Create it before `client.login`. Required: `client`, `ui`, `database`.

| Option | Default | Meaning |
| --- | --- | --- |
| `prefix` | `!` | Changeable for each server in the dashboard |
| `owners` | owner of the application | User IDs. The first is the main owner. |
| `overrides` | none | `{ command: { aliases, enabled } }`, for a configuration file |
| `templates` | none | More log templates, see `@destructwar/discord-logs` |
| `title`, `logo`, `categoryIcons`, `helpText` | English, own icons | Look of the help menu and dashboard |
| `builtInCommands` | `true` | `help`, `dashboard`, `profile`, `server` |
| `panelMs` | 10 minutes | How long a member's panel works |
| `limit` | 12 in 10 seconds | Requests of one member |
| `onError(error, { reference, source })` | none | Unexpected errors. Members see only the reference. |

It has `commands`, `router`, `settings`, `access`, `panels`, `logs` and `database`. The event `restart` fires after somebody confirmed a restart. `close()` stops listening.

## Commands

`control.commands.add({ name, aliases, description, category, access, cooldownMs, hidden, run })`

`run` receives `{ member, guild, channel, message, args, text, reply }`. `access` is `{ level, permissions }`: `everyone`, `staff`, `owner` or `main`, and Discord permissions that open the command as well.

Throw a `UserError` to show its message to the member.

## Buttons, menus and forms

```js
import { UserError } from '@destructwar/discord-control';

export function addVote(control) {
  control.router.on('vote', { level: 'everyone' }, async ({ interaction, args, show }) => {
    if (!args[0]) throw new UserError('This vote does not exist.');
    await show({ parts: [`${interaction.user} voted ${args[0]}.`] });
  });
  // For everybody. Pass a user ID instead of undefined for one member.
  return { id: control.router.id('vote', undefined, 'yes'), label: 'Yes' };
}
```

A handler receives `interaction`, `args`, `values` of a menu, `field(name)` of a form, `show(card)`, `secret(card)` for a private answer, and `ask(id, title, label, options)` for a form. `router.confirm(userId, { title, text, label, cancel }, run)` returns a card that asks first. Its button works once.

## Settings

`settings.define({ id, title, icon, settings })` adds a page to the dashboard. Types: `boolean`, `text`, `integer`, `choice`, `channel`, `role`, `channels`, `roles`. Then `get(guildId, key)`, `set(guildId, key, value, userId)`, `describe(guildId, key)` and `onChange(listener)`.

## Storage

`new Database(file).migrate('my-module', [sql, sql])` runs new steps once. Then `get`, `all`, `run` and `transaction`. `new Backups(file, folder, keep)` has `create`, `list`, `prepareRestore` and `applyRestore`.

## Your own standalone bot

`startApp(app)` and `runCli(app, iconFolder)` give another package the same commands. `app` is a `StandaloneApp` with `packageName`, `command`, `title`, `icons`, `intents`, `config`, `migrate(database)` and `setup(control)`.
