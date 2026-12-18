'use strict';

/**
 * Energy-based voice activity segmenter.
 *
 * Feed it 16 kHz mono Int16 PCM in chunks of any size. It splits the stream into
 * utterances: speech that starts above an adaptive noise floor and ends after
 * `silenceMs` of quiet (or when it reaches `maxSegmentMs`). Each finished
 * utterance is handed to `onSegment({ pcm, startedAt, durationMs })`.
 */
class Segmenter {
  constructor(opts = {}) {
    this.sampleRate = opts.sampleRate || 16000;
    this.frameMs = opts.frameMs || 30;
    this.silenceMs = opts.silenceMs || 800;
    this.minSpeechMs = opts.minSpeechMs || 350;
    this.maxSegmentMs = opts.maxSegmentMs || 20000;
    this.prerollMs = opts.prerollMs || 300;
    this.minThreshold = opts.minThreshold || 0.012;
    this.onSegment = opts.onSegment || (() => {});
    this.now = opts.now || (() => Date.now());

    this.frameSize = Math.round((this.sampleRate * this.frameMs) / 1000);
    this.reset();
  }

  reset() {
    this.pending = new Int16Array(0);
    this.preroll = [];
    this.frames = [];
    this.speaking = false;
    this.loudRun = 0;
    this.silentRun = 0;
    this.speechFrames = 0;
    this.startedAt = 0;
    if (this.noiseFloor === undefined) this.noiseFloor = 0.004;
  }

  setSilenceMs(ms) {
    this.silenceMs = ms;
  }

  /** Current speech threshold (RMS, 0..1). */
  get threshold() {
    return Math.max(this.noiseFloor * 3, this.minThreshold);
  }

  push(chunk) {
    const merged = new Int16Array(this.pending.length + chunk.length);
    merged.set(this.pending, 0);
    merged.set(chunk, this.pending.length);
    let offset = 0;
    while (merged.length - offset >= this.frameSize) {
      this._frame(merged.subarray(offset, offset + this.frameSize));
      offset += this.frameSize;
    }
    this.pending = merged.slice(offset);
  }

  /** Force-close the current utterance (e.g. when the user stops listening). */
  flush() {
    if (this.speaking) this._emit();
    this.reset();
  }

  _frame(frame) {
    const copy = Int16Array.from(frame);
    const level = rms(copy);
    const loud = level > this.threshold;

    if (!this.speaking) {
      // Track the room's background level only while nobody is talking.
      this.noiseFloor = Math.min(Math.max(this.noiseFloor * 0.95 + level * 0.05, 0.001), 0.05);
      this.preroll.push(copy);
      const maxPre = Math.ceil(this.prerollMs / this.frameMs);
      while (this.preroll.length > maxPre) this.preroll.shift();

      this.loudRun = loud ? this.loudRun + 1 : 0;
      if (this.loudRun >= 2) {
        this.speaking = true;
        this.frames = this.preroll.slice();
        this.preroll = [];
        this.speechFrames = this.loudRun;
        this.silentRun = 0;
        this.startedAt = this.now() - this.frames.length * this.frameMs;
      }
      return;
    }

    this.frames.push(copy);
    if (loud) {
      this.speechFrames += 1;
      this.silentRun = 0;
    } else {
      this.silentRun += 1;
    }

    const durationMs = this.frames.length * this.frameMs;
    if (this.silentRun * this.frameMs >= this.silenceMs || durationMs >= this.maxSegmentMs) {
      this._emit();
      const keepFloor = this.noiseFloor;
      this.reset();
      this.noiseFloor = keepFloor;
    }
  }

  _emit() {
    if (this.speechFrames * this.frameMs < this.minSpeechMs) return;
    const total = this.frames.reduce((n, f) => n + f.length, 0);
    const pcm = new Int16Array(total);
    let o = 0;
    for (const f of this.frames) {
      pcm.set(f, o);
      o += f.length;
    }
    this.onSegment({
      pcm,
      startedAt: this.startedAt,
      durationMs: Math.round((total / this.sampleRate) * 1000),
    });
  }
}

function rms(int16) {
  if (!int16.length) return 0;
  let sum = 0;
  for (let i = 0; i < int16.length; i++) {
    const v = int16[i] / 32768;
    sum += v * v;
  }
  return Math.sqrt(sum / int16.length);
}

module.exports = { Segmenter, rms };
