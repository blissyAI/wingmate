'use strict';

const { spawn } = require('child_process');
const { EventEmitter } = require('events');
const fs = require('fs');
const path = require('path');

/**
 * Runs the native `wingmate-audio` helper, which records the Mac's system
 * audio (the other people in a call) through ScreenCaptureKit and writes
 * 16 kHz mono 16-bit PCM to stdout.
 * Events: 'pcm' (Int16Array), 'error' (Error), 'exit'
 */
class SystemAudio extends EventEmitter {
  constructor({ helperPath }) {
    super();
    this.helperPath = helperPath;
    this.proc = null;
    this.leftover = Buffer.alloc(0);
  }

  available() {
    return process.platform === 'darwin' && fs.existsSync(this.helperPath);
  }

  start() {
    if (this.proc) return;
    if (!this.available()) {
      this.emit('error', new Error('System audio helper not built (run: npm run setup)'));
      return;
    }
    const proc = spawn(this.helperPath, [], { stdio: ['ignore', 'pipe', 'pipe'] });
    this.proc = proc;
    proc.stdout.on('data', (chunk) => {
      let buf = this.leftover.length ? Buffer.concat([this.leftover, chunk]) : chunk;
      const usable = buf.length - (buf.length % 2);
      this.leftover = buf.subarray(usable);
      if (!usable) return;
      const copy = Buffer.from(buf.subarray(0, usable));
      this.emit('pcm', new Int16Array(copy.buffer, copy.byteOffset, usable / 2));
    });
    let errText = '';
    proc.stderr.on('data', (d) => {
      errText = (errText + d).slice(-2000);
    });
    proc.on('error', (err) => this.emit('error', err));
    proc.on('exit', (code) => {
      if (this.proc === proc) this.proc = null;
      if (code && code !== 0) {
        const last = errText.trim().split('\n').pop() || `exit code ${code}`;
        this.emit('error', new Error(`System audio stopped: ${last}`));
      }
      this.emit('exit', code);
    });
  }

  stop() {
    const p = this.proc;
    this.proc = null;
    this.leftover = Buffer.alloc(0);
    if (p) p.kill('SIGTERM');
  }
}

function defaultHelperPath(app) {
  const name = 'wingmate-audio';
  if (app.isPackaged) return path.join(process.resourcesPath, 'bin', name);
  return path.join(__dirname, '..', '..', 'native', 'bin', name);
}

module.exports = { SystemAudio, defaultHelperPath };
