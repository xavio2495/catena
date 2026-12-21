import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore, ConflictError } from '../../src/storage/documents.js';
import { loadRegister } from '../../src/register/loadRegister.js';
import { openAsBuilt } from '../../src/updates/asBuilt.js';
import { DEMO_REGISTER, DEMO_REV_D, demoRevE } from '../../src/demo/register.js';
import { sqliteSql } from './sqlite.js';

const fresh = () => createStore(sqliteSql());

test('a document is saved, read back and versioned', async () => {
  const store = fresh();
  assert.equal(await store.get('gap', 'g1'), null);
  assert.equal(await store.save('gap', 'g1', { a: 1 }, 0), 1);
  assert.equal(await store.save('gap', 'g1', { a: 2 }, 1), 2);
  assert.deepEqual(await store.get('gap', 'g1'), { version: 2, body: { a: 2 } });
});

test('a stale write and a second create are refused, and the stored value is kept', async () => {
  const store = fresh();
  await store.save('gap', 'g1', { a: 1 }, 0);
  await store.save('gap', 'g1', { a: 2 }, 1);
  await assert.rejects(store.save('gap', 'g1', { a: 3 }, 1), ConflictError);
  await assert.rejects(store.save('gap', 'g1', { a: 4 }, 0), ConflictError);
  await assert.rejects(store.save('gap', 'missing', { a: 5 }, 1), ConflictError);
  assert.deepEqual((await store.get('gap', 'g1')).body, { a: 2 });
});

test('a database error is not reported as a conflict', async () => {
  const broken = { prepare: (q) => ({ bindParams: () => ({ execute: async () => {
    if (q.startsWith('SELECT')) return { rows: [] };
    throw new Error('offline');
  } }) }) };
  await assert.rejects(createStore(broken).save('gap', 'g1', {}, 0), { name: 'StorageError' });
});

test('hostile text is stored as data', async () => {
  const store = fresh();
  const note = "'); DROP TABLE documents; --";
  await store.save('gap', 'g1', { note }, 0);
  assert.equal((await store.get('gap', 'g1')).body.note, note);
});

test('bad kinds, ids, versions, bodies and sizes are refused', async () => {
  const store = fresh();
  await assert.rejects(store.get('users', 'x'), TypeError);
  await assert.rejects(store.get('gap', "x' OR '1'='1"), TypeError);
  await assert.rejects(store.get('gap', { id: 1 }), TypeError);
  await assert.rejects(store.save('gap', 'x', {}, undefined), TypeError);
  await assert.rejects(store.save('gap', 'x', null, 0), TypeError);
  await assert.rejects(store.save('gap', 'x', { t: 'é'.repeat(400_000) }, 0), RangeError);
});

test('a list says when it was cut short', async () => {
  const store = fresh();
  for (let i = 0; i < 501; i++) await store.save('gap', `g${i}`, { i }, 0);
  const { items, truncated } = await store.list('gap');
  assert.equal(items.length, 500);
  assert.equal(truncated, true);
  assert.deepEqual(await store.list('asset'), { items: [], truncated: false });
});

test('Rev D supersedes Rev C, and Rev E closes the as-built item', async () => {
  const store = fresh();
  assert.equal((await loadRegister(store, DEMO_REGISTER, '2026-12-21')).loaded, 12);
  const d = await loadRegister(store, DEMO_REV_D, '2026-12-21');
  assert.deepEqual(d.superseded, [{ number: 'FP-201', revision: 'C', by: 'D' }]);
  const { item } = openAsBuilt(
    { drawing: { number: 'FP-201', revision: 'D' }, note: 'Two heads moved', changedDate: '2026-12-21', accountId: 'a1' }, 30);
  await store.save('update', 'u1', item, 0);
  const e = await loadRegister(store, demoRevE('2026-12-28'), '2026-12-28');
  assert.deepEqual(e.closed, [{ id: 'u1', title: 'As-built owed: FP-201', by: { revision: 'E', issuedDate: '2026-12-28' } }]);
  assert.deepEqual((await loadRegister(store, demoRevE('2026-12-28'), '2026-12-28')).closed, []);
});

test('a bad file changes nothing', async () => {
  const store = fresh();
  await loadRegister(store, DEMO_REGISTER, '2026-12-21');
  const before = await store.get('register', 'main');
  const result = await loadRegister(store, `${DEMO_REV_D}\nbroken`, '2026-12-21');
  assert.ok(result.errors.length);
  assert.deepEqual(await store.get('register', 'main'), before);
});
