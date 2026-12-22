import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createConnector } from '../../src/graph/connector.js';
import { MAX_DESCRIPTION, currentRevisions, designId, toDesignObject } from '../../src/graph/design.js';
import { LINKED_DESIGNS_QUERY, SHARED_ASSETS_QUERY, SHARED_DRAWINGS_QUERY, readLinkedAssets, readLinkedDesigns, readSharedDrawings } from '../../src/graph/links.js';
import { createStore } from '../../src/storage/documents.js';
import { sqliteSql } from '../storage/sqlite.js';
import { memoryKvs } from './kvs.js';

const drawing = {
  number: 'FP-201', title: 'Level 2', revision: 'C', status: 'issued',
  issuedDate: '2025-09-02', url: 'https://example.com/d', assetKeys: ['CV-3'],
};

function setup(response = { success: true }, register = [drawing]) {
  const store = new Map();
  const writes = [];
  const kvs = memoryKvs(store);
  let time = Date.parse('2026-12-22T09:00:00Z');
  const graph = { setObjects: async (r) => (writes.push(r), response) };
  return { store, kvs, writes, connector: createConnector({ kvs, store: createStore(sqliteSql()), graph, register: async () => register, now: () => new Date(time += 1000) }) };
}

test('design object carries revision and status and a storage-safe id', () => {
  const object = toDesignObject(drawing, { now: new Date(), current: new Map() });
  assert.equal(object.schemaVersion, '2.0');
  assert.match(object.displayName, /FP-201 Rev C \[issued\]/);
  assert.equal(object.associations, undefined);
  assert.match(designId({ number: 'A /1.b', revision: '0' }), /^[\w-]+$/);
});

const text = (d, register = [d]) => toDesignObject(d, { now: new Date(), current: currentRevisions(register) }).description;
const old = { ...drawing, status: 'superseded', assetKeys: ['CV-3', 'CV-4'] };
const newer = { ...drawing, number: 'fp-201', revision: 'E' };

test('the description names the assets, and the revision that replaced a superseded one only when the register has it', () => {
  assert.equal(text(drawing), 'Drawing: FP-201 | Revision: C | Status: issued | Issued: 2025-09-02 | Assets: CV-3');
  assert.equal(text(old, [old, newer]), 'Drawing: FP-201 | Revision: C | Status: superseded | Issued: 2025-09-02 | Superseded by: Rev E | Assets: CV-3, CV-4');
  for (const register of [[old], [old, { ...newer, status: 'superseded' }], [old, { ...newer, number: 'FP-202' }]]) {
    assert.doesNotMatch(text(old, register), /Superseded by/);
  }
});

test('a long list of assets is cut on a whole key and says how many more there are', () => {
  const assetKeys = Array.from({ length: 50 }, (_, i) => `${'PUMP-'.repeat(12)}${i + 10}`);
  const cut = text({ ...old, assetKeys }, [old, newer]);
  const [, keys, more] = /Superseded by: Rev E \| Assets: (.+) and (\d+) more$/.exec(cut);
  const shown = keys.split(', ');
  assert.deepEqual(shown, assetKeys.slice(0, shown.length));
  assert.equal(shown.length + Number(more), 50);
  assert.ok(cut.length <= MAX_DESCRIPTION && cut.length > MAX_DESCRIPTION - 70, String(cut.length));
  assert.match(text({ ...old, assetKeys: assetKeys.slice(0, 5) }), /14$/, 'a list that fits is whole');
});

test('the register and a work order write the same object for the same drawing', async () => {
  const register = [old, newer];
  for (const given of [[], [{ registered: register }]]) {
    const { connector, writes } = setup({ success: true }, register);
    await connect(connector);
    await connector.link([old], 'WO-1', ...given);
    await connector.publishRegister();
    const [, linked, published] = writes.map((w) => w.objects.find((o) => o.id === designId(old)));
    const same = ({ updateSequenceNumber, associations, ...rest }) => ({ ...rest, issues: associations.set });
    assert.deepEqual(same(linked), same(published));
    assert.match(linked.description, /Superseded by: Rev E/);
  }
});

