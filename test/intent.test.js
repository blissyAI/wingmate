'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { detectCommand, isQuestion, stripWakeWord, takeSentences, toSpeech, extractJson, detectActTrigger, detectConfirmAnswer } = require('../src/main/intent');

const names = ['wingmate', 'wing mate'];

test('quiet commands', () => {
  for (const t of ['Keep quiet', 'be quiet please', 'Wingmate, stop talking.', 'shut up', 'okay keep quiet']) {
    assert.strictEqual(detectCommand(t, { assistantNames: names }), 'quiet', t);
  }
  for (const t of ['You can talk now', 'talk to me again', 'speak up']) {
    assert.strictEqual(detectCommand(t, { assistantNames: names }), 'unquiet', t);
  }
});

test('meeting and other commands', () => {
  assert.strictEqual(detectCommand('start the meeting'), 'meeting-start');
  assert.strictEqual(detectCommand('Wingmate end meeting', { assistantNames: names }), 'meeting-stop');
  assert.strictEqual(detectCommand('new conversation'), 'new-chat');
  assert.strictEqual(detectCommand('stop'), 'stop');
});

test('long sentences are not commands', () => {
  assert.strictEqual(detectCommand('I told the team to keep quiet about the launch until we have the pricing ready'), null);
  assert.strictEqual(detectCommand('what is the weather'), null);
});

test('question detection', () => {
  assert.ok(isQuestion('Can you walk us through the timeline'));
  assert.ok(isQuestion('Why is this so expensive?'));
  assert.ok(isQuestion('Help me understand the data flow'));
  assert.ok(!isQuestion('We shipped the release on Monday.'));
  assert.ok(!isQuestion('okay'));
});

test('wake word', () => {
  assert.strictEqual(stripWakeWord('Hey Wingmate, what time is it', names), 'what time is it');
  assert.strictEqual(stripWakeWord('what time is it, wingmate?', names), 'what time is it');
  assert.strictEqual(stripWakeWord('what time is it', names), null);
});

test('sentence streaming', () => {
  const { sentences, rest } = takeSentences('Hello there. This is e.g. fine! And more');
  assert.deepStrictEqual(sentences, ['Hello there.', 'This is e.g. fine!']);
  assert.strictEqual(rest.trim(), 'And more');
});

test('speech cleanup', () => {
  assert.strictEqual(toSpeech('**Bold** and `code` see https://x.com'), 'Bold and code see the link');
  assert.strictEqual(toSpeech('- one\n- two'), 'one two');
});

test('json extraction', () => {
  assert.deepStrictEqual(extractJson('Sure:\n```json\n{"say":"hi {there}","points":["a"]}\n```'), { say: 'hi {there}', points: ['a'] });
  assert.deepStrictEqual(extractJson('x {"a":1} y'), { a: 1 });
  assert.strictEqual(extractJson('no json'), null);
});

test('act-mode trigger phrases require the wake word', () => {
  assert.strictEqual(detectActTrigger('Wingmate, take control and open Safari', { assistantNames: names }), 'open Safari');
  assert.strictEqual(detectActTrigger('Wing mate, take the wheel and search for pizza', { assistantNames: names }), 'search for pizza');
  assert.strictEqual(detectActTrigger('hey wingmate go ahead and click submit', { assistantNames: names }), 'click submit');
  assert.strictEqual(detectActTrigger('Wingmate, do this for me: fill out the form', { assistantNames: names }), 'fill out the form');
  assert.strictEqual(detectActTrigger('Wingmate, take control', { assistantNames: names }), '');
  // The trigger phrase alone, with no wake word, must never start Act mode —
  // otherwise any voice near the mic could hand over the mouse and keyboard.
  assert.strictEqual(detectActTrigger('take control and open Safari', { assistantNames: names }), null);
  assert.strictEqual(detectActTrigger('go ahead and click submit', { assistantNames: names }), null);
  assert.strictEqual(detectActTrigger('what time is it', { assistantNames: names }), null);
  assert.strictEqual(detectActTrigger('can you tell me the weather', { assistantNames: names }), null);
  assert.strictEqual(detectActTrigger('Wingmate, take control and open Safari'), null); // no names given at all
});

test('confirmation yes/no', () => {
  assert.strictEqual(detectConfirmAnswer('yes'), true);
  assert.strictEqual(detectConfirmAnswer('yeah go ahead'), true);
  assert.strictEqual(detectConfirmAnswer('no'), false);
  assert.strictEqual(detectConfirmAnswer("no don't"), false);
  assert.strictEqual(detectConfirmAnswer('what did you ask again'), null);
});
