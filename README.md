# Wingmate

**Your always-on wingmate for the Mac.** A small glowing dot rides alongside your mouse pointer. Talk to it like a colleague sitting next to you: it can see your screen, answers out loud, keeps quiet when you tell it to, coaches you silently through meetings — and when you ask it to, it can briefly take the mouse and keyboard and do something for you, the way OpenAI's Skydive or a Cluely-style agent would.

It runs on **your Claude subscription** (Pro or Max) through Claude Code, not on a paid API key.

## What it does

| | |
|---|---|
| **Talk casually** | Just speak. Wingmate hears you, looks at your screen if it helps, and answers in a natural voice. |
| **Sees your screen** | Every question can include a screenshot of the display you're on. Ask "what does this error mean?" or "summarise this page". |
| **Keep quiet** | Say *"keep quiet"* (or press ⌘⇧K, or click **Keep quiet**). Answers then appear only in the bubble next to your cursor. Say *"you can talk now"* to undo it. |
| **Meeting copilot** | Start meeting mode (⌘⇧M or say *"start the meeting"*). Wingmate transcribes you and the other people, spots questions aimed at you, and shows what they're really asking, what you could say and how to defend your position. It stays silent throughout. |
| **Meeting notes** | When the meeting ends, the full transcript, every hint and a summary (decisions, action items, open points) are saved to `~/Documents/Wingmate/Meetings`. |
| **Act mode** | Say *"Wingmate, take control and…"* with a task ("open Safari and search for pizza"). Wingmate looks at the screen, clicks, types and scrolls to do it — off by default, and it still pauses and waits for you to approve from the panel before anything that looks like a payment, a deletion, sending something, or signing out. Say *"stop"* or press ⌘⇧⎋ to take the mouse and keyboard back instantly. See [Act mode](#act-mode) below. |
| **Right-click to reveal** | Right-click anywhere to open the full panel next to your cursor: chat history, meeting hints, live transcript and settings. |
| **Out of the shared screen** | The bubble and panel are marked as excluded from screen capture. See [Presenting safely](#presenting-safely) for what that does and doesn't cover. |

## Install (Mac)

Requires macOS 13 or newer, [Homebrew](https://brew.sh), Node.js 20+, and a Claude Pro or Max plan.

```bash
git clone https://github.com/blissyAI/wingmate.git
cd wingmate
npm run setup      # whisper.cpp, speech model, call-audio helper, Act-mode controller, dependencies
npm start
```

Sign in to Claude once (Wingmate uses the same login as Claude Code):

```bash
claude             # then type /login and pick your Claude account
```

To build a normal app you can drag into Applications:

```bash
npm run dist       # creates dist/Wingmate-<version>.dmg
```

### Permissions macOS will ask for

| Permission | Why |
|---|---|
| Microphone | To hear you |
| Screen & System Audio Recording | To see your screen and to hear the other people in a call |
| Accessibility | For the global right-click that opens the panel, and for Act mode to move the mouse and type |

You can review them any time in the **Setup** tab of the panel.

## Using it

| Shortcut | Action |
|---|---|
| ⌘⇧Space | Listening on/off |
| ⌘⇧K | Keep quiet on/off |
| ⌘⇧M | Meeting mode on/off |
| ⌘⇧J | Show/hide the panel (same as right-click) |
| ⌘⇧A | Ask about whatever is on screen |
| ⌘⇧H | Meeting hint right now |
| ⌘⇧. | Stop talking (and stop acting, if Wingmate is mid-task) |
| ⌘⇧⎋ | Stop acting now — the Act-mode panic key |

Voice commands: *keep quiet*, *you can talk now*, *start the meeting*, *end the meeting*, *new conversation*, *stop*, *"Wingmate, take control and…"*, *stop acting*, *no* (to decline a pending confirmation — approving one needs the panel, see [Act mode](#act-mode)).

The dot's colour shows what Wingmate is doing:

| Colour | Meaning |
|---|---|
| Grey | Idle |
| Teal | Listening |
| Violet, spinning | Thinking |
| Green | Talking |
| Red | Meeting mode |
| Amber, spinning | Acting (Act mode) |
| Amber, pulsing | Waiting for you to approve or decline from the panel |

A small badge on the dot means quiet mode is on.

**Meetings:** before the call, open the panel's **Meeting** tab and fill in the briefing (your price, timeline, likely objections). The copilot uses it to suggest answers and defensive points. Always tell the other participants that you're recording; in many places that's a legal requirement.

## Act mode

Say *"Wingmate, take control and…"* (or *"…take the wheel and…"*, *"…go ahead and…"*) followed by what you want done — e.g. *"Wingmate, take control and open Safari and search for pizza near me"* — or type it into the panel's **Act** tab. Wingmate switches from telling you what to do to actually doing it: it takes a screenshot, works out where to click or what to type, does it, and looks again before the next step, narrating briefly as it goes.

Unlike ordinary chat, which can be told to answer without the wake word, Act mode always requires it ("Wingmate, take control and…") — a bare "go ahead and…" picked up by the mic never starts a task, so a stray remark that merely sounds like an instruction can't hand over the mouse and keyboard.

**Off by default.** Turn it on in the panel's **Setup** tab before it will do anything — until then, "Wingmate, take control and…" just gets a reminder that it's off.

**It still asks first — and only the panel can say yes.** Even with Act mode on, anything that looks like a payment, a deletion, sending or posting something, signing out, or another hard-to-undo action pauses Wingmate and waits. A microphone hears whoever's in the room, on a call, or playing from a speaker, not just you — so a spoken "yes" is never accepted as approval; open the panel's **Act** tab and click **Yes, go ahead**. You (or anyone nearby) can still say *"no"* or *"stop"* to decline by voice, since declining can't be misused the same way. This is a blunt, keyword-based check on top of Claude's own judgment, not a guarantee — treat Act mode the way you'd treat a capable but literal assistant: give it one clear task at a time and watch what it does.

**You're always in charge.** Say *"stop"* or *"stop acting"*, or press ⌘⇧⎋, and it stops immediately and hands the mouse and keyboard back, whatever it was doing. A task also stops on its own after 40 actions, so a confused loop can't run forever.

**How it sees and acts:** the same screenshot pipeline as everything else (never uploaded except to Claude as part of the task), plus a small native helper (`wingmate-control`, built by `npm run setup`) that turns Claude's decisions into real mouse moves, clicks, drags, scrolls, key presses and typing via macOS's Accessibility APIs. Nothing else in Wingmate can touch the mouse or keyboard — ordinary chat and meeting mode still can only look and talk.

## Presenting safely

Wingmate's windows ask macOS not to be included in screen captures. Older capture methods, and apps such as Zoom, respect this, but macOS 15+ apps that use ScreenCaptureKit can still capture them. The reliable approach:

- **Share a single window** (your slides or browser), not your whole screen, or
- **Share a second display** and keep your pointer and Wingmate on your main one.

Do a quick test share with a colleague before an important call.

## How it works

```
mic ──► voice detection ──► whisper.cpp (on your Mac) ──► text ─┐
call audio (ScreenCaptureKit helper) ──► whisper.cpp ───────────┤
screenshot of current display ──────────────────────────────────┤
                                                                ▼
                         Claude (Agent SDK → Claude Code → your Claude subscription)
                                                                │
                                      ┌─────────────────────────┴───────────────────────┐
                                      ▼                                                   ▼
              bubble next to cursor ◄── reply ──► macOS voice (unless quiet)   Act mode: screenshot/click/
                                                                                type/scroll/key tool calls,
                                                                                each checked by the safety
                                                                                gate before wingmate-control
                                                                                turns them into real input
```

- **Speech-to-text** runs locally with [whisper.cpp](https://github.com/ggerganov/whisper.cpp); audio is never uploaded.
- **Claude** is reached through the [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk), which runs Claude Code under your Claude login. Wingmate removes `ANTHROPIC_API_KEY` from Claude Code's environment so usage counts against your subscription. In ordinary chat and meeting mode, Claude Code's built-in tools are disabled: Wingmate can look and talk, but can't change anything on your computer. Act mode is the one exception, and only for the mouse/keyboard tools described above — see [Act mode](#act-mode).
- **Screenshots and transcripts** go to Claude only when they're part of a question, a meeting hint, or an Act-mode task.
- **Voice output** uses the macOS `say` voices. Download better voices in System Settings › Accessibility › Spoken Content.

Note: Anthropic's terms let you use your own Claude subscription in tools you run for yourself. Don't ship a hosted version of Wingmate that signs other people in with their claude.ai accounts; that needs an API key instead.

## Development

```bash
npm test           # unit tests (voice detection, commands, parsing, Act-mode risk checks)
npm start          # run from source
```

Project layout:

| Path | What's in it |
|---|---|
| `src/main/` | The Electron main process: Claude sessions, speech, meetings, cursor follower, Act mode |
| `src/renderer/` | The bubble, the panel, and hidden audio capture |
| `native/sysaudio/` | Swift helper that records call audio with ScreenCaptureKit |
| `native/control/` | Swift helper that turns Act-mode tool calls into real mouse/keyboard events |
| `src/main/safety.js` | The keyword-based risk check Act mode runs before anything consequential |
| `ROADMAP.md` | The to-do list. Every item becomes one pull request. |

## Contributing workflow

All changes go to `main` through pull requests, which the owner reviews and merges every day. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT
