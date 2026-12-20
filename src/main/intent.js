'use strict';

/**
 * Recognises short spoken commands ("keep quiet", "start the meeting"...).
 * Only short utterances count as commands, so a sentence that merely mentions
 * "quiet" in passing is still treated as conversation.
 */
const COMMANDS = [
  ['unquiet', /\b(you can (talk|speak)( again| now)?|talk to me( again)?|speak up|unmute( yourself)?|quiet mode off|stop being quiet)\b/],
  ['quiet', /\b(keep quiet|be quiet|stay quiet|go quiet|quiet mode( on)?|stop talking|shut up|silence( please)?|mute yourself|don'?t (talk|speak)|hush)\b/],
  ['meeting-stop', /\b(end|stop|finish|close) (the )?(meeting|recording)( mode)?\b/],
  ['meeting-start', /\b(start|begin|open) (the |a )?(meeting|recording)( mode)?\b/],
  ['new-chat', /\b(new (chat|conversation)|start over|clear (the )?(chat|conversation))\b/],
  // Checked before the generic 'stop' below, so "stop acting"/"stop controlling" land here.
  ['act-stop', /\b(stop (acting|controlling)|give me (back )?(the )?control|take your hands off|i'?ll? take (it|control) from here)\b/],
  ['stop', /^(ok(ay)? )?(stop|cancel|never ?mind|enough|that'?s enough)\b/],
];

// Phrases that hand Claude the mouse and keyboard for one task. Whatever
// follows the phrase (if anything) is the task itself.
const ACT_PHRASE = /^(?:take control(?: and)?|take the wheel(?: and)?|go ahead and|can you go ahead and|do this for me[,:]?|do this[,:]?|act mode[,:]?)\s*(.*)$/i;

/**
 * If the utterance names the assistant and then an Act-mode trigger phrase,
 * returns the task text after it (which may be ''), otherwise null.
 *
 * Unlike ordinary chat, which can answer anything it hears depending on
 * `conversationMode`, handing over the mouse and keyboard always requires
 * the wake word — "go ahead and..." on its own is never enough, so a stray
 * remark that merely sounds like an instruction can't start a real task.
 */
function detectActTrigger(text, { assistantNames = [] } = {}) {
  const raw = String(text || '').trim();
  for (const name of assistantNames) {
    const n = normalise(name);
    if (!n) continue;
    const wake = new RegExp(`^(?:hey |ok |okay )?${escapeRe(n)}\\b[,:]?\\s*`, 'i');
    if (!wake.test(raw)) continue;
    const rest = raw.replace(wake, '');
    const m = rest.match(ACT_PHRASE);
    if (m) return m[1].trim();
  }
  return null;
}

const CONFIRM_YES = /^(yes|yeah|yep|yup|sure|go ahead|do it|confirm|approved?|okay,? do it)\b/i;
const CONFIRM_NO = /^(no|nope|nah|cancel|don'?t|stop|hold on|wait)\b/i;

/** @returns {true|false|null} the user's answer to a pending confirmation, or null if unclear. */
function detectConfirmAnswer(text) {
  const t = normalise(text);
  if (!t || t.split(' ').length > 6) return null;
  if (CONFIRM_YES.test(t)) return true;
  if (CONFIRM_NO.test(t)) return false;
  return null;
}

function normalise(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[“”"]/g, '')
    .replace(/[^\p{L}\p{N}'\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function wordCount(text) {
  const t = normalise(text);
  return t ? t.split(' ').length : 0;
}

/**
 * @returns {'quiet'|'unquiet'|'meeting-start'|'meeting-stop'|'new-chat'|'stop'|null}
 */
function detectCommand(text, { assistantNames = [] } = {}) {
  let t = normalise(text);
  for (const name of assistantNames) {
    const n = normalise(name);
    if (n) t = t.replace(new RegExp(`^(hey |ok |okay )?${escapeRe(n)}\\b ?`), '');
  }
  t = t.replace(/^(please |hey |ok |okay )+/, '').trim();
  if (!t || t.split(' ').length > 8) return null;
  for (const [name, re] of COMMANDS) {
    if (re.test(t)) return name;
  }
  return null;
}

const QUESTION_START = /^(what|what's|whats|why|how|how's|when|where|who|whom|whose|which|can|could|would|will|should|shall|do|does|did|is|are|was|were|have|has|had|may|might|isn't|aren't|don't|doesn't|didn't|won't|wouldn't|couldn't|shouldn't)\b/;
const QUESTION_ANYWHERE = /\b(can you|could you|would you|will you|do you|did you|have you|tell (me|us)|walk (me|us) through|explain|what about|how about|any thoughts|your (view|take|thoughts)|clarify|justify|why did|why do|why is|why are|help me understand)\b/;

/** Heuristic: does this utterance ask something of the listener? */
function isQuestion(text) {
  const raw = String(text || '').trim();
  if (!raw) return false;
  if (/\?\s*$/.test(raw) || /\?/.test(raw)) return true;
  const t = normalise(raw);
  if (t.split(' ').length < 3) return false;
  return QUESTION_START.test(t) || QUESTION_ANYWHERE.test(t);
}

/**
 * If the utterance addresses the assistant by name, return it with the name
 * removed; otherwise null.
 */
function stripWakeWord(text, names) {
  const raw = String(text || '').trim();
  for (const name of names) {
    const re = new RegExp(`^\\W*(hey|hi|ok|okay|yo)?\\W*${escapeRe(name)}\\b[\\s,.!?:-]*`, 'i');
    if (re.test(raw)) return raw.replace(re, '').trim();
    const tail = new RegExp(`[\\s,]+${escapeRe(name)}[\\s.!?]*$`, 'i');
    if (tail.test(raw)) return raw.replace(tail, '').trim();
  }
  return null;
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Turn markdown-ish model output into something pleasant to read aloud. */
function toSpeech(text) {
  return String(text || '')
    .replace(/```[\s\S]*?```/g, ' (code on screen) ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, 'the link')
    .replace(/^\s*[-*•]\s+/gm, '')
    .replace(/^\s*\d+[.)]\s+/gm, '')
    .replace(/[*_#>]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Splits streamed text into complete sentences.
 * Returns { sentences, rest } where rest is the unfinished tail.
 */
function takeSentences(buffer) {
  const sentences = [];
  const re = /[^.!?\n]+(?:[.!?]+["')\]]*|\n+)(?=\s|$)/g;
  let last = 0;
  let m;
  while ((m = re.exec(buffer))) {
    // Skip splitting on common abbreviations and decimals.
    const end = m.index + m[0].length;
    const chunk = buffer.slice(last, end).trim();
    if (/\b(e\.g|i\.e|mr|mrs|ms|dr|vs|etc|approx|no)\.$/i.test(chunk)) continue;
    if (/\d\.$/.test(chunk) && /^\d/.test(buffer.slice(end))) continue;
    if (chunk) sentences.push(chunk);
    last = end;
  }
  return { sentences, rest: buffer.slice(last) };
}

/** Pull the first JSON object out of model text (tolerates code fences / prose). */
function extractJson(text) {
  const s = String(text || '');
  const fenced = s.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fenced ? fenced[1] : s;
  const start = body.indexOf('{');
  if (start < 0) return null;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < body.length; i++) {
    const c = body[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) {
        try {
          return JSON.parse(body.slice(start, i + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

module.exports = {
  detectCommand,
  isQuestion,
  stripWakeWord,
  toSpeech,
  takeSentences,
  extractJson,
  normalise,
  wordCount,
  detectActTrigger,
  detectConfirmAnswer,
};
