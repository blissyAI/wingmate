'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { Segmenter } = require('../src/main/vad');
const { pcm16ToWav } = require('../src/main/wav');

function tone(ms, amp) {
  const n = Math.round(16 * ms);
  const out = new Int16Array(n);
  for (let i = 0; i < n; i++) out[i] = Math.round(Math.sin(i / 3) * amp * 32767);
  return out;
}
const noise = (ms) => {
  const n = Math.round(16 * ms);
  const out = new Int16Array(n);
  for (let i = 0; i < n; i++) out[i] = Math.round((Math.random() - 0.5) * 60);
  return out;
};

test('splits speech separated by silence', () => {
  const segs = [];
  const s = new Segmenter({ silenceMs: 600, onSegment: (x) => segs.push(x) });
  s.push(noise(1000));
  s.push(tone(1200, 0.3));
  s.push(noise(900));
  s.push(tone(800, 0.3));
  s.push(noise(900));
  assert.strictEqual(segs.length, 2);
  assert.ok(segs[0].durationMs > 1200 && segs[0].durationMs < 2300, String(segs[0].durationMs));
});

test('ignores clicks shorter than minSpeech', () => {
  const segs = [];
  const s = new Segmenter({ silenceMs: 500, onSegment: (x) => segs.push(x) });
  s.push(noise(500));
  s.push(tone(90, 0.4));
  s.push(noise(900));
  assert.strictEqual(segs.length, 0);
});

test('caps very long speech', () => {
  const segs = [];
  const s = new Segmenter({ maxSegmentMs: 3000, onSegment: (x) => segs.push(x) });
  s.push(tone(7000, 0.3));
  assert.ok(segs.length >= 2);
});

test('flush emits in-progress speech', () => {
  const segs = [];
  const s = new Segmenter({ onSegment: (x) => segs.push(x) });
  s.push(tone(600, 0.3));
  s.flush();
  assert.strictEqual(segs.length, 1);
});

test('wav header', () => {
  const wav = pcm16ToWav(new Int16Array([1, -1, 2]));
  assert.strictEqual(wav.toString('ascii', 0, 4), 'RIFF');
  assert.strictEqual(wav.readUInt32LE(24), 16000);
  assert.strictEqual(wav.length, 44 + 6);
});
