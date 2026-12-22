import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nameOrders } from '../../src/pack/sharedOrders.js';
import { createConnector } from '../../src/graph/connector.js';
import { designId } from '../../src/graph/design.js';
import { readLinkedDesigns } from '../../src/graph/links.js';
import { memoryKvs } from '../graph/kvs.js';
import { createPackHandlers } from '../../src/pack/handlers.js';
import { ConflictError, createStore } from '../../src/storage/documents.js';
import { loadRegister } from '../../src/register/loadRegister.js';
import { DEMO_REGISTER, DEMO_REV_D, demoRevE } from '../../src/demo/register.js';
import { loadDemoPeople } from '../../src/demo/people.js';
import { sqliteSql } from '../storage/sqlite.js';
import { OTHER, PROJECT, enable } from '../project.js';
import { fire } from '../rules/fixtures.js';
import { listProjects, turnOff } from '../../src/projects.js';

const route = (parts, ...values) => parts.reduce((s, p, i) => s + values[i - 1] + p);
const reply = (body, status = 200) => ({ ok: status < 300, status, json: async () => body });
const context = { accountId: 'priya', extension: { issue: { id: '10031', key: 'WO-31' } } };
const details = { assetKey: 'cv-3', start: '2026-12-22 10:00', end: '2026-12-22 16:00', timeZone: 'Europe/London', people: ['P-SAM', 'P-LEE'] };

// One site: the real storage and register code, with Jira and Confluence faked.
async function site({ demoMode = false, fresh = false, migrated = true, ...extra } = {}) {
  const jira = {
    permissions: ['BROWSE_PROJECTS', 'EDIT_ISSUES'],
    project: PROJECT,
    approval: { finalDecision: 'approved', completedDate: { iso8601: '2026-12-22T08:30:00+0000' }, approvers: [{ approverDecision: 'approved', approver: { accountId: 'priya' } }] },
    pageVersion: 4,
    fail: null, // part of a Jira path that answers 500
    pages: null, // replaces the page list; a function is given who asks
    more: false,
    issues: [], // the work orders this person may see
    confluenceStatus: 200,
  };
  const asked = [];
  const client = (who) => ({
    requestJira: async (path, options) => {
      asked.push(`${who} ${path}`);
      if (jira.fail && path.includes(jira.fail)) return reply({}, 500);
      if (path.endsWith('/bulkfetch')) {
        const { issueIdsOrKeys: wanted, fields } = JSON.parse(options.body);
        assert.ok(['summary', 'status'].every((f) => fields.includes(f)));
        return reply({ issues: jira.issues.filter((i) => wanted.includes(i.asked ?? i.key)) });
      }
      if (path.includes('mypermissions')) {
        return reply({ permissions: Object.fromEntries(jira.permissions.map((p) => [p, { havePermission: true }])) });
      }
      if (path.includes('/approval')) return reply({ values: jira.approval ? [jira.approval] : [] });
      return reply({ fields: { reporter: { accountId: 'sam' }, project: jira.project } });
    },
    requestConfluence: async (path) => {
      if (jira.confluenceStatus !== 200) return reply({}, jira.confluenceStatus);
      if (path.includes('/pages')) {
        const next = jira.more ? { _links: { next: '/more' } } : {};
        if (jira.pages) return reply({ results: jira.pages(who), ...next });
        return reply({ ...next, results: [{ id: '77', title: 'Sprinkler impairment procedure', version: { number: jira.pageVersion } }, { id: '78', title: 'Canteen menu' }] });
      }
      return reply({ results: [{ id: '5' }] });
    },
  });
  const api = { asUser: () => client('user'), asApp: () => client('app') };
  const store = createStore(sqliteSql({ migrated }));
  const clock = { at: '2026-12-22T08:30:00Z' };
  const queued = [];
  if (migrated) await enable(store);
  if (!fresh) {
    await loadRegister(store, DEMO_REGISTER, '2026-12-22');
    await loadDemoPeople(store);
  }
  const handlers = createPackHandlers({ api, route, store, pack: fire, demoMode, now: () => new Date(clock.at), checkEvidence: async (id) => { queued.push(id); }, ...extra });
  const open = () => handlers.load({ context });
  const assembled = () => handlers.saveDetails({ payload: details, context });
  // Saves from a form opened just now.
  const change = async (payload) => handlers.saveDetails({
    payload: { ...payload, updatedAt: (await store.get('pack', '10031'))?.body.details?.updatedAt }, context,
  });
  const release = () => handlers.validate({ issue: { id: '10031', key: 'WO-31' }, user: { accountId: 'priya' } });
  return { queued, api, jira, store, clock, handlers, open, assembled, change, release, asked };
}

const texts = (view) => view.result.blocks.map((b) => b.text).join(' | ');

test('WO-31 assembles 2 drawings, 1 procedure and 2 people, and releases', async () => {
  const s = await site();
  const view = await s.assembled();
  assert.equal(view.result.verdict, 'pass', texts(view));
  assert.deepEqual(view.drawings.map((d) => d.number).sort(), ['FP-105', 'FP-201']);
  assert.equal(view.procedure.length, 1);
  assert.equal(view.people.length, 2);
  assert.equal(view.result.sources[1].source, 'Confluence (fallback)');
  assert.equal(view.assembledBy, 'priya');
  assert.equal(view.details.window.start, '2026-12-22T10:00:00.000Z');
  assert.deepEqual(await s.release(), { result: true });
});

test('a Rev D loaded after assembly is refused by the validator without reopening the pack', async () => {
  const s = await site();
  await s.assembled();
  await loadRegister(s.store, DEMO_REV_D, '2026-12-22');
  const refused = await s.release();
  assert.equal(refused.result, false);
  assert.match(refused.errorMessage, /FP-201 Rev C superseded by Rev D/);
  assert.equal((await s.open()).result.message, refused.errorMessage);

  const swapped = await s.handlers.swapDrawing({ payload: { number: 'fp-201', revision: 'Z' }, context });
  assert.equal(swapped.result.verdict, 'pass', texts(swapped));
  assert.equal(swapped.drawings.find((d) => d.number === 'FP-201').revision, 'D');
  assert.deepEqual(await s.release(), { result: true });
});

test('a gap, a lapsed certificate or a new procedure version after assembly is refused', async () => {
  const gap = await site();
  await gap.assembled();
  await gap.store.save('gap', 'GAP-1', { type: 'impairment', assetKey: 'CV-3', workOrderKey: 'WO-12', status: 'open' }, 0);
  assert.match((await gap.release()).errorMessage, /GAP-1/);

  const lapsed = await site();
  await lapsed.assembled();
  const { version, body } = await lapsed.store.get('people', 'main');
  body.people[0].certificates[0].expires = '2026-01-01';
  await lapsed.store.save('people', 'main', body, version);
  assert.match((await lapsed.release()).errorMessage, /Sam Okafor/);

  const page = await site();
  await page.assembled();
  page.jira.pageVersion = 5;
  assert.match((await page.release()).errorMessage, /^The procedure has changed since the pack was checked/);
  const relinked = await page.handlers.relinkProcedure({ payload: { id: '77' }, context });
  assert.equal(relinked.result.verdict, 'pass', texts(relinked));
});

test('a named person whose record is gone blocks release', async () => {
  const s = await site();
  await s.assembled();
  const { version, body } = await s.store.get('people', 'main');
  await s.store.save('people', 'main', { people: [body.people[0]] }, version);
  assert.match((await s.release()).errorMessage, /P-LEE \(record missing\)/);
});

test('the validator refuses when it cannot read, and when there is no pack', async () => {
  const s = await site();
  assert.equal((await s.release()).result, false);
  await s.assembled();
  s.jira.confluenceStatus = 403;
  assert.match((await s.release()).errorMessage, /Access to the Confluence space CATENA was refused/);
  s.jira.confluenceStatus = 200;
  s.store.get = async () => { throw new Error('storage down'); };
  assert.match((await s.release()).errorMessage, /could not check/);
  assert.equal((await s.handlers.validate({})).result, false);
});

test('a day-old pack is refused', async () => {
  const s = await site();
  await s.assembled();
  s.clock.at = '2026-12-23T09:00:00Z';
  assert.equal((await s.release()).result, false);
});

test('an approval from before the details changed does not count; demo mode says it is simulated', async () => {
  const s = await site();
  s.clock.at = '2026-12-22T08:30:00Z';
  s.jira.approval.completedDate.iso8601 = '2026-12-22T07:00:00+0000';
  assert.match(texts(await s.assembled()), /not been approved/);

  const demo = await site({ demoMode: true });
  demo.jira.approval = null;
  const view = await demo.assembled();
  assert.equal(view.result.verdict, 'pass', texts(view));
  assert.match(view.result.warnings.map((w) => w.text).join(), /simulated/);
});

test('every action checks the permission it needs', async () => {
  const s = await site();
  await s.assembled();
  const call = (name, payload = {}) => s.handlers[name]({ payload, context });
  await assert.rejects(call('override', { reason: 'x', covers: [], isAdmin: true }), /permission/);
  s.jira.permissions = ['BROWSE_PROJECTS'];
  for (const name of ['saveDetails', 'swapDrawing', 'relinkProcedure', 'dropLink', 'override']) await assert.rejects(call(name), /permission/);
  s.jira.permissions = [];
  await assert.rejects(call('load'), /permission/);
  await assert.rejects(s.handlers.load({ context: { accountId: 'priya', extension: {} } }), /permission/);
});

test('a viewer sees the pack but does not replace the stored snapshot', async () => {
  const s = await site();
  await s.assembled();
  const before = await s.store.get('pack', '10031');
  s.jira.permissions = ['BROWSE_PROJECTS'];
  await s.open();
  assert.deepEqual(await s.store.get('pack', '10031'), before);
});

test('an admin override is recorded, covers only what was shown, and lapses when details change', async () => {
  const s = await site();
  s.jira.permissions.push('ADMINISTER_PROJECTS');
  await s.assembled();
  await loadRegister(s.store, DEMO_REV_D, '2026-12-22');
  const covers = (await s.open()).result.blocks.map((b) => b.key);
  const done = await s.handlers.override({ payload: { reason: 'Insurer agreed', covers }, context });
  assert.equal(done.result.verdict, 'overridden');
  assert.match(done.result.message, /superseded/);
  assert.equal(done.override.by, 'priya');
  assert.deepEqual(await s.release(), { result: true });

  s.clock.at = '2026-12-22T08:45:00Z';
  await s.change({ ...details, end: '2026-12-22 17:00' });
  assert.equal((await s.release()).result, false);
});

test('saving unchanged details keeps the approval', async () => {
  const s = await site();
  await s.assembled();
  s.clock.at = '2026-12-22T08:45:00Z';
  assert.equal((await s.assembled()).result.verdict, 'pass');
});

test('bad details are refused with a message', async () => {
  const s = await site();
  for (const bad of [{ assetKey: '' }, { timeZone: 'Mars' }, { start: '2026-02-31 10:00' }, { end: '2026-12-22 09:00' }, { people: ['P-X'] }]) {
    const out = await s.handlers.saveDetails({ payload: { ...details, ...bad }, context });
    assert.ok(out.error, JSON.stringify(bad));
  }
});

const noOthers = async () => ({ items: [], error: null });

function fakeGraph({ link = async () => ({ ok: true }), read = async ({ expected }) => ({ state: 'found', items: [], expected }), shared = noOthers } = {}) {
  const linked = [];
  return {
    linked,
    connector: {
      status: async () => ({ connectionId: 'c1' }),
      linkedTo: async () => linked.map(designId),
      linksOf: async () => new Map(),
      writeAgain: async () => {},
      link: async (drawings) => { linked.push(...drawings); return link(); },
    },
    readGraph: read,
    readShared: shared,
    graphTimeout: 20,
  };
}

test('leak test: the graph gets drawings and work order keys, never people, certificates or emails', async () => {
  const writes = [];
  let store;
  const connector = createConnector({
    kvs: memoryKvs(), store: createStore(sqliteSql()), graph: { setObjects: async (r) => (writes.push(r), { success: true }) },
    register: async () => (await store.get('register', 'main')).body.drawings,
  });
  const s = await site({ connector, readGraph: async () => ({ state: 'found', items: [] }), readShared: noOthers });
  store = s.store;
  // Fields nobody asked for, on every drawing in the register and on a person.
  const { body, version } = await store.get('register', 'main');
  await store.save('register', 'main', { ...body, drawings: body.drawings.map((d) => ({ ...d, checkedBy: 'Dana Fox', email: 'dana@example.com' })) }, version);
  const staff = await store.get('people', 'main');
  const people = staff.body.people.map((p) => ({ ...p, email: 'sam@example.com', accountId: `account-${p.id}` }));
  await store.save('people', 'main', { ...staff.body, people }, staff.version);
  await s.assembled();
  await connector.onConnectionChange({ action: 'CREATED', connectionId: 'c1' });
  assert.equal((await s.handlers.graph({ context })).writeError, null);

  assert.equal(writes.length, 2, 'the whole register, then the drawings of the pack');
  const secrets = people.flatMap((p) => [p.id, p.name, p.accountId, ...p.certificates.flatMap((c) => [c.number, c.issuer])]).filter(Boolean);
  assert.ok(secrets.length > 6);
  const sent = JSON.stringify(writes);
  for (const secret of [...secrets, 'Dana', '@example', 'priya', 'sprinkler-fitter']) assert.ok(!sent.includes(secret), secret);
  // A new field has to be added here on purpose.
  for (const object of writes.flatMap((w) => w.objects)) {
    const { associations, ...rest } = object;
    assert.deepEqual(Object.keys(rest).sort(), ['atlassian:design', 'createdAt', 'description', 'displayName', 'id', 'lastUpdatedAt', 'owners', 'permissions', 'schemaVersion', 'updateSequenceNumber', 'url']);
    assert.deepEqual([rest.owners, Object.keys(rest['atlassian:design']).sort()], [[{ externalId: 'catena-register' }], ['liveEmbedUrl', 'status', 'type']]);
    if (associations) assert.deepEqual(associations.set, [{ associationType: 'issueIdOrKeys', values: ['WO-31'] }]);
  }
});

test('only an editor links the pack drawings into the graph', async () => {
  const graph = fakeGraph();
  const s = await site(graph);
  await s.assembled();
  s.jira.permissions = ['BROWSE_PROJECTS'];
  await s.handlers.graph({ context });
  assert.equal(graph.linked.length, 0);
  s.jira.permissions = ['BROWSE_PROJECTS', 'EDIT_ISSUES'];
  const out = await s.handlers.graph({ context });
  assert.deepEqual(graph.linked.map((d) => d.number).sort(), ['FP-105', 'FP-201']);
  assert.deepEqual(out.expected.toSorted(), graph.linked.map(designId).toSorted());
  s.jira.permissions = [];
  await assert.rejects(s.handlers.graph({ context }));
});

// The real connector and reader over a graph that holds what was written, plus a design of another app.
function realGraph() {
  const objects = new Map();
  const lost = new Set();
  const writes = [];
  const connector = createConnector({
    kvs: memoryKvs(new Map([['graph:connection', { connectionId: 'c1' }]])), store: createStore(sqliteSql()), register: async () => [],
    graph: { setObjects: async ({ objects: sent }) => { writes.push(sent.map((o) => o.id)); sent.forEach((o) => objects.set(o.id, o)); return { success: true }; } },
  });
  const nodes = () => [{ externalId: 'figma-1', displayName: 'A Figma file' },
    ...[...objects.values()].filter((o) => !lost.has(o.id)).map((o) => ({ externalId: o.id, displayName: o.displayName }))];
  const requestGraph = async () => ({ ok: true, json: async () => ({ data: { jiraWorkItemLinkedExternalDesigns: { edges: nodes().map((node) => ({ node })) } } }) });
  return { connector, writes, lost, readShared: noOthers, readGraph: (query) => readLinkedDesigns({ requestGraph, ...query }) };
}

test('a lost drawing is written again, although a design of another app makes up the number', async () => {
  const graph = realGraph();
  const s = await site(graph);
  await s.assembled();
  const read = () => s.handlers.graph({ context });
  assert.equal((await read()).state, 'found');
  await read();
  assert.equal(graph.writes.length, 1, 'nothing changed, nothing written');
  graph.lost.add(designId({ number: 'FP-105', revision: (await s.store.get('pack', '10031')).body.drawings['FP-105'] }));
  const late = await read();
  assert.deepEqual([late.state, late.shared.state, late.shared.errors.length], ['incomplete', 'incomplete', 1], 'the graph answered, so nothing says not connected or none');
  graph.lost.clear();
  assert.equal((await read()).state, 'found');
  assert.equal(graph.writes.length, 2);
});

test('after a swap the new revision is the current one, and the old one is marked as earlier', async () => {
  const graph = realGraph();
  const s = await site(graph);
  await s.assembled();
  await s.handlers.graph({ context });
  const { version, body } = await s.store.get('register', 'main');
  const old = body.drawings.find((d) => d.number === 'FP-201' && d.status === 'issued');
  const drawings = [...body.drawings.map((d) => (d === old ? { ...d, status: 'superseded' } : d)), { ...old, revision: 'Z' }];
  await s.store.save('register', 'main', { ...body, drawings }, version);
  await s.handlers.swapDrawing({ payload: { number: 'FP-201' }, context });
  const out = await s.handlers.graph({ context });
  assert.equal(out.state, 'found');
  const earlier = (revision) => Boolean(out.items.find((d) => d.externalId === designId({ number: 'FP-201', revision })).earlier);
  assert.deepEqual([earlier('Z'), earlier(old.revision)], [false, true]);
  assert.equal(out.items.filter((d) => d.earlier).length, 1);
  // The panel lists the pack's own drawings once already, so it must be able to tell them apart.
  const pack = Object.entries((await s.store.get('pack', '10031'))?.body.drawings ?? {}).map(([number, revision]) => designId({ number, revision }));
  assert.deepEqual(out.items.filter((d) => d.inPack).map((d) => d.externalId).sort(), pack.sort());
  // Losing the earlier one is no reason to write again.
  graph.lost.add(designId(old));
  assert.equal((await s.handlers.graph({ context })).state, 'found');
});

test('a work order saved on the wrong asset leaves its drawings when that is corrected', async () => {
  const graph = realGraph();
  const s = await site(graph);
  await s.assembled();
  await s.handlers.graph({ context });
  assert.equal((await graph.connector.linkedTo('WO-31')).length, 2);
  await s.change({ ...details, assetKey: 'HY-1' });
  const pack = Object.entries((await s.store.get('pack', '10031')).body.drawings).map(([number, revision]) => designId({ number, revision }));
  assert.ok(pack.length);
  await s.handlers.graph({ context });
  assert.deepEqual((await graph.connector.linkedTo('WO-31')).sort(), pack.sort());
  // An asset that no drawing shows.
  await s.change({ ...details, assetKey: 'NONE-1' });
  await s.handlers.graph({ context });
  assert.deepEqual(await graph.connector.linkedTo('WO-31'), []);
});

test('a drawing the register has lost keeps its link while its number is in the pack', async () => {
  const graph = realGraph();
  const s = await site(graph);
  await s.assembled();
  await s.handlers.graph({ context });
  const { version, body } = await s.store.get('register', 'main');
  await s.store.save('register', 'main', { ...body, drawings: body.drawings.filter((d) => d.number !== 'FP-105') }, version);
  await s.handlers.graph({ context });
  assert.equal((await graph.connector.linkedTo('WO-31')).length, 2);
});

test('a revision that comes back in another case is the same revision', async () => {
  const graph = realGraph();
  const s = await site(graph);
  await s.assembled();
  const { body } = await s.store.get('register', 'main');
  const { title, issuedDate, url, assetKeys } = body.drawings.find((d) => d.number === 'FP-201' && d.revision === 'C');
  const { errors } = await loadRegister(s.store, `number,title,revision,status,issued date,url,asset keys\nFP-201,${title.replaceAll(',', '')},c,issued,${issuedDate},${url},${assetKeys.join(';')}`, '2026-12-22');
  assert.deepEqual(errors, []);
  assert.equal((await s.store.get('register', 'main')).body.drawings.length, body.drawings.length);
  const view = await s.open();
  assert.equal(view.result.verdict, 'pass', texts(view));
  assert.deepEqual(await s.release(), { result: true });
  const out = await s.handlers.graph({ context });
  assert.deepEqual([out.state, out.items.filter((d) => d.inPack).length, out.items.some((d) => d.earlier)], ['found', 2, false]);
  assert.equal(new Set(graph.writes.flat()).size, 2, 'one design for one revision');
});

test('a failed or slow graph shows its state and leaves the verdict alone', async () => {
  const hang = () => new Promise(() => {});
  for (const broken of [{ read: hang }, { read: async () => { throw new Error('no'); } }, { link: hang }]) {
    const s = await site(fakeGraph(broken));
    const before = (await s.assembled()).result.verdict;
    const out = await s.handlers.graph({ context });
    assert.ok(broken.link ? out.writeError : out.state === 'not-connected');
    assert.equal((await s.open()).result.verdict, before);
  }
});

const issue = (id, key, category = 'new', more = {}) => ({ id, key, fields: { project: PROJECT, summary: `Work ${key}`, status: { statusCategory: { key: category } } }, ...more });
const REV_C = { number: 'FP-201', revision: 'C', superseded: true };
const REV_D = { number: 'FP-201', revision: 'D', superseded: false };
const inGraph = (...keys) => async () => ({ items: keys.map((key) => ({ key, drawings: [REV_D] })), error: null });

// WO-31 only ever had FP-201 Rev D. links holds the work orders Catena itself linked to each revision.
async function revisions({ connected = true, links = { C: ['WO-7'] }, ...extra } = {}) {
  const kvs = memoryKvs(new Map(connected ? [['graph:connection', { connectionId: 'c1' }]] : []));
  for (const [revision, keys] of Object.entries(links)) kvs.data.set(`graph:links:${designId({ number: 'FP-201', revision })}`, keys);
  const connector = createConnector({ kvs, store: createStore(sqliteSql()), register: async () => [], graph: { setObjects: async () => ({ success: true }) } });
  const s = await site({ ...fakeGraph(extra), connector });
  await loadRegister(s.store, DEMO_REV_D, '2026-12-22');
  await s.assembled();
  assert.equal((await s.store.get('pack', '10031')).body.drawings['FP-201'], 'D');
  return { ...s, kvs, shared: async () => (await s.handlers.graph({ context })).shared };
}

test('linked drawings and other work orders are read apart: one can fail alone, and none moves the verdict', async () => {
  const breaks = [() => new Promise(() => {}), async () => { throw new Error('no'); }, () => { throw new Error('no'); }];
  for (const broken of breaks) {
    for (const [parts, linked, found] of [[{ read: broken, shared: inGraph('WO-2'), links: { C: ['WO-7'], D: ['WO-2'] } }, 'not-connected', ['WO-2', 'WO-7']], [{ shared: broken }, 'found', ['WO-7']]]) {
      const s = await revisions(parts);
      s.jira.issues = [issue('2', 'WO-2'), issue('7', 'WO-7')];
      const before = (await s.open()).result;
      const out = await s.handlers.graph({ context });
      assert.deepEqual([out.state, out.shared.items.map((i) => i.key)], [linked, found]);
      assert.equal(out.shared.errors.length, parts.shared === broken ? 1 : 0);
      assert.deepEqual((await s.open()).result, before);
      assert.deepEqual(await s.release(), { result: true });
    }
  }
});

