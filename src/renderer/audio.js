'use strict';

// Hidden window that captures the microphone (and, optionally, a loopback
// input device such as BlackHole for call audio), resamples to 16 kHz mono
// 16-bit PCM and streams it to the main process in ~100 ms chunks.

const TARGET_RATE = 16000;
const CHUNK = 1600; // 100 ms at 16 kHz

class Capture {
  constructor(channel, { levels = false } = {}) {
    this.channel = channel;
    this.levels = levels;
    this.ctx = null;
    this.stream = null;
    this.deviceId = null;
    this.out = new Int16Array(CHUNK);
    this.outLen = 0;
    this.pos = 0; // fractional resampling position
    this.acc = 0;
    this.accN = 0;
    this.lastLevel = 0;
  }

  async start(deviceId) {
    if (this.ctx && this.deviceId === (deviceId || '')) return;
    await this.stop();
    this.deviceId = deviceId || '';
    const audio = {
      channelCount: 1,
      echoCancellation: this.channel === 'audio:mic',
      noiseSuppression: this.channel === 'audio:mic',
      autoGainControl: this.channel === 'audio:mic',
    };
    if (deviceId) audio.deviceId = { exact: deviceId };
    this.stream = await navigator.mediaDevices.getUserMedia({ audio, video: false });
    this.ctx = new AudioContext();
    await this.ctx.audioWorklet.addModule('audio-worklet.js');
    const src = this.ctx.createMediaStreamSource(this.stream);
    const node = new AudioWorkletNode(this.ctx, 'wingmate-tap');
    const step = this.ctx.sampleRate / TARGET_RATE;
    node.port.onmessage = (e) => this.feed(e.data, step);
    src.connect(node);
    // Keep the graph running without playing anything back.
    const mute = this.ctx.createGain();
    mute.gain.value = 0;
    node.connect(mute).connect(this.ctx.destination);
  }

  feed(samples, step) {
    let peak = 0;
    for (let i = 0; i < samples.length; i++) {
      const v = samples[i];
      this.acc += v;
      this.accN += 1;
      this.pos += 1;
      if (this.pos >= step) {
        this.pos -= step;
        const s = Math.max(-1, Math.min(1, this.acc / this.accN));
        this.acc = 0;
        this.accN = 0;
        this.out[this.outLen++] = s * 32767;
        const a = Math.abs(s);
        if (a > peak) peak = a;
        if (this.outLen === CHUNK) {
          const buf = this.out.slice().buffer;
          window.wm.send(this.channel, buf);
          this.outLen = 0;
        }
      }
    }
    if (this.levels) {
      const now = performance.now();
      if (now - this.lastLevel > 80) {
        this.lastLevel = now;
        window.wm.send('audio:level', Math.min(1, peak * 2.5));
      }
    }
  }

  async stop() {
    if (this.stream) this.stream.getTracks().forEach((t) => t.stop());
    if (this.ctx) await this.ctx.close().catch(() => {});
    this.stream = null;
    this.ctx = null;
    this.deviceId = null;
    this.outLen = 0;
  }
}

const mic = new Capture('audio:mic', { levels: true });
const sys = new Capture('audio:system');

window.wm.on('audio:config', async (cfg) => {
  try {
    if (cfg.micOn) await mic.start(cfg.micDeviceId);
    else await mic.stop();
  } catch (err) {
    window.wm.send('audio:error', err.message || String(err));
  }
  try {
    if (cfg.systemDeviceOn && cfg.systemDeviceId) await sys.start(cfg.systemDeviceId);
    else await sys.stop();
  } catch (err) {
    window.wm.send('audio:error', `call-audio device: ${err.message || err}`);
  }
});
