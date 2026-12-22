import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateGap } from '../../src/rules/limits.js';
import { OPEN, at, cases, date, watch } from './limits.cases.js';

for (const [name, limits, extra, now, state, decides = null] of cases) {
  test(`limits: ${name}`, () => {
    const r = evaluateGap({ openedAt: OPEN, limits, ...extra }, now);
    assert.equal(r.state, state, JSON.stringify(r.limits));
    assert.equal(r.decidedBy?.id ?? null, decides);
    assert.equal(r.escalate, state === 'reached');
  });
}

test('limits: next limit to bite, closed gap, unusable gap', () => {
  assert.deepEqual(evaluateGap({ openedAt: OPEN, limits: [date, watch] }, at(7)).next, { id: 'w', type: 'condition', dueAt: '2026-12-22T14:00:00.000Z' });
  assert.equal(evaluateGap({ status: 'closed' }, at(7)).state, 'closed');
  assert.equal(evaluateGap({ openedAt: OPEN, limits: [] }, at(7)).escalate, true);
  assert.equal(evaluateGap({ openedAt: OPEN, limits: [date] }).escalate, true);
});

test('limits: a label that is a question reads without a colon', () => {
  const text = (label) => evaluateGap({ openedAt: OPEN, limits: [{ ...watch, label }] }, at(1)).limits[0].text;
  assert.match(text('Fire watch in place?'), /^Fire watch in place\? confirm by /);
  assert.match(text('Fire watch'), /^Fire watch: confirm by /);
});