test('no other work orders is only said when every read could be done and the pack drawings are in the graph', async () => {
  const state = async (options, break_ = () => {}) => {
    const s = await revisions({ links: {}, ...options });
    break_(s);
    const { state: word, errors } = await s.shared();
    return [word, errors.length];
  };
  assert.deepEqual(await state({}), ['none', 0]);
  assert.deepEqual(await state({ read: async () => ({ state: 'not-connected', items: [], error: 'not indexed' }) }), ['not-connected', 1]);
  const late = async () => ({ state: 'incomplete', items: [], error: 'shows 1 of 2' });
  assert.deepEqual(await state({ read: late }), ['incomplete', 1]);
  assert.deepEqual(await state({ read: late, links: { C: ['WO-7'] } }, (s) => { s.jira.fail = 'bulkfetch'; }), ['not-connected', 2]);
  assert.deepEqual(await state({ connected: false }), ['not-connected', 1]);
  assert.deepEqual(await state({ links: { C: ['WO-7'] } }, (s) => { s.jira.fail = 'bulkfetch'; }), ['not-connected', 1]);
  assert.deepEqual(await state({}, (s) => {
    const { batchGet } = s.kvs;
    s.kvs.batchGet = async (keys) => { if (keys.some(({ key }) => key.endsWith(designId(REV_C)))) throw new Error('no'); return batchGet(keys); };
  }), ['not-connected', 1]);
});

test('a crew on Rev C is named in a pack that only ever had Rev D, with or without the graph', async () => {
  for (const connected of [true, false]) {
    const s = await revisions({ connected });
    s.jira.issues = [issue('7', 'WO-7')];
    const out = await s.shared();
    assert.equal(out.state, 'found');
    assert.deepEqual(out.items, [{ key: 'WO-7', summary: 'Work WO-7', drawings: [], stored: [REV_C] }]);
    assert.equal(out.errors.length, connected ? 0 : 1);
    assert.ok(s.asked.filter((a) => a.includes('bulkfetch')).every((a) => a.startsWith('user ')));
  }
});

test('a crew on the same revision is named although its graph write failed', async () => {
  const s = await revisions({ links: { D: ['WO-31', 'WO-2'] } });
  s.jira.permissions = ['BROWSE_PROJECTS'];
  s.jira.issues = [issue('10031', 'WO-31'), issue('2', 'WO-2')];
  const out = await s.shared();
  assert.deepEqual([out.state, out.items], ['found', [{ key: 'WO-2', summary: 'Work WO-2', drawings: [], stored: [REV_D] }]]);
});

test('this work order, finished work, spaces where Catena is off and what the person may not see are left out on both paths', async () => {
  const keys = ['WO-31', 'WO-7', 'WO-8', 'HIDDEN-1', 'MINE-1', 'OLD-2'];
  const off = issue('5', 'MINE-1');
  off.fields.project = OTHER;
  for (const parts of [{ links: { C: keys } }, { links: { D: keys }, shared: inGraph(...keys) }]) {
    const s = await revisions(parts);
    s.jira.issues = [issue('10031', 'WO-31'), issue('7', 'WO-7'), issue('8', 'WO-8', 'done'), off, issue('9', 'NEW-2', 'new', { asked: 'OLD-2' })];
    const out = await s.shared();
    assert.deepEqual(out.items.map((i) => [i.key, i.drawings.length + i.stored.length]), [['WO-7', 1], ['NEW-2', 0]]);
    assert.equal(out.finished, 1);
    assert.doesNotMatch(JSON.stringify(out), /HIDDEN|MINE/);
  }
});

test('a link the graph still has and Catena took away is not shown, unless Catena could not look', async () => {
  // WO-4 is on a drawing this pack no longer has. WO-6 left Rev D. WO-2 is still on it.
  const gone = { number: 'FP-900', revision: 'E', superseded: false };
  const shared = async () => ({ items: [{ key: 'WO-4', drawings: [gone] }, { key: 'WO-6', drawings: [REV_D, gone] }, { key: 'WO-2', drawings: [REV_D] }], error: null });
  const s = await revisions({ shared, links: { D: ['WO-2'] } });
  s.jira.issues = [issue('2', 'WO-2'), issue('4', 'WO-4'), issue('6', 'WO-6')];
  const out = await s.shared();
  assert.deepEqual([out.items.map((i) => [i.key, i.drawings]), out.maybeOld], [[['WO-2', [REV_D]]], false]);

  const { batchGet } = s.kvs;
  s.kvs.batchGet = async (keys) => { if (keys.some(({ key }) => key.endsWith(designId(REV_C)))) throw new Error('no'); return batchGet(keys); };
  const unread = await s.shared();
  assert.deepEqual([unread.items.map((i) => [i.key, i.drawings]), unread.maybeOld, unread.errors.length], [[['WO-2', [REV_D]], ['WO-6', [REV_D]]], true, 1]);

  // Only old rows, and the graph is late: that is not "none found".
  const late = await revisions({ links: {}, shared: inGraph('WO-6'), read: async () => ({ state: 'incomplete', items: [], error: 'shows 1 of 2' }) });
  assert.equal((await late.shared()).state, 'incomplete');
});

test('a link to an old revision says it may be from before a change', async () => {
  for (const [links, old] of [[{ D: ['WO-7'] }, false], [{ C: ['WO-7'] }, true], [{ C: ['WO-7'], D: ['WO-7'] }, true]]) {
    const s = await revisions({ links });
    s.jira.issues = [issue('7', 'WO-7')];
    assert.equal((await s.shared()).maybeOld, old);
  }
});

test('after the work order moves to another asset, the old drawings are not listed and a design of another app is', async () => {
  const graph = realGraph();
  const s = await site(graph);
  await s.assembled();
  const read = () => s.handlers.graph({ context });
  const ids = (out) => out.items.map((d) => d.externalId);
  const had = ids(await read());
  assert.equal(had.length, 3);
  const { body, version } = await s.store.get('register', 'main');
  const other = { ...body.drawings.find((d) => d.number === 'FP-105' && d.status === 'issued'), number: 'FP-900', assetKeys: ['CV-5'] };
  await s.store.save('register', 'main', { ...body, drawings: [...body.drawings, other] }, version);
  assert.ok(!(await s.change({ ...details, assetKey: 'CV-5' })).error);
  // This graph keeps every link it was ever given, as the live one did.
  const kept = Object.keys((await s.store.get('pack', '10031')).body.drawings);
  assert.ok(kept.includes('FP-900') && !kept.includes('FP-201'));
  // Until an editor opens the pack, Catena's own link stands too, so the drawing stays listed.
  s.jira.permissions = ['BROWSE_PROJECTS'];
  assert.ok(ids(await read()).includes(designId({ number: 'FP-201', revision: 'C' })));
  s.jira.permissions = ['BROWSE_PROJECTS', 'EDIT_ISSUES'];
  const out = await read();
  assert.equal(out.state, 'found');
  assert.ok(!ids(out).includes(designId({ number: 'FP-201', revision: 'C' })));
  assert.deepEqual([ids(out).includes('figma-1'), ids(out).includes(designId(other))], [true, true]);

  // A pack left without drawings, in a graph that holds only the old ones.
  const bare = fakeGraph({ read: async () => ({ state: 'found', items: [{ externalId: designId({ number: 'FP-201', revision: 'C' }) }] }) });
  bare.connector.linkedTo = async () => [];
  const u = await site(bare);
  await u.assembled();
  assert.equal((await u.handlers.graph({ context })).items.length, 1, 'its number is in the pack');
  const t = await site(bare);
  await t.change({ ...details, assetKey: 'CV-404' });
  const none = await t.handlers.graph({ context });
  assert.deepEqual([none.state, none.items], ['none', []]);
});

