'use strict';

/**
 * A second, independent check in front of every Act-mode action, on top of
 * whatever the model's own system prompt tells it to confirm. Pure and
 * side-effect free so it can be unit tested without Electron or the Agent
 * SDK: given a tool name and its input, say whether it looks consequential
 * enough to ask the user first.
 *
 * This is deliberately a blunt, keyword-based net, not an attempt at
 * understanding the screen. It only has to catch the obvious cases
 * (payments, deletions, sending something, quitting without saving);
 * anything subtler is still covered by the model being told to ask.
 */

const RISKY_WORDS = [
  'pay', 'payment', 'purchase', 'buy now', 'checkout', 'place order', 'place the order',
  'confirm order', 'subscribe', 'upgrade plan', 'transfer', 'wire', 'donate',
  'delete', 'remove', 'trash', 'empty trash', 'erase', 'format', 'wipe', 'uninstall',
  'factory reset', 'reset password', 'change password', 'deactivate', 'close account',
  'delete account', 'cancel subscription', 'unsubscribe',
  'send', 'submit', 'post', 'publish', 'share', 'forward', 'reply all', 'email this',
  'sign out', 'log out', 'logout', 'revoke', 'disable 2fa', 'turn off',
  'sudo', 'rm -rf', 'git push --force', 'drop table', 'drop database',
];

const RISKY_RE = new RegExp('\\b(' + RISKY_WORDS.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')\\b', 'i');

// Key combos that quit, close or discard without the usual "are you sure" —
// synthetic events can skip the OS's own save-changes dialog entirely.
const RISKY_COMBOS = [
  /^cmd\+q$/i,
  /^cmd\+shift\+q$/i,
  /^cmd\+w$/i,
  /^cmd\+shift\+w$/i,
  /^cmd\+shift\+delete$/i,
  /^cmd\+backspace$/i,
  /^cmd\+delete$/i,
  /^cmd\+alt\+esc$/i,
];

function textLooksRisky(text) {
  if (!text) return false;
  return RISKY_RE.test(String(text));
}

/**
 * @param {string} toolName e.g. 'click', 'key', 'type_text'
 * @param {object} input the tool call's input
 * @param {string} [recentText] text typed or clicked just before this call,
 *   for catching "type the amount, then press enter" as one risky step.
 * @returns {{risky: boolean, reason: string} | null}
 */
function assessRisk(toolName, input = {}, recentText = '') {
  switch (toolName) {
    case 'click':
    case 'double_click': {
      const label = String(input.label || '');
      if (textLooksRisky(label)) return { risky: true, reason: `clicking "${label}"` };
      return null;
    }
    case 'type_text': {
      const text = String(input.text || '');
      if (textLooksRisky(text)) return { risky: true, reason: `typing text that mentions "${RISKY_RE.exec(text)[0]}"` };
      // Looks like a card number or a long all-digit secret.
      if (/\b\d{13,19}\b/.test(text.replace(/[\s-]/g, ''))) return { risky: true, reason: 'typing what looks like a card or account number' };
      return null;
    }
    case 'key': {
      const combo = String(input.combo || '').toLowerCase();
      if (RISKY_COMBOS.some((re) => re.test(combo))) return { risky: true, reason: `pressing ${combo}, which can close or quit without asking to save` };
      if ((combo === 'return' || combo === 'enter') && textLooksRisky(recentText)) {
        return { risky: true, reason: `pressing enter right after "${recentText.slice(0, 60)}"` };
      }
      const label = String(input.label || '');
      if (textLooksRisky(label)) return { risky: true, reason: label };
      return null;
    }
    default:
      return null;
  }
}

module.exports = { assessRisk, textLooksRisky, RISKY_WORDS };
