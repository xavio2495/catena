import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createConnector } from '../../src/graph/connector.js';
import { designId, toDesignObject } from '../../src/graph/design.js';
import { readLinkedDesigns } from '../../src/graph/links.js';

const drawing = {
  number: 'FP-201', title: 'Level 2', revision: 'C', status: 'issued',
  issuedDate: '2025-09-02', url: 'https://example.com/d', assetKeys: ['CV-3'],
};

function setup(response = { success: true }, register = [drawing]) {
  const store = new Map();
  const writes = [];
  const kvs = {
    get: async (k) => store.get(k),
    set: async (k, v) => void store.set(k, v),
    delete: async (k) => void store.delete(k),
  };
  const graph = { setObjects: async (r) => (writes.push(r), response) };
  return { store, writes, connector: createConnector({ kvs, graph, register: async () => register }) };
}

test('design object carries revision and status and a storage-safe id', () => {
  const object = toDesignObject(drawing, { now: new Date() });
  assert.match(object.displayName, /FP-201 Rev C \[issued\]/);
  assert.equal(object.associations, undefined);
  assert.match(designId({ number: 'A /1.b', revision: '0' }), /^[\w-]+$/);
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
    kvs: { get: async (k) => store.get(k), set: async (k, v) => void store.set(k, v) },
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

const read = (body, expected = 0, ok = true) =>
  readLinkedDesigns({
    requestGraph: async () => ({ ok, status: ok ? 200 : 401, json: async () => body }),
    cloudId: 'x', issueId: '1', expected,
  });
const edges = (list, pageInfo) => ({ data: { jiraWorkItemLinkedExternalDesigns: { edges: list, pageInfo } } });

test('source states fail closed', async () => {
  assert.equal((await read(edges([{ node: {} }]), 1)).state, 'found');
  assert.equal((await read(edges([]))).state, 'none');
  assert.equal((await read(edges([]), 1)).state, 'not-connected');
  assert.equal((await read(edges([{ node: {} }]), 2)).state, 'not-connected');
  assert.equal((await read({ errors: [{}], ...edges([]) })).state, 'not-connected');
  assert.equal((await read({ data: null })).state, 'not-connected');
  assert.equal((await read(edges([]), 0, false)).state, 'not-connected');
});

test('more than one page is followed; a list that never ends is not a full one', async () => {
  const pages = (last) => async (query, { after }) => {
    const n = Number(after ?? 0) + 1;
    return { ok: true, json: async () => edges([{ node: { n } }], { hasNextPage: n < last, endCursor: String(n) }) };
  };
  const go = (last) => readLinkedDesigns({ requestGraph: pages(last), cloudId: 'x', issueId: '1', expected: 0 });
  const two = await go(2);
  assert.deepEqual([two.state, two.items.length], ['found', 2]);
  assert.equal((await go(1000)).state, 'not-connected');
});
