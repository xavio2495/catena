import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createAdmin } from '../../src/admin/handlers.js';
import { findAsset } from '../../src/assets/index.js';
import { createClear, createClearJob } from '../../src/demo/clear.js';
import { createConnector } from '../../src/graph/connector.js';
import { DEMO_REGISTER } from '../../src/demo/register.js';
import { parseRegister } from '../../src/register/register.js';
import { createStore } from '../../src/storage/documents.js';
import { sqliteSql } from '../storage/sqlite.js';
import { memoryKvs } from '../graph/kvs.js';

console.error = () => {};
const OWN = 'number,title,revision,status,issued date,url,asset keys\n';
let s;

beforeEach(async () => {
  const store = createStore(sqliteSql());
  const data = new Map();
  const kvs = memoryKvs(data);
  const objects = new Map();
  const files = new Set();
  const fail = { graph: false, files: false };
  const graph = {
    setObjects: async (r) => { r.objects.forEach((o) => objects.set(o.id, o.displayName)); return { success: true }; },
    deleteObjectsByExternalId: async ({ objectType, externalIds, connectionId }) => {
      assert.deepEqual([objectType, connectionId], ['atlassian:design', 'c1']);
      if (fail.graph) return { success: false, error: 'no' };
      externalIds.forEach((id) => objects.delete(id));
      return { success: true };
    },
  };
  const hook = {};
  const fos = { delete: async (key) => { const during = hook.file; hook.file = null; await during?.(); if (fail.files) throw new Error('no'); files.delete(key); } };
  const connector = createConnector({ kvs, store, graph, register: async () => (await store.get('register', 'main'))?.body.drawings ?? [] });
  const admin = createAdmin({
    readStillOn: async () => null,
    store, connector, demoMode: true, siteUrl: async () => 'https://site.test',
    clearJob: { status: async () => ({ state: 'none' }) },
  });
  let resets = 0;
  const { clear: run, preview } = createClear({ store, connector, fos, kvs, resetClock: async () => { resets += 1; } });
  // As the page does it: look, confirm, clear.
  const clear = async (confirmed) => run(confirmed ?? await preview());
  s = { store, kvs, data, objects, files, fail, connector, admin, clear, preview, hook, resets: () => resets };
  await connector.onConnectionChange({ action: 'CREATED', connectionId: 'c1' });
});

async function workOrder(id, key, assetKey, people = ['P-SAM']) {
  const { store, kvs, files } = s;
  await store.save('pack', id, { issueKey: key, details: { assetKey, people }, overrides: [] }, 0);
  await store.save('gap', `GAP-${key}`, { issueId: id, workOrderKey: key, assetKey, status: 'open' }, 0);
  await store.save('update', `AB-${key}`, { issueId: id, workOrderKey: key, assetKey, status: 'open' }, 0);
  const [used, unused] = [`evidence/${key}/a`, `evidence/${key}/b`];
  files.add(used).add(unused);
  await store.save('evidence', key, {
    recordId: key, issueId: id, assetKey, people: people.map((p) => ({ id: `acc-${p}`, personId: p })), tag: { nonce: 'N' },
    files: [used, unused], claims: { photo: { itemId: 'photo', objectKey: used } },
  }, 0);
  await kvs.set(`draft:${key}:acc-${people[0]}`, { photo: {} });
}
const ids = async (kind) => (await s.store.list(kind)).items.map((r) => r.id);
const register = async () => (await s.store.get('register', 'main')).body.drawings;

test('clears everything the demo made, in the graph too, and the demo can be loaded again', async () => {
  await s.admin.loadDemo();
  await s.admin.issueDemo({ revision: 'D' });
  await s.connector.link((await register()).filter((d) => d.assetKeys.includes('CV-3')), 'WO-31');
  await workOrder('10', 'WO-31', 'CV-3');
  assert.equal(s.objects.size, 13);

  const result = await s.clear();
  assert.deepEqual([result.ok, result.left, result.notes], [true, [], []]);
  assert.deepEqual(result.removed, { drawings: 13, assets: 10, people: 2, pack: 1, gap: 1, update: 1, evidence: 1, files: 2, unlisted: 0 });
  for (const kind of ['asset', 'pack', 'gap', 'update', 'evidence']) assert.deepEqual(await ids(kind), [], kind);
  assert.deepEqual([await register(), s.objects.size, s.files.size, s.resets()], [[], 0, 0, 1]);
  assert.deepEqual([...s.data.keys(), ...await ids('link')], ['graph:connection']);
  assert.equal((await s.connector.status()).count, 0);

  assert.equal((await s.clear()).ok, true, 'a second run finds nothing and does not fail');
  assert.equal((await s.admin.loadDemo()).published.count, 12);
  assert.equal((await findAsset(s.store, 'CV-3')).state, 'found');
  assert.equal((await s.store.get('people', 'main')).body.people.length, 2);
});

