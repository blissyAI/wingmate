'use strict';

const { spawn, execFile } = require('child_process');
const { EventEmitter } = require('events');
const { toSpeech } = require('./intent');

/**
 * Talks with the macOS system voice (`say`). Sentences are queued so speech
 * can start before Claude has finished its answer.
 * Emits 'start' when it begins talking and 'end' when the queue is empty.
 */
class Speaker extends EventEmitter {
  constructor({ settings }) {
    super();
    this.settings = settings;
    this.queue = [];
    this.proc = null;
    this.speaking = false;
  }

  enqueue(text) {
    const spoken = toSpeech(text);
    if (!spoken) return;
    this.queue.push(spoken);
    if (!this.proc) this._next();
  }

  _next() {
    const text = this.queue.shift();
    if (text === undefined) {
      this.proc = null;
      if (this.speaking) {
        this.speaking = false;
        this.emit('end');
      }
      return;
    }
    if (!this.speaking) {
      this.speaking = true;
      this.emit('start');
    }
    const args = [];
    const voice = this.settings.get('voice');
    if (voice) args.push('-v', voice);
    args.push('-r', String(this.settings.get('speechRate') || 195));
    args.push('--', text);
    const cmd = process.platform === 'darwin' ? 'say' : 'espeak';
    const proc = spawn(cmd, process.platform === 'darwin' ? args : [text], { stdio: 'ignore' });
    this.proc = proc;
    const done = () => {
      if (this.proc === proc) this._next();
    };
    proc.on('exit', done);
    proc.on('error', done);
  }

  /** Stop talking immediately and forget anything queued. */
  stop() {
    this.queue = [];
    const p = this.proc;
    this.proc = null;
    if (p) p.kill('SIGTERM');
    if (this.speaking) {
      this.speaking = false;
      this.emit('end');
    }
  }

  static listVoices() {
    return new Promise((resolve) => {
      if (process.platform !== 'darwin') return resolve([]);
      execFile('say', ['-v', '?'], (err, stdout) => {
        if (err) return resolve([]);
        const voices = stdout
          .split('\n')
          .map((line) => {
            const m = line.match(/^(.+?)\s{2,}([a-z]{2}[_-][A-Z]{2})/);
            return m ? { name: m[1].trim(), locale: m[2] } : null;
          })
          .filter(Boolean);
        resolve(voices);
      });
    });
  }
}

module.exports = { Speaker };
