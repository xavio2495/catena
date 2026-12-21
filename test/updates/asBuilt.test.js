import test from 'node:test';
import assert from 'node:assert/strict';
import { openAsBuilt, closeAsBuilt } from '../../src/updates/asBuilt.js';
import { applyRegister, parseRegister } from '../../src/register/register.js';
import { DEMO_REGISTER, DEMO_REV_D, demoRevE } from '../../src/demo/register.js';

const drawing = { number: 'FP-201', revision: 'D' };
const change = { drawing, note: 'Two heads moved', changedDate: '2026-12-21', accountId: 'a1' };
const { item } = openAsBuilt(change, 30);
const registerWith = (...files) =>
  files.reduce((stored, f) => applyRegister(stored, parseRegister(f, '2027-01-31').drawings).drawings, []);

test('a field change opens an as-built item due in 30 days', () => {
  assert.equal(item.title, 'As-built owed: FP-201');
  assert.equal(item.dueDate, '2027-01-20');
  assert.equal(item.status, 'open');
});

test('Rev E issued after the change closes the item and is cited', () => {
  const [closed] = closeAsBuilt([item], registerWith(DEMO_REGISTER, DEMO_REV_D, demoRevE('2027-01-05')));
  assert.equal(closed.status, 'closed');
  assert.deepEqual(closed.closedBy, { revision: 'E', issuedDate: '2027-01-05' });
  assert.equal(item.status, 'open');
});

const issued = { number: 'FP-201', revision: 'E', status: 'issued', issuedDate: '2027-01-05' };
const staysOpen = {
  'only the revision that was changed': [registerWith(DEMO_REGISTER, DEMO_REV_D)],
  'issued on the day of the change': [[{ ...issued, issuedDate: '2026-12-21' }]],
  'superseded revision': [[{ ...issued, status: 'superseded' }]],
  'another drawing': [[{ ...issued, number: 'FP-202' }]],
  'same revision with a new date': [[{ ...issued, revision: 'd' }]],
  'unreadable issue date': [[{ ...issued, issuedDate: 'soon' }]],
  'empty register': [[]],
};
for (const [name, [drawings]] of Object.entries(staysOpen)) {
  test(`stays open: ${name}`, () => assert.equal(closeAsBuilt([item], drawings)[0].status, 'open'));
}

const refused = {
  'no drawing': [{ ...change, drawing: undefined }, 30],
  'blank note': [{ ...change, note: '  ' }, 30],
  'long note': [{ ...change, note: 'x'.repeat(1001) }, 30],
  'bad date': [{ ...change, changedDate: '2026-02-30' }, 30],
  'no person': [{ ...change, accountId: '' }, 30],
  'no due period': [change, undefined],
  'negative due period': [change, -1],
};
for (const [name, args] of Object.entries(refused)) {
  test(`refuses: ${name}`, () => {
    const result = openAsBuilt(...args);
    assert.ok(result.error);
    assert.equal(result.item, undefined);
  });
}
