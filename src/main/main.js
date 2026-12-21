'use strict';

const {
  app,
  BrowserWindow,
  Menu,
  Notification,
  Tray,
  globalShortcut,
  ipcMain,
  nativeImage,
  screen,
  session,
  shell,
  systemPreferences,
} = require('electron');
const os = require('os');
const path = require('path');

const { fixPath } = require('./env');
const { Settings } = require('./settings');
const { Segmenter } = require('./vad');
const { Transcriber } = require('./stt');
const { Speaker } = require('./tts');
const { ClaudeSession } = require('./brain');
const { ActSession } = require('./agent');
const { captureScreen, captureScreenWithSize } = require('./screen');
const { Meeting, COPILOT_PROMPT } = require('./meeting');
const { SystemAudio, defaultHelperPath } = require('./sysaudio');
const { Controller, defaultHelperPath: defaultControlHelperPath } = require('./control');
const { CursorFollower, RevealTrigger } = require('./cursor');
const { detectCommand, stripWakeWord, takeSentences, detectActTrigger, detectConfirmAnswer } = require('./intent');

if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

fixPath();

const RENDERER = path.join(__dirname, '..', 'renderer');
const PRELOAD = path.join(__dirname, '..', 'preload.js');
const BUBBLE_SIZE = { width: 380, height: 260 };
const PANEL_SIZE = { width: 440, height: 620 };

const SHORTCUTS = {
  'CommandOrControl+Shift+Space': ['Talk on/off', () => toggleTalk()],
  'CommandOrControl+Shift+K': ['Keep quiet on/off', () => toggleQuiet()],
  'CommandOrControl+Shift+M': ['Meeting mode on/off', () => toggleMeeting()],
  'CommandOrControl+Shift+J': ['Show/hide panel', () => togglePanel()],
  'CommandOrControl+Shift+A': ['Ask about my screen', () => askAboutScreen()],
  'CommandOrControl+Shift+H': ['Meeting hint now', () => meeting && meeting.requestHint('manual')],
  'CommandOrControl+Shift+.': ['Stop talking', () => stopTalking()],
  'CommandOrControl+Shift+Escape': ['Stop acting now', () => stopActing()],
};

const CHAT_PROMPT = () => `You are Wingmate, a voice companion that lives next to the user's mouse pointer on their Mac and is always with them.

How you work:
- The user talks to you out loud; their words reach you through speech recognition, so expect small transcription mistakes and infer what they meant.
- A screenshot of the display they are using is usually attached. Use it whenever the question could relate to what is on screen, and refer to concrete things you can see. Do not describe the screenshot unless asked.
- Your reply is read aloud by a text-to-speech voice (unless the message says quiet mode, in which case it is shown in a small bubble). So: answer in 1-3 short, natural, spoken sentences. No markdown, no bullet lists, no headings, no emoji, no URLs. Use a list only if the user asks for steps, and then keep each step short.
- Be warm, direct and casual, like a sharp colleague sitting beside them. Do not start with filler like "Great question".
- If they are in a meeting, a transcript excerpt is included: help them respond to what is being discussed.
- You cannot click, type or change anything on their computer right now. Tell them what to do instead — unless they say something like "take control and ...", which switches you into Act mode for that one task, where you briefly can.
- The user's machine: ${os.type()} ${os.release()}. User's locale time is given with each message.`;

// ---------------------------------------------------------------------------
// State

let settings;
let transcriber;
let speaker;
let chatSession;
let sysAudio;
let meeting = null;
let meetingSession = null;
let controller;
let actSession = null;
let bubbleWin;
let panelWin;
let audioWin;
let tray;
let follower;
let reveal;
let micSeg;
let sysSeg;
let chatChain = Promise.resolve();
let ignoreMicUntil = 0;
let quietBeforeMeeting = false;
let bubbleTimer = null;

const state = {
  talk: false,
  quiet: false,
  meeting: false,
  thinking: false,
  speaking: false,
  hearing: false,
  meetingFile: '',
  acting: false,
  pendingConfirm: null, // { id, tool, input, reason } while Act mode waits on the user
};
const chatLog = []; // { role: 'me'|'wingmate'|'system', text, at }
const hints = [];
const health = {
  claude: { status: 'unknown', detail: 'Not checked yet' },
  revealError: '',
};

// ---------------------------------------------------------------------------
// Windows

function createBubble() {
  bubbleWin = new BrowserWindow({
    ...BUBBLE_SIZE,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    focusable: false,
    hasShadow: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    show: false,
    webPreferences: { preload: PRELOAD, contextIsolation: true, sandbox: true, backgroundThrottling: false },
  });
  bubbleWin.setAlwaysOnTop(true, 'screen-saver');
  bubbleWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  bubbleWin.setIgnoreMouseEvents(true);
  bubbleWin.setContentProtection(true);
  bubbleWin.loadFile(path.join(RENDERER, 'bubble.html'));
  bubbleWin.once('ready-to-show', () => {
    bubbleWin.showInactive();
    pushBubble();
  });
  follower = new CursorFollower({
    win: bubbleWin,
    settings,
    size: BUBBLE_SIZE,
    onSide: (side) => send(bubbleWin, 'bubble:side', side),
  });
  follower.start();
}

