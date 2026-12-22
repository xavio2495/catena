import { memoryKvs } from '../graph/kvs.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Refused } from '../../src/admin/guards.js';
import { createSetupState } from '../../src/admin/setupState.js';
import { readStillOn } from '../../src/admin/stillOn.js';
import { stillLines } from '../../src/admin/steps.js';
import { OTHER, PROJECT, enable } from '../project.js';
import { createDrawingFiles } from '../../src/admin/drawingFiles.js';
import { createAdmin } from '../../src/admin/handlers.js';
import { findAsset } from '../../src/assets/index.js';
import { DEMO_REV_D, demoRevE } from '../../src/demo/register.js';
import { createConnector } from '../../src/graph/connector.js';
import { createStore } from '../../src/storage/documents.js';
import { sqliteSql } from '../storage/sqlite.js';
import { pdf } from '../register/pdf.js';

function setup({ writeOk = true, noTable = false, clearing = false, clearedMeanwhile = false, demoMode = false, now, procedure = { state: 'found' }, readStillOn: still = async () => null, siteUrl = async () => 'https://site.test' } = {}) {
  const docs = new Map();
  const store = {
    get: async (kind, id) => {
      if (noTable) throw new Error('no table');
      return docs.get(`${kind}/${id}`) ?? null;
    },
    save: async (kind, id, body, version) => void docs.set(`${kind}/${id}`, { body, version: version + 1 }),
    list: async () => ({ items: [], truncated: false }),
    has: async (kind) => [...docs.keys()].some((key) => key.startsWith(`${kind}/`)),
  };
  const kvsData = new Map();
  const kvs = memoryKvs(kvsData);
  const written = new Map();
  const graph = {
    setObjects: async ({ objects }) => {
      if (writeOk) for (const o of objects) written.set(o.displayName.split(' [')[0], o);
      return { success: writeOk };
    },
  };
  const connector = createConnector({
    kvs, store: createStore(sqliteSql()), graph, register: async () => (await store.get('register', 'main'))?.body.drawings ?? [],
  });
  const setupState = createSetupState({ kvs });
  const queued = [];
  let looks = 0;
  const clearJob = { status: async () => ({ state: clearing ? 'running' : 'none', startedAt: clearedMeanwhile ? looks += 1 : 1 }), start: async () => ({ state: 'running' }) };
  const admin = createAdmin({ readFile: async (bytes) => bytes, readStillOn: still, demoMode, clearJob, readPages: async () => procedure, siteUrl, ...(now && { now }), store, connector, setupState, readServiceProject: async (id) => { if (id !== '7') throw new Refused('Catena works in service projects only'); return { id, key: 'WO', name: 'Work orders' }; }, setUpDatabase: async () => queued.push(1) });
  return { store, connector, setupState, admin, written, queued };
}

test('demo load, then Rev D republishes Rev C as superseded', async () => {
  const { admin, connector, written, store } = setup();
  await connector.onConnectionChange({ action: 'CREATED', connectionId: 'c1' });
  const loaded = await admin.loadDemo();
  assert.equal(loaded.published.count, 12);
  assert.equal((await findAsset(store, 'cv-3')).state, 'found');
  await admin.upload(DEMO_REV_D);
  assert.match(written.get('FP-201 Rev C').displayName, /\[superseded\]/);
  assert.equal((await connector.status()).count, 13);
  const { drawings, superseded, people, steps } = await admin.overview();
  assert.deepEqual([drawings, superseded, people], [13, 1, 2]);
  assert.deepEqual(steps, { drawings: 'done', graph: 'done', procedure: 'done', rule: 'todo', order: 'todo' });
  assert.deepEqual(Object.keys((await admin.listDrawings())[0]), ['number', 'title', 'revision', 'status', 'issuedDate', 'url']);
});

test('a failed graph write keeps the register and says so', async () => {
  const { admin, connector } = setup({ writeOk: false });
  await connector.onConnectionChange({ action: 'CREATED', connectionId: 'c1' });
  const result = await admin.loadDemo();
  assert.equal(result.loaded, 12);
  assert.equal(result.published.ok, false);
  assert.equal((await admin.overview()).drawings, 12);
});

test('refused: a bad CSV', async () => {
  assert.ok((await setup().admin.upload('nonsense')).errors.length);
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
  assert.equal(overview.ready, false);
  assert.equal(overview.steps.drawings, 'todo');
  const ready = setup();
  assert.equal((await ready.admin.overview()).settingUp, false);
  assert.equal(ready.queued.length, 0);
});

test('a PDF is shown for checking, saved only when confirmed', async () => {
  const { admin } = setup();
  const file = pdf([[[300, 100, 'DRAWING NO: FP-201'], [300, 80, 'TITLE: Zone 3'], [300, 60, 'REV: E'], [300, 40, 'ISSUE DATE: 4 Mar 2026']]]);
  const typed = { url: 'https://example.com/d/e', assetKeys: 'CV-3' };
  const preview = await admin.previewPdf({ file: file, ...typed });
  assert.equal(preview.drawing.number, 'FP-201');
  assert.equal((await admin.overview()).drawings, 0);
  await admin.upload(preview.csv);
  assert.equal((await admin.overview()).drawings, 1);
  const refused = await admin.previewPdf({ file: Buffer.from('<html>'), ...typed });
  assert.equal(refused.drawing, null);
  assert.equal(refused.csv, null);
});

test('a drawing file is read once, removed, and cannot be a file of another kind', async () => {
  const files = new Map([['drawing-pdf/1', Buffer.from('%PDF-')]]);
  const asked = [];
  const fos = {
    get: async (key) => files.get(key), delete: async (key) => files.delete(key),
    createDownloadUrl: async (key) => ({ url: key }), createUploadUrl: async (options) => { asked.push(options); return { url: 'https://up' }; },
  };
  const reply = { ok: true };
  const { grant, take } = createDrawingFiles({ fos, fetch: async (key) => ({ ...reply, arrayBuffer: async () => files.get(key) }) });
  assert.equal((await take('drawing-pdf/1')).toString(), '%PDF-');
  assert.deepEqual([files.size, await take('drawing-pdf/1')], [0, null]);
  files.set('drawing-pdf/2', Buffer.from('x'));
  reply.ok = false;
  await assert.rejects(take('drawing-pdf/2'), /download failed/);
  assert.equal(files.size, 0, 'removed after a failure too');

  const meta = { length: 9_000_000, checksum: `${'a'.repeat(43)}=`, checksumType: 'SHA256' };
  const [[url, { key }]] = Object.entries(await grant({ allObjectMetadata: [meta] }));
  assert.equal(url, 'https://up');
  assert.match(key, /^drawing-pdf\/[0-9a-f-]{36}$/);
  assert.deepEqual([asked[0].ttlSeconds, asked[0].overwrite], [3600, false]);
  await assert.rejects(grant({ allObjectMetadata: [{ ...meta, length: 16_000_000 }] }), /too large/);
});

