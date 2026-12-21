'use strict';

const { EventEmitter } = require('events');
const fs = require('fs');
const { z } = require('zod');
const { resolveClaudeExecutable, InputQueue } = require('./brain');
const { claudeEnv } = require('./env');
const { assessRisk } = require('./safety');

let sdkPromise = null;
function loadSdk() {
  if (!sdkPromise) sdkPromise = import('@anthropic-ai/claude-agent-sdk');
  return sdkPromise;
}

const MAX_STEPS = 40; // guardrail against a runaway turn
const CONFIRM_TIMEOUT_MS = 45000; // fail closed: no answer means "no"

const ACT_SYSTEM_PROMPT = `You are Wingmate in Act mode: the user has asked you to take the wheel on their Mac for one task, the way OpenAI's Skydive or a Cluely-style agent would.

Tools you have:
- screenshot: look at the screen. Call this first, and again whenever you are not sure what changed.
- move_mouse, click, double_click, right_click, drag, scroll: control the mouse. Coordinates are the x,y you see on the most recent screenshot's own image, top-left origin — never guess coordinates without a recent screenshot.
- type_text: type literal text (any language/unicode).
- key: a keyboard shortcut as "cmd+tab", "cmd+shift+4", "return", "escape", etc. One combo per call.
- wait: pause briefly for something to load before you look again.

How to work:
- Take a screenshot before your first action and after anything that might have changed the screen (a click that opens something, a page load, a dialog). Don't act blind.
- One deliberate step at a time: look, act, look again. Small clicks beat big guesses.
- Narrate briefly in your reply as you go (one short sentence per step is plenty) so the user can follow along; you are not spoken aloud in this mode, your text is shown in a running log.
- Before anything that sends money, submits a payment, deletes or removes something, posts or sends a message publicly or to someone else, signs out, uninstalls, or otherwise can't be easily undone: say so in plain words and wait for the user to say go ahead, even if nothing technical stops you. The app will also pause you for some of these on its own, but do not rely on that — ask first regardless.
- If the task is ambiguous, or you are about to do something you were not clearly asked to do, stop and ask instead of guessing.
- If something looks wrong (unexpected dialog, login screen, error), stop and describe what you see instead of pushing through it.
- When the task is done, say so plainly and stop calling tools.
- The user's machine: this is their real computer, not a sandbox. Treat everything on screen as real.`;

/**
 * One Act-mode task, driven through the Claude Agent SDK with a small
 * in-process "control" MCP server (screenshot + mouse/keyboard) as the only
 * tools on offer. Every tool call passes through `canUseTool`, which is
 * where the safety gate (safety.js) and the user-confirmation flow live —
 * nothing reaches the native helper unless that gate allows it.
 *
 * Events:
 *   'delta' (text)                              — streamed reply text
 *   'step' ({ tool, input })                     — an action is about to run
 *   'confirm-request' ({ id, tool, input, reason }) — needs a yes/no from the user
 *   'confirm-resolved' ({ id, approved })
 *   'auth-error' (message), 'error' (Error)
 */
class ActSession extends EventEmitter {
  constructor({ settings, workDir, controller, captureScreenWithSize }) {
    super();
    this.settings = settings;
    this.workDir = workDir;
    this.controller = controller;
    this.captureScreenWithSize = captureScreenWithSize;
    this.query = null;
    this.input = null;
    this.current = null;
    this.chain = Promise.resolve();
    this.steps = 0;
    this.recentText = '';
    this.lastScreenshot = null; // { imageSize, screenSize, displayOrigin }
    this.stopped = false;
    this.pendingConfirms = new Map(); // id -> { resolve, timer }
  }

  _toRealPoint(x, y) {
    const s = this.lastScreenshot;
    if (!s) throw new Error('Take a screenshot before clicking or moving the mouse, so coordinates line up.');
    const sx = s.screenSize.width / s.imageSize.width;
    const sy = s.screenSize.height / s.imageSize.height;
    return {
      x: Math.round(s.displayOrigin.x + x * sx),
      y: Math.round(s.displayOrigin.y + y * sy),
    };
  }

