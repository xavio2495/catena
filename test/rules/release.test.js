import { test } from 'node:test';
import assert from 'node:assert/strict';
import { releaseCheck } from '../../src/rules/release.js';
import { NOW, cert, fire, snapshot } from './fixtures.js';

const sam = (s) => s.people.items[0];
const proc = (s, p) => { s.procedure.items = [{ name: 'Proc', ...p }]; };
const gap = (s, g) => { s.gaps = { state: 'found', items: [{ id: 'GAP-1', type: 'impairment', assetKey: 'CV-3', workOrderKey: 'WO-12', status: 'open', ...g }] }; };
const override = (s, o) => {
  s.drawings.items[0].revision = 'C';
  s.override = { by: 'ana', at: NOW, reason: 'Insurer agreed', isAdmin: true, covers: ['drawings:FP-201'], ...o };
};
const window = (s, start, end) => { s.workOrder.window = { start, end }; };
const expiry = (s, date) => { sam(s).certificates = [cert('sprinkler-fitter', 'SF-1', date)]; };

// [name, change, verdict, text expected in a block or warning, now]
const cases = [
  ['all current', () => {}, 'pass'],
  ['superseded drawing', (s) => { s.drawings.items[0].revision = 'C'; }, 'blocked', 'FP-201 Rev C superseded by Rev D'],
  ['two drawings, one superseded', (s) => { s.drawings.items[1].currentRevision = 'C'; }, 'blocked', 'FP-202 Rev B superseded by Rev C'],
  ['drawing with no issued revision', (s) => { delete s.drawings.items[0].currentRevision; }, 'blocked', 'no current issued'],
  ['procedure revision behind', (s) => proc(s, { linkedVersion: '3', currentVersion: '4' }), 'blocked', 'not the current version 4'],
  ['modified date, unchanged', (s) => proc(s, { linkedModified: NOW, currentModified: NOW }), 'pass', 'only a modified date'],
  ['modified date, changed', (s) => proc(s, { linkedModified: '2026-12-01T00:00:00Z', currentModified: NOW }), 'pass', 'after it was linked'],
  ['procedure with no version or date', (s) => proc(s, {}), 'blocked', 'neither'],
  ['expired certificate', (s) => expiry(s, '2026-12-21'), 'blocked', 'Sam: certificate SF-1 expires 2026-12-21'],
  ['expires on the window day', (s) => expiry(s, '2026-12-22'), 'pass'],
  ['window ends next day in Auckland', (s) => { expiry(s, '2026-12-22'); s.timeZone = 'Pacific/Auckland'; }, 'blocked', 'expires 2026-12-22'],
  ['window ends 23:30 local, UTC next day', (s) => { expiry(s, '2026-12-22'); s.timeZone = 'America/New_York'; window(s, '2026-12-22T20:00:00Z', '2026-12-23T04:30:00Z'); }, 'pass'],
  ['not yet valid', (s) => { sam(s).certificates[0].validFrom = '2026-12-23'; }, 'blocked', 'not yet valid'],
  ['renewed certificate beside an expired one', (s) => { sam(s).certificates.push(cert('sprinkler-fitter', 'SF-0', '2020-01-01')); }, 'pass'],
  ['wrong certificate type', (s) => { sam(s).certificates[0].type = 'first-aid'; }, 'blocked', 'no sprinkler fitter certificate'],
  ['certificate used by another person', (s) => { s.certificateRegister = [{ number: 'sf 1', personId: 'joe' }]; }, 'blocked', 'already used for another person'],
  ['same person in the register', (s) => { s.certificateRegister = [{ number: 'SF-1', personId: 'sam' }]; }, 'pass'],
  ['register missing', (s) => { delete s.certificateRegister; }, 'blocked', 'register is missing'],
  ['role not filled', (s) => { s.people.items.pop(); }, 'blocked', 'fire watch(s) and 0'],
  ['approver is requester', (s) => { s.workOrder.approval.by = 'sam'; }, 'blocked', 'other than the requester'],
  ['not approved', (s) => { s.workOrder.approval = null; }, 'blocked', 'not been approved'],
  ['simulated approver in demo mode', (s) => { s.demoMode = true; s.workOrder.approval = { by: 'sim', simulated: true }; }, 'pass', 'simulated'],
  ['simulated approver outside demo mode', (s) => { s.workOrder.approval = { by: 'sim', simulated: true }; }, 'blocked', 'other than the requester'],
  ['conflicting open gap', (s) => gap(s), 'blocked', 'open impairment (GAP-1) on CV-3'],
  ['gap on another asset', (s) => gap(s, { assetKey: 'CV-4' }), 'pass'],
  ['closed gap', (s) => gap(s, { status: 'closed' }), 'pass'],
  ['non-conflicting gap type', (s) => gap(s, { type: 'temporary-change' }), 'pass'],
  ['own gap', (s) => gap(s, { workOrderKey: 'WO-31' }), 'pass'],
  ['drawings not connected', (s) => { s.drawings = { state: 'not-connected' }; }, 'blocked', 'drawings source is not connected'],
  ['gap source absent', (s) => { delete s.gaps; }, 'blocked', 'gaps source is not connected'],
  ['procedure none found', (s) => { s.procedure = { state: 'none' }; }, 'blocked', '0 were found'],
  ['stale source', (s) => { s.drawings.state = 'stale'; }, 'blocked', 'drawings source is stale'],
  ['stale snapshot', (s) => { s.takenAt = '2026-12-20T08:00:00Z'; }, 'blocked', 'out of date'],
  ['demo clock jumps forward', () => {}, 'blocked', 'out of date', '2026-12-24T09:00:00Z'],
  ['demo clock jumps back', () => {}, 'blocked', 'out of date', '2026-12-21T09:00:00Z'],
  ['work order changed after snapshot', (s) => { s.workOrder.updatedAt = NOW; }, 'blocked', 'changed after'],
  ['window already ended', (s) => { s.takenAt = '2026-12-22T17:00:00Z'; }, 'blocked', 'already ended', '2026-12-22T17:00:00Z'],
  ['window time without offset', (s) => window(s, '2026-12-22T10:00', '2026-12-22T16:00'), 'blocked', 'not valid'],
  ['no time zone', (s) => { delete s.timeZone; }, 'blocked', 'time zone'],
  ['admin override with reason', (s) => override(s), 'overridden'],
  ['override without admin role', (s) => override(s, { isAdmin: false }), 'blocked', 'needs an admin role'],
  ['override without reason', (s) => override(s, { reason: '  ' }), 'blocked', 'needs a person, a time and a reason'],
  ['override then a new problem', (s) => { override(s); gap(s); }, 'blocked', 'does not cover'],
];

