'use strict';

const { EventEmitter } = require('events');
const fs = require('fs');
const path = require('path');
const { isQuestion, extractJson } = require('./intent');

const COPILOT_PROMPT = `You are Wingmate's meeting copilot. You silently help one person (called "Me" in the transcript) during a live meeting. Other participants are "Them".

You receive the rolling transcript, sometimes a screenshot, and sometimes a briefing about the meeting. Transcripts come from speech recognition and contain errors: infer what was meant.

When asked for a hint, reply with ONLY a JSON object, no prose, no code fence:
{
  "question": "what Them is asking or pushing on, in one short line (empty if nothing is being asked)",
  "intent": "what they really want to know or are worried about, one short line",
  "say": "one or two sentences Me could say right now, natural and confident, first person",
  "points": ["up to 3 short supporting points, facts or numbers Me can use"],
  "defend": ["up to 2 short lines for handling pushback or objections"],
  "caution": "one short line on what to avoid saying or promising (empty if none)"
}

Rules: keep every field short enough to read at a glance. Never invent specific facts, prices or commitments that are not in the transcript, briefing or screen: say "confirm X" instead. Write in the language the meeting is held in.`;

const SUMMARY_REQUEST = `The meeting has ended. Write the meeting notes in Markdown with these sections:
## Summary (3-6 bullets)
## Decisions
## Action items (owner - task - due date if mentioned)
## Questions raised and how they were answered
## Open points and follow-ups
Base everything on the transcript only. Write "None" for an empty section.`;

function stamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function fileStamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}-${p(d.getMinutes())}`;
}

/**
 * Keeps the transcript of a meeting, writes it to a Markdown file as it goes,
 * asks Claude for answer hints when someone asks a question, and writes a
 * summary when the meeting ends.
 * Events: 'line' ({speaker, text, at}), 'hint' (object), 'thinking' (bool),
 *         'summary' (markdown), 'error' (Error)
 */
class Meeting extends EventEmitter {
  constructor({ dir, brief, session, captureScreen }) {
    super();
    this.dir = dir;
    this.brief = (brief || '').trim();
    this.session = session;
    this.captureScreen = captureScreen; // async () => image block | null
    this.lines = [];
    this.startedAt = new Date();
    this.busy = false;
    this.pendingHint = false;
    this.sinceHint = 0;
    this.lastHintAt = 0;
    this.active = true;

    fs.mkdirSync(dir, { recursive: true });
    this.file = path.join(dir, `${fileStamp(this.startedAt)} Meeting.md`);
    const header = [
      `# Meeting - ${this.startedAt.toLocaleString()}`,
      '',
      '_Recorded by Wingmate. Make sure everyone in the meeting has agreed to be recorded._',
      '',
      ...(this.brief ? ['## Briefing', '', this.brief, ''] : []),
      '## Transcript',
      '',
    ].join('\n');
    fs.writeFileSync(this.file, header);

    this.timer = setInterval(() => {
      // Refresh the hint now and then even without an explicit question.
      if (this.sinceHint >= 6 && Date.now() - this.lastHintAt > 60000) this.requestHint('periodic');
    }, 15000);
  }

  add(speaker, text) {
    if (!this.active || !text) return;
    const line = { speaker, text, at: new Date() };
    this.lines.push(line);
    this.sinceHint += 1;
    fs.appendFileSync(this.file, `**[${stamp(line.at)}] ${speaker}:** ${text}\n\n`);
    this.emit('line', line);
    if (speaker !== 'Me' && isQuestion(text)) this.requestHint('question');
  }

  transcriptTail(maxChars = 6000) {
    const out = [];
    let n = 0;
    for (let i = this.lines.length - 1; i >= 0; i--) {
      const l = this.lines[i];
      const s = `[${stamp(l.at)}] ${l.speaker}: ${l.text}`;
      n += s.length + 1;
      if (n > maxChars) break;
      out.unshift(s);
    }
    return out.join('\n');
  }

  async requestHint(reason = 'manual') {
    if (!this.active && reason !== 'manual') return;
    if (this.busy) {
      this.pendingHint = true;
      return;
    }
    this.busy = true;
    this.sinceHint = 0;
    this.lastHintAt = Date.now();
    this.emit('thinking', true);
    try {
      const content = [];
      if (this.captureScreen) {
        try {
          const img = await this.captureScreen();
          if (img) content.push(img);
        } catch {
          // screen is optional
        }
      }
      content.push({
        type: 'text',
        text: [
          this.brief ? `Briefing from Me:\n${this.brief}\n` : '',
          `Transcript so far (latest last):\n${this.transcriptTail() || '(nothing yet)'}`,
          '',
          reason === 'question'
            ? 'Them just asked something. Give the hint JSON for answering it.'
            : 'Give the hint JSON for what Me should say or watch for next.',
        ].join('\n'),
      });
      const reply = await this.session.ask(content);
      const hint = extractJson(reply) || { say: reply.trim() };
      hint.at = new Date().toISOString();
      hint.reason = reason;
      this.emit('hint', hint);
      fs.appendFileSync(this.file, formatHintForFile(hint));
    } catch (err) {
      this.emit('error', err);
    } finally {
      this.busy = false;
      this.emit('thinking', false);
      if (this.pendingHint && this.active) {
        this.pendingHint = false;
        this.requestHint('question');
      }
    }
  }

  /** Ends the meeting and writes the summary. Resolves with the file path. */
  async stop() {
    if (!this.active) return this.file;
    this.active = false;
    clearInterval(this.timer);
    this.pendingHint = false;
    if (!this.lines.length) {
      fs.appendFileSync(this.file, '_No speech was captured._\n');
      return this.file;
    }
    this.emit('thinking', true);
    try {
      const full = this.lines.map((l) => `[${stamp(l.at)}] ${l.speaker}: ${l.text}`).join('\n');
      const reply = await this.session.ask([
        { type: 'text', text: `Full transcript:\n${full}\n\n${SUMMARY_REQUEST}\nReply in Markdown, not JSON.` },
      ]);
      const md = `\n---\n\n# Notes\n\n${reply.trim()}\n`;
      fs.appendFileSync(this.file, md);
      this.emit('summary', reply.trim());
    } catch (err) {
      fs.appendFileSync(this.file, `\n_Summary failed: ${err.message}_\n`);
      this.emit('error', err);
    } finally {
      this.emit('thinking', false);
    }
    return this.file;
  }
}

function formatHintForFile(h) {
  const lines = ['> **Wingmate hint**'];
  if (h.question) lines.push(`> Q: ${h.question}`);
  if (h.say) lines.push(`> Say: ${h.say}`);
  for (const p of h.points || []) lines.push(`> - ${p}`);
  for (const d of h.defend || []) lines.push(`> - Defend: ${d}`);
  if (h.caution) lines.push(`> - Careful: ${h.caution}`);
  return `${lines.join('\n')}\n\n`;
}

module.exports = { Meeting, COPILOT_PROMPT, formatHintForFile };
