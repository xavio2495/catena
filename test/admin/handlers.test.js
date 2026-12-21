import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Refused } from '../../src/admin/guards.js';
import { createAdmin } from '../../src/admin/handlers.js';
import { findAsset } from '../../src/assets/index.js';
import { DEMO_REV_D } from '../../src/demo/register.js';
import { createConnector } from '../../src/graph/connector.js';
import { pdf } from '../register/pdf.js';

function setup({ writeOk = true, editable = true, noTable = false, clearing = false, clearedMeanwhile = false, demoMode = false, now, procedure = { state: 'found' }, siteUrl = async () => 'https://site.test' } = {}) {
  const docs = new Map();
  const store = {
    get: async (kind, id) => {
      if (noTable) throw new Error('no table');
      return docs.get(`${kind}/${id}`) ?? null;
    },
    save: async (kind, id, body, version) => void docs.set(`${kind}/${id}`, { body, version: version + 1 }),
    list: async () => ({ items: [], truncated: false }),
  };
  const kvsData = new Map();
  const kvs = {
    get: async (k) => kvsData.get(k),
    set: async (k, v) => void kvsData.set(k, v),
    delete: async (k) => void kvsData.delete(k),
  };
  const written = new Map();
  const graph = {
    setObjects: async ({ objects }) => {
      if (writeOk) for (const o of objects) written.set(o.displayName.split(' [')[0], o);
      return { success: writeOk };
    },
  };
  const connector = createConnector({
    kvs, graph, register: async () => (await store.get('register', 'main'))?.body.drawings ?? [],
  });
  const queued = [];
  let looks = 0;
  const clearJob = { status: async () => ({ state: clearing ? 'running' : 'none', startedAt: clearedMeanwhile ? looks += 1 : 1 }), start: async () => ({ state: 'running' }) };
  const admin = createAdmin({ demoMode, clearJob, readPages: async () => procedure, siteUrl, ...(now && { now }), store, connector, canEdit: async () => editable, setUpDatabase: async () => queued.push(1) });
  return { store, connector, admin, written, queued };
}

test('demo load, link to CV-3, then Rev D republishes Rev C as superseded', async () => {
  const { admin, connector, written, store } = setup();
  await connector.onConnectionChange({ action: 'CREATED', connectionId: 'c1' });
  const loaded = await admin.loadDemo();
  assert.equal(loaded.published.count, 12);
  assert.match(loaded.note, /CV-3/);
  assert.equal((await findAsset(store, 'cv-3')).state, 'found');
  assert.equal((await admin.linkWorkOrder({ issueKey: 'WO-31', assetKey: 'cv-3' })).count, 2);
  await admin.upload(DEMO_REV_D);
  assert.match(written.get('FP-201 Rev C').displayName, /\[superseded\]/);
  assert.equal((await connector.status()).count, 13);
  const { checklist } = await admin.overview();
  assert.ok(checklist.every((line) => line.ok !== false));
  assert.equal(checklist.filter((line) => line.ok === null).length, 2);
});

test('a failed graph write keeps the register and says so', async () => {
  const { admin, connector } = setup({ writeOk: false });
  await connector.onConnectionChange({ action: 'CREATED', connectionId: 'c1' });
  const result = await admin.loadDemo();
  assert.equal(result.loaded, 12);
  assert.equal(result.published.ok, false);
  assert.equal((await admin.overview()).drawings, 12);
});

test('refused: bad CSV, unknown asset, no edit permission', async () => {
  const { admin } = setup();
  assert.ok((await admin.upload('nonsense')).errors.length);
  await assert.rejects(admin.linkWorkOrder({ issueKey: 'WO-1', assetKey: 'NOPE' }), Refused);
  await assert.rejects(setup({ editable: false }).admin.linkWorkOrder({ issueKey: 'WO-1', assetKey: 'CV-3' }), Refused);
});

test('demo load adds people and refuses a register that holds real drawings', async () => {
  const demo = setup();
  await demo.admin.loadDemo();
  assert.ok(await demo.store.get('people', 'main'));
  const real = setup();
  await real.admin.upload('number,title,revision,status,issued date,url,asset keys\nA-1,Plan,A,issued,2025-01-01,https://drawings.acme.test/a1,CV-9');
  await assert.rejects(real.admin.loadDemo(), Refused);
  assert.equal(await real.store.get('people', 'main'), null);
});

test('a missing table queues the setup and is never shown as ready', async () => {
  const { admin, queued } = setup({ noTable: true });
  const overview = await admin.overview();
  assert.equal(overview.settingUp, true);
  assert.equal(queued.length, 1);
  assert.equal(overview.checklist[0].ok, false);
  const ready = setup();
  assert.equal((await ready.admin.overview()).settingUp, false);
  assert.equal(ready.queued.length, 0);
});