test('one work order from both reads is one item, and each drawing is named once', async () => {
  const s = await revisions({ shared: inGraph('WO-7'), links: { C: ['WO-7'], D: ['WO-7'] } });
  s.jira.issues = [issue('7', 'WO-7')];
  assert.deepEqual((await s.shared()).items, [{ key: 'WO-7', summary: 'Work WO-7', drawings: [REV_D], stored: [REV_C] }]);
});

test('a list over a limit is never "none found", even when the person may see none of what was read', async () => {
  const orders = await revisions({ links: { C: Array.from({ length: 1001 }, (_, i) => `WO-${i + 100}`) } });
  const out = await orders.shared();
  assert.deepEqual([out.state, out.partial, out.items.length], ['incomplete', true, 0]);
  // The newest link of every drawing is among those Jira is asked about, the oldest is not.
  const long = await revisions({ links: { C: Array.from({ length: 1001 }, (_, i) => `WO-${i + 100}`), D: ['WO-5000', 'WO-5001'] } });
  long.jira.issues = ['WO-100', 'WO-101', 'WO-1100', 'WO-5000', 'WO-5001'].map((key, i) => issue(String(i + 1), key));
  assert.deepEqual((await long.shared()).items.map((o) => o.key).toSorted(), ['WO-1100', 'WO-5000', 'WO-5001']);

  // Catena knows which of its own links are new, and nothing about the order of the graph's.
  const asked = [];
  const client = { requestJira: async (url, { body }) => (asked.push(...JSON.parse(body).issueIdsOrKeys), { ok: true, json: async () => ({ issues: [] }) }) };
  const byKey = new Map(Array.from({ length: 1000 }, (_, i) => [`WO-${i + 1}`, [REV_C]]));
  const { partial } = await nameOrders({ client, route: String.raw, enabled: new Set(), graph: { items: [{ key: 'WO-9999', drawings: [REV_C] }] }, stored: { byKey } });
  assert.deepEqual([partial, asked.length, asked.includes('WO-9999')], [true, 1000, false]);

  // The pack's own revision is always read, then the newest others.
  for (const [issuedDate, found] of [['2001-01-01', ['WO-2', 'WO-7']], ['2030-01-01', ['WO-2']]]) {
    const many = await revisions({ links: { C: ['WO-7'], D: ['WO-2'] } });
    const { body, version } = await many.store.get('register', 'main');
    const known = body.drawings.find((d) => d.number === 'FP-201');
    const more = Array.from({ length: 60 }, (_, n) => ({ ...known, revision: `X${n}`, status: 'superseded', issuedDate }));
    await many.store.save('register', 'main', { ...body, drawings: [...more, ...body.drawings] }, version);
    many.jira.issues = [issue('2', 'WO-2'), issue('7', 'WO-7')];
    many.kvs.calls.length = 0;
    const read = await many.shared();
    assert.deepEqual([read.partial, read.items.map((o) => o.key)], [true, found]);
    assert.ok(many.kvs.calls.filter((c) => c === 'batchGet').length <= 4);
  }
});

test('a missing Confluence space and refused access block release with different reasons', async () => {
  const { readProcedure } = await import('../../src/pack/sources.js');
  const { releaseCheck } = await import('../../src/rules/release.js');
  const route = () => '';
  const reason = async (reply) => {
    const client = { requestConfluence: async () => reply };
    const procedure = await readProcedure({ api: { asUser: () => client }, route, asApp: false, match: 'x' });
    const snapshot = { workOrder: { key: 'WO-1', assetKey: 'CV-3' }, procedure };
    const pack = { documents: [], roles: [], conflictingGapTypes: [] };
    return releaseCheck(snapshot, pack, '2026-12-22T00:00:00Z').blocks.find((b) => b.id === 'source:procedure').text;
  };
  assert.match(await reason({ ok: true, json: async () => ({ results: [] }) }), /CATENA was not found or you cannot see it/);
  assert.match(await reason({ ok: false, status: 403 }), /Access to the Confluence space CATENA was refused/);
  assert.match(await reason({ ok: false, status: 500 }), /status 500/);
});

test('a procedure on a later page of the list is found, and a space past the limit stays stale', async () => {
  const { readProcedure } = await import('../../src/pack/sources.js');
  const route = (parts, ...values) => String.raw({ raw: parts }, ...values.map(encodeURIComponent));
  const run = async (lists, tail = {}) => {
    const asked = [];
    const requestConfluence = async (path) => {
      if (path.includes('spaces?')) return { ok: true, json: async () => ({ results: [{ id: 7 }] }) };
      asked.push(path);
      const at = asked.length;
      const page = { id: at, title: at === lists ? 'Impairment procedure' : `Other ${at}`, version: { number: 2 } };
      const last = at >= lists;
      const _links = last ? {} : { next: `https://elsewhere.test/x?cursor=c+${at}%3D` };
      return last && tail.status ? { ok: false, ...tail } : { ok: true, json: async () => ({ results: [page], _links }) };
    };
    return { asked, read: await readProcedure({ api: { asUser: () => ({ requestConfluence }) }, route, asApp: false, match: 'procedure' }) };
  };
  const third = await run(3);
  assert.deepEqual([third.read.state, third.read.items.map((p) => p.id)], ['found', ['3']]);
  assert.equal(third.asked[1], '/wiki/api/v2/spaces/7/pages?status=current&limit=250&cursor=c%201%3D');
  assert.equal((await run(4)).read.state, 'found');
  const long = await run(9);
  assert.deepEqual([long.read.state, long.asked.length], ['stale', 4]);
  assert.equal((await run(2, { status: 500 })).read.state, 'not-connected', 'half a list is not trusted');
});

test('a fresh site with no register, people or Confluence opens the pack and says what is missing', async () => {
  const s = await site({ fresh: true });
  s.jira.confluenceStatus = 403;
  const first = await s.open();
  assert.equal(first.result.verdict, 'blocked');
  assert.deepEqual(first.choices, []);
  const view = await s.handlers.saveDetails({ payload: { ...details, people: [] }, context });
  const states = Object.fromEntries(view.result.sources.map((x) => [x.link, x.state]));
  assert.deepEqual(states, { drawings: 'not-connected', procedure: 'not-connected', people: 'not-connected', gaps: 'none' });
  assert.match(texts(view), /installed in Confluence/);
  assert.equal((await s.release()).result, false);
});

test('before the database exists the panel says so, without database text, and release is refused', async () => {
  const s = await site({ fresh: true, migrated: false });
  await assert.rejects(s.open(), (e) => e.name === 'StorageError' && /setup page/.test(e.message) && !/documents|SELECT|no such/.test(e.message));
  assert.equal((await s.release()).result, false);
});

test('an approval simulated in demo mode does not release once demo mode is off', async () => {
  const s = await site({ demoMode: true });
  s.jira.approval = { ...s.jira.approval, finalDecision: 'pending' };
  await s.assembled();
  assert.deepEqual(await s.release(), { result: true });
  const real = createPackHandlers({ api: s.api, route, store: s.store, pack: fire, demoMode: false, now: () => new Date(s.clock.at) });
  const out = await real.validate({ issue: { id: '10031', key: 'WO-31' } });
  assert.equal(out.result, false);
  assert.equal(out.errorMessage, 'The window must be approved by someone other than the requester.');
});

