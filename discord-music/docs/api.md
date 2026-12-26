# API

## `new Music(control, options)`

Adds commands, buttons, settings and a dashboard page to a `Control` from `@destructwar/discord-control`. Create it before `client.login`, and call `start()` when the client is ready.

| Option | Default | Meaning |
| --- | --- | --- |
| `folder` | required | Holds `Library` and audio that is being played. Not in a synchronized folder. |
| `tokens` | none | One for each music bot. None: the main bot plays. |
| `sources` | library and archive.org | `{ library, archive, ytdlp: { hosts, search } }` |
| `customSources` | none | Your own `Source` objects, in place of the built-in ones |
| `tools` | from `PATH` | Full paths of `ffmpeg`, `ffprobe` and `ytdlp` |
| `maxMemoryMb` | 400 | A music bot above this is restarted |
| `downloadLimitMb` | 200 | Size of one audio file |
| `cluster` | none | More options for `@destructwar/discord-cluster` |
| `onError(error, source)` | none | Unexpected errors |

`start()`, `close()`, `refresh()`, `search.find(text)`, and `cluster` for the state of the processes.

## Commands

| Command | Meaning |
| --- | --- |
| `play <name or link>`, `p` | Plays a song or adds it to the queue |
| `queue`, `q` | Shows the queue and removes songs from it |
| `leave` | Leaves the voice channel |

## Settings

Volume at the start, maximum volume, length of the queue, time until the bot leaves, who controls the music, and allowed text channels.

## Your own source

```js
import { SearchEngine } from '@destructwar/discord-music';

const radio = {
  name: 'my-files',
  async search(query) {
    return [{ id: 'my-files:1', title: query, artist: null, url: null, durationMs: 60_000, score: 1, source: { type: 'library', path: 'one.mp3' } }];
  },
};
const engine = new SearchEngine({ sources: [radio] });
```

`score` from 0 to 1 says how well a track fits. Search stops at a source with 0.85 or more. `accepts(url)` and `resolve(url)` add support for links.

## Parts

`Player`, `VoiceLink`, `Downloads` and `MusicNode` play audio without any interface. `startMusicWorker()` is the whole program of a music bot process.

`FILTERS` lists the filters: 8D, Nightcore, Bass Boost, Vaporwave, Slow, Karaoke, Treble and Soft.