function createPanel() {
  panelWin = new BrowserWindow({
    ...PANEL_SIZE,
    frame: false,
    transparent: true,
    resizable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    show: false,
    hasShadow: true,
    vibrancy: 'hud',
    visualEffectState: 'active',
    webPreferences: { preload: PRELOAD, contextIsolation: true, sandbox: true, backgroundThrottling: false },
  });
  panelWin.setAlwaysOnTop(true, 'floating');
  panelWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  panelWin.setContentProtection(true);
  panelWin.loadFile(path.join(RENDERER, 'panel.html'));
  panelWin.on('blur', () => {
    if (!panelWin.webContents.isDevToolsOpened()) panelWin.hide();
  });
}

function createAudio() {
  audioWin = new BrowserWindow({
    width: 200,
    height: 100,
    show: false,
    skipTaskbar: true,
    webPreferences: { preload: PRELOAD, contextIsolation: true, sandbox: true, backgroundThrottling: false },
  });
  audioWin.loadFile(path.join(RENDERER, 'audio.html'));
  audioWin.webContents.once('did-finish-load', () => syncAudio());
}

function send(win, channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

function showPanel() {
  const p = screen.getCursorScreenPoint();
  const area = screen.getDisplayNearestPoint(p).workArea;
  let x = p.x + 12;
  let y = p.y + 12;
  if (x + PANEL_SIZE.width > area.x + area.width) x = p.x - PANEL_SIZE.width - 12;
  if (y + PANEL_SIZE.height > area.y + area.height) y = area.y + area.height - PANEL_SIZE.height - 8;
  panelWin.setPosition(Math.max(area.x, Math.round(x)), Math.max(area.y, Math.round(y)), false);
  pushPanelSnapshot();
  panelWin.show();
  if (process.platform === 'darwin') app.focus({ steal: true });
  panelWin.focus();
}

function togglePanel() {
  if (!panelWin) return;
  if (panelWin.isVisible()) panelWin.hide();
  else showPanel();
}

// ---------------------------------------------------------------------------
// Bubble + panel updates

let bubbleCard = null; // { text, sub, kind }

function bubbleMode() {
  if (state.pendingConfirm) return 'confirm';
  if (state.acting) return 'acting';
  if (state.thinking) return 'thinking';
  if (state.speaking) return 'speaking';
  if (state.hearing) return 'hearing';
  if (state.meeting) return 'meeting';
  if (state.talk) return 'listening';
  return 'idle';
}

function pushBubble(extra = {}) {
  send(bubbleWin, 'bubble:update', {
    mode: bubbleMode(),
    quiet: state.quiet,
    meeting: state.meeting,
    card: bubbleCard,
    hideWhenIdle: settings.get('hideBubbleWhenIdle'),
    ...extra,
  });
}

/** Show text next to the cursor. ttl=0 keeps it until replaced. */
function showCard(card, ttl) {
  bubbleCard = card;
  clearTimeout(bubbleTimer);
  const words = String(card.text || '').split(/\s+/).length;
  const life = ttl !== undefined ? ttl : Math.min(30000, 5000 + words * 320);
  if (life > 0) {
    bubbleTimer = setTimeout(() => {
      bubbleCard = null;
      pushBubble();
    }, life);
  }
  pushBubble();
}

function setState(patch) {
  Object.assign(state, patch);
  pushBubble();
  send(panelWin, 'wm:state', state);
  updateTray();
}

function log(role, text) {
  const entry = { role, text, at: new Date().toISOString() };
  chatLog.push(entry);
  if (chatLog.length > 200) chatLog.shift();
  send(panelWin, 'wm:log', entry);
  return entry;
}

function systemNote(text, { card = true } = {}) {
  log('system', text);
  if (card) showCard({ text, kind: 'system' }, 6000);
}

function healthSnapshot() {
  const perm = (t) => {
    try {
      return process.platform === 'darwin' ? systemPreferences.getMediaAccessStatus(t) : 'granted';
    } catch {
      return 'unknown';
    }
  };
  return {
    claude: health.claude,
    whisper: transcriber.status(),
    systemAudioHelper: sysAudio.available(),
    controlHelper: controller.available(),
    permissions: {
      microphone: perm('microphone'),
      screen: perm('screen'),
      accessibility: process.platform === 'darwin' ? systemPreferences.isTrustedAccessibilityClient(false) : true,
    },
    revealError: health.revealError,
  };
}

function pushPanelSnapshot() {
  send(panelWin, 'wm:snapshot', {
    state,
    settings: settings.all(),
    log: chatLog,
    hints,
    health: healthSnapshot(),
    shortcuts: Object.entries(SHORTCUTS).map(([k, [label]]) => ({ keys: k, label })),
    meetingsDir: meetingsDir(),
  });
}

// ---------------------------------------------------------------------------
// Audio in

function syncAudio() {
  const micOn = state.talk || state.meeting;
  const useDevice = state.meeting && settings.get('meetingSystemAudio') && !sysAudio.available() && settings.get('meetingSystemDeviceId');
  send(audioWin, 'audio:config', {
    micOn,
    micDeviceId: settings.get('micDeviceId'),
    systemDeviceOn: Boolean(useDevice),
    systemDeviceId: settings.get('meetingSystemDeviceId'),
  });
  if (!micOn) {
    micSeg.flush();
    setState({ hearing: false });
  }
}

function onMicPcm(pcm) {
  if (state.speaking || Date.now() < ignoreMicUntil) {
    micSeg.reset();
    return;
  }
  micSeg.push(pcm);
  const hearing = micSeg.speaking;
  if (hearing !== state.hearing) setState({ hearing });
}

async function onMicSegment(seg) {
  setState({ hearing: false });
  let text;
  try {
    text = await transcriber.transcribe(seg.pcm, { priority: true });
  } catch (err) {
    systemNote(err.message);
    return;
  }
  if (!text) return;
  handleHeard(text);
}

async function onSystemSegment(seg) {
  if (!meeting) return;
  try {
    const text = await transcriber.transcribe(seg.pcm);
    if (text && meeting) meeting.add('Them', text);
  } catch (err) {
    systemNote(err.message, { card: false });
  }
}

function handleHeard(text) {
  const names = settings.get('assistantNames');

  if (state.pendingConfirm) {
    // A microphone hears whoever is in the room, on a call, or playing from
    // a speaker — not just the device's owner. A risky Act-mode step must
    // not go ahead on a bare spoken "yes", so voice can only ever decline
    // here; approving requires the panel's Yes button (answerActConfirm via
    // the 'act-confirm' IPC action), which at least means a person is
    // driving the mouse and keyboard, not just a voice near the mic.
    const answer = detectConfirmAnswer(text);
    if (answer === false) {
      log('me', text);
      answerActConfirm(false);
    } else if (answer === true) {
      systemNote("A spoken yes isn't enough for that — approve it from the panel's Yes button.");
    }
    return;
  }

  const cmd = detectCommand(text, { assistantNames: names });
  if (cmd) {
    log('me', text);
    runCommand(cmd);
    return;
  }

  // Mid-task: only the confirmation and the commands above (notably "stop")
  // get through. Ordinary speech is not taken as a new instruction, so an
  // aside to someone else in the room can't hijack an in-progress action.
  if (state.acting) return;

  // Unlike ordinary chat, Act mode hands over the mouse and keyboard, so it
  // always requires the wake word — never just "go ahead and..." on its own
  // — regardless of the conversationMode setting.
  const actText = detectActTrigger(text, { assistantNames: names });
  if (actText !== null) {
    log('me', text);
    if (actText) startAct(actText);
    else systemNote('Tell me what to do and I\'ll take it from there, e.g. "Wingmate, take control and open Safari".');
    return;
  }

  if (state.meeting && meeting) {
    meeting.add('Me', text);
    const forMe = stripWakeWord(text, names);
    if (forMe) chat(forMe, { fromVoice: true });
    return;
  }

  if (!state.talk) return;
  let prompt = text;
  if (settings.get('conversationMode') === 'wakeword') {
    const stripped = stripWakeWord(text, names);
    if (stripped === null) return;
    prompt = stripped || 'Yes?';
  }
  chat(prompt, { fromVoice: true });
}

function runCommand(cmd) {
  switch (cmd) {
    case 'quiet':
      setQuiet(true);
      break;
    case 'unquiet':
      setQuiet(false);
      break;
    case 'meeting-start':
      startMeeting();
      break;
    case 'meeting-stop':
      stopMeeting();
      break;
    case 'new-chat':
      newChat();
      break;
    case 'act-stop':
      stopActing();
      break;
    case 'stop':
      stopTalking();
      break;
    default:
      break;
  }
}

// ---------------------------------------------------------------------------
// Talking with Claude

async function grabScreen() {
  return captureScreen({
    beforeCapture: async () => {
      // Keep Wingmate's own windows out of the screenshot.
      if (bubbleWin && !bubbleWin.isDestroyed()) bubbleWin.setOpacity(0);
      await new Promise((r) => setTimeout(r, 60));
    },
    afterCapture: async () => {
      if (bubbleWin && !bubbleWin.isDestroyed()) bubbleWin.setOpacity(1);
    },
  });
}

async function grabScreenForAct() {
  return captureScreenWithSize({
    beforeCapture: async () => {
      if (bubbleWin && !bubbleWin.isDestroyed()) bubbleWin.setOpacity(0);
      await new Promise((r) => setTimeout(r, 60));
    },
    afterCapture: async () => {
      if (bubbleWin && !bubbleWin.isDestroyed()) bubbleWin.setOpacity(1);
    },
  });
}

// ---------------------------------------------------------------------------
// Act mode: Claude briefly gets the mouse and keyboard for one task.

function ensureActSession() {
  if (actSession) return actSession;
  actSession = new ActSession({
    settings,
    workDir: path.join(app.getPath('userData'), 'claude'),
    controller,
    captureScreenWithSize: grabScreenForAct,
  });
  actSession.on('step', (step) => {
    const words = { screenshot: 'Looking at the screen', move_mouse: 'Moving the mouse', click: 'Clicking', double_click: 'Double-clicking', right_click: 'Right-clicking', drag: 'Dragging', scroll: 'Scrolling', type_text: 'Typing', key: 'Pressing a key', wait: 'Waiting a moment' };
    const text = (words[step.tool] || step.tool) + (step.input && step.input.label ? `: ${step.input.label}` : '');
    showCard({ text, kind: 'acting' }, 0);
    send(panelWin, 'wm:act-step', { ...step, text, at: new Date().toISOString() });
  });
  actSession.on('confirm-request', (req) => onActConfirmRequest(req));
  actSession.on('confirm-resolved', (res) => {
    send(panelWin, 'wm:act-confirm-resolved', res);
  });
  actSession.on('auth-error', (m) => markClaude('error', `Not signed in: ${m}`));
  actSession.on('error', (err) => systemNote(`Act mode: ${err.message}`));
  return actSession;
}

async function startAct(taskText) {
  if (!settings.get('actEnabled')) {
    systemNote("Act mode is off. Turn it on in the panel's Setup tab before I can click or type for you.");
    return;
  }
  if (!controller.available()) {
    systemNote('Control helper not built. Run "npm run setup" in the Wingmate folder, then restart Wingmate.');
    return;
  }
  speaker.stop();
  const session = ensureActSession();
  setState({ acting: true, pendingConfirm: null });
  showCard({ text: 'Taking control…', sub: taskText, kind: 'acting' }, 0);
  try {
    const summary = await session.task(taskText);
    log('wingmate', summary || '(Task finished with no summary.)');
    showCard({ text: summary || 'Done.', kind: 'acting-done' }, 10000);
  } catch (err) {
    const msg = err.message === 'Act session reset' ? 'Stopped.' : `Act mode error: ${err.message}`;
    systemNote(msg);
  } finally {
    setState({ acting: false, pendingConfirm: null });
  }
}

/** Panic button: deny whatever Act mode is waiting on and interrupt it now. */
function stopActing() {
  if (!actSession) {
    systemNote("I wasn't controlling anything.");
    return;
  }
  actSession.stop();
  setState({ pendingConfirm: null });
  systemNote('Stopped. You have the mouse and keyboard back.');
}

function onActConfirmRequest(req) {
  setState({ pendingConfirm: req });
  const line = `Should I go ahead and ${req.reason}? Open the panel and say yes there, or just say no to cancel.`;
  showCard({ text: line, kind: 'confirm' }, 0);
  if (!state.quiet) speaker.enqueue(line);
  send(panelWin, 'wm:act-confirm-request', req);
}

function answerActConfirm(approved) {
  if (!state.pendingConfirm || !actSession) return;
  actSession.answerConfirm(state.pendingConfirm.id, approved);
  setState({ pendingConfirm: null });
  showCard({ text: approved ? 'Got it, going ahead.' : "Okay, I won't do that.", kind: 'system' }, 2500);
}

function chat(text, { withScreen = settings.get('screenAware'), fromVoice = false } = {}) {
  log('me', text);
  const run = () => runTurn(text, { withScreen, fromVoice });
  chatChain = chatChain.then(run, run);
  return chatChain;
}

async function runTurn(text, { withScreen }) {
  setState({ thinking: true });
  showCard({ text: 'Thinking…', sub: text, kind: 'thinking' }, 0);

  const content = [];
  if (withScreen) {
    try {
      content.push(await grabScreen());
    } catch (err) {
      systemNote(err.message, { card: false });
    }
  }
  const context = [
    `Local time: ${new Date().toLocaleString()}`,
    state.quiet || state.meeting ? 'Mode: quiet. Your reply is shown silently in a small bubble, so keep it very short.' : 'Mode: spoken. Your reply will be read aloud.',
    withScreen ? 'A screenshot of my current screen is attached.' : 'No screenshot this time.',
  ];
  if (state.meeting && meeting) {
    context.push(`I am in a meeting. Recent transcript:\n${meeting.transcriptTail(3000) || '(nothing yet)'}`);
  }
  content.push({ type: 'text', text: `${context.join('\n')}\n\nMe: ${text}` });

  let reply = '';
  let speechBuf = '';
  const speak = !state.quiet && !state.meeting;
  const onDelta = (d) => {
    reply += d;
    showCard({ text: reply, kind: 'reply' }, 0);
    if (speak && !state.quiet) {
      speechBuf += d;
      const { sentences, rest } = takeSentences(speechBuf);
      speechBuf = rest;
      for (const s of sentences) speaker.enqueue(s);
    }
  };
  chatSession.on('delta', onDelta);
  try {
    const full = await chatSession.ask(content);
    reply = full || reply;
    if (speak && !state.quiet && speechBuf.trim()) speaker.enqueue(speechBuf);
    log('wingmate', reply);
    showCard({ text: reply, kind: 'reply' });
    markClaude('ok', 'Connected with your Claude account');
  } catch (err) {
    const msg = err.message === 'Conversation reset' ? 'Stopped.' : `Couldn't reach Claude: ${err.message}`;
    systemNote(msg);
    if (err.message !== 'Conversation reset') markClaude('error', err.message);
  } finally {
    chatSession.off('delta', onDelta);
    setState({ thinking: false });
  }
}

function markClaude(status, detail) {
  health.claude = { status, detail };
  send(panelWin, 'wm:health', healthSnapshot());
}

function askAboutScreen() {
  chat('Look at my screen. What is the most useful thing for me to know or do next here?', { withScreen: true });
}

function newChat() {
  speaker.stop();
  chatSession.reset();
  systemNote('Started a fresh conversation.');
}

function stopTalking() {
  speaker.stop();
  chatSession.interrupt();
  if (state.acting) stopActing();
}

async function testClaude() {
  markClaude('checking', 'Asking Claude…');
  const probe = new ClaudeSession({
    name: 'probe',
    systemPrompt: 'Reply with exactly: OK',
    settings,
    effortKey: 'chatEffort',
    workDir: path.join(app.getPath('userData'), 'claude'),
  });
  probe.on('auth-error', (m) => markClaude('error', `Not signed in: ${m}`));
  try {
    const r = await probe.ask('ping');
    markClaude('ok', `Claude replied: ${r.slice(0, 40)}`);
  } catch (err) {
    markClaude('error', err.message);
  } finally {
    probe.reset();
  }
}

// ---------------------------------------------------------------------------
// Modes

function toggleTalk() {
  setTalk(!state.talk);
}

function setTalk(on) {
  setState({ talk: on });
  syncAudio();
  showCard({ text: on ? 'Listening. Just talk to me.' : 'Stopped listening.', kind: 'system' }, 2500);
}

function toggleQuiet() {
  setQuiet(!state.quiet);
}

function setQuiet(on) {
  if (on) speaker.stop();
  settings.update({ quiet: on });
  setState({ quiet: on });
  if (on) showCard({ text: "Keeping quiet. I'll show answers here instead.", kind: 'system' }, 3000);
  else if (!state.meeting) {
    showCard({ text: "I'm back. I'll talk again.", kind: 'system' }, 2500);
    speaker.enqueue("I'm back.");
  }
}

function meetingsDir() {
  return settings.get('meetingsDir') || path.join(app.getPath('documents'), 'Wingmate', 'Meetings');
}

function toggleMeeting() {
  if (state.meeting) stopMeeting();
  else startMeeting();
}

function startMeeting() {
  if (meeting) return;
  speaker.stop();
  quietBeforeMeeting = state.quiet;
  meetingSession = new ClaudeSession({
    name: 'meeting',
    systemPrompt: COPILOT_PROMPT,
    settings,
    effortKey: 'meetingEffort',
    workDir: path.join(app.getPath('userData'), 'claude'),
  });
  meetingSession.on('auth-error', (m) => markClaude('error', `Not signed in: ${m}`));
  meeting = new Meeting({
    dir: meetingsDir(),
    brief: settings.get('meetingBrief'),
    session: meetingSession,
    captureScreen: settings.get('meetingIncludeScreen') ? grabScreen : null,
  });
  hints.length = 0;
  meeting.on('line', (line) => send(panelWin, 'wm:line', line));
  meeting.on('thinking', (on) => setState({ thinking: on }));
  meeting.on('hint', (hint) => {
    hints.unshift(hint);
    if (hints.length > 30) hints.pop();
    send(panelWin, 'wm:hint', hint);
    showCard({ text: hint.say || hint.intent || '', sub: hint.question, points: (hint.points || []).slice(0, 2), kind: 'hint' }, 0);
  });
  meeting.on('error', (err) => systemNote(`Meeting copilot: ${err.message}`, { card: false }));

  micSeg.setSilenceMs(settings.get('meetingSilenceMs'));
  setState({ meeting: true, quiet: true, meetingFile: meeting.file });

  let source = 'your microphone only';
  if (settings.get('meetingSystemAudio')) {
    if (sysAudio.available()) {
      sysAudio.start();
      source = 'your microphone and the call audio';
    } else if (settings.get('meetingSystemDeviceId')) {
      source = 'your microphone and the selected call-audio device';
    }
  }
  syncAudio();
  systemNote(`Meeting mode on: recording ${source}. Quiet mode is on. Make sure everyone agrees to being recorded.`);
}

async function stopMeeting() {
  if (!meeting) return;
  const m = meeting;
  meeting = null;
  sysAudio.stop();
  sysSeg.flush();
  micSeg.setSilenceMs(settings.get('chatSilenceMs'));
  setState({ meeting: false, quiet: quietBeforeMeeting });
  syncAudio();
  showCard({ text: 'Writing meeting notes…', kind: 'system' }, 0);
  const file = await m.stop();
  if (meetingSession) {
    meetingSession.reset();
    meetingSession = null;
  }
  systemNote(`Meeting notes saved: ${path.basename(file)}`);
  if (Notification.isSupported()) {
    const n = new Notification({ title: 'Wingmate', body: 'Meeting notes saved. Click to open.', silent: true });
    n.on('click', () => shell.openPath(file));
    n.show();
  }
}

// ---------------------------------------------------------------------------
// Tray

function trayIcon() {
  const img = nativeImage.createFromPath(path.join(__dirname, '..', '..', 'assets', 'trayTemplate.png'));
  img.setTemplateImage(true);
  return img;
}

function updateTray() {
  if (!tray) return;
  const titleSuffix = state.acting ? ' - acting' : state.meeting ? ' - in a meeting' : '';
  const menu = Menu.buildFromTemplate([
    { label: `Wingmate${titleSuffix}`, enabled: false },
    { type: 'separator' },
    { label: 'Talk', type: 'checkbox', checked: state.talk, accelerator: 'CommandOrControl+Shift+Space', click: toggleTalk },
    { label: 'Keep quiet', type: 'checkbox', checked: state.quiet, accelerator: 'CommandOrControl+Shift+K', click: toggleQuiet },
    { label: state.meeting ? 'End meeting and write notes' : 'Start meeting mode', accelerator: 'CommandOrControl+Shift+M', click: toggleMeeting },
    ...(state.acting ? [{ label: 'Stop acting now', accelerator: 'CommandOrControl+Shift+Escape', click: stopActing }] : []),
    { type: 'separator' },
    { label: 'Ask about my screen', accelerator: 'CommandOrControl+Shift+A', click: askAboutScreen },
    { label: 'Open panel', accelerator: 'CommandOrControl+Shift+J', click: showPanel },
    { label: 'New conversation', click: newChat },
    { label: 'Open meeting notes folder', click: openNotes },
    { type: 'separator' },
    { label: 'Quit Wingmate', role: 'quit' },
  ]);
  tray.setContextMenu(menu);
  tray.setToolTip(`Wingmate${state.talk ? ' - listening' : ''}${state.quiet ? ' - quiet' : ''}${state.acting ? ' - acting' : ''}`);
}

function openNotes() {
  const dir = meetingsDir();
  require('fs').mkdirSync(dir, { recursive: true });
  shell.openPath(dir);
}

// ---------------------------------------------------------------------------
// IPC

function registerIpc() {
  ipcMain.on('audio:mic', (_e, buf) => onMicPcm(new Int16Array(buf)));
  ipcMain.on('audio:system', (_e, buf) => {
    if (meeting) sysSeg.push(new Int16Array(buf));
  });
  ipcMain.on('audio:level', (_e, level) => send(bubbleWin, 'bubble:level', level));
  ipcMain.on('audio:error', (_e, msg) => {
    if (process.env.WINGMATE_DEMO_VIDEO) return; // recordings run on machines without a microphone
    systemNote(`Microphone: ${msg}`);
  });

  ipcMain.handle('wm:snapshot', () => {
    pushPanelSnapshot();
    return true;
  });
  ipcMain.handle('wm:voices', () => Speaker.listVoices());
  ipcMain.handle('wm:settings', (_e, patch) => {
    const all = settings.update(patch);
    pushBubble();
    return all;
  });
  ipcMain.handle('wm:action', async (_e, action) => {
    const a = action || {};
    switch (a.type) {
      case 'talk':
        toggleTalk();
        break;
      case 'quiet':
        toggleQuiet();
        break;
      case 'meeting':
        toggleMeeting();
        break;
      case 'ask':
        if (a.text && a.text.trim()) chat(a.text.trim(), { withScreen: a.withScreen !== false && settings.get('screenAware') });
        break;
      case 'ask-screen':
        askAboutScreen();
        break;
      case 'hint':
        if (meeting) meeting.requestHint('manual');
        break;
      case 'new-chat':
        newChat();
        break;
      case 'stop':
        stopTalking();
        break;
      case 'act':
        if (a.text && a.text.trim()) startAct(a.text.trim());
        break;
      case 'act-stop':
        stopActing();
        break;
      case 'act-confirm':
        answerActConfirm(Boolean(a.approved));
        break;
      case 'test-claude':
        await testClaude();
        break;
      case 'open-notes':
        openNotes();
        break;
      case 'open-meeting-file':
        if (state.meetingFile) shell.openPath(state.meetingFile);
        break;
      case 'privacy':
        shell.openExternal(`x-apple.systempreferences:com.apple.preference.security?${a.pane || 'Privacy'}`);
        break;
      case 'hide':
        if (panelWin) panelWin.hide();
        break;
      case 'quit':
        app.quit();
        break;
      default:
        break;
    }
    return healthSnapshot();
  });
}

// ---------------------------------------------------------------------------
// Startup

app.whenReady().then(async () => {
  if (process.platform === 'darwin' && app.dock) app.dock.hide();

  settings = new Settings(app.getPath('userData'));
  transcriber = new Transcriber({ settings, modelsDir: path.join(app.getPath('userData'), 'models') });
  speaker = new Speaker({ settings });
  speaker.on('start', () => setState({ speaking: true }));
  speaker.on('end', () => {
    ignoreMicUntil = Date.now() + 400; // don't transcribe the tail of our own voice
    setState({ speaking: false });
  });
  sysAudio = new SystemAudio({ helperPath: defaultHelperPath(app) });
  sysAudio.on('pcm', (pcm) => {
    if (meeting) sysSeg.push(pcm);
  });
  sysAudio.on('error', (err) => systemNote(err.message));

  controller = new Controller({ helperPath: defaultControlHelperPath(app) });
  controller.on('error', (err) => systemNote(`Act mode: ${err.message}`, { card: false }));

  chatSession = new ClaudeSession({
    name: 'chat',
    systemPrompt: CHAT_PROMPT,
    settings,
    effortKey: 'chatEffort',
    workDir: path.join(app.getPath('userData'), 'claude'),
  });
  chatSession.on('auth-error', (m) => markClaude('error', `Not signed in to Claude: ${m}`));

  micSeg = new Segmenter({ silenceMs: settings.get('chatSilenceMs'), onSegment: onMicSegment });
  sysSeg = new Segmenter({ silenceMs: settings.get('meetingSilenceMs'), onSegment: onSystemSegment });

  settings.on('change', (changed) => {
    if ('model' in changed || 'chatEffort' in changed || 'claudePath' in changed || 'allowApiKey' in changed) chatSession.reset();
    if (actSession && ('model' in changed || 'actEffort' in changed || 'claudePath' in changed || 'allowApiKey' in changed)) actSession.reset();
    if ('actEnabled' in changed && !changed.actEnabled && state.acting) stopActing();
    if ('micDeviceId' in changed || 'meetingSystemDeviceId' in changed) syncAudio();
    if ('chatSilenceMs' in changed && !state.meeting) micSeg.setSilenceMs(changed.chatSilenceMs);
    if ('revealTrigger' in changed) {
      if (changed.revealTrigger === 'off') reveal.stop();
      else reveal.start();
    }
  });

  session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => cb(permission === 'media'));
  session.defaultSession.setPermissionCheckHandler((_wc, permission) => permission === 'media');

  registerIpc();
  createBubble();
  createPanel();
  createAudio();

  tray = new Tray(trayIcon());
  tray.on('click', () => togglePanel());
  updateTray();

  for (const [keys, [, fn]] of Object.entries(SHORTCUTS)) {
    try {
      if (!globalShortcut.register(keys, fn)) console.warn(`Shortcut taken: ${keys}`);
    } catch (err) {
      console.warn(`Shortcut failed: ${keys}: ${err.message}`);
    }
  }

  if (process.platform === 'darwin') {
    try {
      await systemPreferences.askForMediaAccess('microphone');
    } catch {
      // the panel shows the permission state
    }
    if (settings.get('revealTrigger') !== 'off' && !systemPreferences.isTrustedAccessibilityClient(false)) {
      systemPreferences.isTrustedAccessibilityClient(true); // shows the macOS prompt
    }
  }

  reveal = new RevealTrigger({
    settings,
    onReveal: () => togglePanel(),
    onError: (err) => {
      health.revealError = `Right-click reveal unavailable: ${err.message}. Use ⌘⇧J instead.`;
    },
  });
  reveal.start();

  setState({ quiet: settings.get('quiet') });
  if (settings.get('listenOnLaunch')) setTalk(true);

  const stt = transcriber.status();
  if (!stt.ready) {
    systemNote(stt.binary ? 'Speech model missing. Run "npm run setup" in the Wingmate folder.' : 'whisper.cpp is missing. Run "npm run setup" in the Wingmate folder.');
  }

  if (process.env.WINGMATE_SNAPSHOT_DIR) runSnapshot(process.env.WINGMATE_SNAPSHOT_DIR);
  if (process.env.WINGMATE_DEMO_DIR) runDemo(process.env.WINGMATE_DEMO_DIR, process.env.WINGMATE_DEMO_PAGE);
  if (process.env.WINGMATE_DEMO_VIDEO) runDemoVideo();
});

/** Dev aid: a timed walk-through meant to be screen-recorded. */
async function runDemoVideo() {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  chatLog.length = 0;
  hints.length = 0;
  setState({ talk: true }); // shown as listening; no microphone is opened in a recording
  await wait(5000); // the dot trails the pointer
  await chat("What's this error on my screen and how do I fix it?", { withScreen: true });
  await wait(9000);
  showPanel(); // what a right-click shows
  await wait(7000);
  panelWin.hide();
  setQuiet(true);
  await wait(2500);
  await chat('Quick one: what port does Postgres use by default?', { withScreen: false });
  await wait(5000);
  settings.update({ meetingBrief: 'Pitching a call-center analytics dashboard. Price 4.5 lakh, live in 6 weeks. Data stays on their servers.' });
  startMeeting();
  await wait(2500);
  meeting.add('Me', 'So this dashboard shows connect rates per agent and per campaign, updated every hour.');
  meeting.add('Them', 'It looks good, but why is it four and a half lakh when our dialer already gives us reports for free?');
  for (let i = 0; i < 120 && (meeting.busy || !hints.length); i++) await wait(500);
  await wait(10000);
  console.log('[demo] video done');
  app.quit();
}

/**
 * Dev aid: a scripted walk-through on a real Claude connection. Opens a fake
 * desktop page, asks about the screen, runs a short meeting, and saves a
 * full-screen PNG after each step (uses ImageMagick `import`, X11 only).
 */
async function runDemo(dir, page) {
  const fs = require('fs');
  const { execFileSync } = require('child_process');
  fs.mkdirSync(dir, { recursive: true });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const shot = (name) => {
    if (process.env.WINGMATE_DEMO_DEBUG) console.log('[demo] bubble', JSON.stringify({ visible: bubbleWin.isVisible(), bounds: bubbleWin.getBounds(), opacity: bubbleWin.getOpacity(), cursor: screen.getCursorScreenPoint() }));
    const out = path.join(dir, `${name}.png`);
    execFileSync('import', ['-window', 'root', out]);
    console.log(`[demo] saved ${name}.png`);
    return out;
  };
  // Virtual X displays have no window manager to keep the bubble on top, so
  // paint the bubble's own rendering onto the screenshot where it sits.
  const shotWithBubble = async (name) => {
    const out = shot(name);
    if (process.env.WINGMATE_DEMO_DEBUG) {
      const dom = await bubbleWin.webContents.executeJavaScript("JSON.stringify({hidden: document.getElementById('card').hidden, text: document.getElementById('text').textContent.slice(0,60), root: document.getElementById('root').className, w: innerWidth, h: innerHeight})");
      console.log('[demo] card', JSON.stringify(bubbleCard && bubbleCard.text && bubbleCard.text.slice(0, 60)), dom);
    }
    const b = bubbleWin.getBounds();
    const img = await bubbleWin.webContents.capturePage();
    const tmp = path.join(dir, `.bubble-${name}.png`);
    fs.writeFileSync(tmp, img.toPNG());
    execFileSync('convert', [out, tmp, '-geometry', `+${b.x}+${b.y}`, '-composite', out]);
    fs.rmSync(tmp);
  };
  const desk = new BrowserWindow({ ...screen.getPrimaryDisplay().bounds, frame: false, show: false });
  await desk.loadFile(page);
  desk.showInactive();
  await wait(800);
  // No window manager on a virtual X display: re-map the bubble so it stacks on top.
  bubbleWin.hide();
  bubbleWin.showInactive();
  chatLog.length = 0;
  await wait(1500);

  // 1. Ask about the screen (real Claude call with a real screenshot).
  await chat("What's this error on my screen and how do I fix it?", { withScreen: true });
  await wait(800);
  await shotWithBubble('1-ask-about-screen');

  // 2. Right-click panel.
  showPanel();
  await wait(900);
  shot('2-panel-chat');
  panelWin.hide();

  // 3. Keep quiet.
  setQuiet(true);
  await chat('Quick one: what port does Postgres use by default?', { withScreen: false });
  await wait(600);
  await shotWithBubble('3-quiet-mode');

  // 4. Meeting mode with a fake conversation.
  settings.update({
    meetingBrief: 'Pitching a call-center analytics dashboard to a Toyota dealer group. Price 4.5 lakh, live in 6 weeks. Data stays on their servers.',
  });
  startMeeting();
  await wait(500);
  meeting.add('Me', 'So this dashboard shows connect rates per agent and per campaign, updated every hour.');
  meeting.add('Them', 'It looks good, but why is it four and a half lakh when our dialer already gives us reports for free?');
  for (let i = 0; i < 120 && (meeting.busy || !hints.length); i++) await wait(500);
  await wait(800);
  await shotWithBubble('4-meeting-hint');

  showPanel();
  await panelWin.webContents.executeJavaScript("document.querySelector('[data-tab=meeting]').click()");
  await wait(900);
  shot('5-panel-meeting');
  await panelWin.webContents.executeJavaScript("document.querySelector('[data-tab=setup]').click()");
  await wait(900);
  shot('6-panel-setup');
  panelWin.hide();

  await stopMeeting();
  const files = fs.readdirSync(meetingsDir()).filter((f) => f.endsWith('.md'));
  if (files.length) fs.copyFileSync(path.join(meetingsDir(), files[files.length - 1]), path.join(dir, 'meeting-notes.md'));
  console.log('[demo] done');
  app.quit();
}

/** Dev aid: render the bubble and panel to PNGs, then quit. */
async function runSnapshot(dir) {
  const fs = require('fs');
  fs.mkdirSync(dir, { recursive: true });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  log('me', 'What does this error on my screen mean?');
  log('wingmate', "It's a missing environment variable. Add DATABASE_URL to your .env file and restart the server.");
  showCard({ text: 'Fair question. Dialer reports show what happened; this shows connect rates by agent and campaign so your team can act on it.', sub: 'Why pay 4.5 lakh when dialer reports are free?', points: ['Per-agent and per-campaign view', 'Data stays on your servers'], kind: 'hint' }, 0);
  await wait(1500);
  showPanel();
  await wait(1500);
  for (const [name, win] of [['bubble', bubbleWin], ['panel', panelWin]]) {
    const img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(dir, `${name}.png`), img.toPNG());
  }
  app.quit();
}

app.on('second-instance', () => showPanel());
app.on('window-all-closed', (e) => e.preventDefault());
app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  if (reveal) reveal.stop();
  if (sysAudio) sysAudio.stop();
  if (speaker) speaker.stop();
  if (follower) follower.stop();
  if (chatSession) chatSession.reset();
  if (meetingSession) meetingSession.reset();
  if (actSession) actSession.reset();
  if (controller) controller.stop();
  if (transcriber) transcriber.dispose();
});