test('a work order that has just read the register does not read it again', async () => {
  let reads = 0;
  const connector = createConnector({
    store: createStore(sqliteSql()), kvs: memoryKvs(new Map([['graph:connection', { connectionId: 'c1' }]])),
    graph: { setObjects: async () => ({ success: true }) }, register: async () => { reads += 1; return [old, newer]; },
  });
  await connector.link([old], 'WO-1', { registered: [old, newer] });
  assert.equal(reads, 0);
  await connector.publishRegister();
  assert.equal(reads, 1);
});

const second = { ...drawing, number: 'FP-105' };
const connect = (connector, connectionId = 'c1') => connector.onConnectionChange({ action: 'CREATED', connectionId });

test('connect publishes the register, links resend the whole set and leave the count alone', async () => {
  const { connector, writes } = setup({ success: true }, [drawing, second]);
  assert.deepEqual(await connect(connector), { success: true });
  await connector.link([drawing], 'WO-1');
  await connector.link([drawing], 'WO-2');
  assert.deepEqual(writes.at(-1).objects[0].associations.set[0].values, ['WO-1', 'WO-2']);
  assert.equal((await connector.status()).count, 2);
  assert.equal((await connector.linkedTo('WO-1')).length, 1);
});

test('while the demo is being cleared, only the drawings of the site itself are written', async () => {
  const store = new Map([['graph:connection', { connectionId: 'c1' }]]);
  const writes = [];
  const connector = createConnector({
    store: createStore(sqliteSql()), kvs: memoryKvs(store),
    graph: { setObjects: async (r) => (writes.push(r), { success: true }) }, register: async () => [], clearing: async () => true,
  });
  const demo = { ...drawing, url: 'https://site.test/?catenaDemoDrawing=FP-201-C' };
  for (const result of [await connector.publish([demo]), await connector.link([demo], 'WO-1')]) assert.match(result.error, /being cleared/);
  assert.deepEqual([writes.length, store.size], [0, 1]);
  assert.equal((await connector.publish([drawing])).ok, true);
});

test('refused: unknown events, writes before Connect, rejected objects, unreadable register', async () => {
  const { connector, writes } = setup({ success: true, results: { rejected: [{}] } });
  assert.equal((await connector.onConnectionChange({ action: 'OTHER', connectionId: 'c1' })).success, false);
  assert.equal((await connector.onConnectionChange({ action: 'CREATED' })).success, false);
  assert.equal((await connector.publishRegister()).ok, false);
  assert.equal(writes.length, 0);
  assert.equal((await connect(connector)).success, false);
  assert.ok((await connector.status()).error);
  const broken = createConnector({
    kvs: { get: async () => ({ connectionId: 'c1' }), set: async () => {} },
    graph: {},
    register: async () => { throw new Error('no table'); },
  });
  assert.equal((await broken.publishRegister()).ok, false);
});

test('disconnect forgets only the matching connection', async () => {
  const { connector } = setup();
  await connect(connector);
  await connector.onConnectionChange({ action: 'DELETED', connectionId: 'other' });
  assert.ok(await connector.status());
  await connector.onConnectionChange({ action: 'DELETED', connectionId: 'c1' });
  assert.equal(await connector.status(), null);
});

const node = (externalId) => ({ node: { externalId } });
const read = (body, expected = [], ok = true) =>
  readLinkedDesigns({
    requestGraph: async () => ({ ok, status: ok ? 200 : 401, json: async () => body }),
    cloudId: 'x', issueId: '1', expected,
  });
const edges = (list, pageInfo) => ({ data: { jiraWorkItemLinkedExternalDesigns: { edges: list, pageInfo } } });

test('source states fail closed', async () => {
  assert.equal((await read(edges([node('a')]), ['a'])).state, 'found');
  assert.equal((await read(edges([]))).state, 'none');
  assert.equal((await read(edges([]), ['a'])).state, 'incomplete');
  assert.equal((await read(edges([node('a')]), ['a', 'b'])).state, 'incomplete');
  assert.equal((await read({ errors: [{}], ...edges([]) })).state, 'not-connected');
  assert.equal((await read({ data: null })).state, 'not-connected');
  assert.equal((await read(edges([]), [], false)).state, 'not-connected');
});

