import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore, ConflictError } from '../../src/storage/documents.js';
import { loadRegister } from '../../src/register/loadRegister.js';
import { openAsBuilt } from '../../src/updates/asBuilt.js';
import { DEMO_REGISTER, DEMO_REV_D, demoRevE } from '../../src/demo/register.js';
import { remember } from '../../src/storage/remember.js';
import { sqliteSql } from './sqlite.js';

const fresh = () => createStore(sqliteSql(), () => 1);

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

const fill = async (store, n) => {
  for (let i = 0; i < n; i++) await store.save('gap', `g${String(i).padStart(5, '0')}`, { i }, 0);
};

test('a list reads every page, in order and once each', async () => {
  for (const n of [0, 99, 100, 101, 200, 501]) {
    const store = fresh();
    await fill(store, n);
    const { items, truncated } = await store.list('gap');
    assert.deepEqual(items.map((r) => r.body.i), [...Array(n).keys()]);
    assert.equal(truncated, false);
  }
});

test('a list above the ceiling says it was cut short', async () => {
  const store = fresh();
  await fill(store, 5000);
  assert.equal((await store.list('gap')).truncated, false);
  await store.save('gap', 'h', {}, 0);
  const { items, truncated } = await store.list('gap');
  assert.equal(items.length, 5000);
  assert.equal(truncated, true);
});

test('a list of very large rows is cut short before it fills the memory', async () => {
  const store = fresh();
  for (let i = 0; i < 50; i++) await store.save('gap', `g${i}`, { t: 'x'.repeat(690_000) }, 0);
  assert.equal((await store.list('gap')).truncated, true);
});

// Runs change(store, page) right after each page of a list has been read.
function changing(change) {
  const sql = sqliteSql();
  const store = createStore(sql, () => 1);
  let page = 0;
  const watched = createStore({ prepare: (query) => ({ bindParams: (...params) => ({ execute: async () => {
    const result = await sql.prepare(query).bindParams(...params).execute();
    if (query.includes('id > ?')) await change(store, page += 1);
    return result;
  } }) }) });
  return { store, watched };
}

test('a gap opened behind the page being read, while another closes, is not missed', async () => {
  const { store, watched } = changing(async (s, page) => {
    if (page !== 1) return;
    await s.save('gap', 'a-new', { open: true }, 0);
    await s.save('gap', 'g00300', { open: false }, 1);
  });
  await fill(store, 301);
  const { items, truncated } = await watched.list('gap');
  assert.equal(truncated, false);
  assert.ok(items.some((r) => r.id === 'a-new' && r.body.open));
});

test('a row changed after its page was read is read again', async () => {
  const { store, watched } = changing(async (s, page) => { if (page === 1) await s.save('gap', 'g00000', { late: true }, 1); });
  await fill(store, 201);
  assert.equal((await watched.list('gap')).items[0].body.late, true);
});

test('a row removed and another added between pages is noticed, although the count is the same', async () => {
  const { store, watched } = changing(async (s, page) => {
    if (page !== 1) return;
    await s.remove('gap', 'g00000', 1);
    await s.save('gap', 'a-new', {}, 0);
  });
  await fill(store, 201);
  const { items, truncated } = await watched.list('gap');
  assert.deepEqual([items.length, items[0].id, items[1].id, truncated], [201, 'a-new', 'g00001', false]);
});

