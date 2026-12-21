# Wingmate roadmap

Each unchecked line is one pull request. They are roughly in priority order.

## v0.1: first working version
- [x] Voice activity detection, on-device speech-to-text (whisper.cpp), voice commands
- [x] Claude conversation on the Claude subscription (Agent SDK), with screenshots
- [x] Spoken replies with the macOS voice, streamed sentence by sentence
- [x] Meeting copilot: question spotting, answer and defence hints, notes and summary
- [x] Native call-audio recorder (ScreenCaptureKit)
- [x] Cursor-following bubble, right-click panel, menu-bar icon, global shortcuts
- [x] Act mode: Claude can take the mouse and keyboard for one task (screenshot/click/type/scroll/key tools, native CGEvent helper), gated by a confirm-before-anything-risky safety check, off by default, instant panic-stop

## Conversation
- [ ] Push-to-talk: hold a key (e.g. Fn or Right ⌥) to speak, release to send
- [ ] Barge-in: start talking to interrupt Wingmate mid-sentence (needs echo cancellation check)
- [ ] "Follow-up window": after a reply, listen 8 s for a follow-up without the wake word
- [ ] Remember facts between sessions ("my manager is Priya") in a local memory file the user can edit
- [ ] Per-app context: tell Claude which app is in front (frontmost app name and window title)
- [ ] Read selected text: send the current text selection along with the question
- [ ] Clipboard helper: "copy that" puts the last answer on the clipboard
- [ ] Conversation history saved per day to ~/Documents/Wingmate/Chats
- [ ] Streaming speech with a better voice option (downloaded Premium voices auto-detected)
- [ ] Speak in the user's language automatically (Tamil, Hindi) with a matching voice

## Screen
- [ ] Point at things: Claude returns coordinates, the bubble draws an arrow to the spot on screen
- [ ] Multi-display: capture all displays, or the one the question is about
- [ ] Region capture: drag to select a part of the screen to ask about
- [ ] Skip screenshots automatically for small talk (save tokens and time)
- [ ] Privacy list: never capture the screen while certain apps are in front (banking, password manager)

## Meetings
- [ ] Auto-detect Zoom / Meet / Teams calls and offer to start meeting mode
- [ ] Speaker separation for "Them" (who said what) using simple voice clustering
- [ ] Live "what I promised" list: commitments Me makes, flagged in the panel
- [ ] Glossary/briefing per client, picked from a folder before the call
- [ ] Post-meeting email draft (follow-up with action items), copied to clipboard
- [ ] Export meeting notes to Google Docs or Notion
- [ ] Hint history navigation in the bubble (⌥← / ⌥→)
- [ ] Teleprompter mode: hints rendered as large, glanceable text near the camera
- [ ] Recording-consent reminder spoken privately at meeting start (configurable)

## Act mode
- [ ] On-screen crosshair/highlight at the point Wingmate is about to click, so you can watch it coming before it lands
- [ ] Multi-display support (right now Act mode only sees and acts on the display under the cursor)
- [ ] Per-app allow/block list ("never act inside Keychain Access, Banking, 1Password")
- [ ] "Undo last action" where feasible (⌘Z pass-through) after a step
- [ ] Drag-and-drop between windows as one tool call instead of a raw drag
- [ ] Longer, resumable tasks: let Act mode ask a clarifying question mid-task and continue from the answer
- [ ] Record a short screen capture of each Act-mode task for your own review afterwards

## Overlay and UI
- [ ] Bubble pin: keep the card visible until dismissed
- [ ] Hover-safe bubble: fade when the cursor is over text you're reading
- [ ] Panel resize and remember position
- [ ] Light theme following macOS appearance
- [ ] Onboarding window on first launch with permission steps and a mic test
- [ ] Menu-bar icon reflects state (listening / quiet / meeting)
- [ ] Keyboard shortcut editor in Setup

## Reliability
- [ ] Auto-restart the call-audio helper if it crashes during a meeting
- [ ] Detect "not signed in to Claude" and show a one-click "Open Terminal to sign in"
- [ ] Usage-limit handling: friendly message when the subscription limit is hit, retry later
- [ ] Unit tests for meeting hint parsing and transcript windows
- [ ] End-to-end smoke test in CI (headless Electron, snapshot of bubble and panel)
- [ ] Logging to ~/Library/Logs/Wingmate with a "Copy diagnostics" button

## Distribution
- [ ] Signed and notarised .dmg (needs an Apple Developer ID)
- [ ] Auto-update from GitHub Releases
- [ ] Universal build (Apple Silicon + Intel)
- [ ] Homebrew cask
