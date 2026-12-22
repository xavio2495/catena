// The whole server flow with real image bytes and a real SQL store; only the Forge clients are fakes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createEvidence, newNonce, openRecord } from '../../src/portal/evidence.js';
import { createStore } from '../../src/storage/documents.js';
import { loadPack } from '../../src/rules/pack.js';
import { sqliteSql } from '../storage/sqlite.js';
import { OTHER, PROJECT, enable } from '../project.js';
import { scene, toJpeg } from './images.js';
import { DEMO_ASSETS } from '../../src/demo/assets.js';
import { SAMPLE_CERTIFICATE } from '../../src/demo/people.js';
import { saveAsset } from '../../src/assets/index.js';
import { textPdf } from '../../static/portal/src/tagPdf.js';
import { moveWindow } from '../../src/workOrder.js';
import { accept, decide } from '../../src/review/review.js';
import { historyFor } from '../../src/demo/historicPhoto.js';

const { pack } = loadPack(JSON.parse(readFileSync(new URL('../../src/packs/fire-impairment.json', import.meta.url))));
const route = (s, ...v) => s.reduce((out, part, i) => out + part + (v[i] === undefined ? '' : encodeURIComponent(v[i])), '');
const OWNERS = { 'ABC-1': 'ana', 'ABC-2': 'ben', 'WO-12': 'ben', 'NEW-1': 'ana' };
const cert = { type: 'sprinkler-fitter', number: 'SF-1', issuer: 'Body', expires: '2027-06-30' };
const refused = /not your request/;
const person = (id) => ({ id, personId: `P-${id}`, name: id, role: 'technician', certificates: [cert] });