test('a design of another app never stands in for a drawing, and ids that do not match are never a pass', async () => {
  const lost = await read(edges([node('a'), node('figma')]), ['a', 'b']);
  assert.equal(lost.state, 'incomplete');
  assert.match(lost.error, /shows 1 of 2 linked/);
  // The graph may give ids in a form nobody has seen yet, or leave them out.
  for (const list of [[node('ari:x/a'), node('ari:x/b')], [node('A'), node(undefined)], [{ node: null }, { node: {} }]]) {
    const out = await read(edges(list), ['a', 'b']);
    assert.equal(out.state, 'incomplete');
    assert.match(out.error, /ids did not match/);
  }
  assert.equal((await read(edges([node('figma'), node('b'), node('a')]), ['a', 'b'])).state, 'found');
});

test('more than one page is followed; a list that never ends is not a full one', async () => {
  const pages = (last) => async (query, { after }) => {
    const n = Number(after ?? 0) + 1;
    return { ok: true, json: async () => edges([{ node: { n } }], { hasNextPage: n < last, endCursor: String(n) }) };
  };
  const go = (last) => readLinkedDesigns({ requestGraph: pages(last), cloudId: 'x', issueId: '1', expected: [] });
  const two = await go(2);
  assert.deepEqual([two.state, two.items.length], ['found', 2]);
  assert.equal((await go(1000)).state, 'not-connected');
});

test('a pack that has not changed is not written again, and anything that could have changed the graph writes it', async () => {
  const register = [drawing, second];
  const { connector, kvs, writes } = setup({ success: true }, register);
  await connect(connector);
  const wrote = async (act) => { const before = writes.length; await act(); return writes.length - before; };
  const link = (drawings = register, key = 'WO-1') => () => connector.link(drawings, key);
  assert.equal(await wrote(link()), 1);
  kvs.calls.length = 0;
  assert.equal(await wrote(link()), 0);
  assert.deepEqual(kvs.calls, ['batchGet'], 'one read, no write');
  // The title, a second work order on one drawing, a register publish, a new connection.
  register[0] = { ...drawing, title: 'Level 2, east' };
  assert.equal(await wrote(link()), 1);
  assert.equal(await wrote(link([drawing], 'WO-2')), 1);
  assert.equal(await wrote(link()), 1);
  await connector.publishRegister();
  assert.equal(await wrote(link()), 1);
  await connect(connector, 'c2');
  assert.equal(await wrote(link()), 1);
  await connector.writeAgain('WO-1');
  assert.equal(await wrote(link()), 1);
  assert.equal(await wrote(link()), 0);
});

test('after a failed write or a removal, the next open writes', async () => {
  const response = { success: false };
  const { connector, writes, kvs } = setup(response);
  await connect(connector);
  assert.equal((await connector.link([drawing], 'WO-1')).ok, false);
  response.success = true;
  assert.equal((await connector.link([drawing], 'WO-1')).ok, true);
  const before = writes.length;
  await connector.link([drawing], 'WO-1');
  assert.equal(writes.length, before);
  kvs.data.delete('graph:connection'); // nothing to remove from, only the links are forgotten
  await connector.remove([drawing]);
  assert.equal(kvs.data.has('graph:written:WO-1'), false);
});

test('a link that could not be read in a batch is read again, never written as no links', async () => {
  const many = Array.from({ length: 60 }, (_, i) => ({ ...drawing, number: `FP-${i}` }));
  const { connector, writes, kvs } = setup({ success: true }, many);
  await connect(connector);
  const key = `graph:links:${designId(many[40])}`;
  kvs.data.set(key, ['WO-1']); // as an earlier version of the app left it
  kvs.failing.add(key);
  kvs.calls.length = 0;
  await connector.publishRegister();
  assert.equal(kvs.calls.filter((c) => c === 'batchGet').length, 3, '60 drawings, 25 to a call');
  assert.equal(writes.at(-1).objects.length, 60);
  assert.deepEqual(writes.at(-1).objects[40].associations.set[0].values, ['WO-1']);
  assert.equal(writes.at(-1).objects[41].associations, undefined);
  kvs.get = async (k) => { if (k === key) throw new Error('429'); return kvs.data.get(k); };
  const before = writes.length;
  assert.equal((await connector.publishRegister()).ok, false);
  assert.equal(writes.length, before, 'still unreadable: nothing is written');
});

