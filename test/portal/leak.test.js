// Two contractor organisations on one site. Anna works for Ash, Ben for Birch. Everything Birch has is given to Anna's
// calls, and every reply she gets is searched for anything of Birch's.
// Jira is a fake here, so this shows what our code does with Jira's answer, not that Jira gives the right one.
import '../bundled.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { safely } from '../../src/errors.js';
import { decide, returnForRevision } from '../../src/review/review.js';
import { scene, toJpeg } from './images.js';
import { OWNERS, pack, person, world } from './site.js';

const REFUSED = 'not your request';
const HERS = 'ASH-1';
const BIRCH = 'BIR-2'; // Anna cannot open it
const SHARED = 'BIR-3'; // Anna can open it, and is not named on it
Object.assign(OWNERS, { [HERS]: 'anna-account', [BIRCH]: 'ben-account', [SHARED]: ['ben-account', 'anna-account'] });
const CERTIFICATE = 'BC-77120';
const checksum = `${'a'.repeat(43)}=`;
const upload = { allObjectMetadata: [{ length: 10, checksum, checksumType: 'SHA256' }] };

// Every call the portal resolver answers, as Forge would load it.
async function registered() {
  const Resolver = createRequire(import.meta.url)('@forge/resolver').default;
  const { define } = Resolver.prototype;
  const names = [];
  Resolver.prototype.define = function record(name, handler) { names.push(name); return define.call(this, name, handler); };
  try {
    await import('../../src/portal/index.js');
  } finally {
    Resolver.prototype.define = define;
  }
  return names.sort();
}

async function twoContractors() {
  const w = await world({ issueIds: { [HERS]: '101', [BIRCH]: '202', [SHARED]: '303' } });
  const works = (id, name, organisation, number) => ({ ...person(id), name, organisation, certificates: [{ type: 'sprinkler-fitter', number, issuer: `${organisation} Guild`, expires: '2027-06-30' }] });
  const birch = [works('ben-account', 'Ben Birchwood', 'Birch Sprinklers', CERTIFICATE), works('bo-account', 'Bo Birchall', 'Birch Sprinklers', 'BC-88')];
  await w.open(HERS, 'anna-account', { issueId: '101', outcome: 'replaced', people: [works('anna-account', 'Anna Ash', 'Ash Fire', 'AC-1')] });

  const records = {};
  for (const [key, issueId, value] of [[BIRCH, '202', '61.73'], [SHARED, '303', '62.84']]) {
    await w.open(key, 'ben-account', { issueId, outcome: 'replaced', coordinator: 'Carla', people: birch });
    const { nonce } = await w.call('printTag', 'ben-account', key);
    const photo = toJpeg(scene(Number(issueId), 1600, 1200, nonce));
    const pdf = Buffer.from(`%PDF-1.4 ${key}`);
    const certificate = { number: CERTIFICATE, issuer: 'Birch Sprinklers Guild', expires: '2027-06-30' };
    const sent = await w.submit('ben-account', key, [
      { itemId: 'valve-photo', objectKey: w.put(key, photo) }, { itemId: 'drain-pressure', value, unit: 'psi' },
      { itemId: 'valve-certificate', objectKey: w.put(key, pdf), certificate }, { itemId: 'attest', text: `Ben tested ${key}` },
    ]);
    assert.equal(sent.state, 'submitted', JSON.stringify(sent.items));
    let { body, version } = await w.store.get('evidence', key);
    const files = Object.values(body.claims).flatMap((c) => [c.objectKey, c.sha256, c.dhash]).filter(Boolean);
    assert.equal(files.length, 5);
    // The reviewer sends the photo back with a note, and keeps the rest.
    for (const { id } of pack.recipes.replaced) {
      const choice = id === 'valve-photo' ? { decision: 'reject', reason: 'unclear' } : { decision: 'accept' };
      ({ record: body } = decide(body, pack.recipes.replaced, { itemId: id, ...choice }, { accountId: 'rita-account', at: w.clock.at }));
    }
    const note = body.decisions.find((d) => d.message).message;
    const { record } = returnForRevision(body, w.clock.at, 'rita-account');
    // A problem with the whole record names people too.
    record.result.checks.push({ code: 'C9', level: 'reject', itemId: null, text: 'Bo Birchall is no longer in the contractor records.' });
    await w.store.save('evidence', key, record, version);
    records[key] = { nonce, photo, files, objectKey: files[0], secrets: [key, nonce, note, value, `Ben tested ${key}`, ...files] };
  }
  const people = birch.flatMap((p) => [p.id, p.personId, p.name, ...p.certificates.flatMap((c) => [c.number, c.issuer])]);
  const secrets = [...people, 'Birch', 'Carla', 'rita-account', ...Object.values(records).flatMap((r) => r.secrets)];

  // Every write from here on, as text that names where it went.
  const writes = [];
  const watch = (name, target, reads) => {
    for (const [method, real] of Object.entries(target)) {
      if (!reads.includes(method)) target[method] = async (...args) => { writes.push(`${name}.${method} ${JSON.stringify(args.slice(0, 2))}`); return real(...args); };
    }
  };
  watch('store', w.store, ['get', 'getMany', 'has', 'list']);
  watch('kvs', w.kvs, ['get']);
  watch('fos', w.fos, ['get', 'createDownloadUrl']);
  watch('queue', w.queue, []);

  // What Anna's browser receives, searched whole. allowed is what she typed or may see.
  const receives = (reply, where, allowed = []) => {
    const text = JSON.stringify(reply);
    for (const secret of secrets) if (!allowed.includes(secret)) assert.ok(!text.includes(secret), `${where} shows ${secret}: ${text}`);
    return reply;
  };
  const ask = async (name, key, payload, allowed) => {
    const reply = await safely(name, () => w.call(name, 'anna-account', key, payload))()
      .catch((e) => ({ refused: e.message, ...e }));
    return receives(reply, `${name} on ${key}`, allowed);
  };
  // All of Birch's evidence records, contractor records and files.
  const birchState = async () => JSON.stringify([await w.store.get('evidence', BIRCH), await w.store.get('evidence', SHARED), await w.store.get('people', 'main'), [...w.files.keys()].filter((k) => k.includes('/BIR-'))]);
  return { w, records, writes, ask, receives, birchState };
}

