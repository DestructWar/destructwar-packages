import { Readable } from 'node:stream';
import OpusScript from 'opusscript';

const SAMPLES = 960; const BYTES = SAMPLES * 4; const SET_BITRATE = 4002;
/** Turns PCM into Opus packets one by one, only when the player asks. So a new volume is heard at once, not after a second of prepared audio. */
export class OpusStream extends Readable {
  private readonly encoder: OpusScript; private ended = false; private waiting = false; private target = 1; private gain: number;
  constructor(private readonly source: Readable, volume: number) {
    super({ objectMode: true, highWaterMark: 2 });
    this.encoder = new OpusScript(48_000, 2, OpusScript.Application.AUDIO); this.encoder.encoderCTL(SET_BITRATE, 128_000); this.setVolume(volume); this.gain = this.target;
    const more = () => { if (this.waiting) this._read(); }; source.on('readable', more); source.on('end', more); source.on('close', more);
  }
  /** Percent. The curve follows how loudness is heard. */
  setVolume(percent: number): void { this.target = (percent / 100) ** 1.66; }
  override _read(): void {
    this.waiting = false; if (this.ended) return; let pcm = this.source.read(BYTES) as Buffer | null;
    if (!pcm) { if (this.source.readableEnded || this.source.destroyed) this.push(null); else this.waiting = true; return; }
    // The last part of a song is filled with silence.
    if (pcm.length < BYTES) pcm = Buffer.concat([pcm, Buffer.alloc(BYTES - pcm.length)]);
    if (this.gain !== 1 || this.target !== 1) {
      const step = (this.target - this.gain) / SAMPLES;
      for (let i = 0; i < SAMPLES; i += 1) { this.gain += step; for (const at of [i * 4, i * 4 + 2]) pcm.writeInt16LE(Math.max(-32_768, Math.min(32_767, Math.round(pcm.readInt16LE(at) * this.gain))), at); }
      this.gain = this.target;
    }
    this.push(this.encoder.encode(pcm, SAMPLES));
  }
  override _destroy(error: Error | null, done: (error?: Error | null) => void): void { if (!this.ended) { this.ended = true; this.encoder.delete(); } done(error); }
}
