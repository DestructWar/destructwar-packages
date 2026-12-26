# API

## `new Tickets(control, options)`

Adds commands, dashboard pages, settings and buttons to a `Control` from `@destructwar/discord-control`. Create it before `client.login`.

| Option | Default | Meaning |
| --- | --- | --- |
| `channelName` | `ticket-{number}` | `{number}` and `{member}` are replaced |
| `onError(error)` | none | Errors of the regular maintenance |

| Member | Meaning |
| --- | --- |
| `panel(guild)` | The message that opens tickets, ready to send |
| `open(member, typeId)` | Opens a ticket and returns its channel |
| `closeTicket(ticket, by)` | Saves the transcript and locks the channel. `by` is `{ id, username }`. |
| `maintain()` | Inactivity, deletion and expiry. Runs by itself every five minutes. |
| `isStaff(member, ticket)` | Whether a member belongs to the team of a ticket |
| `store` | The `TicketStore` below |
| `close()` | Stops timers and listeners |

## Commands

| Command | Who | Meaning |
| --- | --- | --- |
| `ticketpanel` | Owners | Sends the panel |
| `ticketstats` | Staff | Shows statistics |

## Settings

Open tickets per member, panel text, welcome text, inactivity (72 hours), deletion of closed tickets (24 hours), transcripts, and how long transcripts stay (90 days).

## `TicketStore`

`types(guildId)`, `get(id, guildId)`, `byChannel(channelId)`, `openOf(guildId, userId)`, `living(guildId)`, `transcript(id)` and `statistics(guildId, since)`.

```js
import { Database } from '@destructwar/discord-control';
import { TicketStore } from '@destructwar/discord-tickets';

const store = new TicketStore(new Database(':memory:'));
const { opened, averageRating, staff } = store.statistics('123456789012345678');
```

## Transcripts

`createTranscript(channel, title, limit)` returns `{ html, messages, complete }`, where `html` is compressed. `readTranscript(html)` returns the page.
