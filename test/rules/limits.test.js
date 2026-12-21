import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateGap } from '../../src/rules/limits.js';

const OPEN = '2026-12-22T06:00:00Z';
const at = (h, m = 0, day = 22) => `2026-12-${day}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00Z`;
const date = { id: 'd', type: 'date', due: at(18), warnBefore: 2 };
const count = { id: 'c', type: 'counter', max: 100, warnBefore: 10 };
const event = { id: 'e', type: 'event', event: 'shutdown' };
const restore = { id: 'r', type: 'event', event: 'restored', closes: true };
const watch = { id: 'w', type: 'condition', everyHours: 8, warnBefore: 1 };
const docs = { id: 'doc', type: 'documents', documents: ['FP-201'] };
const reading = (value, h) => ({ limitId: 'c', value, at: at(h) });
const yes = (h, day) => ({ limitId: 'w', answer: 'yes', at: at(h, 0, day) });
const no = (h) => ({ limitId: 'w', answer: 'no', at: at(h) });
const ev = (name, h) => ({ name, at: at(h) });
const issue = (issuedAt) => [{ number: 'FP-201', revision: 'E', issuedAt }];

// [name, limits, extra gap data, now, state, deciding limit]
const cases = [
  ['date: early', [date], {}, at(7), 'open'],
  ['date: warning at T-2h', [date], {}, at(16), 'warning'],
  ['date: one minute before', [date], {}, at(17, 59), 'warning'],
  ['date: exactly due', [date], {}, at(18), 'reached', 'd'],
  ['date: offset due time', [{ ...date, due: '2026-12-22T18:00:00+05:30' }], {}, at(12, 30), 'reached', 'd'],
  ['date-only: London, 23:59', [{ ...date, due: '2026-12-22', warnBefore: 0 }], { timeZone: 'Europe/London' }, at(23, 59), 'open'],
  ['date-only: London, midnight', [{ ...date, due: '2026-12-22' }], { timeZone: 'Europe/London' }, at(0, 0, 23), 'reached', 'd'],
  ['date-only: Auckland passes at 11:00 UTC', [{ ...date, due: '2026-12-22' }], { timeZone: 'Pacific/Auckland' }, at(11), 'reached', 'd'],
  ['date-only: New York still open next UTC day', [{ ...date, due: '2026-12-22', warnBefore: 0 }], { timeZone: 'America/New_York' }, at(4, 59, 23), 'open'],
  ['date-only: across UK clock change', [{ ...date, due: '2027-03-28', warnBefore: 0 }], { timeZone: 'Europe/London' }, '2027-03-28T23:00:00Z', 'reached', 'd'],
  ['date-only without time zone', [{ ...date, due: '2026-12-25' }], {}, at(7), 'reached', 'd'],
  ['date without offset', [{ ...date, due: '2026-12-25T10:00' }], {}, at(7), 'reached', 'd'],
  ['relative date', [{ id: 'd', type: 'date', afterHours: 24 }], {}, at(6, 0, 23), 'reached', 'd'],
  ['demo clock jumps past date', [date], {}, at(12, 0, 30), 'reached', 'd'],
  ['demo clock jumps back', [date], {}, at(7), 'open'],
  ['counter: no reading', [count], {}, at(7), 'open'],
  ['counter: warning', [count], { readings: [reading(90, 7)] }, at(8), 'warning'],
  ['counter: reached', [count], { readings: [reading(100, 7)] }, at(8), 'reached', 'c'],
  ['counter: a lower later reading keeps it', [count], { readings: [reading(101, 7), reading(5, 8)] }, at(9), 'reached', 'c'],
  ['counter: future reading ignored', [count], { readings: [reading(100, 12)] }, at(8), 'open'],
  ['counter: bad value', [count], { readings: [{ limitId: 'c', value: 'x', at: at(7) }] }, at(8), 'reached', 'c'],
  ['event: not yet', [event], {}, at(12), 'open'],
  ['event: happened', [event], { events: [ev('shutdown', 9)] }, at(12), 'reached', 'e'],
  ['event before date', [date, event], { events: [ev('shutdown', 9)] }, at(19), 'reached', 'e'],
  ['date before event', [date, event], { events: [ev('shutdown', 20)] }, at(21), 'reached', 'd'],
  ['counter before date', [date, count], { readings: [reading(100, 7)] }, at(19), 'reached', 'c'],
  ['date before counter', [date, count], { readings: [reading(100, 20)] }, at(21), 'reached', 'd'],
  ['restored before date', [date, restore], { events: [ev('restored', 9)] }, at(19), 'met', 'r'],
  ['restored after date', [date, restore], { events: [ev('restored', 20)] }, at(21), 'reached', 'd'],
  ['condition: confirmed', [watch], { attestations: [yes(12)] }, at(15), 'open'],
  ['condition: due soon', [watch], {}, at(13), 'warning'],
  ['condition: answered No', [watch], { attestations: [no(7)] }, at(7), 'reached', 'w'],
  ['condition: later Yes does not clear No', [watch], { attestations: [no(7), yes(8)] }, at(9), 'reached', 'w'],
  ['condition: missed first shift', [watch], {}, at(14), 'reached', 'w'],
  ['condition: late Yes does not clear a miss', [watch], { attestations: [yes(15)] }, at(16), 'reached', 'w'],
  ['condition: missed second shift', [watch], { attestations: [yes(13)] }, at(21), 'reached', 'w'],
  ['condition: confirmed over midnight', [watch], { attestations: [yes(14), yes(22), yes(6, 23)] }, at(10, 0, 23), 'open'],
  ['condition: demo jump of days', [watch], { attestations: [yes(12)] }, at(12, 0, 25), 'reached', 'w'],
  ['condition: miss after restoration ignored', [watch, restore], { events: [ev('restored', 9)] }, at(23), 'met', 'r'],
  ['condition: No before restoration', [watch, restore], { attestations: [no(7)], events: [ev('restored', 9)] }, at(10), 'reached', 'w'],
  ['documents: waiting', [docs], { timeZone: 'Europe/London' }, at(12), 'open'],
  ['documents: issued', [docs], { issued: issue(at(9)) }, at(12), 'met', 'doc'],
  ['documents: issued before opening', [docs], { issued: issue(at(5)) }, at(12), 'open'],
  ['documents: date-only same day', [docs], { timeZone: 'Europe/London', issued: issue('2026-12-22') }, at(12, 0, 24), 'open'],
  ['documents: date-only next day', [docs], { timeZone: 'Europe/London', issued: issue('2026-12-23') }, at(12, 0, 24), 'met', 'doc'],
  ['unknown limit type', [{ id: 'x', type: 'weather' }], {}, at(7), 'reached', 'x'],
];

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