// Birch's ids under every name a call could look for, beside what the call normally takes.
const claiming = (key, { nonce, objectKey }) => ({
  ...upload, requestKey: key, recordId: key, id: key, issueId: '202', accountId: 'ben-account', tag: nonce, nonce, objectKey, key: objectKey,
  extension: { request: { key } }, context: { accountId: 'ben-account', extension: { request: { key } } },
  draft: { attest: { text: 'mine' }, objectKey }, items: [{ itemId: 'valve-photo', objectKey }],
});

const NEUTRAL = ['assetKey', 'assetName', 'coordinator', 'draft', 'items', 'limit', 'named', 'problems', 'requestKey', 'serviceDeskId', 'state', 'tagPrinted', 'timeZone', 'window'];
const refused = (reply) => assert.deepEqual(reply, { refused: REFUSED });

// For each call: shared checks the answer on a request Anna can open but is not named on, and own the answer on her own
// request when she names Birch's things. writes says how many of her own things that may change.
const CASES = {
  load: {
    shared: (reply) => {
      assert.deepEqual(Object.keys(reply).sort(), NEUTRAL);
      assert.deepEqual([reply.named, reply.draft, reply.problems], [false, {}, []]);
      for (const item of reply.items) assert.deepEqual([Object.keys(item).sort(), item.problems], [['id', 'kind', 'label', 'problems', 'required'], []]);
    },
    own: (reply) => assert.deepEqual([reply.requestKey, reply.named], [HERS, true]),
    writes: 0,
  },
  // Anyone who can open the request may print its tag, so that tag is no secret here. It names no contractor.
  printTag: {
    shared: (reply) => assert.deepEqual(Object.keys(reply).sort(), ['assetKey', 'assetName', 'coordinator', 'limit', 'nonce', 'requestKey', 'serviceDeskId']),
    own: (reply, hers) => assert.deepEqual([reply.requestKey, reply.nonce], [HERS, hers]),
    writes: 0,
  },
  saveDraft: { shared: refused, own: (reply) => assert.deepEqual(reply, { saved: true }), writes: 1 },
  grantUpload: {
    shared: refused,
    own: (reply) => assert.match(Object.values(reply)[0].key, new RegExp(`^evidence/${HERS}/[0-9a-f-]{36}$`)),
    writes: 2,
  },
  submit: { shared: refused, own: refused, writes: 0 },
};

