'use strict';
// A voice connection in memory. The audio player, FFmpeg and Opus are real: every packet that would go to Discord is kept.
const { EventEmitter } = require('node:events');
const { VoiceConnectionStatus: S } = require('@discordjs/voice');
const OpusScript = require('opusscript');

class FakeConnection extends EventEmitter {
  constructor(joinConfig, { readyMs = 1, ready = true } = {}) { super(); this.joinConfig = { ...joinConfig }; this.state = { status: S.Signalling }; this.packets = []; this.rejoins = 0; this.recover = true; if (ready) setTimeout(() => this.become(S.Ready), readyMs); }
  become(status, extra = {}) { const before = this.state; if (before.status === S.Destroyed) return; this.state = { ...before, ...extra, status }; this.emit('stateChange', before, this.state); this.emit(status, before, this.state); }
  subscribe(player) { this.subscription?.unsubscribe(); this.subscription = player.subscribe(this); return this.subscription; }
  onSubscriptionRemoved() { this.subscription = undefined; }
  prepareAudioPacket(packet) { this.next = packet; }
  dispatchAudio() { if (this.next) this.packets.push(this.next); this.next = undefined; return true; }
  setSpeaking() { return true; }
  rejoin() { this.rejoins += 1; if (this.recover) setTimeout(() => this.become(S.Ready), 1); return true; }
  destroy() { this.subscription?.unsubscribe(); this.become(S.Destroyed); }
}
/** Stands in for `joinVoiceChannel`: one connection for each server, which moves when it is asked for another channel. */
function fakeVoice(options = {}) {
  const connections = []; const open = new Map();
  const join = (config) => {
    let connection = open.get(config.guildId);
    if (connection && connection.state.status !== S.Destroyed) { connection.joinConfig = { ...config }; connection.become(S.Signalling); setTimeout(() => connection.become(S.Ready), 1); return connection; }
    connection = new FakeConnection(config, { ...options, ...options.next?.() }); connections.push(connection); open.set(config.guildId, connection); return connection;
  };
  return { join, connections, last: () => connections.at(-1) };
}
/** Decodes Opus packets to one channel of samples between -1 and 1. */
function decodePackets(packets, channel = 0) {
  const decoder = new OpusScript(48_000, 2, OpusScript.Application.AUDIO); const samples = [];
  for (const packet of packets) { const pcm = Buffer.from(decoder.decode(packet)); for (let i = channel * 2; i + 1 < pcm.length; i += 4) samples.push(pcm.readInt16LE(i) / 32768); }
  decoder.delete(); return Float64Array.from(samples);
}
/** Strength of one frequency (Goertzel), 1 for a full-scale sine. */
function level(samples, frequency, rate = 48_000) {
  const k = 2 * Math.cos((2 * Math.PI * frequency) / rate); let a = 0; let b = 0;
  for (const sample of samples) [a, b] = [sample + k * a - b, a];
  return (2 * Math.sqrt(Math.max(0, a * a + b * b - k * a * b))) / samples.length;
}
const rms = (samples) => Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length);
module.exports = { FakeConnection, decodePackets, fakeVoice, level, rms };