async function world(extra = {}) {
  const store = createStore(sqliteSql());
  await enable(store);
  const project = { current: PROJECT };
  const files = new Map();
  const queued = [];
  const clock = { at: '2026-12-22T11:00:00Z' };
  let user;
  const drafts = new Map();
  const asked = [];
  const kvs = {
    get: async (key) => drafts.get(key), set: async (key, value, options) => { assert.ok(options.ttl); drafts.set(key, value); },
    delete: async (key) => { drafts.delete(key); },
  };
  const evidence = createEvidence({
    store,
    kvs,
    pack,
    route,
    now: () => clock.at,
    ...extra,
    queue: { push: async (e) => queued.push(e.body.requestKey) },
    api: {
      // As the product would: a customer sees only the requests they own.
      asUser: () => ({
        requestJira: async (path) => {
          asked.push(path);
          const mine = OWNERS[decodeURIComponent(path.split('/').pop())] === user;
          return { ok: mine, status: mine ? 200 : 404, json: async () => ({ serviceDeskId: '1', issueId: '10' }) };
        },
      }),
      asApp: () => ({
        requestJira: async (path) => {
          assert.equal(path, '/rest/api/3/issue/10?fields=project,reporter', 'app rights are only for the project');
          return { ok: Boolean(project.current), status: 503, json: async () => ({ fields: { project: project.current } }) };
        },
      }),
    },
    fos: {
      createUploadUrl: async ({ key }) => ({ url: `https://upload/${key}` }),
      get: async (key) => (files.has(key) ? { size: files.get(key).length } : undefined),
      createDownloadUrl: async (key) => ({ url: key }),
      delete: async (key) => files.delete(key),
    },
    fetch: async (key) => ({ ok: true, arrayBuffer: async () => files.get(key) }),
  });
  const context = (who, key) => ({ accountId: who, extension: { request: { key } } });
  const call = (name, who, key, payload) => {
    user = who;
    return evidence.handlers[name]({ context: context(who, key), payload });
  };
  // Everyone put on a record is in the contractor records too, as when a coordinator opens one.
  const contractors = async (change) => {
    const found = await store.get('people', 'main');
    await store.save('people', 'main', { people: change(found?.body.people ?? []) }, found?.version ?? 0);
  };
  const open = async (key, who, extra) => {
    const people = extra?.people ?? [person(who)];
    await contractors((all) => [...all, ...people.filter((p) => !all.some((c) => c.accountId === p.id))
      .map(({ id, personId, ...p }) => ({ ...p, id: personId ?? `P-${id}`, accountId: id }))]);
    return openRecord(store, {
      requestKey: key, assetKey: `CV-${key}`, outcome: 'restored', timeZone: 'Europe/London', coordinator: 'Priya',
      window: { start: '2026-12-22T10:00:00Z', end: '2026-12-22T16:00:00Z' },
      ...extra, people,
    });
  };
  let n = 0;
  const put = (key, bytes) => {
    const objectKey = `evidence/${key}/00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
    files.set(objectKey, bytes);
    return objectKey;
  };
  const submit = async (who, key, items) => {
    await call('submit', who, key, { items });
    await evidence.check(queued.shift());
    return call('load', who, key);
  };
  return { asked, project, contractors, store, drafts, files, clock, evidence, call, open, put, submit, queued };
}

const items = (photoKey, value = '62') => [
  { itemId: 'valve-photo', objectKey: photoKey },
  { itemId: 'drain-pressure', value, unit: 'psi' },
  { itemId: 'attest', text: 'Restored and witnessed' },
];
const item = (view, id) => view.items.find((i) => i.id === id);
const codes = (view, id) => item(view, id).problems.map((p) => p.code);

test('10,000 nonces are all different and match the tag format', () => {
  const made = new Set(Array.from({ length: 10_000 }, newNonce));
  assert.equal(made.size, 10_000);
  for (const nonce of made) assert.match(nonce, /^[0-9A-HJKMNP-TV-Z]{10}$/);
});

test('journey: a reused photo is rejected, a retake with the tag is accepted', async () => {
  const w = await world();
  await w.open('ABC-1', 'ana');
  await w.open('WO-12', 'ben');
  const old = toJpeg(scene(12, 800, 600));
  const { sha256 } = await import('../../src/portal/checks.js');
  const seeded = await w.store.get('evidence', 'WO-12');
  await w.store.save('evidence', 'WO-12', { ...seeded.body, seenPhotos: [{ sha256: Buffer.from(sha256(old), 'base64').toString('hex'), dhash: 'ffffffffffffffff' }] }, seeded.version);

  await assert.rejects(w.call('submit', 'ana', 'ABC-1', { items: items(w.put('ABC-1', old)) }), /Print the tag/);
  const tag = await w.call('printTag', 'ana', 'ABC-1');
  assert.equal((await w.call('printTag', 'ana', 'ABC-1')).nonce, tag.nonce, 'a reprint keeps the nonce');

  let view = await w.submit('ana', 'ABC-1', items(w.put('ABC-1', old)));
  assert.equal(view.state, 'rejected');
  assert.deepEqual(codes(view, 'valve-photo').sort(), ['C2', 'C4']);
  assert.match(item(view, 'valve-photo').problems[0].text, /reused on another record/, "another customer's key is hidden");
  assert.equal(item(view, 'drain-pressure').kept, true);

  view = await w.submit('ana', 'ABC-1', [{ itemId: 'valve-photo', objectKey: w.put('ABC-1', toJpeg(scene(1, 1600, 1200, tag.nonce))) }]);
  assert.equal(view.state, 'submitted', JSON.stringify(view.items.flatMap((i) => i.problems)));
  await assert.rejects(w.call('submit', 'ana', 'ABC-1', { items: items('x') }), /waiting for review/);
  assert.ok(!JSON.stringify(view).includes(tag.nonce), 'the panel view carries no nonce');
});

test('server checks: missing item, out of range, late, no tag, not a photo, lost file', async () => {
  const w = await world();
  await w.open('ABC-1', 'ana');
  const { nonce } = await w.call('printTag', 'ana', 'ABC-1');
  w.clock.at = '2026-12-22T17:00:00Z';
  let view = await w.submit('ana', 'ABC-1', items(w.put('ABC-1', toJpeg(scene(4))), '45').slice(0, 2));
  assert.equal(view.state, 'rejected');
  assert.deepEqual(codes(view, 'valve-photo'), ['C4', 'C5']);
  assert.match(item(view, 'valve-photo').problems[0].text, /Hold still, tap to focus, and keep all four corners/);
  assert.ok(codes(view, 'drain-pressure').includes('C7'));
  assert.deepEqual(codes(view, 'attest'), ['C1']);

  const disguised = w.put('ABC-1', Buffer.from('<svg onload=alert(1)>'));
  view = await w.submit('ana', 'ABC-1', [{ itemId: 'valve-photo', objectKey: disguised }]);
  assert.match(item(view, 'valve-photo').problems[0].text, /JPEG or PNG/);
  assert.ok(!w.files.has(disguised), 'deleted');
  view = await w.submit('ana', 'ABC-1', [{ itemId: 'valve-photo', objectKey: 'evidence/ABC-1/00000000-0000-0000-0000-999999999999' }]);
  assert.match(item(view, 'valve-photo').problems[0].text, /did not arrive/);
  assert.ok(nonce);
});

test('an accepted item is locked', async () => {
  const w = await world();
  await w.open('ABC-1', 'ana');
  await w.call('printTag', 'ana', 'ABC-1');
  const stored = await w.store.get('evidence', 'ABC-1');
  await w.store.save('evidence', 'ABC-1', { ...stored.body, decisions: [{ itemId: 'drain-pressure', decision: 'accept' }] }, stored.version);
  await assert.rejects(w.call('submit', 'ana', 'ABC-1', { items: [{ itemId: 'drain-pressure', value: '70', unit: 'psi' }] }), /locked/);
});

test('a stuck check can be sent again, and a failing check says so', async () => {
  const w = await world();
  await w.open('ABC-1', 'ana');
  await w.call('printTag', 'ana', 'ABC-1');
  const one = { items: [{ itemId: 'drain-pressure', value: '62', unit: 'psi' }] };
  await w.call('submit', 'ana', 'ABC-1', one);
  await assert.rejects(w.call('submit', 'ana', 'ABC-1', one), /still being checked/);
  w.clock.at = '2026-12-22T11:16:00Z';
  await w.call('submit', 'ana', 'ABC-1', one);
  w.queued.length = 0;
  w.files.get = () => { throw new Error('boom'); };
  const view = await w.submit('ana', 'ABC-1', [{ itemId: 'valve-photo', objectKey: w.put('ABC-1', toJpeg(scene(5))) }]).catch(() => null);
  assert.equal(view, null, 'still inside the 15 minutes of the earlier send');
});

test('leak test: customer A cannot use B\'s request, tag or evidence', async () => {
  const w = await world();
  await w.open('ABC-1', 'ana');
  await w.open('ABC-2', 'ben');
  await w.call('printTag', 'ana', 'ABC-1');
  const b = await w.call('printTag', 'ben', 'ABC-2');
  const bPhoto = w.put('ABC-2', toJpeg(scene(7, 1600, 1200, b.nonce)));

  // B's request, through every entry point.
  for (const name of ['load', 'printTag', 'grantUpload', 'submit']) {
    await assert.rejects(w.call(name, 'ana', 'ABC-2', { items: items(bPhoto) }), refused);
  }
  // B's stored file, named from A's own request.
  await assert.rejects(w.call('submit', 'ana', 'ABC-1', { items: items(bPhoto) }), refused);
  // A photo of B's tag on A's request.
  const view = await w.submit('ana', 'ABC-1', items(w.put('ABC-1', toJpeg(scene(8, 1600, 1200, b.nonce)))));
  assert.equal(view.state, 'rejected');
  assert.ok(codes(view, 'valve-photo').includes('C4'));
  // It does not count as used, so B can still send the same scene.
  assert.equal((await w.store.get('evidence', 'ABC-1')).body.seenPhotos.length, 0);
  assert.ok(!JSON.stringify(view).includes('ben'));
});

test('leak test: two contractor organisations, and A learns nothing about B', async () => {
  const w = await world();
  const names = Object.keys(w.evidence.handlers);
  await w.open('ABC-1', 'ana');
  await w.open('ABC-2', 'ben', { coordinator: 'Bella', people: [
    { ...person('ben'), name: 'Ben Birch', certificates: [{ ...cert, number: 'SF-777' }] }, { ...person('bo-account'), name: 'Bo Birch' }] });
  const a = await w.call('printTag', 'ana', 'ABC-1');
  const b = await w.call('printTag', 'ben', 'ABC-2');
  const photo = toJpeg(scene(7, 1600, 1200, b.nonce));
  const bPhoto = w.put('ABC-2', photo);
  assert.equal((await w.submit('ben', 'ABC-2', items(bPhoto, '61.73'))).state, 'submitted');
  // A reviewer's note on B's evidence.
  const { body, version } = await w.store.get('evidence', 'ABC-2');
  const noted = decide(body, pack.recipes.restored, { itemId: 'valve-photo', decision: 'reject', reason: 'unclear' }, { accountId: 'priya-account', at: w.clock.at }).record;
  await w.store.save('evidence', 'ABC-2', noted, version);
  const before = await w.store.get('evidence', 'ABC-2');

  // Opening B's request, or the link in B's tag, which leads to the same request. A request that does not exist
  // gets the same answer, so the answer does not say that B's is real.
  for (const name of names) {
    for (const key of ['ABC-2', 'ABC-404']) {
      await assert.rejects(w.call(name, 'ana', key, { items: items(bPhoto), draft: { attest: { text: 'x' } }, requestKey: 'ABC-1', accountId: 'ben' }), /^Error: not your request$/, `${name} ${key}`);
    }
  }
  // Naming B in the payload changes nothing: A's own request answers.
  assert.equal((await w.call('load', 'ana', 'ABC-1', { requestKey: 'ABC-2', accountId: 'ben' })).requestKey, 'ABC-1');
  assert.equal((await w.call('printTag', 'ana', 'ABC-1', { requestKey: 'ABC-2' })).nonce, a.nonce);
  // B's own photo file, sent again by A: refused, and the reason does not name B's work order.
  const answers = [await w.submit('ana', 'ABC-1', items(w.put('ABC-1', photo))), await w.call('printTag', 'ana', 'ABC-1')];
  assert.equal(answers[0].state, 'rejected');
  assert.ok(codes(answers[0], 'valve-photo').includes('C2'));
  assert.doesNotMatch(JSON.stringify(answers), new RegExp(`ABC-2|Birch|Bella|\\bben\\b|bo-account|SF-777|61\\.73|priya-account|cannot be made out|${b.nonce}`));
  assert.deepEqual(await w.store.get('evidence', 'ABC-2'), before, "B's record is untouched");
  // The panel reads the request and nothing else from the product, so internal comments never reach it.
  assert.deepEqual(w.asked.filter((path) => !/^\/rest\/servicedeskapi\/request\/[A-Z]+-\d+$/.test(path)), []);
});

test('someone who can see the request but is not named on the window is refused', async () => {
  const w = await world();
  await w.open('ABC-1', 'someone-else');
  for (const name of ['grantUpload', 'submit']) await assert.rejects(w.call(name, 'ana', 'ABC-1', {}), refused);
});

test('an accepted or retired record takes no more tags, uploads or submissions', async () => {
  for (const closed of [{ status: 'accepted' }, { retired: ['AAAAAAAAAA'] }]) {
    const w = await world();
    await w.open('ABC-1', 'ana');
    const stored = await w.store.get('evidence', 'ABC-1');
    const tag = { nonce: 'AAAAAAAAAA', printedAt: '2026-12-22T09:00:00Z' };
    await w.store.save('evidence', 'ABC-1', { ...stored.body, tag, ...closed }, stored.version);
    for (const name of ['printTag', 'grantUpload', 'submit']) await assert.rejects(w.call(name, 'ana', 'ABC-1', {}), /closed/);
  }
});

test('an accepted photo cannot be destroyed by sending its file as another item', async () => {
  const w = await world();
  await w.open('ABC-1', 'ana', { outcome: 'replaced' });
  await w.call('printTag', 'ana', 'ABC-1');
  const { body } = await w.store.get('evidence', 'ABC-1');
  const photo = w.put('ABC-1', toJpeg(scene(3, 800, 600, body.tag.nonce)));
  await w.submit('ana', 'ABC-1', [{ itemId: 'valve-photo', objectKey: photo }]);
  const certificate = { number: 'SF-1', issuer: 'Body', expires: '2027-06-30' };
  await assert.rejects(w.call('submit', 'ana', 'ABC-1', { items: [{ itemId: 'valve-certificate', objectKey: photo, certificate }] }), refused);
  assert.ok(w.files.has(photo));
});

test('one file cannot be named for two items in one submission', async () => {
  const w = await world();
  await w.open('ABC-1', 'ana', { outcome: 'replaced' });
  await w.call('printTag', 'ana', 'ABC-1');
  const photo = w.put('ABC-1', toJpeg(scene(4, 800, 600)));
  const certificate = { number: 'SF-1', issuer: 'Body', expires: '2027-06-30' };
  const items = [{ itemId: 'valve-photo', objectKey: photo }, { itemId: 'valve-certificate', objectKey: photo, certificate }];
  await assert.rejects(w.call('submit', 'ana', 'ABC-1', { items }), refused);
});

test('another contractor cannot make a certificate number unusable by claiming it first', async () => {
  const w = await world();
  await w.open('WO-12', 'ben');
  await w.open('ABC-1', 'ana', { outcome: 'replaced' });
  const certificate = { number: 'SF-ANA', issuer: 'Body', expires: '2027-06-30' };
  await w.call('printTag', 'ben', 'WO-12');
  await w.store.get('evidence', 'WO-12').then(({ version, body }) => w.store.save('evidence', 'WO-12', { ...body, outcome: 'replaced' }, version));
  await w.submit('ben', 'WO-12', [{ itemId: 'valve-certificate', objectKey: w.put('WO-12', Buffer.from('%PDF-1.4 ben')), certificate }]);
  await w.call('printTag', 'ana', 'ABC-1');
  const view = await w.submit('ana', 'ABC-1', [{ itemId: 'valve-certificate', objectKey: w.put('ABC-1', Buffer.from('%PDF-1.4 ana')), certificate }]);
  const levels = item(view, 'valve-certificate').problems.filter((p) => p.code === 'C8').map((p) => p.level);
  assert.deepEqual(levels, ['flag']);
});

test('a certificate a reviewer accepted for one person rejects the same number for another', async () => {
  const w = await world();
  await w.open('WO-12', 'ben', { outcome: 'replaced' });
  await w.open('ABC-1', 'ana', { outcome: 'replaced' });
  const certificate = { number: 'SF-ANA', issuer: 'Body', expires: '2027-06-30' };
  await w.call('printTag', 'ben', 'WO-12');
  await w.submit('ben', 'WO-12', [{ itemId: 'valve-certificate', objectKey: w.put('WO-12', Buffer.from('%PDF-1.4 ben')), certificate }]);
  const { version, body } = await w.store.get('evidence', 'WO-12');
  await w.store.save('evidence', 'WO-12', { ...body, decisions: [{ itemId: 'valve-certificate', decision: 'accept' }] }, version);
  await w.call('printTag', 'ana', 'ABC-1');
  const view = await w.submit('ana', 'ABC-1', [{ itemId: 'valve-certificate', objectKey: w.put('ABC-1', Buffer.from('%PDF-1.4 ana')), certificate }]);
  assert.ok(item(view, 'valve-certificate').problems.some((p) => p.code === 'C8' && p.level === 'reject'));
});

test('upload grants stop at the cap with a message', async () => {
  const w = await world();
  await w.open('ABC-1', 'ana');
  const payload = { allObjectMetadata: [{ length: 10, checksum: `${'a'.repeat(43)}=`, checksumType: 'SHA256' }] };
  for (let i = 0; i < 50; i++) await w.call('grantUpload', 'ana', 'ABC-1', payload);
  const { files } = (await w.store.get('evidence', 'ABC-1')).body;
  assert.equal(new Set(files).size, 50, 'the record knows every file it allowed, so clearing can remove them');
  assert.match(files[0], /^evidence\/ABC-1\//);
  await assert.rejects(w.call('grantUpload', 'ana', 'ABC-1', payload), /used its 50 uploads.*Allow more uploads/);
});

test('the sample history counts only in demo mode', async () => {
  const sample = readFileSync(new URL('../../static/portal/src/sample-reused.jpg', import.meta.url));
  for (const demoMode of [true, false]) {
    const w = await world({ history: historyFor(demoMode) });
    await w.open('ABC-1', 'ana');
    await w.call('printTag', 'ana', 'ABC-1');
    const view = await w.submit('ana', 'ABC-1', items(w.put('ABC-1', sample)));
    assert.equal(codes(view, 'valve-photo').includes('C2'), demoMode);
  }
});

test('the panel and the tag show the asset name from the index, or the key when there is none', async () => {
  const w = await world();
  await w.open('ABC-1', 'ana', { assetKey: 'CV-3' });
  assert.equal((await w.call('load', 'ana', 'ABC-1')).assetName, 'CV-3');
  await saveAsset(w.store, DEMO_ASSETS.find((a) => a.key === 'CV-3'));
  assert.equal((await w.call('load', 'ana', 'ABC-1')).assetName, 'Zone 3 control valve');
  assert.equal((await w.call('printTag', 'ana', 'ABC-1')).assetName, 'Zone 3 control valve');
});

test('the sample certificate goes through the real upload checks', async () => {
  const w = await world();
  await w.open('ABC-1', 'ana', { outcome: 'replaced' });
  const { nonce } = await w.call('printTag', 'ana', 'ABC-1');
  const { number, issuer, expires } = SAMPLE_CERTIFICATE;
  assert.equal(number, 'SF-20418');
  const certificate = { itemId: 'valve-certificate', certificate: { number, issuer, expires } };
  const pdf = Buffer.from(textPdf(['SAMPLE certificate', `Number: ${number}`]));
  const view = await w.submit('ana', 'ABC-1', [
    ...items(w.put('ABC-1', toJpeg(scene(1, 1600, 1200, nonce)))), { ...certificate, objectKey: w.put('ABC-1', pdf) },
  ]);
  assert.equal(view.state, 'submitted', JSON.stringify(view.items.flatMap((i) => i.problems)));
});

test('a double submit is taken once and checked once', async () => {
  const w = await world();
  await w.open('ABC-1', 'ana');
  await w.call('printTag', 'ana', 'ABC-1');
  const payload = { items: [{ itemId: 'drain-pressure', value: '62', unit: 'psi' }] };
  const results = await Promise.allSettled([w.call('submit', 'ana', 'ABC-1', payload), w.call('submit', 'ana', 'ABC-1', payload)]);
  assert.deepEqual(results.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
  assert.equal(w.queued.length, 1);
});

test('closing the page during an upload changes nothing, and the work can be sent later', async () => {
  const w = await world();
  await w.open('ABC-1', 'ana');
  const { nonce } = await w.call('printTag', 'ana', 'ABC-1');
  const photo = toJpeg(scene(1, 1600, 1200, nonce));
  await w.call('grantUpload', 'ana', 'ABC-1', {
    allObjectMetadata: [{ length: photo.length, checksum: Buffer.alloc(32).toString('base64'), checksumType: 'SHA256' }],
  });
  const before = await w.call('load', 'ana', 'ABC-1');
  assert.equal(before.state, 'open');
  assert.ok(before.items.every((i) => !i.kept));
  assert.equal((await w.submit('ana', 'ABC-1', items(w.put('ABC-1', photo)))).state, 'submitted');
});

test('typed text is kept for the same person on the same request only, and cleared by submitting', async () => {
  OWNERS['ABC-3'] = 'ana';
  const w = await world();
  const people = ['ana', 'ben'].map((id) => ({ id, name: id, role: 'technician', certificates: [cert] }));
  await w.open('ABC-1', 'ana', { people });
  await w.open('ABC-3', 'ana', { people });
  const draft = { 'drain-pressure': { value: '62', evil: 'x' }, attest: { text: 'y'.repeat(501) }, 'valve-photo': { text: 'x' }, nope: { text: 'x' } };
  await w.call('saveDraft', 'ana', 'ABC-1', { draft });
  assert.deepEqual((await w.call('load', 'ana', 'ABC-1')).draft, { 'drain-pressure': { value: '62' } }, 'only known, short text is kept');
  assert.deepEqual((await w.call('load', 'ana', 'ABC-3')).draft, {}, 'not on another request');

  await assert.rejects(w.call('saveDraft', 'ben', 'ABC-1', { draft }), refused);
  await assert.rejects(w.call('load', 'ben', 'ABC-1'), refused);
  OWNERS['ABC-1'] = 'ben'; // now ben can open the request too, and is named on it
  assert.deepEqual((await w.call('load', 'ben', 'ABC-1')).draft, {}, "never another person's text");
  OWNERS['ABC-1'] = 'ana';

  await w.call('saveDraft', 'ana', 'ABC-1', { draft: {} });
  assert.equal(w.drafts.size, 0, 'clearing the fields clears the draft');
  await w.call('saveDraft', 'ana', 'ABC-1', { draft });
  const { nonce } = await w.call('printTag', 'ana', 'ABC-1');
  const view = await w.submit('ana', 'ABC-1', items(w.put('ABC-1', toJpeg(scene(1, 1600, 1200, nonce)))));
  assert.equal(view.state, 'submitted');
  assert.equal(w.drafts.size, 0);
  assert.deepEqual(view.draft, {});
  await assert.rejects(w.call('saveDraft', 'ana', 'ABC-1', { draft }), /Already submitted/);
});

test('a portal-only customer, whose account id holds colons, drafts and submits like anyone else', async () => {
  const customer = 'qm:a713c8ea-1075-4e30-9d96-891a7d181739:5ad6d3581db05e2a66fa80b';
  OWNERS['QM-1'] = customer;
  const w = await world();
  await w.open('QM-1', customer, { people: [{ ...person(customer), personId: 'P-QM' }] });
  await w.call('saveDraft', customer, 'QM-1', { draft: { attest: { text: 'typed' } } });
  assert.match([...w.drafts.keys()][0], /^(?!\s+$)[a-zA-Z0-9:._\s\-#]{1,500}$/, 'a key the store accepts');
  assert.equal((await w.call('load', customer, 'QM-1')).draft.attest.text, 'typed');
  const { nonce } = await w.call('printTag', customer, 'QM-1');
  const view = await w.submit(customer, 'QM-1', items(w.put('QM-1', toJpeg(scene(9, 1600, 1200, nonce)))));
  assert.equal(view.state, 'submitted', JSON.stringify(view.items.flatMap((i) => i.problems)));
});

test('someone not named on the record cannot save a draft, and a failing draft store does not stop the panel', async () => {
  const broken = async () => { throw new Error('storage down'); };
  const w = await world({ kvs: { get: broken, set: broken, delete: broken } });
  await w.open('ABC-1', 'ben');
  await assert.rejects(w.call('saveDraft', 'ana', 'ABC-1', { draft: {} }), refused);
  await w.open('ABC-2', 'ben');
  const { nonce } = await w.call('printTag', 'ben', 'ABC-2');
  const view = await w.submit('ben', 'ABC-2', items(w.put('ABC-2', toJpeg(scene(1, 1600, 1200, nonce)))));
  assert.equal(view.state, 'submitted');
});

test('a phone that lost the answer may send the same upload for the same item again', async () => {
  const w = await world();
  await w.open('ABC-1', 'ana');
  await w.call('printTag', 'ana', 'ABC-1');
  const photo = w.put('ABC-1', toJpeg(scene(5, 800, 600)));
  const sent = [{ itemId: 'valve-photo', objectKey: photo }];
  // No tag in the photo, so the check rejects it and the record can be sent again.
  assert.equal((await w.submit('ana', 'ABC-1', sent)).state, 'rejected');
  await w.call('submit', 'ana', 'ABC-1', { items: sent });
  assert.ok(w.files.has(photo));
});

test('a moved work order still finds its record, and evidence can be sent under the new key', async () => {
  const w = await world();
  await w.open('ABC-1', 'ana');
  const { nonce } = await w.call('printTag', 'ana', 'ABC-1');
  assert.equal((await w.call('load', 'ana', 'NEW-1')).state, 'none');
  await w.call('saveDraft', 'ana', 'ABC-1', { draft: { attest: { text: 'typed before the move' } } });
  await w.store.save('pack', '10', { issueKey: 'NEW-1', formerKeys: ['ABC-1'] }, 0);
  assert.equal((await w.call('load', 'ana', 'NEW-1')).draft.attest.text, 'typed before the move');
  const tag = await w.call('printTag', 'ana', 'NEW-1');
  assert.deepEqual([tag.nonce, tag.requestKey], [nonce, 'NEW-1']);
  const view = await w.submit('ana', 'NEW-1', items(w.put('ABC-1', toJpeg(scene(1, 1600, 1200, nonce)))));
  assert.equal(view.state, 'submitted');
  // A record that belongs to another work order is never handed over, whatever the keys say.
  const { body, version } = await w.store.get('evidence', 'ABC-1');
  await w.store.save('evidence', 'ABC-1', { ...body, issueId: '77' }, version);
  assert.equal((await w.call('load', 'ana', 'NEW-1')).state, 'none');
});

const pdf = (words) => Buffer.from(`%PDF-1.4 ${words}`);
const texts = (view) => [...view.problems, ...view.items.flatMap((i) => i.problems)].map((p) => p.text).join(' | ');

test('certificates are read from the contractor records at each check, and a removed person is refused', async () => {
  const w = await world();
  await w.open('ABC-1', 'ana', { people: [{ ...person('ana'), certificates: [{ ...cert, expires: '2026-12-01' }] }] });
  const { nonce } = await w.call('printTag', 'ana', 'ABC-1');
  const photo = toJpeg(scene(1, 1600, 1200, nonce));
  assert.match(texts(await w.submit('ana', 'ABC-1', items(w.put('ABC-1', photo)))), /expires 2026-12-01/);
  await w.contractors((all) => all.map((p) => ({ ...p, certificates: [cert] })));
  const renewed = await w.submit('ana', 'ABC-1', items(w.put('ABC-1', photo)));
  assert.equal(renewed.state, 'submitted', texts(renewed));

  const { version, body } = await w.store.get('evidence', 'ABC-1');
  await w.store.save('evidence', 'ABC-1', { ...body, status: 'rejected' }, version);
  await w.contractors(() => []);
  const removed = await w.submit('ana', 'ABC-1', items(w.put('ABC-1', photo)));
  assert.equal(removed.state, 'rejected');
  assert.match(texts(removed), /ana is no longer in the contractor records/);
});

test('a window changed while a check runs keeps both the change and the result', async () => {
  const w = await world();
  await w.open('ABC-1', 'ana', { issueId: '10' });
  const { nonce } = await w.call('printTag', 'ana', 'ABC-1');
  w.clock.at = '2026-12-22T17:00:00Z';
  await w.call('submit', 'ana', 'ABC-1', { items: items(w.put('ABC-1', toJpeg(scene(1, 1600, 1200, nonce)))) });
  const get = w.files.get.bind(w.files);
  let changed = false;
  let reads = 0;
  w.files.get = (key) => { reads++; return get(key); };
  const list = w.store.list;
  w.store.list = async (kind) => {
    if (!changed) {
      changed = true;
      await moveWindow(w.store, '10', 'ABC-1', { window: { start: '2026-12-22T10:00:00Z', end: '2026-12-22T18:00:00Z' }, timeZone: 'Europe/London' }, { recipes: pack.recipes, at: w.clock.at });
    }
    return list(kind);
  };
  await w.evidence.check('ABC-1');
  const { body } = await w.store.get('evidence', 'ABC-1');
  assert.equal(body.window.end, '2026-12-22T18:00:00Z');
  assert.equal(body.status, 'submitted');
  assert.deepEqual(body.result.checks, [], 'judged on the new window, so nothing is late');
  assert.equal(reads, 2, 'the photo is measured and downloaded once');
});

test('a relinked person keeps their own certificate, and an account passed to someone else does not carry it over', async () => {
  for (const legacy of [false, true]) {
    const w = await world();
    const sam = (id) => ({ ...person(id), personId: 'P-SAM' });
    const lee = { ...person('old-account'), personId: 'P-LEE' };
    const sendCert = (who, key) => w.submit(who, key, [{
      itemId: 'valve-certificate', objectKey: w.put(key, pdf(key)), certificate: { number: 'SF-1', issuer: 'Body', expires: '2027-06-30' },
    }]);
    Object.assign(OWNERS, { 'SAM-1': 'old-account', 'SAM-2': 'new-account', 'LEE-1': 'old-account' });
    await w.open('SAM-1', 'old-account', { outcome: 'replaced', people: [sam('old-account')] });
    await w.call('printTag', 'old-account', 'SAM-1');
    await sendCert('old-account', 'SAM-1');
    const { version, body } = await w.store.get('evidence', 'SAM-1');
    const claim = body.claims['valve-certificate'];
    if (!legacy) assert.equal(claim.certificate.personId, 'P-SAM');
    // Claims made before this kept the account id.
    const stored = legacy ? { ...claim, certificate: { ...claim.certificate, personId: 'old-account' } } : claim;
    await w.store.save('evidence', 'SAM-1', {
      ...body, claims: { 'valve-certificate': stored }, decisions: [{ itemId: 'valve-certificate', decision: 'accept' }],
    }, version);

    await w.contractors(() => [{ ...sam('new-account'), id: 'P-SAM', accountId: 'new-account' }, { ...lee, id: 'P-LEE', accountId: 'old-account' }]);
    await w.open('SAM-2', 'new-account', { outcome: 'replaced', people: [sam('new-account')] });
    await w.call('printTag', 'new-account', 'SAM-2');
    const own = item(await sendCert('new-account', 'SAM-2'), 'valve-certificate').problems.filter((p) => /another person/.test(p.text));
    assert.deepEqual(own, [], `legacy ${legacy}`);

    await w.open('LEE-1', 'old-account', { outcome: 'replaced', people: [lee] });
    await w.call('printTag', 'old-account', 'LEE-1');
    const other = item(await sendCert('old-account', 'LEE-1'), 'valve-certificate').problems;
    assert.ok(other.some((p) => p.level === 'reject' && /already used for another person/.test(p.text)), `legacy ${legacy}`);
  }
});

test('a marked-up drawing used on another record is rejected; a rejected copy never blocks its owner', async () => {
  const w = await world();
  await w.open('WO-12', 'ben', { outcome: 'made-permanent' });
  await w.open('ABC-1', 'ana', { outcome: 'made-permanent' });
  const markup = (who, key, words) => w.submit(who, key, [{ itemId: 'markup', objectKey: w.put(key, pdf(words)), drawingNumber: 'FP-201', revision: 'D' }]);
  await w.call('printTag', 'ben', 'WO-12');
  await w.call('printTag', 'ana', 'ABC-1');
  assert.deepEqual(codes(await markup('ben', 'WO-12', 'same'), 'markup'), []);
  assert.deepEqual(codes(await markup('ana', 'ABC-1', 'same'), 'markup'), ['C2']);
  assert.deepEqual(codes(await markup('ben', 'WO-12', 'same'), 'markup'), [], 'the copy on ABC-1 was rejected, so it does not count');
  assert.deepEqual(codes(await markup('ana', 'ABC-1', 'her own'), 'markup'), []);
});

test('someone not named on the record sees its state, but no names, numbers, reasons or typed values', async () => {
  OWNERS['ABC-1'] = 'visitor';
  const w = await world();
  const sam = { ...person('sam-account'), name: 'Sam Okafor', certificates: [{ ...cert, number: 'SF-20418', expires: '2026-12-01' }] };
  await w.open('ABC-1', 'sam-account', { outcome: 'replaced', people: [sam] });
  await w.call('printTag', 'visitor', 'ABC-1');
  OWNERS['ABC-1'] = 'sam-account';
  const named = await w.submit('sam-account', 'ABC-1', [
    { itemId: 'valve-certificate', objectKey: w.put('ABC-1', pdf('x')), certificate: { number: 'SF-20418', issuer: 'Body', expires: '2026-12-01' } },
    { itemId: 'drain-pressure', value: '4711', unit: 'psi' },
  ]);
  assert.match(texts(named), /Sam Okafor.*SF-20418/);
  OWNERS['ABC-1'] = 'visitor';
  const view = await w.call('load', 'visitor', 'ABC-1');
  OWNERS['ABC-1'] = 'ana';
  assert.deepEqual([view.state, view.named, view.coordinator, view.problems], ['rejected', false, 'Priya', []]);
  assert.ok(view.items.every((i) => i.label && !i.problems.length && !('locked' in i) && !('kept' in i)));
  assert.doesNotMatch(JSON.stringify(view), /Sam|Okafor|SF-20418|4711|sam-account/);
});

test('checked again during review: decisions stay, and a window past the certificate sends it back', async () => {
  const w = await world();
  await w.open('ABC-1', 'ana', { issueId: '10' });
  const { nonce } = await w.call('printTag', 'ana', 'ABC-1');
  await w.submit('ana', 'ABC-1', items(w.put('ABC-1', toJpeg(scene(1, 1600, 1200, nonce)))));
  const recipe = pack.recipes.restored;
  const move = async (end) => {
    const id = await moveWindow(w.store, '10', 'ABC-1', { window: { start: '2026-12-22T10:00:00Z', end }, timeZone: 'Europe/London' }, { recipes: pack.recipes, at: w.clock.at });
    if (id) await w.evidence.check(id);
    return (await w.store.get('evidence', 'ABC-1')).body;
  };
  let { body, version } = await w.store.get('evidence', 'ABC-1');
  for (const [itemId, decision, reason] of [['drain-pressure', 'accept'], ['valve-photo', 'reject', 'unclear']]) {
    body = decide(body, recipe, { itemId, decision, reason }, { accountId: 'priya', at: w.clock.at }).record;
  }
  await w.store.save('evidence', 'ABC-1', body, version);

  const longer = await move('2026-12-22T18:00:00Z');
  assert.equal(longer.status, 'submitted', JSON.stringify(longer.result.checks));
  assert.deepEqual(longer.decisions, JSON.parse(JSON.stringify(body.decisions)));
  assert.deepEqual(longer.result.checks, []);

  const past = await move('2027-07-02T18:00:00Z');
  assert.deepEqual([past.status, past.revision], ['rejected', 2]);
  assert.ok(past.result.checks.some((c) => c.code === 'C9' && /expires 2027-06-30/.test(c.text)));
  assert.deepEqual(past.result.checks.filter((c) => c.code === 'R2').map((c) => c.itemId), ['valve-photo']);
  assert.deepEqual(Object.keys(past.claims).sort(), ['attest', 'drain-pressure'], 'the rejected photo has to be sent again');
  assert.equal(past.decisions.find((d) => d.itemId === 'drain-pressure').decision, 'accept');
});

test('fully accepted evidence that a longer window sent back is not stuck once the certificate is renewed', async () => {
  const w = await world();
  await w.open('ABC-1', 'ana', { issueId: '10' });
  const { nonce } = await w.call('printTag', 'ana', 'ABC-1');
  await w.submit('ana', 'ABC-1', items(w.put('ABC-1', toJpeg(scene(1, 1600, 1200, nonce)))));
  let { body, version } = await w.store.get('evidence', 'ABC-1');
  for (const { id } of pack.recipes.restored) body = decide(body, pack.recipes.restored, { itemId: id, decision: 'accept' }, { accountId: 'priya', at: w.clock.at }).record;
  await w.store.save('evidence', 'ABC-1', body, version);
  const save = async () => {
    await w.evidence.check(await moveWindow(w.store, '10', 'ABC-1', { window: { start: '2026-12-22T10:00:00Z', end: '2027-07-02T18:00:00Z' }, timeZone: 'Europe/London' }, { recipes: pack.recipes, at: w.clock.at }));
    return (await w.store.get('evidence', 'ABC-1')).body;
  };
  assert.equal((await save()).status, 'rejected');
  await w.contractors((all) => all.map((p) => ({ ...p, certificates: [{ ...cert, expires: '2028-01-01' }] })));
  const again = await save();
  assert.equal(again.status, 'submitted', JSON.stringify(again.result.checks));
  assert.ok(accept(again, pack.recipes.restored, { accountId: 'priya', at: w.clock.at }).record);
});

test('a request in a project that is off looks like one without a pack, and every other call is refused', async () => {
  const w = await world();
  await w.open('ABC-1', 'ana');
  const before = await w.store.get('evidence', 'ABC-1');
  w.project.current = OTHER;
  assert.deepEqual(await w.call('load', 'ana', 'ABC-1'), { requestKey: 'ABC-1', state: 'none' });
  for (const name of ['printTag', 'saveDraft', 'grantUpload', 'submit']) await assert.rejects(w.call(name, 'ana', 'ABC-1', {}), refused, name);
  w.project.current = null; // Jira does not answer
  await assert.rejects(w.call('load', 'ana', 'ABC-1'), refused);
  assert.deepEqual(await w.store.get('evidence', 'ABC-1'), before);
  w.project.current = PROJECT;
  assert.equal((await w.call('load', 'ana', 'ABC-1')).state, 'open');
});
