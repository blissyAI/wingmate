'use strict';

const { screen } = require('electron');

/**
 * Moves the bubble window so it trails a little behind the mouse pointer,
 * flipping sides near the screen edges.
 */
class CursorFollower {
  constructor({ win, settings, size, onSide }) {
    this.win = win;
    this.settings = settings;
    this.size = size; // { width, height }
    this.onSide = onSide || (() => {});
    this.x = null;
    this.y = null;
    this.side = 'right';
    this.timer = null;
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => this.tick(), 16);
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
  }

  tick() {
    if (!this.win || this.win.isDestroyed() || !this.win.isVisible()) return;
    const p = screen.getCursorScreenPoint();
    const area = screen.getDisplayNearestPoint(p).workArea;
    const ox = this.settings.get('bubbleOffsetX');
    const oy = this.settings.get('bubbleOffsetY');
    const { width, height } = this.size;

    let side = this.side;
    if (p.x + ox + width > area.x + area.width) side = 'left';
    else if (p.x - ox - width < area.x) side = 'right';
    else if (side === 'left' && p.x + ox + width < area.x + area.width - 80) side = 'right';
    if (side !== this.side) {
      this.side = side;
      this.onSide(side);
    }

    let tx = side === 'right' ? p.x + ox : p.x - ox - width;
    let ty = p.y + oy;
    if (ty + height > area.y + area.height) ty = p.y - oy - height;
    tx = Math.max(area.x, Math.min(tx, area.x + area.width - width));
    ty = Math.max(area.y, Math.min(ty, area.y + area.height - height));

    if (this.x === null || Math.abs(tx - this.x) > 1500 || Math.abs(ty - this.y) > 1500) {
      this.x = tx;
      this.y = ty;
    } else {
      const k = Math.max(0.05, Math.min(1, this.settings.get('followSmoothing')));
      this.x += (tx - this.x) * k;
      this.y += (ty - this.y) * k;
    }
    const nx = Math.round(this.x);
    const ny = Math.round(this.y);
    const [cx, cy] = this.win.getPosition();
    if (nx !== cx || ny !== cy) this.win.setPosition(nx, ny, false);
  }
}

/**
 * Global right-click watcher (needs the Accessibility / Input Monitoring
 * permission on macOS). Calls onReveal() when the configured trigger fires.
 */
class RevealTrigger {
  constructor({ settings, onReveal, onError }) {
    this.settings = settings;
    this.onReveal = onReveal;
    this.onError = onError || (() => {});
    this.hook = null;
    this.running = false;
  }

  start() {
    if (this.running || this.settings.get('revealTrigger') === 'off') return;
    try {
      const { uIOhook } = require('uiohook-napi');
      this.hook = uIOhook;
      uIOhook.on('mousedown', (e) => {
        const mode = this.settings.get('revealTrigger');
        if (e.button !== 2 || mode === 'off') return;
        if (mode === 'option-right-click' && !e.altKey) return;
        this.onReveal();
      });
      uIOhook.start();
      this.running = true;
    } catch (err) {
      this.onError(err);
    }
  }

  stop() {
    if (this.hook && this.running) {
      try {
        this.hook.stop();
      } catch {
        // ignore
      }
    }
    this.running = false;
  }
}

module.exports = { CursorFollower, RevealTrigger };
