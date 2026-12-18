'use strict';

const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pcm16ToWav } = require('./wav');
const { which } = require('./env');

// Things whisper likes to "hear" in silence or noise.
const HALLUCINATIONS = [
  /^\s*thank(s| you)( so much)?( for watching)?[.!]?\s*$/i,
  /^\s*(you|bye|okay|so)[.!]?\s*$/i,
  /^\s*please subscribe.*$/i,
  /^\s*\.+\s*$/,
];

function cleanTranscript(text) {
  let t = String(text || '')
    .replace(/\[[^\]]*\]/g, ' ') // [BLANK_AUDIO], [Music]
    .replace(/\([^)]*(music|applause|laugh|noise|silence|inaudible)[^)]*\)/gi, ' ')
    .replace(/\*[^*]*\*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (HALLUCINATIONS.some((re) => re.test(t))) return '';
  if (!/[\p{L}\p{N}]/u.test(t)) return '';
  return t;
}

/** Speech-to-text with whisper.cpp, run locally, one clip at a time. */
class Transcriber {
  constructor({ settings, modelsDir }) {
    this.settings = settings;
    this.modelsDir = modelsDir;
    this.tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wingmate-'));
    this.queue = Promise.resolve();
    this.counter = 0;
  }

  binary() {
    return which([this.settings.get('whisperPath'), 'whisper-cli', 'whisper-cpp', 'whisper']);
  }

  model() {
    const configured = this.settings.get('whisperModel');
    if (configured) return configured;
    for (const name of ['ggml-small.bin', 'ggml-base.bin', 'ggml-small.en.bin', 'ggml-base.en.bin', 'ggml-medium.bin']) {
      const p = path.join(this.modelsDir, name);
      if (fs.existsSync(p)) return p;
    }
    return path.join(this.modelsDir, 'ggml-small.bin');
  }

  status() {
    const bin = this.binary();
    const model = this.model();
    return { binary: bin, model, ready: Boolean(bin) && fs.existsSync(model) };
  }

  /** Transcribe a clip. Clips are processed in order, one at a time. */
  transcribe(pcm, { priority = false } = {}) {
    const job = () => this._run(pcm);
    const p = this.queue.then(job, job);
    this.queue = p.catch(() => {});
    if (priority) return p; // queue is FIFO; chat clips are short so this is fine
    return p;
  }

  _run(pcm) {
    const { binary, model, ready } = this.status();
    if (!ready) {
      return Promise.reject(
        new Error(!binary ? 'whisper.cpp is not installed (brew install whisper-cpp)' : `Speech model missing: ${model}`),
      );
    }
    const file = path.join(this.tmp, `clip-${process.pid}-${++this.counter}.wav`);
    fs.writeFileSync(file, pcm16ToWav(pcm));
    const lang = this.settings.get('language') || 'en';
    const threads = String(Math.max(2, Math.min(8, os.cpus().length - 2)));
    const args = ['-m', model, '-f', file, '-nt', '-np', '-l', lang, '-t', threads];
    return new Promise((resolve, reject) => {
      execFile(binary, args, { timeout: 60000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
        fs.rm(file, { force: true }, () => {});
        if (err) {
          reject(new Error(`whisper failed: ${String(stderr || err.message).trim().split('\n').pop()}`));
          return;
        }
        resolve(cleanTranscript(stdout));
      });
    });
  }

  dispose() {
    fs.rmSync(this.tmp, { recursive: true, force: true });
  }
}

module.exports = { Transcriber, cleanTranscript };