test('the validator does not name a procedure page, and the panel does', async () => {
  const s = await site();
  await s.assembled();
  s.jira.pageVersion = 5;
  assert.doesNotMatch((await s.release()).errorMessage, /Sprinkler/);
  assert.match(texts(await s.open()), /Sprinkler impairment procedure: linked version 4/);
});

test('after a move the pack remembers its old key and its own gap does not block it', async () => {
  const s = await site();
  await s.assembled();
  await s.store.save('gap', 'GAP-1', { type: 'impairment', assetKey: 'CV-3', workOrderKey: 'WO-31', status: 'open' }, 0);
  const moved = { accountId: 'priya', extension: { issue: { id: '10031', key: 'NEW-5' } } };
  const view = await s.handlers.load({ context: moved });
  assert.equal(view.result.verdict, 'pass', texts(view));
  assert.deepEqual((await s.store.get('pack', '10031')).body.formerKeys, ['WO-31']);
  assert.deepEqual(await s.release(), { result: true });
  await s.store.save('gap', 'GAP-2', { type: 'impairment', assetKey: 'CV-3', issueId: '9', workOrderKey: 'WO-31', status: 'open' }, 0);
  assert.equal((await s.release()).result, false);
});

test('an override holds in the panel and the validator for the problem shown, and not for the next one', async () => {
  const s = await site();
  s.jira.permissions.push('ADMINISTER_PROJECTS');
  await s.assembled();
  const override = async () => s.handlers.override({ payload: { reason: 'ok', covers: (await s.open()).result.blocks.map((b) => b.key) }, context });
  const both = async () => [(await s.open()).result.ok, (await s.release()).result];

  s.jira.pageVersion = 5;
  assert.equal((await override()).result.verdict, 'overridden');
  assert.deepEqual(await both(), [true, true]);
  s.jira.pageVersion = 6;
  assert.deepEqual(await both(), [false, false]);
  await override();
  assert.deepEqual(await both(), [true, true]);

  // Refused to the person and unreachable for the app: worded differently, but the same problem.
  s.jira.confluenceStatus = 403;
  await override();
  s.jira.confluenceStatus = 500;
  assert.deepEqual(await both(), [true, true]);
  s.jira.confluenceStatus = 200;
  assert.deepEqual(await both(), [false, false]);

  s.jira.pageVersion = 4;
  await loadRegister(s.store, DEMO_REV_D, '2026-12-22');
  await override();
  assert.deepEqual(await both(), [true, true]);
  await loadRegister(s.store, demoRevE('2026-12-22'), '2026-12-22');
  assert.deepEqual(await both(), [false, false]);
});

test('a link to a missing page can be dropped, only when it is certainly missing, and never to pass without a procedure', async () => {
  const s = await site();
  await s.assembled();
  const drop = () => s.handlers.dropLink({ payload: { kind: 'procedure', id: '77' }, context });
  const other = { id: '90', title: 'New impairment procedure', version: { number: 1 } };
  assert.match((await drop()).error, /still exists/);
  s.jira.pages = (who) => (who === 'app' ? [{ id: '77', title: 'Sprinkler impairment procedure', version: { number: 4 } }] : []);
  assert.match((await drop()).error, /still exists/);
  s.jira.pages = () => [other];
  s.jira.more = true;
  assert.match((await drop()).error, /could not be read completely/);
  s.jira.more = false;
  s.jira.confluenceStatus = 403;
  assert.match((await drop()).error, /could not be read completely/);
  s.jira.confluenceStatus = 200;
  assert.match((await s.handlers.dropLink({ payload: { kind: 'procedure', id: '__proto__' }, context })).error, /not in this pack/);
  assert.match((await s.handlers.dropLink({ payload: { kind: 'overrides', id: '0' }, context })).error, /Choose a link/);

  s.jira.pages = () => [];
  const bare = await drop();
  assert.match(texts(bare), /needs 1 procedure, found 0/);
  assert.equal((await s.release()).result, false);
  assert.deepEqual(bare.dropped, [{ kind: 'procedure', id: '77', by: 'priya', at: '2026-12-22T08:30:00.000Z', label: 'Sprinkler impairment procedure, version 4' }]);
  s.jira.pages = () => [other];
  assert.equal((await s.open()).result.verdict, 'pass');
  assert.deepEqual(await s.release(), { result: true });
});

test('a drawing with no issued revision can be dropped, and a later issue blocks until it is linked', async () => {
  const s = await site();
  await s.assembled();
  const drop = (id) => s.handlers.dropLink({ payload: { kind: 'drawings', id }, context });
  assert.match((await drop('FP-201')).error, /has an issued revision/);
  const withdraw = async (...numbers) => {
    const { body, version } = await s.store.get('register', 'main');
    await s.store.save('register', 'main', { ...body, drawings: body.drawings.map((d) => (numbers.includes(d.number) ? { ...d, status: 'superseded' } : d)) }, version);
  };
  await withdraw('FP-201');
  assert.match(texts(await s.open()), /FP-201 has no current issued revision/);
  const view = await drop('FP-201');
  assert.equal(view.result.verdict, 'pass', texts(view));
  assert.equal(view.dropped[0].label, 'FP-201 Rev C');
  await loadRegister(s.store, DEMO_REV_D, '2026-12-22');
  assert.equal((await s.release()).result, false);
  assert.ok((await s.open()).drawings.some((d) => d.number === 'FP-201' && d.revision === 'D'));
  await withdraw('FP-201', 'FP-105');
  await drop('FP-201');
  assert.match(texts(await drop('FP-105')), /needs 1 drawing, found 0/);
});

test('two people opening a pack at once both get it, and an edit is never retried', async () => {
  const s = await site();
  await s.assembled();
  const views = await Promise.all([s.open(), s.open()]);
  assert.deepEqual(views.map((v) => v.result.verdict), ['pass', 'pass']);
  const { save } = s.store;
  let saves = 0;
  s.store.save = async () => { saves += 1; throw new ConflictError(); };
  await assert.rejects(s.open(), ConflictError);
  assert.equal(saves, 2);
  await assert.rejects(s.assembled(), ConflictError);
  assert.equal(saves, 3);
  s.store.save = save;
});

test('a changed window reaches the open field record, survives a save made at the same time, and leaves an accepted one alone', async () => {
  const s = await site();
  await s.assembled();
  const longer = { ...details, end: '2026-12-22 18:00' };
  const window = { start: '2026-12-22T10:00:00.000Z', end: '2026-12-22T16:00:00.000Z' };
  await s.store.save('evidence', 'WO-31', { issueId: '10031', status: 'checking', window, timeZone: 'Europe/London', claims: {} }, 0);
  const save = s.store.save;
  let raced = false;
  s.store.save = async (kind, id, body, version) => {
    if (kind === 'evidence' && !raced) {
      raced = true;
      const found = await s.store.get(kind, id);
      await save(kind, id, { ...found.body, status: 'submitted', claims: { attest: { text: 'kept' } } }, found.version);
    }
    return save(kind, id, body, version);
  };
  await s.change(longer);
  let { body, version } = await s.store.get('evidence', 'WO-31');
  assert.deepEqual([body.window.end, body.status, body.claims.attest.text], ['2026-12-22T18:00:00.000Z', 'checking', 'kept']);
  assert.deepEqual(s.queued, ['WO-31'], 'it was already waiting for review, so it is checked again');
  await save('evidence', 'WO-31', { ...body, status: 'accepted' }, version);
  await s.assembled();
  assert.equal((await s.store.get('evidence', 'WO-31')).body.window.end, '2026-12-22T18:00:00.000Z');
});

