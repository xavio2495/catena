import { test } from 'node:test';
import assert from 'node:assert/strict';
import { releaseCheck } from '../../src/rules/release.js';
import { evaluateGap } from '../../src/rules/limits.js';
import { checkProof } from '../../src/rules/proof.js';
import { loadPack } from '../../src/rules/pack.js';
import { NOW, fire, lifting, snapshot } from './fixtures.js';

const freeze = (o) => {
  if (o && typeof o === 'object') Object.values(o).forEach(freeze);
  return Object.freeze(o);
};

const badSnapshots = {
  'items is an object': (s) => { s.drawings.items = {}; },
  'found with no items': (s) => { delete s.gaps.items; s.gaps.state = 'found'; },
  'none with items': (s) => { s.gaps.items = [{}]; },
  'unknown source state': (s) => { s.gaps.state = 'ok'; },
  'null drawing': (s) => { s.drawings.items = [null]; },
  'blank revisions': (s) => { Object.assign(s.drawings.items[0], { revision: ' ', currentRevision: ' ' }); },
  'no status': (s) => { delete s.drawings.items[0].status; },
  'blank versions': (s) => { Object.assign(s.procedure.items[0], { linkedVersion: '', currentVersion: '' }); },
  'no asset key': (s) => { delete s.workOrder.assetKey; },
  'gap without asset': (s) => { s.gaps = { state: 'found', items: [{ id: 'G', type: 'impairment' }] }; },
  'person without id': (s) => { delete s.people.items[0].id; },
  'certificates not a list': (s) => { s.people.items[0].certificates = {}; },
  'approver not a string': (s) => { s.workOrder.approval.by = {}; },
  'timestamp without offset': (s) => { s.takenAt = '2026-12-22T08:30:00'; },
  'override covers a string': (s) => { s.drawings.items[0].revision = 'C'; s.override = { by: 'a', at: NOW, reason: 'r', isAdmin: true, covers: 'drawings|["FP-201","C","D"]' }; },
  'override isAdmin as text': (s) => { s.drawings.items[0].revision = 'C'; s.override = { by: 'a', at: NOW, reason: 'r', isAdmin: 'true', covers: ['drawings|["FP-201","C","D"]'] }; },
};

for (const [name, change] of Object.entries(badSnapshots)) {
  test(`malformed snapshot blocks: ${name}`, () => {
    const s = snapshot();
    change(s);
    const r = releaseCheck(freeze(s), fire, NOW);
    assert.equal(r.verdict, 'blocked');
    assert.ok(r.blocks.length && r.message);
  });
}

test('release does not mutate, and an override keeps its reasons', () => {
  const s = snapshot();
  s.drawings.items[0].revision = 'C';
  s.override = { by: 'ana', at: NOW, reason: 'ok', isAdmin: true, covers: ['drawings|["FP-201","C","D"]'] };
  const r = releaseCheck(freeze(s), fire, NOW);
  assert.equal(r.verdict, 'overridden');
  assert.match(r.message, /superseded/);
});

const OPEN = '2026-12-22T06:00:00Z';
const watch = { id: 'w', type: 'condition', everyHours: 8 };
const badGaps = {
  'no gap': null,
  'limits not a list': { openedAt: OPEN, limits: 'x' },
  'null limit': { openedAt: OPEN, limits: [null] },
  'opening time without offset': { openedAt: '2026-12-22T06:00:00', limits: [watch] },
  '"No" with a bad time': { openedAt: OPEN, limits: [watch], attestations: [{ limitId: 'w', answer: 'no', at: 'soon' }] },
  'attestations not a list': { openedAt: OPEN, limits: [watch], attestations: {} },
  'reading as text': { openedAt: OPEN, limits: [{ id: 'c', type: 'counter', max: 5 }], readings: [{ limitId: 'c', value: '1', at: OPEN }] },
  'event with a bad time': { openedAt: OPEN, limits: [{ id: 'e', type: 'event', event: 'x' }], events: [{ name: 'x', at: 'later' }] },
  'broken closing limit': { openedAt: OPEN, limits: [{ id: 'd', type: 'documents' }] },
};

for (const [name, gap] of Object.entries(badGaps)) {
  test(`malformed gap escalates: ${name}`, () => {
    const r = evaluateGap(freeze(gap), '2026-12-22T07:00:00Z');
    assert.equal(r.escalate, true);
    assert.ok(r.decidedBy.text);
  });
}

const base = () => ({
  recordId: 'WO-31', outcome: 'restored', timeZone: 'Europe/London', window: snapshot().workOrder.window,
  submitterId: 'sam', people: snapshot().people.items, tag: { nonce: 'N1' }, seen: { photos: [], certificates: [] },
  items: [{ itemId: 'drain-pressure', value: 62, unit: 'psi', receivedAt: '2026-12-22T11:00:00Z' }],
});
const badSubmissions = {
  'items not a list': (s) => { s.items = 'x'; },
  'null item': (s) => { s.items = [null]; },
  'prototype outcome': (s) => { s.outcome = 'constructor'; },
  'no record id': (s) => { delete s.recordId; },
  'no receipt time': (s) => { delete s.items[0].receivedAt; },
  'no unit': (s) => { delete s.items[0].unit; },
  'reading is a list': (s) => { s.items[0].value = [62]; },
  'reading is infinite': (s) => { s.items[0].value = Infinity; },
};

for (const [name, change] of Object.entries(badSubmissions)) {
  test(`malformed submission is rejected: ${name}`, () => {
    const s = base();
    change(s);
    assert.equal(checkProof(freeze(s), fire).verdict, 'reject');
  });
}

test('nothing at all is rejected, not thrown', () => {
  assert.equal(releaseCheck(undefined, undefined, undefined).verdict, 'blocked');
  assert.equal(checkProof(undefined, undefined).canSubmit, false);
});

test('pack loading accepts both packs and refuses anything unexpected', () => {
  for (const p of [fire, lifting]) assert.deepEqual(loadPack(p).errors, []);
  const bad = [
    null,
    { ...fire, extra: 1 },
    JSON.parse(JSON.stringify(fire).replace('{', '{"__proto__":{},')),
    { ...fire, limits: [{ id: 'x', type: 'constructor', label: 'x' }] },
    { ...fire, limits: [{ id: 'x', type: 'date', label: 'x' }] },
    { ...fire, recipes: { toString: [] } },
    { ...fire, recipes: { restored: [{ id: 'x', kind: 'reading', label: 'x', unit: 'psi', min: '50', max: 80 }] } },
    { ...fire, roles: [{ role: 'r', min: -1 }] },
  ];
  for (const p of bad) assert.equal(loadPack(p).pack, null, JSON.stringify(p));
});
