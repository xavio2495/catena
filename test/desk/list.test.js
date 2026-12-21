import { test } from 'node:test';
import assert from 'node:assert/strict';
import { byUrgency, headline, timeLeft } from '../../src/desk/list.js';

const NOW = '2026-12-22T14:00:00Z';

test('time left is rounded down, so it never promises more than there is', () => {
  for (const [at, text] of [
    ['2026-12-22T22:00:00Z', 'in 8 h'], ['2026-12-22T21:59:00Z', 'in 7 h'], ['2026-12-22T14:45:30Z', 'in 45 min'], ['2026-12-22T14:00:20Z', 'now'],
    ['2026-12-22T11:30:00Z', '2 h ago'], ['2026-12-24T13:59:00Z', 'in 47 h'], ['2026-12-25T13:00:00Z', 'in 2 days'], [null, null], ['x', null],
  ]) assert.equal(timeLeft(at, NOW), text, String(at));
});

test('gaps are listed reached, warning, open, then anything else, each by its earliest limit', () => {
  const gap = (id, state, at) => ({ id, state, decidedAt: state === 'reached' ? at : null, next: at && state !== 'reached' ? { dueAt: at } : null });
  const gaps = [
    gap('open-none', 'open', null), gap('met', 'met', null), gap('open-late', 'open', '2026-12-24T00:00:00Z'), gap('open-soon', 'open', '2026-12-23T00:00:00Z'),
    gap('warning', 'warning', '2026-12-22T15:00:00Z'), gap('reached-late', 'reached', '2026-12-22T13:00:00Z'), gap('reached-first', 'reached', '2026-12-20T00:00:00Z'),
  ];
  assert.deepEqual(byUrgency(gaps).map((g) => g.id), ['reached-first', 'reached-late', 'warning', 'open-soon', 'open-late', 'open-none', 'met']);
  assert.equal(gaps[0].id, 'open-none', 'the given list is left as it was');
});

test('the headline never says all is well when rows are missing', () => {
  const data = (states, extra) => ({ gaps: states.map((state) => ({ state })), unread: [], cut: [], lost: { gaps: 0, checked: true }, ...extra });
  assert.deepEqual(headline(data([])), { text: 'No gap is past its limit', tone: 'success' });
  assert.equal(headline(data(['open', 'reached', 'warning'])).text, '1 past its limit');
  assert.equal(headline(data(['warning', 'open'])).text, '1 close to a limit');
  for (const extra of [{ unread: ['gaps'] }, { cut: ['gaps'] }, { lost: { gaps: 1, checked: true } }, { lost: { gaps: 0, checked: false } }]) {
    assert.notEqual(headline(data([], extra)).tone, 'success', JSON.stringify(extra));
  }
});
