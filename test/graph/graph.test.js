import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createConnector } from '../../src/graph/connector.js';
import { designId, toDesignObject } from '../../src/graph/design.js';
import { readLinkedDesigns } from '../../src/graph/links.js';

const drawing = {
  number: 'FP-201', title: 'Level 2', revision: 'C', status: 'issued',
  issuedDate: '2025-09-02', url: 'https://example.com/d', assetKeys: ['CV-3'],
};

function setup(response = { success: true }) {
  const store = new Map();
  const writes = [];
  const kvs = {
    get: async (k) => store.get(k),
    set: async (k, v) => void store.set(k, v),
    delete: async (k) => void store.delete(k),
  };
  const graph = { setObjects: async (r) => (writes.push(r), response) };
  return { store, writes, connector: createConnector({ kvs, graph }) };
}

test('design object carries revision and status and a storage-safe id', () => {
  const object = toDesignObject(drawing, { now: new Date() });
  assert.match(object.displayName, /FP-201 Rev C \[issued\]/);
  assert.equal(object.associations, undefined);
  assert.match(designId({ number: 'A /1.b', revision: '0' }), /^[\w-]+$/);
});

test('connect writes drawings, later links resend the whole set', async () => {
  const { connector, writes } = setup();
  assert.deepEqual(await connector.onConnectionChange({ action: 'CREATED', connectionId: 'c1' }, [drawing]), { success: true });
  await connector.link(drawing, 'WO-1');
  await connector.link(drawing, 'WO-2');
  assert.deepEqual(writes.at(-1).objects[0].associations.set[0].values, ['WO-1', 'WO-2']);
  assert.equal((await connector.status()).count, 1);
});

test('refused: unknown events, writes before Connect, rejected objects', async () => {
  const { connector, writes } = setup({ success: true, results: { rejected: [{}] } });
  assert.equal((await connector.onConnectionChange({ action: 'OTHER', connectionId: 'c1' }, [drawing])).success, false);
  assert.equal((await connector.onConnectionChange({ action: 'CREATED' }, [drawing])).success, false);
  assert.equal((await connector.publish([drawing])).ok, false);
  assert.equal(writes.length, 0);
  assert.equal((await connector.onConnectionChange({ action: 'CREATED', connectionId: 'c1' }, [drawing])).success, false);
  assert.ok((await connector.status()).error);
});

test('disconnect forgets only the matching connection', async () => {
  const { connector } = setup();
  await connector.onConnectionChange({ action: 'CREATED', connectionId: 'c1' }, [drawing]);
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
const edges = (list) => ({ data: { jiraWorkItemLinkedExternalDesigns: { edges: list } } });

test('source states fail closed', async () => {
  assert.equal((await read(edges([{ node: {} }]), 1)).state, 'found');
  assert.equal((await read(edges([]))).state, 'none_found');
  assert.equal((await read(edges([]), 1)).state, 'not_connected');
  assert.equal((await read({ errors: [{}], ...edges([]) })).state, 'not_connected');
  assert.equal((await read({ data: null })).state, 'not_connected');
  assert.equal((await read(edges([]), 0, false)).state, 'not_connected');
});
