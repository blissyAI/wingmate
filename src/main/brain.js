'use strict';

const { EventEmitter } = require('events');
const fs = require('fs');
const path = require('path');
const { claudeEnv, which } = require('./env');

let sdkPromise = null;
function loadSdk() {
  // The Agent SDK is an ES module; load it lazily from CommonJS.
  if (!sdkPromise) sdkPromise = import('@anthropic-ai/claude-agent-sdk');
  return sdkPromise;
}

/**
 * Where the Claude Code binary lives. In a packaged app the SDK's bundled
 * binary sits inside app.asar, which cannot be executed, so point at the
 * unpacked copy instead.
 */
function resolveClaudeExecutable(configured) {
  if (configured) return which([configured]) || configured;
  const pkg = `@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}`;
  try {
    const dir = path.dirname(require.resolve(`${pkg}/package.json`));
    for (const name of ['claude', 'claude.exe']) {
      const p = path.join(dir, name).replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);
      if (fs.existsSync(p)) return p;
    }
  } catch {
    // not installed for this platform; let the SDK decide
  }
  return undefined;
}

/** A queue that an async generator can wait on. */
class InputQueue {
  constructor() {
    this.items = [];
    this.waiters = [];
    this.closed = false;
  }
  push(item) {
    const w = this.waiters.shift();
    if (w) w({ value: item, done: false });
    else this.items.push(item);
  }
  close() {
    this.closed = true;
    for (const w of this.waiters.splice(0)) w({ value: undefined, done: true });
  }
  [Symbol.asyncIterator]() {
    return {
      next: () => {
        if (this.items.length) return Promise.resolve({ value: this.items.shift(), done: false });
        if (this.closed) return Promise.resolve({ value: undefined, done: true });
        return new Promise((resolve) => this.waiters.push(resolve));
      },
      return: () => {
        this.close();
        return Promise.resolve({ value: undefined, done: true });
      },
    };
  }
}

/**
 * One long-lived Claude conversation, driven through the Claude Agent SDK.
 * The SDK runs Claude Code, which signs in with the user's Claude account,
 * so usage counts against their Claude subscription.
 *
 * Built-in tools are switched off: Wingmate only needs Claude to look and talk.
 *
 * Events: 'delta' (text), 'auth-error' (message), 'error' (Error)
 */
class ClaudeSession extends EventEmitter {
  constructor({ name, systemPrompt, settings, effortKey, workDir }) {
    super();
    this.name = name;
    this.systemPrompt = systemPrompt;
    this.settings = settings;
    this.effortKey = effortKey;
    this.workDir = workDir;
    this.query = null;
    this.input = null;
    this.current = null; // { resolve, reject, text, sawDelta }
    this.chain = Promise.resolve();
  }

  async _start() {
    const { query } = await loadSdk();
    fs.mkdirSync(this.workDir, { recursive: true });
    this.input = new InputQueue();
    const options = {
      model: this.settings.get('model') || undefined,
      effort: this.settings.get(this.effortKey) || undefined,
      systemPrompt: typeof this.systemPrompt === 'function' ? this.systemPrompt() : this.systemPrompt,
      tools: [],
      settingSources: [],
      includePartialMessages: true,
      persistSession: false,
      cwd: this.workDir,
      env: claudeEnv({ allowApiKey: this.settings.get('allowApiKey') }),
      pathToClaudeCodeExecutable: resolveClaudeExecutable(this.settings.get('claudePath')),
      stderr: (data) => {
        const line = String(data).trim();
        if (line) console.error(`[claude:${this.name}] ${line}`);
      },
    };
    const q = query({ prompt: this.input, options });
    this.query = q;
    this._pump(q).catch(() => {});
  }

  async _pump(q) {
    // A query that was replaced by reset() must not touch the newer turn.
    const live = () => this.query === q;
    try {
      for await (const msg of q) {
        if (!live()) break;
        this._handle(msg);
      }
      if (live()) this._fail(new Error('Claude session ended'));
    } catch (err) {
      if (!live()) return;
      const message = String((err && err.message) || err);
      if (/log ?in|logged in|auth|credential|401|unauthor/i.test(message)) this.emit('auth-error', message);
      this._fail(err instanceof Error ? err : new Error(message));
    } finally {
      if (this.query === q) {
        this.query = null;
        this.input = null;
      }
    }
  }

  _handle(msg) {
    const cur = this.current;
    switch (msg.type) {
      case 'stream_event': {
        const ev = msg.event;
        if (msg.parent_tool_use_id || !cur) return;
        if (ev && ev.type === 'content_block_delta' && ev.delta && ev.delta.type === 'text_delta') {
          cur.sawDelta = true;
          cur.text += ev.delta.text;
          this.emit('delta', ev.delta.text);
        }
        return;
      }
      case 'assistant': {
        if (msg.parent_tool_use_id || !cur) return;
        if (msg.error) cur.assistantError = String(msg.error);
        if (cur.sawDelta) return;
        const blocks = (msg.message && msg.message.content) || [];
        for (const b of blocks) {
          if (b.type === 'text' && b.text) {
            cur.text += b.text;
            this.emit('delta', b.text);
          }
        }
        return;
      }
      case 'auth_status': {
        if (msg.error) this.emit('auth-error', msg.error);
        return;
      }
      case 'result': {
        if (!cur) return;
        this.current = null;
        if (msg.subtype === 'success' && !msg.is_error) {
          cur.resolve((cur.text || msg.result || '').trim());
        } else {
          const why = cur.assistantError || (msg.errors && msg.errors.join('; ')) || msg.result || msg.subtype;
          if (/auth|log ?in|credential|401/i.test(String(why))) this.emit('auth-error', String(why));
          cur.reject(new Error(`Claude: ${why}`));
        }
        return;
      }
      default:
        return;
    }
  }

  _fail(err) {
    const cur = this.current;
    this.current = null;
    if (cur) cur.reject(err);
  }

  /**
   * Send one user turn. `content` is a string or an array of Messages API
   * content blocks (text / image). Resolves with the full reply text.
   * Turns are sent one after another.
   */
  ask(content) {
    const run = async () => {
      if (!this.query) await this._start();
      return new Promise((resolve, reject) => {
        this.current = { resolve, reject, text: '', sawDelta: false };
        this.input.push({
          type: 'user',
          message: { role: 'user', content },
          parent_tool_use_id: null,
        });
      });
    };
    const p = this.chain.then(run, run);
    this.chain = p.catch(() => {});
    return p;
  }

  /** Stop the reply that is being generated, if any. */
  async interrupt() {
    if (this.query && this.current) {
      try {
        await this.query.interrupt();
      } catch {
        // already finished
      }
    }
  }

  /** Forget the conversation (next ask starts a new one). */
  reset() {
    const q = this.query;
    const input = this.input;
    this.query = null;
    this.input = null;
    this._fail(new Error('Conversation reset'));
    if (input) input.close();
    if (q) {
      try {
        q.close();
      } catch {
        // ignore
      }
    }
  }
}

module.exports = { ClaudeSession, resolveClaudeExecutable, InputQueue };
