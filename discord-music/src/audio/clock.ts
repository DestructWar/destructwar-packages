import { Readable } from 'node:stream';
import { type AudioPlayer, StreamType, createAudioPlayer, createAudioResource } from '@discordjs/voice';

// @discordjs/voice drives all players of a process with one timer. When the last one stops and another starts at the same moment, two timers run,
// and other servers lose every second packet. A silent player without a listener keeps the first timer running, so that this cannot happen.
const SILENCE = Buffer.from([0xf8, 0xff, 0xfe]); let users = 0; let clock: AudioPlayer | undefined; let resting = false;
function start(): void {
  if (clock || resting || users === 0) return;
  clock = createAudioPlayer(); clock.play(createAudioResource(new Readable({ objectMode: true, read() { this.push(SILENCE); } }), { inputType: StreamType.Opus }));
}
/** Keeps the timer running until the returned function is called. It stops a second after the last user. */
export function keepClock(): () => void {
  let held = true; users += 1; start();
  return () => {
    if (!held) return; held = false; users -= 1;
    if (users === 0) setTimeout(() => { if (users > 0 || !clock) return; clock.stop(true); clock = undefined; resting = true; setTimeout(() => { resting = false; start(); }, 50); }, 1000);
  };
}