test('saving the details checks evidence again when the window moved during review, or when complete evidence was rejected', async () => {
  const claims = Object.fromEntries(fire.recipes.restored.map((r) => [r.id, { itemId: r.id }]));
  const { attest, ...partial } = claims;
  const longer = { ...details, end: '2026-12-22 18:00' };
  for (const [status, sent, payload, after] of [
    ['submitted', claims, longer, 'checking'], ['submitted', claims, details, 'submitted'], ['open', {}, longer, 'open'],
    ['rejected', claims, details, 'checking'], ['rejected', partial, longer, 'rejected'], ['returned', partial, longer, 'returned'],
    ['checking', claims, details, 'checking'], ['accepted', claims, longer, 'accepted'],
  ]) {
    const s = await site();
    await s.assembled();
    const window = { start: '2026-12-22T10:00:00.000Z', end: '2026-12-22T16:00:00.000Z' };
    await s.store.save('evidence', 'WO-31', { issueId: '10031', status, outcome: 'restored', window, timeZone: 'Europe/London', claims: sent }, 0);
    await s.change(payload);
    assert.equal((await s.store.get('evidence', 'WO-31')).body.status, after, `${status} ${payload.end}`);
    assert.deepEqual(s.queued, after === 'checking' ? ['WO-31'] : [], `${status} ${payload.end}`);
  }
});

test('opening the pack makes one permission check, tells whether evidence waits, and shows the verdict when that cannot be read', async () => {
  const s = await site({ demoStatus: () => ({ demoMode: false }) });
  assert.equal((await s.open()).evidence, null);
  await s.assembled();
  await s.store.save('evidence', 'WO-31', { issueId: '10031', status: 'submitted', claims: {} }, 0);
  s.asked.length = 0;
  const view = await s.open();
  assert.deepEqual([view.evidence, view.demo, view.result.verdict], ['submitted', { demoMode: false }, 'pass']);
  assert.equal(s.asked.filter((a) => a.includes('mypermissions')).length, 1);
  assert.equal(s.asked.length, 3, 'permission, project with reporter, and approval');

  const { get } = s.store;
  s.store.get = async (kind, id) => { if (kind === 'evidence') throw new Error('down'); return get(kind, id); };
  const partial = await s.open();
  assert.deepEqual([partial.evidence, partial.result.verdict], ['unknown', 'pass']);
});

test('closed work is reported with its date and its own open gaps, and the release check still refuses it once the window has passed', async () => {
  const s = await site();
  await s.assembled();
  const gap = (issueId, status) => ({ issueId, status, assetKey: 'CV-3', type: 'impairment', actual: 'Valve shut', workOrderKey: 'WO-31' });
  await s.store.save('evidence', 'WO-31', { issueId: '10031', status: 'submitted', claims: {} }, 0);
  s.clock.at = '2026-12-22T17:00:00Z';
  const before = await s.open();
  assert.deepEqual([before.evidence, before.closedAt, before.openGaps], ['submitted', null, 0]);
  assert.match(texts(before), /window has already ended/);

  const { version, body } = await s.store.get('evidence', 'WO-31');
  await s.store.save('evidence', 'WO-31', { ...body, status: 'accepted', acceptedAt: '2026-12-22T15:30:00Z' }, version);
  const closed = await s.open();
  assert.deepEqual([closed.evidence, closed.closedAt, closed.openGaps], ['accepted', '2026-12-22T15:30:00Z', 0]);
  assert.deepEqual(closed.result, before.result, 'the release check does not change');
  assert.equal((await s.release()).result, false);

  // Another work order's gap and a closed one do not count.
  for (const [id, g] of [['GAP-1', gap('10031', 'open')], ['GAP-2', gap('10031', 'closed')], ['GAP-3', gap('10099', 'open')]]) await s.store.save('gap', id, g, 0);
  assert.equal((await s.open()).openGaps, 1);
  const { list } = s.store;
  s.store.list = async (...args) => ({ ...(await list(...args)), truncated: true });
  assert.equal((await s.open()).openGaps, null);
});

test('closed work counts the as-built updates it still owes, and only closed work reads them', async () => {
  const s = await site();
  await s.assembled();
  const { list } = s.store;
  let reads = 0;
  s.store.list = (kind) => { if (kind === 'update') reads += 1; return list(kind); };
  const record = { issueId: '10031', claims: {}, acceptedAt: '2026-12-22T15:30:00Z' };
  await s.store.save('evidence', 'WO-31', { ...record, status: 'submitted' }, 0);
  await s.open();
  assert.equal(reads, 0);

  await s.store.save('evidence', 'WO-31', { ...record, status: 'accepted' }, (await s.store.get('evidence', 'WO-31')).version);
  const owed = async () => { const { openGaps, owedUpdates } = await s.open(); return [openGaps, owedUpdates]; };
  const update = (issueId, status) => ({ issueId, status, workOrderKey: 'WO-31', assetKey: 'CV-3', title: 'As-built owed: FP-201' });
  // Another work order's update and a closed one do not count.
  await s.store.save('update', 'AB-1', update('10099', 'open'), 0);
  await s.store.save('update', 'AB-2', update('10031', 'closed'), 0);
  assert.deepEqual(await owed(), [0, 0]);
  assert.equal(reads, 1);
  await s.store.save('update', 'AB-3', update('10031', 'open'), 0);
  assert.deepEqual(await owed(), [0, 1]);
  await s.store.save('gap', 'GAP-1', { issueId: '10031', status: 'open', assetKey: 'CV-3', type: 'impairment', actual: 'Valve shut', workOrderKey: 'WO-31' }, 0);
  assert.deepEqual(await owed(), [1, 1]);

  for (const broken of [async () => { throw new Error('down'); }, async (kind) => ({ ...(await list(kind)), truncated: true })]) {
    s.store.list = (kind) => (kind === 'update' ? broken(kind) : list(kind));
    const view = await s.open();
    assert.deepEqual([view.evidence, view.openGaps, view.owedUpdates], ['accepted', 1, null]);
  }
});

test('before the permission check has passed, nothing is written and only the list of projects is read', async () => {
  const s = await site();
  await s.assembled();
  s.jira.permissions = [];
  s.asked.length = 0;
  const touched = [];
  for (const name of ['get', 'list', 'save']) s.store[name] = async (kind) => { touched.push(`${name} ${kind}`); };
  await assert.rejects(s.open(), /permission/);
  assert.deepEqual([touched, s.asked.length], [['get projects'], 2]);
});

test('a failed read of the approval keeps the last snapshot and is never taken for "not approved"', async () => {
  for (const fail of ['/approval']) {
    const s = await site();
    await s.assembled();
    const before = await s.store.get('pack', '10031');
    s.jira.fail = fail;
    const view = await s.open();
    assert.deepEqual([view.approvalUnread, view.result.verdict], [true, 'pass']);
    assert.deepEqual(await s.store.get('pack', '10031'), before);
    assert.deepEqual(await s.release(), { result: true });
    // Saving the same details again must not lose the approval either.
    await s.assembled();
    assert.deepEqual(await s.release(), { result: true });
  }
});

test('with no snapshot to fall back on, an unread approval blocks, also in demo mode', async () => {
  const s = await site({ demoMode: true });
  s.jira.fail = '/approval';
  const view = await s.assembled();
  assert.deepEqual([view.approvalUnread, view.result.verdict], [true, 'blocked']);
  assert.equal((await s.store.get('pack', '10031')).body.snapshot, null, 'an unread approval is not saved as none');
  assert.equal((await s.release()).result, false);
  s.jira.fail = null;
  assert.equal((await s.open()).result.verdict, 'pass');
  assert.deepEqual(await s.release(), { result: true });
});

test('details changed since the form was opened are not overwritten', async () => {
  const s = await site();
  const opened = (await s.assembled()).details.updatedAt;
  s.clock.at = '2026-12-22T08:31:00Z';
  const save = (end, updatedAt) => s.handlers.saveDetails({ payload: { ...details, end, updatedAt }, context });
  assert.equal((await save('2026-12-22 17:00', opened)).details.local.end, '2026-12-22 17:00');
  assert.match((await save('2026-12-22 18:00', opened)).error, /Someone else saved these details/);
  assert.match((await save('2026-12-22 18:00', undefined)).error, /Someone else saved these details/);
  assert.equal((await s.open()).details.local.end, '2026-12-22 17:00');
});

