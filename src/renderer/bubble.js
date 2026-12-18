'use strict';

const root = document.getElementById('root');
const card = document.getElementById('card');
const textEl = document.getElementById('text');
const subEl = document.getElementById('sub');
const pointsEl = document.getElementById('points');
const badge = document.getElementById('badge');

let side = 'right';
let mode = 'idle';
let hideIdle = false;

function render() {
  root.className = `side-${side} mode-${mode}${hideIdle ? ' hide-idle' : ''}`;
}

window.wm.on('bubble:side', (s) => {
  side = s;
  render();
});

window.wm.on('bubble:level', (lvl) => {
  root.style.setProperty('--lvl', mode === 'listening' || mode === 'hearing' || mode === 'meeting' ? lvl.toFixed(3) : '0');
});

window.wm.on('bubble:update', (u) => {
  mode = u.mode;
  hideIdle = u.hideWhenIdle && !u.card;
  badge.hidden = !u.quiet;
  badge.textContent = u.quiet ? '⌁' : '';
  badge.title = u.quiet ? 'Quiet' : '';

  const c = u.card;
  if (!c || !c.text) {
    card.hidden = true;
  } else {
    card.hidden = false;
    card.className = `card kind-${c.kind || 'reply'}`;
    textEl.textContent = c.text;
    subEl.textContent = c.sub || '';
    pointsEl.replaceChildren(
      ...(c.points || []).map((p) => {
        const li = document.createElement('li');
        li.textContent = p;
        return li;
      }),
    );
  }
  render();
});