test('a list that keeps changing is reported as cut short, never as complete', async () => {
  const { store, watched } = changing(async (s, page) => { await s.save('gap', `a${page}`, {}, 0); });
  await fill(store, 201);
  assert.equal((await watched.list('gap')).truncated, true);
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

test('as-built items that cannot be read stop the load before the register changes', async () => {
  const store = fresh();
  await loadRegister(store, DEMO_REGISTER, '2026-12-21');
  const before = await store.get('register', 'main');
  const cut = { ...store, list: async () => ({ items: [], truncated: true }) };
  await assert.rejects(loadRegister(cut, DEMO_REV_D, '2026-12-21'), /Too many/);
  assert.deepEqual(await store.get('register', 'main'), before);
});

test('a register too large to store is refused with the limit, and the stored one is kept', async () => {
  const store = fresh();
  await loadRegister(store, DEMO_REGISTER, '2026-12-21');
  const before = await store.get('register', 'main');
  const title = 'Sprinkler plan '.repeat(10).trim();
  const rows = Array.from({ length: 3000 }, (_, i) => `BIG-${i},${title},A,issued,2025-01-01,https://drawings.test/${i},CV-3`);
  const result = await loadRegister(store, ['number,title,revision,status,issued date,url,asset keys', ...rows].join('\n'), '2026-12-21');
  assert.match(result.errors[0], /3012 revisions.*700 KB, about 3,000 revisions/);
  assert.equal(result.loaded, 0);
  assert.deepEqual(await store.get('register', 'main'), before);
});

test('only the version that was read is removed', async () => {
  const store = fresh();
  await store.save('gap', 'g1', { a: 1 }, 0);
  await store.save('gap', 'g1', { a: 2 }, 1);
  await assert.rejects(store.remove('gap', 'g1', 1), ConflictError);
  assert.equal((await store.get('gap', 'g1')).body.a, 2);
  await assert.rejects(store.remove('gap', 'g1', undefined), TypeError);
  await store.remove('gap', 'g1', 2);
  assert.equal(await store.get('gap', 'g1'), null);
  await assert.rejects(store.remove('gap', 'g1', 2), ConflictError);
});

test('a held record cannot be saved over, and can be released or removed', async () => {
  const store = fresh();
  await store.save('gap', 'g1', { a: 1 }, 0);
  const held = await store.hold('gap', 'g1', 1);
  await assert.rejects(store.save('gap', 'g1', { a: 2 }, 1), ConflictError);
  await assert.rejects(store.save('gap', 'g1', { a: 2 }, (await store.get('gap', 'g1')).version), /being cleared/);
  await assert.rejects(store.hold('gap', 'g1', 1), ConflictError);
  assert.equal(await store.hold('gap', 'g1', held), 1);
  assert.equal(await store.save('gap', 'g1', { a: 2 }, 1), 2);
  await store.remove('gap', 'g1', await store.hold('gap', 'g1', 2));
  assert.equal(await store.get('gap', 'g1'), null);
});

test('a new record never has the version of a removed one', async () => {
  const store = createStore(sqliteSql());
  const version = await store.save('gap', 'g1', {}, 0);
  assert.ok(version > 1_700_000_000 && version < 2 ** 31);
});

test('several rows are read in one query, and one request reads each row once and sees its own saves', async () => {
  const sql = sqliteSql();
  const store = createStore(sql);
  for (const id of ['a', 'b', 'c']) await store.save('gap', id, { n: id }, 0);
  const many = await store.getMany('gap', ['a', 'c', 'x', 'a']);
  assert.deepEqual([...many.keys()].sort(), ['a', 'c']);
  assert.deepEqual(await store.getMany('gap', []), new Map());
  await assert.rejects(store.getMany('gap', ['a', "x' OR 1=1"]), TypeError);

  const reads = [];
  const counted = { ...store };
  for (const name of ['get', 'getMany', 'list']) counted[name] = (...args) => { reads.push(name); return store[name](...args); };
  const mine = remember(counted);
  await Promise.all([mine.get('gap', 'a'), mine.get('gap', 'a')]);
  assert.equal((await mine.getMany('gap', ['a', 'b', 'x'])).get('x'), null);
  await mine.get('gap', 'b');
  assert.deepEqual(reads, ['get', 'getMany']);

  const { items } = await mine.list('gap');
  const a = items.find((r) => r.id === 'a');
  const version = await mine.save('gap', 'a', { n: 'changed' }, a.version);
  await mine.save('gap', 'aa', { n: 'new' }, 0);
  assert.deepEqual((await mine.list('gap')).items.map((r) => r.body.n), ['changed', 'new', 'b', 'c']);
  assert.deepEqual(await mine.get('gap', 'a'), { version, body: { n: 'changed' } });
  assert.equal(await mine.get('gap', 'zz'), null);
  assert.deepEqual(reads, ['get', 'getMany', 'list'], 'a full list answers for its rows');

  // Somebody else saves: an old read never overwrites it, and the next read is fresh.
  await store.save('gap', 'a', { n: 'theirs' }, version);
  await assert.rejects(mine.save('gap', 'a', { n: 'mine' }, version), ConflictError);
  assert.equal((await mine.get('gap', 'a')).body.n, 'theirs');
});