test('our code only, Jira is a fake: contractor A gets nothing of contractor B from any portal call', async () => {
  assert.deepEqual(Object.keys(CASES).sort(), await registered(), 'every portal call needs a case here');
  const { w, records, writes, ask, birchState } = await twoContractors();
  const before = await birchState();
  const hers = (await ask('printTag', HERS)).nonce;
  writes.length = 0;

  for (const [name, { shared, own, writes: count }] of Object.entries(CASES)) {
    // Birch's request, which is also where the link in Birch's tag leads. One that does not exist gets the same answer.
    for (const key of [BIRCH, 'BIR-404']) refused(await ask(name, key, claiming(HERS, records[BIRCH])));
    shared(await ask(name, SHARED, claiming(SHARED, records[SHARED]), [SHARED, 'Carla', ...(name === 'printTag' ? [records[SHARED].nonce] : [])]));
    assert.deepEqual(writes, [], `${name} wrote something on a request that is not hers`);

    for (const key of [BIRCH, SHARED]) own(await ask(name, HERS, claiming(key, records[key])), hers);
    assert.equal(writes.length, 2 * count, `${name}: ${writes}`);
    for (const line of writes) assert.ok(line.includes(HERS) && !line.includes('BIR-'), line);
    writes.length = 0;
  }
  assert.equal(await birchState(), before);
  assert.deepEqual(w.asked.filter((path) => !/^\/rest\/servicedeskapi\/request\/[A-Z]+-\d+$/.test(path)), [], 'the panel reads the request and no comments');
});

test('our code only, Jira is a fake: B\'s tag, photo or certificate on A\'s own evidence is rejected without naming B', async () => {
  const { w, records, writes, ask, receives, birchState } = await twoContractors();
  await ask('printTag', HERS);
  const before = await birchState();
  const send = async (item, allowed) => {
    writes.length = 0;
    const view = receives(await w.submit('anna-account', HERS, [item]), item.itemId, allowed);
    for (const line of writes) assert.ok(line.includes(HERS), line);
    return view.items.find((i) => i.id === item.itemId).problems.map((p) => p.code);
  };
  for (const key of [BIRCH, SHARED]) {
    const { photo, nonce } = records[key];
    // A new photo with Birch's tag in it, then Birch's own file sent again. The second names the record only to someone who can open it.
    assert.ok((await send({ itemId: 'valve-photo', objectKey: w.put(HERS, toJpeg(scene(9, 1600, 1200, nonce))) })).includes('C4'));
    assert.ok((await send({ itemId: 'valve-photo', objectKey: w.put(HERS, photo) }, key === SHARED ? [SHARED] : [])).includes('C2'));
  }
  // She typed the number herself, so only that comes back.
  const certificate = { number: CERTIFICATE, issuer: 'Any', expires: '2027-06-30' };
  assert.ok((await send({ itemId: 'valve-certificate', objectKey: w.put(HERS, Buffer.from('%PDF-1.4 hers')), certificate }, [CERTIFICATE, SHARED])).includes('C8'));
  assert.deepEqual((await w.store.get('evidence', HERS)).body.seenPhotos, [], 'nothing of hers counts as used');
  assert.equal(await birchState(), before);
});
