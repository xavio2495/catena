import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHandlers } from '../../src/portal/handlers.js';
import { MAX_BYTES, imageType, sha256, uploadRequest } from '../../src/portal/checks.js';

const route = (s, ...v) => s.reduce((out, part, i) => out + part + (v[i] === undefined ? '' : encodeURIComponent(v[i])), '');
const reply = (status, body) => ({ ok: status < 400, status, json: async () => body, arrayBuffer: async () => body });
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const ctx = (extra) => ({ accountId: 'me', extension: { request: { key: 'ABC-1' } }, ...extra });
const on = { get: async () => ({ version: 1, body: { items: [{ id: '7' }] } }) };
const request = { issueId: '10001', serviceDeskId: '1', reporter: { accountId: 'me' } };

function setup({ user = reply(200, request), app = reply(200, request), stored = jpeg, own = true, shared = () => reply(200, { values: [], isLastPage: true }) } = {}) {
  const calls = { granted: [], deleted: [], set: [], appCalls: 0 };
  const handlers = createHandlers({
    route,
    store: on,
    api: {
      asUser: () => ({ requestJira: async () => user }),
      asApp: () => ({ requestJira: async (path) => {
        if (path.includes('/rest/api/3/issue/')) return reply(200, { fields: { project: { id: '7' } } });
        calls.appCalls++; return path.includes('/participant') ? shared(Number(/start=(\d+)/.exec(path)[1])) : app;
      } }),
    },
    fos: {
      createUploadUrl: async (b) => { calls.granted.push(b); return { url: 'https://u' }; },
      get: async () => ({ size: stored.length }),
      createDownloadUrl: async () => ({ url: 'https://d' }),
      delete: async (k) => calls.deleted.push(k),
    },
    kvs: { get: async (k) => (k.startsWith('own:') ? own : { k }), set: async (k, v) => calls.set.push([k, v]) },
    fetch: async () => reply(200, stored),
  });
  return { handlers, calls };
}

const meta = (over) => ({ allObjectMetadata: [{ length: 7, checksum: sha256(jpeg), checksumType: 'SHA256', ...over }] });
const objectKey = 'probe/ABC-1/00000000-0000-0000-0000-000000000000';

test('every resolver refuses a customer who cannot see the request', async () => {
  for (const status of [403, 404]) {
    const { handlers, calls } = setup({ user: reply(status) });
    for (const name of ['load', 'grantUpload', 'verifyUpload', 'attachmentResult']) {
      await assert.rejects(handlers[name]({ context: ctx(), payload: { ...meta(), objectKey } }), /^Error: not your request$/);
    }
    assert.equal(calls.granted.length, 0);
    assert.equal(calls.appCalls, 0, 'a refusal must not be retried with app rights');
  }
});

test('missing or malformed context is refused', async () => {
  const { handlers } = setup();
  for (const context of [undefined, {}, ctx({ accountId: undefined }), ctx({ extension: {} }), ctx({ extension: { request: { key: '../x' } } })]) {
    await assert.rejects(handlers.load({ context }), /not your request/);
  }
});

test('401 falls back to app rights only for the reporter', async () => {
  const { handlers } = setup({ user: reply(401) });
  assert.equal((await handlers.load({ context: ctx() })).accessPath, 'asApp + reporter match');
  await assert.rejects(handlers.load({ context: ctx({ accountId: 'other' }) }), /not your request/);
});

test('401 falls back to app rights for a participant too, on any page, and refuses a list it cannot read', async () => {
  const pages = [[{ accountId: 'ann' }, { accountId: 'bob' }], [{ accountId: 'cat' }]];
  const shared = (start) => reply(200, { values: pages[start / 2], isLastPage: start === 2 });
  const { handlers } = setup({ user: reply(401), shared });
  for (const accountId of ['ann', 'cat']) {
    assert.equal((await handlers.load({ context: ctx({ accountId }) })).accessPath, 'asApp + participant match');
  }
  // Only the account in the context counts, and only an exact match.
  for (const accountId of ['ca', 'Ann', 'dan']) {
    await assert.rejects(handlers.load({ context: ctx({ accountId }), payload: { accountId: 'ann' } }), /^Error: not your request$/);
  }
  const broken = [() => reply(403), (start) => (start ? reply(500) : shared(0)), () => reply(200, {}), (start) => reply(200, { values: start ? [] : pages[0], isLastPage: false })];
  for (const list of broken) {
    const s = setup({ user: reply(401), shared: list });
    await assert.rejects(s.handlers.load({ context: ctx({ accountId: 'cat' }) }), /^Error: not your request$/);
    assert.equal((await s.handlers.load({ context: ctx() })).accessPath, 'asApp + reporter match', 'the reporter needs no list');
  }
  // A refusal of the person themselves is never retried with app rights.
  await assert.rejects(setup({ user: reply(403), shared }).handlers.load({ context: ctx({ accountId: 'ann' }) }), /not your request/);
});

test('upload grant uses our key and refuses bad payloads', async () => {
  const { handlers, calls } = setup();
  await handlers.grantUpload({ context: ctx(), payload: { ...meta(), key: '../../evil' } });
  assert.match(calls.granted[0].key, /^probe\/ABC-1\/[0-9a-f-]{36}$/);
  for (const bad of [undefined, {}, { allObjectMetadata: [] }, meta({ length: MAX_BYTES + 1 }), meta({ length: 0 }), meta({ checksum: 'x' }), meta({ checksumType: 'SHA1' })]) {
    assert.throws(() => uploadRequest(bad));
  }
});

test('a key from another request is refused', async () => {
  const { handlers } = setup();
  for (const key of [objectKey.replace('ABC-1', 'ABC-2'), 'probe/ABC-1/../ABC-2/x', 5]) {
    await assert.rejects(handlers.verifyUpload({ context: ctx(), payload: { objectKey: key } }), /not your request/);
  }
});

test('a disguised or oversized file is deleted', async () => {
  const disguised = setup({ stored: Buffer.from('<svg onload=alert(1)>') });
  await assert.rejects(disguised.handlers.verifyUpload({ context: ctx(), payload: { objectKey } }), /not a JPEG or PNG/);
  assert.deepEqual(disguised.calls.deleted, [objectKey]);
  const big = setup({ stored: { length: MAX_BYTES + 1 } });
  await assert.rejects(big.handlers.verifyUpload({ context: ctx(), payload: { objectKey } }), /too large/);
  assert.equal(imageType(jpeg), 'image/jpeg');
});

test('attachment result is scoped to the caller', async () => {
  const { handlers } = setup();
  assert.deepEqual(await handlers.attachmentResult({ context: ctx() }), { k: 'att:10001:me' });
});

test('trigger records the hash of what it read, and skips oversized or malformed events', async () => {
  const { handlers, calls } = setup({ app: reply(200, jpeg) });
  const attachment = { id: '10', issueId: '10001', size: '7', author: { accountId: 'me' } };
  await handlers.onAttachment({ attachment });
  assert.equal(calls.set[0][0], 'att:10001:me');
  const other = setup({ own: false });
  await other.handlers.onAttachment({ attachment });
  assert.equal(other.calls.appCalls, 0, 'an attachment on any other issue is never read');
  assert.equal(calls.set[0][1].sha256, sha256(jpeg));
  await handlers.onAttachment({ attachment: { ...attachment, size: String(MAX_BYTES + 1) } });
  await handlers.onAttachment({ attachment: { ...attachment, id: '../1' } });
  await handlers.onAttachment({});
  assert.equal(calls.appCalls, 1);
});
