# API

## `new LogEngine(options)`

| Option | Default | Meaning |
| --- | --- | --- |
| `ui` | required | `Interface` from `@destructwar/discord-ui` |
| `channel(guildId, category)` | required | Channel ID, or nothing to skip the log |
| `templates` | `TEMPLATES` | Events with `category`, `icon`, `title`, `action` and `tone` |
| `design` | `identity` | `identity` or `timeline` |
| `timestamps` | `true` | Shows the time |
| `labels` | English | Texts for another language |
| `queueLimit` | 100 | Logs waiting for one channel. The oldest is dropped. |
| `repeatMs` | 10,000 | How long a `key` counts as logged |
| `collectMs` | 2,000 | How long a timeline collects events |
| `onError(error, entry)` | none | A log that could not be delivered |

- `send(guild, event, { person, action, fields, text, at, key, unconfirmed })` returns whether the log was queued. `text` is shown exactly as written. Values in `fields` are markdown, so use `plain` for text from members.
- `flush()` waits for queued logs. `close()` also refuses new ones. `dropped` counts logs that were not delivered.

The built-in categories are `members`, `moderation`, `messages`, `roles`, `server` and `voice`.

## `logGuildEvents(client, engine, options)`

Returns a function that stops listening. Options: `content` shows deleted and edited text (off by default), `ignore({ guildId, channelId, userId })` skips events, `attribution`, and `onError`. Messages in log channels are never logged.

## `new Attribution({ waitMs })`

`record(guildId, entry)` stores an audit log entry. `find(Attribution.key(guildId, action, targetId, channelId))` returns the member who acted, or `undefined`. It answers only when entries and events of the same moment match one to one.

## `previewV3(sdk, entry)`

Builds the log with [`@destructwar/components-v3`](https://github.com/DestructWar/discord-components-v3), for its renderer and playground. Discord cannot display V3.