test('what a CAD PDF does not say is typed, and passes the same checks', async () => {
  const { admin } = setup();
  const typed = { url: 'https://example.com/d/e', assetKeys: 'CV-3' };
  const lines = await admin.previewPdf({ file: pdf([[]]), ...typed });
  assert.deepEqual([lines.drawing, lines.csv, lines.found], [null, null, {}]);
  const partly = await admin.previewPdf({ file: pdf([[[300, 100, 'DRAWING NO: PID-1'], [300, 60, 'REV: A']]]), ...typed });
  assert.equal(partly.drawing, null);
  assert.deepEqual(partly.found, { number: 'PID-1', revision: 'A' });
  const row = { ...partly.found, title: 'Paint line, "north"', date: '4 Mar 2026', ...typed };
  for (const wrong of [{ date: '03/04/2026' }, { date: '2099-01-01' }, { url: 'javascript:alert(1)' }, { number: ' ' }]) {
    const refused = await admin.previewTyped({ ...row, ...wrong });
    assert.deepEqual([refused.drawing, refused.csv], [null, null], JSON.stringify(wrong));
  }
  const good = await admin.previewTyped(row);
  assert.deepEqual([good.drawing.title, good.drawing.issuedDate], ['Paint line, "north"', '2026-03-04']);
  await admin.upload(good.csv);
  assert.equal((await admin.overview()).drawings, 1);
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

test('a fresh site has every step to do, with the reason the procedure is missing', async () => {
  const { admin, connector, setupState, store } = setup({ procedure: { state: 'not-connected', reason: 'Access was refused' } });
  const first = await admin.overview();
  assert.deepEqual(first.steps, { drawings: 'todo', graph: 'todo', procedure: 'todo', rule: 'todo', order: 'todo' });
  assert.equal(first.procedure.reason, 'Access was refused');

  // What the administrator says is kept apart from what the app saw.
  await admin.chooseStep({ step: 'graph', done: true }, 'u1');
  await admin.chooseStep({ step: 'rule', done: true }, 'u1');
  const said = await admin.overview({ withProcedure: false });
  assert.deepEqual(said.steps, { drawings: 'todo', graph: 'skipped', rule: 'marked', order: 'todo' });
  assert.equal(said.ruleMarked.by, 'u1');
  assert.equal(said.procedure, undefined);
  await admin.chooseStep({ step: 'rule', done: false }, 'u1');
  assert.equal((await admin.overview()).steps.rule, 'todo');
  await setupState.ruleRan();
  assert.equal((await admin.overview()).steps.rule, 'done');

  await connector.onConnectionChange({ action: 'CREATED', connectionId: 'c1' });
  await store.save('pack', '10', {}, 0);
  assert.equal((await admin.overview()).steps.order, 'todo', 'nothing works until a project is on');
  await assert.rejects(admin.turnOnProject({ id: '8' }, 'u1'), Refused);
  await admin.turnOnProject({ id: '7' }, 'u1');
  const { steps, projects } = await admin.overview();
  assert.deepEqual(projects, [{ id: '7', key: 'WO', name: 'Work orders' }]);
  assert.deepEqual([steps.graph, steps.order], ['done', 'done']);
  await admin.turnOffProject({ id: '7' });
  assert.equal((await admin.overview()).steps.order, 'todo');
});

test('a graph write that failed opens the graph step again, skipped or not', async () => {
  const { admin, connector } = setup({ writeOk: false });
  await admin.chooseStep({ step: 'graph', done: true }, 'u1');
  await connector.onConnectionChange({ action: 'CREATED', connectionId: 'c1' });
  await admin.loadDemo();
  const { steps, graph } = await admin.overview();
  assert.equal(steps.graph, 'todo');
  assert.ok(graph.error);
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

test('a load asks about every replaced revision of its drawings, and only when there are any', async () => {
  const asked = [];
  const answer = { groups: [], partial: false, failed: false };
  const readStill = async (replaced) => (asked.push(replaced.map((d) => `${d.number} ${d.revision}`)), answer);
  const { admin } = setup({ readStillOn: readStill });
  assert.equal((await admin.loadDemo()).still, null);
  const first = await admin.upload(DEMO_REV_D);
  assert.deepEqual([first.still, 'replaced' in first], [answer, false]);
  assert.equal((await admin.upload(DEMO_REV_D)).still, answer, 'loading the same file again answers again');
  await admin.upload(demoRevE(new Date().toISOString().slice(0, 10)));
  assert.deepEqual(asked, [['FP-201 C'], ['FP-201 C'], ['FP-201 C', 'FP-201 D']], 'Rev C counts after Rev E too');

  // A file that itself says which revision was replaced.
  const [head] = DEMO_REV_D.split('\n');
  const other = setup({ readStillOn: readStill });
  asked.length = 0;
  const own = await other.admin.upload([head, 'P-1,Plan,C,superseded,2025-01-01,https://x.test/c,CV-3', 'p-1,Plan,D,issued,2025-02-01,https://x.test/d,CV-3', 'P-2,Plan,A,issued,2025-02-01,https://x.test/a,CV-3'].join('\n'));
  assert.deepEqual([own.errors, own.superseded, own.still, asked], [[], [], answer, [['P-1 C']]]);
  await other.admin.upload([head, 'P-2,Plan,B,issued,2025-03-01,https://x.test/b,CV-3'].join('\n'));
  assert.deepEqual(asked[1], ['P-2 A'], 'drawings that are not in the file are left out');
});

async function onOldRevision({ status = 200, truncated = false, packs = {} } = {}) {
  const store = createStore(sqliteSql());
  await enable(store);
  const on = { 'FP-201': 'c' };
  for (const [id, drawings] of Object.entries({ 1: on, 2: on, 3: on, 4: on, 5: { 'FP-201': 'D' }, 6: { 'FP-201': 'B' }, 7: undefined, ...packs })) {
    await store.save('pack', id, { issueKey: `OLD-${id}`, drawings }, 0);
  }
  const asked = [];
  const issue = (id, project = PROJECT, done = false) => ({ id, key: `WO-${id}`, fields: { project: { id: project.id }, summary: 'x', status: { statusCategory: { key: done ? 'done' : 'new' } } } });
  // Jira leaves out 4, which this person may not see. 2 is finished and 3 is in a space where Catena is off.
  const jira = [issue('1'), issue('2', PROJECT, true), issue('3', OTHER), issue('5'), issue('6'), issue('8')];
  const client = { requestJira: async (path, { body }) => {
    const ids = JSON.parse(body).issueIdsOrKeys;
    asked.push(...ids);
    return { ok: status === 200, status, json: async () => ({ issues: jira.filter((i) => ids.includes(i.id)) }) };
  } };
  const list = async (kind) => ({ ...await store.list(kind), ...(truncated && { truncated }) });
  const replaced = [{ number: 'FP-201', revision: 'C' }, { number: 'FP-9', revision: 'A' }];
  const still = await readStillOn({ client, route: String.raw, store: { ...store, list }, replaced });
  return { still, asked, said: stillLines(still).map(({ text, keys }) => [text, ...keys].join(' ')) };
}

test('work orders still on the old revision: only open ones this person sees, where Catena is on, by the key they have now', async () => {
  const { still, asked, said } = await onOldRevision();
  assert.deepEqual(asked, ['1', '2', '3', '4'], 'a pack on another revision is not asked about');
  assert.deepEqual(still, { groups: [{ number: 'FP-201', revision: 'C', keys: ['WO-1'] }], partial: false, failed: false });
  assert.deepEqual(said, ['Still on FP-201 Rev C: WO-1']);
  const two = await onOldRevision({ packs: { 8: { 'FP-201': 'C', 'FP-9': 'A' } } });
  assert.deepEqual(two.said, ['Still on FP-201 Rev C: WO-1 WO-8', 'Still on FP-9 Rev A: WO-8']);
});

test('work orders still on the old revision: none, cut short and failed each say so', async () => {
  const { said } = await onOldRevision({ packs: { 1: { 'FP-201': 'D' } } });
  assert.deepEqual(said, ['No open work order you can see is still on an old revision of these drawings.'], 'the others are hidden, finished or off');
  const cut = await onOldRevision({ truncated: true });
  assert.deepEqual([cut.said.length, cut.said[0]], [2, 'Still on FP-201 Rev C: WO-1']);
  assert.match(cut.said[1], /some may be missing/);
  const cutNone = await onOldRevision({ truncated: true, packs: { 1: { 'FP-201': 'D' } } });
  assert.equal(cutNone.said.length, 1);
  assert.match(cutNone.said[0], /some may be missing/);
  const down = await onOldRevision({ status: 503 });
  assert.equal(down.still.failed, true);
  assert.match(down.said.join(), /could not check/);
  const [many] = stillLines({ groups: [{ number: 'P', revision: 'A', keys: Array.from({ length: 23 }, (_, i) => `WO-${i}`) }], partial: false });
  assert.deepEqual([many.keys.length, many.more], [20, 3]);
});
