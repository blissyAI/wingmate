'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { assessRisk } = require('../src/main/safety');

test('risky clicks are flagged', () => {
  assert.ok(assessRisk('click', { label: 'Place order' }));
  assert.ok(assessRisk('click', { label: 'Delete account' }));
  assert.ok(assessRisk('click', { label: 'Send' }));
  assert.strictEqual(assessRisk('click', { label: 'Next' }), null);
  assert.strictEqual(assessRisk('click', { label: 'Search results, third link' }), null);
});

test('risky typing is flagged', () => {
  assert.ok(assessRisk('type_text', { text: 'please delete this project for me' }));
  assert.ok(assessRisk('type_text', { text: '4111 1111 1111 1111' }));
  assert.strictEqual(assessRisk('type_text', { text: 'hello, how are you' }), null);
});

test('risky key combos are flagged', () => {
  assert.ok(assessRisk('key', { combo: 'cmd+q' }));
  assert.ok(assessRisk('key', { combo: 'cmd+w' }));
  assert.strictEqual(assessRisk('key', { combo: 'cmd+c' }), null);
});

test('enter after risky-looking recent text is flagged, otherwise not', () => {
  assert.ok(assessRisk('key', { combo: 'return' }, 'Confirm order'));
  assert.strictEqual(assessRisk('key', { combo: 'return' }, 'search query'), null);
});

test('unknown tools are never flagged', () => {
  assert.strictEqual(assessRisk('screenshot', {}), null);
  assert.strictEqual(assessRisk('move_mouse', { x: 1, y: 2 }), null);
});