test('someone who may only look does not get the contractor list', async () => {
  const s = await site();
  assert.ok((await s.assembled()).choices.length);
  s.jira.permissions = ['BROWSE_PROJECTS'];
  assert.deepEqual((await s.open()).choices, []);
});

test('someone who may only look sees that a certificate blocks, not whose or which, and the same verdict', async () => {
  const s = await site();
  await s.assembled();
  const { body, version } = await s.store.get('people', 'main');
  const people = body.people.map((p) => (p.id === 'P-SAM' ? { ...p, certificates: p.certificates.map((c) => ({ ...c, number: 'SECRET-9', expires: '2026-12-01' })) } : p));
  await s.store.save('people', 'main', { ...body, people }, version);
  const editor = (await s.open()).result;
  assert.match(texts({ result: editor }), /SECRET-9/);
  s.jira.permissions = ['BROWSE_PROJECTS'];
  const viewer = (await s.open()).result;
  assert.doesNotMatch(JSON.stringify(viewer), /SECRET|P-SAM/i);
  assert.match(viewer.message, /A certificate problem/);
  assert.deepEqual([viewer.verdict, viewer.ok, viewer.blocks.length], [editor.verdict, editor.ok, editor.blocks.length]);
  assert.match((await s.release()).errorMessage, /SECRET-9/, 'the validator says it in full');
});

const OFF = 'Catena is off in this space.';

test('in a project that is off every call is refused, nothing is shown or saved, and turning it on needs a Jira administrator', async () => {
  const s = await site();
  s.jira.project = OTHER;
  s.jira.permissions = ['BROWSE_PROJECTS', 'EDIT_ISSUES', 'ADMINISTER_PROJECTS'];
  assert.deepEqual(await s.open(), { off: true, canTurnOn: false });
  const refused = { message: OFF };
  await assert.rejects(s.assembled(), refused);
  for (const name of ['swapDrawing', 'relinkProcedure', 'dropLink', 'override', 'graph']) {
    await assert.rejects(s.handlers[name]({ payload: { ...details, projectId: PROJECT.id }, context }), refused, name);
  }
  assert.equal(await s.store.get('pack', '10031'), null);

  // A project the person made for themselves still needs a Jira administrator.
  await assert.rejects(s.handlers.turnOn({ context }), /permission/);
  assert.deepEqual((await listProjects(s.store)).map((p) => p.id), [PROJECT.id]);
  s.jira.permissions.push('ADMINISTER');
  assert.deepEqual(await s.open(), { off: true, canTurnOn: true });
  assert.equal((await s.handlers.turnOn({ payload: { projectId: '999' }, context })).details, null);
  const [, mine] = await listProjects(s.store);
  assert.deepEqual([mine.id, mine.key, mine.by], [OTHER.id, OTHER.key, 'priya'], 'the project comes from Jira');
  assert.equal((await s.handlers.turnOn({ context })).canEdit, true, 'twice does no harm');
  assert.equal((await listProjects(s.store)).length, 2);

  await turnOff(s.store, OTHER.id);
  assert.equal((await s.open()).off, true);
  s.jira.permissions = [];
  await assert.rejects(s.open(), /permission/, 'someone who cannot see the work order is not told that it is off');
});

test('release is refused in a project that is off, or when the project or the list cannot be read', async () => {
  const s = await site();
  await s.assembled();
  assert.deepEqual(await s.release(), { result: true });
  // Moved to a project that is off: refused, and back as it was once that project is on.
  s.jira.project = OTHER;
  const off = await s.release();
  assert.equal(off.result, false);
  assert.match(off.errorMessage, /off in this space.*Jira administrator/);
  await enable(s.store, OTHER);
  assert.deepEqual(await s.release(), { result: true });

  s.jira.fail = 'fields=project';
  assert.match((await s.release()).errorMessage, /could not check/);
  await assert.rejects(s.open(), /permission/);
  s.jira.fail = null;
  const { get } = s.store;
  s.store.get = async (kind, id) => { if (kind === 'projects') throw new Error('down'); return get(kind, id); };
  assert.match((await s.release()).errorMessage, /could not check/);
  await assert.rejects(s.open(), /down/);
});

test('a new install has no project on', async () => {
  const store = createStore(sqliteSql());
  assert.deepEqual(await listProjects(store), []);
});

test('Jira Assets fills in one known asset, names only the open work this person may see, and never changes the pack', async () => {
  let answer = { assets: [{ label: 'cv-3', objectKey: 'BLDG-1' }], orders: ['WO-2', 'WO-3', 'WO-4'], error: null };
  const s = await site({ graphTimeout: 20, readAssets: async () => (typeof answer === 'function' ? answer() : answer) });
  const issue = (id, key, status = 'new') => ({ id, key, fields: { summary: `About ${key}`, project: s.jira.project, status: { statusCategory: { key: status } } } });
  s.jira.issues = [issue('2', 'WO-2'), issue('3', 'WO-3', 'done')];
  const read = () => s.handlers.assets({ context });
  const out = await read();
  assert.deepEqual([out.state, out.suggested, out.items[0].key, out.orders, out.finished, out.errors],
    ['found', 'CV-3', 'CV-3', [{ key: 'WO-2', summary: 'About WO-2' }], 1, []]);
  assert.equal(await s.store.get('pack', '10031'), null);

  const suggested = async (assets, error = null) => { answer = { assets, orders: [], error }; const r = await read(); return [r.state, r.suggested]; };
  assert.deepEqual(await suggested([{ label: 'Valve, north', objectKey: 'BLDG-1' }]), ['found', null], 'no drawing knows it');
  assert.deepEqual(await suggested([{ label: 'CV-3', objectKey: 'B-1' }, { label: 'CV-5', objectKey: 'B-2' }]), ['found', null], 'two assets');
  assert.deepEqual(await suggested([{ label: 'CV-3', objectKey: 'B-1' }], 'cut off'), ['found', null]);
  assert.deepEqual(await suggested([]), ['none', null]);
  assert.deepEqual(await suggested([], 'refused'), ['not-connected', null]);
  answer = () => new Promise(() => {});
  assert.equal((await read()).state, 'not-connected');
  s.jira.permissions = [];
  await assert.rejects(read());
});

test('a superseded drawing comes with the address and date of both revisions, and says nothing it does not know', async () => {
  const { drawingsSource } = await import('../../src/pack/sources.js');
  const at = (revision, status, issuedDate) => ({ number: 'P-1', title: 'Plan', revision, status, issuedDate, url: `https://x.test/${revision}`, assetKeys: ['CV-3'] });
  const register = { drawings: [at('A', 'superseded', '2026-01-02'), at('B', 'issued', '2026-03-04')] };
  const [d] = drawingsSource(register, 'CV-3', { 'P-1': 'a' }).items;
  assert.deepEqual([d.url, d.issuedDate, d.currentRevision, d.currentUrl, d.currentIssuedDate], ['https://x.test/A', '2026-01-02', 'B', 'https://x.test/B', '2026-03-04']);
  const [gone] = drawingsSource({ drawings: [at('A', 'superseded', '2026-01-02')] }, 'CV-3', { 'P-1': 'A' }).items;
  assert.deepEqual([gone.currentRevision, gone.currentUrl, gone.currentIssuedDate], [null, null, null]);
  const [lost] = drawingsSource({ drawings: [at('B', 'issued', '2026-03-04')] }, 'CV-3', { 'P-1': 'A' }).items;
  assert.deepEqual([lost.revision, lost.url, lost.currentUrl], ['A', undefined, 'https://x.test/B']);
});