  async _buildControlServer() {
    const { tool, createSdkMcpServer } = await loadSdk();
    const point = { x: z.number().describe('x on the latest screenshot image'), y: z.number().describe('y on the latest screenshot image') };
    const label = z.string().optional().describe('short plain description of what this targets, e.g. "Send button" — always include it');

    const takeShot = async () => {
      const { image, imageSize, screenSize, displayOrigin } = await this.captureScreenWithSize();
      this.lastScreenshot = { imageSize, screenSize, displayOrigin };
      return { content: [{ type: 'text', text: `Screenshot: ${imageSize.width}x${imageSize.height}. Use these pixel coordinates for clicks.` }, { type: 'image', data: image.source.data, mimeType: image.source.media_type }] };
    };

    const act = async (fn) => {
      await fn();
      return { content: [{ type: 'text', text: 'done' }] };
    };

    const tools = [
      tool('screenshot', 'Look at the current screen.', {}, takeShot),
      tool('move_mouse', 'Move the mouse without clicking.', point, (a) =>
        act(async () => {
          const p = this._toRealPoint(a.x, a.y);
          await this.controller.send({ cmd: 'move', x: p.x, y: p.y });
        })),
      tool('click', 'Click the mouse at a point on the latest screenshot.', { ...point, button: z.enum(['left', 'right']).optional(), label },
        (a) => act(async () => {
          const p = this._toRealPoint(a.x, a.y);
          this.recentText = a.label || '';
          await this.controller.send({ cmd: 'click', x: p.x, y: p.y, button: a.button || 'left', clicks: 1 });
        })),
      tool('double_click', 'Double-click at a point on the latest screenshot.', { ...point, label },
        (a) => act(async () => {
          const p = this._toRealPoint(a.x, a.y);
          this.recentText = a.label || '';
          await this.controller.send({ cmd: 'click', x: p.x, y: p.y, button: 'left', clicks: 2 });
        })),
      tool('right_click', 'Right-click at a point on the latest screenshot, e.g. for a context menu.', { ...point, label },
        (a) => act(async () => {
          const p = this._toRealPoint(a.x, a.y);
          this.recentText = a.label || '';
          await this.controller.send({ cmd: 'click', x: p.x, y: p.y, button: 'right', clicks: 1 });
        })),
      tool('drag', 'Press, drag and release, e.g. to move something or select text.',
        { x1: z.number(), y1: z.number(), x2: z.number(), y2: z.number(), button: z.enum(['left', 'right']).optional(), label },
        (a) => act(async () => {
          const from = this._toRealPoint(a.x1, a.y1);
          const to = this._toRealPoint(a.x2, a.y2);
          this.recentText = a.label || '';
          await this.controller.send({ cmd: 'drag', x1: from.x, y1: from.y, x2: to.x, y2: to.y, button: a.button || 'left' });
        })),
      tool('scroll', 'Scroll at a point. Positive dy scrolls down, positive dx scrolls right.',
        { ...point, dx: z.number().default(0), dy: z.number().default(0) },
        (a) => act(async () => {
          const p = this._toRealPoint(a.x, a.y);
          await this.controller.send({ cmd: 'scroll', x: p.x, y: p.y, dx: a.dx || 0, dy: a.dy || 0 });
        })),
      tool('type_text', 'Type literal text at the current cursor/focus.', { text: z.string(), label },
        (a) => act(async () => {
          this.recentText = a.label || a.text;
          await this.controller.send({ cmd: 'type', text: a.text });
        })),
      tool('key', 'Press a keyboard shortcut, e.g. "cmd+tab", "cmd+shift+4", "return", "escape".', { combo: z.string(), label },
        (a) => act(async () => {
          this.recentText = a.label || a.combo;
          await this.controller.send({ cmd: 'key', combo: a.combo });
        })),
      tool('wait', 'Pause before looking again, e.g. while a page loads.', { ms: z.number().min(0).max(5000).default(600) },
        (a) => act(async () => new Promise((r) => setTimeout(r, Math.min(5000, Math.max(0, a.ms || 600)))))),
    ];
    return createSdkMcpServer({ name: 'control', version: '1.0.0', tools });
  }

