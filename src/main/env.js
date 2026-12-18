'use strict';

const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

/**
 * Apps launched from Finder get a minimal PATH (/usr/bin:/bin:...). Borrow the
 * user's login-shell PATH so Homebrew tools such as whisper-cli are found.
 */
function fixPath() {
  if (process.platform !== 'darwin' && process.platform !== 'linux') return;
  const extras = ['/opt/homebrew/bin', '/usr/local/bin', path.join(process.env.HOME || '', '.local/bin')];
  let shellPath = '';
  try {
    const shell = process.env.SHELL || '/bin/zsh';
    const out = execFileSync(shell, ['-ilc', 'printf "__WM__%s__WM__" "$PATH"'], {
      encoding: 'utf8',
      timeout: 4000,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const m = out.match(/__WM__(.*)__WM__/);
    if (m) shellPath = m[1];
  } catch {
    // fall through to the static extras
  }
  const parts = [...shellPath.split(':'), ...(process.env.PATH || '').split(':'), ...extras];
  process.env.PATH = [...new Set(parts.filter(Boolean))].join(':');
}

function which(names) {
  for (const name of [].concat(names)) {
    if (!name) continue;
    if (name.includes('/')) {
      if (isExecutable(name)) return name;
      continue;
    }
    for (const dir of (process.env.PATH || '').split(':')) {
      const p = path.join(dir, name);
      if (isExecutable(p)) return p;
    }
  }
  return null;
}

function isExecutable(p) {
  try {
    fs.accessSync(p, fs.constants.X_OK);
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

/** Environment for the Claude Code subprocess. */
function claudeEnv({ allowApiKey }) {
  const env = { ...process.env, CLAUDE_AGENT_SDK_CLIENT_APP: 'wingmate/0.1.0' };
  if (!allowApiKey) {
    // Without these, Claude Code authenticates with the user's Claude login
    // (Pro / Max subscription) instead of billing an API key.
    delete env.ANTHROPIC_API_KEY;
    delete env.ANTHROPIC_AUTH_TOKEN;
  }
  // Never let an Electron-specific variable leak into the child.
  delete env.ELECTRON_RUN_AS_NODE;
  return env;
}

module.exports = { fixPath, which, isExecutable, claudeEnv };
