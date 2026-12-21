'use strict';

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');

const TIMEOUT_MS = 8000;

/**
 * Talks to the `wingmate-control` native helper, which turns commands into
 * real mouse and keyboard events. The helper is a long-lived process; one
 * JSON line in, one JSON line out, matched by id.
 *
 * This is the only place in Wingmate that can touch the mouse or keyboard.
 * Everything it does is driven by whatever calls `send()` — see agent.js for
 * the safety gate that sits in front of it.
 *
 * Events: 'error' (Error), 'exit'
 */
class Controller extends EventEmitter {
  constructor({ helperPath }) {
    super();
    this.helperPath = helperPath;
    this.proc = null;
    this.buf = '';
    this.nextId = 1;
    this.pending = new Map(); // id -> { resolve, reject, timer }
  }

  available() {
    return process.platform === 'darwin' && fs.existsSync(this.helperPath);
  }

  _ensureStarted() {
    if (this.proc) return;
    if (!this.available()) throw new Error('Control helper not built (run: npm run setup)');
    const proc = spawn(this.helperPath, [], { stdio: ['pipe', 'pipe', 'pipe'] });
    this.proc = proc;
    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', (chunk) => this._onData(chunk));
    let errText = '';
    proc.stderr.on('data', (d) => {
      errText = (errText + d).slice(-2000);
    });
    proc.on('error', (err) => this._onExit(err));
    proc.on('exit', (code) => {
      const last = errText.trim().split('\n').pop();
      this._onExit(code && code !== 0 ? new Error(last || `exit code ${code}`) : null);
    });
  }

  _onData(chunk) {
    this.buf += chunk;
    let idx;
    while ((idx = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, idx).trim();
      this.buf = this.buf.slice(idx + 1);
      if (!line) continue;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        continue;
      }
      const waiter = this.pending.get(msg.id);
      if (!waiter) continue;
      this.pending.delete(msg.id);
      clearTimeout(waiter.timer);
      if (msg.ok) waiter.resolve(msg);
      else waiter.reject(new Error(msg.error || 'control helper error'));
    }
  }

  _onExit(err) {
    const proc = this.proc;
    this.proc = null;
    for (const [, waiter] of this.pending) {
      clearTimeout(waiter.timer);
      waiter.reject(err || new Error('control helper exited'));
    }
    this.pending.clear();
    if (err) this.emit('error', err);
    if (proc) this.emit('exit');
  }

  /** Sends one command, e.g. {cmd:'click', x, y}. Resolves with the helper's reply. */
  send(command) {
    this._ensureStarted();
    const id = this.nextId++;
    const payload = JSON.stringify({ id, ...command }) + '\n';
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Control helper timed out on "${command.cmd}"`));
      }, TIMEOUT_MS);
      this.pending.set(id, { resolve, reject, timer });
      this.proc.stdin.write(payload, (err) => {
        if (err) {
          this.pending.delete(id);
          clearTimeout(timer);
          reject(err);
        }
      });
    });
  }

  stop() {
    const p = this.proc;
    this.proc = null;
    for (const [, waiter] of this.pending) {
      clearTimeout(waiter.timer);
      waiter.reject(new Error('Control helper stopped'));
    }
    this.pending.clear();
    if (p) p.kill('SIGTERM');
  }
}

function defaultHelperPath(app) {
  const name = 'wingmate-control';
  if (app.isPackaged) return path.join(process.resourcesPath, 'bin', name);
  return path.join(__dirname, '..', '..', 'native', 'bin', name);
}

module.exports = { Controller, defaultHelperPath };
