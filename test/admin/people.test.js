import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Refused } from '../../src/admin/guards.js';
import { createPeople } from '../../src/admin/people.js';
import { loadDemoPeople } from '../../src/demo/people.js';
import { createStore } from '../../src/storage/documents.js';
import { sqliteSql } from '../storage/sqlite.js';
import { fire } from '../rules/fixtures.js';

const cert = (over) => ({ type: 'sprinkler-fitter', number: 'SF-1', issuer: 'Board', expires: '2027-12-31', ...over });
const person = (over) => ({ id: null, version: 0, name: 'Ana Ruiz', role: 'technician', certificates: [cert()], ...over });
const setup = () => {
  const store = createStore(sqliteSql(), () => 1);
  return { store, people: createPeople({ store, pack: fire }) };
};

test('a person is added, edited without losing the portal account, and removed', async () => {
  const { store, people } = setup();
  const added = await people.save(person(), 'admin');
  const [{ id }] = added.people;
  const { body, version } = await store.get('people', 'main');
  assert.equal(body.people[0].changedBy, 'admin');
  await store.save('people', 'main', { people: [{ ...body.people[0], accountId: 'acc-1' }] }, version);
  const edited = await people.save(person({ id, version: version + 1, name: 'Ana Ruiz Gil', certificates: [cert({ expires: '2028-01-31' })] }), 'admin');
  assert.equal(edited.people[0].certificates[0].expires, '2028-01-31');
  // The account link is kept in storage and not sent to the page.
  assert.equal((await store.get('people', 'main')).body.people[0].accountId, 'acc-1');
  assert.equal(edited.people[0].accountId, undefined);
  assert.deepEqual((await people.remove({ id, version: edited.version })).people, []);
  assert.equal(await loadDemoPeople(store), true);
});

test('every field is checked on the server', async () => {
  const { store, people } = setup();
  const bad = [
    { name: '' }, { name: 'x'.repeat(101) }, { name: 'a\nb' }, { name: 5 }, { role: 'boss' }, { role: undefined }, { id: 'P-NOBODY' },
    { certificates: 'none' }, { certificates: Array(21).fill(cert()) }, { certificates: [null] }, { certificates: [cert(), cert({ number: 'sf 1' })] },
    ...[{ type: 'other' }, { number: '' }, { number: '--' }, { number: 'x'.repeat(65) }, { issuer: ' ' }, { expires: '2027-02-30' }, { expires: undefined }]
      .map((over) => ({ certificates: [cert(over)] })),
  ];
  for (const over of bad) await assert.rejects(people.save(person(over), 'admin'), Refused, JSON.stringify(over));
  assert.equal(await store.get('people', 'main'), null);
});

test('a certificate number belongs to one person, and a stale page is refused', async () => {
  const { people } = setup();
  const { version } = await people.save(person(), 'admin');
  await assert.rejects(people.save(person({ version, name: 'Bo Lind', certificates: [cert({ number: 'sf1' })] }), 'admin'), /already recorded for another person/);
  await assert.rejects(people.save(person({ name: 'Bo Lind', certificates: [] }), 'admin'), { name: 'ConflictError' });
  await assert.rejects(people.remove({ id: 'x', version: 0 }), { name: 'ConflictError' });
});

test('someone named on an open pack or field record cannot be removed until it is accepted', async () => {
  const { store, people } = setup();
  const { people: [{ id }], version } = await people.save(person(), 'admin');
  await store.save('pack', '1', { issueKey: 'WO-1', details: { people: [id] } }, 0);
  await assert.rejects(people.remove({ id, version }), /open work: WO-1\./);
  await store.save('evidence', 'WO-1', { status: 'accepted', people: [] }, 0);
  // Taken off the pack after the record was opened: the record still names them.
  await store.save('evidence', 'WO-2', { status: 'open', people: [{ id: 'acc-old', personId: id }] }, 0);
  await assert.rejects(people.remove({ id, version }), /open work: WO-2\./);
  await store.save('evidence', 'WO-2', { status: 'accepted', people: [] }, 1);
  assert.deepEqual((await people.remove({ id, version })).people, []);
});

test('a work order that moved project is matched to its record under the old key', async () => {
  for (const saved of [{ issueId: '7' }, {}]) {
    const { store, people } = setup();
    const { people: [{ id }], version } = await people.save(person(), 'admin');
    await store.save('pack', '7', { issueKey: 'NEW-3', formerKeys: ['OLD-1'], details: { people: [id] } }, 0);
    await store.save('evidence', 'OLD-1', { ...saved, status: 'open', people: [{ id: 'acc', personId: id }] }, 0);
    // Named once, by the key the work order has now.
    await assert.rejects(people.remove({ id, version }), /open work: NEW-3\./);
    await store.save('evidence', 'OLD-1', { ...saved, status: 'accepted', people: [{ id: 'acc', personId: id }] }, 1);
    assert.deepEqual((await people.remove({ id, version })).people, []);
  }
});

test('an accepted record of another work order that had the same key does not free anyone', async () => {
  const { store, people } = setup();
  const { people: [{ id }], version } = await people.save(person(), 'admin');
  await store.save('pack', '8', { issueKey: 'WO-1', details: { people: [id] } }, 0);
  await store.save('evidence', 'WO-1', { issueId: '7', status: 'accepted', people: [] }, 0);
  await assert.rejects(people.remove({ id, version }), /open work: WO-1\./);
});