test('a publish that is cut off leaves a note on the card', async () => {
  const { connector, kvs } = setup();
  await connect(connector);
  kvs.batchGet = () => new Promise(() => {});
  connector.publishRegister();
  await new Promise((r) => setTimeout(r, 5));
  assert.match((await connector.status()).error, /did not finish/);
});

test('the graph query is named the way the graph demands', () => {
  for (const query of [LINKED_DESIGNS_QUERY, SHARED_ASSETS_QUERY, SHARED_DRAWINGS_QUERY]) assert.match(query, /^\s*query [a-z]{3,}_[a-z]{4,}\(/i);
});

const revB = { ...drawing, revision: 'B', status: 'superseded' };
const row = (design, key, { id = `ari:cloud:jira:x:issue/${key}` } = {}) => ({
  node: {
    columns: [
      { key: 'design', value: { id: 'd', data: { externalId: typeof design === 'string' ? design : designId(design), displayName: 'graph text' } } },
      { key: 'other', value: { id, data: { key } } },
    ],
  },
});
const shared = (pages, sent = []) => readSharedDrawings({
  requestGraph: async (query, variables) => {
    sent.push(variables);
    const page = pages[Number(variables.after ?? 0)];
    if (page instanceof Error) throw page;
    if (!Array.isArray(page)) return { ok: true, json: async () => page };
    const next = sent.length < pages.length;
    return { ok: true, json: async () => ({ data: { customQuery: { edges: page, pageInfo: { hasNextPage: next, endCursor: next ? String(sent.length) : null } } } }) };
  },
  queryKey: 'q1', cloudId: 'x', issueId: '1', issueKey: 'WO-1', register: [drawing, second, revB],
});

test('shared drawings are grouped by work order, without repeats or the work order itself', async () => {
  const out = await shared([[
    row(drawing, 'WO-2'), row(second, 'WO-2'), row(drawing, 'WO-2'), row(revB, 'WO-3'),
    row(drawing, 'WO-1'), row(drawing, 'OLD-9', { id: 'ari:cloud:jira:x:issue/1' }),
  ]]);
  assert.equal(out.error, null);
  assert.deepEqual(out.items, [
    { key: 'WO-2', drawings: [{ number: 'FP-201', revision: 'C', superseded: false }, { number: 'FP-105', revision: 'C', superseded: false }] },
    { key: 'WO-3', drawings: [{ number: 'FP-201', revision: 'B', superseded: true }] },
  ]);
});

test('short and empty pages are followed while there are more, and a list that never ends is not a full one', async () => {
  const sent = [];
  const out = await shared([[row(drawing, 'WO-2')], [], [row(second, 'WO-3')]], sent);
  assert.deepEqual([out.error, out.items.map((i) => i.key)], [null, ['WO-2', 'WO-3']]);
  assert.deepEqual(sent.map((v) => v.after), [null, '1', '2']);
  assert.deepEqual(sent[2], { queryKey: 'q1', queryParams: { id: 'ari:cloud:jira:x:issue/1' }, after: '2' });
  const endless = await shared(Array(50).fill([row(drawing, 'WO-2')]));
  assert.match(endless.error, /Incomplete/);
});

test('a refused or broken shared read says so, and keeps the rows it has', async () => {
  const refusal = { data: { customQuery: null }, errors: [{ message: 'no', extensions: { code: 'QUERY_NOT_FOUND' } }] };
  for (const bad of [refusal, { data: null }, new Error('network')]) {
    assert.ok((await shared([bad])).error);
    const half = await shared([[row(drawing, 'WO-2')], bad]);
    assert.deepEqual([half.items.length, Boolean(half.error)], [1, true]);
  }
  assert.deepEqual(await shared([[]]), { items: [], error: null });
  await assert.rejects(shared([Object.assign(new Error('x'), { name: 'NEEDS_AUTHENTICATION_ERR' })]), { name: 'NEEDS_AUTHENTICATION_ERR' });
});

test('a bad key, a bad row and a design of another app are skipped, and only the number of empty rows is logged', async (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  const hidden = row(drawing, 'WO-8');
  hidden.node.columns[1].value.data = null;
  const bad = ['javascript:alert(1)', '../x-1', 'WO-2/..', 'wo-2', '', null, ['WO-2'], 7].map((key) => row(drawing, key));
  assert.deepEqual((await shared([[...bad, row('figma-1', 'WO-4'), row(drawing, 'WO-6')]])).items.map((i) => i.key), ['WO-6']);
  assert.equal(warn.mock.callCount(), 0);
  const out = await shared([[hidden, null, { node: null }, { node: { columns: 'x' } }, { node: { columns: [null, { key: 'other', value: null }] } }, row(drawing, 'WO-6')]]);
  assert.deepEqual(out.items.map((i) => i.key), ['WO-6']);
  assert.deepEqual(warn.mock.calls.map((c) => c.arguments), [['Graph rows without data', { rows: 5 }]]);
});

test('linked assets are listed once, with the other work orders on them and never this one', async () => {
  const cell = (label, key, id = `ari:${key}`) => ({ node: { columns: [
    { key: 'object', value: { id: `o:${label}`, data: { label, objectKey: 'BLDG-1' } } }, { key: 'other', value: { id, data: { key } } },
  ] } });
  const read = (body) => readLinkedAssets({ cloudId: 'x', issueId: '1', issueKey: 'WO-1', requestGraph: async () => ({ ok: true, json: async () => body }) });
  const rows = (edges) => ({ data: { customQuery: { edges, pageInfo: { hasNextPage: false } } } });
  const out = await read(rows([cell('CV-3', 'OLD-1', 'ari:cloud:jira:x:issue/1'), cell('CV-3', 'WO-1'), cell('CV-3', 'WO-2'), cell('CV-3', 'WO-2'),
    cell('CV-3', '../x'), cell(null, 'WO-9'), null, { node: { columns: 'x' } }]));
  assert.deepEqual([out.assets.map((a) => a.label), out.orders, out.error], [['CV-3'], ['WO-2'], null]);
  assert.deepEqual(await read(rows([])), { assets: [], orders: [], error: null });
  assert.ok((await read({ errors: [{ message: 'no' }] })).error);
});

// A graph that keeps what was written. As documented, a set of associations replaces the one before it; without one the old stays.
function keeping(register) {
  const kvs = memoryKvs(new Map([['graph:connection', { connectionId: 'c1' }]]));
  const linked = new Map();
  const state = { down: false };
  const graph = {
    setObjects: async ({ objects }) => {
      if (state.down) return { success: false };
      for (const o of objects) if (o.associations) linked.set(o.id, o.associations.set[0].values);
      return { success: true };
    },
    deleteObjectsByExternalId: async ({ externalIds }) => { externalIds.forEach((id) => linked.delete(id)); return { success: true }; },
  };
  const store = createStore(sqliteSql());
  const connector = createConnector({ kvs, store, graph, register: async () => register });
  const both = async (d) => [(await connector.linksOf([designId(d)])).get(designId(d)), linked.get(designId(d)) ?? []];
  return { connector, kvs, store, state, both };
}
const other = { ...drawing, number: 'FP-302' };
const site = [old, newer, second, other];

test('a drawing number that left the pack loses the work order at every revision, a revision swapped inside the pack keeps it', async () => {
  const { connector, both } = keeping(site);
  await connector.link([old, second], 'WO-1');
  await connector.link([old, second], 'WO-2');
  await connector.link([newer, second], 'WO-2');
  assert.deepEqual(await both(old), [['WO-1', 'WO-2'], ['WO-1', 'WO-2']]);
  assert.deepEqual(await connector.link([other], 'WO-2'), { ok: true, count: 1 });
  // One that others still use, one that nobody uses any more, and the new one.
  assert.deepEqual(await Promise.all([old, second, newer, other].map(both)), [[['WO-1'], ['WO-1']], [['WO-1'], ['WO-1']], [[], []], [['WO-2'], ['WO-2']]]);
  assert.deepEqual(await connector.linkedTo('WO-2'), [designId(other)]);
  // A pack with no drawings left, and a number that is in the pack although the register has lost its revision.
  await connector.link([], 'WO-1', { numbers: ['fp-201'] });
  assert.deepEqual(await Promise.all([old, second].map(both)), [[['WO-1'], ['WO-1']], [[], []]]);
  await connector.link([], 'WO-1');
  assert.deepEqual([await both(old), await connector.linkedTo('WO-1')], [[[], []], []]);
});

test('taking a work order off is finished by the next link, wherever it stopped', async () => {
  for (const stop of ['graph', 1, 2, 3, 4]) {
    const { connector, store, state, both } = keeping(site);
    await connector.link([old, second], 'WO-1');
    await connector.link([old], 'WO-2');
    const { save } = store;
    let saves = 0;
    if (stop === 'graph') state.down = true;
    else store.save = async (...args) => { if ((saves += 1) >= stop) throw new Error('429'); return save(...args); };
    const first = await connector.link([other], 'WO-1').catch(() => ({ ok: false }));
    assert.equal(first.ok, false, stop);
    store.save = save;
    state.down = false;
    assert.equal((await connector.link([other], 'WO-1')).ok, true);
    assert.deepEqual(await Promise.all([old, second, other].map(both)), [[['WO-2'], ['WO-2']], [[], []], [['WO-1'], ['WO-1']]], stop);
    assert.deepEqual(await connector.linkedTo('WO-1'), [designId(other)]);
  }
});

test('without a connection the stored links are still corrected', async () => {
  const { connector, kvs, both } = keeping(site);
  kvs.data.delete('graph:connection');
  await connector.link([old], 'WO-1');
  await connector.link([other], 'WO-1');
  assert.deepEqual([(await both(old))[0], await connector.linkedTo('WO-1')], [[], [designId(other)]]);
});

test('drawings cleared from the register and the graph while a work order was half taken off leave no link behind', async () => {
  const register = [...site];
  const { connector, kvs, state } = keeping(register);
  await connector.link([old], 'WO-1');
  state.down = true;
  await connector.link([other], 'WO-1');
  state.down = false;
  await connector.remove([old]);
  register.splice(0, 1);
  await connector.link([other], 'WO-1');
  assert.deepEqual(await connector.linkedTo('WO-1'), [designId(other)]);
  assert.equal(kvs.data.has(`graph:links:${designId(old)}`), false);
});

test('while the demo is being cleared, a demo drawing that left the pack is not written either', async () => {
  const demo = { ...old, url: 'https://site.test/?catenaDemoDrawing=FP-201-C' };
  const kvs = memoryKvs(new Map([['graph:connection', { connectionId: 'c1' }], ['graph:issue:WO-1', [designId(demo)]]]));
  const writes = [];
  const connector = createConnector({ kvs, store: createStore(sqliteSql()), graph: { setObjects: async (r) => (writes.push(r), { success: true }) }, register: async () => [demo, other], clearing: async () => true });
  assert.match((await connector.link([other], 'WO-1')).error, /being cleared/);
  assert.deepEqual([writes.length, kvs.data.size], [0, 2]);
});

const linksKey = (d) => `graph:links:${designId(d)}`;

test('two people who open work orders on one drawing at once both keep their link, in the graph too', async () => {
  const { connector, both } = keeping(site);
  const keys = Array.from({ length: 6 }, (_, i) => `WO-${i + 1}`);
  await Promise.all(keys.map((key) => connector.link([old, second], key)));
  for (const d of [old, second]) for (const list of await both(d)) assert.deepEqual(list.toSorted(), keys);
  for (const key of keys) assert.deepEqual(await connector.linkedTo(key), [old, second].map(designId));
});

test('a link and an unlink on one drawing at once both hold', async () => {
  const { connector, both } = keeping(site);
  await connector.link([old], 'WO-1');
  await Promise.all([connector.link([old], 'WO-2'), connector.link([other], 'WO-1')]);
  assert.deepEqual(await Promise.all([old, other].map(both)), [[['WO-2'], ['WO-2']], [['WO-1'], ['WO-1']]]);
});

test('lists an earlier version stored keep working, are changed without a step by hand, and never come back', async () => {
  const { connector, kvs, both } = keeping(site);
  kvs.data.set(linksKey(old), ['WO-1', 'WO-2']).set(linksKey(second), ['WO-1'])
    .set('graph:issue:WO-1', [old, second].map(designId)).set('graph:issue:WO-2', [designId(old)]);
  assert.deepEqual([(await both(old))[0], await connector.linkedTo('WO-2')], [['WO-1', 'WO-2'], [designId(old)]]);
  await Promise.all([connector.link([old], 'WO-3'), connector.link([old], 'WO-4')]);
  assert.deepEqual((await both(old)).map((l) => l.toSorted()), Array(2).fill(['WO-1', 'WO-2', 'WO-3', 'WO-4']));
  await connector.link([other], 'WO-1');
  assert.deepEqual(await Promise.all([second, other].map(both)), [[[], []], [['WO-1'], ['WO-1']]]);
  assert.deepEqual(await connector.linkedTo('WO-1'), [designId(other)]);
  await connector.link([second], 'WO-5');
  assert.deepEqual(await both(second), [['WO-5'], ['WO-5']], 'an emptied list can be filled again');
});

test('removing drawings takes both forms of their links away, also one that is added meanwhile', async () => {
  const { connector, kvs, store, both } = keeping(site);
  kvs.data.set(linksKey(old), ['WO-1']).set(linksKey(second), ['WO-1']).set('graph:issue:WO-1', [old, second].map(designId));
  await connector.link([old], 'WO-2');
  const { remove } = store;
  store.remove = async (...args) => { store.remove = remove; await connector.link([old], 'WO-3'); return remove(...args); };
  assert.equal((await connector.remove([old, second])).ok, true);
  for (const d of [old, second]) assert.deepEqual((await both(d))[0], []);
  for (const key of ['WO-1', 'WO-2', 'WO-3']) assert.deepEqual(await connector.linkedTo(key), [], key);
  assert.deepEqual([[...kvs.data.keys()], (await store.list('link')).items], [['graph:connection'], []]);
});

test('links that cannot be read or saved are an error, never no links, and nothing is written', async () => {
  for (const broken of ['getMany', 'save']) {
    const { connector, store, both } = keeping(site);
    await connector.link([old], 'WO-1');
    const real = store[broken];
    store[broken] = async () => { throw new Error('down'); };
    await assert.rejects(connector.link([old], 'WO-2'));
    if (broken === 'getMany') {
      await assert.rejects(connector.linksOf([designId(old)]));
      await assert.rejects(connector.linkedTo('WO-1'));
      assert.equal((await connector.publishRegister()).ok, false);
    }
    store[broken] = real;
    assert.deepEqual(await both(old), [['WO-1'], ['WO-1']]);
  }
});

test('a drawing with a very long number can be linked', async () => {
  const long = { ...drawing, number: 'N'.repeat(200) };
  const { connector, both } = keeping([long]);
  await connector.link([long], 'WO-1');
  assert.deepEqual(await both(long), [['WO-1'], ['WO-1']]);
});

test('the graph gets the newest 500 work orders of a drawing, and Catena keeps them all', async () => {
  const { connector, kvs, both } = keeping(site);
  kvs.data.set(linksKey(old), Array.from({ length: 500 }, (_, i) => `WO-${i + 1}`));
  await connector.link([old], 'WO-501');
  const [stored, inGraph] = await both(old);
  assert.deepEqual([stored.length, inGraph.length, inGraph[0], inGraph.at(-1)], [501, 500, 'WO-2', 'WO-501']);
});

test('after a batch that was rejected or failed the later ones are still written, and the count is what was taken', async () => {
  const many = Array.from({ length: 250 }, (_, i) => ({ ...drawing, number: `FP-${i}` }));
  const cases = [
    [async () => ({ success: true, results: { rejected: [{}, {}] } }), 248, /rejected 2 drawing/],
    [async () => ({ success: false, error: 'no' }), 150, /write failed/],
    [async () => { throw new Error('network'); }, 150, /write failed/],
  ];
  for (const [first, count, error] of cases) {
    const sizes = [];
    const connector = createConnector({
      kvs: memoryKvs(new Map([['graph:connection', { connectionId: 'c1' }]])), store: createStore(sqliteSql()), register: async () => many,
      graph: { setObjects: async ({ objects }) => (sizes.push(objects.length) === 1 ? first() : { success: true }) },
    });
    const result = await connector.publishRegister();
    assert.deepEqual([result.ok, result.count, sizes], [false, count, [100, 100, 50]]);
    assert.match(result.error, error);
    assert.equal((await connector.status()).count, count);
  }
});
