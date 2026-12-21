import { test } from 'node:test';
import assert from 'node:assert/strict';
import { itemState, nextPoll, stepOf, timeLeft, windowText } from '../../static/portal/src/progress.js';

const window = { start: '2026-12-22T10:00:00Z', end: '2026-12-22T16:00:00Z' };
const at = (time) => Date.parse(`2026-12-22T${time}Z`);

test('the step follows the tag and the state', () => {
  const step = (state, tagPrinted = true) => stepOf({ state, tagPrinted });
  assert.equal(step('open', false), 0);
  assert.deepEqual(['open', 'rejected', 'returned', 'checking', 'submitted', 'accepted'].map((s) => step(s)), [1, 1, 1, 2, 2, 4]);
});

test('the time left is short, and says when the window is not open', () => {
  assert.equal(timeLeft(window, at('07:00:00')), 'Opens in 3 h');
  assert.equal(timeLeft(window, at('11:29:30')), '4 h left');
  assert.equal(timeLeft(window, at('13:46:00')), '2 h 14 min left');
  assert.equal(timeLeft(window, at('15:59:50')), '1 min left');
  assert.equal(timeLeft(window, at('16:00:00')), 'Window closed');
  assert.equal(timeLeft({ ...window, end: '2026-12-26T10:00:00Z' }, at('10:00:00')), '4 days left');
});

test('a window within one day names the day once', () => {
  assert.equal(windowText(window, 'Europe/London'), '2026-12-22, 10:00 to 16:00 (Europe/London)');
  assert.equal(windowText({ ...window, end: '2026-12-23T01:00:00Z' }, 'Europe/London'), '2026-12-22 10:00 to 2026-12-23 01:00 (Europe/London)');
});

test('a card says what is needed; a flag never reads as a rejection', () => {
  const item = { required: true, problems: [] };
  const word = (over, ready = false) => itemState({ ...item, ...over }, ready)[0];
  const [reject, flag] = [[{ level: 'reject' }], [{ level: 'flag' }]];
  assert.deepEqual([word({}), word({ required: false }), word({}, true)], ['To do', 'Optional', 'Ready']);
  assert.deepEqual([word({ problems: reject }), word({ problems: reject }, true), word({ kept: true, problems: flag })], ['Rejected', 'Ready', 'Sent']);
  assert.equal(word({ locked: true, kept: true }), 'Accepted');
});

test('asking for the result slows down to every ten seconds', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 50].map(nextPoll), [2000, 3000, 4500, 6750, 10_000, 10_000]);
});