  async _start() {
    const { query } = await loadSdk();
    fs.mkdirSync(this.workDir, { recursive: true });
    this.input = new InputQueue();
    const controlServer = await this._buildControlServer();
    const canUseTool = async (toolName, input) => {
      if (this.stopped) return { behavior: 'deny', message: 'Act mode was stopped by the user.' };
      if (!toolName.startsWith('mcp__control__')) {
        return { behavior: 'deny', message: 'Only the screen/mouse/keyboard tools are available in Act mode.' };
      }
      this.steps += 1;
      if (this.steps > MAX_STEPS) {
        return { behavior: 'deny', message: `You have used ${MAX_STEPS} actions on this task. Stop here: summarize what you did and what is left, and wait for the user.` };
      }
      const short = toolName.replace('mcp__control__', '');
      const risk = assessRisk(short, input, this.recentText);
      if (risk && risk.risky) {
        const approved = await this._confirm(short, input, risk.reason);
        if (!approved) return { behavior: 'deny', message: `The user did not approve "${risk.reason}". Stop, explain what you were about to do and why, and wait — do not try a different way to do the same thing without asking again.` };
      }
      this.emit('step', { tool: short, input });
      return { behavior: 'allow' };
    };
    const options = {
      model: this.settings.get('model') || undefined,
      effort: this.settings.get('actEffort') || undefined,
      systemPrompt: ACT_SYSTEM_PROMPT,
      tools: [],
      mcpServers: { control: controlServer },
      // Deliberately no `allowedTools`: a bare tool name there auto-approves
      // the call before canUseTool runs, which would skip the safety gate
      // below entirely. Every mcp__control__* call must go through canUseTool.
      canUseTool,
      settingSources: [],
      includePartialMessages: true,
      persistSession: false,
      cwd: this.workDir,
      env: claudeEnv({ allowApiKey: this.settings.get('allowApiKey') }),
      pathToClaudeCodeExecutable: resolveClaudeExecutable(this.settings.get('claudePath')),
      stderr: (data) => {
        const line = String(data).trim();
        if (line) console.error(`[claude:act] ${line}`);
      },
    };
    const q = query({ prompt: this.input, options });
    this.query = q;
    this._pump(q).catch(() => {});
  }

  async _pump(q) {
    const live = () => this.query === q;
    try {
      for await (const msg of q) {
        if (!live()) break;
        this._handle(msg);
      }
      if (live()) this._fail(new Error('Act session ended'));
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

  _confirm(tool, input, reason) {
    return new Promise((resolve) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const timer = setTimeout(() => {
        this.pendingConfirms.delete(id);
        this.emit('confirm-resolved', { id, approved: false, reason: 'timed out' });
        resolve(false);
      }, CONFIRM_TIMEOUT_MS);
      this.pendingConfirms.set(id, { resolve, timer });
      this.emit('confirm-request', { id, tool, input, reason });
    });
  }

  /** The UI/voice layer calls this with the user's yes/no for a pending confirmation. */
  answerConfirm(id, approved) {
    const p = this.pendingConfirms.get(id);
    if (!p) return false;
    this.pendingConfirms.delete(id);
    clearTimeout(p.timer);
    p.resolve(Boolean(approved));
    this.emit('confirm-resolved', { id, approved: Boolean(approved) });
    return true;
  }

  hasPendingConfirm() {
    return this.pendingConfirms.size > 0;
  }

  /** Start one task. Resolves with Claude's final summary text. */
  task(text) {
    this.steps = 0;
    this.stopped = false; // a new instruction is a fresh grant to act, even after a stop()
    const run = async () => {
      if (!this.query) await this._start();
      return new Promise((resolve, reject) => {
        this.current = { resolve, reject, text: '', sawDelta: false };
        this.input.push({
          type: 'user',
          message: { role: 'user', content: text },
          parent_tool_use_id: null,
        });
      });
    };
    const p = this.chain.then(run, run);
    this.chain = p.catch(() => {});
    return p;
  }

  /** Hard stop: deny every pending confirmation and interrupt the model right away. */
  async stop() {
    this.stopped = true;
    for (const [id, p] of this.pendingConfirms) {
      clearTimeout(p.timer);
      p.resolve(false);
      this.emit('confirm-resolved', { id, approved: false, reason: 'stopped' });
    }
    this.pendingConfirms.clear();
    if (this.query && this.current) {
      try {
        await this.query.interrupt();
      } catch {
        // already finished
      }
    }
  }

  /** Forget the task and allow a new one (re-arms after stop()). */
  reset() {
    this.stopped = false;
    this.steps = 0;
    this.lastScreenshot = null;
    const q = this.query;
    const input = this.input;
    this.query = null;
    this.input = null;
    this._fail(new Error('Act session reset'));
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

module.exports = { ActSession };