test('the site keeps its own drawings, people, records and files, and hears why', async () => {
  await s.admin.loadDemo();
  await s.admin.upload(`${OWN}A-1,Own plan,A,issued,2025-01-01,https://own.test/a1,CV-9;CV-4`);
  const people = await s.store.get('people', 'main');
  const own = { id: 'P-OWN', name: 'Own Person', role: 'technician', certificates: [] };
  // Lee was edited on the site, so that record is no longer demo data.
  const edited = people.body.people.map((p) => (p.id === 'P-LEE' ? { ...p, role: 'technician' } : p));
  await s.store.save('people', 'main', { people: [...edited, own] }, people.version);
  await workOrder('10', 'WO-31', 'CV-3');
  await workOrder('11', 'WO-32', 'CV-9', ['P-SAM']); // own asset, demo person
  await workOrder('12', 'WO-33', 'CV-4', ['P-OWN']); // demo asset that an own drawing lists
  // A pack that moved to a demo asset but still has a gap on a real one.
  await workOrder('13', 'WO-34', 'CV-9', ['P-OWN']);
  const moved = await s.store.get('pack', '13');
  await s.store.save('pack', '13', { ...moved.body, details: { assetKey: 'CV-1', people: ['P-OWN'] } }, moved.version);

  const before = await s.store.get('evidence', 'WO-32');
  const result = await s.clear();
  assert.equal(result.ok, true);
  assert.deepEqual((await register()).map((d) => d.number), ['A-1']);
  assert.deepEqual([...s.objects.values()].map((n) => n.split(' ')[0]), ['A-1']);
  assert.deepEqual(await ids('pack'), ['11', '12', '13']);
  assert.deepEqual(await ids('evidence'), ['WO-32', 'WO-33', 'WO-34']);
  assert.deepEqual(await s.store.get('evidence', 'WO-32'), before);
  assert.equal(s.files.size, 6);
  assert.deepEqual((await s.store.get('people', 'main')).body.people.map((p) => p.id), ['P-SAM', 'P-LEE', 'P-OWN']);
  assert.equal((await findAsset(s.store, 'CV-4')).state, 'found');
  const notes = result.notes.join('\n');
  assert.match(notes, /WO-32, WO-33, WO-34/);
  assert.match(notes, /list them: CV-4/);
  assert.match(notes, /name them: Sam Okafor/);
  assert.match(notes, /changed them after the demo was loaded: Lee Martin/);
  await assert.rejects(s.admin.loadDemo(), /not demo data/);
});

test('a demo drawing the register no longer holds leaves the graph, an own one with the same number stays', async () => {
  const { drawings } = parseRegister(DEMO_REGISTER, '2026-12-21');
  await s.connector.publish(drawings.filter((d) => ['FP-105', 'FP-201', 'FP-202'].includes(d.number)));
  await s.admin.upload(`${OWN}FP-202,Own plan,B,issued,2025-01-01,https://own.test/a1,XX-1`);
  assert.equal(s.objects.size, 3);
  assert.equal((await s.clear()).ok, true);
  assert.deepEqual([...s.objects.values()], ['FP-202 Rev B [issued] Own plan']);
});

test('an own drawing that a demo revision had replaced is reported', async () => {
  await s.admin.loadDemo();
  await s.admin.upload(`${OWN}FP-202,Own plan,A,issued,2024-01-01,https://own.test/a1,XX-1`);
  assert.match((await s.clear()).notes.join(), /replaced your own drawing: FP-202/);
});

test('a refused graph delete clears nothing and says so; the next run finishes', async () => {
  await s.admin.loadDemo();
  await workOrder('10', 'WO-31', 'CV-3');
  s.fail.graph = true;
  const refused = await s.clear();
  assert.equal(refused.ok, false);
  assert.match(refused.left[0], /graph did not remove.*Nothing was cleared/);
  assert.deepEqual([(await register()).length, await ids('pack'), s.resets()], [12, ['10'], 0]);
  s.fail.graph = false;
  assert.equal((await s.clear()).ok, true);
  assert.equal(s.objects.size, 0);
});

test('a file that cannot be deleted keeps its record, and the next run finishes', async () => {
  await s.admin.loadDemo();
  await workOrder('10', 'WO-31', 'CV-3');
  s.fail.files = true;
  const half = await s.clear();
  assert.equal(half.ok, false);
  assert.match(half.left.join(), /still there: WO-31/);
  assert.deepEqual([await ids('evidence'), (await ids('asset')).length], [['WO-31'], 10]);
  s.fail.files = false;
  assert.equal((await s.clear()).ok, true);
  assert.deepEqual([await ids('evidence'), await ids('asset'), s.files.size], [[], [], 0]);
});

test('a work order changed after it was read is left whole, files too', async () => {
  for (const [kind, id] of [['pack', '10'], ['evidence', 'WO-31']]) {
    await s.admin.loadDemo();
    await workOrder('09', 'WO-30', 'CV-2');
    await workOrder('10', 'WO-31', 'CV-3');
    // While the files of WO-30 go, somebody changes WO-31.
    s.hook.file = async () => {
      const { body, version } = await s.store.get(kind, id);
      await s.store.save(kind, id, kind === 'pack' ? { ...body, details: { assetKey: 'REAL-9', people: [] } } : { ...body, status: 'submitted' }, version);
    };
    const result = await s.clear();
    assert.deepEqual([result.ok, await ids('gap'), await ids('evidence'), s.files.size], [kind === 'pack', ['GAP-WO-31'], ['WO-31'], 2], kind);
    assert.match([...result.notes, ...result.left].join(), /WO-31/);
    for (const row of (await s.store.list('pack')).items) assert.ok(row.version > 0, 'nothing stays held');
    const pack = await s.store.get('pack', '10');
    await s.store.save('pack', '10', { ...pack.body, details: { assetKey: 'CV-3', people: [] } }, pack.version);
    await s.clear();
    if ((await ids('pack')).length) { await s.admin.loadDemo(); await s.clear(); }
    assert.deepEqual([await ids('pack'), s.files.size], [[], 0]);
  }
});