for (const [name, change, verdict, text, now = NOW] of cases) {
  test(`release: ${name}`, () => {
    const s = snapshot();
    change(s);
    const r = releaseCheck(s, fire, now);
    const texts = [...r.blocks, ...r.warnings].map((x) => x.text);
    assert.equal(r.verdict, verdict, texts.join(' | '));
    assert.equal(r.ok, verdict !== 'blocked');
    if (text) assert.ok(texts.some((x) => x.includes(text)), texts.join(' | '));
    assert.deepEqual(releaseCheck(structuredClone(s), fire, now), r);
  });
}

test('release: no snapshot blocks', () => {
  assert.equal(releaseCheck(null, fire, NOW).verdict, 'blocked');
  assert.equal(releaseCheck(snapshot(), fire, undefined).verdict, 'blocked');
});

test('release: every source reports its state', () => {
  assert.deepEqual(releaseCheck(snapshot(), fire, NOW).sources.map((s) => s.state), ['found', 'found', 'found', 'none']);
});

test('times inside a text are shown on the site clock with the zone named', async () => {
  const { siteTimes } = await import('../../src/rules/time.js');
  assert.equal(siteTimes('Taken 2026-12-21T20:28:52.134Z, loaded 2026-12-21.', 'Asia/Kolkata'),
    'Taken 2026-12-22 01:58 (Asia/Kolkata), loaded 2026-12-21.');
  assert.equal(siteTimes('2026-07-01T12:00:00Z', 'Europe/London'), '2026-07-01 13:00 (Europe/London)');
  assert.equal(siteTimes('2026-12-21T20:28:00Z', undefined), '2026-12-21 20:28 (UTC)');
});
