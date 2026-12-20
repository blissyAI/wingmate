'use strict';

const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');

const DEFAULTS = {
  // Claude (runs on the Claude Code login, i.e. your Claude subscription)
  model: 'claude-opus-5-5',
  chatEffort: 'low',
  meetingEffort: 'medium',
  claudePath: '', // empty = use the Claude Code binary bundled with the Agent SDK
  allowApiKey: false, // false = strip ANTHROPIC_API_KEY so usage stays on the subscription

  // Conversation
  listenOnLaunch: true,
  conversationMode: 'always', // 'always' | 'wakeword'
  assistantNames: ['wingmate', 'wing mate', 'hey wing'],
  screenAware: true, // attach a screenshot to every question
  quiet: false,

  // Voice
  voice: '', // empty = system default voice
  speechRate: 195, // words per minute for `say`

  // Speech-to-text (whisper.cpp)
  whisperPath: '', // empty = auto-detect whisper-cli / whisper-cpp on PATH
  whisperModel: '', // empty = <userData>/models/ggml-small.bin
  language: 'en', // whisper language code, or 'auto'
  micDeviceId: '',
  chatSilenceMs: 800,
  meetingSilenceMs: 900,

  // Act mode (lets Claude click, type and act on your screen for one task)
  actEnabled: false, // off by default: turn on deliberately in Setup
  actEffort: 'medium',

  // Meetings
  meetingsDir: '', // empty = ~/Documents/Wingmate/Meetings
  meetingBrief: '',
  meetingIncludeScreen: false,
  meetingSystemAudio: true,
  meetingSystemDeviceId: '', // optional loopback input device (e.g. BlackHole) if the native helper is unavailable

  // Overlay
  revealTrigger: 'right-click', // 'right-click' | 'option-right-click' | 'off'
  bubbleOffsetX: 22,
  bubbleOffsetY: 20,
  followSmoothing: 0.22, // 0..1, lower = lazier trail behind the cursor
  hideBubbleWhenIdle: false,
};

class Settings extends EventEmitter {
  constructor(dir) {
    super();
    this.file = path.join(dir, 'settings.json');
    this.data = { ...DEFAULTS };
    try {
      const saved = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      for (const k of Object.keys(DEFAULTS)) if (k in saved) this.data[k] = saved[k];
    } catch {
      // first run or unreadable file: keep defaults
    }
  }

  get(key) {
    return this.data[key];
  }

  all() {
    return { ...this.data };
  }

  update(patch) {
    const changed = {};
    for (const [k, v] of Object.entries(patch || {})) {
      if (!(k in DEFAULTS)) continue;
      if (typeof DEFAULTS[k] === 'number') {
        const n = Number(v);
        if (!Number.isFinite(n)) continue;
        this.data[k] = n;
      } else if (typeof DEFAULTS[k] === 'boolean') {
        this.data[k] = Boolean(v);
      } else if (Array.isArray(DEFAULTS[k])) {
        this.data[k] = Array.isArray(v) ? v.map(String) : String(v).split(',').map((s) => s.trim()).filter(Boolean);
      } else {
        this.data[k] = String(v ?? '');
      }
      changed[k] = this.data[k];
    }
    this.save();
    if (Object.keys(changed).length) this.emit('change', changed);
    return this.all();
  }

  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2));
  }
}

module.exports = { Settings, DEFAULTS };
