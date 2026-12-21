import { test } from 'node:test';
import assert from 'node:assert/strict';
import { releaseCheck } from '../../src/rules/release.js';
import { evaluateGap } from '../../src/rules/limits.js';
import { checkProof } from '../../src/rules/proof.js';
import { NOW, cert, fire, lifting, snapshot } from './fixtures.js';

test('a second pack runs through the same code', () => {
  const s = snapshot();
  s.drawings = { state: 'none' };
  s.people.items = [{ id: 'ex', name: 'Ex', role: 'examiner', certificates: [cert('loler', 'L-1')] }];
  assert.equal(releaseCheck(s, lifting, NOW).verdict, 'pass');
  assert.equal(releaseCheck(s, fire, NOW).verdict, 'blocked');

  const gap = { openedAt: NOW, limits: lifting.limits, readings: [{ limitId: 'cycles', value: 100, at: NOW }] };
  assert.equal(evaluateGap(gap, NOW).decidedBy.id, 'cycles');
  assert.equal(evaluateGap({ openedAt: NOW, limits: fire.limits }, NOW).state, 'open');

  const r = checkProof({
    recordId: 'WO-40', outcome: 'restored', window: s.workOrder.window, timeZone: s.timeZone, submitterId: 'ex',
    people: s.people.items, items: [{ itemId: 'load', value: 1050, unit: 'kg', receivedAt: '2026-12-22T11:00:00Z' }],
  }, lifting);
  assert.equal(r.verdict, 'ok');
});