test('nobody can add a file or send while a work order is being removed', async () => {
  await s.admin.loadDemo();
  await workOrder('10', 'WO-31', 'CV-3');
  let refused;
  s.hook.file = async () => {
    const { body, version } = await s.store.get('evidence', 'WO-31');
    refused = await s.store.save('evidence', 'WO-31', body, version).catch((error) => error.message);
  };
  assert.equal((await s.clear()).ok, true);
  assert.match(refused, /being cleared/);
});

test('drawings a panel writes again during the run still leave the graph', async () => {
  await s.admin.loadDemo();
  const drawings = await register();
  const connector = { ...s.connector, remove: async (list) => {
    const result = await s.connector.remove(list);
    if (!connector.late) { connector.late = true; await s.connector.link(drawings, 'WO-31'); }
    return result;
  } };
  const { clear } = createClear({ ...s, fos: {}, connector, resetClock: async () => {} });
  assert.equal((await clear([])).ok, true);
  assert.deepEqual([s.objects.size, [...s.data.keys(), ...await ids('link')]], [0, ['graph:connection']]);
});

test('a work order that was not on the confirmed list stays, and is named', async () => {
  await s.admin.loadDemo();
  await workOrder('10', 'WO-31', 'CV-3');
  await workOrder('11', 'WO-32', 'CV-2');
  const result = await s.clear(['WO-31']);
  assert.equal(result.ok, false);
  assert.match(result.left.join(), /still there: WO-32.*not on the list/);
  assert.deepEqual([await ids('pack'), await ids('evidence')], [['11'], ['WO-32']]);
  // WO-32 names Sam, so nobody goes until it does.
  assert.deepEqual([(await s.store.get('people', 'main')).body.people.length, result.removed.people], [2, 0]);
  assert.equal((await s.clear()).removed.people, 2);
});

test('an asset an older version wrote differently is still demo data', async () => {
  await s.admin.loadDemo();
  const row = (await s.store.list('asset')).items.find((r) => r.body.key === 'CV-3');
  await s.store.save('asset', row.id, { ...row.body, name: 'Older wording' }, row.version);
  await workOrder('10', 'WO-31', 'CV-3');
  assert.deepEqual(await s.preview(), ['WO-31']);
  assert.equal((await s.clear()).ok, true);
  assert.deepEqual([await ids('pack'), await ids('asset')], [[], []]);
});

test('files that an old record cannot name are reported', async () => {
  await s.admin.loadDemo();
  await workOrder('10', 'WO-31', 'CV-3');
  const { body, version } = await s.store.get('evidence', 'WO-31');
  await s.store.save('evidence', 'WO-31', { ...body, filesUnlisted: true }, version);
  assert.match((await s.clear()).notes.join(), /earlier version/);
});

test('a list that was cut short clears nothing', async () => {
  await s.admin.loadDemo();
  const { clear } = createClear({ ...s, fos: {}, store: { ...s.store, list: async () => ({ items: [], truncated: true }) } });
  await assert.rejects(clear([]), /cut short/);
  assert.equal(s.objects.size, 12);
});

test('the job runs once at a time and stores how it ended', async () => {
  let time = 1000;
  let runs = 0;
  let clear = async (orders) => ({ ok: assert.deepEqual(orders, ['WO-31']) ?? true, removed: {}, notes: [], left: [], run: runs += 1 });
  const pushed = [];
  const queue = { push: async (e) => void pushed.push(e) };
  const job = createClearJob({ kvs: s.kvs, queue, clear: (orders) => clear(orders), now: () => time });
  assert.equal((await job.status()).state, 'none');
  await job.start(['WO-31']);
  await job.start(['WO-99']);
  assert.equal(pushed.length, 1);
  await job.run({ body: { startedAt: 5 } });
  assert.equal(runs, 0, 'an event from another start is ignored');
  await job.run(pushed[0]);
  await job.run(pushed[0]);
  assert.deepEqual([runs, (await job.status()).state], [1, 'done']);

  clear = async () => { throw new Error('secret'); };
  await job.start();
  await job.run(pushed[1]);
  const failed = await job.status();
  assert.deepEqual([failed.state, /secret/.test(JSON.stringify(failed))], ['failed', false]);

  await job.start();
  time += 17 * 60_000;
  assert.equal((await job.status()).state, 'failed', 'a run that died does not block the next one');
  queue.push = async () => { throw new Error('down'); };
  assert.match((await job.start()).error, /could not be started/);
});
