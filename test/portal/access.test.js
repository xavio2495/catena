import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OffError, createAccess } from '../../src/portal/access.js';
import { MAX_BYTES, imageType, sha256, uploadRequest } from '../../src/portal/checks.js';

const route = (s, ...v) => s.reduce((out, part, i) => out + part + (v[i] ?? ''), '');
const reply = (status, body = { issueId: '10001', reporter: { accountId: 'me' } }) => ({ ok: status < 400, status, json: async () => body });
const ctx = (accountId = 'me', key = 'ABC-1') => ({ accountId, extension: { request: { key } } });

function setup(userStatus, { on = ['7'], project = () => reply(200, { fields: { project: { id: '7' } } }), shared = () => reply(200, { values: [], isLastPage: true }) } = {}) {
  const calls = { app: 0 };
  const access = createAccess({
    route,
    store: { get: async () => ({ version: 1, body: { items: on.map((id) => ({ id })) } }) },
    api: {
      asUser: () => ({ requestJira: async () => reply(userStatus) }),
      asApp: () => ({ requestJira: async (path) => {
        if (path.includes('/rest/api/3/issue/')) return project();
        calls.app++;
        return path.includes('/participant') ? shared(Number(/start=(\d+)/.exec(path)[1])) : reply(200);
      } }),
    },
  });
  return { ...access, calls };
}

test('a customer who cannot see the request is refused without retrying as the app', async () => {
  for (const status of [403, 404]) {
    const { authorise, calls } = setup(status);
    await assert.rejects(authorise(ctx()), /not your request/);
    assert.equal(calls.app, 0);
  }
});

test('missing or malformed context is refused', async () => {
  const { authorise } = setup(200);
  for (const context of [undefined, {}, ctx(undefined, '../x'), { accountId: 'me', extension: {} }]) {
    await assert.rejects(authorise(context), /not your request/);
  }
});

test('401 falls back to app rights only for the reporter', async () => {
  const { authorise } = setup(401);
  assert.equal((await authorise(ctx())).viaApp, 'reporter');
  await assert.rejects(authorise(ctx('other')), /not your request/);
});

test('401 falls back to app rights for a participant too, on any page, and refuses a list it cannot read', async () => {
  const pages = [[{ accountId: 'ann' }, { accountId: 'bob' }], [{ accountId: 'cat' }]];
  const shared = (start) => reply(200, { values: pages[start / 2], isLastPage: start === 2 });
  const { authorise } = setup(401, { shared });
  for (const id of ['ann', 'cat']) assert.equal((await authorise(ctx(id))).viaApp, 'participant');
  for (const id of ['ca', 'Ann', 'dan']) await assert.rejects(authorise(ctx(id)), /not your request/);
  const broken = [() => reply(403), (start) => (start ? reply(500) : shared(0)), () => reply(200, {}), (start) => reply(200, { values: start ? [] : pages[0], isLastPage: false })];
  for (const list of broken) await assert.rejects(setup(401, { shared: list }).authorise(ctx('cat')), /not your request/);
  await assert.rejects(setup(403, { shared }).authorise(ctx('ann')), /not your request/);
});

test('a request in a project that is off, or cannot be read, is refused', async () => {
  await assert.rejects(setup(200, { on: [] }).authorise(ctx()), OffError);
  await assert.rejects(setup(200, { project: () => reply(500) }).authorise(ctx()), /not your request/);
  assert.equal(await setup(200, { on: [] }).canSee('me', 'ABC-1'), null);
});

test('uploads are one SHA-256 described file within the size limit, typed by their bytes', () => {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
  const meta = (over) => ({ allObjectMetadata: [{ length: 4, checksum: sha256(jpeg), checksumType: 'SHA256', ...over }] });
  assert.ok(uploadRequest(meta()));
  for (const bad of [undefined, {}, { allObjectMetadata: [] }, meta({ length: MAX_BYTES + 1 }), meta({ length: 0 }), meta({ checksum: 'x' }), meta({ checksumType: 'SHA1' })]) {
    assert.throws(() => uploadRequest(bad));
  }
  assert.equal(imageType(jpeg), 'image/jpeg');
  assert.equal(imageType(Buffer.from('<svg onload=alert(1)>')), null);
});
