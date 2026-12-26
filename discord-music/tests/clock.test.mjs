import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { StreamType, createAudioPlayer, createAudioResource } from '@discordjs/voice';
import fakes from '../../tools/fake-voice.cjs';
import { keepClock } from '../dist/esm/audio/clock.js';

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); }); const SILENCE = Buffer.from([0xf8, 0xff, 0xfe]);
const sound = () => createAudioResource(new Readable({ objectMode: true, read() { this.push(SILENCE); } }), { inputType: StreamType.Opus });
/** The last song ends inside a cycle of the timer, and two others start at the same moment. Returns the share of packets that the worse one sent. */
async function overlap() {
  const voice = fakes.fakeVoice(); const [last, first, second] = ['a', 'b', 'c'].map((guildId) => { const player = createAudioPlayer(); const connection = voice.join({ guildId, channelId: '1' }); connection.subscribe(player); return { player, connection }; });
  await sleep(10); last.player.play(sound()); await sleep(60); const prepare = last.connection.prepareAudioPacket.bind(last.connection);
  await new Promise((resolve) => { last.connection.prepareAudioPacket = (packet) => { prepare(packet); last.connection.prepareAudioPacket = prepare; queueMicrotask(() => { last.player.stop(true); first.player.play(sound()); second.player.play(sound()); resolve(); }); }; });
  await sleep(400); const [a, b] = [first, second].map(({ connection }) => connection.packets.length); first.player.stop(true); second.player.stop(true); await sleep(60); return Math.min(a, b) / Math.max(a, b);
}
export const rounds = async (count) => { let halved = 0; for (let i = 0; i < count; i += 1) if (await overlap() < 0.75) halved += 1; return halved; };
if (process.argv[2] === 'compare') { console.log(process.version, 'without', await rounds(50)); const release = keepClock(); console.log(process.version, 'with', await rounds(50)); release(); }
else test('songs that end and start at the same moment do not halve the sound of other servers', async () => { const release = keepClock(); assert.equal(await rounds(10), 0); release(); release(); const again = keepClock(); assert.equal(await rounds(1), 0); again(); });