test('a PDF is shown for checking, saved only when confirmed', async () => {
  const { admin } = setup();
  const file = pdf([[[300, 100, 'DRAWING NO: FP-201'], [300, 80, 'TITLE: Zone 3'], [300, 60, 'REV: E'], [300, 40, 'DATE: 4 Mar 2026']]]);
  const typed = { url: 'https://example.com/d/e', assetKeys: 'CV-3' };
  const preview = await admin.previewPdf({ pdf: file.toString('base64'), ...typed });
  assert.equal(preview.drawing.number, 'FP-201');
  assert.equal((await admin.overview()).drawings, 0);
  await admin.upload(preview.csv);
  assert.equal((await admin.overview()).drawings, 1);
  const refused = await admin.previewPdf({ pdf: Buffer.from('<html>').toString('base64'), ...typed });
  assert.equal(refused.drawing, null);
  assert.equal(refused.csv, null);
});

test('demo mode issues Rev D, then Rev E dated today on the app clock', async () => {
  const { admin, connector, written, store } = setup({ demoMode: true, now: () => new Date('2027-01-05T09:00:00Z') });
  await connector.onConnectionChange({ action: 'CREATED', connectionId: 'c1' });
  await admin.loadDemo();
  assert.deepEqual((await admin.issueDemo({ revision: 'D' })).superseded, [{ number: 'FP-201', revision: 'C', by: 'D' }]);
  const issued = await admin.issueDemo({ revision: 'E' });
  assert.ok(issued.published.ok);
  assert.match(written.get('FP-201 Rev D').displayName, /\[superseded\]/);
  const { drawings } = (await store.get('register', 'main')).body;
  assert.equal(drawings.find((d) => d.number === 'FP-201' && d.revision === 'E').issuedDate, '2027-01-05');
});

test('demo revisions are refused outside demo mode and on a real register', async () => {
  const off = setup();
  await assert.rejects(off.admin.issueDemo({ revision: 'D' }), Refused);
  assert.equal(await off.store.get('register', 'main'), null);
  const real = setup({ demoMode: true });
  await real.admin.upload('number,title,revision,status,issued date,url,asset keys\nA-1,Plan,A,issued,2025-01-01,https://drawings.acme.test/a1,CV-9');
  await assert.rejects(real.admin.issueDemo({ revision: 'D' }), Refused);
});

test('a fresh site shows what is missing, with the reason for each', async () => {
  const lines = async (options) => Object.fromEntries((await setup(options).admin.overview()).checklist.map((c) => [c.label, c]));
  const refused = await lines({ procedure: { state: 'not-connected', reason: 'Access was refused' } });
  assert.equal(refused['Procedure page found in Confluence'].ok, false);
  assert.match(refused['Procedure page found in Confluence'].fix, /^Access was refused .*key CATENA/);
  assert.match((await lines({ procedure: { state: 'none' } }))['Procedure page found in Confluence'].fix, /space with the key CATENA/);
  assert.equal(refused['Contractor records loaded'].ok, false);
  assert.equal((await lines({ noTable: true }))['Contractor records loaded'].ok, false);
  assert.equal(refused['Workflow validator added'].ok, null);
  assert.match(refused['Workflow validator added'].fix, /every transition.*Customers can make this transition/);
});

test('demo drawings get an address on this site, and nothing is loaded when it cannot be read', async () => {
  const { admin, store } = setup({ demoMode: true });
  await admin.loadDemo();
  await admin.issueDemo({ revision: 'D' });
  const { drawings } = (await store.get('register', 'main')).body;
  assert.ok(drawings.every((d) => d.url === `https://site.test/?catenaDemoDrawing=${d.number}-${d.revision}`));
  const lost = setup({ siteUrl: async () => { throw new Refused('no address'); } });
  await assert.rejects(lost.admin.loadDemo(), Refused);
  assert.equal(await lost.store.get('register', 'main'), null);
  assert.equal(await lost.store.get('people', 'main'), null);
});

test('a demo register loaded by an earlier version can be loaded again', async () => {
  const { admin, store } = setup();
  await admin.upload('number,title,revision,status,issued date,url,asset keys\nFP-201,Plan,C,issued,2025-09-02,https://example.com/drawings/FP-201-C,CV-3');
  await admin.loadDemo();
  const { drawings } = (await store.get('register', 'main')).body;
  assert.ok(drawings.every((d) => d.url.startsWith('https://site.test/')));
});

test('clearing is refused outside demo mode, and nothing is loaded while it runs', async () => {
  await assert.rejects(setup().admin.clearDemo({ workOrders: [] }), Refused);
  assert.equal((await setup({ demoMode: true }).admin.clearDemo({ workOrders: [] })).state, 'running');
  const busy = setup({ demoMode: true, clearing: true });
  await assert.rejects(busy.admin.loadDemo(), /being cleared/);
  await assert.rejects(busy.admin.issueDemo({ revision: 'D' }), /being cleared/);
  assert.equal(await busy.store.get('register', 'main'), null);
  await assert.rejects(setup().admin.previewClear(), Refused);
  // Cleared between the first look and the end of loading.
  await assert.rejects(setup({ demoMode: true, clearedMeanwhile: true }).admin.loadDemo(), /while it was being loaded/);
});
