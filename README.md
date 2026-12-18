# Wingmate

**Your always-on wingmate for the Mac.** A small glowing dot rides alongside your mouse pointer. Talk to it like a colleague sitting next to you: it can see your screen, answers out loud, keeps quiet when you tell it to, and coaches you silently through meetings.

It runs on **your Claude subscription** (Pro or Max) through Claude Code, not on a paid API key.

## What it does

| | |
|---|---|
| **Talk casually** | Just speak. Wingmate hears you, looks at your screen if it helps, and answers in a natural voice. |
| **Sees your screen** | Every question can include a screenshot of the display you're on. Ask "what does this error mean?" or "summarise this page". |
| **Keep quiet** | Say *"keep quiet"* (or press ⌘⇧K, or click **Keep quiet**). Answers then appear only in the bubble next to your cursor. Say *"you can talk now"* to undo it. |
| **Meeting copilot** | Start meeting mode (⌘⇧M or say *"start the meeting"*). Wingmate transcribes you and the other people, spots questions aimed at you, and shows what they're really asking, what you could say and how to defend your position. It stays silent throughout. |
| **Meeting notes** | When the meeting ends, the full transcript, every hint and a summary (decisions, action items, open points) are saved to `~/Documents/Wingmate/Meetings`. |
| **Right-click to reveal** | Right-click anywhere to open the full panel next to your cursor: chat history, meeting hints, live transcript and settings. |
| **Out of the shared screen** | The bubble and panel are marked as excluded from screen capture. See [Presenting safely](#presenting-safely) for what that does and doesn't cover. |

## Install (Mac)

Requires macOS 13 or newer, [Homebrew](https://brew.sh), Node.js 20+, and a Claude Pro or Max plan.

```bash
git clone https://github.com/blissyAI/wingmate.git
cd wingmate
npm run setup      # whisper.cpp, speech model, call-audio helper, dependencies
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
| Accessibility | For the global right-click that opens the panel |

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
| ⌘⇧. | Stop talking |

Voice commands: *keep quiet*, *you can talk now*, *start the meeting*, *end the meeting*, *new conversation*, *stop*.

The dot's colour shows what Wingmate is doing:

| Colour | Meaning |
|---|---|
| Grey | Idle |
| Teal | Listening |
| Violet, spinning | Thinking |
| Green | Talking |
| Red | Meeting mode |

A small badge on the dot means quiet mode is on.

**Meetings:** before the call, open the panel's **Meeting** tab and fill in the briefing (your price, timeline, likely objections). The copilot uses it to suggest answers and defensive points. Always tell the other participants that you're recording; in many places that's a legal requirement.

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
              bubble next to cursor ◄── reply ──► macOS voice (unless quiet)
```

- **Speech-to-text** runs locally with [whisper.cpp](https://github.com/ggerganov/whisper.cpp); audio is never uploaded.
- **Claude** is reached through the [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk), which runs Claude Code under your Claude login. Wingmate removes `ANTHROPIC_API_KEY` from Claude Code's environment so usage counts against your subscription. Claude Code's built-in tools are disabled: Wingmate can look and talk, but can't change anything on your computer.
- **Screenshots and transcripts** go to Claude only when they're part of a question or a meeting hint.
- **Voice output** uses the macOS `say` voices. Download better voices in System Settings › Accessibility › Spoken Content.

Note: Anthropic's terms let you use your own Claude subscription in tools you run for yourself. Don't ship a hosted version of Wingmate that signs other people in with their claude.ai accounts; that needs an API key instead.

## Development

```bash
npm test           # unit tests (voice detection, commands, parsing)
npm start          # run from source
```

Project layout:

| Path | What's in it |
|---|---|
| `src/main/` | The Electron main process: Claude sessions, speech, meetings, cursor follower |
| `src/renderer/` | The bubble, the panel, and hidden audio capture |
| `native/sysaudio/` | Swift helper that records call audio with ScreenCaptureKit |
| `ROADMAP.md` | The to-do list. Every item becomes one pull request. |

## Contributing workflow

All changes go to `main` through pull requests, which the owner reviews and merges every day. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT
