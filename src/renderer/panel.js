'use strict';

const $ = (id) => document.getElementById(id);
const api = window.wm;

let state = {};
let settings = {};
let health = null;

// ---------- tabs

document.querySelectorAll('.tabs button').forEach((b) =>
  b.addEventListener('click', () => {
    document.querySelectorAll('.tabs button').forEach((x) => x.classList.toggle('active', x === b));
    document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.id === `tab-${b.dataset.tab}`));
    if (b.dataset.tab === 'setup') loadDevices();
  }),
);

function act(type, extra = {}) {
  return api.invoke('wm:action', { type, ...extra }).then((h) => {
    if (h) renderHealth(h);
  });
}

$('close').onclick = () => act('hide');
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') act('hide');
});
$('t-talk').onclick = () => act('talk');
$('t-quiet').onclick = () => act('quiet');
$('t-meeting').onclick = () => act('meeting');
$('b-meeting').onclick = () => act('meeting');
$('b-hint').onclick = () => act('hint');
$('b-file').onclick = () => act('open-meeting-file');
$('b-screen').onclick = () => act('ask-screen');
$('b-stop').onclick = () => act('stop');
$('b-new').onclick = () => act('new-chat');
$('b-test').onclick = () => act('test-claude');
$('b-notes').onclick = () => act('open-notes');
$('b-quit').onclick = () => act('quit');

$('ask').addEventListener('submit', (e) => {
  e.preventDefault();
  const text = $('ask-input').value.trim();
  if (!text) return;
  $('ask-input').value = '';
  act('ask', { text, withScreen: $('ask-screen').checked });
});

// ---------- act mode

$('act-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const text = $('act-input').value.trim();
  if (!text) return;
  $('act-input').value = '';
  act('act', { text });
});
$('act-stop').onclick = () => act('act-stop');
$('act-confirm-yes').onclick = () => act('act-confirm', { approved: true });
$('act-confirm-no').onclick = () => act('act-confirm', { approved: false });

function addActLine(text) {
  const div = document.createElement('div');
  div.className = 'msg system';
  div.textContent = text;
  const log = $('act-log');
  const empty = log.querySelector('.empty');
  if (empty) empty.remove();
  log.appendChild(div);
  while (log.children.length > 200) log.firstChild.remove();
  log.scrollTop = log.scrollHeight;
}

// ---------- state

function renderState(s) {
  state = s;
  $('t-talk').classList.toggle('on', s.talk);
  $('t-quiet').classList.toggle('on', s.quiet);
  $('t-meeting').classList.toggle('on', s.meeting);
  $('b-meeting').textContent = s.meeting ? 'End meeting & write notes' : 'Start meeting';
  $('b-file').disabled = !s.meetingFile;

  $('act-dot').hidden = !s.pendingConfirm;
  if (s.pendingConfirm) {
    $('act-confirm').hidden = false;
    $('act-confirm-text').textContent = `Should I go ahead and ${s.pendingConfirm.reason}?`;
  } else {
    $('act-confirm').hidden = true;
  }

  let status = 'Ready';
  if (s.pendingConfirm) status = 'Waiting for you to confirm…';
  else if (s.acting) status = 'Acting…';
  else if (s.thinking) status = 'Thinking…';
  else if (s.speaking) status = 'Talking';
  else if (s.hearing) status = 'Hearing you…';
  else if (s.meeting) status = 'In a meeting (quiet)';
  else if (s.talk) status = s.quiet ? 'Listening (quiet)' : 'Listening';
  else status = 'Not listening';
  $('status').textContent = status;
}

// ---------- chat log

function addLog(entry) {
  const div = document.createElement('div');
  div.className = `msg ${entry.role}`;
  div.textContent = entry.text;
  const log = $('log');
  const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
  log.appendChild(div);
  while (log.children.length > 120) log.firstChild.remove();
  if (atBottom) log.scrollTop = log.scrollHeight;
}

// ---------- meeting

function hintEl(h) {
  const div = document.createElement('div');
  div.className = 'hint';
  const add = (tag, cls, text) => {
    if (!text) return;
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    el.textContent = text;
    div.appendChild(el);
  };
  add('div', 'q', h.question ? `Q: ${h.question}` : h.intent || '');
  add('div', 'say', h.say);
  const items = [...(h.points || []).map((p) => ['', p]), ...(h.defend || []).map((d) => ['defend', `Defend: ${d}`])];
  if (items.length) {
    const ul = document.createElement('ul');
    for (const [cls, t] of items) {
      const li = document.createElement('li');
      li.className = cls;
      li.textContent = t;
      ul.appendChild(li);
    }
    div.appendChild(ul);
  }
  add('div', 'caution', h.caution ? `Careful: ${h.caution}` : '');
  return div;
}

function addHint(h, prepend = true) {
  const box = $('hints');
  const empty = box.querySelector('.empty');
  if (empty) empty.remove();
  const el = hintEl(h);
  if (prepend) box.prepend(el);
  else box.appendChild(el);
  while (box.children.length > 20) box.lastChild.remove();
}

function addLine(line) {
  const div = document.createElement('div');
  div.className = line.speaker === 'Me' ? 'me' : 'them';
  const b = document.createElement('b');
  b.textContent = `${line.speaker}: `;
  div.append(b, document.createTextNode(line.text));
  const t = $('transcript');
  t.appendChild(div);
  while (t.children.length > 200) t.firstChild.remove();
  t.scrollTop = t.scrollHeight;
}

let briefTimer;
$('brief').addEventListener('input', () => {
  clearTimeout(briefTimer);
  briefTimer = setTimeout(() => api.invoke('wm:settings', { meetingBrief: $('brief').value }), 400);
});

// ---------- setup / health

function check(ok, title, fix, button) {
  const div = document.createElement('div');
  div.className = `check ${ok ? 'ok' : 'bad'}`;
  const mark = document.createElement('span');
  mark.className = 'mark';
  mark.textContent = ok ? '✓' : '!';
  const body = document.createElement('div');
  const t = document.createElement('div');
  t.textContent = title;
  body.appendChild(t);
  if (!ok && fix) {
    const f = document.createElement('div');
    f.className = 'fix';
    // fix may contain <code> fragments; build them safely
    fix.split(/(`[^`]+`)/).forEach((part) => {
      if (part.startsWith('`') && part.endsWith('`')) {
        const c = document.createElement('code');
        c.textContent = part.slice(1, -1);
        f.appendChild(c);
      } else {
        f.appendChild(document.createTextNode(part));
      }
    });
    body.appendChild(f);
  }
  if (!ok && button) {
    const b = document.createElement('button');
    b.textContent = button.label;
    b.onclick = button.onClick;
    body.appendChild(b);
  }
  div.append(mark, body);
  return div;
}

function renderHealth(h) {
  health = h;
  const box = $('health');
  const items = [];
  const c = h.claude;
  items.push(
    check(
      c.status === 'ok',
      c.status === 'ok' ? `Claude: ${c.detail}` : c.status === 'checking' ? 'Claude: checking…' : `Claude: ${c.status === 'error' ? c.detail : 'not checked yet'}`,
      'Wingmate uses your Claude subscription through Claude Code. In Terminal run `claude`, then type `/login` and sign in with your Claude account. Then press Test Claude.',
      { label: 'Test Claude', onClick: () => act('test-claude') },
    ),
  );
  items.push(
    check(
      h.whisper.ready,
      h.whisper.ready ? 'Speech recognition ready (on-device)' : 'Speech recognition not set up',
      'In Terminal, inside the Wingmate folder, run `npm run setup`.',
    ),
  );
  items.push(
    check(
      h.permissions.microphone === 'granted',
      `Microphone: ${h.permissions.microphone}`,
      'Allow Wingmate under Privacy & Security > Microphone.',
      { label: 'Open settings', onClick: () => act('privacy', { pane: 'Privacy_Microphone' }) },
    ),
  );
  items.push(
    check(
      h.permissions.screen === 'granted',
      `Screen & system audio recording: ${h.permissions.screen}`,
      'Allow Wingmate under Privacy & Security > Screen & System Audio Recording, then restart Wingmate.',
      { label: 'Open settings', onClick: () => act('privacy', { pane: 'Privacy_ScreenCapture' }) },
    ),
  );
  items.push(
    check(
      h.permissions.accessibility && !h.revealError,
      h.permissions.accessibility ? 'Right-click reveal enabled' : 'Right-click reveal needs Accessibility access',
      h.revealError || 'Allow Wingmate under Privacy & Security > Accessibility, then restart Wingmate.',
      { label: 'Open settings', onClick: () => act('privacy', { pane: 'Privacy_Accessibility' }) },
    ),
  );
  items.push(
    check(
      h.systemAudioHelper,
      h.systemAudioHelper ? 'Meeting call-audio recorder installed' : 'Meeting call-audio recorder not built',
      'Run `npm run setup` (needs the Xcode command line tools). Without it only your microphone is recorded in meetings.',
    ),
  );
  items.push(
    check(
      h.controlHelper,
      h.controlHelper ? 'Act-mode control helper installed' : 'Act-mode control helper not built',
      'Run `npm run setup` (needs the Xcode command line tools). Without it, Act mode cannot click or type for you.',
    ),
  );
  box.replaceChildren(...items);
  const bad = items.some((i) => i.classList.contains('bad'));
  $('setup-dot').hidden = !bad;
}

const FIELDS = [
  'model',
  'chatEffort',
  'screenAware',
  'actEnabled',
  'actEffort',
  'voice',
  'speechRate',
  'conversationMode',
  'micDeviceId',
  'language',
  'listenOnLaunch',
  'meetingSystemAudio',
  'meetingSystemDeviceId',
  'meetingIncludeScreen',
  'revealTrigger',
  'followSmoothing',
  'hideBubbleWhenIdle',
];

function renderSettings(s) {
  settings = s;
  for (const k of FIELDS) {
    const el = $(`s-${k}`);
    if (!el) continue;
    if (el.type === 'checkbox') el.checked = Boolean(s[k]);
    else {
      if (el.tagName === 'SELECT' && ![...el.options].some((o) => o.value === String(s[k]))) {
        const o = document.createElement('option');
        o.value = s[k];
        o.textContent = s[k] || 'Default';
        el.appendChild(o);
      }
      el.value = s[k];
    }
  }
  if (document.activeElement !== $('brief')) $('brief').value = s.meetingBrief || '';
  $('ask-screen').checked = Boolean(s.screenAware);
}

for (const k of FIELDS) {
  const el = $(`s-${k}`);
  if (!el) continue;
  el.addEventListener('change', () => {
    const value = el.type === 'checkbox' ? el.checked : el.value;
    api.invoke('wm:settings', { [k]: value }).then(renderSettings);
  });
}

async function loadDevices() {
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const inputs = devices.filter((d) => d.kind === 'audioinput' && d.deviceId !== 'default');
    for (const [id, first] of [
      ['s-micDeviceId', 'System default'],
      ['s-meetingSystemDeviceId', 'None'],
    ]) {
      const sel = $(id);
      const current = settings[id.slice(2)] || '';
      sel.replaceChildren(new Option(first, ''), ...inputs.map((d) => new Option(d.label || 'Input device', d.deviceId)));
      sel.value = current;
    }
  } catch {
    // permission not granted yet
  }
  if ($('s-voice').options.length <= 1) {
    const voices = await api.invoke('wm:voices');
    const sel = $('s-voice');
    for (const v of voices) sel.appendChild(new Option(`${v.name} (${v.locale})`, v.name));
    sel.value = settings.voice || '';
  }
}

// ---------- wiring

api.on('wm:snapshot', (snap) => {
  renderState(snap.state);
  renderSettings(snap.settings);
  renderHealth(snap.health);
  $('log').replaceChildren();
  snap.log.forEach(addLog);
  $('hints').replaceChildren();
  if (snap.hints.length) snap.hints.forEach((h) => addHint(h, false));
  else $('hints').innerHTML = '<p class="empty">Hints appear here when someone asks you something.</p>';
  $('shortcuts').replaceChildren(
    ...snap.shortcuts.map((s) => {
      const li = document.createElement('li');
      const k = document.createElement('kbd');
      k.textContent = s.keys.replace('CommandOrControl', '⌘').replace(/Shift/g, '⇧').replace(/\+/g, '');
      li.append(k, document.createTextNode(s.label));
      return li;
    }),
  );
  setTimeout(() => $('ask-input').focus(), 30);
});
api.on('wm:state', renderState);
api.on('wm:log', addLog);
api.on('wm:hint', (h) => addHint(h, true));
api.on('wm:line', addLine);
api.on('wm:health', renderHealth);
api.on('wm:act-step', (s) => addActLine(s.text));
api.on('wm:act-confirm-request', (req) => addActLine(`Asking: should I ${req.reason}?`));
api.on('wm:act-confirm-resolved', (res) => addActLine(res.approved ? 'Confirmed — going ahead.' : "Declined — won't do that."));

api.invoke('wm:snapshot');
